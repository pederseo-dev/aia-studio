// Several aia commands in one call (decision 24): how the text is read, all or nothing, one step to undo, and its answer.
// Also the pictures that crashed resvg: a cut or see-through layer far out of the region.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';
import { createAia } from '../server/aia.js';
import { commandsIn } from '../server/aia/batch.js';

const schema = loadSchema();
/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let store;
/** @type {ReturnType<typeof createAia>} */
let aia;
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-batch-'));
  store = createStore({ folder, schema });
  aia = createAia({ store, schema });
  await ok('new face --width 400 --height 400');
});
afterEach(() => fs.rm(folder, { recursive: true, force: true }));

/** @param {string} text */
const ok = async (text) => {
  const result = await aia.run(text);
  assert.ok(result.ok, `${text} → ${result.text}`);
  return result;
};
/** @param {string} text */
const no = async (text) => {
  const before = await store.get('face', 'user');
  const steps = (await store.history('face')).length;
  const result = await aia.run(text);
  assert.ok(!result.ok, `it was not refused: ${text}`);
  assert.deepEqual((await store.get('face', 'user')).document, before.document);
  assert.equal((await store.history('face')).length, steps);
  return result.text;
};
const ids = async () => (await store.get('face', 'user')).document.objects.map((o) => o.id);

test('the text is read as commands: one a line, empty lines and comments skipped, and what goes on', () => {
  assert.deepEqual(commandsIn('  \r\n# a note, with "a quote\r\nbounds face\r\n\r\nrender face\r\n'), [{ line: 3, text: 'bounds face' }, { line: 5, text: 'render face' }]);
  assert.deepEqual(commandsIn('path face a b\n  --points "1,1\n2,2"\n  --fill #fff\nshow face'), [
    { line: 1, text: 'path face a b\n  --points "1,1\n2,2"\n  --fill #fff' },
    { line: 5, text: 'show face' },
  ]);
  const json = 'ops face [\n  { "op": "delete", "target": "a]" }\n]';
  assert.deepEqual(commandsIn(`${json}\nshow face`), [{ line: 1, text: json }, { line: 4, text: 'show face' }]);
  assert.deepEqual(commandsIn('ops face\n[{"a":1}]\npath face a b --points\n"1,1 2,2"').map((c) => c.line), [1, 3]);
  assert.deepEqual(commandsIn(''), []);
});

test('several commands are one step, each seeing the ones before, and end in the picture', async () => {
  const { text, image } = await ok('aia rect face head skull --box 100,100,100,100\nellipse face head nose --box 140,140,20,20\nstyle face skull --fill #112233\nbounds face nose\nrender face --width 200');
  assert.ok(image);
  assert.match(text, /3 commands on face as one step \(rect, ellipse, style\)/);
  assert.match(text, /created: head, skull, nose/);
  assert.match(text, /Line 4, bounds: .*\n.*140,140,20,20/);
  assert.match(text, /200 × 200 px/);
  const steps = await store.history('face');
  assert.equal(steps.length, 1);
  assert.equal(steps[0].note, '3 commands: rect, ellipse, style');
  const after = (await store.get('face', 'ai')).document;
  await ok('undo face');
  assert.deepEqual(await ids(), []);
  await ok('redo face');
  assert.deepEqual((await store.get('face', 'ai')).document, after);
});

test('undo of a long step gives back the document exactly', async () => {
  await ok('rect face head skull --box 100,100,100,100 --names a,b,c,d\nrect face head hat --box 100,50,100,50 --names a,b,c,d\nweld face hat.d skull.a\ntransform face head --rotate 30');
  const before = (await store.get('face', 'ai')).document;
  await ok('move face skull.a --by 20,5\ndelete-point face skull.b\norder face hat --down\nrename face skull bone\ntransform face head --move 5,5\nellipse face head nose --box 1,1,9,9\nmove face bone.a --by 3,3');
  await ok('undo face');
  assert.deepEqual((await store.get('face', 'ai')).document, before);
});

