# 0006: How work is checked

**Decided.**

- **Two tiers, one command each.** `pnpm check` (about ten seconds: formatting, lint, types,
  boundaries, Rust and TypeScript tests) while working; `pnpm check:full` (those, then the
  shipped build tested in a browser) before a pull request. CI runs the same, in parallel
  jobs: `pnpm check`, `pnpm build`, and the browser tests on that build in four shards.
- **Quiet when it passes, all of it when it fails.** Each check is one line; a failing one prints
  its output and its name. Output is read by agents as much as by people.
- **Strict.** Warnings fail. TypeScript is strict, with unchecked index access; clippy is
  pedantic.
- **No retries, no sleeps.** A flaky test is a bug, fixed or removed, never retried.
- **One setup everywhere.** `scripts/setup.sh` sets up a laptop, CI and an agent's sandbox
  (`.devcontainer/Dockerfile` runs it), so that what passes in one passes in the others.
- **Boundaries are checked.** `boundaries.json` lists what each part may depend on, outside
  packages included: a new dependency is a visible change, said with why in its pull request.

**Why.** Agents work only as well as what tells them they are wrong. A check that is slow is not
run; one that is flaky is not trusted; one whose output is noise is not read.

**Not chosen.** Test IDs in the app's markup: tests find things by role and name, as people and
agents in a browser do.
