// The microphone of ▶ Live (decision 30): the person talks to the character and sees what its ears understand, as an app will get it. Nobody
// answers: the editor has no AI. It does not hear the character, as the exported component does not (src/runtime/listening.js).

import { liveScript, state } from './state.js';
import { ears } from './voice.js';

/** Seconds covered after the character talks, for the echo of the room. */
const ECHO = 0.3;

/** @type {Record<string, string>} what to do about each problem; the others say theirs */
const HELP = {
  'no-permission': 'There is no permission for the microphone: allow it (in the address bar, or in the system’s privacy settings) and try again',
  'no-microphone': 'No microphone was found, or another app has it',
};

/** Gets the button ready. */
export function setupLiveEars() {
  const button = /** @type {HTMLButtonElement} */ (document.getElementById('script-ears'));
  const shown = /** @type {HTMLElement} */ (document.getElementById('script-heard'));
  /** @type {import('../runtime/ears.js').Hearing | null} */
  let hearing = null;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let watch;
  let talkedAt = -Infinity;

  /** @param {string} text @param {'' | 'now' | 'problem'} [kind] now: the person is still talking */
  const say = (text, kind = '') => {
    shown.textContent = text;
    shown.className = kind;
    shown.hidden = !text;
  };
  const show = () => {
    const on = !!hearing?.listening;
    button.setAttribute('aria-pressed', String(on));
    button.textContent = on ? '■ Stop listening' : '🎙 Talk to it';
    button.style.setProperty('--level', '0');
  };
  const end = () => {
    clearInterval(watch);
    hearing?.stop();
    hearing = null;
    show();
  };
  const failed = (/** @type {import('../runtime/ears.js').EarsError} */ error) => {
    end();
    say(HELP[error.code] ?? error.message, 'problem');
  };

  button.addEventListener('click', async () => {
    if (hearing?.listening) {
      end();
      return say('');
    }
    const doc = state.active;
    const left = () => !state.live || state.active !== doc;
    button.disabled = true;
    say('Getting its ears ready…');
    try {
      const made = await ears.listen({
        hints: String(state.saved?.meta.name ?? ''),
        onHearing: (text) => say(`${text}…`, 'now'),
        onSaid: (text) => say(`It heard: ${text}`),
        onProblem: failed,
      });
      hearing = made;
      if (left()) {
        end();
        say('');
        return;
      }
      say('Listening: say something. Here you see the text an app gets when you finish; nobody answers, as the editor has no AI.');
      show();
      watch = setInterval(() => {
        if (left()) {
          end();
          return say('');
        }
        const script = liveScript();
        if (script && !script.over) talkedAt = performance.now();
        made.cover(performance.now() - talkedAt < ECHO * 1000);
        button.style.setProperty('--level', String(Math.min(1, made.level * 3)));
      }, 60);
    } catch (error) {
      failed(/** @type {import('../runtime/ears.js').EarsError} */ (error));
    } finally {
      button.disabled = false;
    }
  });
  show();
}
