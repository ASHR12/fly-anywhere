import * as THREE from 'three';
import { SPEC, sz } from './spec.js';
import { symmetricRing, StationLoft, monotoneCubic, loftRings, roundedProfile, setShadow, mirrorX } from '../utils/geometry.js';
import { PanelPainter } from '../utils/textures.js';

/*
 * Half cross-section key points, from the top centre going around the +x side
 * to the bottom centre. Each entry: [x, y, r] where r is the corner rounding
 * (0 = razor edge). Keys: T, T2, S, U, C(chine), L, K, K2, B2, B
 */
const TABLE = [
  [0.00, [[0, 0.315, .5], [0.004, 0.314, .5], [0.007, 0.311, .5], [0.009, 0.306, .5], [0.010, 0.300, .5], [0.009, 0.294, .5], [0.007, 0.289, .5], [0.005, 0.287, .5], [0.002, 0.286, .5], [0, 0.285, .5]]],
  [0.50, [[0, 0.52, .5], [0.11, 0.51, .5], [0.19, 0.47, .5], [0.245, 0.39, .5], [0.27, 0.31, .12], [0.245, 0.22, .5], [0.17, 0.14, .5], [0.11, 0.115, .5], [0.05, 0.10, .5], [0, 0.095, .5]]],
  [1.10, [[0, 0.71, .5], [0.20, 0.69, .5], [0.33, 0.62, .5], [0.43, 0.50, .5], [0.47, 0.36, .06], [0.43, 0.17, .5], [0.28, 0.03, .45], [0.18, -0.005, .5], [0.09, -0.02, .5], [0, -0.025, .5]]],
  [1.75, [[0, 0.87, .5], [0.27, 0.85, .5], [0.43, 0.77, .5], [0.56, 0.61, .5], [0.61, 0.41, .03], [0.55, 0.13, .5], [0.35, -0.10, .4], [0.23, -0.15, .5], [0.11, -0.17, .5], [0, -0.175, .5]]],
  [2.70, [[0, 1.03, .5], [0.31, 1.01, .5], [0.49, 0.92, .45], [0.67, 0.72, .5], [0.77, 0.42, 0], [0.71, 0.06, .5], [0.47, -0.26, .35], [0.31, -0.32, .5], [0.15, -0.34, .5], [0, -0.345, .5]]],
  [2.82, [[0, 0.55, .5], [0.35, 0.55, .12], [0.50, 0.93, .3], [0.68, 0.73, .5], [0.78, 0.42, 0], [0.72, 0.05, .5], [0.48, -0.28, .35], [0.32, -0.34, .5], [0.16, -0.36, .5], [0, -0.365, .5]]],
  [3.30, [[0, 0.55, .5], [0.38, 0.55, .12], [0.54, 0.97, .3], [0.76, 0.77, .5], [0.89, 0.42, 0], [0.82, 0.02, .5], [0.54, -0.40, .3], [0.40, -0.47, .5], [0.26, -0.50, 0], [0, -0.505, .5]]],
  [3.60, [[0, 0.55, .5], [0.39, 0.55, .12], [0.56, 0.98, .3], [0.80, 0.78, .5], [0.94, 0.42, 0], [0.87, 0.00, .5], [0.57, -0.45, .3], [0.42, -0.52, .5], [0.26, -0.535, 0], [0, -0.54, .5]]],
  [4.40, [[0, 0.55, .5], [0.41, 0.55, .12], [0.60, 1.02, .3], [0.90, 0.82, .5], [1.06, 0.42, 0], [1.02, -0.10, .5], [0.64, -0.60, .3], [0.45, -0.675, .5], [0.26, -0.695, 0], [0, -0.70, .5]]],
  [4.72, [[0, 0.55, .5], [0.42, 0.55, .12], [0.61, 1.03, .3], [0.93, 0.83, .5], [1.10, 0.42, 0], [1.10, -0.14, .5], [0.67, -0.66, .3], [0.46, -0.73, .5], [0.26, -0.755, 0], [0, -0.76, .5]]],
  [5.20, [[0, 0.55, .5], [0.43, 0.55, .12], [0.63, 1.04, .3], [0.98, 0.85, .5], [1.15, 0.42, 0], [1.24, -0.20, .5], [0.72, -0.74, .3], [0.48, -0.81, .5], [0.24, -0.835, .5], [0, -0.84, .5]]],
  [5.65, [[0, 0.55, .5], [0.43, 0.55, .12], [0.65, 1.05, .3], [1.02, 0.86, .5], [1.20, 0.41, 0], [1.26, -0.25, .5], [0.77, -0.80, .3], [0.51, -0.87, .5], [0.26, -0.89, .5], [0, -0.895, .5]]],
  [5.78, [[0, 1.24, .5], [0.33, 1.20, .5], [0.66, 1.02, .4], [1.04, 0.85, .5], [1.22, 0.40, 0], [1.26, -0.26, .5], [0.80, -0.82, .3], [0.53, -0.88, .5], [0.27, -0.90, .5], [0, -0.905, .5]]],
  [6.60, [[0, 1.03, .5], [0.37, 1.00, .5], [0.73, 0.92, .5], [1.11, 0.77, .5], [1.40, 0.38, 0], [1.40, -0.29, .5], [1.05, -0.86, .3], [0.95, -0.90, .3], [0.30, -0.915, .3], [0, -0.92, .5]]],
  [7.05, [[0, 1.00, .5], [0.40, 0.98, .5], [0.78, 0.90, .5], [1.16, 0.74, .5], [1.52, 0.38, 0], [1.50, -0.31, .5], [1.22, -0.87, .28], [1.12, -0.915, 0], [0.30, -0.925, 0], [0, -0.93, .5]]],
  [7.55, [[0, 0.98, .5], [0.43, 0.96, .5], [0.83, 0.88, .5], [1.22, 0.72, .5], [1.62, 0.38, 0], [1.62, -0.62, 0], [1.18, -0.915, 0], [1.12, -0.92, 0], [0.30, -0.93, 0], [0, -0.935, .5]]],
  [8.50, [[0, 0.94, .5], [0.46, 0.92, .5], [0.89, 0.84, .5], [1.30, 0.68, .5], [1.68, 0.38, 0], [1.64, -0.62, 0], [1.18, -0.92, 0], [1.12, -0.925, 0], [0.30, -0.935, 0], [0, -0.94, .5]]],
  [9.75, [[0, 0.89, .5], [0.49, 0.87, .5], [0.93, 0.79, .5], [1.31, 0.63, .5], [1.67, 0.36, 0], [1.63, -0.62, 0], [1.18, -0.915, 0], [1.12, -0.92, 0], [0.30, -0.925, 0], [0, -0.93, .5]]],
  [10.50, [[0, 0.86, .5], [0.51, 0.84, .5], [0.93, 0.76, .5], [1.30, 0.60, .5], [1.64, 0.34, 0], [1.60, -0.38, .5], [1.30, -0.85, .28], [1.12, -0.905, 0], [0.30, -0.91, 0], [0, -0.915, .5]]],
  [10.95, [[0, 0.84, .5], [0.53, 0.82, .5], [0.95, 0.74, .45], [1.31, 0.58, .4], [1.61, 0.32, .02], [1.57, -0.36, .45], [1.28, -0.80, .3], [1.12, -0.895, 0], [0.30, -0.90, 0], [0, -0.905, .5]]],
  [11.50, [[0, 0.82, .5], [0.55, 0.80, .5], [0.98, 0.72, .45], [1.32, 0.58, .3], [1.58, 0.30, .08], [1.55, -0.32, .4], [1.28, -0.62, .3], [0.92, -0.78, .5], [0.46, -0.86, .5], [0, -0.88, .5]]],
  [12.50, [[0, 0.76, .5], [0.58, 0.74, .5], [1.05, 0.68, .4], [1.48, 0.58, .25], [1.60, 0.20, .15], [1.60, -0.16, .3], [1.45, -0.42, .25], [1.05, -0.50, .45], [0.55, -0.68, .5], [0, -0.80, .5]]],
  [13.50, [[0, 0.70, .5], [0.58, 0.69, .5], [1.06, 0.66, .35], [1.50, 0.60, .22], [1.63, 0.28, .2], [1.63, -0.10, .3], [1.48, -0.34, .22], [1.06, -0.38, .4], [0.58, -0.56, .5], [0, -0.72, .5]]],
  [14.40, [[0, 0.66, .5], [0.56, 0.65, .5], [1.04, 0.63, .35], [1.45, 0.59, .22], [1.57, 0.32, .2], [1.57, -0.06, .3], [1.44, -0.30, .22], [1.06, -0.33, .4], [0.60, -0.50, .5], [0, -0.66, .5]]],
  [14.95, [[0, 0.64, .5], [0.54, 0.63, .5], [1.02, 0.61, .35], [1.40, 0.57, .22], [1.52, 0.33, .2], [1.52, -0.05, .3], [1.40, -0.27, .22], [1.06, -0.30, .4], [0.60, -0.48, .5], [0, -0.64, .5]]],
];
export const KEY = { T: 0, T2: 1, S: 2, U: 3, C: 4, L: 5, K: 6, K2: 7, B2: 8, B: 9 };
const NKEYS = 10;
const K_SUB = 5;

