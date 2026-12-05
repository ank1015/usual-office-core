import type { NoteKind, NoteOptions, Op } from '@usual-office/core';
import { useState } from 'react';
import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { useDocView } from '../docState.ts';

const defaults = (kind: NoteKind): NoteOptions => ({
  format: kind === 'foot' ? 'decimal' : 'lowerRoman',
  start: 1,
  restart: 'continuous',
  placement: kind === 'foot' ? 'pageBottom' : 'docEnd',
});

export function NoteDialog({ close }: { close: () => void }) {
  const { body, finder, selection } = useDocView();
  const [kind, setKind] = useState<NoteKind>('foot');
  const [settings, setSettings] = useState(() => ({
    foot: body?.doc.footnoteOptions ?? defaults('foot'),
    end: body?.doc.endnoteOptions ?? defaults('end'),
  }));
  const opts = settings[kind];
  const update = (value: Partial<NoteOptions>) =>
    setSettings({ ...settings, [kind]: { ...opts, ...value } });
  function apply(convert: boolean) {
    if (!selection || !body) return;
    const other = kind === 'foot' ? 'end' : 'foot';
    const ops: Op[] = [{ type: 'setNoteOptions', kind, options: opts }];
    if (convert)
      body.doc.notes?.forEach((note, at) => {
        if (note.kind !== kind) return;
        const paragraphs = note.paragraphs.map((p) =>
          p.style === (kind === 'foot' ? 'Footnote Text' : 'Endnote Text')
            ? { ...p, style: other === 'foot' ? 'Footnote Text' : 'Endnote Text' }
            : p,
        );
        ops.push({
          type: 'restoreDocNote',
          id: note.id,
          at,
          note: { ...note, kind: other, paragraphs },
        });
      });
    finder?.perform({ selection, ops });
    close();
  }
  const valid = Number.isInteger(opts.start) && opts.start >= 1 && opts.start <= 65535;
  return (
    <RibbonDialog
      title="Footnote and Endnote"
      close={close}
      submit={() => apply(false)}
      disabled={!valid}
      buttons={
        <button
          type="button"
          disabled={!valid || !body?.doc.notes?.some((n) => n.kind === kind)}
          onClick={() => apply(true)}
        >
          Convert {kind === 'foot' ? 'footnotes to endnotes' : 'endnotes to footnotes'}
        </button>
      }
    >
      <RibbonField label="Note type">
        <select value={kind} onChange={(e) => setKind(e.target.value as NoteKind)}>
          <option value="foot">Footnotes</option>
          <option value="end">Endnotes</option>
        </select>
      </RibbonField>
      <RibbonField label="Location">
        <select
          value={opts.placement}
          onChange={(e) => update({ placement: e.target.value as NoteOptions['placement'] })}
        >
          {kind === 'foot' ? (
            <>
              <option value="pageBottom">Bottom of page</option>
              <option value="beneathText">Below text</option>
            </>
          ) : (
            <>
              <option value="docEnd">End of document</option>
              <option value="sectEnd">End of section</option>
            </>
          )}
        </select>
      </RibbonField>
      <RibbonField label="Number format">
        <select
          value={opts.format}
          onChange={(e) => update({ format: e.target.value as NoteOptions['format'] })}
        >
          <option value="decimal">1, 2, 3</option>
          <option value="lowerLetter">a, b, c</option>
          <option value="lowerRoman">i, ii, iii</option>
          <option value="symbol">*, †, ‡</option>
        </select>
      </RibbonField>
      <RibbonField label="Start at">
        <input
          type="number"
          min={1}
          max={65535}
          value={opts.start || ''}
          onChange={(e) => update({ start: Number(e.target.value) })}
        />
      </RibbonField>
      <RibbonField label="Numbering">
        <select
          value={opts.restart}
          onChange={(e) => update({ restart: e.target.value as NoteOptions['restart'] })}
        >
          <option value="continuous">Continuous</option>
          <option value="eachSect">Restart each section</option>
          <option value="eachPage">Restart each page</option>
        </select>
      </RibbonField>
    </RibbonDialog>
  );
}
