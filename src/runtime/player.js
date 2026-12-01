// The runtime: plays an aia-studio document outside the editor, in any web page, with no dependencies (decision 5:
// the runtime is the contract every part must play in). It draws the document (shared points, followed stretches,
// layer transforms, switches, bones) and plays its clips with params (decision 14), through the same evaluator as the
// editor and the AI's previews (src/core/pose.js).
//
//   import { createPlayer } from './player.js';
//   const player = createPlayer(document.querySelector('svg'), doc);  // doc: the document's JSON
//   player.play('wave');                       // plays a clip from its start (a loop goes on until stop)
//   player.set({ head_turn: 0.5 });            // params: the clips they drive follow, playing or not
//   player.show({ clip: 'wave', t: 0.3 });     // one moment, still
//   player.stop();
//   player.update(changedDoc);
//
// What plays live on top of other clips (fades, gestures over a base, blinking by itself) comes with the export
// (part 7).
//
// Image layers find their files in `assets/<name>` next to the page, or in `options.assets` ({ "face.png": url }),
// which is how the exported page carries them inside.
//
// It draws with the same drawDocument as the editor and the AI's previews (src/core/draw.js), so what is made in the
// editor is what plays.

import { drawDocument } from '../core/draw.js';
import { evaluate } from '../core/pose.js';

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
  /** @type {string | null} the clip shown or playing */
  let clip = null;
  let time = 0;
  /** @type {Params} */
  let params = {};
  const view = page.defaultView ?? globalThis;
  /** @type {number | null} */
  let frame = null;

  function draw() {
    const { width, height, background, nodes } = drawDocument(current, { assetUrl, pose: evaluate(current, { clip, t: time, params }) });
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

  /** Stops the playing clip where it is. */
  function halt() {
    if (frame !== null) view.cancelAnimationFrame?.(frame);
    frame = null;
  }

  draw();
  return {
    /** The document it plays. */
    get document() {
      return current;
    },
    /** Plays another version of the document (for example after a change). @param {Doc} next */
    update(next) {
      current = next;
      draw();
    },
    /**
     * Plays a clip from its start, one frame each time the page paints: a once clip stops at its end, a loop or a
     * pingpong goes on until stop.
     * @param {string} id
     */
    play(id) {
      halt();
      const found = current.objects.find((o) => o.id === id && o.type === 'clip');
      if (!found) throw new Error(`There is no clip "${id}"`);
      clip = id;
      time = 0;
      const once = (found.loop ?? 'once') === 'once';
      const duration = Number(found.duration ?? 1);
      /** @type {number | null} */
      let start = null;
      /** @param {number} now */
      const tick = (now) => {
        start ??= now;
        time = (now - start) / 1000;
        draw();
        frame = once && time >= duration ? null : view.requestAnimationFrame(tick);
      };
      frame = view.requestAnimationFrame(tick);
    },
    /** Stops the playing clip where it is. */
    stop: halt,
    /**
     * Shows one moment, still: a clip (or none: the setup) at a time, with params.
     * @param {{ clip?: string | null, t?: number, params?: Params }} moment
     */
    show(moment) {
      halt();
      clip = moment.clip ?? null;
      time = moment.t ?? 0;
      if (moment.params) params = { ...moment.params };
      draw();
    },
    /** Sets params (the others keep theirs); the clips they drive follow. @param {Params} values */
    set(values) {
      params = { ...params, ...values };
      if (frame === null) draw();
    },
  };
}
