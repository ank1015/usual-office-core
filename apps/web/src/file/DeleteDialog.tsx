import { useState } from 'react';
import { RibbonDialog } from '../editor/ribbon/controls.tsx';

export function DeleteDialog({
  file,
  onDelete,
  onClose,
}: {
  file: { name: string };
  onDelete: () => Promise<void>;
  onClose: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();
  async function confirm() {
    setDeleting(true);
    setError(undefined);
    try {
      await onDelete();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setDeleting(false);
    }
  }

  return (
    <RibbonDialog
      title={`Delete ${file.name}?`}
      action="Delete"
      close={onClose}
      busy={deleting}
      focusCancel
      submit={() => void confirm()}
    >
      <p>This document will be deleted from this browser.</p>
      {error !== undefined && <p role="alert">{error}</p>}
    </RibbonDialog>
  );
}
