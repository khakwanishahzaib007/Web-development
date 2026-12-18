import { describe, expect, it } from 'vitest';
import { FIXED_DT, MAX_FRAME_DT, PULSE_MAX, START_SCRAP, TOTAL_SECTORS } from '../src/game/config';
import { GameEngine, RELAY_COST } from '../src/game/engine';

function playing(seed = 1234, endless = false) {
  const g = new GameEngine(seed);
  g.startRun({ seed, endless });
  return g;
}

function clearWave(g: GameEngine) {
  // Skip prep and kill everything instantly: drives the state machine deterministically.
  g.prep = 0;
  for (let i = 0; i < 60 * 120 && g.phase === 'PLAYING'; i++) {
    for (const e of g.enemies) e.hp = 0;
    if (g.wave) g.waveTime = 1e6;
    g.update(FIXED_DT);
  }
}

describe('state machine', () => {
  it('starts on TITLE with an attract layout and moves to PLAYING on start', () => {
    const g = new GameEngine(1);
    expect(g.phase).toBe('TITLE');
    expect(g.relays.length).toBeGreaterThan(0);
    g.startRun({ seed: 5 });
    expect(g.phase).toBe('PLAYING');
    expect(g.relays).toHaveLength(0);
    expect(g.scrap).toBe(START_SCRAP);
    expect(g.sector).toBe(1);
  });

  it('PLAYING → DRAFT on wave clear → PLAYING next sector on pick', () => {
    const g = playing();
    clearWave(g);
    expect(g.phase).toBe('DRAFT');
    expect(g.draft).toHaveLength(3);
    const picked = g.draft[0];
    expect(g.chooseCard(0).ok).toBe(true);
    expect(g.phase).toBe('PLAYING');
    expect(g.sector).toBe(2);
    expect(g.levels[picked]).toBe(1);
  });

  it('reaches VICTORY after sector 10 and can continue into endless', () => {
    const g = playing(77);
    for (let s = 1; s <= TOTAL_SECTORS; s++) {
      clearWave(g);
      if (s < TOTAL_SECTORS) {
        expect(g.phase).toBe('DRAFT');
        g.chooseCard(0);
      }
    }
    expect(g.phase).toBe('VICTORY');
    expect(g.stats.sectorReached).toBe(10);
    g.enterEndless();
    expect(g.phase).toBe('DRAFT');
    g.chooseCard(0);
    expect(g.sector).toBe(11);
    expect(g.endless).toBe(true);
  });

  it('endless runs never declare victory at sector 10', () => {
    const g = playing(3, true);
    for (let s = 1; s <= TOTAL_SECTORS; s++) {
      clearWave(g);
      expect(g.phase).toBe('DRAFT');
      g.chooseCard(0);
    }
    expect(g.sector).toBe(11);
  });

  it('GAME_OVER when the core is breached', () => {
    const g = playing();
    g.coreHp = 1;
    g.prep = 0;
    g.spawnEnemy('drifter', 0, 0, 2, 0, 3.3);
    for (let i = 0; i < 120 && g.phase === 'PLAYING'; i++) g.update(FIXED_DT);
    expect(g.phase).toBe('GAME_OVER');
    expect(g.coreHp).toBe(0);
  });

  it('pause freezes the simulation and resume returns to the prior phase', () => {
    const g = playing();
    g.pause();
    expect(g.phase).toBe('PAUSED');
    const t = g.time;
    g.update(0.05);
    expect(g.time).toBe(t);
    g.resume();
    expect(g.phase).toBe('PLAYING');
    clearWave(g);
    g.pause();
    expect(g.pausedFrom).toBe('DRAFT');
    g.togglePause();
    expect(g.phase).toBe('DRAFT');
  });

  it('restart resets the run with a fresh state', () => {
    const g = playing();
    g.placeRelay(5, 0, 'deflector', 2);
    clearWave(g);
    g.restart();
    expect(g.phase).toBe('PLAYING');
    expect(g.sector).toBe(1);
    expect(g.relays).toHaveLength(0);
    expect(g.upgradeCount).toBe(0);
  });
});

