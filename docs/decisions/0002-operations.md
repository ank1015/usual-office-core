# 0002: Documents change only by operations

**Decided.** A document changes only by applying an operation (`Op`) to it, through the engine
(`Workbook::apply`). The engine checks the operation, and either does all of it or refuses it
and changes nothing. IDs are given in the operation by the caller; the engine has no clock and
no randomness.

**Why.**

- One way to change a document, whoever changes it: a person in the app, an agent through code,
  a test. What works for one works for all.
- Operations are what live collaboration sends and merges (0003). A document changed any other
  way could not be shared live.
- The same operations on the same document always give the same document, so tests are exact.

**Not chosen.** The app editing the document's state directly, as many editors do: simpler at
first, and a rewrite once collaboration comes.

**What it means.** Every new way to change a document is a new `Op`. Reading a file is done by
applying operations too (0004).
