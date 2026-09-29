import { defineConfig } from 'vite';
import { Agent } from 'node:https';
import { fileURLToPath } from 'node:url';
import { createGate, GOOGLE, OFM, sessionBody } from './server/gate.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

/**
 * The dev server's side of the tile gate (server/gate.mjs): Vite's proxy forwards what the gate lets through, the
 * Google key added as the X-Goog-Api-Key header. The dev server speaks HTTP/1.1 (6 connections per host: slower
 * tiles); `npm run serve` is the HTTP/2 app server for the built app on 5188.
 */
function tileGate() {
  const middleware = (logger) => {
    const check = createGate(ROOT, (line) => logger.info(line, { timestamp: true }));
    const answer = (res, status, json) => {
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'no-store');
      res.end(JSON.stringify(json));
    };
    return (req, res, next) => {
      if (!req.url.startsWith('/v1/') && !req.url.startsWith('/tile/') && !req.url.startsWith('/ofm/')) return next();
      const r = check(req.method, req.url, req.headers);
      if (r.deny) return answer(res, r.deny[0], { error: r.deny[1] });
      // the 2D session: the page's JSON rebuilt from the few fields allowed, posted from here with the key
      if (r.session2d) {
        let raw = '';
        req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy(); });
        req.on('end', async () => {
          const body = sessionBody(raw);
          if (!body) return answer(res, 400, { error: 'body' });
          try {
            const g = await fetch(`${GOOGLE}/v1/createSession`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': r.key }, body });
            answer(res, g.status, await g.json().catch(() => ({ error: 'upstream' })));
          } catch { answer(res, 502, { error: 'upstream' }); }
        });
        return;
      }
      req.url = r.upstream === OFM ? `/ofm${r.path}` : r.path;
      delete req.headers.cookie;
      delete req.headers.authorization;
      delete req.headers['x-goog-api-key'];
      if (r.key) req.headers['x-goog-api-key'] = r.key;
      next();
    };
  };
  return {
    name: 'tile-gate',
    configureServer(server) { server.middlewares.use(middleware(server.config.logger)); },
    configurePreviewServer(server) { server.middlewares.use(middleware(server.config.logger)); },
  };
}

// upstream connections are kept open between tiles; no upstream CORS or cookies reach the browser
const upstream = (target, extra) => ({
  target, changeOrigin: true, xfwd: false, agent: new Agent({ keepAlive: true, maxSockets: 64 }), ...extra,
  configure: (proxy) => proxy.on('proxyRes', (pr) => {
    for (const h of Object.keys(pr.headers)) if (h.startsWith('access-control-') || h === 'set-cookie' || h === 'strict-transport-security' || h === 'alt-svc') delete pr.headers[h];
  }),
});
const proxy = {
  '/v1/3dtiles/': upstream(GOOGLE),
  '/v1/2dtiles/': upstream(GOOGLE),
  '/tile/v1/': upstream(GOOGLE),
  '/ofm/': upstream(OFM, { rewrite: (p) => p.replace(/^\/ofm/, '') }),
};

export default defineConfig({
  plugins: [tileGate()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  // headless-Chrome profiles and screenshots are written under tools/ and screenshots/: never reload the page for them.
  // Vite's own CORS is off: no other origin reads anything from these servers
  server: { port: 5189, strictPort: true, host: '127.0.0.1', cors: false, proxy, watch: { ignored: ['**/tools/**', '**/screenshots/**', '**/dist/**', '**/dist-check/**', '**/server/**', '**/.certs/**'] } },
  preview: { port: 5187, strictPort: true, host: '127.0.0.1', cors: false, proxy },
});
