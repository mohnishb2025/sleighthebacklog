import type { StepInput } from '../actions';
import { HEIGHT, WIDTH } from '../constants';
import { createRng } from '../rng';
import type { GameState, Snow, Snowflake } from '../state';

export const SNOW_COUNT = 180;
/** Wind pushes flakes left, a little, so the sky feels like it moves with the sleigh. */
export const SNOW_WIND = -18;

/**
 * Builds the starting snowfield. Uses its own generator derived from the seed so
 * the world's rngState (and therefore the roof layout) is unaffected.
 */
export function createSnow(seed: number): Snow {
  const rng = createRng((seed ^ 0x5a0f1a4e) | 0);
  const flakes: Snowflake[] = [];
  for (let i = 0; i < SNOW_COUNT; i++) {
    const r = rng.range(0.8, 2.6);
    flakes.push({
      x: rng.range(0, WIDTH),
      y: rng.range(0, HEIGHT),
      r,
      // Bigger flakes are "closer" and fall faster.
      vy: 22 + r * 18 + rng.range(0, 12),
      phase: rng.range(0, Math.PI * 2),
    });
  }
  return { count: flakes.length, flakes };
}

/** Moves every flake down with a gentle sway and wraps it around the screen edges. */
export function snowfall(state: GameState, _input: StepInput, dt: number): GameState {
  const t = state.tick / 60;
  const flakes = state.fx.snow.flakes.map((f) => {
    const sway = Math.sin(f.phase + t * 1.3) * 14;
    let x = f.x + (SNOW_WIND + sway) * dt;
    let y = f.y + f.vy * dt;
    if (y > HEIGHT + f.r) y -= HEIGHT + 2 * f.r;
    if (x < -f.r) x += WIDTH + 2 * f.r;
    else if (x > WIDTH + f.r) x -= WIDTH + 2 * f.r;
    return { ...f, x, y };
  });
  return { ...state, fx: { ...state.fx, snow: { count: flakes.length, flakes } } };
}
