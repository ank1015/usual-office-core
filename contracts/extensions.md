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
  keys: [{ keys: 'Mod+Alt+J', command: 'acme.crm.insertContact' }],
  panels: [{ id: 'acme.crm.contacts', title: 'Contacts', render: (context) => <Contacts /> }],
  on: { selection: (selected, context) => {}, change: (change, context) => {} },
});
```

It is given to the editor as `<WorkbookEditor extensions={[crm]} />`, or as the embed's
`extensions` option. A component shown inside the editor, such as a panel, reaches the editor's
handle (`commands`, `address`, `selection`, `on`, `export`, `focus`) with `useEditor()`.
`defineExtension` checks that every ribbon item, menu item and panel names a command or panel the
extension has, and that its keys name its own commands and real keys.

| Member        | What it adds                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `commands`    | Commands by ID: a function of the context, or `{ label?, run, enabled? }`. They appear in `commands.list()` with their extension's name.                                                                                                                                                                                                                                                                  |
| `ribbon`      | Groups on a ribbon tab: an existing one (`insert`, any case) or a new tab of that name. Items run a command or open a panel; `icon` is an image or inline SVG, 20 px. `kinds` limits the group to some kinds of tab. A canvas or HTML tab has a menubar instead: the group is at the end of the menu of the tab's name (`insert` is Insert), under the group's name, or in a menu of its own before Help. |
| `keys`        | Keys for its commands (`{ keys, command, kinds? }`, below): its commands' own, unless the host's keymap says otherwise.                                                                                                                                                                                                                                                                                   |
| `contextMenu` | Items in the context menus: `docs.text`, `sheets.cell`, `canvas.element`, `slides.object`; everywhere when `when` is absent.                                                                                                                                                                                                                                                                              |
| `panels`      | Panels opened beside the tab shown, by a ribbon item or `context.openPanel(id)`.                                                                                                                                                                                                                                                                                                                          |
| `on`          | Told when the selection changes (a `Selected`, as in `presence.schema.json`) or the workbook changes (`{ own, parts }`), while the editor is shown.                                                                                                                                                                                                                                                       |

The context a command, panel or handler gets:

| Member                                | What it is                                                                                                                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `book`, `tab`, `kind`, `mode`         | The workbook's ID, the tab shown and its kind (`doc`, `sheet`, `canvas`, `slides`; an HTML tab is a `canvas`), and the editor's mode.                                |
| `selection()`                         | What is selected now.                                                                                                                                                |
| `commands`                            | `run(id)`, `list()`, `has(id)`: the ribbon's commands of the tab shown (`home.bold`), its keyboard shortcuts and every extension's, each listed with its keys now.   |
| `openPanel(id)`, `closePanel()`       | One of the extensions' panels.                                                                                                                                       |
| `toast(message)`                      | A short message at the editor's foot.                                                                                                                                |
| `openLink(href)`, `navigate(address)` | Follows a web link as the host says; goes to another tab or place in the workbook.                                                                                   |
| `insertText(text)`                    | Types at the selection as the person would: one undo step, tracked when suggesting. Answers whether the tab took it.                                                 |
| `session`, `change()`                 | The open workbook, to read and to edit: `context.session.edit(context.change().document(tab, ops))`. The editors show the change; it is not one of their undo steps. |

A ribbon command's ID is its tab and label, in lower case with words joined by hyphens:
`home.bold`, `insert.new-comment`. `commands.list()` gives the ones there are.

## Keyboard shortcuts

Every keyboard shortcut runs a command, and `commands.list()` gives each command's keys now
(`keys: ['Mod+B']`). A shortcut that does what a ribbon control does is that control's command
(`home.bold`, `insert.link`, `review.track-changes`); one no control has is named the same way,
after the ribbon tab Office has it on or its group in Keyboard Shortcuts (`home.align-left`,
`paragraphs.move-paragraph-up`, `navigation.cancel`, `formulas.calculate-sheet`). A canvas's
commands are its own (`edit.undo`, `arrange.alignLeft`). Each kind of tab has its own keys, as
Word, Excel and PowerPoint do, so `home.bold` is ⌘B in each but `home.center` is ⌘E in a
document and ⌘⇧E in a sheet. Running a shortcut's command (`commands.run`) does what its keys
do where the keyboard is; a ribbon control's runs the control.

A host gives keys with `<WorkbookEditor keymap={[…]} />` (or the embed's `keymap` option); an
extension with its `keys`. Each entry is `{ keys, command, kinds? }`:

```ts
<WorkbookEditor
  keymap={[
    { keys: 'Mod+Shift+B', command: 'home.bold' }, // Bold on ⌘⇧B / Ctrl+Shift+B, not ⌘B
    { keys: [], command: 'home.italic' }, // Italic has no keys
    { keys: 'Mod+K', command: null }, // ⌘K / Ctrl+K does nothing in the editor
    { keys: 'F8', command: 'acme.crm.insertContact', kinds: ['doc'] },
  ]}
