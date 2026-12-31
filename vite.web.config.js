// The web version (decision 19 in docs/roadmap.md): the same editor as a static site, for GitHub Pages. It is built
// with its own backend: src/editor/api.js (the local server's API) is swapped for src/web/api.js (the store in the
// browser's IndexedDB). npm run build:web builds it into dist-web/; npm run dev:web serves it (on 5175 to try it, as
// the desktop editor keeps 5174).

import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const EDITOR_API = fileURLToPath(new URL('./src/editor/api.js', import.meta.url));
const WEB_API = fileURLToPath(new URL('./src/web/api.js', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

/** Every import of the editor's api.js gets the web one instead. @returns {import('vite').Plugin} */
function webBackend() {
  return {
    name: 'aia-web-backend',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !source.endsWith('/api.js')) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved && fileURLToPath(new URL(`file:///${resolved.id.replace(/\\/g, '/').replace(/^\/+/, '')}`)) === EDITOR_API ? WEB_API : null;
    },
  };
}

/** The expressive voice is only for this computer until its terms are checked (decision 29). @returns {import('vite').Plugin} */
function localVoicesOut() {
  return {
    name: 'aia-local-voices-out',
    apply: 'build',
    closeBundle() {
      for (const part of ['expressive', 'expressive-2']) rmSync(new URL(`./dist-web/voices/${part}.voice`, import.meta.url), { force: true });
    },
  };
}

export default defineConfig({
  // Relative, so it works from any folder of a site (https://<user>.github.io/aia-studio/).
  base: './',
  plugins: [webBackend(), localVoicesOut()],
  define: { 'import.meta.env.VITE_AIA_VERSION': JSON.stringify(version) },
  build: { outDir: 'dist-web', emptyOutDir: true },
  server: { host: 'localhost', port: 5175, strictPort: true },
  preview: { host: 'localhost', port: 5175, strictPort: true },
});
