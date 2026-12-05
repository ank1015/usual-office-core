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

const BUNDLED_FONTS = ['Calibri', 'Carlito', 'Inter', 'Segoe UI', 'Selawik'];
const COMMON_FONTS = [
  'American Typewriter',
  'Andale Mono',
  'Aptos',
  'Aptos Display',
  'Aptos Mono',
  'Aptos Narrow',
  'Aptos Serif',
  'Arial',
  'Arial Black',
  'Arial Narrow',
  'Arial Rounded MT Bold',
  'Avenir',
  'Avenir Next',
  'Baskerville',
  'Book Antiqua',
  'Bookman Old Style',
  'Bradley Hand',
  'Calibri Light',
  'Cambria',
  'Candara',
  'Century Gothic',
  'Charter',
  'Cochin',
  'Comic Sans MS',
  'Consolas',
  'Constantia',
  'Copperplate',
  'Corbel',
  'Courier',
  'Courier New',
  'Didot',
  'Futura',
  'Garamond',
  'Geneva',
  'Georgia',
  'Gill Sans',
  'Helvetica',
  'Helvetica Neue',
  'Hoefler Text',
  'Impact',
  'Liberation Mono',
  'Liberation Sans',
  'Liberation Serif',
  'Lucida Grande',
  'Lucida Sans Unicode',
  'Menlo',
  'Monaco',
  'Montserrat',
  'Noto Sans',
  'Noto Serif',
  'Optima',
  'Palatino',
  'Palatino Linotype',
  'Papyrus',
  'Roboto',
  'Rockwell',
  'Segoe Print',
  'Tahoma',
  'Times',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
];

let available: string[] | undefined;
export function installedFonts(): string[] {
  if (available) return available;
  const canvas = document.createElement('canvas').getContext('2d');
  const sample = 'Wmwii0123569@%&';
  const widths = (family: string) => {
    if (!canvas) return 0;
    canvas.font = `48px ${family}`;
    return canvas.measureText(sample).width;
  };
  const fallbacks = ['monospace', 'serif', 'sans-serif'];
  const base = fallbacks.map(widths);
  const local = COMMON_FONTS.filter((font) => {
    const name = JSON.stringify(font);
    // check() can also be true for a missing font. Test whether it changes fallback metrics.
    return (
      document.fonts.check(`48px ${name}`, sample) &&
      fallbacks.some((fallback, i) => widths(`${name}, ${fallback}`) !== base[i])
    );
  });
  return (available = [...BUNDLED_FONTS, ...local].toSorted((a, b) => a.localeCompare(b)));
}

export function isBundledFont(family: string) {
  return family === 'calibri light' || BUNDLED_FONTS.some((name) => name.toLowerCase() === family);
}
