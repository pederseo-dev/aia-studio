// Writing a script (decision 21): what the editor offers while a mark is typed, and where a mark goes in the text. Pure
// text and numbers, no DOM; the view is src/editor/scriptView.js.

import { MANNERS } from './manners.js';
import { FALSE, MARK_MAX } from './script.js';

/**
 * @typedef {import('./contract.js').Contract} Contract
 * @typedef {{ write: string, about: string, more?: true }} Suggestion
 *   write: the mark, or the start of one that takes a value (more: its values are offered next)
 */

/** The pauses offered, in seconds. */
const WAITS = ['0.3', '0.5', '1', '2'];

/** The places of a point offered, as x, y. */
const PLACES = { center: '0, 0', left: '-1, 0', right: '1, 0', up: '0, 1', down: '0, -1' };

/** The most suggestions given. */
const MOST = 40;

/**
 * The mark a caret is in: from its brace to its end, or to the caret when it is not closed. Null out of a mark.
 * @param {string} text @param {number} caret @returns {{ from: number, to: number, closed: boolean } | null}
 */
export function markAt(text, caret) {
  const from = text.lastIndexOf('{', caret - 1);
  if (caret < 1 || from < 0 || caret - from > MARK_MAX || /[}\n]/.test(text.slice(from, caret))) return null;
  const rest = /^[^{}\n]*\}/.exec(text.slice(caret));
  return rest ? { from, to: caret + rest[0].length, closed: true } : { from, to: caret, closed: false };
}

/** @param {number} n */
const short = (n) => String(Math.round(n * 100) / 100 || 0);

/**
 * What the mark being typed can be, best first: the names, and after its colon the values. A name typed also finds
 * the options that look like it ("hap" finds {mood: happy}).
 * @param {Contract} contract @param {string} text @param {number} caret @param {boolean} [acts] its voice does the manners
 * @returns {{ from: number, to: number, items: Suggestion[] } | null} null when no mark is being typed
 */
export function suggest(contract, text, caret, acts = false) {
  const mark = markAt(text, caret);
  if (!mark) return null;
  const typed = text.slice(mark.from + 1, caret).toLowerCase();
  const colon = typed.indexOf(':');
  const items = colon < 0 ? names(contract, typed.trim(), acts) : values(contract, typed.slice(0, colon).trim(), typed.slice(colon + 1).trim());
  return { from: mark.from, to: mark.to, items: items.slice(0, MOST) };
}

/** @param {Contract} contract @param {string} word @param {boolean} acts @returns {Suggestion[]} */
function names(contract, word, acts) {
  /** @type {{ rank: number, item: Suggestion }[]} */
  const found = [];
  /** @param {string} name @param {Suggestion} item @param {number} [after] */
  const offer = (name, item, after = 0) => {
    const at = name.toLowerCase().indexOf(word);
    if (at >= 0) found.push({ rank: (at ? 1 : 0) + after, item });
  };
  for (const [id, entry] of Object.entries(contract)) {
    if (entry.type === 'lipsync') continue;
    const { about } = entry;
    if (entry.type === 'action') offer(id, { write: `{${id}}`, about });
    else if (entry.type === 'switch' || entry.type === 'hold') {
      offer(id, { write: `{${id}}`, about });
      offer(id, { write: `{${id}: false}`, about: `Turns ${id} off` });
    } else {
      offer(id, { write: `{${id}: `, about, more: true });
      if (word && entry.type === 'option') for (const o of entry.options) offer(o, { write: `{${id}: ${o}}`, about }, 2);
    }
  }
  offer('wait', { write: '{wait: ', about: 'A pause, in seconds', more: true });
  if (acts) {
    offer('voice', { write: '{voice: ', about: 'How the voice speaks from here on', more: true });
    if (word) for (const [manner, about] of Object.entries(MANNERS)) offer(manner, { write: `{voice: ${manner}}`, about: `The voice: ${about}` }, 2);
  }
  // A stable sort: what is as good stays in the contract's order.
  return found.sort((a, b) => a.rank - b.rank).map((f) => f.item);
}

/** @param {Contract} contract @param {string} id @param {string} word @returns {Suggestion[]} */
function values(contract, id, word) {
  const entry = Object.hasOwn(contract, id) ? contract[id] : undefined;
  const full = (/** @type {string} */ value) => `{${id}: ${value}}`;
  const starting = (/** @type {string[]} */ list, /** @type {string} */ about) => list.filter((v) => v.toLowerCase().startsWith(word)).map((v) => ({ write: full(v), about }));
  const number = word === '' ? NaN : Number(word);
  if (id === 'wait') {
    const own = number >= 0 && !WAITS.includes(word) ? [{ write: full(word), about: 'A pause, in seconds' }] : [];
    return [...own, ...starting(WAITS, 'A pause, in seconds')];
  }
  if (id === 'voice') return Object.entries(MANNERS).flatMap(([manner, about]) => starting([manner], about));
  if (!entry || entry.type === 'lipsync') return [];
  if (entry.type === 'option') return starting(entry.options, entry.about);
  if (entry.type === 'action' || entry.type === 'hold' || entry.type === 'switch') return starting(['true', FALSE[0]], entry.about);
  if (entry.type === 'point') {
    const own = /^-?[\d.]+\s*,\s*-?[\d.]+$/.test(word) ? [{ write: full(word), about: entry.about }] : [];
    return [...own, ...Object.entries(PLACES).filter(([name, at]) => name.startsWith(word) || at.startsWith(word)).map(([name, at]) => ({ write: full(at), about: name })).filter((s) => s.write !== own[0]?.write)];
  }
  const own = number >= entry.min && number <= entry.max ? [short(number)] : [];
  const ends = [entry.max, (entry.min + entry.max) / 2, entry.min].map(short).filter((v) => v.startsWith(word));
  return [...new Set([...own, ...ends])].map((v) => ({ write: full(v), about: `From ${short(entry.min)} to ${short(entry.max)}` }));
}

/**
 * Where a mark picked from outside the text goes: in place of what is selected or of the mark being typed, after the
 * mark or the word the caret is in, with a space on each side that needs one.
 * @param {string} text @param {number} a @param {number} b the selection @param {string} mark
 * @returns {{ from: number, to: number, write: string }}
 */
export function placeMark(text, a, b, mark) {
  let [from, to] = [a, b];
  if (a === b) {
    const inside = markAt(text, a);
    if (inside && !inside.closed) from = inside.from;
    else if (inside) from = to = inside.to;
    else if (/\S$/.test(text.slice(0, a))) from = to = a + (/^[^\s{]*/.exec(text.slice(a))?.[0].length ?? 0);
  }
  return { from, to, write: `${/\S$/.test(text.slice(0, from)) ? ' ' : ''}${mark}${spaceAfter(text, to)}` };
}

/** A script with the marks of a renamed param or clip under its new name. @param {string} text @param {string} id @param {string} next */
export const renamedInScript = (text, id, next) => text.replace(/(\{\s*)([A-Za-z_]\w*)(?=\s*[:}])/g, (all, open, name) => (name.toLowerCase() === id ? open + next : all));

/** The space a mark needs after it: none before one, or before what closes a sentence. @param {string} text @param {number} at */
export const spaceAfter = (text, at) => (/^[\s,.;:!?…)\]]/.test(text.slice(at)) ? '' : ' ');
