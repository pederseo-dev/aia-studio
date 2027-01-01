// When a person who talks to the character has finished (decision 30 in docs/roadmap.md): from what the ears understand and how sure they are
// that a pause is the end, each turn's text, once. No DOM and no sound: src/runtime/ears.js gives it what happens.

/** Seconds waited in a pause before the turn is over: when it is likely the end, and when it is not. */
const SURE = 0.7;
const UNSURE = 1.1;
/** And after new words, as the pause is told a little later. */
const WORDS = UNSURE + 0.8;
/** One more wait, while there is still sound whose text has not come; so many at most, as it may be noise. */
const MORE = 0.3;
const MORES = 5;
/** A sound this loud, this many milliseconds ago, is the person going on. */
const LOUD = 0.02;
const RECENT = 450;
/** Pieces of sound (40 ms) the ears may have left to go through and still be up to date: a busy computer falls behind, and a turn would be cut. */
const BEHIND = 8;

/** Every turn has a number of its own, whoever listens: what is left of another never counts. */
let count = 0;

/** @param {string} text */
const lettersOf = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** @param {{ onHearing?: (text: string) => void, onSaid?: (text: string) => void, onNew?: (turn: number) => void }} tell onNew: another turn starts, and what was heard is forgotten */
export function createTurns({ onHearing = () => {}, onSaid = () => {}, onNew = () => {} }) {
  let turn = ++count;
  let text = '';
  let letters = '';
  let covered = false;
  let behind = 0;
  let loudAt = -Infinity;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;

  const forget = () => {
    clearTimeout(timer);
    text = letters = '';
    onNew((turn = ++count));
  };
  const over = () => {
    const said = text.replace(/\s*(\.\.\.|…)$/, '');
    forget();
    if (said) onSaid(said);
  };
  const wait = (/** @type {number} */ seconds, more = MORES) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (behind > BEHIND) wait(MORE, more);
      else if (more && Date.now() - loudAt < RECENT) wait(MORE, more - 1);
      else over();
    }, seconds * 1000);
  };

  return {
    get turn() {
      return turn;
    },
    /** The pieces of sound given and not gone through. */
    get behind() {
      return behind;
    },
    /** A piece of sound goes to be understood. @param {number} loudness its peak, from 0 to 1 */
    gave(loudness) {
      behind++;
      if (loudness > LOUD) loudAt = Date.now();
    },
    /** One was gone through. */
    went() {
      behind--;
    },
    /** What the turn says up to now. @param {string} now @param {number} of its turn: what is left of one that ended is dropped */
    hear(now, of) {
      if (covered || of !== turn || !now || now === text) return;
      text = now;
      onHearing(text);
      const same = lettersOf(text) === letters;
      letters = lettersOf(text);
      // Only a comma changed: the person did not go on.
      if (!same) wait(WORDS);
    },
    /** A pause. @param {number} likely from 0 to 1, that it is the end @param {number} of its turn */
    pause(likely, of) {
      if (!covered && of === turn && text) wait(likely > 0.5 ? SURE : UNSURE);
    },
    /** Covered, nothing is heard, and what was being said is forgotten. @param {boolean} on */
    cover(on) {
      if (on === covered) return;
      covered = on;
      if (on) forget();
    },
    get covered() {
      return covered;
    },
    forget,
  };
}
