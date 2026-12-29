// Documents and their history, over a files interface: the documents folder on disk in Node (server/store.js), the
// browser's IndexedDB in the web version (src/web/files.js). The paths are the same in both:
// <id>/document.json, its history <id>/history.jsonl, and the pictures of its image layers in <id>/assets/. An asset
// is never deleted while the document lives (an undo may bring back the layer that showed it), and the same bytes
// saved twice are one file.
//
// Every change is a batch of operations with its origin ("user" for the editor, "ai" for the AI) and its inverse.
// Undo and redo are per origin: each side undoes only its own batches, newest first, and a new batch of a side clears
// that side's redo. An undo that would take away or overwrite what the other side did after that step is refused,
// with the reason; `skip` then drops that step from the side's undo, so it can go on undoing older ones. The history
// is append-only (one JSON line per batch, undo or redo), so it is also the record of who did what.

import { findObject, idFromName, newDocument, subtree, treeOrder } from './document.js';
import { assetMime, assetName, freeAssetName, readImage, usedAssets } from './images.js';
import { ASSET_FILE } from './schema.js';
import { applyOps } from './operations.js';
import { settleBatch } from './settle.js';
import { withoutDrivers } from './clips.js';
import { PROJECT_FORMAT, PROJECT_VERSION, readProject } from './project.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./operations.js').Operation} Operation
 * @typedef {{ n: number, time: string, origin: string, kind: 'batch' | 'undo' | 'redo' | 'skip', of?: number,
 *   note?: string, ops: Operation[], inverse: Operation[] }} HistoryEntry
 * @typedef {{ document: Doc, canUndo: boolean, canRedo: boolean }} DocumentState
 * @typedef {{
 *   readText(path: string): Promise<string | null>,
 *   readBytes(path: string): Promise<Uint8Array | null>,
 *   write(path: string, data: string | Uint8Array): Promise<void>,
 *   append(path: string, text: string): Promise<void>,
 *   list(folder: string): Promise<{ name: string, folder: boolean }[]>,
 *   remove(folder: string): Promise<void>,
 * }} Files
 *   Paths use "/"; "" is the top. readText and readBytes give null for a file that is not there; write and append
 *   make the folders on the way; list gives [] for a folder that is not there; remove takes a folder and all inside.
 */

export class StoreError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** How many times a batch starts over when the document changes under it. */
const BATCH_TRIES = 4;

const ID = /^[a-z][a-z0-9_]*$/;

