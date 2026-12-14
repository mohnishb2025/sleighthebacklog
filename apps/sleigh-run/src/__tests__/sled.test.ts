import { describe, expect, it } from 'vitest';
import { NO_INPUT, pressing } from '../game/actions';
import { SLED_INTERVAL_MS, SLED_MAX_Y, SLED_MIN_Y, SLED_SPEED, SLED_WIDTH, WIDTH } from '../game/constants';
import { STEP_SECONDS } from '../game/loop';
import { createInitialState, type GameState } from '../game/state';
import { sled } from '../game/systems/sled';
import { playing, step, stepN } from './helpers';

const stepSled = (s: GameState, n = 1): GameState => {
  for (let i = 0; i < n; i++) s = sled(s, NO_INPUT, STEP_SECONDS);
  return s;
};

/** Plays through update() and flaps whenever allowed, so the run lasts. */
function flyN(s: GameState, n: number, onStep?: (prev: GameState, next: GameState) => void): GameState {
  for (let i = 0; i < n; i++) {
    const keepUp = s.player.cooldownMs === 0 && s.player.y > 200;
    const next = step({ ...s, roofs: [], coals: [] }, keepUp ? pressing('flap') : NO_INPUT);
    onStep?.(s, next);
    s = next;
  }
  return s;
}

describe('sled', () => {
  it('is on screen at the right edge from the title screen, and frozen there', () => {
    const title = createInitialState(42);
    expect(title.sled.active).toBe(true);
    expect(title.sled.count).toBe(1);
    expect(title.sled.x).toBe(WIDTH);
    expect(title.sled.vx).toBe(-SLED_SPEED);
    expect(title.sled.y).toBeGreaterThanOrEqual(SLED_MIN_Y);
    expect(title.sled.y).toBeLessThanOrEqual(SLED_MAX_Y);
    expect(stepN(title, 120).sled).toEqual(title.sled);
  });

  it('moves smoothly through update(): same distance every step, same height, never backwards', () => {
    const start = step(createInitialState(42), pressing('flap'));
    expect(start.status).toBe('playing');
    const y = start.sled.y;
    const perStep = SLED_SPEED * STEP_SECONDS;
    let checked = 0;
    const end = flyN(start, 120, (prev, next) => {
      expect(next.status).toBe('playing');
      expect(next.sled.active).toBe(true);
      expect(prev.sled.x - next.sled.x).toBeCloseTo(perStep, 9);
      expect(next.sled.y).toBe(y);
      expect(next.sled.vx).toBe(-SLED_SPEED);
      checked++;
    });
    expect(checked).toBe(120);
    expect(start.sled.x - end.sled.x).toBeCloseTo(120 * perStep, 6);
  });

  it('zooms past faster than the world scrolls and crosses the whole screen', () => {
    const s = playing(1);
    expect(SLED_SPEED).toBeGreaterThan(s.speed * 1.5);
    let cur = s;
    let steps = 0;
    while (cur.sled.active) {
      cur = stepSled(cur);
      steps++;
    }
    expect(cur.sled.x).toBeLessThan(-SLED_WIDTH / 2);
    expect(steps).toBeGreaterThan(120);
    expect(steps).toBeLessThan(200);
  });

  it('sends the next sled after the interval, deterministically for a seed', () => {
    const run = () => {
      let s = playing(7);
      while (s.sled.active) s = stepSled(s);
      expect(s.sled.cooldownMs).toBe(SLED_INTERVAL_MS);
      s = stepSled(s, Math.round(SLED_INTERVAL_MS / (STEP_SECONDS * 1000)));
      return s;
    };
    const a = run();
    expect(a.sled.active).toBe(true);
    expect(a.sled.count).toBe(2);
    expect(a.sled.x).toBe(WIDTH);
    expect(run()).toEqual(a);
  });

  it('does not move while game-paused or after game over, and never touches rngState', () => {
    const s = playing(3);
    expect(sled(s, NO_INPUT, STEP_SECONDS).rngState).toBe(s.rngState);
    const paused = step(s, pressing('pause'));
    expect(paused.paused).toBe(true);
    expect(stepN(paused, 30).sled).toEqual(paused.sled);
    const over = { ...s, status: 'gameover' as const };
    expect(stepN(over, 30).sled).toEqual(over.sled);
  });

  it('restart brings the first sled back to the right edge', () => {
    const moved = flyN(step(createInitialState(5), pressing('flap')), 60);
    expect(moved.sled.x).toBeLessThan(WIDTH);
    const restarted = step(moved, pressing('restart'));
    expect(restarted.sled).toEqual(createInitialState(5).sled);
  });
});
