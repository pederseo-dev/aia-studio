// The voice of the character in the editor (decision 21), and the ears to try it with (decision 30): their files come with the editor (public/voices/), so nothing is
// downloaded from elsewhere. Live says its scripts with it, and the export hands the same file over.

import { createActing, finish, say } from '../core/perform.js';
import { newDocument } from '../core/document.js';
import { createEars } from '../runtime/ears.js';
import { createSpeaker } from '../runtime/speaker.js';

/** @param {string} file */
async function soundBytes(file) {
  const response = await fetch(`${import.meta.env.BASE_URL}voices/${file}`);
  // A development server answers a page for a file it does not have.
  if (!response.ok || response.headers.get('content-type')?.startsWith('text/html')) throw new Error(`the editor has no ${file}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** A voice's file. @param {import('../core/voice.js').VoiceKind} kind @param {string} [part] what its name ends with (partsOf) */
export const voiceBytes = (kind, part = '') => soundBytes(`${kind}${part}.voice`);

/** A file of the ears. @param {string} part what its name ends with (EARS_PARTS) */
export const earsBytes = (part) => soundBytes(`tinyasr${part}.ears`);

/** One for every document: the files are read once. */
export const speaker = createSpeaker(voiceBytes);
export const ears = createEars(earsBytes);

/** The voice being tried, if any. @type {(() => void) | null} */
let stopTry = null;

/** Stops the voice being tried. */
export const stopTrying = () => stopTry?.();

/**
 * Says a text with a voice, for the ear only. @param {string} text @param {import('../core/voice.js').Voice} voice
 * @param {(state: import('../runtime/speaker.js').Line['state'], problem: string | null) => void} show
 */
export function tryVoice(text, voice, show) {
  stopTrying();
  const acting = createActing({ led: true });
  say(acting, newDocument(), text);
  finish(acting);
  const line = speaker.speak(acting, voice);
  let last = performance.now();
  /** @type {number} */
  let frame;
  const tick = (/** @type {number} */ now) => {
    line.step(Math.max(0, now - last) / 1000);
    last = now;
    show(line.state, line.problem);
    if (line.state === 'over') stopTry = null;
    else frame = requestAnimationFrame(tick);
  };
  stopTry = () => {
    cancelAnimationFrame(frame);
    line.stop();
    stopTry = null;
    show('over', null);
  };
  show('preparing', null);
  frame = requestAnimationFrame(tick);
}
