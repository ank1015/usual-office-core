import type { DocObject } from '@usual-office/core/docs';
import { lazy, Suspense, useLayoutEffect, useRef } from 'react';
import { openPane } from '../../editor/ribbon/hosts.tsx';
import { typeText } from '../edits.ts';
import type { Place } from '../model.ts';
import { currentDocState } from '../docState.ts';
import { insertEdit, insertTarget, insertionMarks } from './insertEdit.ts';
import { rememberEquation } from './equationGallery.ts';
import { equationMath, linearText } from './math.ts';
import { textLocked } from '../review/actions.ts';

export type Equation = Extract<DocObject, { kind: 'equation' }>;
export function MathPreview({
  omml,
  namespaces,
}: {
  omml: string;
  namespaces?: Record<string, string> | undefined;
}) {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    host.current?.replaceChildren(equationMath(omml, namespaces));
  }, [omml, namespaces]);
  return <span ref={host} />;
}
const EquationPane = lazy(() => import('./EquationPane.tsx'));
// Shared by every editor on the page: only a counter that keys each dialog anew.
let opened = 0;

function BlankEquation() {
  return (
    <Suspense fallback={null}>
      <EquationPane
        initial=""
        existing={false}
        save={(linear, omml) => {
          const object: Equation = { kind: 'equation', linear, omml };
          const done = insertEdit((index, _id, at) =>
            typeText(index, at, '\uFFFC', { ...insertionMarks(index, at), object }),
          );
          if (done) rememberEquation(linear);
          return done;
        }}
      />
    </Suspense>
  );
}

/**
 * Opens Equation Tools: for a new equation at the caret, or for the one given (double-clicked
 * on the page), at its place.
 */
export function openEquation(existing?: Equation, place?: Place) {
  const docState = currentDocState();
  const target = insertTarget();
  if (!target || textLocked(docState.view().mode)) return;
  const selection = place
    ? { anchor: place, focus: { ...place, at: place.at + 1 } }
    : target.selection;
  const initial = existing
    ? (existing.linear ?? linearText(equationMath(existing.omml, existing.namespaces)))
    : '';
  const key = ++opened;
  openPane({
    id: 'equation',
    title: 'Equation Tools',
    renderOnSwitch: BlankEquation,
    render: !existing
      ? () => <BlankEquation key={key} />
      : () => (
          <Suspense fallback={null}>
            <EquationPane
              key={key}
              initial={initial}
              existing
              save={(linear, omml) => {
                const object: Equation = {
                  kind: 'equation',
                  linear,
                  omml: linear === initial ? existing.omml : omml,
                };
                const edit = typeText(target.index, selection, '\uFFFC', {
                  ...insertionMarks(target.index, selection),
                  object,
                });
                if (!edit || !target.finder.perform(edit)) return false;
                rememberEquation(linear);
                // The equation changed, the pane goes on for new ones.
                openEquation();
                return true;
              }}
            />
          </Suspense>
        ),
  });
}
