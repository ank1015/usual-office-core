import { useState } from 'react';
import type { CommentThread, MarkChanges } from '@usual-office/core';
import { RibbonDialog } from '../editor/ribbon/controls.tsx';
import { Select } from '../editor/ribbon/Select.tsx';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { shortcuts, displayChord, chordOf } from '../editor/shortcuts.ts';
import { useEditor } from '../editor/editor.tsx';
import { docView, useDocView, setDocView } from './docState.ts';
import type { SelectionMarks } from './edits.ts';
import { allParagraphs, noteLabel, noteName } from './parts/indexes.ts';
import { textOf, type DocIndex, type Place } from './model.ts';

export function KeyboardShortcuts({ close }: { close: () => void }) {
  const [query, setQuery] = useState('');
  const shown = shortcuts
    .map((entry) => ({
      ...entry,
      keys: chordOf(entry)
        .split(' ')
        .filter(Boolean)
        .map((c) => displayChord(c))
        .join(' / '),
    }))
    .filter(
      (entry) =>
        entry.keys &&
        (entry.label + ' ' + entry.group + ' ' + entry.keys)
          .toLowerCase()
          .includes(query.toLowerCase()),
    );
  return (
    <RibbonDialog
      title="Keyboard shortcuts"
      shortcutLabel="Keyboard shortcuts"
      close={close}
      closeLabel="Close"
    >
      <label>
        Search shortcuts
        <input value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className="doc-shortcut-list">
        {[...new Set(shown.map((s) => s.group))].map((group) => (
          <section key={group}>
            <h3>{group}</h3>
            <dl>
              {shown
                .filter((s) => s.group === group)
                .map((s) => (
                  <div key={s.id}>
                    <dt>{s.label}</dt>
                    <dd>{s.keys}</dd>
                  </div>
                ))}
            </dl>
          </section>
        ))}
        {!shown.length && <p>No matching shortcuts</p>}
      </div>
    </RibbonDialog>
  );
}
export function openFontDialog(initial: SelectionMarks, apply: (changes: MarkChanges) => void) {
  openDialog((close) => <FontDialog initial={initial} apply={apply} close={close} />);
}
export function FontDialog({
  initial,
  apply,
  close,
}: {
  initial: SelectionMarks;
  apply: (changes: MarkChanges) => void;
  close: () => void;
}) {
  const [changes, setChanges] = useState<MarkChanges>({});
  const update = (patch: MarkChanges) => setChanges((old) => ({ ...old, ...patch }));
  const value = { ...initial, ...changes };
  const style = value.bold
    ? value.italic
      ? 'Bold Italic'
      : 'Bold'
    : value.italic
      ? 'Italic'
      : 'Regular';
  return (
    <RibbonDialog
      title="Font"
      shortcutLabel="Font dialog"
      close={close}
      submit={() => {
        apply(changes);
        close();
      }}
    >
      <div className="doc-shortcut-fields">
        <label>
          Font
          <input
            value={value.font ?? ''}
            onChange={(e) => update({ font: e.target.value || null })}
          />
        </label>
        <label>
          Font style
          <Select
            label="Font style"
            value={style}
            options={['Regular', 'Italic', 'Bold', 'Bold Italic']}
            onChange={(choice) =>
              update({ bold: choice.includes('Bold'), italic: choice.includes('Italic') })
            }
          />
        </label>
        <label>
          Size
          <input
            type="number"
            min="1"
            max="1638"
            step="any"
            value={value.size ?? ''}
            onChange={(e) => update({ size: e.target.value ? Number(e.target.value) : null })}
          />
        </label>
        <label>
          Font color
          <input
            type="color"
            value={value.color ?? '#000000'}
            onChange={(e) => update({ color: e.target.value })}
          />
        </label>
        <label>
          Underline style
          <Select
            label="Underline style"
            value={value.underline ? (value.underlineStyle ?? 'single') : 'none'}
            options={
              [
                { value: 'none', label: 'None' },
                { value: 'single', label: 'Single' },
                { value: 'double', label: 'Double' },
                { value: 'words', label: 'Words only' },
              ] as const
            }
            onChange={(choice) =>
              update({
                underline: choice !== 'none',
                underlineStyle: choice === 'double' || choice === 'words' ? choice : null,
              })
            }
          />
        </label>
        <label>
          Underline color
          <input
            type="color"
            value={value.underlineColor ?? value.color ?? '#000000'}
            onChange={(e) => update({ underlineColor: e.target.value })}
          />
        </label>
        <fieldset>
          <legend>Effects</legend>
          {(
            [
              ['caps', 'All caps'],
              ['smallCaps', 'Small caps'],
              ['strike', 'Strikethrough'],
            ] as const
          ).map(([id, label]) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={!!value[id]}
                onChange={(e) =>
                  update({
                    [id]: e.target.checked,
                    ...(id === 'caps'
                      ? { smallCaps: false }
                      : id === 'smallCaps'
                        ? { caps: false }
                        : {}),
                  })
                }
              />
              {label}
            </label>
          ))}
          {(['super', 'sub'] as const).map((id) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={value.script === id}
                onChange={(e) => update({ script: e.target.checked ? id : null })}
              />
              {id === 'super' ? 'Superscript' : 'Subscript'}
            </label>
          ))}
        </fieldset>
      </div>
    </RibbonDialog>
  );
}
type Destination = { label: string; place?: Place | undefined; thread?: string; page?: number };

