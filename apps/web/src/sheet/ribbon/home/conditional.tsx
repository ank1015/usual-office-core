import type { ConditionalEffect, ConditionalRule, Range } from '@usual-office/core/sheets';
import { useRef, useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { intersect } from '../../sheetData.ts';
import { openPane, Tiles } from '../controls.tsx';
import { rangeText } from '../data/region.ts';
import { Icon } from '../Icon.tsx';
import type { MenuEntry } from '../menu.tsx';
import { Select } from '../Select.tsx';
import {
  cellValue,
  ConditionalRuleEditor,
  highlightEffect,
  OPERATORS,
  PERIODS,
  rankEffect,
  type RegisterClose,
  type RuleDraft,
  type RuleTab,
  startEffect,
} from './ConditionalRuleEditor.tsx';
import {
  BARS,
  BAR_FILLS,
  barName,
  BarPreview,
  barPreset,
  FormatPreview,
  ICON_GROUPS,
  ICON_SETS,
  IconPreview,
  iconPreset,
  SCALES,
  ScalePreview,
  scalePreset,
} from './conditionalVisuals.tsx';
import './conditional.css';

let lastTab: RuleTab = 'highlight';
let nextPane = 0;

function openConditionalPane(editor: Editor, effect?: ConditionalEffect) {
  let beforeClose: Parameters<RegisterClose>[0];
  const registerClose: RegisterClose = (handler) => {
    beforeClose = handler;
  };
  const initial = effect ? { effect, ranges: editor.ranges } : undefined;
  const key = ++nextPane;
  openPane({
    id: 'conditional-formatting',
    title: 'Conditional Formatting',
    onClose: (close) => (beforeClose ? beforeClose(close) : close()),
    render: () => (
      <ConditionalPane
        key={key}
        sheet={editor.sheet}
        initial={initial}
        registerClose={registerClose}
      />
    ),
  });
}

function ConditionalPane({
  sheet,
  initial,
  registerClose,
}: {
  sheet: string;
  initial: RuleDraft | undefined;
  registerClose: RegisterClose;
}) {
  const editor = useEditor();
  // A new sheet has its own rules and never receives another sheet's draft.
  return (
    <RulesOnSheet
      key={editor.sheet}
      initial={sheet === editor.sheet ? initial : undefined}
      registerClose={registerClose}
    />
  );
}

function newRule(editor: Editor) {
  return { effect: startEffect(lastTab), ranges: editor.ranges };
}

function setRule(editor: Editor, effect: ConditionalEffect) {
  lastTab =
    effect.type === 'dataBar' || effect.type === 'colorScale' || effect.type === 'icons'
      ? effect.type
      : lastTab;
  editor.apply({
    type: 'setConditionalRule',
    sheet: editor.sheet,
    rule: { id: crypto.randomUUID(), ranges: editor.ranges, effect },
  });
  editor.focusGrid();
}

export function openHighlightRules(editor: Editor) {
  openConditionalPane(editor, cellValue('greater'));
}

function describe({ effect }: ConditionalRule): string {
  switch (effect.type) {
    case 'cellValue': {
      const operator = OPERATORS.find(([id]) => id === effect.operator)?.[1] ?? effect.operator;
      return `Cell Value ${operator.toLowerCase()} ${effect.formulas.map((f) => f.replace(/^=/, '')).join(' and ')}`;
    }
    case 'condition':
      switch (effect.condition.type) {
        case 'customFormula':
          return `Formula ${effect.condition.formula}`;
        case 'textContains':
          return `Text contains “${effect.condition.value}”`;
        case 'isEmpty':
          return 'Blanks';
        case 'isNotEmpty':
          return 'No blanks';
        default:
          return 'Condition';
      }
    case 'dateOccurring':
      return PERIODS.find(([id]) => id === effect.period)?.[1] ?? 'Date occurring';
    case 'errors':
      return effect.errors ? 'Errors' : 'No errors';
    case 'duplicate':
      return effect.unique ? 'Unique Values' : 'Duplicate Values';
    case 'rank':
      return `${effect.bottom ? 'Bottom' : 'Top'} ${effect.count}${effect.percent ? '%' : ' Items'}`;
    case 'average': {
      const direction = effect.below ? 'below' : 'above';
      if (effect.equal) return `Equal or ${direction} average`;
      if (effect.stdDev) return `${effect.stdDev} std dev ${direction} average`;
      return effect.below ? 'Below Average' : 'Above Average';
    }
    case 'dataBar':
      return effect.gradient ? 'Gradient Data Bar' : 'Solid Data Bar';
    case 'colorScale':
      return `${effect.stops.length}-Color Scale`;
    case 'icons':
      return ICON_SETS.find(([id]) => id === effect.set)?.[1] ?? 'Icon Set';
  }
}

function RulePreview({ rule: { effect, border } }: { rule: ConditionalRule }) {
  switch (effect.type) {
    case 'dataBar':
      return <BarPreview color={effect.color} gradient={effect.gradient === true} />;
    case 'colorScale':
      return <ScalePreview colors={effect.stops.map((stop) => stop.color).toReversed()} />;
    case 'icons':
      return (
        <IconPreview
          set={effect.set}
          count={effect.thresholds.length + 1}
          reverse={effect.reverse}
        />
      );
    default:
      return <FormatPreview format={effect.format} border={border} />;
  }
}

function intersects(ranges: Range[], selection: Range[]) {
  return ranges.some((range) => selection.some((area) => intersect(range, area) !== undefined));
}

function RulesOnSheet({
  initial,
  registerClose,
}: {
  initial: RuleDraft | undefined;
  registerClose: RegisterClose;
}) {
  const editor = useEditor();
  const { sheet } = editor;
  const [draft, setDraft] = useState(initial);
  const [scope, setScope] = useState('selection');
  const drag = useRef<string>(null);
  const rules = editor.workbook.conditionalRules(sheet);
  const shown = rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => scope === 'sheet' || intersects(rule.ranges, editor.ranges));
  const move = (id: string, to: number) =>
    editor.apply({ type: 'moveConditionalRule', sheet, id, to });

  if (draft)
    return (
      <ConditionalRuleEditor
        draft={draft}
        registerClose={registerClose}
        onCancel={() => setDraft(undefined)}
        onFinish={(tab, ranges) => {
          lastTab = tab;
          if (!intersects(ranges, editor.ranges)) setScope('sheet');
          setDraft(undefined);
        }}
      />
    );

  return (
    <div className="cf-manager">
      <div className="cf-manage-toolbar">
        <label className="ribbon-field">
          <span>Manage Rules in</span>
          <Select value={scope} onChange={(e) => setScope(e.currentTarget.value)}>
            <option value="selection">Selection</option>
            <option value="sheet">This sheet</option>
          </Select>
        </label>
        <button
          type="button"
          className="x-pane-button"
          aria-label="New Rule"
          title="New Rule"
          onClick={() => setDraft(newRule(editor))}
        >
          <Icon icon="cf-new-rule" />
        </button>
      </div>
      {shown.length === 0 ? (
        <p className="x-pane-empty">
          {scope === 'sheet' ? 'No rules on this sheet.' : 'No rules in the selection.'}
        </p>
      ) : null}
      <ol className="cf-rule-list">
        {shown.map(({ rule, index }, i) => {
          const description = describe(rule);
          const up = shown[i - 1]?.index;
          const down = shown[i + 1]?.index;
          return (
            <li
              key={rule.id}
              draggable
              onDragStart={(e) => {
                drag.current = rule.id;
                e.dataTransfer.setData('text/plain', description);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => {
                drag.current = null;
              }}
              onDragOver={(e) => {
                if (drag.current && drag.current !== rule.id) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag.current && drag.current !== rule.id) move(drag.current, index);
                drag.current = null;
              }}
            >
              <button
                type="button"
                className="cf-rule-card"
                aria-label={`Edit rule: ${description}`}
                onClick={() =>
                  setDraft({
                    existing: rule,
                    effect: rule.effect,
                    ranges: rule.ranges,
                  })
                }
              >
                <span className="cf-rule-preview">
                  <RulePreview rule={rule} />
                </span>
                <span className="cf-rule-details">
                  <strong>{description}</strong>
                  <span>Applies to {rule.ranges.map(rangeText).join(', ')}</span>
                </span>
              </button>
              <div className="cf-rule-actions">
                <button
                  type="button"
                  className="x-pane-button"
                  aria-label="Move Up"
                  title="Move Up"
                  disabled={up === undefined}
                  onClick={() => {
                    if (up !== undefined) move(rule.id, up);
                  }}
                >
                  <Icon icon="chevron-up" size={16} />
                </button>
                <button
                  type="button"
                  className="x-pane-button"
                  aria-label="Move Down"
                  title="Move Down"
                  disabled={down === undefined}
                  onClick={() => {
                    if (down !== undefined) move(rule.id, down);
                  }}
                >
                  <Icon icon="chevron-down" size={16} />
                </button>
                <button
                  type="button"
                  className="x-pane-button"
                  aria-label="Delete Rule"
                  title="Delete Rule"
                  onClick={() =>
                    editor.apply({ type: 'removeConditionalRule', sheet, id: rule.id })
                  }
                >
                  <Icon icon="data:delete" size={16} />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function conditionalEntries(editor: Editor): MenuEntry[] {
  const { sheet } = editor;
  const edit = (effect: ConditionalEffect) => () => openConditionalPane(editor, effect);
  return [
    { type: 'heading', label: 'Conditional Formatting' },
    {
      label: 'Highlight Cell Rules',
      icon: 'cf-highlight',
      submenu: () => [
        { label: 'Greater Than...', icon: 'cf-greater', run: edit(cellValue('greater')) },
        { label: 'Less Than...', icon: 'cf-less', run: edit(cellValue('less')) },
        { label: 'Between...', icon: 'cf-between', run: edit(cellValue('between')) },
        { label: 'Equal To...', icon: 'cf-equal', run: edit(cellValue('equal')) },
        { label: 'Text that Contains...', icon: 'cf-text', run: edit(highlightEffect('text')) },
        {
          label: 'A Date Occurring...',
          icon: 'cf-date',
          run: edit(highlightEffect('dateOccurring')),
        },
        {
          label: 'Duplicate Values...',
          icon: 'cf-duplicate',
          run: edit(highlightEffect('duplicate')),
        },
        { label: 'Unique Values...', icon: 'cf-duplicate', run: edit(highlightEffect('unique')) },
        { label: 'Blanks...', run: edit(highlightEffect('isEmpty')) },
        { label: 'No Blanks...', run: edit(highlightEffect('isNotEmpty')) },
        { label: 'Errors...', run: edit(highlightEffect('errors')) },
        { label: 'No Errors...', run: edit(highlightEffect('noErrors')) },
      ],
    },
    {
      label: 'Top/Bottom Rules',
      icon: 'cf-top-bottom',
      submenu: () => [
        { label: 'Top 10 Items...', icon: 'cf-top', run: edit(rankEffect('top')) },
        { label: 'Top 10%...', icon: 'cf-top-percent', run: edit(rankEffect('top', true)) },
        { label: 'Bottom 10 Items...', icon: 'cf-bottom', run: edit(rankEffect('bottom')) },
        {
          label: 'Bottom 10%...',
          icon: 'cf-bottom-percent',
          run: edit(rankEffect('bottom', true)),
        },
        { label: 'Above Average...', icon: 'cf-above', run: edit(rankEffect('above')) },
        { label: 'Below Average...', icon: 'cf-below', run: edit(rankEffect('below')) },
        {
          label: 'Equal or Above Average...',
          icon: 'cf-above',
          run: edit(rankEffect('aboveOrEqual')),
        },
        {
          label: 'Equal or Below Average...',
          icon: 'cf-below',
          run: edit(rankEffect('belowOrEqual')),
        },
      ],
    },
    { type: 'divider' },
    {
      label: 'Data Bars',
      icon: 'cf-data-bars',
      submenu: () =>
        BAR_FILLS.flatMap(({ label, gradient }): MenuEntry[] => [
          { type: 'heading', label },
          {
            type: 'custom',
            label,
            render: () => (
              <Tiles
                label={label}
                items={Array.from(BARS)}
                columns={3}
                name={([name]) => barName(name, gradient)}
                onPick={([, color]) => setRule(editor, barPreset(color, gradient))}
                render={([, color]) => <BarPreview color={color} gradient={gradient} />}
              />
            ),
          },
        ]),
    },
    {
      label: 'Color Scales',
      icon: 'cf-color-scales',
      submenu: () => [
        {
          type: 'custom',
          label: 'Color Scales',
          render: () => (
            <Tiles
              label="Color Scales"
              items={SCALES}
              columns={4}
              name={([name]) => name}
              onPick={([, colors]) => setRule(editor, scalePreset(colors))}
              render={([, colors]) => <ScalePreview colors={colors} />}
            />
          ),
        },
      ],
    },
    {
      label: 'Icon Sets',
      icon: 'cf-icon-sets',
      submenu: () =>
        ICON_GROUPS.flatMap(([label, items]): MenuEntry[] => [
          { type: 'heading', label },
          {
            type: 'custom',
            label,
            render: () => (
              <Tiles
                label={label}
                items={items}
                columns={3}
                name={([, name]) => name}
                onPick={([set, , count]) => setRule(editor, iconPreset(set, count))}
                render={([set, , count]) => <IconPreview set={set} count={count} />}
              />
            ),
          },
        ]),
    },
    { type: 'divider' },
    {
      label: 'New Rule',
      icon: 'cf-new-rule',
      run: () => openConditionalPane(editor, startEffect(lastTab)),
    },
    {
      label: 'Clear Rules',
      icon: 'cf-clear',
      submenu: () => [
        {
          label: 'Clear Rules from Selected Cells',
          run: () => {
            editor.apply({ type: 'clearConditionalRules', sheet, ranges: editor.ranges });
            editor.focusGrid();
          },
        },
        {
          label: 'Clear Rules from Entire Sheet',
          run: () => {
            editor.apply({ type: 'clearConditionalRules', sheet });
            editor.focusGrid();
          },
        },
      ],
    },
    { label: 'Manage Rules', icon: 'cf-manage', run: () => openConditionalPane(editor) },
  ];
}
