import { WorldSfx } from './WorldSfx.js';
import { Ambience } from './Ambience.js';

/**
 * The F-35's voice and the flight's sound, ported from Lightning Sortie's EngineAudio (no assets, all synthesised).
 *
 * Engine layers driven by the engine model: compressor whine, low turbine rumble and an afterburner growl that only
 * opens past the 85 % detent (with a light-off thump), the swell of a throttle advance, and the ignition thump. Every
 * continuous engine noise source is filtered below ~350 Hz so the mix reads as a jet heard from the chase camera.
 * The air noise is the wind rush (`Ambience`), faint at cruise and growing with airspeed and g.
 *
 * Graph:  engine layers -> engine bus -> presence (ducked on the start screen and in the menu) -┐
 *         sfx bus    (menu ticks)                                                             ─┼→ master -> limiter -> out
 *         world bus  (wind rush, the crash)                                                   ─┘
 *
 * The context is created and resumed by `unlock()`, which the host calls from a user gesture (browsers keep audio
 * suspended until one).
 */
const MASTER_TRIM = 0.63;   // x volume
const ENGINE_TRIM = 1.0;
const SFX_TRIM = 0.55;
const WORLD_TRIM = 0.6;
const WORLD_STALE = 0.3;    // s without an updateWorld() call -> the wind fades out

