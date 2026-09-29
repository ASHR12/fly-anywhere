import * as THREE from 'three';
import { mergeGeometries as _merge, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const mergeGeometries = _merge;
export { mergeVertices };

/* -------------------------------------------------------------------------- */
/* Rounded polygon profiles                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Builds a profile of constant topology from key points.
 * Every key point emits `k` samples along a quadratic fillet. A key point with
 * r = 0 emits k coincident samples, which yields a hard shading edge after
 * computeVertexNormals() because the degenerate faces contribute no normal.
 *
 * @param {Array<{x:number,y:number,r?:number}>} keys
 * @param {number} k samples per corner (>= 2)
 * @param {boolean} closed
 * @returns {THREE.Vector2[]}
 */
export function roundedProfile(keys, k = 4, closed = true) {
  const n = keys.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = keys[i];
    const r = Math.max(0, Math.min(0.5, p.r ?? 0));
    const isEnd = !closed && (i === 0 || i === n - 1);
    if (isEnd || r === 0) {
      for (let s = 0; s < k; s++) out.push(new THREE.Vector2(p.x, p.y));
      continue;
    }
    const prev = keys[(i - 1 + n) % n];
    const next = keys[(i + 1) % n];
    const ax = p.x + (prev.x - p.x) * r;
    const ay = p.y + (prev.y - p.y) * r;
    const bx = p.x + (next.x - p.x) * r;
    const by = p.y + (next.y - p.y) * r;
    for (let s = 0; s < k; s++) {
      const t = s / (k - 1);
      const mt = 1 - t;
      out.push(
        new THREE.Vector2(
          mt * mt * ax + 2 * mt * t * p.x + t * t * bx,
          mt * mt * ay + 2 * mt * t * p.y + t * t * by,
        ),
      );
    }
  }
  return out;
}

/**
 * Builds a full, closed, left/right symmetric ring from half key points that
 * run from the top centre (x = 0) to the bottom centre (x = 0) along +x.
 * The result runs top -> +x side -> bottom -> -x side.
 */
export function symmetricRing(halfKeys, k = 4) {
  const n = halfKeys.length;
  const full = [];
  for (let i = 0; i < n; i++) full.push({ ...halfKeys[i] });
  for (let i = n - 2; i >= 1; i--) full.push({ x: -halfKeys[i].x, y: halfKeys[i].y, r: halfKeys[i].r });
  return roundedProfile(full, k, true);
}

/** Linear interpolation between two key arrays of identical length. */
export function lerpKeys(a, b, t) {
  return a.map((ka, i) => ({
    x: THREE.MathUtils.lerp(ka.x, b[i].x, t),
    y: THREE.MathUtils.lerp(ka.y, b[i].y, t),
    r: THREE.MathUtils.lerp(ka.r ?? 0, b[i].r ?? 0, t),
  }));
}

/* -------------------------------------------------------------------------- */
/* Lofting                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Lofts an array of rings (arrays of Vector3 with identical length) into an
 * indexed BufferGeometry with UVs, hard/soft edges implied by coincident points.
 *
 * @param {THREE.Vector3[][]} rings
 * @param {object} opts
 *  closed     ring wraps around (default true)
 *  capStart   fan cap on the first ring
 *  capEnd     fan cap on the last ring
 *  u          optional per-vertex u coordinates (length = ring length)
 *  v          optional per-ring v coordinates (length = rings length)
 *  flip       flip winding
 *  outward    auto flip so that faces point away from ring centroid (default true for closed)
 */
