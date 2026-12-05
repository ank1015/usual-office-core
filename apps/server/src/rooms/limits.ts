// What a room takes, and when it keeps a copy of its workbook. Beyond a limit, a change is
// refused (`refused`, with the code here) and the workbook stays as it was.

const MiB = 1024 * 1024;

/** The largest change, as JSON (UTF-8). A paste of a few thousand cells is far under it. */
export const MAX_CHANGE_BYTES = 1 * MiB;
/** The largest workbook a room keeps, as its file. Changes that would make it larger are refused. */
export const MAX_WORKBOOK_BYTES = 10 * MiB;
/**
 * Changes per second per connection, kept up; a burst of `CHANGE_BURST` is taken at once.
 * Typing makes a few a second; an agent applying operations, more.
 */
export const CHANGES_PER_SECOND = 20;
export const CHANGE_BURST = 60;

/** A copy of the workbook (a snapshot, also a version) is kept every this many changes… */
export const SNAPSHOT_CHANGES = 200;
/** …or this many bytes of them, whichever comes first. */
export const SNAPSHOT_BYTES = 1 * MiB;
/**
 * A device that missed more changes than this is sent the latest snapshot and the changes
 * after it, rather than every change it missed.
 */
export const WELCOME_CHANGES = 500;

/**
 * The size of the workbook is measured (its file made) every this many changes while it is
 * small, and after every change once it is past half the limit.
 */
export const MEASURE_EVERY = 20;

/** Codes of `refused` that are the room's, not the engine's. */
export type RoomRefusal = 'change_too_large' | 'too_many_changes' | 'workbook_too_large';
