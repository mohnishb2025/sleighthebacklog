import { NO_INPUT, type StepInput } from '../game/actions';
import { STEP_SECONDS } from '../game/loop';
import { createInitialState, type GameState } from '../game/state';
import { update } from '../game/update';

/** A fresh run from `seed`, already in the 'playing' status. */
export function playing(seed = 1, overrides: Partial<GameState> = {}): GameState {
  return { ...createInitialState(seed), status: 'playing', ...overrides };
}

export function stepN(state: GameState, frames: number, input: StepInput = NO_INPUT): GameState {
  let s = state;
  for (let i = 0; i < frames; i++) s = update(s, input, STEP_SECONDS);
  return s;
}

export function step(state: GameState, input: StepInput = NO_INPUT): GameState {
  return update(state, input, STEP_SECONDS);
}
