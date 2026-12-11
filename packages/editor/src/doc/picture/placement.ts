import type { DrawingAnchor, PictureWrap } from '@usual-office/core/docs';
import type { CSSProperties } from 'react';

export const wrapChoices = [
  ['In Line with Text', undefined],
  ['Square', 'square'],
  ['Tight', 'tight'],
  ['Through', 'through'],
  ['Top and Bottom', 'topAndBottom'],
  ['Behind Text', 'behindText'],
  ['In Front of Text', 'inFrontOfText'],
] as const;

export function floating(wrap: PictureWrap = 'square'): DrawingAnchor {
  return {
    wrap,
    horizontal: { relativeFrom: 'column', offset: 0 },
    vertical: { relativeFrom: 'paragraph', offset: 0 },
    layer: 1,
  };
}

/** The editor resolves these coordinates in points against the actual anchor page. */
export function drawingPlacement(anchor: DrawingAnchor | undefined): CSSProperties {
  if (!anchor) return {};
  return {
    position: 'absolute',
    lineHeight: 0,
    zIndex:
      (anchor.wrap === 'behindText' ? -2000000001 : 1) + Math.min(anchor.layer ?? 0, 2000000000),
  };
}
