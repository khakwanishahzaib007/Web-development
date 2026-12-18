import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CELL, DECK_RADIUS } from '../config';
import { buildableCells } from '../grid';
import type { EnemyKind, RelayKind } from '../types';
import type { MaterialLibrary } from './materials';

/** Merge after normalising to non-indexed position/normal/uv (polyhedra are non-indexed). */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const norm = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k);
    return n;
  });
  const out = mergeGeometries(norm, false);
  norm.forEach((g) => g.dispose());
  if (!out) throw new Error('Enemy geometry merge failed');
  out.computeBoundingSphere();
  return out;
}

const T = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s: [number, number, number] = [1, 1, 1]) => {
  g.scale(...s);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
};

/** Enemy hulls; forward is +X. Sized to roughly match ENEMY_DEFS radius. */
export function createEnemyGeometry(kind: EnemyKind): THREE.BufferGeometry {
  switch (kind) {
    case 'drifter':
      return merge([
        T(new THREE.ConeGeometry(0.32, 1.25, 6), 0.1, 0, 0, 0, 0, -Math.PI / 2),
        T(new THREE.BoxGeometry(0.55, 0.05, 1.05), -0.25, 0, 0),
        T(new THREE.BoxGeometry(0.4, 0.38, 0.05), -0.32, 0.12, 0),
        T(new THREE.OctahedronGeometry(0.2, 0), -0.45, 0, 0, 0, 0, 0, [1.4, 0.7, 0.7]),
      ]);
    case 'shielder':
      return merge([
        T(new THREE.IcosahedronGeometry(0.55, 0), 0, 0, 0),
        T(new THREE.TorusGeometry(0.78, 0.07, 6, 24), 0, 0, 0, Math.PI / 2),
        T(new THREE.CylinderGeometry(0.08, 0.14, 0.9, 6), 0, -0.55, 0),
        T(new THREE.BoxGeometry(0.9, 0.12, 0.2), 0.35, 0, 0),
      ]);
    case 'splitter': {
      const parts: THREE.BufferGeometry[] = [T(new THREE.SphereGeometry(0.24, 10, 8), 0, 0, 0)];
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        parts.push(T(new THREE.OctahedronGeometry(0.3, 0), Math.cos(a) * 0.38, Math.sin(a) * 0.38, 0, 0, 0, a));
        parts.push(T(new THREE.CylinderGeometry(0.04, 0.04, 0.4, 4), Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0, 0, 0, a + Math.PI / 2));
      }
      return merge(parts);
    }
    case 'shard':
      return merge([T(new THREE.TetrahedronGeometry(0.34, 0), 0, 0, 0, 0, 0, 0, [1.5, 0.8, 0.8])]);
    case 'warden': {
      const parts: THREE.BufferGeometry[] = [
        T(new THREE.DodecahedronGeometry(1.0, 0), 0, 0, 0),
        T(new THREE.TorusGeometry(1.45, 0.12, 8, 40), 0, 0, 0, Math.PI / 2),
        T(new THREE.TorusGeometry(1.75, 0.07, 6, 40), 0, 0, 0, Math.PI / 2.6, 0.4),
        T(new THREE.ConeGeometry(0.35, 1.4, 6), 1.2, 0, 0, 0, 0, -Math.PI / 2),
      ];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        parts.push(T(new THREE.ConeGeometry(0.12, 0.7, 5), Math.cos(a) * 1.05 - 0.2, Math.sin(a) * 1.05, 0, 0, 0, a - Math.PI / 2));
      }
      return merge(parts);
    }
  }
}

export interface RelayVisual {
  group: THREE.Group;
  head: THREE.Group;
  emitter: THREE.Mesh;
  emitterMat: THREE.MeshStandardMaterial;
  ring: THREE.Mesh;
  ownedMaterials: THREE.Material[];
  ownedGeometries: THREE.BufferGeometry[];
}

const RELAY_TINT: Record<RelayKind, THREE.ColorRepresentation> = { deflector: 0x5cf2ff, splitter: 0xffb547, arc: 0xa58bff };

