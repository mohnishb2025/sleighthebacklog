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

  it('a second impulse needs the 200 ms cooldown and the ignored press keeps its boost', () => {
    const cooldownSteps = Math.round(FLAP_COOLDOWN_MS / STEP_MS); // 12 fixed steps
    const first = step(playing(1), pressing('flap'));
    expect(first.player.vy).toBe(FLAP_VELOCITY);
    expect(first.player.boostsLeft).toBe(MAX_BOOSTS - 1);
    expect(first.player.cooldownMs).toBe(FLAP_COOLDOWN_MS);

    // One step short of the cooldown: the press is ignored and no charge is spent.
    const early = stepN(first, cooldownSteps - 2);
    expect(early.player.cooldownMs).toBeGreaterThan(0);
    const ignored = step(early, pressing('flap'));
    expect(ignored.player.vy).not.toBe(FLAP_VELOCITY);
    expect(ignored.player.vy).toBeGreaterThan(early.player.vy);
    expect(ignored.player.boostsLeft).toBe(MAX_BOOSTS - 1);
    expect(ignored.player.cooldownMs).toBeGreaterThan(0);

    // Exactly 12 steps after the first impulse the cooldown is over and a press boosts again.
    const second = step(ignored, pressing('flap'));
    expect(second.player.vy).toBe(FLAP_VELOCITY);
    expect(second.player.boostsLeft).toBe(MAX_BOOSTS - 2);
    expect(second.player.cooldownMs).toBe(FLAP_COOLDOWN_MS);
  });
  it('scroll speed rises slowly over time', () => {
    const start = playing(1);
    const later = stepN(start, 60);
    expect(later.speed).toBeGreaterThan(start.speed);
    expect(later.speed - start.speed).toBeLessThan(10);
  });
});
