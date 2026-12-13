# Night Workshop spec

Dec 13, 2026

## Overview

Night Workshop turns a game's backlog into a live North Pole workshop: elf agents bid to build each feature, Krampus playtests every build by actually playing it, and only features that survive him ship.

- **What it is:** a software factory for *Sleigh Run*, an original browser game. Each feature request (a "toy order") becomes a pair of Vercel Board tasks. Factory Droids ("elves"), each pinned to a different model through Vercel AI Gateway, bid gold to build it. The winner builds in an isolated git worktree and deploys a Vercel preview. Krampus, a custom validator Droid, then playtests the preview with Playwright, records a replay GIF and returns a verdict.
- **Problem:** coding agents say "done" on work that passes unit tests but is visibly broken, and teams pay top-model prices for every task. Owners have no cheap way to check agent output.
- **Who it's for:** the owner of a small web game or app who wants backlog items done overnight, with proof that each one works.
- **One line for judges:** elves build it, Krampus tries to break it, only what survives ships, and every step is traced on Vercel Board.
- **Event constraints:** Sleigh the Backlog hackathon, Dec 13, 2026. Submission closes 5:45 PM PT. The project must use Factory and Vercel. Demo video is 3 minutes or less.

## Goals and judging map

The build succeeds when one real wish travels from intake to a verified, playable production feature with no human code edits, and every step shows on Board.

**Goals**

1. One real feature request goes from wish to shipped feature with no human code edits.
2. Every step is a Board event the owner can inspect: intake, bids, claim, handoff, verdict, ship.
3. Krampus's verdict rests on evidence: state assertions, console errors, a vision check and a replay GIF.
4. The market gives each task to the cheapest elf likely to pass, measured against always using the top model.

**Non-goals:** multiplayer, real payments (gold is virtual), production auth, arbitrary repos (Sleigh Run only), a mobile layout for the game.

**Anti-goals** (failure even if it technically works):

- A pretty UI around a loop that never closes.
- A Krampus that rubber-stamps builds.
- Real credentials or private data on screen.
- Anything that copies an existing game's name, characters, art or levels.

**Judging map**

| Criterion | What judges must see | Demo time |
| --- | --- | --- |
| Usefulness | Owner files one real wish, opens its Board thread, sees preview link, replay GIF and verdict, then plays the shipped feature | 0:15-0:45, 2:15-2:40 |
| Creativity | Krampus catches a build that passed unit tests but is broken on screen; the elf fixes it on retry | 1:45-2:15 |
| Impact | Cost and time per verified feature, market vs always-top-model; fake fixes caught | 2:40-3:00 |
| Best use of Vercel Board | Task created (intake), claimed by an elf profile, playtest task becomes ready through `needs` (handoff), completed with a checked result | whole loop |
| Best use of Factory Primitives | Elf Droid produces the feature; Krampus custom droid validates it with a replay and assertions | 1:15-2:15 |

## World and cast

Every character in the workshop maps to a real component, so the story and the system are the same thing.

| In the world | What it really is |
| --- | --- |
| Nice List | Board channel `workshop/nice-list`. Each toy order is a pair of Board tasks: build and playtest |
| Wish | Intake: the Workshop UI form, or Discord `/wish` (stretch) |
| Elf | A Droid SDK session pinned to one model through AI Gateway, plus a Board profile `elf-<name>` with an avatar |
| Gold | Virtual currency for bids and payouts. Measured real cost is tracked beside it |
| Head Elf | The orchestrator process: runs auctions, starts elf sessions, deploys previews, ships |
| Workbench | A git worktree on branch `toy/<buildTaskId>` of Sleigh Run |
| Krampus | Custom validator droid `.factory/droids/krampus.md` plus a Playwright playtest. Board profile `krampus` |
| BROKEN stamp | A failed verdict. The build task reopens with the GIF as evidence |
| Sleigh | Shipping: merge to `main` and production deploy of Sleigh Run |

**Elf roster (default three)**

| Elf | Model tier | Personality line on the card |
| --- | --- | --- |
| Tinsel | Fast, cheap model | "Quick hands, cheap rates." |
| Sprocket | Mid-tier model | "Steady work, fair price." |
| Holly | Top model | "Expensive. Rarely wrong." |

Pick exact model IDs at startup from the Droid SDK's `listModels()`. Use AI Gateway-backed models so their cost shows in AI Gateway logs. Never hardcode an unknown `custom:` model ID: the docs warn it can silently run on the default model.

## Core loop and task lifecycle

