import * as THREE from 'three';

/**
 * Where am I: the HUD location line ("Over Rue de Rivoli · Quartier des Halles", the area and city above ~1 500 m) and
 * road names along the major roads below ~600 m over the surface, on Google's photographed ground. Names come from
 * NameTiles (OpenStreetMap via OpenFreeMap, already in the world frame); this only picks and draws them on one overlay
 * canvas. Each anchor's height is one ray down onto the tiles, cached (tried again later where no tile was loaded yet,
 * and re-measured once or twice as the jet closes in and sharper tiles replace coarse ones); a label is only shown
 * while its road point is in sight, or hidden only by the buildings along it (a line-of-sight ray per shown label
 * about twice a second).
 *
 * Orientation: a label runs along its road on screen but is measured against the horizon, not the screen: its angle
 * relative to the projected vertical is eased (~0.2 s) and the camera's roll is added back exactly, so a bank turns it
 * with the ground under it and a turn eases it round; the text never reads upside down (a new label only where its road
 * lies within 62 degrees of level; one that would pass 88 fades out instead of flipping).
 */
const D2R = Math.PI / 180;
const MAX_ON = 5, TOPK = 40;
const NEAR_R = 2000;                    // anchors considered within this horizontal distance of the camera
const LOW_ON = 620, LOW_FULL = 450;     // road names fade in below 620 m over the surface, full below 450 m
const HIGH_UP = 1500, HIGH_DOWN = 1200; // the location line switches to area · city above 1 500 m (back below 1 200)
const CLS_W = [0.7, 0.85, 1.0, 1.2, 1.35, 1.5, 1.6];
const MIN_CLS = 2;                      // tertiary roads and up (and the road below the jet)
const LIFT = 2;                         // metres over the surface found by the ray
const NEW_MAX = 62 * D2R, KEEP_MAX = 88 * D2R;
const TURN_RATE = 5;
const RAYS_PER_FRAME = 3, RAY_MS = 1.2, VIS_EVERY = 0.45;
const FONT_MAJOR = '600 13.5px Inter, "SF Pro Text", system-ui, sans-serif';
const FONT_MINOR = '600 12.5px Inter, "SF Pro Text", system-ui, sans-serif';
const HALO = 'rgba(8, 12, 16, 0.82)', INK = 'rgba(255, 255, 255, 0.96)', INK_OVER = 'rgba(255, 236, 190, 0.98)';
// the jet on screen (centre x, y and radii as fractions of the view) per camera view: no label over it
const JET = { chase: [0.5, 0.665, 0.13, 0.14], near: [0.5, 0.66, 0.19, 0.2], cockpit: [0.5, 0.5, 0.07, 0.09] };
// HUD elements the labels keep clear of (their boxes, measured from the page)
const ZONES = ['.hud-place', '#hud-fps', '.hud-main', '#hud-agl', '#hud-flags', '#hud-hint', '#attrib', '#osm-credit', '#hud-toast.on', '#hud-banner.on'];
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = (a) => { a %= 2 * Math.PI; return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; };
const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _h = new THREE.Vector3();
const STREET_SIDE = 45;

export class RoadNames {
  constructor({ hud, where, credit, photo }) {
    this.photo = photo;
    this.where = where; this.credit = credit;
    this.enabled = true;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'road-names';
    hud.insertBefore(this.canvas, hud.firstChild);
    this.ctx = this.canvas.getContext('2d');
    this.dpr = 1; this.W = 1; this.H = 1;
    this._resize();
    window.addEventListener('resize', () => this._resize());
    this.vp = new THREE.Matrix4(); this.v4 = new THREE.Vector4();
    this.scr = { x: 0, y: 0 };
    this.locT = 0; this.high = false;
    this.shown = ''; this.want = ''; this.whereA = 0; this.whereTarget = 0;
    this.parts = { road: null, area: null, city: null, high: false };
    this.kP = new Float32Array(TOPK); this.kT = new Array(TOPK).fill(null); this.kI = new Int32Array(TOPK); this.kN = 0;
    this.boxes = new Float32Array(MAX_ON * 4); this.boxText = new Array(MAX_ON).fill(null); this.boxN = 0;
    this.zones = []; this.zonesT = 0;
    this.slots = Array.from({ length: MAX_ON + 2 }, () => ({ t: null, ai: -1, rec: null, x: 0, y: 0, z: 0, ux: 0, uz: 0, alpha: 0, target: 0, keep: false, over: false, flip: 0, rel: 0, fresh: true, vis: -1, visT: 0 }));
    this.rays = [];
    this.pickT = 0; this.drawn = false; this.time = 0; this.creditOn = false;
    this.stats = { heightRays: 0, visRays: 0, rayMs: 0 };
  }

