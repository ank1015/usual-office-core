// The changes this device makes, as envelopes: each the editor's operations for one change,
// with its ID, this device and its count of changes, the time it was made (what `TODAY`,
// `NOW` and `RAND` see), who made it, and the engine's version. See
// docs/decisions/0009-collaboration.md.

import { type Author, clockNow, engineVersion, type Envelope, type Op } from '@usual-office/core';

/** Who makes the changes on a device with no account: the same for every one. */
export const LOCAL_AUTHOR: Author = { id: 'local', name: 'You' };

const DEVICE_KEY = 'usual-office:device';
const COUNT_KEY = 'usual-office:device-changes';

type Device = { id: string; count: number };

let device: Device | undefined;

/**
 * This device: an ID made once and kept in the browser, and how many changes it has made.
 * Where the browser keeps nothing (storage turned off), it is this page's alone.
 */
function thisDevice(): Device {
  if (device !== undefined) return device;
  let id: string | null = null;
  let count = 0;
  try {
    id = localStorage.getItem(DEVICE_KEY);
    count = Number(localStorage.getItem(COUNT_KEY) ?? 0) || 0;
    if (id === null) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
  } catch {
    // Storage refused (a private window, or turned off): the device lasts as long as the page.
    id ??= crypto.randomUUID();
  }
  device = { id, count };
  return device;
}

function counted(): number {
  const current = thisDevice();
  const count = current.count;
  current.count = count + 1;
  try {
    localStorage.setItem(COUNT_KEY, String(current.count));
  } catch {
    // As above: the count goes on in this page.
  }
  return count;
}

/**
 * One change of this device's, made now. `undo` says it is the reverse of an earlier one, applied
 * by undo, so that a file's history marks it.
 */
export function envelope(ops: Op[], undo = false): Envelope {
  return {
    id: crypto.randomUUID(),
    device: thisDevice().id,
    count: counted(),
    time: clockNow(),
    author: LOCAL_AUTHOR,
    engine: engineVersion(),
    ops,
    ...(undo ? { undo } : {}),
  };
}
