// The canvas's link dialogs (CANVAS-LINK-010): Link to Data… (Insert Linked Content's dialog,
// LINK-UI-003, linking the picked element) with its Change Source form, and Edit Links to Files
// (LINK-UI-004) over the tab's links that some element uses. Each change is one undoable batch.

import type { LinkReference } from '@usual-office/core';
import type { LinkView } from '@usual-office/core/canvas';
import { useEffect, useMemo, useState } from 'react';

import { LinksList, type LinkRow } from '../../dataLinks/LinksList.tsx';
import { resolver } from '../../dataLinks/resolver.ts';
import { parseSheetAddress, partName, rangeAddress } from '../../dataLinks/sheetSources.ts';
import { parseShown, type Place } from '../../dataLinks/sources.ts';
import { RibbonDialog, RibbonField, openDialog } from '../../editor/ribbon/controls.tsx';
import { Select } from '../../editor/ribbon/Select.tsx';
import { workbookOf } from '../assets/workbook.ts';
import type { CanvasSession } from '../session.ts';
import { newId } from '../stage/frames.ts';
import { DIALOG } from '../ui/index.ts';
import { openSource } from './commands.ts';
import {
  breakAllOps,
  canShow,
  changes,
  errorText,
  kindOf,
  pasteLinkOps,
  referenceOf,
  refreshOp,
} from './logic.ts';

type Chosen = { link: LinkReference; value?: unknown; error?: string };

/** The one picked element, when there is one. */
function pickedOne(session: CanvasSession) {
  const picked = session.view.picked;
  const element = picked?.elements.length === 1 ? picked.elements[0] : undefined;
  return picked && element !== undefined ? { frame: picked.frame, element } : undefined;
}

/** Link to Data…: links the picked element; with `change`, gives those links a new source. */
export function openLinkToData(session: CanvasSession, change?: readonly LinkView[]) {
  openDialog((close) => <LinkToData session={session} close={close} change={change} />);
}

