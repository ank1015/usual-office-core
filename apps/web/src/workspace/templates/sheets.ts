import type { Workbook } from '@usual-office/core';
import { area, date, header, sheetLayout } from './sheet.ts';

export function budget(book: Workbook) {
  const grid = sheetLayout(book, 'budget', [242, 150, 150, 166]);
  grid.title('D', 'Monthly studio budget', 'A positive difference is money left in the plan.');
  grid.write('A4', [
    ['Category', 'Planned', 'Actual', 'Difference'],
    ['Studio rent', 1800, 1800],
    ['Contract work', 2200, 1960],
    ['Materials', 650, 712.5],
    ['Software', 240, 218],
    ['Travel', 380, 295],
    ['Marketing', 450, 390],
  ]);
  grid.table('Spending', 'A4', 'D10', 'D4');
  for (let row = 5; row <= 10; row++) grid.write('D' + row, [[`=B${row}-C${row}`]]);
  grid.write('A12', [
    ['Monthly total', '=SUM(Spending[Planned])', '=SUM(Spending[Actual])', '=B12-C12'],
  ]);
  grid.format('A12', 'D12', header);
  grid.height(12, 12, 32);
  grid.number('B5', 'D12', 'currency');
}

export function invoice(book: Workbook) {
  const grid = sheetLayout(book, 'invoice', [284, 120, 150, 157]);
  grid.title('D', 'Invoice', 'Northline Studio  /  Design services');
  grid.write('A4', [
    ['From', null, 'Bill to'],
    ['Northline Studio', null, 'Cedar House Press'],
    ['18 Market Street', null, '42 Grove Road'],
    ['Portland, OR 97205', null, 'Portland, OR 97214'],
    [],
    ['Invoice number', 'NS-1042', 'Issued', date(2026, 11, 2)],
    ['Payment terms (days)', 30, 'Due date', '=D9+B10'],
    [],
    ['Description', 'Quantity', 'Unit price', 'Amount'],
    ['Editorial layout · hours', 12, 85],
    ['Cover concept development', 2, 240],
    ['Print proof · set', 1, 65],
    [],
    [],
    [null, null, 'Subtotal', '=SUM(D13:D16)'],
    ['Tax rate', 0.05, 'Tax', '=ROUND(D18*B19,2)'],
    [null, null, 'Total due', '=SUM(D18:D19)'],
  ]);
  for (let row = 13; row <= 16; row++) {
    grid.write('D' + row, [[`=IF(COUNT(B${row}:C${row})=2,ROUND(B${row}*C${row},2),"")`]]);
  }
  grid.format('A4', 'D4', header);
  grid.format('A12', 'D12', header);
  grid.format('C20', 'D20', { ...header, fontSize: 14 });
  grid.height(12, 16, 28);
  grid.height(20, 20, 34);
  grid.number('D9', 'D10', 'custom', 'mmm d, yyyy');
  grid.number('B19', 'B19', 'percent');
  grid.number('C13', 'D16', 'currency');
  grid.number('D18', 'D20', 'currency');
}

export function tasks(book: Workbook) {
  const grid = sheetLayout(book, 'tasks', [270, 150, 148, 145, 122]);
  grid.title('E', 'Website launch', 'Delivery schedule and handoffs');
  grid.write('A4', [
    ['Task', 'Owner', 'Status', 'Due', 'Progress'],
    ['Confirm launch scope', 'Maya Chen', 'Done', date(2026, 11, 2), 1],
    ['Approve site map', 'Eli Brooks', 'Done', date(2026, 11, 4), 1],
    ['Write product copy', 'Noor Patel', 'In progress', date(2026, 11, 10), 0.75],
    ['Build landing page', 'Eli Brooks', 'In progress', date(2026, 11, 13), 0.5],
    ['Review accessibility', 'Maya Chen', 'In progress', date(2026, 11, 17), 0.25],
    ['Run launch rehearsal', 'Noor Patel', 'Planned', date(2026, 11, 20), 0],
  ]);
  grid.table('LaunchTasks', 'A4', 'E10', 'E4');
  grid.number('D5', 'D10', 'custom', 'mmm d, yyyy');
  grid.number('E5', 'E10', 'percent');
}

