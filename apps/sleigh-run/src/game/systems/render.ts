import { FIRE_BEAM_HALF_H, HEIGHT, MAX_BOOSTS, PALETTE, PLAYER_HALF_W, PRESENT_SIZE, SLED_WIDTH, WIDTH } from '../constants';
import { createRng } from '../rng';
import type { Coal, GameoverReason, GameState, Present, Roof, Tree } from '../state';



interface FarHouse {
  x: number;
  width: number;
  height: number;
  peak: number;
  window: boolean;
}

// Background decoration uses its own fixed generator so drawing never touches GameState.rngState.
const decor = createRng(0x7744c62e);

const FAR_PATTERN_WIDTH = 1200;
const FAR_HOUSES: FarHouse[] = (() => {
  const houses: FarHouse[] = [];
  let x = 0;
  while (x < FAR_PATTERN_WIDTH) {
    const width = Math.round(decor.range(50, 110));
    houses.push({
      x,
      width,
      height: Math.round(decor.range(40, 120)),
      peak: Math.round(decor.range(14, 34)),
      window: decor.next() < 0.5,
    });
    x += width + Math.round(decor.range(4, 30));
  }
  return houses;
})();

/** Deterministic 0..1 hash so window lights stay stable as a roof scrolls. */
function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(c + 1, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

/** Thickness of the snow lying on the ground line, px. */
const GROUND_SNOW_DEPTH = 6;

export const FONT = 'ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace';

const GAMEOVER_LINES: Record<GameoverReason, string> = {
  roof: 'Crashed into a rooftop',
  fell: 'Fell out of the sky',
  coal: 'Flew into a lump of coal',
  fire: 'Burnt by coal fire',
};

/** Draws the whole frame from state. Never mutates state. */
export function render(ctx: CanvasRenderingContext2D, state: GameState): void {
  ctx.save();
  drawSky(ctx, state);
  drawFarHouses(ctx, state);
  drawSled(ctx, state);
  drawGround(ctx, state);
  for (const tree of state.trees) drawTree(ctx, tree);
  for (const roof of state.roofs) drawRoof(ctx, roof);
  for (const present of state.presents) drawPresent(ctx, present, state.tick);
  for (const coal of state.coals) {
    if (coal.phase === 'warning') drawBeamWarning(ctx, coal, state.tick);
    else if (coal.phase === 'firing') drawFireBeam(ctx, coal, state.tick);
  }
  for (const coal of state.coals) drawCoal(ctx, coal, state.tick);
  drawSleigh(ctx, state);
  drawSnow(ctx, state);
  drawHud(ctx, state);
  if (state.status === 'title') drawTitle(ctx);
  if (state.status === 'gameover') drawGameOver(ctx, state);
  if (state.paused) drawPauseOverlay(ctx);
  ctx.restore();
}

function drawSky(ctx: CanvasRenderingContext2D, state: GameState): void {
  const sky = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  sky.addColorStop(0, PALETTE.night);
  sky.addColorStop(1, PALETTE.deep);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.fillStyle = PALETTE.snow;
  for (const s of state.fx.stars) {
    ctx.globalAlpha = s.brightness;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Crescent moon: a lit disc with a sky-coloured disc over one side.
  const mx = 810;
  const my = 92;
  ctx.fillStyle = PALETTE.amber;
  ctx.globalAlpha = 0.12;
  ctx.beginPath();
  ctx.arc(mx, my, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = PALETTE.snow;
  ctx.beginPath();
  ctx.arc(mx, my, 40, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PALETTE.night;
  ctx.beginPath();
  ctx.arc(mx + 16, my - 10, 34, 0, Math.PI * 2);
  ctx.fill();
}

function drawSnow(ctx: CanvasRenderingContext2D, state: GameState): void {
  // One path for all flakes keeps this to a single fill call per frame.
  ctx.fillStyle = PALETTE.snow;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  for (const f of state.fx.snow.flakes) {
    ctx.moveTo(f.x + f.r, f.y);
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawFarHouses(ctx: CanvasRenderingContext2D, state: GameState): void {
  const offset = (state.distance * 0.25) % FAR_PATTERN_WIDTH;
  const base = HEIGHT;
  for (let repeat = 0; repeat < 2; repeat++) {
    for (const h of FAR_HOUSES) {
      const x = h.x - offset + repeat * FAR_PATTERN_WIDTH;
      if (x > WIDTH || x + h.width < 0) continue;
      const top = base - h.height;
      ctx.fillStyle = '#1B2350';
      ctx.beginPath();
      ctx.moveTo(x, base);
      ctx.lineTo(x, top);
      ctx.lineTo(x + h.width / 2, top - h.peak);
      ctx.lineTo(x + h.width, top);
      ctx.lineTo(x + h.width, base);
      ctx.closePath();
      ctx.fill();
      if (h.window) {
        ctx.fillStyle = PALETTE.amber;
        ctx.globalAlpha = 0.35;
        ctx.fillRect(x + h.width / 2 - 5, top + 14, 10, 10);
        ctx.globalAlpha = 1;
      }
    }
  }
}

function drawRoof(ctx: CanvasRenderingContext2D, roof: Roof): void {
  const top = HEIGHT - roof.height;
  const x = roof.x;

  if (roof.chimney) {
    const c = roof.chimney;
    ctx.fillStyle = PALETTE.red;
    ctx.fillRect(x + c.offset, top - c.height, c.width, c.height + 2);
    ctx.fillStyle = '#B8373B';
    ctx.fillRect(x + c.offset, top - c.height + 12, c.width, 3);
    ctx.fillStyle = PALETTE.snow;
    ctx.fillRect(x + c.offset - 3, top - c.height - 5, c.width + 6, 6);
  }

  ctx.fillStyle = PALETTE.deep;
  ctx.fillRect(x, top, roof.width, roof.height);
  ctx.strokeStyle = '#2A3366';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, top + 1, roof.width - 2, roof.height);

  // Snow along the roof line.
  ctx.fillStyle = PALETTE.snow;
  ctx.fillRect(x - 4, top - 4, roof.width + 8, 8);
  for (let sx = x + 6; sx < x + roof.width - 6; sx += 22) {
    ctx.beginPath();
    ctx.arc(sx + 6, top + 4, 4, 0, Math.PI);
    ctx.fill();
  }

  const cols = Math.max(1, Math.floor((roof.width - 24) / 34));
  const rows = Math.max(0, Math.floor((roof.height - 30) / 40));
  const span = cols * 34 - 14;
  const startX = x + (roof.width - span) / 2;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const lit = hash(roof.id, row, col) < 0.55;
      const wx = startX + col * 34;
      const wy = top + 22 + row * 40;
      ctx.fillStyle = lit ? PALETTE.amber : '#232C5C';
      ctx.fillRect(wx, wy, 20, 22);
      if (lit) {
        ctx.fillStyle = '#C98F22';
        ctx.fillRect(wx + 9, wy, 2, 22);
        ctx.fillRect(wx, wy + 10, 20, 2);
      }
    }
  }
}

function drawGround(ctx: CanvasRenderingContext2D, state: GameState): void {
  ctx.fillStyle = PALETTE.snow;
  ctx.fillRect(0, state.groundY - GROUND_SNOW_DEPTH, WIDTH, GROUND_SNOW_DEPTH);
}

function drawTree(ctx: CanvasRenderingContext2D, tree: Tree): void {
  const { width: w, height: h, baseY } = tree;
  if (tree.x > WIDTH || tree.x + w < 0) return;
  const cx = tree.x + w / 2;
  const trunkH = h * 0.14;
  const foliageBottom = baseY - trunkH;
  // The star sits on the tip, so the whole drawing stays inside tree.y .. tree.baseY.
  const foliageTop = tree.y + 6;
  const tierStep = 0.6;
  const tierH = (foliageBottom - foliageTop) / (1 + 2 * tierStep);

  ctx.fillStyle = '#6B4423';
  ctx.fillRect(cx - w * 0.07, foliageBottom - 1, w * 0.14, trunkH + 1);

  // Three stacked tiers, widest at the bottom.
  ctx.fillStyle = tree.color;
  for (let i = 0; i < 3; i++) {
    const bottom = foliageBottom - i * tierH * tierStep;
    const half = (w / 2) * (1 - i * 0.28);
    ctx.beginPath();
    ctx.moveTo(cx - half, bottom);
    ctx.lineTo(cx, bottom - tierH);
    ctx.lineTo(cx + half, bottom);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = PALETTE.red;
  ctx.fillRect(cx - 12, foliageBottom - 9, 5, 5);
  ctx.fillRect(cx - 3, foliageBottom - 2 * tierH * tierStep - 10, 5, 5);
  ctx.fillStyle = PALETTE.amber;
  ctx.fillRect(cx + 4, foliageBottom - tierH * tierStep - 10, 5, 5);
  ctx.beginPath();
  ctx.arc(cx, tree.y + 5, 4, 0, Math.PI * 2);
  ctx.fill();

  // Snow banked up around the trunk where it meets the ground.
  ctx.fillStyle = PALETTE.snow;
  ctx.beginPath();
  ctx.ellipse(cx, baseY, w * 0.45, GROUND_SNOW_DEPTH + 3, 0, Math.PI, Math.PI * 2);
  ctx.fill();
}
function drawPresent(ctx: CanvasRenderingContext2D, present: Present, tick: number): void {
  const bob = Math.sin(tick * 0.08 + present.id) * 3;
  const s = PRESENT_SIZE;
  const x = present.x - s / 2;
  const y = present.y - s / 2 + bob;
  ctx.fillStyle = present.id % 2 === 0 ? PALETTE.pine : PALETTE.red;
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = PALETTE.amber;
  ctx.fillRect(x + s / 2 - 2, y, 4, s);
  ctx.fillRect(x, y + s / 2 - 2, s, 4);
  ctx.beginPath();
  ctx.ellipse(x + s / 2 - 5, y - 3, 5, 3, -0.5, 0, Math.PI * 2);
  ctx.ellipse(x + s / 2 + 5, y - 3, 5, 3, 0.5, 0, Math.PI * 2);
  ctx.fill();
}

/** A flicker in 0..1 that changes every step; cheap and allocation-free. */
function flicker(tick: number, salt: number): number {
  return hash(tick, salt, 0x5eed);
}

/** Faint preview of where the beam will burn, shown while a coal is warning. */
function drawBeamWarning(ctx: CanvasRenderingContext2D, coal: Coal, tick: number): void {
  const pulse = 0.5 + 0.5 * Math.sin(tick * 0.45);
  ctx.save();
  ctx.strokeStyle = PALETTE.ember;
  ctx.lineWidth = 2;
  ctx.setLineDash([14, 10]);
  ctx.lineDashOffset = -tick * 2;
  ctx.globalAlpha = 0.15 + 0.55 * coal.charge * pulse;
  ctx.beginPath();
  ctx.moveTo(0, coal.y);
  ctx.lineTo(WIDTH, coal.y);
  ctx.stroke();
  ctx.restore();
}

/** The fire beam of a firing coal: a screen-wide band of flame at the coal's height. */
function drawFireBeam(ctx: CanvasRenderingContext2D, coal: Coal, tick: number): void {
  const y = coal.y;
  const h = FIRE_BEAM_HALF_H;
  const f = flicker(tick, coal.id);

  // Outer glow.
  ctx.fillStyle = PALETTE.red;
  ctx.globalAlpha = 0.28 + 0.1 * f;
  ctx.fillRect(0, y - h - 6, WIDTH, 2 * (h + 6));
  // Flame body.
  ctx.fillStyle = PALETTE.ember;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(0, y - h + 3, WIDTH, 2 * h - 6);
  // White-hot core.
  ctx.fillStyle = PALETTE.amber;
  ctx.globalAlpha = 1;
  ctx.fillRect(0, y - 3, WIDTH, 6);
  ctx.fillStyle = PALETTE.snow;
  ctx.globalAlpha = 0.7 + 0.3 * f;
  ctx.fillRect(0, y - 1, WIDTH, 2);

  // Tongues of flame licking off both edges of the beam.
  ctx.fillStyle = PALETTE.ember;
  ctx.globalAlpha = 0.8;
  ctx.beginPath();
  for (let x = ((tick * 6) % 36) - 36; x < WIDTH + 36; x += 36) {
    const n = hash(Math.round(x / 36), tick >> 1, coal.id);
    const tall = 6 + n * 10;
    ctx.moveTo(x - 7, y - h + 3);
    ctx.lineTo(x, y - h - tall);
    ctx.lineTo(x + 7, y - h + 3);
    ctx.moveTo(x + 11, y + h - 3);
    ctx.lineTo(x + 18, y + h + tall * 0.7);
    ctx.lineTo(x + 25, y + h - 3);
  }
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** A lump of coal with glowing cracks. While warning it flares up; while firing it is white-hot. */
function drawCoal(ctx: CanvasRenderingContext2D, coal: Coal, tick: number): void {
  if (coal.x + coal.radius * 3 < 0 || coal.x - coal.radius * 3 > WIDTH) return;
  const r = coal.radius;
  const warning = coal.phase === 'warning';
  const firing = coal.phase === 'firing';
  const pulse = 0.5 + 0.5 * Math.sin(tick * (warning ? 0.5 : 0.08) + coal.id);
  const heat = firing ? 1 : warning ? coal.charge : 0;

  ctx.save();
  ctx.translate(coal.x, coal.y);

  // Heat halo: three soft discs that grow and pulse faster as the coal is about to fire.
  const haloR = r * (1.6 + 1.4 * heat + 0.4 * pulse * (warning ? 1 : 0.3));
  ctx.fillStyle = firing ? PALETTE.amber : PALETTE.ember;
  for (let i = 3; i >= 1; i--) {
    ctx.globalAlpha = (0.08 + 0.2 * heat + 0.05 * pulse) * (4 - i) * 0.5;
    ctx.beginPath();
    ctx.arc(0, 0, haloR * (i / 3), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // The lump: an irregular hexagon.
  ctx.fillStyle = PALETTE.coal;
  ctx.beginPath();
  ctx.moveTo(-r, -r * 0.3);
  ctx.lineTo(-r * 0.5, -r);
  ctx.lineTo(r * 0.45, -r * 0.85);
  ctx.lineTo(r, -r * 0.05);
  ctx.lineTo(r * 0.6, r);
  ctx.lineTo(-r * 0.55, r * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#3A3A48';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Glowing cracks: ember-coloured, brighter with heat, white-hot while firing.
  ctx.strokeStyle = firing ? PALETTE.snow : heat > 0.5 ? PALETTE.amber : PALETTE.ember;
  ctx.lineWidth = 2 + heat * 1.5;
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.45 + 0.35 * pulse + 0.2 * heat;
  ctx.beginPath();
  ctx.moveTo(-r * 0.6, -r * 0.2);
  ctx.lineTo(-r * 0.1, r * 0.1);
  ctx.lineTo(r * 0.5, -r * 0.3);
  ctx.moveTo(-r * 0.1, r * 0.1);
  ctx.lineTo(r * 0.1, r * 0.65);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Sparks fly off while warning.
  if (warning) {
    ctx.fillStyle = PALETTE.amber;
    for (let i = 0; i < 5; i++) {
      const a = hash(i, coal.id, 7) * Math.PI * 2 + tick * 0.1;
      const d = r * (1.2 + ((tick * 0.9 + i * 11) % 24) / 12);
      ctx.globalAlpha = 0.9 - (d - r * 1.2) / (r * 2.4);
      ctx.fillRect(Math.cos(a) * d - 1.5, Math.sin(a) * d - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}
function drawSled(ctx: CanvasRenderingContext2D, state: GameState): void {
  const s = state.sled;
  if (!s.active) return;
  const w = SLED_WIDTH / 2;

  ctx.save();
  ctx.translate(s.x, s.y);

  // Speed streaks trailing behind (to the right, since it flies left).
  ctx.strokeStyle = PALETTE.snow;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.35;
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const y = -6 + i * 8;
    ctx.moveTo(w + 6, y);
    ctx.lineTo(w + 46 + i * 14, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Body with a curled front on the left.
  ctx.fillStyle = PALETTE.pine;
  ctx.beginPath();
  ctx.moveTo(w, -8);
  ctx.lineTo(-w + 10, -8);
  ctx.quadraticCurveTo(-w - 2, -10, -w, -16);
  ctx.quadraticCurveTo(-w - 10, -10, -w, 4);
  ctx.lineTo(w - 4, 6);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = PALETTE.amber;
  ctx.fillRect(-w + 8, -4, SLED_WIDTH - 16, 3);

  ctx.strokeStyle = PALETTE.muted;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(w, 11);
  ctx.lineTo(-w + 2, 11);
  ctx.quadraticCurveTo(-w - 8, 11, -w - 6, 4);
  ctx.stroke();

  ctx.restore();
}

function drawSleigh(ctx: CanvasRenderingContext2D, state: GameState): void {
  const p = state.player;
  const tilt = state.status === 'title' ? 0 : Math.max(-0.35, Math.min(0.45, p.vy / 900));
  const hover = state.status === 'title' ? Math.sin(state.tick * 0.06) * 4 : 0;
  const w = PLAYER_HALF_W;

  ctx.save();
  ctx.translate(p.x, p.y + hover);
  ctx.rotate(tilt);

  // Sack of gifts.
  ctx.fillStyle = PALETTE.pine;
  ctx.beginPath();
  ctx.ellipse(-w + 16, -12, 13, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PALETTE.amber;
  ctx.fillRect(-w + 13, -24, 6, 4);

  // Body: a flat-bottomed tub with a curled front.
  ctx.fillStyle = PALETTE.red;
  ctx.beginPath();
  ctx.moveTo(-w, -8);
  ctx.lineTo(w - 10, -8);
  ctx.quadraticCurveTo(w + 4, -10, w, -18);
  ctx.quadraticCurveTo(w + 12, -12, w + 2, 4);
  ctx.lineTo(-w + 4, 6);
  ctx.quadraticCurveTo(-w, 4, -w, -8);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = PALETTE.amber;
  ctx.fillRect(-w + 4, -4, 2 * w - 12, 3);

  // Runners.
  ctx.strokeStyle = PALETTE.amber;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-w + 2, 12);
  ctx.lineTo(w, 12);
  ctx.quadraticCurveTo(w + 10, 12, w + 8, 4);
  ctx.moveTo(-w + 10, 6);
  ctx.lineTo(-w + 10, 12);
  ctx.moveTo(w - 12, 6);
  ctx.lineTo(w - 12, 12);
  ctx.stroke();

  ctx.restore();
}

function drawHud(ctx: CanvasRenderingContext2D, state: GameState): void {
  ctx.font = `bold 26px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = PALETTE.night;
  ctx.globalAlpha = 0.55;
  ctx.fillRect(12, 12, 190, 38);
  ctx.globalAlpha = 1;
  ctx.fillStyle = PALETTE.snow;
  ctx.fillText(`SCORE ${state.score}`, 22, 18);

  // Boost pips: one lit disc per charge left in the current jump.
  ctx.fillStyle = PALETTE.night;
  ctx.globalAlpha = 0.55;
  ctx.fillRect(12, 56, 16 + MAX_BOOSTS * 20, 24);
  ctx.globalAlpha = 1;
  for (let i = 0; i < MAX_BOOSTS; i++) {
    const cx = 30 + i * 20;
    ctx.beginPath();
    ctx.arc(cx, 68, 6, 0, Math.PI * 2);
    if (i < state.player.boostsLeft) {
      ctx.fillStyle = PALETTE.amber;
      ctx.fill();
    } else {
      ctx.strokeStyle = PALETTE.muted;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
}

function drawPanel(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = PALETTE.night;
  ctx.globalAlpha = 0.72;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
}

function drawTitle(ctx: CanvasRenderingContext2D): void {
  drawPanel(ctx);
  ctx.fillStyle = PALETTE.amber;
  ctx.font = `bold 64px ${FONT}`;
  ctx.fillText('SLEIGH RUN', WIDTH / 2, HEIGHT / 2 - 50);
  ctx.fillStyle = PALETTE.snow;
  ctx.font = `bold 26px ${FONT}`;
  ctx.fillText('Press Space to fly', WIDTH / 2, HEIGHT / 2 + 20);
  ctx.fillStyle = PALETTE.muted;
  ctx.font = `18px ${FONT}`;
  ctx.fillText('Collect presents. Mind the rooftops and the coals.', WIDTH / 2, HEIGHT / 2 + 62);
}

function drawPauseOverlay(ctx: CanvasRenderingContext2D): void {
  drawPanel(ctx);
  ctx.fillStyle = PALETTE.snow;
  ctx.font = `bold 56px ${FONT}`;
  ctx.fillText('PAUSED', WIDTH / 2, HEIGHT / 2 - 70);
  ctx.fillStyle = PALETTE.amber;
  ctx.font = `bold 28px ${FONT}`;
  ctx.fillText('Resume (Esc)', WIDTH / 2, HEIGHT / 2);
  ctx.fillStyle = PALETTE.muted;
  ctx.font = `bold 24px ${FONT}`;
  ctx.fillText('Restart (R)', WIDTH / 2, HEIGHT / 2 + 44);
}

function drawGameOver(ctx: CanvasRenderingContext2D, state: GameState): void {
  drawPanel(ctx);
  ctx.fillStyle = PALETTE.red;
  ctx.font = `bold 60px ${FONT}`;
  ctx.fillText('GAME OVER', WIDTH / 2, HEIGHT / 2 - 50);
  ctx.fillStyle = PALETTE.snow;
  ctx.font = `bold 30px ${FONT}`;
  ctx.fillText(`Score: ${state.score}`, WIDTH / 2, HEIGHT / 2 + 14);
  ctx.fillStyle = PALETTE.muted;
  ctx.font = `20px ${FONT}`;
  if (state.gameoverReason) ctx.fillText(GAMEOVER_LINES[state.gameoverReason], WIDTH / 2, HEIGHT / 2 + 54);
  ctx.fillText('Press R to restart', WIDTH / 2, HEIGHT / 2 + 88);
}
