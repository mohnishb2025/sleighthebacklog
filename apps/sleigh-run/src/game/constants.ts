export const WIDTH = 960;
export const HEIGHT = 540;

export const PLAYER_X = 220;
export const PLAYER_START_Y = 200;
/** Half extents of the sleigh hitbox, centred on player.x / player.y. */
export const PLAYER_HALF_W = 28;
export const PLAYER_HALF_H = 13;

/** px/s^2 */
export const GRAVITY = 1100;
/** Vertical velocity set by an impulse, px/s (negative is up). */
export const FLAP_VELOCITY = -380;
export const MAX_FALL_SPEED = 650;
export const FLAP_COOLDOWN_MS = 200;

/** World scroll speed, px/s. */
export const BASE_SPEED = 220;
/** Speed gained per second of play, px/s^2. */
export const SPEED_GAIN = 4;
export const MAX_SPEED = 460;

/** Presents are squares of this size, centred on present.x / present.y. */
export const PRESENT_SIZE = 24;

/** Christmas trees stand on the ground in the gaps between roofs. */
export const TREE_WIDTH = 52;
export const TREE_HEIGHT = 80;
/** The ground line: the bottom of the canvas, visible in the gaps between roofs. */
export const GROUND_Y = HEIGHT;

export const PALETTE = {
  night: '#0B1026',
  deep: '#141B3D',
  snow: '#F2F4FF',
  amber: '#F5B942',
  pine: '#2E8B57',
  red: '#E5484D',
  muted: '#8C95BA',
} as const;
