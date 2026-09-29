import * as THREE from 'three';
import { SPEC, sz } from './spec.js';
import { fuselageKeysAt, KEY } from './Fuselage.js';
import { loftRings, roundedProfile, setShadow, chamferBox, sawtooth, plateFromOutline } from '../utils/geometry.js';

/** Orient obj so local +y = surface normal n and local +z is as aligned with aircraft +z as possible. */
function orientToSurface(obj, p, n, offset = 0) {
  const nn = n.clone().normalize();
  let t = new THREE.Vector3(0, 0, 1).sub(nn.clone().multiplyScalar(nn.z));
  if (t.lengthSq() < 1e-6) t = new THREE.Vector3(1, 0, 0).sub(nn.clone().multiplyScalar(nn.x));
  t.normalize();
  const b = new THREE.Vector3().crossVectors(t, nn).normalize();
  const m = new THREE.Matrix4().makeBasis(b, nn, t);
  obj.quaternion.setFromRotationMatrix(m);
  obj.position.copy(p).addScaledVector(nn, offset);
}

function surfaceAt(loft, s, x, y) {
  const z = sz(s);
  const u = loft.uNear(z, x, y);
  return loft.surfacePoint(z, u);
}

export function buildDetails(materials, fuselage, wings) {
  const group = new THREE.Group();
  group.name = 'details';
  const loft = fuselage.loft;
  const skin = fuselage.skin;

  /* ------------------------------------------------------------- EOTS fairing */
  {
    const rings = [];
    const stations = [1.88, 2.05, 2.3, 2.6, 2.85, 3.02];
    for (const s of stations) {
      const B = fuselageKeysAt(s)[KEY.B];
      const t = (s - 1.88) / (3.02 - 1.88);
      const bulge = Math.sin(Math.PI * Math.pow(t, 0.8)) ;
      const hw = 0.02 + 0.22 * bulge;
      const depth = 0.02 + 0.30 * bulge;
      const keys = [
        { x: hw + 0.06, y: B.y + 0.03, r: 0 },      // attach (slightly inside the belly)
        { x: hw, y: B.y - depth * 0.35, r: 0.05 },    // side facet
        { x: hw * 0.62, y: B.y - depth, r: 0.05 },   // lower facet
        { x: 0, y: B.y - depth * 1.05, r: 0.2 },
        { x: -hw * 0.62, y: B.y - depth, r: 0.05 },
        { x: -hw, y: B.y - depth * 0.35, r: 0.05 },
        { x: -(hw + 0.06), y: B.y + 0.03, r: 0 },
        { x: 0, y: B.y + 0.08, r: 0 },               // inside the fuselage, closes the loop
      ];
      rings.push(roundedProfile(keys, 4, true).map((p) => new THREE.Vector3(p.x, p.y, sz(s))));
    }
    const geo = loftRings(rings, { closed: true, capStart: true, capEnd: true });
    const eots = new THREE.Mesh(geo, skin);
    eots.name = 'eotsFairing';
    setShadow(eots);
    group.add(eots);
    // faceted sapphire window on the forward lower facets
    const win = new THREE.Group();
    const facets = [
      [new THREE.Vector3(0, -0.06, 0.05), 0.11, 0.09, 0],
      [new THREE.Vector3(0.095, -0.03, 0.02), 0.08, 0.09, 0.55],
      [new THREE.Vector3(-0.095, -0.03, 0.02), 0.08, 0.09, -0.55],
      [new THREE.Vector3(0, 0.03, -0.01), 0.11, 0.06, 0],
    ];
    const B = fuselageKeysAt(2.2)[KEY.B];
    for (const [off, w, h, roll] of facets) {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), materials.sensorGlass);
      f.position.set(off.x, B.y - 0.14 + off.y, sz(2.04) + off.z);
      f.rotation.set(-0.55, 0, roll, 'ZYX');
      win.add(f);
      const frame = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.012, h + 0.012), materials.blackMatte);
      frame.position.copy(f.position).add(new THREE.Vector3(0, 0, -0.003));
      frame.rotation.copy(f.rotation);
      win.add(frame);
    }
    group.add(win);
  }

  /* --------------------------------------------------------- DAS apertures */
  {
    const dasGeo = new THREE.CylinderGeometry(0.075, 0.08, 0.014, 8);
    const frameGeo = new THREE.CylinderGeometry(0.092, 0.092, 0.006, 8);
    const spots = [
      [6.35, 0.62, 0.95], [6.35, -0.62, 0.95],     // upper, behind the cockpit
      [2.35, 0.50, -0.05], [2.35, -0.50, -0.05],   // lower forward fuselage, forward-looking
      [13.1, 1.35, -0.42], [13.1, -1.35, -0.42],   // lower aft, on the boom underside
    ];
    for (const [s, x, y] of spots) {
      const sp = surfaceAt(loft, s, x, y);
      const glass = new THREE.Mesh(dasGeo, materials.dasGlass);
      orientToSurface(glass, sp.position, sp.normal, 0.006);
      const frame = new THREE.Mesh(frameGeo, materials.darkPanel);
      orientToSurface(frame, sp.position, sp.normal, 0.002);
      group.add(glass, frame);
    }
  }

  /* -------------------------------------------- refuelling receptacle door */
  {
    const a = new THREE.Vector2(-0.24, 0.34), b = new THREE.Vector2(0.24, 0.34), c = new THREE.Vector2(0.24, -0.34), d = new THREE.Vector2(-0.24, -0.34);
    const outline = [...sawtooth(a, b, 3, 0.03, -1).slice(0, -1), b, c, ...sawtooth(c, d, 3, 0.03, -1).slice(0, -1), d];
    const plate = new THREE.Mesh(plateFromOutline(outline, 0.006, 0.002), skin);
    const sp = surfaceAt(loft, 6.5, 0, 1.02);
    orientToSurface(plate, sp.position, sp.normal, 0.001);
    plate.castShadow = true;
    group.add(plate);
    // slipway indicator lights
    for (const dx of [-0.12, 0.12]) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.004, 8), materials.navWhite);
      const sp2 = surfaceAt(loft, 6.12, dx, 1.02);
      orientToSurface(l, sp2.position, sp2.normal, 0.003);
      group.add(l);
    }
  }

  /* ------------------------------------------------ GAU-22/A gun fairing */
  {
    const fair = new THREE.Group();
    const rings = [];
    const sC = 6.2; // fairing centre station (local origin)
    for (const [s, w, h] of [[5.55, 0.02, 0.02], [5.75, 0.16, 0.10], [6.1, 0.20, 0.12], [6.5, 0.16, 0.10], [6.85, 0.03, 0.02]]) {
      const keys = [{ x: w, y: 0.02, r: 0 }, { x: w, y: h, r: 0.35 }, { x: -w, y: h, r: 0.35 }, { x: -w, y: 0.02, r: 0 }, { x: 0, y: -0.03, r: 0 }];
      rings.push(roundedProfile(keys, 3, true).map((p) => new THREE.Vector3(p.x, p.y, sz(s) - sz(sC))));
    }
    const geo = loftRings(rings, { closed: true, capStart: true, capEnd: true });
    const m = new THREE.Mesh(geo, skin);
    setShadow(m);
    fair.add(m);
    // muzzle port
    const port = new THREE.Mesh(new THREE.CircleGeometry(0.035, 12), materials.blackMatte);
    port.position.set(0, 0.07, sz(5.62) - sz(sC) + 0.002);
    fair.add(port);
    const sp = surfaceAt(loft, sC, 1.02, 0.80);
    orientToSurface(fair, sp.position, sp.normal, -0.01);
    group.add(fair);
  }

  /* ---------------------------------------- antennas, lights, dischargers */
  {
    // low-profile blade antennas on the belly
    for (const [s, len] of [[6.15, 0.16], [12.05, 0.14]]) {
      const B = fuselageKeysAt(s)[KEY.B];
      const shape = new THREE.Shape();
      shape.moveTo(0, 0); shape.lineTo(len, 0); shape.lineTo(len * 0.35, -0.07); shape.lineTo(len * 0.15, -0.07); shape.closePath();
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.014, bevelEnabled: false });
      g.rotateY(-Math.PI / 2); g.translate(0.007, 0, 0);
      const a = new THREE.Mesh(g, materials.darkPanel);
      a.position.set(0, B.y + 0.002, sz(s));
      a.castShadow = true;
      group.add(a);
    }
    // anti-collision strobes (spine & belly), each with its glow sprite (the lens is 3 cm: the glow is what reads from the chase camera)
    const glowAt = (mat, x, y, z, size) => { const s = new THREE.Sprite(mat); s.position.set(x, y, z); s.renderOrder = 12; group.add(materials.addLightSprite(s, size)); return s; };
    for (const [y, s] of [[1.0, 6.95], [fuselageKeysAt(6.95)[KEY.B].y, 6.95]]) {
      const sp = surfaceAt(loft, s, 0, y);
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), materials.navRed);
      orientToSurface(lens, sp.position, sp.normal, 0);
      group.add(lens);
      glowAt(materials.navGlowRed, sp.position.x + sp.normal.x * 0.06, sp.position.y + sp.normal.y * 0.06, sp.position.z + sp.normal.z * 0.06, 0.5);
    }
    // the wingtip navigation lights' glows (port red / starboard green) and the slipway lights' white, at the lamps
    if (wings && wings.planform) {
      const W = SPEC.wing, pf = wings.planform;
      const tx = W.tipX + 0.02, ty = pf.yMid(W.tipX), tz = pf.zLE(W.tipX) - 0.55 * pf.chord(W.tipX);
      glowAt(materials.navGlowRed, tx, ty, tz, 0.55);
      glowAt(materials.navGlowGreen, -tx, ty, tz, 0.55);
    }
    for (const dx of [-0.12, 0.12]) { const sp2 = surfaceAt(loft, 6.12, dx, 1.02); glowAt(materials.navGlowWhite, sp2.position.x, sp2.position.y + 0.05, sp2.position.z, 0.3); }
    // fuselage formation light strips
    for (const side of [1, -1]) {
      for (const [s, y, len] of [[2.15, 0.30, 0.42], [12.6, 0.30, 0.55]]) {
        const sp = surfaceAt(loft, s, side * 0.8, y);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.006, len), materials.formationLight);
        orientToSurface(strip, sp.position, sp.normal, 0.0045);
        group.add(strip);
      }
    }
    // flush air data ports around the nose
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const sp = surfaceAt(loft, 1.25, Math.cos(a) * 0.5, 0.35 + Math.sin(a) * 0.5);
      const port = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.004, 10), materials.darkPanel);
      orientToSurface(port, sp.position, sp.normal, 0.001);
      group.add(port);
    }
    // arresting hook fairing under the aft fuselage
    {
      const rings = [];
      for (const [s, w, d] of [[13.35, 0.02, 0.01], [13.6, 0.09, 0.10], [14.1, 0.09, 0.11], [14.55, 0.06, 0.06], [14.8, 0.01, 0.01]]) {
        const B = fuselageKeysAt(s)[KEY.B];
        const keys = [{ x: w + 0.03, y: B.y + 0.02, r: 0 }, { x: w, y: B.y - d * 0.5, r: 0.2 }, { x: w * 0.5, y: B.y - d, r: 0.3 }, { x: -w * 0.5, y: B.y - d, r: 0.3 }, { x: -w, y: B.y - d * 0.5, r: 0.2 }, { x: -(w + 0.03), y: B.y + 0.02, r: 0 }, { x: 0, y: B.y + 0.05, r: 0 }];
        rings.push(roundedProfile(keys, 3, true).map((p) => new THREE.Vector3(p.x, p.y, sz(s))));
      }
      const hook = new THREE.Mesh(loftRings(rings, { closed: true, capStart: true, capEnd: true }), skin);
      setShadow(hook);
      group.add(hook);
    }
    // static dischargers on the trailing edges
    const dischargerGeo = new THREE.CylinderGeometry(0.003, 0.004, 0.09, 5);
    dischargerGeo.rotateX(Math.PI / 2);
    dischargerGeo.translate(0, 0, -0.045);
    const pf = wings.planform;
    for (const side of [1, -1]) {
      for (const x of [4.55, 4.85, 5.15]) {
        const d = new THREE.Mesh(dischargerGeo, materials.darkPanel);
        d.position.set(side * x, pf.yMid(x), pf.zTE(x) + 0.005);
        group.add(d);
      }
    }
    const H = SPEC.hstab;
    const tanTE = Math.tan(THREE.MathUtils.degToRad(H.teSweepDeg));
    for (const side of [1, -1]) {
      for (const x of [3.05, 3.35]) {
        const d = new THREE.Mesh(dischargerGeo, materials.darkPanel);
        d.position.set(side * x, H.yRoot - 0.01, sz(H.teRootS + (x - H.rootX) * tanTE) + 0.005);
        group.add(d);
      }
    }
  }

  /* ----------------------------------------- instanced 3D fasteners (LOD) */
  {
    const positions = [];
    const normals = [];
    const V = (s) => sz(s);
    const rows = [
      // along the spine shoulder panels (both sides)
      ...[[5.9, 14.3, 'T2', 0.012], [5.9, 14.3, 'S', -0.006], [11.6, 14.3, 'U', 0.006], [1.9, 2.62, 'U', -0.006]].flatMap(([s0, s1, key, du]) => [
        { s0, s1, key, du, side: 1 }, { s0, s1, key, du, side: -1 },
      ]),
    ];
    for (const row of rows) {
      const n = Math.floor((row.s1 - row.s0) / 0.085);
      for (let i = 0; i <= n; i++) {
        const s = row.s0 + ((row.s1 - row.s0) * i) / n;
        const k = fuselageKeysAt(s)[KEY[row.key]];
        let u = loft.uNear(V(s), k.x, k.y) + row.du;
        if (row.side < 0) u = 1 - u;
        const sp = loft.surfacePoint(V(s), u);
        positions.push(sp.position);
        normals.push(sp.normal);
      }
    }
    const fGeo = new THREE.CylinderGeometry(0.0075, 0.0075, 0.0025, 7);
    const inst = new THREE.InstancedMesh(fGeo, materials.fastener, positions.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    for (let i = 0; i < positions.length; i++) {
      q.setFromUnitVectors(up, normals[i]);
      p.copy(positions[i]).addScaledVector(normals[i], 0.0022);
      m4.compose(p, q, sc);
      inst.setMatrixAt(i, m4);
    }
    inst.castShadow = false;
    const lod = new THREE.LOD();
    lod.addLevel(inst, 0);
    lod.addLevel(new THREE.Object3D(), 26);
    group.add(lod);
    group.userData.fastenerCount = positions.length;
  }

  return { group };
}
