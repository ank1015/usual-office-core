import { memo, useLayoutEffect, useState, useRef } from 'react';
import { useEditorFocus } from '../editor/editorFocus.ts';
import { setRibbonTab } from '../editor/ribbon/commands.ts';
import { matchShortcut } from '../editor/shortcuts.ts';
import { type EditorInstance, isEventFor, useEditorInstance } from '../host.tsx';
import { deepActiveElement } from '../shadow.ts';

const documentText =
  '[contenteditable="true"][role="textbox"],[contenteditable="true"][data-active-surface]';
/** F6: the keyboard to the next of `editor`'s areas (its header, ribbon, text, pane, status). */
export function cycleFocus(editor: EditorInstance, reverse: boolean) {
  const root = editor.root.current;
  if (!root) return;
  const areas = [
    '.editor-header',
    '.x-ribbon-area',
    documentText,
    '.x-pane',
    '.doc-status',
  ].flatMap((selector) => Array.from(root.querySelectorAll<HTMLElement>(selector)));
  const current = areas.findIndex((el) => el.contains(deepActiveElement(root.ownerDocument)));
  const next = areas[(current + (reverse ? -1 : 1) + areas.length) % areas.length];
  if (!next) return;
  const target = next.matches(documentText)
    ? next
    : next.querySelector<HTMLElement>(
        '[role="tab"][aria-selected="true"],.editor-title,button:not(:disabled),input:not(:disabled)',
      );
  target?.focus();
}
type Tip = { key: string; el: HTMLElement; x: number; y: number };
const tabKeys: Record<string, string> = {
  File: 'F',
  Home: 'H',
  Insert: 'N',
  Layout: 'P',
  References: 'S',
  Review: 'R',
  View: 'W',
  Picture: 'J',
  'Table Design': 'D',
  'Table Layout': 'L',
  'Header & Footer': 'E',
};
function tips(root: HTMLElement | null, stage: 'tabs' | 'commands'): Tip[] {
  const selector =
    stage === 'tabs'
      ? '.x-file,.x-tabs [role="tab"]'
      : '.x-tab-panel:not([hidden]) :is(button,input,[role="combobox"]):not(:disabled)';
  const used = new Set<string>();
  return Array.from(root?.querySelectorAll<HTMLElement>(selector) ?? [])
    .filter((el) => el.getClientRects().length && el.checkVisibility())
    .map((el, i) => {
      const label = el.getAttribute('aria-label') || el.textContent?.trim() || '';
      // Single letters first, then two characters beginning with a digit. Neither is a prefix of the other.
      const key =
        (stage === 'tabs' ? tabKeys[label] : undefined) ??
        [...(label.toUpperCase().replace(/[^A-Z]/g, '') + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')].find(
          (c) => !used.has(c),
        ) ??
        Math.floor(i / 26) + String.fromCharCode(65 + (i % 26));
      used.add(key);
      const box = el.getBoundingClientRect();
      return { key, el, x: box.left + box.width / 2, y: box.bottom - 4 };
    });
}
export const RibbonKeyTips = memo(function RibbonKeyTips() {
  const focusEditor = useEditorFocus();
  const editor = useEditorInstance();
  const [stage, setStage] = useState<'tabs' | 'commands'>(),
    [prefix, setPrefix] = useState('');
  const waitingForRelease = useRef(false);
  const [shown, setShown] = useState<Tip[]>([]);
  useLayoutEffect(() => {
    if (!stage) return;
    const measure = () => setShown(tips(editor.root.current, stage));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [stage, editor]);
  useLayoutEffect(() => {
    const cancel = () => {
      waitingForRelease.current = false;
      setStage(undefined);
      setPrefix('');
    };
    const key = (e: KeyboardEvent) => {
      // Keys pressed in this editor: another on the page shows its own tips.
      if (
        e.defaultPrevented ||
        e.isComposing ||
        !isEventFor(editor, e) ||
        editor.root.current?.querySelector('dialog[open]')
      )
        return;
      if (matchShortcut(e, 'global')?.command === 'keyTips') {
        e.preventDefault();
        e.stopPropagation();
        waitingForRelease.current = true;
        return;
      }
      // A third key makes this a command such as Control+Option+F, not key tips.
      waitingForRelease.current = false;
      if (!stage) return;
      if (['Alt', 'Control', 'Meta', 'Shift'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setPrefix('');
        setStage(stage === 'commands' ? 'tabs' : undefined);
        if (stage === 'tabs') focusEditor();
        return;
      }
      const typed = prefix + e.key.toUpperCase(),
        target = shown.find((t) => t.key === typed);
      if (!target) {
        setPrefix(shown.some((t) => t.key.startsWith(typed)) ? typed : '');
        return;
      }
      setPrefix('');
      if (stage === 'tabs' && target.el.matches('[role=tab]')) {
        setRibbonTab({ tab: target.el.textContent?.trim() ?? 'Home', collapsed: false }, editor);
        setStage('commands');
      } else {
        cancel();
        target.el.focus();
        target.el.click();
      }
    };
    const release = (e: KeyboardEvent) => {
      if (
        !waitingForRelease.current ||
        !['Alt', 'Meta', 'Control'].includes(e.key) ||
        !isEventFor(editor, e)
      )
        return;
      waitingForRelease.current = false;
      setStage(stage ? undefined : 'tabs');
      setPrefix('');
    };
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', cancel);
    return () => {
      window.removeEventListener('keyup', release, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', cancel);
    };
  }, [stage, shown, prefix, focusEditor, editor]);
  return (
    stage && (
      <div className="doc-key-tips" aria-label="Ribbon key tips">
        {shown
          .filter((t) => t.key.startsWith(prefix))
          .map((t) => (
            <kbd
              key={t.key}
              aria-label={t.el.getAttribute('aria-label') || t.el.textContent?.trim()}
              style={{ left: t.x, top: t.y }}
            >
              {t.key}
            </kbd>
          ))}
      </div>
    )
  );
});
