/**
 * Headless simulation. No Three.js, no DOM: everything here is deterministic given a seed and the
 * sequence of inputs, advanced by a fixed-timestep accumulator (frame dt clamped to MAX_FRAME_DT).
 */
import {
  ARC_NODE_INTERVAL,
  ARC_NODE_RANGE,
  BASE_BEAM_POWER,
  BEAM_HIT_ALTITUDE,
  BEAM_HIT_WIDTH,
  BOLT_SPEED,
  CELL,
  CHAIN_RANGE,
  CORE_MAX,
  CORE_RADIUS,
  FIXED_DT,
  HITSTOP_TIME_SCALE,
  MAX_FRAME_DT,
  MAX_RELAYS,
  MAX_STEPS_PER_FRAME,
  PULSE_KNOCKBACK,
  PULSE_MAX,
  PULSE_PER_KILL,
  PULSE_RATE,
  RELAY_HEAD_Y,
  RETICLE_LIMIT,
  RETICLE_SPEED,
  RICOCHET_FALLOFF,
  RICOCHET_RANGE,
  SHIELD_AURA_RADIUS,
  SHIELD_REGEN_DELAY,
  SHIELD_REGEN_RATE,
  SPAWN_RADIUS,
  START_SCRAP,
  TOTAL_SECTORS,
  TOWER_HEAD_Y,
  TOWER_SHOT_COST,
} from './config';
import {
  applyDamage,
  arcDamage,
  beamDps,
  boltDamage,
  chainDamage,
  pulseDamage,
  pulseFalloff,
  pulseRadius,
  towerCapacity,
  towerInterval,
  towerRange,
  towerUpgradeCost,
} from './combat';
import { TOWER_PADS, cellKey, distPointSegmentXZ, isCoreCell, isDeckCell, isTowerPad, rotateDir } from './grid';
import { Rng, randomSeed } from './rng';
import { routeBeams, bestOrientation, type RouteInput, type RouteRelay, type RouteResult } from './routing';
import type {
  DamageSource,
  Dir,
  Enemy,
  EnemyKind,
  GameEvent,
  Modifiers,
  Phase,
  Projectile,
  Relay,
  RelayKind,
  RunStats,
  Tower,
  UpgradeId,
  WaveSpec,
} from './types';
import { UPGRADE_BY_ID, computeModifiers, drawDraft, type UpgradeLevels } from './upgrades';
import { ENEMY_DEFS, buildWave, laneAltitude, laneTheta } from './waves';

export const RELAY_COST: Record<RelayKind, number> = { deflector: 25, splitter: 40, arc: 55 };

export interface FrameResult {
  alpha: number;
  events: GameEvent[];
  steps: number;
}

export interface ActionResult {
  ok: boolean;
  reason?: string;
}

export interface HudSnapshot {
  phase: Phase;
  pausedFrom: Phase | null;
  sector: number;
  totalSectors: number;
  endless: boolean;
  coreHp: number;
  coreMax: number;
  scrap: number;
  score: number;
  kills: number;
  pulse: number;
  prep: number;
  waveActive: boolean;
  remaining: number;
  waveTotal: number;
  relayCount: number;
  poweredTowers: number;
  activeTowers: number;
  draft: UpgradeId[];
  levels: UpgradeLevels;
  stats: RunStats;
  bossHp: number | null;
}

const emptyRoute: RouteResult = { segments: [], towerPower: [], relayPower: [], totalLength: 0, poweredTowers: 0 };

export class GameEngine {
  phase: Phase = 'TITLE';
  pausedFrom: Phase | null = null;
  endless = false;
  seed = 1;
  sector = 1;
  wave: WaveSpec | null = null;
  waveTime = 0;
  spawnCursor = 0;
  prep = 0;
  waveActive = false;

  enemies: Enemy[] = [];
  projectiles: Projectile[] = [];
  relays: Relay[] = [];
  towers: Tower[] = [];
  route: RouteResult = emptyRoute;
  private routeDirty = true;

  coreHp = CORE_MAX;
  coreMax = CORE_MAX;
  coreFlash = 0;
  scrap = START_SCRAP;
  score = 0;
  kills = 0;
  pulseEnergy = 0;
  reticle = { x: 6, z: 6 };
  reticleInput = { x: 0, z: 0 };

  levels: UpgradeLevels = {};
  mods: Modifiers = computeModifiers({});
  draft: UpgradeId[] = [];
  stats: RunStats = GameEngine.freshStats(false);

  time = 0;
  visualTime = 0;
  hitstop = 0;
  private acc = 0;
  private nextId = 1;
  private rng = new Rng(1);
  private events: GameEvent[] = [];

