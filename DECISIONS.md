# Decisions

Short records of choices that had real alternatives. One entry per decision: the options, what each costs and buys
(including time and space complexity where it matters), what we chose and what would make us revisit it.
Add an entry whenever you pick a library, data structure, algorithm or architecture over another. Five to ten lines is enough.

## Tool runtime: Bun

- **Options.** Node 22 (already installed; slowest start; no built-in bundler). Bun 1.4 (installed; starts faster; runs
  our Node scripts and Playwright unchanged; built-in test runner, bundler and TypeScript). Deno (not installed; would
  need import rewrites for Playwright).
- **Chosen.** Bun, with Node as an automatic fallback in the Makefile so nothing depends on Bun-only APIs yet.
- **Evidence.** `bun tools/test-kit.js` and `bun tools/smoke.js menu` both pass. Speed has not been measured fairly:
  the only timing was taken while a dozen agents shared four cores.
- **Revisit if.** A Playwright or cannon.js behaviour differs under Bun, or a fair benchmark shows no gain.

## Task entry point: Make

- **Options.** Makefile (on every machine, declarative targets, `make help`). package.json scripts (needs a package
  manager call per job, no dependency graph). A task runner such as just (cleaner syntax, but one more install).
- **Chosen.** A thin Makefile whose targets call small scripts in `tools/`; logic lives in the scripts, not in Make.
- **Revisit if.** Targets start needing real dependency tracking or Windows support.

## Publishing: from a frozen, verified copy

- **Options.** Publish the live tree (simple; but agents edit it constantly, so it is broken at random instants).
  Lock the tree while publishing (stalls a dozen agents). Snapshot, verify the snapshot, publish that (a copy costs
  O(total file size), a few megabytes).
- **Chosen.** Snapshot (`make release`): a game that fails in the copy is left out instead of blocking the rest.

## Multiplayer transport: an interface, with the hosted room and database behind it

- **Options.** WebRTC peer-to-peer (lowest latency; blocked on the hosted page; still needs signalling and relay
  servers). WebSocket server (needs hosting; blocked on the hosted page). The platform's live room plus shared
  database (available now; 4 KiB messages, about 40 a second, may drop).
- **Chosen.** `Kit.net.session(transport)`: per-key last-writer-wins state, O(1) per write and O(keys) memory, with
  the platform transport first and loopback for tests. WebRTC can be added as another transport without touching games.

## Crowd pathing and neighbour queries: one flow field and a spatial hash (`kit/crowd.js`)

- **Pathing options.** A search per walker (`grid.path`, breadth-first: O(cells) each, so O(n x cells) whenever the
  target moves; simple, exact per walker). A* per walker (same worst case, more code). One flow field from the
  target (`Kit.crowd.flow`: O(cells) time and space per target cell change, then O(1) per walker per frame; every
  walker shares it, but all walkers must want the same goal set).
- **Chosen.** The flow field: Soulwake's zombies all want the hero, and it is rebuilt only when the hero changes cell
  (529 cells, a few times a second). Walkers that ignore walls (the wraith) skip it.
- **Neighbour options.** All pairs (O(n squared), no memory, fine under about 30). A uniform spatial hash
  (`Kit.crowd.buckets`: O(n) fill and O(n) expected for a pass of neighbourhood queries, O(n) memory, degrades to
  O(n squared) if everything shares a bucket). A quadtree (handles uneven crowds, more code and pointer chasing).
- **Chosen.** The hash, refilled once per frame, with the bucket twice the largest body radius so touching bodies
  are at most one bucket apart. Not measured against all-pairs: at Soulwake's cap of about 22 zombies both are far
  under a millisecond, so this is cost by construction, not a measured win.
- **Revisit if.** Walkers need different goals (then one field per goal set), or crowds become dense enough to pile
  into one bucket.

## Soulwake's rules live in a pure simulation shared by the game and its pacing bots

- **Options.** Rules inside the game's closure (least code; only testable through a browser at a few frames per
  second). A pure simulation and a pure meta layer the page and node both load (`games/souls-sim.js`,
  `games/souls-meta.js`; costs an events list between simulation and presentation).
- **Chosen.** The pure split. A 30-run career per bot policy runs headless in seconds to minutes, so pacing and build
  variety are measured on the real rules instead of asserted (`scratch/souls/career.js`).
- **Revisit if.** A shared simulator lands in `tools/`; the bot loop in the scratch script should move onto it.

## Sky Stack: rules in a node-loadable file, tower as a ring buffer, slab kinds on a rhythm

- **Rules.** Options: keep them in the game's closure (one file; only testable through a browser at 5 to 15 fps), or
  split tables and pure rules into `games/stack-rules.js` that the page and node both load. Chosen: the split. The game
  and `scratch/stack/sim.js` call the same `settleDrop`, so five simulated hours for three bots run in under a second
  and the pacing numbers describe the real rules. Cost: one more script tag and a destructuring block.
- **Tower storage.** Options: a mesh per floor (O(floors) draw calls and memory, unbounded), merging old floors into
  one geometry (O(floors) rebuild on every bake), or a fixed `InstancedMesh` used as a ring buffer. Chosen: the ring:
  O(1) per landed floor, O(ring size) memory, one draw call; the pedestal rises under the lowest floor still shown.
  Revisit if a mode ever needs to show more than 160 floors at once.
- **Slab kinds.** Options: a weighted random roll (`Kit.spawnTable`), or a fixed rhythm per kind ("every 6th floor").
  Chosen: the rhythm. It is learnable, lets blueprints change it with one modifier (`glassEvery`, `broadEvery`), and
  keeps scripted playtests and simulations repeatable. Revisit if the rhythm feels mechanical in play.
- **Milestones.** `Kit.goals` was replaced by a pure lookup (`milestoneAt`): a milestone is a fact about a floor
  index, not progress that needs tracking, and the simulation needs it without a stateful model.

## Neon Run: banking the combo is a place on the road, not a button

- **Options.** Tap to bank (one input, always available; but tap is already "jump" for a first-time player, and a
  bank that is always available is never a hard choice). Bank automatically at every gate (no input; no decision at
  all). A bank pad in one lane under each gate (the choice is spatial and arrives on a rhythm; it interacts with the
  patterns, since the pad lane may be the awkward one; an accidental bank is possible).
- **Chosen.** The pad. O(1) per frame (only the nearest pad is checked); lane picked at spawn in O(obstacles) so it
  never sits behind a block.
- **Revisit if.** Players bank by accident often enough to resent it (then make the pad narrower or require a slide).

## Neon Run: pure rules exposed on the registration, not scraped from the source

- **Options.** Append an export line to the game source inside the test (no change to the game; breaks on any edit to
  the file's last line). A `rules` field on the `Kit.register` definition (one line in the game; any headless tool
  reads `Kit.games.find(...).rules`). A separate rules file per game (cleanest boundary; one more script tag).
- **Chosen.** The `rules` field: `scratch/runner/pacing.js` loads the pure kit files plus the game in a vm and drives
  exactly the functions the game runs. Revisit if a shared simulator in `tools/` wants a fixed interface.

## Kit hot paths: where the steward changed the shape of an algorithm

Numbers are from `node scratch/steward/bench.js` (before = the refactored kit just before this pass) on the shared
machine at load 20 to 40, so only the ratios mean anything.

- **`Kit.stats.get`.** Options: walk every modifier source on each read (O(sources) per read, nothing to keep in
  step); cache the final value per stat (O(1), but a game that writes `stats.base.x` directly would read a stale
  value); cache only the summed adds and multiplied muls per stat, dropped on `mod()` / `clear()` (O(1) amortised,
  O(stats) memory, `base` writes still show). Chosen: the last. 1e6 reads with 12 sources: 255 ms -> 54 ms.
  Cost: a spec object edited in place after `mod()` is no longer picked up; call `mod()` again. Revisit if a game
  needs that.
- **`Kit.net` outbox.** Options: array with `findIndex` + `splice` to coalesce and `shift` to drain (O(queued) per
  write and per send); a `Map` keyed by state key, which is also an insertion-ordered queue (O(1) for both).
  Chosen: the Map. 20000 throttled writes over 2000 keys: 205 ms -> 139 ms. Same order on the wire (tested).
- **`Kit.line` lookups.** Options: `line.at` re-measures the line each call (O(n)); cache the length in a WeakMap
  keyed by the points array (invisible, but silently wrong when a drawn line is still growing or its points move);
  an explicit `Kit.line.measured(points)` with running lengths and a binary search (O(n) once, O(log n) per lookup,
  and the caller decides when to re-measure). Chosen: explicit. `resample` uses it: 2000 points, 5143 ms -> 62 ms.
  `line.at` itself is unchanged in cost.
- **`Kit.grid.path` / `flood`.** The search no longer builds neighbour lists (three arrays and up to eight objects
  per cell in the refactor); it walks direction offsets as numbers and reverses the route once instead of
  unshifting. Predecessors stay in a `Map` rather than a typed array of w * h, so a small flood on a large board
  does not pay for the whole board. 200 paths across 40 x 40: 978 ms -> 473 ms.
- **`fx` particles.** Options: scan all 900 slots every frame; keep a list of live indices (allocation and removal
  cost); `Kit.slotRing`, which hands slots out in a circle and tracks the window from the oldest live slot to the
  newest (O(window), no allocation). Chosen: the ring, as a tested primitive in core.js. Not benchmarked in a
  browser; the saving is the slots not visited (all 900 when nothing is in flight).
- **`Kit.path` out parameter.** Paths take an optional point to write into, so a per-frame sampler allocates
  nothing. It did not make sampling faster in the benchmark (trigonometry dominates; 3.0 s vs 2.2 to 2.8 s per 1e6
  samples, within noise); the gain is less garbage, which was not measured. Kept because it is optional and free.

## Touch-skill models: pure reducers in a new kit file (`kit/touch.js`)

- **Options.** (a) Keep the trace meter, lasso and gauges inside the cozy game (least work; nothing reusable, nothing
  testable without a browser). (b) Add them to `kit/space.js` beside `Kit.line` (one file fewer; but that file was
  being refactored by the steward and holds geometry, not rules). (c) A new pure file `kit/touch.js`.
- **Chosen.** (c). `trace` is a reducer over plain state (`step(state, dt, pointer) -> state`, O(1) per step, one small
  object allocated per frame) rather than a stateful object, so a fight can be simulated headlessly: the cozy fairness
  and pacing scripts play thousands of fights through the same code the game runs. `stroke` and `walker` hold state
  because they wrap a growing list and a position that views read every frame.
- **Revisit if.** A game needs many simultaneous traces per frame (then reuse one state object instead of allocating).

## Cozy town projects: rows of the same `Kit.upgrades` model as the shop

- **Options.** A separate table plus `Kit.profile.unlock` ids checked by hand at every gate, or project rows inside the
  shop's `Kit.upgrades` model (granted on delivery, never bought) so tackle and seed rows gate on them with `requires`.
- **Chosen.** The second: one source of truth for "what is open", `ui.shop` shows Locked without extra code, and a
  project's `mods` reach `Kit.stats` for free. `Kit.profile` keeps what is truly lifetime: the achievements.
- **Revisit if.** Projects need costs in several currencies (then `wallet.spendAll`) or stop being a straight line.

## Tabletop visibility: symmetric shadowcasting on wall cells

- **Options.** Ray casting to every cell in range (simple; O(r^3) cell visits per eye; asymmetric, so A can see B
  while B cannot see A). Recursive shadowcasting (O(r^2); fast; also asymmetric and shows artefacts beside pillars).
  Symmetric shadowcasting (O(r^2) per eye, independent of board size; if A sees B then B sees A, which players can
  reason about). Visibility polygons over wall segments (smooth edges; needs edge walls, polygon clipping and a
  mask renderer; overkill for a cell grid).
- **Chosen.** Symmetric shadowcasting in `Kit.sight.fov` (kit/sight.js), walls as whole cells, a union mask per
  viewer. About 200 cell visits for sight 8; recomputed only when a token, door or map key of the scene changes.
  Tested for symmetry on a random cave.
- **Revisit if.** Maps need thin walls between cells or per-piece light sources with colour and falloff.

## Tabletop sync: per-key last-writer-wins, authority proven by where a message travels

- **Options.** One host owns the state and relays (simple rules; needs a host online; the platform has no private
  channel to one peer). Operation log with CRDT merges (handles concurrent edits of one value; far more code and
  bytes than 4 KiB messages allow). Per-key last-writer-wins with every screen validating every change (O(1) per
  write, O(keys) memory; concurrent edits of the same key lose one; needs keys cut small).
- **Chosen.** Per-key LWW on `Kit.net.session`, keys cut so that concurrent writers rarely share one (a token, a
  sheet, one map row, one ink chunk). Authority is not claimed in messages: game masters send on an admin-only room
  topic and write an admin-only database path, players write only their own `{self}` subtree, so every screen can
  check "who may change what" (`Kit.tabletop.rulesFor`) against a sender the platform vouches for, live or stored.
  Version counters above "now plus five minutes" are refused, which bounds the one known LWW attack.
- **Costs accepted.** Everything is delivered to everyone, so fog and hidden tokens are client-side courtesy, not
  secrecy. A game master and a player writing the same key leave two stored copies (the newer wins).
- **Revisit if.** The platform offers per-recipient delivery (true secrets) or server-side checks.

## Tabletop dice: seeded rolls announced as notation plus seed; physics for feel only

- **Options.** Send the result (smallest code; a total can be forged independently of the dice shown). Physical dice
  whose resting face is the result (feels best; physics is not deterministic across devices, so screens would
  disagree). Commit-reveal between peers (stops a roller choosing a seed; needs a second round trip and an online
  counterparty). Notation plus seed, re-rolled by every screen with `Kit.dice` and `Kit.rng` (one small message;
  dice and total always agree on every screen; the roller still picks the seed).
- **Chosen.** Notation plus seed; dice are thrown with `Kit.physics` purely as animation and then labelled with the
  seeded faces. O(dice) per roll, capped by `Kit.dice.LIMITS`.
- **Revisit if.** Tables want protection against a player hunting for a lucky seed: add commit-reveal with the GM.

## Prism Garden: proving and forging beds (kit/puzzle.js, games/prism-model.js)

- **Solver.** Options: breadth-first search over every legal move (simple, exact; a shelf bed has ~40 moves per
  position and explodes); A* or IDA* with a heuristic (fewer states, but an admissible heuristic for light routing is
  not obvious and a wrong one silently breaks "par is the minimum"); breadth-first over a pruned move list (exact as
  long as the pruning is sound). **Chosen:** `Kit.search.shortest` (BFS, O(states x moves)) with the game supplying only
  moves that touch lit cells. The pruning is argued in the code and cross-checked against the unpruned list by
  `scratch/prism/solve.js` on every campaign bed (night-garden: 108 states instead of 908). Revisit if a bed needs a
  piece set down in the dark on purpose.
- **Search state.** Options: one grid per position (uniform, but building a Kit.grid per child cost most of the time);
  fixed board + short list of loose pieces, grid assembled only for explored positions. **Chosen:** the list. `scratch/prism/bench.js`
  read about 1200 us per explored state before and 650 after, but under a load average of 35 the same run varies
  several-fold, so treat the gain as unproven; the profile's top entries afterwards are
  `Kit.grid.find` and grid construction, which allocate an object per cell.
- **Forged beds.** Options: random board then keep the solvable ones (most random boards are unsolvable or trivial);
  hand-written only (ends after 14 beds); build a solved layout, scramble it, then let the solver find the true minimum
  and rate it. **Chosen:** solution-first forge behind `Kit.search.generate`: every bed has a solution by construction
  and is still proven; a proposal whose scramble is smaller than the tier's minimum is dropped before any search.
- **Sunstones and gates.** Options: general fixed-point (gates that also close can oscillate); "lit sunstones open all
  gates" evaluated in two passes. **Chosen:** two passes. Opening a gate only lets light travel further, so the result
  of the second pass is stable. Revisit if a rule is added where light can remove light.

## UI components: Preact + htm + signals on native HTML (confirmed by spike; implemented in `kit/ui/`)

- **Problem.** The HUD was hand-built DOM with a hyperscript helper: no component library, no proper scroll pane,
  state pushed into elements by hand. The menu was reported not to scroll on a phone and nobody could say why.
- **Options, and what the spike found** (`scratch/ui/spike.js`: a 12-stat HUD, every value set each frame, two of
  them changing; headless Chromium on the loaded shared machine, so compare the ratios, not the absolutes).

  | Option | Cost per frame | Weight (gzip) | Hosted page | Theming and today's calls |
  |---|---|---|---|---|
  | Hand-built DOM (`ui.h`, what we had) | 67 us (reads `textContent` back to compare) | 0 | fine | fine, but every view re-implements updating, focus and scrolling |
  | Preact + htm + signals | 3.4 us (a signal writes one text node) | 9.9 KB in five UMD files | all five are classic scripts on cdnjs / jsDelivr, no eval | plain light DOM: tokens and scoped game CSS reach it |
  | Preact, re-render each frame (no signals) | 185 us | 6.3 KB | same | same |
  | Web Components (light-DOM custom elements) | 17 us (attribute in, text out) | 0 | fine | shadow DOM would block `theme.css`; light DOM works but state plumbing and templating stay manual |
  | Lit | not measured | about 6 KB | **cannot load**: `lit@3` on npm is ES modules with bare imports, no classic-script build on the allowed hosts, and a module script would run after `kit/shell.js` | - |
  | React, Vue; Svelte, Solid | not measured | far larger; or compile-only | need a build step the loose-file page does not have | - |

- **Decision.** Preact 10.24.3 + htm 3.1.1 + @preact/signals 1.3.0 for composition and state; native elements for
  behaviour (overflow scrolling with `overscroll-behavior` and scroll snap, `<dialog>` with `showModal()`, the
  popover API, native inputs, container queries). A component is a function from props to an `html` template; any
  prop may be a signal; `Kit.ui.bind(model, select)` turns a Kit model into one.
- **What it costs.** Five script tags (and vendor copies plus URL swaps in `tools/smoke.js` and
  `tools/dev/browser.js`); the page now depends on a CDN for its menu, so `kit/ui/core.js` degrades: without the
  libraries it warns once and the shell-built menu and the whole legacy HUD still work.
- **JSX later.** htm templates and JSX both compile to the same `h(Component, props, children)` calls, so
  `bun build --jsx-factory=h` can be offered for component files without touching a component that exists.
- **Today's `ctx.ui.*` calls are kept as they are, not re-rendered through Preact.** Their markup is a contract
  (ten game themes style `.stat`, `.action`, `#modal .modal-card`, `.sheet-body`; `theme.components` hands live
  elements to games; tools read `#stats > *`), and mounting each through its own Preact root would have added a
  wrapper element between `#stats` and `.stat`. So `kit/ui.js` is the compatibility layer: same calls and markup,
  with the modal host now a native `<dialog>`, `ui.panel`'s body the kit's scroll pane, `stat.set` comparing against
  a cached string (the spike's 67 us), and `ui.mount` / `ui.dialog` / `ui.html` opening the library to games.
- **Revisit if.** The hosted page blocks one of the five files (then inline them: 23 KB raw), or a game needs
  hundreds of bound values per frame (measure before assuming).

## The menu "would not scroll on a phone": not reproduced; the first reproduction was the instrument

- **What was claimed.** In an emulated iPhone the menu (1175px of content in 664px, `overflow-y: auto`) ignored a
  finger. Two mitigations shipped unverified: the menu scrolled as the document, and phones got two compact columns.
- **What a trusted test shows.** `tools/touch-scroll.js` sends a real touch sequence (CDP `Input.dispatchTouchEvent`)
  and first proves itself on four control pages (`--self-test`: an `overflow: auto` box scrolls 279px; `overflow:
  hidden`, `touch-action: none` and a `preventDefault` on touchmove each move 0px). Run against the layout as it
  was when the failure was reported (`scratch/ui/root-cause.js`, iPhone 13 emulation), the menu **scrolled 225px
  under a 240px drag**, and did so in every variant tried: the host's safe-area shell, with and without the WebGL
  canvas, backdrop filters, `touch-action`, `overscroll-behavior`. The earlier "repro" was its swipe simulation
  (`Input.synthesizeScrollGesture`) failing, not the page.
- **So the cause on the owner's phone is still unknown**, and cannot be found from this machine: it is specific to a
  real device or to the host's frame (the leading suspects are a WebKit quirk with a `position: fixed` flex
  container that is itself the scroller, and the cost of twelve `backdrop-filter` cards over a live WebGL canvas).
- **What was done instead of guessing.** The mitigations are gone (document scrolling broke the one-screen layout
  and used `100vh`, which ignores the host's safe-area padding; the compact cards hid every tagline). The menu list
  is now the kit's `ScrollPane`: a plain block scroller inside a fixed-height column, no blur inside it, nothing
  listening to touch events, `overscroll-behavior: contain`. `bun tools/smoke.js menu` drags it with a finger on
  every run, and the component gallery shows a live "Scrolled Npx" readout so one look on the real phone settles it.
- **Revisit if.** The owner's phone still cannot scroll the menu: open Components from the menu footer and report
  whether the readout moves; that separates "no pane scrolls on this device" from "the menu's frame is at fault".

## Marble Works: wiring parts by placement

- **Options.** Drawn wires between parts (explicit, but a second gesture and a wire editor on a phone). Colour
  channels chosen by tapping (compact, but every emitter and receiver needs another pose axis and the player must
  match colours). Proximity: an emitter drives every receiver within two cells (no UI at all; O(emitters x receivers)
  per layout change, at most 10 x 10).
- **Chosen.** Proximity. Placement is already the one verb of the game, and making it the wiring too means routing
  and logic compete for the same cells, which is where the decisions come from. Wires are drawn so the rule is visible.
- **Revisit if.** Players want two independent circuits side by side closer than two cells apart.

## Marble Works: contacts resolved per physics step, not per frame

- **Options.** Resolve part behaviours once per frame after `phys.step` (simplest; but a frame holds one step at
  60 fps and three at 20 fps, so a bumper kick lands up to two steps late and the marble goes elsewhere: the same
  contraption solved a board in node and failed it in a 9 fps browser). Resolve inside cannon's `postStep` event
  (same result at any frame rate; the hopper beat and spinner phase are counted in whole steps on the same clock).
- **Chosen.** `postStep`. `scratch/marble/prove.js` replays every recorded answer at 60 fps and at 20 fps and fails
  if they disagree. Cost: nothing measurable (the same work, moved).
- **Revisit if.** Kit.physics gains its own per-step hook; the game should then use that instead of reaching for the world.

## Marble Works: rules in their own headless file, proven by replay

- **Options.** One game file with a `lab` handle (what the first version did; tools had to load view code).
  Rules and simulation in `games/marble-rules.js` with no DOM or THREE, the view in `games/marble.js`.
- **Chosen.** The split. Boards and songs are content that can silently become unsolvable when a number changes, so
  each has a recorded answer in `scratch/marble/solutions.json` that `prove.js` replays through the real rules, with
  a control that must fail. Answers were found by seeded random search (`search.js`, about 50 ms a try under load);
  the two logic boards needed a hand-built family because random placement almost never wires two parts together.
- **Revisit if.** A shared simulator lands in tools/: `prove.js` and `curve.js` should move onto it.

## Open, for whoever picks them up (record the outcome here)

- Renderer: three.js 0.147 classic scripts (works on the hosted page today) vs current three.js as ES modules vs
  Babylon.js or PlayCanvas (more built in, heavier).
- Physics: cannon.js 0.6.2 (unmaintained; a mid-step removal bug is worked around in `kit/bodies.js`) vs cannon-es vs Rapier.

## Version control: Git, one worktree per piece of work

- **Need:** a dozen agents editing one directory broke each other's page loads and tests at random
  instants (reported by six agents), and there was no history to bisect or roll back.
- **Options:** (a) keep one shared tree plus frozen-copy releases: zero setup, but only protects
  publishing, not development; (b) a copy of the tree per agent with manual merging: isolation, no
  history, merges by hand; (c) Git with a branch and worktree per piece of work: isolation, history,
  three-way merges, cheap (a worktree shares the object store; this tree is about 5 MB tracked).
- **Chosen:** (c). `make worktree` / `make land` make it the easy path. Cost: conflicts in the few
  append-only shared files, handled by keeping those edits small.
- **Follow-up this enables:** one test file per module and script tags generated from the directory
  listing (`make tags FIX=1`) would remove most of the remaining conflicts.

## Swarm Arena: neighbour queries through `Kit.spatialHash`, although all-pairs is faster at its crowd size

- **Options.** All pairs per frame (separation, shots against enemies, blades, blasts: O(n squared) and O(shots x n),
  no memory, no code). `Kit.spatialHash` (kit/hash.js: O(n) to file, O(cells + k) per query, visitor-based so a
  query allocates nothing). `Kit.crowd.buckets` (kit/crowd.js, written by another agent at the same time: same
  idea, but `near` returns a new array per query and `fill` drops its buckets each frame). A dense grid over the
  bounded arena (typed arrays, no Map lookups; fastest, but fixed bounds and more code).
- **Measured** (`bun scratch/arena/simulate.js bench`, one separation pass, microseconds per frame, machine idle at
  load 1; a run under load 35 gave the same ordering): 110 bodies: all pairs 22, spatialHash 65, crowd.buckets 118.
  400 bodies: 157 / 169 / 375. 1600 bodies: 2768 / 1169 / 2495. So at the game's cap of 120 enemies the hash is
  about 45 microseconds a frame SLOWER than all pairs for separation; it breaks even a little past 400 bodies and
  wins 2.4x at 1600. A whole simulated frame (every system, about 100 enemies) costs about 135 microseconds in Bun.
  Shots against enemies and the other queries were not benchmarked separately.
- **Chosen.** The hash, because the owner asked for it, because seven different queries (separation, nearest
  target, shots, blades, pulse and nova, mines, dash ram) share one structure and one padding rule, and because the
  cost at today's cap is under half a percent of a 16 ms frame while the cap can now rise without a rewrite.
  It is not an optimisation at 120 bodies and must not be reported as one.
- **Revisit if.** The enemy cap stays at 120 and a phone profile shows simulation time matters: all pairs for
  separation alone would win back the 45 microseconds. Or if the cap rises past about 500: then the dense grid is
  the next brick.
- **Open: two spatial hashes in the kit.** `Kit.spatialHash` and `Kit.crowd.buckets` were written in parallel.
  Proposal for the kit steward: keep `Kit.spatialHash` as the primitive and make `Kit.crowd.buckets` a thin wrapper
  (`fill` = clear + insert, `near` = query into an array), so there is one implementation.

## Swarm Arena: build depth from four kit rules, not a bespoke system

- **Options.** A hand-written build system inside the game (slots, exclusions and evolutions as game code). Three
  small gates on `Kit.upgrades` rows (`slot` with `options.slots`, `excludes`, `requiresMax`) plus `Kit.synergy`
  for tag sets and `Kit.profile` for the long arc.
- **Chosen.** The kit gates: each is a few lines, off unless a row uses it, and any game with level-up picks gets
  weapon slots, either-or choices and evolutions by adding fields to rows. `offer`, `canBuy` and the shop adapters
  honour them without change.
- **Revisit if.** A game needs a slot that an upgrade frees again, or exclusions between groups rather than rows.

## Kit.body: one abstraction, split into generic subsystems

- **The abstraction.** A thing is a graph of typed sockets filled by parts, described by a small recipe
  `{ species, seed, overrides }`. Likeness (one recipe, many renderers), species (tables roll recipes) and
  performance (movement by capability) all read the same compiled plan.
- **Options for the shape of the code.** One `Kit.body` module that owns everything. Or small generic pieces
  with `Kit.body` as a thin composition (amendment 22).
- **Chosen.** The split. Generic, body-free: `Kit.lineage` (parent chain + ordered traits + owned limits),
  `Kit.flags` (bitmask requirements with named failures), `Kit.columns` (pooled struct-of-arrays store),
  `Kit.seeded` (counter-based hash), `Kit.pack` (bytes and share codes), `Kit.palette` (colour ramps),
  `Kit.rig` (forward kinematics over a parents array), `Kit.reach` (inverse kinematics), `Kit.dynamics`
  (spring and point chain). Body-specific: `body-plan`, `body-parts`, `body-recipe`, `body-edit`, `body-store`.
  Cost: 16 files and one more name to learn per piece; bought: each piece is testable and reusable alone
  (the store has no body in it, the IK has no plan in it).
- **Duplicates found, not merged.** `Kit.physics.layers` (kit/bodies.js) has its own name -> bit table and could be
  rebuilt on `Kit.flags`. `Kit.physics` has its own fixed-step accumulator (1/60 s, 4 steps) beside
  `Kit.dynamics.stepsDue` (1/120 s, 12 steps). `Kit.seeded.pick` reuses `Kit.math.randomTools`; nothing new there.
- **Revisit if.** A second consumer of `Kit.lineage` wants limits that clamp instead of reject: make it an option.

## Kit.body: parts are plans, and an assembled body is a plan

- **Options.** A separate prop system (attachments tracked beside the skeleton, drawn and posed by their own
  code). Or attaching compiles a NEW plan: host bones, then per filled socket a mount bone and the part's bones.
- **Chosen.** The second. Kinematics, dials, capabilities, the debug renderer and the bake cache need no special
  case for props; wings from a part give the wearer the `wings` capability because capabilities derive from bone
  roles; a dropped sword is `part.plan`. Cost: one extra bone per attached part (the mount, which keeps the host
  bone's stretch out of the part) and a recompile per distinct outfit (cached by the bakery: 7 outfits for 20
  recipes in the bench).
- **Revisit if.** Outfits change every frame (they do not in any game here): then attach by index ranges in place.

## Kit.body: transforms (what scale means)

- **Options.** (a) Translation, rotation and three-axis scale, all inherited: standard, but a rotated child of a
  non-uniformly scaled parent shears, and a pose no longer composes as rigid transforms. (b) A 4x3 matrix per
  bone: exact and general, 12 floats, and the shear is still there to look wrong. (c) Rigid transforms plus two
  scales: a three-axis `scale` that stretches a bone's own content (children's offsets, sockets, tail, girth) and
  is NOT inherited, and a one-number `uniform` that IS inherited.
- **Chosen.** (c). "Longer legs" is the first kind, "bigger head, hat included" is the second, nothing shears, the
  forward pass is about 60 multiplications a bone, and mass follows as rest mass x the three scale factors
  (twice the size, eight times the mass: tested). Cost: no inherited squash and stretch of a whole subtree.
- **Revisit if.** A renderer needs skinning matrices: derive them from position, rotation and scale per bone.

## Kit.body: limits reject variants and clamp individuals

- **Options.** Clamp everything out of range. Reject everything out of range. Reject authored data, clamp
  individuals.
- **Chosen.** The third. A variant whose dial range leaves its species' limit is a mistake in a table, caught at
  load with the node, the path and the owner of the limit (`Kit.lineage`). A recipe comes from a player, an old
  save or a slider drag: `resolve` clamps and snaps it, and `validate` still lists it as `out-of-range`.
- **Trait conflicts.** Two traits of one node writing the same socket throw (`exclusive: ['fills']`); everywhere
  else the later trait wins and the node's own `set` always wins. Making every path exclusive was the other
  option; it would forbid the useful case of two traits nudging the same dial.

## Kit.seeded: counter-based derivation, and how fields are named in saved data

- **Options for derivation.** A stream (`Kit.rng`): field n depends on fields 1..n-1, so adding a dial re-rolls
  everything after it. A hash of (seed, field name): each field stands alone.
- **Chosen.** The hash (FNV-1a of the name, MurmurHash3's finaliser to mix). Tested: adding a dial and a colour
  channel leaves every old field of 40 seeds x 4 species unchanged.
- **Options for field ids in the binary form.** Position in the species' field list (smallest; breaks on
  insert). An author-assigned number per field (stable; a chore, and a second source of truth). The 32-bit hash
  of the field's name (stable, free, 4 bytes per override).
- **Chosen.** The name hash for fields and parts (collisions are checked per species at load); an explicit
  `code` for species, because every recipe carries it, a varint keeps it to one byte, and a node without a code
  is how an archetype says it is abstract. A bare recipe is 6 bytes (8 characters as text); an override costs 5
  or 8. A nested socket the species never declared is spelt out by name.
- **Quantising.** A dial has 255 steps, so a value is one byte, `decode(encode(r))` equals `normalize(r)` exactly
  and equal looks hash equally. Cost: a dial resolves to 0.4% of its range.
- **The look hash** is a whole number below 2^53 from two 32-bit lanes: a Map key with no string or BigInt
  allocation. Not a security boundary.

## Kit.reach: chain solver

- **Options.** CCD (turn one joint at a time so the tip swings towards the target): works on rotations, so limits
  clamp naturally at every step, but each step needs the tip's new position, O(joints^2) a pass here, and it
  curls the tip first. FABRIK (drag joint positions to the target and back along the bone lengths): O(joints) a
  pass on positions alone, spreads the bend along the chain, has a closed form when the target is out of reach,
  and needs one extra O(joints) pass to turn positions into rotations. Jacobian methods: smoothest, heaviest.
- **Chosen.** FABRIK, with limits applied as rotations are written back (`Kit.reach.follow`). Measured in the
  tests: a five-link chain reaches 1 mm in under the 12-pass limit. Cost, stated in the docstring: limits are not
  part of the iteration, so a tightly limited chain stops short instead of finding another way round.
- **Two-bone limbs** are solved exactly (law of cosines, a bend hint, no iteration); in the bench, 500 bodies
  with every foot solved cost 1.8 ms a frame in node against 0.4 ms without.
- **Revisit if.** Spines need limits respected exactly: add a CCD pass after FABRIK for limited chains only.

## Kit.dynamics: a fixed clock

- **Options.** Integrate with the frame's dt (frame-rate dependent; another game here was bitten). The closed
  form of a critically damped spring (exact at any dt, but only for one spring with a constant target). A fixed
  step with an accumulator.
