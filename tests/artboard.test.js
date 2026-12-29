// Every place an aia command takes is on the artboard, also in layers that are moved, turned, scaled, flipped or inside
// one that is; several layers and parts transform as one piece; and a part's points are read back as they are drawn.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';
import { createAia } from '../server/aia.js';
import { measure } from '../src/core/measure.js';
import { toSvg } from '../src/core/draw.js';

const schema = loadSchema();
/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let store;
/** @type {ReturnType<typeof createAia>} */
let aia;
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-artboard-'));
  store = createStore({ folder, schema });
  aia = createAia({ store, schema });
  await ok('new face');
});
afterEach(() => fs.rm(folder, { recursive: true, force: true }));

/** @param {string} text */
const ok = async (text) => {
  const result = await aia.run(text);
  assert.ok(result.ok, `${text} → ${result.text}`);
  return result.text;
};
const doc = async () => (await store.get('face', 'user')).document;
/** @param {string} id @param {number[]} box */
const boxIs = async (id, box) => {
  const at = /** @type {any} */ (measure(await doc(), [id])[0].box);
  const got = [at.x, at.y, at.width, at.height];
  assert.ok(got.every((v, i) => Math.abs(v - box[i]) < 0.06), `${id}: ${got} is not ${box}`);
};
/** A layer turned and flipped, inside a group moved and scaled. */
const turned = () => ok([
  'ops face [{"op":"create","type":"group","id":"g","props":{"x":60,"y":-20,"scaleX":2,"scaleY":0.5,"originX":10,"originY":10}},{"op":"create","type":"vector","id":"l","parent":"g","props":{"rotation":30,"scaleX":-1,"x":15,"originX":50,"originY":40}}]',
].join('\n'));

test('what is drawn, moved, added and copied lands where it says, in any layer', async () => {
  await turned();
  await ok('rect face l a --box 100,100,80,40 --names p,q,r,s');
  await boxIs('a', [100, 100, 80, 40]);
  await ok('path face l b --points "300,100! 400,100! 400,200! 300,200! Z 340,140! 360,140! 360,160! 340,160! Z"');
  await boxIs('b', [300, 100, 100, 100]);
  assert.match(await ok('at face 350,150'), /Nothing/); // the hole is there too
  await ok('path face l b --points "300,100! 410,100! 400,200! Z" --redraw');
  await boxIs('b', [300, 100, 110, 100]);
  await ok('move face a.p --to 90,90\nmove face a.q a.r --by 10,0');
  await boxIs('a', [90, 90, 100, 50]);
  assert.match(await ok('add-point face a --at 189,120 --name m'), /at 190(\.0\d)?, 120/);
  await ok('copy face b --id c --mirror 450');
  await boxIs('c', [490, 100, 110, 100]);
  await ok('rect face flat z --box 0,0,5,5\ncopy face b --id d --to flat --move 0,50');
  await boxIs('d', [300, 150, 110, 100]);
  await ok('transform face a --move 10,20');
  await boxIs('a', [100, 110, 100, 50]);
  await ok('transform face g --move 5,5\ntransform face l --move 0,10');
  await boxIs('a', [105, 125, 100, 50]);
  assert.match(await ok('fill face l --at 350,140 --fill #ff0000'), /follows b/);
});

test('bones go where they are said in a bone layer that is moved', async () => {
  await ok('bone face body\nops face [{"op":"set","target":"body","props":{"x":40,"y":10,"rotation":20,"originX":0,"originY":0}}]');
  assert.match(await ok('bone face body arm --from 100,100 --to 200,100'), /joint 100,100 → tip 200,100/);
  assert.match(await ok('bone face body hand --parent arm --to 200,160'), /joint 200,100 → tip 200,160/);
  assert.match(await ok('bone face body hand --from 220,100'), /joint 220,100 → tip 220,160[\s\S]*tip \(200,100\).*--to 220,100/);
});

