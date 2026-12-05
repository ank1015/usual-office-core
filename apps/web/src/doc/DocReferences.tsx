import { Button, Group, RibbonTab } from '../editor/ribbon/controls.tsx';
import { useDocView } from './docState.ts';

export function DocReferences() {
  const { parts, index, selection } = useDocView();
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
          label="Update Table"
          text
          icon="parts:contents"
          disabled={!inBody || !index?.doc.blocks.some((b) => b.kind === 'toc')}
          onClick={() => parts?.updateContents()}
        />
        <Button
          label="Remove Table of Contents"
          text
          icon="parts:remove"
          disabled={!inBody || !index?.doc.blocks.some((b) => b.kind === 'toc')}
          onClick={() => parts?.contents(true)}
        />
      </Group>
      <Group name="Footnotes">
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
