// What the app's render view says of the page it shows (decisions 0024 and 0028): a preview link
// (AGENTS-PAGES-002) opens the app at `#/render/<key>`, and the view sets `window.usualRender`
// once the page has loaded and settled or the view stopped waiting, and keeps it up to date after
// (errors that come later). Whatever drives the browser (an agent's, a test) can read it there.
// This file is the only definition of it (the app: apps/web/src/render).

/** The global the view sets. */
export const RENDER_SIGNAL = 'usualRender';

/** How long the view waits for the page to settle, from when it starts it. */
export const RENDER_WAIT_MS = 15_000;

/** Where a problem came from. */
export type RenderErrorSource =
  /** A script's error or unhandled rejection, or `usual.reportError`. */
  | 'script'
  /** A request the page's policy refused: a site the workbook does not allow (decision 0023). */
  | 'policy'
  /** A script, style, image, font or frame that did not load. */
  | 'load'
  /** A `fetch` that failed, or was answered with an error. */
  | 'network'
  /** The view could not show the page at all. */
  | 'render';

export type RenderError = { source: RenderErrorSource; message: string; url?: string };

/** What the view says. */
export type RenderSignal = {
  /** The page's height, in CSS pixels: at least the window's. */
  height: number;
  errors: RenderError[];
  /** Whether it stopped waiting before the page settled. */
  timedOut: boolean;
  /** Why the page could not be shown at all (a key past its hour, a page taken out). */
  failed?: string;
};

/** The most problems the view says, so that a page failing in a loop does not flood it. */
export const MAX_RENDER_ERRORS = 50;
