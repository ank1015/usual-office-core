// The open build's page: workbooks are kept on this device.
import { indexedDbBackend } from '@usual-office/session/indexeddb';

import { start } from './start.tsx';

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root');
start(root, { backend: indexedDbBackend({ name: 'usual-office-documents' }) });
