# 0031: Comments on a document's text, and suggestions

The rest of phase 4 of documents (`docs/plans/docs.md`): comments on text, and changes made as
suggestions to be accepted or rejected, by people and agents.

**Decided.**

- **A comment is on text: from a place to a place** (each a paragraph's ID and an offset, as
  every place in a document is, decision 0029). Its thread is the workbook's, as a cell's or a
  page element's is (decision 0016): replies, resolving, the comments pane, Show Changes. The
  places move with edits as a caret does (decision 0011); a comment whose text is all taken out
  stays, on where its text was, and says so ("The text this comment was on was deleted").
- **A suggestion is text marked.** In Suggesting, what is typed is put in marked as an insertion,
  and what is deleted stays, marked as a deletion: each mark says by whom and when, and its
  change's ID. A paragraph started or joined while suggesting is marked so too. Formatting
  changes are made, not suggested.
- **Accepting or rejecting is an operation**: accepting an insertion takes its mark off, a
  deletion takes its text out; rejecting the opposite. Accept All and Reject All are one change.
  Undo puts the suggestion back.
- **Editing, Suggesting and Viewing** are each person's, as Word's are: not the document's and
  not in the file. Viewing changes nothing.
- **Agents may suggest.** A script that sets `doc.suggesting = true` makes its edits suggestions,
  credited to the agent, for the person to accept; the guide says when to (a person's writing).
- **In a .docx**, suggestions are Word's tracked changes (`w:ins`, `w:del`), and comments Word's
  comments, both ways.

**Why.** Comments on text in places keep their text as people type around them, with the same
moving every other place has. Suggestions as marked text stay plain text to every other part:
merging, undo, find, export. An agent changing a person's writing then asks first, as a
colleague would, without a new kind of review.

**Not chosen.**

- Suggestions kept apart from the text (a list of proposed operations): what is shown would be
  the text with every proposal made, worked out again on each edit, and merging two people's
  proposals would be a second merge.
- Comments on paragraphs only: people comment on a word or a sentence.
- Tracked formatting: Word has it; it is rarely wanted and doubles every mark.
