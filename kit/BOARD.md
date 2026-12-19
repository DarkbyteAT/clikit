# The board: what a page builds against

`Kit.ui.Board` is a 2D tabletop board a page mounts: plain data in, what the person did out. This file is the
typed contract of the board as the code in this folder stands: its props, events, layers and gestures, what is
left to the page, and what has not been proven. It travels with the kit, so a product pinned to a commit reads
the contract of that commit. `node tools/test-dev.js` fails when a prop, an event or a layer named here is not
one the code has, or the other way round ("the board's contract").

## The principle

The board draws what it is handed and reports what the person did. It holds no game rule, works out no fog,
never asks who the game master is (rank arrives as `can`), reads no network, and changes nothing itself beyond
a local preview (a dragged piece, a ruler being pulled, a stroke before it is accepted). A cell whose light is 0,
or whose ground is absent, is drawn as fog and nothing else: no ground, no wall, no picture pixel under it.
Nothing laid over the ground reaches such a cell either: a reach cell, a target, a path, a template's or an
aura's cells are dropped or cut where the viewer has not seen the ground. Two things are not cut: pieces (a
page hands a viewer only the pieces they may see) and regions (see "Regions").

## The pieces, lowest first

| Name | File | Layer | What it is |
|---|---|---|---|
| `Kit.boardCamera` | `kit/board-camera.js` | models, no browser | a camera as plain data, and the maths between board and screen |
| `Kit.boardGeometry` | `kit/board-geometry.js` | models, no browser | cell under a point, snapping, piece and mark hit tests, ruler distance, template cells, who may erase what, the outline of a set of cells, where label chips go |
| `Kit.boardPicture` | `kit/board-picture.js` | models, no browser | the picture of a board as plain draw lists per named layer; the tables of looks (terrain, piece states, figures, effects, regions, light levels) and `tablesFor`, which lays a product's rows over them; `cut` (a board reduced to what a light map shows) |
| `Kit.boardGestures` | `kit/board-gestures.js` | models, no browser | pointer, wheel and key input in, intents and a local preview out, as a pure state machine |
| `Kit.boardDraw` | `kit/board-draw.js` | presentation | paints a picture on a 2D canvas context with colours from theme tokens |
| `Kit.ui.Board` | `kit/ui/board.js` | presentation | the component a page mounts |
| `Kit.ui.BoardTools` | `kit/ui/board-tools.js` | presentation | a small tool rail (optional; the board does not contain it) |
| the `board` screen | `kit/board-show.js`, `kit/board-sample.js` | screens | the demo (`?play=board`): game master with her sight switches, player with a cut board, spectator, phone, and the largest board |

A bundle for a page: `node tools/dev.js bundle ui/board ui/board-tools --out web/kit.js --types` (it pulls
everything beneath). No three.js. The third-party scripts are the components' own (Preact, htm, signals).

## Coordinates and units

- Everything is in **cells**, fractions allowed, never pixels. Cell (3, 2) covers x from 3 to 4 and y from 2 to 3;
  its centre is (3.5, 2.5). North is towards row 0.
- A piece's `x, y` is the **top-left cell of its footprint** (so a size 2 piece at (3, 2) covers (3..4, 2..3)).
  Marks, rulers, pings, cursors and template origins are **points** (the centre of cell (3, 2) is 3.5, 2.5).
- Distances in events and props are in the caller's **distance units**: `scale.unitsPerCell` units to a cell.
  A five-foot grid is `{ unitsPerCell: 5, unitName: "ft", rule: "alternating" }`, which is also the default.
- `camera.zoom` is CSS pixels per cell. `camera.x, camera.y` is the board point shown at the centre of the part
  of the board **not covered by** `insets`. So "centre on this piece" is `{ ...camera, x: piece.x + size / 2, y: piece.y + size / 2 }`
  and it is never under a panel.

## Props (data in)