export function loftRings(rings, opts = {}) {
  const closed = opts.closed !== false;
  const R = rings.length;
  const N = rings[0].length;
  const positions = [];
  const uvs = [];
  const indices = [];

  let uArr = opts.u;
  if (!uArr) {
    // Reference arc-length u from the "largest" ring, so longitudinal features stay aligned.
    let best = rings[0];
    let bestLen = -1;
    for (const ring of rings) {
      let len = 0;
      for (let j = 1; j < ring.length; j++) len += ring[j].distanceTo(ring[j - 1]);
      if (closed) len += ring[0].distanceTo(ring[ring.length - 1]);
      if (len > bestLen) { bestLen = len; best = ring; }
    }
    uArr = arcLengthParam(best, closed);
  }
  const vArr = opts.v || rings.map((_, i) => i / Math.max(1, R - 1));

  for (let i = 0; i < R; i++) {
    const ring = rings[i];
    for (let j = 0; j < N; j++) {
      positions.push(ring[j].x, ring[j].y, ring[j].z);
      uvs.push(uArr[j], vArr[i]);
    }
    if (closed) {
      // duplicate the seam vertex so the texture wraps cleanly
      positions.push(ring[0].x, ring[0].y, ring[0].z);
      uvs.push(1, vArr[i]);
    }
  }
  const stride = closed ? N + 1 : N;
  const segs = closed ? N : N - 1;
  const skip = opts.skipQuad;
  for (let i = 0; i < R - 1; i++) {
    for (let j = 0; j < segs; j++) {
      if (skip && skip(i, j)) continue;
      const a = i * stride + j;
      const b = i * stride + j + 1;
      const c = (i + 1) * stride + j + 1;
      const d = (i + 1) * stride + j;
      indices.push(a, b, c, a, c, d);
    }
  }

  let geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  let flip = !!opts.flip;
  if (opts.outward !== false && closed) {
    // Deterministic orientation: a ring that is CCW (seen from +z) lofted towards +z faces outward.
    let ring = rings[0], best = 0;
    for (const r of rings) { const a = Math.abs(ringSignedAreaXY(r)); if (a > best) { best = a; ring = r; } }
    const ccw = ringSignedAreaXY(ring) > 0;
    const z0 = rings[0].reduce((s, p) => s + p.z, 0), z1 = rings[R - 1].reduce((s, p) => s + p.z, 0);
    const zInc = z1 > z0;
    if (ccw !== zInc) flip = !flip;
  }
  if (flip) flipWinding(geo);

  if (opts.capStart) appendCap(geo, rings[0], !flip, vArr[0]);
  if (opts.capEnd) appendCap(geo, rings[R - 1], flip, vArr[R - 1]);

  geo.computeVertexNormals();
  return geo;
}

export function ringSignedAreaXY(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a * 0.5;
}

/**
 * Monotone cubic (Fritsch–Carlson) interpolation of y over x samples.
 * No overshoot, so faceted station tables stay faithful.
 */
export function monotoneCubic(xs, ys) {
  const n = xs.length;
  const d = new Array(n - 1), m = new Array(n);
  for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && xs[i + 1] < x) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1];
  };
}

function arcLengthParam(ring, closed) {
  const n = ring.length;
  const u = new Array(n).fill(0);
  let total = 0;
  for (let j = 1; j < n; j++) {
    total += ring[j].distanceTo(ring[j - 1]);
    u[j] = total;
  }
  const full = closed ? total + ring[0].distanceTo(ring[n - 1]) : total;
  for (let j = 0; j < n; j++) u[j] = full > 0 ? u[j] / full : j / Math.max(1, n - 1);
  return u;
}

function appendCap(geo, ring, reverse, v) {
  const pos = Array.from(geo.attributes.position.array);
  const uv = Array.from(geo.attributes.uv.array);
  const idx = Array.from(geo.index.array);
  const base = pos.length / 3;
  const c = new THREE.Vector3();
  for (const p of ring) c.add(p);
  c.divideScalar(ring.length);
  pos.push(c.x, c.y, c.z);
  uv.push(0.5, v);
  for (let j = 0; j < ring.length; j++) {
    pos.push(ring[j].x, ring[j].y, ring[j].z);
    uv.push(j / ring.length, v);
  }
  for (let j = 0; j < ring.length; j++) {
    const a = base;
    const b = base + 1 + j;
    const cI = base + 1 + ((j + 1) % ring.length);
    if (reverse) indices3(idx, a, cI, b); else indices3(idx, a, b, cI);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
}
function indices3(arr, a, b, c) { arr.push(a, b, c); }

export function flipWinding(geo) {
  const idx = geo.index;
  if (idx) {
    const a = idx.array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
    idx.needsUpdate = true;
  } else {
    const p = geo.attributes.position.array;
    for (let i = 0; i < p.length; i += 9) {
      for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; }
    }
  }
  if (geo.attributes.normal) geo.computeVertexNormals();
  return geo;
}

