/**
 * Positional world one-shots, synthesised (no samples) and pooled (ported from Lightning Sortie's WorldSfx; only the
 * crash sounds are kept here).
 *
 * `play(name, { pos, gain, ground })` places a sound in the world relative to the listener (the camera): the level
 * falls with distance (`ref / (ref + d)`, fading out toward the recipe's `max`), a low-pass closes with distance like
 * air absorption, a StereoPanner follows the camera-relative bearing, and far events arrive late at the speed of
 * sound (0.35 s per km, capped at 2.5 s).
 *
 * Voices are pooled: each is a fixed chain `in -> lowpass -> panner -> bus` that one-shots plug their oscillators /
 * noise sources into, so a shot costs only its sources. When every voice is busy the oldest is stolen.
 */
const VOICES = 8;
const SOUND_DELAY = 0.35 / 1000;   // s per m
const MAX_DELAY = 2.5;
const STEAL_FADE = 0.008;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);

/**
 * Sound recipes: `ref` / `max` (m) shape the distance rolloff, `gap` (s) halves a repeat fired within it, and
 * `build(S, v, t0, o)` schedules the sources on voice `v` from time `t0`, returning the sound's length (s).
 * `o` = { gain, dist, ground, behind }.
 */
const RECIPES = {
  /** The airframe breaking up: a metallic crunch and scrape that runs into the boom. */
  crunch: {
    ref: 120, max: 4000, gap: 0.1,
    build(S, v, t0) {
      S.noise(v, t0, 0.28, { type: 'bandpass', f0: 1100, f1: 260, q: 1.8, g: 0.45, a: 0.004 });
      S.noise(v, t0 + 0.03, 0.2, { type: 'highpass', f0: 2500, f1: 1200, q: 1, g: 0.14, a: 0.01 });
      S.noise(v, t0 + 0.06, 0.55, { type: 'bandpass', f0: 3200, f1: 1400, q: 3, g: 0.06, a: 0.02 });
      return 0.62;
    },
  },
  explosionLarge: { ref: 350, max: 8000, gap: 0.05, build(S, v, t0, o) { return S.explosion(v, t0, o, { boom: 1.7, body: 1.4, boomG: 0.9, crackG: 0.55, f0: 62, f1: 19, size: 1.0, rumble: 3.0 }); } },
};
export const SFX_NAMES = Object.freeze(Object.keys(RECIPES));

export class WorldSfx {
  /** @param ctx AudioContext · @param buses { world: GainNode } · @param noise { white, brown } loop buffers */
  constructor(ctx, buses, noise) {
    this.ctx = ctx; this.buses = buses; this.buffers = noise;
    /** Listener pose: any object with `position {x,y,z}` and `matrixWorld.elements` (a THREE camera). */
    this.listener = null;
    this.stats = { played: 0, stolen: 0, dropped: 0 };
    this._lastAt = {};
    this.lpfMax = Math.min(18000, ctx.sampleRate * 0.45);
    this.voices = [];
    for (let i = 0; i < VOICES; i++) {
      const input = ctx.createGain(); input.gain.value = 0;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = this.lpfMax; lp.Q.value = 0.5;
      const pan = ctx.createStereoPanner();
      input.connect(lp).connect(pan).connect(buses.world);
      this.voices.push({ id: i, in: input, lp, pan, sources: [], startedAt: -1, busyUntil: 0, name: '', delay: 0, dist: 0, level: 0 });
    }
    this._sp = { att: 1, pan: 0, delay: 0, lpf: this.lpfMax, dist: 0, behind: false };
  }

  /** Number of voices still sounding. */
  get active() { const now = this.ctx.currentTime; let n = 0; for (const v of this.voices) if (v.busyUntil > now) n++; return n; }

  /** Fire a one-shot at `pos` (world; omit for a centred cue). Returns the voice, or null when out of range / unknown. */
  play(name, opts = {}) {
    const R = RECIPES[name];
    if (!R) return null;
    const ctx = this.ctx, now = ctx.currentTime;
    const sp = this._spatial(opts.pos, R);
    let gain = (opts.gain == null ? 1 : opts.gain) * sp.att;
    if (gain <= 0.003) { this.stats.dropped++; return null; }
    if (R.gap && now - (this._lastAt[name] || -1e9) < R.gap) gain *= 0.5;
    this._lastAt[name] = now;
    const v = this._voice(now);
    const stolen = v.startedAt >= 0 && v.busyUntil > now;
    if (stolen) this._steal(v, now); else v.sources.length = 0;
    const t0 = now + Math.max(sp.delay, stolen ? STEAL_FADE + 0.002 : 0);
    v.in.gain.setValueAtTime(gain, stolen ? t0 - 0.001 : now);
    v.lp.frequency.setValueAtTime(sp.lpf, now);
    v.pan.pan.setValueAtTime(sp.pan, now);
    const dur = R.build(this, v, t0, { gain, dist: sp.dist, ground: !!opts.ground, behind: sp.behind });
    v.startedAt = now; v.busyUntil = t0 + dur + 0.05; v.name = name; v.delay = t0 - now; v.dist = sp.dist; v.level = gain;
    this.stats.played++;
    return v;
  }

  _voice(now) {
    let best = null;
    for (const v of this.voices) {
      if (v.busyUntil <= now) return v;
      if (!best || v.startedAt < best.startedAt) best = v;
    }
    this.stats.stolen++;
    return best;
  }
  _steal(v, now) {
    v.in.gain.cancelScheduledValues(now);
    v.in.gain.setTargetAtTime(0, now, STEAL_FADE / 4);
    for (const s of v.sources) { try { s.stop(now + STEAL_FADE); } catch { /* already stopped */ } }
    v.sources.length = 0;
  }

