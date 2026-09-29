import * as THREE from 'three';
import { Names } from './Names.js';

/**
 * Road and place names around the camera from OpenFreeMap's vector tiles, fetched through this site's own /ofm/
 * (the server passes only the TileJSON and the tiles on): z14 tiles within ~2.3 km for the roads (and their
 * neighbourhoods), 3 x 3 rings of z13 and z10 tiles for the suburbs, towns and cities. The worker returns lat / lon;
 * every point is put into the photo world's frame with PhotoWorld.toLocal (exact on the WGS84 ellipsoid), and the
 * whole set is dropped when the frame moves to another place. Each z14 tile also brings a water mask (`waterAt`).
 */
const Z = 14, NEAR = 2300, DROP = 3400, MAX_JOBS = 3;
const EARTH_C = 40075016.685578488, D2R = Math.PI / 180;
const TILEJSON = '/ofm/planet';
const TEMPLATE = /^https:\/\/tiles\.openfreemap\.org(\/planet\/[\w.-]+\/)\{z\}\/\{x\}\/\{y\}\.pbf$/;
const _v = new THREE.Vector3();

const tileXY = (z, lat, lon) => {
  const n = 2 ** z, s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * D2R);
  return { tx: ((lon + 180) / 360) * n, ty: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
};

export class NameTiles {
  constructor(photo) {
    this.photo = photo;
    this.names = new Names();
    this.worker = null;
    this.tiles = new Map();
    this.water = new Map();
    this.jobs = new Map();
    this.nextId = 1; this.inFlight = 0; this.timer = 0;
    this.template = null; this.tj = null;
    this.version = -1;
    this._ll = {};
  }

  _tileJson() {
    if (this.tj) return;
    this.tj = fetch(TILEJSON)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j) => {
        const m = j && j.tiles && TEMPLATE.exec(j.tiles[0]);
        if (!m) throw new Error('unexpected TileJSON');
        this.template = `/ofm${m[1]}{z}/{x}/{y}.pbf`;
      })
      .catch(() => { setTimeout(() => { this.tj = null; }, 5000); });
  }

  clear() {
    this.tiles.clear(); this.water.clear(); this.jobs.clear(); this.names.clear();
    this.inFlight = 0; this.timer = 0;
  }

  _job(type, z, x, y) {
    const key = `${z}/${x}/${y}`, id = this.nextId++;
    this.tiles.set(key, { z, x, y, state: 'loading' });
    this.jobs.set(id, { key, type, version: this.version });
    this.inFlight++;
    this.worker.postMessage({ type, id, z, x, y, url: this.template.replace('{z}', z).replace('{x}', x).replace('{y}', y) });
  }

  /** Every ~0.4 s: request the tiles around the camera (nearest first), drop the ones left behind. */
  update(dt, cam) {
    const P = this.photo;
    if (P.version !== this.version) { this.clear(); this.version = P.version; }
    this._tileJson();
    if (!this.template) return;
    if (!this.worker) {
      this.worker = new Worker(new URL('./namesWorker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => this._onResult(e.data);
    }
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.4;
    const ll = P.toLatLon(cam.x, cam.y, cam.z, this._ll);
    const { tx, ty } = tileXY(Z, ll.lat, ll.lon);
    const w = (EARTH_C * Math.cos(ll.lat * D2R)) / 2 ** Z;
    const dist = (x, y) => Math.hypot(Math.max(x - tx, 0, tx - x - 1), Math.max(y - ty, 0, ty - y - 1)) * w;
    for (const [key, t] of this.tiles) {
      if (t.z !== Z || t.state === 'loading' || dist(t.x, t.y) < DROP) continue;
      this.tiles.delete(key); this.water.delete(key); this.names.dropTile(key);
    }
    const want = [];
    const fx = Math.floor(tx), fy = Math.floor(ty);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const d = dist(fx + dx, fy + dy);
      if (d < NEAR && !this.tiles.has(`${Z}/${fx + dx}/${fy + dy}`)) want.push([d, fx + dx, fy + dy]);
    }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, x, y] of want) { if (this.inFlight >= MAX_JOBS) return; this._job('names', Z, x, y); }
    for (const z of [13, 10]) {
      const r = tileXY(z, ll.lat, ll.lon), cx = Math.floor(r.tx), cy = Math.floor(r.ty);
      for (const [key, t] of this.tiles) {
        if (t.z !== z || t.state === 'loading') continue;
        if (Math.abs(t.x - cx) > 2 || Math.abs(t.y - cy) > 2) { this.tiles.delete(key); this.names.dropPlaces(key); }
      }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (this.inFlight >= MAX_JOBS) return;
        if (!this.tiles.has(`${z}/${cx + dx}/${cy + dy}`)) this._job('places', z, cx + dx, cy + dy);
      }
    }
  }

  _places(list) {
    const out = [];
    for (const p of list) { this.photo.toLocal(p.lat, p.lon, 0, _v); out.push({ n: p.n, c: p.c, x: _v.x, z: _v.z }); }
    return out;
  }

  _onResult(m) {
    const job = this.jobs.get(m.id);
    if (!job) return;
    this.jobs.delete(m.id);
    this.inFlight = Math.max(0, this.inFlight - 1);
    const t = this.tiles.get(job.key);
    if (!t || job.version !== this.version) return;
    if (!m.ok) { this.tiles.delete(job.key); return; }   // asked again on a later pass
    t.state = 'ready';
    if (job.type === 'places') { this.names.setPlaces(job.key, this._places(m.places)); return; }
    const P = this.photo, src = m.pts, a = m.anchors;
    const pts = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 2) { P.toLocal(src[i], src[i + 1], 0, _v); pts[i] = _v.x; pts[i + 1] = _v.z; }
    const anchors = new Float32Array(a.length);
    for (let i = 0; i < a.length; i += 5) {
      P.toLocal(a[i], a[i + 1], 0, _v);
      anchors[i] = _v.x; anchors[i + 1] = _v.z; anchors[i + 2] = a[i + 2]; anchors[i + 3] = a[i + 3]; anchors[i + 4] = a[i + 4];
    }
    this.names.setTile(job.key, { roads: m.roads, pts, anchors, places: this._places(m.places) });
    if (m.water) this.water.set(job.key, m.water);
  }

  /** 1 over water (sea, lake, riverbank), 0 over land, null until its z14 tile is in (asked for then). */
  waterAt(lat, lon) {
    const { tx, ty } = tileXY(Z, lat, lon), x = Math.floor(tx), y = Math.floor(ty), key = `${Z}/${x}/${y}`;
    const m = this.water.get(key);
    if (!m) {
      if (this.template && this.worker && !this.tiles.has(key)) this._job('names', Z, x, y);
      return null;
    }
    const n = Math.round(Math.sqrt(m.length));
    return m[Math.min(n - 1, Math.floor((ty - y) * n)) * n + Math.min(n - 1, Math.floor((tx - x) * n))];
  }

  info() { return { template: !!this.template, tiles: this.tiles.size, inFlight: this.inFlight, ...this.names.info() }; }

  dispose() { if (this.worker) this.worker.terminate(); this.worker = null; this.clear(); }
}
