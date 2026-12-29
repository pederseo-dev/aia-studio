// Drawings per second (decision 28 in docs/roadmap.md): a document may be drawn 15 or 12 times a second, as animation on
// twos, instead of on every frame. All of it changes together and holds still until the next drawing. Only when it is drawn
// changes: the keys, the voice, the gestures' lengths and the script stay as they are.
//
// The drawings fall on the multiples of 1/n of what plays: a clip from its start, the live layer from its own. A key shows
// in the drawing nearest to it, so none falls between two; a gesture starts on a drawing (live.js), so it looks the same
// each time. The one evaluator (pose.js) reads it from the document, so all that plays agrees.

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./pose.js').Key} Key
 */

/** The value of the document's `drawingsPerSecond` that draws on every frame. */
export const EVERY_FRAME = 'every-frame';

/** What float noise may move a time, in drawings: far less than a frame. */
const NOISE = 1e-6;

/** Without float noise: two times that are the same moment are equal. @param {number} t */
const clean = (t) => Math.round(t * 1e9) / 1e9 || 0;

/** How many drawings a second a document has, or 0 when it is drawn on every frame. @param {Doc} doc */
export function drawingsOf(doc) {
  const n = Number(doc.meta.drawingsPerSecond);
  return n > 0 ? n : 0;
}

/** The time of the drawing that is seen at t. @param {number} t @param {number} n */
export const drawingAt = (t, n) => (n ? clean(Math.floor(t * n + NOISE) / n) : t);

/** The time of the drawing nearest to t: the one a key at t shows in. @param {number} t @param {number} n */
export const nearestDrawing = (t, n) => (n ? clean(Math.floor(t * n + 0.5 + NOISE) / n) : t);

/** The time of the first drawing from t on. @param {number} t @param {number} n */
export const nextDrawing = (t, n) => (n ? clean(Math.ceil(t * n - NOISE) / n) : t);

/**
 * The time of the drawing a key of a clip shows in: the nearest; one at the end of a clip that ends, the first from there on,
 * as that is when the end is seen (so a blink of two or three drawings shuts and opens).
 * @param {number} t @param {number} n @param {number} end when the clip ends, Infinity when it goes round
 */
export const keyDrawing = (t, n, end) => (t >= end - 1e-9 ? nextDrawing(t, n) : nearestDrawing(t, n));

/** When a clip ends by itself, or Infinity when it goes round. @param {import('./document.js').DocObject} clip */
export const endOf = (clip) => (clip.loop === 'loop' || clip.loop === 'pingpong' ? Infinity : Number(clip.duration ?? 1));

/** Whether a time of a clip is its end, that is always seen as it is; one that goes round has it only at its very length. @param {import('./document.js').DocObject} clip @param {number} t */
export function isEnd(clip, t) {
  const end = Number(clip.duration ?? 1);
  return t >= end - 1e-9 && (endOf(clip) === end || t <= end + 1e-9);
}

/**
 * The moment a still picture of a time shows: the drawing nearest to it, so a key's own time shows the key; an end, itself.
 * @param {Doc} doc @param {string | null | undefined} id the clip, if any @param {number} t
 */
export function stillAt(doc, id, t) {
  const clip = doc.objects.find((o) => o.id === id && o.type === 'clip');
  return clip && (clip.usage === 'pose' || isEnd(clip, t)) ? t : nearestDrawing(t, drawingsOf(doc));
}

/**
 * A track's keys at the drawings they show in, for a round of its clip that began `before` seconds after the clip did.
 * Of several in one drawing, the last one shows.
 * @param {Key[]} keys in order @param {unknown} setup what it starts from, with no key at 0 @param {number} n
 * @param {number} before @param {number} end when the clip ends (endOf) @param {number} [back] of a round that goes back (pingpong): when the whole of it ends
 * @returns {Key[]}
 */
