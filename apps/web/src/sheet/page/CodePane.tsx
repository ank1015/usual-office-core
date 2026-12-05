// A page's code, beside it: its HTML, with its styles and scripts, edited as text and applied
// as one change (Ctrl+Enter). Someone else's change to it while it is edited here is said, and
// what is typed here is kept until it is applied or reverted; until something is typed, the
// box follows the page.

import type { Page } from '@usual-office/core';
import { useState } from 'react';

import { useEditor } from '../editor.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { setPageView } from './pageView.ts';

export function CodePane({ id, page }: { id: string; page: Page }) {
  const editor = useEditor();
  // What is typed, and the page's HTML when typing began: until then (and once applied or
  // reverted), the box shows the page as it is.
  const [draft, setDraft] = useState<{ base: string; text: string }>();
  const text = draft?.text ?? page.html;
  const edited = draft !== undefined && draft.text !== draft.base;
  const changedElsewhere = draft !== undefined && page.html !== draft.base;

  function apply() {
    const applied = editor.apply({ type: 'setPage', sheet: id, html: text });
    if (applied) setDraft(undefined);
  }

  function revert() {
    setDraft(undefined);
  }

  function type(next: string) {
    setDraft({ base: draft?.base ?? page.html, text: next });
  }

  return (
    <aside className="page-code" aria-label="Code">
      <header className="page-code-header">
        <h2>HTML</h2>
        <button
          type="button"
          className="x-bar-button"
          aria-label="Close code"
          data-tip="Close"
          onClick={() => setPageView({ code: false })}
        >
          <Icon icon="dismiss" size={16} />
        </button>
      </header>
      {changedElsewhere && (
        <p role="status" className="page-code-note">
          Changed since you started editing: applying replaces that change.{' '}
          <button type="button" className="page-code-link" onClick={revert}>
            Show the latest
          </button>
        </p>
      )}
      <textarea
        className="page-code-text"
        aria-label="Page HTML"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        value={text}
        onChange={(e) => type(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            apply();
          }
          // A tab is typed, as code wants: Escape, then Tab, leaves.
          if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            const input = e.currentTarget;
            const { selectionStart: start, selectionEnd: end } = input;
            const next = `${text.slice(0, start)}  ${text.slice(end)}`;
            type(next);
            requestAnimationFrame(() => input.setSelectionRange(start + 2, start + 2));
          }
        }}
      />
      <footer className="page-code-footer x-pane-buttons">
        <button type="button" disabled={draft === undefined} onClick={revert}>
          Revert
        </button>
        <button
          type="button"
          className="x-pane-primary"
          disabled={!edited && !changedElsewhere}
          onClick={apply}
          data-tip="Apply (Ctrl+Enter)"
        >
          Apply
        </button>
      </footer>
    </aside>
  );
}
