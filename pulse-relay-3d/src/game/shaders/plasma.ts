import * as THREE from 'three';
import { NOISE_GLSL } from './common';

const vertex = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec3 vLocal;
void main() {
  vLocal = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const fragment = /* glsl */ `
uniform float uTime;
uniform float uCharge;
uniform float uHitFlash;
uniform float uDamage;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec3 vLocal;
${NOISE_GLSL}
void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vNormalW);
  float facing = clamp(dot(N, V), 0.0, 1.0);
  vec3 p = normalize(vLocal) * 2.2;
  vec3 warp = vec3(fbm3(p + uTime * 0.25), fbm3(p + 4.3 - uTime * 0.2), fbm3(p - 2.1 + uTime * 0.15));
  float n = fbm3(p * 1.6 + warp * 2.0 + vec3(0.0, uTime * 0.6, 0.0));
  float filaments = pow(1.0 - abs(n - 0.5) * 2.0, 6.0);
  float rim = pow(1.0 - facing, 2.0);
  float heat = mix(0.55, 1.15, uCharge);
  vec3 col = mix(uColorA, uColorB, smoothstep(0.35, 0.75, n));
  col *= (0.45 + filaments * 1.5) * heat;
  col += uColorB * rim * 1.1 * heat;
  col += vec3(1.0, 0.95, 0.9) * pow(facing, 10.0) * 1.1 * heat;
  // Damage tint: unstable core shifts toward threat red.
  col = mix(col, col * vec3(1.6, 0.45, 0.55), uDamage * (0.4 + 0.6 * filaments));
  col += vec3(1.0, 0.6, 0.7) * uHitFlash * 3.0;
  gl_FragColor = vec4(col, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Animated plasma sphere for the unstable core: domain-warped fbm + fresnel rim, HDR output. */
export function createPlasmaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'CorePlasma',
    uniforms: {
      uTime: { value: 0 },
      uCharge: { value: 0.5 },
      uHitFlash: { value: 0 },
      uDamage: { value: 0 },
      uColorA: { value: new THREE.Color(0.05, 0.35, 0.9) },
      uColorB: { value: new THREE.Color(0.35, 1.6, 2.0) },
    },
    vertexShader: vertex,
    fragmentShader: fragment,
  });
}
