# 0022: Editing a page as it is shown

Step 2 of decision 0021: a person clicks an element of a page and changes it, and their changes
and agents' merge.

**Decided.**

- **A page's HTML stays its source.** What is edited as shown is written into it: agents read
  and write the same HTML, the code pane shows it, and the file holds it as before.
- **Every element has an ID, in the HTML: `data-uid`.** Setting a page gives one to each
  element of its body that has none (`u1`, `u2`, … after the highest there), and a new one to an
  element whose ID another has. Not to what is not shown as itself: the document's head, scripts,
  styles, templates, and what is inside an `<svg>` (the `<svg>` has one). Agents keep the IDs
  when they write a page again, and an element keeps its edits then.
- **Edits are operations on one element**, by its ID: `setElementStyle` (properties of its
  `style`), `setElementText` (an element with no elements in it), `setElementContent` (its HTML),
  `setElementAttribute`, `insertElement` (one element, its ID given by the caller as for every
  new thing, those in it numbered from it), `removeElement` and `moveElement`; and `setPageStyle`,
  the style of the page's body. The engine reads the HTML as a browser would to find an element
  (raw text in scripts and styles, elements closed by others as `<p>` and `<li>` are), and changes
  only that element's text in it.
- **They merge.** Two edits to different elements both stay. An edit to an element another change
  removed (or a page written again without it) is dropped. A page written whole (`setPage`, or
  undo putting it back) moved past an edit made at the same time has that edit made in it too,
  so an agent writing the page does not undo a person's change it did not see.
- **An agent writes from what it read.** Between its `read_page` and its `write_page` an agent
  takes seconds, in which people edit: `read_page` gives the page's version (the changes placed
  so far), and `write_page` given it back has the edits made to the page's elements since made
  in what it writes, as a device's change is moved past those placed before it.
- **Where the order shows.** Moved past a page written whole, an edit is made in the new page
  where its element still is, as it would not have been had the edit been made first and the
  page written after it; of two pages written at once, the one placed later is kept; two
  attributes added to one element at once are written in the order they are placed.
- **Undo puts back what the edit changed**: an element's style as it was, its content, the
  element removed. Only what was changed: undoing an edit after an agent wrote the page again
  changes that element of the agent's page, not the page back to before it.
- **Edit mode**, turned on with Home's "Edit Page": a click selects an element, outlined, instead
  of acting on the page; its look is changed from the ribbon; a double click edits its text in place. Insert
  adds headings, text, buttons, images, sections and values from sheets; Design changes the
  page's own font, colours and width. What the page's scripts made has no ID: it can be selected,
  and is changed through its code or by an agent.
- **What changes is shown without starting the page again** when only elements' attributes and
  text changed: the frame is sent the changes, and the page's state stays.
- **Who is where** (decision 0018) says which element each one has selected; it is outlined in
  their colour on everyone's page.

**Why.** People can then change what an agent made without reading code, agents can go on
working on what people changed, and neither undoes the other. The HTML as the source keeps one
thing that agents, the code pane and the file all read. IDs in the HTML, rather than beside it,
go with an element wherever the HTML goes, through any agent.

**Not chosen.**

- The page as a tree of nodes in the engine, its HTML made from it: agents would no longer write
  what is kept, and every page would be written out differently from how it was given.
- Positions of elements (the third child of the second section) instead of IDs: a change made at
  the same time moves them.
- An element's undo as the whole page put back: it would undo every change made since, by
  anyone.
- A full HTML parser in the engine: the engine needs where elements begin and end, which a
  reader of tags with the rules for elements that close by themselves finds; a page that breaks
  them is edited in its code.
