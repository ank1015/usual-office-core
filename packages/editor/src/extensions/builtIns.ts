// The editor's own features a host may replace: each is an extension, and its parts are shown
// only while it is the one installed under its name (`useBuiltIn`). A host replaces one by
// giving an extension of the same name (a stub, or its own), or turns it off with an empty one.

import { defineExtension, type Extension } from './extension.ts';

/** Comments: their threads, cards and panes, and the commands that add them. */
export const comments = defineExtension({ name: 'usual-office.comments' });
/** Find: Find, Replace and Go To (their ribbon controls, panes, dialogs and Ctrl/⌘+F, +H, +G),
 * the search box's finds in the content, and a document's Search menu item. The search box's
 * tools stay, and so does a document's Navigation pane, with its headings alone. */
export const find = defineExtension({ name: 'usual-office.find' });
/** Version history: the workbook's earlier versions, shown and restored (Review › Version
 * History, File › Version History, a canvas frame's Version History…). */
export const versionHistory = defineExtension({ name: 'usual-office.version-history' });
/** The dialogs that insert and edit links to the web and to places in the workbook: Insert ›
 * Link, Ctrl/⌘+K, the menus' Link items and a link card's Edit and Remove. Links stay shown,
 * and open as they do; links to data (Linked Content, Edit Links to Files) stay too. */
export const links = defineExtension({ name: 'usual-office.links' });
/** Show Changes: who changed what, and when (Review › Show Changes, and a sheet's menus'). */
export const changes = defineExtension({ name: 'usual-office.changes' });

export const BUILT_INS: readonly Extension[] = [comments, find, versionHistory, links, changes];

export type BuiltInName =
  | 'usual-office.comments'
  | 'usual-office.find'
  | 'usual-office.version-history'
  | 'usual-office.links'
  | 'usual-office.changes';
