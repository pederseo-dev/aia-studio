// The sprite sheet for games (decision 20): which moments its frames are, one frame size and place for all of them,
// the pivot, the JSON as Aseprite writes it, and the files the CLI and the editor get.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';
import { createAia } from '../server/aia.js';
import { exportFile } from '../server/export.js';
import { svgToPng, tintToPng } from '../server/png.js';
import { guide } from '../src/core/guide.js';
import { sheetSvg, spritePlan, spriteTimes, tintSvg } from '../src/core/sprites.js';

/** @typedef {import('../src/core/sprites.js').SpritePlan} SpritePlan */

const schema = loadSchema();
/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let store;
/** @type {ReturnType<typeof createAia>} */
let aia;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-sprites-'));
  store = createStore({ folder, schema });
  aia = createAia({ store, schema });
});
afterEach(() => fs.rm(folder, { recursive: true, force: true }));

/** @param {string} command */
async function ok(command) {
  const result = await aia.run(command);
  assert.ok(result.ok, result.text);
  return result;
}

/** A box that walks (a loop, there and back), hits (once) and breathes (a pingpong), with a named point at its foot. */
async function hero() {
  await ok('new "Hero" --width 200 --height 200');
  await ok(
    'ops hero [{"op":"create","type":"vector","id":"ink"},{"op":"create","type":"path","id":"body","parent":"ink","props":{"strokeWidth":4,"vertices":[{"x":80,"y":60},{"x":120,"y":60},{"x":120,"y":160,"name":"foot"},{"x":80,"y":160}]}}]',
  );
  await ok('key hero walk --at 0.25 ink.x=20');
  await ok('key hero walk --at 0.5 ink.x=0');
  await ok('clip hero walk --duration 0.5 --loop loop');
  await ok('key hero hit --at 0.4 ink.x=-30.5 ink.rotation=20');
  await ok('clip hero hit --duration 0.4');
  await ok('key hero breathe --at 0.5 ink.y=-10');
  await ok('clip hero breathe --duration 0.5 --loop pingpong');
}

const read = async () => (await store.get('hero', 'user')).document;

/** @param {import('../src/core/sprites.js').SpriteOptions} options */
async function plan(options) {
  const made = spritePlan(await read(), options);
  assert.ok(!('problem' in made), 'problem' in made ? made.problem : '');
  return /** @type {SpritePlan} */ (made);
}

/** The alpha of a sheet's pixels. @param {SpritePlan} p */
function alphaOf(p) {
  const { pixels, width, height } = new Resvg(sheetSvg(p, () => null)).render();
  assert.deepEqual([width, height], [p.sheet.width, p.sheet.height]);
  return (/** @type {number} */ x, /** @type {number} */ y) => pixels[(y * width + x) * 4 + 3];
}

const near = (/** @type {number[]} */ got, /** @type {number[]} */ want) => {
  assert.equal(got.length, want.length);
  got.forEach((t, i) => assert.ok(Math.abs(t - want[i]) < 1e-9, `${got} is not ${want}`));
};

test('the frames of a clip, by its loop: their moments, and times that add up to its length', () => {
  const clip = (/** @type {Record<string, unknown>} */ props) => /** @type {any} */ ({ id: 'c', type: 'clip', ...props });
  const loop = spriteTimes(clip({ duration: 0.5, loop: 'loop' }), 12);
  near(loop.times, [0, 1, 2, 3, 4, 5].map((i) => (i * 0.5) / 6));
  assert.equal(loop.ms.reduce((a, b) => a + b), 500);
  // A length that is not whole frames is shared out: 0.7 s at 12 fps is 8 frames of 87.5 ms, not of 83.
  const odd = spriteTimes(clip({ duration: 0.7, loop: 'loop' }), 12);
  assert.equal(odd.times.length, 8);
  assert.equal(odd.ms.reduce((a, b) => a + b), 700);
  near(spriteTimes(clip({ duration: 0.4 }), 10).times, [0, 0.1, 0.2, 0.3, 0.4]);
  near(spriteTimes(clip({ duration: 0.5, loop: 'pingpong' }), 4).times, [0, 0.25, 0.5]);
  near(spriteTimes(clip({ duration: 1, usage: 'pose' }), 12).times, [1]);
  near(spriteTimes(clip({ duration: 0.01, loop: 'loop' }), 12).times, [0]);
  near(spriteTimes(clip({ duration: 0.01 }), 12).times, [0, 0.01]);
});

