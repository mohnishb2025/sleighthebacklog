import { describe, expect, it } from 'vitest';
import { NO_INPUT, pressing } from '../game/actions';
import {
  STAR_BRIGHTNESS,
  STAR_COUNT,
  STAR_MAX_RADIUS,
  STAR_MAX_SPEED,
  STAR_MAX_Y,
  STAR_MIN_RADIUS,
  STAR_TWINKLE,
  WIDTH,
} from '../game/constants';
import { STEP_SECONDS } from '../game/loop';
import { createInitialState, type GameState, type Star } from '../game/state';
import { render } from '../game/systems/render';
import { createStars, stars } from '../game/systems/stars';
import { playing, step, stepN } from './helpers';

const twinkle = (s: GameState, n = 1): GameState => {
  for (let i = 0; i < n; i++) s = stars(s, NO_INPUT, STEP_SECONDS);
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

const brightness = (s: GameState): number[] => s.fx.stars.map((st) => st.brightness);
/** Everything about a star except where it is in its twinkle. */
const fixedParts = (s: GameState) => s.fx.stars.map(({ id, x, y, radius, speed }) => ({ id, x, y, radius, speed }));

/** A canvas stand-in that records every disc drawn, with the opacity it was drawn at. */
function recordDiscs(state: GameState): { x: number; y: number; r: number; alpha: number }[] {
  const discs: { x: number; y: number; r: number; alpha: number }[] = [];
  const target: Record<string, unknown> = { globalAlpha: 1 };
  const ctx = new Proxy(target, {
    get(obj, prop: string) {
      if (prop === 'arc') {
        return (x: number, y: number, r: number) => discs.push({ x, y, r, alpha: obj.globalAlpha as number });
      }
      if (prop === 'createLinearGradient') return () => ({ addColorStop: () => {} });
      if (prop in obj) return obj[prop];
      return () => {};
    },
    set(obj, prop: string, value) {
      obj[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  render(ctx, state);
  return discs;
}

describe('twinkling stars', () => {
  it('has at least 40 small stars in the sky while playing', () => {
    const start = step(createInitialState(42), pressing('flap'));
    expect(start.status).toBe('playing');
    let checked = 0;
    flyN(start, 300, (_prev, next) => {
      expect(next.status).toBe('playing');
      expect(next.fx.stars.length).toBeGreaterThanOrEqual(40);
      checked++;
    });
    expect(checked).toBe(300);

    expect(start.fx.stars).toHaveLength(STAR_COUNT);
    expect(new Set(start.fx.stars.map((s) => s.id)).size).toBe(STAR_COUNT);
    for (const s of start.fx.stars) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(WIDTH);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(STAR_MAX_Y);
      expect(s.radius).toBeGreaterThanOrEqual(STAR_MIN_RADIUS);
      expect(s.radius).toBeLessThanOrEqual(STAR_MAX_RADIUS);
      expect(s.brightness).toBeGreaterThan(0);
      expect(s.brightness).toBeLessThanOrEqual(1);
    }
  });

  it('has a full, valid star field for unusual seeds too', () => {
    for (const seed of [0, 1, 7, 42, 2147483646, -5, 1.5]) {
      const s = stepN(playing(seed), 30);
      expect(s.fx.stars.length).toBeGreaterThanOrEqual(40);
      for (const st of s.fx.stars) {
        expect(Number.isFinite(st.brightness)).toBe(true);
        expect(st.brightness).toBeGreaterThan(0);
        expect(st.brightness).toBeLessThanOrEqual(1);
      }
    }
  });

  it('changes the brightness of every star over time while playing', () => {
    const start = step(createInitialState(42), pressing('flap'));
    const later = flyN(start, 30);
    expect(later.status).toBe('playing');
    const before = brightness(start);
    const after = brightness(later);
    for (let i = 0; i < before.length; i++) expect(after[i]).not.toBe(before[i]);
    // Only the twinkle changes: no star moves, appears or disappears.
    expect(fixedParts(later)).toEqual(fixedParts(start));
  });

  it('changes brightness on every single step', () => {
    let changedSteps = 0;
    flyN(step(createInitialState(9), pressing('flap')), 120, (prev, next) => {
      const a = brightness(prev);
      const b = brightness(next);
      const changed = a.filter((v, i) => v !== b[i]).length;
      // A star at the very top or bottom of its cycle may repeat a value; the rest must change.
      expect(changed).toBeGreaterThanOrEqual(40);
      changedSteps++;
    });
    expect(changedSteps).toBe(120);
  });

  it('twinkles gently: small steps, always inside the visible range', () => {
    const maxStep = STAR_TWINKLE * STAR_MAX_SPEED * STEP_SECONDS;
    expect(maxStep).toBeLessThan(0.02);
    let s = playing(3);
    for (let i = 0; i < 600; i++) {
      const next = twinkle(s);
      next.fx.stars.forEach((st, j) => {
        expect(Math.abs(st.brightness - s.fx.stars[j]!.brightness)).toBeLessThanOrEqual(maxStep + 1e-12);
        expect(st.brightness).toBeGreaterThanOrEqual(STAR_BRIGHTNESS - STAR_TWINKLE - 1e-12);
        expect(st.brightness).toBeLessThanOrEqual(STAR_BRIGHTNESS + STAR_TWINKLE + 1e-12);
        expect(st.phase).toBeGreaterThanOrEqual(0);
        expect(st.phase).toBeLessThan(Math.PI * 2);
      });
      s = next;
    }
  });

  it('brightens and dims again, each star in its own rhythm', () => {
    const lo = new Array<number>(STAR_COUNT).fill(1);
    const hi = new Array<number>(STAR_COUNT).fill(0);
    let s = playing(11);
    // 6 s covers a full cycle of even the slowest star.
    for (let i = 0; i < 360; i++) {
      s = twinkle(s);
      s.fx.stars.forEach((st, j) => {
        lo[j] = Math.min(lo[j]!, st.brightness);
        hi[j] = Math.max(hi[j]!, st.brightness);
      });
    }
    for (let j = 0; j < STAR_COUNT; j++) {
      expect(hi[j]! - lo[j]!).toBeGreaterThan(STAR_TWINKLE * 1.9);
    }

    const a = playing(11);
    const b = twinkle(a, 20);
    const deltas = b.fx.stars.map((st, j) => st.brightness - a.fx.stars[j]!.brightness);
    expect(deltas.some((d) => d > 0)).toBe(true);
    expect(deltas.some((d) => d < 0)).toBe(true);
    expect(new Set(a.fx.stars.map((st) => st.speed)).size).toBeGreaterThan(40);
  });

  it('is deterministic for a seed, differs between seeds, and never touches rngState or the world', () => {
    expect(createStars(42)).toEqual(createStars(42));
    expect(createStars(42)).not.toEqual(createStars(43));
    expect(createInitialState(42).fx.stars).toEqual(createStars(42));

    const s = playing(3);
    const next = stars(s, NO_INPUT, STEP_SECONDS);
    expect(next.rngState).toBe(s.rngState);
    expect({ ...next, fx: s.fx }).toEqual(s);

    const run = () => flyN(step(createInitialState(8), pressing('flap')), 200);
    expect(run().fx).toEqual(run().fx);
  });

  it('is pure and plain JSON', () => {
    const s = playing(5);
    const snapshot = JSON.stringify(s);
    const next = stars(s, NO_INPUT, STEP_SECONDS);
    expect(JSON.stringify(s)).toBe(snapshot);
    expect(next.fx.stars).not.toBe(s.fx.stars);
    expect(JSON.parse(JSON.stringify(next.fx))).toEqual(next.fx);
  });

  it('keeps twinkling on the title and game-over screens', () => {
    const title = createInitialState(4);
    const titleLater = stepN(title, 30);
    expect(titleLater.status).toBe('title');
    expect(titleLater.fx.stars.length).toBeGreaterThanOrEqual(40);
    expect(brightness(titleLater)).not.toEqual(brightness(title));

    const over: GameState = { ...playing(4), status: 'gameover' };
    const overLater = stepN(over, 30);
    expect(overLater.status).toBe('gameover');
    expect(brightness(overLater)).not.toEqual(brightness(over));
  });

  it('twinkles at the same rate on every screen', () => {
    // Scoped to fx.stars: fx.snow only drifts while playing, so it is not screen-independent.
    const title = createInitialState(6);
    const expected = twinkle(title, 45).fx.stars;
    expect(stepN(title, 45).fx.stars).toEqual(expected);
    // The step that starts the run twinkles exactly once, like any other step.
    expect(stepN(step(title, pressing('flap')), 44).fx.stars).toEqual(expected);
    expect(stepN({ ...title, status: 'gameover' }, 45).fx.stars).toEqual(expected);
  });

  it('freezes while game-paused and carries on after resuming', () => {
    const running = stepN(playing(3), 10);
    const paused = step(running, pressing('pause'));
    expect(paused.paused).toBe(true);
    expect(paused.fx).toEqual(running.fx);
    expect(stepN(paused, 60, pressing('flap')).fx).toEqual(paused.fx);

    const resumed = step(paused, pressing('pause'));
    expect(resumed.paused).toBe(false);
    // Scoped to fx.stars: fx.snow also moved one step while resumed, unlike twinkle() alone.
    expect(resumed.fx.stars).toEqual(twinkle(running).fx.stars);
  });

  it('restart brings back the starting sky', () => {
    const moved = flyN(step(createInitialState(5), pressing('flap')), 60);
    expect(moved.fx).not.toEqual(createInitialState(5).fx);
    const restarted = step(moved, pressing('restart'));
    expect(restarted.fx).toEqual(createInitialState(5).fx);
  });

  it('draws every star from state at its current brightness', () => {
    const drawn = (state: GameState, st: Star) =>
      recordDiscs(state).filter((d) => d.x === st.x && d.y === st.y && d.r === st.radius);

    const a = stepN(playing(2), 5);
    for (const st of a.fx.stars) {
      const discs = drawn(a, st);
      expect(discs).toHaveLength(1);
      expect(discs[0]!.alpha).toBe(st.brightness);
    }

    const b = stepN(a, 20);
    const first = b.fx.stars[0]!;
    expect(first.brightness).not.toBe(a.fx.stars[0]!.brightness);
    expect(drawn(b, first)[0]!.alpha).toBe(first.brightness);
  });
});
