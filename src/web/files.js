// The files interface of core/store.js (decision 19) over a key-value store: each file is one entry under its path
// ("robot/document.json", "robot/assets/face.png"). A folder is only the paths under it. The web version keeps
// them in IndexedDB (indexedDbKv); the tests in a Map.

/**
 * @typedef {{
 *   get(key: string): Promise<string | Uint8Array | undefined>,
 *   set(key: string, value: string | Uint8Array): Promise<void>,
 *   delete(keys: string[]): Promise<void>,
 *   keys(): Promise<string[]>,
 * }} KeyValue
 */

/** @param {KeyValue} kv @returns {import('../core/store.js').Files} */
export function kvFiles(kv) {
  /** @param {string} folder */
  const prefix = (folder) => (folder ? `${folder.replace(/\/+$/, '')}/` : '');
  const text = new TextDecoder();
  const bytes = new TextEncoder();
  return {
    async readText(path) {
      const value = await kv.get(path);
      return value === undefined ? null : typeof value === 'string' ? value : text.decode(value);
    },
    async readBytes(path) {
      const value = await kv.get(path);
      return value === undefined ? null : typeof value === 'string' ? bytes.encode(value) : value;
    },
    write: (path, data) => kv.set(path, data),
    async append(path, more) {
      const value = await kv.get(path);
      const before = value === undefined ? '' : typeof value === 'string' ? value : text.decode(value);
      await kv.set(path, before + more);
    },
    async list(folder) {
      const start = prefix(folder);
      /** @type {Map<string, boolean>} */
      const found = new Map();
      for (const key of await kv.keys()) {
        if (!key.startsWith(start)) continue;
        const [name, ...rest] = key.slice(start.length).split('/');
        if (name) found.set(name, (found.get(name) ?? false) || rest.length > 0);
      }
      return [...found].map(([name, folder]) => ({ name, folder }));
    },
    async remove(folder) {
      const start = prefix(folder);
      await kv.delete((await kv.keys()).filter((key) => key.startsWith(start)));
    },
  };
}

/** A KeyValue in memory, for the tests. @returns {KeyValue} */
export function memoryKv() {
  /** @type {Map<string, string | Uint8Array>} */
  const map = new Map();
  return {
    get: async (key) => map.get(key),
    set: async (key, value) => void map.set(key, value),
    delete: async (keys) => keys.forEach((key) => map.delete(key)),
    keys: async () => [...map.keys()],
  };
}

/**
 * A KeyValue in the browser's IndexedDB: one database, one object store of files by path.
 * @param {string} name the database's name
 * @returns {KeyValue}
 */
export function indexedDbKv(name) {
  const STORE = 'files';
  /** @type {Promise<IDBDatabase>} */
  const opened = new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  /**
   * @template T
   * @param {IDBTransactionMode} mode @param {(store: IDBObjectStore) => IDBRequest<T> | void} work
   * @returns {Promise<T>}
   */
  async function run(mode, work) {
    const db = await opened;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(/** @type {T} */ (request ? request.result : undefined));
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error ?? new Error('The browser’s storage refused the change (is it full?)'));
    });
  }
  return {
    get: (key) => run('readonly', (store) => store.get(key)),
    set: (key, value) => run('readwrite', (store) => void store.put(value, key)),
    delete: (keys) => run('readwrite', (store) => void keys.forEach((key) => store.delete(key))),
    keys: async () => (await run('readonly', (store) => store.getAllKeys())).map(String),
  };
}