test('every frame has one size, does not overlap another, and the drawing never touches its edge', async () => {
  await hero();
  for (const scale of [1, 1.5, 3]) {
    for (const padding of [0, 2]) {
      const p = await plan({ clips: ['walk', 'hit', 'breathe'], scale, padding });
      assert.equal(p.frames.length, 6 + 6 + 7);
      const alpha = alphaOf(p);
      const taken = new Uint8Array(p.sheet.width * p.sheet.height);
      let [left, right, top, bottom] = [p.width, 0, p.height, 0];
      for (const f of p.frames) {
        for (const n of [f.x, f.y]) assert.ok(Number.isInteger(n));
        assert.ok(f.x >= padding && f.y >= padding && f.x + p.width + padding <= p.sheet.width && f.y + p.height + padding <= p.sheet.height);
        for (let y = 0; y < p.height; y++) {
          for (let x = 0; x < p.width; x++) {
            if (taken[(f.y + y) * p.sheet.width + f.x + x]++) assert.fail('frames overlap');
            if (!alpha(f.x + x, f.y + y)) continue;
            [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
          }
        }
      }
      // One clear pixel around, and no more than the curve of a round join leaves.
      assert.ok(left >= 1 && top >= 1 && right <= p.width - 2 && bottom <= p.height - 2, `${left},${top},${right},${bottom} in ${p.width} × ${p.height}`);
      assert.ok(left <= 2 && top <= 1 + 2 * scale && right >= p.width - 3 && bottom >= p.height - 2 - 2 * scale, 'the frame is not bigger than it needs');
    }
  }
});

test('the frame has room for a stroke its layer scales, and for sharp corners', async () => {
  await ok('new "Hero" --width 200 --height 200');
  await ok(
    'ops hero [{"op":"create","type":"vector","id":"ink","props":{"scaleX":2,"scaleY":0.5}},{"op":"create","type":"path","id":"spike","parent":"ink","props":{"strokeWidth":10,"strokeJoin":"miter","vertices":[{"x":80,"y":100},{"x":100,"y":40},{"x":120,"y":100}]}}]',
  );
  const p = await plan({});
  const alpha = alphaOf(p);
  const { x, y } = p.frames[0];
  for (let i = 0; i < p.width; i++) assert.equal(alpha(x + i, y) + alpha(x + i, y + p.height - 1), 0);
  for (let i = 0; i < p.height; i++) assert.equal(alpha(x, y + i) + alpha(x + p.width - 1, y + i), 0);
});

test('the pivot is a named point or a place, in px of the frame, the same whatever the scale', async () => {
  await hero();
  for (const scale of [1, 3]) {
    const p = await plan({ clips: ['walk', 'hit'], scale, pivot: 'body.foot' });
    const back = { x: p.region.x + p.pivot.x / scale, y: p.region.y + p.pivot.y / scale };
    assert.ok(Math.abs(back.x - 120) < 1e-6 && Math.abs(back.y - 160) < 1e-6, JSON.stringify(back));
    assert.deepEqual((await plan({ clips: ['walk', 'hit'], scale, pivot: '120,160' })).pivot, p.pivot);
  }
  const none = await plan({ clips: ['walk'] });
  assert.deepEqual(none.pivot, { x: Math.round(none.width / 2), y: none.height });
});

test('aia export --format sprites: the PNG and its JSON, the same each time, and the document as it was', async () => {
  await hero();
  const before = [await read(), await store.history('hero')];
  const command = 'export hero --format sprites --clips walk,hit,breathe --scale 3 --pivot body.foot';
  const made = await ok(command);
  const [png, json] = made.files ?? [];
  assert.deepEqual([png.name, json.name], ['hero.png', 'hero.json']);
  const sheet = JSON.parse(String(json.data));
  const bytes = Buffer.from(/** @type {Uint8Array} */ (png.data));
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [sheet.meta.size.w, sheet.meta.size.h]);
  assert.equal(sheet.meta.image, 'hero.png');
  assert.equal(sheet.meta.scale, '3');
  assert.deepEqual(sheet.meta.frameTags, [
    { name: 'walk', from: 0, to: 5, direction: 'forward' },
    { name: 'hit', from: 6, to: 11, direction: 'forward', repeat: '1' },
    { name: 'breathe', from: 12, to: 18, direction: 'pingpong' },
  ]);
  const { w, h } = sheet.frames[0].frame;
  assert.deepEqual(sheet.frames[7], {
    filename: 'hit 1',
    frame: { ...sheet.frames[7].frame, w, h },
    rotated: false,
    trimmed: false,
    spriteSourceSize: { x: 0, y: 0, w, h },
    sourceSize: { w, h },
    duration: sheet.frames[7].duration,
  });
  assert.deepEqual(sheet.meta.slices[0].keys[0].bounds, { x: 0, y: 0, w, h });
  const again = await ok(command);
  assert.deepEqual(again.files, made.files);
  assert.deepEqual([await read(), await store.history('hero')], before);
  assert.match(made.text, /19 frames of/);
  assert.doesNotMatch(made.text, /jump/);
});

