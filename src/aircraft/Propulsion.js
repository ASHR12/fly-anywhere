import * as THREE from 'three';
import { SPEC, sz } from './spec.js';
import { fuselageKeysAt, KEY } from './Fuselage.js';
import { roundedProfile, loftRings, mirrorX, setShadow, symmetricRing } from '../utils/geometry.js';
import { PanelPainter } from '../utils/textures.js';
import { flameVertex, flameFragment, particleVertex, particleFragment } from '../shaders/exhaust.js';

const I = SPEC.intake;
const NZ = SPEC.nozzle;

/* -------------------------------------------------------------------------- */
/* Intakes                                                                    */
/* -------------------------------------------------------------------------- */

/** x on the fuselage ring (port side) where the surface crosses y (below the chine). */
function ringXAtY(ring, y) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (a.x < 0 || b.x < 0) continue;
    if ((a.y - y) * (b.y - y) <= 0 && a.y !== b.y) {
      const t = (y - a.y) / (b.y - a.y);
      const x = a.x + (b.x - a.x) * t;
      if (best === null || x > best) best = x;
    }
  }
  return best ?? 1.0;
}

function paintCowl() {
  const P = new PanelPainter(1024, 512, { baseColor: 0x484d54, baseRoughness: 0.64, baseMetal: 0.10 });
  // inner duct wall region (u >= 0.5) painted light grey
  P.panel(0.5, 0, 1, 1, { tint: 0.62, rough: -0.1, metal: 0.05, seam: { width: 0.01, depth: 0, tape: 0 } });
  P.sawtoothSeam(0.02, 0.62, 0.48, 0.62, 10, 0.004, { width: 1.3, tape: 6 });
  P.seam(0.02, 0.30, 0.48, 0.30, { width: 1.3, tape: 6 });
  P.panel(0.06, 0.34, 0.20, 0.58, { tint: 0.03, fasteners: 12 });
  P.panel(0.24, 0.34, 0.44, 0.58, { tint: -0.02, fasteners: 12 });
  P.fastenerLine(0.02, 0.06, 0.48, 0.06, 12, 1.3);
  return P.bake({ normalStrength: 2.0, aoStrength: 0.4 });
}