- **Chosen.** Fixed 120 Hz steps (semi-implicit Euler for the spring, Verlet with position-based length
  constraints for the chain), at most 12 a call. Tested: the same motion at 60 and 20 frames a second within
  2% (spring) and 8 cm on a 1 m chain. A spring too stiff for the step is refused when it is made.
- **Revisit if.** Hundreds of springs per frame show up in a profile: the closed form is the cheaper brick.

## Colour as palette ramps, shape as data

- **Chosen** (amendment 23). A colour channel names a palette; an individual stores the index of a ramp (shades
  dark to light with a hue drift); a bake exposes `boneRamp` (per bone, which of the individual's ramps paints
  it). No RGB is stored on an individual, so palette-indexed toon and pixel shaders read it directly. A bone's
  `shape` is a primitive or a lathe / extrude profile in bone space, so dials deform it through the bone's scale.
  Rejected: free RGB per channel (cannot be banded by a shader without a lookup) - not supported at all today.

## Benchmarks: a vm sandbox is about ten times slower than a page

- **Measured.** The same code, same machine, load average 0.3: resolving a recipe took 15 499 ns in a
  `vm.createContext` sandbox and 852 ns loaded into the main context; a 500-body frame 1.38 ms against 0.38 ms.
  Every global the kit reads inside a sandbox (Kit, Math, typed-array constructors) goes through an interceptor.
- **Chosen.** `tools/bench-body.js` loads the kit with `vm.runInThisContext`. `tools/bench.js` still uses a
  sandbox; its scores are relative to a calibration loop in the same sandbox, which cancels some of this but not
  all (the calibration reads fewer globals). Proposal for the tooling owner: load the kit the same way there.

## The stylised look (Kit.look): palette-indexed toon and pixel shading

- **Colour space of ramps: OKLCH** (in `Kit.palette.tones`). Options: the linear RGB formula of the earlier
  project (cheap, but equal RGB steps crush the darks and the violet mix greys warm colours), HSL (already in
  `Kit.blend.hsl` and used by `Kit.palette.ramp`; its lightness is not perceptual, so a yellow and a blue ramp
  with the same numbers have different contrast), OKLCH (about 40 lines of matrices; equal lightness steps look
  equal, hue can turn without changing lightness, chroma can be reduced to fit the gamut without moving either).
  Chosen OKLCH; shadows turn up to 26 degrees toward hue 285 and gain 12% chroma, the highlight turns up to 14
  degrees toward hue 95 and loses 30%. The hue-based `Kit.palette.ramp` is kept as it is for the body catalogue;
  its shades load into the same atlas as authored tones.
- **One palette model.** The look's colour code was folded into `kit/palette.js` after the body system landed
  with its own `Kit.palette`; a second module would have been a second source of truth for the same fact.
- **Palette as an 8 x N texture** (tone columns 0..5, a spare, ink in column 7; one row per ramp). A material
  stores a row and nothing else. Recolouring a character rewrites its rows (O(ramps), no material touched).
  Rejected: a texture per character (a low-resolution resolve pass could not know which one a texel needs).
- **Toon material: ShaderMaterial over three.js's skinning and instancing chunks**, not `onBeforeCompile` on
  MeshToonMaterial. The palette contract needs the fragment's last word (an index or a table colour, never lit,
  never tone mapped); patching the standard chunks back out is fragile across three.js releases. Cost: no scene
  lights, shadows or fog (one view-space key light), no morph targets.
- **Outlines: inverted hull for the native-resolution looks, screen-space ink for the pixel look.** Measured on
  the showcase (two figures, 54 meshes, 390 x 780, software GL): hull 95 draw calls and 48 088 triangles, 42 ms;
  screen-space ink at native resolution 56 calls, 26 224 triangles, two 390 x 780 targets, 25 ms; ink at
  98 x 195 texels 56 calls, 12 ms; hull at 98 x 195 97 calls, 18 ms. The hull is geometry, so the canvas's MSAA
  smooths it and it needs no target; it doubles draw calls and cannot draw a one-pixel line. Ink is exactly one
  texel and knows ink groups (no seam between two pieces of one garment, none on eyes), but indices cannot be
  anti-aliased, so at native resolution its edges are stair-stepped. Hence hull for toon and soft toon, ink for
  pixel. The software timings also include MSAA on the direct path, so they do not rank the two on a phone GPU.
- **Index target: one RGBA8 texture (ramp, tone, ink group, 8-bit view depth), no MRT, no depth texture, no
  normal target.** WebGL1-safe (the shell creates WebGL2 when it can; verified `isWebGL2` true in the test
  browser, and nothing here needs it). Eight bits of depth are enough because the range is fitted round the
  figures each frame. Given up: crease lines from normals.
- **Own frame, outside the post chain.** `kit/shell.js` now lets a game return `render(renderer, ctx)`. Bloom and
  ACES would change palette colours; a readback of a flat swatch matches the palette hex exactly (gap 0 of 255)
  on all three presets.
- **Pixel shimmer: what helped.** Texel snapping plus dither anchored to the figure: 0% of texels differ from a
  whole-texel shift of the first frame while a figure moves 0.23 texel per frame; snapping with screen-fixed
  dither 4.7%; no snapping 15-16%. It only worked once the low-resolution camera covered whole texels (texels
  were 0.5% wider than tall). Under rotation the dither space barely matters at strength 0.12 (0.2% of texels
  flicker per half degree with none, screen-fixed or figure-fixed dither; surface-fixed dither is worst at
  0.5%); rounding the turn to 24 facings is what removes crawl between facings.

## Kit.figure: one mesh per piece, instancing for crowds (the skinned merge measured and rejected)

- **Options.** (a) One Mesh per piece (a bone's surface), its matrix written from the pose's world transforms
  each frame. (b) One SkinnedMesh per paint region (pieces with the same ramp and ink group merged, every vertex
  bound to its bone with weight 1). (c) Instancing across figures that share a bake: one InstancedMesh per piece,
  an instance matrix per figure.
- **Measured** (`Kit.currentGame.measure()` on `Kit.play('figures')`: a human with hat and sword, level `medium`,
  390 x 780, software GL in headless Chrome; draw calls / triangles / ms per frame including posing and a GPU flush):

  | Look | Figures | (a) meshes | (b) skinned regions | (c) instanced |
  |---|---|---|---|---|
  | toon (hull) | 1 | 48 / 5k / 9.1 | 20 / 5k / 10.3 | 48 / 5k / 9.3 |
  | toon (hull) | 20 | 960 / 94k / 92.9 | 400 / 94k / 98.4 | 48 / 94k / 84.5 |
  | toon (hull) | 200 | 9600 / 940k / 850 | 4000 / 940k / 887 | 48 / 940k / 706 |
  | pixel (ink, 98 x 195) | 1 | 26 / 2k / 11.2 | 12 / 2k / 7.6 | 26 / 2k / 8.2 |
  | pixel (ink, 98 x 195) | 20 | 482 / 47k / 24.0 | 202 / 47k / 25.5 | 26 / 47k / 19.7 |
  | pixel (ink, 98 x 195) | 200 | 4802 / 470k / 136 | 2002 / 470k / 160 | 26 / 470k / 116 |

  Software GL caveat: SwiftShader's time follows triangles, not draw calls, so these rows rank (a) and (b) as
  equal and (c) only slightly ahead. On a phone GPU the per-call CPU cost of three.js (state changes, uniform
  uploads) is what 9 600 calls would pay for; that is where (c) wins and (b) would win by 2.4x over (a).
- **Chosen.** (a) for individuals (`Kit.figure.build`): exact normals under a dial's non-uniform scale (three.js
  skins normals with the bone matrix, not its inverse transpose), correct bounds and culling for free, and every
  incremental update is a keyed diff of meshes (a hat adds two meshes; nothing is re-merged). (c) for many of
  one look (`Kit.figure.crowd`): 48 calls whatever the count. (b) rejected: it halves calls but saved no time
  here, needs hand-set bounds (its geometry sits in bone space at the origin) and a re-merge of the whole region
  for any change to one of its pieces.
- **Revisit if.** A phone profile shows draw calls dominating with 10-50 distinct figures on screen: then merge
  per region inside `build` (the probe's `buildSkinned` is the starting point) or batch by shape key across figures.

## Kit.figure: shapes in bone space, links for hub bones, ramps and ink groups inherited

- **Shapes live in bone space and the bone's world matrix carries the dial's scale**, so a dial drag rebuilds no
  geometry and two individuals of one species share every geometry (keys cached by shape parameters, rounded to
  0.1 mm; measured: five sample figures plus a hat need 53 geometries). Cost: a girth dial squashes a capsule's
  round ends into ellipses.
- **A bone without a tail draws a capsule to every continuing child**, not only the first. Found on the first
  browser run: the carp had a bare stretch between trunk and rear and the human's arms floated beside its chest.
  Inside a region a link narrows to the child's girth; across regions the first link keeps the bone's width (a
  chest into its neck) and side links narrow to at least 60% of it (shoulders, hips). Rejected: tapering every
  link to the child (the chest became a cone to the neck), and filling hubs with a sphere (still left the gaps).
- **Bones that name no paint take their nearest painted ancestor's ramp** (and paint channel, so a ruby on a sword is
  shiny metal). Rejected: a fixed "unpainted" ramp (the hound's legs would differ from its body) and changing the
  body system's `boneRamp` (its -1 is a true statement about the data).
- **Ink groups**: one per limb (editor group plus end and side), one per part from a hash of its key (64..253), so
  a hat keeps its group when a sword is picked up; 0 for features flagged `glow`. Verified in the ink look: no
  line between upper arm and forearm (cloth and skin, one group), a line where an arm crosses the chest.
- **A figure reserves 8 palette rows** (its ramps padded), so a species change rewrites rows in place instead of
  leaking a block (the atlas has no free). `loadRows` lets a crowd of one look share one block.
- **Grounding and framing measure the body's surfaces at rest, props left out**: the foot box reaches 3 to 7 cm
  below the ankle joint, so `Kit.body.lowestY` (joints and tails) would sink the feet; a sword or a hat neither
  lifts the body nor rescales the view (tested). The figure turns about the middle of its footprint, not the
  plan's origin (a hound's hips are 35 cm behind it).
## Kit.motion: a stage is a fixed-clock step plus a per-frame pose

- **Options.** (a) One function `(state, plan, dt)` run on every fixed 120 Hz step, doing everything. Simplest
  to compose, but inverse kinematics would run twice a frame at 60 fps and six times at 20. (b) One function per
  rendered frame: cheapest, but where a foot lands then depends on the frame rate. (c) A stage as a pair of
  functions of that same shape: `step` on the fixed clock for what must be simulated (phase, lift, swing,
  plant: a few scalars per leg) and `pose` once a frame for what is a pure function of that state (the pelvis,
  the solves, the tails).
- **Chosen.** (c). Combinators (`sequence`, `blend`, `layer`, `when`, `byDetail`) compose both halves, and a
  plain function is accepted anywhere as a pose-only stage. Measured: the same course at 60 and 20 frames a
  second plants a biped's feet within 0.6 mm and a quadruped's within 11 mm. Cost: a stage author has to know
  which half a line belongs in; springs and chains keep their own fixed clock inside `Kit.dynamics`, so they
  are called from `pose` with the frame's dt.
- **Who moves the body.** The caller does (a game, a path, a physics body); `advance` is told where the body is
  now and replays the move in fixed steps. Rejected: the gait integrating its own position (root motion), which
  would make every game hand its steering to the gait. Cost: speed and turn rate are measured, so they are
  smoothed (14, 6 and 10 per second), and a lean or a gait change trails the input by about a tenth of a second.
- **The state owns the pose.** A bake is shared; a pose cannot be. `Kit.motion.state` holds the instance's pose
  and world buffers (88 bytes a bone) and each stage's record under `motion.memory`, made on first use. The
  store stays columns only; `advanceStore` joins the two by slot.
- **Revisit if.** A crowd needs thousands at detail 1: those poses are a function of phase alone and could
  share one buffer per bake.

## Kit.gait: stride from the Froude number, gaits from a table plus a rule

- **Stride.** Options: a stride length per species (a table to maintain, and dials would not change the walk);
  a fixed cadence; dynamic similarity. Chosen: stride = 2.3 x leg length x Froude^0.3 (Alexander), gait by
  Froude number (walk to 0.5, trot to 2.5, run beyond, with 12% hysteresis). Leg length is measured from the
  proportioned rest pose, so the leg-length dial changes stride, cadence and gait with no code. Tested: legs
  1.41 times longer stride 1.29 times longer at the same speed.
- **Which leg when.** Written rows for two and four legs in matched pairs (a gallop cannot be made by a rule);
  any other body uses a rule over legs ordered left hind-to-front then right: `sequence` (evenly spaced, a
  wave) for the walk, `alternate` (by row and side, a tripod for six legs) for the faster gaits. Tested on a
  three-legged and a six-legged plan built in the test.
- **Duty factor.** From the table, but capped so the body never travels more than 0.95 leg lengths over a
  planted foot. Without the cap a trotting quadruped's hips were pulled 16 cm down to keep its feet reachable.
- **Planting.** Options: foot curves locked to the phase (cheap, but feet slide whenever speed or heading
  changes within a stride); per-leg lift, swing and plant with the plant fixed in the world. Chosen the
  second: a leg lifts when its turn comes, swings to where its hip will be 0.4 of a stance after touchdown,
  and stays where it lands. Standing, the clock runs only while some foot is more than 6% of a leg length from
  home, so stopping ends with the feet stepping back under the body. Measured slide during stance: under a
  micrometre (float rounding), in node and in the page.
- **The pelvis.** Options: a spring alone (floats: nothing ties it to the legs); a full centre-of-mass solver
  (heavy, and a walker is not statically balanced anyway). Chosen: a nominal height just under a straight
  stand, lowered every frame by exactly what the most stretched leg needs (swinging legs included, so
  touchdown is continuous), released at a limited rate, plus a spring that each landing kicks and a sideways
  shift of 35% towards the middle of the planted feet. The foot rolls onto its toe at the end of a stance,
  which is what lets the rear leg reach without pulling the body down. Cost: the body is lowest at touchdown
  at every speed, which is right for a walk and wrong for a run (a runner is lowest in mid-stance).
- **Knees.** The bend hint comes from `Kit.body.bendDirection` (the joint's own limits), so a knee cannot be
  hinted backwards. Limits are NOT passed to `twoBone`: its clamp splits a rotation into turns about x, y, z
  and a hinge allows only x, so a leg stepping sideways would be clamped off its target and the foot would
  slide. Cost: a knee may carry a degree or so of twist the plan's limits do not allow.
- **Level of detail.** 0: all of the above. 1: the same clock, hips and knees turned through the stride, one
  forward pass, no plants (feet slide by centimetres). 2 and beyond: nothing is posed and the world transforms
  are not refreshed. In node, 500 instances: 3.2 to 3.6 ms, 0.9 to 1.3 ms and 0.55 ms a frame (load 0.8 to 3).

## Kit.swim: a wave of bending, sized by two measured relations

- **Options.** Wag the tail root with a sine and let a `Kit.dynamics` chain follow (looks like a dog, not a
  fish: the wave does not travel). Prescribe sideways displacement along the body (needs solving back to
  joint angles). Prescribe joint angles as a travelling wave of bending, which is how the muscles fire.
- **Chosen.** The third: each joint of the spine-and-tail chain turns by its share of a wave that travels back
  along the body. Beat frequency follows speed by Bainbridge's line, the tail's swing by a Strouhal number of
  0.3, both in body lengths so one row serves any size. The same stage with another row (`serpentine`) moves
  a limbless body on the ground. Cost: the amplitude scale assumes all joints peak together, so the real tail
  swing is somewhat under the Strouhal value; there is no water, so thrust and drift are not simulated.

## Kit.motion: allocation

- **By construction** nothing on the per-frame path makes an object, an array or a closure: per-instance
  records are made on an instance's first frames and reused.
- **Measured** in node, the heap still grows by about 60 to 180 bytes per instance per frame and is scavenged
  (1285 minor collections in 3000 frames of 500 instances at detail 0, 339 at detail 2). The collections remain
  with a bare `Kit.rig.worldTransforms` call in a loop (186 in the same count), and vanish for a loop that only
  writes object fields: V8 boxes a floating-point number each time one crosses a call that is not inlined
  (origin, heading, targets and hints are all passed as numbers). The core has the same property.
- **Not done.** Passing placements and targets through typed arrays instead of arguments would remove it, at
  the price of every signature in `Kit.rig` and `Kit.reach`. Revisit if a profile on a phone shows the
  scavenges: at 500 full-detail bodies they are inside the 3.2 ms measured.

## tools/motion-strip.js: looking at motion without a browser

- **Options.** Judge motion from numbers alone (how the knee-snap and the stilt-walk were missed in theory);
  a browser run per look (minutes each on the shared machine, and limited); a software canvas in node.
- **Chosen.** A 60-line software canvas with the seven context methods `Kit.body.debug.draw` uses and a PNG
  encoder over `zlib`: a strip of a stride in about a second. Twelve looks went into the tuning of the walk.

## Kit.body for a character creator: surface features, regions, sided dials (wardrobe branch)

- **Faces and clothes: geometry, textures, or data over bones.** Options: model every face and garment as
  parts with bones (a mesh per eye); bake textures per individual; or keep them as data placed on bone shapes
  (azimuth / elevation features; predicate regions over the bone's along / around coordinates, after the
  owner's spriteforge). **Chosen:** data. Two generic modules carry the maths (`Kit.surface`: signed distance,
  placement by bisection, along / around; `Kit.region`: compiled predicate trees), `kit/body-surface.js`
  composes them per bake. Cost: a renderer must turn stamps and regions into something it can draw (the
  adapter `Kit.body.figureHooks` does it for Kit.figure). Bought: one recipe drives every renderer, a face
  follows a reshaped head, and a new outfit is a data row.
- **Where face options live.** A new recipe field kind ('style:eyes') or parts. **Chosen:** parts, allowed to
  have no bones when they bring only features or regions. Selection, weights, required sockets, mirror, locks,
  encoding and the editor's choices all came free; the recipe format did not change (version 1, old blobs
  decode unchanged). Cost: a face part per option is one socket per facial feature (7 head sockets).
- **Sided dials.** A recipe-level link flag, or two dials drawn from one seeded field. **Chosen:** two dials
  ('eyeSize@left', '@right') sharing the base field, so rolls are symmetric and "linked" is simply "equal";
  the editor's base id moves both. Cost: an unlinked pair costs two overrides (10 bytes).
- **Shape dials** write numbers inside a bone's shape (`shapesWithDials`), never its transform, so a jaw dial
  cannot move a hat. **A dial's default step decodes to the default exactly** (255 steps rarely land on 1).
- **Conventions follow the renderer.** Lathe and extrude run up the positive long axis and extrude `across`
  follows `Kit.figure.ACROSS_AXIS`; the renderer landed first and is shared, so `Kit.surface` changed, not it.
- **Renderer edits made here, kept minimal:** layout draws the bake's dialled shapes; a shape may carry
  `scale`; `RAMP_SLOTS` 8 -> 16 (the wardrobe paints with 14 channels). **Not made, needed:** `regionOf`
  (clothing and hairlines do not render in 3D yet), `featuresOf` receiving the bake (features depend on
  dials, not on the plan; the adapter is built per bake today).
- **Stylised proportions** (about 3.4 heads): head-worn parts authored for a small head are fitted by one data
  transform (`scaledPart`) rather than retyped, so the next proportion change is one number.
- **Revisit if** a slider drag of a face dial shows in a profile: a bake places every feature copy again
  (0.66 ms per step for the wardrobe person); cache placements by (shape, numbers).

## Character creator (kit/creator-*.js, the `creator` screen)

- **Controls generated or written.** Options: a component per body part; one component per control kind fed by
  `editor.schema`. **Chosen:** rows from the schema (`Kit.creator.rows.groupsOf`: dial, colour, socket) and a
  kind -> view table (`ROW_VIEWS`). Cost: a control that is neither (a future field kind) needs a view row.
  Bought: a dial or part added to a catalogue appears with no creator change (a test extends the wardrobe with a
  dial and a part and finds both). A sided pair is one row (one slider while linked, two while not).
- **Re-render or signals.** Options: rebuild the pane from the schema on every edit; one signal per field.
  **Chosen:** signals (`controlHost`: a signal per field key and per lock) plus a `structureKey` signal for the
  row set. A drag updates one slider and one readout; the pane redraws only when the structure changes (a part
  with sockets, a pair unlinked, a body type).
- **When a slider reaches the figure.** Options: on each input event; queued and applied once per frame in
  `render()`. **Chosen:** queued, so a 120 Hz touch stream makes one edit and one bake per frame and the figure
  update is in the same frame as the edit. Cost: up to one frame of wait (the reported latency includes it).
- **Undo.** Options: a history step per input event; a step per pointer release; `Kit.history` with a merge key
  and a 700 ms window. **Chosen:** the last, plus `endGesture` on pointer release. A drag and a held arrow key
  are each one step; a pause or another control starts a new one. A lock or an unlink is not an undo step (no
  value changed).
- **Randomise this group.** Options: add `randomizeGroup` to the editor; use `randomize(seed, { locked })` with
  every control outside the group locked. **Chosen:** the second, in the session: no change to a shared file, and
  user locks inside the group still hold.
- **Switching body type.** Options: re-roll from the seed; carry every override and let the catalogue clamp;
  carry what `catalog.validate` accepts and report the rest. **Chosen:** the third. Dials outside the new range
  are clamped by the catalogue (kept, not dropped); an override the species cannot hold is dropped and named in
  a notice.
- **Share code.** Reused `catalog.encode` + `Kit.pack.toText` unchanged (no checksum: a typo that keeps the code
  decodable gives another character, which the person sees at once; a checksum would have made codes differ from
  every other use of the format). Failures are mapped from the library's messages to sentences by a table, tested
  so no sentence leaks library text.
- **Saved characters.** Slots hold share codes, not recipes, so a saved character survives catalogue changes the
  way a shared one does (it opens, or says why not). **Thumbnails:** colour chips from the character's own
  ramps, not a live render: a render per slot needs a palette block each and the atlas cannot free one (see the
  figure friction row), so it is not cheap yet.
