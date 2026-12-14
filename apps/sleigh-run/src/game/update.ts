import { wasPressed, type StepInput } from './actions';
import { createInitialState, type GameState } from './state';
import { coals } from './systems/coals';
import { collisions } from './systems/collisions';
import { movement } from './systems/movement';
import { score } from './systems/score';
import { sled } from './systems/sled';
import { snow } from './systems/snow';
import { spawn } from './systems/spawn';
import { stars } from './systems/stars';

/** Restart: a fresh run with the same seed, already flying. */
export function restart(state: GameState): GameState {
  return { ...createInitialState(state.seed), status: 'playing' };
}

/**
 * One fixed update. Pure: returns a new state and never mutates `state`.
 * dt is in seconds (the loop always passes 1/60).
 */
export function update(state: GameState, input: StepInput, dt: number): GameState {
  if (state.status !== 'title' && wasPressed(input, 'restart')) return restart(state);

  let next: GameState = { ...state, tick: state.tick + 1 };

  if (next.status === 'title') {
    if (!wasPressed(input, 'flap')) return stars(next, input, dt);
    next = { ...next, status: 'playing' };
  }

  // Esc toggles game-level pause; it takes effect the same step it is pressed,
  // so a paused step runs no gameplay systems and a resumed step runs them right away.
  if (next.status === 'playing' && wasPressed(input, 'pause')) {
    next = { ...next, paused: !next.paused };
  }

  // Update UI state to reflect pause overlay
  if (next.paused && next.status === 'playing') {
    next = { ...next, ui: { overlay: 'pause', buttons: ['Resume', 'Restart'] } };
  } else {
    next = { ...next, ui: { overlay: null, buttons: [] } };
  }

  if (next.paused) return next;

  // The sky is ambient: it keeps twinkling on the title and game-over screens.
  next = stars(next, input, dt);
  if (next.status !== 'playing') return next;

  next = movement(next, input, dt);
  next = spawn(next, input, dt);
  next = coals(next, input, dt);
  next = score(next, input, dt);
  next = collisions(next, input, dt);
  next = sled(next, input, dt);
  next = snow(next, input, dt);
  return next;
}
