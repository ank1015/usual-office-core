// Help › What's New (DOCS-HELP-002): a pane, as Word's, listing what changed, newest first,
// under the month it came in.

import { openPane } from '../../editor/ribbon/hosts.tsx';
import type { EditorInstance } from '../../host.tsx';
import { WHATS_NEW } from './whatsNewEntries.ts';

function WhatsNew() {
  const months = [...new Set(WHATS_NEW.map((entry) => entry.when))];
  return (
    <div className="doc-whats-new">
      {months.map((month) => (
        <section key={month} aria-label={month}>
          <p className="doc-whats-new-when">{month}</p>
          {WHATS_NEW.filter((entry) => entry.when === month).map((entry) => (
            <article key={entry.title} className="doc-whats-new-card" aria-label={entry.title}>
              <h3>{entry.title}</h3>
              <ul>
                {entry.points.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}

export function openWhatsNew(editor: EditorInstance) {
  openPane({ id: 'whats-new', title: "What's New", render: () => <WhatsNew /> }, editor);
}
