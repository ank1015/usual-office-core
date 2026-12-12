// The slides tab's ribbon (SLIDES-RIBBON-001, -002, -003, -008): the shared one-line ribbon
// with Home, Insert and View. Font and paragraph controls act on the selected objects' text.
import type { Op, RunFormat } from '@usual-office/core/slides';
import {
  type ComponentType,
  createContext,
  type CSSProperties,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  Button,
  ComboBox,
  Gallery,
  Group,
  Joined,
  MenuButton,
  RibbonTab,
  SplitButton,
} from '../editor/ribbon/controls.tsx';
import { setRibbonTab } from '../editor/ribbon/commands.ts';
import { Ribbon, type RibbonTabSpec } from '../editor/ribbon/DocumentRibbon.tsx';
import { fontListEntries, rememberFont } from '../editor/ribbon/home/fonts.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { HIGHLIGHTS } from '../doc/menus.tsx';
import { Swatches } from '../editor/ribbon/home/colors.tsx';
import {
  copySelection,
  cutSelection,
  deleteObjects,
  duplicateObjects,
  duplicateSlides,
  formatParagraphs,
  formatText,
  newSlide,
  paste,
  run as runOps,
  selectedObjects,
  setHidden,
  setLayout,
  textTargets,
  travel,
} from './commands.ts';
import { DesignTab } from './DesignRibbon.tsx';
import { insertTabs, withContextual } from './insert/extras.tsx';
import { IconsAndChart, InsertTail, PicturesButton, TableButton } from './insert/InsertGroups.tsx';
import { DrawingControls, ShapeTab } from './ShapeRibbon.tsx';
import { shapeEntries } from './ShapesGallery.tsx';
import { useDeckVersion } from './hooks.ts';
import { ModeMenu, useViewing } from './viewing.tsx';
import {
  alignMenu,
  bulletMenu,
  colorMenu,
  eyedropperEntry,
  layoutGallery,
  numberingMenu,
} from './menus.tsx';
import { formatPainter } from './painter.ts';
import { openParagraph } from './ParagraphDialog.tsx';
import { pasteFromClipboard } from './paste.ts';
import { themeSwatches } from './shapeCommands.ts';
import type { SlidesBook } from './slidesBook.ts';
import { SIZES, stepSize } from './textEdit.ts';
import { type SlidesView, useView } from './view.ts';
import { SlideMasterTab } from './views/MasterTab.tsx';
import { mainView, zoomOf } from './views/mode.ts';
import { ViewButtons } from './views/ViewButtons.tsx';
import { openZoom } from './views/ZoomDialog.tsx';
import { useEditorInstance } from '../host.tsx';
import { useBuiltIn } from '../extensions/registry.ts';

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
  /** The size as drawn, when AutoFit shrinks the text: what Font Size shows. */
  shown: number | undefined;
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
// By book: two editors on a page each keep their own.
const known = new WeakMap<SlidesBook, { key: string; state: TextState }>();
function textStateOf(book: SlidesBook, view: SlidesView): TextState {
  const { slide, objects, editing, pending } = view.state;
  const key = JSON.stringify([book.version, slide, objects, editing, pending]);
  const kept = known.get(book);
  if (kept?.key === key) return kept.state;
  const state = readTextState(book, view);
  known.set(book, { key, state });
  return state;
}

