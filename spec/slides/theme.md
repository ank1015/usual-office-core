# Slides: themes and colours

A theme is DrawingML's `a:theme`: twelve colours, a pair of fonts, and matrices of fills, lines,
effects and backgrounds that shapes refer to. Every master uses one theme. Colours anywhere in
the deck can name a theme colour, so changing the theme recolours the deck, as in PowerPoint.

### SLIDES-THEME-001: A theme

A theme has an `id`, a `name`, its colour scheme (SLIDES-THEME-002), its font scheme
(SLIDES-THEME-004), its format scheme (SLIDES-THEME-005, -006), its object defaults, and any
extra colour lists a .pptx gives (kept). `deck.themes()` lists them.

- `addTheme { id, theme }` adds a theme: a built-in one by id (SLIDES-THEME-007) or a full
  definition.
- `updateTheme { theme, set: { name?, colors?, fonts?, format? } }` changes it. Every colour,
  font and style that refers to it changes with it.
- `applyTheme { masters, theme, variant? }` puts a theme on masters (every master when
  `masters` is empty): one of the deck's by id, or a built-in one (SLIDES-THEME-007) with one of
  its variants (default the first). A built-in theme's name, colours and fonts go into the
  masters' themes, and a dark variant maps the background to the dark colours (`bg1` to `dk1`,
  `tx1` to `lt1`, and so on); the masters' layouts and placeholders stay. Objects on slides keep
  their own formatting.
- `deleteTheme { theme }` is refused with `in_use` while a master or the notes master uses it.

**Acceptance:**

- Changing a theme's `accent1` changes the resolved fill of every shape filled with
  `{ scheme: 'accent1' }`, and not one filled with `#4472c4`.
- `applyTheme` of a built-in theme on `m1` changes the title font of slides whose titles have no
  own font.

### SLIDES-THEME-002: Colours

A colour is:

- `'#rrggbb'`, a shorthand for `{ rgb: '#rrggbb' }`;
- `{ rgb, mods? }`, a fixed colour;
- `{ scheme, mods? }`: `dk1`, `lt1`, `dk2`, `lt2`, `accent1` to `accent6`, `hlink`, `folHlink`,
  or the mapped names `tx1`, `bg1`, `tx2`, `bg2`, and `phClr` (the colour a style reference
  supplies);
- `{ system, mods? }`, a system colour (`windowText`, `window`, …), with its last known value;
- `{ preset, mods? }`, one of DrawingML's named colours (`red`, `cornflowerBlue`, …);
- `{ hsl: [h, s, l], mods? }` and `{ scrgb: [r, g, b], mods? }`, kept as written.

`mods` is a list applied in order, with DrawingML's names and fractions: `tint`, `shade`,
`comp`, `inv`, `gray`, `alpha`, `alphaOff`, `alphaMod`, `hue`, `hueOff`, `hueMod`, `sat`,
`satOff`, `satMod`, `lum`, `lumOff`, `lumMod`, `red`, `redOff`, `redMod`, `green`, `greenOff`,
`greenMod`, `blue`, `blueOff`, `blueMod`, `gamma`, `invGamma`. They are worked out as DrawingML
defines them, including the linear-light maths of `tint` and `shade`.

`deck.resolveColor(color, { on })` gives `#rrggbbaa` for a colour in the context of a slide,
layout or master.

**Acceptance:**

- `{ scheme: 'accent1', mods: [{ lumMod: 0.75 }] }` in the Usual theme resolves to the value of
  PowerPoint's "Accent 1, Darker 25%" for that colour (a table in the test, checked against
  PowerPoint).
- `{ scheme: 'tx1' }` on a slide whose master maps `tx1` to `lt1` resolves to `lt1`.

### SLIDES-THEME-003: The colour map

A master maps `bg1`, `tx1`, `bg2`, `tx2`, `accent1` to `accent6`, `hlink` and `folHlink` to the
theme's colours (`p:clrMap`). The default maps `bg1` to `lt1`, `tx1` to `dk1`, `bg2` to `lt2` and
`tx2` to `dk2`. A layout or slide may override the map. That is how one theme gives light and
dark slides, as PowerPoint's variants do.

**Acceptance:**

- A slide that overrides its map with `bg1: 'dk1', tx1: 'lt1'` shows light text on a dark
  background where text and background follow `tx1` and `bg1`.

### SLIDES-THEME-004: Theme fonts

