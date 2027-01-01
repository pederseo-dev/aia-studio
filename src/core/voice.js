// The voice of a character (decision 21 in docs/roadmap.md): which one the document has, and what of a script is said at
// once. No DOM: the sound is made and played by src/runtime/speaker.js, the same in the editor's Live and in an app.
//
// The voice leads the script: it is said in pieces, up to the end of a sentence or a {wait}, and while one is heard the
// script (perform.js) is where the voice is. So a {wait} is a real pause, and the mouth and the marks go with the sound.

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./perform.js').Acting} Acting
 * @typedef {'babble' | 'normal' | 'expressive'} VoiceKind
 * @typedef {{ kind: VoiceKind, speaker: string, pitch: number, speed: number, intensity: number }} Voice
 * @typedef {{ from: number, to: number, text: string, end: number, wait: number, manner: string, fresh: boolean }} Piece
 *   from, to: its letters in the script's clean text; end: the script's second it ends at; wait: the pause after it;
 *   manner: how it is said (manners.js); fresh: it starts to be said so
 * @typedef {{ letter: number, mark: number }} Cursor what was given already: letters, and marks up to a wait
 * @typedef {{ wav: Float32Array<ArrayBuffer>, marks: [number, number][], rate: number, from: number, seconds: number,
 *   noises?: [number, number][], gain?: number }} Sound
 *   a piece said, 24000 samples a second; marks: [second, letter of the piece] as each one starts; rate: how fast it is
 *   played (its pitch); from, seconds: the part that is played; noises: from when to when it is no word, as a laugh; gain:
 *   how much louder it is played (none: as loud as every other piece)
 */

import { NORMAL } from './manners.js';
import { ACTORS, SPEAKERS, VOICES } from './speakers.js';

/** Samples a second of every voice. */
export const SAMPLE_RATE = 24000;

/** A piece with no end of sentence is cut around here: the normal voice takes no more at once. */
const LONG = 280;

/** The document's properties that are the character's, its voice and its personality: Puppet's to set, the rest being Design's. */
export const CHARACTER_PROPS = new Set(['voice', 'voiceSpeaker', 'voicePitch', 'voiceSpeed', 'voiceIntensity', 'personality']);

/** @param {unknown} value */
const factor = (value) => (typeof value === 'number' && value > 0 ? Math.min(2, Math.max(0.5, value)) : 1);

/** The voice of a document, or null when it has none (the app gives the sound, or there is none). @param {Doc} doc @returns {Voice | null} */
export function voiceOf({ meta }) {
  const kind = meta.voice;
  if (kind !== 'babble' && kind !== 'normal' && kind !== 'expressive') return null;
  const speakers = speakersOf(kind);
  const speaker = String(meta.voiceSpeaker);
  return { kind, speaker: speakers.includes(speaker) ? speaker : speakers[0] ?? '', pitch: factor(meta.voicePitch), speed: factor(meta.voiceSpeed), intensity: typeof meta.voiceIntensity === 'number' ? meta.voiceIntensity : 1 };
}

/** Who can speak with each kind of voice, the first by default. @param {VoiceKind} kind @returns {string[]} */
export const speakersOf = (kind) => (kind === 'expressive' ? [...ACTORS, ...VOICES] : kind === 'normal' ? SPEAKERS : []);

/** What the name of each file of a voice ends with: the expressive one is cut in two, as some places take no file over 32 MB. @param {VoiceKind} kind */
export const partsOf = (kind) => (kind === 'expressive' ? ['', '-2'] : ['']);

/** About what the files of each voice weigh, in MB. @type {Record<VoiceKind, number>} */
export const VOICE_WEIGHT = { babble: 0.5, normal: 14, expressive: 60 };

/** Whether a voice says words (only in Spanish). @param {Voice | null | undefined} voice */
export const isSpoken = (voice) => voice?.kind === 'normal' || voice?.kind === 'expressive';

/** Letters a digit or a sign counts as: "7" is said "siete", and "%", "por ciento". */
const SAID_LONG = 10;

/** How many characters of a text are said at once at most. @param {string} text */
function roomOf(text) {
  let said = 0;
  for (let i = 0; i < text.length; i++) {
    said += /[\p{N}\p{S}%&@]/u.test(text[i]) ? SAID_LONG : 1;
    if (said > LONG) return i;
  }
  return text.length;
}