- **Camera.** A table group id -> (anchor, span) as shares of the body's height, eased with a frame-rate
  independent exponential; an unknown group shows the whole body. Rejected: framing from the bones a group edits
  (right in principle, but needs the plan's roles per group and breaks when proportions change). Orthographic
  bounds are offset so the body stands in the stage element's box while the canvas fills the page.
- **Layout.** One CSS grid (stage above panel; beside it in landscape) and the camera fitted to the stage
  element's measured box. `Kit.look.panel.Panel` was not used (fixed 46% share, one scroller, no tabs); its
  `LookControls` and `lookControls` were.
- **Faces and the renderer.** `Kit.figure.build` binds `featuresOf` to the first bake, so the screen passes a
  wrapper over the hooks of the bake being drawn. If the figure takes the hooks per `setBake`, the wrapper goes.
- **Walking preview.** The motion state's pose is body-relative, so copying it into `figure.local` each frame
  walks the figure on the spot (a treadmill) with no change to the figure or the gait. The state is made again
  when the bake changes.
- **Revisit if** the panel's node count (591 at most, the Face tab) shows in a profile on a phone (swatch
  grids and option strips are the bulk: virtualise the strips); a part gets an icon in the catalogue (cards fall
  back to the group's icon until then); the character art lands and the camera table needs retuning.

## Character art: regions, faces and proportions in 3D (portrait branch)

- **Regions are read per fragment from a small map per bone.** A bone's regions bake once per outfit to a
  128 x 64 RGBA map over (angle around, share along): ramp slot, line class, shell index, flags. The toon and
  index shaders read it with a four-texel majority, so an edge is crisp at any mesh density and a garment edge
  needs no vertices. Maps depend on the outfit, not on dials: a slider drag uploads nothing.
  Rejected: **splitting the index buffer per ramp** (edges only as fine as the triangles, a draw call per
  ramp per bone, geometry rebuilt on every outfit change); **a ramp attribute per vertex** (same edge limit,
  and hull outlines would need the same attribute welded); **compiling regions to GLSL** (a program per
  outfit: compile hitches while trying on clothes). Cost measured in software GL at 1400 x 800 with 13
  characters: toon 1062 draw calls, 549k triangles, 694 ms per frame; pixel 546 calls, 276k triangles, 88 ms
  (the `look` stand-ins alone were not re-measured in this pass). 16 programs toon, 21 with the indexed path.
- **Thickness is a shell, not a second skeleton.** A region with `raise` draws the same bone shape inflated,
  showing only that region's texels: hair caps, sleeves, boots and coats stand proud of the skin and follow
  every dial for free. Rejected: separate garment bones (each needs its own dials and fights the body's).
- **Lines between regions come from line classes.** A region's line class is its ramp slot; a pattern
  (`ink: false`) keeps the class beneath, so stripes get no lines and a shirt edge does. Direct path: a
  screen-space test on the map coordinates; indexed path: the tone byte carries the class and the resolve
  pass inks where a neighbour's class is higher at the same depth. Rejected: an ink group per region (the
  group byte is per mesh, and garments span bones).
- **A face is one stamps piece per bone.** Every layer of every feature is a flat polygon settled onto the
  surface, with per-vertex paint (slot, tone, size rule, order). The size rule is the readable-at-any-size
  mechanism: `least` grows a layer about its centre to a number of target texels (pupil, glint), `drop`
  leaves a layer out below one (the white, iris, lid), measured across the layer's narrowest width. The order
  is a small depth pull per layer, because flat polygons on a curve sag under one another (blush fought the
  eyes in the first browser frame). Stamps hide where the map says hair occludes. Rejected: a texture atlas
  of faces (invents texels outside the palette and blurs under the pixel preset); one mesh per layer (the
  first version: 20 draw calls a face, no order, no occlusion).
- **Proportions are catalogue data.** About two and a third heads tall, head growth 1.4, chunky limbs, closed
  rounded lathes for the trunk (the banding of the first sheet was hull outlines on flat lathe ends). Dial
  ranges for jaw and chin were narrowed to what keeps the head a head. No special cases in code.
- **Edit cost.** Placed features are kept per plan under a signature of the head's shapes and face dials, so
  a body dial reuses them; outfits that differ only in surface parts share compiled bones;
  `polygonDistance` reads by index. `tools/bench-body.js`, node 22, 4 cores, load about 0.9: face dial
  (jaw) edit + bake 671 -> 202 us; body dial (height) 698 -> 68 to 86 us; first try-on of an eye style
  about 1.18 -> 0.81 ms (noisy, one machine). In the creator (software GL) a slider's `setBake` is 3 ms median.
- **tools/figure-preview.js** draws the same layout with a CPU rasteriser in two seconds. It was what made
  data iteration possible on eight browser runs, and it was wrong twice (no layer order, a sandbox ten times
  slower than a page): it is a sketch, and the `portrait` screen is the evidence.
- **Revisit if** a phone shows the fragment cost of the map read (drop the four-tap majority to one tap under
  `degrade`); faces at under about 25 texels across must carry expression (they do not: author a small-face
  frame set); thumbnails of parts are wanted (render a figure to a small target with a shared view and
  `atlas.free`).

## Kit.act: performances as data, life as stages (act branch)

- **A performance is keys in channel space, not bone tracks.** Fourteen channels (`shift`, `turn`, `spine`,
  `head`, an arm and a foot per side, `tail`, `wings`, `jaw`, `carry`, plus stepped face frames) address the
  body by role and in its own units (leg lengths, arm lengths, radians), so one row plays on a chibi, a lanky
  human and a winged elf, and a body without the role is refused in words (`Kit.act.refusal`). Cross-fades
  happen in channel space with a weight per group, which is what lets a wave take one arm of a walk. Rejected:
  baked bone rotations per species (one species at a time, no retargeting); a tiny scripting language (the
  repertoire is 20 rows of plain data and needs no control flow).
- **Feet and hands are solved, never keyed.** A foot channel is a place relative to where the foot stands
  (solved with `Kit.gait.reachLeg`, extracted from the gait and shared); a hand is a place relative to the
  shoulder (solved with `Kit.reach.twoBone` in the frame of the arm's parent). A `reach` pulls either to a
  world point given at call time, so `kick` and `dive` take a target and choose their side from it. A foot the
  body has been carried out of reach of hangs from the hip, which is what makes a jump and a dive leave the ground.
- **Root motion is an offset the game collects.** A `travel` carries the hips toward the point (capped in
  statures); when the one-shot ends the offset stays on the body until `takeRootMotion` hands it to the game.
  Rejected: moving `motion.x/z` from inside a stage (the caller owns position; a stage that moved it would
  fight `Kit.motion.advance`).
- **Default points are in hand-reach heights (`ActRig.high`), caps in statures.** The first version used
  statures for both: a chibi is 1.1 m tall with 0.22 m arms, so a default catch at 0.8 statures was above
  anything its hands could touch. Measured: default catch 0.25 m short before, 0.02 after.
- **Marks.** A performance names moments on its own timeline (`contact`, `land`); `play(..., { reach: { mark,
  in } })` warps only the lead-in so the mark falls on the asked moment and the rest runs as authored. Asked
  for by the football game: a single `rate` played the landing and getting up at three times speed.
- **Face frames are lazy sibling meshes.** The stamps piece carries `faces` (one shape per blink / talk state
  of `Kit.body.FRAME_SETS`); `figure.face(state)` builds a state's mesh the first time it is shown and swaps
  visibility after. Rejected: rebuilding the face geometry per blink (a bake per blink); morph targets (the
  frames differ in polygon count).
- **Loose chains are found by their stiffness hint.** `Kit.motion.loose()` simulates every bone whose hint is
  under 100 and that no gait or performance owns (hair, ears, cloaks), as `Kit.dynamics` chains on the fixed
  step, clamped to the joint's limits (the first cloak swung through the body). A catalogue opts a part in by
  data; no bone names in code.
- **Locomotion.** Torso counter-rotation, arm swing sized to the stride, toes-up only during the swing (a
  planted foot is never rotated: the first heel-strike slid the toe 7 cm and the existing plant test caught
  it), a flight parabola when no foot is planted, lean and elbow bend from the Froude number. All in tables at
  the top of kit/gait.js.
- **The Character Maker always plays `Kit.act.character()`.** One motion state per bake; the picker steers it
  (`kit/creator-perform.js`), the stage keeps the body centred with `Kit.act.keepInPlace`. Cost under software
  GL: a frame went from about 150 to about 215 ms because the figure is now re-posed every frame; the pure
  part of that is 0.4 ms.
- **Revisit if** a game needs two performances on different groups at once (today one plays over the base);
  a performance should drive a prop; faces need more than blink and talk.

### Round 2 (after the lead's review)

- **A family is several performances for one job, chosen by the point against the body's own reach.**
  `Kit.act.defineFamily({ id: 'save', forms: [{ play, aside: [from, to), up: [from, to) }] })`: spans are in
  arm spans aside and hand-reach heights up, so a short-armed body dives where a long one still catches.
  `play` takes a family wherever it takes a performance, `playing` names the form, `choose` asks beforehand.
  Every form has a `contact` mark, so one call with `reach: { mark: 'contact', in }` serves all of them.
  Rejected: branching inside the dive's keys (a performance stays one timeline); a callback per family (the
  choice stays data, checked at definition).
- **Hands lead the head, as a rule of every reach.** The dive read as a head-first torpedo because the hips
  stopped 0.8 of a reach short along the line, which leaves a bent arm beside the head, and because a chibi's
  arm (0.22 m) is shorter than its head is wide (0.40 m). Now: the dive stops 0.95 of a reach short (arms
  long); while a hand is pulled to a point, the trunk tips up and back off the line about the middle of the
  shoulders only until the head is behind the hand or clear of the line (`leadHands`, at most 1.2 rad;
  tipping further laid a chibi on its back in a high catch), the body backs off until the point is outside
  the head (`clearHead`, 1.25 head radii), and the body then closes whatever the arm still cannot reach
  (`closeHands`, at most 1.0 arm lengths; 0.6 left a short arm 0.045 m off the ball). A long-armed body
  is not touched by any of the three. Rejected: scaling the dive's keyed tilt per species (a special case per body); longer
  arms (not this module's to change).
- **A hanging leg is drawn up by its foot's keyed lift** (`hangTuck`): the same `up` that lifts a planted
  foot bends a knee in the air, so "upper leg bent, lower leg trailing" is two numbers in the dive's keys.
- **An arm moved far goes round in front** (over 1.1 rad of raise between two keys: the hand is routed
  towards straight ahead with the elbow bent); **a keyed hand stays outside the head** (moved out to the
  head's radius at its own height). Both exist because chibi arms are shorter than the head they pass.
- **A travel longer than its `stride` is run in steps**, the foot that plants taking the last; a kick's
  default ball is in leg lengths (`defaultsIn: 'legs'`).
- **A one-shot's last key is its end.** `sample` wrapped to key 0 at progress 1, so a held `sit` stood up on
  its last frame. Found on the sheet, fixed in the sampler.
- **Standing knees.** A standing body was compressed 2.5 % of its leg length (the walk's crouch), which on a
  long leg put the knee 0.14 m forward. Standing now uses `STANCE.standCrouch` (0.4 %) and blends to the
  walk's crouch with speed: 0.056 m on the elf and seraph.
- **Soft parts are a kind on the part's bones** (`Kit.body.SOFT_KINDS`: hair, plait, tail, ear, scarf, cloak,
  hem; `bone.soft`), which gives stiffness, damping and limits by default; the catalogue still may override.
  **Loose chains collide** with the ground and with the body's own solids at bone level (balls strung along
  each bone the chain is not worn round, written once a frame without allocation); a link is also pushed out
  at its middle, which is what stops a long cloak panel from cutting a corner through the trunk. Stays at
  bone level on purpose: the sculpt branch replaces rigid pieces with skinned surfaces. Rejected: clamping
  feedback into the simulation (it drove a cloak's tip underground).
- **A drag is one undo step by gesture**, pointer-down to pointer-up (`session.beginGesture` /
  `endGesture`); the 700 ms window is kept only for keyboard nudges and reads the session's injected clock,
  which the screen drives from frames (capped at 100 ms a frame).
- **A proof cell of a movement is framed by what the movement sweeps** (`Kit.body.proof.sweep`: joints over
  the whole act from that direction, plus what the rest pose's surface adds), each figure at its own scale
  standing on its cell's floor, so a diver does not spill and a hound is not a speck beside a seraph. Travel
  is a dashed line on the ground back to a cross where the body began, with the metres in the label; a ball
  is a ring. Each act names the two directions it is judged from (`ProofAct.views`). The `saves` suite shows
  the contact frame of a 5 by 3 goal of shots from behind and from the front. Rejected: letting the body run
  across a wide cell (eight phases of a 3.5 m step-and-dive make every figure a fifth of its cell).
- **Revisit if** a body needs a fin channel (the carp plays only what its head, spine and tail can do); the
  far hand of a short-armed body should also arrive (today the near hand leads and the far one follows as
  far as its arm goes); skinned cloth lands (the bone-level solids then need a surface).

## Spot Kick Showdown (games/penalty*.js) and Kit.flight, Kit.slingshot, Kit.netting (football branch)

- **Ball flight is its own pure module (`Kit.flight`), not cannon.js.** A penalty needs drag, spin lift (curl), wind
  and a bounce off thin bars, stepped identically in the page, in unit tests and in the stand-in players of
  `make sim`. Rejected: cannon bodies (no spin lift, tunnelling through a 6 cm post at 19 m/s without CCD, and
  not available to the headless bots without the vendor file). Cost: no general collisions; bars and a ground only.
- **A keeper is two shapes in a plane, not a ragdoll.** The rules know the hands (a sphere of `reach`) and a
  capsule from hips to hands, moved by an eased dive with a wind-up. Held or parried is decided by how central
  the ball is to the palms and how fast it is. The drawn body follows the rules' dive (target and arrival time),
  never the other way round, so what is fair is testable.
- **One pull is side, power and height together.** Power is coupled to loft, so the top corners are a narrow
  band under "over the bar" and the power lamps mark it. Rejected: a separate height gesture (two thumbs, or a
  second phase, on a phone) and a free cursor aim (no skill in the release).
- **Perspective camera on fixed seats, not the look's orthographic framing.** Behind the ball and behind the
  net are the two pictures a penalty is remembered by, and a hero character close to the lens sells the pixel
  look. Cost: `Kit.look.view` snaps texels only for orthographic cameras, so slow sub-texel motion can shimmer;
  the cameras never move during a kick, which hides most of it. Revisit if the view grows perspective snapping.
- **The whole ground is dressed into the look view** (one world palette block of the atlas, rewritten per
  ground: a new stadium is a palette, not new meshes). The view is built with 128 atlas rows: 64 could not
  hold the ground plus four characters of 16 rows each.
- **The net is position-based (`Kit.netting`, Verlet with distance links)**, drawn as one line-segment mesh
  whose index buffer is the links. Rejected: springs (stiffness tuned against frame rate; a 19 m/s ball
  explodes them) and a canned bulge animation (the net must react where the ball actually is).
- **Performances go through one adapter (games/penalty-perform.js) onto `Kit.act`** (merged from branch `act`).
  The adapter owns only timing: a kick or dive is played at the `rate` that puts its contact frame
  (`Kit.act.CONTACT`) on the moment the rules strike or arrive. Cost: the one rate also speeds the landing and
  the getting-up of a fast dive. Wanted from Kit.act: a contact time per play (rate before contact, authored
  rate after).
- **Both sides kick the ball the player equipped; one perk per role.** Purchases are trade-offs, so the shop
  cannot buy the ladder; rivals sharpen faster than perks cover. Medals (lifetime goals, saves, matches) pay in
  between rungs so a player stuck on one rival still earns something new (`make sim` dead stretches fell from
  eleven warnings to seven; the rest are 10 to 15 minutes on the hardest rivals and are reported, not hidden).

### Round 2: framing, the keeper's picture and the cost of the scene

- **The taker's view is a raised seat that cuts to a seat past the taker at the strike, then cuts back.** While
  aiming, the camera sits high enough that the taker stands whole (head to boots) low and to one side, under the
  goal; the moment the ball is struck it cuts to a `flight` seat beside and in front of the taker, where nothing
  can stand between the lens and the goal. Rejected: a raised seat alone (to clear a run-up and follow-through it
  has to be so high that the goal is a flat strip and the top corners cannot be read), a side step without a cut
  (the camera moves during the kick, which shimmers in a perspective pixel view and moves the aim line under the
  thumb), and fading the taker (a dithered body over the goal is still over the goal, and hides the kick itself).
  Cost: one hard cut per kick; the ball enters the new picture from under the lens, at most `CUT_GRACE` (0.12 s) late.
- **A seat is a rule solved per screen (`solveSeat`), not a camera position.** Each seat names a plane that must
  fit from edge to edge (by backing off at a fixed lens, or by opening the lens from a fixed place) and an anchor
  that sits just under the HUD band (`HUD_BAND`, CSS pixels per orientation) or at a share of the screen's height.
  A new screen shape is then a solve, not a new table row; rotating mid-kick re-solves the seat in use.
- **What the camera promises is a table checked from projected rectangles (`PROMISES` in games/penalty.js).** The
  goal whole on screen; the taker never over the goal, their keeper or the ball (the ball excepted while the boot
  swings at it); the taker whole while aiming; the ball on screen until it crosses the keeper's plane; your keeper
  never over the ball, and whole before the dive. `Kit.debug.tools().watchFraming()` counts broken frames and
  records where each promise first broke; scripted playtests assert the count is empty at 390x844, 360x640 and 844x390.
- **In goal, the back and roof of the net are drawn only while the ball is in them.** The camera sits above and
  behind the keeper, so a full net is a grid across the hero. The sides always show (they frame the goal); the
  back and roof appear when the net is moving and go when it has come to rest. Rejected: a camera inside the goal
  (the keeper fills the screen and the dive leaves it) and a faded net (pixel lines do not fade, they dither).
- **The incoming ball is read by four cues, each a row of the seat or the stage**: drawn 1.5 times its size from the
  keeper's seat (`ballScale`), a ground shadow, a short trail of dots, and a thin ring where the tap landed.
- **Dive timing stays in the adapter (`contactIn` in games/penalty-perform.js), the one place that knows about
  rate.** It plays a dive at the rate that puts `Kit.act.CONTACT` on the rules' arrival, then scales time after
  contact back to the authored speed until the landing and faster through the getting-up. When Kit.act takes a
  contact time per play this is a one-line swap. Open, for the act owner: there is no jumping or crouching catch,
  so a ball at the high centre is met 0.71 m short by the drawn hands and at the low centre 0.26 m short; corners
  and mid sides are within 0.03 m.
- **Characters are built at the kit's `low` level and the crowd is two-quad cards.** At 300 rows of picture a
  character is about 90 texels tall; `high` spent 19 to 20 thousand triangles on each. The crowd was boxes (7.9
  thousand triangles); it is now one instanced mesh of crossed cards per stand colour block. Posts, poles and
  shadows are merged or instanced. Not reached: draw calls. A kit figure is 32 to 38 meshes whatever its level,
  so two characters are 70 of the scene's 87 calls; the rest of the ground is 17. For the figure owner.
- **A flick is measured from event time stamps (`PointerEventInfo.time`), not frame time.** A curl is a sideways
  flick in the last 150 ms of the pull; at 12 frames a second (software GL, or a slow phone) frame time cannot see
  it. Kit.input now carries `event.timeStamp`; the play tool's `flick` step stamps its touch events the same way.
- **Play tool**: `press` and `choose` reach buttons of an open `ui.dialog`, `modal` reports it, `wait` runs (and
  says so) while the game is paused, `down` / `move` / `up` hold a drag across a screenshot, `flick` and `resize`
  exist, and a game hands its test handles to scripts through `tools` on its instance (`Kit.debug.tools()`),
  which replaces the game-private `ctx.debug` field.

## Looks and rolls: lighting, ink, pixel and roll rules that hold for any roll (looks branch)

- **Light is a key, a capped fill and a back light, in view space** (`Kit.look.LIGHTING`, mirrored in script by
  `Kit.look.lightOf`). A part's `LookPart.response` ('form' or 'face') says how much of the fill it takes: a
  face never falls wholly into the shadow band, a body keeps its form shadow. Rejected: a brighter ambient
  (flattens bodies) and blending normals towards a sphere (needs a per-vertex head centre the figure does not
  pass). Band edges are set from measured sphere shares (about 18 % shadow, 12 % highlight at three tones).
- **A ramp is sampled at `Kit.palette.TONE_POSITIONS`**, with a part's own colour in the middle at every tone
  count, and a seventh "deep" column for inner lines. Rejected: evenly spaced tones (pastel highlights, a
  black shadow on dark skins). Authored `{tones}` ramps are still resampled as before. One test changed with
  it: a five-shade ramp at five tones is no longer its five shades byte for byte.
- **Indexed rows are nine bits.** The pixel path drew every row past 255 in another ramp's colours; the row's
  high bit now rides in the tone byte and `apply` throws on a row past 511. Rejected: a second target.
- **Inner lines are a contact shadow in the part's own ramp** (deep column), silhouettes stay in ink; depth
  steps are counted in texels so line weight holds across figure sizes; class lines are drawn only when a
  texel is small enough to carry them. One `LINE_WIDTH` of 2 px serves toon and soft; the hull sits 0.012
  units back so it never draws over a near neighbour.
- **Dither fades with texel size and with curvature** (`Kit.look.ditherAt`, screen derivatives): it stays on
  broad slow gradients and leaves faces and small sprites in clean clusters.
- **Roll rules are data on the species** (`colorWeights`, `follow`, `harmony`, `contrast`, `occupies`) and one
  mechanism in kit/body-recipe.js. Colours derive from the seed alone, so a recipe is still six bytes; a
  species without rules rolls exactly as before. Followers re-follow an override. `catalog.clashes` names
  what breaks a rule, `catalog.reconcile` re-picks rolled channels against kept ones (the creator's locks).
  Rejected: storing rolled colours in the recipe (longer recipes), rejection sampling of whole individuals
  (unbounded, and locks cannot steer it). Cost: O(channels x palette x rules) per roll, a few hundred steps.
- **Revisit if** one skinned mesh carries head and body (then `response` must be per vertex or per region, not
  per mesh); a catalogue passes 511 palette rows; a contrast rule proves unsatisfiable for a palette (the roll
  falls back a tier and `clashes` reports it: 48 of 5000 wardrobe rolls miss harmony, none miss contrast).
## Sculpted bodies: one blended, skinned surface per paint instead of a rigid piece per bone (sculpt branch)

- **What is drawn.** `Kit.figure.build` now draws a body as the surface of a distance field: every bone
  shape becomes a solid (kit/sculpt.js), the solids of one paint are blended and meshed over a grid
  (surface nets), and the mesh is bound to the skeleton with up to four owners per vertex. A garment (a
  region with a raise) is the same field pushed out by its raise and cut by the region's predicate; hair is
  one such layer. `options.sculpt === false` keeps the rigid path (`Kit.figure.crowd` was rigid until round 2, below)
  (instanced pieces per bone: a crowd of skinned bodies needs a bone texture per instance, not built).
  Rejected: more rigid pieces with overlap tricks (the seams at shoulders, hips and necks are the defect, and
  every garment was a second copy of the piece under it); a field per bone meshed apart and stitched (the
  stitch is the hard part); marching cubes (sliver triangles and a vertex per edge: three times the
  vertices for the same cell); GPU ray-marched fields (no outline or pixel preset without a second pipeline).
- **What stays rigid, and why.** (1) A solid thinner than 1.6 grid cells (`isTooThin`: an earring, glasses,
  a fish's fins at 14 mm, a hound's legs at low detail) would fall between samples, and letting it set the
  cell made one earring cost a second for a whole body; it is drawn as the rigid piece it was. (2) Parts on
  their own sockets that are objects, not flesh (hats, cloaks, skirts, props, horns): they are separate ink
  groups with hard edges and should not melt into the body. (3) Face stamps. A consequence that is visible:
  a rigid skirt or cloak does not follow the legs, so a knee passes through a skirt in a run exactly as it
  did before.
- **Blending rule.** A plain smooth minimum swells wherever two surfaces run side by side (a waist inside
  a chest) and rippled every torso. The fillet between the two nearest solids is sized by the groove they
  make: `GROOVE_FILL` x thinness x (1 - cos(half the angle between their outward directions)), capped by the
  solids' `blend`. Aligned surfaces get none; a limb leaving a trunk gets all of it. A limb (an ink group)
  joins the rest only near its anchor (its first joint), so an arm hanging beside the ribs stays an arm.
  Rejected: a fixed blend per joint kind (needs a table per species: amendment 24); a blend by distance
  between surfaces alone (cannot tell a groove from a gap).
- **Speed.** Baseline (prototype, dense grid, exact sections): 2.6 to 3.2 s for the wardrobe person at high
  detail. Now the grid is walked in blocks of 8 nodes halved only where a surface can pass (a distance
  changes at most 1.2 m per metre), each block keeps only the solids that can matter in it, lathe and
  extrude sections are 2D tables (exact polygon beyond the table), a cut is asked only at band nodes near the
  solids its garment is on, and layers are kept by a signature of what they depend on (shapes, regions, rest
  pose, detail; not colours), 24 most recent. Node 22, 4 cores, load average 14 (other agents), wardrobe
  person, six layers, best of 8 warm runs, process CPU time: high 190 ms, medium 88 ms, low 28 ms; first
  call in a fresh process (cold JIT) 0.6 to 1.2 s at high. Samples human (two layers): 68 / 31 / 13 ms;
  hound: 39 / 18 / 6 ms. The targets of 150 / 60 / 20 ms are met for the samples plans and missed for the
  six-layer wardrobe person. Where the rest goes: sampling about 45% (about 107 k band nodes, 340 k distance
  calls), six surfaces about 35%, weights about 10%. Rejected to close the gap: a coarser cell (it is
  quality, not speed). Not done: passing coordinates through typed scratch instead of arguments (each
  non-inlined distance call boxes four doubles: about 100 MB of short-lived numbers per sculpt, 40 scavenges).
- **Memory and draw calls.** Wardrobe person, high: 36 rigid pieces (bone shapes and the garment shells copied
  from them) become 6 skinned meshes plus 5 rigid pieces (two earrings, the face stamps, the skirt and the
  cloak panel): 28.2 k vertices, 55.6 k triangles, 1.65 MB of arrays (0.69 MB at medium, 0.25 MB
  at low), shared by every figure with the same signature. The grid's scratch (about 23 bytes a node) is
  module-level and reused between sculpts. Samples human: 25 pieces -> 2 skinned + 4 rigid, 1.0 MB.
- **Editing.** `setBake(next, changes, { settle: false })` bends the existing surfaces through the skeleton
  (the bind pose is the pose they were sculpted in) and marks the figure stale; `settle()` sculpts. The
  creator calls it 0.18 s after the last change. A bake with the same signature (a colour) never sculpts.
  Rejected: sculpting in a worker (the kit has no build step and the pure modules would have to be loaded
  twice; revisit if cold sculpts on phones hurt).
- **Known limits.** Two sheets of a surface that pass through one grid cell share its vertex (a pinched
  edge: closed, but a web one cell wide in a tight armpit); skins of different paints are separate fields
  and meet without a fillet (a seraph's arm paint against its shoulder); normals are averaged over about
  44 mm, which softens authored creases as well as grid wobble.
- **Revisit if** crowds must match close-up figures (skin the crowd from a bone texture); a skirt must
  follow legs (make it a garment layer on the thighs with its own cut, or give it dynamics); cold sculpt time
  matters on phones (worker, or sculpt at low first and refine).

- **Round 2 (same branch).** Four small layers, each written in the one below, so a part is data, not code:
  1. *Shape vocabulary* (kit/sculpt.js solids; `lathe`, `drawn`, flattened spheres, `shape.inflate`): a hat brim is
     a lathe profile of six numbers; a muzzle is a profile on the head lathe.
  2. *Thin shells* (kit/figure-sculpt.js `fittedSolid`): a solid thinner than the grid is thickened to
     `thickenedCells` cells instead of being left rigid or given its own fine grid (which cost 7 to 14 thousand
     vertices a hat). Thinner than `leastThinShare` of that, it stays a rigid piece. A wing with 34 mm of depth
     is now part of the surface.
  3. *Worn layers* (bone row `wear: 'solid' | 'drape'`, `hangs: [roles]`, defaults by part kind in
     kit/body-wardrobe.js `WEAR_BY_FIT`): hair, beards, hats, horns and tails are sculpted solids of their own
     layer; bottoms and outerwear are drapes. A new garment says `wear: 'drape', hangs: ['leg']` and a knee
     pushes it.
  4. *Skinned cloth* (`carry`): a drape is sculpted where it hangs at rest, weighted to the body solids it hangs
     beside (`drapeSpread`, `drapeSharpness`), then carried into the sculpting pose by a fixed-point correction so
     that skinning back returns the authored hang exactly. Rejected: weighting to its own bone (a board), a
     cloth simulation (cost, and not deterministic per frame).
  Also: light response is per vertex on the one skin (`responseShare`), so a face is lit as a face and the body
  form-shaded without a seam mesh; grid faces whose corners are in and out in a chequer are parted before
  meshing, so every edge of a skin or worn layer is shared by exactly two triangles (the test asserts it; it
  only asserted closed before); sculpting is resumable (`Kit.sculpt.sampleSteps`, `Kit.figure.sculptTask`,
  `build(..., { sculpt: 'steps' })`, `figure.settle(ms)`) and the creator gives it a share of each frame, the
  rigid pieces or the bent old surface showing meanwhile; `Kit.figure.crowd` bends one instanced surface per
  layer with a bone texture row per member (WebGL2; rigid pieces otherwise or with `sculpt: false`); detail
  follows on-screen height (`Kit.figure.levelFor`: up to 150 px low, up to 330 medium, else high).
  Rejected: a Worker for the first sculpt (time slices met the 100 ms limit without loading the pure modules
  twice); splitting vertices in ambiguous cells (parting the chequer is three lines and moves the surface by
  less than a cell).
  *The field is the contract, kept apart from both ends* (owner's note: a learned implicit or a baked grid as a
  source, points or Gaussian splats as a consumer, later). Sources answer a signed distance at a point and are
  rows of `Kit.sculpt.KINDS`; `grid` is one (distances on a grid, so a kept field is a solid). Sampling,
  blending, `valueAt`, `nearestAt` and `weights` never mention triangles; `Kit.sculpt.surface` is the one
  function that makes a mesh. To add (a) a baked or learned field as a shape kind: evaluate it onto a grid once
  and pass `{ kind: 'grid', values, size, origin, cell }`, or add a row to `KINDS` that calls it per point
  (slow in the band walk; a row in `SLOPED` if it gives a gradient), and state its bounds through `positions`;
  owners and paint come from the solid it is wrapped in, so a source that carries several owners must be split
  per owner or `weights` extended to ask the source. (b) A point or splat emitter: a second function beside
  `surface` that walks `field.band`, projects each crossing cell's point onto the zero set with `valueAt`,
  takes the normal from the field's gradient, the owners from `weights` and the paint from `nearestAt`; the
  layers of kit/figure-sculpt.js would call it where they now call `surface`, which today is three call sites
  in `sculptSteps` and `wornSteps` and should become one `mesher` argument when a second consumer exists.
  Not done, and why: faces (nose, ears, brow, lips as blended shapes) are still the catalogue's stamps and
  spheres; the warm targets of 150 / 60 / 20 ms are missed for the eight-layer person (about 245 / 95 / 38);
  low-detail drapes thinner than the least share fall back to a rigid board; the look view does not yet pick
  the level itself (the caller passes `levelFor(pixels)`).

## Spot Kick Showdown round 3: a finer picture, and the layers under it moved into the kit (football branch)

- **The pixel grid is sized by the subject, not by the screen (`Kit.pixelGrid`).** A grain (chunky, standard,
  fine) states how many texel rows a standing character should get; `fit` turns the character's height on screen
  into whole device pixels per texel. Rejected: rows per screen by orientation (the old 300 / 200 gave a
  character 80 rows on a tall phone, 52 on its side and 110 on a small phone, three different pictures) and a
  texel size in CSS pixels (the same texel is coarse on a far subject and fine on a near one). At a pixel ratio
  of 2 the default grain gives 422 rows at 390x844 (was 281), 390 at 844x390 (was 195) and 427 at 360x640
  (was 320): a character stands 111, 124 and 115 rows tall (was 80, 52 and 110). Cost: a texel is a whole
  number of pixels, so the steps are coarse where the subject is small: on a phone on its side standard and
  fine are the same 2 pixels, and at a pixel ratio of 1 standard is the screen's own pixels there. The shell
  caps the ratio at 2, so a 3x phone shows these texels scaled by its browser.
- **A grain carries its tones and its level of detail.** Standard and fine draw 5 and 6 tones per ramp (chunky
  keeps 4) and as much dither as their texels can hold (`Kit.look.ditherAt`). Characters stay at the kit's `low`
  level at standard: at 110 rows `medium` could not be told from it in a side-by-side and cost 4.9 thousand
  triangles each against 1.7.
- **Scenery is painted, not lit (`Kit.paint`).** A book of flat quads, each naming its own ramp and tone, is
  one mesh on the look's stamp path. A whole end (terraces, aisles, rails, back wall, roof and pillars, boards
  with lettering, floodlights, a banded sky with clouds) is one draw call, as is the pitch (mown stripes,
  mottling, worn patches, lines); the ground's 9 scenery meshes became 3 while its detail went up. Rejected:
  textures (the look has no textured path for scenery, and a texture is a second place for colour to live),
  and more dressed meshes (a draw call per colour). Cost: paint has no outline and no light; the goal frame and
  the ball stay lit meshes for that reason (a post has a shaded side, the ball its round shading).
- **A ground is data (`Kit.stadium`).** `END`, `SURFACE` and `CROWD` are rows of numbers; `end` and `surface`
  paint them into a book and return who sits where. A spectator is two to four cards of one instanced quad
  (body, head, hair, scarf), so a full end of 400 people is one call and people differ in size, hair and scarf.
  The lively ones bob in two-frame steps of about a texel; nobody moves by part of a texel.
- **Boards carry invented shop signs in a 3 x 5 pixel face** (PIES, TAXI, TEA, BIKES): no trader, club or
  maker is named. A word is a quad per run of lit dots.
- **Floodlights are on or off by palette.** Their halo is painted in a `glow` ramp that a ground gives the
  sky's own colour when its lamps are off; the lamps stand in the sky band painted in the sky ramp's own colour
  so that this is exact.
- **The strip is parts of the wardrobe catalogue's own kind, added by the game** (games/penalty-data.js
  `STRIP_PARTS`): a shirt with collar, cuffs, a front stripe and a block on the back, a keeper's hooped shirt,
  shorts with a side stripe, socks with a band. Trim is the `hat` colour channel, which draws from the same
  dyes and which nobody on a pitch uses. Wardrobe recipes are unchanged (the same seed rolls the same person).
  Open, for the figure owner: the boots hardly show under the sock on these short legs, and a number cannot be
  painted (regions are bands, stripes and checkers).
- **Seats and their promises are a kit module (`Kit.seat`)**: `solve` (rule + screen + interface band),
  `span` (how tall a subject stands, which is what the grid is fitted to), screen rectangles and `watch`.
  The game keeps only its three rules and its table of promises.
- **What is snapped and what cannot be.** Cameras never move within a seat, so the ground is the same texels
  every frame. Each character's root and the ball are stood on the texel grid of their own depth for the frame
  (`Kit.pixelGrid.snapShift`), so a body that walks keeps one outline; the crowd moves in whole-texel steps.
  Not snapped: limbs turning (a rotating edge changes texels by nature), a body whose depth changes (the
  taker's run-up, the ball coming at the keeper: its size on screen changes), the net while it swings (lines),
  and the face layers, whose least-size rule needs one texel size (the look view passes none for a
  perspective camera; for the look owner). A cut replaces the whole picture, so nothing can shimmer across it;
  every seat of a screen shares one texel size.
- **Play tool**: `--dpr 1|2|3` draws at a phone's pixel ratio (the grid rule cannot be judged at 1), and `log`
  waits for a promise, so `log Kit.debug.probe(3)` prints frame times.
## Cloth, paint and carried things on the sculpt layer (sculpt-cloth branch)

- **Causes first.** Four faults had one cause each, none of them in a garment. (1) The cape hole and the
  notched hem: a draped piece was meshed where it was authored, and a cloak panel authored 17 cm behind
  the spine, tilted 7 degrees in, lies inside a stout body and its top (83% of its vertices within 2 cm of
  the skin, up to 5.6 cm deep). Nothing placed cloth relative to what is under it. (2) A nose dial changing
  a skirt's length: `sculptSignature` left out the pose's inherited size (`rest.uniform`), so the first body
  sculpted on a sheet (a height extreme) lent its layers to every later body with the same pieces; and a
  worn part's root bone carried the role `root`, so a height dial reached it twice (once through the bone it
  hangs from, once by role). (3) Boards at low detail: a solid thinner than 0.4 of the grid's least
  thickness was left as its rigid piece. (4) Ragged bands, speckle and patches in paint: a paint sheet was
  meshed on its own 1.2 mm above its canvas, so it was faceted differently from it (the chord error of a
  limb at low detail is about that lift), crossed it, and shaded by normals of its own.
- **Cloth is laid, not placed (kit/drape.js).** A drape is made at rest in four steps: its bones are swung
  about their joints until nothing of it is buried deeper than `restDepth` in what is under it
  (`hangAngle`); it is meshed, on the grid where it is thick and as a shell of its built shape where it is
  thinner than the grid can hold (`shell`: welded, edges bisected, exactly as thin as authored at every
  level); what is still under the surface is pushed out across the way it hangs and the push is handed on
  down the cloth (`settle`); and its vertices are shared between the body bones it rests on and its own
  bone (`ride`). "What is under it" is one function (`under`): the body's solids, each grown by the raise of
  the garments on it, plus every drape of a lower `rank` already laid, as its solid, as a cloud of the
  vertices that moved (`cloud`), and, for cloth hung all round the body, as everything it encloses
  (`round`: a skirt is hollow, and tails laid over only its wall hung inside it). A solid with a rank is set
  out on the cloth under it (`seat`): a pack sits on the cloak. The order is data: `rank` on a bone row,
  defaults by fit in `WEAR_BY_FIT` (bottom 1, outerwear 2, cloak 3, back 4).
  Rejected: a field warp (offsetting the garment's distance field by the body's) cannot hold a 2 cm panel
  on a 2 to 5 cm grid and costs a field sample per drape; a relaxation pass (position-based cloth over a
  few iterations) made at sculpt time would give folds, but its result depends on the mesh it runs on, so
  the same garment would hang differently at each level of detail unless it ran on one mesh and was
  transferred (not tried: reasoned, not measured); pushing
  along the body's own slope crumpled cone caps and pushed a cloak out of the bottom of a skirt (kept:
  across the hang only). Trade-off recorded: a cloak hangs as a straight panel from the shoulders to where
  it rests (no fold at the seat); a second hinge at the contact is the next step, not a simulation.
- **Cloth in motion is skin weights plus one bone.** Where cloth lies within `contact` of the body the
  body's bones carry it (a lifted thigh moves the skirt: under 2 cm of thigh shows where the rigid piece let
  4 cm through); further off it rides its own bone more, and beyond `clings` wholly. That bone is the one
  the movement layer simulates (`soft` rows and `Kit.motion.loose` on the act branch), so trailing and
  settling of a cape are the movement layer's, and this layer's part is that all the free cloth rides that
  one bone. Rejected: a per-frame cloth pass (verlet over the shell) costs a CPU pass per figure per frame
  and cannot be instanced in a crowd; collision in the vertex shader needs the body's capsules per instance
  (a second bone-texture read per vertex per capsule). Weights cost nothing per frame and instance as the
  body does. Known limit: with no simulated bone on this branch a cape does not swing, and a leg can pass
  through cloth that rides only its own bone.
- **Paint is the surface it is on.** `paintedOn` parts a layer's own triangles along the pattern's exact
  edge (the predicate asked at vertices and at the middle of edges whose ends agree, a crossing placed by
  seven bisections, decided per edge so no crack opens) into a painted sheet and the rest; both share
  vertices, normals and skin along the cut. Nothing is drawn twice and nothing is lifted. Rejected: a
  per-pixel shader would give the same edge with no triangles, and is the right end state for stipple; it
  needs every `where` predicate of the region vocabulary compiled to GLSL with the surface coordinates as
  vertex attributes, in both looks, which is a change to the look and region modules together and not to
  this layer. Kept apart: finer paint grids (the edge stays stepped) and a larger lift (parallax at the
  silhouette).
- **What a garment covers is not drawn.** Each layer of a paint group gives up the triangles under a raised
  garment that stands further off the skin, but for one ring under the garment's edge (`uncovered`). This
  is the layering rule read downward, and it pays for the paint's cut: over 48 rolled figures mean
  triangles fall 17 to 19% at every level (low 13 556 to 11 211; medium, 24 rolls, 34 584 to 28 183; high,
  12 rolls, 72 182 to 58 542), though a nearly bare figure with a stippled scalp rises 41% at low and 19%
  at medium (roll 3): three of the 48 rise more than 10% at low.
- **Carried things by fit.** `back` parts are `wear: 'solid'` with rank 4 by default: sculpted, smooth,
  skinned to their bones and set on the cloth under them. Held things (`grip`, `flame`) were tried as
  solids and put back: a 1.5 cm pole thickened to fit the grid came out lumpy where the built capsule is
  clean, and an umbrella's canopy cost 11 000 triangles at high detail. They, glasses and earrings stay the
  pieces they are built as (looked at and left).
- **Size reaches a worn part once.** A role selector that names `root` matches the body's own root, not the
  roots of attached parts (names with a `/`), which inherit size through the bone they hang from. Visible
  across the catalogue: on the default person worn parts are about 4.5% smaller than before, on a stout
  body about 13% larger, which is what one application of its height dial gives.
- **Fixtures changed.** tools/test-sculpt.js: a skirt's hem may be owned by the skirt's own bone as well as
  the legs, and "hangs as authored" became "nothing inside the authored cone, nothing pushed further than
  `mostPush`, some vertices exactly as authored"; "skins are closed" became "a skin, with the paint cut out
  of it put back, is open only under a raised garment".
- **Not done.** No fold where a panel leaves the body; coat tails over a skirt are lumpy and can show a
  slit between two coarse vertices; stipple at low detail turns to short dashes; an umbrella's canopy still
  passes through the head (a hold pose is the movement layer's); sit, kick and dive rows do not exist on
  this branch, so cloth was judged in walk, run and swim only.
## Faces, hair and species anatomy as relief and vocabularies (sculpt-faces branch)

- **A face is relief on the head, not lumps beside it.** A feature's solid painted as its bone, or marked
  `carve`, is a *mark* (`Kit.sculpt.relief`, kit/sculpt-relief.js): it is folded into the bone's own solid by a
  smooth minimum (pressed on) or maximum (pressed in) with its own fillet (`blend`), so the sampler sees one
  head. A nose, both ears, a ridge, cheeks, a chin, lips and two sockets then blend with each other, never
  band where three meet, and may be thinner than a grid cell where they lie on the head. `Solid.plain` keeps
  the bare base, so cloth and paint give way where a mark stands more than `SCULPT.proud` off it (a hair cap
  no longer swells over an ear). A solid of another paint (a moustache) stays a solid of its own.
  Rejected: (a) features as more solids in the body's field: the sampler fillets only the two nearest solids,
  so a nose beside a cheek and a lip banded, and anything under a cell was dropped; (b) a k-way blend in the
  kernel's sampler: right in principle, but it is the kernel owner's inner loop, costs every node of every
  body, and still needs a way to carve; (c) displacement of the finished mesh: no new silhouette for an ear,
  and the normals would need rebuilding.
- **Named anchors on the plan.** `plan.anchors` says where this head keeps its eye, brow, nose, mouth, ear,
  cheek and chin (`AnchorSpec`); a feature that names an anchor is placed from it. The same `face.nose('hooked')`
  sits right on a chibi head, a tall head, a hound's muzzle and a fish. Rejected: per-part azimuths and
  elevations (every part re-tuned per head; the reason faces drifted off relief), and anchors computed from
  the head's shape (a muzzle and a skull need different answers that only the designer knows).
- **Shape vocabularies as data.** kit/body-face.js: style rows (`NOSES`, `EARS`) and builders that turn a row
  into features at any scale; a dial addresses the features by id (`nose`, `earTip`, `ridge`, `cheek`, `chin`,
  `mouth`), so a new style needs no new dial. `lean` tips a feature's solid out of the surface (ear flare, nose
  tip). kit/body-hair.js: hair primitives (mass, lock, fringe, parting, bun, tail, braid, sideburns, fall)
  placed by azimuth and rise on a head ellipsoid, returning ordinary bone rows; a style is a few calls. Long
  hair is `fall`, a drape that `hangs` on head, neck and spine through the existing wear mechanism.
  Rejected: hair as raised painted regions only (no silhouette beyond an offset shell, which is what read as a
  helmet), and one strand bone per lock with no shared placement (every style hand-placed in metres).
- **A plan may extend a plan** (`extends`, one step deep): the sample species' faces live on `bipedFaced`,
  `quadrupedFaced` and `fishFaced`, which add `anchors` and `features` to skeletons that tests and other
  catalogues keep using bare. Rejected: putting the face on the bare plans (fixtures that count pieces and pin
  shapes are about skeletons) and copying the bone lists (two sources of one skeleton).
- **Proof framing.** A body cell is sized by what the figure sweeps when it turns (`Kit.figure.measureSwept`,
  props included); a head cell is centred on the ball of the head bone's own surface, every species' head drawn
  the same size, and the tool photographs each close-up cell alone (`solo`) so a hound's back never covers the
  next head. `--only` narrows options and extremes to the sockets or dials under review; `--framing head`
  judges them close up. Rejected: scissoring each cell in the renderer (the look's passes share full-screen
  targets) and widening head cells until bodies fit (no longer a close-up).
  Not done, and why: worn solids (hair masses, a hat) still carry the faces buried in the head, which is most
  of the triangle rise on a haired figure (dropping them belongs to the worn-layer code and its closed-mesh
  test); the stipple of a buzz cut and stubble is still paint and still blotches at some sizes; sample bipeds
  keep capsule torsos and their bone counts because fixtures pin them, so a wing has two blades and no arm bone.

## Sculpted figures cheap enough for games: one culled, simplified surface per figure, a level chosen by size (sculpt-cost branch)

- **The problem.** A dressed wardrobe person was 8 skinned meshes of 69 k triangles at high detail (10.6 k
  at low), each drawn twice (toon and ink hull): 21 draw calls and 139 k triangles a figure in the browser, and
  a "low" crowd member of 10 k where the old rigid body was 1.8 k. Nothing chose the level; callers passed it.
- **What a figure is now.** `Kit.figure.sculptLayers` returns, beside its layers, one `surface`
  (`SculptSurface`): every layer end to end in one skinned mesh, with a paint per vertex (ramp slot, which is
  also the line class, ink group, shiny). `kit/look-toon.js` reads it with `LOOK_VERTEX_PAINT` (additive: a
  part with `vertexPaint: true`). No vertex is shared between two layers, so the paint is constant over a
  triangle and needs no flat varying (WebGL1 has none). Rigid pieces that are plainly shaded (a held blade, a
  pack, a fin too thin for the grid) ride in the same mesh, placed by their bone in the bind pose and owned
  wholly by it (`joined`); stamps, region-painted and fixed-tone pieces keep their own material. A figure is
  the surface, its hull and its face: 3 draw calls (renderer.info, toon), 4 in the pixel look (2 of them the
  indexed passes), and a crowd of any size is the same 3 or 4.
  Rejected: a material group per layer in one geometry (still a draw per group); a texture atlas of paints
  (needs a UV unwrap of an implicit surface); one flat-shaded varying (WebGL2 only, and single figures must
  run on WebGL1).
- **Fewer triangles, three mechanisms in this order.**
  1. *What a layer hides is not meshed* (`Kit.sculpt.surface`, `cover` / `under`). A cut surface marks the
     grid nodes it holds; the layers are made from the outermost in and the skin last, and a cell whose inside
     corners are all under a layer, with no bare node among their 18 neighbours, makes no vertex. A garment's
     wall now reaches `SCULPT.wallShare` (0.3) of a cell below the surface it sits on, because a coarse mesh of
     that surface sags between its vertices and the 2 mm wall left pinholes at hems. Measured from 26
     directions at 160 x 160 rays on four dressed bodies at two levels: 0 of 665,600 rays see anything else
     (6 neighbours: up to 25 differ; 26 neighbours: nothing gained over 18). It removes 21% of the triangles
     at high, 15% at medium and 3% at low: less than hoped, because the margin is a cell and at coarse levels a
     garment is only a few cells wide. Rejected: testing the upper layer's predicate at each lower vertex (the
     predicate is the dearest call in the kernel); culling under worn solids and drapes (they are other fields
     and they swing: what a hat hides at rest it shows in a nod).
  2. *Edges collapse within an error* (`Kit.sculpt.simplify`): quadric error, collapse onto one end (a kept
     vertex is never moved, so it is still on the field's surface and keeps its normal, owners and weights
     untouched), cheapest first from a heap. It refuses whatever would open or pinch the surface (link
     condition, open edges only along themselves), fold a triangle, or leave an edge spanning more than half a
     change of owner (a knee keeps its loops). The turn of the vertex normal is part of the cost
     (`SIMPLIFY.turn`): the normals are smoothed over 44 mm and carry form the positions do not, and without
     the term tone edges ran straight across what had been curves (seen on a skirt and a cloak, sheets kept).
     The tolerance is `DETAIL[level].error` of a cell: a level's cell is about four pixels at the largest size
     the level is drawn, so 0.06 to 0.13 of a cell is a quarter to half a pixel there (0.66, 1.7, 3.6 mm).
     Then `DETAIL[level].triangles` is a budget (25 k, 8 k, 2.5 k, 1 k): the cheapest further collapses until
     it is met, whatever they cost, with the worst distance reported (`surface.error`).
     Rejected: coarser cells (thin limbs fall off the grid and small features go first, which is the
     opposite of what an error-driven collapse does); vertex clustering (fast, but not manifold and blind to
     weights); optimal vertex placement (moves vertices off the surface and needs weights blended);
     adaptive (octree) surface nets (the right long-term answer, since it would also save the sampling and
     the collapse time, but a new mesher with crack handling: not in this round).
  3. *A `far` level* for crowds: the grid of low (a coarser grid loses the limbs) simplified to 1,000
     triangles. The target was 600. At 600 heads go angular and skin shows through shirts at 64 pixels
     (sheet kept); at 1,000 it holds. Layers stand at least the level's error apart (`stackGarments`, `slack`)
     so a coarse level's flat triangles do not cut through the layer below. What would reach 600: garments
     as paint on one surface at far (needs seams whose two sides collapse together) rather than as shells.
- **Not done: replacing the inverted hull.** The hull doubles the triangles drawn in the toon look (the
  pixel look already inks in screen space and draws none). A screen-space outline at native resolution is
  the indexed path the pixel look uses; switching toon to it changes its anti-aliasing and line weight, which
  is a look decision, not a cost one. The numbers per figure below are per pass; double them for toon.
- **Choosing the level** (`kit/figure-detail.js`, pure). `detailFor(pixels, shown)` over the bands far up to
  64, low up to 150, medium up to 330, else high, with 16% hysteresis round the band shown. Heights are in
  pixels of the target, so a pixel look counts texels. `Kit.figure.build(view, bake, { level: 'auto' })`
  registers the figure with the view, which measures each such figure every frame (`pixelsTall`) and calls
  `figure.resize`; the new level is sculpted in slices of 4 ms a frame (one figure at a time, the rest wait)
  while the old one is drawn, and swapped when ready; figures of one bake share the result through the cache.
  The default level stays 'high' (the creator, the portrait and the sheets rely on it); a game passes
  `level: 'auto'`. Rejected: making auto the default now (changes what five existing callers get; proposed
  once games have run on it). `Kit.figure.crowd` still takes one level for the whole crowd.
- **Time.** The simplifier costs about what culling saves, and more: wardrobe person, eight layers, warm,
  process CPU, node 22, load average 11 on 4 cores, before / after: high 237 / 322 ms, medium 103 / 153,
  low 44 / 74, far - / 97 (targets 150 / 60 / 20: missed, and further than before). A sculpt never blocks a
  frame for long: surfaces are now meshed in stages (`surfaceSteps`) and the simplifier pauses every 1,200
  collapses. A Worker was weighed again and not taken: the hosted page's policy on worker scripts is not
  stated in the repository (scripts come only from an allowed CDN list; the kit is not on one, so a worker
  would need a blob URL, which such a policy normally refuses) and cannot be tried headless here. The kernel
  is pure and its results are typed arrays, so it can move if the policy allows. What would meet the
  targets: adaptive sampling so that flat regions are never meshed finely (it removes the collapse work and
  about half the sampling), then typed scratch for the distance calls (see the first sculpt entry).
- **Memory.** `sculptCache` is bounded by bytes (`SCULPT.keptBytes`, 12 MB) as well as by count (24). A
  person's arrays: 917 / 345 / 107 / 43 kB at high / medium / low / far (2,164 / 908 / 338 kB before). 500
  dial changes at medium hold the cache at 24 bakes and 8.3 MB throughout.
- **Trade-offs taken.** Changing a held prop now sculpts the figure again (it is part of the surface), as
  changing a hat already did. A layer's arrays are views of the surface (no copy), so a layer cannot be
  written to. Skins are open under clothes: code that needs a closed skin asks for `{ cull: false }`.
- **Revisit if** a phone shows vertex cost dominating (then replace the hull in toon), crowds need mixed
  levels, or sculpt time hurts editing (adaptive meshing, or a Worker once the policy is known).

## Sculpt branches joined: cloth, faces, cost and movement on one surface (sculpt branch, merge)

- **The problem.** Three branches grew from one sculpt layer and each changed what a figure's surface is:
  cloth cut paint out of its canvas and stopped drawing covered layers, faces added relief marks, proud
  garment cuts and a worn head of hair, cost made the figure one culled, simplified, vertex-painted mesh.
  Main meanwhile gave figures acts, loose bones and soft part kinds. Joined textually they compile; joined
  without thought they do the same work twice (two culls), weld nothing (paint sheets and their canvas are
  separate layers, so the simplifier opens gaps along every paint edge) and miss each other's inputs.
- **Hidden surface: one mechanism in a field, the other across fields.** Inside one distance field cost's
  `cover` / `under` at mesh time is the only cull: a cell that a layer further out covers is never meshed, so
  cloth's `uncovered` pass over finished garment layers of the same field was the same question asked later
  and is no longer run there. `uncovered` stays for what `cover` cannot see: a worn solid on its own grid
  (a head of hair, a hat, a pack) that sits partly inside the body. Its triangles deeper than
  `SCULPT.buriedCells` (1.5) of its own cells inside the posed body are dropped; drapes are exempt (a thin
  shell near the skin is the garment, not a buried part). Measured on a parted head of hair at high detail:
  8,616 triangles, of which cost's cull removed none; 4,789 after. `{ cull: false }` still gives closed layers.
  Rejected: running both culls on garments (double work, same answer); sampling worn solids into the body's
  field so one cull serves (a hat would blend into the head, and the field's grid is sized for the body);
  a depth of 0 (the hull and a posed joint show the rim of the hole).
- **Paint and the simplifier: welded seams, held like borders.** A paint is cut from its canvas by
  `paintedOn`, so the sheet and what is left share their cut edge exactly. `joinLayers` welds those seam
  vertices (the sheet names its canvas, `on`) and gives every triangle a paint label; `Kit.sculpt.simplify`
  takes the labels (`paints`) and treats an edge between two labels as it treats an open border: a seam
  vertex moves only along a seam edge, and a vertex where seams fork, end or meet a border does not move.
  Paint edges, ink groups and skin ownership therefore survive at every level, with no crack between a
  sheet and its canvas, and the triangle budgets still hold. Different layers that are not paint on one
  another are never welded, so nothing collapses across a garment or a worn solid. Relief marks are part of
  the bone's solid, hence of the field, and are kept or lost by the error bound like any other shape.
  Rejected: locking every seam vertex (a stippled beard is all seam; the low and far budgets cannot be met);
  simplifying each layer before the paint cut (the cut needs the dense canvas, and two layers simplified
  apart no longer share an edge); leaving sheets unwelded (cracks at low detail, drawn as ink lines).
- **`locked` now locks.** Cost's `locked` vertices were skipped when the queue was first filled and queued
  again after any neighbour collapsed, so a joined rigid piece could lose vertices at a tight budget. Found
  while reading the queue for the seam rule; fixed in the queue (`isFixed`). No test asked for it; one does
  now, with a control.
- **Kept bakes hold the surface only.** With paint and hair in the surface a person at high detail was
  1.17 MB against a 1.10 MB budget. The bytes were the layers kept beside the surface (index copies), not
  the surface. `layers` is now derived from the surface on first read. The budget is unchanged.
  Rejected: raising the budget.
- **Unoutlined pieces join the surface.** Lips, a nose pad and other plain rigid pieces drawn without an ink
  line used to stay separate meshes (a draw call each) because the surface had no way to say "no line".
  The paint's third number is now a sum of flags (`PAINT_FLAGS`: shiny 1, unoutlined 2) and the toon hull
  leaves an unoutlined vertex where it is. Stamps, region paint, fixed tones and emissive pieces still keep
  their own material.
- **The signature.** `sculptSignature` now holds everything any branch reads: per piece its regions, wears,
  hangs, rank, clings, covers, carve, blend, shiny and unoutlined; per pose the uniform size; per call the
  `whole` and `dense` options. A test changes each and expects a new bake.
- **Movement.** A cloak is a drape that rides its own bone (`hangs`, rank 3) and that bone is a soft part
  (`soft: 'cloak'`), so acts and `Kit.motion.loose` swing it and the sculpted cloth follows; plaits swing by
  `soft: 'plait'` in place of the stiffness and damping pair the faces branch wrote before soft kinds
  existed. Hair masses and falls stay rigid on the head, as the faces branch left them.
- **Proof tool.** One job shape for every flag the branches added (`--acts`, `--sockets`, `--only`,
  `--framing`, `--rigid`, `--level`); cells are framed by swept bounds (main) through the faces branch's
  body and head framings.
- **A fall of hair and the cloth layer.** A fall is a drape (it follows head, neck and spine), and the cloth
  layer settles a drape out of everything under it: the fall was pushed out of the head it grows from and
  came out ragged. Its row now says what it covers (`covers: ['spine']`): it is laid over the back and what
  is worn there, and the head and neck are not under it. Rejected: making the fall a solid (it would stop
  following a nod); exempting hair in code (the row can already say it).
- **Workbench screens and the frame budget.** `proof`, `wardrobe` and `portrait` failed the game budget on
  main by draw calls (560 / 660 / 1,036). One surface a figure brought the calls to 24 to 39, and left them
  over by triangles (401 k / 389 k / 632 k of 300 k), because each drew every figure at high detail whatever
  its size. They now build figures at `level: 'auto'`, the level their size on the screen asks for
  (kit/figure-detail.js); the proof tool still states the level from its cell size, so a photograph does
  not change level while it is taken. On the smoke's phone screen: 41 k / 41 k / 67 k triangles. No budget
  was raised and no workbench row was added. Rejected: a looser budget row for `kind: 'workbench'` (the
  screens were drawing detail nobody could see; the budget was right).
- **Costs and revisit.** See METRICS row 43. Revisit the burial depth if a pose opens a visible hole at a
  hairline; revisit seam holding if a look needs paint edges to move (a seam then needs its own error
  term rather than the border rule).

## Spot Kick on the save family, sculpted bodies and a texel that has a size in perspective (football2 branch)

- **A save is timed for the ball, not for the rules' hands.** The game played `dive` at a rate that put the
  hands on the rules' point when the rules' hands arrived, then undid the rate after contact with its own shim.
  The rules' keeper arrives and waits; a body cannot, so a keeper who went early had landed before the ball came
  (measured: 0.99 m between glove and ball at the catch of a high centre shot). Now `games/penalty.js`
  `meetingOf` asks for the hands where the rules' hands are at the moment the ball reaches the keeper's plane,
  and `Kit.act.play(motion, 'save', { target, reach: { mark: 'contact', in } })` picks catch, catchHigh,
  smother, dive or diveStep. Glove to ball at the rules' touch, eight set pieces from both ends: 0.04 to 0.23 m
  (the rules' reach is 0.46 m plus the ball). The shim is gone.
  Rejected: timing for the rules' arrival and holding the pose (a body hanging in the air); moving the rules to
  the body (the body follows the rules, and the bots play the rules without one).
- **`Kit.act.meet(motion, mark, seconds)`** (kit/act.js). A keeper who taps before the strike is timed for the
  shot the taker means to hit; at the strike the real arrival is known and the rest of the lead-in is fitted to
  it. Rejected: playing the save again at the strike (it restarts the cross-fade and the travel); waiting for
  the strike to move at all (the tap must answer within a frame).
- **A held ball is drawn in the gloves, a ball's radius beyond them along the reach line** (head through
  hands). On these bodies an arm is about as long as the head is wide, so from behind the hands only just lead
  the head however the trunk is tipped (`TUNING.handLead` already does what the skeleton allows). The ball
  leading the gloves is what makes a catch read hands-first from both cameras. Rejected: a lower keeper camera
  (the taker and the ball then sit behind the bar: the seat was set at 5.8 m so they clear it); a closer one
  (the whole goal must stay in the picture to be tapped, which fixes the keeper's size in portrait at about
  goal width / 3.4); longer arms for keepers (changes the owner's characters); a per-game pose.
  Still weak: a missed dive seen from behind is a head and a trunk, and a smother seen from the spot is the
  crown of a head.
- **The cast is built in slices at an automatic level, never below low.** `Kit.figure.build(..., { level:
  'auto', least: 'low', pixels, sculpt: 'steps' })`, settled by `Kit.slices` (kit/flow.js: jobs given what is
  left of a frame's slice, 5 ms here), the cast before the supporters; a character is not drawn until its
  surface is ready. `least` is new (kit/figure-detail.js `detailFor(pixels, shown, least)`): at `far` the
  keeper seen from the spot (55 texels) had skin through the hair and a smeared face (sheet kept); far is a
  crowd's level. Rejected: showing the rigid stand-in while sculpting (about 100 draws a figure for a few
  frames and a visible change of body); a fixed level per grain (what it replaced: the keeper and the taker
  need different levels, and the flight cut changes both).
- **Front rows are sculpted, the terrace behind stays cards.** Two tiers of `Kit.figure.crowd` at `far`, one
  look per shirt ramp of the ground (six instanced crowds an end, a top in the ground's dye), cards until a
  look is sculpted. Cost at the first ground: 12 draws and about 55 k triangles for 56 people against 1 draw
  and 0.9 k for cards; every seat sculpted would be 290 k on the full ground, the whole phone budget, for
  figures 12 texels tall. Rejected: all sculpted; none (the owner asked for more detail and the front row is
  where it shows). Missing layer: a crowd of mixed looks in one draw, and a level under `far` (a few hundred
  triangles) for people this small.
- **A texel has a size at every depth** (kit/look-settings.js `texelSlope`, `texelWorldAt`, `stampGrowth`;
  kit/look-toon.js; kit/look-view.js). `uTexelWorld` was 0 under a perspective camera, which switched off the
  least-size and drop rules of face layers in every perspective game. The view now also sets `uTexelSlope`
  (world units per texel per unit of depth) and a stamp measures itself at its own centre's depth, with the
  model's scale counted (a figure scaled 1.6 has layers 1.6 times as big; the orthographic case ignored that
  too). Rejected: one texel size taken at the scene's middle depth (wrong for the far keeper and the near taker
  at once); a size per figure through the anchor uniform (stamps in instanced crowds have no anchor of their
  own). Ink depth steps and dither still read `uTexelWorld` alone: under perspective they stay unscaled, and
  the game sets its dither from its grid.
- **Revisit if** a far level with hair that holds arrives (then drop `least` here), or the crowd layer above.

## Importing part of the kit: files declare their layer and needs; the order and one-file bundles are generated

- **Options.** Rewrite every file as an ES module with `import` / `export` (the standard form; but every tool
  loads files into a `vm` sandbox, the demo page has no build step, and over a hundred files change before a
  single one can be imported). A hand-kept manifest of files and their needs (a second home for a fact the file
  itself owns; the two drift). Derive needs only by scanning code for `Kit.x` (no declaration to keep; but a scan
  is a heuristic and cannot be the source of a load order). Keep the classic scripts and have each declare
  `@layer` and `@needs` in its opening comment.
- **Chosen.** The declaration. `tools/dev/modules.js` generates the load order of any selection from it and
  writes the selection as one script with a private `window`, run in Node (`load`) or imported by a page
  (`bundle`); the scan is the check on the declaration (`checkKit`, rules listed in `kit/README.md`).
  O(files + needs) per selection.
- **Evidence.** `bun tools/test-modules.js`, Node part: dice, sight and shared state load alone and work, no new
  global, two loads are separate kits; each rule is broken in a copy of `kit/` and reported. The page part of
  the same file (the selection as one ES module in a headless page, results equal to Node's) has not passed:
  the browser Bun's Playwright asks for is not installed on the machine it was written on.
- **Revisit if.** A file needs the real `window` and privacy at once (a browser-layer selection), or the tools
  stop loading files into a sandbox, which removes the first objection to ES modules.

## `Kit.rng` in its own primitives file

- **Options.** Leave it in `kit/loot.js` (no change; but `Kit.dice` needs it, so dice alone brought the loot,
  inventory and stat-modifier code and, through them, `kit/model.js`). Have dice take a generator and default to
  none (breaks `Kit.dice.roll(notation)`). Move it to `kit/rng.js` in the primitives layer.
- **Chosen.** `kit/rng.js`. `Kit.rng` keeps its name, signature and sequence; a selection of `dice` is core, rng, dice.

## `Kit.odds`: exact distributions as plain values, with the roller's explosion cap as part of the answer

- **Options.** Estimate by rolling many times (no maths to get wrong; but "79.75%" becomes "about 80%", the answer
  flickers with the seed, and a rare total reads as impossible). Cut an exploding die off at a chosen depth and
  state the error (simple; but it is a second description of the roller that disagrees with it in the tail).
  Count what the roller itself does: a group is some dice on the top face and some on lower faces, and the chance
  of each make-up has a closed form that includes the stop after `Kit.dice.LIMITS.EXPLOSIONS` extra dice. For the
  interface: a function per question (`hitChance(bonus, target, advantage)`; every new rule is a new function), or
  a distribution as a plain value with a few operations over it.
- **Chosen.** The count of what the roller does, so the bound on exploding dice leaves no error against
  `Kit.dice.roll` (float rounding only), and a distribution as frozen `{ min, max, chances }` that `add`, `negate`,
  `highest`, `lowest`, `branch` and `chance` take and return; every call also accepts notation, a plan or a whole
  number. A keep rule is split by the lowest kept face, O(sides^2 x keep^2); a stage over `Kit.odds.LIMITS.WORK`
  steps is refused by name instead of left to run, which is the one way a plan the parser accepts goes unanswered
  (a large keep rule on large dice, such as `100d1000kh50`).
- **Evidence.** `node tools/test-odds.js`: hand-worked values; equality to nine significant figures with an
  enumeration of every face sequence of the real roller for 36 small plans, exploding and kept ones included;
  200,000 seeded rolls of each notation form within five standard errors. Nineteen single-line changes to
  `kit/odds.js`, made in a copy, each turn a test red.
- **Revisit if.** A game needs the large keep rules that are refused (a transform-based sum would lift the limit
  at the cost of exactness in the tails), or the joint odds of a total and one die's face (a critical hit that
  also depends on the total), which `branch` covers only when the face is rolled as its own source.

## Kit layers: seven, the six plus `screens`; a file sits where the highest thing in it sits

- **Options.** Keep the six (no change; but the galleries, workbenches and the character creator are whole
  screens, neither adapters nor the shell, and filing them by subject put files that draw under pure headings).
  A layer per subject, eleven (bodies, movement, components, creator and the rest each their own; but that
  mirrors the README headings, puts families that do not rest on each other in an order, and adds no rule that a
  file's `@needs` does not already hold). Seven: the six plus `screens`, between `adapters` and `shell`.
- **Chosen.** Seven (`kit/layers.json`). `Kit.body`, movement and the pure halves of the figure and the creator
  are compositions; `dev` and `ui/menu` sit in `shell`. A file that holds a component or a screen sits in that
  layer even when part of it is pure (`creator-perform`, `body-proof`). `@optional` is for a guard that runs
  where the name is called; a guard that runs once as the file loads is a need, because a selection's order
  comes from needs alone. Two helpers that need THREE left their pure files (`place-pointer.js`,
  `paint-mesh.js`) rather than those files being called browser files.
- **Evidence.** Needs were read member by member from the code (467 pairs, none upward, no circle). Each of the
  78 files in the three lowest layers loads alone in Node; each of the 125 loads alone in a headless page with
  every name it uses and defines present; the whole kit in an order generated from the declarations defines the
  same `Kit` and registers the same screens and games as `index.html`'s order. `node tools/dev.js modules`
  reports 190 findings on these declarations: it credits a member of a name several files add to (`Kit.body`,
  `Kit.ui`, `Kit.figure`, `Kit.creator`) to the first of those files by file name, refuses three aliases of
  such a name and `dev.js`'s wrapper, and reads a callback parameter named `document` in `net-claude.js` as the
  page's.
- **Revisit if.** A file in `compositions` needs to be kept from using another family (bodies from loot, say):
  that is the rule a layer of its own would add.

## A name many files add to: a member resolves to the file that adds it, the name itself to any declared need that defines part of it

- **Options.** Credit the whole name to one file, the first by file name (what the check did: 190 findings on 125
  true declarations, and the wrapper in `dev.js` owned every `!Kit.ui` guard). Name an owner file per shared name
  that every user declares (but `Kit.body`, `Kit.creator` and `Kit.figure` have no creator: each file makes the
  name when it is absent, so an owner would be a need the code does not have). Resolve by member and require the
  creating file for every bare use (a guard beside a member use would then force a second need that loading does
  not require). Resolve by member, and let any declared need that defines part of the name satisfy a bare use.
- **Chosen.** The last (`resolveUses` in `tools/dev/modules.js`; *A name many files add to* in `kit/README.md`).
  A file that defines part of a name either creates it or is itself checked to rest on one that does, so the name
  exists when the user loads. When no declared need defines any part, `undeclared-use` lists every file that
  does. A file's own definition satisfies its own bare use, except where it took hold of the name first (a
  wrapper rests on what it wraps). For `unused-need` a bare use counts toward the declared creator, so a file
  that only adds members is used when one of its members is read. Definitions are read from tokens, so
  `Kit.x = Object.assign(Kit.x || {}, { ... })` and literals over many lines give their top-level keys. A selection
  places a selected `@optional` file first (`loadOrder`); a page is repaired by needs alone (`needsOrder`), because
  placing `shell` ahead of `dev`, which uses it optionally, puts it ahead of the games it lists.
- **Evidence.** `node tools/dev.js modules`: 190 findings to 0 with one declaration changed (`ui/gallery` no
  longer needs `ui` once it stopped holding `Kit.ui` whole). 771 of 795 member uses resolve to the file that adds
  the member; the other 24 are members of names one file defines. Each of 16 mutations of a copy of the real kit
  (a need dropped from a user of `Kit.body.x`, `Kit.ui.x`, `Kit.figure.x`, a sibling declared instead, the wrapper's
  need dropped, an alias restored) goes red; `tools/test-modules.js` proves each rule on a fixture kit with an
  accept arm. 78 of 78 pure files load alone in Node and 125 of 125 in a headless page.
- **Revisit if.** Two files add the same member (the check accepts either), or a shared name held under a local
  name is passed along instead of called (the check sees a member read through the local name, not a hand-off).

## `Kit.dice`: exploding fudge dice (`4dF!`) are refused by the parser

- **Options.** Leave it (the `!` stays in the text every screen shows and the roll never obeys it). Drop the `!`
  quietly from the canonical text (the text and the roll agree, but the player who typed it is not told). Explode
  on +1 (no table plays fudge dice that way, and it would move the mean of a roll that was 0 until now). Refuse it
  in `parse`, naming the group and the fix.
- **Chosen.** Refuse: `fudge dice cannot explode, so "4dF!" would roll as plain fudge dice; fix: write "4dF"`.
  This changes a call that was broken: `parse('4dF!')` returned a plan until now, and no file in `kit/`, `games/`
  or `tools/` used it outside the odds tests. `Kit.odds` refuses the same in a plan made by hand; `roll` trusts
  its plan and rolls such a hand-made group as plain fudge dice, as before.

## `Kit.dice.range`: the bounds include explosions, up to the roller's cap

- **Options.** Leave `max` ignoring explosions and say so (a roll of `3d6!` can exceed a "max" of 18). Refuse an
  exploding plan (a caller then needs a second path for a notation the roller accepts). Return `Infinity` (true of
  an ideal die, false of this roller, and not a number a view can print). Count every bonus die `roll` allows.
- **Chosen.** Count them: with no keep rule the highest total is (dice + `LIMITS.EXPLOSIONS`) x sides, and a
  one-sided exploding die has that as its lowest total too; a keep rule bounds the dice that count as before.
  This changes a call that was broken, and only for plans with `!`: `range('3d6!').max` was 18 and is 318, the
  same `max` as `Kit.odds.of`. Nothing in `kit/` or `games/` calls `range`. `node tools/test-odds.js` holds
  `range` to the lowest and highest total of an enumeration of the real roller for 36 plans.

## `Kit.dice`: a group that keeps none of its dice (`4d6kh0`, `4d6dl4`) is refused by the parser

- **Options.** Leave it (four dice are shown, all dropped, and the total is always 0: a typing slip that rolls).
  Read it as "keep all" (changes what was rolled without saying so). Refuse it in `parse`, naming the group and
  the fix.
- **Chosen.** Refuse, for every spelling that keeps nothing (`kh0`, `k0`, `kl0`, and dropping every die):
  `"4d6kh0" keeps none of its 4 dice, so it would always total 0; fix: keep at least 1, or drop at most 3`. This
  changes a call that was broken: these parsed until now, and nothing in `kit/` or `games/` relied on it.
  `Kit.odds` refuses the same in a plan made by hand; `roll` trusts its plan.

## `Kit.odds`: a chance is exactly 1 only when certain, and exactly 0 only when impossible

- **Options.** Leave `chance` as it was (its sum was capped with `Math.min(1, ...)`, so a comparison that can
  fail read as certain once what was left fell below about 1e-16: `chance('30d4', 'above', 30)` was exactly 1,
  while `percent` promises never to print an uncertain thing as 100%). Return exact fractions (true, but every
  chance in the file is a float and a view prints floats). Hold the sum by what is known apart from it.
- **Chosen.** Hold it: `chance`, the cumulative rows of `summary` and `outcomes` count the totals that can
  happen, and only when all of them (or none) meet the comparison is the answer 1 (or 0); otherwise it stays
  between `Number.MIN_VALUE` and the largest float below 1. This changes results that were wrong: the values
  that were exactly 1 without being certain are now just under it, and a total inside a range that never happens
  (`1d6!` on 6) no longer counts toward certainty either way.

## One group's face beside the total: `terms` in `Kit.dice`, `outcomes` in `Kit.odds`; `natural` unchanged

- **Options.** Give `roll` an option naming the die size `natural` reads (still one face of one group, and an
  option for one caller). Have `branch` hand its function the face as well (a distribution has no groups, so it
  works for notation only). An odds call that takes a plan and a group number and splits by it (the kit would
  then own "total = face + rest", signs included). Name what was already there and add the one missing piece.
- **Chosen.** The last. A landed roll already keeps each term apart, so "what a group showed" is
  `terms[i].subtotal`, for dice of any size; `Kit.dice.terms(plan)` gives each term as a plan of its own, and
  `Kit.odds.outcomes(rolls, outcomeOf)` gives the chance of each outcome of a function that reads one value per
  independent roll. A natural-20 rule is that function over `Kit.dice.terms(plan)`, and the same function reads
  a landed roll; doubles and opposed rolls with ties fall out of the same call. `natural` keeps its meaning (the
  kept face of the first d20 group) for existing callers. Cost: the product of the rolls' widths, held to
  `LIMITS.WORK`; rolls a rule does not tell apart are added into one first.

## `Kit.dice.roll`: a random source that gives a face the die does not have is refused

- **Options.** Trust the source, as before (`{ int: () => 99 }` landed a 99 on a d20, and an index off a fudge
  die gave a total of `NaN`). Clamp the value into range (hides a broken source and biases the ends). Refuse it.
- **Chosen.** Refuse, naming what was given, the range asked for and the fix. This changes a call that was
  broken: such a source used to roll. A source is now called as `rng.int(low, high)` on its object, so one whose
  `int` reads its own fields works; nothing in `kit/`, `games/` or `tools/` passed a source out of range.

## `Kit.odds.COMPARISONS` and `holds`: the comparisons are data an importer can list and reuse

- **Options.** Keep the table private (an importer asked `chance(17, 'atLeast', 15) === 1` to compare two
  numbers, and restated the five names in its own types). Export only the table. Export only `holds`.
- **Chosen.** Both: the frozen table, so the names can be listed and a rule checked against them, and
  `holds(value, comparison, target)` for a number that has already landed, with `chance`'s own error for a name
  that is not a comparison.

## Types for a bundle: generated from the docstrings by the type checker, never written by hand

- **Options.** Run `tsc --declaration` on the bundle (measured: `Kit` comes out `any`, because the functions
  live in closures and are attached to a global). Hand-written `.d.ts` files (a second home for every signature;
  125 files). Our own docstring-to-TypeScript translator (the docstring type syntax is the type checker's own,
  and a second reading of it would drift). Reduce each file to a stub of its docstrings over empty functions
  and let `tsc` translate the stubs in memory.
- **Chosen.** The stubs: `declarations(kit, names, typescript)` in `tools/dev/modules.js`, and
  `bundle --types` on the command line. `typescript` is passed in, so the kit still runs with no dependency.
  `Kit` is declared closed: a name outside the selection is an error; a name the kit defines without a
  docstring is `any`. Each file's typedefs sit in a namespace of their own (`Types.dice.RollResult`), so two
  files may use one type name.
- **Evidence.** `tools/test-modules.js`: beside a bundle of dice and odds, seven misuses are type errors and
  the right calls beside them are not, under `strict`; with an untyped `Kit` beside the same bundle none of the seven is
  caught. The whole kit (125 files) gives a well-formed file in under a second; 52 type faults in it are
  docstrings that name a type no typedef in their file declares (mostly `THREE.*`).
- **Revisit if.** The kit's files become ES modules, which the type checker can read directly.

## An importer's layer check: the kit reads the imports, the importer keeps the rules

- **Options.** Point `checkKit` at ES modules (its rules are about `@layer` tags and uses of a global `Kit`;
  none carries over). A `checkLayers(folder, table)` in the kit shaped on the first importer's table (which
  folder is a layer, what its interface file is, what a test may load and where the bundle lives would each be an
  option for one caller). Hand over only the tokenizer (every importer then writes the same statement reader,
  and the first one written by pattern let seven spellings through). A reader of one module's imports.
- **Chosen.** The reader: `importsOf(text)` in `tools/dev/source.js`, from tokens, giving every import with its
  kind and line and every load with no path to read by form. `require('clikit')` hands it over with
  `readSource` and `tokenize`. A layer check is then a rule over a list, and stays with the project whose
  layers they are.
- **Revisit if** a second importer writes the same rules: then they are generic and belong here.

## What an importer needs: the `files` list of package.json, held by a test

- **Options.** State the paths in `kit/README.md` only (prose nothing checks; the next `require` added to
  `tools/dev/modules.js` makes it false). A constant exported from the module (readable only after the files
  are already in place). The standard `files` field.
- **Chosen.** `files`: `kit`, `tools/dev/modules.js`, `tools/dev/source.js`. `tools/test-modules.js` copies
  exactly those paths and package.json elsewhere and loads a selection from the copy, so a new file the module
  needs fails the test until it is listed.

## The API reference reads members added to a name that already exists

- **Options.** Leave `kitExports` reading only `Kit.name = { ... }` (every member added with
  `Object.assign(Kit.name, { ... })` or `Kit.name = Object.assign(Kit.name || {}, { ... })` was missing from
  `kit/API.md`, and would have been `any` in the declarations: all of `Kit.body`, `Kit.net.guarded`). Read them
  in the declarations only (two readers of one fact).
- **Chosen.** Teach `kitExports` those spellings and `Object.freeze({ ... })`. `kit/API.md` gains the entries,
  and the code-standard lint, which reads the same list, now sees them: 409 warnings became 455, each a member
  that was already undocumented.

## `Kit.dice.integersFrom`: the roller's reading of a random source is public

- **Options.** Leave it private (an importer that draws faces the same way, to replay dice a player threw,
  restates it, and the two drift). Export it as `integerSource` (a name for what it is to the roller, not what it
  gives). Export `integersFrom(rng)`.
- **Chosen.** `Kit.dice.integersFrom(rng, askedBy)`: `(low, high) -> whole number`, refusing a source that gives
  anything else, with `askedBy` naming the caller in the error. `roll` uses it, so there is one reading.
- **Cost.** `roll` with no source at all now fails when called, by name, where it used to fail at the first die.

## Route steps cost what the distance rule counts

- **Options.** Keep 1.5 a diagonal whatever the rule (a route under `equal` or `manhattan` then disagrees with
  the ruler laid beside it). Search over (cell, parity) so 5-10-5 is exact (twice the states for a half-cell
  difference on odd diagonals). Take the weight from the rule: `rule.between(0, 2) / 2`.
- **Chosen.** The last: 1, 2, 1.41 and, for `alternating`, the 1.5 average it always was, so a caller who names
  no rule sees no change. A rule added to `Kit.measure.RULES` is followed with no code here.
- **Revisit if** a table needs the exact 5-10-5 cost of a route, not its average.

## Walls on cell boundaries: plain rows, indexed by `Kit.edges`

- **Options.** Double the grid (every boundary a cell: four times the cells, and every caller's coordinates
  change). Wall flags on each cell's value (the grid's cells belong to the caller; sight would need to know
  their shape). Rows `{ x, y, side, blocksSight, blocksMove }` beside the grid, indexed once.
