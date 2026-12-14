# Phase 2: Krampus, the playtester

You are working in your own git worktree. **Stay inside `krampus/`** (plus `.factory/droids/krampus.md` and the root `package.json` script). Do not edit `head-elf/`, `apps/`, `SPEC.md` or `docs/`. Another droid is building `apps/workshop/` at the same time.

Read first: `SPEC.md` sections "Krampus playtester", "Pull requests", "Core loop and task lifecycle"; `docs/board-spike.md` (it wins over SPEC); `apps/sleigh-run/TESTING.md` (the game test API); and `head-elf/src/` (you will reuse it).

**Time limit: about 35 minutes. Write code immediately; do not research CLI output shapes again. Head Elf's `board.ts`, `exec.ts`, `git.ts`, `github.ts`, `toy.ts`, `log.ts`, `util.ts` already work on this machine against real Board, git and GitHub. Reuse them with relative imports such as `../../head-elf/src/board.ts`; do not copy or modify them.**

## What Krampus does (`pnpm krampus once <playtestTaskId>` and `pnpm krampus run`)

1. Read the playtest task (`kind=playtest`, label `toy=<buildTaskId>`, `attempt=<n>`). Read the build task thread and take the **latest** reply labeled `kind=preview`; its fenced JSON has `prUrl`, `previewUrl`, `sha`, `branch`. Parse the wish from the build task text with head-elf's `parseWish`. A build task may carry its own `toy` label (a retry); use that as the toy ID when present.
2. Claim the playtest task as profile `krampus` (Board's `--as krampus`). `run` loops: `claimReady('workshop/nice-list', { as: 'krampus', label: 'kind=playtest' })` every 15 s.
3. **Write the playtest with a droid.** Create `krampus/workspace/<shortId>/` containing only: a copy of `apps/sleigh-run/TESTING.md`, a `card.md` (wish title, criteria, details) and `playtest-template.ts`. Run `droid exec --auto low --cwd <that folder> -m claude-opus-5-5 -r medium -o json --append-system-prompt-file <repo>/.factory/droids/krampus.md -f <prompt file>`. The droid must write `playtest.ts` exporting `export default async function playtest(page, game): Promise<Assertion[]>` where `game` is a helper you pass in (`ready()`, `seed(n)`, `press(key, ms?)`, `step(frames)`, `pause()`, `resume()`, `state()`, each calling `window.__game` via `page.evaluate`). It must cover every acceptance criterion and include at least one hostile input (key spam or pausing mid-action). The droid must **not** run anything; it never sees the elf's code.
4. **Run it yourself** with the `playwright` library (Chromium, headless, 960x540 viewport). Open `<previewUrl>?test=1`. If env `VERCEL_AUTOMATION_BYPASS_SECRET` is set, send headers `x-vercel-protection-bypass: <secret>` and `x-vercel-set-bypass-cookie: true` (read it from `krampus/.env` if present; never print it). If the page is a Vercel login or returns 401/403, the verdict is `BLOCKED` with that reason (not BROKEN). Record console errors. Take a screenshot every 100 ms (cap 8 s) and encode `replay.gif` with `gifenc` (downscale to 480x270). Time out the whole playtest at 90 s.
5. **Verdict:** `PASS` only if every assertion passes and there are no console errors; otherwise `BROKEN`. Shape: `{ verdict, assertions: [{ name, pass, detail? }], consoleErrors: string[], gifPath, durationMs, previewUrl, prUrl }`. (A vision check comes later; leave a clearly marked hook for it.)
6. **Post results:** reply on the **build task thread** as `krampus` with labels `kind=verdict`, `toy=<toyId>`, a human first line (`Krampus: PASS` / `Krampus: BROKEN - <first failed assertion>`), the fenced JSON, and the GIF attached (`--attach`). Comment the same summary on the pull request (best-effort, retry network errors, never fail the run on a comment).
7. **PASS:** complete the playtest task. `gh pr merge <prUrl> --squash --delete-branch`. Vercel deploys `main` to production automatically; reply `kind=shipped` with `https://sleigh-run-chi.vercel.app` and the merge commit.
8. **BROKEN:** fail the playtest task with the first failed assertion. If `attempt < 3`, create a retry pair in `workshop/nice-list`: a build task whose text is the original wish with a "Krampus findings" section appended to the details (failed assertions and console errors), labels `kind=build`, `skill=<skill>`, `attempt=<n+1>`, `toy=<toyId>`; a playtest task labels `kind=playtest`, `toy=<new build id>`, `attempt=<n+1>`, then `needs` on the new build. Post `kind=retry` on the original build thread with the new IDs. If `attempt >= 3`, block the build task with "needs a human".
9. **BLOCKED:** release the playtest task and post the reason. Do not merge or retry.

Also add `pnpm krampus smoke <url>`: runs a built-in two-assertion playtest (game ready, pressing Space starts the run) against a URL, writes `replay.gif`, prints the verdict, and writes nothing to Board or GitHub.

## Package

`krampus/package.json` (`type: module`, scripts `start` = `tsx src/cli.ts`, `test` = `vitest run`, `typecheck` = `tsc --noEmit`), deps `playwright`, `gifenc`, dev deps `typescript`, `tsx`, `vitest`, `@types/node`. Root script so `pnpm krampus <cmd>` works. Install Chromium with `pnpm --filter krampus exec playwright install chromium`. Update `.factory/droids/krampus.md` only if its tool list breaks `droid exec`.

Unit tests (pure logic): preview reply extraction, verdict computation, retry-pair labels and text, findings section formatting, game helper argument building.

## Rules for this session

- You **may commit locally** on your worktree branch when done (overrides the root AGENTS.md rule for this session). **Never push, never merge, never write to Board, never open or comment on pull requests** during this session. The owner runs the first real playtest.
- Never print or log tokens, keys or env values.

## Done when

```
pnpm install
pnpm --filter krampus typecheck
pnpm --filter krampus test
pnpm krampus --help
pnpm krampus smoke https://sleigh-run-chi.vercel.app
```

The smoke run must produce a GIF and a PASS. Commit, then finish with a short summary and any assumption to verify.