export function snappedKeys(keys, setup, n, before, end, back) {
  const all = keys[0]?.t > 0 ? [{ t: 0, value: setup, ease: keys[0].ease === 'smooth' ? keys[0].ease : undefined }, ...keys] : keys;
  /** @type {Key[]} */
  const out = [];
  for (const key of all) {
    const t = back === undefined ? clean(keyDrawing(before + key.t, n, before + end) - before) : clean(back - nearestDrawing(before + back - key.t, n) + before);
    if (out.length && t <= /** @type {Key} */ (out.at(-1)).t) {
      // Going back, the last one seen is the first of them.
      if (back === undefined) out[out.length - 1] = { ...key, t };
      else out[out.length - 1] = { ...out[out.length - 1], ease: key.ease };
    } else out.push({ ...key, t });
  }
  return out;
}

/**
 * The keys that are never seen: another of their track, with another value, shows in their drawing.
 * @param {Doc} doc @param {string} [only] a clip
 * @returns {{ clip: string, track: string, t: number, by: number }[]} by: the time of the key that shows instead
 */
export function unseenKeys(doc, only) {
  const n = drawingsOf(doc);
  if (!n) return [];
  return doc.objects.flatMap((clip) => {
    if (clip.type !== 'clip' || clip.usage === 'pose' || (only !== undefined && clip.id !== only)) return [];
    const tracks = /** @type {import('./pose.js').Tracks} */ (clip.tracks ?? {});
    const end = Number(clip.duration ?? 1);
    // Going round, a round starts anywhere between two drawings: two keys nearer than a drawing may fall in one.
    const round = clip.loop === 'hold' ? Number(clip.holdTo ?? end) - Number(clip.holdFrom ?? 0) : clip.loop === 'loop' || clip.loop === 'pingpong' ? end : 0;
    // A hold comes in from its start, on a drawing.
    const came = clip.loop === 'hold' ? Number(clip.holdFrom ?? 0) : 0;
    const uneven = Math.abs(nearestDrawing(round, n) - round) > NOISE;
    return Object.entries(tracks).flatMap(([target, properties]) =>
      Object.entries(properties).flatMap(([property, keys]) =>
        keys.flatMap((key, i) => {
          // After the last one of a loop, the first of its next round.
          const next = keys[i + 1] ?? (clip.loop === 'loop' && key.t < end - 1e-9 ? { t: end + keys[0].t, value: keys[0].value } : undefined);
          if (!next || JSON.stringify(next.value) === JSON.stringify(key.value)) return [];
          const together = uneven && key.t >= came && next.t < endOf(clip) - 1e-9 ? next.t - key.t < 1 / n - NOISE : keyDrawing(key.t, n, endOf(clip)) === keyDrawing(next.t, n, endOf(clip));
          return together ? [{ clip: clip.id, track: `${target}.${property}`, t: key.t, by: (keys[i + 1] ?? keys[0]).t }] : [];
        }),
      ),
    );
  });
}

/** Those keys in words, or ''. @param {Doc} doc @param {string} [only] a clip */
export function unseenText(doc, only) {
  const lost = unseenKeys(doc, only);
  if (!lost.length) return '';
  const short = (/** @type {number} */ t) => Math.round(t * 1000) / 1000;
  const said = lost.slice(0, 6).map((k) => `${k.clip} ${k.track} at ${short(k.t)} s (the key at ${short(k.by)} s shows)`);
  return `At ${drawingsOf(doc)} drawings a second ${lost.length === 1 ? 'a key is' : `${lost.length} keys are`} not seen, as the next one falls in the same drawing: ${said.join(', ')}${lost.length > 6 ? ` and ${lost.length - 6} more` : ''}. Put them at least ${short(Math.ceil(1000 / drawingsOf(doc)) / 1000)} s apart.`;
}

/** What a video or a sheet of `fps` frames a second does to the drawings, or ''. @param {Doc} doc @param {number} fps */
export function framesNote(doc, fps) {
  const n = drawingsOf(doc);
  if (!n || fps % n === 0) return '';
  if (fps < n) return `At ${fps} frames a second some of its ${n} drawings a second are left out: use ${n} or ${2 * n}.`;
  return `${fps} frames a second do not divide evenly into its ${n} drawings a second, so some last longer than others: ${n * Math.max(1, Math.round(fps / n))} do.`;
}
