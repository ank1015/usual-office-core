export const ZOOM_PRESETS = [25, 50, 75, 100, 125, 150, 175, 200];

export const clampZoom = (zoom: number) => Math.min(4, Math.max(0.1, zoom));

export function readSheetZoom(book: string | undefined, sheet: string, fallback = 1): number {
  if (!book) return fallback;
  try {
    const value = localStorage.getItem(zoomKey(book, sheet));
    if (value !== null && Number.isFinite(Number(value))) return clampZoom(Number(value));
  } catch {
    // Storage can be disabled in the browser.
  }
  return fallback;
}

export function saveSheetZoom(book: string | undefined, sheet: string, zoom: number) {
  if (!book) return;
  try {
    localStorage.setItem(zoomKey(book, sheet), String(zoom));
  } catch {
    // The current session still has the chosen zoom.
  }
}

const zoomKey = (book: string, sheet: string) => `usual-office:sheet-zoom:${book}:${sheet}`;
