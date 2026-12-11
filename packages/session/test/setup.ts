// The tests' page keeps its workbooks as the app's does; a test that uses IndexedDB gives it.
import { configure } from '../src/index.ts';
import { indexedDbBackend } from '../src/indexeddb/backend.ts';

configure({ backend: indexedDbBackend({ name: 'usual-office-documents' }) });
