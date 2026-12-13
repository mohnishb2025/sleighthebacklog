# Phase 0: workspace scaffold and Sleigh Run base game

Read `SPEC.md` first, especially these sections: "System architecture" (Repo layout), "Sleigh Run", "Krampus playtester" (Game test API) and "Workshop UI" (Visual design palette). Build only what this task lists. Do not edit `SPEC.md`.

## Build

1. **Root pnpm workspace**
   - `package.json`: private, name `night-workshop`, `"packageManager": "pnpm@10.28.2"`, `"engines": { "node": ">=22" }`, scripts `test` (`pnpm -r test`) and `build` (`pnpm -r build`).
   - `pnpm-workspace.yaml` listing `apps/*`, `head-elf` and `krampus` (those two folders do not exist yet; that is fine).
   - `.gitignore`: `node_modules`, `dist`, `.vercel`, `.env*`, `playtests/output`, `*.gif`, `*.log`.
   - Root `AGENTS.md`: short rules for every droid working in this repo: pnpm only; never commit secrets or `.env` files; never run `git commit`, `git push` or any deploy; run the package's tests before finishing; keep changes inside the package you were asked to change.

2. **`apps/sleigh-run`**: package name `sleigh-run`. Vite + TypeScript (strict) + Canvas 2D + Vitest. Scripts: `dev`, `build` (`tsc --noEmit && vite build`), `preview`, `test` (`vitest run`). Dependencies: only `vite`, `typescript`, `vitest` (and type packages if needed).

   **Game rules (original game, original art):**
   - Canvas 960x540, scaled to fit the window while keeping aspect ratio.
   - Title state: "Press Space to fly". Space starts the run.
   - A sleigh flies at a fixed x position. Gravity pulls it down. Space gives an upward impulse, with a 200 ms cooldown between impulses.
   - Rooftops of varying heights scroll left at a speed that rises slowly over time. Some roofs have chimneys (visual only for now).
   - Presents float in the air between roofs. Touching one adds 10 to the score and removes it.
   - Hitting a roof or falling below the canvas ends the run (game over overlay with the score). R restarts.
   - All randomness comes from a seeded PRNG (for example mulberry32) stored in state, so runs are deterministic.
   - Do **not** implement any card from the SPEC's feature catalog (double boost, pause menu, snowfall, chimney delivery, combo meter, storm clouds, reduced motion, share score). Those are future elf tasks.

   **Architecture:**
   - `src/game/state.ts`: `GameState` type. Plain JSON only (no class instances, no functions). At least: `tick`, `status` (`'title' | 'playing' | 'gameover'`), `paused` (always `false` for now), `score`, `speed`, `player` (`x`, `y`, `vy`, `cooldownMs`), `roofs[]`, `presents[]`, `rngState`, `settings` (`reducedMotion: false`), `fx` (empty object).
   - `src/game/systems/`: `movement.ts`, `collisions.ts`, `spawn.ts`, `score.ts`, `render.ts`. Each update system is a pure function of state, input and `dt`.
   - `src/game/loop.ts`: fixed-timestep update at 60 Hz, decoupled from rendering.
   - `src/input.ts`: keyboard input mapped to actions.
   - `src/main.ts`: wires it together.

   **Test API (`src/testing.ts`), exactly the contract in SPEC.md "Game test API":** active only when the URL has `?test=1`. `window.__game = { ready, seed(n), pause(), resume(), step(frames), press(key, ms?), state() }`.
   - `seed(n)` resets the run with that seed.
   - `pause()` stops the real-time loop; `step(frames)` advances exactly that many fixed updates while paused.
   - `press(key, ms)` holds a key for `ms` of game time (counted in fixed steps, so it works while paused).
   - `state()` returns a deep-copied JSON snapshot.

   **Look:** use the SPEC palette: night `#0B1026`, deep `#141B3D`, snow `#F2F4FF`, lamp amber `#F5B942`, pine `#2E8B57`, red `#E5484D`, muted `#8C95BA`. Moon, a few stars, house silhouettes with lit windows, a sleigh drawn from simple shapes, score in the top-left. No external images or fonts.

   **Unit tests (`src/__tests__/`, Vitest, pure logic, no DOM):** gravity pulls the sleigh down; Space applies an upward impulse and respects the cooldown; hitting a roof ends the run; touching a present adds 10; restart resets state; same seed plus same inputs gives an identical state after 600 steps.

   **Docs:**
   - `apps/sleigh-run/AGENTS.md`: architecture and rules for elves: where each system lives, how to add state, that new behavior must be visible through `state()`, and that every feature needs a unit test.
   - `apps/sleigh-run/TESTING.md`: the test API contract for Krampus: the interface, the semantics of each method, and a short Playwright example that opens `?test=1`, awaits `ready`, seeds, presses Space and reads `state()`.

3. Do not create `apps/workshop`, `head-elf` or `krampus` code yet.

## Constraints

- No `git commit`, no `git push`, no deploys, no `vercel` commands.
- Keep dependencies to the list above.

## Done when

Run these and fix until all three pass:

```
pnpm install
pnpm --filter sleigh-run test
pnpm --filter sleigh-run build
```

Finish with a short summary: files created, test results, build result.
