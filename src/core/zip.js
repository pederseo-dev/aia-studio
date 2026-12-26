// Several files as one .zip, for an export that is more than one file (a sprite sheet and its JSON): the browser
// saves one file, and both keep the names that tie them. They are stored, not compressed (a PNG already is), with a
// fixed date, so the same files give the same zip.

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

/** The check a zip and a PNG carry of their bytes. @param {Uint8Array} bytes */
export const crc32 = (bytes) => (bytes.reduce((c, b) => (c >>> 8) ^ CRC[(c ^ b) & 255], 0xffffffff) ^ 0xffffffff) >>> 0;

/** Numbers as little-endian bytes. @param {...[value: number, size: 2 | 4]} fields */
const pack = (...fields) => fields.flatMap(([value, size]) => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255));

/** @param {{ name: string, data: string | Uint8Array }[]} files @returns {Uint8Array} */
export function zip(files) {
  const text = new TextEncoder();
  /** @type {Uint8Array[]} */
  const pieces = [];
  /** @type {Uint8Array[]} */
  const directory = [];
  let offset = 0;
  for (const file of files) {
    const name = text.encode(file.name);
    const data = typeof file.data === 'string' ? text.encode(file.data) : file.data;
    // Version 2.0, UTF-8 names, stored, 1980-01-01 00:00, the check, both sizes, the name's length, no extra.
    const about = pack([20, 2], [0x0800, 2], [0, 2], [0, 2], [0x21, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]);
    const local = Uint8Array.from([...pack([0x04034b50, 4]), ...about, ...name]);
    directory.push(Uint8Array.from([...pack([0x02014b50, 4], [20, 2]), ...about, ...pack([0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), ...name]));
    pieces.push(local, data);
    offset += local.length + data.length;
  }
  const size = directory.reduce((n, d) => n + d.length, 0);
  const end = Uint8Array.from(pack([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2]));
  const out = new Uint8Array(offset + size + end.length);
  let at = 0;
  for (const piece of [...pieces, ...directory, end]) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}
