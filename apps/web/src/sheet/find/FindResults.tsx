import { toA1 } from '@usual-office/core/sheets';
import { memo } from 'react';

import { isFormula } from '../formula/tokens.ts';
import { contains } from '../gridSelection.ts';
import type { Reference } from './reference.ts';
import type { Match } from './search.ts';

export type ResultName = { name: string; reference: Reference };

/** Highlights hits on the showing sheet, including cells as they scroll into view. */
export const FindHighlights = memo(function FindHighlights({
  matches,
  sheet,
}: {
  matches: Match[];
  sheet: string;
}) {
  const cells = matches.filter((match) => match.sheet === sheet);
  if (cells.length === 0) return null;
  const addresses = cells.map(({ row, col }) => `[aria-label="${toA1(row, col)}"]`).join(',');
  return (
    <style>{`.sheet-surface .grid [role="gridcell"]:is(${addresses})::before {
      content: '';
      position: absolute;
      inset: 0;
      background: color-mix(in srgb, var(--accent) 22%, transparent);
      pointer-events: none;
    }`}</style>
  );
});

export function FindResults({
  book,
  sheets,
  matches,
  names,
  workbookScope,
  show,
}: {
  book: string;
  sheets: Map<string, string>;
  matches: Match[];
  names: ResultName[];
  workbookScope: boolean;
  show: (match: Match) => void;
}) {
  const headings = workbookScope
    ? ['Book', 'Sheet', 'Name', 'Cell', 'Value', 'Formula']
    : ['Sheet', 'Cell', 'Value'];

  return (
    <section className="find-results" aria-labelledby="find-results-title">
      <h3 id="find-results-title" aria-live="polite">
        Results found ({matches.length})
      </h3>
      <div className="find-result-scroll">
        <table aria-labelledby="find-results-title" data-workbook={workbookScope || undefined}>
          <thead>
            <tr>
              {headings.map((heading) => (
                <th key={heading} scope="col">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matches.map((match) => {
              const { sheet, row, col, cell } = match;
              const address = toA1(row, col);
              const defined = names
                .filter(
                  ({ reference }) =>
                    reference.sheet === sheet && contains(reference.range, row, col),
                )
                .map(({ name }) => name)
                .join(', ');
              return (
                <tr key={`${sheet}:${row}:${col}`} onClick={() => show(match)}>
                  {workbookScope && <td>{book}</td>}
                  <td>{sheets.get(sheet)}</td>
                  {workbookScope && <td>{defined}</td>}
                  <td>
                    <button type="button" className="sheet-tool find-result-cell">
                      {address}
                    </button>
                  </td>
                  <td>{cell?.display}</td>
                  {workbookScope && <td>{isFormula(cell?.input) ? cell.input : ''}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
