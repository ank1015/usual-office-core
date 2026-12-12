// The Pages list (CANVAS-STAGE-026): the canvas's pages in order, the shown one highlighted;
// + adds one; click shows, double-click renames, drag moves; a row's menu duplicates, links to
// and deletes it.
import type { Op } from '@usual-office/core/canvas';
import { memo, useRef, useState } from 'react';

import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { showToast } from '../../editor/toast.tsx';
import { useCanvasPages } from '../mirror.ts';
import { useCanvasView, type CanvasSession, type CanvasView } from '../session.ts';
import { newId } from '../stage/frames.ts';
import { DIALOG, IconButton, SectionHeader } from '../ui/index.ts';
import { useContextMenu } from './ContextMenu.tsx';
import { copyCanvasLink } from './address.ts';

const selectViewing = (v: { mode: string }) => v.mode === 'viewing';

const MAX_PAGES = 100;

/** "Page N" after the largest N among the pages' names (CANVAS-STAGE-026). */
export function nextPageName(names: readonly string[]): string {
  let n = 0;
  for (const name of names) {
    const match = /^page (\d+)$/i.exec(name.trim());
    if (match?.[1]) n = Math.max(n, Number(match[1]));
  }
  return `Page ${n + 1}`;
}

export function addPage(session: CanvasSession): void {
  const pages = session.canvas.pages();
  if (pages.length >= MAX_PAGES) return;
  const id = newId('p');
  session.apply(
    { type: 'addPage', id, name: nextPageName(pages.map((p) => p.name)) },
    { page: id },
  );
}

export function duplicatePage(session: CanvasSession, page: string): void {
  if (session.canvas.pages().length >= MAX_PAGES) return;
  const id = newId('p');
  const frames = Object.fromEntries(session.canvas.frames({ page }).map((f) => [f.id, newId('f')]));
  const guides = Object.fromEntries(session.canvas.guides(page).map((g) => [g.id, newId('g')]));
  session.apply({ type: 'duplicatePage', page, id, frames, guides }, { page: id });
}

export function deletePage(session: CanvasSession, page: string): void {
  const pages = session.canvas.pages();
  const entry = pages.find((p) => p.id === page);
  if (!entry || pages.length <= 1) return;
  const frames = session.canvas.frames({ page });
  if (frames.some((f) => f.locked)) {
    showToast(`Unlock the frames on ${entry.name} first.`, session.editor);
    return;
  }
  const run = () =>
    session.apply([
      ...frames.map((f): Op => ({ type: 'deleteFrame', frame: f.id })),
      { type: 'deletePage', page },
    ]);
  if (frames.length === 0) {
    run();
    return;
  }
  openDialog(
    (close) => (
      <RibbonDialog
        title="Delete Page"
        className={DIALOG}
        close={close}
        action="Delete"
        submit={() => {
          close();
          run();
        }}
      >
        <p>{`Delete ${entry.name} and its ${frames.length} frames?`}</p>
      </RibbonDialog>
    ),
    session.editor,
  );
}

const selectPage = (v: CanvasView) => v.page;

