# AI test: a talking owl as a component, with its own voice

## Setup

- Date: 2026-12-28. Branch `puppet-component`, uncommitted work on top of `ab9d494`. The tester is an AI that only uses
  `node bin/aia.js …` and reads the PNGs `aia render` writes. No source, schema or docs were read (only the opening of
  `docs/ai-tests/2026-12-18-export.md`, for the format of this report).
- As the app's developer it read the notes at the top of the exported `.js` and imported it from Node.
- Documents: `prueba_ia_owl` and `prueba_ia_empty`, both deleted at the end. Exports went to a temp folder.
- **Not tested**: the sound (the tester cannot hear), and the component and test page running in a browser. Of the page
  only the HTML was looked at.

## Task

"Make me a small, simple owl that my web app can use as an assistant. It should blink and breathe, have at least three
moods, wave, nod, move its mouth when it talks, and speak out loud in Spanish. Then give me the component for my app and
a page to try it, and tell me what I put in my AI's prompt so it can drive the owl."

Then the mistakes an AI would make: unknown marks, misspelled voices and speakers, a voice with no lipsync, an English
script with the normal voice, odd pitches, a component from a document with nothing to drive.

## Result

**Done**, as far as it can be checked without sound or a browser. About 200 commands; the store counted 113 steps on the
owl. 27 were refused: 8 unplanned, 19 on purpose.

- Drawing: body, head, wings, brows, cheeks, a switch `mouth` with 6 beaks, 4 bones.
- Clips: `blink` (now-and-then), `breathe` (loop), `wave`, `nod`.
- Params: `mood` (neutral, happy, sad, surprised, thinking), `look` (a pad), `viseme` (lipsync: rest, a, ei, o, u).
- Voices: `normal --speaker elena --pitch 1.2 --speed 1.05` and `babble --pitch 1.5 --speed 1.1`, each exported as a
  component and a test page. Normal: a `.js` of 322 KB, a `.voice` of 13.7 MB, a page of 18 MB. Babble: 814 KB and 819 KB.