Each wish becomes two linked Board tasks; the playtest task depends on the build task, so the handoff to Krampus is a Board dependency, not a hidden function call.

1. **Intake.** The owner submits a wish: title, details, 1-3 checkable acceptance criteria, and a skill tag (`gameplay`, `ui` or `fx`). The API calls `tasks.createMany('workshop/nice-list', [build, playtest])`, where the playtest task has `needs: [{ key: 'build' }]`.
2. **Auction.** Head Elf asks each elf for a quote: one cheap structured call per elf model through AI Gateway, returning `{ gold, confidence, plan, risk }`. Each bid is posted as a reply on the build task's thread, as that elf's Board profile, with label `kind=bid`.
3. **Award.** Score = confidence x reputation for that skill / gold. The winner claims the build task as its own profile with a 5-minute lease.
4. **Build.** The elf's Droid session works in its worktree. Head Elf renews the lease every 120 seconds and posts up to 5 `kind=progress` replies. When the session ends, Head Elf runs `pnpm test`, commits on branch `toy/<buildTaskId>`, pushes the branch, opens a GitHub pull request (see Pull requests), runs `vercel deploy` for a preview, posts a `kind=preview` reply (PR link, preview URL, diff stat, test result) and completes the build task.
5. **Handoff.** With its dependency met, the playtest task becomes ready. Krampus claims it as profile `krampus`.
6. **Playtest.** Krampus writes a playtest from the acceptance criteria without reading the diff, runs it against the preview, records a GIF and runs a vision check. It uploads the GIF and posts a `kind=verdict` reply.
7. **Pass.** Krampus completes the playtest task and comments its verdict and GIF on the pull request. Head Elf squash-merges the pull request, runs `vercel deploy --prod` from `main`, posts `kind=shipped` with the production URL and `kind=payout` with the gold change.
8. **Fail (BROKEN).** Krampus fails the playtest task and comments the verdict and GIF on the pull request. Board can't reopen a finished task, so Head Elf creates a fresh build and playtest pair labeled `toy=<original buildTaskId>` and `attempt=<n>`, posts a `kind=retry` reply on the original thread, and deducts gold. The same elf retries on the same branch, so its new commits land on the same pull request. After 2 failed retries, Head Elf blocks the latest build task with reason "needs a human" and leaves the pull request open for the owner.

```
wish --> [build: open] --auction--> [build: claimed by elf-x] --complete--> [playtest: ready]
                                                                                  |
                                                                        krampus claims
                                                                                  v
            [build: reopened] <-- BROKEN (retry <= 2) -------------- [playtest: claimed]
                    |                                                             | PASS
                    +--> elf rebuilds --> new preview --> playtest again          v
                                                                 [playtest: done] --> merge, prod deploy, payout
```

**Spike result:** a completed task cannot be reopened (`409 task_finished`), and a task thread cannot spawn a second task (`409 already_a_task`), hence the fresh-pair retry above. Details in `docs/board-spike.md`.

## System architecture

Board is the only shared state: the Workshop UI on Vercel and the Head Elf on the laptop never call each other, they both read and write Board.

| Component | Runs on | Stack | Job |
| --- | --- | --- | --- |
| `apps/workshop` | Vercel | Next.js App Router, TypeScript, Tailwind, `@vercel/board` | Workshop UI, wish intake API, state API, Board watchers |
| `apps/sleigh-run` | Vercel (static) | Vite, TypeScript, Canvas 2D, Vitest | The game. One preview per toy, production on ship |
| `head-elf/` | Owner's laptop, long-running Node 22 | `@factory/droid-sdk`, `@vercel/board`, `ai` (AI SDK), `simple-git` | Auctions, elf sessions, worktrees, deploys, handoffs, shipping |
| `krampus/` | Vercel Sandbox (fallback: laptop) | Playwright, `gifenc` | Playtest runner and replay recorder |
| `.factory/` | Repo | Droid files and skills | `droids/krampus.md`, `skills/toy-build/SKILL.md` |

Head Elf runs locally because Droid sessions take minutes and need the `droid` binary plus git worktrees. A long-running process is the simplest thing that works in 5 hours.

```
Owner --wish--> Workshop UI (Vercel) --tasks.createMany--> Vercel Board
                     ^  reads tasks + threads                  | task.created
                     +-----------------------------------------+
                                                               v
                                    Head Elf (laptop) --quotes--> AI Gateway
                                          | claims as elf profile
                                          v
                          Droid SDK session in worktree --> vercel deploy (preview)
                                          | build done -> playtest ready
                                          v
                    Krampus droid + Playwright (Sandbox) --> verdict + GIF --> Board
                                          | PASS
                                          v
                               merge + vercel deploy --prod (Sleigh Run)
```

