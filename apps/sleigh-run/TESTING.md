# Sleigh Run test API

This is the contract Krampus playtests against. It lives in `src/testing.ts` and exists only when the page URL has `?test=1`. Without that parameter `window.__game` is not defined.

## Interface

```ts
declare global {
  interface Window {
    __game: {
      ready: Promise<void>;
      seed(n: number): void;            // deterministic runs
      pause(): void;
      resume(): void;
      step(frames: number): void;       // advance while paused
      press(key: string, ms?: number): void;
      state(): GameState;               // plain JSON snapshot
    };
  }
}
```

Game time runs in fixed updates of 1/60 s ("steps"), independent of the display frame rate.

## Methods

- **`ready`**: resolves once the game has drawn its first frame. Always `await` it before anything else.
- **`seed(n)`**: replaces the current run with a fresh one built from seed `n`, back on the title screen (`status: 'title'`). Scripted key holds are cleared. It does not change whether the loop is paused. Same seed plus same inputs always gives the same state.
- **`pause()`**: stops the real-time loop. No game time passes until `step()` or `resume()`. The canvas keeps rendering, so screenshots show the current state. This is separate from `state().paused` (the in-game pause flag, always `false` in the base game).
- **`resume()`**: restarts the real-time loop from the current state, without catching up the time spent paused.
- **`step(frames)`**: runs exactly `frames` fixed updates right now (synchronously), then renders. Meant for use while paused; `frames` must be a non-negative integer.
- **`press(key, ms?)`**: holds `key` for `ms` of game time, counted in fixed steps: `max(1, round(ms / (1000/60)))` steps, starting with the next update. Default `ms` is one step. Because it counts steps, it works while paused: `press('Space'); step(1)` flaps on that step. A key that is already held is not pressed again; its hold is extended. Keys accept `KeyboardEvent.code` or `key` values: `'Space'` or `' '` (flap / start), `'KeyR'` or `'r'` (restart). Unmapped keys are ignored, just like on a real keyboard.
- **`state()`**: a deep copy of the current `GameState` as plain JSON. Changing it does not affect the game.

## Game rules you can assert on

