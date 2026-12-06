// The tab row (File, Home, Insert, Page Layout, Formulas, Data, Review) and the ribbon's card under it,
// as Excel for the web's simplified ribbon. Every tab's controls stay mounted, the tabs not shown
// hidden, so that the search finds every command (see `commands.ts`). A tab is added here.

import {
  type ComponentType,
  type KeyboardEvent,
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { type Editor, EditorContext, useEditor } from '../editor.tsx';
import { useLatest } from '../useLatest.ts';
import { resetRibbonTab, setRibbonTab, useRibbonTab, useSearching } from './commands.ts';
import { MenuButton, TabContext } from './controls.tsx';
import { openCommentsPane } from '../comments/CommentsPane.tsx';
import { COMMENTS_PANE } from '../comments/navigate.ts';
import { closePane, usePaneId } from './hosts.tsx';
import { resetSheetMode, SHEET_MODES, setSheetMode, useSheetMode } from '../sheetMode.ts';
import { useContextualTabs } from './contextualTabs.ts';
import { DataRibbon } from './DataRibbon.tsx';
import { useFileMenu } from './FileMenu.tsx';
import { FormulasRibbon } from './FormulasRibbon.tsx';
import { DrawRibbon } from './draw/DrawRibbon.tsx';
import { HelpRibbon } from './HelpRibbon.tsx';
import { HomeRibbon, PaintFormat } from './HomeRibbon.tsx';
import { Icon } from './Icon.tsx';
import { InsertRibbon } from './InsertRibbon.tsx';
import { KeyTips } from './KeyTips.tsx';
import { LayoutRibbon } from './LayoutRibbon.tsx';
import { ViewRibbon } from './ViewRibbon.tsx';
import { ReviewRibbon } from './ReviewRibbon.tsx';
import { Dropdown, MenuEntries, useDropdown } from './menu.tsx';

/** A ribbon tab: its name, and what it shows. */
export type RibbonTabSpec = { name: string; Commands: ComponentType; keyTip?: string };

/** The tabs of a sheet's ribbon, in order. */
const SHEET_TABS: readonly RibbonTabSpec[] = [
  { name: 'Home', keyTip: 'H', Commands: HomeRibbon },
  { name: 'Insert', keyTip: 'N', Commands: InsertRibbon },
  { name: 'Page Layout', keyTip: 'P', Commands: LayoutRibbon },
  { name: 'Formulas', keyTip: 'M', Commands: FormulasRibbon },
  { name: 'Data', keyTip: 'A', Commands: DataRibbon },
  { name: 'Review', keyTip: 'R', Commands: ReviewRibbon },
  { name: 'View', keyTip: 'W', Commands: ViewRibbon },
  { name: 'Help', keyTip: 'Y1', Commands: HelpRibbon },
  { name: 'Draw', keyTip: 'JI', Commands: DrawRibbon },
];

export function WorkbookRibbon() {
  const contextual = useContextualTabs();
  return (
    <>
      <PaintFormat />
      <Ribbon tabs={[...SHEET_TABS, ...contextual]} />
    </>
  );
}

/**
 * The editor the tabs not shown are given: always the same object, so that they are not drawn
 * again each time the editor changes (a key, a click), and reading through to the editor as it
 * is, so that whatever they do when used acts on it. Nothing of a hidden tab is seen; it is drawn
 * again when shown, and while the search box is open, which reads every tab's commands.
 */
function liveEditor(current: () => Editor): Editor {
  return new Proxy({} as Editor, { get: (_, key) => Reflect.get(current(), key) });
}

/** A tab's commands: see `liveEditor`. */
const TabBody = memo(function TabBody({
  Commands,
  shown,
}: {
  Commands: ComponentType;
  shown: boolean;
}) {
  const editor = useEditor();
  const searching = useSearching();
  const latest = useLatest(editor);
  const standIn = useMemo(() => liveEditor(latest), [latest]);
  const body = useMemo(() => <Commands />, [Commands]);
  return <EditorContext value={shown || searching ? editor : standIn}>{body}</EditorContext>;
});

/**
 * File, then `tabs`: the ribbon of a kind of tab (decision 0020). The tab chosen is kept across
 * kinds; where a kind has no tab of its name, its first is shown.
 */
export function Ribbon({ tabs }: { tabs: readonly RibbonTabSpec[] }) {
  const editor = useEditor();
  const { tab: chosen, collapsed } = useRibbonTab();
  const viewing = useSheetMode() === 'Viewing';
  const active = tabs.some((t) => t.name === chosen) ? chosen : tabs[0]?.name;
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const underline = useRef<HTMLSpanElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [moved, setMoved] = useState(false);
  const file = useDropdown();
  const fileEntries = useFileMenu();
  const index = Math.max(
    0,
    tabs.findIndex((t) => t.name === active),
  );

  useEffect(
    () => () => {
      resetRibbonTab();
      resetSheetMode();
    },
    [],
  );
  useLayoutEffect(() => {
    if (active && active !== chosen) setRibbonTab({ tab: active });
  }, [active, chosen]);

  // The green underline, under the chosen tab's text; it slides when another is chosen.
  useLayoutEffect(() => {
    const line = underline.current;
    const tab = buttons.current[index];
    const text = tab?.querySelector('span');
    if (line === null || tab == null || text == null) return;
    const row = line.parentElement?.getBoundingClientRect();
    const box = text.getBoundingClientRect();
    line.style.width = `${box.width}px`;
    line.style.transform = `translateX(${box.left - (row?.left ?? 0)}px)`;
  });

  function select(name: string) {
    setMoved(true);
    setRibbonTab({ tab: name, collapsed: false });
  }

  function onTabKey(event: KeyboardEvent, at: number) {
    const n = tabs.length;
    const next =
      event.key === 'ArrowRight'
        ? (at + 1) % n
        : event.key === 'ArrowLeft'
          ? (at + n - 1) % n
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? n - 1
              : undefined;
    const tab = next === undefined ? undefined : tabs[next];
    if (tab === undefined || next === undefined) return;
    event.preventDefault();
    select(tab.name);
    buttons.current[next]?.focus();
  }

  return (
    <div ref={area} className="x-ribbon-area">
      <div className="x-tab-row">
        <button
          type="button"
          className="x-tab x-file"
          data-sheet-key-tip="F"
          aria-haspopup="menu"
          aria-expanded={file.open}
          onPointerDown={(e) => e.preventDefault()}
          onClick={(e) => file.toggle(e.currentTarget)}
        >
          <span data-text="File">File</span>
        </button>
        <Dropdown state={file} label="File" className="x-file-menu">
          {() => <MenuEntries entries={fileEntries()} />}
        </Dropdown>
        <div className="x-tabs" role="tablist" aria-label="Workbook commands">
          {tabs.map(({ name, keyTip }, at) => (
            <button
              key={name}
              ref={(button) => {
                buttons.current[at] = button;
              }}
              type="button"
              id={`${id}-tab-${at}`}
              role="tab"
              className={at >= SHEET_TABS.length ? 'x-tab x-contextual-tab' : 'x-tab'}
              aria-selected={active === name}
              aria-controls={`${id}-panel-${at}`}
              data-sheet-key-tip={keyTip ?? `J${name[0]}`}
              tabIndex={active === name ? 0 : -1}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                select(name);
                editor.focusGrid();
              }}
              onKeyDown={(event) => onTabKey(event, at)}
            >
              <span data-text={name}>{name}</span>
            </button>
          ))}
          <span
            ref={underline}
            className="x-tab-underline"
            data-moved={moved || undefined}
            aria-hidden="true"
          />
        </div>
        <div className="x-mode">
          <ModeMenu />
          <CommentsButton />
        </div>
        {/* After Editing and Comments: the ribbon collapsed to its tabs, or shown again. */}
        <button
          type="button"
          className="x-ribbon-toggle"
          aria-label={collapsed ? 'Expand the ribbon' : 'Collapse the ribbon'}
          aria-expanded={!collapsed}
          data-sheet-key-tip="ZR"
          data-tip={collapsed ? 'Expand the ribbon' : 'Collapse the ribbon'}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setRibbonTab({ collapsed: !collapsed });
            editor.focusGrid();
          }}
        >
          <Icon icon={collapsed ? 'chevron-down' : 'chevron-up'} size={16} />
        </button>
      </div>
      <div className="x-ribbon" hidden={collapsed} data-viewing={viewing || undefined}>
        {tabs.map(({ name, Commands }, at) => (
          <TabContext key={name} value={name}>
            <div
              className="x-tab-panel"
              id={`${id}-panel-${at}`}
              role="tabpanel"
              aria-labelledby={`${id}-tab-${at}`}
              hidden={active !== name}
              inert={viewing}
            >
              <TabBody Commands={Commands} shown={active === name} />
            </div>
          </TabContext>
        ))}
      </div>
      <KeyTips area={area} />
    </div>
  );
}

/** Excel for the web's mode menu: Editing, or Viewing, where nothing in the workbook changes. */
const MODE_ICON = { Editing: 'review:editing', Viewing: 'review:viewing' } as const;

function ModeMenu() {
  const mode = useSheetMode();
  return (
    <MenuButton
      label={mode}
      text
      icon={MODE_ICON[mode]}
      menu={() =>
        SHEET_MODES.map((choice) => ({
          label: choice,
          icon: MODE_ICON[choice],
          checked: choice === mode,
          run: () => setSheetMode(choice),
        }))
      }
    />
  );
}

/** The Comments pane, opened or closed, as Review › Show Comments. */
function CommentsButton() {
  const open = usePaneId() === COMMENTS_PANE;
  return (
    <button
      type="button"
      className="x-btn doc-comments-button"
      aria-label="Comments"
      aria-pressed={open}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => (open ? closePane() : openCommentsPane())}
    >
      <Icon icon="review:show-comments" size={16} />
      <span>Comments</span>
    </button>
  );
}