**Repo layout**

```
night-workshop/
  apps/workshop/        Next.js UI + API routes
  apps/sleigh-run/      the game
  head-elf/             orchestrator CLI (pnpm head-elf ...)
  krampus/              playtest runner + GIF recorder
  .factory/droids/      krampus.md
  .factory/skills/      toy-build/SKILL.md
  AGENTS.md             repo rules for all droids
  pnpm-workspace.yaml
```

**Integrations**

- **Factory, while coding:** connect the Vercel integration so the coding droid can inspect deployments and logs.
- **Discord (stretch, after the core loop works):**
  - Outbound: a Board watcher posts each verdict and GIF link to `#workshop` through a Discord webhook (`DISCORD_WEBHOOK_URL`).
  - Inbound: a `/wish` slash command through a Discord Interactions endpoint, `POST /api/discord/interactions`, verifying the Ed25519 signature (`DISCORD_PUBLIC_KEY`, `DISCORD_APP_ID`). This lets judges file wishes from their phones.
- **Not used:** Gmail (no fit, private-data risk on screen); Linear and Jira (they would compete with Board as the tracker).

**Environment variables** (never committed, never on screen)

| Variable | Used by | Purpose |
| --- | --- | --- |
| `FACTORY_API_KEY` | head-elf | Droid SDK auth |
| `AI_GATEWAY_API_KEY` | head-elf, krampus | Quotes and vision checks (Vercel OIDC works when deployed) |
| `BOARD_TOKEN` | head-elf | Board auth outside Vercel; locally `vercel login` also works |
| `MARKET` | head-elf | `on` (default) or `off` for the top-model baseline |
| `DISCORD_WEBHOOK_URL`, `DISCORD_PUBLIC_KEY`, `DISCORD_APP_ID` | workshop | Stretch only |

## Vercel Board integration

Use `@vercel/board` 0.74.0, the version Vercel CLI 69 runs, on Node 22.18 or later; every agent acts through its own Board profile so the Board itself shows who did what.

**Setup**

- Create the channel: `vercel board channels create workshop/nice-list`.
- Client: `import { board } from '@vercel/board'; const team = board();` Credentials resolve from the deployment's OIDC token on Vercel, `BOARD_TOKEN` in CI, or `vercel login` locally.
- Profiles via `team.as(profile, { avatar })`: `head-elf`, `elf-tinsel`, `elf-sprocket`, `elf-holly`, `krampus`. Avatars live in `apps/workshop/public/avatars/`.

**Message convention.** The first line of every reply is human-readable. A fenced JSON block below it carries the payload. Labels: `kind=<bid|progress|preview|verdict|shipped|payout|retry>` and `toy=<buildTaskId>`. Text max is 10,000 characters. Names starting with `board.` are reserved.

**Calls**

| Step | SDK | CLI equivalent |
| --- | --- | --- |
| Create the pair | `tasks.createMany('workshop/nice-list', [build, playtest])` using `key` and `needs` | `vercel board tasks create workshop/nice-list --file plan.json` |
| Post a bid | `team.as('elf-x').reply(buildTaskId, text)` | `vercel board reply <id> "..." --as elf-x --label kind=bid` |
| Claim build | `team.as('elf-x').tasks.claim(buildTaskId, { lease })` | `vercel board tasks claim <id> --as elf-x` |
| Keep the lease | `claimed.renew()` every 120 s (max lease 5 min) | `vercel board tasks renew <id>` |
| Finish build | `claimed.complete(resultText)` | `vercel board tasks complete <id> "..."` |
| Krampus claims | `team.as('krampus').tasks.claim({ channel: 'workshop/nice-list', wait })` | `vercel board tasks claim --ready workshop/nice-list --as krampus` |
| Attach the GIF | `upload({ data, name: 'replay.gif', type: 'image/gif' })`, then reply with the attachment | `vercel board reply <id> "..." --attach replay.gif` |
| Krampus fails a playtest | `claimed.fail(reason)` | `vercel board tasks fail <id> "<reason>"` |
| Retry after BROKEN | `tasks.createMany(...)` with labels `toy` and `attempt` | `vercel board tasks create workshop/nice-list "..." --label toy=<id> --label attempt=<n>` |
| Give up | `tasks.block(buildTaskId, 'needs a human')` | `vercel board tasks block <id> "needs a human"` |

