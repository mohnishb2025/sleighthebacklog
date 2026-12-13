import { describe, expect, it } from 'vitest';
import { actionForKey, createInputController } from '../input';

describe('input', () => {
  it('maps keys to actions', () => {
    expect(actionForKey('Space')).toBe('flap');
    expect(actionForKey(' ')).toBe('flap');
    expect(actionForKey('KeyR')).toBe('restart');
    expect(actionForKey('r')).toBe('restart');
    expect(actionForKey('Escape')).toBeUndefined();
    expect(actionForKey('toString')).toBeUndefined();
  });

  it('a scripted hold presses on the first step and stays held for the given steps', () => {
    const input = createInputController();
    input.hold('flap', 3);
    expect(input.next()).toEqual({ pressed: ['flap'], held: ['flap'] });
    expect(input.next()).toEqual({ pressed: [], held: ['flap'] });
    expect(input.next()).toEqual({ pressed: [], held: ['flap'] });
    expect(input.next()).toEqual({ pressed: [], held: [] });
  });

  it('holding an already held key does not press it again', () => {
    const input = createInputController();
    input.hold('flap', 2);
    input.next();
    input.hold('flap', 2);
    expect(input.next().pressed).toEqual([]);
  });

  it('a quick keyboard tap between steps still counts as a press', () => {
    const input = createInputController();
    input.keyDown('flap');
    input.keyUp('flap');
    expect(input.next().pressed).toEqual(['flap']);
    expect(input.next()).toEqual({ pressed: [], held: [] });
  });
});
