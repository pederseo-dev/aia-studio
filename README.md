<p align="center"><img src="public/logo.svg" alt="aia-studio" width="96" height="96" /></p>

# aia-studio

**A 2D drawing, animation and character tool made for AI first.** An AI can draw, rig, pose and animate anything
(characters, objects, icons, scenes) with full control over every part, and check its own work with rendered
previews.

**The human comes second, but has the last word.** Everything the AI makes opens in a visual editor where a person
sees it live and can change all of it by hand.

**Try it in your browser: [aiastudio.pederseo.com](https://aiastudio.pederseo.com/)**, nothing to install. The web
version is the whole editor (Design, Animate, Puppet and Export) without the AI; the [desktop app](#install) adds it.

![The aia-studio editor in Puppet mode: the layers on the left, Pip the mascot waving on the canvas, the wave clip's keys on the timeline, and its clips, poses and parameters on the right](docs/screenshot.jpg)

> **Status: 0.8.0, the first release of the rebuild** ([Releases](https://github.com/pederseo-dev/aia-studio/releases)).
> aia-studio was rebuilt from scratch, in parts. Here so far: the desktop app shell and local server; Design mode (vector and image layers, named and shared points, followed curves, point
> groups, switches, masks, bones and binding); Animate (scenes on a timeline) and Puppet (puppet clips, poses, params and the
> live layer); the `aia` command language with its CLI and a thin MCP; rendered previews; and Export: images, a sprite sheet for games, the
> puppet as a component for any web app, and video (mp4, webm, gif, with a bundled ffmpeg). Where it stands, what
> is next and the open topics are in [docs/roadmap.md](docs/roadmap.md) (the full history in [docs/rebuild.md](docs/rebuild.md)). The previous version stays in the tag `v1-final`.

## Why HTML, CSS, JS and SVG

A character made here is not locked inside a video or a proprietary player: it is plain web technology.

- **Easy to integrate.** It drops into any web app (a UI, a mascot, an assistant's face) with no plugin or heavy
  runtime.
- **Easy to use.** Anyone who knows the web can style it, script it and debug it with the browser's own tools.
- **Full control for the AI.** SVG, CSS and JS are text the AI already reads and writes fluently, so it can drive the
  character down to the last detail, both while building it and live inside an app.

## How the AI will drive it

One command language, `aia`, defined once: agents with a terminal (Claude Code, Cursor, Codex) run `aia …` as a
CLI, and clients without one (the Claude Desktop chat) reach the same commands through a thin MCP server. Both work
on the same documents folder as the editor, so what the AI does shows up live. A first cut is here (decision 9 in
[docs/rebuild.md](docs/rebuild.md)):

```bash
npm run aia -- help                 # the commands (or `node bin/aia.js help`; `aia` once installed with npm link)
npm run aia -- guide start          # how documents work
npm run aia -- ops face '[{"op":"create","type":"vector","id":"head"}]'
npm run aia -- render face --out face.png
npm run aia -- run head.txt         # many commands, one on each line, as one step (`run -` reads stdin)
npm run aia -- export face --format html --out face.html   # a page that plays it, with the runtime inside
npm run aia -- export pip --format component --ears --out pip.zip  # the character for an app, with its guide (--format test-page tries it)
```

A puppet is exported as one `.js` with no dependencies: the character, what it takes, and what acts its scripts. It comes in a `.zip` with a
guide to mount it, written for the AI that does it, and a conversation that works. An app gives it text with marks, which its own AI can write:

```js
import { createPip, instructions } from './pip.js';

const pip = createPip(document.querySelector('#pip'));
pip.perform('Hello {mood: happy} good to see you! {wave}'); // the mouth follows the text; each mark happens at its word
// instructions: what Pip can do, as text for the AI's prompt (it can be read in Node too)
```

Give it a voice in Puppet (or `aia voice pip normal`) and `perform` is heard, in the browser and with no service behind: **normal**
speaks Spanish, in a second file that goes beside the `.js` (14 MB); **expressive** speaks Spanish and acts how each part is said
(`{voice: scared}`), in two files (60 MB); and **babble** says made-up syllables, from inside the
`.js`. Without one, the app gives the sound.

Export it with **Ears** (`--ears`, 35 MB) and it listens: `pip.listen({ onSaid })` turns what a person says into text, in the browser
(Spanish, English, Italian or Portuguese), and it does not hear itself. Try them first in Puppet's Live, with **Talk to it**. The
component calls no AI: the app connects its own.

Who the character is (**Personality**, in Puppet's Character panel, or `aia personality`) is not in the component either: the `.zip` has it as `personality.md`, for the
app's prompt, to use, change or leave out.

The MCP server for chats without a terminal is `node mcp/server.js` (stdio, two tools: `aia` and `render`); the
repo's `.mcp.json` registers it for Claude Code.

## Install

**In the browser:** [aiastudio.pederseo.com](https://aiastudio.pederseo.com/). Your documents stay in that browser
(clearing its data for the site deletes them), so keep a copy with **Export → Project file** (`.aiaproj`). What only the
desktop app has: the AI (Connect AI, the `aia` CLI and the MCP), MP4 and GIF video (the web records WebM), and the
documents as files in a folder. A project file opens in either one with **☰ → Open project file…**.

**Windows:** download `aia-studio-Setup-<version>.exe` from [Releases](https://github.com/pederseo-dev/aia-studio/releases)
and run it. It installs for your user only, with no admin rights, and opens aia-studio.

- **The installer is not signed yet**, so Windows SmartScreen may warn on the first run. Click **More info → Run
  anyway**.
- **Your documents** live in `%APPDATA%\aia-studio\documents`. Installing a newer version over it, or uninstalling,
  leaves them where they are. Documents made with the first version (v1) cannot be opened by this one, so on its first
  start it moves them, unchanged, to `%APPDATA%\aia-studio\documents-v1`.
- **Connect AI**, at the top right, sets up Claude Desktop, or gives the JSON for another AI.
- **New versions:** when one is out, a link shows at the top right. Download its installer and run it.
- **About aia-studio…** in the ☰ menu shows the version and the licenses.

macOS: the build is set up (`npm run dist:mac` on a Mac makes an unsigned `.dmg` for that Mac's architecture), but it
has not been tried and is not released yet.

## From source

Requires Node.js 20.19+ or 22.12+.

```bash
npm install
npm run dev        # the editor at http://localhost:5173
npm test           # tests (node --test)
npm run typecheck  # type check (tsc over JS with JSDoc)
npm run app        # the desktop app from the repo (Electron)
npm run dist:win   # the Windows installer, into release/
npm run dist:mac   # on a Mac: an unsigned .dmg, into release/ (not tried yet)
```

Documents live in the repo's `documents/` folder (ignored by git) when run from source, and in
`%APPDATA%\aia-studio\documents` when installed. `--documents <folder>` or the `AIA_DOCUMENTS` environment variable
choose another one.

## Project layout

| Folder | Contents |
| --- | --- |
| `electron/` | The desktop app's main process: single instance, the window, the local server. |
| `schema/` | Each type and its properties: the single source for validation, the editor and the AI's help. |
| `src/core/` | Document and operations (no DOM; the same in the browser and in Node). |
| `public/voices/` | The voices and the ears, and whose they are: [NOTICE.txt](public/voices/NOTICE.txt), [NOTICE-ears.txt](public/voices/NOTICE-ears.txt). |
| `src/runtime/` | The runtime: plays a document in any web page and acts its scripts, with no dependencies (the export carries it). |
| `bin/`, `mcp/` | The `aia` CLI and the thin MCP server, both over the interpreter in `server/aia.js`. |
| `server/` | The local server on `127.0.0.1` (and the same API inside Vite in development), the documents on disk with their history, the documents folder. |
| `src/editor/` | The visual editor (plain JS, built with Vite): Design, Animate and Puppet modes with Layers, the canvas tools, the timeline, the Inspector and Export. |
| `tests/` | Tests (`node --test`). |
| `docs/` | [roadmap.md](docs/roadmap.md) (where it stands, what is next), [rebuild.md](docs/rebuild.md) (the rebuild's history and decisions in full) and, in [docs/v1/](docs/v1/), the records and design docs of the previous version. |

Planned, once their design is decided: Lottie, and `aia open` to open the editor from the AI's side.

Video is made by [FFmpeg](https://ffmpeg.org/), included through the `ffmpeg-static` package and run as its own
program. That FFmpeg build is licensed under the GPL v3: its license and where its source is go with it
(`ffmpeg.exe.LICENSE` and `ffmpeg.exe.README` in the package).

## Credits

aia-studio is built by two, working together:

- **[pederseo-dev](https://github.com/pederseo-dev)**: the idea, the product vision and direction, design decisions
  and hands-on testing.
- **Claude** (Anthropic, through Claude Code): architecture, code, tests and audits, as a development partner.
  Commits it co-wrote carry `Co-Authored-By: Claude`.

The rigging, runtime and live puppet ideas come from studying Moho, Rive and Adobe Character Animator; aia-studio is
not affiliated with any of them.

## Security

aia-studio is a local tool: its server only listens on your own computer. See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). The code is free to use, change and build into your own apps, commercial ones included. What you
draw and animate with aia-studio is yours.
