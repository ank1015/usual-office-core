/** Ribbon access keys are independent of the command's ordinary keyboard shortcut. */
export const commandLetters: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  Home: {
    Undo: 'Z',
    'Undo options': 'Y',
    Paste: 'V',
    Cut: 'X',
    Copy: 'C',
    'Format Painter': 'FP',
    Font: 'FF',
    'Font Size': 'FS',
    Bold: '1',
    Borders: 'B',
    'Fill Color': 'H',
    'Font Color': 'FC',
    'More Font Options': 'FO',
    Alignment: 'A',
    'Wrap Text': 'W',
    'Merge & Center': 'M',
    'Number Format': 'N',
    'Accounting Number Format': 'AN',
    'Decrease Decimal': '9',
    'Increase Decimal': 'K',
    'Conditional Formatting': 'L',
    'Format As Table': 'T',
    'Cell Styles': 'J',
    Insert: 'I',
    Delete: 'D',
    Format: 'O',
    Clear: 'E',
    Fill: 'FI',
    AutoSum: 'U',
    'Sort & Filter': 'S',
    'Find & Select': 'FD',
  },
  Insert: {
    PivotTable: 'V',
    Table: 'T',
    Pictures: 'P',
    Shapes: 'SH',
    Checkbox: 'C',
    Slicer: 'SF',
    Link: 'I',
    'New Comment': 'NC',
    'Text Box': 'X',
  },
  'Page Layout': {
    'Page Setup': 'SP',
    'Print Area': 'R',
    Breaks: 'B',
  },
  Formulas: {
    'Insert Function': 'F',
    AutoSum: 'U',
    'Name Manager': 'N',
    'Show Formulas': 'H',
    'Calculation Options': 'X',
    'Calculate Workbook': 'B',
    'Calculate Sheet': 'J',
  },
  Data: {
    'Sort Ascending': 'SA',
    'Sort Descending': 'SD',
    'Custom Sort': 'SS',
    Filter: 'T',
    'Create Filter': 'T',
    Clear: 'C',
    Reapply: 'Y',
    'Split Text to Columns': 'E',
    'Flash Fill': 'F',
    'Remove Duplicates': 'M',
    'Data Validation': 'V',
    Group: 'G',
    Ungroup: 'U',
  },
  Review: {
    'New Comment': 'C',
    'Show Comments': 'O',
    'Previous Comment': 'V',
    'Next Comment': 'N',
    'Delete Comment': 'D',
  },
  View: {
    Zoom: 'Q',
    'Zoom to Selection': 'G',
    'Freeze Panes': 'F',
  },
  'Table Design': {
    'Table Name': 'A',
    'Resize Table': 'I',
    'Remove Duplicates': 'M',
    'Convert to Range': 'G',
    'Header Row': 'O',
    'Total Row': 'T',
    'Table Styles': 'S',
  },
};

export const menuLetters: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  Paste: {
    Paste: 'P',
    'Paste Special': 'S',
    'Values only': 'V',
    'Formulas only': 'F',
    'Formatting only': 'R',
    'Transpose Rows and Columns': 'T',
    'Link to source': 'N',
  },
  Insert: {
    'Insert Rows Above': 'R',
    'Insert Columns to the Left': 'C',
  },
  Delete: {
    'Delete Sheet Rows': 'R',
    'Delete Sheet Columns': 'C',
    'Delete Sheet': 'S',
  },
  Format: {
    'Row Height...': 'H',
    'Auto Fit Row Height': 'A',
    'Column Width...': 'W',
    'Auto Fit Column Width': 'I',
    'Hide & Unhide': 'U',
    'Format Cells...': 'E',
  },
  'Sort & Filter': {
    'Sort Ascending': 'S',
    'Sort Descending': 'O',
    'Custom Sort': 'U',
    Filter: 'F',
    'Create Filter': 'F',
  },
  'Find & Select': { Find: 'F', Replace: 'R', 'Go To': 'G', 'Go To...': 'G' },
  'Freeze Panes': { 'Freeze Panes': 'F', 'Freeze Top Row': 'R', 'Freeze First Column': 'C' },
};

export type KeyTipChoice = { label: string; preferred?: string | undefined };

const keys = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const pairs = [...keys].flatMap((first) => [...keys].map((second) => first + second));
const alphanumeric = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Assigns distinct, prefix-free tips. Reserve known codes before assigning remaining controls. */
export function allocateKeyTips(choices: readonly KeyTipChoice[]): string[] {
  const assigned = choices.map(() => '');
  const taken = new Set<string>();
  const prefixes = new Set<string>();
  const available = (tip: string) =>
    tip !== '' && !prefixes.has(tip) && ![...tip].some((_, i) => taken.has(tip.slice(0, i + 1)));
  const reserve = (tip: string, index: number) => {
    assigned[index] = tip;
    taken.add(tip);
    for (let i = 1; i <= tip.length; i++) prefixes.add(tip.slice(0, i));
  };

  choices.forEach(({ preferred }, index) => {
    if (preferred && available(preferred)) reserve(preferred, index);
  });

  const unassigned = assigned.filter((tip) => !tip).length;
  const many = [...keys].filter(available).length < unassigned;
  choices.forEach(({ label }, index) => {
    if (assigned[index]) return;
    const letters = alphanumeric(label);
    const initials = alphanumeric(label.replace(/\b(\S)\S*/g, '$1'));
    const named = [initials, ...letters, ...keys].filter((tip) => !many || tip.length > 1);
    const tip = named.find(available) ?? pairs.find(available);
    if (tip) reserve(tip, index);
  });
  return assigned;
}

export function matchKeyTip<T extends { key: string }>(targets: readonly T[], prefix: string) {
  return {
    match: targets.find((target) => target.key === prefix),
    pending: targets.some((target) => target.key.startsWith(prefix) && target.key !== prefix),
  };
}
