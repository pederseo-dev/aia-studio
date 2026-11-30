# AI test: cartoon owl on a branch, without vision (after the "place and measure" stage)

## Setup

- Date: 2026-11-27. Branch `rebuild`. The tester is an AI that only uses `node bin/aia.js …` and **cannot see
  images**: `aia render` was run twice (once plain, once `--labels --grid`), but no PNG was ever read. Everything
  below comes from text: help, guide, command answers, `aia bounds`, `aia at`, `aia show`.
- Document: `prueba_ai_owl_blind_after` (left in place on purpose, to be measured afterwards).
- The task gives **no numbers**: proportions are in words, so every size and place is my own judgment.

## Task

On the default artboard, a friendly cartoon owl sitting on a branch, front view: centered, a bit more than half the
artboard's height; plump egg body wider at the bottom, no separate head, two small ear tufts up from the top
corners; two big round eyes side by side near the top, nearly touching, each about a third of the body's width,
each with a ring and a pupil looking slightly to one side (both the same way); a small downward triangle beak just
under where the eyes meet; a lighter belly patch on the lower middle; two darker wings folded down along the sides;
a branch across the lower part, a bit wider than the owl, and two feet with three toes each gripping it in front.
Symmetrical except the pupils; parts named.

## Result

Done (as far as text can tell). About **126 commands**: 13 reading help/guide, 36 that draw or change (rect,
ellipse, copy, move, transform, ops), 6 `bounds`, **59 `at` probes** (37 of them in two small shell loops that
scanned for the body's edge), 6 `show`, 2 `render` (never looked at), plus `list`, `new`, `delete`, `history`.
**1 refused**: `aia delete prueba_ai_owl_blind_after --yes` before it existed ("There is no document
"prueba_ai_owl_blind_after"") — expected, harmless, clear. No operation was refused.

Layers, bottom to top: `tufts` (tuft_l, tuft_r) · `owl` (body, belly, wing_l, wing_r) · `branch` (branch_bar) ·
`face` (eye_ring_l, eye_l, pupil_l, eye_ring_r, eye_r, pupil_r, beak) · `feet` (toe_l1..3, toe_r1..3).
"_l" = artboard left (smaller x). Toe 1 is the outer toe, 3 the inner one.

### How I chose the proportions (artboard 800 x 600, from `aia bounds` on an empty document)

| Word in the task | My reading | Numbers (from `bounds`) |
|---|---|---|
| owl centered, a bit more than half the height | ~57 % of 600, centered on 400,300 | tufts top 128 to body bottom 470 = 342 (57 %); center x 400, center y ≈ 299 |
| plump egg, wider at the bottom | 8-point ellipse 250 x 320, sides moved down 30, top diagonals moved in | body 275,150,250,320. Half-width from `at` scans: ≈ 65 at y 200, ≈ 95 at y 250, ≈ 115 at y 300, ≈ 125 at y 350 (widest), ≈ 115 at y 400, ≈ 85 at y 440 |
| ear tufts from the top corners | triangles behind the body, tips up and out | tuft_l 300,128,62,86; tuft_r 438,128,62,86 (mirror) |
| eyes a third of body width, nearly touching, near the top | rings 82 wide (250 / 3 ≈ 83), 2 units apart | rings 317,204,82,82 and 401,204,82,82; tops 54 below the body top |
| ring + pupil looking to one side | ring = amber disc, eye = cream disc 62 inside it (10-unit ring), pupil 30 shifted +10 x | pupils centered 368 and 452 (eyes 358 and 442): both look right |
| small beak just under where the eyes meet | triangle 28 x 26, top at the rings' lower edge near x 400 | beak 386,276,28,26 |
| belly lower middle, lighter | ellipse 150 x 160 (60 % of body width) | belly 325,300,150,160, cream #ead7ae on brown #8a6440 |
| wings along the sides, darker | 8-point ellipses 56 x 160 tilted 8 deg so the tip points in; ~15 units outside the body | wing_l 260.1,280.7,59.8,158.6; wing_r mirror; #5a3d24 |
| branch across the lower part, a bit wider than the owl | owl incl. wings is 280 wide; branch 350 (1.25 x) | branch_bar 225,455,350,30, in front of the body's bottom |
| feet, three toes, gripping in front | 3 small ovals per foot over the branch top, outer toes splayed 15 deg | feet 354.3,447.3,91.5,25.7; toes 447–473 over branch top 455 |

## What went wrong or was hard

| What | Why |
|---|---|
| Knowing whether the body actually reads as an egg "wider at the bottom" | `bounds` only gives the box (it did not change at all while I reshaped the egg). I wrote two shell loops of `aia at` calls (37 probes) to find where the body's edge is at 7 heights. No command gives a part's width at a given y, or its outline as text |
| `ops` move of the `branch` layer answered **"Applied 1 operation … Nothing changed."** while the layer order **did** change | Misleading answer. I only trusted the change after `aia at 400,470` listed branch_bar over body and `aia show` listed the layers in the new order |
| The branch was first behind the whole owl (body hid its middle, toes sat on the body, not on the branch) | Nothing warned me; I found it by reasoning about layer order, then `aia at 372,465`. The first layer drawn ends up at the back, and there is no notice when a new layer covers another |
| Direction of `transform --rotate` on a part (which way the wing tip and toes tilt) | `transform` help says nothing about the sign; only the vector-layer property doc says "clockwise". The answer's box is symmetric for a tilted ellipse, so it cannot show the direction. I checked by reading vertices with `aia show` |
| Right side made with `copy --mirror`, then a raw `ops` rename per copy (`wing_l_2` → `wing_r`, toes ×3, eyes ×3) | `copy` has no `--id`/`--names`; rename answers "created: wing_r; gone: wing_l_2" |
| Pupils must NOT be mirrored (both look the same way) | Not a tool fault: I used `copy --move 84,0` for the pupil, `--mirror 400` for ring and eye. A blind AI that mirrors the whole eye group gets cross-eyed pupils and no text answer would show it except the pupil centers |
| How much of each tuft is visible (they are behind the body) | No visible-area information; I only know that `at 300,140` hits tuft_l and that the body edge at y 200 is near x 335 |
| Whether toes read as "gripping" | Pure guess; geometry only says they overlap the branch's top 18 units |
| `at` tolerance (2 units + half the stroke) blurs the edge scans by ~3 units | Documented; I accounted for it, but it makes the egg-width numbers rough |

## Placing and checking without seeing

**What helped me measure.**
- `aia bounds` on the empty document gave the artboard size (800 × 600), which the task did not state.
- Every drawing command (`rect`, `ellipse`, `copy`, `move`, `transform`) answered with the new box and center.
  That replaced most `bounds` calls and made symmetry checks immediate (`copy --mirror` printed the mirrored box).
- `aia bounds <doc>` with no ids at the end: the whole tree with boxes, used for the proportion table above.
- `aia at x,y`: the most useful tool for a blind AI. It told me what covers what (pupil over eye over ring over
  body; branch over body after the fix; toes over branch), and, in loops, where the body's outline is.
- `aia show <part>`: read the vertices to learn the tilt direction of a rotated part.

**What I could not verify.**
- The silhouette as a whole: that the egg plus tufts reads as an owl and not as a bean with horns.
- How the tufts look where they meet the body (only the part outside the body shows; its shape is unknown to me).
- Color harmony and contrast (only that the hex values go lighter/darker as asked).
- Whether the pupils "look slightly to one side" read as a glance (a 10-unit offset in a 62-unit eye is my guess).
- Whether the feet read as gripping the branch.
- The 2 `render` calls answered only with the image size and scale; nothing in text.

**What tool would have helped.**
1. `aia outline <doc> <part> --y n` (or `--profile 10`): the x-span of a part at given heights (and `--x` for
   vertical). It would replace the 37-probe loops with one command and directly answer "wider at the bottom".
2. `aia render --describe` (text): per part, visible fraction and what covers it; would answer "how much of the
   tuft shows" and would have caught the branch hidden behind the body at once.
3. `aia relation <doc> a b`: touch / overlap / contain, with the overlap box (toes on branch, eyes inside body,
   wing outside body by how much).
4. Rotation sign in `aia help transform` and, in the answer, where the part's top/bottom went (or its angle).

## Parity

No list of editor actions was given for this run. Editor ↔ command observations from this task:
- Draw ellipse / rounded rectangle by box: `aia ellipse`, `aia rect`, easy.
- Edit a point of a shape (drag a vertex): `aia move part.name --by`, easy with named points.
- Mirror-duplicate: `aia copy --mirror`, easy; renaming the copy needs raw `ops` (no `aia rename`). Moderate.
- Rotate a part: `aia transform --rotate`, easy, but the sign has to be found out.
- Reorder layers: `aia order` exists, but for "two places up" I used raw `ops` move, whose answer was wrong
  ("Nothing changed").
- Draw a triangle (Pen tool): raw `ops` create with vertices. Moderate; no `aia polygon`.
- Select what is under the cursor: `aia at`, easy.

## Commands I would have wanted (most useful first)

1. `aia outline <doc> <part> --y n|--x n|--profile n` — where a part's edge is along a line (the width at a height).
2. `aia render --describe` — a text summary: visible fraction of each part, what is on top of what.
3. `aia copy … --id/--names`, and a short `aia rename <doc> <old> <new>`.
4. Fix the `ops` move answer so it reports the new order instead of "Nothing changed".
5. `aia polygon <doc> <layer> <id> --points x,y x,y … [--names …]` for triangles (beak, tufts) without JSON.
6. `aia relation <doc> a b` — touch / overlap / contain with numbers.
7. In `transform` answers for a part, the rotation applied and where its named/first point went, so the direction is
   visible in text.