**Events.** Head Elf consumes `team.wait()` or `team.events()` for `task.created` and readiness. The UI polls `tasks.list({ channel, state: 'all' })` and `thread(id)` every 3 seconds.

**How the owner inspects a toy.** Each build task's thread holds the wish, all bids, the claim, progress, the preview link, every verdict with its GIF, the production link and the payout. Every Workshop card links straight to that thread. For the demo, the Board viewer also runs with `npx @vercel/board inspect`.

**Errors to handle**

- `claim_lost` (409): stop the session and log it. The task returns to the pool.
- `task_claimed` (409): another agent won the race. Skip.
- `newer_message` on reply: retry without `after`.
- `not_logged_in`: run `vercel login`, or set `BOARD_TOKEN`.

**Spike done:** see `docs/board-spike.md` for confirmed task states, dependency handoff, profile claims and the no-reopen rule.

## Pull requests

Every toy also gets one GitHub pull request, so the owner can review the code change the usual way; the Board thread stays the main record and links to it.

- **Repo:** private GitHub repo `night-workshop` on the owner's personal account. Head Elf uses the `gh` CLI, which is already logged in.
- **Branch:** `toy/<buildTaskId>` from `main`, one per toy. Retries push more commits to the same branch.
- **Open:** after the first build, `gh pr create --base main --head toy/<buildTaskId> --title "<toy title>" --body-file <file> --label toy`. Body: the wish and its criteria, the winning bid (elf, gold, plan), the test result, the preview URL and the Board thread link.
- **Comments:** Krampus's verdict (PASS or BROKEN, failed assertions, vision note) and the replay GIF go on the pull request with `gh pr comment`. Each retry adds a comment with its new preview link.
- **Merge:** on PASS, `gh pr merge --squash --delete-branch`, then the production deploy from `main`.
- **Never:** force-push, push to `main` directly, or merge without a PASS verdict.
- **Link back:** the `kind=preview` reply on Board carries the pull request URL, and the Workshop toy page shows it.

## Elf market

The market awards each toy to the elf with the best expected value per gold, and learns per skill from Krampus's verdicts.

- **Config** in `head-elf/elves.json`: an entry per elf with `name`, `profile`, `droidModelId`, `gatewayModel` (for quotes), `avatar` and `tagline`.
- **Quote call:** AI SDK `generateObject` through AI Gateway, using the elf's own model. Input: the wish, its criteria, and a file tree of `apps/sleigh-run/src`. Output schema (zod):

```ts
const Bid = z.object({
  gold: z.number().int().min(1).max(100),
  confidence: z.number().min(0).max(1),
  plan: z.string().max(240),
  risk: z.string().max(120),
});
```

- **Timeout:** 20 seconds per quote. No quote means no bid.
- **Award score:** `confidence * rep(elf, skill) / gold`. Ties go to the lower gold.
- **Reputation:** `rep = (verified + 1) / (attempts + 2)` per elf and skill tag. Every elf starts at 0.5.
- **Gold ledger:** each elf starts with 100. A verified toy pays `+bid`. A BROKEN verdict costs `-ceil(bid / 2)`. Computed from `kind=payout` replies on Board, so no database is needed.
- **Real cost beside gold:** record measured cost per build (Droid `tokenUsage` plus quote and vision calls). The roster shows bid vs real cost, which exposes elves that underbid.
- **Baseline mode:** with `MARKET=off`, Holly (the top model) gets every toy. Run the same 3 cards both ways before the demo for the Impact comparison.

## Factory Droids

Elves are Droid SDK sessions that edit code but never deploy; Krampus is a custom droid with its own definition file, run in a workspace that cannot see the elf's diff.

**Elf build session** (`@factory/droid-sdk@0.12.0`, Node 20+, `FACTORY_API_KEY`):

```ts
import { createSession } from '@factory/droid-sdk/node';

const session = await createSession({
  cwd: worktreePath,
  modelId: elf.droidModelId,
  systemPrompt: { type: 'preset', preset: 'droid', append: ELF_RULES },
});
for await (const msg of session.stream(buildPrompt)) {
  // keep the last assistant text; on 'result', read success, text, tokenUsage
}
await session.close();
```

