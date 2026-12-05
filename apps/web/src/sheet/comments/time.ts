type Options = { locale?: string; timeZone?: string };

/** The posted date and time, in the browser's language and time zone by default. */
export function commentTime(at: number, { locale, timeZone }: Options = {}): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(at);
}
