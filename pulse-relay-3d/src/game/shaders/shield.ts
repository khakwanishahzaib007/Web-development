import * as THREE from 'three';
import { INSTANCED_WORLD_GLSL, NOISE_GLSL } from './common';

export const MAX_IMPACTS = 4;

const vertex = /* glsl */ `
uniform float uTime;
uniform vec4 uImpacts[${MAX_IMPACTS}];
#ifdef SHIELD_INSTANCED
attribute vec2 aShield;
#endif
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec3 vLocal;
varying float vRipple;
varying vec2 vShield;
${INSTANCED_WORLD_GLSL}
void main() {
  vec3 n = normalize(position);
  float ripple = 0.0;
  for (int i = 0; i < ${MAX_IMPACTS}; i++) {
    vec4 im = uImpacts[i];
    if (im.w < 0.0 || im.w > 1.6) continue;
    float d = acos(clamp(dot(n, normalize(im.xyz)), -1.0, 1.0));
    float front = im.w * 2.4;
    ripple += exp(-pow((d - front) * 5.5, 2.0)) * (1.0 - im.w / 1.6);
    ripple += exp(-d * d * 18.0) * max(0.0, 1.0 - im.w * 3.0) * 1.5;
  }
  vRipple = ripple;
  vec3 p = position + n * ripple * 0.14;
  #ifdef SHIELD_INSTANCED
  vShield = aShield;
  #else
  vShield = vec2(0.0, 1.0);
  #endif
  vLocal = n;
  vec4 world = instancedWorld(p);
  vWorldPos = world.xyz;
  vNormalW = instancedNormal(normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const fragment = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform float uHitFlash;
uniform float uOpacity;
uniform float uScanSpeed;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec3 vLocal;
varying float vRipple;
varying vec2 vShield;
${NOISE_GLSL}
void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vNormalW);
  float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.6);
  // Latitude/longitude hex-ish cell lattice.
  float lat = acos(clamp(vLocal.y, -1.0, 1.0));
  float lon = atan(vLocal.z, vLocal.x);
  vec2 g = vec2(lon * 6.0, lat * 9.0);
  vec2 cell = abs(fract(g) - 0.5);
  float lattice = smoothstep(0.42, 0.5, max(cell.x, cell.y));
  float scan = smoothstep(0.92, 1.0, sin(vLocal.y * 22.0 - uTime * uScanSpeed)) * 0.6;
  float shimmer = vnoise3(vLocal * 5.0 + vec3(0.0, uTime * 0.6, 0.0));
  float flash = max(uHitFlash, vShield.x);
  float strength = vShield.y;
  float e = fres * (1.3 + 0.5 * shimmer) + lattice * 0.18 * (0.4 + fres) + scan * (0.25 + fres)
          + vRipple * 2.6 + flash * (0.6 + fres * 2.0);
  vec3 col = uColor * e * (0.35 + 0.65 * strength) + vec3(1.0) * vRipple * 0.8;
  float a = clamp(e * uOpacity, 0.0, 1.0);
  gl_FragColor = vec4(col * uOpacity, a);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface ShieldMaterialOptions {
  color?: THREE.ColorRepresentation;
  instanced?: boolean;
  opacity?: number;
  scanSpeed?: number;
}

/** Fresnel energy dome with impact ripples, scanlines and hit-flash. Additive. */
export function createShieldMaterial(opts: ShieldMaterialOptions = {}): THREE.ShaderMaterial {
  const impacts = Array.from({ length: MAX_IMPACTS }, () => new THREE.Vector4(0, 1, 0, -1));
  return new THREE.ShaderMaterial({
    name: 'ShieldDome',
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(opts.color ?? 0x7fd8ff) },
      uHitFlash: { value: 0 },
      uOpacity: { value: opts.opacity ?? 1 },
      uScanSpeed: { value: opts.scanSpeed ?? 3 },
      uImpacts: { value: impacts },
    },
    defines: opts.instanced ? { SHIELD_INSTANCED: '' } : {},
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

/** Push an impact (object-space direction) into the ring buffer of impact uniforms. */
export function pushShieldImpact(mat: THREE.ShaderMaterial, dir: THREE.Vector3) {
  const arr = mat.uniforms.uImpacts.value as THREE.Vector4[];
  let slot = 0;
  let oldest = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    const age = arr[i].w < 0 ? Infinity : arr[i].w;
    if (age > oldest) {
      oldest = age;
      slot = i;
    }
  }
  const n = dir.clone().normalize();
  arr[slot].set(n.x, n.y, n.z, 0);
}

export function ageShieldImpacts(mat: THREE.ShaderMaterial, dt: number) {
  for (const v of mat.uniforms.uImpacts.value as THREE.Vector4[]) {
    if (v.w >= 0) {
      v.w += dt;
      if (v.w > 1.6) v.w = -1;
    }
  }
}
