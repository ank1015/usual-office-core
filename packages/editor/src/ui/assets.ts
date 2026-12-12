// The editor's own images, bundled with it: a host's bundler serves them wherever it puts
// them. Sprites are never inlined as `data:` URLs, which `<use href>` cannot reference.

import ribbonCanvas from '../../assets/ribbon-canvas.svg?no-inline';
import ribbonDesign from '../../assets/ribbon-design.svg?no-inline';
import ribbonDoc from '../../assets/ribbon-doc.svg?no-inline';
import ribbonFile from '../../assets/ribbon-file.svg?no-inline';
import ribbonInsert from '../../assets/ribbon-insert.svg?no-inline';
import ribbonLayout from '../../assets/ribbon-layout.svg?no-inline';
import ribbonPage from '../../assets/ribbon-page.svg?no-inline';
import ribbonParts from '../../assets/ribbon-parts.svg?no-inline';
import ribbonPicture from '../../assets/ribbon-picture.svg?no-inline';
import ribbonReview from '../../assets/ribbon-review.svg?no-inline';
import ribbonShow from '../../assets/ribbon-show.svg?no-inline';
import ribbonSinsert from '../../assets/ribbon-sinsert.svg?no-inline';
import ribbonSize from '../../assets/ribbon-size.svg?no-inline';
import ribbonSlides from '../../assets/ribbon-slides.svg?no-inline';
import ribbonSlideviews from '../../assets/ribbon-slideviews.svg?no-inline';
import ribbonTable from '../../assets/ribbon-table.svg?no-inline';
import ribbonTabs from '../../assets/ribbon-tabs.svg?no-inline';
import ribbonShared from '../../assets/ribbon.svg?no-inline';
import sheetRibbonData from '../../assets/sheet/ribbon-data.svg?no-inline';
import sheetRibbonFormulas from '../../assets/sheet/ribbon-formulas.svg?no-inline';
import sheetRibbonProtection from '../../assets/sheet/ribbon-protection.svg?no-inline';
import sheetSprite from '../../assets/sheet.svg?no-inline';
import appIcon from '../../assets/icon.svg?no-inline';

/** Usual Office's icon. */
export const iconUrl: string = appIcon;

/** The sheet's own symbols (`sheet/SheetIcon.tsx`). */
export const sheetSpriteUrl: string = sheetSprite;

/** The ribbon's sprites: `ribbon.svg` by `''`, `ribbon-<ns>.svg` by `<ns>`. */
const ribbon: Record<string, string> = {
  canvas: ribbonCanvas,
  design: ribbonDesign,
  doc: ribbonDoc,
  file: ribbonFile,
  insert: ribbonInsert,
  layout: ribbonLayout,
  page: ribbonPage,
  parts: ribbonParts,
  picture: ribbonPicture,
  review: ribbonReview,
  show: ribbonShow,
  sinsert: ribbonSinsert,
  size: ribbonSize,
  slides: ribbonSlides,
  slideviews: ribbonSlideviews,
  table: ribbonTable,
  tabs: ribbonTabs,
  '': ribbonShared,
};

/** The sheet tabs' own sprites, `sheet/ribbon-<ns>.svg`. */
const sheetRibbon: Record<string, string> = {
  data: sheetRibbonData,
  formulas: sheetRibbonFormulas,
  protection: sheetRibbonProtection,
};

/** The URL of a sprite's symbol: `name` of the shared sprite, or `ns:name` of a tab's. */
export function spriteHref(icon: string): string {
  const colon = icon.indexOf(':');
  if (colon === -1) return `${ribbon['']}#${icon}`;
  const ns = icon.slice(0, colon);
  const url = sheetRibbon[ns] ?? ribbon[ns];
  if (url === undefined) throw new Error(`No ribbon sprite ${ns}.`);
  return `${url}#${icon.slice(colon + 1)}`;
}
