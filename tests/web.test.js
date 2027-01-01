// The web version (decision 19): the store over the browser's key-value files, the project file that moves a document
// between the web and the desktop app, and the export tools each place has.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';
import { createAia } from '../server/aia.js';
import { svgToPng } from '../server/png.js';
import { createStore as createCoreStore } from '../src/core/store.js';
import { exportFile } from '../src/core/export.js';
import { readProject } from '../src/core/project.js';
import { kvFiles, memoryKv } from '../src/web/files.js';

const schema = loadSchema();
const redPng = () => new Uint8Array(svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="6"><rect width="8" height="6" fill="#ff0000"/></svg>', 8));
const box = (/** @type {string} */ id, x = 10) => ({ op: 'create', type: 'vector', id, props: { x } });

/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let disk;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-web-'));
  disk = createStore({ folder, schema });
});

afterEach(() => fs.rm(folder, { recursive: true, force: true }));

test('the store works the same over key-value files (the browser’s IndexedDB)', async () => {
  const web = createCoreStore({ files: kvFiles(memoryKv()), schema });
  const { id } = await web.create({ name: 'Robot Dog' });
  assert.equal(id, 'robot_dog');
  assert.equal((await web.create({ name: 'Robot Dog' })).id, 'robot_dog_2');
  await web.apply(id, [box('body')], { origin: 'user', note: 'Body' });
  await web.apply(id, [{ op: 'set', target: 'body', props: { x: 30 } }], { origin: 'user' });
  let state = await web.undo(id, 'user');
  assert.equal(state.document.objects[0].x, 10);
  state = await web.redo(id, 'user');
  assert.equal(state.document.objects[0].x, 30);
  assert.deepEqual((await web.history(id)).map((e) => e.kind), ['batch', 'batch', 'undo', 'redo']);

  const first = await web.saveAsset(id, 'Ref.png', redPng());
  assert.equal(first.src, 'ref.png');
  assert.equal((await web.saveAsset(id, 'ref.png', redPng())).reused, true);
  assert.deepEqual(await web.assets(id), ['ref.png']);
  assert.deepEqual((await web.readAsset(id, 'ref.png')).bytes, redPng());

  assert.deepEqual(await web.list(), [
    { id: 'robot_dog', name: 'Robot Dog' },
    { id: 'robot_dog_2', name: 'Robot Dog' },
  ]);
  await web.remove(id);
  assert.deepEqual((await web.list()).map((d) => d.id), ['robot_dog_2']);
  await assert.rejects(web.get(id, 'user'), /There is no document "robot_dog"/);
});

test('a project file carries the document, its history and its pictures, and undo goes on after it opens', async () => {
  const { id } = await disk.create({ name: 'Face' });
  const { src } = await disk.saveAsset(id, 'ref.png', redPng());
  await disk.apply(id, [{ op: 'create', type: 'image', id: 'ref', props: { src, width: 8, height: 6 } }], { origin: 'user', note: 'Image layer ref' });
  await disk.apply(id, [box('head')], { origin: 'ai' });
  await disk.apply(id, [{ op: 'set', target: 'head', props: { x: 50 } }], { origin: 'user' });

  const tools = { png: () => new Uint8Array(), tint: () => new Uint8Array(), film: () => Promise.reject(new Error('no')), runtime: () => '', voice: async () => new Uint8Array(), ears: async () => new Uint8Array(), videoFormats: [] };
  const file = await exportFile(disk, id, (await disk.get(id, 'user')).document, { format: 'project' }, tools);
  assert.equal(file.name, 'face.aiaproj');
  const project = readProject(JSON.parse(String(file.data)));
  assert.deepEqual(Object.keys(project.assets), ['ref.png']);
  assert.equal(project.history.length, 3);
  await assert.rejects(exportFile(disk, id, project.document, { format: 'project', ids: ['head'] }, tools), /whole document/);

  // Opened in the web version: the same document, the same pictures, and each side's undo as it was.
  const web = createCoreStore({ files: kvFiles(memoryKv()), schema });
  const opened = await web.importProject(project);
  assert.equal(opened.id, 'face');
  assert.deepEqual(opened.document, (await disk.get(id, 'user')).document);
  assert.equal(opened.canUndo, true);
  assert.deepEqual((await web.readAsset('face', 'ref.png')).bytes, redPng());
  assert.equal((await web.undo('face', 'user')).document.objects.find((o) => o.id === 'head')?.x, 10);
  assert.ok((await web.get('face', 'ai')).canUndo);

  // Opened again, it gets a free id.
  assert.equal((await web.importProject(project)).id, 'face_2');
});

