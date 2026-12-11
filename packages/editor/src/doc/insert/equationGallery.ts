// What Equation Tools offers, as Word's: structures by kind, symbols by group, and common
// equations, each written in the linear format the pane's box reads (math.ts).

export type StructureKind = { name: string; icon: string; items: readonly string[] };

export const STRUCTURES: readonly StructureKind[] = [
  {
    name: 'Subscripts and Superscripts',
    icon: 'e^x',
    items: ['x^2', 'x_2', 'x_2^2', 'e^(-iωt)', 'x_n', 'a^(n+1)'],
  },
  { name: 'Fractions', icon: 'x/y', items: ['a/b', '(x+1)/(x-1)', 'dy/dx', '1/2', 'π/2'] },
  { name: 'Brackets', icon: '(x)', items: ['(x)', '(a+b)', '(x)^2', '|x|', '(a+b)^n'] },
  {
    name: 'Radicals',
    icon: '√x',
    items: ['√x', '√(a^2+b^2)', '√(x+1)', '(-b±√(b^2-4ac))/2a'],
  },
  {
    name: 'Large Operators',
    icon: '∑_(i=0)^n',
    items: ['∑_(i=0)^n i', '∑_(k=1)^n k^2', '∏_(i=1)^n x_i', '∫_0^1 f(x)dx', '∫_a^b x^2 dx'],
  },
  { name: 'Functions', icon: 'sin θ', items: ['sin θ', 'cos θ', 'tan θ', 'log_b x', 'ln x'] },
];

export const SYMBOL_GROUPS: readonly { name: string; symbols: string }[] = [
  { name: 'Basic Math', symbols: '±∞=≠~×÷!∝<≪>≫≤≥∓≅≈≡∀∂√∪∩∅%°∆∇∃∈∋←→↔∴+−¬' },
  { name: 'Greek Letters', symbols: 'αβγδεζηθικλμνξπρστυφχψωΓΔΘΛΞΠΣΥΦΨΩ' },
  { name: 'Operators', symbols: '+−±∓×÷∗∘∙⋅⊕⊗∑∏∫∮' },
  { name: 'Relations', symbols: '=≠<>≤≥≈≅≡∝≪≫∼∈∉⊂⊃⊆⊇' },
  { name: 'Arrows', symbols: '←→↑↓↔⇐⇒⇔↦' },
];

export const COMMON_EQUATIONS: readonly [string, string][] = [
  ['Quadratic formula', 'x=(-b±√(b^2-4ac))/2a'],
  ['Pythagorean theorem', 'a^2+b^2=c^2'],
  ['Area of a circle', 'A=πr^2'],
  ['Binomial square', '(a+b)^2=a^2+2ab+b^2'],
  ['Mass–energy', 'E=mc^2'],
];

const RECENT_KEY = 'usual-office:recent-equations';
const RECENT_KEPT = 8;

/** The equations last inserted on this device, newest first. */
export function recentEquations(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberEquation(linear: string) {
  const next = [linear, ...recentEquations().filter((v) => v !== linear)].slice(0, RECENT_KEPT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: Recent only stays as it was.
  }
}
