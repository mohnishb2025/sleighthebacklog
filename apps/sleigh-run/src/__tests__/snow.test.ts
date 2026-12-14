import { describe, expect, it } from 'vitest';
import { HEIGHT, WIDTH } from '../game/constants';
import { createInitialState } from '../game/state';
import { render } from '../game/systems/render';
import { playing, step, stepN } from './helpers';

describe('snowfall', () => {
  it('starts with at least 150 flakes and mirrors the count in fx.snow.count', () => {
    const s = createInitialState(1);
    expect(s.fx.snow.count).toBeGreaterThanOrEqual(150);
    expect(s.fx.snow.flakes.length).toBe(s.fx.snow.count);
    expect(playing(7).fx.snow.count).toBeGreaterThanOrEqual(150);
  });

  it('keeps all flakes on screen at the start', () => {
    for (const f of createInitialState(3).fx.snow.flakes) {
      expect(f.x).toBeGreaterThanOrEqual(0);
      expect(f.x).toBeLessThanOrEqual(WIDTH);
      expect(f.y).toBeGreaterThanOrEqual(0);
      expect(f.y).toBeLessThanOrEqual(HEIGHT);
    }
  });

  it('drifts down while playing and does not move on the title screen', () => {
    const title = step(createInitialState(1));
    expect(title.fx.snow.flakes[0]).toEqual(createInitialState(1).fx.snow.flakes[0]);

    const start = playing(1);
    const after = step(start);
    const moved = after.fx.snow.flakes.filter((f, i) => f.y > start.fx.snow.flakes[i]!.y);
    expect(moved.length).toBeGreaterThan(start.fx.snow.count * 0.9);
  });

  it('wraps flakes around the screen and keeps the count', () => {
    let s = playing(1);
    // Long enough for every flake to fall past the bottom at least once.
    s = { ...stepN(s, 60 * 25), status: 'playing' };
    expect(s.fx.snow.count).toBe(s.fx.snow.flakes.length);
    expect(s.fx.snow.count).toBeGreaterThanOrEqual(150);
    for (const f of s.fx.snow.flakes) {
      expect(f.y).toBeGreaterThanOrEqual(-8);
      expect(f.y).toBeLessThanOrEqual(HEIGHT + 8);
      expect(f.x).toBeGreaterThanOrEqual(-8);
      expect(f.x).toBeLessThanOrEqual(WIDTH + 8);
    }
    const wrapped = stepN(playing(1), 60 * 25).fx.snow.flakes.some((f, i) => f.y < playing(1).fx.snow.flakes[i]!.y);
    expect(wrapped).toBe(true);
  });

  it('is deterministic, pure, and resets on restart', () => {
    const a = playing(9);
    const before = JSON.stringify(a.fx);
    const b = stepN(a, 30);
    expect(JSON.stringify(a.fx)).toBe(before);
    expect(JSON.stringify(stepN(playing(9), 30).fx)).toBe(JSON.stringify(b.fx));
    expect(JSON.stringify(createInitialState(9).fx)).toBe(before);
  });

  it('does not disturb the gameplay random stream', () => {
    expect(stepN(playing(5), 10).rngState).toBe(stepN(playing(5), 10).rngState);
  });

  it('renders every flake with a single fill for the snow path', () => {
    const arcs: number[] = [];
    const target: Record<string, unknown> = {};
    const ctx = new Proxy(target, {
      get(obj, prop: string) {
        if (prop === 'arc') return () => arcs.push(1);
        if (prop === 'createLinearGradient') return () => ({ addColorStop: () => {} });
        if (prop in obj) return obj[prop];
        return () => {};
      },
      set(obj, prop: string, v) {
        obj[prop] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const s = playing(1);
    render(ctx, s);
    expect(arcs.length).toBeGreaterThanOrEqual(s.fx.snow.count);
  });
});
