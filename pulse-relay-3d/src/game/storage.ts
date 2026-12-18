import type { QualityTier } from './quality';
import type { BestStats, RunStats } from './types';

const BEST_KEY = 'pulse-relay-3d:best:v1';
const SETTINGS_KEY = 'pulse-relay-3d:settings:v1';

export interface Settings {
  quality: QualityTier | null;
  volume: number;
  muted: boolean;
  endless: boolean;
  showFps: boolean;
}

export const EMPTY_BEST: BestStats = { bestSector: 0, bestScore: 0, bestKills: 0, bestEndlessSector: 0, runs: 0, victories: 0 };
const DEFAULT_SETTINGS: Settings = { quality: null, volume: 0.7, muted: false, endless: false, showFps: false };

function safeGet(key: string): unknown {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function safeSet(key: string, value: unknown) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full / disabled: non-fatal */
  }
}

export function loadBest(): BestStats {
  const v = safeGet(BEST_KEY) as Partial<BestStats> | null;
  return { ...EMPTY_BEST, ...(v && typeof v === 'object' ? v : {}) };
}

/** Pure merge so it can be unit tested. */
export function mergeBest(prev: BestStats, run: RunStats, victory: boolean, countRun = true): BestStats {
  return {
    bestSector: Math.max(prev.bestSector, run.endless ? Math.min(run.sectorReached, 10) : run.sectorReached),
    bestScore: Math.max(prev.bestScore, run.score),
    bestKills: Math.max(prev.bestKills, run.kills),
    bestEndlessSector: run.endless ? Math.max(prev.bestEndlessSector, run.sectorReached) : prev.bestEndlessSector,
    runs: prev.runs + (countRun ? 1 : 0),
    victories: prev.victories + (victory ? 1 : 0),
  };
}

export function recordRun(run: RunStats, victory: boolean, countRun = true): BestStats {
  const next = mergeBest(loadBest(), run, victory, countRun);
  safeSet(BEST_KEY, next);
  return next;
}

export function loadSettings(): Settings {
  const v = safeGet(SETTINGS_KEY) as Partial<Settings> | null;
  return { ...DEFAULT_SETTINGS, ...(v && typeof v === 'object' ? v : {}) };
}

export function saveSettings(s: Settings) {
  safeSet(SETTINGS_KEY, s);
}
