// The model of the expressive voice, running (Tiny-TTS, decision 29 in docs/roadmap.md): numbers in, sound out. It has two
// halves, the one that speaks (sounds → a drawing of the voice and its melody) and the one that makes it heard, which takes
// the buzz of the vocal cords ready made. It runs in a worker, from inside the voice's file (tools/voices.js puts it
// there), so a character with no voice does not carry it. It imports nothing.

const RATE = 24000;
/** Samples of each unit of the lengths, and of each step of the second half. */
const HOP = 256;
const FINE = 64;
const SIZE = 1024;
const BINS = SIZE / 2 + 1;

const window1 = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
const COS = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE));
const SIN = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / SIZE));
const SWAP = Uint16Array.from({ length: SIZE }, (_, i) => {
  let r = 0;
  for (let bit = 0; bit < 10; bit++) r |= ((i >> bit) & 1) << (9 - bit);
  return r;
});

/** The Fourier transform of SIZE numbers, in their place. @param {Float64Array} re @param {Float64Array} im @param {1 | -1} sign -1 there, 1 back (not divided) */
function fft(re, im, sign) {
  for (let i = 0; i < SIZE; i++) {
    const j = SWAP[i];
    if (j <= i) continue;
    [re[i], re[j]] = [re[j], re[i]];
    [im[i], im[j]] = [im[j], im[i]];
  }
  for (let m = 2; m <= SIZE; m *= 2) {
    const half = m / 2;
    const step = SIZE / m;
    for (let i = 0; i < SIZE; i += m) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * step];
        const s = sign * SIN[k * step];
        const a = i + k;
        const b = a + half;
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

/** The buzz of the vocal cords at each frame's pitch (0: none). @param {ArrayLike<number>} pitch */
function buzz(pitch) {
  const frames = pitch.length;
  const out = new Float64Array((frames - 1) * HOP);
  // Where there is none it takes its neighbor's, so it does not slide.
  const held = Float64Array.from(pitch);
  let last = 0;
  for (let i = 0; i < frames; i++) held[i] > 1 ? (last = held[i]) : (held[i] = last);
  for (let i = frames - 1; i >= 0; i--) held[i] > 1 ? (last = held[i]) : (held[i] = last);
  let phase = 0;
  for (let n = 0; n < out.length; n++) {
    const at = n / HOP;
    const i = Math.floor(at);
    const w = at - i;
    const hz = held[i] * (1 - w) + held[i + 1] * w;
    const loud = (pitch[i] > 1 ? 1 - w : 0) + (pitch[i + 1] > 1 ? w : 0);
    phase = (phase + (2 * Math.PI * hz) / RATE) % (2 * Math.PI);
    if (!loud) continue;
    // Every harmonic that fits, added up at once.
    const count = Math.max(1, Math.ceil((0.5 * RATE) / Math.max(20, hz)) - 1);
    const d = Math.sin(phase / 2);
    out[n] = ((Math.abs(d) < 1e-4 ? count : Math.sin((count + 0.5) * phase) / Math.max(2 * d, 1e-8) - 0.5) * loud) / 256;
  }
  return out;
}

/** @param {Float64Array} wave */
function spectrum(wave) {
  const frames = wave.length / FINE + 1;
  const real = new Float32Array(BINS * frames);
  const imaginary = new Float32Array(BINS * frames);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  for (let t = 0; t < frames; t++) {
    for (let i = 0; i < SIZE; i++) {
      // Past its ends it is seen as in a mirror.
      let k = Math.abs(t * FINE + i - SIZE / 2);
      if (k >= wave.length) k = 2 * wave.length - 2 - k;
      re[i] = (wave[k] ?? 0) * window1[i];
      im[i] = 0;
    }
    fft(re, im, -1);
    for (let b = 0; b < BINS; b++) {
      real[b * frames + t] = re[b];
      imaginary[b * frames + t] = im[b];
    }
  }
  return { real, imaginary, frames };
}

/** The sound of a spectrum. @param {ArrayLike<number>} real @param {ArrayLike<number>} imaginary @param {number} frames */
function waveOf(real, imaginary, frames) {
  const length = (frames - 1) * FINE;
  const sum = new Float64Array(length + SIZE);
  const weight = new Float64Array(length + SIZE);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  for (let t = 0; t < frames; t++) {
    for (let b = 0; b < BINS; b++) {
      const inside = b > 0 && b < SIZE / 2;
      re[b] = real[b * frames + t];
      im[b] = inside ? imaginary[b * frames + t] : 0;
      if (!inside) continue;
      re[SIZE - b] = re[b];
      im[SIZE - b] = -im[b];
    }
    fft(re, im, 1);
    for (let i = 0; i < SIZE; i++) {
      sum[t * FINE + i] += (re[i] / SIZE) * window1[i];
      weight[t * FINE + i] += window1[i] ** 2;
    }
  }
  return Float32Array.from({ length }, (_, i) => sum[i + SIZE / 2] / Math.max(1e-8, weight[i + SIZE / 2]));
}

/** The same numbers for the same seed, from 0 to 1. @param {number} seed */
function randomFrom(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The loudest a sample gets. */
const PEAK = 0.98;

/**
 * @typedef {{ ids: number[], speaker: number, language: number, style: Float32Array, guide: number, pace: number, seed: number }} Asked
 *   ids: the sounds, by number; style: how it is said (123 numbers) and guide, how much; pace: how long each sound lasts
 */

/**
 * @param {any} ort ONNX Runtime @param {Uint8Array} speech @param {Uint8Array} sound the two halves of the model
 */
export async function createEngine(ort, speech, sound) {
  const options = { executionProviders: ['wasm'] };
  const first = await ort.InferenceSession.create(speech, options);
  const second = await ort.InferenceSession.create(sound, options);
  const floats = (/** @type {Float32Array | number[]} */ data, /** @type {number[]} */ shape) => new ort.Tensor('float32', data, shape);
  const whole = (/** @type {number[]} */ data, /** @type {number[]} */ shape) => new ort.Tensor('int64', BigInt64Array.from(data, BigInt), shape);
  /** @param {Asked} asked @returns {Promise<{ wav: Float32Array, lengths: number[] }>} lengths: seconds of each sound */
  return async ({ ids, speaker, language, style, guide, pace, seed }) => {
    const random = randomFrom(seed);
    const noise = Float32Array.from({ length: ids.length * 3 }, () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
    const said = await first.run({
      phonemes: whole(ids, [1, ids.length]), speaker: whole([speaker], [1]), language: whole([language], [1]),
      style: floats(style, [1, style.length]), noise: floats(noise, [1, ids.length, 3]), guide: floats([guide], [1]), pace: floats([pace], [1]),
    });
    const { real, imaginary, frames } = spectrum(buzz(said.f0.data));
    const made = await second.run({ mel: said.mel, f0: said.f0, src_re: floats(real, [1, BINS, frames]), src_im: floats(imaginary, [1, BINS, frames]) });
    const wav = waveOf(made.real.data, made.imag.data, frames);
    const peak = wav.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
    if (peak > PEAK) wav.forEach((x, i) => (wav[i] = (x * PEAK) / peak));
    return { wav, lengths: Array.from(said['/Round_output_0'].data, (n) => (Math.max(0, Number(n)) * HOP) / RATE) };
  };
}

/** What the worker does: first its engine, then each text's numbers made into sound. @param {any} scope the worker */
export function serve(scope) {
  /** @type {Awaited<ReturnType<typeof createEngine>>} */
  let run;
  scope.onmessage = async (/** @type {{ data: any }} */ { data }) => {
    try {
      if (data.engine) {
        const url = URL.createObjectURL(new Blob([data.engine], { type: 'text/javascript' }));
        const ort = await import(/* @vite-ignore */ url);
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.wasmBinary = data.wasm.buffer;
        run = await createEngine(ort, data.speech, data.sound);
        return scope.postMessage({ id: data.id });
      }
      scope.postMessage({ id: data.id, ...(await run(data)) });
    } catch (error) {
      scope.postMessage({ id: data.id, error: String(/** @type {any} */ (error)?.message ?? error) });
    }
  };
}
