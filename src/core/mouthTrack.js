// When each mouth of what is said shows (decision 26 in docs/roadmap.md): from the letters with their times to the
// shapes the eye can read. Letters go faster than mouths: an "m" may sound for 25 ms, and a shape that short is not seen.
// So every shape lasts at least SHORTEST, in seconds of what is heard, whatever the frames (more, when the document has
// its drawings per second: one of them); the lips that shut (m, b, p),
// which are what is missed most, show before the rest; and none starts after its sound: one that needs more time begins before.

/**
 * @typedef {{ t: number, shape: string | null | undefined, letter: string }} Cue a letter that starts to sound at `t`;
 *   shape: its mouth (null or undefined: the one before stays, as in the space between two words)
 * @typedef {{ from: number, to: number, shape: string, rank: number }} Shown a mouth and when; rank: which stays when two do not fit
 */

/** The least time a mouth shows, in seconds: two frames of a video of 30 a second. */
export const SHORTEST = 0.07;

/** A silence shorter than this is part of a sound, as before a "t"; a longer one shuts the mouth. */
const SILENCE = 0.1;

const LIPS = 3;
/** What stays when there is no time for all: the lips that shut, then the vowels and silence, then f and v. @param {string} letter */
const rankOf = (letter) => (/[mbp]/.test(letter) ? LIPS : /[aeiou]/.test(letter) || !letter ? 2 : /[fv]/.test(letter) ? 1.5 : 1);

/** @param {Shown} s */
const lengthOf = (s) => s.to - s.from;

/** The same mouth twice in a row is one; what has no time is none. @param {Shown[]} track */
function joined(track) {
  /** @type {Shown[]} */
  const out = [];
  for (const s of track) {
    if (lengthOf(s) <= 1e-9) continue;
    const last = out.at(-1);
    if (last?.shape === s.shape) Object.assign(last, { to: s.to, rank: Math.max(last.rank, s.rank) });
    else out.push({ ...s });
  }
  return out;
}

/** Shuts the mouth from `a` to `b`, but for lips that are shut already. @param {Shown[]} track @param {string} rest @param {number} a @param {number} b */
const hushed = (track, rest, a, b) =>
  track.flatMap((s) => {
    if (s.rank === LIPS || s.to <= a || s.from >= b) return [s];
    return [{ ...s, to: Math.max(s.from, a) }, { from: Math.max(s.from, a), to: Math.min(s.to, b), shape: rest, rank: 2 }, { ...s, from: Math.min(s.to, b) }];
  });

/**
 * Gives the lips that shut the time they need: from the mouth before, or else from the next. Between two of them the mouth
 * has time to open; where it has not ("mamá", said fast), two are one, and a short third is left out: it would stay shut.
 * @param {Shown[]} track @param {number} end @param {number} least
 */
function shutLips(track, end, least) {
  /** @type {(Shown & { two?: boolean })[]} */
  const lips = [];
  /** @type {Shown[]} */
  const others = [];
  track.forEach((s, i) => {
    if (s.rank !== LIPS) return void others.push(s);
    const last = lips.at(-1);
    // An "m" and a "p" drawn apart go one after the other.
    const earliest = last ? last.to + (last.shape === s.shape ? least : 0) : 0;
    if (!last || s.from >= earliest - 1e-9) {
      const from = Math.min(s.from, Math.max(earliest, s.to - least));
      lips.push({ ...s, from, to: Math.min(end, Math.max(s.to, from + least)) });
      return;
    }
    const open = [track[i - 1], track[i + 1]].find((o) => o && o.rank !== LIPS);
    if (last.two && open && lengthOf(s) < least) others.push({ ...s, shape: open.shape, rank: open.rank });
    else Object.assign(last, { to: Math.max(last.to, s.to), two: true });
  });
  // The others keep the time the lips leave.
  /** @type {Shown[]} */
  const out = [];
  let k = 0;
  for (const s of others) {
    let { from } = s;
    while (k < lips.length && lips[k].to <= from + 1e-9) out.push(lips[k++]);
    for (; k < lips.length && lips[k].from < s.to; k++) {
      if (lips[k].from > from) out.push({ ...s, from, to: lips[k].from });
      if (lips[k].to >= s.to - 1e-9) {
        from = s.to;
        break;
      }
      out.push(lips[k]);
      from = lips[k].to;
    }
    if (from < s.to) out.push({ ...s, from });
  }
  return [...out, ...lips.slice(k)].map(({ from, to, shape, rank }) => ({ from, to, shape, rank }));
}

