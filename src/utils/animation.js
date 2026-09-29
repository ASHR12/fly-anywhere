/**
 * Small tween / sequencing toolkit with mechanically-flavoured easing curves.
 * Everything advances from a single update(dt) call, so the whole scene stays
 * deterministic and pauses cleanly with the render loop.
 */

export const Easing = {
  linear: (t) => t,
  smooth: (t) => t * t * (3 - 2 * t),
  smoother: (t) => t * t * t * (t * (t * 6 - 15) + 10),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inCubic: (t) => t * t * t,
  inOutQuart: (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2),
  outQuint: (t) => 1 - Math.pow(1 - t, 5),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outExpo: (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  /** Hydraulic actuator: slow pressure build, steady travel, cushioned stop. */
  hydraulic: (t) => {
    const a = t * t * (3 - 2 * t);
    const b = 1 - Math.pow(1 - t, 2.2);
    return a * 0.55 + b * 0.45;
  },
  /** Electric actuator with a firm stop and a barely perceptible settle. */
  actuator: (t) => {
    const e = 1 - Math.pow(1 - t, 3);
    const settle = Math.sin(t * Math.PI) * 0.012 * (1 - t);
    return Math.min(1, e + settle);
  },
  /** Heavy door: gravity assisted latter half. */
  door: (t) => (t < 0.35 ? (t / 0.35) * (t / 0.35) * 0.22 : 0.22 + (1 - Math.pow(1 - (t - 0.35) / 0.65, 2.4)) * 0.78),
};

export class Tween {
  constructor(obj, prop, to, duration, opts = {}) {
    this.obj = obj;
    this.prop = prop;
    this.from = obj[prop];
    this.to = to;
    this.duration = Math.max(1e-4, duration);
    this.ease = opts.ease || Easing.inOutCubic;
    this.delay = opts.delay || 0;
    this.onUpdate = opts.onUpdate;
    this.onComplete = opts.onComplete;
    this.t = 0;
    this.done = false;
    this._resolve = null;
    this.promise = new Promise((r) => (this._resolve = r));
  }
  update(dt) {
    if (this.done) return;
    if (this.delay > 0) {
      this.delay -= dt;
      if (this.delay > 0) return;
      dt = -this.delay;
      this.delay = 0;
      this.from = this.obj[this.prop];
    }
    this.t = Math.min(1, this.t + dt / this.duration);
    const k = this.ease(this.t);
    this.obj[this.prop] = this.from + (this.to - this.from) * k;
    if (this.onUpdate) this.onUpdate(this.obj[this.prop], this.t);
    if (this.t >= 1) {
      this.done = true;
      if (this.onComplete) this.onComplete();
      this._resolve();
    }
  }
  kill() { this.done = true; this._resolve(); }
}

export class Tweener {
  constructor() { this.tweens = []; }
  /** Tween obj[prop] to `to`. Any running tween on the same target/prop is replaced. */
  to(obj, prop, to, duration, opts = {}) {
    this.kill(obj, prop);
    const tw = new Tween(obj, prop, to, duration, opts);
    this.tweens.push(tw);
    return tw;
  }
  kill(obj, prop) {
    for (const tw of this.tweens) if (tw.obj === obj && (prop === undefined || tw.prop === prop)) tw.kill();
  }
  update(dt) {
    for (const tw of this.tweens) tw.update(dt);
    if (this.tweens.length) this.tweens = this.tweens.filter((t) => !t.done);
  }
}

/** A cancellable async sequence driven by the shared clock. */
export class Sequencer {
  constructor(tweener) {
    this.tweener = tweener;
    this.time = 0;
    this.waiters = [];
  }
  update(dt) {
    this.time += dt;
    if (!this.waiters.length) return;
    const ready = this.waiters.filter((w) => this.time >= w.at);
    if (ready.length) {
      this.waiters = this.waiters.filter((w) => this.time < w.at);
      for (const w of ready) w.resolve();
    }
  }
  wait(seconds, token) {
    return new Promise((resolve, reject) => {
      if (token && token.cancelled) return reject(new SequenceCancelled());
      const w = { at: this.time + seconds, resolve: () => (token && token.cancelled ? reject(new SequenceCancelled()) : resolve()) };
      this.waiters.push(w);
      if (token) token.onCancel.push(() => { this.waiters = this.waiters.filter((x) => x !== w); reject(new SequenceCancelled()); });
    });
  }
  /**
   * Runs an async function `fn(ctx)` where ctx = { wait(sec), to(obj, prop, to, dur, opts), token }.
   * Returns a handle with cancel().
   */
  run(fn) {
    const token = { cancelled: false, onCancel: [] };
    const ctx = {
      token,
      wait: (s) => this.wait(s, token),
      to: (obj, prop, to, dur, opts) => {
        if (token.cancelled) throw new SequenceCancelled();
        const tw = this.tweener.to(obj, prop, to, dur, opts);
        token.onCancel.push(() => tw.kill());
        return tw.promise;
      },
      check: () => { if (token.cancelled) throw new SequenceCancelled(); },
    };
    const handle = {
      done: false,
      cancel() {
        if (token.cancelled || handle.done) return;
        token.cancelled = true;
        for (const cb of token.onCancel) cb();
      },
      promise: null,
    };
    handle.promise = (async () => {
      try { await fn(ctx); } catch (e) { if (!(e instanceof SequenceCancelled)) console.error(e); }
      handle.done = true;
    })();
    return handle;
  }
}

export class SequenceCancelled extends Error {
  constructor() { super('sequence cancelled'); this.name = 'SequenceCancelled'; }
}

export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));
