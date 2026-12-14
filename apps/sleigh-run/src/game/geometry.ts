import { FIRE_BEAM_HALF_H, HEIGHT, PLAYER_HALF_H, PLAYER_HALF_W, PRESENT_SIZE, WIDTH } from './constants';
import type { Coal, Player, Present, Roof } from './state';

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

/** The coal itself: deadly in every phase. */
export function coalBox(c: Coal): Box {
  const r = c.radius;
  return { left: c.x - r, top: c.y - r, right: c.x + r, bottom: c.y + r };
}

/** The fire beam of a coal: a horizontal band at the coal's height across the whole screen. Deadly only while the coal is firing. */
export function fireBeamBox(c: Coal): Box {
  return { left: 0, top: c.y - FIRE_BEAM_HALF_H, right: WIDTH, bottom: c.y + FIRE_BEAM_HALF_H };
}

export function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
