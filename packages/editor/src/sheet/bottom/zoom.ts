import { preferencesOf } from '../../host.tsx';
import { type Preferences } from '../../preferences.ts';

export const ZOOM_PRESETS = [25, 50, 75, 100, 125, 150, 175, 200];

export const clampZoom = (zoom: number) => Math.min(4, Math.max(0.1, zoom));

// A sheet's zoom is the person's, kept by workbook and sheet among the host's preferences.
const zoomKey = (book: string, sheet: string) => `sheet-zoom:${book}:${sheet}`;

export function readSheetZoom(
  book: string | undefined,
  sheet: string,
  fallback = 1,
  preferences: Preferences = preferencesOf(),
): number {
  if (!book) return fallback;
  const value = preferences.get(zoomKey(book, sheet));
  return value !== undefined && Number.isFinite(Number(value))
    ? clampZoom(Number(value))
    : fallback;
}

export function saveSheetZoom(
  book: string | undefined,
  sheet: string,
  zoom: number,
  preferences: Preferences = preferencesOf(),
) {
  if (book) preferences.set(zoomKey(book, sheet), String(zoom));
}
