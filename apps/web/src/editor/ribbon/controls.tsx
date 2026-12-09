// The ribbon's building blocks: Excel for the web's simplified (single-line) ribbon. A tab is
// a component in its own file (`HomeRibbon.tsx`, `InsertRibbon.tsx`…) listed in
// `DocumentRibbon.tsx`; it returns a `RibbonTab` of `Group`s of controls:
//
//   export function InsertRibbon() {
//     const editor = useEditor();
//     return (
//       <RibbonTab>
//         <Group name="Tables">
//           <MenuButton label="PivotTable" icon="insert:pivot-table" text menu={() => […]} />
//           <Button label="Table" icon="insert:table" text onClick={…} />
//         </Group>
//         <Group name="Comments" more={<Button label="Notes" … />}>…</Group>
//       </RibbonTab>
//     );
//   }
//
// - `RibbonTab`: one row of groups. As the window narrows, whole groups move, from the right,
//   into its ⋯ overflow menu, under their name as a heading; a group's `more` controls are
//   always there (Home's "Cells: Delete ›"). Groups may sit inside fragments or components.
// - `Group name`: controls split from the next group by a thin divider. `name` is its heading
//   in the overflow menu, and its accessible name.
// - `Button`: an icon (`icon`, see `Icon.tsx`), with its label beside it when `text` is set.
//   `label` is its accessible name and its tooltip's first words; `shortcut` (as the shortcut
//   registry writes keys: `mod+b`) is shown after it, as ⌘B or Ctrl+B. `pressed` makes it a
//   toggle (Bold). Without `onClick`, or `disabled`, it is greyed.
// - `SplitButton`: Excel's icon + ⌄: the main part does the default (`onClick`), the ⌄ (named
//   "<label> options") drops down `menu`.
// - `MenuButton`: the whole button (icon, label, ⌄) drops down `menu`.
// - `ComboBox`: an editable box with ⌄ (font, size, number format): typing then Enter commits
//   (`onCommit`), the ⌄ or a click drops down `menu`.
// - `Joined`: puts combo boxes side by side in one border (font + size).
// - `Gallery`: tiles in a dropdown (cell styles, table styles): `<Tiles>` inside a `custom`
//   menu entry, as a `MenuButton`'s or `SplitButton`'s `menu`.
// - Menus are data, `MenuEntry[]` from `menu.tsx`: items (`label`, `icon`, `shortcut`, `run`,
//   `checked`, `disabled`, `submenu`), `{ type: 'heading' }` (Excel's bold section titles),
//   `{ type: 'divider' }`, and `{ type: 'custom', render: (close) => … }` for anything else (a
//   colour grid). Start a menu with its heading when Excel's has one.
// - Dialogs and task panes: never in a control's state (the control may be in the overflow
//   menu, which closes). `openDialog((close) => <RibbonDialog title close submit>…)` and
//   `openPane({ id, title, render, menu? })` from `hosts.tsx` show them, one of each at a time.
//   `RibbonDialog` is Excel's dialog: a centred card over a dimmed page, green title, ✕ and
//   Escape cancel, a green primary button (`action`, `submit`), `buttons` for more; its fields
//   are `RibbonField`s. A pane is Excel's task pane: 320px on the right of the grid, which
//   narrows, with its title, ⋯ (`menu`) and ✕; Escape closes it. Format Cells
//   (`home/FormatCellsPane.tsx`) is an example: cards, each opening a page.
// - Any dropdown of your own (a box that is not a ribbon control): `useDropdown()` and
//   `<Dropdown state label>{() => <MenuEntries entries={…} />}</Dropdown>` from `menu.tsx`.
// - Look and motion: `excel.css` has Excel's colours as `--x-…` tokens on `.editor`, Fluent's
//   motion (`--x-ease`, `--x-fast` 167ms, `--x-normal` 267ms, `--x-slow` 367ms) and the classes
//   of menus (`x-menu`), dialogs (`x-dialog`), panes (`x-pane`) and tooltips; a tab adds
//   only what is its own, in its own CSS file.
// - Icons: `Icon.tsx` says how to draw one. A tab keeps its own sprite,
//   `public/ribbon-<tab>.svg`, and names its icons `<tab>:<name>`.
//
// Every control registers itself for the search box (`commands.ts`), with its tab and group,
// while mounted: a tab needs nothing more for its commands to be found and run by name. In the
// overflow menu, each control draws itself as a menu item: a button as an item, a split button
// as a split item, a menu button or combo box as an item with a submenu.
//
// Each control keeps the keyboard on the cells: pressing one does not take the focus from the
// formula bar's input (AGENTS.md), and closing a menu gives the keyboard back to the cells.

