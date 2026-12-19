# The kit

One global, `Kit`, built from small pieces that each do one thing, are useful alone and only look
down the layers. Classic scripts, no build step, loaded in the order at the end of this page.
The principles and the code standard are in `../AGENTS.md`; this page is the map.

## Layers

Seven layers, lowest first. A file uses its own layer and the ones beneath it, never one above. The first three
run without a browser. [`layers.json`](layers.json) is the list the check reads, with each layer's vocabulary.

| Layer | Holds |
|---|---|
| `primitives` | `core`, `rng` |
| `models` | the models and the generic subsystems below, the pure geometry (`figure-shapes`, `figure-detail`, `sculpt`, `sculpt-relief`, `drape`, `paint`), `ui/logic`, `ui/form-logic` and `ui/parts-logic` |
| `compositions` | the compositions below, `Kit.body`, movement, `figure-layout`, `figure-sculpt`, `stadium`, `net-claude` and the creator's pure pieces (rows, session, slots, camera) |
| `presentation` | input, drawing and sound, the look, `figure`, the component library, `creator-icons`, `creator-theme` |
| `adapters` | `views`, `look-panel`, and the creator's controls, stage, panels and performance picker |
| `screens` | whole screens registered like a game: the galleries and workbenches (`bodies`, `wardrobe`, `portrait`, `proof`, `gaits`, `look`, `figures`, `gallery`) and the character creator |
| `shell` | `shell`, `dev`, `ui/menu` |

A game (`games/*.js`) is the next layer up: data tables and the code unique to one game. The headings below group
files by subject; a file's layer is the one its opening comment declares (see *Declaring a file*).

"Pure" below means no DOM, THREE or cannon: the file runs in node and is unit-tested by
`tools/test-kit.js`. Everything else is exercised by `tools/smoke.js`.

### Primitives

| File | Owns |
|---|---|
| `core.js` | pure. `Kit.math` (clamp, wrap, lerp, damp, easing, random helpers, `randomTools`, `sampleWeighted`, `rateLimiter`), `Kit.fmt` / `fmtTime`, `Kit.bus`, `Kit.pool`, `Kit.slotRing`, `Kit.clock` (game-time timers and tweens), `Kit.store`, `Kit.register` / `checkGame`, `Kit.warn` / `expectType` |
| `rng.js` | pure. `Kit.rng`: a seedable random source (same seed, same sequence): next / range / int / chance / pick / weighted / shuffle / fork. Dice, loot and anything else that must replay are rolled with it |

### Models (pure)

