// The slide's timings (SLIDES-RENDER-005), as User Timing measures a test or the browser's
// performance panel reads: `slides:layout`, the engine laying out the slide; `slides:paint`, the
// painter drawing it; and `slides:frame`, from the change (an edit of the deck, or another slide
// shown) to the slide painted again, all the editor does in between included. Only the latest of
// each is kept.

// Per page by nature: the page's timings, the latest of each, as the browser's panel reads them.
let changed: number | undefined;
let laidOut: number | undefined;

function measure(name: string, start: number, end: number): void {
  performance.clearMeasures(name);
  performance.measure(name, { start, end });
}

/** The deck changed, or another slide is shown: the next paint ends its frame. */
export function changeStarts(): void {
  changed ??= performance.now();
}

/** The engine is laying out the slide again; answers when it ends. */
export function layoutStarts(): () => void {
  const start = performance.now();
  laidOut ??= start;
  return () => measure('slides:layout', start, performance.now());
}

/** Paints the slide: after a change or a new layout, the end of a frame too. */
export function timedPaint(paint: () => void): void {
  const start = performance.now();
  paint();
  const end = performance.now();
  measure('slides:paint', start, end);
  // A change older than a second was one the slide did not show (another view was up).
  const from = changed !== undefined && end - changed < 1000 ? changed : laidOut;
  if (from !== undefined) measure('slides:frame', from, end);
  changed = undefined;
  laidOut = undefined;
}
