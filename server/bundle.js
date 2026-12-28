// The runtime in one piece (core/runtimeBundle.js), its sources read from src/ on disk.

import fs from 'node:fs';
import { bundleRuntime as bundle } from '../src/core/runtimeBundle.js';

const SRC = new URL('../src/', import.meta.url);

/**
 * The runtime as a script that sets `globalThis.aiaRuntime = { createPlayer, open, load }`, or as a component has it.
 * @param {import('../src/core/runtimeBundle.js').Entry} [entry]
 * @returns {string}
 */
export function bundleRuntime(entry) {
  return bundle((file) => fs.readFileSync(new URL(file, SRC), 'utf8'), entry);
}
