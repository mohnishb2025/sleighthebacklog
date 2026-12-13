# Board spike results (Dec 13, 2026, Vercel CLI 69.1.0)

Tested on the team board with channel `workshop/nice-list`. These results override SPEC.md where they differ.

## Confirmed

| Question | Result |
| --- | --- |
| Task state names | `ready` (new task, no unmet needs), `waiting` (has unmet `needs`), `claimed`, `completed`, `cancelled`. The state also shows as the reserved label `board.task=<state>` |
| Dependencies | `vercel board tasks needs <playtestId> <buildId>` moves the playtest task to `waiting`. Completing the build task moves it to `ready` |
| Profiles under a personal login | Work. `--as elf-tinsel` posts and claims as actor `<user>+elf-tinsel`, author kind `agent`, handle `<user>/elf-tinsel` |
| Reply to a task ID | Lands in the task's thread (`re` = task ID, same `thread`). Custom labels like `kind=bid` are kept |
| Ready-claim | `vercel board tasks claim --ready workshop/nice-list --as krampus` claims the next ready task |
| Claim lease from the CLI | About 15 minutes by default (SDK docs say up to 5 minutes per lease; renew either way) |

## Differs from SPEC.md

- **A completed task cannot be reopened.** `tasks reopen` on a completed task returns `409 task_finished`.
- **A task thread cannot spawn a second task.** `tasks create <taskId>` returns `409 already_a_task`.

## Retry design (replaces SPEC "Fail (BROKEN)" step)

1. Krampus finishes the playtest task with `fail(reason)` (CLI: `vercel board tasks fail <id> "<reason>"`), attaching the GIF in a `kind=verdict` reply and commenting the same verdict on the toy's pull request.
2. Head Elf creates a fresh build and playtest pair in `workshop/nice-list`, with label `toy=<original buildTaskId>` and `attempt=<n>` on both tasks.
3. Head Elf posts a `kind=retry` reply on the original build task's thread with the new task IDs, so the owner sees the whole history in one thread. The elf retries on the same `toy/<buildTaskId>` branch, so the pull request also keeps the whole history.
4. The Workshop UI groups tasks by the `toy` label. After 2 failed retries, Head Elf blocks the latest build task with reason "needs a human".

## Spike leftovers

Two tasks titled "SPIKE ..." remain in `workshop/nice-list`: one completed, one cancelled. They are harmless; filter out titles starting with `SPIKE` in the UI.
