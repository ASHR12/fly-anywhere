import { Keyboard } from './Keyboard.js';
import { GamepadSource } from './GamepadSource.js';
import { DualSense } from './DualSense.js';
import { glyphSetFor } from './Glyphs.js';

/** A blank input frame: analog axes + one-shot actions. */
export function blankFrame() {
  return {
    // yaw: stick rudder (only with settings.rightStick = 'rudder'); groundYaw: Q/E, L1/R1 nose-wheel steering, ignored in the air
    // camYaw/camPitch: right-stick free look (+ = right / up); lookYaw/lookPitch: mouse head-look deltas; gyro*: pad orientation
    pitch: 0, roll: 0, yaw: 0, groundYaw: 0, steer: 0, throttle: null, throttleTouched: false, brake: 0, airbrake: 0, fire: false, camYaw: 0, camPitch: 0,
    lookYaw: 0, lookPitch: 0, gyroYaw: null, gyroPitch: null, zoom: 0, rightStick: 'freelook',
    gear: false, bays: false, view: false, cancel: false, cancelLock: false, weaponNext: false, weaponPrev: false, weapon1: false, weapon2: false, weapon3: false,
    trimUp: false, trimDown: false, targetNext: false, targetPrev: false, pause: false, photo: false, throttleHold: false, mfdPage: false, hudDetail: false,
    recentre: false, engineStart: false, fireDown: false, confirm: false, flaps: false, help: false,
    exposureUp: false, exposureDown: false, navUp: false, navDown: false, navLeft: false, navRight: false,
    // menu layer (MenuNav): directions *held* (D-pad, left stick or arrow keys; edges and repeats are derived there),
    // L1 / R1 tab switching, Tab / Shift+Tab focus stepping
    navUpHeld: false, navDownHeld: false, navLeftHeld: false, navRightHeld: false, tabPrev: false, tabNext: false, focusPrev: false, focusNext: false,
    battery: null, charging: false, transport: null, source: 'keyboard', dragging: false,
  };
}
const BLANK = blankFrame(), FRAME_KEYS = Object.keys(BLANK), BOOL_KEYS = FRAME_KEYS.filter((k) => typeof BLANK[k] === 'boolean');
/** Reset a frame object to the blank values in place (the keyboard's working frame is reused every poll). */
function resetFrame(f) { for (let i = 0; i < FRAME_KEYS.length; i++) { const k = FRAME_KEYS[i]; f[k] = BLANK[k]; } return f; }

/**
 * Merges keyboard/mouse, Gamepad API and DualSense WebHID into one frame per
 * tick (ported from Lightning Sortie). The pad (DualSense first, generic gamepad second) owns the analog
 * axes when connected; keyboard actions are always merged in.
 * `settings` (sensitivity, invertPitch, deadzone, expo, stickLayout, rightStick) is owned by the caller:
 *  - sensitivity scales the commanded rates, expo shapes the stick curve (0 linear, higher = gentler near centre),
 *  - rightStick: 'freelook' (default) = the non-flight stick looks around (chase orbit / cockpit head-look),
 *    'rudder' = it is the rudder (turn assist) + chase camera tilt as before.
 */
export class Input {
  constructor(canvas) {
    this.keyboard = new Keyboard(canvas);
    this.gamepad = new GamepadSource();
    this.dualsense = new DualSense();
    this.settings = { sensitivity: 1.0, invertPitch: false, deadzone: 0.06, expo: 0.3, stickLayout: 'left', rightStick: 'freelook' };
    this.frame = blankFrame();
    this._pulses = [];
    this._cont = { low: 0, high: 0 };
    this.padName = null;
    this.padKind = null;          // 'dualsense' | 'gamepad' | null — which path supplies the axes
    this.lastDevice = 'keyboard'; // 'keyboard' | 'pad' — last device the player actually used
    this.glyphSet = 'playstation'; // 'playstation' | 'xbox' | 'generic' — the names the cards and hints use for the connected pad (Glyphs.js); the last pad's set stays when it drops
    this.hidTransport = null;     // transport of a granted DualSense (from WebHID), when known
    this.onStatusChange = null;   // called when the connection picture may have changed
    const bump = () => { this.refreshTransport().catch(() => {}).finally(() => this.onStatusChange && this.onStatusChange()); };
    window.addEventListener('gamepadconnected', bump);
    window.addEventListener('gamepaddisconnected', bump);
    if (navigator.hid) { navigator.hid.addEventListener('connect', bump); navigator.hid.addEventListener('disconnect', bump); }
    this.dualsense.onStatus = bump;
  }

