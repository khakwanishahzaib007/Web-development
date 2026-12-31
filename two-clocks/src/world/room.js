// Loads the study in one year and brings it to life.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { handAngles } from '../core/game.js';
import { beam, dust, flame, rainyPane, sparks, time } from './effects.js';
import { loadGarden, outsideView } from './garden.js';
import { ROOM, makeLight } from './light.js';
import { trueMirror } from './mirror.js';

export const WINDOWS = { desk: 1.15, fire: -1.35 };       // along z
const PANE = { low: 0.96, middle: 1.87, high: 2.78, half: 0.58, lift: 0.86 };
const REST = { hand_hour: 312.7, hand_minute: 222.7 };   // where the scanned hands point, in degrees from twelve
export const DIAL = new THREE.Vector3(-2.47, 1.732, 0);

const v = (x, y, z) => new THREE.Vector3(x, y, z);

export const YEAR = {
  1926: {
    still: 1, flicker: 1, exposure: 3.0, warm: true,
    lamps: [
      { at: [-1.72, 1.02, -0.98], power: 1.0, colour: [1, 0.58, 0.27] },
      { at: [2.34, 1.28, 1.67], power: 1.0, colour: [1, 0.58, 0.27] },
      { at: [0, 0.36, -2.98], power: 1.4, colour: [1, 0.4, 0.11], fire: true },
      { at: [0, 1.55, -2.72], power: 0.5, colour: [1, 0.5, 0.17], fire: true },
    ],
    pane: { bright: 0.9, wet: 1 },
    garden: { light: 0.85, colour: [0.72, 0.88, 1.2], wet: 0.5, rain: [0.012, 0.015, 0.022], mist: [0.012, 0.018, 0.03] },
    dust: { count: 130, colour: [0.22, 0.13, 0.06], focus: [v(0, 0.5, -2.6), v(0, 1.4, 0.6)], reach: 1.3, size: 3.2 },
    // Solid furniture, as [x from, x to, z from, z to].
    solid: [[-2.8, -2.4, -3.2, 3.2], [-0.98, 0.98, -3.2, -2.42], [1.98, 2.8, 0.38, 1.92], [0.45, 2.25, 2.1, 3.2], [1.3, 2.55, -3.2, -2.6], [-1.65, -0.62, -2.0, -0.95], [-0.9, 0.05, -1.0, -0.28], [-1.98, -1.46, -1.24, -0.72], [1.15, 1.86, 0.7, 1.42]],
  },
  2026: {
    still: 0.62, flicker: 4.5, exposure: 3.0, warm: false,
    lamps: [
      { at: [3.0, 1.95, 1.15], power: 2.2, colour: [0.62, 0.78, 1] },
      { at: [3.0, 1.95, -1.35], power: 2.2, colour: [0.62, 0.78, 1] },
      { at: [2.0, 1.04, 1.43], power: 0.8, colour: [1, 0.84, 0.62], fire: true },
    ],
    pane: { bright: 1.15, wet: 1 },
    garden: { light: 0.27, colour: [1, 1, 1], wet: 0.5, rain: [0.07, 0.08, 0.09], mist: [0.2, 0.23, 0.25] },
    dust: { count: 420, colour: [0.3, 0.26, 0.2], focus: [v(2.0, 1.04, 1.43), v(-2.5, 1.62, 0)], reach: 0.85, size: 3.6 },
    solid: [[-2.8, -2.4, -3.2, 3.2], [-0.98, 0.98, -3.2, -2.42], [1.98, 2.8, 0.38, 1.92], [0.45, 2.25, 2.1, 3.2], [1.3, 2.55, -3.2, -2.6], [-1.8, -0.5, -2.1, -0.8], [-0.75, 0.45, 2.05, 3.2], [0.75, 1.48, 0.28, 1.0], [2.2, 2.8, -2.75, -1.95]],
  },
};

let compressed;

