import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { isEventIn } from '../../shadow.ts';

const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'full' });
const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });
const weekdays = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const arrowSteps: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

export function dateInput(date: Date) {
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
}

export function DateEntryPicker({
  anchor,
  today,
  dismiss,
  restoreFocus,
  choose,
}: {
  anchor: DOMRect;
  today: Date;
  dismiss: () => void;
  restoreFocus: () => void;
  choose: (date: Date) => void;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const offset = month.getDay();
  const days = new Date(year, monthIndex + 1, 0).getDate();
  const slots = Math.ceil((offset + days) / 7) * 7;
  const todayShown = year === today.getFullYear() && monthIndex === today.getMonth();

  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!popup) return;
    const place = () => {
      const { width, height } = popup.getBoundingClientRect();
      const right = anchor.right + 8;
      const left = right + width < innerWidth ? right : Math.max(8, anchor.left - width - 8);
      popup.style.left = `${left}px`;
      popup.style.top = `${Math.max(8, Math.min(anchor.top - 8, innerHeight - height - 8))}px`;
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor]);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (!isEventIn(popupRef.current, event)) dismiss();
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [dismiss]);

  return (
    <div
      className="grid-date-picker"
      ref={popupRef}
      role="dialog"
      aria-label="Date picker"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          dismiss();
          restoreFocus();
          return;
        }
        const step = arrowSteps[event.key];
        if (step === undefined || !(event.target instanceof HTMLElement)) return;
        const day = event.target.dataset['dateDay'];
        if (day === undefined) return;
        event.preventDefault();
        popupRef.current
          ?.querySelector<HTMLElement>(`[data-date-day="${Number(day) + step}"]`)
          ?.focus();
      }}
    >
      <div className="grid-date-picker-header">
        <strong aria-live="polite">{monthName.format(month)}</strong>
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}
        >
          <Icon icon="chevron-up" size={16} />
        </button>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}
        >
          <Icon icon="chevron-down" size={16} />
        </button>
      </div>
      <div className="grid-date-picker-days">
        {weekdays.map((day, index) => (
          <span key={index} aria-hidden="true">
            {day}
          </span>
        ))}
        {Array.from({ length: slots }, (_, index) => {
          const date = new Date(year, monthIndex, index - offset + 1);
          return (
            <button
              key={index}
              type="button"
              data-date-day={index}
              data-other-month={date.getMonth() !== monthIndex || undefined}
              aria-label={fullDate.format(date)}
              aria-current={dateInput(date) === dateInput(today) ? 'date' : undefined}
              onClick={() => choose(date)}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="grid-date-picker-today"
        disabled={todayShown}
        onClick={() => setMonth(new Date(today.getFullYear(), today.getMonth(), 1))}
      >
        Go to Today
      </button>
    </div>
  );
}
