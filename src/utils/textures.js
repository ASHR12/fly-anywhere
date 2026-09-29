import * as THREE from 'three';

/* -------------------------------------------------------------------------- */
/* Canvas + noise helpers                                                     */
/* -------------------------------------------------------------------------- */

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

let _noiseTile = null;
/** Cached 256x256 grayscale FBM value-noise tile (tileable). */
export function noiseTile() {
  if (_noiseTile) return _noiseTile;
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const lattice = (n) => {
    const a = new Float32Array(n * n);
    for (let i = 0; i < a.length; i++) a[i] = Math.random();
    return a;
  };
  const octaves = [];
  for (let o = 0; o < 5; o++) octaves.push({ n: 4 << o, l: lattice(4 << o), amp: Math.pow(0.5, o) });
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let v = 0, norm = 0;
      for (const oct of octaves) {
        const fx = (x / S) * oct.n, fy = (y / S) * oct.n;
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const tx = smooth(fx - x0), ty = smooth(fy - y0);
        const x1 = (x0 + 1) % oct.n, y1 = (y0 + 1) % oct.n;
        const L = oct.l, n = oct.n;
        const a = L[y0 * n + x0], b = L[y0 * n + x1], cc = L[y1 * n + x0], dd = L[y1 * n + x1];
        const val = (a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + dd * tx) * ty;
        v += val * oct.amp;
        norm += oct.amp;
      }
      v /= norm;
      const g = Math.round(v * 255);
      const i = (y * S + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = g;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  _noiseTile = c;
  return c;
}

/** Fill a canvas region with tiled noise at a given scale/alpha/composite op. */
export function noiseOverlay(ctx, scale, alpha, op = 'soft-light', x = 0, y = 0, w = ctx.canvas.width, h = ctx.canvas.height) {
  const tile = noiseTile();
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = op;
  const pat = ctx.createPattern(tile, 'repeat');
  const m = new DOMMatrix().scale(scale, scale).translate(Math.random() * 256, Math.random() * 256);
  pat.setTransform(m);
  ctx.fillStyle = pat;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

export function blurCanvas(src, px) {
  const c = makeCanvas(src.width, src.height);
  const ctx = c.getContext('2d');
  ctx.filter = `blur(${px}px)`;
  ctx.drawImage(src, 0, 0);
  return c;
}

/** Convert a grayscale height canvas into a tangent-space normal map canvas. */
export function heightToNormal(heightCanvas, strength = 2.0) {
  const w = heightCanvas.width, h = heightCanvas.height;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const d = img.data;
  const H = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x - 1, y) + H(x - 1, y + 1));
      const dy = (H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x, y - 1) + H(x + 1, y - 1));
      let nx = -dx * strength, ny = dy * strength, nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv; ny *= inv; nz *= inv;
      const i = (y * w + x) * 4;
      d[i] = Math.round((nx * 0.5 + 0.5) * 255);
      d[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

export function canvasTexture(canvas, { srgb = false, anisotropy = 8, repeat = false, flipY = true } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.flipY = flipY;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const _c = new THREE.Color();
export function rgba(color, a = 1) {
  _c.set(color);
  return `rgba(${Math.round(_c.r * 255)},${Math.round(_c.g * 255)},${Math.round(_c.b * 255)},${a})`;
}
export function gray(v) { const g = Math.round(THREE.MathUtils.clamp(v, 0, 1) * 255); return `rgb(${g},${g},${g})`; }

/* -------------------------------------------------------------------------- */
/* Panel painter                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Paints stealth aircraft skin detail in UV space and bakes PBR maps:
 * albedo (with panel tints, RAM tape bands, stains), normal (from a height
 * layer of seams/fasteners), roughness, metalness and ambient occlusion.
 * All coordinates are UV (0..1), v = 0 at the bottom of the canvas.
 */
export class PanelPainter {
  constructor(w, h, opts = {}) {
    this.w = w; this.h = h;
    this.base = new THREE.Color(opts.baseColor ?? 0x4a4f56);
    this.baseRough = opts.baseRoughness ?? 0.62;
    this.baseMetal = opts.baseMetal ?? 0.12;
    this.seamStrength = opts.seamStrength ?? 1;

    this.albedo = makeCanvas(w, h);
    this.height = makeCanvas(w, h);
    this.rough = makeCanvas(w, h);
    this.metal = makeCanvas(w, h);
    this.seamMask = makeCanvas(w, h);

    const a = this.albedo.getContext('2d');
    a.fillStyle = rgba(this.base);
    a.fillRect(0, 0, w, h);
    // large-scale tonal variation of the radar absorbent coating
    noiseOverlay(a, 6, 0.10, 'soft-light');
    noiseOverlay(a, 1.6, 0.06, 'soft-light');
    noiseOverlay(a, 0.35, 0.05, 'overlay');

    const hc = this.height.getContext('2d');
    hc.fillStyle = gray(0.5);
    hc.fillRect(0, 0, w, h);
    noiseOverlay(hc, 0.3, 0.05, 'overlay');

    const r = this.rough.getContext('2d');
    r.fillStyle = gray(this.baseRough);
    r.fillRect(0, 0, w, h);
    noiseOverlay(r, 5, 0.22, 'overlay');
    noiseOverlay(r, 0.9, 0.16, 'overlay');
    noiseOverlay(r, 0.25, 0.12, 'overlay');

    const m = this.metal.getContext('2d');
    m.fillStyle = gray(this.baseMetal);
    m.fillRect(0, 0, w, h);

    const s = this.seamMask.getContext('2d');
    s.fillStyle = '#000';
    s.fillRect(0, 0, w, h);
  }

  X(u) { return u * this.w; }
  Y(v) { return (1 - v) * this.h; }

  _path(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(this.X(pts[0][0]), this.Y(pts[0][1]));
    for (let i = 1; i < pts.length; i++) ctx.lineTo(this.X(pts[i][0]), this.Y(pts[i][1]));
  }

  /**
   * Seam along a polyline of [u,v] points.
   * width in px, depth 0..1 (how deep the groove reads), tape: RAM tape band width in px (0 = none)
   */
  polySeam(pts, { width = 1.4, depth = 1, tape = 6, tapeTint = 0.035, close = false } = {}) {
    const hc = this.height.getContext('2d');
    const a = this.albedo.getContext('2d');
    const r = this.rough.getContext('2d');
    const s = this.seamMask.getContext('2d');
    for (const ctx of [hc, a, r, s]) { ctx.lineCap = 'round'; ctx.lineJoin = 'round'; }

    if (tape > 0) {
      // RAM tape band: slightly different tone and lower roughness than the coating
      this._path(a, pts); if (close) a.closePath();
      a.strokeStyle = `rgba(255,255,255,${tapeTint})`;
      a.lineWidth = tape;
      a.stroke();
      this._path(r, pts); if (close) r.closePath();
      r.strokeStyle = 'rgba(0,0,0,0.10)';
      r.lineWidth = tape;
      r.stroke();
      // tape edges in height (very shallow)
      this._path(hc, pts); if (close) hc.closePath();
      hc.strokeStyle = 'rgba(255,255,255,0.10)';
      hc.lineWidth = tape;
      hc.stroke();
    }
    // the groove
    this._path(hc, pts); if (close) hc.closePath();
    hc.strokeStyle = `rgba(0,0,0,${0.85 * depth * this.seamStrength})`;
    hc.lineWidth = width;
    hc.stroke();
    this._path(a, pts); if (close) a.closePath();
    a.strokeStyle = `rgba(0,0,0,${0.35 * depth})`;
    a.lineWidth = width;
    a.stroke();
    this._path(r, pts); if (close) r.closePath();
    r.strokeStyle = 'rgba(255,255,255,0.35)';
    r.lineWidth = width;
    r.stroke();
    this._path(s, pts); if (close) s.closePath();
    s.strokeStyle = `rgba(255,255,255,${depth})`;
    s.lineWidth = width * 2.2;
    s.stroke();
  }

  seam(u0, v0, u1, v1, opts) { this.polySeam([[u0, v0], [u1, v1]], opts); }

  /** Sawtooth (serrated) seam between two UV points; amp in UV units, teeth count. */
  sawtoothSeam(u0, v0, u1, v1, teeth, amp, opts) {
    const pts = [];
    const du = u1 - u0, dv = v1 - v0;
    const len = Math.hypot(du, dv) || 1;
    const nu = -dv / len, nv = du / len;
    for (let i = 0; i < teeth; i++) {
      const t0 = i / teeth, t1 = (i + 0.5) / teeth;
      pts.push([u0 + du * t0, v0 + dv * t0]);
      pts.push([u0 + du * t1 + nu * amp, v0 + dv * t1 + nv * amp]);
    }
    pts.push([u1, v1]);
    this.polySeam(pts, opts);
  }

  /**
   * Rectangular panel with seams, optional tint, fasteners and serrated edges.
   * opts.saw: 'u' serrate the edges parallel to u, 'v' parallel to v, 'both'
   */
  panel(u0, v0, u1, v1, opts = {}) {
    const { tint = 0, rough = 0, metal = 0, fasteners = 0, saw = null, teeth = 6, amp = 0.004, seam = {} } = opts;
    if (tint !== 0) {
      const a = this.albedo.getContext('2d');
      a.fillStyle = tint > 0 ? `rgba(255,255,255,${tint})` : `rgba(0,0,0,${-tint})`;
      a.fillRect(this.X(u0), this.Y(v1), this.X(u1) - this.X(u0), this.Y(v0) - this.Y(v1));
    }
    if (rough !== 0) {
      const r = this.rough.getContext('2d');
      r.fillStyle = rough > 0 ? `rgba(255,255,255,${rough})` : `rgba(0,0,0,${-rough})`;
      r.fillRect(this.X(u0), this.Y(v1), this.X(u1) - this.X(u0), this.Y(v0) - this.Y(v1));
    }
    if (metal !== 0) {
      const m = this.metal.getContext('2d');
      m.fillStyle = metal > 0 ? `rgba(255,255,255,${metal})` : `rgba(0,0,0,${-metal})`;
      m.fillRect(this.X(u0), this.Y(v1), this.X(u1) - this.X(u0), this.Y(v0) - this.Y(v1));
    }
    const edges = [
      [[u0, v0], [u1, v0], 'u'],
      [[u1, v0], [u1, v1], 'v'],
      [[u1, v1], [u0, v1], 'u'],
      [[u0, v1], [u0, v0], 'v'],
    ];
    for (const [a, b, dir] of edges) {
      if (saw === 'both' || saw === dir) this.sawtoothSeam(a[0], a[1], b[0], b[1], teeth, amp, seam);
      else this.seam(a[0], a[1], b[0], b[1], seam);
    }
    if (fasteners > 0) {
      const inset = 0.0025;
      this.fastenerLine(u0 + inset, v0 + inset, u1 - inset, v0 + inset, fasteners);
      this.fastenerLine(u1 - inset, v0 + inset, u1 - inset, v1 - inset, fasteners);
      this.fastenerLine(u1 - inset, v1 - inset, u0 + inset, v1 - inset, fasteners);
      this.fastenerLine(u0 + inset, v1 - inset, u0 + inset, v0 + inset, fasteners);
    }
  }

  /** Line of flush fasteners (small dimples) along a UV segment; spacing in px. */
  fastenerLine(u0, v0, u1, v1, spacingPx = 14, radius = 1.6) {
    const hc = this.height.getContext('2d');
    const a = this.albedo.getContext('2d');
    const r = this.rough.getContext('2d');
    const x0 = this.X(u0), y0 = this.Y(v0), x1 = this.X(u1), y1 = this.Y(v1);
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.floor(len / spacingPx));
    for (let i = 0; i <= n; i++) {
      const t = n === 0 ? 0.5 : i / n;
      const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      const g = hc.createRadialGradient(x, y, 0, x, y, radius);
      g.addColorStop(0, 'rgba(0,0,0,0.55)');
      g.addColorStop(0.6, 'rgba(0,0,0,0.25)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      hc.fillStyle = g;
      hc.beginPath(); hc.arc(x, y, radius, 0, Math.PI * 2); hc.fill();
      a.fillStyle = 'rgba(0,0,0,0.12)';
      a.beginPath(); a.arc(x, y, radius * 0.7, 0, Math.PI * 2); a.fill();
      r.fillStyle = 'rgba(0,0,0,0.25)';
      r.beginPath(); r.arc(x, y, radius * 0.7, 0, Math.PI * 2); r.fill();
    }
  }

  /** Rivet line (slightly raised domes). */
  rivetLine(u0, v0, u1, v1, spacingPx = 8, radius = 1.1) {
    const hc = this.height.getContext('2d');
    const x0 = this.X(u0), y0 = this.Y(v0), x1 = this.X(u1), y1 = this.Y(v1);
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.floor(len / spacingPx));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      const g = hc.createRadialGradient(x, y, 0, x, y, radius);
      g.addColorStop(0, 'rgba(255,255,255,0.5)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      hc.fillStyle = g;
      hc.beginPath(); hc.arc(x, y, radius, 0, Math.PI * 2); hc.fill();
    }
  }

  /** Soft elliptical stain (heat, grime, hydraulic residue). Radii in UV units. */
  stain(u, v, ru, rv, color, alpha = 0.3, roughDelta = 0, metalDelta = 0) {
    const a = this.albedo.getContext('2d');
    const x = this.X(u), y = this.Y(v);
    const rx = ru * this.w, ry = rv * this.h;
    const paint = (ctx, col, alp) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(rx, ry);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, rgba(col, alp));
      g.addColorStop(0.55, rgba(col, alp * 0.45));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    paint(a, color, alpha);
    if (roughDelta !== 0) paint(this.rough.getContext('2d'), roughDelta > 0 ? '#fff' : '#000', Math.abs(roughDelta));
    if (metalDelta !== 0) paint(this.metal.getContext('2d'), metalDelta > 0 ? '#fff' : '#000', Math.abs(metalDelta));
  }

  /** Directional streak (exhaust soot, fluid run) from (u0,v0) to (u1,v1). */
  streak(u0, v0, u1, v1, widthPx, color, alpha = 0.25) {
    const a = this.albedo.getContext('2d');
    const x0 = this.X(u0), y0 = this.Y(v0), x1 = this.X(u1), y1 = this.Y(v1);
    const g = a.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, rgba(color, alpha));
    g.addColorStop(1, rgba(color, 0));
    a.save();
    a.strokeStyle = g;
    a.lineWidth = widthPx;
    a.lineCap = 'round';
    a.filter = `blur(${Math.max(1, widthPx * 0.35)}px)`;
    a.beginPath(); a.moveTo(x0, y0); a.lineTo(x1, y1); a.stroke();
    a.restore();
  }

  /** Small louvered vent: dark slots in albedo + grooves in height. */
  vent(u0, v0, u1, v1, slots = 5, alongU = true) {
    const hc = this.height.getContext('2d');
    const a = this.albedo.getContext('2d');
    const x0 = this.X(u0), y1 = this.Y(v0), x1 = this.X(u1), y0 = this.Y(v1);
    const w = x1 - x0, h = y1 - y0;
    for (let i = 0; i < slots; i++) {
      const t = (i + 0.5) / slots;
      if (alongU) {
        const y = y0 + h * t;
        hc.fillStyle = 'rgba(0,0,0,0.7)'; hc.fillRect(x0, y - 0.8, w, 1.6);
        a.fillStyle = 'rgba(0,0,0,0.55)'; a.fillRect(x0, y - 0.8, w, 1.6);
      } else {
        const x = x0 + w * t;
        hc.fillStyle = 'rgba(0,0,0,0.7)'; hc.fillRect(x - 0.8, y0, 1.6, h);
        a.fillStyle = 'rgba(0,0,0,0.55)'; a.fillRect(x - 0.8, y0, 1.6, h);
      }
    }
    this.seam(u0, v0, u1, v0, { tape: 0, width: 1 });
    this.seam(u1, v0, u1, v1, { tape: 0, width: 1 });
    this.seam(u1, v1, u0, v1, { tape: 0, width: 1 });
    this.seam(u0, v1, u0, v0, { tape: 0, width: 1 });
  }

  /** Filled polygon tint (for irregular panels), pts as [u,v]. */
  fillPoly(pts, color, alpha, target = 'albedo') {
    const ctx = this[target].getContext('2d');
    this._path(ctx, pts);
    ctx.closePath();
    ctx.fillStyle = rgba(color, alpha);
    ctx.fill();
  }

  bake({ normalStrength = 2.2, aoStrength = 0.55, aoBlur = 3, anisotropy = 8 } = {}) {
    const normalCanvas = heightToNormal(this.height, normalStrength);
    // AO: blurred seam mask darkens the coating around panel transitions
    const blurred = blurCanvas(this.seamMask, aoBlur);
    const ao = makeCanvas(this.w, this.h);
    const actx = ao.getContext('2d');
    actx.fillStyle = '#fff';
    actx.fillRect(0, 0, this.w, this.h);
    actx.globalCompositeOperation = 'difference';
    actx.globalAlpha = aoStrength;
    actx.drawImage(blurred, 0, 0);
    actx.globalCompositeOperation = 'source-over';
    actx.globalAlpha = 1;
    noiseOverlay(actx, 2.5, 0.10, 'multiply');

    const map = canvasTexture(this.albedo, { srgb: true, anisotropy });
    const normalMap = canvasTexture(normalCanvas, { anisotropy });
    const roughnessMap = canvasTexture(this.rough, { anisotropy });
    const metalnessMap = canvasTexture(this.metal, { anisotropy });
    const aoMap = canvasTexture(ao, { anisotropy });
    aoMap.channel = 0;
    return { map, normalMap, roughnessMap, metalnessMap, aoMap };
  }
}

