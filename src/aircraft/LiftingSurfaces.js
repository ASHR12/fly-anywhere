import * as THREE from 'three';
import { SPEC, sz, deg } from './spec.js';
import { clippedAirfoil, sectionRing, loftRings, mirrorX, makeHinge, setShadow } from '../utils/geometry.js';
import { PanelPainter } from '../utils/textures.js';

const N_PROFILE = 12;
const GAP = 0.016;

/* -------------------------------------------------------------------------- */
/* Planform helpers                                                           */
/* -------------------------------------------------------------------------- */

function planform(p) {
  const tanLE = Math.tan(deg(p.leSweepDeg));
  const tanTE = Math.tan(deg(p.teSweepDeg));
  const span = p.tipX - p.rootX;
  return {
    zLE: (x) => sz(p.leRootS + (x - p.rootX) * tanLE),
    zTE: (x) => sz(p.teRootS + (x - p.rootX) * tanTE),
    chord: (x) => sz(p.leRootS + (x - p.rootX) * tanLE) - sz(p.teRootS + (x - p.rootX) * tanTE),
    thick: (x) => THREE.MathUtils.lerp(p.rootThickness, p.tipThickness, (x - p.rootX) / span),
    yMid: (x) => THREE.MathUtils.lerp(p.rootYMid ?? p.yRoot ?? 0, p.tipYMid ?? p.yRoot ?? 0, (x - p.rootX) / span),
  };
}

/** Half thickness fraction of the airfoil at chord fraction s (matches clippedAirfoil). */
function halfThick(s) {
  const tmaxPos = 0.38, leSharp = 0.35;
  let f;
  if (s < tmaxPos) { const t = s / tmaxPos; f = Math.pow(t, THREE.MathUtils.lerp(0.5, 0.85, leSharp)); f = f * (1.15 - 0.15 * f); }
  else { const t = (s - tmaxPos) / (1 - tmaxPos); f = Math.max(0, 1 - Math.pow(t, 1.35)); }
  return f * 0.5;
}

/**
 * Loft a surface segment between spanwise stations.
 * segFn(x) -> { s0, s1, opts } chord clip for the profile at x.
 */
function loftSegment(pf, xs, segFn, { capStart = false, capEnd = false } = {}) {
  const rings = xs.map((x) => {
    const { s0, s1, opts } = segFn(x);
    const prof = clippedAirfoil(N_PROFILE, s0, s1, opts);
    return sectionRing(prof, { x, zLE: pf.zLE(x), chord: pf.chord(x), thickness: pf.thick(x), yMid: pf.yMid(x), s0, s1 });
  });
  const x0 = xs[0], x1 = xs[xs.length - 1];
  return loftRings(rings, { closed: true, capStart, capEnd, v: xs.map((x) => (x1 === x0 ? 0 : (x - x0) / (x1 - x0))) });
}

/* -------------------------------------------------------------------------- */
/* Textures                                                                   */
/* -------------------------------------------------------------------------- */

