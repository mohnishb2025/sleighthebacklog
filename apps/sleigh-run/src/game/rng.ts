/**
 * mulberry32 PRNG. The whole generator state is one 32-bit integer, so it can
 * live in GameState as plain JSON.
 */
export function mulberry32(state: number): { value: number; state: number } {
  const next = (state + 0x6d2b79f5) | 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, state: next };
}

export function seedToRngState(seed: number): number {
  return Math.trunc(seed) | 0;
}

/**
 * Local helper for systems that need several random numbers in one update.
 * Read `.state` at the end and store it back into GameState.rngState.
 */
export interface Rng {
  readonly state: number;
  next(): number;
  range(min: number, max: number): number;
  int(min: number, max: number): number;
}

export function createRng(initial: number): Rng {
  let state = initial | 0;
  const next = (): number => {
    const r = mulberry32(state);
    state = r.state;
    return r.value;
  };
  return {
    get state() {
      return state;
    },
    next,
    range: (min, max) => min + next() * (max - min),
    int: (min, max) => Math.floor(min + next() * (max - min + 1)),
  };
}
