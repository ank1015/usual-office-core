import type { DocObject } from '@usual-office/core';
import { lazy, Suspense, useLayoutEffect, useRef } from 'react';
import { openDialog } from '../../editor/ribbon/controls.tsx';
import { typeText } from '../edits.ts';
import type { Place } from '../model.ts';
import { docView } from '../docState.ts';
import { insertEdit, insertTarget, insertionMarks } from './insertEdit.ts';
import { equationMath } from './math.ts';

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
const EquationDialog = lazy(() => import('./EquationDialog.tsx'));
export function openEquation(existing?: Equation, place?: Place) {
  const target = insertTarget();
  if (!target || docView().mode === 'Viewing') return;
  const selection = place
    ? { anchor: place, focus: { ...place, at: place.at + 1 } }
    : target.selection;
  openDialog((close) => (
    <Suspense fallback={null}>
      <EquationDialog
        existing={existing}
        close={close}
        save={(object) => {
          if (!existing) {
            insertEdit((index, _id, at) =>
              typeText(index, at, '\uFFFC', { ...insertionMarks(index, at), object }),
            );
            return;
          }
          const edit = typeText(target.index, selection, '\uFFFC', {
            ...insertionMarks(target.index, selection),
            object,
          });
          if (edit) target.finder.perform(edit);
        }}
      />
    </Suspense>
  ));
}
