import * as THREE from 'three';

export const KT = 0.514444;
// the full range, the throttle decides: 50 kt at idle (sightseeing), 560 kt at the 85 % afterburner detent, 700 kt
// in full burner (the F-35's), never below 40 kt (no stall). Up to the detent the speed rises with (t / 0.85)^1.6, so
// the low end has fine control: 100 kt at 20 %, 146 kt at 30 %, 270 kt at 50 %
const IDLE_KT = 50, DETENT_KT = 560, BURNER_KT = 700, CURVE = 1.6;
export const SPEED_MIN = 40 * KT, SPEED_MAX = BURNER_KT * KT;
/** The speed (kt) a throttle setting settles at (before drag from the gear and flaps). */
export function throttleSpeedKt(t) {
  return t <= 0.85 ? IDLE_KT + (DETENT_KT - IDLE_KT) * Math.pow(t / 0.85, CURVE) : DETENT_KT + (BURNER_KT - DETENT_KT) * (t - 0.85) / 0.15;
}
/** The throttle setting that holds `kt` in level flight. */
export function throttleFor(kt) {
  if (kt <= IDLE_KT) return 0;
  if (kt <= DETENT_KT) return 0.85 * Math.pow((kt - IDLE_KT) / (DETENT_KT - IDLE_KT), 1 / CURVE);
  return Math.min(1, 0.85 + 0.15 * (kt - DETENT_KT) / (BURNER_KT - DETENT_KT));
}
// speed changes lag as a jet's do: the speed chases the throttle's at 30 % of the gap a second (22 % slowing down),
// but never faster than the thrust allows (0.5 g at idle power rising to 1.4 g in full burner: 50 to 560 kt in about
// 25 s) or the drag slows it (1.1 g at 560 kt, 0.4 g when slow; the airbrake adds 1.6 g)
const ACCEL_MIN = 5, ACCEL_MAX = 14, DRAG_SLOW = 4, DRAG_FAST = 11, AIRBRAKE = 16;
// the stick's pitch authority grows from 62 % at the slowest to full from here up
const AUTH_FULL = 70 * KT;
// turn and pitch: slow, g tan(bank) / V would spin the jet round (120 deg/s at 50 kt and 80 deg), so the turn is capped
// at 32 deg/s (a pull tightens it to 43); fast, the 9 g limit caps it (14 deg/s at 700 kt) and full stick asks 80 % of
// it, so the stick stays proportional. The pitch rate rises from the gentle 0.62 rad/s of slow flight to Lightning
// Sortie's 0.95 by 200 kt and is capped by the same 9 g
const TURN_MAX = (32 * Math.PI) / 180, TURN_PULL = 1.35, PITCH_SLOW = 0.62, PITCH_FAST = 0.95;
const clamp = THREE.MathUtils.clamp, smooth = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp;
const D2R = Math.PI / 180, G = 9.81;
// Lightning Sortie's arcade limits: full stick holds 80 deg of bank, the ailerons roll at up to 300 deg/s, the stick
// commands up to 60 deg/s of turn, and a pull tightens it up to 9 g
const MAX_BANK = 80 * D2R, TAN_MAX_BANK = Math.tan(MAX_BANK), MAX_ROLL = 300 * D2R, ARC_TURN = 60 * D2R, G_LIMIT = 9;
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _p = new THREE.Vector3();
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion(), _qw = new THREE.Quaternion();

/**
 * Arcade flight model. The model frame is the F-35's: +Z nose, +Y up, +X port.
 * - Roll input commands a bank angle, as in Lightning Sortie's arcade flight: bank = atan(stick^1.5 * tan 80 deg), so
 *   full stick holds 80 deg and the aircraft turns; it never rolls through 360. Released, the wings level themselves.
 * - The stick commands the turn about the world vertical: the larger of g tan(bank) / V and 60 deg/s * |stick|
 *   (a U-turn in about 3.5 s); pulling while banked tightens the turn up to 9 g instead of raising the nose.
 * - Pitch input commands a pitch rate about the wing axis (loops allowed); no sideslip, no stall, no AoA.
 * - Speed chases a throttle-scheduled target (50 kt idle .. 560 kt at the detent .. 700 kt full burner) with a
 *   thrust / drag lag, and trades with the climb angle (more so when fast).
 */
export class Flight {
  constructor() {
    this.pos = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.speed = 50 * KT;
    this.throttle = 0.62;
    this.rollHold = 0;
    this.cmd = { pitch: 0, roll: 0, yaw: 0 };
    this.bank = 0; this.pitch = 0; this.heading = 0; this.g = 1;
    this.velocity = new THREE.Vector3();
  }

  /** Level flight at a position, a heading (rad, clockwise from north) and a speed (kt). */
  reset(pos, heading, speedKt = 50, throttle = 0.05) {
    this.pos.copy(pos);
    this.quat.setFromAxisAngle(Y, Math.PI - heading);
    this.speed = speedKt * KT; this.throttle = throttle; this.rollHold = 0;
    this.cmd.pitch = this.cmd.roll = this.cmd.yaw = 0;
    this._attitude();
  }

  forward(out) { return out.copy(Z).applyQuaternion(this.quat); }
  up(out) { return out.copy(Y).applyQuaternion(this.quat); }

