# Slides: the slide show

Presenting a deck: the show itself, presenter view, the show's settings, rehearsed timings, and
the exports that play a deck elsewhere. This is Phase 4. The rules here are what it builds on.
Each requirement gets its full acceptance criteria before the phase starts.

### SLIDES-SHOW-001: Show settings

The deck's `showSettings`, set with `setShowSettings { set }`, are PowerPoint's Set Up Show:

- `type`: `presenter` (full screen, by a speaker), `browsed` (in a window) or `kiosk` (full
  screen, looping, advancing only by timings and links);
- `loop` until Escape; `useTimings` (advance after each slide's `advance.after`) or manual;
- `slides`: all, a range, or a custom show (SLIDES-MODEL-014);
- `withoutNarration`, `withoutAnimation`, and the pen and laser colours.

They are read from and written to `presProps.xml`.

**Acceptance:**

- `setShowSettings { set: { type: 'kiosk' } }` round-trips through `.pptx`.

### SLIDES-SHOW-002: Starting and moving through the show

From Beginning, From Current Slide, and Present in the top bar start the show full screen. It
plays each slide's transition, then its animations, step by step.

- Next: click, Space, →, ↓, N, Enter, Page Down. Previous: ←, ↑, P, Backspace, Page Up. A
  number then Enter goes to that slide. Home and End go to the first and last. B and W black or
  white the screen. Escape ends the show.
- A clicker sends Page Up and Page Down, so it works.
- Hidden slides are skipped, unless reached by a link or by number.
- The next slides are painted ahead, so a transition never waits for one.
- The show ends on a black "End of slide show, click to exit." slide, as PowerPoint's does.

### SLIDES-SHOW-003: Links and actions in the show

Object and text actions (SLIDES-SHAPE-018, SLIDES-TEXT-010) work on click and hover. A web link
opens in a new browser tab. A custom show played by a link returns to where it was when
`returnAfter` is set.

### SLIDES-SHOW-004: Presenter view

On a second screen, or in the same window when there is one screen, presenter view shows: the
current slide; the next step or slide; the notes, with larger and smaller text; the elapsed
time, with pause and restart; the clock; and buttons for the pen, highlighter and eraser, laser
pointer, See All Slides, Zoom into Slide, black screen and End Show. Ink drawn in the show can be
kept as ink objects on the slides or discarded when the show ends. The show window is opened on
the other display with the browser's Window Management API where it is granted, or as a window
the presenter moves.

### SLIDES-SHOW-005: Rehearse timings

Rehearse Timings plays the show with a timer and records each slide's time. At the end the
times can be kept, which sets each slide's `advance.after`, as one batch.

### SLIDES-SHOW-006: Video and audio in the show

Media objects play as their settings say (SLIDES-SHAPE-012): automatically, on click or in the
click sequence; trimmed, faded, looped, full screen, hidden when not playing; audio across
slides. Media animations (play, pause, stop) and bookmarks (SLIDES-MOTION-010) control them.
Controls appear on hover, as in PowerPoint's show.

### SLIDES-SHOW-007: Exports that play

- **Video** (MP4 with H.264 where the browser can encode it, else WebM): the show drawn frame by
  frame at a chosen size (720p, 1080p or 4K) and frame rate, with each slide shown for its
  timing or a chosen default, through WebCodecs. Frames are made from the deterministic show
  (SLIDES-MOTION-006, -008), not recorded from the screen, so every export of a deck is the
  same.
- **One-file HTML show**: one HTML file that plays the deck offline with no server. It holds the
  display lists, assets and fonts, a small player with the painter, transitions, animations,
  plugins in their sandbox, keys, notes and an overview grid, as agent-made decks such as "The
  Last Boring Slide" do.

### SLIDES-SHOW-008: Zoom objects

Summary Zoom, Slide Zoom and Section Zoom objects from a file are kept (SLIDES-SHAPE-015) and
played: a click zooms into the slide or section and returns to the zoom slide afterwards, when
the object says so.
