# AI test: placing and measuring a symmetric cartoon face, "before" baseline (2026-11-25)

**Setup.** An AI agent with only `node bin/aia.js …` (no repo files, no source) and the PNGs `render` writes. It
learned the tool from `aia help`, `aia help ellipse` and `aia guide` (index, start, types, ops, paths). This is the
"before" baseline of the stage about seeing and measuring; the same task will be repeated after new commands are
added. The document `prueba_ai_face_vision_before` is **left in place** to be measured.

**Task.** On the default artboard (800 × 600), a front-view face centered on it: head oval 300 × 360 (skin), two
ears touching the head at eye height (about 50 × 80), two white eyes 60 × 40 with dark pupils, centered at 40% of
the head's height and at 30% / 70% of its width; a nose about 30 × 40 at the head's center; a red mouth 120 × 30
centered at 75% of the head's height; dark hair covering the top 20% of the head and going outside it by no more
than 10 units. Symmetric, named parts. Then list where each part is and how sure I am.

**Result: done, 0 refused.** About 49 commands: 10 help/guide/list/new/show-to-learn, 9 drawing commands (8
`ellipse`, 1 raw `ops` for the hair), **3 renders**, 25 `at` probes, 2 `show` of single parts, 1 `history`. No
render showed a mistake, so nothing had to be fixed. One vector layer `face`, bottom to top: `ear_l`, `ear_r`,
`head` (8 named points `h_top`…`h_tl`), `hair` (3 named points), `eye_l`, `eye_r`, `pupil_l`, `pupil_r`, `nose`,
`mouth`. Ears are behind the head (drawn first) and overlap it by about 2 units, so they touch without a gap.

## Where I believe each part is

Head box: x 250, y 120, w 300, h 360 (center 400,300). Derived targets: eye line y = 120 + 0.4·360 = 264; eye
centers x = 250 + 0.3·300 = 340 and 250 + 0.7·300 = 460; mouth center y = 120 + 0.75·360 = 390; top 20% ends at
y = 192.

| Part | Box (x, y, w, h), fill geometry | Sure? | How I checked |
| --- | --- | --- | --- |
| head | 250, 120, 300, 360 | High | Given exactly with `--box`; `show head` returned vertices at 400,120 / 550,300 / 400,480 / 250,300. Render looks centered. (The stroke, 3 wide, adds 1.5 on each side: the visible box is ~248.5, 118.5, 303, 363.) |
| ear_l | 205, 224, 50, 80 (center 230, 264) | High for the box, medium for "touching" | Box given. Head edge at y 264 computed by hand as an ellipse: 400 − 150·√(1 − (36/180)²) ≈ 253.0, so the ear's right edge 255 overlaps ~2. `at 251,264` and `at 254,264` list both head and ear_l. But the head is a 8-point Bézier approximation, not a true ellipse, so the real edge may differ by a fraction of a unit. |
| ear_r | 545, 224, 50, 80 (center 570, 264) | High | Mirror of ear_l around x 400 (205 + 50 = 255 ↔ 545; 800 − 595 = 205). `at 546,264`, `at 549,264` list head and ear_r. |
| eye_l | 310, 244, 60, 40 (center 340, 264) | High | Box given; `at 340,264` and `at 330,264` list pupil_l, eye_l, head. |
| eye_r | 430, 244, 60, 40 (center 460, 264) | High | Box given; `at 460,264` lists pupil_r, eye_r, head. |
| pupil_l | 330, 254, 20, 20 (center 340, 264) | High | Box given (size was my choice: 20). |
| pupil_r | 450, 254, 20, 20 (center 460, 264) | High | Box given. |
| nose | 385, 280, 30, 40 (center 400, 300) | High | Box given; `at 400,300` lists nose, head. |
| mouth | 340, 375, 120, 30 (center 400, 390) | High | Box given; `at 400,390` lists mouth, head. |
| hair | ≈ 270.7, 114, 258.6, 82 (bottom edge straight at y 196) | Medium | Hand-written path: two corners at 270.7,196 and 529.3,196 and a top point at 400,114, with handles I computed for an elliptical arc of radii 156 × 186 (the head's ellipse grown by 6). Covers y 120…192 across the head: `at 281,191`, `at 519,191`, `at 285,185`, `at 400,191` all list hair above head. Outside the head by ~6 at the top (114 vs 120) and ~7 at the lower corners (270.7 vs the head's 277.6 at y 196) — by mental math only. Whether the Bézier arc stays within 10 of the head **everywhere** along the curve I could not measure. |

Symmetry: every left/right pair was entered as mirrored numbers around x 400 (checked by arithmetic, and by eye on
the render). Not checked by any command: nothing reports a part's real bounding box or compares two parts.

## Placing and checking

**How I worked out positions.** All by mental math from the head's box: percentages to coordinates, ellipse
equation for the head's edge at the ear height (for "touching") and at y 192/196 (for the hair's width), and a
Bézier arc approximation (handle length 4/3·tan(Δ/4)) to write the hair by hand. Every part except the hair is a
box I typed, so its placement is as sure as my arithmetic.

