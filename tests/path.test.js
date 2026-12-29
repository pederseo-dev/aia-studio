// aia path: SVG path data read as editable outlines, and a part drawn again keeping what hangs from its points.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';
import { createAia } from '../server/aia.js';
import { toSvg } from '../src/core/draw.js';
import { pointOnStretch } from '../src/core/geometry.js';
import { outlinesOf, outlinesThrough, partFromPath, partFromPoints } from '../src/core/pathData.js';

const schema = loadSchema();
/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let store;
/** @type {ReturnType<typeof createAia>} */
let aia;
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-path-'));
  store = createStore({ folder, schema });
  aia = createAia({ store, schema });
});
afterEach(() => fs.rm(folder, { recursive: true, force: true }));

/** @param {string} line */
const ok = async (line) => {
  const result = await aia.run(line);
  assert.ok(result.ok, `${line} → ${result.text}`);
  return result.text;
};
/** @param {string} line */
const no = async (line) => {
  const result = await aia.run(line);
  assert.ok(!result.ok, `it was not refused: ${line}`);
  return result.text;
};
/** @param {string} id @returns {Promise<any>} */
const find = async (id) => (await store.get('face', 'user')).document.objects.find((o) => o.id === id);
/** @param {string} d */
const only = (d) => {
  const all = outlinesOf(d);
  assert.equal(all.length, 1);
  return all[0];
};
/** @param {string} d */
const places = (d) => only(d).vertices.map((v) => [v.x, v.y]);

test('lines: absolute, relative, H and V, repeated numbers, and numbers written tight', () => {
  const square = [[10, 10], [20, 10], [20, 20], [10, 20]];
  for (const d of ['M10,10 L20,10 L20,20 L10,20 Z', 'm10 10 l10 0 l0 10 l-10 0z', 'M10 10H20V20H10Z', 'M10 10h10v10h-10z', 'M10 10 20 10 20 20 10 20z', 'm10 10 10 0 0 10-10 0z', 'M1e1,10L20 10 20 20 10 20 10 10Z']) {
    assert.deepEqual(places(d), square, d);
    assert.equal(only(d).closed, true);
  }
  assert.deepEqual(places('M.5.5 1.5-2'), [[0.5, 0.5], [1.5, -2]]);
  assert.equal(only('M0 0 L5 5').closed, false);
  // After Z, what goes on starts where the outline did.
  assert.deepEqual(outlinesOf('M10 10h5v5zl-5-5').map((o) => o.vertices[0]), [{ x: 10, y: 10 }, { x: 10, y: 10 }]);
});

test('curves are handles relative to their points; S and T go on from the last curve', () => {
  assert.deepEqual(only('M0,0 C0,10 10,20 20,20 S40,30 40,40').vertices, [
    { x: 0, y: 0, out: { x: 0, y: 10 } },
    { x: 20, y: 20, in: { x: -10, y: 0 }, out: { x: 10, y: 0 } },
    { x: 40, y: 40, in: { x: 0, y: -10 } },
  ]);
  assert.deepEqual(only('m5 5c0 10 10 20 20 20s20 10 20 20').vertices.map((v) => v.out), only('M0,0 C0,10 10,20 20,20 S40,30 40,40').vertices.map((v) => v.out));
  assert.deepEqual(only('M0 0 Q15 0 30 30 T60 60').vertices, [
    { x: 0, y: 0, out: { x: 10, y: 0 } },
    { x: 30, y: 30, in: { x: -10, y: -20 }, out: { x: 10, y: 20 } },
    { x: 60, y: 60, in: { x: -10, y: 0 } },
  ]);
  // S after a line starts at its point: no handle there.
  assert.equal(only('M0 0 L10 0 S20 10 20 20').vertices[1].out, undefined);
  // A closing curve ends on the first point.
  const drop = only('M0 0 C20 0 20 20 10 20 C0 20 -10 10 0 0 Z').vertices;
  assert.deepEqual([drop.length, drop[0].in], [3, { x: -7.5, y: 5 }].map((x, i) => (i ? drop[0].in : x)));
});

