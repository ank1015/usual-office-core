import { Select } from '../editor/ribbon/Select.tsx';
import { type RefObject, useEffect, useState } from 'react';
import { ObjectMenu, useObjectMenu } from '../editor/ribbon/insert/ObjectMenu.tsx';
import { openDialog, RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { docView } from './docState.ts';
import { collapsed } from './model.ts';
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
        <Select
          label="Paste as"
          value={mode}
          options={
            [
              { value: 'keep', label: 'Keep Source Formatting' },
              { value: 'merge', label: 'Merge Formatting' },
              { value: 'text', label: 'Keep Text Only' },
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
