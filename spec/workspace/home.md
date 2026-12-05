# Workspace: the home page

The page the app opens on (`#/`): every workbook listed, opened, made and imported. Every file is
a workbook, whose tabs are sheets, documents and pages. The mock is `spec/mocks/workspace.html`.

Dates and times are shown in the browser's language and time zone. The examples here and the
acceptance tests are in US English, in UTC.

### WORKSPACE-HOME-001: The page

The page has, from top to bottom:

- a header with the logo and the name "Usual Office" on the left, a search box named "Search
  workbooks" in the middle of the page, and the account's button (or "Sign in") on the right,
  with no line under it;
- the heading "Workbooks", with the buttons "New workbook" and "Import" on its right;
- the filters (WORKSPACE-HOME-101), with the sort (WORKSPACE-HOME-005) on their right;
- the workbooks (WORKSPACE-HOME-003).

It looks as the mock does: white, light and calm, hairline lines, small corners, in the Inter
font at weights 400 and 500 (nothing bold), with green only for small accents and the "New
workbook" button. The font is kept with the app so that it is there offline.

### WORKSPACE-HOME-002: Making a workbook

"New workbook" opens a dialog named "New workbook", over the page, which scrolls within itself
when it is taller than the window. It has a "Close" button, and Escape closes it too.

Its first part, "Start with", has three buttons: "Sheet", "Document" and "Page". Each makes a
workbook named "Untitled workbook" and opens it: with one sheet, "Sheet1"; with one document,
"Document1"; or with one page, "Page1".

Its second part is the templates (WORKSPACE-HOME-102).

### WORKSPACE-HOME-003: The list of workbooks

A table named "Workbooks" has the columns "Name", "Type" and "Last opened", and a row for each
workbook: its name, which is a link that opens it; its type; when it was last opened; and a
button named "More actions for <name>". Workbooks are in the order they were last opened, the
most recent first. There are no groups.

The type is "Owned" for a workbook of this device's or the signed-in account's own, and "Shared
by <email>" for one someone else shared with the account, with its owner's email.

