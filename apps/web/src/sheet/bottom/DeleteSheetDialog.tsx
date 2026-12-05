// Asks before a sheet is deleted, as Sheets does.

import { useLayoutEffect, useRef } from 'react';

import { useEditor } from '../editor.tsx';

export function DeleteSheetDialog({ sheet, onClosed }: { sheet: string; onClosed: () => void }) {
  const editor = useEditor();
  const dialog = useRef<HTMLDialogElement>(null);
  const name = editor.sheets.find((s) => s.id === sheet)?.name ?? '';

  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  function close(remove: boolean) {
    dialog.current?.close();
    if (remove) editor.apply({ type: 'removeSheet', sheet });
  }

  return (
    <dialog
      ref={dialog}
      className="sheet-dialog"
      aria-label="Delete sheet"
      onClose={() => {
        onClosed();
        editor.focusGrid();
      }}
    >
      <p>Are you sure you want to delete “{name}”?</p>
      <div className="sheet-dialog-actions">
        <button type="button" onClick={() => close(false)}>
          Cancel
        </button>
        <button type="button" className="primary" autoFocus onClick={() => close(true)}>
          OK
        </button>
      </div>
    </dialog>
  );
}
