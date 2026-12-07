# Canvas: design tokens and themes

A canvas tab keeps typed design tokens: named colours, spacing, radii and type, each a CSS custom
property that frames use by writing `var(--name)`. Themes (light, dark, compact, …) give a token
another value; a frame or a subtree picks a theme with an attribute. Token values are not stored in
frames: the render form supplies them, so changing a value restyles every frame without writing any.

Tokens and themes belong to each canvas tab. The vocabulary is Paper's eleven token types, and the
names follow Tailwind v4's `@theme` namespaces so the Tailwind export needs no renaming. Adapted
from doop `shared/designTokens.ts` and `server/tokenRenames.ts`.

Codes this file adds: `aliased` (another token's value names this token), `alias_loop` (an alias
chain does not end at a value).

## The model

### CANVAS-TOKEN-001: A token

A token is `{ id, name, kind, value, themes, description, order, updated }`, as `canvas.tokens()`
lists it (CANVAS-TOKEN-011):

| Field         | Value                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------- |
| `id`          | caller-supplied id (README)                                                                                      |
| `name`        | the custom property, `^--[a-zA-Z0-9_-]+$`, at most 128 characters, unique in the tab (case-sensitive, as CSS is) |
| `kind`        | a token type (CANVAS-TOKEN-002)                                                                                  |
| `value`       | the value under the default theme (CANVAS-TOKEN-003)                                                             |
| `themes`      | `{ [theme id]: value }` for the themes where the value differs from `value`                                      |
| `description` | 0–1024 characters                                                                                                |
| `order`       | its place among tokens of its kind, from 0                                                                       |
| `updated`     | `{ by, at }`                                                                                                     |

- A name given without `--`, or with spaces, is normalized: trimmed, runs of spaces made `-`, `--`
  added. `color primary` and `--color-primary` are the same name. The editor shows names without
  `--`.
- A tab holds at most 500 tokens (`too_large`).
- Tokens are listed by kind in the order of CANVAS-TOKEN-002, then `order`, then name.

**Acceptance:**

- Creating `color primary` reads back `--color-primary`.
- A second token named `--color-primary` is refused with `invalid_value` naming the token that has it.
- A 501st token is refused with `too_large`.

### CANVAS-TOKEN-002: Token types

Eleven kinds in three groups, each with the Tailwind v4 namespace it exports under, the stem new
tokens are named from, and the value a new token starts with in the editor:

| Group   | Kind            | Namespace        | Stem             | New value           |
| ------- | --------------- | ---------------- | ---------------- | ------------------- |
| Surface | `color`         | `--color-`       | `color`          | `#111111`           |
|         | `opacity`       | `--opacity-`     | `opacity`        | `1`                 |
|         | `radius`        | `--radius-`      | `radius`         | `8px`               |
| Layout  | `spacing`       | `--spacing-`     | `spacing`        | `8px`               |
|         | `container`     | `--container-`   | `container`      | `1200px`            |
|         | `breakpoint`    | `--breakpoint-`  | `breakpoint`     | `768px`             |
| Type    | `fontFamily`    | `--font-`        | `font`           | `Inter, sans-serif` |
|         | `fontWeight`    | `--font-weight-` | `weight`         | `400`               |
|         | `fontSize`      | `--text-`        | `size`           | `16px`              |
|         | `lineHeight`    | `--leading-`     | `line-height`    | `1.5`               |
|         | `letterSpacing` | `--tracking-`    | `letter-spacing` | `0em`               |

`canvas.nextTokenName(kind)` is `--<stem>-N` with the smallest N from 1 no token has. A breakpoint
token describes a responsive variant; on a canvas, variants are separate frames.

**Acceptance:**

- With `--radius-1` taken, `nextTokenName('radius')` is `--radius-2`.

### CANVAS-TOKEN-003: Values and aliases

