# Slides: themes and colours

A theme is DrawingML's `a:theme`: twelve colours, a pair of fonts, and matrices of fills, lines,
effects and backgrounds that shapes refer to. Every master uses one theme. Colours anywhere in
the deck can name a theme colour, so changing the theme recolours the deck, as in PowerPoint.

### SLIDES-THEME-001: A theme

A theme has an `id`, a `name`, its colour scheme (SLIDES-THEME-002), its font scheme
(SLIDES-THEME-004), its format scheme (SLIDES-THEME-005, -006), its object defaults, and any
extra colour lists a .pptx gives (kept). `deck.themes()` lists them.

- Themes come from the file, or the Usual theme for a new deck (SLIDES-THEME-007). Choosing,
  editing and adding themes in the app is Not planned for now, so there are no operations that
  change a theme; colours, fonts and styles that refer to it still follow it.

**Acceptance:**

- A shape filled with `{ scheme: 'accent1' }` resolves to the theme's `accent1`, and one filled
  with `#4472c4` to that colour.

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

### SLIDES-THEME-007: The Usual theme

A new deck uses the engine's own theme, Usual: white, Calibri Light headings and Calibri body
(drawn in Carlito where they are missing), 60 pt on Title Slide and 44 pt for other titles, and
a 28/24/20/20/20 pt body by level. It is designed for Usual Office, not copied from Microsoft.
Its eleven layouts follow PowerPoint's default placements for 16:9 and 4:3, so a deck made here
and one made in PowerPoint line up.

A gallery of built-in themes and their variants is Not planned for now.

**Acceptance:**

- `Deck.create()` uses Usual. Its Title Slide's centre title is 60 pt and centred, and Title
  and Content's title is 44 pt.
