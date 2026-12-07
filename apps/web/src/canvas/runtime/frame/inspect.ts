// An element read from the live layout for the design panel (CANVAS-EDIT-005).

import type { ElementInfo, Located, ParentInfo, TextField } from '../protocol.ts';
import { flexAlignment, px, round2, scaleValues } from './css.ts';
import { byId, idOf } from './dom.ts';
import {
  canAlign,
  designRect,
  geometryEnabled,
  ownRotation,
  renderedBox,
  sizable,
} from './geometry.ts';
import { imageFill } from './images.ts';
import { hasOwnText, runDecoration, runElements } from './runs.ts';
import { isVector, vectorShapes } from './vector.ts';

const SHORTHANDS = ['border-radius', 'border-color', 'border-width', 'padding', 'margin', 'gap'];

function parentInfo(element: Element | null): ParentInfo | null {
  if (!element) return null;
  const cs = getComputedStyle(element);
  const id = idOf(element);
  const tag = element.localName;
  return {
    id,
    tag,
    display: cs.display,
    flexDirection: cs.flexDirection,
    writingMode: cs.writingMode,
    ...(id !== null && tag !== 'body' && tag !== 'html' ? { rect: designRect(element) } : {}),
  };
}

function inlineStyles(element: Element): ElementInfo['inline'] {
  const inline: ElementInfo['inline'] = {};
  const style = (element as HTMLElement).style as CSSStyleDeclaration | undefined;
  if (!style) return inline;
  for (let i = 0; i < style.length; i++) {
    const name = style.item(i);
    inline[name] = {
      value: style.getPropertyValue(name),
      important: style.getPropertyPriority(name) === 'important',
    };
  }
  for (const name of SHORTHANDS) {
    const value = style.getPropertyValue(name);
    if (value) inline[name] = { value, important: style.getPropertyPriority(name) === 'important' };
  }
  return inline;
}

/** `width` and `height` as written: Typed OM keeps `%`, `auto` and the `*-content` keywords. */
function dimensionValue(
  element: Element,
  axis: 'width' | 'height',
  cs: CSSStyleDeclaration,
): string {
  try {
    const value = element.computedStyleMap().get(axis);
    if (value !== undefined) return String(value);
  } catch {
    // An engine without Typed OM for this property.
  }
  return cs[axis];
}

/** The text fields of a computed style, the decoration as drawn across the runs' ancestors. */
function textValues(run: Element, layer: Element): Record<TextField, string> {
  const cs = getComputedStyle(run);
  return {
    color: cs.color,
    fontFamily: cs.fontFamily,
    fontSize: cs.fontSize,
    fontWeight: cs.fontWeight,
    lineHeight: cs.lineHeight,
    letterSpacing: cs.letterSpacing,
    textAlign: cs.textAlign,
    textDecorationLine: run === layer ? cs.textDecorationLine : runDecoration(run, layer),
    textTransform: cs.textTransform,
  };
}

/** Whether a box holds only inline content, `br`, or `li` in a list: a text block. */
/** A corner radius's unit: `%` when written as a percentage. */
function radiusUnit(value: string): 'px' | '%' {
  return value.trim().split(/\s+/)[0]?.endsWith('%') ? '%' : 'px';
}

export function isTextBlock(element: Element): boolean {
  if (hasOwnText(element) || element.hasAttribute('data-uo-text')) return true;
  if (element.getAttribute('data-uo-drawing') === 'text') return true;
  const children = element.querySelectorAll('*');
  if (children.length === 0 || !/\S/.test(element.textContent ?? '')) return false;
  const list = element.localName === 'ul' || element.localName === 'ol';
  for (const child of children) {
    if (child.localName === 'br' || (list && child.localName === 'li')) continue;
    if (getComputedStyle(child).display !== 'inline') return false;
  }
  return true;
}

