import { useEffect, useMemo, useState } from 'react';
import type { LinkReference, LinkState, LinkTarget } from '@usual-office/core';
import { useEditor } from '../editor/editor.tsx';
import { RibbonDialog, RibbonField, openDialog } from '../editor/ribbon/controls.tsx';
import { Select } from '../editor/ribbon/Select.tsx';
import { useFileInfo } from '../editor/fileInfo.ts';
import { docView, useDocView } from '../doc/docState.ts';
import { insertTarget } from '../doc/insert/insertEdit.ts';
import { parseShown, entries, type Entry, type Place } from './sources.ts';
import { parseSheetAddress, partName, rangeAddress } from './sheetSources.ts';
import { resolver } from './resolver.ts';
import {
  display,
  errorMessage,
  insertLink,
  needsUpdate,
  refreshOp,
  openSource,
  updateLinks,
} from './commands.ts';

const noDocuments: { id: string; name: string; kind?: string }[] = [];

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
  const tabs = useFileInfo()?.docs;
  // The workbook's documents and sheets (LINK-UI-003, LINK-SHEET-005).
  const files = useMemo(
    () => tabs?.filter((d) => d.id !== editor.documentId && !d.hidden) ?? noDocuments,
    [tabs, editor.documentId],
  );
  const [file, setFile] = useState(
      change?.[0]?.state.link.part ?? files.find((f) => f.id !== editor.documentId)?.id ?? '',
    ),
    [search, setSearch] = useState(''),
    [listing, setListing] = useState<{ file: string; places: Place[]; error?: string }>(),
    [place, setPlace] = useState(''),
    [address, setAddress] = useState('');
  const [response, setResponse] = useState<{ key: string; state?: LinkState; error?: string }>();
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
      const cells = address.trim() ? parseSheetAddress(address.trim()) : undefined;
      if (cells) {
        // A sheet's address, kept as typed (LINK-REF-001).
        const match = files.find(
          (candidate) =>
            candidate.kind === 'sheet' && candidate.name.toLowerCase() === cells.name.toLowerCase(),
        );
        if (!match) throw new Error(cells.name + ' is not in this workbook.');
        const link: LinkReference = {
          file: docView().workbook ?? '',
          part: match.id,
          at: { range: rangeAddress(cells.range) },
          shown: partName(match.name) + '!' + rangeAddress(cells.range),
        };
        const r = await resolver.get(link, editor.documentId);
        const state = {
          link: { ...link, shown: r.shown ?? link.shown },
          checked: Date.now(),
          ...(r.value && { cached: r.value }),
          ...(r.error && { error: r.error }),
        };
        if (active) setResponse({ key, state });
        return;
      }
      if (address.trim()) {
        const parsed = parseShown(address.trim());
        if (!parsed)
          throw new Error("Enter Notes#Bookmark, 'Document name'#Bookmark or Summary!B4:D20.");
        const match = files.find(
          (candidate) => candidate.name.toLowerCase() === parsed.name.toLowerCase(),
        );
        if (!match) throw new Error(parsed.name + ' is not in this workbook.');
        f = match.id;
        const location = (await resolver.list(f)).find(
          (l) => l.name.toLowerCase() === parsed.place.toLowerCase(),
        );
        if (!location) throw new Error(parsed.place + ' is no longer in ' + match.name + '.');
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
        <Select
          label="Source file"
          value={chosen}
          options={visible.map((f) => ({ value: f.id, label: f.name }))}
          onChange={(choice) => {
            setFile(choice);
            setAddress('');
          }}
        />
      </RibbonField>
      <RibbonField label="Places">
        <Select
          label="Places"
          value={place}
          options={locations.map((p) => ({ value: p.id, label: `${p.name} (${p.kind})` }))}
          onChange={(choice) => {
            setPlace(choice);
            setAddress('');
          }}
        />
      </RibbonField>
      <RibbonField label="Address">
        <input
          value={address}
          placeholder={preview?.link.shown ?? "'Document name'#Bookmark"}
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
          disabled={chosen.length !== 1 || chosen[0]?.state.link.file !== view.workbook}
          onClick={() => {
            if (chosen[0]) {
              close();
              openSource(chosen[0].state.link);
            }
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
