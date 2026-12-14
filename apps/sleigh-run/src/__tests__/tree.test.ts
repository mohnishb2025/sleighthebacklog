import { describe, expect, it } from 'vitest';
import { pressing } from '../game/actions';
import { HEIGHT, PALETTE } from '../game/constants';
import { createInitialState } from '../game/state';
import { playing, stepN } from './helpers';

function isGreen(hex: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return false;
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((h) => parseInt(h, 16)) as [number, number, number];
  return g > r && g > b;
}

describe('christmas tree', () => {
  it('shows a green tree on the first roof from the title screen', () => {
    const s = createInitialState(7);
    const roof = s.roofs.find((r) => r.tree !== null)!;
    expect(roof).toBeDefined();
    expect(roof.tree!.color).toBe(PALETTE.pine);
    expect(isGreen(roof.tree!.color)).toBe(true);
  });

  it('plants every tree on its roof, standing on the roof top', () => {
    const s = stepN(playing(3), 120, pressing('flap'));
    for (const roof of [...s.roofs, ...createInitialState(3).roofs]) {
      if (!roof.tree) continue;
      expect(roof.tree.offset).toBeGreaterThanOrEqual(0);
      expect(roof.tree.offset + roof.tree.width).toBeLessThanOrEqual(roof.width);
      expect(HEIGHT - roof.height).toBeGreaterThan(0);
      expect(roof.tree.height).toBeGreaterThan(0);
      expect(isGreen(roof.tree.color)).toBe(true);
    }
  });

  it('keeps the tree off the chimney and spawns more trees ahead', () => {
    const s = createInitialState(11);
    for (const roof of s.roofs) {
      if (!roof.tree || !roof.chimney) continue;
      const t = roof.tree;
      const c = roof.chimney;
      expect(t.offset + t.width <= c.offset || c.offset + c.width <= t.offset).toBe(true);
    }
    const many = Array.from({ length: 20 }, (_, i) => createInitialState(i + 1));
    expect(many.some((g) => g.roofs.slice(1).some((r) => r.tree !== null))).toBe(true);
  });

  it('scrolls with its roof and resets with the run', () => {
    const s0 = createInitialState(5);
    const x0 = s0.roofs[0]!.x + s0.roofs[0]!.tree!.offset;
    const s1 = stepN(playing(5), 10);
    const roof = s1.roofs.find((r) => r.id === 0)!;
    expect(roof.x + roof.tree!.offset).toBeLessThan(x0);
    expect(createInitialState(5).roofs[0]!.tree).toEqual(s0.roofs[0]!.tree);
  });
});