test('a still drawing, a pose and only some objects; a loop that does not close is said', async () => {
  await hero();
  const still = JSON.parse(String((await ok('export hero --format sprites')).files?.[1].data));
  assert.equal(still.frames.length, 1);
  assert.deepEqual(still.meta.frameTags, []);
  await ok('rect hero ink far --box 180,10,15,15');
  const all = await plan({ clips: ['walk'] });
  const some = await plan({ clips: ['walk'], ids: ['body'] });
  assert.ok(some.width < all.width);
  await ok('clip hero up --pose');
  await ok('key hero up --at 1 ink.y=-40');
  assert.equal((await plan({ clips: ['up'] })).frames.length, 1);
  await ok('key hero drift --at 0.5 ink.x=20');
  await ok('clip hero drift --duration 0.5 --loop loop');
  assert.match((await ok('export hero --format sprites --clips walk,drift')).text, /Note: drift loops but does not end as it starts/);
});

test('what a sprite sheet refuses, saying why', async () => {
  await hero();
  const refused = async (/** @type {string} */ flags, /** @type {RegExp} */ why) => {
    const result = await aia.run(`export hero --format sprites ${flags}`);
    assert.equal(result.ok, false);
    assert.match(result.text, why);
  };
  await refused('--clips walk,nope', /no clip called "nope" \(clips: walk, hit, breathe\)/);
  await refused('--clips walk,walk', /walk is twice/);
  await refused('--pivot feet', /"feet" is not a pivot/);
  await refused('--pivot body.heel', /no point "body\.heel" \(body has these points: body\.foot\)/);
  await refused('--clips walk --scale 30', /over 4096: use a smaller scale \(now 30\), a lower fps \(now 12\)/);
  await refused('--fps 0.5', /fps is a whole number/);
  await refused('--padding -1', /--padding is a whole number/);
  await refused('--background none', /--background does nothing for sprites/);
  await refused('--clip walk', /--clip does nothing for sprites/);
  await refused('--out hero.gif', /--out names two files/);
  assert.match((await aia.run('export hero --format png --clips walk')).text, /--clips does nothing for png/);
});

test('a picture many frames use goes into the sheet once, and shows in each', async () => {
  await ok('new "Hero" --width 100 --height 100');
  const red = svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#ff0000"/></svg>', 8);
  const { src } = await store.saveAsset('hero', 'red.png', red);
  await ok(`ops hero [{"op":"create","type":"image","id":"pic","props":{"src":"${src}","width":20,"height":20}}]`);
  await ok('key hero go --at 1 pic.x=30');
  const p = await plan({ clips: ['go'], fps: 4 });
  const url = (await store.assetUrls('hero', await read()))[src];
  const svg = sheetSvg(p, () => url);
  assert.equal(svg.split('data:image/png').length, 2);
  const { pixels, width } = new Resvg(svg).render();
  p.frames.forEach((f, i) => {
    const at = ((f.y + 11) * width + f.x + 11 + Math.round(7.5 * i)) * 4;
    assert.deepEqual([...pixels.subarray(at, at + 4)], [255, 0, 0, 255], `frame ${i}`);
  });
});