- **Chosen.** Rows, indexed by `Kit.edges(rows)` into one byte a cell (which of its north and west sides stop
  sight, which a step), so a question is an array read. A window, a curtain and a door are the two flags; an
  open door is the row with both off. `fov`, `los` and `route` take the set as `edges`; with none they run the
  code they ran before (measured: `sight.fov` 86,091 to 87,863 ops/s, `measure.route` 3,329 to 3,325: noise).
- **Evidence.** In one realm, as a page runs it: a step asks in 0.5 to 4 ns, a line 8 cells long in 22 ns.
  Hashed keys in a `Set` cost 137 ns a step and made a route with harmless edges four times slower.

## Sight across edges: the cell scan, then one exact line per lit cell

- **Options.** Teach the shadowcast's slopes about edges (edges do not fill a cell, so the scan's rows no
  longer split cleanly, and symmetry would have to be proved again). Cast a ray per cell (O(r^3), and not
  symmetric by itself). Keep the symmetric scan for cells and keep a lit cell only if the line between the
  two cell centres crosses no blocking edge.
- **Chosen.** The last. The line is tested in whole numbers (doubled coordinates), so it reads the same from
  either end: A sees B exactly when B sees A, asserted on random caves with random walls. Through a grid corner
  a line is stopped only when edges lie on both sides of it (a wall's joint, a room's corner) and passes a
  wall's free end; a diagonal step is stopped by any edge at the corner. A solid cell is shown when the open
  cell in front of it is seen, so a wall behind a thin wall stays dark.