  /** Try to reattach an already-authorised DualSense without a click (page load). */
  async autoConnect() {
    const ok = await this.dualsense.autoConnect();
    await this.refreshTransport();
    this.onStatusChange && this.onStatusChange();
    return ok;
  }

  async refreshTransport() {
    const devs = await this.dualsense.grantedDevices();
    this.hidTransport = devs.length ? this.dualsense.constructor.transportOf(devs[0]) : null;
    this.dualsense.granted = devs.length > 0;
  }

  /**
   * Connection picture for the status chip:
   *  { state: 'none' | 'gamepad' | 'hid', name, transport, haptics, battery, charging, hidAvailable, granted }
   */
  status() {
    const ds = this.dualsense, gp = this.gamepad;
    if (ds.connected) {
      const s = ds.snapshot;
      const lvl = s.battery ? s.battery.level : null;
      return { state: 'hid', name: 'DualSense', transport: s.transport, path: 'WebHID', haptics: true, hidAvailable: ds.available, granted: true,
        battery: lvl == null ? null : lvl > 1 ? lvl / 100 : lvl, charging: /charg/i.test(String(s.battery && s.battery.status)) && !/discharg|not/i.test(String(s.battery && s.battery.status)) };
    }
    if (gp.connected) {
      const name = gp.isDualSense ? 'DualSense' : gp.pad.id.replace(/\(.*\)/, '').replace(/vendor.*$/i, '').trim().slice(0, 24) || 'Gamepad';
      return { state: 'gamepad', name, transport: gp.isDualSense ? this.hidTransport : null, path: 'Gamepad API', haptics: false, hidAvailable: ds.available && gp.isDualSense, granted: ds.granted, battery: null, charging: false };
    }
    return { state: 'none', name: null, transport: null, path: null, haptics: false, hidAvailable: ds.available, granted: ds.granted, battery: null, charging: false };
  }

  describePad() {
    const s = this.status();
    if (s.state === 'none') return null;
    return [s.name, s.transport, s.path].filter(Boolean).join(' · ');
  }