/** Relay pylon: carbon plinth, titanium mast, orientable head with emitter prism and facing fin. */
export function createRelayVisual(kind: RelayKind, lib: MaterialLibrary, shared: SharedGeometry): RelayVisual {
  const group = new THREE.Group();
  const base = new THREE.Mesh(shared.relayBase, lib.carbon);
  base.castShadow = base.receiveShadow = true;
  group.add(base);
  const mast = new THREE.Mesh(shared.relayMast, lib.titanium);
  mast.position.y = 0.75;
  mast.castShadow = true;
  group.add(mast);
  const emitterMat = new THREE.MeshStandardMaterial({ color: 0x080808, emissive: RELAY_TINT[kind], emissiveIntensity: 1, roughness: 0.3, metalness: 0 });
  const ring = new THREE.Mesh(shared.relayRing, emitterMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.12;
  group.add(ring);

  const head = new THREE.Group();
  head.position.y = 1.15;
  group.add(head);
  const collar = new THREE.Mesh(shared.relayCollar, lib.titaniumDark);
  collar.castShadow = true;
  head.add(collar);
  let emitter: THREE.Mesh;
  if (kind === 'deflector') {
    emitter = new THREE.Mesh(shared.deflectorPrism, emitterMat);
    emitter.rotation.y = Math.PI / 4;
  } else if (kind === 'splitter') {
    emitter = new THREE.Mesh(shared.splitterPrism, emitterMat);
  } else {
    emitter = new THREE.Mesh(shared.arcCoil, emitterMat);
    const crown = new THREE.Mesh(shared.arcCrown, lib.titanium);
    crown.position.y = 0.55;
    crown.castShadow = true;
    head.add(crown);
  }
  emitter.position.y = 0.05;
  head.add(emitter);
  const fin = new THREE.Mesh(shared.relayFin, lib.titanium);
  fin.position.set(0.5, 0, 0);
  fin.castShadow = true;
  head.add(fin);
  if (kind === 'splitter') {
    for (const s of [-1, 1]) {
      const f = new THREE.Mesh(shared.relayFin, lib.titaniumDark);
      const a = (s * Math.PI) / 4;
      f.position.set(Math.cos(a) * 0.45, 0, -Math.sin(a) * 0.45);
      f.rotation.y = a;
      f.scale.setScalar(0.7);
      head.add(f);
    }
  }
  return { group, head, emitter, emitterMat, ring, ownedMaterials: [emitterMat], ownedGeometries: [] };
}

export interface TowerVisual {
  group: THREE.Group;
  yaw: THREE.Group;
  pitch: THREE.Group;
  barrel: THREE.Mesh;
  chargeRing: THREE.Mesh;
  chargeMat: THREE.MeshStandardMaterial;
  pips: THREE.Mesh[];
  pipMat: THREE.MeshStandardMaterial;
  ownedMaterials: THREE.Material[];
}

export function createTowerVisual(lib: MaterialLibrary, shared: SharedGeometry): TowerVisual {
  const group = new THREE.Group();
  const pad = new THREE.Mesh(shared.towerPad, lib.carbon);
  pad.receiveShadow = pad.castShadow = true;
  group.add(pad);
  const column = new THREE.Mesh(shared.towerColumn, lib.titanium);
  column.position.y = 1.0;
  column.castShadow = column.receiveShadow = true;
  group.add(column);
  const chargeMat = new THREE.MeshStandardMaterial({ color: 0x050505, emissive: 0xffb547, emissiveIntensity: 0.2, roughness: 0.3 });
  const chargeRing = new THREE.Mesh(shared.towerRing, chargeMat);
  chargeRing.rotation.x = Math.PI / 2;
  chargeRing.position.y = 0.3;
  group.add(chargeRing);
  const pipMat = new THREE.MeshStandardMaterial({ color: 0x050505, emissive: 0x7dffb0, emissiveIntensity: 2.6, roughness: 0.3 });
  const pips: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const p = new THREE.Mesh(shared.towerPip, pipMat);
    const a = (i / 5) * Math.PI * 2;
    p.position.set(Math.cos(a) * 0.98, 0.62, Math.sin(a) * 0.98);
    p.visible = false;
    group.add(p);
    pips.push(p);
  }
  const yaw = new THREE.Group();
  yaw.position.y = 2.3;
  group.add(yaw);
  const housing = new THREE.Mesh(shared.towerHousing, lib.titaniumDark);
  housing.castShadow = true;
  yaw.add(housing);
  const pitch = new THREE.Group();
  yaw.add(pitch);
  const barrel = new THREE.Mesh(shared.towerBarrel, lib.titanium);
  barrel.castShadow = true;
  pitch.add(barrel);
  const muzzle = new THREE.Mesh(shared.towerMuzzle, chargeMat);
  muzzle.position.x = 1.15;
  muzzle.rotation.z = Math.PI / 2;
  pitch.add(muzzle);
  const visor = new THREE.Mesh(shared.towerVisor, lib.glass);
  visor.position.set(0.25, 0.28, 0);
  yaw.add(visor);
  return { group, yaw, pitch, barrel, chargeRing, chargeMat, pips, pipMat, ownedMaterials: [chargeMat, pipMat] };
}