/** Mirror a geometry across the YZ plane (x -> -x), preserving outward normals. */
export function mirrorX(geo) {
  const g = geo.clone();
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setX(i, -p.getX(i));
  p.needsUpdate = true;
  if (g.attributes.normal) {
    const n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) n.setX(i, -n.getX(i));
    n.needsUpdate = true;
  }
  const idx = g.index;
  if (idx) {
    const a = idx.array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
    idx.needsUpdate = true;
  } else {
    const arr = p.array;
    for (let i = 0; i < arr.length; i += 9) {
      for (let k = 0; k < 3; k++) { const t = arr[i + 3 + k]; arr[i + 3 + k] = arr[i + 6 + k]; arr[i + 6 + k] = t; }
    }
    if (g.attributes.normal) {
      const arr2 = g.attributes.normal.array;
      for (let i = 0; i < arr2.length; i += 9) {
        for (let k = 0; k < 3; k++) { const t = arr2[i + 3 + k]; arr2[i + 3 + k] = arr2[i + 6 + k]; arr2[i + 6 + k] = t; }
      }
    }
  }
  g.computeBoundingSphere();
  return g;
}

/* -------------------------------------------------------------------------- */
/* Station loft (fuselage-like bodies)                                        */
/* -------------------------------------------------------------------------- */

/**
 * A body defined by cross-sections (rings of Vector2 in x/y) at z stations.
 * Rings must share topology. Provides surface queries for placing details.
 */
export class StationLoft {
  /**
   * @param {Array<{z:number, ring:THREE.Vector2[]}>} stations ordered by z (any direction)
   */
  constructor(stations) {
    this.stations = stations.slice().sort((a, b) => a.z - b.z);
    this.N = stations[0].ring.length;
    // reference u from the largest ring
    let best = this.stations[0].ring, bestLen = -1;
    for (const s of this.stations) {
      let len = 0;
      for (let j = 1; j < s.ring.length; j++) len += s.ring[j].distanceTo(s.ring[j - 1]);
      len += s.ring[0].distanceTo(s.ring[s.ring.length - 1]);
      if (len > bestLen) { bestLen = len; best = s.ring; }
    }
    this.u = arcLengthParam(best.map((p) => new THREE.Vector3(p.x, p.y, 0)), true);
    this.zMin = this.stations[0].z;
    this.zMax = this.stations[this.stations.length - 1].z;
  }

  ringAt(z) {
    const s = this.stations;
    if (z <= s[0].z) return s[0].ring.map((p) => p.clone());
    if (z >= s[s.length - 1].z) return s[s.length - 1].ring.map((p) => p.clone());
    let i = 0;
    while (i < s.length - 2 && s[i + 1].z < z) i++;
    const a = s[i], b = s[i + 1];
    const t = (z - a.z) / (b.z - a.z);
    return a.ring.map((p, j) => new THREE.Vector2().lerpVectors(p, b.ring[j], t));
  }

  /** v parameter for a z (0 at zMin, 1 at zMax) */
  vAt(z) { return (z - this.zMin) / (this.zMax - this.zMin); }
  zAtV(v) { return this.zMin + v * (this.zMax - this.zMin); }

