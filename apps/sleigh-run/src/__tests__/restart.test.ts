import { describe, expect, it } from 'vitest';
import { pressing } from '../game/actions';
import { createInitialState } from '../game/state';
import { playing, step, stepN } from './helpers';

describe('restart', () => {
  it('R resets the state to a fresh run with the same seed', () => {
    const over = stepN({ ...playing(7), roofs: [], score: 50 }, 240);
    expect(over.status).toBe('gameover');
    expect(over.tick).toBeGreaterThan(0);

    const restarted = step(over, pressing('restart'));
    expect(restarted).toEqual({ ...createInitialState(7), status: 'playing' });
    expect(restarted.score).toBe(0);
    expect(restarted.tick).toBe(0);
    expect(restarted.player.vy).toBe(0);
  });

  it('R also restarts mid-run', () => {
    const mid = stepN(playing(3), 20, pressing('flap'));
    const restarted = step(mid, pressing('restart'));
    expect(restarted).toEqual({ ...createInitialState(3), status: 'playing' });
  });

  it('R does nothing on the title screen', () => {
    const title = createInitialState(3);
    const s = step(title, pressing('restart'));
    expect(s.status).toBe('title');
  });
});
