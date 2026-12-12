// A panel's sections (spec/canvas/stage.md, "The look"): a 40 px header row with a semibold
// 12 px title and 24 px icon actions at the right, the body below, hairlines between sections.
import type { ReactNode } from 'react';

import './ui.css';

export function SectionHeader({
  title,
  id,
  children,
}: {
  title: ReactNode;
  /** The title's id, for `aria-labelledby`. */
  id?: string | undefined;
  /** The actions: `IconButton`s. */
  children?: ReactNode;
}) {
  return (
    <div className="cv-ui-section-header">
      <h3 className="cv-ui-section-title" id={id}>
        {title}
      </h3>
      {children ? <div className="cv-ui-section-actions">{children}</div> : null}
    </div>
  );
}

export function Section({
  title,
  actions,
  label,
  className,
  children,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  /** The section's accessible name when its title is not plain text. */
  label?: string | undefined;
  className?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <section
      className={className ? `cv-ui-section ${className}` : 'cv-ui-section'}
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
    >
      {title !== undefined ? <SectionHeader title={title}>{actions}</SectionHeader> : null}
      {children !== undefined ? <div className="cv-ui-section-body">{children}</div> : null}
    </section>
  );
}

/** Fields side by side: two columns by default, on the 8 px grid. */
export function FieldGrid({
  columns = 2,
  children,
}: {
  columns?: 1 | 2 | 3 | 4;
  children: ReactNode;
}) {
  return (
    <div className="cv-ui-grid" data-columns={columns}>
      {children}
    </div>
  );
}
