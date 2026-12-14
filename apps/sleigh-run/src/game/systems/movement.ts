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
 * The sleigh holds MAX_BOOSTS boost charges. A Space press outside the
 * 200 ms cooldown spends one for an upward impulse and records the height it
 * was given at (jumpY). With no charge left a press does nothing. Charges do
 * not come back with time: the sleigh is always airborne, so "landing" a jump
 * means falling back to the height of the last boost. That refills the
 * charges, so tapping once per return keeps the sleigh level, a second tap
 * near the top of a jump ("double boost") rescues a bad one, and a third does
 * nothing until the sleigh has come back down.
 */
export function movement(state: GameState, input: StepInput, dt: number): GameState {
  const dtMs = dt * 1000;
  const p = state.player;

  let cooldownMs = Math.max(0, p.cooldownMs - dtMs);
  // Twelve float steps of 1000/60 ms do not sum exactly to 200.
  if (cooldownMs < 1e-6) cooldownMs = 0;

  let boostsLeft = p.boostsLeft;
  let jumpY = p.jumpY;
  let vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY * dt);
  if (wasPressed(input, 'flap') && cooldownMs === 0 && boostsLeft > 0) {
    vy = FLAP_VELOCITY;
    cooldownMs = FLAP_COOLDOWN_MS;
    boostsLeft -= 1;
    jumpY = p.y;
  }

  let y = p.y + vy * dt;
  if (y < PLAYER_HALF_H) {
    y = PLAYER_HALF_H;
    vy = Math.max(0, vy);
  }

  // Landed: back down to the height of the last boost, so the jump is over.
  if (jumpY !== null && y >= jumpY) {
    boostsLeft = MAX_BOOSTS;
    jumpY = null;
  }

  const speed = Math.min(MAX_SPEED, state.speed + SPEED_GAIN * dt);
  const dx = speed * dt;

  return {
    ...state,
    speed,
    distance: state.distance + dx,
    elapsedMs: state.elapsedMs + dtMs,
    player: { ...p, y, vy, cooldownMs, boostsLeft, jumpY },
    roofs: state.roofs.map((r) => ({ ...r, x: r.x - dx })),
    presents: state.presents.map((pr) => ({ ...pr, x: pr.x - dx })),
    trees: state.trees.map((t) => ({ ...t, x: t.x - dx })),
    coals: state.coals.map((c) => ({ ...c, x: c.x - dx })),
  };
}
