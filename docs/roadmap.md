# Roadmap

> The working memory of aia-studio: where it stands, what to do next and what is still open. Read this first.
> The full history of the rebuild (each decision in detail, each step and review) is in [rebuild.md](rebuild.md),
> closed on 2026-12-21; this file links to it instead of repeating it.

## Where it stands (2026-12-21)

- **Released: 0.8.0**, the first release of the rebuild. It is a Windows installer, unsigned, on GitHub Releases.
  `main` is the rebuild; v1 stays in the tag `v1-final`.
- **Built:**
  - the desktop app and its local server;
  - Design (vector and image layers, named and shared points, Create Shape, switches, bones and binding);
  - Animate (scenes on a timeline, video);
  - Puppet (clips, poses, params, the live layer);
  - the `aia` language with its CLI and a thin MCP (`aia` + `render`);
  - Export (images, the `.aia` file with its runtime, video; sprite sheets, added after 0.8.0: decision 20);
  - Connect AI;
  - About, and the notice when a new version is out.
- **Part 8 is not closed yet.** Left:
  1. Write down the installed-app trial (decision 18, step 4). The user tried most of the checklist on
     2026-12-21 and found nothing blocking. The AI's feedback from that trial is below.
  2. The closing reviews: `architecture`, `auditor` and `ai-tester`.
  3. The fixes they bring, released as 0.8.1. That also tries the update notice from an installed 0.8.0.

## Now: the web version (decision 19, 2026-12-21)

aia-studio also runs as a static page on GitHub Pages, free to use in the browser. It is the same editor with
another backend, not a fork: a Vite build (`npm run build:web`) swaps `src/editor/api.js` for `src/web/api.js`, which
runs the same store (`src/core/store.js`) over the browser's IndexedDB instead of the documents folder.

- **What the web has:** Design, Animate and Puppet whole; export to PNG, SVG, HTML, JSON, `.aia`, the runtime, sprite
  sheets and WebM (recorded by the browser, in real time).
- **What only the desktop app has** (a "Desktop app" button in the web lists them and links to the releases): the
  AI (Connect AI, the `aia` CLI and the MCP), MP4 and GIF, the documents as files in a folder, the update notice.
- **The project file** (`.aiaproj`): a document with its pictures and its history in one file, saved with Export
  and opened with Open project file…, in both. It is how work moves between the web and the desktop app (the
  browser's storage can be cleared). `aia export --format project` and `aia import` do the same for the AI.
- Published by a GitHub Actions workflow when a release is published (or by hand).

**Built (2026-12-21):**
- `src/core/store.js` is the store over a files interface; `server/store.js` gives it the folder, `src/web/files.js`
  IndexedDB. `src/core/export.js` takes the tools that make pictures and videos (`server/export.js`: resvg and
  ffmpeg; `src/web/export.js`: the canvas and MediaRecorder). `src/core/runtimeBundle.js` bundles the runtime from
  sources it is given (the same bytes as before in Node).
- The project file (`src/core/project.js`): Export → Project file, ☰ → Open project file…, `POST
  /api/documents/import`, `aia export --format project`, `aia import`. Opening checks the document against the schema.
- The web: `src/web/api.js`, `vite.web.config.js` (`npm run build:web`, `dev:web` and `preview:web`, on port 5175
  so the desktop editor keeps 5174), the Desktop app button and dialog (`src/editor/desktopApp.js`), WebM only in
  Animate's Export, About without the update notice. Tests in `tests/web.test.js`; tried in the browser (draw,
  undo, pictures, every export, a project opened, a reload).
- `.github/workflows/pages.yml` publishes `dist-web/` when a release is published, or by hand.

**Live** at [aiastudio.pederseo.com](https://aiastudio.pederseo.com/) (2026-12-21): GitHub Pages from Actions, the
custom domain a CNAME in Cloudflare (DNS only), linked from the README. A release publishes it again once
Settings → Environments → github-pages allows the tags `v*`. Left: the WebM is recorded in real time, so a long
scene takes as long to export.

## Sprite sheets for games (decision 20, 2026-12-26)

The user makes a web game that draws on a canvas and runs on old tablets, so it only copies frames already drawn (the
live character, `.aia` + runtime, computes bones and vectors each frame). Built in two stages, both done.

- **`aia export <doc> [id…] --format sprites --clips walk,hit [--fps 12] [--scale n] [--padding 2] [--pivot
  part.point|x,y] [--out hero]`**: `hero.png` and `hero.json`, in Aseprite's array form (`frameTags`, and the pivot
  as a slice). It takes scenes, puppet clips (params at rest) and poses; without `--clips`, the still drawing.
