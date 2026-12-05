import { clockNow, CoreError, type Envelope, Workbook } from '@usual-office/core';

/**
 * A spreadsheet as it is now: its saved copy, with the changes after it applied in order, each
 * at the time it was made.
 */
export function opening(content: string, changes: readonly Envelope[]): Workbook {
  const workbook = Workbook.fromJson(content);
  for (const change of changes) {
    try {
      workbook.applyEnvelope(change);
    } catch (refused) {
      // Only changes the engine applied are kept, so one is refused only when an older version
      // of the app, in another tab, saved its own changes to the same file in between.
      // Refused, it changes nothing (the engine refuses a change whole), and the file opens
      // with the others.
      if (!(refused instanceof CoreError)) throw refused;
    }
  }
  // Each change was applied at its own time: what the workbook shows is of now.
  if (changes.length > 0) workbook.setClock(clockNow());
  return workbook;
}