/* -------------------------------------------------------------------------- */
/* Small specialised textures                                                 */
/* -------------------------------------------------------------------------- */

/** 1D-ish heat tint gradient (straw -> bronze -> violet -> blue) for titanium near the nozzle. */
export function heatTintTexture(w = 256, h = 16) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0.0, '#5e6164');
  g.addColorStop(0.45, '#5c5b58');
  g.addColorStop(0.62, '#6e6250');
  g.addColorStop(0.74, '#5e5058');
  g.addColorStop(0.86, '#484c5e');
  g.addColorStop(1.0, '#3a3d44');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  noiseOverlay(ctx, 0.5, 0.35, 'overlay');
  return canvasTexture(c, { srgb: true, repeat: true });
}

/** Brushed metal roughness + normal set. */
export function brushedMetalTextures(size = 512, direction = 'u') {
  const rough = makeCanvas(size, size);
  const rctx = rough.getContext('2d');
  rctx.fillStyle = gray(0.38);
  rctx.fillRect(0, 0, size, size);
  const height = makeCanvas(size, size);
  const hctx = height.getContext('2d');
  hctx.fillStyle = gray(0.5);
  hctx.fillRect(0, 0, size, size);
  for (let i = 0; i < size * 1.5; i++) {
    const p = Math.random() * size;
    const alpha = Math.random() * 0.12;
    const len = size;
    rctx.strokeStyle = Math.random() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    hctx.strokeStyle = Math.random() > 0.5 ? `rgba(255,255,255,${alpha * 0.6})` : `rgba(0,0,0,${alpha * 0.6})`;
    rctx.lineWidth = hctx.lineWidth = 1;
    for (const ctx of [rctx, hctx]) {
      ctx.beginPath();
      if (direction === 'u') { ctx.moveTo(0, p); ctx.lineTo(len, p + (Math.random() - 0.5) * 2); }
      else { ctx.moveTo(p, 0); ctx.lineTo(p + (Math.random() - 0.5) * 2, len); }
      ctx.stroke();
    }
  }
  return {
    roughnessMap: canvasTexture(rough, { repeat: true }),
    normalMap: canvasTexture(heightToNormal(height, 1.2), { repeat: true }),
  };
}

