// spec: CANVAS-EDIT-042 (hyperlinks on elements)
// Link (Shift+Cmd+U): the primary's hyperlink; Save sets it on the picked elements, Remove takes it
// off. One batch each.
import { useState } from 'react';

import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import type { CanvasSession } from '../session.ts';
import { DIALOG } from '../ui/index.ts';

/** A typed address as an href: a bare host (`example.com`) gets `https://`. */
export function hrefOf(typed: string): string {
  const text = typed.trim();
  if (!text) return '';
  if (/^[a-z][a-z\d+.-]*:/i.test(text) || /^[#/?.]/.test(text)) return text;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(text)) return `https://${text}`;
  return text;
}

export function openLink(session: CanvasSession): void {
  const picked = session.view.picked;
  const primary = picked?.elements.at(-1);
  if (!picked || !primary) return;
  let href = '';
  try {
    href = session.canvas.hyperlink(picked.frame, primary).href ?? '';
  } catch {
    /* No link. */
  }
  const frame = picked.frame;
  const elements = [...picked.elements];
  openDialog(
    (close) => (
      <LinkDialog
        initial={href}
        close={close}
        save={(to) =>
          session.apply({
            type: 'setHyperlink',
            frame,
            elements,
            href: to,
          })
        }
      />
    ),
    session.editor,
  );
}

function LinkDialog({
  initial,
  close,
  save,
}: {
  initial: string;
  close: () => void;
  save: (href: string | null) => void;
}) {
  const [text, setText] = useState(initial);
  const href = hrefOf(text);
  return (
    <RibbonDialog
      title="Link"
      className={DIALOG}
      close={close}
      action="Save"
      disabled={!href}
      submit={() => {
        save(href);
        close();
      }}
      buttons={
        initial ? (
          <button
            type="button"
            onClick={() => {
              save(null);
              close();
            }}
          >
            Remove
          </button>
        ) : undefined
      }
    >
      <RibbonField label="Address">
        <input
          data-dialog-initial
          value={text}
          spellCheck={false}
          onChange={(e) => setText(e.currentTarget.value)}
        />
      </RibbonField>
    </RibbonDialog>
  );
}
