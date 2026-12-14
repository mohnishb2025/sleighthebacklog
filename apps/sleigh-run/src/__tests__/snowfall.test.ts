import { describe, expect, it } from 'vitest';
import { pressing } from '../game/actions';
import { HEIGHT, WIDTH } from '../game/constants';
import { createInitialState } from '../game/state';
import { SNOW_COUNT, snowfall } from '../game/systems/snowfall';
import { playing, step, stepN } from './helpers';

describe('snowfall', () => {
  it('starts with at least 150 flakes and count mirrors the particles', () => {
    const s = createInitialState(1);
    expect(s.fx.snow.count).toBeGreaterThanOrEqual(150);
    expect(s.fx.snow.count).toBe(SNOW_COUNT);
    expect(s.fx.snow.flakes.length).toBe(s.fx.snow.count);
  });

  it('flakes start on screen', () => {
    for (const f of createInitialState(7).fx.snow.flakes) {
      expect(f.x).toBeGreaterThanOrEqual(0);
      expect(f.x).toBeLessThanOrEqual(WIDTH);
      expect(f.y).toBeGreaterThanOrEqual(0);
      expect(f.y).toBeLessThanOrEqual(HEIGHT);
      expect(f.r).toBeGreaterThan(0);
    }
  });

  it('snow drifts down while playing', () => {
    const a = playing(3);
    const b = step(a);
    const before = a.fx.snow.flakes;
    // Flakes near the bottom may wrap this step; every other flake must have fallen.
    const moved = b.fx.snow.flakes.filter((g, i) => g.y > (before[i]?.y ?? Infinity)).length;
    expect(moved).toBeGreaterThan(SNOW_COUNT * 0.9);
    expect(b.fx.snow.flakes.some((g, i) => g.x !== before[i]?.x)).toBe(true);
  });

  it('wraps flakes around the screen and keeps the count', () => {
    const s0 = playing(9);
    const base = s0.fx.snow;
    const s = {
      ...s0,
      fx: {
        ...s0.fx,
        snow: {
          ...base,
          flakes: [
            { x: 100, y: HEIGHT + 5, r: 2, vy: 40, phase: 0 },
            { x: -5, y: 100, r: 2, vy: 40, phase: 0 },
            { x: WIDTH + 5, y: 100, r: 2, vy: 40, phase: Math.PI / 2 },
          ],
        },
      },
    };
    const next = snowfall(s, pressing('flap'), 1 / 60);
    const [down, left, right] = next.fx.snow.flakes;
    if (!down || !left || !right) throw new Error('flakes missing');
    expect(down.y).toBeLessThan(10);
    expect(left.x).toBeGreaterThan(WIDTH - 10);
    expect(right.x).toBeLessThan(10);
    expect(next.fx.snow.count).toBe(3);
  });

  it('every flake stays within the wrapped bounds over a long run', () => {
    let s = playing(11, { roofs: [], presents: [] });
    // Hold the sleigh up so the run lasts; flap every 15 steps.
    for (let i = 0; i < 1200; i++) s = step(s, i % 15 === 0 ? pressing('flap') : undefined);
    expect(s.fx.snow.count).toBe(SNOW_COUNT);
    for (const f of s.fx.snow.flakes) {
      expect(f.y).toBeGreaterThanOrEqual(-f.r - 1e-9);
      expect(f.y).toBeLessThanOrEqual(HEIGHT + f.r + 1);
      expect(f.x).toBeGreaterThanOrEqual(-f.r - 1);
      expect(f.x).toBeLessThanOrEqual(WIDTH + f.r + 1);
    }
  });

  it('snow stays still on the title screen and while paused', () => {
    const title = createInitialState(4);
    expect(stepN(title, 30).fx.snow).toEqual(title.fx.snow);
    const paused = step(playing(4), pressing('pause'));
    expect(paused.paused).toBe(true);
    expect(stepN(paused, 30).fx.snow).toEqual(paused.fx.snow);
  });

  it('is deterministic per seed', () => {
    expect(createInitialState(5).fx.snow).toEqual(createInitialState(5).fx.snow);
    expect(stepN(playing(5), 100).fx.snow).toEqual(stepN(playing(5), 100).fx.snow);
  });
});
