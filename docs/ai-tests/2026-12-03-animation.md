# AI test: a rigged character with a scene, a walk cycle, params and timing fixes (part 6, animation)

## Setup

- Date: 2026-12-03. Branch `rebuild`, after `80eb02d` ("Animation, step 2: aia commands for clips, keys, params and
  drives") plus the uncommitted work in the tree. The tester is an AI that only uses `node bin/aia.js …` and reads
  the PNGs `aia render` writes. No source, schema or docs were read (only `docs/ai-tests/2026-12-01-bones-2.md`, for
  the format of this report).
- Document: `prueba_anim_walker`, deleted at the end.
- Started from `aia help`, `aia guide start`, `aia guide animation`, `aia guide motion`, then `aia guide bones`,
  `aia guide switch`, `aia guide ops`, `aia help rect|switch|clip|key|keys|param|drive|render`.

## Task

"Draw a simple character (a body, a head with two eyes and a mouth that is a switch with a closed and an open
variant, and two legs with feet), rig it with bones, then:
1. Make a scene `wave` (Animate, to export) of 2 s where an arm or the head nods twice, with eases, and check it
   frame by frame with a strip.
2. Make a looping puppet clip `walk` (1 s) where the legs walk in place without the feet sliding on the ground —
   measure the planted foot with `bounds` at several times.
3. Make a param `mouth` (enum: rest, o) that drives a clip showing the open mouth, and a number param `head_turn`
   (-1..1) that turns the head both ways with two driven clips.
4. Then fix the timing: move a pose in time, change a key's curve, put the scene back to rest at its end."

After the task, probes: easing the stretch out of the setup, moving a key onto another, driving a scene, keying a
param in a driven clip and in a scene, `render --clip <scene> --param`, a key past the end, a part's rotation, an
unknown curve, `--pose` into a scene, deleting one track's key, addressing a key by the time the CLI prints.

## Result

**Done**, all four steps, with one refusal in the task itself (the param `mouth`) and one wrong picture (the arm).

1. **Character and rig.** `aia bone … body`, then `rect`/`ellipse --in body` for `leg_r`, `leg_l` (thigh, shin, foot
   each), `torso`, `arm_r`. The head needed `aia ops` (a group `head` with a vector `face` and a switch `mouth`:
   no command makes a group or a switch), then `ellipse` for `head_p`, `eye_l`, `eye_r` and `rect`/`ellipse --in
   mouth` for `mouth_closed` and `mouth_open`. Bones `spine` (root), `neck`, `shoulder_r`, `hip_l/knee_l`,
   `hip_r/knee_r`, later `ankle_l/ankle_r` to keep the feet level; bound with `aia bind … --bone`. One render with
   `--bones` showed it right.
2. **Scene `wave`.** `aia clip … wave --scene --duration 2`, then five arm keys and four head keys
   (`head.y+=12` / `+=0`, ease-in-out). My first arm keys were **absolute** (`shoulder_r.rotation=-130`) and the
   strip showed the arm swinging across the chest: `aia keys` then revealed the setup value is **180** (relative to
   `spine`, which points up). Rekeyed with `-=135`, `-=160`, `-=120`: a clean wave. Strips with `--times` and
   `--crop head,arm_r`, and `bounds head_p --clip wave --at 0.4` (y 102 vs 90 at rest), confirmed the two nods.
3. **Walk `walk`.** `aia clip … walk --puppet --duration 1 --loop loop`, then 9 poses (0, 0.125 … 1), each one
   `aia key` with 7 values (`spine.y` bob, hip, knee and ankle rotations of both legs). The angles were worked out
   by hand with two-bone IK (law of cosines) for a planted foot going from x+35 to x-35 in 0.5 s. `aia bounds foot_l
   --clip walk --at t` at the 5 keys: x 403 → 385.3 → 368.1 → 350.5 → 333, y 540 every time; at the 4 in-betweens
   y 540.2–540.6 (angles interpolate, the foot path is not exactly straight: at most 0.6 px). The other foot gave
   the same in the second half; `--at 1.25` equals `--at 0.25` (the loop works). The strip of 9 frames read as a
   walk.