- **Permissions:** elves may edit files and run tests, but never push, deploy or touch other worktrees. Head Elf does all deploys. Confirm the session's autonomy option name in the SDK reference during the spike.
- **Fallback** if SDK access is blocked: `droid exec --auto medium --cwd <worktree> -m <model> -o json -f prompt.md`. Parse `result`, `is_error` and `usage` from the JSON.
- **Model check:** log `session.settings.modelId` for every build. A mistyped `custom:` ID can silently fall back to the default model.
- **Build prompt contents:** the wish, its acceptance criteria, Krampus's findings on a retry, and these rules:
  - Read `apps/sleigh-run/AGENTS.md` first.
  - Add or update a Vitest test in `src/__tests__/`.
  - Expose any new state through `window.__game.state()`.
  - Keep 60 fps. No new dependencies unless needed.
  - End with a one-line summary of what changed.
- **Skill** `.factory/skills/toy-build/SKILL.md`: how to add a feature to Sleigh Run (file map, the test API, `pnpm --filter sleigh-run test`).

**Krampus droid** `.factory/droids/krampus.md`:

```
---
name: krampus
description: Adversarial playtester. Writes a Playwright playtest from a toy's acceptance criteria and tries to break the feature on its live preview.
model: <top vision-capable model ID from listModels>
reasoningEffort: high
tools: ["Read", "Grep", "Glob", "Create", "Execute"]
---
You are Krampus, the workshop's quality inspector. You never read the elf's code.
You read only TESTING.md, the toy card and the test API types.
Write playtests/<buildTaskId>.spec.ts covering every acceptance criterion.
Add at least one hostile input: key spam, pause mid-action, or a window resize.
Run it against the preview URL. Return only the Verdict JSON.
```

