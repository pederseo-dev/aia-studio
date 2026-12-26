// SVG → PNG in Node, so the AI can see what it did (aia render). The SVG is the core's own drawing (toSvg), the same
// the editor shows.

import { deflateSync } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';
import { tintPixels } from '../src/core/sprites.js';
import { crc32 } from '../src/core/zip.js';

/**
 * @param {string} svg @param {number} width in px
 * @param {{ text?: boolean }} [options] text: load the system fonts (slower; only for labels)
 */
export function svgToPng(svg, width, { text = false } = {}) {
  const font = text ? { loadSystemFonts: true, defaultFontFamily: 'Arial' } : { loadSystemFonts: false };
  return new Resvg(svg, { fitTo: { mode: 'width', value: Math.round(width) }, font }).render().asPng();
}

/** A PNG of RGBA pixels. @param {Uint8Array} pixels @param {number} width @param {number} height */
function pngOf(pixels, width, height) {
  /** @param {string} type @param {Uint8Array} data */
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6], 8); // 8 bits, RGBA
  // Each row starts with its filter: 0, none.
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** The PNG of a sprite sheet's tint (core/sprites.js, tintSvg). @param {string} svg @param {number} width in px */
export function tintToPng(svg, width) {
  const image = new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false } }).render();
  const pixels = Uint8Array.from(image.pixels);
  tintPixels(pixels);
  return pngOf(pixels, image.width, image.height);
}