export function sales(book: Workbook) {
  const grid = sheetLayout(book, 'sales', [160, 165, 160, 126]);
  grid.title('D', 'Regional sales', 'Monthly net revenue and units shipped');
  grid.write('A4', [
    ['Month', 'Region', 'Revenue', 'Units'],
    [date(2026, 7, 1), 'West', 15480, 215],
    [date(2026, 7, 1), 'East', 12600, 180],
    [date(2026, 8, 1), 'West', 17020, 230],
    [date(2026, 8, 1), 'East', 13965, 195],
    [date(2026, 9, 1), 'West', 18480, 252],
    [date(2026, 9, 1), 'East', 15230, 214],
    [date(2026, 10, 1), 'West', 20160, 280],
    [date(2026, 10, 1), 'East', 17640, 245],
  ]);
  grid.table('RegionalSales', 'A4', 'D12', 'D4');
  grid.write('A14', [
    ['Total', null, '=SUM(RegionalSales[Revenue])', '=SUM(RegionalSales[Units])'],
  ]);
  grid.format('A14', 'D14', header);
  grid.number('A5', 'A12', 'custom', 'mmm yyyy');
  grid.number('C5', 'C14', 'currency');
}

export function okrs(book: Workbook) {
  const grid = sheetLayout(book, 'okrs', [213, 254, 151, 94, 94, 110]);
  grid.title('F', 'Quarterly team OKRs', 'Update current results at each weekly check-in.');
  grid.write('A4', [
    ['Objective', 'Key result', 'Owner', 'Target', 'Current', 'Progress'],
    ['Improve onboarding', 'Publish setup guides', 'Noor Patel', 8, 6],
    ['Improve onboarding', 'Complete customer walkthroughs', 'Maya Chen', 20, 12],
    ['Grow partnerships', 'Launch partner pilots', 'Eli Brooks', 4, 3],
    ['Grow partnerships', 'Train partner teams', 'Rae Kim', 10, 4],
    ['Strengthen support', 'Document common fixes', 'Rae Kim', 30, 18],
    ['Strengthen support', 'Hold office hours', 'Maya Chen', 6, 6],
  ]);
  grid.table('KeyResults', 'A4', 'F10', 'F4');
  for (let row = 5; row <= 10; row++) grid.write('F' + row, [[`=IF(D${row}>0,E${row}/D${row},0)`]]);
  grid.number('F5', 'F10', 'percent');
}

export function week(book: Workbook) {
  const grid = sheetLayout(book, 'week', [118, 165, 165, 165, 165, 165]);
  grid.title('F', 'Weekly planner', 'Week of November 2, 2026');
  grid.write('A4', [
    ['Time', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    [
      '9:00 AM',
      'Plan the week',
      'Review orders',
      'Team stand-up',
      'Review proofs',
      'Weekly check-in',
    ],
    [
      '10:00 AM',
      'Design sprint',
      'Write proposal',
      'Design sprint',
      'Client workshop',
      'Finish proposals',
    ],
    ['12:00 PM', 'Lunch', 'Lunch', 'Lunch', 'Lunch', 'Lunch'],
    [
      '1:00 PM',
      'Client briefing',
      'Draft layouts',
      'Supplier call',
      'Revise layouts',
      'Send proofs',
    ],
    ['3:00 PM', 'Sketch concepts', null, 'Review budget', null, 'Plan next week'],
  ]);
  grid.format('A4', 'F4', header);
  grid.format('A5', 'A9', { bold: true, fillColor: '#eff3f0' });
  grid.format('B7', 'F7', { fillColor: '#f5f6f4', textColor: '#5a625d' });
  grid.format('A5', 'F9', { verticalAlign: 'middle' });
  grid.height(4, 4, 32);
  grid.height(5, 9, 46);
}

export function habits(book: Workbook) {
  const grid = sheetLayout(book, 'habits', [195, 63, 63, 63, 63, 63, 63, 63, 120]);
  grid.title(
    'I',
    'Weekly habit tracker',
    'Check each completed day. The weekly rate counts all seven days.',
  );
  grid.write('A4', [['Habit', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Weekly rate']]);
  const samples = [
    ['Walk for 20 minutes', [true, true, false, true, true, false, true]],
    ['Read before bed', [true, true, true, false, true, false, true]],
    ['Stretch after lunch', [true, false, true, true, false, false, false]],
    ['Practice guitar', [false, true, false, true, false, true, false]],
  ] as const;
  book.apply({ type: 'setCheckboxes', sheet: 'habits', ranges: [area('B5', 'H8')], enabled: true });
  samples.forEach(([name, days], index) => {
    const row = index + 5;
    grid.write('A' + row, [
      [name, ...days.map((day) => (day ? 'TRUE' : 'FALSE')), `=COUNTIF(B${row}:H${row},TRUE)/7`],
    ]);
  });
  grid.format('A4', 'I4', header);
  grid.format('B5', 'H8', { horizontalAlign: 'center' });
  grid.number('I5', 'I8', 'percent');
  grid.height(4, 8, 32);
}
