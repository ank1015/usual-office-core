import { readClipboard } from './clipboard.ts';
import { clipboardLink } from '../dataLinks/clipboard.ts';
import { useEditorCommands } from '../editor/editor.tsx';
import { matchShortcut } from '../editor/shortcuts.ts';
import { Select } from '../editor/ribbon/Select.tsx';
import { memo, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { ObjectMenu, useObjectMenu } from '../editor/ribbon/insert/ObjectMenu.tsx';
import { openDialog, RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { useDocView, useDocState } from './docState.ts';
import { useEditorHost } from '../host.tsx';
import { caretAt, type Place } from './model.ts';
import { placeAtPoint, piecesById, boxesOf, writeSelection } from './dom.ts';
import { showToast } from '../editor/toast.tsx';
import { contextEntries } from './contextEntries.tsx';
import { MiniToolbar, type ToolbarPoint } from './MiniToolbar.tsx';
import type { useSpelling } from './proofing/useSpelling.ts';
import type { DocTextActions, PasteMode } from './ribbonState.ts';
import { selectionIn } from '../shadow.ts';

function PasteSpecial({ actions, close }: { actions: DocTextActions; close: () => void }) {
  const [mode, setMode] = useState<PasteMode>('keep');
  const [hasLink, setHasLink] = useState(false);
  const docState = useDocState();
  useEffect(() => {
    let active = true;
    const { workbook } = docState.view();
    void readClipboard(false, workbook).then((data) => {
      if (active) setHasLink(!!data && (!!data.reference || !!clipboardLink(data.html, workbook)));
    });
    return () => {
      active = false;
    };
  }, [docState]);
  return (
    <RibbonDialog
      title="Paste Special"
      action="Paste"
      close={close}
      submit={() => {
        close();
        void actions.paste(mode);
      }}
    >
      <RibbonField label="Paste as">
        <Select
          label="Paste as"
          value={mode}
          options={
            [
              { value: 'keep', label: 'Keep Source Formatting' },
              { value: 'merge', label: 'Merge Formatting' },
              { value: 'text', label: 'Keep Text Only' },
              ...(hasLink ? [{ value: 'link' as const, label: 'Paste Link' }] : []),
            ] as const
          }
          onChange={setMode}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

export function openPasteSpecial(actions: DocTextActions) {
  openDialog((close) => <PasteSpecial actions={actions} close={close} />);
}

export const TextMenu = memo(function TextMenu({
  content,
  actions,
  spelling,
}: {
  content: RefObject<HTMLElement | null>;
  actions: DocTextActions;
  spelling: ReturnType<typeof useSpelling>;
}) {
  const docState = useDocState();
  const { model } = useEditorCommands();
  const host = useEditorHost();
  const menu = useObjectMenu();
  useDocView((v) => (menu.state.open ? v : undefined));
  const [target, setTarget] = useState<{ place: Place; point: ToolbarPoint }>();
  const [floating, setFloating] = useState<ToolbarPoint>();
  const hideFloating = useCallback(() => setFloating(undefined), []);
  const drag = useRef(false);
  useEffect(() => {
    const root = content.current;
    if (!root) return;
    const events = new AbortController();
    const options = { signal: events.signal };
    const surface = (element: EventTarget | null) =>
      element instanceof Element &&
      element.closest<HTMLElement>('[contenteditable=true][role=textbox]');
    function open(place: Place, point: ToolbarPoint) {
      setFloating(undefined);
      setTarget({ place, point });
      menu.open(point.x, point.bottom);
    }
    root.addEventListener(
      'contextmenu',
      (e) => {
        const input =
          surface(e.target) ??
          (e.target === root || (e.target instanceof Element && e.target.matches('.doc-text'))
            ? root.querySelector<HTMLElement>('.doc-body-input[contenteditable=true]')
            : null);
        if (
          !input ||
          e.defaultPrevented ||
          e.shiftKey ||
          !(e.target instanceof Element) ||
          e.target.closest('table,.doc-picture,button,[data-data-link]')
        )
          return;
        const object = e.target.closest<HTMLElement>('[data-doc-object="reference"]');
        const paragraph = object?.closest<HTMLElement>('p[data-p]')?.dataset['p'];
        const at =
          object && paragraph
            ? { paragraph, at: Number(object.dataset['at']) }
            : placeAtPoint(input, e.clientX, e.clientY);
        const { finder, index } = docState.view();
        if (!at || !index?.has(at.paragraph)) return;
        e.preventDefault();
        const selection = finder?.selection();
        const range = selection && index.ordered(selection);
        if (!range || index.compare(at, range.start) < 0 || index.compare(at, range.end) > 0) {
          finder?.select(caretAt(at), false);
          writeSelection(input, caretAt(at));
        }
        open(at, { x: e.clientX, top: e.clientY, bottom: e.clientY });
      },
      options,
    );
    root.addEventListener(
      'keydown',
      async (e) => {
        const input = surface(e.target);
        const command = matchShortcut(e, 'document')?.command;
        if (!input || !(command === 'context' || command === 'spelling')) return;
        const { finder } = docState.view();
        const place = finder?.selection()?.focus;
        if (!place) return;
        e.preventDefault();
        e.stopPropagation();
        const issue = e.key === 'F7' ? await spelling.next(place) : undefined;
        if (!input.isConnected || finder !== docState.view().finder) return;
        if (e.key === 'F7' && !issue) return showToast('Spelling check complete.');
        const at = issue ?? place;
        const pieces = piecesById(input);
        if (issue) {
          const selection = {
            anchor: issue,
            focus: { paragraph: issue.paragraph, at: issue.at + issue.word.length },
          };
          finder?.select(selection);
          writeSelection(input, selection);
          pieces
            .get(at.paragraph)
            ?.find((el) => Number(el.dataset['to']) >= at.at)
            ?.scrollIntoView({ block: 'nearest' });
        }
        const rect = boxesOf(pieces, at, at, 1)[0];
        if (!rect) return;
        const object = !issue && input.querySelector('.doc-picture[data-selected]');
        const cell = pieces.get(at.paragraph)?.[0]?.closest('td');
        const owner = !issue && (object || cell);
        if (owner)
          owner.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: rect.left,
              clientY: rect.bottom,
            }),
          );
        else open(at, { x: rect.left, top: rect.top, bottom: rect.bottom });
      },
      { ...options, capture: true },
    );
    root.addEventListener(
      'pointerdown',
      (e) => {
        drag.current =
          e.button === 0 &&
          e.pointerType === 'mouse' &&
          !!surface(e.target) &&
          e.target instanceof Element &&
          !e.target.closest('.doc-picture, [contenteditable=false], button');
      },
      options,
    );
    document.addEventListener(
      'mouseup',
      (e) => {
        if (!drag.current || e.button !== 0) return;
        drag.current = false;
        const selected = selectionIn(root);
        if (
          !selected ||
          selected.isCollapsed ||
          !selected.toString().trim() ||
          !selected.rangeCount ||
          !root.contains(selected.anchorNode) ||
          !root.contains(selected.focusNode)
        )
          return;
        const rect = selected.getRangeAt(0).getBoundingClientRect();
        if (rect.width)
          setFloating({
            x: e.clientX,
            top: Math.max(rect.top, e.clientY - 18),
            bottom: e.clientY + 10,
          });
      },
      options,
    );
    return () => events.abort();
  }, [content, menu, spelling, docState]);
  return (
    <>
      <ObjectMenu
        menu={menu}
        label="Text options"
        entries={() =>
          contextEntries(
            host,
            model,
            actions,
            target?.place,
            target ? spelling.entries(target.place) : [],
            () => showToast('The link could not be copied.'),
          )
        }
        toolbar={target && <MiniToolbar point={target.point} close={menu.state.close} />}
      />
      {floating && !menu.state.open && (
        <MiniToolbar point={floating} selectionOnly close={hideFloating} />
      )}
    </>
  );
});
