import { Select } from '../editor/ribbon/Select.tsx';
import { useState } from 'react';
import type {
  DocBorderStyle,
  Paragraph,
  ParagraphChanges,
  TabAlignment,
  TabLeader,
  TabStop,
} from '@usual-office/core';
import {
  openDialog,
  RibbonDialog,
  RibbonField,
  type MenuEntry,
} from '../editor/ribbon/controls.tsx';
import { docView } from './docState.ts';
import { styleOf, stylesByName, shownParagraph } from './model.ts';
import {
  formatParagraphs,
  paragraphTarget,
  withStop,
  numberingValue,
  paragraphBorder,
  borderSettings,
  BORDER_OPTIONS,
  type BorderOption,
} from './paragraphCommands.ts';

type Close = { close: () => void };
function titledChoices<V extends string>(values: readonly V[]) {
  return values.map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) }));
}
function Quantity({
  label,
  value,
  onChange,
  min,
  unit,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  unit?: string;
}) {
  return (
    <RibbonField label={label}>
      <input
        type="number"
        aria-label={label}
        step="any"
        min={min}
        value={Number.isFinite(value) ? Number(value.toFixed(5)) : ''}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
      {unit}
    </RibbonField>
  );
}
export function Tabs({
  p,
  interval,
  allowDefault = true,
  close,
  save,
}: Close & {
  p: Paragraph;
  interval: number;
  allowDefault?: boolean;
  save: (stops: TabStop[], interval: number) => void;
}) {
  const [stops, setStops] = useState(p.tabStops ?? []);
  const [pos, setPos] = useState(0.5),
    [step, setStep] = useState(interval / 72);
  const [alignment, setAlign] = useState<TabAlignment>('left'),
    [leader, setLeader] = useState<TabLeader>('none');
  const position = pos * 72;
  return (
    <RibbonDialog
      title="Tabs"
      action="OK"
      close={close}
      disabled={!(step > 0)}
      submit={() => save(stops, step * 72)}
    >
      <Quantity label="Tab stop position" unit="in" value={pos} onChange={setPos} />
      <RibbonField label="Tab stops">
        <Select
          label="Tab stops"
          value={String(position)}
          disabled={!stops.length}
          placeholder={stops.length ? 'Select a tab stop' : 'No tab stops'}
          options={stops.map((s) => ({
            value: String(s.position),
            label: `${s.position / 72}″ · ${s.alignment}`,
          }))}
          onChange={(value) => {
            const stop = stops.find((s) => s.position === Number(value));
            if (stop) {
              setPos(stop.position / 72);
              setAlign(stop.alignment);
              setLeader(stop.leader);
            }
          }}
        />
      </RibbonField>
      <RibbonField label="Alignment">
        <Select
          label="Alignment"
          value={alignment}
          options={titledChoices(['left', 'center', 'right', 'decimal', 'bar'] as const)}
          onChange={setAlign}
        />
      </RibbonField>
      <RibbonField label="Leader">
        <Select
          label="Leader"
          value={leader}
          options={
            [
              { value: 'none', label: 'None' },
              { value: 'dot', label: 'Dots' },
              { value: 'hyphen', label: 'Dashes' },
              { value: 'underscore', label: 'Underline' },
            ] as const
          }
          onChange={setLeader}
        />
      </RibbonField>
      <div className="doc-para-buttons">
        <button
          type="button"
          disabled={!Number.isFinite(pos)}
          onClick={() => setStops(withStop(stops, { position, alignment, leader }))}
        >
          Set
        </button>
        <button
          type="button"
          onClick={() => setStops(stops.filter((s) => s.position !== position))}
        >
          Clear
        </button>
        <button type="button" onClick={() => setStops([])}>
          Clear All
        </button>
      </div>
      {allowDefault && (
        <Quantity label="Default tab stops" unit="in" value={step} min={0.01} onChange={setStep} />
      )}
    </RibbonDialog>
  );
}

