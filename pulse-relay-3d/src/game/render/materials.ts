import * as THREE from 'three';
import { brushedTitanium, carbonWeave, deckPlating, toTexture, type PixelMaps } from './textures';

export interface MaterialLibrary {
  titanium: THREE.MeshStandardMaterial;
  titaniumDark: THREE.MeshStandardMaterial;
  carbon: THREE.MeshPhysicalMaterial;
  deck: THREE.MeshStandardMaterial;
  enemyHull: THREE.MeshStandardMaterial;
  emissiveCyan: THREE.MeshStandardMaterial;
  emissiveAmber: THREE.MeshStandardMaterial;
  emissiveViolet: THREE.MeshStandardMaterial;
  emissiveThreat: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  textures: THREE.Texture[];
  dispose(): void;
}

function mapsToTextures(m: PixelMaps, anisotropy: number, repeat: number) {
  return {
    map: toTexture(m.albedo, m.size, true, anisotropy, repeat),
    roughnessMap: toTexture(m.roughness, m.size, false, anisotropy, repeat),
    metalnessMap: toTexture(m.metalness, m.size, false, anisotropy, repeat),
    normalMap: toTexture(m.normal, m.size, false, anisotropy, repeat),
    emissiveMap: m.emissive ? toTexture(m.emissive, m.size, true, anisotropy, repeat) : null,
  };
}

/**
 * Enemy hull material: per-instance `aGlow` (HDR rgb) drives the emissive conduit pattern so each
 * enemy can carry its archetype colour and a hit flash without separate materials.
 */
function patchInstancedGlow(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aGlow;\nvarying vec3 vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance = vGlow * (0.28 + totalEmissiveRadiance);');
  };
  mat.customProgramCacheKey = () => 'instanced-glow-v2';
}

export function createMaterialLibrary(textureSize: number, anisotropy: number): MaterialLibrary {
  const ti = mapsToTextures(brushedTitanium(textureSize), anisotropy, 1);
  const cb = mapsToTextures(carbonWeave(textureSize), anisotropy, 2);
  const dk = mapsToTextures(deckPlating(textureSize), anisotropy, 2);
  const textures: THREE.Texture[] = [];
  for (const set of [ti, cb, dk]) for (const t of Object.values(set)) if (t) textures.push(t);

  const titanium = new THREE.MeshStandardMaterial({
    name: 'BrushedTitanium', map: ti.map, roughnessMap: ti.roughnessMap, metalnessMap: ti.metalnessMap, normalMap: ti.normalMap,
    metalness: 1, roughness: 1, normalScale: new THREE.Vector2(0.6, 0.6), color: 0xd8dde6, envMapIntensity: 1.1,
  });
  const titaniumDark = titanium.clone();
  titaniumDark.name = 'TitaniumDark';
  titaniumDark.color.set(0x6d7488);

  const carbon = new THREE.MeshPhysicalMaterial({
    name: 'CarbonWeave', map: cb.map, roughnessMap: cb.roughnessMap, normalMap: cb.normalMap, metalness: 0.1, roughness: 1,
    clearcoat: 0.7, clearcoatRoughness: 0.18, normalScale: new THREE.Vector2(0.5, 0.5), envMapIntensity: 0.9,
  });

  const deck = new THREE.MeshStandardMaterial({
    name: 'DeckPlating', map: dk.map, roughnessMap: dk.roughnessMap, metalnessMap: dk.metalnessMap, normalMap: dk.normalMap,
    emissiveMap: dk.emissiveMap, emissive: new THREE.Color(0.2, 0.85, 1.0), emissiveIntensity: 0.32, metalness: 1, roughness: 1,
    color: 0xb4bccc, envMapIntensity: 0.45,
  });

  const enemyHull = new THREE.MeshStandardMaterial({
    name: 'EnemyHull', map: ti.map, roughnessMap: ti.roughnessMap, metalnessMap: ti.metalnessMap, normalMap: ti.normalMap,
    emissiveMap: dk.emissiveMap, emissive: 0xffffff, emissiveIntensity: 1, metalness: 1, roughness: 1, color: 0x3c4152,
  });
  patchInstancedGlow(enemyHull);

  const emissive = (name: string, c: THREE.ColorRepresentation, k: number) =>
    new THREE.MeshStandardMaterial({ name, color: 0x111111, emissive: c, emissiveIntensity: k, roughness: 0.4, metalness: 0 });

  const glass = new THREE.MeshPhysicalMaterial({
    name: 'VisorGlass', color: 0x0a1426, metalness: 0, roughness: 0.05, transmission: 0, clearcoat: 1, clearcoatRoughness: 0.03,
    envMapIntensity: 1.6, reflectivity: 0.9,
  });

  const lib: MaterialLibrary = {
    titanium, titaniumDark, carbon, deck, enemyHull, glass,
    emissiveCyan: emissive('EmissiveCyan', 0x5cf2ff, 3.2),
    emissiveAmber: emissive('EmissiveAmber', 0xffb547, 3.0),
    emissiveViolet: emissive('EmissiveViolet', 0xa58bff, 3.0),
    emissiveThreat: emissive('EmissiveThreat', 0xff4d73, 3.0),
    textures,
    dispose() {
      for (const t of textures) t.dispose();
      for (const m of [titanium, titaniumDark, carbon, deck, enemyHull, glass, lib.emissiveCyan, lib.emissiveAmber, lib.emissiveViolet, lib.emissiveThreat]) m.dispose();
    },
  };
  return lib;
}