/** Interpolating key set for any station, monotone cubic per coordinate (no overshoot). */
function buildKeyInterpolator() {
  const xs = TABLE.map((r) => r[0]);
  const fns = [];
  for (let k = 0; k < NKEYS; k++) {
    fns.push({
      x: monotoneCubic(xs, TABLE.map((r) => r[1][k][0])),
      y: monotoneCubic(xs, TABLE.map((r) => r[1][k][1])),
      r: monotoneCubic(xs, TABLE.map((r) => r[1][k][2])),
    });
  }
  return (s) => fns.map((f) => ({ x: f.x(s), y: f.y(s), r: THREE.MathUtils.clamp(f.r(s), 0, 0.5) }));
}

export const fuselageKeysAt = buildKeyInterpolator();

/** Hard stations: cockpit bulkheads and bay opening edges must be sampled exactly. */
const HARD = [2.70, 2.82, 3.30, 4.72, 5.65, 5.78, 7.05, 7.55, 9.75, 10.95];

/** Stations sampled densely, with the hard transitions preserved. */
function sampleStations() {
  const out = new Set(HARD);
  let s = 0;
  while (s < SPEC.nozzle.aftFaceS - 1e-6) {
    out.add(+s.toFixed(4));
    let step = s < 2.0 ? 0.18 : 0.26;
    for (const h of HARD) if (Math.abs(h - s) < 0.4) step = Math.min(step, 0.13);
    s += step;
  }
  out.add(SPEC.nozzle.aftFaceS);
  // drop samples that fall too close to a hard station (keeps the grid clean)
  const arr = [...out].filter((v) => HARD.includes(v) || HARD.every((h) => Math.abs(h - v) > 0.05));
  return arr.sort((a, b) => a - b);
}

