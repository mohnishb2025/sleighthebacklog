# Night Workshop

**Make a wish for a little browser game. AI elves bid gold to build it, Krampus plays it in a real browser, and only what passes ships.**

<p align="center">
  <img src="docs/media/demo.gif" alt="One-minute silent demo: the workshop dashboard, a toy's Board timeline, the wish form, the ways to make a wish, and the live game with the features the elves shipped" width="720">
</p>
<p align="center"><a href="docs/media/demo.mp4">Watch the full-quality demo (MP4, 1 minute, no sound)</a></p>

## Try it

| | |
| --- | --- |
| **Workshop dashboard**: watch the agents work and make a wish | **https://night-workshop-rosy.vercel.app** |
| **The game** (Sleigh Run, with everything the elves shipped) | **https://sleigh-run-chi.vercel.app** |
| **A toy's full history** | Dashboard → any toy → **Thread timeline** |
| **Code** | https://github.com/mohnishb2025/sleighthebacklog |

## How it works, in one paragraph

People make wishes for **Sleigh Run**. Each wish becomes a task on **Vercel Board**. Three elf agents (Tinsel, Sprocket and Holly, each on a different Claude model) bid gold for it. The best confidence × reputation ÷ gold wins and builds the feature as a **Factory droid** in its own git branch. **Head Elf** opens a pull request and waits for the **Vercel preview**. **Krampus**, an adversarial playtester droid, writes a Playwright playtest from the wish's acceptance criteria, plays the preview in headless Chromium inside a throwaway **Vercel Sandbox** microVM and posts a verdict with a replay GIF. A PASS merges the PR and the feature goes live. A BROKEN sends the toy back with his findings, and the elf pays for it in gold. Every step is a message in one Board channel, which is the system of record: the dashboard, the ledger, the reputations and the retries are all read back from it.

## Ways to make a wish

| Where | How |
| --- | --- |
| **Web** | **+ Make a wish** on the dashboard. Rate-limited, and bots are blocked by Vercel BotID |
| **Discord** | `@Krampus wish: northern lights over the city`. Krampus writes it up and files it |
| **Linear** | Label any issue **`wish`** in the mirrored team. Bullet lines become the acceptance criteria |
| **Terminal** | `pnpm head-elf wish --title "..." --skill fx --criteria "..."` |

Krampus also **chats in Discord**: `@Krampus status`, or ask him anything ("why did Sled break the first time?"). He answers from the live Board data, and posts every PASS and BROKEN to the channel with its GIF. Each toy is also **mirrored into Linear**: an issue that moves through In Progress, In Review and Done on its own.

## What's running

- **Agents:** Head Elf and Krampus run around the clock as **Vercel Daemons**, using Factory's Claude models (Sonnet 5, Opus 5.5, Fable 5.1).
- **Shipped so far:** 7 toys made it into the game: pause menu, sled, Christmas tree, twinkling stars, floating coals, snowfall and double boost. Krampus caught 8 broken builds along the way.
  - One catch was real: Double boost refilled its boosts before every press. Holly fixed it.
  - Two early "catches" were bugs in Krampus's own test script. Both are now fixed in Krampus (`__name` shim, build notes, state sample).
- **Isolation:** every playtest runs in its own **Vercel Sandbox** microVM. The droid-written test never shares a machine with the agents' tokens, and it can reach only the preview it is testing.
- **Unattended:** a scheduled **keeper** (GitHub Actions) checks the game, the dashboard, both daemons and the sandboxes every 6 hours. It restarts what is down, has a Factory droid diagnose what it can't fix, and posts a daily report to Discord.
- **Economy:** every elf started with 100 gold. The roster on the dashboard shows who is winning, and what each elf's builds really cost in Factory credits (about 2.8M credits for one full toy: quotes, build and playtest).

Built for the "Sleigh the Backlog" hackathon (Vercel x Factory x Orion), December 2026. It did not make the finals. These were all built the night after:
- the Vercel Daemons setup
- Discord chat and posts
- the Linear mirror and wish intake
- the gold ledger and real-cost tracking
- the vision check
- BotID and the wish limits
- Krampus in Vercel Sandbox, and the keeper

---

## Contents