4. **Params.** `aia param … mouth --options rest,o` was **refused**: `"mouth" is a switch layer, not a param (ids are
   shared)`. Because the following `aia drive mouth_o --by mouth=o` failed too, the next `aia key mouth_o --at 1
   mouth.active=mouth_open` silently made `mouth_o` a **scene**. Fixed with `aia clip mouth_o --delete`, `aia rename
   mouth mouth_sw`, then param, drive, key: `render --param mouth=o` showed the open mouth. `head_turn`: a point
   group `face.eyes` (8 points), `aia param head_turn --min -1 --max 1 --default 0`, `aia drive head_right --by
   head_turn` and `aia drive head_left --by head_turn=0..-1`, each with an in-between at 0.5 and the end at 1
   (`face.eyes+=±24,0 mouth_sw.x±=24 neck.rotation±=6`). Renders at -1, 0, 1 and `head_turn=1,mouth=o` (both add)
   all right.
5. **Timing.** `aia key wave --at 0.9 --to 0.95 shoulder_r`, `--at 1.2 --to 1.3`, `--at 0.3 --ease 0.2,0,0.1,1`,
   `--at 2 --setup` (back to rest at the end), then `--at 0 --setup` + `--at 0 --ease ease-in-out` to ease the start.
   `aia keys` and a strip confirmed each one.

The task took about **95 commands** (12 help/guide, about 83 doing and checking, 12 renders looked at), **2 refused**
(the param `mouth` and the `drive` after it), 1 wrong picture (absolute arm angles), 1 silent wrong result (the
scene `mouth_o`). Whole session with probes: about **110 commands**, **12 refused**.

Refusals and whether they helped:

| Command | Message | Helped? |
|---|---|---|
| `param mouth --options rest,o` (a switch `mouth` exists) | `"mouth" is a switch layer, not a param (ids are shared)` | Half: says why, not what to do (rename the switch, or pick another param id). The guide's own viseme example uses `mouth` for both |
| `drive mouth_o --by mouth=o` (no param yet) | `prueba_anim_walker has no param "mouth" (params: none yet: aia param <doc> <param> makes one)` | Yes |
| `key wave --at 0 --ease ease-in` (no key at 0) | `Nothing to change: wave has no keys at 0 s.` | No: does not say how to ease out of the setup (`--at 0 --setup` first) |
| `key wave --at 1.0 --to 1.3` (head.y has a key at 1.3) | `head.y already has a key at 1.3 s: move or delete that one first` | Yes |
| `drive wave --by head_turn` | `wave is a scene (Animate, to export), and params drive only puppet clips: make it one first, aia clip … wave --puppet` | Yes |
| `key head_right --at 0.5 mouth=o` | `head_right is driven by head_turn, so it cannot key params` | Yes (no next step needed) |
| `key wave --at 1 mouth=o` | `wave is a scene, and a scene keys no params …: copy a pose as keys with --pose <clip>, or make it a puppet clip` | Yes, very good |
| `render --clip wave --param mouth=o` | `wave is a scene: it plays only its keys, with no params` | Yes |
| `key wave --at 0.5 torso_p.rotation=10` | `torso_p has no point named "rotation" (it has no named points; use its index, as torso_p.0)` | No: misleading, should say a part has no rotation and its layer `torso` does |
| `key walk --at 0.5 … --ease bouncy` | `--ease "bouncy" is not a curve (curves: linear, step, ease-in, ease-out, ease-in-out, or [x1, y1, x2, y2])` | Yes (the `[…]` form differs from the help's `x1,y1,x2,y2`) |
| `key walk --at 0.13 --ease linear` (the CLI lists the key as 0.13) | `Nothing to change: walk has no keys at 0.13 s.` | No: the key is at 0.125 but every answer prints 0.13 |

What worked well:
- `aia guide motion`'s walk recipe (contact / down / passing / up, planted foot moving back linearly, measure with
  `bounds`) was exactly what I needed; following it the feet did not slide.