function paintWing() {
  const P = new PanelPainter(1024, 1024, { baseColor: 0x484d54, baseRoughness: 0.64, baseMetal: 0.10 });
  // u: 0 LE (upper) -> 0.5 TE -> 1 LE (lower); v: root -> tip
  const spars = [0.12, 0.26, 0.40];
  for (const s of spars) {
    P.seam(s, 0, s, 1, { width: 1.3, tape: 6 });
    P.seam(1 - s, 0, 1 - s, 1, { width: 1.3, tape: 6 });
    P.fastenerLine(s + 0.006, 0.02, s + 0.006, 0.98, 12, 1.4);
    P.fastenerLine(1 - s - 0.006, 0.02, 1 - s - 0.006, 0.98, 12, 1.4);
  }
  const ribs = [0.16, 0.34, 0.52, 0.70, 0.86];
  for (const v of ribs) {
    P.sawtoothSeam(0.02, v, 0.48, v, 9, 0.004, { width: 1.3, tape: 6 });
    P.sawtoothSeam(0.52, v, 0.98, v, 9, 0.004, { width: 1.3, tape: 6 });
  }
  // access panels (lower surface: fuel/hydraulic access)
  P.panel(0.58, 0.20, 0.72, 0.30, { tint: 0.03, fasteners: 12 });
  P.panel(0.74, 0.38, 0.86, 0.48, { tint: -0.02, fasteners: 12 });
  P.panel(0.60, 0.56, 0.70, 0.66, { tint: 0.02, fasteners: 10 });
  // upper: small panel row near the root
  P.panel(0.14, 0.03, 0.24, 0.13, { tint: 0.025, fasteners: 12 });
  P.panel(0.28, 0.03, 0.38, 0.13, { tint: -0.02, fasteners: 12 });
  // subtle exhaust/heat free but grime near root on the lower side
  P.stain(0.75, 0.05, 0.12, 0.05, 0x1a1b1e, 0.18);
  return P.bake({ normalStrength: 2.2, aoStrength: 0.45 });
}

function paintControlSurface() {
  const P = new PanelPainter(512, 512, { baseColor: 0x474c53, baseRoughness: 0.66, baseMetal: 0.08 });
  for (const v of [0.2, 0.4, 0.6, 0.8]) {
    P.seam(0.04, v, 0.47, v, { width: 1.1, tape: 4 });
    P.seam(0.53, v, 0.96, v, { width: 1.1, tape: 4 });
  }
  P.rivetLine(0.08, 0.02, 0.08, 0.98, 7, 1.0);
  P.rivetLine(0.92, 0.02, 0.92, 0.98, 7, 1.0);
  return P.bake({ normalStrength: 2.0, aoStrength: 0.4 });
}

function paintFin() {
  const P = new PanelPainter(1024, 1024, { baseColor: 0x484d54, baseRoughness: 0.63, baseMetal: 0.10 });
  for (const s of [0.14, 0.30]) {
    P.seam(s, 0, s, 1, { width: 1.3, tape: 6 });
    P.seam(1 - s, 0, 1 - s, 1, { width: 1.3, tape: 6 });
    P.fastenerLine(s + 0.007, 0.02, s + 0.007, 0.98, 12, 1.4);
    P.fastenerLine(1 - s - 0.007, 0.02, 1 - s - 0.007, 0.98, 12, 1.4);
  }
  for (const v of [0.22, 0.46, 0.7, 0.9]) {
    P.sawtoothSeam(0.02, v, 0.48, v, 6, 0.004, { width: 1.3, tape: 6 });
    P.sawtoothSeam(0.52, v, 0.98, v, 6, 0.004, { width: 1.3, tape: 6 });
  }
  // formation light strip & tail code area
  P.panel(0.05, 0.62, 0.20, 0.66, { tint: 0.10, rough: -0.2, seam: { tape: 0, width: 1 } });
  P.panel(0.80, 0.62, 0.95, 0.66, { tint: 0.10, rough: -0.2, seam: { tape: 0, width: 1 } });
  // low-vis tail markings
  const a = P.albedo.getContext('2d');
  a.fillStyle = 'rgba(255,255,255,0.10)';
  a.font = 'bold 54px sans-serif';
  a.textAlign = 'center';
  a.fillText('HL', P.X(0.22), P.Y(0.36));
  a.fillText('HL', P.X(0.78), P.Y(0.36));
  a.font = '26px monospace';
  a.fillText('AF 15-5197', P.X(0.22), P.Y(0.30));
  a.fillText('AF 15-5197', P.X(0.78), P.Y(0.30));
  return P.bake({ normalStrength: 2.2, aoStrength: 0.45 });
}

/* -------------------------------------------------------------------------- */
/* Wings                                                                      */
/* -------------------------------------------------------------------------- */

