import { Select } from '../../editor/ribbon/Select.tsx';
import { useState } from 'react';
import type { Op } from '@usual-office/core/docs';
import { openDialog, RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { useEditor } from '../../editor/editor.tsx';
import { useDocView } from '../docState.ts';
import { allParagraphs } from '../parts/indexes.ts';
import { insertTarget } from './insertEdit.ts';

export function openBookmark() {
  openDialog((close) => <BookmarkDialog close={close} />);
}
function BookmarkDialog({ close }: { close: () => void }) {
  const { focusEditor } = useEditor();
  const { body, finder } = useDocView();
  const [name, setName] = useState('');
  const [location, setLocation] = useState(false);
  const [hidden, setHidden] = useState(false);
  const bookmarks = body?.doc.bookmarks ?? [];
  const selected = bookmarks.find((b) => b.name.toLowerCase() === name.toLowerCase());
  const index = body && allParagraphs(body);
  const shown = bookmarks
    .filter((b) => hidden || !b.name.startsWith('_'))
    .toSorted((a, b) =>
      location && index ? index.compare(a.range.from, b.range.from) : a.name.localeCompare(b.name),
    );
  function update(ops: Op[]) {
    const target = insertTarget();
    if (
      target?.finder.perform({
        ops,
        selection: target.selection,
      })
    ) {
      close();
      queueMicrotask(focusEditor);
    }
  }
  return (
    <RibbonDialog
      title="Bookmark"
      shortcutLabel="Bookmark"
      close={close}
      action="Add"
      disabled={!/^[\p{L}][\p{L}\p{N}_]{0,39}$/u.test(name)}
      submit={() => {
        const target = insertTarget();
        if (!target) return;
        const { start, end } = target.index.ordered(target.selection);
        const range = { from: start, to: end };
        update(
          selected
            ? [
                { type: 'setBookmarkRange', id: selected.id, range },
                ...(selected.name === name
                  ? []
                  : [{ type: 'renameBookmark' as const, id: selected.id, name }]),
              ]
            : [{ type: 'addBookmark', bookmark: { id: crypto.randomUUID(), name, range } }],
        );
      }}
      buttons={
        <>
          <button
            type="button"
            disabled={!selected}
            onClick={() => selected && update([{ type: 'removeBookmark', id: selected.id }])}
          >
            Delete
          </button>
          <button
            type="button"
            disabled={!selected}
            onClick={() => {
              if (selected) {
                close();
                finder?.select({ anchor: selected.range.from, focus: selected.range.to });
                queueMicrotask(focusEditor);
              }
            }}
          >
            Go to
          </button>
        </>
      }
    >
      <RibbonField label="Bookmark name">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </RibbonField>
      <Select
        label={'Bookmarks'}
        value={selected?.id}
        options={shown.map((b) => ({ value: b.id, label: b.name }))}
        onChange={(id) => setName(bookmarks.find((b) => b.id === id)?.name ?? '')}
        placeholder="Select a bookmark"
      />
      <RibbonField label="Sort by">
        <Select
          label={'Sort by'}
          value={location ? 'location' : 'name'}
          options={
            [
              { value: 'name', label: 'Name' },
              { value: 'location', label: 'Location' },
            ] as const
          }
          onChange={(v) => setLocation(v === 'location')}
        />
      </RibbonField>
      <label>
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
        Hidden bookmarks
      </label>
    </RibbonDialog>
  );
}
