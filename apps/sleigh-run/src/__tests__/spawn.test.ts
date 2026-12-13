import { describe, expect, it } from 'vitest';
import { pressing } from '../game/actions';
import { WIDTH } from '../game/constants';
import { ROOF_MAX_HEIGHT, ROOF_MIN_HEIGHT, SPAWN_AHEAD } from '../game/systems/spawn';
import { playing, stepN } from './helpers';

describe('spawn', () => {
  it('keeps rooftops of varying heights coming, some with chimneys and presents', () => {
    // Ignore collisions by flapping often and checking spawned content only.
    const s = stepN(playing(11), 300, pressing('flap'));
    const last = s.roofs[s.roofs.length - 1]!;
    expect(last.x + last.width).toBeGreaterThanOrEqual(WIDTH + SPAWN_AHEAD);
    for (const r of s.roofs) {
      expect(r.height).toBeGreaterThanOrEqual(ROOF_MIN_HEIGHT);
      expect(r.height).toBeLessThanOrEqual(ROOF_MAX_HEIGHT);
    }
    const all = playing(11);
    expect(new Set(all.roofs.map((r) => r.height)).size).toBeGreaterThan(1);
    expect(all.roofs.some((r) => r.chimney !== null)).toBe(true);
    expect(all.presents.length).toBeGreaterThan(0);
  });
});