  /**
   * Surface point at longitudinal z and ring parameter u (0..1, matching texture u).
   * Returns position and an approximate outward normal.
   */
  surfacePoint(z, u) {
    const ring = this.ringAt(z);
    const uArr = this.u;
    const N = ring.length;
    let uu = ((u % 1) + 1) % 1;
    let j = 0;
    while (j < N - 1 && uArr[j + 1] < uu) j++;
    const j2 = (j + 1) % N;
    const u0 = uArr[j], u1 = j2 === 0 ? 1 : uArr[j2];
    const t = u1 > u0 ? (uu - u0) / (u1 - u0) : 0;
    const p = new THREE.Vector2().lerpVectors(ring[j], ring[j2], t);
    // ring tangent (search for non-degenerate neighbours)
    let ja = j, jb = j2;
    while (ring[ja].distanceToSquared(ring[jb]) < 1e-10 && jb !== ja) { jb = (jb + 1) % N; if (jb === ja) break; }
    const tan = new THREE.Vector2().subVectors(ring[jb], ring[ja]);
    if (tan.lengthSq() < 1e-12) tan.set(1, 0);
    tan.normalize();
    // longitudinal tangent
    const dz = 0.05;
    const r1 = this.ringAt(Math.min(this.zMax, z + dz));
    const r0 = this.ringAt(Math.max(this.zMin, z - dz));
    const p1 = new THREE.Vector2().lerpVectors(r1[j], r1[j2], t);
    const p0 = new THREE.Vector2().lerpVectors(r0[j], r0[j2], t);
    const along = new THREE.Vector3(p1.x - p0.x, p1.y - p0.y, Math.min(this.zMax, z + dz) - Math.max(this.zMin, z - dz));
    const ringT = new THREE.Vector3(tan.x, tan.y, 0);
    const normal = new THREE.Vector3().crossVectors(ringT, along).normalize();
    // orient outward relative to ring centroid
    const c = new THREE.Vector2();
    for (const q of ring) c.add(q);
    c.divideScalar(N);
    if (normal.x * (p.x - c.x) + normal.y * (p.y - c.y) < 0) normal.negate();
    return { position: new THREE.Vector3(p.x, p.y, z), normal };
  }

  /** Extents of the ring at z: {top, bottom, halfWidth} */
  extentsAt(z) {
    const ring = this.ringAt(z);
    let top = -Infinity, bottom = Infinity, hw = 0;
    for (const p of ring) { top = Math.max(top, p.y); bottom = Math.min(bottom, p.y); hw = Math.max(hw, Math.abs(p.x)); }
    return { top, bottom, halfWidth: hw };
  }

  /** Nearest ring parameter u for a given (x,y) at z (used to place details by 2D point). */
  uNear(z, x, y) {
    const ring = this.ringAt(z);
    let best = 0, bd = Infinity;
    for (let j = 0; j < ring.length; j++) {
      const d = (ring[j].x - x) ** 2 + (ring[j].y - y) ** 2;
      if (d < bd) { bd = d; best = j; }
    }
    return this.u[best];
  }

  build(opts = {}) {
    const rings = this.stations.map((s) => s.ring.map((p) => new THREE.Vector3(p.x, p.y, s.z)));
    const v = this.stations.map((s) => this.vAt(s.z));
    return loftRings(rings, { closed: true, u: this.u, v, ...opts });
  }
}

/* -------------------------------------------------------------------------- */
/* Airfoil sections                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Symmetric airfoil-like closed profile in (s, y): s along chord 0..1, y half thickness.
 * Returns points as {s, y} running LE -> TE on the upper surface then TE -> LE on the lower.
 * Sharp leading and trailing edges suitable for a stealth planform.
 */
export function airfoilProfile(n = 14, opts = {}) {
  const tmaxPos = opts.tmaxPos ?? 0.38;
  const leSharp = opts.leSharp ?? 0.35; // 0: rounded, 1: knife edge
  const upper = [];
  for (let i = 0; i <= n; i++) {
    // cosine spacing for denser sampling at the edges
    const s = 0.5 - 0.5 * Math.cos((i / n) * Math.PI);
    upper.push({ s, y: thicknessAt(s, tmaxPos, leSharp) });
  }
  const lower = upper.slice(1, -1).reverse().map((p) => ({ s: p.s, y: -p.y }));
  return [...upper, ...lower];
}

