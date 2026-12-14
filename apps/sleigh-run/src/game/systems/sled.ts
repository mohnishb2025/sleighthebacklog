import type { StepInput } from '../actions';
import {
  SLED_INTERVAL_MS,
  SLED_MAX_Y,
  SLED_MIN_Y,
  SLED_SPEED,
  SLED_WIDTH,
  WIDTH,
} from '../constants';
import { createRng } from '../rng';
import type { GameState } from '../state';

/**
 * Sends a sled flying right to left across the sky at a constant speed, so it moves
 * the same distance every update. Purely visual: it has no hitbox. Its height comes
 * from the seed and the sled count, not from rngState, so it never changes the world.
 */
export function sled(state: GameState, _input: StepInput, dt: number): GameState {
  const s = state.fx.sled;

  if (s.active) {
    const x = s.x + s.vx * dt;
    const gone = x < -SLED_WIDTH;
    const next = gone
      ? { ...s, active: false, x, cooldownMs: SLED_INTERVAL_MS }
      : { ...s, x };
    return { ...state, fx: { ...state.fx, sled: next } };
  }

  const cooldownMs = s.cooldownMs - dt * 1000;
  if (cooldownMs > 1e-6) {
    return { ...state, fx: { ...state.fx, sled: { ...s, cooldownMs } } };
  }

  const rng = createRng(state.seed + (s.count + 1) * 7919);
  const launched = {
    active: true,
    x: WIDTH + SLED_WIDTH,
    y: Math.round(rng.range(SLED_MIN_Y, SLED_MAX_Y)),
    vx: -SLED_SPEED,
    cooldownMs: 0,
    count: s.count + 1,
  };
  return { ...state, fx: { ...state.fx, sled: launched } };
}