  /** Distance / bearing model for `pos` against the listener. */
  _spatial(pos, R) {
    const L = this.listener, out = this._sp;
    out.att = 1; out.pan = 0; out.delay = 0; out.lpf = this.lpfMax; out.dist = 0; out.behind = false;
    if (!pos || !L || !L.position) return out;
    const lp = L.position;
    const dx = pos.x - lp.x, dy = pos.y - lp.y, dz = pos.z - lp.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    out.dist = d;
    const ref = R.ref || 100, max = R.max || 4000;
    out.att = (ref / (ref + d)) * (1 - smooth(max * 0.6, max, d));
    out.delay = Math.min(MAX_DELAY, d * SOUND_DELAY);
    out.lpf = clamp(18000 * Math.exp(-d / 1000), 300, this.lpfMax);
    const e = L.matrixWorld && L.matrixWorld.elements;
    if (e && d > 1e-3) {
      const ix = dx / d, iy = dy / d, iz = dz / d;
      const right = ix * e[0] + iy * e[1] + iz * e[2];
      const facing = -(ix * e[8] + iy * e[9] + iz * e[10]);
      out.pan = clamp(right, -1, 1) * 0.85 * clamp(d / 30, 0, 1);
      out.behind = facing < 0.45;
    }
    return out;
  }

  /* ------------------------------------------------------------ primitives */
  /** Filtered noise burst on voice `v`: filter `f0 -> f1` over `dur`, exponential envelope; `curve` = explicit envelope. */
  noise(v, t0, dur, { type = 'bandpass', f0 = 800, f1 = f0, q = 1, g = 0.3, a = 0.005, brown = false, curve = null } = {}) {
    const ctx = this.ctx;
    const s = ctx.createBufferSource(); s.buffer = brown ? this.buffers.brown : this.buffers.white; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t0); if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const gn = ctx.createGain();
    if (curve) gn.gain.setValueCurveAtTime(curve, t0, dur);
    else { gn.gain.setValueAtTime(0.0001, t0); gn.gain.exponentialRampToValueAtTime(g, t0 + a); gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur); }
    s.connect(f).connect(gn).connect(v.in);
    s.start(t0, Math.random() * 2.9); s.stop(t0 + dur + 0.05);
    v.sources.push(s);
    return s;
  }
  /** Enveloped oscillator on voice `v`: `f0 -> f1` glide over `dur`. */
  tone(v, t0, dur, { type = 'sine', f0 = 200, f1 = f0, g = 0.3, a = 0.005 } = {}) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t0); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, t0); gn.gain.exponentialRampToValueAtTime(g, t0 + a); gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(gn).connect(v.in);
    o.start(t0); o.stop(t0 + dur + 0.05);
    v.sources.push(o);
    return o;
  }
  /** Distant-thunder rumble: brown noise under 90 Hz with a slow, wobbling, decaying envelope. */
  thunder(v, t0, k) {
    const n = 14, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = i / (n - 1); curve[i] = 0.0001 + 0.45 * k * Math.sin(Math.PI * Math.pow(t, 0.6)) * (0.75 + 0.25 * Math.sin(i * 2.9 + Math.random())); }
    curve[n - 1] = 0.0001;
    this.noise(v, t0, 1.8 + 1.4 * k, { type: 'lowpass', f0: 95, f1: 45, q: 0.5, brown: true, curve });
  }
  /**
   * Explosion body: a sharp crack, a low boom scaled by the size, a low-passed noise body, a rolling rumble tail,
   * debris tinks for a ground burst near the camera and a thunder-like rumble when far or off-screen.
   */
  explosion(v, t0, o, P) {
    this.noise(v, t0, 0.07, { type: 'bandpass', f0: 2600, f1: 800, q: 0.9, g: P.crackG, a: 0.002 });
    this.tone(v, t0 + 0.01, P.boom, { f0: P.f0, f1: P.f1, g: P.boomG, a: 0.01 });
    this.noise(v, t0 + 0.01, P.body, { type: 'lowpass', f0: 420, f1: 55, q: 0.7, g: 0.55, a: 0.015, brown: true });
    let end = t0 + Math.max(P.boom, P.body) + 0.05;
    if (P.rumble) {
      const n = 16, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) { const t = i / (n - 1); curve[i] = 0.0001 + 0.35 * Math.min(1, t * 6) * Math.pow(1 - t, 1.4) * (0.75 + 0.25 * Math.sin(i * 2.3 + Math.random() * 0.8)); }
      curve[n - 1] = 0.0001;
      this.noise(v, t0 + 0.25, P.rumble, { type: 'lowpass', f0: 140, f1: 60, q: 0.5, brown: true, curve });
      end = Math.max(end, t0 + 0.25 + P.rumble);
    }
    if (o.ground && o.dist < 260) {
      const n = 4 + Math.floor(Math.random() * 5);
      for (let i = 0; i < n; i++) {
        const t = t0 + 0.4 + Math.random() * 1.4, f = rand(2400, 4200);
        this.tone(v, t, 0.06, { f0: f, g: rand(0.04, 0.08), a: 0.002 });
        this.tone(v, t, 0.03, { f0: f * 2.7, g: 0.02, a: 0.001 });
        end = Math.max(end, t + 0.1);
      }
    }
    if (o.dist > 1200 || o.behind) { this.thunder(v, t0 + 0.15, P.size); end = Math.max(end, t0 + 0.15 + 1.8 + 1.4 * P.size); }
    return end - t0;
  }
}
