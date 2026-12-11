import type { FontProvider } from '../host.tsx';

/**
 * Google Fonts: a workbook's families that the device lacks are downloaded from Google when used
 * (and the person has not turned that off in File > Options), and kept in the browser's cache.
 * An editor offers none unless its host passes this as `services.fonts`.
 */
export function googleFonts(): FontProvider {
  return GOOGLE_FONTS;
}

const GOOGLE_FONTS: FontProvider = {
  provider: 'google-fonts',
  // The loader comes with the editors, not with the module a host starts with.
  offer(preferences) {
    let withdraw: (() => void) | undefined;
    let withdrawn = false;
    void import('./googleFonts.ts').then(({ offerGoogleFonts }) => {
      if (!withdrawn) withdraw = offerGoogleFonts(preferences);
    });
    return () => {
      withdrawn = true;
      withdraw?.();
    };
  },
};
