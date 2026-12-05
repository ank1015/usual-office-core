// Saving a file to the device, as the File menu and Version History do: the browser's download,
// with Excel's toast saying it is under way.

import { showToast } from '../toast.tsx';

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  showToast(`Downloading ${name}…`);
}

/** A file's name, made safe to save: what a file system refuses becomes `_`. */
export function fileName(name: string, extension: string) {
  const safe = name.replaceAll(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled workbook';
  return `${safe}.${extension}`;
}

/** A workbook's file, downloaded as `.usheet`. */
export function saveWorkbook(json: string, name: string) {
  saveBlob(new Blob([json], { type: 'application/json' }), fileName(name, 'usheet'));
}