```ts
/** A column and a row. */
type Cell = { x: number; y: number };
/** A point of the board, in cells; (3.5, 2.5) is the centre of cell (3, 2). */
type Point = { x: number; y: number };

/** What a cell or a boundary holds: Kit.tabletop's Terrain. Only id, label, isDoor and isThing are read by the board. */
type Terrain = {
  id: string;            // picks a row of the terrain looks ('floor', 'wall', 'rough', 'door', 'door-open', 'pillar', 'crate', 'brazier', or the product's own)
  label: string;         // read out by a screen reader
  blocksSight?: boolean; // used only to choose a look for an id with no row of its own
  blocksMove?: boolean;  // the same; a door is open when it blocks neither
  moveCost?: number;
  isDoor?: boolean;
  isThing?: boolean;     // the page's word that this ground can be pressed on for a menu: a long press on it is a `contextPressed` (target kind 'cell') and not a ping. Never inferred from the id or the blocking
};

/** The ground: a Kit.grid of Terrain as Kit.tabletop.boardOf returns it, or anything with these members. */
type BoardGround = {
  w: number;                                   // columns
  h: number;                                   // rows
  get(x: number, y: number): Terrain | null | undefined;   // null, undefined, or any cell whose light is 0: drawn as fog only
  edges?: EdgeSet | null;                      // Kit.edges(rows, tiling): rows are { x, y, side, ...Terrain }; side is 'north' | 'west' on squares, and any side of the grid on hexagons
  tiling?: 'square' | 'hex-pointy' | 'hex-flat';   // the grid the cells lie on (a key of Kit.tiling.KINDS); absent: squares. On hexagons a cell is { x, y } in offset columns and rows (Kit.tiling), the camera and fog and walls and doors and the reach of a press follow the hexagons, and the board is as wide and tall as Kit.tiling.of(id).extent(w, h) says, not w by h cells
};
type EdgeSet = { rows: Array<Cell & { side: string } & Partial<Terrain>>; at(x: number, y: number, side: string): object | undefined };

/** A grid of cells: the object Kit.tiling.of(id) gives, id one of Kit.tiling.KINDS ('square', 'square-sides', 'hex-pointy', 'hex-flat'). */
type Tiling = object;

/** How far a cell is, what the unit is called, and how diagonals count: Kit.measure's vocabulary. */
type Scale = {
  unitsPerCell?: number;                       // default 5
  unitName?: string;                           // default 'ft'
  rule?: 'alternating' | 'equal' | 'manhattan' | 'euclidean' | ((from: Cell, to: Cell) => number);   // default 'alternating'; a function returns cells
};

/**
 * A map picture placed in cells, drawn under the grid. The picture is never drawn over a cell whose light is 0. On a
 * board of hexagons x, y, w and h are in the grid's own units (Kit.tiling.of(id).extent), so a map made by
 * Kit.mapMake.calibrateGrid, whose picture may reach past the board, is placed as it was solved; what lies past the
 * board's cells is not drawn.
 */
type ArtLayer = { id: string; src: string; x: number; y: number; w: number; h: number; opacity?: number };

/** One brightness per cell, 0 to 1, the cell (x, y) at y * board.w + x. Absent: every cell lit. */
type Light = ArrayLike<number>;
// Kit.boardPicture.LIGHT = { lit: 1, dimmed: 0.45, dark: 0 }. Kit.tabletop.lightLevels output is accepted as it is.

type Badge = { id: string; icon: string; label: string; colour?: string };   // icon: a character or short text; label is read out

type Piece = {
  id: string;
  x: number; y: number;        // top-left cell of its footprint; fractions allowed
  size?: number;               // cells a side: 1 (default), 2, 3...
  name: string;                // drawn under it and read out
  picture?: string;            // an image address (the person's own token art), drawn round
  glyph?: string;              // one or two characters, drawn when there is no picture
  figure?: string;             // what it is: a row of the figures table (props.figures, default Kit.boardPicture.FIGURES), used when there is no picture and no glyph
  colour?: string;             // the ring: whose it is, or which side it is on. A CSS colour, or a key of props.palette
  states?: string[];           // ids of the drawn-states table: 'turn' (a soft ring and a still chevron on the ground under the piece, one ripple when the turn begins), 'hidden' (faint, and says so),  'foe' (a notched ring of teeth round the disc: told from a friend by shape, not by ring colour, and in grey; how long they are at each size is under What is not proven), 'down', 'dead', 'remembered' (last seen here, not in sight now), 'ghost' (the board sets it, on the piece that walks a path: see The visual language; a page does not), or rows the product adds
  badges?: Badge[];            // small marks on its rim
  bar?: number | null;         // 0..1: its health, as the page hands it, drawn as arcs of its one ring (the part lost is darkened below full, always; the part kept is lightened while the piece is attended to); null or absent draws none, in every state
  barLabel?: string;           // short text beside the name, such as '21/22'; spoken after the name. Shown on a name only where the page hands props.showFiguresFrom: on every name from that many pixels a cell, and below that on the piece pointed at, chosen, tapped or focused
  note?: string;               // short words beside the name, shown in place of its states' words ('two rounds ago')
  aura?: number | { radius: number; colour?: string } | null;   // distance units from its edge
  facing?: number | null;      // radians, 0 = east, clockwise; draws a notch on the ring
  elevation?: string | null;   // short text such as '+10', drawn by the name
};

type Reach = { pieceId?: string; budget?: number; cells: Array<Cell & { cost: number }>; strength?: number };   // cost and budget in distance units; strength multiplies how strongly it is drawn (default 1). Its colour is the token --board-accent
type PathPreview = { cells: Cell[]; colour?: string; cost?: number; label?: string; piece?: string; labels?: StepLabel[] };   // label: the page's words for the whole walk, drawn once on the one label above the ring where the path ends (none given: none drawn; the kit has no words of its own); piece: the id of the piece that walks it, drawn as a ghost in that ring (else the piece `overlays.reach.pieceId` names, else the chosen one)
type StepLabel = Cell & { text: string; isOverBudget?: boolean };   // what Kit.walk.labels gives. No step's text is drawn: a step's label (or its cell) says where the budget runs out, and from the first cell marked isOverBudget the path is drawn red in --board-danger, as a solid ribbon. Labels are read in order and each belongs to a place in the path (the next cell after the last match that it names), so a label counts only on a step that is itself drawn: a path that goes into the dark and comes back over a seen cell keeps no label from after the dark
type Target = Cell & { kind?: string; label?: string };          // kind: a row of Kit.boardPicture.TARGET_LOOKS ('target', 'danger', 'ally'): the hue of its one reticle. One target per cell of the creature it marks
type Template = {
  id: string; owner?: string;
  shape: 'cone' | 'circle' | 'line' | 'square';
  origin: Point;               // where it starts (cone, line) or its centre (circle, square)
  direction?: number;          // radians, 0 = east, clockwise; cone and line only
  size: number;                // distance units: length of a cone or line, radius of a circle, side of a square
  width?: number;              // distance units, line only; default one cell
  colour?: string;
};
type Overlays = { reach?: Reach | null; path?: PathPreview | null; targets?: Target[]; templates?: Template[] };

type Mark = {
  id: string; owner: string; colour: string;
  kind: 'stroke' | 'line' | 'box' | 'circle' | 'text';
  points: Point[];             // stroke: the polyline; line, box: two corners; circle: centre and a rim point; text: where it starts
  width?: number;              // cells; default 0.08
  text?: string;               // kind 'text' only
  layer?: 'shared' | 'private';   // a private mark is drawn dashed; the board draws every mark it is handed. These two words are the board's: a page maps its own onto them
};
type LiveRuler = { owner: string; name?: string; colour?: string; points: Point[]; distance?: number };   // distance omitted: measured here
type Ping = { id: string; owner?: string; name?: string; colour?: string; x: number; y: number; at?: number; pullsView?: boolean };   // at: milliseconds on the clock of Date.now(); absent: the moment the board first saw this id
type Cursor = { owner: string; name?: string; colour?: string; x: number; y: number };
type Glow = { id: string; x: number; y: number; radius: number; colour?: string; flicker?: boolean; isPressable?: boolean };   // a pool of warm light; radius in cells. Cosmetic unless the page sets isPressable: then a press on the light's middle (see onLightPressed)

type ToolId = 'select' | 'pan' | 'ruler' | 'ping' | 'draw' | 'erase' | 'template' | 'fog';
type Tool = {
  id: ToolId;
  colour?: string;                                           // draw, template, ruler
  width?: number;                                            // draw: cells
  shape?: 'stroke' | 'line' | 'box' | 'circle' | 'text' | 'cone' | 'square';   // draw: the first five; template: cone, circle, line, square
  size?: number;                                             // template: distance units; fog: brush radius in cells
  text?: string;                                             // draw with shape 'text'
  layer?: 'shared' | 'private';                              // draw
  snap?: 'centre' | 'corner' | 'none';                       // ruler (default 'centre') and template (default 'corner': an area is laid from a grid corner)
  picksNames?: boolean;                                      // select: the page is asking for a creature, so a press on a name label chooses its piece; otherwise a label is ground and the press goes to the cell under it
  reveal?: boolean;                                          // fog: true lifts fog, false lays it
  pullsView?: boolean;                                       // ping: ask everyone's view to follow (needs can.pingPullsView)
};

type Capabilities = {
  movePieces?: string[] | 'all';      // ids of the pieces this person may drag; default none
  draw?: boolean;
  erase?: 'none' | 'own' | 'all';     // 'own': marks whose owner is props.viewer
  clearAll?: boolean;                 // read by Kit.ui.BoardTools (its Clear button), not by the board
  ping?: boolean;
  pingPullsView?: boolean;
  toggleDoors?: boolean;
  paintFog?: boolean;
  placeTemplates?: boolean;
  measure?: boolean;                  // default true: measuring changes nothing
};
// Absent can: a spectator. They may look, pan, zoom, choose and measure.
// seePrivateLayer is not read: the board draws every mark it is handed, so the server leaves out what a seat may not see.

type Camera = { x: number; y: number; zoom: number };
type Insets = { top?: number; right?: number; bottom?: number; left?: number };   // CSS pixels covered by floating panels

/** A layer the page adds without forking the board (a torch flicker, a vignette, weather). */
type ExtraLayer = {
  id: string;
  over: LayerName;             // drawn just above this named layer
  animated?: boolean;          // true: redrawn every frame (never under reduced motion, where it is drawn once)
  draw(context: CanvasRenderingContext2D, view: LayerView): void;   // the context is already in board coordinates: one unit is one cell
};
type LayerName = 'ground' | 'art' | 'grid' | 'walls' | 'overlays' | 'fog' | 'veils' | 'marks' | 'light' | 'regions' | 'pieces' | 'regionLabels' | 'effects';
type LayerView = { camera: Camera; pixelsPerCell: number; cells: { x0: number; y0: number; x1: number; y1: number }; time: number; reducedMotion: boolean };

type BoardProps = {
  board: BoardGround;
  light?: Light | null;
  scale?: Scale;
  art?: ArtLayer[];
  showGrid?: boolean;                 // default true
  gridMajorEvery?: number;            // default 0 (none): a heavier line every this many cells, counted from the board's first column and row, the board's edges left out (Kit.tiling.heavierLines, as Kit.ui.GridView draws them), in the palette colour --board-grid-major (the ordinary line is --board-grid; a page sets either through `palette`). Not a whole number, 0 or more: the draw throws naming the fix
  pieces?: Piece[];
  selected?: string | null;           // id of the chosen piece (drawn chosen; arrow keys move it when it may be moved)
  overlays?: Overlays;
  areas?: Area[];                     // ground that is covered by something, each one soft fill and one rounded 2 pixel line: { id, cells, kind, tier?, strength?, edge?, within?, shape?, colour? }; a new array of cells for a changed set (see "Areas")
  areaLooks?: Record<string, { colour: string }>;   // rows laid over Kit.boardPicture.AREA_LOOKS (move, reach, harm)
  veils?: Array<{ id: string; cells: Cell[]; colour?: string }>;   // cells darkened in the game master's hue, soft at the edge, no outline; drawn on every cell handed, seen or not
  gridStrength?: number;              // default 0.13: how strongly the grid lines are drawn, 0 to 1
  marks?: Mark[];
  rulers?: LiveRuler[];
  pings?: Ping[];
  cursors?: Cursor[];
  glows?: Glow[];
  effects?: PieceEffect[];            // what just landed on a piece
  effectLooks?: Record<string, { colour: string; ring?: boolean; text?: string }>;   // rows laid over Kit.boardPicture.PIECE_EFFECTS (hit, miss, heal, note); a kind with no row is drawn as note
  regions?: Region[];                 // named sets of cells, drawn in this order over the fog and the dark and under the pieces, their label chips above the pieces (see "Regions")
  regionLooks?: Record<string, RegionLook>;   // rows laid over Kit.boardPicture.REGION_LOOKS (first to sixth)
  fitTo?: 'seen' | 'board';           // what "fit" shows; default 'seen'
  namePlaces?: Array<{ id: string; x: number; y: number }>;   // where a name may sit, in the order tried; default Kit.boardGeometry.NAME_PLACES. A name whose piece's middle is in the opening (the box the insets leave) takes the first place inside it, placed again each time the view comes to rest
  ambient?: number;                   // 0..1, default 1: how bright ground is that no glow reaches
  palette?: Record<string, string>;   // the page's colours by key; any colour handed to the board may be one of these keys
  figures?: Record<string, string | { picture: string }>;   // what a piece is drawn as by its figure: rows laid over Kit.boardPicture.FIGURES
  showFiguresFrom?: number;           // pixels a cell from which every name carries its piece's barLabel and elevation, and below it the piece pointed at, chosen, tapped or focused does; absent: no figures on any name; 0: always
  vignette?: boolean;                 // default true: the board darkens softly toward the edges of its box (the screen's, not the map's, so it stays put under a pan); false paints none, for a page whose art has an edge of its own
  namesShow?: 'always' | 'hover' | 'never';   // default 'hover': a name shows on the piece under the pointer, the chosen one, the one whose turn it is (state 'turn', or the piece `overlays.reach` is for), the ones aimed at (`overlays.targets`), the one a touch last tapped (until another piece or the ground is tapped), and on every piece while namesKey is held. The words of a state ('last seen') show whatever this says
  namesKey?: string;                  // default 'Alt': the `key` of the keyboard event that shows every name while it is held (with 'hover'); the names go on release and when the window loses focus. The release is taken (default prevented) when names were shown for it, as a browser may otherwise open its menu bar
  zoomLimits?: { min?: number; max?: number; fitMax?: number };   // pixels a cell; defaults 6, 160, 72
  pieceLeastPress?: number;           // CSS pixels, default 44 (the pieceLeastPress row of the gestures' tuning: the least target a fingertip hits): a pointer's tap with a choosing tool, while no piece is chosen, off every disc, name and door but within half of this of one or more piece centres chooses the nearest (a tie: the one drawn on top). Nothing drawn grows. Drags, hover, long presses and keys read discs only. 0: off, for a screen where a press beside a piece means its cell
  longPressOnGround?: 'point' | 'menu';   // default 'point': what a finger or pen held still (half a second) on open ground, with no piece, door or thing under it, asks for. 'point' pings (`pinged`, needs `can.ping`); 'menu' raises `contextPressed` for the cell and pings nothing, as mobile games do (it needs no capability). A mouse held on ground always pings: it has the right button. Anything else throws on the first input, naming the two words
  tool?: Tool;                        // default { id: 'select' }
  can?: Capabilities;
  viewer?: string | null;             // this person's id, compared with a mark's owner for erase 'own'
  camera?: Camera;                    // moves the view whenever its value changes. The board follows the hand by itself either way and reports onCameraChanged; absent, it starts fitted to what the viewer has seen
  insets?: Insets;
  label?: string;                     // the board's name for a screen reader; default 'Game board'
  terrainLooks?: Record<string, TerrainLook>;   // rows laid over Kit.boardPicture.TERRAIN_LOOKS
  pieceStates?: Record<string, PieceState>;     // rows laid over Kit.boardPicture.PIECE_STATES
  objectPainters?: Record<string, ObjectPainter>;   // rows laid over Kit.boardDraw.PROPS: drawn objects a terrain look names as its prop
  layers?: ExtraLayer[];
  class?: string;
  onReady?(handle: BoardHandle): void;
  onIntent?(intent: BoardIntent): void;         // every event below, as one stream: { type: 'pieceMoved', ... }
} & BoardEventHandlers;
// Any prop may be a plain value or a signal, as with every Kit.ui component.
// Every table above (effectLooks, regionLooks, figures, terrainLooks, pieceStates, objectPainters) is the kit's rows with
// the page's laid over them, in one place (Kit.boardPicture.tablesFor): handing one row of your own loses none of the
// kit's, and a row of the same name replaces the kit's whole. namePlaces is a list in the order tried, so it replaces.

type PieceEffect = { id: string; pieceId: string; kind?: string; text?: string; colour?: string; at?: number };   // at: milliseconds on the clock of Date.now(); absent: when the board first saw the id

/** A named set of cells: who sees what, a hazard, claimed ground. Any cells, in any order; not a template shape. */
type Region = {
  id: string;
  cells: Cell[];
  look?: string;               // a row of the region looks; absent or unknown: the kit's look for its place in the list (first, second, ...)
  label?: string;              // drawn on a chip at the region's edge, and read out with a cell that lies in it
  colour?: string;             // overrides the look's stroke and fill: a CSS colour, a --board-* token or a key of props.palette
};
type RegionLook = {
  stroke: string;              // the outline and the hatching: a key of props.palette, a --board-* token by name, or a CSS colour
  line: 'solid' | 'dashed' | 'dotted' | 'dash-dot';
  fill: string;                // the tint's colour, read as stroke is (the hatching is not drawn in it)
  fillOpacity: number;         // 0..1: how strong the tint is where the region lies alone
  hatch: 'none' | 'rising' | 'falling' | 'level' | 'upright';   // thin lines across the region, in stroke
  hatchGap?: number;           // CSS pixels between the hatching's lines where the region lies alone: 4 to 40, default 9
  hatchOpacity?: number;       // 0..1: how strongly the lines are drawn, default 0.6
};

/** Paints one cell's object at (x, y) on a context whose unit is one cell; frame.palette holds the tokens and the page's colours as colours a canvas takes. */
type ObjectPainter = (context: CanvasRenderingContext2D, frame: { palette: Record<string, string> }, x: number, y: number) => void;

type TerrainLook = {
  fill: string;                // a --board-* token name, or a CSS colour
  detail?: 'cobbles' | 'flags' | 'blocks' | 'planks' | 'rough' | 'grass' | 'water' | 'none';
  raised?: boolean;            // stands above the floor: it casts a shadow and has a lit rim
  prop?: string;               // a drawn object on the cell: a row of Kit.boardDraw.PROPS (pillar, crate, brazier, barrel, chest, table, cart, well, statue, torch, campfire, hay, trough, door, door-open) or of props.objectPainters
  glow?: { radius: number; colour?: string; flicker?: boolean };   // the cell lights itself; radius in cells
};
type PieceState = { label: string; vars?: Record<string, string>; mark?: string; under?: boolean; words?: string };   // label is read out; vars are CSS custom properties of the piece; under: drawn beneath standing pieces

type BoardHandle = {
  fit(): void;                                              // show the whole board in the uncovered part
  centreOn(point: Point, zoom?: number): void;
  toBoard(clientX: number, clientY: number): Point;         // a point of the window to a point of the board (for a drop from a tray)
  toClient(point: Point): { x: number; y: number };
  camera(): Camera;
  stats(): { underMs: number; lightMs: number; regionsMs: number; overMs: number; underPaints: number; lightPaints: number; regionsPaints: number; overPaints: number; paints: number; panPaints: number; underPanPixels: number; lightPanPixels: number; regionsPanPixels: number };
  labels(): Array<{ id: string; label: string; x: number; y: number; width: number; height: number; isClear: boolean }>;   // the regions' label chips as drawn now, CSS pixels of the board's box
};
```

