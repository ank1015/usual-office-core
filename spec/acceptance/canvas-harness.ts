// The frame runtime's own page (apps/web/harness/canvas-runtime.html) for the browser tests: frames
// of a real canvas session, through the real frame host.
import { type Frame, type Page } from '@playwright/test';

export type Harness = {
  add(id: string, html: string, box?: Record<string, unknown>): Promise<void>;
  request(frame: string, type: string, fields?: Record<string, unknown>): Promise<unknown>;
  send(frame: string, message: Record<string, unknown>): void;
  apply(ops: unknown[], join?: string): boolean;
  update(ops: unknown[]): boolean;
  undo(): Promise<void>;
  frameHtml(frame: string): string;
  events: { frame: string; message: { type: string; [field: string]: unknown } }[];
};
declare global {
  interface Window {
    uoHarness: Harness;
  }
}

export async function open(page: Page) {
  await page.setViewportSize({ width: 1512, height: 806 });
  await page.goto('/harness/canvas-runtime.html');
  await page.waitForFunction(() => window.uoHarness !== undefined);
}

export async function add(
  page: Page,
  id: string,
  html: string,
  box: Record<string, unknown> = {},
): Promise<Frame> {
  await page.evaluate(([i, h, b]) => window.uoHarness.add(i, h, b), [id, html, box] as const);
  // The page learns the frame's name a moment after its runtime connects.
  const handle = await page.locator(`iframe[name="${id}"]`).elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) throw new Error('no frame ' + id);
  return frame;
}

export function request<T = unknown>(
  page: Page,
  frame: string,
  type: string,
  fields: Record<string, unknown> = {},
) {
  return page.evaluate(([f, t, x]) => window.uoHarness.request(f, t, x), [
    frame,
    type,
    fields,
  ] as const) as Promise<T>;
}

export const events = (page: Page, type: string) =>
  page.evaluate(
    (t) => window.uoHarness.events.filter((e) => e.message.type === t).map((e) => e.message),
    type,
  );

/** The id the render form gave the element a selector finds in the frame. */
export const idOf = (frame: Frame, selector: string) =>
  frame
    .locator(selector)
    .first()
    .evaluate((el) => el.getAttribute('data-uo-id') ?? '');
