// A row of the Design pane: its fields, then the 24 px column its icon buttons sit in, kept
// empty when it has none so the fields line up down the section.
import type { ReactNode } from 'react';

export function Line({ children, trailing }: { children: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="cv-de-row" data-trailing="">
      {children}
      {trailing ?? <span className="cv-de-spacer" />}
    </div>
  );
}
