import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { ellipseVertices } from '../src/core/geometry.js';
import { measure } from '../src/core/measure.js';
import { toSvg } from '../src/core/draw.js';

const schema = loadSchema();
const apply = (doc, ops) => applyOps(schema, doc, ops).document;
const square = (x, y, s) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
/** @param {import('../src/core/measure.js').Measure} m */
const boxOf = (m) => m.box && Object.fromEntries(Object.entries(m.box).map(([k, v]) => [k, Math.round(v * 100) / 100]));

test('a part is measured where its curves go, not where its handles reach', () => {
  const doc = apply(newDocument(), [
    { op: 'create', type: 'vector', id: 'ink' },
    // An arch: its handles reach y = -100, the curve itself only y = -75.
    { op: 'create', type: 'path', id: 'arch', parent: 'ink', props: { closed: false, vertices: [{ x: 0, y: 0, out: { x: 50, y: -100 } }, { x: 100, y: 0, in: { x: -50, y: -100 } }] } },
    { op: 'create', type: 'path', id: 'head', parent: 'ink', props: { vertices: ellipseVertices({ x: 200, y: 100, width: 100, height: 60 }) } },
  ]);
  const [arch, head] = measure(doc, ['arch', 'head']);
  assert.deepEqual(boxOf(arch), { x: 0, y: -75, width: 100, height: 75 });
  assert.deepEqual(boxOf(head), { x: 200, y: 100, width: 100, height: 60 });
  assert.deepEqual(head.center, { x: 250, y: 130 });
  assert.equal(head.shown, true);
});

test('measures are on the artboard, through layer transforms, and a layer is the box of its content', () => {
  const doc = apply(newDocument(), [
    { op: 'create', type: 'group', id: 'body', props: { x: 10 } },
    { op: 'create', type: 'vector', id: 'ink', parent: 'body', props: { scaleX: 2, visible: false } },
    { op: 'create', type: 'path', id: 'box', parent: 'ink', props: { vertices: square(0, 0, 100) } },
    { op: 'create', type: 'path', id: 'dot', parent: 'ink', props: { vertices: square(40, 200, 20) } },
  ]);
  const byId = Object.fromEntries(measure(doc).map((m) => [m.id, m]));
  // ink scales x by 2 around the center of its content (50, 115), and body moves it 10 right.
  assert.deepEqual(boxOf(byId.box), { x: -40, y: 0, width: 200, height: 100 });
  assert.deepEqual(boxOf(byId.dot), { x: 40, y: 200, width: 40, height: 20 });
  assert.deepEqual(boxOf(byId.ink), { x: -40, y: 0, width: 200, height: 220 });
  assert.deepEqual(boxOf(byId.body), boxOf(byId.ink));
  assert.equal(byId.box.shown, false, 'inside a hidden layer');
  assert.equal(byId.body.shown, true);
});

test('a shape that follows a line is measured along the line; an empty layer has no box', () => {
  const doc = apply(newDocument(), [
    { op: 'create', type: 'vector', id: 'ink' },
    { op: 'create', type: 'vector', id: 'empty' },
    { op: 'create', type: 'path', id: 'line', parent: 'ink', props: { vertices: ellipseVertices({ x: 0, y: 0, width: 100, height: 100 }).map((v, i) => ({ ...v, name: `p${i}` })) } },
    { op: 'create', type: 'path', id: 'line_fill', parent: 'ink', props: { stroke: null, vertices: [{ ref: 'line.p0', follow: 'line' }, { ref: 'line.p2', follow: 'line' }] } },
  ]);
  const [fill, empty] = measure(doc, ['line_fill', 'empty']);
  assert.deepEqual(boxOf(fill), { x: 0, y: 0, width: 100, height: 100 });
  assert.equal(empty.box, null);
  assert.equal(empty.center, null);
});

test('drawing only some objects keeps the layers that hold them; a region sets the view', () => {
  const doc = apply(newDocument(), [
    { op: 'create', type: 'vector', id: 'ink', props: { x: 5 } },
    { op: 'create', type: 'path', id: 'a', parent: 'ink', props: { vertices: square(0, 0, 10) } },
    { op: 'create', type: 'path', id: 'b', parent: 'ink', props: { vertices: square(50, 50, 10) } },
    { op: 'create', type: 'vector', id: 'other' },
    { op: 'create', type: 'path', id: 'c', parent: 'other', props: { vertices: square(0, 0, 10) } },
  ]);
  const svg = toSvg(doc, { only: ['a'], region: { x: -10, y: -10, width: 40, height: 30 } });
  assert.match(svg, /data-id="ink" transform=/);
  assert.match(svg, /data-id="a"/);
  assert.doesNotMatch(svg, /data-id="(b|other|c)"/);
  assert.match(svg, /width="40" height="30" viewBox="-10 -10 40 30"/);
  const whole = toSvg(doc);
  assert.match(whole, /viewBox="0 0 800 600"/);
  for (const id of ['a', 'b', 'c']) assert.match(whole, new RegExp(`data-id="${id}"`));
  // Only a layer: all of it.
  assert.match(toSvg(doc, { only: ['ink'] }), /data-id="b"/);
});
