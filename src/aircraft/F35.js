import * as THREE from 'three';
import { SPEC, sz } from './spec.js';
import { Materials } from './Materials.js';
import { buildFuselage, fuselageKeysAt, KEY } from './Fuselage.js';
import { buildWings, buildStabilators, buildFins } from './LiftingSurfaces.js';
import { buildCockpit } from './Cockpit.js';
import { buildIntakes, buildExhaust } from './Propulsion.js';
import { buildUndercarriage } from './Undercarriage.js';
import { buildWeaponsBays } from './WeaponsBays.js';
import { buildDetails } from './Details.js';
import { damp } from '../utils/animation.js';
import { setHingeAngle } from '../utils/geometry.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const D2R = THREE.MathUtils.degToRad;

export const IDLE_RPM = 0.62;

/**
 * The complete aircraft: geometry, materials, mechanical state and the engine
 * model. Animation sequences (in the app layer) only write to `state` and
 * `engine`; applyState() pushes everything into the scene graph.
 */
export class F35 {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'F-35A';
    this.materials = new Materials();
    this.parts = {};
    this.state = {
      gear: 1,        // 1 = down & locked
      gearDoors: 1,   // 1 = open
      bays: 0,        // 1 = open
      canopy: 0,      // 1 = open
      flaps: 0,       // degrees, trailing edge down
      leFlaps: 0,     // degrees, nose down
      aileron: 0,     // degrees, + = roll left (port TE up)
      elevator: 0,    // degrees, + = nose up (stabilator TE up)
      rudder: 0,      // degrees, + = yaw right
      airbrake: 0,    // 0..1
      lift: 0,        // display-stand hover offset (0..1 of SPEC.displayLift)
    };
    this.engine = {
      state: 'off',   // off | starting | running | shutdown
      rpm: 0,
      targetRPM: 0,
      throttle: 0,    // commanded 0 (idle) .. 1 (max afterburner)
      glow: 0,
      ignited: false,
      power: 0,       // electrical power (cockpit)
    };
    this.platformTop = 0;
    this.bounds = [];
  }

  /** Builds the aircraft in stages; `progress(label, fraction)` drives the loader. */
  async build(progress = () => {}) {
    const P = this.parts;
    const M = this.materials;
    progress('Lofting airframe surfaces', 0.05); await nextFrame();
    P.fuselage = buildFuselage(M);
    this.group.add(P.fuselage.group);
    progress('Baking radar-absorbent coating maps', 0.22); await nextFrame();
    P.wings = buildWings(M);
    this.group.add(P.wings.group);
    progress('Assembling empennage', 0.34); await nextFrame();
    P.fins = buildFins(M);
    P.stabs = buildStabilators(M, P.fins.maps);
    this.group.add(P.fins.group, P.stabs.group);
    progress('Fitting cockpit and canopy', 0.44); await nextFrame();
    P.cockpit = buildCockpit(M);
    this.group.add(P.cockpit.group);
    progress('Installing propulsion system', 0.56); await nextFrame();
    P.intakes = buildIntakes(M, P.fuselage.loft);
    P.exhaust = buildExhaust(M);
    this.group.add(P.intakes.group, P.exhaust.group);
    progress('Rigging landing gear', 0.68); await nextFrame();
    P.gear = buildUndercarriage(M, P.fuselage.skin);
    this.group.add(P.gear.group);
    progress('Loading internal weapons bays', 0.78); await nextFrame();
    P.bays = buildWeaponsBays(M, P.fuselage.skin);
    this.group.add(P.bays.group);
    progress('Applying sensors and surface details', 0.86); await nextFrame();
    P.details = buildDetails(M, P.fuselage, P.wings);
    this.group.add(P.details.group);
    this.computeBounds();
    this.applyState();
    progress('Airframe complete', 0.92);
    return this;
  }

  /** Approximate collision volume for the camera (spheres in aircraft space). */
  computeBounds() {
    const b = [];
    for (const s of [0.6, 2.0, 3.4, 4.8, 6.2, 7.6, 9.0, 10.4, 11.8, 13.2, 14.5]) {
      const e = this.parts.fuselage.loft.extentsAt(sz(s));
      const cy = (e.top + e.bottom) / 2;
      const r = Math.max(e.halfWidth, (e.top - e.bottom) / 2) * 1.05 + 0.25;
      b.push({ c: new THREE.Vector3(0, cy, sz(s)), r });
    }
    const pf = this.parts.wings.planform;
    for (const x of [1.8, 2.6, 3.4, 4.2, 5.0]) {
      const zc = (pf.zLE(x) + pf.zTE(x)) / 2;
      const r = pf.chord(x) * 0.5 + 0.25;
      for (const side of [1, -1]) b.push({ c: new THREE.Vector3(side * x, pf.yMid(x), zc), r });
    }
    for (const side of [1, -1]) {
      b.push({ c: new THREE.Vector3(side * 1.75, 1.6, sz(13.0)), r: 1.1 });
      b.push({ c: new THREE.Vector3(side * 2.5, -0.05, sz(14.1)), r: 1.0 });
    }
    b.push({ c: new THREE.Vector3(0, 1.45, sz(4.2)), r: 0.95 });
    this.bounds = b;
  }

  /* -------------------------------------------------------------- state */

  applyState() {
    const S = this.state, P = this.parts;
    // Game build: the flight model owns group.position / quaternion.
    P.gear.set(S.gear, S.gearDoors);
    P.bays.set(S.bays);
    P.cockpit.setCanopy(S.canopy);

    const ab = S.airbrake;
    const flapIn = D2R(S.flaps) - D2R(12) * ab;
    const flapOut = D2R(S.flaps) - D2R(12) * ab;
    const ail = D2R(S.aileron);
    const le = D2R(S.leFlaps) + D2R(6) * ab;
    const elev = D2R(S.elevator) - D2R(5) * ab;
    const rud = D2R(S.rudder);
    const toe = D2R(24) * ab;
    const [flapP, flapS] = P.wings.hinges.flap;
    const [ailP, ailS] = P.wings.hinges.aileron;
    const [leP, leS] = P.wings.hinges.leFlap;
    const [stabP, stabS] = P.stabs.hinges;
    const [rudP, rudS] = P.fins.hinges;
    // trailing edge down = negative rotation about the (+x dominant) hinge axis
    setHingeAngle(flapP, -flapIn);
    setHingeAngle(flapS, -flapIn);
    setHingeAngle(ailP, -flapOut + ail);
    setHingeAngle(ailS, -flapOut - ail);
    setHingeAngle(leP, le);
    setHingeAngle(leS, le);
    setHingeAngle(stabP, elev + ail * 0.35);
    setHingeAngle(stabS, elev - ail * 0.35);
    // rudders: + rotation moves the trailing edge to starboard on both fins
    setHingeAngle(rudP, rud - toe);
    setHingeAngle(rudS, rud + toe);
  }

  /* -------------------------------------------------------------- engine */

  updateEngine(dt) {
    const E = this.engine;
    if (E.state === 'running') E.targetRPM = THREE.MathUtils.lerp(IDLE_RPM, 1.0, E.throttle);
    else if (E.state === 'off') E.targetRPM = 0;
    // spool dynamics: quicker acceleration than deceleration; slow free spool-down at low rpm
    const accelerating = E.targetRPM > E.rpm;
    let rate = accelerating ? 0.85 : 0.45;
    if (!accelerating && E.rpm < 0.25) rate = 0.25;
    if (E.state === 'starting') rate = accelerating ? 0.6 : 0.4;
    E.rpm = damp(E.rpm, E.targetRPM, rate, dt);
    if (Math.abs(E.rpm - E.targetRPM) < 0.0005) E.rpm = E.targetRPM;
    // combustion glow follows ignition and rpm
    const glowTarget = E.ignited && E.rpm > 0.2 ? THREE.MathUtils.smoothstep(E.rpm, 0.2, IDLE_RPM) : 0;
    E.glow = damp(E.glow, glowTarget, E.ignited ? 1.1 : 0.7, dt);
    if (E.glow < 0.002 && glowTarget === 0) E.glow = 0;
  }

  /* -------------------------------------------------------------- frame */

  update(dt, time) {
    this.updateEngine(dt);
    const E = this.engine, P = this.parts;
    P.exhaust.update(dt, time, { rpm: E.rpm, throttle: E.state === 'running' || E.state === 'shutdown' ? E.throttle : 0, glow: E.glow });
    P.intakes.setRPM(E.rpm, dt);
    this.materials.setCockpitPower(E.power);
    P.cockpit.setPower(E.power);
    P.cockpit.update();
    P.bays.update();
  }

  /**
   * Wheel contact points in aircraft space with the gear down and the oleos
   * uncompressed (measured from the built geometry), plus the wheel radius.
   */
  wheelContacts() {
    this.parts.gear.set(1, 1);
    this.group.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.group.matrixWorld).invert();
    return this.parts.gear.units.map((u) => {
      const p = new THREE.Vector3();
      u.wheel.getWorldPosition(p).applyMatrix4(inv);
      p.y -= u.wheelRadius;
      return { name: u.name, local: p, unit: u };
    });
  }

  /** World-space nozzle exit position and exhaust direction (for post effects). */
  getNozzle(outPos, outDir) {
    outPos.copy(this.parts.exhaust.nozzleExitLocal).applyMatrix4(this.group.matrixWorld);
    outDir.set(0, 0, -1).transformDirection(this.group.matrixWorld);
    return { position: outPos, direction: outDir };
  }

  /** Key reference points (world space) for camera targets. */
  refPoint(name) {
    const p = new THREE.Vector3();
    const k = (s, key) => fuselageKeysAt(s)[KEY[key]];
    switch (name) {
      case 'center': p.set(0, 0.2, sz(SPEC.cg.s)); break;
      case 'cockpit': p.set(0, 1.35, sz(4.2)); break;
      case 'nose': p.set(0, 0.35, sz(0.8)); break;
      case 'nozzle': p.copy(this.parts.exhaust.nozzleExitLocal); break;
      case 'bays': p.set(0, k(9, 'B').y - 0.3, sz(9.0)); break;
      case 'gear': p.set(0.9, SPEC.groundY + 0.7, sz(9.3)); break;
      case 'noseGear': p.set(0, SPEC.groundY + 0.6, sz(4.4)); break;
      case 'wing': p.set(3.4, 0.25, sz(9.3)); break;
      case 'intake': p.set(1.6, 0.0, sz(5.3)); break;
      case 'tail': p.set(0, 0.6, sz(13.5)); break;
      default: p.set(0, 0.2, sz(SPEC.cg.s));
    }
    return this.group.localToWorld(p);
  }
}
