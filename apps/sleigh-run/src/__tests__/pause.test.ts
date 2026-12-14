import { describe, expect, it } from 'vitest';
import { pressing } from '../game/actions';
import { render } from '../game/systems/render';
import { playing, step, stepN } from './helpers';

/**
 * Minimal fake CanvasRenderingContext2D: every drawing method is a no-op,
 * property assignments are stored but ignored, and fillText calls are
 * recorded so tests can check what text the overlay drew.
 */
function createFakeCtx(): { ctx: CanvasRenderingContext2D; texts: string[] } {
  const texts: string[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get(obj, prop: string) {
      if (prop === 'fillText') return (text: string) => texts.push(text);
      if (prop === 'createLinearGradient') return () => ({ addColorStop: () => {} });
      if (prop in obj) return obj[prop];
      return () => {};
    },
    set(obj, prop: string, value) {
      obj[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, texts };
}

describe('pause menu', () => {
  it('Esc pauses within one frame, and no gameplay systems run while paused', () => {
    const start = stepN(playing(1), 10); // sleigh already falling
    const paused = step(start, pressing('pause'));

    expect(paused.status).toBe('playing');
    expect(paused.paused).toBe(true);
    expect(paused.ui.overlay).toBe('pause');
    expect(paused.ui.buttons).toEqual(['Resume', 'Restart']);
    // Gravity did not act on the step that paused.
    expect(paused.player.y).toBe(start.player.y);
    expect(paused.player.vy).toBe(start.player.vy);

    // Further steps (even with flap held) do not move the world while paused.
    const stillPaused = stepN(paused, 20, pressing('flap'));
    expect(stillPaused.paused).toBe(true);
    expect(stillPaused.ui.overlay).toBe('pause');
    expect(stillPaused.ui.buttons).toEqual(['Resume', 'Restart']);
    expect(stillPaused.player.y).toBe(start.player.y);
    expect(stillPaused.distance).toBe(start.distance);
  });

  it('an overlay with Resume and Restart is visible while paused', () => {
    const state = { ...stepN(playing(1), 10), paused: true };
    const { ctx, texts } = createFakeCtx();
    render(ctx, state);
    expect(texts.some((t) => t.includes('Resume'))).toBe(true);
    expect(texts.some((t) => t.includes('Restart'))).toBe(true);
  });

  it('Esc resumes play, and gameplay continues from where it left off', () => {
    const start = stepN(playing(1), 10);
    const paused = step(start, pressing('pause'));
    expect(paused.paused).toBe(true);
    expect(paused.ui.overlay).toBe('pause');

    const resumed = step(paused, pressing('pause'));
    expect(resumed.paused).toBe(false);
    expect(resumed.status).toBe('playing');
    expect(resumed.ui.overlay).toBe(null);
    expect(resumed.ui.buttons).toEqual([]);
    // Resuming runs gameplay again the same step.
    expect(resumed.player.y).toBeGreaterThan(paused.player.y);

    const later = stepN(resumed, 10);
    expect(later.player.y).toBeGreaterThan(resumed.player.y);
  });

  it('R still restarts while paused', () => {
    const paused = step(stepN(playing(5), 10), pressing('pause'));
    expect(paused.paused).toBe(true);
    expect(paused.ui.overlay).toBe('pause');
    const restarted = step(paused, pressing('restart'));
    expect(restarted.status).toBe('playing');
    expect(restarted.paused).toBe(false);
    expect(restarted.ui.overlay).toBe(null);
    expect(restarted.ui.buttons).toEqual([]);
    expect(restarted.tick).toBe(0);
  });
});
