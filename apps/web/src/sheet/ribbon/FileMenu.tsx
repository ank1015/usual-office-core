import { useEditor } from '../editor.tsx';
import { useFileInfo } from '../fileInfo.ts';
import { printDocument } from '../../doc/print.ts';
import { DOCX_TYPE } from '../../file/docx.ts';
import { saveBlob, fileName } from './download.ts';
import type { MenuEntry } from './menu.tsx';
export function useFileMenu(_open: boolean): () => MenuEntry[] {
  const editor = useEditor(),
    file = useFileInfo();
  return () => [
    {
      label: 'Open',
      run: () => {
        location.hash = '#/';
      },
    },
    {
      label: 'Download as .docx',
      run: () =>
        saveBlob(
          new Blob([editor.workbook.docx(editor.sheet)], { type: DOCX_TYPE }),
          fileName(file?.name ?? 'Document', 'docx'),
        ),
    },
    { label: 'Print', run: printDocument },
  ];
}
