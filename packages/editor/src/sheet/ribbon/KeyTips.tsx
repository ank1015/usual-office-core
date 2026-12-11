import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { allocateKeyTips, commandLetters, matchKeyTip, menuLetters } from './keyTipLetters.ts';
import { IS_MAC } from '../../editor/ribbon/menu.tsx';
import './keyTips.css';
import { isEventIn, listenInShadow, treeOf } from '../../shadow.ts';

type Level =
  { kind: 'root' } | { kind: 'tab' } | { kind: 'menu'; menu: HTMLElement; trigger: HTMLElement };
type Target = {
  element: HTMLElement;
  label: string;
  key: string;
  left: number;
  top: number;
  shown: boolean;
};
type Display = { targets: Target[]; prefix: string; level: Level };

const ROOT: Level = { kind: 'root' };
const TAB: Level = { kind: 'tab' };
const POPOVER = '[popover]:not(.sheet-key-tips)';
const OPEN_POPOVER = POPOVER + ':popover-open';
const MENU_CONTROLS = 'button[role^="menuitem"], [role="option"], [data-focusable]';
const knownKey = (
  dictionary: Readonly<Record<string, Readonly<Record<string, string>>>>,
  scope: string,
  label: string,
) => {
  const choices = Object.hasOwn(dictionary, scope) ? dictionary[scope] : undefined;
  return choices && Object.hasOwn(choices, label) ? choices[label] : undefined;
};
const TAB_CONTROLS = '.x-ribbon-row button, .x-ribbon-row input:not([role="combobox"])';
const labelOf = (element: HTMLElement) =>
  element.getAttribute('aria-label') ??
  element.closest('label')?.textContent.trim() ??
  element.textContent.trim();

function visible(element: HTMLElement) {
  return (
    element.getClientRects().length > 0 &&
    !element.closest('[inert], [hidden]') &&
    getComputedStyle(element).visibility === 'visible'
  );
}

function activePanel(area: HTMLElement) {
  return area.querySelector<HTMLElement>('.x-tab-panel:not([hidden])');
}

function tabName(area: HTMLElement) {
  return area.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim() ?? '';
}

function baseLabel(element: HTMLElement) {
  const label = labelOf(element);
  if (element.matches('.x-split-arrow') && label !== 'Undo options') {
    return (
      element.parentElement?.querySelector('.x-split-main')?.getAttribute('aria-label') ?? label
    );
  }
  if (element.matches('.x-menu-split-arrow')) {
    const main = element.parentElement?.querySelector('.x-menu-item');
    if (main instanceof HTMLElement) return labelOf(main);
  }
  return label.replace(/ list$/, '');
}

function preferred(area: HTMLElement, level: Level, element: HTMLElement) {
  const explicit = element.dataset['sheetKeyTip'];
  if (explicit) return explicit;
  const tab = tabName(area);
  const command = baseLabel(element);
  if (level.kind === 'tab') {
    if (element.closest('.x-overflow')) return '0';
    return knownKey(commandLetters, tab, command);
  }
  if (level.kind === 'menu') {
    const name = labelOf(level.menu);
    if (level.menu.classList.contains('x-overflow-menu'))
      return knownKey(commandLetters, tab, command);
    return knownKey(menuLetters, name, command);
  }
}

function controls(area: HTMLElement, level: Level) {
  if (level.kind === 'root') {
    // This editor's controls, not another's on the page.
    const root = area.closest('.uo-editor') ?? document;
    return [...root.querySelectorAll<HTMLElement>('[data-sheet-key-tip]')].filter(visible);
  }
  const scope = level.kind === 'tab' ? activePanel(area) : level.menu;
  if (!scope || !visible(scope)) return [];
  const selector = level.kind === 'tab' ? TAB_CONTROLS : MENU_CONTROLS;
  return [...scope.querySelectorAll<HTMLElement>(selector)].filter((element) => {
    const popup = element.closest(POPOVER);
    if (popup !== (level.kind === 'menu' ? scope : null) || !visible(element)) return false;
    if (element.matches(':disabled, [aria-disabled="true"]')) return false;
    if (element.matches('.x-split-main') && !element.matches('[aria-label="Undo"]')) {
      return element.parentElement?.querySelector('.x-split-arrow:enabled') == null;
    }
    if (element.matches('.x-menu-item') && element.parentElement?.hasAttribute('data-split'))
      return false;
    return true;
  });
}

