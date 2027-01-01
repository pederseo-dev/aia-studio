import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';
import { compactJson, createAia, tokenize } from '../server/aia.js';
import { classifyChange } from '../server/events.js';
import { filmScene, videoPlan } from '../server/video.js';
import { guide } from '../src/core/guide.js';

const schema = loadSchema();
/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let store;
/** @type {ReturnType<typeof createAia>} */
let aia;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-cli-'));
  store = createStore({ folder, schema });
  aia = createAia({ store, schema });
});

afterEach(() => fs.rm(folder, { recursive: true, force: true }));

/** Runs a command and says what it printed; fails the test if the command failed. @param {string | string[]} command */
async function ok(command) {
  const result = await aia.run(command);
  assert.ok(result.ok, `${command} → ${result.text}`);
  return result.text;
}

test('a command line splits like a shell, and a JSON batch takes the rest of the line', () => {
  assert.deepEqual(tokenize('aia new "Robot Dog" --width 400'), ['new', 'Robot Dog', '--width', '400']);
  assert.deepEqual(tokenize(`ops face --note 'two words' [{"op":"delete","target":"a b"}]`), ['ops', 'face', '--note', 'two words', '[{"op":"delete","target":"a b"}]']);
  assert.throws(() => tokenize('new "Robot'), /not closed/);
});