export interface SharedGeometry {
  relayBase: THREE.BufferGeometry;
  relayMast: THREE.BufferGeometry;
  relayRing: THREE.BufferGeometry;
  relayCollar: THREE.BufferGeometry;
  deflectorPrism: THREE.BufferGeometry;
  splitterPrism: THREE.BufferGeometry;
  arcCoil: THREE.BufferGeometry;
  arcCrown: THREE.BufferGeometry;
  relayFin: THREE.BufferGeometry;
  towerPad: THREE.BufferGeometry;
  towerColumn: THREE.BufferGeometry;
  towerRing: THREE.BufferGeometry;
  towerPip: THREE.BufferGeometry;
  towerHousing: THREE.BufferGeometry;
  towerBarrel: THREE.BufferGeometry;
  towerMuzzle: THREE.BufferGeometry;
  towerVisor: THREE.BufferGeometry;
  all: THREE.BufferGeometry[];
}

export function createSharedGeometry(): SharedGeometry {
  const g = {
    relayBase: new THREE.CylinderGeometry(0.7, 0.82, 0.24, 8),
    relayMast: new THREE.CylinderGeometry(0.16, 0.24, 1.3, 8),
    relayRing: new THREE.TorusGeometry(0.78, 0.035, 6, 32),
    relayCollar: new THREE.CylinderGeometry(0.34, 0.3, 0.22, 8),
    deflectorPrism: new THREE.OctahedronGeometry(0.3, 0),
    splitterPrism: new THREE.TetrahedronGeometry(0.36, 0),
    arcCoil: new THREE.TorusKnotGeometry(0.2, 0.06, 48, 6, 2, 3),
    arcCrown: new THREE.SphereGeometry(0.16, 12, 8),
    relayFin: (() => {
      const s = new THREE.Shape();
      s.moveTo(-0.15, -0.12); s.lineTo(0.3, 0); s.lineTo(-0.15, 0.12); s.lineTo(-0.05, 0);
      const e = new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false });
      e.translate(0, 0, -0.03);
      e.rotateX(-Math.PI / 2);
      return e;
    })(),
    towerPad: new THREE.CylinderGeometry(1.35, 1.5, 0.3, 6),
    towerColumn: new THREE.CylinderGeometry(0.45, 0.7, 1.8, 6),
    towerRing: new THREE.TorusGeometry(1.2, 0.06, 6, 48),
    towerPip: new THREE.BoxGeometry(0.14, 0.14, 0.14),
    towerHousing: new THREE.SphereGeometry(0.55, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
    towerBarrel: (() => {
      const b = new THREE.CylinderGeometry(0.12, 0.16, 1.1, 8);
      b.rotateZ(-Math.PI / 2);
      b.translate(0.55, 0, 0);
      return b;
    })(),
    towerMuzzle: new THREE.CylinderGeometry(0.17, 0.17, 0.12, 10),
    towerVisor: new THREE.SphereGeometry(0.22, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
  };
  return { ...g, all: Object.values(g) };
}

export interface CoreVisual {
  group: THREE.Group;
  plasma: THREE.Mesh;
  rings: THREE.Mesh[];
  nozzles: THREE.Mesh[];
  nozzleMat: THREE.MeshStandardMaterial;
  shield: THREE.Mesh;
  ownedGeometries: THREE.BufferGeometry[];
  ownedMaterials: THREE.Material[];
}

