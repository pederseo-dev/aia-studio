// The guide for the AI, split in short topics (`aia guide <topic>`): a few written by hand, and one per type of the
// schema, generated from it, so the help never drifts from what the validator accepts.

/**
 * @typedef {import('./schema.js').Schema} Schema
 * @typedef {import('./schema.js').PropertySpec} PropertySpec
 */

/** @type {Record<string, { title: string, text: string }>} */
const TOPICS = {
  start: {
    title: 'How aia-studio documents work, and how to work on them',
    text: `A document is a flat list of objects, each with a stable id that is also its name ("head", "left_eye") and the
id of its parent (null at the root). The list is in tree order; siblings draw in order, the last one on top.

Layers (at the root, or inside a group, a switch, a mask or a bone layer):
  group    holds other layers
  skeleton a bone layer: holds bones and the drawing they move. aia bone <doc> <bone layer> <bone> --from x,y
           --to x,y makes one; aia bind <doc> <layer|part|point> --bone <bone> binds drawing to it (or --near:
           each point to its nearest bone); aia render <doc> --turn <bone>=30 tries it (aia guide bones)
  switch   holds layers and shows one of them at a time (its variants: mouths, eyes, hands): aia switch <doc> <switch>
           lists them, aia switch <doc> <switch> <layer> shows another (aia guide switch)
  mask     holds layers; the one at the back is its shape, and the others show only inside it (a pupil in its eye, a
           tongue in its mouth), with the shape's line over them: ops create type "mask" (aia guide masks)
  vector   holds parts: the drawing
  image    a picture (PNG, JPEG, WebP, SVG), for example a reference to draw over: aia image <doc> <file>
           (aia guide image). Lower its opacity and lock it to trace over it.
Parts (inside a vector layer):
  path     an outline of vertices with fill and stroke. Every shape is a path: a rectangle is 4 corners, an ellipse
           4 vertices with curve handles. A part's vertices are in its layer's own coordinates: the same as the
           artboard's until the layer (or a group it is in) is moved, turned or scaled with its transform.
Animation (at the root, never drawn; aia guide animation):
  clip     keys over time: a scene (Animate mode, a timeline to export), a puppet clip (--puppet) or a pose
           (--pose) (Puppet mode, played live by an app): aia key <doc> <clip> --at 0.5 arm.rotation=30
  param    Puppet: a control (head_turn, viseme) whose stops blend poses: aia param <doc> <param> --stop 1=<pose>

Making a character, read each one when you get there: aia guide design before drawing it · aia guide bones before
rigging it · aia guide acting before moving it.

Work like this:
  1. aia show <doc>                 read the document as it is saved
  2. aia history <doc>              steps with origin "user" are the person's own touch-ups: keep them
  3. several commands in one call   one on each line: draw a zone (the head) and end with render <doc>, to see it in
                                    the same answer; then the next zone (the torso). Fix what is wrong (aia undo <doc>
                                    takes back the whole call)

One call, many commands (over MCP, write the lines in the command; from a terminal, aia run <file> or aia run -):
  path face hair tuft --points "200,120! 215,60 290,40! 258,75 260,120! Z" --fill #3a2a20
  ellipse face eyes eye_l --box 210,180,60,50 --fill #ffffff
  order face hair --top
  render face --crop hair,eyes
All or nothing: if a line fails nothing changes, and the answer says which and why. Each line sees what the ones before
did, and all of them are one step to undo. new goes alone, before (aia help run says what else). Rough in the whole
figure first and look at it; then go zone by zone.

Measure, do not guess. Every place you read is on the artboard (x right, y down, from its top left corner):
  aia bounds <doc> [id…]            the box (x,y,width,height, as --box takes it) and center of each part and layer
  aia render <doc> --grid           a grid numbered in artboard units, to read places off the picture
  aia render <doc> --crop eye_l     a closer look around some parts (or --crop x,y,w,h); --only eye_l draws just them
The commands that draw or move answer with where the result is on the artboard. If you cannot see images, work
from those numbers and aia bounds.

The person sees your changes live in the editor and can change anything by hand.
Layers have a transform of their own (x, y, rotation, scaleX, scaleY around their origin) that moves the whole
layer without changing its vertices: aia transform <doc> <layer> --rotate 20. Transforming a part rewrites its
vertices: aia transform <doc> <part> --move 10,0. A transformed layer always keeps an origin (it is set where it
turns the first time), and changing the origin moves its x, y too, so the layer stays where it is.
Coordinates: every place a command takes (--points, --d, --box, --to, --at, --move, --around…) is on the artboard, as
the ones bounds and render say, also in a layer that is moved, turned or in a group that is. Only what is stored is in
the layer's own coordinates: the vertices of ops and show, a layer's x, y, and the values of aia key.

Undo: aia undo takes back your own steps only. It is refused when it would take away or overwrite what the person
did after that step (it says what); aia undo --skip then leaves that step as it is and goes on with older ones.

Drawing without writing vertices (the layer is made if it is not there):
  aia path face hair tuft --points "200,120! 215,60 290,40! 258,75 260,120! Z" --fill #3a2a20
    any shape with curves (hair, a hand, a nose), by the points it goes through: smooth at each one, a corner with !,
    closed with Z, an open line without. --redraw draws a part that is there again, to correct it, keeping what hangs
    from its points. --d takes SVG path data instead, for exact curves (aia guide paths)
  aia rect face ink mouth --box 100,80,200,60 --radius 8 --fill #e05555
  aia ellipse face ink head --box 200,100,400,400 --points 8 --names top,tr,right,br,bottom,bl,left,tl
  aia copy face ear_l --move 300,0 · aia copy face ear_l --id ear_r --mirror 400 (the other side, across x = 400)
  aia rename face ear_l_2 ear_r (layers and parts share one set of ids; what names it follows)
  aia transform face eye_l eye_r --scale 1.2 (together, around their center); aia transform face hair eyes mouth_l --move
  0,-60 (several layers at once, a whole head)
  aia points face hair (the points of parts as --points takes them: change what is off, and send them with --redraw)
  aia order face mouth --top (inside a layer, a part higher in the order is drawn over the ones below; --up, --down,
  --top, --bottom)
  aia at face 120,80 (what is drawn there, from the top down: elements, shapes' fills and strokes)
  aia style face mouth --fill #c04040 --stroke-cap butt (restyle parts already drawn; the same flags as aia rect)

Topics: aia guide design · aia guide ops · aia guide paths · aia guide points · aia guide masks · aia guide bones ·
aia guide acting · aia guide animation · aia guide motion · aia guide types · aia guide <type>`,
  },
  ops: {
    title: 'Operations: the only way to change a document',
    text: `The commands make these operations for you; to draw many parts at once, send many commands in one call (aia help
run). Write them yourself for what no command does: making a group, a mask or a switch, moving a layer into another.

A batch is a JSON list of operations. It is atomic: if one fails, nothing changes, and the error says which
one and why. Each batch is one step in the history: aia undo takes back the whole batch, so keep one concern per
batch (fix the ears in one, recolor in another).

  { "op": "create", "type": "vector", "id": "head", "parent": "body", "index": 0, "props": { ... } }
      parent: omitted or null = the root; index: place among the siblings (0 = at the back; omitted = on top)
  { "op": "set", "target": "head", "props": { "visible": false } }
      target "meta" changes the document itself (name, width, height, background).
      A value equal to the default removes the property; only what differs from the defaults is stored.
  { "op": "delete", "target": "head" }               with everything inside it
  { "op": "move", "target": "head", "parent": null, "index": 0 }
  { "op": "rename", "target": "head", "id": "face" }  references to it follow

Example, a layer with a red square:
  aia ops face '[{"op":"create","type":"vector","id":"face"},
    {"op":"create","type":"path","id":"square","parent":"face","props":{"fill":"#e05555",
      "vertices":[{"x":100,"y":100},{"x":200,"y":100},{"x":200,"y":200},{"x":100,"y":200}]}}]'

The properties of each type: aia guide types, then aia guide <type>.`,
  },
  paths: {
    title: 'Paths: vertices, curves, open lines',
    text: `A path is { vertices, closed, holes?, hiddenEdges? } plus the part's style (fill, stroke, strokeWidth,
fillOpacity, strokeOpacity, strokeCap, strokeJoin, visible). holes are closed outlines cut out of its fill (a donut); shapes made by aia fill / aia shape
get them by themselves.
Without writing vertices, by the points the outline goes through, its curves worked out:
  aia path face hair tuft --points "200,120! 215,60 290,40! 258,75 260,120! Z" --names root_l,side,tip,belly,root_r
  aia path face lines smile --points "150,200 200,220 250,200"     (no Z: an open line, with no fill)
  aia path face props ring --points "0,0! 90,0! 90,90! 0,90! Z 45,25 65,45 45,65 25,45 Z"   (an outline inside: a hole)
  aia path face hair tuft --points "…" --redraw                    (corrects it: names, welds, bones and keys go on)
Smooth is the default: at a point the line goes the way from the one before to the one after. ! makes a corner (a tip, a
valley, where hair meets the skin), and between two corners the line is straight. Few points, where the outline turns
most and at its widest places; 4 around a center make a circle. Too round a bend: one more point near the turn. A
straight stretch with round ends: a point at each end of the stretch.
To correct one: aia points face hair gives its points, on the artboard, in this same form.
For exact curves, SVG path data (M L H V C S Q T A Z, lowercase from the last point):
  aia path face hair tuft --d "M200,120 C190,60 240,30 290,40 C260,55 255,90 260,120 Z" --names root_l,tip,root_r
  aia path face lines smile --d "M150,200 Q200,240 250,200"        (no Z: an open line, with no fill)
  aia path face props ring --d "M0,0 H90 V90 H0 Z M30,30 H60 V60 H30 Z"   (an outline inside: a hole)
A curve goes on smoothly through a point when the control before it, the point and the control after it are in
line (S does it by itself); a tip or a valley is where they are not. Look at it, and --redraw what is off.
Several parts in one step: one line each in the same call (aia help run).

A vertex is { "x": 10, "y": 20 } (a corner). A curve vertex adds tangent handles relative to it:
  "in"  { x, y }  toward the previous vertex
  "out" { x, y }  toward the next one
A smooth curve has in and out pointing opposite ways. A circle of radius r centered at (cx, cy):
  k = r * 0.5523
  [{ "x": cx,     "y": cy - r, "in": { "x": -k, "y": 0 }, "out": { "x": k, "y": 0 } },
   { "x": cx + r, "y": cy,     "in": { "x": 0, "y": -k }, "out": { "x": 0, "y": k } },
   { "x": cx,     "y": cy + r, "in": { "x": k, "y": 0 },  "out": { "x": -k, "y": 0 } },
   { "x": cx - r, "y": cy,     "in": { "x": 0, "y": k },  "out": { "x": 0, "y": -k } }]
closed: true (the default) joins the last vertex to the first. An open line is "closed": false, usually with
"fill": null. fill or stroke null = none. fillOpacity and strokeOpacity (0 to 1, default 1) make each one
see-through: a shadow is a dark fill with "fillOpacity": 0.3.
strokeCap is how the stroke ends (round, square, butt) and strokeJoin how it turns at corners (round, miter, bevel);
both are round unless set (aia rect … --stroke-cap butt --stroke-join miter).
hiddenEdges are stretches of the stroke that are not drawn, the fill untouched (Moho's Hide Edge), each the pair of
named points at its two ends: "hiddenEdges": [["head.p2", "head.p3"]]. aia edge does it by name (aia guide points).`,
  },
  points: {
    title: 'Named points, shared points (welding) and point groups',
    text: `Named point: a vertex with a name, unique in its part: { "x": 50, "y": 80, "name": "chin" }.
Elsewhere it is called "<part>.<name>": "jaw.chin".

Shared point (a weld, as in Moho): a vertex of another part of the SAME vector layer can be the same point:
  { "ref": "jaw.chin" }                      or with its own curve handles: { "ref": "jaw.chin", "in": { ... } }
It has no x, y of its own: it is wherever jaw.chin is, so the two outlines stay joined when jaw.chin moves.
Rules (a batch that breaks them is refused):
  - the point it names exists and has a name; it is in another part of the same layer
  - it is not itself a shared vertex (share the original point instead)
  - a shared vertex has no name of its own
What batches do with shared points, the same for you and for the person in the editor:
  - giving a shared vertex an x, y moves the point it shares (it is the same point)
  - deleting a part or a point that others share leaves those vertices where they were, as points of their own
  - renaming a part (rename) updates the references to its points

The commands do this by name, without writing vertices (points are part.point or part.index, from 0):
  aia weld face mouth.0 jaw.chin      mouth.0 shares jaw.chin from now on (a target without a name gets one)
  aia weld face mouth.2 --on jaw      onto jaw's line, where it is nearest (a point is added there)
  aia weld face line.0 line.5         the two ends of one line close it; --join makes two lines one
  aia unweld face mouth.0             it keeps its place, as a point of its own
  aia name face head.3 chin           names a point (shares and groups follow a new name)
  aia add-point face head --at 120,40 a point on the line, where it is nearest, without changing its shape
  aia show face --resolved            each shared vertex with the x, y of the point it shares
  aia delete-point face head.3        (whoever shared it keeps its place)
  aia curve face head.3 · aia corner face head.3    smooth curve or corner, as in point editing
  aia render face --labels            the picture with elements named, named points labeled, shared points ringed

Following a curve: a stretch of an outline can go along another part's outline instead of having its own curve,
so a fill and a line drawn over the same points stay together when the line is curved:
  "vertices": [{ "ref": "jaw.ear_l", "follow": "jaw" }, { "ref": "jaw.ear_r" }, { "x": 50, "y": 200 }]
From ear_l to ear_r this outline goes along jaw (its points and curves in between). Both ends of the stretch are
points jaw passes through: its own, or points of another part that jaw shares too (where two lines were welded), so a
fill can turn from one line onto the next at their junction. On a closed jaw it takes the short way; "way": "long"
takes the other. A part that follows others is never followed: fills follow lines, not other fills.
Usually you do not write these by hand. A shape (Moho's Create Shape) fills a gap between lines with two parts that
follow them, under them: <line>_fill (only the fill) and <line>_stroke (only the stroke, when --stroke is given),
named after the line it goes along most (or --id name), each with its own place in the order (aia order):
  aia fill face ink --at 120,80 --fill #f0c040        the gap the lines close around that place
  aia shape face ink head.0 head.1 mouth.0 …          the points around it (and around its holes)
Shapes inside the gap that do not touch its lines become holes. Shapes add up: a second one is head_fill_2; recolor
one with a set op. Renaming a line renames its shapes (head_fill → face_fill). Only welded points join lines: where
lines cross without a point, aia crossings face ink lists the places and --weld all welds them there.
Covering is a matter of order: a shape's fill and its stroke are two parts, so other parts can go between them. For
what moves and crosses an edge, use a mask instead (aia guide masks).
  aia follow face skin.0 skin.1       (--long: the other way; --off: stop following)

Hiding stretches of a stroke (Moho's Hide Edge), without touching the fill: name the part whose stroke it is and
points next to each other along that stroke. For an element they are its own points; for a shape that follows a line
they are the line's points (the stretch between them is the piece hidden). Several points hide the stretch between
each one and the next, in one step:
  aia edge face head head.2 head.3 --hide             (--show draws it again)
  aia edge face head head.0 head.1 head.2 head.3 --hide   three stretches at once
  aia edge face head_stroke head.chin head.4 --hide   the shape's stroke, between two points of head
The line draws its own stroke over its shape's stroke: to leave only the fill there, hide the stretches in both (the
answer says so), or give the line no stroke (aia style face head --stroke none). aia at face x,y says what is where.
Points without a name get one (the part's hiddenEdges keeps pairs of names). A hidden edge whose point is deleted, or
whose points stop being next to each other (a point added between them), is dropped.

Moving points by name, without sending the vertices again (the vertices that share them follow):
  aia move face head.chin --to 400,470          one point to a place
  aia move face head.ear_l_top head.3 --by -10,0  points by an offset (head.3: the vertex at index 3, from 0)
  aia move face face.upper_lid --by 0,-6        all the points of a point group

Point groups belong to the vector layer, a list of named points of its parts:
  { "op": "set", "target": "face", "props": { "groups": { "upper_lid": ["lid.top", "brow.mid"] } } }
  aia group face face.upper_lid lid.0 lid.1 brow.mid    (--add, --remove, --delete)`,
  },
  design: {
    title: 'Designing a character, before and while drawing it: who it is, shapes, silhouette, colors, made to move',
    text: `Advice, not rules of the tool: nothing here is checked or refused, and what the person asks for comes first. Go in
this order: what is wrong in a big shape is not fixed by its details.

1. Before drawing, know in a line or two: who it is and its age, one trait (proud, shy, always late), its part (hero,
   helper, nuisance), the style, and what it is for. What it is for changes the work:
     Puppet (an app plays it live)   a mouth for each sound, eyes that shut, a mood or two, hands for its gestures
     a scene to export as video      only what its shots show
     a sprite in a game              few colors and big shapes: it is seen 60 to 100 px high
   What the person did not say: ask it, three short questions at most, in one message. If there is no one to ask, or they
   leave it to you, say your choice in one line and go on.

2. Shapes, from the trait. By habit people read round as gentle, square as steady or stubborn, pointed as sharp, quick or
   dangerous. It is a habit, not a law, and going against it is a joke in itself (a round, tiny villain). Pick one shape for
   the body and another for the head or the hair: a night guard who is a brick with a small egg on top. Make one thing
   clearly too big or too small, for a reason: a big head looks younger, big hands stronger, long legs more elegant.

3. The whole figure first, in 5 to 10 plain shapes: body, head, limbs, feet, and what makes it itself (a hat, a tail).
   No face yet. Then look at it as a shadow, and small:
     aia render puppet --silhouette
     aia render puppet --silhouette --width 80
   Say what you see as if you did not know it: who is it, which way does it look, where are its hands? What you cannot tell,
   change now, in the big shapes: take an arm off the body, make the hat taller, lean the whole figure. Only then hair and
   clothes, and look again; the face, folds and buttons last.

4. Few colors: 3 to 5, and one for the lines. They have to be told apart by how light they are, not only by their hue:
   the light of a color, from 0 to 255, is about 0.3 red + 0.6 green + 0.1 blue (#e05555, that is 224, 85, 85, gives 127).
   Two that touch with less than about 40 between them melt into one: make one lighter, or put a line between.
   The lightest or strongest color goes where people should look, usually the face.

5. Not a mirror, and not the same shape all over. Copy a side (aia copy … --mirror) to save work, then change it: a parting
   in the hair, one brow higher, a pocket on one side, the weight on one leg. Mix long with short and curved with straight:
   if every part is the same oval, the eye has nowhere to go.

6. Made to move. First write down what it will do (wave, drink, look aside), and draw the pieces that needs, no more:
   more can be added later. Then:
   - One layer per piece that moves, cut at the joints (aia guide bones). Nothing drawn on elbows, knees or wrists: no seam,
     stripe, patch or hem across them; end a sleeve before the elbow or after it. Bend each joint and look:
       aia render puppet --turn elbow_r=60 --crop arm_upper_r,arm_lower_r
   - The setup is the rest: arms loose and a little away from the body, mouth shut, looking ahead, weight on both feet (or on
     whatever holds it up: a pot, a tail). A smile, crossed arms or a hand on the hip is a pose for later: from a
     pose, every gesture starts by undoing it.
   - The front view first. If it turns its head, the 3/4 view after, with eyes, nose and chin at the same heights as in the
     front one (aia bounds puppet eye_l eye_l_3q: compare y), or the head hops when it turns.
   - Mouths and hands that change shape are variants of a switch (aia guide switch), named so that they sort: mouth_rest,
     mouth_a, mouth_o; hand_open, hand_fist, hand_point. All the variants of a hand have the wrist in the same place, and
     all the mouths the same center (aia bounds gives it).

7. Look before you call it done, and fix what fails:
     aia render puppet                                       is it who you said in step 1?
     aia render puppet --silhouette --width 80               still?
     aia render puppet --crop head                           do the eyes look at the same place? is the mouth shut?
     aia render puppet --turn shoulder_r=-60,elbow_r=-60     do the pieces hold together? (with your bones)
     aia bounds puppet                                       is all of it inside the artboard, with room for its arms?
   Then two or three poses very far from the rest (aia clip puppet <pose> --pose, then its keys): if it cannot take them,
   mend the drawing now. How to move it: aia guide acting.`,
  },
  bones: {
    title: 'Bones and binding: how to rig a character, in order',
    text: `A bone layer (type skeleton, Moho's) holds the bones and the drawing they move. The bones as stored are the rest
pose (the setup): binding moves nothing until a bone turns. render --turn tries a binding without changing anything;
poses and clips turn bones for real (aia guide animation).

Rig in this order:
  1. Make the bone layer, then draw the character in it, in pieces: one layer per piece that moves (head, torso,
     arm_upper_l, arm_lower_l, hand_l…), named piece_side, overlapping a little where they meet.
       aia bone puppet body                                  (an empty bone layer)
       aia rect puppet arm_upper_l sleeve_l --box 300,200,30,90 --in body
  2. Make the bones from the root out, each joint where the piece turns (shoulder, elbow, wrist). Layers, parts and
     bones share one set of ids, so name a bone after its joint (spine, shoulder_l, elbow_l), not after its piece. A
     child bone starts at its parent's tip unless --from says otherwise:
       aia bone puppet body spine --from 400,420 --to 400,260
       aia bone puppet body shoulder_l --parent spine --from 370,270 --to 330,350
       aia bone puppet body elbow_l --parent shoulder_l --to 310,430
     Places are on the artboard. Check them by eye with
     aia render puppet --bones, and in numbers with aia bounds (each bone's joint and tip). Fix one in place:
       aia bone puppet body elbow_l --from 312,352        (its joint; --to moves its tip)
       aia bone puppet body shoulder_l --to 312,352       (a child does not drag its parent: close the chain)
       aia bone puppet body elbow_l --parent spine        (hang it from another bone, without moving it; --root)
       aia bone puppet body elbow_l --delete              (what followed it follows its parent bone)
     Then bind again what was bound by --near near the joint you moved.
  3. Bind. A piece that does not bend follows one bone whole (Bind Layer):
       aia bind puppet hand_l --bone elbow_l              (a layer or a part)
       aia bind puppet body --near                        (every unbound piece to the bone nearest its middle)
     --near looks at all the bones: in a wide piece beside an arm (a trunk), points of its side go to the arm, and it
     tears when the arm turns. Bind that piece whole, to its own bone, and look: aia render puppet --turn shoulder_l=60.
     A line that bends at a joint (a sleeve, a neck) follows bone by bone at its points (Bind Points). It bends only
     at its points: give it points at the joint first (aia add-point), then
       aia bind puppet sleeve_l --near                     (each point to the bone nearest to it; the answer lists them)
       aia bind puppet sleeve_l.4 sleeve_l.5 --bone elbow_l   (fix single points; --none unbinds)
     A point right at a joint goes to the parent bone; a point that shares another one follows that one's bone.
  4. Feet that stay on the ground: give the calf the foot as its Target. Its tip then reaches for the foot, the thigh
     helping, whatever clips, poses and params do to the body. The leg, from the hips:
       aia bone puppet body thigh_l --parent hips --from 460,1000 --to 458,1105
       aia bone puppet body calf_l --parent thigh_l --to 448,1212
       aia bone puppet body foot_l --parent calf_l --to 360,1245      (it starts at the ankle, the calf's tip)
       aia bone puppet body calf_l --target foot_l                    (the foot comes loose from the calf, in its place)
     Now key only the hips and the feet: thigh and calf turn by themselves, and the foot keeps its own turn. Draw the
     rest pose with the knee a little bent to the side it bends to: that is the side it takes. If it goes the other way,
     aia bone puppet body calf_l --flip. A leg is as long as its bones: hips that rise too much leave the foot behind
     (aia bounds puppet calf_l --clip walk --at 0.4 says how far).
  5. Try it, bone by bone, and look at the joints:
       aia render puppet --turn elbow_l=60 --bones --crop arm_upper_l,arm_lower_l
     A piece that stays behind is not bound; a joint that pinches has a point bound to the wrong bone.

Limbs that bend clean (a knee, an elbow): cut the piece at the joint instead of bending one shape, above all when it is
wide. Put the joint in the middle of its width; end both pieces in a round end, an arc of a radius of half the width around
the joint; let them overlap about a third of the width (30 px on a leg 100 wide); and give the lower one its line, the
upper one covering it. If a line crosses the joint, hide that stretch: aia edge (aia guide points).
Bind each piece whole to its bone and look at it bent as far as it will go. Hands with several
shapes (fist, open) go in a switch.

What the store keeps right for you: renaming a bone renames what is bound to it; deleting a bone binds what
followed it to its parent bone; moving a layer out of its bone layer unbinds it. Bones are not drawn in renders or
exports unless asked (render --bones); the person sees them in the editor, with Moho's bone tools.`,
  },
  animation: {
    title: 'Animation: scenes (Animate) and puppet clips, poses and params (Puppet)',
    text: `A clip holds keys over time. Clips and params live at the root of the document, are never drawn and are not
layers. The setup stays as it is: a clip only says how things differ from it at each moment. A clip is one of three
things, as the editor's modes and lists:
- A scene (Animate mode, the default): a long timeline to export as video: aia export puppet --format mp4 --clip
  intro (or webm, which can be clear with --background none, or gif; --fps, --scale). It plays the setup and its
  own keys, nothing else: no params. What it shows is what is exported, frame by frame as aia render draws it.
  For a 2D game, one scene per action (walk_down, hit), all in one sprite sheet, a PNG and its JSON: aia export puppet
  --format sprites --clips walk_down,hit --scale 3 --pivot foot_l.sole --out hero. Give the ones that repeat --loop
  loop and end them as they start; keep the character in its place (the game moves it).
  --switch hat=straw picks a variant for the sheet; --tint shirt adds a gray sheet of it for the game to color.
  The code for the game: aia guide sprites.
- A puppet clip (Puppet mode, --puppet): a short animation an app or its AI plays live (wave, blink, idle). It can
  key params.
- A pose (Puppet mode, made first with aia clip <doc> <pose> --pose, then keyed): a still shape (a smile, a head turned, a mouth shape), keyed
  at one moment, usually its end (t = 1), that params blend (see Params below). It keys no params.

Keys (aia key; the clip is made if it is not there: a scene, or a puppet clip with --puppet):
  aia key puppet intro --at 0.3 elbow_r.rotation-=60 hand_r.rotation+=20 --ease ease-out
  aia key puppet intro --at 0.6 elbow_r.rotation-=20
  aia key puppet blink --at 0.1 lid.upper_lid+=0,12 --puppet    (a point group, moved from the setup)
  aia key puppet say_o --at 1 mouth.active=mouth_o jaw.chin=410,330 lip.fill=#c04040 --puppet
- Time is in seconds. Time 0 is the setup: a track with no key at 0 starts from the setup's value and moves from there to
  its first key. A part that joins later needs a key at rest just before: aia key puppet intro --at 2 elbow_r.rotation+=0.
- Values are absolute, as the setup stores them (a bone's rotation is relative to its parent bone, so an arm may rest
  at 180); += and -= count from the setup's value: prefer them for bones (elbow_r.rotation-=40), or read the setup
  first (aia show <doc> <bone>, or aia keys <doc> <clip>, which gives each track's setup value).
  A point is x,y in its layer's coordinates; a point without a name gets one when keyed.
- A child bone's x, y are along and across its parent bone, not the artboard's: over an upright spine, neck.x moves the
  head up or down and neck.y sideways. Try it with a render.
- To take a hand somewhere, do not work out angles: aia reach puppet eat --at 0.5 wrist_r=420,310 takes that joint to that
  place of the artboard, keys the two bones above it, and says whether it got there. Reach or Target? Reach is for a place
  at a moment (a hand to the mouth, a point in the air): plain keys, nothing tied. Target is for what must stay put, or go
  its own way, while the body moves (planted feet, a hand on a table): set once in the rig, held in every frame. A foot
  with a Target takes its steps by aia reach too: aia reach puppet walk --at 0.4 foot_l=520,1212 keys its x, y.
- What can be animated: a bone's x, y, rotation; a layer's x, y, rotation, scaleX, scaleY, opacity, visible; a
  switch's active (its variant, changing at the key); a part's fill, stroke, fillOpacity, strokeOpacity,
  strokeWidth, visible; a named point's x, y. Colors blend per channel.
- --ease is the curve of the stretch leaving a key: linear, smooth, step (holds), ease-in, ease-out, ease-in-out, or
  x1,y1,x2,y2 (CSS's cubic-bezier). Ease out of a pose to make it settle; step for a cut.
- smooth is for a movement of several keys: it goes through each one without slowing down and stops only where the
  movement turns or ends (ease-in-out stops at every key, and looks like a robot). Give it to every key of the movement.
- aia keys <doc> <clip> lists the keys; aia key … --at t --delete [targets] takes some away; aia key … --at t --to t2
  [targets] moves them in time; aia key … --at t --ease ease-out [targets] (no values) changes their curve; aia key …
  --at t --setup keys the setup's values of all the clip animates (back to rest); aia key … --pose <clip>
  copies what a pose sets as keys at t; aia clip <doc> <clip> --duration 2 --stretch changes the length, keys with it;
  --loop loop (a cycle: make its last key equal its first) or pingpong (and now-and-then or hold, for a puppet clip). aia clip <doc> lists scenes, puppet clips,
  poses and params.
- In a scene, a pose is copied as keys: aia key puppet intro --at 2 --pose happy.

Look at the motion, not one frame:
  aia render puppet --clip wave --times 0,0.15,0.3,0.45,0.6 --crop arm_r      (a strip of frames in one image)
  aia render puppet --clip wave --at 0.3 --bones · aia bounds puppet hand_r --clip wave --at 0.3

Params blend poses (Puppet mode only). A param is a control the app, its AI or a slider sets; its stops say which
pose shows at which value, as a fader: between two stops their poses blend by nearness, 100 % at a stop, and what a
pose changes from the setup adds on top of whatever else plays. A pose sits once in a param; --stop moves it.
  aia param puppet head_turn --min -1 --max 1 --default 0 --description "turns the head"
  aia param puppet head_turn --stop -1=head_left,0.5=head_3q,1=head_right   (poses made if missing; 0.5: a 3/4 view)
  aia key puppet head_right --at 1 head.x+=18 nose.x+=30        (a pose is keyed at its end)
  aia key puppet head_3q --at 1 head.x+=10 nose.x+=14
  aia key puppet head_left --at 1 head.x-=18 nose.x-=30
  aia param puppet mood --stop 0=sad,1=happy                    (no setup between: sad ──── happy, a fader)
  aia param puppet state --options awake,asleep --stop asleep=eyes_shut   (an enum: an option shows its poses, no blend)
  aia param puppet viseme --lipsync --options rest,a,o          (the mouth: the text moves it. Not "mouth": the
                                                                switch has that id; ids are shared)
  aia param puppet viseme --stop o=viseme_o
  aia key puppet viseme_o --at 1 mouth.active=mouth_o
  aia param puppet look --pad --stop up=look_up,down=look_down,left=look_left,right=look_right
                                                                (a pad: a joystick over a 3 × 3 grid of places)
  aia render puppet --param head_turn=0.5,viseme=o,look=0.5,0.5
- A pad's point is x,y, each from -1 to 1 (up is y 1), resting at the center. Its places: up_left, up, up_right,
  left, center, right, down_left, down, down_right; the point blends the 4 around it (at 0.5,0.5: a quarter each of
  center, up, right and up_right), and a place with no pose is the setup. Leave center empty to see the setup at rest.
  A clip keys it as look=1,0.5 (or one axis: look.x=1).
- A number param's first pose also gets the setup at the rest (--stop 0=setup puts it by hand), so the setup shows
  when nobody sets the param; aia param <doc> <param> warns when its rest shows a pose.
- --unstop head_3q takes a pose out, --unstop 0.5 the stops at a value. aia param <doc> <param> lists its stops.
- A puppet clip that plays can key a param (aia key puppet talk --at 0.2 viseme=o --puppet), so it reuses the
  expressions instead of repeating keys. A pose keys no params.

Live: an app plays puppet clips stacked, as a pad of buttons (the editor's ▶ Live does the same).
- How a clip repeats says what it is:
  - The background (--loop loop, pingpong or now-and-then) plays until it is stopped, all of it together: habit
    (a glance), talk (viseme) and blink (the lids) add up. Where two key the same thing, the one started last wins.
  - A gesture (once, or hold) goes over the background, also over one started later: what both key is the gesture's
    while it lasts. Gestures go one at a time, in order: one asked for while another plays waits for it to end.
    A gesture always ends, so stopping a once clip does nothing.
- A gesture that stays (thinking, listening, leaning) is a hold: it comes in, goes round between two marks, and goes out
  when it is stopped or another gesture waits, once its round ends (so make rounds short, about 1 s).
    aia key puppet think --at 0.4 --pose thinking --puppet        (in: from the rest to the pose)
    aia key puppet think --at 0.9 neck.rotation+=4                (the round: one small thing that moves, or nothing)
    aia key puppet think --at 1.4 --pose thinking                 (the round ends as it starts)
    aia key puppet think --at 1.8 --setup                         (out: back to the rest)
    aia clip puppet think --hold 0.4,1.4                          (its marks; it answers what jumps, if anything)
- Make every gesture leave the rest and come back to it (--setup at its end). Leave the mouth to the lipsync and the mood:
  a gesture that wants a face keys the mood, not the points of the mouth.
- Keep each clip to what it is about: an idle that keys the eyes would fight a look the app sets.
- Each clip comes in and goes out with its fade: aia clip puppet blink --fade 0.05 (0.2 s by default; 0 cuts; one that
  ends has at most half its length). Numbers and colors blend over the fade; what is not a number (a switch's
  variant, visible, an enum param like a mood) changes at half of it.
- The app sets the params; a clip that keys one wins by its weight while it plays.
- See what an app would show with a script of steps (<time> play <clip>, <time> stop [<clip>], <time> set p=v,…):
  aia render puppet --live "0 play idle; 0.5 play talk; 1 set look=1,0; 2 stop talk" --times 0,0.5,1,1.5,2,2.5
  The answer says what plays at each frame, its weight and where it is in its length (talk 50 % coming in
  (0.1/1.6 s)); bounds takes --live with --at too.
- Nothing starts by itself: the app, or a mark in its script, starts what goes on in the background (a
  blink). A clip with --loop now-and-then, once started, plays again every 2 to 6 s, at uneven times, until it is
  stopped: that is a blink.
- Scripts: what the character says, with marks of what it does at that word:
  aia render puppet --say "Hello {mood: happy} good to see you! {wave} {wait: 0.5} {look: 1, 0} {dance: false}"
  {param: value} sets a param, over a moment (a number, an option, or a point's x, y); {clip} plays a clip and {clip:
  false} stops it; {wait: 0.5} is a pause. The names are the document's ids. A mark that does not fit the contract does
  nothing and is not said; the answer names it. The text moves the lipsync param (aia param … --lipsync), and the
  mouth closes at its pauses. A param or a background clip stays until another mark: begin with {blink}.
  The voice does not wait for the gestures: the answer says which ones came late, waiting for the one before. A new
  script drops the gestures that wait, and the one that plays ends.
  Where the mouth and another param change the same switch, the mouth shows while it talks. Points and bones add up.
- Drawings per second: aia drawings puppet 15 (or 12) makes all of it change together 15 times a second and hold still
  until the next, as cartoons on twos; every-frame, the default, is smooth. It belongs to the document, so it looks so
  everywhere it plays. Keys, voice and lengths stay as they are: each key shows in the drawing nearest to it. If two keys of
  a track fall in one drawing, only the last is seen, and the answers say which: keep them 0.07 s apart (0.09 at 12).
- Its own voice: aia voice puppet normal --speaker pablo --pitch 0.9 (it speaks, only Spanish), or babble (made-up
  syllables, for any language). Then perform is heard, in the editor's Live and in the component: the mouth and the marks
  go with the sound, and {wait} is a real pause. With none, the app gives the sound, if any. The expressive one (Spanish
  too) also acts: {voice: scared} is how it speaks from there on, apart from the face, which its own marks change; aia help
  voice lists the manners.
- The app's AI drives the character from its contract (aia contract puppet; contract in its component): every
  param and puppet clip by its name, with the values it takes and its description. Describe each one the AI
  chooses: "0 serious, 100 laughing out loud" says more than its name. The contract says how long each gesture is.
- To put the character in an app: aia export puppet --format component --out puppet.zip (the component, puppet.js, with a guide to mount
  it and a conversation that works; --out app/puppet.js only the component and what goes beside it):
    import { createPuppet, contract, instructions } from './puppet.js';
    const puppet = createPuppet(document.querySelector('#character'));
    const talk = puppet.perform('Hello {wave}');       talk.text is the clean text, talk.ignored the marks that do nothing
    const live = puppet.perform();                      in pieces, as an AI writes it: live.add(piece), then live.end()
    puppet.perform(script, { delay, duration });        fits an audio the app plays; or puppet.sync(letter)
    puppet.perform(script, { voice: false });           in silence, when it has a voice of its own
    puppet.set({ look: { x: 1, y: 0 } });               what moves all the time; puppet.stop() ends the talking
    const ears = await puppet.listen({ onSaid });       with --ears: what a person says, as text, from a click; ears.stop()
  --voice none leaves its voice out. It calls no AI: the app connects its own, and gives it what the person says.
  instructions goes in the prompt of the app's AI: the contract as text, with how to write a script. Who the character is goes apart:
  aia personality puppet "Curious and clumsy. Never scolds." writes it, and the .zip has it as personality.md, for the app to use or not. Try it first: aia export puppet --format test-page (a page that opens with a double click).
- The advanced way, for many characters or ones loaded as data: --format aia (puppet.aia, the document as it plays) and
  --format runtime (aia-runtime.js: aiaRuntime.load(svg, 'puppet.aia'), then perform, play, stop, set and contract).

What the store keeps right for you: renaming what a clip animates (an object, a point, a variant, a param) renames it
in the clip; deleting it takes it out of the clip. Renaming a pose renames it in the stops; deleting it (or an option,
or narrowing a range) takes its stops away.

Recipes: aia guide motion. What to do with all this so that it acts: aia guide acting.`,
  },

  sprites: {
    title: 'Sprite sheets in a 2D game: playing a clip, the pivot, and coloring a part',
    text: `aia export hero --format sprites --clips walk,hit --pivot foot_l.sole --tint shirt --out hero writes hero.png,
hero.tint.png and hero.json (aia help export has every flag). In a game that draws on a canvas:

  // The frame of a clip t ms after it started, with the pivot at x,y. data is hero.json; image, a sheet.
  function drawClip(context, image, data, clip, t, x, y) {
    const tag = data.meta.frameTags.find((f) => f.name === clip);
    const frames = data.frames.slice(tag.from, tag.to + 1);
    const total = frames.reduce((sum, f) => sum + f.duration, 0);
    let left = tag.repeat ? Math.min(t, total - 1) : t % total;
    const { frame } = frames.find((f) => (left -= f.duration) < 0);
    const pivot = data.meta.slices[0].keys[0].pivot;
    context.drawImage(image, frame.x, frame.y, frame.w, frame.h, x - pivot.x, y - pivot.y, frame.w, frame.h);
  }
(A pingpong comes as the way there only: play its frames back too.)

The tint has only what is seen of its parts, in grays, laid out as the sheet. Drawing it in a color over the sheet
leaves a pale line where an arm covers a white shirt, as those pixels already have some white in them. This changes
each pixel by its share of the shirt, so the edges are clean. Do it once for each color, when the game loads, and use
the canvas it gives as the sheet:

  function dye(pixels, tint, color) {
    for (let i = 0; i < pixels.length; i += 4) {
      if (!tint[i + 3]) continue;
      const share = Math.min(1, tint[i + 3] / pixels[i + 3]);
      for (let c = 0; c < 3; c++) {
        const lit = (tint[i] * color[c]) / 255;
        pixels[i + c] = share === 1 ? lit : pixels[i + c] - share * (tint[i] - lit);
      }
    }
  }
  function dyed(sheet, tint, color) { // dyed(heroImage, heroTintImage, [224, 48, 48])
    const read = (image) => {
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return { canvas, context, data: context.getImageData(0, 0, canvas.width, canvas.height) };
    };
    const out = read(sheet);
    dye(out.data.data, read(tint).data.data, color);
    out.context.putImageData(out.data, 0, 0);
    return out.canvas;
  }
Draw the parts to color in white or a light gray. Each color takes as much memory as the sheet: make only the ones in
use. The page has to come from a server, not from a file opened by hand, for the browser to let it read pixels.`,
  },

  masks: {
    title: 'Cutting with a shape (eyes, mouths): a mask, or only the order of strokes and fills',
    text: `Two ways, that work together:
- Order the strokes and fills when all of it lives in one layer and covering is enough: a line over its fill, a cheek
  under the line of the face, teeth behind a lip. A shape's fill and its stroke are two parts (aia fill, aia shape),
  each with its own place: aia order <doc> <part> --up.
- A mask when something moves and crosses an edge, and must not show out of it: a pupil that looks, an eyelid that
  closes, a tongue, a blush, a shadow on a face.

A mask is a layer that holds layers, as a switch. The one at the back is its shape; the ones over it show only inside
what the shape fills (its holes are holes). The shape's fill is drawn under them and its line over them, so nothing covers
the line of the eye. An eye:
  aia ops face '[{"op":"create","type":"mask","id":"eye"}]'
  aia ellipse face eye_white white --box 100,100,120,80 --in eye --fill #ffffff --stroke #222222 --stroke-width 5
  aia ellipse face pupil iris --box 140,115,45,50 --in eye --fill #222222          (over it: cut to the white)
  aia rect face lid skin --box 90,10,140,85 --in eye --fill #e8b48c                 (over the pupil, out of sight)
Then it moves as any layer: aia key face look --at 1 pupil.x=30, and a blink is the lid coming down (lid.y=90 and back;
aia guide motion). The cut follows the shape when it is moved, turned, bent by bones or animated.
- A mouth: the inside of the mouth at the back, then the teeth and the tongue. The shape can be a switch (a mouth for each
  sound): they are cut to the one that shows, and with a closed mouth that is only an open line, nothing shows.
- Another shape is another layer at the back: aia order face eye_white --bottom. Hiding the shape hides what it cuts.
- In the shape layer the order counts as always: a line of the shape under one of its fills stays covered.
- To make it all see-through, set the opacity of the mask, not of its shape: the shape's fill and line are drawn apart, so
  with an opacity of its own (or a fillOpacity) the line would let see what is under it.
- bounds says which layers are cut and what is left of them; a mask measures as its shape. render --only pupil draws it
  whole, --only eye as it is cut.`,
  },

  acting: {
    title: 'Acting, before animating: when to be still, poses that read, one idea at a time, rhythm',
    text: `Advice, not rules of the tool. The keys are in aia guide animation and the recipes (a walk, a blink) in aia guide motion;
this is what to do with them.

What each thing is, in Puppet:
  a param         how it is (mood: calm, cross)         stays until it is changed
  a pose          a still shape (leaning, shrugging)    never plays alone: a param or a clip shows it
  a gesture       what it does (a clip, once or hold)   leaves the rest and comes back to it
  the background  a blink, a small habit (now-and-then) by itself, now and then

1. Whoever is not acting is still. A body that sways without stopping looks like a machine, and takes the eye from what
   matters. Life comes from a blink, and from one small habit of its own every few seconds (a glance aside, a sniff, a tug
   at the cap), which starts and ends at the rest:
     aia clip puppet habit --loop now-and-then --fade 0
   It plays again 2 to 6 s after it ends: to see it less often, make the clip longer, still at its end (--duration 4).
   Look at it with nothing else playing: from one frame to the next only the lids, or that habit, should change:
     aia render puppet --live "0 play blink; 0 play habit" --times 0,0.5,1,1.5,2,3,4,5

2. Poses before movement. A gesture is a few still pictures: the start, the moment it happens (the hand touches the cup) and
   the end. Make those first, each one a pose, and look at each one still:
     aia clip puppet leaning --pose                        (first: a key alone would make a scene)
     aia key puppet leaning --at 1 spine.rotation+=12
     aia render puppet --clip leaning --silhouette         can you tell what it is doing?
     aia render puppet --clip leaning --crop head          and what it feels, and where it looks?
   - An action beside the body reads; in front of the chest it is lost. Take the hand out to the side.
   - A hand shows what it does: fingers that can be counted, the shape that goes with it (the switch of hands).
   - The eyes look at what it is about: the thing, or who it talks to. Both at the same place.
   - If it will be seen small, the body has to tell it: a look or a raised brow is lost (aia render … --width 150).
   - It keeps its size. Bones do that by themselves; if you key points or a scale, look at the piece at rest and in the pose,
     side by side: the arm is as long and as thick in both.
       aia render puppet --clip greet --times 0,0.4 --crop arm_upper_r,arm_lower_r
   - Hands and head stay inside the picture, with air around them:
     aia bounds puppet hand_r head --clip leaning
     An arm that swings goes farther out between two poses than in them: once it is animated, look at the whole picture in
     the middle of its fastest stretch (aia render puppet --clip greet --times 0.2,0.25,0.3,0.35,0.4).
   Do not animate a pose that does not read still: movement will not save it.

3. One idea at a time. If it is surprised and then points, it finishes being surprised first. The rest of the body helps
   that idea or keeps quiet: a nod with the word is enough, a hat bouncing at the same time is a second show.

4. Rhythm: a short preparation, a quick arrival, a stop. Times to start from and then try, not laws (a heavy character
   needs more, a nervous one less):
     prepare   0.15–0.25 s   a little the other way: it sinks, or leans back; the eyes go first
     arrive    0.1–0.3 s     fast in the middle: that is what gives it force
     stop      0.4 s or more for a look, 0.6 s or more for the pose that matters: time to read it
   With drawings per second (aia drawings puppet), count in drawings: at 15 each lasts 0.07 s, so an arrival takes 2 to 4 of
   them, and what is shorter than one is not seen.
   At most one part goes past its place and settles back (the hand, the hair, the tail), a few degrees and once. The others
   arrive and stop: if everything bounces, it looks made of rubber.
     aia key puppet greet --at 0.4 --pose greeting --ease ease-out --puppet               (arrive)
     aia key puppet greet --at 0.2 --setup --ease ease-in                                 (nothing leaves before this)
     aia key puppet greet --at 0.2 spine.rotation+=4 shoulder_r.rotation+=8 --ease ease-in           (prepare)
     aia key puppet greet --at 0.4 wrist_r.rotation-=12                                   (only the hand goes past)
     aia key puppet greet --at 0.55 wrist_r.rotation-=6                                   (and settles)
     aia key puppet greet --at 1.2 --pose greeting --ease ease-in-out                     (the stop: the same pose again)
     aia key puppet greet --at 1.6 --setup                                                (back to the rest)
     aia render puppet --clip greet --times 0,0.1,0.2,0.3,0.4,0.55,0.8,1.2,1.4,1.6
   What is seen many times (a greeting on a page) is short: 1 to 2 s in all, and something moves from the start.
   In the strip the frames of the stop should look the same, and the ones of the arrival very different.
   A big change of face goes under a blink: shut the eyes for the frames where the mood or the mouth changes.

5. Talking. The mouth, the brows and the eyes do the work; the body changes pose when the idea changes, not at every word.
   A long line is shared among several poses, two or three marks in it, and still between them:
     aia render puppet --say "{blink} I saw it first. {wait: 0.3} {lean} You were asleep! {mood: cross} {shrug}"
   The answer says when each mark is reached and which gestures came late: if one had to wait, there are too many, or
   the one before is too long.

6. Look again, and change the times at least once: the first ones are nearly always too even, and the looks too short.
     aia render puppet --clip greet --times 0,0.2,0.4,0.8,1.2,1.6 --silhouette        does the shadow alone tell it?
     aia render puppet --clip greet --times 0.4,0.8,1.2 --crop hand_r,head            hand, face and eyes, closer
   (a strip is 2000 px wide in all: few times in each, to see a face)
   and in the editor, ▶ Live, ask the person how it feels: a strip does not show the rhythm.`,
  },

  motion: {
    title: 'Animation recipes: poses first, a walk cycle without sliding, a blink, visemes, a head turn',
    text: `Poses first, then the in-betweens. Block the story in a few key poses (the extremes: the start, the
highest, the lowest, the end), look at them as a strip, and only then add breakdowns between them. Keep the keys
of one pose at one time for every part it moves, so the pose reads as one moment:
  aia key puppet jump --at 0 hips.y+=0                         (a crouch comes next)
  aia key puppet jump --at 0.25 hips.y+=30 knee_l.rotation=40 knee_r.rotation=40 --ease ease-out
  aia key puppet jump --at 0.6 hips.y-=80 knee_l.rotation=5 knee_r.rotation=5 --ease ease-in-out
  aia key puppet jump --at 1 --setup                           (lands back at rest)
  aia render puppet --clip jump --times 0,0.25,0.6,1
- Timing is spacing: keys close together are fast, far apart slow. Move a whole pose with --at t --to t2.
- Overlap: a part that hangs (an arm, a tail, hair) reaches its pose a little after the body: key it 0.05–0.1 s later.
- Ease out of a pose (ease-out on the key before) to settle into it; step for a cut or a hold.
- A pose (aia clip puppet crouch --pose, keys at its end) is reused: aia key puppet jump --at 0.25 --pose crouch.

A walk cycle without sliding (a loop):
  1. Make it loop: aia clip puppet walk --duration 1 --loop loop --puppet. Its last key must equal its first.
  2. Four poses per step, two steps per cycle: contact (heel down, legs apart) at 0, down (weight on the front leg,
     hips lowest) at 0.125, passing (the back leg swings under, hips highest) at 0.25, up at 0.375, and contact of
     the other leg at 0.5; the second step mirrors the first, back to the first contact at 1.
  3. No sliding: while a foot is down it must stay at the same place on the ground. In a walk in place, the planted
     foot moves back at the speed the body would move forward: if a step is 120 px long and lasts 0.5 s, the planted
     foot goes from x+60 to x-60 in those 0.5 s, linear (no ease, or it slides back and forth).
  4. Measure, do not guess: aia bounds puppet foot_l --clip walk --at 0 and --at 0.25 give where the foot is; the
     planted foot's bottom must keep its y (on the ground) and move evenly in x.
  5. Look at a strip of the whole cycle: aia render puppet --clip walk --times 0,0.125,0.25,0.375,0.5,0.625,0.75,0.875,1
- Hips bob twice per cycle (down at each contact's weight, up at each passing); arms swing opposite to the legs, a
  little late (overlap).

A blink (a puppet clip an app plays now and then):
  aia key puppet blink --at 0.06 lid.upper_lid+=0,12 --puppet   (closed: a point group moved down)
  aia key puppet blink --at 0.12 lid.upper_lid+=0,0             (open again; fast, 0.1–0.15 s in all)
  aia clip puppet blink --duration 0.12 --loop now-and-then --fade 0     (it ends as it opens: the next one is 2 to 6 s later)

Visemes (lip sync, a param of its own kind with one pose per mouth shape):
  aia param puppet viseme --lipsync --options rest,a,e,o,m   (a name of its own: the mouth switch is "mouth")
  (each option is named with its letters: ei is one mouth for e and i; the first, rest, is the mouth in silence; the
  answer says which letters have a mouth, which borrow one and which have none. Vowels alone already talk)
  aia param puppet viseme --stop a=viseme_a,e=viseme_e,o=viseme_o,m=viseme_m
  aia key puppet viseme_a --at 1 mouth.active=mouth_a
  (one switch variant per shape, or the jaw and lips' points keyed: jaw.chin+=0,14)
  What it says in a script moves it by itself (--say). For a scene, or a clip that always says the same, a clip keys
  the param (while such a clip plays, it covers the script's mouth): aia key puppet talk --at 0.1 viseme=a --puppet, then --at 0.2 viseme=m …

A head turn (a number param, a pose on each side, a 3/4 view at the middle): see aia guide animation (Params). Keep
the param's rest at 0 with the setup there, so nothing moves at rest.`,
  },
};

