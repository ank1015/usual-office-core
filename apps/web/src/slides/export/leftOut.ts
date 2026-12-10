// The "Left out" notice of an opened PowerPoint file (SLIDES-PPTX-006): the import report's
// codes in the spec's order, with how many when more than one.
import type { Finding } from '@usual-office/core/slides';

const PHRASES: readonly (readonly [string, string])[] = [
  ['external_media', 'linked media (kept as links)'],
  ['external_link', 'linked objects (drawn from their pictures)'],
  ['macros', 'macros (kept, not run)'],
  ['font_not_read', 'embedded fonts (kept, others drawn)'],
  ['approximated', 'drawing approximated (3D, effects)'],
];

export function leftOutNote(findings: readonly Finding[]): string | undefined {
  const parts = PHRASES.flatMap(([code, phrase]) => {
    const n = findings.filter((f) => f.code === code).length;
    return n === 0 ? [] : [n > 1 ? `${phrase} (${n})` : phrase];
  });
  return parts.length ? `Left out: ${parts.join(', ')}.` : undefined;
}
