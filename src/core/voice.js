// The voice of a character (decision 21 in docs/roadmap.md): which one the document has, and what of a script is said at
// once. No DOM: the sound is made and played by src/runtime/speaker.js, the same in the editor's Live and in an app.
//
// The voice leads the script: it is said in pieces, up to the end of a sentence or a {wait}, and while one is heard the
// script (perform.js) is where the voice is. So a {wait} is a real pause, and the mouth and the marks go with the sound.

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./perform.js').Acting} Acting
 * @typedef {'babble' | 'normal'} VoiceKind
 * @typedef {{ kind: VoiceKind, speaker: string, pitch: number, speed: number }} Voice
 * @typedef {{ from: number, to: number, text: string, end: number, wait: number }} Piece
 *   from, to: its letters in the script's clean text; end: the script's second it ends at; wait: the pause after it
 * @typedef {{ letter: number, mark: number }} Cursor what was given already: letters, and marks up to a wait
 * @typedef {{ wav: Float32Array<ArrayBuffer>, marks: [number, number][], rate: number, from: number, seconds: number }} Sound
 *   a piece said, 24000 samples a second; marks: [second, letter of the piece] as each one starts; rate: how fast it is
 *   played (its pitch); from, seconds: the part that is played
 */

/** Samples a second of every voice. */
export const SAMPLE_RATE = 24000;

/** A piece with no end of sentence is cut around here: the normal voice takes no more at once. */
const LONG = 280;

/** The document's properties that are its voice: Puppet's to set, the rest of the document's being Design's. */
export const VOICE_PROPS = new Set(['voice', 'voiceSpeaker', 'voicePitch', 'voiceSpeed']);

/** @param {unknown} value */
const factor = (value) => (typeof value === 'number' && value > 0 ? Math.min(2, Math.max(0.5, value)) : 1);

/** The voice of a document, or null when it has none (the app gives the sound, or there is none). @param {Doc} doc @returns {Voice | null} */
export function voiceOf({ meta }) {
  if (meta.voice !== 'babble' && meta.voice !== 'normal') return null;
  return { kind: meta.voice, speaker: String(meta.voiceSpeaker ?? 'sofia'), pitch: factor(meta.voicePitch), speed: factor(meta.voiceSpeed) };
}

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

/**
 * The next piece to say, or null when there is none yet (its sentence has not ended, or the script did). It moves the cursor.
 * @param {Acting} acting @param {Cursor} cursor @returns {Piece | null}
 */
export function nextPiece(acting, cursor) {
  const { text, marks } = acting;
  const from = cursor.letter;
  const found = marks.findIndex((m, i) => i >= cursor.mark && m.action?.do === 'wait');
  const wait = marks[found];
  const rest = text.slice(from, wait ? wait.at : text.length);
  const end = sentenceEnd(rest);
  const piece = (/** @type {number} */ to, /** @type {number} */ until, /** @type {number} */ pause) => {
    cursor.letter = to;
    return { from, to, text: text.slice(from, to), end: until, wait: pause };
  };
  if (end >= 0 && !(wait && end === rest.length)) return piece(from + end, timeOf(acting, from + end), 0);
  if (wait?.action?.do === 'wait') {
    cursor.mark = found + 1;
    return piece(wait.at, wait.t, wait.action.seconds);
  }
  return acting.ended && rest ? piece(text.length, acting.length, 0) : null;
}
