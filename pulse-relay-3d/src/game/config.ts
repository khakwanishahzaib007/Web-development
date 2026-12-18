/** Shared simulation constants. Units are world units (metres-ish) and seconds. */
export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.05;
export const MAX_STEPS_PER_FRAME = 5;
export const HITSTOP_TIME_SCALE = 0.08;

export const CELL = 2;
export const GRID_HALF = 6;
export const DECK_RADIUS = 13.4;
export const CORE_RADIUS = 3.2;
export const CORE_CELL_RADIUS = 3.0;
export const SPAWN_RADIUS = 26;
export const BEAM_Y = 1.15;
export const BEAM_HIT_ALTITUDE = 2.45;
export const BEAM_HIT_WIDTH = 0.65;

export const TOTAL_SECTORS = 10;

export const CORE_MAX = 100;
export const START_SCRAP = 125;
export const BASE_BEAM_POWER = 10;
export const BEAM_DPS_PER_POWER = 1.6;
export const MIN_BEAM_POWER = 0.6;
export const MAX_BEAM_DEPTH = 24;
export const MAX_SEGMENTS = 160;
export const DEFLECTOR_EFFICIENCY = 0.95;
export const ARC_PASS_EFFICIENCY = 0.8;

export const TOWER_CAPACITY = 40;
export const TOWER_SHOT_COST = 5;
export const TOWER_INTERVAL = 0.42;
export const TOWER_RANGE = 12;
export const TOWER_HEAD_Y = 2.3;
export const BOLT_DAMAGE = 9;
export const BOLT_SPEED = 26;
export const CHAIN_RANGE = 5;
export const RICOCHET_RANGE = 7;
export const RICOCHET_FALLOFF = 0.75;

export const ARC_NODE_RANGE = 4.5;
export const ARC_NODE_INTERVAL = 0.55;
export const ARC_NODE_DAMAGE_PER_POWER = 0.9;
export const RELAY_HEAD_Y = 1.8;

export const PULSE_MAX = 100;
export const PULSE_RATE = 5;
export const PULSE_PER_KILL = 2.5;
export const PULSE_RADIUS = 5;
export const PULSE_DAMAGE = 45;
export const PULSE_KNOCKBACK = 7;
export const RETICLE_SPEED = 15;
export const RETICLE_LIMIT = 17;

export const SHIELD_AURA_RADIUS = 3.5;
export const SHIELD_AURA_REDUCTION = 0.35;
export const SHIELD_REGEN_DELAY = 2.2;
export const SHIELD_REGEN_RATE = 0.18; // fraction of max per second

export const MAX_RELAYS = 40;

/** Scrap sink: per-tower overclock tiers. */
export const TOWER_UPGRADE_COSTS = [60, 95, 140, 200, 270];
export const TOWER_MAX_LEVEL = TOWER_UPGRADE_COSTS.length;
export const TOWER_LEVEL_DAMAGE = 0.35;
export const TOWER_LEVEL_INTERVAL = 0.93;
export const TOWER_LEVEL_RANGE = 0.05;
