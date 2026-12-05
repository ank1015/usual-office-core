import type { Slicer, Value } from '@usual-office/core/sheets';
import { useRef } from 'react';

type Timeline = NonNullable<Slicer['timeline']>;
type Period = Timeline['period'];
const epoch = Date.UTC(1899, 11, 30);
const dayMs = 86400000;
const periods: Period[] = ['years', 'quarters', 'months', 'days'];

export function timelinePeriods(values: Value[], period: Period) {
  const entries = new Map<number, { lo: number; hi: number; label: string }>();
  for (const value of values) {
    if (value.type !== 'number') continue;
    const day = Math.floor(value.value);
    const date = new Date(epoch + day * dayMs);
    if (!Number.isFinite(date.getTime())) continue;
    const year = date.getUTCFullYear(),
      month = date.getUTCMonth();
    const months = period === 'years' ? 12 : period === 'quarters' ? 3 : 1;
    const startMonth = Math.floor(month / months) * months;
    const lo = period === 'days' ? day : (Date.UTC(year, startMonth, 1) - epoch) / dayMs;
    if (entries.has(lo)) continue;
    const hi =
      period === 'days' ? day : (Date.UTC(year, startMonth + months, 1) - epoch) / dayMs - 1;
    const label =
      period === 'years'
        ? String(year)
        : period === 'quarters'
          ? `Q${1 + Math.floor(month / 3)} ${year}`
          : date.toLocaleDateString('en-US', {
              timeZone: 'UTC',
              year: 'numeric',
              month: 'short',
              ...(period === 'days' ? { day: 'numeric' } : {}),
            });
    entries.set(lo, { lo, hi, label });
  }
  return [...entries.values()].toSorted((a, b) => a.lo - b.lo);
}

export function TimelineItems({
  values,
  timeline,
  save,
}: {
  values: Value[];
  timeline: Timeline;
  save: (t: Timeline) => void;
}) {
  const buckets = timelinePeriods(values, timeline.period);
  const anchor = useRef<number | undefined>(undefined);
  const start = useRef<number | undefined>(undefined);
  const choose = (i: number, extend: boolean) => {
    const first = buckets[extend ? (anchor.current ?? i) : i],
      last = buckets[i];
    if (!first || !last) return;
    if (!extend) anchor.current = i;
    save({ ...timeline, days: [Math.min(first.lo, last.lo), Math.max(first.hi, last.hi)] });
  };
  return (
    <div className="pivot-timeline">
      <label>
        Time level
        <select
          aria-label="Time level"
          value={timeline.period}
          onChange={(e) => {
            anchor.current = undefined;
            save({ ...timeline, period: e.target.value as Period });
          }}
        >
          {periods.map((p) => (
            <option key={p} value={p}>
              {p.toUpperCase()}
            </option>
          ))}
        </select>
      </label>
      <div className="timeline-periods" role="group" aria-label="Date range">
        {buckets.map((bucket, i) => (
          <button
            key={bucket.lo}
            type="button"
            aria-pressed={
              !!timeline.days && bucket.hi >= timeline.days[0] && bucket.lo <= timeline.days[1]
            }
            onPointerDown={(e) => {
              if (e.button === 0) {
                start.current = i;
                if (!e.shiftKey) anchor.current = i;
              }
            }}
            onPointerUp={(e) => {
              if (start.current === undefined) return;
              choose(i, e.shiftKey || start.current !== i);
              start.current = undefined;
            }}
            onClick={(e) => {
              if (e.detail === 0) choose(i, e.shiftKey);
            }}
          >
            {bucket.label}
          </button>
        ))}
      </div>
    </div>
  );
}