Named layers, in drawing order: **ground, art, grid, walls, overlays, fog, veils, marks, light, regions, pieces, regionLabels, effects**. Rulers, pings,
cursors and the preview of the tool in hand are `effects`, above everything. All colours come from theme tokens
(`--board-*`, defaults in `Kit.boardDraw.BOARD_TOKEN_DEFAULTS`, dark by default); a page restyles the board by setting
them. The elements (pieces, names, the rail) are restyled with one class of the page's own as every `Kit.ui` component is:
the classes, attributes and tokens that may be relied on are the `Board` and `BoardTools` rows of the promised-surface
table in `kit/README.md`.

The darkness is laid over everything on the ground alike, so an object lighter than the stones round it stays
lighter at night. No object's default colour is lighter than `--board-edge`, the lit top of a wall (a flame and
the brass of a chest aside; `tools/test-kit.js` holds this over every painter of `Kit.boardDraw.PROPS`): a page
that sets a token lighter than that, or paints an object of its own in a light colour, gets a thing that
stands out of the dark.

Ground beyond the map and ground never seen are the same dark: the token `--board-void` (and `--board-fog` for the
fog laid over unseen cells, which defaults to it). There is no texture for it: a map picture (`art`) that runs past
the map's edge is covered by the same dark, so the map's extent is not given away.

