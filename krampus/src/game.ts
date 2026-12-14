import type { Page } from 'playwright';

/** What a playtest gets as `game`: each call runs `window.__game.<method>` in the page. */
export interface Game {
  ready(): Promise<void>;
  seed(n: number): Promise<void>;
  press(key: string, ms?: number): Promise<void>;
  step(frames: number): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  state(): Promise<any>;
}

export type GameMethod = 'seed' | 'press' | 'step' | 'pause' | 'resume' | 'state';

/** Validates arguments before they reach the page, so a bad call fails with a clear message. */
export function gameCallArgs(method: GameMethod, args: unknown[]): unknown[] {
  switch (method) {
    case 'seed': {
      const [n] = args;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw new TypeError(`game.seed needs a finite number, got ${String(n)}`);
      return [n];
    }
    case 'press': {
      const [key, ms] = args;
      if (typeof key !== 'string' || key.length === 0) throw new TypeError('game.press needs a key string');
      if (ms === undefined) return [key];
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) throw new TypeError(`game.press ms must be a non-negative number, got ${String(ms)}`);
      return [key, ms];
    }
    case 'step': {
      const [frames] = args;
      if (typeof frames !== 'number' || !Number.isInteger(frames) || frames < 0) {
        throw new TypeError(`game.step needs a non-negative integer, got ${String(frames)}`);
      }
      return [frames];
    }
    case 'pause':
    case 'resume':
    case 'state':
      return [];
  }
}

export function createGame(page: Page, readyTimeoutMs = 20_000): Game {
  const call = (method: GameMethod, ...args: unknown[]) => {
    const checked = gameCallArgs(method, args);
    return page.evaluate(
      ([m, a]) => {
        const g = (globalThis as any).__game;
        if (!g) throw new Error('window.__game is not defined (is ?test=1 on the URL?)');
        return g[m as string](...(a as unknown[]));
      },
      [method, checked] as const,
    );
  };
  return {
    async ready() {
      await page.waitForFunction(() => (globalThis as any).__game !== undefined, null, { timeout: readyTimeoutMs });
      await page.evaluate(() => (globalThis as any).__game.ready);
    },
    seed: async (n) => void (await call('seed', n)),
    press: async (key, ms) => void (await (ms === undefined ? call('press', key) : call('press', key, ms))),
    step: async (frames) => void (await call('step', frames)),
    pause: async () => void (await call('pause')),
    resume: async () => void (await call('resume')),
    state: () => call('state'),
  };
}
