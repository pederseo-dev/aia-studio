// Mask layers: the bottom layer cuts the ones over it, its line goes over them, and what is cut does not count: the
// same for drawing, measuring, picking, the exports and the `aia` commands.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';
import { createAia } from '../server/aia.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { drawDocument, toSvg } from '../src/core/draw.js';
import { drawnBox, measure } from '../src/core/measure.js';
import { partsAt } from '../src/core/pick.js';
import { resolveDoc } from '../src/core/points.js';
import { withValues } from '../src/core/skeleton.js';
import { sheetSvg, spritePlan, tintPixels, tintSvg } from '../src/core/sprites.js';
import { contentBounds } from '../src/core/transform.js';

const schema = loadSchema();
/** @param {number} x @param {number} y @param {number} w @param {number} h */
const square = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const layer = (/** @type {string} */ id, /** @type {string | undefined} */ parent, /** @type {string} */ type = 'vector') => ({ op: 'create', type, id, ...(parent ? { parent } : {}) });
const part = (/** @type {string} */ id, /** @type {string} */ parent, /** @type {any} */ vertices, /** @type {any} */ props = {}) => ({ op: 'create', type: 'path', id, parent, props: { vertices, stroke: null, ...props } });

/** A white eye of 100 × 100 at 100,100 with a thick red line, and a blue pupil that goes out of it on the right. */
const EYE = [
  layer('eye', undefined, 'mask'),
  layer('white', 'eye'),
  part('ball', 'white', square(100, 100, 100, 100), { fill: '#ffffff', stroke: '#ff0000', strokeWidth: 10 }),
  layer('pupil', 'eye'),
  part('iris', 'pupil', square(150, 130, 100, 40), { fill: '#0000ff' }),
];
const eye = (/** @type {any[]} */ more = []) => applyOps(schema, newDocument({ width: 400, height: 300 }), [...EYE, ...more]).document;

/** The colors of a drawing at some places, "r,g,b,a". @param {string} svg @param {[number, number][]} places */
function colorsAt(svg, places) {
  const image = new Resvg(svg).render();
  return places.map(([x, y]) => [...image.pixels.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)].join(','));
}
const [RED, BLUE, WHITE, CLEAR] = ['255,0,0,255', '0,0,255,255', '255,255,255,255', '0,0,0,0'];
const clear = (/** @type {any} */ doc) => ({ ...doc, meta: { ...doc.meta, background: null } });
const drawn = (/** @type {any} */ doc, /** @type {[number, number][]} */ places, /** @type {any} */ options = {}) => colorsAt(toSvg(clear(doc), options), places);
const ids = (/** @type {any} */ doc, /** @type {number} */ x, /** @type {number} */ y) => partsAt(resolveDoc(doc), { x, y }, 1).map((f) => f.id);

test('the layers over the shape show only inside it, over its fill and under its line', () => {
  // The white, the pupil, the line where the pupil crosses it, and the pupil out of the eye.
  assert.deepEqual(drawn(eye(), [[120, 120], [170, 150], [198, 150], [230, 150]]), [WHITE, BLUE, RED, CLEAR]);
});

test('another layer at the back is another shape; alone, or without its shape, a layer is drawn whole', () => {
  const turned = eye([{ op: 'move', target: 'pupil', parent: 'eye', index: 0 }]);
  assert.deepEqual(drawn(turned, [[230, 150], [170, 150], [120, 120]]), [BLUE, WHITE, CLEAR]);
  assert.deepEqual(drawn(eye(), [[230, 150], [120, 120]], { only: ['pupil'] }), [BLUE, CLEAR]);
  assert.deepEqual(drawn(eye(), [[230, 150], [170, 150]], { only: ['eye'] }), [CLEAR, BLUE]);
  assert.doesNotMatch(toSvg(eye([{ op: 'delete', target: 'pupil' }])), /clipPath/);
});

