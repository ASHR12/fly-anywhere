import * as THREE from 'three';
import { SPEC, sz } from './spec.js';
import { fuselageKeysAt, KEY } from './Fuselage.js';
import { loftRings, makeHinge, setHingeAngle, setShadow, sawtooth, plateFromOutline, tubeAlong, chamferBox } from '../utils/geometry.js';

const G = SPEC.gear;

/* -------------------------------------------------------------------------- */
/* Shared builders                                                            */
/* -------------------------------------------------------------------------- */

/** Open prism: walls along a 2D open profile (x,y) between z0 and z1, plus end bulkheads. */
export function openPrism(profile, z0, z1, material) {
  const r0 = profile.map((p) => new THREE.Vector3(p.x, p.y, z0));
  const r1 = profile.map((p) => new THREE.Vector3(p.x, p.y, z1));
  const walls = loftRings([r0, r1], { closed: false });
  const shape = new THREE.Shape(profile.map((p) => new THREE.Vector2(p.x, p.y)));
  const capGeo = new THREE.ShapeGeometry(shape);
  const cap0 = capGeo.clone().translate(0, 0, z0);
  const cap1 = capGeo.clone().translate(0, 0, z1);
  const g = new THREE.Group();
  for (const geo of [walls, cap0, cap1]) {
    const m = new THREE.Mesh(geo, material);
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

/** Sloped profile prism where the bottom edge follows the belly between two stations. */
function bayInterior(materials, xs, ceilingY, bottomAt, s0, s1) {
  // profile per station: bottom-left -> up -> across -> down -> bottom-right
  const prof = (s) => {
    const yb = bottomAt(s);
    return [new THREE.Vector3(xs[0], yb[0] - 0.02, sz(s)), new THREE.Vector3(xs[0], ceilingY, sz(s)), new THREE.Vector3(xs[1], ceilingY, sz(s)), new THREE.Vector3(xs[1], yb[1] - 0.02, sz(s))];
  };
  const walls = loftRings([prof(s0), prof(s1)], { closed: false });
  const g = new THREE.Group();
  const wm = new THREE.Mesh(walls, materials.bayInterior);
  wm.receiveShadow = true;
  g.add(wm);
  for (const s of [s0, s1]) {
    const pts = prof(s);
    const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, p.y)));
    const cap = new THREE.Mesh(new THREE.ShapeGeometry(shape), materials.bayInterior);
    cap.position.z = sz(s);
    cap.receiveShadow = true;
    g.add(cap);
  }
  // frames / stringers
  const n = Math.max(2, Math.round((s1 - s0) / 0.45));
  for (let i = 1; i < n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const yb = bottomAt(s);
    const w = xs[1] - xs[0];
    const rib = new THREE.Mesh(new THREE.BoxGeometry(w - 0.02, 0.05, 0.035), materials.bayStructure);
    rib.position.set((xs[0] + xs[1]) / 2, ceilingY - 0.03, sz(s));
    g.add(rib);
    for (const [x, sign] of [[xs[0], 1], [xs[1], -1]]) {
      const h = ceilingY - Math.min(yb[0], yb[1]);
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.05, h - 0.1, 0.035), materials.bayStructure);
      side.position.set(x + sign * 0.03, ceilingY - h / 2, sz(s));
      g.add(side);
    }
  }
  // hydraulic lines along the ceiling corners
  for (const x of [xs[0] + 0.06, xs[1] - 0.06]) {
    const pts = [];
    for (let i = 0; i <= 6; i++) pts.push(new THREE.Vector3(x + (i % 2) * 0.01, ceilingY - 0.06 - (i % 3) * 0.004, sz(s0 + 0.1 + ((s1 - s0 - 0.2) * i) / 6)));
    const tube = new THREE.Mesh(tubeAlong(pts, 0.012, 24, 6), materials.hydraulic);
    g.add(tube);
    const tube2 = new THREE.Mesh(tubeAlong(pts.map((p) => p.clone().add(new THREE.Vector3(0, -0.03, 0))), 0.008, 24, 6), materials.hose);
    g.add(tube2);
    for (let i = 1; i < 6; i += 2) {
      const f = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 8), materials.fitting);
      f.position.copy(pts[i]);
      f.rotation.x = Math.PI / 2;
      g.add(f);
    }
  }
  return g;
}

