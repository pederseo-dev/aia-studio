// Acting a script (script.js) on the live layer (live.js), as decision 21 in docs/roadmap.md: a clock goes over the
// text letter by letter, moves the mouth with it (the lipsync param, lipsync.js) and does each mark when it reaches it.
// No DOM and no clock of its own, as live.js: the editor's ▶ Live, the component and `aia render --say` act alike.
//
//   const acting = createActing({ delay: 0.3 });
//   say(acting, doc, 'Hello {mood: happy} there'); finish(acting);     // or piece by piece, then finish
//   act(acting, live, doc, dt);                                        // instead of advance(live, doc, dt)
//
// To match a voice: `delay` (it starts later), `duration` (the whole script stretches to the audio's length) and
// syncTo(acting, letter) (the voice says which letter of the clean text it is at). A voice of the character's own leads it
// (`led`): the script has no clock, and is where the voice puts it (src/runtime/speaker.js).

import { contractOf } from './contract.js';
import { findObject } from './document.js';
import { drawingsOf } from './drawings.js';
import { advance, glide, play, playError, stop } from './live.js';
import { actionOf, createReader, read } from './script.js';
import { lipsyncOf, mouthShapes } from './lipsync.js';
import { SHORTEST, mouthAt, mouthTrack } from './mouthTrack.js';
import { isGesture } from './pose.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./live.js').Live} Live
 * @typedef {{ mark: string, at: number, t: number, action?: import('./script.js').Action, problem?: string }} ScriptMark
 *   at: the letter of the clean text it is before; t: its time in the script; problem: why it does nothing
 * @typedef {{ text: string, starts: number[], length: number, marks: ScriptMark[], now: number, delay: number,
 *   duration: number | null, spent: number, pace: number, done: number, ended: boolean, led: boolean, held: boolean, mouth: string | null,
 *   heard: Heard | null, track: { of: unknown[], shown: import('./mouthTrack.js').Shown[] } | null, reader: import('./script.js').Reader }} Acting
 *   starts: the time each letter of the text starts; length: the seconds of it all; now: where it is, in seconds of
 *   the script; spent: the seconds acted, after the delay; pace: script seconds for each second; done: how many marks were reached; ended: no more text comes; led: the
 *   character's own voice moves it, until it lets go; held: that voice is about to speak and is not heard yet; mouth: the shape set last;
 *   heard: the piece that voice is saying; track: the mouths of it (or of the text, with no voice), and what they were made of
 * @typedef {{ letters: [number, number][], quiet: [number, number][], noises: [number, number][], seconds: number, at: number }} Heard a piece as it is
 *   heard, in seconds from its start: letters: when each letter of the clean text sounds (Infinity: it ended); quiet: when nothing does;
 *   noises: when it makes a sound that is no word, as a laugh; at: now
 */

/** Letters a second, as a calm voice speaks. */
export const LETTERS_PER_SECOND = 14;
const LETTER = 1 / LETTERS_PER_SECOND;

/** The pause of the space after a comma and after the end of a sentence, in seconds. */
const COMMA = 0.22;
const SENTENCE = 0.45;

/** The seconds the mouth takes from a shape to the next, and a param a mark sets to its value. */
const MOUTH_GLIDE = 0.07;
export const MARK_GLIDE = 0.35;

/** What a digit, or a letter of another alphabet, does with the mouth: it opens and closes through these. */
const GENERIC = ['a', 'e', 'o'];

/** @param {{ delay?: number, duration?: number | null, led?: boolean }} [options] seconds @returns {Acting} */
export const createActing = ({ delay = 0, duration = null, led = false } = {}) => ({
  text: '', starts: [], length: 0, marks: [], now: 0, delay: Number.isFinite(delay) ? Math.max(0, delay) : 0,
  // An <audio> not loaded yet says NaN, and one that streams, Infinity: neither is a length to fit.
  duration: duration && Number.isFinite(duration) && duration > 0 ? duration : null, spent: 0, pace: 1, done: 0, ended: false, led, held: led, mouth: null, heard: null, track: null, reader: createReader(),
});

/** The punctuation of alphabets that write no space after it: the pause is its own. */
const WIDE = { stop: /[。！？]/, comma: /[，、；：]/ };