- Three visible fixes: the nod and the breathing moved the head sideways (defect 5), and the wave left the artboard
  (the tester's own drawing).
- Three scripts written from `instructions` ran in `render --say` with no ignored mark.

## What went wrong or was hard: defects

| # | What | Command and answer |
| --- | --- | --- |
| 1 | **A misspelled flag is ignored, and the answer reads as a success.** `export` refuses unknown flags; `voice`, `param`, `render` and `ellipse` do not. An extra word is ignored too. | `aia voice D normal --speeker pablo` → "speaks with the normal voice (elena, …)". Same with `--voice pablo`, `normal pablo`, `--pich 2`, `param D mood --descripton x`, `render D --sy "hola"`, `ellipse … --fil red`. |
| 2 | **The component's import line names a file that is not there**, with babble or no voice and `--out`. With the normal voice it is right. | `aia export D --format component --out …/owl.js` saves `owl.js`; the answer calls it `prueba_ia_owl.js`, and its top says `from './prueba_ia_owl.js'`. |
| 3 | **With the Spanish-only voice, the example is in English**, in `instructions` and as the script the test page opens with. The prompt says "Write in Spanish" and then shows English, and the first click on Act gives English to a Spanish voice. | "Example: Hello! {wave} I was waiting for you. {wait: 0.5} {mood: happy} It is good to see you." |
| 4 | **Nothing warns about a character that cannot act.** A voice on a document with no lipsync does not say that the mouth will not move. A document with contract `{}` exports with no notice. | `aia voice prueba_ia_empty normal --speaker pablo` → "speaks with the normal voice"; the export then writes 14 MB, and its `instructions` offer only `{wait}`. |
| 5 | **A child bone's x, y are along and across its parent bone, and no help read says so.** The guide says it of rotation only. With an upright spine, `neck.y` moves the head sideways and `neck.x` moves it up. | `aia key D nod --at 0.18 neck.y-=14` moved the head to the left. Only the render showed it. |
| 6 | **Values out of range are changed without a word**, while other bad values are listed under Ignored. | `{look: 5, 0}` plays as 1,0; `{wait: 99}` waits about 30 s. |
| 7 | A clip that is going out is labeled as coming in. | `render --live "0 play wave" --times 1.1` → "wave 50 % coming in (1.1/1.2 s)". |

## Refusals: did the message say what to do?

| Command | Message | Helpful |
| --- | --- | --- |
| `ops` with `"fill": "none"` (unplanned) | `fill must be a color like "#ff8800"` | No: it is `null` here, and `none` in every other command. |
| `transform D eyes --rotate 0 --around 200,153`, 4 layers (unplanned) | `"eyes" is not a part: layers turn one at a time, around their origin` | No: one layer was given; the problem is `--around`. |
| `transform D brow_l --rotate 0` (unplanned) | `Say what to do: --move dx,dy, --rotate deg, …` | No: `--rotate` was given; 0 counts as nothing. |
| `bind` and `show` of a layer from the failed batch (unplanned) | `has no object "brow_l"` | Yes |
| `voice D robot`, `Normal`, `pablo` | `Operation 1 (set "meta"): voice must be one of: none, normal, babble` | Yes, though "Operation 1 (set "meta")" means nothing to who typed `voice`. |
| `--speaker sofía`, `carlos`, `Pablo` | `voiceSpeaker must be one of: sofia, elena, pablo, mateo` | Yes; an accent or a capital could just be accepted. |
| `voice D --speaker elena` (no voice), `babble --speaker mateo` | `--speaker is for the normal voice: aia voice <doc> normal --speaker mateo` | Yes |
| `--pitch 5`, `0.1`; `--speed 3` | `voicePitch must be at most 2` / `at least 0.5`; `voiceSpeed must be at most 2` | Yes |
| `--pitch agudo`, `-1`, `0` | `--pitch must be a positive number` | Partly: the range is not said. |
| `render --say ""` | shows an example | Yes |
| `export --format component` with ids, `--background`, `--speaker`, or a folder as `--out` | says what to change | Yes |

Bad marks are not refused: they are listed. `{dance}`, `{mood: angry}`, `{mood}`, `{viseme: a}`, `{wave: 3}`,
`{look: left}`, `{wait}`, `{wait: mucho}`, `{p_happy}`, `{"clave": 1}` and an unclosed `{nod` were each ignored with a clear
reason. `{Wave}` and `{MOOD: Sad}` work. `[wave]` is spoken as text, with no hint.

An English script with the normal voice gets no notice from `render --say`. `aia voice` does say "write its scripts in
Spanish" when the voice is chosen.

`createPruebaIaOwl(null)` in Node gives a clear error with the right call.

## The instructions, read as the AI that gets them

Enough to write valid scripts: every mark with its values and its rest, where to put it, and that what it sets stays.
What they lack:

1. An example in the voice's language (defect 3).
2. **Who starts the background.** `{breathe}` and `{blink}` are off at the start, and nothing says to begin with them unless
   the author wrote it in the descriptions (the tester did). The example leaves them out. The notes at the top of the
   `.js` do not show the developer how to start them once, such as `perform('{breathe} {blink}')`.
3. How many marks to use, and that a mood should go back to its rest when it no longer fits.
4. That an action takes its seconds, so two marks together overlap.
5. A good name: they say "prueba_ia_owl" until the document is renamed. Setting `name` through `ops` on `meta` fixes the
   prompt, but the function stays `createPruebaIaOwl` (from the id). `aia help export` does not mention either.
6. Which places of a pad are empty. `{look: 1, 1}` is offered as valid, but with no pose at `up_right` the eyes go back to
   the center. `aia param` warned the author; the AI is never told.

## Parity

No list of editor actions was given. For this task:

| Action | By command |
| --- | --- |
| Draw, rig, clips, poses, params, lipsync | Yes |
| Choose the voice, speaker, pitch and speed | Yes, `aia voice` |
| Try a script | In pictures and times only, `render --say` |
| **Hear the voice, or get its real timing** | **No.** The help says the times are "a calm voice's". |
| Export the component and the test page | Yes |
| Rename the document | Only as a set op on `meta`; there is no command |
| Read the instructions for the prompt | Only by exporting the component and importing it |

## Wishes, most useful first

1. `aia contract <doc> --instructions`: the prompt text without exporting, to refine the descriptions.
2. `aia check <doc>`: ready for an app? No lipsync, options with no pose, missing descriptions, empty pad places,
   nothing to drive.
3. `render --say … --voice`: the real times of the chosen voice, or a sound file for the person to hear.
4. A notice when a script does not look Spanish and the voice is normal.
5. `aia key … neck.up+=10`, or a move in artboard units, for bones.
6. A command to name the document, saying that the prompt uses that name.
