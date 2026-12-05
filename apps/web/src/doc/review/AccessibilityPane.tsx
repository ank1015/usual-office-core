import type { DocStyle } from '@usual-office/core';
import { lazy, Suspense, useEffect, useState } from 'react';
import { openPane } from '../../editor/ribbon/hosts.tsx';
import { useDocView } from '../docState.ts';
import { type DocIndex, stylesByName } from '../model.ts';
import { accessibilityIssues } from './accessibility.ts';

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
const hasIssues = (body: DocIndex, styles: readonly DocStyle[]) =>
  accessibilityIssues(body, stylesByName(styles)).length > 0;
export function AccessibilityStatus() {
  const body = useDocView((v) => v.body),
    styles = useDocView((v) => v.styles);
  // The document opens with its verdict. After that, edits are checked once typing pauses,
  // and the verdict shown until then is the one for the text before them.
  const [checked, setChecked] = useState<{
    body: DocIndex;
    styles: readonly DocStyle[];
    issues: boolean;
  }>();
  if (!checked && body) setChecked({ body, styles, issues: hasIssues(body, styles) });
  useEffect(() => {
    if (!body || !checked || (checked.body === body && checked.styles === styles)) return;
    const timer = setTimeout(
      () => setChecked({ body, styles, issues: hasIssues(body, styles) }),
      120,
    );
    return () => clearTimeout(timer);
  }, [body, styles, checked]);
  const issues = checked?.issues ?? false;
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