/** Telescoping hydraulic actuator between two points, updated at runtime. */
export function makeActuator(materials, rBarrel = 0.03, rPiston = 0.018, barrelFrac = 0.55) {
  const g = new THREE.Group();
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rBarrel, rBarrel, 1, 12), materials.hydraulic);
  const piston = new THREE.Mesh(new THREE.CylinderGeometry(rPiston, rPiston, 1, 10), materials.steelPolished);
  const eyeA = new THREE.Mesh(new THREE.SphereGeometry(rBarrel * 1.2, 10, 8), materials.steelDull);
  const eyeB = new THREE.Mesh(new THREE.SphereGeometry(rPiston * 1.5, 10, 8), materials.steelDull);
  barrel.castShadow = piston.castShadow = true;
  g.add(barrel, piston, eyeA, eyeB);
  const dir = new THREE.Vector3(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  return {
    group: g,
    /** a: fixed end, b: moving end, both in the group's parent space */
    update(a, b) {
      dir.subVectors(b, a);
      const len = dir.length();
      dir.normalize();
      q.setFromUnitVectors(up, dir);
      const bl = len * barrelFrac;
      barrel.quaternion.copy(q); barrel.scale.set(1, bl, 1); barrel.position.copy(a).addScaledVector(dir, bl / 2);
      const pl = len - bl * 0.9;
      piston.quaternion.copy(q); piston.scale.set(1, pl, 1); piston.position.copy(a).addScaledVector(dir, bl * 0.9 + pl / 2);
      eyeA.position.copy(a);
      eyeB.position.copy(b);
    },
  };
}

/** Wheel assembly: tyre (lathe), hub with bolts, optional brake disc + caliper. Axis along +x. */
function makeWheel(materials, R, W, { brake = false } = {}) {
  const g = new THREE.Group();
  const hubR = R * 0.5;
  // tyre profile (r, y) around the y axis, then rotate so the axis is x
  const pts = [];
  const sh = 0.055 * R;
  pts.push(new THREE.Vector2(hubR, -W / 2));
  pts.push(new THREE.Vector2(R * 0.78, -W / 2));
  pts.push(new THREE.Vector2(R - sh * 2, -W / 2 * 0.98));
  pts.push(new THREE.Vector2(R - sh * 0.3, -W / 2 * 0.72));
  pts.push(new THREE.Vector2(R, -W / 2 * 0.45));
  pts.push(new THREE.Vector2(R, W / 2 * 0.45));
  pts.push(new THREE.Vector2(R - sh * 0.3, W / 2 * 0.72));
  pts.push(new THREE.Vector2(R - sh * 2, W / 2 * 0.98));
  pts.push(new THREE.Vector2(R * 0.78, W / 2));
  pts.push(new THREE.Vector2(hubR, W / 2));
  const tyreGeo = new THREE.LatheGeometry(pts, 40);
  tyreGeo.rotateZ(Math.PI / 2);
  const tyre = new THREE.Mesh(tyreGeo, materials.rubber);
  tyre.castShadow = true;
  g.add(tyre);
  // hub (dished) + bolts + valve
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(hubR, hubR, W * 0.9, 24), materials.wheelHub);
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  const dish = new THREE.Mesh(new THREE.CylinderGeometry(hubR * 0.62, hubR * 0.9, W * 0.25, 24), materials.wheelHub);
  dish.rotation.z = Math.PI / 2;
  dish.position.x = -W * 0.42;
  g.add(dish);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(hubR * 0.25, hubR * 0.25, W * 0.15, 16), materials.steelDull);
  cap.rotation.z = Math.PI / 2;
  cap.position.x = -W * 0.52;
  g.add(cap);
  const nb = 8;
  const boltGeo = new THREE.CylinderGeometry(hubR * 0.07, hubR * 0.07, 0.02, 6);
  const bolts = new THREE.InstancedMesh(boltGeo, materials.fastener, nb * 2);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  for (let i = 0; i < nb; i++) {
    const a = (i / nb) * Math.PI * 2;
    for (const [k, xoff] of [[0, -W * 0.46], [1, W * 0.46]]) {
      m4.compose(new THREE.Vector3(xoff, Math.cos(a) * hubR * 0.72, Math.sin(a) * hubR * 0.72), q, new THREE.Vector3(1, 1, 1));
      bolts.setMatrixAt(i * 2 + k, m4);
    }
  }
  g.add(bolts);
  if (brake) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.62, R * 0.62, W * 0.45, 32), materials.brakeDisc);
    disc.rotation.z = Math.PI / 2;
    disc.position.x = W * 0.18;
    g.add(disc);
    const caliper = new THREE.Mesh(chamferBox(W * 0.5, R * 0.42, 0.14, 0.01), materials.brakeCaliper);
    caliper.position.set(W * 0.42, -R * 0.42, 0.10);
    g.add(caliper);
    const line = new THREE.Mesh(tubeAlong([new THREE.Vector3(W * 0.5, -R * 0.3, 0.12), new THREE.Vector3(W * 0.55, 0.1, 0.06), new THREE.Vector3(W * 0.4, R * 0.4, 0)], 0.008, 12, 6), materials.hose);
    g.add(line);
  }
  setShadow(g, true, true);
  g.userData.spinParts = [tyre, hub, dish, cap, bolts]; // rotate about x; brake parts stay fixed
  return g;
}