export function buildWings(materials) {
  const W = SPEC.wing;
  const pf = planform(W);
  const group = new THREE.Group();
  group.name = 'wings';
  const wingMaps = paintWing(), controlMaps = paintControlSurface();
  const skin = materials.skin(wingMaps, { name: 'wingSkin' });
  const csSkin = materials.skin(controlMaps, { name: 'controlSkin' });

  const fc = (x) => THREE.MathUtils.lerp(W.flaperonChordRoot, W.flaperonChordTip, (x - W.rootX) / (W.tipX - W.rootX));
  const sA = W.leFlapChord; // LE flap back edge (chord fraction)
  const boxFront = (x) => sA + GAP / pf.chord(x);
  const boxBack = (x) => 1 - fc(x);

  const port = new THREE.Group();
  port.name = 'wingPort';
  const hinges = {};

  // Wing structure: inboard full-chord root section, clipped box between the
  // control surfaces, and a full-chord tip section. The caps of the root and
  // tip sections form the exposed end ribs of the control surface cut-outs.
  {
    const xi = W.leFlapX0, xo = W.flaperonX1;
    const inboard = loftSegment(pf, [W.rootX, xi], () => ({ s0: 0, s1: 1, opts: {} }), { capEnd: true });
    const box = loftSegment(pf, [xi, 2.6, 3.55, 4.4, xo], (x) => ({ s0: boxFront(x), s1: boxBack(x), opts: { backBlunt: 1 } }));
    const tip = loftSegment(pf, [xo, W.tipX], () => ({ s0: 0, s1: 1, opts: {} }), { capStart: true, capEnd: true });
    for (const [g, name] of [[inboard, 'wingRoot'], [box, 'wingBox'], [tip, 'wingTip']]) {
      const mesh = new THREE.Mesh(g, skin);
      mesh.name = name;
      setShadow(mesh);
      port.add(mesh);
    }
  }

  // Leading-edge flap (droops nose-down about its lower aft corner so the
  // upper skin opens a gap instead of colliding with the wing box)
  {
    const x0 = W.leFlapX0, x1 = W.leFlapX1;
    const geo = loftSegment(pf, [x0, (x0 + x1) / 2, x1], () => ({ s0: 0, s1: sA, opts: { backBlunt: 1 } }), { capStart: true, capEnd: true });
    const mesh = new THREE.Mesh(geo, csSkin);
    mesh.name = 'leFlap';
    setShadow(mesh);
    const hy = (x) => pf.yMid(x) - halfThick(sA) * pf.thick(x) * 0.85;
    const p0 = new THREE.Vector3(x0, hy(x0), pf.zLE(x0) - sA * pf.chord(x0));
    const p1 = new THREE.Vector3(x1, hy(x1), pf.zLE(x1) - sA * pf.chord(x1));
    const axis = new THREE.Vector3().subVectors(p1, p0);
    // actuator fairings under the LE flap hinge line
    const fairings = [];
    for (let i = 0; i < 4; i++) {
      const t = 0.12 + i * 0.25;
      const p = new THREE.Vector3().lerpVectors(p0, p1, t);
      const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.22, 3, 8), materials.darkPanel);
      f.rotation.x = Math.PI / 2;
      f.position.copy(p).add(new THREE.Vector3(0, -pf.thick(p.x) * 0.36, -0.02));
      setShadow(f);
      fairings.push(f);
    }
    hinges.leFlap = makeHinge(p0, axis, [mesh], 'leFlapHinge');
    for (const f of fairings) port.add(f);
    port.add(hinges.leFlap);
  }

  // Flaperons: inboard (flap) and outboard (aileron) segments of the single F-35 flaperon
  const flaperon = (x0, x1, name) => {
    const hingeAt = (x) => {
      const c = pf.chord(x);
      const sF0 = boxBack(x) + GAP / c;                   // forward-most point of the surface
      const rho = halfThick(boxBack(x)) * pf.thick(x);    // nose radius
      return { sF0, rho, sH: sF0 + rho / c, c };
    };
    const geo = loftSegment(pf, [x0, (x0 + x1) / 2, x1], (x) => {
      const h = hingeAt(x);
      const frontRound = h.rho / (h.c * (1 - h.sF0));
      return { s0: h.sF0, s1: 1, opts: { frontRound: Math.min(0.6, frontRound) } };
    }, { capStart: true, capEnd: true });
    const mesh = new THREE.Mesh(geo, csSkin);
    mesh.name = name;
    setShadow(mesh);
    const h0 = hingeAt(x0), h1 = hingeAt(x1);
    const p0 = new THREE.Vector3(x0, pf.yMid(x0), pf.zLE(x0) - h0.sH * pf.chord(x0));
    const p1 = new THREE.Vector3(x1, pf.yMid(x1), pf.zLE(x1) - h1.sH * pf.chord(x1));
    const axis = new THREE.Vector3().subVectors(p1, p0);
    // hinge brackets + actuator rod fairings
    const parts = [mesh];
    for (let i = 0; i < 3; i++) {
      const t = 0.15 + i * 0.35;
      const p = new THREE.Vector3().lerpVectors(p0, p1, t);
      const br = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.10), materials.darkPanel);
      br.position.copy(p).add(new THREE.Vector3(0, -pf.thick(p.x) * 0.30, -0.02));
      setShadow(br);
      parts.push(br);
    }
    return makeHinge(p0, axis, parts, name + 'Hinge');
  };
  hinges.flap = flaperon(W.flaperonX0, W.flaperonSplitX - 0.008, 'flapInboard');
  hinges.aileron = flaperon(W.flaperonSplitX + 0.008, W.flaperonX1, 'flapOutboard');
  port.add(hinges.flap, hinges.aileron);

  // Actuator fairings on the lower wing surface (flaperon actuators)
  for (const x of [2.2, 3.1, 4.3]) {
    const zH = pf.zLE(x) - boxBack(x) * pf.chord(x);
    const fair = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.42, 3, 10), skin);
    fair.rotation.x = Math.PI / 2;
    fair.position.set(x, pf.yMid(x) - pf.thick(x) * 0.34, zH + 0.28);
    setShadow(fair);
    port.add(fair);
  }

  // Wingtip navigation light (port red / starboard green)
  const tipLight = (mat) => {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.05, 0.16), mat);
    l.position.set(W.tipX + 0.005, pf.yMid(W.tipX), pf.zLE(W.tipX) - 0.55 * pf.chord(W.tipX));
    return l;
  };
  port.add(tipLight(materials.navRed));

  // Starboard: mirror
  const star = mirrorGroup(port, materials, tipLight(materials.navGreen));
  group.add(port, star.group);

  return {
    group,
    hinges: {
      leFlap: [hinges.leFlap, star.hinges.leFlapHinge],
      flap: [hinges.flap, star.hinges.flapInboardHinge],
      aileron: [hinges.aileron, star.hinges.flapOutboardHinge],
    },
    planform: pf,
    /** Painted PBR maps (shared with the lite hostile airframe, which tints them). */
    maps: { wing: wingMaps, control: controlMaps },
  };
}

