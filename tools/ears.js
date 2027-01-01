// Makes public/voices/tinyasr.ears and tinyasr-2.ears, what a character hears with (decision 30 in docs/roadmap.md). They are in the
// repo, so this is only run to change them:
//
//   node tools/ears.js <folder>
//
// The folder has, from tinyasr (https://huggingface.co/TelegramMessenger/TinyASR, Apache 2.0), es.tzf.gz, its model of Spanish, English,
// Italian and Portuguese, and its engine built for the web: tinyasr.wasm, and tinyasr-relaxed.wasm for the browsers that have relaxed
// SIMD; and vad.onnx.gz, Silero VAD (MIT), that says when somebody is speaking.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { EARS_PARTS } from '../src/core/ears.js';
import { packVoice } from '../src/core/voicePack.js';

const folder = process.argv[2];
if (!folder) throw new Error('node tools/ears.js <folder with the ears’ files>');
const read = (/** @type {string} */ name) => fs.readFileSync(path.join(folder, name));
const OUT = new URL('../public/voices/', import.meta.url);

/** What goes in each file, as EARS_PARTS. @type {Record<string, Uint8Array>[]} */
const files = [
  { model: zlib.gunzipSync(read('es.tzf.gz')) },
  { vad: zlib.gunzipSync(read('vad.onnx.gz')), engine: read('tinyasr.wasm'), fast: read('tinyasr-relaxed.wasm'), licences: fs.readFileSync(new URL('NOTICE-ears.txt', OUT)) },
];
for (const [i, parts] of files.entries()) {
  const name = `tinyasr${EARS_PARTS[i]}.ears`;
  const data = await packVoice({}, parts);
  fs.writeFileSync(new URL(name, OUT), data);
  console.log(`${name}: ${(data.byteLength / 1e6).toFixed(2)} MB`);
}