/** Door plate with serrated ends; local: x across the door (from hinge), z along. */
function makeDoor(materials, width, length, thickness, { teeth = 3, depth = 0.05, skin } = {}) {
  const a = new THREE.Vector2(0, length / 2), b = new THREE.Vector2(width, length / 2);
  const c = new THREE.Vector2(width, -length / 2), d = new THREE.Vector2(0, -length / 2);
  const outline = [
    ...sawtooth(a, b, teeth, depth, -1).slice(0, -1),
    b, c,
    ...sawtooth(c, d, teeth, depth, -1).slice(0, -1),
    d,
  ];
  const geo = plateFromOutline(outline, thickness, 0.004);
  const g = new THREE.Group();
  const plate = new THREE.Mesh(geo, skin || materials.darkPanel);
  plate.castShadow = true; plate.receiveShadow = true;
  g.add(plate);
  // internal stiffeners on the inner face
  const n = Math.max(2, Math.round(length / 0.45));
  for (let i = 0; i <= n; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(width * 0.86, 0.03, 0.03), materials.bayStructure);
    rib.position.set(width / 2, thickness / 2 + 0.015, -length / 2 + (length * i) / n);
    g.add(rib);
  }
  const spar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, length * 0.92), materials.bayStructure);
  spar.position.set(width * 0.5, thickness / 2 + 0.015, 0);
  g.add(spar);
  return g;
}

/* -------------------------------------------------------------------------- */
/* Nose gear                                                                  */
/* -------------------------------------------------------------------------- */