test('the CLI writes both files where --out says, and the JSON names its PNG', async () => {
  await hero();
  const cli = path.resolve('bin/aia.js');
  const out = path.join(folder, 'game', 'personaje');
  const said = execFileSync(process.execPath, [cli, 'export', 'hero', '--format', 'sprites', '--clips', 'walk', '--out', out, '--documents', folder], { encoding: 'utf8' });
  assert.match(said, /personaje\.png and personaje\.json: 6 frames/);
  assert.deepEqual((await fs.readdir(path.join(folder, 'game'))).sort(), ['personaje.json', 'personaje.png']);
  assert.equal(JSON.parse(await fs.readFile(`${out}.json`, 'utf8')).meta.image, 'personaje.png');
});

test('the editor gets both files in one .zip', async () => {
  await hero();
  const file = await exportFile(store, 'hero', await read(), { format: 'sprites', clips: ['walk'] });
  assert.deepEqual([file.name, file.mime], ['hero.zip', 'application/zip']);
  const where = path.join(folder, 'hero.zip');
  await fs.writeFile(where, file.data);
  const data = Buffer.from(/** @type {Uint8Array} */ (file.data));
  // Read back by its directory: two stored files, with their bytes and the check of each.
  assert.equal(data.readUInt32LE(data.length - 22), 0x06054b50);
  let at = data.readUInt32LE(data.length - 6);
  for (const want of file.sprites?.files ?? []) {
    assert.equal(data.readUInt32LE(at), 0x02014b50);
    const [size, length, start] = [data.readUInt32LE(at + 24), data.readUInt16LE(at + 28), data.readUInt32LE(at + 42)];
    assert.equal(data.toString('utf8', at + 46, at + 46 + length), want.name);
    assert.deepEqual(data.subarray(start + 30 + length, start + 30 + length + size), Buffer.from(/** @type {any} */ (want.data)));
    at += 46 + length;
  }
  assert.equal(at, data.length - 22);
});

