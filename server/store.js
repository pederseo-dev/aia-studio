// Documents on disk: the store of core/store.js over a documents folder. The web version runs the same store over the
// browser's IndexedDB (src/web/files.js).

import fs from 'node:fs/promises';
import path from 'node:path';
import { createStore as createCoreStore } from '../src/core/store.js';

export { StoreError } from '../src/core/store.js';

/**
 * The files interface of core/store.js over a folder.
 * @param {string} folder @returns {import('../src/core/store.js').Files}
 */
export function folderFiles(folder) {
  /** @param {string} relative */
  const full = (relative) => path.join(folder, ...relative.split('/').filter(Boolean));
  /** @param {unknown} e */
  const missing = (e) => /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT';
  return {
    async readText(file) {
      try {
        return await fs.readFile(full(file), 'utf8');
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
    },
    async readBytes(file) {
      try {
        return new Uint8Array(await fs.readFile(full(file)));
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
    },
    async write(file, data) {
      await fs.mkdir(path.dirname(full(file)), { recursive: true });
      await fs.writeFile(full(file), data);
    },
    async append(file, text) {
      await fs.mkdir(path.dirname(full(file)), { recursive: true });
      await fs.appendFile(full(file), text);
    },
    async list(dir) {
      const entries = await fs.readdir(full(dir), { withFileTypes: true }).catch(() => []);
      return entries.map((e) => ({ name: e.name, folder: e.isDirectory() }));
    },
    async remove(dir) {
      await fs.rm(full(dir), { recursive: true, force: true });
    },
  };
}

/**
 * @param {{ folder: string, schema: import('../src/core/schema.js').Schema }} options
 */
export function createStore({ folder, schema }) {
  return { folder, ...createCoreStore({ files: folderFiles(folder), schema }) };
}
