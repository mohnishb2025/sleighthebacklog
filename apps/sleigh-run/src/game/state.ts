import { BASE_SPEED, PLAYER_START_Y, PLAYER_X, SLED_FIRST_DELAY_MS } from './constants';
import { seedToRngState } from './rng';
import { fillWorld } from './systems/spawn';

export type GameStatus = 'title' | 'playing' | 'gameover';

export interface Player {
  /** Centre of the sleigh. x never changes during a run. */
  x: number;
  y: number;
  /** Vertical velocity in px/s, positive is down. */
  vy: number;
  /** Time left before another impulse is allowed. */
  cooldownMs: number;
}

export interface Chimney {
  /** Distance from the roof's left edge. */
  offset: number;
  width: number;
  height: number;
}

export interface Roof {
  id: number;
  /** Left edge. */
  x: number;
  width: number;
  /** Height above the bottom of the canvas; the roof top is at HEIGHT - height. */
  height: number;
  /** Visual only for now. */
  chimney: Chimney | null;
}

export interface Present {
  id: number;
  /** Centre. */
  x: number;
  y: number;
}

export interface Settings {
  reducedMotion: boolean;
}

export interface Sled {
  /** True while the sled is on screen. */
  active: boolean;
  /** Centre. Moves left at a constant speed while active. */
  x: number;
  y: number;
  /** Horizontal velocity in px/s, negative is left. */
  vx: number;
  /** Time left before the next sled appears; only counts down while none is active. */
  cooldownMs: number;
  /** How many sleds have appeared this run. */
  count: number;
}

/** Visual effect state. */
export interface Fx {
  sled: Sled;
}

/** UI overlay state. */
export interface Ui {
  /** The active overlay, or null if none. */
  overlay: 'pause' | null;
  /** Buttons visible in the current overlay. */
  buttons: string[];
}

/**
 * The whole game state. Plain JSON only: no class instances, no functions,
 * no Map/Set, so window.__game.state() can deep-copy it with JSON.
 */
export interface GameState {
  /** Fixed updates since the run was created (60 per second). */
  tick: number;
  status: GameStatus;
  /** Game-level pause. Always false in the base game. */
  paused: boolean;
  score: number;
  /** World scroll speed in px/s. */
  speed: number;
  /** World distance scrolled this run, px. */
  distance: number;
  /** Time spent in the 'playing' status, ms. */
  elapsedMs: number;
  /** Seed the run was created from; R restarts with the same seed. */
  seed: number;
  rngState: number;
  /** Next id for spawned roofs and presents. */
  nextId: number;
  player: Player;
  roofs: Roof[];
  presents: Present[];
  settings: Settings;
  fx: Fx;
  ui: Ui;
}

export function createInitialState(seed: number): GameState {
  const base: GameState = {
    tick: 0,
    status: 'title',
    paused: false,
    score: 0,
    speed: BASE_SPEED,
    distance: 0,
    elapsedMs: 0,
    seed,
    rngState: seedToRngState(seed),
    nextId: 1,
    player: { x: PLAYER_X, y: PLAYER_START_Y, vy: 0, cooldownMs: 0 },
    // A long, low first roof under the sleigh so every run starts fair.
    roofs: [{ id: 0, x: -40, width: 560, height: 90, chimney: { offset: 380, width: 24, height: 30 } }],
    presents: [],
    settings: { reducedMotion: false },
    fx: { sled: { active: false, x: 0, y: 0, vx: 0, cooldownMs: SLED_FIRST_DELAY_MS, count: 0 } },
    ui: { overlay: null, buttons: [] },
  };
  return fillWorld(base);
}
