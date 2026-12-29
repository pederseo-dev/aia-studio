#!/usr/bin/env node
// The `aia` CLI: the command language for agents with a terminal (Claude Code, Cursor, Codex). It works on the
// documents folder directly, so the app does not need to be open; when it is, the editor shows the changes live.
//   aia help · aia guide start · aia ops <doc> '<batch>' · aia render <doc> …
// `aia ops <doc> -` reads the batch from stdin; `aia run <file>` and `aia run -` run several commands, one on each line. `aia render` and `aia export` write to --out, or to the temp folder.
// --documents <folder> or AIA_DOCUMENTS choose the folder (as for the app).

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAia } from '../server/aia.js';
import { resolveDocumentsFolder } from '../server/folder.js';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';

const argv = process.argv.slice(2);
const at = argv.indexOf('--documents');
const folder = resolveDocumentsFolder();
if (at >= 0) argv.splice(at, 2);
await fs.mkdir(folder, { recursive: true });

// A batch on stdin: aia ops <doc> - (handy for long batches).
const dash = argv.indexOf('-');
/** @type {string | null} the commands of `aia run -` */
let lines = null;
if ((argv[0] === 'ops' || argv[0] === 'run') && dash > 0) {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
  if (argv[0] === 'run') lines = input;
  else argv[dash] = input;
}

const aia = createAia({ store: createStore({ folder, schema: loadSchema() }), schema: loadSchema() });
const outAt = argv.indexOf('--out');
// export reads it too: a sprite sheet's JSON names its PNG.
const out = outAt >= 0 ? (argv[0] === 'export' ? argv[outAt + 1] : argv.splice(outAt, 2)[1]) : undefined;
const result = await (lines === null ? aia.run(argv) : aia.runLines(lines));

const wanted = result.file?.name ?? (result.image ? result.name ?? 'render.png' : '');
if (out && path.extname(out) && wanted && path.extname(out).toLowerCase() !== path.extname(wanted).toLowerCase()) {
  process.stderr.write(`--out ends in ${path.extname(out)}, but this is a ${path.extname(wanted)} file (${wanted}): nothing was written\n`);
  process.exit(1);
}
if (result.files) {
  // Files that go together (a sprite sheet and its JSON), under their own names: in --out's folder, or a temp one.
  const to = out ? path.dirname(path.resolve(out)) : path.join(os.tmpdir(), `aia-${path.parse(result.files[0].name).name}`);
  await fs.mkdir(to, { recursive: true });
  for (const file of result.files) await fs.writeFile(path.join(to, file.name), file.data);
  process.stdout.write(`${result.text}\nSaved to ${result.files.map((f) => path.join(to, f.name)).join(' and ')}\n`);
} else if (result.file) {
  const file = path.resolve(out ?? path.join(os.tmpdir(), `aia-${result.file.name}`));
  await fs.writeFile(file, result.file.data);
  process.stdout.write(`${result.text}\nSaved to ${file}\n`);
} else if (result.image) {
  const file = path.resolve(out ?? path.join(os.tmpdir(), `aia-${result.name ?? 'render.png'}`));
  await fs.writeFile(file, result.image);
  process.stdout.write(`${result.text}\nSaved to ${file}\n`);
} else {
  (result.ok ? process.stdout : process.stderr).write(`${result.text}\n`);
}
process.exitCode = result.ok ? 0 : 1;
