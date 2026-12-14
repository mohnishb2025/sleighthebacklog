import type { StepInput } from '../actions';
import { HEIGHT } from '../constants';
import { coalBox, fireBeamBox, overlaps, playerBox, roofBox } from '../geometry';
import type { GameoverReason, GameState } from '../state';

/** Ends the run when the sleigh hits a roof, falls below the canvas, touches a coal or crosses a fire beam. */
export function collisions(state: GameState, _input: StepInput, _dt: number): GameState {
  const box = playerBox(state.player);
  let reason: GameoverReason | null = null;
  if (box.bottom > HEIGHT) reason = 'fell';
  else if (state.roofs.some((r) => overlaps(box, roofBox(r)))) reason = 'roof';
  else if (state.coals.some((c) => overlaps(box, coalBox(c)))) reason = 'coal';
  else if (state.coals.some((c) => c.phase === 'firing' && overlaps(box, fireBeamBox(c)))) reason = 'fire';
  if (reason === null) return state;
  return { ...state, status: 'gameover', gameoverReason: reason };
}