  constructor(seed = randomSeed()) {
    this.reset(false, seed);
    this.buildAttractLayout();
  }

  static freshStats(endless: boolean): RunStats {
    return { kills: 0, score: 0, sectorReached: 0, relaysBuilt: 0, pulsesFired: 0, damageDealt: 0, coreDamageTaken: 0, time: 0, endless };
  }

  // ───────────────────────────── lifecycle / state machine ─────────────────────────────

  private reset(endless: boolean, seed: number) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed);
    this.endless = endless;
    this.sector = 1;
    this.wave = null;
    this.waveTime = 0;
    this.spawnCursor = 0;
    this.prep = 0;
    this.waveActive = false;
    this.enemies = [];
    this.projectiles = [];
    this.relays = [];
    this.levels = {};
    this.mods = computeModifiers({});
    this.draft = [];
    this.coreMax = CORE_MAX;
    this.coreHp = CORE_MAX;
    this.coreFlash = 0;
    this.scrap = START_SCRAP;
    this.score = 0;
    this.kills = 0;
    this.pulseEnergy = PULSE_MAX * 0.5;
    this.reticle = { x: 6, z: 6 };
    this.reticleInput = { x: 0, z: 0 };
    this.stats = GameEngine.freshStats(endless);
    this.time = 0;
    this.hitstop = 0;
    this.acc = 0;
    this.pausedFrom = null;
    this.towers = TOWER_PADS.map((p, i) => ({
      id: i,
      cx: p.cx,
      cz: p.cz,
      x: p.cx * CELL,
      z: p.cz * CELL,
      active: p.unlockSector <= 1,
      unlockSector: p.unlockSector,
      charge: 0,
      cooldown: 0,
      power: 0,
      aimYaw: Math.atan2(-p.cz, -p.cx),
      aimPitch: 0,
      targetId: -1,
      recoil: 0,
      level: 0,
    }));
    this.routeDirty = true;
    this.recomputeRoute();
  }

  /** Decorative routing shown behind the title screen. */
  private buildAttractLayout() {
    const layout: Array<[number, number, Dir, RelayKind]> = [
      [5, 0, 2, 'deflector'],
      [0, 5, 4, 'deflector'],
      [-5, 0, 6, 'arc'],
      [0, -5, 0, 'splitter'],
    ];
    for (const [cx, cz, dir, kind] of layout) {
      this.relays.push({ id: this.nextId++, cx, cz, kind, dir, power: 0, arcCooldown: 0, builtAt: 0, cost: RELAY_COST[kind] });
    }
    this.routeDirty = true;
    this.recomputeRoute();
  }

  startRun(opts: { endless?: boolean; seed?: number } = {}) {
    this.reset(opts.endless ?? this.endless, opts.seed ?? randomSeed());
    this.setPhase('PLAYING');
    this.beginSector(1);
  }

  restart() {
    this.startRun({ endless: this.stats.endless || this.endless });
  }

  quitToTitle() {
    this.reset(this.endless, randomSeed());
    this.buildAttractLayout();
    this.setPhase('TITLE');
  }

  setEndless(on: boolean) {
    if (this.phase === 'TITLE') {
      this.endless = on;
      this.stats.endless = on;
    }
  }

  pause() {
    if (this.phase === 'PLAYING' || this.phase === 'DRAFT') {
      this.pausedFrom = this.phase;
      this.setPhase('PAUSED');
    }
  }

  resume() {
    if (this.phase === 'PAUSED') {
      const to = this.pausedFrom ?? 'PLAYING';
      this.pausedFrom = null;
      this.acc = 0;
      this.setPhase(to);
    }
  }

  togglePause() {
    if (this.phase === 'PAUSED') this.resume();
    else this.pause();
  }

  enterEndless() {
    if (this.phase !== 'VICTORY') return;
    this.endless = true;
    this.stats.endless = true;
    this.openDraft();
  }

  private setPhase(p: Phase) {
    if (this.phase === p) return;
    this.phase = p;
    this.events.push({ type: 'phase', phase: p });
  }

  private beginSector(s: number) {
    this.sector = s;
    for (const t of this.towers) {
      if (!t.active && t.unlockSector <= s) {
        t.active = true;
        this.events.push({ type: 'towerOnline', towerId: t.id });
        this.routeDirty = true;
      }
    }
    this.wave = buildWave(s, this.rng);
    this.prep = this.wave.prepTime;
    this.waveActive = false;
    this.waveTime = 0;
    this.spawnCursor = 0;
    this.projectiles = [];
    this.events.push({ type: 'waveIncoming', sector: s });
  }

  private openDraft() {
    this.draft = drawDraft(this.rng, this.levels, 3);
    this.projectiles = [];
    if (this.draft.length === 0) {
      this.setPhase('PLAYING');
      this.beginSector(this.sector + 1);
      return;
    }
    this.setPhase('DRAFT');
    this.events.push({ type: 'draft' });
  }

  chooseCard(index: number): ActionResult {
    if (this.phase !== 'DRAFT') return { ok: false, reason: 'not drafting' };
    const id = this.draft[index];
    if (!id) return { ok: false, reason: 'no such card' };
    const def = UPGRADE_BY_ID[id];
    this.levels[id] = Math.min(def.maxLevel, (this.levels[id] ?? 0) + 1);
    this.mods = computeModifiers(this.levels);
    this.coreMax = CORE_MAX + this.mods.coreMaxBonus;
    if (id === 'hardenedCore') this.coreHp = Math.min(this.coreMax, this.coreHp + 35);
    this.draft = [];
    this.routeDirty = true;
    this.events.push({ type: 'pick', id });
    this.setPhase('PLAYING');
    this.beginSector(this.sector + 1);
    return { ok: true };
  }

  // ───────────────────────────── frame update ─────────────────────────────

  update(realDt: number): FrameResult {
    const dt = Math.min(Math.max(Number.isFinite(realDt) ? realDt : 0, 0), MAX_FRAME_DT);
    let steps = 0;
    if (this.phase === 'PLAYING') {
      let scaled = dt;
      if (this.hitstop > 0) {
        const hs = Math.min(this.hitstop, dt);
        this.hitstop -= dt;
        scaled = hs * HITSTOP_TIME_SCALE + (dt - hs);
      }
      this.acc += scaled;
      while (this.acc >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
        this.tick(FIXED_DT);
        this.acc -= FIXED_DT;
        steps++;
        if (this.phase !== 'PLAYING') {
          this.acc = 0;
          break;
        }
      }
      if (steps >= MAX_STEPS_PER_FRAME) this.acc = Math.min(this.acc, FIXED_DT);
    } else if (this.phase === 'TITLE') {
      this.recomputeRoute();
    }
    this.visualTime += dt;
    const events = this.events;
    this.events = [];
    return { alpha: Math.min(1, this.acc / FIXED_DT), events, steps };
  }

  private tick(dt: number) {
    this.time += dt;
    this.stats.time += dt;

    // Reticle
    const il = Math.hypot(this.reticleInput.x, this.reticleInput.z);
    if (il > 0) {
      this.reticle.x += (this.reticleInput.x / il) * RETICLE_SPEED * dt;
      this.reticle.z += (this.reticleInput.z / il) * RETICLE_SPEED * dt;
      const rl = Math.hypot(this.reticle.x, this.reticle.z);
      if (rl > RETICLE_LIMIT) {
        this.reticle.x *= RETICLE_LIMIT / rl;
        this.reticle.z *= RETICLE_LIMIT / rl;
      }
    }
    this.pulseEnergy = Math.min(PULSE_MAX, this.pulseEnergy + PULSE_RATE * this.mods.pulseRateMult * dt);
    this.coreFlash = Math.max(0, this.coreFlash - dt * 3);
    this.recomputeRoute();

    // Wave director
    const wave = this.wave!;
    if (!this.waveActive) {
      this.prep -= dt;
      if (this.prep <= 0) {
        this.prep = 0;
        this.waveActive = true;
        this.events.push({ type: 'waveStart', sector: this.sector });
      }
    } else {
      this.waveTime += dt;
      while (this.spawnCursor < wave.spawns.length && wave.spawns[this.spawnCursor].t <= this.waveTime) {
        const s = wave.spawns[this.spawnCursor++];
        const lane = wave.lanes[s.lane];
        this.spawnEnemy(s.kind, lane.angle, lane.curl, lane.altitude + (s.kind === 'warden' ? 2 : this.rng.range(-0.8, 0.8)), s.offset, SPAWN_RADIUS);
      }
    }

    this.updateEnemies(dt);
    this.applyBeamDamage(dt);
    this.updateArcNodes(dt);
    this.updateTowers(dt);
    this.updateProjectiles(dt);
    this.resolveEnemies();

    if (this.coreHp <= 0) {
      this.coreHp = 0;
      this.stats.sectorReached = Math.max(this.stats.sectorReached, this.sector - 1);
      this.finalizeStats();
      this.events.push({ type: 'gameOver' });
      this.setPhase('GAME_OVER');
      return;
    }

    if (this.waveActive && this.spawnCursor >= wave.spawns.length && this.enemies.length === 0) {
      const bonus = 20 + 5 * this.sector;
      this.scrap += bonus;
      this.score += 100 * this.sector;
      this.stats.sectorReached = Math.max(this.stats.sectorReached, this.sector);
      this.events.push({ type: 'waveClear', sector: this.sector, bonus });
      if (!this.endless && this.sector >= TOTAL_SECTORS) {
        this.score += Math.round(this.coreHp * 10);
        this.finalizeStats();
        this.events.push({ type: 'victory' });
        this.setPhase('VICTORY');
      } else {
        this.finalizeStats();
        this.openDraft();
      }
    }
  }

  private finalizeStats() {
    this.stats.kills = this.kills;
    this.stats.score = Math.round(this.score);
  }

  // ───────────────────────────── enemies ─────────────────────────────

  spawnEnemy(kind: EnemyKind, angle0: number, curl: number, alt: number, offset: number, r: number): Enemy {
    const def = ENEMY_DEFS[kind];
    const hpMult = this.wave?.hpMult ?? 1;
    const speedMult = this.wave?.speedMult ?? 1;
    const th = laneTheta(angle0, curl, offset, r);
    const y = laneAltitude(alt, r);
    const e: Enemy = {
      id: this.nextId++,
      kind,
      angle0,
      curl,
      alt,
      offset,
      r,
      rVel: 0,
      x: Math.cos(th) * r,
      y,
      z: Math.sin(th) * r,
      px: Math.cos(th) * r,
      py: y,
      pz: Math.sin(th) * r,
      hp: def.hp * hpMult,
      maxHp: def.hp * hpMult,
      shield: def.shield * hpMult,
      maxShield: def.shield * hpMult,
      shieldIdle: 0,
      speed: def.speed * speedMult * this.rng.range(0.92, 1.08),
      radius: def.radius,
      age: 0,
      hitFlash: 0,
      shieldFlash: 0,
      aura: false,
      beamContact: 0,
      spawnTimer: 4,
      alive: true,
    };
    this.enemies.push(e);
    this.events.push({ type: 'spawn', x: e.x, y: e.y, z: e.z, kind });
    return e;
  }

  private updateEnemies(dt: number) {
    const decay = Math.exp(-3.5 * dt);
    const shielders: Enemy[] = [];
    for (const e of this.enemies) {
      e.px = e.x;
      e.py = e.y;
      e.pz = e.z;
      e.age += dt;
      e.r += (-e.speed + e.rVel) * dt;
      e.rVel *= decay;
      if (e.r > SPAWN_RADIUS + 6) e.r = SPAWN_RADIUS + 6;
      const th = laneTheta(e.angle0, e.curl, e.offset, e.r);
      e.x = Math.cos(th) * e.r;
      e.z = Math.sin(th) * e.r;
      e.y = laneAltitude(e.alt, e.r) + Math.sin(e.age * 2.1 + e.id) * 0.12;
      e.hitFlash = Math.max(0, e.hitFlash - dt * 6);
      e.shieldFlash = Math.max(0, e.shieldFlash - dt * 4);
      e.beamContact = Math.max(0, e.beamContact - dt);
      if (e.maxShield > 0) {
        e.shieldIdle += dt;
        if (e.shieldIdle > SHIELD_REGEN_DELAY && e.shield < e.maxShield) {
          e.shield = Math.min(e.maxShield, e.shield + e.maxShield * SHIELD_REGEN_RATE * dt);
        }
      }
      if (e.kind === 'shielder' && e.shield > 0) shielders.push(e);
      if (e.kind === 'warden') {
        e.spawnTimer -= dt;
        if (e.spawnTimer <= 0 && e.r > CORE_RADIUS + 4) {
          e.spawnTimer = 4.5;
          for (const side of [-1, 1]) this.spawnEnemy('drifter', e.angle0, e.curl, e.alt - 1, e.offset + side * 1.4, e.r);
        }
      }
    }
    const r2 = SHIELD_AURA_RADIUS * SHIELD_AURA_RADIUS;
    for (const e of this.enemies) {
      e.aura = false;
      if (e.kind === 'shielder' || !shielders.length) continue;
      for (const s of shielders) {
        const dx = s.x - e.x, dy = s.y - e.y, dz = s.z - e.z;
        if (dx * dx + dy * dy + dz * dz < r2) {
          e.aura = true;
          break;
        }
      }
    }
  }

  private damageEnemy(e: Enemy, amount: number, source: DamageSource) {
    if (!e.alive || e.hp <= 0) return;
    const res = applyDamage(e, amount, source, e.aura);
    e.shieldIdle = 0;
    this.stats.damageDealt += res.hpDamage + res.shieldDamage;
    if (res.shieldDamage > 0) {
      e.shieldFlash = 1;
      if (source !== 'beam') this.events.push({ type: 'shieldHit', x: e.x, y: e.y, z: e.z, enemyId: e.id });
    }
    if (res.shieldBroken) this.events.push({ type: 'shieldBreak', x: e.x, y: e.y, z: e.z });
    if (res.hpDamage > 0) {
      e.hitFlash = source === 'beam' ? Math.max(e.hitFlash, 0.45) : 1;
      if (source !== 'beam') this.events.push({ type: 'enemyHit', x: e.x, y: e.y, z: e.z, source });
    }
  }

  private applyBeamDamage(dt: number) {
    const segs = this.route.segments;
    if (!segs.length) return;
    for (const e of this.enemies) {
      if (e.y > BEAM_HIT_ALTITUDE + e.radius * 0.5) continue;
      for (const s of segs) {
        if (distPointSegmentXZ(e.x, e.z, s.x0, s.z0, s.x1, s.z1) < BEAM_HIT_WIDTH + e.radius) {
          this.damageEnemy(e, beamDps(s.power) * dt, 'beam');
          e.beamContact = 0.15;
        }
      }
    }
  }

  private nearestEnemies(x: number, y: number, z: number, range: number, max: number, exclude?: Set<number>): Enemy[] {
    const r2 = range * range;
    const found: Array<{ e: Enemy; d: number }> = [];
    for (const e of this.enemies) {
      if (!e.alive || e.hp <= 0 || exclude?.has(e.id)) continue;
      const dx = e.x - x, dy = e.y - y, dz = e.z - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < r2) found.push({ e, d });
    }
    found.sort((a, b) => a.d - b.d);
    return found.slice(0, max).map((f) => f.e);
  }

  private updateArcNodes(dt: number) {
    for (const r of this.relays) {
      if (r.kind !== 'arc' || r.power <= 0) continue;
      r.arcCooldown -= dt;
      if (r.arcCooldown > 0) continue;
      const hx = r.cx * CELL, hz = r.cz * CELL;
      const targets = this.nearestEnemies(hx, RELAY_HEAD_Y, hz, ARC_NODE_RANGE * this.mods.arcRangeMult, this.mods.arcTargets);
      if (!targets.length) {
        r.arcCooldown = 0.1;
        continue;
      }
      r.arcCooldown = ARC_NODE_INTERVAL;
      for (const t of targets) {
        this.events.push({ type: 'arc', points: [hx, RELAY_HEAD_Y + 0.4, hz, t.x, t.y, t.z], power: r.power, chain: false });
        this.damageEnemy(t, arcDamage(r.power), 'arc');
      }
    }
  }

  private updateTowers(dt: number) {
    for (const t of this.towers) {
      t.recoil = Math.max(0, t.recoil - dt * 5);
      if (!t.active) continue;
      const cap = towerCapacity(this.mods, t.level);
      const range = towerRange(this.mods, t.level);
      const interval = towerInterval(this.mods, t.level);
      t.charge = Math.min(cap, t.charge + t.power * dt);
      t.cooldown -= dt;
      // Threat targeting: closest-to-core enemy inside range.
      let best: Enemy | null = null;
      const r2 = range * range;
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        const dx = e.x - t.x, dy = e.y - TOWER_HEAD_Y, dz = e.z - t.z;
        if (dx * dx + dy * dy + dz * dz > r2) continue;
        if (!best || e.r < best.r) best = e;
      }
      t.targetId = best ? best.id : -1;
      if (best) {
        const yaw = Math.atan2(best.z - t.z, best.x - t.x);
        let d = yaw - t.aimYaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        t.aimYaw += d * Math.min(1, dt * 12);
        const horiz = Math.hypot(best.x - t.x, best.z - t.z);
        t.aimPitch += (Math.atan2(best.y - TOWER_HEAD_Y, horiz) - t.aimPitch) * Math.min(1, dt * 10);
        if (t.cooldown <= 0 && t.charge >= TOWER_SHOT_COST) {
          t.charge -= TOWER_SHOT_COST;
          t.cooldown = interval;
          t.recoil = 1;
          const cp = Math.cos(t.aimPitch);
          const dx = Math.cos(t.aimYaw) * cp, dy = Math.sin(t.aimPitch), dz = Math.sin(t.aimYaw) * cp;
          const x = t.x + dx * 1.1, y = TOWER_HEAD_Y + dy * 1.1, z = t.z + dz * 1.1;
          this.projectiles.push({
            id: this.nextId++, x, y, z, px: x, py: y, pz: z,
            vx: dx * BOLT_SPEED, vy: dy * BOLT_SPEED, vz: dz * BOLT_SPEED,
            targetId: best.id, damage: boltDamage(this.mods, t.level), ricochets: this.mods.ricochets, life: 2.5, lastHit: -1,
          });
          this.events.push({ type: 'towerFire', towerId: t.id, x, y, z });
        }
      }
    }
  }

  private enemyById(id: number): Enemy | undefined {
    for (const e of this.enemies) if (e.id === id) return e;
    return undefined;
  }

  private updateProjectiles(dt: number) {
    const keep: Projectile[] = [];
    for (const p of this.projectiles) {
      p.px = p.x; p.py = p.y; p.pz = p.z;
      p.life -= dt;
      let target = this.enemyById(p.targetId);
      if (!target || target.hp <= 0) {
        const alt = this.nearestEnemies(p.x, p.y, p.z, 6, 1, new Set([p.lastHit]));
        target = alt[0];
        p.targetId = target ? target.id : -1;
      }
      if (target) {
        const dx = target.x - p.x, dy = target.y - p.y, dz = target.z - p.z;
        const dl = Math.hypot(dx, dy, dz) || 1;
        const k = Math.min(1, dt * 11);
        p.vx += ((dx / dl) * BOLT_SPEED - p.vx) * k;
        p.vy += ((dy / dl) * BOLT_SPEED - p.vy) * k;
        p.vz += ((dz / dl) * BOLT_SPEED - p.vz) * k;
        const vl = Math.hypot(p.vx, p.vy, p.vz) || 1;
        p.vx = (p.vx / vl) * BOLT_SPEED; p.vy = (p.vy / vl) * BOLT_SPEED; p.vz = (p.vz / vl) * BOLT_SPEED;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      let alive = p.life > 0 && p.y > -2;
      if (alive && target) {
        const hitR = target.radius + 0.4;
        if ((target.x - p.x) ** 2 + (target.y - p.y) ** 2 + (target.z - p.z) ** 2 < hitR * hitR) {
          this.damageEnemy(target, p.damage, 'bolt');
          this.chainFrom(target, p.damage);
          if (p.ricochets > 0) {
            const next = this.nearestEnemies(target.x, target.y, target.z, RICOCHET_RANGE, 1, new Set([target.id]))[0];
            if (next) {
              p.ricochets--;
              p.damage *= RICOCHET_FALLOFF;
              p.lastHit = target.id;
              p.targetId = next.id;
              p.x = target.x; p.y = target.y; p.z = target.z;
              const dx = next.x - p.x, dy = next.y - p.y, dz = next.z - p.z;
              const dl = Math.hypot(dx, dy, dz) || 1;
              p.vx = (dx / dl) * BOLT_SPEED; p.vy = (dy / dl) * BOLT_SPEED; p.vz = (dz / dl) * BOLT_SPEED;
              p.life = Math.max(p.life, 1);
            } else alive = false;
          } else alive = false;
        }
      }
      if (alive) keep.push(p);
    }
    this.projectiles = keep;
  }

  private chainFrom(origin: Enemy, base: number) {
    const n = this.mods.chainTargets;
    if (n <= 0) return;
    const hit = new Set<number>([origin.id]);
    let cur = origin;
    for (let hop = 1; hop <= n; hop++) {
      const next = this.nearestEnemies(cur.x, cur.y, cur.z, CHAIN_RANGE, 1, hit)[0];
      if (!next) break;
      hit.add(next.id);
      this.events.push({ type: 'arc', points: [cur.x, cur.y, cur.z, next.x, next.y, next.z], power: 8, chain: true });
      this.damageEnemy(next, chainDamage(base, this.mods, hop), 'chain');
      cur = next;
    }
  }

  private resolveEnemies() {
    const survivors: Enemy[] = [];
    const spawned: Array<() => void> = [];
    for (const e of this.enemies) {
      const def = ENEMY_DEFS[e.kind];
      if (e.hp <= 0) {
        e.alive = false;
        this.kills++;
        this.scrap += def.scrap * this.mods.scrapMult;
        this.score += def.score * (1 + 0.1 * (this.sector - 1));
        this.pulseEnergy = Math.min(PULSE_MAX, this.pulseEnergy + PULSE_PER_KILL);
        const big = e.kind === 'warden' || e.kind === 'shielder';
        this.events.push({ type: 'kill', x: e.x, y: e.y, z: e.z, kind: e.kind, big });
        if (e.kind === 'warden') this.hitstop = Math.max(this.hitstop, 0.14);
        if (e.kind === 'splitter') {
          this.events.push({ type: 'split', x: e.x, y: e.y, z: e.z });
          spawned.push(() => {
            for (const o of [-1.2, 0, 1.2]) {
              const s = this.spawnEnemy('shard', e.angle0, e.curl * 1.15, e.alt, e.offset + o, e.r + Math.abs(o) * 0.4);
              s.y = e.y;
              s.rVel = 1.5;
            }
          });
        }
        continue;
      }
      if (e.r <= CORE_RADIUS) {
        e.alive = false;
        this.coreHp -= def.coreDamage;
        this.coreFlash = 1;
        this.stats.coreDamageTaken += def.coreDamage;
        this.hitstop = Math.max(this.hitstop, e.kind === 'warden' ? 0.16 : 0.07);
        this.events.push({ type: 'coreHit', x: e.x, y: e.y, z: e.z, damage: def.coreDamage });
        continue;
      }
      survivors.push(e);
    }
    this.enemies = survivors;
    for (const f of spawned) f();
  }

  // ───────────────────────────── player actions ─────────────────────────────

  private buildPhase(): boolean {
    return this.phase === 'PLAYING';
  }

  relayAt(cx: number, cz: number): Relay | undefined {
    return this.relays.find((r) => r.cx === cx && r.cz === cz);
  }

  canPlace(cx: number, cz: number): boolean {
    return isDeckCell(cx, cz) && !isCoreCell(cx, cz) && !isTowerPad(cx, cz) && !this.relayAt(cx, cz);
  }

  placeRelay(cx: number, cz: number, kind: RelayKind, dir: Dir): ActionResult {
    const deny = (reason: string): ActionResult => {
      this.events.push({ type: 'denied', reason });
      return { ok: false, reason };
    };
    if (!this.buildPhase()) return deny('Not in build phase');
    if (!this.canPlace(cx, cz)) return deny('Cell blocked');
    if (this.relays.length >= MAX_RELAYS) return deny('Relay cap reached');
    const cost = RELAY_COST[kind];
    if (this.scrap < cost) return deny('Insufficient scrap');
    this.scrap -= cost;
    this.relays.push({ id: this.nextId++, cx, cz, kind, dir, power: 0, arcCooldown: 0, builtAt: this.time, cost });
    this.stats.relaysBuilt++;
    this.routeDirty = true;
    this.events.push({ type: 'place', cx, cz, kind });
    return { ok: true };
  }

  rotateRelay(cx: number, cz: number, dir?: Dir): ActionResult {
    if (!this.buildPhase()) return { ok: false, reason: 'Not in build phase' };
    const r = this.relayAt(cx, cz);
    if (!r) return { ok: false, reason: 'No relay' };
    const nd = dir ?? rotateDir(r.dir, 1);
    if (nd === r.dir) return { ok: true };
    r.dir = nd;
    this.routeDirty = true;
    this.events.push({ type: 'rotate', cx, cz });
    return { ok: true };
  }

  recycleRelay(cx: number, cz: number): ActionResult {
    if (!this.buildPhase()) return { ok: false, reason: 'Not in build phase' };
    const idx = this.relays.findIndex((r) => r.cx === cx && r.cz === cz);
    if (idx < 0) return { ok: false, reason: 'No relay' };
    const [r] = this.relays.splice(idx, 1);
    const refund = Math.round(r.cost * this.mods.refundRatio);
    this.scrap += refund;
    this.routeDirty = true;
    this.events.push({ type: 'recycle', cx, cz, refund });
    return { ok: true };
  }

  towerAt(cx: number, cz: number): Tower | undefined {
    return this.towers.find((t) => t.cx === cx && t.cz === cz);
  }

  upgradeTower(id: number): ActionResult {
    const t = this.towers[id];
    if (!this.buildPhase()) return { ok: false, reason: 'Not in build phase' };
    if (!t || !t.active) {
      this.events.push({ type: 'denied', reason: 'Tower offline' });
      return { ok: false, reason: 'Tower offline' };
    }
    const cost = towerUpgradeCost(t.level);
    if (!Number.isFinite(cost)) {
      this.events.push({ type: 'denied', reason: 'Tower at max overclock' });
      return { ok: false, reason: 'Tower at max overclock' };
    }
    if (this.scrap < cost) {
      this.events.push({ type: 'denied', reason: 'Insufficient scrap' });
      return { ok: false, reason: 'Insufficient scrap' };
    }
    this.scrap -= cost;
    t.level++;
    this.events.push({ type: 'towerUpgrade', towerId: t.id, level: t.level });
    return { ok: true };
  }

  firePulse(at?: { x: number; z: number }): ActionResult {
    if (this.phase !== 'PLAYING') return { ok: false, reason: 'Not playing' };
    if (this.pulseEnergy < PULSE_MAX) {
      this.events.push({ type: 'pulseDenied' });
      return { ok: false, reason: 'Pulse charging' };
    }
    if (at) {
      const l = Math.hypot(at.x, at.z);
      const k = l > RETICLE_LIMIT ? RETICLE_LIMIT / l : 1;
      this.reticle = { x: at.x * k, z: at.z * k };
    }
    this.pulseEnergy = 0;
    const { x, z } = this.reticle;
    const radius = pulseRadius(this.mods);
    const dmg = pulseDamage(this.mods, this.sector);
    for (const e of this.enemies) {
      const d = Math.hypot(e.x - x, e.z - z);
      if (d >= radius || e.y > 12) continue;
      const f = pulseFalloff(d, radius);
      this.damageEnemy(e, dmg * f, 'pulse');
      e.rVel += PULSE_KNOCKBACK * f;
    }
    this.hitstop = Math.max(this.hitstop, 0.05);
    this.stats.pulsesFired++;
    this.events.push({ type: 'pulse', x, z, radius });
    return { ok: true };
  }

  setReticleInput(x: number, z: number) {
    this.reticleInput.x = x;
    this.reticleInput.z = z;
  }

  // ───────────────────────────── routing ─────────────────────────────

  routeInput(relays: readonly RouteRelay[] = this.relays): RouteInput {
    return {
      relays,
      towers: this.towers.map((t) => ({ cx: t.cx, cz: t.cz, active: t.active })),
      basePower: BASE_BEAM_POWER * this.mods.beamPowerMult,
      splitterRatio: this.mods.splitterRatio,
      diagonalEmitters: this.mods.diagonalEmitters,
    };
  }

  private recomputeRoute() {
    if (!this.routeDirty) return;
    this.routeDirty = false;
    this.route = routeBeams(this.routeInput());
    this.relays.forEach((r, i) => (r.power = this.route.relayPower[i] ?? 0));
    this.towers.forEach((t, i) => (t.power = this.route.towerPower[i] ?? 0));
  }

  /** Routing as it would be with a hypothetical relay placed or re-oriented at a cell. */
  previewRoute(cx: number, cz: number, kind: RelayKind, dir: Dir): RouteResult {
    const relays: RouteRelay[] = this.relays.filter((r) => !(r.cx === cx && r.cz === cz)).map((r) => ({ cx: r.cx, cz: r.cz, kind: r.kind, dir: r.dir }));
    relays.push({ cx, cz, kind, dir });
    return routeBeams(this.routeInput(relays));
  }

  suggestOrientation(cx: number, cz: number, kind: RelayKind): Dir | null {
    const others = this.relays.filter((r) => !(r.cx === cx && r.cz === cz));
    return bestOrientation(this.routeInput(others), cx, cz, kind);
  }

  isCellOnBeam(cx: number, cz: number): boolean {
    const x = cx * CELL, z = cz * CELL;
    return this.route.segments.some((s) => distPointSegmentXZ(x, z, s.x0, s.z0, s.x1, s.z1) < 0.2);
  }

  // ───────────────────────────── HUD ─────────────────────────────

  snapshot(): HudSnapshot {
    const wave = this.wave;
    const unspawned = wave ? wave.spawns.length - this.spawnCursor : 0;
    const boss = this.enemies.find((e) => e.kind === 'warden');
    return {
      phase: this.phase,
      pausedFrom: this.pausedFrom,
      sector: this.sector,
      totalSectors: TOTAL_SECTORS,
      endless: this.endless,
      coreHp: this.coreHp,
      coreMax: this.coreMax,
      scrap: Math.floor(this.scrap),
      score: Math.round(this.score),
      kills: this.kills,
      pulse: this.pulseEnergy / PULSE_MAX,
      prep: this.waveActive ? 0 : this.prep,
      waveActive: this.waveActive,
      remaining: unspawned + this.enemies.length,
      waveTotal: wave ? wave.spawns.length : 0,
      relayCount: this.relays.length,
      poweredTowers: this.route.poweredTowers,
      activeTowers: this.towers.filter((t) => t.active).length,
      draft: [...this.draft],
      levels: { ...this.levels },
      stats: { ...this.stats, kills: this.kills, score: Math.round(this.score) },
      bossHp: boss ? (boss.hp + boss.shield) / (boss.maxHp + boss.maxShield) : null,
    };
  }

  /** Test/debug hook: number of upgrade levels drafted so far. */
  get upgradeCount(): number {
    return Object.values(this.levels).reduce((a, b) => a + (b ?? 0), 0);
  }

  /** Exposed for tests: cell key helper keeps relay lookups consistent with the router. */
  static key = cellKey;
}
