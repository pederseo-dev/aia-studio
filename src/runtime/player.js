// The runtime: plays an aia-studio document outside the editor, in any web page, with no dependencies (decision 5:
// the runtime is the contract every part must play in). It draws the document (shared points, followed stretches,
// layer transforms, switches, bones) and plays its clips with params (decision 14), through the same evaluator as the
// editor and the AI's previews (src/core/pose.js).
//
//   import { createPlayer } from './player.js';
//   const player = createPlayer(document.querySelector('svg'), doc);  // doc: the document's JSON
//   player.play('idle');                       // puppet clips stack (decision 16): idle, then talk on top
//   player.play('talk');                       // a loop goes on until stopped; gestures (once, hold) go one at a time
//   player.stop('talk');                       // goes out with its fade (a hold ends its round); stop() stops them all
//   player.set({ head_turn: 0.5 });            // params: the poses they blend show, playing or not
//   player.play('intro');                      // a scene (Animate) plays alone, from its start
//   player.show({ clip: 'wave', t: 0.3 });     // one moment, still
//   player.perform('Hello {mood: happy}');     // acts a script (decision 21, src/core/perform.js)
//   player.contract();                         // what it takes, for the app's AI
//   player.update(changedDoc);
//
// The exported component (src/runtime/component.js) stands on it.
//
// A .aia file (decision 17: the document as it plays, its pictures inside) plays with
//   const player = await loadAia(svg, 'character.aia');    // fetches it; openAia(svg, file) takes it already read
//
// The live layer is src/core/live.js, the same the editor's ▶ Live plays.
//
// Image layers find their files in `assets/<name>` next to the page, or in `options.assets` ({ "face.png": url }),
// which is how the exported page carries them inside.
//
// It draws with the same drawDocument as the editor and the AI's previews (src/core/draw.js), so what is made in the
// editor is what plays.

import { drawDocument } from '../core/draw.js';
import { drawingAt, drawingsOf, stillAt } from '../core/drawings.js';
import { evaluate, isScene } from '../core/pose.js';
import { advance, clear, createLive, endGestures, frame as liveFrame, isBusy, momentOf, play, set, setError, stepOf, stop } from '../core/live.js';
import { act, createActing, finish, hush, isOver, letterAt, say, syncTo } from '../core/perform.js';
import { contractOf } from '../core/contract.js';
import { readAiaFile } from '../core/aiaFile.js';
import { voiceOf } from '../core/voice.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/draw.js').SvgNode} SvgNode
 * @typedef {import('../core/pose.js').Params} Params
 * @typedef {{ delay?: number, duration?: number | null, voice?: boolean }} PerformOptions seconds: how long it waits to start, and how
 *   long it lasts (the length of the app's audio it goes with; none: a calm voice's pace). voice: false acts it with no
 *   sound, when the character has a voice; so does a delay or a duration
 * @typedef {{ readonly text: string, readonly ignored: { mark: string, problem: string }[], readonly letter: number,
 *   readonly finished: Promise<boolean>, add(piece: string): void, end(): void }} Performance a script being acted
 *   text: what is said, without the marks; ignored: the marks that do nothing, and why; letter: the letter of the text
 *   it is at; finished: true when it was all acted, false when another script or a stop took its place; add and end:
 *   the next piece of a script that comes in pieces, and that no more come
 */

const NS = 'http://www.w3.org/2000/svg';

/**
 * A player on an <svg> element: it sizes it to the artboard and draws the document inside.
 * @param {SVGSVGElement} svg
 * @param {Doc} doc
 * @param {{ assets?: Record<string, string>, speaker?: import('./speaker.js').Speaker }} [options] assets: the URL of
 *   each asset file by its name; speaker: what makes the document's voice heard (none: its scripts are silent)
 */
