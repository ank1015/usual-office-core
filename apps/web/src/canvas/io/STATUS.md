# Task C: running status

What is done and what is left in the canvas-panels branch, kept so the work can resume after a
stop.

## Done

- IO-003…017, PROTO pane, player and overlay, TOKEN-013, COMP-034 (own cards), COMP-035,
  COMMENT-008…013, LINK-010 Paste Link, link marks, Update/Open/Break.

## Left (in this order)

1. DONE: engine reads; client uses instances() and componentPreview.
2. DONE (fa433e7): setStorybookSource op.
3. DONE: LINK-004 (`{ undo: false }`, links/LinkWatcher.ts; fixed frames/host.ts #send before ready).
4. DONE: LINK-010 Edit Links, Link to Data…, F9, `LinkSource` (links/LinkSource.tsx) for B.
5. DONE: COMP-034 library sections, Publish checklist, Update all, Update everywhere, tab dot.
6. DONE: COMP-031 (assets/ImportDialog.tsx, importing.ts).
7. DONE: IO-018 Storybook import (io/storybook/, fixture spec/acceptance/fixtures/storybook-static).
8. DONE: IO-010 canvas tabs in Choose Tabs (io/workbookPdf.tsx; file/ExportTabs.tsx, exportPdf.tsx).
   Builds use CARGO_TARGET_DIR=<worktree>/target (own folder, not .target-canvas).
9. DONE: TOKEN-013 acceptance (spec/acceptance/canvas-tokens.spec.ts).
10. DONE: LINK-008 Copy Link on an element (`element.copyLink`, links/anchors.ts), canvas anchors in
    dataLinks (sources.ts, resolver.ts), `?at=` in shell/address.ts.
11. DONE: A's walkthrough fixes: player glyph size, Insert Instance beside an out-of-flow main,
    `canvas:component` / `canvas:instance` glyphs for B's layer rows, Create Component uses the layer name.
12. DONE: per-ID status sent; check:full green except load-bound timing tests (see report).
13. DONE: the review list (items 1–20, TOKEN-012 Tokens menu, IO-018 network isolation, Storybook
    card thumbnails fit what the component draws, "No instances on this canvas.").
14. DONE: hands-on QA 1–9: Assets drag lands at the pointer and picks the instance; interactions
    on a main reach its instances (engine, systems.rs); Create Component off on a main;
    Description caption; canvas dialogs at the panels' scale (ui/dialog.css, `DIALOG`); one look
    for printed canvas pages; player pickers as dark menus (prototype/PlayerPicker.tsx); comment
    times in words and element locations; the tab's name reaches exports (shell/CanvasTab.tsx).