import {
  createContext,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  memo,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

import { EditorContext } from '../editor.tsx';
import { useEditorFocus } from '../editorFocus.ts';
import { type Command, registerCommand } from './commands.ts';
import { useRibbonEnv } from './env.ts';
import { Icon, type IconRef } from './Icon.tsx';
import {
  Dropdown,
  type DropdownState,
  entriesOf,
  focusFirst,
  MenuCloseContext as MenuCloseContextValue,
  placeUnder,
  type MenuEntry,
  MenuEntries,
  MenuItemView,
  shortcutText,
  useDropdown,
} from './menu.tsx';

export { openDialog, openPane, closeDialog, closePane } from './hosts.tsx';
export { type MenuEntry, shortcutText, IS_MAC } from './menu.tsx';
export { Icon } from './Icon.tsx';

/** Where a control is drawn: in the ribbon's row, or as an item of the overflow menu. */
type Place = 'ribbon' | 'menu' | 'stash';
const PlaceContext = createContext<Place>('ribbon');
/** The tab and group a control is in, for the search. */
export const TabContext = createContext('');
const GroupContext = createContext('');

type Overflow = {
  register: (id: string, el: HTMLElement, more: boolean) => () => void;
  hidden: ReadonlySet<string>;
  slots: ReadonlyMap<string, HTMLElement>;
  openOverflow: () => void;
  /** Closes the overflow menu: what choosing one of its items does. */
  closeOverflow: () => void;
};
const OverflowContext = createContext<Overflow | null>(null);

/** The overflow button's width with its divider, kept free when anything overflows. */
const OVERFLOW_WIDTH = 52;

/** Registers a control's command for the search while it is mounted. */
function useCommand(command: Omit<Command, 'tab' | 'group'>) {
  const place = useContext(PlaceContext);
  const tab = useContext(TabContext);
  const group = useContext(GroupContext);
  const latest = useRef({ ...command, tab, group });
  useLayoutEffect(() => {
    latest.current = { ...command, tab, group };
  });
  useEffect(() => {
    if (place === 'menu' || tab === '') return;
    return registerCommand(() => latest.current);
  }, [place, tab]);
}

/** Shows a control's tooltip: its name, then its shortcut. See `Tooltips.tsx`. */
function tip(label: string, tooltip: string | undefined, shortcut: string | undefined) {
  return {
    'data-tip': tooltip ?? label,
    'data-tip-key': shortcut === undefined ? undefined : shortcutText(shortcut),
  };
}

const keep = (e: { preventDefault: () => void }) => e.preventDefault();

type Common = {
  /** The accessible name, the tooltip and the search's name. */
  label: string;
  icon?: IconRef | undefined;
  /** Shows the label beside the icon, or this text. */
  text?: boolean | string | undefined;
  /** The tooltip, when not the label. */
  tooltip?: string | undefined;
  /** Keys as the shortcut registry writes them (`mod+b`). */
  shortcut?: string | undefined;
  disabled?: boolean | undefined;
  /** More words the search finds it by. */
  keywords?: string[] | undefined;
};

const Face = memo(function Face({
  icon,
  text,
  label,
}: {
  icon?: IconRef | undefined;
  text?: boolean | string | undefined;
  label: string;
}) {
  return (
    <>
      {icon === undefined ? null : <Icon icon={icon} />}
      {text ? <span className="x-btn-text">{text === true ? label : text}</span> : null}
    </>
  );
});

const Chevron = memo(function Chevron() {
  return (
    <span className="x-chevron" aria-hidden="true">
      <Icon icon="chevron-down" size={12} />
    </span>
  );
});

/** A named style option, with the same command in search and narrow-window overflow. */
export function RibbonCheckbox({
  label,
  checked,
  toggle,
}: {
  label: string;
  checked: boolean;
  toggle: () => void;
}) {
  const place = useContext(PlaceContext);
  useCommand({ label, run: toggle });
  if (place === 'stash') return null;
  return (
    <label className="x-check">
      <input type="checkbox" checked={checked} onChange={toggle} />
      {label}
    </label>
  );
}

/** A ribbon button: an icon, with its label when `text`. */
export function Button({
  label,
  icon,
  text,
  tooltip,
  shortcut,
  disabled,
  keywords,
  pressed,
  onClick,
  onDoubleClick,
}: Common & {
  pressed?: boolean | undefined;
  onClick?: () => void;
  onDoubleClick?: (() => void) | undefined;
}) {
  const { shortcutForLabel } = useRibbonEnv();
  shortcut = shortcutForLabel?.(label) ?? shortcut;
  const place = useContext(PlaceContext);
  const off = disabled === true || onClick === undefined;
  useCommand({ label, icon, shortcut, keywords, disabled: off, run: onClick });
  if (place === 'stash') return null;
  if (place === 'menu')
    return (
      <MenuItemView
        entry={{
          label,
          icon,
          shortcut,
          disabled: off,
          run: onClick,
          ...(pressed === undefined ? {} : { checked: pressed }),
        }}
      />
    );
  return (
    <button
      type="button"
      className={text ? 'x-btn x-btn-labelled' : 'x-btn'}
      aria-label={label}
      aria-pressed={pressed}
      disabled={off}
      {...tip(label, tooltip, shortcut)}
      onPointerDown={keep}
      onClick={(event) => {
        if (!onDoubleClick || event.detail < 2) onClick?.();
      }}
      onDoubleClick={onDoubleClick}
    >
      <Face icon={icon} text={text} label={label} />
    </button>
  );
}

type MenuProps = {
  /** The dropdown's items, made when it opens. */
  menu: () => MenuEntry[];
  /** The dropdown's accessible name, when not the control's label. */
  menuLabel?: string | undefined;
  /** `dialog` for a picker that is not a list of items (a colour grid). */
  menuRole?: 'menu' | 'dialog' | undefined;
  menuClassName?: string | undefined;
};

/** Opens a control's dropdown for the search: under it, or the overflow menu it is in. */
function useOpener(state: DropdownState, button: { current: HTMLElement | null }) {
  const overflow = useContext(OverflowContext);
  return () => {
    const el = button.current;
    if (el !== null && el.offsetParent !== null) state.show(el);
    else overflow?.openOverflow();
  };
}

/** Excel's split button: the main part does the default, the ⌄ drops down its menu. */
export function SplitButton({
  label,
  icon,
  text,
  tooltip,
  shortcut,
  disabled,
  keywords,
  pressed,
  onClick,
  menu,
  menuLabel,
  menuRole,
  menuClassName,
  arrowLabel,
  arrowDisabled,
  style,
}: Common &
  MenuProps & {
    pressed?: boolean | undefined;
    onClick?: (() => void) | undefined;
    /** The ⌄'s accessible name; "<label> options" by default. */
    arrowLabel?: string | undefined;
    arrowDisabled?: boolean | undefined;
    /** For the main part: `--swatch` colours the bar under Fill Color's icon. */
    style?: CSSProperties | undefined;
  }) {
  const { shortcutForLabel } = useRibbonEnv();
  shortcut = shortcutForLabel?.(label) ?? shortcut;
  const place = useContext(PlaceContext);
  const state = useDropdown();
  const arrow = useRef<HTMLButtonElement>(null);
  const off = disabled === true || onClick === undefined;
  useCommand({
    label,
    icon,
    shortcut,
    keywords,
    disabled: off,
    run: onClick,
    entries: menu,
    open: useOpener(state, arrow),
  });
  if (place === 'stash') return null;
  if (place === 'menu')
    return (
      <MenuItemView
        entry={{
          label,
          icon,
          shortcut,
          disabled: off && arrowDisabled === true,
          run: off ? undefined : onClick,
          submenu: menu,
          submenuLabel: menuLabel,
        }}
      />
    );
  return (
    <span className="x-split" data-open={state.open || undefined}>
      <button
        type="button"
        className={text ? 'x-btn x-btn-labelled x-split-main' : 'x-btn x-split-main'}
        aria-label={label}
        aria-pressed={pressed}
        disabled={off}
        style={style}
        {...tip(label, tooltip, shortcut)}
        onPointerDown={keep}
        onClick={onClick}
      >
        <Face icon={icon} text={text} label={label} />
      </button>
      <button
        ref={arrow}
        type="button"
        className="x-btn x-split-arrow"
        aria-label={arrowLabel ?? `${label} options`}
        aria-haspopup={menuRole ?? 'menu'}
        aria-expanded={state.open}
        disabled={arrowDisabled}
        {...tip(label, tooltip, shortcut)}
        onPointerDown={keep}
        onClick={(e) => state.toggle(e.currentTarget.parentElement ?? e.currentTarget)}
      >
        <Chevron />
      </button>
      <Dropdown state={state} label={menuLabel ?? label} role={menuRole} className={menuClassName}>
        {() => <MenuEntries entries={menu()} />}
      </Dropdown>
    </span>
  );
}

/** A button that drops down its menu: icon, label when `text`, and ⌄ (unless `chevron` false). */
export function MenuButton({
  label,
  icon,
  text,
  tooltip,
  shortcut,
  disabled,
  keywords,
  menu,
  menuLabel,
  menuRole,
  menuClassName,
  chevron = true,
}: Common & MenuProps & { chevron?: boolean }) {
  const { shortcutForLabel } = useRibbonEnv();
  shortcut = shortcutForLabel?.(label) ?? shortcut;
  const place = useContext(PlaceContext);
  const state = useDropdown();
  const button = useRef<HTMLButtonElement>(null);
  useCommand({
    label,
    icon,
    shortcut,
    keywords,
    disabled,
    entries: menu,
    open: useOpener(state, button),
  });
  if (place === 'stash') return null;
  if (place === 'menu')
    return (
      <MenuItemView
        entry={{ label, icon, disabled, submenu: menu, submenuLabel: menuLabel ?? label }}
      />
    );
  return (
    <>
      <button
        ref={button}
        type="button"
        className={text ? 'x-btn x-btn-labelled x-menu-button' : 'x-btn x-menu-button'}
        aria-label={label}
        aria-haspopup={menuRole ?? 'menu'}
        aria-expanded={state.open}
        disabled={disabled}
        data-open={state.open || undefined}
        {...tip(label, tooltip, shortcut)}
        onPointerDown={keep}
        onClick={(e) => state.toggle(e.currentTarget)}
      >
        <Face icon={icon} text={text} label={label} />
        {chevron ? <Chevron /> : null}
      </button>
      <Dropdown state={state} label={menuLabel ?? label} role={menuRole} className={menuClassName}>
        {() => <MenuEntries entries={menu()} />}
      </Dropdown>
    </>
  );
}

/** A gallery: a menu button whose dropdown is tiles (`Tiles` in a `custom` entry). */
export function Gallery(props: Common & MenuProps & { chevron?: boolean }) {
  return (
    <MenuButton
      {...props}
      menuClassName={
        props.menuClassName === undefined ? 'x-gallery' : `x-gallery ${props.menuClassName}`
      }
    />
  );
}

/** A gallery's tiles, in rows of `columns`; each is a button drawn by `render`. */
export function Tiles<T>({
  label,
  items,
  columns,
  name,
  tooltip,
  render,
  onPick,
  className,
  equalColumns = false,
}: {
  label?: string | undefined;
  items: T[];
  columns: number;
  name: (item: T) => string;
  tooltip?: ((item: T) => string) | undefined;
  render: (item: T) => ReactNode;
  onPick: (item: T, draw: boolean) => void;
  className?: string | undefined;
  equalColumns?: boolean;
}) {
  const close = useContext(MenuCloseContextValue);
  return (
    <div
      className={className === undefined ? 'x-tiles' : `x-tiles ${className}`}
      role="group"
      aria-label={label}
      style={{
        gridTemplateColumns: `repeat(${columns}, ${equalColumns ? 'minmax(0, 1fr)' : 'auto'})`,
      }}
    >
      {items.map((item) => (
        <button
          key={name(item)}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="x-tile"
          aria-label={name(item)}
          data-tip={tooltip?.(item) ?? name(item)}
          onPointerDown={keep}
          onClick={(event) => {
            close();
            onPick(item, event.detail > 0);
          }}
        >
          {render(item)}
        </button>
      ))}
    </div>
  );
}

/** An editable box with a ⌄ that drops down its list: font, font size, number format. */
export function ComboBox({
  label,
  value,
  width,
  menu,
  menuLabel,
  menuClassName,
  filterMenu,
  onCommit,
  disabled,
  keywords,
}: {
  label: string;
  value: string;
  width: number;
  menu: () => MenuEntry[];
  menuLabel?: string | undefined;
  menuClassName?: string | undefined;
  filterMenu?: ((query: string) => MenuEntry[]) | undefined;
  /** What typing then Enter (or leaving the box) does; without it, the box is read-only. */
  onCommit?: ((text: string) => void) | undefined;
  disabled?: boolean | undefined;
  keywords?: string[] | undefined;
}) {
  const place = useContext(PlaceContext);
  const state = useDropdown();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string>();
  // Escape leaves the box without committing.
  const discard = useRef(false);
  const focusEditor = useEditorFocus();
  useCommand({
    label,
    keywords,
    disabled,
    entries: menu,
    open: () => {
      input.current?.focus();
      if (box.current) state.show(box.current);
    },
  });
  if (place === 'stash') return null;
  if (place === 'menu')
    return <MenuItemView entry={{ label, disabled, submenu: menu, submenuLabel: menuLabel }} />;

  function leave() {
    const text = draft;
    setDraft(undefined);
    if (discard.current) {
      discard.current = false;
      return;
    }
    if (text !== undefined && text.trim() !== '' && text !== value) onCommit?.(text.trim());
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      discard.current = e.key === 'Escape';
      state.close();
      // Leaving the box commits what was typed (see `leave`). A tab with no cells (a page's)
      // has nothing to take the keyboard: the box is left all the same.
      focusEditor();
      if (document.activeElement === e.currentTarget) e.currentTarget.blur();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (box.current) state.show(box.current);
      requestAnimationFrame(() => {
        const menuEl = state.ref.current;
        menuEl?.querySelector<HTMLElement>('[aria-checked="true"], [role^="menuitem"]')?.focus();
      });
    }
  }

  return (
    <div
      ref={box}
      className="x-combo"
      style={{ width }}
      data-open={state.open || undefined}
      data-disabled={disabled || undefined}
      data-tip={label}
      onClickCapture={(event) => {
        if (
          filterMenu &&
          event.target instanceof Element &&
          event.target.closest('[role^="menuitem"]')
        ) {
          discard.current = document.activeElement === input.current;
        }
      }}
    >
      <input
        ref={input}
        role="combobox"
        aria-label={label}
        aria-expanded={state.open}
        aria-haspopup="menu"
        aria-autocomplete={filterMenu ? 'list' : 'none'}
        disabled={disabled}
        readOnly={onCommit === undefined}
        value={draft ?? value}
        onFocus={(e) => e.currentTarget.select()}
        // On the click, not the press: a popover shown while the pointer is down is dismissed
        // by its release, outside it.
        onClick={() => {
          if (box.current && !state.open) state.show(box.current, false);
        }}
        onChange={(e) => {
          setDraft(e.currentTarget.value);
          if (filterMenu && box.current && !state.open) state.show(box.current, false);
        }}
        onKeyDown={onKey}
        onBlur={(e) => {
          if (filterMenu && e.relatedTarget && state.ref.current?.contains(e.relatedTarget)) return;
          leave();
        }}
      />
      <button
        type="button"
        tabIndex={-1}
        className="x-combo-arrow"
        aria-label={`${label} list`}
        aria-haspopup="menu"
        aria-expanded={state.open}
        disabled={disabled}
        onPointerDown={keep}
        onClick={() => {
          if (box.current) state.toggle(box.current);
        }}
      >
        <Icon icon="chevron-down" size={12} />
      </button>
      <Dropdown
        state={state}
        label={menuLabel ?? label}
        className={menuClassName}
        onDismiss={
          filterMenu
            ? () => {
                discard.current = false;
                setDraft(undefined);
              }
            : undefined
        }
      >
        {() => (
          <MenuEntries
            entries={draft !== undefined && filterMenu ? filterMenu(draft) : entriesOf(menu)}
          />
        )}
      </Dropdown>
    </div>
  );
}

