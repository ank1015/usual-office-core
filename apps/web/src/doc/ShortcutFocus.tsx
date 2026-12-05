import { memo, useLayoutEffect, useState, useRef } from 'react';
import { useEditorFocus } from '../editor/editorFocus.ts';
import { setRibbonTab } from '../editor/ribbon/commands.ts';
import { matchShortcut } from '../editor/shortcuts.ts';

const documentText =
  '[contenteditable="true"][role="textbox"],[contenteditable="true"][data-active-surface]';
export function cycleFocus(reverse: boolean) {
  const areas = [
    '.editor-header',
    '.x-ribbon-area',
    documentText,
    '.x-pane',
    '.doc-status',
  ].flatMap((selector) => Array.from(document.querySelectorAll<HTMLElement>(selector)));
  const current = areas.findIndex((el) => el.contains(document.activeElement));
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
function tips(stage: 'tabs' | 'commands'): Tip[] {
  const selector =
    stage === 'tabs'
      ? '.x-file,.x-tabs [role="tab"]'
      : '.x-tab-panel:not([hidden]) :is(button,input,[role="combobox"]):not(:disabled)';
  const used = new Set<string>();
  return Array.from(document.querySelectorAll<HTMLElement>(selector))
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
  const [stage, setStage] = useState<'tabs' | 'commands'>(),
    [prefix, setPrefix] = useState('');
  const waitingForRelease = useRef(false);
  const [shown, setShown] = useState<Tip[]>([]);
  useLayoutEffect(() => {
    if (!stage) return;
    const measure = () => setShown(tips(stage));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [stage]);
  useLayoutEffect(() => {
    const cancel = () => {
      waitingForRelease.current = false;
      setStage(undefined);
      setPrefix('');
    };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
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
        setRibbonTab({ tab: target.el.textContent?.trim() ?? 'Home', collapsed: false });
        setStage('commands');
      } else {
        cancel();
        target.el.focus();
        target.el.click();
      }
    };
    const release = (e: KeyboardEvent) => {
      if (!waitingForRelease.current || !['Alt', 'Meta', 'Control'].includes(e.key)) return;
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
  }, [stage, shown, prefix, focusEditor]);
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
