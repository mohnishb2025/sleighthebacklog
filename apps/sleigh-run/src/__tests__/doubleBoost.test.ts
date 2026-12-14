import { describe, expect, it } from 'vitest';
import { NO_INPUT, pressing } from '../game/actions';
import { FLAP_VELOCITY, MAX_BOOSTS } from '../game/constants';
import { createInitialState, type GameState } from '../game/state';
import { playing, step, stepN } from './helpers';

/** Krampus steps at least 15 frames between Space presses, well past the 200 ms cooldown. */
const GAP = 15;

/** Impulses while airborne until the sleigh has fallen back to where the last one was given. */
function doubleBoost(start: GameState): { first: GameState; second: GameState; third: GameState } {
  const first = step(start, pressing('flap'));
  const second = step(stepN(first, GAP), pressing('flap'));
  const third = step(stepN(second, GAP), pressing('flap'));
  return { first, second, third };
}

// Acceptance criteria for the "Double boost" toy:
// 1. A second Space press in the air gives another upward impulse.
// 2. state().player.boostsLeft goes from 2 to 0 as the two boosts are used.
// 3. A third Space press in the air does nothing.
describe('double boost', () => {
  it('starts every run with two boosts', () => {
    expect(MAX_BOOSTS).toBe(2);
    expect(createInitialState(1).player.boostsLeft).toBe(2);
    expect(createInitialState(1).player.jumpY).toBeNull();
  });

  it('the first Space of a run starts it and spends the first boost', () => {
    const title = createInitialState(1);
    const started = step(title, pressing('flap'));
    expect(started.status).toBe('playing');
    expect(started.player.vy).toBe(FLAP_VELOCITY);
    expect(started.player.boostsLeft).toBe(1);
    expect(started.player.jumpY).toBe(title.player.y);
  });

  it('two presses in the air both boost, a third does nothing', () => {
    const falling = stepN(playing(1), 10);
    expect(falling.player.vy).toBeGreaterThan(0);
    expect(falling.player.boostsLeft).toBe(2);

    const { first, second, third } = doubleBoost(falling);
    expect(first.player.vy).toBe(FLAP_VELOCITY);
    expect(first.player.boostsLeft).toBe(1);

    // AC1: the second press, 15 steps later and still in the air, gives another impulse.
    const beforeSecond = stepN(first, GAP);
    expect(beforeSecond.player.boostsLeft).toBe(1);
    expect(second.player.vy).toBe(FLAP_VELOCITY);
    expect(second.player.y).toBeLessThan(beforeSecond.player.y);
    // AC2: 2 -> 1 -> 0.
    expect(second.player.boostsLeft).toBe(0);

    // AC3: the third press does nothing: only gravity acts and no charge changes.
    const beforeThird = stepN(second, GAP);
    expect(beforeThird.player.boostsLeft).toBe(0);
    const ignored = step(beforeThird);
    expect(third.player.vy).toBe(ignored.player.vy);
    expect(third.player.y).toBe(ignored.player.y);
    expect(third.player.vy).toBeGreaterThan(beforeThird.player.vy);
    expect(third.player.boostsLeft).toBe(0);
    expect(third.player.jumpY).toBe(second.player.jumpY);
  });

  it('the same sequence from the title screen goes 2, 1, 0, 0', () => {
    const { first, second, third } = doubleBoost(createInitialState(9));
    expect([first, second, third].map((s) => s.player.boostsLeft)).toEqual([1, 0, 0]);
    expect(third.player.vy).not.toBe(FLAP_VELOCITY);
    expect(third.status).toBe('playing');
  });

  it('boosts do not come back with time, only when the sleigh falls back to the height of the last boost', () => {
    const { second } = doubleBoost(stepN(playing(1), 10));
    const landingY = second.player.jumpY;
    expect(landingY).not.toBeNull();

    // No roofs, so nothing ends the run while the sleigh comes back down.
    let s: GameState = { ...second, roofs: [], coals: [], presents: [] };
    let steps = 0;
    while (s.player.y < (landingY as number)) {
      expect(s.player.boostsLeft).toBe(0);
      expect(s.player.jumpY).toBe(landingY);
      // Pressing Space while still above the landing height never helps.
      s = step(s, steps % 2 === 0 ? pressing('flap') : NO_INPUT);
      steps += 1;
      expect(steps).toBeLessThan(600);
    }
    // Well past the 200 ms cooldown: time alone did not refill anything.
    expect(steps).toBeGreaterThan(24);
    expect(s.player.boostsLeft).toBe(2);
    expect(s.player.jumpY).toBeNull();

    // Landed: Space boosts again, from a fresh set of two.
    const again = step(s, pressing('flap'));
    expect(again.player.vy).toBe(FLAP_VELOCITY);
    expect(again.player.boostsLeft).toBe(1);
    expect(again.player.jumpY).toBe(s.player.y);
  });

  it('a single boost refills once the sleigh is back where it boosted', () => {
    const start = stepN(playing(1), 10);
    const first = step(start, pressing('flap'));
    expect(first.player.jumpY).toBe(start.player.y);

    // Up and back down: 2 * 380 / 1100 s is 41.5 steps, and the impulse step itself applies
    // no gravity, so the sleigh is back at its boost height on the 43rd step.
    let s: GameState = { ...first, roofs: [] };
    let steps = 1;
    while (s.player.y < start.player.y) {
      expect(s.player.boostsLeft).toBe(1);
      expect(s.player.jumpY).toBe(start.player.y);
      s = step(s);
      steps += 1;
    }
    expect(steps).toBe(43);
    expect(s.player.boostsLeft).toBe(2);
    expect(s.player.jumpY).toBeNull();
  });
  it('boostsLeft is below 2 exactly while the sleigh is above its last boost', () => {
    let s: GameState = { ...playing(4), roofs: [], coals: [], presents: [] };
    for (let i = 0; i < 600; i++) {
      s = step(s, i % 23 === 0 || i % 23 === 14 ? pressing('flap') : NO_INPUT);
      if (s.status !== 'playing') break;
      expect(s.player.boostsLeft).toBeGreaterThanOrEqual(0);
      expect(s.player.boostsLeft).toBeLessThanOrEqual(2);
      if (s.player.boostsLeft < 2) {
        expect(s.player.jumpY).not.toBeNull();
        expect(s.player.y).toBeLessThan(s.player.jumpY as number);
      } else {
        expect(s.player.jumpY).toBeNull();
      }
    }
  });

  it('restart gives two boosts back', () => {
    const { second } = doubleBoost(stepN(playing(1), 10));
    expect(second.player.boostsLeft).toBe(0);
    const restarted = step(second, pressing('restart'));
    expect(restarted.status).toBe('playing');
    expect(restarted.player.boostsLeft).toBe(2);
    expect(restarted.player.jumpY).toBeNull();
    expect(step(restarted, pressing('flap')).player.vy).toBe(FLAP_VELOCITY);
  });

  it('spamming Space spends at most one boost per cooldown and stops at zero', () => {
    let s: GameState = { ...stepN(playing(1), 10), roofs: [] };
    const impulses: number[] = [];
    for (let i = 0; i < 24; i++) {
      s = step(s, pressing('flap'));
      if (s.player.vy === FLAP_VELOCITY) impulses.push(i);
    }
    // Presses at steps 0 and 12 land outside the cooldown; the rest are ignored.
    expect(impulses).toEqual([0, 12]);
    expect(s.player.boostsLeft).toBe(0);
    expect(s.player.y).toBeLessThan(s.player.jumpY as number);
  });
});
