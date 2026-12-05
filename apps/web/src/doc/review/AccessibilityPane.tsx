import { lazy, Suspense, useEffect, useState } from 'react';
import { openPane } from '../../editor/ribbon/hosts.tsx';
import { useDocView } from '../docState.ts';
import { stylesByName } from '../model.ts';

const AccessibilityPane = lazy(() => import('./AccessibilityResults.tsx'));
export function openAccessibility() {
  openPane({
    id: 'accessibility',
    title: 'Accessibility',
    render: () => (
      <Suspense fallback={null}>
        <AccessibilityPane />
      </Suspense>
    ),
  });
}
export function AccessibilityStatus() {
  const body = useDocView((v) => v.body),
    styles = useDocView((v) => v.styles);
  const [issues, setIssues] = useState(false);
  useEffect(() => {
    if (!body) return;
    let active = true;
    // Coalesce successive edits and leave the document's first frame for its pages.
    const timer = setTimeout(() => {
      void import('./accessibility.ts').then(({ accessibilityIssues }) => {
        if (active) setIssues(accessibilityIssues(body, stylesByName(styles)).length > 0);
      });
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [body, styles]);
  return (
    <button
      type="button"
      className="x-bar-button x-status-label"
      onPointerDown={(e) => e.preventDefault()}
      onClick={openAccessibility}
    >
      Accessibility: {issues ? 'Investigate' : 'Good to go'}
    </button>
  );
}
