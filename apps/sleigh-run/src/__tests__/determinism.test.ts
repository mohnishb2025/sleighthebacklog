import { describe, expect, it } from 'vitest';
import { NO_INPUT, pressing, type StepInput } from '../game/actions';
import { STEP_SECONDS } from '../game/loop';
import { createInitialState, type GameState } from '../game/state';
import { update } from '../game/update';

function scriptedInput(i: number): StepInput {
  if (i === 400) return pressing('restart');
  if (i % 17 === 0) return pressing('flap');
  return NO_INPUT;
}

function run(seed: number, steps: number): GameState {
  let s = createInitialState(seed);
  for (let i = 0; i < steps; i++) s = update(s, scriptedInput(i), STEP_SECONDS);
  return s;
}

describe('determinism', () => {
  it('same seed plus same inputs gives an identical state after 600 steps', () => {
    const a = run(42, 600);
    const b = run(42, 600);
    expect(b).toEqual(a);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    // The run actually moved, so the comparison is not between two idle title screens.
    expect(a.distance).toBeGreaterThan(0);
  });

  it('a different seed gives a different world', () => {
    expect(createInitialState(42).roofs).not.toEqual(createInitialState(43).roofs);
  });

  it('state is plain JSON', () => {
    const s = run(42, 600);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  it('update does not mutate its input', () => {
    const s = createInitialState(5);
    const snapshot = JSON.stringify(s);
    update(s, pressing('flap'), STEP_SECONDS);
    expect(JSON.stringify(s)).toBe(snapshot);
  });
});