function fontFamilies(): string[] {
  const out: string[] = [];
  document.fonts.forEach((font) => {
    const family = font.family.replace(/^["']|["']$/g, '');
    if (!out.includes(family)) out.push(family);
  });
  return out;
}

const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;

/** A shape's paint as drawn: `currentColor` is the shape's computed `color` (CANVAS-EDIT-017). */
function drawnPaint(style: CSSStyleDeclaration, paint: string): string {
  return /currentcolor/i.test(paint) ? paint.replace(/currentcolor/gi, style.color) : paint;
}

export function inspect(element: Element): ElementInfo | null {
  const id = idOf(element);
  if (id === null || element === document.documentElement) return null;
  const cs = getComputedStyle(element);
  const parent = element.parentElement;
  let layoutParent = parent;
  while (layoutParent && getComputedStyle(layoutParent).display === 'contents') {
    layoutParent = layoutParent.parentElement;
  }
  const siblings = parent ? [...parent.children] : [element];
  const runs = runElements(element);
  const first = runs[0] ?? element;
  const text = textValues(first, element);
  const mixed: TextField[] = [];
  for (const run of runs.slice(1)) {
    const other = textValues(run, element);
    for (const key of Object.keys(text) as TextField[]) {
      if (other[key] !== text[key] && !mixed.includes(key)) mixed.push(key);
    }
  }
  const drawn =
    SIDES.find((side) => px(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== 'none') ??
    'Top';
  const rect = designRect(element);
  const enabled = geometryEnabled(element);
  const scale = scaleValues(cs.scale);
  const media = element as Partial<HTMLImageElement> & Partial<HTMLVideoElement>;
  const natural =
    media.naturalWidth && media.naturalHeight
      ? media.naturalWidth / media.naturalHeight
      : media.videoWidth && media.videoHeight
        ? media.videoWidth / media.videoHeight
        : null;
  const shapes = vectorShapes(element);
  const shape = shapes[0];
  const shapeStyle = shape ? getComputedStyle(shape) : null;
  // A paint the shapes do not share reads `mixed`.
  const across = (read: (style: CSSStyleDeclaration) => string, held: string): string =>
    shapes.some((s) => read(getComputedStyle(s)) !== held) ? 'mixed' : held;
  return {
    id,
    tag: element.localName,
    classes: (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean),
    htmlId: element.getAttribute('id') ?? '',
    parent: parentInfo(parent),
    layoutParent: parentInfo(layoutParent),
    index: siblings.indexOf(element) + 1,
    count: siblings.length,
    inline: inlineStyles(element),
    hasText: hasOwnText(element) || isTextBlock(element),
    rect,
    box: renderedBox(element, rect),
    rotation: ownRotation(element),
    scaleX: round2(scale[0] ?? 1),
    scaleY: round2(scale[1] ?? scale[0] ?? 1),
    geometry: { enabled, canAlign: canAlign(element, enabled), sizable: sizable(element) },
    position: cs.position,
    display: cs.display,
    flexDirection: cs.flexDirection,
    flexWrap: cs.flexWrap,
    justifyContent: flexAlignment(cs.justifyContent),
    alignItems: flexAlignment(cs.alignItems),
    writingMode: cs.writingMode,
    direction: cs.direction,
    width: px(cs.width),
    height: px(cs.height),
    widthValue: dimensionValue(element, 'width', cs),
    heightValue: dimensionValue(element, 'height', cs),
    flexGrow: px(cs.flexGrow),
    boxSizing: cs.boxSizing,
    boxExtras: {
      width: round2(
        px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth),
      ),
      height: round2(
        px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth),
      ),
    },
    aspectRatio: cs.aspectRatio,
    naturalAspectRatio: natural,
    objectFit: cs.objectFit,
    minWidth: cs.minWidth,
    maxWidth: cs.maxWidth,
    minHeight: cs.minHeight,
    maxHeight: cs.maxHeight,
    rowGap: px(cs.rowGap),
    columnGap: px(cs.columnGap),
    padding: [px(cs.paddingTop), px(cs.paddingRight), px(cs.paddingBottom), px(cs.paddingLeft)],
    margin: [px(cs.marginTop), px(cs.marginRight), px(cs.marginBottom), px(cs.marginLeft)],
    opacity: px(cs.opacity),
    visibility: cs.visibility,
    clipsContent: /^(hidden|clip)$/.test(cs.overflowX) && /^(hidden|clip)$/.test(cs.overflowY),
    backgroundColor: cs.backgroundColor,
    image: imageFill(element, cs),
    borderWidths: [
      px(cs.borderTopWidth),
      px(cs.borderRightWidth),
      px(cs.borderBottomWidth),
      px(cs.borderLeftWidth),
    ],
    borderStyle: cs[`border${drawn}Style`],
    borderColor: cs[`border${drawn}Color`],
    radii: [
      px(cs.borderTopLeftRadius),
      px(cs.borderTopRightRadius),
      px(cs.borderBottomRightRadius),
      px(cs.borderBottomLeftRadius),
    ],
    radiusUnits: [
      radiusUnit(cs.borderTopLeftRadius),
      radiusUnit(cs.borderTopRightRadius),
      radiusUnit(cs.borderBottomRightRadius),
      radiusUnit(cs.borderBottomLeftRadius),
    ],
    boxShadow: cs.boxShadow,
    filter: cs.filter,
    backdropFilter: cs.backdropFilter,
    mixBlendMode: cs.mixBlendMode,
    vector: isVector(element),
    vectorPaint: shapeStyle
      ? {
          fill: across(
            (style) => drawnPaint(style, style.fill),
            drawnPaint(shapeStyle, shapeStyle.fill),
          ),
          fillOpacity: px(shapeStyle.fillOpacity),
          stroke: across(
            (style) => drawnPaint(style, style.stroke),
            drawnPaint(shapeStyle, shapeStyle.stroke),
          ),
          strokeWidth: px(shapeStyle.strokeWidth),
          inlineFill: shape?.style.getPropertyValue('fill') ?? '',
          inlineStroke: shape?.style.getPropertyValue('stroke') ?? '',
        }
      : null,
    color: text.color,
    fontFamily: text.fontFamily,
    fontSize: px(text.fontSize),
    fontWeight: text.fontWeight,
    lineHeight: text.lineHeight,
    letterSpacing: text.letterSpacing,
    textAlign: text.textAlign,
    textDecorationLine: text.textDecorationLine,
    textTransform: text.textTransform,
    textMixed: mixed,
    fontFamilies: fontFamilies(),
  };
}

export function inspectIds(ids: readonly string[]): ElementInfo[] {
  const out: ElementInfo[] = [];
  for (const id of ids) {
    const element = byId(id);
    const info = element && inspect(element);
    if (info) out.push(info);
  }
  return out;
}

export function locate(ids: readonly string[]): Located[] {
  return ids.map((id) => {
    const element = byId(id);
    if (!element) return { id, rect: null, box: null, rotation: null, sizable: false };
    const rect = designRect(element);
    return {
      id,
      rect,
      box: renderedBox(element, rect),
      rotation: ownRotation(element),
      sizable: sizable(element),
    };
  });
}

/** Computed values per property, of the first text run where asked (Copy properties). */
export function computed(
  ids: readonly string[],
  properties: readonly string[],
  fromTextRun: boolean,
) {
  const out: { id: string; values: Record<string, string> }[] = [];
  for (const id of ids) {
    const element = byId(id);
    if (!element) continue;
    const run = fromTextRun ? (runElements(element)[0] ?? element) : element;
    const cs = getComputedStyle(run);
    const values: Record<string, string> = {};
    for (const name of properties) {
      values[name] =
        name === 'text-decoration-line' && run !== element
          ? runDecoration(run, element)
          : cs.getPropertyValue(name);
    }
    out.push({ id, values });
  }
  return out;
}
