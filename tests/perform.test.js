// Scripts (decision 21): the text with its marks, whole or in pieces, acted on the live layer with fixed times.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { evaluate } from '../src/core/pose.js';
import { contractOf } from '../src/core/contract.js';
import { advance, createLive, glide, isBusy, momentOf, play, set, shownOf, stop } from '../src/core/live.js';
import { actionOf, createReader, read } from '../src/core/script.js';
import { act, createActing, finish, hush, isOver, letterAt, say, syncTo } from '../src/core/perform.js';
import { placeMark, renamedInScript, suggest } from '../src/core/scriptEdit.js';

const schema = loadSchema();
const near = (/** @type {unknown} */ n) => Math.round(Number(n) * 1000) / 1000;
const pose = (/** @type {Record<string, unknown>} */ tracks) => ({ usage: 'pose', tracks });
const at1 = (/** @type {unknown} */ value) => [{ t: 1, value }];

/** A mouth switch that both the lipsync and the mood change, brows the mood moves, a wave, a dance, a breath, a blink. */
const doc = applyOps(schema, newDocument(), [
  { op: 'create', type: 'switch', id: 'mouth' },
  { op: 'create', type: 'vector', id: 'm_shut', parent: 'mouth' },
  { op: 'create', type: 'vector', id: 'm_a', parent: 'mouth' },
  { op: 'create', type: 'vector', id: 'm_smile', parent: 'mouth' },
  { op: 'create', type: 'vector', id: 'brows' },
  { op: 'create', type: 'vector', id: 'hand' },
  { op: 'create', type: 'clip', id: 'say_a', props: pose({ mouth: { active: at1('m_a') } }) },
  { op: 'create', type: 'clip', id: 'say_m', props: pose({ mouth: { active: at1('m_shut') } }) },
  { op: 'create', type: 'clip', id: 'smile', props: pose({ mouth: { active: at1('m_smile') }, brows: { y: at1(-10) } }) },
  { op: 'create', type: 'clip', id: 'frown', props: pose({ brows: { y: at1(20) } }) },
  { op: 'create', type: 'param', id: 'viseme', props: { kind: 'lipsync', options: ['rest', 'a', 'm'], stops: [{ at: 'a', pose: 'say_a' }, { at: 'm', pose: 'say_m' }] } },
  { op: 'create', type: 'param', id: 'mood', props: { kind: 'enum', options: ['neutral', 'happy', 'sad'], stops: [{ at: 'happy', pose: 'smile' }, { at: 'sad', pose: 'frown' }] } },
  { op: 'create', type: 'param', id: 'laugh', props: { min: 0, max: 100 } },
  { op: 'create', type: 'param', id: 'look', props: { kind: 'pad' } },
  { op: 'create', type: 'clip', id: 'wave', props: { usage: 'puppet', tracks: { hand: { rotation: at1(30) } } } },
  { op: 'create', type: 'clip', id: 'dance', props: { usage: 'puppet', loop: 'loop', fade: 0 } },
  { op: 'create', type: 'clip', id: 'breathe', props: { usage: 'puppet', loop: 'loop' } },
  { op: 'create', type: 'clip', id: 'lids', props: { usage: 'puppet', loop: 'now-and-then', duration: 0.2, fade: 0 } },
]).document;

/** Every piece of a script read in chunks. @param {string[]} chunks */
function pieces(chunks) {
  const reader = createReader();
  const all = chunks.flatMap((c) => read(reader, c));
  return { text: all.map((p) => ('text' in p ? p.text : '')).join(''), marks: all.flatMap((p) => ('mark' in p ? [p.mark] : [])), open: reader.open };
}

/** A script ready to act. @param {string} text @param {Parameters<typeof createActing>[0]} [options] */
function script(text, options) {
  const acting = createActing(options);
  say(acting, doc, text);
  finish(acting);
  return acting;
}

const plays = (/** @type {import('../src/core/live.js').Live} */ live) => shownOf(live, doc).map((s) => s.clip);

test('a script reads the same whole or letter by letter: clean text, its marks apart', () => {
  const text = 'Hola {mood: happy} ¡qué bueno!\nHi {wave}, you {wait: 0.5}{dance:false} there {wave}';
  const whole = pieces([text]);
  assert.equal(whole.text, 'Hola ¡qué bueno!\nHi, you there');
  assert.deepEqual(whole.marks, ['{mood: happy}', '{wave}', '{wait: 0.5}', '{dance:false}', '{wave}']);
  assert.deepEqual(pieces([...text]), whole);
  // A mark cut at the end waits; a brace that goes on and on is text.
  assert.equal(pieces(['a {moo']).open, '{moo');
  const long = `{${'x'.repeat(200)}`;
  assert.equal(pieces([long]).text, long);
  // One never closed does not take the next with it.
  assert.deepEqual(pieces(['a {moo {wave} b']).marks, ['{moo', '{wave}']);
  assert.deepEqual(pieces([...'a {moo {wave} b']), pieces(['a {moo {wave} b']));
  assert.match(/** @type {any} */ (actionOf(contractOf(doc), '{moo')).problem, /not closed/);
});