test('the cut follows the shape: moved, turned, in a group, and when the mask itself moves', () => {
  const moved = eye([{ op: 'set', target: 'white', props: { x: 60 } }]);
  assert.deepEqual(drawn(moved, [[230, 150], [155, 150]]), [BLUE, CLEAR.replace(CLEAR, RED)]);
  const turned = eye([{ op: 'set', target: 'white', props: { rotation: 45 } }]);
  assert.deepEqual(drawn(turned, [[205, 150], [235, 150]]), [BLUE, CLEAR]);
  const whole = eye([{ op: 'set', target: 'eye', props: { x: 100, y: 50 } }]);
  assert.deepEqual(drawn(whole, [[270, 200], [330, 200]]), [BLUE, CLEAR]);
  const grouped = eye([layer('g', 'eye', 'group'), { op: 'move', target: 'g', parent: 'eye', index: 0 }, { op: 'move', target: 'white', parent: 'g' }, { op: 'set', target: 'g', props: { scaleX: 0.5, originX: 100, originY: 100 } }]);
  assert.deepEqual(drawn(grouped, [[148, 150], [170, 150]]), [RED, CLEAR]);
});

test('a switch as the shape cuts with the layer it shows; an open line cuts everything away', () => {
  const ops = [
    layer('mouth', undefined, 'mask'),
    layer('shapes', 'mouth', 'switch'),
    layer('m_open', 'shapes'),
    part('open', 'm_open', square(0, 0, 100, 100), { fill: '#ffffff' }),
    layer('m_small', 'shapes'),
    part('small', 'm_small', square(0, 0, 40, 40), { fill: '#ffffff' }),
    layer('m_shut', 'shapes'),
    part('shut', 'm_shut', [{ x: 0, y: 50 }, { x: 100, y: 50 }], { closed: false, fill: null, stroke: '#ff0000', strokeWidth: 6 }),
    layer('tongue', 'mouth'),
    part('tip', 'tongue', square(20, 20, 60, 60), { fill: '#0000ff' }),
  ];
  const at = (/** @type {string} */ active) => applyOps(schema, newDocument(), [...ops, { op: 'set', target: 'shapes', props: { active } }]).document;
  assert.deepEqual(drawn(at('m_open'), [[30, 30], [60, 60]]), [BLUE, BLUE]);
  assert.deepEqual(drawn(at('m_small'), [[30, 30], [60, 60]]), [BLUE, CLEAR]);
  assert.deepEqual(drawn(at('m_shut'), [[30, 30], [60, 50]]), [CLEAR, RED]);
  assert.deepEqual(ids(at('m_shut'), 30, 30), []);
  // The editor draws a picked variant though the switch shows another.
  assert.deepEqual(drawn(at('m_open'), [[60, 60]], { showing: { shapes: ['m_small'] } }), [CLEAR]);
});

test('a shape made of fills and strokes keeps their order, its hidden edges and its holes', () => {
  const vertices = square(100, 100, 100, 100);
  const base = [
    layer('eye', undefined, 'mask'),
    layer('white', 'eye'),
    part('ink', 'white', vertices.map((v, i) => ({ ...v, name: `p${i}` })), { fill: null, visible: false }),
    part('ink_fill', 'white', vertices, { fill: '#ffffff', holes: [square(120, 120, 20, 20)] }),
    part('ink_stroke', 'white', vertices.map((v, i) => ({ ...v, name: `p${i}` })), { fill: null, stroke: '#ff0000', strokeWidth: 10, hiddenEdges: [['ink_stroke.p1', 'ink_stroke.p2']] }),
    layer('pupil', 'eye'),
    part('iris', 'pupil', square(110, 110, 140, 60), { fill: '#0000ff' }),
  ];
  const doc = applyOps(schema, newDocument({ width: 400, height: 300 }), base).document;
  // The top line, the hidden right edge (the pupil reaches it), the hole, and out of the shape.
  assert.deepEqual(drawn(doc, [[150, 98], [198, 150], [130, 130], [160, 130], [220, 130]]), [RED, BLUE, CLEAR, BLUE, CLEAR]);
  assert.deepEqual(ids(doc, 130, 130), []);
  // The fill over the stroke hides the line's inner half, over the pupil too, as it does without a mask.
  const under = applyOps(schema, doc, [{ op: 'move', target: 'ink_stroke', parent: 'white', index: 0 }, { op: 'set', target: 'iris', props: { vertices: square(90, 90, 100, 60) } }]).document;
  assert.deepEqual(drawn(under, [[150, 97], [150, 103]]), [RED, BLUE]);
});