/>
```

- `keys` is a chord or several. A chord names physical keys, so it means the same on any
  layout: modifiers `Mod` (⌘ on a Mac, Ctrl elsewhere), `Ctrl`, `Meta`, `Alt`, `Shift`, then a
  letter, digit, key name (`Enter`, `F9`, `ArrowUp`, `Space`, `Equal`, `Slash`) or the character
  a US keyboard types (`=`, `/`, `.`; `>` is `Shift+Period`).
- A command the host gives keys to loses its own (in the kinds the entry is for); several entries
  for one command add up. Keys given to a command are taken from whatever had them.
- `command: null` frees keys: the editor does nothing with them, and the browser does what it
  would (the page's own listeners still hear them).
- Keys given to a command run it wherever in the editor they are pressed, except keys without
  ⌘, Ctrl or Alt (other than function keys) while typing in a field.
- An extension's keys are its commands' own; a host's keymap replaces them as any other's. They
  take the place of a built-in shortcut's same keys.
- `kinds` limits an entry to some kinds of tab (`doc`, `sheet`, `slides`, `canvas`; an HTML tab
  is a `canvas`).

The Keyboard Shortcuts dialog, the ribbon's tooltips, the menus and the search box's hint show
the keys in effect.

## Built-ins a host may replace

These built-in features are extensions too. An extension with the same name takes its place;
one with that name and nothing else in it removes the feature.

| Name                           | Feature                                                         |
| ------------------------------ | --------------------------------------------------------------- |
| `usual-office.comments`        | Comments in every kind of tab: the pane, the marks, adding one. |
| `usual-office.find`            | Find and replace.                                               |
| `usual-office.version-history` | Version history and restoring a version.                        |
| `usual-office.links`           | Links to other workbooks.                                       |
| `usual-office.changes`         | Show Changes: who changed what, and when.                       |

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
host sets them on any element that contains the editor, or on `<usual-office-workbook>` itself,
or gives them as `<WorkbookEditor theme={{ accent: '#5b2a86' }} />`: a token's name without
`--uo-`. They do not reach print views or the prototype player, which are drawn outside the
editor's element.
Other class names and properties are the editor's own and change without notice.

| Variables                                                                                   | What they are                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--uo-surface`, `-subtle`, `-hover`, `-pressed`, `-selected`                                | Backgrounds.                                                                                                                                                                                     |
| `--uo-text`, `-secondary`, `-muted`, `-disabled`                                            | Text.                                                                                                                                                                                            |
| `--uo-border`, `--uo-border-subtle`                                                         | Borders and dividers.                                                                                                                                                                            |
| `--uo-accent`, `-hover`, `-pressed`, `-text`, `-soft`, `-line`                              | The accent. Each kind of tab sets its own (green for sheets, blue for documents, and so on) from `--uo-theme-accent` (and `-hover`, …) when a host sets it, so set those to override every kind. |
| `--uo-danger`, `--uo-danger-bg`                                                             | Errors and destructive actions.                                                                                                                                                                  |
| `--uo-radius-xs`, `-sm`, `-md`, `-lg`, `-pill`                                              | Corner radii.                                                                                                                                                                                    |
| `--uo-shadow-card`, `-menu`, `-dialog`                                                      | Shadows.                                                                                                                                                                                         |
| `--uo-duration-fast`, `-normal`, `-slow`, `--uo-ease`                                       | Motion.                                                                                                                                                                                          |
| `--uo-z-sticky`, `-dropdown`, `-overlay`, `-dialog`, `-toast`                               | Stacking order.                                                                                                                                                                                  |
| `--uo-view-ground`, `--uo-view-gap`, `--uo-view-page-shadow`                                | Around the pages of a document or the slides.                                                                                                                                                    |
| `--uo-presence-1` to `--uo-presence-8`, `--uo-presence-highlight`, `--uo-presence-tag-text` | Other people's cursors and selections. Each person gets one of the eight colours, chosen from their author ID, the same in every editor.                                                         |
