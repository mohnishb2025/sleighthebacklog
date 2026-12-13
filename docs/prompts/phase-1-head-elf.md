# Phase 1: Head Elf with one elf (closed build loop)

Read `SPEC.md` (sections "Core loop and task lifecycle", "Vercel Board integration", "Pull requests", "Factory Droids") and `docs/board-spike.md` first. **Where they differ, `docs/board-spike.md` wins.** Do not edit `SPEC.md`.

Build the `head-elf/` package: a Node CLI that turns one Board build task into a pull request with a Vercel preview. There is **one elf** in this phase (no auction yet). Krampus, the auction and the Workshop UI are later phases.

## Environment facts (verified)

- Windows 11; this process runs from PowerShell. Node 24, pnpm 10.28.2, git 2.50, `gh` logged in as `mohnishb2025`, Vercel CLI 69.1.0 logged in, `droid` 1.33.0 at `C:\Users\mohni\bin\droid.exe` and logged in.
- `vercel` and `pnpm` are npm `.cmd` shims on Windows; `git`, `gh` and `droid` are real executables. Spawning must work for both kinds without passing untrusted text through a shell (use an args array; for `.cmd` shims, resolve `vercel.cmd` / `pnpm.cmd` or use a small Windows-safe spawn helper). Never build a shell string from task text.
- GitHub repo: `mohnishb2025/sleighthebacklog`, default branch `main`, remote `origin`. Vercel project `sleigh-run` (team `mohnishs-projects-98a26d2d`) is connected to this repo with root directory `apps/sleigh-run`, so every pushed branch gets a Vercel preview deployment automatically.
- Board channel: `workshop/nice-list`. All Board calls go through the Vercel CLI with `--json` (verified commands are in `docs/board-spike.md`). Do not use the `@vercel/board` SDK in this phase.
- Pushing needs the gh login as the credential helper, per command, without changing git config:
  `git -c credential.helper= -c "credential.helper=!gh auth git-credential" push -u origin <branch>` with env `GIT_TERMINAL_PROMPT=0` and `GCM_INTERACTIVE=never`.

Sample task JSON from `vercel board tasks create ... --json` (trimmed):

```json
{"task":{"id":"msg_3c058289-fc74-4552-aae4-803744efd379_1","channel":"workshop/nice-list","text":"SPIKE build: test task","thread":"thr_3c058289-fc74-4552-aae4-803744efd379","labels":{"board.task":"ready"},"by":{"actor":"vercel:user:...","profile":null},"task":{"state":"ready","owner":"vercel:user:...","needs":[],"epoch":0,"claim":null,"result":null}},"outcome":"created"}
```

A reply posted `--as elf-tinsel` comes back with `"by":{"actor":"vercel:user:...+elf-tinsel","profile":"elf-tinsel"}` and `"re":"<taskId>"`. Errors come back as JSON with `"status":"error"`, `"reason"` (for example `task_finished`, `already_a_task`, `task_claimed`, `claim_lost`) and a non-zero exit code.

## Build

1. **Package `head-elf/`**: `type: module`, TypeScript strict, run with `tsx`. Dev deps only: `typescript`, `tsx`, `vitest`, `@types/node`. Scripts: `start` (`tsx src/cli.ts`), `test` (`vitest run`), `typecheck` (`tsc --noEmit`). Add a root script so `pnpm head-elf <command> [args]` works from the repo root.

2. **`src/config.ts`**: repo, channel, Vercel project and team, worktree root (`<repo parent>/night-workshop-wt`), droid path, timeouts. Each overridable by an env var. Never log env values.

3. **`head-elf/elves.json`**: one elf for now:
   `{ "name": "Sprocket", "profile": "elf-sprocket", "droidModelId": "claude-sonnet-5", "tagline": "Steady work, fair price." }`
   Load it with validation. The schema must already allow several elves (Phase 3 adds them).

4. **`src/exec.ts`**: a spawn helper returning `{ code, stdout, stderr }` with a timeout, cwd and env, safe on Windows as described above.

5. **`src/board.ts`**: typed wrappers over `vercel board ... --json`: `createTask(channel, text, labels)`, `setNeeds(taskId, needIds)`, `reply(id, text, { as?, labels?, attach? })`, `claim(id, { as })`, `claimReady(channel, { as, label?, wait? })`, `complete(id, result, { as })`, `fail(id, reason, { as })`, `block(id, reason, { as? })`, `read(id)`. Parse the JSON; turn `"status":"error"` into a typed `BoardError` carrying `reason`.

6. **`src/toy.ts`**: the `Wish` type (`title`, `details`, `criteria: string[]`, `skill: 'gameplay'|'ui'|'fx'`). Format a build task's text as: a first line `Toy: <title>`, the details, an "Acceptance criteria" bullet list, then a fenced `json` block holding the wish. Parse it back. Task labels: build tasks `kind=build`, `skill=<skill>`, `attempt=1`; playtest tasks `kind=playtest`, `toy=<buildTaskId>`, `attempt=1`. Replies use `kind=<progress|preview|...>` and `toy=<buildTaskId>`, with a human first line and a fenced `json` payload.

