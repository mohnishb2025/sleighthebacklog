import type { StepInput } from '../actions';
import { COAL_FIRE_MS, COAL_IDLE_MAX_MS, COAL_IDLE_MIN_MS, COAL_WARN_MS, WIDTH } from '../constants';
import { createRng, type Rng } from '../rng';
import type { Coal, GameState } from '../state';

/** A fresh random wait before a coal's next beam, ms. */
export function rollIdleMs(rng: Rng): number {
  return Math.round(rng.range(COAL_IDLE_MIN_MS, COAL_IDLE_MAX_MS));
}

/** True while any part of the coal is inside the canvas horizontally. */
export function coalOnScreen(c: Coal): boolean {
  return c.x + c.radius > 0 && c.x - c.radius < WIDTH;
}

/** True when the coal's centre will still be on screen when its warning ends, so the player sees the whole build-up. */
export function canStartWarning(c: Coal, speed: number): boolean {
  return coalOnScreen(c) && c.x - (speed * COAL_WARN_MS) / 1000 > 0;
}

/**
 * Runs every coal through its cycle: idle -> warning -> firing -> idle.
 * The idle wait only counts down while the coal is on screen, and the warning only starts
 * while the coal will stay visible through it, so a beam never comes without a warning the
 * player could see. Only one coal may be warning or firing at a time, so the player always
 * has a line to dodge to. Warning lasts COAL_WARN_MS and shows as `charge` rising from
 * 0 to 1; the beam then burns for COAL_FIRE_MS.
 */
export function coals(state: GameState, _input: StepInput, dt: number): GameState {
  if (state.coals.length === 0) return state;
  const dtMs = dt * 1000;
  const rng = createRng(state.rngState);
  let busy = state.coals.some((c) => c.phase !== 'idle');

  const next = state.coals.map((c): Coal => {
    if (c.phase === 'idle') {
      if (!coalOnScreen(c)) return c;
      let phaseMs = c.phaseMs - dtMs;
      // Float steps of 1000/60 ms do not sum exactly to the wait.
      if (phaseMs < 1e-6) phaseMs = 0;
      if (phaseMs === 0 && !busy && canStartWarning(c, state.speed)) {
        busy = true;
        return { ...c, phase: 'warning', phaseMs: COAL_WARN_MS, charge: 0 };
      }
      return { ...c, phaseMs };
    }
    if (c.phase === 'warning') {
      const phaseMs = c.phaseMs - dtMs;
      if (phaseMs < 1e-6) return { ...c, phase: 'firing', phaseMs: COAL_FIRE_MS, charge: 1, fired: c.fired + 1 };
      return { ...c, phaseMs, charge: 1 - phaseMs / COAL_WARN_MS };
    }
    const phaseMs = c.phaseMs - dtMs;
    if (phaseMs < 1e-6) return { ...c, phase: 'idle', phaseMs: rollIdleMs(rng), charge: 0 };
    return { ...c, phaseMs };
  });

  return { ...state, coals: next, rngState: rng.state };
}
