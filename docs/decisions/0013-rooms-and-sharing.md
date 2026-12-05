# 0013: A file's room, and sharing it: what 0009, 0010 and the plan left open

This settles the points of the collaboration plan's phase 3 that [0009](0009-collaboration.md),
[0010](0010-server.md) and [the plan](../plans/collaboration.md) did not: how a room keeps and
checks a workbook's changes, and how a file is shared.

**Decided.**

- **The room credits every change to who is connected**, whatever its envelope says: the
  account (its ID, its email as the name), or the guest of a link (`guest:<uuid>`, the name
  they typed). It says so to the device before welcoming it, with one message added to the
  protocol, `joined` (its author, and `edit` or `view`), and again when the owner changes what
  it may do. The author changes nothing in the workbook, so a device's own copy of its change
  is still the same workbook.
- **Engines.** A room accepts devices whose engine is at least `OLDEST_ENGINE`
  (`apps/server/src/rooms/engine.ts`), raised when a release works out changes differently; one
  older is answered `update`, and its changes are answered `update` too. A device newer than the
  server (the server is being deployed) is closed with 1013, to connect again later.
- **What a room keeps**: every change, numbered, and a copy of the workbook at 0 (the backup)
  and every 200 changes or 1 MB of them. The copies are the file's versions on the server. A
  device that missed more than 500 changes, or has no copy, is sent the latest copy and the
  changes after it. A copy is kept in parts of 512 K characters, as a row of a Durable Object's
  SQLite holds at most 2 MB. Nothing is dropped yet: how much an account keeps is still open.
- **A backup is one copy**: the device's saved copy with its changes after it, applied in the
  room, is the copy at 0. The device's file is then the server's at 0.
- **Limits**, refused with a code of the room's: a change of more than 1 MB
  (`change_too_large`); past a burst of 60, more than 20 changes a second on one connection
  (`too_many_changes`); a workbook whose file would pass 10 MB (`workbook_too_large`). The size
  is measured every 20 changes, and after each once the workbook is past half the limit, so a
  workbook can pass the limit by what at most 20 small changes add. A refused change is dropped
  by its device, as one the engine refuses is. A change sent again after it was placed (its
  answer lost) is answered `ack` with its place, never placed twice.
- **A link**: each file has one link setting (on or off, view or edit), off until its owner
  turns it on. Its token is shown once, when made, as only its hash is kept; a browser that does
  not have it makes another token of the same link to copy, so links copied earlier still work.
  Turned off, every token stops working until it is turned on again; removed (Stop sharing),
  they stop for good.
- **A guest** is someone who opened a link under a name: a cookie of that file's
  (`__Host-guest-<file id>`), its token kept as a hash, lasting 30 days, working while the link
  is on and with the link's role. A signed-in account with access is itself, not a guest.
- **Invitations** are to an address. One with an account has access at once; one without waits
  in `invitations`, and becomes access when an account of that address is first found signed in
  (whichever way it signed in). No email is sent: the person finds the file in their list.
- **Roles**: the owner shares, deletes and turns the link on or off; an editor changes the
  workbook and renames the file; a viewer only receives changes. Those with access see who
  else has it; only the owner sees the link. A file a person may not open is answered as if it
  did not exist (404).

**Why.**

- Crediting changes from the connection is what makes "who changed a cell" true: a device
  could put anyone in its envelopes.
- Keeping every change, with copies now and then, gives Version History from the room and
  lets any device catch up from wherever it is, at the price of storage, which the plan's
  limit per account will bound.
- A token kept only as its hash cannot be shown again; more tokens of one link keep the Share
  dialog's one setting and every link already sent.

**Not chosen.**

- **Queueing changes past the rate** rather than refusing them: a room holding a connection's
  backlog is a room any one connection can slow for everyone.
- **Measuring the workbook after every change**: a 10 MB file made at every keystroke.
- **A link per role** (Google's "anyone can view" beside "anyone can edit"): the Share dialog
  of Excel has one link setting.
- **The link token in the WebSocket's address**: addresses are logged; the guest's cookie is
  not.

**What it means.**

- The room's storage is the users' data (0004): its tables (`apps/server/src/rooms/room.ts`)
  change only with an upgrade that reads every earlier shape, and a stored envelope must still
  be read by every later engine (0012).
- A Durable Object class is added, renamed or removed only by a new migration in
  `apps/server/wrangler.jsonc`, after the others.
