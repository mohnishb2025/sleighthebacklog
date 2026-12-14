# Phase 3b: the elf market (three elves bid)

You are working in your own git worktree. **Stay inside `head-elf/`.** Do not edit `apps/`, `krampus/`, `SPEC.md` or `docs/`. Two other droids are building `krampus/` and `apps/workshop/` at the same time.

Read first: `SPEC.md` section "Elf market"; `docs/board-spike.md`; all of `head-elf/src/` (it works against real Board, git and GitHub on this machine; keep its retry and best-effort behavior).

**Time limit: about 30 minutes. Write code immediately; reuse the existing modules.**

## Build

1. **`head-elf/elves.json`**: three elves, all Factory models that `droid exec` accepts:
   - Tinsel, profile `elf-tinsel`, model `claude-haiku-4-5-20251001`, tagline "Quick hands, cheap rates."
   - Sprocket, profile `elf-sprocket`, model `claude-sonnet-5`, tagline "Steady work, fair price."
   - Holly, profile `elf-holly`, model `claude-opus-5-5`, tagline "Expensive. Rarely wrong."
2. **Quotes (`src/market.ts`)**: for a wish, ask every elf **in parallel** for a bid by running `droid exec -m <elf model> -o json` (read-only: no `--auto`) with a short prompt containing the wish, its criteria and the file list of `apps/sleigh-run/src`, asking for **only** a JSON object `{ "gold": 1-100 integer, "confidence": 0-1, "plan": "<= 240 chars", "risk": "<= 120 chars" }`. Parse the JSON out of the droid's `result` text defensively; validate ranges. 60-second timeout per quote; a failed or invalid quote means that elf does not bid.
3. **Reputation**: `rep = (verified + 1) / (attempts + 2)` per elf and skill. Compute it from Board: for each build task in `workshop/nice-list` that an elf claimed, count `kind=verdict` replies (PASS = verified, any verdict = attempt). If reading history fails or is slow (over 20 s), use 0.5 for everyone and log it.
4. **Award**: `score = confidence * rep / gold`; ties go to lower gold. With env `MARKET=off`, Holly always wins (baseline mode) and quotes are skipped.
5. **Board trace**: post each bid as a reply on the build task, as that elf's profile, label `kind=bid`, human first line like `Tinsel bids 12 gold (confidence 0.70)` and the bid JSON fenced. Then post an `kind=award` reply as profile `head-elf` naming the winner, its score and the scores of the others. Status replies stay best-effort (a failed post never stops the build).
6. **Pipeline**: the winning elf claims the task as its own profile and builds it (existing pipeline, with that elf's model). Record the winning bid in the `kind=preview` payload (`bid: { elf, gold, confidence }`, `market: on|off`).
7. **`run` loop**: instead of `claimReady` as one elf, list ready build tasks in `workshop/nice-list` (add `listTasks(channel, { state, label })` to `board.ts` using `vercel board tasks <channel> --state <s> --label <k=v> --json`), take the oldest, run the auction, then the pipeline. `once <buildTaskId>` also runs the auction unless `--elf <name>` is given, which skips bidding.
8. **`market` command**: `pnpm head-elf market <buildTaskId>` runs only the quotes and award, prints them, and posts nothing (for testing).

Unit tests (pure logic): bid JSON parsing and validation, reputation math, award scoring and tie-breaks, baseline mode, elves.json validation with three elves.

## Rules for this session

- You **may commit locally** on your worktree branch when done (overrides the root AGENTS.md rule for this session). **Never push, never write to Board, never open pull requests.** You may run `pnpm head-elf market <id>` only if you change it to not post; prefer unit tests.
- Never print or log tokens or env values.

## Done when

```
pnpm install
pnpm --filter head-elf typecheck
pnpm --filter head-elf test
pnpm head-elf --help
```

Commit, then finish with a short summary and any assumption to verify.
