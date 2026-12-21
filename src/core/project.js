// The project file (decision 19 in docs/roadmap.md): one document with everything it has, to move work between the web
// version and the desktop app, or to keep it outside the app. One JSON file, `<id>.aiaproj`:
//
//   { "format": "aia-project", "version": 1, "id": "robot", "document": { aia, meta, objects },
//     "history": [ { n, time, origin, kind, ops, inverse, … } ], "assets": { "face.png": "data:image/png;base64,…" } }
//
// Unlike the `.aia` (core/aiaFile.js, what an app plays), it keeps the history, so undo goes on after it is opened,
// every asset file the document has (an undo may bring back a layer that showed one) and the editor's own properties.

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./store.js').HistoryEntry} HistoryEntry
 * @typedef {{ format: 'aia-project', version: number, id: string, document: Doc, history: HistoryEntry[], assets: Record<string, string> }} Project
 */

export const PROJECT_FORMAT = 'aia-project';
/** The version of the project file this code writes, and the newest it reads. */
export const PROJECT_VERSION = 1;
export const PROJECT_EXTENSION = 'aiaproj';

const KINDS = ['batch', 'undo', 'redo', 'skip'];

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A project file, checked in its shape (the document itself is checked by the store, against the schema).
 * @param {unknown} value the file's JSON, parsed
 * @returns {Project}
 */
export function readProject(value) {
  if (!isObject(value) || value.format !== PROJECT_FORMAT) throw new Error(`This is not an aia-studio project file (a .${PROJECT_EXTENSION})`);
  const version = Number(value.version);
  if (!Number.isInteger(version) || version < 1) throw new Error('The project file has no valid version');
  if (version > PROJECT_VERSION) throw new Error(`The project file is version ${version}, newer than this aia-studio reads (${PROJECT_VERSION}): update aia-studio`);
  const document = value.document;
  if (!isObject(document) || !isObject(document.meta) || !Array.isArray(document.objects)) throw new Error('The project file has no document');
  const history = value.history ?? [];
  if (!Array.isArray(history)) throw new Error('The project file’s history is not a list');
  history.forEach((entry, i) => {
    const ok =
      isObject(entry) && entry.n === i + 1 && typeof entry.origin === 'string' && KINDS.includes(/** @type {string} */ (entry.kind)) && Array.isArray(entry.ops) && Array.isArray(entry.inverse);
    if (!ok) throw new Error(`The project file’s history is broken at step ${i + 1}`);
  });
  const assets = value.assets ?? {};
  if (!isObject(assets) || !Object.values(assets).every((v) => typeof v === 'string')) throw new Error('The project file’s assets are not data URLs by name');
  return {
    format: PROJECT_FORMAT,
    version,
    id: typeof value.id === 'string' ? value.id : '',
    document: /** @type {Doc} */ (/** @type {unknown} */ (document)),
    history: /** @type {HistoryEntry[]} */ (history),
    assets: /** @type {Record<string, string>} */ (assets),
  };
}
