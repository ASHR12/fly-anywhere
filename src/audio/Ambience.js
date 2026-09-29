/**
 * Wind rush on the world bus (ported from Lightning Sortie's Ambience; the depot hum is not needed here), driven once
 * a frame by `EngineAudio.updateWorld()`:
 *
 * - **Wind** - a band-limited noise band (about 0.7-1.2 kHz) that is faint at cruise and grows with airspeed; its
 *   band rises with speed. Capped well below the engine rumble.
 * - **Buffet** - a low band under it for hard turns (past about 4 g), the airbrake and the gear hanging out.
 *
 * Both hold their sources running at zero gain (no per-frame allocation) and are ramped with `setTargetAtTime`, so a
 * paused frame loop or a stale caller (`idle()`) fades them out rather than freezing them.
 */
const KT = 1.943844;          // knots per m/s
const WIND_MAX = 0.08;        // hard cap on the wind band (the engine rumble sits at 0.15-0.4)

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

export class Ambience {
  /** @param ctx AudioContext · @param bus world GainNode · @param noise { white, brown } loop buffers */
  constructor(ctx, bus, noise) {
    this.ctx = ctx; this.bus = bus;
    // wind: white noise -> band-pass (rising with speed) -> low-pass ceiling -> gain
    const windSrc = ctx.createBufferSource(); windSrc.buffer = noise.white; windSrc.loop = true;
    const windBP = ctx.createBiquadFilter(); windBP.type = 'bandpass'; windBP.frequency.value = 800; windBP.Q.value = 0.6;
    const windLP = ctx.createBiquadFilter(); windLP.type = 'lowpass'; windLP.frequency.value = 2600; windLP.Q.value = 0.5;
    const windG = ctx.createGain(); windG.gain.value = 0;
    windSrc.connect(windBP).connect(windLP).connect(windG).connect(bus);
    windSrc.start(0, 0.7);
    // a second, lower band (the buffet of a hard turn, the airbrake, the gear)
    const buffetSrc = ctx.createBufferSource(); buffetSrc.buffer = noise.brown; buffetSrc.loop = true;
    const buffetBP = ctx.createBiquadFilter(); buffetBP.type = 'bandpass'; buffetBP.frequency.value = 260; buffetBP.Q.value = 0.8;
    const buffetG = ctx.createGain(); buffetG.gain.value = 0;
    buffetSrc.connect(buffetBP).connect(buffetG).connect(bus);
    buffetSrc.start(0, 1.9);
    this.wind = { gain: windG, bp: windBP, buffet: buffetG };
    this.targets = { wind: 0, buffet: 0 };
  }

  /** @param flight { speed (m/s), g, airbrake 0..1, gear 0..1, crashed } or null (no aircraft: wind off) */
  update(flight) {
    const t = this.ctx.currentTime, tc = 0.25;
    let wind = 0, buffet = 0, freq = 800;
    if (flight && !flight.crashed) {
      const kt = flight.speed * KT;
      // over the 40-700 kt range: faint at the 50 kt start, already there at sightseeing speeds, full near the top
      wind = Math.pow(smooth(35, 650, kt), 0.6) * 0.06;
      buffet = smooth(4, 8, flight.g) * 0.05 + (flight.airbrake || 0) * smooth(40, 400, kt) * 0.04 + (flight.gear || 0) * smooth(40, 250, kt) * 0.02;
      freq = 700 + clamp(kt - 60, 0, 640) * 1.25;
    }
    wind = Math.min(WIND_MAX, wind + buffet * 0.4);
    this.targets.wind = wind; this.targets.buffet = buffet;
    this.wind.gain.gain.setTargetAtTime(wind, t, tc);
    this.wind.buffet.gain.setTargetAtTime(buffet, t, tc);
    this.wind.bp.frequency.setTargetAtTime(freq, t, tc);
  }

  /** No fresh flight state (paused, menu): fade every layer out. */
  idle() {
    const t = this.ctx.currentTime;
    this.targets.wind = this.targets.buffet = 0;
    this.wind.gain.gain.setTargetAtTime(0, t, 0.2);
    this.wind.buffet.gain.setTargetAtTime(0, t, 0.2);
  }

  levels() {
    const g = (n) => +n.gain.value.toFixed(4);
    return { wind: g(this.wind.gain), buffet: g(this.wind.buffet), windBP: Math.round(this.wind.bp.frequency.value), windTarget: +this.targets.wind.toFixed(4), buffetTarget: +this.targets.buffet.toFixed(4) };
  }
}