export const PagesList = memo(function PagesList({ session }: { session: CanvasSession }) {
  const currentPage = useCanvasView(session, selectPage);
  // Viewing turns the editing controls off.
  useCanvasView(session, selectViewing);
  const pages = useCanvasPages(session);
  const view = { page: currentPage };
  const [renaming, setRenaming] = useState<string>();
  const [error, setError] = useState<string>();
  const [drop, setDrop] = useState<{ index: number } | undefined>();
  const list = useRef<HTMLDivElement>(null);
  const menu = useContextMenu();

  function rename(page: string, value: string): boolean {
    const name = value.trim().slice(0, 100);
    const old = pages.find((p) => p.id === page)?.name ?? '';
    if (!name || name === old) return true;
    if (pages.some((p) => p.id !== page && p.name.toLowerCase() === name.toLowerCase())) {
      setError(`There is already a page named ${name}.`);
      return false;
    }
    session.apply({ type: 'renamePage', page, name });
    return true;
  }

  function dragRow(e: React.PointerEvent, page: string, from: number) {
    const start = e.clientY;
    let dragging = false;
    let index = from;
    const move = (m: PointerEvent) => {
      if (!dragging && Math.abs(m.clientY - start) < 4) return;
      dragging = true;
      const rows = [...(list.current?.querySelectorAll<HTMLElement>('.cv-page-row') ?? [])];
      index = rows.length;
      for (const [i, row] of rows.entries()) {
        const r = row.getBoundingClientRect();
        if (m.clientY < r.top + r.height / 2) {
          index = i;
          break;
        }
      }
      setDrop({ index });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrop(undefined);
      if (!dragging) return;
      const to = index > from ? index - 1 : index;
      if (to !== from && !session.viewing) session.apply({ type: 'movePage', page, to });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return (
    <section className="cv-pages" aria-label="Pages">
      <SectionHeader title="Pages">
        <IconButton
          icon="canvas:add"
          label="Add Page"
          disabled={session.viewing || pages.length >= MAX_PAGES}
          onClick={() => addPage(session)}
        />
      </SectionHeader>
      <div ref={list} className="cv-page-list" role="listbox" aria-label="Pages">
        {pages.map((p, i) => (
          <div
            key={p.id}
            className="cv-page-row"
            role="option"
            aria-selected={p.id === view.page}
            tabIndex={p.id === view.page ? 0 : -1}
            data-drop={
              drop?.index === i
                ? 'above'
                : drop?.index === i + 1 && i === pages.length - 1
                  ? 'below'
                  : undefined
            }
            onPointerDown={(e) => {
              if (e.button !== 0 || renaming === p.id) return;
              dragRow(e, p.id, i);
            }}
            onClick={() => session.showPage(p.id)}
            onDoubleClick={() => {
              if (!session.viewing) setRenaming(p.id);
            }}
            onKeyDown={(e) => {
              if (renaming) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const next = pages[i + (e.key === 'ArrowDown' ? 1 : -1)];
                if (next) {
                  session.showPage(next.id);
                  (
                    e.currentTarget.parentElement?.children[pages.indexOf(next)] as
                      HTMLElement | undefined
                  )?.focus();
                }
              }
              if (e.key === 'F2' && !session.viewing) setRenaming(p.id);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              menu.open(e, [
                { label: 'Rename', disabled: session.viewing, run: () => setRenaming(p.id) },
                {
                  label: 'Duplicate Page',
                  disabled: session.viewing || pages.length >= MAX_PAGES,
                  run: () => duplicatePage(session, p.id),
                },
                {
                  label: 'Copy Link to Page',
                  run: () => void copyCanvasLink(session, { page: p.id }),
                },
                { type: 'divider' },
                {
                  label: 'Delete Page',
                  disabled: session.viewing || pages.length <= 1,
                  run: () => deletePage(session, p.id),
                },
              ]);
            }}
          >
            {renaming === p.id ? (
              <input
                className="cv-rename"
                aria-label="Page name"
                defaultValue={p.name}
                maxLength={100}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    if (rename(p.id, e.currentTarget.value)) {
                      setRenaming(undefined);
                      setError(undefined);
                    }
                  } else if (e.key === 'Escape') {
                    setRenaming(undefined);
                    setError(undefined);
                  }
                }}
                onBlur={(e) => {
                  if (renaming !== p.id) return;
                  if (rename(p.id, e.currentTarget.value)) {
                    setRenaming(undefined);
                    setError(undefined);
                  } else e.currentTarget.focus();
                }}
              />
            ) : (
              <span className="cv-row-name">{p.name}</span>
            )}
          </div>
        ))}
      </div>
      {error && renaming ? (
        <p className="cv-field-error" role="alert">
          {error}
        </p>
      ) : null}
      {menu.element}
    </section>
  );
});
