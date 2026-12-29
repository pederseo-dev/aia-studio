# Correcting a finished drawing: Rita A (2026-12-29)

## Setup

- An outside AI with vision, working only with `node bin/aia.js`, its answers and the PNGs of `aia render`.
- Document: `prueba_rita_a`, a copy with three designs (`rita_a`, `rita_b`, `rita_c`). It was left in place for the user.
- No script generated commands. The changes were typed out and sent to `aia run -`. One read-only shell loop ran `show`
  on 10 layers.

## Task

Leave only design A; make the legs a bit longer, add a neck that shows, and make the face warmer (eyes and smile)
without losing her mischief. The rest of the design stays as it is.

## Result

Done. The final drawing takes 5 undo steps.

| Kind of call | `aia` calls | Notes |
| --- | --- | --- |
| Help and guide | 13 | 8 `help` (one of them the list), 5 `guide` (the list, `start`, `ops`, `paths`, `masks`) |
| Looking | 23 | 8 `render`, 12 `show`, 1 `bounds`, 1 `history`, 1 `list` |
| Changing | 8 | all `aia run -`: 5 accepted, 3 refused; the 5 accepted ones hold 54 commands, and each ends in a render |
| **Total** | **44** | in 16 terminal calls, since several `aia` calls were chained in one |

What changed:

- **Only A**: `rita_b` and `rita_c` deleted. The artboard went from 2400 × 1160 to 880 × 1320 and the figure was centered
  in it. Nobody asked for the new artboard size; it was my decision.
- **Legs**: 70 units longer (trousers scaled 1.37 in height, shoes moved down, knee lines moved 40).
- **Neck**: the head went up 126 units, a new layer `a_neck` went to the back, and the sweater got a scooped neckline.
- **Face**: lids a little higher and more curved, flatter lower edge of the eyes, pupils 14 % bigger, inner ends of the
  brows up, both corners of the mouth up with teeth showing, a blush on the left cheek. The sideways look, the uneven
  brows, the teal lids and the smile that is higher on one side stay.
- **Wrist of the hand with the mate**: two points moved to reduce a notch in the outline that was there before.

## Refused

All three were the same first batch. Each time the whole batch had to be sent again.

| Error | Did it say what to do? |
| --- | --- |
| `Line 20 (render …): --out does not go inside: the image comes back in the answer (from a terminal: aia run <file> --out file.png)` | Yes. `help run` also says it, less clearly ("from a terminal, --out says where to") |
| `Line 7 (transform prueba_rita_a a_shoe_l a_shoe_r --move 0,70): the parts are in different layers: transform them layer by layer` | Yes |
| `Line 12 (transform prueba_rita_a a_hair_back a_head a_eye_l a_eye_r a_face_lin…): "a_hair_back" is not a part: layers turn one at a time, around their origin` | Partly: I was moving, not turning. The usage line, `transform <doc> <id>...`, suggests that several layers work |

## What went wrong or was hard

| What | Why |
| --- | --- |
| Moving the head took 7 commands, twice | It is 7 sibling layers, and `transform` takes one layer at a time, even for a plain `--move` |
| Only one error per try | The batch stops at the first bad line, so three independent mistakes cost three full sends |
| Two coordinate systems to keep in mind | `bounds` and `render --grid` give artboard places; `path`, `move` and `add-point` take the layer's. The group was offset by 60, and later the body by 44,170 and the head by 44,60 and then 44,44. I subtracted by hand every time |
| The warning about coordinates comes late and names the wrong thing | `a_neck is transformed` appears after drawing; the transform is of its group `rita_a`, not of `a_neck`. It does not give the offset |
| First version of the eyes and lips was lumpy | My points: with `--points`, a point slightly off the arc makes a wave, and it only shows in the render. Corrected in one more call |
| 10 `show` calls to read the vertices | To correct a curve I needed its present points, and `show` takes one id at a time |

## What I had to guess

- That `ops` is allowed inside `run`. `help run` lists what goes alone and `ops` is not there, so it was a fair guess.
- That the artboard is resized with `set` on `meta`: `guide ops` says so, but no command in `aia help` does.
- How far to raise the head. The chin covered the shoulders by about 100 units, which no measure says directly; I hid the
  head with `--only` to see what was under it.

## Commands I would have wanted, most useful first

1. `transform` (at least `--move`) on several layers, and on parts of different layers, in one command.
2. Artboard coordinates as input: an `--artboard` flag on `path`, `move`, `add-point` and `ellipse`. Failing that, the
   offset of the layer in the answers of `bounds` and `show`.
3. `run` reporting every line it can already tell is wrong, not only the first.
4. `aia points <doc> <part>…`: the points of several parts, short, in the form `--points` takes, ready to edit and redraw.
5. `aia delete-layer` and `aia artboard <doc> --width --height`, so as not to write JSON for two ordinary actions.
6. A before and after render, side by side, to check that the rest of the design did not change.

## What I am still not happy with in the drawing

- The wrist of the hand with the mate still has a small bump where the hand's line meets the forearm's.
- The hair behind the ear shows two small loose bits of line, and the pocket shows a double edge at its top corners. Both
  were in the original and I left them.
- The figure is taller and slimmer in its proportions; the hunched pose, with the chin on the chest, is partly lost. That
  comes with a visible neck, but the user should judge whether 126 units is too much.
- The teeth are one plain band, and the lower lip is a bit heavy.
- The seven head layers keep a transform of their own; a group for the head would be cleaner for later work.
