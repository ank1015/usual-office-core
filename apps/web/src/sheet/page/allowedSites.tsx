// The sites a workbook's pages may reach (decision 0023): read from the workbook, and changed in
// Code's Allowed Sites, which the page's status bar opens too.

import type { Workbook } from '@usual-office/core';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { setPageView } from './pageView.ts';

/** `version` is only for memoizing: the same workbook reads differently after a change. */
function readDomains(workbook: Workbook, _version: number): string {
  return workbook.allowedDomains().join(' ');
}

/** The sites the workbook allows, the same array while they stay the same. */
export function useAllowedDomains(): readonly string[] {
  const { workbook, version } = useEditor();
  const key = useMemo(() => readDomains(workbook, version), [workbook, version]);
  return useMemo(() => (key === '' ? [] : key.split(' ')), [key]);
}

/** A site as typed: a link to one is its host. */
function siteOf(typed: string): string {
  const text = typed.trim();
  if (/^https?:\/\//i.test(text)) {
    try {
      return new URL(text).hostname;
    } catch {
      return text;
    }
  }
  return text;
}

export function AllowedSitesDialog() {
  const editor = useEditor();
  const domains = useAllowedDomains();
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  // A site refused is said here, not under the sheet as other refusals are.
  const error = editor.error?.operation === 'allowDomain' ? editor.error.message : undefined;
  const clear = () => {
    if (error !== undefined) editor.setError(undefined);
  };

  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  function add() {
    const domain = siteOf(typed);
    if (domain === '') return;
    if (editor.apply({ type: 'allowDomain', domain })) setTyped('');
  }

  return (
    <dialog
      ref={dialog}
      className="sheet-dialog page-sites"
      aria-label="Allowed Sites"
      onClose={() => {
        clear();
        setPageView({ sites: false });
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <div className="x-dialog-header">
          <h2>Allowed Sites</h2>
        </div>
        {domains.length === 0 ? (
          <p className="page-sites-none">None</p>
        ) : (
          <ul className="page-sites-list" aria-label="Sites">
            {domains.map((domain) => (
              <li key={domain}>
                <span>{domain}</span>
                <button
                  type="button"
                  aria-label={`Remove ${domain}`}
                  data-tip="Remove"
                  onClick={() => editor.apply({ type: 'removeDomain', domain })}
                >
                  <Icon icon="dismiss" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="page-sites-add">
          <input
            aria-label="Site"
            placeholder="cdn.example.com"
            value={typed}
            autoFocus
            spellCheck={false}
            aria-invalid={error !== undefined || undefined}
            aria-describedby={error === undefined ? undefined : 'page-sites-error'}
            onChange={(e) => {
              setTyped(e.currentTarget.value);
              clear();
            }}
          />
          <button type="submit" disabled={typed.trim() === ''}>
            Add
          </button>
        </div>
        {error !== undefined && (
          <p id="page-sites-error" className="page-sites-error" role="alert">
            {error}
          </p>
        )}
        <div className="sheet-dialog-buttons">
          <button type="button" className="primary" onClick={() => dialog.current?.close()}>
            Done
          </button>
        </div>
      </form>
    </dialog>
  );
}
