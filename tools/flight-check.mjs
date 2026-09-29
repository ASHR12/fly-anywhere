/**
 * The flight model on its own (no browser, no Google): throttle -> speed, the lag to the new speed, and the turn,
 * pitch and g at full stick, at 60, 300 and 700 kt. node tools/flight-check.mjs
 */
import * as THREE from 'three';
import { Flight, KT, SPEED_MAX, SPEED_MIN, throttleFor, throttleSpeedKt } from '../src/game/Flight.js';

const DT = 1 / 120, R2D = 180 / Math.PI;
const fly = (f, input, secs, each) => { for (let i = 0, n = Math.round(secs / DT); i < n; i++) { f.step(DT, input); if (each) each(f, (i + 1) * DT); } };
const level = (kt) => { const f = new Flight(); f.reset(new THREE.Vector3(0, 3000, 0), 0, kt, throttleFor(kt)); return f; };
const input = (o = {}) => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0, airbrake: 0, dragKt: 0, ...o });

console.log(`range ${Math.round(SPEED_MIN / KT)}-${Math.round(SPEED_MAX / KT)} kt`);
console.log('throttle -> kt:', [0, 0.1, 0.2, 0.3, 0.5, 0.7, 0.85, 0.9, 1].map((t) => `${Math.round(t * 100)}% ${Math.round(throttleSpeedKt(t))}`).join(' · '));

for (const kt of [60, 300, 700]) {
  const t = throttleFor(kt);
  // holds its speed level, hands off
  let f = level(kt); fly(f, input({ throttle: t }), 10);
  const held = f.speed / KT, climb = f.pos.y - 3000;
  // full stick right (bank and turn), then full stick right + full pull, after 3 s
  f = level(kt); let h0 = f.heading; fly(f, input({ throttle: t, roll: 1 }), 3); const bank = f.bank * R2D;
  let h1 = f.heading; fly(f, input({ throttle: t, roll: 1 }), 1); const turn = (((f.heading - h1) * R2D + 540) % 360) - 180, g1 = f.g;
  fly(f, input({ throttle: t, roll: 1, pitch: 1 }), 1); h1 = f.heading; fly(f, input({ throttle: t, roll: 1, pitch: 1 }), 1);
  const pullTurn = (((f.heading - h1) * R2D + 540) % 360) - 180, g2 = f.g;
  // wings level, full pull: the pitch rate
  f = level(kt); const p0 = f.pitch; fly(f, input({ throttle: t, pitch: 1 }), 0.5); const pitchRate = ((f.pitch - p0) * R2D) / 0.5;
  console.log(`${kt} kt: throttle ${(t * 100).toFixed(1)} % holds ${held.toFixed(1)} kt (${climb.toFixed(1)} m in 10 s) · full stick: bank ${bank.toFixed(0)} deg, turn ${turn.toFixed(1)} deg/s at ${g1.toFixed(1)} g · + full pull: ${pullTurn.toFixed(1)} deg/s at ${g2.toFixed(1)} g · pull wings level: ${pitchRate.toFixed(1)} deg/s nose up`);
}

// the lag: from the 50 kt start to the detent and to full burner; back to idle, with and without the airbrake
const lag = (from, t, target, airbrake = 0) => {
  const f = level(from); let at = null;
  fly(f, input({ throttle: t, airbrake }), 120, (ff, s) => { if (at === null && Math.abs(ff.speed / KT - target) <= Math.abs(target - from) * 0.05) at = s; });
  return at === null ? '> 120 s' : `${at.toFixed(1)} s`;
};
console.log(`lag: 50 -> 560 kt (detent) ${lag(50, 0.85, 560)} · 50 -> 700 kt (burner) ${lag(50, 1, 700)} · 50 -> 146 kt (30 %) ${lag(50, 0.3, 146)} · 560 -> 50 kt at idle ${lag(560, 0, 50)} · with the airbrake ${lag(560, 0, 50, 1)} (95 % of the change)`);
const f = level(50); const pts = [];
fly(f, input({ throttle: 1 }), 30, (ff, s) => { if (Math.abs(s - Math.round(s)) < DT / 2 && Math.round(s) % 5 === 0) pts.push(`${Math.round(s)} s ${Math.round(ff.speed / KT)} kt`); });
console.log(`full burner from 50 kt: ${pts.join(' · ')}`);
