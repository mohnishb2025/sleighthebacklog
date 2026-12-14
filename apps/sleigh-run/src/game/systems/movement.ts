import { wasPressed, type StepInput } from '../actions';
import {
  FLAP_COOLDOWN_MS,
  FLAP_VELOCITY,
  GRAVITY,
  MAX_FALL_SPEED,
  MAX_SPEED,
  PLAYER_HALF_H,
  SPEED_GAIN,
} from '../constants';
import type { GameState } from '../state';

/** Gravity, the Space impulse with its cooldown, and world scrolling. dt is in seconds. */
export function movement(state: GameState, input: StepInput, dt: number): GameState {
  const dtMs = dt * 1000;
  const p = state.player;

  let cooldownMs = p.cooldownMs - dtMs;
  // Float steps of 1000/60 ms do not sum exactly to 200 ms.
  if (cooldownMs < 1e-6) cooldownMs = 0;

  let vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY * dt);
  if (wasPressed(input, 'flap') && cooldownMs === 0) {
    vy = FLAP_VELOCITY;
    cooldownMs = FLAP_COOLDOWN_MS;
  }

  let y = p.y + vy * dt;
  if (y < PLAYER_HALF_H) {
    y = PLAYER_HALF_H;
    vy = Math.max(0, vy);
  }

  const speed = Math.min(MAX_SPEED, state.speed + SPEED_GAIN * dt);
  const dx = speed * dt;

  return {
    ...state,
    speed,
    distance: state.distance + dx,
    elapsedMs: state.elapsedMs + dtMs,
    player: { ...p, y, vy, cooldownMs },
    roofs: state.roofs.map((r) => ({ ...r, x: r.x - dx })),
    presents: state.presents.map((pr) => ({ ...pr, x: pr.x - dx })),
    trees: state.trees.map((t) => ({ ...t, x: t.x - dx })),
    coals: state.coals.map((c) => ({ ...c, x: c.x - dx })),
  };
}