/** Where the first sentence of a text ends, or -1. @param {string} text */
function sentenceEnd(text) {
  const found = /[.!?…]+["'”’»)\]]*(?=\s)|[。！？]+|\n/.exec(text);
  const room = roomOf(text);
  if (found && found.index <= room) return found.index + found[0].length;
  if (text.length <= room) return -1;
  const start = text.slice(0, room);
  const comma = [...start.matchAll(/[,;:](?=\s)/g)].at(-1)?.index ?? 0;
  const space = start.lastIndexOf(' ');
  return (comma > 0 ? comma : space > 0 ? space : room - 1) + 1;
}

/** The script's second a letter starts at; a letter and a half is halfway to the next one. @param {Acting} acting @param {number} letter */
export function timeOf({ starts, length }, letter) {
  const i = Math.floor(letter);
  const at = (/** @type {number} */ n) => starts[n] ?? length;
  return at(i) + (letter - i) * (at(i + 1) - at(i));
}

/** The words of a text. @param {string} text */
const wordsIn = (text) => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

/** The expressive voice did not learn from sentences shorter than this, in words: they are said with the one beside them. */
const FEW = 4;

/** How a script is said at a letter: by the last {voice} before it. @param {Acting} acting @param {number} letter */
function mannerAt({ marks }, letter) {
  /** @type {{ manner: string, at: number }} */
  let found = { manner: NORMAL, at: -1 };
  for (const { at, action } of marks) {
    if (at > letter) break;
    if (action?.do === 'voice' && action.manner !== found.manner) found = { manner: action.manner, at };
  }
  return found;
}

/**
 * Where a piece that acts ends: the first sentence, with the ones after it while one of the two is short; or -1.
 * @param {string} rest @param {boolean} whole no more text of this piece comes @param {boolean} hurry nothing more is waited for
 */
function actedEnd(rest, whole, hurry) {
  let end = sentenceEnd(rest);
  while (end >= 0 && end < rest.length) {
    const more = rest.slice(end);
    const next = sentenceEnd(more);
    const to = next >= 0 ? end + next : whole ? rest.length : -1;
    const short = wordsIn(rest.slice(0, end)) < FEW;
    if (to < 0) return short && !hurry ? -1 : end;
    if (!(short || wordsIn(rest.slice(end, to)) < FEW) || roomOf(rest.slice(0, to)) < to) return end;
    end = to;
  }
  // A short one at the end of what there is: what comes next may go with it.
  return end === rest.length && !whole && !hurry && wordsIn(rest) < FEW ? -1 : end;
}

/**
 * The next piece to say, or null when there is none yet (its sentence has not ended, or the script did). It moves the cursor.
 * @param {Acting} acting @param {Cursor} cursor
 * @param {{ acts?: boolean, hurry?: boolean }} [options] acts: the voice does the manners, so a piece has only one;
 *   hurry: nothing is heard meanwhile, so a short sentence no longer waits for the next one
 * @returns {Piece | null}
 */
export function nextPiece(acting, cursor, { acts = false, hurry = false } = {}) {
  const { text, marks } = acting;
  const from = cursor.letter;
  const { manner, at: since } = acts ? mannerAt(acting, from) : { manner: NORMAL, at: -1 };
  const found = marks.findIndex((m, i) => i >= cursor.mark && m.action?.do === 'wait');
  const wait = marks[found];
  // Where it starts to speak in another way, before that wait.
  const turn = acts ? marks.find((m) => m.at > from && m.at < (wait?.at ?? Infinity) && mannerAt(acting, m.at).manner !== manner) : undefined;
  const until = turn?.at ?? wait?.at;
  const rest = text.slice(from, until ?? text.length);
  const whole = until !== undefined || acting.ended;
  const end = acts ? actedEnd(rest, whole, hurry) : sentenceEnd(rest);
  const piece = (/** @type {number} */ to, /** @type {number} */ ends, /** @type {number} */ pause) => {
    cursor.letter = to;
    return { from, to, text: text.slice(from, to), end: ends, wait: pause, manner, fresh: since === from };
  };
  if (end >= 0 && !(until !== undefined && end === rest.length)) return piece(from + end, timeOf(acting, from + end), 0);
  if (turn) return piece(turn.at, turn.t, 0);
  if (wait?.action?.do === 'wait') {
    cursor.mark = found + 1;
    return piece(wait.at, wait.t, wait.action.seconds);
  }
  return acting.ended && rest ? piece(text.length, acting.length, 0) : null;
}