/** Combo boxes side by side in one border, as Excel's font and size. */
export function Joined({ children }: { children: ReactNode }) {
  return <div className="x-joined">{children}</div>;
}

/**
 * A group of controls, split from the next by a divider; in the overflow menu, they are under
 * `name`. `more` controls are only ever in the overflow menu.
 */
export function Group({
  name,
  children,
  more,
}: {
  name: string;
  children?: ReactNode | undefined;
  more?: ReactNode | undefined;
}) {
  const id = useId();
  const overflow = useContext(OverflowContext);
  const el = useRef<HTMLDivElement>(null);
  const hasMore = more !== undefined;
  const register = overflow?.register;
  useLayoutEffect(() => {
    if (register === undefined || el.current === null) return;
    return register(id, el.current, hasMore);
  }, [register, id, hasMore]);
  const hidden = overflow?.hidden.has(id) ?? false;
  const slot = overflow?.slots.get(id);
  return (
    <GroupContext value={name}>
      <div ref={el} className="x-group" role="group" aria-label={name} hidden={hidden}>
        {children}
      </div>
      {hasMore ? <PlaceContext value="stash">{more}</PlaceContext> : null}
      {slot !== undefined && (hidden || hasMore)
        ? // Drawn outside the overflow's dropdown, so its items are given the menu's close.
          createPortal(
            <MenuCloseContextValue value={overflow?.closeOverflow ?? (() => {})}>
              <PlaceContext value="menu">
                <div className="x-menu-heading" role="presentation">
                  {name}
                </div>
                {hidden ? children : null}
                {more}
              </PlaceContext>
            </MenuCloseContextValue>,
            slot,
          )
        : null}
    </GroupContext>
  );
}

