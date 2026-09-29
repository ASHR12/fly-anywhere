import * as THREE from 'three';
import { heatTintTexture, brushedMetalTextures, tireTextures, makeCanvas, canvasTexture, noiseOverlay, gray } from '../utils/textures.js';

/**
 * Central PBR material library. Materials that react to aircraft state
 * (engine glow, cockpit power) expose setters so the animation layer stays
 * ignorant of shader details.
 */
export class Materials {
  constructor() {
    const brushed = brushedMetalTextures(512, 'u');
    const brushedV = brushedMetalTextures(512, 'v');
    const heat = heatTintTexture();
    const tire = tireTextures();

    /** Skin materials are created per part from painted maps. */
    this.skinMaterials = [];

    // Game build: plain alpha blending instead of transmission (transmission
    // costs a second scene render per frame, which the night scene cannot afford).
    this.canopy = new THREE.MeshPhysicalMaterial({
      name: 'canopy',
      color: 0x1a2028,
      metalness: 0,
      roughness: 0.22,
      opacity: 0.32,
      specularIntensity: 0.5,
      specularColor: new THREE.Color(1.0, 0.93, 0.78),
      clearcoat: 0.6,
      clearcoatRoughness: 0.2,
      envMapIntensity: 0.9,
      transparent: true,
      side: THREE.FrontSide,
      depthWrite: false,
    });

    this.canopyFrame = new THREE.MeshPhysicalMaterial({
      name: 'canopyFrame', color: 0x3a3e43, metalness: 0.25, roughness: 0.5, clearcoat: 0.2, clearcoatRoughness: 0.5, side: THREE.DoubleSide,
    });

    this.cockpitDark = new THREE.MeshStandardMaterial({ name: 'cockpitDark', color: 0x1c1e21, roughness: 0.85, metalness: 0.08 });
    this.cockpitPanel = new THREE.MeshStandardMaterial({ name: 'cockpitPanel', color: 0x24272b, roughness: 0.7, metalness: 0.15 });
    this.seatCushion = new THREE.MeshStandardMaterial({ name: 'seatCushion', color: 0x22251f, roughness: 0.97, metalness: 0 });
    this.seatFrame = new THREE.MeshStandardMaterial({ name: 'seatFrame', color: 0x33363a, roughness: 0.6, metalness: 0.5, envMapIntensity: 0.5 });
    this.harness = new THREE.MeshStandardMaterial({ name: 'harness', color: 0x5d6259, roughness: 0.9, metalness: 0 });
    this.switchMetal = new THREE.MeshStandardMaterial({ name: 'switchMetal', color: 0xb8bbbe, roughness: 0.35, metalness: 0.9 });

    // Panoramic cockpit display (emissive map is a drawn tactical page)
    const pcd = makeDisplayTexture();
    this.display = new THREE.MeshStandardMaterial({
      name: 'display', color: 0x05070a, roughness: 0.18, metalness: 0.1,
      emissive: 0xffffff, emissiveMap: pcd, emissiveIntensity: 0,
    });
    this.displayGlass = new THREE.MeshPhysicalMaterial({ name: 'displayGlass', color: 0x000000, roughness: 0.05, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, transparent: true, opacity: 0.18, envMapIntensity: 1.5 });
    this.cockpitLight = new THREE.MeshStandardMaterial({ name: 'cockpitLight', color: 0x0a0c10, emissive: 0x9fc9ff, emissiveIntensity: 0 });

    // Metals
    this.titanium = new THREE.MeshStandardMaterial({
      name: 'titanium', color: 0x8b8f93, metalness: 0.95, roughness: 0.42,
      roughnessMap: brushed.roughnessMap, normalMap: brushed.normalMap, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.1,
    });
    this.nozzlePetal = new THREE.MeshStandardMaterial({
      name: 'nozzlePetal', color: 0xb9bcc0, map: heat, metalness: 0.85, roughness: 0.52,
      roughnessMap: brushedV.roughnessMap, normalMap: brushedV.normalMap, normalScale: new THREE.Vector2(0.4, 0.4), envMapIntensity: 0.65,
    });
    this.nozzleInner = new THREE.MeshStandardMaterial({
      name: 'nozzleInner', color: 0x2c2d2f, metalness: 0.85, roughness: 0.62, side: THREE.DoubleSide, envMapIntensity: 0.18,
      emissive: new THREE.Color(0xff5a12), emissiveIntensity: 0,
    });
    this.turbine = new THREE.MeshStandardMaterial({
      name: 'turbine', color: 0x3b3d40, metalness: 0.9, roughness: 0.5, envMapIntensity: 0.15,
      emissive: new THREE.Color(0xff4a08), emissiveIntensity: 0,
    });
    // the instanced turbine blades' own copy (an InstancedMesh and plain meshes sharing one material make the renderer
    // re-fetch its program on every swap); `setEngineGlow` drives both
    this.turbineBlades = this.turbine.clone(); this.turbineBlades.name = 'turbineBlades';
    this.heatShield = new THREE.MeshStandardMaterial({
      name: 'heatShield', color: 0x5a5d61, metalness: 0.85, roughness: 0.55,
      roughnessMap: brushed.roughnessMap, envMapIntensity: 0.9,
    });
    this.steelPolished = new THREE.MeshStandardMaterial({ name: 'steelPolished', color: 0xb8bcc0, metalness: 1, roughness: 0.3, envMapIntensity: 0.55 });
    this.steelDull = new THREE.MeshStandardMaterial({ name: 'steelDull', color: 0x8d9094, metalness: 0.9, roughness: 0.5, roughnessMap: brushed.roughnessMap, envMapIntensity: 0.7 });
    this.gearPaint = new THREE.MeshPhysicalMaterial({ name: 'gearPaint', color: 0xa6aaae, metalness: 0.05, roughness: 0.4, clearcoat: 0.3, clearcoatRoughness: 0.35, envMapIntensity: 0.7 });
    this.bayInterior = new THREE.MeshStandardMaterial({ name: 'bayInterior', color: 0x8e9296, metalness: 0.25, roughness: 0.68, envMapIntensity: 0.5 });
    this.bayStructure = new THREE.MeshStandardMaterial({ name: 'bayStructure', color: 0x7f838a, metalness: 0.55, roughness: 0.55, envMapIntensity: 0.5 });
    this.hydraulic = new THREE.MeshStandardMaterial({ name: 'hydraulic', color: 0x2b2d30, metalness: 0.45, roughness: 0.55 });
    this.hose = new THREE.MeshStandardMaterial({ name: 'hose', color: 0x1e2022, metalness: 0.05, roughness: 0.8 });
    this.fitting = new THREE.MeshStandardMaterial({ name: 'fitting', color: 0x9aa0c2, metalness: 0.9, roughness: 0.3 });
    this.rubber = new THREE.MeshStandardMaterial({
      name: 'rubber', color: 0xffffff, map: tire.map, roughnessMap: tire.roughnessMap, normalMap: tire.normalMap,
      normalScale: new THREE.Vector2(0.8, 0.8), roughness: 1, metalness: 0,
    });
    this.wheelHub = new THREE.MeshPhysicalMaterial({ name: 'wheelHub', color: 0x9a9ea3, metalness: 0.15, roughness: 0.45, clearcoat: 0.2, clearcoatRoughness: 0.35, envMapIntensity: 0.6 });
    this.brakeDisc = new THREE.MeshStandardMaterial({ name: 'brakeDisc', color: 0x4c4e51, metalness: 0.9, roughness: 0.55, roughnessMap: brushed.roughnessMap });
    this.brakeCaliper = new THREE.MeshStandardMaterial({ name: 'brakeCaliper', color: 0x6d5a3f, metalness: 0.6, roughness: 0.6 });

    this.ductInterior = new THREE.MeshStandardMaterial({
      name: 'ductInterior', color: 0xffffff, map: makeDuctGradient(), roughness: 0.55, metalness: 0.15, side: THREE.BackSide,
    });
    this.fanBlade = new THREE.MeshStandardMaterial({ name: 'fanBlade', color: 0x8f949a, metalness: 0.95, roughness: 0.3, side: THREE.DoubleSide });
    this.spinner = new THREE.MeshStandardMaterial({ name: 'spinner', color: 0x6d7175, metalness: 0.9, roughness: 0.4 });

    this.sensorGlass = new THREE.MeshPhysicalMaterial({
      name: 'sensorGlass', color: 0x0a1018, metalness: 0, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02,
      specularColor: new THREE.Color(0.75, 0.85, 1.0), envMapIntensity: 1.3,
    });
    this.dasGlass = new THREE.MeshPhysicalMaterial({
      name: 'dasGlass', color: 0x14100c, metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.03,
      specularColor: new THREE.Color(1.0, 0.85, 0.6), envMapIntensity: 1.2,
    });
    this.formationLight = new THREE.MeshStandardMaterial({ name: 'formationLight', color: 0x2b3a33, emissive: new THREE.Color(0x7dffc4), emissiveIntensity: 0, roughness: 0.4 });
    this.navRed = new THREE.MeshStandardMaterial({ name: 'navRed', color: 0x3a0a0a, emissive: new THREE.Color(0xff2a1a), emissiveIntensity: 0, roughness: 0.2 });
    this.navGreen = new THREE.MeshStandardMaterial({ name: 'navGreen', color: 0x0a3a14, emissive: new THREE.Color(0x2aff6a), emissiveIntensity: 0, roughness: 0.2 });
    this.navWhite = new THREE.MeshStandardMaterial({ name: 'navWhite', color: 0x3a3a3a, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0, roughness: 0.2 });
    // the lights' glows: additive sprites at the wingtip lamps and the anti-collision beacons (Details.js), so the
    // lights read as lights from the chase camera and beyond — the lens meshes are centimetres. `syncLights` follows
    // the lens materials' emissive intensity (the Player's strobe / beacon rhythm) and the daylight (smaller, dimmer by day)
    const glowTex = glowTexture();
    const glow = (name, r, g, b) => new THREE.SpriteMaterial({ name, map: glowTex, color: new THREE.Color(r, g, b), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    this.navGlowRed = glow('navGlowRed', 1.0, 0.18, 0.1); this.navGlowGreen = glow('navGlowGreen', 0.2, 1.0, 0.42); this.navGlowWhite = glow('navGlowWhite', 1.0, 0.98, 0.94);
    this.navGlows = [[this.navGlowRed, this.navRed, 0.12], [this.navGlowGreen, this.navGreen, 0.12], [this.navGlowWhite, this.navWhite, 0.06]];
    this.lightSprites = []; this._glowDay = -1;
    this.daylight = 0;

    // Weapons
    this.missileBody = new THREE.MeshPhysicalMaterial({ name: 'missileBody', color: 0xbfc3c6, metalness: 0.1, roughness: 0.45, clearcoat: 0.2, clearcoatRoughness: 0.4 });
    this.missileRadome = new THREE.MeshStandardMaterial({ name: 'missileRadome', color: 0x2e3032, roughness: 0.5, metalness: 0.05 });
    this.missileStripe = new THREE.MeshStandardMaterial({ name: 'missileStripe', color: 0x7a5a1e, roughness: 0.5 });
    this.bombBody = new THREE.MeshStandardMaterial({ name: 'bombBody', color: 0x4c5a40, roughness: 0.72, metalness: 0.05 });
    this.bombBand = new THREE.MeshStandardMaterial({ name: 'bombBand', color: 0xd9b642, roughness: 0.6 });
    this.bombTail = new THREE.MeshStandardMaterial({ name: 'bombTail', color: 0x6c7072, roughness: 0.6, metalness: 0.3 });
    this.rack = new THREE.MeshStandardMaterial({ name: 'rack', color: 0x9b9fa3, roughness: 0.5, metalness: 0.6 });

    this.blackMatte = new THREE.MeshStandardMaterial({ name: 'blackMatte', color: 0x101214, roughness: 0.9, metalness: 0 });
    this.darkPanel = new THREE.MeshStandardMaterial({ name: 'darkPanel', color: 0x2a2d31, roughness: 0.65, metalness: 0.3 });
    this.fastener = new THREE.MeshStandardMaterial({ name: 'fastener', color: 0x55595e, roughness: 0.45, metalness: 0.7 });

    this._emissiveTargets = [];
  }

  /**
   * Radar-absorbent coating material from painted maps. The values here are the night look (tuned against a black sky
   * under the hero rig); `setDaylight` lifts the coat toward its daylight grey, opens the clearcoat and the sky
   * reflection and sharpens the panel lines when a day preset is on.
   */
  skin(maps, opts = {}) {
    const m = new THREE.MeshPhysicalMaterial({
      name: opts.name || 'skin',
      color: 0xffffff,
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(opts.normalScale ?? 0.7, opts.normalScale ?? 0.7),
      roughnessMap: maps.roughnessMap,
      roughness: 1,
      metalnessMap: maps.metalnessMap,
      metalness: 1,
      aoMap: maps.aoMap,
      aoMapIntensity: 0.9,
      clearcoat: opts.clearcoat ?? 0.05,
      clearcoatRoughness: 0.65,
      envMapIntensity: opts.envMapIntensity ?? 0.55,
      side: opts.side ?? THREE.FrontSide,
      specularIntensity: 0.45,
    });
    m.userData.night = { normalScale: opts.normalScale ?? 0.7, clearcoat: opts.clearcoat ?? 0.05, envMapIntensity: opts.envMapIntensity ?? 0.55, map: maps.map };
    this.skinMaterials.push(m);
    if (this.daylight) this.setDaylight(this.daylight);
    return m;
  }

  /**
   * Day ↔ night look of the airframe (`k` 0 = night preset, 1 = day; called by the world's `AircraftFx` when the
   * time-of-day preset changes). Every value is a material property or a texture swap: nothing recompiles; exposure
   * and bloom stay the preset's.
   *
   * Why the jet read as a black cutout by day: the skin painters name the coat 0x484d54 (a Have-Glass grey, linear
   * ≈ 0.07), but `rgba()` in utils/textures.js writes a Color's *linear* components as canvas bytes into a map that
   * is then flagged sRGB, so the baked albedo comes out at sRGB ≈ (17, 18, 20) — linear ≈ 0.006, ten times too dark
   * (and the light-grey intake ducts painted on the same map come out mid grey). The night look (hero rig, moon) was
   * tuned on that map, so it stays as it is; by day the skin swaps to a re-encoded copy of the same map (`dayAlbedo`:
   * every byte pushed through the linear → sRGB curve once, which is exactly the step the painter skipped), so the
   * coat, the panel tints, the tape bands, the stains and the duct interiors all come out at the greys the painters
   * named — a flat multiplier alone would blow the light ducts out into a glare instead (a × 2.6 on top lifts the
   * named 0x484d54 to the mid grey the jet shows by day, and keeps the ducts at ≤ 1). Day also opens a light clearcoat and
   * the sky reflection for the sheen on the leading edges and the spine, brings the panel lines and the per-panel
   * roughness breaks up (normal scale × 1.5), and turns the canopy into tinted glass reflecting the sky rather than a
   * dark hole.
   */
  setDaylight(k) {
    const d = THREE.MathUtils.clamp(typeof k === 'object' && k ? (k.night ? 0 : 1) : k, 0, 1);
    this.daylight = d;
    const L = THREE.MathUtils.lerp;
    for (const m of this.skinMaterials) {
      const N = m.userData.night || { normalScale: 0.7, clearcoat: 0.05, envMapIntensity: 0.55, map: m.map };
      m.map = d >= 0.5 ? dayAlbedo(N.map) : N.map;
      m.color.setScalar(L(1, 2.6, d)); // the named coat is a dark grey under the ACES curve: lifted to the mid grey the F-35 shows by day (the light ducts stay ≤ 1)
      m.normalScale.setScalar(L(N.normalScale, N.normalScale * 1.5, d));
      m.clearcoat = L(N.clearcoat, 0.16, d); m.clearcoatRoughness = L(0.65, 0.42, d);
      m.envMapIntensity = L(N.envMapIntensity, 1.3, d);
      m.specularIntensity = L(0.45, 0.6, d);
    }
    const C = this.canopy;
    C.envMapIntensity = L(0.9, 1.9, d); C.opacity = L(0.32, 0.44, d); C.clearcoatRoughness = L(0.2, 0.1, d); C.roughness = L(0.22, 0.14, d);
    C.color.setRGB(L(0.10, 0.16, d), L(0.125, 0.19, d), L(0.157, 0.24, d));
    this.canopyFrame.envMapIntensity = L(1, 1.4, d);
  }

  /**
   * Per frame: the light glow sprites follow their lens materials' emissive intensity (the strobe / beacon rhythm the
   * Player writes) — dimmer and smaller by day, when a lamp is a bright point rather than a bloom.
   */
  syncLights() {
    const day = this.daylight;
    for (const [g, lens, k] of this.navGlows) {
      const e = lens.emissiveIntensity;
      g.opacity = Math.min(1, e * k * (1 - 0.4 * day));
    }
    if (this._glowDay !== day) { this._glowDay = day; for (const s of this.lightSprites) s.scale.setScalar(s.userData.size * (1 - 0.25 * day)); }
  }
  /** Register a light glow sprite (Details.js) so `syncLights` can size it with the daylight. */
  addLightSprite(sprite, size) { sprite.userData.size = size; sprite.scale.setScalar(size); this.lightSprites.push(sprite); this._glowDay = -1; return sprite; }

  /** Engine glow 0..1 drives internal emissive materials and the hot section colour. */
  setEngineGlow(glow) {
    const g = THREE.MathUtils.clamp(glow, 0, 1);
    const c = this.turbine.emissive;
    c.setRGB(1.0, THREE.MathUtils.lerp(0.18, 0.55, g), THREE.MathUtils.lerp(0.03, 0.25, g));
    this.turbine.emissiveIntensity = g * g * 2.4;
    this.turbineBlades.emissive.copy(c); this.turbineBlades.emissiveIntensity = this.turbine.emissiveIntensity;
    this.nozzleInner.emissive.copy(c);
    this.nozzleInner.emissiveIntensity = g * g * 0.9;
  }

  /** Cockpit electrical power 0..1 */
  setCockpitPower(p) {
    this.display.emissiveIntensity = p * 1.15;
    this.cockpitLight.emissiveIntensity = p * 0.9;
    this.formationLight.emissiveIntensity = p * 0.35;
    this.navRed.emissiveIntensity = p * 2.5;
    this.navGreen.emissiveIntensity = p * 2.5;
    this.navWhite.emissiveIntensity = p * 2.0;
  }

  setEnvironment(envMap) {
    // Materials pick scene.environment automatically; kept for explicit overrides.
    this.envMap = envMap;
  }
}

/**
 * The daylight copy of a baked skin albedo: the same canvas with every byte pushed through the linear → sRGB curve
 * (see `Materials.setDaylight` for why). Built once per map (the fuselage and its boom tips share one), a 1024² map
 * takes ~10 ms; the night texture is left untouched.
 */
const _dayMaps = new Map();
let _srgbLut = null;
function dayAlbedo(tex) {
  if (!tex || !tex.image) return tex;
  let d = _dayMaps.get(tex); if (d) return d;
  if (!_srgbLut) {
    _srgbLut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) { const v = i / 255; _srgbLut[i] = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)); }
  }
  const src = tex.image, w = src.width, h = src.height;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h), px = img.data, lut = _srgbLut;
  for (let i = 0; i < px.length; i += 4) { px[i] = lut[px[i]]; px[i + 1] = lut[px[i + 1]]; px[i + 2] = lut[px[i + 2]]; }
  ctx.putImageData(img, 0, 0);
  d = canvasTexture(c, { srgb: true, anisotropy: tex.anisotropy, flipY: tex.flipY });
  d.wrapS = tex.wrapS; d.wrapT = tex.wrapT; d.name = (tex.name || 'skin') + '.day';
  _dayMaps.set(tex, d);
  return d;
}

