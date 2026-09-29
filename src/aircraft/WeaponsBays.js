import * as THREE from 'three';
import { SPEC, sz } from './spec.js';
import { fuselageKeysAt, KEY } from './Fuselage.js';
import { loftRings, makeHinge, setHingeAngle, setShadow, sawtooth, plateFromOutline, tubeAlong, chamferBox } from '../utils/geometry.js';
import { makeActuator } from './Undercarriage.js';

const B = SPEC.bay;

/* -------------------------------------------------------------------------- */
/* Stores                                                                     */
/* -------------------------------------------------------------------------- */

/** Body of revolution along +z from a (radius, z) profile. */
function revolve(profile, segments = 32) {
  const pts = profile.map(([r, z]) => new THREE.Vector2(r, z));
  const geo = new THREE.LatheGeometry(pts, segments);
  geo.rotateX(Math.PI / 2); // lathe axis y -> z (profile z values are negative = aft)
  return geo;
}

function fin(w, h, sweepFrac, thick) {
  // clipped delta fin in the (chord z, span y) plane, thickness along x
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(-w, 0);
  s.lineTo(-w + w * 0.15, h);
  s.lineTo(-w * sweepFrac, h);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  g.rotateY(-Math.PI / 2); // shape -x (aft) -> world -z; extrusion thickness -> x
  g.translate(thick / 2, 0, 0);
  return g;
}

/** AIM-120C AMRAAM (~3.66 m, 0.178 m diameter), clipped fins. Built along -z with the nose at z=0. */
export function buildAIM120(materials) {
  const g = new THREE.Group();
  g.name = 'AIM-120C';
  const R = 0.089, L = 3.55;
  const body = new THREE.Mesh(revolve([[0.001, 0], [0.035, -0.06], [0.07, -0.22], [R, -0.46], [R, -(L - 0.12)], [R * 0.88, -L], [0.03, -L]]), materials.missileBody);
  setShadow(body);
  g.add(body);
  const radome = new THREE.Mesh(revolve([[0.001, 0.001], [0.03, -0.05], [0.058, -0.16], [0.071, -0.24]]), materials.missileRadome);
  g.add(radome);
  // live-round stripe (brown) and yellow band
  const band = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.002, R + 0.002, 0.05, 24, 1, true), materials.missileStripe);
  band.rotation.x = Math.PI / 2; band.position.z = -0.7; g.add(band);
  const band2 = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.002, R + 0.002, 0.03, 24, 1, true), materials.bombBand);
  band2.rotation.x = Math.PI / 2; band2.position.z = -2.35; g.add(band2);
  // mid-body wings (clipped delta) and tail fins
  const finMat = materials.missileBody;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const wing = new THREE.Mesh(fin(0.62, 0.10, 0.35, 0.012), finMat);
    wing.position.set(0, R - 0.005, -1.75);
    const holder = new THREE.Group(); holder.add(wing); holder.rotation.z = a; g.add(holder);
    const tail = new THREE.Mesh(fin(0.30, 0.22, 0.5, 0.012), finMat);
    tail.position.set(0, R - 0.005, -(L - 0.30));
    const holder2 = new THREE.Group(); holder2.add(tail); holder2.rotation.z = a; g.add(holder2);
  }
  // umbilical / hangers
  for (const z of [-0.9, -1.6]) {
    const lug = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.08), materials.steelDull);
    lug.position.set(0, R + 0.02, z);
    g.add(lug);
  }
  setShadow(g, true, false);
  return g;
}