| File | Owns |
|---|---|
| `model.js` | `Kit.curve` (numbers from data), `Kit.table` (rows by id), `Kit.stats` (base + keyed modifiers, cached), `Kit.wallet`, `Kit.persist` (load / save / notify plumbing); also the compositions `Kit.upgrades` and `Kit.goals` |
| `flow.js` | `Kit.fsm`, `Kit.spawnTable`, `Kit.path` (composable `(t, out?) => { x, y }` motion), `Kit.envelope` |
| `space.js` | `Kit.grid` (cells, neighbours, ray, flood, shortest path, text levels; a flood's or path's test is told which cell each step comes from, so it can refuse a step as well as a cell), `Kit.line` (polyline length / at / measured / resample / simplify / nearest / lasso), `Kit.history` (undo / redo) |
| `span.js` | `Kit.span`: one-dimensional extents (edges, overlap, slice, wrap) |
| `blend.js` | `Kit.blend`: in-between colours and table rows |
| `hash.js` | `Kit.spatialHash`: "what is near this point" without all-pairs |
| `timer.js` | `Kit.timer`: countdowns and repeating timers as plain data |
| `lanes.js` | `Kit.lanes`: can a player get through rows of lanes |
| `music.js` | `Kit.music`: note names, MIDI numbers, scales to frequencies |
| `ballistics.js` | `Kit.ballistics`: aim vectors, trajectory traces, blast falloff |
| `flight.js` | `Kit.flight`: the flight of a spinning ball on a fixed step (gravity, drag, spin, wind, bounces off the ground and round bars); `trace`, `crossing` |
| `netting.js` | `Kit.netting`: a sheet of knots joined by cords (a goal net, a banner) as points and distance links; `push` moves it out of a ball |
| `slingshot.js` | `Kit.slingshot`: the pull-back-and-release aim gesture as numbers (pull, angle, curve) |
| `seat.js` | `Kit.seat`: fixed camera seats as rules (`solve`), and promises about the picture counted per frame (`watch`) |
| `pixel-grid.js` | `Kit.pixelGrid`: how fine a pixel-look picture should be (grain and subject size -> whole device pixels per texel) |
| `net.js` | `Kit.net.session` (shared key -> value state over any transport, events, presence, rate-limited outbox), `Kit.net.loopback` |
| `net-trust.js` | `Kit.net.guarded` (drop malformed and impossible-version messages), `Kit.net.withSender` (stamp senders locally), `Kit.net.checked` (hold your own writes to the table's rule), `Kit.net.remember` (keep a loopback table in storage), `Kit.net.isSaneEntry` |
| `net-claude.js` | `Kit.net.open` (join a shared table in one call: hosted when the platform is there, single-player otherwise), `Kit.net.claude` (the hosted transport: room + database + user), `Kit.net.claude.capabilities` (what to publish with). One optional transport: a project with its own server writes its own to the same interface |
| `dice.js` | `Kit.dice` (parse / roll / terms / range / describe / check: notation such as `4d6kh3`, `d20 adv`, `3d6!`; seeded, every die listed). A landed roll says what each group showed (`terms[i].subtotal`, for dice of any size; `natural` is the d20 case), and `terms` gives each term as a plan of its own. `range` is the lowest and highest total a roll can give, explosions included. `parse` refuses notation whose text would misstate the roll, naming the fix: a group that keeps no dice (`4d6kh0`) and exploding fudge dice (`4dF!`). `roll` refuses a random source that gives a face the die does not have. `integersFrom(rng)` is the roller's own reading of a random source (a `Kit.rng`, anything with `int`, or a 0-to-1 function) as whole numbers in a range, for code that draws faces the same way |
| `odds.js` | `Kit.odds`: how likely a roll is, exactly, for anything `Kit.dice.parse` accepts. A distribution is plain data (`of`, `uniform`) that combines (`add`, `negate`, `highest`, `lowest`, `branch`); `chance` of a total against a target or another roll, with the comparisons as a table (`COMPARISONS`) and `holds` for a landed total; `outcomes` for a rule that reads several rolls at once (one group's face beside the total: `outcomes(Kit.dice.terms('d20+5'), rule)`); `mean`, `summary` rows and `percent` text for a view. A chance is exactly 0 or 1 only when impossible or certain. `cost(rolls)` says how many steps a call would take before any is taken, and `configured({ mostSteps })` hands back the same names with each call refused by name when it would take more (the Error carries `overMostSteps`, which is how the refusal is told apart): for a product that answers rolls it did not write |
| `sight.js` | `Kit.sight` (field of view by symmetric shadowcasting on squares and hexagons, line of sight), `Kit.measure` (distance rules, routes through terrain, `reach`, area templates `circle`/`square`/`cone`/`line`, labels), `Kit.edges` (thin walls and doors on square or hex boundaries as plain rows `{ x, y, side, blocksSight, blocksMove }`, plus `sidesFor(tiling)`, `oppositeSide(side, tiling)` and `cellAcross(cell, side, tiling)`, the cell on the other side of a boundary; `fov`, `los` and `route` honour optional `tiling` or `grid.tiling`, defaulting to `'square'`) |
| `tiling.js` | `Kit.tiling`: a grid of cells behind one interface, so a walk or an area is worked out the same way on squares and on hexagons. `square({ diagonals })` and `hex({ top })` (pointy or flat; cells are `{ x, y }` in offset columns and rows) each give `centre`, `corners`, `cellAt`, `neighbours`, `beside` (the two cells a square's diagonal step passes between), `steps`, `cornerNear`, `extent`, `cellsTouching` and `sampleOffsets`; `of(id)` and `KINDS` name them for a page that lets a person choose a grid (the kit's made map is squares only and stores no grid), and `LABELS` is what a switch calls each. `heavierLines(count, every)` is which grid lines of a square board are the heavier ones, the one sum the full board and the grid view both ask. One cell is the distance between the centres of two cells that share a side, on every tiling. `Kit.grid` and `Kit.sight` stay square boards of their own; `Kit.ui.Board` draws either, from `board.tiling` |
| `walk.js` | `Kit.walk`: a planned walk and what each step of it costs, under a cost the caller gives. `plan(tiling, from, to, { cost, budget, inside })` is the cheapest walk with each step's own cost, the running total and whether the walk is still within the budget; `priced` gives a walk already chosen (the cells a hand dragged a piece through) the same figures; `reach` is every cell a budget gets to, by the same search; `labels` is the text for each step (what `Kit.ui.Board`'s path draws). A walk shown to a viewer is planned over what that viewer knows: a cost or an `inside` that reads ground the viewer has not seen tells it through the shape and the figures of the walk. A cost is a function of one step (`{ from, to, isDiagonal, diagonalsBefore, beside }`) that answers in the caller's own unit, or `Infinity` for a step that cannot be taken; `flat`, `oneThenTwo` (diagonals cost one, two, one, two; named for what it charges) and `through` (walls, rough ground, blocked boundaries, corner cutting) are ready ones. `mostCells` bounds a search (200,000 by default; raise it for a larger board). `Kit.measure.route` and `reach` stay for a square board with one multiplier a cell, and `Kit.measure`'s rule 'alternating' is not `Kit.walk.oneThenTwo`: its search charges every diagonal step 1.5 (the average of 1 and 2, as `kit/sight.js` says), where `Kit.walk` charges 1, then 2, in turn, so at the edge of a budget `Kit.walk.reach` holds cells `Kit.measure.reach` leaves out (8 more at a budget of 3 on open ground). A game uses one of the two for both its reach and its walk, never one for each. `labelsByPlace(cells, labels)` says which step of a path each label belongs to (a cell crossed twice keeps a label a visit) and `pastFrom(cells, labels)` where a path passes its budget; the full board and the grid view both ask them |
| `area.js` | `Kit.area`: the cells an area covers, by how much of each cell the shape covers. `cells(tiling, { shape, origin, size, width, direction, angle }, { counts, inside, board, mostPoints })` measures every cell near the shape (16 sample points a side) and keeps those the counting rule takes. A size may come from another player, so the work is bounded: with `board: { w, h }` only cells on the board are measured, and a shape whose box holds more sample points than `mostPoints` (`MOST_POINTS_MEASURED`: 10,000 cells) is refused before any cell is listed. `COUNTS` has `half` (the default: at least half the cell), `centre`, `any` and `whole`, and `counts` may also be a least share or the caller's own function; `COUNT_LABELS` is each rule in words. `SHAPES` is a table (circle, cone, line, square) a caller may add to or hand a row of its own; `share` is one cell's covered share; `origin` pulls a pointed place to a grid corner or a cell's centre (`SNAPS`); `edge` is the true outline for drawing over the cells. Sizes are in cells. Any other field of the area reaches a shape of the caller's own (a ring's inner size). `Kit.boardGeometry.templateCells` stays the board tool's own rule (a cell counts when its centre is inside) with shapes of its own: its circle and line give the same cells as these, its square is never turned and its cone leaves out the cell it starts from |
| `viewer-view.js` | `Kit.viewerView`: what one viewer is sent of a scene, made only from what it may see. Rule rows by kind (`RULES`, `rulesFor`: `cellsOf`, `shown`, `fields` as a list or a function of the thing and the viewer, `ownedFields`, `ownerOf`, `remembers`). `of` makes one viewer's view; a kind with no row is not sent, and a thing that is not shown leaves no trace. `remembered` builds a viewer's memory only from views. `bytes` is canonical JSON in UTF-8, so two scenes that differ only in what a viewer may not see give that viewer equal bytes (`tools/test-viewer-view.js` holds that over 220 seeded scenes). `digest` is a short hex text, not cryptographic. Also `differences` and `hiddenFrom`. `RULES` also has `walls` and `regions`, so a made map (`Kit.mapMake.sceneOf`) goes in as it is: a wall has no id field (its row's `idOf` names it by its boundary), is shown when a cell on either side is seen, and is remembered; a region is sent in `things.regions` only when one of its cells is seen now, its cells cut to those, and `lastSeen.regions` holds, for each region sent before, the cells last sent that are not seen now with the label and look last sent, so a region added, removed or changed only on ground a viewer does not see now changes no byte (`remembered(memory, view, { rules })` joins the two parts by id). There is no row for art (a picture shows cells the viewer does not see; a game that wants it sent adds a row). `doorsRule(doors, { ownerOf })` is the doors row over `Kit.doors` or a configured set: `ownerOf(door)` gives an owner name or null (by default the door's `owner` field); a viewer who owns that name and a referee are sent the real state, anyone else what `doors.lookOf` says, and a state not in force is refused for every viewer. `marksRule(tiling)` is the marks row over a `Kit.tiling` (squares by default); a scene's board may name its `tiling`, which the view carries, and the pieces, doors and walls rows then read it: a door or wall stands on a side of the grid it is on (six on hexagons), the cell across it is `Kit.edges.cellAcross`, and a wall on hexagons is named by the side it is given on, so each is handed once. A game on a shape of cell the kit has no grid for replaces their `cellsOf`. A hole in a scene list is refused, naming the list and the place. A scene with no board gives a view whose `board` is null (a game with no map drops the kit's map rows with `rules: { ...Kit.viewerView.NO_MAP_RULES, cards }`). A light's range names are `Kit.light`'s to check; the view checks only that `gives` is plain texts |
| `doors.js` | `Kit.doors`: doors as rows `{ id, x, y, side (or null for a door that fills its cell), state, key?, label? }` on square or hex tilings (`sidesFor(tiling)`, `opposite(side, tiling)`, `configured({ states, acts, allows, words, tiling })`). `STATES` (open, shut, locked) and `ACTS` (open, shut, lock, unlock; lock and unlock need the key) are tables, and `configured` lays a game's rows and its own rule over them; `choices(door, actor)` is what a confirm panel offers, each with why not in words, and `acted(door, act, actor)` gives `{ ok, door, why }`; `edgeRows` for `Kit.edges`, `cellDoors`, `at` (one boundary named from either side), `cleaned` for a saved door; `isId` and `isPlainText`, the text rule the map files share; `cleanedOrWhy` for the reason a saved door is refused. `isPlainText` passes text that is safe drawn as text (not in an attribute, an address, a style or a path, and not for telling two names apart by eye): it refuses control characters, half a surrogate pair, line separators and the marks that turn the direction of text. A state row may say `looksLike` (the kit's locked door looks shut) and `lookOf(state)` is what a viewer who does not own the door is told. `configured({ words })` changes the door words (`needsKey`, `noLock`, `notAllowed`, `wrongState`, where `{state}` marks the place of the state). A game's own plain-data fields on a state are kept on its edge rows and on the cell a door fills |
| `light.js` | `Kit.light`: lights `{ id, x, y, bright, dim, colour?, isOn? }` and senses `{ id, label, needs: dark, dim or bright, range? }` as rows, across square and hex tilings (`tiling` option or `grid.tiling`). `levels` is the light level of every cell (lights stop at walls and shut doors, through `Kit.sight.fov`), `seen` is what a set of eyes sees now through its senses, `remembered` is what has ever been seen, `boardLight` is the `light` `Kit.ui.Board` draws (by the `BRIGHTNESS` table), `glows` its pools of light (centred by `Kit.tiling.centre`); `SENSES` are examples, and a game writes its own. The light levels are rows too (`LEVEL_ROWS`: a label, a rank and how bright a seen cell is drawn; dark, dim and bright by default) that a game lays its own over with `configured({ levels, tiling })`: a light's two ranges say which level each gives (`gives`), senses and the ambient level name levels by id, and `BRIGHTNESS` has one seen value a level |
| `scrub.js` | `Kit.scrub`: drive a CSS animation from the game clock |
| `board-camera.js` | `Kit.boardCamera`: a board's camera as plain data (`{ x, y, zoom }`) and the maths between cells and pixels: `toScreen`, `toBoard`, `panned`, `zoomedAt`, `pinched`, `fit` (to a range, capped by `fitMax`), `held`, `cellsInView`, all on the grid a board names with `tiling` (`tilingOf`, `isSquareGrid`, `boxOfRange`: a board of hexagons is as wide and tall as `Kit.tiling`'s extent says), insets for floating panels (`opening`, `keptInOpening`: a label kept out from under them; `insetsClearOf`: the insets that leave the most room clear of a page's measured panels) |
| `board-geometry.js` | `Kit.boardGeometry`: cells under points, snapping, a piece's footprint and hit test (`pieceAt`, and `pieceNear` for the nearest piece centre within reach when a drawn disc is smaller than a fingertip), pieces sharing a cell (`STACK_SLOTS`), where a name sits so it covers no neighbour and stays inside the opening the panels leave (`NAME_PLACES`, `namePlaces`; `nameLayout` also cuts a name with no room short with an ellipsis, the name alone: `fixedLettersOf` says how many letters of a label, the words of a state and its figures, are never cut) and which name a point is on (`nameAt`), `isRow` (is this key a row of a table), ruler distance by the table's rule, area template cells (cone, circle, line, square), mark hit tests, who may erase what On hexagons the same functions take the grid as a last argument (a hexagon's corners, a piece's middle `pieceCentre`, a side as a segment `sideSegment`, the rim of a set `rimSegments`). Regions: `outline(cells, tiling?)` gives the closed loops round any set of cells (turn corners only, clockwise outside, anticlockwise round a hole; O(cells)), `inset(loop, distance)` moves a loop into its set, and `chipPlaces(chips, { blocked, opening, margin })` puts label chips on their edges clear of boxes and of each other (with nowhere free, over a piece rather than another chip; the board draws chips above the pieces, so their words stay read). |
| `board-picture.js` | `Kit.boardPicture`: a board's picture as plain draw lists per named layer (`LAYERS`), and its tables: `TERRAIN_LOOKS` (fill, texture, object, glow), `PIECE_STATES` (with `remembered`: last seen, not in sight now, and `ghost`: where a piece will stand at the end of a path, drawn at 40 percent with no name, press or spoken label), `PIECE_EFFECTS` (what just landed on a piece), `FIGURES`, `LIGHT`. Areas: `AREA_LOOKS` (move, reach, harm), `AREA_TIERS` (could, now, about), `areaRows` (each area with its look, tier, outline or band) and `areasOfOverlays` (the areas a reach and the templates make). `fog` and `veil` (darkness maps), `ground`, `walls`, `pieceRows`, `effectRows`, `seenRange`, `lookGlows`, `cut` (a scene reduced to what a light map shows, with only the pieces in sight), `seenOverlays` and `seenRuns` (overlays less their unseen cells, and what the overlay layer is clipped to). Nothing of an unseen cell is in any list Regions: the `regions` layer (over the light and the dark, under the pieces), `REGION_LOOKS` (six looks that differ in colour and in pattern), `regionRows` (each region with its look, outline and label places, never cut by light; and its cells sorted by how many regions share them, `hatchParts` and `tintParts`, so three regions on a cell are drawn as thinly as one), `edgePlaces` (where a label may ride an outline, in a view or out of one), `labelPlaces` (the same in a view, or, for a region that holds the whole view, the view's points nearest its edge), `isInside` (a point inside outline loops, straight or slanted), `gridEdges` (each shared side of a range once, on any grid) and `shadeTexels` (a darkness map as a small image sampled by cell, or by hexagon), `softShade` (the fog's edge made smooth: the outline of a blurred picture of the seen ground, and the light coming in from nothing at it, so no staircase of cells and no hard rim; handed the seen walls, it ends the fog behind each one, so a wall and its near face read clear) and `regionWords` (the regions a cell lies in, for a screen reader). `TABLES` and `tablesFor(given)`: the one place a product's rows are laid over the kit's tables (drawn states, terrain looks, figures, effects, region looks). `PIECE_STATES.foe` tells a foe by shape; a piece's `barLabel` is in its spoken label. |
| `board-gestures.js` | `Kit.boardGestures`: pointer, wheel and key input in, intents and a local preview out, as a pure state machine (`initial`, `step`, `preview`); the tools (`TOOLS`), the keys (`KEYS`) and the tuning (`TUNING`: finger slop, long press, `pieceLeastPress` 44 px, `doorLeastPress` 44 px (a finger works a door within half of it of its side) and `brushLeastPress` 44 px (a finger's fog brush is at least that wide, whatever the zoom; a mouse's is the tool's size)) are tables; every gesture reads the board's grid, so a drag, a tap, a door and a brush follow hexagons; `holds` says whether Escape has anything to put away; a tap on a light the page marks `isPressable` is a `lightPressed` intent (`TUNING.lightReach` 0.35 cell for a mouse, `lightLeastPress` 44 px for a finger); a right click that does not move past the slop, a long press on a piece, a door, a pressable light or a thing, the menu key (ContextMenu, Shift and F10), a Mac's control click, and (with the board's `longPressOnGround: 'menu'`) a finger held on open ground are a `contextPressed` intent naming the piece, door, light or cell and where |

### Generic subsystems behind `Kit.body` (pure; none knows about bodies)

| File | Owns |
|---|---|
| `lineage.js` | `Kit.lineage`: definitions that inherit (parent chain, traits merged in order, limits enforced on everything below) |
| `flags.js` | `Kit.flags`: up to 32 named flags in one number; requirements with counts; a failure names what is missing |
| `columns.js` | `Kit.columns`: records as typed-array columns with a free list and generations |
| `seeded.js` | `Kit.seeded`: values from (seed, field name), not a stream, so adding a field never re-rolls old ones; a 53-bit content hash |
| `pack.js` | `Kit.pack`: records as bytes (varint, uint32, text) and bytes as a URL-safe code |
| `palette.js` | `Kit.palette`: colour ramps (shades dark to light with a hue drift) as data; `tones` (2-6 perceptually even tones plus ink, OKLCH), named `SETS`, and `atlas`, the packed tone x ramp table the look shaders read |
| `surface.js` | `Kit.surface`: signed distance to a primitive (capsule, sphere, box, lathe, extrude); azimuth / elevation -> surface point, normal and up; along / around coordinates |
| `region.js` | `Kit.region`: areas of a surface as predicate trees (band, stripe, checker, edge, facing; union, intersect, mask, not) and the topmost layer at a point |
| `look-settings.js` | `Kit.look`: tone bands, ordered-dither table, texel-grid helpers, welded outline normals, and the look presets and knobs as data |
| `rig.js` | `Kit.rig`: a joint hierarchy as flat arrays and the one forward pass that places it in the world |
| `reach.js` | `Kit.reach`: inverse kinematics over a rig (exact two-bone, FABRIK chain, aim, joint limits) |
| `dynamics.js` | `Kit.dynamics`: a damped spring and a point chain on a fixed clock (the same at 20 and 60 fps) |

### Movement (pure): stages that compose, over the body system

| File | Owns |
|---|---|
| `motion.js` | `Kit.motion`: a stage is `step` (fixed 120 Hz clock) + `pose` (once a frame), both `(motion, plan, dt)`; combinators `sequence`, `blend`, `layer`, `when`, `byDetail`; `refusal` (what a plan lacks); the per-instance motion `state` that owns the pose buffers; `advance` / `advanceStore`; shared stages `lean` and `trail`; `course` / `drive` |
| `gait.js` | `Kit.gait`: walking, trotting and running for any leg count: stride from the Froude number, the `GAITS` table, feet planted in the world and solved by `Kit.reach`, `plant` (full), `swing` (detail 1), `arms`, the ready `walk`; `feet` / `support` to read the result |
| `swim.js` | `Kit.swim`: a travelling wave down a spine-and-tail chain, beat and swing from speed (`STYLES`: carangiform, serpentine), `fins`, the ready `swim` |
| `act.js` | `Kit.act`: performances as data (timed keys of role-addressed channels, reaches to points given at call time, travel, marks), run as motion stages: `performance`, `REPERTOIRE` / `define`, `rig`, `stage`, `performer` with `play` / `base` / `stop` / `aim` / `marks` / `takeRootMotion`, `refusal` |
| `act-moves.js` | the everyday rows of the repertoire: wave, cheer, bow, think, shrug, jump, sit, dance, and the idle fidgets (`Kit.act.FIDGETS`) |
| `act-sport.js` | the ball-game rows: kick, keeperReady, dive, catch, parry, celebrate, slump; `Kit.act.CONTACT` |
| `act-life.js` | always-on life as stages: `breathe`, `sway`, `blink`, `gaze` / `lookAt`, and the ready `character` (walk or swim + life + performer + loose chains) |
| `gait-gallery.js` | the `gaits` screen: four bodies on courses moved by one controller, with footprint and centre-of-mass marks |

### `Kit.body` (pure): a thing is a graph of typed sockets filled by parts, described by a small recipe

| File | Owns |
|---|---|
| `body-plan.js` | `Kit.body.plan`: bones, sockets, roles, capabilities, joint limits, mass, shapes, paint channels; `dials` / `applyDials`; `requireFit` |
| `body-parts.js` | `Kit.body.part` / `assemble`: parts plug into typed sockets and may expose their own; the result is an ordinary plan |
| `body-surface.js` | `Kit.body.surfaceLayout` / `surfaceOf`: features placed on bones by azimuth and elevation, painted regions, `regionAt` |
| `body-recipe.js` | `Kit.body.catalog`: species over `Kit.lineage`; `resolve`, `validate`, `normalize`, `encode` / `decode`, `hash`, `table`, `bakery` |
| `body-edit.js` | `Kit.body.editor`: a schema of every dial, colour and socket; pure edits; what changed between two bakes |
| `body-store.js` | `Kit.body.store`: instances as columns (position, heading, phase, detail, recipe index) |
| `sculpt-relief.js` | `Kit.sculpt.relief`: a base solid with marks pressed on (a nose) or in (an eye socket), as one solid; `smoothMax` |
| `body-face.js` | `Kit.body.face`: a face as relief, as data: `anchors`, style tables `NOSES` and `EARS`, builders for a nose, ears, brow ridge, cheeks, chin, lips, eye sockets, plain eyes, mouth and nose pad |
| `body-hair.js` | `Kit.body.hair.on(head)`: hair primitives as bone rows (mass, lock, fringe, parting, bun, tail, braid, sideburns, fall), placed by azimuth and rise on a head |
| `body-samples.js` | `Kit.body.samples`: a biped, a quadruped, a fish, four parts and a family of species, as data |
| `body-wardrobe.js` | `Kit.body.wardrobe`: an original humanoid catalogue for a character creator (46 dials, 14 colour channels, 21 sockets, 4 species), as data |
| `body-debug.js` | `Kit.body.debug`: a stick figure with socket markers on any 2D context (runs in node with a recorder) |
| `body-proof.js` | `Kit.body.proof`: coverage sheets for judging bodies by eye (every species, option, dial end, roll and movement phase as cells) and the `proof` workbench screen |
| `body-portrait.js` | needs a browser. The `portrait` screen: the default person and seeded rolls in three framings |
| `body-sheet.js` | needs a browser. The `wardrobe` screen (`Kit.play('wardrobe')`): rolled wardrobe characters (the first is the base person at default dials) drawn in 3D by `Kit.figure`, faces through `Kit.body.figureHooks`; tap to roll more |
| `body-gallery.js` | needs a browser. The `bodies` screen (`Kit.play('bodies')`) |

```js
const catalog = Kit.body.catalog(Kit.body.samples.CATALOG);          // plans + parts + palettes + species
const recipe = catalog.table([{ species: 'human' }]).roll(worldSeed, 12);   // { species, seed, overrides }
const bake = catalog.bakery().bakeRecipe(recipe);                     // assembled plan + proportioned rest pose, cached by look
const pose = Kit.rig.copy(bake.rest, Kit.body.createPose(bake.plan)), world = Kit.body.createPose(bake.plan);
Kit.body.worldTransforms(bake.plan, pose, world, x, 0, z, heading);   // one pass, no allocation
Kit.pack.toText(catalog.encode(recipe));                              // an 8-character share code
```

### Compositions (pure)

| File | Owns |
|---|---|
| `loot.js` | `Kit.stats.power` / `merge`, `Kit.loot` (base x rarity x affixes -> item), `Kit.inventory` (bag + slots feeding `Kit.stats`) |
| `meta.js` | `Kit.profile` (progression across runs: lifetime stats, unlocks, achievements, account level), `Kit.synergy` (set bonuses) |
| `craft.js` | skill-tree layout, slot reels, pity rolls, comparison lines, `Kit.loot.augment` |
| `loadout.js` | `Kit.loadout`: slots filled from a collection under a point budget |
| `map-make.js` | `Kit.mapMake`: a map as plain JSON (`w, h, tiles, walls, doors, lights, regions, art, tiling?`), `TILES` and `WALL_KINDS` with `configured({ tiles, wallKinds, doors, light, limits, tiling })` for a game's own rules, bounds and grid (`'square'`, `'square-sides'`, `'hex-pointy'`, `'hex-flat'`), `blank` (`blank(w, h, tile?, tiling?)` or `blank({ w, h, ground?, tiling? })`), and pure edits (`painted`, `filled`, `boxed`, `wallSet`, `doorAdded`, `doorRemoved`, `doorActed`, `lightAdded`, `lightMoved`, `lightRemoved`, `regionSet`, `regionRemoved`, `artPlaced(map, art, limits?)` supporting configurable `SOURCE_LENGTH` and calibrated `allowOverflow` rectangles, `artRemoved`, and `calibrateGrid(anchors, options)` solving 3+ anchor scale/offset calibration). `rooms`, `roomRegions`, `boardOf`, `cleaned`, `cleanedOrWhy`, `sceneOf`, `mapOfView`, `boardViewOf`, `walkCost`, `viewRules` and `UNKNOWN_GROUND` carry optional `tiling` across square and hex boards |
| `crowd.js` | flow fields, grid sliding, buckets and pooled views for many walkers on a `Kit.grid` |
| `route.js` | `Kit.route` (a stroke becomes a clean route between anchors), `Kit.follow` (travel along it) |
| `puzzle.js` | `Kit.beam` (light over a grid), `Kit.search` (fewest-moves solver, generate-and-verify), `Kit.levels` |
| `place.js` | `Kit.placement`: drag-from-tray-to-grid as a pure state machine |
| `touch.js` | finger-skill models: trace, stroke, lasso, zone, sweep, walker |
| `tabletop.js` | `Kit.tabletop` (a shared tabletop as plain data over `Kit.net` keys: key scheme, value cleaning, who-may-change-what rules, `seat`, boards and fog, turn order, ink packing, scenes and travel, harm) supporting square and hex tilings (`scene.tiling`, preserved on `cleanScene` and forwarded via `board.tiling` into `Kit.edges`, `Kit.sight`, `Kit.measure`, and hex `edge/` rows). Terrain is data: the seven built-in kinds, or any a scene supplies under `terrain/` keys. Walls and doors on cell boundaries travel as `edge/` rows and come back as `board.edges`, which fog, `walkRoute` and arrivals honour. `boardEntries` writes a board made elsewhere onto the table. `configured({ boardMax })` is a table that takes boards up to 128 cells a side (40 without it) |
| `board-sample.js` | `Kit.boardSample`: the page's side of a board, as the `board` screen and its tests use it: a scene as plain data, what each seat is handed (`viewFor`: a player gets a cut board), who may do what (`capabilitiesFor`), where a piece can walk (`reachFor`, and `reachOf`: on the board its viewer is shown), whether a person may ask what their board reports (`allows`, table `ASKS`), and the answer to each thing the board reports (`moved`, `doorToggled`, `marked`, `erased`, `veiled`); `large` builds the largest board `sightSwitches(scene)` and `regionsFor(scene, viewerId, shown)`: the regions a game master may switch on (what each hero sees now, what the players are shown), and none for anyone else; `areasFor` (the Dash band, a bow's range and long range of a chosen piece), `pathFor` (a walk to the farthest cell a Dash reaches, with the page's words for it) and `veilsFor` (what the players cannot see, for a game master); `large()` carries three overlapping regions of thousands of cells for measuring. |

### Presentation (needs a browser)

| File | Owns |
|---|---|
| `input.js` | `Kit.input(ctx)`: tap / swipe / drag, the virtual stick, pointer-to-world picking |
| `place-pointer.js` | `Kit.placement.pointerOnPlane`: where the pointer ray meets any plane (upright boards, tilted tables), for `Kit.placement` on a board that is not the floor |
| `fx.js` | `Kit.fx(ctx)`: particles, rings, frames, pops, shake, flash, floaters, hitstop, slow motion |
| `sfx.js` | `Kit.sfx`: WebAudio synth, preset table, mute, haptic buzz |
| `make.js` | `Kit.make(ctx)`: linear-colour materials, shapes, instancing, batches, canvas textures, stage (sky, fog, lights), glow, frame, dots |
| `theme.js` | `Kit.theme`: design tokens and the default of each (`TOKEN_DEFAULTS`, put on the page by `installDefaults`), the reset of a native button (`buttonResetCss`), the colour and face of inherited text (`baseTextCss`), skins, fonts and scoped CSS so each game's HUD is its own |
| `ui.js` | `Kit.ui(ctx)`: stat, pips, progress, actions, toast, hint, modals (choose, banner, panel); adapters `shop`, `offer`, `checklist` |
| `post.js` | `Kit.post(renderer)`: HDR bloom, vignette, exposure, ACES tone mapping, with a plain fallback |
| `physics.js` | `Kit.physics(options)`: cannon.js world, fixed timestep, mesh syncing, hits, blasts |
| `bodies.js` | compound bodies, per-step rules, collision layers, sensors and surfaces for `Kit.physics` |
| `pixel.js` | `Kit.pixel`: pixel art as data, baked to paper cut-out sprites |
| `look-toon.js` | `Kit.look.shading`: palette texture, toon material (bands, dither, rim, glint, emissive) and inverted-hull outline for any mesh, skinned or instanced |
| `look-ink.js` | `Kit.look.inkPass`: low-resolution index target, one-texel screen-space ink, whole-number upscale |
| `look-view.js` | `Kit.look.view`: composes the above per preset (toon, pixel, soft toon); texel snapping, dither anchoring, slow-device fallback |
| `look-panel.js` | `Kit.look.panel`: the look's controls as shared components (preset, knobs, palette rows, the panel sheet) and `lookControls(view)` |
| `look-show.js` | the `look` screen (`Kit.play('look')`): two stand-in figures, every knob, and on-request measurements |
| `figure-shapes.js` | pure. `Kit.figure` shape builders (capsule, sphere, box, lathe, extrude) to plain arrays per level of detail, `shapeKey`, `writeBoneMatrix` |
| `figure-layout.js` | pure. `Kit.figure.layout` (bake -> pieces with ramps and ink groups), `planUpdate` (what an edit changes), `measureRest` / `fitView` (grounding, framing) |
| `sculpt.js` | pure. `Kit.sculpt`: solids -> a distance `Field` (`sample`), a field -> a mesh (`surface`, with `cover` / `under` so hidden surface is not meshed), `simplify` (edge collapse within an error, skin kept), `weights` |
| `figure-sculpt.js` | pure. `Kit.figure.sculptLayers` / `sculptTask` (a bake -> its layers and the one `surface` a figure draws), `sculptCache` (bounded by count and bytes) |
| `drape.js` | pure. `Kit.drape`: cloth that hangs on a body, as geometry: swung clear of what is under it, shelled, settled, and skinned to the bones beneath |
| `paint.js` | pure. `Kit.paint`: flat scenery painted in palette tones as data (quads, floors, walls, discs, pixel lettering); `STRIDE`, the numbers per vertex of a book's arrays |
| `paint-mesh.js` | `Kit.paint.geometry`: a painted book as one THREE geometry for the look's stamp path |
| `stadium.js` | pure. `Kit.stadium`: a sports ground from data (an end, a playing surface, a crowd), painted through `Kit.paint` |
| `figure-detail.js` | pure. `Kit.figure.detailFor` (height drawn -> level of detail, with hysteresis), `pixelsTall`, `DETAIL_BANDS` |
| `figure.js` | `Kit.figure.build` (a bake drawn through `Kit.look`, posed in one pass, updated incrementally), `geometryCache`, `crowd` (instanced, one bake) |
| `figure-show.js` | the `figures` screen (`Kit.play('figures')`): the body samples in 3D, live edits, a debug pose and the binding probe |
| `board-draw.js` | `Kit.boardDraw`: paints a board's picture on 2D canvas contexts, one painter a named layer (`PAINTERS`); the board's tokens and their defaults (`BOARD_TOKEN_DEFAULTS`, torch-lit stone in the dark); ground textures drawn once as tiles (`TEXTURES`); objects that stand on a cell (`PROPS`: barrel, crate, well, brazier ...); `palette` (tokens and a page's colour keys as colours a canvas takes) The `regions` painter: a tint, hatching in the stroke's colour pinned to the board (`HATCHES`), an outline just inside the set's edge, deeper for each later region (`REGION`), with the fill left clear round each piece's disc (`REGION.pieceClear`, `pieceFade`); the `regionLabels` painter: label chips above the pieces, placed by `regionChips` (every region with a cell in view has one); where regions overlap each keeps one line in as many and that share of its tint, and a look may set its own `hatchGap` and `hatchOpacity`; the region colours are the tokens `--board-region-1` to `-6`. Objects now include `hay` and `trough`; no object's colour is lighter than `--board-edge`, so none glows in the dark; and a page's own painters are laid over `PROPS` (`objectPainters`). Areas (`areas`, and the reach and templates a page hands in `overlays`) are drawn by `AREA`: one fill of the union, a glow just inside the edge and one rounded 2 pixel line, the same on squares and hexagons; a game master's `veils` by `VEIL`, soft-edged and never outlined; the grid is drawn at `gridStrength`. A path is one 4 pixel ribbon with one ring where it ends (`PATH`), red from where its budget runs out, with the page's `label` once above the ring; a target is one still reticle (`TARGET`); every label is one dark pill with a 1 pixel edge in the hue of what it labels. On a board of hexagons the board is drawn in one pass of its own painters: hexagonal cells, grid sides, walls and doors as segments between shared corners, fog as a soft image sampled by hexagon (squares too: the fog's edge is smoothed by `Kit.boardPicture.softShade`, with the image's size in `SHADE_LOOK`), art clipped to the union of the cells, and reach, selection and brush as soft filled regions with one outline weight, every colour, alpha and width of them in `HEX_LOOK` so the look is one table. |

### Component library (`kit/ui/`)

Preact + htm + signals over native elements (see "UI components" and "Views without a page" in `../DECISIONS.md`).
A component is a function from props to a template or JSX; any prop may be a plain value or a signal. Build new
interface from these, never from hand-rolled scroll areas or click-only divs. See them all in every state under
every skin: `Kit.play('gallery')`.

`Kit.ui.createElement` is Preact's own `h` and `Kit.ui.Fragment` its fragment, so a JSX file compiles with the
TypeScript compiler's `jsxFactory: "Kit.ui.createElement"` and `jsxFragmentFactory: "Kit.ui.Fragment"` with no
module between the component and Preact. Preact's hooks are on `Kit.ui` too (`useState`, `useReducer`, `useEffect`,
`useLayoutEffect`, `useRef`, `useImperativeHandle`, `useMemo`, `useCallback`, `useContext`, `useDebugValue`,
`useId`, `useErrorBoundary`), beside the signals hooks. `Kit.ui.h(tag, className, text)` stays the legacy element
builder.

`ui/core` and the component files load where there is no page when the component libraries are given: a page loads
their scripts first, and a Node test puts their globals on its global object, where a bundle takes them from (see
*Libraries a page loads first*). The shared stylesheet and `Kit.ui.mount` still need a document; a component can be
called and what it returned read with `Kit.ui.readView`, with no page:

```js
const drawn = Kit.ui.readView(Button({ variant: 'primary', children: 'Save' }));
drawn.text;                         // every string and number in the tree's props and children, in order
drawn.propsOf(Button);              // the props each use of Button was given
drawn.attributesOf('data-variant'); // ['primary']
```

```js
const { html, signal, bind, ScrollPane, Card, Meter } = Kit.ui;
const heat = signal(0);                                   // or: bind(wallet, (wallet) => wallet.get())
ctx.ui.mount(html`<${Meter} label="Heat" value=${heat} />`);   // removed with the HUD when the game ends
heat.value = 0.7;                                         // writes one style property; no re-render
const pick = await ctx.ui.dialog({ title: 'Bait', variant: 'sheet', body: (close) => html`...` });   // pauses the game
```

| File | Owns |
|---|---|
| `ui/logic.js` | pure. `Kit.uiLogic`: notice queue, roving focus, selection, following a new plain prop at once (`followedValueOf`, with `sameFollowedProp`: a rebuilt array of the same ids is the same prop), row search, the inner size of a measured box (`boxSizeOf`), which ends of a scroll pane have more beyond them, and `plainColourOf(value)`: the CSS a colour handed in from outside is set as, or null when it is not one of the plain forms (a token name, `#` and hex digits, a name of letters, `rgb()` or `hsl()` of numbers; 64 characters at most) |
| `ui/form-logic.js` | pure. `Kit.uiLogic` again: text area limits, select option checks, file kinds, sizes and refusals, reading a chosen file once |
| `ui/core.js` | `Kit.ui.html`, `createElement` (Preact's `h`, the JSX factory), `Fragment`, the Preact hooks beside the signals hooks and `useKeptValue` (a control's own copy of a plain prop, following a new prop at once, or the caller's signal read and written), `signal` / `computed` / `effect` / `batch`, `bind` (Kit model in, signal out), `readView` (all the words, `propsOf(Component)` and `attributesOf(name)` of what a view drew), `mount`, `css`, the `--ui-*` tokens, the base rules (see *What the components bring to a page*). Loads without a page when the component libraries are given |
| `ui/parts-logic.js` | pure. `Kit.uiLogic` again: `iconPathOf` (a path, or a name looked up in the caller's own table), `choiceRowChecked` and `choiceRowMoved` (a choice row's shape and where its arrow, Home and End keys move, skipping disabled choices), `headingTagOf` (a heading level from 1 to 6), `toneChecked` (good, warn, bad or none), `mostLinesChecked` (how many lines words may take before they are cut), `announcedShortcut` (the `aria-keyshortcuts` text for a control, with a key cap's `Esc` said as `Escape` and `Del` as `Delete`) and `menuKeyAction` (what a key does in a context menu: arrows that wrap over every row, Home, End, a row's own key, Escape and Tab) |
| `ui/scroll.js` | `ScrollPane`, `scrollable(element)`: native scrolling up and down, sideways or both ways (`axis: 'both'`, a map larger than its box), contained overscroll, snap, fade edges, keyboard, safe area |
| `ui/icon.js` | `Icon`: a line drawing from `path` or from `name` in the caller's `icons` table, on a 24-unit square, hidden from screen readers |
| `ui/keycap.js` | `Keycap`: a `<kbd>` showing the key that does the same as a control (`keys`); `decorative` hides it from assistive technology inside a control that announces the key itself |
| `ui/chip.js` | `Chip`: a cost or a state as a small pill, in a `good`, `warn` or `bad` tone or neutral |
| `ui/button.js` | `Button`: variants; pressed, disabled, busy and unavailable states (busy draws a spinner in the icon's place, beside the words; unavailable is dimmed and `aria-disabled`, but stays focusable and presses so a page can say why); a native `type` (`submit` in a form); an `expanded` state (`aria-expanded`) and an announced shortcut (`keyShortcuts`, said as `aria-keyshortcuts`); a leading `icon` slot, a trailing key cap (`keys`, left out of the accessible name and said as `aria-keyshortcuts` when no `keyShortcuts` is given) that can hide while keeping its width (`hideKeycap`, `keepKeycapSpace`), pointer and focus handlers passed through (`onPointerEnter`, `onPointerLeave`, `onFocus`, `onBlur`) and a hover line (`hint`, drawn with Tooltip) |
| `ui/choice-row.js` | `ChoiceRow`: a labelled row of exclusive choices as one radio group (one Tab stop; arrows, Home and End move and pass over disabled choices; an option's `hint` is its hover title) |
| `ui/action-row.js` | `ActionRow`: a row of buttons at the foot of a surface, refusing more than one primary `Button` in the row |
| `ui/section.js` | `Section` (a group with an optional `heading`), `Heading` (a heading at a `level` from 1 to 6) and `Note` (one quiet note, optionally toned) |
| `ui/layout.js` | `Stack` (container-query row), `Cluster`, `Empty` (a boxed state with a title, a line and an action, or `variant="line"`: one quiet line) |
| `ui/inline-form.js` | `InlineForm`: a native form of fields on one line and a submit `Button` (`submitLabel`, with an optional key cap `submitKeys`); Enter in a field or a press calls `onSubmit`, and `canSubmit` false disables the button and ignores a submit |
| `ui/rows.js` | `Rows` (a native list) and `Row` (a `label`, a `value` beside it, at most one quiet `note` under it, and its controls as children) |
| `ui/measure.js` | `useMeasured(ref)`: a signal of the box's inner size `{ width, height }` in CSS pixels, kept current by a ResizeObserver |
| `ui/meter.js` | `Meter`, `Progress`, `Stat`, `Pips` |
| `ui/tabs.js` | `Tabs` |
| `ui/collection.js` | `Card` (a `head` for its tools and a `foot` for its buttons on a card that is not itself pressable), `List`, `Grid` (single and multiple selection; `onFocusItem` tells the page which item has the focus) |
| `ui/pick-logic.js` | pure. `Kit.uiLogic` again, for the step rail and the reading list: `stepRailChecked` (a named rail; a disabled step must say why; the open step must be one that can be opened), `stepRailPlace` (the open step counted from one, and the one line a lying rail shows), `stepRailSaid` (what a screen reader says after a step's name), `stepRailNeighbours` (where Back and Next go, past steps that wait), `readingListChecked`, `readingListShown` (a search past `READING_LIST_SEARCH_FROM`, twelve, rows, over each row's label, line and keywords), `readingListLimited` (at the most, every row not chosen says why), `pickWords` (a page's own words over `STEP_RAIL_WORDS` and `READING_LIST_WORDS`, a misspelt word refused) |
| `ui/step-rail.js` | `StepRail`: the steps of a job in a fixed order as a named navigation list; each step a finger-high button with its number or a done mark, its name and one line of its answer or of why it waits, the open one `aria-current="step"`; `lying` draws it as one line ("3 of 7: Seeds") that opens the list, for the top of a phone screen |
| `ui/reading-list.js` | `ReadingList`: a long list of rows to choose from (`List` in a `ScrollPane`) with the row in focus, or else the chosen one, read in a pane beside it (`reading`), under it on a narrow container; a search past twelve rows; one choice, or several up to `most`, with a count and every other row saying why it cannot be chosen |
| `ui/field.js` | `TextField` (with a number field's `min`, `max` and `step`, `inputMode`, `required`, `disabled` and `onChange` for a finished edit; `inputRef` gives the input itself and `onFocus` / `onBlur` pass its focus through), `TextArea` (many lines as pasted, a counted limit), `Select` (named options, the system's own picker), `FileField` (a chosen file read once and handed over as `{ name, text, bytes }`, a refusal said in words), `Toggle`, `Slider`. Every field keeps the keys typed in it from the page under it, and lets Escape and Tab go on to what holds it |
| `ui/disclosure.js` | `Disclosure`: one line that opens and shuts (`aria-expanded`), by pointer, touch or keyboard; `variant="plain"` draws the line bare |
| `ui/dialog.js` | `Dialog`, `Sheet`, `openDialog` (native `<dialog>`: focus trap, Escape, backdrop, focus returned) |
| `ui/notice.js` | `Banner` (drawn where you put it, in the page's flow; `urgency` says how hard it is read out apart from its tone, `icon` is a leading slot, `actionClass`, `dismissClass` and `sound` shape its two buttons and `children` replace them with yours; `mostLines` cuts its words to that many lines, whole on focus and in their title), `notify` (toast queue), `announce` (banner queue over the whole window) |
| `ui/popover.js` | `Popover`, `Breakdown`, `Tooltip`, `placePanelBeside(button, panel)`: stands a fixed panel under its button, or over it when there is more room there, and fits its height to the window. A Popover's button is a text button or a figure or row the page draws (`trigger`, with a spoken `name`); Escape closes only the panel. `Breakdown` writes out what a number is made of and its total. `Tooltip` shows on hover and on keyboard focus (`:focus-visible`), never because a mouse press focused the target |
| `ui/plan-logic.js` | pure. `Kit.uiLogic` again: the amount stepper's rules (where it starts and ends, where a step or a digit lands, which ways it can still go, why a nearby row cannot be chosen), a plan's checks, defaults and the one sentence a screen reader says for it, and the plan-then-confirm flow whose confirm is refused while blocked, with nothing planned, or within `CONFIRM_GUARD_MS` of the plan being shown or changed; `PLAN_LIMITS`, the most lines, blockers and rows and the longest of each text a plan or a row carries (a text over its limit is cut with `CUT_MARK`; a list over its limit is refused by `planChecked` and the amount rules); `planDrawn` and `amountRowsDrawn`, which keep the lists to the limit with a note of how many were left out, for drawing; `PLAN_WORDS`, every word the panel, the stepper and the flow add, and `planWords`, which lays a game's own over them (plain text of 1 to `PLAN_WORDS_LONGEST` characters; a counting word holds `{count}`); `PLAN_LIMITS_LOWEST` and `planLimits`, which lower `PLAN_LIMITS` for one panel or stepper and never raise them; `amountsLeftOut`. `planChecked`, `planDrawn`, `planSpoken` and `amountRowsDrawn` take `{ words, limits }`, and `planFlowStart` takes `words` for its refusals Blank text (a player may have typed it) becomes `PLAN_WORDS.blankText` and blank button words the kit's own; text that is not text is refused. An error quotes at most `PLAN_ERROR_VALUE_MOST` characters of a value |
| `ui/plan.js` | `ConfirmPanel` (what an act will do and cost, every blocker in words, Confirm and Cancel; Enter confirms and Escape cancels inside it; told to a screen reader when it changes), `AmountStepper` (minus, the amount and its cost, plus; arrows, + and -, a digit, Home and End; with `leap`, outer buttons and PageUp and PageDown move that many rows; `hideLabel` for a stepper its surroundings name; a spinbutton; why the next row cannot be chosen, in words). Both are fed rows by the page and hold no rule of any game. Both draw within `Kit.uiLogic.PLAN_LIMITS`: a long text is cut with a mark, and too many lines, blockers or rows are kept to the limit with a note of how many were left out, so what another player typed never makes them throw or grow without bound. Both take a `words` prop (laid over `PLAN_WORDS`) and a `limits` prop (lowering `PLAN_LIMITS`) `ConfirmPanel` takes `returnFocus`, a function giving the element to focus after Cancel or Escape (the act that was picked), called once the page has redrawn; Enter on Cancel, or on another control that owns its Enter, does that control's act. When a press of the stepper's button reaches the end, the focus moves to the amount. A key held with Ctrl, Alt or Meta is left to the browser |
| `ui/grid-logic.js` | pure. `Kit.uiLogic` again, for a grid of any tiling: the board's box and viewBox, every cell, a cell's corners and a path's points, where an arrow key moves the cursor (`gridCursorMoved`; the same arrow always gives the same cell), from a point on the screen to a point on the board (`gridPointOf`) and to the cell that holds it (`gridCellUnder`), a path split where `Kit.walk.pastFrom` says its budget runs out, the heavier lines as segments (`gridMajorLines`, from `Kit.tiling.heavierLines`), the colour of a row that has its own (`gridToneStyle`, a style object of one property; its fallback is a token name such as `--accent`), and a cell in words |
| `ui/grid-view.js` | `GridView`: one SVG grid for any `Kit.tiling` (squares or hexagons). The page hands in kinds of cell (a fill and, so kinds are not told by colour alone, a pattern), tints, outlines, a path with a label on each step (`{ cells, labels }`, the shape the full board takes; a plan's steps may be the cells), and markers on cells or points; a tint, an outline or a marker may carry a `fill` of its own (a token name such as `--player-2`, or a plain colour: `#` and hex digits, a name of letters, `rgb()` or `hsl()` of numbers; anything else is refused with its fix, so a page may pass a colour a player chose), and a tint with no tone is drawn as `area`; `GRID_TONES` is frozen and per-grid tones are passed in the `tones` prop; it reports the cell pointed at and the cell pressed, each with how (`{ by }`: mouse, touch, pen or keyboard). A finger points on press and acts on release; the keyboard has one tab stop, arrows, Home and End, Enter and Space, and says each cell in a polite live region. It scrolls sideways below a least cell size, and the cells are kept when only what lies over them changes. `chooses` ('cell' or 'point') says whether a press means a cell or a place (the ring round the pointed cell, `ui-grid-pointed`, is drawn only while a mouse or pen is over a cell of a grid that chooses cells); `gridMajorEvery` (the full board's name for it) draws a heavier line every so many cells on squares, the board's edges left out, in `--ui-grid-edge-major` (none on hexagons, which have no straight lines to draw); a grid handed outlines keeps half a cell of room so an outline that leaves the board is shown whole; a counted cell's tint never falls below `--ui-grid-tint-least` of full strength; `keysHint` is the screen reader's words for the keys (`Kit.ui.GRID_KEYS_HINT` by default) |
| `ui/palette-logic.js` | pure. `Kit.uiLogic` again: a palette's rows and groups checked (an id used twice, a row with no label, a disabled row that does not say why are refused naming the group, the row and the fix), where an arrow key, Home or End moves the choice across groups past disabled rows, and a row found with its group |
| `ui/tile-palette.js` | `TilePalette`: rows a person chooses one of, in groups; one radio group with one Tab stop, arrows, Home and End; each row a finger-wide button with a swatch (a fill held to the same plain forms as a grid's, and a glyph, so a kind is not told by colour alone), its label, a hint, and why a disabled row cannot be chosen; standing, or lying along the bottom of a phone inside a sideways `ScrollPane`. The rows are the page's: kinds of ground, tools, viewers, anything chosen one at a time |
| `ui/anchor-logic.js` | pure. `Kit.uiLogic` again: `placeBeside` (the clearest place for a small surface beside a box, inside a room, touching nothing `taken` and never the box, covering least of `avoid` tier by tier, keeping a `held` side; null when no place is free, or with `whenFull: 'cover'` the place covering least), `spaceBeside`, `sharedArea`, `tailChecked` |
| `ui/anchored.js` | `Anchored`: measures its child and stands it beside a box where `placeBeside` says, holding its side while it is up and hiding it when no place is free; `AnchoredAt`: the same, drawn at a place the caller worked out |
| `ui/context-menu.js` | `ContextMenu` (a title, a line about it and a close button over `MenuRow`s; the first row takes focus, Escape, Tab and a press outside close it, and focus goes back to what opened it) and `MenuRow` (a verb, a short note and its key, which presses it while the menu has focus; the key cap is decoration and the key is said as `aria-keyshortcuts`, `Esc` as `Escape`; a disabled row is reached and says it is unavailable) |
| `ui/bubble.js` | `Bubble`: words spoken beside their speaker, cut to `mostLines` (three), at most 16rem or 70% of their container wide, with a tail toward the speaker; a press takes it off and reaches nothing under it |
| `ui/window-logic.js` | pure. `Kit.uiLogic` again: `windowRoomOf` (how far a window may move each way inside its area, its bar kept in), `windowMoved` (a drag or a nudge kept inside that room, the left edge and the bar winning where both ends cannot hold), `windowNudgeOf` and `WINDOW_NUDGE_PX` (an arrow key moves a window 16px), `focusWrapped` (where Tab goes past either end of a window's controls), `bottomSheetChecked` (one to `BOTTOM_SHEET_MOST_TABS`, five, tabs with ids, a label or an icon with an accessible name, one selected and a mark: a count of at most `TAB_MARK_MOST_CHARACTERS` (3) characters of badge text or a word of at most `TAB_WORD_MARK_MOST_CHARACTERS` (12)), `bottomSheetMarkOf` (a number or count text drawn in a count badge, up to "99+", or a word drawn as a dot and spoken), `bottomSheetTabOf` and `bottomSheetToggled` |
| `ui/window.js` | `Window`: a floating window, a bar of a grip, an icon, its title, minimize and close over a body that scrolls; it takes the focus as it opens, keeps Tab inside, closes on Escape and its close button and gives the focus back; dragged by its bar or moved by the arrows on its grip (`offset`, `onMove`), kept inside the element it stands in with its bar in reach; `onRaise` on any press. Not modal: the kit's `Dialog` is |
| `ui/bottom-sheet.js` | `BottomSheet`: a phone's panel along the bottom edge that stays open beside the content: a handle that hides it down to its tabs and shows it again, the page's controls riding its top edge (`head`), the chosen tab's panel (every tab's panel kept, so typing survives a change of tab), and up to five tabs with an icon or a word, a mark (a count as a badge or a word as a dot in its tone, the word said in the name and hover hint) and an accessible name (`name`) separate from the mark; Escape hides it and the focus goes to its tab. Not modal: the kit's `Sheet` is |
| `ui/gallery.js` | the component gallery screen |
| `ui/menu.js` | loaded after the shell: the main menu's search field and scrolling list of cards |
| `ui/board.js` | `Board`: a 2D tabletop board. It draws the scene it is handed (ground, walls and doors, a map picture, fog and light, pieces as medallions, marks on cells, drawings, rulers, pings, cursors, passing effects on pieces) and reports what the person did as intents (`onPieceMoved`, `onPinged`, `onContextPressed`, `onLightPressed`, `onMarkAdded` ...; `longPressOnGround`: 'point' pings where a finger is held on open ground, 'menu' asks for the cell's menu); pan and zoom by mouse, touch and keys; every piece a named button, cells read out. `board.tiling` ('square', 'hex-pointy' or 'hex-flat') picks the grid; the board's box, pieces, cursor, door and brush reach all follow it (a page that names none gets squares exactly as before). Four canvases and one layer of elements; a prop repaints only the canvases that show it (`PROP_CANVASES`) New props: `areas` and `areaLooks` (ground a person must read at a glance, as one soft area each), `veils`, `gridStrength`, and a path's `label` (the page's words for the walk) and `piece` (the piece that walks it, drawn as a ghost at its end); `regions` and `regionLooks` (named sets of cells on a canvas of their own, drawn on every cell they name whether this viewer has seen it or not, so a page hands them only to who may see them), `objectPainters`, `showFiguresFrom` (the cell size from which every name carries its piece's figures; a page that hands none has no figures on its names; 0: always), `namesShow` ('hover' by default: a name shows on the piece under the pointer, the chosen, the acting and the aimed at, the one a touch tapped, and on all while `namesKey` (Alt) is held; 'always'; 'never') and a token that wears one ring in its side's colour, its health a darkened part of that ring below full (only for a piece handed a `bar`). A foe's barbs have a least size (see What is not proven in BOARD.md) and a pale edge, so a foe is told without colour. Every table prop is the kit's rows with the page's laid over them. Its handle's `labels()` says where each region's label chip is drawn. A pan shifts the canvases and paints only the strips it uncovers (see "What a pan paints" in BOARD.md; `node tools/bench.js` holds a 4 ms budget on a pan frame). The whole contract, typed: [`BOARD.md`](BOARD.md). |
| `ui/board-tools.js` | `BoardTools`, `boardToolForKey`: the rail of board tools a person may use (select, pan, ruler, ping, draw with words, erase, area, fog) and each tool's options; upright or lying along the bottom of a phone; a tool the person may not use is shown as the plain one, as the board treats it (`Kit.boardGestures.toolOf`). Lying, it is never wider than `--board-tools-room` (the screen, unless the page says): buttons that do not fit one line share two evenly (`boardToolsPerLine`), each still a thumb wide, and the options of the tool in hand are the top of the same panel, so the rail's box is all it covers |

Checks: `bun tools/test-ui.js` (behaviour in a real browser: finger drags, focus, keys, 44px targets) and
`bun tools/touch-scroll.js <selector>` ("this element scrolls under a real touch drag"; `--self-test` proves the check).

#### What the components bring to a page

A page that loads the components and sets no rule of its own draws them in the default look. The library's
stylesheet (`<style id="kit-ui-css">`, made when `ui/core.js` loads) brings what they stand on:

| Base rule | Where it lives | Who it touches |
|---|---|---|
| A value for every theme token (`--ink`, `--panel`, `--accent`, `--hot` ...) | `Kit.theme.TOKEN_DEFAULTS`, put on the page by `Kit.theme.installDefaults()` as `:where(:root) { ... }` in `<style id="kit-theme-defaults">` | nothing the page has set: a value the page gives a token on `:root`, `html` or `body` wins, wherever its stylesheet sits |
| A value for every `--ui-*` token | `Kit.ui.UI_TOKEN_DEFAULTS`, written the same way (`Kit.theme.defaultsCss(table)`) | the same: nothing the page has set |
| `box-sizing: border-box` | `ui/core.js` | every element whose class starts with `ui-` |
| The reset of a native button (font and colour inherited, no border, no grey box, pointer cursor, `touch-action: manipulation`) and the accent focus ring | `Kit.theme.buttonResetCss(selectors)`, called by `ui/core.js` | a `<button>` that is a component, or inside a component or anything `Kit.ui.mount` rendered. It has no specificity, so any rule of the page for its buttons wins; a button elsewhere on the page is never matched |
| The colour and face of text a component leaves inherited: `color: var(--ink); font-family: var(--body)` | `Kit.theme.baseTextCss(selectors)`, called by `ui/core.js` | the element `Kit.ui.mount` renders into (`.ui-host`), at no specificity: it replaces what the host would inherit and loses to any rule for it |

`views.js` installs the same token defaults, its own `--view-*` the same way, resets its own buttons and gives the
outermost element of each view the same base text, without the component library. `ui/core` puts the shared
stylesheet on the page only where there is a document: loaded without a page, it adds no style element.
`node tools/dev.js tokens` lists every token a kit file reads, who reads it and where its value comes from, and
fails (with `node tools/test-dev.js`) when a read would have no value on such a page: a file whose CSS reads a
token `@needs` the file whose `..._TOKEN_DEFAULTS` table lists it, gives it a value itself, or names a fallback.

What stays the page's: its background (the default look is light text on dark panels, so on a white page the
few pieces with no surface of their own, such as a quiet button or a toggle's label, are light on white), the
size of inherited text (the demo's is 15px), the text of a component rendered into the page's own tree without
`Kit.ui.mount`, the colour scheme (the demo declares `color-scheme: dark`, and the browser draws a scroll bar and
the empty part of a slider's track by it), text selection and tap highlight, and loading the web fonts the
default `--display` and `--body` name first (every stack ends in a system face;
`Kit.theme.loadFonts(['Chakra Petch:wght@500;700', 'IBM Plex Sans:wght@400;600'])` asks for them).

#### Restyling a component, and the surface you may rely on

A page restyles a component with one class of its own, a token, or both. The rules of a component are written at
the weight of two element names (`css(rules, { lowSpecificity: true })` puts every selector inside `:where()` behind
`html body`), so a single class of the page's beats them wherever the page's stylesheet sits: `.hs-notice` on a Banner
changes its border whatever the tone, and `.hs-notice b` changes its title. Sizes and colours a page is likely to
want to change are tokens with defaults (`--ui-title-size`, `--ui-detail-size`, `--ui-panel-size`, `--ui-note-size`
beside the theme's): set one on the component's `class`, on a container, or on `:root`. A page's element rule such as
`button { border: 0; background: none }` weighs less than a component's rule, so the component still wins, whichever
sheet comes last; only a page rule with a class, an attribute or two elements in it beats it.

Only what the table names is promised: the classes (the root and its parts), the state attributes and the tokens
each component reads. Anything else in a component's markup or rules (the order of its children, a class not in
the table, a declaration) may change in any release. `node tools/test-dev.js` fails when a name in the table is
missing from the component's file, and `node tools/test-ui.js` fails when a class is missing from what the
gallery draws. The board and its rail are drawn on the board screen, not in the gallery: `node tools/test-board.js`
holds their classes there, and that one class of a page's restyles them. The table's tokens for the board are the
ones its elements read; what its canvases are painted with is every `--board-*` token of `Kit.boardDraw.BOARD_TOKEN_DEFAULTS`.

| Component | File | Classes | Attributes | Tokens |
|---|---|---|---|---|
| `TextArea` | `ui/field.js` | `ui-field` `ui-label` `ui-input` `ui-textarea` `ui-field-foot` `ui-field-note` `ui-field-count` | `aria-invalid` `data-error` | `--ink` `--panel` `--line` `--hot` `--ui-note-size` |
| `Select` | `ui/field.js` | `ui-field` `ui-label` `ui-input` `ui-select-box` `ui-select` `ui-field-note` | `aria-invalid` `data-error` | `--ink` `--panel` `--line` `--hot` `--ui-note-size` |
| `FileField` | `ui/field.js` | `ui-field` `ui-label` `ui-input` `ui-file` `ui-field-note` | `aria-invalid` `aria-busy` `data-error` | `--accent` `--accent-ink` `--accent-edge` `--line` `--hot` |
| `Banner` | `ui/notice.js` | `ui-banner` `ui-banner-icon` `ui-banner-text` `ui-lines-cut` | `data-tone` `data-cut` | `--ink` `--panel` `--line` `--accent` `--hot` `--ui-good` `--ui-title-size` `--ui-detail-size` `--ui-most-lines` |
| `Disclosure` | `ui/disclosure.js` | `ui-disclosure` `ui-disclosure-summary` `ui-disclosure-text` `ui-disclosure-mark` `ui-disclosure-panel` | `data-open` `data-variant` `aria-expanded` `hidden` | `--ink` `--panel` `--line` `--dim` `--ui-title-size` `--ui-panel-size` |
| `ScrollPane` | `ui/scroll.js` | `ui-scroll` `ui-fill` | `data-axis` `data-snap` `data-fade` `data-safe` `data-more-before` `data-more-after` `data-more-before-x` `data-more-after-x` | `--ui-fade` `--line` `--accent` |
| `Button` | `ui/button.js` | `ui-button` `ui-button-body` `ui-button-icon` `ui-button-spinner` `ui-button-text` `ui-button-key` | `data-variant` `data-keycap-hidden` `aria-pressed` `aria-busy` `aria-disabled` `aria-expanded` `aria-keyshortcuts` | `--ink` `--panel` `--line` `--accent` `--accent-ink` `--hot` `--ui-hit` `--ui-button-size` `--ui-icon-size` |
| `Tabs` | `ui/tabs.js` | `ui-tabs` `ui-tablist` `ui-tabpanel` `ui-fill` | `aria-selected` | `--panel` `--line` `--dim` `--accent` `--accent-ink` `--ui-hit` `--ui-tab-size` |
| `StepRail` | `ui/step-rail.js` | `ui-step-rail` `ui-step-rail-list` `ui-step-rail-step` `ui-step-rail-button` `ui-step-rail-mark` `ui-step-rail-text` `ui-step-rail-name` `ui-step-rail-answer` | `data-lying` `data-open` `data-state` `aria-current` `aria-disabled` `aria-expanded` | `--ink` `--dim` `--accent` `--accent-soft` `--accent-ink` `--radius` `--ui-hit` `--ui-button-size` `--ui-note-size` |
| `ReadingList` | `ui/reading-list.js` | `ui-reading-flow` `ui-reading-list` `ui-reading-side` `ui-reading-rows` `ui-reading-row` `ui-reading-row-name` `ui-reading-row-line` `ui-reading-pane` | `data-reading` `data-chosen` | `--ink` `--dim` `--accent` `--accent-soft` `--radius-lg` `--ui-gap` `--ui-pad` `--ui-button-size` `--ui-subtitle-size` `--ui-note-size` |
| `Dialog` | `ui/dialog.js` | `ui-dialog` `ui-dialog-card` `ui-dialog-x` `ui-dialog-body` | `data-variant` | `--ink` `--panel` `--line` `--dim` `--scrim` `--ui-pad` `--ui-gap` `--ui-heading-size` |
| `Meter` | `ui/meter.js` | `ui-bar` | `data-tone` `data-indeterminate` | `--panel` `--line` `--ink` `--accent` `--hot` `--ui-good` `--ui-fill` `--ui-value` |
| `Stat` | `ui/meter.js` | `ui-stat` |  | `--panel` `--line` `--ink` `--stat-size` |
| `Pips` | `ui/meter.js` | `ui-pip-row` `ui-pip` | `data-on` | `--ink` `--dim` |
| `Popover` | `ui/popover.js` | `ui-popover-anchor` `ui-popover` `ui-popover-trigger` `ui-popover-trigger-body` | `aria-expanded` `data-fill` | `--ink` `--dim` `--panel` `--ui-float-floor` `--line` `--accent` `--border` `--radius` `--ui-hit` `--ui-pad` `--ui-panel-size` |
| `Breakdown` | `ui/popover.js` | `ui-breakdown` `ui-breakdown-title` `ui-breakdown-lines` `ui-breakdown-line` `ui-breakdown-total` | `data-total` | `--ink` `--line` `--border` `--ui-gap` `--ui-subtitle-size` `--display` |
| `Tooltip` | `ui/popover.js` | `ui-tooltip` `ui-tip` | `aria-describedby` | `--ink` `--panel` `--line` `--accent` |
| `Card` | `ui/collection.js` | `ui-card` `ui-card-head` `ui-card-mark` `ui-card-body` `ui-card-foot` | `data-framed` | `--ink` `--panel` `--line` `--dim` `--accent` `--ui-card-color` `--ui-subtitle-size` |
| `List` | `ui/collection.js` | `ui-collection` `ui-option` | `data-layout` `aria-selected` `aria-disabled` | `--ink` `--dim` `--panel` `--line` `--accent` `--ui-cell` `--ui-gap` |
| `Stack` | `ui/layout.js` | `ui-flow` `ui-stack` | `data-row-at` | `--ui-gap` |
| `Cluster` | `ui/layout.js` | `ui-cluster` |  | `--ui-gap` |
| `Empty` | `ui/layout.js` | `ui-empty` | `data-variant` | `--ink` `--dim` `--line` `--ui-pad` `--ui-subtitle-size` `--ui-note-size` |
| `InlineForm` | `ui/inline-form.js` | `ui-inline-form` |  | `--ui-gap` `--ui-hit` |
| `Rows` | `ui/rows.js` | `ui-rows` |  | `--ui-gap` |
| `Row` | `ui/rows.js` | `ui-row` `ui-row-main` `ui-row-line` `ui-row-label` `ui-row-value` `ui-row-note` `ui-row-controls` |  | `--ink` `--dim` `--ui-gap` `--ui-detail-size` `--ui-note-size` |
| `ConfirmPanel` | `ui/plan.js` | `ui-plan` `ui-plan-title` `ui-plan-lines` `ui-plan-line` `ui-plan-cost` `ui-plan-blockers` `ui-plan-buttons` `ui-plan-confirm` `ui-plan-cancel` | `data-tone` `data-blocked` `aria-busy` | `--ink` `--panel` `--line` `--dim` `--accent` `--hot` `--ui-good` `--ui-pad` `--ui-gap` `--ui-title-size` `--ui-detail-size` `--border` `--radius` `--radius-lg` `--shadow` `--display` |
| `AmountStepper` | `ui/plan.js` | `ui-stepper` `ui-stepper-row` `ui-stepper-down` `ui-stepper-up` `ui-stepper-leap` `ui-stepper-value` `ui-stepper-amount` `ui-stepper-cost` `ui-stepper-why` `ui-stepper-left-out` | `data-single` `aria-valuenow` `aria-valuetext` `aria-valuemin` `aria-valuemax` `aria-invalid` | `--ink` `--line` `--dim` `--accent` `--hot` `--ui-gap` `--ui-hit` `--ui-button-size` `--ui-title-size` `--ui-note-size` `--border` `--radius` `--display` |
| `GridView` | `ui/grid-view.js` | `ui-grid` `ui-grid-pane` `ui-grid-board` `ui-grid-cell` `ui-grid-majors` `ui-grid-major` `ui-grid-tint` `ui-grid-outline` `ui-grid-path` `ui-grid-label` `ui-grid-marker` `ui-grid-pointed` `ui-grid-cursor` `ui-grid-said` | `data-cell` `data-kind` `data-tone` `data-over` `data-at` `data-every` `data-line` | `--ui-grid-edge` `--ui-grid-edge-major` `--ui-grid-mark` `--ui-grid-tint-strength` `--ui-grid-tint-least` `--ui-grid-share` `--ui-grid-reach` `--ui-grid-area` `--ui-grid-warn` `--ui-grid-muted` `--ui-grid-path` `--ui-grid-over` `--ui-grid-halo` `--ui-grid-cursor` |
| `TilePalette` | `ui/tile-palette.js` | `ui-palette` `ui-palette-group` `ui-palette-heading` `ui-palette-rows` `ui-palette-row` `ui-palette-swatch` `ui-palette-glyph` `ui-palette-text` `ui-palette-label` `ui-palette-hint` `ui-palette-why` `ui-palette-line` | `data-lying` `aria-orientation` `aria-checked` `aria-disabled` `aria-describedby` | `--ink` `--panel` `--line` `--dim` `--accent` `--hot` `--ui-hit` `--ui-speed` `--border` `--radius` `--body` `--display` `--label-spacing` `--label-case` `--ui-palette-fill` |
| `Icon` | `ui/icon.js` | `ui-icon` |  | `--ui-icon-size` `--ui-icon-stroke` |
| `Keycap` | `ui/keycap.js` | `ui-keycap` | `aria-hidden` | `--border` `--radius` `--ui-keycap-size` `--display` |
| `Chip` | `ui/chip.js` | `ui-chip` | `data-tone` | `--border` `--body` `--ui-chip-size` `--ink` `--ui-good` `--accent` `--hot` |
| `ChoiceRow` | `ui/choice-row.js` | `ui-choice-row` `ui-label` `ui-choice-label` `ui-choice-options` `ui-choice-option` | `aria-labelledby` `aria-checked` `aria-disabled` | `--ui-hit` `--border` `--line` `--panel` `--dim` `--accent` `--accent-soft` `--ui-speed` `--ui-tab-size` `--display` `--ink` |
| `ActionRow` | `ui/action-row.js` | `ui-action-row` |  | `--ui-gap` |
| `Section` | `ui/section.js` | `ui-section` |  | `--ui-gap` |
| `Heading` | `ui/section.js` | `ui-heading` |  | `--ui-detail-size` `--display` `--label-spacing` `--label-case` `--dim` |
| `Note` | `ui/section.js` | `ui-note` | `data-tone` | `--ui-note-size` `--dim` `--ui-good` `--accent` `--hot` |
| `Anchored` | `ui/anchored.js` | `ui-anchored` | `data-placed` `data-side` `data-smaller` |  |
| `ContextMenu` | `ui/context-menu.js` | `ui-context-menu` `ui-menu-head` `ui-menu-heading` `ui-menu-title` `ui-menu-about` `ui-menu-close` `ui-menu-rows` | `aria-labelledby` | `--ink` `--panel` `--dim` `--radius` `--radius-lg` `--shadow` `--ui-float-floor` `--ui-menu-width` `--ui-menu-width-most` `--ui-gap` `--ui-hit` `--ui-title-size` `--ui-note-size` `--display` |
| `MenuRow` | `ui/context-menu.js` | `ui-menu-row` `ui-menu-row-text` `ui-menu-row-label` `ui-menu-row-note` | `aria-disabled` `aria-keyshortcuts` `data-keys` | `--ink` `--dim` `--accent` `--radius` `--ui-hit` `--ui-gap` `--ui-speed` `--ui-button-size` `--ui-note-size` `--body` |
| `Bubble` | `ui/bubble.js` | `ui-bubble` `ui-bubble-words` `ui-lines-cut` `ui-bubble-dots` `ui-bubble-dot` `ui-visually-hidden` | `data-edge` `data-pressable` `data-small` | `--ui-bubble-surface` `--ui-bubble-ink` `--ui-bubble-width` `--ui-bubble-size` `--ui-bubble-tail-at` `--ui-most-lines` `--ui-hit` `--radius-lg` `--body` |
| `Window` | `ui/window.js` | `ui-window` `ui-window-bar` `ui-window-grip` `ui-window-icon` `ui-window-title` `ui-window-button` `ui-window-close` `ui-window-body` | `data-minimized` `data-movable` `aria-expanded` | `--ink` `--panel` `--dim` `--accent` `--radius` `--radius-lg` `--shadow` `--ui-float-floor` `--ui-window-width` `--ui-hit` `--ui-pad` `--ui-speed` `--ui-title-size` `--display` |
| `BottomSheet` | `ui/bottom-sheet.js` | `ui-bottom-sheet` `ui-bottom-sheet-head` `ui-bottom-sheet-above` `ui-bottom-sheet-handle` `ui-bottom-sheet-body` `ui-bottom-sheet-tabs` `ui-bottom-sheet-tab` `ui-bottom-sheet-tab-icon` `ui-bottom-sheet-tab-label` `ui-bottom-sheet-mark` | `data-open` `data-tone` `aria-selected` `aria-expanded` | `--ink` `--panel` `--dim` `--accent` `--accent-ink` `--hot` `--ui-good` `--radius` `--radius-lg` `--ui-float-floor` `--ui-sheet-most` `--ui-hit` `--ui-gap` `--ui-pad` `--ui-speed` `--ui-tab-size` `--ui-chip-size` `--display` `--body` |
| `Board` | `ui/board.js` | `ui-board` `ui-board-canvas` `ui-board-pieces` `ui-board-piece` `ui-board-piece-disc` `ui-board-piece-face` `ui-board-piece-teeth` `ui-board-piece-turn` `ui-board-piece-chosen` `ui-board-piece-health` `ui-board-piece-name` `ui-board-piece-who` `is-selected` `is-named` | `data-tool` `data-detail` `data-roomy` `data-figures` `data-piece` `aria-pressed` | `--board-void` `--board-ink` `--board-accent` `--board-piece` `--board-piece-rim` `--board-label` `--board-danger` `--board-turn` |
| `BoardTools` | `ui/board-tools.js` | `ui-board-tools` `ui-board-tools-line` `ui-board-tools-button` `ui-board-tools-rule` `ui-board-tools-options` `ui-board-tools-chip` | `data-lying` `aria-pressed` | `--ink` `--panel` `--line` `--dim` `--accent` `--accent-ink` `--board-tools-room` |

The legacy HUD (`ui.js`), the floating numbers of `fx.js`, the stick of `input.js` and the menu of `shell.js`
draw into elements only the demo page has (`#stats`, `#actions`, `#modal`, `#floaters`, `#stick`, `#cards`), so
the rules for their classes stay beside that markup in `index.html` and are not part of what a component brings.

### Character creator (`Kit.creator`, the `creator` screen: "Character Maker")

A character editor generated from `Kit.body.editor(catalog).schema(recipe)`: nothing in it names a body part. Pure
pieces first (unit-tested by `tools/test-creator.js`), then components (`tools/test-creator-ui.js` drives them in a browser).

| File | Owns |
|---|---|
| `creator-rows.js` | pure. `Kit.creator.rows`: schema -> tab groups of rows (a sided pair is one row), values by key, `structureKey`, readouts, swatch gradients, double-tap rule |
| `creator-session.js` | pure. `Kit.creator.session`: recipe, undo history (a drag is one step), locks, linked pairs, randomise all / one group, mirror, body-type switch that keeps what fits, share codes with plain-words errors (`parseShareCode`) |
| `creator-slots.js` | pure. `Kit.creator.slots(store)`: named saved characters as share codes; `chipColors` |
| `creator-camera.js` | pure. `Kit.creator.camera`: the director (focus a group, zoom, turn, ease), `boundsFor` (stand the body in a screen area), pinch and drag maths |
| `creator-icons.js` | `Kit.creator.ICONS`: the creator's line drawings as data, drawn with `Kit.ui.Icon`; `drawingOf(name)` (a dot for a name the table lacks) and `ICON_SIZES` (the classes that size them) |
| `creator-controls.js` | `controlHost` (a signal per field, queued slider values), `DialControl`, `ColorControl`, `SocketControl`, `GroupPane`, `ControlTabs` |
| `creator-perform.js` | `performanceChoices` and `stagePlayer` (pure: what the character on stage is doing, idle by default) and `PerformPicker` (the rail button and its list) |
| `creator-stage.js` | `StageGestures` (drag, pinch, wheel, keys), `StageRails`, `StageTitle`, `LookChips`, `HoldButton` |
| `creator-panels.js` | the Setup tab (its name field, keep-and-share row and look settings drawn only where the screen has them), the saved-characters sheet, the share dialog, and `editActions` (what the Setup tab and the stage's rails do to a character) |
| `creator-engine.js` | `stageEngine`: the moving character drawn onto any renderer into any box: the look view, the figure updated with the fewest changes, sculpting in slices of a frame, the performance player and the camera fit |
| `creator-part.js` | `LookEditor`: the stage and the tabs as one part of another screen, on a canvas of its own sized to its stage, side by side when its container is wide and stacked when not; it hands the page a recipe and a share code after every edit, and leaves the name, saving and look settings to the page. One at a time on a page |
| `creator-theme.js` | `Kit.creator.THEME`: the screen's own tokens, fonts and scoped CSS |
| `creator.js` | the screen: composes the above with the stage engine on the shell's canvas, keeps a draft |

### Adapters and shell

| File | Owns |
|---|---|
| `views.js` | `Kit.views`: skill tree, inventory, reel, achievement and synergy screens generated from models; its stylesheet brings the theme's token defaults, resets its own buttons and sets each view's base text |
| `dev.js` | `Kit.debug`, development checks and the developer overlay |
| `shell.js` | loaded last: renderer, frame loop, the `ctx` each game gets, launch / restart / exit, quality governor, menu |
| `board-show.js` | the `board` screen (`?play=board`, `&seat=ann`, `&seat=watcher`, `&seat=large`): the 2D board as a game master, a player with a cut board, a spectator and on a phone, with the rail, other people's cursors, rulers and pings, and the largest board for the drawing cost. `Kit.boardShow` drives it from a script (`set`, `ping`, `land`, `ask`, `handed`, `state`); `set({ ranges: true })` is the "Dash and range" button: the chosen piece's Dash band, ranges and a path with its words, off at rest. The page measures every panel and the rail each frame and hands the board the insets that clear them (`Kit.boardCamera.insetsClearOf`); a phone's rail may stand two rows tall, and its report line rises over it. On a short phone with a tool's options open, the title and the sight switches fold away while the board would keep under a fifth of the screen. `shell.js` opens the screen an address names (`?play=<id>`) The game master's seat has a switch for each hero and one for the players ("Who sees what"), off until pressed, each drawn in its region's look; `Kit.boardShow.set({ sight: ['wren', 'players'] })` turns them on from a script, and no other seat is handed a region. |
| `plan-show.js` | the `plan` screen (`?play=plan`): `ConfirmPanel` and `AmountStepper` at work over two unlike ways of paying (a pool of points spent in any amount, numbered charges), with an act that cannot be paid saying why |
| `viewer-show.js` | the `viewers` screen (`?play=viewers`): a referee's board, and a chosen player's board drawn only from that player's view, with the size of its bytes and their digest under it. Buttons move a hidden piece (the bytes stay equal, and the screen says so), move a seen piece, and open or shut a door. It builds its cellar with `Kit.mapMake` and draws every board with `Kit.mapMake.boardOf(Kit.mapMake.mapOfView(view))` |
| `walk-show.js` | the `walk` screen (`?play=walk`): plan a walk on four grids under three ways of costing a step and a budget the person sets, with the cost on every step and the part past the budget marked; drawn by `GridView`, or on squares by the kit's full board |
| `area-show.js` | the `areas` screen (`?play=areas`): lay any shape of `Kit.area.SHAPES` from a corner, a centre or a side, on squares or hexagons, and count its cells under any rule of `Kit.area.COUNTS` or a least share the person sets |
| `map-make-show.js` | the `mapmaker` screen (`?play=mapmaker`): make a map (ground from `Kit.mapMake.TILES` by brush, by room or across all joined ground; rooms, walls on sides, doors, lights, names, an eraser, undo and redo, the map as text) and play on it as the maker or as two viewers with unlike senses, each handed only what they see and remember; doors open, shut and lock by who holds the key, and lamps go out. In Play each one looking is sent `Kit.viewerView.of` over `maker.sceneOf` of the map, plus the viewers' pieces and a light map built only from the lights that viewer is shown, with a memory kept for each; their board is drawn only from that view (`maker.boardOf(maker.mapOfView(view))`), and the bytes sent are shown under the board. The maker is the viewer who sees all; a door is owned by whoever holds its key, so anyone else is sent a locked door as shut and finds out by trying it. The grid is a choice of the map (squares, pointy or flat hexagons; the sides a wall or door may stand on follow it, and switching grids says what it took away), and a picture may be placed in cells or calibrated by pairing three points of the picture with three points of the grid (`Kit.mapMake.calibrateGrid`), on a phone as on a desk. The screen reads tiles, wall kinds, doors and light from one `maker` value, where a game puts its configured maker |

## Importing part of the kit

A project takes a selection: the kit files it names, plus everything those files need, and nothing else. The
selection's order comes from what each file declares (see *Declaring a file*), so nobody keeps a list by hand.

**What an importer needs.** Four paths at one commit, listed as `files` in [`../package.json`](../package.json):
`kit/`, `tools/dev/modules.js`, `tools/dev/source.js` and `vendor/ui` (the third-party scripts the components
read off the page; see *Libraries a page loads first*), plus `package.json` itself, whose `main` makes
`require('clikit')` return `tools/dev/modules.js`. Nothing else in the repository is read, and
`tools/test-modules.js` loads a copy holding only those paths. The kit has no runtime dependencies.

**What `require('clikit')` returns.** Every call an importer makes:

| Call | Gives |
|---|---|
| `load(names)` | a `Kit` of its own in this process, holding exactly the selection (less, where there is no page, the files that wait for one: see *With and without a page*) |
| `readKit()` | the kit graph the calls below take as `kit` |
| `loadOrder(kit, names)` | the files a selection loads, lowest first |
| `bundle(kit, names)` | the selection as the text of one ES module whose default export is `Kit`, for a page to load and for Node to import |
| `declarations(kit, names, typescript)` | the type declarations of that module, as the text of a `.d.ts` to put beside it |
| `libraries(kit, names)` | the third-party scripts a page loads before that module, in order, as `{ global, file }` rows; empty when the selection reads none |
| `checkKit(kit)`, `needsOrder(kit, names)`, `declaredNames(kit)` | the graph check and its helpers, for a project that keeps its own copy of `kit/` |
| `importsOf(text)`, `readSource(text)`, `tokenize(text)` | what one of the project's own ES modules imports, read from tokens, and the reader beneath it |

```js
// Without a browser: a Kit of its own, holding exactly the selection. Nothing is added to the global object.
const { load } = require('clikit');
const Kit = load(['dice', 'sight', 'space', 'net-trust']);
Kit.dice.roll('4d6kh3', Kit.rng(7)).total;
```

```html
<!-- In a page: one generated ES module. `Kit` is its default export and is not put on `window`. -->
<script type="module">
  import Kit from './kit.js';   // node tools/dev.js bundle dice sight space net-trust --out web/kit.js --types
</script>
```

| Job | Command |
|---|---|
| See what a selection loads, in order | `node tools/dev.js order dice` (prints core, rng, dice) |
| Write a selection as one script | `node tools/dev.js bundle <name...> --out <file>` (`make bundle`) |
| Write its type declarations beside it | add `--types`: `<file>.js` gets `<file>.d.ts` |
| See which third-party scripts a page loads before a selection, in order | `node tools/dev.js libraries ui/button` (one path per line; nothing for a selection that reads none) |
| Check the graph | `node tools/dev.js modules` (`make modules`) |
| Test all of the above, in Node and in a page | `bun tools/test-modules.js` |

Two selections loaded side by side are separate kits and do not see each other. Every file under `kit/` declares
itself, so any of them can be selected, alone or as something another file needs.

### With and without a page

`bundle` writes one script for both, and `load` runs that same script in this process, so the two promise the same:

| Where the script runs | `window`, as the kit's files see it | Files that run |
|---|---|---|
| A page loaded it (its global object has a `document`) | the page's own: listeners go on it, and libraries, sizes and settings are read from it | every file of the selection |
| No page: Node, a worker | an object holding only the component libraries the selection reads, taken from this process's global object (where a test puts them) | every file except those that cannot load without a page (`@page`, see *Declaring a file*) and the files that need one. The names they define are absent: `load(['dice', 'shell'])` has `Kit.dice` and no `Kit.shell` |

So one selection serves a project's page and its tests: `import Kit from './kit.js'` works in both, and a test
has every name that needs no page. The script's opening lines name the files that wait for a page. The
declarations (`kit.d.ts`) describe the selection as a page runs it, so they list those names either way.

Nothing is written to the page, in a page or out of one. `Kit` is a variable of the script: `core.js` creates
it on a `window` of that file's own, the one file that does not see the page's. `Kit.isDevelopment()` therefore
reads no page, and is false in a bundle wherever it is served.

The page's `window` is also where a file finds a third-party library, so a page loads those scripts before
this one: `libraries(kit, names)` names them for the same selection, in order (see *Libraries a page loads
first*). Where there is no page, a Node test puts the same globals on its global object (`globalThis`) before it
loads a selection or imports a bundle; the bundle copies only the library globals the selection declares into its
`window`, and nothing else from the process.

### Libraries a page loads first

Some kit files read a third-party library off the page as they load: `ui/core`, which every component rests on,
reads Preact, its hooks, htm and signals. Each such file says so in its opening comment (`@libraries`, see
*Declaring a file*), and [`libraries.json`](libraries.json) has one row for each script the kit ships: the
global it defines, its path, and the globals it needs loaded before it. `libraries(kit, names)` puts the two
together for a selection, so nobody keeps a list of scripts by hand:

```js
const { readKit, libraries } = require('clikit');
libraries(readKit(), ['ui/button']);
// [ { global: 'preact',            file: 'vendor/ui/preact.umd.min.js' },
//   { global: 'preactHooks',       file: 'vendor/ui/hooks.umd.js' },
//   { global: 'htm',               file: 'vendor/ui/htm.umd.js' },
//   { global: 'preactSignalsCore', file: 'vendor/ui/signals-core.min.js' },
//   { global: 'preactSignals',     file: 'vendor/ui/signals.min.js' } ]
```

The rows come lowest first: each script after the scripts it needs, in the order the selection's files load, each
once. `file` is a path from the folder that holds `kit/` (the package root: `path.join(kit.directory, '..', file)`),
to copy or serve; a page loads each as a classic `<script>`, in that order, before the kit files that read them.
`global` is the name the script defines on `window`, to test that it loaded. A selection that reads no library
gives an empty list. In a Node test, load each script so it defines the same `global` on `globalThis`, before
loading the selection or importing its bundle.

The table lists the libraries the kit ships to an importer, which today are those of the components. `THREE` and
`CANNON`, which the 3D and physics files read, are not rows of it: a page that selects those files loads them itself,
as `index.html` does (see "Third-party libraries" in `../DECISIONS.md`).

### Types for a bundle

The declarations are generated from the docstrings, which stay the one home of each signature. With `kit.d.ts`
beside `kit.js`, a project's type checker (`tsc` with `checkJs`) holds its calls to the kit: `Kit` has exactly
the names the selection defines, a name with a docstring has that docstring's signature, and a name outside the
selection is an error. Every `@typedef` of a kit file is exported as `Types.<file>.<Name>`:

```js
/** @typedef {import('../vendor/kit.js').Types.dice.RollResult} RollResult */
```

Generating needs the `typescript` package, which translates docstring types; `declarations` takes it as an
argument and `bundle --types` uses the one installed here (or the folder named in `CLIKIT_TYPESCRIPT`). Limits:
a name the kit defines without a docstring, or as a value with no `@type`, is `any`; a docstring that names a
type no `@typedef` in its file declares is as wrong in the declarations as it is in the file.

### Checking an importer's own layers

A project built on the kit is the next layer up and keeps its own layer order: which folder is a layer, what a
layer's interface file is and which loads a test may make are its rules, not the kit's. What the kit gives it is
the reading: `importsOf(text)` lists every import of an ES module (`static`, `reexport`, `dynamic`, and `type`
for a docstring's `import('...')`) with its line, and every load that leaves no path to read (`require`, `eval`,
a computed `import(...)`, `import.meta`) by form, so the project's check is a rule over that list. `checkKit` is
the kit's own check: it reads classic scripts that add to a global `Kit` and is not meant for ES modules.

## Declaring a file

A file says where it sits and what it uses in its opening comment. Names are paths under `kit/` without `.js`.

| Tag | Says |
|---|---|
| `@layer models` | the layer the file belongs to. The layers, lowest first, and which of them run without a browser are in [`layers.json`](layers.json) |
| `@needs core rng` | the kit files it uses directly. They are loaded before it |
| `@optional theme` | files it uses only when the page happens to have loaded them, and works without. They are never loaded on its behalf and may sit in any layer |
| `@page listens on window as it loads` | the file cannot load without a page: reached where there is none, it throws or defines nothing. The words after the tag say what it reads. A script made from a selection runs it, and every file that needs it, only where a page loaded the script (see *With and without a page*). Only a file in a layer that needs a browser may say so |
| `@libraries preact htm` | the third-party libraries its own code reads off the page, each by the global name its script defines. [`libraries.json`](libraries.json) says which script that is and what that script needs first, so a file never declares a library only another library reads |

A reach is optional only when the file works without it: its guard runs where the name is used
(`Kit.theme ? ... : null` inside a function). A guard that ends the file as it loads (`if (!Kit.ui) return;` at
its top) is a need, because without that file this one defines nothing. When a selection holds both a file and
one of its optional files, the optional file is loaded first, unless it rests on the file that uses it.

Most files of the browser layers define their names without touching the page and reach it only when called, so
they load anywhere and need no `@page`. `tools/test-modules.js` loads every kit file where there is no page: one
that throws or warns there must declare `@page`, or stop reading the page as it loads.

### A name many files add to

`Kit.body`, `Kit.ui`, `Kit.figure`, `Kit.creator`, `Kit.look`, `Kit.net` and others are each built by several files:
one creates the name (`Kit.ui = ...`) or every one creates it when absent
(`Kit.body = Object.assign(Kit.body || {}, { ... })`), and the rest add members
(`Object.assign(Kit.ui, { Meter })`, `Kit.look.view = ...`). No one file owns such a name, so the check resolves a
use by what it names:

| The code uses | It rests on |
|---|---|
| a member: `Kit.ui.Meter`, `const { Meter } = Kit.ui` | the file that adds that member (`ui/meter`), whichever file created the name |
| the name itself: a guard (`!Kit.ui`), a call (`Kit.ui(ctx)`), adding to it (`Object.assign(Kit.ui, ...)`, `Kit.ui.h = ...`) | any declared need that defines a part of it. That need either creates the name or itself rests on a file that does, so the name exists by the time this file loads |
| a member no file adds by name (`Kit.curve.of`: `kit/model.js` assigns `Kit.curve` a value built elsewhere in the file) | the name itself, as in the row above |

When no declared need defines any part of the name, the check reports `undeclared-use` and lists every file that
does, naming the one that creates it. A file's own definition satisfies its own use of the name, with one
exception: a file that takes hold of a name and then replaces it (`kit/dev.js` wraps `Kit.ui`) rests on the file
that made what it wraps. For `unused-need`, a use of the name itself counts toward the declared file that creates
the name; a file that only adds members is used when the code reads one of those members.

The check (`node tools/dev.js modules`) reads the code as well as the declaration and fails on:

| Rule | Meaning |
|---|---|
| `undeclared` | a kit file has no `@layer` in its opening comment, so nothing is known about it; the finding names the file and what to add |
| `unknown-layer` | the layer is not in `layers.json` |
| `unknown-need` | a need names no file, or a file that has not declared itself; or a library, declared under `@libraries` or needed by a row of `libraries.json`, that no row of that table defines |
| `reaches-upward` | a need lives in a higher layer than the file |
| `undeclared-use` | the code refers to a `Kit` name that no declared file defines (see *A name many files add to*); or it reads a library of `libraries.json` off the page that `@libraries` does not name |
| `unused-need` | a need, or an optional file, that defines nothing the code refers to; or a library declared under `@libraries` that the code never reads off the page |
| `needs-browser` | a file in a layer that runs without a browser reads a browser-only global (`document`, `navigator`, `requestAnimationFrame`, `THREE`, `CANNON`), or declares `@page`. A parameter of that name (of an arrow, a function or a method written in shorthand), or a property of something else (`entry.document`), is not the global |
| `indirect-use` | the code reaches the kit by a spelling the check cannot follow to a name, or by one a bundle cannot serve |
| `circle` | files need each other in a circle, or the rows of `libraries.json` do |

A file may need a file in its own layer or a lower one. When the check says a file reaches upward, move what it
uses down a layer or have the caller pass it in; `Kit.sight` takes the board as an argument, so it needs no board file.

The check learns what a file uses from how the code spells it, so only spellings it can follow are allowed:

| Spelling | The check |
|---|---|
| `Kit.name`, `Kit.name.member`, also inside a template literal's `${ ... }` | counts the use |
| `const { member } = Kit.name` (plain names, renames and simple defaults) | counts each member taken |
| `const { name } = Kit`, `const { name: local } = Kit` | counts a use of `Kit.name` itself, held under the local name. When several files define parts of the name, reading a member through the local name (`local.member`) is refused (`indirect-use`) |
| `Kit.name = ...`, `Object.assign(Kit, { name })`, `Object.defineProperty(Kit, 'name', ...)` | counts the definition of the name |
| `Kit.name = { member }`, `Kit.name = Object.assign(Kit.name \|\| {}, { member })`, `Object.assign(Kit.name, { member })`, `Kit.name.member = ...`, `Object.defineProperty(Kit.name, 'member', ...)` | counts the definition of each member (the top-level keys of the object literal); the last three also count a use of `Kit.name`, which has to exist |
| `Object.assign(Kit.name, extras)` (members copied from anything but an object literal) | refuses (`indirect-use`): write the members out |
| `!Kit.name`, `Kit.name && ...`, `if (Kit.name)`, `typeof Kit.name`, `Kit.name(...)` | counts a use of `Kit.name` itself |
| `Kit[...]`, `Kit?.name`, `'Kit'` as a string, `Kit` stored under another name or passed along, a pattern with `...rest` or nesting | refuses (`indirect-use`): write `Kit.name` |
| `window[...]` (also `globalThis`, `self`), `eval`, `Function(...)` | refuses (`indirect-use`): write the name, or the code, out |
| `window.Kit.name` (also `globalThis`, `self`) | counts the use and refuses the spelling (`indirect-use`): only a page's own script tags leave `Kit` on the global object, and a bundle keeps it to itself. Write `Kit.name` |
| `window.preact` (also `globalThis`, `self`), `const { preact } = window`, and `preact` alone, for a global `libraries.json` lists | counts a read of that library. The name alone is the file's own, and no read, when the file binds it: `const preact = ...`, a parameter, a pattern that takes it from anything but the global object. A key (`{ preact: value }`) and a property of something else (`options.preact`) read nothing |
| a whole `Kit.name` stored or passed along (`const ui = Kit.ui`) when several files define parts of it | refuses (`indirect-use`): write `Kit.name.member`, or `const { member } = Kit.name` |

## Script load order

A file may only use what is loaded before it, so `index.html` loads every kit file after the files it `@needs`
(see *Declaring a file*). `node tools/dev.js tags` (`make tags`) fails when a tag breaks that, and when the list
below differs from the page. `node tools/dev.js tags --fix` moves the kit tags into order and writes the list
from the page. The third-party libraries (CDN tags) load before all of it:

```
core  rng  model  meta  flow  lanes  scrub  span  blend  space  hash  music  place  place-pointer  puzzle
route  timer  loot  crowd  craft  net  net-trust  net-claude  dice  odds  tiling  sight  tabletop  input  fx
sfx  make  theme  ui  ui/logic  ui/core  ui/parts-logic  ui/scroll  ui/anchor-logic  ui/popover  ui/keycap
ui/icon  ui/chip  ui/button  ui/choice-row  ui/action-row  ui/section  ui/layout  ui/meter  ui/tabs
ui/collection  ui/form-logic  ui/field  ui/dialog  ui/notice  views  post  ballistics  loadout  physics
bodies  touch  pixel  dev  lineage  flags  columns  seeded  pack  palette  surface  region  rig  reach
dynamics  body-plan  body-parts  body-surface  body-recipe  body-edit  body-store  body-face  body-hair
body-samples  body-wardrobe  body-debug  body-gallery  look-settings  look-toon  look-ink  figure-shapes
figure-detail  look-view  look-panel  look-show  figure-layout  sculpt  drape  sculpt-relief  figure-sculpt
figure  figure-show  motion  gait  swim  act  act-moves  act-sport  act-life  gait-gallery  body-sheet
body-portrait  body-proof  creator-rows  creator-session  creator-slots  creator-camera  creator-icons
creator-perform  creator-controls  creator-stage  creator-panels  creator-theme  creator-engine  creator
flight  slingshot  netting  seat  pixel-grid  paint  paint-mesh  stadium  ui/disclosure  board-camera
board-geometry  board-gestures  walk  board-picture  board-draw  board-sample  ui/board  ui/board-tools
board-show  area  doors  light  viewer-view  map-make  ui/plan-logic  ui/plan  ui/grid-logic  ui/grid-view
ui/palette-logic  ui/tile-palette  plan-show  walk-show  area-show  map-make-show  viewer-show  ui/inline-form
ui/measure  ui/rows  ui/anchored  ui/context-menu  ui/bubble  ui/window-logic  ui/bottom-sheet  ui/window
creator-part  ui/pick-logic  ui/reading-list  ui/step-rail
games/*.js
ui/gallery
games/*.js
shell  ui/menu
```

Names are paths under `kit/` without `.js`; `games/*.js` stands for the game tags at that place. Where a kit
file sits among the games is not something a file declares: `shell` builds the menu, as it loads, from the games
and screens registered before it. So `--fix` reorders kit tags only among the kit tags they stand with, never
past a game, and a tag that belongs on the other side of a game is moved by hand and then checked by `tags`.

## What a game gets

`Kit.register({ id, name, tagline, hook, color, order, theme, create(ctx) })`, where `create`
returns `{ update(dt, t), dispose?(), render?(renderer, ctx) }` (a game that returns `render` draws its own
frame and bypasses the post chain; `Kit.look.view` needs that to put exact palette colours on screen). `ctx` carries `scene`, `camera`, `size`, `input`, `fx`,
`sfx`, `ui`, `make`, `post`, `save`, `theme`, `math`, `fmt`, game-time `after` / `every` / `tween`,
`ortho()`, `distanceForWidth()`, `restart()` and `exit()`. `tools/example-game.js` uses all of it.

## Adding a module

1. Decide the layer. A new file knows nothing about the layers above it.
2. Create `kit/<name>.js` as an IIFE that adds to `Kit`. Open it with a header that says what it
   owns and what it does not, then `@layer` and `@needs` (see *Declaring a file*). Tunables are named
   constants at the top.
3. Every shared function gets JSDoc: purpose, `@param` / `@returns` with types and units,
   `@example` where the call shape is not obvious, `@complexity` when the cost grows with
   entities, cells, rows or messages, and a `@typedef` for each row or option shape.
4. Validate at the entry: throw an `Error` that names the function, the cause and the fix.
5. Run `node tools/dev.js tags --fix`. It adds the file's `<script src="kit/<name>.js">` tag to `index.html`,
   moves kit tags until each loads after everything it `@needs`, and rewrites the list in *Script load order*.
   A tag that belongs after a game is moved there by hand; `node tools/dev.js tags` checks the result either way.
6. Pure module: load it in `tools/test-kit.js`
   (`vm.runInContext(fs.readFileSync(...), sandbox, { filename })`) and add `test('name', () => { ... })`
   cases for the edges (empty input, zero length, limits), not only the happy path. Objects from
   the sandbox are from another realm: compare with `JSON.stringify` or field by field.
7. Run `make test` (or `node tools/test-kit.js`) and `node tools/dev.js modules`, then
   `node tools/smoke.js menu` and the smoke of any game the change could touch.
8. Add a line to this page, and to `../DECISIONS.md` if you chose between real alternatives.

## Changing an existing module

Other agents edit these files at the same time. Re-read the region just before you edit, add
rather than rewrite, keep every public name, signature and default, and never reformat lines you
did not write.

Helpers worth knowing before you write your own: `Kit.math.wrap`, `Kit.math.randomTools(random)`,
`Kit.persist.load` / `tracker` (saved state plus a change event), `Kit.stats.normalize` /
`mapSpec`, `Kit.slotRing` (a per-frame pass over only the slots in use), `Kit.line.measured`
(O(log n) lookups along a fixed line) and `Kit.ui.h` (make an element).
