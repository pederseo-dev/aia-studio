// The babble (decision 21): made-up talk, one recorded syllable for each syllable of the text. Any alphabet will do: what is
// not a latin letter takes a syllable by its code. The recorded ones are in public/voices/babble.voice.

import { SAMPLE_RATE } from './voice.js';

/** @typedef {Record<string, Float32Array>} Syllables "ma" → its sound; "a" has no consonant */

/** The recorded consonant each other one is said with. @type {Record<string, string>} */
const LIKE = { b: 'p', v: 'p', f: 's', d: 't', c: 'k', q: 'k', x: 's', z: 's', r: 'l', y: 'g', j: 'k', w: 'g', h: '' };

/** Seconds from a syllable to the next, and of each pause. */
const STEP = 0.105;
const PAUSE = { sentence: 0.28, comma: 0.14, word: 0.03 };

/** How much higher than recorded it is said: a voice of a small creature. */
const HIGH = 1.6;

/** The syllables of a voice's file. @param {import('./voicePack.js').VoicePack} pack @returns {Syllables} */
export function syllablesOf({ info, parts }) {
  const all = new Int16Array(parts.sound.buffer);
  let at = 0;
  return Object.fromEntries(info.syllables.map((/** @type {[string, number]} */ [name, size]) => [name, Float32Array.from(all.subarray(at, (at += size)), (x) => x / 32767)]));
}

/**
 * What a text sounds like.
 * @param {string} text @param {Syllables} syllables @param {{ pitch: number, speed: number }} voice
 * @param {() => number} [random] each syllable is a little higher or lower
 * @returns {import('./voice.js').Sound}
 */
export function babble(text, syllables, { pitch, speed }, random = Math.random) {
  const names = Object.keys(syllables);
  /** @type {{ t: number, clip: Float32Array }[]} */
  const notes = [];
  /** @type {[number, number][]} */
  const marks = [];
  let t = 0.02;
  // Letter by letter with no accents, so each keeps its place in the text.
  const plain = Array.from({ length: text.length }, (_, i) => text[i].normalize('NFD')[0].toLowerCase()).join('');
  for (const m of plain.matchAll(/([bcdfghjklmnpqrstvwxyz]*)([aeiou])|[.!?…。！？]+|[,;:，、；：]|\s+|[^a-z\s\p{P}\p{S}]/gu)) {
    const [all, consonants, vowel] = m;
    const pause = /^[.!?…。！？]/.test(all) ? PAUSE.sentence : /^[,;:，、；：]/.test(all) ? PAUSE.comma : /^\s/.test(all) ? PAUSE.word : 0;
    marks.push([t, m.index + (consonants?.length ?? 0)]);
    if (pause) {
      t += pause / speed;
      continue;
    }
    const c = consonants?.at(-1) ?? '';
    const name = vowel ? ((c + vowel) in syllables ? c + vowel : (LIKE[c] ?? '') + vowel) : names[/** @type {number} */ (all.codePointAt(0)) % names.length];
    notes.push({ t, clip: syllables[name] });
    t += STEP / speed;
  }
  marks.push([t, text.length]);
  const wav = new Float32Array(Math.ceil((t + 0.2) * SAMPLE_RATE));
  const asks = /[?？]/.test(text);
  notes.forEach(({ t: at, clip }, n) => {
    const along = n / Math.max(1, notes.length - 1);
    // A question goes up at its end; the rest goes down a little.
    const rate = HIGH * pitch * (0.95 + 0.1 * random()) * (asks ? 1 + 0.6 * Math.max(0, along - 0.6) : 1.05 - 0.1 * along);
    const start = Math.round(at * SAMPLE_RATE);
    for (let i = 0; (i + 1) * rate < clip.length - 1 && start + i < wav.length; i++) {
      const x = i * rate;
      const j = Math.floor(x);
      wav[start + i] += clip[j] + (clip[j + 1] - clip[j]) * (x - j);
    }
  });
  return { wav, marks, rate: 1, from: 0, seconds: wav.length / SAMPLE_RATE };
}
