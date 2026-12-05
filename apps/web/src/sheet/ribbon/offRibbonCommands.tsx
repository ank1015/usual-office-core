// The commands the search box finds that are on none of our tabs: the File menu's, and those of
// Excel's tabs the editor leaves out (View: Freeze Panes, Gridlines, Zoom; Insert's Link, until
// that tab has it). Registered as the tabs' controls
// register theirs (`commands.ts`), but run where they are, with no tab shown.

import { useEffect, useLayoutEffect, useRef } from 'react';

import { useEditor } from '../editor.tsx';
import { type Command, registerCommand } from './commands.ts';
import { useFileMenu } from './FileMenu.tsx';
import { openInsertLink } from './insert/InsertLink.tsx';

/** Registers the commands while the editor is open. */
export function useOffRibbonCommands() {
  const editor = useEditor();
  const fileEntries = useFileMenu();
  const commands = (): Command[] => [
    {
      tab: 'File',
      group: 'File',
      label: 'File',
      entries: fileEntries,
      offRibbon: true,
      menuOnly: true,
    },
    {
      tab: 'Insert',
      group: 'Links',
      label: 'Link',
      icon: 'file:link',
      shortcut: 'mod+k',
      run: () => openInsertLink(editor),
      offRibbon: true,
    },
  ];
  // Read when the search reads them: as of the last render.
  const latest = useRef(commands);
  useLayoutEffect(() => {
    latest.current = commands;
  });
  useEffect(() => registerCommand(() => latest.current()), []);
}