test('the AI makes a document, changes it, looks at it and undoes only its own steps', async () => {
  assert.match(await ok('new "Face" --width 400 --height 300'), /Created face/);
  const batch = JSON.stringify([
    { op: 'create', type: 'vector', id: 'head' },
    { op: 'create', type: 'path', id: 'jaw', parent: 'head', props: { vertices: [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }] } },
  ]);
  assert.match(await ok(['ops', 'face', '--note', 'the head', batch]), /created: head, jaw/);
  // The person changes something in the editor.
  await store.apply('face', [{ op: 'set', target: 'jaw', props: { fill: '#ff0000' } }], { origin: 'user' });
  assert.match(await ok('history face'), /#1 ai {3}2 ops — the head\n#2 user 1 op/);
  assert.match(await ok('show face jaw'), /"fill": "#ff0000"/);
  const render = await aia.run('render face --width 200');
  assert.ok(render.ok && render.image && render.image.subarray(1, 4).toString() === 'PNG');
  assert.match(render.text, /200 × 150/);
  // Undoing its batch would delete the jaw the person recolored afterwards: refused, and the AI can skip it.
  assert.match((await aia.run('undo face')).text, /Cannot undo step #1 \(the head\): it would delete jaw, which the person changed/);
  await ok('undo face --skip');
  const { document } = await store.get('face', 'ai');
  assert.equal(document.objects.length, 2, 'nothing changed');
  assert.equal((await aia.run('undo face')).text, 'Nothing to undo');
});

test('mistakes come back as a reason to read, not as a crash', async () => {
  await ok('new Face');
  const fails = async (command, pattern) => {
    const result = await aia.run(command);
    assert.equal(result.ok, false, command);
    assert.match(result.text, pattern);
  };
  await fails('draw face', /no command "draw"/);
  await fails('ops face [{"op":"delete","target":"nose"}]', /no object "nose"/);
  await fails('ops face [{"op":', /not valid JSON/);
  await fails('show nobody', /no document "nobody"/);
  await fails('delete face', /--yes/);
  await fails('guide dragons', /no guide topic/);
  assert.match(await ok('delete face --yes'), /Deleted face/);
});

test('the guide leads to designing and acting in time, and every flag of its examples exists', async () => {
  const start = await ok('guide start');
  assert.match(start, /aia guide design before drawing/);
  assert.match(start, /aia guide acting before moving/);
  for (const topic of ['design', 'acting']) {
    const lines = [...(await ok(`guide ${topic}`)).matchAll(/aia (render|bounds|key|clip) puppet[^\n]*/g)];
    assert.ok(lines.length > 5, topic);
    for (const [line, name] of lines) {
      const usage = await ok(`help ${name}`);
      for (const [flag] of line.replace(/"[^"]*"/g, '').matchAll(/--[a-z]+/g)) assert.ok(usage.includes(flag), `${topic}: ${line} (${flag})`);
    }
  }
});

test('help and the guide cover every command and every type', async () => {
  const help = await ok('help');
  for (const name of Object.keys(aia.commands)) assert.match(help, new RegExp(`aia ${name}`));
  for (const type of [...schema.values()].filter((t) => !t.abstract && t.name !== 'meta')) {
    assert.ok(guide(schema, type.name)?.includes(type.description), type.name);
    assert.match(await ok('guide types'), new RegExp(`\\b${type.name}\\b`));
  }
  assert.match(await ok('help ops'), /atomic/);
});

test('show prints small objects on one line', () => {
  const text = compactJson({ vertices: Array.from({ length: 8 }, (_, i) => ({ x: i * 100, y: i * 50 })) });
  assert.equal(text.split('\n')[2], '    {"x":0,"y":0},');
});

test('changes on disk become notices for the editor', () => {
  const exists = (/** @type {string} */ p) => !p.startsWith('gone');
  assert.deepEqual(classifyChange(path.join('face', 'document.json'), exists), { event: 'document', id: 'face' });
  assert.deepEqual(classifyChange(path.join('face', 'history.jsonl'), exists), { event: 'document', id: 'face' });
  assert.deepEqual(classifyChange('gone', exists), { event: 'deleted', id: 'gone' });
  assert.equal(classifyChange(path.join('face', 'notes.txt'), exists), null);
  assert.equal(classifyChange('.git', exists), null);
});

test('aia move moves points by name in one step', async () => {
  await ok('new Face');
  await ok(['ops', 'face', JSON.stringify([
    { op: 'create', type: 'vector', id: 'head' },
    { op: 'create', type: 'path', id: 'jaw', parent: 'head', props: { vertices: [{ x: 0, y: 0 }, { x: 50, y: 80, name: 'chin', out: { x: 5, y: 0 } }, { x: 100, y: 0 }] } },
  ])]);
  assert.match(await ok('move face jaw.chin jaw.0 --by -10,5'), /Moved jaw.chin, jaw.0 by -10, 5\. Changed: jaw\./);
  const { document } = await store.get('face', 'ai');
  assert.deepEqual(/** @type {any[]} */ (document.objects[1].vertices).slice(0, 2), [{ x: -10, y: 5 }, { x: 40, y: 85, name: 'chin', out: { x: 5, y: 0 } }]);
  assert.match((await aia.run('move face jaw.chin')).text, /--by dx,dy/);
  assert.match((await aia.run('move face jaw.chin --by 1')).text, /two numbers/);
  assert.match((await aia.run('move face jaw.lip --by 1,1')).text, /named points: chin/);
  await ok('undo face');
  assert.deepEqual((await store.get('face', 'ai')).document.objects[1].vertices[0], { x: 0, y: 0 });
});

test('the AI welds, names, adds points, follows and groups by name, as the editor does', async () => {
  await ok('new Face');
  await ok(['ops', 'face', JSON.stringify([
    { op: 'create', type: 'vector', id: 'head' },
    { op: 'create', type: 'path', id: 'jaw', parent: 'head', props: { closed: false, fill: null, vertices: [{ x: 0, y: 0 }, { x: 50, y: 80 }, { x: 100, y: 0 }] } },
    { op: 'create', type: 'path', id: 'skin', parent: 'head', props: { vertices: [{ x: 0, y: 1 }, { x: 99, y: 1 }, { x: 50, y: -60 }] } },
    { op: 'create', type: 'path', id: 'mouth', parent: 'head', props: { closed: false, fill: null, vertices: [{ x: 30, y: 30 }, { x: 70, y: 31 }] } },
  ])]);
  await ok('name face jaw.1 chin');
  assert.match(await ok('weld face skin.0 jaw.0'), /Weld skin.0 to jaw.jaw_1/);
  await ok('weld face skin.1 jaw.2');
  assert.match(await ok('follow face skin.0 skin.1'), /skin follows jaw/);
  await ok('weld face mouth.1 --on jaw');
  assert.match(await ok('add-point face mouth --at 50,20 --name mid'), /Added mouth.mid at \d/);
  await ok('group face head.lower jaw.chin mouth.mid');
  const shown = await ok('show face skin --resolved');
  assert.match(shown, /"ref":"jaw.jaw_1","follow":"jaw","x":0,"y":0/);
  // Deleting the jaw keeps what shared its points where it was (as in the editor), instead of refusing.
  await ok('ops face [{"op":"delete","target":"jaw"}]');
  const { document } = await store.get('face', 'ai');
  assert.deepEqual(/** @type {any[]} */ (document.objects.find((o) => o.id === 'skin')?.vertices).slice(0, 2), [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  assert.deepEqual(document.objects[0].groups, { lower: ['mouth.mid'] });
  assert.match((await aia.run('weld face mouth.0 mouth.mid')).text, /only its two open ends weld/);
  assert.match((await aia.run('follow face mouth.0 mouth.1')).text, /share points|weld them first/);
});

test('aia transform turns a layer without touching its vertices, and --apply puts it into them', async () => {
  await ok('new Robot');
  const box = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  await ok(['ops', 'robot', JSON.stringify([
    { op: 'create', type: 'vector', id: 'arm' },
    { op: 'create', type: 'path', id: 'hand', parent: 'arm', props: { vertices: box } },
  ])]);
  assert.match(await ok('transform robot arm --rotate 90 --move 10,0'), /arm: x 10, y 0, rotation 90/);
  let { document } = await store.get('robot', 'ai');
  assert.deepEqual(document.objects[0], { id: 'arm', type: 'vector', parent: null, x: 10, rotation: 90, originX: 50, originY: 50 });
  assert.deepEqual(document.objects[1].vertices, box);
  await ok('transform robot arm --apply');
  ({ document } = await store.get('robot', 'ai'));
  assert.deepEqual(document.objects[1].vertices, [{ x: 110, y: 0 }, { x: 110, y: 100 }, { x: 10, y: 100 }, { x: 10, y: 0 }]);
  await ok('transform robot hand --scale 0.5');
  ({ document } = await store.get('robot', 'ai'));
  assert.deepEqual(document.objects[1].vertices[0], { x: 85, y: 25 });
  assert.match((await aia.run('transform robot arm')).text, /Say what to do/);
});

test('the AI draws, reshapes, deletes and copies by name, as the editor does', async () => {
  await ok('new Face');
  assert.match(await ok('ellipse face face head --box 0,0,200,200 --points 8 --names top,tr,right,br,bottom,bl,left,tl'), /8 points, named head.top/);
  assert.match(await ok('rect face face box --box 300,0,100,50 --fill none --stroke-width 4'), /4 points/);
  let doc = (await store.get('face', 'ai')).document;
  const head = /** @type {any[]} */ (doc.objects.find((o) => o.id === 'head')?.vertices);
  assert.deepEqual([head[0].x, head[0].y, head[0].name], [100, 0, 'top']);
  assert.deepEqual([Math.round(head[2].x), Math.round(head[2].y)], [200, 100]);
  assert.deepEqual(doc.objects.find((o) => o.id === 'box'), {
    id: 'box', type: 'path', parent: 'face', fill: null, strokeWidth: 4,
    vertices: [{ x: 300, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 50 }, { x: 300, y: 50 }],
  });
  await ok('rect face face glass --box 0,300,50,50 --fill-opacity 0.4 --stroke-opacity 0');
  doc = (await store.get('face', 'ai')).document;
  const glass = /** @type {any} */ (doc.objects.find((o) => o.id === 'glass'));
  assert.deepEqual([glass.fillOpacity, glass.strokeOpacity], [0.4, 0]);
  assert.match((await aia.run('rect face face bad --box 0,0,10,10 --fill-opacity 2')).text, /--fill-opacity must be a number from 0 to 1/);
  await ok('corner face head.top');
  doc = (await store.get('face', 'ai')).document;
  assert.equal(/** @type {any[]} */ (doc.objects[1].vertices)[0].in, undefined);
  await ok('curve face head.top');
  await ok('weld face box.0 head.right');
  await ok('delete-point face head.right');
  doc = (await store.get('face', 'ai')).document;
  assert.equal(/** @type {any[]} */ (doc.objects[1].vertices).length, 7);
  assert.deepEqual(/** @type {any[]} */ (doc.objects[2].vertices)[0], { x: 200, y: 100 }, 'the shared vertex kept its place');
  assert.match(await ok('copy face box --move 0,100'), /Made box_2/);
  assert.match(await ok('order face box_2 --bottom'), /Moved box_2 to the bottom\.\nface, bottom to top: box_2, head, box/);
  assert.match(await ok('order face box_2 --down'), /already at the bottom/);
  assert.match((await aia.run('order face box_2 --up --top')).text, /one of --up, --down, --top or --bottom/);
  assert.match((await aia.run('order face nope --up')).text, /no object "nope"/);
  await ok('order face box_2 --top');
  assert.match(await ok('transform face box box_2 --rotate 90 --around 0,0'), /around 0, 0/);
  doc = (await store.get('face', 'ai')).document;
  assert.deepEqual(/** @type {any[]} */ (doc.objects.find((o) => o.id === 'box_2')?.vertices)[1], { x: -100, y: 400 });
  const labeled = await aia.run('render face --labels --width 300');
  assert.ok(labeled.ok && labeled.image);
  // As Del in the editor: a part left with fewer than 2 points goes with them.
  assert.match(await ok('delete-point face box_2.0 box_2.1 box_2.2'), /box_2 kept fewer than 2 points/);
  assert.equal((await store.get('face', 'ai')).document.objects.some((o) => o.id === 'box_2'), false);
  assert.match((await aia.run('transform face box face')).text, /Say what to do/);
});

test('aia fill makes a shape in the gap the lines close, under them; shapes add up as in the editor', async () => {
  await ok('new "Face" --width 400 --height 300');
  await ok('rect face ink box --box 0,0,100,100 --fill none');
  assert.match(await ok('fill face ink --at 50,50 --fill #f0c040'), /Made box_fill\. It follows box\./);
  let doc = (await store.get('face', 'ai')).document;
  assert.deepEqual(doc.objects.filter((o) => o.parent === 'ink').map((o) => o.id), ['box_fill', 'box']);
  assert.equal(/** @type {any} */ (doc.objects.find((o) => o.id === 'box_fill')).stroke, null);
  assert.match(await ok('fill face ink --at 20,20 --fill #3366cc --stroke #000000 --id glass'), /Made glass_fill and glass_stroke \(its fill and its stroke/);
  doc = (await store.get('face', 'ai')).document;
  assert.deepEqual(doc.objects.filter((o) => o.parent === 'ink').map((o) => o.id), ['box_fill', 'glass_fill', 'glass_stroke', 'box'], 'the new shape goes just under the line, over the older one');
  assert.equal(/** @type {any} */ (doc.objects.find((o) => o.id === 'box_fill')).fill, '#f0c040', 'the first shape is left as it was');
  assert.match((await aia.run('fill face ink --at 300,300')).text, /no lines of ink close a gap/);
  assert.match((await aia.run('fill face ink --at 50,50 --id 9x')).text, /--id is a name/);
  assert.match((await aia.run('crossings face ink --weld 3')).text, /cross nowhere without a point: there is nothing to weld/);
  assert.match((await aia.run('fill face ink')).text, /--at x,y/);
});

test('aia crossings welds lines that cross, and aia shape makes a shape from the points around it', async () => {
  await ok('new "Face" --width 400 --height 300');
  await ok('ellipse face ink a --box 0,0,100,100 --fill none');
  await ok('ellipse face ink b --box 60,0,100,100 --fill none');
  assert.match(await ok('crossings face ink'), /1\. a × b at 80/);
  assert.match(await ok('crossings face ink --weld all'), /Welded 2 crossings/);
  assert.match(await ok('crossings face ink'), /cross nowhere/);
  // The lens in the middle: the points of a and b around it.
  const doc = (await store.get('face', 'ai')).document;
  const named = doc.objects.flatMap((o) => (/** @type {any[]} */ (o.vertices ?? [])).filter((v) => v.name).map((v) => `${o.id}.${v.name}`));
  assert.equal(named.length, 2, 'b got a named point at each crossing');
  assert.match(await ok(`shape face ink ${named.join(' ')} a.2 b.4`), /Made (a|b)_fill./);
  assert.match((await aia.run('shape face ink a.0')).text, /do not close a shape/);
});

test('caps and joins: round by default, set with --stroke-cap and --stroke-join, on elements and shapes', async () => {
  await ok('new "Face" --width 400 --height 300');
  await ok('rect face ink box --box 0,0,100,100 --fill none --stroke-cap butt --stroke-join miter');
  await ok('fill face ink --at 50,50 --stroke #000000 --stroke-join bevel');
  const doc = (await store.get('face', 'ai')).document;
  const find = (id) => /** @type {any} */ (doc.objects.find((o) => o.id === id));
  assert.deepEqual([find('box').strokeCap, find('box').strokeJoin], ['butt', 'miter']);
  assert.deepEqual([find('box_stroke').strokeCap, find('box_stroke').strokeJoin], [undefined, 'bevel'], 'round is the default, not written');
  assert.equal(find('box_fill').strokeJoin, undefined, 'only the stroke part takes it');
  assert.match((await aia.run('rect face ink b2 --box 0,0,10,10 --stroke-cap flat')).text, /--stroke-cap is one of: round, square, butt/);
  assert.match(await ok('guide path'), /strokeJoin.*one of round, miter, bevel/);
});

test('aia edge hides and shows a stretch of a stroke by two points, on an element and on a shape that follows a line', async () => {
  await ok('new "Face" --width 400 --height 300');
  await ok('rect face ink box --box 0,0,100,100 --names a,b,c,d');
  assert.match(await ok('edge face box box.b box.c --hide'), /Hid the stroke of box between box\.b and box\.c\./);
  await ok('fill face ink --at 50,50 --fill none --stroke #ff0000');
  // The shape's stroke, between two of the square's points: by index, so they get names.
  assert.match(await ok('edge face box_stroke box.c box.d --hide'), /between box\.c and box\.d/);
  let doc = (await store.get('face', 'ai')).document;
  const find = (id) => /** @type {any} */ (doc.objects.find((o) => o.id === id));
  assert.deepEqual(find('box').hiddenEdges, [['box.b', 'box.c']]);
  assert.deepEqual(find('box_stroke').hiddenEdges, [['box.c', 'box.d']]);
  assert.match(await ok('edge face box box.c box.b --show'), /Showed/);
  doc = (await store.get('face', 'ai')).document;
  assert.equal(find('box').hiddenEdges, undefined);
  assert.match((await aia.run('edge face box box.a box.c --hide')).text, /no stretch between these two points/);
  assert.match((await aia.run('edge face box box.a box.b')).text, /--hide or --show/);
  assert.match((await aia.run('edge face box box.a box.b --show')).text, /shown already/);
  assert.match(await ok('guide points'), /aia edge face head head\.2 head\.3 --hide/);
});

test('aia edge says when the line still draws over a shape’s stroke, when a part has no stroke, and that a part has no stroke', async () => {
  await ok('new "Face" --width 400 --height 300');
  await ok('rect face ink box --box 0,0,100,100 --names a,b,c,d');
  await ok('fill face ink --at 50,50 --stroke #ff0000');
  assert.match(await ok('edge face box_stroke box.c box.d --hide'), /box still draws its own stroke over it: to leave only the fill, aia edge face box box\.c box\.d --hide/);
  assert.doesNotMatch(await ok('edge face box box.c box.d --hide'), /still draws/);
  assert.match(await ok('edge face box_fill box.a box.b --hide'), /box_fill has no stroke/);
});

test('aia at says what is drawn at a place; aia edge hides a chain of stretches in one step; aia style restyles parts', async () => {
  await ok('new "Face" --width 400 --height 300');
  await ok('rect face ink box --box 0,0,100,100 --fill none --names a,b,c,d');
  await ok('fill face ink --at 50,50 --fill #f0c040 --stroke #cc3333 --stroke-width 6');
  const at = await ok('at face 50,0');
  assert.match(at, /At 50,0, from the top:\n1\. box: an element \(its own fill and stroke, one part\), in ink\n2\. box_stroke: a shape’s stroke \(on box\), in ink\n3\. box_fill: a shape’s fill \(on box\), in ink/);
  assert.match(await ok('at face 50,50'), /1\. box_fill: a shape’s fill/);
  assert.match(await ok('at face 300,250'), /Nothing is drawn at 300,250/);
  assert.match((await aia.run('at face 50')).text, /two numbers/);
  // Three sides in one step, on the line and then on the shape's stroke.
  assert.match(await ok('edge face box box.a box.b box.c box.d --hide'), /Hid the stroke of box on 3 stretches: box\.a – box\.b, box\.b – box\.c, box\.c – box\.d\./);
  assert.match(await ok('edge face box_stroke box.a box.b box.c box.d --hide'), /on 3 stretches/);
  let doc = (await store.get('face', 'ai')).document;
  const find = (id) => /** @type {any} */ (doc.objects.find((o) => o.id === id));
  assert.equal(find('box').hiddenEdges.length, 3);
  assert.equal(find('box_stroke').hiddenEdges.length, 3);
  assert.match((await aia.run('edge face box box.a box.b --hide')).text, /hidden already/);
  assert.match((await aia.run('edge face box box.a box.c --hide')).text, /no stretch between/);
  // Style of parts already drawn.
  assert.match(await ok('style face box_stroke --stroke-cap square --stroke-join bevel --stroke-width 8'), /Styled box_stroke: stroke-?Width|strokeWidth 8/);
  assert.match(await ok('style face box --stroke none'), /stroke none/);
  doc = (await store.get('face', 'ai')).document;
  assert.deepEqual([find('box_stroke').strokeCap, find('box_stroke').strokeJoin, find('box_stroke').strokeWidth, find('box').stroke], ['square', 'bevel', 8, null]);
  assert.match((await aia.run('style face box')).text, /Say what to change/);
  assert.match((await aia.run('style face nope --fill #000000')).text, /no part "nope"/);
  assert.match((await aia.run('style face box --stroke-cap flat')).text, /--stroke-cap is one of/);
});

/** A PNG's size, from its header. @param {Buffer} png */
const pngSize = (png) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

test('aia bounds and the answers of drawing commands say where things are on the artboard', async () => {
  await ok('new "Face" --width 800 --height 600');
  assert.match(await ok('ellipse face ink head --box 250,120,300,360'), /head: box 250,120,300,360 · center 400,300/);
  await ok('ellipse face ink eye_l --box 310,244,60,40');
  // The other side, mirrored across the middle of the artboard.
  assert.match(await ok('copy face eye_l --mirror 400'), /eye_l_2: box 430,244,60,40 · center 460,264/);
  assert.match(await ok('move face head.0 --by 0,-20'), /head: box 250,100,300,380/);
  assert.match(await ok('transform face eye_l --move 0,10'), /eye_l: box 310,254,60,40/);
  const all = await ok('bounds face');
  assert.match(all, /^Artboard 800 × 600/);
  assert.match(all, /\nink: box .* \(vector layer\)\n {2}head: box 250,100,300,380/);
  // Also in a turned layer, a box drawn with --box lands where it says.
  const turned = await ok('transform face ink --rotate 90');
  assert.match(turned, /ink: box /);
  assert.match(await ok('rect face ink mouth --box 340,375,120,30'), /mouth: box 340,375,120,30/);
  assert.match(await ok('bounds face ink'), /transformed, .*in its own coordinates/);
  assert.match((await aia.run('bounds face nope')).text, /no object "nope"/);
});

test('aia render says what region it shows and its scale; a grid, a closer look, only some parts', async () => {
  await ok('new "Face" --width 800 --height 600');
  await ok('ellipse face ink head --box 250,120,300,360');
  await ok('ellipse face ink eye_l --box 310,244,60,40');
  const whole = await aia.run('render face --width 400');
  assert.match(whole.text, /400 × 300 px showing the whole artboard \(800 × 600\); 1 px = 2 units\./);
  const grid = await aia.run('render face --grid');
  assert.match(grid.text, /grid every 100 units, numbered on the top and left/);
  assert.ok(grid.image);
  assert.equal(pngSize(grid.image).width, 834, 'the margin with the numbers is added to the image');
  assert.match((await aia.run('render face --grid 50 --labels')).text, /grid every 50 units/);
  const close = await aia.run('render face --crop eye_l --grid');
  assert.match(close.text, /showing the region 298,232,84,64 of the 800 × 600 artboard; 1 unit = 9\.52 px/);
  assert.match((await aia.run('render face --crop 300,200,100,50')).text, /region 300,200,100,50 .* 1 unit = 8 px \(8×\)/);
  assert.match((await aia.run('render face --only eye_l')).text, /; only eye_l\./);
  const shape = await aia.run('render face --silhouette --width 80');
  assert.match(shape.text, /80 × 60 px .*; as a silhouette\./);
  assert.notDeepEqual(shape.image, (await aia.run('render face --width 80')).image);
  // A tall region keeps the image within the limit.
  const tall = await aia.run('render face --crop 0,0,10,600');
  assert.ok(tall.image && pngSize(tall.image).height <= 2000);
  assert.match((await aia.run('render face --crop 1,2,3')).text, /takes 4 numbers/);
  assert.match((await aia.run('render face --crop nope')).text, /no object "nope" \(--crop\)/);
  assert.match((await aia.run('render face --only')).text, /--only needs a value|needs ids/);
  assert.match((await aia.run('render face --grid 0.5')).text, /too many lines/);
});

test('aia export: the document or some objects, as png, svg, html or json', async () => {
  await ok('new "Face" --width 400 --height 300');
  await ok('rect face ink box --box 10,10,40,20 --stroke-width 4');
  await ok('rect face ink far --box 300,200,20,20');
  const png = await aia.run('export face box --format png --scale 2');
  assert.ok(png.ok && png.image, png.text);
  assert.deepEqual(pngSize(png.image), { width: 92, height: 52 });
  assert.match(png.text, /^face-box@2x\.png: .* KB, the region 7,7,46,26 of the artboard\./);
  const svg = await aia.run('export face box --format svg --background none');
  assert.ok(svg.file);
  assert.match(String(svg.file.data), /viewBox="7 7 46 26"/);
  assert.doesNotMatch(String(svg.file.data), /data-id="far"/);
  assert.doesNotMatch(String(svg.file.data), /<rect /, 'no background');
  // --context draws everything, not only the ids (what is outside the frame is cut off by it).
  assert.match(String((await aia.run('export face box --format svg --context')).file?.data), /data-id="far"/);
  const whole = await aia.run('export face --format svg');
  assert.match(String(whole.file?.data), /viewBox="0 0 400 300"/);
  assert.match(String((await aia.run('export face --format html')).file?.data), /aiaRuntime\.open\(/);
  assert.match((await aia.run('export face box --format html')).text, /whole document/);
  const runtime = await aia.run('export face --format runtime');
  assert.equal(runtime.file?.name, 'aia-runtime.js');
  assert.match(String(runtime.file?.data), /^\/\/ aia-studio runtime: plays a \.aia file[\s\S]*globalThis\.aiaRuntime = \{ createPlayer: runtime\.createPlayer, open: runtime\.openAia, load: runtime\.loadAia \}/);
  assert.match((await aia.run('export face box --format aia')).text, /aia is for the whole document/);
  assert.match((await aia.run('export face box --format runtime')).text, /runtime is for the whole document/);
  const component = await aia.run('export face --format component');
  assert.deepEqual(component.files?.map((f) => f.name), ['README.md', 'face.js', 'example.html', 'LICENCES.txt']);
  assert.match(component.text, /import \{ createFace, contract, instructions \}/);
  const page = await aia.run('export face --format test-page');
  assert.equal(page.file?.name, 'face-test.html');
  assert.match((await aia.run('export face box --format component')).text, /component is for the whole document/);
  assert.match((await aia.run('export face --format component --scale 2')).text, /component takes --voice, --ears, --personality/);
  assert.match((await aia.run('personality face')).text, /has no personality written/);
  assert.match((await aia.run('personality face "Curious." "Never scolds."')).text, /face has its personality/);
  assert.equal((await aia.run('personality face')).text, 'Curious.\nNever scolds.');
  assert.ok((await aia.run('export face --format component')).files?.some((f) => f.name === 'personality.md'));
  assert.ok(!(await aia.run('export face --format component --personality none')).files?.some((f) => f.name === 'personality.md'));
  assert.match((await aia.run('personality face --none')).text, /no personality now/);
  const json = await aia.run('export face ink --format json');
  assert.deepEqual(JSON.parse(String(json.file?.data ?? '[]')).map((/** @type {any} */ o) => o.id), ['ink', 'box', 'far']);
  assert.match((await aia.run('export face --format mov')).text, /--format is one of: png, svg, html, json, component, test-page, aia, runtime, project, mp4, webm, gif/);
  assert.match((await aia.run('export face --format gif')).text, /no scene to film/);
  assert.match((await aia.run('export face nope --format png')).text, /no object "nope"/);
  assert.match((await aia.run('export face --format png --scale 40')).text, /over 8000 px/);
  assert.match((await aia.run('export face --format png --background white')).text, /only none/);
});

test('aia export: a scene as mp4, webm or gif, made by ffmpeg from the same frames as render (decision 17)', async () => {
  await ok('new "Clip" --width 101 --height 61');
  await ok('rect clip ink box --box 10,10,20,20');
  await ok('key clip slide --at 0 ink.x=0');
  await ok('key clip slide --at 1 ink.x=60');
  const mp4 = await aia.run('export clip --format mp4 --fps 10');
  assert.ok(mp4.ok && mp4.file && Buffer.isBuffer(mp4.file.data), mp4.text);
  assert.equal(mp4.file.name, 'clip-slide.mp4');
  assert.equal(mp4.file.data.subarray(4, 8).toString('latin1'), 'ftyp');
  // A scene that plays once ends on its last moment: 1 s at 10 fps is 11 frames; odd sides are padded for the mp4.
  assert.match(mp4.text, /the scene slide: 1 s, 11 frames at 10 fps, 101 × 61 px\./);
  const gif = await aia.run('export clip --format gif --scale 0.5 --background none');
  assert.ok(gif.file && Buffer.isBuffer(gif.file.data));
  assert.equal(gif.file.data.subarray(0, 6).toString('latin1'), 'GIF89a');
  assert.match(gif.text, /16 frames at 15 fps, 51 × 31 px/);
  const webm = await aia.run('export clip --format webm --fps 5');
  assert.ok(webm.file && Buffer.isBuffer(webm.file.data));
  assert.equal(webm.file.data.subarray(0, 4).toString('hex'), '1a45dfa3');
  await ok('clip clip wave --puppet --duration 1');
  assert.match((await aia.run('export clip --format mp4')).text, /the scene slide:/, 'the only scene, puppet clips aside');
  await ok('key clip other --at 0.5 ink.y=0');
  assert.match((await aia.run('export clip --format mp4')).text, /Say which scene to film: slide, other/);
  assert.match((await aia.run('export clip --format mp4 --clip wave')).text, /wave is a puppet clip, not a scene/);
  assert.match((await aia.run('export clip --format mp4 --clip nope')).text, /no scene called "nope"/);
  assert.match((await aia.run('export clip --format mp4 --clip slide --background none')).text, /An mp4 has no clear background/);
  assert.match((await aia.run('export clip box --format gif --clip slide')).text, /films a whole scene/);
  assert.match((await aia.run('export clip --format gif --clip slide --fps 90')).text, /fps is a whole number from 1 to 60/);
  assert.match((await aia.run('export clip --format gif --clip slide --scale 0.001')).text, /under 2 px/);
  // Each format takes only its own flags: the rest is refused, not ignored.
  assert.match((await aia.run('export clip --format png --clip slide --at 1')).text, /--clip does nothing for png; png takes --scale, --background, --context/);
  assert.match((await aia.run('export clip --format png --at 1')).text, /--at does nothing for png \(a moment of a clip as an image: aia render/);
  assert.match((await aia.run('export clip --format mp4 --clip slide --context')).text, /--context does nothing for mp4/);
  assert.match((await aia.run('export clip --format runtime --clip slide')).text, /runtime takes no other flags/);
  // The web page plays a scene over and over, from its .aia.
  const page = String((await aia.run('export clip --format html --clip other')).file?.data);
  assert.match(page, /"format":"aia"/);
  // other plays once (1 s): it starts again a second after its end.
  assert.match(page, /player\.play\("other"\);\nsetInterval\(\(\) => player\.play\("other"\), 2000\);/);
  assert.match((await aia.run('export clip --format html --clip wave')).text, /--clip for html names a scene it plays \(scenes: slide, other\)/);
});

test('a video is as big as its frames are drawn, whatever the rounding (part 7 closing)', async () => {
  // 800 × 605 at 1.3: 1040 wide, and 786.5 rounds one way here and another in resvg; the frames' own size is used.
  await ok('new "Tall" --width 800 --height 605');
  await ok('rect tall ink box --box 10,10,40,40');
  await ok('key tall slide --at 0 ink.x=0');
  await ok('key tall slide --at 0.4 ink.x=300');
  const doc = (await store.get('tall', 'ai')).document;
  const plan = videoPlan(doc, { format: 'gif', fps: 5, scale: 1.3 });
  assert.ok(!('problem' in plan));
  const video = await filmScene(doc, {}, plan);
  assert.equal(video.frames, 6, '1 s at 5 fps, ending on its last moment');
  assert.equal(video.width, 1040);
  assert.ok(Math.abs(video.height - 787) <= 1, String(video.height));
  assert.equal(video.data.readUInt16LE(8), video.height, 'the gif says the same height');
});

test('small fixes from the "after" test: rename, copy --id, ids shared by layers and parts, reorder answers', async () => {
  await ok('new "Face" --width 800 --height 600');
  await ok('ellipse face ink head --box 250,120,300,360');
  await ok('ellipse face ink ear_l --box 205,224,50,80');
  await ok('name face ear_l.0 ear_l_1');
  await ok('name face ear_l.1 tip');
  // A named copy, mirrored: the core's point names follow the copy, names given by hand stay.
  assert.match(await ok('copy face ear_l --id ear_r --mirror 400'), /Made ear_r, on top of ink [\s\S]*ear_r: box 545,224,50,80/);
  const ear = /** @type {any} */ ((await store.get('face', 'ai')).document.objects.find((o) => o.id === 'ear_r'));
  assert.deepEqual(ear.vertices.map((/** @type {any} */ v) => v.name).filter(Boolean), ['ear_r_1', 'tip']);
  assert.match((await aia.run('copy face ear_l --id a,b')).text, /2 names for 1 part/);
  assert.match((await aia.run('copy face ear_l --id head')).text, /"head" is already a part in ink/);
  // Ids are shared by layers and parts: said plainly, not as an operation the AI never wrote.
  assert.match((await aia.run('rect face bar bar --box 0,0,10,10')).text, /cannot be called bar like its layer/);
  assert.match((await aia.run('rect face ink ink --box 0,0,10,10')).text, /like its layer/);
  assert.match((await aia.run('ops face [{"op":"create","type":"vector","id":"head"}]')).text, /already taken by a part \(layers and parts share one set of ids\)/);
  // Rename, with what follows it.
  await ok('ellipse face lines ring --box 0,0,100,100 --fill none');
  await ok('fill face lines --at 50,50 --fill #f0c090');
  assert.match(await ok('rename face ring hoop'), /^Renamed: ring → hoop, ring_fill → hoop_fill\./);
  assert.match((await aia.run('rename face nope x')).text, /no object "nope"/);
  // Reordering is a change.
  assert.match(await ok('ops face [{"op":"move","target":"ear_r","parent":"ink","index":0}]'), /moved in the order: ear_r\./);
  assert.match(await ok('ops face [{"op":"move","target":"ear_r","parent":"ink","index":0}]'), /Nothing changed\./);
  assert.match(await ok('at face 400,300'), /an element \(its own fill and stroke, one part\)/);
});