type GroupEntry = { el: HTMLElement; more: boolean; width: number };

type Layout = {
  /** The groups moved into the overflow menu. */
  hidden: ReadonlySet<string>;
  /** The groups the overflow menu shows, in order: those hidden, and those with `more`. */
  listed: string[];
  anyMore: boolean;
};

/**
 * Which groups fit a tab's row: measured from the right, as Excel moves them into ⋯. Groups
 * register themselves; their widths are kept while they are hidden.
 */
class RowFit {
  readonly groups = new Map<string, GroupEntry>();
  row: HTMLElement | null = null;
  observer: ResizeObserver | null = null;
  readonly set: (layout: (old: Layout) => Layout) => void;
  constructor(set: (layout: (old: Layout) => Layout) => void) {
    this.set = set;
  }

  register = (id: string, el: HTMLElement, more: boolean) => {
    this.groups.set(id, { el, more, width: el.getBoundingClientRect().width });
    this.observer?.observe(el);
    queueMicrotask(this.measure);
    return () => {
      this.groups.delete(id);
      this.observer?.unobserve(el);
      queueMicrotask(this.measure);
    };
  };

  /** Watches the row and its groups' sizes; returns how to stop. */
  attach = (box: HTMLElement) => {
    const watch = new ResizeObserver(() => this.measure());
    this.row = box;
    this.observer = watch;
    watch.observe(box);
    for (const group of this.groups.values()) watch.observe(group.el);
    this.measure();
    return () => watch.disconnect();
  };