/** The RGBA of a PNG, read back by drawing it at its size (opaque black and white tell its color and opacity). @param {Uint8Array} png */
function pixelsOf(png) {
  const data = Buffer.from(png);
  const [w, h] = [data.readUInt32BE(16), data.readUInt32BE(20)];
  const image = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><image href="data:image/png;base64,${data.toString('base64')}" width="${w}" height="${h}" style="image-rendering:optimizeSpeed"/></svg>`).render();
  return (/** @type {number} */ x, /** @type {number} */ y) => [...image.pixels.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];
}

/** A shirt with a skin behind it, an arm in front, and a hat switch with two hats. */
async function dressed() {
  await ok('new "Hero" --width 200 --height 200');
  const part = (/** @type {string} */ id, /** @type {string} */ parent, /** @type {number[]} */ [x, y, w, h], fill = '#ffffff') => ({
    op: 'create', type: 'path', id, parent,
    props: { fill, stroke: null, vertices: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] },
  });
  const ops = [
    { op: 'create', type: 'vector', id: 'ink' },
    part('skin', 'ink', [40, 40, 80, 100], '#aa8866'),
    part('shirt', 'ink', [50, 60, 60, 60], '#c0c0c0'),
    part('arm', 'ink', [70, 50, 20, 60], '#aa8866'),
    { op: 'create', type: 'switch', id: 'hat' },
    { op: 'create', type: 'vector', id: 'cap', parent: 'hat' },
    part('cap_top', 'cap', [60, 30, 40, 10], '#0000ff'),
    { op: 'create', type: 'vector', id: 'straw', parent: 'hat' },
    part('straw_top', 'straw', [30, 20, 100, 20], '#ffff00'),
  ];
  const result = await aia.run(['ops', 'hero', JSON.stringify(ops)]);
  assert.ok(result.ok, result.text);
}

test('--tint: a second sheet with only what is seen of some parts, in grays', async () => {
  await dressed();
  const made = await ok('export hero --format sprites --tint shirt --out hero');
  assert.deepEqual(made.files?.map((f) => f.name), ['hero.png', 'hero.tint.png', 'hero.json']);
  const [png, tint, json] = made.files ?? [];
  const meta = JSON.parse(String(json.data)).meta;
  assert.equal(meta.tintImage, 'hero.tint.png');
  const bytes = Buffer.from(/** @type {Uint8Array} */ (tint.data));
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [meta.size.w, meta.size.h]);
  const p = await plan({ tint: ['shirt'] });
  const seen = pixelsOf(/** @type {Uint8Array} */ (tint.data));
  const drawn = pixelsOf(/** @type {Uint8Array} */ (png.data));
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([p.frames[0].x + x - p.region.x, p.frames[0].y + y - p.region.y]);
  assert.deepEqual(seen(...at(55, 100)), [192, 192, 192, 255], 'the shirt, in its gray');
  assert.equal(seen(...at(80, 80))[3], 0, 'the arm in front cuts it');
  assert.deepEqual(drawn(...at(80, 80)), [0xaa, 0x88, 0x66, 255]);
  assert.equal(seen(...at(80, 115))[3], 255, 'under the arm it is seen again');
  assert.equal(seen(...at(45, 50))[3], 0, 'the skin is not in it');
  // Without a tint, nothing new.
  assert.equal((await ok('export hero --format sprites')).files?.length, 2);
  assert.doesNotMatch(String((await ok('export hero --format sprites')).files?.[1].data), /tintImage/);
});

test('--tint keeps half-covered pixels: alone, a part’s tint is as opaque as its drawing', async () => {
  await ok('new "Hero" --width 100 --height 100');
  await ok('ellipse hero ink shirt --box 20.3,20.7,40.5,30.2');
  await ok('ellipse hero ink arm --box 40,10,20,60');
  const read2 = async (/** @type {string[]} */ ids) => {
    const p = await plan({ ids, tint: ['shirt'] });
    const drawn = new Resvg(sheetSvg(p, () => null)).render().pixels;
    const tint = pixelsOf(tintToPng(tintSvg(p, () => null), p.sheet.width));
    return { p, drawn, tint };
  };
  const { p, drawn, tint } = await read2(['shirt']);
  let soft = 0;
  for (let y = 0; y < p.sheet.height; y++) {
    for (let x = 0; x < p.sheet.width; x++) {
      const alpha = drawn[(y * p.sheet.width + x) * 4 + 3];
      if (alpha > 0 && alpha < 255) soft++;
      assert.ok(Math.abs(tint(x, y)[3] - alpha) <= 2, `${x},${y}: ${tint(x, y)[3]} for ${alpha}`);
    }
  }
  assert.ok(soft > 20);
});

test('--tint of a picture, and one that covers it', async () => {
  await ok('new "Hero" --width 100 --height 100');
  const square = (/** @type {string} */ color) => svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="${color}"/></svg>`, 8);
  await store.saveAsset('hero', 'shirt.png', square('#808080'));
  await store.saveAsset('hero', 'arm.png', square('#ff0000'));
  await aia.run(['ops', 'hero', JSON.stringify([
    { op: 'create', type: 'image', id: 'shirt', props: { src: 'shirt.png', width: 40, height: 40 } },
    { op: 'create', type: 'image', id: 'arm', props: { src: 'arm.png', width: 20, height: 40 } },
  ])]);
  const tint = pixelsOf(/** @type {Uint8Array} */ ((await ok('export hero --format sprites --tint shirt')).files?.[1].data));
  assert.equal(tint(13, 20)[3], 0);
  const [gray, , , alpha] = tint(33, 20);
  assert.ok(Math.abs(gray - 128) <= 1 && alpha === 255, `${gray} ${alpha}`);
});

test('--switch shows a variant in the sheet only; a clip that keys the switch wins', async () => {
  await dressed();
  const before = await read();
  const colorAt = async (/** @type {import('../src/core/sprites.js').SpriteOptions} */ options, /** @type {number} */ frame) => {
    const p = await plan(options);
    const f = p.frames[frame];
    return pixelsOf(svgToPng(sheetSvg(p, () => null), p.sheet.width))(f.x + 80 - p.region.x, f.y + 35 - p.region.y).slice(0, 3);
  };
  const [blue, yellow] = [[0, 0, 255], [255, 255, 0]];
  assert.deepEqual(await colorAt({}, 0), blue);
  assert.deepEqual(await colorAt({ switches: { hat: 'straw' } }, 0), yellow);
  await ok('key hero doff --at 0 hat.active=cap');
  await ok('key hero nod --at 1 ink.y=5');
  assert.deepEqual(await colorAt({ clips: ['doff', 'nod'], fps: 1, switches: { hat: 'straw' } }, 0), blue, 'the clip keys it');
  assert.deepEqual(await colorAt({ clips: ['doff', 'nod'], fps: 1, switches: { hat: 'straw' } }, 2), yellow);
  assert.equal((await ok('export hero --format sprites --switch hat=straw')).ok, true);
  assert.deepEqual((await read()).objects.filter((o) => o.type !== 'clip'), before.objects);
});