test('a shape that fills nothing cuts with its closed lines; a mask can be in a mask', () => {
  const line = eye([{ op: 'set', target: 'ball', props: { fill: null } }]);
  assert.deepEqual(drawn(line, [[170, 150], [230, 150], [120, 120]]), [BLUE, CLEAR, CLEAR]);
  const nested = eye([layer('out', undefined, 'mask'), layer('frame', 'out'), part('box', 'frame', square(0, 0, 170, 300), { fill: '#ffffff' }), { op: 'move', target: 'eye', parent: 'out' }]);
  assert.deepEqual(drawn(nested, [[160, 150], [180, 150]]), [BLUE, CLEAR]);
  assert.deepEqual(ids(nested, 180, 150), []);
  assert.deepEqual(ids(nested, 160, 150), ['iris', 'ball', 'box']);
});

test('what is cut does not count in the measures nor in what is drawn', () => {
  const doc = eye();
  const box = (/** @type {string} */ id) => measure(doc, [id])[0];
  assert.deepEqual(box('eye').box, { x: 100, y: 100, width: 100, height: 100 });
  assert.deepEqual(contentBounds(doc, doc.objects[0]), { x: 100, y: 100, width: 100, height: 100 });
  assert.deepEqual([box('pupil').box, box('pupil').cutBy, box('pupil').seen], [{ x: 150, y: 130, width: 100, height: 40 }, 'eye', { x: 150, y: 130, width: 50, height: 40 }]);
  assert.equal(box('white').cutBy, null);
  assert.deepEqual(drawnBox(doc, undefined), { x: 95, y: 95, width: 110, height: 110 });
  // Alone it is drawn whole, and measured so.
  assert.deepEqual(drawnBox(doc, ['pupil']), { x: 150, y: 130, width: 100, height: 40 });
});

test('what is cut is not picked where it is not seen, and the line of the shape is over the rest', () => {
  assert.deepEqual(ids(eye(), 230, 150), []);
  assert.deepEqual(ids(eye(), 170, 150), ['iris', 'ball']);
  assert.deepEqual(ids(eye(), 198, 150), ['ball', 'iris']);
  assert.deepEqual(ids(eye([{ op: 'set', target: 'white', props: { visible: false } }]), 170, 150), []);
});

test('a layer whose shape shares points turns around its middle when it is animated, in a mask or not', () => {
  const points = square(100, 100, 100, 100);
  for (const type of ['mask', 'group']) {
    const doc = applyOps(schema, newDocument(), [
      layer('eye', undefined, type),
      layer('white', 'eye'),
      part('ink', 'white', points.map((v, i) => ({ ...v, name: `p${i}` })), { visible: false }),
      part('ink_fill', 'white', points.map((_, i) => ({ ref: `ink.p${i}` }))),
    ]).document;
    const posed = withValues(doc, { eye: { rotation: 90 } }).objects[0];
    assert.deepEqual([posed.originX, posed.originY], [150, 150]);
  }
});

test('a straight line inside is seen; one that only touches the shape is not', () => {
  const line = (/** @type {number} */ y) => part('crease', 'pupil', [{ x: 120, y }, { x: 180, y }], { closed: false, fill: null, stroke: '#000000' });
  assert.deepEqual(measure(eye([line(140)]), ['crease'])[0].seen, { x: 120, y: 140, width: 60, height: 0 });
  assert.equal(measure(eye([line(240)]), ['crease'])[0].seen, null);
  const beside = eye([{ op: 'set', target: 'iris', props: { vertices: square(200, 130, 50, 40) } }]);
  assert.equal(measure(beside, ['iris'])[0].seen, null);
});

