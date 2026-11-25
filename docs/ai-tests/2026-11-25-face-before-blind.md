# AI test: a measured cartoon face, built blind, "before" baseline with the `aia` CLI (2026-11-25)

**Setup.** An AI agent with only `node bin/aia.js …` (no repo files, no source) and **no vision**: it ran
`aia render` once but never looked at the PNG. Everything it knew about the drawing came from text: `aia help`,
`aia help <command>` (ellipse, show, at), `aia guide` (start, ops, paths, points), command answers, `aia show` and
`aia at`. This is the "before" baseline of the stage on placing and measuring; the same task will be repeated after
new seeing/measuring commands are added.

**Task.** In `prueba_ai_face_blind_before` (left in place, to be measured afterwards), on the default 800 × 600
artboard: a skin-colored oval head 300 × 360 centered on the artboard; two ears (≈50 × 80) touching the head, centered
at eye height; two white eyes 60 × 40 with dark pupils, centers at 40 % of the head's height and 30 % / 70 % of its
width; a nose ≈30 × 40 at the center of the head; a red mouth 120 × 30 centered at 75 % of the head's height; dark
hair covering the top 20 % of the head, not going outside it by more than 10 units. Symmetrical, parts named. Then
list each part's box and how sure I am of it.

**Result: done, about 63 commands, 11 of them changing the document (11 undo steps), 0 refused** (one expected
"There is no document …" from deleting a document that did not exist yet). All parts are in one vector layer `face`,
bottom to top: `ear_l, ear_r, head, hair, eye_l, eye_r, pupil_l, pupil_r, nose, mouth`. Every part except the hair
is an `aia ellipse --box`; the hair is one `ops create` path of 5 vertices plus `aia curve` on the middle three.
The document was left as asked.

### Where I believe each part is

Boxes are the geometric outline (without half the stroke width). Head center (400, 300); head box 250,120 → 550,480.

| Part | Box x, y, w, h | Sure | How I checked |
| --- | --- | --- | --- |
| head | 250, 120, 300, 360 | very | `--box` given; `show` vertices at 400,120 / 550,300 / 400,480 / 250,300; `at 400,115` empty, `at 400,118` head |
| ear_l | 205, 224, 50, 80 | very (box); fairly (touching) | `show`; head edge at y = 264 is x ≈ 253.0 by math (150·√(1−0.2²)); ear spans to 255, so ≈2 units overlap, behind the head. `at 250,264` / `255,264` list head over ear_l |
| ear_r | 545, 224, 50, 80 | very (box); fairly (touching) | mirror of ear_l (400 − 255 = 545 − 400 = 145); `at 545,264` / `547,264` list head over ear_r |
| eye_l | 310, 244, 60, 40 (center 340, 264) | very | 250 + 0.3·300 = 340, 120 + 0.4·360 = 264; `at 340,264` = pupil_l, eye_l, head |
| eye_r | 430, 244, 60, 40 (center 460, 264) | very | 250 + 0.7·300 = 460; `at 460,264` = pupil_r, eye_r, head |
| pupil_l | 331, 255, 18, 18 (center 340, 264) | very | `--box`; `at` as above |
| pupil_r | 451, 255, 18, 18 (center 460, 264) | very | `--box`; `at` as above |
| nose | 385, 280, 30, 40 (center 400, 300) | very | `--box`; `at 400,300` = nose, head |
| mouth | 340, 375, 120, 30 (center 400, 390) | very | 120 + 0.75·360 = 390; `at 400,390` and `at 345,390` = mouth, head |
| hair | ≈ 272, 117, 256, 79 (bottom edge y = 196, corners at x 274.1 and 525.9, top 117) | fairly | hand math on an ellipse 153 × 183 around the head center, then Bézier midpoints by hand (≈1–3 units outside the head on the arc); `at 400,190` hair; `at 400,200` head only; `at 300,160` hair only (outside the head, ≈6 units horizontally); `at 290,160`, `268,196`, `400,112` empty |

Symmetry: checked by reading the numbers in `show` (mirrored x around 400, mirrored handles on the hair). Very sure.

## What went wrong or was hard

