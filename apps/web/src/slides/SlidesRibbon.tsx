// The slides tab's ribbon (SLIDES-RIBBON-001, -002, -003, -008): the shared one-line ribbon
// with Home, Insert and View. Font and paragraph controls act on the selected objects' text.
import type { Op, RunFormat } from '@usual-office/core/slides';
import { createContext, type CSSProperties, useContext, useMemo, useState } from 'react';

import {
  Button,
  ComboBox,
  Group,
  Joined,
  MenuButton,
  RibbonTab,
  SplitButton,
} from '../editor/ribbon/controls.tsx';
import { Ribbon, type RibbonTabSpec } from '../editor/ribbon/DocumentRibbon.tsx';
import { colorEntries } from '../editor/ribbon/home/colors.tsx';
import { fontListEntries, rememberFont } from '../editor/ribbon/home/fonts.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import {
  copySelection,
  cutSelection,
  deleteObjects,
  deleteSlides,
  duplicateSlides,
  formatParagraphs,
  formatText,
  hasClip,
  layoutsFor,
  newSlide,
  paste,
  run as runOps,
  selectedObjects,
  selectedSlides,
  setHidden,
  setLayout,
  textTargets,
  travel,
} from './commands.ts';
import { DesignTab } from './DesignRibbon.tsx';
import { insertTabs, withContextual } from './insert/extras.tsx';
import { IconsAndChart, InsertTail, PicturesButton, TableButton } from './insert/InsertGroups.tsx';
import { DrawingControls, openSelectionPane, ShapeTab } from './ShapeRibbon.tsx';
import { shapeEntries } from './ShapesGallery.tsx';
import { addSection, currentSection, sectionEntries } from './sections.ts';
import { useDeckVersion } from './hooks.ts';
import type { SlidesBook } from './slidesBook.ts';
import { SIZES, stepSize } from './textEdit.ts';
import { type SlidesView, useView } from './view.ts';
import { SlideMasterTab } from './views/MasterTab.tsx';
import { mainView, zoomOf } from './views/mode.ts';
import { ViewButtons } from './views/ViewButtons.tsx';
import { openZoom } from './views/ZoomDialog.tsx';

type Env = { book: SlidesBook; view: SlidesView };
const EnvContext = createContext<Env | null>(null);
function useEnv(): Env {
  const env = useContext(EnvContext);
  if (!env) throw new Error('The slides ribbon is outside its tab.');
  return env;
}
/** The tab's book and view, for ribbon tabs kept in files of their own. */
export const useSlidesEnv = useEnv;

/** What the selected objects' text has, or `undefined` where it differs or there is none. */
type TextState = {
  font: string | undefined;
  size: number | undefined;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string | undefined;
  any: boolean;
};

function same<T>(values: T[]): T | undefined {
  const [first] = values;
  return values.every((v) => v === first) ? first : undefined;
}

/** The selection's text formatting, from the engine (`deck.textFormat`): the range being
 * edited with what waits at the caret, or all the text of the selected objects. Worked out once
 * per change of the deck, the selection or the caret. */
let known: { book: SlidesBook; key: string; state: TextState } | undefined;
function textStateOf(book: SlidesBook, view: SlidesView): TextState {
  const { slide, objects, editing, pending } = view.state;
  const key = JSON.stringify([book.version, slide, objects, editing, pending]);
  if (known?.book === book && known.key === key) return known.state;
  const state = readTextState(book, view);
  known = { book, key, state };
  return state;
}

