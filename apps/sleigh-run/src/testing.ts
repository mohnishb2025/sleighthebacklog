import type { FixedLoop } from './game/loop';
import { STEP_MS } from './game/loop';
import type { GameState } from './game/state';
import { actionForKey, type InputController } from './input';

export interface GameTestApi {
  ready: Promise<void>;
  seed(n: number): void;
  pause(): void;
  resume(): void;
  step(frames: number): void;
  press(key: string, ms?: number): void;
  state(): GameState;
}

declare global {
  interface Window {
    __game: GameTestApi;
  }
}

export interface TestHost {
  /** Resolves once the first frame is on screen. */
  ready: Promise<void>;
  getState(): GameState;
  /** Replaces the run with a fresh one from this seed. */
  reset(seed: number): void;
  loop: FixedLoop;
  input: InputController;
}

export function isTestMode(search: string): boolean {
  return new URLSearchParams(search).get('test') === '1';
}

export function createTestApi(host: TestHost): GameTestApi {
  return {
    ready: host.ready,
    seed(n) {
      if (!Number.isFinite(n)) throw new TypeError(`seed(n): n must be a finite number, got ${String(n)}`);
      host.input.clear();
      host.reset(n);
    },
    pause() {
      host.loop.pause();
    },
    resume() {
      host.loop.resume();
    },
    step(frames) {
      if (!Number.isInteger(frames) || frames < 0) {
        throw new TypeError(`step(frames): frames must be a non-negative integer, got ${String(frames)}`);
      }
      host.loop.advance(frames);
    },
    press(key, ms = STEP_MS) {
      const action = actionForKey(key);
      if (!action) return;
      const steps = Math.max(1, Math.round((Number.isFinite(ms) ? ms : STEP_MS) / STEP_MS));
      host.input.hold(action, steps);
    },
    state() {
      return JSON.parse(JSON.stringify(host.getState())) as GameState;
    },
  };
}

/** Installs window.__game. Call only when isTestMode(location.search) is true. */
export function installTestApi(host: TestHost): GameTestApi {
  const api = createTestApi(host);
  window.__game = api;
  return api;
}
