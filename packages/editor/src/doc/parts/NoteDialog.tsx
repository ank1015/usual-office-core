import { Select } from '../../editor/ribbon/Select.tsx';
import type { NoteKind, NoteOptions, Op } from '@usual-office/core/docs';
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
        <Select
          label={'Note type'}
          value={kind}
          options={
            [
              { value: 'foot', label: 'Footnotes' },
              { value: 'end', label: 'Endnotes' },
            ] as const
          }
          onChange={setKind}
        />
      </RibbonField>
      <RibbonField label="Location">
        <Select
          label={'Location'}
          value={opts.placement}
          options={
            kind === 'foot'
              ? ([
                  { value: 'pageBottom', label: 'Bottom of page' },
                  { value: 'beneathText', label: 'Below text' },
                ] as const)
              : ([
                  { value: 'docEnd', label: 'End of document' },
                  { value: 'sectEnd', label: 'End of section' },
                ] as const)
          }
          onChange={(placement) => update({ placement })}
        />
      </RibbonField>
      <RibbonField label="Number format">
        <Select
          label={'Number format'}
          value={opts.format}
          options={
            [
              { value: 'decimal', label: '1, 2, 3' },
              { value: 'lowerLetter', label: 'a, b, c' },
              { value: 'lowerRoman', label: 'i, ii, iii' },
              { value: 'symbol', label: '*, †, ‡' },
            ] as const
          }
          onChange={(format) => update({ format })}
        />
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
        <Select
          label={'Numbering'}
          value={opts.restart}
          options={
            [
              { value: 'continuous', label: 'Continuous' },
              { value: 'eachSect', label: 'Restart each section' },
              { value: 'eachPage', label: 'Restart each page' },
            ] as const
          }
          onChange={(restart) => update({ restart })}
        />
      </RibbonField>
    </RibbonDialog>
  );
}
