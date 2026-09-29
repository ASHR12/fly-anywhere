import * as THREE from 'three';
import { TilesRenderer, WGS84_ELLIPSOID } from '3d-tiles-renderer';
import { GLTFExtensionsPlugin, TileCompressionPlugin, TilesFadePlugin } from '3d-tiles-renderer/plugins';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const D2R = Math.PI / 180;
const ROOT_PATH = '/v1/3dtiles/root.json';
const DOWN = new THREE.Vector3(0, -1, 0);
const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3(), _v = new THREE.Vector3();
const _e = new THREE.Vector3(), _n = new THREE.Vector3(), _u = new THREE.Vector3();
const _m = new THREE.Matrix4(), _c = { lat: 0, lon: 0, height: 0 };
const _hits = [];
const never = () => new Promise(() => {});
const materialsOf = (o) => (Array.isArray(o.material) ? o.material : [o.material]);
const FULL_LOAD = new URLSearchParams(location.search).has('full-load');
// the largest screen-space error allowed for a tile, in rendered (device) pixels: 20 is 10 CSS px on a 2x screen (the
// build before counted 14 CSS px); the loading view waits for a coarser 28 and the rest streams in once flying.
// Finer costs more than it shows: at 8 CSS px Rio needed 2.4x the tiles, ~2 GB and 54 fps for no visible gain near
// the jet (Google's finest tiles, ~2 m, are on screen already at 14)
export const ERROR_TARGET = 20, ERROR_TARGET_LOADING = 28;
// the start screen's Quality: 'balanced' is the above; 'sharpest' asks for finer tiles, keeps more of them and loads more
// at once (Google bills 3D tiles per root session, not per tile: the cost is fps, memory and loading time). 16 px:
// held over Paris at 2x it stays at 60 fps with 1.4x the tiles, where 12 fell to 38 fps and 10 to 24 for little more
// on screen; low over Midtown every finer target fills the 3 GB cache (so 16 is as sharp there as 10)
const PROFILES = {
  balanced: { errorTarget: ERROR_TARGET, loading: ERROR_TARGET_LOADING, cacheGB: [1.2, 2], cacheTiles: [10000, 16000], downloads: 40, parses: 10 },
  sharpest: { errorTarget: 16, loading: 24, cacheGB: [2, 3], cacheTiles: [16000, 24000], downloads: 64, parses: 16 },
};
// ?shipped: the settings of 8b203bd, for before / after comparisons (lean loading in flight, 14 CSS px at 1.5x, no
// mipmaps, no anisotropic filtering)
export const SHIPPED = new URLSearchParams(location.search).has('shipped');
const _size = new THREE.Vector2();
const _m2 = new THREE.Matrix4(), _m3 = new THREE.Matrix4(), _c3 = new THREE.Vector3(), _up3 = new THREE.Vector3(), _p3 = new THREE.Vector3();

function sessionOf(root) {
  const stack = [root];
  while (stack.length) {
    const t = stack.pop();
    const uri = t.content && t.content.uri;
    if (uri && uri.includes('session=')) return new URLSearchParams(uri.split('?')[1]).get('session');
    if (t.children) stack.push(...t.children);
  }
  return null;
}

/**
 * Google Photorealistic 3D Tiles through this site's own /v1/3dtiles/ (the server adds the key, the page never has
 * it). One root request per page load opens the session, which then rides on every tile request; a failed root is
 * retried once, then reported once and left pending (no more root requests, nothing in the console). A tile refused
 * for access (403), or rate-limited (429) for a whole minute, is reported the same way. Google's per-tile copyright lines are counted over the
 * visible tiles for the on-screen attribution, most frequent first, as the Map Tiles policies require.
 */