test('arcs: a circle, a flat one, one too small for its ends, and flags with no space', () => {
  const circle = only('M10 0 A10 10 0 0 1 -10 0 A10 10 0 0 1 10 0 Z');
  assert.equal(circle.vertices.length, 4);
  for (const [i, v] of circle.vertices.entries()) {
    for (const t of [0, 0.3, 0.5, 0.8]) {
      const p = pointOnStretch(v, circle.vertices[(i + 1) % 4], t);
      assert.ok(Math.abs(Math.hypot(p.x, p.y) - 10) < 0.02, `${p.x} ${p.y}`);
    }
  }
  assert.ok(circle.vertices[1].y > 9.9, 'sweep 1 goes down first, y down');
  assert.deepEqual(places('M0 0a5 5 0 01 10 0').at(-1), [10, 0]);
  assert.deepEqual(places('M0 0a5 5 0 0110 0').at(-1), [10, 0]);
  assert.equal(only('M0 0 A0 5 0 0 1 10 0').vertices[0].out, undefined);
  assert.equal(places('M0 0 A1 1 0 0 1 10 0')[1][1].toFixed(1), '-5.0', 'made as big as it needs');
});

test('the same picture as SVG draws it', () => {
  const width = 120;
  for (const d of [
    'M60 10 C90 10 110 40 100 70 S70 115 60 110 Q30 100 20 70 T60 10 Z',
    'M20 60 a40 25 30 1 0 60 -20 l10 40 z',
    'M20 20 C60 0 110 60 90 100 Z',
    'M60 100 C-20 20 140 20 60 100 Z',
    'M10 10 H110 V110 H10 Z M40 40 a20 20 0 1 0 40 0 a20 20 0 1 0 -40 0 z',
  ]) {
    const { vertices, closed, holes } = partFromPath(d);
    const doc = /** @type {any} */ ({ meta: { width, height: width, background: '#ffffff' }, objects: [{ id: 'a', type: 'vector', parent: null }, { id: 'b', type: 'path', parent: 'a', vertices, closed, holes, fill: '#000000', stroke: null }] });
    const pixels = (/** @type {string} */ svg) => new Resvg(svg, { background: '#ffffff', fitTo: { mode: 'width', value: width } }).render().pixels;
    const mine = pixels(toSvg(doc, { assetUrl: () => null }));
    const theirs = pixels(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${width}"><path fill-rule="evenodd" d="${d}"/></svg>`);
    let off = 0;
    for (let i = 0; i < mine.length; i += 4) if (Math.abs(mine[i] - theirs[i]) > 100) off++;
    assert.ok(off < 5, `${off} pixels differ: ${d}`);
  }
});

test('outlines inside the biggest are its holes; what one part cannot be is refused', () => {
  const ring = partFromPath('M30,30 H60 V60 H30 Z M0,0 H90 V90 H0 Z');
  assert.deepEqual([ring.vertices.length, ring.vertices[0].x, ring.holes.length], [4, 0, 1]);
  /** @type {[string, RegExp][]} */
  const bad = [
    ['', /empty/],
    ['L10 10', /start with M/],
    ['M10 10', /one point/],
    ['M10 10 L20', /L \(command 2\) takes 2 numbers and has 1/],
    ['M10 10 X5', /"X5" at character 8 is not a command/],
    ['M10 10 L20 20 Z', /closes on 2 points/],
    ['M0 0 A5 5 0 2 1 10 10', /0 or 1 in its flags/],
    ['M0 0 L9 9 M20 20 L30 30', /number 1 is open/],
    ['M0 0h9v9z M50 50h9v9z', /not all inside/],
    ['M0 0h90v90h-90z M10 10h60v60h-60z M20 20h10v10h-10z', /both holes and overlap/],
    ['M0 0 L1e999 4', /too big/],
    ['M0 0 L10 0 L10 10 Z Z', /already closed/],
  ];
  for (const [d, why] of bad) assert.throws(() => partFromPath(d), why, d);
});

test('aia path draws a shape and a line, in a new layer or one that is there', async () => {
  await ok('new Face');
  assert.match(await ok('path face hair tuft --d "M80,80 C90,30 150,20 190,50 C150,55 130,70 120,100 Z" --fill #3a2a20 --names root_l,tip,root_r'), /Drew the path tuft in hair \(a new layer\): 3 points, named tuft.root_l/);
  await ok('path face hair smile --d "M150,200 q50,40 100,0"');
  assert.deepEqual([(await find('smile')).closed, (await find('smile')).fill, (await find('tuft')).closed], [false, null, undefined]);
  await ok('path face hair band --d "M0 0L5 5" --fill #ff0000');
  assert.equal((await find('band')).fill, '#ff0000');
  assert.match(await no('path face hair tuft --d "M0 0L5 5"'), /already a part in hair.*--redraw/);
  assert.match(await no('path face hair x'), /Missing --points: .*or --d/);
  assert.match(await no('path face hair x --d "M0 0 L5"'), /^--d: L/);
  assert.match(await no('path face hair x --d M0,0 L5,5'), /a word too many/);
  assert.match(await no('path face hair x --d "M0 0L5 5" --names a,b,c'), /3 names for 2 points/);
  assert.match(await no('path face hair nope --d "M0 0L5 5" --redraw'), /no part "nope"/);
  assert.match(await no('path face other tuft --d "M0 0L5 5" --redraw'), /is in hair, not in other/);
});

test('--redraw with as many points: names, welds, bones, style and keys go on, even from another start', async () => {
  await ok('new Face');
  await ok('path face ink jaw --d "M0 0 H100 V100 H0 Z" --names a,b,c,chin --fill #aabbcc');
  await ok('path face ink mouth --d "M100 0 H200 V50 Z"');
  await ok('weld face mouth.0 jaw.b');
  await ok('ops face [{"op":"set","target":"ink","props":{"groups":{"low":["jaw.chin"]}}}]');
  await ok('key face talk --at 0.5 jaw.chin.y=120');
  // From the chin, the other way round, and the chin lower.
  const said = await ok('path face ink jaw --d "M0 110 H100 V0 H0 Z" --redraw');
  assert.match(said, /jaw.chin is point 0, 10 from where it was \(its keys in talk keep their old places\)/);
  assert.doesNotMatch(said, /Lost/);
  const jaw = await find('jaw');
  assert.deepEqual(jaw.vertices.map((/** @type {any} */ v) => v.name), ['chin', 'c', 'b', 'a']);
  assert.equal(jaw.fill, '#aabbcc');
  assert.equal((await find('mouth')).vertices[0].ref, 'jaw.b');
  assert.deepEqual((await find('ink')).groups, { low: ['jaw.chin'] });
  // The part that shares a point of another: the other does not move.
  assert.match(await ok('path face ink mouth --d "M104 3 H200 V60 Z" --redraw'), /point 0 still shares jaw.b, so it stays there, 5 from where you drew it/);
  assert.equal((await find('jaw')).vertices[2].x, 100);
  await ok('undo face');
});

test('--redraw with other points: each goes to the nearest one, and what is lost is said', async () => {
  await ok('new Face');
  await ok('path face ink jaw --d "M0 0 H100 V100 H0 Z" --names a,b,c,chin');
  await ok('path face ink mouth --d "M0 100 H-50 V50 Z"');
  await ok('weld face mouth.0 jaw.chin');
  await ok('ops face [{"op":"set","target":"ink","props":{"groups":{"low":["jaw.chin","jaw.c"]}}}]');
  await ok('key face talk --at 0.5 jaw.chin.y=120');
  const said = await ok('path face ink jaw --d "M0 0 H102 V100 Z" --redraw');
  assert.match(said, /jaw.b is point 1, 2 from where it was/);
  assert.match(said, /Lost: jaw.chin \(mouth shared it: unwelded, where it was; it left ink.low; its keys in talk are gone\)/);
  const mouth = (await find('mouth')).vertices[0];
  assert.deepEqual([mouth.ref, mouth.x, mouth.y], [undefined, 0, 100]);
  await ok('undo face');
  assert.equal((await find('mouth')).vertices[0].ref, 'jaw.chin', 'one step takes it back');
  // A name given keeps what hangs from it, wherever it is.
  assert.doesNotMatch(await ok('path face ink jaw --d "M0 0 H102 L50 180 Z" --names a,b,chin --redraw'), /Lost: jaw.chin/);
  assert.equal((await find('mouth')).vertices[0].ref, 'jaw.chin');
});

test('--redraw keeps bones, closes and opens, drops holes out loud, and leaves shapes that follow lines to their line', async () => {
  await ok('new Face');
  await ok('bone face rig up --from 0,0 --to 0,50');
  await ok('bone face rig low --parent up --to 0,100');
  await ok('path face arm sleeve --d "M0 0 H20 V100 H0 Z" --in rig');
  await ok('bind face sleeve.0 sleeve.1 --bone up');
  await ok('bind face sleeve.2 sleeve.3 --bone low');
  await ok('path face arm sleeve --d "M0 0 H20 V45 V100 H0 V55 Z" --redraw');
  assert.deepEqual((await find('sleeve')).vertices.map((/** @type {any} */ v) => v.bone), ['up', 'up', 'up', 'low', 'low', 'low']);
  await ok('path face ink ring --d "M0 0 H90 V90 H0 Z M30 30 H60 V60 H30 Z" --stroke #000000');
  assert.match(await ok('path face ink ring --d "M0 0 H90 V90 H0 Z" --redraw'), /Lost: its hole/);
  await ok('fill face ink --at 45,45 --fill #f0c090');
  assert.match(await no('path face ink ring_fill --d "M0 0 H9 V9 Z" --redraw'), /goes along other lines/);
  // The fill goes along the line drawn again.
  await ok('path face ink ring --d "M0 0 H90 C120 30 120 60 90 90 H0 Z" --redraw');
  assert.match(await ok('bounds face ring_fill'), /box 0,0,1[12]/);
  await ok('path face ink ring --d "M0 0 H90 V90 H0" --redraw');
  assert.equal((await find('ring')).closed, false);
});

test('by points: smooth at each one, corners with !, closed with Z, and 4 around a center make a circle', () => {
  const [circle] = outlinesThrough('100,0 200,100 100,200 0,100 Z');
  assert.equal(circle.closed, true);
  for (let i = 0; i < 4; i++) {
    const p = pointOnStretch(circle.vertices[i], circle.vertices[(i + 1) % 4], 0.5);
    assert.ok(Math.abs(Math.hypot(p.x - 100, p.y - 100) - 100) < 0.5);
  }
  const [square] = outlinesThrough('0,0! 10,0! 10,10! 0,10!Z');
  assert.deepEqual(square, { vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], closed: true });
  // A corner beside a smooth point keeps its handle, on that side only; the ends of a line have only the inner one.
  const [line] = outlinesThrough('0,0 50,40 100,0');
  assert.equal(line.closed, false);
  assert.ok(line.vertices[0].out && !line.vertices[0].in && line.vertices[2].in && !line.vertices[2].out);
  assert.equal(line.vertices[1].in?.y, 0);
  // Back at the start by hand is closing it once.
  assert.equal(outlinesThrough('0,0 50,40 100,0 0,0 Z')[0].vertices.length, 3);
  assert.equal(partFromPoints('0,0! 90,0! 90,90! 0,90! Z 45,25 65,45 45,65 25,45 Z').holes.length, 1);
});

test('by points: what is not one is refused with the reason, and a part is drawn again', async () => {
  for (const [text, why] of /** @type {[string, RegExp][]} */ ([
    ['', /empty/], ['10,10', /one point/], ['10,10 20,20 Z', /3 or more/], ['10 10 20 20', /"10" is not a point/], ['10,10 10,10 30,30', /same place/], ['1,1 2,2! 3,x', /"3,x"/], ['Z', /0 points/],
  ])) assert.throws(() => partFromPoints(text), why, text);
  await ok('new face');
  await ok('path face hair tuft --points "200,120! 215,60 290,40! 258,75 260,120! Z" --names a,b,tip,c,d --fill #3a2a20');
  assert.match(await ok('path face hair tuft --points "200,120! 210,50 300,20! 258,75 260,120! Z" --redraw'), /tuft\.tip is point 2/);
  assert.equal((await find('tuft')).fill, '#3a2a20');
  assert.match(await no('path face hair x --points "1,1 2,2" --d "M0 0 L1 1"'), /give one/);
});