test('a mark is checked against the contract: kept in its range, or ignored with why', () => {
  const contract = contractOf(doc);
  const action = (/** @type {string} */ mark) => /** @type {any} */ (actionOf(contract, mark));
  assert.deepEqual(action('{laugh: 150}'), { do: 'set', id: 'laugh', value: 100, taken: '{laugh: 100}' });
  assert.deepEqual(action('{wait: 99}'), { do: 'wait', seconds: 30, taken: '{wait: 30}' });
  assert.deepEqual(action('{Mood: "Happy"}'), { do: 'set', id: 'mood', value: 'happy' });
  assert.deepEqual(action('{look: 1, -3}'), { do: 'set', id: 'look', value: { x: 1, y: -1 }, taken: '{look: 1, -1}' });
  assert.deepEqual(action('{wave}'), { do: 'play', id: 'wave' });
  assert.deepEqual(action('{dance: true}'), { do: 'play', id: 'dance' });
  assert.deepEqual(action('{dance: false}'), { do: 'stop', id: 'dance' });
  assert.deepEqual(action('{wait: 0.5}'), { do: 'wait', seconds: 0.5 });
  for (const [mark, why] of /** @type {[string, RegExp][]} */ ([
    ['{fly}', /there is no "fly"/], ['{constructor}', /there is no/], ['{smile}', /there is no "smile"/], ['{laugh: much}', /number from 0 to 100/], ['{laugh}', /number/],
    ['{mood: angry}', /one of neutral, happy, sad/], ['{look: 1}', /x, y/], ['{wave: 3}', /true or false/], ['{wait}', /seconds/], ['{viseme: a}', /the text moves it/], ['{a b}', /a mark is/],
  ])) assert.match(action(mark).problem, why, mark);
});

test('each mark is done when the text reaches it, whatever the size of the frames', () => {
  const acting = script('Mama {wave} mama. {wait: 1} {dance} Ma {fly}');
  assert.equal(acting.text, 'Mama mama. Ma');
  assert.deepEqual(acting.marks.map((m) => !!m.problem), [false, false, false, true]);
  const [wave, , dance] = acting.marks;
  assert.equal(near(wave.t), near(4 / 14));
  assert.ok(dance.t - wave.t > 1, 'after the wait');
  const live = createLive();
  act(acting, live, doc, wave.t - 0.01);
  assert.deepEqual(plays(live), []);
  // One long frame goes past both: each started at its own moment.
  act(acting, live, doc, dance.t + 0.01 - wave.t + 0.05);
  assert.deepEqual(plays(live), ['dance'], 'the wave played its second and left');
  assert.equal(near(shownOf(live, doc)[0].t), 0.05);
  act(acting, live, doc, 5);
  assert.ok(isOver(acting));
  assert.equal(live.params.viseme, 'rest');
  assert.deepEqual(plays(live), ['dance'], 'a loop goes on after the script');
});

test('the text moves the mouth; it closes at a pause and at the end', () => {
  const acting = script('ma {wait: 1} ma');
  const live = createLive();
  const step = 1 / 14;
  act(acting, live, doc, step / 2);
  assert.equal(live.params.viseme, 'm');
  act(acting, live, doc, step);
  assert.equal(live.params.viseme, 'a');
  act(acting, live, doc, 0.5);
  assert.equal(live.params.viseme, 'rest');
  act(acting, live, doc, 3);
  assert.equal(live.params.viseme, 'rest');
  // Accents, digits and other alphabets move it too; an emoji takes no time.
  for (const [text, shape] of [['á', 'a'], ['7', 'a'], ['я', 'a']]) {
    const one = createLive();
    act(script(text), one, doc, 0.01);
    assert.equal(one.params.viseme, shape, text);
  }
  assert.equal(script('👋').length, 0);
});

test('delay, duration and sync match a voice', () => {
  const live = createLive();
  const late = script('mama', { delay: 0.3 });
  act(late, live, doc, 0.3);
  assert.equal(late.now, 0);
  const long = script('mama mama {wave} mama', { duration: 10 });
  act(long, live, doc, 5);
  assert.equal(near(long.now / long.length), 0.5);
  act(long, live, doc, 5);
  assert.ok(isOver(long));
  // The voice is ahead: the marks it skipped are done; going back does not do them again.
  const synced = script('mama {wave} mama mama');
  const fresh = createLive();
  syncTo(synced, 10);
  act(synced, fresh, doc, 0);
  assert.equal(letterAt(synced), 10);
  assert.deepEqual(plays(fresh), ['wave']);
  stop(fresh, doc);
  advance(fresh, doc, 1);
  syncTo(synced, 0);
  act(synced, fresh, doc, 0.5);
  assert.deepEqual(plays(fresh), []);
});