**The edge of what a viewer has seen is smooth.** The ground of a cell not seen is not drawn, so seen ground ends along the cells' sides; the fog is
made smooth there (the board's own `softShade`, in the picture module): the outline is that of a blurred picture of the seen ground, so a diagonal of steps is a line and a
corner is rounded, and the light comes in from nothing at that outline over about a cell, so no hard rim shows where the ground stops. The data stays
per cell. What it costs: the corners of seen ground are rounded off, ground within a cell of the edge is dimmer than before, and the fog is made from an image of
several texels a cell (the painter's own `SHADE_LOOK`) rather than one a cell. A gap one cell wide stays lit, and so does a cell seen on its own. A game master's `veils` are over ground that is all drawn and keep their cells' own edge.

**The fog ends inside a seen wall, not at its near edge.** A wall or door the viewer is shown (the walls layer's own list, `walls`: only those beside a seen cell) is drawn under the fog, so `softShade` is handed the same list: the seen ground is taken to run on past each such wall, so it is whole right up to the wall, and the strip of the wall's foot on the far side (`wallFootCells`, at least one texel) is lit as the near side is. Past that strip the ground stays fully dark. A wall with no lit, seen ground on either side lights nothing, so a wall in the dark, or one nobody has seen, stays hidden. What it costs: about a quarter cell past a seen wall's line is part lit (half dark a quarter cell past, fully dark from three eighths), past the drawn foot of the wall (0.11 cells).

## Events (intents out)

Each is a callback prop and also arrives at `onIntent` with `type` set to the name in the first column.

```ts
type BoardEventHandlers = {
  onPieceMoved?(event: { id: string; from: Cell; to: Cell; path: Cell[]; distance: number }): void;   // path: the cells it was dragged through, from first; distance by scale.rule, in units
  onPieceChosen?(event: { id: string | null }): void;        // null: the person chose empty ground while a piece was chosen
  onPieceHovered?(event: { id: string | null }): void;
  onCellChosen?(event: Cell): void;
  onDoorToggled?(event: { x: number; y: number; side: 'north' | 'west' | null; isOpen: boolean }): void;   // side null: a door that fills a cell. isOpen: as it stood when pressed
  onLightPressed?(event: { id: string }): void;              // a tap on a Glow with isPressable (its id): no capability needed, no cellChosen; a piece under the press wins; the page switches the light
  onRulerChanged?(event: { points: Point[]; distance: number; cells: number }): void;   // while measuring, at most 20 a second
  onRulerEnded?(event: { points: Point[]; distance: number; cells: number }): void;     // points empty: the ruler was put away
  onPinged?(event: { x: number; y: number; pullsView: boolean }): void;
  onContextPressed?(event: ContextPress): void;              // the person asked for the menu of what is under their hand; see below
  onMarkAdded?(event: { mark: Omit<Mark, 'id' | 'owner'> }): void;                       // the page or server names it and says whose it is
  onMarksErased?(event: { ids: string[] }): void;            // only marks can.erase allows
  onTemplatePlaced?(event: { shape: Template['shape']; origin: Point; direction: number; size: number; width?: number; colour?: string; cells: Cell[] }): void;
  onFogPainted?(event: { cells: Cell[]; reveal: boolean }): void;
  onCameraChanged?(event: Camera & { reason: 'pan' | 'zoom' | 'fit' | 'ping' | 'key' | 'centre' }): void;   // 'ping': a ping that pulls views brought this one
  onCellFocused?(event: Cell): void;                         // the keyboard cursor moved to this cell
  onPointerMoved?(event: { point: Point | null }): void;     // where this person points, at most 20 a second; null: the pointer left
};
type BoardIntent = { type: 'pieceMoved' | 'pieceChosen' | 'pieceHovered' | 'cellChosen' | 'doorToggled' | 'lightPressed' | 'rulerChanged' | 'rulerEnded'
  | 'pinged' | 'contextPressed' | 'markAdded' | 'marksErased' | 'templatePlaced' | 'fogPainted' | 'cameraChanged' | 'cellFocused' | 'pointerMoved' } & Record<string, unknown>;
```

**The context press** is how a page opens a menu on what was pressed. The board opens nothing itself and needs no capability
for it (a spectator may open a menu; what it holds is the page's to decide).

```ts
type ContextTarget =
  | { kind: 'piece'; id: string }                                              // a creature, a thing standing on the board: any piece
  | { kind: 'door'; x: number; y: number; side: 'north' | 'west' | null; isOpen: boolean }   // as `doorToggled` gives it, whether or not the person may work it
  | { kind: 'light'; id: string }                                              // a Glow the page marked isPressable, by its id
  | { kind: 'cell'; x: number; y: number };                                    // the ground, and a thing of the ground (terrain with `isThing`)
type ContextPress = {
  target: ContextTarget;
  point: Point;                    // where, in cells: the pointer's point; for a key, the focused piece's middle or the cursor cell's centre
  screen: { x: number; y: number };   // CSS pixels from the board's top left corner
  client: { x: number; y: number };   // the same in the window's pixels (`clientX`, `clientY`): place the menu here
  how: 'mouse' | 'touch' | 'pen' | 'key';
};
```

A press that lands off the board's cells is not a context press. A pointer finds its target as a tap does (the piece under it, else a
door, else a piece within half of `pieceLeastPress` of its centre, else a pressable light, else the cell); a key finds the focused piece, else what stands on the
cell cursor (a door that fills the cell, else the cell), so a door on a cell's edge, and a light, are reached by the pointer only. A mouse is on a light within `TUNING.lightReach` (0.35 cell) of its middle, a finger within half of `TUNING.lightLeastPress` (44 px), not anywhere in its pool; a page hands `isPressable` only on lights the viewer may see. The right button's
click is told from its drag by the same slop as a tap (the gestures' `TUNING.slop`, CSS pixels by pointer type); the long press
is the gestures' `TUNING.longPressMs`.

`Kit.ui.BoardTools` (the rail) has its own two: `onTool(tool: Tool)` and `onMarksCleared()`.

## The rail

`Kit.ui.BoardTools` is optional and outside the board: the page holds the tool, hands it to both, and places the rail.

```ts
type BoardToolsProps = {
  tool?: Tool;                        // the tool in hand; default { id: 'select' }. May be a signal
  can?: Capabilities;                 // the same as the board's: a tool this person may not use has no button. May be a signal
  scale?: Scale;                      // for naming area sizes in the board's units
  tools?: ToolId[];                   // which tools to offer, when not all
  lying?: boolean;                    // lie along the bottom of a narrow screen instead of standing
  label?: string;                     // default 'Board tools'
  onTool(tool: Tool): void;           // the tool picked, with the options it was last used with
  onMarksCleared?(): void;            // the clear button; shown only with can.clearAll
  class?: string;
};
```

Every button is 40 CSS pixels a side, 44 where the pointer is a finger, and none is ever off the screen:

- **Lying**, the rail is never wider than `--board-tools-room` (a length; the screen's width less 8 pixels a side
  when the page sets none). Buttons that do not fit one line go onto a second, shared out evenly
  (`Kit.ui.boardToolsPerLine`): the nine of a seat that may do everything are five and four on a phone 390 or
  320 pixels wide, in the same places on both. The clear button is the last, at the far end of its line. The
  options of the tool in hand are the top of the same panel, so **the rail's box is everything it covers**: under a
  finger it is 56 pixels tall with one line, 103 with two, and taller while a tool with options is in hand.
- **Standing**, the options open beside the rail. It is one line unless the page sets `--board-tools-room` to
  the height it has, when it breaks into more lines side by side.

## What the hand does

| Input | With tool | Result |
|---|---|---|
| Drag a piece | select | local preview with the cells crossed and the distance (used and left when `overlays.reach` has a budget); on release `pieceMoved`. Only pieces in `can.movePieces` |
| Tap a piece / a cell | select | `pieceChosen` / `cellChosen`. A tap off every disc within half of `pieceLeastPress` (44 px) of a piece's centre chooses the nearest such piece, while no piece is chosen; with one chosen, a tap beside any piece is its cell, so the chosen piece can be moved one cell |
| Tap a door | select, with `can.toggleDoors` | `doorToggled` |
| Tap a light marked `isPressable` (off by default), with no piece under it | select | `lightPressed` with its `id`; no capability; no `cellChosen`. Right click, or a long press, on it is a `contextPressed` with target `{ kind: 'light', id }` |
| Drag empty ground; drag with the middle button; drag with the right button past the slop; two-finger drag; drag with the pan tool | any | pan |
| Right click that does not move past the slop; a Mac's control click (a primary press of a mouse that the browser follows with a `contextmenu` event, within the slop: the press itself chooses and pings nothing); menu key (ContextMenu) or Shift and F10, on the focused piece or the cell cursor | any | `contextPressed`, with the piece, door or cell under it, where, and how (`mouse`, `pen` or `key`). No capability needed. A control press the browser sends no `contextmenu` event for (Windows, Linux) is an ordinary tap |
| Wheel; pinch; + and - | any | zoom about the pointer or the pinch |
| Long press (half a second, touch or mouse) on a piece, a door, a pressable light or a thing (terrain with `isThing`) | any | `contextPressed` (`how` is the pointer), whoever the person is |
| Long press (half a second, touch or mouse) on open ground, with `longPressOnGround` 'point' (default), or a mouse with either value; Alt and click; tap with the ping tool | any | `pinged`, with `can.ping`. Shift, or `tool.pullsView`, asks views to follow when `can.pingPullsView` |
| Long press (half a second) of a finger or pen on open ground, with `longPressOnGround` 'menu' | any | `contextPressed` with target `{ kind: 'cell', x, y }`, `how` 'touch' or 'pen'; no ping |
| Drag | ruler | straight ruler, ends snapped by `tool.snap`, distance shown while dragging; `rulerChanged` then `rulerEnded`. It never bends round walls |
| Tap, tap, tap; double tap or Enter to finish | ruler | a ruler with waypoints |
| Drag | draw | a stroke, line, box or circle in `tool.colour`; on release `markAdded`. Tap with shape text places `tool.text` |
| Drag over marks | erase | marks touched that `can.erase` allows vanish locally; on release `marksErased` |
| Press and drag | template | the shape from `tool.shape` and `tool.size`, turned by the drag; on release `templatePlaced` with its cells |
| Drag | fog, with `can.paintFog` | cells under the brush; on release `fogPainted` |
| Tab | any | focus moves through the pieces; each reads its name, its bar's figures, states and badges |
| Arrow keys | board focused | move the cell cursor (the cell, what stands on it and the labelled regions it lies in are read out); on a focused piece that may be moved, `pieceMoved` one cell |
| Enter or Space | any | the tool's tap at the cursor: choose, ping, add a ruler point |
| Shift and arrows; 0; Escape | any | pan; fit the board; put away what is in hand (a gesture under way, a ruler, the cell cursor, the chosen piece: `pieceChosen` with `id: null`). Escape is taken from the page (default prevented, not passed on) only when something was in hand; with nothing in hand the board leaves it untouched |

Reduced motion (`prefers-reduced-motion`): no flicker, no ripple, no scale-in, no glide; pings show as a still ring that fades.
No rule of the board outranks it: the style sheet's only animations are the chosen ring's scale-in (150 ms, once) and the turn
marker's ripple (600 ms, once), both switched off by a rule of the same weight that comes later, and every moving
thing on the canvases reads one flag. Nothing on a piece loops: `tools/test-board.js` counts the animations of the board that never end, and the rules of the style sheet that name a piece and loop, and holds both at none.

## Pure functions (import without a browser)

```ts
Kit.boardGeometry.cellAt(point: Point, tiling?: Tiling): Cell                    // the cell a point lies in; squares when no grid is given
Kit.boardGeometry.snap(point: Point, mode: 'centre' | 'corner' | 'none', tiling?: Tiling): Point
Kit.boardGeometry.pieceAt(pieces: Piece[], point: Point, isUnder?, tiling?: Tiling): Piece | null            // the topmost piece under a point; stacks and large pieces counted
Kit.boardGeometry.pieceNear(pieces: Piece[], point: Point, isUnder?, reach?: number, tiling?: Tiling): Piece | null   // pieceAt, else the nearest piece whose centre is within reach (cells); a tie: the one drawn on top
Kit.boardGeometry.footprint(piece: Piece): Cell[]
Kit.boardGeometry.stackSlots(count: number): Array<{ dx: number; dy: number; scale: number; name: 'below' | 'above' | 'held' }>   // where several pieces on one cell are drawn, and where each one's name starts
Kit.boardGeometry.rulerDistance(points: Point[], scale?: Scale): { cells: number; distance: number; label: string }
Kit.boardGeometry.pathDistance(cells: Cell[], scale?: Scale): { cells: number; distance: number; label: string }
Kit.boardGeometry.templateCells(template: Pick<Template, 'shape' | 'origin' | 'direction' | 'size' | 'width'>, scale?: Scale): Cell[]
Kit.boardGeometry.marksAt(marks: Mark[], point: Point, tolerance: number): Mark[]  // marks whose ink passes within tolerance cells
Kit.boardGeometry.erasable(marks: Mark[], can: Capabilities, viewer: string | null): Mark[]
Kit.boardGeometry.doorAt(board: BoardGround, point: Point, tolerance: number): { x: number; y: number; side: string | null; isOpen: boolean } | null   // on hexagons the side is any of the grid's, the door found as the board holds it (a boundary is kept on one of its two cells)
Kit.boardGeometry.sideSegment(cell: Cell, side: string, tiling?: Tiling): { x0; y0; x1; y1 }   // the straight run a side of a cell lies along, between two corners of the grid
Kit.boardGeometry.rimSegments(cells: Cell[], tiling?: Tiling): Array<{ x0; y0; x1; y1 }>        // the sides of the cells that face no cell of the set, each once
Kit.boardGeometry.pieceCentre(piece: Piece, tiling?: Tiling): Point               // the middle of a piece: the middle of its cell, or for a large piece the mean of its cells' middles
Kit.boardCamera.toBoard(camera: Camera, viewport: Viewport, pixel: { x: number; y: number }): Point
Kit.boardCamera.toScreen(camera: Camera, viewport: Viewport, point: Point): { x: number; y: number }
Kit.boardCamera.fit(board: { w: number; h: number; tiling?: string }, viewport: Viewport, limits?: ZoomLimits, range?): Camera   // to the box the board's cells fill: on hexagons the grid's extent, not columns by rows
Kit.boardCamera.tilingOf(board): Tiling                                          // the grid a board names; squares when it names none. Cached by id
Kit.boardCamera.isSquareGrid(tiling: Tiling): boolean                            // the fast path: squares keep their single-pass draw and hit tests
Kit.boardCamera.boxOfRange(tiling: Tiling, range): { x0; y0; x1; y1 }            // the box of the plane the cells of a range fill
Kit.boardCamera.panned(camera, deltaX, deltaY): Camera      // pixels
Kit.boardCamera.zoomedAt(camera, viewport, pixel, factor, limits?): Camera
Kit.boardCamera.cellsInView(camera, viewport, board): { x0, y0, x1, y1 }
Kit.boardGeometry.outline(cells: Cell[], tiling?: Tiling): Point[][]                               // the closed loops round a set of cells: turn corners only, clockwise outside, anticlockwise round a hole; O(cells)
Kit.boardGeometry.inset(loop: Point[], distance: number): Point[]                 // a loop of outline moved into its set
Kit.boardGeometry.chipPlaces(chips, { blocked?, opening?, margin? }): Array<{ id: string; x: number; y: number; isClear: boolean }>   // where label chips go: clear of boxes and of each other, inside an opening
Kit.boardPicture.regionRows(regions: Region[], { looks?, outlineOf? }?): Array<{ id; label; look: RegionLook; order: number; loops: Point[][]; anchors: Point[]; hatchParts: RegionPart[]; tintParts: RegionPart[] }>
type RegionPart = { shared: number; loops: Point[][] };   // the region's cells that 'shared' hatched (or tinted) regions lie on, 1 to 4, as outlines
Kit.boardPicture.areaRows(areas: Array<{ id; cells: Cell[]; kind: string; tier?: string; strength?: number; edge?: string }>, { looks?, outlineOf?, tiling? }?): Array<{ id; kind; colour; tier; fill; strength; edge; loops: Point[][] }>   // the kinds are the rows of AREA_LOOKS (move, reach, harm), the tiers those of AREA_TIERS (could, now, about); a kind or tier with no row throws, naming the rows
Kit.boardGeometry.bandOutlines(inner: Cell[], own: Cell[], tiling?: Tiling): { fill: Point[][]; edge: Point[][] }   // a band: the outline of its own cells less the inner set, and of the two sets together
Kit.boardPicture.edgePlaces(loops: Point[][], within?: { x0; y0; x1; y1 }): Point[]   // where a label may ride an outline: the middle of each straight run, or of its part inside a box
Kit.boardPicture.labelPlaces(loops: Point[][], within: { x0; y0; x1; y1 }): Point[]   // edgePlaces in the box; for a region that holds the whole box, the box's points nearest its edge
Kit.boardCamera.insetsClearOf(size: { width; height }, covers: Array<{ x0; y0; x1; y1 }>, { least?: Insets, gap?: number }?): Required<Insets>   // insets leaving the most room clear of measured panels
Kit.boardPicture.regionWords(regions: Region[], cell: Cell): string               // ' In: Wren sees, Players see.' or ''
Kit.boardPicture.tablesFor(given?: Record<string, object>, kit?): Record<string, object>   // the kit's tables with a product's rows laid over them
Kit.boardPicture.cut(scene: { board, light, pieces? }, options?: { keeps?(piece): boolean; pieceLight?: number }): { board, light, pieces }   // only what the light shows; pieces only in sight (pieceLight defaults to LIGHT.lit) or kept by name. A function in place of the options throws
type Viewport = { width: number; height: number; insets?: Insets };   // CSS pixels
Kit.boardGeometry.PIECE_FILL: number             // 0.84: the share of its cell (of its cells, for a large piece) a piece's disc is drawn across; the rest is the ground that shows between two neighbours
Kit.boardGeometry.DEFAULT_CELL_PIXELS: number    // 48: the cell size names are placed for when none is given; a board at an ordinary zoom
Kit.boardGeometry.DEFAULT_SCALE: Scale           // { unitsPerCell: 5, unitName: 'ft', rule: 'alternating' }: the scale of a board that hands none
Kit.boardGeometry.NAME_PLACES                    // the default of props.namePlaces
Kit.boardCamera.ZOOM_LIMITS: Required<ZoomLimits>   // { min: 6, max: 160, fitMax: 72 }: CSS pixels a cell
Kit.boardCamera.limitsOf(limits?: ZoomLimits): Required<ZoomLimits>   // the limits in force: what a page left out is the default
Kit.boardPicture.LAYERS: LayerName[]             // the named layers, in drawing order
Kit.boardPicture.LIGHT                           // { lit: 1, dimmed: 0.45, dark: 0 }: named levels for props.light
Kit.boardPicture.TABLES                          // the kit's tables by the prop that carries a product's rows: pieceStates, terrainLooks, figures, effectLooks, regionLooks
Kit.boardDraw.BOARD_TOKEN_DEFAULTS: Record<string, string>   // every --board-* token and its default
Kit.boardDraw.PROPS: Record<string, ObjectPainter>           // the objects the kit draws, by the id a terrain look names as its prop
Kit.boardDraw.palette(element: Element, named?: Record<string, string>): Record<string, string>   // the tokens (and a page's colour keys) as colours a canvas takes, read off an element; needs a browser
```

### Every export, promised or not

The five modules under the component export more than a page should lean on: the component, the painter and the
tests share what they need through the same objects. This table names every export of each, once. **A page may
rely on** the left column: its name and its shape hold, and a change to one is written here and in
`DECISIONS.md`. **The kit's own** may change with no notice: a page that needs one asks for it to be moved
across. Signatures and what each returns are in [`API.md`](API.md). `tools/test-dev.js` fails when a
module exports a name this table does not hold, or the table holds one that is not exported.

| Module | A page may rely on | The kit's own |
|---|---|---|
| `Kit.boardGeometry` | `DEFAULT_SCALE` `DEFAULT_CELL_PIXELS` `PIECE_FILL` `NAME_PLACES` `nameLayout` `cellAt` `snap` `footprint` `stackSlots` `pieceAt` `pieceNear` `rulerDistance` `pathDistance` `templateCells` `marksAt` `erasable` `doorAt` `outline` `bandOutlines` `inset` `chipPlaces` `pieceCentre` `rimSegments` `sideSegment` | `SNAPS` `STACK_SLOTS` `NAME_BOX` `CONE_OPENING` `TEMPLATE_SHAPES` `isRow` `centreOf` `sizeOf` `placedPieces` `nameBox` `namePlaces` `nameAt` `mayMove` `scaleOf` `pathExtended` `markDistance` `isOpenDoor` `brushCells` `rounded` |
| `Kit.boardCamera` | `ZOOM_LIMITS` `limitsOf` `toScreen` `toBoard` `panned` `zoomedAt` `fit` `cellsInView` `insetsClearOf` `tilingOf` `isSquareGrid` `boxOfRange` | `cellsInRectangle` `opening` `keptInOpening` `focusOf` `pinched` `centredOn` `held` `revealed` `between` `isSame` |
| `Kit.boardPicture` | `LAYERS` `LIGHT` `TERRAIN_LOOKS` `PIECE_STATES` `PIECE_EFFECTS` `REGION_LOOKS` `AREA_LOOKS` `AREA_TIERS` `TARGET_LOOKS` `FIGURES` `NAMES_SHOW` `DEFAULT_NAMES_SHOW` `revealOf` `TABLES` `tablesFor` `regionRows` `areaRows` `regionWords` `edgePlaces` `labelPlaces` `cut` | `gridEdges` `shadeTexels` `PIECE_EFFECT` `DETAIL_BANDS` `PING` `areaRowsOfOverlays` `lightAt` `isSeen` `lookOf` `lookGlows` `detailFor` `ground` `walls` `fog` `veil` `rimOf` `seenRuns` `seenOverlays` `overlayShapes` `cellsShade` `softShade` `areasOfOverlays` `gridLines` `rulerShape` `pingRings` `effectRows` `pieceRows` `cellLabel` `seenRange` `isInside` |
| `Kit.boardGestures` | none: the tools and what a hand does are typed above, as the tool prop and the events | `LONG_PRESS_ON_GROUND` `checkedLongPressOnGround` `TUNING` `TOOLS` `KEYS` `initial` `step` `preview` `isPressing` `holds` `toolOf` |
| `Kit.boardDraw` | `BOARD_TOKEN_DEFAULTS` `PROPS` `palette` | `PAN` `paintedRange` `exposedStrips` `paintPanned` `isFixedToScreen` `TEXTURES` `GROUND` `EDGE` `OVERLAY` `PATH` `TARGET` `AREA` `VEIL` `INK` `EFFECT` `POOL` `SHADE_LOOK` `REGION` `HATCHES` `PAINTERS` `paint` `regionChips` `channelsOf` `cellNoise` |


## The visual language

Ten rules hold for everything the board lays over its ground. The kit enforces them in its painters; the props below carry what a
page may choose, and nothing in a prop reaches a rule. `tools/test-board-tiling.js` (on a recording context, on squares and on both
hexagon tilings) and `tools/test-board.js` (in a browser) fail when a painter breaks one.

| # | Rule | What carries it | What a page may choose | What a page may not |
|---|---|---|---|---|
| 1 | **Areas, never cells.** Anything that covers more than one cell is one area: a union fill, a glow inside its edge and one line with corners rounded to a quarter of a cell. No rim, dot, square or number is drawn in a cell, except the one cell a keyboard cursor stands on. | `areas`, and the `reach` and `templates` of `overlays`, through the `AREA` look of the painter; `veils` (no outline at all) | which cells, which kind, which tier | draw a cell |
| 2 | **Two line weights.** A hairline (the grid, quiet dividers) and 2 CSS pixels for the edge of anything: an area's line, the ring at a path's end, a target's reticle. A path's ribbon is 4 pixels because it is a body, not an edge. Widths are screen pixels, so a phone and a desk match. | `AREA.edgePixels`, `PATH.ribbonPixels`, `PATH.ringPixels`, `TARGET.ringPixels`; the grid's hairline | nothing | set a width |
| 3 | **One meaning for dashes.** A dashed line is "not yet real": the `could` tier of an area (a Dash band, a long range, a planned template), a private mark. A path past its budget is red and solid, a ruler is solid; nothing permanent is dashed. | `AREA_TIERS`, `AREA.dashPixels` | the tier | dash a thing that is real |
| 4 | **Three fills, three strengths.** Ember is you (your move, your path), steel blue your reach to affect, red harm and foes; one desaturated violet is the game master's. 8 percent is a band you could add, 12 what you have now, 25 what is about to happen. | `AREA_LOOKS` (`move`, `reach`, `harm`), `AREA_TIERS`, `--board-veil`, `strength` | the hue of a kind (`areaLooks`, the `--board-*` tokens); a new kind | a fourth strength |
| 5 | **Show on intent, fade at rest.** A page hands reach and range while a person is choosing and none otherwise, or hands them with a `strength` that fades them. A token's name shows on the piece that is hovered, tapped, chosen, acting or aimed at, and on every piece while a key is held; its health (the lost part of its ring darkened) shows below full health and its kept part on those same pieces, only where the page handed a `bar`. Zoomed far out, a name shows only on a piece that is hovered or chosen (`data-detail`). A page that hands no `showFiguresFrom` has no figures on its names. | `areas`, `overlays`, `strength`, `bar`; `namesShow`, `namesKey`, `showFiguresFrom`; `data-detail` | when; whether names show at rest | draw a health mark for a piece it handed no bar |
| 6 | **Mark the creature, not the floor.** A target is one reticle on its creature: a ring and four ticks on the diagonals, a 2 pixel line in the target's hue. It tints no cell and has no corners. The piece that walks a path stands at its end as a ghost: its own face at 40 percent, with no name, no press and nothing for a screen reader. | `overlays.targets` through the `TARGET` look of the painter; `PIECE_STATES.ghost`; `overlays.path` | which creature; the reticle's hue (`kind`); `path.piece` | tint a cell for a target |
| 7 | **One label style.** One dark pill, pale text of 12 pixels or more and a 1 pixel edge in the hue of what it labels, never inside a cell: the words of a path, a ruler's distance, a ping's owner, another person's cursor, a drag's cost and a region's name. Plates of neighbouring tokens stack, one above and one below, and never lie on each other or on a region's chip; a name with no room whole is cut short with an ellipsis (`NAME_BOX.leastPixels`), never run over a neighbour. A plate is cut at its name alone: the words of a state and the figures after it (hit points, height) are never cut, and the plate keeps room for them and for the least of the name. | `EFFECT` and `REGION` of the painter; `Kit.boardGeometry.nameLayout`; `path.label` | the words (`path.label`, `rulers[].label`, `name`) | draw its own text on the board; the kit has no words of its own |
| 8 | **Animate state changes, not states.** A new target's reticle scales from 1.15 to 1 over 150 ms, once, and then holds still. The chosen ring scales in over 150 ms, once, and holds still; it does not turn. The turn marker (a soft ring on the ground and a small chevron) is still, and ripples once, for 600 ms, when a turn begins. A ping and what lands on a piece pass; light flickers. Reduced motion stops every one of them. | `TARGET.scaleMs`, `frame.isStill`, `CHOSEN_LOOK`, `TURN_LOOK` in `ui/board.js` | the turn colour (`--board-turn`) | loop a state |
| 9 | **Shape before colour, one shape cue each.** A foe has a notched ring (six to eight teeth standing out from its disc, a named constant that scales with the token); a hidden piece and a remembered one are faint and say so in words ("hidden", "last seen"), not in a dashed rim; the piece whose turn it is wears a ring on the ground and a chevron; the chosen one a solid ring. Colour then confirms. | `PIECE_STATES.foe`, `hidden`, `remembered`, `turn` | the colour of a piece | draw a dashed rim round a token |
| 10 | **The art wins at rest.** With nothing chosen and nothing aimed a page hands no `overlays` and no `areas`, and the board holds its pieces, one ring each, the fog and the light. The kit's own screen shows ranges only on request (`Kit.boardShow.set({ ranges: true })`). | what a page hands | | |

Where the board does not yet hold a rule, and says so: a ruler's line is 3 pixels with a 3 pixel dark casing, a ping's rings 3 and the keyboard cursor
3 pixels (rule 2); the turn marker and the chosen ring each move once and then hold still (rule 8; reduced motion stops both); a
region's look is a pattern of dashes and hatching that tells one region from another, not a statement that it is unreal (rule 3), and regions
have a label chip of their own look beside the swatch (rule 7 holds for its pill and edge). A page's own elements laid over the board (a walk's
squares, a tray) are outside these rules until the page removes them.

## Areas

An area is ground that is covered by something a person must read at a glance: where a piece may walk, what it may affect, what harms.
A page hands them as `areas`, and the board also draws what it already hands in `overlays` the same way: `overlays.reach` is an area of kind `move`,
each `overlays.templates` row an area of kind `harm` in the template's true shape.

- **One fill, one line, never a mark in a cell.** The union of an area's cells is filled once, a glow runs just inside its edge, and one line
  with rounded corners (a quarter of a cell) runs round it, 2 CSS pixels wide at any zoom. On squares and on both hexagon tilings from one look.
- **The glow** is three strokes of the outline (a named constant of the painter), each wider than the last and clipped to the fill, so the edge brightens
  inwards. It costs O(corners of the outline), never a shadow blur, a filter or a gradient a cell.
- **Kind** names a row of `areaLooks` (the kit's: `move` ember, `reach` steel blue, `harm` red); a kind with no row is refused naming the rows.
  **Tier** is how real the area is: `could` fills at 8 percent with a dashed line, `now` at 12, `about` at 25. Only what is not yet real is dashed.
  `strength` (0 to 1) scales fill, glow and line together.
- **A band** is an area with `within` naming an earlier area (or `'reach'`, the one `overlays.reach` makes): it is filled only outside the inner area and
  lined round both, so the inner area's own line is the line between them and no side is drawn twice.
- **A shape** (a template) is drawn as it is, with the same soft fill and one line; no cells are looked at.
- The cells array of an area is never changed in place; a changed set is a new array. Its outline is worked out once for the array and the board's grid.
  The same holds for `veils`, `light` and `glows`, whose shading is kept across a pan (see "What a pan paints").
- Areas are clipped to the cells the viewer has seen and are painted on the ground canvas, so a change of `areas` repaints that canvas and no other.

**Veils** are not areas: `veils` darkens cells in the game master's hue (`--board-veil`), soft at the edge by being a one-pixel-a-cell image scaled with
smoothing, with no outline (the fog's edge is made smoother still: see "The edge of what a viewer has seen is smooth"). A veil is not clipped to seen cells and the board draws every cell it is handed, so a page hands one only to a viewer who may know those cells.

## Regions

A region is a named set of cells the page hands in as `regions`: what a character sees, what the players are
shown, a hazard, claimed ground. The board:

- outlines each set along its outer edge, holes included, with no line between two cells of one region; tints it
  faintly in the look's `fill`; and hatches it in the look's `stroke`. The outline is drawn just inside the
  set's own edge, a little deeper for each later region of the list, so regions that share an edge show every line;
- **covers a cell no more under several regions than under one.** Where two, three or four hatched regions lie
  on a cell, each keeps one of its lines in two, three or four there (the lines kept are lines of its hatching
  where it lies alone, so none jumps at the edge of another region), and where several tinted regions lie on a
  cell each tint is that much fainter. Three characters' sight on one room is the ordinary case for a game
  master: the ground and the pieces under all three show as they do under one, and each region still runs its
  own lines its own way there. More than four on a cell are drawn as four are. A region with no hatching (a
  look for a set that holds others) thins nobody's lines; a look may set its own `hatchGap` and
  `hatchOpacity`;
- ships six looks (`Kit.boardPicture.REGION_LOOKS`: first to sixth) that differ in colour and in pattern. Their
  colours are the tokens `--board-region-1` to `--board-region-6` (the Okabe and Ito set). `tools/test-kit.js`
  simulates protanopia, deuteranopia and tritanopia over the six and holds that no two come closer than 15 in
  CIELAB, and that any two closer than 25 differ in line and in hatching both. The first four are hatched four
  ways with four lines; the fifth and sixth have no hatching, for a set that holds others;
- draws each label on a chip that rides the region's edge, with a swatch of its look, clear of pieces, of names
  and of other chips, inside the room the insets leave, on the part of the edge that is in view. A region that
  holds the whole view has its chip at the side of the view nearest its edge; only a region wholly out of view has
  none. The chips are drawn above the pieces (the `regionLabels` layer, on the top canvas), so no piece covers a
  chip's words: with nowhere free a chip covers part of a piece (or a name) rather than another chip;
  `handle.labels()` says where each went;
- draws regions on a canvas of their own, over the fog and the dark and under the pieces. That canvas has no
  pixels while no region is handed in;
- leaves the ground round each piece plain: the tint and hatching of every region stop 4 CSS pixels short of a
  piece's disc and fade back in over 6 more (the kit's own `pieceClear` and `pieceFade` in kit/board-draw.js), so a piece under three
  hatched regions keeps a clean rim. The outlines are drawn whole, over every region's fill;
- takes no press on a region and changes no gesture; nothing of a region moves.

**A region is drawn on every cell it names, seen by this viewer or not.** That is what it is for: a game master
is shown what a character sees on ground that is dark on her own board. So the rule that cuts reach, paths,
targets and templates at unseen ground does not apply, and who may be handed a region is the page's decision.

Cost, measured in headless Chromium at 1440 by 900 (software rendering, machine under load): on the largest
board (128 a side) with three overlapping regions of 4,330, 5,944 and 3,222 cells, working out the rows (the
three outlines, and each region's cells sorted by how many regions share them) takes 10 to 11 ms, done once for
each array of regions handed in (it was 3.7 ms before the regions were thinned where they overlap); the first
paint took 4.4 ms, a paint while panning 0.6 to 1.1 ms, and the paint after each step of zoom 41 to 68 ms
(48 to 51 before the thinning: it is the cost of filling outlines of thousands of corners at a new size, not of
the thinning). Since the label chips moved to the top canvas the regions painter takes 0.3 to 1.3 ms after a step
of zoom (53 to 101 ms for the commit before, in the same run): the browser no longer rasterises the regions inside
the painter, it does so later, so **the time from a press of zoom to the third frame after it is about the
same, 445 to 509 ms against 401 to 709**. The cost moved out of what the painter measures; it did not go. Three regions of 96 to 116 cells on a 26 by 18 board (the kit's screen): 2.5 ms the first paint
(1.6 before), 0.2 to 0.6 ms a repaint, zoomed or panned. These are times in the painter, not the browser's
raster.

## What a pan paints

A pan is not a repaint. Moving the view by whole device pixels shifts what the ground, light and regions canvases already hold and paints only the
strips the move uncovered, over the cells that touch those strips (the painter's `paintPanned` and `exposedStrips`). The strip is painted at the camera
the shift made, so what it adds sits exactly beside what was kept. A move that is not a whole number of device pixels is shifted by the nearest whole
ones, and 120 ms after the last such frame (`TIMING.panSettleMs`) the canvases are painted whole at the camera's own place; a view at rest is exact.
A frame of a pan can differ from a whole paint at that camera at the very edge of the strip (a cast shade or the rim of a prop from a cell just past
the edge); the settling paint puts it right. The top canvas is not touched while it holds only the vignette, which belongs to the screen and not to
the board; a cursor, ruler, ping, label chip or a page's own layer on it is painted again. A zoom, a resize and a change of anything drawn are whole paints.

What a pan costs is measured by `node tools/bench.js` (`board.paint.*` for a whole paint of a phone's ground canvas, `board.pan.*` for a pan frame; the pan
rows carry a budget of 4 ms of painter time and the run exits 1 over it) and, with the browser's raster included, by the board tests. Headless Chromium on
software rendering, a phone (390 by 844, density 2) on a 40 by 40 board with a reach of 600 cells, a band round it and a veil, a frame of a pan, in ms:

| Grid | Whole paint, median | Shift and strips, median |
|---|---:|---:|
| squares | 24.0 | 3.4 |
| hexagons, point up | 30.4 | 5.9 |

The fog and the veils are kept as images made for a padded range of the view and reused while the pan stays inside it; the rounded outline of an area is
kept per row and zoom. Both follow the rule the areas have: the arrays `areas`, `veils`, `light` and `glows` are never changed in place; a changed set
is a new array (a pan reuses what it holds for the same array, so an array changed in place is not drawn again).

## The page's job

The board decides nothing about the game. The page:

- hands each viewer only what that viewer may know. The board draws all of it: every piece, mark, cursor, ruler
  and ping it is handed, fog or not, and **every region on every cell it names, seen or not**. A region goes
  only to someone who may see it (on the kit's own screen: the game master's seat, never a player's or a
  spectator's);
- plans over what the viewer knows. A reach or a path worked out over ground the viewer has not seen tells that
  ground through the shape of the path and the costs on seen cells (a wall in the dark bends the seen part of the
  route; an unseen cell's ground changes the figure on a seen one). The board cuts a path at the first unseen cell
  and keeps only the labels before it, but it cannot take back what the planner used: hand `Kit.walk` (or
  `Kit.measure`) a cost and an `inside` built from that viewer's own view, with unknown ground priced as the
  page chooses;
- works out light, fog and what is remembered, and hands the result as `light` (and pieces in the `remembered`
  state where they were last seen);
- says what this person may do as `can`, and refuses on its own side what they may not: the board's refusal is
  a courtesy to the hand, not a guard;
- answers every event by handing in new data. Nothing changes on the board beyond a short local preview;
- names its own drawn states, looks, figures and objects as rows laid over the kit's tables, and its colours as
  `palette` keys;
- says which pieces are foes (the `foe` state) and anything else a shape should tell;
- places the rail and its own panels, measures their boxes, and hands the board the insets that clear them
  (`Kit.boardCamera.insetsClearOf`). A lying rail's height changes with the seat's tools and the tool in hand, and
  a panel can grow (a second row of switches) or move (a report line over a taller rail), so the measuring is
  done again whenever they may have changed. `kit/board-show.js` measures every panel and the rail each frame;
  on a short phone with a tool's options open it also folds its title and sight switches away.

## Driving the board from a test

- **Press `.ui-board`, not a canvas.** The board's root takes every pointer event over the ground; the
  canvases under it take none (they are pictures). A script that clicks a canvas element waits for it to be
  the thing under the pointer and times out; the same click on `.ui-board` at the same place works. With
  Playwright: `page.locator('.ui-board').click({ position })`, or `page.mouse` at a point of the window. A
  piece is its own button (`[data-piece="<id>"]`) inside the root, and takes its own presses.
- Where a cell is in the window: `handle.toClient(point)` from `onReady`, or
  `Kit.boardCamera.toScreen(handle.camera(), viewport, point)` plus the root's corner.
- What colour a token is on this page, as a canvas holds it: `Kit.boardDraw.palette(element)['--board-danger']`.
- The canvases can be read (`getImageData`): `.ui-board-under` (ground, walls, marks), `.ui-board-light`,
  `.ui-board-regions` and `.ui-board-over` (the regions' label chips, rulers, cursors, pings, effects), each a `.ui-board-canvas`.
  `tools/test-board.js` does all of this and is the worked example.

## What is not proven

- No real finger has touched it: two fingers, a long press and finger slop are tested as pointer events in a
  headless browser. Frame rate on a phone and on a real GPU is not measured.
- The colour-blind check is a simulation of three kinds of dichromacy on the default colours, not a trial with
  people, and it does not cover a page's own region colours.
- A name is placed by an estimate of its width, not by measuring the drawn text. Names are kept off
  neighbouring pieces and inside the insets once the view is at rest; while a hand pans or a glide runs they
  keep the places they had, so a name can pass under a panel until the view stops. A name whose piece stands
  under a panel is not moved out. Region chips, rulers, cursors and pings are kept inside the insets.
- A region's chip is placed against pieces, names and other chips, not against rulers, cursors or pings.
- A foe's tooth stands past its disc by 12 percent of the disc's width, but never under 4 CSS pixels and never over 30 percent
  of the disc: so 4 pixels for a disc from about 13 to 33 pixels across, 12 percent above that, and 30 percent below 13. Eight teeth stand round the rim
  (`TOOTH_LOOK.teeth` in `ui/board.js`), each half its step round the rim, one at the top. At a phone's whole-board fit (14 pixels a cell,
  a disc of about 12) a tooth is about 3.6 pixels long, which still reads as a notched edge beside a hero's plain ring; this has been
  looked at in a screenshot, not proven on a real phone's screen. A state that scales the piece (`down`, `dead`) scales its teeth with
  it. The teeth are the foe's colour mixed with a quarter white, with a 1 pixel dark line round them, so that in grey they stand out from
  floor of any lightness (`tools/test-board.js` reads them across at a fitted and a far zoom, and holds the least reading well over the
  bar). The rings of the chosen piece and of the turn stand clear of the teeth (`--piece-teeth-room`). A tooth reaches over the rim of a
  piece on the next cell by up to 4 pixels.
- On the largest board with regions of thousands of cells, a step of zoom takes about half a second to reach
  the screen in headless Chromium with software rendering (see Regions): a wheel zoom there is not smooth. Not
  looked into, and not measured on a real GPU.
- Ground beyond the map cannot be given a texture.
- Words drawn on the board cannot be edited or moved afterwards, and no gesture sets a piece's `facing`.
- The rail's reach is tested with a mouse press at each button's middle in a headless browser 390 and 320
  pixels wide, not with a thumb. The pen's options with the field for words make the lying rail about 280
  pixels tall: on a screen 568 pixels tall that leaves the board little room under a page's own panels.
- `--board-tools-room` must be a length: a share of a box (`100%`) is not measured, and the rail then breaks
  its lines where they end instead of sharing them evenly.
