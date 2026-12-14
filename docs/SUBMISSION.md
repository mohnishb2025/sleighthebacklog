# Night Workshop: submission draft

## Project name

Night Workshop

## Roster

Mohnish Behera (fill in the full roster on the form)

## What we built

Night Workshop is a software factory that clears a game's backlog while you sleep. Every wish lands on **Vercel Board** as a build task and a linked playtest task. Three elf agents (Factory Droids on different models: Tinsel on Haiku, Sprocket on Sonnet, Holly on Opus) bid gold to build it. The best-value elf claims the task, builds the feature in its own git worktree, and opens a GitHub pull request with a Vercel preview. Then **Krampus**, an adversarial playtester droid, writes a Playwright playtest from the wish's acceptance criteria without ever reading the elf's code, plays the live preview, records a replay GIF and posts a verdict. A PASS merges the PR and Vercel ships it to production. A BROKEN verdict sends it back with Krampus's findings.

**Who it helps:** anyone with a backlog of small features who wants them built, verified and shipped with proof, not just "done" from an agent.

**What Factory did:**
- Droids built the whole system: the game, Head Elf, Krampus, the elf market and the Workshop screen, in parallel worktrees.
- Each elf is a `droid exec` run on its own model.
- Krampus is a custom droid (`.factory/droids/krampus.md`) that writes playtests and cannot run code.

**What Vercel did:**
- **Board** is the factory floor: wishes, bids, claims, handoffs (playtest `needs` build), verdicts with GIF attachments, and "shipped".
- Every elf branch gets a Vercel preview, and Krampus reaches it through a Protection Bypass for Automation key.
- Production deploys from `main` on merge.

## Links

- Workshop dashboard (live, reads Vercel Board): https://night-workshop-rosy.vercel.app
- Live game: https://sleigh-run-chi.vercel.app
- Code: https://github.com/mohnishb2025/sleighthebacklog
- Example toy PR (Pause menu, approved by Krampus): https://github.com/mohnishb2025/sleighthebacklog/pull/1

## Try it

1. Open https://sleigh-run-chi.vercel.app, press Space to fly, then press Esc. Expected: the game freezes and a PAUSED overlay shows Resume and Restart. Esc resumes. This feature was wished for, built by an elf, playtested by Krampus and shipped by the factory.
2. Sample wish: "Snowfall (fx): at least 150 snow particles; `state().fx.snow.count` at least 150; frame rate stays at 55 fps or more for 5 s."

## Challenges

- **Best use of Vercel Board:** timestamps TBD after recording. Show: wish task created, bids, claim by `elf-tinsel`, playtest becomes ready via `needs`, Krampus verdict with GIF, shipped.
- **Best use of Factory Primitives:** timestamps TBD. Show: elf droid builds the feature; the Krampus custom droid writes the playtest; the replay GIF and assertions are the validation.

## Honest numbers from today (measured)

- Elf build time: Tinsel (Haiku) 98 s; Sprocket (Sonnet) 186 to 211 s.
- Krampus: about 50 s to write a playtest, about 5 s to play it.
- Merge to live: about 30 s.
- Krampus caught one real gap: the pause overlay was drawn but not exposed in state. Two of his early BROKEN verdicts were his own test mistakes, fixed by giving him the game's canvas and timing rules.