test('a script in pieces waits at its end for more', () => {
  const acting = createActing();
  const live = createLive();
  say(acting, doc, 'ma {wa');
  act(acting, live, doc, 5);
  assert.ok(!isOver(acting));
  assert.equal(live.params.viseme, 'rest');
  say(acting, doc, 've} ma');
  act(acting, live, doc, 0.01);
  assert.deepEqual(plays(live), ['wave']);
  say(acting, doc, ' {moo');
  finish(acting);
  assert.match(acting.marks[1].problem ?? '', /not closed/);
  act(acting, live, doc, 5);
  assert.ok(isOver(acting));
});

test('a mark blends an emotion into the next one, from where it is', () => {
  const live = createLive();
  const brows = () => near(evaluate(doc, momentOf(live, doc)).brows?.y ?? 0);
  glide(live, doc, { mood: 'happy' }, 0.4);
  assert.equal(brows(), 0);
  advance(live, doc, 0.2);
  assert.equal(brows(), -5);
  // Another one halfway: no jump.
  glide(live, doc, { mood: 'sad' }, 0.4);
  assert.equal(brows(), -5);
  advance(live, doc, 0.2);
  assert.equal(brows(), 7.5);
  advance(live, doc, 0.2);
  assert.equal(brows(), 20);
  // set still jumps, and a number and a point slide.
  set(live, { mood: 'neutral' });
  assert.equal(brows(), 0);
  glide(live, doc, { laugh: 100, look: { x: 1, y: 0 } }, 1);
  advance(live, doc, 0.5);
  assert.deepEqual(momentOf(live, doc).params?.laugh, 50);
  assert.deepEqual(momentOf(live, doc).params?.look, { x: 0.5, y: 0 });
});

test('the mouth shows over an emotion on the same switch while it talks, its own setup shape too; silent, the emotion', () => {
  const shown = (/** @type {import('../src/core/pose.js').Params} */ params) => evaluate(doc, { params }).mouth?.active;
  assert.equal(shown({ mood: 'happy', viseme: 'a' }), 'm_a');
  assert.equal(shown({ mood: 'happy', viseme: 'm' }), 'm_shut');
  assert.equal(shown({ mood: 'happy', viseme: 'rest' }), 'm_smile');
});

test('nothing starts by itself; a clip that plays now and then, once started, plays again until it is stopped', () => {
  const live = createLive(() => 0.5);
  advance(live, doc, 10);
  assert.deepEqual(plays(live), []);
  assert.ok(!isBusy(live));
  act(script('{lids} {breathe} ma'), live, doc, 0.05);
  const shows = () => shownOf(live, doc).some((s) => s.clip === 'lids' && s.weight > 0);
  assert.ok(shows(), 'at once');
  let blinks = 1;
  let on = true;
  for (let i = 0; i < 60 * 13; i++) {
    advance(live, doc, 1 / 60);
    if (shows() && !on) blinks++;
    on = shows();
  }
  assert.equal(blinks, 4, 'then every 4 s with this random');
  assert.deepEqual(plays(live), ['lids', 'breathe'], 'on between two times too, after the script');
  stop(live, doc, 'lids');
  advance(live, doc, 10);
  assert.deepEqual(plays(live), ['breathe']);
  stop(live, doc);
  advance(live, doc, 1);
  assert.ok(!isBusy(live));
});

test('one long step plays a now-and-then clip as many times as the frames would', () => {
  const [once, frames] = [createLive(() => 0.5), createLive(() => 0.5)];
  for (const live of [once, frames]) play(live, doc, 'lids');
  advance(once, doc, 20.5);
  for (let i = 0; i < 205; i++) advance(frames, doc, 0.1);
  assert.deepEqual(shownOf(once, doc).map((s) => [s.waiting, near(s.t)]), shownOf(frames, doc).map((s) => [s.waiting, near(s.t)]));
});

test('a mark for a clip of the background that is on lets it go on; a gesture plays again after itself', () => {
  const live = createLive();
  act(script('{breathe} {wave} ma'), live, doc, 0.4);
  act(script('{breathe} {wave} ma'), live, doc, 0);
  assert.deepEqual(shownOf(live, doc).map((s) => [s.clip, near(s.t)]), [['breathe', 0.4], ['wave', 0.4]]);
  advance(live, doc, 0.7);
  assert.deepEqual(shownOf(live, doc).map((s) => [s.clip, near(s.t)]), [['breathe', 1.1], ['wave', 0.1]]);
});

