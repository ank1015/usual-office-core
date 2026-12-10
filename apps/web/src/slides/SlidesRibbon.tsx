// The slides tab's ribbon (SLIDES-RIBBON-001, -002, -003, -008): the shared one-line ribbon
// with Home, Insert and View. Font and paragraph controls act on the selected objects' text.
import type { GlyphRun, Item } from '@usual-office/core/slides';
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
  selectedSlides,
  setHidden,
  setLayout,
  travel,
} from './commands.ts';
import { measure } from './measure.ts';
import { shapeEntries } from './ShapesGallery.tsx';
import { useDeckVersion } from './hooks.ts';
import type { SlidesBook } from './slidesBook.ts';
import { MAX_ZOOM, MIN_ZOOM, type SlidesView, useView } from './view.ts';
import { SlideMasterTab } from './views/MasterTab.tsx';
import { mainView, zoomOf } from './views/mode.ts';
import { ViewButtons } from './views/ViewButtons.tsx';

type Env = { book: SlidesBook; view: SlidesView };
const EnvContext = createContext<Env | null>(null);
function useEnv(): Env {
  const env = useContext(EnvContext);
  if (!env) throw new Error('The slides ribbon is outside its tab.');
  return env;
}
/** The tab's book and view, for ribbon tabs kept in files of their own. */
export const useSlidesEnv = useEnv;

/** PowerPoint's font sizes. */
const SIZES = [
  8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96,
];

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

function runsOf(items: readonly Item[], ids: ReadonlySet<string>): GlyphRun[] {
  return items.flatMap((item) => {
    if (item.type === 'group')
      return ids.has(item.id) ? runsOf(item.items, new Set(item.items.map((i) => i.id))) : [];
    if (item.type !== 'text' || !ids.has(item.id)) return [];
    return item.lines.flatMap((l) => l.runs);
  });
}

function same<T>(values: T[]): T | undefined {
  const [first] = values;
  return values.every((v) => v === first) ? first : undefined;
}

/** The selection's text formatting, from the runs the engine laid out: worked out once per
 * change of the deck or the selection. */
let known: { book: SlidesBook; key: string; state: TextState } | undefined;
function textStateOf(
  book: SlidesBook,
  slide: string | undefined,
  objects: readonly string[],
): TextState {
  const key = `${book.version}:${slide}:${objects.join(',')}`;
  if (known?.book === book && known.key === key) return known.state;
  const state = readTextState(book, slide, objects);
  known = { book, key, state };
  return state;
}

function readTextState(
  book: SlidesBook,
  slide: string | undefined,
  objects: readonly string[],
): TextState {
  const none: TextState = {
    font: undefined,
    size: undefined,
    bold: false,
    italic: false,
    underline: false,
    color: undefined,
    any: false,
  };
  if (!slide || !objects.length) return none;
  let runs: GlyphRun[] = [];
  let hasText = false;
  try {
    const list = book.deck.displayList(slide, measure, { prompts: true });
    const ids = new Set(objects);
    runs = runsOf(list.items, ids);
    hasText = book.deck.slide(slide).shapes.some((o) => ids.has(o.id) && o.text);
  } catch {
    return none;
  }
  if (!runs.length) return { ...none, any: hasText };
  return {
    font: same(runs.map((r) => r.font.family)),
    size: same(runs.map((r) => Math.round(r.font.size * 0.75 * 2) / 2)),
    bold: runs.every((r) => r.font.bold),
    italic: runs.every((r) => r.font.italic),
    underline: runs.every((r) => !!r.underline && r.underline !== 'none'),
    color: same(runs.map((r) => (r.fill?.type === 'solid' ? r.fill.color.slice(0, 7) : undefined))),
    any: true,
  };
}

function useTextState(): TextState {
  const { book, view } = useEnv();
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const objects = useView(view, (s) => s.objects);
  return textStateOf(book, slide, objects);
}

function stepSize(size: number | undefined, by: 1 | -1): number {
  const now = size ?? 18;
  if (by > 0) return SIZES.find((s) => s > now) ?? now + 10;
  return SIZES.toReversed().find((s) => s < now) ?? Math.max(1, now - 1);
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

function SlidesGroup() {
  const env = useEnv();
  const { book, view } = env;
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const slides = useView(view, (s) => s.slides);
  const summary = book.deck.summary();
  const current = summary.slides.find((s) => s.id === slide);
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
      <MenuButton
        label="Layout"
        icon="slides:layout"
        menu={() => layoutEntries(env, (layout) => setLayout(book, view, layout), current?.layout)}
      />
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
    </Group>
  );
}

function FontGroup() {
  const { book, view } = useEnv();
  const state = useTextState();
  const [color, setColor] = useState('#c00000');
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
    </Group>
  );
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
      <Button
        label="Delete"
        icon="insert:delete"
        disabled={!view.state.objects.length}
        onClick={() => deleteObjects(book, view)}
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
      </Group>
      <Group name="Illustrations">
        <MenuButton
          label="Shapes"
          icon="insert:shapes"
          text
          menuClassName="sl-shapes-menu"
          menu={() => shapeEntries((preset) => view.set({ drawing: preset, focus: 'slide' }))}
        />
      </Group>
    </RibbonTab>
  );
}

function ViewTab() {
  const { book, view } = useEnv();
  const notes = useView(view, (s) => s.notes);
  const zoom = useView(view, (s) => s.zoom);
  const mode = useView(mainView(view), (s) => s.mode);
  useView(mainView(view), (s) => s.sorterZoom);
  const target = zoomOf(view);
  return (
    <RibbonTab label="View">
      <Group name="Show">
        <Button
          label="Notes"
          icon="slides:notes"
          text
          pressed={notes}
          onClick={() => view.set({ notes: !notes })}
        />
      </Group>
      <ViewButtons book={book} view={view} mode={mode} />
      <Group name="Zoom">
        <MenuButton
          label="Zoom"
          icon="file:zoom"
          text
          menu={() =>
            [400, 200, 100, 66, 50, 33].map((percent) => ({
              label: `${percent}%`,
              checked: mode === 'sorter' ? target.percent === percent : zoom === percent,
              run: () => target.set(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, percent))),
            }))
          }
        />
        <Button
          label="Fit to Window"
          icon="slides:fit-slide"
          text
          pressed={target.fit}
          onClick={() => target.toFit()}
        />
      </Group>
    </RibbonTab>
  );
}

const TABS: readonly RibbonTabSpec[] = [
  { name: 'Home', Commands: HomeTab },
  { name: 'Insert', Commands: InsertTab },
  { name: 'View', Commands: ViewTab },
];
/** Slide Master view's tabs: Slide Master before the others (SLIDES-EDIT-013). */
const MASTER_TABS: readonly RibbonTabSpec[] = [
  { name: 'Slide Master', Commands: SlideMasterTab },
  ...TABS,
];

export function SlidesRibbon({ book, view }: Env) {
  const env = useMemo(() => ({ book, view }), [book, view]);
  const master = useView(view, (s) => s.mode) === 'master';
  return (
    <EnvContext value={env}>
      <div className="x-ribbon-slot">
        <Ribbon tabs={master ? MASTER_TABS : TABS} tabListLabel="Presentation commands" />
      </div>
    </EnvContext>
  );
}
