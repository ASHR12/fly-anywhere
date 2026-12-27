/**
 * Gamepad API fallback (any browser, any pad with the "standard" mapping).
 * Same layout as the DualSense: left stick pitch/roll, right stick free look
 * (or rudder / camera tilt per Settings), L2 throttle, R2 brakes (wheel on the ground / air in flight), Cross
 * gear, Square flaps, Triangle view (tap) / HUD detail (hold 0.6 s), Circle clear / dismiss / back, D-pad up
 * throttle hold, D-pad down recentre, D-pad left/right exposure (menus: the D-pad or the left stick navigate, held =
 * repeat; △ secondary action), L1/R1 tap previous / next target · hold nose-wheel steering on the ground (menus: tabs),
 * Options pause, Create photo, touchpad tap display page. No stick-click bindings.
 * Rumble via the Gamepad Haptics API when available.
 */
import { HOLD_MS } from './DualSense.js';

const B = { cross: 0, circle: 1, square: 2, triangle: 3, l1: 4, r1: 5, l2: 6, r2: 7, create: 8, options: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15, ps: 16, touchpad: 17 };

export class GamepadSource {
  constructor() {
    this.prev = new Array(20).fill(false);
    this.index = -1;
    this._lastRumble = 0;
    window.addEventListener('gamepadconnected', (e) => { if (this.index < 0) this.index = e.gamepad.index; });
    window.addEventListener('gamepaddisconnected', (e) => {
      if (this.index !== e.gamepad.index) return;
      this.index = -1;
      this.prev.fill(false); // a replacement pad can reuse the same slot
      this._triAt = 0; this._triLong = false;
    });
  }
  get pad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    if (this.index >= 0 && pads[this.index]) return pads[this.index];
    for (const p of pads) if (p && p.connected) { this.index = p.index; return p; }
    return null;
  }
  get connected() { return !!this.pad; }

  /** True when the connected pad identifies as a Sony DualSense (the DualShock 4 announces itself as a plain "Wireless Controller"; an "Xbox Wireless Controller" is neither). */
  get isDualSense() { const g = this.pad; return !!g && !/xbox|xinput|microsoft|045e/i.test(g.id) && /dualsense|054c|0ce6|0df2|^wireless controller/i.test(g.id); }

  /**
   * @param layout 'left' (default) or 'right' = flight on the right stick
   * @param rightStick 'freelook' (default) = the other stick looks around, 'rudder' = it is the rudder + camera tilt
   */
  read(out, layout = 'left', rightStick = 'freelook') {
    const g = this.pad;
    if (!g) return false;
    const dz = (v) => (Math.abs(v) < 0.08 ? 0 : Math.sign(v) * (Math.abs(v) - 0.08) / 0.92);
    const ax = g.axes;
    const fx = layout === 'right' ? 2 : 0, ax2 = layout === 'right' ? 0 : 2;
    out.roll = dz(ax[fx] || 0);
    out.pitch = dz(ax[fx + 1] || 0);     // stick down (+) = pull
    const auxX = dz(ax[ax2] || 0), auxY = -dz(ax[ax2 + 1] || 0); // + = right / up
    if (rightStick === 'rudder') { out.yaw = auxX; out.camPitch = auxY; }
    else { out.camYaw = auxX; out.camPitch = auxY; }
    const btn = (i) => !!(g.buttons[i] && g.buttons[i].pressed);
    // L1 / R1 held: nose-wheel steering on the ground (in the air the edges below cycle targets)
    out.groundYaw = (btn(B.r1) ? 1 : 0) - (btn(B.l1) ? 1 : 0);
    // the stick steers on the ground only past a 15 % deflection: a stick resting a little off centre must not walk the
    // take-off roll off the centreline (a 3 % steer drifts a roll 6° by 120 kt)
    const rollSteer = Math.sign(out.roll) * Math.max(0, Math.abs(out.roll) - 0.15) / 0.85;
    out.steer = Math.max(-1, Math.min(1, rollSteer * 0.6 + out.yaw + out.groundYaw));
    const val = (i) => (g.buttons[i] ? g.buttons[i].value : 0);
    out.throttle = val(B.l2); out.throttleTouched = out.throttle > 0.02;
    const r2 = val(B.r2) > 0.04 ? val(B.r2) : 0;
    out.brake = r2; out.airbrake = r2;
    const edge = (i) => { const now = btn(i); const e = now && !this.prev[i]; this.prev[i] = now; return e; };
    // one edge per button per frame: ✕ is the gear in flight and the confirm in menus (reading it twice lost the second)
    const cross = edge(B.cross);
    out.gear ||= cross; out.confirm ||= cross; out.flaps ||= edge(B.square); out.cancel ||= edge(B.circle);
    // △: tap = view on release, 0.6 s hold = HUD detail once
    const tri = btn(B.triangle), now = performance.now();
    if (tri && !this.prev[B.triangle]) { this._triAt = now; this._triLong = false; }
    if (tri && !this._triLong && now - this._triAt >= HOLD_MS) { this._triLong = true; out.hudDetail = true; }
    if (!tri && this.prev[B.triangle] && !this._triLong) out.view = true;
    this.prev[B.triangle] = tri;
    out.navUp ||= edge(B.up); out.navDown ||= edge(B.down); out.navLeft ||= edge(B.left); out.navRight ||= edge(B.right);
    out.throttleHold ||= out.navUp; out.recentre ||= out.navDown; out.exposureDown ||= out.navLeft; out.exposureUp ||= out.navRight;
    // menus: the D-pad or the physical left stick held (whatever the stick layout); the menu layer derives edges and repeats
    const lx = ax[0] || 0, ly = ax[1] || 0;
    out.navUpHeld ||= btn(B.up) || ly < -0.55; out.navDownHeld ||= btn(B.down) || ly > 0.55;
    out.navLeftHeld ||= btn(B.left) || lx < -0.55; out.navRightHeld ||= btn(B.right) || lx > 0.55;
    const l1 = edge(B.l1), r1 = edge(B.r1);
    out.targetPrev ||= l1; out.targetNext ||= r1; out.tabPrev ||= l1; out.tabNext ||= r1;
    out.pause ||= edge(B.options); out.photo ||= edge(B.create);
    out.mfdPage ||= edge(B.touchpad);
    return true;
  }

  /** Continuous level: re-issued as short effects (the API has no "hold"). */
  rumble(low, high) {
    const g = this.pad;
    const act = g && (g.vibrationActuator || (g.hapticActuators && g.hapticActuators[0]));
    if (!act || !act.playEffect) return;
    const now = performance.now();
    if (low < 0.02 && high < 0.02) { if (act.reset && this._lastRumble) { act.reset().catch?.(() => {}); this._lastRumble = 0; } return; }
    if (now - this._lastRumble < 60) return;
    this._lastRumble = now;
    act.playEffect('dual-rumble', { duration: 90, strongMagnitude: Math.min(1, low), weakMagnitude: Math.min(1, high) }).catch?.(() => {});
  }
}
