// What Help › What's New lists (DOCS-HELP-002), newest first. Add an entry here with each change
// people will notice; the pane shows them as they are written.

export type WhatsNewEntry = { title: string; when: string; points: readonly string[] };

export const WHATS_NEW: readonly WhatsNewEntry[] = [
  {
    title: 'Help, Focus and a ribbon you can fold away',
    when: 'December 2026',
    points: [
      'A Help tab with Keyboard Shortcuts, searchable and grouped, and this What’s New.',
      'Focus, at the status bar’s right, shows the document alone; ✕ brings the rest back.',
      'The chevron beside Comments collapses the ribbon to its tabs and shows it again.',
    ],
  },
  {
    title: 'Home and Insert, as in Word',
    when: 'December 2026',
    points: [
      'Home’s Clipboard, Text Alignment, Border Options, Line Spacing and Styles work as Word’s menus do.',
      'Equation Tools opens beside the page, with recent equations, symbols and structures.',
      'Page Numbers draws each place on a page; Include Page Count adds “Page X of Y”.',
      'Shapes is a gallery, with Text Box first among Basic Shapes.',
      'Bookmarks lists New Bookmark and All Bookmarks, shown in the Navigation pane.',
      'Table of Contents is on Insert too.',
    ],
  },
  {
    title: 'Panes, comments and the File menu',
    when: 'December 2026',
    points: [
      'Navigation, Comments and Changes open as panes beside the pages.',
      'Comment cards and the ruler look and work as Word’s.',
      'The File menu has New, Open, Create a Copy, Export, Print, Rename, Info and Options.',
      'The status bar’s zoom is a menu of sizes, with Page Width.',
    ],
  },
  {
    title: 'Faster typing and opening',
    when: 'December 2026',
    points: [
      'Each keystroke makes one call into the engine and redraws only what it changed.',
      'Long documents open and scroll faster, and the engine is smaller to download.',
    ],
  },
];
