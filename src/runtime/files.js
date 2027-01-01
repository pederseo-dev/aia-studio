// The files an exported component has beside it (its voice's): brought once, saying how much of them has come.

import { fromBase64 } from '../core/voicePack.js';

/**
 * Where the files are: inside the component, in base64, or beside it. Each one's address is written whole in the component, as a bundler
 * (Vite, webpack) finds, copies and renames only what it can read there. bytes: what they weigh together.
 * @typedef {{ data: string[] } | { urls: (() => string | URL)[], bytes: number }} Source
 * @typedef {string | URL | (string | URL)[]} Given the app's own place for them: the first one's, with the others next to it, or each one's
 * @typedef {{ key: string, bytes: number, readonly come: number, bring(index: number): Promise<Uint8Array>, watch(tell: () => void): () => void }} Files
 */

/** Where another file is, by the first one's place: hero.voice, hero-2.voice. @param {string | URL} first @param {string} part what its name ends with */
export const partAt = (first, part) => String(first).replace(/(\.[a-z]+)?([?#].*)?$/, (_, end = '', rest = '') => `${part}${end}${rest}`);

/**
 * @param {Source} source @param {Given} [given]
 * @param {string} [option] the option an app says their place with
 * @returns {Files}
 */
export function filesOf(source, given, option = 'voice') {
  const inside = 'data' in source;
  const list = Array.isArray(given) ? given : undefined;
  /** @param {number} i */
  const place = (i) => list?.[i] ?? (given !== undefined && !list ? partAt(/** @type {string | URL} */ (given), i ? `-${i + 1}` : '') : inside ? '' : source.urls[i]());
  const count = inside ? source.data.length : source.urls.length;
  if (list && list.length !== count) throw new Error(`{ ${option}: […] } takes the address of each of its ${count} files, in order`);
  const local = inside && given === undefined;
  const bytes = inside ? source.data.reduce((sum, text) => sum + text.length * 0.75, 0) : source.bytes;
  /** What has come of each one. @type {number[]} */
  const come = Array(count).fill(0);
  /** @type {Set<() => void>} */
  const watching = new Set();
  const came = (/** @type {number} */ i, /** @type {number} */ size) => {
    come[i] = size;
    for (const tell of watching) tell();
  };
  return {
    key: local ? '' : Array.from({ length: count }, (_, i) => String(place(i))).join(' '),
    bytes,
    get come() {
      return Math.min(bytes, come.reduce((sum, size) => sum + size, 0));
    },
    async bring(i) {
      if (local) {
        const made = fromBase64(/** @type {{ data: string[] }} */ (source).data[i]);
        came(i, made.byteLength);
        return made;
      }
      const url = place(i);
      const response = await fetch(url).catch(() => null);
      // Some servers answer their own page for a file they do not have.
      if (!response?.ok || response.headers?.get('content-type')?.startsWith('text/html')) throw Object.assign(new Error(`its file is not at ${url} (it goes beside the component, or say where with { ${option}: url }${count > 1 ? `, or { ${option}: [url, url2] } if they are not next to each other` : ''})`), { code: 'no-file' });
      const reader = response.body?.getReader();
      if (!reader) return new Uint8Array(await response.arrayBuffer());
      /** @type {Uint8Array<ArrayBuffer>[]} */
      const pieces = [];
      for (let size = 0; ; ) {
        const { done, value } = await reader.read();
        if (done) break;
        pieces.push(value);
        came(i, (size += value.byteLength));
      }
      return new Uint8Array(await new Blob(pieces).arrayBuffer());
    },
    watch(tell) {
      watching.add(tell);
      return () => watching.delete(tell);
    },
  };
}

/**
 * Gets things ready, saying from 0 to 1 how much of their files has come.
 * @param {{ files: Files, prepare: () => Promise<unknown> }[]} things @param {(share: number) => void} [onProgress]
 */
export async function loadAll(things, onProgress = () => {}) {
  const total = things.reduce((sum, { files }) => sum + files.bytes, 0);
  const tell = () => onProgress(total ? Math.min(1, things.reduce((sum, { files }) => sum + files.come, 0) / total) : 1);
  const leave = things.map(({ files }) => files.watch(tell));
  try {
    await Promise.all(things.map(({ prepare }) => prepare()));
    onProgress(1);
  } finally {
    for (const stop of leave) stop();
  }
}
