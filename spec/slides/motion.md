# Slides: transitions and animations

What a deck stores about motion (Phase 2) and how it plays (Phase 4). A transition goes from one
slide to the next. Animations move, show, hide and change objects within a slide. Both are
deterministic: the same slide, step and time always give the same frame (decision 0039).

## What the deck stores

### SLIDES-MOTION-001: A slide's transition

A slide's `transition` is how the show arrives at it:

```
{ effect, options?, duration, sound?, advance: { onClick, after? } }
```

- `effect` is a built-in effect (SLIDES-MOTION-002), `none`, or a plugin's name
  (SLIDES-PLUGIN-003).
- `options` are the effect's own: direction, shape, through black and the like.
- `duration` is milliseconds, from 10 to 59,990 in PowerPoint's 10 ms steps. Each effect has a
  default.
- `sound` is `{ asset, loop }` or `{ stop: true }` (stop the sound playing).
- `advance.onClick` (default true) and `advance.after` (milliseconds) are when the show moves on.

`setTransition { slides, transition }` sets it on slides, or on `'all'` (Apply to All).
`advance` can be set alone with `setAdvance { slides, advance }`.

**Acceptance:**

- `setTransition { slides: 'all', transition: { effect: 'push', options: { direction: 'up' },
duration: 800 } }` sets every slide's, and its reverse gives back each slide's own.
- `duration: 5` is refused with `invalid_value`.

### SLIDES-MOTION-002: Built-in transitions

The 44 transitions of PowerPoint's gallery, with their effect options:

| Group               | Effects                                                                                                                                                                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Subtle (11)         | `morph` (by object, word or character), `fade` (smoothly, through black), `push`, `wipe`, `split`, `reveal`, `cut` (through black), `randomBars`, `shape` (circle, diamond, plus, in, out), `uncover`, `cover`                                                                      |
| Exciting (27)       | `fallOver`, `drape`, `curtains`, `wind`, `prestige`, `fracture`, `crush`, `peelOff`, `pageCurl`, `airplane`, `origami`, `dissolve`, `checkerboard`, `blinds`, `clock`, `ripple`, `glitter`, `vortex`, `switch`, `flip`, `gallery`, `cube`, `doors`, `box`, `comb`, `zoom`, `random` |
| Dynamic content (6) | `pan`, `conveyor`, `rotate`, `window`, `orbit`, `flyThrough`                                                                                                                                                                                                                        |

Directions follow each effect's menu in PowerPoint (from right, left, top, bottom, the corners,
in and out, horizontal and vertical). `deck.transitions()` gives every effect with its options
and default duration. A .pptx names each in its own element (`p:`, `p14:` or `p15:prstTrans`).
The engine reads and writes all of them, and writes the newer ones with the fallback PowerPoint
writes. Any other transition an older file names is kept and played as its nearest built-in.

**Acceptance:**

- For each of the 44, a corpus slide with it opens with that `effect` and its options, and saves
  back with the same XML.
- `deck.transitions()` lists 44 effects and `none`.

### SLIDES-MOTION-003: Animation effects

A slide's animations are an ordered list of effects, as PowerPoint's Animation pane shows them:

```
{ id, shape, class, preset, options?, start, delay, duration, repeat?, rewind?,
  trigger?, sequence?, after?, sound?, paragraphs? }
```

- `class` is `entrance`, `emphasis`, `exit`, `path` or `media` (play, pause, stop, seek).
- `preset` names the effect within its class (SLIDES-MOTION-004), and `options` hold its effect
  options: direction, amount, colour, the path for a motion path.
- `start` is `onClick`, `withPrevious` or `afterPrevious`. `delay` and `duration` are
  milliseconds.
- `repeat` is a count, `untilNextClick` or `untilEndOfSlide`. `rewind` puts the object back
  after it plays.
- `trigger` is `{ shape }` (on a click of that object) or `{ bookmark }` (when a video or audio
  reaches it). Triggered effects form their own sequences after the main one.
- `sequence` is for text: `asOne`, `byParagraph` (with the level), `byWord` or `byLetter` (with
  the delay between, as a fraction of the duration). `paragraphs` limits the effect to some of
  them.
- `after` is what happens after it plays: `none`, `hide`, `hideOnNextClick`, or `{ dim: color }`.

Operations: `addEffect { id, shape, …, at? }`, `updateEffect { effect, set }`, `deleteEffects
{ effects }`, `moveEffect { effect, to }`, and `copyEffects { from, to, ids }` (the Animation
Painter).

**Acceptance:**

- Adding Fly In from the bottom on click to a title gives one effect in `deck.animations('s1')`.
- `moveEffect` changes the order, and the reverse puts it back.
- A `trigger` naming an object on another slide is refused with `not_found`.

