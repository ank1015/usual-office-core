import type { DocStyle } from '@usual-office/core';
import { useMemo, useState } from 'react';

import { Group } from '../editor/ribbon/controls.tsx';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { docView } from './docState.ts';
import { setParagraphMeasure } from './edits.ts';
import {
  type DocIndex,
  type DocSelection,
  shownParagraph,
  styleOf,
  stylesByName,
} from './model.ts';
import { MAX_MEASURE, measurePoints } from './measurements.ts';
import { inchText } from './pageSetup.ts';
import { POINTS_PER_INCH } from './pages.ts';

// On the one-row ribbon, an icon names each field, as Word's simplified ribbon does.
const INDENT = [
  { label: 'Left', title: 'Indent Left', icon: 'indent-increase', key: 'indentLeft' },
  { label: 'Right', title: 'Indent Right', icon: 'indent-increase', key: 'indentRight' },
] as const;
const SPACING = [
  { label: 'Before', title: 'Spacing Before', icon: 'doc:space-before', key: 'spaceBefore' },
  { label: 'After', title: 'Spacing After', icon: 'doc:space-after', key: 'spaceAfter' },
] as const;

type Field = (typeof INDENT)[number] | (typeof SPACING)[number];

export function LayoutParagraph({
  documentId,
  index,
  selection,
  styles,
  focusEditor,
}: {
  documentId: string;
  index: DocIndex | undefined;
  selection: DocSelection | undefined;
  styles: readonly DocStyle[];
  focusEditor: () => void;
}) {
  const [error, setError] = useState('');
  const byName = useMemo(() => stylesByName(styles), [styles]);
  const shown = useMemo(() => {
    if (selection === undefined || index === undefined) return [];
    const { start, end } = index.ordered(selection);
    return index.between(start, end).map((p) => shownParagraph(styleOf(byName, p), p));
  }, [index, selection, byName]);

  function commit(key: Field['key'], points: number) {
    const view = docView();
    if (view.documentId !== documentId) return;
    const finder = view.finder;
    const current = finder?.current();
    const at = finder?.selection();
    if (finder === undefined || current === undefined || at === undefined) return;
    const edit = setParagraphMeasure(current, byName, at, key, points);
    if (edit !== undefined) finder.perform(edit);
  }

  function box({ label, title, icon, key }: Field, unit: 'in' | 'pt') {
    const value = shown[0]?.[key];
    return (
      <ParagraphSpinBox
        key={key}
        label={label}
        title={title}
        icon={icon}
        mirrored={key === 'indentRight'}
        unit={unit}
        points={shown.every((paragraph) => paragraph[key] === value) ? value : undefined}
        onCommit={(points) => commit(key, points)}
        onError={setError}
        keepSelection={() => docView().finder?.selection()}
        focusEditor={focusEditor}
        disabled={shown.length === 0}
      />
    );
  }

  return (
    <Group name="Paragraph">
      <div className="doc-layout-paragraph" role="group" aria-label="Indent">
        {INDENT.map((field) => box(field, 'in'))}
      </div>
      <div className="doc-layout-paragraph" role="group" aria-label="Spacing">
        {SPACING.map((field) => box(field, 'pt'))}
      </div>
      {error && (
        <p role="alert" className="doc-layout-error">
          {error}
        </p>
      )}
    </Group>
  );
}

function ParagraphSpinBox({
  label,
  title,
  icon,
  mirrored,
  unit,
  points,
  disabled,
  onCommit,
  onError,
  keepSelection,
  focusEditor,
}: {
  label: string;
  title: string;
  icon: string;
  mirrored: boolean;
  unit: 'in' | 'pt';
  points: number | undefined;
  disabled: boolean;
  onCommit: (points: number) => void;
  onError: (message: string) => void;
  keepSelection: () => void;
  focusEditor: () => void;
}) {
  const [draft, setDraft] = useState<string>();
  const inInches = unit === 'in';
  const minimum = inInches ? -MAX_MEASURE : 0;
  const step = inInches ? POINTS_PER_INCH / 10 : 6;
  const value =
    points === undefined ? '' : inInches ? inchText(points, 4) : String(Number(points.toFixed(2)));

  function commit(text: string) {
    setDraft(undefined);
    if (text.trim() === '') return;
    const next = measurePoints(text, unit);
    if (next === undefined) {
      onError('This is not a valid measurement.');
    } else if (next < minimum || next > MAX_MEASURE) {
      onError(
        inInches
          ? 'The measurement must be between -22" and 22".'
          : 'The measurement must be between 0 pt and 1584 pt.',
      );
    } else {
      onError('');
      onCommit(next);
    }
  }

  function spin(direction: 1 | -1) {
    const from = (draft === undefined ? points : measurePoints(draft, unit)) ?? points ?? 0;
    const next = Number((from + direction * step).toFixed(6));
    setDraft(undefined);
    onError('');
    onCommit(Math.min(MAX_MEASURE, Math.max(minimum, next)));
  }

  return (
    <div className="doc-layout-measure" title={title}>
      <label>
        <span className="doc-layout-icon" data-mirrored={mirrored || undefined}>
          <Icon icon={icon} size={16} />
        </span>
        <span className="doc-layout-number">
          <input
            aria-label={label}
            data-focusable={!disabled || undefined}
            type="text"
            role="spinbutton"
            aria-valuemin={inInches ? -22 : 0}
            aria-valuemax={inInches ? 22 : MAX_MEASURE}
            aria-valuenow={value === '' ? undefined : Number(value)}
            aria-valuetext={value === '' ? undefined : value + ' ' + unit}
            disabled={disabled}
            value={draft ?? value}
            onPointerDown={keepSelection}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => {
              onError('');
              setDraft(event.currentTarget.value);
            }}
            onBlur={() => {
              if (draft !== undefined) commit(draft);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.stopPropagation();
                event.preventDefault();
                spin(event.key === 'ArrowUp' ? 1 : -1);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
                focusEditor();
              } else if (event.key === 'Escape' && draft !== undefined) {
                event.stopPropagation();
                setDraft(undefined);
              } else if (event.key === 'Tab') {
                event.stopPropagation();
              }
            }}
          />
          <span aria-hidden="true">
            {draft !== undefined || value === '' ? '' : inInches ? '″' : 'pt'}
          </span>
        </span>
      </label>
      <span className="doc-layout-stepper">
        {([1, -1] as const).map((direction) => (
          <button
            key={direction}
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label={`${direction === 1 ? 'Increase' : 'Decrease'} ${label.toLowerCase()}`}
            onPointerDown={(event) => {
              event.preventDefault();
              keepSelection();
            }}
            onClick={() => spin(direction)}
          >
            <span aria-hidden="true" data-up={direction === 1} />
          </button>
        ))}
      </span>
    </div>
  );
}
