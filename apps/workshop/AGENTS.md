# Workshop (apps/workshop)

Next.js App Router UI for the Night Workshop. It reads Vercel Board (`@vercel/board`, channel `workshop/nice-list`) on the server only.

- `src/lib/derive.ts`: pure grouping of Board tasks into toys, state derivation and metrics. Unit-tested; keep Board I/O out of it.
- `src/lib/wish.ts`: wish validation (zod) and the task text formats. They must stay identical to `head-elf/src/toy.ts`.
- `src/lib/board.ts`: the only module that talks to Board (3 s cache).
- Never send Board tokens to the browser. Attachments go through `/api/attachments/[id]`, which serves only IDs seen on toy threads.
- Locally, the Board SDK mints its token through the Vercel CLI, which waits on an open stdin: start the dev server with stdin closed (PowerShell: `$null | pnpm --filter workshop dev`).
- Tests: `pnpm --filter workshop test`. Typecheck: `pnpm --filter workshop typecheck`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
