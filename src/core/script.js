// Scripts (decision 21 in docs/roadmap.md): the text a character says, with marks between braces of what it does at
// that word: "Hello {mood: happy} good to see you! {wave} {wait: 0.5} {dance: false}". The reader takes it whole or in
// pieces, as an AI writes it, and gives the clean text and its marks; a mark is checked against the contract
// (contract.js). Acting it is perform.js.
//
//   {param: value}   a number (kept in its range), an option, or a point's x, y
//   {clip}           plays it; {clip: false} stops it, {clip: true} plays it too
//   {wait: seconds}  a pause
//   {voice: manner}  how the voice speaks from there on (manners.js); a voice that does not act leaves it
//
// A mark is never part of the text, whether it can be done or not.

import { MANNERS } from './manners.js';

/**
 * @typedef {import('./contract.js').Contract} Contract
 * @typedef {({ do: 'wait', seconds: number } | { do: 'voice', manner: string } | { do: 'set', id: string, value: import('./pose.js').Params[string] } | { do: 'play' | 'stop', id: string }) & { taken?: string }} Action
 *   taken: the mark it is acted as, when its value was out of range
 * @typedef {{ text: string } | { mark: string }} Piece
 * @typedef {{ open: string | null, space: string, any: boolean, marked: boolean }} Reader
 *   open: a mark begun and not closed yet; space: spaces read and not given yet; any: some text was given;
 *   marked: a mark was read after the last text
 */

/** The longest mark, in characters: an open brace that goes on longer is text. */
export const MARK_MAX = 120;

/** The longest pause a mark asks for, in seconds. */
export const WAIT_MAX = 30;

/** @returns {Reader} */
export const createReader = () => ({ open: null, space: '', any: false, marked: false });

/**
 * Reads some more of a script: its pieces, in order. A mark cut at the end waits for the rest of it.
 * The spaces around a mark become one, and none when a comma or a period follows it.
 * @param {Reader} reader @param {string} chunk @returns {Piece[]}
 */
export function read(reader, chunk) {
  /** @type {Piece[]} */
  const pieces = [];
  /** @param {string} text */
  const give = (text) => {
    for (const part of text.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s/.test(part)) {
        // A line break is a longer pause than a space: it stays one.
        if (reader.any) reader.space = part.includes('\n') || reader.space === '\n' ? '\n' : ' ';
        continue;
      }
      const said = `${reader.marked && /^[,.;:!?…)\]]/.test(part) ? '' : reader.space}${part}`;
      reader.space = '';
      reader.marked = false;
      reader.any = true;
      const last = pieces.at(-1);
      if (last && 'text' in last) last.text += said;
      else pieces.push({ text: said });
    }
  };
  /** @param {string} mark */
  const note = (mark) => {
    pieces.push({ mark });
    reader.marked = true;
  };
  let rest = `${reader.open ?? ''}${chunk}`;
  reader.open = null;
  while (rest) {
    const at = rest.indexOf('{');
    if (at < 0) {
      give(rest);
      break;
    }
    give(rest.slice(0, at));
    rest = rest.slice(at);
    const end = rest.indexOf('}');
    const next = rest.indexOf('{', 1);
    if (next > 0 && next <= MARK_MAX && (end < 0 || next < end)) {
      // Never closed: it does not take the next one with it.
      note(rest.slice(0, next).trimEnd());
      rest = rest.slice(next);
    } else if (end > MARK_MAX || (end < 0 && rest.length > MARK_MAX)) {
      give('{');
      rest = rest.slice(1);
    } else if (end < 0) {
      reader.open = rest;
      break;
    } else {
      note(rest.slice(0, end + 1));
      rest = rest.slice(end + 1);
    }
  }
  return pieces;
}

const TRUE = ['true', 'on', 'yes'];
export const FALSE = ['false', 'off', 'no'];

/**
 * What a mark does, or why it does nothing.
 * @param {Contract} contract @param {string} mark with its braces
 * @returns {Action | { problem: string }}
 */
export function actionOf(contract, mark) {
  if (!mark.endsWith('}')) return { problem: 'it is not closed with }' };
  const m = /^\{\s*([A-Za-z_]\w*)\s*(?::([^]*))?\}$/.exec(mark);
  if (!m) return { problem: 'a mark is {name} or {name: value}' };
  const id = m[1].toLowerCase();
  const word = m[2]?.trim().replace(/^(["'])(.*)\1$/, '$2').toLowerCase() || undefined;
  const number = (/** @type {string | undefined} */ w) => (w === undefined || w.trim() === '' ? NaN : Number(w));
  if (id === 'wait') {
    const seconds = number(word);
    if (seconds > WAIT_MAX) return { do: 'wait', seconds: WAIT_MAX, taken: `{wait: ${WAIT_MAX}}` };
    return seconds >= 0 ? { do: 'wait', seconds } : { problem: 'wait takes seconds, like {wait: 0.5}' };
  }
  if (id === 'voice') return word !== undefined && Object.hasOwn(MANNERS, word) ? { do: 'voice', manner: word } : { problem: `voice is one of ${Object.keys(MANNERS).join(', ')}` };
  const entry = Object.hasOwn(contract, id) ? contract[id] : undefined;
  if (!entry) return { problem: `there is no "${id}"` };
  if (entry.type === 'lipsync') return { problem: `${id} is the mouth: the text moves it` };
  if (entry.type === 'action' || entry.type === 'hold' || entry.type === 'switch') {
    if (word === undefined || TRUE.includes(word)) return { do: 'play', id };
    if (FALSE.includes(word)) return { do: 'stop', id };
    return { problem: `${id} takes true or false, or nothing: {${id}}` };
  }
  if (entry.type === 'option') {
    return word !== undefined && entry.options.includes(word) ? { do: 'set', id, value: word } : { problem: `${id} is one of ${entry.options.join(', ')}` };
  }
  if (entry.type === 'point') {
    const [x, y, ...more] = (word ?? '').split(',').map(number);
    if (more.length || !Number.isFinite(x) || !Number.isFinite(y)) return { problem: `${id} takes x, y, each from -1 to 1` };
    const axis = (/** @type {number} */ n) => Math.min(1, Math.max(-1, n));
    const value = { x: axis(x), y: axis(y) };
    return { do: 'set', id, value, ...((value.x !== x || value.y !== y) && { taken: `{${id}: ${value.x}, ${value.y}}` }) };
  }
  const value = number(word);
  if (!Number.isFinite(value)) return { problem: `${id} takes a number from ${entry.min} to ${entry.max}` };
  const kept = Math.min(entry.max, Math.max(entry.min, value));
  return { do: 'set', id, value: kept, ...(kept !== value && { taken: `{${id}: ${kept}}` }) };
}
