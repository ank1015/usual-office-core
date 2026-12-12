// The font providers the editor comes with. A host gives one as `services.fonts`; it may also
// write its own (`FontProvider`: a catalogue, and how to read a family's faces).

import type { FontCategory, FontProvider, ProvidedFace, ProvidedFont } from '../host.tsx';

/**
 * Google Fonts: a workbook's families that the device lacks are downloaded from Google when used
 * (and the person has not turned that off in File > Options), and kept in the browser's cache.
 * An editor offers none unless its host passes this as `services.fonts`.
 */
export function googleFonts(): FontProvider {
  return GOOGLE_FONTS;
}

// The loader comes with the editors, not with the module a host starts with.
const google = () => import('./google.ts');
const GOOGLE_FONTS: FontProvider = {
  name: 'Google Fonts',
  downloads: true,
  catalogue: () => google().then((g) => g.catalogue()),
  faces: (font, signal) => google().then((g) => g.faces(font, signal)),
  held: (font) => google().then((g) => g.held(font)),
};

/** A family a host serves itself, for `fontFiles`. */
export type FontFiles = {
  family: string;
  category?: FontCategory;
  /** Its files: each a URL (woff2, woff, ttf or otf) and the face it is. */
  faces: {
    url: string;
    style?: string;
    weight?: string | number;
    stretch?: string;
    unicodeRange?: string;
  }[];
};

/**
 * Fonts the host serves itself, from its own origin or wherever its policy lets the page fetch:
 * offered in the font list as `name` (default "More Fonts"), and loaded from `faces` when a
 * document uses them. Nothing else is asked for, so the person has no download to turn off.
 */
export function fontFiles(
  families: readonly FontFiles[],
  options: { name?: string } = {},
): FontProvider {
  const byFamily = new Map(families.map((f) => [f.family.trim().toLowerCase(), f]));
  return {
    name: options.name ?? 'More Fonts',
    downloads: false,
    catalogue: () =>
      Promise.resolve(
        families.map((f): ProvidedFont => ({
          family: f.family,
          category: f.category ?? 'Sans Serif',
          weights: [
            ...new Set(f.faces.map((face) => Number(face.weight ?? 400)).filter(Number.isFinite)),
          ],
          italic: f.faces.some((face) => face.style === 'italic'),
        })),
      ),
    async faces(font, signal) {
      const files = byFamily.get(font.family.trim().toLowerCase())?.faces ?? [];
      return Promise.all(
        files.map(async (face): Promise<ProvidedFace> => {
          const response = await fetch(face.url, { signal });
          if (!response.ok) throw new Error(`The font file ${face.url} is unavailable.`);
          return {
            bytes: await response.arrayBuffer(),
            descriptors: {
              style: face.style ?? 'normal',
              weight: String(face.weight ?? 'normal'),
              stretch: face.stretch ?? 'normal',
              unicodeRange: face.unicodeRange ?? 'U+0-10FFFF',
            },
          };
        }),
      );
    },
  };
}
