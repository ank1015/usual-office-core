// The Tokens tab's exports (CANVAS-TOKEN-012): Copy as CSS, Copy as Tailwind, Copy as Markdown,
// and Export… to a `.css` or `.md` file, from the engine's `tokensCss`, `tokensTailwind` and
// `tokensMarkdown`.

import { useState } from 'react';

import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { fileName, saveBlob } from '../../editor/ribbon/download.ts';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { showToast } from '../../editor/toast.tsx';
import { tabName } from '../io/context.ts';
import type { CanvasSession } from '../session.ts';
import { DIALOG, Select } from '../ui/index.ts';

type Format = 'css' | 'md';

/** The text of one export. */
export function tokensText(session: CanvasSession, as: 'css' | 'tailwind' | 'md'): string {
  const { canvas } = session;
  if (as === 'css') return canvas.tokensCss();
  if (as === 'tailwind') return canvas.tokensTailwind();
  return canvas.tokensMarkdown();
}

function copy(session: CanvasSession, text: string) {
  void navigator.clipboard.writeText(text).then(
    () => undefined,
    () => showToast("Couldn't copy to the clipboard.", session.editor),
  );
}

/** The Tokens tab's menu. */
export function exportMenu(session: CanvasSession): MenuEntry[] {
  const none = session.canvas.tokens().length === 0;
  return [
    { label: 'Copy as CSS', disabled: none, run: () => copy(session, tokensText(session, 'css')) },
    {
      label: 'Copy as Tailwind',
      disabled: none,
      run: () => copy(session, tokensText(session, 'tailwind')),
    },
    {
      label: 'Copy as Markdown',
      disabled: none,
      run: () => copy(session, tokensText(session, 'md')),
    },
    { type: 'divider' },
    {
      label: 'Export…',
      disabled: none,
      run: () =>
        openDialog((close) => <ExportTokens session={session} close={close} />, session.editor),
    },
  ];
}

function ExportTokens({ session, close }: { session: CanvasSession; close: () => void }) {
  const [format, setFormat] = useState<Format>('css');
  return (
    <RibbonDialog
      title="Export Tokens"
      className={`${DIALOG} tk-export`}
      close={close}
      action="Export"
      submit={() => {
        const text = tokensText(session, format);
        const type = format === 'css' ? 'text/css' : 'text/markdown';
        saveBlob(
          new Blob([text], { type: `${type};charset=utf-8` }),
          fileName(`${tabName(session)} tokens`, format),
        );
        close();
      }}
    >
      <Select
        label="Format"
        value={format}
        options={[
          { value: 'css', label: 'CSS (.css)' },
          { value: 'md', label: 'Markdown (.md)' },
        ]}
        onChange={(v) => setFormat(v as Format)}
      />
    </RibbonDialog>
  );
}
