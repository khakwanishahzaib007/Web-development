import * as THREE from 'three';
import { INSTANCED_WORLD_GLSL, NOISE_GLSL } from './common';

/**
 * Instanced energy beam: unit open cylinder from z=0..1, per-instance aBeam = (length, power01,
 * style, seed). Style 0 = live beam, 1 = ghost preview, 2 = lightning arc.
 */
const vertex = /* glsl */ `
attribute vec4 aBeam;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vAlong;
varying vec4 vBeam;
varying vec3 vTint;
${INSTANCED_WORLD_GLSL}
void main() {
  vBeam = aBeam;
  vAlong = uv.y * aBeam.x;
  #ifdef USE_INSTANCING_COLOR
  vTint = instanceColor;
  #else
  vTint = vec3(1.0);
  #endif
  vec4 world = instancedWorld(position);
  vWorldPos = world.xyz;
  vNormalW = instancedNormal(normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const fragment = /* glsl */ `
uniform float uTime;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vAlong;
varying vec4 vBeam;
varying vec3 vTint;
${NOISE_GLSL}
void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vNormalW);
  float facing = clamp(abs(dot(N, V)), 0.0, 1.0);
  float style = vBeam.z;
  float power = vBeam.y;
  float core = pow(facing, 7.0);
  float glow = pow(facing, 2.6);
  float flow = vnoise2(vec2(vAlong * 1.3 - uTime * 9.0, vBeam.w * 17.0));
  float packets = smoothstep(0.65, 1.0, sin(vAlong * 2.4 - uTime * 16.0) * 0.5 + 0.5);
  // Soft fade at both ends so segment joints blend.
  float endFade = smoothstep(0.0, 0.35, vAlong) * smoothstep(0.0, 0.35, vBeam.x - vAlong);
  vec3 col;
  float a;
  if (style < 0.5) {
    float intensity = mix(0.75, 1.7, power);
    col = vTint * glow * (0.4 + 0.5 * flow + packets * 0.7) * intensity + mix(vTint, vec3(1.0), 0.5) * core * intensity * 0.7;
    a = 1.0;
  } else if (style < 1.5) {
    float dash = step(0.45, fract(vAlong * 0.9 - uTime * 2.2));
    col = vTint * glow * dash * 0.9 + vTint * core * 0.6;
    a = 1.0;
  } else {
    float flick = 0.6 + 0.4 * hash11(floor(uTime * 40.0) + vBeam.w * 13.0);
    col = (vTint * glow * 1.6 + vec3(1.0) * core * 2.4) * flick * mix(0.7, 1.4, power);
    a = 1.0;
  }
  gl_FragColor = vec4(col * endFade, a);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createBeamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'EnergyBeam',
    uniforms: { uTime: { value: 0 } },
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** Unit beam geometry: open cylinder along +Z from 0 to 1, uv.y = 0..1 along the length. */
export function createBeamGeometry(radialSegments = 10): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 1, 1, radialSegments, 1, true);
  g.translate(0, 0.5, 0);
  g.rotateX(Math.PI / 2);
  // CylinderGeometry's v runs top→bottom; flip so uv.y == normalised distance from start (z).
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setY(i, pos.getZ(i));
  return g;
}