  measure = () => {
    const box = this.row;
    if (box === null || box.clientWidth === 0) return;
    const entries = [...this.groups.entries()].toSorted(([, a], [, b]) =>
      a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    for (const [, group] of entries) {
      if (!group.el.hidden) group.width = group.el.getBoundingClientRect().width;
    }
    const total = entries.reduce((sum, [, g]) => sum + g.width, 0);
    const anyMore = entries.some(([, g]) => g.more);
    const room = box.clientWidth - (anyMore || total > box.clientWidth ? OVERFLOW_WIDTH : 0);
    const hidden = new Set<string>();
    let used = 0;
    for (const [id, group] of entries) {
      used += group.width;
      if (used > room || hidden.size > 0) hidden.add(id);
    }
    const listed = entries.filter(([id, g]) => hidden.has(id) || g.more).map(([id]) => id);
    this.set((old) =>
      old.anyMore === anyMore &&
      old.listed.join() === listed.join() &&
      old.hidden.size === hidden.size &&
      [...hidden].every((id) => old.hidden.has(id))
        ? old
        : { hidden, listed, anyMore },
    );
  };
}

/** A tab's row of groups, with the ⋯ overflow menu taking those that do not fit. */
export function RibbonTab({
  children,
  label,
}: {
  children: ReactNode;
  label?: string | undefined;
}) {
  const tab = useContext(TabContext);
  const row = useRef<HTMLDivElement>(null);
  const more = useDropdown();
  const moreButton = useRef<HTMLButtonElement>(null);
  const [layout, setLayout] = useState<Layout>({ hidden: new Set(), listed: [], anyMore: false });
  const [fit] = useState(() => new RowFit(setLayout));
  const [slots, setSlots] = useState<ReadonlyMap<string, HTMLElement>>(new Map());
  // Each slot's ref callback, kept: a new one each render would empty and fill it each time.
  const [slotRefs] = useState(() => new Map<string, (el: HTMLDivElement | null) => void>());
  const slotRef = (id: string) => {
    let callback = slotRefs.get(id);
    if (callback === undefined) {
      callback = (el) =>
        setSlots((old) => {
          if (el === null) {
            if (!old.has(id)) return old;
            const next = new Map(old);
            next.delete(id);
            return next;
          }
          return old.get(id) === el ? old : new Map(old).set(id, el);
        });
      slotRefs.set(id, callback);
    }
    return callback;
  };

  useLayoutEffect(() => {
    const box = row.current;
    if (box === null) return;
    return fit.attach(box);
  }, [fit]);

  // The overflow menu's items are drawn by its groups, into their slots, after it opens: then
  // it is placed again, and its first item takes the keyboard.
  const menuRef = more.ref;
  const menuOpen = more.open;
  const listed = layout.listed.length;
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const button = moreButton.current;
    // Each group draws its items once its slot is there.
    if (!menuOpen || menu === null || button === null || slots.size < listed) return;
    placeUnder(menu, button);
    if (!menu.contains(document.activeElement)) focusFirst(menu);
  }, [slots, listed, menuOpen, menuRef]);

  const value: Overflow = {
    register: fit.register,
    hidden: layout.hidden,
    slots,
    closeOverflow: () => more.close(),
    openOverflow: () => {
      if (moreButton.current) more.show(moreButton.current);
    },
  };
  const showMore = layout.anyMore || layout.hidden.size > 0;

  return (
    <OverflowContext value={value}>
      <div ref={row} className="x-ribbon-row" role="toolbar" aria-label={label ?? `${tab} tools`}>
        {children}
        {showMore ? (
          <div className="x-group x-overflow">
            <button
              ref={moreButton}
              type="button"
              className="x-btn"
              aria-label="More options"
              aria-haspopup="menu"
              aria-expanded={more.open}
              data-tip="More options"
              onPointerDown={keep}
              onClick={(e) => more.toggle(e.currentTarget)}
            >
              <Icon icon="more" />
            </button>
            <Dropdown state={more} label="More options" className="x-overflow-menu">
              {() =>
                layout.listed.map((id) => (
                  <div key={id} className="x-overflow-group" ref={slotRef(id)} />
                ))
              }
            </Dropdown>
          </div>
        ) : null}
      </div>
    </OverflowContext>
  );
}