/** The topics written by hand, then one per type. @param {Schema} schema */
export function guideTopics(schema) {
  return [
    ...Object.entries(TOPICS).map(([name, t]) => ({ name, title: t.title })),
    { name: 'types', title: 'The types of objects and where each one can go' },
  ];
}

/** @param {PropertySpec} p */
function describeProperty(p) {
  const type = p.values ? `one of ${p.values.join(', ')}` : p.type;
  const kind = p.nullable ? `${type} or null` : type;
  const range = [p.min !== undefined ? `min ${p.min}` : '', p.max !== undefined ? `max ${p.max}` : ''].filter(Boolean).join(', ');
  return `${kind}, default ${JSON.stringify(p.default)}${range ? `, ${range}` : ''}`;
}

/**
 * A topic of the guide, or null if there is no such topic.
 * @param {Schema} schema @param {string} [topic]
 * @returns {string | null}
 */
export function guide(schema, topic) {
  if (!topic) {
    const lines = guideTopics(schema).map((t) => `  ${t.name.padEnd(8)} ${t.title}`);
    return `aia guide <topic>\n\n${lines.join('\n')}\n  <type>   One type in detail (aia guide types lists them)\n\nStart with: aia guide start`;
  }
  const written = TOPICS[topic];
  if (written) return `${written.title}\n\n${written.text}`;
  if (topic === 'types') {
    const types = [...schema.values()].filter((t) => !t.abstract && t.name !== 'meta');
    /** @param {string} name */
    const placesOf = (name) => {
      const places = [...schema.values()].filter((t) => t.childTypes.includes(name)).map((t) => (t.name === 'meta' ? 'the root' : t.name));
      return places.join(', ') || 'nowhere';
    };
    return `Types (aia guide <type> for its properties):\n\n${types.map((t) => `  ${t.name.padEnd(8)} ${t.help} Goes in: ${placesOf(t.name)}.`).join('\n')}\n  meta     The document itself (target "meta" in set).`;
  }
  const type = schema.get(topic);
  if (!type || type.abstract) return null;
  const props = Object.entries(type.properties).map(([name, p]) => `  ${name}: ${describeProperty(p)}\n      ${p.description}`);
  const children = type.childTypes.length ? `\nCan hold: ${type.childTypes.join(', ')}` : '';
  return `${type.name}: ${type.description}${children}\n\nProperties:\n${props.join('\n') || '  none'}`;
}
