// The web version's backend (decision 19): the same functions as src/editor/api.js, which the web build swaps for
// this file (vite.web.config.js), over the same store as the desktop app (core/store.js) kept in the browser's
// IndexedDB. Everything done here has the origin "user"; there is no AI in the web version.

import { createStore } from '../core/store.js';
import { exportFile } from '../core/export.js';
import { schema } from '../editor/schema.js';
import { indexedDbKv, kvFiles } from './files.js';
import { WEB_TOOLS } from './export.js';

/**
 * @typedef {import('../editor/api.js').DocumentState} DocumentState
 */

const ORIGIN = 'user';
const store = createStore({ files: kvFiles(indexedDbKv('aia-studio')), schema });

// The asset files of the documents opened here, as object URLs, so the canvas draws them at once.
/** @type {Map<string, string>} "<id>/<name>" → its object URL */
const urls = new Map();
/** @type {Set<string>} the documents whose assets are in urls */
const loaded = new Set();

/** @param {string} id @param {string} name @param {Uint8Array} bytes @param {string} mime */
function keep(id, name, bytes, mime) {
  const key = `${id}/${name}`;
  const before = urls.get(key);
  if (before) URL.revokeObjectURL(before);
  urls.set(key, URL.createObjectURL(new Blob([/** @type {BlobPart} */ (bytes)], { type: mime })));
}

/** Loads a document's asset files into urls, once. @param {string} id */
async function loadAssets(id) {
  if (loaded.has(id)) return;
  for (const name of await store.assets(id)) {
    const { bytes, mime } = await store.readAsset(id, name);
    keep(id, name, bytes, mime);
  }
  loaded.add(id);
}

/** Forgets a document's object URLs (it was deleted). @param {string} id */
function forgetAssets(id) {
  for (const [key, url] of urls) {
    if (!key.startsWith(`${id}/`)) continue;
    URL.revokeObjectURL(url);
    urls.delete(key);
  }
  loaded.delete(id);
}

/** @type {typeof import('../editor/api.js').api} */
export const api = {
  web: true,
  status: async () => ({ app: 'aia-studio', version: String(import.meta.env.VITE_AIA_VERSION ?? ''), documents: 'In this browser' }),
  update: async () => ({ current: String(import.meta.env.VITE_AIA_VERSION ?? '') }),
  list: () => store.list(),
  create: (meta) => store.create(meta),
  async get(id) {
    const state = await store.get(id, ORIGIN);
    await loadAssets(id);
    return state;
  },
  async remove(id) {
    await store.remove(id);
    forgetAssets(id);
  },
  async importProject(project) {
    const result = await store.importProject(project);
    await loadAssets(result.id);
    return result;
  },
  ops: (id, ops, note) => store.apply(id, ops, { origin: ORIGIN, note }),
  undo: (id, skip = false) => store.undo(id, ORIGIN, { skip }),
  redo: (id) => store.redo(id, ORIGIN),
  async saveAsset(id, file) {
    const saved = await store.saveAsset(id, file.name || 'image.png', new Uint8Array(await file.arrayBuffer()));
    const { bytes, mime } = await store.readAsset(id, saved.src);
    keep(id, saved.src, bytes, mime);
    return saved;
  },
  assetUrl: (id, src) => urls.get(`${id}/${src}`) ?? null,
  async exportFile(id, options) {
    const { document } = await store.get(id, ORIGIN);
    const file = await exportFile(store, id, document, /** @type {import('../core/export.js').ExportOptions} */ (options), WEB_TOOLS);
    return { blob: new Blob([/** @type {BlobPart} */ (file.data)], { type: file.mime }), name: file.name };
  },
};
