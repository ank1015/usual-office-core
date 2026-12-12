// New workbook: a blank document at a click, and a menu of the other kinds of blank workbook.

import { useState } from 'react';
import type { Backend } from '@usual-office/core/backend';

import type { BlankKind } from '../workbook/create.ts';
import { Artwork } from './Artwork.tsx';
import { MenuButton } from './MenuButton.tsx';
import { prefetchEngine } from './prefetch.ts';
import './workspace.css';

const KINDS: { kind: BlankKind; label: string; engine: Parameters<typeof prefetchEngine>[0] }[] = [
  { kind: 'document', label: 'Document', engine: 'doc' },
  { kind: 'sheet', label: 'Spreadsheet', engine: 'sheet' },
  { kind: 'slides', label: 'Presentation', engine: 'slides' },
  { kind: 'canvas', label: 'Canvas', engine: 'canvas' },
];

/**
 * Makes a blank workbook in `backend`: a document from the button, or the kind chosen from its
 * menu (a spreadsheet, a presentation, a canvas). `onCreated` gets the workbook and its tab.
 */
export function NewFileMenu({
  backend,
  onCreated,
  onError,
  disabled = false,
}: {
  backend: Backend;
  onCreated: (created: { book: string; tab: string }) => void;
  onError?: (cause: unknown) => void;
  disabled?: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const make = (kind: BlankKind) => {
    if (creating) return;
    setCreating(true);
    void import('../workbook/create.ts')
      .then(({ createBlank }) => createBlank(backend, kind))
      .then(({ book, id }) => onCreated({ book, tab: id }), onError)
      .finally(() => setCreating(false));
  };
  return (
    <span className="uo-new-file">
      <button
        type="button"
        className="btn primary"
        disabled={disabled || creating}
        aria-busy={creating || undefined}
        onPointerEnter={() => prefetchEngine('doc')}
        onFocus={() => prefetchEngine('doc')}
        onClick={() => make('document')}
      >
        <Artwork name="plus" />
        New workbook
      </button>
      <MenuButton
        label="Other kinds of workbook"
        menuLabel="New workbook"
        className="btn primary new-file-more"
        items={KINDS.map(({ kind, label }) => ({ label, action: () => make(kind) }))}
      >
        <span aria-hidden="true">▾</span>
      </MenuButton>
    </span>
  );
}
