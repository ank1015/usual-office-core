// Import: a Word document, an Excel workbook, a PowerPoint presentation or a workbook file read
// from the device into a new workbook.

import { useRef, useState } from 'react';
import type { Backend } from '@usual-office/core/backend';

import type { Preferences } from '../preferences.ts';
import { Artwork } from './Artwork.tsx';
import { prefetchBook } from './prefetch.ts';
import './workspace.css';

/** The files an import reads. */
export const IMPORTED = '.docx,.xlsx,.pptx,.pptm,.potx,.potm,.ppsx,.ppsm,.uoffice';

/**
 * Asks for a file and reads it into a new workbook in `backend`. `onProgress` follows the
 * stages of a large file (and is given '' when done); `preferences` are the editors', where the
 * import keeps its note for the editor that opens it.
 */
export function ImportButton({
  backend,
  preferences,
  onImported,
  onError,
  onProgress,
  disabled = false,
}: {
  backend: Backend;
  preferences?: Preferences | undefined;
  onImported: (imported: { book: string; tab: string }) => void;
  onError?: (cause: unknown) => void;
  onProgress?: (stage: string) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <span className="uo-import">
      <input
        ref={input}
        hidden
        type="file"
        accept={IMPORTED}
        aria-label="Import Word document or Excel workbook"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          onProgress?.('Reading file…');
          void Promise.all([
            import('@usual-office/core').then((m) => m.load({ engines: ['book'] })),
            import('../file/readOfficeFile.ts'),
          ])
            .then(([, { importFromDevice }]) =>
              importFromDevice(file, { backend, preferences }, onProgress),
            )
            .then(({ book, id }) => onImported({ book, tab: id }), onError)
            .finally(() => {
              setBusy(false);
              onProgress?.('');
            });
        }}
      />
      <button
        type="button"
        className="btn"
        disabled={disabled || busy}
        onPointerEnter={prefetchBook}
        onFocus={prefetchBook}
        onClick={() => input.current?.click()}
      >
        <Artwork name="import" />
        Import
      </button>
    </span>
  );
}
