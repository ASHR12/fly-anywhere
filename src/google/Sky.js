import * as THREE from 'three';

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const skyFrag = /* glsl */ `
uniform vec3 uZenith, uHorizon, uGround, uSunDir, uSunColor;
uniform float uDisc;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 c = mix(uHorizon, uZenith, pow(smoothstep(-0.02, 1.0, h), 0.5));
  c = mix(c, uGround, smoothstep(-0.01, -0.12, h));
  float s = max(dot(d, uSunDir), 0.0);
  c += uSunColor * (pow(s, 6.0) * 0.10 + pow(s, 64.0) * 0.25 + smoothstep(0.99985, 0.99995, s) * uDisc);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

/**
 * Daylight for Google's photographed Earth: a sky dome whose horizon is the haze colour the far tiles fade into, the
 * sun and a sky / ground fill for the F-35's own materials, and a reflection map baked from the same sky. The tiles
 * themselves are unlit photographs; only the jet uses these lights.
 */
export class Sky {
  constructor(renderer) {
    this.renderer = renderer;
    const c = (r, g, b) => new THREE.Color(r, g, b);
    this.sunDir = new THREE.Vector3();
    this.U = {
      uZenith: { value: c(0.075, 0.2, 0.5) },
      uHorizon: { value: c(0.56, 0.66, 0.78) },
      uGround: { value: c(0.2, 0.21, 0.2) },
      uSunDir: { value: this.sunDir },
      uSunColor: { value: c(1.0, 0.93, 0.8) },
      uDisc: { value: 12 },
    };
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1000, 48, 24),
      new THREE.ShaderMaterial({ uniforms: this.U, vertexShader: skyVert, fragmentShader: skyFrag, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false }),
    );
    this.dome.frustumCulled = false; this.dome.renderOrder = -100;
    this.sun = new THREE.DirectionalLight(0xfff1dc, 3.4);
    this.sunTarget = new THREE.Object3D();
    this.sun.target = this.sunTarget;
    this.hemi = new THREE.HemisphereLight(0xbcd0ea, 0x6d6a60, 1.15);
    this.fog = new THREE.FogExp2(this.U.uHorizon.value.clone(), 1 / 42000);
    this.envMap = null;
    this.setSun(200, 52);
  }

  addTo(scene) {
    scene.add(this.dome, this.sun, this.sunTarget, this.hemi);
    scene.fog = this.fog;
    scene.background = null;
  }

  /** Sun from an azimuth (clockwise from north) and an elevation, in degrees; the reflection map is re-baked. */
  setSun(azDeg, elDeg) {
    const a = THREE.MathUtils.degToRad(azDeg), e = THREE.MathUtils.degToRad(elDeg);
    this.sunDir.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
    this.bake();
  }

  bake() {
    const pm = new THREE.PMREMGenerator(this.renderer);
    const s = new THREE.Scene();
    const disc = this.U.uDisc.value;
    this.U.uDisc.value = 0;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), new THREE.ShaderMaterial({
      uniforms: this.U, vertexShader: skyVert, fragmentShader: skyFrag, side: THREE.BackSide, depthWrite: false,
    }));
    s.add(dome);
    const tex = pm.fromScene(s, 0.02, 0.1, 400).texture;
    this.U.uDisc.value = disc;
    if (this.envMap) this.envMap.dispose();
    this.envMap = tex;
    pm.dispose(); dome.geometry.dispose(); dome.material.dispose();
    return tex;
  }

  update(camera, focus) {
    this.dome.position.copy(camera.position);
    this.sunTarget.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 1000);
    this.sunTarget.updateMatrixWorld();
  }
}
