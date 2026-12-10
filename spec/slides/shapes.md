# Slides: objects

The objects on a slide, layout or master: shapes, text boxes, pictures, video and audio, tables,
charts, groups, connectors, and the objects the engine keeps without editing them. This file
covers what every object has and the objects other than tables and charts (SLIDES-TABLE,
SLIDES-CHART). The text inside objects is SLIDES-TEXT's. Properties follow DrawingML, the
drawing language of .pptx, with the units of the README.

### SLIDES-SHAPE-001: Adding objects

`addShape { id, on, kind, at?, …fields }` adds an object to the slide, layout or master `on`,
at stacking index `at` (default in front of everything). `kind` is one of:

| Kind        | What it is                                                                               |
| ----------- | ---------------------------------------------------------------------------------------- |
| `shape`     | Geometry (SLIDES-SHAPE-005) with fill, line, effects and optional text                   |
| `textBox`   | A rectangle shape made for text: no fill and no line by default, resized to fit its text |
| `picture`   | A picture asset, cropped and adjusted (SLIDES-SHAPE-011)                                 |
| `media`     | A video or audio clip with its poster (SLIDES-SHAPE-012)                                 |
| `table`     | SLIDES-TABLE                                                                             |
| `chart`     | SLIDES-CHART                                                                             |
| `group`     | Objects moved and sized as one (SLIDES-SHAPE-013)                                        |
| `connector` | A line that can be glued to other shapes (SLIDES-SHAPE-014)                              |
| `scene`     | A live object drawn by a plugin (SLIDES-PLUGIN-004)                                      |

`addShape { kind: 'placeholder', placeholder: 'content' | 'text' }` on a layout adds a content
or text placeholder with the master's five levels of prompt text (Slide Master › Insert
Placeholder, SLIDES-EDIT-013); on a master or a slide it is refused.

`smartArt`, `ink`, `ole`, `model3d`, `equation`, `zoom` and `kept` objects come only from files
(SLIDES-SHAPE-015).

`fillPlaceholder { shape, kind, …fields }` puts a picture, table, chart, video or SmartArt into
an empty content, picture, table, chart or media placeholder. The new object keeps the
placeholder's id, place and size, and is still that placeholder.

**Acceptance:**

- `addShape { id: 'r1', on: 's1', kind: 'shape', geometry: 'rect', x: 100, y: 100, width: 200,
height: 100 }` gives a rectangle in front of the slide's objects, filled and outlined with the
  theme's default shape style (SLIDES-THEME-006).
- `addShape` with `on` naming an unknown slide is refused with `not_found`, and an `id` used by
  a slide with `duplicate_id`.

### SLIDES-SHAPE-002: What every object has

