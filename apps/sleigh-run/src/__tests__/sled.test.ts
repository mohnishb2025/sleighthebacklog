import { describe, expect, it } from 'vitest';
import {
  SLED_FIRST_DELAY_MS,
  SLED_INTERVAL_MS,
  SLED_MAX_Y,
  SLED_MIN_Y,
  SLED_SPEED,
  WIDTH,
} from '../game/constants';
import { STEP_SECONDS } from '../game/loop';
import { createInitialState } from '../game/state';
import { NO_INPUT, pressing } from '../game/actions';
import { sled } from '../game/systems/sled';
import type { GameState } from '../game/state';
import { playing, stepN } from './helpers';

/** Runs only the sled system, so the run cannot end early. */
const step = (s: GameState): GameState => sled(s, NO_INPUT, STEP_SECONDS);
const stepSled = (s: GameState, n: number): GameState => {
  for (let i = 0; i < n; i++) s = step(s);
  return s;
};

const stepsFor = (ms: number) => Math.ceil(ms / (STEP_SECONDS * 1000)) + 1;

describe('sled', () => {
  it('starts hidden and does not appear on the title screen', () => {
    const title = createInitialState(1);
    expect(title.fx.sled.active).toBe(false);
    expect(stepN(title, 600).fx.sled.active).toBe(false);
  });

  it('appears at the right edge after the first delay', () => {
    const early = stepSled(playing(1), 60);
    expect(early.fx.sled.active).toBe(false);
    const s = stepSled(playing(1), stepsFor(SLED_FIRST_DELAY_MS));
    expect(s.fx.sled.active).toBe(true);
    expect(s.fx.sled.count).toBe(1);
    expect(s.fx.sled.x).toBeGreaterThan(WIDTH - 40);
    expect(s.fx.sled.y).toBeGreaterThanOrEqual(SLED_MIN_Y);
    expect(s.fx.sled.y).toBeLessThanOrEqual(SLED_MAX_Y);
  });

  it('moves smoothly: the same distance every step, never backwards, no height change', () => {
    let s = stepSled(playing(1), stepsFor(SLED_FIRST_DELAY_MS));
    expect(s.fx.sled.active).toBe(true);
    const y = s.fx.sled.y;
    const expected = (SLED_SPEED * STEP_SECONDS);
    let steps = 0;
    while (s.fx.sled.active && steps < 600) {
      const prev = s.fx.sled.x;
      s = step(s);
      if (!s.fx.sled.active) break;
      expect(prev - s.fx.sled.x).toBeCloseTo(expected, 6);
      expect(s.fx.sled.y).toBe(y);
      steps++;
    }
    expect(steps).toBeGreaterThan(30);
    expect(steps).toBeLessThan(120); // zips across in about a second
    expect(s.fx.sled.active).toBe(false);
  });

  it('comes back after the interval, and is deterministic for a seed', () => {
    const run = () => {
      let s = stepSled(playing(7), stepsFor(SLED_FIRST_DELAY_MS));
      while (s.fx.sled.active) s = step(s);
      return stepSled(s, stepsFor(SLED_INTERVAL_MS));
    };
    const a = run();
    expect(a.fx.sled.count).toBe(2);
    expect(a.fx.sled.active).toBe(true);
    expect(run()).toEqual(a);
  });

  it('runs inside update() during play without changing the world generator', () => {
    let s = playing(3, { roofs: [] });
    const rngState = s.rngState;
    for (let i = 0; i < stepsFor(SLED_FIRST_DELAY_MS) + 5; i++) {
      // Keep the sleigh in the air so the run does not end.
      s = stepN(i % 12 === 0 ? { ...s, player: { ...s.player, cooldownMs: 0 } } : s, 1, i % 12 === 0 ? pressing('flap') : NO_INPUT);
    }
    expect(s.status).toBe('playing');
    expect(s.fx.sled.active).toBe(true);
    expect(s.fx.sled.count).toBe(1);
    expect(s.rngState).not.toBe(rngState); // spawn still owns rngState
    expect(sled(s, NO_INPUT, STEP_SECONDS).rngState).toBe(s.rngState);
  });
});
