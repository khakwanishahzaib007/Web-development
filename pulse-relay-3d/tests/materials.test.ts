import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY, QUALITY_TIERS, defaultTier, effectiveDpr } from '../src/game/quality';
import { createMaterialLibrary } from '../src/game/render/materials';
import { brushedTitanium, carbonWeave, deckPlating, heightToNormal, tileNoise } from '../src/game/render/textures';
import { createBeamGeometry, createBeamMaterial } from '../src/game/shaders/beam';
import { createGroundMarkerMaterial, createTetherMaterial } from '../src/game/shaders/groundMarker';
import { createHologramMaterial } from '../src/game/shaders/hologram';
import { createNebulaMaterial } from '../src/game/shaders/nebula';
import { createPlasmaMaterial } from '../src/game/shaders/plasma';
import { VignetteShader } from '../src/game/shaders/post';
import { MAX_IMPACTS, ageShieldImpacts, createShieldMaterial, pushShieldImpact } from '../src/game/shaders/shield';
import { createReticleMaterial, createShockwaveMaterial, createTelegraphMaterial } from '../src/game/shaders/telegraph';

const balanced = (src: string) => {
  let d = 0;
  for (const ch of src) {
    if (ch === '{') d++;
    if (ch === '}') d--;
    if (d < 0) return false;
  }
  return d === 0;
};

describe('shader factories', () => {
  const factories: Array<[string, () => THREE.ShaderMaterial, string[]]> = [
    ['shield', () => createShieldMaterial(), ['uTime', 'uImpacts', 'uHitFlash', 'uColor']],
    ['shield instanced', () => createShieldMaterial({ instanced: true }), ['uImpacts']],
    ['plasma', createPlasmaMaterial, ['uTime', 'uCharge', 'uHitFlash', 'uDamage']],
    ['beam', createBeamMaterial, ['uTime']],
    ['nebula', () => createNebulaMaterial(), ['uSunDir', 'uPlanetDir', 'uIntensity']],
    ['hologram', () => createHologramMaterial(), ['uColor', 'uOpacity']],
    ['marker', createGroundMarkerMaterial, ['uTime']],
    ['tether', createTetherMaterial, ['uTime']],
    ['telegraph', () => createTelegraphMaterial(), ['uIntensity', 'uLength']],
    ['shockwave', () => createShockwaveMaterial(), ['uProgress']],
    ['reticle', () => createReticleMaterial(), ['uFill', 'uReady']],
  ];
  for (const [name, make, uniforms] of factories) {
    it(`${name}: builds with expected uniforms and well-formed GLSL`, () => {
      const m = make();
      expect(m).toBeInstanceOf(THREE.ShaderMaterial);
      for (const u of uniforms) expect(m.uniforms[u], u).toBeDefined();
      expect(m.vertexShader).toContain('void main()');
      expect(m.fragmentShader).toContain('gl_FragColor');
      expect(m.fragmentShader).toContain('#include <colorspace_fragment>');
      expect(balanced(m.vertexShader)).toBe(true);
      expect(balanced(m.fragmentShader)).toBe(true);
      m.dispose();
    });
  }

  it('additive FX materials never write depth', () => {
    for (const m of [createShieldMaterial(), createBeamMaterial(), createHologramMaterial(), createTelegraphMaterial()]) {
      expect(m.blending).toBe(THREE.AdditiveBlending);
      expect(m.depthWrite).toBe(false);
    }
  });

  it('shield impacts use a ring buffer and expire', () => {
    const m = createShieldMaterial();
    for (let i = 0; i < MAX_IMPACTS + 2; i++) pushShieldImpact(m, new THREE.Vector3(1, i, 0));
    const arr = m.uniforms.uImpacts.value as THREE.Vector4[];
    expect(arr.every((v) => v.w === 0)).toBe(true);
    ageShieldImpacts(m, 2);
    expect(arr.every((v) => v.w === -1)).toBe(true);
  });

  it('beam geometry is a unit cylinder along +Z with uv.y = distance', () => {
    const g = createBeamGeometry(8);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.z).toBeCloseTo(0);
    expect(g.boundingBox!.max.z).toBeCloseTo(1);
    const uv = g.attributes.uv, pos = g.attributes.position;
    for (let i = 0; i < uv.count; i++) expect(uv.getY(i)).toBeCloseTo(pos.getZ(i));
  });

  it('post vignette shader declares its uniforms', () => {
    expect(Object.keys(VignetteShader.uniforms)).toEqual(expect.arrayContaining(['tDiffuse', 'uStrength', 'uDamage']));
  });
});

