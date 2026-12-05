import { Select } from '../../editor/ribbon/Select.tsx';
import { useState } from 'react';
import type { Bookmark, CaptionLabel, DocRange, Op, ReferenceDisplay } from '@usual-office/core';
import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { useDocView, docView } from '../docState.ts';
import { typeText } from '../edits.ts';
import { resolveAnchor } from '../insert/anchors.ts';
import { insertTarget, insertionMarks } from '../insert/insertEdit.ts';
import { lengthOf, textOf, type DocIndex, type Place, caretAt } from '../model.ts';
import { pageOf } from '../Piece.tsx';
import { bodySection, formattedNumber, pageNumber, sectionsOf } from '../sections.ts';
import { allParagraphs, partsOf, noteLabel, surfaceAt } from './indexes.ts';

export function CaptionDialog({ close }: { close: () => void }) {
  const [label, setLabel] = useState<CaptionLabel>('Figure');
  const [caption, setCaption] = useState('');
  function insert() {
    const target = insertTarget();
    if (!target) return;
    const id = crypto.randomUUID(),
      after = target.selection.focus.paragraph;
    const runs = [
      { text: label + ' ' },
      { text: '\uFFFC', object: { kind: 'sequence' as const, label, value: '1' } },
      ...(caption ? [{ text: ' ' + caption }] : []),
    ];
    if (
      target.finder.perform({
        ops: [{ type: 'insertParagraphs', after, paragraphs: [{ id, style: 'Caption', runs }] }],
        selection: caretAt({ paragraph: id, at: runs.reduce((n, r) => n + r.text.length, 0) }),
      })
    )
      close();
  }
  return (
    <RibbonDialog title="Insert Caption" action="OK" close={close} submit={insert}>
      <RibbonField label="Label">
        <Select
          label={'Label'}
          value={label}
          options={['Figure', 'Table', 'Equation'] as const}
          onChange={setLabel}
        />
      </RibbonField>
      <RibbonField label="Caption text">
        <input value={caption} onChange={(e) => setCaption(e.target.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}

function result(
  body: DocIndex,
  range: DocRange,
  text: string,
  display: ReferenceDisplay,
  at: Place,
) {
  if (display === 'text') return text;
  if (display === 'position')
    return allParagraphs(body).compare(range.from, at) <= 0 ? 'above' : 'below';
  const view = docView(),
    owner = surfaceAt(body, range.from.paragraph)?.part,
    physical = pageOf(view.pieces, owner && 'box' in owner ? owner.host : range.from),
    sections = sectionsOf(body.doc);
  const section =
    bodySection(body.doc, range.from.paragraph) ??
    view.sectionLayout?.sheets[physical]?.section ??
    0;
  return formattedNumber(
    pageNumber(sections, view.sectionLayout?.starts ?? [0], section, physical),
    sections[section]?.page.section?.numberFormat,
  );
}

type Target = { id: string; name: string; range: DocRange; value: string; note?: boolean };
function targets(body: DocIndex, kind: string, display: ReferenceDisplay): Target[] {
  if (kind === 'Footnote') {
    const parts = partsOf(body);
    return [...parts.references].flatMap(([id, place]) => {
      const note = parts.notes.get(id);
      if (note?.kind !== 'foot') return [];
      const number = noteLabel(note, body, docView().pieces) ?? '';
      const first = note.paragraphs[0],
        last = note.paragraphs.at(-1);
      if (!first || !last) return [];
      const text = note.paragraphs.map(textOf).join('\n');
      const range =
        display === 'text'
          ? { from: { paragraph: first.id, at: 0 }, to: { paragraph: last.id, at: lengthOf(last) } }
          : { from: place, to: { ...place, at: place.at + 1 } };
      return [
        {
          id,
          name: number + ' ' + text,
          range,
          value: text,
          note: true,
        },
      ];
    });
  }
  if (kind === 'Bookmark')
    return (body.doc.bookmarks ?? []).map((b) => ({
      id: b.id,
      name: b.name,
      range: b.range,
      value: resolveAnchor(body, b.id)?.text ?? '',
    }));
  return allParagraphs(body)
    .paragraphs.filter((p) =>
      kind === 'Heading' ? p.style.startsWith('Heading ') : p.style === 'Caption',
    )
    .map((p) => {
      const value = resolveAnchor(body, p.id)?.text ?? '';
      return {
        id: p.id,
        name: value,
        value,
        range: { from: { paragraph: p.id, at: 0 }, to: { paragraph: p.id, at: lengthOf(p) } },
      };
    });
}

export function CrossReferenceDialog({ close }: { close: () => void }) {
  const { body } = useDocView();
  const [kind, setKind] = useState('Heading'),
    [display, setDisplay] = useState<ReferenceDisplay>('text'),
    [chosen, choose] = useState('');
  const options = body ? targets(body, kind, display) : [],
    selected = options.find((o) => o.id === chosen) ?? options[0];
  function insert() {
    const target = insertTarget();
    if (!body || !target || !selected) return;
    const ops: Op[] = [];
    let anchor = selected.id;
    if (selected.note) {
      const bookmarks = body.doc.bookmarks ?? [];
      const existing = bookmarks.find(
        (b) =>
          b.name.startsWith('_Ref') &&
          b.range.from.paragraph === selected.range.from.paragraph &&
          b.range.from.at === selected.range.from.at &&
          b.range.to.paragraph === selected.range.to.paragraph &&
          b.range.to.at === selected.range.to.at,
      );
      anchor = existing?.id ?? crypto.randomUUID();
      if (!existing) {
        const b: Bookmark = {
          id: anchor,
          name: '_Ref' + anchor.replaceAll('-', ''),
          range: selected.range,
        };
        ops.push({ type: 'setBookmarks', bookmarks: [...bookmarks, b] });
      }
    }
    const value = result(body, selected.range, selected.value, display, target.selection.focus);
    const edit = typeText(target.index, target.selection, '\uFFFC', {
      ...insertionMarks(target.index, target.selection),
      object: { kind: 'reference', anchor, display, value },
    });
    if (edit && target.finder.perform({ ...edit, ops: [...ops, ...edit.ops] })) close();
  }
  return (
    <RibbonDialog
      title="Cross-reference"
      action="Insert"
      close={close}
      submit={insert}
      disabled={!selected}
    >
      <RibbonField label="Reference type">
        <Select
          label={'Reference type'}
          value={kind}
          options={['Heading', 'Bookmark', 'Footnote', 'Caption']}
          onChange={(v) => {
            setKind(v);
            choose('');
          }}
        />
      </RibbonField>
      <RibbonField label="Insert reference to">
        <Select
          label={'Insert reference to'}
          value={display}
          options={
            [
              { value: 'text', label: 'Text' },
              { value: 'page', label: 'Page number' },
              { value: 'position', label: 'Above/below' },
            ] as const
          }
          onChange={setDisplay}
        />
      </RibbonField>
      <RibbonField label={'For which ' + kind.toLowerCase()}>
        <Select
          label={'For which ' + kind.toLowerCase()}
          value={selected?.id}
          options={options.map((o) => ({ value: o.id, label: o.name }))}
          onChange={choose}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

export function updateFields(only?: Place) {
  const { body, selection, finder } = docView();
  if (!body || !selection || !finder) return;
  const ops: Op[] = [];
  for (const p of allParagraphs(body).paragraphs) {
    if (only && p.id !== only.paragraph) continue;
    let at = 0;
    for (const run of p.runs ?? []) {
      const field = run.object;
      if (field?.kind === 'reference' && (!only || only.at === at)) {
        const target = resolveAnchor(body, field.anchor, docView().pieces);
        const value = target
          ? result(body, target.range, target.text, field.display, { paragraph: p.id, at })
          : 'Error! Reference source not found.';
        if (value !== field.value) ops.push({ type: 'updateField', paragraph: p.id, at, value });
      }
      at += run.text.length;
    }
  }
  if (ops.length) finder.perform({ selection, ops });
}
