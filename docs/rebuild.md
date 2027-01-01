# Rebuild

> Status: **history, closed on 2026-12-21.** What is current (where it stands, what is next, open topics, pending
> items) is in [roadmap.md](roadmap.md); nothing is added here any more. This file keeps each decision in full and
> each step and review of the rebuild (2026-11-16 to 2026-12-21). The rebuild was made on the `rebuild` branch,
> which replaced `main` on 2026-12-18 (decision 18); v1 stays in the tag `v1-final`.

The reports this file names (`docs/v1/`, `docs/audits/` and `docs/ai-tests/` up to 2026-12-18) are no longer in the project: they are in git, at
commit `babb1fe`.

## Why

The current code works (173 tests, AI tests of 8/8 to 10/10 per phase), but it grew by accretion: the drawing model
changed three times (loose shapes → skeleton model → vector layers with a mesh and `loops`), many rules came from
audit patches instead of a design, and the AI surface reached 20 MCP tools and a 46 KB guide. Now that the idea is
more mature, we rebuild it from scratch inside this repo, in parts, to replace the current code at the end.

## Diagnosis

**Keep (it proved right):**
- One operations engine for the AI and the editor: atomic batches, origin (`ai` / `user`), undo by origin.
- The schema as the single source of truth (validation, inspector, guide).
- Stable text ids and a flat list with `parent`.
- Rendered previews (frame strips) so the AI checks its own work.
- One evaluator (setup → clip → params → drivers) and a live runtime without the DOM.
- The method: short phases, each closed with tests, an AI test and an audit.

**Grew by accretion (to rethink):**
- Three drawing models living together (`painted` loose shapes, `vector` + `shape` with a mesh, `loops`/regions).
- Behavior hidden inside `set` as sugars (`d`, `pivot`, `transformPoints`, `at`, `"+="`).
- 20 MCP tools that overlap (`set_pose`, `set_keys`, `delete_keys`, `move_keys`, `scale_time` edit two almost
  identical assets; `bind_points`, `bind_by_proximity`, `reparent_bone` live outside the operations).
- Pose and clip are nearly the same thing (a pose is a one-frame clip) with different tools and rules.
- Rules born from audit fixes (params only in Puppet, scenes without drivers, per-track undo, what the clip track
  decides) that are hard to explain together.
- The export (phase 7), the point of the product, was never built, so the model was never tested against «can a
  small runtime play this?».
- Large editor files with a global state.

## Decisions

### 1. AI surface: one command language, a CLI and a thin MCP (2026-11-16)

- **One command language, `aia`**, defined once in the core (for example `aia ops`, `aia render`, `aia keys`,
  `aia undo`, `aia guide <topic>`, `aia open`). Discoverable step by step (`aia help`, `aia help keys`) instead of a
  long list of tools and a whole guide loaded up front.
- **CLI first:** agents with a terminal (Claude Code, Cursor, Codex) run `aia …` directly. It works on the documents
  folder, so the app does not need to be open; the editor updates live when it is.
- **Thin MCP** for clients without a terminal (the Claude Desktop chat): a few tools generated from the same
  commands, about `aia(command)` (runs any command through the same interpreter, in process, no shell: only `aia`
  commands exist) and `render` (returns the image). `open` opens the editor from either side.
- **Transport independent:** the interpreter does not know whether it is called by the CLI, MCP over stdio or MCP over
  HTTP.
- **Later, optional:** an MCP over HTTP behind a tunnel with a token, so web chats (claude.ai, ChatGPT connectors)
  can reach a local aia. It reopens the 2026-11-13 decision «local-first, no remote MCP», so it is not built first.
- **Idea:** a console panel in the editor that shows each command the AI runs with its result, where the person can
  type the same commands.

| Client | How it uses aia |
| --- | --- |
| Claude Code / Cursor / Codex | The CLI (`aia …`) |
| Claude Desktop (chat) | Thin MCP: `aia(command)` + `render` |
| ChatGPT / claude.ai web | Not reachable (would need the optional tunnel) |

### 2. Build in parts, starting with a clean base (2026-11-16)

The first part is the base, as clean as possible: the Electron app shell, the documents folder, license, README and
project setup. The rest of the parts come after the open topics are decided.

### 3. Where the new code lives (2026-11-16)

- A **new branch `rebuild` that starts empty** (an orphan branch, without the old code). `main` keeps the current app
  working meanwhile.
- The historical records come along as they are (`docs/auditorias.md`, `docs/pruebas-ia/`, `docs/investigacion/`,
  and the old design docs as references), all under `docs/v1/`.
- **At the end** `rebuild` replaces `main`, and the old code stays reachable in a tag (for example `v1-final`).
- The old code is brought over piece by piece from `main` (`git show main:<file>`) when a part needs it: kept when it
  proved right, rewritten clean otherwise, never copied wholesale.
- This file, on the `rebuild` branch, is the official record of the rebuild: decisions and the plan are written here.

### 4. Vertical slices (2026-11-16)

After the base, the first part is a **thin slice that works end to end** (document, operations, render, runtime, the
`aia` CLI and the MCP, with simple shapes only). Each later part adds **one whole capability**: its model, its `aia`
commands, its guide topic, its editor tools, tests, an AI test and an audit. No part leaves a layer for later.

### 5. The runtime early, as the contract (2026-11-16)

A minimal runtime (plays a document without the DOM) exists from the first slice, and every later part must play in
it. The export was the last phase of v1 and was never built, so the model was never checked against it; here it is
checked from the start.

### 6. Drawing: named parts, as in Moho but readable (2026-11-16)

v1 kept drifting toward Moho's mesh and it kept getting harder for the AI: anonymous points (`p1`…`p47`), curves
through them, shapes that paint curves and `loops` for regions, so every change meant rebuilding the topology in its
head. SVG was never the limit; the unnamed indirection was. What the user wants from Moho is the way of working:
many shapes, fills and strokes inside one layer, and painting between lines.

- A **vector layer** holds **parts** (each an outline of vertices with its fill and stroke; see decision 8),
  **named points** (`chin`, `mouth_corner_l`) and **point groups** (`upper_lid`), like Moho's point groups.
- **Welding is explicit:** a vertex can reference a point of another part (`jaw.chin`), and a stretch of an outline
  can follow another part's curve between two points (what v1's `loops` did, inside a named part).
- Filling between lines is a tool, as Moho's **Create Shape** (and `aia shape` / `aia fill`): it creates parts whose
  outline follows the lines around a region; not a type of its own (decision 10).
- Each part draws as one SVG path, so the runtime resolves references and draws.

It was tried out in the editor in the Design mode steps below; the model that came out of them is decision 10.

### 7. Try Design mode in the editor first (2026-11-16)

The user tries the model by hand in Design mode, one piece at a time, with a **Document JSON** panel that shows the
document exactly as it is saved and marks what each step changed. The editor works on the real operations and store
from the start, so what is tried is what the AI will use.

### 8. Every shape is a path, as in Moho (2026-11-16)

After trying `rect` and `ellipse` as parametric parts, the user chose Moho's way: there is one kind of part, the
`path` (vertices with optional curve handles). Rectangle and Ellipse are tools that draw a path, not types.

- **Gained:** one kind of shape, so named points, point groups, welding, binding to bones and animating vertices work
  the same everywhere, with no «convert it first». Every shape can be edited point by point. The runtime and the
  export only draw paths. Every transform is exact (no `rotation` property, no approximations when scaling a turned
  rect).
- **Lost:** the parameters (`width: 200`, `cornerRadius: 8`); an ellipse is 4 vertices with handles in the JSON.
- **How the AI keeps the convenience:** high-level `aia` commands that build and transform paths with the same
  geometry as the editor (`src/core/geometry.js`), for example a command that draws a rect or an ellipse into a
  layer and commands that move, scale and rotate a part by name. The AI works with names and numbers; the core
  computes the vertices.

### 9. The `aia` command language, first cut (2026-11-16)

Topic 3, started small so an AI can try the model of Design mode now (after step 8) instead of after more drawing
features. Only what is needed to work on documents with the plain operations; high-level commands (draw a rect,
transform a part by name, weld by name) come after the first AI test shows what the AI misses.

| Command | What it does |
| --- | --- |
| `aia list` · `aia new <name>` · `aia delete <doc> --yes` | The documents of the folder |
| `aia show <doc> [id]` | The JSON as it is saved: the whole document or one object |
| `aia ops <doc> [--note "…"] <batch>` (or `--file <path>`) | Applies a batch with the editor's engine, origin `ai`; errors carry the engine's message |
| `aia move <doc> <point>... --by dx,dy \| --to x,y` | Moves points by name: `head.chin`, `head.3` (by index) or a point group `face.upper_lid`; what shares them follows (added after the first AI test) |
| `aia transform <doc> <id>... --move dx,dy --rotate deg --scale s [--around x,y]` · `--apply` | A layer's own transform, or parts' vertices (several together); Apply transform |
| `aia rect` · `aia ellipse <doc> <layer> <id> --box x,y,w,h` (`--points n`, `--names …`, style) | Shapes by name, as the Rectangle and Ellipse tools (step 13); style is `--fill`, `--stroke`, `--stroke-width`, `--fill-opacity`, `--stroke-opacity` |
| `aia delete-point` · `aia curve` · `aia corner <doc> <point>...` · `aia copy <doc> <part>...` | Point editing and copies (step 13); `delete-point` deletes a part left with fewer than 2 points, as Del in the editor (step 16) |
| `aia weld <doc> <point> <target>` (`--join`, `--on <part>`) · `aia unweld <doc> <point>...` | Welding by name, as in point editing |
| `aia name <doc> <point> <name>` · `aia add-point <doc> <part> --at x,y` | Name a point; add one on a line without changing its shape |
| `aia follow <doc> <point> <point>` (`--long`, `--off`) · `aia group <doc> <layer>.<group> <point>...` | Followed stretches; point groups |
| `aia undo <doc>` · `aia redo <doc>` | Only the AI's own steps (undo per origin) |
| `aia history <doc>` | The steps, the user's marked, so the AI does not overwrite them |
| `aia image <doc> <file>` (`--id`, `--in`, `--at`, `--width`, `--opacity`, `--replace <layer>`) | An image layer from a picture file, copied into the document's assets (step 14) |
| `aia render <doc> [--out file.png] [--width N]` | A PNG drawn by the same `drawDocument` |
| `aia export <doc> --format svg\|html [--out file]` | A still SVG, or one web page that plays the document with the runtime (step 12) |
| `aia help [command]` · `aia guide [topic]` | Help step by step; the type topics come from the schema |

- The document is always an explicit argument: there is no hidden «current document».
- The interpreter (`server/aia.js`) is transport independent: the CLI (`bin/aia.js`) passes it its arguments, the
  thin MCP (`mcp/server.js`) has two tools, `aia(command)` (the same commands as one string, in process, no shell)
  and `render` (returns the image).
- The editor follows changes on disk live (the server watches the documents folder and tells the editor over
  Server-Sent Events), so what the AI does shows up while it works.

First AI test (2026-11-16, `docs/ai-tests/2026-11-16-design-cli.md`): with only
the CLI, an AI drew a face with ears welded to the head, a mouth sharing the points of another part and a point
group, in about 23 commands with one refused. What cost it most: there is no way to move one point (the whole
`vertices` array goes again), circles with more than 4 vertices by hand, and not seeing where a shared vertex
sits. These are the candidates for the first high-level commands.
The first one built: `aia move` (points by name, index or group, by an offset or to a place, in one step;
`pointsNamed` and `movePointsOps` in `src/core/points.js`, so the editor can use them too).

**Editor ↔ AI parity (2026-11-16):** everything point editing does with names and welds is now in the core
(`src/core/weld.js`: `weld`, `unweld`, `namePoint`, `groupOps`, `followOps`, `shareTargets`), used by the editor and by
the commands above, so a weld is the same whoever makes it. The store settles every batch for every origin
(`settleOps`): giving a shared vertex a place moves the point it shares, and deleting a shared point (or its part)
leaves the vertices that shared it where they were. Before, the editor did this and the AI's same batch was refused.
`aia show --resolved` gives shared vertices their x, y. (Turning points into corners or curves got its commands in
step 13: `aia curve`, `aia corner`.)

