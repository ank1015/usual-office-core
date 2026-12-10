// The slide's timings (SLIDES-RENDER-005), as User Timing measures a test or the browser's
// performance panel reads: `slides:layout`, the engine laying out the slide; `slides:paint`, the
// painter drawing it; and `slides:frame`, from the layout's start to the paint's end, what a new
// slide or an edit costs. Only the latest of each is kept.

let laidOut: number | undefined;

function measure(name: string, start: number, end: number): void {
  performance.clearMeasures(name);
  performance.measure(name, { start, end });
}

/** The engine is laying out the slide again; answers when it ends. */
export function layoutStarts(): () => void {
  const start = performance.now();
  laidOut = start;
  return () => measure('slides:layout', start, performance.now());
}

/** Paints the slide: with a new layout, a frame too. */
export function timedPaint(paint: () => void): void {
  const start = performance.now();
  paint();
  const end = performance.now();
  measure('slides:paint', start, end);
  if (laidOut !== undefined) measure('slides:frame', laidOut, end);
  laidOut = undefined;
}
