import type { StepInput } from '../actions';
import { HEIGHT, WIDTH } from '../constants';
import { createRng } from '../rng';
import type { GameState, Snow, SnowFlake } from '../state';

export const SNOW_COUNT = 220;

/** Flakes fall a little past the edges before wrapping so they never pop in view. */
const MARGIN = 8;

/**
 * Initial snowfall. Uses its own generator derived from the seed so the
 * gameplay stream in GameState.rngState is left untouched.
 */
export function createSnow(seed: number, count = SNOW_COUNT): Snow {
  const rng = createRng((seed ^ 0x5a0f411) | 0);
  const flakes: SnowFlake[] = [];
  for (let i = 0; i < count; i++) {
    const size = rng.range(0.8, 2.8);
    flakes.push({
      x: rng.range(0, WIDTH),
      y: rng.range(0, HEIGHT),
      r: size,
      // Bigger flakes are closer, so they fall faster.
      vy: 18 + size * 14 + rng.range(0, 12),
      sway: rng.range(6, 18),
      phase: rng.range(0, Math.PI * 2),
    });
  }
  return { count: flakes.length, flakes };
}

function wrap(v: number, max: number): number {
  const span = max + MARGIN * 2;
  return ((((v + MARGIN) % span) + span) % span) - MARGIN;
}

/** Snow drifts down and wraps around the screen while playing. */
export function snow(state: GameState, _input: StepInput, dt: number): GameState {
  const t = state.tick * dt;
  const flakes = state.fx.snow.flakes.map((f) => ({
    ...f,
    x: wrap(f.x + Math.sin(t * 0.8 + f.phase) * f.sway * dt - state.speed * 0.04 * dt, WIDTH),
    y: wrap(f.y + f.vy * dt, HEIGHT),
  }));
  return { ...state, fx: { ...state.fx, snow: { count: flakes.length, flakes } } };
}