- `status`: `'title'` until the first Space; then `'playing'`; `'gameover'` after hitting a roof, falling below the canvas, touching a coal or crossing a fire beam. On `'title'` and `'gameover'` the world does not move.
- Space starts the run from the title and gives an upward impulse: `player.vy` becomes `-380` (px/s, negative is up). Impulses need 200 ms (12 steps) between them; presses inside the cooldown are ignored. `player.cooldownMs` shows the time left.
- Double boost: the sleigh holds 2 boosts per jump, `player.boostsLeft` (2 on the title screen and after `R`). Every impulse spends one, so pressing Space, then again 15 steps later, goes `boostsLeft` 2 -> 1 -> 0 and both presses set `vy` to `-380`. With 0 left a Space press does nothing: `vy` keeps following gravity and `boostsLeft` stays 0. Boosts never come back with time, only on landing or restart. The sleigh is always airborne, so "landing" means falling back to the height of the last boost: `player.jumpY` is the `y` the last impulse was given at (`null` while `boostsLeft` is 2), and on the first step where `player.y >= jumpY` again, `boostsLeft` is 2 and `jumpY` is `null`. While `boostsLeft` is below 2, `player.y < jumpY` always holds. With no further input the sleigh is back at its boost height 43 steps after an impulse (`2 * 380 / 1100` s), so to see the third press ignored, make each press within 40 steps of the previous one.
- Gravity: with no input, `player.vy` grows and `player.y` grows (y points down). `player.x` never changes.
- `speed` (px/s) starts at 220 and rises slowly while playing. `distance` is the px scrolled this run.
- Touching a present adds 10 to `score` and removes it from `presents`.
- `R` (on `'playing'` or `'gameover'`) restarts: a fresh run with the same seed, already `'playing'`, `tick` and `score` back to 0.
- `Esc` (on `'playing'`) pauses: `paused` becomes `true`, `ui.overlay` becomes `'pause'`, and `ui.buttons` becomes `['Resume', 'Restart']`. Pressing `Esc` again resumes.
- `sled` is a decorative sled that zooms past in the sky (no hitbox). It is on screen from the start (`active: true`, `x: 960`), stays still on `'title'`, `'gameover'` and while `paused`, and while playing moves left by exactly `-vx / 60` px every step (`vx` is `-420`) with a fixed `y`. Once it leaves the left edge, `active` turns `false` and the next sled (`count` + 1) enters at `x: 960` after `cooldownMs` (1500 ms).
- `fx.stars` is the star field: 48 stars `{ id, x, y, radius, phase, speed, brightness }` that depend only on the seed and never move, appear or disappear. `brightness` (the opacity the star is drawn at) stays between 0.15 and 0.85 and changes a little on every step, on `'title'`, `'playing'` and `'gameover'` alike; it holds still only while `paused`. `R` puts the stars back to their starting brightness.
- `coals` are lumps of coal floating above the roofs: `{ id, x, y, radius, phase, phaseMs, charge, fired }`, centred on `x`/`y`, square hitbox of half-size `radius` (14). They scroll with the world like presents, appear at various heights (`y` from 70 down to 70 px above the roof top) and spots (over roofs, never over gaps), and are never above the long first roof. Touching one in any phase ends the run with `gameoverReason: 'coal'`. Each coal cycles `phase`: `'idle'` (harmless; `phaseMs` is the wait left, counting down only while the coal is on screen) -> `'warning'` (the warning animation: the coal flares, sparks and a dashed preview line appears at its `y`; `charge` rises from 0 to 1 over 900 ms, `phaseMs` counts down from 900) -> `'firing'` (`fired` + 1, `charge` is 1; for 600 ms a fire beam spans the whole screen width, `x` from 0 to 960, as a band of half-height 12 at the coal's `y`; the sleigh touching any part of it ends the run with `gameoverReason: 'fire'`) -> `'idle'` with a new random wait (900 to 2800 ms). A coal never fires without passing through `'warning'`, only starts warning while it will still be on screen when the beam starts, and at most one coal is `'warning'` or `'firing'` at a time. A warning or firing coal is not culled until its cycle ends. Coals do not tick on `'title'`, `'gameover'` or while `paused`.
- `gameoverReason` is `null` while the run has not ended and otherwise `'roof'`, `'fell'`, `'coal'` or `'fire'`.
- Canvas is 960x540 in game units; `roofs[].x`, `presents[].x/y` and `player.x/y` use those units. A roof's top is at `540 - height`.

Important `GameState` fields: `tick`, `status`, `paused`, `score`, `speed`, `distance`, `elapsedMs`, `seed`, `rngState`, `player { x, y, vy, cooldownMs, boostsLeft, jumpY }`, `roofs[] { id, x, width, height, chimney }`, `presents[] { id, x, y }`, `coals[] { id, x, y, radius, phase, phaseMs, charge, fired }`, `gameoverReason`, `sled { active, x, y, vx, cooldownMs, count }`, `settings { reducedMotion }`, `fx { stars[] { id, x, y, radius, phase, speed, brightness } }`, `ui { overlay, buttons[] }`. See `src/game/state.ts` for the full type.

## Playwright example

```ts
import { test, expect } from '@playwright/test';

test('Space lifts the sleigh', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));

  await page.goto(`${process.env.PREVIEW_URL}/?test=1`);
  await page.waitForFunction(() => window.__game !== undefined);
  await page.evaluate(() => window.__game.ready);

  await page.evaluate(() => {
    window.__game.pause();
    window.__game.seed(42);
  });

  const before = await page.evaluate(() => window.__game.state());
  expect(before.status).toBe('title');

  const after = await page.evaluate(() => {
    window.__game.press('Space', 100);
    window.__game.step(1);
    return window.__game.state();
  });

  expect(after.status).toBe('playing');
  expect(after.player.vy).toBeLessThan(0);
  expect(after.player.y).toBeLessThan(before.player.y);
  expect(errors).toEqual([]);
});
```