class GoogleSession {
  constructor(onFail) {
    this.name = 'FA_GOOGLE_SESSION';
    // ahead of the image overlay plugin (-15): the photo materials are replaced before it wraps them
    this.priority = -20;
    this.session = null;
    this.roots = 0;
    this.failed = null;
    this.onFail = onFail;
    this.credits = new Map();
    this._vis = ({ tile, visible }) => {
      const line = tile.engineData?.metadata?.asset?.copyright;
      if (!line) return;
      for (const raw of line.split(';')) {
        const k = raw.trim();
        if (!k) continue;
        const n = (this.credits.get(k) || 0) + (visible ? 1 : -1);
        if (n > 0) this.credits.set(k, n); else this.credits.delete(k);
      }
    };
  }
  init(tiles) { this.tiles = tiles; tiles.addEventListener('tile-visibility-change', this._vis); }
  dispose() { this.tiles.removeEventListener('tile-visibility-change', this._vis); }

  attribution() { return [...this.credits.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]).join('; '); }

  _fail(status, reason) {
    if (this.failed) return;
    this.failed = { status, reason };
    this.onFail(this.failed);
  }

  fetchData(url, options) {
    if (/image_overlay_tile_split/.test(url)) return null;   // the overlay plugin's own virtual tiles (it answers them)
    const u = new URL(url, location.href);
    if (u.origin !== location.origin || !u.pathname.startsWith('/v1/3dtiles/')) return null;
    if (this.failed) return never();
    if (u.pathname === ROOT_PATH) return this._root(u, options);
    if (this.session && !u.searchParams.has('session')) u.searchParams.set('session', this.session);
    return this._tile(u, options, 0);
  }

  /**
   * A tile request. Refused access (403) ends the session at once; "too many requests" (429) is usually Google's
   * per-minute limit, so the tile is asked again after 1, 2, 4, then 8 s, and only a minute of nothing but 429s ends
   * it (a burst of them no longer stops the flight).
   */
  async _tile(u, options, attempt) {
    const r = await fetch(u, options);
    if (r.status === 403) { this._fail(403, 'denied'); return never(); }
    if (r.status !== 429) { if (r.ok) this.throttledSince = 0; return r; }
    const now = performance.now();
    if (!this.throttledSince) this.throttledSince = now;
    if (now - this.throttledSince > 60000) { this._fail(429, 'quota'); return never(); }
    this.throttled = (this.throttled || 0) + 1;
    await new Promise((res) => setTimeout(res, 1000 * 2 ** Math.min(3, attempt)));
    if (this.failed || (options && options.signal && options.signal.aborted)) return never();
    return this._tile(u, options, attempt + 1);
  }

  async _root(u, options) {
    for (let attempt = 0; ; attempt++) {
      let status = 0, body = null;
      this.roots++;
      if (import.meta.env.DEV) console.info(`[tiles] root request ${this.roots} of this page load`);
      try {
        const r = await fetch(u, { ...options, cache: 'no-store' });
        status = r.status;
        body = await r.json().catch(() => null);
      } catch { status = 0; }
      if (status === 200 && body && body.root) { this.session = sessionOf(body.root); return body; }
      const reason = body && body.error ? (typeof body.error === 'string' ? body.error : body.error.status || 'error') : status ? `http-${status}` : 'network';
      if (attempt >= 1 || reason === 'no-key') { this._fail(status, reason); return never(); }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  /** Photo tiles carry their own light: unlit, shown as photographed (not tone-mapped again). */
  processTileModel(scene) {
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const mats = materialsOf(o).map((m) => {
        if (!m || m.isMeshBasicMaterial) return m;
        const b = new THREE.MeshBasicMaterial({ map: m.map || null, side: m.side, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest });
        m.dispose();
        return b;
      });
      o.material = Array.isArray(o.material) ? mats : mats[0];
    });
  }
}

/**
 * The world: Google's photorealistic Earth in a local frame at the chosen place, +X east, +Y up, +Z south (north is
 * -Z), origin on the WGS84 ellipsoid (heights are ellipsoidal). "Fly somewhere else" moves the frame and keeps the
 * session. Collision and height queries are rays against the displayed tiles (their meshes are the ground, the
 * buildings and the bridges in one); each ray only tests the meshes whose bounds its segment passes.
 */
