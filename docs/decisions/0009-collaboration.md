# 0009: Working together: the server orders the changes, accounts are optional, agents act for a person

This sharpens 0003's first point: it expected a merging model (a CRDT) in the engine. This
decision chooses an ordering server instead. 0003's other points stand.

**Decided.**

- **One order of changes per workbook, kept by a server.** A device applies its own change at
  once, sends it, and keeps it as pending. The server applies changes one at a time, in the
  order they reach it, refuses those the engine refuses, and sends each to every device. A
  device that receives others' changes moves its pending ones past them (a row inserted above
  moves a pending edit down a row) and applies them again. Offline is the same, with a longer
  wait.
- **The server runs the same engine** (the same wasm build) as the browser, so every device and
  the server work out the same values.
- **A change travels in an envelope:** its operations, who made it, the device and its count of
  changes, the change it was based on, the time it was made (the clock `TODAY`, `NOW` and
  `RAND` see), and the engine's version. Every copy applies it with that time, never its own.
- **Undo is a person's own.** Applying a change gives back the operations that reverse it; undo
  applies those, moved past what others did since. It never replaces the workbook.
- **Accounts are optional.** Signed out, the app is what it is today: files in the browser, and
  nothing else has them. Signing in (email and a one-time code) backs the files up on the server
  and lets them be shared and edited together. A file then lives on the server and in each
  device that opens it, which keeps working offline.
- **Editing needs no account.** The owner of a file needs one, since the file is on the server
  under it. Others edit through what the owner gives: an invitation to an account, or a link
  (view or edit) that a person without an account opens under a name they type.
- **An agent acts for a person.** It has no account of its own. It reaches files through the
  server's MCP endpoint, either signed in as a person (OAuth: the person signs in with their
  code and allows it) or with a file's agent link. Its changes are credited to it and to the
  person it acts for ("Claude, for Sam"), are seen live, and can be undone like anyone's.

**Why.**

- Operations already say what was meant (sort this, insert rows there), and the engine always
  gives the same result for them: put in one order, every copy ends the same. That is how
  Google Sheets works.
- A merging model would have to merge each of 120 operations with every other, and positions
  of rows and columns, cell by cell: years of work, for what an order gives at once.
- An account per agent would mean managing agents as people. An agent acting for a person is
  what MCP's sign-in already does, and keeps who is responsible clear.

**Not chosen.**

- **A CRDT in the engine:** see Why. It is still possible later for one part (say a cell's
  text) if needed.
- **Accounts required:** the app must keep working with no account and no network (0005).
- **The server as the only copy:** every device keeps its copy and works offline (0005).

**What it means.**

- No operation may read a device's own clock, randomness or settings; whatever it needs is in
  the operation or its envelope.
- Every operation that names rows, columns or cells is moved past structural changes (inserts,
  deletes, moved or removed sheets) by one function in the engine, tested on random changes from
  many copies at once.
- The work is planned in [docs/plans/collaboration.md](../plans/collaboration.md).
