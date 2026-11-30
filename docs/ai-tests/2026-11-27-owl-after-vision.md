# AI test: a cartoon owl on a branch, proportions in words, "after" the seeing-and-measuring stage (2026-11-27)

**Setup.** An AI agent with only `node bin/aia.js …` (no repo files, no source) and the PNGs `render` writes. It
learned the tool from `aia help`, `aia guide` (index, start, ops, paths) and `aia help render|bounds|ellipse|copy`.
Part of the "after" run of the stage about how an AI sees, places and measures. Unlike the face test, the task gives
**no numbers**: proportions are said in words and the AI must judge them. The document `prueba_ai_owl_vision_after`
is **left in place** to be looked at.

**Task.** On the default artboard, a friendly cartoon owl sitting on a branch, front view: centered, a bit more than
half the artboard's height; a plump egg body wider at the bottom, no separate head, two small ear tufts at the top
corners; two big round eyes near the top, nearly touching, each about a third of the body's width, with a ring and
a pupil looking slightly to one side (both the same way); a small downward-triangle beak under where the eyes meet;
a lighter belly patch on the lower middle; two darker folded wings on the sides; a branch across the lower part, a
bit wider than the owl, and two feet with three toes each gripping it in front. Symmetric (except the pupils), parts
named.

**Result: done.** About **80 commands**, **1 refused**, **10 renders**, 3 `bounds`. 10 commands to learn
(help/guide/list), 1 `new`, 2 `show`, drawing: 1 `rect`, 13 `ellipse`, 3 raw `ops` paths/deletes, 5 `copy`
(4 with `--mirror 400`), 11 `move`, 1 `curve`, 1 `corner`, 4 `transform`, 4 `order`, 4 raw `ops` renames,
7 `name` (renaming points that `copy` carried over), 1 `history`. Three things looked wrong on a render and were
fixed (counted below).

Final layers, bottom to top:
- `perch`: `branch` (rounded rect 220,440,360,28)
- `owl`: `tuft_r`, `tuft_l`, `body` (8 named points `body_top`…`body_tl`), `belly`, `wing_l`, `wing_r`
- `face`: `ring_l`, `eye_l`, `pupil_l`, `shine_l`, `ring_r`, `eye_r`, `pupil_r`, `shine_r`, `beak`
- `feet`: `toe_l1..3`, `toe_r1..3`

## How I judged proportions and positions