When it was last opened is shown as "Today, " and the time for today ("Today, 10:42 AM"), the
month and day for this year ("Nov 25"), and the month, day and year before that ("Oct 28,
2025").

Signed in, the account's workbooks this device does not have yet are listed in the same table,
as any other (by when they last changed); opening one brings it to this device and opens it.

Files kept by the app from before workbooks, which are not workbooks (WORKSPACE-FILES-006), are
listed too, as "Owned", so that they can still be downloaded and deleted.

### WORKSPACE-HOME-004: Opening a file

A file is opened by clicking its name, or with "Open" in its actions. Opening it makes it the
most recently opened: back on the page, it is first.

### WORKSPACE-HOME-005: Sorting

A button named "Sort: last opened" opens a menu named "Sort" with "Last opened" and "Name".
"Name" lists the workbooks by name, A to Z, ignoring case; the button is then named
"Sort: name". "Last opened" goes back to the order of WORKSPACE-HOME-003.

### WORKSPACE-HOME-006: Searching

Typing in "Search workbooks" lists only the workbooks whose names contain what was typed,
ignoring case, as it is typed. "Ignoring case" means exactly this: the name and what was typed
are each lowercased as the browser lowercases text in the page's language
(`toLocaleLowerCase()`), and the one is looked for in the other. What that leaves out (a Greek
final sigma, say) is not asked for. When no workbook's name does, the page says "No workbooks
match". Emptying the box lists every workbook again.

### WORKSPACE-HOME-007: List and grid

Withdrawn: the workbooks are a table only (WORKSPACE-HOME-003).

### WORKSPACE-HOME-008: A file's actions

"More actions for <name>" opens a menu named "Actions for <name>" with "Open", "Rename",
"Make a copy", "Download" and "Delete", in that order. It opens below its button, right-aligned with it, over whatever is under it (where exactly is not asked for, so long as it is by its button and not cut off). Escape, or clicking anywhere else, closes it.

### WORKSPACE-HOME-009: Renaming

"Rename" makes the file's name a text box named "Workbook name", holding the name, all of it selected.
Enter keeps what was typed. Escape keeps the name it had, and so does a name that is empty or only
spaces. Renaming does not change when the file was last opened.

### WORKSPACE-HOME-010: Making a copy

"Make a copy" makes a new file named "Copy of <name>", with the same content, and does not open
it. The copy counts as opened now: it is listed first.

### WORKSPACE-HOME-011: Deleting

"Delete" asks first, in the page (not the browser's own dialog): a dialog named "Delete <name>?"
with the buttons "Delete" and "Cancel". "Delete" deletes the file; "Cancel" keeps it.

A file on the signed-in account is deleted there too, so that it is not listed again after a
reload. When the account owns it, the dialog says so before it is deleted
("It is deleted from your account, and for everyone it is shared with."), and "Delete" deletes it
from the server and then from this device. When the server cannot delete it (offline, signed out,
or it refuses), the dialog says why and the file is kept, here and on the account; a file the
server no longer has is deleted from this device. A file shared with the account by someone else
is deleted only from this device, and the dialog says it is still shared with you.

### WORKSPACE-HOME-012: No workbooks

With no workbooks, the page says "No workbooks yet" where they would be, and "New workbook" and
"Import" are there as always.

### WORKSPACE-HOME-013: Kept

Workbooks, their names and when they were last opened are kept by the browser, and are the same
after a reload. Files kept by the app before this change, which have no "last opened" of their
own, are listed as last opened when they last changed, and open as before.

### WORKSPACE-HOME-101: Filters

Above the workbooks, a group named "Filter workbooks" has three buttons, "All", "Owned" and
"Shared"; the one chosen is pressed (`aria-pressed`), and "All" is when the page opens. "Owned"
lists only the workbooks whose type is "Owned", and "Shared" only those shared with the
account. The filter works together with searching and sorting: what is listed is what all three
leave. When the filter leaves nothing, the page says "No workbooks match".

### WORKSPACE-HOME-102: Templates

The "New workbook" dialog's second part, "Templates", has a button for each template, with a
drawing of it and its name: "Budget", "Invoice", "Project tracker", "Meeting notes", "Sales
dashboard", "Team OKRs", "Weekly planner" and "Habit tracker". Each makes a workbook named after
the template, with its tabs and their content, and opens it on its first tab.

What each template holds is the implementation's to decide, so long as it is a useful start for
what it is named, every tab of it opens, and its formulas give no errors.

### WORKSPACE-HOME-103: Importing

"Import" opens a dialog named "Import", with a button "Choose file" that opens the browser's file
picker for one file, and an area the file can be dropped on. Dropping a file anywhere on the
page opens the dialog with it chosen (the first, when several are dropped).

The file chosen is shown by its name and size. These can be imported:

- `.usheet`: the app's own workbook (WORKSPACE-FILES-005);
- `.docx`: a Word file, as a document (DOCS-FILE-011); what it left out is said in the dialog,
  under the file, before importing;
- `.csv`: a sheet of its values, one row a line and one cell a comma-separated value (quoted
  values as RFC 4180 has them), each value as if it was typed into its cell.

Any other file is not: the dialog says "<name> can't be imported. Choose a .usheet, .docx or
.csv file.", and "Import" is disabled. (Excel's `.xlsx` is not read yet.)

"Import to" has two choices: "New workbook", chosen when the dialog opens, and "An existing
workbook", which enables a list named "Workbook" of the workbooks on this device that can be
edited, the most recently opened first and chosen. "Import" then:

- for a new workbook, makes one named after the file, without its extension, and opens it;
- for an existing workbook, adds the file's tabs after its last tab (a name a tab there already
  has gets " (2)", " (3)" and so on), and opens it on the first tab added.

"Cancel", "Close" and Escape close the dialog and import nothing.
