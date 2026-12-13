import type { StepInput } from '../actions';
import { HEIGHT } from '../constants';
import { overlaps, playerBox, roofBox } from '../geometry';
import type { GameState } from '../state';

/** Ends the run when the sleigh hits a roof or falls below the canvas. */
export function collisions(state: GameState, _input: StepInput, _dt: number): GameState {
  const box = playerBox(state.player);
  const fell = box.bottom > HEIGHT;
  const hitRoof = state.roofs.some((r) => overlaps(box, roofBox(r)));
  if (!fell && !hitRoof) return state;
  return { ...state, status: 'gameover' };
}