/** A form's labelled field in a dialog. */
export function RibbonField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="ribbon-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

/**
 * Word's dialog has a draggable title bar, labelled fields and a primary footer action.
 * Escape and ✕ cancel (`close`). Without `submit`, it has one button, Close.
 */
/** Whether a press is on a modal dialog's backdrop: on the dialog element, outside its box. */
function onBackdrop(event: PointerEvent<HTMLDialogElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  return (
    event.target === event.currentTarget &&
    (event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom)
  );
}

export function RibbonDialog({
  title,
  shortcutLabel,
  children,
  close,
  submit,
  action,
  disabled,
  className,
  buttons,
  modeless = false,
  closeLabel,
  busy,
  focusCancel,
  showCancel = true,
}: {
  title: string;
  shortcutLabel?: string;
  children: ReactNode;
  close: () => void;
  submit?: (() => void) | undefined;
  action?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  /** More buttons, left of the primary one (Data Validation's Clear All). */
  buttons?: ReactNode | undefined;
  /**
   * The document or sheet stays usable while it is open, its page not dimmed: Function Arguments,
   * whose boxes take ranges picked on the grid.
   */
  modeless?: boolean | undefined;
  /** The only footer action for an informational dialog. */
  closeLabel?: string | undefined;
  busy?: boolean;
  focusCancel?: boolean;
  showCancel?: boolean | undefined;
}) {
  const env = useRibbonEnv();
  const focusEditor = useEditorFocus();
  const editor = useContext(EditorContext);
  const error = env.dialogError ?? editor?.error;
  const resolvedAction = action ?? env.dialogAction;
  const [previousError] = useState(error);
  const ref = useRef<HTMLDialogElement>(null);
  const onUnmount = useRef(env.onDialogUnmount);
  useLayoutEffect(() => {
    onUnmount.current = env.onDialogUnmount;
  }, [env.onDialogUnmount]);
  useLayoutEffect(() => {
    const dialog = ref.current;

    if (modeless) dialog?.show();
    else dialog?.showModal();
    const first =
      dialog?.querySelector<HTMLElement>('[data-dialog-initial]') ??
      dialog?.querySelector<HTMLElement>(
        `.ribbon-dialog-fields :is(input:not([type=hidden]), [role=combobox], textarea):not(:disabled), .${env.dialogButtonsClass} .primary:not(:disabled)`,
      );
    first?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      onUnmount.current?.();
    };
  }, [env.dialogButtonsClass, modeless]);

  const drag = useRef<{ x: number; y: number }>(undefined);
  /** A press that began on the backdrop, outside the dialog's box. */
  const outside = useRef(false);

  function dismiss() {
    if (busy) return;
    ref.current?.close();
    close();
    focusEditor();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled && !busy) submit?.();
  }

  return (
    <dialog
      className={
        className === undefined
          ? `${env.dialogClass} ribbon-dialog x-dialog`
          : `${env.dialogClass} ribbon-dialog x-dialog ${className}`
      }
      ref={ref}
      aria-label={title}
      data-modeless={modeless || undefined}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      // A click outside a modal dialog closes it, as Cancel does; a press that starts inside and
      // ends outside (selecting text in a box) does not.
      onPointerDown={(event) => {
        outside.current = !modeless && onBackdrop(event);
      }}
      onPointerUp={(event) => {
        const began = outside.current;
        outside.current = false;
        if (began && onBackdrop(event)) dismiss();
      }}
      // Not modal, it has no Escape of its own.
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        if (event.key === 'Tab' && !modeless) {
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
            ),
          ).filter((el) => el.offsetParent !== null && el.tabIndex >= 0);
          const edge = event.shiftKey ? controls[0] : controls.at(-1);
          if (edge === document.activeElement) {
            event.preventDefault();
            (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
          }
          return;
        }
        if (event.key === 'Enter' && !submit && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          dismiss();
          return;
        }
        if (!modeless || event.key !== 'Escape') return;
        event.preventDefault();
        dismiss();
      }}
    >
      <form onSubmit={onSubmit}>
        <header
          className="x-dialog-header"
          onPointerDown={(event) => {
            if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
            const box = ref.current?.getBoundingClientRect();
            if (!box) return;
            drag.current = { x: event.clientX - box.left, y: event.clientY - box.top };
            event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
          }}
          onPointerMove={(event) => {
            const dialog = ref.current;
            if (!dialog || !drag.current) return;
            const x = Math.max(
              0,
              Math.min(innerWidth - dialog.offsetWidth, event.clientX - drag.current.x),
            );
            const y = Math.max(
              0,
              Math.min(innerHeight - dialog.offsetHeight, event.clientY - drag.current.y),
            );
            Object.assign(dialog.style, {
              position: 'fixed',
              inset: 'auto',
              left: x + 'px',
              top: y + 'px',
              margin: '0',
            });
          }}
          onLostPointerCapture={() => {
            drag.current = undefined;
          }}
        >
          <h2
            data-tip={shortcutLabel && env.shortcutForLabel?.(shortcutLabel) ? title : undefined}
            data-shortcut-label={shortcutLabel}
          >
            {title}
          </h2>
          <button
            type="button"
            className="x-dialog-close"
            aria-label="Close"
            disabled={busy}
            onClick={dismiss}
          >
            <Icon icon="dismiss" />
          </button>
        </header>
        <div className="ribbon-dialog-fields">
          {children}
          {error && error !== previousError ? (
            <p className="ribbon-error" role="alert">
              {error.message}
            </p>
          ) : null}
        </div>
        <div className={`${env.dialogButtonsClass} ribbon-dialog-actions`}>
          {buttons === undefined ? null : <div className="ribbon-dialog-extra">{buttons}</div>}
          <div className="ribbon-dialog-main">
            {submit === undefined ? null : (
              <button type="submit" className="primary" disabled={disabled || busy}>
                {resolvedAction}
              </button>
            )}
            {showCancel ? (
              <button
                type="button"
                className={closeLabel === undefined ? undefined : 'primary'}
                data-dialog-initial={focusCancel || undefined}
                disabled={busy}
                onClick={dismiss}
              >
                {submit === undefined ? (closeLabel ?? 'Close') : 'Cancel'}
              </button>
            ) : null}
          </div>
        </div>
      </form>
    </dialog>
  );
}
