// The runtime as one classic script (core/runtimeBundle.js), its sources read from src/ on disk.

import fs from 'node:fs';
import { bundleRuntime as bundle } from '../src/core/runtimeBundle.js';

const SRC = new URL('../src/', import.meta.url);

/**
 * The runtime as a script that sets `globalThis.aiaRuntime = { createPlayer, open, load }`.
 * @returns {string}
 */
export function bundleRuntime() {
  return bundle((file) => fs.readFileSync(new URL(file, SRC), 'utf8'));
}
