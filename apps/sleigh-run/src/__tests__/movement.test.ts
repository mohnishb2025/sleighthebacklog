import { describe, expect, it } from 'vitest';
import { pressing } from '../game/actions';
import { FLAP_COOLDOWN_MS, FLAP_VELOCITY } from '../game/constants';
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

  it('respects the 200 ms cooldown between impulses', () => {
    const cooldownSteps = Math.round(FLAP_COOLDOWN_MS / STEP_MS); // 12 fixed steps
    const first = step(playing(1), pressing('flap'));
    expect(first.player.vy).toBe(FLAP_VELOCITY);
    const at = (s: { tick: number }) => s.tick - first.tick; // steps since the first impulse

    // A press 100 ms later is ignored: gravity keeps acting.
    let s = stepN(first, cooldownSteps / 2 - 1);
    const before = s.player.vy;
    s = step(s, pressing('flap'));
    expect(at(s)).toBe(cooldownSteps / 2);
    expect(s.player.vy).toBeGreaterThan(before);

    // One step short of 200 ms: still ignored.
    s = stepN(s, cooldownSteps / 2 - 2);
    const late = step(s, pressing('flap'));
    expect(at(late)).toBe(cooldownSteps - 1);
    expect(late.player.vy).toBeGreaterThan(s.player.vy);
    expect(late.player.cooldownMs).toBeGreaterThan(0);

    // Exactly 200 ms after the first impulse: accepted.
    const ok = step(step(s), pressing('flap'));
    expect(at(ok)).toBe(cooldownSteps);
    expect(ok.player.vy).toBe(FLAP_VELOCITY);
    expect(ok.player.cooldownMs).toBe(FLAP_COOLDOWN_MS);
  });
  it('scroll speed rises slowly over time', () => {
    const start = playing(1);
    const later = stepN(start, 60);
    expect(later.speed).toBeGreaterThan(start.speed);
    expect(later.speed - start.speed).toBeLessThan(10);
  });
});
