import * as THREE from 'three';
import { SPEED_MIN, SPEED_MAX } from './Flight.js';

const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
const _qLevel = new THREE.Quaternion(), _qt = new THREE.Quaternion(), _qr = new THREE.Quaternion(), _qo = new THREE.Quaternion();
const _off = new THREE.Vector3(), _look = new THREE.Vector3(), _up = new THREE.Vector3();
const FLIP = new THREE.Quaternion().setFromAxisAngle(Y, Math.PI);

export const VIEWS = ['chase', 'near', 'cockpit', 'top'];
const VIEW_NAME = { chase: 'CHASE', near: 'CLOSE CHASE', cockpit: 'COCKPIT', top: 'TOP-DOWN' };
export const viewName = (v) => VIEW_NAME[v] || v;

// top-down: `zoom` m over the jet (90 by default: the 15.7 m jet fills ~15 % of the screen height at 60 degrees),
// 40-600 m, eased; the jet sits a quarter of the half-height below the middle (a little more ahead in view)
const TOP_ZOOM = 90, TOP_ZOOM_MIN = 40, TOP_ZOOM_MAX = 600;
const TOP_FOV = 60, TOP_AHEAD = 0.25;
const TOP_TAN = Math.tan((TOP_FOV / 2) * Math.PI / 180);

/**
 * Chase camera: rides behind and above the jet in a frame that follows its heading and pitch fully and its bank by a
 * third, eased so a roll or a pull shows the jet moving in the frame; FOV opens with speed; free look orbits it
 * (right stick / mouse drag). `near` is a tighter chase; `cockpit` sits at the pilot's eye point; `top` looks straight
 * down from above the jet, heading up (the jet points up the screen), following the heading only (not bank or pitch).
 */
export class ChaseCamera {
  constructor(camera) {
    this.camera = camera;
    this.q = new THREE.Quaternion();
    this.fov = 60;
    this.snap = true;
    this.shake = 0;
    this.view = 'chase';
    this._view = null;
    this.zoom = TOP_ZOOM; this.topH = TOP_ZOOM; this.topHdg = 0;
  }
  reset() { this.snap = true; }

  /** The top-down height over the jet (m), clamped to its range; returns the value set. */
  setZoom(m) { this.zoom = THREE.MathUtils.clamp(Number.isFinite(m) ? m : TOP_ZOOM, TOP_ZOOM_MIN, TOP_ZOOM_MAX); return this.zoom; }

  update(dt, flight, look, groundAt, eye) {
    const cam = this.camera;
    const sk = THREE.MathUtils.clamp((flight.speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 0, 1);
    // a new view starts where it belongs, not eased in from the last one
    const entered = this.view !== this._view;
    if (entered) { this._view = this.view; this.snap = true; }
    if (this.view === 'top') { this._top(dt, flight, groundAt, entered); return; }
    if (this.view === 'cockpit' && eye) {
      cam.position.copy(eye);
      _qo.setFromAxisAngle(Y, look.lookYaw * 0.9).multiply(_qt.setFromAxisAngle(X, -look.lookPitch * 0.8));
      cam.quaternion.copy(flight.quat).multiply(_qo).multiply(FLIP);
      cam.up.copy(Y).applyQuaternion(flight.quat);
      this._fov(dt, 66 + sk * 8, entered);
      if (cam.near !== 0.3) { cam.near = 0.3; cam.updateProjectionMatrix(); }
      this.snap = true;
      return;
    }
    if (cam.near !== 1.0) { cam.near = 1.0; cam.updateProjectionMatrix(); }
    // the aircraft's attitude with most of the bank taken out
    _qLevel.copy(flight.quat).multiply(_qr.setFromAxisAngle(Z, -flight.bank * 0.68));
    if (this.snap) { this.q.copy(_qLevel); this.snap = false; }
    else this.q.slerp(_qLevel, 1 - Math.exp(-dt * 5.5));
    // orbit (yaw about the frame's up, then pitch about its wing axis)
    _qo.setFromAxisAngle(Y, look.lookYaw).multiply(_qt.setFromAxisAngle(X, look.lookPitch));
    _qt.copy(this.q).multiply(_qo);
    const near = this.view === 'near';
    const dist = near ? 14 + sk * 2 : 23 + sk * 4;
    _off.set(0, near ? 3.3 : 5.6, -dist).applyQuaternion(_qt);
    cam.position.copy(flight.pos).add(_off);
    // keep clear of the ground
    const g = groundAt(cam.position.x, cam.position.z);
    if (g !== null && cam.position.y < g + 4) cam.position.y = g + 4;
    _look.set(0, near ? 2.0 : 3.2, near ? 24 : 34).applyQuaternion(_qt).add(flight.pos);
    _up.copy(Y).applyQuaternion(_qt);
    cam.up.copy(_up);
    cam.lookAt(_look);
    this._shake(dt);
    // 58 degrees at the 50 kt start, 64 at 300 kt, 74 at the 700 kt top speed, a little more in burner
    this._fov(dt, 58 + sk * 16 + Math.max(0, flight.throttle - 0.85) * 12, entered);
  }

  /** Straight down over the jet, heading up; the height and heading eased, the position locked to the jet (steady). */
  _top(dt, flight, groundAt, entered) {
    const cam = this.camera;
    if (cam.near !== 1.0) { cam.near = 1.0; cam.updateProjectionMatrix(); }
    if (this.snap) { this.topH = this.zoom; this.topHdg = flight.heading; this.snap = false; }
    else {
      this.topH += (this.zoom - this.topH) * (1 - Math.exp(-dt * 6));
      this.topHdg += Math.atan2(Math.sin(flight.heading - this.topHdg), Math.cos(flight.heading - this.topHdg)) * (1 - Math.exp(-dt * 4));
    }
    const fx = Math.sin(this.topHdg), fz = -Math.cos(this.topHdg);
    const ahead = this.topH * TOP_TAN * TOP_AHEAD;
    cam.position.set(flight.pos.x + fx * ahead, flight.pos.y + this.topH, flight.pos.z + fz * ahead);
    const g = groundAt(cam.position.x, cam.position.z);
    if (g !== null && cam.position.y < g + 20) cam.position.y = g + 20;
    cam.up.set(fx, 0, fz);
    cam.lookAt(cam.position.x, cam.position.y - 100, cam.position.z);
    this._shake(dt);
    this._fov(dt, TOP_FOV, entered);
  }

  _shake(dt) {
    if (this.shake <= 0) return;
    const cam = this.camera;
    this.shake = Math.max(0, this.shake - dt);
    cam.position.x += (Math.random() - 0.5) * this.shake * 2;
    cam.position.y += (Math.random() - 0.5) * this.shake * 2;
  }

  _fov(dt, target, snap = false) {
    this.fov = snap ? target : this.fov + (target - this.fov) * (1 - Math.exp(-dt * 2));
    if (Math.abs(this.camera.fov - this.fov) > 0.01) { this.camera.fov = this.fov; this.camera.updateProjectionMatrix(); }
  }
}