export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.volume = 0.8;
    this.presence = 1;
    this._lastT = 0; this._thrPrev = 0; this._swell = 0; this._abPrev = 0;
    this._worldAt = -1; this._idled = true;
    this._listener = null;
  }

  /** The context exists and plays (a gesture has unlocked it). */
  get running() { return !!this.ctx && this.ctx.state === 'running'; }

  /** Create the graph (first call) and resume the context; call it from a user gesture. Resolves to the context state. */
  unlock() {
    this.init();
    if (!this.ctx) return Promise.resolve('unsupported');
    if (this.ctx.state === 'running') return Promise.resolve('running');
    return this.ctx.resume().then(() => this.ctx.state, () => this.ctx.state);
  }

  init() {
    if (this.ready) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0;
    // soft limiter: transparent for the engine and single events, it only leans on stacked bursts
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 10; comp.ratio.value = 12; comp.attack.value = 0.003; comp.release.value = 0.25;
    master.connect(comp).connect(ctx.destination);
    this.master = master; this.limiter = comp;

    this.presenceGain = ctx.createGain(); this.presenceGain.gain.value = this.presence; this.presenceGain.connect(master);
    this.engine = ctx.createGain(); this.engine.gain.value = ENGINE_TRIM; this.engine.connect(this.presenceGain);
    this.sfxBus = ctx.createGain(); this.sfxBus.gain.value = SFX_TRIM; this.sfxBus.connect(master);
    this.world = ctx.createGain(); this.world.gain.value = WORLD_TRIM; this.world.connect(master);
    this.taps = {};
    for (const [name, node] of [['master', comp], ['engine', this.engine], ['world', this.world], ['sfx', this.sfxBus]]) {
      const an = ctx.createAnalyser(); an.fftSize = 2048; node.connect(an); this.taps[name] = an;
    }
    this._meterBuf = new Float32Array(2048);

    const white = this._noiseBuffer(false);
    const brown = this._noiseBuffer(true);
    this.white = white;
    this.worldSfx = new WorldSfx(ctx, { world: this.world }, { white, brown });
    this.worldSfx.listener = this._listener;
    this.ambience = new Ambience(ctx, this.world, { white, brown });

    // compressor whine: two detuned oscillators through a resonant band-pass
    const whineGain = ctx.createGain(); whineGain.gain.value = 0;
    const whineBP = ctx.createBiquadFilter(); whineBP.type = 'bandpass'; whineBP.Q.value = 3.5; whineBP.frequency.value = 400;
    const osc1 = ctx.createOscillator(); osc1.type = 'sawtooth'; osc1.frequency.value = 200;
    const osc2 = ctx.createOscillator(); osc2.type = 'triangle'; osc2.frequency.value = 203;
    const osc3 = ctx.createOscillator(); osc3.type = 'sine'; osc3.frequency.value = 400;
    const oscMix = ctx.createGain(); oscMix.gain.value = 0.3;
    osc1.connect(oscMix); osc2.connect(oscMix); osc3.connect(oscMix);
    oscMix.connect(whineBP).connect(whineGain).connect(this.engine);
    osc1.start(); osc2.start(); osc3.start();
    this.whine = { gain: whineGain, bp: whineBP, osc: [osc1, osc2, osc3] };

    // turbine rumble: brown noise, low-passed (the body of the engine at every power setting)
    const rumbleSrc = ctx.createBufferSource(); rumbleSrc.buffer = brown; rumbleSrc.loop = true;
    const rumbleLP = ctx.createBiquadFilter(); rumbleLP.type = 'lowpass'; rumbleLP.frequency.value = 110; rumbleLP.Q.value = 0.8;
    const rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0;
    rumbleSrc.connect(rumbleLP).connect(rumbleGain).connect(this.engine);
    rumbleSrc.start();
    this.rumble = { gain: rumbleGain, lp: rumbleLP };

    // afterburner growl: the same brown noise through a low band-pass and a soft clipper, plus a deep detuned drone;
    // both are silent below the 85 % detent and open with the burner
    const burnerSrc = ctx.createBufferSource(); burnerSrc.buffer = brown; burnerSrc.loop = true;
    const burnerBP = ctx.createBiquadFilter(); burnerBP.type = 'bandpass'; burnerBP.frequency.value = 240; burnerBP.Q.value = 0.7;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = (i / 255) * 2 - 1; curve[i] = Math.tanh(x * 2.2); }
    shaper.curve = curve;
    const burnerGain = ctx.createGain(); burnerGain.gain.value = 0;
    burnerSrc.connect(burnerBP).connect(shaper).connect(burnerGain).connect(this.engine);
    burnerSrc.start(0, 1.3);
    this.burner = { gain: burnerGain, bp: burnerBP };
    const toneGain = ctx.createGain(); toneGain.gain.value = 0;
    const toneLP = ctx.createBiquadFilter(); toneLP.type = 'lowpass'; toneLP.frequency.value = 220; toneLP.Q.value = 0.7;
    const saw1 = ctx.createOscillator(); saw1.type = 'sawtooth'; saw1.frequency.value = 48;
    const saw2 = ctx.createOscillator(); saw2.type = 'sawtooth'; saw2.frequency.value = 48.7;
    const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = 96;
    const toneMix = ctx.createGain(); toneMix.gain.value = 0.4;
    saw1.connect(toneMix); saw2.connect(toneMix); sub.connect(toneMix);
    toneMix.connect(toneLP).connect(toneGain).connect(this.engine);
    saw1.start(); saw2.start(); sub.start();
    this.tone = { gain: toneGain, lp: toneLP, osc: [saw1, saw2, sub] };

    this.ready = true;
    this._applyMaster();
  }

  /* --------------------------------------------------------- one-shots */
  /** Enveloped oscillator tone: freq -> freq2 glide over `dur`, exponential decay. */
  _tone(freq, dur, { type = 'sine', freq2 = null, gain = 0.25, at = 0, attack = 0.008, bus = null } = {}) {
    if (!this.running || this.muted) return;
    const ctx = this.ctx, t0 = ctx.currentTime + at;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (freq2) o.frequency.exponentialRampToValueAtTime(freq2, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(bus || this.sfxBus);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  /** Menu focus moved: a soft short tick. */
  tick() { this._tone(1200, 0.045, { gain: 0.1, attack: 0.003 }); }
  /** Menu item chosen: a slightly lower, rounder tick. */
  select() { this._tone(880, 0.07, { gain: 0.11, attack: 0.004 }); this._tone(1320, 0.05, { gain: 0.04, at: 0.012, attack: 0.003 }); }
  /** Short low-frequency thump when the combustor lights. */
  ignition() { this._tone(90, 0.9, { freq2: 38, gain: 0.4, attack: 0.04, bus: this.engine }); }
  /** The aircraft hits the ground or a building at `pos` (world): a crunch, the boom, debris raining down. */
  crash(pos) {
    if (!this.running || this.muted) return;
    this.worldSfx.play('crunch', { pos });
    this.worldSfx.play('explosionLarge', { pos, ground: true });
  }

  _noiseBuffer(brown) {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return buf;
  }

  /* ------------------------------------------------------------- mix */
  setMuted(m) { this.muted = !!m; this._applyMaster(); }
  /** Master volume 0..1. */
  setVolume(v) { this.volume = Math.min(1, Math.max(0, v)); this._applyMaster(); }
  /** How present the engine is: 1 flying, lower on the start screen (the display jet idling) and in the menu. */
  setPresence(p, tc = 0.4) {
    this.presence = p;
    if (this.ready) this.presenceGain.gain.setTargetAtTime(p, this.ctx.currentTime, tc);
  }
  _applyMaster() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER_TRIM * this.volume, t, 0.25);
  }

  /** Listener for the positional sounds: any object with `position` and `matrixWorld` (the camera). */
  setListener(camera) { this._listener = camera; if (this.worldSfx) this.worldSfx.listener = camera; }
  /**
   * Per-frame flight state for the wind: { speed m/s, g, airbrake 0..1, gear 0..1, crashed } or null. When the calls
   * stop (pause, menus) the wind fades out on its own.
   */
  updateWorld(camera, flight) {
    if (camera && camera !== this._listener) this.setListener(camera);
    if (!this.ready) return;
    this._worldAt = this.ctx.currentTime; this._idled = false;
    this.ambience.update(flight);
  }

  /**
   * @param rpm 0..1  @param throttle 0..1  @param glow 0..1 (combustor lit)
   * @param afterburner 0..1 from the aircraft; derived from the throttle past the 85 % detent when omitted
   */
  update(rpm, throttle, glow, afterburner = null) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dt = this._lastT ? Math.min(0.1, t - this._lastT) : 1 / 60;
    this._lastT = t;
    if (t - this._worldAt > WORLD_STALE && !this._idled) { this._idled = true; this.ambience.idle(); }
    const tc = 0.12;
    const ab = Math.min(1, Math.max(0, afterburner != null ? afterburner : (throttle - 0.85) / 0.15)) * glow;
    // acceleration swell: a throttle advance briefly lifts the rumble, then it settles back
    const dThr = throttle - this._thrPrev; this._thrPrev = throttle;
    this._swell = Math.min(1, this._swell * Math.exp(-dt / 0.9) + Math.max(0, dThr) * 6);

    const spool = Math.pow(rpm, 1.25);
    const whineF = 160 + spool * 1900;
    this.whine.osc[0].frequency.setTargetAtTime(whineF, t, tc);
    this.whine.osc[1].frequency.setTargetAtTime(whineF * 1.012, t, tc);
    this.whine.osc[2].frequency.setTargetAtTime(whineF * 2.0, t, tc);
    this.whine.bp.frequency.setTargetAtTime(whineF * 1.5, t, tc);
    this.whine.gain.gain.setTargetAtTime(rpm * 0.06 * (1 - 0.4 * throttle) * (rpm > 0.02 ? 1 : 0), t, tc);
    this.rumble.gain.gain.setTargetAtTime(rpm * 0.22 + glow * throttle * 0.16 + this._swell * 0.1, t, tc);
    this.rumble.lp.frequency.setTargetAtTime(90 + rpm * 70 + throttle * 70, t, tc);
    this.burner.gain.gain.setTargetAtTime(ab * 0.3, t, tc);
    this.burner.bp.frequency.setTargetAtTime(200 + ab * 90, t, tc);
    this.tone.gain.gain.setTargetAtTime(ab * 0.1, t, tc);
    // burner light-off: one low thump as the flame holder catches
    if (ab > 0.05 && this._abPrev <= 0.05) this._tone(110, 0.35, { freq2: 40, gain: 0.22, attack: 0.02, bus: this.engine });
    this._abPrev = ab;
  }

  /* ------------------------------------------------------------ diagnostics */
  /** Live gain snapshot of the graph (test harness). */
  levels() {
    if (!this.ready) return { ready: false };
    const g = (n) => +n.gain.value.toFixed(4);
    return {
      ready: true, state: this.ctx.state, muted: this.muted, volume: this.volume,
      master: g(this.master), presence: g(this.presenceGain), engineBus: g(this.engine), sfxBus: g(this.sfxBus), worldBus: g(this.world),
      whine: g(this.whine.gain), whineHz: Math.round(this.whine.osc[0].frequency.value), rumble: g(this.rumble.gain), rumbleLP: Math.round(this.rumble.lp.frequency.value),
      burner: g(this.burner.gain), burnerTone: g(this.tone.gain), swell: +this._swell.toFixed(3),
      ...this.ambience.levels(), voices: this.worldSfx.active, sfxStats: { ...this.worldSfx.stats },
    };
  }
  /** RMS of a bus right now ('master' | 'engine' | 'world' | 'sfx'), from its analyser tap. */
  meter(which = 'master') {
    if (!this.ready || !this.taps[which]) return 0;
    const b = this._meterBuf; this.taps[which].getFloatTimeDomainData(b);
    let s = 0; for (let i = 0; i < b.length; i++) s += b[i] * b[i];
    return Math.sqrt(s / b.length);
  }
}
