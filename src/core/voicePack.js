// A voice's file (public/voices/*.voice): its parts (a model, an engine, some recorded syllables) in one piece,
// compressed. The editor, the export and an exported component read the same file.
//
//   gzip( length of the header, 4 bytes | header: { "parts": [[name, size], …], … } as JSON | the parts, one after another )

/** @typedef {{ info: Record<string, any>, parts: Record<string, Uint8Array<ArrayBuffer>> }} VoicePack */

/** @param {Uint8Array} bytes @param {CompressionStream | DecompressionStream} through */
async function pass(bytes, through) {
  const stream = new Blob([/** @type {any} */ (bytes)]).stream().pipeThrough(/** @type {any} */ (through));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** @param {Record<string, unknown>} info @param {Record<string, Uint8Array>} parts @returns {Promise<Uint8Array>} */
export async function packVoice(info, parts) {
  const header = new TextEncoder().encode(JSON.stringify({ ...info, parts: Object.entries(parts).map(([name, part]) => [name, part.byteLength]) }));
  const blobs = [new Uint8Array(new Uint32Array([header.byteLength]).buffer), header, ...Object.values(parts)];
  return pass(new Uint8Array(await new Blob(/** @type {any} */ (blobs)).arrayBuffer()), new CompressionStream('gzip'));
}

/** @param {Uint8Array} bytes @returns {Promise<VoicePack>} */
export async function unpackVoice(bytes) {
  // A server may have undone the compression on its way (some do, by what the file is).
  const all = bytes[0] === 0x1f && bytes[1] === 0x8b ? await pass(bytes, new DecompressionStream('gzip')) : new Uint8Array(bytes);
  const size = all.byteLength > 4 ? new DataView(all.buffer).getUint32(0, true) : Infinity;
  if (4 + size > all.byteLength) throw new Error('This file is not whole, or aia-studio did not make it');
  /** @type {Record<string, any>} */
  let info;
  try {
    info = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + size)));
  } catch {
    throw new Error('This file is not whole, or aia-studio did not make it');
  }
  /** @type {VoicePack['parts']} */
  const parts = {};
  let at = 4 + size;
  // Each part a copy of its own: numbers of 2 or 4 bytes are read from a place that fits them.
  for (const [name, length] of info.parts) parts[name] = all.slice(at, (at += length));
  return { info, parts };
}

/** Bytes as text, to go inside a file of code. @param {Uint8Array} bytes */
export function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** @param {string} text */
export const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
