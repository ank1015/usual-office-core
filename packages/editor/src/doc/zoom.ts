// A document's zoom (DOCS-TAB-003): 10% at a time from 10% to 500%, 100% as it opens. In
// percent, as the status bar shows it.

export const MIN_ZOOM = 10;
export const MAX_ZOOM = 500;
export const ZOOM_STEP = 10;
export const DEFAULT_ZOOM = 100;
/** The zoom menus' choices: View's Zoom group and the status bar's. */
export const ZOOM_CHOICES = [50, 75, 90, 100, 120, 150, 175, 200];
/** The space Fit leaves at each side of the page, as Word does, in pixels. */
export const FIT_MARGIN = 24;

/** A zoom made one of the steps: within 10% to 500%, on a 10% step. */
export function clampZoom(percent: number): number {
  const stepped = Math.round(percent / ZOOM_STEP) * ZOOM_STEP;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, stepped));
}

/**
 * Zoom In (1) and Zoom Out (-1): the next step from `percent`. One between two steps goes to the
 * nearer step that way, not past it.
 */
export function stepZoom(percent: number, direction: 1 | -1): number {
  const next =
    direction === 1
      ? Math.floor(percent / ZOOM_STEP + 1e-9) * ZOOM_STEP + ZOOM_STEP
      : Math.ceil(percent / ZOOM_STEP - 1e-9) * ZOOM_STEP - ZOOM_STEP;
  return clampZoom(next);
}

// Fit commands round down so the far edge stays inside the viewport, even below 50%.
export function fitZoom(available: number, page: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.floor((available / page) * 100)));
}