test('if a line fails nothing changes, and the error says which and why', async () => {
  assert.match(await no('rect face head skull --box 1,1,50,50\n\nstyle face nope --fill #ffffff'), /^Nothing was changed\.\nLine 3 \(style face nope.*no part "nope"/);
  // What is badly written is said all at once, before running anything.
  const wrong = await no('rect face head skull --boxx 1\nflip face\nundo face\nrect other a b --box 1,1,2,2');
  assert.match(wrong, /Line 1 .*--boxx/);
  assert.match(wrong, /Line 2 .*no command "flip"/);
  assert.match(wrong, /Line 3 .*undo does not go/);
});

test('the answer says renames, order and the artboard, and the note of ops goes to the history', async () => {
  await ok('rect face head a --box 1,1,50,50\nrect face head b --box 1,1,50,50');
  const { text } = await ok('rename face a skull\norder face b --down\nops face --note "Wider" [{"op":"set","target":"meta","props":{"width":900}}]');
  assert.match(text, /renamed: a → skull; changed: meta; moved in the order: b\./);
  assert.match(String((await store.history('face')).at(-1)?.note), /Wider/);
  const steps = (await store.history('face')).length;
  await ok('style face b --fill #00ff00\nstyle face b --fill #00ff00');
  await ok('style face b --fill #00ff00\nstyle face b --fill #00ff00');
  assert.equal((await store.history('face')).length, steps + 1);
});

test('undo of a step that made and renamed a part leaves in place what the person welded to it', async () => {
  await ok('rect face head z --box 200,200,50,50 --names e,f,g,h');
  await ok('rect face head u --box 1,1,50,50 --names p,q,r,s\nrename face u w');
  const z = /** @type {any} */ ((await store.get('face', 'user')).document.objects.find((o) => o.id === 'z'));
  await store.apply('face', [{ op: 'set', target: 'z', props: { vertices: [{ ref: 'w.p' }, ...z.vertices.slice(1)] } }], { origin: 'user' });
  await ok('undo face');
  const after = /** @type {any} */ ((await store.get('face', 'user')).document.objects.find((o) => o.id === 'z'));
  assert.deepEqual({ x: after.vertices[0].x, y: after.vertices[0].y, ref: after.vertices[0].ref }, { x: 1, y: 1, ref: undefined });
});

test('every wrong line is said, apart the ones that may fail only because of another', async () => {
  await ok('rect face head skull --box 1,1,50,50');
  const text = await no('path face head tuft --points "1,1 2"\nstyle face tuft --fill #ffffff\nstyle face skull --fill #00ff00\nstyle face nope --fill #ffffff\nrender face');
  assert.match(text, /2 lines are wrong/);
  assert.match(text, /Line 1 [\s\S]*not a point.*\nLine 4 .*no part "nope"/);
  assert.match(text, /maybe only because of the above:\nLine 2 .*no part "tuft"$/);
  // Named by the failed one itself, or changed by it; and not hidden when the only thing in common is a place.
  assert.match(await no('copy face skull --move x,1\nstyle face skull_2 --fill none'), /because of the above:\nLine 2/);
  assert.match(await no('move face nope.0 --to 100,100\nmove face nada.0 --to 100,20'), /2 lines are wrong/);
});

test('what cannot be undone, gives files or is on another document is refused inside', async () => {
  for (const line of ['new other', 'delete face --yes', 'import x.aiaproj', 'image face x.png', 'export face --format svg', 'undo face', 'redo face', 'run x']) {
    assert.match(await no(`rect face head skull --box 1,1,50,50\n${line}`), /does not go with other commands/, line);
  }
  await ok('new other');
  assert.match(await no('rect face head skull --box 1,1,50,50\nrect other a b --box 1,1,2,2'), /one document/);
  assert.match(await no('render face\nrect face head skull --box 1,1,50,50'), /render goes last/);
});

test('with many lines the answer stays short, and says what needs a look', async () => {
  const lines = Array.from({ length: 100 }, (_, i) => `rect face head p${i} --box ${i},${i},20,20`);
  assert.ok((await ok(lines.join('\n'))).text.length < 700);
  await ok('rect face face_l jaw --box 10,10,100,100 --names a,b,c,d');
  const { text } = await ok('path face face_l jaw --points "300,300 320,300 310,320 Z" --redraw\nrect face head extra --box 1,1,5,5');
  assert.match(text, /To look at:\n {2}line 1: jaw drawn again lost: .*jaw\.a/);
});

test('the person changing the document meanwhile is kept: the batch runs again', async () => {
  let raced = false;
  const racing = { ...store, batch: (/** @type {any} */ id, /** @type {any} */ by, /** @type {any} */ task) => store.batch(id, by, async (staged) => {
    const result = await task(staged);
    if (!raced) await store.apply('face', [{ op: 'create', type: 'group', id: 'mine' }], { origin: 'user' });
    raced = true;
    return result;
  }) };
  const result = await createAia({ store: /** @type {any} */ (racing), schema }).run('rect face head a --box 1,1,5,5\nrect face head b --box 1,1,5,5');
  assert.ok(result.ok, result.text);
  assert.deepEqual((await ids()).sort(), ['a', 'b', 'head', 'mine']);
});

test('aia run takes the lines of a file or of stdin', async () => {
  const file = path.join(folder, 'lines.txt');
  await fs.writeFile(file, '\uFEFFrect face head a --box 1,1,5,5\nrect face head b --box 1,1,5,5\n');
  await ok(`run "${file.replaceAll('\\', '/')}"`);
  assert.match(await no('run nope.txt'), /Cannot read/);
  const cli = (/** @type {string} */ input) => spawnSync(process.execPath, ['bin/aia.js', '--documents', folder, 'run', '-'], { input, encoding: 'utf8' });
  assert.equal(cli('rect face head c --box 1,1,5,5').status, 0);
  const failed = cli('rect face head d --box 1,1,5,5\nnope');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Line 2/);
  assert.deepEqual(await ids(), ['head', 'a', 'b', 'c']);
});