/**
 * The mouths of something said, one after another from 0 to its end.
 * @param {Cue[]} cues in order @param {number} end when it ends @param {string} rest the mouth in silence
 * @param {[number, number][]} [quiet] when nothing is heard @param {number} [least] the least time a mouth shows
 * @returns {Shown[]}
 */
export function mouthTrack(cues, end, rest, quiet = [], least = SHORTEST) {
  /** @type {Shown[]} */
  let track = [{ from: 0, to: cues[0]?.t ?? end, shape: rest, rank: 2 }];
  cues.forEach(({ t, shape, letter }, i) => {
    const to = cues[i + 1]?.t ?? end;
    const before = /** @type {Shown} */ (track.at(-1));
    track.push({ from: t, to, ...(shape ? { shape, rank: shape === rest ? 2 : rankOf(letter) } : { shape: before.shape, rank: before.rank === LIPS ? LIPS : 1 }) });
  });
  for (const [a, b] of quiet) if (b - a >= SILENCE) track = hushed(track, rest, a, b);
  track = joined(track);

  track = joined(shutLips(track, end, least));

  // Then the others, the least needed first: each begins a little before, if the mouth before it has time to spare, or
  // leaves its time to the next one. The lips give none: they would open before they sound.
  for (;;) {
    let i = -1;
    track.forEach((s, k) => {
      if (lengthOf(s) >= least - 1e-9 || s.rank === LIPS) return;
      if (i < 0 || s.rank < track[i].rank || (s.rank === track[i].rank && lengthOf(s) < lengthOf(track[i]))) i = k;
    });
    if (i < 0 || track.length === 1) return track;
    const [before, s, next] = [track[i - 1], track[i], track[i + 1]];
    const needs = least - lengthOf(s);
    if (before && before.rank !== LIPS && lengthOf(before) - least >= needs - 1e-9) {
      s.from -= needs;
      before.to = s.from;
      continue;
    }
    if (next && (next.rank !== LIPS || !before || before.rank === LIPS)) next.from = s.from;
    else before.to = s.to;
    track.splice(i, 1);
    track = joined(track);
  }
}

/** The mouth at a moment of a track, or undefined past its end. @param {Shown[]} track @param {number} t */
export function mouthAt(track, t) {
  let lo = 0;
  let hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid].from <= t + 1e-9) lo = mid + 1;
    else hi = mid;
  }
  const s = track[Math.max(0, lo - 1)];
  // The script is over that near its end too (isOver), and no frame comes after.
  return s && t < s.to - 1e-9 ? s : undefined;
}

/** Seconds of each step the loudness is read at. */
const STEP = 0.01;

/**
 * When a sound is not heard: under a fifteenth of its own loudness.
 * @param {Float32Array} wav @param {number} sampleRate @returns {[number, number][]} in seconds of the sound
 */
export function quietOf(wav, sampleRate) {
  const size = Math.round(sampleRate * STEP);
  /** @type {number[]} the power of each step */
  const power = [];
  for (let at = 0; at < wav.length; at += size) {
    let sum = 0;
    const to = Math.min(wav.length, at + size);
    for (let i = at; i < to; i++) sum += wav[i] * wav[i];
    power.push(sum / (to - at));
  }
  const loud = power.filter((p) => p > 1e-4);
  const least = loud.reduce((sum, p) => sum + p, 0) / Math.max(1, loud.length) / 225;
  /** @type {[number, number][]} */
  const quiet = [];
  power.forEach((p, i) => {
    if (p > least) return;
    const last = quiet.at(-1);
    if (last && last[1] === i) last[1] = i + 1;
    else quiet.push([i, i + 1]);
  });
  return quiet.map(([a, b]) => [a * STEP, b * STEP]);
}