- `+=` / `-=` relative to the setup is the right way to key bones; the answer always prints the absolute value it
  stored, which is how I caught the arm mistake.
- `aia keys` shows each track with its setup value; `aia clip <doc>` gives a full overview of scenes, puppet clips
  and params.
- `render --clip --times` strips with `--crop <ids>`; `bounds --clip --at` numbers; `render --param a=…,b=…`
  showing which clips are at what time ("head_right at 1 s, head_left at 0 s").
- `--to`, `--ease` alone, `--setup`, `--pose`, `--delete <target>` all did what the help says on the first try, and
  each answer summarizes the clip.
- Errors about scenes vs puppet clips are clear and give the next command.
- A key past the end lengthens the clip and says so; `aia undo` took it back.

## What went wrong or was hard

| What | Why |
|---|---|
| **The guide's viseme example cannot work as written** | `aia guide animation` and `aia guide motion` both show `aia param puppet mouth --options …` together with `mouth.active=mouth_o`, i.e. a param and a switch both named `mouth`. Ids are shared, so the param is refused. The task (and any person) naturally calls both "mouth". The error does not suggest renaming the switch (`aia rename … mouth mouth_sw`) |
| **A failed `drive` turns the next `key` into a scene, silently** | After the `drive` was refused, `aia key mouth_o --at 1 …` made `mouth_o` a scene (the default). The answer did say "Made the scene mouth_o", but in a batch of commands it is easy to miss; later `drive` on it would be refused. A key on a new clip whose name was just used in a failed `drive` is a typical cascade |
| **Bone rotations are absolute and relative to the parent; the setup value is not visible until you key** | `shoulder_r.rotation=-130` meant to raise the arm put it across the chest: its setup is 180 (it points down from an up-pointing spine). The guide says "a bone's rotation is relative to its parent bone", but nothing before keying shows the setup's 180 (`aia bounds` gives joints and tips, not rotations). The examples in the guides use `=` (`elbow_r.rotation=-60`), which invites this mistake; `+=` should be the recommended form |
| **Times are printed rounded to 2 decimals, and cannot be typed back** | Keys at 0.125, 0.375, 0.625, 0.875 are listed as 0.13, 0.38, 0.63, 0.88 in every answer, in `aia keys` and in `aia clip`, and even "Changed the curve of 7 keys at 0.13 s" after `--at 0.125`. `--at 0.13` then finds nothing. The guide's own walk uses 0.125 steps |
| **No IK or foot-plant help: the walk needs hand trigonometry** | To keep the planted foot on the ground I computed hip/knee/ankle angles for 9 poses × 2 legs with the law of cosines. The guide says what the foot must do but not how to get the angles; without code execution an AI would guess and iterate with `bounds`. A "pin this point here at t" or a two-bone IK solve per key would make the recipe practical |
| **Easing out of the setup needs a key at 0 first** | `--ease` belongs to the key leaving a stretch; the first stretch (setup → first key) has no key, so `--at 0 --ease …` says "no keys at 0 s". The workaround (`--at 0 --setup`, then `--ease`) is in no help text |
| **A point group is keyed as its points, not as a group** | `face.eyes+=24,0` keyed 8 points as 16 tracks (`eye_l.eye_l_1.x`, …), named the points `eye_l_1…4` (the index was `eye_l.0…3`, so names are off by one from the indexes), and `aia clip` lists all 16. Points added to the group later will not follow, and there is no way to change the group's key in one go except by keying the group again |
| No command makes a group or a switch | The head group and the mouth switch needed raw `aia ops` JSON (`aia help switch` says so); everything else in the character was by name |
| A part's property that is not animatable gets a point error | `torso_p.rotation=10` → "no point named rotation". It should say parts animate fill, stroke, opacities, width and visible, and that rotation is the layer's (`torso.rotation`) |
| Odd wording in param answers | `mouth: enum: rest, o, rest rest` (reads like a typo for "rests at rest") |
| Moving several keys at once | `--to` moves one time's keys; moving a pose that spans two times (the head key at 1.0 and the arm at 0.95) needs one command per time, and they may collide (the refusal is clear) |
| Scaling part of a clip's timing | Only `aia clip --duration --stretch` (the whole clip). No way to scale a range of keys, as the editor's Scale keys on a selection does |

