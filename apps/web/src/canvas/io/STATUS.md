# Task C: running status

What is done and what is left in the canvas-panels branch, kept so the work can resume after a
stop.

## Done

- IO-003…017, PROTO pane, player and overlay, TOKEN-013, COMP-034 (own cards), COMP-035,
  COMMENT-008…013, LINK-010 Paste Link, link marks, Update/Open/Break.

## Left (in this order)

1. Engine: `componentUsages`, `instances`, `componentPreview`, `componentCandidates` reads in
   crates/canvas design.rs, crates/wasm canvas.rs, packages/core; then the client uses them
   (assets/logic.ts `componentContext`, AssetsTab previews).
2. Engine: `setStorybookSource` op (reverse, `canvas.changed`, file round-trip).
3. LINK-004: `session.apply(ops, { undo: false })`; a watcher refreshing shown-page links.
4. LINK-010: Edit Links to Files dialog, Link to Data…, F9, the Design pane's source text
   component.
5. COMP-034: library sections (`setLibraries` from the workbook's other canvas tabs), Publish
   checklist, library updates / Update all / Update everywhere, tab dot.
6. COMP-031: Import from another workbook.
7. IO-018: Storybook import (fixture spec/acceptance/fixtures/storybook-static).
8. Status line per ID; `pnpm check:full`; report.