/** Tire textures: sidewall albedo with subtle lettering, tread normal map. */
export function tireTextures() {
  const size = 512;
  const alb = makeCanvas(size, size);
  const a = alb.getContext('2d');
  a.fillStyle = '#121213';
  a.fillRect(0, 0, size, size);
  noiseOverlay(a, 1.2, 0.18, 'overlay');
  noiseOverlay(a, 0.25, 0.12, 'soft-light');
  // tread grooves (circumferential) in the middle band of v
  const height = makeCanvas(size, size);
  const h = height.getContext('2d');
  h.fillStyle = gray(0.5);
  h.fillRect(0, 0, size, size);
  const bands = [0.36, 0.44, 0.5, 0.56, 0.64];
  for (const b of bands) {
    h.fillStyle = 'rgba(0,0,0,0.9)';
    h.fillRect(0, b * size - 5, size, 10);
    a.fillStyle = 'rgba(0,0,0,0.5)';
    a.fillRect(0, b * size - 5, size, 10);
  }
  // sidewall lettering (embossed)
  h.font = 'bold 22px sans-serif';
  h.textAlign = 'center';
  h.fillStyle = 'rgba(255,255,255,0.35)';
  a.font = 'bold 22px sans-serif';
  a.textAlign = 'center';
  a.fillStyle = 'rgba(255,255,255,0.05)';
  for (let i = 0; i < 4; i++) {
    const x = (i + 0.5) * (size / 4);
    h.fillText('27x8.75-14.5', x, size * 0.16);
    a.fillText('27x8.75-14.5', x, size * 0.16);
    h.fillText('MIL-T-5041', x, size * 0.86);
    a.fillText('MIL-T-5041', x, size * 0.86);
  }
  noiseOverlay(h, 0.6, 0.25, 'overlay');
  const rough = makeCanvas(size, size);
  const r = rough.getContext('2d');
  r.fillStyle = gray(0.88);
  r.fillRect(0, 0, size, size);
  noiseOverlay(r, 1.5, 0.3, 'overlay');
  return {
    map: canvasTexture(alb, { srgb: true, repeat: true }),
    normalMap: canvasTexture(heightToNormal(height, 1.6), { repeat: true }),
    roughnessMap: canvasTexture(rough, { repeat: true }),
  };
}