function thicknessAt(s, tmaxPos, leSharp) {
  // piecewise power curve peaking at tmaxPos, normalized to 1
  let f;
  if (s < tmaxPos) {
    const t = s / tmaxPos;
    f = Math.pow(t, THREE.MathUtils.lerp(0.5, 0.85, leSharp));
    f = f * (1.15 - 0.15 * f);
  } else {
    const t = (s - tmaxPos) / (1 - tmaxPos);
    f = 1 - Math.pow(t, 1.35);
    f = Math.max(0, f);
  }
  return f * 0.5;
}

/**
 * Builds a 3D ring for a lifting surface section.
 * @param {Array<{s:number,y:number}>} profile   from airfoilProfile
 * @param {object} p  { x, zLE, chord, thickness, yMid, s0, s1, dihedral? }
 *   s0/s1 clip the chord range [0..1] (for control surfaces / wing boxes)
 * @param {(s:number, y:number)=>[number,number]} [remap]
 */
export function sectionRing(profile, p) {
  const s0 = p.s0 ?? 0, s1 = p.s1 ?? 1;
  const dih = p.dihedral ?? 0; // y offset per unit chord (twist/camber-free tilt)
  return profile.map((q) => {
    const s = s0 + q.s * (s1 - s0);
    const local = q.y * p.thickness;
    return new THREE.Vector3(p.x, p.yMid + local + dih * s, p.zLE - s * p.chord);
  });
}

/**
 * Clip an airfoil (in s) to [s0,s1] and give the clipped ends a blunt/rounded shape.
 * frontRound: rounded nose radius factor at s0 (for hinged surfaces).
 * Returns a profile in the same {s,y} format with s in [0,1] relative to the clip.
 */
export function clippedAirfoil(n, s0, s1, opts = {}) {
  const full = (s) => thicknessAt(s, opts.tmaxPos ?? 0.38, opts.leSharp ?? 0.35);
  const frontRound = opts.frontRound ?? 0;
  const backBlunt = opts.backBlunt ?? 0;
  const upper = [];
  const len = s1 - s0;
  for (let i = 0; i <= n; i++) {
    const t = 0.5 - 0.5 * Math.cos((i / n) * Math.PI);
    const s = s0 + t * len;
    let y = full(s);
    // rounded nose region at the front (hinge fairing)
    if (frontRound > 0 && t < frontRound) {
      const k = t / frontRound;
      const yFront = full(s0 + frontRound * len);
      y = yFront * Math.sqrt(Math.max(0, 1 - (1 - k) * (1 - k)));
    }
    upper.push({ s: t, y });
  }
  // blunt cut at the back if requested (wing boxes ahead of hinges)
  if (backBlunt > 0) upper[upper.length - 1].y = full(s1) * backBlunt;
  const lower = upper.slice(1, upper.length - (backBlunt > 0 ? 0 : 1)).reverse().map((p) => ({ s: p.s, y: -p.y }));
  if (backBlunt > 0) {
    // include a vertical closing edge (two coincident-s points)
    return [...upper, ...lower];
  }
  return [...upper, ...lower];
}

/* -------------------------------------------------------------------------- */
/* Hinges                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Creates a pivot Object3D at `point` whose local +X axis is `axis`. The given
 * meshes (built in parent coordinates) are re-expressed in pivot-local space so
 * that `pivot.rotation.x` deflects them about the hinge line.
 */
