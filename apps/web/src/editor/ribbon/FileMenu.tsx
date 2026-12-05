import { openEditLinks } from '../../dataLinks/dialogs.tsx';
import { DeleteDialog } from '../../file/DeleteDialog.tsx';
import { useState } from 'react';
import { currentAuthor, setAuthor } from '../comments/author.ts';
import { RibbonDialog, RibbonField } from './controls.tsx';
import { openDialog } from './hosts.tsx';
import { useEditor } from '../editor.tsx';
import { useFileInfo } from '../fileInfo.ts';
import { openAutoCorrectOptions } from '../../doc/AutoCorrectOptions.tsx';
import { openPrintPreview } from '../../doc/docState.ts';
import { writeWordFile } from '../../file/writeWordFile.ts';
import { showToast } from '../toast.tsx';
import { DOCX_TYPE } from '../../file/docx.ts';
import {
  downloadGoogleFontsWhenUsed,
  setDownloadGoogleFontsWhenUsed,
} from '../../fonts/googleFonts.ts';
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
      <RibbonField label="Your name">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}

export function useFileMenu(_open: boolean): () => MenuEntry[] {
  const editor = useEditor();
  const info = useFileInfo();
  const name = info?.name ?? 'Document';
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
          run: () => {
            void writeWordFile(editor.model.workerSnapshot(), name).then(
              (bytes) => saveBlob(new Blob([bytes], { type: DOCX_TYPE }), fileName(name, 'docx')),
              (error: unknown) => showToast(String(error)),
            );
          },
        },
        { label: 'Download as PDF (.pdf)', run: () => openPrintPreview('pdf') },
      ],
    },
    { label: 'Info', submenu: [{ label: 'Edit Links to Files', run: () => openEditLinks() }] },
    { label: 'Rename', run: () => info?.editName() },
    {
      label: 'Delete',
      run: () =>
        info &&
        openDialog((close) => <DeleteDialog file={info} onClose={close} onDelete={info.remove} />),
    },
    { label: 'Print', run: () => openPrintPreview('print') },
    {
      label: 'Options',
      submenu: () => [
        { label: 'Your name', run: () => openDialog((close) => <Options close={close} />) },
        {
          label: 'Download Google Fonts when used',
          checked: downloadGoogleFontsWhenUsed(),
          checkRole: 'menuitemcheckbox',
          icon: downloadGoogleFontsWhenUsed() ? 'checkmark' : undefined,
          run: () => setDownloadGoogleFontsWhenUsed(!downloadGoogleFontsWhenUsed()),
        },
        { label: 'AutoCorrect', run: openAutoCorrectOptions },
      ],
    },
  ];
}
