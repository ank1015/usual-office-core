// spec: CANVAS-EDIT-033 (Replace: a file, or an http or https URL)
import { useRef, useState } from 'react';

import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import type { EditController } from '../edit/controller.ts';
import type { ElementInfo, ImageFill } from '../runtime/protocol.ts';
import { DIALOG } from '../ui/index.ts';
import { imageFromUrl, replaceImage } from './image.ts';

const CHANGED = 'The picture changed while the dialog was open.';

export function openReplaceImage(
  edit: EditController,
  frame: string,
  info: ElementInfo,
  opened: ImageFill,
): void {
  openDialog(
    (close) => (
      <ReplaceImage
        close={close}
        replace={(file) => replaceImage(edit, frame, info, opened, file)}
      />
    ),
    edit.session.editor,
  );
}

function ReplaceImage({
  close,
  replace,
}: {
  close: () => void;
  replace: (file: File) => Promise<boolean>;
}) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const run = async (get: () => Promise<File>) => {
    setBusy(true);
    setError('');
    try {
      if (await replace(await get())) close();
      else setError(CHANGED);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <RibbonDialog
      title="Replace Image"
      className={DIALOG}
      close={close}
      action="Replace"
      busy={busy}
      disabled={!url.trim()}
      submit={() => void run(() => imageFromUrl(url))}
      buttons={
        <button type="button" disabled={busy} onClick={() => file.current?.click()}>
          Choose File…
        </button>
      }
    >
      <RibbonField label="Image URL">
        <input
          data-dialog-initial
          value={url}
          spellCheck={false}
          onChange={(e) => setUrl(e.currentTarget.value)}
        />
      </RibbonField>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        aria-label="Image file"
        onChange={(e) => {
          const chosen = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (chosen) void run(async () => chosen);
        }}
      />
      {error ? (
        <p className="ribbon-error" role="alert">
          {error}
        </p>
      ) : null}
    </RibbonDialog>
  );
}
