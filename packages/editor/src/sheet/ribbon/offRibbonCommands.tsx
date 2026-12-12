// Commands shared with search that have no control on a ribbon tab.

import { useEffect, useLayoutEffect, useRef } from 'react';

import { may } from '../protection/policy.ts';
import { insertChart } from '../chart/insertChart.ts';
import { useEditor } from '../editor.tsx';
import { type Command, registerCommand } from '../../editor/ribbon/commands.ts';
import { useFileMenu } from '../../editor/ribbon/FileMenu.tsx';
import { linksAreBuiltIn, openInsertLink } from './insert/InsertLink.tsx';
import { useEditorInstance } from '../../host.tsx';

/** Registers the commands while the editor is open. */
export function useOffRibbonCommands() {
  const editor = useEditor();
  const fileEntries = useFileMenu();
  const commands = (): Command[] => [
    {
      tab: 'Insert',
      group: 'Charts',
      label: 'Insert chart',
      disabled: !may(editor, 'editObjects'),
      icon: 'insert:chart-column',
      run: () => insertChart(editor),
      offRibbon: true,
    },
    {
      tab: 'File',
      group: 'File',
      label: 'File',
      entries: fileEntries,
      offRibbon: true,
      menuOnly: true,
    },
    // The built-in links' (extensions/builtIns.ts).
    ...(linksAreBuiltIn(editor)
      ? [
          {
            tab: 'Insert',
            group: 'Links',
            label: 'Link',
            icon: 'file:link',
            shortcut: 'mod+k',
            run: () => openInsertLink(editor),
            offRibbon: true,
          },
        ]
      : []),
  ];
  // Read when the search reads them: as of the last render.
  const latest = useRef(commands);
  useLayoutEffect(() => {
    latest.current = commands;
  });
  const instance = useEditorInstance();
  useEffect(() => registerCommand(() => latest.current(), instance), [instance]);
}
