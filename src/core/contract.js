// The contract (decision 21 in docs/roadmap.md): what a character takes from outside, each thing by its name, with the
// type of its value. It is generated from the document, so it is never out of date, and an app's AI reads it to write
// what the character does. Every param and puppet clip is in it; scenes and poses are not (an app plays
// neither: params blend the poses). Shown by `aia contract <doc>`, by the runtime's `contract()` and
// inside an exported component (component.js).
//
//   number  a number param       { min, max, rest }
//   option  an enum param        { options, rest }
//   lipsync the mouth            { options, rest }: the text moves it
//   point   a pad                { rest: [x, y] }, each from -1 to 1 (up is y 1)
//   switch  a clip of the background, that goes on until it is turned off (a loop, or one that plays now and then)
//   action  a gesture that plays once { seconds }
//   hold    a gesture that stays until it is turned off or another comes { seconds }: the least it lasts, with one round

import { secondsOf } from './live.js';
import { HOLD, NOW_AND_THEN, hasOptions, isGesture, isPuppet, optionsOf, rangeOf, restOf, stopsOf } from './pose.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {{ about: string }} Common its description, or a generic one
 * @typedef {({ type: 'number', min: number, max: number, rest: number } | { type: 'option', options: string[], rest: string | null }
 *   | { type: 'lipsync', options: string[], rest: string | null }
 *   | { type: 'point', rest: [number, number] } | { type: 'switch' } | { type: 'action', seconds: number }
 *   | { type: 'hold', seconds: number }) & Common} ContractEntry
 * @typedef {Record<string, ContractEntry>} Contract
 */

/** @param {number} n */
const short = (n) => String(Math.round(n * 100) / 100 || 0);

/** The description a person or an AI wrote, or ''. @param {DocObject} o */
const described = (o) => (typeof o.description === 'string' ? o.description.trim() : '');

/** What a param or clip with no description does, as far as its own shape says. @param {DocObject} o @param {string} type */
function generic(o, type) {
  if (type === 'lipsync') return 'The mouth: what the character says moves it';
  if (type === 'action') return `Plays ${o.id} once`;
  if (type === 'hold') return `Plays ${o.id} and stays in it, until it is turned off or another gesture comes`;
  if (type === 'switch' && o.loop === NOW_AND_THEN) return `Plays ${o.id} now and then, until it is turned off`;
  if (type === 'switch') return `Plays ${o.id} over and over, until it is turned off`;
  const poses = stopsOf(o).flatMap((s) => (s.pose ? [`${typeof s.at === 'number' ? short(s.at) : s.at} ${s.pose}`] : []));
  const shows = poses.length && type !== 'option' ? `: ${poses.join(', ')}` : '';
  return `Sets ${o.id}${shows}`;
}

/** @param {DocObject} o a param or a puppet clip @returns {ContractEntry} */
function entryOf(o) {
  /** @type {any} */
  let value;
  if (o.type === 'clip') {
    value = !isGesture(o) ? { type: 'switch' } : { type: o.loop === HOLD ? 'hold' : 'action', seconds: secondsOf(o) };
  } else if (hasOptions(o)) value = { type: o.kind === 'lipsync' ? 'lipsync' : 'option', options: optionsOf(o), rest: restOf(o) };
  else if (o.kind === 'pad') value = { type: 'point', rest: [0, 0] };
  else {
    const [a, b] = rangeOf(o);
    value = { type: 'number', min: Math.min(a, b), max: Math.max(a, b), rest: restOf(o) };
  }
  return { ...value, about: described(o) || generic(o, value.type) };
}

/** What an app can drive: the params and the puppet clips. @param {Doc} doc */
const drivenOf = (doc) => [...doc.objects.filter((o) => o.type === 'param'), ...doc.objects.filter((o) => o.type === 'clip' && isPuppet(o))];

/** The contract of a document. @param {Doc} doc @returns {Contract} */
export const contractOf = (doc) => Object.fromEntries(drivenOf(doc).map((o) => [o.id, entryOf(o)]));

/**
 * Whether a param or puppet clip lacks a description an app's AI needs to choose it (the lipsync does not: nobody
 * chooses it).
 * @param {DocObject} o
 */
export const undescribed = (o) => !described(o) && o.kind !== 'lipsync';

/** The params and puppet clips with no description. @param {Doc} doc */
export const undescribedIn = (doc) => drivenOf(doc).filter(undescribed).map((o) => o.id);