export function ParagraphDialog({
  p,
  close,
  save,
}: Close & { p: Paragraph; save?: (patch: ParagraphChanges) => void }) {
  const shown = shownParagraph(styleOf(stylesByName(docView().styles), p), p);
  const [patch, setPatch] = useState<ParagraphChanges>({});
  const [section, setSection] = useState('Indents and Spacing');
  const [special, setSpecial] = useState(
    shown.indentFirst < 0 ? 'Hanging' : shown.indentFirst > 0 ? 'First line' : 'None',
  );
  const [by, setBy] = useState(Math.abs(shown.indentFirst) || 36);
  const [line, setLine] = useState(
    p.lineRule === 'exact'
      ? 'Exactly'
      : p.lineRule === 'atLeast'
        ? 'At least'
        : ({ 1: 'Single', 1.5: '1.5 lines', 2: 'Double' }[shown.lineSpacing] ?? 'Multiple'),
  );
  const original = paragraphTarget()?.index.doc.page.defaultTabStop ?? 36;
  const [step, setStep] = useState(original);
  const update = (v: ParagraphChanges) => setPatch((prev) => ({ ...prev, ...v }));
  const settings = { ...shown, ...p, ...patch };
  const specialChange = (kind: string, amount: number) => {
    setSpecial(kind);
    setBy(amount);
    update({ indentFirst: kind === 'None' ? 0 : kind === 'Hanging' ? -amount : amount });
  };
  const lineChange = (kind: string) => {
    setLine(kind);
    update({
      lineRule: kind === 'Exactly' ? 'exact' : kind === 'At least' ? 'atLeast' : null,
      lineSpacing:
        kind === 'Single'
          ? 1
          : kind === 'Double'
            ? 2
            : kind === '1.5 lines'
              ? 1.5
              : kind === 'Multiple'
                ? 1.15
                : 12,
    });
  };
  if (section === 'Tabs')
    return (
      <Tabs
        p={{ ...p, tabStops: patch.tabStops ?? p.tabStops ?? [] }}
        interval={step}
        allowDefault={!save}
        close={() => setSection('Indents and Spacing')}
        save={(stops, value) => {
          update({ tabStops: stops });
          setStep(value);
          setSection('Indents and Spacing');
        }}
      />
    );
  const flag = (
    key: 'keepNext' | 'keepLines' | 'widowControl' | 'pageBreakBefore' | 'contextualSpacing',
    label: string,
  ) => (
    <label className="x-check">
      <input
        type="checkbox"
        checked={settings[key] ?? key === 'widowControl'}
        onChange={(e) => update({ [key]: e.target.checked })}
      />
      {label}
    </label>
  );
  return (
    <RibbonDialog
      title="Paragraph"
      className="doc-paragraph-dialog"
      action="OK"
      close={close}
      disabled={
        Object.values(patch).some((v) => typeof v === 'number' && !Number.isFinite(v)) ||
        (patch.lineSpacing ?? 1) <= 0 ||
        (patch.spaceBefore ?? 0) < 0 ||
        (patch.spaceAfter ?? 0) < 0 ||
        by < 0
      }
      submit={() => {
        if (save) save(patch);
        else
          formatParagraphs(
            patch,
            step === original ? [] : [{ type: 'setDocPage', defaultTabStop: step }],
          );
        close();
      }}
      buttons={
        <button type="button" onClick={() => setSection('Tabs')}>
          Tabs…
        </button>
      }
    >
      <div role="tablist" aria-label="Paragraph settings">
        {['Indents and Spacing', 'Line and Page Breaks'].map((v) => (
          <button
            type="button"
            role="tab"
            key={v}
            aria-selected={section === v}
            onClick={() => setSection(v)}
          >
            {v}
          </button>
        ))}
      </div>
      {section === 'Indents and Spacing' ? (
        <>
          <RibbonField label="Alignment">
            <Select
              label="Alignment"
              value={settings.align ?? 'left'}
              options={titledChoices(['left', 'center', 'right', 'justify'] as const)}
              onChange={(align) => update({ align })}
            />
          </RibbonField>
          <fieldset>
            <legend>Indentation</legend>
            {(['indentLeft', 'indentRight'] as const).map((key, i) => (
              <Quantity
                key={key}
                label={i ? 'Right' : 'Left'}
                unit="in"
                value={(settings[key] ?? 0) / 72}
                onChange={(v) => update({ [key]: v * 72 })}
              />
            ))}
            <RibbonField label="Special">
              <Select
                label="Special"
                value={special}
                options={['None', 'First line', 'Hanging']}
                onChange={(value) => specialChange(value, by)}
              />
            </RibbonField>
            {special !== 'None' && (
              <Quantity
                label="By"
                unit="in"
                min={0}
                value={by / 72}
                onChange={(v) => specialChange(special, v * 72)}
              />
            )}
          </fieldset>
          <fieldset>
            <legend>Spacing</legend>
            {(['spaceBefore', 'spaceAfter'] as const).map((key, i) => (
              <Quantity
                key={key}
                label={i ? 'After' : 'Before'}
                unit="pt"
                min={0}
                value={settings[key] ?? 0}
                onChange={(v) => update({ [key]: v })}
              />
            ))}
            <RibbonField label="Line spacing">
              <Select
                label="Line spacing"
                value={line}
                options={['Single', '1.5 lines', 'Double', 'At least', 'Exactly', 'Multiple']}
                onChange={lineChange}
              />
            </RibbonField>
            {['At least', 'Exactly', 'Multiple'].includes(line) && (
              <Quantity
                label="At"
                unit={line === 'Multiple' ? '' : 'pt'}
                min={0.01}
                value={settings.lineSpacing ?? 1}
                onChange={(v) => update({ lineSpacing: v })}
              />
            )}
            {flag('contextualSpacing', "Don't add space between paragraphs of the same style")}
          </fieldset>
        </>
      ) : (
        <fieldset>
          <legend>Pagination</legend>
          {flag('widowControl', 'Widow/Orphan control')}
          {flag('keepNext', 'Keep with next')}
          {flag('keepLines', 'Keep lines together')}
          {flag('pageBreakBefore', 'Page break before')}
        </fieldset>
      )}
    </RibbonDialog>
  );
}

