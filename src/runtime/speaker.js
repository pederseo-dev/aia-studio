// A character's voice heard (decision 21 in docs/roadmap.md): the script's pieces (src/core/voice.js) made into sound,
// played with Web Audio, and the script led by what is heard. The editor's Live and the exported component use it alike.
//
//   const speaker = createSpeaker((kind) => bytesOfItsVoiceFile);
//   const line = speaker.speak(acting, voice);     // acting: made with `led`, src/core/perform.js
//   line.step(dt);                                 // each frame, before act(acting, …)
//   line.stop();
//
// The voices that speak run in a worker, so the page keeps moving while they are made; the babble needs none. If there can be no
// sound (no file, a page that lets none), the script goes on by itself, silent, and says why once.

import { babble, syllablesOf } from '../core/babble.js';
import { askedOf, expressiveSound } from '../core/expressiveVoice.js';
import { FRAME_MAX } from '../core/live.js';
import { STYLE, idsOf, soundOf, styleAt } from '../core/normalVoice.js';
import { quietOf } from '../core/mouthTrack.js';
import { SAMPLE_RATE, nextPiece, timeOf } from '../core/voice.js';
import { unpackVoice } from '../core/voicePack.js';

/**
 * @typedef {import('../core/voice.js').Voice} Voice
 * @typedef {import('../core/voice.js').VoiceKind} VoiceKind
 * @typedef {import('../core/voice.js').Sound} Sound
 * @typedef {import('../core/voice.js').Piece} Piece
 * @typedef {import('../core/perform.js').Acting} Acting
 * @typedef {(text: string, voice: Voice, piece?: Partial<Piece>) => Sound | Promise<Sound>} Say piece: where the text is in the script, and how it is said
 * @typedef {{ step(dt: number): void, stop(): void, readonly state: 'preparing' | 'speaking' | 'over', readonly problem: string | null }} Line
 *   a script being said; preparing: nothing is heard yet; problem: why it goes on with no sound
 * @typedef {ReturnType<typeof createSpeaker>} Speaker
 */

/** What runs in the normal voice's worker: the engine, the model, and each text's numbers made into sound. */
const WORKER = `let ort, session;
onmessage = async ({ data }) => {
  try {
    if (data.engine) {
      ort = await import(URL.createObjectURL(new Blob([data.engine], { type: 'text/javascript' })));
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmBinary = data.wasm.buffer;
      session = await ort.InferenceSession.create(data.model, { executionProviders: ['wasm'] });
      return postMessage({ id: data.id });
    }
    const made = await session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(data.ids, BigInt), [1, data.ids.length]),
      style: new ort.Tensor('float32', data.style, [1, data.style.length]),
      speed: new ort.Tensor('float32', [data.speed], [1]),
    });
    const [a, b] = Object.values(made).map((tensor) => tensor.data);
    const [wav, lengths] = a.length > b.length ? [a, b] : [b, a];
    postMessage({ id: data.id, wav: Float32Array.from(wav), lengths: Array.from(lengths, Number) });
  } catch (error) {
    postMessage({ id: data.id, error: String(error?.message ?? error) });
  }
};`;

/**
 * A model running in a worker of its own.
 * @param {BlobPart} code what the worker does @param {Record<string, Uint8Array<ArrayBuffer>>} parts what it starts with: they go to it
 * @param {() => void} broke its engine failed: it is closed, and says no more
 * @returns {Promise<(message: Record<string, unknown>) => Promise<any>>} asks it for a sound
 */
