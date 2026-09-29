/**
 * Keyboard + mouse source (ported from Lightning Sortie). Produces the same normalized frame as the pads.
 *  W S / Up Down: pitch (S / Down pulls)   A D / Left Right: roll   Q E: rudder   Shift / Ctrl: throttle up / down
 *  V: view   N: HUD on / off   T: throttle hold   R: recentre the camera   G: gear   L: flaps   Z: airbrake (hold)
 *  Esc: menu   Enter: confirm   C: back   - / =: exposure   Mouse drag: look around the jet
 *
 * The digital axes are shaped into analog ones: a held key ramps toward full
 * deflection (fast at first, then easing into the stop) and releases quickly,
 * so a tap gives a small, precise input and a hold gives full authority
 * without the instant snap of a raw ±1 step.
 */
export class Keyboard {
  constructor(canvas) {
    this.keys = new Set();
    this.pressed = new Set();     // edge-triggered this frame
    this.mouse = { dx: 0, dy: 0, captured: false, wheel: 0 };
    this.throttle = 0;
    this.enabled = true;
    this.axes = { pitch: 0, roll: 0, yaw: 0 };
    const isTyping = (e) => e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT');
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    // mouse drag on the canvas orbits the chase camera (deltas; the camera eases back when the button is released)
    this.drag = null;
    canvas.addEventListener('pointerdown', (e) => { this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; this.mouse.captured = true; try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic */ } });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      this.mouse.dx += e.clientX - this.drag.x; this.mouse.dy += e.clientY - this.drag.y;
      this.drag.x = e.clientX; this.drag.y = e.clientY;
    });
    const end = (e) => { if (this.drag && e.pointerId === this.drag.id) { this.drag = null; this.mouse.captured = false; } };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('wheel', (e) => { this.mouse.wheel += Math.sign(e.deltaY); }, { passive: true });
  }
  down(code) { return this.keys.has(code); }
  axis(neg, pos) { return (this.down(pos) ? 1 : 0) - (this.down(neg) ? 1 : 0); }

  /**
   * Analog shaping of a digital axis. `attack` seconds to reach full travel from
   * centre; the release is ~3x faster; reversing direction passes through zero
   * quickly rather than sweeping through the whole range.
   */
  _shape(name, target, dt, attack) {
    const a = this.axes;
    let v = a[name];
    if (target === 0) {
      const rel = dt / (attack * 0.3);
      v = Math.abs(v) <= rel ? 0 : v - Math.sign(v) * rel;
    } else {
      if (Math.sign(v) !== Math.sign(target) && v !== 0) v = 0; // reversal: snap through centre
      // ease in: quick first third, then progressively slower toward the stop
      const remaining = 1 - Math.abs(v);
      const rate = (0.55 + 0.45 * remaining) / attack;
      v = Math.sign(target) * Math.min(1, Math.abs(v) + rate * dt);
    }
    a[name] = v;
    return v;
  }

  /** Fill `out` (a frame object) with keyboard state; returns whether any key is active. */
  read(out, dt) {
    const k = this;
    const pitchT = Math.max(-1, Math.min(1, k.axis('KeyW', 'KeyS') + k.axis('ArrowUp', 'ArrowDown')));   // S / down = pull
    const rollT = Math.max(-1, Math.min(1, k.axis('KeyA', 'KeyD') + k.axis('ArrowLeft', 'ArrowRight')));
    const yawT = k.axis('KeyQ', 'KeyE');
    out.pitch = this._shape('pitch', pitchT, dt, 0.9);
    out.roll = this._shape('roll', rollT, dt, 0.55);
    // Q / E: nose-wheel steering on the ground only (the rudder is automatic in flight);
    // steering wants the raw command (a taxi turn should not lag)
    out.groundYaw = yawT;
    out.steer = Math.max(-1, Math.min(1, rollT + yawT));
    const thrRate = (k.down('ShiftLeft') || k.down('ShiftRight') ? 1 : 0) - (k.down('ControlLeft') || k.down('ControlRight') ? 1 : 0);
    if (thrRate !== 0) { this.throttle = Math.max(0, Math.min(1, this.throttle + thrRate * dt * 0.5)); out.throttle = this.throttle; out.throttleTouched = true; }
    out.brake = k.down('KeyX') ? 1 : 0;
    out.airbrake = k.down('KeyZ') ? 1 : 0;
    out.fire = k.down('Space');
    out.camYaw = 0; out.camPitch = 0;
    // drag look deltas (rad): yaw + = orbit left, pitch + = orbit up
    out.lookYaw = -this.mouse.dx * 0.006; out.lookPitch = this.mouse.dy * 0.005;
    out.dragging = this.mouse.captured;
    this.mouse.dx = 0; this.mouse.dy = 0;
    out.zoom = this.mouse.wheel; this.mouse.wheel = 0;
    const p = this.pressed;
    out.gear ||= p.has('KeyG'); out.bays ||= p.has('KeyB'); out.view ||= p.has('KeyV');
    // Tab cycles the highlighted beacon forward, Shift+Tab backward
    const shift = k.down('ShiftLeft') || k.down('ShiftRight');
    out.targetNext ||= p.has('Tab') && !shift; out.targetPrev ||= p.has('Tab') && shift;
    out.weapon1 ||= p.has('Digit1'); out.weapon2 ||= p.has('Digit2'); out.weapon3 ||= p.has('Digit3');
    out.photo ||= p.has('KeyF'); out.pause ||= p.has('Escape'); out.flaps ||= p.has('KeyL'); out.throttleHold ||= p.has('KeyT');
    out.recentre ||= p.has('KeyR'); out.engineStart ||= p.has('KeyI'); out.cancel ||= p.has('KeyC');
    out.hudDetail ||= p.has('KeyN'); out.mfdPage ||= p.has('KeyM'); out.fireDown ||= p.has('Space'); out.confirm ||= p.has('Enter');
    out.trimUp ||= p.has('BracketRight'); out.trimDown ||= p.has('BracketLeft');
    out.exposureUp ||= p.has('Equal'); out.exposureDown ||= p.has('Minus');
    out.weaponNext ||= p.has('Period'); out.weaponPrev ||= p.has('Comma');
    out.help ||= p.has('KeyH');
    // menu navigation (arrows also fly, so these only matter while a menu is open): edges, held states for the
    // menu layer's repeat, Tab / Shift+Tab step the focus
    out.navUp ||= p.has('ArrowUp'); out.navDown ||= p.has('ArrowDown'); out.navLeft ||= p.has('ArrowLeft'); out.navRight ||= p.has('ArrowRight');
    out.navUpHeld ||= k.down('ArrowUp'); out.navDownHeld ||= k.down('ArrowDown'); out.navLeftHeld ||= k.down('ArrowLeft'); out.navRightHeld ||= k.down('ArrowRight');
    out.focusNext ||= p.has('Tab') && !shift; out.focusPrev ||= p.has('Tab') && shift;
    p.clear();
    return this.keys.size > 0;
  }

  /** Drop held keys (e.g. when a menu opens) so nothing sticks. */
  clear() { this.keys.clear(); this.pressed.clear(); this.mouse.dx = this.mouse.dy = 0; this.axes.pitch = this.axes.roll = 0; }
}
