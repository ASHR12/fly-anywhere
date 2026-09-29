export const noiseGLSL = /* glsl */ `
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i);
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);
  return mix(nxy0, nxy1, f.z);
}
float fbm(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = p * 2.03 + vec3(11.7, 5.3, 7.1);
    a *= 0.5;
  }
  return v;
}
`;

// The world renders with three's logarithmic depth buffer: these shaders must write the same depth as the built-in
// materials, or the plume is tested against the airframe on the wrong scale.
const LOGDEPTH_VERTEX = /* glsl */ `
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  vFragDepth = 1.0 + gl_Position.w;
  vIsPerspective = 1.0;
#endif
`;

export const flameVertex = /* glsl */ `
#include <logdepthbuf_pars_vertex>
varying vec3 vPos;
varying vec3 vN;
varying vec3 vV;
void main() {
  vPos = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
  ${LOGDEPTH_VERTEX}
}
`;

export const flameFragment = /* glsl */ `
uniform float uTime;
uniform float uThrottle;
uniform float uAfterburner;
uniform float uLength;
uniform float uIntensity;
uniform float uCore;
uniform float uRadiusScale;
uniform float uDay; // 0 at night (additive plume); 1 by day: brighter, denser, drawn over the sky (normal blend) so the burner reads
#include <logdepthbuf_pars_fragment>
varying vec3 vPos;
varying vec3 vN;
varying vec3 vV;
${noiseGLSL}
void main() {
  #include <logdepthbuf_fragment>
  float t = clamp(-vPos.z, 0.0, 1.0);
  float fres = abs(dot(normalize(vN), normalize(vV)));
  float speed = 3.0 + uThrottle * 7.0 + uAfterburner * 7.0;
  vec3 np = vec3(vPos.xy * 2.2, vPos.z * uLength * 0.85 + uTime * speed);
  float n = fbm(np);
  float n2 = fbm(np * 2.1 + vec3(3.1, 7.7, uTime * speed * 0.45));

  float core = step(0.5, uCore);
  float body = pow(1.0 - t, mix(2.4, 1.7, core));
  body *= smoothstep(0.0, 0.06, t + 0.03);

  // Mach diamonds appear as the nozzle flow goes supersonic in afterburner
  float diamonds = pow(abs(sin(-vPos.z * uLength * 3.4 + 0.5)), 12.0) * (1.0 - t) * uAfterburner;

  float turb = mix(0.7, 1.4, n) * mix(0.85, 1.15, n2);
  float view = 0.3 + 0.7 * pow(fres, 1.8);
  float glow = body * turb * view + diamonds * 0.7 * pow(fres, 1.2);

  vec3 hot = mix(vec3(1.0, 0.70, 0.36), vec3(0.72, 0.84, 1.0), 0.25 + 0.75 * uAfterburner);
  vec3 edge = vec3(1.0, 0.44, 0.12);
  vec3 col = mix(edge, hot, core * 0.85 + (1.0 - core) * (pow(fres, 2.0) * 0.45 + uAfterburner * 0.3));
  col = mix(col, vec3(1.0, 0.98, 0.94), core * pow(fres, 3.0) * 0.55);
  col = mix(col, vec3(1.0, 0.38, 0.10), t * 0.45 * (1.0 - uAfterburner));

  float power = 0.10 + uThrottle * 0.34 + uAfterburner * 0.42;
  float intensity = uIntensity * mix(0.7, 1.1, core) * power * (1.0 + 1.1 * uDay);
  float alpha = glow * mix(0.45, 0.7, core) * (0.3 + 0.7 * uIntensity) * (0.35 + 0.65 * uThrottle + 0.3 * uAfterburner) * (1.0 + 0.6 * uDay);
  gl_FragColor = vec4(col * intensity * glow, clamp(alpha, 0.0, 1.0));
}
`;

