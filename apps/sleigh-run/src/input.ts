import type { Action, StepInput } from './game/actions';

/**
 * Key bindings. Lookups try KeyboardEvent.code first, then KeyboardEvent.key,
 * so both 'Space' and ' ' (or 'KeyR' and 'r') work, including in
 * window.__game.press().
 */
export const KEY_BINDINGS: Readonly<Record<string, Action>> = {
  Space: 'flap',
  ' ': 'flap',
  Spacebar: 'flap',
  KeyR: 'restart',
  r: 'restart',
  R: 'restart',
  Escape: 'pause',
};

export function actionForKey(key: string): Action | undefined {
  return Object.hasOwn(KEY_BINDINGS, key) ? KEY_BINDINGS[key] : undefined;
}

export interface InputController {
  keyDown(action: Action): void;
  keyUp(action: Action): void;
  /** Holds an action for `steps` fixed updates, starting with the next one (scripted input). */
  hold(action: Action, steps: number): void;
  /** Releases everything and drops pending presses. */
  clear(): void;
  /** Input for the next fixed update. Consumes pending presses. */
  next(): StepInput;
}

export function createInputController(): InputController {
  const keyboardHeld = new Set<Action>();
  const scriptedHeld = new Map<Action, number>();
  const pending = new Set<Action>();

  const held = (a: Action): boolean => keyboardHeld.has(a) || scriptedHeld.has(a);

  return {
    keyDown(action) {
      if (!held(action)) pending.add(action);
      keyboardHeld.add(action);
    },
    keyUp(action) {
      keyboardHeld.delete(action);
    },
    hold(action, steps) {
      if (steps < 1) return;
      if (!held(action)) pending.add(action);
      scriptedHeld.set(action, Math.max(scriptedHeld.get(action) ?? 0, steps));
    },
    clear() {
      keyboardHeld.clear();
      scriptedHeld.clear();
      pending.clear();
    },
    next() {
      const pressed = [...pending];
      pending.clear();
      const heldNow = new Set<Action>([...keyboardHeld, ...scriptedHeld.keys(), ...pressed]);
      for (const [action, left] of scriptedHeld) {
        if (left <= 1) scriptedHeld.delete(action);
        else scriptedHeld.set(action, left - 1);
      }
      return { pressed, held: [...heldNow] };
    },
  };
}

/** Wires real keyboard events to the controller. Returns a function that detaches them. */
export function attachKeyboard(target: Window, input: InputController): () => void {
  const lookup = (e: KeyboardEvent): Action | undefined => actionForKey(e.code) ?? actionForKey(e.key);
  const down = (e: KeyboardEvent): void => {
    const action = lookup(e);
    if (!action) return;
    e.preventDefault();
    input.keyDown(action);
  };
  const up = (e: KeyboardEvent): void => {
    const action = lookup(e);
    if (!action) return;
    e.preventDefault();
    input.keyUp(action);
  };
  const blur = (): void => {
    for (const action of new Set(Object.values(KEY_BINDINGS))) input.keyUp(action);
  };
  target.addEventListener('keydown', down);
  target.addEventListener('keyup', up);
  target.addEventListener('blur', blur);
  return () => {
    target.removeEventListener('keydown', down);
    target.removeEventListener('keyup', up);
    target.removeEventListener('blur', blur);
  };
}
