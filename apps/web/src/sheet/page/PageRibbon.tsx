// A page's ribbon (decisions 0021 and 0022): Home (Edit mode, undo and redo, and the selected
// element's look: `PageHome.tsx`), Insert (elements: `PageInsert.tsx`), Design (the page's own
// look: `PageDesign.tsx`), Data (what it read and changed: `DataPane.tsx`), Code (its
// HTML beside it, starting it again, and the sites pages may reach: decision 0023), View (the width it
// is shown at, and full screen: the page alone over the window, not the browser's full screen,
// which the status bar's button is) and Review (comments on its elements: decision 0024; its
// changes and the workbook's versions).

import { openCommentsPane } from '../comments/CommentsPane.tsx';
import { useEditor } from '../editor.tsx';
import { useFileInfo } from '../fileInfo.ts';
import { showChanges } from '../history/request.ts';
import { Button, Group, RibbonTab, SplitButton } from '../ribbon/controls.tsx';
import { reportTo } from '../ribbon/FileMenu.tsx';
import { Ribbon, type RibbonTabSpec } from '../ribbon/WorkbookRibbon.tsx';
import { openVersionHistory } from '../versions/VersionHistory.tsx';
import { commentOnElement } from './PageComments.tsx';
import { DataTab } from './DataPane.tsx';
import { PageDesign } from './PageDesign.tsx';
import { PageHome } from './PageHome.tsx';
import { PageInsert } from './PageInsert.tsx';
import { type Device, reloadPage, setPageView, usePageView } from './pageView.ts';

function CodeTab() {
  const { code } = usePageView();
  return (
    <RibbonTab label="Code tools">
      <Group name="Code">
        <Button
          label="Edit HTML"
          icon="page:code"
          text
          pressed={code}
          keywords={['code', 'source', 'html', 'css', 'javascript']}
          onClick={() => setPageView({ code: !code })}
        />
        <Button label="Reload Page" icon="page:reload" text onClick={reloadPage} />
      </Group>
      <Group name="Network">
        <Button
          label="Allowed Sites"
          icon="page:sites"
          text
          keywords={['network', 'domains', 'fetch', 'cdn', 'api', 'internet']}
          onClick={() => setPageView({ sites: true })}
        />
      </Group>
    </RibbonTab>
  );
}

const DEVICES: { device: Device; label: string }[] = [
  { device: 'desktop', label: 'Desktop' },
  { device: 'tablet', label: 'Tablet' },
  { device: 'phone', label: 'Phone' },
];

function ViewTab() {
  const { device } = usePageView();
  return (
    <RibbonTab label="View tools">
      <Group name="Width">
        {DEVICES.map(({ device: each, label }) => (
          <Button
            key={each}
            label={label}
            icon={`page:${each}`}
            text
            pressed={device === each}
            onClick={() => setPageView({ device: each })}
          />
        ))}
      </Group>
      <Group name="Full Screen">
        <Button
          label="Full Screen"
          icon="full-screen"
          text
          keywords={['present', 'focus', 'hide the ribbon']}
          onClick={() => setPageView({ full: true })}
        />
      </Group>
    </RibbonTab>
  );
}

function ReviewTab() {
  const editor = useEditor();
  const file = useFileInfo();
  const { edit, selected } = usePageView();
  const chosen = edit ? selected?.id : undefined;
  return (
    <RibbonTab label="Review tools">
      <Group name="Comments">
        <Button
          label="New Comment"
          icon="review:new-comment"
          text
          disabled={chosen === undefined}
          onClick={() => {
            if (chosen !== undefined) commentOnElement(editor.sheet, chosen);
          }}
        />
        <Button label="Show Comments" icon="review:show-comments" text onClick={openCommentsPane} />
      </Group>
      <Group name="Changes">
        <SplitButton
          label="Changes and History"
          icon="review:changes-history"
          text
          onClick={() => showChanges({ scope: 'workbook' })}
          menu={() => [
            {
              label: 'Show Changes',
              icon: 'review:show-changes',
              run: () => showChanges({ scope: 'workbook' }),
            },
            {
              label: 'Version History',
              icon: 'review:version-history',
              disabled: file === undefined,
              run: () => {
                if (file !== undefined)
                  openVersionHistory({
                    fileId: file.id,
                    current: file.current,
                    report: (cause) => reportTo(editor, cause),
                  });
              },
            },
          ]}
        />
      </Group>
    </RibbonTab>
  );
}

const TABS: readonly RibbonTabSpec[] = [
  { name: 'Home', Commands: PageHome },
  { name: 'Insert', Commands: PageInsert },
  { name: 'Design', Commands: PageDesign },
  { name: 'Data', Commands: DataTab },
  { name: 'Code', Commands: CodeTab },
  { name: 'View', Commands: ViewTab },
  { name: 'Review', Commands: ReviewTab },
];

export function PageRibbon() {
  return <Ribbon tabs={TABS} />;
}
