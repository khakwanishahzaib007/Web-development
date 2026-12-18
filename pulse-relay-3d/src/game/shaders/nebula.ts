import * as THREE from 'three';
import { NOISE_GLSL } from './common';

const vertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to far plane
}
`;

const fragment = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uPlanetDir;
uniform float uIntensity;
varying vec3 vDir;
${NOISE_GLSL}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  // Deep slate-indigo gradient.
  vec3 zenith = vec3(0.0025, 0.0035, 0.012);
  vec3 horizon = vec3(0.012, 0.015, 0.036);
  vec3 col = mix(horizon, zenith, smoothstep(-0.1, 0.8, h));

  // Domain-warped nebula wisps (no point stars).
  vec3 q = d * 2.2;
  vec3 w = vec3(fbm3(q + uTime * 0.004), fbm3(q + 7.1), fbm3(q - 3.7));
  float n1 = fbm3(q * 1.4 + w * 2.4);
  float n2 = fbm3(q * 2.8 - w * 1.7 + 11.0);
  float band = exp(-pow((dot(d, normalize(vec3(0.3, 0.55, -0.78)))) * 2.2, 2.0));
  col += vec3(0.02, 0.10, 0.15) * smoothstep(0.42, 0.85, n1) * (0.35 + band) * 0.8;
  col += vec3(0.13, 0.02, 0.11) * smoothstep(0.5, 0.9, n2) * band * 0.75;
  col += vec3(0.03, 0.025, 0.07) * n1 * 0.25;
  // Dust lanes darken.
  col *= 1.0 - 0.45 * smoothstep(0.55, 0.8, fbm3(q * 3.3 + w)) * band;

  // Distant sun: wide soft glow (motivates the key light), no hard disc.
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += vec3(1.0, 0.82, 0.62) * (pow(s, 600.0) * 2.2 + pow(s, 40.0) * 0.35 + pow(s, 6.0) * 0.06);

  // Gas giant limb far below the station.
  vec3 pd = normalize(uPlanetDir);
  float pc = dot(d, pd);
  float edge = 0.86;
  float inside = smoothstep(edge - 0.002, edge + 0.004, pc);
  float limb = exp(-pow((pc - edge) * 70.0, 2.0));
  float bands = vnoise2(vec2(pc * 60.0, atan(d.z, d.x) * 2.0)) * 0.5 + 0.5;
  vec3 surface = mix(vec3(0.006, 0.006, 0.014), vec3(0.02, 0.015, 0.03), bands) * (0.5 + 0.5 * max(dot(d, normalize(uSunDir)) + 0.6, 0.0));
  col = mix(col, surface, inside);
  col += vec3(0.12, 0.32, 0.8) * limb * 0.8;
  col += vec3(0.05, 0.12, 0.3) * exp(-max(pc - edge, edge - pc) * 18.0) * 0.1;

  col *= uIntensity;
  // Dither to kill gradient banding.
  col += (hash12(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const SUN_DIR = new THREE.Vector3(0.55, 0.62, 0.42).normalize();
export const PLANET_DIR = new THREE.Vector3(-0.25, -1, 0.35).normalize();

/** Procedural deep-space backdrop: nebula wisps, soft sun glow and a planetary limb. */
export function createNebulaMaterial(intensity = 1): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'NebulaSky',
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uPlanetDir: { value: PLANET_DIR.clone() },
      uIntensity: { value: intensity },
    },
    vertexShader: vertex,
    fragmentShader: fragment,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
  });
}
