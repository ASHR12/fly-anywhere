import * as THREE from 'three';
import { SPEC, sz } from './spec.js';
import { fuselageKeysAt, KEY } from './Fuselage.js';
import { loftRings, monotoneCubic, setShadow, chamferBox, cylinderBetween } from '../utils/geometry.js';

const C = SPEC.cockpit;

/** Canopy top-line (y) along the station axis. */
const canopyTop = monotoneCubic(
  [2.72, 3.10, 3.72, 4.35, 5.00, 5.40, 5.72],
  [1.035, 1.42, 1.79, 1.92, 1.80, 1.58, 1.27],
);

function sill(s) {
  const k = fuselageKeysAt(s)[KEY.S];
  return { x: k.x, y: k.y };
}

/** Canopy arch ring at station s: from port sill over the top to starboard sill (open profile). */
function archRing(s, n = 21, inset = 0) {
  const S = sill(s);
  const top = canopyTop(s);
  const hw = Math.max(0.02, S.x - inset);
  const hh = Math.max(0.005, top - S.y - inset);
  const pts = [];
  const e = 2 / 2.35; // superellipse exponent for a bulbous, wide-shouldered canopy
  for (let i = 0; i < n; i++) {
    const th = (i / (n - 1)) * Math.PI;
    const c = Math.cos(th), sn = Math.sin(th);
    const x = hw * Math.sign(c) * Math.pow(Math.abs(c), e);
    const y = S.y + hh * Math.pow(Math.abs(sn), e);
    pts.push(new THREE.Vector3(x, y, sz(s)));
  }
  return pts;
}

