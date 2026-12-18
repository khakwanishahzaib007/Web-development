/**
 * Procedural PBR texture synthesis on raw RGBA byte buffers (no DOM needed, so it is unit-testable
 * in Node). Every pattern is tileable: noise lattices wrap at the texture period.
 */
import * as THREE from 'three';

export interface PixelMaps {
  size: number;
  albedo: Uint8Array;
  roughness: Uint8Array;
  metalness: Uint8Array;
  normal: Uint8Array;
  emissive?: Uint8Array;
}

function hash2i(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Tileable value noise with integer period `period` (in lattice cells). */
export function tileNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const m = (v: number) => ((v % period) + period) % period;
  const a = hash2i(m(xi), m(yi), seed), b = hash2i(m(xi + 1), m(yi), seed);
  const c = hash2i(m(xi), m(yi + 1), seed), d = hash2i(m(xi + 1), m(yi + 1), seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function tileFbm(x: number, y: number, period: number, seed: number, octaves = 4): number {
  let s = 0, a = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    s += a * tileNoise(x * f, y * f, period * f, seed + i * 17);
    norm += a;
    a *= 0.5;
    f *= 2;
  }
  return s / norm;
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

/** Sobel normal map from a wrapping height field. Flat height → (128,128,255). */
export function heightToNormal(height: Float32Array, size: number, strength: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      let nx = -dx * strength, ny = -dy * strength, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * size + x) * 4;
      out[i] = clamp255(Math.round((nx * 0.5 + 0.5) * 255));
      out[i + 1] = clamp255(Math.round((ny * 0.5 + 0.5) * 255));
      out[i + 2] = clamp255(Math.round((nz * 0.5 + 0.5) * 255));
      out[i + 3] = 255;
    }
  }
  return out;
}

function alloc(size: number) {
  return {
    albedo: new Uint8Array(size * size * 4),
    roughness: new Uint8Array(size * size * 4),
    metalness: new Uint8Array(size * size * 4),
    height: new Float32Array(size * size),
  };
}

function put(buf: Uint8Array, i: number, r: number, g: number, b: number) {
  buf[i] = clamp255(r); buf[i + 1] = clamp255(g); buf[i + 2] = clamp255(b); buf[i + 3] = 255;
}

/** Brushed titanium hull: anisotropic streaks, panel seams, rivets. */
export function brushedTitanium(size: number, seed = 1): PixelMaps {
  const { albedo, roughness, metalness, height } = alloc(size);
  const panel = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const streak = tileFbm(u * 4, v * 160, 4, seed, 3);
      const blotch = tileFbm(u * 6, v * 6, 6, seed + 9, 4);
      const px = x % panel, py = y % panel;
      const seamD = Math.min(px, py, panel - px, panel - py);
      const seam = seamD < 1.5 ? 1 : 0;
      const rx = (px % (panel / 4)) - panel / 8, ry = py - panel * 0.06;
      const rivet = Math.hypot(rx, ry) < size / 160 ? 1 : 0;
      const h = streak * 0.25 - seam * 1.2 + rivet * 0.8 + blotch * 0.1;
      height[y * size + x] = h;
      const tone = 150 + streak * 50 + blotch * 30 - seam * 70;
      const i = (y * size + x) * 4;
      put(albedo, i, tone * 0.96, tone * 0.98, tone * 1.04);
      const rough = 70 + streak * 70 + blotch * 40 + seam * 110 - rivet * 30;
      put(roughness, i, 0, rough, 0); // glTF convention: roughness in G
      const metal = seam ? 120 : 255;
      put(metalness, i, 0, 0, metal); // metalness in B
    }
  }
  return { size, albedo, roughness, metalness, normal: heightToNormal(height, size, 2.2) };
}

/** 2×2 twill carbon-fibre weave with clear resin sheen variation. */
export function carbonWeave(size: number, seed = 2): PixelMaps {
  const { albedo, roughness, metalness, height } = alloc(size);
  const tow = Math.max(4, size / 32);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tx = Math.floor(x / tow), ty = Math.floor(y / tow);
      const horizontal = ((tx + ty) >> 1) % 2 === 0;
      const local = horizontal ? (y % tow) / tow : (x % tow) / tow;
      const along = horizontal ? x / tow : y / tow;
      const bulge = Math.sin(local * Math.PI);
      const fibres = 0.5 + 0.5 * Math.sin((horizontal ? y : x) * 2.7);
      const n = tileNoise((x / size) * 32, (y / size) * 32, 32, seed);
      const h = bulge * 0.8 + fibres * 0.08 + Math.sin(along * Math.PI) * 0.1;
      height[y * size + x] = h;
      const tone = 14 + bulge * 22 + fibres * 6 + n * 6;
      const i = (y * size + x) * 4;
      put(albedo, i, tone * 0.95, tone, tone * 1.15);
      put(roughness, i, 0, 80 + (1 - bulge) * 70 + n * 20, 0);
      put(metalness, i, 0, 0, 10);
    }
  }
  return { size, albedo, roughness, metalness, normal: heightToNormal(height, size, 1.6) };
}

/** Orbital deck plating with etched energy conduits (emissive mask) and bolted panels. */
export function deckPlating(size: number, seed = 3): PixelMaps {
  const { albedo, roughness, metalness, height } = alloc(size);
  const emissive = new Uint8Array(size * size * 4);
  const panel = size / 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const px = x % panel, py = y % panel;
      const pi = Math.floor(x / panel), pj = Math.floor(y / panel);
      const seamD = Math.min(px, py, panel - px, panel - py);
      const seam = seamD < 1.2 ? 1 : seamD < 2.5 ? 0.4 : 0;
      const wear = tileFbm(u * 8, v * 8, 8, seed, 4);
      const grime = tileFbm(u * 3, v * 3, 3, seed + 5, 3);
      const panelTone = hash2i(pi, pj, seed) * 18;
      // Conduits: sparse continuous channels a quarter-panel off the seams (never on beam lines).
      const cx = Math.abs(px - panel * 0.25), cy = Math.abs(py - panel * 0.25);
      const channel = Math.min(pi % 4 === 1 ? cx : 999, pj % 4 === 3 ? cy : 999);
      const conduit = channel < size / 220 + 0.6 ? 1 : 0;
      const groove = channel < size / 110 + 1 ? 1 : 0;
      const bolt = [panel * 0.08, panel * 0.92].some((bx) => [panel * 0.08, panel * 0.92].some((by) => Math.hypot(px - bx, py - by) < size / 200 + 0.8)) ? 1 : 0;
      const h = -seam * 1.0 - groove * 0.8 + bolt * 0.7 + wear * 0.15;
      height[y * size + x] = h;
      const tone = 58 + panelTone + wear * 30 - grime * 22 - seam * 30 - groove * 25;
      const i = (y * size + x) * 4;
      put(albedo, i, tone * 0.88, tone * 0.93, tone * 1.08);
      put(roughness, i, 0, 120 + wear * 70 + grime * 40 - conduit * 60, 0);
      put(metalness, i, 0, 0, 170 + wear * 60 - groove * 120);
      const glow = conduit ? 255 : groove ? 30 : 0;
      put(emissive, i, glow, glow, glow);
    }
  }
  return { size, albedo, roughness, metalness, normal: heightToNormal(height, size, 2.0), emissive };
}

export function toTexture(data: Uint8Array, size: number, srgb: boolean, anisotropy = 1, repeat = 1): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
