// The Space key does two things: held, a drag moves the view (navigate.js); tapped, it plays or stops. Which one it was
// is known only when it is let go: a tap is short, with nothing else done meanwhile.

/** Longer than this, in ms, it was held to move the view. */
export const TAP = 400;

export function createSpaceTap() {
  /** @type {number | null} when it was pressed, while it can still be a tap */
  let since = null;
  let held = false;
  return {
    /** It is down; the key's own repeats change nothing. @param {number} now ms @param {boolean} [alone] with no Ctrl, Alt… */
    press(now, alone = true) {
      if (!held) since = alone ? now : null;
      held = true;
    },
    /** Something else was done with it held (a drag, another key): it is not a tap any more. */
    use() {
      since = null;
    },
    /** It is up. @param {number} now ms @returns {boolean} whether it was a tap */
    release(now) {
      const tap = held && since !== null && now - since <= TAP;
      held = false;
      since = null;
      return tap;
    },
    get held() {
      return held;
    },
  };
}