- A value is one CSS value: trimmed, 1–512 characters, with no `;`, `{`, `}`, `<`, `>`, `\` or
  line break, so it cannot end a declaration or a block. A number is taken as its text.
- `var(--other)` as the whole value **aliases** another token of the tab. An alias must resolve,
  under the default theme and under every theme: the chain ends at a value (`alias_loop` for a
  loop, `not_found` for a missing token).
- `var()` anywhere inside a value (`color-mix(in srgb, var(--ink) 50%, white)`) names that token
  too: it counts for use (CANVAS-TOKEN-008) and for `aliased`.
- `canvas.resolveToken(name, theme?)` follows aliases under a theme and returns the final value,
  or `null`.

**Acceptance:**

- A value containing `;` is refused with `invalid_value`.
- Making `--a` alias `--b` and `--b` alias `--a` is refused with `alias_loop`.
- `resolveToken('--surface', 'dark')` follows an alias whose dark value differs.

### CANVAS-TOKEN-004: Themes

`canvas.tokenThemes()` lists `{ id, name }` in display order. A tab has at most 8 themes besides
the **default** theme, which is always there, has no entry, and cannot be renamed or removed; a
token's `value` is its default. A theme name is `^[a-z0-9][a-z0-9-]{0,31}$`, not `default`, unique
in the tab. A token's value under a theme is its `themes` entry, else its default
(`effectiveValue`).

**Acceptance:**

- A ninth theme is refused with `too_large`.
- A theme named `default` is refused with `invalid_value`.

### CANVAS-TOKEN-005: How a frame picks a theme

`data-uo-theme="<theme name>"` on a frame's `<html>` (else `<body>`) switches the frame to that
theme; on any element, it switches that subtree. Without it a frame shows the default theme. An
unknown theme name shows the default values.

- `{ type: 'setTheme', frame, element?, theme }` writes the attribute on the element, or on the
  frame's `<html>` (else `<body>`), with the theme's name; `theme: null` removes it.
- `canvas.frameTheme(frame)` is the theme id the frame's root names, or `null`.

**Acceptance:**

- `setTheme { frame, theme: 'th-dark' }` (a theme named `dark`) puts `data-uo-theme="dark"` on `<html>`; with `null`, it is gone.
- A card with `data-uo-theme="dark"` inside a default frame renders the dark values inside the card only.

## Operations

### CANVAS-TOKEN-006: Token operations

- `{ type: 'createToken', id, name, kind, value, themes?, description?, order? }`. `themes` is
  `{ [theme id]: value }`; `order` defaults to the end of its kind.
- `{ type: 'setToken', token, name?, kind?, value?, themes?, description?, order? }`. `themes`
  merges: a value sets that theme's, `null` removes it (the theme then follows the default). A new
  `name` renames (CANVAS-TOKEN-009).
- `{ type: 'deleteToken', token }`. Refused with `aliased` while another token's value, default or
  themed, names it. A token frames still use can be deleted: `tokenUsage` lists those
  frames, and `var(--name)` there then falls back as CSS does.

A batch of several is atomic, as every batch is.

**Acceptance:**

- Deleting `--ink` while `--text` is `var(--ink)` under the dark theme is refused with `aliased`.
- `setToken { themes: { 'th-dark': null } }` makes the token follow its default in dark.

### CANVAS-TOKEN-007: Theme operations

- `{ type: 'createTheme', id, name, index? }`, at the end by default.
- `{ type: 'renameTheme', theme, name }`: every `data-uo-theme="<old>"` in every frame of the tab
  (and in attribute selectors, quoted or not, `[data-uo-theme=old]`), and in every own active
  component's template and CSS, becomes the new name, in the same batch. Components changed get a
  new revision (CANVAS-COMP-012), and their instances' marks move with it, so instances do not take
  the rename as overrides. It reaches locked frames and elements, as a token rename does
  (CANVAS-TOKEN-009).
- `{ type: 'moveTheme', theme, index }`.
- `{ type: 'deleteTheme', theme }`: every token's value under it goes with it. Frames naming it then
  show default values.

**Acceptance:**

- Renaming `dark` to `night` rewrites `data-uo-theme="dark"` in every frame and in a component's
  CSS, and every instance of that component keeps no overrides.
- Deleting a theme removes its values from every token, and its reverse puts them back.

## The render form and propagation

### CANVAS-TOKEN-008: The token block

The render form of a frame (CANVAS-EL-009) starts its head, after the runtime slot, with one
`<style data-uo-tokens>` holding the values of the tokens the frame uses:

1. **Used tokens**: names in `var(--name)` or `var(--name,` anywhere in the frame's source and in
   the stylesheets of the components it uses (CANVAS-COMP-014), then, transitively, every token
   their values name, under every theme.
2. `:root{--a:v;--b:v;…}` with their default values, in the order of CANVAS-TOKEN-001.
3. Then, for each theme in display order,
   `:root[data-uo-theme="<name>"],[data-uo-theme="<name>"]{…}` with **every** used token's value
   under that theme, so a themed subtree starts from the theme and an alias (substituted where it
   is declared) resolves there.

A frame that uses no token gets no block. The block is never stored in a frame's source; a write
that includes one has it removed with the issue `supplied_block` (CANVAS-EL-011). The same block, for a frame's
used tokens, also serves the component preview (CANVAS-COMP-027).

**Acceptance:**

- A frame naming `--color-primary`, which aliases `--blue-500`, gets both in its block.
- A frame naming no token has no `data-uo-tokens` element in its render form.
- With themes `dark` and `compact`, the block holds a `:root` rule and two theme rules in that order.

### CANVAS-TOKEN-009: Renaming a token

A rename rewrites, in the same batch: `var(--old` (followed by spaces, `,` or `)`) in every
frame's source, in every token value that names it, and in every own active component's template
and CSS (as a new revision, its instances' marks moving with it as in CANVAS-TOKEN-007). Library
and deleted components are not changed. The reverse batch undoes all of it. Renames reach locked
frames and elements: a token name is not an edit of the design.

**Acceptance:**

- Renaming `--brand` to `--color-brand` rewrites `background: var(--brand)` in a frame and
  `var(--brand)` in an alias, and one undo restores both.

### CANVAS-TOKEN-010: Changing a value

Changing a value, a theme value or the theme list writes no frame source: only render forms
change. `apply` returns `token.changed` or `theme.changed`; the frames whose render form changed are
those `tokenUsage` lists for the affected tokens, so the editor posts them again and
caches keyed by render form are retired.

**Acceptance:**

- Changing `--color-primary` leaves every frame's source byte for byte and returns no `frame.html` record.

## Reads and exports

### CANVAS-TOKEN-011: Reads

- `canvas.tokens({ kinds?, namePattern? })`: `namePattern` is a case-insensitive glob where `*`
  is any run of characters (`--color-*`, `*brand*`).
- `canvas.tokenThemes()`, `canvas.resolveToken(name, theme?)`, `canvas.frameTheme(frame)`,
  `canvas.nextTokenName(kind)`.
- `canvas.tokenUsage(name)`: `[{ frame, page }]` and the components whose template or CSS name it.
- `canvas.tokensBrief()`: one paragraph for an agent: each token as `name (kind: value)`, how to
  use one (`var(--name)`, never the literal, and never define the block), the themes and how to
  switch one, and that a value the design needs belongs in a new token; with no tokens, that the
  palette, fonts, type scale, radii and spacing should become tokens before the first frame.

**Acceptance:**

- `tokens({ namePattern: '*-500' })` returns the tokens ending in `-500`.

### CANVAS-TOKEN-012: Exports

- `canvas.tokensCss()`: the block of CANVAS-TOKEN-008 for **all** tokens.
- `canvas.tokensTailwind()`: `@theme { … }` with each token under its kind's namespace
  (`--primary` as a colour exports as `--color-primary`; a name already in its namespace is kept;
  a token whose exported name would collide with another's keeps its own name), every `var()`
  naming a token rewritten to the exported name, then one `[data-uo-theme="<name>"] { … }` block
  per theme with every token's themed value.
- `canvas.tokensMarkdown()`: a `### <Kind label>` section per kind with tokens, each a table
  `| Token | Value | <one column per theme> | Use |`, a theme cell empty where the token follows
  its default, `Use` its description. Kind labels: Colour, Opacity, Radius, Spacing, Container,
  Breakpoint, Font family, Font weight, Font size, Line height, Letter spacing.

The editor offers them in the Tokens tab's menu: Copy as CSS, Copy as Tailwind, Copy as Markdown,
and Export… to a `.css` or `.md` file.

**Acceptance:**

- A colour token `--primary` beside a token `--color-primary` exports as `--primary` in Tailwind.
- The Markdown export of two colours and one theme has one Colour table with a column for that theme.

## The editor

### CANVAS-TOKEN-013: The Tokens tab

The left pane's Tokens tab (CANVAS-STAGE-001), laid out as the Pages list:

- **Themes**: a heading with **+** (adds `theme-N` at once, named in place), and a row per theme,
  `default` first; the picked row is ticked. Picking a theme switches the selected frames (else
  every frame on the page) to it with `setTheme` (one undo step), and the token rows show that
  theme's values, a value inherited from the default greyed. Right-click a theme row: Rename (in
  place; also by double-click) and Delete. `default` has neither.
