import { describe, expect, it } from 'vitest';
import { pressing } from '../game/actions';
import { FLAP_VELOCITY, MAX_BOOSTS } from '../game/constants';
import { playing, step, stepN } from './helpers';

// Acceptance criteria for the "Double boost" toy:
// 1. A second Space press in the air gives another upward impulse.
// 2. state().player.boostsLeft goes from 2 to 0 as the two boosts are used.
// 3. A third Space press in the air does nothing.
describe('double boost', () => {
  it('allows two boosts in the air, then blocks a third', () => {
    const falling = stepN(playing(1), 10);
    expect(falling.player.vy).toBeGreaterThan(0);
    expect(falling.player.boostsLeft).toBe(MAX_BOOSTS);
    expect(MAX_BOOSTS).toBe(2);

    const firstBoost = step(falling, pressing('flap'));
    expect(firstBoost.player.vy).toBe(FLAP_VELOCITY);
    expect(firstBoost.player.boostsLeft).toBe(1);

    // AC1: a second Space press in the air gives another upward impulse.
    const secondBoost = step(firstBoost, pressing('flap'));
    expect(secondBoost.player.vy).toBe(FLAP_VELOCITY);
    // AC2: boostsLeft goes from 2 to 0 as the two boosts are used.
    expect(secondBoost.player.boostsLeft).toBe(0);

    // AC3: a third Space press in the air does nothing.
    const beforeThird = secondBoost.player.vy;
    const thirdPress = step(secondBoost, pressing('flap'));
    expect(thirdPress.player.vy).toBeGreaterThan(beforeThird); // only gravity acted, no impulse
    expect(thirdPress.player.vy).not.toBe(FLAP_VELOCITY);
    expect(thirdPress.player.boostsLeft).toBe(0);
  });
});
