export const DEFAULT_FONT = 'Calibri';
/** The default size in points. */
export const DEFAULT_FONT_SIZE = 11;

const FALLBACK: Record<string, string> = {
  // Carlito has Calibri's metrics, where Calibri is not installed (src/fonts.css).
  Calibri: 'Calibri, Carlito, "Helvetica Neue", Arial, sans-serif',
  'Calibri Light': '"Calibri Light", Calibri, Carlito, "Helvetica Neue", Arial, sans-serif',
  Inter: 'Inter, system-ui, sans-serif',
  Georgia: 'Georgia, serif',
  'Times New Roman': '"Times New Roman", Times, serif',
  'Courier New': '"Courier New", Courier, monospace',
};

export function fontStack(family: string) {
  return FALLBACK[family] ?? `"${family}", ${FALLBACK['Calibri']}`;
}
