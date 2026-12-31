// What an exported component does on a page (decision 21 in docs/roadmap.md): the character in an element, driven by
// scripts. The file an app imports (src/core/component.js makes it) has this inside, over the runtime, and gives it the
// character. Nothing here touches the page until it is called, so the file is also read where there is none.

import { partsOf, voiceOf } from '../core/voice.js';
import { fromBase64 } from '../core/voicePack.js';
import { openAia } from './player.js';
import { createSpeaker } from './speaker.js';

/**
 * Where the voice's files are: inside the component, in base64, or beside it (the first one; the others are named after it).
 * @typedef {{ data: string[] } | { url: () => string | URL }} VoiceSource
 */

/** @param {string | URL} url */
async function fetchVoice(url) {
  const problem = `its file is not at ${url} (it goes beside the component, or say where with { voice: url })`;
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) throw new Error(problem);
  return new Uint8Array(await response.arrayBuffer());
}

/** Where another file of a voice is: hero.voice, hero-2.voice. @param {string | URL} first @param {string} part what its name ends with */
export const partAt = (first, part) => String(first).replace(/(\.voice)?([?#].*)?$/, (_, end = '', rest = '') => `${part}${end}${rest}`);

/** The speaker of each voice's file: made again, a character uses the one there is. @type {Map<string, import('./speaker.js').Speaker>} */
const speakers = new Map();

/** @param {VoiceSource} source @param {string | URL} [url] the app's own place for the file */
function speakerOf(source, url) {
  const from = url ?? ('url' in source ? source.url() : undefined);
  const key = String(from ?? '');
  let speaker = speakers.get(key);
  if (!speaker) {
    speaker = createSpeaker((kind, part) => (from !== undefined ? fetchVoice(partAt(from, part)) : 'data' in source ? fromBase64(source.data[partsOf(kind).indexOf(part)]) : new Uint8Array()));
    speakers.set(key, speaker);
  }
  return speaker;
}

/**
 * The character inside an element of the page: an <svg> fills it, or it is the <svg> itself.
 * @param {Element} element @param {unknown} file its .aia
 * @param {{ name: string, create: string, source?: VoiceSource | null }} called its name, the function's an app calls (for
 *   errors), and where its voice is (none: it is silent)
 * @param {{ voice?: string | URL }} [options] voice: where the app has the voice's file, when it is not beside the component
 */
export function createCharacter(element, file, { name, create, source }, { voice } = {}) {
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
  const speaker = source ? speakerOf(source, voice) : undefined;
  const player = openAia(svg, file, speaker);
  // Now, so its first words come soon.
  const own = voiceOf(player.document);
  if (speaker && own) speaker.prepare(own.kind).catch(() => {});
  // One character for each element: made again (as some frameworks do), it takes the other's place.
  if (!isSvg) element.replaceChildren(svg);
  return {
    /** @param {string} [script] @param {import('./player.js').PerformOptions} [options] */
    perform: (script, options) => player.perform(script, options),
    /** @param {import('../core/pose.js').Params} values */
    set: (values) => player.set(values),
    stop: () => player.hush(),
    /** @param {number} letter */
    sync: (letter) => player.sync(letter),
  };
}