/** GBU-31 JDAM (Mk 84 based 2,000 lb class). Built along -z with the nose at z=0. */
export function buildGBU31(materials) {
  const g = new THREE.Group();
  g.name = 'GBU-31';
  const R = 0.229, L = 3.70;
  const body = new THREE.Mesh(revolve([[0.001, 0], [0.06, -0.08], [0.15, -0.35], [0.21, -0.65], [R, -0.95], [R, -2.55], [0.19, -2.95], [0.14, -3.25], [0.10, -L], [0.02, -L]], 40), materials.bombBody);
  setShadow(body);
  g.add(body);
  // yellow live band + strakes
  const band = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.003, R + 0.003, 0.07, 32, 1, true), materials.bombBand);
  band.rotation.x = Math.PI / 2; band.position.z = -0.72; g.add(band);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    const strake = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.06, 1.45), materials.bombTail);
    strake.position.set(0, R + 0.03, -1.75);
    const h = new THREE.Group(); h.add(strake); h.rotation.z = a; g.add(h);
  }
  // tail kit (GBU-31 JDAM tail with 4 fins)
  const tail = new THREE.Mesh(revolve([[0.19, -2.95], [0.20, -2.98], [0.20, -3.5], [0.17, -3.62], [0.12, -3.70]], 32), materials.bombTail);
  g.add(tail);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const f = new THREE.Mesh(fin(0.55, 0.24, 0.45, 0.014), materials.bombTail);
    f.position.set(0, 0.19, -(L - 0.62));
    const h = new THREE.Group(); h.add(f); h.rotation.z = a; g.add(h);
  }
  // suspension lugs (30-inch spacing)
  for (const z of [-1.55, -2.31]) {
    const lug = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.01, 6, 12), materials.steelDull);
    lug.position.set(0, R + 0.02, z);
    g.add(lug);
  }
  setShadow(g, true, false);
  return g;
}

/* -------------------------------------------------------------------------- */
/* Bay                                                                        */
/* -------------------------------------------------------------------------- */

function bellyAt(s, x) {
  const k = fuselageKeysAt(s);
  return THREE.MathUtils.lerp(k[KEY.B2].y, k[KEY.K2].y, (x - k[KEY.B2].x) / (k[KEY.K2].x - k[KEY.B2].x));
}

