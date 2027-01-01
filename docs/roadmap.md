# Roadmap

> The working memory of aia-studio: where it stands, what to do next and what is still open. Read this first.
> The full history of the rebuild (each decision in detail, each step and review) is in [rebuild.md](rebuild.md),
> closed on 2026-12-21; this file links to it instead of repeating it.

## Where it stands (2026-12-29)

**Paused here** by the user, after cleaning up. To go on, read [What to pick up](#what-to-pick-up-2026-12-29).

- **Released: 0.8.0**, the first release of the rebuild. It is a Windows installer, unsigned, on GitHub Releases.
  `main` is the rebuild; v1 stays in the tag `v1-final`.
- **Built:**
  - the desktop app and its local server;
  - Design (vector and image layers, named and shared points, Create Shape, switches, masks, bones and binding, Target and Reach);
  - Animate (scenes on a timeline, video);
  - Puppet (clips, poses, params, gestures, the live layer, a script of text with marks, a voice of its own);
  - the `aia` language with its CLI and a thin MCP (`aia` + `render`);
  - Export (images, the `.aia` file with its runtime, video; since 0.8.0, sprite sheets and the puppet as a component);
  - Connect AI;
  - About, and the notice when a new version is out.
- **Not released yet:** decisions 20 to 28, the first step of 29, and 30, all after 0.8.0.
- **Part 8 is not closed yet.** Left:
  1. Write down the installed-app trial (decision 18, step 4). The user tried most of the checklist on
     2026-12-21 and found nothing blocking. The AI's feedback from that trial is below.
  2. The closing reviews: `architecture`, `auditor` and `ai-tester`.
  3. The fixes they bring, released as 0.8.1. That also tries the update notice from an installed 0.8.0.

## What to pick up (2026-12-29)

**Compared with 2026-12-26** (`ab9d494`, before decision 21): the drawing of characters made before did not change (two of them,
at rest and in a clip, the same pixels), 412 tests pass, and the web version opened Rita and acted her script with voice at
about 60 fps. The cost: the core went from 8,400 to 12,300 lines and the web's main file from 111 to 150 KB gzipped.

**The trial with Rita** (local documents, in no commit). What it taught:
- Her setup was drawn already posing (a mate up, a fist on her hip), so each gesture begins by undoing it, and the second view of her
  head was made to fit the first. `aia guide design` came after her and asks for a setup at rest.
- Next is a character **from zero**, in stages the user approves: silhouette, drawing, every joint bent, and only then animation.
  Its views are drawn together. To debate: 3/4 as the main view for who talks (the guide says the front first).
- The guides do not say how to draw clean vectors: few points, smooth curves, one line width, drawing to spare under a joint.
- What worked: a turn of the head as a switch hidden by a blink, one part at most going past, the mouths reused in both views.

**To debate**: squash and stretch (a bone's scale, with a checkbox to pass it on, as in Moho).

**To fix**: the bar's notice is red also when all went well ("Opened …").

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
  remembers its last format: Design (PNG, SVG, JSON), Animate (MP4, WebM, GIF, Sprite sheet, HTML), Puppet (Component, Test page, .aia,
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
  - Keying a planted foot needs the angles worked out by hand: a key that makes a foot reach a point.
  - The editor's sheet is always of the whole drawing; only `aia export` takes ids.

## The puppet as a component (decision 21, 2026-12-27)

**The three steps are built and tried with Claude (2026-12-27).** In `main` since 2026-12-29; still to try: a real character
from end to end. It settles most of open topic 7.

A puppet is a function: everything is inside it, and from outside it only takes instructions. Today an app gets a
generic player and a data file, and writes the rest itself (blinking, lip sync, transitions, the prompt).

- **Puppet exports one `.js` file**, the component: `import { createPip, contract } from './pip.js'`. The `.aia` and
  the runtime stay as the advanced option (many characters, or characters loaded as data).
- **Four pieces inside:** the character (the document as it plays), the contract, the interpreter of scripts, and the
  drawer (SVG). The document stays the only source: the `.js` is generated on export, never kept as a second copy.
- **A script drives it**: text with marks, whole or in pieces as an AI writes it (`pip.perform(text)`).
  `{breathe} Hello {mood: happy} good to see you! {wave} {wait: 0.5} {dance: false}`
  - Names are the document's own ids, so a mark needs no verb. `{wait: s}` is a pause.
  - Each action happens when the text reaches it. The marks are never shown nor spoken.
  - What the contract does not have, or a value of the wrong kind, is not run; the test box says so. A number out of
    its range is kept in it.
  - A new script replaces the one that plays, with a smooth change. A mark cut between two pieces waits for its end.
  - `set` stays for what is continuous (following the mouse); options at creation are few.
- **The contract** is generated from the puppet, is inside the `.js` and can be read without a page (a server that
  writes the prompt). **Every param and puppet clip is in it**, with its description. One
  with no description gets a generic one, and the editor and `aia` say it is missing. The types:

  | Type | In Puppet | In a script |
  | --- | --- | --- |
  | number | a number param, with its min and max | `{laugh: 80}` |
  | option | an enum param | `{mood: happy}` |
  | point | a pad | `{look: 1, 0}` |
  | switch | a clip that loops, or plays now and then | `{dance: true}`, `{dance: false}` |
  | action | a clip that plays once | `{wave}` |
  | lipsync | the mouth | none: the text moves it |

- **No tags** (tried and taken out the same day: a clip already says what it is by how it repeats). Names are free:
  - A clip is once, loop, pingpong or **now and then** (every 2 to 6 s, at uneven times, while it is on: a blink).
  - A param is a **Fader**, a **Pad**, **Options** or the **Lipsync**, one per character: the text moves it. Its mouth
    shapes are the ones the person makes, not a fixed set. An option is named with its letters (`a`, `ei`, `mbp`); the
    resting one is the mouth in silence. A letter with none borrows the closest, or leaves the mouth as it was.
  - An emotion is an Options (one at a time) or a Fader each (with degrees, and they add up).
- **Nothing starts by itself**: the app or a mark starts the breathing and the blinks. What is on stays on.
- **The voice stays outside** (changed on 2026-12-27: a character may have its own, see "The character's own voice"):
  the character acts the text, and the app plays the audio if it wants. To match them:
  `delay`, `duration` (the script stretches to the audio's length) and `sync(letter)` (the voice says where it is).
- **Tried before exporting**: Puppet's Live acts a script with the same engine as the component. The export brings a
  test page with the same box.

**Steps**, each decided in detail when it starts:
1. **The model and the contract:** the schema, the editor's + menus, the `aia` commands, the contract in place of the manifest.
2. **The script:** the interpreter in the core (no DOM, fixed times in tests), Puppet's Live acting it, the same for the AI
   in `aia render`.
3. **The component:** the `.js`, its test page, the Export dialog.

**Step 1, the model and the contract (2026-12-27):**
- `loop: now-and-then` on puppet clips (made a scene or a pose, it goes back to once) and `kind: lipsync` on params
  (`src/core/lipsync.js`: one per character, its mouth shapes by letter). No param or puppet clip can be called `wait`.
- `src/core/contract.js` replaces the manifest: `aia contract` and `player.contract()` instead of `aia manifest` and
  `player.manifest()`. It no longer lists the poses, the fades and what each clip animates: they are the inside.
- The editor: Options and Lipsync in the + of Parameters (only the AI could make an enum); a ⚠ for no description after
  each name; each param is a card, with its description when picked; a lipsync says which letters have a mouth.
- `aia param --lipsync` (`--enum` takes it back), `aia clip --loop now-and-then`, the guide, tests in `tests/animation.test.js`.

**Step 2, the script (2026-12-27):**
- `src/core/script.js` reads it, whole or in pieces, and checks each mark against the contract. `src/core/perform.js`
  acts it on the live layer: `createActing({ delay, duration })`, `say`, `finish`, `act(…, dt)`, `syncTo(letter)`.
- The pace is 14 letters a second, with pauses at commas, ends of sentences and `{wait}`, where the mouth closes. A
  digit or a letter of another alphabet opens and closes the mouth in a generic way; an emoji takes no time.
- Transitions (`glide` in `live.js`): a mark takes 0.35 s to its value and the mouth 0.07 s. An option blends into the
  next as a mix of both, from where it is. `set` still jumps, for what the app moves itself.
- Where the mouth and another param change the same switch, the mouth shows while it talks, the other when silent. What
  is numbers (points, bones) adds up.
- An emotion and a looping clip stay after the script; a new script replaces the one that plays. A mark for a looping
  clip that is on lets it go on, so each script may begin with `{breathe} {blink}`; a once clip starts again.
- `duration` counts from the start; when the script comes in pieces, what is left of the text takes what is left of it.
- Puppet is **Edit** (building it) or **▶ Live** (trying it), 2026-12-27. Live has clips and params on the right, by hand,
  and the script in the timeline's place (`src/editor/scriptView.js`): the text, and over it a box for the
  clips, one for the params and one for pauses, whose + says the mark it writes. By groups of buttons it took too much.
- Edit builds and Live only tries: Live hides what makes, renames or deletes, and leaving it puts the params back as
  they were. In Edit a double click renames a clip, a pose or a param, and the marks of its script follow.
- With a pose open the params can still be moved: it closes the pose and shows the blend, to see where to put one.
- The last thing touched is in charge (a clip, a pose or the params): its section is lit and the others are faint, never
  blocked. A param moved with a clip open is tried in the clip, which can key it.
- By hand and by script never mix. ▶ Act starts from zero (params at rest, no clips), so a text always gives the same.
  A clip or a param touched while it talks stops it and its clips; the params stay.
  Only the editor starts from zero: in an app the emotion goes on from one script to the next.
- The panel under the canvas (the timeline too) is resized by its top edge.
- Typing `{` offers names and then values, as a code editor (`src/core/scriptEdit.js`): arrows, Enter or Tab, Escape.
  An option is found by itself (`{hap` gives `{mood: happy}`).
- A mark never closed is ignored alone: it does not take the next one with it.
- Steps 1 and 2 were reviewed by the auditor (2026-12-27) and what it found is fixed; tests in `tests/perform.test.js`
  and `tests/editorLive.test.js`.
- The text is kept per document in the browser, not in the document.
- `aia render --say "…"` (and `bounds`, and the MCP): 8 moments of it, or `--at` / `--times`, with when each mark comes.
- Tests in `tests/perform.test.js`. Tried with a face that talks, waves and blinks, in the editor and by command.

**Step 3, the component (built 2026-12-27):**
- What an app gets, one ES module named after the document: `import { createPip, contract, instructions } from './pip.js'`.
  - `createPip(element)` fills the element and gives `perform(script, { delay, duration })`, `set(values)`, `stop()` and
    `sync(letter)`. `perform` answers `{ text, ignored, letter, finished }`: the clean text, the marks that do nothing and
    why, the letter it is at, and a promise (false when another script or `stop` took its place).
  - In pieces: `perform()` with no text, then `add(piece)` for each one and `end()`.
  - `stop()` ends the talking and closes the mouth; what is on (the breathing, the mood) stays on.
  - `contract` is data, and `instructions` the same as text for the AI's prompt, with how to write a script. Who the
    character is and how it talks is the app's to add. Both are read without a page, in Node too.
- The runtime acts scripts with `perform.js`: `player.perform`, `sync` and `hush` in `src/runtime/player.js`;
  `src/runtime/component.js` is what goes on the page. A character taken out of the page stops its frames.
- Export: `aia export --format component` and `--format test-page`, and in the dialog Puppet has Component, Test page, .aia
  and Runtime (the advanced ones). Both say what has no description. Made by `src/core/component.js` and `componentPage.js`.
- Fixed on the way: a param set between two blinks was not drawn until the next one.
- Tests in `tests/component.test.js`. Tried in the browser with `prueba_script`, whole and in pieces: the test page
  opened from a file, and the `.js` imported by a page.

**The trial with Claude (2026-12-27):** Pip, recovered from its `.aia` as `documents/prueba_pip` and brought to the new model,
talks in a new private artifact, "Charla con Pip" (the old one, "Habla con el personaje", stays to compare).
- The page's script went from 199 lines to 108. About 120 of the old ones were glue for the character (the contract as a
  prompt, params that glide, lip sync, blinks); 43 are left, and all of them join the voice to the script.
- Claude wrote its marks well from `instructions` alone (five answers, every mark valid), changing the mood in the middle
  of an answer.
- It found three bugs, fixed: `finished` never came when `end()` came after it had said it all; the mouth stayed open
  when a `sync` to the end and `end()` came together; a script replaced within one frame lost the marks it had reached.
- The person heard the mouth drift from the voice. The page now learns how fast the voice speaks (each sentence says how
  long it lasted) and syncs about 10 times a second with the milliseconds heard. With made-up voices of 10 and 19 letters
  a second the mouth was 3–15 letters off on average, and now 1–4 (about 5 in the first sentence, before it knows the voice).
- Not tried by the AI: the page on claude.ai with the real voice, which needs the person's permission.
- **What the component still lacks** (to debate):
  1. The voice. claude.ai's says when each line starts, not the letter nor its length, so the page cuts the script into
     sentences, gives their clean text to the voice, acts each one when the voice starts it and guesses the letter. Any app with a voice
     needs that: it could be the component's.
  2. The clean text of a script without acting it (a saved chat, a sentence for the voice).
  3. What is on from the start: `instructions` says a clip is off, though the app turned it on.
  4. Pauses with a live voice: the voice gets the clean text, so it does not stop at a `{wait}`, and `sync` skips it. A
     gesture does not hold the text either (Pip says "I am fine" while it faints).
  5. Gestures that clash: nothing warns that two clips move the same thing (faint, cry and laugh together).
- **Left as it is for now (the person, 2026-12-27).** The limit they see: with the voice outside the character, much of the
  sync and the fluidity is lost. To debate: whether the character should play the audio the app gives it.
- **Voices that run in the browser** (looked up 2026-12-27, read in each project's own pages, none heard or run yet). The
  idea of the person: a voice picked in the editor, heard in Live's script, and handed to the app with the character.
  - Kitten TTS 2 Nano, the candidate: Spanish, 8.8 or 17.4 MB a language, Apache 2.0, and the model gives the length of each
    phoneme (exact lip sync). Missing: Spanish text to phonemes in JavaScript (it was trained with espeak-ng's, which is
    GPL), and no emotions. Mini (47.5 or 82.7 MB) adds Japanese and Korean.
  - Kitten tried with Pip (2026-12-27), a page outside the repo, in Chrome: 5 s of voice made in 3 s on the CPU, off the page's
    thread, and Pip stays at 60 frames a second. Spanish to phonemes with rules of our own, no espeak: 99.5 % of the words of 50
    everyday sentences as espeak says them (they were also the ones the rules were adjusted with). The sound comes 90 ms before the
    times the model gives. `{wait}` pauses the voice. The engine (ONNX Runtime) adds 15 MB to the 19 of the voice.
  - A second page (2026-12-27) with ten characters from the same four voices. A style has two halves, the timbre and the manner
    of speaking, which can come from different voices (16 combinations; the pitch follows the manner). With pitch, speed and Web Audio
    effects (robot, alien, ghost, cave, radio) none adds weight, and `{mood}` changes pitch, speed and loudness. The compressed
    model (8.8 MB) gives 94 to 98 % of the same sound lengths.
  - Babble of our own: 45 syllables the voice said once (0.44 MB), one for each of the text's. That character needs no model nor engine.
  - Other light ones, not tried: Chotu-TTS-ES (1 MB, Latin American, Apache 2.0, somewhat robotic by its author's words); Paradee-8M (8.5 MB,
    one Spanish voice, Apache 2.0); tiny-voca-es (21 MB, two, Apache 2.0); voz-mini-castellano (4.6 MB, two, not for commercial use).
    With more character: Kitten Mini (47.5 MB, 13 voices in Spanish, such as a grandmother or an officer).
  - **The person's choice (2026-12-27): the simple ones**, the normal voice compressed (Kitten TTS 2 Nano, 8.8 MB) and the babble. Built: below.
    Asked for: a voice cloned as lightly. No model that light clones in Spanish was found; the smallest is Pocket TTS compressed to int4, 90 MB
    to speak and 21 more to copy a voice. **No cloning for now** (the person, 2026-12-27); a babble with syllables a person records
    (the same 0.44 MB, no model) stays as an idea.
  - piper-plus: MIT, Spanish, phoneme timing ready in JavaScript, but about 60 MB of engine and 40 of voice, whose terms ask for credit.
  - Pocket TTS (Kyutai): copies a voice from a sample, in Spanish, 219 MB. Supertonic 3: 31 languages and laughs, 398 MB, archived.
  - HeadTTS (Kokoro): visemes ready, English only. animalese-web: MIT, 0.2 MB, made-up babble letter by letter.

**The character's own voice (built 2026-12-27; the person: none, normal or babble, picked in Edit, and in Live it just sounds
with the script).** With none, all is as before: the app gives the sound.
- Document: `voice` (none, normal, babble), `voiceSpeaker` (sofia, elena, pablo, mateo; the normal one), `voicePitch` and
  `voiceSpeed` (0.5 to 2). Set in Puppet's Character panel, with ▶ Listen, or with `aia voice`.
- The voice leads the script: said sentence by sentence (or up to a `{wait}`, now a real pause), and the mouth and the marks
  are where the sound is. Scripts in pieces too. With no sound (a page not clicked yet, no file) it acts in silence and says why.
- The files come with the editor, nothing is downloaded from elsewhere (the person's wish): `public/voices/normal.voice`
  (13.7 MB: model, four voices, engine and licences) and `babble.voice` (0.4 MB). `tools/voices.js` makes them. The installer and
  the web version grow by that much.
- Component: the babble goes inside (0.5 MB); the normal voice is `pip.voice`, beside `pip.js` (a .zip in the editor). `perform`
  speaks; `{ voice: false }`, a `delay`, a `duration` or `sync` leave the sound to the app. `instructions` says to write in Spanish
  for the normal voice. A .aia played by the runtime is silent.
- Code: `src/core/{voice,babble,normalVoice,spanish,voicePack}.js`, `src/runtime/speaker.js`, `src/editor/{voice,voicePanel}.js`;
  `tests/voice.test.js`.
- Tried in Chrome, muted: Live with both, the component served, the test page from a file, without its file and without a click.
  The normal voice is ready 5 s after the page opens, then starts in 1 to 2 s; 60 frames a second.
- The Claude artifact of the trial speaks with it since 2026-12-28, and only with it (the person asked for a page with just Pip,
  the chat and the script, folded). On claude.ai its engine starts, ready in 3 s. The person talked with Pip there and it answers well. claude.ai serves the `.voice` as a download:
  visitors of a public link and guests who only view do not get it, and see Pip act in silence.
- Not tried: other browsers, phones and the installed app.
- Reviewed on 2026-12-28 by the `auditor` and the `ai-tester` (docs/ai-tests/2026-12-28-component-voice.md), and what they found
  fixed: marks and mouth wait for the sound; `finished` settles when the character leaves the page; a `duration` not known yet
  is still the page's audio; an engine that fails is closed; signs, money and decimals are read; `aia` refuses a flag it does not
  know. Its wishes are not done (the instructions by command, an `aia check`, a sound file of a script).
- Left out on purpose: effects (robot, ghost…), a mood that changes the voice (now `{voice}`, decision 29), more languages, cloning.
- Of "What the component still lacks", 1 and the wait of 4 are solved when the voice is its own.

**To settle or watch:**
- The pace and the transitions are first guesses: judge them with a real character.
- The runtime rebuilds the whole SVG each frame. Measure with a real character before changing it; the drawer is its
  own piece, so canvas stays possible.
- The file is about 75 KB gzipped of runtime for each character, comments included (280 KB as it is): it is not minified.

## Puppet's gestures (decision 22, 2026-12-29)

The goal is a character that moves as in a TV series: the animations are made beforehand, and live the app's AI only picks
them (no physics live). No loose rules nor checkboxes: how each thing behaves comes from its type.

- **A param** is a state (mood, look, mouth). It stays until it is changed, and adds to everything. **A pose** is a still
  shape a param uses. **A clip** behaves by how it repeats:
  - **Gestures** play once or **hold**. They go one at a time, in order, and always end. The voice does not wait for them.
  - **The background** loops, goes back and forth or plays now and then. It goes on with the gestures and waits for nobody.
  - A gesture is always over the background, also one started later: what both move is the gesture's while it lasts.
- **Hold** (`loop: hold`): two marks in the clip, `holdFrom` and `holdTo`, make three parts: it comes in, goes round
  between the marks, and goes out. Turned off, or with another gesture waiting, it ends its round and goes out. Two marks at the
  same time hold still there.
- Nothing takes a gesture that waits out of the line but a new script. The one that plays ends: one that holds goes out too.
- **`smooth`**, a new curve: it goes through the key without slowing down, and stops only where the movement turns or ends. A
  loop, or a hold's round, that ends as it starts goes on through its ends too.
- `instructions` and the contract say how long each gesture is, so the AI can count them.
- To make characters (a guide, not enforced): a gesture leaves the rest and comes back to it; the mouth is the params' (the
  lipsync and the mood), so a gesture does not move it.
- Left out: physics live, base poses, a "the voice waits" checkbox, a new gesture taking the place of one that waits.

**Built** (2026-12-29), everywhere: schema, core, runtime and component, timeline (the marks on the ruler, and Round) and Live (a
gesture in line says "waits"), `aia clip --hold from,to`, `--ease smooth`, the guide, the contract (type `hold`) and
`instructions`. `aia render --say` says which gestures came late. Tried with the same 22 s script on Penguinasio, before and
after: gestures no longer blend into each other, and the holds come in and go out. A gesture turned off while it waits still
plays, one round. Making a character's holds is by hand: they need their way in and out keyed.

Next stages, in the order proposed, not debated in detail: drawing (`aia path`, done, below; masks, done, below; SVG import), rig (IK to make
poses), a reference character of whole body, and pieces reused between documents.

## Drawing: `aia path` (2026-12-29)

The first step of the drawing stage: free shapes with curves, without writing vertices.

- `aia path <doc> <layer> <id> --d "M… C… Z"` reads all of SVG's path data (absolute, relative, arcs) and saves editable
  points with handles. With Z, closed; without, an open line with no fill.
- **One part per path.** Closed outlines inside the biggest are its holes. Outlines apart, holes that overlap, and open lines
  together are refused, with the reason. A leaf or a drop gets points until it has 3 (2 do not close), with the same shape.
- **`--redraw`** corrects a part that is there. Its names, welds and bones go on: with as many points, in order; else to the
  nearest new point (up to a quarter of its size). The answer says where each went and what was lost. A weld stays where its
  point is. A shape that follows lines is not redrawn: its line is.
- `--points "200,120! 215,60 290,40! Z"` draws by the points alone (decision 24).
- Several parts in one step: several commands in one call (decision 24).

## Drawing: the Mask layer (decision 23, 2026-12-29)

A layer of its own, a sibling of Switch: a folder that changes how what is inside it is drawn. Nothing is added to groups.

- **The layer at the back is the shape; the ones over it show only inside it.** Another shape is another order. No
  properties, no invert, no several shapes: they come if they are needed.
- **The shape's outline is drawn over what it cuts, and its fill under it**, so a pupil never covers the line of its eye.
- The shape is what the shape layer fills (all its fills together; with none, its closed lines). Nothing there (hidden, or
  a variant that is only an open line, a closed mouth): nothing shows. An image as the shape cuts with its frame.
- **It works with strokes and fills (Create Shape), it does not replace them.** Their order inside the shape layer stays: a
  stroke that has a fill over it is still covered there. Ordering is for what lives in one layer and only has to be covered; a
  mask, for what moves and crosses the edge.
- What is cut does not count: a mask measures as its shape, sheets and exports are framed by what shows, and a click does
  not pick what is not seen. A layer asked for alone, without its shape, is drawn and measured whole.
- Found on the way: a layer with a shape made by Create Shape did not turn when it was animated with no origin set (its middle came
  out as no number), in any kind of layer. Fixed in `contentBounds`.

## Several commands in one call, and drawing by points (decision 24, 2026-12-29)

What slowed the AI down when it drew three whole characters: one call and one undo step for each part, and working out by
hand the handles of each curve. It had got around both with scripts of its own; now any AI has them.

- **The same commands as always, one on each line**: over MCP in the `command`, from a terminal with `aia run <file>` or
  `aia run -`. No variables, repeats nor conditions.
- **All or nothing, one step to undo.** Every line is read first, so what is badly written is said at once; then they run on
  a copy in memory (`batch` in `src/core/store.js`), each seeing what the ones before did, and it is saved once at the end. If
  the person changes the document meanwhile, it runs again on the new one.
- **One document per call.** `new`, `delete`, `import`, `image`, `export`, `undo` and `redo` are refused inside, with the reason:
  they cannot be undone, touch another document or give files. `render` only goes last, and its image comes back.
- **A short answer**: what is new, changed and gone, where the layers are, and what needs a look (something lost, not shown). A
  command says that apart in its result (`notes`). Questions (`bounds`, `at`) answer in their line.
- **`aia path --points`**: smooth at each point, `!` a corner, `Z` closes. The direction at a point is the one from its
  neighbor before to its neighbor after (as in the AI's own script, which drew better than weighing by the distances); the
  handles are as long as an arc's, so 4 points make a circle. Works with `--redraw`; saves ordinary vertices.
- **`render` crashed with a crop**: resvg ends the process on a cut or see-through layer far out of the picture. What paints
  nothing in the region is left out (`outOf` in `src/core/measure.js`), also in PNG, sprite and video exports.
- [Tried by an outside AI](ai-tests/2026-12-29-rita-corrections.md) correcting a finished character (longer legs, a neck, a
  warmer face): 44 calls, 8 of them changes: 5 accepted, with 54 commands inside, and 3 refused. It asked for, most useful
  first: `transform --move` of several layers at once; places on the artboard as input, or the layer's offset said by `bounds`;
  every wrong line of a call, not only the first that fails when run; the points of a part in the form `--points` takes; and
  commands for deleting a layer and sizing the artboard.
- **Answered (2026-12-29)**, all but the last:
  - **Every place a command takes is on the artboard**, as every place it says; the command turns it into the layer's
    coordinates. No flag to remember. Stored values stay as they are: vertices in `ops` and `show`, and `aia key`.
  - **`transform` takes several layers and parts, of any layers, as one piece.** A turned layer that would be skewed is refused.
  - **A refused call says every wrong line**: after one fails the rest runs on the copy, and what fails on the same
    things is said apart, as it may be only because of the first.
  - **`aia points <doc> <part | layer>`** gives the points as `--points` takes them, and the exact `--d` when they are not enough.
- Not done, noted: a stroke of varying width, making a mask or a group without `ops`.

## Bones that reach: Target and Reach (decision 25, 2026-12-29)

Arming Rita, the feet sank 10.6 px between two poses: angles do not advance at the hips' pace, and in Puppet clips and params
blend live, so no stored angle can keep a foot still.

- **Target, a bone's property (as in Moho).** The bone's tip reaches for another bone of its bone layer and its parent bone helps:
  two bones. It is solved last, over clips, poses and params, in one place (`src/core/ik.js`, from `skinned`), so the editor,
  renders, video, sprites, the runtime and the component have it. The target moves and turns as any bone.
- **At rest nothing moves**: a tip that does not touch the target's joint keeps the place it has at rest on it.
- **The side it bends to is the rest pose's**, always, so an almost straight leg does not jump; **Flip** gives the other. Too
  far, it goes straight and stays short: bones keep their length.
- **A target that hangs from the bones that look for it** (a foot) comes loose by itself, in its place, and it is said. Other
  circles, a bone in two Targets and a bone with no parent are refused.
- **Reach** only computes: it takes a joint to a place and saves plain rotations of the two bones above. In the editor, a
  checkbox of Manipulate Bones; by command, `aia reach puppet eat --at 0.5 wrist_r=420,310`, on the artboard.
- **In the editor**, Target and Flip are in the Inspector and, with Manipulate Bones and one bone picked, beside its name in the
  options bar: one control (`src/editor/targetControl.js`) in both.
- **In Design** the setup is what it is: moving a foot there leaves a gap from its leg, which is said; with Reach on, the leg is
  turned and saved with it.
- **By command**: `aia bone … --target foot_l | none`, `--flip`, `--no-flip`. Answers say whether it got there or how much it
  stayed short. The guide has the leg, Target or Reach, and how to cut a joint.
- **On Rita** (`prueba_rita_ik`): crouching with one key of the hips, the feet move 0.01 px (before: 10.6 with one key, 1.5
  with three and 35 values computed outside aia); the same with a breathing that sways the hips over it. Her legs are almost
  straight at rest, so hips that rise 6 px leave the feet 6 px short.
- Out, on purpose: chains of more than two bones, a bone that looks at another, weights between bones, bones that stretch, an
  animated Target.
- **Noted while arming Rita, not built**: a copy of a document with its own id (`aia copy`, or `import --id`); `aia edge` taking
  the points alone when the part is given; smooth points very close to each other make waves; moving a bone leaves the keys
  of poses out of date and nothing says so; the note about `--near` shows when `--near` was not used; an animated drawing order
  (an arm that goes from behind to the front); `--out` inside `aia run`.

## Smooth in the app, and mouths that can be read (decision 26, 2026-12-29)

Rita's gestures looked coarse in the app and fine in a video. The clips were the same; the app lost frames.

**What took the time** (Rita, in a window of 1440 × 900 on a laptop at 60 Hz): drawing her takes 1.5 ms. The rest was the
panels, built again on every frame: Layers in Live, the whole timeline while a clip plays, and a page layout each time the
canvas asked its own size. Now a frame moves only what moves: `onFrame` (`state.js`) in Live, `moveTimeline` in the
timeline, whose values are written 10 times a second (painting them on every frame alone took longer than a frame).

| | Before | After |
|---|---|---|
| Live with the script | 45 fps, 24 % of frames lost | 60 fps, under 1 % |
| A clip in the timeline | 25 fps, 59 % lost | 59 fps, 1 % |
| The component | already smooth | the same |

On a slow page the voice went on and the script did not: a frame moved it 0.1 s at most. While a voice is heard a frame now
moves it all the time that passed (`stepOf`).

**The mouths** (`src/core/mouthTrack.js`): they were chosen letter by letter, and a letter may sound for 25 ms. Now they are
planned for the whole piece that is heard, in seconds and not in frames, the same in the editor, `render --say` and the
component:
- Each shows for 0.07 s at least (two frames at 30 a second; only the very last may be shorter). One that needs more begins before its sound, not after; with
  no time for all, the lips that shut (m, b, p) stay first, then the vowels.
- Between two shut lips the mouth has time to open. In very fast talk some shut lips are left out, or it would not open.
- A silence of 0.1 s or more in the sound shuts it, also inside a last vowel that the voice makes long.

| At 30 fps | Rita's script, Elena | Another text, Pablo | Another, Mateo, faster |
|---|---|---|---|
| Mouths of one frame | 18 → 0 | 30 → 0 | 15 → 0 |
| Frames with the lips shut (m, b, p) | 4 → 9 | 42 → 56 | 5 → 10 |
| Seconds open in silences | 1.12 → 0.38 | 0.65 → 0.16 | 0.55 → 0.13 |

Not judged by ear yet. The babble says a syllable at a time and only gives its vowel's moment, so its lips do not shut
at an m, b or p, as before. **Asked for by Rita's trial, not built:**
- A Puppet video with its voice (`aia export --say`); `render --say` with the times of the character's own voice.
- Moving all of a clip's keys from a moment on (`aia clip … --insert 0.1 --at 0.95`), to make a look longer.
- Where a part goes and how fast, frame by frame (`aia bounds … --times`, or a trail in `render`).
- Moments where a hold clip may leave inside its loop: now it ends the turn it is in, up to 2.4 s with a long one.
- A shorter answer of `aia reach` (it repeats all the clip's keys), and switches and groups without `aia ops`.

## Guides to design and to act (decision 27, 2026-12-29)

`aia guide design` (before drawing) and `aia guide acting` (before animating): the guides said how to use the tool, not what
makes a character good. They are advice, which the tool never checks nor refuses, in our own words, each piece with the
command to see it. `guide start` and the MCP's instructions lead to each one when it is time.
- **Design**: who it is and what it is for (asking three short questions at most), shapes from its trait, the whole figure
  first as a shadow, few colors told apart by their light, no mirror, made to move.
- **Acting**: whoever is not acting is still, poses before movement, one idea at a time, prepare, arrive and stop with one
  part at most going past. The examples of a body that breathes all the time left the other guides.
- **`render --silhouette`**: all that is drawn, black on white, also in a clip or a script.
- The times are to start from: they come from Rita's gestures and from measuring one episode of a series.
- Sources, for the ideas: Erik Fountain's storyboard notes for Adventure Time, Toon Mentor and IIT Bombay on character design,
  SIGGRAPH's summary of the animation principles, and TV riggers in Toon Boom's and Cartoon Brew's articles.
- [Tried by an outside AI](ai-tests/2026-12-29-cactus.md) with a one-line request: a grumpy cactus that greets
  (`prueba_ai_cactus`), about 95 calls. It found both guides by itself. Most of the advice changed the drawing: two colors
  that melted in gray, the brows too big, the action beside the body. Corrected after it: `bind --near` tearing a wide trunk,
  an arm out of the picture between two poses, a blink that lasted 1 s, tracks that join late, characters with no legs.
- **It asked for, not built**: a check of a whole clip against the artboard; several poses in one picture, and strips in rows;
  `bind --near` among some bones only, and what each point got in the answer of `run`; `aia key --pose`; a clip made by
  `aia key` that ends at its last key; masks, switches and a layer's opacity without `ops`; many small lines in one part.

## Drawings per second (decision 28, 2026-12-29)

The user chose, comparing videos of Rita, the look of animation on twos, for the whole drawing at once. `drawingsPerSecond` is a
property of the artboard: Every frame (as always), 15 or 12; in the Inspector, or `aia drawings`. It is the document's, so it looks
the same in the timeline, Live, `aia render`, videos, sprites and the component.
- **One place**: `src/core/drawings.js` says which drawing is seen, and `evaluate` uses it. What keys or edits asks for
  the `exact` moment; `aia bounds` measures what `aia render` draws.
- **A key shows in the drawing nearest to it**, when drawn: the stored keys never change and there is no magnet. At 15 a pose may
  come up to 0.033 s off its key. The key at the end of a clip shows in the first drawing from there on, so a blink of
  0.12 s shuts and opens at 12 too. Two keys of a track with other values in one drawing: the last is seen, and the timeline
  and `aia` say which is not.
- **Rounds** (loop, pingpong, hold) that are not a whole number of drawings keep their pace: each round's keys go to its own drawings.
- **Live**: a gesture starts on the next drawing (under 0.07 s later), so it goes through the same ones each time and all
  changes together. The live layer keeps the moment of each drawing (`frame` in `live.js`), the same at any frame rate, and the
  editor and the component draw nothing in between. What an app sets shows in the next one.
- **Mouths** last a drawing and 0.01 s at least, for the sound's clock; they change at the drawing nearest to the sound, at once.
- **Stopped, the timeline shows the exact moment**, where the keys are; playing, the drawings. A still `aia render` shows the
  drawing nearest to its time, and says so.
- A video at 30 fps does not divide by 12: `aia` and Export say it, and do not forbid it.
- Checked with a copy of Rita and her script with voice, at 15 and at 12: the 6 blinks shut whole and the 4 closings of the
  lips are seen, as on every frame.
- Not in it: drawings per key or per layer, squash and stretch.
- Also in **Project Settings** (the user asked, 2026-12-29), in Animate and Puppet too: only what changed there is saved, in one step.
- **Space plays and stops** (same day): a tap does what Enter does with the open clip, and in Live the script's ▶ Act / ■ Stop; held,
  or with a drag, it moves the view as before, so it is decided on letting it go (`spaceTap.js`). In fields and dialogs it is theirs,
  and Bind Points keeps it with a bone and points picked.

## Touching up by hand: keys and bound points (2026-12-30)

Three things the user found while touching up a character's clips:
- **Points, parts and layers bound to bones are edited where they are seen** in Animate and Puppet. Before, the tools painted and
  moved them where the setup has them. `seenDoc` (`state.js`) is the working document posed; the Transform tools and
  point editing measure on it, and `unposedVertices` (`skeleton.js`) takes what they change back to before the bones, which is what
  a clip keys. Points that did not move are no longer keyed along. In both modes a dropped point does not weld (that is Design's).
- **Several keys, as in Moho**: a drag on the rows picks the ◆ in its box, Shift adds or takes out, and a drag, the curve and
  Del act on all of them. A ◆ of All keys is its whole moment. The playhead is scrubbed on the ruler; a click on the rows moves it.
- **Copy, cut and paste keys** (Ctrl+C, Ctrl+X, Ctrl+V, or the buttons): the first goes to the playhead, in the same clip or another;
  a key already there is replaced, and the clip gets longer if they need it.

Left: `aia` has no command to copy keys from one moment or clip to another (only `--pose`), nor to move several together.

## A voice that acts (decision 29, 2026-12-30)

The user brought a study with prototypes (not in the repo) and decided: **one model that speaks, Tiny-TTS**,
instead of Kitten, with all its voices; and **separate marks**: `{mood}` and the like, named by each character, move the drawing, and
`{voice: scared}` only the voice, from one fixed list. Turning speech into text came after, in decision 30.

**Built, and given whole** (the user, 2026-12-30: in the repo, the web and the installer; if there is a problem, it is taken out):
`voice: expressive`, beside the normal one until that one goes.
- **23 speakers**: `man` and `woman` act best; 21 more, with names of ours (theirs are Gemini's; `NAMES` in
  `tools/tinyVoice.js` pairs them). `voicePitch`, `voiceSpeed`, and `voiceIntensity`
  (0.4 to 1.3: how much it acts). It speaks Spanish. In Puppet's Character panel, or `aia voice <doc> expressive`.
- **`{voice: manner}`**: 23 manners (`src/core/manners.js`), the same for every speaker; it lasts until the next one. How each speaker
  does each manner is decided in `tools/tinyVoice.js`, which fails if one has no way. An unknown manner is a problem that lists them;
  a voice that does not act leaves the mark. No param or puppet clip may be called `voice`.
- **Pieces**: cut where the manner changes, and sentences under 4 words go with the one beside them, as the model is bad at them alone.
  When a script streams in, a short one waits 0.3 s for the next. Laughs and sobs have no letter, and the mouth opens with them.
- **Loudness**: a whisper keeps under half (in decibels) of its distance to a shout; whole, it is 18 dB under and is not heard.
- **Pitch and speed apart**: the model takes a pace (`tools/onnxPace.js` adds that input to it); the pitch is how fast it is played.
- **Files**: `expressive.voice` and `expressive-2.voice`, 60 MB, with the engine, its worker (`src/core/tinyEngine.js`) and the licences.
  In git each new version of them adds 60 MB for good, so they are made again only when it is worth it. `node tools/tinyVoice.js <folder>` makes them.
- Checked on one sentence of 12 words, heard back by a speech recognizer (tinyasr): the 23 speakers with no manner, `man` and `woman` in all
  23, and two stars in five. All words right but in two: `man` laughing and `man` villain lose 3. On the CPU it takes 0.4 to 0.8 of
  what it lasts. In Live, with a copy of Pip: first sound 1.2 s after Act once loaded, the `{wait}` as long as asked, face and voice
  changing together. **By ear, nobody has judged it in the app yet.**

- **What an AI is told**: the component's `instructions` and `aia contract` say the voice and, for this one, its mark and manners.
- **Component**: `pip.js` with `pip.voice` and `pip-2.voice` beside it (a .zip in the editor); the test page has it inside and weighs 80 MB.
  Tried in a browser with Rita: it loads both files and says the script to its end.
- **To take it out**: the two files, `NOTICE.txt`, `expressive` in the schema and what uses it. The files stay in git's history, which has to be
  written again to lose them.

**Left, in order:**
1. The user listens to it, and the manners that do not convince are changed in `tools/tinyVoice.js`.
2. **The terms** (read 2026-12-30; not legal advice). The user knows the risk and gives it anyway.
   - Tiny-TTS is Apache 2.0, weights too: its card says so, and its makers repeated it in the model's discussion 1. It may be shipped, changed
     and sold, with the licence, the credit and what was changed.
   - What is under it: 21 of its voices learned from Gemini's. Gemini API's terms (2026-03-23) forbid using it for models that compete with it, or to
     replicate it; Google's general ones (2026-07-30), using what its AI makes to develop machine learning models. They speak to who uses Google's services,
     not to who gets a model made by others, and say nothing of that case. Apache comes with no warranty that its makers could give it.
   - Its data is probably LAION's `gemini-2.5-pro-tts-voice-profiles` (CC BY 4.0): the same 21 voices, 4 languages and 59 scores, and hours that
     fit. Tiny-TTS does not name it. The recordings of `man` and `woman` are private, and it says nothing of the people's consent.
   - Done: our own names for the 21, and credit to Scicom and LAION in `public/voices/NOTICE.txt`. Left: the user asks Scicom about both sources.
     For something that is sold, a lawyer first.
3. Then Kitten goes: `normal`, its speakers and its file. The documents that use it need another voice.
4. Later: sounds alone (`{sound: laugh}`).

## Ears, and what a component takes (decision 30, 2026-12-31)

The character hears (speech into text, tinyasr), and **its voice and its ears are options of the component**. It still calls no AI: the
app connects its own.

- **In the component** (`src/runtime/listening.js`, `ears.js`, `src/core/turns.js`): `listen({ onHearing, onSaid, onProblem })` gives the text as it
  is understood and each finished turn; `stop()` lets the microphone go. It does not hear itself: what comes in while it talks, and 0.3 s
  after, is dropped. A turn ends at 0.7 s of silence, 1.1 s when the sentence does not sound finished, and never while there is sound left to
  go through. Without ears, nothing of them is in the files.
- **Live**: 🎙 Talk to it shows what was understood. It does not answer: the editor has no AI.
- **Export → Component**: Voice (on if it has one) and Ears (off), with their weights; `--voice none` and `--ears` in `aia export`.
- **The .zip**: the component, its files, `README.md` (how to mount it, for an AI; it changes with the options), `example.html` (a whole
  conversation with a pretend AI) and `LICENCES.txt`. Made in `src/core/componentKit.js`.
- **Every file is named whole** in the component (`new URL('./pip-2.voice', import.meta.url)`), or Vite and the like leave it out of the build. It
  happened with the voice's second file.
- **Files**: `tinyasr.ears` (the model) and `tinyasr-2.ears` (two engines, Silero VAD, licences), about 35 MB, in `public/voices/`. Two, as
  the voice has; `node tools/ears.js <folder>` makes them, and `NOTICE-ears.txt` says whose they are.
- **Who it is, apart** (the user, 2027-01-01): `instructions` is only the technical part, how to move it. Its personality is a free text of the
  document (Puppet's Character panel, `aia personality`), and goes in the .zip as `personality.md` if its box is checked: the app uses it,
  changes it or leaves it out. It is never inside the component nor the `.aia`.
- **Export in tabs** (Design, Animate, Puppet, Project file), open on the mode you are in: together they were too much at once.

**Checked** in headless Chrome with a pretend microphone and the prototype's recordings, in Spanish: the example, a Vite build, the test page opened
from the disk, and Live. Turns closed about 1 s after the sound. **Not tried:** a real microphone, other languages, phones, Safari, Firefox,
the installed app.

An AI with only the .zip mounted it in an app of its own: 8.5/10, and what confused it is fixed ([report](ai-tests/2027-01-01-component-zip.md)).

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
| 1 | Curved shapes are hard. With `rect` and `ellipse` the character looks made of boxes. Hair, a hand or a nose profile has no direct way. It asked for a `path` command with Bézier curves, or importing an SVG stroke as editable parts. | Paths with curves exist, through `aia ops` and `aia guide paths`. There was no `aia path` command then, so the help never offered it beside `rect` and `ellipse`. The 2026-11-25 test and the Pip trial (open topic 7) hit the same wall. | **First.** **Done:** `aia path`. Next: importing an SVG as editable parts. |
| 2 | One part per call: about 25 calls just to draw. It asked to make several rects or ellipses in one command. | `aia ops` takes a batch of any size as one step. `rect` and `ellipse` make one each, and `guide start` does not say to batch. | **Said** in `guide start` and in the help of `path`, `rect` and `ellipse` (2026-12-29). Possibly `--many` on the sugar commands. |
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
- **7. An AI-ready character** (mostly settled by [decision 21](#the-puppet-as-a-component-decision-21-2026-12-27)):
  what comes with the `.aia` and what each app has to write. It came from the Pip
  trial (2026-12-18). Candidates:
  - `set()` with a duration;
  - a "ready for AI" check;
  - better drawing by commands.
- **Lip sync in Animate** (the person, 2026-12-30). A scene has no sound and takes no params, so the text does not move its mouth: for the
  trial scene of the presentation, a script outside the app keyed the mouth's switch from the recorded voice (57 keys in 13.6 s), and
  the voice was added to the video afterwards. To debate: a sound or a said line on the timeline, heard while it plays; the mouth's keys
  made from it, and made again when it moves; the sound in the exported video.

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
- A closed line of 2 points is not drawn closed. Open lines are made with `aia path`, without Z.
- Layer opacity for layers other than images, pasting a picture from the clipboard, deleting assets no layer uses.

**Animation and Puppet**
- In Animate and Puppet, tool handles show points where the setup leaves them, not where bones move them.
- v1's Poses list in Puppet (poses are puppet clips for now).
- A strip over a param's values in `render`.
- Lottie export (decision 17).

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
- `src/editor/state.js` (968 lines; Live and its script can leave it) and `renderTimeline` (378); `boneTools.js` (882), a file per tool.
- Said more than once: `short` (five copies: `contract.js`, `scriptEdit.js`, `puppetPanels.js`, `scriptView.js`, `timeline.js`), `parentBone`
  (editor and server), the HTML `escape` (four), and the list of voices (the schema and `speakers.js`).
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
21. [The puppet as a component](#the-puppet-as-a-component-decision-21-2026-12-27): one `.js` with its contract, driven by
    a script of text with marks. Built, with a voice of the character's own.
22. [Puppet's gestures](#puppets-gestures-decision-22-2026-12-29): clips that hold, one gesture at a time.
23. [The Mask layer](#drawing-the-mask-layer-decision-23-2026-12-29): the layer at the back cuts the ones over it.
24. [Several commands in one call, and drawing by points](#several-commands-in-one-call-and-drawing-by-points-decision-24-2026-12-29).
25. [Target and Reach](#bones-that-reach-target-and-reach-decision-25-2026-12-29): two bones that follow another one, solved
    live; and taking a joint to a place with plain keys.
26. [Smooth in the app, and mouths that can be read](#smooth-in-the-app-and-mouths-that-can-be-read-decision-26-2026-12-29):
    a frame moves only what moves, and the mouths are planned over what is heard.
27. [Guides to design and to act](#guides-to-design-and-to-act-decision-27-2026-12-29): `aia guide design` and `acting`,
    advice with the command to check it, and `render --silhouette`.
28. [Drawings per second](#drawings-per-second-decision-28-2026-12-29): Every frame, 15 or 12 for the whole drawing;
    each key shows in the drawing nearest to it.
29. [A voice that acts](#a-voice-that-acts-decision-29-2026-12-30): Tiny-TTS instead of Kitten, and `{voice: scared}` for the voice
    apart from the marks of the drawing. In Live, and in the component.
30. [Ears, and what a component takes](#ears-and-what-a-component-takes-decision-30-2026-12-31): speech into text in the component, voice and
    ears as options, and a .zip that another AI can mount.

## How we work

- New decisions and each step's notes go **here**, kept short. A decision that needs more than a few lines gets its
  own file in `docs/` and a line here. rebuild.md is not added to any more.
- AI tests go in `docs/ai-tests/`. Those of the rebuild, its audit and v1's records were taken out on 2027-01-01: they are in git (`babb1fe`).
