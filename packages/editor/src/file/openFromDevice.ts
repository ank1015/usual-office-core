import { clearToast, showToast } from '../editor/toast.tsx';
import type { Route } from '../route.ts';
import type { Destination } from './destination.ts';
import { DOCX_TYPE } from './docx.ts';

const WORKBOOK_EXTENSION = 'uoffice';
/** PowerPoint's files (SLIDES-TAB-005). */
const POWERPOINT = '.pptx,.pptm,.potx,.potm,.ppsx,.ppsm';

/** Asks for a file and opens it, as a workbook of its own or, given `into`, tabs of that one. */
export function openFromDevice(navigate: (route: Route) => void, to: Destination) {
  const book = to.into?.id;
  const input = document.createElement('input');
  input.type = 'file';
  // A workbook file opens as a workbook of its own, so a tab's upload does not offer it.
  input.accept = `.docx,.xlsx,${POWERPOINT},${DOCX_TYPE}${book ? '' : ',.' + WORKBOOK_EXTENSION}`;
  input.hidden = true;
  input.addEventListener('cancel', () => input.remove());
  input.addEventListener('change', () => {
    const chosen = input.files?.[0];
    input.remove();
    if (chosen === undefined) return;
    showToast('Reading file…');
    void import('./readOfficeFile.ts')
      .then(({ importFromDevice }) => importFromDevice(chosen, to, (stage) => showToast(stage)))
      .then((file) => {
        clearToast();
        navigate({ page: 'doc', book: file.book, id: file.id });
      })
      .catch((error: unknown) => showToast(error instanceof Error ? error.message : String(error)));
  });
  // In the page while the picker is open, as browsers expect of a file input.
  document.body.append(input);
  input.click();
}
