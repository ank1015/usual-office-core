// The tests' page keeps its workbooks in the app's database; a test that uses IndexedDB gives it.
import { indexedDbBackend } from '../src/indexeddb/backend.ts';

indexedDbBackend({ name: 'usual-office-documents' });
