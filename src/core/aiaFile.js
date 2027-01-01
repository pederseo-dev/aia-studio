// The `.aia` file (decision 17 in docs/rebuild.md): what an app loads to have the character. One JSON file with the
// document as it plays and its pictures inside as data URLs, so the runtime loads it with one fetch and nothing else:
//
//   { "format": "aia", "version": 1, "document": { meta, objects }, "assets": { "face.png": "data:image/png;base64,…" } }
//
// Only what plays goes in: no history, and no editor-only property (a layer's `locked`), nor the
// character's personality, which is the prompt of the app's AI and not its drawing's. The contract is not inside:
// the runtime computes it from the document (player.contract()), so there is one source.

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {{ format: 'aia', version: number, document: Doc, assets: Record<string, string> }} AiaFile
 */

/** The version of the `.aia` file this code writes, and the newest it reads. */
export const AIA_VERSION = 1;

/** Properties that are the editor's, not the drawing's: left out of a `.aia`. */
const EDITOR_ONLY = ['locked'];

/**
 * A document as a `.aia` file.
 * @param {Doc} doc @param {Record<string, string>} assets the data URL of each picture it uses, by name
 * @returns {AiaFile}
 */
export function aiaFileOf(doc, assets) {
  const objects = doc.objects.map((o) => {
    if (!EDITOR_ONLY.some((p) => p in o)) return o;
    const copy = { ...o };
    for (const p of EDITOR_ONLY) delete copy[p];
    return copy;
  });
  const { personality: _, ...meta } = doc.meta;
  return { format: 'aia', version: AIA_VERSION, document: { ...doc, meta: /** @type {Doc['meta']} */ (meta), objects }, assets: { ...assets } };
}

/**
 * A `.aia` file read back (its JSON parsed), checked: what it is not says so.
 * @param {unknown} value @returns {AiaFile}
 */
export function readAiaFile(value) {
  const file = /** @type {Partial<AiaFile> | null} */ (value && typeof value === 'object' ? value : null);
  if (!file || file.format !== 'aia') throw new Error('This is not a .aia file (it has no "format": "aia")');
  if (!Number.isInteger(file.version) || /** @type {number} */ (file.version) < 1) throw new Error('This .aia file has no valid version (a whole number from 1)');
  if (/** @type {number} */ (file.version) > AIA_VERSION) {
    throw new Error(`This .aia file is version ${file.version}, newer than this runtime reads (${AIA_VERSION}): use a newer runtime`);
  }
  const doc = file.document;
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.objects) || !doc.meta) throw new Error('This .aia file has no document');
  return { format: 'aia', version: file.version, document: doc, assets: file.assets && typeof file.assets === 'object' ? file.assets : {} };
}
