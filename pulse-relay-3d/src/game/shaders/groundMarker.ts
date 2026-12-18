import * as THREE from 'three';
import { INSTANCED_WORLD_GLSL } from './common';

/**
 * Instanced deck projection under airborne entities: a soft contact shadow plus an altitude ring.
 * aMarker = (altitude01, threat01). Normal alpha blending so the blob darkens the deck.
 */
const markerVertex = /* glsl */ `
attribute vec2 aMarker;
varying vec2 vUv;
varying vec2 vMarker;
varying vec3 vTint;
${INSTANCED_WORLD_GLSL}
void main() {
  vUv = uv;
  vMarker = aMarker;
  #ifdef USE_INSTANCING_COLOR
  vTint = instanceColor;
  #else
  vTint = vec3(1.0);
  #endif
  gl_Position = projectionMatrix * viewMatrix * instancedWorld(position);
}
`;

const markerFragment = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec2 vMarker;
varying vec3 vTint;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  if (r > 1.0) discard;
  float alt = vMarker.x;
  float blob = (1.0 - smoothstep(0.0, 0.75, r)) * mix(0.55, 0.18, alt);
  float ringR = 0.82;
  float ring = exp(-pow((r - ringR) * 16.0, 2.0)) * mix(0.35, 0.95, alt);
  float tick = step(0.5, fract(atan(vUv.y - 0.5, vUv.x - 0.5) * 1.2732 + uTime * 0.25)) * 0.5 + 0.5;
  ring *= tick;
  float threat = vMarker.y;
  vec3 ringCol = vTint * (1.2 + threat * 1.2);
  float a = clamp(blob + ring, 0.0, 1.0);
  vec3 col = ringCol * ring / max(a, 1e-3);
  gl_FragColor = vec4(col, a);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createGroundMarkerMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'GroundMarker',
    uniforms: { uTime: { value: 0 } },
    vertexShader: markerVertex,
    fragmentShader: markerFragment,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

/** Vertical tether from deck to entity, fading toward the top. Additive. */
const tetherVertex = /* glsl */ `
varying float vH;
varying vec3 vTint;
${INSTANCED_WORLD_GLSL}
void main() {
  vH = uv.y;
  #ifdef USE_INSTANCING_COLOR
  vTint = instanceColor;
  #else
  vTint = vec3(1.0);
  #endif
  gl_Position = projectionMatrix * viewMatrix * instancedWorld(position);
}
`;

const tetherFragment = /* glsl */ `
uniform float uTime;
varying float vH;
varying vec3 vTint;
void main() {
  float dash = step(0.35, fract(vH * 10.0 - uTime * 1.5));
  float fade = (1.0 - vH) * 0.55 + 0.1;
  gl_FragColor = vec4(vTint * fade * (0.4 + 0.6 * dash), 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createTetherMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'ElevationTether',
    uniforms: { uTime: { value: 0 } },
    vertexShader: tetherVertex,
    fragmentShader: tetherFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
