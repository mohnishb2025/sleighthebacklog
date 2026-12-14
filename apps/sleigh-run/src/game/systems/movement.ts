import { wasPressed, type StepInput } from '../actions';
import {
  FLAP_COOLDOWN_MS,
  FLAP_VELOCITY,
  GRAVITY,
  MAX_BOOSTS,
  MAX_FALL_SPEED,
  MAX_SPEED,
  PLAYER_HALF_H,
  SPEED_GAIN,
} from '../constants';
import type { GameState } from '../state';

/**
 * Gravity, the Space boost and world scrolling. dt is in seconds.
 *
 * The sleigh holds up to MAX_BOOSTS boost charges. Each Space press that
 * finds a charge available spends it for an upward impulse, so two presses
 * in quick succession ("double boost") both work, letting the player
 * recover from a bad jump. A spent charge regenerates after FLAP_COOLDOWN_MS
 * of game time, so steady single taps (no faster than one per cooldown
 * window) can still fly indefinitely, same as before this feature.
 */
export function movement(state: GameState, input: StepInput, dt: number): GameState {
  const dtMs = dt * 1000;
  const p = state.player;

  let boostsLeft = p.boostsLeft;
  let cooldownMs = p.cooldownMs;
  if (boostsLeft < MAX_BOOSTS) {
    cooldownMs -= dtMs;
    // Float steps of 1000/60 ms do not sum exactly to 0.
    if (cooldownMs < 1e-6) {
      boostsLeft += 1;
      cooldownMs = boostsLeft < MAX_BOOSTS ? FLAP_COOLDOWN_MS : 0;
    }
  } else {
    cooldownMs = 0;
  }

  let vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY * dt);
  if (wasPressed(input, 'flap') && boostsLeft > 0) {
    vy = FLAP_VELOCITY;
    boostsLeft -= 1;
    if (cooldownMs === 0) cooldownMs = FLAP_COOLDOWN_MS;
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
    player: { ...p, y, vy, cooldownMs, boostsLeft },
    roofs: state.roofs.map((r) => ({ ...r, x: r.x - dx })),
    presents: state.presents.map((pr) => ({ ...pr, x: pr.x - dx })),
  };
}
