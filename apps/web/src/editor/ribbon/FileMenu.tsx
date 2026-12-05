import { useState } from 'react';
import { currentAuthor, setAuthor } from '../comments/author.ts';
import { RibbonDialog } from './controls.tsx';
import { openDialog } from './hosts.tsx';
import { useEditor } from '../editor.tsx';
import { useFileInfo } from '../fileInfo.ts';
import { printDocument } from '../../doc/print.ts';
import { DOCX_TYPE } from '../../file/docx.ts';
import { saveBlob, fileName } from './download.ts';
import type { MenuEntry } from './menu.tsx';

function Options({ close }: { close: () => void }) {
  const [name, setName] = useState(currentAuthor);
  return (
    <RibbonDialog
      title="Options"
      close={close}
      action="OK"
      submit={() => {
        setAuthor(name);
        close();
      }}
    >
      <label>
        Your name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
    </RibbonDialog>
  );
}

export function useFileMenu(_open: boolean): () => MenuEntry[] {
  const editor = useEditor();
  const name = useFileInfo()?.name ?? 'Document';
  return () => [
    {
      label: 'Open',
      run: () => {
        location.hash = '#/';
      },
    },
    {
      label: 'Export',
      submenu: [
        {
          label: 'Download as Word Document (.docx)',
          run: () =>
            saveBlob(
              new Blob([editor.model.docx(name)], { type: DOCX_TYPE }),
              fileName(name, 'docx'),
            ),
        },
        { label: 'Download as PDF (.pdf)', run: () => printDocument(name) },
      ],
    },
    { label: 'Options', run: () => openDialog((close) => <Options close={close} />) },
    { label: 'Print', run: () => printDocument(name) },
  ];
}
