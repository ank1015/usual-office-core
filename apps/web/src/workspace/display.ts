export function localDay(): number {
  return new Date().setHours(0, 0, 0, 0);
}

export function subscribeToLocalDay(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  function schedule() {
    const now = new Date();
    const midnight = new Date(now).setHours(24, 0, 0, 0);
    timer = setTimeout(refresh, midnight - now.getTime());
  }
  function refresh() {
    clearTimeout(timer);
    onChange();
    schedule();
  }
  schedule();
  // A suspended tab may miss midnight, or the system timezone may change while it is away.
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('focus', refresh);
  };
}

/** Display dates follow the browser's locale and local calendar (including DST changes). */
export function openDates(now: Date, locales?: string | readonly string[]) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const time = new Intl.DateTimeFormat(locales, { hour: 'numeric', minute: '2-digit' });
  const date = new Intl.DateTimeFormat(locales, { month: 'short', day: 'numeric' });
  const full = new Intl.DateTimeFormat(locales, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return (opened: number) => {
    if (opened >= +today && opened < +nextDay) return `Today, ${time.format(opened)}`;
    return (new Date(opened).getFullYear() === now.getFullYear() ? date : full).format(opened);
  };
}