test('a clip made a pose, or deleted, while a script goes on is passed over', () => {
  const acting = script('ma {wave} ma {dance}');
  const live = createLive();
  act(acting, live, doc, 0.05);
  const changed = applyOps(schema, doc, [{ op: 'set', target: 'wave', props: { usage: 'pose' } }, { op: 'delete', target: 'dance' }]).document;
  act(acting, live, changed, 5);
  assert.ok(isOver(acting));
  assert.deepEqual(plays(live), []);
});

test('duration holds when the script came in pieces: what is left takes what is left of it', () => {
  const acting = createActing({ duration: 10 });
  const live = createLive();
  say(acting, doc, 'mama mama mama');
  act(acting, live, doc, 0.5);
  say(acting, doc, ' mama mama');
  finish(acting);
  act(acting, live, doc, 9.4);
  assert.ok(!isOver(acting));
  act(acting, live, doc, 0.11);
  assert.ok(isOver(acting));
});

test('pauses after a closing quote and in alphabets with no spaces; a space only goes where a mark was', () => {
  const length = (/** @type {string} */ text) => near(script(text).length);
  assert.equal(length('"ma." ma'), length('ma. ma'));
  assert.ok(length('你。好') > length('你好') + 0.4);
  assert.equal(script('Hello :) you {wave} !').text, 'Hello :) you!');
});

test('leaving a script closes the mouth and keeps the emotion', () => {
  const live = createLive();
  act(script('{mood: happy} mama mama'), live, doc, 0.1);
  hush(live, doc);
  assert.deepEqual([live.params.viseme, live.params.mood], ['rest', 'happy']);
});

test('typing a mark offers its names, then its values', () => {
  const contract = contractOf(doc);
  const writes = (/** @type {string} */ text, caret = text.length) => suggest(contract, text, caret)?.items.map((s) => s.write);
  assert.equal(writes('Hello '), undefined);
  assert.equal(writes('Hello {wave} '), undefined);
  const all = writes('Hello {') ?? [];
  for (const w of ['{mood: ', '{laugh: ', '{look: ', '{wave}', '{dance}', '{dance: false}', '{wait: ']) assert.ok(all.includes(w), w);
  assert.ok(!all.some((w) => w.includes('viseme')), 'the text moves the mouth');
  assert.deepEqual(writes('{hap'), ['{mood: happy}']);
  assert.deepEqual(writes('{Wa'), ['{wave}', '{wait: ']);
  assert.deepEqual(writes('{mood: '), ['{mood: neutral}', '{mood: happy}', '{mood: sad}']);
  assert.deepEqual(writes('{mood:s'), ['{mood: sad}']);
  assert.deepEqual(writes('{laugh: '), ['{laugh: 100}', '{laugh: 50}', '{laugh: 0}']);
  assert.deepEqual(writes('{laugh: 45'), ['{laugh: 45}']);
  assert.deepEqual(writes('{look: le'), ['{look: -1, 0}']);
  assert.deepEqual(writes('{nothing: '), []);
  // In a mark already closed it takes the whole of it; the next one is left alone.
  assert.deepEqual(suggest(contract, 'a {mood: happy} b', 9), { from: 2, to: 15, items: suggest(contract, 'a {mood: ', 9)?.items });
  assert.equal(suggest(contract, 'a {wa b {wave}', 5)?.to, 5);
  // Each full suggestion is a mark the contract takes.
  for (const text of ['{', '{mood: ', '{laugh: ', '{look: ', '{wait: ', '{dance: ']) {
    for (const s of suggest(contract, text, text.length)?.items ?? []) if (!s.more) assert.ok(!('problem' in actionOf(contract, s.write)), s.write);
  }
});

test('a mark picked from outside goes between words, never inside one or another mark', () => {
  const put = (/** @type {string} */ text, a = text.length, b = a) => {
    const { from, to, write } = placeMark(text, a, b, '{wave}');
    return text.slice(0, from) + write + text.slice(to);
  };
  assert.equal(put(''), '{wave} ');
  assert.equal(put('Hello'), 'Hello {wave} ');
  assert.equal(put('Hello, you', 2), 'Hello, {wave} you');
  assert.equal(put('a {mood: sad} b', 6), 'a {mood: sad} {wave} b');
  assert.equal(put('a {wa'), 'a {wave} ');
  assert.equal(put('a {mood: sad} b', 2, 13), 'a {wave} b');
  // A renamed clip takes its marks with it, and only them.
  assert.equal(renamedInScript('wave {wave} { Wave: false} {waves}', 'wave', 'hi'), 'wave {hi} { hi: false} {waves}');
});