test('what --switch and --tint refuse, saying why', async () => {
  await dressed();
  const refused = async (/** @type {string} */ flags, /** @type {RegExp} */ why) => {
    const result = await aia.run(`export hero --format sprites ${flags}`);
    assert.equal(result.ok, false, flags);
    assert.match(result.text, why);
  };
  await refused('--switch ink=cap', /no switch called "ink" \(switches: hat\)/);
  await refused('--switch hat=beret', /hat has no variant "beret" \(variants: cap, straw\)/);
  await refused('--switch hat', /--switch takes switches and their variant/);
  await refused('--tint sleeve', /no part or layer called "sleeve"/);
  await refused('--tint straw', /straw is not drawn in these frames/);
  assert.ok((await aia.run('export hero --format sprites --switch hat=straw --tint straw')).ok);
  assert.match((await ok('export hero --format sprites --tint cap')).text, /Note: what is tinted is dark/);
  assert.doesNotMatch((await ok('export hero --format sprites --tint shirt')).text, /dark/);
});

test('a frame on a key shows what the key changes at once, the end too', async () => {
  await ok('new "Hero" --width 100 --height 100');
  await ok('rect hero ink body --box 20,20,40,40');
  await ok('rect hero ink other --box 20,20,40,40');
  const shows = async (/** @type {string} */ clip, /** @type {number} */ fps) =>
    (await plan({ clips: [clip], fps })).frames.map((f) => f.doc.objects.find((o) => o.id === 'body')?.visible !== false);
  await ok('key hero flash --at 0 body.visible=true');
  await ok('key hero flash --at 0.1 body.visible=false');
  await ok('clip hero flash --duration 0.3');
  assert.deepEqual(await shows('flash', 10), [true, false, false, false]);
  await ok('key hero end --at 0 body.visible=true');
  await ok('key hero end --at 0.9 body.visible=false');
  await ok('clip hero end --duration 0.9');
  assert.deepEqual((await shows('end', 10)).slice(-2), [true, false]);
  await ok('clip hero end --duration 1000000000');
  const made = spritePlan(await read(), { clips: ['end'] });
  assert.match('problem' in made ? made.problem : '', /frames is over/);
});

test('a repeated point does not hide a sharp corner from the frame', async () => {
  const size = async (/** @type {{ x: number, y: number }[]} */ vertices) => {
    await fs.rm(folder, { recursive: true, force: true });
    await ok('new "Hero" --width 200 --height 200');
    const ops = [
      { op: 'create', type: 'vector', id: 'ink' },
      { op: 'create', type: 'path', id: 'tip', parent: 'ink', props: { strokeWidth: 20, strokeJoin: 'miter', vertices } },
    ];
    assert.ok((await aia.run(['ops', 'hero', JSON.stringify(ops)])).ok);
    const p = await plan({});
    return [p.width, p.height];
  };
  const [a, b, c] = [{ x: 70, y: 150 }, { x: 100, y: 70 }, { x: 130, y: 150 }];
  const plain = await size([a, b, c]);
  assert.deepEqual(await size([a, b, { ...b }, c]), plain);
  assert.deepEqual(await size([a, b, { x: 100.002, y: 70 }, c]), plain);
  assert.deepEqual(await size([b, c, a, { ...b }]), plain);
});

test('a loop that turns all the way round does not jump; flags without a value and odd names are refused', async () => {
  await hero();
  await ok('key hero spin --at 1 ink.rotation=360');
  await ok('clip hero spin --duration 1 --loop loop');
  assert.equal((await plan({ clips: ['spin'] })).tags[0].jumps, false);
  for (const flag of ['clips', 'pivot', 'tint', 'switch']) {
    const result = await aia.run(`export hero --format sprites --scale 2 --${flag}`);
    assert.equal(result.ok, false);
    assert.match(result.text, new RegExp(`--${flag} needs a value`));
  }
  for (const out of ['sub/', '.', '..', '.png', 'hero.gif']) assert.equal((await aia.run(['export', 'hero', '--format', 'sprites', '--out', out])).ok, false, out);
  assert.equal((await ok('export hero --format sprites --out hero.v2')).files?.[0].name, 'hero.v2.png');
});