function buildNoseGear(materials, skin) {
  const N = G.nose;
  const group = new THREE.Group();
  group.name = 'noseGear';
  const bellyY = (s) => fuselageKeysAt(s)[KEY.B].y;
  const ceiling = 0.06;

  // bay interior
  group.add(bayInterior(materials, [-N.bayHalfW - 0.01, N.bayHalfW + 0.01], ceiling, (s) => [bellyY(s), bellyY(s)], N.bayS0, N.bayS1));

  // doors (two, hinged along the bay long edges, follow the belly slope)
  const len = N.bayS1 - N.bayS0;
  const slope = Math.atan2(bellyY(N.bayS1) - bellyY(N.bayS0), -(sz(N.bayS1) - sz(N.bayS0)));
  const doors = [];
  for (const side of [1, -1]) {
    const door = makeDoor(materials, N.bayHalfW + 0.01, len, 0.035, { skin });
    // orient: door x from hinge inboard; mirrored for starboard
    if (side > 0) door.scale.x = -1;
    door.rotation.x = -slope;
    const p0 = new THREE.Vector3(side * N.bayHalfW, bellyY((N.bayS0 + N.bayS1) / 2) - 0.005, sz((N.bayS0 + N.bayS1) / 2));
    door.position.copy(p0);
    const axis = new THREE.Vector3(0, bellyY(N.bayS0) - bellyY(N.bayS1), sz(N.bayS0) - sz(N.bayS1)).normalize();
    const hinge = makeHinge(p0, axis, [door], 'noseDoorHinge');
    hinge.userData.sign = side;
    group.add(hinge);
    doors.push(hinge);
  }

  // trunnion + strut pivot
  const pivotPos = new THREE.Vector3(0, -0.28, sz(N.pivotS));
  const trunnion = new THREE.Mesh(chamferBox(0.34, 0.12, 0.16, 0.012), materials.gearPaint);
  trunnion.position.copy(pivotPos);
  setShadow(trunnion);
  group.add(trunnion);

  const pivot = new THREE.Group();
  pivot.position.copy(pivotPos);
  group.add(pivot);
  const strutLen = 1.265;
  const barrelLen = 0.72;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.068, barrelLen, 16), materials.gearPaint);
  barrel.position.y = -barrelLen / 2;
  const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, strutLen - barrelLen + 0.1, 14), materials.steelPolished);
  piston.position.y = -barrelLen - (strutLen - barrelLen) / 2 + 0.05;
  const fork = new THREE.Mesh(chamferBox(0.24, 0.16, 0.10, 0.012), materials.gearPaint);
  fork.position.y = -strutLen + 0.05;
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.30, 12), materials.steelDull);
  axle.rotation.z = Math.PI / 2;
  axle.position.y = -strutLen;
  // `lower` slides up into the barrel for oleo compression; `steer` yaws the wheel assembly
  const steer = new THREE.Group();
  const lower = new THREE.Group();
  steer.add(lower);
  lower.add(piston, fork, axle);
  pivot.add(barrel, steer);
  // torque links (scissors)
  const upperLink = new THREE.Mesh(chamferBox(0.06, 0.32, 0.03, 0.006), materials.gearPaint);
  upperLink.position.set(0, -barrelLen - 0.10, 0.085);
  upperLink.rotation.x = 0.55;
  const lowerLink = new THREE.Mesh(chamferBox(0.06, 0.30, 0.03, 0.006), materials.gearPaint);
  lowerLink.position.set(0, -barrelLen - 0.36, 0.085);
  lowerLink.rotation.x = -0.55;
  pivot.add(upperLink, lowerLink);
  // steering actuator collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.10, 16), materials.gearPaint);
  collar.position.y = -0.12;
  pivot.add(collar);
  const steerAct = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.26, 10), materials.hydraulic);
  steerAct.rotation.z = Math.PI / 2;
  steerAct.position.set(0, -0.18, 0.08);
  pivot.add(steerAct);
  // landing / taxi light
  const lightHousing = new THREE.Mesh(chamferBox(0.11, 0.09, 0.06, 0.008), materials.darkPanel);
  lightHousing.position.set(0, -0.45, 0.09);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.035, 16), materials.navWhite);
  lens.position.set(0, -0.45, 0.121);
  pivot.add(lightHousing, lens);
  // hydraulic lines
  const hl = new THREE.Mesh(tubeAlong([new THREE.Vector3(0.05, -0.1, -0.06), new THREE.Vector3(0.07, -0.5, -0.07), new THREE.Vector3(0.06, -0.9, -0.05), new THREE.Vector3(0.05, -1.15, -0.03)], 0.009, 24, 6), materials.hose);
  pivot.add(hl);
  // strut-mounted forward door
  const strutDoor = makeDoor(materials, 0.46, 1.05, 0.03, { teeth: 2, depth: 0.04, skin });
  strutDoor.rotation.z = Math.PI / 2; // plate now vertical, spanning across x
  strutDoor.rotation.y = Math.PI / 2;
  strutDoor.position.set(0, -0.62, 0.17);
  pivot.add(strutDoor);
  // wheel
  const wheel = makeWheel(materials, N.wheelR, N.wheelW);
  wheel.position.y = -strutLen;
  lower.add(wheel);
  setShadow(pivot, true, true);

  // retraction actuator: from the bay ceiling aft to the strut
  const act = makeActuator(materials, 0.028, 0.016, 0.5);
  group.add(act.group);
  const actA = new THREE.Vector3(0, ceiling - 0.04, sz(N.bayS0 + 0.12));
  const actBLocal = new THREE.Vector3(0, -0.42, 0.06);
  const _b = new THREE.Vector3();

  const state = { extend: 1, doors: 1, compression: 0, steer: 0, spin: 0 };
  const rake = THREE.MathUtils.degToRad(8);
  const apply = () => {
    const r = 1 - state.extend;
    pivot.rotation.x = -(rake + THREE.MathUtils.degToRad(96) * r);
    for (const h of doors) setHingeAngle(h, h.userData.sign * THREE.MathUtils.degToRad(112) * state.doors);
    lower.position.y = state.compression;
    steer.rotation.y = state.steer;
    for (const s of wheel.userData.spinParts) s.rotation.x = state.spin;
    pivot.updateMatrixWorld();
    _b.copy(actBLocal).applyMatrix4(pivot.matrix);
    act.update(actA, _b);
  };
  apply();
  return { group, state, apply, wheel, wheelRadius: N.wheelR, name: 'nose' };
}

/* -------------------------------------------------------------------------- */
/* Main gear                                                                  */
/* -------------------------------------------------------------------------- */