- **One frame size and place for all**: the box of what is drawn in every frame of every clip, with its strokes (as
  layers scale them, and miters), in whole pixels, one clear pixel around. The pivot is a named point or a place on
  the artboard, taken from the setup.
- **Frames**: a loop shares its length between its frames, without its end; once has both ends; a pingpong is only the
  way there. A loop's ms add up to its length; the others show one frame more, their end. A loop that does not end as it starts is said.
- Up to 4096 px a side; the answer says the memory it takes, and warns over 2048 px.
- **Two files**: the CLI writes both where `--out` says, the MCP saves and shows them, and the editor (Export →
  Animate → Sprite sheet, the web version too) gives one `.zip`, so the JSON never names a renamed PNG.
- **The Export dialog**: each mode has one Format list, the options of the format picked and one Export button, and
  remembers its last format: Design (PNG, SVG, JSON), Animate (MP4, WebM, GIF, Sprite sheet, HTML), Puppet (.aia,
  Runtime; it says an app needs both). Project file stays apart, with no list.
- Code: `src/core/sprites.js` (the plan, one SVG of the whole sheet, the JSON), `src/core/zip.js`. Tests in
  `tests/sprites.test.js`. Tried with a rigged character walking and hitting on a canvas page.
- **`--switch hat=straw,…`** shows other variants in the sheet without changing the document; a clip that keys the
  switch wins. Another variant may change the frame's size, so the game places frames by the pivot.
