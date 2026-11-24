# AI test: Select Shape, order, caps/joins and Hide Edge over several stretches (part 4) with the `aia` CLI (2026-11-24)

**Setup.** An AI agent with only `node bin/aia.js …` (no repo files, no source) and the images `render` writes.
It learned the tool from `aia help`, `aia help <command>` (fill, shape, edge, order, rect, show, render, crossings)
and `aia guide` (start, ops, points, path, types).

**Task.** A new document `prueba_ai_order`: two overlapping rounded rectangles as lines, a shape (fill and stroke) in
each with Create Shape (`aia fill` / `aia shape`). Then: find out by command what is drawn at a given place (which
parts, top to bottom, and whether each is a line, a fill or a stroke); put the second rectangle's fill under the
first rectangle's line but over its fill; give one stroke square caps and a bevel join after it was made; hide three
sides of one rectangle's stroke at once (or in as few commands as possible). Render to check, delete at the end.

**Result: done except "what is at this place" (no command; worked out by hand from `show`), about 55 commands (of
them 6 renders, ~14 help/guide), 12 refused (5 guessed command names for a hit test, 1 `fill`, 1 multi-point
`edge`, 5 on purpose to probe errors).** Layer `ink`: `a` (box 150,150,300,200, radius 30) and `b` (box
330,250,300,200), both 8-point lines with no fill. `aia fill ink --at 580,400 …` made `b_fill` + `b_stroke`; the same
for `a` at 200,200 was refused (see below), so `aia shape ink a.0 … a.7 …` made `a_fill` + `a_stroke`. `aia order
b_fill --down` (one command) gave `a_fill, a_stroke, b_fill, a, b_stroke, b`; the answer printed the whole order of
the layer, which made it easy to check. Cap/join afterwards: one raw `ops set` on `a_stroke` (`strokeCap: square`,
`strokeJoin: bevel`). Three sides of `a_stroke` (top, right, bottom and the two corners between them = 5 stretches):
`edge` with a run of points was refused; done once in **one** `ops` batch (rewrite all 8 vertices of `a` to name
them + `set hiddenEdges` with 5 pairs), then undone and redone with **five** `aia edge` commands. Both gave the same
render: only the left side and its two corners of the dark red stroke remain, with square ends. Document deleted.

## What went wrong or was hard

| What | Why |
| --- | --- |
| **No command answers "what is drawn at x,y"** | The editor's Select Shape (Q) tells whether a click takes a line, a shape's fill or a shape's stroke, and Alt+click goes down through the stack. By command I guessed `at`, `pick`, `hit`, `select`, `whats-at` (all "There is no command …"). I had to read `show`, know the order (bottom to top), resolve that `a_fill` is just two refs following `a`, and do the geometry myself (inside the box? within half a stroke width of the outline? is the stretch hidden?). For 450,300 the answer is, top to bottom: `a` (line, its stroke), `b_fill` (fill), `a_stroke` (stroke, hidden there after the last step), `a_fill` (fill); `b_stroke`/`b` do not reach it. Easy to get wrong with curves, holes, hidden edges and transformed layers. |
| **`fill --at` inside one closed line refused because another line crosses it** | `aia fill ink --at 200,200` (inside `a`, outside `b`) answered "lines of ink around 200, 200 cross without a weld: weld them where they cross (b)". `a` alone closes the gap around that place, and I did not want to weld the two rectangles (that would cut each shape at the crossings). The message told me what to do, but not the alternative that worked: `aia shape` with all of `a`'s points. The help of `fill` could say "or name the points with aia shape". |
| **No style command for an existing part** | Cap and join after creation need `aia ops '[{"op":"set","target":"a_stroke","props":{"strokeCap":"square","strokeJoin":"bevel"}}]'`. Found via `aia guide path`; the same gap as in the 2026-11-20 test. The editor does it with two icon buttons. |
| **Hiding several stretches at once: 5 commands, or 1 hand-written batch** | `aia edge doc a_stroke a.0 a.1 a.2 a.3 a.4 a.5 --hide` is now refused clearly ("takes two points, next to each other: run it once for each stretch"), better than last time's silent use of two. But the editor's drag over several stretches has no single command: either 5 `edge` calls (5 undo steps) or one `ops` batch where I must rewrite every vertex of the line to give the points names (no op names one vertex), then write `hiddenEdges` pairs by name. |
| "Three sides" of a rounded rectangle is five stretches | The corner arcs are their own stretches (a.1–a.2, a.3–a.4), so hiding the "sides" leaves corner pieces unless they are hidden too. Not a bug, but a run/range form would avoid counting it out. |
| Auto names do not match indices (again) | After the shapes and the edges: `a.0 = a_1`, `a.4 = a_2`, `a.1 = a_3`, `a.2 = a_4`, `a.3 = a_5`, `a.5 = a_6`. The `edge` answers do say "named now: a.a_3", but reading `hiddenEdges` later needs `render --labels`. |
| Bevel join does not show on a rounded rectangle | Every point of `rect --radius` is smooth (tangent handles), so the join never shows; only the square caps at the opened ends are visible. Same remark as last time: the help could say joins show only at corners. |
| `order b_fill --below a` answered "Say one of --up, --down, --top or --bottom" | An unknown flag is not named as unknown. Also there is no "place it right under/over X": to put a part between two others you count `--down` steps (or use `ops move` with an index). Here one step was enough. |
| "Under the first rectangle's line" is ambiguous with shapes | Each rectangle is three parts (line, fill, stroke). I chose `b_fill` right under `a` (over `a_stroke`), so the thick dark red stroke is covered by blue in the overlap and only the thin line shows. Putting it under `a_stroke` would be a second `--down`. The `order` answer listing the full layer order made the choice visible. |

