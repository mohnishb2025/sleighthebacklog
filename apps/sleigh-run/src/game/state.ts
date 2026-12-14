import { BASE_SPEED, GROUND_Y, MAX_BOOSTS, PLAYER_START_Y, PLAYER_X } from './constants';
import { seedToRngState } from './rng';
import { launchSled } from './systems/sled';
import { createSnow } from './systems/snow';
import { fillWorld } from './systems/spawn';
import { createStars } from './systems/stars';

export type GameStatus = 'title' | 'playing' | 'gameover';

export interface Player {
  /** Centre of the sleigh. x never changes during a run. */
  x: number;
  y: number;
  /** Vertical velocity in px/s, positive is down. */
  vy: number;
  /** Time left before Space can give another impulse, ms. */
  cooldownMs: number;
  /**
   * Boost charges left in the current jump, MAX_BOOSTS at most. Each impulse spends one; with none left
   * Space does nothing. They do not come back with time, only when the sleigh lands the jump (see jumpY)
   * or the run restarts.
   */
  boostsLeft: number;
  /**
   * y the last impulse was given at, or null while boostsLeft is full. The sleigh is always airborne,
   * so "landing" means falling back to this height or below: that refills boostsLeft and clears jumpY.
   */
  jumpY: number | null;
}

export interface Chimney {
  /** Distance from the roof's left edge. */
  offset: number;
  width: number;
  height: number;
}

/** A Christmas tree planted on the ground in a gap between two roofs. Visual only, no collision. */
export interface Tree {
  id: number;
  /** Left edge, canvas px. Scrolls with the world. */
  x: number;
  /** Top of the tip, canvas px (y + height === baseY). */
  y: number;
  width: number;
  /** Trunk base to tip, px. */
  height: number;
  /** Bottom of the trunk, canvas px. Always equals groundY. */
  baseY: number;
  /** Foliage colour, a green. */
  color: string;
  /** True when the trunk base rests on the ground (baseY === groundY). */
  planted: boolean;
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

export interface SnowFlake {
  x: number;
  y: number;
  /** Radius in px. */
  r: number;
  /** Fall speed in px/s. */
  vy: number;
  /** Side-to-side drift amplitude in px/s. */
  sway: number;
  phase: number;
}

export interface Snow {
  /** Number of snow particles; always equals flakes.length. */
  count: number;
  flakes: SnowFlake[];
}

export type CoalPhase = 'idle' | 'warning' | 'firing';

/** A lump of coal floating in the sky above a roof. Touching it ends the run; now and then it fires a beam across the screen. */
export interface Coal {
  id: number;
  /** Centre, canvas px. Scrolls with the world. */
  x: number;
  y: number;
  /** Half-size of the square hitbox, px. */
  radius: number;
  /**
   * idle: a harmless ember. warning: glowing, about to fire (the warning animation).
   * firing: a fire beam spans the whole screen width at y; touching it ends the run.
   */
  phase: CoalPhase;
  /** ms left in the current phase. While idle it only counts down when the coal is on screen. */
  phaseMs: number;
  /** Warning progress, 0..1: 0 while idle, rises through the warning, 1 while firing. */
  charge: number;
  /** How many beams this coal has fired. */
  fired: number;
}

/** Why the last run ended. */
export type GameoverReason = 'roof' | 'fell' | 'coal' | 'fire';
/** A sled that zooms past in the sky, right to left. Decorative: it has no hitbox. */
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

/** A small star in the night sky. It never moves; only its brightness changes. */
export interface Star {
  id: number;
  /** Centre, canvas px. */
  x: number;
  y: number;
  /** px. */
  radius: number;
  /** Position in the twinkle cycle, radians in [0, 2π). */
  phase: number;
  /** Twinkle rate, rad/s. */
  speed: number;
  /** Current opacity, 0..1. Follows a sine of `phase`. */
  brightness: number;
}

/** Visual effect state. */
export interface Fx {
  snow: Snow;
  /** The star field. Twinkles on every screen; only a game pause freezes it. */
  stars: Star[];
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
  /** Next id for spawned roofs, presents, trees and coals. */
  nextId: number;
  /** y of the ground line (the canvas bottom, where the roofs also stand); trees are planted on it. */
  groundY: number;
  player: Player;
  roofs: Roof[];
  presents: Present[];
  /** Christmas trees on the ground, one in each gap between roofs. */
  trees: Tree[];
  /** Coals floating above the roofs. Deadly to touch; each one fires a screen-wide beam now and then. */
  coals: Coal[];
  /** What ended the run; null while it has not ended. */
  gameoverReason: GameoverReason | null;
  /** The background sled. On screen from the start; moves only while playing. */
  sled: Sled;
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
    groundY: GROUND_Y,
    player: { x: PLAYER_X, y: PLAYER_START_Y, vy: 0, cooldownMs: 0, boostsLeft: MAX_BOOSTS, jumpY: null },
    // A long, low first roof under the sleigh so every run starts fair.
    roofs: [
      {
        id: 0, x: -40, width: 560, height: 90,
        chimney: { offset: 380, width: 24, height: 30 },
      },
    ],
    presents: [],
    trees: [],
    coals: [],
    gameoverReason: null,
    settings: { reducedMotion: false },
    sled: launchSled(seed, 1),
    fx: { snow: createSnow(seed), stars: createStars(seed) },
    ui: { overlay: null, buttons: [] },
  };
  return fillWorld(base);
}