/** Ring index range (inclusive) of the quads between key group gA (last point) and gB (first point). */
const cutRange = (gA, gB) => [gA * K_SUB + K_SUB - 1, gB * K_SUB - 1];

/**
 * Skin openings. Key groups: T0 T2 1 S2 U3 C4 L5 K6 K2 7 B2 8 B9 | B2' 10 K2' 11 K' 12 L' 13 C' 14 U' 15 S' 16 T2' 17
 */
export const CUTOUTS = [
  { name: 'noseGearBay', s0: 3.30, s1: 4.72, j: cutRange(8, 10) },
  { name: 'weaponsBayPort', s0: 7.05, s1: 10.95, j: cutRange(7, 8) },
  { name: 'weaponsBayStar', s0: 7.05, s1: 10.95, j: cutRange(10, 11) },
  { name: 'mainGearBayPort', s0: 7.55, s1: 9.75, j: cutRange(5, 6) },
  { name: 'mainGearBayStar', s0: 7.55, s1: 9.75, j: cutRange(12, 13) },
];

export function buildFuselage(materials) {
  const group = new THREE.Group();
  group.name = 'fuselage';

  const stationList = sampleStations();
  const stations = stationList.map((s) => ({ z: sz(s), ring: symmetricRing(fuselageKeysAt(s), K_SUB) }));
  const loft = new StationLoft(stations);
  const zs = loft.stations.map((st) => st.z);
  const skipQuad = (i, j) => {
    const zA = Math.min(zs[i], zs[i + 1]) - 1e-4, zB = Math.max(zs[i], zs[i + 1]) + 1e-4;
    for (const c of CUTOUTS) {
      if (j < c.j[0] || j > c.j[1]) continue;
      if (zA >= sz(c.s1) - 1e-4 && zB <= sz(c.s0) + 1e-4) return true;
    }
    return false;
  };
  const geo = loft.build({ capStart: true, capEnd: true, skipQuad });

  const maps = paintFuselage(loft);
  const skin = materials.skin(maps, { name: 'fuselageSkin' });
  const mesh = new THREE.Mesh(geo, skin);
  mesh.name = 'fuselageSkin';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  // Tail boom tips (aft of the closure face), port and starboard
  const boomTips = buildBoomTips(materials, maps);
  group.add(boomTips);

  return { group, loft, mesh, skin, maps };
}