function LinkToData({
  session,
  close,
  change,
}: {
  session: CanvasSession;
  close: () => void;
  change: readonly LinkView[] | undefined;
}) {
  const workbook = workbookOf(session);
  const files = useMemo(
    () => (workbook?.docs ?? []).filter((d) => d.id !== workbook?.tab && !d.hidden),
    [workbook],
  );
  const first = change?.[0] && referenceOf(change[0])?.part;
  const [file, setFile] = useState(first ?? files[0]?.id ?? '');
  const [search, setSearch] = useState('');
  const [listing, setListing] = useState<{ file: string; places: Place[]; error?: string }>();
  const [place, setPlace] = useState('');
  const [address, setAddress] = useState('');
  const [response, setResponse] = useState<{ key: string; chosen?: Chosen; error?: string }>();
  const visible = files.filter((f) => f.name.toLowerCase().includes(search.toLowerCase()));
  const chosenFile = visible.some((f) => f.id === file) ? file : (visible[0]?.id ?? '');
  const places = listing?.file === chosenFile ? listing.places : [];

  useEffect(() => {
    let active = true;
    if (chosenFile)
      void resolver.list(chosenFile).then(
        (ps) => {
          if (!active) return;
          setListing({ file: chosenFile, places: ps });
          setPlace(ps[0]?.id ?? '');
        },
        (e: unknown) => {
          if (active) setListing({ file: chosenFile, places: [], error: String(e) });
        },
      );
    return () => {
      active = false;
    };
  }, [chosenFile]);

  const key = JSON.stringify([address, chosenFile, place]);
  const preview = response?.key === key ? response.chosen : undefined;
  const error =
    (response?.key === key && response.error) ||
    (listing?.file === chosenFile && listing.error) ||
    undefined;

  useEffect(() => {
    let active = true;
    const book = workbook?.book ?? '';
    async function read(): Promise<Chosen | undefined> {
      const typed = address.trim();
      const cells = typed ? parseSheetAddress(typed) : undefined;
      if (cells) {
        const match = files.find(
          (f) => f.kind === 'sheet' && f.name.toLowerCase() === cells.name.toLowerCase(),
        );
        if (!match) throw new Error(`${cells.name} is not in this workbook.`);
        const link: LinkReference = {
          file: book,
          part: match.id,
          at: { range: rangeAddress(cells.range) },
          shown: `${partName(match.name)}!${rangeAddress(cells.range)}`,
        };
        return resolved(link);
      }
      let f = chosenFile;
      let p = place;
      if (typed) {
        const parsed = parseShown(typed);
        if (!parsed)
          throw new Error("Enter Notes#Bookmark, 'Document name'#Bookmark or Summary!B4:D20.");
        const match = files.find((c) => c.name.toLowerCase() === parsed.name.toLowerCase());
        if (!match) throw new Error(`${parsed.name} is not in this workbook.`);
        f = match.id;
        const at = (await resolver.list(f)).find(
          (l) => l.name.toLowerCase() === parsed.place.toLowerCase(),
        );
        if (!at) throw new Error(`${parsed.place} is no longer in ${match.name}.`);
        p = at.id;
      }
      if (!f || !p) return undefined;
      return resolved(await resolver.anchor(f, p));
    }
    async function resolved(link: LinkReference): Promise<Chosen> {
      const r = await resolver.get(link);
      return {
        link: { ...link, shown: r.shown ?? link.shown },
        ...(r.value && { value: r.value }),
        ...(r.error && { error: r.error }),
      };
    }
    void read().then(
      (chosen) => {
        if (active) setResponse({ key, ...(chosen && { chosen }) });
      },
      (e: unknown) => {
        if (active) setResponse({ key, error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      active = false;
    };
  }, [key, address, chosenFile, place, files, workbook]);

  const target = change ? undefined : pickedOne(session);
  const tag = target && session.canvas.element(target.frame, target.element).tag;
  const kind = kindOf(preview?.value);
  const unshowable = tag !== undefined && kind !== undefined && !canShow(tag, kind);
  const shownError =
    error ??
    (preview?.error ? errorText(preview.error, preview.link.shown, preview.value) : undefined) ??
    (unshowable ? errorText('wrongKind', preview?.link.shown ?? '', preview?.value) : undefined);

  return (
    <RibbonDialog
      title={change ? 'Change Source' : 'Link to Data'}
      className={DIALOG}
      close={close}
      action={change ? 'Change Source' : 'Link'}
      disabled={!preview || !!preview.error || unshowable || (!change && !target)}
      submit={() => {
        if (!preview) return;
        if (change) {
          const checked = Date.now();
          session.apply(
            change.flatMap((view) => [
              { type: 'setLink' as const, link: view.id, reference: preview.link },
              refreshOp(
                view,
                {
                  ...(preview.value !== undefined && { value: preview.value }),
                  shown: preview.link.shown,
                } as Parameters<typeof refreshOp>[1],
                checked,
              ),
            ]),
          );
        } else if (target) {
          session.apply(pasteLinkOps(target, newId('ln'), preview.link, preview.value));
        }
        close();
      }}
    >
      <RibbonField label="Search files">
        <input value={search} onChange={(e) => setSearch(e.target.value)} />
      </RibbonField>
      <RibbonField label="Source file">
        <Select
          label="Source file"
          value={chosenFile}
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
          options={places.map((p) => ({ value: p.id, label: `${p.name} (${p.kind})` }))}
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
        {shownError ?? previewText(preview?.value)}
      </div>
    </RibbonDialog>
  );
}

/** A value in a line of words, for the preview. */
function previewText(value: unknown): string {
  const v = value as
    | { type: 'text'; paragraphs: { text: string }[] }
    | { type: 'value'; text?: string; value?: unknown }
    | { type: 'table'; rows: { text: string }[][] }
    | { type: 'picture' }
    | undefined;
  if (!v) return '';
  if (v.type === 'text') return v.paragraphs.map((p) => p.text).join('\n');
  if (v.type === 'value') return String(v.text ?? v.value ?? '');
  if (v.type === 'table') return v.rows.map((r) => r.map((c) => c.text).join('\t')).join('\n');
  return 'Picture';
}

/** Edit Links to Files (LINK-UI-004): the tab's links that some element uses. */
export function openEditLinks(session: CanvasSession, initial?: string) {
  openDialog((close) => <EditLinks session={session} close={close} initial={initial} />);
}

function EditLinks({
  session,
  close,
  initial,
}: {
  session: CanvasSession;
  close: () => void;
  initial: string | undefined;
}) {
  const [, setChanges] = useState(0);
  useEffect(() => session.onApplied(() => setChanges((n) => n + 1)), [session]);
  const links = session.canvas.links().filter((l) => l.uses.length > 0);
  const [selected, setSelected] = useState<string[]>(
    initial ? [initial] : links[0] ? [links[0].id] : [],
  );
  const [statuses, setStatuses] = useState<Record<string, { status: string; broken: boolean }>>({});
  const key = JSON.stringify(links);
  useEffect(() => {
    let active = true;
    const list = JSON.parse(key) as LinkView[];
    void Promise.all(
      list.map(async (view) => {
        const ref = referenceOf(view);
        if (!ref) return [view.id, { status: "This link can't be read.", broken: true }] as const;
        const r = await resolver.get(ref);
        const words = errorText(r.error, ref.shown, r.value);
        const status = words ?? (changes(view, r) || !view.checked ? 'Out of date' : 'Up to date');
        return [view.id, { status, broken: !!words }] as const;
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
  }, [key]);

  const chosen = links.filter((l) => selected.includes(l.id));
  const off = !chosen.length || session.viewing;
  const rows: LinkRow[] = links.map((l) => {
    const kind = kindOf(l.cached);
    return {
      id: l.id,
      shown: l.shown,
      kind: kind === 'picture' ? undefined : kind,
      checked: Number(l.checked ?? 0),
      status:
        statuses[l.id]?.status ??
        (l.error ? (errorText(l.error, l.shown, l.cached) ?? '') : 'Checking…'),
      broken: statuses[l.id]?.broken ?? !!l.error,
    };
  });

  return (
    <RibbonDialog
      title="Edit Links to Files"
      className={`${DIALOG} link-edit-dialog`}
      close={close}
      closeLabel="Close"
    >
      <LinksList
        rows={rows}
        selected={selected}
        select={setSelected}
        commands={[
          {
            label: 'Update Now',
            disabled: off,
            run: () => void updateNow(session, chosen),
          },
          {
            label: 'Open Source',
            disabled: chosen.length !== 1,
            run: () => {
              if (!chosen[0]) return;
              close();
              openSource(chosen[0]);
            },
          },
          {
            label: 'Change Source',
            disabled: off,
            run: () => openLinkToData(session, chosen),
          },
          {
            label: 'Break Link',
            disabled: off,
            run: () => session.apply(chosen.flatMap(breakAllOps)),
          },
        ]}
      />
    </RibbonDialog>
  );
}

/** Update Now: reads each chosen link's source and writes them in one undoable batch. */
export async function updateNow(session: CanvasSession, views: readonly LinkView[]) {
  const results = await Promise.all(
    views.map(async (view) => {
      const ref = referenceOf(view);
      return ref ? ([view.id, await resolver.get(ref)] as const) : undefined;
    }),
  );
  const now = new Map(session.canvas.links().map((l) => [l.id, l]));
  const checked = Date.now();
  const ops = results.flatMap((entry) => {
    const view = entry && now.get(entry[0]);
    return entry && view ? [refreshOp(view, entry[1], checked)] : [];
  });
  if (ops.length) session.apply(ops);
}