  setEnabled(on) { this.enabled = !!on; }

  reset() {
    for (const s of this.slots) { s.t = null; s.rec = null; s.alpha = 0; s.target = 0; s.vis = -1; }
    this.rays.length = 0;
    this.shown = ''; this.want = ''; this.whereA = 0; this.whereTarget = 0;
    this.parts.road = this.parts.area = this.parts.city = null;
    if (this.where) { this.where.textContent = ''; this.where.style.opacity = '0'; }
    this._setCredit(false);
    this._clear();
  }

  _resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = window.innerWidth; this.H = window.innerHeight;
    this.canvas.width = Math.round(this.W * this.dpr); this.canvas.height = Math.round(this.H * this.dpr);
    this.zonesT = 0;
  }

  _clear() {
    if (!this.drawn) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.drawn = false;
  }

  _setCredit(on) {
    if (on === this.creditOn || !this.credit) return;
    this.creditOn = on;
    this.credit.classList.toggle('hidden', !on);
    this.zonesT = 0;
  }

  _project(x, y, z) {
    const v = this.v4.set(x, y, z, 1).applyMatrix4(this.vp);
    if (v.w < 1) return false;
    this.scr.x = (v.x / v.w * 0.5 + 0.5) * this.W; this.scr.y = (0.5 - v.y / v.w * 0.5) * this.H;
    return true;
  }

  /**
   * The road's angle at an anchor measured from the horizon (screen radians, clockwise positive) and the angle of the
   * projected vertical there (the camera's roll and the perspective's lean), or null off screen.
   */
  _angles(x, y, z, ux, uz, out) {
    if (!this._project(x, y, z)) return null;
    const sx = this.scr.x, sy = this.scr.y;
    if (!this._project(x + ux * 30, y, z + uz * 30)) return null;
    const road = Math.atan2(this.scr.y - sy, this.scr.x - sx);
    // (straight down, the projected vertical points away from the middle: there labels are upright on the screen)
    let up = -Math.PI / 2;
    if (!this.topDown && this._project(x, y + 30, z) && Math.hypot(this.scr.x - sx, this.scr.y - sy) > 2) up = Math.atan2(this.scr.y - sy, this.scr.x - sx);
    out.sx = sx; out.sy = sy; out.up = up; out.rel = wrap(road - up - Math.PI / 2);
    return out;
  }

  /** The page boxes to keep clear of, re-measured twice a second (they move with the text in them). */
  _zones(dt) {
    this.zonesT -= dt;
    if (this.zonesT > 0) return;
    this.zonesT = 0.5;
    this.zones.length = 0;
    for (const sel of ZONES) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      this.zones.push([r.left - 10, r.top - 8, r.right + 10, r.bottom + 8]);
    }
  }

  /**
   * Per frame, after the camera moved. `data` = NameTiles; `jet` = aircraft position; `below` = the surface height
   * under it (null before the tiles); `view` = camera view name; `flying` = false on the loading screen.
   */
  update(dt, camera, data, jet, below, view, flying = true) {
    this.time += dt;
    this.topDown = view === 'top';
    this.jet = jet;
    const names = data.names;
    if (!flying) { this._setCredit(false); this._clear(); return; }
    const agl = below === null ? Infinity : jet.y - below;
    this.locT -= dt;
    if (this.locT <= 0) {
      const step = 0.2 - this.locT; this.locT = 0.2;
      const h = names.locate(jet.x, jet.z, step);
      if (this.high ? agl < HIGH_DOWN : agl > HIGH_UP) this.high = !this.high;
      const P = this.parts;
      const road = this.high ? null : h.road || null, area = h.area || null, city = this.high ? h.city || null : null;
      if (road !== P.road || area !== P.area || city !== P.city || this.high !== P.high) {
        P.road = road; P.area = area; P.city = city; P.high = this.high;
        const a = this.high ? area : road ? `Over ${road}` : area;
        const b = this.high ? city : road ? area : null;
        this.want = a && b ? `${a} · ${b}` : a || b || '';
      }
    }
    if (this.where) {
      if (this.want !== this.shown) {
        this.whereA -= dt * 6;
        if (this.whereA <= 0) { this.whereA = 0; this.shown = this.want; this.where.textContent = this.shown; }
      } else if (this.shown && this.whereA < 1) this.whereA = Math.min(1, this.whereA + dt * 4);
      const o = this.shown ? this.whereA : 0;
      if (o !== this.whereTarget) { this.whereTarget = o; this.where.style.opacity = o.toFixed(2); }
    }

    const lowK = this.enabled ? 1 - smooth(LOW_FULL, LOW_ON, agl) : 0;
    let any = false;
    for (const s of this.slots) if (s.rec && (s.alpha > 0.01 || s.target > 0)) { any = true; break; }
    if (lowK <= 0 && !any) { this._clear(); this._setCredit(!!this.shown); return; }
    camera.updateMatrixWorld();
    this.camera = camera;
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const cam = camera.position;
    this._zones(dt);
    this.pickT -= dt;
    if (this.pickT <= 0) { this.pickT = 0.1; this._pick(names, cam, lowK, view); }
    this._rays(cam);
    const drew = this._draw(dt, cam, lowK);
    this._setCredit(drew || !!this.shown);
  }

  _pick(names, cam, lowK, view) {
    for (const s of this.slots) s.keep = false;
    if (lowK <= 0) { for (const s of this.slots) s.target = 0; return; }
    const over = names.here.road;
    // only anchors ahead: within ~70 degrees of the camera's heading (the rest could not be on screen); straight down,
    // all round (the screen test below sorts them)
    const e = this.camera.matrixWorld.elements;
    let fx = -e[8], fz = -e[10];
    const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
    const ahead = view !== 'top';
    this.kN = 0;
    for (const t of names.tiles.values()) {
      const A = t.anchors;
      for (let i = 0; i < A.length; i += 5) {
        const dx = A[i] - cam.x, dz = A[i + 1] - cam.z, d2 = dx * dx + dz * dz;
        if (d2 > NEAR_R * NEAR_R || (ahead && dx * fx + dz * fz < 0.34 * Math.sqrt(d2))) continue;
        const rec = t.roads[A[i + 4]];
        const isOver = over !== '' && rec.text === over;
        if (rec.c < MIN_CLS && !isOver) continue;
        let p = CLS_W[rec.c] / (1 + Math.sqrt(d2) / 700);
        if (isOver) p *= 2.5;
        for (const s of this.slots) if (s.t === t && s.ai === i && s.alpha > 0.05) { p *= 1.4; break; }
        this._insert(p, t, i);
      }
    }
    this.boxN = 0;
    const W = this.W, H = this.H;
    let jz = JET[view] || JET.chase;
    // straight down the jet's size on screen follows the zoom: 10 m round it, wherever it projects
    if (this.topDown && this.jet && this._project(this.jet.x, this.jet.y, this.jet.z)) {
      const ry = 10 / (2 * Math.max(1, cam.y - this.jet.y) * Math.tan((this.camera.fov * D2R) / 2)) + 0.02;
      jz = this._jz || (this._jz = [0, 0, 0, 0]);
      jz[0] = this.scr.x / W; jz[1] = this.scr.y / H; jz[2] = (ry * H) / W; jz[3] = ry;
    }
    const ctx = this.ctx, ang = this._ang || (this._ang = {});
    const why = this.why = { candidates: this.kN, height: 0, offScreen: 0, steep: 0, jet: 0, overlap: 0 };
    this.rays.length = 0;
    for (let k = 0; k < this.kN; k++) {
      const t = this.kT[k], i = this.kI[k], A = t.anchors, rec = t.roads[A[i + 4]], a = i / 5;
      const x = A[i], z = A[i + 1];
      const d = Math.hypot(x - cam.x, z - cam.z);
      // the anchor's height: one cached ray, again when the jet is much closer than it was (sharper tiles by then)
      const h = t.h[a];
      if ((Number.isNaN(h) || (t.hFrom[a] > Math.max(400, d * 1.8) && t.hRays[a] < 4)) && t.hTry[a] <= this.time && this.rays.length < 24) this.rays.push(t, a);
      if (this.boxN >= MAX_ON) continue;
      if (Number.isNaN(h)) { why.height++; continue; }
      const y = h + LIFT;
      let slot = null;
      for (const q of this.slots) if (q.t === t && q.ai === i && q.rec) { slot = q; break; }
      if (!this._angles(x, slot && slot.yShow !== undefined ? slot.yShow : y, z, A[i + 2], A[i + 3], ang)) { why.offScreen++; continue; }
      const sx = ang.sx, sy = ang.sy;
      if (sx < 40 || sx > W - 40 || sy < 40 || sy > H - 40) { why.offScreen++; continue; }
      // the reading side is fixed when a label appears: a shown one is never flipped, a new one only on a level-ish road
      const flip = slot ? slot.flip : Math.abs(ang.rel) <= Math.PI / 2 ? 0 : Math.PI;
      const r = wrap(ang.rel + flip);
      if (Math.abs(r) > (slot ? KEEP_MAX : NEW_MAX)) { why.steep++; continue; }
      if (!rec.w) { ctx.font = rec.c >= 4 ? FONT_MAJOR : FONT_MINOR; rec.w = ctx.measureText(rec.label).width; }
      const shown = r + ang.up + Math.PI / 2;
      const c = Math.abs(Math.cos(shown)), s = Math.abs(Math.sin(shown));
      const hw = (c * (rec.w + 10) + s * 18) / 2, hh = (s * (rec.w + 10) + c * 18) / 2;
      const b0 = sx - hw, b1 = sy - hh, b2 = sx + hw, b3 = sy + hh;
      // the label's box stays out of the jet's ellipse (its nearest point to the jet's centre)
      const jx = jz[0] * W, jy = jz[1] * H;
      const ex = (Math.max(b0, Math.min(jx, b2)) - jx) / (jz[2] * W), ey = (Math.max(b1, Math.min(jy, b3)) - jy) / (jz[3] * H);
      if (ex * ex + ey * ey < 1) { why.jet++; continue; }
      let clash = false, same = 0;
      for (let j = 0; j < this.boxN && !clash; j++) {
        const o = j * 4, B = this.boxes;
        if (b0 < B[o + 2] && B[o] < b2 && b1 < B[o + 3] && B[o + 1] < b3) clash = true;
        if (this.boxText[j] === rec.text) { same++; if (same >= 2 || Math.hypot((B[o] + B[o + 2]) / 2 - sx, (B[o + 1] + B[o + 3]) / 2 - sy) < 300) clash = true; }
      }
      if (!clash) for (const zr of this.zones) if (b0 < zr[2] && zr[0] < b2 && b1 < zr[3] && zr[1] < b3) { clash = true; break; }
      if (clash) { why.overlap++; continue; }
      const o = this.boxN * 4;
      this.boxes[o] = b0; this.boxes[o + 1] = b1; this.boxes[o + 2] = b2; this.boxes[o + 3] = b3;
      this.boxText[this.boxN] = rec.text; this.boxN++;
      if (!slot) {
        for (const q of this.slots) if (!q.rec || (q.target === 0 && q.alpha < 0.02)) { slot = q; break; }
        if (!slot) continue;
        slot.t = t; slot.ai = i; slot.rec = rec; slot.alpha = 0; slot.flip = flip; slot.fresh = true; slot.vis = -1; slot.visT = 0; slot.yShow = undefined;
      }
      slot.x = x; slot.y = y; slot.z = z; slot.ux = A[i + 2]; slot.uz = A[i + 3];
      slot.keep = true; slot.over = rec.text === names.here.road;
      slot.target = lowK * (1 - smooth(1300, NEAR_R, d));
    }
    for (const s of this.slots) if (!s.keep) s.target = 0;
  }

  _insert(p, t, i) {
    let n = this.kN;
    if (n === TOPK && p <= this.kP[TOPK - 1]) return;
    if (n < TOPK) n++;
    let j = n - 1;
    while (j > 0 && this.kP[j - 1] < p) { this.kP[j] = this.kP[j - 1]; this.kT[j] = this.kT[j - 1]; this.kI[j] = this.kI[j - 1]; j--; }
    this.kP[j] = p; this.kT[j] = t; this.kI[j] = i;
    this.kN = n;
  }

  /** A few cached height rays a frame (nearest candidates first), then one line-of-sight check of a shown label. */
  _rays(cam) {
    const P = this.photo, t0 = performance.now();
    let n = 0;
    while (this.rays.length && n < RAYS_PER_FRAME && performance.now() - t0 < RAY_MS) {
      const t = this.rays.shift(), a = this.rays.shift();
      const x = t.anchors[a * 5], z = t.anchors[a * 5 + 1];
      const h = P.surfaceBelow(x, z);
      n++; this.stats.heightRays++;
      if (h === null) { t.hTry[a] = this.time + 0.8; continue; }
      t.h[a] = h; t.hFrom[a] = Math.hypot(x - cam.x, z - cam.z); t.hTry[a] = this.time + 1.5; t.hRays[a]++;
    }
    let best = null;
    for (const s of this.slots) {
      if (!s.rec || s.target <= 0) continue;
      const due = s.vis < 0 ? -1 : s.visT;
      if (due <= this.time - VIS_EVERY && (!best || due < (best.vis < 0 ? -1 : best.visT))) best = s;
    }
    if (best && performance.now() - t0 < RAY_MS * 1.5) {
      // in sight, or hidden only by the street's own edge; hidden by towers in front, the label floats over its street
      // at their height when that point is in sight (a canyon between towers)
      const seen = (y) => {
        _d.set(best.x - cam.x, y - cam.y, best.z - cam.z);
        const dist = _d.length();
        _d.divideScalar(dist);
        this.stats.visRays++;
        return P.hit(_o.copy(cam), _d, Math.max(0, dist - 25), _h) === null || Math.hypot(_h.x - best.x, _h.z - best.z) < Math.max(STREET_SIDE, dist * 0.08);
      };
      best.vis = 0;
      if (seen(best.y)) { best.vis = 1; best.yShow = best.y; }
      else {
        const top = _h.y + 12;
        if (top > best.y + 20 && top < best.y + 450 && top < cam.y - 20 && seen(top)) { best.vis = 1; best.yShow = top; }
      }
      best.visT = this.time;
    }
    this.stats.rayMs = this.stats.rayMs * 0.95 + (performance.now() - t0) * 0.05;
  }

  _draw(dt, cam, lowK) {
    const ctx = this.ctx, dpr = this.dpr, ang = this._angD || (this._angD = {});
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.strokeStyle = HALO; ctx.lineWidth = 3.6;
    let drew = false;
    const ease = 1 - Math.exp(-TURN_RATE * dt);
    for (const s of this.slots) {
      if (!s.rec) continue;
      const tgt = lowK > 0 && s.vis === 1 ? s.target : 0;
      s.alpha += (tgt - s.alpha) * (1 - Math.exp(-(tgt > s.alpha ? 5 : 8) * dt));
      if (s.target === 0 && s.alpha < 0.02) { s.rec = null; s.t = null; s.ai = -1; continue; }
      if (!this._angles(s.x, s.yShow ?? s.y, s.z, s.ux, s.uz, ang)) continue;
      const r = Math.max(-KEEP_MAX, Math.min(KEEP_MAX, wrap(ang.rel + s.flip)));
      if (s.fresh) { s.rel = r; s.fresh = false; } else s.rel = wrap(s.rel + wrap(r - s.rel) * ease);
      if (s.alpha < 0.01) continue;
      const a = s.rel + ang.up + Math.PI / 2;
      const c = Math.cos(a), sn = Math.sin(a);
      ctx.setTransform(c * dpr, sn * dpr, -sn * dpr, c * dpr, ang.sx * dpr, ang.sy * dpr);
      ctx.globalAlpha = s.alpha;
      ctx.font = s.rec.c >= 4 ? FONT_MAJOR : FONT_MINOR;
      ctx.fillStyle = s.over ? INK_OVER : INK;
      ctx.strokeText(s.rec.label, 0, 0);
      ctx.fillText(s.rec.label, 0, 0);
      drew = true;
    }
    ctx.globalAlpha = 1;
    this.drawn = drew || this.drawn;
    if (!drew) this._clear();
    return drew;
  }

  info() {
    return {
      enabled: this.enabled, where: this.shown, credit: this.creditOn, stats: { ...this.stats, rayMs: +this.stats.rayMs.toFixed(3) }, why: this.why,
      placed: this.slots.filter((s) => s.rec && s.target > 0).map((s) => ({ label: s.rec.label, vis: s.vis, alpha: +s.alpha.toFixed(2) })),
      shown: this.slots.filter((s) => s.rec && s.alpha > 0.3).map((s) => ({ label: s.rec.label, cls: s.rec.c, alpha: +s.alpha.toFixed(2), deg: Math.round((s.rel * 180) / Math.PI), x: Math.round(s.x), y: Math.round(s.y), z: Math.round(s.z) })),
    };
  }
}
