// The last export format and scale, kept per browser (CANVAS-IO-003). Adapted from doop
// `src/lib/exportSettings.ts`.

import { DEFAULT_SCALE, EXPORT_FORMATS, type ExportFormat, parseScale } from './exportNames.ts';

const KEY = 'usual-office-canvas-export';

export type ExportSettings = { format: ExportFormat; scale: number };
const DEFAULTS: ExportSettings = { format: 'png', scale: DEFAULT_SCALE };

/** A stored pick, each field falling back to its default on its own. */
export function readExportSettings(raw: string | null): ExportSettings {
  if (!raw) return DEFAULTS;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof ExportSettings, unknown>>;
    const format = EXPORT_FORMATS.find((f) => f === parsed.format) ?? DEFAULTS.format;
    return { format, scale: parseScale(parsed.scale) ?? DEFAULTS.scale };
  } catch {
    return DEFAULTS;
  }
}

// Shared by every editor on the page, as the stored settings are: they are the person's.
let unsaved: ExportSettings | undefined;

export function exportSettings(): ExportSettings {
  if (unsaved) return unsaved;
  try {
    return readExportSettings(globalThis.localStorage?.getItem(KEY) ?? null);
  } catch {
    return DEFAULTS;
  }
}

export function saveExportSettings(patch: Partial<ExportSettings>) {
  const next = { ...exportSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    unsaved = undefined;
  } catch {
    unsaved = next;
  }
}