test('the guide’s code colors a part as if it were drawn in that color, edges included', async () => {
  const code = String(guide(schema, 'sprites'));
  const dye = new Function(`${code.slice(code.indexOf('  function dye('), code.indexOf('  function dyed('))}; return dye;`)();
  await ok('new "Hero" --width 100 --height 100');
  await ok('ellipse hero ink shirt --box 20.3,20.7,40.5,50.2');
  await ok('ellipse hero ink arm --box 40,10,20,60');
  await aia.run(['ops', 'hero', JSON.stringify([
    { op: 'set', target: 'shirt', props: { fill: '#ffffff', stroke: null } },
    { op: 'set', target: 'arm', props: { fill: '#203040', stroke: null } },
  ])]);
  const p = await plan({ tint: ['shirt'] });
  const flat = (/** @type {Uint8Array} */ premultiplied) => {
    const out = Uint8ClampedArray.from(premultiplied);
    for (let i = 0; i < out.length; i += 4) for (let c = 0; c < 3; c++) out[i + c] = out[i + 3] ? (out[i + c] * 255) / out[i + 3] : 0;
    return out;
  };
  const shot = (/** @type {SpritePlan} */ of) => flat(new Resvg(sheetSvg(of, () => null)).render().pixels);
  const read1 = (/** @type {Uint8Array} */ png) => {
    const { pixels, width } = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${p.sheet.width}" height="${p.sheet.height}"><image href="data:image/png;base64,${Buffer.from(png).toString('base64')}" width="${p.sheet.width}" height="${p.sheet.height}" style="image-rendering:optimizeSpeed"/></svg>`).render();
    assert.equal(width, p.sheet.width);
    return flat(pixels);
  };
  const [got, tint] = [shot(p), read1(tintToPng(tintSvg(p, () => null), p.sheet.width))];
  dye(got, tint, [224, 48, 48]);
  await ok('ops hero [{"op":"set","target":"shirt","props":{"fill":"#e03030"}}]');
  const want = shot(await plan({}));
  let worst = 0;
  for (let i = 0; i < want.length; i += 4) if (want[i + 3] > 32) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(want[i + c] - got[i + c]));
  assert.ok(worst <= 8, `off by ${worst}`);
});

test('a PNG or SVG of some parts has room for a stroke its layer scales, and for sharp corners', async () => {
  const part = async (/** @type {Record<string, unknown>} */ layer, /** @type {Record<string, unknown>} */ props) => {
    await fs.rm(folder, { recursive: true, force: true });
    await ok('new "Hero" --width 200 --height 200');
    const ops = [{ op: 'create', type: 'vector', id: 'ink', props: layer }, { op: 'create', type: 'path', id: 'part', parent: 'ink', props }];
    const made = await aia.run(['ops', 'hero', JSON.stringify(ops)]);
    assert.ok(made.ok, made.text);
    const file = (await ok('export hero part --format svg --background none')).file;
    const { pixels, width, height } = new Resvg(String(file?.data)).render();
    let edge = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (x === 0 || y === 0 || x === width - 1 || y === height - 1) edge = Math.max(edge, pixels[(y * width + x) * 4 + 3]);
    return { edge, width, height };
  };
  const square = [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }];
  assert.equal((await part({ scaleX: 4, scaleY: 4 }, { strokeWidth: 10, vertices: square })).edge, 0);
  const tip = [{ x: 70, y: 150 }, { x: 100, y: 70 }, { x: 130, y: 150 }];
  assert.equal((await part({}, { strokeWidth: 20, strokeJoin: 'miter', vertices: tip })).edge, 0);
  // One that was right keeps its frame: 20 of box, half the stroke and 1 on each side.
  assert.deepEqual(await part({}, { strokeWidth: 4, strokeJoin: 'round', vertices: square }), { edge: 0, width: 26, height: 26 });
  // A hidden part still has a frame.
  assert.ok((await part({}, { visible: false, vertices: square })).width > 20);
});
