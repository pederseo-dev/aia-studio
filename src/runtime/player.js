// The runtime: plays an aia-studio document outside the editor, in any web page, with no dependencies (decision 5:
// the runtime is the contract every part must play in). It draws the document (shared points, followed stretches,
// layer transforms, switches, bones) and plays its clips with params (decision 14), through the same evaluator as the
// editor and the AI's previews (src/core/pose.js).
//
//   import { createPlayer } from './player.js';
//   const player = createPlayer(document.querySelector('svg'), doc);  // doc: the document's JSON
//   player.play('idle');                       // puppet clips stack (decision 16): idle, then talk on top
//   player.play('talk');                       // a loop goes on until stopped; a once clip leaves at its end
//   player.stop('talk');                       // goes out with its fade; stop() stops them all
//   player.set({ head_turn: 0.5 });            // params: the poses they blend show, playing or not
//   player.play('intro');                      // a scene (Animate) plays alone, from its start
//   player.show({ clip: 'wave', t: 0.3 });     // one moment, still
//   player.manifest();                       // its params and puppet clips, for the app's AI (decision 16)
//   player.update(changedDoc);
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
import { evaluate, isScene } from '../core/pose.js';
import { FRAME_MAX, advance, clear, createLive, momentOf, play, set, setError, shownOf, stop } from '../core/live.js';
import { manifestOf } from '../core/manifest.js';
import { readAiaFile } from '../core/aiaFile.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/draw.js').SvgNode} SvgNode
 * @typedef {import('../core/pose.js').Params} Params
 */

const NS = 'http://www.w3.org/2000/svg';

/**
 * A player on an <svg> element: it sizes it to the artboard and draws the document inside.
 * @param {SVGSVGElement} svg
 * @param {Doc} doc
 * @param {{ assets?: Record<string, string> }} [options] assets: the URL of each asset file by its name
 */
export function createPlayer(svg, doc, { assets = {} } = {}) {
  /** @param {string} src */
  const assetUrl = (src) => (Object.prototype.hasOwnProperty.call(assets, src) ? assets[src] : `assets/${src}`);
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

  function draw() {
    const { width, height, background, nodes } = drawDocument(current, { assetUrl, pose: evaluate(current, clip ? { clip, t: time, params: live.params } : momentOf(live, current)) });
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
   */
  function run(step) {
    halt();
    /** @type {number | null} */
    let last = null;
    /** @param {number} now */
    const tick = (now) => {
      dt = last === null ? 0 : Math.min(FRAME_MAX, (now - last) / 1000);
      last = now;
      const going = step();
      draw();
      frame = going ? view.requestAnimationFrame(tick) : null;
    };
    frame = view.requestAnimationFrame(tick);
  }

  /** The live layer's frames, while a puppet clip plays. */
  const runLive = () =>
    run(() => {
      advance(live, current, dt);
      return shownOf(live, current).length > 0;
    });

  draw();
  return {
    /** The document it plays. */
    get document() {
      return current;
    },
    /** What an app's AI reads to drive it: its params and puppet clips (aia manifest gives the same). */
    manifest() {
      return manifestOf(current);
    },
    /** Plays another version of the document (for example after a change). @param {Doc} next */
    update(next) {
      current = next;
      draw();
    },
    /**
     * Plays a clip from its start. A puppet clip goes on top of the others that play (a loop until stopped, a once
     * clip to its end); a scene plays alone.
     * @param {string} id
     */
    play(id) {
      const found = current.objects.find((o) => o.id === id && o.type === 'clip');
      if (!found) throw new Error(`There is no clip "${id}"`);
      if (isScene(found)) {
        // A scene plays alone: what played live goes.
        clear(live);
        clip = id;
        time = 0;
        const once = (found.loop ?? 'once') === 'once';
        const duration = Number(found.duration ?? 1);
        return run(() => {
          time += dt;
          return !(once && time >= duration);
        });
      }
      clip = null;
      play(live, current, id);
      runLive();
    },
    /**
     * Stops a puppet clip (it goes out with its fade), or everything with no id (a scene stops where it is).
     * @param {string} [id]
     */
    stop(id) {
      if (clip && (id === undefined || id === clip)) return halt();
      stop(live, current, id);
      if (shownOf(live, current).length) runLive();
    },
    /**
     * Shows one moment, still: a clip (or none: the setup) at a time, with params.
     * @param {{ clip?: string | null, t?: number, params?: Params }} moment
     */
    show(moment) {
      halt();
      clip = moment.clip ?? null;
      time = moment.t ?? 0;
      const error = moment.params ? setError(current, moment.params) : null;
      if (error) throw new Error(error);
      if (moment.params) set(live, moment.params);
      // A still moment: what played live is gone.
      clear(live);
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
      if (frame === null) draw();
    },
  };
}

/**
 * A player for a `.aia` file already read (its JSON parsed): its document, with its pictures.
 * @param {SVGSVGElement} svg @param {unknown} file
 */
export function openAia(svg, file) {
  const { document: doc, assets } = readAiaFile(file);
  return createPlayer(svg, doc, { assets });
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
