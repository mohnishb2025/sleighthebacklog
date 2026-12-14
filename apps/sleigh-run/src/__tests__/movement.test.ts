import { describe, expect, it } from 'vitest';
import { pressing } from '../game/actions';
import { FLAP_COOLDOWN_MS, FLAP_VELOCITY, MAX_BOOSTS } from '../game/constants';
import { STEP_MS } from '../game/loop';
import { createInitialState } from '../game/state';
import { playing, step, stepN } from './helpers';

describe('movement', () => {
  it('gravity pulls the sleigh down', () => {
    const start = playing(1);
    const after = stepN(start, 10);
    expect(after.status).toBe('playing');
    expect(after.player.vy).toBeGreaterThan(0);
    expect(after.player.y).toBeGreaterThan(start.player.y);
    expect(after.player.x).toBe(start.player.x);
  });

  it('Space starts the run from the title and gives an impulse', () => {
    const title = createInitialState(1);
    expect(title.status).toBe('title');
    const idle = stepN(title, 30);
    expect(idle.status).toBe('title');
    expect(idle.player.y).toBe(title.player.y);

    const started = step(title, pressing('flap'));
    expect(started.status).toBe('playing');
    expect(started.player.vy).toBe(FLAP_VELOCITY);
    expect(started.player.y).toBeLessThan(title.player.y);
  });

  it('Space applies an upward impulse', () => {
    const falling = stepN(playing(1), 10);
    expect(falling.player.vy).toBeGreaterThan(0);
    const boosted = step(falling, pressing('flap'));
    expect(boosted.player.vy).toBe(FLAP_VELOCITY);
    expect(boosted.player.y).toBeLessThan(falling.player.y);
    expect(boosted.player.cooldownMs).toBe(FLAP_COOLDOWN_MS);
  });

  it('a spent boost charge regenerates after 200 ms', () => {
    const cooldownSteps = Math.round(FLAP_COOLDOWN_MS / STEP_MS); // 12 fixed steps
    const first = step(playing(1), pressing('flap'));
    expect(first.player.vy).toBe(FLAP_VELOCITY);
    expect(first.player.boostsLeft).toBe(MAX_BOOSTS - 1);

    // Draining the remaining charge(s) with rapid presses still gives an impulse each time.
    let s = first;
    for (let i = 1; i < MAX_BOOSTS; i++) {
      s = step(s, pressing('flap'));
      expect(s.player.vy).toBe(FLAP_VELOCITY);
    }
    expect(s.player.boostsLeft).toBe(0);

    // With no charges left, a press does nothing: gravity keeps acting.
    const before = s.player.vy;
    const empty = step(s, pressing('flap'));
    expect(empty.player.vy).toBeGreaterThan(before);
    expect(empty.player.boostsLeft).toBe(0);

    // One step short of a full 200 ms regen (counted from the first impulse): still no charge.
    let waited = stepN(empty, cooldownSteps - 3);
    expect(waited.player.boostsLeft).toBe(0);

    // One more step completes the 200 ms regen window: a charge comes back.
    waited = step(waited);
    expect(waited.player.boostsLeft).toBe(1);

    const recharged = step(waited, pressing('flap'));
    expect(recharged.player.vy).toBe(FLAP_VELOCITY);
    expect(recharged.player.boostsLeft).toBe(0);
  });
  it('scroll speed rises slowly over time', () => {
    const start = playing(1);
    const later = stepN(start, 60);
    expect(later.speed).toBeGreaterThan(start.speed);
    expect(later.speed - start.speed).toBeLessThan(10);
  });
});
