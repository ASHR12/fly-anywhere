/**
 * Road and place names from one OpenFreeMap (OpenMapTiles schema) vector tile, off the main thread: only the
 * `transportation_name` and `place` layers are decoded, and the `water` layer as a 64 x 64 mask over the tile (sea,
 * lakes, riverbanks: the area test in main.js must not take water for flat land). Every point leaves as exact WGS84
 * latitude / longitude (inverse Web Mercator of the tile coordinates, in doubles); the page puts them into its own
 * frame. Label anchors are spaced along each named road with the road's direction there, taken over +-30 m of the line
 * so a kink does not turn it. Directions are east / south components: Mercator is conformal, so they hold on the ground.
 */
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

const EARTH_C = 40075016.685578488;
const NAME_CLS = { motorway: 6, trunk: 5, primary: 4, secondary: 3, tertiary: 2, minor: 1, service: 0 };
const ANCHOR_SPACING = [240, 240, 280, 330, 380, 480, 540];   // metres between name anchors, by class id
const PLACE_CLS = { city: 7, town: 6, village: 5, suburb: 4, quarter: 3, neighbourhood: 3, hamlet: 2, locality: 1, isolated_dwelling: 1 };
const LATIN = /^[\u0000-\u024F\u1E00-\u1EFF\u2018-\u201F\s]+$/;
const DIR_HALF = 30;
const WATER_N = 64;

/** 1 per cell (row-major, north row first) whose centre is inside a water polygon: even-odd scanlines per feature. */
function waterMask(W) {
  const mask = new Uint8Array(WATER_N * WATER_N);
  if (!W) return mask;
  const ext = W.extent || 4096, xs = [];
  for (let i = 0; i < W.length; i++) {
    const f = W.feature(i);
    if (f.type !== 3 || f.properties.class === 'swimming_pool') continue;
    const rings = f.loadGeometry();
    for (let r = 0; r < WATER_N; r++) {
      const v = ((r + 0.5) / WATER_N) * ext;
      xs.length = 0;
      for (const ring of rings) for (let k = 0, n = ring.length; k < n; k++) {
        const a = ring[k], b = ring[(k + 1) % n];
        if ((a.y > v) !== (b.y > v)) xs.push(a.x + ((v - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] / ext) * WATER_N - 0.5)), c1 = Math.min(WATER_N - 1, Math.floor((xs[k + 1] / ext) * WATER_N - 0.5));
        for (let c = c0; c <= c1; c++) mask[r * WATER_N + c] = 1;
      }
    }
  }
  return mask;
}

/** English first (name:en, name_en), then the local name when it is in Latin script, then a transliteration. */
function nameOf(p) {
  const en = p['name:en'] || p.name_en;
  if (en) return String(en).trim();
  const n = p.name ? String(p.name).trim() : '';
  if (n && LATIN.test(n)) return n;
  return String(p['name:latin'] || p.name_int || n || '').trim();
}
/** Route numbers as signed: the first of 'NH48;SH35', a space put between run-together letters and digits ('NH 48'). */
function refOf(p) {
  if (!p.ref) return '';
  return String(p.ref).split(';')[0].trim().replace(/^([A-Za-z]+)(\d)/, '$1 $2');
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    const res = await fetch(m.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const vt = new VectorTile(new Pbf(await res.arrayBuffer()));
    const out = decode(vt.layers, m.z, m.x, m.y, m.type === 'names');
    if (m.type === 'names') out.water = waterMask(vt.layers.water);
    self.postMessage({ id: m.id, ok: true, ...out }, [out.pts.buffer, out.anchors.buffer, ...(out.water ? [out.water.buffer] : [])]);
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) });
  }
};

function decode(L, z, tx, ty, roadsToo) {
  const n = 2 ** z;
  const TN = roadsToo ? L.transportation_name : null;
  const ext = (TN || L.place || { extent: 4096 }).extent || 4096;
  // tile units -> lat / lon, and the ground metres per tile unit here (spacing only; positions stay exact)
  const lonOf = (u) => ((tx + u / ext) / n) * 360 - 180;
  const latOf = (v) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + v / ext)) / n))) * 180) / Math.PI;
  const mpu = (EARTH_C / n / ext) * Math.cos((latOf(ext / 2) * Math.PI) / 180);
  const roads = [], pts = [], anchors = [];
  if (TN) {
    for (let i = 0; i < TN.length; i++) {
      const f = TN.feature(i);
      if (f.type !== 2) continue;
      const p = f.properties, c = NAME_CLS[p.class];
      if (c === undefined || p.brunnel === 'tunnel') continue;
      const nm = nameOf(p), r = refOf(p);
      if (!nm && !r) continue;
      for (const line of f.loadGeometry()) {
        // metres along the line (tile-local, for spacing), dropping points closer than 6 m
        const xs = [], zs = [];
        for (let q = 0; q < line.length; q++) {
          const x = line[q].x * mpu, y = line[q].y * mpu;
          const k = xs.length;
          if (q === line.length - 1 || !k || Math.hypot(x - xs[k - 1], y - zs[k - 1]) > 6) { xs.push(x); zs.push(y); }
        }
        const k = xs.length;
        if (k < 2) continue;
        const ri = roads.length, s0 = pts.length / 2;
        roads.push({ n: nm, r, c, s: s0, k });
        for (let q = 0; q < k; q++) pts.push(latOf(zs[q] / mpu), lonOf(xs[q] / mpu));
        const cum = [0];
        for (let q = 1; q < k; q++) cum.push(cum[q - 1] + Math.hypot(xs[q] - xs[q - 1], zs[q] - zs[q - 1]));
        const at = (s) => {
          s = Math.max(0, Math.min(cum[k - 1], s));
          let j = 1;
          while (j < k - 1 && cum[j] < s) j++;
          const t = (s - cum[j - 1]) / Math.max(1e-6, cum[j] - cum[j - 1]);
          return [xs[j - 1] + (xs[j] - xs[j - 1]) * t, zs[j - 1] + (zs[j] - zs[j - 1]) * t];
        };
        const sp = ANCHOR_SPACING[c];
        for (let s = sp * (0.35 + 0.3 * ((ri * 0.618) % 1)); s < cum[k - 1]; s += sp) {
          const [x, y] = at(s);
          if (x < 0 || y < 0 || x >= ext * mpu || y >= ext * mpu) continue;
          const [ax, ay] = at(s - DIR_HALF), [bx, by] = at(s + DIR_HALF);
          const len = Math.hypot(bx - ax, by - ay);
          if (len < 1) continue;
          anchors.push(latOf(y / mpu), lonOf(x / mpu), (bx - ax) / len, (by - ay) / len, ri);
        }
      }
    }
  }
  const places = [];
  const P = L.place;
  if (P) {
    const pe = P.extent || 4096;
    for (let i = 0; i < P.length; i++) {
      const f = P.feature(i);
      if (f.type !== 1) continue;
      const p = f.properties, c = PLACE_CLS[p.class];
      if (!c) continue;
      const nm = nameOf(p);
      if (!nm) continue;
      const g = f.loadGeometry()[0][0];
      places.push({ n: nm, c, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + g.y / pe)) / n))) * 180) / Math.PI, lon: ((tx + g.x / pe) / n) * 360 - 180 });
    }
  }
  return { roads, pts: new Float64Array(pts), anchors: new Float64Array(anchors), places };
}