- **Cost.** O(r) more per lit cell. Measured in one realm: radius 8 in a cave 4.6 to 11 microseconds, radius 30
  in an open room 0.26 ms. Paid only by boards that have edges which block sight.

## Grid searches tell their test where a step comes from

- **Options.** Give `Kit.grid` an `edges` option (the grid would know about walls, a layer above it). Flood on
  a grid of the caller's own. Pass `(value, x, y, fromX, fromY)` to the test `flood` and `path` already take.
- **Chosen.** The two extra arguments. A test that ignores them is unchanged (measured: `grid.path` 8,054 to
  7,994 ops/s, `grid.flood` 5,208 to 5,231), and `Kit.tabletop.arrivalCells` refuses a step across a wall with one line.

## The largest board is a table's option: `Kit.tabletop.configured({ boardMax })`, 40 by default, 128 at most

- **Options.** Raise `LIMITS.BOARD_MAX` (every table then accepts, from any peer, a scene sixteen times the
  size it was built for). Let a caller change `LIMITS` (shared by every table in the page). A factory that
  builds the whole tabletop (the docs and types tools read module-level functions, and would lose them all).
  Thread a table's limits through the functions that measure in cells and bind them in `configured`.
- **Chosen.** The last: `configured({ boardMax })` returns the same names bound to its bounds, range-checked
  from 4 to `LIMITS.BOARD_CEILING`; `Kit.tabletop` is the table with no options and is unchanged.
- **Why 128.** No single message is the limit: a map row is one string and an edge row two, a few hundred
  bytes of 4,000. The limit is the whole board at once. Keys: one per row and one per row with edges, sent at
  20 a second, so 13 s to share a full 128 and 26 s for 256. Rebuild on every door (one realm, measured):
  0.08 ms at 40 a side, 0.8 ms at 128 (1.8 ms with a wall on a tenth of its boundaries), 3.1 ms and 7.9 ms at 256.
- **Cost.** `boardOf` reads the legend and the edge rows even when a scene has neither: 70 to about 80
  microseconds at 40 a side.
- **Revisit if** a table needs more than 128: send the rows over more than one frame and rebuild only the rows
  a key touches.

## A scene's terrain and edges are keys of the scene

- **Options, terrain.** Register kinds in the page (`TERRAIN.x = ...`: not shared state, so screens can
  disagree). One legend value per scene (grows with the kinds, towards the message limit). One key per
  character: `terrain/<sceneId>/<code>`.
- **Options, edges.** One key per edge (thousands of keys on a walled map; minutes to share). One value for all
  of a scene's edges (past the message limit at 128). Two strings per board row, in the map's own characters:
  `edge/<sceneId>/<row>` = `{ north, west }`.
- **Chosen.** The per-character legend and the per-row edge strings: a row is looked up in the scene's legend,
  then the built-in table, then is solid. An edge door is `door/<sceneId>/<x>.<y>.<north|west>`, opened by a
  player whose piece stands on either cell it separates. Only a game master writes legends and edge rows.
- **`boardEntries`** is the writer for a board made elsewhere, so an importer spells no key and picks no
  character; `boardOf` reads it back the same, asserted cell by cell.

## A bound on the work of exact odds: `Kit.odds.cost` counts first, `Kit.odds.configured({ mostSteps })` refuses

- **Met.** A product showing the odds of a roll a player sent could be held for seconds by one short message,
  all inside `Kit.dice.LIMITS`. Measured: nine rolls of `20d100` took 0.9 s to add and 2.7 s more in `outcomes`;
  `100d1000kh28` 19.8 s; eight `100d1000!` 18.6 s and then a refusal. `LIMITS.WORK` bounds one stage, a call has
  many, and its count for a keep rule leaves out a factor of about keep / 3.
- **Options.** Tighten `LIMITS.WORK` and its keep count (refuses plans that are answered today). A `mostSteps`
  option on each call (`add`, `highest` and `lowest` take any number of rolls and have nowhere to put it; a call
  that forgets it is unbounded). A deadline on the clock (not pure, differs by machine, and cannot refuse before
  working). The count alone, left to the caller to compare (enough, but every product repeats the comparison at
  every call). The count, and the same calls bound to it by a factory, as `Kit.tabletop.configured` binds a board
  size.
- **Chosen.** The last. `cost(rolls)` gives `{ of, add, highest, outcomes }` in steps (one chance worked out, the
  unit of `LIMITS.WORK`), from sizes alone: each count follows the loops of the function it prices, a roll still
  to be worked out is counted at its full range, so the count is never under what is done. `configured({ mostSteps })`
  returns every name of `Kit.odds` with each call that works rolls out held to that count: answered as `Kit.odds`
  answers, or refused before a step is taken. `branch` learns its outcomes one at a time, so it counts as they
  arrive and stops at the first too many. `mostSteps` is a whole number from 1; named but not a number it is
  refused, so a bound nobody set cannot read as one. Calls on `Kit.odds` itself are unchanged, `LIMITS.WORK`
  included.
- **What the count covers (audit).** The first count priced only the chances worked out, and a call inside a
  bound of a million could still take seconds. Three kinds of work were added, each from sizes alone. `highest`
  and `lowest` hold every roll against the best so far: `20d1000` beside ten thousand numbers was 219,810 steps
  and took 5.2 s (now 800,499,910; `cost(...).highest`, four chances read at each total). `outcomes` copies the
  values fixed so far at every level of its walk: `d100`, `d100` and a thousand numbers was 121,200 steps and
  took 16 s (now 5,025,241,500; the order of the rolls matters). Reading a roll is a hundred steps (0.4 to 2.6
  microseconds measured): ten thousand numbers to add were 19,999 steps (now 1,019,999). Rejected: one constant
  factor on the old count (the under-count had no ceiling: it grew with the number of rolls); refusing long lists
  by a limit of their own (a second bound to set and explain, and `outcomes` of twenty coins is fine); pricing a
  made roll again each time it is read (`add` of two sums would pay for them twice).
- **By name.** A refusal is an `Error` whose message names the call and `mostSteps`, and which carries
  `overMostSteps: { call, steps, mostSteps }`, frozen plain data; no other error of the kit has that field, so a
  product tells the refusal apart without reading words that may be reworded. Rejected: matching the message
  (what the first version left a product to do); an error class (the kit has none, and `instanceof` fails across
  the realms the kit is loaded into by tools and pages); a `code` string (a second vocabulary to keep in step
  with the call names); a predicate `isOverMostSteps(error)` (one more public name for one field read). A product
  that would sooner decide than catch asks `cost`.
- **Also fixed.** `highest` and `lowest` walked every total between two rolls far apart (`highest('d6', 1e9)`:
  2.5 s; with 1e15, no end). The chances under the answer are now summed from the one roll that has them: same
  answers to the bit (3,042 pairs against the commit before), 0.1 ms.
- **Evidence.** `node tools/test-odds.js`: the count equals a walk of the same loops for 55 plans, and is at
  least the sums, comparisons, levels and rule calls the real calls make; each of 12 call shapes is answered at
  exactly its count and refused one step under; a refused call calls no rule, and five refusals of calls that
  took 0.2 to 19.8 s take 0.4 ms together. Asking `cost` takes 0.003 ms for a roll a table writes and 2.1 ms for
  the slowest notation found (eight terms of `99d9!k98`). The audit held the count three more ways, outside the
  kit's tests: against loop counters put into a copy of the kit (871 plans and 75 calls of `add`, `highest`,
  `lowest`, `outcomes` and `chance`: never under; a refused call took no step); against the clock over 71 calls
  (a step is 1 to 23 ns for large rolls); and by the slowest call each of 33 shapes allows inside a million steps:
  at most 23 ms for one roll of notation, 32 to 104 ms for lists of hundreds or thousands of tiny rolls. 57 changes to the code of the bound,
  each made alone in an export, each turned a test red or ran past a limit the unbroken copy finishes well inside.
  Unbounded calls answer byte for byte what they did before the bound (4,844 lines of results and seeded rolls).
- **Not counted, measured.** Small groups spend their time setting up, so a counted step costs up to 82 ns there
  (`100d2!`: 5,301 steps, 0.43 ms). A roll already made counts nothing when a call reads it again (`summary` of
  one a thousand totals wide: 69 microseconds), and a roll made under a bound is no wider than that bound. Each
  chance passed in from outside and each term of a plan made by hand count one step and take 0.1 to 0.2
  microseconds (a million of either inside the bound: 0.1 to 0.3 s); neither comes from notation, where the
  parser stops at twelve terms. A refusal reads every roll it is handed first, about a microsecond each.
- **Revisit if.** Exact odds for large keep rules are wanted quickly: summing the dice above a threshold one die
  at a time, instead of afresh for each count, makes `sumOfHighest` O(sides^2 x keep^2) with the same answers
  (about nine times faster at `kh28`), and `keepSteps` must then follow it. Or a product needs one budget across
  several calls: `cost` is the piece to build it from.

## A bundle in a page: the page's `window` for every file but the one that creates `Kit`

- **Met.** A selection holding `sfx` or `ui/core` could not be used in a page: every file was handed one empty
  `window`, so `window.addEventListener` threw and the component libraries on the page were never found.
- **Options.** Make `window` the page's global object and take `Kit` off it again once `core.js` has run (the
  kit sees the page as it does under script tags; but `Kit` is on the page for a moment, a page whose own `Kit`
  is read-only or an accessor breaks the import or is handed the kit, and every bundle on a local page turns
  `Kit.isDevelopment()` on). A `Proxy` that reads through to the page and keeps the writes (a browser refuses
  a native method called on a stand-in, binding every function to the page breaks `htm`, which reads its own
  `this`, and the kit would run in a world no other test runs). Rewrite the first line of `core.js` in the
  generated text (a second reader of one spelling). Have `core.js` ask where to put `Kit` (a piece that knows
  who loads it). Give `core.js` alone a `window` of its own, and every other file the page's.
- **Chosen.** The last. `core.js` is the only file that writes to `window`, and writes only `Kit`; it is a
  primitives file, bound to run without a browser, so it gives up nothing it may rely on. Its two reads of
  `window` (in `Kit.isDevelopment`) stay private, so a bundle is not in development: what it was before.
- **Cost.** `window.Kit.name` in any other file would find the page's `Kit`, or none. No kit file spelt it, and
  `checkKit` now refuses it (`indirect-use`), with `globalThis.Kit.name`, which no bundle ever served.
- **Evidence.** `tools/test-modules.js`: a real page that counts every write of `window.Kit` imports the bundle
  of dice, tabletop, sfx and ui/core with none, draws a view through the page's libraries and is left without a
  `Kit`; the same holds without a browser, on a stand-in page.
- **Revisit if.** An importer wants the kit's development warnings in a bundle: `Kit.isDevelopment` then has to
  be told by the page some other way than through `window`.

## A selection with page files: one script for a page and for Node, and `@page` on a file that cannot load without one

- **Met.** In Node, `load` and an imported bundle threw for any selection that reached `sfx`, which 32 of the 47
  files in the browser layers do, and the pure files of the selection went down with them.
- **Options, which files wait for a page.** Every file of a layer that needs a browser (no declaration; but 15
  of them load without a page today, `theme` and its token table among them, and would vanish from every Node
  load). Catch whatever throws (hides real errors and leaves names half made). Guard each read of the page
  inside the files (`shell` cannot be guarded: it is the page). A declaration, `@page`, on a file that cannot
  load without a page, with every file that needs one waiting beside it.
- **Options, what `load` promises.** Refuse a selection that holds a page file, by name (a project that keeps
  one selection for its page and its tests could not load it). Run what a page runs, less the files that wait.
- **Chosen.** `@page`, on `sfx`, `shell` and `ui/core`: reached alone, each throws or defines nothing. `load`
  runs the script `bundle` writes, so the two promise one thing: where there is no page the waiting files are
  not run, their names are absent, and the script's opening lines say which they are.
- **Evidence.** `tools/test-modules.js`: every kit file, alone and all together, loads in Node without a throw
  or a warning; each of the three declarations, taken away with the page files beneath it stood in for, makes
  its file throw or warn; `@page` in a layer that runs without a browser is a `needs-browser` finding.
- **Not held.** That a file declares `@page` only when it must, beyond those three.
- **Revisit if.** A view is to be tested without a page (`Kit.ui.html` needs none itself): `sfx` then guards
  its two listeners, and `ui/core` takes the libraries from wherever a test puts them.

## Third-party libraries: a file declares the globals it reads (`@libraries`), and `kit/libraries.json` says which script defines each

- **Problem.** `ui/core` reads Preact, its hooks, htm and signals off the page as it loads. The scripts sat in
  `vendor/ui`, outside what an importer is sent, and nothing said which a selection needs or in what order, so
  the importing product kept a list of five paths by hand, keyed by kit file.
- **Options, where the fact lives.** A list in each importer (stale the day a file reads one more library; nothing
  checks it). A list in `tools/dev/modules.js` keyed by kit file (a second list beside the file's own
  declaration). No declaration, the reads derived from the code alone (a reader of the file's header cannot see
  that it needs a page library, and it would be the one need a file does not state). A tag in the opening
  comment, held to the code by the check, as `@needs` is.
- **Options, what the tag's words are.** Script paths (`vendor/ui/htm.umd.js`: long, and moving or upgrading a
  script edits every file that reads it). Names of the kit's own (`hooks`: one more name to map onto the one
  the code spells). The global the script defines (`preactHooks`: exactly what the code reads as
  `window.preactHooks`, so the check compares like with like).
- **Chosen.** `@libraries <global...>`: the libraries the file's own code reads. `kit/libraries.json` has a row
  for each script the kit ships: `global`, `file` (from the package root) and `needs` (the globals its wrapper
  reads as it loads), so a file never declares a library that only another library reads.
  `libraries(kit, names)` walks the selection's load order and returns `{ global, file }` rows, each after what
  it needs. Rows, not bare paths: a caller can test `window[global]` once a script has loaded, and a row can gain
  a field where a string cannot. `vendor/ui` joins `files` in package.json.
- **The check.** The three rules that hold `@needs` hold `@libraries` too (`unknown-need`, `unused-need`,
  `undeclared-use`), not three new ones: they ask the same questions of one more tag, and the report's rule
  column stays as wide as it is. A read is `window.name` (also `globalThis`, `self`), `const { name } = window`,
  or the name alone unless the file binds it. A fault in the table itself is filed under `(libraries)`.
- **Not covered.** `THREE` and `CANNON` are not rows. Three's add-on scripts (the post-processing passes) each
  add members to the one global `THREE`, which a table of one global to a script cannot tell apart from what a
  file reads, and the two libraries are 1.8 MB under `vendor/` that no importer has asked to be sent.
  `libraries` answers for the rows of the table, and `kit/README.md` says so.
- **Evidence.** `tools/test-modules.js`: an importer's copy (the `files` paths and nothing else) names the five
  scripts, holds them, and loads them in the order given, each defining its global, and fails in the opposite
  order or with one script missing; each row's `global` and `needs` equal what its script's own wrapper reads;
  with a browser, the same scripts load as script tags in the order given and raise errors reversed, and the
  page that proves the one bundle of dice, tabletop, sfx and ui/core loads the scripts `libraries` names for
  that selection, so that proof fails when the call names too few, or names them in the wrong order. Each of
  the three rules is broken in a fixture and in a copy of the real kit, with an accept arm beside it.
- **Revisit if.** An importer selects a 3D or physics file: add the rows and `@libraries THREE` to the files
  that read it (the check already reads a bare name), and give a row a way to say it adds to another row's
  global.

## Theme token defaults: one table in the theme, put on the page by every stylesheet that reads it

- **Problem.** The kit's CSS reads eighteen of the theme's tokens (`--ink`, `--panel`, `--accent` ...) and
  `--hot`, which no table listed. The only place any of them had a value was the demo page's own `:root` rule, so
  on a page that loaded the components and set no rule of its own every declaration that read one was dropped
  (304 of the kit's 418 token reads, in 18 files).
- **Options.** A table in `kit/ui/core.js` naming every token a component reads (a second home for `--ink`
  beside `Kit.theme.TOKEN_DEFAULTS`, which `resolve` and `clear` already use, and a third for `kit/views.js`,
  which needs no component). Leave the theme `@optional` for the components and install its defaults only when
  the page happened to load it (a selection of `ui/button` alone still draws without tokens). The theme owns the
  table and puts it on the page; the files that read it need the theme.
- **Chosen.** The last. `TOKEN_DEFAULTS` gains `--hot` and `--accent-soft` (written from `--accent`, so a skin
  gets a wash that matches); `Kit.theme.installDefaults()` writes the table once as `:where(:root) { ... }`, and
  `kit/ui/core.js` and `kit/views.js` call it as they install their own rules and now `@needs theme`. `:where`
  has no specificity, so a value the page gives a token on `:root`, `html` or `body` wins wherever its stylesheet
  sits. The `--ui-*` and `--view-*` tables are written the same way (`Kit.theme.defaultsCss(table)`): they were
  plain `:root` rules, which beat a page's own `:root` value whenever the kit's stylesheet came later.
- **The demo page.** `index.html` keeps its own copy of the values: its menu is static markup painted before any
  script has run, and the legacy HUD must keep its look when the libraries fail to load. The copy is no longer
  the only home: `tools/test-kit.js` fails when a value there differs from the kit's. Its `:root` rule beats the
  kit's, so the page draws exactly what it drew.
- **Held by.** `node tools/dev.js tokens` (and `tools/test-dev.js`): a token read in a kit file's CSS must be in a
  `..._TOKEN_DEFAULTS` table of a file it needs, be given a value by the file itself, or name a fallback. The
  reads come from the source through `tools/dev/source.js`; there is no second list.
- **Cost.** A selection holding a component or `views` now loads `theme`. `Kit.theme.resolve().tokens` has two
  more keys, which `apply` sets on `<body>` like the rest. A page that set a `--ui-*` or `--view-*` token on
  `:root` ahead of the kit's stylesheet used to lose to the kit's default and now gets its own value.
- **Found, and left drawing as it does.** `kit/creator-perform.js` reads `--muted`, which no table and no skin has
  ever set, so the heading and the small text of the Character Maker's performance list take the panel's full
  ink. They were probably meant to be `--dim`; that is a change to how the demo looks and is the owner's to
  make. The two reads now say `var(--muted, inherit)`, which draws exactly as before and passes the check.

## The reset of a native button: only the kit's buttons, at no specificity

- **Problem.** A tab, a pressable card and every control built on a native `<button>` relied on the demo page's
  `button { font: inherit; color: inherit; border: 0; background: none; cursor: pointer; ... }`. Elsewhere a tab
  drew with the browser's grey box and outset border.
- **Options.** The same bare `button` rule from the kit (it restyles every button of the importing page). The
  six declarations repeated in each component's own rule (every file that draws a button repeats them, and a
  button a caller puts in a panel keeps the grey box). Selectors for the kit's buttons at their natural
  specificity (`[class^="ui-"] button` outranks `.ui-card`, so the reset would undo a component's own colour).
  The kit's buttons inside `:where()`.
- **Chosen.** The last: `Kit.theme.buttonResetCss(selectors)` gives the reset and the accent focus ring for the
  buttons named, with no specificity, so it only ever undoes the browser's look. `kit/ui/core.js` names a button
  that is a component and a button inside a component or anything `Kit.ui.mount` rendered; `kit/views.js` names
  its own. A button elsewhere on a page is never matched, and any rule of the page for its buttons wins.
- **The demo page.** `index.html` applied its reset to every button and still does, for its own (the chips, the
  footer, the legacy HUD's actions and choices). Where both rules reach a button they say the same and the
  page's wins, so nothing there changes.
- **Inherited text.** Text a component sets no colour or face for (a card's lines, a field's note, the title
  of a finished deed) took both from the demo page's `body` and `#hud, #modal, #floaters`; on a bare page it was
  black serif on the kit's dark panels. Options: the rule on every element of a component (it beats inheritance
  inside a component, so a primary button's label would stop taking the button's colour); on the outermost
  element of each component (a caller's own container between two components would stop passing its text style
  down); on the element a tree of the kit starts at. Chosen: the last, `Kit.theme.baseTextCss(selectors)`, at no
  specificity: `color: var(--ink); font-family: var(--body)` on what `Kit.ui.mount` renders into (`.ui-host`)
  and on the outermost element of a view. In the demo every host sits in `body`, `#hud` or `#modal`, which say
  the same, so nothing there changes; a page that wants another colour sets `--ink`, or a rule on `.ui-host`. A
  component rendered into a page's own tree without `mount` still inherits the page's text.
- **Cost.** A mounted view and a view of `kit/views.js` no longer take the colour and the face of text from the
  element they are put into: a caller that coloured a container to colour the components inside it now sets
  `--ink` and `--body` there (tokens still inherit), or a rule on `.ui-host`.
- **Left to the page, on purpose.** The size of inherited text (the demo's is 15px; a component sets the size
  of nearly all its text itself), the page background, the colour scheme (the demo declares `color-scheme: dark`;
  a skin may be light, so the kit cannot choose one, and the browser draws a scroll bar and the empty part of a
  slider's track by it), text selection, the tap highlight, and loading the web fonts the default faces name
  first (a network request is the page's to make; every stack ends in a system face).
- **Left in the demo page, on purpose.** The rules for the classes of the legacy HUD (`kit/ui.js`: `.stat`,
  `.action`, `.choice`, `.modal-card` ...), of `kit/fx.js` (`.floater`), `kit/input.js` (`#stick`) and the menu
  of `kit/shell.js` (`.card`). Those files look up elements only `index.html` has (`#stats`, `#actions`,
  `#modal`, `#floaters`, `#stick`, `#cards`), so an importer cannot draw them without that markup, and the rules
  belong beside it. Revisit if the legacy HUD is given a page of its own to draw into.

## A missing tool fails the check unless the caller accepts it by name

`check` leans on three tools that live outside the repository: Biome, the TypeScript checker and Playwright. When
one was absent its row said SKIP and the command still printed CHECK OK, so two lanes reported a green gate that had
never run the lint or the types, and debt built up unseen.

- **Chosen: fail closed, accept by name.** A missing tool is a FAIL; `--allow-missing biome,types,playwright` (or
  `make check ALLOW_MISSING=...`) turns the named tool's row into a SKIP that says NOT VERIFIED. Names are
  validated, so a typo is refused. `--fast` keeps its meaning: the smoke row is skipped by choice and never needs
  Playwright.
- **Rejected: a `--strict` flag** that the Makefile and AGENTS.md's "done when" use. The command a contributor types
  by habit would still pass quietly, and the safe form would be the one that has to be remembered.
- **Rejected: a blanket `--lenient`.** It would accept every missing tool at once, including ones the caller never
  meant to do without.
- **Cost:** a machine without the tools must say so (`--allow-missing`) to run the rest. That is the point: the
  accepted gap is in the command line and in the table, not in a reader's memory.

## Form controls: native elements in the look of the fields; a disclosure is a button and a region

- **Options.** A many-line field as a `contenteditable` (own caret, own paste handling; loses the keyboard, autofill and
  line ends the platform already keeps) or a native `<textarea>`. A select as a custom listbox (one look on every
  device; the phone's picker, the type-to-find and the accessibility tree are rebuilt by hand) or a native
  `<select>`. A file field as a hidden input behind a button (full control of the look; focus and the accessible
  name are rebuilt) or the native input with its button styled (`::file-selector-button`). A disclosure as
  `<details>` (free toggling; the open state is the browser's, so a caller cannot own it as a signal and a group cannot
  shut its siblings) or a `<button aria-expanded>` and a region.
- **Chosen.** The native element for each of the first three, and the button with a region for the disclosure.
  `TextArea` counts its limit itself instead of using `maxlength`, because the native attribute cuts pasted text
  without saying so, and the notice that says how many characters did not fit is the point of a limit a person can
  meet. `FileField` reads a file once and refuses in words (kind, size, not text, unreadable), and checks the
  size twice: the size the file states is a claim, the bytes read are the fact. The decisions behind all three are
  pure functions in `kit/ui/form-logic.js`, so they run and are tested without a browser. `Banner` and the notice
  queue share one drawing. `ScrollPane` takes `axis: 'both'`, with each direction fading on its own.
- **Cost.** A native select's open list is drawn by the system, so its look cannot be themed (its text follows the
  page's colour scheme). The file field's "No file chosen" text is the browser's and is not translated by the kit.
  Setting the box of a `TextArea` to the cut text moves the caret to the end when a paste is cut.
- **Revisit if.** A product needs a themed listbox (a searchable select, options with pictures), or a disclosure group
  with one open at a time (then a `DisclosureGroup` over one signal, not a change to `Disclosure`).

## Restyling a component: its rules weigh one element name, its sizes are tokens, its surface is a table

- **Problem.** An importer's one class could not override `[data-tone="warn"].ui-banner` (a tone rule outranks a
  class), and a title size was a literal, so a product drew its own edge only with `!important` or a longer selector.
- **Options.** The importer raises its own specificity (every product repeats it, and loses the next time a rule is
  added). `!important` in the kit (nothing then beats it). A prop for every look (a prop per edge, size and colour).
  The kit's rules inside `:where()` with no weight at all (a page's bare `button { border: 0; background: none }` then
  beats them and strips every button-like piece: found by the first version, which drew a Disclosure bare). The kit's
  rules inside `:where()` behind `html body`, so each weighs two element names, with the sizes a page may want as tokens.
- **Chosen.** The last: `Kit.ui.css(rules, { lowSpecificity: true })` puts every selector behind `html body :where()`
  (pseudo-elements stay outside it, at-rules are kept), applied to the six pieces of the
  form lane and the rules they share (`TextField`, `Toggle`, `Slider`, the toast); `--ui-title-size`,
  `--ui-detail-size`, `--ui-panel-size` and `--ui-note-size` carry today's sizes. `kit/README.md` has a table of the
  classes, attributes and tokens that are promised; a test fails when the code lacks a name in it.
- **Cost.** A page rule of one element name loses to a component's rule, whichever sheet comes last (the demo page's
  own `button` reset sits after the kit's sheet, which is why the weight is two elements and not one). A page rule
  with a class, an attribute or three elements beats a component's rule where it lost before. Components other than
  these are unchanged until they are moved the same way.
- **Select ids.** An option id of the empty text stays refused: a native select holds '' for "nothing chosen", so '' would
  be two meanings at once. The refusal is in the docstring (`@throws`, the option's `id`) and names the fix.
- **Revisit if.** A product needs to restyle a component the table does not list, which is a request to promise it.

## The 2D board: canvases for the ground, elements for the pieces, darkness as one small map

- **Options.** Draw everything as elements (an SVG rect a cell: every look is a style rule, and a board of 128 a
  side is 16,384 nodes before a wall is drawn); draw everything on one canvas (cheap, but a piece is then not a
  thing a keyboard, a screen reader or a style rule can reach, and a flickering torch repaints the floor); or
  canvases for what is many and anonymous, elements for what is few and named.
- **Chosen.** Three canvases and one layer of elements, in one stack: `under` (ground, map picture, grid, walls,
  overlays, fog, drawings), `light` (pools of light, blended as light, the only canvas a flicker repaints), the
  pieces (a `<button>` each: focus, a spoken name, states as CSS variables from a table, the browser's own hit
  test), and `over` (rulers, pings, cursors, the tool's preview). A prop repaints only the canvases that show it
  (`PROP_CANVASES`), a pan moves one transform and repaints, and only the cells in view are painted.
- **The picture is pure and holds nothing unseen.** `Kit.boardPicture` turns a scene into draw lists with no
  browser, and a cell whose light is 0 is in none of them, so no painter can leak what it was never given; `cut`
  makes the board a server sends a player. The painter (`Kit.boardDraw`) only paints lists.
- **Fog is a byte a cell, scaled up.** The darkness map is written to a canvas one pixel a cell and drawn over
  the cells with smoothing, which is the soft edge, for the cost of one `drawImage`. The dark between a scene's
  own lights (`ambient`, `glows`) is in the same map. Drawings lie over the fog so that dark does not dim them,
  and a second map (the veil: black only over the unseen) cuts them at unseen ground. The fog's colour is the
  void's, so its edge has no hue of its own (a blue-black fog on a warm-black page showed as a box).
- **Ground textures are tiles.** Cobbles, flags, blocks, planks, rubble, grass and water are each drawn once
  for a palette and laid as a canvas pattern over every cell of that look in one fill, so texture costs the same
  at any zoom; under 12 pixels a cell it is not laid, under 9 the tone is flat.
- **Input is a reducer.** `Kit.boardGestures.step(state, input, context)` gives the next state and the intents;
  the component only feeds it events and shows `preview`. Every gesture in the contract is a unit test with no
  browser. The board changes nothing itself: a move, a mark or an erasure is held as a preview for 1.5 seconds
  and let go if the page does not answer.
- **The camera follows the hand; the page may also move it.** A controlled-only camera made every page write the
  same echo, and a page that forgot it had a board that would not pan. "Fit" means what the viewer has seen, and
  stops at 72 pixels a cell so a small map is not blown up.
- **Everything that varies is a row.** Terrain looks (fill, texture, a drawn object, a glow), piece states,
  figures, tools, keys, tokens, stack slots: a product adds rows and hands the table in. A colour handed in may
  be a key of the page's `palette`; an event carries back what the tool carried, never a resolved colour.
- **The page's side is a piece too.** `kit/board-sample.js` is what a page does with a board (what each seat is
  handed, the answer to each intent), pure and tested, so the screen is thin and a product has a worked example.
- **Rejected: WebGL, or the 3D board with an overhead camera.** Text, soft fog and crisp lines are what 2D canvas
  is good at, the cost below leaves room, and a 2D board must run where WebGL is slow or absent.
- **Cost, measured** (headless Chromium, software rendering, 1440 by 900, 2026-11-17; `node tools/dev.js play board`):
  with the largest board whole in view (128 a side, 16,384 cells, 441 pieces, 49 flickering lights) one paint of
  `under` took 2.2 to 2.9 ms, `light` 0.6 to 0.7 ms and `over` under 0.1 ms; on the sample scene 0.4 to 2.0 ms,
  0.1 ms and 0.1 ms. Those are the time of the canvas calls, not of the compositor. A frame while panning the
  largest board came 42.0 ms after the last, against 38.8 ms on the sample scene in the same browser: the 3D
  layer every screen runs sets that floor here, and the board adds about 3 ms to it. Not measured: a real GPU,
  a real phone. Memory: three canvases the size of the board's box times the pixel ratio squared (capped at 3).
- **Where a name sits is a rule, not a style.** A label under its piece covers whoever stands south of it, and
  a page team met a cell that could not be walked to under a label. The label never takes the pointer (a piece
  is hit on its disc only), and `Kit.boardGeometry.namePlaces` tries a short list of places (`NAME_PLACES`:
  below, above, right, left) and takes the first whose label covers no other piece, no object and no other
  name. The label's size is estimated from a table (`NAME_BOX`) that the style sheet is also written from, so
  no element is measured. Rejected: measuring each label in the page (a layout read a piece, each render) and a
  force-directed layout (names that drift as others move). Cost: an estimate, so a wide name in a narrow face
  can still touch a neighbour; names are placed again when a cell changes size by 4 pixels.
- **The view is the fit until someone moves it.** A fit made once, before a phone's panels had their size,
  left the board under them. The board remembers that its view is still the fit and fits again on a new size,
  new insets or new limits; any move by hand or by the page ends that. A page that wants the whole rectangle
  rather than what its viewer has seen says `fitTo: 'board'`.
- **What passes is stamped by the board.** A ping or an effect on a piece with no time of its own begins when
  the board first sees its id, so a page need not agree a clock with it; the page drops the row when it likes.
- **An unseen cell is the void and nothing else, whatever a page hands in.** The review found the sample page
  handing a player's board a reach worked out on the whole map. Fixed at both ends: the page works a reach out
  on the board its viewer is shown (`Kit.boardSample.reachOf`), and the board drops reach, path and target cells
  its light does not show and clips the whole overlay layer to seen cells (the fog thins towards seen ground,
  so anything painted on the near half of an unseen cell showed through). Rejected: painting the void over
  unseen cells after the overlays (it needs the void's colour and paints twice) and trusting the page alone
  (the board is where a mistake becomes visible). Cost: one pass over the cells in view on each repaint of the
  ground canvas to find the runs, measured below.
- **`cut` keeps what is in sight, not what is remembered.** A creature standing on remembered ground was kept
  by `cut` and filtered by the sample in private, which no test held. The threshold is now `cut`'s own
  (`pieceLight`, default fully lit) and the sample has no filter. A creature drawn where it was last seen is a
  piece the page adds on purpose.
- **Reach belongs to Kit.measure.** The sample had its own search with a fixed price for a diagonal.
  `Kit.measure.reach` and `route` now share one walk (`spread`), so a cell is in reach exactly when a route
  finds it within the budget, under every distance rule. `route`'s behaviour is held by its existing tests.
- **Escape is the board's only while something is in hand.** One press puts everything away (gesture, ruler,
  cell cursor, chosen piece); with nothing in hand the key is not touched, so a dialog round the board closes.
  Rejected: one thing a press (a page cannot tell how many presses are left before the key is its own).
- **A name is ground unless the tool says names are picked.** `tool.picksNames` rather than a prop: what a
  press means is already the tool's to say. The label's box is the estimate names are placed by, not a
  measured element, so the pick and the placement cannot disagree.
- **No selection while a pointer is down on a board.** A class on the document's root, not a cancelled
  mousedown: cancelling it would also stop the board taking focus, and keys need focus.
- **A failed unit test is named.** `tools/dev/test-run.js` runs the tests of `test-kit.js` and `test-dev.js`:
  it stops at the first failure, sets the exit code and lets the process end, because a process that exits
  straight after writing to a pipe loses lines on macOS (measured: the last line of a 300 KB run was gone).
- **A long press is judged a frame after its time is up.** A drag begun while the page was busy for longer
  than the long press (a slow frame; in the gate, a machine three teams were testing on) was taken for a still
  press and pinged, because the timer ran before the browser had handed over the move. The question now waits
  for the next frame, which a browser starts by delivering waiting pointer moves. Cost: a ping answers up to a
  frame later. Held by a browser check that runs the board's timer and its frame by hand, with a move between.
- **The rail asks the gesture machine which tool is in hand.** `BoardTools` showed the options of whatever
  tool it was handed, so a player's rail handed the fog brush showed the fog's options while the board
  treated the tool as the plain one. Both now use `Kit.boardGestures.toolOf`.
- **Revisit if.** A phone drops frames on the largest board (then paint `under` to a cached canvas larger than
  the view and pan it), or pieces number in the thousands (then pieces out of view stop being elements).

## Regions on the board: any set of cells, outlined inside its own edge, on a canvas of its own, never cut by light

- **The need.** A game master asks at once for a view of the cells each player can see, several at a time, told
  apart by more than colour, at a desk and on a phone. As a kit piece it is neutral: a page hands the board
  named sets of cells (`regions`), whatever they mean.
- **Any cells, one outline.** `Kit.boardGeometry.outline(cells)` walks the edges between a cell of the set and a
  cell outside it and returns closed loops of turn corners: clockwise round the outside, anticlockwise round a
  hole, a loop for each island, and two cells that touch at a corner are never joined. It is O(cells): each
  cell is looked up four times in a number-keyed set and each edge is walked once.
- **The line is drawn inside the edge, deeper for each later region.** Sight regions nest and share edges (one
  hero's sight inside the party's). A line on the edge itself would be drawn over by the next region's. Each
  region's line is moved into its own set by a few pixels times its place in the list
  (`Kit.boardGeometry.inset`), so every line shows where edges are shared, and each line lies on its own cells.
- **Told apart by pattern as well as colour.** Six default looks. The colours are the Okabe and Ito set, chosen
  because it is published for the common kinds of colour blindness, as tokens `--board-region-1` to `-6`. I
  checked them rather than trust the name: simulated protanopia, deuteranopia and tritanopia (Machado 2009,
  full severity), distance in CIELAB. The least distance between any two is 33 for normal sight, 21 protan, 17
  deutan, 16 tritan; tuned variants did no better, so the published set stays. Six pairs come nearer than 25
  for some viewer, and each of those differs in both line (solid, dashed, dotted, dash-dot) and hatching (rising,
  falling, level, upright, none). `tools/test-kit.js` holds both numbers, so a changed token or look that
  breaks them fails. A simulation is not a trial with people: said in kit/BOARD.md.
- **Hatching is pinned to the board and shifted by place.** The tiles are laid from the board's corner, so the
  pattern does not swim when the view pans, and each later region's tile is moved a third of a gap, so two
  regions with one hatching still show two sets of lines. The hatching is the stroke's colour.
- **A canvas of its own.** The light canvas is blended `screen` and the pieces are elements, so the regions
  have a fourth canvas between them, with normal blending. It has no pixels while no region is handed in: a
  player's board, which is never handed one, pays nothing.
- **Never cut by light.** Reach, paths, targets and templates are dropped on cells the viewer has not seen.
  A region is not: showing a game master what a hero sees on ground dark for her is the purpose. So the board
  draws what it is handed and the page decides who is handed a region; the kit's screen hands them to the game
  master's seat only, held by a browser check on the other seats' DOM and canvas.
- **Labels.** A chip rides the middle of the part in view of a straight run of the region's edge (`Kit.boardPicture.edgePlaces`), topmost first, at the first place
  where it meets no piece, no name and no earlier chip (`Kit.boardGeometry.chipPlaces`), kept inside the room
  the insets leave. It carries a swatch of the look, so the words are tied to the pattern.
- **Cost** (headless Chromium, software rendering, 1440 by 900, machine under load). Largest board, three
  overlapping regions of 4,330, 5,944 and 3,222 cells: the three outlines 3.3 ms, worked out once for each
  array of cells and kept; first paint 45 ms (with the hatching tiles); 0.5 to 0.7 ms a paint while panning.
  The sample scene with three regions of 110 to 134 cells at twice the pixel density: 3.5 to 5.2 ms the first
  paint, 0.2 ms a repaint after a piece moves. These are times in the painter; the browser's own raster is not in them. In node, 8,192 cells in one
  block 6 ms, and as a chequerboard (8,192 loops) 19 ms.
- **What the first page met, fixed in the same lane.** A product's rows are laid over the kit's tables in one
  place (`Kit.boardPicture.tablesFor`): `pieceStates || PIECE_STATES` had replaced the table, so a page with
  one row of its own lost the turn halo. A foe is told by shape (`foe` state: barbs round the disc). A piece's
  `barLabel` is spoken. `showFiguresFrom` says from which cell size names carry figures. A page hands object
  painters of its own (`objectPainters`); hay and a trough joined the kit's. A reach is drawn more strongly and
  takes a `strength`. The board and its rail take the one-class restyle rule.
- **Not done: a texture for ground beyond the map.** A map picture that runs past the map is covered by the
  same dark as unseen ground (tested, and the claim that it would show was wrong). Giving the surround a
  texture means drawing it over that dark outside the map's rectangle, which shows a player the map's extent.
  That is a product decision; today `--board-void` colours it.
- **Revisit if.** Regions number in the dozens (then chips need a legend instead), a page needs a region drawn
  under the fog (then a region names its layer), or the simulated distances prove wrong in a trial with people.

## The rail on a narrow screen: a second line, shared evenly, with the options in the same panel

- **Need.** A game master's rail holds nine buttons (eight tools and the clear button). Lying along the bottom of
  a phone 390 pixels wide it was 440 wide and centred, so the first and last buttons were cut off, with no wrap
  and no scroll: a tool she may use could not be pressed. Seen in the kit's own phone picture.
- **Alternatives.** (1) *A rail that scrolls sideways, its ends showing there is more* (`ScrollPane` already does
  this): one row, but two of nine tools (three at 320) are hidden until a swipe, among them the fog brush, a
  game master's most used; the swipe runs along the bottom of the screen and starts at its sides, where a
  phone's own gestures (back, switch app) are taken first. (2) *Smaller buttons*: nine in 320 pixels are 28
  pixels each, under the 44 a thumb takes, with erase and clear side by side. (3) *A second line.*
- **Chosen: a second line.** Every tool stays in view at 44 pixels and one press away; the tool in hand cannot
  be scrolled out of sight. The cost is 47 pixels of board when a seat's tools do not fit one line (a player's
  seven fit one line at 390).
- **Shared evenly, not broken where the room ends.** Nine where seven fit are five and four, not seven and two
  (`Kit.ui.boardToolsPerLine`). Even lines are narrower (244 pixels at 390, measured from 73 to 317), so every button sits in the middle of the
  screen where either thumb reaches, and five and four fit 320 as well as 390, so the buttons are in the same
  places on every phone. The clear button goes to the far end of the last line: the empty place, where there
  is one, lies between wiping every drawing and the tools.
- **How the room is known.** The rail's limit is a style (`--board-tools-room`; lying, the screen less 8 pixels
  a side by default), so a page says it in CSS. The component reads the limit, its own padding and a button's
  size from the page as it is drawn (before the browser paints) and on a resize, and cuts its buttons into
  lines. Until it has measured, and if the limit is not a length, the lying rail's own style breaks the line
  where the room ends: never off the screen, only not evenly shared. Standing, there is no limit unless the
  page gives one; then it breaks into lines side by side by the same rule.
- **The options moved into the panel when lying.** They were a second panel floating above the rail, which a
  page could not know the size of: on the kit's own screen the report line was drawn over them, and a rail of
  few tools placed in the middle pushed them off the side. Lying, they are now the top of the rail's panel, so
  the rail's box is everything it covers; a page measures one box. The kit's screen does (a `ResizeObserver`
  on the rail) and moves its report line and the board's bottom inset with it. Standing, they still open beside
  the rail.
- **Fingers on the options.** Where the pointer is a finger the chips and ink dots are 36 pixels with 6 between
  them (they were 30 and 26 with 4). Not 44: the pen's options with the field for words would cover half a
  short phone. 36 with the wider gap puts their middles 42 apart.
- **Found on the way.** The kit's screen marked a phone with an empty live attribute, which a signal takes off
  instead of setting: a window narrowed to a phone's width (or a phone turned upright) laid the rail down but
  left the panels where a desk has them. The attribute now has a word for a value.
- **Revisit if.** A seat's tools pass ten (three lines on a 320 phone: then group them, or put the rare ones
  behind one button), or a page needs the rail's room as a share of a box (then the component watches its own
  box instead of reading a length).

