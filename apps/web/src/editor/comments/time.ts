// When a comment was written, as Sheets shows it: the time today, "Yesterday", the day this
// year, the date before. In the browser's language and time zone, unless told otherwise.

type Options = { now?: number; locale?: string; timeZone?: string };

/** The day a time falls on, in the zone, as a number that goes up by one a day. */
function dayNumber(at: number, locale: string | undefined, timeZone: string | undefined) {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000;
}

export function commentTime(at: number, options: Options = {}): string {
  const { now = Date.now(), locale, timeZone } = options;
  const days = dayNumber(now, locale, timeZone) - dayNumber(at, locale, timeZone);
  const time = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
  if (days === 0 || days === 1) {
    const word = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
      days === 0 ? 0 : -1,
      'day',
    );
    return word.charAt(0).toLocaleUpperCase(locale) + word.slice(1) + ' ' + time;
  }
  const year = (t: number) =>
    new Intl.DateTimeFormat(locale, { timeZone, year: 'numeric' }).format(t);
  return (
    new Intl.DateTimeFormat(locale, {
      timeZone,
      month: 'short',
      day: 'numeric',
      ...(year(at) === year(now) ? {} : { year: 'numeric' }),
    }).format(at) +
    ' ' +
    time
  );
}
