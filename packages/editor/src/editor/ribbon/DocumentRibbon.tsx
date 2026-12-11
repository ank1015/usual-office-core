// The tab row (File, Home, Insert, Page Layout, Formulas, Data, Review) and the ribbon's card under it,
// as Excel for the web's simplified ribbon. Every tab's controls stay mounted, the tabs not shown
// hidden, so that the search finds every command (see `commands.ts`). A tab is added here.

import {
  type ComponentType,
  type KeyboardEvent,
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { useEditorInstance } from '../../host.tsx';
import { resetRibbonTab, setRibbonTab, useRibbonTab, useSearching } from './commands.ts';
import { TabContext } from './controls.tsx';
import { TabActiveContext } from './tabActive.ts';
import { useEditorFocus } from '../editorFocus.ts';
import { useFileMenu } from './FileMenu.tsx';
import { Icon } from './Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from './menu.tsx';
import { useExtensionTabs } from '../../extensions/ExtensionRibbon.tsx';

/** A ribbon tab: its name, and what it shows. */
export type RibbonTabSpec = { name: string; Commands: ComponentType; keyTip?: string };

function FileEntries() {
  const entries = useFileMenu();
  return <MenuEntries entries={entries()} />;
}
function FileButton({ keyTip }: { keyTip?: string | undefined }) {
  const file = useDropdown();
  return (
    <>
      <button
        type="button"
        className="x-tab x-file"
        data-sheet-key-tip={keyTip}
        aria-haspopup="menu"
        aria-expanded={file.open}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => file.toggle(e.currentTarget)}
      >
        <span data-text="File">File</span>
      </button>
      <Dropdown state={file} label="File" className="x-file-menu">
        {() => <FileEntries />}
      </Dropdown>
    </>
  );
}
export const Ribbon = memo(function Ribbon({
  tabs: ownTabs,
  end,
  areaRef,
  tabListLabel = 'Document commands',
  contextualFrom: ownContextualFrom,
  keyTips,
  viewing,
  focusOnToggle,
  syncActiveTab,
  onUnmount,
  renderTab,
  after,
}: {
  tabs: readonly RibbonTabSpec[];
  end?: ReactNode;
  areaRef?: RefObject<HTMLDivElement | null>;
  tabListLabel?: string;
  contextualFrom?: number;
  keyTips?: boolean;
  viewing?: boolean;
  focusOnToggle?: boolean;
  syncActiveTab?: boolean;
  onUnmount?: () => void;
  renderTab?: (Commands: ComponentType, shown: boolean) => ReactNode;
  after?: ReactNode;
}) {
  // The editor's tabs, then those the extensions add.
  const { tabs, contextualFrom } = useExtensionTabs(ownTabs, ownContextualFrom);
  const focus = useEditorFocus();
  const { tab: chosen, collapsed } = useRibbonTab();
  const editor = useEditorInstance();
  const searching = useSearching();
  const active = tabs.some((t) => t.name === chosen) ? chosen : tabs[0]?.name;
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const underline = useRef<HTMLSpanElement>(null);
  const [moved, setMoved] = useState(false);
  const index = Math.max(
    0,
    tabs.findIndex((t) => t.name === active),
  );
  const onUnmountRef = useRef(onUnmount);
  useLayoutEffect(() => {
    onUnmountRef.current = onUnmount;
  }, [onUnmount]);

  useEffect(
    () => () => {
      resetRibbonTab(editor);
      onUnmountRef.current?.();
    },
    [editor],
  );

  useLayoutEffect(() => {
    if (syncActiveTab && active && active !== chosen) setRibbonTab({ tab: active }, editor);
  }, [syncActiveTab, active, chosen, editor]);

  // The green underline, under the chosen tab's text; it slides when another is chosen.
  useLayoutEffect(() => {
    const position = () => {
      const line = underline.current;
      const tab = tabs[index] ? buttons.current[index] : undefined;
      const text = tab?.querySelector('span');
      if (line === null || tab == null || text == null) return;
      const row = line.parentElement?.getBoundingClientRect();
      const box = text.getBoundingClientRect();
      line.style.width = `${box.width}px`;
      line.style.transform = `translateX(${box.left - (row?.left ?? 0)}px)`;
    };
    position();
    const row = underline.current?.parentElement;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(position);
    observer.observe(row);
    return () => observer.disconnect();
  }, [index, tabs]);

  function select(name: string) {
    setMoved(true);
    setRibbonTab({ tab: name, collapsed: false }, editor);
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
    <div ref={areaRef} className="x-ribbon-area">
      <div className="x-tab-row">
        <FileButton keyTip={keyTips ? 'F' : undefined} />
        <div className="x-tabs" role="tablist" aria-label={tabListLabel}>
          {tabs.map(({ name, keyTip }, at) => (
            <button
              key={name}
              ref={(button) => {
                buttons.current[at] = button;
              }}
              type="button"
              id={`${id}-tab-${at}`}
              role="tab"
              className={
                contextualFrom !== undefined && at >= contextualFrom
                  ? 'x-tab x-contextual-tab'
                  : 'x-tab'
              }
              aria-selected={active === name}
              aria-controls={`${id}-panel-${at}`}
              data-sheet-key-tip={keyTips ? (keyTip ?? `J${name[0]}`) : undefined}
              tabIndex={active === name ? 0 : -1}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                select(name);
                focus();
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
        {end}
        {/* After Editing and Comments: the ribbon collapsed to its tabs, or shown again. */}
        <button
          type="button"
          className="x-ribbon-toggle"
          aria-label={collapsed ? 'Expand the ribbon' : 'Collapse the ribbon'}
          aria-expanded={!collapsed}
          data-sheet-key-tip={keyTips ? 'ZR' : undefined}
          data-tip={collapsed ? 'Expand the ribbon' : 'Collapse the ribbon'}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setRibbonTab({ collapsed: !collapsed }, editor);
            if (focusOnToggle) focus();
          }}
        >
          <Icon icon={collapsed ? 'chevron-down' : 'chevron-up'} size={16} />
        </button>
      </div>
      <div className="x-ribbon" hidden={collapsed} data-viewing={viewing || undefined}>
        {tabs.map(({ name, Commands }, at) => {
          const shown = active === name;
          return (
            <TabContext key={name} value={name}>
              <TabActiveContext value={shown || searching}>
                <div
                  className="x-tab-panel"
                  id={`${id}-panel-${at}`}
                  role="tabpanel"
                  aria-labelledby={`${id}-tab-${at}`}
                  hidden={!shown}
                  inert={viewing || undefined}
                >
                  {renderTab ? renderTab(Commands, shown) : <Commands />}
                </div>
              </TabActiveContext>
            </TabContext>
          );
        })}
      </div>
      {after}
    </div>
  );
});
