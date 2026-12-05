# 0018: Presence: where each one is, passed on by the room, kept by none

When a file on the server is open by several people (and agents), each sees where the others
are: their selection, their mouse over the grid, and for an agent, where its tools read or
write. This settles how the room passes that on (the messages are in
`packages/core/src/protocol.ts`: `presence`, `peers`, `peer`, `peer_left`), on top of the room of
[0013](0013-rooms-and-sharing.md).

**Decided.**

- **Presence is never a change**: never an operation, never in the file, its history or undo,
  never in the order. The room passes it on and keeps only the latest of each one.
- **A device's**: each connection has an ID of its own (a peer's `id`), made when it connects.
  Once welcomed, a device is sent everyone else with the file open (`peers`, right after
  `welcome`: devices and agents), and the others are sent it (`peer`, with no presence until it
  says). Each `presence` it sends is passed on to every other device welcomed as `peer`, with
  who it is as the room credits its changes (`joined`'s author) and `person` or `guest`; never
  back to it. Viewers' presence is passed on as editors' is: they are people looking. `null`
  (nowhere: its view closed, or idle) is passed on as a peer with no presence. When its
  connection closes, errs, or is closed by the room (denied, not the protocol), the others are
  sent `peer_left`, once.
- **Kept with the connection**: its latest presence and when (`at`) in its WebSocket's
  attachment, so it is there after the room is put away, and nothing is written to storage per
  message. An attachment holds at most 2 KB with who the connection is, so presence is kept
  compactly (a range's corners as numbers in one list): at its largest, with the longest address,
  about 1.4 KB.
- **What a room takes**: a sheet ID (a string, at most 100 characters); 1 to 50 ranges, each of
  whole numbers inside a sheet (their corners put in order); the active cell; a pointer with
  `x` and `y` from 0 to 1. Only those fields are passed on. Anything else closes the connection
  with 1008, as any message not of the protocol; presence before `hello`, too. A connection
  answered `update` is not among those with the file open: its presence is dropped.
- **At most 20 a second** per connection, past a burst of 20 (a token bucket, kept with it):
  beyond, presence is dropped and the connection kept. The app sends its pointer at most ten
  times a second.
- **An agent's presence is the server's**: each MCP tool that reads or writes cells says where.
  `read_range`: the range read (whole columns to the used end); `find`: the cells found, on the
  first sheet with any, at most 50; `sheet_summary`: the sheet's used range (the first visible
  sheet without one, A1 when empty); `set_values`, `insert_rows`, `delete_rows`,
  `apply_operations`: what the change touched, from the engine's summary (0016), on the first
  sheet it touched, at most 50 ranges (A1 when it touched a sheet but no cells). `list_sheets`,
  `list_files` and the rest say nothing, nor does a tool that was refused or found nothing.
  A read's presence is sent before the tool answers (the room's `agentPresence`); a write's by
  the room right after it places the change (`applyAsAgent(envelope, agent)`), so the cells have
  changed when the cursor arrives. The agent's peer `id` is its MCP connection or agent link (as
  its envelopes' device), its author as its changes are credited ("Claude (for …)"), `kind`
  `agent`, with `activity` `read` or `write`.
- **An agent is gone after 60 s with no tool call**: the room keeps each agent's peer in a table
  of its own (`agent_peers`), drops those older than that whenever it next hears of an agent or a
  device joins (so a joiner never gets one gone), and wakes for the next one gone (an alarm) only
  while a device is there to be told `peer_left`.

**Why.**

- The room already has every connection and who it is; passing presence on there costs nothing
  more than a message, and crediting it from the connection (as changes are) is what makes the
  name beside a cursor true.
- The attachment rather than storage: presence changes many times a second, and a write each
  time would cost more than everything else the room does. The attachment outlives the room
  being put away, which is all presence needs.
- Dropping past the rate rather than closing: presence is the latest of a stream, the next one
  says it again; a device that moves fast is not misbehaving.
- An agent's presence from its tools: it has no mouse, and what a person wants to see is where
  it is reading and what it changed.
- In the room's storage for an agent, not memory: an agent thinks for longer between tool calls
  than a room stays awake, and a device joining meanwhile should see it.

**Not chosen.**

- **Presence in the order, or as operations**: it would be kept, undone and sent again to every
  device that catches up; where someone was an hour ago is not the file.
- **A peer per account**, merging tabs on the server: two tabs are two connections that come and
  go apart; the app shows one person once (the latest wins).
- **Queueing presence past the rate**, as 0013 does not queue changes: a room holding backlogs.
- **An agent's cursor sent by the tools after a change, by a second call**: a failure between
  the two would either fail a tool whose change was placed (and an agent would make it again) or
  drop the cursor; in one call, the room sends it as it places the change.
- **An agent kept until its MCP session ends**: the endpoint is stateless (each request its own
  server), so there is no end to see; a minute without a tool call is the end.

**What it means.**

- `agent_peers` is not the users' data: it holds a minute of where agents were, and may be
  emptied at any time. A connection's attachment gains fields (`id`, `seen`, `presence`, its
  bucket); one made before them is given them when it is next read.
- A message added to the protocol is ignored by a device that does not know it (the app's
  `receive` has no default), so the server can send `peers`, `peer` and `peer_left` before the
  app shows them.
