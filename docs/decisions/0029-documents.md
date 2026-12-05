# 0029: Documents: a tab of paragraphs, edited as text, merged by the engine

**Decided.** The third kind of tab (decision 0020) is a document (`doc`; "Document" in the
app): text in paragraphs, laid out on pages, edited as in Word. It comes in four phases
(`docs/plans/docs.md`), each live before the next.

- **The engine holds a document as paragraphs, each with an ID, of runs of text.** A
  paragraph has its ID (decision 0003), its style (`Normal`, `Heading 1`, …), what it sets apart
  from its style (alignment, indents, spacing, line spacing, its list and level), and its runs:
  pieces of text, each with its marks (bold, italic, underline, strikethrough, sub- or
  superscript, font, size, colour, highlight). Runs side by side with the same marks are one
  run; a paragraph's text has no line breaks. Later phases add blocks of other kinds beside
  paragraphs (tables, pictures, page breaks), each with its ID.
- **A place in a document is a paragraph's ID and an offset in its text**, counted in UTF-16
  code units, as browsers and JavaScript count (`"é".length`). Never a place in the whole
  document: one paragraph's edit does not move another's places.
- **Changes are operations on a paragraph**: `insertText`, `deleteText`, `formatText`,
  `splitParagraph` (Enter), `joinParagraphs` (Backspace at a paragraph's start), `setParagraph`,
  `insertParagraphs`, `removeParagraphs`; and `setDoc`, the document written whole. An edit
  across paragraphs is several of them in one change: undone as one.
- **The engine has the styles**: Word's built-in ones, with their looks (`spec/docs/engine.md`),
  so that the app, agents and a .docx written later agree. A document's own styles come with a
  later phase.
- **Two people's edits merge** as two edits to cells do (decision 0011): a change placed after
  another made at the same time has its places moved past it. Text typed in one paragraph by
  two people keeps both; an edit to a paragraph another removed is dropped; a split or join
  moves the places after it to where their text now is.
- **The editor is our own**, over the browser's editable text (`contenteditable`): the browser
  draws the text, the caret, the selection and spelling marks, and composes what keyboards in
  other languages type; every change it would make itself is stopped (`beforeinput`) and made an
  operation, through the editor's `apply`, and the paragraph drawn again from the engine.
- **Pages as Word shows them**: Letter, 1 inch margins, on grey, one after the other, with
  "Page N of M". Where a page ends is found from where the text's lines fall; a paragraph may
  run on to the next page. A document's page size and margins are kept with it, from the
  start, and changed in phase 3.
- **Its font is Calibri (Body)**, 11 pt, as Word's before 2023: the app already serves a font
  with Calibri's measures (Carlito) for sheets, and the same text then fills the same lines
  here, in a .docx and in Word. Aptos, Word's font now, is not one we may serve.
- **The file holds a document at a new version**: `kind` and `doc` on its tab, as a page's
  `page`. A workbook without one is written as before.

**Why.** A document's text is edited a character at a time, by people and agents at once: only
places inside a paragraph, moved past each other's edits, keep everyone's typing. IDs on
paragraphs keep comments, cursors and agents' edits on what they were on as text moves around
them. Our own editor keeps the rule that every change is the engine's operation, which an
editor library's own model of the document would break; the browser's editable text still
does what is hard (carets, selections, input methods, spelling).

**Not chosen.**

- A document as HTML, as a page is: an element's text is written whole (decision 0022), so two
  people typing in one paragraph would lose one's typing.
- An editor library (ProseMirror, Lexical, Tiptap): a second model of the document beside the
  engine's, kept in step with it, and its own undo and history to turn off.
- A CRDT (Yjs, Automerge): the room already orders changes and the engine already moves one past
  another (decision 0011); a second way of merging for documents alone.
- Places counted across the whole document: every edit would move every place after it, and
  two edits far apart would have to be moved past each other.
- Drawing the text ourselves (on a canvas, as Google Docs does): a text layout, carets, input
  methods and accessibility to write before the first word is typed.
- Aptos and Word's 2023 looks: a font we may not serve, and a layout that would change when it
  falls back.

**What it means.** `SheetKind::Doc`, its content and operations in `crates/core`, its reverses
and transforms, a file version; `apps/web/src/doc/` for its editor, ribbon and status bar;
`spec/docs/` for what it does; the scripts' API gains documents in phase 2.
