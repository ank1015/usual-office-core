// Small values a page keeps on the device beside its workbooks, under a key (a clip copied in one
// tab and pasted in another): one IndexedDB database per name, opened for each read or write.

const STORE = 'kept';

function open(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.addEventListener('upgradeneeded', () => request.result.createObjectStore(STORE));
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
}

async function use<T>(
  name: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open(name);
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = fn(db.transaction(STORE, mode).objectStore(STORE));
      request.addEventListener('success', () => resolve(request.result));
      request.addEventListener('error', () => reject(request.error));
    });
  } finally {
    db.close();
  }
}

/** Values kept under keys in the device's database `name` (any value IndexedDB can clone). */
export function keptValues<T>(name: string) {
  return {
    get: (key: string) => use<T | undefined>(name, 'readonly', (store) => store.get(key)),
    put: async (key: string, value: T): Promise<void> => {
      await use(name, 'readwrite', (store) => store.put(value, key));
    },
  };
}
