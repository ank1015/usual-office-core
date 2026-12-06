# Canvas: comments

People and agents discuss a design in comment threads pinned to an element, to a point of a frame,
or to a point of a page. Threads work as a document's do (decision 0031, DOCS-COMMENT-001 to 003):
the same thread shape, the same operations, Resolve with Reopen, and the same local author. Only
the anchor is the canvas's own.

Adapted from doop `shared/comments.ts` (anchors and placement), `src/lib/commentMove.ts` (moving a
pin) and `src/lib/commentLink.ts` (links to a thread). Agent claims, mentions, notifications and
access roles are the closed product's.

## Threads

### CANVAS-COMMENT-001: A thread

A thread is `{ id, anchor, resolved, resolvedBy?, resolvedAt?, messages }`, as a document's
`CommentThread` with the canvas's anchor:

- `messages` is the first message, then the replies in the order they were added; never empty.
  A message is `{ id, author, text, at, editedAt? }`: `author` is `context.author` (README) and
  `at` is `context.at`. The thread's id is its first message's.
- `text` is 1–4000 characters (doop's `MAX_REPLY_CHARS`), kept as written; text that is empty or
  only whitespace is refused with `invalid_value`.
- `resolvedBy` and `resolvedAt` are the author and time of the batch that resolved it, kept while
  it is resolved.

Message ids are caller-supplied (README) and unique among the canvas's comments.

**Acceptance:**

- A thread with two replies reads its three messages in order, the thread's id the first's.
- A 4001-character reply is refused with `invalid_value`.

### CANVAS-COMMENT-002: Anchors

An anchor is one of:

| Anchor                                                 | Pinned to                                                                                           |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `{ kind: 'element', frame, element, point?, origin? }` | an element; `point` the clicked spot in the frame's design px, `origin` the element's top-left then |
| `{ kind: 'frame', frame, x, y }`                       | a point of the frame, in its design px (a click on the frame's background)                          |
| `{ kind: 'page', page, x, y }`                         | a point of the page, in page coordinates (a click on the bare page)                                 |

An element anchor also keeps `snippet`, the element's outer HTML in the stored source when the
anchor was set, cut to 400 characters (397 + `…`), so a thread whose element is gone still says
what it was about. The engine writes it; a caller's is ignored.

`point` and `origin` come from the browser (the engine has no layout). Where the pin sits:

- an element anchor: at `point` while the element's top-left is within 0.5 px of `origin`, else
  at the element's current top-left (doop `elementCommentPosition`); with no `point`, at its
  top-left;
- a frame anchor: at its point, moving, rotating and scaling with the frame;
- a page anchor: at its point.

An element must be in the frame's body (`invalid_value` for `html`, `head`, `body` and elements
in the head: those are frame anchors). Points are finite (`invalid_value`).

**Acceptance:**

- An element anchor's `snippet` is its outer HTML, and a long one ends with `…` at 400 characters.
- Anchoring to the `<head>` is refused with `invalid_value`.

### CANVAS-COMMENT-003: When the anchor goes

- **Element removed.** The thread stays, anchor unchanged, and reads `detached: true`; `apply`
  returns the issue `comment_anchor_lost` (CANVAS-AGENT-024). A detached thread has no pin and is
  listed with its snippet. Element ids are never reused (CANVAS-EL), so when the element comes
  back (the reverse batch, a version restore that has it, a write carrying its `data-uo-id`) the
  thread is attached again, without any comment operation. An element that an instance renders
  again keeps its id (CANVAS-COMP-003), and so its threads.
- **Frame deleted.** Its element and frame threads are deleted in the same batch, each with
  `comment.deleted`; the reverse batch restores them with `restoreComments`, after `restoreFrame`.
- **Page deleted.** As a frame, for the threads on its frames and its page threads.
- **Frame moved to another page.** Its threads go with it; page threads stay where they are.
- Duplicated frames and pages get no comments (CANVAS-MODEL-004, CANVAS-MODEL-012).

**Acceptance:**

- Deleting a commented element keeps the thread with `detached: true`; applying the reverse makes
  it attached again with the same anchor.
- Deleting a frame with two threads removes both; its reverse restores both, messages and
  resolved state unchanged.

## Operations

### CANVAS-COMMENT-004: Operations

The document's comment operations, with the canvas anchor and the author and time from `context`:

| Operation                                      | Does                                                                                 | Records                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `{ type: 'addComment', id, anchor, text }`     | starts a thread                                                                      | `comment.created`                                     |
| `{ type: 'replyComment', comment, id, text }`  | adds a reply to the thread `comment`; a resolved thread is reopened, as in documents | `comment.changed`, `comment.reopened` when it reopens |
| `{ type: 'editComment', comment, text }`       | replaces the message `comment`'s text and sets `editedAt`                            | `comment.changed`                                     |
| `{ type: 'deleteComment', comment }`           | removes a reply; the first message removes the thread                                | `comment.changed` or `comment.deleted`                |
| `{ type: 'resolveThread', comment, resolved }` | resolves or reopens the thread; doing it to a thread already so changes nothing      | `comment.resolved` or `comment.reopened`              |
| `{ type: 'moveComment', comment, anchor }`     | re-anchors the thread, replies included; the same anchor changes nothing             | `comment.changed`                                     |
| `{ type: 'restoreComments', threads }`         | puts whole threads back as they were (reverse batches)                               | `comment.created`                                     |

`comment` names a message by its id; a thread is named by its id, its first message's
(CANVAS-COMMENT-001). `id` in each record is the thread's id. An unknown thread, message, frame, element or page
is refused with `not_found`; a message or thread id in use with `duplicate_id`.

The engine checks no ownership: who may edit or delete whose message is the closed product's.
Comments are not edits of the design: they are allowed on locked frames and elements and on a
frame being streamed (CANVAS-AGENT-018), move no frame revision (CANVAS-AGENT-003), keep a frame's
approval (CANVAS-AGENT-025), and leave `updatedBy` as it was.

**Acceptance:**

- Replying to a resolved thread reopens it and returns `comment.changed` and `comment.reopened`.
- Deleting a thread's first message removes the thread; the reverse brings it back with its
  replies.
- Adding a comment to a locked element succeeds and leaves the frame's revision.

### CANVAS-COMMENT-005: Reads

- `canvas.comments({ page?, frame?, status? })`: threads in the order they were started, each
  with `page` (its frame's page, or its own), `detached`, and for an element anchor `label`, named
  as CANVAS-PROTO-011 labels an element. `status` is `all` (default), `active` or `resolved`.
  A `page` filter includes the threads of its frames.
- `canvas.comment(id)`: one thread, by its id or any message's.
- `canvas.commentCounts()`: `{ [page]: { active, resolved } }`.

**Acceptance:**

- `comments({ status: 'active', page: 'p1' })` lists p1's open frame, element and page threads,
  and no resolved one.
- `comment('r2')` for a reply id returns its thread.

### CANVAS-COMMENT-006: In the file

Threads are kept in the canvas file's `comments` section (CANVAS-MODEL-002), each as the thread
of CANVAS-COMMENT-001 with its anchor and `snippet`, in the order they were started, and
round-trip unchanged, detached ones included (`detached` is read, not stored). Comments are not part of a frame's
HTML, its versions or any export.

**Acceptance:**

- A canvas with element, frame, page, resolved and detached threads round-trips through `toJson()`
  and `fromJson()` with equal `comments()`.

## The app

### CANVAS-COMMENT-007: Who is writing

The editor's author is the local person of DOCS-COMMENT-003: File › Options' "Your name"
(initially "You"), with a local id. Messages show the author's full name, initials in a circle of
the author's colour, and the local date and time. A message by an agent shows its name with an
agent mark.

### CANVAS-COMMENT-008: Comment mode

Comment mode (the toolbar's Comment tool, CANVAS-STAGE-001, or C; Escape returns to the previous mode and its
selection) makes the cursor a small pin in the author's colour. A click opens a composer at the spot, anchored to what is
under it: an element (by the frame runtime's hit test, CANVAS-EDIT), the frame's background, or
the bare page. Its placeholder says which: "Comment on this element…", "Comment on this frame…",
"Comment here…". Enter posts (not while composing with an input method), Shift+Enter is a new
line, Escape or a click outside discards an empty composer.

**Acceptance:**

- In Comment mode, a click on a button in a frame and posting "Too small" starts an element thread
  on that button.

### CANVAS-COMMENT-009: Pins and threads

- Each attached, unresolved thread on the page has a pin in its first author's colour with their
  initials, the same size at every zoom; Shift+C hides and shows pins (an open thread stays). A
  pin's tooltip gives the author, the first text and the reply count. Resolved threads have no
  pin unless the pane's filter shows them.
- Clicking a pin opens the thread above the frames, kept beside its pin while the stage pans:
  messages oldest first, scrolled to the newest, each with a menu (Edit and Delete), a reply box
  that keeps the focus after posting and keeps a draft that failed to post, Resolve (Reopen when
  resolved) and the menu's Copy Link to Comment and Delete Thread. Escape or a click outside closes
  it.
- Dragging a pin past a few screen pixels moves the thread to what is under the drop (an element,
  a frame point or a page point, kinds changing either way; a rotated frame is hit in its own axes)
  as one `moveComment`; Escape cancels the drag (doop `commentMove.ts`).

**Acceptance:**

- Resolving a thread removes its pin; Reopen in the pane brings it back.
- Dragging a pin from a frame onto the bare page makes it a page thread.

### CANVAS-COMMENT-010: The Comments pane

The Comments pane, shown in the right sidebar in Comment mode (CANVAS-STAGE-001), lists the current page's
threads, newest activity first, filtered All, Active or Resolved (DOCS-COMMENT-003), with the
active count as the badge of the toolbar's Comment tool. A row shows the
author, time, text, where it is (the frame's name, or "Page"; "Element removed" and the snippet
for a detached thread), the reply count, a reply box, Resolve or Reopen, and "Resolved by
<name>". Clicking a row flies the stage to the pin and opens the thread. Delete offers the current
thread, all threads or all resolved threads on the page, each one undoable step.

**Acceptance:**

- With the filter on Resolved, the pane lists only resolved threads.
- "Delete all resolved threads" deletes them in one step; one Undo brings them all back.

### CANVAS-COMMENT-011: Comments in the player

The player's Comment button (CANVAS-PROTO-018) turns on comment mode over the screen: the screen's
runtime hit-tests the click, and the thread is anchored to that element or frame point of the
shown frame, exactly as on the stage. The shown frame's pins sit on the screen in its design px,
the same size at every scale, and follow its scroll; threads open in the player's own layer.
Overlays' pins show while the overlay is up. Interactions do not fire while comment mode is on.

**Acceptance:**

- A comment posted on a button in the player shows on that button in the editor.

### CANVAS-COMMENT-012: A link to a thread

Copy Link to Comment puts the app's address with `?comment=<thread id>` on the clipboard (as
LINK-UI-001 forms addresses). Opening it shows the canvas tab, flies to the pin (or the frame, for
a detached thread) and opens the thread; a thread that is gone opens the tab only.

### CANVAS-COMMENT-013: Undo

Posting, replying, editing, deleting, resolving, reopening and moving are each one undo step in
the editor. Undoing a post removes it.
