// A formula's text with its references in their colours, as Sheets shows it while it is edited:
// in the cell and in the formula bar alike. Table references are coloured too.

import { Fragment, type ReactNode } from 'react';

import { useRefContext } from './formulaTables.ts';
import { referenceColors, references, tokenize } from './tokens.ts';

export function FormulaText({ text }: { text: string }) {
  const refs = references(tokenize(text), useRefContext());
  const colors = referenceColors(refs);
  const parts: ReactNode[] = [];
  let at = 0;
  refs.forEach((ref, i) => {
    if (ref.start > at) parts.push(<Fragment key={`t${at}`}>{text.slice(at, ref.start)}</Fragment>);
    parts.push(
      <span key={`r${ref.start}`} className="formula-ref" style={{ color: colors[i] }}>
        {ref.text}
      </span>,
    );
    at = ref.end;
  });
  if (at < text.length) parts.push(<Fragment key={`t${at}`}>{text.slice(at)}</Fragment>);
  return <>{parts}</>;
}
