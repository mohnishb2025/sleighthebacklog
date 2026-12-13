import { HEIGHT, PLAYER_HALF_H, PLAYER_HALF_W, PRESENT_SIZE } from './constants';
import type { Player, Present, Roof } from './state';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function playerBox(p: Player): Box {
  return {
    left: p.x - PLAYER_HALF_W,
    top: p.y - PLAYER_HALF_H,
    right: p.x + PLAYER_HALF_W,
    bottom: p.y + PLAYER_HALF_H,
  };
}

export function roofBox(r: Roof): Box {
  return { left: r.x, top: HEIGHT - r.height, right: r.x + r.width, bottom: HEIGHT };
}

export function presentBox(p: Present): Box {
  const h = PRESENT_SIZE / 2;
  return { left: p.x - h, top: p.y - h, right: p.x + h, bottom: p.y + h };
}

export function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
