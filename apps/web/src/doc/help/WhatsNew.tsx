// Help › What's New (DOCS-HELP-002): a pane, as Word's, listing what changed, newest first.

import { openPane } from '../../editor/ribbon/hosts.tsx';
import { WHATS_NEW } from './whatsNew.ts';

function WhatsNew() {
  return (
    <div className="doc-whats-new">
      {WHATS_NEW.map((entry) => (
        <article key={entry.title} className="doc-whats-new-card" aria-label={entry.title}>
          <h3>{entry.title}</h3>
          <p className="doc-whats-new-when">{entry.when}</p>
          <ul>
            {entry.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </article>
      ))}
    </div>
  );
}

export function openWhatsNew() {
  openPane({ id: 'whats-new', title: "What's New", render: () => <WhatsNew /> });
}