## Overlapping regions: what lies on a cell does not grow with the number of regions on it

**Decision.** Where several regions lie on a cell, each is drawn that much more thinly there: a hatched region
keeps one of its lines in as many as there are hatched regions on the cell, and a tinted one's tint is divided by
the number of tinted regions on it. Three regions on a cell cover it as one does. A look may also set its own
`hatchGap` and `hatchOpacity`; the six looks' defaults are unchanged.

**Why.** A page showed three characters' sight on one room: the three hatchings made a mesh over the cobbles,
the crates and a brazier's glow. One region read well and two were told apart, so the fault was the sum, not
any one look. Three players is the ordinary table.

- **Thinning by the kit, not a fainter look.** A fainter or wider hatching on the look makes the lone region
  (the common case on most cells) read worse so that the overlap reads better, and the page would have to know
  how many regions overlap where. The kit knows, cell by cell.
- **The lines kept are lines of the lone hatching.** The tile of a part shared by three is three times the
  lone tile with one line in it, pinned to the same corner, so a line that crosses into an overlap either goes
  on or stops: none jumps sideways. Each region keeps its own direction and its own outline (solid, dashed,
  dotted), which is what tells the three apart without colour.
- **The tint is divided, not left.** Three tints at 0.14 are a wash of 0.36 over the room; divided, the room
  under three is tinted as under one.
- **A region with no hatching thins nobody.** The fifth and sixth looks are for a set that holds others (what
  the players are shown, round what each hero sees): counting it would thin every hero's lines everywhere.
- **Four at most.** One line in five of a nine pixel hatching is a line every 45 pixels: on a cell of 36 that is
  no hatching at all. More than four on a cell are drawn as four are, and the cover grows again from there.
- **Cost.** Each region's cells are sorted by how many share them and outlined part by part, once for each
  array of regions handed in: 10 to 11 ms on the largest board with 13,496 region cells (3.7 ms before), 2.5 ms
  the first paint of three on the kit's screen (1.6 before); repaints as before. When the hatched regions are
  also the tinted ones (the first four looks) the parts are worked out once for both.
- **Revisit if.** Five or more regions on a cell become ordinary (then group them, or draw a count), or a page
  wants overlaps drawn at full strength (then a switch on the prop, not on the look).

## A foe's barbs: a least size in CSS pixels

**Decision.** A barb stands three tenths of the disc past it, and never less than it does at 48 pixels a cell:
12 CSS pixels long and 18 across where it leaves the disc. A disc under 24 pixels carries barbs half its width.

**Why.** At a desk's fitted zoom (36 pixels a cell and under) the barbs were nine pixels long and seven across
at the disc, less where a page draws a ring of its own round the disc: a foe was told by the colour of its ring
again, which is what the barbs are there to prevent. They were clear on a phone, where a cell is larger: so the
floor is what they are there. Longer was not free: a barb already reached 4 pixels over the rim of a piece on
the next cell at 48 a cell, and now reaches about 7 between 29 and 36 a cell. Wider at the root is where most
of the gain is (twice the area at 36 a cell) and costs nothing. Turning the barbs to the corners, where there is
more room, was not done: the owner knows them as the four points of a compass.

## Object colours: nothing lighter than the lit top of a wall

**Decision.** The token of a bale of hay is darker (`--board-straw`: `#84703a`, was `#b3943f`), a bale's lower
part lies in its own shade, and a unit test runs every painter of `Kit.boardDraw.PROPS`, notes each token it
paints in, and fails if any but the flame and a chest's brass is lighter than `--board-edge`.

**Why.** The darkness is laid over the ground and everything on it alike, so a thing lighter than the stones
stays as much lighter at night: the bales were 1.6 times the brightness of the cobbles by day and so at night
too, a flat yellow among dim stones. The rule is over the table, not the bale: the next object added in a light
colour fails the test. Measured the same way, the lightest thing left is a statue's figure (the wall-top stone
with a highlight, 1.6 times the cobbles over the small patch it fills): it is stone among stones and was left.

## A random draw is repeatable when the caller hands in the source: `rng` on `Kit.upgrades`

- **The need.** `offer` drew through the unseeded `Kit.math`, so a test of "a heavy row leads" could only be
  statistical: twenty draws at 1000 to 1 failed about one run in fifty, and a game could not replay a level-up screen.
- **Chosen: an `rng` option, the word `Kit.loot` already uses.** `Kit.upgrades(rows, { rng: Kit.rng(7) })` shuffles
  and draws through that generator; `Kit.math.sampleWeighted` takes the row picker as an optional fourth argument
  (default the unseeded one). With no option every call draws as before.
- **Rejected: a `seed` number option.** It would make `Kit.upgrades` build its own generator, so a game could not
  share one generator across loot, offers and dice, and replay would depend on the order of calls between them.
- **Revisit if.** Other draw sites (`pickWeighted`, `shuffle` in a model) need the same option; then a shared
  `rng` convention in one place is better than option by option.

## Figures beside names: shown from where names crowd, not from two cells

**Decision.** `showFiguresFrom` defaults to 28 CSS pixels a cell (was 44), worked out in `kit/ui/board.js` from
the name table: the cell size at which a name of 12 letters with its figures ('Isolde 22/22'), at the least type
of 10 pixels, spans three cells. Below it only the piece pointed at, chosen or focused shows its figures.

**Why.** The bar guards against crowding: a name's type stops shrinking below 45 pixels a cell, so as cells shrink
a name with figures grows against them, and wider than three cells it reaches past the next piece on either side,
where the names of a row of heroes cover each other or are held back. 44 was two cells, which hid every hero's hit
points but the chosen one's at a desk's fitted zoom (about 38 pixels a cell): a game master read them one by one.
Rejected: 0 (always), which crowds a phone's whole-board fit at 14 pixels a cell; asking the screen to pass its
own value, which leaves every other page with the bad default. A player is shown only the figures the page hands.

## A foe's barbs: a pale edge, so they read without colour

**Decision.** The barbs are cut out on a child and outlined on their own box with a pale edge (`--board-barb-edge`,
1.5 CSS pixels) and a dark line round it, drawn above the halo. A page sets the colour as a token, or the edge's
colour and width as `--piece-barb-edge` and `--piece-barb-edge-width` in a `pieceStates` row.