function readTextState(book: SlidesBook, view: SlidesView): TextState {
  const none: TextState = {
    font: undefined,
    size: undefined,
    bold: false,
    italic: false,
    underline: false,
    color: undefined,
    any: false,
  };
  const targets = textTargets(book, view);
  if (!targets.length) return none;
  let runs: RunFormat[];
  try {
    runs = targets.map((t) => book.deck.textFormat(t.id, t.from, t.to).run);
  } catch {
    return { ...none, any: true };
  }
  const pending = view.state.pending;
  const pick = <K extends keyof RunFormat>(k: K) => same(runs.map((r) => r[k]));
  const pendingColor = typeof pending?.color === 'string' ? pending.color : undefined;
  const color = pendingColor ?? pick('color')?.slice(0, 7);
  return {
    font: (typeof pending?.font === 'string' ? pending.font : undefined) ?? pick('font'),
    size: (typeof pending?.size === 'number' ? pending.size : undefined) ?? pick('size'),
    bold: pending?.bold ?? runs.every((r) => r.bold === true),
    italic: pending?.italic ?? runs.every((r) => r.italic === true),
    underline:
      pending?.underline !== undefined && pending.underline !== null
        ? pending.underline !== 'none'
        : runs.every((r) => r.underline !== undefined && r.underline !== 'none'),
    color,
    any: true,
  };
}

function useTextState(): TextState {
  const { book, view } = useEnv();
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  useView(view, (s) => s.editing);
  useView(view, (s) => s.pending);
  return textStateOf(book, view);
}

function UndoGroup() {
  const { book, view } = useEnv();
  useDeckVersion(book);
  return (
    <Group name="Undo">
      <SplitButton
        label="Undo"
        icon="undo"
        disabled={!book.canUndo}
        arrowDisabled={!book.canUndo && !book.canRedo}
        onClick={() => travel(book, view, true)}
        menu={() => [
          {
            label: 'Undo',
            icon: 'undo',
            disabled: !book.canUndo,
            run: () => travel(book, view, true),
          },
          {
            label: 'Redo',
            icon: 'redo',
            disabled: !book.canRedo,
            run: () => travel(book, view, false),
          },
        ]}
      />
    </Group>
  );
}

function ClipboardGroup() {
  const { book, view } = useEnv();
  const entries = (): MenuEntry[] => [
    {
      label: 'Paste',
      icon: 'paste',
      shortcut: 'mod+v',
      disabled: !hasClip(),
      run: () => paste(book, view),
    },
    { label: 'Cut', icon: 'cut', shortcut: 'mod+x', run: () => cutSelection(book, view) },
    { label: 'Copy', icon: 'copy', shortcut: 'mod+c', run: () => copySelection(book, view) },
  ];
  return (
    <Group name="Clipboard">
      <SplitButton
        label="Paste"
        icon="paste"
        disabled={!hasClip()}
        onClick={() => paste(book, view)}
        keywords={['Cut', 'Copy']}
        menu={entries}
      />
    </Group>
  );
}

function layoutEntries(env: Env, pick: (layout: string) => void, checked?: string): MenuEntry[] {
  return layoutsFor(env.book, env.view.state.slide).map((l) => ({
    label: l.name,
    checked: checked === undefined ? undefined : checked === l.id,
    run: () => pick(l.id),
  }));
}

function LayoutButton({ text }: { text?: boolean }) {
  const env = useEnv();
  const { book, view } = env;
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const current = book.deck.summary().slides.find((s) => s.id === slide);
  return (
    <MenuButton
      label={text ? 'Slide Layout' : 'Layout'}
      icon="slides:layout"
      text={text}
      menu={() => layoutEntries(env, (layout) => setLayout(book, view, layout), current?.layout)}
    />
  );
}

function SlidesGroup() {
  const env = useEnv();
  const { book, view } = env;
  useDeckVersion(book);
  const slides = useView(view, (s) => s.slides);
  const summary = book.deck.summary();
  const hidden =
    slides.length > 0 && slides.every((id) => summary.slides.find((s) => s.id === id)?.hidden);
  return (
    <Group name="Slides">
      <SplitButton
        label="New Slide"
        icon="slides:new-slide"
        text
        onClick={() => newSlide(book, view)}
        menuLabel="Layouts"
        menu={() => [
          { type: 'heading', label: 'Layouts' },
          ...layoutEntries(env, (layout) => newSlide(book, view, layout)),
          { type: 'divider' },
          {
            label: 'Duplicate Slide',
            icon: 'slides:duplicate-slide',
            run: () => duplicateSlides(book, view),
          },
        ]}
      />
      <LayoutButton />
      <Button
        label="Delete Slide"
        icon="slides:delete-slide"
        disabled={selectedSlides(book, view).length >= summary.slideCount}
        onClick={() => deleteSlides(book, view)}
      />
      <Button
        label="Hide Slide"
        icon="slides:hide-slide"
        pressed={hidden}
        onClick={() => setHidden(book, view, !hidden)}
      />
      <MenuButton
        label="Section"
        icon="slides:section"
        menu={() => [
          { label: 'Add Section', run: () => addSection(book, view) },
          ...sectionEntries(book, view, currentSection(book, view)),
        ]}
      />
    </Group>
  );
}

