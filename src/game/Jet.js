import * as THREE from 'three';
import { F35, IDLE_RPM } from '../aircraft/F35.js';

const clamp = THREE.MathUtils.clamp;

/**
 * The procedural F-35 from the author's game Lightning Sortie, flown clean by default: gear and doors up, bays and
 * canopy shut, engine running, the daylight skin. Each frame the flight model's commands are mirrored onto the control
 * surfaces (as the game's F35Airframe.mirror does), the engine follows the throttle (the burner lights above ~85 %),
 * the gear / flaps / airbrake actuate like the game's (doors first, then the legs) and the nav lights blink.
 */
export class Jet {
  constructor() {
    this.f35 = new F35();
    this.group = this.f35.group;
    this.time = 0;
    this.surf = { elevator: 0, aileron: 0, rudder: 0 };
    this.sys = { gearCmd: 0, gearPos: 0, doorPos: 0, flapsCmd: 0, flapsPos: 0, airbrake: 0 };
    this.events = [];
  }

  async build(progress) {
    const f = this.f35;
    await f.build(progress);
    const S = f.state;
    S.gear = 0; S.gearDoors = 0; S.bays = 0; S.canopy = 0; S.flaps = 0; S.leFlaps = 0; S.airbrake = 0; S.lift = 0;
    const E = f.engine;
    E.state = 'running'; E.rpm = IDLE_RPM; E.targetRPM = IDLE_RPM; E.ignited = true; E.power = 1; E.glow = 1; E.throttle = 0.6;
    f.materials.setDaylight(1);
    if (f.parts.exhaust.setDaylight) f.parts.exhaust.setDaylight(1);
    this.group.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.fog = false;
    });
    f.applyState();
    this.ready = true;
    return this;
  }

  setPixelRatio(pr) { this.f35.parts.exhaust.setPixelRatio(pr); }
  /** The pilot's eye in world space (for the cockpit view). */
  eyeWorld(out) { return out.copy(this.f35.parts.cockpit.eyeLocal).applyMatrix4(this.group.matrixWorld); }
  setCockpitView(on) { const cp = this.f35.parts.cockpit; cp.glass.visible = !on; this.f35.parts.details.group.visible = !on; }

  toggleGear() { const S = this.sys; S.gearCmd = S.gearCmd ? 0 : 1; this.events.push(S.gearCmd ? 'GEAR DOWN' : 'GEAR UP'); }
  toggleFlaps() { const S = this.sys; S.flapsCmd = S.flapsCmd > 0 ? 0 : 25; this.events.push(S.flapsCmd ? 'FLAPS 25' : 'FLAPS UP'); }
  /** Clean configuration now (respawn). */
  clean() { const S = this.sys; S.gearCmd = S.gearPos = S.doorPos = 0; S.flapsCmd = S.flapsPos = 0; S.airbrake = 0; }

  /** @param cmd { pitch, roll, yaw } -1..1   @param throttle 0..1   @param airbrake 0..1 */
  update(dt, cmd, throttle, airbrake = 0) {
    this.time += dt;
    const f = this.f35, S = f.state, E = f.engine, M = f.materials, Y = this.sys;
    // gear: doors open first, then the legs travel (retract: legs, then doors), as in the game's Player
    if (Y.gearPos !== Y.gearCmd || Y.doorPos !== Y.gearCmd) {
      if (Y.gearCmd === 0) { if (Y.gearPos > 0) Y.gearPos = Math.max(0, Y.gearPos - dt / 3.2); else Y.doorPos = Math.max(0, Y.doorPos - dt / 1.2); }
      else { if (Y.doorPos < 1) Y.doorPos = Math.min(1, Y.doorPos + dt / 1.2); else Y.gearPos = Math.min(1, Y.gearPos + dt / 3.2); }
    }
    Y.flapsPos += (Y.flapsCmd - Y.flapsPos) * (1 - Math.exp(-dt * 1.6));
    Y.airbrake += (airbrake - Y.airbrake) * (1 - Math.exp(-dt * 4));
    const k = 1 - Math.exp(-dt * 12);
    this.surf.elevator += (clamp(cmd.pitch * 20, -25, 25) - this.surf.elevator) * k;
    this.surf.aileron += (clamp(-cmd.roll * 20, -25, 25) - this.surf.aileron) * k;
    this.surf.rudder += (clamp(cmd.yaw * 25, -30, 30) - this.surf.rudder) * k;
    S.elevator = this.surf.elevator; S.aileron = this.surf.aileron; S.rudder = this.surf.rudder;
    S.leFlaps = clamp(3 + cmd.pitch * 6 + Y.flapsPos * 0.4, 0, 30);
    S.flaps = Y.flapsPos; S.airbrake = Y.airbrake; S.gear = Y.gearPos; S.gearDoors = Y.doorPos;
    E.throttle = throttle;
    f.applyState();
    f.update(dt, this.time);
    const strobe = (this.time % 1.4) < 0.08 || ((this.time + 0.18) % 1.4) < 0.06;
    const beacon = 0.5 + 0.5 * Math.sin(this.time * 4.2);
    if (M.navWhite) M.navWhite.emissiveIntensity = strobe ? 14 : 1.8;
    if (M.navRed) M.navRed.emissiveIntensity = 2.2 + beacon * 6;
    if (M.navGreen) M.navGreen.emissiveIntensity = 2.5;
    if (M.formationLight) M.formationLight.emissiveIntensity = 0.45;
    if (M.syncLights) M.syncLights();
  }
  /** Extra drag from the configuration (kt taken off the throttle's target speed). */
  get dragKt() { return this.sys.gearPos * 70 + (this.sys.flapsPos / 25) * 35; }
  get afterburner() { return clamp((this.f35.engine.throttle - 0.82) / 0.18, 0, 1) * this.f35.engine.glow; }
}
