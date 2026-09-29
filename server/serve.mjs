#!/usr/bin/env node
/**
 * Fly Anywhere's app server: the built app (dist/) and the tile gate (server/gate.mjs) over HTTP/2 with TLS, bound to
 * 127.0.0.1 only. One browser connection carries every tile download at once (HTTP/1.1 gave Chrome 6 per host), and
 * the tiles go on to Google and OpenFreeMap over one multiplexed HTTP/2 session each (reopened after a GOAWAY or an
 * error). The Google key is read on this side and sent as the X-Goog-Api-Key header only; it is never logged.
 * HTTP/1.1 clients are served too; a plain http:// request on the same port is redirected to https://.
 *
 *   node server/serve.mjs [--port 5188] [--dir dist]
 *
 * The certificate is .certs/localhost.pem (git-ignored), made once with openssl for localhost and 127.0.0.1 and
 * self-signed: the browser asks once ("Advanced -> Proceed").
 */
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate, GOOGLE, sessionBody } from './gate.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def; };
const PORT = Number(opt('--port', 5188));
const DIST = resolve(ROOT, opt('--dir', 'dist'));
const HOST = '127.0.0.1';
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const log = (line) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.map': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
};
// upstream response headers never passed on (hop-by-hop, cookies, other sites' CORS, HSTS for this machine's names)
const DROP = new Set(['set-cookie', 'alt-svc', 'strict-transport-security', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection']);
const FORWARD = ['accept', 'accept-encoding', 'accept-language', 'user-agent'];

function certificate() {
  const dir = join(ROOT, '.certs'), key = join(dir, 'localhost-key.pem'), cert = join(dir, 'localhost.pem');
  if (!existsSync(key) || !existsSync(cert)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const openssl = ['/opt/homebrew/bin/openssl', '/usr/local/bin/openssl'].find((p) => existsSync(p)) || 'openssl';
    execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '825', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-addext', 'extendedKeyUsage=serverAuth',
      '-keyout', key, '-out', cert], { stdio: 'ignore' });
    log('made a self-signed certificate for localhost and 127.0.0.1 in .certs/');
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

/**
 * One HTTP/2 session to an upstream origin, opened on demand and again after a GOAWAY, an error or idling. Its receive
 * windows are opened wide: at HTTP/2's default 64 KB for the whole connection one round trip to Google would carry
 * 64 KB, a few tiles a second.
 */
const WINDOW = 32 * 2 ** 20;
class Upstream {
  constructor(origin) { this.origin = origin; this.s = null; }
  session() {
    if (this.s && !this.s.closed && !this.s.destroyed) return this.s;
    const s = http2.connect(this.origin, { settings: { initialWindowSize: 8 * 2 ** 20 }, maxSessionMemory: 256 });
    s.once('connect', () => s.setLocalWindowSize(WINDOW));
    const drop = () => { if (this.s === s) this.s = null; };
    s.on('error', drop); s.on('goaway', drop); s.on('close', drop);
    s.setTimeout(120000, () => s.close());
    this.s = s;
    return s;
  }
}
const upstreams = new Map();
const upstreamFor = (origin) => upstreams.get(origin) || upstreams.set(origin, new Upstream(origin)).get(origin);

/**
 * Failed upstream tile responses, counted by status and file type and logged at most every 5 s ("[tiles] upstream
 * 404 glb x3, 502 json x1 (8 in all)"): never a URL (they carry the session) and never the key.
 */
const failures = { now: new Map(), total: 0, timer: null };
function upstreamFailed(status, path) {
  const kind = /\.glb(\?|$)/.test(path) ? 'glb' : /\.json(\?|$)/.test(path) ? 'json' : /\/2dtiles\//.test(path) ? '2d' : /viewport|createSession/.test(path) ? '2d-info' : /^\/planet/.test(path) ? 'ofm' : 'other';
  const k = `${status} ${kind}`;
  failures.now.set(k, (failures.now.get(k) || 0) + 1);
  failures.total++;
  if (failures.timer) return;
  failures.timer = setTimeout(() => {
    log(`[tiles] upstream ${[...failures.now].map(([key, n]) => `${key} x${n}`).join(', ')} (${failures.total} in all)`);
    failures.now.clear(); failures.timer = null;
  }, 5000);
}

function deny(res, status, error) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ error }));
}

