// The runtime in one piece, with its modules inside: as a classic script, for pages that load it without a bundler or a server (aia export --format
// html works from a double click, file:// included), or as an expression inside an exported component. It follows the ES module imports from its entry
// and wraps each module in a function of its own, in dependency order, so their names never clash.
// It only understands the plain forms the runtime's modules use: `import { a, b as c } from './x.js'` and
// `export function | async function | const | let | class name`; anything else is an error, not a silent mistake.
// The sources come from a function, so Node reads them from disk (server/bundle.js) and the web version from its
// build (src/web/runtime.js).

/** What each bundle starts from. @typedef {'player' | 'component' | 'listening'} Entry */
const ENTRIES = { player: 'runtime/player.js', component: 'runtime/component.js', listening: 'runtime/listening.js' };
const IMPORT = /^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?[ \t]*$/gm;
const EXPORT = /^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm;

/** A path from a module's folder, "/"-separated. @param {string} from a file @param {string} relative */
function resolve(from, relative) {
  const parts = from.split('/').slice(0, -1);
  for (const part of relative.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** A file's name from the runtime's folder (as the bundle names its modules). @param {string} file */
function nameOf(file) {
  return file.startsWith('runtime/') ? file.slice('runtime/'.length) : `../${file}`;
}

/**
 * The runtime bundled. `player`: a script that sets `globalThis.aiaRuntime = { createPlayer, open, load }`. `component`, or `listening` for one with ears:
 * an expression whose value has createCharacter, which leaves nothing in the page.
 * @param {(file: string) => string} read a source file's text, by its path inside src/ ("runtime/player.js")
 * @param {Entry} [entry]
 * @returns {string}
 */
export function bundleRuntime(read, entry = 'player') {
  /** @type {Map<string, string>} file → its wrapped code, in the order they must run */
  const done = new Map();
  /** @type {Set<string>} */
  const visiting = new Set();

  /** @param {string} file */
  function visit(file) {
    if (done.has(file)) return;
    if (visiting.has(file)) throw new Error(`The runtime's modules import each other in a circle (${nameOf(file)})`);
    visiting.add(file);
    let code = read(file);
    /** @type {string[]} */
    const lines = [];
    code = code.replace(IMPORT, (_, names, from) => {
      if (!from.startsWith('.')) throw new Error(`${nameOf(file)} imports "${from}": the runtime takes no packages`);
      const dep = resolve(file, from);
      visit(dep);
      const bindings = names
        .split(',')
        .map((/** @type {string} */ n) => n.trim())
        .filter(Boolean)
        .map((/** @type {string} */ n) => n.replace(/\s+as\s+/, ': '));
      lines.push(`const { ${bindings.join(', ')} } = modules[${JSON.stringify(nameOf(dep))}];`);
      return '';
    });
    if (/^\s*(import|export)\b(?!\s+(?:async\s+)?(?:function|const|let|class)\b)/m.test(code)) {
      throw new Error(`${nameOf(file)} has an import or export the runtime bundle does not understand`);
    }
    const exported = [...code.matchAll(EXPORT)].map((m) => m[1]);
    code = code.replace(/^export\s+/gm, '');
    done.set(
      file,
      `modules[${JSON.stringify(nameOf(file))}] = (() => {\n${lines.join('\n')}\n${code}\nreturn { ${exported.join(', ')} };\n})();`,
    );
    visiting.delete(file);
  }

  const from = ENTRIES[entry];
  visit(from);
  const modules = `'use strict';\nconst modules = {};\n${[...done.values()].join('\n')}`;
  const main = `modules[${JSON.stringify(nameOf(from))}]`;
  if (entry !== 'player') return `(() => {\n${modules}\nreturn ${main};\n})()`;
  return `// aia-studio runtime (built from src/runtime/player.js)\n(() => {\n${modules}\nconst runtime = ${main};\nglobalThis.aiaRuntime = { createPlayer: runtime.createPlayer, open: runtime.openAia, load: runtime.loadAia };\n})();\n`;
}