export class PhotoWorld {
  constructor({ renderer, camera, scene, onRootFail }) {
    this.renderer = renderer; this.camera = camera;
    this.session = new GoogleSession(onRootFail);
    const tiles = new TilesRenderer(new URL(ROOT_PATH, location.href).href);
    tiles.registerPlugin(this.session);
    const draco = new DRACOLoader().setDecoderPath('/draco/').setWorkerLimit(8);
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
    // mipmaps stay on (the plugin turns them off by default: oblique facades and streets smear and shimmer without them)
    tiles.registerPlugin(new TileCompressionPlugin({ disableMipmaps: false }));
    tiles.registerPlugin(new TilesFadePlugin());
    // detail: the screen-space error target in rendered pixels (setSize), textures filtered across oblique surfaces
    this.quality = SHIPPED ? { errorTarget: 21, anisotropy: 1, mipmaps: false } : { errorTarget: ERROR_TARGET, anisotropy: renderer.capabilities.getMaxAnisotropy(), mipmaps: true };
    tiles.errorTarget = this.quality.errorTarget;
    // Google's bounding volumes miss geometry between them: rays test the displayed meshes instead
    tiles.accelerateRaycast = false;
    tiles.setCamera(camera);
    tiles.addEventListener('load-model', ({ scene: s, tile }) => { this._prepare(s); this._missing(s, tile); });
    this.inflated = { tiles: 0, maxM: 0 };
    this.tiles = tiles;
    this.loading = false;
    this.setProfile('balanced');
    this.setSize();
    this.group = tiles.group;
    scene.add(tiles.group);
    this.frame = new THREE.Matrix4();
    this.frameInv = new THREE.Matrix4();
    this.raycaster = new THREE.Raycaster();
    this.brightness = 1;
    this.version = 0;
    this.stats = { rayMs: 0, rays: 0, meshes: 0, acc: 0 };
    this.matTypes = {};
  }

