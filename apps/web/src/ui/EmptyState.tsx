import type { ReactNode } from 'react';

/** Lightweight shared empty-state primitive for side panes, dialogs, and lists. */
export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ? `uo-empty ${className}` : 'uo-empty'}>
      {icon}
      {title && <strong className="uo-empty-title">{title}</strong>}
      {description && <p className="uo-empty-text">{description}</p>}
      {action}
    </div>
  );
}
