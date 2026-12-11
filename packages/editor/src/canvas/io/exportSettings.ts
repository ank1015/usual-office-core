// The last export format and scale (CANVAS-IO-003): the person's, among the host's preferences.
// Adapted from doop `src/lib/exportSettings.ts`.

import { definePreference, type Preferences } from '../../preferences.ts';
import { DEFAULT_SCALE, EXPORT_FORMATS, type ExportFormat, parseScale } from './exportNames.ts';

export type ExportSettings = { format: ExportFormat; scale: number };
const DEFAULTS: ExportSettings = { format: 'png', scale: DEFAULT_SCALE };

/** A kept pick, each field falling back to its default on its own. */
export function readExportSettings(kept: unknown): ExportSettings {
  if (!kept || typeof kept !== 'object') return DEFAULTS;
  const parsed = kept as Partial<Record<keyof ExportSettings, unknown>>;
  const format = EXPORT_FORMATS.find((f) => f === parsed.format) ?? DEFAULTS.format;
  return { format, scale: parseScale(parsed.scale) ?? DEFAULTS.scale };
}

const SETTINGS = definePreference('canvas-export', readExportSettings);

export function exportSettings(preferences: Preferences): ExportSettings {
  return SETTINGS.get(preferences);
}

export function saveExportSettings(preferences: Preferences, patch: Partial<ExportSettings>) {
  SETTINGS.set(preferences, { ...SETTINGS.get(preferences), ...patch });
}
