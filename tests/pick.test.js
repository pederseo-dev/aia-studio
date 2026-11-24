import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { resolveDoc } from '../src/core/points.js';
import { DEFAULTS } from '../src/core/draw.js';
import { partsAt, strokesAt } from '../src/core/pick.js';
import { kindOf } from '../src/core/shapes.js';

const schema = loadSchema();
const apply = (doc, ops) => applyOps(schema, doc, ops).document;

/** A layer "ink" with these parts (and the layer's own props). @param {Record<string, unknown>} layerProps @param {Record<string, unknown>[]} parts */
const layer = (layerProps, ...parts) =>
  resolveDoc(
    apply(newDocument(), [
      { op: 'create', type: 'vector', id: 'ink', props: layerProps },
      ...parts.map(({ id, ...props }) => ({ op: 'create', type: 'path', id, parent: 'ink', props })),
    ]),
  );
const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
const ids = (found) => found.map((f) => f.id);

test('a fill counts where drawing fills it: an open outline as if closed, a closed one of 2 curved points, non-zero', () => {
  const open = layer({}, { id: 'cup', closed: false, vertices: square, stroke: null });
  assert.deepEqual(ids(partsAt(open, { x: 50, y: 50 }, 3)), ['cup'], 'an open line with fill is filled as if closed');
  const lens = layer({}, { id: 'lens', stroke: null, vertices: [{ x: 0, y: 50, out: { x: 0, y: -60 } }, { x: 100, y: 50, in: { x: 0, y: -60 } }] });
  assert.deepEqual(ids(partsAt(lens, { x: 50, y: 30 }, 3)), ['lens']);
  // A five-pointed star drawn in one stroke: its middle is filled (non-zero), as SVG draws it.
  const star = [0, 2, 4, 1, 3].map((k) => ({ x: 50 + 50 * Math.sin((k * 2 * Math.PI) / 5), y: 50 - 50 * Math.cos((k * 2 * Math.PI) / 5) }));
  assert.deepEqual(ids(partsAt(layer({}, { id: 'star', stroke: null, vertices: star }), { x: 50, y: 50 }, 3)), ['star']);
  // With holes, even-odd: the hole is empty.
  const ring = layer({}, { id: 'ring', stroke: null, vertices: square, holes: [[{ x: 30, y: 30 }, { x: 70, y: 30 }, { x: 70, y: 70 }, { x: 30, y: 70 }]] });
  assert.deepEqual(ids(partsAt(ring, { x: 50, y: 50 }, 3)), []);
  assert.deepEqual(ids(partsAt(ring, { x: 10, y: 50 }, 3)), ['ring']);
});

test('a stroke counts where it is seen: not a hidden stretch (the visible one next to it still does), not with no width or opacity', () => {
  const named = square.map((v, i) => ({ ...v, name: `p${i}` }));
  const doc = layer({}, { id: 'box', fill: null, strokeWidth: 10, vertices: named, hiddenEdges: [['box.p0', 'box.p1']] });
  assert.deepEqual(ids(partsAt(doc, { x: 50, y: 0 }, 3)), [], 'on the hidden top side');
  assert.deepEqual(ids(partsAt(doc, { x: 97, y: 1 }, 3)), ['box'], 'by the corner, the right side counts');
  assert.equal(strokesAt(doc, { x: 50, y: 0 }, 3)[0]?.index, 0, 'Hide Edge still finds the hidden one, to show it again');
  assert.deepEqual(ids(partsAt(layer({}, { id: 'thin', fill: null, strokeWidth: 0, vertices: square }), { x: 50, y: 0 }, 3)), []);
  assert.deepEqual(ids(partsAt(layer({}, { id: 'clear', fill: null, strokeOpacity: 0, vertices: square }), { x: 50, y: 0 }, 3)), []);
});

test('hidden parts and layers do not count; a layer scaled one way only keeps a fair reach', () => {
  assert.deepEqual(ids(partsAt(layer({ visible: false }, { id: 'box', vertices: square }), { x: 50, y: 50 }, 3)), []);
  assert.deepEqual(ids(partsAt(layer({}, { id: 'box', visible: false, vertices: square }), { x: 50, y: 50 }, 3)), []);
  const line = { id: 'line', closed: false, fill: null, strokeWidth: 0.2, vertices: [{ x: 0, y: 10 }, { x: 10, y: 10 }] };
  const wide = layer({ scaleX: 10, originX: 0, originY: 0 }, line);
  assert.deepEqual(ids(partsAt(wide, { x: 50, y: 12 }, 3)), ['line'], '2 units away on the artboard, with a reach of 3');
  assert.deepEqual(ids(partsAt(wide, { x: 50, y: 30 }, 3)), []);
});

test('kindOf: an element, or a shape’s part by its name, else by what it draws', () => {
  const doc = layer({}, { id: 'box', fill: null, vertices: square.map((v, i) => ({ ...v, name: `p${i}` })) });
  const follower = (props) => ({ type: 'path', parent: 'ink', vertices: [{ ref: 'box.p0', follow: 'box' }, { ref: 'box.p2', follow: 'box' }], ...props });
  assert.equal(kindOf(doc.objects[1]), 'element');
  assert.equal(kindOf(/** @type {any} */ (follower({ id: 'box_stroke_2', fill: null }))), 'stroke');
  assert.equal(kindOf(/** @type {any} */ (follower({ id: 'skin', stroke: null }))), 'fill', 'named otherwise: by what it draws');
  assert.equal(kindOf(/** @type {any} */ (follower({ id: 'outline', fill: null }))), 'stroke');
});

test('the drawing defaults are the schema’s', () => {
  const part = schema.get('part')?.properties ?? {};
  for (const [key, value] of Object.entries(DEFAULTS)) assert.equal(value, part[key]?.default, key);
});
