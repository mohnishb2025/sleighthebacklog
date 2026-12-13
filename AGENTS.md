# Night Workshop: rules for every droid

These rules apply to every droid (elf, Krampus, Head Elf helpers) working in this repo.

- **pnpm only.** Never use npm or yarn. Install with `pnpm install`; run a package's scripts with `pnpm --filter <package> <script>`.
- **No secrets.** Never commit, print or paste secrets, tokens or `.env` files. `.env*` is git-ignored; keep it that way.
- **No git writes, no deploys.** Never run `git commit`, `git push` or any deploy (`vercel`, `vercel deploy`, etc.). Head Elf owns commits and deploys.
- **Test before finishing.** Run the tests of the package you changed (for example `pnpm --filter sleigh-run test`) and make sure they pass before you say you are done.
- **Stay in your package.** Keep changes inside the package you were asked to change. Read that package's own `AGENTS.md` first (for the game: `apps/sleigh-run/AGENTS.md`).
- **Do not edit `SPEC.md`.**
