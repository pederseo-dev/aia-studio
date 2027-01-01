// The ears of a character (decision 30 in docs/roadmap.md): the microphone, its speech as text and the end of each turn, all in the browser
// (tinyasr, Apache 2.0): no sound leaves the computer. The editor's Live and the exported component use them alike.
//
//   const ears = createEars((part) => bytesOfItsFile);
//   const heard = await ears.listen({ onHearing, onSaid, onProblem });   // from a click: it asks for the microphone
//   heard.cover(true);      // while the character talks, so it does not hear itself
//   heard.stop();

import { EARS_PARTS } from '../core/ears.js';
import { createTurns } from '../core/turns.js';
import { unpackVoice } from '../core/voicePack.js';

/**
 * @typedef {'no-permission' | 'no-microphone' | 'no-file' | 'needs-click' | 'unsupported' | 'failed'} EarsProblem
 *   no-permission: the person or the browser said no; no-microphone: there is none, another app has it or it was taken out; no-file: its
 *   files did not come; needs-click: the browser starts no sound before a click; unsupported: this browser or page cannot (the page has to be
 *   https or localhost); failed: it broke, or this computer is too slow
 * @typedef {Error & { code: EarsProblem }} EarsError
 * @typedef {{ onHearing?: (text: string) => void, onSaid?: (text: string) => void, onProblem?: (error: EarsError) => void, language?: string, hints?: string }} ListenOptions
 *   onHearing: what the person says, as it is understood; onSaid: the whole turn, once, when they finish; onProblem: it stopped
 *   by itself; language: 'es', 'en', 'it' or 'pt'; hints: names worth knowing, separated by commas
 * @typedef {{ stop(): void, cover(on: boolean): void, readonly level: number, readonly listening: boolean }} Hearing
 *   level: how loud it hears now, from 0 to 1, for a sign on the screen
 * @typedef {ReturnType<typeof createEars>} Ears
 */

/** The microphone at 16 kHz, in pieces of 40 ms (from tinyasr's demo). */
const MICROPHONE = `class Ears extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.at = 0; this.before = 0; this.last = 0; this.out = []; }
  process(inputs) {
    const c = inputs[0][0];
    if (!c) return true;
    const n = c.length, x = new Float32Array(n);
    for (let j = 0; j < n; j++) { const a = j > 0 ? c[j - 1] : this.before, b = c[j], d = j + 1 < n ? c[j + 1] : c[j]; x[j] = this.step >= 2 ? (a + b + d) / 3 : b; }
    let t = this.at;
    while (t < n - 1) { const k = Math.floor(t), a = k < 0 ? this.last : x[k]; this.out.push(a + (x[k + 1] - a) * (t - k)); t += this.step; }
    this.at = t - n; this.before = c[n - 1]; this.last = x[n - 1];
    if (this.out.length >= 640) { const piece = Float32Array.from(this.out); this.out = []; this.port.postMessage(piece, [piece.buffer]); }
    return true;
  }
}
registerProcessor('aia-ears', Ears);`;

