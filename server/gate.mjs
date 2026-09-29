/**
 * The tile gate, shared by the dev server (vite.config.js) and the app server (server/serve.mjs). The page only ever
 * asks its own server for Google's tiles and OpenFreeMap's names; the gate passes on only:
 *   /v1/3dtiles/root.json and the 3D tile files it links to          (Photorealistic 3D Tiles)
 *   POST /v1/createSession {mapType: satellite}                         (a 2D satellite session, rebuilt body)
 *   /v1/2dtiles/{z}/{x}/{y}?session=, /tile/v1/viewport?session=...    (2D satellite tiles and their copyright)
 *   /ofm/planet[/<version>/{z}/{x}/{y}.pbf]                             (OpenFreeMap's TileJSON and tiles)
 * It refuses requests from other sites (Fetch Metadata), counts and caps the root sessions and the 2D tiles (per
 * server run; GOOGLE_2D_TILE_CAP, 0 by default: no 2D overlay; past the cap the overlay stops, not the game) and
 * hands the Google key (GOOGLE_MAPS_KEY, server side only: never in the page, a URL, a response or a log) to the caller
 * for the X-Goog-Api-Key header.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const GOOGLE = 'https://tile.googleapis.com';
export const OFM = 'https://tiles.openfreemap.org';
const TILE_PATH = /^\/v1\/3dtiles\/(root\.json|datasets\/[\w-]+\/files\/[\w.-]+\.(json|glb))$/;
const TILE_2D = /^\/v1\/2dtiles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/;
const VIEWPORT = /^\/(tile\/v1|v1\/2dtiles)\/viewport$/;
const SESSION = /^[\w-]{8,512}$/;
const NUM = /^-?\d{1,3}(\.\d{1,12})?$/;
const OFM_PATH = /^\/ofm\/planet(\/[\w.-]+\/\d{1,2}\/\d{1,6}\/\d{1,6}\.pbf)?$/;
// root sessions and 2D sessions per server run: a reload loop can't run through the day's quota
const ROOT_CAP = 200, SESSION_2D_CAP = 100;

/** A setting from the process environment when set there (even empty, as Vite's loadEnv), else .env.local / .env. */
function readSetting(root, name) {
  if (process.env[name] !== undefined) return process.env[name].trim();
  for (const f of ['.env.local', '.env']) {
    let text = '';
    try { text = readFileSync(join(root, f), 'utf8'); } catch { continue; }
    const m = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*)$`, 'm').exec(text);
    if (m) return m[1].trim().replace(/^(['"])(.*)\1$/, '$2').replace(/\s+#.*$/, '').trim();
  }
  return '';
}
export const readKey = (root) => readSetting(root, 'GOOGLE_MAPS_KEY');

/** The body passed on for a 2D session: satellite only, a language and region of the expected shape, nothing else. */
export function sessionBody(raw) {
  let j = null;
  try { j = JSON.parse(raw || '{}'); } catch { return null; }
  if (!j || j.mapType !== 'satellite') return null;
  const language = typeof j.language === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(j.language) ? j.language : 'en-US';
  const region = typeof j.region === 'string' && /^[A-Z]{2}$/.test(j.region) ? j.region : 'US';
  return JSON.stringify({ mapType: 'satellite', language, region });
}

/**
 * One gate per server run. check(method, url, headers) returns { deny: [status, error] }, { session2d: true, key }
 * (POST /v1/createSession: the caller rebuilds the body with sessionBody) or { upstream: GOOGLE | OFM, path, key? },
 * the path cleaned (no client key, only the expected parameters; OpenFreeMap's without /ofm).
 */
export function createGate(root, log) {
  const state = { key: '', roots: 0, sessions2d: 0, tiles2d: 0, capped: false };
  const capSetting = parseInt(readSetting(root, 'GOOGLE_2D_TILE_CAP'), 10);
  const cap2d = Number.isFinite(capSetting) && capSetting >= 0 ? capSetting : 0;
  const key = () => state.key || (state.key = readKey(root));
  const check = function check(method, url, headers) {
    const u = new URL(url, 'http://local');
    // Fetch Metadata: a browser marks another site's (or another local port's) request cross-site / same-site
    const site = headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return { deny: [403, 'site'] };
    if (u.pathname === '/v1/createSession') {
      if (method !== 'POST') return { deny: [405, 'method'] };
      if (!key()) return { deny: [503, 'no-key'] };
      if (cap2d === 0) return { deny: [403, 'local-2d-off'] };
      if (++state.sessions2d > SESSION_2D_CAP) return { deny: [429, 'local-cap'] };
      log(`[tiles] 2D satellite session ${state.sessions2d} of this server run`);
      return { session2d: true, key: state.key };
    }
    if (method !== 'GET' && method !== 'HEAD') return { deny: [405, 'method'] };
    if (u.pathname.startsWith('/ofm/')) return OFM_PATH.test(u.pathname) ? { upstream: OFM, path: u.pathname.slice(4) } : { deny: [404, 'path'] };
    const t2 = TILE_2D.exec(u.pathname);
    if (t2 || VIEWPORT.test(u.pathname)) {
      const s = u.searchParams.get('session');
      if (!s || !SESSION.test(s)) return { deny: [400, 'session'] };
      if (!key()) return { deny: [503, 'no-key'] };
      if (t2) {
        if (+t2[1] > 22) return { deny: [404, 'path'] };
        if (state.tiles2d >= cap2d) {
          if (!state.capped) { state.capped = true; log(`[tiles] 2D satellite tiles: local cap of ${cap2d} reached, refusing more this server run`); }
          return { deny: [429, 'local-2d-cap'] };
        }
        if (++state.tiles2d % 500 === 0) log(`[tiles] 2D satellite tiles: ${state.tiles2d} this server run`);
        return { upstream: GOOGLE, path: `/v1/2dtiles/${t2[1]}/${t2[2]}/${t2[3]}?session=${s}`, key: state.key };
      }
      const q = new URLSearchParams({ session: s });
      for (const p of ['zoom', 'north', 'south', 'east', 'west']) {
        const v = u.searchParams.get(p);
        if (v === null || !NUM.test(v)) return { deny: [400, p] };
        q.set(p, v);
      }
      return { upstream: GOOGLE, path: `/tile/v1/viewport?${q}`, key: state.key };
    }
    if (!TILE_PATH.test(u.pathname)) return { deny: [404, 'path'] };
    if (u.pathname === '/v1/3dtiles/root.json') {
      state.key = readKey(root);
      if (!state.key) return { deny: [503, 'no-key'] };
      if (++state.roots > ROOT_CAP) return { deny: [429, 'local-cap'] };
      log(`[tiles] root session ${state.roots} of this server run`);
    } else if (!key()) return { deny: [503, 'no-key'] };
    u.searchParams.delete('key');
    return { upstream: GOOGLE, path: u.pathname + u.search, key: state.key };
  };
  check.stats = () => ({ roots: state.roots, sessions2d: state.sessions2d, tiles2d: state.tiles2d, cap2d });
  return check;
}
