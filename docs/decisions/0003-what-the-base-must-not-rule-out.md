# 0003: What the base must not rule out

**Decided.** None of this is built yet, and no change may make it harder to build:

1. **Edits from many places merge.** The same document edited on two devices offline, or by
   several people and agents at once, ends the same everywhere. This is why documents change
   only by operations (0002), and it is expected to bring a merging model (a CRDT) into the
   engine.
2. **Documents can hold code of their own.** Agents build things with code that no fixed set of
   controls allows: an animated slide, a dashboard over a range of cells, a formula function of
   their own. Such code lives in the document, reads its content (it never holds the content
   itself, so people can still edit it), and runs isolated, with no network.
3. **Every element has a stable identity**, across edits and between collaborators: what makes
   merging, references, and animating an element from one slide to the next possible.
4. **Agents work through the same operations as people**, and can see what they made (render it).

**Why.** Each of these is a rewrite if the base is built without it, and cheap if the base only
leaves room for it.

**What it means.** When a change makes one of these harder (say, a document's state kept outside
the engine, or an element without an ID), it needs a requirement that asks for it, and a decision saying why.
