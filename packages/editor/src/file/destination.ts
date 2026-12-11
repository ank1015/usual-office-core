// Where a file the person opens or imports goes: a new workbook in `backend`, or, given `into`,
// new tabs of that open workbook (Upload From Device in the tab list).

import type { Backend } from '@usual-office/core/backend';
import type { Session } from '@usual-office/session';

export type Destination = { backend: Backend; into?: Session | undefined };

/** Where it went: the workbook, and its tab to show. */
export type Opened = { book: string; id: string };
