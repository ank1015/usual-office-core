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
import {
  resetRibbonTab,
  type RibbonDisplay,
  setRibbonTab,
  useRibbonTab,
  useSearching,
} from './commands.ts';
import { TabContext } from './controls.tsx';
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
  const { tab: chosen, collapsed, display } = useRibbonTab();
  const active = tabs.some((t) => t.name === chosen) ? chosen : tabs[0]?.name;
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const underline = useRef<HTMLSpanElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [moved, setMoved] = useState(false);
  const file = useDropdown();
  const options = useDropdown();
  const fileEntries = useFileMenu();
  const index = Math.max(
    0,
    tabs.findIndex((t) => t.name === active),
  );

  useEffect(() => resetRibbonTab, []);
  useLayoutEffect(() => {
    if (active && active !== chosen) setRibbonTab({ tab: active });
  }, [active, chosen]);

  useEffect(() => {
    if (display === 'always') return;
    const compact = window.matchMedia('(max-height: 650px)');
    function onResize() {
      if (display === 'auto') setRibbonTab({ collapsed: compact.matches });
    }
    function onOutside(event: PointerEvent) {
      if (event.target instanceof Node && area.current?.contains(event.target)) return;
      if (display === 'tabs' || compact.matches) setRibbonTab({ collapsed: true });
    }
    compact.addEventListener('change', onResize);
    window.addEventListener('pointerdown', onOutside);
    return () => {
      compact.removeEventListener('change', onResize);
      window.removeEventListener('pointerdown', onOutside);
    };
  }, [display]);

  function changeDisplay(next: RibbonDisplay) {
    setRibbonTab({
      display: next,
      collapsed:
        next === 'tabs' || (next === 'auto' && window.matchMedia('(max-height: 650px)').matches),
    });
    editor.focusGrid();
  }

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
      </div>
      <div className="x-ribbon" hidden={collapsed}>
        {tabs.map(({ name, Commands }, at) => (
          <TabContext key={name} value={name}>
            <div
              className="x-tab-panel"
              id={`${id}-panel-${at}`}
              role="tabpanel"
              aria-labelledby={`${id}-tab-${at}`}
              hidden={active !== name}
            >
              <TabBody Commands={Commands} shown={active === name} />
            </div>
          </TabContext>
        ))}
        <div className="x-ribbon-end">
          <button
            type="button"
            className="x-btn"
            aria-label="Ribbon Display Options"
            data-sheet-key-tip="ZR"
            aria-haspopup="menu"
            aria-expanded={options.open}
            data-tip="Ribbon Display Options"
            onPointerDown={(e) => e.preventDefault()}
            onClick={(e) => options.toggle(e.currentTarget)}
          >
            <Icon icon="chevron-down" size={16} />
          </button>
          <Dropdown state={options} label="Ribbon Display Options">
            {() => (
              <MenuEntries
                entries={[
                  { type: 'heading', label: 'Show Ribbon' },
                  {
                    label: 'Always Show',
                    checked: display === 'always',
                    run: () => changeDisplay('always'),
                  },
                  {
                    label: 'Show tabs only',
                    checked: display === 'tabs',
                    run: () => changeDisplay('tabs'),
                  },
                  {
                    label: 'Automatically hide',
                    checked: display === 'auto',
                    run: () => changeDisplay('auto'),
                  },
                ]}
              />
            )}
          </Dropdown>
        </div>
      </div>
      {collapsed ? (
        <button
          type="button"
          className="x-ribbon-expand"
          aria-label="Show the ribbon"
          data-sheet-key-tip="ZR"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setRibbonTab({ collapsed: false });
            editor.focusGrid();
          }}
        >
          <Icon icon="chevron-down" size={16} />
        </button>
      ) : null}
      <KeyTips area={area} />
    </div>
  );
}