/**
 * Mirrors a lifting surface group across YZ: geometries are mirrored (not
 * negative scaled) and hinges are rebuilt with the same sign convention
 * (axis dominant component positive) so deflection angles behave identically.
 */
function mirrorGroup(srcGroup, materials, extra) {
  const group = new THREE.Group();
  group.name = srcGroup.name + 'Mirror';
  const hinges = {};
  srcGroup.updateMatrixWorld(true);
  for (const child of srcGroup.children) {
    if (child.name && child.name.endsWith('Hinge')) {
      // rebuild hinge: collect world-space geometry of children, mirror, re-hinge
      const meshes = [];
      for (const m of child.children) {
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrix);      // into hinge-local
        g.applyMatrix4(child.matrix);  // into group space (hinge at rest)
        const mm = new THREE.Mesh(mirrorX(g), m.material);
        mm.name = m.name;
        setShadow(mm);
        meshes.push(mm);
      }
      const point = child.position.clone(); point.x = -point.x;
      const axis = new THREE.Vector3(1, 0, 0).applyQuaternion(child.userData.qBase || child.quaternion);
      axis.x = -axis.x;
      if (dominantIsNegative(axis)) axis.negate();
      const h = makeHinge(point, axis, meshes, child.name);
      hinges[child.name] = h;
      group.add(h);
    } else if (child.isMesh) {
      const g = child.geometry.clone();
      g.applyMatrix4(child.matrix);
      const m = new THREE.Mesh(mirrorX(g), child.material);
      m.name = child.name;
      setShadow(m);
      group.add(m);
    }
  }
  if (extra) { extra.position.x = -extra.position.x; group.add(extra); }
  return { group, hinges };
}