function buildBoomTips(materials, maps) {
  const g = new THREE.Group();
  g.name = 'boomTips';
  const mat = materials.skin(maps, { name: 'boomSkin' });
  const rings = [];
  const N = 6;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const s = THREE.MathUtils.lerp(14.80, 15.45, t);
    const e = t * t;
    const hw = THREE.MathUtils.lerp(0.225, 0.02, e);
    const top = THREE.MathUtils.lerp(0.585, 0.44, t);
    const bot = THREE.MathUtils.lerp(-0.285, -0.10, t);
    const cx = THREE.MathUtils.lerp(1.285, 1.30, t);
    const keys = [
      { x: cx + hw, y: top, r: 0.35 }, { x: cx + hw, y: bot, r: 0.35 },
      { x: cx - hw, y: bot, r: 0.35 }, { x: cx - hw, y: top, r: 0.35 },
    ];
    const prof = roundedProfile(keys, 5, true);
    rings.push(prof.map((p) => new THREE.Vector3(p.x, p.y, sz(s))));
  }
  const geoP = loftRings(rings, { closed: true, capEnd: true });
  const port = new THREE.Mesh(geoP, mat);
  const star = new THREE.Mesh(mirrorX(geoP), mat);
  setShadow(port); setShadow(star);
  g.add(port, star);
  return g;
}

/* -------------------------------------------------------------------------- */
/* Skin painting                                                              */
/* -------------------------------------------------------------------------- */