export function openParagraph() {
  const t = paragraphTarget();
  if (t) openDialog((close) => <ParagraphDialog p={t.first} close={close} />);
}
function NumberValue({ close }: Close) {
  const [value, setValue] = useState(() => paragraphTarget()?.first.numbering?.values?.at(-1) ?? 1),
    [resume, setResume] = useState(false);
  return (
    <RibbonDialog
      title="Set Numbering Value"
      action="OK"
      close={close}
      disabled={!resume && (!Number.isInteger(value) || value < 0 || value > 32767)}
      submit={() => {
        numberingValue(resume ? 'continue' : value);
        close();
      }}
    >
      {['Start new list', 'Continue from previous list'].map((v, i) => (
        <label key={v}>
          <input type="radio" checked={resume === !!i} onChange={() => setResume(!!i)} />
          {v}
        </label>
      ))}
      {!resume && <Quantity label="Set value to" min={0} value={value} onChange={setValue} />}
    </RibbonDialog>
  );
}
export function numberCommands(): MenuEntry[] {
  const t = paragraphTarget(),
    disabled = t?.first.list?.kind !== 'number';
  return [
    { label: 'Restart at 1', disabled, run: () => numberingValue(1) },
    {
      label: 'Continue Numbering',
      disabled:
        disabled ||
        !t?.index.paragraphs
          .slice(0, t.index.indexOf(t.first.id))
          .some((p) => p.list?.kind === 'number'),
      run: () => numberingValue('continue'),
    },
    {
      label: 'Set Numbering Value…',
      disabled,
      run: () => openDialog((close) => <NumberValue close={close} />),
    },
  ];
}
export function DefineBullet({ close, save }: Close & { save: (s: string) => void }) {
  const [symbol, setSymbol] = useState('•');
  return (
    <RibbonDialog
      title="Define New Bullet"
      close={close}
      action="OK"
      disabled={Array.from(symbol.trim()).length !== 1}
      submit={() => {
        save(symbol.trim());
        close();
      }}
    >
      <RibbonField label="Symbol">
        <input value={symbol} onChange={(e) => setSymbol(e.target.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}
export function Borders({
  close,
  paragraph,
  save,
}: Close & { paragraph?: Paragraph; save?: (value: ParagraphChanges) => void }) {
  const p = paragraph ?? paragraphTarget()?.first;
  const current = p?.borders?.bottom ?? p?.borders?.top ?? p?.borders?.left ?? p?.borders?.right;
  const [side, setSide] = useState<BorderOption>('Bottom Border'),
    [style, setStyle] = useState<DocBorderStyle>(current?.style ?? 'single'),
    [color, setColor] = useState(current?.color ?? '#000000'),
    [width, setWidth] = useState(current?.width ?? 0.5),
    [fill, setFill] = useState<string | null | undefined>(undefined);
  return (
    <RibbonDialog
      title="Borders and Shading"
      action="OK"
      close={close}
      disabled={!(width > 0)}
      submit={() => {
        const edge = { style, color, width, offset: current?.offset ?? 0 };
        if (save && p) save(borderSettings(p, side, edge, fill, 0, 1));
        else paragraphBorder(side, edge, fill);
        close();
      }}
    >
      <RibbonField label="Setting">
        <Select label="Setting" value={side} options={BORDER_OPTIONS} onChange={setSide} />
      </RibbonField>
      <RibbonField label="Style">
        <Select
          label="Style"
          value={style}
          options={titledChoices(['single', 'double', 'dotted', 'dashed'] as const)}
          onChange={setStyle}
        />
      </RibbonField>
      <RibbonField label="Color">
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
      </RibbonField>
      <Quantity label="Width" unit="pt" value={width} min={0.25} onChange={setWidth} />
      <RibbonField label="Shading">
        <input
          type="color"
          value={fill ?? p?.shading ?? '#ffffff'}
          onChange={(e) => setFill(e.target.value)}
        />
      </RibbonField>
    </RibbonDialog>
  );
}
export function bordersMenu(): MenuEntry[] {
  return [
    ...BORDER_OPTIONS.map((label) => ({ label, run: () => paragraphBorder(label) })),
    { label: 'Borders and Shading…', run: () => openDialog((close) => <Borders close={close} />) },
  ];
}