| Rule in words | What I decided | Measured (from `bounds`) | Sure? |
| --- | --- | --- | --- |
| Owl a bit more than half the height (600) | ~55% | owl layer y 120…452 → 332 = 55% | High |
| Centered | x center 400; whole picture (tufts to branch) centered near y 300 | owl center x 400; tufts top 120, branch bottom 468 → middle 294 | High |
| Egg, wider at the bottom | 8-point ellipse, top points pulled in (±78 at y 178), widest at y 320 (±128), bottom flattened | body 271.7,140,256.7,312; render shows the egg | High (by eye) |
| Eyes each about 1/3 of body width | ring diameter 84 vs body 257 → 0.33 | ring_l 315,178,84,84; ring_r 401,178,84,84 | High |
| Eyes nearly touching | 2 units apart | 399 vs 401 | High |
| Eyes near the top | centers at y 220, 80 below body top | crop render with a 20-unit grid | Medium-high (taste) |
| Pupils to one side, same way | both +8 in x (looking to the viewer's right) | pupil_l center 365 vs eye 357; pupil_r 451 vs 443 | High |
| Beak under where eyes meet | triangle 386…414, y 246…276, tip down, x 400 | bounds | High |
| Belly lower middle, lighter | 114 × 152 centered x 400, y 290…442 | bounds; render | High |
| Wings folded along the sides, darker | elongated ellipse, bottom made a corner, rotated −12°, mirrored | wing_l 258,…,70,186; wing_r 472,… (mirror of 328) | Medium-high (look is subjective) |
| Branch a bit wider than the owl | 360 vs owl 284 (1.27×) | bounds | Medium: "a bit" may mean less than 1.27× |
| Three toes per foot, in front of the branch | 3 small ovals per foot over the branch, layer `feet` on top | toes y 434…464 over branch 440…468 | Medium: they read as toes on the branch, not clearly as curled/gripping |
| Symmetric | every right part is `copy --mirror 400` of the left one | mirrored numbers in `bounds` (e.g. 258+70=328 ↔ 472) | High |

**What I checked and how.** Every drawing command answered with the box and center, so each placement was a
number check at once. A whole-artboard `render --grid` after each big step (body, wings, beak) to judge the overall
look; `--crop … --grid` (2.7× to 4×) for tufts, eyes and feet; `--labels` once; a plain final render to judge it as a
picture. `bounds` three times to list everything and check symmetry and the height ratio.

**How sure I am that it reads as described.** High that it reads as a friendly front-view owl on a branch with all
listed parts. Least sure about: the tufts (simple triangles can read as cat ears), the toes "gripping" (they sit on
the branch's front, but do not curl over it) and whether the branch is only "a bit" wider.

## Fixed after looking

1. The first body (a plain ellipse 200 × 300) was a narrow upright oval, not a plump egg: reshaped by moving its
   8 points and making them `curve`.
2. After mirroring the wings, they covered the belly's sides: moved each wing 6 outward and redrew the belly
   narrower and lower (`delete` + `ellipse` + two `order --down`, since the new belly landed on top).
3. The tufts were tall and pointy, too cat-like: moved both tips down/inward by 6,10.

## Seeing and measuring

**What helped.**
- The answers of drawing commands (`ellipse`, `rect`, `copy`, `move`, `transform`) with box and center: most checks
  cost nothing. `move` answers with the part's new box, which showed how each point move widened the egg.
- `render --grid` with the scale stated in the answer; `--crop x,y,w,h --grid` picked a fitting step by itself
  (20 units at 3.6×–4×). This is how I judged "near the top", "nearly touching", the beak's place and the feet.
- `bounds` without ids: the whole tree in one answer, enough to check symmetry and the "more than half" ratio.
- `copy --mirror 400`: symmetry by construction instead of by typing numbers.

**What I guessed.**
- The default artboard size: `show` on a new document prints no width/height; I assumed 800 × 600 from `aia help
  new`, and `bounds` confirmed it later ("Artboard 800 × 600").
- The sign of `transform --rotate`: the help does not say whether positive turns clockwise on screen. −12 happened to
  turn the wing the way I wanted (bottom inward on the left).
- "A third of the body's width": the body's width depends on the height; I used its widest box. No command gives
  the width of a part at a given y.
- Where `copy` puts the copy in the order: not documented; for the tufts I sent the copy to the bottom by hand.

**What would have helped.**
1. A width/section measure: `aia bounds body --at-y 220` (the part's left and right edge at that height), to compare
   eyes with the body where they sit.
2. `render --labels` that does not stack labels: on the whole artboard the toe and eye labels covered each other and
   the drawing ("toetoe…", "epupil"); only a crop would make them readable.
3. A way to say "relative" sizes: `ellipse … --center cx,cy --size w,h`, or sizes as a fraction of another part.

Counts: about 80 commands, 1 refused, 10 renders (5 whole artboard with grid or labels, 4 crops, 1 plain final),
3 `bounds`.

## What went wrong or was hard

| What | Why |
| --- | --- |
| `aia rect … perch`-less first try refused: `Operation 2 (create "branch"): the id "branch" is already taken` | I used `branch` as both layer and part id (`aia rect <doc> branch branch`). Layers and parts share one id space; the help never says so. The error talks of "Operation 2", an internal batch I never wrote, does not say what holds the id (the layer it was about to make), and does not say what to do. I renamed the layer to `perch`. |
| An egg shape took 10 commands and 9 history steps | No egg/taper option; `move` takes several points but only one `--to`, so 8 separate `move` calls (8 undo steps), then `curve`. One step would need a raw `ops` with all vertices. |
| `copy` keeps the source's point names | `copy wing_l --mirror 400` gave `wing_l_2` with points still named `wing_l_top`… I renamed the part with raw `ops` and each point with `aia name` (7 calls for wings and tufts). |
| Renaming a part needs raw `ops` | No `aia rename`, no `copy --id`. The answer "created: wing_r; gone: wing_l_2" reads like a delete + create. |
| Copy and redraw land in an undocumented place in the order | The tuft copy had to go to the bottom; the redrawn belly landed on top of the wings and needed two `order --down`. |
| `bounds <layer>` lists only the layer | `aia bounds face` gave the layer's box, not its parts; I had to call `bounds` without ids. |
| Labels unreadable at full size | `--labels` stacks names on small parts (toes, pupils) and point names on part names. |
| Grid numbers drawn over the drawing in a crop | In `--crop 300,400,200,90 --grid` the top-row numbers sit over the picture, faint (minor). |
| Rotation direction not documented | Had to guess the sign of `--rotate`. |

Refusals: 1 (the id clash above). It did not say what to do next.

What worked well: every drawing command answers with where the result is; `copy --mirror` for every right-side part;
`curve` made the moved points smooth in one call; crops with an automatic grid step and the scale in the answer.

## Parity with the editor

No list of editor actions was given for this stage. Gaps seen from the CLI side: renaming a part (Layers panel in the
editor) has only raw `ops`; moving several points to different places in one step (dragging in point editing is one
step) has no command besides a raw `ops` with full vertices.

## Higher-level commands I would have wanted (most useful first)

1. `copy … --mirror 400` that renames `_l` → `_r` in part and point names (or `--id wing_r`), and `aia rename`.
2. `aia move <doc> a=x,y b=x,y …` in one step, or a shape option for an egg/teardrop (`ellipse --taper 0.7`).
3. A section measure: `aia bounds <part> --at-y y` / `--at-x x`.
4. Errors for id clashes that name the holder and suggest a free id, without "Operation N" from an internal batch.
5. `--labels` that avoids overlaps (or `--labels parts|points`).
6. `help transform` saying which way positive `--rotate` turns; `help copy` saying where copies go in the order.