/** Soft radial glow for the light sprites (64 px, cached). */
let _glowTex = null;
function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = makeCanvas(64, 64), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  _glowTex = canvasTexture(c); return _glowTex;
}

function makeDuctGradient() {
  const c = makeCanvas(64, 512);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#23262a');
  g.addColorStop(0.35, '#5a5f66');
  g.addColorStop(1, '#a9aeb4');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 512);
  noiseOverlay(ctx, 0.5, 0.25, 'overlay');
  return canvasTexture(c, { srgb: true });
}

/** Draws the F-35 panoramic cockpit display (PCD) tactical page. */
function makeDisplayTexture() {
  const w = 1024, h = 400;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#04070b';
  ctx.fillRect(0, 0, w, h);
  const panels = [
    [8, 8, 496, 384],
    [520, 8, 496, 184],
    [520, 208, 244, 184],
    [772, 208, 244, 184],
  ];
  for (const [x, y, pw, ph] of panels) {
    ctx.strokeStyle = 'rgba(120,180,230,0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, pw, ph);
    ctx.fillStyle = 'rgba(20,50,90,0.25)';
    ctx.fillRect(x, y, pw, ph);
  }
  // tactical situation display: range rings + ownship
  const cx = 256, cy = 230;
  ctx.strokeStyle = 'rgba(140,200,255,0.45)';
  ctx.lineWidth = 1;
  for (const r of [60, 120, 180]) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(cx - 190, cy); ctx.lineTo(cx + 190, cy); ctx.moveTo(cx, cy - 190); ctx.lineTo(cx, cy + 190); ctx.stroke();
  ctx.fillStyle = 'rgba(140,220,255,0.9)';
  ctx.beginPath(); ctx.moveTo(cx, cy - 10); ctx.lineTo(cx + 7, cy + 8); ctx.lineTo(cx - 7, cy + 8); ctx.closePath(); ctx.fill();
  for (let i = 0; i < 9; i++) {
    const a = Math.random() * Math.PI * 2, r = 40 + Math.random() * 140;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,90,80,0.9)' : 'rgba(120,255,150,0.85)';
    ctx.fillRect(cx + Math.cos(a) * r - 3, cy + Math.sin(a) * r - 3, 6, 6);
  }
  ctx.fillStyle = 'rgba(180,220,255,0.85)';
  ctx.font = '16px monospace';
  ctx.fillText('TSD 1   40NM', 20, 30);
  ctx.fillText('FUEL 08240   BINGO 03000', 532, 32);
  ctx.fillText('ENG  N2 000%  FF 0000', 532, 56);
  ctx.fillText('EGT  0000C   OIL 000', 532, 80);
  ctx.fillText('HYD A 3000  HYD B 3000', 532, 104);
  ctx.fillText('ELEC  NORM   ECS NORM', 532, 128);
  ctx.fillText('CNI', 532, 232);
  ctx.fillText('STORES', 784, 232);
  // stores page mini aircraft
  ctx.strokeStyle = 'rgba(160,220,255,0.7)';
  ctx.beginPath();
  ctx.moveTo(894, 260); ctx.lineTo(930, 350); ctx.lineTo(858, 350); ctx.closePath(); ctx.stroke();
  ctx.fillStyle = 'rgba(120,255,150,0.85)';
  ctx.fillRect(876, 330, 10, 8); ctx.fillRect(902, 330, 10, 8);
  // bar graphs
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = 'rgba(120,200,255,0.5)';
    ctx.fillRect(540 + i * 18, 372 - Math.random() * 60, 10, 12);
  }
  noiseOverlay(ctx, 0.5, 0.06, 'overlay');
  return canvasTexture(c, { srgb: true });
}

export { gray, dayAlbedo };
