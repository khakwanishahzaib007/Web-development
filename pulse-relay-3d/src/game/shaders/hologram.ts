import * as THREE from 'three';

const vertex = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormalW;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const fragment = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform float uOpacity;
varying vec3 vWorldPos;
varying vec3 vNormalW;
void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  float fres = pow(1.0 - clamp(abs(dot(normalize(vNormalW), V)), 0.0, 1.0), 2.0);
  float scan = smoothstep(0.6, 1.0, sin(vWorldPos.y * 18.0 - uTime * 6.0) * 0.5 + 0.5);
  float flicker = 0.85 + 0.15 * sin(uTime * 37.0);
  vec3 col = uColor * (0.18 + fres * 1.6 + scan * 0.35) * flicker;
  gl_FragColor = vec4(col * uOpacity, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Diegetic placement ghost: fresnel + rolling scanlines, additive so it never occludes. */
export function createHologramMaterial(color: THREE.ColorRepresentation = 0x5cf2ff): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'Hologram',
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uOpacity: { value: 1 } },
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
