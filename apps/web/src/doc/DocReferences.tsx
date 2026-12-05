import { Button, Group, RibbonTab, openDialog } from '../editor/ribbon/controls.tsx';
import { useDocView } from './docState.ts';

import { NoteDialog } from './parts/NoteDialog.tsx';
import { TocDialog } from './parts/TocDialog.tsx';

export function DocReferences() {
  const { parts, index, selection, selectedToc } = useDocView();
  const body = parts?.body();
  const inBody = body?.has(selection?.focus.paragraph ?? '') === true;
  const notes = index?.doc.notes ?? [];
  return (
    <RibbonTab label="References">
      <Group name="Table of Contents">
        <Button
          label="Insert Table of Contents"
          text
          icon="parts:contents"
          disabled={!inBody}
          onClick={() => parts?.contents(false)}
        />

        <Button
          label="Remove Table of Contents"
          text
          icon="parts:remove"
          disabled={!inBody || !index?.doc.blocks.some((b) => b.kind === 'toc')}
          onClick={() => parts?.contents(true)}
        />
        <Button
          label="Custom Table of Contents"
          icon="parts:contents"
          text
          disabled={!inBody && !selectedToc}
          onClick={() => {
            const toc = body?.doc.blocks.find((b) => b.id === selectedToc);
            openDialog((close) => (
              <TocDialog toc={toc?.kind === 'toc' ? toc : undefined} close={close} />
            ));
          }}
        />
      </Group>
      <Group name="Footnotes">
        <Button
          label="Footnote and Endnote Options"
          icon="parts:footnote"
          onClick={() => openDialog((close) => <NoteDialog close={close} />)}
        />
        <Button
          label="Insert Footnote"
          text
          icon="parts:footnote"
          disabled={!inBody}
          shortcut="mod+alt+f"
          onClick={() => parts?.insertNote('foot')}
        />

        <Button
          label="Insert Endnote"
          text
          icon="parts:endnote"
          disabled={!inBody}
          shortcut="mod+alt+d"
          onClick={() => parts?.insertNote('end')}
        />
        <Button
          label="Show Footnotes"
          text
          icon="parts:footnote"
          disabled={!notes.some((n) => n.kind === 'foot')}
          onClick={() => parts?.showNote('foot')}
        />
        <Button
          label="Show Endnotes"
          text
          icon="parts:endnote"
          disabled={!notes.some((n) => n.kind === 'end')}
          onClick={() => parts?.showNote('end')}
        />
      </Group>
    </RibbonTab>
  );
}
