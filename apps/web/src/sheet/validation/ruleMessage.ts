import type { ValidationCriteria, ValidationBound } from '@usual-office/core/sheets';

function boundText(bound?: ValidationBound) {
  if (!bound) return '';
  if (bound.type === 'value') return String(bound.value);
  return (
    /^=(?:DATEVALUE|TIMEVALUE)\("([^"]*)"\)$/.exec(bound.formula)?.[1] ??
    bound.formula.replace(/^=/, '')
  );
}

export function ruleMessage(criteria: ValidationCriteria) {
  switch (criteria.type) {
    case 'any':
      return 'Enter a valid value.';
    case 'list':
      return criteria.source.type === 'values'
        ? `Select a value from the list: ${criteria.source.values.join(', ')}.`
        : 'Select a value from the list for this cell.';
    case 'custom':
      return `This value must satisfy the formula ${criteria.formula}.`;
  }
  const subject = {
    wholeNumber: 'a whole number',
    decimal: 'a number',
    date: 'a date',
    time: 'a time',
    textLength: 'text with a length',
  }[criteria.type];
  const { first, second, operator } = criteria.comparison;
  const a = boundText(first),
    b = boundText(second);
  const condition = {
    between: `between ${a} and ${b}`,
    outside: `outside the range ${a} to ${b}`,
    equal: `equal to ${a}`,
    notEqual: `different from ${a}`,
    greater: `greater than ${a}`,
    less: `less than ${a}`,
    greaterOrEqual: `greater than or equal to ${a}`,
    lessOrEqual: `less than or equal to ${a}`,
  }[operator];
  return `This cell must contain ${subject} ${condition}.`;
}