export function buildIntakes(materials, fuselageLoft) {
  const group = new THREE.Group();
  group.name = 'intakes';
  const cowlMaps = paintCowl();
  const cowlSkin = materials.skin(cowlMaps, { name: 'cowlSkin' });

  const s0 = I.lipTopS, sEnd = I.endS;
  const slantMax = I.lipBottomS - I.lipTopS;
  const yBot = -0.64;

  const cowlRings = [];
  const stations = [];
  for (let s = s0; s < sEnd - 1e-6; s += 0.16) stations.push(s);
  stations.push(sEnd);

  for (const s of stations) {
    const t = (s - s0) / (sEnd - s0);
    const fk = fuselageKeysAt(s);
    const ring = symmetricRing(fk, 5);
    const Cp = fk[KEY.C];
    const xBot = ringXAtY(ring, yBot);
    // outer mould line of the cowl converges onto the fuselage side aft
    const merge = Math.pow(t, 1.6);
    const xOuter = THREE.MathUtils.lerp(2.02, Cp.x + 0.012, merge);
    const xOuterBot = THREE.MathUtils.lerp(1.94, xBot + 0.012, merge);
    const yTop = Cp.y - 0.02;
    const wall = THREE.MathUtils.lerp(0.012, 0.10, Math.min(1, t * 2.2)); // lip thickness -> wall thickness
    const A_top = { x: Cp.x - 0.03, y: Cp.y + 0.005, r: 0 };
    const P1 = { x: xOuter - 0.05, y: yTop - 0.02, r: 0.15 };
    const P2 = { x: xOuter, y: -0.08, r: 0.5 };
    const P3 = { x: xOuterBot, y: yBot + 0.04, r: 0.2 };
    const A_bot = { x: xBot - 0.03, y: yBot - 0.01, r: 0 };
    const A_botI = { x: xBot - 0.05, y: yBot + wall, r: 0 };
    const P3i = { x: xOuterBot - wall * 0.8, y: yBot + wall + 0.03, r: 0.2 };
    const P2i = { x: xOuter - wall, y: -0.08, r: 0.5 };
    const P1i = { x: xOuter - 0.05 - wall * 0.8, y: yTop - 0.02 - wall, r: 0.15 };
    const A_topI = { x: Cp.x - 0.05, y: Cp.y - wall - 0.01, r: 0 };
    const keys = [A_top, P1, P2, P3, A_bot, A_botI, P3i, P2i, P1i, A_topI];
    const prof = roundedProfile(keys, 4, true);
    // forward-swept lip: the lower part of the ring sits further aft
    const slant = slantMax * Math.pow(Math.max(0, 1 - (s - s0) / 2.1), 1.4);
    cowlRings.push(prof.map((p) => {
      const f = THREE.MathUtils.clamp((yTop - p.y) / (yTop - yBot), 0, 1);
      return new THREE.Vector3(p.x, p.y, sz(s) - slant * f);
    }));
  }
  const cowlGeo = loftRings(cowlRings, { closed: true, v: stations.map((s, i) => i / (stations.length - 1)) });
  const cowlPort = new THREE.Mesh(cowlGeo, cowlSkin);
  cowlPort.name = 'intakeCowlPort';
  setShadow(cowlPort);
  const cowlStar = new THREE.Mesh(mirrorX(cowlGeo), cowlSkin);
  cowlStar.name = 'intakeCowlStar';
  setShadow(cowlStar);
  group.add(cowlPort, cowlStar);

  // Duct: from the cowl end to the fan face, morphing from the intake shape to a circle
  const M = 40;
  const startLoop = ductLoopAt(sEnd, yBot);
  const startPts = resampleLoop(startLoop, M);
  const fanZ = sz(I.fanS);
  const ductRings = [];
  const ductStations = [];
  const nD = 10;
  for (let i = 0; i <= nD; i++) {
    const t = i / nD;
    const s = THREE.MathUtils.lerp(sEnd - 0.05, I.fanS, t);
    ductStations.push(s);
    const e = t * t * (3 - 2 * t);
    ductRings.push(startPts.map((p, j) => {
      const ang = (j / M) * Math.PI * 2;
      // circle points ordered to match the loop's start (top) & direction
      const cx = Math.cos(Math.PI / 2 - ang) * I.fanRadius, cy = Math.sin(Math.PI / 2 - ang) * I.fanRadius;
      return new THREE.Vector3(THREE.MathUtils.lerp(p.x, cx, e), THREE.MathUtils.lerp(p.y, cy, e), sz(s));
    }));
  }
  const ductGeo = loftRings(ductRings, { closed: true, v: ductStations.map((s, i) => i / nD) });
  const ductPort = new THREE.Mesh(ductGeo, materials.ductInterior);
  ductPort.name = 'ductPort';
  const ductStar = new THREE.Mesh(mirrorX(ductGeo), materials.ductInterior);
  group.add(ductPort, ductStar);

  // Fan face (shared by both ducts) with rotating blades and a spinner
  const fan = new THREE.Group();
  fan.name = 'fan';
  fan.position.set(0, 0, fanZ - 0.02);
  const bladeGeo = new THREE.BoxGeometry(0.075, I.fanRadius - 0.16, 0.014);
  bladeGeo.translate(0, (I.fanRadius - 0.16) / 2 + 0.15, 0);
  const blades = new THREE.InstancedMesh(bladeGeo, materials.fanBlade, 24);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < 24; i++) {
    e.set(0, 0.55, (i / 24) * Math.PI * 2, 'ZYX');
    q.setFromEuler(e);
    m4.compose(new THREE.Vector3(), q, new THREE.Vector3(1, 1, 1));
    blades.setMatrixAt(i, m4);
  }
  fan.add(blades);
  const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 20), materials.spinner);
  spinner.rotation.x = Math.PI / 2;
  spinner.position.z = 0.17;
  fan.add(spinner);
  const backplate = new THREE.Mesh(new THREE.CircleGeometry(I.fanRadius + 0.02, 40), materials.blackMatte);
  backplate.position.z = -0.03;
  fan.add(backplate);
  const statorRing = new THREE.Mesh(new THREE.TorusGeometry(I.fanRadius, 0.025, 8, 48), materials.steelDull);
  statorRing.position.z = 0.01;
  group.add(fan, statorRing);
  statorRing.position.z = fanZ;

  return {
    group,
    fan,
    maps: cowlMaps,
    setRPM(rpm, dt) { fan.rotation.z -= rpm * 40 * dt; },
  };
}