## Parity

Editor actions given by the person who started the test, and the ones around them.

| Editor action | By command? | How | Effort |
|---|---|---|---|
| Timeline: pick a key | Not needed | keys are addressed by `--at t [target]` | Easy, except times printed rounded (0.13 for 0.125) |
| Timeline: drag a key in time | Yes | `aia key … --at t --to t2 [target…]` | Easy; one time per command; collisions refused clearly |
| Timeline: delete a key | Yes | `aia key … --at t --delete [target…]`; without `--at`, every key of those targets | Easy |
| A key's curve | Yes | `aia key … --at t --ease curve [target…]` (named curves or a cubic-bezier) | Easy; the stretch out of the setup needs a key at 0 first |
| ◆ Key | Partly | `aia key … --at t target.prop=value` | Easy when you know the value; there is no "key what shows now at t" (the editor keys the current, interpolated pose); `+=0` keys the setup value only |
| ◆ Pose… | Yes | `aia key … --at t --pose <clip>` | Easy; worked into a scene too |
| ◆ Setup | Yes | `aia key … --at t --setup` | Easy |
| A channel's ◇ (key this channel) | Yes | `aia key … --at t target.prop=value` | Easy (same as ◆ Key for one property) |
| A channel's × (remove the channel) | Yes | `aia key … --delete target` (no `--at`) | Easy (read in the help, not tried) |
| Scale keys | Partly | `aia clip … --duration s --stretch` scales the whole clip | Moderate: no range or selection |
| «Driven by» per clip | Yes | `aia drive <clip> --by param[=a..b \| =option]`, `--none` | Easy; scenes refused clearly |
| Param editing in the Inspector | Yes | `aia param <p> --min --max --default \| --options --initial`, `--description`, `--delete` | Easy; ids shared with layers trip the common names (`mouth`) |
| Scrubbing / previewing | Yes | `render --clip --at`, `--times` strips, `--param`, `bounds --clip --at --param` | Easy, the strongest part |
| Clip length, loop, description | Yes | `aia clip … --duration --loop --description` | Easy |
| Undo a key | Yes | `aia undo` | Easy |

No editor action from the list is missing a command; the gaps are "key the current pose", selection-wide moves and
scaling, and exact time display.

## Commands I would have wanted (most useful first)

1. Exact times in every answer (0.125, not 0.13), or `--at` matching the printed rounding.
2. A fix for the viseme example: either the guide uses `mouth_sw` (or similar) for the switch, or the param error
   says "rename the switch (aia rename <doc> mouth mouth_sw) or pick another param id".
3. `aia key … --at t <target>…` without values to key what shows at t (the interpolated pose), as ◆ Key does.
4. A foot-plant / two-bone IK helper: `aia key <doc> <clip> --at t --reach knee_l=405,545` (solve hip and knee so
   the tip reaches that point), or `aia bounds --bones` giving each bone's current rotation so `+=` can be computed.
5. Bone rotations visible before keying (`aia bounds` listing each bone's rotation and its parent-relative setup
   value), and the guide's examples written with `+=` / `-=`.
6. `--ease` at time 0 with no key there making the setup key for you (or the error suggesting `--at 0 --setup`).
7. `aia key … --from a --to b --by dt` (or `--at a,b,…`) to move or scale a range of keys at once.
8. Point groups kept as one track (`face.eyes`) instead of expanded points, or at least `aia clip` listing them
   compactly.
9. `aia group`/`aia switch --new` (or `aia layer --type group|switch`) to make a group or a switch without raw JSON.
10. Error for non-animatable part properties listing what a part can animate and pointing to the layer.
