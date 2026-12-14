import type { StepInput } from '../actions';
import {
  COAL_CHANCE,
  COAL_MIN_Y,
  COAL_RADIUS,
  COAL_ROOF_CLEARANCE,
  HEIGHT,
  PALETTE,
  TREE_HEIGHT,
  TREE_WIDTH,
  WIDTH,
} from '../constants';
import { createRng, type Rng } from '../rng';
import type { Coal, GameState, Present, Roof, Tree } from '../state';
import { rollIdleMs } from './coals';

export const ROOF_MIN_WIDTH = 140;
export const ROOF_MAX_WIDTH = 280;
export const ROOF_MIN_GAP = 70;
export const ROOF_MAX_GAP = 170;
export const ROOF_MIN_HEIGHT = 60;
export const ROOF_MAX_HEIGHT = 230;
/** Largest height change between neighbouring roofs. */
export const ROOF_MAX_STEP = 110;
export const CHIMNEY_CHANCE = 0.55;
export const PRESENT_CHANCE = 0.75;
/** Keep roofs generated this far past the right edge. */
export const SPAWN_AHEAD = 240;
/** Remove things once they are this far past the left edge. */
const CULL_MARGIN = 40;
const PRESENT_TOP = 90;
const PRESENT_ROOF_CLEARANCE = 50;

/** Removes off-screen roofs, presents, trees and coals and spawns new ones ahead. */
export function spawn(state: GameState, _input: StepInput, _dt: number): GameState {
  const roofs = state.roofs.filter((r) => r.x + r.width > -CULL_MARGIN);
  const presents = state.presents.filter((p) => p.x > -CULL_MARGIN);
  const trees = state.trees.filter((t) => t.x + t.width > -CULL_MARGIN);
  // A warning or firing coal keeps its beam until the cycle ends, even once it has scrolled off.
  const coals = state.coals.filter((c) => c.phase !== 'idle' || c.x + c.radius > -CULL_MARGIN);
  return fillWorld({ ...state, roofs, presents, trees, coals });
}

/** A coal hanging over the roof at `roofX`/`roofWidth`/`roofHeight`, placed by the PRNG at a random spot and level. */
export function placeCoal(id: number, rng: Rng, roofX: number, roofWidth: number, roofHeight: number): Coal {
  const r = COAL_RADIUS;
  const x = Math.round(rng.range(roofX + r + 10, roofX + roofWidth - r - 10));
  const y = Math.round(rng.range(COAL_MIN_Y, HEIGHT - roofHeight - COAL_ROOF_CLEARANCE));
  return { id, x, y, radius: r, phase: 'idle', phaseMs: rollIdleMs(rng), charge: 0, fired: 0 };
}

/** A tree whose trunk base rests on the ground line, with its left edge at x. */
export function plantTree(id: number, x: number, groundY: number): Tree {
  const baseY = groundY;
  return {
    id,
    x,
    y: baseY - TREE_HEIGHT,
    width: TREE_WIDTH,
    height: TREE_HEIGHT,
    baseY,
    color: PALETTE.pine,
    planted: baseY === groundY,
  };
}

/** Appends roofs (with a tree and maybe a present in each gap, and maybe a coal above) until the world reaches past the right edge. */
export function fillWorld(state: GameState): GameState {
  const rng = createRng(state.rngState);
  const roofs: Roof[] = [...state.roofs];
  const presents: Present[] = [...state.presents];
  const trees: Tree[] = [...state.trees];
  const coals: Coal[] = [...state.coals];
  let nextId = state.nextId;

  const last = roofs[roofs.length - 1];
  let lastRight = last ? last.x + last.width : WIDTH;
  let lastHeight = last ? last.height : ROOF_MIN_HEIGHT;
  if (lastRight >= WIDTH + SPAWN_AHEAD) return state;

  while (lastRight < WIDTH + SPAWN_AHEAD) {
    const gap = Math.round(rng.range(ROOF_MIN_GAP, ROOF_MAX_GAP));
    const width = Math.round(rng.range(ROOF_MIN_WIDTH, ROOF_MAX_WIDTH));
    const height = Math.round(
      Math.min(
        ROOF_MAX_HEIGHT,
        Math.max(ROOF_MIN_HEIGHT, lastHeight + rng.range(-ROOF_MAX_STEP, ROOF_MAX_STEP)),
      ),
    );
    const chimney =
      rng.next() < CHIMNEY_CHANCE
        ? {
            offset: Math.round(rng.range(18, width - 18 - 24)),
            width: 24,
            height: Math.round(rng.range(22, 38)),
          }
        : null;
    const x = lastRight + gap;

    if (rng.next() < PRESENT_CHANCE) {
      const lowest = HEIGHT - Math.max(lastHeight, height) - PRESENT_ROOF_CLEARANCE;
      presents.push({ id: nextId++, x: lastRight + gap / 2, y: Math.round(rng.range(PRESENT_TOP, lowest)) });
    }

    // Placed from the gap alone, not the PRNG, so trees do not shift the roof layout for a seed.
    // ROOF_MIN_GAP > TREE_WIDTH, so every gap has room for a tree on the ground.
    trees.push(plantTree(nextId++, lastRight + (gap - TREE_WIDTH) / 2, state.groundY));

    const id = nextId++;
    const roof: Roof = { id, x, width, height, chimney };
    roofs.push(roof);
    // Coals float over roofs, never over gaps, so they do not sit on top of presents.
    if (rng.next() < COAL_CHANCE) coals.push(placeCoal(nextId++, rng, x, width, height));
    lastRight = x + width;
    lastHeight = height;
  }

  return { ...state, roofs, presents, trees, coals, nextId, rngState: rng.state };
}