test('a line of the shape under one of its fills, or a picture, is covered: drawn and picked so', () => {
  const doc = eye([
    { op: 'set', target: 'ball', props: { fill: null } },
    part('paint', 'white', square(100, 100, 100, 100), { fill: '#ffffff' }),
    { op: 'set', target: 'iris', props: { vertices: square(90, 90, 80, 60) } },
  ]);
  assert.deepEqual(drawn(doc, [[150, 97], [150, 103]]), [RED, BLUE]);
  assert.deepEqual(partsAt(resolveDoc(doc), { x: 150, y: 103 }, 0).map((f) => f.id), ['iris', 'paint', 'ball']);
  assert.deepEqual(partsAt(resolveDoc(doc), { x: 150, y: 97 }, 0).map((f) => f.id), ['ball']);
  const pictured = eye([layer('g', 'eye', 'group'), { op: 'move', target: 'g', parent: 'eye', index: 0 }, { op: 'move', target: 'white', parent: 'g' }, { op: 'create', type: 'image', id: 'photo', parent: 'g', props: { src: 'a.png', width: 120, height: 60, x: 80, y: 80 } }]);
  assert.deepEqual(drawn(pictured, [[120, 97], [120, 203]], { assetUrl: () => null }), [CLEAR, RED]);
});

test('with a mask as the shape, what is drawn without its shape is whole', () => {
  const doc = eye([layer('out', undefined, 'mask'), { op: 'move', target: 'eye', parent: 'out' }, layer('over', 'out'), part('o', 'over', square(300, 0, 50, 50), { fill: '#0000ff' })]);
  assert.deepEqual(drawn(doc, [[230, 150], [320, 20]], { only: ['pupil', 'over'] }), [BLUE, BLUE]);
  assert.deepEqual(drawn(doc, [[230, 150], [320, 20]]), [CLEAR, CLEAR]);
});

test('the ids of the cuts do not clash between drawings', () => {
  const idsOf = (/** @type {string} */ svg) => [...svg.matchAll(/<clipPath id="([^"]+)"/g)].map((m) => m[1]);
  const [a] = idsOf(toSvg(eye()));
  const [b] = idsOf(toSvg(eye([{ op: 'set', target: 'white', props: { x: 3 } }])));
  assert.notEqual(a, b);
  assert.deepEqual(idsOf(toSvg(eye())), [a]);
  assert.match(JSON.stringify(drawDocument(eye(), { idPrefix: 'one-' }).nodes), /"id":"one-/);
});

test('a sprite sheet is framed by what shows, and its tint sheet cuts too', () => {
  const plan = /** @type {any} */ (spritePlan(eye(), { tint: ['pupil'] }));
  assert.deepEqual([plan.width, plan.height], [112, 112]);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => [plan.frames[0].x + x - plan.region.x, plan.frames[0].y + y - plan.region.y];
  const [sx, sy] = at(170, 150);
  const [lx, ly] = at(198, 150);
  assert.deepEqual(colorsAt(sheetSvg(plan, () => null), [[sx, sy], [lx, ly]]), [BLUE, RED]);
  const image = new Resvg(tintSvg(plan, () => null)).render();
  const pixels = new Uint8Array(image.pixels);
  tintPixels(pixels);
  const alpha = (/** @type {number} */ x, /** @type {number} */ y) => pixels[(y * image.width + x) * 4 + 3];
  assert.deepEqual([alpha(sx, sy), alpha(lx, ly)], [255, 0]);
});

// --- aia ---

/** @type {string} */
let root;
/** @type {ReturnType<typeof createAia>} */
let aia;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-mask-'));
  aia = createAia({ store: createStore({ folder: root, schema }), schema });
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

test('aia makes a mask, says what its layers do, and what is cut', async () => {
  await aia.run('new face');
  assert.ok((await aia.run(['ops', 'face', '[{"op":"create","type":"mask","id":"eye"}]'])).ok);
  assert.match((await aia.run('rect face white ball --box 100,100,100,100 --in eye --fill #ffffff')).text, /white is the shape of the mask eye/);
  assert.match((await aia.run('rect face pupil iris --box 150,130,100,40 --in eye --fill #0000ff')).text, /cut by the mask eye: what shows is within 150,130,50,40\)[\s\S]*pupil shows only inside white, the shape of the mask eye/);
  assert.match((await aia.run('at face 230,150')).text, /Nothing is drawn/);
  await aia.run('order face pupil --bottom');
  assert.match((await aia.run('bounds face eye')).text, /box 150,130,100,40/);
  assert.match((await aia.run('guide mask')).text, /Can hold: vector, image, group, switch, mask, skeleton/);
  assert.match((await aia.run('guide masks')).text, /strokes and fills/);
  assert.match((await aia.run('export face --format svg --only eye --out eye.svg')).text, /./);
});
