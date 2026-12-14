import { describe, expect, it } from 'vitest';
import { HEIGHT, PLAYER_HALF_H } from '../game/constants';
import type { Roof } from '../game/state';
import { PRESENT_POINTS } from '../game/systems/score';
import { playing, step, stepN } from './helpers';

describe('collisions and score', () => {
  it('hitting a roof ends the run', () => {
    const base = playing(1);
    const { x, y } = base.player;
    const roof: Roof = { id: 500, x: x - 40, width: 80, height: HEIGHT - y + PLAYER_HALF_H / 2, chimney: null, tree: null };
    const crashed = step({ ...base, roofs: [roof], presents: [] });
    expect(crashed.status).toBe('gameover');
  });

  it('a clear sky keeps the run going', () => {
    const s = step({ ...playing(1), roofs: [], presents: [] });
    expect(s.status).toBe('playing');
  });

  it('falling below the canvas ends the run', () => {
    const s = stepN({ ...playing(1), roofs: [], presents: [] }, 240);
    expect(s.status).toBe('gameover');
    expect(s.player.y + PLAYER_HALF_H).toBeGreaterThan(HEIGHT);
  });

  it('the world stops after game over', () => {
    const over = stepN({ ...playing(1), roofs: [], presents: [] }, 240);
    const later = stepN(over, 30);
    expect(later.status).toBe('gameover');
    expect(later.player).toEqual(over.player);
    expect(later.distance).toBe(over.distance);
  });

  it('touching a present adds 10 and removes it', () => {
    const base = playing(1);
    const present = { id: 900, x: base.player.x, y: base.player.y };
    const s = step({ ...base, roofs: [], presents: [present] });
    expect(PRESENT_POINTS).toBe(10);
    expect(s.score).toBe(10);
    expect(s.presents.find((p) => p.id === 900)).toBeUndefined();
  });

  it('a present out of reach is not collected', () => {
    const base = playing(1);
    const present = { id: 901, x: base.player.x, y: base.player.y + 200 };
    const s = step({ ...base, roofs: [], presents: [present] });
    expect(s.score).toBe(0);
    expect(s.presents.some((p) => p.id === 901)).toBe(true);
  });
});
