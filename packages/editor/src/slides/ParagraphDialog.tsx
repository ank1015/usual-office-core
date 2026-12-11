// The Paragraph dialog (SLIDES-RIBBON-002): More Paragraph Options › Paragraph Options and Line
// Spacing Options..., as PowerPoint for the web has it: General, Indentation and Spacing.
import type { ParaSet } from '@usual-office/core/slides';
import { useState } from 'react';

import { openDialog, RibbonDialog } from '../editor/ribbon/controls.tsx';
import { formatParagraphs, textTargets } from './commands.ts';
import { PX_PER_INCH } from './shapeCommands.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';

const ALIGNMENTS: [string, string][] = [
  ['l', 'Left'],
  ['ctr', 'Centered'],
  ['r', 'Right'],
  ['just', 'Justified'],
  ['dist', 'Distributed'],
];
const LINE_RULES = ['Single', '1.5 lines', 'Double', 'Exactly', 'Multiple'] as const;
type LineRule = (typeof LINE_RULES)[number];

const inches = (px: number) => `${Math.round((px / PX_PER_INCH) * 100) / 100}"`;
const num = (text: string) => Number.parseFloat(text.replace(/["a-z\s]/gi, ''));

function ParagraphDialog({
  book,
  view,
  close,
}: {
  book: SlidesBook;
  view: SlidesView;
  close: () => void;
}) {
  const at = textTargets(book, view)[0];
  let p;
  try {
    p = at ? book.deck.textFormat(at.id, at.from, at.to).paragraph : undefined;
  } catch {
    p = undefined;
  }
  const indent = p?.indent ?? 0;
  const lines = p?.lineSpacing?.lines;
  const rule0: LineRule =
    p?.lineSpacing?.points !== undefined
      ? 'Exactly'
      : lines === undefined || lines === 1
        ? 'Single'
        : lines === 1.5
          ? '1.5 lines'
          : lines === 2
            ? 'Double'
            : 'Multiple';
  const [align, setAlign] = useState(p?.align ?? 'l');
  const [before, setBefore] = useState(inches(p?.marginLeft ?? 0));
  const [special, setSpecial] = useState(indent > 0 ? 'first' : indent < 0 ? 'hanging' : 'none');
  const [by, setBy] = useState(inches(Math.abs(indent)));
  const [spaceBefore, setSpaceBefore] = useState(`${p?.spaceBefore?.points ?? 0} pt`);
  const [spaceAfter, setSpaceAfter] = useState(`${p?.spaceAfter?.points ?? 0} pt`);
  const [rule, setRule] = useState<LineRule>(rule0);
  const [atValue, setAtValue] = useState(
    rule0 === 'Exactly' ? `${p?.lineSpacing?.points ?? 0} pt` : String(lines ?? 1),
  );
  const submit = () => {
    const set: ParaSet = { align };
    const left = num(before) * PX_PER_INCH;
    const step = num(by) * PX_PER_INCH;
    if (Number.isFinite(left) && Number.isFinite(step)) {
      const first = special === 'first' ? step : special === 'hanging' ? -step : 0;
      set.marginLeft = left;
      set.indent = first;
    }
    const b = num(spaceBefore);
    const a = num(spaceAfter);
    if (Number.isFinite(b)) set.spaceBefore = { points: b };
    if (Number.isFinite(a)) set.spaceAfter = { points: a };
    const v = num(atValue);
    if (rule === 'Single') set.lineSpacing = { percent: 1 };
    else if (rule === '1.5 lines') set.lineSpacing = { percent: 1.5 };
    else if (rule === 'Double') set.lineSpacing = { percent: 2 };
    else if (Number.isFinite(v) && v > 0)
      set.lineSpacing = rule === 'Exactly' ? { points: v } : { percent: v };
    formatParagraphs(book, view, set);
    close();
  };
  return (
    <RibbonDialog title="Paragraph" close={close} submit={submit} className="sl-paragraph-dialog">
      <div className="ribbon-dialog-fields sl-paragraph-fields">
        <h3>General</h3>
        <label className="sl-dialog-row">
          <span>Alignment:</span>
          <select value={align} onChange={(e) => setAlign(e.currentTarget.value)}>
            {ALIGNMENTS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <h3>Indentation</h3>
        <label className="sl-dialog-row">
          <span>Before text:</span>
          <input value={before} onChange={(e) => setBefore(e.currentTarget.value)} />
        </label>
        <label className="sl-dialog-row">
          <span>Special:</span>
          <select value={special} onChange={(e) => setSpecial(e.currentTarget.value)}>
            <option value="none">(none)</option>
            <option value="first">First line</option>
            <option value="hanging">Hanging</option>
          </select>
        </label>
        <label className="sl-dialog-row">
          <span>By:</span>
          <input
            value={by}
            disabled={special === 'none'}
            onChange={(e) => setBy(e.currentTarget.value)}
          />
        </label>
        <h3>Spacing</h3>
        <label className="sl-dialog-row">
          <span>Before:</span>
          <input value={spaceBefore} onChange={(e) => setSpaceBefore(e.currentTarget.value)} />
        </label>
        <label className="sl-dialog-row">
          <span>After:</span>
          <input value={spaceAfter} onChange={(e) => setSpaceAfter(e.currentTarget.value)} />
        </label>
        <label className="sl-dialog-row">
          <span>Line spacing:</span>
          <select
            value={rule}
            onChange={(e) => {
              const next = e.currentTarget.value as LineRule;
              setRule(next);
              if (next === 'Exactly') setAtValue('18 pt');
              else if (next === 'Multiple') setAtValue('1');
            }}
          >
            {LINE_RULES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label className="sl-dialog-row">
          <span>At:</span>
          <input
            value={atValue}
            disabled={rule !== 'Exactly' && rule !== 'Multiple'}
            onChange={(e) => setAtValue(e.currentTarget.value)}
          />
        </label>
      </div>
    </RibbonDialog>
  );
}

export function openParagraph(book: SlidesBook, view: SlidesView): void {
  openDialog((close) => <ParagraphDialog book={book} view={view} close={close} />, view.editor);
}