export function buildCockpit(materials) {
  const group = new THREE.Group();
  group.name = 'cockpit';

  /* ---------------------------------------------------------------- canopy */
  const canopyPivot = new THREE.Group();
  canopyPivot.name = 'canopyPivot';
  const frontSill = sill(C.s0);
  canopyPivot.position.set(0, frontSill.y, sz(C.s0));
  const canopy = new THREE.Group();
  canopy.name = 'canopy';
  canopy.position.set(0, -frontSill.y, -sz(C.s0)); // build in aircraft coords, pivot at the front sill
  canopyPivot.add(canopy);

  const stations = [];
  for (let s = C.s0; s <= C.s1 + 1e-6; s += 0.075) stations.push(Math.min(s, C.s1));
  if (stations[stations.length - 1] < C.s1) stations.push(C.s1);
  const rings = stations.map((s) => archRing(s, 25));
  const glassGeo = loftRings(rings, { closed: false, flip: false, v: stations.map((s) => (s - C.s0) / (C.s1 - C.s0)) });
  // ensure outward normals: test against the aircraft centreline
  {
    const n = glassGeo.attributes.normal;
    let up = 0;
    for (let i = 0; i < n.count; i++) up += n.getY(i);
    if (up < 0) { const idx = glassGeo.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } glassGeo.index.needsUpdate = true; glassGeo.computeVertexNormals(); }
  }
  const glass = new THREE.Mesh(glassGeo, materials.canopy);
  glass.name = 'canopyGlass';
  glass.castShadow = false;
  glass.receiveShadow = false;
  glass.renderOrder = 10;
  canopy.add(glass);

  // frames: sill rails, forward bow, mid bow (F-35 canopy has a structural bow), aft frame
  const frameMat = materials.canopyFrame;
  const bow = (s, width, thick) => {
    const outer = archRing(s, 25, -thick * 0.5);
    const inner = archRing(s, 25, thick * 0.5);
    const r0 = outer.map((p) => new THREE.Vector3(p.x, p.y, p.z + width / 2));
    const r1 = inner.map((p) => new THREE.Vector3(p.x, p.y, p.z + width / 2));
    const r2 = inner.map((p) => new THREE.Vector3(p.x, p.y, p.z - width / 2));
    const r3 = outer.map((p) => new THREE.Vector3(p.x, p.y, p.z - width / 2));
    // closed loop around the section: outer front -> inner front -> inner back -> outer back
    const ringsB = [r0, r1, r2, r3, r0.map((p) => p.clone())];
    const g = loftRings(ringsB, { closed: false, flip: true });
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, frameMat);
    setShadow(m, true, false);
    return m;
  };
  canopy.add(bow(C.bowS, 0.11, 0.05));
  canopy.add(bow(C.s1 - 0.05, 0.10, 0.06));
  canopy.add(bow(C.s0 + 0.045, 0.09, 0.04));
  // sill rails along both sides
  {
    const railPts = (side) => stations.map((s) => { const S = sill(s); return new THREE.Vector3(side * (S.x + 0.005), S.y + 0.005, sz(s)); });
    for (const side of [1, -1]) {
      const pts = railPts(side);
      const ringsR = [];
      for (const p of pts) {
        ringsR.push([
          new THREE.Vector3(p.x - side * 0.04, p.y + 0.03, p.z), new THREE.Vector3(p.x + side * 0.035, p.y + 0.03, p.z),
          new THREE.Vector3(p.x + side * 0.035, p.y - 0.02, p.z), new THREE.Vector3(p.x - side * 0.04, p.y - 0.02, p.z),
        ]);
      }
      const g = loftRings(ringsR, { closed: true });
      const m = new THREE.Mesh(g, frameMat);
      setShadow(m, true, false);
      canopy.add(m);
    }
  }
  // canopy locking hooks
  for (const s of [3.3, 4.2, 5.1]) {
    for (const side of [1, -1]) {
      const S = sill(s);
      const hook = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.08), materials.steelDull);
      hook.position.set(side * (S.x - 0.03), S.y - 0.05, sz(s));
      canopy.add(hook);
    }
  }
  group.add(canopyPivot);

  /* -------------------------------------------------------------- interior */
  const interior = new THREE.Group();
  interior.name = 'cockpitInterior';
  const floorY = C.floorY;

  // forward bulkhead / instrument panel with glareshield
  {
    const panel = new THREE.Mesh(chamferBox(0.86, 0.46, 0.05, 0.01), materials.cockpitPanel);
    panel.position.set(0, floorY + 0.38, sz(3.05));
    panel.rotation.x = -0.35;
    setShadow(panel, true, true);
    interior.add(panel);
    const hood = new THREE.Mesh(chamferBox(0.92, 0.04, 0.34, 0.01), materials.cockpitDark);
    hood.position.set(0, floorY + 0.55, sz(2.98));
    hood.rotation.x = 0.12;
    setShadow(hood, true, true);
    interior.add(hood);
    // panoramic cockpit display (20 x 8 in) with cover glass
    const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.21), materials.display);
    disp.position.set(0, floorY + 0.40, sz(3.05) + 0.03);
    disp.rotation.x = -0.35;
    interior.add(disp);
    const dg = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.23), materials.displayGlass);
    dg.position.copy(disp.position).add(new THREE.Vector3(0, 0.0, 0.004));
    dg.rotation.x = -0.35;
    interior.add(dg);
    // standby instruments / small switch panels under the PCD
    for (let i = 0; i < 6; i++) {
      const sw = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.02), i % 2 ? materials.switchMetal : materials.cockpitDark);
      sw.position.set(-0.30 + i * 0.12, floorY + 0.22, sz(3.05) + 0.06);
      sw.rotation.x = -0.35;
      interior.add(sw);
    }
    // rudder pedals
    for (const side of [1, -1]) {
      const ped = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.16, 0.03), materials.steelDull);
      ped.position.set(side * 0.16, floorY + 0.12, sz(3.25));
      ped.rotation.x = -0.5;
      interior.add(ped);
    }
  }

  // side consoles + controls
  for (const side of [1, -1]) {
    const consoleMesh = new THREE.Mesh(chamferBox(0.19, 0.06, 1.85, 0.01), materials.cockpitPanel);
    consoleMesh.position.set(side * 0.37, floorY + 0.24, sz(4.35));
    setShadow(consoleMesh, true, true);
    interior.add(consoleMesh);
    // switch rows
    for (let i = 0; i < 9; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.015, 0.09), i % 3 === 0 ? materials.switchMetal : materials.cockpitDark);
      b.position.set(side * 0.37, floorY + 0.28, sz(3.55 + i * 0.19));
      interior.add(b);
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.004, 0.06), materials.cockpitLight);
      l.position.set(side * 0.30, floorY + 0.275, sz(3.6 + i * 0.19));
      interior.add(l);
    }
  }
  // throttle (left / port) and side-stick (right / starboard)
  {
    const thr = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.05, 0.22), materials.cockpitDark);
    base.position.set(0.37, floorY + 0.30, sz(3.95));
    const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.16, 8), materials.steelDull);
    lever.position.set(0.37, floorY + 0.40, sz(3.92));
    lever.rotation.x = 0.35;
    const grip = new THREE.Mesh(chamferBox(0.06, 0.05, 0.11, 0.012), materials.blackMatte);
    grip.position.set(0.37, floorY + 0.48, sz(3.90));
    thr.add(base, lever, grip);
    interior.add(thr);

    const stickBase = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.05, 12), materials.cockpitDark);
    stickBase.position.set(-0.37, floorY + 0.30, sz(3.95));
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.14, 8), materials.steelDull);
    stick.position.set(-0.37, floorY + 0.39, sz(3.95));
    stick.rotation.x = 0.15;
    const sgrip = new THREE.Mesh(chamferBox(0.045, 0.13, 0.05, 0.012), materials.blackMatte);
    sgrip.position.set(-0.37, floorY + 0.50, sz(3.93));
    sgrip.rotation.x = 0.15;
    interior.add(stickBase, stick, sgrip);
  }

  // Ejection seat (US16E style)
  {
    const seat = new THREE.Group();
    seat.name = 'ejectionSeat';
    const pan = new THREE.Mesh(chamferBox(0.52, 0.09, 0.48, 0.012), materials.seatFrame);
    pan.position.set(0, floorY + 0.20, sz(4.45));
    const cushion = new THREE.Mesh(chamferBox(0.44, 0.07, 0.42, 0.02), materials.seatCushion);
    cushion.position.set(0, floorY + 0.28, sz(4.45));
    const backFrame = new THREE.Mesh(chamferBox(0.54, 0.86, 0.12, 0.012), materials.seatFrame);
    backFrame.position.set(0, floorY + 0.64, sz(4.78));
    backFrame.rotation.x = -0.30;
    const backCushion = new THREE.Mesh(chamferBox(0.42, 0.66, 0.06, 0.02), materials.seatCushion);
    backCushion.position.set(0, floorY + 0.60, sz(4.71));
    backCushion.rotation.x = -0.30;
    const headbox = new THREE.Mesh(chamferBox(0.38, 0.30, 0.24, 0.012), materials.seatFrame);
    headbox.position.set(0, floorY + 1.16, sz(4.92));
    headbox.rotation.x = -0.30;
    const headrest = new THREE.Mesh(chamferBox(0.26, 0.18, 0.06, 0.02), materials.seatCushion);
    headrest.position.set(0, floorY + 1.08, sz(4.76));
    headrest.rotation.x = -0.30;
    seat.add(pan, cushion, backFrame, backCushion, headbox, headrest);
    // side supports / armrests
    for (const side of [1, -1]) {
      const arm = new THREE.Mesh(chamferBox(0.06, 0.14, 0.42, 0.01), materials.seatFrame);
      arm.position.set(side * 0.28, floorY + 0.36, sz(4.5));
      seat.add(arm);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.05, 0.06), materials.steelDull);
      rail.position.set(side * 0.22, floorY + 0.60, sz(4.95));
      rail.rotation.x = -0.30;
      seat.add(rail);
    }
    // harness straps
    for (const side of [1, -1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.62, 0.012), materials.harness);
      strap.position.set(side * 0.11, floorY + 0.66, sz(4.68));
      strap.rotation.x = -0.30;
      strap.rotation.z = side * 0.08;
      seat.add(strap);
      const lap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.012, 0.30), materials.harness);
      lap.position.set(side * 0.17, floorY + 0.33, sz(4.45));
      lap.rotation.y = side * 0.4;
      seat.add(lap);
    }
    // ejection handle (yellow/black)
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.012, 8, 16), materials.bombBand);
    handle.position.set(0, floorY + 0.34, sz(4.23));
    handle.rotation.x = Math.PI / 2;
    seat.add(handle);
    setShadow(seat, true, true);
    interior.add(seat);
  }

  // aft bulkhead avionics / canopy actuator anchor
  {
    const box = new THREE.Mesh(chamferBox(0.70, 0.36, 0.18, 0.01), materials.cockpitDark);
    box.position.set(0, floorY + 0.22, sz(5.5));
    setShadow(box, true, true);
    interior.add(box);
  }

  // cockpit lighting: warm-white flood (driven by electrical power)
  const cockpitLight = new THREE.PointLight(0x9fc3ff, 0, 2.4, 2);
  cockpitLight.position.set(0, floorY + 0.9, sz(3.9));
  interior.add(cockpitLight);

  group.add(interior);

  /* -------------------------------------------------- canopy actuator ram */
  const anchor = new THREE.Vector3(0.28, floorY + 0.36, sz(5.55));
  const attachLocal = new THREE.Vector3(0.28, canopyTop(5.55) - 0.02, sz(5.55)); // on the aft frame in aircraft coords
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 12), materials.steelDull);
  const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 10), materials.steelPolished);
  barrel.castShadow = piston.castShadow = true;
  group.add(barrel, piston);
  const _b = new THREE.Vector3(), _tmp = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
  const updateActuator = () => {
    canopyPivot.updateMatrixWorld();
    // attachment point in cockpit-group space
    _b.copy(attachLocal).applyMatrix4(canopy.matrixWorld);
    group.worldToLocal(_b);
    const dir = _tmp.subVectors(_b, anchor);
    const len = dir.length();
    dir.normalize();
    _q.setFromUnitVectors(_up, dir);
    const barrelLen = Math.min(0.62, len * 0.6);
    barrel.quaternion.copy(_q);
    barrel.scale.set(1, barrelLen, 1);
    barrel.position.copy(anchor).addScaledVector(dir, barrelLen / 2);
    piston.quaternion.copy(_q);
    piston.scale.set(1, len - barrelLen * 0.85, 1);
    piston.position.copy(anchor).addScaledVector(dir, barrelLen * 0.85 + (len - barrelLen * 0.85) / 2);
  };

  return {
    group,
    interior,
    canopyPivot,
    glass,
    cockpitLight,
    /** Pilot eye point (aircraft space): above the seat cushion, behind the glareshield. */
    eyeLocal: new THREE.Vector3(0, floorY + 1.02, sz(4.35)),
    /** open 0..1 → rotates the forward-hinged canopy up to ~40 degrees */
    setCanopy(open) {
      canopyPivot.rotation.x = THREE.MathUtils.degToRad(40) * open;
      updateActuator();
    },
    setPower(p) { cockpitLight.intensity = p * 6; },
    update: updateActuator,
  };
}

export { canopyTop };
