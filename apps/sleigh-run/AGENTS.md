# Sleigh Run: rules for elves

Sleigh Run is a small endless side-scroller: Vite + TypeScript (strict) + Canvas 2D, tested with Vitest. Read this file before changing anything in `apps/sleigh-run`. The repo-wide rules in the root `AGENTS.md` also apply.

## File map

| File | Owns |
| --- | --- |
| `index.html` | The 960x540 canvas and the CSS that scales it to the window |
| `src/main.ts` | Wiring: canvas, state, input, loop, test API |
| `src/input.ts` | `KEY_BINDINGS` (key -> action), the input controller, keyboard listeners |
| `src/testing.ts` | `window.__game`, the test API (only with `?test=1`). Contract in `TESTING.md` |
| `src/game/state.ts` | `GameState` type and `createInitialState(seed)` |
| `src/game/actions.ts` | `Action` union and `StepInput` (`pressed` edges and `held` keys for one update) |
| `src/game/update.ts` | `update(state, input, dt)`: one fixed update; title/restart handling and system order |
| `src/game/loop.ts` | Fixed-timestep loop at 60 Hz, decoupled from rendering; `pause`/`advance` |
| `src/game/constants.ts` | Canvas size, physics numbers, palette |
| `src/game/rng.ts` | mulberry32 PRNG; its state lives in `GameState.rngState` |
| `src/game/geometry.ts` | Hitboxes and overlap test |
| `src/game/systems/movement.ts` | Gravity, Space impulse with 200 ms cooldown, two boosts per jump refilled on landing, world scroll, speed ramp |
| `src/game/systems/spawn.ts` | Culling and spawning roofs, chimneys, presents, trees and coals |
| `src/game/systems/score.ts` | Collecting presents (+10 each) |
| `src/game/systems/coals.ts` | Coal cycle: idle wait, warning glow, screen-wide fire beam |
| `src/game/systems/collisions.ts` | Roof hits, falling off the bottom, coals and fire beams end the run |
| `src/game/systems/render.ts` | Draws a frame from state. Never changes state |
| `src/__tests__/` | Vitest unit tests (pure logic, no DOM). `helpers.ts` has `playing()`, `step()`, `stepN()` |

Update order inside `update()`: movement, spawn, coals, score, collisions.

## Rules

1. **Systems are pure.** An update system is `(state, input, dt) => GameState`. It returns a new state and never mutates its arguments. `dt` is in seconds (always `1/60`). No `Date.now()`, `performance.now()`, `Math.random()` or DOM access in `src/game/` except `render.ts`, which may only read state and draw.
2. **All randomness goes through the seeded PRNG.** Use `createRng(state.rngState)` and write `rng.state` back into `rngState`. Same seed plus same inputs must give the same state.
3. **State is plain JSON.** No classes, functions, `Map`, `Set`, `undefined`-only fields or `Infinity`. `window.__game.state()` copies state with `JSON.stringify`.
4. **New behavior must be visible through `state()`.** If a feature has a flag, counter, timer or entity, it lives in `GameState`, so Krampus can assert on it. Anything that only exists in render code does not count as built.
5. **Every feature needs a unit test** in `src/__tests__/`, written against `update()` or the system you changed. Run `pnpm --filter sleigh-run test` and `pnpm --filter sleigh-run build` before you finish.
6. **Keep 60 fps.** No per-frame allocations of large arrays in render; no new dependencies unless truly needed. No external images or fonts: shapes and system fonts only, using `PALETTE`.
7. **Keep the test API contract.** Do not change the signatures or semantics in `TESTING.md`. Game-level pause (`state.paused`) is separate from the test API's `pause()`.

## How to add state

1. Add the field to `GameState` (or a nested type) in `src/game/state.ts`, with a short doc comment.
2. Give it its initial value in `createInitialState()`. Restart (`R`) rebuilds state from `createInitialState(state.seed)`, so new fields reset for free.
3. Change it only inside a system (or a new system file in `src/game/systems/`, called from `update()` in `src/game/update.ts`).
4. Visual effect state goes under `fx` (replace the empty `Fx` type with real fields); user settings go under `settings`.

## How to add a key

1. Add the action to the `Action` union in `src/game/actions.ts`.
2. Map the key's `KeyboardEvent.code` and `key` values to it in `KEY_BINDINGS` in `src/input.ts`. That makes it work both on the keyboard and through `window.__game.press()`.
3. Read it in a system with `wasPressed(input, action)` (key went down this update) or `isHeld(input, action)` (key is down).