function FontGroup() {
  const { book, view } = useEnv();
  const state = useTextState();
  const [color, setColor] = useState('#c00000');
  const [highlight, setHighlight] = useState('#ffff00');
  const off = !state.any;
  const fonts = (query = '') =>
    fontListEntries(
      (family) => family === state.font,
      (family) => {
        rememberFont(family);
        formatText(book, view, { font: family });
      },
      query,
    );
  return (
    <Group name="Font">
      <Joined>
        <ComboBox
          label="Font"
          value={state.font ?? ''}
          width={120}
          menuClassName="x-font-menu"
          menu={() => fonts()}
          filterMenu={(query: string) => fonts(query)}
          onCommit={(text) => {
            const family = text.trim();
            if (family) formatText(book, view, { font: family });
          }}
        />
        <ComboBox
          label="Font Size"
          value={state.size === undefined ? '' : String(state.size)}
          width={56}
          menu={() =>
            SIZES.map((size) => ({
              label: String(size),
              checked: size === state.size,
              run: () => formatText(book, view, { size }),
            }))
          }
          onCommit={(text) => {
            const size = Number(text);
            if (Number.isFinite(size) && size >= 1 && size <= 4000)
              formatText(book, view, { size });
          }}
        />
      </Joined>
      <Button
        label="Grow Font Size"
        icon="grow-font"
        disabled={off}
        onClick={() => formatText(book, view, { size: stepSize(state.size, 1) })}
      />
      <Button
        label="Shrink Font Size"
        icon="shrink-font"
        disabled={off}
        onClick={() => formatText(book, view, { size: stepSize(state.size, -1) })}
      />
      <Button
        label="Bold"
        icon="bold"
        disabled={off}
        pressed={state.bold}
        onClick={() => formatText(book, view, { bold: !state.bold })}
      />
      <Button
        label="Italic"
        icon="italic"
        disabled={off}
        pressed={state.italic}
        onClick={() => formatText(book, view, { italic: !state.italic })}
      />
      <Button
        label="Underline"
        icon="underline"
        disabled={off}
        pressed={state.underline}
        onClick={() => formatText(book, view, { underline: state.underline ? 'none' : 'sng' })}
      />
      <SplitButton
        label="Highlight"
        icon="doc:highlight"
        disabled={off}
        style={{ '--swatch': highlight } as CSSProperties}
        onClick={() => formatText(book, view, { highlight })}
        menuRole="dialog"
        menuClassName="x-color-menu"
        menu={() =>
          colorEntries({
            value: undefined,
            none: 'No Color',
            onPick: (picked) => {
              if (picked !== null) setHighlight(picked);
              formatText(book, view, { highlight: picked });
            },
          })
        }
      />
      <SplitButton
        label="Font Color"
        icon="font-color"
        disabled={off}
        style={{ '--swatch': color } as CSSProperties}
        onClick={() => formatText(book, view, { color })}
        menuRole="dialog"
        menuClassName="x-color-menu"
        menu={() =>
          colorEntries({
            value: state.color,
            none: 'Automatic',
            onPick: (picked) => {
              if (picked !== null) setColor(picked);
              formatText(book, view, { color: picked });
            },
          })
        }
      />
      <MenuButton
        label="More Font Options"
        icon="more"
        disabled={off}
        chevron={false}
        menu={() => moreFontEntries(book, view)}
      />
    </Group>
  );
}