test('a cut or see-through layer far out of the picture does not end the process (render, png, sprites)', async () => {
  await ok([
    'ops face [{"op":"create","type":"mask","id":"eye"}]',
    'ellipse face white w --box 3000,100,50,50 --in eye',
    'ellipse face pupil p --box 3010,110,30,60 --in eye',
    'rect face shade s --box 3000,300,50,50',
    'rect face shade s2 --box 3010,300,50,50',
    'ops face [{"op":"set","target":"shade","props":{"opacity":0.5}}]',
    'rect face near n --box 100,100,50,50',
    'ops face [{"op":"create","type":"group","id":"g","props":{"opacity":0.5}}]',
    'rect face glow gl --box 3000,100,50,50 --in g --stroke none --fill-opacity 0',
    // A shape in two pieces, the far one see-through and over the near one's line.
    'ops face [{"op":"create","type":"mask","id":"two"},{"op":"create","type":"vector","id":"lids","parent":"two","props":{"opacity":0.6}}]',
    'rect face lids low --box 100,300,60,40',
    'rect face lids lid --box 1400,300,60,40',
    'ellipse face irises iris --box 110,305,20,20 --in two',
  ].join('\n'));
  // In a process of its own: resvg would end this one.
  const cli = (/** @type {string[]} */ ...words) => spawnSync(process.execPath, ['bin/aia.js', '--documents', folder, ...words, '--out', path.join(folder, 'o.png')], { encoding: 'utf8' });
  for (const words of [['render', 'face'], ['render', 'face', '--crop', '90,90,80,80'], ['export', 'face', '--format', 'png'], ['render', 'face', '--crop', 'eye'], ['render', 'face', '--crop', 'iris']]) {
    const { status, stderr } = cli(...words);
    assert.equal(status, 0, `${words.join(' ')}: ${stderr}`);
  }
});

test('render says when the width asked for is over its limit', async () => {
  assert.match((await ok('render face --width 3000')).text, /2000 × 2000 px.*--width 3000 would go over the limit, 2000 px/);
  assert.doesNotMatch((await ok('render face --width 300')).text, /limit/);
});