The font scheme has a `major` (headings) and a `minor` (body) font, each with Latin, East Asian
and complex-script families, and per-script families for named scripts (`Jpan`, `Hans`, `Arab`,
…). A run whose font is `+mj-lt` or `+mn-lt` (and the `ea` and `cs` forms) takes the theme's.
The editor's font box shows them as "Calibri Light (Headings)" and "Calibri (Body)".

**Acceptance:**

- Changing the theme's minor Latin font changes the resolved font of every body text run without
  its own font.

### SLIDES-THEME-005: Fills, lines, effects and backgrounds

The format scheme holds DrawingML's style matrix: three fill styles, three line styles, three
effect styles, and three background fill styles. A style reference (SLIDES-SHAPE-010) picks one
by index (1 to 3, or 1001 to 1003 for backgrounds) with a colour that replaces `phClr` in it.
A background can be one of the background styles (`setBackground { fill: { style: 1002, color } }`,
PowerPoint's Background Styles).

**Acceptance:**

- A shape whose `style.line` is index 2 with `accent1` draws the theme's second line style in
  accent 1.

### SLIDES-THEME-006: Defaults and galleries

- A theme's **object defaults** give a new shape, line and text box their style and text
  properties. `addShape` without fill, line or style uses them.
- The **Shape Styles gallery** has PowerPoint's 42 theme styles: dark 1 and the six accents,
  each in six rows (colored outline, colored fill, light 1 outline with colored fill, subtle,
  moderate and intense effect), as style references. After them come the preset styles
  PowerPoint lists below the theme styles, as fixed formatting (not yet). `deck.shapeStyles()`
  gives them in gallery order, each `{ name, style }` (`Colored Fill - Accent 1`, …).
- **WordArt styles** are 20 sets of text fill, outline and effects built from the theme's
  colours. `deck.wordArtStyles(theme)` gives them.
- **Table styles** are SLIDES-TABLE-004's.

**Acceptance:**

- A new rectangle in the Usual theme has `style` with fill index 1 in `accent1`, line index 2 in
  `accent1` with a 50% shade, and no own fill.

### SLIDES-THEME-007: Built-in themes

The engine ships its own themes. Each has its colours, fonts, format scheme, master, eleven
layouts with their placeholders and text styles, and up to four variants (other colour maps,
colour schemes or backgrounds). They are designed for Usual Office, not copied from Microsoft.
Their fonts are ones the app ships or open fonts it can load, with PowerPoint's fonts as the
families written, where a metric-compatible substitute exists (SLIDES-MODEL-016).

| Id       | Name   | Notes                                                                                                                                                                                     |
| -------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `usual`  | Usual  | The default: white, Calibri Light headings and Calibri body (drawn in Carlito where they are missing), 60 pt on Title Slide and 44 pt for other titles, a 28/24/20/20/20 pt body by level |
| `ledger` | Ledger | Cambria headings and Calibri body, warm ink colours; variants Ink (dark), Sage, Rose                                                                                                      |
| `grid`   | Grid   | Arial throughout, strong primaries; variants Night (dark), Mono, Pastel                                                                                                                   |
| `press`  | Press  | Georgia throughout, editorial red and blue; variants Evening (dark), Sepia, Harbour                                                                                                       |
| `studio` | Studio | Segoe UI Light headings and Segoe UI body (Selawik where missing); variants Dark, Warm, Calm                                                                                              |
| `night`  | Night  | Calibri Light and Calibri on dark backgrounds; variants Plum, Forest, Steel, all dark                                                                                                     |

The Usual theme's own variants are Slate (dark), Coast and Ember. A variant is a colour scheme
and whether it is dark; a dark variant's dark 1 is its own dark colour, so its slides are not
black.

`Deck.themesAvailable()` lists them with a small preview colour set. The Usual theme's eleven
layouts follow PowerPoint's default placements for 16:9 and 4:3, so a deck made here and one
made in PowerPoint line up.

**Acceptance:**

- `Deck.create()` uses `usual`. Its Title Slide's centre title is 60 pt and centred, and Title
  and Content's title is 44 pt.
- `Deck.themesAvailable()` gives each built-in theme with its variants.
- `applyTheme { masters: [], theme: 'grid', variant: 1 }` names the theme Grid, makes its body
  font Arial and maps `bg1` to `dk1`; its reverse gives the Usual theme back.
