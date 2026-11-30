# AI test: placing and measuring a symmetric cartoon face, "after" the seeing-and-measuring stage (2026-11-27)

**Setup.** An AI agent with only `node bin/aia.js …` (no repo files, no source) and the PNGs `render` writes. It
learned the tool from `aia help`, `aia guide` (index, start, ops, paths), `aia help render|bounds|ellipse|new`.
This is the "after" run of the stage about seeing and measuring; the "before" baseline is
`2026-11-25-face-before-vision.md`. The document `prueba_ai_face_vision_after` is **left in place** to be measured.

**Task.** Same as the baseline: on the default artboard (800 × 600), a front-view face centered on it: head oval
300 × 360 (skin), two ears touching the head at eye height (about 50 × 80), two white eyes 60 × 40 with dark pupils,
centered at 40% of the head's height and at 30% / 70% of its width; a nose about 30 × 40 at the head's center; a red
mouth 120 × 30 centered at 75% of the head's height; dark hair covering the top 20% of the head and going outside it
by no more than 10 units. Symmetric, named parts. Then list where each part is and how sure I am.

**Result: done, 0 refused, nothing had to be fixed.** About 40 commands: 10 to learn (help/guide/list), 1 `new`,
6 drawing (`ellipse` ×6), 2 `copy --mirror`, 1 `order`, 3 raw `ops` (2 renames, 1 hair path), **6 renders**
(3 whole artboard with grid, 2 crops with a 10-unit grid, 1 final with labels), 2 `bounds`, 8 `at` probes,
1 `history`. Versus the baseline: 9 fewer commands, 17 fewer `at` probes, 2 fewer drawing commands (mirror copy).
One vector layer `face`, bottom to top: `ear_l`, `ear_r`, `head`, `eye_l`, `pupil_l`, `eye_r`, `pupil_r`, `nose`,
`mouth`, `hair`.

## Where I believe each part is

Head box: 250, 120, 300, 360 (center 400,300). Targets: eye line y = 120 + 0.4·360 = 264; eye centers x = 340 and
460; mouth center y = 390; top 20% ends at y = 192. Boxes are fill geometry as `aia bounds` reports them (strokes
not counted).

| Part | Box (x, y, w, h) | Sure? | How I checked |
| --- | --- | --- | --- |
| head | 250, 120, 300, 360 · center 400,300 | High | `--box`; `bounds` confirms; grid render shows it centered. |
| ear_l | 208, 224, 50, 80 · center 233,264 | High (box), high-medium (touching) | `bounds`; head edge at y 264 by hand ≈ 253.0, ear reaches 258 → overlap ~5. `render --crop ear_l --grid 10` (9.76×) shows the ear's outline going under the head's, no gap. |
| ear_r | 542, 224, 50, 80 · center 567,264 | High | Made by `copy ear_l --mirror 400`; `bounds` gives 542 = 800 − 258. Mirror exact by construction. |
| eye_l | 310, 244, 60, 40 · center 340,264 | High | `bounds`; `at 340,264` → pupil_l, eye_l, head. |
| eye_r | 430, 244, 60, 40 · center 460,264 | High | Mirror copy; `bounds`. |
| pupil_l | 330, 254, 20, 20 · center 340,264 | High | `bounds` (size 20 was my choice). |
| pupil_r | 450, 254, 20, 20 · center 460,264 | High | Mirror copy; `bounds`. |
| nose | 385, 280, 30, 40 · center 400,300 | High | `bounds`. |
| mouth | 340, 375, 120, 30 · center 400,390 | High | `bounds`. |
| hair | 270.7, 114, 258.6, 82 · center 400,155 (bottom straight at y 196) | Medium-high | `bounds` now gives the real box of the curve (it matched my hand math exactly). Coverage of y 120…192: `at` at 281,191 / 519,191 / 352,131 / 448,131 / 300,160 all hit hair on top. Overhang: 6 at the top (`bounds`: 114 vs 120); at the lower corners ~5.7 horizontally (hand math: head edge at y 196 ≈ 276.4; `at 272,195` hits only hair, not head). `render --crop 240,100,100,110 --grid 10` (8×) shows the overhang along the left arc is a few units everywhere. Not measured as a number along the whole curve. |

Symmetry: all right-side parts are `copy --mirror 400` of the left ones, and `bounds` shows mirrored numbers
(208+50=258 ↔ 542; 310+60=370 ↔ 430). Hair and the centered parts have centers at x 400 per `bounds`.

## Placing and checking