| What | Why |
| --- | --- |
| **No way to ask a part's box** | `show` gives vertices and handles, not the drawn bounds. For ellipses made with `--box` I knew the box because I gave it; for the hair (a curved path) I had to compute Bézier points by hand to know its real extent. A `bounds`/`box` answer per part (geometry and with stroke) would have replaced most of my math. |
| **"Touching" and "does not go outside by more than 10" cannot be measured** | There is no distance, overlap or "how far is A outside B" command. I computed the head's edge at y = 264 with the ellipse formula, and the hair overshoot with Bézier midpoints, then poked with `aia at` on a few places. Each `at` answers one point, so finding an edge is a manual bisection (I did ~25 `at` calls). |
| **`at` has an unstated tolerance** | `at 250,264` lists `head` although the head's outline is at x ≈ 253 (stroke 3, so it reaches ≈251.5); `at 258,264` lists `ear_l`, whose edge is at 255. The help says "near a stretch its stroke draws" without saying how near (it looked like ≈3–4 units). For measuring edges this matters: I cannot tell a hit on the fill from a hit within the tolerance. |
| **`at` says "an element", not fill or stroke, for plain parts** | For shapes it names fill or stroke; for an element it only says the part is there. Whether a place is inside the fill or just on the stroke is what I needed for "touching". |
| Is an 8-point `ellipse` a true ellipse? | I assumed it is close enough to use the exact formula (4/8 Bézier points with k ≈ 0.5523). Nothing says how far it deviates; I trusted it. |
| Artboard size is not in `show` | `meta` only had the name; width/height were defaults and not printed. I relied on `help new` (`--width 800`) until `render` printed "800 × 600 px". |
| `show` hides default values | The hair's `strokeWidth: 2` was not shown (it equals the default, per the guide). Fine once known, but when reading a part I cannot see its effective stroke width, which affects the drawn bounds. |
| Hair outline by hand | No command draws "the top part of the head" or clips a shape to another; I wrote the 5 vertices myself and smoothed them with `aia curve`. The `curve` handles are chosen by the tool, so the real curve had to be re-derived from `show` to check the overshoot. |

## Placing and checking without seeing

- **Working out positions.** All by mental arithmetic from the task: head box from the artboard center; eye, nose and
  mouth centers as percentages of the head box; ear height from the eye line; ear x from the ellipse equation at
  that height (x = 400 ± 150·√(1 − ((264 − 300)/180)²) ≈ 400 ± 147); hair as an arc of a slightly larger ellipse
  (153 × 183) cut at y = 196, with the cut points computed from the same equation.
- **Checking.** (1) `aia show` to read back the vertices and handles the commands wrote (exact numbers, good for
  symmetry). (2) Hand evaluation of Bézier midpoints to estimate how far the hair goes outside the head (≈1–3 on the
  arc, ≈6 horizontally near the sides). (3) `aia at x,y` as a probe: about 30 calls to confirm order (what is on
  top), that the ear and head overlap, that the hair covers y = 120–192 at the center and that nothing is drawn just
  outside the hair or the head top. (4) `render` only to confirm the artboard is 800 × 600 (its answer text), never
  looking at the image.
- **What I could not verify.** The exact hair overshoot along its whole outline (only spots); the exact amount the
  ears overlap the head (only "both are at this point", with an unknown tolerance); whether the hair's straight
  bottom edge looks like hair or like a cap; whether the proportions look like a face; whether colors read well
  together (skin `#f2c7a0`, hair `#3a2414`, mouth `#d62828`); whether strokes overlap each other in an ugly way (the
  head's top stroke under the hair, the ear strokes where they meet the head).
- **Tools that would have helped**, most useful first:
  1. `aia bounds <doc> <part>…`: each part's box on the artboard (geometry, and with stroke), and the union.
  2. `aia measure <doc> <a> <b>`: gap / overlap between two parts (min distance, overlap area or depth, "touching"),
     and how far A goes outside B.
  3. `aia at` with a stated tolerance option (`--exact`) and "fill" vs "stroke" for elements too.
  4. A text layout summary (`aia describe` / `show --boxes`): every part with box, center, order and colors, so a blind
     AI can review the whole picture in one read.
  5. A symmetry check: "is part X the mirror of part Y around x = 400" with the largest difference.
  6. `aia show` printing effective values (stroke width, artboard size) on request.

## Parity

No list of editor actions was given for this stage. Relevant to measuring, the editor shows positions and sizes by
eye (and the person sees overlaps directly); by command: drawn position of an exact box: yes (`--box`); reading a
part's box back: **no command** (only raw vertices via `show`); what is at a place: yes (`aia at`, one point per
call, unstated tolerance); distances / overlap between parts: **no command**.

## Higher-level commands I would have wanted

1. `aia bounds` (per part and union, with/without stroke).
2. `aia measure` between two parts (distance, overlap, outside-by).
3. `aia show --boxes` / `aia describe`: a compact text picture of all parts (box, center, order, fill).
4. `aia ellipse --center x,y --size w,h` (I converted centers to boxes every time).
5. A clip or "inside of" option to draw a shape limited to another (hair inside head plus a margin).
6. `aia at --exact` and fill/stroke for elements.
