# Excel for the web: the reference for the workbook editor

The editor looks and works like Excel for the web (excel.cloud.microsoft) with its default
**simplified (single-line) ribbon**, at a 1512 × 806 window. The screenshots here are from it:
the `-full` one is 1:1 with CSS pixels; `-zoom2x` ones are 2× (halve their pixels).

We keep: the top bar's left part and its search box (not the right side: Buy Microsoft 365,
settings, account, Comments, Catch up, Editing, Share), the tabs **File, Home, Insert, Page
Layout, Formulas, Data, Review** (not Share, View, Help, Draw), each tab's ribbon, the formula
bar, the grid, the sheet bar and the status bar. Same sizes, same look, same theme.

## Measured (CSS pixels, window 1512 wide)

| Part           | Where                   | Notes                                                                                                                                                                                                                                                                   |
| -------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top bar        | y 0–48                  | App launcher (waffle) at x≈23; app logo x≈70; file name "Book" x≈107 (15px); saved-to-cloud icon after it. Search box centred: x 531–981 (450 × 32), y 8–40, light grey fill, rounded ~4px, magnifier icon, placeholder "Search for tools, help, and more (Option + Q)" |
| Tab row        | y 48–80                 | Tabs as text (14px), ~12px apart; the selected one semibold with a 3px green underline the width of its text                                                                                                                                                            |
| Ribbon         | card x 8–1504, y 84–124 | White card, rounded ~8px, soft shadow, on the light grey page; controls 32px tall in one row, groups split by thin vertical dividers; ⋯ overflow menus; a ⌄ at its right end (ribbon options)                                                                           |
| Formula bar    | y 128–152               | Name box 8–131 (124 × 24) with ⌄; then a group with ✕ ✓ (disabled until editing) and fx ⌄; then the formula input to 1504 with a ⌄ expander at its right                                                                                                                |
| Column headers | y 166–186               | 20px tall; row headers 42px wide; columns 64px; centred letters, grey                                                                                                                                                                                                   |
| Rows           | 20px each               | Cells Calibri 11pt (the "Calibri (Body)" default)                                                                                                                                                                                                                       |
| Selection      |                         | Green 2px border, small square handle at its bottom-right; selected headers light-green with green text and a green line on their inner edge                                                                                                                            |
| Sheet bar      | y 752–780               | `‹ ›` (disabled when nothing to scroll), ☰ all sheets, tabs (active: bold, green underline), `+` add sheet                                                                                                                                                             |
| Status bar     | y 786–806               | Left "Workbook Statistics"; right: ⌄, keyboard, help, feedback icons (leave out what we can't do), `−` `100% ⌄` `+`, full screen                                                                                                                                        |

Sample colours from the screenshots (load them in a canvas and read pixels) rather than
guessing: Excel green (selection, tab underline, active sheet), the page grey, header grey,
gridline grey, hover greys.

## Each tab's ribbon, left to right (from the screenshots)

- **Home** (`01`, `02`, `03`, `20`, `21`): Undo ⌄ (redo in its menu) · Paste ⌄ (cut, copy, paste
  special) · Format Painter | Font family box ("Calibri (Body)") · Font size box (11) | Bold · Borders ⌄ ·
  Fill Color ⌄ · Font Color ⌄ · More Font Options ⋯ (Grow Font, Shrink Font, Italic Ctrl+I,
  Underline Ctrl+U, Strikethrough, Double Underline, More Font Styles) | Alignment ⌄ (horizontal,
  vertical, orientation, indent) · Wrap Text · Merge & Center ⌄ | Number Format box ("General") ·
  Accounting Number Format ⌄ ($€) · Decrease Decimal · Increase Decimal | Conditional Formatting ⌄ ·
  Cell Styles ⌄ · Format As Table ⌄ | Insert ⌄ · Format ⌄ | AutoSum Σ ⌄ · Sort & Filter ⌄ · Find &
  Select ⌄ | Add-ins (leave out) | ⋯ (Cells: Delete ▸; Editing: Clear ▸)
- **Insert** (`10`, `11`): PivotTable ⌄ · Table · Forms ⌄ (external: leave out) · Pictures ⌄ ·
  Shapes ⌄ · Checkbox | a gallery of chart buttons (column, line, scatter, pie, bar, column, combo…)
  with ⌄ for more | Slicer · Link · New Comment · Text Box
- **Page Layout** (`12`): Page Setup · Print Area ⌄ · Breaks ⌄ | Sheet Right-to-Left
- **Formulas** (`13`, `14`): Insert Function · AutoSum ⌄ · Financial ⌄ · Logical ⌄ · Text ⌄ · Date &
  Time ⌄ · Lookup & Reference ⌄ · Math & Trig ⌄ · More Functions ⌄ | Name Manager | Show Formulas |
  Calculation Options [Automatic ⌄] · Calculate Workbook · Calculate Sheet
- **Data** (`15`, `16`, `22`): Refresh All ⌄ · Queries & Connections | Sort Ascending · Sort Descending ·
  Custom Sort | Filter ⌄ | Data Validation · Split Text to Columns · Flash Fill · Remove Duplicates |
  ⋯ (Data: Workbook Links; Convert to Data Type ▸; Outline: Group ▸, Ungroup ▸)
- **Review** (`70`–`74`): Comment ⌄ (New Comment, Show Comments, Previous Comment, Next Comment,
  Delete Comment; the last three disabled when there is nothing to go to or delete) | Changes and
  History ⌄ (Show Changes, Version History) | Spelling and Statistics ⌄ (Spelling, Workbook
  Statistics) | Accessibility | Protection ⌄ | Notes ⌄ (New Note, Delete Note, Previous Note, Next
  Note, Show/Hide Note, Show All Notes, Convert Note to Comment, Convert All Notes). Each is a split
  of an icon, its label and a ⌄; Accessibility is a plain button. We leave out Spelling,
  Accessibility and Protection for now.
- **File** (`23`): a menu, not a page: a "saved" line at its top, New ▸, Open ▸, Share ▸, Create a
  Copy ▸, Export ▸, Print | Rename, Move File, Version History, Info ▸, Options ▸ (keep what we can
  do offline; the rest disabled or left out)

When the window is narrower, controls drop into the ⋯ overflow from the right, as Excel's do.

## Dropdowns, galleries, dialogs and panes (screenshots 30–66, at 0.8 scale of 1512 × 806)

Menus open under their button, left-aligned to it; a bold heading names the menu ("Merge &
Unmerge Cells", "Conditional Formatting", "Sort & Filter", "Find & Select", "Cell Size"…);
items are ~32px tall with a 20px colour icon on the left, the shortcut right-aligned in grey
(⌘ on a Mac, Ctrl elsewhere), `›` for a submenu; disabled items are grey with a grey icon;
thin separators between sections; white surface, 1px light border, soft shadow, ~4px radius.

- **Paste ⌄** (30): Cut ⌘X, Copy ⌘C, Paste ⌘V; heading "Paste Special": Values only ⇧⌘V,
  Formulas only, Formatting only, Link to source, Keep Source Column Widths, Transpose Rows
  and Columns.
- **Borders ⌄** (31): a 5-column grid of border buttons (Bottom, Top, Left, Right, No Border,
  All, Outside, Thick Box, Bottom Double, Thick Bottom, Top and Bottom, Top and Thick Bottom,
  Top and Double Bottom, inside horizontal/vertical…), then Draw Border, Draw Border Grid,
  Erase Border, Border Color ›, Border Style ›, More Border Styles.
- **Fill Color ⌄ / Font Color ⌄** (32): "Theme Colors" (10 columns: a row of base colours, then
  5 tint/shade rows), "Standard Colors" (10), No Fill (Automatic for font), Highlight when…,
  More Colors…, Eyedropper. Round swatches.
- **Alignment ⌄** (33): "Text Alignment" left/centre/right and top/middle/bottom icon buttons
  (the current one outlined), "Indent": Increase Indent, Decrease Indent; "Orientation":
  Diagonal Up (45 deg), Diagonal Down (-45 deg), Vertical by Letter, Rotate Up (90 deg), Rotate
  Down (-90 deg); More Alignment Styles.
- **Font list** (34): "Most Recently Used" (collapsible) with theme fonts tagged "Headings" /
  "Body", then "Office Fonts" (collapsible); each font drawn in itself.
- **Merge & Center ⌄** (35): Merge & Center, Merge Across, Merge Cells, Unmerge Cells.
- **Number format box** (36): General, Number, Currency, Accounting, Short Date, Long Date,
  Time, Comma, Percentage, Fraction, Scientific, Text — each with its icon — then More Number
  Formats…
- **Accounting ⌄** (37): $ English (United States), £ English (United Kingdom), € Euro (€ 123),
  ¥ Chinese (Simplified, Mainland China), CHF French (Switzerland); More Accounting Formats…
- **Conditional Formatting ⌄** (38): Highlight Cell Rules ›, Top/Bottom Rules ›, Data Bars ›,
  Color Scales ›, Icon Sets ›; New Rule, Clear Rules ›, Manage Rules.
- **Cell Styles ⌄** (39): a gallery, sections "Good, Bad and Neutral" (Normal, Bad, Good,
  Neutral), "Data and Model" (Calculation, Check Cell, Explanatory…, Followed Hyperlink,
  Hyperlink, Input, Linked Cell, Note, Output, Warning Text), "Titles and Headings" (Heading
  1–4, Title, Total), "Themed Cell Styles" (20%/40%/60% - Accent1–6, Accent1–6), "Number
  Format" (Comma, Comma [0], Currency, Currency [0], Percent) — each tile drawn in its style.
- **Format As Table ⌄**: a gallery of Light / Medium / Dark table styles (needs a range).
- **Insert ⌄** (40): Insert Copied Cells…, Insert Rows Above ⇧⌘+, Insert Columns to the Left,
  Insert Table Rows Above, Insert Table Columns to the Left, Insert Cells & Shift Right, Insert
  Cells & Shift Down, Insert Sheet. (Delete ⌄ mirrors it.)
- **Format ⌄** (41): "Cell Size": Row Height…, Auto Fit Row Height, Column Width…, Auto Fit
  Column Width; "Visibility": Hide & Unhide ›; "Organize Sheets": Rename Sheet…, Reorder
  Sheet…, Copy Sheet, Paste Sheet; Format Cells.
- **AutoSum ⌄** (42): Sum ⌥=, Average, Count Numbers, Max, Min, Add, Minus, Multiply, Divide;
  More Functions…
- **Sort & Filter ⌄** (43): Sort Ascending, Sort Descending, Custom Sort; Filter, Clear, Reapply.
- **Find & Select ⌄** (44): Find ⌘F, Replace, Go to ⌘G.
- **Insert tab**: PivotTable ⌄ → From Table/Range (60); Shapes ⌄ → a gallery: Shapes, Lines,
  Rectangles, Basic Shapes, Block Arrows, Equation Shapes, Flowchart, Stars and Banners,
  Callouts (61); the chart gallery's ⌄ → Column, Line, Scatter, Pie, Bar, Statistical, Combo
  sections of chart-type tiles (62).
- **Formulas tab**: each category ⌄ lists its functions A–Z by name only (63);
  Calculation Options box: Automatic, Automatic Except for Data Tables, Manual (64).
- **Data tab**: Filter ⌄ → Filter, Clear, Reapply (65).
- **Page Layout**: Print Area ⌄ → Set Print Area, Clear Print Area, Add to Print Area (66).

**Dialogs** (51, 53, 54) are centred modal cards over a dimmed page (~40% black): ~20px
padding, the title in Excel green, semibold, ~20px, an ✕ at the top right, the primary button
filled Excel green with white text, secondary buttons white with a grey border; Escape and ✕
cancel. Insert Function: search box, "Select category" dropdown, list, the selected function's
syntax and description, Next / Insert with preview. Custom Sort: a small toolbar (Add, Delete,
Copy, ↑ ↓, Options ⌄, My data has headers), rows "Sort by / Then by" with Column, Sort On, Order
dropdowns, OK / Cancel. Data Validation: tabs Settings / Input Message / Error Alert (green
underline on the active one), Allow and Data dropdowns, Ignore blank, Clear All / Apply / Cancel.

**Task panes** (50, 52) open on the right, ~320px wide, full height between the formula bar and
the sheet bar, the grid narrowing beside them: a title (semibold ~18px), ⋯ and ✕ at the top
right. Format Cells is a pane of cards (Number, Alignment, Font, Border — each a row with an
icon, a title, a one-line description and ›) opening a page each; Name Manager shows an empty
state and a green "Define Name…" button.

**Page Setup / Print** (55) is a full view: "← Back to workbook" at the top left, the page
preview filling the left, a settings column on the right in collapsible cards ("Page setup":
Print, Ignore print area, Paper size, Orientation, Page margins, Scaling; "Format options":
Gridlines, Row and column headings, Black and white, Center on page).

**Show Changes** (`75`–`77`) is a task pane titled "Changes", with ⋯ and ✕. Under the title, a
filter button (funnel ⌄) and what it filters to ("This workbook", a sheet, a range). Then a card
per change, newest first, on the pane's light grey: the author's round initials badge and name
(bold), the time on the right ("Sat at 5:58 PM"; today's as a time), and a line with an icon for
the kind of change and the change in words, sheet and address bold ("Edited Sheet1 B2", "Moved
Sheet1 D23 → Sheet1 C12", "Merged Sheet1 B2:K10", "Unmerged …"), the address in a light grey chip.
An edited cell's card shows the new value by a filled ◉ and the old value under it by a •
(empty when it was empty). At the end: "We didn't find any more changes." and a green link "Why
are some changes not shown?". The filter menu (`77`): "Filter changes" with "Clear all", then
Edited with Copilot (for us: by agents), Activity Type ▸, Range ▸, Sheet ▸, Editor ▸, Date ▸.

**Comments** (`78`) is a task pane: title and ✕, a "New" button with a comment icon, and the
threads, or "There are no comments in this file."

**Version History** (`79`) replaces the workbook with a full view: "← Back to document" at the top
left, "Select a version from the Version History pane." in the middle until one is chosen, and on
the right a "Version History" column: a "Show edits" switch, then the versions, newest first, each
with a › to expand, its date and time ("November 29, 2:00 AM"), "Current Version" under the
newest, and its editors, each by a small coloured square and their name.

## Motion (Fluent, which Excel for the web uses; screenshots can't show it)

- Menus, dropdowns and galleries: fade in over 167ms and slide 10px from their button's side
  over 367ms, `cubic-bezier(0.1, 0.9, 0.2, 1)`; they close at once.
- Submenus: the same, sliding from the side they open on, after a ~250ms hover delay.
- Tooltips: appear after ~500ms of hover, fading in over 167ms; name in the first line, the
  shortcut after it.
- Dialogs: the overlay fades in over 267ms; the card fades in and scales from 0.96 over 267ms,
  decelerating.
- Task panes: slide in from the right 40px with a fade, 367ms decelerating.
- The tab underline slides to the newly chosen tab over ~200ms; the ribbon's content changes
  at once.
- Hover and pressed backgrounds change at once (no transition); focus shows Fluent's 2px
  inset outline only for keyboard focus.
- Everything respects `prefers-reduced-motion` (then fades only, or nothing).
