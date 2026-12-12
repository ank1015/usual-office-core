import type { Value } from '@usual-office/core/sheets';

export function display(value: Value): string {
  switch (value.type) {
    case 'number':
      return String(value.value);
    case 'bool':
      return value.value ? 'TRUE' : 'FALSE';
    case 'empty':
      return '';
    case 'error':
    case 'text':
      return value.value;
  }
}

/** Whether the engine reads `s` (trimmed) as a number, as `cell.rs`'s `is_decimal` does. */
function isDecimal(s: string) {
  return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s);
}

/** An input that the engine reads back as exactly this text. */
export function literal(text: string): string {
  const t = text.trim();
  const other =
    text.startsWith("'") ||
    text.startsWith('=') ||
    t === '' ||
    /^(true|false)$/i.test(t) ||
    isDecimal(t);
  return other ? `'${text}` : text;
}

/** An input that the engine reads back as exactly this value. */
export function valueInput(value: Value): string {
  return value.type === 'text' ? literal(value.value) : display(value);
}
