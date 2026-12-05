import { useEditor } from '../editor.tsx';
import { useFileInfo } from '../fileInfo.ts';
import { openAutoCorrectOptions } from '../../doc/AutoCorrectOptions.tsx';
import { openPrintPreview } from '../../doc/docState.ts';
import { DOCX_TYPE } from '../../file/docx.ts';
import {
  downloadGoogleFontsWhenUsed,
  setDownloadGoogleFontsWhenUsed,
} from '../../fonts/googleFonts.ts';
import { saveBlob, fileName } from './download.ts';
import type { MenuEntry } from './menu.tsx';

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
        { label: 'Download as PDF (.pdf)', run: () => openPrintPreview('pdf') },
      ],
    },
    { label: 'Print', run: () => openPrintPreview('print') },
    {
      label: 'Options',
      submenu: () => [
        { label: 'AutoCorrect', run: openAutoCorrectOptions },
        {
          label: 'Download Google Fonts when used',
          checked: downloadGoogleFontsWhenUsed(),
          checkRole: 'menuitemcheckbox',
          icon: downloadGoogleFontsWhenUsed() ? 'checkmark' : undefined,
          run: () => setDownloadGoogleFontsWhenUsed(!downloadGoogleFontsWhenUsed()),
        },
      ],
    },
  ];
}
