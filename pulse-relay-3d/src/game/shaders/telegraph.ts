import * as THREE from 'three';

/** Scrolling chevron dashes along a spawn-lane tube (uv.x runs spawn → core). Additive. */
const vertex = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalW;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const fragment = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform vec3 uColor;
uniform float uLength;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalW;
void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  float facing = abs(dot(normalize(vNormalW), V));
  float s = vUv.x * uLength;
  float dash = smoothstep(0.0, 0.15, fract(s * 0.55 - uTime * 1.8)) * (1.0 - smoothstep(0.45, 0.6, fract(s * 0.55 - uTime * 1.8)));
  float fadeIn = smoothstep(0.0, 0.05, vUv.x) * (1.0 - smoothstep(0.85, 1.0, vUv.x));
  vec3 col = uColor * (0.2 + dash * 1.05) * (0.4 + facing) * fadeIn * uIntensity;
  gl_FragColor = vec4(col, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createTelegraphMaterial(color: THREE.ColorRepresentation = 0xff4d73): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'LaneTelegraph',
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1 },
      uColor: { value: new THREE.Color(color) },
      uLength: { value: 30 },
    },
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Expanding deck shockwave ring for the pulse burst. uProgress 0..1. */
const ringVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const ringFragment = /* glsl */ `
uniform float uProgress;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float front = uProgress;
  float ring = exp(-pow((r - front) * 18.0, 2.0));
  float wake = smoothstep(front, front - 0.5, r) * step(r, front) * 0.25;
  float life = 1.0 - uProgress;
  vec3 col = uColor * (ring * 3.5 + wake) * life;
  gl_FragColor = vec4(col, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createShockwaveMaterial(color: THREE.ColorRepresentation = 0x8ff6ff): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'Shockwave',
    uniforms: { uProgress: { value: 0 }, uColor: { value: new THREE.Color(color) } },
    vertexShader: ringVertex,
    fragmentShader: ringFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Overdrive reticle decal: outer ring, pulse-charge arc, crosshair. uFill 0..1, uReady 0/1. */
const reticleFragment = /* glsl */ `
uniform float uTime;
uniform float uFill;
uniform float uReady;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x) / 6.28318 + 0.5;
  float outer = smoothstep(0.035, 0.0, abs(r - 0.97));
  float seg = step(0.2, fract(a * 24.0 + uTime * 0.2));
  float fillBand = smoothstep(0.03, 0.0, abs(r - 0.88)) * step(a, uFill);
  float inner = smoothstep(0.02, 0.0, abs(r - 0.18));
  float cross = (smoothstep(0.012, 0.0, abs(p.x)) + smoothstep(0.012, 0.0, abs(p.y))) * step(r, 0.42) * step(0.24, r);
  float pulse = uReady * (0.5 + 0.5 * sin(uTime * 7.0));
  float wash = uReady * smoothstep(1.0, 0.2, r) * 0.08 * (0.6 + 0.4 * pulse);
  vec3 col = uColor * (outer * seg * (0.35 + 0.9 * pulse) + fillBand * (0.7 + 1.1 * uReady) + inner * 0.7 + cross * 0.5 + wash);
  gl_FragColor = vec4(col, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createReticleMaterial(color: THREE.ColorRepresentation = 0x5cf2ff): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'OverdriveReticle',
    uniforms: { uTime: { value: 0 }, uFill: { value: 0 }, uReady: { value: 0 }, uColor: { value: new THREE.Color(color) } },
    vertexShader: ringVertex,
    fragmentShader: reticleFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