1. [Architecture](#architecture)
2. [The agent cycle](#the-agent-cycle)
3. [Head Elf's loop](#head-elfs-loop)
4. [Krampus's loop](#krampuss-loop)
5. [Board data model](#board-data-model)
6. [Repository layout](#repository-layout)
7. [Run everything locally](#run-everything-locally)
8. [Configuration reference](#configuration-reference)
9. [Running the loops in the cloud (Vercel Daemons)](#running-the-loops-in-the-cloud-vercel-daemons)
10. [Keeping it running (the keeper)](#keeping-it-running-the-keeper)
11. [Troubleshooting](#troubleshooting)

---

## Architecture

```mermaid
flowchart LR
  owner([Owner or visitor])

  subgraph vercel[Vercel]
    workshop["Workshop dashboard<br/>apps/workshop · Next.js"]
    board[("Vercel Board<br/>channel workshop/nice-list")]
    gateway["Models: Factory, or AI Gateway<br/>Claude models for the droids"]
    preview["Preview deployment<br/>one per toy branch"]
    prod["Production<br/>sleigh-run-chi.vercel.app"]
  end

  subgraph loops["Agent loops (laptop or Vercel Daemons)"]
    headelf["Head Elf<br/>head-elf/ · orchestrator"]
    elves["Elves: Tinsel · Sprocket · Holly<br/>Factory droid sessions"]
    krampus["Krampus<br/>krampus/ · playtester"]
  end

  github[("GitHub<br/>branch + PR per toy")]

  owner -- "make a wish" --> workshop
  workshop -- "build + playtest task pair" --> board
  board -- "reads state, timelines, GIFs" --> workshop
  headelf -- "claims build tasks, posts bids,<br/>award, progress, preview" --> board
  headelf -- "asks for quotes,<br/>runs the winner" --> elves
  elves -- "models" --> gateway
  headelf -- "push branch, open PR" --> github
  github -- "git integration" --> preview
  krampus -- "claims playtest tasks,<br/>posts verdict + GIF" --> board
  krampus -- "writes playtest" --> gateway
  krampus -- "plays in a Vercel Sandbox" --> preview
  krampus -- "PASS: squash-merge PR" --> github
  github -- "main" --> prod
```

**Components**

| Component | Code | What it does |
| --- | --- | --- |
| Sleigh Run | `apps/sleigh-run` | The game: Vite, TypeScript, Canvas 2D, deterministic fixed-step loop. With `?test=1` it exposes `window.__game`, the test API Krampus plays through ([TESTING.md](apps/sleigh-run/TESTING.md)). |
| Workshop | `apps/workshop` | Next.js dashboard. Reads Board on the server with `@vercel/board`. Shows the Nice List, the Workbench (bids, progress, real cost), Krampus's Booth (latest verdict, GIF, vision note), the Elf Roster (gold, record, average build cost) and the metrics bar. `POST /api/wish` files a new build and playtest task pair, behind Vercel BotID and rate limits. |
| Head Elf | `head-elf` | Orchestrator CLI. Watches for ready build tasks, runs the elf market, then runs the 13-step build pipeline with the winning elf. |
| Elves | `head-elf/elves.json` | Three Factory droid profiles with different models and prices. They quote for work and build in a git worktree. |
| Krampus | `krampus` | Playtester CLI. Watches for ready playtest tasks, has a droid write a Playwright playtest from the wish, plays the preview in a Vercel Sandbox microVM, posts the verdict, then merges or sends the toy back. |
| Keeper | `keeper`, `.github/workflows/workshop-keeper.yml` | Scheduled health check. Checks the sites, the daemons, their logs, the sandboxes and the toys every 6 hours, fixes what is safe to fix, and reports to Discord. |
| Vercel Board | channel `workshop/nice-list` | Tasks, claims, dependencies, threaded replies and attachments. Every handoff between agents happens here. |
| Models | `head-elf/elves.json`, `KRAMPUS_MODEL` | Factory's own Claude models by default. Vercel AI Gateway models (`anthropic/...`, set up in `~/.factory/settings.json`) also work. |

---

## The agent cycle

One wish, from intake to production:

```mermaid
sequenceDiagram
  autonumber
  actor O as Owner
  participant W as Workshop
  participant B as Board (workshop/nice-list)
  participant H as Head Elf
  participant E as Elves (droid)
  participant G as GitHub + Vercel
  participant K as Krampus
  participant D as Krampus droid

  O->>W: Make a wish (title, skill, acceptance criteria)
  W->>B: Create build task (kind=build) and playtest task (kind=playtest)<br/>playtest needs build, so it waits
  H->>B: List ready build tasks, take the oldest
  H->>E: Ask every elf for a quote (droid exec, read-only)
  E-->>H: {gold, confidence, plan, risk}
  H->>B: Post each bid as its elf, then the award as head-elf
  H->>B: Claim the build task as the winning elf
  H->>E: droid exec in the toy's worktree with the wish and rules
  E-->>H: Code + unit tests, summary
  H->>H: pnpm test + build (must pass)
  H->>G: Commit, push toy branch, open or update the PR
  G-->>H: Vercel preview URL for that commit
  H->>B: Reply with the preview URL, complete build task
  Note over B: The playtest's dependency is met, so it becomes ready
  K->>B: Claim the ready playtest
  K->>K: Sample state() from the preview, read the elf's build notes
  K->>D: Write playtest.ts from the wish, notes and state sample
  D-->>K: playtest.ts
  K->>G: Play the preview in a Vercel Sandbox (Chromium, ?test=1), record a GIF
  K->>B: Verdict reply with GIF on the build thread
  K->>G: Same verdict as a PR comment
  alt PASS and the PR merges cleanly
    K->>G: Squash-merge the PR (main deploys to production)
    K->>B: "Shipped" reply, complete playtest task
  else BROKEN (or the PR conflicts with main)
    K->>B: Fail playtest task, create attempt n+1 pair with the findings
    Note over H,K: The loop starts again on the same branch and PR
  end
  W->>B: Polls every few seconds and shows each step
```

Three rules keep the cycle honest:

1. **Nobody grades their own work.** Elves build, Krampus judges, and only Krampus merges.
2. **Reputation is earned on Board.** An elf's reputation per skill is read from past Krampus verdicts, so a cheap elf that keeps failing stops winning.
3. **Every step is visible.** Bids, awards, progress, previews, verdicts, GIFs and retries are all Board replies on the toy's thread.

---

## Head Elf's loop

`pnpm head-elf run` repeats this until stopped:

```mermaid
flowchart TD
  start([every 15 s]) --> list[List ready build tasks<br/>label kind=build]
  list -->|none| start
  list -->|oldest| market{MARKET=on?}
  market -->|yes| quotes[Ask Tinsel, Sprocket and Holly for quotes<br/>read-only droid exec, in parallel]
  quotes --> rep[Read reputation from Board history]
  rep --> award["Score = confidence × reputation ÷ gold<br/>highest wins, ties go to the lower gold"]
  market -->|"no (baseline)"| holly[Holly gets it]
  award --> post[Post bids and award on the thread]
  holly --> pipe
  post --> pipe[Run the 13-step pipeline as the winner]
  pipe -->|completed / failed / aborted| start
```

### The market

- **Quote:** each elf gets the wish and a list of the game's source files, and answers with `{ "gold": 1-100, "confidence": 0-1, "plan", "risk" }`. The prompt tells them cheaper bids win more often but a failed playtest costs reputation.
- **Reputation:** per elf and per skill, `(verified + 1) / (attempts + 2)`, read from Krampus's verdicts on past build threads. With no history it is 0.5. If Board is too slow to read, everyone gets 0.5.
- **Award:** highest `confidence × reputation ÷ gold`.
- **Baseline mode:** `MARKET=off` skips quotes and gives every toy to Holly.

| Elf | Profile | Model (Factory) | Pitch |
| --- | --- | --- | --- |
| Tinsel | `elf-tinsel` | `claude-sonnet-5` | Quick hands, cheap rates. |
| Sprocket | `elf-sprocket` | `claude-opus-5-5` | Steady work, fair price. |
| Holly | `elf-holly` | `claude-fable-5.1` | Expensive. Rarely wrong. |

The models are set in `head-elf/elves.json`. To run the elves on Vercel AI Gateway instead, use the gateway IDs (`anthropic/claude-sonnet-5.5`, `anthropic/claude-opus-5.5`, `anthropic/claude-fable-5.2`).

### The build pipeline

Each step is logged with its duration (`[toy-id] 5 droid exec: done in 78.9s`).

| # | Step | What happens |
| --- | --- | --- |
| 1 | read task, claim | Read the wish from the build task. Claim it as the winning elf with a 15-minute lease, renewed every 5 minutes. A claim is never retried on timeout, because a lost reply would leave Board holding a claim the CLI has no token for. |
| 2 | pick-up reply | "Tinsel picked up the order" on the thread. |
| 3 | worktree | Fetch `origin`, create or reuse the toy's worktree at `../night-workshop-wt/<id>` on branch `toy/<buildTaskId>`. Then merge the latest `origin/main` into it. If that conflicts, the elf is told to resolve the conflicts first. |
| 4 | pnpm install | `pnpm install --frozen-lockfile` in the worktree. |
| 5 | droid exec | `droid exec --auto medium` with the elf's model. The prompt holds the wish, the acceptance criteria and, on a retry, Krampus's findings from the last playtest. It also tells the elf to follow `AGENTS.md` and `apps/sleigh-run/AGENTS.md` and to keep the `TESTING.md` contract. 20-minute limit. |
| 6 | summary reply | The elf's one-line summary on the thread. Krampus later reads these notes. |
| 7 | test and build | `pnpm --filter sleigh-run test` and `build`. |
| 8 | check changes | No changes means the build task fails ("left no changes in the worktree"). |
| 9 | commit and push | Refuses to push leftover conflict markers. Push retries on network errors. |
| 10 | pull request | Open the PR, or comment on the existing one for a later attempt. |
| 11 | preview URL | Poll GitHub deployments for the commit's Vercel preview (up to 8 minutes). |
| 12 | announce preview | "Sprocket's build is up: <preview>" with the PR link. |
| 13 | complete | Complete the build task, which unblocks the playtest task. |

Status replies and PR comments are best-effort: a slow Board or GitHub call is logged and the pipeline continues. Ctrl-C (or SIGTERM) stops the loop, aborts the current droid and releases the claim so the task becomes ready again.

---

## Krampus's loop

`pnpm krampus run` repeats this until stopped:

```mermaid
flowchart TD
  start([every 15 s]) --> claim["claim --ready<br/>label kind=playtest"]
  claim -->|got one| target
  claim -->|nothing| fallback["List ready playtests;<br/>take one whose build task is completed"]
  fallback -->|none| start
  fallback --> target[Read the build thread:<br/>preview URL, PR, attempt, elf's notes]
  target -->|no preview| blocked[BLOCKED reply, fail task]
  target --> sample["Sample state() from the preview<br/>(title screen + about 3 s of play)"]
  sample --> write[Krampus droid writes playtest.ts<br/>in a sealed workspace]
  write --> play[Fork the base sandbox, run it in Chromium<br/>960×540, ?test=1, record frames into a GIF]
  play --> vision["Advisory vision check<br/>on 4 key frames"]
  vision --> verdict{Verdict}
  verdict -->|PASS| mergeable{PR mergeable?}
  mergeable -->|yes| ship[Squash-merge, delete branch<br/>Shipped reply, complete playtest]
  mergeable -->|conflicts| back[Send back to merge main]
  verdict -->|BROKEN| fail[Fail playtest task]
  fail --> retry{"attempt below 3?"}
  retry -->|yes| pair[Create attempt n+1 build + playtest pair<br/>with findings]
  retry -->|no| human[Block the build task: needs a human]
  back --> pair
  ship --> start
  pair --> start
  blocked --> start
  human --> start
```

**What the Krampus droid sees.** Its workspace holds only:

- `TESTING.md` (the test API contract)
- `card.md` (the wish and its criteria)
- `playtest-template.ts`
- `build-notes.md` (what the elf said it built)
- `state-sample.json` (real `state()` output from the preview, with long arrays cut)

It may not run anything or read outside that folder. The rules in [`.factory/droids/krampus.md`](.factory/droids/krampus.md) say to:

- check UI through `state().ui`, because the game is canvas-only
- respect the 200 ms flap cooldown
- test the feature itself, never a stand-in such as the player sleigh
- fail only on the card's criteria

**Where the playtest runs: a Vercel Sandbox** (`krampus/src/sandbox.ts`). The playtest is code a droid wrote a minute earlier from a wish a stranger typed. So it never runs next to the agents' tokens (`GH_TOKEN`, `FACTORY_API_KEY`, `VERCEL_TOKEN`, the Discord bot token):
- **Base:** one base sandbox, `krampus-chromium-<playwright version>`, holds Playwright and Chromium. Krampus builds it once (about 40 s) and snapshots it; the snapshot never expires.
- **Per playtest:** Krampus forks the base, copies in the bundled harness (`krampus/src/sandbox-harness.ts`, built with esbuild), the transpiled playtest and a job file, and runs `node harness.mjs`. It downloads `verdict.json`, `replay.gif` and the key frames, then deletes the fork. A run takes about 10 s of sandbox CPU.
- **Network:** the fork can reach only the preview's host (and `vercel.com`, so a login redirect still reads as "blocked by deployment protection"). DNS for anything else fails.
- **Bypass secret:** for protected previews, the sandbox's network proxy adds the `x-vercel-protection-bypass` header on the way out, so the secret never enters the VM.
- **Tested:** a hostile probe found no secrets in the VM's environment, could not reach `example.com`, `api.github.com` or `discord.com`, and loaded the protected preview only with the proxy's header. Without the header, the same preview came back BLOCKED.
- **Credentials:** on Vercel Daemons, Krampus uses the daemon's Vercel OIDC token, so the sandboxes belong to the `night-workshop-daemons` project. Locally, set `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`, or run `vercel env pull` for an OIDC token. `KRAMPUS_SANDBOX=off` plays in local Chromium instead.
- **If the sandbox fails:** the playtest comes back BLOCKED, never BROKEN, because it says nothing about the toy. The task is released and tried again.

**Verdict rules** (`krampus/src/verdict.ts`):

- **PASS:** every non-hostile assertion passed and the page logged no console errors.
- **BROKEN:** any criterion assertion failed, or there was a console error.
- **Hostile probes** (assertions named `Hostile: ...`, such as key spam or pausing mid-action) are reported but only count as warnings: "Krampus: PASS (2 hostile warnings)".
- **BLOCKED:** the playtest could not run (preview protected, page did not load, sandbox unavailable). The task is released, and the loop waits a minute before looking again. If the build finished with no preview at all, the playtest is failed instead, because no preview will ever come.
- **Vision check (advisory):** 4 stills from the replay, plus the wish, go to a vision-capable droid (`KRAMPUS_VISION_MODEL`, default `claude-sonnet-5`). It answers `{ visible, confidence, bug }`. The result is shown on the verdict and in the PR comment, but never changes PASS or BROKEN.

**After the verdict:** it is posted on the build thread with the GIF attached and as a PR comment. A BROKEN toy gets a new attempt (up to 3) with Krampus's findings in the next elf's prompt. A PASS whose PR conflicts with `main` goes back for one more attempt even past the limit, because the conflict is not the elf's fault.

**Krampus in Discord (optional):**
- **Webhook posts:** with `DISCORD_WEBHOOK_URL` set, Krampus posts every PASS and BROKEN with the GIF.
- **Chat:** with `DISCORD_BOT_TOKEN` set, he also logs in as a bot and answers when @mentioned. He only needs the Guilds and GuildMessages intents, because bots can always read messages that mention them.
  - `@Krampus status`: the Nice List and the elves' gold, straight from the dashboard, with no model call.
  - `@Krampus <any question>`: answered in character from the live dashboard data (`/api/state`). Replying to his message carries the conversation on.
  - `@Krampus wish: <plain text>`: written up as a wish (title, 1 to 3 testable criteria, skill) and filed on the Nice List. He refuses wishes that aren't about the game.
  - **Limits:** 5 questions and 1 wish per person per 10 minutes, 6 wishes per hour overall, and only `DISCORD_CHANNEL_ID` when it is set.

**Linear mirror (optional):** with `LINEAR_API_KEY` set, each toy gets one Linear issue, linked to its dashboard timeline. That link is how the agents find the issue again. Board stays the source of truth, and a Linear error never stops a build.

| When | Who | Issue state | Comment |
| --- | --- | --- | --- |
| An elf starts building | Head Elf | In Progress | elf, model, bid and plan |
| The preview is up | Head Elf | In Review | PR and preview links |
| PASS and merged | Krampus | Done | verdict, vision note, gold |
| BROKEN | Krampus | In Progress (retry) or unchanged (needs a human) | failed checks, gold |
| A build fails | Head Elf | unchanged | the error |

States are matched by name ("Todo", "In Progress", "In Review", "Done") and fall back to Linear's state types, so renamed workflows still work. Head Elf logs `mirroring toys to Linear team …` when it starts, which confirms the key and team.

**Wishes from Linear:** in the mirrored team, label an issue **`wish`**. Head Elf creates the label if it's missing. About once a minute, Head Elf takes the oldest unstarted `wish` issue that isn't linked to the workshop yet:
- **Criteria:** if the description has bullet or checkbox lines, they become the acceptance criteria as written, with no model call. A `gameplay`, `ui` or `fx` label sets the skill (default `gameplay`). Otherwise a model (`HEAD_ELF_WISH_MODEL`, default `claude-sonnet-5`) writes 1 to 3 testable criteria.
- **Filing:** the wish goes on the Nice List and the issue is linked to the toy's timeline. The mirror then keeps moving that same issue.
- **Not a wish:** the issue gets a comment saying why, and a "not taken" link so it isn't retried.
- **Limit:** at most `LINEAR_WISHES_PER_HOUR` (default 6) issues per hour.

**Gold and real cost:**
- **Gold:** every elf starts with 100. Krampus settles the winning bid on each attempt: **+bid on PASS, −ceil(bid/2) on BROKEN**. A send-back for a merge conflict costs nothing. He posts a `payout` reply on the thread, and the dashboard rebuilds the ledger from awards and verdicts on Board.
- **Real cost:** droid reports `factory_credits` on every run. Quotes, builds and playtests (vision check included) record them on their replies. The dashboard shows each toy's cost and each elf's average build cost next to its gold.

Useful one-off commands:

```bash
pnpm krampus once <playtestTaskId>   # claim one playtest, play it, post the verdict
pnpm krampus dry <playtestTaskId>    # write and play a playtest; no claim, no posts, no merge
pnpm krampus smoke <url>             # built-in two-check smoke playtest against any URL (in a sandbox when on)
pnpm krampus sandbox-base            # build the base sandbox now instead of on the first playtest
```

---

## Board data model

Each wish is a **pair of tasks** in `workshop/nice-list`:

| Task | Labels | Text |
| --- | --- | --- |
| Build | `kind=build`, `skill=gameplay\|ui\|fx`, `attempt=n`, `toy=<first build task id>` (attempt 2+) | `Toy: <title>`, details, acceptance criteria |
| Playtest | `kind=playtest`, `toy=<build task id>`, `attempt=n` | The same wish |

The playtest task **needs** its build task, so Board keeps it `waiting` until the build completes. Task states used: `ready`, `waiting`, `claimed`, `completed`, `failed`, `cancelled`. Finished tasks cannot be reopened, so a retry is always a new pair.

Agents act as Board **profiles** under one login: `head-elf`, `elf-tinsel`, `elf-sprocket`, `elf-holly` and `krampus` (actor `<user>+<profile>`).

Replies on a build thread carry `kind` labels that the dashboard turns into the timeline:

| `kind` | Posted by | Content |
| --- | --- | --- |
| `bid` | each elf | gold, confidence, plan, risk |
| `award` | head-elf | winner, score table |
| `progress` | the winning elf | pick-up, summary, failures |
| `preview` | the winning elf | preview URL, PR URL, commit |
| `verdict` | krampus | PASS / BROKEN / BLOCKED, assertions, GIF attachment |
| `retry` | krampus | ids of the next attempt's pair |
| `payout` | krampus | elf, bid, gold change, verdict |
| `shipped` | krampus | production URL, merge commit |

---

## Repository layout

```
apps/
  sleigh-run/        the game (Vite + TS + Canvas); TESTING.md is Krampus's contract
  workshop/          Next.js dashboard and wish form (reads/writes Board)
head-elf/            orchestrator CLI: market, pipeline, Board/GitHub/git wrappers
  elves.json         the three elves: name, Board profile, droid model, tagline
krampus/             playtester CLI: author (droid), runner (Playwright), sandbox, verdicts, GIFs
keeper/              scheduled health check: checks, self-heal, droid diagnosis, Discord report
.github/workflows/   workshop-keeper.yml runs the keeper every 6 hours
.factory/droids/     krampus.md: the Krampus droid's standing rules
cloud/               Vercel Daemons setup: vercel.json, container image, start script
scripts/gateway.ps1  Windows launcher: sets KRAMPUS_MODEL (and the optional gateway key) and runs a loop
scripts/record-demo.mjs  records the README demo against the live sites with Playwright
docs/media/          demo.gif (README) and demo.mp4
docs/                spec notes, Board spike results, phase prompts, submission
AGENTS.md            rules every droid follows in this repo
SPEC.md              the full product spec
```

---

## Run everything locally

### 1. Prerequisites

| Tool | Version used | Check |
| --- | --- | --- |
| Node.js | 22 or newer | `node --version` |
| pnpm | 10.28.2 | `pnpm --version` |
| git | any recent | `git --version` |
| GitHub CLI | logged in, with push access to the repo | `gh auth status` |
| Vercel CLI | 69.1.0, logged in, with access to the team that owns the Board | `vercel whoami` |
| Factory droid CLI | 1.33.0, logged in or `FACTORY_API_KEY` set | `droid --version` |
| Docker | only for testing the daemon image | `docker --version` |

### 2. One-time setup

```bash
git clone https://github.com/mohnishb2025/sleighthebacklog.git night-workshop
cd night-workshop
pnpm install

# Chromium for Krampus
pnpm --filter krampus exec playwright install chromium

# Log droid in to your Factory account. The elves and Krampus use Factory's own models,
# billed to that account (its standard usage, then any extra usage you have loaded).
droid
```

**Optional: Vercel AI Gateway models instead.** Run `vercel setup gateway --agent droid`. It writes custom models (`anthropic/...`) into `~/.factory/settings.json`, and they read the key from `${AI_GATEWAY_API_KEY}`. Put those IDs in `head-elf/elves.json` and `KRAMPUS_MODEL`, and make the key available: as a Windows user environment variable (`scripts/gateway.ps1` loads it), or exported in your shell.

If the preview deployments are behind Vercel Deployment Protection, create a **Protection Bypass for Automation** secret on the `sleigh-run` project and put it in `krampus/.env` (git-ignored):

```bash
VERCEL_AUTOMATION_BYPASS_SECRET=<secret>
```

The agents' Board profiles need no setup: `--as <profile>` acts as `<user>+<profile>` under your login. The channel is `workshop/nice-list` in the team that owns the Board. Set `HEAD_ELF_CHANNEL` to use a different channel; the dashboard's channel is set in `apps/workshop/src/lib/wish.ts`.

### 3. Run the game

```bash
pnpm --filter sleigh-run dev       # http://localhost:5173
```

Open `http://localhost:5173/?test=1` and try `await __game.ready; __game.state()` in the browser console.

### 4. Run the tests

```bash
pnpm test                          # every package
pnpm --filter sleigh-run test      # game logic
pnpm --filter head-elf test        # market, pipeline helpers, Board parsing
pnpm --filter krampus test         # verdicts, retries, playtest loading
pnpm --filter workshop test        # toy derivation and metrics
pnpm --filter head-elf typecheck   # also: krampus, workshop
```

### 5. Run the dashboard

The Board SDK gets its token through the Vercel CLI, which waits on an open stdin. Start the dev server with stdin closed:

```powershell
$null | pnpm --filter workshop dev   # PowerShell
```

```bash
pnpm --filter workshop dev < /dev/null   # bash
```

Open http://localhost:3000. `apps/workshop` must be linked to a Vercel project in the team that owns the Board (`vercel link --cwd apps/workshop`).

### 6. Run the agent loops

Use two terminals, one per loop.

**Windows (PowerShell).** `scripts/gateway.ps1` sets `KRAMPUS_MODEL` (and loads `AI_GATEWAY_API_KEY` if you use the gateway models), then runs the pnpm script:

```powershell
& .\scripts\gateway.ps1 head-elf run
```

```powershell
& .\scripts\gateway.ps1 krampus run
```

**macOS or Linux:**

```bash
export KRAMPUS_MODEL=claude-opus-5-5     # Factory model; droid must be logged in
pnpm head-elf run                        # terminal 1
pnpm krampus run                         # terminal 2
```

Head Elf's droid path defaults to `~/bin/droid` (`droid.exe` on Windows). Set `HEAD_ELF_DROID_PATH` if yours is elsewhere.

### 7. Make a wish

Use the **+ Make a wish** button on the dashboard, or the CLI:

```bash
pnpm head-elf wish --title "Snowfall" --skill fx \
  --criteria "At least 150 snow particles are visible; state().fx.snow.count is at least 150" \
  --criteria "Snow drifts down and wraps around the screen while playing" \
  --details "Gentle snowfall over the night sky."
```

`pnpm head-elf seed` files the three starter wishes (Double boost, Pause menu, Snowfall).

Other Head Elf commands:

```bash
pnpm head-elf once <buildTaskId> [--elf Sprocket]   # one task; --elf skips bidding
pnpm head-elf market <buildTaskId>                  # show quotes and the award; posts nothing
pnpm head-elf run --elf Holly                       # loop without bidding
MARKET=off pnpm head-elf run                        # baseline: Holly builds everything
pnpm head-elf wish ... --toy <buildTaskId> --attempt 4   # new attempt on an existing toy's branch and PR
pnpm head-elf cleanup                               # remove worktrees whose PR merged or closed
```

### 8. Watch Board directly

```bash
npx @vercel/board inspect --port 4983 --scope <team-slug>
```

Open http://127.0.0.1:4983 for the raw channel, threads, claims and attachments.

### 9. A full local run, start to finish

1. Start the dashboard, Head Elf and Krampus (sections 5 and 6).
2. Make a wish.
3. Watch the Workbench for the bids, the award and the elf's progress. The PR shows up on GitHub, and Vercel builds a preview for the branch.
4. Krampus claims the playtest, plays the preview and posts a verdict with a GIF in Krampus's Booth.
5. On PASS the PR is merged and production redeploys. On BROKEN the next attempt starts on its own.

A typical toy takes 2 to 10 minutes from wish to verdict. Holly's Fable model is the slowest and can run into the 20-minute build limit.

---

## Configuration reference

Head Elf reads these (Krampus reads them too, for the shared settings). Values are never printed.

| Variable | Default | Meaning |
| --- | --- | --- |
| `HEAD_ELF_REPO` | `mohnishb2025/sleighthebacklog` | GitHub `owner/name` |
| `HEAD_ELF_BASE_BRANCH` | `main` | Branch toys merge into |
| `HEAD_ELF_REMOTE` | `origin` | Git remote |
| `HEAD_ELF_CHANNEL` | `workshop/nice-list` | Board channel |
| `HEAD_ELF_VERCEL_PROJECT` | `sleigh-run` | Project whose previews are used |
| `HEAD_ELF_VERCEL_TEAM` | `mohnishs-projects-98a26d2d` | Team slug |
| `HEAD_ELF_BOARD_SCOPE` | unset | Passed as `--scope` to `vercel board` |
| `HEAD_ELF_REPO_ROOT` | the repo containing `head-elf/` | Main checkout |
| `HEAD_ELF_WORKTREE_ROOT` | `../night-workshop-wt` | Where toy worktrees go |
| `HEAD_ELF_DROID_PATH` | `~/bin/droid` | droid binary |
| `HEAD_ELF_ELVES_FILE` | `head-elf/elves.json` | Elf roster |
| `HEAD_ELF_CLAIM_LEASE` | `15m` | Lease on claims |
| `MARKET` | `on` | `off` = baseline mode (Holly, no quotes) |
| `HEAD_ELF_DROID_TIMEOUT_MS` | 1,200,000 (20 min) | Elf build limit |
| `HEAD_ELF_BOARD_TIMEOUT_MS` | 45,000 | Per Board CLI call |
| `HEAD_ELF_PREVIEW_MAX_WAIT_MS` | 480,000 (8 min) | Waiting for the Vercel preview |

Install, test, build, git, gh, preview-poll and renew timeouts have matching `HEAD_ELF_*_MS` variables (`pnpm head-elf help` lists them all).

Krampus only:

| Variable | Default | Meaning |
| --- | --- | --- |
| `KRAMPUS_MODEL` | `claude-opus-5-5` | Model that writes playtests (Factory). With AI Gateway use `anthropic/claude-opus-5.5`. |
| `KRAMPUS_REASONING` | `medium` | Reasoning effort for that droid |
| `KRAMPUS_VISION_MODEL` | `claude-sonnet-5` | Model for the advisory vision check; `off` skips it |
| `KRAMPUS_SANDBOX` | on when Vercel credentials exist | `on` plays every playtest in a Vercel Sandbox microVM; `off` plays in local Chromium. On by default in the daemons |
| `DISCORD_WEBHOOK_URL` | unset | Discord channel webhook (env or `krampus/.env`). When set, Krampus posts every PASS and BROKEN, with the replay GIF, gold change and links, plus an "on duty" message each time he starts |
| `WORKSHOP_URL` | `https://night-workshop-rosy.vercel.app` | Dashboard base URL used for timeline links in Discord posts |

Workshop (dashboard) only:

| Variable | Default | Meaning |
| --- | --- | --- |
| `WISH_LIMIT_PER_HOUR` | 6 | Wishes accepted per hour, counted from Board |
| `WISH_LIMIT_PER_DAY` | 30 | Wishes accepted per day |
| `WISH_LIMIT_PER_VISITOR` | 2 | Wishes per visitor (IP) per window |
| `WISH_LIMIT_VISITOR_WINDOW_MIN` | 10 | That window, in minutes |
| `WISHES_PAUSED` | unset | `1` closes the wish form |

Every wish form POST must also pass Vercel BotID (basic), so scripts and `curl` get a 403. To file a wish from a terminal, use `pnpm head-elf wish ...` instead.
| `VERCEL_AUTOMATION_BYPASS_SECRET` | from `krampus/.env` | Sent as `x-vercel-protection-bypass` to protected previews |

Shared: the logins of the `vercel`, `gh` and `droid` CLIs, and `AI_GATEWAY_API_KEY` only if you use the gateway models.

---

## Running the loops in the cloud (Vercel Daemons)

The loops can run on [Vercel Daemons](https://vercel.com/docs/daemons) (Public Beta) instead of a laptop. A daemon is an always-on container that runs one loop and pulls its own work, which matches Head Elf and Krampus.

Everything for the daemons lives in `cloud/`:

- `cloud/daemons/Dockerfile` builds one image from the Playwright 1.66 base with git, gh, pnpm, the Vercel CLI and droid. `cloud/daemons/factory-settings.json` holds the droid models; the key itself comes from an env var.
- `cloud/daemons/start.sh <head-elf|krampus>` clones `main`, installs, and runs that loop. If a secret is missing it logs which one and waits instead of crash-looping.
- `cloud/vercel.json` declares the `head-elf` and `krampus` daemons, one 2 GiB instance each in `iad1`. 2 GiB is the largest size the Hobby plan allows. Krampus needs little memory, because Chromium runs in the sandboxes.

**Keep `vercel.json` out of the repo root.** Vercel applies a repo-root `vercel.json` to every project built from this repo, including `sleigh-run` and `night-workshop`. That's why the daemon config lives in `cloud/`.

The `night-workshop-daemons` project is not connected to git. Deploy it from `cloud/`:

```bash
VERCEL_ORG_ID=<team id> VERCEL_PROJECT_ID=<night-workshop-daemons project id> vercel deploy --prod --cwd cloud
```

The daemons clone `main` every time they start. To pick up new loop code, merge it to `main`, then restart the instances (`vercel daemons instances restart`) or redeploy.

Production environment variables the daemons need:

| Variable | Notes |
| --- | --- |
| `FACTORY_API_KEY` | droid headless auth; Factory models are billed to this account |
| `AI_GATEWAY_API_KEY` | Optional; only for the gateway models |
| `GH_TOKEN` | Fine-grained token for this repo only: Contents read/write, Pull requests read/write, Issues read/write (PR labels), Deployments read |
| `VERCEL_TOKEN` | Scoped to the team; used by `vercel board` |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Krampus only |
| `DISCORD_WEBHOOK_URL` | Optional; Krampus posts verdicts to that Discord channel |
| `DISCORD_BOT_TOKEN` | Optional; Krampus logs in as a Discord bot and answers @mentions (status, questions, wishes) |
| `DISCORD_CHANNEL_ID` | Optional; the only channel the bot answers in |
| `KRAMPUS_CHAT_MODEL` | Optional; model for chat answers and wish write-ups (default `claude-sonnet-5`) |
| `LINEAR_API_KEY` | Optional; a Linear personal API key. Head Elf and Krampus mirror each toy into Linear |
| `LINEAR_TEAM` | Optional; the Linear team name or key to mirror into (not needed if the workspace has one team) |

Environment variables belong to a deployment. After changing one, redeploy (`vercel deploy --prod --cwd cloud`); a restart alone keeps the old values.

Test the image locally:

```bash
docker build -t night-workshop-daemons cloud/daemons/
docker run --rm --env-file daemons.env night-workshop-daemons sh /app/start.sh krampus
```

Don't run the laptop loops and the daemons at the same time. Claims are atomic, so nothing is built twice, but you will not know which side did the work.

---

## Keeping it running (the keeper)

The daemons restart themselves when they crash. The keeper checks everything else from outside, on a schedule, so the workshop can run for weeks with nobody watching. It is the `keeper/` package, run by `.github/workflows/workshop-keeper.yml` in GitHub Actions.

**Every 6 hours it checks:**

| Check | Passes when | Self-heal |
| --- | --- | --- |
| game, dashboard | HTTP 200 and the right page | none |
| dashboard data | `/api/state` answers | none |
| toys | no toy in a working state has been quiet for 12 hours | none (reported) |
| daemons | `head-elf` and `krampus` each have a live instance | restarts an instance that is not alive |
| daemon logs | fewer than 10 error lines in 6 hours | none (reported) |
| sandbox base | `krampus-chromium-*` exists | none (Krampus rebuilds it on demand) |
| playtest sandboxes | none left running for 30 minutes | stops and deletes leaked ones |

**When something is down:**
- **Diagnosis:** a Factory droid (`droid exec`, `KEEPER_MODEL`, default `claude-sonnet-5`) reads the failed checks and the last daemon log lines, and writes a 6-line diagnosis. It is told not to run commands or edit files.
- **Alert:** the keeper posts the checks, what it fixed and the diagnosis to Discord.
- **Red run:** the run fails, so GitHub's own failure email arrives too.

**Daily report.** Every day at 16:07 UTC the keeper also posts a report to Discord:
- health
- the last 24 hours: wishes, shipped toys, Krampus catches, and Factory credits on new wishes
- all-time totals
- the gold table

**Repository secrets** (Settings > Secrets and variables > Actions):

| Secret | Needed for |
| --- | --- |
| `VERCEL_TOKEN` | Daemon status, logs and restarts, and the sandbox sweep. Without it those checks are skipped. |
| `DISCORD_WEBHOOK_URL` | Alerts and the daily report |
| `FACTORY_API_KEY` | The diagnosis droid; it only runs when something is down |

**Keeping the schedule alive.** GitHub turns off scheduled workflows in public repositories after 60 days without activity. The daily run re-enables its own workflow through the API, which community tools use to reset that counter. GitHub does not document that reset.

Run it by hand:

```bash
pnpm keeper --dry-run --report   # print the checks and the report; restart nothing, post nothing
gh workflow run workshop-keeper.yml -f report=true
```

---

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `claim_not_held` after a timeout | A claim reply was lost. Claims are never retried for this reason. Cancel the stale task or wait for its lease to expire. |
| Krampus logs nothing while playtests are ready | `claim --ready` can answer `nothing_ready` for tasks filed from the web form. Krampus falls back to listing ready playtests and claiming by id, but only once their build task is completed. |
| `Board error task_claimed ... Someone holds it` when filing a retry | Something claimed the new playtest before it was linked to its build. Run `vercel board tasks needs <playtestId> <buildId>` once the claim is released. |
| A PASS that never merges | The PR conflicts with `main`. Krampus now sends it back. Head Elf merges `main` into the branch and the elf resolves the conflicts. |
| Ctrl-C stopped an elf mid-build | Expected: the loop aborts the current droid and releases the claim, and the task becomes ready again. To stop after the current toy instead, wait until the loop is idle. |
| Dashboard hangs on first load locally | Start it with stdin closed (`$null \| pnpm --filter workshop dev`). |
| Every game preview shows **Canceled** | A `vercel.json` at the repo root applies to all projects. Keep project config in each project's own folder (the daemons' is in `cloud/`). |
| Krampus BLOCKED: "the build thread has no preview URL" | Head Elf found no preview for the commit within 8 minutes, so the build finished without one. Krampus fails that playtest; fix the preview and resume the toy with `pnpm head-elf wish --resume-from <buildTaskId> ...`. |
| `HTTP 403: Resource not accessible by personal access token` in the cloud | `GH_TOKEN` is missing a permission. It needs Contents, Pull requests and Issues read/write, plus Deployments read. |
| Every playtest BLOCKED with `Vercel Sandbox: ...` | Krampus could not create a sandbox. On the daemons, check that OIDC is enabled for `night-workshop-daemons`. Locally, set `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`. `KRAMPUS_SANDBOX=off` plays locally meanwhile. |
| Droid returns 402 | Factory usage limit reached. Load extra usage in Factory, or switch to the AI Gateway models (see "Optional: Vercel AI Gateway models"). |

---

## License

MIT. See [LICENSE](LICENSE).
