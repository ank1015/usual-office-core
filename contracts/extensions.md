# Extensions and styling

What a host adds to the editor, and what it may restyle. The types are exported by
`@usual-office/editor` (`packages/editor/src/extensions/extension.ts`); decision 0044 explains
the choices. `examples/custom-extension` is a working extension.

## An extension

```ts
import { defineExtension } from '@usual-office/editor';

export const crm = defineExtension({
  name: 'acme.crm', // dotted; a built-in's name replaces that built-in
  commands: { 'acme.crm.insertContact': (context) => void context.insertText('Ada Lovelace') },
  ribbon: [{ tab: 'insert', group: 'CRM', items: [{ label: 'Contact', command: 'acme.crm.insertContact' }] }],
  contextMenu: [{ when: 'docs.text', command: 'acme.crm.insertContact' }],
  panels: [{ id: 'acme.crm.contacts', title: 'Contacts', render: (context) => <Contacts /> }],
  on: { selection: (selected, context) => {}, change: (change, context) => {} },
});
```

It is given to the editor as `<WorkbookEditor extensions={[crm]} />`, or as the embed's
`extensions` option. `defineExtension` checks that every ribbon item, menu item and panel names
a command or panel the extension has.

| Member        | What it adds                                                                                                                                                                                                         |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `commands`    | Commands by ID: a function of the context, or `{ label?, run, enabled? }`. They appear in `commands.list()` with their extension's name.                                                                             |
| `ribbon`      | Groups on a ribbon tab: an existing one (`insert`, any case) or a new tab of that name. Items run a command or open a panel; `icon` is an image or inline SVG, 20 px. `kinds` limits the group to some kinds of tab. |
| `contextMenu` | Items in the context menus: `docs.text`, `sheets.cell`, `canvas.element`, `slides.object`; everywhere when `when` is absent.                                                                                         |
| `panels`      | Panels opened beside the tab shown, by a ribbon item or `context.openPanel(id)`.                                                                                                                                     |
| `on`          | Told when the selection changes (a `Selected`, as in `presence.schema.json`) or the workbook changes (`{ own, parts }`), while the editor is shown.                                                                  |

The context a command, panel or handler gets:

| Member                                | What it is                                                                                                                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `book`, `tab`, `kind`, `mode`         | The workbook's ID, the tab shown and its kind (`doc`, `sheet`, `canvas`, `slides`, `html`), and the editor's mode.                                                   |
| `selection()`                         | What is selected now.                                                                                                                                                |
| `commands`                            | `run(id)`, `list()`, `has(id)`: the ribbon's commands of the tab shown (`home.bold`) and every extension's.                                                          |
| `openPanel(id)`, `closePanel()`       | One of the extensions' panels.                                                                                                                                       |
| `toast(message)`                      | A short message at the editor's foot.                                                                                                                                |
| `openLink(href)`, `navigate(address)` | Follows a web link as the host says; goes to another tab or place in the workbook.                                                                                   |
| `insertText(text)`                    | Types at the selection as the person would: one undo step, tracked when suggesting. Answers whether the tab took it.                                                 |
| `session`, `change()`                 | The open workbook, to read and to edit: `context.session.edit(context.change().document(tab, ops))`. The editors show the change; it is not one of their undo steps. |

A ribbon command's ID is its tab and label in lower camel case: `home.bold`, `insert.table`.
`commands.list()` gives the ones there are.

## Built-ins a host may replace

These built-in features are extensions too. An extension with the same name takes its place;
one with that name and nothing else in it removes the feature.

| Name                           | Feature                                                         |
| ------------------------------ | --------------------------------------------------------------- |
| `usual-office.comments`        | Comments in every kind of tab: the pane, the marks, adding one. |
| `usual-office.find`            | Find and replace.                                               |
| `usual-office.version-history` | Version history and restoring a version.                        |
| `usual-office.links`           | Links to other workbooks.                                       |
| `usual-office.changes`         | Tracked changes in documents (suggesting).                      |

## Chrome and modes

`<WorkbookEditor chrome={…} mode={…} />` and the embed's `chrome` and `mode` options:

- `chrome`: `{ header?, ribbon?: 'full' | 'collapsed' | 'none', tabBar?, fileMenu?, statusBar? }`. Every part is shown unless it is turned off.
- `mode`: `'edit' | 'suggest' | 'comment' | 'view'`: what the person may do, and so which
  modes they may choose. `'edit'` allows every mode. `'suggest'` allows a document's Reviewing
  (and a canvas's comments). `'comment'` makes the content read-only and lets the person add,
  reply to, resolve and delete comments: a document's Commenting and a canvas's comment mode
  (a sheet and a presentation are viewed). `'view'` changes nothing. Where a host replaces the
  built-in comments (`usual-office.comments`), `'comment'` views.

## CSS variables

The editor's look is drawn from these custom properties (`packages/editor/src/ui/tokens.css`). A
host sets them on any element that contains the editor, or on `<usual-office-workbook>` itself.
Other class names and properties are the editor's own and change without notice.

| Variables                                                                                   | What they are                                                                                                                            |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `--uo-surface`, `-subtle`, `-hover`, `-pressed`, `-selected`                                | Backgrounds.                                                                                                                             |
| `--uo-text`, `-secondary`, `-muted`, `-disabled`                                            | Text.                                                                                                                                    |
| `--uo-border`, `--uo-border-subtle`                                                         | Borders and dividers.                                                                                                                    |
| `--uo-accent`, `-hover`, `-pressed`, `-text`, `-soft`, `-line`                              | The accent. Each kind of tab sets its own (green for sheets, blue for documents, and so on); a host that sets it overrides every kind.   |
| `--uo-danger`, `--uo-danger-bg`                                                             | Errors and destructive actions.                                                                                                          |
| `--uo-radius-xs`, `-sm`, `-md`, `-lg`, `-pill`                                              | Corner radii.                                                                                                                            |
| `--uo-shadow-card`, `-menu`, `-dialog`                                                      | Shadows.                                                                                                                                 |
| `--uo-duration-fast`, `-normal`, `-slow`, `--uo-ease`                                       | Motion.                                                                                                                                  |
| `--uo-z-sticky`, `-dropdown`, `-overlay`, `-dialog`, `-toast`                               | Stacking order.                                                                                                                          |
| `--uo-view-ground`, `--uo-view-gap`, `--uo-view-page-shadow`                                | Around the pages of a document or the slides.                                                                                            |
| `--uo-presence-1` to `--uo-presence-8`, `--uo-presence-highlight`, `--uo-presence-tag-text` | Other people's cursors and selections. Each person gets one of the eight colours, chosen from their author ID, the same in every editor. |
