/** The game always updates at 60 Hz, whatever the display refresh rate. */
export const STEP_MS = 1000 / 60;
export const STEP_SECONDS = 1 / 60;
/** Cap on real time consumed per frame, so a stalled tab does not fast-forward the game. */
export const MAX_FRAME_MS = 250;

/** Adds elapsed real time to the accumulator and returns how many fixed steps to run. */
export function accumulate(accumulatorMs: number, elapsedMs: number): { steps: number; accumulatorMs: number } {
  const acc = accumulatorMs + Math.min(Math.max(elapsedMs, 0), MAX_FRAME_MS);
  const steps = Math.floor(acc / STEP_MS);
  return { steps, accumulatorMs: acc - steps * STEP_MS };
}

export interface FixedLoop {
  start(): void;
  stop(): void;
  /** Stops real-time updates. Rendering continues. */
  pause(): void;
  resume(): void;
  isPaused(): boolean;
  /** Runs exactly `frames` fixed updates now, then renders once. */
  advance(frames: number): void;
}

export interface FixedLoopOptions {
  /** One fixed update of STEP_SECONDS. */
  update: () => void;
  render: () => void;
  now?: () => number;
  requestFrame?: (cb: (time: number) => void) => number;
  cancelFrame?: (handle: number) => void;
}

export function createFixedLoop(options: FixedLoopOptions): FixedLoop {
  const now = options.now ?? (() => performance.now());
  const requestFrame = options.requestFrame ?? ((cb) => requestAnimationFrame(cb));
  const cancelFrame = options.cancelFrame ?? ((h) => cancelAnimationFrame(h));

  let handle: number | null = null;
  let paused = false;
  let last = 0;
  let accumulatorMs = 0;

  const frame = (time: number): void => {
    handle = requestFrame(frame);
    const elapsed = time - last;
    last = time;
    if (!paused) {
      const r = accumulate(accumulatorMs, elapsed);
      accumulatorMs = r.accumulatorMs;
      for (let i = 0; i < r.steps; i++) options.update();
    }
    options.render();
  };

  return {
    start() {
      if (handle !== null) return;
      last = now();
      accumulatorMs = 0;
      handle = requestFrame(frame);
    },
    stop() {
      if (handle !== null) cancelFrame(handle);
      handle = null;
    },
    pause() {
      paused = true;
    },
    resume() {
      if (!paused) return;
      paused = false;
      accumulatorMs = 0;
      last = now();
    },
    isPaused: () => paused,
    advance(frames) {
      for (let i = 0; i < frames; i++) options.update();
      options.render();
    },
  };
}
