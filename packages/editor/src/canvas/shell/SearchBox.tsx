// The top bar's search on a canvas (CANVAS-STAGE-002, SHEETS-CHROME-009): every registered
// command, best match first, run on choosing. ⌥Q or ⌘K puts the keyboard here; Escape gives it
// back to the stage. The document's search box's markup and look.
import { useId, useRef, useState } from 'react';

import { rankActions, type Action } from '../../editor/ribbon/commandSearch.ts';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { actions, MENUS, type ActionContext } from '../actions.ts';
import type { CanvasSession } from '../session.ts';

const MOST = 8;

/** The commands the search finds now: enabled, not hidden, with where they are. */
function searchable(session: CanvasSession, done: () => void): Action[] {
  const cx: ActionContext = { session, source: 'search' };
  return actions
    .all()
    .filter((a) => !a.hidden?.(cx) && actions.enabled(a, cx))
    .map((a) => {
      const item = actions.item(a, cx);
      const menu = MENUS.find((m) => m.id === a.menu)?.label;
      const where = [menu ?? a.group, a.submenu].filter(Boolean).join(' › ');
      return {
        key: a.id,
        label: item.label,
        where,
        keywords: a.keywords ? [...a.keywords] : undefined,
        depth: a.submenu ? 2 : 1,
        run: () => {
          done();
          actions.run(a, cx);
        },
        shortcut: item.shortcut,
      };
    });
}

export function CanvasSearchBox({ session, focus }: { session: CanvasSession; focus: () => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const leave = () => {
    setQuery('');
    setOpen(false);
    focus();
  };
  const found =
    open && query.trim() !== '' ? rankActions(query, searchable(session, leave), MOST) : [];
  const active = found.length === 0 ? undefined : Math.min(at, found.length - 1);
  const shown = open && query.trim() !== '';
  return (
    <div
      className="x-search cv-search-box"
      role="search"
      aria-label="Search"
      data-open={shown || undefined}
    >
      <Icon icon="search" size={16} />
      <input
        ref={input}
        type="search"
        role="combobox"
        data-canvas-search=""
        aria-label="Search for tools, help, and more"
        aria-expanded={shown}
        aria-controls={`${id}-results`}
        aria-autocomplete="list"
        aria-activedescendant={shown && active !== undefined ? `${id}-${active}` : undefined}
        placeholder="Search for tools, help, and more"
        value={query}
        onFocus={() => {
          setAt(0);
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            leave();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const n = found.length;
            if (n > 0) setAt((i) => (Math.min(i, n - 1) + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (active !== undefined) found[active]?.run();
          }
        }}
      />
      {shown ? (
        <div
          className="x-search-results"
          id={`${id}-results`}
          role="listbox"
          aria-label="Search results"
        >
          {found.length > 0 ? (
            <div role="group" aria-label="Actions">
              <div className="x-menu-heading" role="presentation">
                Actions
              </div>
              {found.map((action, i) => (
                <div
                  key={action.key}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  aria-label={action.label}
                  className="x-search-result"
                  data-kind="action"
                  onPointerDown={(e) => e.preventDefault()}
                  onPointerEnter={() => setAt(i)}
                  onClick={() => action.run()}
                >
                  <span className="x-menu-icon" />
                  <span className="x-menu-text">{action.label}</span>
                  <span className="x-search-where">
                    {action.shortcut === undefined
                      ? action.where
                      : `${action.shortcut} · ${action.where}`}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="x-search-none" role="presentation">
              No results for “{query.trim()}”
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Help › Search Commands, ⌥Q and ⌘K: the keyboard into the search box. */
export function focusCanvasSearch(session: CanvasSession): void {
  // This editor's box, not another's on the page.
  (session.host?.root.current ?? document)
    .querySelector<HTMLInputElement>('input[data-canvas-search]')
    ?.focus();
}