function dominantIsNegative(v) {
  const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z);
  if (ax >= ay && ax >= az) return v.x < 0;
  if (ay >= az) return v.y < 0;
  return v.z < 0;
}

/* -------------------------------------------------------------------------- */
/* Horizontal stabilators (all-moving)                                        */
/* -------------------------------------------------------------------------- */

export function buildStabilators(materials, finMaps) {
  const H = SPEC.hstab;
  const pf = planform({ ...H, rootYMid: H.yRoot, tipYMid: H.yRoot - 0.02 });
  const group = new THREE.Group();
  group.name = 'stabilators';
  const skin = materials.skin(finMaps, { name: 'stabSkin' });

  const geo = loftSegment(pf, [H.rootX, (H.rootX + H.tipX) / 2, H.tipX], () => ({ s0: 0, s1: 1, opts: {} }), { capStart: true, capEnd: true });
  const mesh = new THREE.Mesh(geo, skin);
  mesh.name = 'stabPort';
  setShadow(mesh);
  const pivot = new THREE.Vector3(H.rootX, H.yRoot, sz(H.pivotS));
  const axis = new THREE.Vector3(1, 0, 0);
  // pivot spindle fairing (on the boom side)
  const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.5, 20), materials.darkPanel);
  spindle.rotation.z = Math.PI / 2;
  spindle.position.copy(pivot).add(new THREE.Vector3(0.25, 0, 0));
  setShadow(spindle);
  const portH = makeHinge(pivot, axis, [mesh, spindle], 'stabHinge');
  const port = new THREE.Group();
  port.add(portH);
  const star = mirrorGroup(port, materials);
  group.add(port, star.group);
  return { group, hinges: [portH, star.hinges.stabHinge] };
}

/* -------------------------------------------------------------------------- */
/* Vertical fins with rudders                                                 */
/* -------------------------------------------------------------------------- */