- Check every tool ID with `droid exec --list-tools` before relying on the file: unknown IDs fail validation.
- **Independence by construction:** Head Elf runs Krampus as its own session (system prompt = the droid file's body) in `krampus/workspace/`. That folder holds only `TESTING.md`, the test API types and the toy card. The same file also works interactively in droid through the Task tool.

## Krampus playtester

A build passes only when it survives a behavior test written from the acceptance criteria alone, on the live preview, with a replay anyone can watch.

**Game test API** (the contract Krampus relies on, in `apps/sleigh-run/src/testing.ts`, active only with `?test=1`):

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

**Run steps**

1. Krampus session writes `playtests/<buildTaskId>.spec.ts` from the card.
2. Create a Vercel Sandbox (Node 22). Install `playwright`, then `npx playwright install --with-deps chromium`. If this takes more than 3 minutes, run the same steps on the laptop.
3. Open `<previewUrl>?test=1`, `await window.__game.ready`, then `seed(42)`.
4. Run the scripted inputs. Take a screenshot every 100 ms (max 6 s), 480x270.
5. Encode the frames into `replay.gif` with `gifenc` (about 60 frames).
6. Send 4 key frames plus the criteria to a vision model through AI Gateway. It returns `{ visible, bug?, confidence }`.
7. Upload the GIF to Board and post the verdict.

**Verdict rule.** PASS only if all of these hold:

- Every state assertion passes.
- No console errors during the run.
- The vision check says the feature is visible with no visual bug, at confidence 0.7 or higher.

Anything else is BROKEN.

```ts
interface Verdict {
  verdict: 'PASS' | 'BROKEN';
  assertions: { name: string; pass: boolean; detail?: string }[];
  consoleErrors: string[];
  vision: { visible: boolean; bug?: string; confidence: number };
  gifAttachmentId: string;
  durationMs: number;
}
```

**The Creativity moment.** The video needs one build that passed its own unit tests but that Krampus caught, for example a boost flag set in state while the sleigh never moves on screen. Use a real BROKEN verdict recorded during the day. Never fake or stage a verdict.

## Sleigh Run

Sleigh Run is a small original endless side-scroller: steer a sleigh over night rooftops, collect presents and drop them down chimneys for points.

- **Rules:** gravity pulls the sleigh down; Space gives an upward boost. Rooftops scroll left. Presents float between roofs. Hitting a roof or the ground ends the run. R restarts.
- **Look:** Canvas 2D at 960x540, flat shapes plus a few hand-made sprites, the same night palette as the Workshop. No assets, names or level designs from existing games.
- **Base build (Phase 0):** a droid builds flying, gravity, scrolling rooftops, presents, score, game over and restart before the factory exists. The base must already ship the test API.

**Layout**

```
apps/sleigh-run/
  index.html
  src/main.ts               game loop and input
  src/game/state.ts         GameState type, plain JSON
  src/game/systems/         movement, collisions, spawn, score, render
  src/testing.ts            window.__game (only with ?test=1)
  src/__tests__/            Vitest unit tests
  AGENTS.md                 architecture and rules for elves
  TESTING.md                test API contract for Krampus
```

**Feature catalog.** Seed the first 3 for the demo. Keep the rest for live wishes.

| Card | Skill | Acceptance criteria |
| --- | --- | --- |
| Double boost | gameplay | A second Space press in the air gives another upward impulse; `state().player.boostsLeft` goes 2 to 0; a third press does nothing |
| Pause menu | ui | Esc pauses within 1 frame; `state().paused` is true; an overlay with Resume and Restart is visible; Esc resumes |
| Snowfall | fx | At least 150 snow particles visible; `state().fx.snow.count` at least 150; frame rate stays at 55 fps or more for 5 s |
| Chimney delivery | gameplay | Down over a chimney drops a present; score rises by 50 within 1 s when it lands in the chimney |
| Combo meter | ui | 3 presents within 2 s shows a x2 combo; `state().combo` at least 2 |
| Storm clouds | gameplay | Clouds spawn after 20 s; touching one ends the run |
| Reduced motion | ui | `?reducedMotion=1` turns off snow and screen shake; `state().settings.reducedMotion` is true |
| Share score | ui | After game over, Copy link gives a URL with `?score=`; opening it shows the challenge score |

## Workshop UI

One screen tells the whole story from across the room: the Nice List on the left, elves at their benches in the middle, Krampus's booth on the right, and the impact numbers along the bottom.

**Main screen `/`**

```
+- THE NIGHT WORKSHOP ------------------------------- 23:41 . Dec 24 -+
| NICE LIST (Board)        WORKBENCHES               KRAMPUS'S BOOTH  |
| [ ] Double boost   ->  Tinsel   bid 12g  [build]   [replay GIF]     |
| [ ] Pause menu     ->  Sprocket bid 20g  [build]   Snowfall: 3/3    |
| [~] Snowfall       ->  KRAMPUS playtesting...      vision: ok 0.86  |
| [x] Combo meter    ->  SHIPPED  prod link          verdict: PASS    |
| [!] Chimney drop   ->  BROKEN  -6g  retry 1/2                       |
|  + Make a wish                                                      |
+---------------------------------------------------------------------+
| verified/hr 6 | cost per toy $0.09 | Krampus caught 3 | market -62% |
+---------------------------------------------------------------------+
```

**Screens**

| Route | Shows |
| --- | --- |
| `/` | Workshop floor (above) plus the wish form as a modal |
| `/toys/[id]` | Timeline of the Board thread: wish, bids, claim, progress, preview, verdicts with GIFs, shipped link, payout; links to the Board thread, preview, production and diff |
| `/elves` | Roster: portrait, model, gold, reputation bars per skill, bid vs real cost |
| `/sleigh` | Shipped toys with replays, plus the production game in an iframe |
| `/impact` | Market vs baseline: cost and time per verified toy; Krampus catches |

**Card states:** each state uses color, an icon and a text label, never color alone.

| State | Look |
| --- | --- |
| Open | Dim card |
| Bidding | Coins tick in beside each elf's bid |
| Building | Hammer icon, up to 5 progress lines |
| Playtest | Krampus icon, live frame strip |
| BROKEN | Red stamp, retry count |
| Shipped | Gold border, sleigh icon |
| Blocked | Gray, "needs a human" |

**Visual design**

- **Palette:** night `#0B1026`, deep `#141B3D`, snow `#F2F4FF`, lamp amber `#F5B942`, pine `#2E8B57`, Krampus red `#E5484D`, muted `#8C95BA`.
- **Type:** "Press Start 2P" (Google Fonts) for headings only, 12-16 px. Inter for everything else.
- **Motion:** light snowfall behind the layout, a card flip on claim, a stamp on BROKEN, and a sleigh crossing the top bar on ship. Turn all of it off under `prefers-reduced-motion`.
- **Data:** the UI polls `/api/state` every 3 seconds. No websockets.

## Data model and API routes

There is no database: every view is derived from Board threads plus git, parsed from each reply's `kind` label and JSON block.

```ts
type Skill = 'gameplay' | 'ui' | 'fx';

interface Wish { title: string; details: string; criteria: string[]; skill: Skill }

interface Bid { elf: string; gold: number; confidence: number; plan: string; risk: string }

interface BuildResult {
  elf: string; branch: string; previewUrl: string; testsPassed: boolean;
  diffStat: string; modelId: string; costUsd: number; durationMs: number;
}

type ToyState = 'open' | 'bidding' | 'building' | 'playtest' | 'broken' | 'shipped' | 'blocked';

interface ToyView {
  buildTaskId: string; playtestTaskId: string; wish: Wish; state: ToyState;
  bids: Bid[]; winner?: string; builds: BuildResult[]; verdicts: Verdict[];
  shippedUrl?: string; attempts: number; boardThreadUrl: string;
}

interface ElfView { name: string; modelId: string; gold: number; rep: Record<Skill, number>; realCostUsd: number }
```

**Workshop API routes**

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/wish` | POST | Validate a `Wish` with zod, then create the build and playtest task pair |
| `/api/state` | GET | `{ toys: ToyView[], elves: ElfView[], metrics }`, cached in memory for 3 s |
| `/api/toys/[id]` | GET | One `ToyView` with its full timeline |
| `/api/board` | any | Exports `team.fetch` for Board watchers |
| `/api/discord/interactions` | POST | Stretch: the `/wish` slash command |

**Head Elf CLI**

| Command | Does |
| --- | --- |
| `pnpm head-elf seed` | Creates the catalog's first 3 cards on the Nice List |
| `pnpm head-elf run` | Main loop: auction, build, handoff, ship, retry |
| `pnpm head-elf once <buildTaskId>` | Runs one toy end to end, for debugging |
| `pnpm head-elf baseline` | Same as `run` with `MARKET=off` |
| `pnpm head-elf krampus <buildTaskId>` | Re-runs the playtest only |

## Metrics and impact

Every number on screen is measured on the day; anything estimated is labeled as an estimate.

**Per toy:** minutes from intake to verified, build minutes, playtest minutes, attempts, winning elf, model ID, cost in USD. Cost = Droid `tokenUsage` for the build, plus the quote calls and the vision call. Cross-check totals against AI Gateway logs.

**Aggregates**

| Metric | Definition |
| --- | --- |
| Verified per hour | Toys shipped / wall-clock hours the loop ran |
| Cost per verified toy | Total cost of all attempts / toys shipped |
| Krampus catches | BROKEN verdicts on builds whose own unit tests passed |
| First-pass rate per elf | PASS on attempt 1 / toys awarded |
| Market saving | 1 - (market cost per verified toy / baseline cost per verified toy) |

**Impact comparison:** run the same 3 seed cards with `MARKET=on` and `MARKET=off`, and compare cost and time per verified toy. Add Krampus catches as the quality number. For a human baseline, the owner estimates minutes to build and hand-test each card; show it labeled "estimate".

## Demo script (3-minute video)

The video follows one real wish from intake to shipped, then pulls back to the numbers.

| Time | Screen | Voiceover | Proves |
| --- | --- | --- | --- |
| 0:00-0:15 | Workshop floor, snow falling | "It's Christmas Eve. The backlog is the toy list. The elves never sleep, and Krampus checks their work." | Hook |
| 0:15-0:45 | Make a wish modal, then the card on the Nice List, then the same task in Vercel Board | "I ask for a pause menu. It lands on Vercel Board as two linked tasks." | Usefulness, Board intake |
| 0:45-1:15 | Three bids appear; Tinsel wins; Board shows the claim by `elf-tinsel` | "Three elves bid. Tinsel is cheapest with a good record on UI, so Tinsel claims it." | Board claim, market |
| 1:15-1:45 | Workbench progress lines, then the preview link | "Tinsel builds in its own branch with a Factory Droid and deploys a Vercel preview." | Factory Primitives |
| 1:45-2:15 | Krampus's booth: replay GIF, BROKEN stamp, then the retry and PASS | "The unit tests passed, but Krampus actually played it and caught a bug. Tinsel fixes it. Second try passes." | Creativity, validation |
| 2:15-2:40 | `/toys/[id]` timeline, then the Board thread, then the shipped game | "Every step is in the Board thread: bids, preview, replay, verdict. Here's the feature live." | Usefulness, owner inspection |
| 2:40-3:00 | `/impact` and the bottom bar | "Today: X toys shipped, Y fake fixes caught, Z% cheaper than always using the top model." | Impact |

- Record the BROKEN-then-PASS segment from a real run. Fill in X, Y and Z from measured data.
- In the submission description, list the challenge names with timestamps: "Best use of Vercel Board: 0:15-0:45 and 2:15-2:40" and "Best use of Factory Primitives: 1:15-2:15".
- Record signed out of everything sensitive. No tokens, emails or private data on screen.

## Build plan to 5:45 PM

Build the ugly closed loop first, then the market, then the paint; this plan assumes Phase 0 starts by 1:30 PM.

1. **Phase 0, 1:30-2:00 · Setup and spike**
   - Redeem `FACTORY-BUILD` and `FACTORY-BUILD-PRO` at credits.vercel.sh. Reinstall droid, run `/login`, pick the AI Gateway model, get `FACTORY_API_KEY`.
   - Scaffold the pnpm workspace. A droid builds the Sleigh Run base game with the test API. Deploy it to production.
   - Board spike: create the channel, create a task pair, claim as a profile, complete, and confirm the playtest task becomes ready.
   - Done when: the base game is live and the spike answers the 4 Board questions.
2. **Phase 1, 2:00-3:00 · One elf, closed build loop**
   - Head Elf with one elf: claim, Droid session in a worktree, tests, preview deploy, complete.
   - Done when: a seed card produces a preview URL on its Board thread with no hands on keyboard.
3. **Phase 2, 3:00-3:45 · Krampus**
   - Playwright playtest on the laptop, GIF, vision check, verdict upload, retry path.
   - Done when: one PASS and one real BROKEN appear on Board with GIFs.
4. **Phase 3, 3:45-4:30 · Workshop UI and market**
   - Floor screen and toy detail, both read from Board. Auction with all 3 elves.
   - Done when: a wish typed in the UI flows through all states on screen.
5. **Phase 4, 4:30-5:00 · Measure and polish**
   - Run the 3 seed cards with market on and off. Fill `/impact`. Visual polish.
   - Only if all of that is done: move Krampus into Sandbox, Discord outbound.
6. **Phase 5, 5:00-5:35 · Ship the submission**
   - Record the video (3 minutes or less), upload to YouTube unlisted, fill the form, test everything signed out.

**Cut lines** (decide at the time shown, don't drift):

| Check at | If this isn't working | Do this instead |
| --- | --- | --- |
| 2:15 | Droid SDK access | Use `droid exec` from Head Elf |
| 3:00 | Preview deploys from worktrees | Push the branch and let Vercel's Git integration build the preview |
| 3:45 | Vision check | Verdict from state assertions and console errors only; keep the GIF |
| 4:30 | Auction | Single elf; show the market as the next step in the video |
| 4:45 | Workshop UI | Demo through the Board viewer (`npx @vercel/board inspect`) and the terminal |

## Risks and submission checklist

The biggest risk is access to the Droid SDK; every other risk has a cheaper fallback already named in the build plan.

| Risk | Likelihood | Fallback |
| --- | --- | --- |
| Droid SDK access or `FACTORY_API_KEY` not granted | Medium | `droid exec` with the AI Gateway login |
| Board API differs from the docs (labeled experimental) | Medium | 15-minute spike first; the CLI with `--json` as a fallback |
| Lease expires during a long build | Medium | Renew every 120 s; on `claim_lost`, re-claim and restart |
| Playwright install in Sandbox is slow | High | Run Krampus on the laptop |
| A `custom:` model ID silently falls back | Medium | Log the model ID per build and compare to config |
| Cost runaway | Low | AI Gateway budget cap of $20; max 2 retries per toy |
| Windows path or worktree issues | Medium | Absolute paths; Git Bash or WSL for Head Elf |
| No real BROKEN verdict happens | Low | Seed a card with a hostile criterion, such as pause mid-boost; never fake a verdict |

**Submission checklist** (cutoff 5:45 PM PT; aim for 5:35)

- [ ] Project name and full roster (1-4 builders)
- [ ] What you built, who it helps, what Factory did and what Vercel did
- [ ] Working deployment URLs (Workshop and Sleigh Run), one sample wish, steps to try it, the expected result
- [ ] YouTube video, public or unlisted, 3 minutes or less, showing both Factory and Vercel
- [ ] Challenge names and video timestamps in the description
- [ ] Video and deployments tested signed out; no credentials or private data on screen
- [ ] Submitted through the hackathon page on community.vercel.com; confirmation saved

**Sources**

- [Event guide](https://sleigh-backlog-deck.vercel.app/guide)
- [Vercel Board SDK](https://vercel.com/docs/board/sdk)
- [Vercel Board CLI reference](https://vercel.com/docs/board/cli-reference)
- [Factory Droid TypeScript SDK](https://docs.factory.com/sdk/typescript)
- [Droid Exec](https://docs.factory.com/droid-exec/overview)
- [Factory custom droids](https://docs.factory.com/harness/subagents)
- [Vercel Sandbox quickstart](https://vercel.com/docs/sandbox/quickstart)