test('several layers and parts go as one piece', async () => {
  await turned();
  await ok('rect face l a --box 100,100,80,40\nrect face m b --box 200,100,40,40\nrect face n c --box 300,300,10,10\nrect face n e --box 400,300,10,10');
  await ok('transform face l m c --move 10,-20');
  await boxIs('a', [110, 80, 80, 40]);
  await boxIs('b', [210, 80, 40, 40]);
  await boxIs('c', [310, 280, 10, 10]);
  await boxIs('e', [400, 300, 10, 10]);
  assert.equal((await store.history('face')).length, 3);
  await ok('transform face m n --rotate 90 --around 0,0');
  await boxIs('b', [-120, 210, 40, 40]);
  await boxIs('c', [-290, 310, 10, 10]);
  // A layer and what is in it: once.
  await ok('transform face m b --move 100,0');
  await boxIs('b', [-20, 210, 40, 40]);
  await ok('ops face [{"op":"set","target":"m","props":{"rotation":30}}]');
  assert.match((await aia.run('transform face m n --scale 2,1')).text, /m is turned.*skew/);
});

test('aia points gives an outline to draw again: the same drawing, on the artboard', async () => {
  await turned();
  await ok('path face l hair --points "200,120! 215,60 290,40! 258,75 260,120! Z 230,90 235,95 230,100 225,95 Z" --names a,,tip\npath face l line --points "10,10 50,40 90,10 120,60"\nellipse face m eye --box 100,100,60,30');
  const text = await ok('points face l');
  assert.match(text, /^l hair --points "200,120! 215,60 290,40! 258,75 260,120! Z 230,90 /);
  assert.match(text, /--names a,,tip/);
  assert.doesNotMatch(text, /--d/);
  const before = toSvg(await doc());
  await ok(text.split('\n').map((line) => `path face ${line} --redraw`).join('\n'));
  // Rounded to a tenth, so compared by its numbers.
  const numbers = (/** @type {string} */ svg) => (svg.match(/-?\d+\.?\d*/g) ?? []).map(Number);
  const [was, now] = [numbers(before), numbers(toSvg(await doc()))];
  assert.equal(now.length, was.length);
  assert.ok(now.every((n, i) => Math.abs(n - was[i]) < 0.3));
  // Curves shaped otherwise: the exact ones too.
  await ok('path face m odd --d "M0,0 C100,0 0,100 100,100 L0,100 Z"');
  assert.match(await ok('points face odd'), /changes up to [\d.]+ units; exactly as it is: --d "M/);
  assert.match((await aia.run('points face g')).text, /g is a group/);
});

test('a flipped layer stays flipped when it is turned with others, so its clips go on meaning the same', async () => {
  await ok('rect face arm a --box 100,100,80,40\nrect face m b --box 200,100,40,40\ntransform face arm --scale -1,1\ntransform face arm m --scale 1.1');
  const arm = /** @type {any} */ ((await doc()).objects.find((o) => o.id === 'arm'));
  assert.deepEqual([arm.rotation ?? 0, arm.scaleX, arm.scaleY], [0, -1.1, 1.1]);
});

test('the nearest place of a line, distances and centers are the ones seen on the artboard', async () => {
  await ok('rect face w a --box 0,0,30,300\nops face [{"op":"set","target":"w","props":{"scaleX":10,"originX":0,"originY":0}}]');
  assert.match(await ok('add-point face a --at 200,280'), /at 200, 300/);
  await ok('rect face s t --box 0,0,100,100 --names p,q,r,s\nops face [{"op":"set","target":"s","props":{"scaleX":0.1,"scaleY":0.1,"originX":0,"originY":0}}]');
  assert.match(await ok('path face s t --points "5,0! 10,0! 10,10! 0,10! Z" --redraw'), /t\.p is point 0, 5 from/);
  await ok('ops face [{"op":"create","type":"switch","id":"sw"}]\nrect face v1 x1 --box 0,400,100,100 --in sw\nrect face v2 x2 --box 500,400,100,100 --in sw\nswitch face sw v1\nrect face o y1 --box 0,400,100,100');
  assert.match(await ok('transform face sw o --rotate 10'), /around 50, 450/);
});

test('aia points says it when the points alone would lose the shape', async () => {
  await ok('rect face m tooth --box 10,10,3,3 --radius 1\npath face m near --d "M0,0 L100,0 L100.03,0.03 L50,80 Z"\nops face [{"op":"create","type":"path","id":"two","parent":"m","props":{"vertices":[{"x":0,"y":0},{"x":50,"y":0}]}}]');
  assert.match(await ok('points face tooth'), /changes up to .*--d "M/);
  assert.match(await ok('points face near'), /points alone cannot draw it; .*--d "M/);
  assert.match(await ok('points face two'), /cannot draw it/);
});