test('a project file is checked before anything is saved', async () => {
  const web = createCoreStore({ files: kvFiles(memoryKv()), schema });
  const good = { format: 'aia-project', version: 1, id: 'x', document: { aia: 1, meta: { name: 'X' }, objects: [] }, history: [], assets: {} };
  await assert.rejects(web.importProject({ ...good, format: 'aia' }), /not an aia-studio project file/);
  await assert.rejects(web.importProject({ ...good, version: 9 }), /newer than this aia-studio reads/);
  await assert.rejects(web.importProject({ ...good, document: { ...good.document, objects: [{ id: 'a', type: 'vector', parent: null, x: 'far' }] } }), /document is not valid/);
  await assert.rejects(web.importProject({ ...good, document: { ...good.document, objects: [{ id: 'a', type: 'vector', parent: 'gone' }] } }), /parent is not there/);
  await assert.rejects(web.importProject({ ...good, history: [{ n: 2, origin: 'user', kind: 'batch', ops: [], inverse: [] }] }), /history is broken at step 1/);
  await assert.rejects(web.importProject({ ...good, assets: { '../x.png': 'data:image/png;base64,AA==' } }), /not an asset name/);
  await assert.rejects(web.importProject({ ...good, assets: { 'x.png': 'https://example.com/x.png' } }), /not a base64 data URL/);
  assert.deepEqual(await web.list(), []);
  assert.equal((await web.importProject(good)).id, 'x');
});

test('aia export --format project and aia import move a document, as the editor does', async () => {
  const aia = createAia({ store: disk, schema });
  await disk.create({ name: 'Pip' });
  await disk.apply('pip', [box('body')], { origin: 'ai' });
  const exported = await aia.run(['export', 'pip', '--format', 'project']);
  assert.ok(exported.ok, exported.text);
  assert.match(exported.text, /pip\.aiaproj: .* KB, the document with its history and pictures/);
  const file = path.join(folder, 'pip.aiaproj');
  await fs.writeFile(file, String(exported.file?.data));
  const imported = await aia.run(['import', file]);
  assert.ok(imported.ok, imported.text);
  assert.match(imported.text, /Opened .*pip\.aiaproj as pip_2 \(«Pip», 1 objects\)/);
  assert.ok((await disk.get('pip_2', 'ai')).canUndo);
  const missing = await aia.run(['import', path.join(folder, 'nope.aiaproj')]);
  assert.equal(missing.ok, false);
  assert.match(missing.text, /There is no file/);
});

test('a place without ffmpeg says where its missing videos are made', async () => {
  const { id } = await disk.create({ name: 'Clip' });
  await disk.apply(id, [{ op: 'create', type: 'clip', id: 'intro', props: { usage: 'scene' } }], { origin: 'user' });
  const tools = { png: () => new Uint8Array(), tint: () => new Uint8Array(), film: () => Promise.reject(new Error('not reached')), runtime: () => '', voice: async () => new Uint8Array(), ears: async () => new Uint8Array(), videoFormats: /** @type {any[]} */ (['webm']), noVideo: 'made by the desktop app' };
  const { document } = await disk.get(id, 'user');
  await assert.rejects(exportFile(disk, id, document, { format: 'mp4' }, tools), /made by the desktop app/);
  await assert.rejects(exportFile(disk, id, document, { format: 'webm' }, tools), /not reached/);
});
