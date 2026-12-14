import type { StepInput } from '../actions';
import { SLED_INTERVAL_MS, SLED_MAX_Y, SLED_MIN_Y, SLED_SPEED, SLED_WIDTH, WIDTH } from '../constants';
import { createRng } from '../rng';
import type { GameState, Sled } from '../state';

/**
 * Height of the n-th sled of a run. Derived from the seed and the sled number rather than
 * rngState, so the sled never changes how the world is generated.
 */
export function sledY(seed: number, n: number): number {
  return Math.round(createRng(seed + n * 7919).range(SLED_MIN_Y, SLED_MAX_Y));
}

/** The n-th sled of a run, just entering at the right edge. */
export function launchSled(seed: number, n: number): Sled {
  return { active: true, x: WIDTH, y: sledY(seed, n), vx: -SLED_SPEED, cooldownMs: 0, count: n };
}

/**
 * Flies the sled right to left at a constant speed, so it moves the same distance every
 * update and keeps its height. Once it leaves the screen the next one follows after
 * SLED_INTERVAL_MS. Purely decorative: it has no hitbox.
 */
export function sled(state: GameState, _input: StepInput, dt: number): GameState {
  const s = state.sled;

  if (s.active) {
    const x = s.x + s.vx * dt;
    const next: Sled = x < -SLED_WIDTH / 2 ? { ...s, active: false, x, cooldownMs: SLED_INTERVAL_MS } : { ...s, x };
    return { ...state, sled: next };
  }

  const cooldownMs = s.cooldownMs - dt * 1000;
  // Float steps of 1000/60 ms do not sum exactly to the interval.
  if (cooldownMs > 1e-6) return { ...state, sled: { ...s, cooldownMs } };
  return { ...state, sled: launchSled(state.seed, s.count + 1) };
}