export function createPlayer(svg, doc, { assets = {}, speaker } = {}) {
  /** @param {string} src */
  const assetUrl = (src) => (Object.prototype.hasOwnProperty.call(assets, src) ? assets[src] : `assets/${src}`);
  /** Several characters in one page: the ids of their masks never mix. */
  const idPrefix = `aia-${Math.random().toString(36).slice(2, 10)}-`;
  const page = svg.ownerDocument;
  /** @param {SvgNode} node @returns {Element} */
  const build = (node) => {
    const el = page.createElementNS(NS, node.tag);
    for (const [name, value] of Object.entries(node.attrs)) el.setAttribute(name, String(value));
    for (const child of node.children) el.append(build(child));
    return el;
  };
  /** @type {Doc} */
  let current = doc;
  /** @type {string | null} a scene playing, or the clip of a still moment; null: the live layer shows */
  let clip = null;
  let time = 0;
  /** The puppet clips playing and the params (src/core/live.js). */
  const live = createLive();
  /** Seconds since the last frame. */
  let dt = 0;
  const view = page.defaultView ?? globalThis;
  /** @type {number | null} */
  let frame = null;
  /** Whether something changed that the next frame must draw, whatever plays. */
  let dirty = false;
  /** Whether the svg was seen in the page: once it is taken out, its frames stop. */
  let placed = false;
  /**
   * The script it acts, or acted last; line: its voice, when it is heard.
   * @type {{ acting: import('../core/perform.js').Acting, line: import('./speaker.js').Line | null, settle: (whole: boolean) => void } | null}
   */
  let script = null;
  const speaking = () => script !== null && !isOver(script.acting);

  function draw() {
    dirty = false;
    const { width, height, background, nodes } = drawDocument(current, { assetUrl, idPrefix, pose: evaluate(current, clip ? { clip, t: time, params: live.params } : momentOf(live, current)) });
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    if (!svg.hasAttribute('width') && !svg.hasAttribute('height')) {
      svg.setAttribute('width', String(width));
      svg.setAttribute('height', String(height));
    }
    /** @type {Element[]} */
    const children = [];
    if (background) children.push(build({ tag: 'rect', attrs: { width, height, fill: background }, children: [] }));
    children.push(...nodes.map(build));
    svg.replaceChildren(...children);
  }

  /** Stops the frames. */
  function halt() {
    if (frame !== null) view.cancelAnimationFrame?.(frame);
    frame = null;
  }

  /**
   * Runs a frame each time the page paints while something plays.
   * @param {() => boolean} step moves on by `dt`; false when nothing plays any more
   * @param {() => boolean} [still] whether the step changed nothing to draw
   */
  function run(step, still) {
    halt();
    /** @type {number | null} */
    let last = null;
    /** @param {number} now */
    const tick = (now) => {
      if (svg.isConnected) placed = true;
      else if (placed) {
        frame = null;
        script?.line?.stop();
        script?.settle(false);
        return;
      }
      dt = last === null ? 0 : stepOf((now - last) / 1000, !clip && !!script?.acting.heard);
      last = now;
      const going = step();
      if (dirty || !still?.()) draw();
      frame = going ? view.requestAnimationFrame(tick) : null;
    };
    frame = view.requestAnimationFrame(tick);
  }

  /** The live layer's frames, while a puppet clip plays or a script is acted. When nothing changes, nothing is drawn. */
  const runLive = (now = true) => {
    if (now) dirty = true;
    if (frame !== null) return;
    let still = false;
    run(
      () => {
        script?.line?.step(dt);
        // Also a script a sync took to its end: that last step closes the mouth.
        still = !liveFrame(live, current, dt, (seconds, ahead) => (script ? act(script.acting, live, current, seconds, ahead) : advance(live, current, seconds)));
        // Also one whose end came when it had said it all.
        if (script && !speaking()) script.settle(true);
        return isBusy(live) || speaking();
      },
      () => still,
    );
  };

  /** Shows the live layer again, after a scene or a still moment. */
  function leaveMoment() {
    if (!clip) return;
    halt();
    clip = null;
  }

  /** Ends the script where it is, for another or for good: the mouth closes; what it set and turned on stays. */
  function endScript() {
    if (!script) return;
    const spoken = script.acting.led;
    script.line?.stop();
    // What it had reached and no frame did yet: two scripts may come within one frame.
    act(script.acting, live, current, 0);
    if (spoken || speaking()) hush(live, current);
    script.settle(false);
    script = null;
  }

  /** Ends all that plays live at once, with no fade, for a scene or a still moment. */
  function clearLive() {
    endScript();
    clear(live);
    live.glides = {};
  }

  draw();
  return {
    /** The document it plays. */
    get document() {
      return current;
    },
    /** What an app's AI reads to drive it: each param and puppet clip, and its values (aia contract gives the same). */
    contract() {
      return contractOf(current);
    },
    /** Plays another version of the document (for example after a change). @param {Doc} next */
    update(next) {
      current = next;
      draw();
    },
    /**
     * Plays a clip from its start. A puppet clip goes with the others that play: the background until it is stopped, and
     * a gesture (once or hold) over it, when the ones before end; a scene plays alone.
     * @param {string} id
     */
    play(id) {
      const found = current.objects.find((o) => o.id === id && o.type === 'clip');
      if (!found) throw new Error(`There is no clip "${id}"`);
      if (isScene(found)) {
        // A scene plays alone: what played live goes.
        clearLive();
        clip = id;
        time = 0;
        const once = (found.loop ?? 'once') === 'once';
        const duration = Number(found.duration ?? 1);
        /** The drawing that is seen, when the document has them: until the next one, there is nothing to draw. */
        const drawing = () => (once && time >= duration ? Infinity : drawingAt(time, drawingsOf(current)));
        let still = false;
        dirty = true;
        return run(
          () => {
            const was = drawing();
            time += dt;
            still = drawingsOf(current) > 0 && drawing() === was;
            return !(once && time >= duration);
          },
          () => still,
        );
      }
      leaveMoment();
      play(live, current, id);
      runLive();
    },
    /**
     * Acts a script: text with marks of what it does at that word ({mood: happy}, {wave}, {wait: 0.5}). It replaces the
     * one that plays; the background stays on, the gesture that plays ends and the ones that wait are dropped. With no text, the script comes in pieces: `add` each one, then `end`.
     * @param {string} [text] @param {PerformOptions} [options] @returns {Performance}
     */
    perform(text, { delay, duration, voice: heard = true } = {}) {
      if (text !== undefined && typeof text !== 'string') throw new Error('perform takes a text; for one that comes in pieces: const talk = perform(), then talk.add(piece) and talk.end()');
      leaveMoment();
      endScript();
      endGestures(live, current);
      // Asked for, even if the length of the page's audio is not known yet (NaN).
      const theirs = (delay ?? null) !== null || (duration ?? null) !== null;
      const voice = heard && speaker && !theirs ? voiceOf(current) : null;
      const acting = createActing({ delay, duration, led: voice !== null });
      /** @type {(whole: boolean) => void} */
      let settle = () => {};
      /** @type {Promise<boolean>} */
      const finished = new Promise((resolve) => (settle = resolve));
      const mine = { acting, line: voice && speaker ? speaker.speak(acting, voice) : null, settle };
      script = mine;
      // The pieces of one another script replaced are still read, for its text; nothing acts them.
      const wake = () => script === mine && runLive();
      if (text !== undefined) {
        say(acting, current, text);
        finish(acting);
      }
      wake();
      return {
        get text() {
          return acting.text;
        },
        get ignored() {
          return acting.marks.flatMap(({ mark, problem }) => (problem ? [{ mark, problem }] : []));
        },
        get letter() {
          return letterAt(acting);
        },
        finished,
        add(piece) {
          say(acting, current, piece);
          wake();
        },
        end() {
          finish(acting);
          wake();
        },
      };
    },
    /**
     * The app's audio is at this letter of the script's text (without its marks): the script goes there. The character's
     * own voice lets go of it.
     * @param {number} letter
     */
    sync(letter) {
      if (!script) return;
      script.line?.stop();
      syncTo(script.acting, letter);
      runLive();
    },
    /** Ends the script: it stops talking, its mouth closes and its gestures end. The background, as the breathing, goes on. */
    hush() {
      endScript();
      endGestures(live, current);
      if (!clip) runLive();
    },
    /**
     * Stops a puppet clip (the background goes out with its fade; a gesture always ends, so a hold ends its round and goes
     * out), or everything at once with no id, the script too (a scene stops where it is).
     * @param {string} [id]
     */
    stop(id) {
      if (clip && (id === undefined || id === clip)) return halt();
      if (id === undefined) endScript();
      stop(live, current, id);
      if (!clip && isBusy(live)) runLive();
    },
    /**
     * Shows one moment, still: a clip (or none: the setup) at a time, with params.
     * @param {{ clip?: string | null, t?: number, params?: Params }} moment
     */
    show(moment) {
      halt();
      clip = moment.clip ?? null;
      time = stillAt(current, clip, moment.t ?? 0);
      const error = moment.params ? setError(current, moment.params) : null;
      if (error) throw new Error(error);
      // A still moment: what played live is gone.
      clearLive();
      if (moment.params) set(live, moment.params);
      draw();
    },
    /**
     * Sets params (the others keep theirs); the poses they blend show. A name that is not a param or a value of the
     * wrong kind is refused, saying why (a number out of its range is kept in it).
     * @param {Params} values
     */
    set(values) {
      const error = setError(current, values);
      if (error) throw new Error(error);
      set(live, values);
      // With its drawings per second it shows in the next one, with all the rest.
      if (!clip && drawingsOf(current)) runLive(false);
      else if (frame === null) draw();
      else dirty = true;
    },
  };
}

/**
 * A player for a `.aia` file already read (its JSON parsed): its document, with its pictures.
 * @param {SVGSVGElement} svg @param {unknown} file @param {import('./speaker.js').Speaker} [speaker]
 */
export function openAia(svg, file, speaker) {
  const { document: doc, assets } = readAiaFile(file);
  return createPlayer(svg, doc, { assets, speaker });
}

/**
 * Fetches a `.aia` file and plays it on an <svg> element.
 * @param {SVGSVGElement} svg @param {string} url
 */
export async function loadAia(svg, url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}: ${response.status} ${response.statusText}`);
  return openAia(svg, await response.json());
}
