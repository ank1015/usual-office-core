# Workspace: files in and out

Workbooks go into the workspace (imported, WORKSPACE-HOME-103) and come out again (downloaded).
Files of other kinds that the app kept before workbooks are listed, downloaded and deleted, and
do not open.

### WORKSPACE-FILES-001: Uploading

Withdrawn: "Import" brings a file in (WORKSPACE-HOME-103).

### WORKSPACE-FILES-002: Dropping files on the page

Withdrawn: a file dropped on the page opens "Import" with it (WORKSPACE-HOME-103).

### WORKSPACE-FILES-003: Kinds of file

Withdrawn: every file is a workbook (WORKSPACE-HOME-003).

### WORKSPACE-FILES-004: The kind filter

Withdrawn: the filters are by type (WORKSPACE-HOME-101).

### WORKSPACE-FILES-005: The app's own file

A workbook's file in the app's own format is named `<name>.usheet`. Imported, it becomes a
workbook like one made in the app, named `<name>` (without `.usheet`): it opens, and is edited,
as one made here is. A `.usheet` file the app cannot read (broken, or written by a newer version)
is not imported: the Import dialog says "<name> can't be read." and imports nothing. A Word file
(`.docx`) imported becomes a workbook too, whose one tab is its document (DOCS-FILE-011).

### WORKSPACE-FILES-006: A file that cannot be opened yet

Opening a file kept from before workbooks that is not one (WORKSPACE-HOME-003) shows a page saying "<name> can't be opened yet", with a button
named "Download" and a link named "Back to files".

### WORKSPACE-FILES-007: Downloading

A file's actions have "Download", before "Delete". It saves the file to the computer:

- a workbook, as `<name>.usheet`, in the app's own
  format, as it is now;
- a file kept from before workbooks that is not one, as it was uploaded: the same name, the same bytes.

### WORKSPACE-FILES-008: Kept

Files kept from before workbooks that are not workbooks stay kept by the browser, after a
reload too, and are renamed, copied ("Copy of <name>", with the same bytes) and deleted as any
workbook is.