**How I checked them.**
- `render` (3 times) and looking at the PNG: good for "it looks right", useless for exact numbers. At 800 px a
  2-unit overlap or a 6-unit overhang is a few pixels; I cannot read coordinates off the image. `--labels` showed
  named points with their names, which helped confirm where the hair's corners and the head's points sit, but not
  their values.
- `show <doc> <part>`: the exact vertices (and handles) of a part. It confirms what I typed, not what is drawn
  (the curve between vertices, the stroke).
- `at x,y` (25 probes): a yes/no "is something drawn here" per point. I used it as a probe to bracket edges
  (hair top at 113/115, ear overlap at 251/254, hair coverage at 191). Slow: one command per point, and it counts the
  stroke (head at 251,264 is the stroke, the fill edge is at ~253), and it always answers "an element", never
  telling fill from stroke, though its help says it would. 400,113 hit the hair whose top vertex is at 114 — so
  either tolerance or antialiasing, I cannot tell which.

**What I could not verify.**
- The real drawn bounding box of any part (with stroke, and of a curved part between vertices).
- That the 8-point head is close enough to a true ellipse that my "edge at y 264 ≈ 253.0" holds.
- That the hair stays within 10 units of the head along the whole arc (I only probed a few points).
- How much exactly the ears overlap the head (contact vs. a gap of a pixel).
- Symmetry as a measured fact (only as typed numbers).

**What would have let me measure or see better** (most useful first):
1. `aia bounds <doc> <part>...` — the drawn box of each part (fill and with stroke), in artboard coordinates.
2. A distance/gap check: `aia gap <doc> <a> <b>` — overlap or distance between two parts (would answer "touching"
   and "outside the head by at most 10").
3. A symmetry check: `aia mirror-check <doc> <a> <b> --axis x=400` — how far b is from a's mirror.
4. `render --grid 50` and `render --crop x,y,w,h --scale 4` — a coordinate grid and a zoomed region, to read
   positions off the image.
5. `at` that says fill vs stroke (as its help promises) and gives the distance to the nearest edge.
6. Higher-level placing: `--center cx,cy --size w,h` on `ellipse`/`rect`, and `align`/`distribute`/`mirror`
   (`aia copy ear_l --mirror x=400`) so symmetry is built in, not typed twice.

## What went wrong or was hard

| What | Why |
| --- | --- |
| No way to know a part's real box | Neither `show` nor any other command gives the bounding box of what is drawn. I trusted my `--box` numbers. For the hand-made hair there is no box at all except by reasoning about the curve. |
| `at` always says "an element" | `aia help` says `at` tells "each part as an element, a shape's fill or a shape's stroke", but for these plain filled-and-stroked paths it said "an element" every time. I cannot tell whether a hit was the fill or only the stroke, which matters when probing an edge. |
| `at` includes the stroke and some tolerance | `at 251,264` hit the head whose fill edge is ~253 (stroke 3 wide); `at 400,113` hit the hair whose top is 114. Useful but not exact; nothing says how wide the tolerance is. |
| A cap shape (hair) needs hand-written Bézier handles | `ellipse` gives full ellipses only; to cover just the top 20% I had to write a raw `ops` path with handles I computed myself. An alternative (12-point ellipse, delete the lower points, move and corner the ends) would have taken ~4 commands and still changed the curve. A "clip to/ intersect with the head" or "arc" form would help. |
| Ellipse is an approximation | The 8-point (and 4-point) ellipse is Béziers; the guide says so implicitly (k = r·0.5523). Edge math with the true ellipse equation is close but not exact; not said how close. |
| Symmetry is typed twice | No mirror copy: `copy` only moves by an offset, so a right ear is a second command with mirrored numbers (here easy because ellipses are symmetric; for an asymmetric ear it would need `transform --scale -1,1`, which I did not test). |
| The artboard size is not in `show` | `show` of the new document printed `"meta":{"name":…}` only; the 800 × 600 came from `render`'s answer ("800 × 600 px"), because defaults are not stored. I had to guess it was the default. |

Refusals: none. The first `ellipse` answer said "(a new layer)", which made the layer creation clear; history shows
that first step as "2 ops".

What worked well: `--box` on `ellipse` places a part exactly where asked; `--names` names the head's points and
`render --labels` shows them; `at` lists everything under a point top-down with layer names, which made a usable
(if slow) probe; one step per command, all in `history`.

## Parity with the editor

No list of editor actions was given for this stage. The measuring needs above (box, gap, symmetry, zoomed view)
are things a person gets for free by looking at the canvas with zoom, rulers and the Inspector's x/y/w/h; by
command only `show` (vertices) and `at` (one point) exist.

## Higher-level commands I would have wanted (most useful first)

1. `aia bounds <doc> <part>...` — drawn box per part, with and without stroke.
2. `aia gap <doc> <a> <b>` — overlap / distance between two parts (touching, inside, outside by N).
3. `aia copy <part> --mirror x=400` (or `aia mirror`) — symmetric pairs in one command, with `_l`→`_r` naming.
4. `render --grid N` and `render --crop x,y,w,h --scale k` — read positions off the image.
5. `ellipse/rect --center cx,cy --size w,h` — no box arithmetic from centers.
6. `aia check-symmetry <doc> --axis x=400` — list parts and their mirror differences.
7. A way to make a part that is "the top N% of another part" (clip or intersect), for hair, shadows, highlights.