- **Tokens**: a heading with **+**, a menu of the eleven kinds in their three groups; a folding row
  per kind with tokens, with the kind's glyph, and its tokens under it, each with a swatch or a
  sample and its value. Right-click a token: Edit, Duplicate, Delete.
- **Token dialog** (new or edit): name (prefilled with `nextTokenName`), the kind fixed, a value
  control per kind (a swatch with hex for colours; a font list for families; a weight list 100–900;
  a number with a unit, `px`, `rem`, `em` or `%`, that scrubs when dragged; a plain ratio for line
  height; 0–1 for opacity; a value the control cannot read, such as an alias or `calc()`, as text),
  a segmented switch of `default` and each theme (a dot marks a theme with its own value; a reset
  beside the field makes it follow the default again), an alias picker of the same kind, a
  description, and Enter to save.

**Acceptance:**

- Picking the `dark` row with two frames selected sets `data-uo-theme="dark"` on both in one undo step.
- Adding a radius token opens the dialog named `radius-1` with `8px`.

### CANVAS-TOKEN-014: Binding a field to a token

In the design panel (CANVAS-EDIT), fill, stroke and text colour, corner radius, spacing, opacity,
font size, line height and letter spacing carry a token button over their unit, and font family and
weight one beside them. It opens a list of the tab's tokens of that kind, values resolved under the
frame's theme; picking one writes `var(--name)` into the property. **+** in the list opens a card
with the field's current value and a name (`nextTokenName`): Enter creates the token and binds the
field, in one undo step. A bound field shows the token's name as a chip with its resolved swatch, and
an Unlink button writes the resolved value back as a literal. A bound shorthand (`border-radius`,
`border-color`) shows as bound.

**Acceptance:**

- Creating a token from a fill writes `var(--color-1)` into the element's style and creates the
  token, undone by one undo.
- Unlink on a bound colour writes the resolved hex.

### CANVAS-TOKEN-015: In the file and undo

Tokens and themes are kept in the canvas file's `tokens` and `themes` sections
(CANVAS-MODEL-002) and read back unchanged: each token as `canvas.tokens()` lists it
(CANVAS-TOKEN-001), each theme as `{ id, name }`, in display order. Each operation is one undo
step; the editor joins dragging a value scrubber into one step.

Kinds emitted (CANVAS-AGENT-002): `token.created`, `token.changed`, `token.renamed`,
`token.deleted`, `theme.changed` (every theme operation, `id` the theme), and `frame.html`
with `cause: 'token'` or `'theme'` for each frame a rename rewrites. A write whose HTML has a
`var(--x)` naming no token of the tab returns the issue `unknown_token` (its message names `--x`),
at most 10 per batch. A custom property the frame's own CSS declares (`--x:` in a `<style>` or a
`style` attribute, such as the page's `:root`) is defined, so its `var(--x)` returns no issue.

**Acceptance:**

- A tab with tokens, aliases and two themes round-trips through `toJson()` and `fromJson()`.