export function createCoreVisual(lib: MaterialLibrary, plasmaMat: THREE.Material, shieldMat: THREE.Material): CoreVisual {
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const add = <G extends THREE.BufferGeometry>(geo: G) => (geos.push(geo), geo);
  const base = new THREE.Mesh(add(new THREE.CylinderGeometry(2.6, 3.0, 0.5, 16)), lib.carbon);
  base.position.y = 0.25;
  base.castShadow = base.receiveShadow = true;
  group.add(base);
  const plinth = new THREE.Mesh(add(new THREE.CylinderGeometry(1.5, 2.1, 0.6, 16)), lib.titanium);
  plinth.position.y = 0.75;
  plinth.castShadow = plinth.receiveShadow = true;
  group.add(plinth);
  const plasma = new THREE.Mesh(add(new THREE.SphereGeometry(1.05, 48, 32)), plasmaMat);
  plasma.position.y = 2.1;
  group.add(plasma);
  const rings: THREE.Mesh[] = [];
  const ringSpecs: Array<[number, number, number]> = [[1.6, 0.09, 0], [1.9, 0.06, 0.6], [2.2, 0.05, -0.9]];
  for (const [r, t, tilt] of ringSpecs) {
    const m = new THREE.Mesh(add(new THREE.TorusGeometry(r, t, 10, 96)), lib.titanium);
    m.position.y = 2.1;
    m.rotation.x = Math.PI / 2 + tilt;
    m.castShadow = true;
    group.add(m);
    rings.push(m);
  }
  // Struts tying plasma cage to plinth.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const s = new THREE.Mesh(add(new THREE.BoxGeometry(0.16, 1.6, 0.16)), lib.titaniumDark);
    s.position.set(Math.cos(a) * 1.35, 1.6, Math.sin(a) * 1.35);
    s.rotation.z = Math.cos(a) * 0.35;
    s.rotation.x = -Math.sin(a) * 0.35;
    s.castShadow = true;
    group.add(s);
  }
  const nozzleMat = new THREE.MeshStandardMaterial({ color: 0x080808, emissive: 0x5cf2ff, emissiveIntensity: 3, roughness: 0.3 });
  const nozzleGeo = add(new THREE.CylinderGeometry(0.22, 0.32, 0.7, 10));
  nozzleGeo.rotateZ(-Math.PI / 2);
  const nozzles: THREE.Mesh[] = [];
  for (let d = 0; d < 8; d++) {
    const a = (d * Math.PI) / 4;
    const housing = new THREE.Group();
    housing.position.set(Math.cos(a) * 1.55, 1.15, Math.sin(a) * 1.55);
    housing.rotation.y = -a;
    const n = new THREE.Mesh(nozzleGeo, d % 2 === 0 ? lib.titanium : lib.titaniumDark);
    n.castShadow = true;
    housing.add(n);
    const tip = new THREE.Mesh(add(new THREE.CircleGeometry(0.2, 12)), nozzleMat);
    tip.position.x = 0.36;
    tip.rotation.y = Math.PI / 2;
    housing.add(tip);
    group.add(housing);
    nozzles.push(n);
    housing.visible = d % 2 === 0;
    n.userData.housing = housing;
  }
  const shield = new THREE.Mesh(add(new THREE.SphereGeometry(3.3, 64, 32, 0, Math.PI * 2, 0, Math.PI * 0.56)), shieldMat);
  shield.position.y = 0.2;
  shield.renderOrder = 5;
  group.add(shield);
  return { group, plasma, rings, nozzles, nozzleMat, shield, ownedGeometries: geos, ownedMaterials: [nozzleMat] };
}

export interface DeckVisual {
  group: THREE.Group;
  gridLines: THREE.LineSegments;
  gridMat: THREE.LineBasicMaterial;
  outerRing: THREE.Mesh;
  rimMat: THREE.MeshStandardMaterial;
  ownedGeometries: THREE.BufferGeometry[];
  ownedMaterials: THREE.Material[];
}