function targetsFor(area: HTMLElement, level: Level): Target[] {
  const elements = controls(area, level);
  const choices = elements.map((element) => ({
    label: labelOf(element),
    preferred: preferred(area, level, element),
  }));
  const assigned = allocateKeyTips(choices);
  const menu = level.kind === 'menu' ? level.menu.getBoundingClientRect() : undefined;
  return elements.flatMap((element, index) => {
    const box = element.getBoundingClientRect();
    const key = assigned[index];
    if (!key) return [];
    const shown =
      box.bottom > 0 &&
      box.top < innerHeight &&
      box.right > 0 &&
      box.left < innerWidth &&
      (!menu || (box.top < menu.bottom && box.bottom > menu.top));
    const edge = level.kind === 'menu' && !element.classList.contains('x-tile');
    return [
      {
        element,
        key,
        shown,
        label: labelOf(element),
        left: edge ? box.left + 14 : (box.left + box.right) / 2,
        top: Math.min(innerHeight - 16, edge ? (box.top + box.bottom - 16) / 2 : box.bottom - 5),
      },
    ];
  });
}

function isModifier(key: string) {
  return key === 'Alt' || key === 'Meta' || key === 'Control';
}

function modifierChord(event: KeyboardEvent) {
  return event.altKey && (event.ctrlKey || event.metaKey) && !event.getModifierState('AltGraph');
}