/** tinyasr off the page's thread: sound comes in; what it understands, and how likely each pause is the end, go out. */
const WORKER = `let turn = 0, x, model, session = 0, said = [], language = 'es', hints = '';
const memory = () => new Uint8Array(x.memory.buffer);
const read = (p) => { const m = memory(); let end = p; while (m[end]) end++; return new TextDecoder().decode(m.slice(p, end)); };
const put = (bytes) => { const p = x.tinyasr_alloc(bytes.length); memory().set(bytes, p); return [p, bytes.length]; };
const free = ([p, n]) => x.tinyasr_dealloc(p, n);
const string = (s) => put(new TextEncoder().encode(s + '\\0'));
function checked(call) {
  const e = x.tinyasr_alloc(512);
  memory()[e] = 0;
  const made = call(e, 512), why = read(e);
  x.tinyasr_dealloc(e, 512);
  if (!made) throw new Error(why || 'tinyasr did not start');
  return made;
}
function open() {
  const l = string(language);
  try { session = checked((e, n) => x.tinyasr_session_new(model, l[0], x.tinyasr_clock(), 1, 1, e, n)); } finally { free(l); }
  if (hints) { const h = string(hints); x.tinyasr_session_set_context(session, h[0], 0, 0, 0); free(h); }
  said = [];
}
const join = (words) => words.map((w) => w.text).join(' ').replace(/\\s+/g, ' ').trim();
onmessage = async ({ data }) => {
  try {
    if (data.model) {
      const { engine, fast, vad } = data;
      x = (await WebAssembly.instantiate(WebAssembly.validate(fast) ? fast : engine, { env: { now: () => performance.now() / 1000 } })).instance.exports;
      const a = put(data.model), v = put(vad);
      model = checked((e, n) => x.tinyasr_load(a[0], a[1], v[0], v[1], e, n));
      free(a); free(v);
      postMessage({ ready: true });
    } else if (data.sound) {
      if (!session) open();
      const p = x.tinyasr_alloc(data.sound.length * 4);
      new Float32Array(x.memory.buffer, p, data.sound.length).set(data.sound);
      const events = JSON.parse(read(x.tinyasr_session_push(session, p, data.sound.length)));
      x.tinyasr_dealloc(p, data.sound.length * 4);
      for (const e of events) {
        if (e.type === 'commit') { said.push(...e.words); postMessage({ turn, text: join(said) }); }
        if (e.type === 'partial') postMessage({ turn, text: join([...said, ...e.open, ...e.tail]) });
        if (e.type === 'eou') postMessage({ turn, pause: e.p });
      }
      postMessage({ went: turn });
    } else {
      // Another turn. Closing the session to read its text would go over it all again, a second more: the text is there already.
      if (session) x.tinyasr_session_free(session);
      session = 0; said = [];
      ({ turn, language = language, hints = hints } = data);
    }
  } catch (error) { postMessage({ error: String(error?.message ?? error) }); }
};`;

/** Pieces of 40 ms it may fall behind before it gives up: it would never answer. */
const TOO_SLOW = 375;

/** @param {EarsProblem} code @param {string} why */
const problem = (code, why) => /** @type {EarsError} */ (Object.assign(new Error(why), { code }));

/** @param {unknown} error what the browser says when it gives no microphone */
function refused(error) {
  const name = /** @type {Error} */ (error)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return problem('no-permission', 'There is no permission to use the microphone');
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return problem('no-microphone', 'There is no microphone');
  if (name === 'NotReadableError' || name === 'AbortError') return problem('no-microphone', 'The microphone does not start: another app may have it');
  return problem('failed', `The microphone does not start: ${/** @type {Error} */ (error)?.message ?? error}`);
}

/** @param {string} code */
const addressOf = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));