- **`--tint shirt,…`** adds `hero.tint.png` (`meta.tintImage`), laid out the same: only what is seen of those parts, in
  grays, for the game to color: `aia guide sprites` has its code, which changes each pixel by its share of the part
  (drawing the tint over the sheet left a pale line where something covers it). The drawing is painted in two numbers (how much of
  each pixel is the tinted parts', and their light) and `tintPixels` turns them into gray and opacity, so what covers a
  part cuts it cleanly. Each place gives an `ExportTools.tint` (resvg and `server/png.js`; the web's canvas). A dark
  part is said, as its colors come out dark.
- **Reviewed 2026-12-26** (architecture, auditor, and [an AI test](ai-tests/2026-12-26-sprites.md), 8.5/10). Fixed:
  frames falling just before a key, a miter at a repeated point cut off, a false jump in a whole turn, flags without a
  value ignored, odd `--out` names, and from before this, a PNG or SVG of some parts whose thick stroke in a scaled
  layer, or sharp corner, came out cut (one box for both, `drawnBox` in `measure.js`). **Left, from before this:**
  - `aia render` ignores flags it does not know (`--switch` draws the usual variant and says nothing).
  - Keying a planted foot needs the angles worked out by hand: a key that makes a foot reach a point.
  - The editor's sheet is always of the whole drawing; only `aia export` takes ids.

## Next: the AI's feedback on 0.8.0 (2026-12-21)

An AI (Claude Desktop, through the MCP) built and rigged a character in the installed 0.8.0. Its score: 8/10.

**What it liked:**
- **Checking is easy.** `render` with `--turn`, `--times` and `--live` tries poses, frame strips and the live mode
  without saving anything. That was the most valuable part.
- **The answers carry numbers.** Every command answers with boxes and centers, so it measured instead of guessing.
- **The guides were enough.** `guide start`, `bones` and `animation` got it all done with no trial and error.
- **The Puppet model.** Params, poses and looping clips add up, and the manifest lets an AI drive the character.
- **It is safe to use.** Batches are atomic, and undo never touches the person's edits.

**What got in its way, and what we have.** Several of these are things the app can already do but the AI did not
find, so the first fix there is how the help leads to them.

| # | What it said | What there is today | To do |
| --- | --- | --- | --- |
| 1 | Curved shapes are hard. With `rect` and `ellipse` the character looks made of boxes. Hair, a hand or a nose profile has no direct way. It asked for a `path` command with Bézier curves, or importing an SVG stroke as editable parts. | Paths with curves exist, through `aia ops` and `aia guide paths`. There is no `aia path` command, so the help never offers it beside `rect` and `ellipse`. The 2026-11-25 test and the Pip trial (open topic 7) hit the same wall. | **First.** An `aia path` command, for example `--d "M… C…"` (SVG path data → editable vertices with handles), listed with `rect` and `ellipse`. Then importing an SVG as editable parts. |
| 2 | One part per call: about 25 calls just to draw. It asked to make several rects or ellipses in one command. | `aia ops` takes a batch of any size as one step. `rect` and `ellipse` make one each, and `guide start` does not say to batch. | Say it where it is read: in `guide start`, in the help of `rect`/`ellipse` ("several: one `aia ops` batch") and maybe in their answer. Possibly `--many` on the sugar commands. |
| 3 | Rotation is confusing. An arm pointing down is stored as -179°, and the sign is not intuitive. `+=` and `-=` save it. It asked for a "pose test" showing the direction. | `transform`'s help says a positive turn is clockwise. Bones keep the angle of their own direction. | The bones guide says what an angle means for a bone (0 = pointing right, 90 = down, on a y-down artboard). `render` could draw each bone's direction (an arrow) with `--labels`. |
| 4 | No rig template. For a humanoid, something like `bone --template humanoid` that proposes the bones from the layers. | Bones are made one by one, in the order the guide gives. | A template command that proposes a skeleton from the layers' names and boxes, and creates it only when asked. Decide its scope before building it. |
| 5 | Missing in 3/4: no help for a head turn and no onion skin. A blink needs point groups or switches made by hand. | `aia guide motion` has recipes for a head turn, a blink and visemes, but the AI did not open it. There is no onion skin. | Name `guide motion` in `guide start` and in `animation`. An onion skin in `render` (earlier frames faded under the moment). The blink ties to open topic 7 (`auto` clips). |

## Open topics (to debate before building on them)

Full text in [rebuild.md, Open topics](rebuild.md#open-topics).

- **3. The command language:** the high-level commands are still open. Points 1, 2 and 4 of the feedback belong
  here.
- **4. Guide and craft recipes:** drawing from a reference, 3/4 view, how to review, AIs without vision. Points 3
  and 5 of the feedback belong here.
- **5. Editor structure.**
- **7. An AI-ready character:** what comes with the `.aia` and what each app has to write. It came from the Pip
  trial (2026-12-18). Candidates:
  - `auto` clips;
  - `set()` with a duration;
  - a role and a description per param in the manifest;
  - `player.speak(text)`;
  - a "ready for AI" check;
  - better drawing by commands.

## Pending, gathered

The "left for later" notes spread through rebuild.md, in one place. Each says where it came from.

**Drawing and measuring**
- Measuring outlines, not boxes: the gap or overlap of two parts, a part's width at a height (`aia gap`,
  `bounds --at-y`). From the 2026-11-25 test.
- Cutting a part with another (an intersection), and an arc of an ellipse. These make free shapes easier; see
  feedback 1.
- `move` with one place per point (today one `--to` for all).
- `render --describe` for AIs without vision (what is in front of what), and `--labels` crowding small parts.
- A stroke width per point (Moho's Line Width), turning the stroke of stretches on and off, caps and joins per
  stretch, marking stretches with the Fill tool, and a freehand lasso for picking points.
- A shape around two lines welded only at their two ends (a lens) is drawn with one side only. Unwelding an end of a
  hidden edge shows the stretch again.
- A closed line of 2 points is not drawn closed. Open lines are only made through `aia ops` (there is no
  `aia line`; see feedback 1).
- Layer opacity for layers other than images, pasting a picture from the clipboard, deleting assets no layer uses.

**Animation and Puppet**
- In Animate and Puppet, tool handles show points where the setup leaves them, not where bones move them.
- v1's Poses list in Puppet (poses are puppet clips for now).
- A strip over a param's values in `render`.
- Lottie export, `auto` clips and gestures (decision 17); see open topic 7.

**Editor**
- The console panel: the commands the AI runs, with their results, where the person can type the same commands.
  The build plan's part 3 still lacks it.
- The Design preview asks the server for an SVG after each change. Drawing it in the browser needs `frameOf` in
  core.

**AI surface**
- An MCP over HTTP behind a tunnel with a token, so web chats can reach a local aia (decision 1; reopens
  "local-first").
- `aia open`, to open the editor from the AI's side.

**Code (split when a part touches them again)**
- `src/editor/state.js` (about 800 lines) and `renderTimeline` (about 300).
- `clips.js` and `pose.js` into a `params.js`.
- The schema marking editor-only properties instead of `EDITOR_ONLY` in `aiaFile.js`.
- The remaining `meta.width ?? 800` places move to `artboardOf`.

**Release**
- Signing: OV, Azure Trusted Signing or SignPath (decision 18).
- The macOS build: set up, never tried (`npm run dist:mac` on a Mac).

## The decisions, in one line each

Each links to its full text in rebuild.md.

1. [AI surface](rebuild.md#1-ai-surface-one-command-language-a-cli-and-a-thin-mcp-2026-11-16): one command language, `aia`, used as a CLI or through a thin MCP, on the
   same documents folder as the editor.
2. [Build in parts](rebuild.md#2-build-in-parts-starting-with-a-clean-base-2026-11-16), starting from a clean base.
3. [Where the new code lives](rebuild.md#3-where-the-new-code-lives-2026-11-16): the `rebuild` branch, now `main`.
4. [Vertical slices](rebuild.md#4-vertical-slices-2026-11-16): each part is whole, from schema to AI test.
5. [The runtime early, as the contract](rebuild.md#5-the-runtime-early-as-the-contract-2026-11-16).
6. [Drawing](rebuild.md#6-drawing-named-parts-as-in-moho-but-readable-2026-11-16): named, shared and followed points, with no mesh.
7. [Try Design mode in the editor first](rebuild.md#7-try-design-mode-in-the-editor-first-2026-11-16).
8. [Every shape is a path, as in Moho](rebuild.md#8-every-shape-is-a-path-as-in-moho-2026-11-16).
9. [The `aia` command language, first cut](rebuild.md#9-the-aia-command-language-first-cut-2026-11-16).
10. [The drawing model](rebuild.md#10-the-drawing-model-2026-11-18).
11. [Connect AI](rebuild.md#11-connect-ai-claude-desktop-or-another-ai-one-at-a-time-2026-11-24): Claude Desktop in one click, a JSON for other AIs.
12. [Switch layers](rebuild.md#12-switch-layers-back-before-the-next-mode-2026-11-30).
13. [Bones and binding](rebuild.md#13-bones-and-binding-2026-11-30).
14. [Animation](rebuild.md#14-animation-one-clip-params-that-scrub-it-2026-12-01): scenes and puppet clips, poses, params and drivers.
15. [Params blend poses](rebuild.md#15-params-blend-poses-stops-on-a-fader-a-pad-and-an-enum-2026-12-15): a fader, a
    pad, an enum.
16. [The live layer](rebuild.md#16-the-live-layer-clips-that-stack-as-a-pad-of-buttons-2026-12-16): clips that stack.
17. [Purpose and export](rebuild.md#17-purpose-and-export-the-live-character-leads-aia-as-one-json-video-with-ffmpeg-2026-12-17):
    the live character leads; `.aia` as one JSON; video with ffmpeg.
18. [Release](rebuild.md#18-release-windows-first-no-signing-a-notice-for-updates-rebuild-becomes-main-2026-12-18):
    Windows first, no signing, an update notice, 0.8.0.
19. [The web version](#now-the-web-version-decision-19-2026-12-21): the same editor as a static page, without the AI;
    the project file moves work between the web and the app.
20. [Sprite sheets](#sprite-sheets-for-games-decision-20-2026-12-26): the frames of some clips in one PNG with
    Aseprite's JSON, for 2D games.

## How we work

- New decisions and each step's notes go **here**, kept short. A decision that needs more than a few lines gets its
  own file in `docs/` and a line here. rebuild.md is not added to any more.
- AI tests go in `docs/ai-tests/`, audits in `docs/audits/`.
