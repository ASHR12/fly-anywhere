import { PS5Controller, TriggerEffect, getDualSenseSupport } from 'ps5-controller-webhid';

/** Hold time for the △ long press (HUD detail). */
export const HOLD_MS = 600;

/**
 * DualSense over WebHID (Chrome/Edge, secure context). Wraps ps5-controller-webhid:
 * `connect()` must run from a click, `read()` is called synchronously from the
 * game loop; outputs (rumble, adaptive triggers, lightbar when reachable) are
 * de-duplicated so the HID report rate stays sane.
 *
 * Mapping
 *  left stick      pitch / roll (+ nose-wheel steering on the ground)
 *  right stick     free look: chase-camera orbit / cockpit head-look, springs back (Settings `rightStick`
 *                  = 'rudder' makes it X rudder, Y chase-camera pitch instead); the rudder is automatic in flight
 *  L2              throttle (adaptive-trigger step at ~0.85 = afterburner detent)
 *  R2              wheel brakes on the ground / airbrake in flight (adaptive resistance)
 *  L1 / R1         tap: previous / next pylon or target · hold: nose-wheel steering on the ground · menus: tabs
 *  Cross           gear (also confirms in menus)   Square   flaps
 *  Triangle        cycle view (tap) · HUD detail (hold 0.6 s) · menus: secondary action (Retry / Reset)
 *  Circle          clear selection / dismiss card / back
 *  D-pad up        throttle hold                   D-pad down        recentre head-look / reset camera
 *  D-pad left/right exposure nudge (in menus the D-pad — or the left stick — navigates, held = repeat)
 *  Options         pause                           Create   photo mode
 *  Touchpad tap    cockpit display page            Mute     engine start
 *  No stick-click bindings.                        PS       (browser reserved)
 */
export class DualSense {
  constructor() {
    this.support = getDualSenseSupport();
    this.client = null;
    this.prev = {};
    this.lastError = null;
    this._rumble = { l: 0, r: 0 };
    this._trigger = { left: '', right: '' };
    this._light = '';
    this.touchStart = 0;
    this.onStatus = null;
    this.granted = false;          // a WebHID permission exists for a DualSense
    this.lightbarSupported = null; // unknown until the first attempt
  }
  get available() { return this.support.supported; }
  get connected() { return !!(this.client && this.client.current.connected); }
  get snapshot() { return this.client ? this.client.current : null; }

  /** Create the client early so a previously permitted controller reconnects without a click. */
  prepare() {
    if (this.client || !this.available) return;
    try {
      this.client = new PS5Controller({ pollRateHz: 120, stickDeadzone: 0.06 });
      this.client.onError((e) => { this.lastError = e; console.warn('[DualSense]', e.message); this.onStatus && this.onStatus(); });
      // snapshots arrive at the poll rate; only a connection change is a status event
      this.client.subscribe((s) => {
        if (s.connected !== this._wasConnected) { this._wasConnected = s.connected; this.onStatus && this.onStatus(); }
      }, false);
    } catch (e) { this.lastError = e; }
  }

  /** Previously authorised DualSense HID devices (no picker, no gesture needed). */
  async grantedDevices() {
    if (!this.available || !navigator.hid) return [];
    try {
      const all = await navigator.hid.getDevices();
      return all.filter((d) => d.vendorId === 0x054c && (d.productId === 0x0ce6 || d.productId === 0x0df2));
    } catch { return []; }
  }

  /**
   * Reconnect to an already-authorised controller without showing the picker.
   * ps5-controller-webhid only exposes `connect()` (the picker), but the
   * dualsense-ts WebHID provider underneath accepts an HIDDevice via `attach`.
   * Resolves true when a device was attached. Safe to call on page load.
   */
  async autoConnect() {
    this.prepare();
    if (!this.client) return false;
    const devs = await this.grantedDevices();
    this.granted = devs.length > 0;
    if (!devs.length) return false;
    const provider = this.client.controller && this.client.controller.hid && this.client.controller.hid.provider;
    if (!provider || typeof provider.attach !== 'function') return false;
    if (provider.connected) return true;
    try {
      provider.attach(devs[0]);
      // attach() opens asynchronously; wait briefly for the connection to report
      for (let i = 0; i < 40 && !this.connected; i++) await new Promise((r) => setTimeout(r, 50));
      if (this.connected) { this.client.resetOrientation(); this._trigger = { left: '', right: '' }; this._rumble = { l: 0, r: 0 }; this._light = ''; }
      return this.connected;
    } catch (e) { this.lastError = e; return false; }
  }