**How I worked out positions.** Still mental math from the head's box: percentages to coordinates, the ellipse
equation for the head's edge at y 264 (ears) and y 196 (hair corners), and a Bézier arc (handle length
4/3·tan(Δ/4)) for the hair cap, written as a raw `ops` path. The left side only; the right side came from
`copy --mirror 400`, so symmetry was built rather than typed.

**How I checked them.**
- `aia bounds` (2 calls): the box and center of every part in one listing. This replaced the baseline's guessing
  for the hair (its box is now a measured fact) and made symmetry a number check.
- Every drawing command now answers with the box and center of what it drew, so most checks were free.
- `render --grid 50` (whole artboard) and `render --crop … --grid 10` (8–10×): I could read the ear overlap and
  the hair's overhang off the picture to about 1 unit. `--crop ear_l` framed the region by itself.
- `at` (8 probes, down from 25): only to confirm hair coverage at the 20% line and the overhang at one corner.

**What I could not verify.**
- The largest distance by which the hair goes outside the head along the whole arc, as a number (only by eye on
  the crop and by a few probes).
- The ear/head overlap as a number (5 by hand math; the crop shows it, `bounds` cannot: it gives boxes, not
  contact).
- Whether an `at` hit is fill or stroke: it still answers "an element" for every hit on these filled-and-stroked
  paths, though `aia help at` says it tells a shape's fill or stroke.

**What would have let me measure better** (most useful first):
1. `aia gap <doc> <a> <b>`: overlap or distance between two parts, and "a goes outside b by at most N" (would
   answer "touching" and the hair's 10-unit rule directly).
2. A way to make "the top N% of a part" (clip/intersect with the head, or an arc/cap shape), so the hair needs no
   hand Bézier.
3. `render --labels` with labels that do not cover each other: the pupil's label sits exactly on the eye's, so
   `eye_l` is hidden.
4. `at` that says fill vs stroke.

## What went wrong or was hard

| What | Why |
| --- | --- |
| Hair cap still needs hand-written Bézier handles | No cap/arc/clip form; `ellipse` gives full ellipses only. I computed the arc's points and handles myself and wrote a raw `ops` path. Same as the baseline. |
| No numeric gap/containment check | `bounds` gives boxes; "touching" and "outside by ≤ 10" are about outlines, not boxes. I relied on hand math, a zoomed render, and `at`. |
| `copy` gives `ear_l_2`, renaming needs raw `ops` | `copy` has no `--id`/`--names`, and there is no `aia rename` command; I wrote `{"op":"rename",…}` twice. The rename answer says "created: ear_r; gone: ear_l_2", which reads like a delete + create. |
| `copy --mirror` takes a bare x | The help says `--mirror x`; it was clear enough from the guide's example (`--mirror 400`), but only vertical axes are possible (no y mirror). Not needed here. |
| `--labels` hides labels under each other | Pupil and eye share a center; only `pupil_l`/`pupil_r` are readable on the render. |
| `at` always says "an element" | Same as the baseline: no fill/stroke distinction, against what `aia help` promises. |
| Copies land right above their source? Unclear | After `copy eye_l pupil_l` the order became eye_l, pupil_l, eye_r, pupil_r (seen in `bounds`), which was right, but no help says where copies go in the order. I checked it with `bounds`. |

Refusals: none.

What worked well: drawing commands answer with box and center; `bounds` lists everything at once, nested by layer;
`render --grid` numbers a ruler margin and `--crop <id>` zooms around a part with a scale stated in the answer;
`copy --mirror 400` made symmetric pairs in one command; `order --bottom` put the ears behind the head and printed
the new order.

## Parity with the editor

No list of editor actions was given for this stage. What a person does by eye (zoom, rulers, the Inspector's
x/y/w/h) now has command equivalents: `render --crop/--grid` and `bounds`. Still missing compared to a person who
can look at contact closely: a numeric gap/overlap between two outlines. Renaming a part, which the editor does in
the Layers panel, has no dedicated command (only raw `ops`).

## Higher-level commands I would have wanted (most useful first)

1. `aia gap <doc> <a> <b>`: overlap / distance between outlines, and the most `a` goes outside `b`.
2. A cap/clip form: `aia ellipse … --clip head` or `aia intersect <a> <b>`, for hair, shadows, highlights.
3. `aia rename <doc> <id> <new>` and `copy … --id ear_r` (or automatic `_l` → `_r` on `--mirror`).
4. `ellipse/rect --center cx,cy --size w,h`: no box arithmetic from centers.
5. `at` that tells fill from stroke, and `--labels` that move apart when they overlap.
