import { useMemo, useState } from 'react';
import { openPane } from '../../editor/ribbon/hosts.tsx';
import { useDocView, docView } from '../docState.ts';
import { stylesByName } from '../model.ts';
import { accessibilityIssues, type Finding } from './accessibility.ts';

function useFindings() {
  const { body, styles } = useDocView();
  return useMemo(
    () => (body ? accessibilityIssues(body, stylesByName(styles)) : []),
    [body, styles],
  );
}
export function openAccessibility() {
  openPane({ id: 'accessibility', title: 'Accessibility', render: () => <AccessibilityPane /> });
}
export function AccessibilityStatus() {
  const issues = useFindings();
  return (
    <button
      type="button"
      className="x-bar-button x-status-label"
      onPointerDown={(e) => e.preventDefault()}
      onClick={openAccessibility}
    >
      Accessibility: {issues.length ? 'Investigate' : 'Good to go'}
    </button>
  );
}
function AccessibilityPane() {
  const issues = useFindings();
  return (
    <div className="doc-accessibility">
      <h3>Inspection results</h3>
      {issues.length === 0 && <p>Good to go</p>}
      {(['Errors', 'Warnings'] as const).map((severity) => {
        const group = issues.filter((issue) => issue.severity === severity);
        return (
          group.length > 0 && (
            <section key={severity}>
              <h4>
                {severity} ({group.length})
              </h4>
              {group.map((issue) => (
                <Issue
                  key={[
                    issue.title,
                    issue.selection.anchor.paragraph,
                    issue.selection.anchor.at,
                  ].join(':')}
                  issue={issue}
                />
              ))}
            </section>
          )
        );
      })}
    </div>
  );
}
function Issue({ issue }: { issue: Finding }) {
  const [expanded, setExpanded] = useState(false);
  const { mode, finder } = useDocView();
  const [value, setValue] = useState('');
  const jump = () => finder?.select(issue.selection);
  return (
    <div className="doc-access-result" role="group" aria-label={issue.title}>
      <button type="button" className="doc-access-location" onClick={jump}>
        {issue.title}
        <small>{issue.location}</small>
      </button>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          jump();
          setExpanded(!expanded);
        }}
      >
        Recommended actions
      </button>
      {expanded && (
        <div>
          {issue.actions.map((action) => (
            <div key={action.label}>
              {action.field && (
                <label>
                  {action.field}
                  <input value={value} onChange={(e) => setValue(e.target.value)} />
                </label>
              )}
              <button
                type="button"
                disabled={mode === 'Viewing' || Boolean(action.field && !value.trim())}
                onClick={() => {
                  const ops = action.ops(value.trim());
                  const insert = ops.find((op) => op.type === 'insertText');
                  const selection = insert
                    ? {
                        anchor: { paragraph: insert.paragraph, at: insert.at },
                        focus: { paragraph: insert.paragraph, at: insert.at + insert.text.length },
                      }
                    : issue.selection;
                  docView().finder?.perform({ ops, selection });
                }}
              >
                {action.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