export function makeHinge(point, axis, meshes = [], name = 'hinge') {
  const pivot = new THREE.Object3D();
  pivot.name = name;
  const a = axis.clone().normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), a);
  pivot.position.copy(point);
  pivot.quaternion.copy(q);
  pivot.userData.qBase = q.clone();
  pivot.userData.angle = 0;
  pivot.updateMatrix();
  const inv = new THREE.Matrix4().copy(pivot.matrix).invert();
  for (const m of meshes) {
    m.updateMatrix();
    if (m.geometry) {
      // bake the mesh's own placement, then express in hinge-local space
      m.geometry.applyMatrix4(m.matrix);
      m.position.set(0, 0, 0);
      m.quaternion.identity();
      m.scale.set(1, 1, 1);
      m.updateMatrix();
      m.geometry.applyMatrix4(inv);
      m.geometry.computeBoundingSphere();
    } else {
      m.applyMatrix4(inv);
    }
    pivot.add(m);
  }
  return pivot;
}

const _qHinge = new THREE.Quaternion();
const _xAxis = new THREE.Vector3(1, 0, 0);
/** Rotate a makeHinge() pivot by `angle` (radians) about its own hinge axis. */
export function setHingeAngle(pivot, angle) {
  pivot.userData.angle = angle;
  pivot.quaternion.copy(pivot.userData.qBase).multiply(_qHinge.setFromAxisAngle(_xAxis, angle));
}

/* -------------------------------------------------------------------------- */
/* Misc helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Box with optional per-axis bevel via rounded profile extrusion (cheap chamfered box). */
export function chamferBox(w, h, d, c = 0.01, segs = 1) {
  const shape = new THREE.Shape();
  const hw = w / 2, hh = h / 2;
  shape.moveTo(-hw + c, -hh);
  shape.lineTo(hw - c, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + c);
  shape.lineTo(hw, hh - c);
  shape.quadraticCurveTo(hw, hh, hw - c, hh);
  shape.lineTo(-hw + c, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - c);
  shape.lineTo(-hw, -hh + c);
  shape.quadraticCurveTo(-hw, -hh, -hw + c, -hh);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: c > 0, bevelThickness: c, bevelSize: c * 0.9, bevelSegments: segs, curveSegments: 3 });
  geo.translate(0, 0, -d / 2);
  return geo;
}

/** Thin plate from a 2D outline (array of Vector2) in the XZ plane, thickness along Y. */
export function plateFromOutline(outline, thickness, bevel = 0.004) {
  const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, p.y)));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 2,
  });
  // Shape lies in XY with extrusion along +Z. Rotate so that shape XY -> world XZ and thickness -> Y.
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness / 2, 0);
  return geo;
}

/** Sawtooth polyline between two points (in 2D) with `teeth` triangles of `depth`. */
export function sawtooth(a, b, teeth, depth, side = 1) {
  const pts = [];
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const nx = (-dy / len) * side, ny = (dx / len) * side;
  for (let i = 0; i < teeth; i++) {
    const t0 = i / teeth, t1 = (i + 0.5) / teeth;
    pts.push(new THREE.Vector2(a.x + dx * t0, a.y + dy * t0));
    pts.push(new THREE.Vector2(a.x + dx * t1 + nx * depth, a.y + dy * t1 + ny * depth));
  }
  pts.push(new THREE.Vector2(b.x, b.y));
  return pts;
}

/** Tube along points with a CatmullRom curve (hydraulic lines, cables). */
export function tubeAlong(points, radius = 0.01, segments = 24, radial = 6) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.2);
  return new THREE.TubeGeometry(curve, segments, radius, radial, false);
}

/** Cylinder oriented from a to b. */
export function cylinderBetween(a, b, radius, radial = 12, radiusB) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radiusB ?? radius, radius, len, radial, 1, false);
  geo.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  geo.applyQuaternion(q);
  geo.translate(a.x, a.y, a.z);
  return geo;
}

export function setShadow(obj, cast = true, receive = true) {
  obj.traverse((o) => { if (o.isMesh) { o.castShadow = cast; o.receiveShadow = receive; } });
  return obj;
}

export const v2 = (x, y) => new THREE.Vector2(x, y);
export const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
export const deg = THREE.MathUtils.degToRad;
