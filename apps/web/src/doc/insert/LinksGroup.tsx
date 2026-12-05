import { Button, Group } from '../../editor/ribbon/controls.tsx';
import { openDocLink } from './LinkDialog.tsx';

export function LinksGroup() {
  return (
    <Group name="Links">
      <Button label="Link" icon="insert:link" text shortcut="mod+k" onClick={openDocLink} />
    </Group>
  );
}
