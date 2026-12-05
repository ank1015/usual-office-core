import { type RefObject, useEffect, useState } from 'react';
import { ObjectMenu, useObjectMenu } from '../editor/ribbon/insert/ObjectMenu.tsx';
import { openDialog, RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { docView } from './docState.ts';
import { openParagraph, numberCommands } from './ParagraphDialogs.tsx';
import { placeAtPoint } from './dom.ts';
import { paragraphTarget } from './paragraphCommands.ts';
import { updateFields } from './parts/ReferenceDialogs.tsx';
import { collapsed, caretAt, type Place } from './model.ts';
import type { DocTextActions, PasteMode } from './ribbonState.ts';

function PasteSpecial({ actions, close }: { actions: DocTextActions; close: () => void }) {
  const [mode, setMode] = useState<PasteMode>('keep');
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
        <select value={mode} onChange={(e) => setMode(e.target.value as PasteMode)}>
          <option value="keep">Keep Source Formatting</option>
          <option value="merge">Merge Formatting</option>
          <option value="text">Keep Text Only</option>
        </select>
      </RibbonField>
    </RibbonDialog>
  );
}

export function openPasteSpecial(actions: DocTextActions) {
  openDialog((close) => <PasteSpecial actions={actions} close={close} />);
}

export function TextMenu({
  content,
  actions,
}: {
  content: RefObject<HTMLElement | null>;
  actions: DocTextActions;
}) {
  const menu = useObjectMenu();
  const [field, setField] = useState<Place>();
  useEffect(() => {
    const el = content.current;
    function open(e: MouseEvent) {
      if (
        e.defaultPrevented ||
        e.shiftKey ||
        !(e.target instanceof Element) ||
        !e.target.closest('[contenteditable=true]') ||
        e.target.closest('table,.doc-picture,button,a')
      )
        return;
      e.preventDefault();
      const { finder } = docView(),
        index = finder?.current(),
        at = finder?.selection();
      const place = el && placeAtPoint(el, e.clientX, e.clientY);
      if (place && index?.has(place.paragraph)) {
        const range = at && index.ordered(at);
        if (!range || index.compare(place, range.start) < 0 || index.compare(place, range.end) > 0)
          finder?.select(caretAt(place), false);
      }
      const node = e.target.closest<HTMLElement>('[data-doc-object="reference"]');
      const paragraph = node?.closest<HTMLElement>('p[data-p]')?.dataset['p'];
      setField(node && paragraph ? { paragraph, at: Number(node.dataset['at']) } : undefined);
      menu.open(e.clientX, e.clientY);
    }
    el?.addEventListener('contextmenu', open);
    return () => el?.removeEventListener('contextmenu', open);
  }, [content, menu]);
  return (
    <ObjectMenu
      menu={menu}
      label="Text options"
      entries={() => {
        const { mode, selection } = docView();
        const empty = !selection || collapsed(selection);
        return [
          { label: 'Cut', disabled: empty || mode === 'Viewing', run: actions.cut },
          { label: 'Copy', disabled: empty, run: actions.copy },
          { label: 'Paste', disabled: mode === 'Viewing', run: () => actions.paste('keep') },
          { type: 'divider' },
          ...(field
            ? [
                {
                  label: 'Update Field',
                  disabled: mode === 'Viewing',
                  run: () => updateFields(field),
                },
              ]
            : []),
          { label: 'Paragraph…', disabled: mode === 'Viewing', run: openParagraph },
          ...(paragraphTarget()?.first.list?.kind === 'number' ? numberCommands() : []),
          { type: 'divider' },
          ...(['bold', 'italic', 'underline'] as const).map((mark) => ({
            label: mark.charAt(0).toUpperCase() + mark.slice(1),
            disabled: mode === 'Viewing',
            run: () => actions.toggleMark(mark),
          })),
        ];
      }}
    />
  );
}