### SLIDES-MOTION-004: Animation presets

`deck.animationPresets()` gives every preset with its PowerPoint id, class, options and default
duration:

- PowerPoint for the web's gallery, at least: entrance (17) Appear, Fade, Fly In, Split, Wipe,
  Random Bars, Grow & Turn, Zoom, Basic Zoom, Blinds, Box, Checkerboard, Expand, Peek In,
  Rise Up, Stretch, Strips; emphasis (6) Spin, Grow/Shrink, Transparency, Line Color, Fill
  Color, Font Color; exit (14) Disappear, Fade, Fly Out, Split, Wipe, Random Bars, Zoom, Basic
  Zoom, Blinds, Box, Checkerboard, Peek Out, Stretchy, Strips;
- the rest of PowerPoint for the desktop's entrance, emphasis and exit effects, and its motion
  paths (lines, arcs, turns, shapes, loops and custom paths), so a file's animations are named
  and edited, not only kept.

**Acceptance:**

- The web gallery's 37 presets are listed with their PowerPoint ids, checked against the
  corpus.

### SLIDES-MOTION-005: Animations in .pptx

A .pptx stores animations as a timing tree (`p:timing`): the main sequence, click groups,
timing nodes with their preset class, id and subtype, and behaviours (`p:set`, `p:anim`,
`p:animEffect`, `p:animMotion`, `p:animRot`, `p:animScale`, `p:animClr`, `p:cmd`), with a build
list for text. The engine reads the tree into effects. It writes each effect's tree as
PowerPoint writes that preset. A tree that is not a preset's (a custom timing made in
PowerPoint's Advanced Timeline, or by another program) is kept as written, listed as an effect
with `preset: 'custom'`, and played by its behaviours (SLIDES-MOTION-008).

**Acceptance:**

- Every corpus animation opens as effects with the presets the file names, and an unchanged
  slide saves its timing tree byte for byte (SLIDES-PPTX-004).
- Adding Fade to an object and saving gives the timing tree PowerPoint writes for Fade, checked
  against the corpus.

## How they play (Phase 4)

### SLIDES-MOTION-006: The transition contract

A transition is drawn from two textures, one per slide, at the show's resolution:

```
{ name, duration, params,            // a JSON schema of its options
  create(ctx) → { render({ from, to, progress, out, params, objects? }), dispose() } }
```

`ctx` gives a WebGL2 context and the shared helpers (SLIDES-PLUGIN-005). `progress` goes from 0
to 1. `render` must draw `out` from its inputs alone: no clock, and randomness only from a seed
in `params`. The 44 built-ins are written to this contract, so the show treats a built-in and a
plugin alike. `objects` gives the two slides' matched objects with their display lists, for
transitions that move objects (Morph).

**Acceptance:**

- Rendering each built-in at progress 0 gives the old slide, at 1 the new slide, and at 0.5 the
  same pixels on two runs.

### SLIDES-MOTION-007: Morph

Morph matches the objects of two slides and moves each pair from its look on the first slide to
its look on the second:

- Objects match by name when both names start with `!!`, then by the same name, then by kind
  and content (the same picture, the same text, the same geometry). Unmatched objects fade out
  or in.
- A pair moves and changes position, size, rotation, fill, line, adjust values (same geometry),
  and crop.
- Text matches by object (`byObject`), by word (`byWord`) or by character (`byCharacter`):
  matched words or characters move to their new places, the rest fade.

**Acceptance:**

- A circle on slide 1 and a circle with the same name, twice the size, on slide 2: at progress
  0.5 the circle is drawn at 1.5 times the size, half way between the places.

### SLIDES-MOTION-008: Playing animations

The show works out, for a slide, a build step and a time, the state of every object: shown or
hidden, transform, opacity, colour, and the progress of a wipe, split or other reveal. The
painter draws the slide from those states. Every preset is played as PowerPoint plays it,
including its easing (acceleration and deceleration), and a custom timing tree is played by its
behaviours.

**Acceptance:**

- Fly In from the bottom, 500 ms: at 250 ms the object is between below the slide and its place,
  as PowerPoint's easing gives (a table in the test from PowerPoint's video export of the corpus).

### SLIDES-MOTION-009: Previews in the editor

The Transitions and Animations tabs' Preview plays the slide's transition, or its animations,
on the slide in the editor. Choosing an effect from either gallery previews it once.

**Acceptance (Chromium):**

- Choosing Fade in the Transitions gallery plays it once on the stage and sets it.

### SLIDES-MOTION-010: Triggers and bookmarks

In the show, a click on an object that triggers effects plays its sequence instead of the next
click step. A video or audio reaching a bookmark plays that bookmark's sequence.

**Acceptance:**

- With a trigger on a button, clicking the button plays its effect and does not go to the next
  slide.
