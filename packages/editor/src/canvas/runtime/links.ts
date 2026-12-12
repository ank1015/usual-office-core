// Where a followed link goes (CANVAS-EDIT-006): Cmd+click on a link in a frame.

export type Follow =
  | { kind: 'anchor'; anchor: string }
  | { kind: 'canvas'; href: string }
  | { kind: 'external'; url: string };

/**
 * A link to an address of this canvas (`isCanvasAddress`, CANVAS-IO-002) shows that page or frame,
 * `#anchor` scrolls the frame, and `http:`, `https:` and `mailto:` open outside the app. Any other
 * scheme is never followed: null.
 */
export function followTarget(
  href: string,
  isCanvasAddress: (href: string) => boolean = () => false,
): Follow | null {
  const value = href.trim();
  if (isCanvasAddress(value)) return { kind: 'canvas', href: value };
  if (value.startsWith('#')) return { kind: 'anchor', anchor: value };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:'
    ? { kind: 'external', url: url.href }
    : null;
}
