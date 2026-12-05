import type { DocBlock, Workbook } from '@usual-office/core';

function paragraph(id: string, style: string, text: string): DocBlock {
  return { kind: 'paragraph', id, style, runs: [{ text }] };
}

export function meetingNotes(book: Workbook) {
  const actions = [
    ['Action', 'Owner', 'Due'],
    ['Send the revised copy deck', 'Noor Patel', 'Nov 5'],
    ['Test the mobile navigation', 'Eli Brooks', 'Nov 6'],
    ['Collect launch approvals', 'Maya Chen', 'Nov 9'],
  ];
  book.apply({
    type: 'setDoc',
    sheet: 'notes',
    blocks: [
      paragraph('title', 'Title', 'Launch review'),
      paragraph('date', 'Subtitle', 'November 3, 2026 · 10:00–10:30 AM'),
      paragraph('attendees', 'Normal', 'Attendees: Maya Chen, Eli Brooks, Noor Patel'),
      paragraph('agenda', 'Heading 2', 'Agenda'),
      paragraph(
        'agenda-items',
        'Normal',
        'Review the first site build, resolve the navigation question, and assign the remaining launch checks.',
      ),
      paragraph('notes-heading', 'Heading 2', 'Notes and decisions'),
      paragraph(
        'decision',
        'Normal',
        'Keep the three product categories in the main navigation. Move the size guide into each product page so customers can find it while choosing an item.',
      ),
      paragraph(
        'follow-up',
        'Normal',
        'The mobile menu is ready for keyboard testing. Sign-off depends on that check and the final copy review.',
      ),
      paragraph('actions', 'Heading 2', 'Action items'),
      {
        kind: 'table',
        id: 'action-list',
        columns: [230, 112, 76],
        rows: actions.map((row, r) => ({
          id: 'row-' + r,
          header: r === 0,
          cells: row.map((text, c) => ({
            id: `cell-${r}-${c}`,
            shading: r === 0 ? '#e5eee8' : '#ffffff',
            paragraphs: [
              { id: `text-${r}-${c}`, style: 'Normal', runs: [{ text, bold: r === 0 }] },
            ],
          })),
        })),
      },
    ],
  });
}

export function weeklyNotes(book: Workbook) {
  book.apply({
    type: 'setDoc',
    sheet: 'notes',
    blocks: [
      paragraph('title', 'Title', 'Weekly notes'),
      paragraph('date', 'Subtitle', 'November 2–6, 2026'),
      paragraph('priorities', 'Heading 2', 'Priorities'),
      paragraph('priority-one', 'Normal', 'Send the revised identity proposal by Friday.'),
      paragraph(
        'priority-two',
        'Normal',
        'Approve the paper stock before Thursday’s client workshop.',
      ),
      paragraph('waiting', 'Heading 2', 'Waiting on'),
      paragraph(
        'paper',
        'Normal',
        'Wednesday supplier call — confirm lead time for the recycled stock.',
      ),
      paragraph('review', 'Heading 2', 'Friday reflection'),
      paragraph(
        'prompt',
        'Normal',
        'What shipped this week? What needs a place on next week’s calendar?',
      ),
    ],
  });
}
