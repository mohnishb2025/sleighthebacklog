/** Abstract game actions. Keys are mapped to these in src/input.ts. */
export type Action = 'flap' | 'restart' | 'pause';

/** Input for one fixed update. */
export interface StepInput {
  /** Actions whose key went down since the previous update (edges). */
  pressed: readonly Action[];
  /** Actions whose key is down during this update. */
  held: readonly Action[];
}

export const NO_INPUT: StepInput = { pressed: [], held: [] };

export function wasPressed(input: StepInput, action: Action): boolean {
  return input.pressed.includes(action);
}

export function isHeld(input: StepInput, action: Action): boolean {
  return input.held.includes(action);
}

/** Convenience for tests: an input where the given actions were just pressed. */
export function pressing(...actions: Action[]): StepInput {
  return { pressed: actions, held: actions };
}
