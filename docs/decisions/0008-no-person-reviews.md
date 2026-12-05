# 0008: No person reviews a pull request: the spec authorises, checks verify

**Decided.** Pull requests are made, reviewed and merged by the factory, with no person in
them. What a person's review would guard is guarded so:

- **The spec authorises.** The parts that are hard to undo (the engine's file format, the
  browser's storage, deployment) change only in a pull request whose spec change needs them: a
  requirement that cannot be met without changing them. Storing a new kind of thing (as
  `spec/workspace/files.md`'s uploaded files are) needs storage to change; a button does not.
- **Checks verify.** A change to the file format or to storage comes with its upgrade: every
  earlier version still opens, which a test shows (`crates/core/tests/file.rs`, and a test of
  the storage's upgrade from the version before).
- **The reviewer checks the authorisation.** It rejects a change to these parts that no
  requirement of the spec change needs, and accepts one that a requirement needs and whose
  upgrade is tested.
- **The rules and the checks are not changed by implementations.** `AGENTS.md`, the
  `AGENTS.md` of folders, `scripts/`, the lint and type configuration, CI, `boundaries.json` and
  `docs/decisions/` are changed by whoever writes the spec, on `main`, not in a pull request
  that implements something.

**Why.** People are out of pull requests so that the factory is as fast as its checks (see the
factory's design). A rule that waits for a person would hold every such pull request forever.

**Not chosen.** Keeping a person's approval for the parts above: it would be the one gate that
never opens on its own.

**What it means.** `.github/CODEOWNERS` lists these parts, so that changes to them are seen; no
one's approval is required.