function buildMainGear(materials, skin, side) {
  const M = G.main;
  const group = new THREE.Group();
  group.name = side > 0 ? 'mainGearPort' : 'mainGearStar';
  const ceiling = 0.26;
  const K = fuselageKeysAt(8.5)[KEY.K];
  const L = fuselageKeysAt(8.5)[KEY.L];
  // the fuselage narrows over the bay length: keep the outer bay wall inside the skin everywhere
  let kxMin = K.x, lxMax = L.x;
  for (let s = M.bayS0; s <= M.bayS1 + 1e-6; s += 0.1) {
    const k = fuselageKeysAt(s);
    kxMin = Math.min(kxMin, k[KEY.K].x);
    lxMax = Math.max(lxMax, k[KEY.L].x);
  }

  // bay interior: prism clipped by the chamfered belly corner (open on the chamfer)
  {
    const prof = [
      new THREE.Vector2(side * (kxMin - 0.03), K.y + 0.01),
      new THREE.Vector2(side * (kxMin - 0.07), ceiling),
      new THREE.Vector2(side * (lxMax + 0.01), ceiling),
      new THREE.Vector2(side * (lxMax + 0.01), L.y + 0.01),
    ];
    const g = openPrism(prof, sz(M.bayS0), sz(M.bayS1), materials.bayInterior);
    group.add(g);
    // structure
    for (let i = 1; i < 5; i++) {
      const s = M.bayS0 + ((M.bayS1 - M.bayS0) * i) / 5;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.035), materials.bayStructure);
      rib.position.set(side * (K.x + 0.21), ceiling - 0.03, sz(s));
      group.add(rib);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.05, ceiling - K.y - 0.15, 0.035), materials.bayStructure);
      wall.position.set(side * (K.x + 0.02), (ceiling + K.y) / 2 + 0.05, sz(s));
      group.add(wall);
    }
    const pts = [];
    for (let i = 0; i <= 6; i++) pts.push(new THREE.Vector3(side * (K.x + 0.10 + (i % 2) * 0.01), ceiling - 0.07, sz(M.bayS0 + 0.1 + ((M.bayS1 - M.bayS0 - 0.2) * i) / 6)));
    group.add(new THREE.Mesh(tubeAlong(pts, 0.012, 24, 6), materials.hydraulic));
    group.add(new THREE.Mesh(tubeAlong(pts.map((p) => p.clone().add(new THREE.Vector3(side * 0.05, -0.02, 0))), 0.008, 24, 6), materials.hose));
  }

  // outboard door hinged along the fuselage side (L), covering the outer 62% of the chamfer
  const chamferDir = new THREE.Vector2(K.x - L.x, K.y - L.y);
  const chamferLen = chamferDir.length();
  chamferDir.normalize();
  const doorLen = M.bayS1 - M.bayS0;
  const door = makeDoor(materials, chamferLen * 0.64, doorLen, 0.035, { skin });
  const ang = Math.atan2(chamferDir.y, chamferDir.x);
  door.rotation.z = side > 0 ? ang : Math.PI - ang;
  if (side < 0) door.scale.z = 1;
  const hingeP = new THREE.Vector3(side * L.x, L.y - 0.004, sz((M.bayS0 + M.bayS1) / 2));
  door.position.copy(hingeP);
  const doorHinge = makeHinge(hingeP, new THREE.Vector3(0, 0, 1), [door], 'mainDoorHinge');
  group.add(doorHinge);

  // trunnion and strut pivot
  const pivotPos = new THREE.Vector3(side * 1.30, -0.30, sz(M.pivotS));
  const trunnion = new THREE.Mesh(chamferBox(0.40, 0.16, 0.22, 0.014), materials.gearPaint);
  trunnion.position.copy(pivotPos);
  setShadow(trunnion);
  group.add(trunnion);
  const pivot = new THREE.Group();
  pivot.position.copy(pivotPos);
  group.add(pivot);

  const strutLen = 1.22;
  const barrelLen = 0.70;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, barrelLen, 18), materials.gearPaint);
  barrel.position.y = -barrelLen / 2;
  const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, strutLen - barrelLen + 0.12, 16), materials.steelPolished);
  piston.position.y = -barrelLen - (strutLen - barrelLen) / 2 + 0.06;
  const axleHousing = new THREE.Mesh(chamferBox(0.22, 0.20, 0.16, 0.014), materials.gearPaint);
  axleHousing.position.y = -strutLen + 0.06;
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.42, 12), materials.steelDull);
  axle.rotation.z = Math.PI / 2;
  axle.position.set(side * 0.1, -strutLen, 0);
  const lower = new THREE.Group(); // slides up for oleo compression
  lower.add(piston, axleHousing, axle);
  pivot.add(barrel, lower);
  // torque links
  const ul = new THREE.Mesh(chamferBox(0.07, 0.34, 0.035, 0.006), materials.gearPaint);
  ul.position.set(0, -barrelLen - 0.10, 0.10); ul.rotation.x = 0.55;
  const ll = new THREE.Mesh(chamferBox(0.07, 0.32, 0.035, 0.006), materials.gearPaint);
  ll.position.set(0, -barrelLen - 0.38, 0.10); ll.rotation.x = -0.55;
  pivot.add(ul, ll);
  // side brace (fixed length, to the keel) is telescoping here for simplicity
  // hydraulic lines + fittings
  const hl = new THREE.Mesh(tubeAlong([new THREE.Vector3(-side * 0.08, -0.1, -0.05), new THREE.Vector3(-side * 0.1, -0.6, -0.07), new THREE.Vector3(-side * 0.09, -1.0, -0.05), new THREE.Vector3(side * 0.05, -1.18, 0.02)], 0.01, 28, 6), materials.hose);
  pivot.add(hl);
  for (const y of [-0.3, -0.75]) {
    const f = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.05, 8), materials.fitting);
    f.position.set(-side * 0.09, y, -0.06);
    pivot.add(f);
  }
  // strut-mounted fairing door (covers the inboard part of the opening when retracted)
  const strutDoor = makeDoor(materials, 0.50, 1.20, 0.03, { teeth: 2, depth: 0.04, skin });
  strutDoor.rotation.z = Math.PI / 2;
  strutDoor.rotation.y = -side * Math.PI / 2;
  strutDoor.position.set(-side * 0.14, -0.62, 0);
  pivot.add(strutDoor);
  // wheel (inboard of the strut)
  const wheel = makeWheel(materials, M.wheelR, M.wheelW, { brake: true });
  if (side > 0) wheel.scale.x = -1;
  wheel.position.set(side * 0.22, -strutLen, 0);
  lower.add(wheel);
  setShadow(pivot, true, true);

  // retraction actuator from the bay ceiling forward to the strut
  const act = makeActuator(materials, 0.034, 0.02, 0.5);
  group.add(act.group);
  const actA = new THREE.Vector3(side * (K.x + 0.25), ceiling - 0.05, sz(M.bayS0 + 0.25));
  const actBLocal = new THREE.Vector3(0, -0.40, 0.08);
  const _b = new THREE.Vector3();

  const state = { extend: 1, doors: 1, compression: 0, steer: 0, spin: 0 };
  const splay = THREE.MathUtils.degToRad(23) * side;
  const apply = () => {
    const r = 1 - state.extend;
    pivot.rotation.set(-THREE.MathUtils.degToRad(90) * r, -0.30 * r * side, splay, 'YXZ');
    setHingeAngle(doorHinge, side * THREE.MathUtils.degToRad(74) * state.doors);
    lower.position.y = state.compression;
    for (const s of wheel.userData.spinParts) s.rotation.x = state.spin;
    pivot.updateMatrixWorld();
    _b.copy(actBLocal).applyMatrix4(pivot.matrix);
    act.update(actA, _b);
  };
  apply();
  return { group, state, apply, wheel, wheelRadius: M.wheelR, name: side > 0 ? 'port' : 'star' };
}

/* -------------------------------------------------------------------------- */

// fully stowed behind closed doors the main wheels' splayed tyres would show through the doors: hidden then
function stow(u, extend, doors) {
  u.state.extend = extend; u.state.doors = doors; u.apply();
  u.wheel.visible = extend > 0.001 || doors > 0.001;
}

export function buildUndercarriage(materials, skin) {
  const group = new THREE.Group();
  group.name = 'undercarriage';
  const nose = buildNoseGear(materials, skin);
  const port = buildMainGear(materials, skin, 1);
  const star = buildMainGear(materials, skin, -1);
  group.add(nose.group, port.group, star.group);
  const units = [nose, port, star];
  return {
    group,
    units,
    /** extend 0..1 (1 = down and locked), doors 0..1 (1 = open) */
    set(extend, doors) {
      for (const u of units) stow(u, extend, doors);
    },
    setNose(extend, doors) { stow(nose, extend, doors); },
    setMain(extend, doors) { for (const u of [port, star]) stow(u, extend, doors); },
  };
}