  /** Transport guess for a granted-but-unopened device (Bluetooth input reports are 616 bits). */
  static transportOf(device) {
    for (const c of device.collections || []) {
      const bits = (c.inputReports || []).reduce((m, r) => Math.max(m, (r.items || []).reduce((s, it) => s + (it.reportSize || 0) * (it.reportCount || 0), 0)), 0);
      if (bits === 616) return 'Bluetooth';
      if (bits === 504) return 'USB';
    }
    return null;
  }

  /** Must be called from a user gesture (button click): shows the WebHID picker. */
  async connect() {
    if (!this.available) throw new Error('WebHID is not available in this browser (use Chrome or Edge on localhost/https).');
    this.prepare();
    if (!this.client) throw new Error('The DualSense client could not be initialised.');
    if (await this.autoConnect()) return;
    await this.client.connect();
    for (let i = 0; i < 40 && !this.connected; i++) await new Promise((r) => setTimeout(r, 50));
    this.granted = true;
    this.client.resetOrientation();
    this._trigger = { left: '', right: '' }; this._rumble = { l: 0, r: 0 }; this._light = '';
  }

  /**
   * @param layout 'left' (default) or 'right' = flight on the right stick
   * @param rightStick 'freelook' (default) = the other stick looks around, 'rudder' = it is the rudder + camera tilt
   */
  read(out, layout = 'left', rightStick = 'freelook') {
    if (!this.client) return false;
    const s = this.client.read();
    if (!s.connected) return false;
    const st = s.sticks, tr = s.triggers, b = s.buttons;
    const fly = layout === 'right' ? st.right : st.left, aux = layout === 'right' ? st.left : st.right;
    out.roll = fly.x;
    out.pitch = -fly.y;                  // stick back (y<0) = pull => +pitch
    if (rightStick === 'rudder') { out.yaw = aux.x; out.camPitch = -aux.y; }
    else { out.camYaw = aux.x; out.camPitch = -aux.y; } // + = right / up
    // L1 / R1 held: nose-wheel steering on the ground (in the air the edges below cycle targets)
    out.groundYaw = (b.r1 ? 1 : 0) - (b.l1 ? 1 : 0);
    // the stick steers on the ground only past a 15 % deflection (a resting offset must not walk the take-off roll off the centreline)
    const rollSteer = Math.sign(fly.x) * Math.max(0, Math.abs(fly.x) - 0.15) / 0.85;
    out.steer = Math.max(-1, Math.min(1, rollSteer * 0.6 + out.yaw + out.groundYaw));
    out.throttle = tr.left; out.throttleTouched = tr.left > 0.02;
    // R2 is analog braking: wheel brakes with weight on wheels, airbrake in the air (the flight model applies each where it acts)
    const r2 = tr.right > 0.04 ? tr.right : 0;
    out.brake = r2; out.airbrake = r2;
    const edge = (k) => { const now = !!b[k]; const e = now && !this.prev[k]; this.prev[k] = now; return e; };
    // one edge per button per frame: ✕ is the gear in flight and the confirm in menus (reading it twice lost the second)
    const cross = edge('cross');
    out.gear ||= cross; out.confirm ||= cross; out.flaps ||= edge('square'); out.cancel ||= edge('circle');
    // △: a tap cycles the view on release, a 0.6 s hold cycles the HUD detail once (no stick clicks anywhere)
    const tri = !!b.triangle, now = performance.now();
    if (tri && !this.prev.triangle) { this._triAt = now; this._triLong = false; }
    if (tri && !this._triLong && now - this._triAt >= HOLD_MS) { this._triLong = true; out.hudDetail = true; }
    if (!tri && this.prev.triangle && !this._triLong) out.view = true;
    this.prev.triangle = tri;
    // the D-pad navigates menus; in flight the same edges are throttle hold / recentre / exposure
    out.navUp ||= edge('dpadUp'); out.navDown ||= edge('dpadDown'); out.navLeft ||= edge('dpadLeft'); out.navRight ||= edge('dpadRight');
    out.throttleHold ||= out.navUp; out.recentre ||= out.navDown; out.exposureDown ||= out.navLeft; out.exposureUp ||= out.navRight;
    // menus: the D-pad or the physical left stick held (whatever the stick layout; y > 0 = stick forward = up)
    const L = st.left;
    out.navUpHeld ||= !!b.dpadUp || L.y > 0.55; out.navDownHeld ||= !!b.dpadDown || L.y < -0.55;
    out.navLeftHeld ||= !!b.dpadLeft || L.x < -0.55; out.navRightHeld ||= !!b.dpadRight || L.x > 0.55;
    const l1 = edge('l1'), r1 = edge('r1');
    out.targetPrev ||= l1; out.targetNext ||= r1; out.tabPrev ||= l1; out.tabNext ||= r1;
    out.pause ||= edge('options'); out.photo ||= edge('create');
    out.engineStart ||= edge('mute');
    out.mfdPage ||= edge('touchpad');
    // touchpad tap (contact appears then disappears quickly)
    const touching = s.touchpad.primary.active;
    if (touching && !this.prev.touch) this.touchStart = performance.now();
    if (!touching && this.prev.touch && performance.now() - this.touchStart < 220) out.mfdPage = true;
    this.prev.touch = touching;
    // gyro head look: orientation in degrees (yaw, pitch) relative to session neutral
    // (yaw + = look left, pitch + = look down; controller tilted up looks up)
    const o = (s.motion && s.motion.orientation) || null;
    out.gyroYaw = o ? (o.y || 0) * (Math.PI / 180) : null;
    out.gyroPitch = o ? -(o.x || 0) * (Math.PI / 180) : null;
    if (out.recentre) this.recentre();
    const lvl = s.battery ? s.battery.level : null;
    out.battery = lvl == null ? null : lvl > 1 ? lvl / 100 : lvl;
    out.charging = !!(s.battery && s.battery.status && /charg/i.test(String(s.battery.status)) && !/discharg|not/i.test(String(s.battery.status)));
    out.transport = s.transport;
    return true;
  }