async function startEngine(code, parts, broke) {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  const worker = new Worker(url);
  /** @type {Map<number, { resolve: (data: any) => void, reject: (e: Error) => void }>} */
  const waiting = new Map();
  let count = 0;
  /** @param {string} why */
  const fail = (why) => {
    worker.terminate();
    broke();
    for (const { reject } of waiting.values()) reject(new Error(why));
    waiting.clear();
  };
  worker.onmessage = ({ data }) => {
    if (data.error) return fail(data.error);
    waiting.get(data.id)?.resolve(data);
    waiting.delete(data.id);
  };
  worker.onerror = (e) => fail(e.message || 'its engine did not start');
  /** @param {Record<string, unknown>} message @param {Transferable[]} [give] @returns {Promise<any>} */
  const ask = (message, give = []) =>
    new Promise((resolve, reject) => {
      waiting.set(++count, { resolve, reject });
      worker.postMessage({ ...message, id: count }, give);
    });
  await ask(parts, Object.values(parts).map((part) => part.buffer)).finally(() => URL.revokeObjectURL(url));
  return ask;
}

/** @typedef {import('../core/voicePack.js').VoicePack} VoicePack */

/** The normal voice, ready to speak. @param {VoicePack} pack @param {() => void} broke @returns {Promise<Say>} */
async function normalSay({ info, parts }, broke) {
  const styles = new Float32Array(parts.styles.buffer);
  const { engine, wasm, model } = parts;
  const ask = await startEngine(WORKER, { engine, wasm, model }, broke);
  return async (text, { speaker, pitch, speed }) => {
    const { ids, letters } = idsOf(text, info.vocabulary);
    const at = styleAt(speaker, ids.length);
    // Its pitch is how fast it is played, so it is made that much slower.
    const { wav, lengths } = await ask({ ids, style: styles.slice(at, at + STYLE), speed: speed / pitch });
    return soundOf(letters, wav, lengths, pitch);
  };
}

/** The expressive voice, ready to speak: its worker's code comes in its file. @param {VoicePack} pack @param {() => void} broke @returns {Promise<Say>} */
async function expressiveSay({ info, parts }, broke) {
  const styles = new Float32Array(parts.styles.buffer);
  const { engine, wasm, speech1, speech2, sound, worker } = parts;
  const speech = new Uint8Array(speech1.length + speech2.length);
  speech.set(speech1);
  speech.set(speech2, speech1.length);
  const ask = await startEngine(worker, { engine, wasm, speech, sound }, broke);
  return async (text, voice, piece = {}) => {
    const { asked, letters } = askedOf(text, /** @type {import('../core/expressiveVoice.js').Info} */ (/** @type {unknown} */ (info)), styles, voice, piece);
    const { wav, lengths } = await ask(asked);
    return expressiveSound(text, letters, wav, lengths, voice.pitch, !piece.wait);
  };
}

/** The page's sound: one for every character, as browsers give few. @type {{ context: AudioContext, out: AudioNode } | undefined} */
let output;

function outputOf() {
  if (output) return output;
  const context = new AudioContext();
  // Nothing too loud gets out.
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -8;
  limiter.ratio.value = 16;
  limiter.attack.value = 0.002;
  const volume = context.createGain();
  volume.gain.value = 0.75;
  limiter.connect(volume);
  volume.connect(context.destination);
  output = { context, out: limiter };
  return output;
}

/** Every piece as loud as the others. @param {Float32Array<ArrayBuffer>} wav */
function even(wav) {
  let [count, sum] = [0, 0];
  for (const x of wav) {
    if (Math.abs(x) <= 0.01) continue;
    count++;
    sum += x * x;
  }
  const gain = Math.min(4, 0.12 / Math.sqrt(sum / Math.max(1, count) + 1e-6));
  return wav.map((x) => x * gain);
}

/** Seconds a page may take to let the sound start; it lets none before the first click in it. */
const PATIENCE = 0.7;

/** And seconds it may cut a sentence for, as a call on a phone does, before the script goes on without it. */
const CUT = 3;

/** The mouth takes a moment to get to its shape, so it goes this much ahead of the sound. */
const AHEAD = 0.04;

/** Seconds a short sentence waits for the next one, when nothing is heard meanwhile. */
const HOLD_ON = 0.3;

