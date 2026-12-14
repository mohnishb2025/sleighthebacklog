# Demo video script (3:00 max)

**Record:** press `Win + Shift + R` (Snipping Tool screen recording) and select the whole screen, or press `Win + Alt + R` (Xbox Game Bar). Turn your mic on.
**Upload:** YouTube, visibility **Unlisted**. Paste the link into the submission. Check it plays while you're signed out.

**Open these tabs before recording, in this order:**

1. Workshop screen (live link): the `night-workshop` Vercel URL
2. Board viewer: http://127.0.0.1:4983, channel **#nice-list**
3. PR #2 (Double boost): https://github.com/mohnishb2025/sleighthebacklog/pull/2
4. PR #1 (Pause menu, merged): https://github.com/mohnishb2025/sleighthebacklog/pull/1
5. Live game: https://sleigh-run-chi.vercel.app
6. The terminal tabs "Head Elf loop" and "Krampus loop" (scroll up to show the Double boost run)

| Time | Show | Say (roughly) |
| --- | --- | --- |
| 0:00-0:15 | Workshop screen | "This is Night Workshop. You make a wish, elf agents bid to build it, Krampus tries to break it, and only what survives ships. Every step lives on Vercel Board." |
| 0:15-0:45 | Board viewer, Double boost thread: the task, three bids, the award, the claim by `elf-sprocket` | "Each wish is a Board task. Three elves on different models bid gold and confidence. Sprocket won at 20 gold against Holly's 38, so the cheaper elf got the job. He claims the task under his own profile." |
| 0:45-1:15 | Head Elf terminal log, then PR #2 | "Sprocket is a Factory droid. He builds the feature in his own branch, runs the tests, and Head Elf opens a pull request with a Vercel preview." |
| 1:15-1:50 | Krampus terminal log, then the verdict and GIF in Board, then the comment on PR #2 | "Then Krampus, a custom Factory droid, writes a playtest from the wish's checks without reading the code, and plays the live preview. Sprocket's unit tests passed, but Krampus caught a real bug: boosts refill before every press, so the sleigh never runs out. BROKEN, with a replay GIF as proof." |
| 1:50-2:25 | Board: Pause menu thread, then PR #1 merged, then the live game (press Space, then Esc) | "Here's one that shipped. Pause menu. The first try drew the overlay but didn't expose it, so Krampus couldn't verify it. Tinsel fixed it in 98 seconds, Krampus passed it, it merged, and it went live about 30 seconds later." |
| 2:25-2:50 | Workshop screen metrics, or this table spoken over it | "Measured today: elves build in 1.5 to 9 minutes, Krampus tests in about a minute, merge to live takes 30 seconds. One wish goes from idea to live in about 7 to 12 minutes, with proof at every step." |
| 2:50-3:00 | Workshop screen | "Factory droids build it, Vercel Board runs the floor, Vercel ships it. Night Workshop." |

**Challenge timestamps for the submission description:**

- Best use of Vercel Board: 0:15-0:45 and 1:50-2:25
- Best use of Factory Primitives: 0:45-1:50
