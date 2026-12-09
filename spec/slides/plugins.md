# Slides: transitions, scenes and effects made by agents

The extra that sets this deck apart from PowerPoint, after agent-made decks such as "The Last
Boring Slide": agents write their own transitions, live scenes and effects, and the deck stays
ordinary, editable and saveable as .pptx (decision 0039). This is Phase 5. The rules here are
what it builds on. Each requirement gets its full acceptance criteria before the phase starts.

### SLIDES-PLUGIN-001: Three kinds of plugin

| Kind         | What it draws                                                  | Contract          |
| ------------ | -------------------------------------------------------------- | ----------------- |
| `transition` | Between two slides                                             | SLIDES-MOTION-006 |
| `scene`      | A live object, or a whole slide, over time                     | SLIDES-PLUGIN-004 |
| `effect`     | A filter on one object's picture (glow, distortion, particles) | SLIDES-PLUGIN-006 |

### SLIDES-PLUGIN-002: Stored in the deck

A plugin has an `id`, a `name` (how transitions, scenes and effects name it), a `kind`, its
`source` (one JavaScript module, with GLSL in strings), a JSON schema of its `params`, its
`fallback` (SLIDES-PLUGIN-007), an author and a version. `addPlugin`, `updatePlugin` and
`deletePlugin` (refused with `in_use` while a slide uses it) change them, as one batch each, so
every change is undone and kept in history. `deck.plugins()` lists them. A slide uses a plugin
by name with plain parameters, which an agent can change without touching code.

### SLIDES-PLUGIN-003: Transitions

A slide's `transition.effect` may name a transition plugin, with `options` checked against its
`params` schema. It plays as built-ins do (SLIDES-MOTION-006).

### SLIDES-PLUGIN-004: Scenes

A scene object (`kind: 'scene'`, SLIDES-SHAPE-001) names a scene plugin and its params. Its
contract is `create(ctx) → { render({ time, params, out }), anchors?(time), dispose() }`:
`render` draws the scene at a time in milliseconds since the slide appeared. `anchors` gives
named points (in slide pixels) that a transition can tie into, as the deck's fold ties into the
scene behind it. A scene can fill the slide, which makes a live slide. Its text, if any, is real
text objects over it, never text drawn into pixels.

### SLIDES-PLUGIN-005: Shared helpers

`ctx` gives every plugin the same helpers, so a plugin is tens of lines rather than hundreds:
noise (value, gradient, simplex, fractal), colour-space conversion (sRGB, linear, OKLab, HSL),
blurs, shadows and glows, easing curves, a seeded random number generator, full-screen quads
and textures of the deck's assets. They are GLSL snippets and JavaScript functions, versioned
with the app.

### SLIDES-PLUGIN-006: Effects

An object's `effects.plugin` names an effect plugin with params. The painter draws the object
into a texture, and the effect draws the result from it at the show's time. In the editor and in
.pptx, the object is drawn without the effect, or with its fallback picture.

### SLIDES-PLUGIN-007: Fallbacks

Every plugin declares how it degrades, used in .pptx, PDF and wherever WebGL2 is missing:

- a transition: a built-in effect with options (Fold falls back to `pageCurl`);
- a scene: a still frame at a given time, a video rendered from it (SLIDES-SHOW-007), or both;
- an effect: a still picture of the object with the effect, or the object without it.

Saving as .pptx writes the fallbacks as ordinary PowerPoint content and keeps the plugins in our
extension (SLIDES-PPTX-005), so PowerPoint shows the fallback and this app opens the plugin.

### SLIDES-PLUGIN-008: The sandbox

Plugin code is untrusted. It runs in a sandboxed iframe or worker without network access (a
Content Security Policy with no `connect-src`, no `fetch` to anywhere), reaching only the asset
textures and helpers the host passes. The host gives it an OffscreenCanvas with WebGL2 and reads
back frames. A frame that takes more than 250 ms is stopped, and the plugin's fallback is used
for the rest of the show. Lost contexts are restored, or the fallback used. Shader compile errors
are reported with the line and column in the plugin's own source.

### SLIDES-PLUGIN-009: The frame budget

Each plugin is timed on the reference machine when it is added or changed: a transition or
scene that cannot keep 60 frames a second at 1080p gives the lint finding `frame_budget` with
its measured frame time (SLIDES-AGENT-010).

### SLIDES-PLUGIN-010: The gallery

The app ships example plugins to copy from, built to these contracts: a paper fold, a water
wash, a torn page, split-flap tiles, a press slam, a bokeh glow, a collapsing line, portals,
particle fields and a few live backgrounds. They are our own, written for Usual Office.