/** Character formatting the font group has no room for (SLIDES-RIBBON-002). */
function moreFontEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  const at = textTargets(book, view)[0];
  let run: RunFormat | undefined;
  try {
    run = at ? book.deck.textFormat(at.id, at.from, at.to).run : undefined;
  } catch {
    run = undefined;
  }
  const spacing: [string, number][] = [
    ['Very Tight', -3],
    ['Tight', -1.5],
    ['Normal', 0],
    ['Loose', 3],
    ['Very Loose', 6],
  ];
  return [
    {
      label: 'Strikethrough',
      icon: 'strikethrough',
      checked: run?.strike === 'single',
      run: () => formatText(book, view, { strike: run?.strike === 'single' ? 'none' : 'single' }),
    },
    {
      label: 'Subscript',
      icon: 'subscript',
      checked: (run?.baseline ?? 0) < 0,
      run: () => formatText(book, view, { baseline: (run?.baseline ?? 0) < 0 ? 0 : -0.25 }),
    },
    {
      label: 'Superscript',
      icon: 'superscript',
      checked: (run?.baseline ?? 0) > 0,
      run: () => formatText(book, view, { baseline: (run?.baseline ?? 0) > 0 ? 0 : 0.3 }),
    },
    {
      label: 'Character Spacing',
      submenu: () =>
        spacing.map(([label, pt]) => ({
          label,
          checked: run?.spacing === pt,
          run: () => formatText(book, view, { spacing: pt }),
        })),
    },
    { type: 'divider' },
    {
      label: 'Clear Formatting',
      icon: 'clear-formats',
      run: () =>
        formatText(book, view, {
          font: null,
          size: null,
          bold: null,
          italic: null,
          underline: null,
          strike: null,
          baseline: null,
          caps: null,
          spacing: null,
          color: null,
          highlight: null,
        }),
    },
  ];
}

const NUMBERING: [string, string][] = [
  ['1.', 'arabicPeriod'],
  ['1)', 'arabicParenR'],
  ['I.', 'romanUcPeriod'],
  ['A.', 'alphaUcPeriod'],
  ['a)', 'alphaLcParenR'],
  ['a.', 'alphaLcPeriod'],
  ['i.', 'romanLcPeriod'],
];

/** Paragraph formatting the paragraph group has no room for (SLIDES-RIBBON-002). */
function moreParagraphEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  const at = textTargets(book, view)[0];
  let level = 1;
  try {
    level = at ? (book.deck.textFormat(at.id, at.from, at.to).paragraph.level ?? 1) : 1;
  } catch {
    level = 1;
  }
  const body = (set: Record<string, unknown>) =>
    runOps(
      book,
      textTargets(book, view).map((t) => ({ type: 'setBodyProperties', target: t.id, set }) as Op),
    );
  return [
    {
      label: 'Numbering',
      icon: 'doc:numbering',
      submenu: () => [
        { label: 'None', run: () => formatParagraphs(book, view, { bullet: { type: 'none' } }) },
        ...NUMBERING.map(([label, scheme]) => ({
          label,
          run: () => formatParagraphs(book, view, { bullet: { type: 'number', scheme } }),
        })),
      ],
    },
    {
      label: 'Decrease List Level',
      icon: 'indent-decrease',
      disabled: level <= 1,
      run: () => formatParagraphs(book, view, { level: Math.max(1, level - 1) }),
    },
    {
      label: 'Increase List Level',
      icon: 'indent-increase',
      disabled: level >= 9,
      run: () => formatParagraphs(book, view, { level: Math.min(9, level + 1) }),
    },
    {
      label: 'Line Spacing',
      icon: 'doc:line-spacing',
      submenu: () =>
        [1, 1.5, 2, 2.5, 3].map((lines) => ({
          label: lines.toFixed(1),
          run: () => formatParagraphs(book, view, { lineSpacing: { percent: lines } }),
        })),
    },
    {
      label: 'Text Direction',
      icon: 'orient-vertical',
      submenu: () =>
        (
          [
            ['Horizontal', 'horz'],
            ['Rotate all text 90°', 'vert'],
            ['Rotate all text 270°', 'vert270'],
            ['Stacked', 'wordArtVert'],
          ] as const
        ).map(([label, vertical]) => ({ label, run: () => body({ vertical }) })),
    },
    {
      label: 'Align Text',
      icon: 'align-middle',
      submenu: () =>
        (
          [
            ['Top', 'top'],
            ['Middle', 'middle'],
            ['Bottom', 'bottom'],
          ] as const
        ).map(([label, anchor]) => ({ label, run: () => body({ anchor }) })),
    },
  ];
}

