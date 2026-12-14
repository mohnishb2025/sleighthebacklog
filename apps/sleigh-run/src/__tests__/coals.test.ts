import { describe, expect, it } from 'vitest';
import { NO_INPUT, pressing } from '../game/actions';
import {
  COAL_FIRE_MS,
  COAL_IDLE_MAX_MS,
  COAL_IDLE_MIN_MS,
  COAL_MIN_Y,
  COAL_RADIUS,
  COAL_ROOF_CLEARANCE,
  COAL_WARN_MS,
  FIRE_BEAM_HALF_H,
  HEIGHT,
  PLAYER_HALF_H,
  PLAYER_HALF_W,
  WIDTH,
} from '../game/constants';
import { coalBox, overlaps, presentBox, roofBox } from '../game/geometry';
import { STEP_SECONDS } from '../game/loop';
import { createInitialState, type Coal, type GameState } from '../game/state';
import { coals as coalsSystem } from '../game/systems/coals';
import { ROOF_MAX_GAP, ROOF_MAX_WIDTH, SPAWN_AHEAD } from '../game/systems/spawn';
import { update } from '../game/update';
import { playing, step, stepN } from './helpers';

const MS = STEP_SECONDS * 1000;
const stepsFor = (ms: number): number => Math.round(ms / MS);

function coal(over: Partial<Coal> = {}): Coal {
  return { id: 7000, x: 700, y: 300, radius: COAL_RADIUS, phase: 'idle', phaseMs: 3000, charge: 0, fired: 0, ...over };
}

const firing = (over: Partial<Coal> = {}): Coal => coal({ phase: 'firing', phaseMs: COAL_FIRE_MS, charge: 1, fired: 1, ...over });

/** An open sky with only the given coals, the sleigh hanging at `y`, so anything that ends the run is a coal. */
function arena(cs: Coal[], y: number, seed = 1): GameState {
  const s = playing(seed);
  return { ...s, roofs: [], presents: [], trees: [], coals: cs, player: { ...s.player, y, vy: 0 } };
}

/** Plays through update() with the sleigh pinned at `y`, so the run only ends if a hazard reaches that height. */
function hoverN(s: GameState, y: number, n: number, onStep?: (next: GameState) => void): GameState {
  for (let i = 0; i < n; i++) {
    s = update({ ...s, player: { ...s.player, y, vy: 0 } }, NO_INPUT, STEP_SECONDS);
    onStep?.(s);
  }
  return s;
}

/** The sky above every coal and beam: a sleigh here can never be hit. */
const SAFE_Y = COAL_MIN_Y - Math.max(COAL_RADIUS, FIRE_BEAM_HALF_H) - PLAYER_HALF_H - 4;

