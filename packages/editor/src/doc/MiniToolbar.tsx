import { useEffect, useLayoutEffect, useRef } from 'react';
import { allCommands } from '../editor/ribbon/commands.ts';
import { useEditorInstance } from '../host.tsx';
import { Icon, type IconRef } from '../editor/ribbon/Icon.tsx';
import { Dropdown, type MenuEntry, MenuEntries, useDropdown } from '../editor/ribbon/menu.tsx';
import { useDocView } from './docState.ts';
import { selectionMarks } from './edits.ts';
import { stylesByName } from './model.ts';
import { newComment, textLocked } from './review/actions.ts';
import { useBuiltIn } from '../extensions/registry.ts';
import { isEventIn, listenInShadow } from '../shadow.ts';

export type ToolbarPoint = { x: number; top: number; bottom: number };
const controls = [
  'Font',
  'Font Size',
  'Grow Font Size',
  'Shrink Font Size',
  'Bold',
  'Italic',
  'Underline',
  'Highlight',
  'Font Color',
  'Format Painter',
  'Bullets',
  'Numbering',
  'Styles',
  'New Comment',
] as const;

export function MiniToolbar({
  point,
  close,
  selectionOnly = false,
}: {
  point: ToolbarPoint;
  close: () => void;
  selectionOnly?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const editor = useEditorInstance();
  const comments = useBuiltIn('usual-office.comments');
  const { index, selection, styles, pending, mode } = useDocView();
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    bar.showPopover();
    const place = () => {
      const parent = bar.parentElement?.closest<HTMLElement>('[popover]');
      const menu = parent?.getBoundingClientRect();
      const above = menu ? Math.min(menu.top, point.top) : point.top;
      const below = menu ? Math.max(menu.bottom, point.bottom) : point.bottom;
      let top = above >= bar.offsetHeight + 8 ? above - bar.offsetHeight - 4 : below + 4;
      // On a small screen, reserve a row for the toolbar and scroll the menu below it.
      if (parent && menu && top + bar.offsetHeight > innerHeight - 4) {
        top = 4;
        const menuTop = top + bar.offsetHeight + 4;
        parent.style.top = menuTop + 'px';
        parent.style.maxHeight = Math.max(36, innerHeight - menuTop - 4) + 'px';
      }
      bar.style.left = Math.max(4, Math.min(point.x, innerWidth - bar.offsetWidth - 4)) + 'px';
      bar.style.top = Math.max(4, Math.min(top, innerHeight - bar.offsetHeight - 4)) + 'px';
    };
    place();
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [point]);
  useEffect(() => {
    if (!selectionOnly) return;
    const abort = new AbortController();
    const options = { signal: abort.signal, capture: true };
    let timer: ReturnType<typeof setTimeout>;
    const inside = (e: Event) => isEventIn(ref.current, e);
    const outside = (e: Event) => {
      if (!inside(e)) close();
    };
    document.addEventListener('pointerdown', outside, options);
    document.addEventListener('keydown', outside, options);
    document.addEventListener('scroll', outside, options);
    listenInShadow(ref.current, 'scroll', outside, options);
    document.addEventListener(
      'pointermove',
      (e) => {
        const bar = ref.current;
        if (!bar) return;
        clearTimeout(timer);
        const r = bar.getBoundingClientRect();
        const distance = Math.max(
          r.left - e.clientX,
          e.clientX - r.right,
          r.top - e.clientY,
          e.clientY - r.bottom,
        );
        const away = !inside(e) && distance > 65 && !bar.querySelector(':popover-open');
        bar.dataset['away'] = String(away);
        if (away) timer = setTimeout(close, 220);
      },
      options,
    );
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [selectionOnly, close]);
  const marks =
    index && selection && selectionMarks(index, stylesByName(styles), selection, pending?.marks);
  const commands = allCommands(editor);
  return (
    <div
      className="doc-mini-toolbar"
      ref={ref}
      role="toolbar"
      aria-label="Mini toolbar"
      popover="manual"
      onKeyDown={(e) => {
        if (
          e.defaultPrevented ||
          !(e.target instanceof HTMLElement) ||
          e.target.closest('[popover]') !== e.currentTarget
        )
          return;
        if (e.key === 'ArrowDown') {
          const owner = e.currentTarget.parentElement?.closest('[role=menu]');
          const item = owner?.querySelector<HTMLElement>(
            '[role^=menuitem]:not([aria-disabled=true]):not(:disabled)',
          );
          if (item) {
            e.preventDefault();
            item.focus();
            return;
          }
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const buttons = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>(
              '.doc-mini-control > button:not(:disabled)',
            ),
          );
          const currentButton = buttons.findIndex((b) => b === e.target);
          e.preventDefault();
          buttons[
            (currentButton + buttons.length + (e.key === 'ArrowRight' ? 1 : -1)) % buttons.length
          ]?.focus();
        }
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      {controls
        .filter((label) => label !== 'New Comment' || comments)
        .map((label) => {
          const command = commands.find((c) => c.label === label && c.tab === 'Home');
          const run = label === 'New Comment' ? newComment : command?.run;
          const value =
            label === 'Font' ? marks?.font : label === 'Font Size' ? marks?.size : undefined;
          const icon =
            label === 'New Comment'
              ? 'review:new-comment'
              : label === 'Styles'
                ? 'page:paragraph'
                : command?.icon;
          const mark =
            label === 'Bold'
              ? 'bold'
              : label === 'Italic'
                ? 'italic'
                : label === 'Underline'
                  ? 'underline'
                  : undefined;
          return (
            <MiniControl
              key={label}
              label={label}
              icon={icon}
              value={value}
              pressed={mark && marks?.[mark]}
              disabled={
                (label === 'New Comment' ? mode === 'Viewing' : textLocked(mode)) ||
                command?.disabled === true
              }
              entries={command?.entries}
              run={
                run &&
                (() => {
                  close();
                  run();
                })
              }
              close={close}
            />
          );
        })}
    </div>
  );
}

function MiniControl({
  label,
  value,
  icon,
  pressed,
  disabled,
  run,
  entries,
  close,
}: {
  label: string;
  value: string | number | undefined;
  icon: IconRef;
  pressed: boolean | undefined;
  disabled: boolean;
  run: (() => void) | undefined;
  entries: (() => MenuEntry[]) | undefined;
  close: () => void;
}) {
  const state = useDropdown();
  const choose = !run && !!entries;
  return (
    <span className="doc-mini-control">
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-pressed={pressed}
        aria-haspopup={choose ? 'menu' : undefined}
        aria-expanded={choose ? state.open : undefined}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => (choose ? state.toggle(e.currentTarget) : run?.())}
      >
        {label === 'Font' || label === 'Font Size' ? (
          <span>{value}</span>
        ) : (
          <Icon icon={icon} size={17} />
        )}
        {choose && <Icon icon="chevron-down" size={10} />}
      </button>
      {run && entries && (
        <button
          type="button"
          className="doc-mini-arrow"
          title={label + ' options'}
          aria-label={label + ' options'}
          aria-haspopup="menu"
          aria-expanded={state.open}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => state.toggle(e.currentTarget)}
        >
          <Icon icon="chevron-down" size={10} />
        </button>
      )}
      {entries && (
        <Dropdown state={state} label={label}>
          {() => (
            <div
              onClick={(e) => {
                if (
                  e.target instanceof Element &&
                  e.target.closest('button') &&
                  !e.target.closest('[aria-haspopup]')
                )
                  close();
              }}
            >
              <MenuEntries entries={entries()} />
            </div>
          )}
        </Dropdown>
      )}
    </span>
  );
}
