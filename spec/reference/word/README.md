# Word for the web: the reference for documents

A document's tab looks and works like Word for the web (word.cloud.microsoft) with its
simplified (single-line) ribbon, at a 1512 × 806 window. The screenshots here are from it:
`01-home-full-1512x806.jpg` and those of menus are 1:1 with CSS pixels; the ribbons
(`02`–`07`) are the ribbon's strip, a little over 1:1.

The shell (top bar, tab row, ribbon card, status bar) is the workbook's, as Excel's is
(`spec/reference/excel/`). What is a document's own:

| Part        | Where                  | Notes                                                                                                                  |
| ----------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Page        | x 339–1155, from y 201 | 816 pixels wide at 100% (Letter, 8.5 inches); white, a thin grey border; on the editor's light grey; pages 16 px apart |
| Margins     | 96 px                  | An inch at 100%                                                                                                        |
| Status bar  | y 786–806              | Left: "Page 1 of 1", "0 words"; right: Zoom Out, slider, Zoom In, "100%"                                               |
| Home ribbon | `02-home-ribbon.png`   | Undo/Redo; Clipboard; Font (two rows); Paragraph (two rows); Styles gallery; Editing (phase 2)                         |

Ribbons of later phases: Insert (`03`), Layout (`04`), References (`05`), Review (`06`), View
(`07`). Menus: the Styles gallery (`10`), Bullet Library (`11`), Numbering Library (`12`), Line
Spacing (`13`), Font Color (`14`).

We keep the tabs File, Home, Insert, Layout, References, Review and View, each in the phase that
brings it; not Help, Dictate, Editor, Add-ins, Catch up or Copilot.
