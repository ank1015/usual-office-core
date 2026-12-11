// Where a file the person opens or imports goes: a new workbook in `backend`, or, given `into`,
// new tabs of that open workbook (Upload From Device in the tab list).

import type { Backend } from '@usual-office/core/backend';
import type { Session } from '@usual-office/session';

import type { Preferences } from '../preferences.ts';

export type Destination = {
  backend: Backend;
  into?: Session | undefined;
  /** Where a note an import leaves for its tab is kept (`noteImport`): the host's preferences,
   * which the editor that opens the tab reads. Default: those of the editor worked in. */
  preferences?: Preferences | undefined;
};

/** Where it went: the workbook, and its tab to show. */
export type Opened = { book: string; id: string };
