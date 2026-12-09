# Notes for Claude Code sessions

Read the README's [Develop](README.md#develop) section first, especially "How the code works". It covers the
commands, the layout, syncing, the database, pricing in the code and the tests. "How the numbers are worked
out" is the specification for every figure: when a calculation or the UI changes, update that section and
run `pnpm build && pnpm screenshots`.

## Private data

- `.env` and `data/` hold the owner's API keys and real usage. They are git-ignored. Never commit them,
  print them or send their contents anywhere.
- To look at real data, open the database read-only (`scripts/appDb.ts`), or copy it with `VACUUM INTO` to
  a scratch file and run code against the copy. Never write test runs into `data/`.
- Never put real account details (address, MPAN or MPRN, meter serials, account number, real costs) in
  commits, pull requests, screenshots or test data. Screenshots come from `pnpm demo` only.

## Working here

- Commit or push only when asked. Branch off `main` (`feat/…`, `fix/…`, `chore/…`), one pull request per
  change, merged on GitHub after CI passes. Commit titles are plain imperative sentences with no `feat:`
  style prefix, followed by a short body.
- The owner uses Windows (PowerShell and Git Bash, CRLF working copies). Python isn't installed.
- Run tests with `pnpm test` (optionally with a path), not `npx vitest`: `scripts/vitest.mjs` works around
  a Windows drive-letter casing bug.
- Write prose (README, comments, UI text) in plain UK English, and explain why as well as what.
- The dashboard has light and dark themes. Use `shade-*` for greys there, not `slate-*` or `white`, and give
  pale accent colours a `dark:` partner. "Light and dark" in the README's "How the code works" says why.
