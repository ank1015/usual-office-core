// The Insert Icons set (SLIDES-RIBBON-003): the app's own icons, drawn for it and licensed as
// the app is (AGPL-3.0-only). Each is outlines on a 24 × 24 grid, drawn with round 1.75 px
// strokes; an inserted icon is an SVG picture in the theme's text colour.

export type IconDef = { name: string; category: string; d: string; keywords?: string[] };

export const ICON_CATEGORIES = [
  'Arrows',
  'Business',
  'Communication',
  'Education',
  'Interface',
  'Nature',
  'People',
  'Technology',
  'Weather',
] as const;

export const ICONS: readonly IconDef[] = [
  // Arrows
  { name: 'Arrow right', category: 'Arrows', d: 'M4 12h15M13 6l6 6-6 6' },
  { name: 'Arrow left', category: 'Arrows', d: 'M20 12H5M11 6l-6 6 6 6' },
  { name: 'Arrow up', category: 'Arrows', d: 'M12 20V5M6 11l6-6 6 6' },
  { name: 'Arrow down', category: 'Arrows', d: 'M12 4v15M6 13l6 6 6-6' },
  { name: 'Refresh', category: 'Arrows', d: 'M19 12a7 7 0 1 1-2.05-4.95M19 4v4h-4' },
  { name: 'Swap', category: 'Arrows', d: 'M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4' },
  { name: 'Expand', category: 'Arrows', d: 'M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7' },
  { name: 'Trend up', category: 'Arrows', d: 'M3 17l6-6 4 4 8-8M15 7h6v6', keywords: ['growth'] },
  // Business
  {
    name: 'Briefcase',
    category: 'Business',
    d: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
    keywords: ['work', 'job'],
  },
  {
    name: 'Bar chart',
    category: 'Business',
    d: 'M4 20h16M7 20v-6M12 20V8M17 20v-9',
    keywords: ['graph', 'statistics'],
  },
  {
    name: 'Pie chart',
    category: 'Business',
    d: 'M12 3v9h9a9 9 0 1 1-9-9zM15 3.5A9 9 0 0 1 20.5 9H15z',
  },
  {
    name: 'Target',
    category: 'Business',
    d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
    keywords: ['goal', 'aim'],
  },
  {
    name: 'Handshake',
    category: 'Business',
    d: 'M3 12l4-4 4 2 3-2 4 1 3 3M7 16l3 3 2-2 2 2 2-2 2 1 2-4M10 10l-3 4',
    keywords: ['deal', 'agreement'],
  },
  { name: 'Calendar', category: 'Business', d: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5' },
  {
    name: 'Money',
    category: 'Business',
    d: 'M3 7h18v10H3zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6 10v4M18 10v4',
    keywords: ['cash', 'finance'],
  },
  { name: 'Clipboard', category: 'Business', d: 'M6 5h12v16H6zM9 3h6v4H9zM9 11h6M9 15h4' },
  // Communication
  { name: 'Mail', category: 'Communication', d: 'M3 6h18v12H3zM3 6l9 7 9-7', keywords: ['email'] },
  { name: 'Phone', category: 'Communication', d: 'M8 3h8v18H8zM11 18h2' },
  {
    name: 'Speech bubble',
    category: 'Communication',
    d: 'M4 5h16v11H10l-5 4v-4H4z',
    keywords: ['chat', 'comment'],
  },
  {
    name: 'Megaphone',
    category: 'Communication',
    d: 'M4 10v4h3l8 4V6l-8 4zM7 14l1 5h2l-1-4M18 9a4 4 0 0 1 0 6',
    keywords: ['announce'],
  },
  {
    name: 'Share',
    category: 'Communication',
    d: 'M18 4a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 15a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6',
  },
  { name: 'Send', category: 'Communication', d: 'M21 3L3 10l7 3 3 7zM10 13l11-10' },
  // Education
  {
    name: 'Book',
    category: 'Education',
    d: 'M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v14',
    keywords: ['read'],
  },
  {
    name: 'Graduation cap',
    category: 'Education',
    d: 'M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5M22 9v6',
    keywords: ['school'],
  },
  {
    name: 'Pencil',
    category: 'Education',
    d: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4',
    keywords: ['edit', 'write'],
  },
  {
    name: 'Light bulb',
    category: 'Education',
    d: 'M9 18h6M10 21h4M8.5 15a6 6 0 1 1 7 0c-.8.6-1 1.5-1 3h-5c0-1.5-.2-2.4-1-3z',
    keywords: ['idea'],
  },
  {
    name: 'Puzzle',
    category: 'Education',
    d: 'M4 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4H4v-4a2 2 0 1 0 0-4z',
  },
  {
    name: 'Flask',
    category: 'Education',
    d: 'M9 3h6M10 3v6l-5 10h14L14 9V3M7.5 14h9',
    keywords: ['science'],
  },
  // Interface
  { name: 'Check', category: 'Interface', d: 'M4 12l5 5L20 6', keywords: ['tick', 'done'] },
  { name: 'Close', category: 'Interface', d: 'M6 6l12 12M18 6L6 18' },
  { name: 'Plus', category: 'Interface', d: 'M12 5v14M5 12h14', keywords: ['add'] },
  {
    name: 'Search',
    category: 'Interface',
    d: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21',
    keywords: ['find'],
  },
  {
    name: 'Settings',
    category: 'Interface',
    d: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
    keywords: ['gear'],
  },
  {
    name: 'Home',
    category: 'Interface',
    d: 'M3 11l9-7 9 7M5 9.5V20h5v-6h4v6h5V9.5',
    keywords: ['house'],
  },
  {
    name: 'Star',
    category: 'Interface',
    d: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z',
    keywords: ['favourite'],
  },
  {
    name: 'Heart',
    category: 'Interface',
    d: 'M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z',
    keywords: ['love'],
  },
  {
    name: 'Lock',
    category: 'Interface',
    d: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4M12 15v2',
    keywords: ['security'],
  },
  {
    name: 'Bell',
    category: 'Interface',
    d: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
    keywords: ['notification'],
  },
  {
    name: 'Location',
    category: 'Interface',
    d: 'M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12zM12 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
    keywords: ['map', 'pin'],
  },
  // Nature
  { name: 'Leaf', category: 'Nature', d: 'M5 19C5 10 10 5 20 4c0 10-5 15-14 15zM5 19l8-8' },
  { name: 'Tree', category: 'Nature', d: 'M12 3l6 8h-3l4 6H5l4-6H6zM12 17v4' },
  {
    name: 'Flower',
    category: 'Nature',
    d: 'M12 13c-4 0-6-3-6-8 2 0 4 1 6 3 2-2 4-3 6-3 0 5-2 8-6 8zM12 13v8M12 18c-2-2-4-2-5-1M12 18c2-2 4-2 5-1',
  },
  { name: 'Mountain', category: 'Nature', d: 'M2 20l7-12 4 6 3-4 6 10z' },
  { name: 'Water drop', category: 'Nature', d: 'M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z' },
  {
    name: 'Globe',
    category: 'Nature',
    d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
    keywords: ['world', 'earth'],
  },
  // People
  {
    name: 'Person',
    category: 'People',
    d: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 3.6-7 8-7s8 3 8 7',
    keywords: ['user'],
  },
  {
    name: 'Group',
    category: 'People',
    d: 'M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2 20c0-3.5 3-6 7-6s7 2.5 7 6M16 5.5a3 3 0 0 1 0 6M18 14c2.4.6 4 2.6 4 5',
    keywords: ['team', 'users'],
  },
  {
    name: 'Presenter',
    category: 'People',
    d: 'M7 4a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM3 21v-6a4 4 0 0 1 8 0v6M12 5h9v9h-9M14 11l3-3 2 2',
  },
  {
    name: 'Smile',
    category: 'People',
    d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 14c2 3 6 3 8 0M9 9.5h.01M15 9.5h.01',
  },
  {
    name: 'Hand raised',
    category: 'People',
    d: 'M8 13V5a1.5 1.5 0 0 1 3 0v6M11 4a1.5 1.5 0 0 1 3 0v7M14 5a1.5 1.5 0 0 1 3 0v6M17 8a1.5 1.5 0 0 1 3 0v6c0 4-3 7-7 7-3 0-5-2-7-5l-2-3a1.5 1.5 0 0 1 2.5-1.5L8 13',
  },
  // Technology
  {
    name: 'Laptop',
    category: 'Technology',
    d: 'M5 5h14v10H5zM2 19h20l-2-4H4z',
    keywords: ['computer'],
  },
  {
    name: 'Cloud',
    category: 'Technology',
    d: 'M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z',
  },
  {
    name: 'Wifi',
    category: 'Technology',
    d: 'M3 9a13 13 0 0 1 18 0M6 12.5a8.5 8.5 0 0 1 12 0M9 16a4 4 0 0 1 6 0M12 19.5h.01',
  },
  {
    name: 'Database',
    category: 'Technology',
    d: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  },
  { name: 'Code', category: 'Technology', d: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16' },
  {
    name: 'Rocket',
    category: 'Technology',
    d: 'M12 3c4 2 6 6 5 11l-2 3H9l-2-3C6 9 8 5 12 3zM12 9a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM9 17l-3 4M15 17l3 4',
    keywords: ['launch'],
  },
  // Weather
  {
    name: 'Sun',
    category: 'Weather',
    d: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 1v3M12 20v3M1 12h3M20 12h3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
  },
  { name: 'Moon', category: 'Weather', d: 'M20 14A8 8 0 1 1 10 4a6.5 6.5 0 0 0 10 10z' },
  {
    name: 'Rain',
    category: 'Weather',
    d: 'M7 14a4 4 0 0 1-.5-8A6 6 0 0 1 18 5a4.5 4.5 0 0 1-.5 9zM8 17l-1 3M12 17l-1 3M16 17l-1 3',
  },
  {
    name: 'Snowflake',
    category: 'Weather',
    d: 'M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 2 3-2M9 20l3-2 3 2',
  },
  {
    name: 'Lightning',
    category: 'Weather',
    d: 'M13 2L5 14h6l-1 8 8-12h-6z',
    keywords: ['storm', 'energy'],
  },
  { name: 'Umbrella', category: 'Weather', d: 'M3 12a9 9 0 0 1 18 0zM12 12v7a2 2 0 0 1-4 0' },
];

/** An icon as an SVG file in a colour, its own size 96 × 96 px. */
export function iconSvg(icon: IconDef, color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${icon.d}"/></svg>`;
}

export function matches(icon: IconDef, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [icon.name, icon.category, ...(icon.keywords ?? [])].some((w) =>
    w.toLowerCase().includes(q),
  );
}