  poll(dt) {
    const f = blankFrame();
    let source = 'keyboard';
    const layout = this.settings.stickLayout, rightStick = this.settings.rightStick === 'rudder' ? 'rudder' : 'freelook';
    if (this.dualsense.read(f, layout, rightStick)) source = 'dualsense';
    else if (this.gamepad.read(f, layout, rightStick)) source = 'gamepad';
    // did the pad actually do something this frame? (drives the "last used device" for hints)
    if (source !== 'keyboard') {
      let active = Math.abs(f.pitch) + Math.abs(f.roll) + Math.abs(f.yaw) + Math.abs(f.camYaw) + Math.abs(f.camPitch) + Math.abs(f.groundYaw) > 0.2 || f.throttleTouched || f.brake > 0 || f.fire;
      if (!active) for (const key of Object.keys(f)) { if (f[key] === true && key !== 'charging') { active = true; break; } }
      if (active) this.lastDevice = 'pad';
    }
    // keyboard: analog only when the pad is idle on that axis; actions always merge (its frame is one reused object —
    // reset field by field — and the boolean keys are listed once: no per-frame allocation here)
    const k = this._kbFrame || (this._kbFrame = blankFrame());
    resetFrame(k);
    if (this.keyboard.read(k, dt)) this.lastDevice = 'keyboard';
    for (let i = 0; i < BOOL_KEYS.length; i++) { const key = BOOL_KEYS[i]; if (k[key] === true) f[key] = true; }
    if (source === 'keyboard' || Math.abs(f.pitch) + Math.abs(f.roll) < 0.02) { f.pitch = f.pitch || k.pitch; f.roll = f.roll || k.roll; }
    f.groundYaw = Math.max(-1, Math.min(1, f.groundYaw + k.groundYaw));
    f.steer = Math.max(-1, Math.min(1, f.steer + k.steer));
    if (k.throttleTouched) { f.throttle = k.throttle; f.throttleTouched = true; }
    else if (source !== 'keyboard' && f.throttleTouched) { this.keyboard.throttle = f.throttle; }
    else if (!f.throttleTouched) f.throttle = null;
    f.brake = Math.max(f.brake, k.brake); f.airbrake = Math.max(f.airbrake, k.airbrake);
    f.fire = f.fire || k.fire;
    f.lookYaw = k.lookYaw; f.lookPitch = k.lookPitch; f.zoom = k.zoom; f.dragging = k.dragging;
    f.cancelLock = f.cancel;
    // response curve + inversion (pad sticks get the expo; the keyboard ramp is already shaped)
    const gain = this.settings.sensitivity, ex = this.settings.expo;
    const curve = source === 'keyboard' ? (v) => v * gain : (v) => (v * (1 - ex) + v * v * v * ex) * gain;
    f.pitch = Math.max(-1, Math.min(1, curve(f.pitch) * (this.settings.invertPitch ? -1 : 1)));
    f.roll = Math.max(-1, Math.min(1, curve(f.roll)));
    f.yaw = Math.max(-1, Math.min(1, f.yaw * gain));
    f.rightStick = rightStick;
    f.source = source;
    this.frame = f;
    this.padKind = this.dualsense.connected ? 'dualsense' : this.gamepad.connected ? 'gamepad' : null;
    this.padName = this.describePad();
    // the glyph set follows the pad that is present (a DualSense over WebHID is always PlayStation)
    if (this.padKind === 'dualsense') this.glyphSet = 'playstation';
    else if (this.padKind === 'gamepad') { const g = this.gamepad.pad; this.glyphSet = glyphSetFor(g.id, g.mapping); }
    // rumble envelope: continuous level + decaying one-shot pulses
    const now = performance.now();
    this._pulses = this._pulses.filter((p) => p.until > now);
    let low = this._cont.low, high = this._cont.high;
    for (const p of this._pulses) { const k2 = Math.min(1, (p.until - now) / p.ms); low = Math.max(low, p.low * k2); high = Math.max(high, p.high * k2); }
    this._send(low, high);
    return f;
  }

  /* ---- outputs, routed to whichever pad is active ---- */
  /** Continuous rumble level for this frame (engine, buffet, gun). */
  rumble(low, high) { this._cont.low = Math.min(1, Math.max(0, low)); this._cont.high = Math.min(1, Math.max(0, high)); }
  /** One-shot pulse that decays over ms and is mixed with the continuous level. */
  pulse(low, high, ms) { this._pulses.push({ low, high, ms, until: performance.now() + ms }); }
  _send(low, high) {
    if (this.dualsense.connected) this.dualsense.setRumble(low, high);
    else if (this.gamepad.connected) this.gamepad.rumble(low, high);
  }
  /** L2's feel: 'detent' is the afterburner step — an aircraft without one (`throttleDetent = false`) gets a plain lever instead. */
  setThrottleFeel(mode) { this.dualsense.setThrottleFeel(mode === 'detent' && this.throttleDetent === false ? 'off' : mode); }
  setBrakeFeel(mode) { this.dualsense.setBrakeFeel(mode); }
  setLightbar(r, g, b) { this.dualsense.setLightbar(r, g, b); }
  resetOutputs() { this._cont.low = this._cont.high = 0; this._pulses.length = 0; this.dualsense.resetOutputs(); this.gamepad.rumble(0, 0); }
  dispose() { this.resetOutputs(); this.dualsense.dispose(); }
}