7. **Commands (`src/cli.ts`)**, with `--help`:
   - `seed`: create the first 3 cards from the SPEC feature catalog (Double boost, Pause menu, Snowfall) as build+playtest pairs: create the build task, create the playtest task, then `setNeeds(playtest, [build])`. Print the IDs.
   - `wish --title <t> --skill <s> --criteria <c> [--criteria <c> ...] [--details <d>]`: create one pair.
   - `once <buildTaskId>`: run the build pipeline below for that task.
   - `run [--interval 15]`: loop: `claimReady('workshop/nice-list', { as: elf.profile, label: 'kind=build' })`, run the pipeline, repeat. Ctrl-C stops cleanly.
   - `cleanup`: remove worktrees of merged or deleted branches.

8. **Build pipeline (`src/pipeline.ts`)**, one function per step, each step logged with a timestamp:
   1. Read the task and parse the wish. Claim it as the elf's profile (skip the claim if `run` already claimed it). Renew the claim every 5 minutes while working.
   2. Reply `kind=progress`: "<Elf> picked up the order".
   3. `git fetch origin`, then create or reuse a worktree at `<worktree root>/<short id>` on branch `toy/<buildTaskId>` (sanitized for git) from `origin/main`.
   4. `pnpm install --frozen-lockfile` in the worktree.
   5. Write the elf prompt to a file in the worktree's `.git`-ignored scratch area and run: `droid exec --auto medium --cwd <worktree> -m <droidModelId> -o json -f <promptFile>` with a 20-minute timeout. The prompt contains the wish, its criteria, the elf rules from SPEC "Factory Droids" (read `apps/sleigh-run/AGENTS.md` first, add a Vitest test, expose new state through `window.__game.state()`, keep 60 fps, no new dependencies unless needed, never commit/push/deploy, end with a one-line summary) and, on a retry, Krampus's findings if given. Parse the JSON result (`is_error`, `result`, `session_id`, `usage`).
   6. Reply `kind=progress` with the droid's one-line summary.
   7. Run `pnpm --filter sleigh-run test` and `pnpm --filter sleigh-run build` in the worktree. Record pass or fail and a short tail of the output.
   8. If the worktree has no changes, reply with the reason and `fail` the build task as the elf. Stop.
   9. Commit as `Toy: <title> (<elf name>)`, then push the branch with the per-command gh credential helper above.
   10. Open the pull request if the branch has none: `gh pr create --repo <repo> --base main --head <branch> --title "Toy: <title>" --body-file <file> --label toy` (create the `toy` label first with `gh label create toy --force` if missing). Body: the wish and criteria, the elf and model, test and build results, the Board task ID and thread ID. If a pull request already exists (retry), comment on it instead.
   11. Find the Vercel preview URL for the pushed commit SHA: poll GitHub deployments for that SHA (`gh api repos/<repo>/deployments?sha=<sha>`, then its statuses, using `environment_url` from a `success` status) every 10 s for up to 8 minutes. If none appears, record `previewUrl: null` and say so; do not fail the toy for this.
   12. Comment the preview URL on the pull request. Reply `kind=preview` on the build task with JSON `{ prUrl, previewUrl, branch, sha, testsPassed, buildPassed, diffStat, elf, modelId, durationMs, droidUsage }`.
   13. Complete the build task as the elf with a one-line result (PR URL and preview URL). This makes the playtest task ready.
   14. On any unexpected error: reply `kind=progress` with the error message (no secrets), release or fail the claim as appropriate, and exit non-zero for `once`; `run` logs it and moves on.

9. **Unit tests (`head-elf/src/__tests__/`)**, pure logic only, no network: wish format/parse round-trip; label building; Board JSON parsing and `BoardError` mapping from fixtures (use the sample JSON above); elf prompt builder; branch name sanitizer; preview URL extraction from a sample deployments/statuses response.

## Constraints

- **Do not run** `seed`, `wish`, `once`, `run` or any command that writes to Board, pushes, opens pull requests or deploys. The owner runs the first real end-to-end test after review.
- No `git commit` or `git push` of your own changes in this session.
- Keep changes inside `head-elf/`, the root `package.json` script, and `.gitignore` if needed. Do not touch `apps/sleigh-run`.
- Never print or log tokens, keys or env values.

## Done when

Run these from the repo root and fix until all pass:

```
pnpm install
pnpm --filter head-elf typecheck
pnpm --filter head-elf test
pnpm head-elf --help
```

Finish with a short summary: files created, test results, and any assumption about CLI output shapes that the owner should verify in the first real run.