/** A gated request on to its upstream; a stream the old session refused (GOAWAY) is tried once on a fresh one. */
function forward(req, res, r, retry = true) {
  const h = { ':method': r.method || req.method, ':path': r.path };
  for (const k of FORWARD) if (req.headers[k]) h[k] = req.headers[k];
  if (r.key) h['x-goog-api-key'] = r.key;
  if (r.body) h['content-type'] = 'application/json';
  let st;
  try { st = upstreamFor(r.upstream).session().request(h); } catch {
    if (retry) return forward(req, res, r, false);
    upstreamFailed('unreachable', r.path);
    return deny(res, 502, 'upstream');
  }
  let answered = false;
  st.on('response', (rh) => {
    answered = true;
    if (rh[':status'] >= 400) upstreamFailed(rh[':status'], r.path);
    const out = {};
    for (const [k, v] of Object.entries(rh)) if (k[0] !== ':' && !DROP.has(k) && !k.startsWith('access-control-')) out[k] = v;
    res.writeHead(rh[':status'] || 502, out);
    st.pipe(res);
  });
  st.on('error', () => {
    if (!answered && retry && !res.headersSent) return forward(req, res, r, false);
    upstreamFailed(answered ? 'reset' : 'unreachable', r.path);
    deny(res, 502, 'upstream');
  });
  res.on('close', () => { if (!st.closed) st.close(http2.constants.NGHTTP2_CANCEL); });
  st.end(r.body);
}

/** A small request body (the 2D session's JSON), at most `limit` bytes. */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

function serveFile(req, res, pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return deny(res, 400, 'path'); }
  let file = normalize(join(DIST, p));
  if (file !== DIST && !file.startsWith(DIST + sep)) return deny(res, 403, 'path');
  const stat = (f) => { try { return statSync(f); } catch { return null; } };
  let st = stat(file);
  if (st && st.isDirectory()) { file = join(file, 'index.html'); st = stat(file); }
  if (!st) {
    if (extname(p)) return deny(res, 404, 'not found');
    file = join(DIST, 'index.html'); st = stat(file);
    if (!st) return deny(res, 404, 'no build: run npm run build');
  }
  const hashed = file.startsWith(join(DIST, 'assets') + sep);
  res.writeHead(200, {
    'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size,
    'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

const check = createGate(ROOT, log);
function handle(req, res) {
  const host = req.headers[':authority'] || req.headers.host || '';
  if (!HOSTS.has(host)) return deny(res, 421, 'host');
  const url = req.url || '/';
  if (url.startsWith('/v1/') || url.startsWith('/tile/') || url.startsWith('/ofm/')) {
    const r = check(req.method, url, req.headers);
    if (r.deny && r.deny[1] !== 'no-key') upstreamFailed(`gate-${r.deny[0]}`, url.replace(/\?.*$/, ''));
    if (r.deny) return deny(res, r.deny[0], r.deny[1]);
    // the 2D session: the page's JSON rebuilt from the few fields allowed, then posted on with the key
    if (r.session2d) {
      return readBody(req, 4096).then((raw) => {
        const body = sessionBody(raw);
        return body ? forward(req, res, { upstream: GOOGLE, path: '/v1/createSession', key: r.key, method: 'POST', body }) : deny(res, 400, 'body');
      }, () => deny(res, 413, 'body'));
    }
    return forward(req, res, r);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return deny(res, 405, 'method');
  serveFile(req, res, new URL(url, 'https://local').pathname);
}

const tls = http2.createSecureServer({ ...certificate(), allowHTTP1: true, maxSessionMemory: 256, settings: { maxConcurrentStreams: 256 } }, handle);
tls.on('sessionError', () => {});
// plain http:// on the same port: sent on to https://
const plain = http.createServer((req, res) => {
  const host = HOSTS.has(req.headers.host || '') ? req.headers.host : `127.0.0.1:${PORT}`;
  res.writeHead(301, { location: `https://${host}${req.url || '/'}`, 'cache-control': 'no-store' });
  res.end();
});
const server = net.createServer((sock) => {
  sock.on('error', () => {});
  sock.once('readable', () => {
    const b = sock.read(1);
    if (!b) return sock.destroy();
    sock.unshift(b);
    (b[0] === 22 ? tls : plain).emit('connection', sock);
  });
});
server.on('error', (e) => { log(`cannot listen on ${HOST}:${PORT} (${e.code})`); process.exit(1); });
server.listen(PORT, HOST, () => log(`Fly Anywhere on https://127.0.0.1:${PORT}/ (HTTP/2, ${DIST.slice(ROOT.length + 1) || '.'}/)`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); for (const u of upstreams.values()) u.s?.close(); process.exit(0); });
