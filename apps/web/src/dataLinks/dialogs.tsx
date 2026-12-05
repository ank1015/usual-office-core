import { useEffect, useState } from 'react';
import type { LinkState, LinkTarget } from '@usual-office/core';
import { useEditor } from '../editor/editor.tsx';
import { RibbonDialog, RibbonField, openDialog } from '../editor/ribbon/controls.tsx';
import { listFiles } from '../storage.ts';
import { useDocView } from '../doc/docState.ts';
import { insertTarget } from '../doc/insert/insertEdit.ts';
import { entries, type Entry, type Place } from './sources.ts';
import { resolver } from './resolver.ts';
import {
  display,
  errorMessage,
  insertLink,
  needsUpdate,
  refreshOp,
  sourceUrl,
  updateLinks,
} from './commands.ts';

export function openLinkedContent(change?: Entry[]) {
  const target = insertTarget();
  openDialog((close) => <Choose close={close} at={target} change={change} />);
}
function Choose({
  close,
  at,
  change,
}: {
  close: () => void;
  at: ReturnType<typeof insertTarget>;
  change: Entry[] | undefined;
}) {
  const editor = useEditor();
  const [files, setFiles] = useState<{ id: string; name: string }[]>([]),
    [file, setFile] = useState(''),
    [search, setSearch] = useState(''),
    [listing, setListing] = useState<{ file: string; places: Place[]; error?: string }>(),
    [place, setPlace] = useState(''),
    [address, setAddress] = useState('');
  const [response, setResponse] = useState<{ key: string; state?: LinkState; error?: string }>();
  useEffect(() => {
    void listFiles().then((all) => {
      const other = all.filter((f) => f.id !== editor.documentId);
      setFiles(other);
      setFile(other[0]?.id ?? '');
    });
  }, [editor.documentId]);
  const visible = files.filter((f) => f.name.toLowerCase().includes(search.toLowerCase()));
  const chosen = visible.some((f) => f.id === file) ? file : (visible[0]?.id ?? '');
  const locations = listing?.file === chosen ? listing.places : [];
  useEffect(() => {
    let active = true;
    if (chosen)
      void resolver.list(chosen).then(
        (ps) => {
          if (active) {
            setListing({ file: chosen, places: ps });
            setPlace(ps[0]?.id ?? '');
          }
        },
        (e) => {
          if (active) setListing({ file: chosen, places: [], error: String(e) });
        },
      );
    return () => {
      active = false;
    };
  }, [chosen]);
  const key = JSON.stringify([address, chosen, place]);
  const preview = response?.key === key ? response.state : undefined;
  const error =
    (response?.key === key && response.error) || (listing?.file === chosen && listing.error);
  useEffect(() => {
    let active = true;
    async function read() {
      let f = chosen,
        p = place;
      if (address.trim()) {
        const m = /^\[((?:[^\]]|\]\])+)\]#(.+)$/s.exec(address.trim());
        if (!m) throw new Error('Enter [File name]#Bookmark or heading.');
        const match = files.find(
          (candidate) => candidate.name.toLowerCase() === m[1]?.replaceAll(']]', ']').toLowerCase(),
        );
        if (!match) throw new Error('The file ' + m[1] + ' was not found.');
        f = match.id;
        const location = (await resolver.list(f)).find(
          (l) => l.name.toLowerCase() === m[2]?.toLowerCase(),
        );
        if (!location) throw new Error(m[2] + ' is no longer in ' + match.name + '.');
        p = location.id;
      }
      if (!f || !p) return;
      const link = await resolver.anchor(f, p);
      const r = await resolver.get(link, editor.documentId);
      const state = {
        link: { ...link, shown: r.shown ?? link.shown },
        checked: Date.now(),
        ...(r.value && { cached: r.value }),
        ...(r.error && { error: r.error }),
      };
      if (active) setResponse({ key, state });
    }
    void read().catch((e) => {
      if (active) setResponse({ key, error: String(e.message ?? e) });
    });
    return () => {
      active = false;
    };
  }, [key, place, chosen, address, files, editor.documentId]);
  return (
    <RibbonDialog
      title={change ? 'Change Source' : 'Linked Content'}
      close={close}
      action={change ? 'Change Source' : 'Insert'}
      disabled={!preview || !!preview.error}
      submit={() => {
        if (!preview) return;
        if (change) {
          editor.apply(
            change.flatMap((e) => [
              { type: 'setLink' as const, ...e.target, link: preview.link },
              refreshOp(e, {
                ...(preview.cached && { value: preview.cached }),
                shown: preview.link.shown,
              }),
            ]),
          );
        } else if (at) {
          const edit = insertLink(at.index, at.selection, preview);
          if (!edit || !at.finder.perform(edit)) return;
        }
        close();
        editor.focusEditor();
      }}
    >
      <RibbonField label="Search files">
        <input value={search} onChange={(e) => setSearch(e.target.value)} />
      </RibbonField>
      <RibbonField label="Source file">
        <select
          aria-label="Source file"
          value={chosen}
          onChange={(e) => {
            setFile(e.target.value);
            setAddress('');
          }}
        >
          {visible.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </RibbonField>
      <RibbonField label="Places">
        <select
          aria-label="Places"
          className="link-places"
          size={5}
          value={place}
          onChange={(e) => {
            setPlace(e.target.value);
            setAddress('');
          }}
        >
          {locations.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.kind})
            </option>
          ))}
        </select>
      </RibbonField>
      <RibbonField label="Address">
        <input
          value={address}
          placeholder={preview?.link.shown ?? '[File name]#Bookmark'}
          onChange={(e) => setAddress(e.target.value)}
        />
      </RibbonField>
      <div aria-label="Preview" className="link-preview">
        {error || (preview?.error ? errorMessage(preview) : display(preview?.cached, ''))}
      </div>
    </RibbonDialog>
  );
}
export function openEditLinks(initial?: LinkTarget) {
  openDialog((close) => <EditLinks close={close} initial={initial} />);
}
function EditLinks({ close, initial }: { close: () => void; initial: LinkTarget | undefined }) {
  const editor = useEditor(),
    view = useDocView();
  const items = view.body ? entries(view.body) : [];
  const [selected, setSelected] = useState<string[]>(
    initial ? [JSON.stringify(initial)] : items[0] ? [JSON.stringify(items[0].target)] : [],
  );
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const chosen = items.filter((e) => selected.includes(JSON.stringify(e.target)));
  const key = JSON.stringify(items);
  useEffect(() => {
    let active = true;
    const list = JSON.parse(key) as Entry[];
    void Promise.all(
      list.map(async (e) => {
        const result = await resolver.get(e.state.link, editor.documentId);
        const error =
          result.error ??
          ('object' in e.target && result.value?.type === 'table' ? 'wrongKind' : undefined);
        const status = error
          ? errorMessage({ ...e.state, error })
          : needsUpdate(e, result) || !e.state.checked
            ? 'Out of date'
            : 'Up to date';
        return [JSON.stringify(e.target), status] as const;
      }),
    ).then(
      (rows) => {
        if (active) setStatuses(Object.fromEntries(rows));
      },
      () => {
        if (active) setStatuses({});
      },
    );
    return () => {
      active = false;
    };
  }, [key, editor.documentId]);
  const disabled = !chosen.length || view.mode === 'Viewing';
  return (
    <RibbonDialog title="Edit Links to Files" close={close} action="Close" submit={close}>
      <table className="link-list">
        <thead>
          <tr>
            {['Source', 'Kind', 'Last updated', 'Status'].map((v) => (
              <th key={v}>{v}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((e) => {
            const id = JSON.stringify(e.target);
            return (
              <tr key={id}>
                <td>
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.includes(id)}
                      onChange={(ev) =>
                        setSelected(
                          ev.target.checked ? [...selected, id] : selected.filter((s) => s !== id),
                        )
                      }
                    />
                    {e.state.link.shown}
                  </label>
                </td>
                <td>{e.state.cached?.type ?? '—'}</td>
                <td>{e.state.checked ? new Date(e.state.checked).toLocaleString() : '—'}</td>
                <td>{statuses[id] ?? (e.state.error ? errorMessage(e.state) : 'Checking…')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="link-actions">
        <button type="button" disabled={disabled} onClick={() => void updateLinks(editor, chosen)}>
          Update Now
        </button>
        <button
          type="button"
          disabled={!chosen.length}
          onClick={() => {
            for (const e of chosen) window.open(sourceUrl(e.state.link), '_blank', 'noopener');
          }}
        >
          Open Source
        </button>
        <button type="button" disabled={disabled} onClick={() => openLinkedContent(chosen)}>
          Change Source
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            editor.apply(chosen.toReversed().map((e) => ({ type: 'breakLink', ...e.target })))
          }
        >
          Break Link
        </button>
      </div>
    </RibbonDialog>
  );
}
