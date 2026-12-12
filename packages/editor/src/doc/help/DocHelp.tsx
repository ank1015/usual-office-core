// A document's Help tab (DOCS-HELP), as Word's: Keyboard Shortcuts and What's New. Word's Help,
// Contact Support and Feedback reach Microsoft's online services, so are left out.

import './help.css';

import { Button, Group, RibbonTab } from '../../editor/ribbon/controls.tsx';
import { useEditorInstance } from '../../host.tsx';
import { openKeyboardShortcuts } from './KeyboardShortcuts.tsx';
import { openWhatsNew } from './WhatsNew.tsx';

export function DocHelp() {
  const editor = useEditorInstance();
  return (
    <RibbonTab label="Help">
      <Group name="Help">
        <Button
          label="Keyboard Shortcuts"
          icon="doc:keyboard"
          text
          onClick={() => openKeyboardShortcuts(editor)}
        />
        <Button label="What's New" icon="doc:whats-new" text onClick={() => openWhatsNew(editor)} />
      </Group>
    </RibbonTab>
  );
}