function buildBay(materials, skin, side) {
  const g = new THREE.Group();
  g.name = side > 0 ? 'weaponsBayPort' : 'weaponsBayStar';
  const x0 = B.x0, x1 = B.x1;
  const s0 = B.s0, s1 = B.s1;
  const zMid = sz((s0 + s1) / 2);
  const len = s1 - s0;

  // interior walls + ceiling + bulkheads
  const prof = (s) => [
    new THREE.Vector3(side * (x0 - 0.01), bellyAt(s, x0) - 0.02, sz(s)),
    new THREE.Vector3(side * (x0 - 0.01), B.ceilingY, sz(s)),
    new THREE.Vector3(side * (x1 + 0.01), B.ceilingY, sz(s)),
    new THREE.Vector3(side * (x1 + 0.01), bellyAt(s, x1) - 0.02, sz(s)),
  ];
  const walls = new THREE.Mesh(loftRings([prof(s0), prof(s1)], { closed: false }), materials.bayInterior);
  walls.receiveShadow = true;
  g.add(walls);
  for (const s of [s0, s1]) {
    const pts = prof(s);
    const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, p.y)));
    const cap = new THREE.Mesh(new THREE.ShapeGeometry(shape), materials.bayInterior);
    cap.position.z = sz(s);
    cap.receiveShadow = true;
    g.add(cap);
  }
  // frames, longerons, conduits
  const nF = 8;
  for (let i = 1; i < nF; i++) {
    const s = s0 + (len * i) / nF;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 - 0.02, 0.06, 0.04), materials.bayStructure);
    rib.position.set(side * (x0 + x1) / 2, B.ceilingY - 0.03, sz(s));
    g.add(rib);
    for (const x of [x0 + 0.03, x1 - 0.03]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.06, B.ceilingY - B.floorY - 0.12, 0.04), materials.bayStructure);
      w.position.set(side * x, (B.ceilingY + B.floorY) / 2 + 0.04, sz(s));
      g.add(w);
    }
  }
  for (const x of [x0 + 0.20, x1 - 0.20]) {
    const lon = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, len - 0.1), materials.bayStructure);
    lon.position.set(side * x, B.ceilingY - 0.03, zMid);
    g.add(lon);
  }
  for (const [x, r, mat, dy] of [[x0 + 0.08, 0.012, materials.hydraulic, -0.08], [x0 + 0.12, 0.008, materials.hose, -0.10], [x1 - 0.08, 0.012, materials.hydraulic, -0.08], [x1 - 0.13, 0.008, materials.hose, -0.11]]) {
    const pts = [];
    for (let i = 0; i <= 8; i++) pts.push(new THREE.Vector3(side * (x + (i % 2) * 0.008), B.ceilingY + dy - (i % 3) * 0.004, sz(s0 + 0.1 + ((len - 0.2) * i) / 8)));
    g.add(new THREE.Mesh(tubeAlong(pts, r, 32, 6), mat));
    for (let i = 1; i < 8; i += 3) {
      const f = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.7, r * 1.7, 0.03, 8), materials.fitting);
      f.position.copy(pts[i]); f.rotation.x = Math.PI / 2; g.add(f);
    }
  }
  // bay lighting strip (maintenance light, powered)
  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.01, len * 0.5), materials.cockpitLight);
  strip.position.set(side * (x0 + x1) / 2, B.ceilingY - 0.012, zMid);
  g.add(strip);

  // BRU-68 bomb rack + GBU-31
  const rackX = side * (x0 + 0.56);
  const rack = new THREE.Mesh(chamferBox(0.18, 0.16, 1.05, 0.012), materials.rack);
  rack.position.set(rackX, B.ceilingY - 0.08, sz(9.05));
  setShadow(rack);
  g.add(rack);
  for (const dz of [-0.36, 0.36]) {
    for (const dx of [-0.07, 0.07]) {
      const sway = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.14, 8), materials.steelDull);
      sway.position.set(rackX + dx, B.ceilingY - 0.22, sz(9.05) + dz);
      sway.rotation.z = dx > 0 ? -0.35 : 0.35;
      g.add(sway);
    }
  }
  const bomb = buildGBU31(materials);
  bomb.position.set(rackX, B.ceilingY - 0.16 - 0.229, sz(7.18));
  g.add(bomb);

  // Doors: inboard (carries the AIM-120 on a LAU-147 rail) and outboard
  const doorW = (x1 - x0) / 2 + 0.006;
  const hingeAxis = new THREE.Vector3(0, bellyAt(s0, x0) - bellyAt(s1, x0), sz(s0) - sz(s1)).normalize();
  const slope = Math.atan2(bellyAt(s1, x0) - bellyAt(s0, x0), -(sz(s1) - sz(s0)));

  const makeBayDoor = (hingeX, dir) => {
    const a = new THREE.Vector2(0, len / 2), b = new THREE.Vector2(doorW, len / 2);
    const c = new THREE.Vector2(doorW, -len / 2), d = new THREE.Vector2(0, -len / 2);
    const outline = [...sawtooth(a, b, 2, 0.06, -1).slice(0, -1), b, c, ...sawtooth(c, d, 2, 0.06, -1).slice(0, -1), d];
    const plateGeo = plateFromOutline(outline, 0.05, 0.005);
    const door = new THREE.Group();
    const plate = new THREE.Mesh(plateGeo, skin);
    plate.castShadow = plate.receiveShadow = true;
    door.add(plate);
    // inner face structure
    for (let i = 0; i <= 7; i++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(doorW * 0.86, 0.035, 0.035), materials.bayStructure);
      rib.position.set(doorW / 2, 0.042, -len / 2 + 0.12 + ((len - 0.24) * i) / 7);
      door.add(rib);
    }
    const spar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, len * 0.9), materials.bayStructure);
    spar.position.set(doorW * 0.55, 0.042, 0);
    door.add(spar);
    door.scale.x = dir; // door extends from the hinge in direction dir (+x or -x)
    door.rotation.x = -slope;
    return door;
  };

  const yHinge = bellyAt((s0 + s1) / 2, x0) - 0.002;
  // inboard door (hinge at the keel side), extends outboard
  const inboard = makeBayDoor(x0, side);
  inboard.position.set(side * x0, yHinge, zMid);
  // LAU-147 rail and AIM-120 on the inboard door's inner face (door-local coordinates:
  // x across the door from the hinge, y up from the plate, z along the aircraft)
  {
    const rail = new THREE.Mesh(chamferBox(0.09, 0.10, 2.3, 0.01), materials.rack);
    rail.position.set(0.22, 0.025 + 0.05, sz(8.85) - zMid);
    setShadow(rail);
    inboard.add(rail);
    const msl = buildAIM120(materials);
    msl.position.set(0.22, 0.025 + 0.10 + 0.089, sz(7.35) - zMid);
    inboard.add(msl);
    inboard.userData.missile = msl;
    // rail hooks
    for (const dz of [-0.6, 0.6]) {
      const hook = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.05), materials.steelDull);
      hook.position.set(0.22, 0.025 + 0.13, sz(8.85) - zMid + dz);
      inboard.add(hook);
    }
  }
  const inboardHinge = makeHinge(new THREE.Vector3(side * x0, yHinge, zMid), hingeAxis, [inboard], 'bayInboardHinge');
  inboardHinge.userData.sign = -side; // opens downward
  // outboard door (hinge at the outer edge), extends inboard
  const outboard = makeBayDoor(x1, -side);
  outboard.position.set(side * x1, yHinge, zMid);
  const outboardHinge = makeHinge(new THREE.Vector3(side * x1, yHinge, zMid), hingeAxis, [outboard], 'bayOutboardHinge');
  outboardHinge.userData.sign = side;
  g.add(inboardHinge, outboardHinge);

  // door actuators (two per door), from the ceiling corners to the door inner faces
  const acts = [];
  for (const [hinge, xHinge, dirX] of [[inboardHinge, x0, side], [outboardHinge, x1, -side]]) {
    for (const s of [s0 + 0.9, s1 - 0.9]) {
      const act = makeActuator(materials, 0.026, 0.015, 0.5);
      g.add(act.group);
      const A = new THREE.Vector3(side * (xHinge + (dirX * side) * 0.05), B.ceilingY - 0.05, sz(s));
      // point on the door inner face, 55% across the door width, in door-local space
      const Blocal = new THREE.Vector3(doorW * 0.55, 0.06, sz(s) - zMid);
      acts.push({ act, hinge, A, Blocal });
    }
  }
  const _b = new THREE.Vector3();
  const state = { open: 0 };
  const apply = () => {
    const a = THREE.MathUtils.degToRad(100) * state.open;
    setHingeAngle(inboardHinge, inboardHinge.userData.sign * a);
    setHingeAngle(outboardHinge, outboardHinge.userData.sign * a * 0.92);
    for (const { act, hinge, A, Blocal } of acts) {
      hinge.updateMatrixWorld();
      const doorObj = hinge.children[0];
      _b.copy(Blocal).applyMatrix4(doorObj.matrixWorld);
      g.worldToLocal(_b);
      act.update(A, _b);
    }
  };
  apply();
  return { group: g, state, apply, bomb, missile: inboard.userData.missile, side };
}

export function buildWeaponsBays(materials, skin) {
  const group = new THREE.Group();
  group.name = 'weaponsBays';
  const port = buildBay(materials, skin, 1);
  const star = buildBay(materials, skin, -1);
  group.add(port.group, star.group);
  return {
    group,
    bays: [port, star],
    /** Stores still carried, for the game's release logic. */
    stores: {
      missiles: [port.missile, star.missile],
      bombs: [port.bomb, star.bomb],
    },
    set(open) { for (const b of [port, star]) { b.state.open = open; b.apply(); } },
    update() { port.apply(); star.apply(); },
  };
}
