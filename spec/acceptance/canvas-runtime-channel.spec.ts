// CANVAS-EDIT-002: a busy frame cannot hold up the editor. Chrome runs a sandboxed iframe in a
// process of its own; the headless test browser does so only with site isolation turned on.
import { expect, test } from '@playwright/test';
import { add, open } from './canvas-harness.ts';

test.use({
  launchOptions: {
    args: [
      '--font-render-hinting=none',
      '--site-per-process',
      '--enable-features=IsolateSandboxedIframes',
    ],
  },
});

test.describe('CANVAS-EDIT-002 the trusted channel', () => {
  test('CANVAS-EDIT-002 a frame that blocks for 5 s times out, and the editor stays responsive', async ({
    page,
  }) => {
    await open(page);
    // The frame says it is about to be busy, then blocks in its next task: what it posts goes out
    // only as its task ends, so a block in the same task would hold the word back for 5 s. The
    // requests go once the word came, so they reach a frame already blocked. (Sent with the
    // "block" instead, they could be answered first: the window's message and the port's are
    // separate task sources.) They hit the paragraph, so a frame that did answer gives non-null.
    const html =
      '<p style="margin:0">Busy</p><script>addEventListener("message", (e) => { if (e.data === "block") { parent.postMessage("blocking", "*"); setTimeout(() => { const t = Date.now(); while (Date.now() - t < 5000); }); } });</script>';
    await add(page, 'f1', html);
    const result = await page.evaluate(async () => {
      const frame = document.querySelector('iframe') as HTMLIFrameElement;
      const blocking = new Promise<void>((resolve) => {
        const on = (e: MessageEvent) => {
          if (e.source !== frame.contentWindow || e.data !== 'blocking') return;
          removeEventListener('message', on);
          resolve();
        };
        addEventListener('message', on);
      });
      frame.contentWindow?.postMessage('block', '*');
      await blocking;
      const t = performance.now();
      const answers = Promise.all([
        window.uoHarness.request('f1', 'uo:hit', { x: 5, y: 5, mode: 'hover', picked: [] }),
        window.uoHarness.request('f1', 'uo:hit', { x: 5, y: 5, mode: 'click', picked: [] }),
      ]);
      // The editor's page runs its timers while the frame is busy.
      await new Promise((resolve) => setTimeout(resolve, 20));
      const lag = performance.now() - t;
      const [hover, click] = await answers;
      return { hover, click, lag, waited: performance.now() - t };
    });
    // Bounds set against the frame's 5 s block, not wall time, so a loaded machine passes: an
    // editor held by the frame would lag about 5 s, and answers that waited for the frame
    // rather than the 2 s timeout would come after it.
    expect(result.lag).toBeLessThan(2500);
    expect(result.hover).toBeNull();
    expect(result.click).toBeNull();
    expect(result.waited).toBeGreaterThanOrEqual(1990);
    expect(result.waited).toBeLessThan(4500);
  });
});