describe('procedural textures', () => {
  it('noise is tileable across the period', () => {
    for (const y of [0.3, 2.7]) expect(tileNoise(0, y, 8, 1)).toBeCloseTo(tileNoise(8, y, 8, 1), 10);
  });

  it('flat height produces the neutral normal (128,128,255)', () => {
    const n = heightToNormal(new Float32Array(16 * 16).fill(0.5), 16, 3);
    expect([n[0], n[1], n[2], n[3]]).toEqual([128, 128, 255, 255]);
  });

  it('a slope tilts the normal away from +Z', () => {
    const size = 16;
    const h = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = Math.sin((x / size) * Math.PI * 2);
    const n = heightToNormal(h, size, 2);
    expect(n[(8 * size + 0) * 4]).toBeLessThan(128); // rising slope at x=0 → negative x normal
  });

  for (const [name, gen] of [['titanium', brushedTitanium], ['carbon', carbonWeave], ['deck', deckPlating]] as const) {
    it(`${name}: produces complete PBR map sets with varied content`, () => {
      const m = gen(64);
      for (const buf of [m.albedo, m.roughness, m.metalness, m.normal]) expect(buf.length).toBe(64 * 64 * 4);
      const tones = new Set<number>();
      for (let i = 0; i < m.albedo.length; i += 4) tones.add(m.albedo[i]);
      expect(tones.size).toBeGreaterThan(8);
      expect(m.albedo[3]).toBe(255);
    });
  }

  it('deck plating carries an etched-conduit emissive mask', () => {
    const m = deckPlating(128);
    expect(m.emissive).toBeDefined();
    let lit = 0;
    for (let i = 0; i < m.emissive!.length; i += 4) if (m.emissive![i] > 200) lit++;
    expect(lit).toBeGreaterThan(0);
    expect(lit).toBeLessThan(128 * 128 * 0.25);
  });

  it('material library has no untextured hull materials and disposes cleanly', () => {
    const lib = createMaterialLibrary(32, 1);
    for (const m of [lib.titanium, lib.carbon, lib.deck, lib.enemyHull]) {
      expect(m.map).toBeInstanceOf(THREE.DataTexture);
      expect(m.normalMap).toBeInstanceOf(THREE.DataTexture);
      expect(m.roughnessMap).toBeInstanceOf(THREE.DataTexture);
    }
    expect(lib.titanium.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(lib.titanium.normalMap!.colorSpace).toBe(THREE.NoColorSpace);
    let disposed = 0;
    for (const t of lib.textures) t.addEventListener('dispose', () => disposed++);
    lib.dispose();
    expect(disposed).toBe(lib.textures.length);
  });
});

describe('quality tiers', () => {
  it('caps DPR at the tier limit and never above 2', () => {
    expect(effectiveDpr(3, 'ultra')).toBe(2);
    expect(effectiveDpr(3, 'balanced')).toBe(1.5);
    expect(effectiveDpr(3, 'low')).toBe(1);
    expect(effectiveDpr(1, 'ultra')).toBe(1);
    expect(effectiveDpr(Number.NaN, 'ultra')).toBe(1);
  });

  it('scales budgets downward from ultra to low', () => {
    const [u, b, l] = QUALITY_TIERS.map((t) => QUALITY[t]);
    expect(u.shadowMapSize).toBeGreaterThan(b.shadowMapSize);
    expect(b.shadowMapSize).toBeGreaterThan(l.shadowMapSize);
    expect(u.particleScale).toBeGreaterThan(b.particleScale);
    expect(b.particleScale).toBeGreaterThan(l.particleScale);
    expect(l.bloom).toBe(false);
    expect(u.pointLights).toBeLessThanOrEqual(4);
  });

  it('picks a conservative default for weak/mobile devices', () => {
    expect(defaultTier({ mobile: true })).toBe('low');
    expect(defaultTier({ cores: 4 })).toBe('balanced');
    expect(defaultTier({ cores: 12, memory: 16 })).toBe('ultra');
  });
});