  _attitude() {
    this.forward(_f); this.up(_u); _p.copy(X).applyQuaternion(this.quat);
    this.bank = Math.atan2(_p.y, _u.y);
    this.pitch = Math.asin(clamp(_f.y, -1, 1));
    this.heading = (Math.atan2(_f.x, -_f.z) + Math.PI * 2) % (Math.PI * 2);
    this.velocity.copy(_f).multiplyScalar(this.speed);
  }

  /** @param input { pitch +up, roll +right, yaw +right (all -1..1), throttle 0..1 } */
  step(dt, input) {
    this.throttle = clamp(input.throttle, 0, 1);
    this.forward(_f); this.up(_u);
    const vertical = Math.abs(_f.y) > 0.93;
    const r = clamp(input.roll, -1, 1);
    const v = this.speed;
    let rollRate;
    // straight up or down the bank has no meaning: a plain roll rate there
    if (vertical) rollRate = Math.abs(r) > 0.05 ? r * 3.3 : 0;
    else {
      const bankT = Math.sign(r) * Math.atan(Math.pow(Math.abs(r), 1.5) * TAN_MAX_BANK);
      const held = smooth(Math.abs(r), 0.02, 0.12);
      // auto-level lets go while the pilot pulls hard or the nose is steep, so a roll-then-pull turn keeps its bank
      const levelGain = (1 - smooth(Math.abs(input.pitch), 0.4, 0.8)) * (1 - smooth(Math.abs(this.pitch), 45 * D2R, 70 * D2R));
      const kBank = lerp(5.0 * levelGain, 6.0, held);
      const lim = lerp(0.7 * MAX_ROLL, MAX_ROLL, held);
      let err = bankT - this.bank;
      if (err > Math.PI) err -= Math.PI * 2; else if (err < -Math.PI) err += Math.PI * 2;
      rollRate = clamp(kBank * err, -lim, lim);
    }
    const authority = clamp(0.62 + (v - SPEED_MIN) / (AUTH_FULL - SPEED_MIN) * 0.38, 0.62, 1.0);
    const gCap = (G_LIMIT * G) / v;
    const pitchMax = Math.min(lerp(PITCH_SLOW, PITCH_FAST, smooth(v, 60 * KT, 200 * KT)), ((G_LIMIT - 1) * G) / v);
    const pStick = input.pitch * pitchMax * authority;
    const yawRate = input.yaw * 0.3;
    // the turn about the vertical: the physics of the bank or the arcade command from the stick, whichever is larger;
    // the arcade term follows the stick once the aircraft is banked the same way (a reversal rolls through level first)
    const upright = vertical ? 0 : smooth(_u.y, -0.15, 0.1);
    const phi = clamp(this.bank, -85 * D2R, 85 * D2R), aPhi = Math.abs(phi);
    const s = upright * smooth(aPhi, 20 * D2R, 60 * D2R);
    const pull = Math.max(pStick, 0), push = Math.min(pStick, 0);
    const phys = G * Math.tan(aPhi) / v;
    const agree = Math.sign(r) === Math.sign(phi) ? 1 : 0;
    const arcTurn = Math.abs(r) * Math.min(ARC_TURN, 0.8 * gCap) * agree * smooth(aPhi, 5 * D2R, 20 * D2R);
    const base = Math.min(TURN_MAX, gCap, Math.max(phys, arcTurn));
    const extra = Math.min(pull * s, Math.max(0, Math.min(TURN_MAX * TURN_PULL, gCap) - base));
    const turn = upright * Math.sign(phi) * (base + extra) * Math.cos(this.pitch);
    const pitchRate = pull * (1 - s) + push;

    _qa.setFromAxisAngle(Z, rollRate * dt);
    _qb.setFromAxisAngle(X, -pitchRate * dt);
    _qc.setFromAxisAngle(Y, -yawRate * dt);
    _qw.setFromAxisAngle(Y, -turn * dt);
    this.quat.multiply(_qa).multiply(_qb).multiply(_qc).premultiply(_qw).normalize();
    this.cmd.pitch = input.pitch; this.cmd.roll = clamp(rollRate / 3.3, -1, 1); this.cmd.yaw = input.yaw;

    // speed: throttle schedule, drag toward it, gravity along the path
    const t = this.throttle;
    const target = Math.max(IDLE_KT, throttleSpeedKt(t) - (input.dragKt || 0)) * KT;
    this.forward(_f);
    const thrust = lerp(ACCEL_MIN, ACCEL_MAX, t), drag = lerp(DRAG_SLOW, DRAG_FAST, Math.min(1.3, (v / (DETENT_KT * KT)) ** 2));
    const chase = clamp((target - v) * (target > v ? 0.3 : 0.22), -drag, thrust);
    // the climb / dive trade: gentle when slow (a climb at 60 kt shouldn't stop the jet), full when fast
    const trade = lerp(0.35, 0.9, smooth(v, 100 * KT, 250 * KT));
    const accel = chase - G * _f.y * trade - (input.airbrake || 0) * AIRBRAKE;
    this.speed = clamp(v + accel * dt, SPEED_MIN, SPEED_MAX);
    this.pos.addScaledVector(_f, this.speed * dt);
    this.g = Math.min(G_LIMIT, Math.hypot(1, (this.speed * turn) / G) + (this.speed * Math.max(pitchRate, 0)) / G);
    this._attitude();
  }
}
