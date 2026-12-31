// What the expressive voice (Tiny-TTS, decision 29 in docs/roadmap.md) is asked and what it answers, without running it: a text
// and a manner (manners.js) as its numbers, and the lengths it gives as the moment of each letter. It speaks Spanish
// (spanish.js). The model runs in tinyEngine.js.

import { NORMAL } from './manners.js';
import { phonemes } from './spanish.js';
import { ACTORS } from './speakers.js';
import { SAMPLE_RATE } from './voice.js';

/**
 * @typedef {{ at: number | null, guide: number | null, opens: string[] }} Way how a speaker does a manner: at: its place in
 *   the styles (none: as it is); guide: how much it is followed, in the speakers that take directions (null: the others, whose
 *   emotion is itself made stronger); opens: the sounds it starts with, as a sob
 * @typedef {{ symbols: string[], voices: Record<string, { speaker: number, calm: number, ways: Record<string, Way> }>, language: number }} Info
 *   what the file says: speaker: its number; calm: how much less it is asked, so its words are understood
 */

/** The numbers of a style; the first ones are its emotions, and then what kind of emotion it is. */
export const STYLE = 123;
const EMOTIONS = 59;
const KINDS = 65;

/** The symbol before everything. */
const START = 166;

/** What spanish.js writes with one letter, as Kitten learned it, and this model with two. @type {Record<string, string>} */
const PAIRS = { ʧ: 'tʃ', ʦ: 'ts', I: 'aɪ', W: 'aʊ', A: 'eɪ', O: 'oʊ' };

/** The silence after a sentence, which the model does not make. @type {Record<string, number>} */
const PAUSE = { '.': 0.43, '…': 0.43, '?': 0.4, '!': 0.33 };

/** A letter that is none: the start, and a sound that is not of the text, as a laugh. */
export const NOWHERE = -1;
export const NOISE = -2;

/** The sound that goes at the start of each sentence, not only of the first. */
const WHISPER = 'hushed_whisper';

/** A number for a text and its place: the same script always sounds the same. @param {string} text @param {number} from */
function seedOf(text, from) {
  let h = 2166136261 ^ from;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h | 0;
}

/**
 * @param {string} text @param {Info} info @param {Float32Array} styles
 * @param {import('./voice.js').Voice} voice @param {{ manner?: string, from?: number, fresh?: boolean }} [how] fresh: it starts to speak so
 * @returns {{ asked: import('./tinyEngine.js').Asked, letters: number[] }} letters: the letter of the text each sound comes from
 */
export function askedOf(text, info, styles, { speaker, pitch, speed, intensity }, { manner = NORMAL, from = 0, fresh = true } = {}) {
  const number = Object.fromEntries(info.symbols.map((s, i) => [s, i]));
  const who = info.voices[speaker] ?? info.voices[ACTORS[0]];
  const way = who.ways[manner] ?? who.ways[NORMAL];
  const ids = [START];
  const letters = [NOWHERE];
  for (const sound of way.opens) {
    if (!fresh && sound !== WHISPER) continue;
    ids.push(number['<burst>'], number[`<${sound}>`]);
    letters.push(NOISE, NOISE);
  }
  const add = (/** @type {string} */ symbol, /** @type {number} */ letter) => {
    if (!(symbol in number)) return;
    ids.push(number[symbol]);
    letters.push(letter);
  };
  let any = false;
  // It knows the signs that open a question, which spanish.js leaves out.
  for (const { 1: opens, 2: rest, index } of text.matchAll(/([¡¿]?)([^¡¿]+)/g)) {
    const said = phonemes(rest);
    if (!said.sounds.length) continue;
    if (any) add(' ', index);
    if (opens) add(opens, index);
    said.sounds.forEach((sound, i) => {
      for (const symbol of PAIRS[sound] ?? sound) add(symbol, index + opens.length + said.letters[i]);
    });
    any = true;
  }
  const strength = intensity * who.calm;
  const style = way.at === null ? new Float32Array(STYLE) : styles.slice(way.at * STYLE, (way.at + 1) * STYLE);
  if (way.guide === null) for (let i = 0; i < KINDS; i++) style[i] = i < EMOTIONS ? style[i] * strength : Number(style[i] >= 0.3);
  // Its pitch is how fast it is played, so it is made that much slower.
  return { asked: { ids, speaker: who.speaker, language: info.language, style, guide: way.guide === null ? 1 : way.guide * strength, pace: pitch / speed, seed: seedOf(text, from) }, letters };
}

/** How loud it is on average as the model makes it calm, and as it is played. */
const CALM = 0.15;
const PLAYED = 0.12;
/** How much of the difference between a whisper and a shout is kept: whole, a whisper is 18 dB under and is not heard. */
const KEPT = 0.45;

/** How much louder a piece is played. @param {Float32Array} wav */
function gainOf(wav) {
  let [count, sum] = [0, 0];
  for (const x of wav) {
    if (Math.abs(x) <= 0.005) continue;
    count++;
    sum += x * x;
  }
  const loud = Math.sqrt(sum / Math.max(1, count));
  return loud ? (PLAYED * (loud / CALM) ** KEPT) / loud : 1;
}

/**
 * What the model gave, as a sound to play.
 * @param {string} text @param {number[]} letters @param {Float32Array} wav @param {number[]} lengths seconds of each
 * @param {number} rate its pitch @param {boolean} pause whether it stops after its last sentence
 * @returns {import('./voice.js').Sound}
 */
export function expressiveSound(text, letters, wav, lengths, rate, pause) {
  /** @type {[number, number][]} */
  const marks = [];
  /** @type {[number, number][]} */
  const noises = [];
  let t = 0;
  lengths.forEach((length, i) => {
    if (letters[i] === NOISE && length > 0) noises.push([t, t + length]);
    else if (letters[i] >= 0) marks.push([t, letters[i]]);
    t += length;
  });
  marks.push([wav.length / SAMPLE_RATE, text.length]);
  const silence = pause ? (PAUSE[/([.!?…])["'”’»)\]]*\s*$/.exec(text)?.[1] ?? ''] ?? 0) * rate : 0;
  const all = new Float32Array(wav.length + Math.round(silence * SAMPLE_RATE));
  all.set(wav);
  return { wav: all, marks, noises, rate, from: 0, seconds: all.length / SAMPLE_RATE, gain: gainOf(wav) };
}