**Why.** A targeted foe's halo is the danger colour, and a foe's ring colour is often red too: in grey the barbs
melted into the halo and the Bone Warden showed none. Small and stacked foes were faint the same way. The old
drop shadow did nothing: a filter is drawn before a clip on the same box, so it was cut away with the rest.
Rejected: a barb colour of its own (still colour, and a page's ring colours vary); larger barbs (they already
reach over the next cell's rim). The approved mock draws its barbs with a pale edge.

## The board screen's insets: measured from its panels, the largest clear box

**Decision.** `kit/board-show.js` measures every panel and the rail each frame and hands the board the insets
`Kit.boardCamera.insetsClearOf` works out: of every way of pushing the four sides in past the panels, the one
that leaves the largest box clear of all of them, a gap of 8 pixels from each. The board places each region's
label inside that box, and a region that holds the whole view now has its label at the side nearest its edge
instead of none. On a phone whose board would keep under a fifth of the screen (320 by 568 with the pen in hand:
a strip 13 pixels tall), the screen folds its title and sight switches away until the rail is short again.

**Why.** Fixed insets (left 76, top 56) left the title panel over the board's top left: "Players see" read "rs
see" under it and "Isolde sees" was hidden whole. On a phone the report line sat in the board's band. Rejected:
handing the panels to the board as boxes its labels avoid, with the opening left as it was (fit and centre would
still land under the title; two ways of saying "covered"); the largest box by its shorter side (at a desk it
clears the title by the left and fits the 26 by 18 map at 27 pixels a cell, under the 28 where every name shows
its figures). The cost: a desk's fitted zoom falls from 38 to 33 pixels a cell, since the board now keeps below
the title as well as beside the rail.

## Region label chips above the pieces; names kept in the opening once the view rests

**Decision.** The regions' label chips are a layer of their own, `regionLabels`, painted on the top canvas above
the pieces' elements. Names whose piece stands in the opening take the first of their places that lies inside
it (`Kit.boardGeometry.namePlaces` with `opening`), worked out again each time the view comes to rest.

**Why.** On the regions canvas, under the pieces, a chip with nowhere free was covered by the piece it lay on: at
320 by 568 on Fit "Bram sees" read "Bram". A chip placed with "under a piece" counted as covered would still have
nowhere to go in that band. On a phone, names ran under the title, the report line or off the screen's edge
("Gnawer", "Tams", "Acolyt"). Rejected: placing names again on every step of a pan (each step would restyle every
piece, which a pan never does on this board; while a pan runs a name may pass under a panel); measuring the drawn
text of each name (a layout read per piece per placing).

## A clear ring round each piece in the regions' fill

**Decision.** The regions canvas takes its tint and hatching away for 4 CSS pixels past each piece's disc, fading
back in over 6 more, then draws every region's outline whole on top.

**Why.** With three hatched regions on (a game master's sight switches on a phone), hatching ran to the rim of
every piece in the middle of the room and the pieces were hard to pick out. Rejected: fading the fill under the
pieces only (the disc covers that already; it is the rim that blurs); outlines only on a phone (a game master
loses which cells a region holds, the thing it is for, on the screen where she needs it most). Cost: one gradient
fill per piece in view on the regions canvas, only while a region is handed in.

## Grids, walks and areas: one interface over squares and hexagons, a cost the caller writes, an area counted by covered share

**Decision.** Three pure models sit beside the square-board ones. `Kit.tiling` puts square and hexagon grids
behind one interface (centres, corners, neighbours, the cell under a point). `Kit.walk` plans a walk under a cost
that is a function of one step, written by the caller, and hands back every step with its own cost and the running
total. `Kit.area` measures how much of each cell a shape covers and lets the caller say what share makes a cell
count. `Kit.ui.Board` keeps squares; its path overlay takes a label for each step (additive: a path with no
labels is drawn as before).

**Why.** The kit's board, sight and routes were written for squares, with one multiplier a cell as the only cost and
"the cell's centre is inside" as the only area rule. A war game on hexagons, a game whose diagonals cost one then
two, a game where climbing costs more, and a rule book that counts a square when half of it is covered each needed
its own code. The three things that differ between them are now what the caller hands in: the tiling, the cost of
a step, and the counting rule. A walk's search keeps how many diagonal steps came before as part of where it is
(the cost's `rhythm`), because under an alternating cost the same cell reached after one diagonal and after two
is not the same place to go on from; without that the cheapest walk is not always found. A cell's covered share is
measured with 16 sample points a side, mirrored about its centre, so a straight edge through a square's middle
covers exactly half its points and a circle from a grid corner counts the cells a rule book's diagram shows
(4, 12, 32 and 52 squares at radius 1 to 4).

**Rejected.** Teaching `Kit.ui.Board` hexagons: its four canvases, fog, walls on cell sides and hit testing all
assume squares, and its look is approved; a hexagon board is a second component's work. Adding a cost function to `Kit.measure.route`: its callers pass a rule's name
and a multiplier, and the board's own drag preview reads its figures; changing it risks what is approved. Exact
polygon clipping for a covered share: exact for straight edges only, three times the code, and no rule book's
answer changes at 1 part in 256. Replacing `Kit.boardGeometry.templateCells`: the board's template tool draws
with it. Its counting rule (a cell's centre inside) is the `centre` row of `Kit.area.COUNTS`, but its shapes are
its own and two of the four differ from `Kit.area`'s of the same name: the board's square is never turned (it
ignores `direction`) and its cone leaves out the cell it starts from. A circle and a line give the same cells in
both. A page that needs a rule's count and the drawing to agree works the cells out with `Kit.area` and draws
those.

**Cost.** `Kit.walk` keeps a queue of its own, as `Kit.sight` does (see the friction log in METRICS.md). A
search with no board edge and no budget stops with an error after 200,000 cells instead of running on.

## Plan, then confirm: rows from the page, a flow that is a pure function, and the approved double-tap rule

**Decision.** `Kit.ui.ConfirmPanel` and `Kit.ui.AmountStepper` show what an act will do and cost before it
happens. The page hands in rows that already say what each amount costs and whether it can be chosen; the kit
never works out a cost. The plan-then-confirm flow is a pure function (`Kit.uiLogic.planFlowStep`) that the page
runs each press through. A confirm is refused while the plan has a blocker, when nothing is planned, and when it
comes sooner than `CONFIRM_GUARD_MS` (500) after the later of "the plan was shown or changed" and "the press
before this one, whether or not it counted".

**Why.** Costs differ by rule system (a pool spent in any amount, numbered charges, cards discarded), so the only
thing the components can share is the shape of a row. The guard is the rule already approved for the second tap
of an accidental double tap; counting from the last press as well as from the plan means the third tap of a
triple tap does not confirm either. **Rejected:** the guard inside `ConfirmPanel` (time and state hidden in a
component, not testable in node; the cost is that a page which skips the flow has no guard). A stepper with one
choosable row drawn as a spinbutton (a tab stop that does nothing; it is shown as text). Showing why for every
row that cannot be chosen (too long on a phone; the row in hand and its neighbours are explained).

## What each viewer is sent: made only from what it may see, by rule rows, as canonical bytes

**Decision.** `Kit.viewerView.of(scene, viewer, { rules, memory })` builds one viewer's view from the parts of a
scene that viewer may see and from nothing else. Who may see what is rule rows by kind of thing (`cellsOf`,
`shown`, `fields`, `ownedFields`, `ownerOf`, `remembers`); a kind with no row is not sent. `bytes(view)` is
canonical JSON, so two scenes that differ only in what a viewer may not see give that viewer equal bytes, and
equal length. A viewer's memory is built only from the views it was sent.

**Why.** The board draws whatever it is handed, so keeping a secret is the page's job, and every page was doing it
by hand for one fixed scene. A view made by cutting a copy of the scene leaks through whatever the cut forgot (a
count, a gap in a list, the order of a list, a field left as null); a view made only from what is seen has
nothing to forget. The test that holds it makes every kind of hidden change, generated from the rule rows, over
220 seeded scenes and two viewers each, and asserts equal bytes; beside it, a change the viewer may see must
change the bytes, so a function that returned nothing would fail.

**Rejected.** Thing ids in `owns` (owner names such as a side or a seat are what games have; mixing both can
clash). Sending only the kinds a scene holds (whether a scene has any doors at all would then be told). A
`remembered: true` flag on each remembered thing (it could clash with a caller's own field; they go in their own
section, `lastSeen`). Two kinds for one card, face up and face down (a turned card would change kind; a rule's
`fields` may be a function of the thing and the viewer instead). **The caller must still mind:** ids that say
what a thing is, the time a view takes to build, and that whoever holds the scene sees all of it; the file's
header lists these.

## Doors, light and the map as plain data

**Decision.** A door is a row; its states and acts are tables a game lays its own rows over
(`Kit.doors.configured`). A door with no key cannot be locked. A caller's `allows` rule that gives no words
refuses with "Not allowed now". Light is a level for each cell from light rows, and sight is what a set of
eyes sees through sense rows; every line of sight, for a light and for an eye, is drawn by `Kit.sight.fov`. A
map (`Kit.mapMake`) is plain JSON and every edit is a function from a map to a new map. `cleaned` refuses a
saved map whole on any bad row. The paint bucket fills the room by default and all joined ground of one tile
when asked (`within`).

**Why.** A game's doors differ (a bar, a portcullis that blocks movement only, a lock anyone can slide), so states
and acts are rows. One line-of-sight routine means a light and an eye are stopped by the same walls and doors and
sight stays the same from either end. A wall cell is seen when the open cell in front of it is seen, not by its
own light, because its own light can come from a lamp on its far side and tell a viewer the lamp is there.
Dropping the bad rows of a saved map would quietly change a map that was tampered with. **Rejected:** storing a
wall only in its north and west form (a wall on the east rim would name a cell off the map; walls are kept as
named and `Kit.edges` says which names are one boundary). Deleting a wall when a door is put on it (the door
wins in `boardOf` and the wall comes back when the door goes). One line of sight per sense (twice the cost for
eyes with two senses; one per eye, each sense cut to its own reach). A yes-or-no flag for the bucket (it does not
say which way is which and leaves no room for a third reach). **Cost.** `Kit.light` and `rooms` are squares
only, as `Kit.sight` is, and so are a made map and its doors: a map stores no grid, and a door's side is one
of a square's four. A game on hexagons has `Kit.tiling`, `Kit.walk`, `Kit.area` and `Kit.ui.GridView`, not the
map maker.

## A grid view apart from the full board, for any tiling

**Decision.** `Kit.ui.GridView` is one SVG grid for squares or hexagons: the page hands it kinds of cell, tints,
outlines, a path with step labels and markers, and it reports the cell pointed at and the cell pressed, each with
how (`{ by }`: mouse, touch, pen or keyboard). `Kit.ui.Board` stays the full square board with its own look.
The least cell is 22 px, so a board 12 cells across fits a 320 px phone whole; a finger points on press and acts
on release, and a screen that moves a piece asks for a second tap. A kind may name a pattern (dots, hatch, cross,
waves), so kinds are not told by colour alone. The cells are kept when only what lies over them changes. An arrow
key that aims at a cell which is not a neighbour keeps the column (hexagons with points up) or the row (flat up),
so the same arrow always gives the same cell. The board has `role="application"` and says each cell in a polite
live region.

**Why.** The full board is a canvas with pieces, light, fog and a rail, and is square only; a walk planner, an
area picker or a small game on hexagons needs none of that and cannot use it. `{ by }` lets a screen tell a
first tap from a mouse hover without a second set of callbacks. **Rejected:** 44 px cells with sideways scrolling
on every phone (the whole board in view matters more for planning; the second tap makes up for the small
target). Separate touch callbacks (twice the props). Teaching the full board hexagons (its ground, sight and
templates are all square sums). **Cost.** Two things draw a grid; step labels and reach are drawn by both.

## An area's work is bounded, and step labels belong to places

**Decision.** `Kit.area.cells` works out from the shape's box how many sample points it would measure and
refuses, naming the fix, when that is more than `mostPoints` (2,560,000: 10,000 cells at 16 points a side,
about a quarter of a second); `board: { w, h }` cuts the box to a board first, so a shape far larger than its
board costs only the board. On `Kit.ui.Board`, each step label belongs to a place in the path (labels are read
in order and matched to the next cell that names them), and labels are kept only for places before the first
unseen cell.

**Why.** A shape's size can come from another player, and the work grows with its square: a size of 2,000 took
six seconds. Matching labels by cell let a path that went into the dark and came back over a seen cell keep the
label of the second visit, which counts the steps taken in the dark. Both were found by the security review of
2026-11-29. **Rejected:** clipping to `inside` (it is a rule about single cells and cannot bound a box). A
fixed cap with no way to raise it (a page that knows its board is large can pass `mostPoints`). **Still the
page's job:** planning over what the viewer knows; the board cannot take back what a planner read
(kit/BOARD.md, "The page's job").

## A heavier grid line every so many cells is an option, off by default

**Decision.** `Kit.ui.Board` takes `gridMajorEvery` (whole cells; 0 or left out for none) and draws those
boundaries, counted from the board's first column and row, twice as wide in the palette colour
`--board-grid-major`; the ordinary line stays `--board-grid`. A page sets either colour through `palette`.
Which boundaries are heavier is a pure sum, `Kit.boardPicture.gridLines`.

**Why.** Asked for by the play-screen team: a pale line on every cell and a darker one every few cells helps
count distance by eye. Both spacings suit someone (every 5 cells, every 10, a room module), so it is a number the
page gives. **Rejected:** on by default (it would change the look of every board already approved).

## What one player can do to another's view: closed after the security review

**Decision.** In `Kit.viewerView`: a footprint is cut to the board before any cell is listed. Owner names come
only from the viewer's `owns` list, which whoever holds the scene sets; a viewer's id is never an owner name.
Every ruled thing is copied once, checked by its row (`check`) and given its cells, owner and look before the
viewer is read, so a malformed thing is refused in the same words for every viewer. Kinds are looked up by their
own names only. The viewer is copied once and rule functions get the frozen copy. A memory's whole shape is
checked. `board.light` is always sent (null when the scene has no light map). The doors row sends `state`
through `seenAs` (a locked door looks shut to all but its owner and a referee; a state the row does not know
looks shut); the lights row sends `bright`, `dim`, `colour` and `isOn`, as `Kit.light` rows have them.

**Why.** The review of 2026-11-29 found that the bytes promise held but that one player could stall every view
(ten hidden pieces of size 2,000 took 13 seconds), gain the referee's notes by joining under the id "referee",
or break everyone else's view with one malformed mark. **Rejected:** refusing a size that reaches past the board
(a piece hanging over the edge is legitimate). The id as an owner name nobody declared. Dropping a malformed
thing for everyone (it loses data silently and hides the fault). Stripping ids from errors (the error loses its
fix; the header says an error's words are for whoever holds the scene and never go to a viewer). Sending a
game's unknown door states as they are (it would tell a game's own secret states). **Still the caller's:** the
glow of a light the viewer cannot see is told by the light map the caller hands in; the header gives the recipe
for a game that wants no such glow (build the light map from the lights that viewer is shown).

## A palette of rows, and a screen that makes a map and plays on it

**Decision.** `Kit.ui.TilePalette` is one radio group of rows in groups (one Tab stop; arrows, Home and End pass
over disabled rows), each row a button 44 px high at every pointer with a swatch (a fill and a glyph), a hint and,
when it cannot be chosen, why; it stands, or lies in a sideways `ScrollPane` on a phone. A disabled row uses
`aria-disabled`, so the row and its reason are still read out. The `mapmaker` screen edits a `Kit.mapMake`
map and plays on a copy of it: what Play changes (doors, lamps) is dropped on going back to Make. A wall's or a
door's side is chosen in a palette of sides. Ground and rooms are painted with the board's fog tool. A viewer's
board is `Kit.boardPicture.cut` of the ground by `Kit.light.boardLight`, with the viewer's own piece always
kept, pools of light only for lamps seen now, and room names cut to remembered cells.

**Why.** A palette's rows are whatever a page chooses one of (kinds of ground, tools, viewers), so the component
knows nothing of maps. Play on a copy keeps one undo history and means a map is never changed by playing on it.
The board's `cellChosen` carries only the cell, so a side cannot be read from where a tap fell.
**Rejected:** Play editing the made map. Guessing the nearest side from `pointerMoved` (throttled, and not
reliable under a finger). Handing a viewer the whole map with light 0 (the data the board holds would leak the
map; a page check proves the viewer's board holds only what it sees or remembers, and went red when the whole map
was handed). 40 px rows under a fine pointer, as the board rail has. **Gaps recorded:** the board has no intent
for a press on a cell's side, and no terrain look for a pit (the screen hands one in).

## A plan's words are bounded: long text is cut, too many is the page's mistake

**Decision.** Text in a plan or a stepper row can be another player's words, so the kit holds them to
`Kit.uiLogic.PLAN_LIMITS` (12 lines, 6 blockers, 100 rows; 80 characters of title, 40 of a label, 160 of a value
or a cost, 240 of a reason, 32 of a button). A text over its limit is cut and ends in a mark. A list over its
limit is refused by `planChecked` and the amount rules, naming the limit and the fix. `ConfirmPanel` and
`AmountStepper` draw through `planDrawn` and `amountRowsDrawn`, which keep lists to the limit with a note of
how many were left out. Trailing full stops are trimmed by a walk from the end. Blockers are keyed by place.

**Why.** The security review of 2026-11-29 froze a page for 3.3 seconds with 40,000 dots and a letter in one
line (a pattern that backs off), and drew a 5 MB title with 200,000 lines. Refusing a long text would let one
player's words stop another player's act, so text is cut; the page builds the lists, so too many is its mistake
and it is told. **Rejected:** refusing long text. Cutting lists silently in `planChecked` (it hides a page's
mistake). An option that raises the limits (no use found needs more). **Still the page's:** a plan built wrong
(no title, an empty field) throws in the panel; a page that puts a player's text into a line checks it first.

## Light levels are rows, a refused map says why, and saved maps are held tighter

**Decision.** `Kit.light`'s levels are rows ordered by a rank (`LEVEL_ROWS`: label, rank, seen), dark, dim and
bright by default, and `Kit.light.configured({ levels })` lays a game's rows over them. A light keeps its two
ranges (`bright`, `dim`) and may name the level each gives (`gives`); senses and the ambient level name levels
by id. `Kit.mapMake.lightSwitched` lights a light or puts it out in place. `cleanedOrWhy` is a second function
that returns `{ ok, map, why }`; `cleaned` stays its map or null. A saved map is refused for a hole in a list,
two walls on one boundary, two doors in one place, a picture not wholly on the map, a picture path with a `..`
part, or a light colour outside a few plain forms; `isPlainText` also refuses C1 controls, half a surrogate
pair, line separators and the marks that turn the direction of text.

**Why.** Three fixed levels assumed one rule system: a game with moonlight between dim and dark, or a darkness
no ordinary sense sees through, could not say so. Rows ranked by a number let a game slot a level in without
restating the kit's rows, and the default three keep their old numbers, so nothing changes for a caller who
configures nothing. A screen that can only say "refused" for a pasted map leaves a person guessing. The stricter
rules are the ones the edit functions already hold, so a cleaned map is one the edits could have made.
**Rejected:** a list of ranges for each light (it would change every saved light and the viewer view's light
row). An option on `cleaned` that changes what it returns (one shape a function; callers that check for null
are untouched). Printing a refused value whole in the reason (a reason is shown to a person; an odd value is
described, not quoted). **Cost.** Saved maps with an overhanging picture, an `rgb()` light colour or a doubled
wall now load as refused, with the reason.

## One sum for a path past its budget and one for the heavier grid lines

**Decision.** `Kit.walk.labelsByPlace` and `Kit.walk.pastFrom` say which step a label belongs to and where a
path passes its budget (a step that says so, or a label that does); `Kit.tiling.heavierLines` says which grid
lines are the heavier ones (every so many cells from the first edge, the two edges left out). The full board
(`Kit.boardPicture`) and `Kit.ui.GridView` both ask them, take a path as `{ cells, labels }`, and name the
spacing `gridMajorEvery`. `kit/board-picture.js` now needs `tiling` and `walk`, which load before it.

**Why.** A review found each view had its own sum and the two already disagreed: handed one plan with no
labels, the grid view drew the part past the budget and the board drew none; on a board ten cells wide with a
line every five, the board drew its two edges heavier and the grid view did not. Each test pinned its own rule,
so the tests guarded the disagreement. **Rejected:** the grid view needing `board-picture` (it would pull the
board's sight and geometry into a component kept apart from them on purpose). Keeping both names for the
spacing (one idea, one name). Edges drawn heavier (an edge is the board's outline; a heavier line there says
nothing about where cells are). **Cost.** A page that asked the board for a heavier line and liked its edges
heavier loses that; the option was added this week and is off by default.

## A made map goes through a viewer's view and back onto the board

**Decision.** `Kit.mapMake.sceneOf(map)` gives the scene `Kit.viewerView.of` reads, and
`Kit.mapMake.mapOfView(view)` gives map data back from a view, holding only what the view holds: a cell the viewer
knows nothing of is a null tile, and `boardOf` gives null there, which is how the board already reads a cell it
was not handed. `mapOfView` reads a view by the rules of `cleaned` and throws naming the part; a saved map still
may not hold a null tile. A door state row may say `looksLike`, and `Kit.doors.lookOf` is what a viewer who does
not own the door is told. A game's own fields on a tile, a wall kind or a door state are kept (plain data, at
most 16 deep, under names the kit does not use, stored as frozen copies). The door words are an option. There
is one `isPlainObject` for these files, the prototype check `Kit.viewerView` uses.

**Why.** A review found the two halves did not meet: a made map's walls had no id, so the viewer view refused
them; each screen kept its own terrain table to draw a view; and the look of a door state lived in the viewer
view, so a game's own state was sent as "shut" whatever it blocked. The row that owns a state now says how it
looks. **Rejected:** ids on walls in saved maps (every saved map would change; the viewer view takes an id
from a row instead). A look that points to a state that itself looks like another (so `lookOf` is one step
and never loops). Splitting `mapMakeOver` now: it is a module's closure of small functions, as `doorsOver`
is; the saved-data part could later move to a builder of its own with no change a caller sees. **Cost.** An
object made in another window is refused by the stricter check; `Kit.doors.WORDS` is frozen.

## Walls and regions in a viewer's view

**Decision.** A rule row of `Kit.viewerView` may name its things itself (`idOf`). The kit's walls row names a
wall by its boundary, so either side gives the same name, and sends it without an id. "Known" means seen now,
or a tile in the viewer's memory; a region is shown when one of its cells is known and its cells are sent cut to
the known ones, once each, by row then column. `DOOR_LOOKS` is gone: `doorsRule(doors)` asks the doors object
how a state looks, and a state not in force is refused, not sent as shut. A thing whose cells are all off the
board is refused in a scene, as it already was in a memory. `tools/test-map-view.js` runs the map maker, the
viewer view and the board's picture code together.

**Why.** A made map's walls have no id, and saved maps should not change to gain one. A region's whole shape
would tell a viewer the plan of rooms not yet seen. An owned mark off the board was sent once and then broke
the next view made with that memory. **Rejected:** a row for art (a picture is one file and shows more than the
cells seen, so the kit fails closed). **Cost.** A region's label and look are sent whenever any of its cells is
known, so a change made while the viewer is away is told; `differences` matches walls by place in the list,
not by name. The viewer view's unit file takes about a minute on a loaded machine.

## The grid view: a colour of a row's own, and a cost offered only where it applies

**Decision.** A tint, an outline or a marker of `Kit.ui.GridView` may carry a `fill` of its own, which wins
over its tone; a tone a page adds to the tones table is drawn in its own property, in a colour the view names
until the page sets it. The walk screen offers a cost that only applies to diagonal steps only on a grid with
diagonal steps; the choice is kept and comes back when the grid has them again. **Why.** Four fixed tones could
not give each player of a co-operative game a colour, and an added tone drew nothing. A cost that cannot apply
is a choice that does nothing. **Rejected:** the logic file naming the fallback colour itself (it is logic and
does not need the theme; the tokens gate caught it). **Cost.** The full board's reach overlay still has its own
single colour.

## The map maker's Play sends views, and a viewer's light is built from the lights that viewer is shown

**Decision.** In the map maker's Play, what each one looking is handed comes from `Kit.viewerView.of`, not from
cutting done by the screen, and a viewer's light map is built only from the lights that viewer is shown. A door
is owned by whoever holds its key. **Why.** The page check added with the change (an edit where a viewer has
never seen leaves that viewer's bytes equal) went red on its first run: the light map was built from every
light, so a lantern in a room the viewer had never seen lit a wall cell the viewer could see, and putting it
out changed the viewer's bytes. The viewer view's header names this as the caller's to mind; the screen now
minds it. **Rejected:** the screen's own cutting with `Kit.boardPicture.cut` (two ways to decide what a viewer
is handed, and only one of them tested for bytes). **Cost.** A lamp round a corner gives no glow to a viewer
who has not seen the lamp; a game that wants the glow hands in the whole light map and accepts what it tells.
A wall kind that stops a step but not sight (a window, a rail) is drawn by the full board as one thin line and
is hard to see on stone; the board's look is approved, so it is reported, not changed here.

## The plan's words are a game's to change, and its limits can be lowered for one panel

**Decision.** Every word the confirm panel, the amount stepper and the confirm flow add is in one table,
`PLAN_WORDS`, and a game lays its own over it through a `words` option or prop. A word it leaves out keeps the
kit's. Each word is checked as plain text within `PLAN_WORDS_LONGEST` characters, and a counting word must hold
`{count}`. An unknown name is refused with the list of names, so a typo is not silently ignored. `PLAN_LIMITS`
can be lowered, never raised, for one panel or stepper through a `limits` option or prop, each a whole number
from `PLAN_LIMITS_LOWEST` up to the kit's limit, so the gallery can show the left-out line with five rows.
There are no words for one line or one reason left out, because a list kept to its limit always reports two or
more. **Why.** A review found the words fixed in English, and the class of the left-out line could not be
promised because the gallery could not draw it. **Rejected:** a words function for each message (it cannot be
checked as text) and raising limits (no use found). **Cost.** A flow's state now carries its words.

## Two walk sums stay, under two names, and they differ at the edge of a budget

**Decision (the director's, 05:23 on 2026-11-29).** `Kit.measure` (older than this branch) and `Kit.walk` both
stay; `Kit.walk`'s ready cost is named for what it charges, `Kit.walk.oneThenTwo` (it was `alternating`), so no
one rule name has two sums, and the documents say how it differs from `Kit.measure`'s rule 'alternating': `Kit.measure`'s search charges every diagonal
step 1.5, the average of the real 1 and 2 (its own header says so), and `Kit.walk` charges 1, then 2, in turn.
A walk measured along a ruler agrees in both (a test holds that); the cells within a budget do not: from one
cell on open ground `Kit.walk.reach` holds 36 cells at a budget of 3 and `Kit.measure.reach` 28. A game uses
one of the two for both its reach and its walk. **Why not one sum now.** `Kit.measure` is read by
`Kit.tabletop`, the board sample and the board's own drag preview, all approved and owned outside this
branch; changing what they count changes where pieces may move on screens this branch does not own.
**Rejected:** renaming `Kit.measure`'s rule here (the same outside callers pass its name). **Cost.** Two sums until the board's owner moves `Kit.measure` onto `Kit.walk`'s price on squares or renames
its rule: a gap listed for that owner, not done in this branch. Also: a search's limit of cells is now an option (`mostCells`), and
its error names the fix that is left when the board already has an edge.

## A colour from outside is checked by its form, and set as one property

**Decision.** Every colour a page hands to `GridView` or `TilePalette` (a kind's, a tint's, an outline's, a
marker's, a swatch's) goes through one checker, `Kit.uiLogic.plainColourOf`: a token name (two dashes, a
letter, then letters, digits, dashes and underscores), `#` and 3, 4, 6 or 8 hex digits, a colour name of
letters, or `rgb()` / `hsl()` holding only numbers, percent signs, commas, spaces and one slash; 64
characters at most. The view also asks `CSS.supports`, and sets the value as one property through a style
object, never by joining text. **Why.** A security review found that a fill beginning with two dashes was
written whole into a style, so text after it could add declarations (a transform, a `url()` of an outside
address) on every other player's page, and that a palette swatch could itself be a `url()`. No accepted
fill can hold a semicolon, a brace, a quote, a backslash, `url(` or a `var(` of its own. **Where.**
`kit/ui/logic.js`, which both `grid-logic` and `palette-logic` already need, so neither loads the other.
`Kit.mapMake`'s own colour forms stay in `map-make.js`: asking that file would pull map code into the UI
layer. **Rejected:** trusting the style object alone (it does drop a hostile value, but silently, and the
logic would then accept in node what the browser drops).

## What a viewer remembers never changes with the present; a door may have an owner

**Decision.** `shown: 'known'` is gone from the viewer view: a memory never makes a present thing shown.
A region is sent now only on cells seen now; its remembered cells live in `lastSeen.regions` and come from
the viewer's own memory. `doorsRule(doors, { ownerOf })` gives a door an owner (by default its `owner`
field): the owner and a referee are sent the real state, anyone else its look. Marks take the grid
(`marksRule(tiling)`), because `Kit.tiling` already finds the cell under a point; pieces, doors and walls
are documented as squares only. The view no longer keeps its own list of light ranges (they are
`Kit.light`'s to check) and takes side names and the plain-object test from `Kit.doors`. **Why.** A
security review showed that a region added on ground a viewer only remembered was sent, and that the bytes
test's own witness counted remembered cells as seen, so it stayed green; an architecture review showed the
header promised door owners the row did not have. **Cost.** A game whose own rows cut cells passes its
rules to `remembered`, or the two parts of such a row are not joined.

## A piece on the full board and the shell chips keep their drawn size with a 44 px press area

**Decision (superseding the QA round 1 pushback).** Piece buttons on the full board and the Back and Restart
chips in `index.html` keep their approved drawn size (pieces as large as their cell; chips 38 px tall with an
8 px gap), while taking presses across at least 44 CSS px (`Kit.boardGestures.TUNING.pieceLeastPress` and
`Board` prop `pieceLeastPress`, defaulting to `44`). On the board, a pointer tap off every disc, name and door
within half of `pieceLeastPress` of a piece's centre chooses the nearest such piece (`Kit.boardGeometry.pieceNear`)
while no piece is chosen; once a piece is chosen (`selected`), the wider reach is `0` so a tap beside any piece
still means its cell for a one-cell move, while a tap on the disc still chooses the piece. Drags, hover, long
presses and keyboard keys still read discs and cells only, and `pieceLeastPress={0}` turns the wider area off.
In `index.html`, `.chip::before` widens each chip's hit box by `calc(-3px - var(--border))` on every side without
drawing anything or reaching the neighbouring chip. **Why.** On a 390x844 phone a Scout disc can measure 13 px
across; widening the invisible hit target lets a fingertip select it reliably without changing the visual design
or blocking adjacent cells once selected. **Verified.** Unit tests in `tools/test-kit.js` (`pieceNear`,
`pieceLeastPress`) and phone page tests in `tools/pages/walk.js` (15 px beside Scout's disc, chip hit bounds).

## A made map keeps a game's own fields, removes rows by null, and bounds a pasted map by its work

**Decision.** Every row a map holds (walls, doors, lights, regions, art) keeps a game's own fields as plain
data through every edit and through `cleaned`, or the call is refused naming the field; nothing is dropped
without a word. `null` removes a row in every `configured` (door states and acts, light levels, tiles, wall
kinds), refused while something still names the row and for the rows the kit falls back to (floor; dark, dim
and bright). A pasted map is bounded by the cells of all its regions together (`REGION_CELLS_MAX`, 32,768)
and the reach of all its lights (`LIGHT_WORK_MAX`, 65,536), chosen from measured cost: at the limits one
view takes about 30 ms and one pass of light about 50 ms on a board 128 cells a side, and a 17 MB pasted map
is refused in 2 ms before any row is read. **Why.** Reviews showed a door's own field lost on the first
reload with no reason given, a game with no locks still offered a lock act, and a map inside every limit
that took 2 to 3 seconds and 15 MB a view.

## One function from a view to the full board; unknown ground has one meaning for rules

**Decision.** `maker.boardViewOf(view)` gives the board, the light, the pieces (those remembered carrying
the board's "remembered" state) and the joined regions that `Kit.ui.Board` takes, so no screen cuts, lights
or remembers by hand. For drawing, a cell the viewer knows nothing of is null; for rules,
`boardOf(map, { unknown })` puts a row there, and `Kit.mapMake.UNKNOWN_GROUND` is the kit's (it stops a
step and a line of sight). `maker.walkCost(board)` is the `Kit.walk` cost over a map's ground, and
`maker.viewRules()` the viewer-view rows a configured maker's scene needs. **Why.** An architecture review
found each demo screen turning a view into the board's props its own way, and every example in the kit
crashing on a viewer's own map.

## Blank text is a player's, not a page's mistake; the page says where the focus goes after Cancel

**Decision.** Text in a plan or a row can be another player's, and a player can leave it blank, so blank
text is drawn as `PLAN_WORDS.blankText` (blank button words as Confirm and Cancel) instead of stopping the
page. Text that is not text at all is still refused, because only the page's code can make it. An error
quotes at most `PLAN_ERROR_VALUE_MOST` (60) characters of a value, so a long text is never copied whole
into every error and log. Errors use the kit's form, the cause then "; fix: ". After Cancel, `ConfirmPanel`
puts the focus where the page's `returnFocus` says, once the page has redrawn: the panel knows when a
Cancel happened, and only the page knows where the person came from. **Rejected:** the panel guessing a
place to focus (it is gone by then, and cannot know the page), and every page writing its own timer.
**Not claims, so not checked:** how many lines the demo's log keeps, and the demo's own words after Cancel.

## The board draws one grid at a time and takes its grid from the board; hexagon marks are areas, not dots

**Decision.** `Kit.ui.Board` reads `board.tiling` ('square' by default, 'hex-pointy', 'hex-flat') and every board
module follows it: the camera fits a board to the box its cells fill, a press names the hexagon under it, a
wall or door is a segment between two shared corners, the fog is a small image sampled by hexagon and scaled up
with smoothing, a picture is clipped to the union of the cells, and a piece is placed by its middle (a large
piece by the mean of its cells' middles). Distance on hexagons is steps; a fog brush covers the cells within
`floor(radius + 0.5)` steps. Squares keep their own short sums, so a board that names no grid is drawn and pressed
exactly as before (`tools/test-board-tiling.js` compares the two). On hexagons the reach, a template, a brush
and the selection are soft filled areas with one outline weight, never a mark on each cell, and every colour,
alpha and width of them is a row of `HEX_LOOK` in `kit/board-draw.js`, so the restyle planned in the visual audit
is a table edit. A finger works a door within half of `TUNING.doorLeastPress` (44 px) of its side and paints
with a brush at least `TUNING.brushLeastPress` (44 px) wide at any zoom; a mouse keeps the tool's own reach.
**Why.** The hexagon engine (sight, light, doors, the map maker's model) already existed but the board and the map
maker screen drew and pressed squares only, so a hexagon map could not be made or played. **Rejected:** a
second board component for hexagons (every prop and test would be written twice), and drawing hexagon reach
with the square board's dots (the owner calls the dots an eyesore; the audit asks for one soft area).
**Not claims, so not checked:** that the hexagon fog's soft edge reads well at every zoom (looked at in
pictures only), and that a viewer is sent the map's picture (the viewer-view has no art row, as before).
**Limit.** A wall on a hexagon is named by the side it is given on, not by a name shared by the two cells, so a map
that lays the same boundary twice from both cells has two walls that look as one.

## The board reports a context press, and a long press on something opens its menu instead of pinging

**Decision.** `Kit.ui.Board` raises `contextPressed` ({ target, point, screen, client, how }) where a person asks for the
menu of what is under their hand: a right click that does not move past the pointer's slop, a long press on a piece, a
door or a thing, and the menu key (ContextMenu, or Shift and F10) on the focused piece or the cell cursor. `target` is a
piece by id, a door as `doorToggled` gives it, or a cell. A right drag still pans, from where it was pressed. A long
press on open ground still pings. A "thing" is a piece, or terrain the page marks `isThing`; the kit does not guess it
from a terrain's id or whether it blocks. The board opens nothing and asks for no capability, so a spectator can be
shown a menu of what the page lets them do. The machine (`Kit.boardGestures`) says where in the board's own pixels;
the view adds the window's (`client`), the one fact it cannot know.
**Why.** A game master and a player need the menu games and tabletop sites give: right click at a desk, hold on a phone,
the menu key on a keyboard. The right button used to pan at once, so a click on it could say nothing.
**Rejected:** a `contextmenu` DOM event as the source (it fires after a right drag, from a touch's long press on some
phones and from the keyboard with no point, so the board could not tell a click from a pan, or one source from
another); a new threshold for the right click (the tap's slop already says how far a hand may slip); reading "thing"
from the terrain's name or blocking (a domain rule that only usually holds); long press as a menu everywhere (a press
on open ground has nothing to open, and pointing is what it already does).
**Not handled, not verified:** a Mac's control click (see the next entry), and a real finger's long press (tested as pointer events).

## A long press on open ground can be a menu (a board option), and a control click is a right click

**Decision.** `Kit.ui.Board` takes `longPressOnGround`: `'point'` (the default, as before: a finger held on open ground pings) or
`'menu'` (the same hold raises `contextPressed` with target `{ kind: 'cell', x, y }` and pings nothing, as mobile games do).
It governs a finger and a pen, not a mouse: a mouse has the right button for the menu and keeps its hold as a ping. Any other
word throws on the first input, naming the two (the check lives in `Kit.boardGestures`, as `pieceLeastPress`'s does). The
Hearthside page sets `'menu'`; every other game is unchanged. Also, a primary press of a mouse with Control held, followed
by the browser's `contextmenu` event while it has not moved past the slop, is a context press, as a right click is: the press
is turned into a context press by the event, so it chooses and pings nothing. A control press for which the browser sends no
`contextmenu` event (Windows, Linux) stays an ordinary tap.
**Why.** The owner's decision for a phone: holding anywhere opens the menu, whatever is under the finger. The kit is a maintained
component other games import, so the choice is a setting named by what it means to a game, with today's behaviour as the
default (`rules/meta/make-it-a-setting.md`). A Mac's control click is how a Mac user means a right click.
**Rejected:** a boolean such as `menuOnLongPress` (it does not say what the other value does, and 'menu' is not the only thing
a game could want on open ground); making `'menu'` apply to a mouse too (a desk user loses a quick ping with no gain, as the
right button already opens the menu); turning every control-primary press into a context press at once, without waiting for the
`contextmenu` event (it would change a Windows ctrl-click for games that never meant it as a menu); reading the `contextmenu`
event as the source of every context press (still rejected for the reasons of the previous entry).
**Not handled, not verified:** the order of events for a control click was only tested as dispatched events (press, `contextmenu`,
lift) in a headless browser, not on a real Mac in each browser; and a Windows or Linux user cannot control click for a menu.

## A light the page marks pressable can be tapped, and has a context target

**Decision.** A row of `Kit.ui.Board`'s `glows` with `isPressable: true` and an `id` can be pressed. A tap with a choosing tool,
off every piece, name and door and off any piece within reach, raises `lightPressed` (`onLightPressed`, `{ id }`) and no
`cellChosen`; a right click, a control click or a long press on it is a `contextPressed` with target `{ kind: 'light', id }`.
A piece under the press wins, as it does over a door. A mouse is on a light within `TUNING.lightReach` (0.35 cell) of its middle, a
finger within half of `TUNING.lightLeastPress` (44 px), as doors have `doorReach` and `doorLeastPress`. It needs no capability:
the page decides who may switch a light. Rows not marked, and every game that hands none, behave as before. The hit test is in
`Kit.boardGestures` (the board hands it the marked rows as `context.lights`), so it runs without a browser.
**Why.** The game master switches a light by pressing it on the board; only a list could do it, because the board raised nothing
for a press on a light. The door pattern (a target kind, a tap intent, a tuned reach) already answers the same need.
**Rejected:** pressing anywhere in a light's pool (a pool is several cells wide and would swallow every tap on the ground it
lights); a new `can` capability (a light has no rule of the kit's to guard, and the page already chooses what to mark);
making every glow pressable (it would change what a tap on lit ground does in every game); reading the ground's own lights
(a brazier) as lights (they have no id and are already reached as a cell with `isThing`).
**Not handled, not verified:** the keyboard reaches no light (a key finds the focused piece or the cell cursor, as for a door on an
edge); a light in unseen ground is the page's to leave out; a real finger on a phone was tested as pointer events only.

## The board's fog edge is a smooth outline of the seen ground, and a label is cut at its name alone

**Decision.** The fog the board lays over unseen ground is made by `Kit.boardPicture.softShade` from the per cell map, sampled at `SHADE_LOOK.texelsPerCell` (4)
texels a cell. The outline is where a blur of the seen ground (a triangle kernel about half a cell wide) reads 55%, so a diagonal of steps is a line and a corner is
rounded. Light comes in from nothing over the first quarter cell from a cell not seen, then follows the cells' own light levels (blurred among seen texels only), and
its peak is read near each texel (within half a cell), so a gap one cell wide, and a cell seen on its own, stay lit. Texels of cells not seen stay fully dark.
Only the fog is softened: a game master's `veils` and the `veil` cut a viewer's marks are drawn with keep their cell's edge, since a test (and privacy) hold them to
exactly their cells. The data stays one number a cell. A name plate is cut at its name alone: the name has the old cap (`NAME_BOX.mostCells`, 3.4 cells) and the words
and figures come on top of it (`nameBox` and `nameLayout` take `fixedLettersOf`), and a cut label keeps room for its figures and a few letters of its name. In the page the
name is the one shrinking, ellipsised part of a flex row, and the words and figures do not shrink.
**Why.** The seen ground was drawn to the cell's side and the old bilinear fog was only half dark there, so the stair of cells showed as a hard rim (the verifier's gaps 6
and 8, the pictures in `shots/kit-edge`); a plate cut its whole text with an ellipsis, so "Sentry hidden 1..." lost the hit points the viewer needs most.
**Cost.** `softShade` takes 3 ms for 600 cells, 4 ms for 2400 and 10.6 ms for 9600 (the texel cap, 120000 texels), measured in node here, once whenever the light changes, not
a frame. `bench --strict` does not regress. The fog image is about 16 times the texels it was on squares.
**Rejected:** a blurred distance to the unseen cells with a feather (a corridor one cell wide went fully dark, found by a sweep); keeping the per cell bilinear fog
and only more texels (the edge is still half dark at the ground's side, so the rim stays); the canvas filter's `blur()` over the drawn fog (not tried: its support differs by browser, and it
would blur the edge of the veils and of the cut the viewer's privacy rests on); softening the veils too (the exact cell test); wrapping a long name to two lines (the plate
is placed by a box estimate, and two lines change its height and its place beside others); shortening the words or figures (the viewer loses what they came to read).
**Trade-offs, not verified:** corners of seen ground are rounded and ground within a cell of the edge is dimmer; the first texel beside a one cell hole is about a third lit
(a faint rim); only fog drawn on squares and hexagons by the node painter and a headless browser were seen, not a phone's GPU or a large hex map's look; a name cut at 3.4 cells
is cut by an estimate of its letters' width, as before.

## Views without a page: Preact's maker and fragment from the kit, libraries given to Node, and a reader of vnodes

**Decision.** `kit/ui/core.js` hands out Preact's element maker as `Kit.ui.createElement` and its fragment as `Kit.ui.Fragment`,
beside Preact's hooks, so a JSX file compiles with `jsxFactory: "Kit.ui.createElement"` and `jsxFragmentFactory:
"Kit.ui.Fragment"` (checked with TypeScript 5.9.3 and the generated declarations). `Kit.ui.h` stays the legacy element
builder. `ui/core` and the components load where there is no page: in a page a missing library is still warned of,
while without a document the interface is simply not defined; `css` and the base rules wait for a document, and `sfx`
adds its two unlock listeners only where `window.addEventListener` exists. A bundle's no-page `window` holds only the
library globals its selection declares, read from the process's `globalThis`, where a Node test puts them; nothing else
from the process reaches the kit. `Kit.ui.readView(view)` reads a Preact node tree without calling components: `text` (every
string and number in props and children, in order), `propsOf(component)` and `attributesOf(name)`.
**Why.** Generic component parts live in clikit, and clikit's Node tests and the product's need the same interface and
components where there is no page. `Kit.ui.h` is used by games and themes, so Preact's `h` takes a new name; a template-tag
stand-in is the private copy the product's owner ruled out. Reading without calling components keeps hooks from needing a
renderer and matches what the template helper read: every value in order, each component's props and each attribute's values.
**Rejected.** Renaming the legacy `ui.h` (breaks every game and theme that draws a plain element); reading all of the Node
global object as `window` (would expose process globals to kit files and change what they see without a page); `load` taking
libraries as an argument only (an imported bundle has no place to pass one); calling components while reading (a hook throws
outside a renderer, and a component's own words were never part of the view's template).
**Cost.** A component's own drawn words are not in `readView(...).text`; `@page` is now only `shell`; the bundle preamble is
one line longer.
**Evidence.** `tools/test-kit.js` covers the maker, fragment, hooks, a component loaded without a page, the three readings
and `sfx`'s guarded listeners; `tools/test-modules.js` covers Node loading, an imported bundle with libraries, the
declarations of the maker and fragment as JSX factories, and the quiet loading of every file without a page.

## Small parts: one radio-group choice row, a tooltip-backed hint, a single primary button, and the caller's icons

- **ChoiceRow is one radio group, not a row of toggle buttons.** Options: `aria-pressed` buttons in a `role="group"`
  (the old markup; a screen reader hears independent toggles for one exclusive setting); native radio inputs (right
  semantics, but a pill look needs restyling the native control and its label); buttons with `role="radio"` in a
  `role="radiogroup"` (one Tab stop; arrows, Home and End move selection and focus, skipping disabled choices, as
  TilePalette does). Chosen: the third. Cost: callers and tests read `aria-checked` instead of `aria-pressed`, and a
  row is controlled through each option's `selected` flag. A press plays Button's click, and `sound={null}` silences it as it does Button's. `Kit.uiLogic.choiceRowChecked` refuses duplicate ids and
  two selected options by name; `choiceRowMoved` owns the keyboard moves so they are tested without a browser.
- **Button's hint is Tooltip's tip, not a `title` attribute.** Options: native `title` (no markup, but delayed and
  not shown on keyboard focus); Tooltip (already styled and shown on hover, keyboard focus and touch press). Chosen:
  Tooltip, with Tooltip putting `aria-describedby` on a single native child so the description belongs to the
  focused control rather than the wrapper. Cost: a button with a hint is wrapped in one `.ui-tooltip` span. Button
  also takes an `icon` slot before its words and `keys` after them, drawn as Keycap.
- **ActionRow refuses a second primary Button.** Options: leave the one-strong-button limit to each product's words
  test (it cannot see a row); draw any children (nothing stops two strong buttons on one surface). Chosen: the row
  throws when more than one Button child has `variant="primary"`, naming the count and the fix; `tools/test-kit.js`
  holds one primary passing and two refused. Cost: a caller that loops must choose the variant itself.
- **Icon takes `path` or `name` with the caller's table, on a 24-unit square.** Options: a global icon registry in
  the kit (one mutable table shared by every product, and the drawings stop being the product's); a path-only
  component (each product keeps an `icon(name)` wrapper, the private copy the owner ruled out). Chosen: `path`, or
  `name` looked up in an `icons` prop; the drawings stay in the product. Cost: a named call passes its table. The
  24-unit square is `ICON_SQUARE`, the line-icon convention; size and stroke are `--ui-icon-size` (18px) and
  `--ui-icon-stroke` (2) so a page restyles them.
- **Section, Heading and Note share one file and semantic tones.** Section draws a `<section>` with an optional
  heading (default level 3); Heading draws `h1`..`h6` from `level`; Note draws one quiet line with an optional
  good/warn/bad tone. Chosen over three files because they are one structure vocabulary and one CSS block;
  `headingTagOf` and `toneChecked` (shared with Chip) refuse bad values with the fix. Cost: a boxed variant is a
  page class, as restyling allows.
- **Sizes of the small parts are tokens.** `--ui-keycap-size` (11px) and `--ui-chip-size` (12px) join the two icon
  tokens in `ui/core.js`. Rejected: hard-coded sizes (a page cannot restyle them without copying the rule) and
  sharing the note size across chips and headings (one token with three meanings).

## Forms and lists: a native one-line form, a list of rows, the empty state as a variant, a framed card, a leaping stepper, and one icon part

- **InlineForm is a native `<form>` with a submit Button.** Options: a row of fields and a Button whose press the
  caller wires, with its own Enter handling on each field (every caller repeats the key code); a native form (Enter in
  any field submits through the browser, a screen reader hears a form). Chosen: the form; `Button` gained a native
  `type` (default `button`, so no existing button submits anything). `canSubmit` false disables the button and ignores
  a submit that still arrives. Cost: `onSubmit` is called with the event already stopped.
- **Rows and Row are a `<ul>` of `<li>`.** Options: `List` (a listbox with selection; a row of controls inside an
  option is wrong to assistive technology); plain divs (no count of items for a screen reader). Chosen: a native list;
  a row is a label, a value, at most one note, and its controls as children, with no borders between rows.
- **The one-line empty state is `Empty variant="line"`, not a new part.** Options: a second component (two names for
  one job); a class on the boxed state (the box's title, text and action would still be drawn). Chosen: a variant that
  draws one `<p>`; an unknown variant is refused by name.
- **Card takes `head` and `foot` only when it is not pressable.** A pressable card is a `<button>`, which cannot hold
  another control, so it throws naming the fix. A card with either is marked `data-framed`, and only such a card wraps:
  wrapping every card put a long body under its mark.
- **AmountStepper's `leap`.** Options: a second stepper for large moves; PageUp and PageDown alone (no pointer way);
  outer buttons and the keys. Chosen: both, landing on the first choosable row at or past the target and stopping at
  the ends (`amountStepped(rows, amount, direction, by)`); the button words count the leap (`stepUpBy`, `stepDownBy`).
- **useMeasured returns a signal of `{ width, height }`.** Options: a callback per resize (the caller keeps its own
  state); a signal (a component that reads it redraws only when a side changes). Chosen: the signal, from one
  ResizeObserver per mounted component, with a window resize listener where there is no observer.
- **TextField keeps its `useRef` label id.** DeepSeek's draft dropped the hook so a Node test could call the field;
  that gave the input a new id on every keystroke's redraw. Chosen: the hook, and the field's new attributes are held
  in the browser (`tools/test-ui.js`), as hooks throw outside a renderer.
- **Button's busy spinner stands in the flow, in the icon's place.** Before, an absolutely placed spinner drew over
  the middle of the label, which was faded to a third. Options: keep the overlay and hide the label (the button's
  words vanish while it works); a spinner before the words. Chosen: before the words, the words at full strength.
  Cost: a busy button is about one icon wider while busy.
- **The creator draws its icons with `Kit.ui.Icon`.** `Kit.creator.Icon` was a private copy of a generic part.
  The creator keeps its table (`Kit.creator.ICONS`), `drawingOf` (a name the table lacks still draws a dot, where
  `Kit.ui.Icon` would refuse it) and its three sizes as classes that set `--ui-icon-size` and `--ui-icon-stroke`.
  Evidence: landscape pictures of the creator before and after differ in no pixel outside the turning figure.

## Over a board: a surface placed beside a box, a context menu, a speech bubble, and a banner cut to lines

- **One pure placer for every surface beside a box.** `placePanel` (ui/logic.js) placed only a popover, under or over
  its button. Options: a second placer for board surfaces (two answers to one question); one placer that knows sides,
  `taken` boxes, tiers of boxes to `avoid` and a `held` side. Chosen: one, `Kit.uiLogic.placeBeside`
  (ui/anchor-logic.js); `placePanel` is gone, and the popover and the creator's perform panel call
  `Kit.ui.placePanelBeside`, which fits the panel's height to the larger of the room under and over the button.
  Cost: O(sides x places along a side x boxes) a call; a side is tried in 8px steps.
- **When no place is free, the caller says what happens.** Speech can wait and is said elsewhere (a log), so a bubble
  is not drawn (`whenFull: 'hide'`, the default, gives null). A menu the person asked for must open, so it stands
  where it covers least (`whenFull: 'cover'`): what is `taken` first, then its own box, then `avoid`; Hearthside's
  token menu already did this. A hidden-only rule left the gallery's crate menu unopenable on a phone.
- **A held side is kept while any place on it is free**, nearest to where it stood along that side, whatever walks under
  it; only when its side has no free place is the place chosen anew. Options: re-place on every move (the bubble jumps
  sides as tokens pass); hold forever (it covers what walks into it).
- **What a surface would rather not cover is weighed in quarters of the smaller box**, tier by tier, so a sliver more or
  less of a token moves nothing, and ground larger than the surface counts by how much of the surface lies over it.
- **Two surfaces never keep clear of each other both ways.** The gallery's two bubbles first each took the other's place
  as `taken`, and they chased each other round their tokens without end (a page that never settled). The first
  surface keeps its place and only later ones keep clear of it; `Anchored`'s `onPlace` says so.
- **ContextMenu: disabled rows stay focusable (`aria-disabled`) and a row's keycap presses it while the menu has
  focus; a press does not close the menu, the caller does.** As in Foundry and BG3, an unavailable act is listed and
  says why in its note. The hooks (first-row focus, outside press, Escape and Tab, focus back to the opener) live in
  `MenuHold`, so the drawing reads through `readView` in Node. By the time the menu's effect runs, `Anchored` has
  placed it, so its first row can take focus; a menu that must open says `whenFull="cover"`, since a hidden one cannot.
- **Bubble colours are the theme's ink and panel swapped** (`--ui-bubble-surface`, `--ui-bubble-ink`), so speech
  reads as apart from the page's own panels in every theme without a new colour. Width `min(16rem, 70cqi)`.
- **Banner gains `mostLines`** for the floating lines of a small screen: the words are cut, carry the whole text in
  their title, and are whole while focused. A refusal, a fault (its detail joined into `text`), a standing line and a
  quiet line are all Banner props already, so no second notice part. `.ui-lines-cut` is weightless (`:where`) so a
  part's own rule beats it.
- **`AnchoredAt` is exported** for a caller that places several surfaces in one pass with `placeBeside` itself.
- **Revisit if** a page needs a surface that keeps clear of later ones too (then place them together in one pass), or
  a menu taller than its room (it scrolls inside today).

## Windows: a floating window that is not modal, and a phone's bottom panel kept open, each a part of its own

- **Window is not the kit's `Dialog`.** Options: `Dialog` without `showModal` (the native element's non-modal `show()`
  gives no Escape, no focus return and keeps the dialog's centred card); a new part. Chosen: a new part on a `<section
  role="dialog">`, as tabletop tools draw their sheets and journals (a title bar with icon buttons over a body that
  scrolls). It takes the focus as it opens, closes on Escape and on its close button, gives the focus back to what
  had it, and keeps Tab inside while the focus is in it (`focusWrapped`); a pointer still reaches the page around it,
  so it never traps the person. Cost: a page with two windows decides which is on top itself (`onRaise` says which
  was pressed); the gallery does it with a class, so no element is moved and no focus is lost.
- **A window's place is an offset from the home the page's layout gives it**, `{ dx, dy }` in CSS pixels, controlled
  (`offset`, `onMove`). Options: the window placing itself absolutely (two rules for one place, and a page's grid
  of homes would be lost); an offset drawn with the `translate` property. Chosen: the offset, so the page's own
  `transform` is untouched. A drag or a nudge is kept inside the element the window stands in: its left and top edges
  and its bar always stay in, and where both ends cannot hold, the left edge and the bar win, since the title and
  the close button are there. A window left past an edge when its area shrinks is moved back in.
- **Dragged by its whole bar; moved by the keyboard from its grip.** Options: the grip alone (a small target, and
  not how tabletop windows move); the whole bar with no keyboard way. Chosen: a press anywhere on the bar that is
  not one of its buttons drags it, and the grip is a button whose arrows move it `WINDOW_NUDGE_PX` (16px, a line of
  text).
- **BottomSheet is not the kit's `Sheet`.** `Sheet` is modal; a phone's panel of tabs stays open beside the board.
  It is controlled the way `ChoiceRow` is: each tab says whether it is `selected`, `open` says whether its panel
  shows, and one callback, `onOpen(id)` or `onOpen(null)`, carries both a press on a tab and the handle. Each tab
  carries its `content`, as `Tabs`' tabs do, rather than one `children` for all; unlike `Tabs`, every tab's panel
  is drawn and the others hidden, so what was typed in one is there when it is chosen again. At most five tabs, as
  the platform conventions have, and a mark of at most three characters ("99+"), each refused with the fix. Escape
  hides it and the focus goes to its tab; Tab is not kept inside it, since it is the page's own panel and the board
  must stay reachable from the keyboard. A `head` carries the page's controls along its top edge, beside the handle,
  so they are there when it is hidden. Its open height is a token, `--ui-sheet-most` (55dvh).
- **A field lets Escape and Tab go on.** Every kit field stopped every key from reaching the page, so a game's keys
  were not steered by typing; it also kept a window or a panel around the field from closing on Escape and from keeping
  Tab inside. Neither key is a game key (`kit/input.js` reads directions, Space and Enter), so both now go on; every
  other key is still stopped. Found by the browser checks, which a Node test of the window alone could not see.
- **No older copy moved.** No draggable window or tabbed bottom panel existed in the kit. `Kit.look.panel.Panel` is
  a single scrollable dock, at the bottom in portrait and at the side in landscape, hidden whole by a button: not a
  tabbed phone panel, so its callers stay on it.
- **Revisit if** a page needs a window resized by a corner, or a panel dragged up and down by its handle as well as
  pressed.

## Bubble room: a small bubble for words with no room, solid floating surfaces, soft banner tones, controls above a sheet, the desk size checked

- **Words with no room stand as a small bubble, never as nothing (owner answer 20.2).** `Kit.uiLogic.placeBesideOrSmaller`
  tries the whole surface with `placeBeside` and, only when it has no room, the stand-in's size under the same rules
  (clear of what is `taken`, kept to its side), so the small bubble is as clear of tokens and words as a whole one.
  Nothing is drawn only when even the stand-in has no room. `Anchored` takes the stand-in as `smaller` (a function of
  the place, like `children`) and marks it `data-smaller`; `Bubble` draws it with `small`: three dots pulsing in turn
  (`ELLIPSIS_PULSE_S` 1.2 s, stagger 0.2 s), still at full strength under reduced motion, a finger-sized target, the
  words kept whole for a screen reader and in `title`. Options: a fixed small size in the kit (the page's font and
  padding decide it, so it is measured like the whole one); the small bubble as a mode of `Anchored` (the stand-in is
  the page's, any part can be one).
- **A press on a small bubble is the page's (`onPress`); the gallery says the whole line in its log and lets that
  speaker go first.** Options: drawing the whole bubble over everything with `whenFull: 'cover'` (tried: it covered
  the very tokens the rule keeps words off, as the pictures showed); a kit callback named `onExpand` (`onPress` already
  says it, and what "whole" means, a log or a chat line, is the page's). Chosen: the line is read whole where the page
  keeps lines, and the speaker moves to the front of the speaking order, so its words stand whole beside it wherever
  they then fit and another speaker gives way. Revisit if a table wants the whole bubble drawn over the board anyway.
- **Floating surfaces are solid.** A context menu, a window, a popover and a bottom sheet stand on an opaque floor,
  `--ui-float-floor` (the default panel colour at full strength), with the skin's `--panel` drawn over it on a
  `::before` layer (`.ui-floating`), so a glass, gradient or transparent panel still shows its look and nothing behind
  is readable. Options: `--panel` at full opacity (changes every skin's panel everywhere, cards too); a stronger blur
  (words behind still read through at 0.78). The `backdrop-filter` blur of these four is gone: nothing shows through.
- **Banner and toast tones are a tinted surface and a sign, not a coloured edge.** Every tone keeps the neutral soft
  edge; the surface is washed with the tone at `TONE_TINT_PERCENT` (16%), and each tone has its own shape (a cross in a
  ring for a refusal, a triangle for a warning, a tick for good), so it reads without colour. A banner's own `icon`
  still wins. Revisit if a skin needs the tone stronger than a wash.
- **A bottom sheet's `head` stands above its top edge**, not on its handle row: the board's controls rise with the sheet
  and never sit on it (they did at the desk size, over the handle). Options: keeping the controls on the handle row
  (the handle and the controls fight for one line on a phone); a page rule moving its own controls (each page would
  repeat it).
- **`check` runs the gallery's page test at the desk size too** (`test-ui.js --landscape`). The three scroll-pane checks
  that failed there failed in the test tool, not the kit: `touch-scroll.js` started a drag at a point clipped only to
  the screen, so in a scrolled gallery the finger landed past the scroll pane's visible bottom, on the game canvas.
  It now clips to every clipping ancestor and starts where the element itself is the nearest scroller.

## Kit UI gaps: passed-through events, an unavailable Button, a ref on TextField and a key cap that keeps its width

- **Button passes pointer and focus through.** Options: mouse enter and leave only (misses pen and touch pointers); pointer enter and leave plus focus and blur on the native button. Chosen: the pointer and focus events, so a page explains the pointed or focused button elsewhere.
- **Unavailable is not disabled.** Options: the native `disabled` button (not focusable, no press, so a page cannot say why); `aria-disabled="true"` on a button that still takes focus and calls `onClick`. Chosen: the second, dimmed by a little less than a disabled button, with a dashed edge and without its blocked cursor, so the two states stay distinct (text contrast in the default skin: 16.8 enabled, 7.4 unavailable, 4.8 disabled) and the press can explain itself.
- **TextField takes an `inputRef` prop, not `ref`.** Preact keeps a function component's `ref` for the component instead of putting it in props; `inputRef` reaches the input itself so a page can focus it and move the cursor to the end. `onFocus` and `onBlur` pass through beside it.
- **A key cap can hide without changing the button's width.** Options: drop the Keycap from the tree (the button narrows under the pointer); reserve a fixed CSS width (wrong for keys of different widths); draw the same Keycap hidden with `visibility: hidden` while `keepKeycapSpace` is true and `hideKeycap` hides it (named like `hideLabel`). Chosen: the hidden Keycap, so the box and width are exactly the shown cap's. `InlineForm` forwards `submitKeys` to the submit Button's `keys`.
- **Evidence.** `tools/test-kit.js` reads every new prop through `readView` (a small hook shim calls TextField without a page); `tools/test-ui.js` holds the focus, cursor, key cap and width behaviour in the browser; the gallery draws each case.

## Page storage: descriptor first, getter only on a page (`Kit.storage`, `kit/core.js`)

- **Problem.** Node 26 defines a global `localStorage` getter that prints an `ExperimentalWarning` when read without
  `--localstorage-file`. `kit/core.js` and `kit/sfx.js` read the bare global as they loaded, so every Node program that
  loaded the kit wrote to stderr, and Hearthside's server tests (which compare a child's stderr exactly) failed.
- **Options.** Check for a page (`document`, or `window`) before touching the global; or read the property descriptor
  first so a plain value (a test stand-in) is read without invoking an accessor. A `document`-only check would stop the
  existing Node tests that give a `localStorage` stand-in without a page from writing through to it.
- **Chosen.** `Kit.storage(name)` reads the property descriptor first: a plain value is returned, and otherwise the
  environment must have a `document` and be its own `window` before the getter is read in a try/catch. `kit/core.js`
  and `kit/sfx.js` both call it. Cost: O(1) time and space; a browser sees the same `localStorage` and `sessionStorage`
  as before; Node gets null without touching the getter.
- **Evidence.** `tools/test-kit.js` loads core and sound against throwing `localStorage` and `sessionStorage` getters
  and spawns Node 26 to compare stderr with empty; `tools/test-ui.js` saves through `Kit.store` and reloads the page.
- **Revisit if.** A page-like environment is not its own `window`, or another kit file needs a different storage
  global.

## Button: no dashed edge for unavailable, and the key cap out of the accessible name (`kit/ui/button.js`, `kit/ui/keycap.js`)

- **Unavailable loses its dashed edge.** The earlier row above chose a dashed edge to tell unavailable from disabled.
  The owner's rule is no hard borders, and Hearthside's action bar had already undone it as noise ("faded, never
  dashed"). Unavailable stays distinct from disabled without it: it keeps focus and its press, keeps the pointer cursor,
  and is dimmed less. Measured text contrast in the default skin by `tools/test-ui.js` (the words and the face blended
  over the page by the button's opacity): enabled 16.6, unavailable 7.4, disabled 4.8. The check holds unavailable at
  4.5 or more and between the other two.
- **The key cap is not part of the name.** A drawn cap was read into the button's accessible name ("Yes, end it
  Enter"). Options: an `aria-label` built from the children (loses rich children and fights a caller's `label`);
  hide the cap (`aria-hidden`) and say the key as `aria-keyshortcuts`. Chosen: the second. `Keycap` takes
  `decorative`; `Button` sets it and announces `keyShortcuts` when given, else the cap's key (`Esc` said as `Escape`,
  `Del` as `Delete`, the KeyboardEvent key names), also while the cap is hidden, since the key still works.
- **Evidence.** `tools/test-kit.js` reads the `decorative` prop, the cap's `aria-hidden` and the announced shortcut;
  `tools/test-ui.js` reads the computed name and shortcut from Chromium's accessibility tree (`Confirm`, `Enter`).
- **Revisit if.** A cap's label is not a key name aria-keyshortcuts can take (a chord drawn as words).
- **Open.** `MenuRow` (`kit/ui/context-menu.js`) draws its cap the same way without `decorative`, so its key is still
  read into the row's name beside its `aria-keyshortcuts`; not changed here.

## Kit UI gaps: a tooltip on keyboard focus only, and a MenuRow's key cap (`kit/ui/popover.js`, `kit/ui/context-menu.js`, `kit/ui/parts-logic.js`)

- **Tooltip shows on hover and keyboard focus only.** A hover hint stayed up after a mouse press because
  `.ui-tooltip:focus-within` matched the button the press focused, even though the pointer had left. Options: keep
  focus-within and blur the target on pointer press (page code working around the kit, and a button still needs focus
  after a press for keyboard use); show the tip on `:hover` and `:focus-visible` only, for a focusable wrapper or a
  focused descendant (`:has(:focus-visible)`). Chosen: the second, and `:active` is gone as well, so a touch press
  does not show a hover hint the owner's rule does not ask for. A mouse press still focuses the button, but
  `:focus-visible` does not match pointer focus, so the tip hides when the pointer leaves. Cost: a touch press no
  longer shows a tip; revisit if a phone needs a press-time hint (a pointer-type press toggle, not focus).
- **MenuRow's key cap leaves the accessible name, as Button's did.** The cap was drawn without `decorative`, so
  Chromium read the key into the row's name (`"Open O"`). Options: duplicate Button's key-name table and helper in
  `context-menu.js`; move that pure decision into `kit/ui/parts-logic.js` as `Kit.uiLogic.announcedShortcut`, used by
  both `Button` and `MenuRow`. Chosen: the shared helper (`Esc` as `Escape`, `Del` as `Delete`); `MenuRow` draws its
  `Keycap` with `decorative` and announces the key as `aria-keyshortcuts`, while `data-keys` keeps the cap label for
  `menuKeyAction`. This closes the open note in the row above. Cost: `Button` now declares `@needs ui/parts-logic`.
- **Evidence.** `tools/test-kit.js` holds the Tooltip selector rule (no `:focus-within` or `:active`), the MenuRow
  `decorative` prop and announced shortcut; `tools/test-ui.js` holds the hover, mouse-press and keyboard-focus Tooltip
  checks and the MenuRow's computed name and shortcut from Chromium's accessibility tree. Each item was mutated in a
  throwaway export to turn its test red.
- **Owner rules.** No new control was invented and no hard border was added: the Tooltip only loses triggers, and the
  MenuRow key cap only hides its text from assistive technology.

## Character parts: a step rail, a reading list, and the creator as a part of another screen (`kit/ui/step-rail.js`, `kit/ui/reading-list.js`, `kit/ui/pick-logic.js`, `kit/creator-engine.js`, `kit/creator-part.js`)

- **The rail lies on a phone because the page says so, not because it is narrow.** A rail is a narrow column at a
  desk and the full width of a phone, so its own width cannot tell the two apart (a container query on it would
  collapse the desk rail). Options: a viewport media query in the kit (wrong inside a window or a split screen); a
  `lying` prop the page sets from its own layout, the word `TilePalette` already uses for the same change. Chosen:
  `lying`. The reading list does use a container query: its pane beside or under the list depends only on the room
  it is given.
- **The pane follows the focus, not only the choice.** Options: read only the chosen row (D&D Beyond's mobile lists
  open a row to read it, then a second press chooses); read the row in focus, as Baldur's Gate 3 and Solasta
  describe the option under the cursor before it is taken. Chosen: the focus, falling back to the chosen row. `List`
  gains `onFocusItem` (also called on a press, so a row that cannot be chosen still shows why) rather than the
  reading list reading `List`'s children.
- **Native buttons in the rail, not `Button`.** A step needs `aria-current`, `aria-labelledby` and
  `aria-describedby`, which `Button` does not pass through, and two lines of its own. As `ChoiceRow` and
  `TilePalette`, the rail draws native buttons; the name is the step's name alone and its state and answer are its
  description (`Kit.uiLogic.stepRailSaid`), the same words the rail shows.
- **The creator part draws on a canvas of its own.** Options: draw into the shell's page-wide canvas, scissored to the
  part's box, which needs a shell screen and its frame loop and follows the box only by measuring it each frame; or
  a canvas inside the part with its own renderer and frame loop. Chosen: its own canvas, so the part works on any page
  (a product's own page has no shell screen), scrolls and moves with a window, and frees its drawing context when it
  closes. Cost: a second drawing context while it is open, and one part at a time on a page, since its controls carry
  the creator's element ids.
- **One engine for the screen and the part.** The drawn character (view, figure, sculpt slices, performance player,
  camera fit) moved out of `kit/creator.js` into `Kit.creator.stageEngine`, and what the Setup tab and the rails
  do into `Kit.creator.editActions`, rather than a second copy in the part. The Setup tab draws its name field,
  keep-and-share row and look settings only when the screen has them.
- **Evidence.** `tools/test-kit.js` holds the pure rules; `tools/test-ui.js` reads the computed names and
  descriptions from Chromium's accessibility tree and drives the keys, the search, the most, the 44px targets and the
  part's edit, close and reopen; `tools/test-creator-ui.js` still passes for the screen. Each claim was broken in a
  throwaway export to turn its check red.
- **Revisit if.** A page needs two look editors at once (the ids become per part), or a rail needs to lie by its own
  measure inside a container whose shape says nothing of the screen.

## A BottomSheet tab's mark and spoken name (`kit/ui/bottom-sheet.js`, `kit/ui/window-logic.js`)

- **A BottomSheet tab's mark is a count badge or a word dot, and its spoken name can be its own.** On a 390px phone
  with five tabs, a drawn word mark longer than about three characters ran into the next tab ("needs answer" collided
  with "99+"), and a twelve-character mark was cut off with an ellipsis. Options: keep drawing word marks as text in a
  capped badge (still clipped or colliding); draw a count (a number, or count text of at most three characters such as
  `"99+"`) as a badge and a word as a small dot in its tone, put the word into the tab's spoken name and hover hint,
  and let `name` override the spoken name. Chosen: the second. `TAB_MARK_MOST_CHARACTERS` is 3, the longest count
  text drawn as a badge ("99+" past 99); `TAB_WORD_MARK_MOST_CHARACTERS` is 12, the longest word mark spoken and
  hinted (such as `"needs answer"`) but never drawn as text. `bottomSheetMarkOf` classifies a mark as
  `{ kind: 'count' | 'word', text }`, so a word cannot overflow a tab. `label` may be left out when `icon` is given,
  and an icon-only tab must carry `name`; `name` is used as `aria-label` unchanged when given, otherwise the
  `label, mark` wording is kept. Cost: a tab with neither label nor icon is refused, an icon-only tab without a name
  is refused, and a word mark is a bare dot rather than text on the tab. Revisit if a product needs a word mark drawn
  as a shape other than a dot.
- **Evidence.** `tools/test-kit.js` holds the mark limits, the count/word classification, the dot's tone and the
  spoken name and hover hint; `tools/test-ui.js` holds a 390px page with five tabs where no mark crosses its tab's
  edge, the dot's size and tone, and Chromium's computed tab names including the word. Each item was mutated in a
  throwaway export to turn its test red.
- **Owner rules.** No new control was invented and no hard border was added: a count stays a badge and a word becomes
  a dot in the mark's tone.

## A figure or a row as a Popover's trigger, a Breakdown, and refused rows read at full ink (`kit/ui/popover.js`, `kit/ui/parts-logic.js`, `kit/ui/collection.js`, `kit/ui/reading-list.js`, `kit/ui/rows.js`, `kit/ui/window.js`)

- **A Popover's button may be a figure or a row.** A character sheet wants its armour figure, or a skill's whole row,
  to open what it is made of. Options: a new `ExplainButton` beside Popover (a second copy of the panel, its placing
  and its keys); `trigger` and `name` on Popover. Chosen: the second. `trigger` is drawn quietly with a dotted rule
  under it, at least `--ui-hit` square; `name` is required with it, since "14" alone tells a screen reader nothing;
  `fill` spans a row. Cost: a trigger without a name, or a trigger and a label together, is refused.
- **Escape closes only the panel.** A Window closes on Escape in its own key handler, so Escape on an open panel in a
  window closed both. Options: the window asks whether any panel inside it is open; the Popover takes Escape at its
  anchor while its panel is open, closes it, puts the focus on its button and stops the key. Chosen: the second,
  the piece that holds the state. A page that hears Escape in the capture phase above the kit still hears it first.
- **The panel stays in the top layer.** The native popover API already lifts the panel out of every scrolling box,
  so nothing was added to keep a window's body from cutting it off; a browser check now holds it.
- **A Breakdown copies D&D Beyond's and Foundry's sheets.** Options: leave the panel's content to each page; a
  `Breakdown` (a base shown plain, signed parts, a total under a rule, amounts in one column of tabular figures),
  with the pure formatting in `Kit.uiLogic.breakdownRowsOf`. Chosen: the second. The parts are not added up, since
  a total may be capped by a rule the kit does not know; `total.signed` is declared, not guessed.
- **A refused option keeps full ink.** Opacity .45 took a refused row's words to about 2.4:1. Options: a higher
  opacity (still fading, and the secondary ink is already under 4.5:1 in the paper skin); full ink with other marks.
  Chosen: the second. A refused option has no surface of its own, a not-allowed pointer and a struck circle in the
  accent; a reading-list row puts the circle before its reason, which is upright, not italic.
- **Smaller fixes from the same review.** A focused option's ring is inset, so a scrolling list cannot cut it off. A
  window that takes the focus rings its title, not its whole frame (a ring on the title, not a move of the focus, so
  Tab order and screen-reader announcements are unchanged). A Row's label asks for 12rem before it shares its line
  and its controls stand at the row's end, wrapping under the label only when the row is narrower than that. A
  StepRail answer wraps to a second line before it is cut (the kit's `ui-lines-cut` at two lines), not cut on one.
- **Evidence.** `tools/test-kit.js` holds `breakdownRowsOf`, `Breakdown` and the Popover refusals;
  `tools/test-ui.js` holds computed contrast of refused rows in two skins, the inset ring inside its scrolling box,
  the title ring, the popover by Enter, Space, Escape and touch at a phone's and a desk's size, a panel drawn whole past
  a window's body, Chromium's computed names, and a row's controls at its end. Each claim was broken in a throwaway
  copy and its check went red, except an explicit `aria-expanded`: Chromium already reports a popover button's state.
- **Revisit if.** A sheet makes a press on a figure roll dice: the explanation then needs its own control.

## A control's plain value follows its prop in the same redraw (`kit/ui/core.js`, `kit/ui/logic.js`, `kit/ui/field.js`, `kit/ui/tabs.js`, `kit/ui/collection.js`, `kit/ui/reading-list.js`, `kit/ui/disclosure.js`)

- **Problem.** `Select` kept a plain `value` in its own signal and synced the prop in `useEffect`, after drawing. A
  parent that changed its choices and its value together (Hearthside's creature select switching a piece `p-...`)
  drew once with the old value checked against the new choices and threw `Kit.ui.Select: value is ..., which is not
  the id of any option`. `Tabs`, `List`/`Grid`, `ReadingList`, `Disclosure`, `TextArea` and `Slider` kept the same
  kind of private copy: some ignored a new plain prop entirely, `ReadingList` could throw the same way, and all
  lagged behind a redraw.
- **Options.** Read every prop directly and keep no copy (loses the person's own choice when a plain prop has no
  signal to write); write the own signal during drawing (notifies readers in the middle of a render); keep the copy
  but reconcile it before any check and only redraw when the person sets it. Chosen: the third. `useKeptValue` keeps
  a plain prop's copy in a ref, compares the prop with the last prop it followed (never with the copy) through
  `Kit.uiLogic.followedValueOf`, adopts a new prop in the same drawing before any rule runs, keeps the copy when a
  redraw hands the same prop, writes a caller's signal
  directly, and forces one redraw when the setter changes the copy. `useEffect` is gone from the controls. A value
  that names no option or row is still refused by `selectRules` / `readingListChecked` as before.
- **Other parts checked.** `ChoiceRow` carries `selected` inside each option; `TilePalette` and `StepRail` read
  `value` / `current` directly every drawing; `BottomSheet` tabs carry `selected` inline. None of them kept a copy,
  so all already take new choices and a new selection together.
- **Owner rules.** No new control was invented, no hard border was added, and no layout changed: only the timing of
  the existing controls' own copy, following desktop-first and the BG3, Solasta and Foundry conventions already in
  the components.
- **A rebuilt selection is the same prop.** Callers build their props afresh on every redraw: Hearthside's builder,
  table and tray panels do, and a `selected={['a']}` written inline is a new array each time. With `Object.is` alone,
  a multiple `List` or `ReadingList` given such an array would drop the person's pick on every redraw. Options: tell
  callers to keep one array; compare arrays by their items; compare every prop deeply. Chosen: the second, in
  `Kit.uiLogic.sameFollowedProp`: two arrays with the same items in the same order are the same prop, anything else
  compares by `Object.is`. Selections are arrays of ids, so no deeper comparison is needed.
- **Cost.** One new `Kit.ui` hook and two pure helpers. A plain object prop is still compared by `Object.is`; no
  control takes one as its kept value today. A new plain prop now takes effect in the drawing
  where it arrives rather than after the next one; a caller that relied on a new plain value being ignored until
  after a draw sees it at once.
- **Evidence.** `tools/test-kit.js` covers `followedValueOf` (arrays by their items included), a `List` whose parent
  rebuilds the same items and the same selection on every redraw and keeps the pick, a rebuilt `List` with no selection
  that keeps the pick and then takes a changed selection, and repeated renders with new props for `Select`
  (choices and value together, loud refusal, same prop keeps the local choice), `Tabs`, `List`, `ReadingList`,
  `Disclosure`, `TextArea` and `Slider`; `tools/test-ui.js` mounts a `Select` whose parent swaps plain choices and
  plain value in one redraw and checks its DOM and that the page logs no error. Each fix was broken in a throwaway
  git archive export to turn its test red.
- **Revisit if.** A control comes to keep a plain object as its value (then `sameFollowedProp` needs a rule for it),
  a caller needs to reset a control to the same plain value it already passed after the person changed it (it must
  then own a signal), or a component needs to follow two plain props at once.

## The fog ends inside a seen wall, not at its near edge

**Decision.** `Kit.boardPicture.softShade` takes `options.walls`, the walls and doors a viewer is shown (`Kit.boardPicture.walls`: only those beside a
seen cell), and the fog painter hands it the same list the walls layer draws. For each wall with lit, seen ground on exactly one side, the seen
ground is taken to run on past the wall for the blurs and the distance to unseen ground, so it is whole right up to the wall line; the strip of the
wall's foot on the far side (`wallFootCells`, 0.1 cells, and never less than one texel) is lit as the near side is; every other texel that was fully
dark stays fully dark. The taken ground reaches along a wall only a foot past its ends, so it does not close a doorway beside a wall's end. Walls stay
under the fog in `CANVAS_LAYERS`.
**Why.** Owner playtest: line of sight did not uncover the surface of doors and walls, "maybe fog of war should be inside of obstacles, not at the
edge of them". A boundary wall sits on the side of an unseen cell, which the soft fog kept fully dark with light starting inside seen ground, so the
wall line was drawn 251 of 255 dark and the middle of the seen cell beside it 69; now 0 and 0 (two rooms split by a wall, measured in node).
**Cost.** About a quarter cell past a seen wall's line is part lit (128 of 255 a quarter cell past, 255 from three eighths): with 4 texels a cell the
edge cannot be nearer, and it lies just past the drawn foot (0.11 cells). On 9604 cells with 2368 seen walls, softShade took 407 ms against 405 ms
without walls (node vm here, 5 runs each); that absolute figure is far above the 10.6 ms recorded earlier and was not looked into.
**Rejected:** painting walls above the fog (a wall would show through fog wherever the filtered list were wrong; the filter in `walls` stays the one
source of which walls a viewer is shown); making the foot strip a fixed width with no taken ground beyond it (the blur still dimmed the wall line,
as the ramp is about a cell wide).
**Not verified:** a phone's GPU; a wall whose two sides are both seen but one is lit and one fully dark (it is treated as a wall seen from one side).