| Field                       | Meaning                                                                                                                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `name`                | The id, and the name shown in the Selection pane. A new object without a name gets PowerPoint's: "Rectangle 3", "TextBox 4", "Picture 5", and so on, numbered by its DrawingML id in the slide |
| `x`, `y`, `width`, `height` | The box, before rotation. Lines and connectors may have a zero width or height                                                                                                                 |
| `rotation`                  | Degrees clockwise, from 0 up to 360                                                                                                                                                            |
| `flipH`, `flipV`            | Mirrored                                                                                                                                                                                       |
| `hidden`                    | Not drawn in any view; still listed in the Selection pane                                                                                                                                      |
| `lockAspect`                | Resizing keeps the aspect ratio                                                                                                                                                                |
| `locks`                     | SLIDES-SHAPE-004                                                                                                                                                                               |
| `altText`                   | `{ title?, description?, decorative? }`                                                                                                                                                        |
| `decorative`                | Marked decorative for screen readers (PowerPoint's "Mark as decorative")                                                                                                                       |
| `click`, `hover`            | An action (SLIDES-SHAPE-018)                                                                                                                                                                   |
| `placeholder`               | SLIDES-MODEL-007, or absent                                                                                                                                                                    |

`x`, `y`, `width` and `height` are from −51,206,400 EMU to 51,206,400 EMU (±5,376 px) and the
sizes are not negative.

**Acceptance:**

- A rectangle with `rotation: 450` is refused with `invalid_value`.
- `deck.shape('r1')` gives every field that is not its default.

### SLIDES-SHAPE-003: Changing and deleting objects

- `updateShape { shape, set }` sets the fields in `set`. A field set to `null` goes back to
  inheriting (on a placeholder) or to its default.
- `updateShapes { shapes, set }` sets the same fields on several objects.
- `deleteShapes { shapes }` deletes objects. Their animations go with them. Connectors glued to
  them stay, unglued, where they are.
- `duplicateShapes { shapes, ids, offset?, on? }` copies objects. `ids` maps each copied id,
  including a group's children, to a new one. `offset` (default `{ x: 0, y: 0 }`) moves the
  copies. `on` copies to another slide, layout or master; there a placeholder copy becomes a
  plain object with its resolved formatting, unless the target has the same placeholder.

**Acceptance:**

- `updateShape { shape: 's1-1', set: { x: 10 } }` then `updateShape { …, set: { x: null } }`
  gives the title back its layout's position.
- `duplicateShapes` of a group without an id for one child is refused with `invalid_value`.

### SLIDES-SHAPE-004: Locks

`locks` holds DrawingML's flags: `group`, `select`, `rotate`, `aspect`, `move`, `resize`,
`editPoints`, `adjust`, `arrowheads`, `shapeType`, `text`, `crop`. With a flag set, an operation
that would make that change to the object is refused with `locked`. So is deleting an object
with `move` and `resize` both set, which is PowerPoint's Lock. Changing `locks` is always
allowed.

**Acceptance:**

- With `locks: { move: true }`, `updateShape { set: { x: 5 } }` is refused with `locked`.
- With `locks: { move: true, resize: true }`, deleting the object is refused with `locked`.

### SLIDES-SHAPE-005: Geometry

`geometry` is one of the 187 preset geometries of DrawingML (ECMA-376 Part 1, §20.1.10.56),
named as the standard names them (`rect`, `roundRect`, `ellipse`, `rightArrow`,
`flowChartProcess`, `star5`, `wedgeRoundRectCallout`, `actionButtonHome`, …), with their
adjust values. The engine has every preset's formulas, paths, text rectangle and connection
sites, from the standard's `presetShapeDefinitions.xml`, and evaluates them for any size.

- `adjust` holds the preset's guide values in DrawingML's own numbers (for `roundRect`,
  `{ adj: 16667 }` is a corner radius of 16.667% of the shorter side). A missing value takes the
  preset's default. `deck.geometry(name)` gives a preset's adjust names, defaults and ranges.
- `geometry: 'custom'` with `paths` gives custom geometry: a list of paths, each `{ width,
height, fill, stroke, commands }`, where `fill` is `norm`, `lighten`, `lightenLess`, `darken`,
  `darkenLess` or `none`. Commands are `moveTo`, `lineTo`, `cubicBezTo`, `quadBezTo`, `arcTo`
  and `close`, with points in the path's own `width` × `height` space. Custom geometry may also
  set its text rectangle and connection sites.
- `changeShape { shape, geometry, adjust? }` replaces the geometry and keeps everything else
  (PowerPoint's Change Shape).
- `editPoints { shape, paths }` turns any geometry into custom geometry with the given paths.

**Acceptance:**

- For every preset, the display list's outline at 200 × 100 with default adjusts matches the
  standard's formulas to within 0.01 px (a test generated from `presetShapeDefinitions.xml`).
- `changeShape` from `rect` to `ellipse` keeps the shape's text, fill and position.

### SLIDES-SHAPE-006: Position inside groups

An object inside a group is read and written in slide coordinates. The engine keeps DrawingML's
group space (`chOff`, `chExt`) and converts. A group's `rotation` and flips apply to its children
when they are drawn. A child's own fields stay its own. Moving or resizing a group moves or
scales its children, and their line widths and font sizes stay as they are, as in PowerPoint.

**Acceptance:**

- Moving a group by 10 px moves each child's `x` by 10 in `deck.shape(child)`.
- Resizing a group to twice its width doubles each child's `width` and keeps its line width.

### SLIDES-SHAPE-007: Fill

`fill` is one of:

- `{ type: 'none' }`;
- `{ type: 'solid', color }`;
- `{ type: 'gradient', stops: [{ at, color }], kind, angle?, scaled?, path?, focus?,
rotateWithShape? }`. `at` is a fraction, there are 2 to 10 stops, and `kind` is `linear`
  (with `angle`), or `radial`, `rectangular` or `path` (with `focus`, a fill-to rectangle);
- `{ type: 'picture', asset, stretch? | tile?, crop?, transparency?, rotateWithShape? }`.
  `stretch` has an inset rectangle; `tile` has offset, scale, flip and alignment;
- `{ type: 'pattern', pattern, foreground, background }`, with one of DrawingML's 54 preset
  patterns (`pct5` to `pct90`, `horz`, `dkDnDiag`, `smCheck`, `plaid`, `zigZag`, …);
- `{ type: 'group' }`, the fill of the group the object is in;
- `{ type: 'background' }`, the slide's background, as if the shape were a window to it.

A colour is SLIDES-THEME-002's, so a transparency is its `alpha` modifier.

**Acceptance:**

- A gradient with one stop is refused with `invalid_value`.
- A `background` fill on a shape over a picture shows the slide's background, not the picture.

### SLIDES-SHAPE-008: Line

`line` is `{ fill, width, dash, compound, cap, join, miterLimit?, head?, tail?, align? }`:

- `fill` is `none`, `solid`, `gradient` or `pattern`, as SLIDES-SHAPE-007's;
- `width` in points (default 0.75);
- `dash`: one of DrawingML's 11 presets (`solid`, `dot`, `dash`, `lgDash`, `dashDot`,
  `lgDashDot`, `lgDashDotDot`, `sysDash`, `sysDot`, `sysDashDot`, `sysDashDotDot`) or a custom
  list of `{ dash, space }` in fractions of the width;
- `compound`: `single`, `double`, `thickThin`, `thinThick`, `triple`;
- `cap`: `flat`, `round`, `square`; `join`: `round`, `bevel`, `miter`;
- `head`, `tail`: `{ type, width, length }`, `type` being `none`, `triangle`, `stealth`,
  `diamond`, `oval` or `arrow`, and the sizes `sm`, `med` or `lg`;
- `align`: `center` or `inset`.

**Acceptance:**

- A line with `width: 2000` is refused with `invalid_value`.
- An arrow with `tail: { type: 'triangle', width: 'lg', length: 'lg' }` round-trips through
  `.pptx`.

### SLIDES-SHAPE-009: Effects

`effects` holds any of:

- `shadow`: outer, `{ color, blur, distance, angle, scaleX?, scaleY?, skewX?, skewY?, align?,
rotateWithShape? }`; `innerShadow` with color, blur, distance and angle; and `presetShadow`,
  one of DrawingML's 20 preset shadows;
- `reflection`: `{ blur, startAlpha, endAlpha, startAt, endAt, distance, angle, fadeAngle,
scaleX?, scaleY?, align? }`, set as Format Options sets it with `{ transparency, size, blur,
distance }`;
- `glow`: `{ color, radius }`;
- `softEdges`: `{ radius }`;
- `scene3d` and `shape3d`: camera, light rig, bevels top and bottom, extrusion, contour and
  material.

Every effect is kept exactly. Shadows, reflection, glow and soft edges are drawn as PowerPoint
draws them. 3D bevels, extrusion and cameras are drawn as an approximation (SLIDES-RENDER-005),
and `deck.issues()` notes which objects are approximated.

**Acceptance:**

- An outer shadow with `blur: 4, distance: 3, angle: 45` round-trips through `.pptx`.
- A shape with `shape3d.bevelTop` gives the issue `approximated` with its id.

### SLIDES-SHAPE-010: Shape styles

`style` refers into the theme's style matrix: `{ line: { index, color }, fill: { index, color },
effect: { index, color }, font: { index: 'major' | 'minor' | 'none', color } }`, as DrawingML's
`p:style` does. The object's own `fill`, `line` and `effects` win over its style. PowerPoint's
Shape Styles gallery is SLIDES-THEME-006's list of these. Setting a Quick Style through
`setShapeStyle { shapes, style }` clears the objects' own fill, line and effects.

**Acceptance:**

- A shape with `style.fill: { index: 1, color: { scheme: 'accent2' } }` and no own fill is filled
  with the theme's accent 2.
- `setShapeStyle` with Colored Outline - Accent 1 on a red shape gives it a white fill and an
  accent 1 line.

### SLIDES-SHAPE-011: Pictures

A picture has an `asset`, and:

- `crop`: `{ left, top, right, bottom }` fractions of the picture, which may be negative to add
  space. `geometry` crops it to a shape (Crop to Shape). `fit` is `'fill'` or `'fit'`, as Crop's
  Fill and Fit work it out from the box.
- `adjust`: `brightness` and `contrast` (−1 to 1), `saturation` (0 to 4), `temperature` (1,500 K
  to 11,500 K), `sharpen` (−1 to 1), `transparency` (0 to 1), `recolor` (a duotone, greyscale or
  black and white with its threshold), and a colour made transparent (`clrChange`);
- `original`: the asset of the picture before an editor changed it, for Reset Picture;
- frame, shadow and 3D from SLIDES-SHAPE-008 and -009, which is how picture styles are made.

Saturation up to 200% is `a:hsl`'s, which every reader draws; past it, Office's
`a14:saturation`, as PowerPoint writes it, its layer the picture itself. A file's
`a14:saturation` whose layer is another picture is Office's, done in the picture the file holds,
and is drawn from it. Artistic effects and background removal from a file are kept and drawn
from the processed picture the file holds. `changePicture { shape, asset }` swaps the picture and keeps the size,
crop and formatting. `updateShape` sets `crop` (`null` takes it off) and `adjust`
(`{ transparency }` for now). `deck.picture(id)` reads a picture's `asset`, `crop`, `fit`,
`adjust` and `altText`. An SVG picture is kept as SVG with a PNG fallback. A picture inserted
without one gets it from the painter when the deck is saved as .pptx (SLIDES-RENDER-006).

**Acceptance:**

- A picture cropped by `{ left: 0.25 }` shows its right three quarters across its whole box.
- `changePicture` keeps `crop` and `line`.
- `updateShape { set: { crop: { left: 0.1, top: 0, right: 0.2, bottom: 0 } } }` on a picture
  gives `deck.picture(id).crop` back as set, and the display list's image item crops by it.
- Saving a deck with an SVG picture as .pptx writes an `asvg:svgBlip` with a PNG fallback.

### SLIDES-SHAPE-012: Video and audio

A media object is a picture (its poster) with `media: { asset, kind: 'video' | 'audio', trim?,
fadeIn?, fadeOut?, volume, start, loop, rewind, fullScreen, hideWhenNotPlaying,
playAcrossSlides, bookmarks }`:

- `trim`: `{ start, end }` in milliseconds; `fadeIn`, `fadeOut` in milliseconds;
- `volume`: 0 to 1, or `'mute'`;
- `start`: `'auto'`, `'click'`, or `'sequence'` (in the click sequence);
- `bookmarks`: `[{ id, name, at }]`, points in the clip that can trigger animations
  (SLIDES-MOTION-010);
- `playAcrossSlides` is for audio: it plays on until the clip ends or a given slide count passes.

The poster is a picture asset. A video inserted without one gets its first frame from the
browser. The show plays media (SLIDES-SHOW-006).

**Acceptance:**

- `trim: { start: 2000, end: 1000 }` is refused with `invalid_value`.
- A video's settings round-trip through `.pptx`, in its `p14:media` and its timing nodes.

### SLIDES-SHAPE-013: Groups

- `group { id, shapes }` groups objects of one slide, layout or master. The group is put at the
  stacking place of the frontmost of them. Placeholders cannot be grouped (`invalid_value`).
- `ungroup { group }` puts its children in its place, in their order, with the group's
  rotation and flips applied to their own fields. The engine remembers the group's id and
  children, so `regroup { group }` makes the same group again, as long as all of them remain.
- A group may hold groups.

**Acceptance:**

- Grouping three objects then ungrouping gives the same three objects with equal fields.
- Ungrouping a rotated group gives children rotated by the group's rotation, at the same places
  on the slide.

### SLIDES-SHAPE-014: Connectors

A connector has `geometry` `straightConnector1`, `bentConnector2` to `5` or
`curvedConnector2` to `5`, a line, and `start` and `end`, each `{ shape, site }` (a connection
site index of that shape) or absent, set with `updateShape`'s `glue: { start, end }` (`null`
ungluing an end); `deck.connectionSites(shape)` gives a shape's sites. When a batch moves, resizes, rotates or changes the
geometry of a glued shape, the same batch reroutes every connector glued to it: its box, flips
and adjust values change so it meets the sites, as PowerPoint reroutes. Its reverse puts them
back.

**Acceptance:**

- A straight connector glued from site 3 of A to site 1 of B: moving B 100 px right moves the
  connector's end with it, and the reverse puts both back.
- Deleting A leaves the connector where it was with no `start`.

### SLIDES-SHAPE-015: Objects the engine keeps

Some objects come from .pptx files and are kept as they are. Each is drawn from what the file
gives, and can be moved, resized, rotated, deleted, duplicated, hidden, named and given alt text.
Any other change is refused with `kept`.

| Kind       | Drawn from                                                    | Later                                                  |
| ---------- | ------------------------------------------------------------- | ------------------------------------------------------ |
| `smartArt` | Its drawing part (`dsp:drawing`), the shapes PowerPoint saved | Convert to Shapes (P3); layouts and the text pane (P5) |
| `ole`      | Its picture                                                   | —                                                      |
| `model3d`  | Its fallback picture                                          | —                                                      |
| `equation` | Its fallback picture (`mc:Fallback`)                          | —                                                      |
| `ink`      | Its strokes (InkML)                                           | Draw tools (P5)                                        |
| `zoom`     | Its picture; the show follows it (SLIDES-SHOW-008)            | —                                                      |
| `kept`     | Its fallback picture, or an empty box with its name           | —                                                      |

Resizing a kept object scales its drawing. Its data and parts are written back unchanged, with
the new size. PowerPoint may lay out a resized SmartArt again when it opens the file.

**Acceptance:**

- A deck with SmartArt from the corpus shows its shapes. Moving it and saving gives a .pptx
  whose diagram parts are byte-equal to the original's.
- `updateShape { set: { fill } }` on SmartArt is refused with `kept`.

### SLIDES-SHAPE-016: Arranging

- `restack { shapes, to }`: `to` is `'front'`, `'back'`, `'forward'`, `'backward'` or an index.
  Forward and backward pass the next object the moving ones overlap, as PowerPoint does.
- `align { shapes, edge, to }`: `edge` is `left`, `center`, `right`, `top`, `middle` or
  `bottom`; `to` is `'selection'` (default with two or more objects) or `'slide'`.
- `distribute { shapes, axis, to }`: `axis` is `horizontal` or `vertical`; three objects or more
  for `'selection'`.
- `merge { shapes, mode, id }`: `mode` is `union`, `combine`, `fragment`, `intersect` or
  `subtract` (subtracting the others from the first). It makes one custom-geometry shape, or
  several for `fragment`, formatted as the first object (P3).

Align and distribute use the rotated objects' bounding boxes.

**Acceptance:**

- `align { edge: 'left', to: 'slide' }` on two shapes sets both `x` to 0.
- `distribute` with two objects and `to: 'selection'` is refused with `invalid_value`.
- `merge` with `union` on two overlapping rectangles gives one shape whose outline is the outer
  boundary of both.

### SLIDES-SHAPE-017: Hit testing and bounds

`deck.at(slide, { x, y })` gives the objects under a point, front to back, using their resolved
geometry, rotation and line width. `deck.bounds(shape)` gives the box after rotation, and with
`{ visual: true }` includes line width, arrowheads, shadows and glow. Neither needs a measurer.

**Acceptance:**

- A point inside a rectangle's box but outside its ellipse is under a rectangle, not under an
  ellipse of the same box.

### SLIDES-SHAPE-018: Actions on click and hover

`click` and `hover` are `{ kind, … }`: `next`, `previous`, `first`, `last`, `end` (end the show),
`slide` (with `slide`), `show` (a custom show, with `show` and `returnAfter`), `url` (with
`url`, `http:`, `https:` or `mailto:`), each with an optional `sound` asset and `highlight`.
A link from a run of text is SLIDES-TEXT-010's, with the same kinds. The show follows them
(SLIDES-SHOW-003). The editor opens them with ⌘-click.

**Acceptance:**

- `click: { kind: 'slide', slide: 's9' }` naming a missing slide is refused with `not_found`.
- `click: { kind: 'url', url: 'javascript:alert(1)' }` is refused with `invalid_value`.
