// A page's Data tab and pane (decisions 0024, 0026): what the running page read and changed.

import { useEditor } from '../editor.tsx';
import { Button, Group, RibbonTab } from '../ribbon/controls.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { type Activity, setDataPane, useDataPane, usePageActivity } from './pageData.ts';
import { type PageHost, rangeText } from './pageWrites.ts';
import './data.css';

export function DataTab() {
  const { open } = useDataPane();
  return (
    <RibbonTab label="Data tools">
      <Group name="Data">
        <Button
          label="Data Pane"
          icon="data:queries-connections"
          text
          pressed={open}
          keywords={['read', 'changed', 'cells']}
          onClick={() => setDataPane(!open)}
        />
      </Group>
    </RibbonTab>
  );
}

/** What a page read or changed, as ranges. */
function describe(host: PageHost, activity: Activity): string {
  const shown = activity.sources.slice(0, 3).map((source) => rangeText(host.sheets, source));
  const more = activity.sources.length - shown.length;
  return more > 0 ? `${shown.join(', ')}, +${more}` : shown.join(', ');
}

export function DataPane({ id }: { id: string }) {
  const editor = useEditor();
  const host: PageHost = { workbook: editor.workbook, sheets: editor.sheets };
  const { reads, changes } = usePageActivity(id);

  return (
    <aside className="x-pane page-data" aria-label="Data">
      <header className="x-pane-header">
        <h2>Data</h2>
        <button
          type="button"
          className="x-pane-button"
          aria-label="Close data"
          data-tip="Close"
          onClick={() => setDataPane(false)}
        >
          <Icon icon="dismiss" size={16} />
        </button>
      </header>
      <div className="x-pane-body">
        <section aria-label="Read">
          <h3>Read</h3>
          {reads.length === 0 ? (
            <p className="x-pane-empty">None</p>
          ) : (
            <ul className="page-data-seen" aria-label="Read">
              {reads.map((read) => (
                <li key={read.key}>{describe(host, read)}</li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label="Changed">
          <h3>Changed</h3>
          {changes.length === 0 ? (
            <p className="x-pane-empty">None</p>
          ) : (
            <ul className="page-data-seen" aria-label="Changed">
              {changes.map((made) => (
                <li key={made.key}>{describe(host, made)}</li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </aside>
  );
}