const ALIGNMENTS = [
  { label: 'Align Left', icon: 'align-left', value: 'l' },
  { label: 'Center', icon: 'align-center', value: 'ctr' },
  { label: 'Align Right', icon: 'align-right', value: 'r' },
  { label: 'Justify', icon: 'doc:align-justify', value: 'just' },
] as const;

function ParagraphGroup() {
  const { book, view } = useEnv();
  const state = useTextState();
  const off = !state.any;
  return (
    <Group name="Paragraph">
      <SplitButton
        label="Bullets"
        icon="doc:bullets"
        disabled={off}
        onClick={() => formatParagraphs(book, view, { bullet: { type: 'char', char: '•' } })}
        menu={() => [
          { label: 'None', run: () => formatParagraphs(book, view, { bullet: { type: 'none' } }) },
          ...['•', '○', '■', '◆', '➢', '✓'].map((char) => ({
            label: char,
            run: () => formatParagraphs(book, view, { bullet: { type: 'char', char } }),
          })),
          { type: 'divider' },
          {
            label: 'Numbering',
            icon: 'doc:numbering',
            run: () =>
              formatParagraphs(book, view, { bullet: { type: 'number', scheme: 'arabicPeriod' } }),
          },
        ]}
      />
      <MenuButton
        label="Align"
        icon="align-left"
        disabled={off}
        keywords={ALIGNMENTS.map((a) => a.label)}
        menu={() =>
          ALIGNMENTS.map((a) => ({
            label: a.label,
            icon: a.icon,
            run: () => formatParagraphs(book, view, { align: a.value }),
          }))
        }
      />
      <MenuButton
        label="More Paragraph Options"
        icon="doc:paragraph-options"
        disabled={off}
        chevron={false}
        menu={() => moreParagraphEntries(book, view)}
      />
    </Group>
  );
}

function DrawingGroup() {
  const { book, view } = useEnv();
  useView(view, (s) => s.objects);
  return (
    <Group name="Drawing">
      <MenuButton
        label="Shapes"
        icon="insert:shapes"
        menuClassName="sl-shapes-menu"
        menu={() => shapeEntries((preset) => view.set({ drawing: preset, focus: 'slide' }))}
      />
      <DrawingControls book={book} view={view} />
      <Button
        label="Delete"
        icon="insert:delete"
        disabled={!view.state.objects.length}
        onClick={() => deleteObjects(book, view)}
      />
    </Group>
  );
}

function EditingGroup() {
  const { book, view } = useEnv();
  return (
    <Group name="Editing">
      <SplitButton
        label="Find"
        icon="find"
        onClick={() => view.set({ finding: 'find' })}
        menu={() => [
          { label: 'Find', icon: 'find', run: () => view.set({ finding: 'find' }) },
          { label: 'Replace', icon: 'replace', run: () => view.set({ finding: 'replace' }) },
        ]}
      />
      <MenuButton
        label="Select"
        icon="doc:select"
        menu={() => [
          {
            label: 'Select All',
            run: () => {
              const { slide } = view.state;
              if (!slide) return;
              const ids = book.deck.slide(slide).shapes.map((o) => o.id);
              view.set({ objects: ids, editing: undefined, focus: 'slide' });
            },
          },
          { label: 'Selection Pane…', run: () => openSelectionPane(book, view) },
        ]}
      />
    </Group>
  );
}

function HomeTab() {
  return (
    <RibbonTab label="Home">
      <UndoGroup />
      <ClipboardGroup />
      <SlidesGroup />
      <FontGroup />
      <ParagraphGroup />
      <DrawingGroup />
      <EditingGroup />
    </RibbonTab>
  );
}

