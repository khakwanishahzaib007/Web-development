/**
 * Three.js presentation layer. Reads the headless engine state each frame (with interpolation
 * alpha), turns events into effects, and owns every GPU resource so it can dispose them cleanly.
 */
import * as THREE from 'three';
import { BASE_BEAM_POWER, BEAM_Y, CELL, CORE_RADIUS, RELAY_HEAD_Y, SPAWN_RADIUS, TOWER_HEAD_Y } from './config';
import { pulseRadius, towerCapacity, towerRange } from './combat';
import type { GameEngine } from './engine';
import { DIR_STEPS, dirAngle } from './grid';
import { QUALITY, effectiveDpr, type QualitySettings, type QualityTier } from './quality';
import { createCoreVisual, createDeckVisual, createEnemyGeometry, createRelayVisual, createSharedGeometry, createTowerVisual, type CoreVisual, type DeckVisual, type RelayVisual, type SharedGeometry, type TowerVisual } from './render/geometry';
import { CameraRig, type CameraPreset } from './render/cameraRig';
import { createEnvironment } from './render/environment';
import { createMaterialLibrary, type MaterialLibrary } from './render/materials';
import { DebrisSystem, FlashSystem, SparkSystem } from './render/particles';
import { PostStack } from './render/post';
import type { RouteResult } from './routing';
import { createBeamGeometry, createBeamMaterial } from './shaders/beam';
import { createGroundMarkerMaterial, createTetherMaterial } from './shaders/groundMarker';
import { createHologramMaterial } from './shaders/hologram';
import { SUN_DIR, createNebulaMaterial } from './shaders/nebula';
import { createPlasmaMaterial } from './shaders/plasma';
import { ageShieldImpacts, createShieldMaterial, pushShieldImpact } from './shaders/shield';
import { createReticleMaterial, createShockwaveMaterial, createTelegraphMaterial } from './shaders/telegraph';
import type { Cell, Dir, EnemyKind, GameEvent, RelayKind, WaveSpec } from './types';
import { lanePoint } from './waves';

export type UiMode = 'place' | 'rotate' | 'recycle' | 'tower' | 'blocked' | 'none';

export interface UiState {
  hoverCell: Cell | null;
  mode: UiMode;
  ghostKind: RelayKind;
  ghostDir: Dir;
  ghostValid: boolean;
  preview: RouteResult | null;
  hoverTowerId: number;
  dragging: boolean;
}

const ENEMY_KINDS: EnemyKind[] = ['drifter', 'shielder', 'splitter', 'shard', 'warden'];
const ENEMY_CAP: Record<EnemyKind, number> = { drifter: 320, shielder: 96, splitter: 96, shard: 320, warden: 6 };
export const ENEMY_COLOR: Record<EnemyKind, THREE.Color> = {
  drifter: new THREE.Color(1.0, 0.3, 0.45),
  shielder: new THREE.Color(0.65, 0.5, 1.0),
  splitter: new THREE.Color(1.0, 0.55, 0.18),
  shard: new THREE.Color(1.0, 0.42, 0.3),
  warden: new THREE.Color(1.0, 0.18, 0.62),
};
const C_CYAN = new THREE.Color(0.36, 0.95, 1.0);
const C_AMBER = new THREE.Color(1.0, 0.71, 0.28);
const C_VIOLET = new THREE.Color(0.65, 0.55, 1.0);
const C_THREAT = new THREE.Color(1.0, 0.3, 0.45);
const C_GOOD = new THREE.Color(0.49, 1.0, 0.69);
const C_WHITE = new THREE.Color(1, 1, 1);
const RELAY_COLOR: Record<RelayKind, THREE.Color> = { deflector: C_CYAN, splitter: C_AMBER, arc: C_VIOLET };

const BEAM_CAP = 720;
const PROJECTILE_CAP = 320;
const MARKER_CAP = 720;
const SHIELD_CAP = 128;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const _c = new THREE.Color();
const _zAxis = new THREE.Vector3(0, 0, 1);

interface RelayEntry {
  vis: RelayVisual;
  born: number;
  dying: number;
  yaw: number;
  yawVel: number;
  zap: number;
  kind: RelayKind;
}

interface ArcFx {
  points: number[];
  life: number;
  max: number;
  chain: boolean;
  seed: number;
  power: number;
}

interface Shockwave {
  ring: THREE.Mesh;
  shell: THREE.Mesh;
  ringMat: THREE.ShaderMaterial;
  shellMat: THREE.ShaderMaterial;
  t: number;
  active: boolean;
}

function shortestAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: CameraRig;
  readonly q: QualitySettings;
  onContextLost: (() => void) | null = null;
  onContextRestored: (() => void) | null = null;
  contextLost = false;

  private post: PostStack | null = null;
  private lib: MaterialLibrary;
  private shared: SharedGeometry;
  private env: { texture: THREE.Texture; dispose: () => void };
  private sky: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private keyLight: THREE.DirectionalLight;
  private pointLights: THREE.PointLight[] = [];
  private core: CoreVisual;
  private plasmaMat: THREE.ShaderMaterial;
  private coreShieldMat: THREE.ShaderMaterial;
  private deck: DeckVisual;
  private relays = new Map<number, RelayEntry>();
  private towers: TowerVisual[] = [];
  private towerOnline: number[] = [];
  private towerOffline: THREE.Mesh[] = [];
  private rangeRing: THREE.Mesh;
  private rangeMat: THREE.MeshBasicMaterial;

  private enemyMeshes = {} as Record<EnemyKind, THREE.InstancedMesh>;
  private enemyGlow = {} as Record<EnemyKind, THREE.InstancedBufferAttribute>;
  private shieldMesh: THREE.InstancedMesh;
  private shieldAttr: THREE.InstancedBufferAttribute;
  private shieldInstMat: THREE.ShaderMaterial;
  private markers: THREE.InstancedMesh;
  private markerAttr: THREE.InstancedBufferAttribute;
  private markerMat: THREE.ShaderMaterial;
  private tethers: THREE.InstancedMesh;
  private tetherMat: THREE.ShaderMaterial;
  private projectiles: THREE.InstancedMesh;
  private beams: THREE.InstancedMesh;
  private beamAttr: THREE.InstancedBufferAttribute;
  private beamMat: THREE.ShaderMaterial;
  private beamCount = 0;
  private arcs: ArcFx[] = [];

  private sparks: SparkSystem;
  private debris: DebrisSystem;
  private flashes: FlashSystem;
  private shockwaves: Shockwave[] = [];

  private reticle: THREE.Mesh;
  private reticleMat: THREE.ShaderMaterial;
  private reticlePos = new THREE.Vector2(6, 6);

  private ghost = new THREE.Group();
  private ghostBodies = {} as Record<RelayKind, THREE.Group>;
  private ghostHeads = {} as Record<RelayKind, THREE.Group>;
  private ghostMat: THREE.ShaderMaterial;
  private ghostArrow: THREE.Mesh;
  private bracket: THREE.LineSegments;
  private bracketMat: THREE.LineBasicMaterial;
  private ghostYaw = 0;
  private ghostPop = 0;
  private lastHoverKey = '';

  private telegraphGroup = new THREE.Group();
  private telegraphMat: THREE.ShaderMaterial;
  private portalMat: THREE.ShaderMaterial;
  private telegraphGeos: THREE.BufferGeometry[] = [];
  private portals: THREE.Mesh[] = [];
  private portalGeo: THREE.BufferGeometry;
  private columnGeo: THREE.BufferGeometry;
  private lastWave: WaveSpec | null = null;
  private telegraphIntensity = 0;

  private time = 0;
  private damagePulse = 0;
  private ownedGeometries: THREE.BufferGeometry[] = [];
  private ownedMaterials: THREE.Material[] = [];
  private raycaster = new THREE.Raycaster();
  private deckPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private width = 1;
  private height = 1;

  constructor(readonly canvas: HTMLCanvasElement, tier: QualityTier) {
    this.q = QUALITY[tier];
    const q = this.q;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: q.canvasAntialias,
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(0x05070f, 1);
    canvas.addEventListener('webglcontextlost', this.handleLost, false);
    canvas.addEventListener('webglcontextrestored', this.handleRestored, false);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 600);
    this.rig = new CameraRig(this.camera);
    this.scene.fog = new THREE.FogExp2(0x0b1022, 0.0085);

    // Environment + sky
    this.env = createEnvironment(this.renderer);
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = 0.65;
    this.skyMat = createNebulaMaterial(1);
    const skyGeo = new THREE.SphereGeometry(400, 64, 32);
    this.sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
    this.ownedGeometries.push(skyGeo);
    this.ownedMaterials.push(this.skyMat);

    // Lighting rig
    this.keyLight = new THREE.DirectionalLight(new THREE.Color(1.0, 0.94, 0.86), 2.7);
    this.keyLight.position.copy(SUN_DIR).multiplyScalar(45);
    this.keyLight.castShadow = true;
    const sc = this.keyLight.shadow.camera;
    sc.left = -19; sc.right = 19; sc.top = 19; sc.bottom = -19; sc.near = 15; sc.far = 80;
    this.keyLight.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    this.keyLight.shadow.radius = q.shadowRadius;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.035;
    this.scene.add(this.keyLight, this.keyLight.target);
    const rim = new THREE.DirectionalLight(new THREE.Color(0.45, 0.62, 1.0), 1.5);
    rim.position.set(-24, 12, -30);
    this.scene.add(rim);
    this.scene.add(new THREE.HemisphereLight(new THREE.Color(0.32, 0.4, 0.72), new THREE.Color(0.1, 0.08, 0.07), 0.55));
    for (let i = 0; i < q.pointLights; i++) {
      const pl = new THREE.PointLight(0x5cf2ff, 0, 9, 2);
      pl.castShadow = false;
      this.scene.add(pl);
      this.pointLights.push(pl);
    }

    // Materials + static set
    this.lib = createMaterialLibrary(q.textureSize, Math.min(q.anisotropy, this.renderer.capabilities.getMaxAnisotropy()));
    this.shared = createSharedGeometry();
    this.deck = createDeckVisual(this.lib);
    this.scene.add(this.deck.group);
    this.plasmaMat = createPlasmaMaterial();
    this.coreShieldMat = createShieldMaterial({ color: 0x6fdcff, opacity: 0.85 });
    this.core = createCoreVisual(this.lib, this.plasmaMat, this.coreShieldMat);
    this.scene.add(this.core.group);
    this.ownedMaterials.push(this.plasmaMat, this.coreShieldMat);

    // Towers
    const offlineMat = createHologramMaterial(0xffb547);
    offlineMat.uniforms.uOpacity.value = 0.35;
    this.ownedMaterials.push(offlineMat);
    for (let i = 0; i < 6; i++) {
      const tv = createTowerVisual(this.lib, this.shared);
      this.scene.add(tv.group);
      this.towers.push(tv);
      this.towerOnline.push(0);
      const ghost = new THREE.Mesh(this.shared.towerColumn, offlineMat);
      ghost.position.y = 1.0;
      tv.group.add(ghost);
      this.towerOffline.push(ghost);
    }
    const rangeGeo = new THREE.RingGeometry(0.985, 1, 128);
    rangeGeo.rotateX(-Math.PI / 2);
    this.rangeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.71, 0.28).multiplyScalar(1.2), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    this.rangeRing = new THREE.Mesh(rangeGeo, this.rangeMat);
    this.rangeRing.visible = false;
    this.scene.add(this.rangeRing);
    this.ownedGeometries.push(rangeGeo);
    this.ownedMaterials.push(this.rangeMat);

    // Enemies (instanced per archetype)
    for (const kind of ENEMY_KINDS) {
      const geo = createEnemyGeometry(kind);
      const mesh = new THREE.InstancedMesh(geo, this.lib.enemyHull, ENEMY_CAP[kind]);
      const glow = new THREE.InstancedBufferAttribute(new Float32Array(ENEMY_CAP[kind] * 3), 3);
      glow.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aGlow', glow);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = q.enemyShadows;
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.scene.add(mesh);
      this.enemyMeshes[kind] = mesh;
      this.enemyGlow[kind] = glow;
      this.ownedGeometries.push(geo);
    }
    const shieldGeo = new THREE.IcosahedronGeometry(1, 3);
    this.shieldInstMat = createShieldMaterial({ color: 0xa58bff, instanced: true, opacity: 0.9, scanSpeed: 5 });
    this.shieldMesh = new THREE.InstancedMesh(shieldGeo, this.shieldInstMat, SHIELD_CAP);
    this.shieldAttr = new THREE.InstancedBufferAttribute(new Float32Array(SHIELD_CAP * 2), 2);
    this.shieldAttr.setUsage(THREE.DynamicDrawUsage);
    shieldGeo.setAttribute('aShield', this.shieldAttr);
    this.shieldMesh.frustumCulled = false;
    this.shieldMesh.count = 0;
    this.shieldMesh.renderOrder = 4;
    this.scene.add(this.shieldMesh);
    this.ownedGeometries.push(shieldGeo);
    this.ownedMaterials.push(this.shieldInstMat);

    // Depth cues: deck projection markers + vertical tethers
    const markerGeo = new THREE.PlaneGeometry(1, 1);
    markerGeo.rotateX(-Math.PI / 2);
    this.markerMat = createGroundMarkerMaterial();
    this.markers = new THREE.InstancedMesh(markerGeo, this.markerMat, MARKER_CAP);
    this.markerAttr = new THREE.InstancedBufferAttribute(new Float32Array(MARKER_CAP * 2), 2);
    this.markerAttr.setUsage(THREE.DynamicDrawUsage);
    markerGeo.setAttribute('aMarker', this.markerAttr);
    this.markers.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MARKER_CAP * 3), 3);
    this.markers.frustumCulled = false;
    this.markers.count = 0;
    this.markers.renderOrder = 1;
    this.scene.add(this.markers);
    const tetherGeo = new THREE.BoxGeometry(1, 1, 1);
    tetherGeo.translate(0, 0.5, 0);
    const tuv = tetherGeo.attributes.uv as THREE.BufferAttribute;
    const tpos = tetherGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < tuv.count; i++) tuv.setY(i, tpos.getY(i));
    this.tetherMat = createTetherMaterial();
    this.tethers = new THREE.InstancedMesh(tetherGeo, this.tetherMat, MARKER_CAP);
    this.tethers.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MARKER_CAP * 3), 3);
    this.tethers.frustumCulled = false;
    this.tethers.count = 0;
    this.scene.add(this.tethers);
    this.ownedGeometries.push(markerGeo, tetherGeo);
    this.ownedMaterials.push(this.markerMat, this.tetherMat);

    // Projectiles
    const boltGeo = new THREE.CapsuleGeometry(0.09, 0.7, 3, 6);
    boltGeo.rotateX(Math.PI / 2);
    const boltMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.projectiles = new THREE.InstancedMesh(boltGeo, boltMat, PROJECTILE_CAP);
    this.projectiles.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(PROJECTILE_CAP * 3), 3);
    this.projectiles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.projectiles.frustumCulled = false;
    this.projectiles.count = 0;
    this.scene.add(this.projectiles);
    this.ownedGeometries.push(boltGeo);
    this.ownedMaterials.push(boltMat);

    // Beams + arcs
    const beamGeo = createBeamGeometry(10);
    this.beamMat = createBeamMaterial();
    this.beams = new THREE.InstancedMesh(beamGeo, this.beamMat, BEAM_CAP);
    this.beamAttr = new THREE.InstancedBufferAttribute(new Float32Array(BEAM_CAP * 4), 4);
    this.beamAttr.setUsage(THREE.DynamicDrawUsage);
    beamGeo.setAttribute('aBeam', this.beamAttr);
    this.beams.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(BEAM_CAP * 3), 3);
    this.beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beams.frustumCulled = false;
    this.beams.count = 0;
    this.beams.renderOrder = 3;
    this.scene.add(this.beams);
    this.ownedGeometries.push(beamGeo);
    this.ownedMaterials.push(this.beamMat);

    // Particles
    const ps = q.particleScale;
    this.sparks = new SparkSystem(Math.round(2400 * ps) + 200);
    this.debris = new DebrisSystem(Math.round(320 * ps) + 40, this.lib.titaniumDark);
    this.debris.mesh.castShadow = q.debrisShadows;
    this.flashes = new FlashSystem(160);
    this.scene.add(this.sparks.mesh, this.debris.mesh, this.flashes.mesh);

    // Shockwaves
    const swGeo = new THREE.PlaneGeometry(2, 2);
    swGeo.rotateX(-Math.PI / 2);
    const shellGeo = new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    this.ownedGeometries.push(swGeo, shellGeo);
    for (let i = 0; i < 4; i++) {
      const ringMat = createShockwaveMaterial();
      const shellMat = createShieldMaterial({ color: 0x8ff6ff, opacity: 0 });
      const ring = new THREE.Mesh(swGeo, ringMat);
      const shell = new THREE.Mesh(shellGeo, shellMat);
      ring.visible = shell.visible = false;
      ring.position.y = 0.07;
      this.scene.add(ring, shell);
      this.shockwaves.push({ ring, shell, ringMat, shellMat, t: 0, active: false });
      this.ownedMaterials.push(ringMat, shellMat);
    }

    // Reticle
    const retGeo = new THREE.PlaneGeometry(2, 2);
    retGeo.rotateX(-Math.PI / 2);
    this.reticleMat = createReticleMaterial();
    this.reticle = new THREE.Mesh(retGeo, this.reticleMat);
    this.reticle.position.y = 0.06;
    this.reticle.renderOrder = 2;
    this.scene.add(this.reticle);
    this.ownedGeometries.push(retGeo);
    this.ownedMaterials.push(this.reticleMat);

    // Placement ghost
    this.ghostMat = createHologramMaterial(0x5cf2ff);
    this.ownedMaterials.push(this.ghostMat);
    for (const kind of ['deflector', 'splitter', 'arc'] as RelayKind[]) {
      const body = new THREE.Group();
      const base = new THREE.Mesh(this.shared.relayBase, this.ghostMat);
      const mast = new THREE.Mesh(this.shared.relayMast, this.ghostMat);
      mast.position.y = 0.75;
      const head = new THREE.Group();
      head.position.y = 1.15;
      const emitter = new THREE.Mesh(kind === 'deflector' ? this.shared.deflectorPrism : kind === 'splitter' ? this.shared.splitterPrism : this.shared.arcCoil, this.ghostMat);
      const fin = new THREE.Mesh(this.shared.relayFin, this.ghostMat);
      fin.position.x = 0.5;
      head.add(emitter, fin);
      body.add(base, mast, head);
      this.ghost.add(body);
      this.ghostBodies[kind] = body;
      this.ghostHeads[kind] = head;
    }
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0.55, -0.18); arrowShape.lineTo(1.25, 0); arrowShape.lineTo(0.55, 0.18); arrowShape.lineTo(0.7, 0);
    const arrowGeo = new THREE.ShapeGeometry(arrowShape);
    arrowGeo.rotateX(-Math.PI / 2);
    this.ghostArrow = new THREE.Mesh(arrowGeo, this.ghostMat);
    this.ghostArrow.position.y = 0.05;
    this.ghost.add(this.ghostArrow);
    const bracketPts: number[] = [];
    const h = CELL * 0.48, k = 0.35;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      bracketPts.push(sx * h, 0.04, sz * h, sx * (h - k), 0.04, sz * h, sx * h, 0.04, sz * h, sx * h, 0.04, sz * (h - k));
    }
    const bracketGeo = new THREE.BufferGeometry();
    bracketGeo.setAttribute('position', new THREE.Float32BufferAttribute(bracketPts, 3));
    this.bracketMat = new THREE.LineBasicMaterial({ color: new THREE.Color(0.36, 0.95, 1.0).multiplyScalar(2), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.bracket = new THREE.LineSegments(bracketGeo, this.bracketMat);
    this.ghost.add(this.bracket);
    this.ghost.visible = false;
    this.ghost.renderOrder = 6;
    this.scene.add(this.ghost);
    this.ownedGeometries.push(arrowGeo, bracketGeo);
    this.ownedMaterials.push(this.bracketMat);

    // Spawn-lane telegraphs
    this.telegraphMat = createTelegraphMaterial(0xff4d73);
    this.portalMat = createHologramMaterial(0xff4d73);
    this.portalGeo = new THREE.TorusGeometry(1.1, 0.06, 6, 40);
    this.columnGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 6, 1, true);
    this.columnGeo.translate(0, 0.5, 0);
    this.ownedGeometries.push(this.portalGeo, this.columnGeo);
    this.ownedMaterials.push(this.telegraphMat, this.portalMat);
    this.scene.add(this.telegraphGroup);
  }

  // ───────────────────────────── platform plumbing ─────────────────────────────

  private handleLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.onContextLost?.();
  };

  private handleRestored = () => {
    this.contextLost = false;
    this.onContextRestored?.();
  };

  resize(width: number, height: number, deviceDpr: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const dpr = effectiveDpr(deviceDpr, this.q.tier);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.post?.setSize(this.width, this.height, dpr);
  }

  get pixelRatio(): number {
    return this.renderer.getPixelRatio();
  }

  /** Intersect a screen point with the deck plane (y = 0). */
  pickDeck(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.deckPlane, hit)) return null;
    if (hit.distanceTo(this.camera.position) > 300) return null;
    return { x: hit.x, z: hit.z };
  }

  cycleCamera(): CameraPreset {
    return this.rig.cycle();
  }

  // ───────────────────────────── frame ─────────────────────────────

  render(engine: GameEngine, alpha: number, events: GameEvent[], dt: number, ui: UiState) {
    if (this.contextLost) return;
    if (!this.post) {
      this.post = new PostStack(this.renderer, this.scene, this.camera, this.q);
      this.post.setSize(this.width, this.height, this.renderer.getPixelRatio());
    }
    this.time += dt;
    const t = this.time;
    for (const ev of events) this.handleEvent(ev, engine);

    // Shader clocks
    this.skyMat.uniforms.uTime.value = t;
    this.beamMat.uniforms.uTime.value = t;
    this.markerMat.uniforms.uTime.value = t;
    this.tetherMat.uniforms.uTime.value = t;
    this.telegraphMat.uniforms.uTime.value = t;
    this.portalMat.uniforms.uTime.value = t;
    this.ghostMat.uniforms.uTime.value = t;
    this.reticleMat.uniforms.uTime.value = t;
    this.shieldInstMat.uniforms.uTime.value = t;
    this.coreShieldMat.uniforms.uTime.value = t;
    this.plasmaMat.uniforms.uTime.value = t;

    this.updateCore(engine, dt);
    this.updateRelays(engine, dt);
    this.updateTowers(engine, dt, ui);
    this.updateEnemies(engine, alpha);
    this.updateProjectiles(engine, alpha);
    this.updateBeams(engine, ui, dt);
    this.updateReticle(engine, dt);
    this.updateGhost(engine, ui, dt);
    this.updateTelegraphs(engine, dt);
    this.updateShockwaves(dt);
    this.updatePointLights(engine);
    this.sparks.update(dt);
    this.debris.update(dt);
    this.flashes.update(dt);

    // Camera: focus drifts toward the overdrive reticle so WASD reads as panning.
    const fx = engine.reticle.x * 0.3, fz = engine.reticle.z * 0.3;
    this.rig.update(dt, engine.phase === 'TITLE' ? 0 : fx, engine.phase === 'TITLE' ? 0 : fz);
    if (engine.phase === 'TITLE') this.rig.orbit(dt * 0.06, 0);
    this.sky.position.copy(this.camera.position);

    this.damagePulse = Math.max(0, this.damagePulse - dt * 1.8);
    this.post.render(this.scene, this.camera, dt, t, this.damagePulse);
  }

  private handleEvent(ev: GameEvent, engine: GameEngine) {
    const ps = this.q.particleScale;
    const n = (k: number) => Math.max(1, Math.round(k * ps));
    switch (ev.type) {
      case 'kill': {
        const col = ENEMY_COLOR[ev.kind];
        const big = ev.kind === 'warden';
        this.sparks.emit(ev.x, ev.y, ev.z, n(big ? 160 : ev.big ? 60 : 28), col, big ? 14 : 8, { intensity: 4, size: big ? 0.12 : 0.07 });
        this.sparks.emit(ev.x, ev.y, ev.z, n(big ? 40 : 10), C_WHITE, 5, { intensity: 5, life: 0.3 });
        this.debris.emit(ev.x, ev.y, ev.z, big ? 24 : ev.big ? 10 : 5, big ? 7 : 4, big ? 2.2 : 1);
        this.flashes.emit(ev.x, ev.y, ev.z, big ? 3.5 : ev.big ? 1.3 : 0.8, col, 4, big ? 0.4 : 0.2);
        this.rig.addTrauma(big ? 0.8 : ev.big ? 0.14 : 0.05);
        break;
      }
      case 'spawn':
        this.flashes.emit(ev.x, ev.y, ev.z, ev.kind === 'warden' ? 3 : 0.9, C_THREAT, 3, 0.3);
        this.sparks.emit(ev.x, ev.y, ev.z, n(8), C_THREAT, 4, { up: 0, life: 0.4 });
        break;
      case 'enemyHit':
        this.sparks.emit(ev.x, ev.y, ev.z, n(ev.source === 'pulse' ? 10 : 5), ev.source === 'arc' || ev.source === 'chain' ? C_VIOLET : C_AMBER, 5, { life: 0.35 });
        this.flashes.emit(ev.x, ev.y, ev.z, 0.35, C_AMBER, 3, 0.1);
        break;
      case 'shieldHit':
        this.sparks.emit(ev.x, ev.y, ev.z, n(7), C_VIOLET, 6, { life: 0.3 });
        break;
      case 'shieldBreak':
        this.sparks.emit(ev.x, ev.y, ev.z, n(40), C_VIOLET, 9, { intensity: 4 });
        this.flashes.emit(ev.x, ev.y, ev.z, 1.6, C_VIOLET, 4, 0.25);
        this.rig.addTrauma(0.1);
        break;
      case 'coreHit': {
        _d.set(ev.x, ev.y - 0.2, ev.z).normalize();
        pushShieldImpact(this.coreShieldMat, _d);
        const px = _d.x * CORE_RADIUS, py = Math.max(0.5, _d.y * CORE_RADIUS + 0.2), pz = _d.z * CORE_RADIUS;
        this.sparks.emit(px, py, pz, n(50), C_THREAT, 10, { intensity: 4, dir: _d, spread: 0.9 });
        this.flashes.emit(px, py, pz, 1.8, C_THREAT, 4, 0.25);
        this.debris.emit(px, py, pz, 4, 4);
        this.rig.addTrauma(ev.damage >= 20 ? 0.9 : 0.42);
        this.damagePulse = Math.min(1, this.damagePulse + 0.6);
        break;
      }
      case 'towerFire': {
        const tw = engine.towers[ev.towerId];
        _d.set(Math.cos(tw.aimYaw), Math.sin(tw.aimPitch), Math.sin(tw.aimYaw));
        this.flashes.emit(ev.x, ev.y, ev.z, 0.45, C_AMBER, 4, 0.08);
        this.sparks.emit(ev.x, ev.y, ev.z, n(4), C_AMBER, 6, { dir: _d, spread: 0.3, life: 0.2, up: 0 });
        break;
      }
      case 'arc': {
        this.arcs.push({ points: ev.points, life: ev.chain ? 0.14 : 0.2, max: ev.chain ? 0.14 : 0.2, chain: ev.chain, seed: Math.random() * 100, power: ev.power });
        const [, , , x, y, z] = ev.points;
        this.sparks.emit(x, y, z, n(6), C_VIOLET, 5, { life: 0.3, intensity: 4 });
        const relay = engine.relays.find((r) => Math.abs(r.cx * CELL - ev.points[0]) < 0.01 && Math.abs(r.cz * CELL - ev.points[2]) < 0.01);
        if (relay) {
          const entry = this.relays.get(relay.id);
          if (entry) entry.zap = 1;
        }
        break;
      }
      case 'pulse': {
        const sw = this.shockwaves.find((s) => !s.active) ?? this.shockwaves[0];
        sw.active = true;
        sw.t = 0;
        sw.ring.position.set(ev.x, 0.07, ev.z);
        sw.ring.scale.setScalar(ev.radius);
        sw.shell.position.set(ev.x, 0, ev.z);
        sw.ring.visible = sw.shell.visible = true;
        sw.shell.userData.radius = ev.radius;
        for (let i = 0; i < n(90); i++) {
          const a = Math.random() * Math.PI * 2;
          _d.set(Math.cos(a), 0.15, Math.sin(a));
          this.sparks.emit(ev.x + _d.x * 0.5, 0.2, ev.z + _d.z * 0.5, 1, C_CYAN, ev.radius * 3.2, { dir: _d, spread: 0.08, up: 1, life: 0.5, intensity: 4 });
        }
        this.flashes.emit(ev.x, 0.6, ev.z, 2.4, C_CYAN, 4, 0.22);
        this.rig.addTrauma(0.38);
        break;
      }
      case 'place': {
        const x = ev.cx * CELL, z = ev.cz * CELL;
        this.sparks.emit(x, 0.3, z, n(24), RELAY_COLOR[ev.kind], 5, { up: 3, life: 0.5 });
        this.flashes.emit(x, 0.8, z, 0.9, RELAY_COLOR[ev.kind], 3, 0.18);
        this.rig.addTrauma(0.06);
        break;
      }
      case 'rotate':
        this.sparks.emit(ev.cx * CELL, RELAY_HEAD_Y, ev.cz * CELL, n(8), C_CYAN, 3, { life: 0.3 });
        break;
      case 'recycle': {
        const x = ev.cx * CELL, z = ev.cz * CELL;
        this.debris.emit(x, 0.8, z, 6, 3);
        this.sparks.emit(x, 0.6, z, n(20), C_AMBER, 5, { life: 0.4 });
        break;
      }
      case 'split':
        this.flashes.emit(ev.x, ev.y, ev.z, 1.2, ENEMY_COLOR.splitter, 4, 0.2);
        break;
      case 'towerOnline':
      case 'towerUpgrade': {
        const tw = engine.towers[ev.towerId];
        const col = ev.type === 'towerOnline' ? C_AMBER : C_GOOD;
        for (let i = 0; i < n(50); i++) {
          const a = (i / 50) * Math.PI * 2;
          _d.set(Math.cos(a), 1.2, Math.sin(a));
          this.sparks.emit(tw.x + _d.x * 1.2, 0.4, tw.z + _d.z * 1.2, 1, col, 5, { dir: _d, spread: 0.1, up: 2, life: 0.8, intensity: 4 });
        }
        this.flashes.emit(tw.x, TOWER_HEAD_Y, tw.z, 1.4, col, 3, 0.3);
        if (ev.type === 'towerOnline') this.towerOnline[ev.towerId] = 0.0001;
        break;
      }
      case 'waveStart':
        this.rig.addTrauma(0.12);
        break;
      case 'victory':
        this.rig.addTrauma(0.3);
        break;
      default:
        break;
    }
  }

  private updateCore(engine: GameEngine, dt: number) {
    const totalPower = engine.route.segments.length ? (engine.mods.diagonalEmitters ? 8 : 4) * BASE_BEAM_POWER * engine.mods.beamPowerMult : 0;
    this.plasmaMat.uniforms.uCharge.value = THREE.MathUtils.clamp(totalPower / (8 * BASE_BEAM_POWER), 0.35, 1.2);
    this.plasmaMat.uniforms.uHitFlash.value = engine.coreFlash;
    this.plasmaMat.uniforms.uDamage.value = 1 - engine.coreHp / engine.coreMax;
    this.coreShieldMat.uniforms.uHitFlash.value = engine.coreFlash * 0.8;
    this.coreShieldMat.uniforms.uOpacity.value = 0.35 + 0.55 * (engine.coreHp / engine.coreMax);
    ageShieldImpacts(this.coreShieldMat, dt);
    const [r0, r1, r2] = this.core.rings;
    r0.rotation.z += dt * 0.4;
    r1.rotation.z -= dt * 0.65;
    r1.rotation.y += dt * 0.12;
    r2.rotation.z += dt * 0.9;
    this.core.plasma.scale.setScalar(1 + Math.sin(this.time * 3.1) * 0.025 + engine.coreFlash * 0.12);
    this.core.nozzles.forEach((nz, d) => {
      if (d % 2 === 1) (nz.userData.housing as THREE.Object3D).visible = engine.mods.diagonalEmitters;
    });
    this.core.nozzleMat.emissiveIntensity = 2.5 + Math.sin(this.time * 6) * 0.6;
  }

  private updateRelays(engine: GameEngine, dt: number) {
    const live = new Set<number>();
    for (const r of engine.relays) {
      live.add(r.id);
      let entry = this.relays.get(r.id);
      if (!entry || entry.kind !== r.kind) {
        if (entry) this.destroyRelay(r.id);
        const vis = createRelayVisual(r.kind, this.lib, this.shared);
        vis.group.position.set(r.cx * CELL, 0, r.cz * CELL);
        this.scene.add(vis.group);
        const yaw = -dirAngle(r.dir);
        entry = { vis, born: this.time, dying: -1, yaw, yawVel: 0, zap: 0, kind: r.kind };
        vis.head.rotation.y = yaw;
        this.relays.set(r.id, entry);
      }
      entry.dying = -1;
      // Spring head yaw toward facing (shortest arc).
      const target = entry.yaw + shortestAngle(-dirAngle(r.dir) - entry.yaw);
      entry.yawVel += ((target - entry.yaw) * 160 - entry.yawVel * 18) * dt;
      entry.yaw += entry.yawVel * dt;
      entry.vis.head.rotation.y = entry.yaw;
      // Placement pop (overshoot spring curve).
      const age = this.time - entry.born;
      const pop = age < 0.45 ? 1 - Math.exp(-age * 9) * Math.cos(age * 16) : 1;
      entry.vis.group.scale.setScalar(Math.max(0.01, pop));
      entry.zap = Math.max(0, entry.zap - dt * 5);
      const p01 = THREE.MathUtils.clamp(r.power / BASE_BEAM_POWER, 0, 1.5);
      const k = r.power > 0 ? 1.2 + p01 * 3.2 + entry.zap * 4 : 0.35 + Math.sin(this.time * 2 + r.id) * 0.1;
      entry.vis.emitterMat.emissiveIntensity = k;
      entry.vis.emitter.rotation.y += dt * (r.power > 0 ? 2.4 : 0.4);
      entry.vis.ring.scale.setScalar(1 + (r.power > 0 ? Math.sin(this.time * 5 + r.id) * 0.04 : 0));
    }
    for (const [id, entry] of this.relays) {
      if (live.has(id)) continue;
      if (entry.dying < 0) entry.dying = this.time;
      const k = 1 - (this.time - entry.dying) / 0.22;
      if (k <= 0) this.destroyRelay(id);
      else entry.vis.group.scale.setScalar(k);
    }
  }

  private destroyRelay(id: number) {
    const entry = this.relays.get(id);
    if (!entry) return;
    this.scene.remove(entry.vis.group);
    entry.vis.ownedMaterials.forEach((m) => m.dispose());
    entry.vis.ownedGeometries.forEach((g) => g.dispose());
    this.relays.delete(id);
  }

  private updateTowers(engine: GameEngine, dt: number, ui: UiState) {
    let hovered = false;
    engine.towers.forEach((t, i) => {
      const v = this.towers[i];
      v.group.position.set(t.x, 0, t.z);
      if (t.active && this.towerOnline[i] < 1) this.towerOnline[i] = Math.min(1, this.towerOnline[i] + dt * 1.4);
      if (t.active && this.towerOnline[i] === 0) this.towerOnline[i] = 1;
      const on = t.active ? this.towerOnline[i] : 0;
      const rise = on < 1 ? 1 - Math.pow(1 - on, 3) : 1;
      v.yaw.visible = t.active;
      v.yaw.position.y = 0.6 + 1.7 * rise;
      v.yaw.scale.setScalar(Math.max(0.01, rise));
      this.towerOffline[i].visible = !t.active;
      this.towerOffline[i].rotation.y += dt * 0.6;
      v.yaw.rotation.y = -t.aimYaw;
      v.pitch.rotation.z = t.aimPitch;
      v.barrel.position.x = -t.recoil * 0.28;
      const cap = towerCapacity(engine.mods, t.level);
      const c01 = t.charge / cap;
      const pulse = t.power > 0 ? 0.6 + 0.4 * Math.sin(this.time * 6 + i) : 0.3;
      v.chargeMat.emissiveIntensity = t.active ? 0.25 + c01 * 3.4 * pulse + t.recoil * 2.5 : 0.05;
      v.chargeMat.emissive.copy(t.power > 0 ? C_AMBER : C_THREAT);
      v.chargeRing.rotation.z += dt * (0.3 + c01 * 3);
      v.pips.forEach((p, k) => (p.visible = k < t.level));
      const isHover = ui.hoverTowerId === i;
      v.chargeRing.scale.setScalar(isHover ? 1.12 : 1);
      if (isHover && t.active) {
        hovered = true;
        const r = towerRange(engine.mods, t.level);
        this.rangeRing.position.set(t.x, 0.05, t.z);
        this.rangeRing.scale.setScalar(r);
      }
    });
    this.rangeRing.visible = hovered;
  }

  private updateEnemies(engine: GameEngine, alpha: number) {
    const counts: Record<EnemyKind, number> = { drifter: 0, shielder: 0, splitter: 0, shard: 0, warden: 0 };
    let shields = 0;
    let markers = 0;
    const markerColors = this.markers.instanceColor!;
    const tetherColors = this.tethers.instanceColor!;
    const beamSizzle = this.q.particleScale;
    for (const e of engine.enemies) {
      const kind = e.kind;
      const i = counts[kind];
      if (i >= ENEMY_CAP[kind]) continue;
      counts[kind]++;
      const x = e.px + (e.x - e.px) * alpha;
      const y = e.py + (e.y - e.py) * alpha;
      const z = e.pz + (e.z - e.pz) * alpha;
      let vx = e.x - e.px, vy = e.y - e.py, vz = e.z - e.pz;
      if (vx * vx + vz * vz < 1e-8) { vx = -e.x; vz = -e.z; vy = 0; }
      const yaw = Math.atan2(vz, vx);
      const horiz = Math.hypot(vx, vz);
      const pitch = Math.atan2(vy, horiz);
      const spin = kind === 'splitter' ? e.age * 2.2 : kind === 'shard' ? e.age * 6 : kind === 'shielder' ? e.age * 0.8 : kind === 'warden' ? e.age * 0.3 : Math.sin(e.age * 3 + e.id) * 0.35;
      _e.set(spin, -yaw, pitch, 'YZX');
      _q.setFromEuler(_e);
      const spawnIn = Math.min(1, e.age / 0.35);
      const sc = (1 - Math.pow(1 - spawnIn, 3)) * (1 + e.hitFlash * 0.18) * (kind === 'warden' ? 1.3 : 1.4);
      _s.set(sc, sc, sc);
      _p.set(x, y, z);
      _m.compose(_p, _q, _s);
      this.enemyMeshes[kind].setMatrixAt(i, _m);
      const base = ENEMY_COLOR[kind];
      const k = 2.2 + Math.sin(e.age * 8 + e.id) * 0.3;
      const flash = e.hitFlash * 7;
      const glow = this.enemyGlow[kind];
      let gr = base.r * k + flash, gg = base.g * k + flash, gb = base.b * k + flash;
      if (e.aura) { gr += 0.4; gg += 0.3; gb += 1.2; }
      if (e.beamContact > 0) { gr += 2; gg += 1.2; gb += 0.3; }
      glow.setXYZ(i, gr, gg, gb);
      if (e.beamContact > 0 && Math.random() < 0.35 * beamSizzle) {
        this.sparks.emit(x, y, z, 1, C_CYAN, 4, { life: 0.25, intensity: 4 });
      }
      if (e.maxShield > 0 && e.shield > 0 && shields < SHIELD_CAP) {
        const r = kind === 'warden' ? 2.3 : 1.05;
        _s.setScalar(r * sc * (1 + e.shieldFlash * 0.08));
        _m.compose(_p, _q.identity(), _s);
        this.shieldMesh.setMatrixAt(shields, _m);
        this.shieldAttr.setXY(shields, e.shieldFlash, e.shield / e.maxShield);
        shields++;
      }
      if (markers < MARKER_CAP && y > 0.35) {
        const alt01 = Math.min(1, y / 10);
        const size = e.radius * 2.4 + y * 0.22;
        _p.set(x, 0.035, z);
        _s.set(size, 1, size);
        _m.compose(_p, _q.identity(), _s);
        this.markers.setMatrixAt(markers, _m);
        this.markerAttr.setXY(markers, alt01, THREE.MathUtils.clamp(1 - (e.r - CORE_RADIUS) / (SPAWN_RADIUS - CORE_RADIUS), 0, 1));
        markerColors.setXYZ(markers, base.r, base.g, base.b);
        _p.set(x, 0, z);
        _s.set(0.035, Math.max(0.01, y - e.radius * 0.6), 0.035);
        _m.compose(_p, _q, _s);
        this.tethers.setMatrixAt(markers, _m);
        tetherColors.setXYZ(markers, base.r * 0.9, base.g * 0.9, base.b * 0.9);
        markers++;
      }
    }
    for (const kind of ENEMY_KINDS) {
      const mesh = this.enemyMeshes[kind];
      mesh.count = counts[kind];
      if (counts[kind]) {
        mesh.instanceMatrix.needsUpdate = true;
        this.enemyGlow[kind].needsUpdate = true;
      }
    }
    this.shieldMesh.count = shields;
    if (shields) {
      this.shieldMesh.instanceMatrix.needsUpdate = true;
      this.shieldAttr.needsUpdate = true;
    }
    this.markers.count = markers;
    this.tethers.count = markers;
    if (markers) {
      this.markers.instanceMatrix.needsUpdate = true;
      this.markerAttr.needsUpdate = true;
      markerColors.needsUpdate = true;
      this.tethers.instanceMatrix.needsUpdate = true;
      tetherColors.needsUpdate = true;
    }
  }

  private updateProjectiles(engine: GameEngine, alpha: number) {
    let n = 0;
    const colors = this.projectiles.instanceColor!;
    const trail = this.q.particleScale * 0.5;
    for (const p of engine.projectiles) {
      if (n >= PROJECTILE_CAP) break;
      _p.set(p.px + (p.x - p.px) * alpha, p.py + (p.y - p.py) * alpha, p.pz + (p.z - p.pz) * alpha);
      _d.set(p.vx, p.vy, p.vz).normalize();
      _q.setFromUnitVectors(_zAxis, _d);
      const hot = 1 + p.ricochets * 0.3;
      _s.set(1, 1, 1 + (p.damage > 15 ? 0.5 : 0));
      _m.compose(_p, _q, _s);
      this.projectiles.setMatrixAt(n, _m);
      colors.setXYZ(n, 6 * hot, 3.6 * hot, 1.2);
      if (Math.random() < trail) this.sparks.emit(_p.x, _p.y, _p.z, 1, C_AMBER, 0.6, { up: 0, life: 0.18, intensity: 3, size: 0.05 });
      n++;
    }
    this.projectiles.count = n;
    if (n) {
      this.projectiles.instanceMatrix.needsUpdate = true;
      colors.needsUpdate = true;
    }
  }

  private pushBeam(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, width: number, power01: number, style: number, color: THREE.Color, seed: number) {
    if (this.beamCount >= BEAM_CAP) return;
    _a.set(x0, y0, z0);
    _b.set(x1, y1, z1);
    _d.subVectors(_b, _a);
    const len = _d.length();
    if (len < 1e-3) return;
    _d.multiplyScalar(1 / len);
    _q.setFromUnitVectors(_zAxis, _d);
    _s.set(width, width, len);
    _m.compose(_a, _q, _s);
    const i = this.beamCount++;
    this.beams.setMatrixAt(i, _m);
    this.beamAttr.setXYZW(i, len, power01, style, seed);
    this.beams.instanceColor!.setXYZ(i, color.r, color.g, color.b);
  }

  private updateBeams(engine: GameEngine, ui: UiState, dt: number) {
    this.beamCount = 0;
    const previewing = !!ui.preview && (ui.mode === 'place' || ui.mode === 'rotate');
    const base = BASE_BEAM_POWER * engine.mods.beamPowerMult;
    const dim = previewing ? 0.4 : 1;
    _c.copy(C_CYAN).multiplyScalar(dim);
    engine.route.segments.forEach((s, i) => {
      const p01 = THREE.MathUtils.clamp(s.power / (base * 1.6), 0, 1);
      this.pushBeam(s.x0, BEAM_Y, s.z0, s.x1, BEAM_Y, s.z1, 0.075 + 0.075 * p01, p01 * dim, 0, _c, i * 0.37);
    });
    if (previewing && ui.preview) {
      const col = ui.ghostValid ? new THREE.Color(0.75, 1.0, 1.0) : new THREE.Color(1.0, 0.4, 0.5);
      ui.preview.segments.forEach((s, i) => {
        this.pushBeam(s.x0, BEAM_Y + 0.02, s.z0, s.x1, BEAM_Y + 0.02, s.z1, 0.07, 0.5, 1, col, i * 0.11);
      });
    }
    // Lightning arcs: re-jagged every frame for flicker.
    const keep: ArcFx[] = [];
    for (const arc of this.arcs) {
      arc.life -= dt;
      if (arc.life <= 0) continue;
      keep.push(arc);
      const [x0, y0, z0, x1, y1, z1] = arc.points;
      const segs = 7;
      const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
      const amp = Math.min(0.6, len * 0.09);
      let px = x0, py = y0, pz = z0;
      const col = arc.chain ? new THREE.Color(0.9, 0.8, 1.0) : C_VIOLET;
      for (let k = 1; k <= segs; k++) {
        const t = k / segs;
        const j = k === segs ? 0 : amp;
        const nx = x0 + (x1 - x0) * t + (Math.random() - 0.5) * 2 * j;
        const ny = y0 + (y1 - y0) * t + (Math.random() - 0.5) * 2 * j;
        const nz = z0 + (z1 - z0) * t + (Math.random() - 0.5) * 2 * j;
        this.pushBeam(px, py, pz, nx, ny, nz, arc.chain ? 0.05 : 0.07, arc.life / arc.max, 2, col, arc.seed + k);
        px = nx; py = ny; pz = nz;
      }
    }
    this.arcs = keep;
    this.beams.count = this.beamCount;
    if (this.beamCount) {
      this.beams.instanceMatrix.needsUpdate = true;
      this.beamAttr.needsUpdate = true;
      this.beams.instanceColor!.needsUpdate = true;
    }
  }

  private updateReticle(engine: GameEngine, dt: number) {
    const k = 1 - Math.exp(-18 * dt);
    this.reticlePos.x += (engine.reticle.x - this.reticlePos.x) * k;
    this.reticlePos.y += (engine.reticle.z - this.reticlePos.y) * k;
    const visible = engine.phase === 'PLAYING' || engine.phase === 'PAUSED';
    this.reticle.visible = visible;
    this.reticle.position.set(this.reticlePos.x, 0.06, this.reticlePos.y);
    this.reticle.scale.setScalar(pulseRadius(engine.mods));
    const fill = engine.pulseEnergy / 100;
    this.reticleMat.uniforms.uFill.value = fill;
    this.reticleMat.uniforms.uReady.value = fill >= 1 ? 1 : 0;
  }

  private updateGhost(engine: GameEngine, ui: UiState, dt: number) {
    const show = engine.phase === 'PLAYING' && !!ui.hoverCell && ui.mode !== 'none' && ui.mode !== 'tower';
    this.ghost.visible = show;
    if (!show || !ui.hoverCell) return;
    const key = `${ui.hoverCell.cx},${ui.hoverCell.cz}`;
    if (key !== this.lastHoverKey) {
      this.lastHoverKey = key;
      this.ghostPop = 0;
    }
    this.ghostPop = Math.min(1, this.ghostPop + dt * 8);
    this.ghost.position.set(ui.hoverCell.cx * CELL, 0, ui.hoverCell.cz * CELL);
    let color: THREE.Color;
    switch (ui.mode) {
      case 'place': color = ui.ghostValid ? C_CYAN : C_THREAT; break;
      case 'rotate': color = C_AMBER; break;
      case 'recycle': color = C_THREAT; break;
      default: color = C_THREAT;
    }
    this.ghostMat.uniforms.uColor.value.copy(color);
    this.ghostMat.uniforms.uOpacity.value = ui.mode === 'place' ? 1 : 0.8;
    this.bracketMat.color.copy(color).multiplyScalar(2.2);
    for (const k of ['deflector', 'splitter', 'arc'] as RelayKind[]) {
      this.ghostBodies[k].visible = ui.mode === 'place' && ui.ghostKind === k;
    }
    const targetYaw = -dirAngle(ui.ghostDir);
    this.ghostYaw += shortestAngle(targetYaw - this.ghostYaw) * (1 - Math.exp(-20 * dt));
    this.ghostHeads[ui.ghostKind].rotation.y = this.ghostYaw;
    this.ghostArrow.visible = ui.mode === 'place' || ui.mode === 'rotate';
    this.ghostArrow.rotation.y = this.ghostYaw;
    const s = 0.85 + 0.15 * (1 - Math.pow(1 - this.ghostPop, 3));
    this.ghost.scale.setScalar(ui.mode === 'recycle' ? 1.05 + Math.sin(this.time * 12) * 0.03 : s);
  }

  private rebuildTelegraphs(wave: WaveSpec) {
    for (const child of [...this.telegraphGroup.children]) this.telegraphGroup.remove(child);
    this.telegraphGeos.forEach((g) => g.dispose());
    this.telegraphGeos = [];
    this.portals = [];
    for (const lane of wave.lanes) {
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 28; k++) {
        const r = SPAWN_RADIUS - (k / 28) * (SPAWN_RADIUS - CORE_RADIUS - 0.4);
        const p = lanePoint(lane, r);
        pts.push(new THREE.Vector3(p.x, p.y, p.z));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const tube = new THREE.TubeGeometry(curve, 120, 0.07, 6, false);
      this.telegraphGeos.push(tube);
      this.telegraphGroup.add(new THREE.Mesh(tube, this.telegraphMat));
      this.telegraphMat.uniforms.uLength.value = curve.getLength();
      const start = pts[0];
      const portal = new THREE.Mesh(this.portalGeo, this.portalMat);
      portal.position.copy(start);
      portal.lookAt(0, start.y, 0);
      this.telegraphGroup.add(portal);
      this.portals.push(portal);
      const column = new THREE.Mesh(this.columnGeo, this.portalMat);
      column.position.set(start.x, -2, start.z);
      column.scale.set(1, start.y + 14, 1);
      this.telegraphGroup.add(column);
    }
  }

  private updateTelegraphs(engine: GameEngine, dt: number) {
    if (engine.wave && engine.wave !== this.lastWave && engine.phase !== 'TITLE') {
      this.lastWave = engine.wave;
      this.rebuildTelegraphs(engine.wave);
    }
    let target = 0;
    if (engine.phase === 'PLAYING' || engine.phase === 'PAUSED') {
      target = engine.waveActive ? 0.45 : 0.85 + 0.35 * Math.sin(this.time * 6);
      if (engine.waveActive && engine.wave && engine.spawnCursor >= engine.wave.spawns.length) target = 0.12;
    }
    this.telegraphIntensity += (target - this.telegraphIntensity) * (1 - Math.exp(-6 * dt));
    this.telegraphMat.uniforms.uIntensity.value = this.telegraphIntensity;
    this.portalMat.uniforms.uOpacity.value = this.telegraphIntensity;
    this.telegraphGroup.visible = this.telegraphIntensity > 0.01;
    for (const p of this.portals) p.rotateZ(dt * 1.5);
  }

  private updateShockwaves(dt: number) {
    for (const sw of this.shockwaves) {
      if (!sw.active) continue;
      sw.t += dt / 0.6;
      if (sw.t >= 1) {
        sw.active = false;
        sw.ring.visible = sw.shell.visible = false;
        continue;
      }
      sw.ringMat.uniforms.uProgress.value = sw.t;
      const r = (sw.shell.userData.radius as number) * (0.2 + 0.8 * (1 - Math.pow(1 - sw.t, 3)));
      sw.shell.scale.set(r, r * 0.55, r);
      sw.shellMat.uniforms.uOpacity.value = (1 - sw.t) * 0.9;
      sw.shellMat.uniforms.uTime.value = this.time;
    }
  }

  private updatePointLights(engine: GameEngine) {
    if (!this.pointLights.length) return;
    const core = this.pointLights[0];
    core.position.set(0, 2.2, 0);
    core.color.copy(C_CYAN);
    core.intensity = 7 + engine.coreFlash * 30;
    core.distance = 10;
    const ranked = engine.relays.filter((r) => r.power > 0).sort((a, b) => b.power - a.power);
    for (let i = 1; i < this.pointLights.length; i++) {
      const pl = this.pointLights[i];
      const r = ranked[i - 1];
      if (!r) {
        pl.intensity = 0;
        continue;
      }
      pl.position.set(r.cx * CELL, RELAY_HEAD_Y + 0.3, r.cz * CELL);
      pl.color.copy(RELAY_COLOR[r.kind]);
      pl.intensity = 2 + Math.min(5, r.power * 0.4);
      pl.distance = 6;
    }
  }

  /** Beam endpoints for tests/debug overlays. */
  get beamInstanceCount(): number {
    return this.beamCount;
  }

  dispose() {
    this.canvas.removeEventListener('webglcontextlost', this.handleLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleRestored);
    for (const id of [...this.relays.keys()]) this.destroyRelay(id);
    this.telegraphGeos.forEach((g) => g.dispose());
    this.towers.forEach((t) => t.ownedMaterials.forEach((m) => m.dispose()));
    this.core.ownedGeometries.forEach((g) => g.dispose());
    this.core.ownedMaterials.forEach((m) => m.dispose());
    this.deck.ownedGeometries.forEach((g) => g.dispose());
    this.deck.ownedMaterials.forEach((m) => m.dispose());
    this.shared.all.forEach((g) => g.dispose());
    this.ownedGeometries.forEach((g) => g.dispose());
    this.ownedMaterials.forEach((m) => m.dispose());
    for (const kind of ENEMY_KINDS) this.enemyMeshes[kind].dispose();
    this.shieldMesh.dispose();
    this.markers.dispose();
    this.tethers.dispose();
    this.projectiles.dispose();
    this.beams.dispose();
    this.sparks.dispose();
    this.debris.dispose();
    this.flashes.dispose();
    this.lib.dispose();
    this.env.dispose();
    this.post?.dispose();
    this.keyLight.shadow.map?.dispose();
    this.scene.clear();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
  }

  /** Expose direction steps for the HUD compass. */
  static dirSteps = DIR_STEPS;
}
