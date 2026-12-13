# Phase 3: the Workshop screen

You are working in your own git worktree. **Stay inside `apps/workshop/`** (plus the root `package.json` script and `pnpm-lock.yaml`). Do not edit `head-elf/`, `krampus/`, `apps/sleigh-run/`, `SPEC.md` or `docs/`. Another droid is building `krampus/` at the same time.

Read first: `SPEC.md` sections "Workshop UI", "Data model and API routes", "World and cast", "Vercel Board integration"; `docs/board-spike.md` (it wins over SPEC); `head-elf/src/toy.ts` (task text, labels and reply formats you must parse).

**Time limit: about 35 minutes. Write code immediately.**

## Build

A Next.js App Router app (TypeScript strict, Tailwind) named `workshop` that shows the Night Workshop live from Vercel Board.

**Data (server-side only):** use `@vercel/board` **0.74.0**: `import { board } from '@vercel/board'; const team = board();`. Locally it uses the developer's `vercel login`; on Vercel it uses the deployment's OIDC token. Channel `workshop/nice-list`.
- List tasks with `team.tasks.list({ channel: 'workshop/nice-list', state: 'all', limit: 100 })` and read threads with `team.thread(id)`. If a call's exact shape differs, adapt defensively; do not stall on it.
- Group tasks into toys: a build task without a `toy` label starts a toy (its ID is the toy ID); build and playtest tasks with `toy=<id>` belong to that toy. Ignore tasks whose text starts with `SPIKE`.
- Build task text format and reply format: see `head-elf/src/toy.ts` (`Toy: <title>` first line, fenced `json` wish; replies have a human first line, a fenced `json` payload and labels `kind` = `bid|progress|preview|verdict|shipped|payout|retry`).
- Derive a `ToyView`: title, skill, criteria, state (`open | bidding | building | playtest | broken | shipped | blocked | failed`), winning elf (from the claim actor `...+elf-<name>` or the `progress` replies), latest progress line, PR URL and preview URL (latest `preview` reply), verdicts (latest `verdict` replies, with the attachment URL of the GIF if the SDK exposes one), shipped URL, attempts, timestamps.
- Cache server reads for 3 seconds.

**API routes:** `GET /api/state` → `{ toys, metrics }` where metrics are toys shipped, toys in progress, Krampus catches (BROKEN verdicts), and average minutes from intake to shipped. `GET /api/toys/[id]` → one toy with its full thread timeline. `POST /api/wish` → validate `{ title, skill, criteria[], details }` with zod, create the build task (`kind=build`, `skill`, `attempt=1`, text formatted exactly like head-elf's `formatBuildTaskText`) and the playtest task (`kind=playtest`, `toy=<buildId>`, `attempt=1`), then set the playtest's needs on the build task.

**Pages:**
- `/`: the Workshop floor, as in SPEC "Workshop UI": the Nice List on the left (cards with state, color, icon and text label), the workbench in the middle (the active toy's elf and latest progress line), Krampus's booth on the right (latest verdict with the GIF when available), and a bottom metrics bar. A "Make a wish" button opens a modal form that posts to `/api/wish`. Poll `/api/state` every 3 s on the client.
- `/toys/[id]`: a vertical timeline of the toy's Board thread (wish, bids, progress, preview, verdicts, shipped), with links to the PR, preview and production game, and the GIF inline.
- Visual design from SPEC: night palette tokens (`#0B1026`, `#141B3D`, `#F2F4FF`, `#F5B942`, `#2E8B57`, `#E5484D`, `#8C95BA`), "Press Start 2P" for headings only and Inter for text (via `next/font/google`), a light snowfall canvas behind the layout that is off under `prefers-reduced-motion`, a red stamp animation on BROKEN and a gold border on shipped. Every state shows color plus an icon plus a text label. Original art only.

**Unit tests (Vitest):** toy grouping and state derivation from fixture tasks and replies (use the task JSON shapes in `docs/board-spike.md`), reply payload parsing, wish validation, metrics.

## Rules for this session

- You **may commit locally** on your worktree branch when done (overrides the root AGENTS.md rule for this session). **Never push, never deploy, never write to Board** (do not submit the wish form or call `POST /api/wish` against the real Board).
- Never print or log tokens or env values.

## Done when

```
pnpm install
pnpm --filter workshop typecheck
pnpm --filter workshop test
pnpm --filter workshop build
```

Then start `pnpm --filter workshop dev` briefly, confirm `GET /api/state` returns JSON listing the real toys (read-only), stop the server, commit, and finish with a short summary and any assumption to verify.
