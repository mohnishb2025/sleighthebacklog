import type { StepInput } from '../actions';
import {
  STAR_BRIGHTNESS,
  STAR_COUNT,
  STAR_MAX_RADIUS,
  STAR_MAX_SPEED,
  STAR_MAX_Y,
  STAR_MIN_RADIUS,
  STAR_MIN_SPEED,
  STAR_TWINKLE,
  WIDTH,
} from '../constants';
import { createRng } from '../rng';
import type { GameState, Star } from '../state';

const TAU = Math.PI * 2;

/** Brightness of a star at a point in its twinkle cycle. */
export function starBrightness(phase: number): number {
  return STAR_BRIGHTNESS + STAR_TWINKLE * Math.sin(phase);
}

/**
 * The star field of a run. Derived from the seed rather than rngState, so the stars never
 * change how the world is generated.
 */
export function createStars(seed: number): Star[] {
  const rng = createRng(seed ^ 0x57a125);
  const stars: Star[] = [];
  for (let id = 0; id < STAR_COUNT; id++) {
    const x = rng.range(0, WIDTH);
    const y = rng.range(0, STAR_MAX_Y);
    const radius = rng.range(STAR_MIN_RADIUS, STAR_MAX_RADIUS);
    const phase = rng.range(0, TAU);
    const speed = rng.range(STAR_MIN_SPEED, STAR_MAX_SPEED);
    stars.push({ id, x, y, radius, phase, speed, brightness: starBrightness(phase) });
  }
  return stars;
}

/**
 * Twinkles the stars: each one moves along its own slow sine cycle, so its brightness
 * drifts up and down a little every update. Stars never move and are never added or removed.
 */
export function stars(state: GameState, _input: StepInput, dt: number): GameState {
  const twinkled = state.fx.stars.map((s) => {
    const phase = (s.phase + s.speed * dt) % TAU;
    return { ...s, phase, brightness: starBrightness(phase) };
  });
  return { ...state, fx: { ...state.fx, stars: twinkled } };
}