type BookmarkSource = (index: DocIndex) => { label: string; place: Place }[];
const bookmarkSources = new Set<BookmarkSource>();
export function registerBookmarkSource(source: BookmarkSource) {
  bookmarkSources.add(source);
  return () => bookmarkSources.delete(source);
}
registerBookmarkSource((index) =>
  (index.doc.bookmarks ?? [])
    .filter((bookmark) => !bookmark.name.startsWith('_'))
    .map((bookmark) => ({ label: bookmark.name, place: bookmark.range.from })),
);
const forParagraph = (id: string, label: string) => ({ label, place: { paragraph: id, at: 0 } });
export function goToDestinations(index: DocIndex, comments: CommentThread[]) {
  const view = docView();
  const pages = new Map<number, Place>();
  for (const p of index.paragraphs)
    for (const piece of view.pieces.get(p.id) ?? [{ page: 0, from: 0 }]) {
      if (!pages.has(piece.page)) pages.set(piece.page, { paragraph: p.id, at: piece.from });
    }

  const anchors = allParagraphs(index).paragraphs;
  const pictures: Destination[] = [];
  for (const p of anchors) {
    let offset = 0;
    for (const run of p.runs ?? []) {
      if (run.object?.kind === 'picture')
        pictures.push({
          label: run.object.alt || 'Picture ' + (pictures.length + 1),
          place: { paragraph: p.id, at: offset },
        });
      offset += run.text.length;
    }
  }
  const notes = (kind: 'foot' | 'end') =>
    (index.doc.notes ?? [])
      .filter((n) => n.kind === kind)
      .flatMap((n, i) =>
        n.paragraphs[0]
          ? [
              forParagraph(
                n.paragraphs[0].id,
                noteName(n, noteLabel(n, index, view.pieces) ?? String(i + 1)),
              ),
            ]
          : [],
      );
  const result: Record<string, Destination[]> = {
    Page: Array.from({ length: view.pages }, (_, page) => ({
      label: 'Page ' + (page + 1),
      place: pages.get(page),
      page,
    })),
    Heading: anchors
      .filter((p) => /^Heading [1-9]$/.test(p.style))
      .map((p) => forParagraph(p.id, textOf(p) || p.style)),
    Bookmark: [...bookmarkSources].flatMap((get) => get(index)),
    Comment: comments.flatMap((c) =>
      c.from ? [{ place: c.from, label: c.messages[0]?.text ?? 'Comment', thread: c.id }] : [],
    ),
    Footnote: notes('foot'),
    Endnote: notes('end'),
    Table: [...index.tables.values()].flatMap((g, i) => {
      const p = g.at(0, 0)?.cell.paragraphs[0];
      return p ? [forParagraph(p.id, 'Table ' + (i + 1))] : [];
    }),
    Picture: pictures,
  };
  return result;
}
export function GoToDialog({ close }: { close: () => void }) {
  const editor = useEditor(),
    view = useDocView();
  const [kind, setKind] = useState('Page'),
    [which, setWhich] = useState(0);
  const groups = view.body ? goToDestinations(view.body, editor.model.comments()) : {};
  const items = groups[kind] ?? [],
    target = items[which];
  return (
    <RibbonDialog
      title="Go To"
      shortcutLabel="Go To"
      action="Go To"
      disabled={!target}
      close={close}
      submit={() => {
        if (target) {
          close();
          queueMicrotask(() => {
            if (target.place) view.parts?.go(target.place);
            else if (target.page !== undefined) {
              editor.focusEditor();
              document
                .querySelectorAll('.doc-pages > .doc-page')
                .item(target.page)
                ?.scrollIntoView({ block: 'start' });
            }
            if (target.thread) setDocView({ activeThread: target.thread });
          });
        }
      }}
    >
      <div className="doc-shortcut-fields">
        <label>
          Go to what
          <select
            data-dialog-initial
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setWhich(0);
            }}
          >
            {Object.keys(groups).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label>
          Destination
          <select value={which} onChange={(e) => setWhich(Number(e.target.value))}>
            {items.map((d, i) => (
              <option key={i} value={i}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        {!items.length && <p>No destinations in this document.</p>}
      </div>
    </RibbonDialog>
  );
}