/** The files of a voice: the expressive one is cut in two, as some places take no file over 32 MB. @param {VoiceKind} kind */
export const filesOf = (kind) => (kind === 'expressive' ? [kind, `${kind}-2`] : [kind]);

/** @param {(file: string) => Uint8Array | Promise<Uint8Array>} load the bytes of a voice's file, by its name (filesOf) */
export function createSpeaker(load) {
  /** @type {Map<VoiceKind, Promise<Say>>} */
  const says = new Map();

  /** Gets a voice ready: its file, and its engine. @param {VoiceKind} kind @returns {Promise<Say>} */
  function prepare(kind) {
    let say = says.get(kind);
    if (!say) {
      let started = false;
      const again = () => says.get(kind) === say && says.delete(kind);
      say = (async () => {
        const pack = await Promise.all(filesOf(kind).map(async (file) => unpackVoice(await load(file)))).catch((e) => {
          // Its file may come the next time.
          again();
          throw e;
        }).then((packs) => ({ info: packs[0].info, parts: Object.assign({}, ...packs.map(({ parts }) => parts)) }));
        // An engine this browser does not start is not tried again (its file is big); one that worked and broke is.
        if (kind !== 'babble') return (kind === 'normal' ? normalSay : expressiveSay)(pack, () => started && again()).finally(() => (started = true));
        const syllables = syllablesOf(pack);
        return (/** @type {string} */ text, /** @type {Voice} */ voice) => babble(text, syllables, voice);
      })();
      says.set(kind, say);
      say.catch(() => {});
    }
    return say;
  }

  /**
   * Says a script as its text comes, and leads it.
   * @param {Acting} acting @param {Voice} voice @returns {Line}
   */
  function speak(acting, voice) {
    const cursor = { letter: 0, mark: 0 };
    /** The pieces not played yet, in order. @type {{ piece: Piece, sound?: Sound | null }[]} */
    const queue = [];
    /** The sounds are made one after another, each while the one before is heard. @type {Promise<unknown>} */
    let making = Promise.resolve();
    /** What is heard now. @type {{ piece: Piece, sound: Sound, node: AudioBufferSourceNode, start: number, mark: number, ended: boolean } | null} */
    let playing = null;
    /** The same, for the mouth. @type {import('../core/perform.js').Heard | null} */
    let hears = null;
    /** The seconds left of a {wait}. */
    let pause = 0;
    let silent = 0;
    /** The seconds with nothing to say. */
    let idle = 0;
    const acts = voice.kind === 'expressive';
    /** @type {Line['state']} */
    let state = 'preparing';
    /** @type {string | null} */
    let problem = null;

    /** The script goes on by itself, with no voice. @param {string} why */
    const giveUp = (why) => {
      if (state === 'over') return;
      problem = why;
      console.warn(`The character's voice is not heard: ${why}`);
      line.stop();
    };
    /** @type {ReturnType<typeof outputOf> | null} */
    let to = null;
    try {
      // Now, while the click that asked for it counts for the browser.
      to = outputOf();
      void to.context.resume();
    } catch {
      // Said below, once there is a line to stop.
    }

    /** @param {number} t the script never goes back */
    const goTo = (t) => (acting.now = Math.max(acting.now, t));

    /** @param {Piece} piece @param {Sound} sound */
    const play = (piece, sound) => {
      const { context, out } = /** @type {NonNullable<typeof to>} */ (to);
      const buffer = context.createBuffer(1, sound.wav.length, SAMPLE_RATE);
      const { gain } = sound;
      // One that acts whispers and shouts: it is not evened out.
      buffer.copyToChannel(gain ? sound.wav.map((x) => x * gain) : even(sound.wav), 0);
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.playbackRate.value = sound.rate;
      node.connect(out);
      const start = context.currentTime + 0.03;
      node.start(start, sound.from, sound.seconds);
      const mine = { piece, sound, node, start, mark: -1, ended: false };
      node.onended = () => (mine.ended = true);
      playing = mine;
      // As it is heard: from where it is played, and as fast.
      const heardAt = (/** @type {number} */ t) => Math.max(0, (t - sound.from) / sound.rate);
      hears = {
        letters: sound.marks.map(([t, letter]) => [heardAt(t), letter >= piece.text.length ? Infinity : piece.from + letter]),
        quiet: quietOf(sound.wav, SAMPLE_RATE).map(([a, b]) => [heardAt(a), heardAt(b)]),
        noises: (sound.noises ?? []).map(([a, b]) => [heardAt(a), heardAt(b)]),
        seconds: sound.seconds / sound.rate,
        at: 0,
      };
      silent = 0;
      state = 'speaking';
    };

    /** Puts the script where the sound is. @param {NonNullable<typeof playing>} now */
    const follow = ({ piece, sound, start, mark }) => {
      const { context } = /** @type {NonNullable<typeof to>} */ (to);
      const since = context.currentTime - start - (context.outputLatency || 0) + AHEAD;
      if (since < 0) return;
      const at = since * sound.rate + sound.from;
      acting.held = false;
      acting.heard = Object.assign(/** @type {import('../core/perform.js').Heard} */ (hears), { at: since });
      while (sound.marks[mark + 1]?.[0] <= at) mark++;
      if (playing) playing.mark = mark;
      if (mark >= 0) goTo(Math.min(piece.end, timeOf(acting, piece.from + sound.marks[mark][1])));
    };

    /** @type {Line} */
    const line = {
      get state() {
        return state;
      },
      get problem() {
        return problem;
      },
      step(dt) {
        if (state === 'over') return;
        if (!to) return giveUp('this page has no sound');
        idle = playing || queue.length ? 0 : idle + dt;
        const next = () => nextPiece(acting, cursor, { acts, hurry: idle > HOLD_ON });
        for (let piece = next(); piece; piece = next()) {
          /** @type {typeof queue[number]} */
          const item = { piece };
          queue.push(item);
          if (!/[\p{L}\p{N}]/u.test(piece.text)) {
            item.sound = null;
            continue;
          }
          making = making.then(async () => {
            if (state !== 'over') item.sound = await (await prepare(voice.kind))(item.piece.text, voice, item.piece);
          });
          making.catch((e) => giveUp(/** @type {Error} */ (e).message));
        }
        let left = dt;
        for (;;) {
          if (playing) {
            // Another app took the sound, or the tab was put away: it asks for it again.
            if (to.context.state === 'running') silent = 0;
            else {
              void to.context.resume();
              silent += Math.min(FRAME_MAX, dt);
              if (silent > CUT) return giveUp('the browser stopped the sound');
            }
            if (!playing.ended) return follow(playing);
            goTo(playing.piece.end);
            pause = playing.piece.wait;
            playing = null;
            acting.heard = null;
          }
          if (pause > 0) {
            acting.held = false;
            const waited = Math.min(pause, left);
            pause -= waited;
            left -= waited;
            acting.now += waited;
            if (pause > 0) return;
          }
          acting.held = true;
          const next = queue[0];
          if (!next) {
            if (acting.ended) {
              goTo(acting.length);
              line.stop();
            }
            return;
          }
          if (next.sound === undefined) return;
          if (next.sound === null) {
            queue.shift();
            goTo(next.piece.end);
            pause = next.piece.wait;
            continue;
          }
          if (to.context.state !== 'running') {
            void to.context.resume();
            silent += Math.min(FRAME_MAX, dt);
            if (silent > PATIENCE) giveUp('the browser lets a page sound only after a click or a key in it');
            return;
          }
          queue.shift();
          play(next.piece, next.sound);
        }
      },
      stop() {
        state = 'over';
        acting.led = acting.held = false;
        acting.heard = null;
        queue.length = 0;
        try {
          playing?.node.stop();
        } catch {
          // It had ended.
        }
        playing = null;
      },
    };
    return line;
  }

  return { prepare, speak };
}
