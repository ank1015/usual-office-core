import { lazy, Suspense } from 'react';
import { openPane } from '../../editor/ribbon/hosts.tsx';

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
