import { type RefObject, useEffect, useState } from 'react';
import { ObjectMenu, useObjectMenu } from '../editor/ribbon/insert/ObjectMenu.tsx';
import { openDialog, RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { docView } from './docState.ts';
import { collapsed } from './model.ts';
import type { DocTextActions } from './ribbonState.ts';

function PasteSpecial({ actions, close }: { actions: DocTextActions; close: () => void }) {
  const [plain, setPlain] = useState(false);
  return (
    <RibbonDialog
      title="Paste Special"
      action="Paste"
      close={close}
      submit={() => {
        close();
        void actions.paste(plain ? 'text' : 'keep');
      }}
    >
      <RibbonField label="Paste as">
        <select
          value={plain ? 'text' : 'keep'}
          onChange={(e) => setPlain(e.target.value === 'text')}
        >
          <option value="keep">Keep Source Formatting</option>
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