/** `onShare` hears how much has arrived, from 0 to 1. The room itself is nearly all of it, the garden the rest. */
export async function loadRoom(year, renderer, camera, { light: small, onShare = () => {} }) {
  const arrived = (from, share) => ({ loaded, total }) => { if (total) onShare(from + share * Math.min(1, loaded / total)); };
  const base = `${import.meta.env.BASE_URL}rooms/${year}/`;
  const settings = YEAR[year];
  const textures = new THREE.TextureLoader();
  compressed ??= new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(compressed);
  const names = ['shell_still', 'shell_flicker', 'furniture_still', 'furniture_flicker'];
  const [gltf, { scale: scales, flames }, garden, ...maps] = await Promise.all([
    loader.loadAsync(`${base}room.glb`, arrived(0, 0.82)),
    fetch(`${base}light.json`).then((r) => r.json()),
    textures.loadAsync(`${base}garden.webp`),
    ...names.map((n) => textures.loadAsync(`${base}${n}${small ? '_half' : ''}.webp`)),
  ]);
  garden.colorSpace = THREE.SRGBColorSpace;
  const lightMaps = Object.fromEntries(names.map((n, i) => {
    const t = maps[i];
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false;
    t.channel = 1;
    t.anisotropy = 4;
    return [n, t];
  }));

  const scene = new THREE.Scene();
  const light = makeLight(year, settings.lamps);
  const parts = {};
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  gltf.scene.updateMatrixWorld(true);
  const made = new Map();
  let glass;
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const root = topName(o, gltf.scene);
    if (root === 'mirror') { glass = o; return; }
    if (root.startsWith('glass_')) {
      o.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.05, transparent: true, opacity: settings.warm ? 0.12 : 0.2, depthWrite: false });
      return;
    }
    const group = root === 'shell' ? 'shell' : 'furniture';
    const key = `${group}:${o.material.uuid}`;
    if (!made.has(key)) {
      const m = o.material.clone();
      // Truly refracting glass would draw the whole room a second time in every picture.
      if (m.transmission > 0) Object.assign(m, { transparent: true, depthWrite: false, opacity: 1 - m.transmission * 0.8, transmission: 0 });
      light.apply(m, lightMaps[`${group}_still`], lightMaps[`${group}_flicker`], ['sheet', 'velvet'].includes(o.material.name));
      m.userData.group = group;
      for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = anisotropy;
      made.set(key, m);
    }
    o.material = made.get(key);
    parts[root] ??= o.parent?.name === root ? o.parent : o;
  });
  scene.add(gltf.scene);

  // The two light layers were stored with their own scale for each picture.
  for (const m of made.values()) {
    const compile = m.onBeforeCompile;
    const g = m.userData.group;
    const [a, b] = [scales[`${g}_still`], scales[`${g}_flicker`]];
    m.onBeforeCompile = (shader, r) => {
      compile(shader, r);
      shader.fragmentShader = shader.fragmentShader
        .replaceAll(').rgb * uStill', `).rgb * uStill * ${a.toFixed(4)}`)
        .replaceAll(').rgb * uFlicker', `).rgb * uFlicker * ${b.toFixed(4)}`);
    };
    m.customProgramCacheKey = () => `room-${year}-${g}-${m.defines.CLOTH ?? 0}`;
  }

  const outside = await loadGarden(year, { base, loader, painting: garden, renderer, settings, small, onProgress: arrived(0.82, 0.18) });
  const paneMaterials = [];
  const sashes = {};
  for (const [name, z] of Object.entries(WINDOWS)) {
    const glaze = (x, low, high) => {
      const pane = rainyPane({ painting: garden, outside: outsideView, eye: camera }, PANE.half * 2, high - low, new THREE.Vector2(z, low), settings.pane);
      pane.position.set(x, (low + high) / 2, z);
      pane.rotation.y = -Math.PI / 2;
      paneMaterials.push(pane.material);
      scene.add(pane);
      return pane;
    };
    glaze(2.946, PANE.middle - 0.01, PANE.high);
    const lower = [parts[`sash_${name}`], glaze(2.906, PANE.low + 0.02, PANE.middle)];
    const box = new THREE.Box3(v(2.85, PANE.low, z - PANE.half), v(2.96, PANE.high, z + PANE.half));
    sashes[name] = { lower: lower.map((o) => [o, o.position.y]), box, open: 0, wanted: 0 };
  }
  for (const [kind, ...place] of flames) {
    const at = v(...place);
    scene.add(flame(kind, at));
    if (kind === 'fire') scene.add(sparks(at));
  }
  const d = settings.dust;
  scene.add(dust(d.count, ROOM, d));
  if (year === '2026') scene.add(beam(v(2.0, 1.04, 1.43), v(-2.45, 1.62, -0.06), 0.72));

  const mirror = trueMirror(glass, { width: small ? 320 : 640, samples: small ? 0 : 4, old: year === '2026' });
  glass.removeFromParent();

  // What the polished things in the room reflect: the room itself, seen from its middle.
  const target = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const eye = new THREE.CubeCamera(0.05, 20, target);
  eye.position.copy(ROOM.eye);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const black = pmrem.fromScene(new THREE.Scene());
  scene.environment = black.texture;
  eye.update(renderer, scene);
  scene.environment = pmrem.fromCubemap(target.texture).texture;
  light.uniforms.uReflect.value = 1;
  target.dispose();
  scene.add(mirror);

  // Each hand hangs from a pivot at the middle of the dial, wherever the packer moved its own origin.
  const pivot = (part) => {
    const g = new THREE.Group();
    g.position.copy(DIAL);
    scene.add(g);
    g.updateMatrixWorld();
    g.attach(part);
    return g;
  };
  const hands = { hour: pivot(parts.hand_hour), minute: pivot(parts.hand_minute) };
  const setClock = (minutes) => {
    const a = handAngles(minutes);
    hands.hour.rotation.x = -(a.hour - THREE.MathUtils.degToRad(REST.hand_hour));
    hands.minute.rotation.x = -(a.minute - THREE.MathUtils.degToRad(REST.hand_minute));
  };

  let flash = 0;
  function update(dt) {
    const t = time.value;
    if (settings.warm) {
      const n = Math.sin(t * 11.3) * 0.5 + Math.sin(t * 17.9 + 1.3) * 0.3 + Math.sin(t * 5.1 + 0.7) * 0.6 + Math.sin(t * 29.7) * 0.15;
      light.uniforms.uFlicker.value = settings.flicker * (1 + n * 0.085);
    } else {
      const dip = Math.sin(t * 0.7) * Math.sin(t * 1.9 + 2) > 0.93 ? 0.55 + 0.3 * Math.sin(t * 60) : 1;       // a tired battery
      light.uniforms.uFlicker.value = settings.flicker * dip;
    }
    flash = Math.max(0, flash - dt * 2.4);
    const bolt = flash * (0.6 + 0.4 * Math.sin(t * 50));
    light.uniforms.uStill.value = settings.still * (1 + bolt * 1.6);
    for (const m of paneMaterials) m.uniforms.uFlash.value = bolt * 5;
    outside.flash(bolt);
    for (const s of Object.values(sashes)) {
      if (s.open === s.wanted) continue;
      s.open = s.wanted > s.open ? Math.min(1, s.open + dt / 1.1) : Math.max(0, s.open - dt / 1.1);
      const k = s.open * s.open * (3 - 2 * s.open);
      for (const [o, y] of s.lower) o.position.y = y + k * PANE.lift;
    }
  }

  /** Draws the garden first, if any of it can be seen from here. */
  const sight = new THREE.Frustum();
  const lens = new THREE.Matrix4();
  function lookOutside() {
    camera.updateMatrixWorld();
    sight.setFromProjectionMatrix(lens.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const out = camera.position.x > 2.8;
    const seen = Object.values(sashes).filter((s) => sight.intersectsBox(s.box));
    scene.background = out || seen.some((s) => s.open > 0) ? outsideView : null;
    if (out || seen.length) outside.render(camera);
  }

  /** Slides a window up or down. Says whether it had to move. */
  function open(name, on) {
    const moves = sashes[name].wanted !== (on ? 1 : 0);
    sashes[name].wanted = on ? 1 : 0;
    return moves;
  }
  /** The window that stands open widest, for the sound of the rain. */
  function openWindow() {
    const [name, s] = Object.entries(sashes).reduce((a, b) => (b[1].open > a[1].open ? b : a));
    return { window: name, open: s.open };
  }

  function show(state) {
    if (parts.hot_packet) parts.hot_packet.visible = state.mission === 'seed' && !state.seed;
    outside.show(state);
  }

  return { year, scene, parts, light, settings, setClock, show, lookOutside, open, openWindow, update, sharpen: mirror.sharpen, strike: () => { flash = 1; } };
}

function topName(o, stop) {
  let n = o;
  while (n.parent && n.parent !== stop) n = n.parent;
  return n.name;
}
