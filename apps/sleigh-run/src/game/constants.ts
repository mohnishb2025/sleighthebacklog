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
/** Minimum time between two impulses, ms. */
export const FLAP_COOLDOWN_MS = 200;
/** Boost charges per jump; each impulse spends one and they refill only when the sleigh lands the jump. */
export const MAX_BOOSTS = 2;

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

/** The sled that zooms past in the background, px/s; about twice the starting world speed. */
export const SLED_SPEED = 420;
export const SLED_WIDTH = 72;
/** Gap between one sled leaving the screen and the next one entering. */
export const SLED_INTERVAL_MS = 1500;
export const SLED_MIN_Y = 70;
export const SLED_MAX_Y = 190;

/** Twinkling stars in the night sky. */
export const STAR_COUNT = 48;
/** Stars stay in the upper part of the sky, above this y. */
export const STAR_MAX_Y = HEIGHT * 0.55;
export const STAR_MIN_RADIUS = 0.6;
export const STAR_MAX_RADIUS = 1.8;
/** Twinkle rate, rad/s: one full twinkle takes roughly 2.4 to 5.2 s. */
export const STAR_MIN_SPEED = 1.2;
export const STAR_MAX_SPEED = 2.6;
/** Brightness swings STAR_TWINKLE either side of STAR_BRIGHTNESS, so it stays inside 0..1. */
export const STAR_BRIGHTNESS = 0.5;
export const STAR_TWINKLE = 0.35;

/** Lumps of coal floating in the air above the roofs. Touching one ends the run. */
export const COAL_RADIUS = 14;
/** Chance that a newly spawned roof gets a coal floating above it. */
export const COAL_CHANCE = 0.5;
/** Coals float between this y and COAL_ROOF_CLEARANCE above the roof top. */
export const COAL_MIN_Y = 70;
export const COAL_ROOF_CLEARANCE = 70;
/**
 * A coal waits a random time in this range (ms) before its next beam. The wait only counts down
 * while it is on screen, and a coal crosses the screen in about 4 s, so most coals fire once on the way past.
 */
export const COAL_IDLE_MIN_MS = 900;
export const COAL_IDLE_MAX_MS = 2800;
/** Warning: the coal glows brighter and the beam line is previewed for this long before it fires. */
export const COAL_WARN_MS = 900;
/** The fire beam burns across the whole screen for this long. */
export const COAL_FIRE_MS = 600;
/** Half-height of the beam hazard: covers the solid flame with a little margin, so brushing close to it also ends the run. The flickering tongues and glow outside it are harmless. */
export const FIRE_BEAM_HALF_H = 12;

export const PALETTE = {
  night: '#0B1026',
  deep: '#141B3D',
  snow: '#F2F4FF',
  amber: '#F5B942',
  pine: '#2E8B57',
  red: '#E5484D',
  muted: '#8C95BA',
  coal: '#23232E',
  ember: '#FF6A1A',
} as const;
