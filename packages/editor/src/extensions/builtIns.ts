// The editor's own features a host may replace: each is an extension, and its parts are shown
// only while it is the one installed under its name (`useBuiltIn`). A host replaces one by
// giving an extension of the same name (a stub, or its own), or turns it off with an empty one.

import { defineExtension, type Extension } from './extension.ts';

/** Comments: their threads, cards and panes, and the commands that add them. */
export const comments = defineExtension({ name: 'usual-office.comments' });
/** Find and Replace, and the search box. */
export const find = defineExtension({ name: 'usual-office.find' });
/** Version history: the workbook's earlier versions, shown and restored. */
export const versionHistory = defineExtension({ name: 'usual-office.version-history' });
/** The dialogs that insert and edit links (to the web, to a place, to data). */
export const links = defineExtension({ name: 'usual-office.links' });
/** Show Changes: who changed what, and when. */
export const changes = defineExtension({ name: 'usual-office.changes' });

export const BUILT_INS: readonly Extension[] = [comments, find, versionHistory, links, changes];

export type BuiltInName =
  | 'usual-office.comments'
  | 'usual-office.find'
  | 'usual-office.version-history'
  | 'usual-office.links'
  | 'usual-office.changes';