export const particleVertex = /* glsl */ `
attribute vec4 aSeed;
attribute float aIndex;
uniform float uTime;
uniform float uThrottle;
uniform float uAfterburner;
uniform float uIntensity;
uniform float uLength;
uniform float uRadius;
uniform float uPixelRatio;
uniform float uCount;
#include <logdepthbuf_pars_vertex>
varying float vT;
varying float vFade;
varying vec3 vCol;
void main() {
  float alive = step(aIndex, uCount);
  float speed = (2.5 + uThrottle * 9.0 + uAfterburner * 9.0) * (0.7 + 0.6 * aSeed.z);
  float travel = uLength * 1.7 + 2.5;
  float t = fract(aSeed.x + uTime * speed / travel);
  float ang = aSeed.y + t * (aSeed.w - 0.5) * 2.5;
  float spread = uRadius * (0.1 + 0.9 * aSeed.z) * (0.35 + t * 1.4);
  float wob = sin(uTime * 6.0 + aSeed.y * 10.0 + t * 14.0) * 0.05 * t;
  vec3 p = vec3(cos(ang) * (spread + wob), sin(ang) * (spread + wob) + t * t * 0.15, -t * travel);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  ${LOGDEPTH_VERTEX}
  float size = (0.06 + 0.12 * aSeed.w) * (1.0 + uAfterburner * 0.5) * (0.5 + t * 1.5);
  gl_PointSize = size * uPixelRatio * (520.0 / max(0.5, -mv.z)) * alive;
  vT = t;
  vFade = alive * uIntensity * (1.0 - t) * (0.2 + 0.8 * uThrottle + uAfterburner);
  vec3 hot = mix(vec3(0.9, 0.93, 1.0), vec3(1.0, 0.62, 0.28), smoothstep(0.0, 0.3, t));
  vCol = mix(hot, vec3(0.3, 0.29, 0.28), smoothstep(0.25, 1.0, t));
}
`;

export const particleFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
varying float vT;
varying float vFade;
varying vec3 vCol;
void main() {
  #include <logdepthbuf_fragment>
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = smoothstep(1.0, 0.0, r);
  a = a * a * vFade * 0.10;
  gl_FragColor = vec4(vCol * (1.0 - vT * 0.6), a);
}
`;

// Heat shimmer (Rendering.js drives it): the mask is a screen-space capsule around the 3-D plume, which the host
// projects as HEAT_POINTS samples from the nozzle exit to the plume's end — xy the position (UV, x scaled by the
// aspect so distances are isotropic), z the plume radius there (same units, clamped by the host), w the view depth in
// metres. Seen from behind or ahead the samples pile up on the nozzle and the capsule collapses to a disc sized by the
// nearest sample; it never degenerates the way a projected 2-D direction did when the plume pointed at the camera.
// Per pixel: the strongest covering segment gives the mask and the along-plume coordinate for the noise flow; the
// nearest covering segment's own depth is the depth test — only what lies in or behind the plume *there* is bent,
// never the airframe or the ground short of it.
export const HEAT_POINTS = 6;

export const heatDistortionFragment = /* glsl */ `
#define HEAT_POINTS ${HEAT_POINTS}
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform float uTime;
uniform vec4 uPts[HEAT_POINTS];      // plume samples on screen: xy position (UV, x * aspect), z radius, w view depth (m)
uniform float uWeight[HEAT_POINTS];  // shimmer weight per sample (weak at the exit, full in the body, fading to 0 at the end)
uniform float uStrength;
uniform float uAspect;
uniform float uCameraNear;
uniform float uCameraFar;
varying vec2 vUv;
${noiseGLSL}
float readDepth(vec2 uv) {
  float z = texture2D(tDepth, uv).x;
  float zn = z * 2.0 - 1.0;
  return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - zn * (uCameraFar - uCameraNear));
}
void main() {
  vec2 uv = vUv;
  if (uStrength > 0.0001) {
    vec2 p = vec2(uv.x * uAspect, uv.y);
    float mask = 0.0, plumeDepth = 1e9, along = 0.0;
    for (int i = 0; i < HEAT_POINTS - 1; i++) {
      vec4 a = uPts[i], b = uPts[i + 1];
      vec2 ab = b.xy - a.xy;
      float l2 = dot(ab, ab);
      float h = l2 > 1e-10 ? clamp(dot(p - a.xy, ab) / l2, 0.0, 1.0) : 0.0;
      float r = mix(a.z, b.z, h);
      float d = length(p - (a.xy + ab * h));
      float m = mix(uWeight[i], uWeight[i + 1], h) * (1.0 - smoothstep(r * 0.45, r, d));
      if (m > 0.001) {
        plumeDepth = min(plumeDepth, mix(a.w, b.w, h));
        if (m > mask) { mask = m; along = (float(i) + h) / float(HEAT_POINTS - 1); }
      }
    }
    if (mask > 0.001) {
      float sceneDepth = readDepth(uv);
      // only what lies in or behind the plume at this point; the airframe and the ground short of the plume stay sharp
      float depthMask = smoothstep(plumeDepth - 0.4, plumeDepth + 0.4, sceneDepth);
      vec3 np = vec3((p - uPts[0].xy) * 22.0, uTime * (6.0 + uStrength * 10.0) - along * 12.0);
      float n1 = fbm(np) - 0.5;
      float n2 = fbm(np + vec3(4.2, 9.1, 1.7)) - 0.5;
      vec2 offset = vec2(n1, n2) * uStrength * 0.011 * mask * depthMask;
      offset.x /= uAspect;
      uv += offset;
    }
  }
  gl_FragColor = texture2D(tDiffuse, uv);
}
`;
