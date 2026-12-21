// The local API (server/api.js), as functions. Errors come back as thrown Errors with the server's message.
// The web version's build swaps this file for src/web/api.js, the same functions over the browser's own store
// (decision 19): what the editor needs from its backend is all here.

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/operations.js').Operation} Operation
 * @typedef {{ document: Doc, canUndo: boolean, canRedo: boolean }} DocumentState
 */

/** @param {string} path @param {{ method?: string, body?: unknown }} [options] */
async function call(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `${response.status} ${response.statusText}`);
  return data;
}

const doc = (/** @type {string} */ id) => `documents/${encodeURIComponent(id)}`;

export const api = {
  /** Which editor this is: the desktop app (and npm run dev) or the web version, which has no AI and fewer videos. */
  web: false,
  /** @returns {Promise<{ app: string, version: string, documents: string }>} */
  status: () => call('status'),
  /** A newer release, if there is one (only the installed app asks GitHub). @returns {Promise<{ current: string, latest?: string, url?: string }>} */
  update: () => call('update'),
  /** @returns {Promise<{ id: string, name: string }[]>} */
  list: () => call('documents'),
  /** @param {Record<string, unknown>} meta @returns {Promise<{ id: string } & DocumentState>} */
  create: (meta) => call('documents', { method: 'POST', body: meta }),
  /** @param {string} id @returns {Promise<DocumentState>} */
  get: (id) => call(doc(id)),
  /** @param {string} id */
  remove: (id) => call(doc(id), { method: 'DELETE' }),
  /** A project file (core/project.js), its JSON parsed, opened as a new document. @param {unknown} project @returns {Promise<{ id: string } & DocumentState>} */
  importProject: (project) => call('documents/import', { method: 'POST', body: project }),
  /** @param {string} id @param {Operation[]} ops @param {string} [note] @returns {Promise<DocumentState>} */
  ops: (id, ops, note) => call(`${doc(id)}/ops`, { method: 'POST', body: { ops, note } }),
  /** @param {string} id @param {boolean} [skip] drop the step instead (one that cannot be undone) @returns {Promise<DocumentState>} */
  undo: (id, skip = false) => call(`${doc(id)}/undo`, { method: 'POST', body: skip ? { skip: true } : {} }),
  /** @param {string} id @returns {Promise<DocumentState>} */
  redo: (id) => call(`${doc(id)}/redo`, { method: 'POST' }),
  /**
   * Saves a picture in the document's assets (the server names it and reads its size).
   * @param {string} id @param {File} file
   * @returns {Promise<{ src: string, naturalWidth: number, naturalHeight: number }>}
   */
  saveAsset: async (id, file) => {
    const response = await fetch(`/api/${doc(id)}/assets?name=${encodeURIComponent(file.name || 'image.png')}`, { method: 'POST', body: file });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? `${response.status} ${response.statusText}`);
    return data;
  },
  /** Where the canvas finds an asset of a document. @param {string} id @param {string} src @returns {string | null} */
  assetUrl: (id, src) => `/api/${doc(id)}/assets/${encodeURIComponent(src)}`,
  /**
   * A file of the document or some of its objects (server/export.js), with the name the server gives it.
   * @param {string} id @param {Record<string, unknown>} options @returns {Promise<{ blob: Blob, name: string }>}
   */
  exportFile: async (id, options) => {
    const response = await fetch(`/api/${doc(id)}/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options) });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `${response.status} ${response.statusText}`);
    const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'export';
    return { blob: await response.blob(), name };
  },
};