  _prepare(s) {
    s.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = false; o.receiveShadow = false;
      for (const m of materialsOf(o)) {
        if (!m) continue;
        m.toneMapped = false; if (m.color) m.color.setScalar(this.brightness); this.matTypes[m.type] = (this.matTypes[m.type] || 0) + 1;
        this._texture(m.map);
      }
    });
  }

  /**
   * A tile's box encloses everything under it (3D Tiles requires it). Where the tile's own content lies far below its
   * box, the content lacks what its children have: Google's mid-level tiles over Dubai are flat photographed ground
   * while the Marina towers and the Burj Khalifa (828 m) exist only in the finest levels, yet they report 8-16 m of
   * geometric error, so the renderer kept them up to the last few hundred metres. The missing height is the real
   * error: a quarter of it (a tower is thin, not a whole surface) becomes the tile's geometric error, so detail is
   * chosen by what is actually missing. Tiles whose content fills their box are left alone.
   */
  _missing(scene, tile) {
    const bv = tile && tile.engineData && tile.engineData.boundingVolume, obb = bv && (bv.obb || bv.regionObb);
    if (!obb || !(tile.geometricError > 0)) return;
    if (!scene.parent) scene.updateMatrixWorld(true);
    const toTileset = scene.parent ? _m2.copy(scene.parent.matrixWorld).invert() : _m2.identity();
    // the box's centre and "up" (radial in the tileset's Earth-centred frame), its highest corner along it
    _c3.setFromMatrixPosition(obb.transform);
    _up3.copy(_c3).normalize();
    let bvTop = -Infinity;
    const b = obb.box;
    for (let i = 0; i < 8; i++) {
      _p3.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(obb.transform);
      bvTop = Math.max(bvTop, _p3.sub(_c3).dot(_up3));
    }
    let top = -Infinity;
    scene.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const g = o.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      _m3.multiplyMatrices(toTileset, o.matrixWorld);
      const gb = g.boundingBox;
      for (let i = 0; i < 8; i++) {
        _p3.set(i & 1 ? gb.max.x : gb.min.x, i & 2 ? gb.max.y : gb.min.y, i & 4 ? gb.max.z : gb.min.z).applyMatrix4(_m3);
        top = Math.max(top, _p3.sub(_c3).dot(_up3));
      }
    });
    if (!Number.isFinite(top) || !Number.isFinite(bvTop)) return;
    const missing = bvTop - top;
    if (missing > Math.max(40, 4 * tile.geometricError)) {
      tile.geometricError = Math.max(tile.geometricError, missing * 0.25);
      this.inflated.tiles++;
      this.inflated.maxM = Math.max(this.inflated.maxM, Math.round(missing));
    }
  }

  _texture(t) {
    if (!t) return;
    const q = this.quality;
    t.anisotropy = q.anisotropy;
    t.generateMipmaps = q.mipmaps;
    t.minFilter = q.mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  }

  /** Detail settings: { errorTarget (rendered px), anisotropy, mipmaps }; textures already loaded follow. */
  setQuality(q) {
    const texChanged = (q.anisotropy !== undefined && q.anisotropy !== this.quality.anisotropy) || (q.mipmaps !== undefined && q.mipmaps !== this.quality.mipmaps);
    Object.assign(this.quality, q);
    this.tiles.errorTarget = this.quality.errorTarget;
    if (texChanged) this.tiles.group.traverse((o) => { if (o.isMesh) for (const m of materialsOf(o)) if (m && m.map) { this._texture(m.map); m.map.needsUpdate = true; } });
    return { ...this.quality };
  }

  /** The photos' brightness (the Brightness keys): 1 is as photographed. */
  setBrightness(v) {
    this.brightness = v;
    this.tiles.group.traverse((o) => { if (o.isMesh) for (const m of materialsOf(o)) if (m && m.color) m.color.setScalar(v); });
  }

  setOrigin(lat, lon) {
    WGS84_ELLIPSOID.getEastNorthUpFrame(lat * D2R, lon * D2R, 0, _m);
    _m.extractBasis(_e, _n, _u);
    _p.setFromMatrixPosition(_m);
    this.frame.makeBasis(_e, _u, _n.negate()).setPosition(_p);
    this.frameInv.copy(this.frame).invert();
    const g = this.tiles.group;
    g.matrixAutoUpdate = false;
    g.matrix.copy(this.frameInv);
    g.matrix.decompose(g.position, g.quaternion, g.scale);
    g.updateMatrixWorld(true);
    // tiles kept active but hidden hang on the group without being its children: their world matrices would still be
    // the old place's, and rays here would hit that place's buildings and hills where they stood in its frame
    for (const t of this.tiles.activeTiles) { const s = t.engineData && t.engineData.scene; if (s) s.updateMatrixWorld(true); }
    this.lat = lat; this.lon = lon;
    this.version++;
  }

  toLatLon(x, y, z, out = {}) {
    _p.set(x, y, z).applyMatrix4(this.frame);
    WGS84_ELLIPSOID.getPositionToCartographic(_p, _c);
    out.lat = _c.lat / D2R; out.lon = _c.lon / D2R; out.height = _c.height;
    return out;
  }

  toLocal(lat, lon, height = 0, out = new THREE.Vector3()) {
    WGS84_ELLIPSOID.getCartographicToPosition(lat * D2R, lon * D2R, height, out);
    return out.applyMatrix4(this.frameInv);
  }

  /** The tiles' screen-space error is measured in rendered pixels (the library's own helper uses CSS pixels). */
  setSize() {
    const r = this.renderer, dpr = r.getPixelRatio();
    r.getSize(_size);
    this.tiles.setResolution(this.camera, _size.x * dpr, _size.y * dpr);
  }

  /**
   * Lean loading: only the tiles the view needs are fetched, nearest first, without the coarser levels above them; a
   * tile already on screen stands in until ALL the tiles under it are there. Wrong in flight: low between towers one
   * coarse tile covers hundreds of finer ones and stays on screen as a smear while they come (Dubai Marina, 2 400 px
   * of error against the 14 wanted); and without the coarser levels a flat mid-level tile can't be caught
   * (_missing). Off everywhere now except with ?shipped (the build before, for comparisons).
   */
  setLean(on) { this.tiles.loadAncestors = !on || FULL_LOAD; }

  /** The loading view waits for a coarser target than flight uses (a quicker start; the rest streams in). */
  setLoading(on) {
    this.loading = on;
    if (!SHIPPED) this.setQuality({ errorTarget: on ? this.profile.loading : this.profile.errorTarget });
  }

  /** The Quality setting, 'balanced' or 'sharpest' (PROFILES): the detail target, the cache, the jobs at once. */
  setProfile(name) {
    const t = this.tiles;
    this.profileName = PROFILES[name] ? name : 'balanced';
    const p = (this.profile = PROFILES[this.profileName]);
    // one HTTP/2 connection to this server carries all of these at once (the dev server's HTTP/1.1 queues them)
    t.downloadQueue.maxJobsPerOrigin = p.downloads;
    t.parseQueue.maxJobs = p.parses;
    // low over Midtown Manhattan the view needs well over the default cache (a full cache refuses the sharper tiles)
    t.lruCache.minBytesSize = p.cacheGB[0] * 2 ** 30;
    t.lruCache.maxBytesSize = p.cacheGB[1] * 2 ** 30;
    t.lruCache.minSize = p.cacheTiles[0];
    t.lruCache.maxSize = p.cacheTiles[1];
    if (!SHIPPED) this.setQuality({ errorTarget: this.loading ? p.loading : p.errorTarget });
    return { name: this.profileName, ...p };
  }

  update() { if (!this.session.failed) this.tiles.update(); }

  /**
   * Does the segment origin + dir * [0, far] pass the mesh's bounding sphere? The world-space sphere is cached per
   * frame origin and recomputed whenever the mesh's world matrix has moved since (a tile re-activated, re-parented).
   */
  _near(mesh, origin, dir, far) {
    let c = mesh.userData.faBounds;
    const w = mesh.matrixWorld.elements;
    if (!c || c.v !== this.version || c.x !== w[12] || c.y !== w[13] || c.z !== w[14]) {
      const g = mesh.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      c = mesh.userData.faBounds = { v: this.version, x: w[12], y: w[13], z: w[14], s: g.boundingSphere.clone().applyMatrix4(mesh.matrixWorld) };
    }
    const s = c.s;
    const t = Math.max(0, Math.min(far, _v.subVectors(s.center, origin).dot(dir)));
    return _v.copy(dir).multiplyScalar(t).add(origin).distanceToSquared(s.center) <= s.radius * s.radius;
  }

  /** First surface hit from `origin` along `dir` (unit) within `far` metres, or null; `info.error` = its tile's geometric error. */
  hit(origin, dir, far, out, info) {
    const t0 = performance.now();
    const R = this.raycaster;
    R.set(origin, dir); R.near = 0; R.far = far;
    _hits.length = 0;
    let meshes = 0;
    for (const tile of this.tiles.activeTiles) {
      const s = tile.engineData && tile.engineData.scene;
      if (!s) continue;
      s.traverse((o) => {
        if (!o.isMesh || !this._near(o, origin, dir, far)) return;
        meshes++;
        const n0 = _hits.length;
        o.raycast(R, _hits);
        for (let i = n0; i < _hits.length; i++) _hits[i].faTile = tile;
      });
    }
    let best = null;
    for (const h of _hits) if (h.distance <= far && (!best || h.distance < best.distance)) best = h;
    const ms = performance.now() - t0;
    this.stats.rayMs = this.stats.rayMs * 0.95 + ms * 0.05; this.stats.rays++; this.stats.meshes = meshes; this.stats.acc += ms;
    if (!best) return null;
    if (out) out.copy(best.point);
    if (info) info.error = best.faTile ? best.faTile.geometricError : Infinity;
    return best.distance;
  }

  /**
   * Height of the surface (ground, roof, bridge deck) under (x, z), looking down from `top`; null before tiles load.
   * `info.error` = the geometric error of the tile hit (the first, coarsest tiles are chords of the curved Earth that
   * sag hundreds of metres under the ground: ~290 m for a 120 km tile).
   */
  surfaceBelow(x, z, top = 9000, depth = 12000, info) {
    const d = this.hit(_o.set(x, top, z), DOWN, depth, _d, info);
    return d === null ? null : _d.y;
  }

  /**
   * How far the view is from full detail. Over the tiles in use this frame: `coarse` = visible tiles whose screen-space
   * error is still over 1.5 x the target although they have finer children, `worst` = the largest such error (px),
   * `held` = tiles loaded but held back behind a coarser tile standing in for them, `finestNear` / `finest` = the
   * smallest geometric error on screen within 400 m of the camera / anywhere (metres: a few with Google's buildings,
   * tens over the plain globe), `nearestM` = the distance to the closest visible tile.
   */
  detail(k = 1.5) {
    const t = this.tiles, lim = t.errorTarget * k, frame = t.frameCount;
    const d = { coarse: 0, worst: 0, held: 0, finestNear: null, finest: null, nearestM: null, visible: 0 };
    const over = [];
    // (its own walk: the library's traverse() ends the whole walk, not the subtree, when the callback returns true)
    const stack = t.root ? [t.root] : [];
    while (stack.length) {
      const tile = stack.pop(), tr = tile.traversal;
      if (!tr || tr.lastFrameVisited !== frame || !tr.used) continue;
      if (tile.children) for (const c of tile.children) stack.push(c);
      if (tr.kicked && tile.internal.loadingState === 4) d.held++;
      if (!tr.visible) continue;
      d.visible++;
      const ge = tile.geometricError, dist = tr.distanceFromCamera;
      if (d.finest === null || ge < d.finest) d.finest = ge;
      if (dist < 400 && (d.finestNear === null || ge < d.finestNear)) d.finestNear = ge;
      if (d.nearestM === null || dist < d.nearestM) d.nearestM = Math.round(dist);
      if (tr.error > lim && tile.children && tile.children.length > 0) over.push(tile);
    }
    // a tile already at the finest level Google has here (within 1.5x of the finest on screen) can't get sharper
    const floor = (d.finest ?? 0) * 1.5;
    for (const tile of over) {
      if (tile.geometricError <= floor) continue;
      d.coarse++;
      if (tile.traversal.error > d.worst) d.worst = Math.round(tile.traversal.error);
    }
    return d;
  }

  progress() {
    const t = this.tiles;
    return { frac: t.root ? t.loadProgress : 0, root: !!t.root, downloading: t.stats.downloading, parsing: t.stats.parsing, queued: t.stats.queued, visible: t.visibleTiles.size };
  }

  attribution() { return this.tiles.visibleTiles.size ? this.session.attribution() : ''; }

  info() {
    const t = this.tiles, s = t.stats;
    return { roots: this.session.roots, session: !!this.session.session, failed: this.session.failed, throttled: this.session.throttled || 0, visible: t.visibleTiles.size, active: t.activeTiles.size, queued: s.queued, downloading: s.downloading, parsing: s.parsing, loaded: s.loaded, failedTiles: s.failed, cacheMB: Math.round((t.lruCache.cachedBytes || 0) / 2 ** 20), inflated: { ...this.inflated }, rayMs: +this.stats.rayMs.toFixed(2), rayMeshes: this.stats.meshes, progress: +(t.root ? t.loadProgress : 0).toFixed(3), errorTarget: t.errorTarget, materials: this.matTypes };
  }
}
