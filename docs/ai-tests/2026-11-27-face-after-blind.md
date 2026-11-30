# AI test: cartoon face, without vision (after the "place and measure" stage)

## Setup

- Date: 2026-11-27. Branch `rebuild`. The tester is an AI that only uses `node bin/aia.js …` and **cannot see
  images**: `aia render` was run once, but the PNG was never read. Everything below comes from text (help, guide,
  command answers, `aia bounds`, `aia at`).
- Document: `prueba_ai_face_blind_after` (left in place on purpose, to be measured afterwards).
- Same task as `2026-11-25-face-before-blind.md` (that report was not read, to keep this run independent).

## Task

Front-view cartoon face on the default 800 x 600 artboard, centered: head oval 300 x 360 (skin); ears each side
touching the head at eye height, about 50 x 80; two white eyes with dark pupils, centers at 40% of the head's height
and 30% / 70% of its width, 60 x 40 each; nose about 30 x 40 at the head's center; red mouth 120 x 30 centered at 75%
of the head's height; dark hair covering the top 20% of the head, not going outside it by more than 10 units.
Symmetrical, parts named.

## Result

Done. About **58 commands** in total: 10 reading help/guide, ~12 that draw or change (ellipse, rect, copy, ops,
order), 1 `bounds`, 28 `at` probes, 1 `render` (not looked at), plus `list`, `new`, `show`, `history`.
**1 refused**: `aia delete prueba_ai_face_blind_after --yes` before creating it ("There is no document
"prueba_ai_face_blind_after"") — expected, harmless, and clear. No operation was refused.

Layers, bottom to top: `face` (ear_r, ear_l, head), `features` (eye_l, pupil_l, eye_r, pupil_r, nose, mouth),
`hair_layer` (hair). "_l" is the artboard's left (smaller x), the viewer's left.

### Where I believe each part is

Taken from `aia bounds` (boxes without stroke) and cross-checked against the arithmetic of the task.

| Part | Box x,y,w,h | Center | Sure? | How checked |
|---|---|---|---|---|
| head | 250,120,300,360 | 400,300 | Very | bounds = target box (artboard center 400,300) |
| ear_l | 208,224,50,80 | 233,264 | Very (box); fairly (touch) | bounds; `at 256,264` and `at 258,264` list both head and ear_l, `at 262,264` only head: they overlap about 5 units |
| ear_r | 542,224,50,80 | 567,264 | Very | made by `copy --mirror 400`; bounds mirror ear_l exactly; `at 545,264` lists head over ear_r |
| eye_l | 310,244,60,40 | 340,264 | Very | 264 = 120 + 0.4·360; 340 = 250 + 0.3·300; bounds |
| pupil_l | 330,254,20,20 | 340,264 | Very | bounds; `at 340,264` lists pupil_l over eye_l over head |
| eye_r | 430,244,60,40 | 460,264 | Very | mirror; 460 = 250 + 0.7·300; bounds |
| pupil_r | 450,254,20,20 | 460,264 | Very | mirror; `at 460,264` lists pupil_r over eye_r |
| nose | 385,280,30,40 | 400,300 | Very | bounds; `at 400,300` lists nose over head |
| mouth | 340,375,120,30 | 400,390 | Very | 390 = 120 + 0.75·360; bounds; `at 400,390` lists mouth over head |
| hair | 271.8,115,256.4,81 | 400,155.5 | Fairly | bounds; 10 `at` probes just inside the head's edge between y 122 and 190 all answer hair on top; `at 306,150`, `at 400,113` answer nothing; `at 400,200` answers head only |

Hair: top 5 units above the head (115 vs 120), bottom edge at y = 196 (the top 20% ends at 192), bottom corners
about 6 units outside the head's side (head edge at y = 196 is x ≈ 277.6, hair starts at 271.8). So it stays within
the 10-unit limit by my arithmetic, not by a measurement the tool gave.

## What went wrong or was hard

| What | Why |
|---|---|
| Where the head's outline is at a given height (to make the ears touch, to fit the hair) had to be worked out by hand with the ellipse formula (x = 400 ± 150·√(1 − (dy/180)²)) | `bounds` gives only boxes. Nothing answers "where does head's edge cross y = 264" or "how far apart / how much do ear_l and head overlap" |
| The hair (head's top cap) needed hand-made Bezier handles for an elliptical arc (k = 4/3·tan(θ/4), tangents from the parametric derivative) | No way to cut a shape to a region (head ∩ band y < 196), no "arc" or "offset outline" command. An AI without that math would draw a rectangle or a full ellipse and spill outside |
| `copy --mirror` put ear_r on top of the head | A copy is placed on top of its layer; `copy` has no `--below`/`--index`. Found only because I probed with `aia at 545,264`; a blind AI that trusts `bounds` would never notice. Fixed with `aia order ear_r --bottom` |
| Renaming a copy takes a raw `ops` batch, and its answer reads "created: ear_r; gone: ear_l_2" | Sounds like a delete and a new object. The step has no label in `history` (#4, #11 show only "1 op"/"2 ops"). `copy` has no `--id`/`--names` |
| `at` near an edge names a part that is not really there (head at 250,264, 3 units outside its fill) | Documented: 2 units + half the stroke. Correct, but when probing for "touching" it blurs by ~3.5 units; I had to remember to discount it |
| Checking the "≤ 10 units outside" rule for the hair | Only by point probes (`at`) or arithmetic. No command answers "the part of hair outside head" or its largest distance |
| Whether it looks like a face, what covers what as a whole, colors together | Not checkable from text. `render` writes a PNG and says only its size and scale |
| Which side is "_l" | Not a tool problem, but nothing in the guide says whether names follow the viewer or the character; I used the artboard's left |

## Placing and checking without seeing

**How I worked out positions.** All from the numbers in the task: the head box first (250,120,300,360), then every
other part as a fraction of it (eye centers 340/460 at y 264, mouth center at 390, nose at the head's center).
The commands that take `--box` made this direct: I never wrote vertices except for the hair. The right side was
always made with `copy --mirror 400`, so symmetry is exact by construction, and the answer printed the mirrored
boxes so I could see it without another command. For touching and covering I needed the head's outline at a
given y, which I computed from the ellipse formula (8-point Bezier ellipse, assumed close enough to a true ellipse).

**How I checked.** Every draw command answered with the resulting box and center: that replaced a separate
`bounds` after each step. One `aia bounds` at the end listed every layer and part with boxes. Stacking and contact
were checked with `aia at x,y`, which lists what is there from the top down: this is what caught ear_r drawn over
the head, and what confirmed the pupils sit on the eyes and the hair is on top of the head near its edge.

**What I could not verify.**
- Exact contact or overlap amount between ears and head (only "both are at this point", with a ~3.5 unit tolerance).
- That no sliver of the head's stroke or fill peeks out between the hair and the head's outline anywhere other than
  where I probed (10 points). An area check is not possible with single points.
- How far the hair really goes outside the head (by arithmetic: ≤ 6, unmeasured).
- Whether the whole reads as a face, the colors' contrast, the stroke weights.

**What would have let me measure better.**
1. `aia overlap <doc> a b` (or `aia relation`): do two parts touch, overlap, or one contain the other; overlap box
   and area; for "outside" the largest distance of a outside b. That would close the ears and the hair checks in
   one command each.
2. `aia edge-at <doc> <part> --y 264` (and `--x`): where a part's outline crosses a line, so "touching" can be
   placed instead of computed.
3. `aia render --describe` or a text "what is visible" summary: per part, the visible area percentage (how much is
   covered by what is above it). That answers "what covers what" without eyes.
4. A clip / intersect operation (`aia cut hair --inside head --box 0,0,800,196`) so a cap of another shape is a
   command, not Bezier math.

## Parity

No list of editor actions was given for this run. Editor ↔ command observations from this task:
- Draw an ellipse / rounded rectangle by box: `aia ellipse`, `aia rect`, easy.
- Duplicate mirrored: `aia copy --mirror`, easy, but the copy lands on top and gets an automatic name.
- Rename an object: only by raw `ops` (`rename`); no `aia rename` command, though it is one of the most common
  steps after `copy`. Moderate.
- Reorder: `aia order --bottom`, easy.
- Select what is under the cursor: `aia at`, easy.
- Draw a free curved shape: `ops` with vertices and handles, hard without vision (math by hand).

## Commands I would have wanted (most useful first)

1. `aia overlap <doc> <a> <b>` — touch / overlap / contain, with overlap box and the largest distance outside.
2. `aia copy … --id <name>` (or `--names`) and `--below`/`--index`, so a mirrored ear is named and placed behind
   the head in one step; or a short `aia rename <doc> <old> <new>`.
3. `aia edge-at <doc> <part> --y n | --x n` — where an outline crosses a horizontal or vertical line.
4. `aia render --describe` (text): visible fraction of each part and what covers it.
5. A clip/intersect command to make a part from another part cut to a box (hair from head).
6. Labels in `history` for `ops` steps without `--note` (e.g. "Rename ear_l_2 to ear_r").