/** One capture listener for the sheet, with navigation delegated to the existing ribbon controls. */
function useKeyTips(area: RefObject<HTMLDivElement | null>) {
  const [display, setDisplay] = useState<Display>();
  useEffect(() => {
    if (!area.current) return;
    const ribbon: HTMLElement = area.current;
    const sheet = ribbon.closest('.sheet-surface');
    // Keys pressed in another editor on the page are that editor's.
    const root = ribbon.closest('.uo-editor');
    const elsewhere = (event: Event) => root !== null && !isEventIn(root, event);
    let levels: Level[] = [];
    let prefix = '';
    let pending: 'alt' | 'chord' | undefined;
    let changing = false;
    let frame: number | undefined;
    let targets: Target[] = [];
    const current = () => levels.at(-1);
    const ready = () => !ribbon.closest('[inert]') && !treeOf(ribbon).querySelector('dialog:modal');

    function draw() {
      const level = current();
      targets = level && ready() ? targetsFor(ribbon, level) : [];
      if (level && targets.length) setDisplay({ targets, prefix, level });
      else setDisplay(undefined);
    }

    function dismiss() {
      levels = [];
      prefix = '';
      targets = [];
      pending = undefined;
      setDisplay(undefined);
    }

    function start() {
      if (!ready()) return;
      levels = [ROOT];
      prefix = '';
      draw();
    }

    function back() {
      if (prefix) {
        prefix = '';
        draw();
        return;
      }
      const level = levels.pop();
      if (level?.kind === 'menu' && level.menu.matches(':popover-open')) {
        changing = true;
        level.menu.hidePopover();
        if (visible(level.trigger)) level.trigger.focus({ preventScroll: true });
        changing = false;
      }
      if (levels.length) draw();
      else dismiss();
    }

    function choose(target: Target) {
      const level = current();
      const existing = new Set(ribbon.querySelectorAll(OPEN_POPOVER));
      const element = target.element;
      const isTab = element.getAttribute('role') === 'tab';
      const isField = element instanceof HTMLInputElement && element.type !== 'checkbox';
      changing = true;
      flushSync(() => {
        if (isField || element.dataset['sheetKeyTip'] === 'ZB') element.focus();
        else element.click();
      });
      changing = false;
      const opened = [...ribbon.querySelectorAll<HTMLElement>(OPEN_POPOVER)].findLast(
        (popover) => !existing.has(popover),
      );
      prefix = '';
      if (opened) levels.push({ kind: 'menu', menu: opened, trigger: element });
      else if (isTab && level?.kind === 'root') levels.push(TAB);
      else dismiss();
      draw();
    }

    function consume(event: KeyboardEvent) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }

    function down(event: KeyboardEvent) {
      if (!ready() || event.isComposing || elsewhere(event)) {
        dismiss();
        return;
      }
      if (isModifier(event.key)) {
        if (modifierChord(event)) {
          pending = 'chord';
          event.preventDefault();
        } else if (
          event.key === 'Alt' &&
          !event.repeat &&
          !event.shiftKey &&
          !event.getModifierState('AltGraph')
        ) {
          pending = 'alt';
          event.preventDefault();
        } else if (event.key !== 'Alt') pending = undefined;
        return;
      }
      if (
        !IS_MAC &&
        pending === 'chord' &&
        event.altKey &&
        event.metaKey &&
        !event.ctrlKey &&
        !current()
      ) {
        const first = event.key.toUpperCase();
        if (targetsFor(ribbon, ROOT).some((tip) => tip.key.startsWith(first))) start();
      }
      pending = undefined;
      if (!current()) return;
      if (event.key === 'Escape') {
        consume(event);
        back();
        return;
      }
      if (
        event.ctrlKey ||
        (event.metaKey && !event.altKey) ||
        event.shiftKey ||
        event.getModifierState('AltGraph')
      ) {
        dismiss();
        return;
      }
      if (current()?.kind === 'menu' && /^(Arrow|Home$|End$)/.test(event.key)) return;
      const char = /^[a-z0-9]$/i.test(event.key)
        ? event.key.toUpperCase()
        : event.altKey
          ? /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1]
          : undefined;
      if (!char) {
        dismiss();
        return;
      }
      consume(event);
      if (event.repeat) return;
      const next = prefix + char;
      const { match, pending: partial } = matchKeyTip(targets, next);
      if (match) choose(match);
      else {
        prefix = partial ? next : '';
        draw();
      }
    }

    function up(event: KeyboardEvent) {
      if (!pending || !isModifier(event.key) || elsewhere(event)) return;
      if (pending === 'chord' && (event.altKey || event.ctrlKey || event.metaKey)) return;
      if (pending === 'alt' && event.key !== 'Alt') return;
      pending = undefined;
      consume(event);
      if (current()) dismiss();
      else start();
    }

    function focus(event: FocusEvent) {
      if (changing || !current()) return;
      if (!isEventIn(ribbon, event)) dismiss();
    }

    function refresh() {
      if (!current() || frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const level = current();
        if (level?.kind === 'menu' && !level.menu.matches(':popover-open')) dismiss();
        else draw();
      });
    }

    const changes = new MutationObserver(refresh);
    changes.observe(ribbon, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'inert', 'aria-selected', 'disabled', 'aria-disabled'],
    });
    if (sheet)
      changes.observe(sheet, { attributes: true, attributeFilter: ['inert', 'data-sheet'] });
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', refresh);
    window.addEventListener('scroll', refresh, true);
    const unlisten = listenInShadow(ribbon, 'scroll', refresh, true);
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', focus, true);
    // In a shadow root, the focus moving inside it is not the page's.
    const unfocus = listenInShadow(ribbon, 'focusin', focus, true);
    document.addEventListener('visibilitychange', dismiss);
    return () => {
      changes.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', refresh);
      window.removeEventListener('scroll', refresh, true);
      unlisten();
      unfocus();
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', focus, true);
      document.removeEventListener('visibilitychange', dismiss);
    };
  }, [area]);
  return display;
}

export function KeyTips({ area }: { area: RefObject<HTMLDivElement | null> }) {
  const display = useKeyTips(area);
  const overlay = useRef<HTMLDivElement>(null);
  const level = display?.level;
  useLayoutEffect(() => {
    const surface = overlay.current;
    if (!surface || !level) return;
    surface.showPopover();
    return () => surface.hidePopover();
  }, [level]);
  const matching = display?.targets.filter((target) => target.key.startsWith(display.prefix));
  return (
    <>
      <div
        ref={overlay}
        className="sheet-key-tips"
        data-level={level?.kind}
        popover="manual"
        aria-hidden="true"
      >
        {matching
          ?.filter(({ shown }) => shown)
          .map(({ key, left, top }) => (
            <span key={key} data-key-tip-badge="" style={{ left, top }}>
              {key}
            </span>
          ))}
      </div>
      <span className="sheet-key-tip-announcement" aria-live="polite">
        {matching?.map((item) => `${item.label} ${item.key}`).join(', ')}
      </span>
    </>
  );
}
