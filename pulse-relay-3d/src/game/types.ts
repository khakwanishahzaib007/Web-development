export type Phase = 'TITLE' | 'PLAYING' | 'DRAFT' | 'PAUSED' | 'VICTORY' | 'GAME_OVER';
export type RelayKind = 'deflector' | 'splitter' | 'arc';
export type EnemyKind = 'drifter' | 'shielder' | 'splitter' | 'shard' | 'warden';
export type DamageSource = 'bolt' | 'chain' | 'beam' | 'arc' | 'pulse';
/** Direction index 0..7, 45° steps, counter-clockwise from +X when viewed with +Z toward the camera. */
export type Dir = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface Cell {
  cx: number;
  cz: number;
}

export interface Relay extends Cell {
  id: number;
  kind: RelayKind;
  dir: Dir;
  power: number;
  arcCooldown: number;
  builtAt: number;
  cost: number;
}

export interface Tower extends Cell {
  id: number;
  x: number;
  z: number;
  active: boolean;
  unlockSector: number;
  charge: number;
  cooldown: number;
  power: number;
  aimYaw: number;
  aimPitch: number;
  targetId: number;
  recoil: number;
  level: number;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  angle0: number;
  curl: number;
  alt: number;
  offset: number;
  r: number;
  rVel: number;
  x: number;
  y: number;
  z: number;
  px: number;
  py: number;
  pz: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  shieldIdle: number;
  speed: number;
  radius: number;
  age: number;
  hitFlash: number;
  shieldFlash: number;
  aura: boolean;
  beamContact: number;
  spawnTimer: number;
  alive: boolean;
}

export interface Projectile {
  id: number;
  x: number;
  y: number;
  z: number;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  targetId: number;
  damage: number;
  ricochets: number;
  life: number;
  lastHit: number;
}

export interface BeamSegment {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  power: number;
  depth: number;
}

export interface LaneDef {
  angle: number;
  altitude: number;
  curl: number;
}

export interface SpawnEntry {
  t: number;
  kind: EnemyKind;
  lane: number;
  offset: number;
}

export interface WaveSpec {
  sector: number;
  hpMult: number;
  speedMult: number;
  lanes: LaneDef[];
  spawns: SpawnEntry[];
  boss: boolean;
  prepTime: number;
}

export type UpgradeId =
  | 'chainArcs'
  | 'capacitor'
  | 'ricochet'
  | 'haste'
  | 'beamFocus'
  | 'hardenedCore'
  | 'salvage'
  | 'pulseAmp'
  | 'prismLattice'
  | 'arcCapacity'
  | 'optics'
  | 'diagonalEmitters';

export type Rarity = 'common' | 'rare' | 'epic';

export interface Modifiers {
  chainTargets: number;
  chainFalloff: number;
  towerDamageMult: number;
  towerCapacityMult: number;
  ricochets: number;
  towerIntervalMult: number;
  pulseRateMult: number;
  beamPowerMult: number;
  coreMaxBonus: number;
  scrapMult: number;
  refundRatio: number;
  pulseRadiusMult: number;
  pulseDamageMult: number;
  splitterRatio: number;
  arcTargets: number;
  arcRangeMult: number;
  towerRangeMult: number;
  diagonalEmitters: boolean;
}

export type GameEvent =
  | { type: 'kill'; x: number; y: number; z: number; kind: EnemyKind; big: boolean }
  | { type: 'spawn'; x: number; y: number; z: number; kind: EnemyKind }
  | { type: 'enemyHit'; x: number; y: number; z: number; source: DamageSource }
  | { type: 'shieldHit'; x: number; y: number; z: number; enemyId: number }
  | { type: 'shieldBreak'; x: number; y: number; z: number }
  | { type: 'coreHit'; x: number; y: number; z: number; damage: number }
  | { type: 'towerFire'; towerId: number; x: number; y: number; z: number }
  | { type: 'arc'; points: number[]; power: number; chain: boolean }
  | { type: 'pulse'; x: number; z: number; radius: number }
  | { type: 'pulseDenied' }
  | { type: 'place'; cx: number; cz: number; kind: RelayKind }
  | { type: 'rotate'; cx: number; cz: number }
  | { type: 'recycle'; cx: number; cz: number; refund: number }
  | { type: 'towerUpgrade'; towerId: number; level: number }
  | { type: 'denied'; reason: string }
  | { type: 'split'; x: number; y: number; z: number }
  | { type: 'waveIncoming'; sector: number }
  | { type: 'waveStart'; sector: number }
  | { type: 'waveClear'; sector: number; bonus: number }
  | { type: 'towerOnline'; towerId: number }
  | { type: 'draft' }
  | { type: 'pick'; id: UpgradeId }
  | { type: 'victory' }
  | { type: 'gameOver' }
  | { type: 'phase'; phase: Phase };

export interface RunStats {
  kills: number;
  score: number;
  sectorReached: number;
  relaysBuilt: number;
  pulsesFired: number;
  damageDealt: number;
  coreDamageTaken: number;
  time: number;
  endless: boolean;
}

export interface BestStats {
  bestSector: number;
  bestScore: number;
  bestKills: number;
  bestEndlessSector: number;
  runs: number;
  victories: number;
}
