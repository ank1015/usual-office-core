import { Select } from '../../editor/ribbon/Select.tsx';
import { useState } from 'react';
import type {
  Bookmark,
  CaptionLabel,
  DocRange,
  Op,
  ReferenceDisplay,
} from '@usual-office/core/docs';
import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import {
  currentDocState,
  type DocState,
  type DocView,
  useDocView,
  useDocState,
} from '../docState.ts';
import { typeText } from '../edits.ts';
import { resolveAnchor } from '../insert/anchors.ts';
import { insertEdit, insertionMarks } from '../insert/insertEdit.ts';
import {
  lengthOf,
  textOf,
  type DocIndex,
  type Place,
  caretAt,
  runsIn,
  collapsed,
} from '../model.ts';
import { pageOf } from '../Piece.tsx';
import { bodySection, formattedNumber, pageNumber, sectionsOf } from '../sections.ts';
import { allParagraphs, partsOf, noteLabel, surfaceAt } from './indexes.ts';

export function CaptionDialog({ close }: { close: () => void }) {
  const [label, setLabel] = useState<CaptionLabel>('Figure');
  const [caption, setCaption] = useState('');
  function insert() {
    const applied = insertEdit((_index, _documentId, at) => {
      const id = crypto.randomUUID();
      const runs = [
        { text: label + ' ' },
        { text: '\uFFFC', object: { kind: 'sequence' as const, label, value: '1' } },
        ...(caption ? [{ text: ' ' + caption }] : []),
      ];
      const paragraph = { id, style: 'Caption', runs };
      return {
        ops: [{ type: 'insertParagraphs', after: at.focus.paragraph, paragraphs: [paragraph] }],
        selection: caretAt({ paragraph: id, at: lengthOf(paragraph) }),
      };
    });
    if (applied) close();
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
  view: DocView,
  body: DocIndex,
  range: DocRange,
  text: string,
  display: ReferenceDisplay,
  at: Place,
) {
  if (display === 'text') return text;
  if (display === 'position')
    return allParagraphs(body).compare(range.from, at) <= 0 ? 'above' : 'below';
  const owner = surfaceAt(body, range.from.paragraph)?.part,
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
function targets(view: DocView, body: DocIndex, kind: string, display: ReferenceDisplay): Target[] {
  if (kind === 'Footnote') {
    const parts = partsOf(body);
    return [...parts.references].flatMap(([id, place]) => {
      const note = parts.notes.get(id);
      if (note?.kind !== 'foot') return [];
      const number = noteLabel(note, body, view.pieces) ?? '';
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
  const docState = useDocState();
  const { body } = useDocView();
  const [kind, setKind] = useState('Heading'),
    [display, setDisplay] = useState<ReferenceDisplay>('text'),
    [chosen, choose] = useState('');
  const options = body ? targets(docState.view(), body, kind, display) : [],
    selected = options.find((o) => o.id === chosen) ?? options[0];
  function insert() {
    if (!selected) return;
    const applied = insertEdit((index, _documentId, at) => {
      const current = docState.view().body;
      if (!current) return;
      const source = targets(docState.view(), current, kind, display).find(
        (item) => item.id === selected.id,
      );
      if (!source) return;
      const ops: Op[] = [];
      let anchor = source.id;
      if (source.note) {
        const bookmarks = current.doc.bookmarks ?? [];
        const existing = bookmarks.find(
          (b) =>
            b.name.startsWith('_Ref') &&
            b.range.from.paragraph === source.range.from.paragraph &&
            b.range.from.at === source.range.from.at &&
            b.range.to.paragraph === source.range.to.paragraph &&
            b.range.to.at === source.range.to.at,
        );
        anchor = existing?.id ?? crypto.randomUUID();
        if (!existing) {
          const b: Bookmark = {
            id: anchor,
            name: '_Ref' + anchor.replaceAll('-', ''),
            range: source.range,
          };
          ops.push({ type: 'addBookmark', bookmark: b });
        }
      }
      const value = result(docState.view(), current, source.range, source.value, display, at.focus);
      const edit = typeText(index, at, '\uFFFC', {
        ...insertionMarks(index, at),
        object: { kind: 'reference', anchor, display, value },
      });
      return edit && { ...edit, ops: [...ops, ...edit.ops] };
    });
    if (applied) close();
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
          placeholder={`There are no ${kind.toLowerCase()}s in this document`}
          onChange={choose}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

export function updateFields(only?: Place | 'selection', docState: DocState = currentDocState()) {
  const view = docState.view();
  const { body, finder } = view;
  const selection = finder?.selection();
  if (!body || !selection || !finder) return;
  const index = allParagraphs(body);
  let ranges;
  if (only === 'selection') {
    ranges = finder.current()?.pieces(selection) ?? [];
  } else if (only) {
    const paragraph = index.paragraph(only.paragraph);
    ranges = paragraph ? [{ paragraph, from: only.at, to: only.at + 1 }] : [];
  } else {
    ranges = index.paragraphs.map((paragraph) => ({ paragraph, from: 0, to: lengthOf(paragraph) }));
  }
  const ops: Op[] = [];
  for (const { paragraph, from, to } of ranges) {
    let runs = runsIn(paragraph, from, to);
    if (only === 'selection' && collapsed(selection)) {
      // Prefer the following field when the caret is between two adjacent fields.
      runs = runsIn(paragraph, from, from + 1);
      if (runs[0]?.marks.object?.kind !== 'reference') runs = runsIn(paragraph, from - 1, from);
    }
    for (const run of runs) {
      const field = run.marks.object;
      if (field?.kind !== 'reference') continue;
      const place = { paragraph: paragraph.id, at: run.from };
      const target = resolveAnchor(body, field.anchor, view.pieces);
      const value = target
        ? result(view, body, target.range, target.text, field.display, place)
        : 'Error! Reference source not found.';
      if (value !== field.value) ops.push({ type: 'updateField', ...place, value });
    }
  }
  if (ops.length) finder.perform({ selection, ops });
}
