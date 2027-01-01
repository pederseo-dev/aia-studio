// What an exported component does on a page (decision 21 in docs/roadmap.md): the character in an element, driven by
// scripts. The file an app imports (src/core/component.js makes it) has this inside, over the runtime, and gives it the
// character. Nothing here touches the page until it is called, so the file is also read where there is none.

import { partsOf, voiceOf } from '../core/voice.js';
import { filesOf, loadAll } from './files.js';
import { openAia } from './player.js';
import { createSpeaker } from './speaker.js';

/**
 * @typedef {import('./files.js').Source} Source
 * @typedef {import('./files.js').Given} Given
 * @typedef {{ name: string, create: string, source?: Source | null }} Called the character's name, the function's an app calls (for
 *   errors), and where its voice is (none: it is silent)
 */

/** The speaker of each voice's files: made again, a character uses the one there is. @type {Map<string, { files: import('./files.js').Files, speaker: import('./speaker.js').Speaker }>} */
const speakers = new Map();

/** @param {Source} source @param {Given} [given] */
function speakerOf(source, given) {
  const files = filesOf(source, given);
  let found = speakers.get(files.key);
  if (!found) {
    found = { files, speaker: createSpeaker((kind, part) => files.bring(partsOf(kind).indexOf(part))) };
    speakers.set(files.key, found);
  }
  return found;
}

/**
 * The character inside an element of the page: an <svg> fills it, or it is the <svg> itself.
 * @param {Element} element @param {unknown} file its .aia
 * @param {Called} called
 * @param {{ voice?: Given }} [options] voice: where the app has the voice's files, when they are not beside the component
 * @returns what an app gets, and what it waits for
 */
export function makeCharacter(element, file, { name, create, source }, { voice } = {}) {
  const page = element?.ownerDocument;
  if (!page || typeof element.append !== 'function') throw new Error(`${create} takes the element the character goes in: ${create}(document.querySelector('#character'))`);
  const isSvg = String(element.tagName).toLowerCase() === 'svg';
  const svg = /** @type {SVGSVGElement} */ (isSvg ? element : page.createElementNS('http://www.w3.org/2000/svg', 'svg'));
  if (!isSvg) {
    // It takes the element's size; with no height given, the drawing's proportion.
    for (const [key, value] of [['width', '100%'], ['height', '100%'], ['style', 'display: block']]) svg.setAttribute(key, value);
  }
  if (!svg.hasAttribute('role')) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', name);
  }
  const its = source ? speakerOf(source, voice) : undefined;
  const speaker = its?.speaker;
  const player = openAia(svg, file, speaker);
  // Now, so its first words come soon.
  const own = voiceOf(player.document);
  const things = its && own ? [{ files: its.files, prepare: () => its.speaker.prepare(own.kind) }] : [];
  for (const { prepare } of things) prepare().catch(() => {});
  // One character for each element: made again (as some frameworks do), it takes the other's place.
  if (!isSvg) element.replaceChildren(svg);
  const character = {
    /** @param {string} [script] @param {import('./player.js').PerformOptions} [options] */
    perform: (script, options) => player.perform(script, options),
    /** @param {import('../core/pose.js').Params} values */
    set: (values) => player.set(values),
    stop: () => player.hush(),
    /** Waits for its voice, which comes by itself, saying from 0 to 1 how much has come. @param {{ onProgress?: (share: number) => void }} [options] */
    load: ({ onProgress } = {}) => loadAll(things, onProgress),
    /** @param {number} letter */
    sync: (letter) => player.sync(letter),
  };
  return { character, things };
}

/** @param {Element} element @param {unknown} file @param {Called} called @param {{ voice?: Given }} [options] */
export const createCharacter = (element, file, called, options) => makeCharacter(element, file, called, options).character;
