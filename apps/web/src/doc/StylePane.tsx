import { Select } from '../editor/ribbon/Select.tsx';
import { useObjectMenu, ObjectMenu } from '../editor/ribbon/insert/ObjectMenu.tsx';
import { useState } from 'react';
import type { DocStyle, NamedStyle, NumberingFormat, ParagraphChanges } from '@usual-office/core';
import { openDialog, RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { openPane } from '../editor/ribbon/hosts.tsx';
import { fontStack } from '../editor/fonts.ts';
import { docView, useDocView } from './docState.ts';
import { listedStyles, showStylePreview, type StyleFilter } from './styleSelection.ts';
import { FontDialog } from './ShortcutDialogs.tsx';
import { setCharacterStyle, withPending } from './edits.ts';
import { setDocView } from './docState.ts';
import { paragraphTarget } from './paragraphCommands.ts';
import { Borders, ParagraphDialog, Tabs } from './ParagraphDialogs.tsx';
import {
  marksAt,
  shownMarks,
  styleOf,
  stylesByName,
  styledParagraph,
  shownParagraph,
} from './model.ts';
import { NUMBER_FORMATS, numberLabel } from './lists.ts';

function definition(key: string): NamedStyle {
  const view = docView();
  const existing = view.body?.doc.styles?.[key];
  if (existing) return existing;
  const s = view.styles.find((style) => style.name === key);
  if (!s) return { name: key, basedOn: 'Normal' };
  return {
    name: s.name,
    ...(s.name !== 'Normal' && !s.character && { basedOn: 'Normal' }),
    ...(s.next && { next: s.next }),
    ...(s.character && { character: true }),
    recommended: true,
    ...(s.letterSpacing !== undefined && { letterSpacing: s.letterSpacing }),
    ...(/^Heading [1-9]$/.test(key) && { outlineLevel: Number(key.slice(-1)) - 1 }),
    run: {
      ...s.run,
      font: s.font,
      size: s.size,
      color: s.color,
      ...(s.bold !== undefined && { bold: s.bold }),
      ...(s.italic !== undefined && { italic: s.italic }),
      ...(s.underline !== undefined && { underline: s.underline }),
    },
    paragraph: {
      ...s.settings,
      spaceBefore: s.spaceBefore,
      spaceAfter: s.spaceAfter,
      lineSpacing: s.lineSpacing,
      ...(s.align && { align: s.align }),
      ...(s.indentLeft !== undefined && { indentLeft: s.indentLeft }),
      ...(s.indentRight !== undefined && { indentRight: s.indentRight }),
    },
  };
}
function fromSelection(style: NamedStyle): NamedStyle {
  const t = paragraphTarget();
  if (!t) return style;
  const p = t.index.paragraph(t.selection.focus.paragraph) ?? t.first;
  const look = styleOf(stylesByName(docView().styles), p);
  const formatting = shownMarks(look, marksAt(p, t.selection.focus.at));
  const { list, ...settings } = shownParagraph(look, p);
  const effective = styledParagraph(look, p);
  return {
    ...style,
    run: { ...style.run, ...formatting },
    ...(style.character
      ? {}
      : {
          paragraph: {
            ...style.paragraph,
            ...settings,
            ...(list && { list }),
            ...(effective.tabStops && { tabStops: effective.tabStops }),
            ...(effective.lineRule && { lineRule: effective.lineRule }),
            ...(effective.borders && { borders: effective.borders }),
            ...(effective.numbering && { numbering: effective.numbering }),
          },
        }),
  };
}
export function updateStyle(key: string) {
  const t = paragraphTarget();
  t?.perform([{ type: 'setStyle', key, definition: fromSelection(definition(key)) }]);
}
export function openStyleEditor(key: string | undefined) {
  const t = paragraphTarget();
  if (!t) return;
  openDialog((close) => <StyleEditor styleKey={key} close={close} />);
}
const options = (arr: readonly DocStyle[]) =>
  arr.map((b) => ({ value: b.name, label: b.displayName ?? b.name }));

function StyleEditor({ styleKey, close }: { styleKey: string | undefined; close: () => void }) {
  const view = useDocView();
  const target = paragraphTarget();
  const [key] = useState(() => styleKey ?? 'Style' + crypto.randomUUID().replaceAll('-', ''));
  const [s, set] = useState<NamedStyle>(() =>
    styleKey
      ? definition(styleKey)
      : fromSelection({ name: '', basedOn: target?.first.style ?? 'Normal', recommended: true }),
  );
  const [format, setFormat] = useState('');
  const [original, setOriginal] = useState(s);
  const patch = (values: Partial<NamedStyle>) => set((prev) => ({ ...prev, ...values }));
  const para = (value: ParagraphChanges) =>
    set((prev) => {
      const inherited = view.styles.find((candidate) => candidate.name === prev.basedOn)?.settings
        ?.tabStops;
      const stops = value.tabStops;
      const cleared =
        stops &&
        [
          ...new Set([...(prev.clearedTabs ?? []), ...(inherited ?? []).map((t) => t.position)]),
        ].filter((pos) => !stops.some((t) => t.position === pos));
      return {
        ...prev,
        ...(cleared && { clearedTabs: cleared }),
        paragraph: { ...prev.paragraph, ...value },
      };
    });
  const run = (value: NamedStyle['run']) =>
    set((prev) => ({ ...prev, run: { ...prev.run, ...value } }));
  const base = view.styles.find((b) => b.name === s.basedOn);
  const p = styledParagraph(
    base ?? styleOf(stylesByName(view.styles), { style: 'Normal', id: '' }),
    {
      id: '',
      style: s.basedOn ?? 'Normal',
      ...Object.fromEntries(Object.entries(s.paragraph ?? {}).filter(([, v]) => v != null)),
    },
  );
  const back = () => setFormat('');
  const cancelFormat = () => {
    set(original);
    back();
  };
  const fontFields = (
    <>
      <RibbonField label="Font">
        <input
          value={s.run?.font ?? base?.font ?? 'Calibri'}
          onChange={(e) => run({ font: e.target.value })}
        />
      </RibbonField>
      <RibbonField label="Size">
        <input
          type="number"
          min="1"
          max="1638"
          step=".5"
          value={s.run?.size ?? base?.size ?? 11}
          onChange={(e) => run({ size: e.target.valueAsNumber })}
        />
      </RibbonField>
      <RibbonField label="Font color">
        <input
          type="color"
          value={s.run?.color ?? base?.color ?? '#000000'}
          onChange={(e) => run({ color: e.target.value.toUpperCase() })}
        />
      </RibbonField>
      <div className="doc-style-toggles">
        {(['bold', 'italic', 'underline'] as const).map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={s.run?.[k] ?? base?.[k] ?? false}
              onChange={(e) => run({ [k]: e.target.checked })}
            />
            {k[0]?.toUpperCase()}
            {k.slice(1)}
          </label>
        ))}
      </div>
    </>
  );
  if (format === 'Paragraph') return <ParagraphDialog p={p} close={back} save={para} />;
  if (format === 'Borders') return <Borders paragraph={p} save={para} close={back} />;
  if (format === 'Tabs')
    return (
      <Tabs
        p={p}
        allowDefault={false}
        interval={view.body?.doc.page.defaultTabStop ?? 36}
        close={back}
        save={(stops) => {
          para({ tabStops: stops });
          back();
        }}
      />
    );
  if (format === 'Numbering')
    return (
      <RibbonDialog title="Numbering" close={cancelFormat} action="OK" submit={back}>
        <RibbonField label="Number format">
          <Select
            label="Number format"
            options={[
              { value: '', label: 'None' },
              { value: 'bullet', label: 'Bullets' },
              ...NUMBER_FORMATS.map((f) => ({ value: f, label: numberLabel(f, 1) })),
            ]}
            value={
              s.paragraph?.list?.kind === 'number'
                ? (s.paragraph.list.format ?? '1.')
                : (s.paragraph?.list?.kind ?? '')
            }
            onChange={(value) =>
              para({
                list:
                  value === 'bullet'
                    ? { kind: 'bullet', level: 0 }
                    : value
                      ? { kind: 'number', level: 0, format: value as NumberingFormat }
                      : null,
                numbering: null,
              })
            }
          />
        </RibbonField>
      </RibbonDialog>
    );
  if (format === 'Font')
    return (
      <FontDialog
        initial={shownMarks(base ?? styleOf(stylesByName(view.styles), p), withPending({}, s.run))}
        apply={run}
        close={back}
      />
    );
  const bases = view.styles.filter((b) => {
    if (!!b.character !== !!s.character) return false;
    const visited = new Set([key]);
    let id: string | undefined = b.name;
    while (id) {
      if (visited.has(id)) return false;
      visited.add(id);
      id = view.body?.doc.styles?.[id]?.basedOn;
    }
    return true;
  });
  return (
    <RibbonDialog
      title={styleKey ? 'Modify Style' : 'Create a Style'}
      action="OK"
      close={close}
      disabled={
        !s.name.trim() ||
        view.styles.some(
          (b) =>
            b.name !== key &&
            (b.displayName ?? b.name).toLowerCase() === s.name.trim().toLowerCase(),
        )
      }
      submit={() => {
        if (!target) return;
        const characterEdit =
          !styleKey && s.character
            ? setCharacterStyle(
                target.index,
                stylesByName(view.styles),
                target.selection,
                view.pending?.marks,
                key,
              )
            : undefined;
        const saved = target.perform([
          { type: 'setStyle', key, definition: { ...s, name: s.name.trim() } },
          ...(characterEdit && 'edit' in characterEdit
            ? (characterEdit.edit?.ops ?? [])
            : !styleKey && !s.character
              ? target.paragraphs.map((paragraph) => ({
                  type: 'setParagraph' as const,
                  paragraph: paragraph.id,
                  style: key,
                }))
              : []),
        ]);
        if (saved) {
          if (characterEdit && 'pending' in characterEdit)
            setDocView({
              pending: { place: target.selection.focus, marks: characterEdit.pending },
            });
          close();
        }
      }}
    >
      <RibbonField label="Name">
        <input value={s.name} onChange={(e) => patch({ name: e.target.value })} />
      </RibbonField>
      {!styleKey && (
        <RibbonField label="Style type">
          <Select
            label="Style type"
            options={[
              { value: 'paragraph', label: 'Paragraph' },
              { value: 'character', label: 'Character' },
            ]}
            value={s.character ? 'character' : 'paragraph'}
            onChange={(value) => {
              const next = { ...s };
              if (value === 'character') {
                next.character = true;
                delete next.basedOn;
                delete next.next;
                delete next.paragraph;
              } else {
                delete next.character;
                next.basedOn = target?.first.style ?? 'Normal';
              }
              set(next);
            }}
          />
        </RibbonField>
      )}
      <RibbonField label="Style based on">
        <Select
          label="Style based on"
          options={[{ value: '', label: '(no style)' }, ...options(bases)]}
          value={s.basedOn ?? ''}
          onChange={(value) => {
            const next = { ...s };
            if (value) next.basedOn = value;
            else delete next.basedOn;
            set(next);
          }}
        />
      </RibbonField>
      {!s.character && (
        <RibbonField label="Style for following paragraph">
          <Select
            label="Style for following paragraph"
            options={[
              { value: key, label: s.name || '(same style)' },
              ...options(view.styles.filter((b) => !b.character && b.name !== key)),
            ]}
            value={s.next ?? key}
            onChange={(value) => patch({ next: value })}
          />
        </RibbonField>
      )}
      {fontFields}
      <RibbonField label="Format">
        <Select
          label="Format"
          options={[
            { value: '', label: 'Choose format…' },
            ...(s.character ? ['Font'] : ['Font', 'Paragraph', 'Tabs', 'Borders', 'Numbering']),
          ]}
          value=""
          onChange={(value) => {
            setOriginal(s);
            setFormat(value);
          }}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

function ApplyStyles({ close }: { close: () => void }) {
  const view = useDocView();
  const paragraph = view.index?.paragraph(view.selection?.focus.paragraph ?? '');
  const [key, setKey] = useState(paragraph?.style ?? 'Normal');
  return (
    <RibbonDialog
      title="Apply Styles"
      shortcutLabel="Apply Styles"
      close={close}
      action="Apply"
      submit={() => {
        close();
        view.actions?.setStyle(key);
      }}
    >
      <RibbonField label="Style name">
        <Select label="Style name" options={options(view.styles)} value={key} onChange={setKey} />
      </RibbonField>
    </RibbonDialog>
  );
}
export function openApplyStyles() {
  openDialog((close) => <ApplyStyles close={close} />);
}
function StylesPane() {
  const view = useDocView();
  const menu = useObjectMenu();
  const [menuStyle, setMenuStyle] = useState<DocStyle>();
  function showOptions(s: DocStyle, x: number, y: number) {
    setMenuStyle(s);
    menu.open(x, y);
  }
  const [filter, setFilter] = useState<StyleFilter>('Recommended');
  const current = view.index?.paragraph(view.selection?.focus.paragraph ?? '')?.style ?? 'Normal';
  return (
    <div className="doc-styles-pane">
      <label>
        Show styles{' '}
        <Select
          label="Show styles"
          value={filter}
          onChange={setFilter}
          options={['Recommended', 'In use', 'All styles'] as const}
        />
      </label>
      <button onClick={() => openStyleEditor(undefined)}>Create a Style</button>
      <div>
        {listedStyles(view.styles, view.body, filter).map((s) => (
          <div
            key={s.name}
            className="doc-style-row"
            onContextMenu={(e) => {
              e.preventDefault();
              showOptions(s, e.clientX, e.clientY);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                showOptions(s, rect.left, rect.bottom);
              }
            }}
          >
            <button
              aria-pressed={current === s.name}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => view.actions?.setStyle(s.name)}
              onPointerEnter={() => showStylePreview(s.name, true)}
              onPointerLeave={() => showStylePreview(s.name, false)}
              style={{
                fontFamily: fontStack(s.font),
                fontWeight: s.bold ? 700 : 400,
                fontStyle: s.italic ? 'italic' : 'normal',
                color: s.color,
              }}
            >
              {s.displayName ?? s.name}
            </button>
            <button
              aria-label={'Options for ' + (s.displayName ?? s.name)}
              aria-haspopup="menu"
              aria-expanded={menu.state.open && menuStyle?.name === s.name}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                showOptions(s, rect.left, rect.bottom);
              }}
            >
              …
            </button>
          </div>
        ))}
      </div>
      {menuStyle && (
        <ObjectMenu
          menu={menu}
          label={'Options for ' + (menuStyle.displayName ?? menuStyle.name)}
          entries={() => [
            { label: 'Modify Style…', run: () => openStyleEditor(menuStyle.name) },
            {
              label: 'Update ' + (menuStyle.displayName ?? menuStyle.name) + ' to Match Selection',
              run: () => updateStyle(menuStyle.name),
            },
          ]}
        />
      )}
      <button onClick={() => updateStyle(current)}>
        Update {view.styles.find((s) => s.name === current)?.displayName ?? current} to Match
        Selection
      </button>
    </div>
  );
}
export function openStyles() {
  openPane({ id: 'styles', title: 'Styles', render: () => <StylesPane /> });
}
