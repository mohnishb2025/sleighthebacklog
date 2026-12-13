import type { StepInput } from '../actions';
import { overlaps, playerBox, presentBox } from '../geometry';
import type { GameState, Present } from '../state';

export const PRESENT_POINTS = 10;

/** Collects every present the sleigh touches: +10 each, and the present is removed. */
export function score(state: GameState, _input: StepInput, _dt: number): GameState {
  const box = playerBox(state.player);
  const kept: Present[] = [];
  let collected = 0;
  for (const present of state.presents) {
    if (overlaps(box, presentBox(present))) collected += 1;
    else kept.push(present);
  }
  if (collected === 0) return state;
  return { ...state, presents: kept, score: state.score + collected * PRESENT_POINTS };
}