function readTextState(book: SlidesBook, view: SlidesView): TextState {
  const none: TextState = {
    font: undefined,
    size: undefined,
    shown: undefined,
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
    shown:
      (typeof pending?.size === 'number' ? pending.size : undefined) ??
      same(runs.map((r) => r.shownSize ?? r.size)),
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

/** Paste ⌄: Cut, Copy, Paste and Duplicate, as PowerPoint for the web has them. */
/** Paste: in the thumbnails, what was cut or copied here; on the slide, the clipboard. */
function pasteHere(book: SlidesBook, view: SlidesView): void {
  if (view.state.focus === 'thumbnails') paste(book, view);
  else void pasteFromClipboard(book, view);
}

export function clipboardEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  return [
    { label: 'Cut', icon: 'cut', shortcut: 'mod+x', run: () => cutSelection(book, view) },
    { label: 'Copy', icon: 'copy', shortcut: 'mod+c', run: () => copySelection(book, view) },
    {
      label: 'Paste',
      icon: 'paste',
      shortcut: 'mod+v',
      run: () => pasteHere(book, view),
    },
    {
      label: 'Duplicate',
      icon: 'slides:duplicate-slide',
      shortcut: 'mod+d',
      run: () =>
        view.state.objects.length ? duplicateObjects(book, view) : duplicateSlides(book, view),
    },
  ];
}

function PainterButton() {
  const { book, view } = useEnv();
  const painting = useView(view, (s) => s.painting);
  return (
    <Button
      label="Format Painter"
      icon="format-painter"
      pressed={painting !== undefined}
      onClick={() => formatPainter(book, view)}
      onDoubleClick={() => formatPainter(book, view, true)}
    />
  );
}

function ClipboardGroup() {
  const { book, view } = useEnv();
  useView(view, (s) => s.objects);
  return (
    <Group
      name="Clipboard"
      more={
        <Button
          label="Delete"
          icon="insert:delete"
          text
          disabled={!view.state.objects.length}
          onClick={() => deleteObjects(book, view)}
        />
      }
    >
      <SplitButton
        label="Paste"
        icon="paste"
        onClick={() => pasteHere(book, view)}
        keywords={['Cut', 'Copy', 'Duplicate']}
        menu={() => clipboardEntries(book, view)}
      />
      <PainterButton />
    </Group>
  );
}

/** PowerPoint for the web's font list has no Theme Fonts section (SLIDES-RIBBON-002). */
function themeFontsLeftOut() {
  let skipping = false;
  return (entry: MenuEntry) => {
    if (entry.type === 'heading') skipping = entry.label === 'Theme Fonts';
    return !skipping;
  };
}

function LayoutButton({ text }: { text?: boolean }) {
  const { book, view } = useEnv();
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const current = book.deck.summary().slides.find((s) => s.id === slide);
  return (
    <Gallery
      label={text ? 'Slide Layout' : 'Layout'}
      icon="slides:layout"
      text={text}
      menuClassName="sl-layout-menu"
      menu={() =>
        layoutGallery(book, slide, (layout) => setLayout(book, view, layout), current?.layout)
      }
    />
  );
}

function NewSlideButton({ text }: { text?: boolean }) {
  const { book, view } = useEnv();
  return (
    <SplitButton
      label="New Slide"
      icon="slides:new-slide"
      text={text}
      onClick={() => newSlide(book, view)}
      menuClassName="x-gallery sl-layout-menu"
      menu={() => layoutGallery(book, view.state.slide, (layout) => newSlide(book, view, layout))}
    />
  );
}

function SlidesGroup() {
  const { book, view } = useEnv();
  useDeckVersion(book);
  const slides = useView(view, (s) => s.slides);
  const summary = book.deck.summary();
  const hidden =
    slides.length > 0 && slides.every((id) => summary.slides.find((s) => s.id === id)?.hidden);
  return (
    <Group name="Slides">
      <NewSlideButton text />
      <LayoutButton />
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
  return (
    <Group name="Font">
      <FontControls />
    </Group>
  );
}

/** The Font group's controls; the mini toolbar's have no Highlight and no More Font Options. */
function FontControls({ mini = false }: { mini?: boolean }) {
  const { book, view } = useEnv();
  const state = useTextState();
  const [color, setColor] = useState('#c00000');
  const [highlight, setHighlight] = useState('#ffff00');
  const off = !state.any;
  // The notes keep one size: PowerPoint turns the sizes off there.
  const notes = view.state.editing?.id.endsWith(':notes') === true;
  const pickHighlight = (picked: string | null) => {
    if (picked !== null) setHighlight(picked);
    formatText(book, view, { highlight: picked });
  };
  const fonts = (query = '') =>
    fontListEntries(
      (family) => family === state.font,
      (family) => {
        rememberFont(family);
        formatText(book, view, { font: family });
      },
      query,
    ).filter(themeFontsLeftOut());
  return (
    <>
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
          disabled={notes}
          value={state.shown === undefined ? '' : String(state.shown)}
          width={56}
          menu={() =>
            SIZES.map((size) => ({
              label: String(size),
              checked: size === state.shown,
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
        disabled={off || notes}
        onClick={() => formatText(book, view, { size: stepSize(state.size, 1) })}
      />
      <Button
        label="Shrink Font Size"
        icon="shrink-font"
        disabled={off || notes}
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
      {!mini && (
        <SplitButton
          label="Highlight"
          icon="doc:highlight"
          disabled={off}
          style={{ '--swatch': highlight } as CSSProperties}
          onClick={() => formatText(book, view, { highlight })}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() => {
            const pick = pickHighlight;
            return [
              { type: 'heading', label: 'Highlight Color' },
              {
                type: 'custom',
                label: 'Highlight Colors',
                render: (close) => (
                  <Swatches rows={HIGHLIGHTS} value={undefined} onPick={pick} close={close} />
                ),
              },
              { type: 'divider' },
              eyedropperEntry(pick),
              { label: 'No Color', icon: 'doc:no-color', run: () => pick(null) },
            ];
          }}
        />
      )}
      <SplitButton
        label="Font Color"
        icon="font-color"
        disabled={off}
        style={{ '--swatch': color } as CSSProperties}
        onClick={() => formatText(book, view, { color })}
        menuRole="dialog"
        menuClassName="x-color-menu"
        menu={() =>
          colorMenu({
            value: state.color,
            theme: themeSwatches(book),
            onPick: (picked) => {
              if (picked !== null) setColor(picked);
              formatText(book, view, { color: picked });
            },
          })
        }
      />
      {!mini && (
        <MenuButton
          label="More Font Options"
          icon="more"
          disabled={off}
          chevron={false}
          menu={() => moreFontEntries(book, view)}
        />
      )}
    </>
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
  const changeCase = (kind: string) =>
    runOps(
      book,
      textTargets(book, view).map(
        (x) => ({ type: 'changeCase', target: x.id, from: x.from, to: x.to, case: kind }) as Op,
      ),
    );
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
      shortcut: 'mod+shift+-',
      checked: (run?.baseline ?? 0) < 0,
      run: () => formatText(book, view, { baseline: (run?.baseline ?? 0) < 0 ? 0 : -0.25 }),
    },
    {
      label: 'Superscript',
      icon: 'superscript',
      shortcut: 'mod+shift++',
      checked: (run?.baseline ?? 0) > 0,
      run: () => formatText(book, view, { baseline: (run?.baseline ?? 0) > 0 ? 0 : 0.3 }),
    },
    {
      label: 'Change Case',
      icon: 'doc:change-case',
      submenu: () =>
        (
          [
            ['Sentence case.', 'sentence'],
            ['lower case', 'lower'],
            ['UPPER CASE', 'upper'],
            ['Capitalize Each Word', 'capitalize'],
            ['tOGGLE cASE', 'toggle'],
          ] as const
        ).map(([label, kind]) => ({ label, run: () => changeCase(kind) })),
    },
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

/** Paragraph formatting the paragraph group has no room for (SLIDES-RIBBON-002). */
function moreParagraphEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  const at = textTargets(book, view)[0];
  let level = 1;
  try {
    level = at ? (book.deck.textFormat(at.id, at.from, at.to).paragraph.level ?? 1) : 1;
  } catch {
    level = 1;
  }
  let rtl = false;
  try {
    rtl = at ? book.deck.textFormat(at.id, at.from, at.to).paragraph.rtl === true : false;
  } catch {
    rtl = false;
  }
  return [
    {
      label: 'Numbering Library',
      icon: 'doc:numbering',
      submenu: () => numberingMenu(book, view),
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
      submenu: () => [
        ...[1, 1.5, 2, 2.5, 3].map((lines) => ({
          label: lines.toFixed(1),
          run: () => formatParagraphs(book, view, { lineSpacing: { percent: lines } }),
        })),
        { label: 'Line Spacing Options...', run: () => openParagraph(book, view) },
      ],
    },
    {
      label: 'Left To Right',
      icon: 'doc:left-to-right',
      checked: !rtl,
      run: () => formatParagraphs(book, view, { rtl: false }),
    },
    {
      label: 'Right To Left',
      icon: 'doc:right-to-left',
      checked: rtl,
      run: () => formatParagraphs(book, view, { rtl: true }),
    },
    {
      label: 'Paragraph Options',
      icon: 'doc:paragraph-options',
      run: () => openParagraph(book, view),
    },
  ];
}

function AlignGallery({ off }: { off: boolean }) {
  const { book, view } = useEnv();
  return (
    <Gallery
      label="Align"
      icon="align-left"
      disabled={off}
      keywords={['Align Left', 'Center', 'Align Right', 'Justify']}
      menu={() => {
        const at = textTargets(book, view)[0];
        let format;
        try {
          format = at ? book.deck.textFormat(at.id, at.from, at.to) : undefined;
        } catch {
          format = undefined;
        }
        return alignMenu(book, view, format?.paragraph.align, format?.body.anchor);
      }}
    />
  );
}

/** The mini toolbar's text controls, as PowerPoint for the web's (`160-mini-toolbar-text.png`):
 * the font's, then Format Painter and Align. */
export function MiniTextControls({ book, view }: Env) {
  const env = useMemo(() => ({ book, view }), [book, view]);
  return (
    <EnvContext value={env}>
      <MiniTextInner />
    </EnvContext>
  );
}

function MiniTextInner() {
  const state = useTextState();
  return (
    <>
      <div className="x-group" role="group" aria-label="Font">
        <FontControls mini />
      </div>
      <div className="x-group" role="group" aria-label="Paragraph">
        <PainterButton />
        <AlignGallery off={!state.any} />
      </div>
    </>
  );
}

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
        menuClassName="x-gallery"
        menu={() => bulletMenu(book, view)}
      />
      <AlignGallery off={off} />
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
  return (
    <Group name="Drawing">
      <MenuButton
        label="Shapes"
        icon="insert:shapes"
        menuClassName="sl-shapes-menu"
        menu={() => shapeEntries((preset) => view.set({ drawing: preset, focus: 'slide' }))}
      />
      <DrawingControls book={book} view={view} />
    </Group>
  );
}

function EditingGroup() {
  const { view } = useEnv();
  // Find is a built-in a host may replace (extensions/builtIns.ts), and the group is Find's.
  const searching = useBuiltIn('usual-office.find');
  if (!searching) return null;
  return (
    <Group name="Editing">
      <SplitButton
        label="Find"
        icon="find"
        shortcut="mod+f"
        onClick={() => view.set({ finding: 'find' })}
        menu={() => [
          {
            label: 'Find',
            icon: 'find',
            shortcut: 'mod+f',
            run: () => view.set({ finding: 'find' }),
          },
          {
            label: 'Replace',
            icon: 'replace',
            shortcut: 'mod+h',
            run: () => view.set({ finding: 'replace' }),
          },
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
  const { book, view } = useEnv();
  return (
    <RibbonTab label="Insert">
      <Group name="Slides">
        <NewSlideButton text />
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
  const ruler = useView(view, (s) => s.ruler);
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
        <Button
          label="Ruler"
          icon="doc:ruler"
          text
          pressed={ruler && mode === 'normal'}
          disabled={mode !== 'normal'}
          onClick={() => view.set({ ruler: !ruler })}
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

/** When the pointer last went down on the slide: selections it makes choose a tab. */
// Per page by nature: there is one pointer, and a press is in one editor at a time.
let pointerAt = -Infinity;
export function notePointer(): void {
  pointerAt = performance.now();
}

/** As PowerPoint for the web: selecting objects chooses their contextual tab, from whichever
 * tab was chosen, with a click on the slide; a click that puts the caret in an object's text
 * (selecting it on the way) chooses Home. A paste or a menu's selection keeps the tab. */
function useContextualSwitch(view: SlidesView, tab: string | undefined) {
  const objects = useView(view, (s) => s.objects);
  const editing = useView(view, (s) => s.editing?.id);
  const last = useRef({ objects, editing, switched: 0 });
  const instance = useEditorInstance();
  useEffect(() => {
    const before = last.current;
    last.current = { ...before, objects, editing };
    if (editing) {
      if (!before.editing && performance.now() - before.switched < 600)
        setRibbonTab({ tab: 'Home' }, instance);
      return;
    }
    const changed =
      objects.length !== before.objects.length ||
      objects.some((id) => !before.objects.includes(id));
    if (changed && objects.length && tab && performance.now() - pointerAt < 1500) {
      setRibbonTab({ tab }, instance);
      last.current.switched = performance.now();
    }
  }, [objects, editing, tab, instance]);
}

/** Gates each Slides ribbon tab: keeps it mounted for command search while memoizing its subtree
 * so switching tabs or root ribbon updates never re-render hidden tabs. */
const SlidesTabBody = memo(function SlidesTabBody({ Commands }: { Commands: ComponentType }) {
  return <Commands />;
});

function contextualTabKey(book: SlidesBook, view: SlidesView): string {
  if (view.state.mode === 'master') return 'master';
  if (!view.state.objects.length) return 'none';
  const ctx = INSERT_TABS.contextual(book, view);
  const ctxName = ctx[0]?.name ?? '';
  const hasShape = selectedObjects(book, view).some(
    (o) =>
      o.kind === 'shape' || o.kind === 'textBox' || o.kind === 'connector' || o.kind === 'group',
  );
  return `${hasShape ? 'shape' : ''}:${ctxName}`;
}

export const SlidesRibbon = memo(function SlidesRibbon({ book, view }: Env) {
  const env = useMemo(() => ({ book, view }), [book, view]);
  const subscribeBoth = useCallback(
    (listener: () => void) => {
      const stopBook = book.subscribe(listener);
      const stopView = view.subscribe(listener);
      return () => {
        stopBook();
        stopView();
      };
    },
    [book, view],
  );
  const getKey = useCallback(() => contextualTabKey(book, view), [book, view]);
  // Subscribe only to the derived contextual-tab key string (NOT global `book.version`), so
  // typing or editing inside a selected shape never re-renders root SlidesRibbon!
  const tabKey = useSyncExternalStore(subscribeBoth, getKey);
  const master = tabKey === 'master';
  const viewing = useViewing(book);
  const tabs = useMemo(() => {
    if (master) return MASTER_TABS;
    const shapes = tabKey.startsWith('shape:');
    const contextual = INSERT_TABS.contextual(book, view);
    return withContextual(shapes ? WITH_SHAPE : TABS, contextual);
    // Recompute tab array only when the derived contextual tab key changes.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [book, view, master, tabKey]);
  const contextualTabName = master ? undefined : tabs[TABS.length]?.name;
  useContextualSwitch(view, contextualTabName);
  const end = useMemo(() => <ModeMenu book={book} view={view} />, [book, view]);
  const renderTab = useCallback(
    (Commands: ComponentType) => <SlidesTabBody Commands={Commands} />,
    [],
  );
  return (
    <EnvContext value={env}>
      <div className="x-ribbon-slot">
        <Ribbon
          tabs={tabs}
          tabListLabel="Presentation commands"
          {...(master ? {} : { contextualFrom: TABS.length })}
          viewing={viewing}
          end={end}
          renderTab={renderTab}
          syncActiveTab
        />
      </div>
    </EnvContext>
  );
});
