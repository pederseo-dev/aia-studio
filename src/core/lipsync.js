// The lipsync (decision 21 in docs/roadmap.md): the param that is the mouth, a kind of its own, one per character. It has
// options as an enum does, each a mouth shape named with its letters, and the text the character says moves it.
// And the names scripts keep for themselves.

import { isPuppet, optionsOf, restOf } from './pose.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 */

/** The names scripts use for themselves, and what for: no param or puppet clip takes them. @type {Record<string, string>} */
const RESERVED = { wait: '{wait: 0.5} for a pause', voice: '{voice: happy} for how the voice speaks' };

/** The mouths a new lipsync starts with: silence and the vowels (the person changes them). */
const FIRST_OPTIONS = ['rest', 'a', 'e', 'i', 'o', 'u'];

/** The mouth of a character, if it has one. @param {Doc} doc */
export const lipsyncOf = (doc) => doc.objects.find((o) => o.type === 'param' && o.kind === 'lipsync');

/** The props that make a param the lipsync: it keeps its options, if it has any. @param {DocObject | undefined} param */
export const lipsyncProps = (param) => ({ kind: 'lipsync', ...(param && optionsOf(param).length ? {} : { options: FIRST_OPTIONS }) });

/** What is wrong with a document's lipsync and script names, or null. @param {Doc} doc */
export function scriptNamesError(doc) {
  const taken = doc.objects.find((o) => Object.hasOwn(RESERVED, o.id) && (o.type === 'param' || (o.type === 'clip' && isPuppet(o))));
  if (taken) return `no param or puppet clip can be called "${taken.id}": scripts use ${RESERVED[taken.id]}`;
  const [first, second] = doc.objects.filter((o) => o.type === 'param' && o.kind === 'lipsync');
  return second ? `${second.id}: ${first.id} is already the lipsync, and a character has one` : null;
}

/** The letters each letter borrows its mouth from when it has none, the closest first. @type {Record<string, string>} */
const SIMILAR = {
  a: 'eo', e: 'ia', i: 'ey', o: 'ua', u: 'ow', y: 'ie', w: 'uo',
  m: 'bp', b: 'pm', p: 'bm', f: 'v', v: 'f',
  t: 'dnl', d: 'tnl', n: 'dtl', l: 'ndt', r: 'ld', s: 'zc', z: 'sc', c: 'sk', k: 'cqg', q: 'kcg', g: 'kqj', j: 'gy', x: 'sk',
};

/**
 * The mouth shapes of a lipsync param. The name of each option is the letters it is for ("a", "ei", "mbp"); the
 * resting option is the mouth in silence, whatever its name. A letter with no shape borrows the closest one's; with
 * none close, the mouth stays as it was. An h is silent.
 * @param {DocObject} param
 * @returns {{ rest: string | null, letters: Record<string, string>, borrowed: Record<string, string>, missing: string[] }}
 *   letters: the option of each letter that has one; borrowed: the letter whose shape a letter takes
 */
export function mouthShapes(param) {
  const rest = /** @type {string | null} */ (restOf(param));
  /** @type {Record<string, string>} */
  const letters = {};
  for (const option of optionsOf(param)) {
    if (option === rest) continue;
    for (const letter of option) if (letter in SIMILAR && !(letter in letters)) letters[letter] = option;
  }
  /** @type {Record<string, string>} */
  const borrowed = {};
  /** @type {string[]} */
  const missing = [];
  for (const [letter, similar] of Object.entries(SIMILAR)) {
    if (letter in letters) continue;
    const from = [...similar].find((s) => s in letters);
    if (from) borrowed[letter] = from;
    else missing.push(letter);
  }
  return { rest, letters, borrowed, missing };
}

/** A lipsync's letters in a line: "a, e i, o · borrowed: u from o · none: m b p". @param {DocObject} param */
export function mouthLine(param) {
  const { letters, borrowed, missing } = mouthShapes(param);
  /** @type {Map<string, string[]>} */
  const byOption = new Map();
  for (const [letter, option] of Object.entries(letters)) byOption.set(option, [...(byOption.get(option) ?? []), letter]);
  const taken = Object.entries(borrowed).map(([letter, from]) => `${letter} from ${from}`);
  return [
    `Letters: ${[...byOption.values()].map((l) => l.join(' ')).join(', ') || 'none yet'}`,
    ...(taken.length ? [`borrowed: ${taken.join(', ')}`] : []),
    ...(missing.length ? [`no shape: ${missing.join(' ')}`] : []),
  ].join(' · ');
}
