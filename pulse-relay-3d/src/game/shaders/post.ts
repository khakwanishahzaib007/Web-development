/** Vignette + subtle grain, applied in linear HDR before the OutputPass (tone map + sRGB). */
export const VignetteShader = {
  name: 'VignetteShader',
  uniforms: {
    tDiffuse: { value: null },
    uStrength: { value: 0.42 },
    uSoftness: { value: 0.62 },
    uTime: { value: 0 },
    uDamage: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    uniform float uSoftness;
    uniform float uTime;
    uniform float uDamage;
    varying vec2 vUv;
    float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5;
      float r = length(d * vec2(1.0, 0.85)) * 1.41421;
      float v = 1.0 - uStrength * smoothstep(uSoftness * 0.45, 1.0, r);
      c.rgb *= v;
      // Damage pulse bleeds threat-red into the frame edge.
      c.rgb += vec3(0.5, 0.02, 0.06) * uDamage * smoothstep(0.35, 1.0, r);
      c.rgb += (h(vUv * 1024.0 + uTime) - 0.5) * 0.006;
      gl_FragColor = c;
    }
  `,
};
