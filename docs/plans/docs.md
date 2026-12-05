# Plan: documents

A workbook's third kind of tab: a document, edited as in Word for the web
([0029](../decisions/0029-documents.md)). Word is the reference for how it looks and works
(`spec/reference/word/`). Four phases, each live before the next.

## Phase 1: Writing, alone and together

A document exists, and people write and format it, at once.

- "Document" in the tab bar's Add menu; a document's tab, renamed, moved, copied and deleted as
  any tab is.
- Pages: Letter, 1 inch margins, on grey; text runs on to the next page.
- Typing, selecting, deleting, Enter, Backspace, cut, copy and paste (its text, and its
  formatting between documents), undo and redo.
- Home: Undo and Redo; Clipboard; Font (font, size, grow and shrink, clear formatting, bold,
  italic, underline, strikethrough, subscript, superscript, text highlight, font colour);
  Paragraph (bullets, numbering, decrease and increase indent, align left, centre, right and
  justify, line and paragraph spacing); Styles (Normal, No Spacing, Heading 1 to 3, Title,
  Subtitle, Quote).
- The keys Word has for these (Ctrl+B, I, U, E, L, R, J, Ctrl+Alt+1 to 3, Tab in a list…).
- The status bar: Page N of M, its word count, zoom.
- Two people in one document: each one's typing kept, each one's caret and selection shown to
  the other in their colour.

## Phase 2: Agents

Agents read and write documents with `run`, as they do sheets and pages.

- The scripts' API: `wb.doc(name)`, `wb.addDoc(name, {markdown?})`; a document's paragraphs,
  text, styles and marks; `find`, `replace`; writing it as Markdown and reading it so;
  inserting after a paragraph; `help('docs')`, a guide to documents that look finished.
- Where an agent is in a document, shown as people's carets are.
- Find and Replace in the app (Home's Editing).
- A page's `workbook` reading a document's text.

## Phase 3: Insert and Layout

- Insert: page break, table, picture, link, header and footer, page numbers, symbol, emoji, and
  values and tables from the workbook's sheets, live.
- Layout: margins, orientation, size, columns; indent and spacing; page colour and borders.
- References: table of contents, footnotes and endnotes.

## Phase 4: Review, View and files

- Comments on text; suggesting (tracked changes, accepted or rejected), people's and agents'.
- Review: comments, Show Changes and Version History, as a sheet's; word count.
- View: navigation pane (by headings), ruler, zoom, immersive reader.
- A document saved as .docx and as PDF, printed, and a .docx opened as a document.