export function createDeckVisual(lib: MaterialLibrary): DeckVisual {
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const add = <G extends THREE.BufferGeometry>(geo: G) => (geos.push(geo), geo);
  const deckGeo = add(new THREE.CircleGeometry(DECK_RADIUS + 0.4, 128));
  deckGeo.rotateX(-Math.PI / 2);
  // Planar UVs scaled so plating texels stay square.
  const pos = deckGeo.attributes.position as THREE.BufferAttribute;
  const uv = deckGeo.attributes.uv as THREE.BufferAttribute;
  // Texture period 8 units with 4 panels → panels match the 2-unit cell grid; +1 aligns seams to cell edges.
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + 1) / 16, (pos.getZ(i) + 1) / 16);
  const deck = new THREE.Mesh(deckGeo, lib.deck);
  deck.receiveShadow = true;
  group.add(deck);

  const rimMat = new THREE.MeshStandardMaterial({ color: 0x050505, emissive: 0x5cf2ff, emissiveIntensity: 1.5, roughness: 0.4 });
  const lip = new THREE.Mesh(add(new THREE.TorusGeometry(DECK_RADIUS + 0.45, 0.16, 8, 160)), lib.titanium);
  lip.rotation.x = Math.PI / 2;
  lip.castShadow = lip.receiveShadow = true;
  group.add(lip);
  const rimStrip = new THREE.Mesh(add(new THREE.TorusGeometry(DECK_RADIUS + 0.2, 0.035, 4, 160)), rimMat);
  rimStrip.rotation.x = Math.PI / 2;
  rimStrip.position.y = 0.06;
  group.add(rimStrip);
  const skirt = new THREE.Mesh(add(new THREE.CylinderGeometry(DECK_RADIUS + 0.45, DECK_RADIUS - 1.5, 1.6, 96, 1, true)), lib.carbon);
  skirt.position.y = -0.8;
  skirt.receiveShadow = true;
  group.add(skirt);
  const belly = new THREE.Mesh(add(new THREE.CylinderGeometry(3.5, DECK_RADIUS - 1.5, 2.6, 48, 1, true)), lib.titaniumDark);
  belly.position.y = -2.9;
  group.add(belly);
  const keel = new THREE.Mesh(add(new THREE.ConeGeometry(3.5, 4, 24)), lib.carbon);
  keel.rotation.x = Math.PI;
  keel.position.y = -6.2;
  group.add(keel);

  // Outer orbital ring with spokes for parallax and scale.
  const outerRing = new THREE.Mesh(add(new THREE.TorusGeometry(21, 0.42, 12, 200)), lib.titanium);
  outerRing.rotation.x = Math.PI / 2;
  outerRing.position.y = -1.2;
  outerRing.castShadow = false;
  outerRing.receiveShadow = true;
  group.add(outerRing);
  const outerStrip = new THREE.Mesh(add(new THREE.TorusGeometry(21, 0.06, 4, 200)), rimMat);
  outerStrip.rotation.x = Math.PI / 2;
  outerStrip.position.y = -0.76;
  group.add(outerStrip);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const spoke = new THREE.Mesh(add(new THREE.BoxGeometry(7.4, 0.22, 0.5)), lib.titaniumDark);
    spoke.position.set(Math.cos(a) * 17.2, -1.15, Math.sin(a) * 17.2);
    spoke.rotation.y = -a;
    spoke.receiveShadow = true;
    group.add(spoke);
    const beacon = new THREE.Mesh(add(new THREE.SphereGeometry(0.16, 8, 6)), i % 2 ? lib.emissiveAmber : lib.emissiveThreat);
    beacon.position.set(Math.cos(a) * 21, -0.6, Math.sin(a) * 21);
    group.add(beacon);
  }

  // Buildable-cell grid (subtle snap guide).
  const pts: number[] = [];
  const h = CELL * 0.42;
  for (const c of buildableCells()) {
    const x = c.cx * CELL, z = c.cz * CELL, y = 0.025;
    const k = h * 0.35;
    // Corner brackets only: reads as a grid without carpeting the deck in lines.
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const cx = x + sx * h, cz = z + sz * h;
      pts.push(cx, y, cz, cx - sx * k, y, cz);
      pts.push(cx, y, cz, cx, y, cz - sz * k);
    }
  }
  const gridGeo = add(new THREE.BufferGeometry());
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const gridMat = new THREE.LineBasicMaterial({ color: new THREE.Color(0.25, 0.7, 0.9), transparent: true, opacity: 0.13, depthWrite: false });
  const gridLines = new THREE.LineSegments(gridGeo, gridMat);
  group.add(gridLines);
  return { group, gridLines, gridMat, outerRing, rimMat, ownedGeometries: geos, ownedMaterials: [rimMat, gridMat] };
}