  /* ------------------------------------------------------------ outputs */
  setRumble(low, high) {
    if (!this.connected) return;
    const l = Math.min(1, Math.max(0, low)), r = Math.min(1, Math.max(0, high));
    if (Math.abs(l - this._rumble.l) < 0.02 && Math.abs(r - this._rumble.r) < 0.02) return;
    this._rumble.l = l; this._rumble.r = r;
    try { this.client.setRumble(l, r); } catch { /* transport hiccup */ }
  }
  pulse(low, high, ms) {
    if (!this.connected) return;
    try { this.client.pulseRumble(Math.min(1, low), Math.min(1, high), ms).catch?.(() => {}); } catch { /* ignore */ }
  }

  /** L2 = throttle with a firm step at the afterburner detent (~0.85 travel). */
  setThrottleFeel(mode) {
    this._applyTrigger('left', mode === 'detent'
      ? { effect: TriggerEffect.Feedback, position: 0.82, strength: 0.9 }
      : { effect: TriggerEffect.Off }, mode);
  }
  /** R2 = brakes: 'ground' = firm resistance (wheel brakes), 'air' = lighter resistance (airbrake), 'off'. */
  setBrakeFeel(mode) {
    let cfg;
    if (mode === 'ground') cfg = { effect: TriggerEffect.Feedback, position: 0.08, strength: 0.75 };
    else if (mode === 'air') cfg = { effect: TriggerEffect.Feedback, position: 0.08, strength: 0.4 };
    else cfg = { effect: TriggerEffect.Off };
    this._applyTrigger('right', cfg, mode);
  }
  _applyTrigger(side, cfg, key) {
    if (!this.connected || this._trigger[side] === key) return;
    this._trigger[side] = key;
    try { this.client.setTriggerFeedback(side, cfg); } catch (e) { console.warn('[DualSense] trigger', e.message); }
  }

  /**
   * Lightbar colour. ps5-controller-webhid does not expose the lightbar; the
   * underlying dualsense-ts controller is probed once and the call is skipped
   * silently when it is not reachable.
   */
  setLightbar(r, g, b) {
    if (!this.connected || this.lightbarSupported === false) return;
    const key = `${r | 0},${g | 0},${b | 0}`;
    if (key === this._light) return;
    this._light = key;
    const inner = this.client.controller;
    const lb = inner && inner.lightbar;
    if (lb && typeof lb.set === 'function') {
      try { lb.set({ r: r | 0, g: g | 0, b: b | 0 }); this.lightbarSupported = true; } catch { this.lightbarSupported = false; }
    } else this.lightbarSupported = false;
  }
  recentre() { if (this.client) this.client.resetOrientation(); }
  resetOutputs() { if (this.client) { try { this.client.resetOutputs(); } catch { /* ignore */ } this._rumble = { l: 0, r: 0 }; this._trigger = { left: '', right: '' }; } }
  dispose() { if (this.client) { try { this.client.dispose(); } catch { /* ignore */ } this.client = null; } }
}
