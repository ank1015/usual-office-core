# Extensions, viewers and presence

The fifth phase of the roadmap in `docs/vision.md`. Decision 0043 made the editor a component a
host mounts. This phase lets a host add to it and replace parts of it through one API, the one
the built-in features use, and lets it show other people working in the same workbook.

- **Every ribbon control is a command.** The ribbon already registered each control per editor
  (`editor/ribbon/commands.ts`); `commands` on the editor's handle (`WorkbookEditor`'s `ref`)
  and on an extension's context lists them (`list()`, each a `CommandInfo` with its tab, group,
  label and whether it is disabled now), tells whether one exists (`has`) and runs one (`run`).
  A control's ID is its tab and label (`home.bold`, `insert.link`), so a control is a command
  without its code naming one. An extension's commands are run by the ID it gives them.
- **`defineExtension` is the API.** An extension (`extensions/extension.ts`) has a dotted
  `name` and gives any of:
  - `commands`: functions of an `ExtensionContext`, or `{ label, run, enabled }`;
  - `ribbon`: groups of buttons, each a command or a panel, at the end of a tab the editor has
    (`tab: 'insert'`) or on a tab of their own after the editor's, for every kind or some
    (`kinds`);
  - `contextMenu`: a command in the menu of a document's text, a sheet's cells, a slide's
    objects or a canvas's elements (`when`);
  - `panels`: drawn in the editor's side pane (the sheet's, the document's and the
    presentation's, and a pane beside the canvas's right sidebar);
  - `on.selection` and `on.change`: the selection (below), and each change to the workbook,
    with whether it was the person's own (`own`) or arrived from elsewhere.

  `defineExtension` checks the name and that the ribbon and the menus name commands and panels
  the extension has. The context gives the workbook, the tab, its kind, the host's mode,
  `selection()`, `commands`, `openPanel`/`closePanel`, `toast`, `openLink`, `navigate` and
  `insertText`, which types at the selection of a document as the person would: one undo step,
  and a suggestion while suggesting. A host passes its extensions as `WorkbookEditor`'s
  `extensions`; the editor's handle has `commands` and `on('selection' | 'change')`.

- **The built-in features are extensions a host replaces by name.** `extensions/builtIns.ts`
  names comments, find, version history, the link dialogs and Show Changes
  (`usual-office.comments`, …). An extension a host gives with one of those names takes its
  place: the editor hides that feature's ribbon controls, menu items, panes and marks, and its
  commands and shortcuts do nothing, while the host's extension adds its own. An extension with
  only the name turns the feature off. The keys a replaced feature had (Ctrl+F, Ctrl+H, Ctrl+G,
  Ctrl+K) pass to the host's page; links already in the content still show and open, and links
  to data (Linked Content, Paste Link) stay with the editor. The parts check `useBuiltIn(name)` in React,
  `isBuiltIn(editor, name)` outside it, and `<BuiltIn name>` around a control. A replaced
  canvas has no commenting mode.
- **Read-only viewers draw a tab as it prints.** `DocumentView` (`/docs`), `SheetView`
  (`/sheets`), `SlidesView` (`/slides`) and `CanvasView` (`/canvas`) take `book`, `tab`, and
  `scale` or `width` (by default the viewer's width, never past actual size), with `page`,
  `slide` or `frame`. Each reads the workbook as last saved, follows its changes (`followLog`
  in the IndexedDB backend), and has a host of its own in `view` mode, with no ribbon, editor or
  editable element. What draws them is what Print and PDF draw: `DocumentPaper` laid out by
  `PageLayouter` (shared with the editor), the sheet's `SheetPages`, the slides' `PrintedSlide`
  and the canvas's `PrintedFrames`. The drawing loads when a viewer first mounts.
- **Each kind publishes its selection.** `selection.ts` keeps the editor's selection as a
  `Selected`: a document's anchor and focus (`{ paragraph, at }`) and its text, a sheet's
  sheet, active cell and ranges in A1, a canvas's page, frames and elements, a presentation's
  slide and objects; with the tab. The handle's `selection()` reads it, and `on('selection')`
  and extensions follow it. A tab no longer shown withdraws its selection.
- **Presence draws other people.** With `presence` (a `PresenceChannel` from
  `@usual-office/session`), the editor publishes `{ author, tab, selection }` as the selection
  moves (at most every 50 ms, without repeats, and `{ author }` alone as it closes) and draws
  everyone else's on the tab shown: a document's highlight and named caret, a sheet's range
  outlines and the active cell's name, a canvas's frame and element outlines, a slide's object
  outlines. A person's colour comes from their author ID (`--uo-presence-1` to `-8`), and the
  header shows who else is in the workbook. What the channel gives is checked field by field.
- **An editor keeps its own place.** `WorkbookEditor` shows the tab its host gives (`tab`) and
  then wherever the person goes, telling the host (`onTabChange`), so a host need not follow.

Not done here, and why:

- **Keyboard shortcuts are not all commands.** A shortcut that is also a ribbon control runs the
  same code, but the shortcut tables (`editor/shortcuts.ts`, the sheet's and the canvas's) are
  not yet read from the commands, and a host cannot rebind one.
- **IDs come from labels.** `home.bold`, not `format.bold`: naming every control's command by
  hand is a large change for no gain to a host, and the ID is stable while the label is.
- **No `context.session.edit`.** The editors do not run on `Session` yet (decision 0043), so an
  extension changes a document by `insertText` or by running a command; edits of any kind come
  when they do.
- **The canvas has no ribbon.** Its menus and sidebars are its own; extensions add to its
  element menu and its panel pane only.
- **A document's viewer shows it without markup**, as Print does, so a document with tracked
  changes may paginate a little differently from the editor showing its markup; and it loads
  some of the editor's shared modules with the text's.
- **The PDF of chosen tabs still opens each document in the editor** to capture its pages,
  though they are drawn by `DocumentPaper`.
- **Peers' carets in slide text** are not drawn; their objects are.
- **A canvas's hidden actions still take their keys**, so a replaced find's ⌘F does nothing
  there rather than reaching the host.
- **The built-ins are gated, not rewritten.** Each keeps its code where it was, behind its name,
  rather than being moved behind `defineExtension`'s own surface. A host replaces one; it does
  not get the built-in's parts to recompose.

The tests: `apps/web/e2e/custom-extension.spec.ts` runs `examples/custom-extension` (an Insert
group, a context menu item and a side panel that type into the document);
`apps/web/e2e/embed.spec.ts` replaces the built-in comments with a stub
(`harness/embed.html?stub-comments`) in a document and a sheet, and the other four with empty
extensions (`&replace=`) in a document, a sheet and a presentation; `apps/web/e2e/presence.spec.ts`
(`harness/presence.html`) checks the published selection and peers drawn in each kind; and
`apps/web/e2e/viewers.spec.ts` (`harness/viewers.html`) shows each kind read-only, beside an
editor whose saves it follows.