describe('fixed timestep', () => {
  it('clamps frame dt to MAX_FRAME_DT (no spiral of death after a stall)', () => {
    const g = playing();
    const r = g.update(5);
    expect(g.time).toBeCloseTo(Math.floor(MAX_FRAME_DT / FIXED_DT) * FIXED_DT, 6);
    expect(r.steps).toBe(Math.floor(MAX_FRAME_DT / FIXED_DT + 1e-9));
  });

  it('accumulates sub-step frames and reports interpolation alpha', () => {
    const g = playing();
    const r1 = g.update(FIXED_DT * 0.5);
    expect(r1.steps).toBe(0);
    expect(r1.alpha).toBeCloseTo(0.5);
    const r2 = g.update(FIXED_DT * 0.6);
    expect(r2.steps).toBe(1);
  });

  it('ignores NaN / negative dt', () => {
    const g = playing();
    g.update(Number.NaN);
    g.update(-1);
    expect(g.time).toBe(0);
  });

  it('is deterministic for a given seed and input sequence', () => {
    const run = () => {
      const g = playing(999);
      g.placeRelay(5, 0, 'deflector', 2);
      for (let i = 0; i < 60 * 20; i++) g.update(FIXED_DT);
      return { kills: g.kills, hp: g.coreHp, n: g.enemies.length, x: g.enemies[0]?.x };
    };
    expect(run()).toEqual(run());
  });

  it('hitstop slows simulated time for heavy impacts', () => {
    const a = playing();
    const b = playing();
    b.hitstop = 0.05;
    for (let i = 0; i < 3; i++) {
      a.update(1 / 60);
      b.update(1 / 60);
    }
    expect(b.time).toBeLessThan(a.time);
  });
});

describe('player actions', () => {
  it('placement validates cells and scrap, recycling refunds', () => {
    const g = playing();
    expect(g.placeRelay(0, 0, 'deflector', 0).ok).toBe(false); // core
    expect(g.placeRelay(5, 2, 'deflector', 0).ok).toBe(false); // tower pad
    expect(g.placeRelay(5, 0, 'deflector', 2).ok).toBe(true);
    expect(g.placeRelay(5, 0, 'splitter', 2).ok).toBe(false); // occupied
    expect(g.scrap).toBe(START_SCRAP - RELAY_COST.deflector);
    expect(g.recycleRelay(5, 0).ok).toBe(true);
    expect(g.scrap).toBe(START_SCRAP - RELAY_COST.deflector + Math.round(RELAY_COST.deflector * 0.7));
    g.scrap = 10;
    expect(g.placeRelay(4, 0, 'arc', 0).reason).toBe('Insufficient scrap');
  });

  it('routing reacts to placement and rotation', () => {
    const g = playing();
    g.placeRelay(5, 0, 'deflector', 0);
    g.update(FIXED_DT);
    expect(g.route.poweredTowers).toBe(0);
    g.rotateRelay(5, 0, 2);
    g.update(FIXED_DT);
    expect(g.route.poweredTowers).toBe(1);
    expect(g.towers[0].power).toBeGreaterThan(0);
  });

  it('powered towers charge and fire at enemies in range', () => {
    const g = playing();
    g.placeRelay(5, 0, 'deflector', 2);
    g.prep = 0;
    g.spawnEnemy('drifter', Math.atan2(2, 5), 0, 3, 0, 15);
    let fired = false;
    for (let i = 0; i < 240 && !fired; i++) fired = g.update(FIXED_DT).events.some((e) => e.type === 'towerFire');
    expect(fired).toBe(true);
  });

  it('pulse burst needs full charge, damages and knocks back', () => {
    const g = playing();
    g.pulseEnergy = 50;
    expect(g.firePulse().ok).toBe(false);
    g.pulseEnergy = PULSE_MAX;
    const e = g.spawnEnemy('drifter', 0, 0, 1, 0, 8);
    g.update(FIXED_DT);
    const hp = e.hp;
    expect(g.firePulse({ x: e.x, z: e.z }).ok).toBe(true);
    expect(e.hp).toBeLessThan(hp);
    expect(e.rVel).toBeGreaterThan(0);
    expect(g.pulseEnergy).toBe(0);
  });

  it('splitters burst into shards on death', () => {
    const g = playing();
    g.prep = 0;
    const s = g.spawnEnemy('splitter', 0, 0, 3, 0, 15);
    s.hp = 0;
    g.update(FIXED_DT * 1.01);
    expect(g.enemies.filter((e) => e.kind === 'shard')).toHaveLength(3);
  });

  it('tower overclock spends scrap and raises level', () => {
    const g = playing();
    g.scrap = 1000;
    expect(g.upgradeTower(0).ok).toBe(true);
    expect(g.towers[0].level).toBe(1);
    expect(g.upgradeTower(5).ok).toBe(false); // offline at sector 1
  });

  it('later towers come online on schedule', () => {
    const g = playing(11);
    expect(g.towers.filter((t) => t.active)).toHaveLength(4);
    for (let s = 1; s < 4; s++) {
      clearWave(g);
      g.chooseCard(0);
    }
    expect(g.sector).toBe(4);
    expect(g.towers[4].active).toBe(true);
  });
});