/** Base64 of some bytes, in Node and in the browser. @param {Uint8Array} bytes */
export function base64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** The bytes of a data URL in base64, or null. @param {string} url */
export function dataUrlBytes(url) {
  const match = /^data:[^;,]*;base64,([A-Za-z0-9+/=\s]*)$/.exec(url);
  if (!match) return null;
  try {
    const text = atob(match[1].replace(/\s/g, ''));
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** @param {Uint8Array} a @param {Uint8Array} b */
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * @param {{ files: Files, schema: import('./schema.js').Schema }} options
 */
export function createStore({ files, schema }) {
  /** @param {string} id */
  const dir = (id) => {
    if (!ID.test(id)) throw new StoreError(`"${id}" is not a document id`, 400);
    return id;
  };
  const documentFile = (/** @type {string} */ id) => `${dir(id)}/document.json`;
  const historyFile = (/** @type {string} */ id) => `${dir(id)}/history.jsonl`;
  const assetsDir = (/** @type {string} */ id) => `${dir(id)}/assets`;
  /** @param {string} id @param {string} name */
  const assetFile = (id, name) => {
    if (!ASSET_FILE.test(name)) throw new StoreError(`"${name}" is not an asset name`, 400);
    return `${assetsDir(id)}/${name}`;
  };

  /** @param {string} id @returns {Promise<Doc>} */
  async function read(id) {
    const text = await files.readText(documentFile(id));
    if (text === null) throw new StoreError(`There is no document "${id}"`, 404);
    // A document saved before decision 15 is read with its params' stops instead of clip drivers.
    return withoutDrivers(JSON.parse(text));
  }

  /** @param {string} id @returns {Promise<HistoryEntry[]>} */
  async function history(id) {
    const text = (await files.readText(historyFile(id))) ?? '';
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  }

  /**
   * What an origin can undo and redo right now, newest last. Both are entries whose `inverse` does the job: the
   * inverse of a batch (or a redo) undoes it, and the inverse of an undo redoes it exactly as it was (the same places
   * in the layer order, not only the same ops).
   * @param {HistoryEntry[]} entries @param {string} origin
   */
  function stacks(entries, origin) {
    /** @type {HistoryEntry[]} */ const done = [];
    /** @type {HistoryEntry[]} */ let undone = [];
    for (const entry of entries) {
      if (entry.origin !== origin) continue;
      if (entry.kind === 'batch') {
        done.push(entry);
        undone = [];
      } else if (entry.kind === 'undo') {
        done.pop();
        undone.push(entry);
      } else if (entry.kind === 'redo') {
        undone.pop();
        done.push(entry);
      } else if (entry.kind === 'skip') {
        done.pop();
      }
    }
    return { done, undone };
  }

  /** Who an origin is, in a message. @param {string} origin */
  const who = (origin) => (origin === 'user' ? 'the person' : origin === 'ai' ? 'the AI' : origin);

  /**
   * What the other sides did after step `n`: for each object, the properties they set, or '*' when they made,
   * deleted, moved or renamed it.
   * @param {HistoryEntry[]} entries @param {string} origin @param {number} n
   * @returns {Map<string, { keys: Set<string>, by: string }>}
   */
  function touchedSince(entries, origin, n) {
    /** @type {Map<string, { keys: Set<string>, by: string }>} */
    const touched = new Map();
    /** @param {unknown} id @param {string} key @param {string} by */
    const mark = (id, key, by) => {
      if (typeof id !== 'string') return;
      const entry = touched.get(id) ?? { keys: new Set(), by };
      entry.keys.add(key);
      touched.set(id, entry);
    };
    for (const entry of entries) {
      if (entry.n <= n || entry.origin === origin || entry.kind === 'skip') continue;
      for (const op of entry.ops) {
        if (op.op === 'set') for (const key of Object.keys(op.props ?? {})) mark(op.target, key, entry.origin);
        else if (op.op === 'create') mark(op.id, '*', entry.origin);
        else if (op.op === 'rename') {
          mark(op.target, '*', entry.origin);
          mark(op.id, '*', entry.origin);
        } else mark(op.target, '*', entry.origin);
      }
    }
    return touched;
  }

  /**
   * Why undoing a step would take away or overwrite what another side did after it, or null.
   * @param {Doc} document @param {HistoryEntry[]} entries @param {HistoryEntry} target @param {string} origin
   */
  function conflict(document, entries, target, origin) {
    const touched = touchedSince(entries, origin, target.n);
    if (!touched.size) return null;
    for (const op of target.inverse) {
      if (op.op === 'delete') {
        for (const o of subtree(document, op.target)) {
          const t = touched.get(o.id);
          if (t) return `it would delete ${o.id}, which ${who(t.by)} ${o.id === op.target ? 'changed' : 'made or changed inside it'} after that step`;
        }
      } else if (op.op === 'set') {
        const t = touched.get(op.target);
        const key = t && Object.keys(op.props ?? {}).find((k) => t.keys.has(k) || t.keys.has('*'));
        // A switch's active also changes by itself when a step takes away the layer it shows.
        const how = key === 'active' && findObject(document, op.target)?.type === 'switch' ? ' (picking another layer, or taking away the one it showed)' : '';
        if (t && key) return `it would overwrite ${op.target}.${key}, which ${who(t.by)} changed after that step${how}`;
      } else if (op.op === 'move' || op.op === 'rename') {
        const t = touched.get(op.target);
        if (t) return `it would ${op.op} ${op.target}, which ${who(t.by)} changed after that step`;
      }
    }
    return null;
  }

  /** @param {string} id @param {Doc} document @param {string} origin @returns {Promise<DocumentState>} */
  async function state(id, document, origin) {
    const { done, undone } = stacks(await history(id), origin);
    return { document, canUndo: done.length > 0, canRedo: undone.length > 0 };
  }

  /** @param {string} id @param {Doc} document @param {Omit<HistoryEntry, 'n' | 'time'>} entry */
  async function save(id, document, entry) {
    const n = (await history(id)).length + 1;
    await files.write(documentFile(id), `${JSON.stringify(document, null, 2)}\n`);
    await files.append(historyFile(id), `${JSON.stringify({ n, time: new Date().toISOString(), ...entry })}\n`);
  }

  // One change at a time per document, so two batches never read the same version.
  /** @type {Map<string, Promise<unknown>>} */
  const queues = new Map();
  /** @template T @param {string} id @param {() => Promise<T>} task @returns {Promise<T>} */
  function queued(id, task) {
    const run = (queues.get(id) ?? Promise.resolve()).then(task, task);
    queues.set(id, run.catch(() => {}));
    return run;
  }

  /** @param {Doc} document @param {Operation[]} ops */
  function settled(document, ops) {
    if (!Array.isArray(ops) || !ops.length) return ops;
    try {
      return settleBatch(document, ops, (d, o) => applyOps(schema, d, o, { checkPoints: false }).document);
    } catch (e) {
      throw new StoreError(e.message, 400);
    }
  }

  /** @param {Doc} document @param {Operation[]} ops */
  function apply(document, ops) {
    try {
      return applyOps(schema, document, ops);
    } catch (e) {
      throw new StoreError(e.message, 400);
    }
  }

  /**
   * A document from outside (a project file), checked against the schema by building it again with operations: the
   * meta, then each object in tree order. What it has that the schema refuses is refused, with the reason.
   * @param {Doc} doc @returns {Doc}
   */
  function checkedDocument(doc) {
    const objects = treeOrder(doc);
    if (objects.length !== doc.objects.length) throw new StoreError('The project file’s document has objects whose parent is not there', 400);
    /** @type {Operation[]} */
    const ops = [{ op: 'set', target: 'meta', props: doc.meta }];
    for (const { id, type, parent, ...props } of objects) ops.push({ op: 'create', type, id, parent, props });
    try {
      const { document } = applyOps(schema, newDocument(), ops);
      document.meta = { ...doc.meta, ...document.meta };
      return document;
    } catch (e) {
      throw new StoreError(`The project file’s document is not valid: ${e.message}`, 400);
    }
  }

  /** The bytes and MIME type of an asset. @param {string} id @param {string} name */
  async function readAsset(id, name) {
    const bytes = await files.readBytes(assetFile(id, name));
    if (!bytes) throw new StoreError(`${id} has no asset "${name}"`, 404);
    return { bytes, mime: /** @type {string} */ (assetMime(name)) };
  }

  /** The names of the document's asset files. @param {string} id @returns {Promise<string[]>} */
  async function assets(id) {
    await read(id);
    return (await files.list(assetsDir(id))).map((f) => f.name).filter((name) => ASSET_FILE.test(name)).sort();
  }

  /** A free id for a new document, from its name. @param {string} name */
  async function freeId(name) {
    const taken = new Set((await files.list('')).map((f) => f.name));
    return idFromName(name, (candidate) => taken.has(candidate));
  }

  /**
   * The pictures a document shows, as data URLs by name (for drawings that carry them inside: PNG, export).
   * Missing files are left out, so their layers draw nothing.
   * @param {string} id @param {Doc} document
   * @returns {Promise<Record<string, string>>}
   */
  async function assetUrls(id, document) {
    /** @type {Record<string, string>} */
    const urls = {};
    for (const name of usedAssets(document)) {
      const asset = await readAsset(id, name).catch(() => null);
      if (asset) urls[name] = `data:${asset.mime};base64,${base64(asset.bytes)}`;
    }
    return urls;
  }

  /**
   * Undoes the inverse of a step. When nobody else changed the document since, exactly; else settled as any batch.
   * @param {Doc} current @param {HistoryEntry[]} entries @param {HistoryEntry} target @param {string} origin
   */
  function reversed(current, entries, target, origin) {
    const alone = !entries.some((e) => e.n > target.n && (e.origin !== origin || e.kind === 'skip'));
    if (alone) {
      try {
        return { ops: target.inverse, ...applyOps(schema, current, target.inverse) };
      } catch {
        // Settled, below.
      }
    }
    try {
      const ops = settled(current, target.inverse);
      return { ops, ...apply(current, ops) };
    } catch (whole) {
      // A long step that renamed what it made: its inverse is settled one operation at a time, each on what the last left.
      try {
        /** @type {Operation[]} */
        const ops = [];
        let document = current;
        for (const op of target.inverse) {
          const ready = settled(document, [op]);
          document = applyOps(schema, document, ready, { checkPoints: false }).document;
          ops.push(...ready);
        }
        return { ops, ...apply(current, ops) };
      } catch {
        throw whole;
      }
    }
  }

  return {
    /** @returns {Promise<{ id: string, name: string }[]>} */
    async list() {
      const documents = [];
      for (const entry of await files.list('')) {
        if (!entry.folder || !ID.test(entry.name)) continue;
        const document = await read(entry.name).catch(() => null);
        if (document) documents.push({ id: entry.name, name: String(document.meta?.name ?? entry.name) });
      }
      return documents.sort((a, b) => a.name.localeCompare(b.name));
    },

    /**
     * @param {Record<string, unknown>} meta at least a name
     * @returns {Promise<{ id: string } & DocumentState>}
     */
    async create(meta) {
      const name = String(meta.name ?? '').trim() || 'Untitled';
      const id = await freeId(name);
      // Built through `set` so the meta is validated and keeps only what differs from the defaults.
      const { document } = apply(newDocument(), [{ op: 'set', target: 'meta', props: { ...meta, name } }]);
      document.meta = { name, ...document.meta };
      await files.write(documentFile(id), `${JSON.stringify(document, null, 2)}\n`);
      return { id, document, canUndo: false, canRedo: false };
    },

    /** The history of a document, oldest first. @param {string} id */
    history,

    /** @param {string} id @param {string} origin */
    async get(id, origin) {
      return state(id, await read(id), origin);
    },

    /** @param {string} id */
    async remove(id) {
      await read(id);
      await files.remove(dir(id));
    },

    /**
     * Applies a batch, settled first as for everyone (settleBatch in core/settle.js): a shared vertex given a place
     * moves the point it shares, deleting a shared point leaves the vertices that shared it where they were, and
     * a transformed layer keeps its origin.
     * @param {string} id @param {Operation[]} ops @param {{ origin: string, note?: string }} by
     */
    apply(id, ops, { origin, note }) {
      return queued(id, async () => {
        const current = await read(id);
        ops = settled(current, ops);
        const { document, inverse } = apply(current, ops);
        await save(id, document, { origin, kind: 'batch', ...(note ? { note } : {}), ops, inverse });
        return state(id, document, origin);
      });
    },

    /**
     * Several changes as one step, all or nothing: the task works on a copy in memory, through `get` and `apply` as if
     * they were the store's, and what it did is saved once, at its end. When it fails nothing is saved; when someone
     * else changed the document meanwhile, it runs again on the new one.
     * @template T
     * @param {string} id @param {{ origin: string, note?: () => string }} by note: asked when it is saved
     * @param {(staged: { get(id: string, origin: string): Promise<DocumentState>, apply(id: string, ops: Operation[], by: { origin: string, note?: string }): Promise<DocumentState> }) => Promise<T>} task
     * @returns {Promise<T>}
     */
    async batch(id, { origin, note }, task) {
      for (let tries = 0; tries < BATCH_TRIES; tries++) {
        const base = await read(id);
        let document = base;
        /** @type {Operation[]} */
        const ops = [];
        /** @type {Operation[]} */
        const inverse = [];
        const only = (/** @type {string} */ other) => {
          if (other !== id) throw new StoreError(`This step is on "${id}", not on "${other}"`, 400);
        };
        const result = await task({
          async get(other) {
            only(other);
            return { document, canUndo: false, canRedo: false };
          },
          async apply(other, more) {
            only(other);
            const ready = settled(document, more);
            const done = apply(document, ready);
            document = done.document;
            ops.push(...ready);
            inverse.unshift(...done.inverse);
            return { document, canUndo: false, canRedo: false };
          },
        });
        if (!ops.length || JSON.stringify(document) === JSON.stringify(base)) return result;
        const saved = await queued(id, async () => {
          if (JSON.stringify(await read(id)) !== JSON.stringify(base)) return false;
          await save(id, document, { origin, kind: 'batch', ...(note ? { note: note() } : {}), ops, inverse });
          return true;
        });
        if (saved) return result;
      }
      throw new StoreError('Nothing was changed: someone else is changing the document right now. Try again', 409);
    },

    /**
     * Saves a picture in the document's assets folder, named after its file, and gives its name and size. The same
     * bytes already there are not copied again (reused: true).
     * @param {string} id @param {string} original the file's own name @param {Uint8Array} bytes
     * @returns {Promise<{ src: string, format: string, naturalWidth: number, naturalHeight: number, reused: boolean }>}
     */
    async saveAsset(id, original, bytes) {
      await read(id);
      /** @type {import('./images.js').ImageInfo} */
      let info;
      try {
        info = readImage(bytes);
      } catch (e) {
        throw new StoreError(e.message, 400);
      }
      const name = assetName(original, info.format);
      const there = new Set(await assets(id));
      const same = /** @param {string} candidate */ async (candidate) => {
        if (!there.has(candidate)) return false;
        const saved = await files.readBytes(assetFile(id, candidate));
        return !!saved && sameBytes(saved, bytes);
      };
      // The same picture saved before, under its name or a numbered one, is reused.
      const stem = name.replace(/\.[a-z]+$/, '');
      const extension = name.slice(stem.length);
      for (const candidate of [name, ...[...there].filter((f) => f.startsWith(`${stem}_`) && f.endsWith(extension))]) {
        if (await same(candidate)) return { src: candidate, ...info, reused: true };
      }
      const src = freeAssetName(name, (candidate) => there.has(candidate));
      await files.write(assetFile(id, src), bytes);
      return { src, ...info, reused: false };
    },

    readAsset,
    assets,
    assetUrls,

    /**
     * The document as a project file (core/project.js): the document, its history and every asset file it has.
     * @param {string} id
     * @returns {Promise<import('./project.js').Project>}
     */
    async project(id) {
      const document = await read(id);
      /** @type {Record<string, string>} */
      const pictures = {};
      for (const name of await assets(id)) {
        const { bytes, mime } = await readAsset(id, name);
        pictures[name] = `data:${mime};base64,${base64(bytes)}`;
      }
      return { format: PROJECT_FORMAT, version: PROJECT_VERSION, id, document, history: await history(id), assets: pictures };
    },

    /**
     * Opens a project file as a new document: its id from the project's (or its name), a free one if that is taken.
     * Its history comes with it, so the undo of each side goes on as it was.
     * @param {unknown} value the project file, its JSON parsed
     * @returns {Promise<{ id: string } & DocumentState>}
     */
    async importProject(value) {
      let project;
      try {
        project = readProject(value);
      } catch (e) {
        throw new StoreError(e.message, 400);
      }
      /** @type {[string, Uint8Array][]} */
      const pictures = [];
      for (const [name, url] of Object.entries(project.assets)) {
        if (!ASSET_FILE.test(name)) throw new StoreError(`"${name}" is not an asset name`, 400);
        const bytes = dataUrlBytes(url);
        if (!bytes) throw new StoreError(`The asset ${name} is not a base64 data URL`, 400);
        pictures.push([name, bytes]);
      }
      const document = checkedDocument(withoutDrivers(project.document));
      const id = await freeId(ID.test(project.id ?? '') ? String(project.id) : String(document.meta.name ?? 'Untitled'));
      for (const [name, bytes] of pictures) await files.write(assetFile(id, name), bytes);
      if (project.history.length) await files.write(historyFile(id), project.history.map((e) => `${JSON.stringify(e)}\n`).join(''));
      await files.write(documentFile(id), `${JSON.stringify(document, null, 2)}\n`);
      return { id, ...(await state(id, document, 'user')) };
    },

    /**
     * Undoes the origin's last step, unless that would take away or overwrite what another side did after it.
     * With skip, that step is dropped from the origin's undo instead (nothing changes in the document).
     * @param {string} id @param {string} origin @param {{ skip?: boolean }} [options]
     */
    undo(id, origin, { skip = false } = {}) {
      return queued(id, async () => {
        const entries = await history(id);
        const target = stacks(entries, origin).done.at(-1);
        if (!target) throw new StoreError('Nothing to undo', 409);
        const current = await read(id);
        if (skip) {
          await save(id, current, { origin, kind: 'skip', of: target.n, ops: [], inverse: [] });
          return state(id, current, origin);
        }
        const step = `step #${target.n}${target.note ? ` (${target.note})` : ''}`;
        const refusal = (/** @type {string} */ why) =>
          new StoreError(`Cannot undo ${step}: ${why}. Skip it to undo older steps (aia undo --skip; in the editor, undo again).`, 409);
        const why = conflict(current, entries, target, origin);
        if (why) throw refusal(why);
        let result;
        try {
          result = reversed(current, entries, target, origin);
        } catch (e) {
          throw refusal(e.message);
        }
        await save(id, result.document, { origin, kind: 'undo', of: target.n, ops: result.ops, inverse: result.inverse });
        return state(id, result.document, origin);
      });
    },

    /** @param {string} id @param {string} origin */
    redo(id, origin) {
      return queued(id, async () => {
        const entries = await history(id);
        const target = stacks(entries, origin).undone.at(-1);
        if (!target) throw new StoreError('Nothing to redo', 409);
        const current = await read(id);
        let result;
        try {
          result = reversed(current, entries, target, origin);
        } catch (e) {
          throw new StoreError(`Cannot redo: ${e.message}`, 409);
        }
        await save(id, result.document, { origin, kind: 'redo', of: target.of, ops: result.ops, inverse: result.inverse });
        return state(id, result.document, origin);
      });
    },
  };
}
