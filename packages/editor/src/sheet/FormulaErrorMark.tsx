import { useState } from 'react';

export function FormulaErrorMark({ message }: { message: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid-error-mark">
      <button
        type="button"
        aria-label="Error checking"
        aria-expanded={open}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (open && event.key === 'Escape') {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {open ? <div role="status">{message}</div> : null}
    </div>
  );
}
