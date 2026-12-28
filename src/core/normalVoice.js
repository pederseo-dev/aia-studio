// What the normal voice (Kitten TTS 2 Nano, in public/voices/normal.voice) takes and gives, without running it: a text as
// the numbers of its phonemes, and the lengths it answers as the moment of each letter. It speaks Spanish (spanish.js).

import { phonemes } from './spanish.js';
import { SAMPLE_RATE } from './voice.js';

/** Who can speak, as the schema's voiceSpeaker names them. */
export const SPEAKERS = ['sofia', 'elena', 'pablo', 'mateo'];

/** The most phonemes it takes at once, the marks of start and end apart; a style for each count, of this many numbers. */
const MOST = 507;
export const STYLE = 256;

/** Samples of each unit of the lengths it gives. */
const FRAME = 600;

/** The sound comes this many seconds before the lengths say (measured, the same with two voices and two speeds). */
const EARLY = 0.09;

/**
 * @param {string} text @param {Record<string, number>} vocabulary phoneme → number
 * @returns {{ ids: number[], letters: number[] }} letters: the letter of the text each one comes from
 */
export function idsOf(text, vocabulary) {
  const { sounds, letters: from } = phonemes(text);
  const ids = [0];
  const letters = [0];
  sounds.forEach((sound, i) => {
    if (!(sound in vocabulary) || ids.length > MOST) return;
    ids.push(vocabulary[sound]);
    letters.push(from[i]);
  });
  return { ids: [...ids, 10, 0], letters: [...letters, text.length, text.length] };
}

/** Where the style of who speaks is, for a text of this many phonemes. @param {string} speaker @param {number} count */
export const styleAt = (speaker, count) => (Math.max(0, SPEAKERS.indexOf(speaker)) * 510 + Math.min(count - 1, 509)) * STYLE;

/**
 * What the model gave, as a sound to play.
 * @param {number[]} letters @param {Float32Array<ArrayBuffer>} wav @param {number[]} lengths @param {number} pitch
 * @returns {import('./voice.js').Sound}
 */
export function soundOf(letters, wav, lengths, pitch) {
  let t = 0;
  /** @type {[number, number][]} */
  const marks = lengths.map((length, i) => {
    const start = Math.max(0, t - EARLY);
    t += (length * FRAME) / SAMPLE_RATE;
    return [start, letters[i]];
  });
  // The silence before and after what it says is left out.
  const from = (Math.max(0, lengths[0] - 6) * FRAME) / SAMPLE_RATE;
  const after = (Math.max(0, /** @type {number} */ (lengths.at(-1)) - 2) * FRAME) / SAMPLE_RATE;
  return { wav, marks, rate: pitch, from, seconds: Math.max(0, wav.length / SAMPLE_RATE - from - after) };
}
