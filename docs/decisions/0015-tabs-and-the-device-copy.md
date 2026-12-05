# 0015: Tabs share a file through the one that holds the order; how a device keeps its copy

This settles what the collaboration plan's phase 2 left open (see
[0009](0009-collaboration.md), [0011](0011-moving-a-change-past-another.md) and
[the plan](../plans/collaboration.md)): how two tabs of one browser edit a file, and how a
device keeps what it shows.

**Decided.**

- **Between tabs, the tab that holds the order is the editor as it always was.** Of the tabs
  with a file open, the one holding the file's Web Lock applies and saves every change, its own
  and the others', numbered as storage numbers them; its own changes are placed at once. It
  stands in for the server (`apps/web/src/sync/server.ts`) and sends over a `BroadcastChannel`
  only what is saved, so no tab has a change the file has not. The other tabs are devices of it
  and save nothing of the workbook. When it closes, the next tab waiting for the lock catches up
  from what is stored, places its own pending changes, and holds the order.
- **What a device shows is changed in place.** Its confirmed copy is a second workbook; what it
  shows is the editor's own. When others' changes come and it has changes pending, the pending
  ones are undone by their reverses, the change is applied, and they are applied again, moved
  past it. When an undo or a placed change is refused there (the copies differ), the device asks
  the server for its whole file.
- **Undo is moved past others' changes; a refused undo empties the history**, as it already
  did. The selection and an edit under way move with rows and columns others insert or delete.
- **A file on a server is kept in IndexedDB as its device's copy**, with no new database
  version: its changes stay numbered as this browser numbers them, those up to `server.holds`
  the order's (held by the server's copy at `server.seq`, or placed after it: `server.placed`
  of them), the later ones the device's own, still to send. An app of an older version sees a
  file of its own, and its changes after are still the device's to send. Only the tab holding
  the file's lock keeps it.
- **The protocol says which change was in flight** when a connection closed (`unanswered` in
  `hello` and `welcome`), added to `packages/core/src/protocol.ts`: a device given the whole file
  then knows whether its change is already in it.

**Why.**

- A tab holding the order as the editor already is keeps a file in one tab exactly as it was,
  and its file in storage the one list of changes, in order; tabs no longer lose each other's
  changes.
- Rebuilding what a device shows from its confirmed copy would copy the whole workbook at every
  change from others; undoing and redoing its few pending changes costs what they cost. The
  engine's reverses are checked to be exact, and the randomised test checks every copy ends as
  the server.
- One change is in flight at a time, so one ID is all a device needs to tell.

**Not chosen.**

- **Every tab a device of a hidden order** (a worker or a tab of its own): one tab alone would
  then work differently from today, for nothing.
- **Sending changes before they are saved:** a tab could then have a change the file never got,
  and the tab taking over would go back on it.
- **A new store for pending changes:** they are few, and the file's record is written with each
  save already.

**What it means.**

- Tabs of a file on a server are each a device of the server; only the lock holder keeps the
  copy. Sharing one connection between tabs is for phase 3.
- `SheetEditor` takes a `Sync` (`sync/session.ts`): holding the order it saves as before and
  tells the session what is saved; as a device it hands its changes to the session.
- Reading a file gives back the workbook that wrote it, its format rectangles included, and a
  restore refuses to leave an input under a merge: devices given the server's file then undo by
  the same rectangles as the server.
