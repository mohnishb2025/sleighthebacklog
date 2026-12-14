import { describe, expect, it } from 'vitest';
import { pressing } from '../game/actions';
import { HEIGHT, PALETTE } from '../game/constants';
import { createInitialState, type GameState } from '../game/state';
import { update } from '../game/update';
import { STEP_SECONDS } from '../game/loop';
import { playing, step, stepN } from './helpers';

function isGreen(hex: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return false;
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((h) => parseInt(h, 16)) as [number, number, number];
  return g > r && g > b;
}

/** Green, trunk on the ground line, and standing in open ground (not inside any roof). */
function expectGreenAndPlanted(s: GameState): void {
  expect(s.groundY).toBe(HEIGHT);
  expect(s.trees.length).toBeGreaterThan(0);
  for (const t of s.trees) {
    expect(isGreen(t.color)).toBe(true);
    expect(t.planted).toBe(true);
    expect(t.baseY).toBe(s.groundY);
    expect(t.y + t.height).toBe(s.groundY);
    for (const r of s.roofs) {
      expect(t.x + t.width <= r.x || r.x + r.width <= t.x).toBe(true);
    }
  }
}

describe('christmas tree', () => {
  it('shows a green tree planted on the ground on the title screen', () => {
    const s = createInitialState(7);
    expectGreenAndPlanted(s);
    const visible = s.trees.filter((t) => t.x >= 0 && t.x + t.width <= 960);
    expect(visible.length).toBeGreaterThan(0);
    expect(visible[0]!.color).toBe(PALETTE.pine);
  });

  it('stays green and planted while playing with Space spam, across many seeds', () => {
    for (let seed = 1; seed <= 20; seed++) {
      let s = playing(seed);
      for (let i = 0; i < 600 && s.status === 'playing'; i++) {
        s = step(s, i % 2 === 0 ? pressing('flap') : undefined);
        expectGreenAndPlanted(s);
      }
    }
  });

  it('stays put while paused and after resuming', () => {
    let s = stepN(playing(3), 30, pressing('flap'));
    s = step(s, pressing('pause'));
    expect(s.paused).toBe(true);
    const frozen = s.trees;
    s = stepN(s, 30, pressing('flap'));
    expect(s.trees).toEqual(frozen);
    s = step(s, pressing('pause'));
    expect(s.paused).toBe(false);
    expectGreenAndPlanted(s);
  });

  it('scrolls with the world, keeps spawning, and resets on restart', () => {
    const s0 = playing(5);
    const first = s0.trees[0]!;
    const s1 = stepN(s0, 10);
    const moved = s1.trees.find((t) => t.id === first.id)!;
    expect(moved.x).toBeLessThan(first.x);
    expect(moved.y).toBe(first.y);

    let s = s0;
    for (let i = 0; i < 900; i++) s = update({ ...s, player: { ...s.player, y: 100, vy: 0 } }, pressing('flap'), STEP_SECONDS);
    expect(s.trees.some((t) => !s0.trees.some((o) => o.id === t.id))).toBe(true);
    expectGreenAndPlanted(s);

    const r = step(s1, pressing('restart'));
    expect(r.trees).toEqual(createInitialState(5).trees);
  });
});