function InsertTab() {
  const env = useEnv();
  const { book, view } = env;
  return (
    <RibbonTab label="Insert">
      <Group name="Slides">
        <SplitButton
          label="New Slide"
          icon="slides:new-slide"
          text
          onClick={() => newSlide(book, view)}
          menuLabel="Layouts"
          menu={() => [
            { type: 'heading', label: 'Layouts' },
            ...layoutEntries(env, (layout) => newSlide(book, view, layout)),
          ]}
        />
      </Group>
      <Group name="Text">
        <Button
          label="Text Box"
          icon="insert:text-box"
          text
          onClick={() => view.set({ drawing: 'textBox', focus: 'slide' })}
        />
        <TableButton book={book} view={view} />
      </Group>
      <Group name="Images">
        <PicturesButton book={book} view={view} />
      </Group>
      <Group name="Illustrations">
        <MenuButton
          label="Shapes"
          icon="insert:shapes"
          text
          menuClassName="sl-shapes-menu"
          menu={() => shapeEntries((preset) => view.set({ drawing: preset, focus: 'slide' }))}
        />
        <IconsAndChart book={book} view={view} />
      </Group>
      <InsertTail book={book} view={view} />
    </RibbonTab>
  );
}

function ViewTab() {
  const { book, view } = useEnv();
  const notes = useView(view, (s) => s.notes);
  useView(view, (s) => s.zoom);
  const mode = useView(mainView(view), (s) => s.mode);
  const target = zoomOf(view);
  return (
    <RibbonTab label="View">
      <Group name="Show">
        <Button
          label="Notes"
          icon="slides:notes"
          text
          pressed={notes && mode !== 'sorter'}
          disabled={mode === 'sorter'}
          onClick={() => view.set({ notes: !notes })}
        />
      </Group>
      <ViewButtons book={book} view={view} mode={mode} />
      <Group name="Zoom">
        <Button
          label="Zoom"
          icon="file:zoom"
          text
          disabled={target.disabled}
          onClick={() => openZoom(view)}
        />
        <Button
          label="Fit To Window"
          icon="slides:fit-slide"
          text
          disabled={target.disabled}
          onClick={() => target.toFit()}
        />
      </Group>
    </RibbonTab>
  );
}

function DesignCommands() {
  const { book, view } = useEnv();
  return <DesignTab book={book} view={view} layoutButton={<LayoutButton text />} />;
}

function ShapeCommands() {
  const { book, view } = useEnv();
  return <ShapeTab book={book} view={view} />;
}

const INSERT_TABS = insertTabs(useEnv);
const TABS: readonly RibbonTabSpec[] = [
  { name: 'Home', Commands: HomeTab },
  { name: 'Insert', Commands: InsertTab },
  { name: 'Design', Commands: DesignCommands },
  INSERT_TABS.review,
  { name: 'View', Commands: ViewTab },
];
const WITH_SHAPE: readonly RibbonTabSpec[] = [...TABS, { name: 'Shape', Commands: ShapeCommands }];

/** Slide Master view's tabs: Slide Master before the others (SLIDES-EDIT-013). */
const MASTER_TABS: readonly RibbonTabSpec[] = [
  { name: 'Slide Master', Commands: SlideMasterTab },
  ...TABS,
];

export function SlidesRibbon({ book, view }: Env) {
  const env = useMemo(() => ({ book, view }), [book, view]);
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  const master = useView(view, (s) => s.mode) === 'master';
  // The Shape tab shows while shapes, text boxes or connectors are selected.
  const shapes = selectedObjects(book, view).some(
    (o) =>
      o.kind === 'shape' || o.kind === 'textBox' || o.kind === 'connector' || o.kind === 'group',
  );
  const contextual = INSERT_TABS.contextual(book, view);
  return (
    <EnvContext value={env}>
      <div className="x-ribbon-slot">
        <Ribbon
          tabs={master ? MASTER_TABS : withContextual(shapes ? WITH_SHAPE : TABS, contextual)}
          tabListLabel="Presentation commands"
          {...(master ? {} : { contextualFrom: TABS.length })}
          syncActiveTab
        />
      </div>
    </EnvContext>
  );
}