/** @param {(part: string) => Uint8Array | Promise<Uint8Array>} load the bytes of its files; part: what the name ends with (EARS_PARTS) */
export function createEars(load) {
  /** tinyasr, in its worker, with who hears it now. @type {Promise<{ worker: Worker, tell: ((data: any) => void) | null }> | null} */
  let engine = null;
  /** Who listens now: one at a time. @type {Hearing | null} */
  let current = null;

  /** Gets them ready, without the microphone: their files, and the engine. */
  function prepare() {
    if (engine) return engine;
    const mine = (engine = start());
    mine.catch((error) => {
      // Files that did not come may come the next time. An engine this browser does not start is not tried again: it is big.
      if (error.code === 'no-file' && engine === mine) engine = null;
    });
    return mine;
    async function start() {
      const packs = await Promise.all(EARS_PARTS.map(async (part) => unpackVoice(await load(part)))).catch((e) => {
        throw problem('no-file', `The ears did not come: ${e.message}`);
      });
      const { model, vad, engine: plain, fast } = Object.assign({}, ...packs.map(({ parts }) => parts));
      const url = addressOf(WORKER);
      const worker = new Worker(url);
      const made = { worker, tell: /** @type {((data: any) => void) | null} */ (null) };
      const broke = (/** @type {string} */ why) => {
        worker.terminate();
        if (engine === mine) engine = null;
        made.tell?.({ error: why });
      };
      await new Promise((resolve, reject) => {
        const cannot = (/** @type {string} */ why) => {
          worker.terminate();
          reject(problem('unsupported', `This browser does not start the ears: ${why}`));
        };
        worker.onerror = (e) => cannot(e.message || 'no worker');
        worker.onmessage = ({ data }) => (data.ready ? resolve(undefined) : cannot(data.error));
        worker.postMessage({ model, vad, engine: plain, fast }, [model.buffer, vad.buffer]);
      }).finally(() => URL.revokeObjectURL(url));
      worker.onerror = (e) => broke(e.message || 'its engine broke');
      worker.onmessage = ({ data }) => (data.error ? broke(data.error) : made.tell?.(data));
      return made;
    }
  }

  /**
   * Listens, from a click. It takes the place of who was listening. Ready when it resolves; it rejects with why it cannot (EarsProblem).
   * @param {ListenOptions} [options] @param {() => boolean} [isGone] whether nobody needs it any more: the microphone closes
   * @returns {Promise<Hearing>}
   */
  async function listen({ onHearing, onSaid, onProblem, language = 'es', hints = '' } = {}, isGone = () => false) {
    if (!['es', 'en', 'it', 'pt'].includes(language)) throw new Error(`The ears understand 'es', 'en', 'it' or 'pt', not '${language}'`);
    current?.stop();
    let on = true;
    let level = 0;
    /** @type {MediaStream | undefined} */
    let stream;
    /** @type {AudioContext | undefined} */
    let context;
    /** @type {Awaited<ReturnType<typeof prepare>> | undefined} */
    let its;
    const turns = createTurns({ onHearing, onSaid, onNew: (turn) => its?.worker.postMessage({ turn, language, hints }) });
    /** @type {Hearing} */
    const hearing = {
      stop() {
        if (!on) return;
        on = false;
        level = 0;
        if (current === hearing) current = null;
        turns.forget();
        if (its) its.tell = null;
        for (const track of stream?.getTracks() ?? []) track.stop();
        void context?.close();
      },
      cover: (covered) => void (on && turns.cover(covered)),
      get level() {
        return turns.covered ? 0 : level;
      },
      get listening() {
        return on;
      },
    };
    current = hearing;
    const fail = (/** @type {EarsError} */ error) => {
      if (!on) return;
      hearing.stop();
      onProblem?.(error);
    };
    try {
      if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioContext || !('audioWorklet' in AudioContext.prototype)) throw problem('unsupported', 'This page cannot use the microphone: it has to be on https or localhost, in a recent browser');
      // All at once: some browsers ask for the click that started it.
      context = new AudioContext();
      const sounds = context.resume();
      sounds.catch(() => {});
      const ready = prepare();
      ready.catch(() => {});
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch((e) => {
        throw refused(e);
      });
      // Stopped while the person was asked.
      if (!on) for (const track of stream.getTracks()) track.stop();
      const engineNow = await ready;
      if (!on) return hearing;
      await Promise.race([sounds, new Promise((_, reject) => setTimeout(reject, 1500, problem('needs-click', 'The browser starts no sound before a click or a key in the page')))]);
      const url = addressOf(MICROPHONE);
      const { audioWorklet } = context;
      // A page opened from a file (the test page) takes it only written in its address.
      await audioWorklet.addModule(url).catch(() => audioWorklet.addModule(`data:text/javascript,${encodeURIComponent(MICROPHONE)}`)).finally(() => URL.revokeObjectURL(url));
      if (!on) return hearing;
      its = engineNow;
      its.tell = (data) => {
        if (data.error) return fail(problem('failed', `The ears broke: ${data.error}`));
        // What the one before gave is not its own.
        if (data.went) data.went >= first && turns.went();
        else if (data.text !== undefined) turns.hear(data.text, data.turn);
        else turns.pause(data.pause, data.turn);
      };
      turns.forget();
      const first = turns.turn;
      const node = new AudioWorkletNode(context, 'aia-ears');
      node.port.onmessage = ({ data }) => {
        if (!on) return;
        if (isGone()) return hearing.stop();
        level = data.reduce((/** @type {number} */ top, /** @type {number} */ v) => Math.max(top, Math.abs(v)), 0);
        if (turns.covered) return;
        if (turns.behind > TOO_SLOW) return fail(problem('failed', 'This computer is too slow, or too busy, to understand speech as it comes'));
        turns.gave(level);
        engineNow.worker.postMessage({ sound: data }, [data.buffer]);
      };
      for (const track of stream.getTracks()) track.onended = () => fail(problem('no-microphone', 'The microphone was taken out'));
      context.createMediaStreamSource(stream).connect(node);
      return hearing;
    } catch (error) {
      hearing.stop();
      throw /** @type {EarsError} */ (error).code ? error : problem('failed', /** @type {Error} */ (error).message);
    }
  }

  return { prepare, listen };
}