describe('coals', () => {
  it('float at various levels and spots above the roofs, clear of presents, and keep coming', () => {
    const all: Coal[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      const start = createInitialState(seed);
      hoverN({ ...start, status: 'playing' }, SAFE_Y, 1200, (s) => {
        expect(s.status).toBe('playing');
        for (const c of s.coals) {
          expect(c.radius).toBe(COAL_RADIUS);
          expect(c.y).toBeGreaterThanOrEqual(COAL_MIN_Y);
          expect(c.x).toBeLessThan(WIDTH + SPAWN_AHEAD + ROOF_MAX_GAP + ROOF_MAX_WIDTH);
          // Every coal hangs over exactly one roof, well above it (a lit coal may outlive its roof past the left edge).
          if (c.x - c.radius >= 0) {
            const under = s.roofs.filter((r) => c.x - c.radius >= r.x && c.x + c.radius <= r.x + r.width);
            expect(under).toHaveLength(1);
            expect(c.y + c.radius).toBeLessThanOrEqual(roofBox(under[0]!).top - COAL_ROOF_CLEARANCE + c.radius);
          }
          for (const p of s.presents) expect(overlaps(coalBox(c), presentBox(p))).toBe(false);
          if (!all.some((o) => o.id === c.id && o.y === c.y)) all.push(c);
        }
      });
      // The first roof under the sleigh never carries a coal, so every run starts fair.
      for (const c of start.coals) expect(c.x - c.radius).toBeGreaterThan(start.player.x + PLAYER_HALF_W + 200);
      // Coals do not pile up: at most a handful are in the world at once.
      expect(start.coals.length).toBeLessThanOrEqual(start.roofs.length);
    }
    expect(all.length).toBeGreaterThan(30);
    expect(new Set(all.map((c) => c.y)).size).toBeGreaterThan(10);
    expect(new Set(all.map((c) => Math.round(c.x))).size).toBeGreaterThan(10);
    // Spread over the sky: some high, some low.
    const ys = all.map((c) => c.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(120);
  });

  it('end the run when the sleigh touches one, even while it is idle', () => {
    const y = 260;
    const px = playing(1).player.x;
    const hit = step(arena([coal({ x: px, y })], y));
    expect(hit.status).toBe('gameover');
    expect(hit.gameoverReason).toBe('coal');

    // Just grazing the edge of the lump counts.
    const graze = step(arena([coal({ x: px + PLAYER_HALF_W + COAL_RADIUS - 2, y })], y));
    expect(graze.status).toBe('gameover');
    expect(graze.gameoverReason).toBe('coal');

    // A coal just out of reach does not (the world scrolls a few px during the step).
    const miss = step(arena([coal({ x: px + PLAYER_HALF_W + COAL_RADIUS + 8, y })], y));
    expect(miss.status).toBe('playing');
    expect(miss.gameoverReason).toBeNull();
  });

  it('kill with a fire beam across the whole screen, whichever part of the line the sleigh is on', () => {
    const y = 260;
    for (const x of [COAL_RADIUS, 500, 700, WIDTH - COAL_RADIUS]) {
      const burnt = step(arena([firing({ x, y })], y));
      expect(burnt.status).toBe('gameover');
      expect(burnt.gameoverReason).toBe('fire');
    }
    // Getting close to the fire is enough: the beam hazard is a little taller than the sleigh's reach.
    const close = step(arena([firing({ x: 800, y: y + PLAYER_HALF_H + FIRE_BEAM_HALF_H - 3 })], y));
    expect(close.status).toBe('gameover');
    expect(close.gameoverReason).toBe('fire');
    // Above or below the line is safe.
    const under = step(arena([firing({ x: 800, y: y + PLAYER_HALF_H + FIRE_BEAM_HALF_H + 4 })], y));
    expect(under.status).toBe('playing');
    const over = step(arena([firing({ x: 800, y: y - PLAYER_HALF_H - FIRE_BEAM_HALF_H - 4 })], y));
    expect(over.status).toBe('playing');
  });

  it('only burn while firing: the warning and idle phases are harmless', () => {
    const y = 260;
    const idle = step(arena([coal({ x: 800, y })], y));
    expect(idle.status).toBe('playing');
    const warning = step(arena([coal({ x: 800, y, phase: 'warning', phaseMs: 5 * MS, charge: 0.9 })], y));
    expect(warning.status).toBe('playing');
  });

  it('show a warning animation before every beam: charge rises 0 -> 1, then the beam fires, then the coal cools', () => {
    const waitMs = 10 * MS;
    let s = arena([coal({ x: 700, y: 300, phaseMs: waitMs })], SAFE_Y);
    const phases: string[] = [];
    let lastCharge = -1;

    s = hoverN(s, SAFE_Y, 9, (n) => phases.push(n.coals[0]!.phase));
    expect(phases).toHaveLength(9);
    expect(phases.every((p) => p === 'idle')).toBe(true);
    expect(s.coals[0]!.charge).toBe(0);

    // The step the wait runs out starts the warning.
    s = hoverN(s, SAFE_Y, 1);
    expect(s.coals[0]!.phase).toBe('warning');
    expect(s.coals[0]!.charge).toBe(0);
    expect(s.coals[0]!.fired).toBe(0);

    const warnSteps = stepsFor(COAL_WARN_MS);
    s = hoverN(s, SAFE_Y, warnSteps - 1, (n) => {
      const c = n.coals[0]!;
      expect(c.phase).toBe('warning');
      expect(c.charge).toBeGreaterThan(lastCharge);
      expect(c.charge).toBeLessThanOrEqual(1);
      lastCharge = c.charge;
    });
    // The warning is long enough to see and react to.
    expect(COAL_WARN_MS).toBeGreaterThanOrEqual(600);

    s = hoverN(s, SAFE_Y, 1);
    expect(s.coals[0]!.phase).toBe('firing');
    expect(s.coals[0]!.charge).toBe(1);
    expect(s.coals[0]!.fired).toBe(1);

    const fireSteps = stepsFor(COAL_FIRE_MS);
    s = hoverN(s, SAFE_Y, fireSteps - 1, (n) => expect(n.coals[0]!.phase).toBe('firing'));
    s = hoverN(s, SAFE_Y, 1);
    const cooled = s.coals[0]!;
    expect(cooled.phase).toBe('idle');
    expect(cooled.charge).toBe(0);
    expect(cooled.phaseMs).toBeGreaterThanOrEqual(COAL_IDLE_MIN_MS);
    expect(cooled.phaseMs).toBeLessThanOrEqual(COAL_IDLE_MAX_MS);
    expect(s.status).toBe('playing');
  });

  it('never fires without warning first', () => {
    let s = arena([coal({ x: 400, y: 300, phaseMs: 500 }), coal({ id: 7001, x: 850, y: 400, phaseMs: 800 })], SAFE_Y);
    let prev = s.coals.map((c) => c.phase);
    hoverN(s, SAFE_Y, 1800, (n) => {
      n.coals.forEach((c, i) => {
        if (c.phase === 'firing') expect(['warning', 'firing']).toContain(prev[i]);
      });
      prev = n.coals.map((c) => c.phase);
    });
  });

  it('wait only while on screen, and only one coal warns or fires at a time', () => {
    const waitMs = 6 * MS;
    const offScreen = coal({ id: 1, x: WIDTH + 100, y: 150, phaseMs: waitMs });
    const a = coal({ id: 2, x: 300, y: 250, phaseMs: waitMs });
    const b = coal({ id: 3, x: 800, y: 400, phaseMs: waitMs });
    let s = arena([offScreen, a, b], SAFE_Y);
    // Stop the world so the off-screen coal stays off screen.
    s = { ...s, speed: 0 };
    const frozen = (st: GameState): GameState => ({ ...st, speed: 0 });

    for (let i = 0; i < 6; i++) s = frozen(hoverN(s, SAFE_Y, 1));
    const [off, ca, cb] = s.coals as [Coal, Coal, Coal];
    expect(off.phase).toBe('idle');
    expect(off.phaseMs).toBe(waitMs);
    expect([ca.phase, cb.phase].sort()).toEqual(['idle', 'warning']);
    const waiting = ca.phase === 'idle' ? ca : cb;
    expect(waiting.phaseMs).toBe(0);

    // While the first one warns and fires, the other holds; it starts the step after the beam ends.
    const busySteps = stepsFor(COAL_WARN_MS) + stepsFor(COAL_FIRE_MS);
    for (let i = 0; i < busySteps - 1; i++) {
      expect(s.coals.filter((c) => c.phase !== 'idle')).toHaveLength(1);
      s = frozen(hoverN(s, SAFE_Y, 1));
    }
    expect(s.coals.filter((c) => c.phase !== 'idle')).toHaveLength(1);
    s = frozen(hoverN(s, SAFE_Y, 1));
    expect(s.coals.every((c) => c.phase === 'idle')).toBe(true);
    s = frozen(hoverN(s, SAFE_Y, 1));
    const second = s.coals.find((c) => c.id === waiting.id)!;
    expect(second.phase).toBe('warning');
    expect(s.coals.filter((c) => c.phase !== 'idle')).toHaveLength(1);
  });

  it('never start a warning they cannot finish on screen, and a lit coal keeps its beam until it ends', () => {
    // At 220 px/s a coal 100 px from the left edge would be gone before the beam; it holds its wait at 0 instead.
    const nearEdge = hoverN(arena([coal({ x: 100, y: 300, phaseMs: MS })], SAFE_Y), SAFE_Y, 1);
    expect(nearEdge.coals[0]!.phase).toBe('idle');
    expect(nearEdge.coals[0]!.phaseMs).toBe(0);
    // The same coal further right starts warning as soon as its wait runs out.
    const open = hoverN(arena([coal({ x: 400, y: 300, phaseMs: MS })], SAFE_Y), SAFE_Y, 1);
    expect(open.coals[0]!.phase).toBe('warning');

    // A firing coal that has scrolled off the left edge is not culled; its beam still spans the screen and kills.
    const y = 260;
    const burnt = step(arena([firing({ x: -100, y })], y));
    expect(burnt.gameoverReason).toBe('fire');
    const fireSteps = stepsFor(COAL_FIRE_MS);
    const ours = (s: GameState): Coal[] => s.coals.filter((c) => c.id === 7000);
    const lit = hoverN(arena([firing({ x: -100, y })], SAFE_Y), SAFE_Y, fireSteps - 1);
    expect(ours(lit)).toHaveLength(1);
    expect(ours(lit)[0]!.phase).toBe('firing');
    // Once the beam ends it cools and is culled on the next step.
    const gone = hoverN(lit, SAFE_Y, 2);
    expect(ours(gone)).toHaveLength(0);
  });

  it('scroll with the world, are culled off the left edge, freeze while paused and reset on restart', () => {
    const s0 = arena([coal({ x: 700, y: 300 })], SAFE_Y, 5);
    const s1 = step(s0);
    expect(s0.coals[0]!.x - s1.coals[0]!.x).toBeCloseTo(s1.speed * STEP_SECONDS, 6);
    expect(s1.coals[0]!.y).toBe(300);

    const gone = step(arena([coal({ x: -80, y: 300 })], SAFE_Y));
    expect(gone.coals.find((c) => c.id === 7000)).toBeUndefined();

    const paused = step(s1, pressing('pause'));
    expect(paused.paused).toBe(true);
    expect(stepN(paused, 30).coals).toEqual(paused.coals);

    const run = stepN(playing(5), 40, pressing('flap'));
    const restarted = step(run, pressing('restart'));
    expect(restarted.coals).toEqual(createInitialState(5).coals);
    expect(restarted.gameoverReason).toBeNull();
  });

  it('are deterministic for a seed, fire beams during a real run, and leave the sky above them safe', () => {
    const play = (seed: number): { end: GameState; beams: number; maxBusy: number; fired: number } => {
      let beams = 0;
      let maxBusy = 0;
      let fired = 0;
      const end = hoverN(playing(seed), SAFE_Y, 2400, (n) => {
        expect(n.status).toBe('playing');
        const busy = n.coals.filter((c) => c.phase !== 'idle').length;
        maxBusy = Math.max(maxBusy, busy);
        if (n.coals.some((c) => c.phase === 'firing')) beams++;
        for (const c of n.coals) fired = Math.max(fired, c.fired);
        for (const c of n.coals) expect(c.phase === 'firing' ? c.charge === 1 : c.phase === 'idle' ? c.charge === 0 : true).toBe(true);
      });
      return { end, beams, maxBusy, fired };
    };
    const a = play(42);
    // Beams are intermittent: they burn for some of the run, but far from all of it.
    expect(a.beams).toBeGreaterThan(stepsFor(COAL_FIRE_MS) * 2);
    expect(a.beams).toBeLessThan(2400 / 3);
    expect(a.maxBusy).toBe(1);
    expect(a.fired).toBeGreaterThan(0);
    expect(play(42).end).toEqual(a.end);
    expect(JSON.parse(JSON.stringify(a.end))).toEqual(a.end);
  });

  it('the system is pure, and the title screen never ticks a coal', () => {
    const s = arena([coal({ x: 700, y: 300, phaseMs: 50 })], SAFE_Y);
    const snapshot = JSON.stringify(s);
    coalsSystem(s, NO_INPUT, STEP_SECONDS);
    expect(JSON.stringify(s)).toBe(snapshot);

    const title = createInitialState(42);
    expect(stepN(title, 240).coals).toEqual(title.coals);
  });

  it('records why the run ended, for roofs and falls too', () => {
    const fell = stepN({ ...playing(1), roofs: [], presents: [], coals: [] }, 240);
    expect(fell.status).toBe('gameover');
    expect(fell.gameoverReason).toBe('fell');
    const base = playing(1);
    const roof = { id: 500, x: base.player.x - 40, width: 80, height: HEIGHT - base.player.y + PLAYER_HALF_H / 2, chimney: null };
    expect(step({ ...base, roofs: [roof], presents: [], coals: [] }).gameoverReason).toBe('roof');
  });
});
