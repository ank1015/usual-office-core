import { Button, Group, RibbonTab, openDialog } from '../editor/ribbon/controls.tsx';
import { useDocView, useDocState } from './docState.ts';

import { CaptionDialog, CrossReferenceDialog, updateFields } from './parts/ReferenceDialogs.tsx';
import { allParagraphs } from './parts/indexes.ts';
import { NoteDialog } from './parts/NoteDialog.tsx';
import { TocDialog } from './parts/TocDialog.tsx';

export function DocReferences() {
  const docState = useDocState();
  const parts = useDocView((v) => v.parts);
  const hasSelection = useDocView((v) => !!v.selection);
  const selectedToc = useDocView((v) => v.selectedToc);
  const inBody = useDocView((v) => v.body?.has(v.selection?.focus.paragraph ?? '') === true);
  const hasToc = useDocView((v) => v.index?.doc.blocks.some((b) => b.kind === 'toc'));
  const hasFootnotes = useDocView((v) => v.index?.doc.notes?.some((n) => n.kind === 'foot'));
  const hasEndnotes = useDocView((v) => v.index?.doc.notes?.some((n) => n.kind === 'end'));
  const hasReferences = useDocView(
    ({ body }) =>
      !!body &&
      allParagraphs(body).paragraphs.some((p) =>
        p.runs?.some((r) => r.object?.kind === 'reference'),
      ),
  );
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
          label="Update Table"
          text
          icon="parts:contents"
          disabled={!inBody || !hasToc}
          onClick={() => parts?.updateContents()}
        />
        <Button
          label="Remove Table of Contents"
          icon="parts:remove"
          disabled={!inBody || !hasToc}
          onClick={() => parts?.contents(true)}
        />
        <Button
          label="Custom Table of Contents"
          icon="parts:options"
          disabled={!inBody && !selectedToc}
          onClick={() => {
            const toc = docState.view().body?.doc.blocks.find((b) => b.id === selectedToc);
            openDialog((close) => (
              <TocDialog toc={toc?.kind === 'toc' ? toc : undefined} close={close} />
            ));
          }}
        />
      </Group>
      <Group name="Footnotes">
        <Button
          label="Footnote and Endnote Options"
          icon="parts:options"
          onClick={() => openDialog((close) => <NoteDialog close={close} />)}
        />
        <Button
          label="Insert Footnote"
          text
          icon="parts:footnote"
          disabled={!inBody}
          onClick={() => parts?.insertNote('foot')}
        />

        <Button
          label="Insert Endnote"
          text
          icon="parts:endnote"
          disabled={!inBody}
          onClick={() => parts?.insertNote('end')}
        />
        <Button
          label="Show Footnotes"
          icon="parts:footnote"
          disabled={!hasFootnotes}
          onClick={() => parts?.showNote('foot')}
        />
        <Button
          label="Show Endnotes"
          icon="parts:endnote"
          disabled={!hasEndnotes}
          onClick={() => parts?.showNote('end')}
        />
      </Group>
      <Group name="Captions">
        <Button
          label="Insert Caption"
          text
          icon="parts:caption"
          disabled={!hasSelection}
          onClick={() => openDialog((close) => <CaptionDialog close={close} />)}
        />
        <Button
          label="Cross-reference"
          text
          icon="insert:link"
          disabled={!hasSelection}
          onClick={() => openDialog((close) => <CrossReferenceDialog close={close} />)}
        />
        <Button
          label="Update Field"
          icon="parts:update"
          disabled={!hasReferences}
          onClick={() => updateFields()}
        />
      </Group>
    </RibbonTab>
  );
}