/** Closed loop of the intake cross-section at station s (cowl inner wall + fuselage wall). */
function ductLoopAt(s, yBot) {
  const fk = fuselageKeysAt(s);
  const ring = symmetricRing(fk, 5);
  const Cp = fk[KEY.C];
  const xBot = ringXAtY(ring, yBot);
  const xOuter = Cp.x + 0.02;
  const wall = 0.10;
  // inner wall (outer boundary of the duct) - simplified rounded rectangle
  const keys = [
    { x: Cp.x - 0.02, y: Cp.y - wall, r: 0.3 },
    { x: xOuter + 0.4 - wall, y: Cp.y - wall - 0.02, r: 0.3 },
    { x: xOuter + 0.45 - wall, y: -0.1, r: 0.5 },
    { x: xBot + 0.35 - wall, y: yBot + wall, r: 0.3 },
    { x: xBot - 0.02, y: yBot + wall, r: 0.3 },
    { x: xBot - 0.05, y: (yBot + Cp.y) / 2, r: 0.5 },
  ];
  return roundedProfile(keys, 4, true).map((p) => new THREE.Vector2(p.x, p.y));
}

function resampleLoop(loop, M) {
  const lens = [0];
  for (let i = 1; i <= loop.length; i++) lens.push(lens[i - 1] + loop[i % loop.length].distanceTo(loop[i - 1]));
  const total = lens[lens.length - 1];
  const out = [];
  // start at the topmost point to align with the fan circle ordering
  let startIdx = 0;
  for (let i = 1; i < loop.length; i++) if (loop[i].y > loop[startIdx].y) startIdx = i;
  const startLen = lens[startIdx];
  for (let k = 0; k < M; k++) {
    const target = (startLen + (k / M) * total) % total;
    let i = 0;
    while (i < loop.length - 1 && lens[i + 1] < target) i++;
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const t = (target - lens[i]) / Math.max(1e-6, lens[i + 1] - lens[i]);
    out.push(new THREE.Vector2().lerpVectors(a, b, t));
  }
  // ensure clockwise/ccw direction matches the circle (which goes from top towards +x)
  if (out[1].x < out[0].x) out.reverse(), out.unshift(out.pop());
  return out;
}

/* -------------------------------------------------------------------------- */
/* Exhaust nozzle + effects                                                   */
/* -------------------------------------------------------------------------- */