/** What closes a sentence's quotes or brackets: the pause after it is the one of what is inside. */
const CLOSER = /["'”’»)\]]/;

/** The character that says how long the next space is: the last one, past closing quotes. @param {string} text */
const lastOf = (text) => text.replace(/["'”’»)\]]+$/, '').at(-1) ?? '';

/** How long a character takes, by the one before it. @param {string} char @param {string} before */
function lengthOf(char, before) {
  if (/\s/.test(char)) return char === '\n' || /[.!?…]/.test(before) ? SENTENCE : /[,;:]/.test(before) ? COMMA : LETTER;
  if (WIDE.stop.test(char)) return SENTENCE;
  if (WIDE.comma.test(char)) return COMMA;
  if (/\p{N}/u.test(char)) return 4 * LETTER; // "7" is said "seven"
  if (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(char)) return 2.5 * LETTER; // a syllable
  return /\p{L}/u.test(char) ? LETTER : 0;
}

/**
 * Adds to what it says: the whole script, or its next piece. @param {Acting} acting @param {Doc} doc @param {string} chunk
 */
export function say(acting, doc, chunk) {
  if (acting.ended) throw new Error('This script ended: start another');
  const contract = contractOf(doc);
  for (const piece of read(acting.reader, chunk)) {
    if ('text' in piece) {
      // An accent on its own joins its letter, also one that came in the piece before.
      let text = piece.text.normalize('NFC');
      if (/^\p{M}/u.test(text) && acting.text) {
        const joined = (acting.text.slice(-1) + text).normalize('NFC');
        acting.text = acting.text.slice(0, -1) + joined[0];
        text = joined.slice(1);
      }
      // By UTF-16 unit, as a voice counts letters; a pair's second half takes no time.
      let before = lastOf(acting.text.slice(-8));
      for (const char of text) {
        for (let i = 0; i < char.length; i++) acting.starts.push(acting.length);
        acting.length += lengthOf(char, before);
        if (!CLOSER.test(char)) before = char;
      }
      acting.text += text;
      continue;
    }
    const action = actionOf(contract, piece.mark);
    const found = { mark: piece.mark, at: acting.text.length, t: acting.length };
    if ('problem' in action) acting.marks.push({ ...found, problem: action.problem });
    else {
      acting.marks.push({ ...found, action });
      if (action.do === 'wait') acting.length += action.seconds;
    }
  }
}

/** No more text comes: it ends when it gets to the end. @param {Acting} acting */
export function finish(acting) {
  if (acting.ended) return;
  acting.ended = true;
  // What is left of it takes what is left of `duration`: known only now, when it came in pieces.
  const [script, seconds] = [acting.length - acting.now, (acting.duration ?? 0) - acting.spent];
  if (script > 0 && seconds > 0) acting.pace = script / seconds;
  if (acting.reader.open !== null) acting.marks.push({ mark: acting.reader.open, at: acting.text.length, t: acting.length, problem: 'it is not closed with }' });
}

/** Whether it said and did it all. @param {Acting} acting */
export const isOver = (acting) => acting.ended && !acting.led && acting.done >= acting.marks.length && acting.now >= acting.length - 1e-9;

/** The letter it is at (the text's length at the end). @param {Acting} acting */
export function letterAt(acting) {
  const { starts, now } = acting;
  let lo = 0;
  let hi = starts.length;
  // The last letter that started, by halves.
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= now + 1e-9) lo = mid + 1;
    else hi = mid;
  }
  if (now >= acting.length - 1e-9) return starts.length;
  return Math.max(0, lo - 1);
}

/**
 * The voice is at a letter of the clean text: the script goes there. The marks it skips are done on the next step; one
 * already done is not done again when it goes back.
 * @param {Acting} acting @param {number} letter
 */
export function syncTo(acting, letter) {
  if (!Number.isFinite(letter)) return;
  acting.delay = 0;
  acting.now = letter >= acting.starts.length ? acting.length : (acting.starts[Math.max(0, Math.floor(letter))] ?? 0);
}

/**
 * The mouth's shape at a letter, or undefined to leave it as it is.
 * @param {Acting} acting @param {ReturnType<typeof mouthShapes>} shapes @param {number} i
 * @param {number} spent seconds of the script since the letter started
 */
function shapeOf(acting, shapes, i, spent) {
  if (i >= acting.text.length) return shapes.rest;
  const char = String.fromCodePoint(acting.text.codePointAt(i) ?? 32);
  // A pause closes it: a stop between sentences or a wait, not the space between two words.
  if (/\s/.test(char)) return lengthOf(char, lastOf(acting.text.slice(Math.max(0, i - 8), i))) > LETTER ? shapes.rest : undefined;
  // A voice may stay at the sign itself, as before a wait.
  if (WIDE.stop.test(char) || WIDE.comma.test(char) || /[.,;:!?…]/.test(char) || CLOSER.test(char)) return shapes.rest;
  if (spent > lengthOf(char, '') + 1e-9) return shapes.rest;
  const letter = char.normalize('NFD')[0].toLowerCase();
  if (/[a-z]/.test(letter)) return shapes.letters[letter] ?? shapes.letters[shapes.borrowed[letter]];
  if (!/[\p{L}\p{N}]/u.test(char)) return undefined;
  const vowel = GENERIC[(i + Math.floor(spent / LETTER)) % GENERIC.length];
  return shapes.letters[vowel] ?? shapes.letters[shapes.borrowed[vowel]];
}

/** The letter a shape is for, with no accent ('' for silence, a digit or another alphabet). @param {string} char */
const plain = (char) => /^[a-z]/.exec(char.normalize('NFD').toLowerCase())?.[0] ?? '';

/**
 * The mouths of the piece that is heard, by its sound; or, with no voice, of the text, by its letters.
 * @param {Acting} acting @param {import('./document.js').DocObject} param the lipsync @param {string} rest
 * @param {number} least the least time a mouth shows
 */
function trackOf(acting, param, rest, least) {
  const { heard, text, starts, length, pace } = acting;
  const of = [param, heard?.letters, text, length, pace, least];
  if (acting.track?.of.every((x, i) => x === of[i])) return acting.track.shown;
  const shapes = mouthShapes(param);
  /** @type {import('./mouthTrack.js').Cue[]} */
  let cues = [];
  if (heard) {
    cues = heard.letters.map(([t, letter]) => {
      const i = Math.floor(letter);
      // Part of a number: how far into it, without the {wait} that may follow.
      const spent = letter > i ? (letter - i) * Math.min((starts[i + 1] ?? length) - starts[i], lengthOf(text[i], '')) : 0;
      return { t, shape: shapeOf(acting, shapes, i, spent), letter: plain(text[i] ?? '') };
    });
    // A laugh or a sob has no letters: the mouth opens, and shuts where it is not heard.
    const open = shapes.letters.a ?? shapes.letters[shapes.borrowed.a];
    for (const [from] of heard.noises) cues.push({ t: from, shape: open ?? rest, letter: open ? 'a' : '' });
    if (heard.noises.length) cues.sort((a, b) => a.t - b.t);
  } else {
    for (let i = 0; i < starts.length; i++) {
      const takes = (starts[i + 1] ?? length) - starts[i];
      const own = /\s/.test(text[i]) ? takes : Math.min(takes, lengthOf(String.fromCodePoint(text.codePointAt(i) ?? 32), ''));
      // A digit, or a letter said longer, goes through several shapes.
      for (let spent = 0; spent < own - 1e-9; spent += LETTER) {
        cues.push({ t: (starts[i] + spent) / pace, shape: shapeOf(acting, shapes, i, spent), letter: plain(text[i]) });
        if (/\s/.test(text[i])) break;
      }
      // What is left of its time is a {wait}.
      if (takes > own + 1e-9) cues.push({ t: (starts[i] + own) / pace, shape: rest, letter: '' });
    }
  }
  const shown = mouthTrack(cues, heard ? heard.seconds : length / pace, rest, heard?.quiet, least);
  acting.track = { of, shown };
  return shown;
}

/** What the clock of a sound may be off by, in seconds: a mouth lasts this much over a drawing, so none falls between two. */
const CLOCK = 0.01;

/** @param {Acting} acting @param {Live} live @param {Doc} doc @param {number} ahead the seconds of the frame still to come */
function moveMouth(acting, live, doc, ahead) {
  const param = lipsyncOf(doc);
  const rest = param && mouthShapes(param).rest;
  if (!param || typeof rest !== 'string') return;
  // Between two pieces of its voice nothing is heard.
  let at = acting.heard ? acting.heard.at - ahead : acting.led ? null : acting.now / acting.pace;
  const drawing = drawingsOf(doc) ? 1 / drawingsOf(doc) : 0;
  // A drawing shows the mouth of its middle: the change goes to the nearest one, as a key does.
  if (at !== null) at = Math.max(0, at) + drawing / 2;
  const shown = at === null ? undefined : mouthAt(trackOf(acting, param, rest, drawing ? Math.max(SHORTEST, drawing + CLOCK) : SHORTEST), at);
  const shape = shown?.shape ?? rest;
  if (shape === acting.mouth) return;
  acting.mouth = shape;
  // From its own moment, not the frame's: so it lasts what it has to, whatever the frames. In drawings, it is there at once.
  glide(live, doc, { [param.id]: shape }, drawing ? 0 : MOUTH_GLIDE, shown && at !== null ? at - shown.from : 0);
}

/** @param {Live} live @param {Doc} doc @param {import('./script.js').Action} action */
function doAction(live, doc, action) {
  // A pause is the clock's, and how it speaks, the voice's.
  if (action.do === 'wait' || action.do === 'voice') return;
  const found = findObject(doc, action.id);
  if (!found) return;
  if (action.do === 'set') glide(live, doc, { [action.id]: action.value }, MARK_GLIDE);
  else if (action.do === 'play') {
    // One made a pose or a scene meanwhile plays no more. The background that is on goes on: each script may ask for it.
    const on = !isGesture(found) && live.playing.some((p) => p.clip === action.id && p.stopAt === null);
    if (!on && !playError(doc, action.id)) play(live, doc, action.id);
  } else stop(live, doc, action.id);
}

/**
 * Moves the script and the live layer on by dt seconds, each mark at its own moment inside them.
 * @param {Acting} acting @param {Live} live @param {Doc} doc @param {number} dt
 * @param {number} [ahead] the seconds of the frame still to come, when it is moved on in several steps: the voice is there already
 */
export function act(acting, live, doc, dt, ahead = 0) {
  let left = Math.max(0, dt);
  if (acting.led) {
    advance(live, doc, left);
    // The marks at the words it is about to say wait for them.
    const until = acting.now + (acting.held ? -1e-6 : 1e-9);
    while (acting.marks[acting.done]?.t <= until) {
      const { action } = acting.marks[acting.done++];
      if (action) doAction(live, doc, action);
    }
    return moveMouth(acting, live, doc, ahead);
  }
  const { pace } = acting;
  if (acting.delay > 0) {
    const waited = Math.min(acting.delay, left);
    acting.delay -= waited;
    left -= waited;
    advance(live, doc, waited);
    if (acting.delay > 0) return;
  }
  acting.spent += left;
  for (;;) {
    const mark = acting.marks[acting.done];
    const until = mark ? Math.max(0, (mark.t - acting.now) / pace) : Infinity;
    if (until > left) break;
    advance(live, doc, until);
    acting.now = Math.max(acting.now, mark.t);
    left -= until;
    acting.done++;
    if (mark.action) doAction(live, doc, mark.action);
  }
  advance(live, doc, left);
  // With no more text yet, it waits at the end of what it has.
  acting.now = Math.min(acting.length, acting.now + left * pace);
  moveMouth(acting, live, doc, 0);
}

/** Leaves a script where it is, for another or for good: the mouth closes, what it set and plays goes on. @param {Live} live @param {Doc} doc */
export function hush(live, doc) {
  const param = lipsyncOf(doc);
  const rest = param && mouthShapes(param).rest;
  if (param && rest !== null && rest !== undefined && param.id in live.params) glide(live, doc, { [param.id]: rest }, drawingsOf(doc) ? 0 : MOUTH_GLIDE);
}
