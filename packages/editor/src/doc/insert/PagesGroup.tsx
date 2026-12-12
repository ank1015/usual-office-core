import { useEditorCommands } from '../../editor/editor.tsx';
import { Button, Group } from '../../editor/ribbon/controls.tsx';
import { useDocView } from '../docState.ts';
import { canInsertBreak, insertPageBreak } from '../pageBreak.ts';
import { textLocked } from '../review/actions.ts';

export function PagesGroup() {
  const editor = useEditorCommands();
  const disabled = useDocView((v) => textLocked(v.mode) || !canInsertBreak(v.index, v.selection));
  return (
    <Group name="Pages">
      <Button
        label="Page Break"
        icon="doc:page-break"
        text
        disabled={disabled}
        onClick={() => insertPageBreak(editor)}
      />
    </Group>
  );
}