**Trying Design mode, step 11 (2026-11-16): the layer transform**, as Moho's Transform Layer (agreed with the user).
A layer, vector or group, has `x`, `y`, `rotation`, `scaleX`, `scaleY` that move, turn and scale everything in it
around its origin without changing any vertex; a group's transform applies to the layers in it. They draw as a
`<g transform>` (`src/core/transform.js`: the layer matrix, `worldOf`, and turning a matrix back into the five
values). The origin stays where it is: the first time a layer is transformed, its origin (null = the center of its
content) is fixed there, and moving the origin of a transformed layer makes up with its `x`, `y`, so nothing jumps.
Parts are still only geometry: transforming them rewrites their vertices, in their layer's coordinates.
- **Editor:** with a layer selected, Move, Scale and Rotate (and the arrow keys) change its transform; its frame turns
  with it and its handles scale along its own axes. Dragging on its content moves the layer; a click picks the part.
  Point editing, the Pen, Rectangle and Ellipse work inside a moved, turned or scaled layer (the pointer is turned into
  the layer's coordinates; points and handles keep their size on the screen).
- **Apply transform** (in the Inspector of a vector layer, and `aia transform <doc> <layer> --apply`) puts the layer's
  transform into its parts' vertices and leaves it without one.
- **AI:** `aia transform <doc> <id> --move dx,dy --rotate deg --scale s` changes a layer's transform or rewrites a
  part's vertices, around its origin (the high-level transform by name that decision 8 promised).

**Step 12 (2026-11-16): the runtime as the contract (decision 5)**, before the final format is decided (topics 1 and
6 stay open). `src/runtime/player.js` plays a document in any web page with no dependencies:
`createPlayer(svgElement, doc)` and `player.update(doc)`; it draws with the same `drawDocument` as the editor and the
AI's previews (shared points, followed stretches, layer transforms), and will later play clips and take parameters.
`aia export <doc> --format html` writes one page with the document and the runtime inside, which plays from a double
click (`server/bundle.js` turns the runtime's modules into one classic script, each module in its own scope);
`--format svg` writes the still drawing. A contract test (`tests/runtime.test.js`) plays a document with each feature
so far, as the module and as the bundled script, and checks that nothing breaks and both draw the same; every new
feature adds its fixture there.

**First audit (2026-11-17)**, of steps 1 to 12: `docs/audits/2026-11-17-design-mode.md`.
What the store does to every batch is now one place, `settleBatch` (`src/core/settle.js`): the point rules mend only
what the batch itself took away and refuse typos; a transformed layer always has an origin, and moving it makes up
with x, y. An undo that would take away or overwrite the other side's later work is refused with the reason, and can
be skipped (`aia undo --skip`, or undoing again in the editor).

**Step 13 (2026-11-17): the parity gaps the audit found.** The AI now does by name what the editor does by hand:
`aia rect` and `aia ellipse` (into a vector layer, made if missing; an ellipse can have more points, evenly round, and
names for them: `ellipsePoints` in `src/core/geometry.js`), `aia delete-point`, `aia curve` and `aia corner` (the same
`shapePoint` as point editing, now in the core), `aia copy` (the same `copyOps` as the editor, now `src/core/copy.js`),
`aia transform` with several parts of one layer around one point, and `aia render --labels`, which marks the named
and shared points where they are on the artboard.

**Step 14 (2026-11-17): image layers**, to try the drawing tools over a reference (asked by the user). As in v1 and
Moho, an `image` layer sits in Layers next to vector and group layers (at the root or in a group; it holds no parts):
`{ "type": "image", "src": "face_ref.png", "width": 600, "height": 400, "opacity": 0.5 }`. The picture (PNG, JPEG,
WebP or SVG) is a file in the document's own `assets/` folder (`<documents>/<id>/assets/`), named after the original
file; the same bytes are saved once, and an asset is never deleted while the document lives, so undo can always bring
a layer back. The picture draws from (0, 0) to (width, height) in the layer's coordinates, so it is placed, turned and
scaled with the layer transform of step 11, like any layer; `opacity` (0–1) is its own, to draw over it.
- **Core:** `src/core/images.js` reads a picture's format and size from its header, names assets and builds the
  operations (`addImageOps`: fitted to 90 % of the artboard and centered, or on a given point; `replaceImageOps`).
  `drawDocument(doc, { assetUrl })` draws it as an `<image>`; where the file is found depends on who draws: the editor
  asks the server (`GET /api/documents/<id>/assets/<name>`), `aia render` and `aia export` put it inside as a data
  URL, and the runtime takes `createPlayer(svg, doc, { assets })` (the exported page carries them) or `assets/<name>`
  next to the page.
- **Editor:** Image… in the Layers menu (the system's file picker) or dropping picture files on the canvas; a click on
  the picture picks the layer and drags it, and the Transform tools turn and scale it. Lock it so clicks pass through
  while drawing over it.
- **AI:** `aia image <doc> <file>` copies the file and adds the layer (`--opacity 0.5` for a reference); `aia guide
  image` comes from the schema.
Not yet: layer opacity for other layers, pasting a picture from the clipboard, deleting assets no layer uses.

### 10. The drawing model (2026-11-18)

Settles the drawing part of open topic 2, after trying decisions 6 and 8 in the Design mode steps (1–17). Bones and
binding, pose vs clip, and params and drivers stay open.

- **One kind of shape, the `path`:** vertices `{ x, y }` with optional curve handles `in` and `out`, relative to the
  vertex. A point is smooth or broken by its handles (both there and opposite = smooth); nothing else is stored.
  Rectangle, Ellipse and the Pen are tools that draw paths.
- **Points have names, and one owner.** A vertex may have a `name`, unique in its part (`jaw.chin`). Another part of
  the same layer shares it with `{ ref: "jaw.chin", in?, out? }`: same place, its own handles. A `ref` names the
  owner's point, never another `ref`.
- **A part passes through a point** when it owns it or shares it. This is what lets the model do what Moho's mesh
  does (every curve through a point meets there) while points keep their names for the AI.
- **Followed stretches:** a stretch of an outline can follow another part between two points that part passes
  through: `{ ref, follow: "jaw", way? }` to the next vertex. The JSON keeps only the ends; the core expands it. The
  followed part must not have followed stretches itself (a fill follows lines, not other fills). `way` is `"short"`
  by default on a closed part; Create Shape writes `"long"` where its stretch goes the long way.
- **Point groups** belong to the vector layer (`groups: { upper_lid: ["lid.top", …] }`).
- **Layers:** vector (holds parts), group, image, switch (shows one of its layers: decision 12); any of them with a
  transform (x, y, rotation, scale, origin).
- **Holes** (2026-11-19): a `path` may have `holes`, closed outlines cut out of its fill (drawn even-odd), each a list
  of vertices like its own but without names; they share points and follow lines as the outline does. A hole whose
  shared point is deleted goes away with it.
- **No mesh and no region type.** What fills a region is a **shape**, made by Create Shape (the editor's tool, `aia
  shape`, `aia fill`): two `path` parts whose outlines follow the lines around it, `<line>_fill` (only the fill) and
  `<line>_stroke` (only the stroke), placed under those lines, each with its own place in the order. Moving or bending
  a line moves the shapes that follow it, because they are drawn from it. A part drawn with its own points (Pen,
  Rectangle, Ellipse) is an **element** and keeps its own fill and stroke: the two ways live side by side.
- **One rule in the core for each change**, used by the editor and by `aia` alike (welding, naming, deleting points,
  following), and settled by the store for every origin.

### 11. Connect AI: Claude Desktop or another AI, one at a time (2026-11-24)

The smallest part of part 8, brought forward so other AIs can be tried (agreed with the user). A **Connect AI** button
at the right of the tabs row opens a dialog with two ways, both the same stdio MCP (`mcp/server.js`), so the AI
works with the app closed too:
- **Claude Desktop:** one click adds our entry to `claude_desktop_config.json` (v1's code, keeping everything else in
  the file and a backup); Disconnect takes it out. Claude Desktop must be restarted to see it.
- **Another AI:** the `mcpServers` JSON to paste into any MCP client (Cursor, VS Code, Claude Code…), with the real
  paths, made by the app.
- **One at a time,** so two AIs never overwrite each other: the person picks which one is active (connecting Claude
  or copying the JSON picks it; it is kept in `<documents>/.aia/ai.json`). Each entry carries `AIA_CLIENT` (`claude`
  or `other`), and an MCP server whose client is not the active one refuses every command, saying which AI is active
  and that the person changes it in Connect AI. An MCP without `AIA_CLIENT` (the repo's `.mcp.json`, for development)
  and the `aia` CLI are not restricted.
- The button shows the active AI, and a dot when its MCP server is running (each MCP server leaves a marker in
  `<documents>/.aia/mcp/` while it runs, as in v1).
- Not solved: the editor and an AI are still two processes on the same disk; a batch of each at the same instant
  could overwrite the other. Not seen so far. Later options: an MCP over HTTP inside the app, or the stdio MCP
  passing its commands to the app when it is open.

### 12. Switch layers, back before the next mode (2026-11-30)

v1 had them; the rebuild had left them out. Agreed with the user, before moving on from Design mode. As in Moho, a
**switch layer** (`type: "switch"`, `schema/switch.json`) holds layers (vector, image, group, switch), its
**variants** (mouths, eyes, hands that change drawing), and shows only one at a time: the one its `active` names, or
**the first one (at the back) when `active` is null**. It goes where a group goes, and its transform applies to every
variant.
- **One rule in the core** (`src/core/switches.js`): `variantOf` says which variant shows; `isDrawn` (visible, and
  shown by every switch on the way) is what drawing, `measure` (`shown`, and `hiddenBy`: the switch that hides it),
  picking (`aia at`, Select Shape) and the editor ask. A switch's box is its shown variant's; its origin stays the
  center of all of them, so changing the variant does not move its pivot.
- **`active` is a new property type, `child`** (the id of a layer inside it). A batch that leaves it naming something
  that is not inside the switch is refused (`switchError`, next to the point checks); renaming the variant follows it;
  deleting it or moving it out is mended by the store for every origin (`mendSwitches` in `settleBatch`): the switch
  shows its first one again, and undo brings both back.
- **Editor:** Switch in Layers' add menu (a new layer goes inside a selected switch, as in a group); a switch's row
  has a **▾** with the variant it shows, whose menu picks another (one undo step). Variants it does not show are dimmed
  in italics; picking one (in Layers) shows it on the canvas so it can be edited, only in the view (`showingNow`, the
  `showing` option of `drawDocument`). The Inspector shows Active as text pointing to the ▾.
- **AI:** `aia switch <doc> <switch>` lists the variants, from the back, and which shows; `aia switch <doc> <switch>
  <layer>` shows another. A switch is made with `ops` (`create` type `switch`, variants with `parent`); `aia image
  --in` takes a switch; `render --only <variant>` draws a hidden variant; `bounds` says "(hidden: mouth shows another
  layer; aia switch)". `aia guide switch` comes from the schema, `guide start` lists the type.
- **Runtime:** draws only the shown variant (a fixture in `tests/runtime.test.js`). Tests: `tests/switch.test.js`.
- **After the audit and the AI test** (`docs/ai-tests/2026-11-30-switch.md`):
  - `showing` holds a set of variants per switch, so drawing or exporting `only` parts of two variants draws both,
    and asking for a switch draws it as it is.
  - Picking leaves what counts to the caller (by default what is drawn), so Select Shape and Hide Edge reach a picked
    hidden variant the canvas shows.
  - `render --only --labels` labels a hidden variant.
  - `hiddenBy` names the outermost switch that hides a part.
  - Renaming the shown layer and taking it away in the same batch is mended, not refused.
  - An undo conflict on `active` says it may have changed by itself.
  - A layer the editor makes inside a switch (new layer, drawing, image, duplicate) is the one it shows.
  - **Layers can be copied whole:** `copyLayerOps` in `src/core/copy.js` (Ctrl+D on a layer, `aia copy <doc> <layer>
    [--id]`), right above the original, with fresh names inside. A copied switch shows the copy of its variant, and
    point groups name the copies' points.
  - `aia rect`/`ellipse --in <group|switch>` make their new layer there, and say which variant the switch shows.
  - `aia switch` says whether the variant shows because it is named or because it is the first, and whether it is
    hidden. `--first` names none again, and extra words are refused.
- **Waits for open topic 2:** choosing the variant from a pose, a clip or a parameter (visemes), as v1 did. For now
  `active` is the setup's.

### 13. Bones and binding (2026-11-30)

Settles the bones part of open topic 2, agreed with the user from how v1 did it (`main`: `schema/skeleton.json`,
`bone.json`, `src/core/skeleton.js`, `bindPoints.js`, `editor/bones.js`). Poses, clips, params and drivers stay open
(part 6): v1's poses served Puppet's params, which do not come yet.
- **The bone layer, as Moho's and v1's** (`type: "skeleton"`, «Bone layer» in the UI): a layer that holds a skeleton
  and the drawing it moves (vector, image, group and switch layers, in drawing order). Moving, turning or scaling it
  carries both. Its drawing binds only to its own bones; a bone layer can go inside another one.
- **Bones** (`type: "bone"`) go inside a bone layer (the root bones) or inside another bone of the same layer, and
  hold only bones. Each has its joint `x`, `y` (in its parent bone's frame, or the layer's for a root bone), a
  `rotation` (0 = to the right, clockwise, relative to its parent) and a `length` (to draw it and to chain the next
  bone at its tip). Scale, angle limits and `independentAngle` come with the poses, where they matter.
- **Two ways to bind, as Moho's and v1's:**
  - **Bind Layer:** a layer or a part inside the bone layer gets `bone`, and follows that bone rigidly (pieces: a
    hand, a head). Without its own, it follows the one of the layer it is in; with none on the way, it stays still.
  - **Bind Points:** a vertex gets `bone`, and follows that bone (elbows, necks that bend). One bone per point. A
    shared point follows the bone of its owner, and its handles move with it.
- **The setup is the rest pose.** What is bound follows a bone by its *delta*: the matrix that takes the bone from
  where it is in the setup to where it is now. In the setup the delta is the identity, so binding moves nothing.
- **Trying it before animation: a test pose that is not saved.** The editor's Manipulate Bones turns bones in the
  view only; the AI renders with bones turned (`aia render … --turn arm_l=30,…`). The document does not change. Part
  6 turns this into poses.
- **One rule in the core** (`src/core/skeleton.js`): where each bone is (setup and test pose), each one's delta and
  the drawing with it applied, asked by drawing, measuring, picking, the editor, `aia` and the runtime alike.
- **Mended by the store for every origin:** deleting a bone binds what followed it to its parent bone (or to none);
  moving a layer, a part or a point's owner out of the bone layer unbinds it.

**Part 5, in steps:**
1. **Core and AI:** the schema (`skeleton`, `bone`, `bone` on layers, parts and vertices), the skeleton's math, Bind
   Layer and Bind Points as operations, the store's mending, drawing with a test pose, `aia` commands to make bones,
   bind and render with `--turn`, and the runtime. Tests.
2. **Editor, bones:** Bone layer in Layers, bones drawn on the canvas, Add Bone, selecting and transforming bones in
   the setup, the Inspector.
3. **Editor, binding:** Bind Layer, Bind Points (the selected points, or each to its nearest bone), Manipulate Bones
   in the test view.
4. **Closing:** the guide (`aia guide bones`, rig order), an AI test and an audit.

**Step 1, core and AI (2026-11-30):**
- **Schema:** `schema/skeleton.json` (extends layer; holds layers and bones; group, switch, meta and itself hold
  it), `schema/bone.json` (x, y, rotation, length), a `bone` property type, `bone` on every layer (`layer.json`) and
  part (`part.json`), and `bone` on a vertex of its own (not on one that shares a point).
- **Core** (`src/core/skeleton.js`):
  - `boneFrames` gives where each bone is, in the setup or with `turns`.
  - `posedDoc(doc, turns)` gives the drawing as the turned bones move it. Points move in their layer; a bound layer
    gets a `BONE_DELTA` that `layerMatrix` applies before its own transform. A shared point's handles turn with its
    owner's bone. Without turns it is the same document.
  - `bonesError` is checked with the points and the switches.
  - A rename of a bone follows to what is bound to it (`renameBoneRefs`).
  - `mendBones` in `settleBatch` handles a deleted bone (what followed it follows the bone's parent) and something
    moved out (it is unbound).
  - `boneFromTo` and `nearestBone` serve `aia`. `holdsLayers` (transform.js) is the one list of layers that hold
    layers.
  - Drawing skips bones and takes `turns`. `measure` boxes a bone from its joint to its tip.
- **AI:**
  - `aia bone <doc> <bone layer> <id> --to x,y [--from x,y] [--parent bone] [--in …]` makes the bone layer if
    there is none, and a child bone starts at its parent's tip.
  - `aia bind <doc> <layer|part|point>… --bone b | --near | --none`.
  - `render` and `bounds` take `--turn bone=deg,…`; `bounds` lists bones with their joint and tip.
  - `--in` of `rect`, `ellipse` and `image` takes a bone layer. `guide start` lists the bone layer;
    `aia guide skeleton` and `bone` come from the schema.
- **Runtime:** a `skeleton` fixture: the drawing as in the setup, no bones.
- **Tests:** `tests/skeleton.test.js`. The editor only opens such a document for now (bones show as rows in Layers);
  step 2 gives them their place.

**Step 2, the editor's bones (2026-11-30):** `src/editor/boneTools.js`, as Moho's.
- **Bones on the canvas:** drawn over the drawing (a thin diamond from a round joint). Those of the bone layer in use
  (the selected one, or the one of the selected object) show always; all of them while a bone tool is on. The
  picked bone is in the accent color; other bone layers are faint.
- **Transform Bone (Z):** a click picks a bone. Dragging it moves its joint; dragging the tip of the picked one turns
  it and changes its length (Shift: 15° steps). Its child bones go with it. It changes the setup, so what is bound
  does not move.
- **Add Bone (B):** drag from the joint to the tip. The bone goes into the bone layer in use (a new `skeleton_1` if
  there is none, where a new layer goes) and inside the picked bone if there is one. It is picked, so drags chain.
- **Layers:** Bone in the add menu, a bone icon; bones are not rows (a picked bone highlights its bone layer).
- **Inspector:** a bone shows x, y, rotation and length. The `bone` of a layer or part inside a bone layer is a menu
  of that layer's bones (Bind Layer); outside one it does not show.
- Both math paths are the core's (`boneFrames`, `boneFromTo`), as `aia bone` uses them.

**Step 3, the editor's binding (2026-11-30):**
- **Bind Layer** is the Inspector's Bone menu (step 2).
- **Bind Points** uses `bindPointsOps` in `core/skeleton.js`, which `aia bind` uses too. A shared vertex binds the
  point it shares.
  - While editing points in a bone layer, the Inspector's Points section has a Bone menu for the picked points
    (None: they follow their part) and Nearest (each to its nearest bone).
  - A selected vector layer in a bone layer has Points: Nearest bones / Unbind, for all its points.
  - The bones the picked points follow are marked on the canvas.
- **Manipulate Bones (X):** dragging a bone turns it around its joint in a test pose (`state.turns`) that is never
  saved, and the canvas draws what is bound following it (`drawDocument`'s `turns`, as `aia render --turn`).
  - The options bar says «Test pose: not saved» with Reset (also Esc).
  - Every other tool shows and edits the setup.
  - A turned bone that is deleted is forgotten.
- The options bar names bone layers, bones and switches.

**Step 4, closing (2026-11-30 – 2026-12-01):**
- **Guide:** `aia guide bones`, in a workable order: make the bone layer (`aia bone <doc> <layer>`), draw the pieces in
  it with `--in`, make the bones from the root out (named after their joints: layers, parts and bones share one set of
  ids), bind, then try with `render --turn … --bones`.
- **The AI test** (`docs/ai-tests/2026-11-30-bones.md`): the arm got done.
  - There was no way to make the bone layer first, to move a bone or to see bones.
  - `--near` did not say which bone each point got.
- **The audit and the architecture review** found:
  - a copied bone layer lost its bindings;
  - `--none` left points bound;
  - holes could not be bound by points;
  - joining and unwelding points lost their bone;
  - nested bone layers placed their bones in the setup;
  - a rename and a delete of a bone in one batch was refused;
  - two rules for a point's bone;
  - type lists copied in the editor.
  All of it is fixed (6fff21e):
  - The posed document carries the turned bones, so everything reads one document, and a posed layer keeps its
    pivot.
  - Copies, welds and unwelds keep bones. Bind Points reaches holes.
  - `mendBones` counts renames.
  - One `boneOfPoint`.
  - `reparentOps` keeps a bone in place. `bindByProximityOps` is v1's «Bind all by proximity».
  - Each bone has a color (`boneColor`).
  - `aia bone` makes an empty bone layer, moves a bone (`--from`, `--to`) and reparents it (`--parent`, `--root`).
  - `aia bind --near` lists the bone each point got, and on a bone layer binds its pieces. `--none` unbinds points
    too.
  - `render --bones` draws the bones.
  - A test ties `isLayer` and `holdsLayers` to the schema.
- **v1's bone tools are back** (asked by the user, from `main`: `src/editor/bones.js`, `icons.js`, `docs/v1/plan.md`).
  They replace steps 2 and 3's Transform Bone and Manipulate Bones (X). `src/editor/boneTools.js`:
  - **Add Bone (B):** it only creates. A drag on an empty place makes a bone in the picked bone or the bone layer in
    use (a new one if there is none); from the picked bone's tip it chains there. A click picks a bone.
  - **Manipulate Bones (Z):** it only adjusts the setup. Dragging a bone turns it (several picked bones, by Shift +
    click or a box from an empty place, turn together, each relative to its parent, so a picked child of a picked
    bone turns twice on the artboard, as in Moho; in a mirrored bone layer they turn the other way, so all go the
    way the pointer goes: `turnsTogether`); the joint handle moves it; the tip handle sets direction and length. **Try** (in its bar) turns bones in a test pose that is never saved
    instead (`state.trying`, `state.turns`; Reset or Esc).
  - **Reparent Bone:** a click picks (Ctrl adds, a box picks several); Shift + click on another bone hangs the
    picked ones from it. «Clear parent» makes them roots. They do not move. The hierarchy shows while it is on.
  - **Bind Layer (L):** click a bone, then the drawing or its row in Layers (another click unbinds; Alt: the layer it
    is in). Or the layers first: with no bone picked (or with Shift) a click picks layers, then a bone, and Enter
    (or Bind) binds them all. What the picked bone moves is outlined; the picked layers, dashed.
  - **Bind Points (I):** on the vector layer picked last, its points shown in their bone's color. Pick them with a
    click or a box (Shift adds, Alt takes out), click a bone, then Bind (Space); Unbind and Nearest are there too. It
    replaces step 3's Points rows in the Inspector.
  - «Bind all by proximity» is in the bar of the bone tools.
  - Icons from v1: the classic bone and each tool's small bone with its mark. The bone layer has a skeleton icon
    and new ones are named `skeleton_1`.
- **The second AI test** (`docs/ai-tests/2026-12-01-bones-2.md`, a front-view puppet): the task was done with no
  refusals, and the guide's order works. Fixed after it:
  - A `set` of a binding to a bone of another bone layer (one inside it) was silently dropped by `mendBones`; now
    what a batch binds itself is not mended, so it is refused, as a typo is.
  - `aia bone … --from` says when a joint leaves its parent's tip and how to close the chain, and that points bound
    by `--near` keep their bones.
  - `aia bone … --delete`.
  - `aia bind <bone layer> --none` unbinds everything in it.
  - Menus close with Esc and with a press on the canvas.
  - Still by `aia ops`: open lines (there is no `aia line`).
- **The editor's audit** (after the five tools and their changes). Fixed:
  - Unbinding a layer in Bind Layer unbinds its own points too, as `aia bind --none` does (`unbindOps` in the core,
    used by both). Several bones reparent through `reparentManyOps`.
  - What the bone tools picked (layers, the Bind Points layer and points, the test pose) is let go when another
    document opens: ids repeat between documents.
  - Locked bones and layers are left alone (reparenting, Clear parent, turning several, «Bind all by proximity»,
    picking layers or a Bind Points layer, with a notice); Add Bone does not add to a hidden bone layer.
  - A double click on a Layers row (renaming) with Bind Layer binds nothing.
  - Binding what already follows that bone gives no history step (nor `aia bind`: «Nothing to change»).

### 14. Animation: one clip, params that scrub it (2026-12-01)

Settles the rest of open topic 2 (pose vs clip, params and drivers), agreed with the user from v1's design (`main`:
`docs/decision-animacion.md`, `schema/animation.json`, `pose.json`, `param.json`, `driver.json`, `src/core/animation.js`,
`blend.js`). It drops what the diagnosis called accretion: two assets for one idea (pose and animation) and the
rules born from audit patches. **Changed on 2026-12-03** (the user, after trying step 3): the editor keeps v1's three
modes, so a clip says what it is for (`usage`), and a scene plays only its keys (see «Three modes» below).
- **One asset, the clip** (`type: "clip"`, «Clips» in the UI, as Moho's actions): `duration` (seconds), `loop`
  (`once` / `loop` / `pingpong`), `description` and `tracks`. **A pose is a clip** with its keys at one moment; there is
  no pose type. (Since 2026-12-15 a pose says so with `usage: "pose"`, so Puppet lists it apart: see «Poses in
  Puppet» after step 5.) Clips (and params) are objects at the root of the flat list, never drawn and never in Layers.
- **Tracks, from v1:** `{ object: { property: [ { t, value, ease } ] } }`, values absolute as in the setup. The curve
  goes in the key and applies to the stretch leaving it: `linear` (default), `step`, `ease-in`, `ease-out`,
  `ease-in-out` or `[x1, y1, x2, y2]` (a CSS cubic-bezier, so it carries over to CSS, Lottie and Rive). After the last
  key, the last one holds.
- **Time 0 is the setup, as in Moho:** a track with no key at 0 starts from the setup's value. So a pose is «one key at
  t = 1» and the clip goes from the setup to it, played or scrubbed.
- **What can be animated:** bones (`rotation`, `x`, `y`; scale comes with the poses if a rig needs it), the layer
  transform (`x`, `y`, `rotation`, `scaleX`, `scaleY`), a switch's `active` (changes at once), `fill` and `stroke`
  (per channel), `visible` and a new layer `opacity`, and **points** by their address (`"jaw.chin": { "x": […], "y":
  […] }`, numbers like everything else; the handles move with the point; a shared point is animated on its owner).
  Keying a point without a name names it (`jaw_3`), as welding does, so addresses do not shift. A point bound to a
  bone moves in the setup's space, then its bone moves it.
- **Params scrub clips, as Moho's smart bones:** a `param` (`number` with `min`, `max`, `default`, or `enum` with
  `options`; `description` for the app's AI) does nothing by itself. A clip may name the param that drives it:
  `driver: { param, from, to }` maps the param's value from `from` to `to` onto the clip's time 0 … `duration`, so a
  head turn can have an in-between at the middle (a 3/4 view); `driver: { param, equals: "o" }` puts an enum's clip at
  its end when the option is `o` and at 0 otherwise (visemes choosing a switch's variant). Two sides of one param are
  two clips (`from 0, to -1` and `from 0, to 1`). There is no driver object.
- **One evaluator, one order** (`src/core/pose.js`, the stand-in `posedDoc(doc, turns)` becomes a case of it):
  `setup → the played clip at t (absolute; its param tracks set those params) → the params (the played clip's, else
  the outside value, else the default) → each driven clip at its time adds its difference from the setup`. Numbers
  (and points) add up; colors blend toward the driven value by how far it went; what is discrete is the played clip's
  where it has a track, else the driven clip's (v1's audit rule). **The setup is what shows with every param at its
  rest:** `aia drive` warns when a param's default does not put its clip at 0.
- **For 60 fps:** a rig index built once per document (objects by id, bone order, which points each bone moves, the
  tracks resolved to their objects) that each frame only walks; rebuilt when the document changes.
- **Three modes, as v1's** (2026-12-03; v1's `docs/decision-animacion.md` §1):
  - **Design:** drawing and rigging, the setup.
  - **Animate:** telling something from start to finish, to export as video, Lottie or SVG. A document has scenes
    (`usage: "scene"`, the default), one tab each over the timeline (+ makes one, × deletes it); clicking Animate in a
    document without scenes makes an empty `scene_1` (5 s), so there is always one to animate on. **A scene plays the
    setup and its own keys, nothing else:** no params and no drivers (a scene keying a param or driven by one is
    refused), so what it shows is what is exported. A pose goes into a scene as keys (`aia key --pose`).
  - **Puppet:** what an app or its AI plays live. Puppet clips (`usage: "puppet"`): short animations (wave, blink, idle)
    and poses a param scrubs. On the right, **Clips** (each with ▶) and **Parameters** (sliders, not saved); the open
    clip is a tab over the timeline (× closes it, back to the parameters' blend). Only puppet clips key params and
    take a driver.
  - The timeline is the same in both, as v1's: an «All keys» row, the channels of the selection, all of them, keyed or
    not; Position and Scale as one row; ◆ colored by curve; several selected things as collapsible groups.
  - **Autokey**, as v1's: every tool stays on in Animate and Puppet, working on what is seen at the playhead; what it
    changes that can be animated (turning a bone, transforming a layer, moving points, picking a switch's variant, a
    color in the Inspector) is keyed into the open scene or clip, and what cannot (drawing, rigging, adding points)
    has no effect, with a notice. Manipulate Bones' Try stays Design's.
- **Runtime:** plays a clip with params (`createPlayer` gains them) through the same evaluator. v1's live layer
  (`play` / `stop` / `set`, fades, a base with gestures on top, `auto` clips such as blinking, the manifest) is part 7,
  with the export. (Done in decision 16, without `auto` clips.)
- **AI, a first cut:** `aia clip <doc> <id> [--duration --loop --description]`, `aia key <doc> <clip> --at t
  arm_l.rotation=30 jaw.chin=410,322 mouth.active=mouth_o [--ease …] [--delete]` (and `--pose <clip>` to copy a pose's
  keys), `aia keys <doc> <clip>` (what it animates and at which times), `aia param <doc> <id> --min --max --default |
  --options …`, `aia drive <doc> <clip> --by <param>[=from..to | =option]`, and `render` / `bounds` with `--clip <id>
  --at t`, `--times 0,0.2,0.4` (a strip of frames in one image) and `--param name=value`. Guide topics from the schema
  and `aia guide animation`.

**Part 6, in steps:**
1. **Core:** the schema (`clip`, `param`, layer `opacity`), `src/core/pose.js` (keys and curves, loop, driven clips,
   the order above), `posedDoc` taking the evaluated values instead of `turns`, the rig index with a test that keeps a
   frame quick, the store's checks and mending (tracks naming what does not exist are refused; renames follow;
   deleting an object, a point or a param drops its tracks or drivers, undo brings them back), and the runtime playing
   a clip (a fixture in `tests/runtime.test.js`). Tests.
2. **AI:** the `aia` commands above, `render` / `bounds` with clips, times and params, `aia guide animation`.
3. **Editor, Animate and Puppet modes** (as changed on 2026-12-03): scenes in Animate, Clips and Parameters in
   Puppet, the playhead and the timeline (rows, keys, playback), the canvas drawing the clip at the playhead.
4. **Editor, keying:** autokey from the tools and the Inspector, moving, deleting and changing the curve of keys,
   copying a pose, scaling time.
5. **Closing:** the guide's recipes (poses and clips, a walk cycle without sliding, visemes), an AI test, the audit
   and the architecture review.

**Step 1, the core (2026-12-01):**
- **Schema:**
  - `schema/clip.json`: `duration`, `loop`, `description`, `driver` and `tracks`, with two new property types,
    `tracks` and `driver`, whose shape `valueError` checks (keys in time order, known curves, driver fields).
  - `schema/param.json`: `kind` number or enum, `min`, `max`, `default`, `options` (a new `names` type), `initial`
    and `description`.
  - The meta holds clips and params at the root.
  - Every layer has `opacity`, drawn on its `<g>`; an image's picture is no longer drawn with its own opacity.
- **`src/core/pose.js`, the evaluator:**
  - `ANIMATABLE`: what each type animates, with its kind and default; a test ties it to the schema.
  - `trackValue`: keys from the setup at 0, curves (`eased`: CSS cubic-beziers), colors per channel, the discrete
    values changing at their key. `localTime`: once, loop or pingpong.
  - `evaluate(doc, { clip, t, params })` → the animated values, in decision 14's order.
  - `paramsAt`: the params at a moment. `turnValues`: a test pose as values.
  - `rigOf`: the clips with their tracks resolved, found once per document object.
- **`posedDoc(doc, values)`** (skeleton.js) takes those values: it copies them in, moves animated points before
  their bones move them, and keeps the setup pivot of a layer a clip transforms. `drawDocument`'s `turns` option is
  now `pose` (values); the editor's Try and `aia render --turn` go through `turnValues`. Clips and params are not
  drawn, measured or listed in Layers.
- **For 60 fps:** posedDoc reads a bone rig found once per document object (objects by id; for each bone layer its
  bones, what it moves, the setup frames and layer matrices; pivots as asked) and caches each bone's delta and each
  part's maps.
  - Measured on 60 bones, 300 parts and 3600 bound points: a frame went from 20.5 ms to 4.8 ms (posedDoc from 19 ms
    to 1.9 ms; evaluating the clip takes 0.04 ms).
  - A test keeps a 30-bone rig's frame under 16 ms.
- **`src/core/clips.js`, the store's rules** (checked and mended for every origin, as points, switches and bones):
  - `clipsError` checks that each track names something animatable, with values that fit (a switch's `active`
    names a variant inside it, an enum's value is one of its options) and keys inside the clip; that a driver names
    a param, with `equals` for an enum; and that a driven clip keys no params.
  - `renameClipRefs`: renaming an object, a part (its points' tracks), a variant (the `active` keys) or a param
    follows into the clips. `renamePointTrackOps`: renaming a point (`namePoint`) follows too.
  - `mendClips` (in `settleBatch`): what a batch deletes leaves the clips (the track, the key, the driver), and
    undo brings it back. What a batch sets on a clip itself is refused, not mended.
- **Runtime:**
  - `createPlayer` gains `play(clip)` (once stops at its end; loop and pingpong go on), `stop()`,
    `show({ clip, t, params })` and `set(params)`, through the same `evaluate`.
  - An `animated` fixture plays in `tests/runtime.test.js`, the bundled script included.
- **Tests:** `tests/animation.test.js`.
- **For step 2:** `aia` has no animation commands yet, so the AI writes clips with `aia ops` for now; `show` lists
  clips and params as plain objects.

**Step 2, the AI (2026-12-03):** `server/aia/animation.js`.
- **`aia clip <doc> [<clip>]`:**
  - Without a clip, it lists the clips (length, loop, driver, key times, what each animates) and the params.
  - With one, it makes it or changes `--duration` (`--stretch` takes the keys along), `--loop` and
    `--description`. `--delete` deletes it.
- **`aia key <doc> <clip> --at t <word>…`** keys values in absolute numbers. The clip is made if missing, and a key
  past its end makes it longer.
  - What a word keys:
    - `bone.rotation=30`, or `+=` / `-=` from the setup.
    - `jaw.chin=410,322` (a point) or `jaw.chin.y=322`.
    - `jaw.3` by index: the point gets a name, as welding does, so keys follow it.
    - `face.upper_lid+=0,6` (a point group, only relative).
    - `mouth.active=mouth_o`, `lip.fill=#c04040`.
    - `turn=0.5` (a param).
  - `--ease` sets the curve. `--delete` takes away keys at a time and/or of some targets. `--pose <clip>` copies what
    a pose sets at its end.
  - The keys are put by `withKeys`, `withoutKeys`, `scaledTracks` and `keyTimes` in `core/clips.js`, which the
    editor's keying (step 4) will use too.
- **`aia keys <doc> <clip>`:** each track with its setup value and its keys (time → value, curve).
- **`aia param <doc> <param>`:** a number (`--min`, `--max`, `--default`) or an enum (`--options`, `--initial`),
  `--description`, `--delete`. Without flags it says what it is and which clips it drives.
- **`aia drive <doc> <clip> --by <param>[=from..to | =option] | --none`:**
  - A number param goes from its rest to its max by default.
  - An enum needs its option.
  - It warns when the span does not start at the param's rest (the setup would not show at rest).
- **`render` and `bounds`:**
  - Both take `--clip` (at its end unless `--at t`) and `--param name=value,…`, on top of `--turn`.
  - `render --times 0,0.3,0.6` draws a strip of frames side by side in one image, each with its time. With
    `--crop` or `--only`, the region frames them in every frame. `--grid` and `--labels` stay single-frame.
  - The answer says the moment: the clip at its time, and each param set with the clips it puts at which time.
- **The MCP's `render` tool** takes `bones`, `turn`, `clip`, `at`, `times` and `param`.
- **The guide:**
  - `aia guide animation`: keys, what can be animated, curves, looking at the motion with a strip, params and
    drives (both sides of a turn, visemes), keeping params' rests at the clips' starts.
  - `guide start` lists clip and param; `guide bones` no longer says there is no animation.
- **Tests:** in `tests/animation.test.js`.

**Step 3, the editor's Animate and Puppet modes (2026-12-03):** `src/editor/timeline.js`, `src/editor/puppetPanels.js`.
- **First built with one Animate mode** holding Clips and Parameters; the user corrected it: Animate is only for
  scenes to export, and clips and params are Puppet's, as in v1. So:
  - **Core:** `usage` on the clip (`scene` by default, or `puppet`). `evaluate` plays a scene with its keys only
    (`isScene` in `pose.js`). `clipsError` refuses a scene that keys params or has a driver.
  - **AI:** `aia clip --scene | --puppet` (the list is grouped: scenes, puppet clips, params). `aia key` makes a
    scene, or a puppet clip with `--puppet`, and refuses params in a scene, saying how. `aia drive` makes a new clip a
    puppet one and refuses a scene. `render --param` with a scene is refused. `aia guide animation` explains both.
- **Design / Animate / Puppet** in the bar (`state.mode`, `body[data-mode]`), as v1's.
  - Animate opens the first scene, or makes an empty `scene_1` (5 s) when there is none. Opening a document never
    writes into it.
  - Puppet starts with no clip open: the canvas shows the parameters' blend.
  - `shownPose(doc)` is what the canvas draws: the scene at the playhead (Animate), the open puppet clip with the
    params (Puppet), or Manipulate Bones' Try (Design).
  - **Every tool stays on in Animate and Puppet** (the user's correction, as v1's `editing.js`):
    - **The working document:** there, `state.document` is the setup with the open clip's values at the playhead
      (`withValues` in `core/skeleton.js`; `posedDoc` is now `skinned(setup, withValues(setup, values))`). The tools,
      the Inspector and Layers read it, so what they change is read against what is seen.
    - **The canvas** draws it as the bones move it (`skinned(state.saved, …)`, also a drag's preview).
    - **Keying:** `run` turns each batch into keys of the open clip at the playhead (`keyedBatch` in
      `core/clips.js`):
      - Animatable properties are keyed with the value set.
      - A part's moved vertices are keyed as their points, named first when they have none.
      - In Puppet, what the moved params add is taken out first.
      - Deleting, moving and renaming objects, the clips and params themselves, and locking go through.
      - What cannot be animated (making shapes or layers, rigging, adding or deleting points, the document's
        settings) has no effect, and a notice says so.
      - Without an open clip, nothing is keyed, and a notice says how to open one.
    - Playing and scrubbing move the working document too (`atTime`), and the playhead goes by hundredths of a second.
    - Manipulate Bones' Try is Design's only.
- **The layout, as v1's grid:** the timeline goes under Layers and the canvas, from the left edge, and the right panel
  goes down to the bottom.
- **The timeline**, under the canvas in Animate and Puppet, as v1's:
  - **Tabs on top,** like the documents':
    - Animate: one per scene. A click opens it; a double click renames it; × deletes it after asking (undo brings it
      back); + makes one.
    - Puppet: the open clip. × closes it; + makes a clip.
  - **The bar in three zones:**
    - Left: the clock, the length, the loop, and in Puppet the description (for the app's AI).
    - Middle: previous key, play / stop, next key.
    - Right: left for the keying tools (step 4).
  - **The rows:** a ruler in seconds, «All keys», and the channels of each selected object.
    - Every channel shows, keyed or not (unkeyed ones dimmed), each with its value at the playhead.
    - Position and Scale are one row; a part adds a row per point the clip animates.
    - Several selected objects are groups that fold, the main one open.
    - With nothing selected, the rows are what the clip animates; a click on a name picks it.
  - **The keys:** each one is a ◆ colored by its curve (green linear, violet eases, amber step, light blue
    cubic-bezier, white when mixed). A click on a key goes to it.
  - **Playing:**
    - A press or a drag on the ruler or the rows moves the playhead, redrawing only the canvas while scrubbing.
    - Playing redraws only the canvas and the timeline, by the clip's loop.
    - Enter plays or stops; `,` and `.` go to the previous and next key.
- **Puppet, on the right:**
  - **Clips:** the puppet clips, each with its length, loop and driver («← nod 0…1») and a ▶ that plays it.
    - A click opens or closes it; a double click renames it.
    - + makes one, 🗑 deletes the open one.
  - **Parameters:**
    - Each one has a slider (number) or a menu (enum), its value and the clips it drives. A double click on a slider
      puts it back at its rest.
    - ↺ puts them all back; + makes one; a double click renames one; × deletes one.
- **Checked in the browser:**
  - Animate making `scene_1` by itself, a second scene with +.
  - Picking a bone, scrubbing, playing.
  - Puppet's Clips with ▶, a param's slider moving the clip it drives.
  - Turning a bone with Manipulate Bones in Animate keys its rotation at the playhead, and the setup stays.
  - The Rectangle tool in Animate makes nothing and says so.
  - Back to Design.
- **Not yet:**
  - In Animate and Puppet, the tools' handles and points show where the setup's bones leave them, not where the
    bones move them (a point bound to a bone is dragged at its unbound place).
- **For step 4 (editor ↔ AI parity; done, see step 4):**
  - Editing keys in the timeline: moving them, deleting them, a key's curve, ◆ Key / ◇ for a channel, ◆ Pose,
    scaling time.
  - A param's range, options and rest, and connecting a clip to a param (the AI has `aia param` and `aia drive`).
  - v1's Poses list in Puppet (still shapes a param blends) is not here: poses are puppet clips for now.
  - v1's ▶ Live and AI view in Puppet are part 7. (▶ Live: done in decision 16.)

**Step 4, keying in the editor (2026-12-03):** as v1's timeline, with the AI's side in `aia key`.
- **The core** (`core/clips.js`, used by the editor and `aia`):
  - `movedKeys(tracks, from, to, which)` moves keys in time, each with its value and curve; a track with a key
    already at the new time is refused.
  - `easedKeys(tracks, t, which, ease)` changes the curve leaving keys.
  - `ownValue` is what a clip itself gives a channel at a time (without params or other clips).
  - `poseEntries` is what a pose (a puppet clip) sets at its end; a scene leaves the params out.
  - `setupEntries` is the setup's values of all a clip animates (a param's rest).
- **The timeline:**
  - A click on a channel's key picks it (white edge) and moves the playhead there. A drag moves it, by hundredths of
    a second.
  - A ◆ of All keys or of an object's row drags the whole moment (every key at that time, of the clip or of the
    object).
  - The bar's right side shows the picked key's curve (the five curves, or a cubic-bezier typed as CSS) and Delete
    key. Del deletes the key while the timeline has focus, and a click elsewhere gives focus back to the objects.
  - ◆ Key keys the selection at the playhead. It keys what each object already animates; with nothing yet, a
    bone's rotation, a layer's position and rotation, or a param's value.
  - ◆ Pose… keys what a puppet clip sets at its end. ◆ Setup keys the setup's values of everything the clip
    animates.
  - Each channel has ◇/◆, which keys it with the clip's own value at the playhead (a param keys its slider's value),
    and ×, which deletes its track.
  - Scale keys: with it on, a new Length stretches or squeezes the keys in one step. Without it, a Length shorter
    than the last key is refused and the notice says how.
- **Puppet:**
  - A click on a param's name picks it. The Inspector shows its kind and that kind's fields: a number's min, max
    and rest, or an enum's options (typed with commas) and rest (a menu of its options). Its keys show in a puppet
    clip that plays.
  - «Driven by» in the timeline's bar connects the open clip to a param, as `aia drive`. A number param goes from
    its rest to its max at first, with from … to fields to change it; an enum gets an option menu. «none» makes the
    clip play again. A clip that keys params is refused.
  - Clips and params have no Flip, Order or Export in the Inspector.
- **The AI:** `aia key` gains:
  - `--at t --to t2 [targets]` moves keys.
  - `--at t --ease curve [targets]` with no values changes their curve.
  - `--at t --setup` keys the setup.
  - `--pose` goes through `poseEntries`.
- **Checked in the browser:**
  - Animate: ◆ Key, picking a key, its curve, dragging it, Del, ◆ Pose, ◆ Setup, a channel's ◇ and ×, and Length
    refused, then scaled.
  - Puppet: a param picked and made an enum in the Inspector, «Driven by» with its span, and a param keyed in a
    puppet clip.
- **Tests:** in `tests/animation.test.js`.
- **Not yet:** the tools' handles at skinned positions (step 3), and v1's Poses list.

**Step 5, closing (2026-12-03):** part 6 is closed.
- **The guide:**
  - `aia guide motion` holds the recipes: poses first, then in-betweens (timing, overlap, eases); a walk cycle without
    sliding (contact, down, passing, up; the planted foot moving back evenly, measured with `bounds`); a blink;
    visemes; a head turn.
  - `aia guide animation` adds `--to`, `--ease` alone and `--setup`, and says to key bones with `+=` / `-=` or to read
    the setup first.
- **The AI test** (`docs/ai-tests/2026-12-03-animation.md`): an AI with only `aia` drew and rigged a character, and
  made a scene with eases, a walk in loop with the planted foot held within 0.6 px, an enum and a number param driving
  clips, and the timing fixes. Fixed from it:
  - The guide's viseme example named the param `mouth`, which the switch already is. It is `viseme` now, and a param
    whose id is taken says to name it otherwise.
  - Times were said to two decimals (0.125 as 0.13, which `--at` did not find). `aia` says them to the millisecond.
  - The guide's bone examples used absolute rotations. They use `+=` / `-=` now.
- **The audit**, fixed:
  - Dragging a layer's pivot in Animate or Puppet keyed the move that makes up for it, so the layer jumped. The pivot
    is the setup's: the whole op has no effect there, and the notice says «moving the pivot».
  - The timeline's values were evaluated on the working document, so a channel read twice its value. It reads the
    working document itself, and a param what the clip keys or its slider sets.
  - «Driven by» started at `param.default` and not at the rest kept in the range. Both sides use `defaultDriver` in
    `core/clips.js`.
  - A shared point dragged from the part that does not own it had no effect in Animate. It keys its owner's point,
    as `aia key` does.
  - A param changed so a driver no longer fits (another kind, the option gone) was refused. `mendClips` frees the
    clip, and undo brings the driver back.
  - Del could delete the picked key after a click on the canvas. A press outside the timeline takes its focus.
  - ◆ Pose in a driven clip leaves the params out (`keysParams`). `aia key --to` refuses `--pose`, `--setup` and
    `--delete`. `aia clip --duration` shorter than the keys says to add `--stretch`.
- **The architecture review**, fixed:
  - `paramOffsets` moved to `core/clips.js`, tested.
  - `tracksOf` and `keysParams` are in `pose.js` once, used by the core, `aia` and the timeline.
  - Making a scene or a puppet clip is in `state.js` once (`newScene`, `newPuppetClip`).
  - `--turn` goes through `turnValues`, which takes values to add to.
  - `animatableList` reads `ANIMATABLE`.
  - The import cycle between the timeline and Puppet's panels is gone: renaming is in `src/editor/rename.js`, and
    the mode switch is in `toolbar.js`.
  - Leftovers of the one-mode design were removed.
  - A test checks that the editor's working document, skinned, draws a moment as the runtime and `aia render` do.
- **Left open:**
  - `renderTimeline` is about 280 lines; it could be split in functions or a `timelineBar.js` when it grows again.
  - `state.js`' drawing preferences could go to a `prefs.js`.
  - The schema's `loop` values and `duration` minimum are written in the timeline and `aia` too.
  - From the AI test:
    - no `aia` command keys what is seen at a moment (◆ Key);
    - no moving or scaling of a selection of keys;
    - no ease on the stretch from the setup without a key at 0;
    - a point group is keyed as one track per point;
    - no command makes a group or a switch.
  - The tools' handles at skinned positions (step 3) and v1's Poses list (done on 2026-12-15, below).
- **Checks:** 213 tests and the typecheck pass. Checked in the browser: the mode switch, a scene made by Animate,
  «Driven by», renaming a param (the driver follows), and the timeline's focus.

**Poses in Puppet (2026-12-15, asked by the user):** v1's Puppet had Clips → Poses → Parameters, and the poses
mixed in with the clips confused. The model stays (a pose is a clip, a param drives it directly); a clip only says
what it is for with a third `usage`, `"pose"` (the user's choice over telling them apart by their keys or their
driver, so a pose never jumps lists while it is made):
- **Schema and core:** `usage` is `scene`, `puppet` or `pose`; `isPose` in `core/pose.js`. A pose works as a puppet
  clip (keys params when nothing drives it, takes a driver).
- **Editor:** a **Poses** section between Clips and Parameters (+ makes `pose_1`, 🗑 deletes the open one); each row
  says which param moves it («no param yet»). A pose opens with the playhead at its end, where its keys go. Clips
  lists only the clips that play. ◆ Pose… lists poses first. The timeline's + makes another of what is open.
- **AI:** `aia clip <doc> <pose> --pose` makes one (or turns a clip into one); `aia clip <doc>` lists «Poses, Puppet»
  apart; `aia drive` makes a new clip a pose. `--pose` takes a word only when one follows (`aia key … --pose <clip>`
  as before). The guide says poses.
- **Connecting a param (same day, after the user tried it):** the only way was «Driven by» in the timeline with the
  pose open, and the Parameters panel said only «drives no clip yet», so the user found no way to connect one; a
  param turned into an enum with no options could drive nothing and said nothing. Now, as v1's, each param lists
  under its slider the poses it drives (a click opens one; a number param's span, an enum's option to choose; × lets
  it go) and «+ Connect a pose…» lists the free poses first, then the clips (not one that keys params). An enum with
  no options says to type them in the Inspector, and «Driven by» refuses it with the same notice. A clip still
  follows one param.

### 15. Params blend poses: stops on a fader, a pad and an enum (2026-12-15)

Agreed with the user after trying Puppet. Changes the param side of decision 14. Decision 14 had each clip name
the param that drives it (`driver: { param, from, to }`), so a head turn was two clips with `0…1` and `0…-1`, and the
param panel could not show what each value does. In v1 the user remembered a fader `pose1 ──── pose2`: sliding
toward one end shows more of that pose, 100 % at the end. That is now the model:
- **A param holds its stops:** `stops: [{ "at": 1, "pose": "turn_right" }, { "at": 0, "pose": null }]`. `null` is the
  setup. Each pose is a clip with `usage: "pose"`, read at its end. Clips no longer have `driver`.
  - **Number (fader):** between two neighbor values the two poses blend by nearness: at 0.25 between `smile` (0) and
    `frown` (1), 75 % smile and 25 % frown. Before the first stop and past the last, the end stop holds. Several stops
    may share a value, and then their poses add. `smile ●──● frown` is two stops at the ends, and
    `turn_left ●── setup ──● turn_right` has the setup in the middle. Another stop (a 3/4 view at 0.5) is an in-between.
  - **Enum:** a stop per option (`"at": "o"`), with no blend: the option shows its poses at 100 %.
  - **Pad (2D, step 3):** a joystick over a grid of poses (3 × 3 by default, the setup at the middle). The point blends
    the 4 poses around it (bilinear, as Live2D's keyforms on two params). A grid point with no pose is the setup.
    Chosen over free points because with a grid, what shows at each place can be foreseen.
- **Blending:** a pose at weight w adds w × its difference from the setup to numbers and to each color channel. What
  is discrete (a switch's variant, visible) takes the pose's value at w ≥ 0.5, unless the played clip keys it. A pose
  may sit in several params: each adds.
- **Order of the evaluator:** setup → the played clip → the params (the played clip's keys, else the outside value,
  else the rest) → each param's stops add their poses. A scene stops after the played clip, as before.
- **Clips that play are not blended by params.** Blending clips (a wave over the idle, the blink on top, fades) is the
  live layer of part 7. Puppet clips can still key params (a talk clip keying `viseme`). Poses cannot.
- **▶ Live in Puppet (step 4)**, as v1's: clips become buttons that play, the params and pads move on top, nothing is
  saved, and the canvas does not edit. Fades between clips stay in part 7. (Done in decision 16.)
- **Documents with drivers** (only local test documents, the format is unreleased) are converted when read. A driven
  clip becomes a pose at a stop: number drivers at their `to`, with the setup at their `from`, and enum drivers at their
  option. Old history steps that set a driver can no longer be undone.

**In steps:**
1. **Core and AI:** the schema (`stops`; `driver` gone), the evaluator, the checks and mending (a renamed pose is
   followed; a deleted pose or option takes its stops away, and undo brings them back), the conversion, `aia param …
   --stop`, `aia drive` gone, the guide, and tests.
2. **Editor, the fader:** each param shows its bar with the poses at their stops. To add one, move the slider to a
   value and pick a pose (or make a new one there). Stops can be dragged and removed. «Driven by» leaves the timeline.
3. **The pad:** `kind: "pad"` in the core, `aia` and the editor.
4. **▶ Live** in Puppet.

**Step 1, core and AI (2026-12-15):**
- **Core:**
  - `param.stops` is checked in the schema (`stopsError`) and against the document (`stopsProblem`).
  - `poseWeights` and the evaluator's blend live in `src/core/pose.js`.
  - `withStop`, `withoutDrivers` and the mending live in `src/core/clips.js`.
  - `store.read` converts old drivers.
- **aia:**
  - `aia param` has `--stop value=pose,…` (a missing pose is made) and `--unstop pose|value,…`.
  - `aia drive` is gone, and `render` says each pose's weight.
- **The editor was kept working** with a first fader, ahead of step 2:
  - Under each slider, each pose's name sits at its stop. A click opens the pose at that value, and × takes it out.
  - «+ Pose at …» puts a pose made before (Poses, +) at the value the slider has now. The user asked to keep it
    simple, so the bar makes no poses and puts no setup: the setup comes with a number param's first pose.
  - An enum lists its options' poses.
  - The Poses list says where each pose shows (`← turn 1`).
  - `driverControls` left the timeline.
- **Checks:**
  - 215 tests pass.
  - Tried in the browser:
    - the turn fader blends down / setup / up;
    - a pose put at an enum option shows when that option is picked;
    - × takes a stop out, and undo brings it back.
  - The user's document with drivers is read with stops. Every old `0 → 1` driver sits at 1, so those poses add up there.

**Step 2 closed with step 1 (same day):** the user wants the bar simple, so stops are not dragged (to move a pose, put it
at another value: a pose sits once per param).

**Step 3, the pad (same day):**
- **The model:**
  - A param has `kind: "pad"`. Its value is a point `{ x, y }`: each axis goes from -1 to 1, up is y 1, and it rests
    at the center.
  - The grid is a fixed 3 × 3 of named places: `up_left`, `up`, `up_right`, `left`, `center`, `right`, `down_left`,
    `down` and `down_right` (`PAD_CELLS` in `pose.js`). Named places read better for the AI than coordinates.
  - A pad's stops are at those names. A place with no pose is the setup, so no setup stop is added for a pad.
  - `poseWeights` blends the 4 places around the point, bilinearly.
  - A clip keys a pad by the properties `x` and `y`, never `value`. A clip that keys one axis keeps the other one
    from outside.
- **aia:**
  - `aia param … --pad` makes a pad, and `--stop up=look_up,…` puts poses at its places.
  - `aia key … look=1,0.5` keys both axes, and `look.x=1` keys one.
  - `render --param look=0.5,-1` sets the point. Inside `--param`, a piece without `=` belongs to the value before it.
  - Changing a pad's kind drops its stops and its x and y keys, and undo brings them back.
- **The editor:**
  - A pad is a square joystick. Each place of the grid shows its poses, and you drag the point. A double click sends
    it back to the center.
  - «+ Pose at …» puts a pose at the place nearest to the point.
  - The Inspector shows no range or options for a pad.
  - In the timeline, a pad has one row, «Point», keyed with x and y.
- **Checks:**
  - 217 tests pass.
  - Tried in the browser:
    - dragging the point blends the poses;
    - a pose was put at `up_right`;
    - the pad was keyed in a puppet clip as `Point -0.53, 0.43`;
    - the console showed no errors.

**Params set on their row (same day, asked by the user):**
- Each param's row has a selector for its kind: Fader or Pad. Options shows only for a param that already is one
  (made by the AI, as visemes); the user asked to keep it out of the choices.
  - Changing the kind drops the stops that no longer fit, and undo brings them back.
- An Options param also has a field to type its options with commas.
- «+ Pose» sits on the row's head, next to the kind, so it stays in view and saves room for the params below. It
  puts a pose made before where the slider, the option or the pad's nearest place is now.
- The Inspector no longer shows a param's fields: min, max, rest, initial option and description are left out until
  needed. aia still sets them.
- The Parameters header has 🗑, as Clips and Poses do. It deletes the param picked by clicking its name, and the row's
  × is gone.

**What the params do, by what is open, and ▶ Live (step 4, same day):** the user found that a pose could not be
placed where they wanted while params were moved: the canvas showed the pose with the params' blend on top, so what
was dropped seemed to jump. Agreed after a debate, as Moho and Rive work, where editing shows only what is edited:
- **A pose open:** it shows alone (setup + the pose). The params' controls are dimmed, with a note saying to close the
  pose to try them.
- **A puppet clip open:** the clip shows, with the poses of the params it keys itself. The sliders' own values do not
  add. Moving a param's control keys it at the playhead (`scrubParam` in `state.js`): while dragging, the canvas
  shows it keyed, and letting go saves the key as one step.
- **Nothing open:** the controls blend their poses, to check where each one sits.
- **▶ Live** (over the clips):
  - A click on a clip plays it from its start, and the params blend over it. Where the clip keys a param, the clip
    wins.
  - Nothing is saved. `run` refuses with "Live only plays".
  - Opening Live closes an open pose.
- `paramsMode()` in `state.js` says which of `blend`, `key` and `off` holds, and `moment()` adds the params only for
  `blend`.
- `paramOffsets` now also takes out what the poses of a clip's own param keys add, so a tool keying there holds the
  clip's value (before, a bone moved in a `talk` clip that keys `viseme` kept the viseme pose's change too).
- Tried in the browser:
  - the pose `up` showed alone at -60° with the slider moved;
  - in `talk`, dragging turn keyed `turn.value` at 0 s and at 1 s;
  - Live played talk in a loop;
  - ◆ Key in Live was refused with its notice.

**A param in an open clip is tried, not keyed (2026-12-16, asked by the user):** in `demo_puppet` the look pad did
not blend over `idle` and `talk`. Moving the pad while each was open had keyed `look` into it, and from then on the
clip's keys won over the pad. Now, in an open puppet clip:
- Moving a param the clip does not animate only tries it. It shows until the playhead moves, it is picked, and ◆ Key
  keys it.
- Moving a param the clip already animates (`talk`'s `viseme`) keys it, as dragging a bone does.

The note over the params says so. Tried in the browser: in `talk` the pad moved the eyes with no key saved, and ◆ Key
keyed `look.x` and `look.y`.

**Decision 15 closed (2026-12-16):** the `auditor`, `architecture` and `ai-tester` reviews (report:
`docs/ai-tests/2026-12-16-params.md`; the AI built a head with a fader, a mood, a look pad, visemes and a talk clip by
the CLI alone). Fixed:
- **The value shown is the value used:** in an open puppet clip, «+ Pose», ◆ Key on a param and the timeline's row
  took the slider's value from the blend (left from before the clip was opened), not what the control showed.
  `shownParam` in `state.js` is the one place for it.
- **A pose open shows truly alone:** a param whose rest has a pose (an enum's first option, a pad's center) still
  added it. `evaluate` takes `poses: false`, used while a pose is open, and the tools key with no offsets then.
- **Live:** undo and redo are refused too. A stop chip does not open its pose. A kind change does not drop the trial
  value.
- **A drag of a param** let go where it began (no `change`) or cancelled (`pointercancel`) ended without leaving the
  param fixed: `cancelScrub`, and moving the playhead ends it too.
- **aia param:**
  - A new kind together with `--stop` keeps only the stops that still fit (it was refused as broken).
  - It says which stops a change dropped.
  - A pad says which corners go back to the setup.
  - `aia clip <pose> --delete` and `--puppet` say which stops the pose leaves.
- **Texts:**
  - `render` no longer says a pad at rest.
  - "resting at" instead of "rest rest".
  - "broken animation" instead of "broken clip".
  - `stopsError` names the pad's places.
- **Leftovers of the drivers:** the schema's `default`, the MCP and `render` help (`viseme=o`), the runtime's player,
  "a param scrubs", dead CSS (`.param-drives`, `.tl-span`, `.driver` → `.where`), the Inspector's `names` and
  `initial` rows, and unused imports.
- **Shared in the core:** `rangeOf`, `stopAt`, `paramEntries` (the editor and `aia` used their own copies).
- **Not done:**
  - Splitting `clips.js` and `pose.js` into a `params.js`. Left for when they grow again, since they are about 600
    and 500 lines.
  - A strip over a param's values in `render` (the ai-tester's wish). For part 7 or when asked.
- **Tried in the browser:**
  - the pose `up` showed without `mood`'s pose at its rest;
  - in `talk`, ◆ Key on `turn` keyed 0 (as shown), not the blend's 0.8;
  - Ctrl+Z in Live was refused.

### 16. The live layer: clips that stack, as a pad of buttons (2026-12-16)

The user asked for v1's Live back: clips as a pad of buttons, a loop staying on, and several clips playing at once
(blinking while talking). Today ▶ Live plays one clip, with the params on top. Taken out of part 7 and done before
the export: it does not depend on open topics 1 and 6 (video, Lottie, the file format). Agreed after a debate:

- **Everything that plays stacks.** Any number of puppet clips play at once. Each one changes only what it keys, so
  `idle` (spine, shoulders), `talk` (`viseme`) and `blink` (`lids`) add up. Where two key the same thing, the one
  started last wins. When it stops, the one below shows again.
  - v1's «a loop is the base and replaces the other base» is dropped: it would not let `talk` play over `idle`.
  - A clip with `loop` or `pingpong` plays until it is stopped. A `once` clip plays to its end and leaves by itself.
  - Starting a clip that plays starts it again from its start.
- **Fades:** a clip comes in and goes out with a fade (`fade`, seconds, default 0.2; 0 for a cut), by weight. Numbers
  blend linearly, colors per channel, and what is not a number (a switch's layer, visible) changes at half weight.
- **Params:** the app sets them (`set`). A clip that keys a param (`talk` keys `viseme`) wins over the app's value by
  its weight. When the clip leaves, the app's value comes back smoothly. The poses are blended once, with the params
  already mixed.
- **No automatic clips for now** (v1's `auto` repeat and always, and `additive`): the app starts the blink when it
  wants it. They can come later without changing the rest.
- **Left out:** `next` (a clip that starts another), a state machine (on hold, as in v1), and masks by region.
- **One engine:** `src/core/live.js`, without DOM, advanced with `advance(dt)` (fixed times in tests). The same one
  drives the editor's ▶ Live, the runtime for apps (`player.play` / `stop` / `set`) and `aia render` of a script.
- **What this step brings:**
  1. **Core:** `live.js` (play, stop, set, advance, the stack with weights) over the one evaluator; `fade` on
     clips in the schema; tests.
  2. **Runtime:** `createPlayer` plays through `live.js` (play, stop, set), with `requestAnimationFrame`.
  3. **Editor:** ▶ Live as a pad of buttons. A click starts a clip; a click on a looping clip that plays stops it.
     Each row that plays shows a bar of where it is in its length, filling as it plays (a loop's starts again
     each time round), and fades with the clip's weight. There is a «Stop all» button, and the params' controls set
     the app's values. Nothing is saved.
  4. **AI:**
     - `aia clip <doc> <clip> --fade s`;
     - `aia render <doc> --live "0 play idle; 0.5 play talk; 1.2 play wave; 2 stop talk" --times …`: a strip of what
       an app would show, with what plays at each frame and its weight.
  5. **Manifest:** what the app's AI reads to drive the character:
     - each param with its kind, range or options, rest, description, and the poses it blends;
     - each puppet clip with its description, length, loop and fade, and the params it keys.

     It is shown by `aia manifest <doc>` and `manifest()` in the runtime.

**Step 1, the core (2026-12-16):**
- `src/core/live.js` holds the state and its verbs, as plain data and functions:
  - `createLive`, `play`, `stop` (one clip, or all), `set`, `advance(dt)`;
  - `shownOf`: what plays, with its weight, its progress from 0 to 1 and whether it is going out, for the editor's
    bars;
  - `momentOf`: the moment the evaluator draws.
- Starting a clip that plays starts it from its start, on top, from the weight it has, so it does not jump.
- A `once` clip's fade is never more than half its length. Clips deleted from the document, or that are no longer
  puppet clips, leave.
- `evaluate` and `paramsAt` take `layers` (`{ clip, t, weight }`, bottom first) besides one clip at `t`. Each layer
  goes over what is below by its weight; a param goes from the app's value toward what each layer keys. One clip at
  `t` is one layer at weight 1, so nothing else changed.
- `fade` is on clips in the schema (default 0.2, `FADE` in `live.js`, tied by a test).
- Tests: `tests/live.test.js`.

**Steps 2 and 3, the runtime and ▶ Live (2026-12-16):**
- **The runtime** (`createPlayer`): `play` stacks puppet clips through `live.js`, with one frame each time the page
  paints while something plays. `stop(id)` lets a clip go out with its fade, and `stop()` stops them all. A scene
  still plays alone. `show` is one still moment. Tested with stand-in frames in `tests/runtime.test.js`.
- **▶ Live in the editor:** it is a pad of buttons, and the open clip closes when it turns on.
  - A click on a clip starts it on top; on a loop that plays, it stops it.
  - A row that plays fills a bar along its bottom, as far as the clip has gone in its length. The bar fades with
    the clip's weight, and the name is in the accent color.
  - «■ Stop all» appears in Live.
  - The params blend over the clips, as before. Leaving Live stops everything.
  - The state is in `state.js`: `liveClick`, `liveStopAll`, `liveTick`, `livePlaying`. The frames are in
    `puppetPanels.js`.
- **Tried on `demo_puppet`:**
  - `idle`, `talk` and `wave` played together (talking, waving and swaying);
  - `blink` went on top;
  - «Stop all» faded them out, and the bars and the button went off.

**Step 4, the AI (2026-12-16):**
- `aia clip <doc> <clip> --fade s` sets a puppet clip's fade (refused on a scene or a pose). The clip's line says its
  fade. The editor has the same field, Fade, in the timeline's bar of a puppet clip.
- `aia render <doc> --live "0 play idle; 0.5 play talk; 1 set look=1,0; 2 stop talk" --times …` (or `--at t`) plays
  the script through `live.js` from 0, as an app would. The steps are `play <clip>`, `stop [<clip>]` (none: all) and
  `set p=v,…`; they go in time order. The answer says, for each frame, what plays and its weight (`talk 50 % going
  out`) and the params. `bounds` takes `--live` with `--at` too, and so does the MCP's render tool (`live`).
- Each step is checked: a scene, a pose, a missing clip or param, an unknown verb, no time, no moments, `--clip` with
  it.
- `aia guide animation` has a Live section: what stacks, fades, params and the script.
- Tests: `tests/animation.test.js` (the last test).

**Step 5, the manifest (2026-12-16):**
- `manifestOf(doc)` (`src/core/manifest.js`) gives `{ params, clips }`, and both ways show this one function:
  `aia manifest <doc>` (as JSON, naming what has no description) and `player.manifest()` in the runtime.
- Each param has its id, kind and range (`min`/`max`, `options`, or a pad's `places`), rest, description and its
  poses with where they are (`{ at, pose }`).
- Each puppet clip has its id, description, duration, loop, fade and the params it keys.
- Scenes and poses are left out: an app plays neither.
- `aia guide animation` says to describe every param and clip, since that is how the app's AI chooses.
- Tests: `tests/animation.test.js` and `tests/runtime.test.js`.

**Along the way:** `aia key` takes camelCase properties (`lip.fillOpacity=0.5`, `face.scaleX=1.2`), which its words
refused before.

**Closed (2026-12-16)**, after the architecture review, an audit and an AI test (`docs/ai-tests/2026-12-16-live.md`).
What was fixed:
- **A switch, visible or an enum param under a clip coming in or going out** (under half its weight) shows what is
  below, a pose included. Before, the setup showed for a moment.
- **The runtime:**
  - `stop(id)` of a clip that is not the scene no longer stops the scene;
  - a scene clears what played live, since it plays alone;
  - its frames are capped at `FRAME_MAX` (0.1 s, in `live.js`), as the editor's are, so after a pause it goes on
    instead of jumping.
- **Times:** a `--live` step at 0.5 seen at 0.7 is 0.2 s in, not 0.1999…, so a key at 0.2 shows.
- **The answers:**
  - each clip that plays says if it is coming in, and where it is in its length (`talk 50 % coming in (0.1/1.6 s)`);
  - `aia clip --fade` says when a once clip's fade is cut to half its length;
  - the manifest gives the fade a clip plays with, and what each clip `animates` besides params.
- **The editor:** an empty Fade field is not saved as 0.
- **Cleanup:**
  - `isPuppet` (was `keysParams`) is the one test for a puppet clip;
  - a loop's progress comes from `localTime`;
  - `clear(live)` instead of emptying the list from outside;
  - the moments of `render`/`bounds` (flags, the `--live` script, the answers) moved to `server/aia/moment.js`;
  - `short`, `said` and `timeFlag` moved to `common.js`.
- **The guide:** what is not a number changes at half the fade (an enum like a viseme cuts), and playing a clip that
  plays starts it again.
- **Left as they are:** `state.js` (about 800 lines) and `renderTimeline` (about 300) keep growing; split them when a
  part touches them again.

### 17. Purpose and export: the live character leads; `.aia` as one JSON, video with ffmpeg (2026-12-17)

Open topics 1 and 6, debated with the user to unblock part 7. Decided:

- **Purpose (topic 1):** the live character in apps leads the design: the runtime and the manifest are the contract
  each part must play in (decision 5). Animate scenes are the second use: they tell something from start to finish
  and go out as video, sampled by the same evaluator. When the two pull apart, the live character wins.
- **The `.aia` file (topic 6):** what an app loads to have the character.
  - One JSON file, with the images inside as data URLs (base64), so the runtime loads it with one `fetch` and nothing
    else. Images weigh about a third more; that is accepted.
  - It holds the document as it plays: no history, nothing only the editor uses.
  - The manifest is not inside: the runtime computes it (`player.manifest()`), so there is one source.
  - The runtime for apps goes out with it as one script with no dependencies, as `aia export --format html` already
    bundles it.
- **Video:** mp4, webm and gif with ffmpeg inside the app (an npm package with its binary), so the editor and
  `aia export` make the same file (editor ↔ AI parity). The app grows by about 70 MB; accepted. A scene is sampled
  at a frame rate the export says (30 fps, a gif 15; the document keeps none) through the same evaluator and drawn with the same renderer as `aia render`.
  - To check when it is built: the ffmpeg binary's license (the usual builds are GPL), so the installer carries what
    it requires.
- **Later, not in this part:** Lottie (bones and blended poses baked frame by frame: a lot of work for little next to
  the runtime and video), `auto` clips (a blink now and then) and gestures.
- **What part 7 brings, in steps** (each step decided in detail when it starts):
  1. **`.aia` and the runtime for apps:** `aia export --format aia`, the runtime as one script, loading a `.aia` in
     the runtime; the editor's Export does the same. Tests in the runtime contract.
  2. **Video:** `aia export --format mp4|webm|gif` of a scene (fps, size, background); the editor's Export does the
     same.
  3. Closing: the reviews and an AI test (an app that loads the `.aia` and drives it from the manifest).

**Step 1, `.aia` and the runtime for apps (2026-12-17):**
- `src/core/aiaFile.js`: `aiaFileOf(doc, assets)` writes the file and `readAiaFile(value)` checks it.
  - The file is `{ format: "aia", version: 1, document, assets }`. The assets are data URLs; the editor's `locked`
    is left out.
  - A file that is not a `.aia`, has no document or is newer than the runtime is refused, saying why.
- `aia export <doc> --format aia` writes `<doc>.aia`, and `--format runtime` writes `aia-runtime.js`: the bundled
  runtime with how to use it at its top. Both are for the whole document, without ids. The editor's Export has the
  same two formats (`.aia`, Runtime), through the same `exportFile`.
- The runtime: `openAia(svg, file)` takes a file already read and `loadAia(svg, url)` fetches one. In the bundled
  script they are `aiaRuntime.open` and `aiaRuntime.load`, besides `createPlayer`.
- The MCP saves a file over 50 KB to the temp folder and says the path, instead of reading it back as text (the
  runtime is 227 KB).
- `aia guide animation` says how to put the character in an app.
- Tests: `tests/runtime.test.js` (a `.aia` plays as its document, from the module and the bundled script with a stand-in
  `fetch`), `tests/aia.test.js` and `tests/images.test.js` (the pictures go inside, `locked` stays out).
- Tried: a page with `aia-runtime.js` and `demo_puppet.aia`, served over http. It loaded, talked, waved and blinked
  stacked, with a mood and a look set, and read the manifest.
- **Export in the editor, one view divided by mode (asked by the user):** in Puppet and Animate the Inspector is
  short under Clips, Poses, Parameters and the timeline, so Export was hard to find, and having to switch modes to
  reach a mode's export would confuse. The menu has **Export…** (☰), one dialog with a part for each mode, the
  current one marked:
  - **Design:** the drawing or what is selected, as PNG (scale), SVG or JSON, with their options.
  - **Animate:** HTML, the page that plays the document (video comes in step 2).
  - **Puppet:** `.aia` and Runtime, with a note that an app needs both.

  The Inspector keeps Design's part at its end, in Design only.
  - Each part sits between lines, with its title, a word on what it is for, and «This mode» on the current one
    (tinted).
  - **A preview of the image** (asked by the user, as Rive's), in the modal and the Inspector. It is the server's SVG
    of the export, fitted to the box (a small part shows big and sharp), over a checkerboard where it is clear, with
    the size it will have (px at the scale, or units for SVG). It follows the document a moment after each change.
  - The rows are aligned (a label, then its control), as the Inspector's.
  - **The Document JSON panel is gone** (the user does not use it for now; `aia show` and Export → JSON give the same).

**Step 2, video (2026-12-18):** `server/video.js`.
- **ffmpeg:** the `ffmpeg-static` package (5.3.0, an ffmpeg 6.1.1 build from gyan.dev, about 80 MB), run as its own
  program. aia-studio stays MIT.
  - The binary is **GPL-3.0**. The package carries `ffmpeg.exe.LICENSE` (the GPL) and `ffmpeg.exe.README` (where its
    source is) next to it, and both go into the app with it.
  - `package.json`'s build unpacks it from the asar archive (`asarUnpack`), where it can run; `ffmpegPath()` points at
    the unpacked copy.
  - **For part 8, the installer:** say in its license screen or an about box that ffmpeg is included under the GPL,
    with those two files.
- **Frames:** each frame is the scene at its time, through the same evaluator as the editor and the runtime
  (`evaluate` + `posedDoc`). It is drawn by the same renderer as `aia render` (`toSvg` + resvg), and resvg's raw
  RGBA pixels are piped to ffmpeg, so no PNG is made per frame.
  - A scene that plays once ends on its last moment: duration × fps + 1 frames. A loop goes once round without
    repeating its first frame.
- **Formats:**
  - **mp4:** H.264, yuv420p (odd sides padded), faststart. It has no clear background, so `--background none` is
    refused.
  - **webm:** VP9 with alpha; it can be clear.
  - **gif:** with its own palette, clear where the drawing is clear, looping.
- **Limits:** fps 1-60, 4000 px a side, 3600 frames.
  - The demo's 4 s `intro` at 800 × 600 takes about 2.7 s as an mp4 (131 KB), 7 s as a webm and 0.8 s as a gif at
    15 fps.
- **`aia export <doc> --format mp4|webm|gif [--clip scene] [--fps n] [--scale n] [--background none]`.**
  - The scene is needed only when there are several; puppet clips and poses are refused, saying what they are.
  - fps is 30 by default, 15 for a gif.
  - It films the whole artboard, so ids are refused.
  - The answer says the scene, its length, frames, fps and size.
  - The API takes `clip` and `fps` as well. Over MCP, a binary file is always saved to the temp folder, and the path
    is said.
- **The editor:** Export's Animate part has Scene, Format (MP4, WebM, GIF), Frame rate, Scale and Background.
  - The scene is the one open in the timeline, or the first. Background is offered for WebM and GIF only.
  - Before filming, it says the length, frames and size; then Export. The HTML page stays under it.
- The Animate tab's title and the clip help no longer promise Lottie or SVG: scenes go out as video (Lottie is later).

**Step 3, closing part 7 (2026-12-18):** the three reviews ran (architecture, auditor, and an AI test,
`docs/ai-tests/2026-12-18-export.md`: a face with a param and two described puppet
clips, its `.aia`, the runtime and a page driven only by `player.manifest()`, an mp4 and a gif, all by command).
Fixed:
- **Filming could take the whole process down** (the CLI, the MCP server, the editor's server). A frame that failed
  to draw (a scale that makes it 0 px) left ffmpeg's end unheard, and Node ends on that. Now:
  - its end is always heard;
  - a full pipe waits for room or for ffmpeg's end, whichever comes first;
  - ffmpeg is stopped if it still runs;
  - a video under 2 px is refused.
- **The frames' size is the drawn one.** resvg rounds a height ending in .5 its own way, so at 1.3× of 800 × 605 each
  frame came one row short and the video slid. The size ffmpeg is told is now the first frame's; a frame of another
  size is an error.
- **One source for what a scene is as a video:** `src/core/film.js` holds `scenesOf`, `artboardOf`, `frameTimes`,
  `filmSize` and `DEFAULT_FPS`. The server (`videoPlan`) and the editor's Export use it, so the frames and size said
  before filming are the file's. The editor's state and timeline list scenes with it too.
  - A pingpong scene is filmed there and back (2 × its length, without its start again).
  - A gif loops forever, as gifs do; a scene that plays once ends each round on its last frame.
- **A gif is 15 fps from the editor too:** the editor keeps a frame rate for each format, starting at the same
  defaults as `aia export`.
- **The Export dialog follows the document:** Animate's part (scenes, length, frames) refreshes a moment after a
  change, as the previews do, but not while filming. The scene picked is kept for next time (`lastScene`). A preview
  no longer on screen lets go of its image URL. Kept choices are checked one by one (a value that is not offered is
  the default).
- **`aia export` refuses flags its format does not take** instead of ignoring them (`--clip` on a png, `--param` on
  an mp4). `--at`, `--times`, `--param` point to `aia render … --clip c --at t --out file.png` for a still moment.
  The editor sends each format only its own options.
  - The CLI's `--out` refuses a name whose extension is not the file's (a gif named `.mp4`).
- **The html page plays a scene:** it said it played the document but showed the setup still.
  - It carries the `.aia` (`aiaRuntime.open`), not the raw document.
  - It plays the scene `--clip` names (or the first) over and over; one that plays once starts again a second after
    its end.
  - Its player is `window.player`, for the rest.
- **The runtime's `set` (and `show`'s params) refuse what they cannot set**, as `play` does:
  - a name that is not a param;
  - a number for an enum, or anything but one of its options;
  - text for a fader;
  - anything but `{ x, y }` for a pad.

  A number out of range is still kept in it (`setError` in `src/core/live.js`).
- **`readAiaFile`** tells an invalid version (0, -1, 1.5, "1") from a newer one.
- **README** brought up to date (what is built, the editor, the FFmpeg license note).

Left as they are, for later:
- The schema could mark editor-only properties instead of `EDITOR_ONLY` in `aiaFile.js` (one property today).
- The Design preview asks the server for an SVG a moment after each change. That gives the same pixels as the export,
  at the cost of sending the pictures each time; drawing it in the browser would need `frameOf` in core.
- The other `meta.width ?? 800` places move to `artboardOf` when they are touched.
- The manifest lists params and puppet clips, not scenes (it is the live character's contract). A scene still plays
  with `player.play`.
- `ffmpeg-static` downloads the binary for the system where `npm install` runs. Each installer is built on its own
  system (part 8).

### 18. Release: Windows first, no signing, a notice for updates; `rebuild` becomes `main` (2026-12-18)

The choices of part 8, debated with the user before building. Decided:

- **Platforms:** Windows only for now. The config also gets a macOS target (a `.dmg`, built on a Mac, unsigned), so
  that a Mac can make it later. It is not tried until then.
  - It works on a Mac because `ffmpeg-static` fetches the binary of the system where `npm install` runs, and Connect AI
    already knows Claude Desktop's config path on macOS.
  - iOS (iPhone, iPad) is out: Electron makes desktop apps only.
- **Signing:** none for now. Windows SmartScreen warns on the first run ("More info → Run anyway"), and the README
  says so.
  - Later options: an OV certificate, Azure Trusted Signing or SignPath.
- **Installer:** stays one-click and per user. The FFmpeg (GPL) notice goes in an About / Licenses entry of the ☰
  menu, together with the app's version.
- **Updates:** a notice only. On start the app asks GitHub for its latest release. If there is a newer version, a
  notice offers a link to download the installer, and the user installs it by hand. Nothing downloads or installs by
  itself. No `electron-updater`, and the unused `app-update.yml` goes.
  - It needs the repo to be public. If it is not, or there is no network, the app says nothing.
- **The `aia` CLI on the PATH:** no. AIs use the MCP, which Connect AI sets up. The CLI stays for development, from
  the repo.
- **Documents of v1:** v1 installed with the same app id and used the same folder (`%APPDATA%\aia-studio\documents`),
  so a v1 user upgrading would see documents this version cannot read. When the installed app starts, it moves each
  v1 document (a `document.json` with `format` and no `aia` field) to a `documents-v1` folder next to it. It logs
  that in `main.log` and tells the user once. Nothing is deleted.
- **Version and branch:** the first release is **0.8.0**; 1.0.0 waits until the installed app is tried. `rebuild`
  replaces `main` now. It is merged with `-s ours`, so `main` moves forward to `rebuild` without a force push, and
  v1's history stays reachable. The tag `v1-final` was already there. From here on, work goes on `main`.
  - Releases go on GitHub Releases, with the installer built by `npm run dist:win`.
- **What part 8 brings, in steps:**
  1. **The v1 documents** move to `documents-v1` on start, with tests.
  2. **About / Licenses and the update notice:** the ☰ entry shows the version, the licenses and the FFmpeg note; the
     update check runs on start.
  3. **The build config:** version 0.8.0, the mac target, `app-update.yml` gone, and a README "Install" section
     (the SmartScreen warning, where the documents live).
  4. **Closing:** build the installer and try the packaged app by hand:
     - install it;
     - Connect AI with Claude Desktop: the entry points at the exe, the tools are seen, the MCP dot turns on;
     - render, `.aia` and mp4 from the packaged MCP;
     - the "Other AI" JSON;
     - reinstall over it, then uninstall: the documents stay.

     Then the reviews, and the first GitHub release.

**Step 1, the v1 documents (2026-12-18):**
- `moveV1Documents(documents, target)` in `server/folder.js` moves each document folder whose `document.json` has
  `format` and no `aia` field, whole (history and assets too), to `documents-v1`. A name already taken there gets
  `_2`, `_3`…
  - It moves nothing else: a current document, a broken file, a folder without `document.json`.
  - A folder that cannot be read or moved stays where it is.
- `electron/main.js` calls it on start, only when packaged. It logs what moved to `main.log` and shows a message box
  once the window is ready. With nothing left to move after the first start, the message shows once.
- Tests in `tests/folder.test.js`. Tried in the packaged app in step 4 (from source it does not run).

**Step 2, About / Licenses and the update notice (2026-12-18):**
- **About aia-studio…**, last in the ☰ menu (`src/editor/about.js`, `#about-dialog`). It shows:
  - the version, from `/api/status`;
  - the documents folder;
  - the licenses: MIT for aia-studio, then FFmpeg's GPL v3 with where its license and source note are inside the
    installed app (`resources\app.asar.unpacked\node_modules\ffmpeg-static`), then the libraries;
  - links to Releases and the source.
- **The update check:** `server/update.js` and `GET /api/update` → `{ current, latest?, url? }`.
  - It asks GitHub's latest release once per run, with an 8 s limit. Drafts, pre-releases and tags that are not
    `x.y.z` count as nothing newer.
  - The link is the release page only when it is under the repo's releases; otherwise the releases list.
  - Any failure (no network, no releases yet, a refusal) means nothing newer.
  - Only the installed app asks: `startServer({ updates: app.isPackaged })`. In development the route only says the
    current version.
- **The notice:** when there is a newer release, a link at the right of the tabs row ("Version 0.9.0 is out") opens
  its page in the browser.
- The repo is public, so the check works without a token. It has no releases yet, so for now the answer is "nothing
  newer".
- Tests in `tests/update.test.js` and `tests/server.test.js`. The dialog and the link were tried in the editor.

**Step 3, the build config (2026-12-18):**
- **Version 0.8.0**, in `package.json` and the lockfile.
- **`"publish": null`:** electron-builder took the `repository` field as a GitHub publish target and wrote
  `app-update.yml` (and `latest.yml`) for an auto-updater we do not use. Without it they are gone. Checked with
  `electron-builder --win --dir`: the resources hold `app.asar` and the unpacked ffmpeg with its LICENSE and README.
- **The mac target:** `npm run dist:mac` builds a `.dmg` with no signing (`identity: null`) for the Mac's own
  architecture. That has to be the Mac's own, because `ffmpeg-static` fetches the binary of the system where
  `npm install` ran. Not tried.
- **README "Install":**
  - the download, the SmartScreen warning;
  - where the documents live and that they stay across a reinstall or an uninstall;
  - `documents-v1`, Connect AI, the update link, About;
  - the mac build's state.

## Open topics

1. ~~**Purpose and priority**~~: decided in decision 17 (the live character leads; scenes go out as video).
2. ~~**Document model**~~: decided. Drawing: decision 10; bones and binding: decision 13; poses, clips and params:
   decisions 14 and 15.
3. **The command language itself:** which commands, their syntax, what replaces the sugars inside `set`. A first cut
   is decision 9; the high-level commands are still open.
4. **Guide and craft recipes:** guide split by topic (`aia guide <topic>`), and the craft recipes (drawing from a
   reference, rig order, 3/4 view, clip recipes, walk cycle without sliding, how to review, AIs without vision).
5. **Editor structure.**
6. ~~**Runtime and export as a contract**~~: decided in decision 17 (`.aia` as one JSON, video with ffmpeg; Lottie
   later).
7. **An AI-ready character: what comes with the `.aia` and what each app has to write** (to debate after the
   release; it does not block part 8). It came from a trial on 2026-12-18. A mascot, Pip, was built with `aia`
   commands only: 6 mouth shapes as a `viseme` enum, plus `mood`, a `look` pad, `head_turn`, and the `idle`, `blink`,
   `wave` and `talk` clips. It was exported as `.aia` and driven from a Claude artifact that asks Claude with the
   viewer's session and speaks with TTS.
   - **What worked:** the contract holds. Claude read the manifest and drove Pip with no code written for Pip. The
     files are light: the `.aia` is 22 KB and the runtime 229 KB.
   - **The cost:** drawing by commands was the heavy part. It took a batch of 58 operations and about a dozen fixes
     and renders, and the result looks geometric. Each `mood` pose touches brows, lids, smile and cheeks.
   - **What the page had to add:** about 200 lines, almost none specific to Pip:
     - a blink timer;
     - gliding params, because `set()` jumps;
     - lip sync from the text (letters to visemes at a pace in letters per second);
     - the prompt built from the manifest;
     - the list of clips that belong to the page (`idle`, `blink`, `talk`) and not to the AI.
   - **The gap with decision 17:** being "AI-ready" rests on conventions aia-studio does not know: that `viseme`
     is the mouth, that `idle` is the base loop, that `blink` fires by itself. Every app would write the same glue
     again. The manifest does not say what a param means (`mood: 0–1` does not say that 0 is sad), and the editor
     does not tell a maker what a character still lacks.
   - **Candidates to debate:**
     - `auto` clips that the runtime fires by itself (already "later" in decision 17);
     - `set()` with a duration and easing;
     - a role and a description per param in the manifest (`role: "viseme"`, "0 sad, 1 happy");
     - `player.speak(text)` in the runtime, mapping text to visemes;
     - a check in the editor and in `aia` ("ready for AI: missing X");
     - better drawing by commands, or a guide recipe for characters (topic 4).
   - **The trial's files** are outside the repo: the page, `pip.aia` and `build-pip.mjs`, published as the private
     artifact "Habla con el personaje". The document is `documents/prueba_pip`.

## Build plan

Agreed on 2026-11-16 (decisions 4 and 5). Each part is closed with `npm test` + `npm run typecheck`, an AI test
(an AI with only the CLI or the MCP does the part's tasks; results in `docs/ai-tests/`) and an audit. A part does
not start while the open topics it depends on are undecided. «From v1» names the files on `main` the part draws on:
*keep* = brought nearly as is, *rewrite* = the idea kept, the code written clean.

| Part | What | From v1 | Depends on |
| --- | --- | --- | --- |
| 1 ✅ | **Base** | `electron/main.js`, `server/folder.js`, `server/app.js` (rewrite) | — |
| 2 ✅ | **Thin slice, end to end**, with simple shapes (rect, ellipse, path, group, styles): document, schema, operations, store with history and undo by origin, live notices, SVG/PNG render, a minimal runtime, the `aia` CLI with `help` and `guide <topic>`, the thin MCP (`aia(command)` + `render`) | keep: `geometry`, `curves`, `paths`, `render/svg`, `server/png`, `server/events`; rewrite: `document`, `schema`, `operations` (no sugars inside `set`), `server/store`, `guide` | topics 2 (the basics) and 3 |
| 3 (mostly) | **Editor base**: canvas, Layers, an inspector generated from the schema, selection and transform, a console with the `aia` commands (built in the Design mode steps; the console is still missing) | rewrite: `editor/state`, `canvas`, `layers`, `inspector`, `transform` (small files, no global state) | topic 5 |
| 4 | **Drawing**: one drawing model (paths with named, shared and followed points: decisions 6 and 8, no mesh), Create Shape for regions (shapes with holes), the stroke of stretches | the idea of v1's `regions` (painting between lines); written new on `core/points`, `core/weld`; editor drawing tools | topic 2 (its drawing part) |
| 5 ✅ | **Skeleton and binding** (closed 2026-12-01: two AI tests, the core and editor audits, the architecture review; still by `aia ops`: open lines) | rewrite: `core/skeleton`, `bindPoints`; `editor/bones` | topic 2 |
| 6 ✅ | **Animation**: poses and clips, params and drivers, the timeline (decision 14, in 5 steps; closed 2026-12-03; the live layer: decision 16, closed 2026-12-16) | rewrite: `core/animation`, `blend`, `poseValues`; `editor/timeline`, `poses`, `parameters` | topic 2 (decided) |
| 7 ✅ | **Runtime and export**: `.aia` + the JS runtime for apps, and video (decision 17, in 3 steps; closed 2026-12-18). The live layer and the manifest are done: decision 16. Later: Lottie, `auto` clips and gestures (v1's decision-animacion §9) | rewrite: the export | topic 6 (decided: decision 17) |
| 8 | **Connect your AI and release**: Claude Desktop setup, installer, signing (Connect AI is done: decision 11, `server/connect.js`, `editor/connectAi.js`; still to check in the packaged app, where the MCP server runs from inside `app.asar`) | keep: `server/aiClients`, `mcpStatus`, `aiRoutes`; `editor/connectAi` | — |
| End ✅ | `rebuild` replaces `main`; the old code stays in the tag `v1-final` (done 2026-12-18, before part 8: decision 18) | — | — |

Not brought over: the `painted` type and the coexisting drawing models, the 46 KB guide (replaced by
`aia guide <topic>`), the 20 MCP tools (replaced by `aia(command)` + `render`), the `.claude/agents/` written for
them (rewritten for the `aia` commands: `architecture`, `auditor`, `ai-tester`).

The craft recipes (topic 4; draft in `docs/v1/plan.md`, «Pendiente: guía de oficio») go into the guide topic of the
part they belong to: drawing from a reference in 4, rig order in 5, clips and the walk cycle in 6.

**Part 1, the base (2026-11-16):** the Electron shell (single instance, a window, external links open outside, a
stable local port), the documents folder (`--documents`, `AIA_DOCUMENTS`, the repo's `documents/` from source,
`%APPDATA%\aia-studio\documents` installed), a local server on `127.0.0.1` that refuses foreign `Host` and `Origin`
(shared with the Vite dev server), an empty editor page, tests, typecheck and the Windows installer config. No
document model, operations, `aia` commands, CLI or MCP yet.

**Trying Design mode, step 1 (2026-11-16):** the top bar (☰ menu: New, Open, Project Settings, Close tab, Delete;
the logo; the document tabs; undo and redo; the Design mode), the Layers panel (vector and group layers: add above
the selection or inside a group, rename with F2 or a double click, hide, lock, delete, drag to reorder or into a
group), the artboard on the canvas and the Document JSON panel. Under it, the start of part 2: the schema
(`schema/*.json`: `meta`, `layer`, `vector`, `group`), the document (a flat list in tree order, only non-default
values stored), the operations (`create`, `set`, `delete`, `move`, `rename`; atomic batches with their inverse) and
the store (`document.json` + `history.jsonl`, undo and redo per origin).

**Trying Design mode, step 2 (2026-11-16):** parts inside a vector layer (`rect`, `ellipse` and `path`, from the
abstract `part`: fill, stroke, strokeWidth, visible; coordinates are the layer's), shown inside their layer in
Layers. Tools: Select (V: pick a part, drag to move; empty space goes back to its layer), Rectangle (R) and Ellipse
(E) (drag; Shift for a square or circle), Pen (P: corners and curves; the first point closes, Enter ends a line).
New parts go into the active vector layer, or a new one. `src/core/draw.js` draws a document as SVG without the DOM
(the canvas uses it; previews and the runtime will).

**Trying Design mode, step 3 (2026-11-16):** the tools sit in groups with a menu, as in v1 (Transform: Select; Draw:
Rectangle, Ellipse, Pen), and an options bar shows what is selected with its name, editable, as in Moho. Select now
does what was missing: scale with handles (Shift keeps proportions, Alt from the center), rotate with a knob (Shift:
15° steps; `rect` and `ellipse` gained `rotation`, a path turns its vertices), several parts at once (Shift+click,
also in Layers, or a marquee), and copies (Ctrl+D, Ctrl+C / Ctrl+V into the active layer, Alt+drag), plus nudging with
the arrow keys. `src/core/geometry.js` holds the math (matrices, outlines, bounds, `transformPart`) so the `aia`
commands can transform parts exactly as the editor does.

**Trying Design mode, step 4 (2026-11-16):** every shape is a path (decision 8): `rect` and `ellipse` left the
schema and the Rectangle and Ellipse tools draw paths. The Draw group starts with the Pen. The Transform group adds
Move (M), Scale (S) and Rotate (T), which do one thing by dragging anywhere, besides Select (V), which does it all.
A second click on the picked part edits the points of every part of its layer, as in Moho (drag points of
several parts at once, bend curves with their knobs, Alt+click for corner ↔
curve, Del, a marquee over points, Esc). Layers lists only layers: a part is named in the options bar and its layer is
highlighted. After drawing, a small box asks for the new part's name (optional), and a new layer opens its name for
editing.

**Trying Design mode, step 5 (2026-11-16):** the bar follows the columns of the panels (the tools over Layers, the
selection from where the canvas starts, undo, redo and the mode over the right panel). The options bar shows buttons
instead of instructions: Edit points, and while editing, Curve / Corner, Delete and Done. The Inspector is on: the
properties of the selection built from the schema (each with its `help` as a tooltip), the document's own when
nothing is selected, and what several parts share (mixed values show empty; a change applies to all, in one batch).

**Trying Design mode, step 6 (2026-11-16):**
- **Origin:** layers and parts have `originX` / `originY` (null = the center of the box), the point they rotate and
  scale around. It shows as a crosshair that can be dragged (double-click: back to the center) and in the Inspector.
  It moves along with its part. With a vector layer selected, the Transform tools transform all its content around
  the layer's origin. (A layer still has no transform of its own: its content's vertices change. A non-destructive
  layer transform, as Moho's Transform Layer, came in step 11.)
- **Colors:** fill and stroke are swatches; a click opens a popover (palette, the system picker, a hex field, None).
  The stroke's width sits on the same row, and colors and numbers show live on the canvas while they change.
- **Auto fill and auto stroke:** with the Pen, Rectangle or Ellipse, the bar and the Inspector («New shapes») set the
  fill and stroke new shapes get (None turns it off; an open line never gets a fill). Kept per person in the browser.
- **Weld:** in point editing, the Weld button joins two picked open ends (the ends of one line close it; the ends of
  two lines make one, the other part is deleted), and Auto weld does it when an open end is dropped on another.
  `closeOutline` and `joinOutlines` in `src/core/geometry.js`.

**Trying Design mode, step 7 (2026-11-16):** ghost outlines. A part that draws nothing (hidden, or with neither
fill nor stroke) shows on the canvas as a thin dashed outline in its place, fainter when hidden, so it can be found,
picked (inside it, or near the line of an open one), transformed and edited point by point. Only with the Transform
tools and in point editing, never with the drawing tools, and never in `drawDocument`'s output (previews, the
runtime and the export draw only what is visible). A hidden layer hides its parts completely. Tab / Shift+Tab pick
the next or previous part of the active layer, hidden ones included.

**Trying Design mode, step 8 (2026-11-16):** named points, shared points (welding) and point groups, as decision 6
foresaw. Agreed with the user:
- **Named points:** a vertex may have a `name`, unique in its part (`{ x, y, name: "chin" }`), called `jaw.chin`
  elsewhere. A picked point is named in the options bar. Points that need a name to be referred to (welded or
  grouped) get one at once, the part's id and a number (`jaw_1`), and can be renamed; shared points and groups
  follow the new name.
- **Shared points:** a vertex may share a named point of another part of the same layer instead of having x, y:
  `{ ref: "jaw.chin", in?, out? }` sits where `jaw.chin` is (its handles are its own). The core resolves it
  (`resolveDoc` in `src/core/points.js`) for drawing, the runtime and the editor. Renaming a part renames the
  references; a batch that leaves a reference or a group member without its point is refused, with a message.
- **In the editor**, a moved shared vertex moves the point it shares (the same point), and deleting a shared point or
  its part leaves the vertices that shared it where they were, as points of their own (`settleOps`: the editor's
  batches are settled before they are saved, so the AI's operations stay plain).
- **Weld:** dropping a point on a point of another part (Auto weld, or the Weld button with two picked points) makes
  it share that point; dropping it on a line of another part adds a point there and shares it. The two ends of one
  line still close it. **Alt** joins two open ends of two lines into one line (the weld of step 6). Shared points
  show round; **Unweld** makes the picked ones separate points again.
- **Add points:** in point editing, a click on the line of an outline adds a point there without changing its shape
  (Moho's Add Point; drag to move it at once). `nearestOnOutline` and `insertVertex` in `src/core/geometry.js`.
- **Point groups** belong to the vector layer: `groups: { "upper_lid": ["lid.top", "brow.mid"] }`. While editing
  points, the Groups menu picks a group's points, makes a group of the picked points, adds or takes them out, and
  deletes a group (its points stay).

**Trying Design mode, step 9 (2026-11-16):** drawing connected to what is already there, as in Moho. With the Pen,
the points of the active layer show as small dots, and with Auto weld on (its switch is in the Pen's bar too), a
click on one of them, or on a line of the layer, welds the new vertex there: it shares that point (named at once if
it had no name; on a line, a point is added first). There is no need to finish the drawing and weld in point editing
afterwards. A green ring shows where a weld will happen, both while drawing with the Pen and while dragging a point
in point editing.

The Pen then became Moho's Add Point (the user's choice): press and drag, and the new point follows the pointer
until it is released (before, a click put a point and a drag pulled curve handles, as in Illustrator). Pressing on
an open end of a line of the layer continues that line (an accent ring shows it); anywhere else starts a new line of
two points. Points come out smooth, an automatic curve through their neighbors; the Sharp corners switch, or Alt,
makes corners. Released on the other end of the same line, it closes into a shape with the auto fill. Each stretch is
saved when released (one undo step), so there is no Enter to finish and no outline left half done.

**Trying Design mode, step 10 (2026-11-16): shared curves.** Shared points kept two parts together at their
points, but each part had its own curve between them, so a fill under a line did not follow it when the line was
curved. Now a stretch of an outline can follow another part's outline (decision 6, «what v1's `loops` did»):
`{ "ref": "jaw.ear_l", "follow": "jaw" }, { "ref": "jaw.ear_r" }` draws from `ear_l` to `ear_r` along `jaw`, through
its points and curves in between. Both ends share points of the part followed; on a closed part it goes the short
way, and `"way": "long"` the other. The JSON stays short (jaw's points are not copied): the core expands it when
drawing (`resolveDoc` and `followStretch` in `src/core/points.js`), and bounds and the editor's outlines use the
expanded outline. Renaming the followed part follows; a batch that breaks a stretch is refused; in the editor,
deleting the followed part leaves a plain stretch. In point editing, the **Follow** button makes the stretch between
two picked neighbor points follow the part they share points with (Alt+click: the long way), and **Unfollow** undoes
it. The Fill tool will make these by itself.

**Step 15 (2026-11-17): editor touches asked by the user.** The Pen was tried asking for a new line's name, and it got in the
way after every stretch, so it does not ask: a line keeps its given name (`line_1`…) until it is renamed (F2).
Ctrl+X cuts the picked parts (copy and delete in one step), so Ctrl+V moves them into the active layer, or another one
picked before pasting. The undo and redo buttons left the bar (Ctrl+Z, Ctrl+Shift+Z). The Inspector has a Flip row
(horizontal, vertical) for the selected parts, across the middle of their box, or for a selected layer, through its
own transform; while editing points it flips the picked points instead. Colors: the popover's first chip is None (a
crossed-out square) and an Opacity slider sets the part's new `fillOpacity` / `strokeOpacity` (0 to 1; also
`--fill-opacity`, `--stroke-opacity` in `aia rect` and `aia ellipse`); any 0-to-1 number, such as an image
layer's opacity, is a slider.

**Step 16 (2026-11-18): curve handles, as in Moho (agreed with the user).** A point remembers whether it is smooth or
broken, read from its handles (`isSmooth` in `src/core/geometry.js`: both handles there, pointing opposite ways; no
new property, so the AI keeps writing `in` / `out`). Dragging a handle of a smooth point turns the other with it
(`alignHandle`); on a broken point each handle moves alone, so a corner made by hand is no longer lost on the next
drag. **Shift** while dragging, the user's choice from Moho, does the opposite while it is held: it breaks a smooth
point, or lines up a broken one (it was Alt before, and the break was forgotten). At a welded point every line that
meets there has its own vertex with its own handles, but only the picked vertex showed them: now picking a welded
point shows the handles of every line on it (the other lines' ones hollow, with a dashed stem), and hovering a handle
lights up the line it bends (and the handle grows a little, in screen pixels, so it keeps its size at any zoom).
The desktop window lost Electron's native menu bar (File, Edit, View, Window) on Windows and Linux: pressing Alt, the
editor's own modifier, showed and hid it. The editor has its own ☰ menu; F12 opens the developer tools when run
from source, and macOS keeps its default menu.
The point editing bar got lighter (asked by the user): the Weld button left, as Auto weld does the same by dropping a
point (and Alt joins two open ends); Auto weld sits next to Unweld; the name fields are narrower. Switches carry an icon (Sharp corners the corner, Auto
weld the weld) and light up in the accent color while on. The fill and stroke swatches, in the bar and the
Inspector, are v1's bean instead of a square: filled with the color, or outlined with it (a faint halo keeps a dark
color visible; None is a dashed bean with a red slash); a click opens the color popover as before.
Point editing without its Delete button (Del does it), and with clicks that pick, asked by the user: a click on a
line or inside a shape of the edited layer picks all its points (Shift adds them or takes them out; a drag moves
them). Adding a point on a line, which a click did before, is now the **Add point** switch in the bar (as Moho's
Add Point, off when the editor starts): while it is on, a click on a line adds a point there and the mark shows where.
Del deletes every picked point in one step; a part left with fewer than 2 goes with them (before, it was refused),
and point editing goes on with a part that stays.

**Step 17 (2026-11-18): moving around the canvas** (asked by the user; before, the artboard was always fitted to the
canvas, with no zoom). As in Moho and every drawing app: the wheel zooms around the pointer (Ctrl+wheel and a
trackpad pinch too), Shift+wheel or a sideways scroll moves the view sideways, and Space+drag or a middle-button drag
moves it with any tool. Ctrl + / Ctrl − step through the zoom levels around the middle, Ctrl+0 fits the artboard,
Ctrl+1 is 100 %, Shift+2 zooms to the selection (to the picked points while editing them). The zoom shows in the
canvas's corner with a menu of the same. The view is not part of the document (the AI never needs it): each
document's is kept in the browser as its scale and the point at the middle of the screen, and a document seen for the
first time, or after Ctrl+0, fits the artboard and follows the window. The math is `src/editor/viewMath.js` (no DOM,
with tests), the events `src/editor/navigate.js`. The Electron window has no native menu (step 16), so these keys
are the editor's, not the window's zoom. The keyboard shortcuts dialog got a View section and up-to-date Points and
Pen rows.

**Review of steps 16 and 17 (2026-11-18)**, by the `auditor` and `architecture` agents, and what was fixed:
- Deleting points is one rule in the core, `deletePointsOps` in `src/core/weld.js`, for Del in the editor and
  `aia delete-point` alike (before, the AI's command refused what the editor did). A refused delete keeps the points
  picked.
- Shift+2 gives room in document units (a quarter of the artboard around a point), so pressing it again changes
  nothing (before, it zoomed in about 9× each time); on a selection that draws nothing it leaves the view alone. A
  deleted document's view is forgotten, and a new document starts fitted even when it takes an old id. The wheel does
  not zoom during a drag (a marquee would lose its frame).
- Handles of a stretch that follows another part are not shown (they do nothing there); only the handle under the
  pointer grows.
- Cleanup: `isLayer` comes from `core/transform.js` everywhere (settle.js left out image layers, so a moved image
  layer did not get its origin fixed), unused `targetPlace` / `pointAtRef` / undo and redo icons and Layers' branches
  for parts removed, the Pen's local `isSmooth` renamed `hasHandles`, `navigate.js` no longer imports `canvas.js`.
- Found for the next stage (not fixed yet): a stretch can follow a part only between points of that part, so a fill
  cannot go on along another line from a junction where the second line only shares the point; the Fill tool needs
  that first. Also: no curve crossings or region search yet, `server/aia.js` (≈950 lines) should be split by topic when `aia fill` comes, and the editor still does a
  few things with no command (flip points, move one handle).

**Performance on big layers (2026-11-18).** Measured in the core with a layer of circles and a fill following each
(as the Fill tool will make): resolving shared points and drawing grow in proportion (1000 shapes, 5500 points: about
8 ms and 13 ms), but `pointsError`, which checks every batch, resolved the whole document once per followed stretch,
so it grew with the square: 0.5 s at 400 shapes, 9 s at 1000. It now resolves once (21 ms at 1000), with a test that
keeps it quick. Still to keep in mind: the editor redraws the whole SVG on each change and while dragging (fine for
hundreds of shapes; with thousands, redraw only what changed), the runtime will need to update only what an animation
changes instead of redrawing each frame (parts 6 and 7), and lookups by id walk the list of objects.

## Next: seeing, measuring and export (agreed 2026-11-25)

**Where it stands (read this first):** the current stage, after part 4 and Connect AI. The aim: any AI, through the
MCP or the CLI, with or without vision, draws with measures instead of guessing; and the person exports what is
selected. Asked by the user after an AI tried the app from Claude Desktop and said it worked blind: the render gave
only its size in px (not the artboard's, so no scale), `--labels` was missing from the MCP's `render`, nothing gave a
part's box or center, and the guide explains the model but not how to draw.
- **Rule: every visual aid has a twin in text.** An AI that sees uses both; one that does not, the text alone.
  Measures go first: plan in numbers, build, check in numbers, and look at the picture for what numbers do not say.
- **What the AI reads is in artboard coordinates** (boxes, answers, the render's rulers), whatever layer transforms
  there are; commands that take a place keep the layer's coordinates (a flag for artboard ones is to decide in step 2).
- **The grid is a view aid, not content:** it is drawn in the render (and later, maybe, in the editor's view), never
  as a layer of the document, so it is not exported, not in Layers and cannot be moved by mistake.
- **Export** is a section at the end of the Inspector, as in Figma, for what is selected (nothing: the document).
  Formats: PNG (scale, transparent or the document's background), SVG, HTML (the player) and the raw JSON (as saved
  or resolved). `.aia`, video and Lottie stay in part 7. `aia export` does the same with ids, and the PNG comes from
  the server (resvg) for both, so the person and the AI get the same pixels.
- **Drawing only a selection or a region** is one function of the core, used by the AI's `render --only` / `--crop`
  and by Export.

Steps, each with its tests, closed as usual:
1. **Core:** the exact box of parts and layers on the artboard (curves by their extremes, through layer transforms),
   and drawing only some objects or a region of the artboard.
2. **The AI sees and measures:** `aia bounds`; `render` with `--grid` (rulers in artboard units in a margin), the
   scale in its answer, `--only` / `--crop` and `--labels` with part names; the MCP's `render` with the same options;
   answers of `rect`, `ellipse`, `move`, `transform`… that say the resulting box.
3. **Export:** the Inspector's section and `aia export <doc> [id…] --format png|svg|html|json`.
4. **The guide** (open topic 4): `aia guide drawing` (the craft: plan in numbers, big to small, symmetry with `copy`,
   names, tracing a reference, one layer per piece that will move), drawing styles to choose from (`aia guide style
   <name>`), and that the AI asks the person which style when they did not say. **Put off (agreed 2026-11-25):** the
   guide is more than drawing. It must also say how to build a character for bones (one group per body region, one
   layer per piece that moves, origins at the joints, pieces that overlap where they meet, `piece_side` names, what
   is in front), with several guides: `aia guide drawing`, `aia guide character`, and skills per kind of character or
   style (a `skills/` folder, each a `SKILL.md` as Anthropic's Agent Skills, maybe a `structure.json` template as
   Moho's Character Wizard, served to every AI by `aia skill`). Nearest tools: Adobe Character Animator (layer names
   that rig by themselves), Cartoon Animator and Moho (character templates), Spine (PSD to skeleton). Bones,
   animation and Puppet do not exist yet (open topic 2), so the guide waits for them; meanwhile the AI works with what
   there is, and the AI tests at the end will show what the guide has to say.
5. **Before and after:** the `ai-tester` draws the same task before and after these steps, with vision and without.

**Step 1, the core (2026-11-25):** `src/core/measure.js`: `outlineBox` is the exact box of an outline through a
matrix (an affine map of a cubic is the cubic of the mapped controls, so the curve is mapped first, then measured at
its vertices and where it turns back; the old `vertexBounds` counts the handles, a little loose on curves);
`artboardBox` gives it for a part (its drawn outline, followed stretches included), a layer (the box of its content)
or an image layer (its picture), all through `worldOf`; `measure(doc, ids?)` lists `{ id, type, box, center, shown }`
(`shown`: it and its layers are visible; hidden content is measured where it would be). Drawing: `drawDocument(doc,
{ only })` draws just some objects, with what is inside them and the layers that hold them, transformed as they are;
`toSvg(doc, { region })` draws a region of the artboard (its viewBox and size). Tests: `tests/measure.test.js`.

**The "before" test (2026-11-25):** two `ai-tester`s with the CLI drew the same front-view face from a task in numbers
(a head 300 × 360 centered on the 800 × 600 artboard; ears, eyes with pupils, nose, mouth and hair placed in
proportions of the head; symmetrical), one looking at its renders and one without vision (reports:
`docs/ai-tests/2026-11-25-face-before-vision.md`, `…-before-blind.md`). Measured afterwards with `measure()`:
- **Both placed every `--box` part exactly** (0 units off; symmetric). With numbers given, placing is arithmetic.
- **The cost was checking:** 49 commands (3 renders) with vision, 63 without; about 25 and 30 of them `aia at`
  probes, point by point, to find edges, and mental math on `show`'s vertices. The renders found nothing to fix:
  the picture added little that numbers did not.
- **The free shape was the weak part:** the hair (a cap written as Bézier handles by hand in `ops`) pokes out of the
  head at its lower corners (7 units with vision, 4 without), and neither could measure its real reach.
- Findings: no command gives a part's drawn box, the gap or overlap of two parts, or checks symmetry; `aia at` has a
  reach its help does not state (≈3 units) and says "element" for a part with its own fill and stroke, which both read
  as not telling fill from stroke; no mirrored copy, so each pair is written twice with reflected numbers.
- **For the "after" test:** the same task, plus one without numbers (proportions said in words, or tracing a
  reference image), since a task in numbers does not test seeing.

**Step 2, the AI sees and measures (2026-11-25):**
- **`aia bounds <doc> [id…]`** (`server/aia/output.js`, on `measure`): each layer and part with its box as
  `x,y,width,height` (what `--box` takes) and its center, on the artboard; indented by layer without ids; a shape's
  part says fill or stroke, a hidden one is marked, and a transformed layer says its parts' vertices are in its own
  coordinates.
- **`aia render`**: the answer says which region of the artboard the image shows and its scale ("1 unit = 9.52 px").
  `--grid [step]` draws lines at multiples of a round step (about 10 over the longer side) or the one given, numbered
  in a 34 px margin on the top and left. `--crop x,y,w,h`, or `--crop eye_l,eye_r` for the region around objects (a
  fifth of their size around them, whole numbers), draws everything there, 800 px wide by default. `--only ids` draws
  just those objects (with what is inside them), framed the same way. `--labels` names each element at its center and
  leaves out the point names the core gave by itself (`head_1`). The image stays within 2000 px both ways.
- **The MCP's `render`** takes `grid` (true or a step), `crop`, `only` and `labels`, as the CLI; its instructions say
  to measure with `bounds`. (Claude Desktop must be restarted to see the new options.)
- **The answers of `rect`, `ellipse`, `copy`, `move`, `transform`, `shape` and `fill`** end with where the result is
  on the artboard (`placedText` in `server/aia/common.js`); drawing into a transformed layer says that `--box` was in
  the layer's coordinates.
- **`aia copy --mirror x`**: the copy flipped across the up-down line at x (the other side of a symmetrical drawing),
  asked by both AIs of the "before" test.
- `aia at`'s help says its reach (2 units plus half the stroke width) and what an element is; `guide start` has a
  "Measure, do not guess" paragraph with `bounds`, `--grid`, `--crop` and `--only`, and `copy --mirror`.
- Not done: a flag for commands to take artboard coordinates in a transformed layer (the answers say where things
  landed; decide after the "after" test). Labels of small parts can cover each other.

**Step 3, Export (2026-11-25):** one function, `exportFile` in `server/export.js`, makes the file for the editor and
the AI. PNG (a scale in px per unit, up to 8000 px), SVG, HTML (the player, whole document only) and JSON (the
objects with what is inside them, as saved, or resolved). With ids, only those objects are drawn, framed around them
with room for half the widest stroke (whole units); `around` draws everything in that frame; `background: false`
leaves it clear. The file is named after the document and the ids (`face-eye_l@2x.png`).
- **Editor:** an **Export section** at the end of the Inspector (`src/editor/exportSection.js`), with a line above
  it and its title in the accent color like the Element and Shape sections, for what is selected (nothing: the
  document): Format, Scale (PNG), Background and «Include what is around» (PNG, SVG), Resolved (JSON), Export (the
  server answers the file through `POST /api/documents/<id>/export`; Electron asks where to save it) and, for JSON,
  Copy. The choices are kept per person in the browser (`aia.export`). It was a panel of its own for a while; the
  user brought it back into the Inspector to leave room for the panels to come.
- **Panels that fold (asked by the user, as Rive's property groups):** each column is a stack of panels (Layers on
  the left, where more panels will go under it later; Inspector and Document JSON on the right), and a click on a
  panel's title (a chevron and its name) folds it to its header, so the others take its room
  (`src/editor/panels.js`; a `section[data-panel]` with a `.panel-toggle` button; folded ones kept in the browser,
  `aia.panels`).
- **Cap / join in one row** (asked by the user): an element's Stroke cap and Stroke join share one row in the
  Inspector, as a shape's do (`capJoinRow`), also with several parts selected, with a faint «/» between the two
  groups of icons.
- **Narrower columns** (asked by the user, for more room to draw): Layers 210 px and the right column 300 px, as in
  v1 (they were 240 and 340); the Inspector's names take 84 px and the cap and join icons 24 px, so a row still fits.
- **AI:** `aia export <doc> [id…] --format png|svg|html|json [--scale n] [--background none] [--context]
  [--resolved]`; the answer says the region of the artboard. Over MCP a PNG comes back as an image. (`--context` and
  not `--around`, which `transform` takes with a place.)

**Step 5, the "after" test (2026-11-27):** four `ai-tester`s with the CLI: the same face as before (with and without
vision) and a task without numbers, a cartoon owl on a branch with its proportions said in words (with and without
vision). Reports: `docs/ai-tests/2026-11-27-face-after-vision.md`, `…-face-after-blind.md`, `…-owl-after-vision.md`,
`…-owl-after-blind.md`.

| | Before (2026-11-25) | After |
| --- | --- | --- |
| Face, vision | 49 commands, 3 renders, ~25 `aia at` probes | 40 commands, 6 renders (grid, crops), 8 probes |
| Face, blind | 63 commands, ~30 probes | 58 commands |
| Face, placing | every `--box` part exact; hair 4–7 units out | the same: exact, hair about 6 out |
| Owl, vision | — | 80 commands, 10 renders (grid, crops), 3 fixes it saw in a render (body not egg-shaped, wings over the belly, tufts like a cat's ears) |
| Owl, blind | — | 126 commands, 37 `aia at` probes to check the egg shape; reads well when rendered |

- **What worked:** `bounds` replaced most probes and mental math; the answers with boxes let the AI check each step;
  `copy --mirror` made symmetry exact in all four; with vision, the grid and the crops were used to judge and fix the
  drawing. Both owls read as asked, the blind one too.
- **What is still missing (candidates for the next commands):**
  - Measuring outlines, not boxes: the gap or overlap of two parts, how far one goes outside another, a part's width
    at a height (all four; the blind owl needed 37 probes for one shape). Something like `aia gap a b` and
    `aia bounds <part> --at-y n`.
  - Free shapes are still Bézier handles by hand: the hair cap "the top of the head" (both faces). Cutting a part with
    another (an intersection) or drawing an arc of an ellipse would do it.
  - Renaming: there is no `aia rename` and `copy` has no `--id`; a mirrored copy keeps the original's point names
    (`wing_l_2` with `wing_l_*` points) and lands on top of the order without saying so (the blind face found its ear
    over the head with `at`).
  - `move` takes one `--to` for several points, so reshaping a body is one command per point.
  - Answers that mislead: a batch that only moves (reorders) an object answers "Nothing changed" (a bug: `changes`
    compares the objects, not their order); `create "branch"` taken says "Operation 2" the AI never wrote and not that
    a layer has that id (ids are shared by layers and parts); `aia at` saying "an element" is read as not telling fill
    from stroke; the sign of `transform --rotate` is not said.
  - Without vision: what covers what is found only by probing; a text description of the picture (`render
    --describe`: what is in front of what, how much of each part shows) was asked for.
  - `--labels` crowds small parts.

**The small fixes of the "after" test (2026-11-27, agreed with the user):**
- **`aia rename <doc> <id> <new id>`** (the `rename` op: what names it follows, and the shapes named after a line);
  the answer says `Renamed: ring → hoop, ring_fill → hoop_fill`. `aia ops` answers renames the same way instead of
  "created … gone …" (`changes` takes the batch).
- **`aia copy --id name,…`** names the copies; in `copyOps` (so the editor's copies too), point names the core gave
  after the original (`ear_l_3`) take the copy's name (`ear_r_3`); names given by hand stay. The answer says the
  copies are on top of their layer.
- **A batch that only reorders** answers `moved in the order: ear_r` (only what the batch moved), not "Nothing
  changed".
- **Ids shared by layers and parts are said plainly:** `rect`/`ellipse` refuse a part named like its layer or like
  something there, before any operation (no "Operation 2" the AI never wrote); the `create` and `rename` ops say
  what has the id ("already taken by a part (layers and parts share one set of ids)").
- `aia at` says "an element (its own fill and stroke, one part)"; `transform`'s help says a positive `--rotate` turns
  clockwise; `guide start` shows `copy --id … --mirror` and `rename`.
Still open from that list: measuring outlines (gap, overlap, width at a height), cutting a part with another,
`move` with one place per point, `render --describe`, and labels on small parts.


**Where it stands (2026-11-19, read this first):** the tool is **Create Shape** (F, the bean), as Moho's: it picks
**points** of a layer's lines (a click, Shift to add or take out, a box, or a click inside a gap for all the points
around it); a checkerboard shows when they close a shape, and Create shape (Enter) makes it. Where lines cross without
a point a ring shows, and a click welds them there. A **shape** is two parts that follow the lines, `<line>_fill` and
`<line>_stroke`, under them, each with its own order; shapes add up (Moho) and are renamed with their line. Shapes
inside a gap that do not touch it are **holes**. The Inspector shows, for one part, its **Element** (own order, fill
and stroke: square swatches) and its **Shape** section (a dropdown, delete, each shape's fill and stroke as beans with
their own order). `aia shape`, `aia fill`, `aia crossings` and `aia order` do the same for the AI. The structure
items of the closing review are done. **Step 3, Hide Edge, caps and joins, is done** (2026-11-20, see "Step 3:
Hide Edge, caps and joins" just below, with its closing review): `hiddenEdges`, `strokeCap` / `strokeJoin`, `aia
edge` and the Hide Edge tool (H, click or drag across). After it, the **Select Shape** tool (Q) was added (see
"Select Shape (added after step 3)"), reviewed on 2026-11-24. The older plan after it and the step notes are
history: where they disagree with this paragraph, this paragraph is right.

### Step 3: Hide Edge, caps and joins (agreed 2026-11-20)

In Moho (manual: Fill tools, Style window) the Hide Edge tool hides stretches of one shape's outline by clicking them,
"without affecting the fill"; Line Width sets a width per point (click a point and drag); fill and outline are
separate shapes; the manual says nothing of caps or joins. Here:
- **Model:** a part may have `hiddenEdges`: the stretches of its stroke that are not drawn, each a pair of points
  `["head.p2", "head.p3"]` (the two ends of one drawn stretch). The same for an element's own line and a shape's
  `_stroke` part (whose followed stretch may pass several points of the line: the pair names exactly the drawn piece).
  Unnamed points get a name when a stretch is hidden (as Create Shape does). The fill is unchanged; a part with hidden
  edges draws its fill and its stroke apart (the stroke in runs, open where an edge is hidden). Renaming a part or a
  point renames the pairs; a pair whose point is gone, or that is no longer a drawn stretch of the part, is dropped.
  So drawing knows the ends of each drawn stretch, the followed outline (part[OUTLINE]) keeps each vertex's point.
- **Caps and joins:** `strokeCap` (round, square, butt) and `strokeJoin` (round, miter, bevel) on a part, both
  **round by default** (how strokes look today). They show by themselves in the Inspector's Element section (it comes
  from the schema); in the Shape section they go with its Stroke row.
- **Editor:** a **Hide Edge** tool of its own (key **H**), added to the tool selector (in the Create Shape group). The
  stroke stretch under the pointer lights up (of the topmost element or `_stroke` part there); a click hides it, a
  click on a hidden one shows it again; hidden stretches show as a faint dashed line so they can be found.
- **AI:** `aia edge <doc> <part> <point> <point> --hide | --show`; `--stroke-cap` and `--stroke-join` in `rect`,
  `ellipse`, `shape` and `fill`; the guide's points or paths topic explains `hiddenEdges`.
- **Left out:** Line Width (a width per point). SVG has no variable-width stroke, so the core and the runtime would
  build each stroke's outline; probably not added if it stays that costly.
- Steps: (a) the model in the core (schema, resolve keeps point ids on drawn vertices, checks, rename, settle drops
  stale pairs, draw in runs) with tests; (b) caps and joins (schema, draw, Inspector, `aia` flags); (c) `aia edge` and
  the guide; (d) the Hide Edge tool; (e) closing: `auditor`, `architecture` and `ai-tester`.

**Step 3a, the model (2026-11-20):** `hiddenEdges` on `path` (schema type `edges`: pairs of two different named
points, no pair twice). `resolveDoc` keeps, next to the followed outline, what each drawn vertex is (its point id and
the vertex it comes from: the part's own, or the followed line's); `strokedOutlines(part)` in `points.js` gives a
part's outline and holes with those, `stretchEnds` the pair at each drawn stretch, `hiddenFlags` which ones are hidden.
`pointsError` refuses a pair that is not a drawn stretch of its part (a pair is the same either way round; the
closing side counts). Renaming a part renames the pairs (`renamePointRefs`); renaming a point or welding it into
another renames them too (`redirect` in `weld.js`, through `redirectEdges`), and `aia name --none` keeps the name of
a point a hidden edge uses. `settleOps` drops the pairs a batch made stale (a point gone, or a point added between the
two ends) and leaves a pair that never named a drawn stretch, so it is refused with the reason. Drawing: a part that
hides something is a `<g data-id>` with its fill whole (no stroke) and its stroke as runs of shown stretches
(`strokeData` in `draw.js`; a closed outline starts after a hidden stretch so no run goes over its end); the stroke
path carries the `data-id` too, so it is picked by its stroke like a line. A copy keeps its hidden stretches on its
own points (named if they had no name; holes' are not copied, as their points take no names). `src/core/edges.js`
has the ops for the editor and `aia`: `edgeOps` hides or shows a drawn stretch naming its unnamed ends (in the line a
shape follows, when the end is one of its points), `stretchBetweenPoints` finds one by two points, `stretchNear` by
the pointer. Tests: `tests/edges.test.js`.

**Step 3b, caps and joins (2026-11-20):** `strokeCap` (round, square, butt) and `strokeJoin` (round, miter, bevel) on
`part`, round by default (a new schema property type, `choice`, with its `values`; `aia guide <type>` shows them as
"one of …"). Drawn as `stroke-linecap` / `stroke-linejoin` (the cap also shows where a hidden edge opens the stroke).
In the Inspector they show by themselves in the Element section as dropdowns (Stroke cap, Stroke join), and the Shape
section has a Cap / join row under the shape's Stroke row, for its stroke part. `--stroke-cap` and `--stroke-join` in
`aia rect`, `ellipse`, `shape` and `fill` (checked against the schema's values; for a shape, only its stroke part
takes them).

**Step 3c, `aia edge` (2026-11-20):** `aia edge <doc> <part> <point> <point> --hide | --show` (in
`server/aia/points.js`): the two points are part.point or part.index, next to each other along the part's stroke (a
shared vertex stands for the point it shares, so a shape's stretch is named by its line's points); unnamed ones get a
name and the answer says which. Says why when the two points draw no stretch of that part, or it is hidden or shown
already. The guide's paths topic explains `hiddenEdges`, `strokeCap` and `strokeJoin`; the points topic has `aia
edge` for elements and shapes.

**Step 3d, the Hide Edge tool (2026-11-20):** `src/editor/hideEdgeTool.js`, key **H**, in the Create Shape group of the
tool selector (icon: a square with one side dashed). The stretch of a stroke under the pointer lights up, of the
topmost part there with a stroke (elements and `_stroke` parts, in shown and unlocked layers; the reach is a few
screen pixels plus half the stroke width); a click hides it (`edgeOps`, one undo step), a click on a hidden one shows
it again. While the tool is on, every hidden stretch shows as a faint dashed line, and the lit one is dashed when a
click would show it. A shape's stroke lies under its line, so the line wins there: **Alt** takes the stroke under the
topmost one (added after trying it). The shortcuts dialog has its row.

**Step 3e, closing review (2026-11-20):** the `auditor`, `architecture` and `ai-tester` agents (report:
`docs/ai-tests/2026-11-20-hide-edge.md`). Fixed:
- Renaming a point that a hole shares dropped the hole (older than step 3): `redirect` in `weld.js` renames the
  refs of holes too, and `isShared` counts holes, so `aia name --none` keeps such a name.
- A batch that wrote a pair its own changes made stale was applied and the pair (and an older one) silently dropped:
  `settleOps` now drops only pairs that were there before the batch; the batch's own go to `pointsError`.
- Joining two lines (`--join`, Alt in the editor) lost the absorbed line's hidden edges, and closing a line lost the
  pairs at the end that goes away: `edgesAfterMerge` carries them (renamed to the kept part and the merged point).
- Ctrl+C / Ctrl+V of a shape pasted a 2-point sliver without its hidden edges (older than step 3): `structuredClone`
  dropped the drawn outline `resolveDoc` sets under symbols; the clipboard keeps a shallow copy.
- A line without fill whose stretches are all hidden drew nothing and could not be picked: it shows as a ghost.
- `aia edge`: the "no stroke" note came out the wrong way round; a third point is refused (one stretch per command);
  hiding a shape's stretch says when its line still draws its own stroke over it, with the command to hide that too
  (the ai-tester needed 4 commands to leave only the fill at the chin); the help and the guide say so.
- Structure (architecture): `hiddenFlags`, `hidesEdges`, `withEdge` moved to `edges.js` and `redirectEdges` to
  `weld.js`, so `points.js` keeps only what checks and settling need; `settleOps` resolves for hidden edges only when
  a part has some; draw's `DEFAULTS` holds the cap and join defaults (also used by the tool's reach); the tool's
  highlight uses `pathData`; `edgeKey` is shared with the schema check; unused exports removed. Tests for welding an
  end of a hidden edge, holes, joining and closing.
Found and left for later: a shape around two lines welded only at their two ends (a lens, 2 drawn vertices) is drawn
with one side only, and its two sides are one pair (older than step 3: `pathData` does not draw the closing side of
a 2-vertex outline); unwelding an end of a hidden edge shows the stretch again (the vertex loses its name); the
editor has no list of hidden stretches besides the dashed lines, and `aia show` is the AI's.

### Select Shape (added after step 3, agreed 2026-11-20)

Asked by the user after step 3: with Select, a line, its `_fill` and its `_stroke` lie on top of each other, so it is
hard to know which one a click took. As Moho's Select Shape, a tool of its own:
- **Select Shape (Q)**, in the Create Shape group. Over the canvas, what a click would take is marked lightly, with
  a small label (`head · element`, `head_fill · fill`, `head_stroke · stroke`): a fill tinted, a stroke as a band
  along it. Near a stroke a click takes the topmost stroke there (a line or a `_stroke`); inside, the fill. An
  **element** is taken whole (its own fill and stroke are one part); a shape's fill and stroke are taken apart.
- **Alt+click** goes down through everything at that place (line → `_stroke` → `_fill` → …), from the one selected.
- The selection stays lightly marked the same way, and the Inspector shows it (the element, with the shape picked).
- **↑ / ↓** raise or lower the selected part one place in its layer, **Shift** to the top or bottom (the arrows do
  not move anything in this tool). No ordering across layers and no list of the order (decided: not needed).
- Nothing new for the AI: `aia order` orders already.

**Built (2026-11-20):** `partsAt(doc, at, reach, include)` and `kindOf(part)` in `src/core/shapes.js` (no DOM, tested
in `tests/fill.test.js`) give the parts drawn at a place of the artboard, topmost first, each as element, fill or
stroke: near a stroke it draws (not a hidden stretch; reach plus half its width, in its layer's units) or inside its
fill (its holes left out, curves sampled). `src/editor/selectShapeTool.js` (Q, in the Create Shape group: Create
Shape, Select Shape, Hide Edge) marks the hovered part (a fill tinted, a stroke as a band, an element both, and a
label `id · kind` by the pointer) and the selected ones more faintly; a click selects the topmost, Alt+click the one
under the selected one (round to the top after the last); ↑ / ↓ in `main.js` call `orderSelected` (Shift: top or
bottom), ← / → do nothing in this tool. The shortcuts dialog has its row.

**Touches asked by the user (2026-11-20):** Stroke cap and Stroke join in the Inspector (Element section and the
Shape section's Cap / join row) are rows of icon buttons, the one set lit, instead of dropdowns (`choiceControl` in
`inspector.js`: a choice whose values all have icons, `CHOICE_ICONS`; any other choice stays a dropdown). Hide Edge
works as Moho's: a drag from anywhere, on a line or not (clarified by the user), hides every stretch it crosses, or
shows them when the first one it met was hidden, in one step on release; its path shows as a thin line meanwhile (the places between two pointer moves are looked at too, so a quick drag skips
nothing; the swept stretches show lit while dragging). `edgesOps` in `core/edges.js` hides or shows several
stretches at once, naming their unnamed points together (`edgeOps` is it for one, with its checks).

**Review of Select Shape and the touches (2026-11-24):** the `auditor`, `architecture` and `ai-tester` agents
(report: `docs/ai-tests/2026-11-24-select-shape.md`). Fixed:
- Picking by place is one rule in the core, `src/core/pick.js`: `partsAt` (Select Shape) and `strokesAt` (Hide Edge,
  hidden stretches included so they can be shown again); before, Hide Edge had its own copy in the editor with
  another reach. One reach for both tools, `STROKE_HIT` in `view.js`. `partsAt` left `shapes.js` (which keeps
  `kindOf`); the sampled outline, `insidePolygon` and `windingAt` live in `geometry.js` (`fill.js` uses them too).
- A fill counts where drawing fills it: an open outline with fill as if closed, a closed outline of 2 curved points,
  non-zero winding (a self-crossing star's middle), even-odd only with holes; before, these could not be picked.
- Hidden parts and layers do not count in the core itself; a stroke with no width or opacity does not count.
- Near a corner whose other side is hidden, the visible side counts (`stretchNear` can skip hidden stretches).
- A layer scaled more one way than the other: the reach is measured on the artboard (the stretch is looked for in the
  layer with room to spare, then its nearest point is checked on the artboard).
- Hide Edge: a click on a stretch between a hole's own points says why nothing happens again; on release the drag
  works on the document as it is then (the AI may have changed it) and only on the stretches still there; a
  cancelled drag (pointercancel) changes nothing.
- Select Shape: the band follows only the stretches the stroke draws; the tint fills as drawing does; ↑ / ↓ order
  only parts (a selected layer is left alone).
- A test checks draw's `DEFAULTS` against the schema. Tests: `tests/pick.test.js`.
Parity gaps the ai-tester found, added the same day (the user agreed): **`aia at <doc> x,y`** lists what is drawn at
a place of the artboard, from the top down, each part as an element or a shape's fill or stroke (`partsAt`, as Select
Shape and Alt+click); **`aia edge`** takes a chain of points and hides or shows the stretch between each one and the
next in one step (`edgesOps`, as the drag); **`aia style <doc> <part>...`** changes fill, stroke, width, opacities,
cap and join of parts already drawn with the same flags as `aia rect` (`styleFlags`; for a shape, style its `_fill`
or `_stroke` part). The guide's start and points topics name them. Also noted: `aia order` with an unknown flag says only "Say one of
--up…", and `aia fill` refused inside a rectangle crossed elsewhere by another line without suggesting `aia shape`.

Agreed on 2026-11-19, on decision 10 (replaces the paint bucket plan of 2026-11-18). Not a paint bucket: a **Fill &
Stroke tool (F)** that works as a selector of its own. Over a closed gap between lines it shows the gap hatched, over a
stretch of a line (between two points) it shows it thicker; a click marks or unmarks it (Shift: several), and the marks
stay (editor only, not in the document) until an action of the tool's bar is applied or Esc. On marked gaps, **Fill**
makes one part per gap whose outline follows the lines around it, just under the lowest of them, with the tool's fill
and stroke (each with None, kept apart from the Pen's auto style); on a gap already filled, it recolors that fill. On
marked stretches, **Stroke on / off** shows or hides the stroke of those stretches. Picking points stays in the points
editing mode. Fill and stroke of one part go together (its stroke over its own fill); to order them apart, they are two
parts, which is what lines plus fills already are. The steps, in order; each one with its tests, closed as usual:

1. **Raise and lower parts** (Moho's Raise / Lower shape): Page Up / Page Down move the picked parts one place up or
   down in their layer, Shift+Page Up / Page Down to the top or bottom; several keep their order among themselves.
   Buttons in the editor, and `aia order` for the AI. Dragging in Layers already does it by hand.
2. **Follow from shared points** (the model change of decision 10). `followStretch` (`src/core/points.js`) and
   `stretchBetween` (`src/core/weld.js`) find, in the followed part, the vertex that owns *or shares* each end, so a
   stretch can go on along another line from a junction the Pen welded (today it is refused: the point belongs to
   the first line). Refuse following a part that has followed stretches. `aia follow` and the editor's Follow get it
   for free.
3. **Stretches without stroke, caps and joins** (replaced on 2026-11-20 by "Step 3: Hide Edge, caps and joins"
   above: hidden stretches are pairs of points in `hiddenEdges`, not a vertex flag).
4. **The gap around a point**, in the core, without the DOM: the resolved outlines of a layer cut at the points they
   pass through (only shared points count: lines that cross without a weld do not close a gap) make a graph; the
   smallest closed loop around the place is the gap, as a list of (point, part followed, way). Then
   `fillOps(doc, layer, at, style)`: one batch that creates the fill part (`ref` + `follow` + an explicit `way` for
   each stretch), or recolors the fill already there. A place that is not closed gives an error that says so.
   `aia fill <doc> <layer> --at x,y` (style as `aia rect`) and its guide topic; `server/aia.js` (≈950 lines) is split
   by topic first (documents, points, shapes, output).
5. **The Fill & Stroke tool in the editor** (F): the hatched gap or thick stretch under the pointer, the marks, and the
   bar with the swatches and the actions. A gap that does not close shows nothing (or says to weld the crossing).
6. **Closing part 4**: the `ai-tester` (an AI fills and strokes a drawing with only the CLI), the `auditor` and the
   `architecture` reviews.

**Step 1, raise and lower (2026-11-19):** `orderOps(doc, ids, how)` in `src/core/order.js` gives the `move` ops that
raise or lower objects among their siblings (`up`, `down`, `top`, `bottom`); several move together and keep their
order, a run of them moves as one, ones already at the end stay, and objects of different parents move each among
their own. In the editor, Page Up / Page Down (Shift: to the top or bottom) and an Order row in the Inspector (Bottom,
Lower, Raise, Top, next to Flip) work on the selected parts or layers; locked ones are refused. `aia order <doc>
<id>... --up | --down | --top | --bottom` answers with the new order, and `aia guide start` names it.

**Step 2, follow from shared points (2026-11-19):** a followed stretch's ends are points the followed part *passes
through*: `pointIdOf` and `passIndex` (`src/core/points.js`) say which point a vertex is (the one it shares, or its own
named one) and where a part owns or shares it, and `followStretch` walks the followed part between those indices. So
a fill goes on along a second line from the junction where the Pen welded it to the first (the second line only
shares that point). Following a part that follows others is refused. `stretchBetween` (`src/core/weld.js`) picks the
line to follow among the parts through both points that do not follow others: the one followed now, then the owner
of the first point, then any other, and says why when there is none. `aia follow` and the editor's Follow got it with
no change of their own (their help says so); the guide's points topic explains it.

**Steps 4 and 5, a first Fill & Stroke tool (2026-11-19):** brought ahead of step 3 so the person can try it.
`src/core/fill.js`: the lines of a layer (its shown parts that do not follow others) make a graph with a node at each
vertex (one node where lines share a point) and an edge along each stretch (sampled curves); its faces, without the
spurs of open ends, are the gaps, and `gapAt` gives the smallest one that holds the place. `fillOps` cuts the gap into
stretches (one per run along a line, at least two, never from a point back to itself), names the unnamed points they
start at, and creates `fill_N` with `{ ref, follow, way? }` vertices just under the lowest line it follows; on a gap
already filled (a fill holding the place with about its area) it sets the style instead. `aia fill <doc> <layer> --at
x,y` (style flags as `aia rect`; no stroke unless told) and a line in the guide's points topic. In the editor, the
Fill & Stroke tool (F, the bean icon, its own group): the gap under the pointer hatched, a click marks it (again:
unmarks; Shift: several), Fill in the bar or Enter fills the marked gaps in one step, Esc clears them. Its fill and
stroke (default: no stroke) are kept apart from the drawing tools' auto style. Not yet: stroke on / off of stretches
and caps / joins (step 3), marking stretches with the tool, and the split of `server/aia.js` (now ≈1050 lines).

**Create Shape and holes (2026-11-19):** the tool became Create Shape (see the note at the top of this section). The
model: `holes` on `path` (schema type `holes`: lists of vertices without names, at least 3, or 2 that follow lines);
`resolveDoc` places their shared points and sets `part[HOLES]` for the followed ones (`holeAsPart` checks a hole as a
part of its own), `pointsError` checks them, renaming a part renames them, `settleOps` drops a hole whose shared point
is gone, `transformPart` and copies carry them (copies as plain points), and `partData` draws them after the outline
with `fill-rule: evenodd`. A `set` to an empty list now removes a property whose default is an empty list. The gap
search: lines joined by shared points are one group; the outside (biggest face) of every other group that lies inside
the gap, and not inside another such group, is a hole, and `fillOps` writes one hole per group, following it. In the
editor a click on an empty gap marks it, on a filled one selects its fill (Shift: adds), the hover shows a filled gap
only outlined, Create shape (Enter) makes the marked ones and selects them, and the Inspector shows a part's holes.

Left for later: a stroke width per point (Moho's Line Width: SVG has no variable-width stroke, so the core and the
runtime would have to build its outline), crossings that stay apart instead of welded (a shape would follow a
computed crossing; decided against for now: they are welded, as in Moho), a freehand lasso for picking points, a
closed line of only 2 points (it is not drawn closed either, so it closes no gap).

**Fixes after trying Create Shape (2026-11-19):** moving, turning, scaling or flipping a fill (Select and its tools,
`aia transform`) pulled only the shared points of its lines, so the other points of those lines stayed where they
were; now `partsToMove` (`src/core/fill.js`) moves the lines a fill follows, whole (and the fill itself only if it
has points of its own). Clicking inside a line picks the fill under it (a line is picked by its stroke), so this was
also why lines seemed not to be pickable. Shapes inside a gap that cross each other or its lines without a weld made
holes that cancelled out (even-odd); the gap search now says to weld them where they cross instead of filling.
`aia fill` names the lines of the holes too.

**Create Shape as in Moho (2026-11-19):** after reading Moho's manual (Create Shape picks the points around a shape;
a checkerboard shows when they close it; Space makes it; holes by picking their points too; a shape turns from one
line onto another only at a point), the tool picks **points**: a click on a point (Shift: adds or takes it out), a
box (Shift: adds), or a click inside a gap (the points around it and its holes). `shapeOf(doc, layer, nodes)` in
`src/core/fill.js` takes the stretches between picked points (dead ends left out); the outside of the biggest group is
the outline and the outsides of the others inside it are holes; when nothing closes, it gives the picked stretches
to show. The checkerboard shows the shape, Create shape (Enter; Space pans the view) makes it. Lines that cross
without a point: `crossingsOf` finds the places (on the sampled curves) and the tool shows a green ring at each; a
click on it welds the two lines there (`weldCrossingOps`: a point added on each, or the one already there, the
second sharing the first's), so they stay welded from then on, as in Moho. `aia shape <doc> <layer> <point>...` and
`aia crossings <doc> <layer> [--weld n | all]` do the same for the AI. With Select, lines without fill get an
invisible band of 10 px around them to be picked by (`addLineHits` in the canvas). Code: `graphOf` now uses
`facesOf` (shared with `shapeOf`), `gapOf` builds a gap with its holes and its `nodes`, `shapeOps` writes the part.

**Shapes accumulate, named after their line (2026-11-19):** as in Moho, Create Shape on the same points adds another
shape each time (useful for animation); `aia fill` on a filled gap did recolor it then (now it adds a shape too). Kept as they are: the two ways to
paint (a part's own fill and stroke, or shapes that follow lines) live side by side, the designer's choice. A new shape
is named after the line it goes along most (`head_fill`, `head_fill_2`). References already go by id and follow a
rename (like SQL's ON UPDATE CASCADE); now the `rename` op also renames the shapes still named after the line that
follow it (`head_fill_2` → `face_fill_2`), and leaves a shape named otherwise alone; undoing renames them back. The
Inspector shows, for a line, a Shapes row with the shapes that follow it (a click selects one), and for a shape, a
Follows row with its lines. In Create Shape, Shift on a point toggles it and dragging on toggles the points passed
over the same way; Shift+box toggles each point in it; Shift+click again in a picked gap unpicks it.

**Inspector touch-ups (2026-11-19):** Flip and Order are icon buttons (Order: Raise and Lower; Shift+click goes to the
top or bottom); a part's Vertices, Holes, Closed and Origin are no longer shown (they are edited on the canvas); the
Shapes row became a **Shape** dropdown just above Fill and Stroke, with the line and the shapes that follow it,
picking one selects it. `select` takes the controls' dark style.
The Shape row also has Raise and Lower (Shift+click: top or bottom) and Delete for the part picked in it, so with
one part selected the Order row is not shown (it stays for a layer or several parts); the row shows for a lone line
too, with its dropdown disabled.

**Element and Shape in the Inspector (2026-11-19):** a part drawn with its own points (Pen, Rectangle, Ellipse) is an
**element**: its fill and stroke are its own. What Create Shape makes are **shapes**, apart, on top of the element's
lines: a shape with fill and stroke is now two parts, `head_fill` and `head_stroke` (the stroke over the fill, both
under the line; numbered as a pair, `head_fill_2` with `head_stroke_2`; only one when the other is None), so each has
its own place in the order; renaming the line renames both. With one part selected the Inspector shows two
sections: **Element: head** (Flip, Order ▲▼, Visible, Fill and Stroke with square swatches) and **Shape** (a dropdown
of the shapes on that element, Delete for the one picked, and its Fill and Stroke as beans, each with its own ▲▼). A
click on a shape on the canvas shows the element it belongs to (the line it is named after, else the first it
follows) with that shape picked. The drawing tools' bar and «New shapes» use square swatches; Create Shape's bar
keeps the beans.

**Closing review of part 4, fixes (2026-11-19):** the `auditor`, `architecture` and `ai-tester` reviews (report:
`docs/ai-tests/2026-11-19-drawing.md`) found, and this fixed:
- Unwelding or deleting a junction a shape follows was refused ("broken point"): `settleOps` now turns into plain
  stretches those that followed fine before the batch and do not after it (the followed line no longer passes
  through the point), in holes too.
- Copying a shape (Ctrl+C / Ctrl+D, `aia copy`) failed or made a 2-point sliver: a copy of a part that follows lines
  is its drawn outline and holes, as points of its own (`copyOps`).
- Welding a crossing put the point far from it: on a straight stretch the sampled fraction is not the curve's
  parameter (a straight stretch is a cubic with its controls at its ends: 3t² − 2t³), now converted (`curveT`); and
  "at a point already there" is a distance (0.5 units), not a fraction of the stretch. A crossing through a vertex of
  the other line is found now (touching counts, found once).
- Undoing a rename renamed back shapes it had not renamed: `rename` returns the exact renames it did as its inverse,
  each with `alone: true` (no cascade).
- `aia fill` still recolored a filled gap with the one-part model: it now makes a shape like a click inside the gap
  in the editor (`<line>_fill` + `<line>_stroke`, shapes add up); colors change with a `set` op. `aia fill` and `aia
  shape` take `--id name`; a shape that does not close says where the picked stretches stop; `aia crossings --weld`
  with none says there is nothing to weld.
- Create Shape drops its picks when their layer is locked or hidden.
- One rule for "follows others" and "the lines it follows" (`followsOthers`, `followedLines` in `points.js`), used by
  `followStretch`, `stretchBetween`, the gap search, `partsToMove`, the rename cascade and the Inspector.
- Texts of earlier designs (decision 10, the plan's note, the build plan row, «Left for later», the `holes` help, the
  guide, the shortcuts table, dead Inspector branches and a dead line in `weld.js`).
Structure, after the push (2026-11-19):
- `server/aia.js` is split by topic: `server/aia.js` (≈80 lines) puts the commands together and runs one;
  `server/aia/common.js` has the errors, reading a command line, the answers and the helpers on the store
  (`createContext`); `documents.js`, `points.js`, `shapes.js` and `output.js` have the commands of each topic.
- `src/core/crossings.js` has `crossingsOf` and `weldCrossingOps` (out of `fill.js`, which gives it `lineStretches`);
  `fill.js` samples stretches with `geometry.js`'s `pointOnStretch` (the same cubic as `insertVertex`).
- `src/core/shapes.js` is the one place for elements and shapes: how a shape's parts are named (`shapePartName`,
  `shapePartOf`, `freeShapeSuffix`), which element a shape belongs to (`elementOf`), the shapes on an element
  (`shapesOf`, tested now) and what moves with a shape (`partsToMove`); `fill.js`, the `rename` cascade, the Inspector
  and `aia` use it.
- The Inspector's Element section lists the element's properties from the schema (so caps and joins will show by
  themselves); the Layers panel and the Inspector share one order helper (`orderObjects`).
- The tool's internal names follow its name: `'shape'`, `src/editor/shapeTool.js`, `shapeStyle` (kept under
  `aia.shapeStyle`, read from the old `aia.fillStyle` once).
