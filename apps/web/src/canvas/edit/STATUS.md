# CANVAS-EDIT status (branch canvas-edit)

- 001–007 runtime, channel, protocol, commits, inspection, hit testing, keys: done.
- 008–010 picking, double-click, locked/hidden: done (Playwright 008, 009, 010).
- 011–018 Design pane: done (Playwright 011–018). 016 fields follow the text run while editing.
- 019 style gestures and rescue: done. 020 HTML tab: done, engine refuses `invalid_structure`.
- 021 geometry: done. 022 grips: done, edges snap to guides and sibling boxes (Option frees).
- 023 nudging: done. 024 drags: done, Ctrl snaps to guides, out of the frame transfers to the
  frame under the pointer or makes a standalone frame.
- 025 drawing in a frame: done (stage's draw.ts). 026–030 text editing, commit, formatting,
  runs, normalization: done (runtime text.ts). 031 text actions, 032 find/replace: done.
- 033 pictures: done, Replace by file or URL (`inline_data` refused), drop on a picked image.
- 034 crop, 035 path grammar, 036 path editor: done. 037 structure: done, Duplicate carries
  `#id` rules for renamed ids. 038 grouping/auto layout: done.
- 039 clipboard: done, keyframes/fonts renamed on clash, `#id`/`url(#id)` follow renames,
  pictures and SVG text pasted, IO-016 import for documents and files.
- 040 copy/paste properties and Pick Color (EyeDropper): done.
- 041 layers: done, engine `canvas.layers`, row drags with placement, across frames, to root.
- 042 link dialog: done. 043 context menu: done (component, link, export items are C's ids).
- 044 shortcuts: done. 045 undo: done.
- PROTO-010 frame paste rewrites targets; TOKEN-014 vector bindings show bound: done.

LINK-010 source text, copyLink and layer icons: A wires them on canvas-stage.

Review, batch 1 (runtime trust), commit per item:

- [x] 1 port hijack: reversed handshake (runtime sends its port with `uo:ready`), one ready per
      load, remount on a second load or `uo:unload`; C's hosts and runtimes follow. 17 reload: same.
- [x] 4 flush pending text on unmount (pagehide hook + port drain; CanvasTab waits).
- [x] 7 undo/redo ends text editing; a render not made here that changes the edited element ends editing.
- [x] 13 `uo:wheel` (stage) and `uo:follow` (followTarget) wired; stage Cmd+click follows too.
- [x] 19 `uo:view` outline and cursor sent from the stage (outline view shows iframes now).

Review, batch 2 (editing): [x] 1, 2, 4–14, 16, 17, 21, 23, 24. Left: 18–20, 22, 25, 26, EDIT-034 outside click,
vectorPaint mixed; #3 verify only; #15 is batch 1's item 4.

Review, batch 3 (QA): [x] #1 paste marker (own `web` format, text match). Then batch 2, then 2–12: auto
layout (= batch 2 #7), Google fonts load or hide, radius unit, text hugs content, paste clamps
into the frame, clipboard image placed and named, Design grid/slider/font picker/ui menus, layer
icons and component names, HTML tab wraps, no grips on locked, W with a stroke.