export function buildExhaust(materials) {
  const group = new THREE.Group();
  group.name = 'exhaust';
  const R = NZ.baseRadius;
  const zBase = sz(NZ.petalS0);

  // collar (heat-shielded nozzle fairing)
  const collarLen = NZ.collarS1 - NZ.collarS0;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.015, R + 0.03, collarLen, 48, 1, true), materials.heatShield);
  collar.rotation.x = Math.PI / 2;
  collar.position.z = sz((NZ.collarS0 + NZ.collarS1) / 2);
  setShadow(collar);
  group.add(collar);
  // collar fastener ring
  {
    const n = 60;
    const fg = new THREE.CylinderGeometry(0.008, 0.008, 0.004, 6);
    const inst = new THREE.InstancedMesh(fg, materials.fastener, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      p.set(Math.cos(a) * (R + 0.02), Math.sin(a) * (R + 0.02), sz(NZ.collarS0 + 0.08));
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
      m.compose(p, q, sc);
      inst.setMatrixAt(i, m);
    }
    group.add(inst);
  }

  // petals
  const petals = new THREE.Group();
  petals.name = 'petals';
  petals.position.z = zBase;
  const nP = NZ.petals;
  const L = NZ.petalLen;
  const w0 = (2 * Math.PI * R) / nP;
  const petalShape = (w0, w1, L, tipLen) => {
    const s = new THREE.Shape();
    s.moveTo(-w0 / 2, 0);
    s.lineTo(w0 / 2, 0);
    s.lineTo(w1 / 2, -(L - tipLen));
    s.lineTo(0, -L);
    s.lineTo(-w1 / 2, -(L - tipLen));
    s.closePath();
    return s;
  };
  const outerGeo = new THREE.ExtrudeGeometry(petalShape(w0 * 1.02, w0 * 0.86, L, 0.13), { depth: 0.012, bevelEnabled: false });
  outerGeo.rotateX(Math.PI / 2); // shape xy -> xz (length along -z), thickness along y
  outerGeo.translate(0, 0.0, 0);
  // uv along length for the heat tint
  remapUVAlongZ(outerGeo, 0, -L);
  const innerGeo = new THREE.ExtrudeGeometry(petalShape(w0 * 0.92, w0 * 0.70, L * 0.92, 0.11), { depth: 0.008, bevelEnabled: false });
  innerGeo.rotateX(Math.PI / 2);
  remapUVAlongZ(innerGeo, 0, -L * 0.92);

  const petalPivots = [];
  for (let i = 0; i < nP; i++) {
    const a = (i / nP) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    pivot.rotation.order = 'ZXY'; // convergence tilt (x) is applied in the petal's own tangent frame
    pivot.rotation.z = a - Math.PI / 2; // local +y radial, +x tangent
    const petal = new THREE.Mesh(outerGeo, materials.nozzlePetal);
    petal.castShadow = true;
    pivot.add(petal);
    // hinge knuckle at the base
    const knuckle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, w0 * 0.7, 8), materials.titanium);
    knuckle.rotation.z = Math.PI / 2;
    knuckle.position.y = 0.012;
    pivot.add(knuckle);
    // actuator link (short rod behind the collar)
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 8), materials.steelDull);
    rod.position.set(0, 0.05, 0.16);
    rod.rotation.x = Math.PI / 2 + 0.25;
    pivot.add(rod);
    petals.add(pivot);
    petalPivots.push(pivot);

    const a2 = a + Math.PI / nP;
    const pivot2 = new THREE.Group();
    pivot2.position.set(Math.cos(a2) * (R - 0.016), Math.sin(a2) * (R - 0.016), -0.02);
    pivot2.rotation.order = 'ZXY';
    pivot2.rotation.z = a2 - Math.PI / 2;
    const seal = new THREE.Mesh(innerGeo, materials.titanium);
    pivot2.add(seal);
    petals.add(pivot2);
    petalPivots.push(pivot2);
  }
  group.add(petals);

  // internal geometry: liner, afterburner flame holder, spray bars, turbine
  const liner = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.03, R - 0.10, 1.6, 40, 1, true), materials.nozzleInner);
  liner.rotation.x = Math.PI / 2;
  liner.position.z = zBase + 0.8;
  group.add(liner);
  const liner2 = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.10, R - 0.12, 0.7, 40, 1, true), materials.nozzleInner);
  liner2.rotation.x = Math.PI / 2;
  liner2.position.z = zBase + 1.6 + 0.35;
  group.add(liner2);
  const flameHolder = new THREE.Mesh(new THREE.TorusGeometry(0.40, 0.03, 8, 40), materials.turbine);
  flameHolder.position.z = zBase + 1.25;
  group.add(flameHolder);
  const flameHolder2 = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.025, 8, 32), materials.turbine);
  flameHolder2.position.z = zBase + 1.30;
  group.add(flameHolder2);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, R - 0.14, 0.03), materials.turbine);
    bar.position.set(Math.cos(a) * (R - 0.14) / 2, Math.sin(a) * (R - 0.14) / 2, zBase + 1.28);
    bar.rotation.z = a + Math.PI / 2;
    group.add(bar);
  }
  const turbine = new THREE.Group();
  turbine.position.z = zBase + 1.98;
  const tBladeGeo = new THREE.BoxGeometry(0.045, 0.30, 0.02);
  tBladeGeo.translate(0, 0.32, 0);
  // the blades are instanced: a twin of the turbine material (shared with the plain hub / holders it would otherwise
  // make the renderer re-fetch the program for on every swap); the engine glow drives both through Materials.setEngineGlow
  const tBlades = new THREE.InstancedMesh(tBladeGeo, materials.turbineBlades, 44);
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 44; i++) {
      e.set(0, 0.7, (i / 44) * Math.PI * 2, 'ZYX');
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(), q, new THREE.Vector3(1, 1, 1));
      tBlades.setMatrixAt(i, m);
    }
  }
  turbine.add(tBlades);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.12, 24), materials.turbine);
  hub.rotation.x = Math.PI / 2;
  turbine.add(hub);
  const tBack = new THREE.Mesh(new THREE.CircleGeometry(R - 0.1, 40), materials.blackMatte);
  tBack.position.z = -0.08;
  turbine.add(tBack);
  group.add(turbine);

  /* ------------------------------------------------------------ flame */
  const flameUniforms = {
    uTime: { value: 0 },
    uThrottle: { value: 0 },
    uAfterburner: { value: 0 },
    uLength: { value: 1 },
    uRadius: { value: R - 0.06 },
    uIntensity: { value: 0 },
    uCore: { value: 0 },
    uDay: { value: 0 },
  };
  const makeFlame = (radiusScale, core) => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 40, 24, true);
    g.rotateX(Math.PI / 2);   // axis along z
    g.translate(0, 0, -0.5);  // from 0 to -1 (aft)
    // shared uniform objects: one update drives every flame layer
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: flameUniforms.uTime, uThrottle: flameUniforms.uThrottle, uAfterburner: flameUniforms.uAfterburner,
        uLength: flameUniforms.uLength, uIntensity: flameUniforms.uIntensity, uDay: flameUniforms.uDay,
        uCore: { value: core }, uRadiusScale: { value: radiusScale },
      },
      vertexShader: flameVertex,
      fragmentShader: flameFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      forceSinglePass: true, // additive: one pass for both faces (three's two-pass double-sided transparency re-fetches the program every frame)
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 20;
    return mesh;
  };
  const flameOuter = makeFlame(1.0, 0);
  const flameCore = makeFlame(0.55, 1);
  flameOuter.position.z = zBase - 0.05;
  flameCore.position.z = zBase - 0.02;
  group.add(flameOuter, flameCore);

  /* ------------------------------------------------------------ particles */
  const PCOUNT = 1800;
  const pGeo = new THREE.BufferGeometry();
  const seeds = new Float32Array(PCOUNT * 4);
  const idx = new Float32Array(PCOUNT);
  for (let i = 0; i < PCOUNT; i++) {
    seeds[i * 4] = Math.random();
    seeds[i * 4 + 1] = Math.random() * Math.PI * 2;
    seeds[i * 4 + 2] = Math.random();
    seeds[i * 4 + 3] = Math.random();
    idx[i] = i / PCOUNT;
  }
  pGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PCOUNT * 3), 3));
  pGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  pGeo.setAttribute('aIndex', new THREE.BufferAttribute(idx, 1));
  const pUniforms = {
    uTime: flameUniforms.uTime,
    uThrottle: flameUniforms.uThrottle,
    uAfterburner: flameUniforms.uAfterburner,
    uIntensity: flameUniforms.uIntensity,
    uLength: flameUniforms.uLength,
    uRadius: { value: R - 0.1 },
    uPixelRatio: { value: 1 },
    uCount: { value: 0 },
  };
  const pMat = new THREE.ShaderMaterial({
    uniforms: pUniforms,
    vertexShader: particleVertex,
    fragmentShader: particleFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const particles = new THREE.Points(pGeo, pMat);
  particles.frustumCulled = false;
  particles.position.z = zBase - 0.1;
  particles.renderOrder = 21;
  group.add(particles);

  /* ------------------------------------------------------------ lights */
  const light1 = new THREE.PointLight(0xff8a3a, 0, 9, 2);
  light1.position.set(0, 0, zBase - 0.5);
  const light2 = new THREE.PointLight(0xffb070, 0, 16, 2);
  light2.position.set(0, -0.3, zBase - 3.2);
  group.add(light1, light2);

  const nozzleExitLocal = new THREE.Vector3(0, 0, zBase - 0.02);

  const state = { rpm: 0, throttle: 0, glow: 0, afterburner: 0 };

  function setPetalAngle(thr, rpm) {
    // realistic schedule: open at idle/shutdown, closes towards military power, re-opens in afterburner
    let deg;
    if (rpm < 0.2) deg = 7;
    else if (thr < 0.85) deg = THREE.MathUtils.lerp(7, 21, THREE.MathUtils.smoothstep(thr, 0.15, 0.85));
    else deg = THREE.MathUtils.lerp(21, 5, (thr - 0.85) / 0.15);
    const a = -THREE.MathUtils.degToRad(deg);
    for (const p of petalPivots) p.rotation.x = a;
  }

  return {
    group,
    turbine,
    petals,
    flameUniforms,
    nozzleExitLocal,
    lights: [light1, light2],
    /** Called each frame with the engine state (rpm 0..1, throttle 0..1, glow 0..1) */
    update(dt, time, eng) {
      state.rpm = eng.rpm; state.throttle = eng.throttle; state.glow = eng.glow;
      const ab = THREE.MathUtils.clamp((eng.throttle - 0.82) / 0.18, 0, 1) * eng.glow;
      state.afterburner = ab;
      turbine.rotation.z -= eng.rpm * 48 * dt;
      setPetalAngle(eng.throttle, eng.rpm);
      flameUniforms.uTime.value = time;
      flameUniforms.uThrottle.value = eng.throttle;
      flameUniforms.uAfterburner.value = ab;
      flameUniforms.uIntensity.value = eng.glow;
      const len = THREE.MathUtils.lerp(0.7, 2.8, eng.throttle) + ab * 3.6;
      flameUniforms.uLength.value = len;
      const rScale = THREE.MathUtils.lerp(0.9, 1.0, eng.throttle) * (1 + ab * 0.12);
      flameOuter.scale.set((R - 0.06) * rScale, (R - 0.06) * rScale, len);
      flameCore.scale.set((R - 0.06) * rScale * 0.55, (R - 0.06) * rScale * 0.55, len * 0.92);
      const vis = eng.glow > 0.01;
      flameOuter.visible = flameCore.visible = particles.visible = vis;
      pUniforms.uCount.value = vis ? THREE.MathUtils.lerp(0.12, 1.0, eng.throttle) * Math.min(1, eng.glow * 1.5) : 0;
      // dynamic illumination of surrounding surfaces
      const g = eng.glow;
      const warm = new THREE.Color().setHSL(THREE.MathUtils.lerp(0.06, 0.09, ab), 1.0, THREE.MathUtils.lerp(0.55, 0.78, ab));
      light1.color.copy(warm);
      light2.color.copy(warm);
      light1.intensity = g * g * (1.8 + eng.throttle * 4.5 + ab * 6);
      light2.intensity = g * g * (0.8 + eng.throttle * 3 + ab * 5);
      light2.position.z = zBase - 1.8 - len * 0.35;
      materials.setEngineGlow(g * (0.28 + 0.72 * eng.throttle));
    },
    setPixelRatio(pr) { pUniforms.uPixelRatio.value = pr; },
    /** Time of day: 0 night (the additive plume as shipped), 1 day (brighter, drawn over the sky so the burner reads against it). */
    setDaylight(k) {
      flameUniforms.uDay.value = k;
      for (const m of [flameOuter, flameCore]) m.material.blending = k > 0.5 ? THREE.NormalBlending : THREE.AdditiveBlending;
    },
  };
}

function remapUVAlongZ(geo, z0, z1) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const t = (z - z0) / (z1 - z0);
    uv.setXY(i, THREE.MathUtils.clamp(0.35 + t * 0.65, 0, 1), 0.5);
  }
  uv.needsUpdate = true;
}