Refusals, all clear about what to do: unknown commands ("There is no command … (aia help lists them)"), `fill` over
an unwelded crossing (names the crossing line), `edge` with more than two points, `edge` with the same point twice
("draws no stretch between these two points: they must be next to each other …"), `order` without a direction,
unknown id ("there is no object \"zz\""), bad `strokeJoin` value ("must be one of: round, miter, bevel").
`order a_fill --down` at the bottom was not refused: "already at the bottom, nothing changed".

What worked well: `aia shape` with all 8 points of a closed line; the shape parts land just under their line;
`order` prints the full bottom-to-top order of the layer after each move; `edge` names missing points and tells you
that the line still draws its own stroke over the shape's stroke, with the exact command to hide that too; `ops`
with `hiddenEdges` accepted a list of 5 pairs at once; `undo` took back the whole batch (names and hidden edges);
square caps show at the opened ends in the render.

## Parity with the editor (Select Shape, cap/join buttons, Hide Edge drag)

| Editor action | By command? | How / how hard |
| --- | --- | --- |
| Select Shape (Q): see what a click takes (line, shape fill or shape stroke) | **No** | No hit-test command. Only by reading `aia show`, the order and the geometry by hand. The most important gap. |
| Select Shape: Alt+click goes down through what is under | **No** | Same: no list of what is under a place. By hand from the order (bottom to top in `show`, or the line `order` prints). |
| Select Shape: ↑/↓ raise or lower the selected part in its layer | Yes | `aia order <doc> <id> --up/--down` (also `--top/--bottom`, several ids). Easy; prints the new order. |
| Inspector: stroke cap icon buttons on an existing part | Partly | Only raw `ops set` with `strokeCap`. At creation `--stroke-cap` on rect, ellipse, fill, shape. |
| Inspector: stroke join icon buttons on an existing part | Partly | Only raw `ops set` with `strokeJoin`. Same as above. |
| Hide Edge: drag across several stretches at once | Partly | One `aia edge` per stretch (5 commands, 5 undo steps), or one hand-written `ops` batch that renames every vertex of the line and sets `hiddenEdges`. No range form. |
| Hide Edge: one stretch | Yes | `aia edge <doc> <part> <p1> <p2> --hide`. Easy. |

## Higher-level commands I would have wanted (most useful first)

1. `aia at <doc> x,y [--layer L]`: what is drawn there, top to bottom, each with its kind (line, shape fill, shape
   stroke, element; hidden stretch or not) and its layer — the Select Shape / Alt+click answer by command.
2. `aia edge <doc> <part> <p1> <p2> <p3> … --hide` hiding every stretch of the run (or `--from p1 --to p4`), as one
   step, like the editor's drag; optionally `--with-line` to hide the same stretches on the line too.
3. `aia style <doc> <part>... [--stroke-cap …] [--stroke-join …] [--fill …] [--stroke …] [--stroke-width …]` to
   restyle existing parts like the Inspector buttons.
4. `aia order <doc> <id> --above <id> | --below <id>`, so "under a's line but over a's fill" is said directly.
5. `fill --at` falling back to the single closed line around the place when other lines only cross it (or its
   error suggesting `aia shape` with that line's points).
6. Auto point names that follow the index (`a_0` for index 0), so names and indices do not cross.
