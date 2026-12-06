// The runtime's timers, all in one module (CANVAS-EDIT-001), taken from the window when the
// runtime starts so a design script that replaces them later does not reach the runtime's.

const set = window.setTimeout.bind(window);
const clear = window.clearTimeout.bind(window);
const frame = window.requestAnimationFrame.bind(window);
const cancelFrame = window.cancelAnimationFrame.bind(window);

export function setTimeout(handler: () => void, ms: number): number {
  return set(handler, ms);
}

export function clearTimeout(id: number | null | undefined): void {
  if (id !== null && id !== undefined) clear(id);
}

/**
 * Runs once on the next animation frame, or after `fallback` ms when frames are not running (an
 * off-screen frame's are throttled).
 */
export function nextFrame(callback: () => void, fallback = 50): void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    cancelFrame(raf);
    clear(timer);
    callback();
  };
  const raf = frame(run);
  const timer = set(run, fallback);
}
