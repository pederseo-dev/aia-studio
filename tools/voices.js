// Makes public/voices/*.voice, the voices the editor and the exported components speak with. They are in the repo, so this is
// only run to change them:
//
//   node tools/voices.js <folder>
//
// The folder has, from https://huggingface.co/KittenML/kitten-tts-2-nano (Apache 2.0): kitten_tts_2_nano_es_int4.onnx, vocab.json
// and voices_es.npz; from the npm package onnxruntime-web 1.31.1 (MIT): ort.wasm.bundle.min.mjs and
// ort-wasm-simd-threaded.wasm; and bank.json, the babble's syllables, said once by that same voice (sofia's timbre, elena's
// manner): { names, sizes, data: 16-bit samples in base64 }.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { SPEAKERS } from '../src/core/normalVoice.js';
import { packVoice } from '../src/core/voicePack.js';

const folder = process.argv[2];
if (!folder) throw new Error('node tools/voices.js <folder with the voice’s files>');
const read = (/** @type {string} */ name) => fs.readFileSync(path.join(folder, name));
const OUT = new URL('../public/voices/', import.meta.url);

/** The arrays of numbers of a .npz (a zip of .npy files), as bytes. @param {Buffer} zip */
function arraysOf(zip) {
  /** @type {Record<string, Buffer>} */
  const out = {};
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const [size, nameSize, start] = [zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    const raw = zip.subarray(from, from + size);
    const npy = zip.readUInt16LE(at + 10) === 8 ? zlib.inflateRawSync(raw) : raw;
    out[zip.toString('utf8', at + 46, at + 46 + nameSize).replace('.npy', '')] = npy.subarray(10 + npy.readUInt16LE(8));
    at += 46 + nameSize + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return out;
}

const licences = fs.readFileSync(new URL('NOTICE.txt', OUT));
const styles = arraysOf(read('voices_es.npz'));
const bank = JSON.parse(read('bank.json').toString());
for (const [name, info, parts] of /** @type {[string, Record<string, unknown>, Record<string, Uint8Array>][]} */ ([
  ['normal', { vocabulary: JSON.parse(read('vocab.json').toString()) }, {
    model: read('kitten_tts_2_nano_es_int4.onnx'),
    styles: Buffer.concat(SPEAKERS.map((speaker) => styles[speaker])),
    engine: read('ort.wasm.bundle.min.mjs'),
    wasm: read('ort-wasm-simd-threaded.wasm'),
    licences,
  }],
  ['babble', { syllables: bank.names.map((/** @type {string} */ n, /** @type {number} */ i) => [n, bank.sizes[i]]) }, { sound: Buffer.from(bank.data, 'base64'), licences }],
])) {
  const data = await packVoice(info, parts);
  fs.writeFileSync(new URL(`${name}.voice`, OUT), data);
  console.log(`${name}.voice: ${(data.byteLength / 1e6).toFixed(2)} MB`);
}