function paintFuselage(loft) {
  const W = 1024, H = 1024; // game build: half the visualization's resolution
  const P = new PanelPainter(W, H, { baseColor: 0x484d54, baseRoughness: 0.64, baseMetal: 0.10 });
  const V = (s) => loft.vAt(sz(s));
  // u of a key point at a station (port side); mirrored side is 1 - u
  const U = (s, key) => {
    const k = fuselageKeysAt(s)[KEY[key]];
    return loft.uNear(sz(s), k.x, k.y);
  };
  const Um = (u) => 1 - u;
  const bothSides = (fn) => { fn((u) => u); fn(Um); };

  // ---- cockpit tub interior: dark matte, rough, non metallic
  {
    const s0 = 2.82, s1 = 5.65;
    const uS = U(4.2, 'S') - 0.004;
    P.panel(0, V(s1), uS, V(s0), { tint: -0.62, rough: 0.35, metal: -0.1, seam: { tape: 0, width: 1 } });
    P.panel(1 - uS, V(s1), 1, V(s0), { tint: -0.62, rough: 0.35, metal: -0.1, seam: { tape: 0, width: 1 } });
  }

  // ---- radome joint (serrated)
  P.sawtoothSeam(0, V(1.75), 1, V(1.75), 40, 0.0035, { width: 1.6, tape: 8 });
  // radome slightly different coating (RAM over composite)
  P.panel(0, V(1.75), 1, V(0.0), { tint: -0.05, rough: 0.06, seam: { tape: 0, width: 0.01, depth: 0 } });

  bothSides((m) => {
    // forward avionics access panels (upper forward fuselage)
    P.panel(m(U(2.2, 'T2') + 0.01), V(2.62), m(U(2.2, 'U') - 0.005), V(1.90), { tint: 0.03, rough: -0.03, fasteners: 16, saw: 'u', teeth: 5, amp: 0.003 });
    // lower forward side panel (avionics / radar cooling)
    P.panel(m(U(2.2, 'L') + 0.005), V(2.6), m(U(2.2, 'K') - 0.01), V(1.9), { tint: -0.02, fasteners: 18 });

    // canopy sill seam
    P.seam(m(U(2.9, 'S') + 0.006), V(2.72), m(U(5.6, 'S') + 0.006), V(5.72), { width: 1.8, tape: 7 });

    // spine longitudinal seams
    P.seam(m(U(7, 'T2') + 0.01), V(5.85), m(U(14, 'T2') + 0.01), V(14.4), { width: 1.4, tape: 6 });
    P.seam(m(U(7, 'S')), V(5.85), m(U(14, 'S')), V(14.4), { width: 1.4, tape: 6 });

    // upper fuselage access panels between T2 and S
    const upper = [[6.85, 7.55], [8.05, 9.35], [9.75, 11.15], [11.55, 12.75], [13.05, 14.25]];
    for (const [a, b] of upper) {
      const uA = m(U((a + b) / 2, 'T2') + 0.014);
      const uB = m(U((a + b) / 2, 'S') - 0.006);
      // RAM panel tone / roughness breaks: each access panel a slightly different batch of coating (reads by day at chase distance)
      P.panel(Math.min(uA, uB), V(b), Math.max(uA, uB), V(a), { tint: (Math.random() - 0.5) * 0.11, rough: (Math.random() - 0.5) * 0.14, fasteners: 20, saw: 'u', teeth: 7, amp: 0.0028 });
    }
    // side panels between U and C (gun bay / engine access)
    const side = [[5.95, 6.5], [6.7, 7.45], [11.6, 12.75], [12.95, 14.3]];
    for (const [a, b] of side) {
      const uA = m(U((a + b) / 2, 'U') + 0.006);
      const uB = m(U((a + b) / 2, 'C') - 0.006);
      P.panel(Math.min(uA, uB), V(b), Math.max(uA, uB), V(a), { tint: (Math.random() - 0.5) * 0.10, rough: (Math.random() - 0.5) * 0.12, fasteners: 22, saw: 'u', teeth: 5, amp: 0.0025 });
    }
    // lower aft fuselage panels between K2 and B2
    const lower = [[11.2, 12.55], [12.8, 14.2]];
    for (const [a, b] of lower) {
      const uA = m(U((a + b) / 2, 'K2') - 0.004);
      const uB = m(U((a + b) / 2, 'B2') + 0.004);
      P.panel(Math.min(uA, uB), V(b), Math.max(uA, uB), V(a), { tint: -0.02, fasteners: 24, saw: 'u', teeth: 5, amp: 0.0025 });
    }
    // chine longitudinal seam aft of the wing root (boom edge)
    P.seam(m(U(12, 'C')), V(11.6), m(U(14.6, 'C')), V(14.9), { width: 1.2, tape: 5 });
    // stabilator pivot fairing panel on the boom side
    P.panel(m(U(13.9, 'C') + 0.004), V(14.35), m(U(13.9, 'L') - 0.004), V(13.45), { tint: 0.02, fasteners: 14 });

    // small vents / cooling openings
    P.vent(m(U(6.2, 'U') + 0.012), V(6.28), m(U(6.2, 'U') + 0.03), V(6.05), 6, true);
    P.vent(m(U(12.9, 'S') + 0.004), V(13.0), m(U(12.9, 'S') + 0.03), V(12.86), 5, true);
    P.vent(m(U(4.3, 'L') + 0.002), V(4.45), m(U(4.3, 'L') + 0.024), V(4.20), 6, true);

    // grime aft of the gear bays, hydraulic residue near door edges
    P.streak(m(U(4.6, 'K2') + 0.01), V(4.75), m(U(6.0, 'K2') + 0.012), V(6.4), 26, 0x15161a, 0.22);
    P.streak(m(U(9.7, 'K')), V(9.8), m(U(11.2, 'K')), V(11.4), 34, 0x15161a, 0.2);
    P.stain(m(U(9.6, 'K') - 0.01), V(9.62), 0.008, 0.006, 0x0e0e10, 0.35, -0.3);
    P.stain(m(U(4.7, 'K2') + 0.006), V(4.68), 0.006, 0.005, 0x0e0e10, 0.3, -0.3);
  });

  // ---- intake duct inner walls (the fuselage side inside the DSI intakes is light grey)
  bothSides((m) => {
    const pts = [];
    const sTop0 = SPEC.intake.lipTopS + 0.03, sBot0 = SPEC.intake.lipBottomS + 0.03, sEnd = SPEC.intake.endS - 0.05;
    for (let s = sTop0; s <= sEnd; s += 0.2) pts.push([m(U(s, 'C') + 0.003), V(s)]);
    pts.push([m(U(sEnd, 'C') + 0.003), V(sEnd)]);
    pts.push([m(loft.uNear(sz(sEnd), 1.2, -0.64)), V(sEnd)]);
    for (let s = sEnd; s >= sBot0; s -= 0.2) pts.push([m(loft.uNear(sz(s), 1.2, -0.64)), V(s)]);
    pts.push([m(loft.uNear(sz(sBot0), 1.2, -0.64)), V(sBot0)]);
    P.fillPoly(pts, 0xa6abb1, 0.96, 'albedo');
    P.fillPoly(pts, 0x000000, 0.18, 'rough');
  });

  // ---- refuelling receptacle door on the spine (straddles the texture seam)
  {
    const s0 = 6.15, s1 = 6.85;
    const du = 0.026;
    P.panel(0, V(s1), du, V(s0), { tint: 0.03, fasteners: 14, saw: 'u', teeth: 4, amp: 0.0025 });
    P.panel(1 - du, V(s1), 1, V(s0), { tint: 0.03, fasteners: 14, saw: 'u', teeth: 4, amp: 0.0025 });
  }

  // ---- transverse production breaks
  P.sawtoothSeam(0, V(5.82), 1, V(5.82), 46, 0.003, { width: 1.5, tape: 7 });
  P.sawtoothSeam(0, V(11.45), 1, V(11.45), 46, 0.003, { width: 1.5, tape: 7 });
  P.seam(0, V(14.45), 1, V(14.45), { width: 1.6, tape: 8 });

  // ---- nose / belly panels
  {
    const uNoseBay0 = loft.uNear(sz(4.0), 0.27, -0.66), uNoseBay1 = 1 - uNoseBay0;
    P.panel(Math.min(uNoseBay0, uNoseBay1), V(4.72), Math.max(uNoseBay0, uNoseBay1), V(3.30), { tint: -0.02, fasteners: 0, seam: { width: 1.5, tape: 6 } });
    const uE0 = loft.uNear(sz(2.4), 0.24, -0.3), uE1 = 1 - uE0;
    P.panel(Math.min(uE0, uE1), V(2.98), Math.max(uE0, uE1), V(1.82), { tint: -0.03, seam: { width: 1.3, tape: 5 } });
  }

  // ---- heat staining around the exhaust (deck and belly), bronze/dark tint with metallic sheen
  {
    const v0 = V(14.95), v1 = V(13.2);
    const a = P.albedo.getContext('2d');
    const g = a.createLinearGradient(0, P.Y(v1), 0, P.Y(v0));
    g.addColorStop(0, 'rgba(70,52,38,0)');
    g.addColorStop(0.55, 'rgba(60,44,34,0.22)');
    g.addColorStop(1, 'rgba(28,22,20,0.55)');
    a.fillStyle = g;
    a.fillRect(0, P.Y(v1), W, P.Y(v0) - P.Y(v1));
    const r = P.rough.getContext('2d');
    const gr = r.createLinearGradient(0, P.Y(v1), 0, P.Y(v0));
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(1, 'rgba(255,255,255,0.22)');
    r.fillStyle = gr;
    r.fillRect(0, P.Y(v1), W, P.Y(v0) - P.Y(v1));
    const mt = P.metal.getContext('2d');
    const gm = mt.createLinearGradient(0, P.Y(v1), 0, P.Y(v0));
    gm.addColorStop(0, 'rgba(255,255,255,0)');
    gm.addColorStop(1, 'rgba(255,255,255,0.28)');
    mt.fillStyle = gm;
    mt.fillRect(0, P.Y(v1), W, P.Y(v0) - P.Y(v1));
    // soot streaks along the deck centre
    for (let i = 0; i < 6; i++) {
      const u = 0.985 + Math.random() * 0.03;
      P.streak((u % 1), V(14.9), (u % 1) + (Math.random() - 0.5) * 0.01, V(13.6), 18 + Math.random() * 20, 0x120f0c, 0.25);
    }
  }

  return P.bake({ normalStrength: 2.4, aoStrength: 0.5, aoBlur: 3 });
}