export function buildFins(materials) {
  const F = SPEC.fin;
  const maps = paintFin();
  const skin = materials.skin(maps, { name: 'finSkin' });
  const group = new THREE.Group();
  group.name = 'fins';

  // local fin planform: "x" -> height along the fin (0 at base), chord along z
  const h = F.height;
  const tanLE = Math.tan(deg(F.leSweepDeg));
  const rootChord = F.rootTeS - F.rootLeS;
  const local = {
    zLE: (y) => sz(F.rootLeS) - y * tanLE,
    zTE: (y) => sz(F.rootLeS) - y * tanLE - THREE.MathUtils.lerp(rootChord, F.tipChord, y / h),
    chord: (y) => THREE.MathUtils.lerp(rootChord, F.tipChord, y / h),
    thick: (y) => THREE.MathUtils.lerp(F.rootThickness, F.tipThickness, y / h),
    yMid: () => 0,
  };
  const hingeFrac = 1 - F.rudderFrac;

  const buildFin = () => {
    const fin = new THREE.Group();
    fin.name = 'fin';
    // fixed fin: from LE to the rudder hinge, full height (built with x = height, then rotated)
    const ys = [-0.06, 0.4, 1.0, 1.6, h];
    const fixedGeo = loftSegmentLocal(local, ys, (y) => ({ s0: 0, s1: hingeFrac, opts: { backBlunt: 1 } }), { capStart: true, capEnd: true });
    // fixed trailing strips above / below the rudder
    const rudY0 = 0.07, rudY1 = h - 0.08;
    const lowStrip = loftSegmentLocal(local, [-0.06, rudY0 - 0.006], (y) => ({ s0: hingeFrac + GAP / local.chord(y), s1: 1, opts: {} }), { capStart: true, capEnd: true });
    const highStrip = loftSegmentLocal(local, [rudY1 + 0.006, h], (y) => ({ s0: hingeFrac + GAP / local.chord(y), s1: 1, opts: {} }), { capStart: true, capEnd: true });
    for (const g of [fixedGeo, lowStrip, highStrip]) {
      const m = new THREE.Mesh(g, skin);
      setShadow(m);
      fin.add(m);
    }
    // rudder
    const rudGeo = loftSegmentLocal(local, [rudY0, (rudY0 + rudY1) / 2, rudY1], (y) => {
      const c = local.chord(y);
      const sF0 = hingeFrac + GAP / c;
      const rho = halfThick(hingeFrac) * local.thick(y);
      return { s0: sF0, s1: 1, opts: { frontRound: Math.min(0.6, rho / (c * (1 - sF0))) } };
    }, { capStart: true, capEnd: true });
    const rudder = new THREE.Mesh(rudGeo, skin);
    rudder.name = 'rudder';
    setShadow(rudder);
    const hAt = (y) => { const c = local.chord(y); const sF0 = hingeFrac + GAP / c; const rho = halfThick(hingeFrac) * local.thick(y); return local.zLE(y) - (sF0 + rho / c) * c; };
    const p0 = new THREE.Vector3(0, rudY0, hAt(rudY0));
    const p1 = new THREE.Vector3(0, rudY1, hAt(rudY1));
    const hinge = makeHinge(p0, new THREE.Vector3().subVectors(p1, p0), [rudder], 'rudderHinge');
    fin.add(hinge);
    // formation light strip (electroluminescent) on the fin side
    const fl = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.09, 0.62), materials.formationLight);
    fl.position.set(local.thick(1.2) * 0.5, 1.2, local.zLE(1.2) - local.chord(1.2) * 0.42);
    fin.add(fl);
    const fl2 = fl.clone(); fl2.position.x = -fl.position.x; fin.add(fl2);
    // tip light
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.12), materials.navWhite);
    tl.position.set(0, h - 0.02, local.zTE(h) + 0.12);
    fin.add(tl);
    return { fin, hinge };
  };

  const portFin = buildFin();
  portFin.fin.position.set(F.baseX, F.baseY, 0);
  portFin.fin.rotation.z = -deg(F.cantDeg);
  const starFin = buildFin();
  starFin.fin.position.set(-F.baseX, F.baseY, 0);
  starFin.fin.rotation.z = deg(F.cantDeg);
  group.add(portFin.fin, starFin.fin);

  return { group, hinges: [portFin.hinge, starFin.hinge], maps };
}

/** Loft along a "height" parameter for the fins (x -> height axis). */
function loftSegmentLocal(local, ys, segFn, opts) {
  const rings = ys.map((y) => {
    const { s0, s1, opts: o } = segFn(y);
    const prof = clippedAirfoil(N_PROFILE, s0, s1, o);
    // section in (x = thickness, y = height, z = chord)
    return prof.map((q) => {
      const s = s0 + q.s * (s1 - s0);
      return new THREE.Vector3(q.y * local.thick(y), y, local.zLE(y) - s * local.chord(y));
    });
  });
  return loftRings(rings, { closed: true, ...opts, v: ys.map((y, i) => i / (ys.length - 1)) });
}
