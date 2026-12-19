/**
 * Kit board picture: what is drawn of a flat tabletop board, as plain data, before anything draws it.
 *
 * Owns:  the named layers and their order (LAYERS); the tables of looks a product adds rows to (LIGHT levels,
 *        TERRAIN_LOOKS, PIECE_STATES, PIECE_EFFECTS, REGION_LOOKS, TARGET_LOOKS, FIGURES, DETAIL_BANDS, PING); and the draw lists made from a
 *        board's data: ground runs, wall and door segments, the fog's darkness map, reach and template cells with
 *        their rims, marks, rulers, ping rings, passing effects on pieces, the rows of the piece layer with what a screen reader is told
 *        of each, the rows of the region layer (named sets of cells, each with its outline, its look and where
 *        its label may ride), and the words for one cell. Also `cut`: a scene reduced to what a light map shows, for a
 *        server that must not send a viewer what their character does not know.
 * Does not own: painting (kit/board-draw.js runs these lists on a canvas), input, the camera, or any rule of
 *        sight: the light map is handed in. The one rule this file keeps is the leak rule: a cell whose light
 *        is 0, or that holds no terrain, puts nothing in any list but the fog's, so no later stage has anything
 *        of it to show. Regions are the one thing that rule does not cut: a region is drawn on every cell it
 *        names, seen or not, because what a page hands as a region is what it wants shown (see regionRows).
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core sight board-camera board-geometry tiling walk
 */
(() => {
  /** @typedef {{x: number, y: number}} Cell */
  /** @typedef {{x: number, y: number}} Point */
  /** @typedef {{x0: number, y0: number, x1: number, y1: number}} CellRange  columns x0 to x1 - 1, rows y0 to y1 - 1 */
  /**
   * @typedef {Object} TerrainLook   how one kind of terrain is drawn
   * @property {string} fill        a theme token name ('--board-floor') or any CSS colour
   * @property {string} [detail]    the texture drawn when cells are large enough: 'cobbles', 'flags', 'blocks', 'planks', 'rough', 'grass', 'water' or 'none'
   * @property {boolean} [raised]   stands above the floor (a wall, a shut door): drawn with a lit top and a shadow at its foot
   * @property {string} [prop]      a thing standing on the cell, drawn over its ground: a row of Kit.boardDraw.PROPS
   *                                ('pillar', 'crate', 'barrel', 'chest', 'table', 'cart', 'well', 'statue', 'brazier', 'torch', 'campfire', 'door', 'door-open')
   * @property {{radius: number, colour?: string, flicker?: boolean}} [glow]  light the thing gives: a pool of that many cells about the cell's middle
   */
  /**
   * @typedef {Object} PieceState   one drawn state of a piece
   * @property {string} label       what a screen reader is told ("their turn")
   * @property {Object<string, string>} [vars]  CSS custom properties set on the piece (see kit/ui/board.js for the ones it reads)
   * @property {string} [mark]      a character drawn across the piece
   * @property {boolean} [under]    drawn beneath standing pieces (a fallen creature)
   * @property {boolean} [isGhost]  a piece in this state is a ghost: no name, press, figures or label, drawn faint and last (where a piece will stand at the end of a path)
   * @property {string} [words]     short words set beside the piece's name while it is in this state ("last seen"); a piece's own `note` is shown instead when it has one
   */
  /**
   * @typedef {Object} PieceEffectLook   how one kind of passing effect on a piece is drawn
   * @property {string} colour     a --board-* token name or a CSS colour
   * @property {boolean} [ring]    a ring leaves the piece as the effect begins
   * @property {string} [text]     the words shown when the effect brings none
   */
  /**
   * @typedef {Object} RegionLook   how one kind of region is drawn. Looks differ in colour and in pattern, so two that lie over each other are told apart without telling colours apart
   * @property {string} stroke       the outline's colour: a --board-* token name, a key of the page's palette or any CSS colour
   * @property {'solid'|'dashed'|'dotted'|'dash-dot'} line   how the outline is drawn
   * @property {string} fill         the colour of the tint, named as `stroke` is (the hatching is drawn in `stroke`)
   * @property {number} fillOpacity  0 to 1: how strongly the region tints the ground under it where it lies alone. Where several tinted regions lie on a cell each is that much fainter, so together they tint it as one does
   * @property {'none'|'rising'|'falling'|'level'|'upright'} hatch  thin lines across the region, in `stroke`: rising to the right, falling to the right, lying level, standing upright, or none. Where several hatched regions lie on a cell each keeps one line in that many, so the ground under three is covered as under one
   * @property {number} [hatchGap]      CSS pixels between the hatching's lines where the region lies alone, 4 to 40; default Kit.boardDraw.REGION.hatchGap (9)
   * @property {number} [hatchOpacity]  0 to 1: how strongly the hatching's lines are drawn; default Kit.boardDraw.REGION.hatchAlpha (0.6)
   */
  /** @typedef {{colour: string}} AreaLook  how one kind of area is hued: a token of the board, a key of the page's palette, or any CSS colour */
  /** @typedef {{fill: number, edge: 'solid'|'dashed'}} AreaTier  how real an area is: its fill share (0 to 1) and how its outline runs */
  /**
   * @typedef {Object} Region   a named set of cells drawn over the board: who sees what, a hazard, claimed ground, a zone
   * @property {string} id
   * @property {Cell[]} cells     any cells, in any order: the set need not be one piece or a shape with a name
   * @property {string} [look]    a row of the region looks; absent or unknown: the kit's look for this region's place in the list, so regions handed with no look still differ
   * @property {string} [label]   shown on a chip at the region's edge, and read out with a cell it holds
   * @property {string} [colour]  overrides the look's stroke and fill colour: a --board-* token name, a key of the page's palette or any CSS colour
   */
  /**
   * @typedef {Object} RegionRow   one region ready to draw
   * @property {string} id
   * @property {string} label       '' when the region has none
   * @property {RegionLook} look    the look in force, with the region's own colour laid over it
   * @property {number} order       its place in the list: later regions are drawn over earlier ones, each with its line a step further inside its edge
   * @property {Point[][]} loops    its outline (Kit.boardGeometry.outline)
   * @property {Point[]} anchors    where its label chip may ride, best first: the middle of each straight run of its outline, topmost first
   * @property {RegionPart[]} hatchParts  its cells by how many hatched regions lie on them; empty when its look has no hatching
   * @property {RegionPart[]} tintParts   its cells by how many tinted regions lie on them; empty when its look has no tint
   */
  /**
   * @typedef {Object} RegionPart   the cells of a region that the same number of regions lie on
   * @property {number} shared      how many regions lie on these cells, this one included; never more than 4
   * @property {Point[][]} loops    their outline
   */
  /**
   * @typedef {Object} GroundRun    every seen cell of one look, to be painted in one go
   * @property {string} lookId
   * @property {TerrainLook} look
   * @property {number[]} cells     x0, y0, x1, y1, ... one pair a cell
   */
  /**
   * @typedef {Object} WallSegment
   * @property {number} x0  one end, in cells
   * @property {number} y0
   * @property {number} x1  the other end
   * @property {number} y1
   * @property {'wall'|'door'|'door-open'|'low'|'veil'} kind   low: stops a step and not sight (a window, a rail); veil: stops sight only
   */

  /**
   * The layers of a board, in drawing order. A page adds its own over any of them by name. Fog lies over the
   * ground. Drawings lie over the fog, so the dark between lights does not dim them, and are then cut by the
   * veil wherever the viewer has not seen the ground: a drawing that runs onto unseen ground stops there. Light
   * is laid over both and trimmed by the fog. Regions lie over the fog and the dark, uncut: a set of cells a page
   * names must read where the ground is dark for the viewer too. Pieces and their names stand above all of it
   * and are never cut by the dark at the edge of what is seen (a page hands a viewer only the pieces they may see).
   * The regions' label chips lie above the pieces, so a chip that has nowhere free to go hides part of a piece
   * rather than a piece hiding its words.
   */
  const LAYERS = ['ground', 'art', 'grid', 'walls', 'overlays', 'fog', 'veils', 'marks', 'light', 'regions', 'pieces', 'regionLabels', 'effects'];

  /**
   * Named light levels, as brightness from 0 (never seen: nothing of the cell is drawn) to 1 (seen now).
   * `dimmed` is for ground a viewer remembers, or that a game master sees and no player does.
   */
  const LIGHT = { lit: 1, dimmed: 0.45, dark: 0 };

  /**
   * How each kind of terrain is drawn, by terrain id. A product adds or replaces rows; an id with no row is
   * drawn by what it does (see lookOf).
   * @type {Object<string, TerrainLook>}
   */
  const TERRAIN_LOOKS = {
    floor: { fill: '--board-floor', detail: 'cobbles' },
    wall: { fill: '--board-wall', detail: 'blocks', raised: true },
    rough: { fill: '--board-rough', detail: 'rough' },
    door: { fill: '--board-floor', detail: 'cobbles', prop: 'door' },
    'door-open': { fill: '--board-floor', detail: 'cobbles', prop: 'door-open' },
    pillar: { fill: '--board-floor', detail: 'cobbles', prop: 'pillar' },
    crate: { fill: '--board-floor', detail: 'cobbles', prop: 'crate' },
    brazier: { fill: '--board-floor', detail: 'cobbles', prop: 'brazier', glow: { radius: 5, flicker: true } },
    flags: { fill: '--board-floor', detail: 'flags' },
    // What a map calls a thing, drawn as that thing. A product adds rows; the objects are the painter's
    // (Kit.boardDraw.PROPS), and a product hands painters of its own to Kit.ui.Board as `objectPainters`.
    barrel: { fill: '--board-floor', detail: 'cobbles', prop: 'barrel' },
    chest: { fill: '--board-floor', detail: 'cobbles', prop: 'chest' },
    table: { fill: '--board-floor', detail: 'cobbles', prop: 'table' },
    cart: { fill: '--board-floor', detail: 'cobbles', prop: 'cart' },
    well: { fill: '--board-floor', detail: 'cobbles', prop: 'well' },
    statue: { fill: '--board-floor', detail: 'cobbles', prop: 'statue' },
    torch: { fill: '--board-floor', detail: 'cobbles', prop: 'torch', glow: { radius: 4, flicker: true } },
    campfire: { fill: '--board-floor', detail: 'cobbles', prop: 'campfire', glow: { radius: 6, flicker: true } },
    hay: { fill: '--board-floor', detail: 'cobbles', prop: 'hay' },
    trough: { fill: '--board-floor', detail: 'cobbles', prop: 'trough' },
    water: { fill: '--board-water', detail: 'water' },
    wood: { fill: '--board-wood', detail: 'planks' },
    grass: { fill: '--board-grass', detail: 'grass' },
  };

  /**
   * The drawn states of a piece, by id. A piece lists the ids it is in; a product adds rows.
   * @type {Object<string, PieceState>}
   */
  const PIECE_STATES = {
    // The marker on the ground under whoever's turn it is: a soft ring and a still chevron in the turn colour, and one ripple when the turn begins.
    turn: { label: 'their turn', vars: { '--piece-turn': 'block', '--piece-turn-colour': 'var(--board-turn, #fffaf0)' } },
    // Faded, and said in words (as a remembered one is): the fade alone is not a cue to someone who cannot tell it from a poor screen.
    hidden: { label: 'hidden from players', words: 'hidden', vars: { '--piece-opacity': '0.5' } },
    // Told from a friend by shape, not by the colour of its ring alone: a notched ring, teeth standing out from its disc. The rings of the chosen and of the turn stand clear of the teeth (--piece-teeth-room).
    foe: { label: 'foe', vars: { '--piece-teeth': 'block', '--piece-teeth-room': '1' } },
    down: { label: 'down', under: true, mark: '✕', vars: { '--piece-filter': 'grayscale(0.85) brightness(0.72)', '--piece-scale': '0.86', '--piece-lift': '0px' } },
    dead: { label: 'dead', under: true, mark: '†', vars: { '--piece-filter': 'grayscale(1) brightness(0.5)', '--piece-scale': '0.8', '--piece-lift': '0px', '--piece-opacity': '0.75' } },
    // Where a creature was when it was last seen, by someone who does not see it now: faded and grey, and said in words.
    remembered: { label: 'last seen here, not in sight now', words: 'last seen', vars: { '--piece-opacity': '0.62', '--piece-filter': 'grayscale(0.75) brightness(0.85)' } },
    // Where a piece will stand if it walks the path in view: the piece's own picture at 40 percent. It has no name, cannot be pressed and is not read aloud; the board places it (kit/ui/board.js).
    ghost: { label: 'ghost', isGhost: true, vars: { '--piece-opacity': '0.4' } },
  };

  /**
   * Passing effects on a piece, by kind: something landed on this one (a hit, a miss, an amount). A page hands
   * the board `effects` rows that name a kind; a product adds rows and hands the table in as `effectLooks`. A
   * kind with no row is drawn as `note`.
   * @type {Object<string, PieceEffectLook>}
   */
  const PIECE_EFFECTS = {
    hit: { colour: '--board-danger', ring: true },
    miss: { colour: '--board-ink', text: 'Miss' },
    heal: { colour: '--board-good', ring: true },
    note: { colour: '--board-accent' },
  };
  /**
   * How a region is drawn, by look: six that differ in colour AND in pattern (the outline's line and the
   * hatching), so two regions lying over each other are told apart by someone who cannot tell their colours
   * apart. The colours are the board's region tokens (kit/board-draw.js: the Okabe and Ito set, chosen to stay
   * apart for the common kinds of colour blindness); any two of them that come close for some viewer differ in
   * both line and hatching here, which tools/test-kit.js holds. `fifth` and `sixth` have no hatching: for a set
   * that holds others (a whole party's sight under each character's). A product adds or replaces rows by
   * handing `regionLooks`, which is laid over this table.
   * @type {Object<string, RegionLook>}
   */
  const REGION_LOOKS = {
    first: { stroke: '--board-region-1', line: 'solid', fill: '--board-region-1', fillOpacity: 0.1, hatch: 'rising' },
    second: { stroke: '--board-region-2', line: 'dashed', fill: '--board-region-2', fillOpacity: 0.1, hatch: 'falling' },
    third: { stroke: '--board-region-3', line: 'dotted', fill: '--board-region-3', fillOpacity: 0.1, hatch: 'level' },
    fourth: { stroke: '--board-region-4', line: 'dash-dot', fill: '--board-region-4', fillOpacity: 0.1, hatch: 'upright' },
    fifth: { stroke: '--board-region-5', line: 'solid', fill: '--board-region-5', fillOpacity: 0.07, hatch: 'none' },
    sixth: { stroke: '--board-region-6', line: 'dash-dot', fill: '--board-region-6', fillOpacity: 0.07, hatch: 'none' },
  };

  /**
   * How a passing effect moves. Times in milliseconds, lengths in spans of the piece it is on.
   *   lifeMs         how long its words show
   *   fadeFromShare  the share of its life after which the words fade
   *   lift, rise     how far above the piece's rim the words begin (below it: over the piece's face, where a blow lands), and how much further they climb
   *   line           how far apart the words of two effects on one piece are set
   *   ringShare      the share of its life the ring takes to leave; ringFrom, ringTo: its radius at each end
   */
  const PIECE_EFFECT = { lifeMs: 1600, fadeFromShare: 0.6, lift: -0.3, rise: 0.62, line: 0.42, ringShare: 0.4, ringFrom: 0.46, ringTo: 0.86 };

  /** How a highlighted cell is drawn, by kind: the token its colour comes from. @type {Object<string, {colour: string}>} */
  const TARGET_LOOKS = {
    target: { colour: '--board-danger' },
    danger: { colour: '--board-danger' },
    ally: { colour: '--board-good' },
    note: { colour: '--board-accent' },
  };

  /**
   * What a piece with no picture of its own is drawn as, by what it is (`piece.figure`). A row is either a
   * drawn figure (one closed outline in a 24 by 24 box, filled by the even-odd rule so a hole, an eye socket,
   * is a second outline; it takes the piece's colour) or `{ picture }`: the address of a portrait, which fills
   * the medallion as `piece.picture` does. A product adds its own rows and hands the whole table to the board
   * as its `figures` prop.
   * @type {Object<string, string|{picture: string}>}
   */
  const FIGURES = {
    blade: 'M12 1.5 L14.2 13.5 L12 15.6 L9.8 13.5 Z M7 15.6 H17 V17.4 H7 Z M10.9 17.4 H13.1 V21 L12 22.5 L10.9 21 Z',
    shield: 'M12 2 L20 5 V11 C20 16.5 16.6 20.4 12 22 C7.4 20.4 4 16.5 4 11 V5 Z M12 5.2 L7 7 V11 C7 14.6 9 17.3 12 18.6 Z',
    staff: 'M12 1.5 a3.4 3.4 0 1 0 0.01 0 Z M12 3.6 a1.3 1.3 0 1 1 -0.01 0 Z M11 8.4 H13 V22.5 H11 Z',
    bow: 'M7 2 C19.5 5 19.5 19 7 22 C14.2 17.5 14.2 6.5 7 2 Z M3 11.2 H15.4 V9.4 L19.6 12 L15.4 14.6 V12.8 H3 Z',
    beast: 'M4.5 4 L9 8 H15 L19.5 4 L18.6 11.5 C18.6 16.5 15.6 20.5 12 21.5 C8.4 20.5 5.4 16.5 5.4 11.5 Z M8.6 11 a1.3 1.3 0 1 0 0.01 0 Z M15.4 11 a1.3 1.3 0 1 0 0.01 0 Z',
    skull: 'M12 2 C6.6 2 3.5 5.8 3.5 10.4 C3.5 13.4 5 15.5 7 16.7 V20.5 H17 V16.7 C19 15.5 20.5 13.4 20.5 10.4 C20.5 5.8 17.4 2 12 2 Z M8.4 8.6 a2.1 2.1 0 1 0 0.01 0 Z M15.6 8.6 a2.1 2.1 0 1 0 0.01 0 Z M11 20.5 V17.6 H13 V20.5 Z',
    flame: 'M12 1.8 C13.4 7 19 9 19 15 A7 7 0 0 1 5 15 C5 11.2 7.8 10 9 6.2 C10.4 8 11.6 6.4 12 1.8 Z M12 12.5 C10.6 14.4 9.8 15.6 9.8 17 A2.2 2.2 0 0 0 14.2 17 C14.2 15.6 13.4 14.4 12 12.5 Z',
    crown: 'M3 7.5 L7.6 12.6 L12 4.5 L16.4 12.6 L21 7.5 L19.2 19.5 H4.8 Z M7 16 H17 V17.6 H7 Z',
    eye: 'M1.8 12 C6 4.8 18 4.8 22.2 12 C18 19.2 6 19.2 1.8 12 Z M12 8.2 a3.8 3.8 0 1 0 0.01 0 Z',
    wing: 'M12 6.5 C9 1 1.6 3 2.8 9.2 C3.6 13.2 8 13.4 11 11.2 V19.5 H13 V11.2 C16 13.4 20.4 13.2 21.2 9.2 C22.4 3 15 1 12 6.5 Z',
    hood: 'M12 1.8 C6.4 1.8 4.4 6.6 4.4 11.2 C4.4 13.6 5 15.4 5.6 16.6 C3.6 17.6 2.4 19.6 2.2 22.2 H21.8 C21.6 19.6 20.4 17.6 18.4 16.6 C19 15.4 19.6 13.6 19.6 11.2 C19.6 6.6 17.6 1.8 12 1.8 Z M12 6.4 C15 6.4 16.4 8.8 16.4 11.6 C16.4 14.4 14.6 16.6 12 16.6 C9.4 16.6 7.6 14.4 7.6 11.6 C7.6 8.8 9 6.4 12 6.4 Z',
    helm: 'M12 2 C7.2 2 4.6 5.6 4.6 10 V18.4 L8.6 21.6 H15.4 L19.4 18.4 V10 C19.4 5.6 16.8 2 12 2 Z M6.8 10.4 H17.2 V12.6 H13.1 V18.6 H10.9 V12.6 H6.8 Z',
    hat: 'M12 1.2 L16.2 13.4 C19.2 13.9 21.6 14.9 22.6 16.2 C20.6 18.2 16.6 19.4 12 19.4 C7.4 19.4 3.4 18.2 1.4 16.2 C2.4 14.9 4.8 13.9 7.8 13.4 Z M8.6 14.9 C10.8 15.5 13.2 15.5 15.4 14.9 L15 13.6 C13 14.1 11 14.1 9 13.6 Z',
    paw: 'M12 11.4 C15.4 11.4 18 14.4 18 17.4 C18 19.8 15.6 20.4 12 20.4 C8.4 20.4 6 19.8 6 17.4 C6 14.4 8.6 11.4 12 11.4 Z M5.2 8.2 a2.2 2.6 0 1 0 0.01 0 Z M9.4 3.6 a2.2 2.8 0 1 0 0.01 0 Z M14.6 3.6 a2.2 2.8 0 1 0 0.01 0 Z M18.8 8.2 a2.2 2.6 0 1 0 0.01 0 Z',
  };

  /**
   * How much of the ground's texture is drawn, by how large a cell is on screen: below `plainFrom` pixels a
   * cell is one flat colour (a whole large board is in view and a frame must stay cheap), from `fullFrom` it
   * has its full texture, and between them its tone varies without the texture's lines.
   */
  const DETAIL_BANDS = { plainFrom: 9, fullFrom: 22 };

  /**
   * How a ping is drawn over its life, in milliseconds and cells: rings leave the point one after another and
   * fade as they grow, and the whole ping fades out over its last part.
   */
  const PING = { lifeMs: 3200, ringEveryMs: 620, ringLifeMs: 1500, rings: 3, radius: 1.5, fadeFromShare: 0.7, pullRadius: 2.2 };

  /** Darkness is stored a byte a cell: 255 is black, 0 is fully lit. */
  const FULL_DARKNESS = 255;
  const HALF_CELL = 0.5;

  /**
   * The brightness of a cell: 1 when no light map was given, 0 outside the board.
   * @param {{w: number, h: number}} board
   * @param {ArrayLike<number>|null|undefined} light  one brightness a cell, index y * board.w + x
   * @param {number} x
   * @param {number} y
   * @returns {number} 0 to 1
   */
  const lightAt = (board, light, x, y) => {
    if (x < 0 || y < 0 || x >= board.w || y >= board.h) return 0;
    if (!light) return 1;
    const level = Number(light[y * board.w + x]);
    return level > 0 ? Math.min(1, level) : 0;
  };

  /**
   * May anything of this cell be drawn? Only when it has light and the board holds terrain for it.
   * @param {{w: number, h: number, get: function(number, number): *}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {number} x
   * @param {number} y
   * @returns {boolean}
   */
  const isSeen = (board, light, x, y) => lightAt(board, light, x, y) > 0 && !!board.get(x, y);

  /**
   * The look of a terrain: its own row, or for an id with none, the look of what it does: something that stops
   * both a step and a line of sight is drawn as wall, something slow to cross as rough ground, anything else as floor.
   * @param {{id?: string, blocksSight?: boolean, blocksMove?: boolean, moveCost?: number}} terrain
   * @param {Object<string, TerrainLook>} [looks]  default TERRAIN_LOOKS
   * @returns {{id: string, look: TerrainLook}}
   */
  const lookOf = (terrain, looks = TERRAIN_LOOKS) => {
    if (terrain.id && looks[terrain.id]) return { id: terrain.id, look: looks[terrain.id] };
    const standIn = terrain.blocksSight && terrain.blocksMove ? 'wall' : terrain.moveCost > 1 ? 'rough' : 'floor';
    return { id: standIn, look: looks[standIn] || TERRAIN_LOOKS[standIn] };
  };
  /**
   * The lights that the ground itself gives: one pool for each seen cell whose look has a `glow` (a brazier,
   * a torch, a campfire). A board draws them beside the glows it is handed.
   * @param {{w: number, h: number, get: function(number, number): *, tiling?: (string|Object)}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {Object<string, TerrainLook>} [looks]
   * @returns {Array<{id: string, x: number, y: number, radius: number, colour: (string|undefined), flicker: boolean}>}
   * @complexity O(cells of the board): call it when the board, the light or the looks change, not every frame
   */
  const lookGlows = (board, light, looks = TERRAIN_LOOKS) => {
    const tiling = Kit.boardCamera.tilingOf(board);
    const glows = [];
    for (let y = 0; y < board.h; y++) {
      for (let x = 0; x < board.w; x++) {
        if (!isSeen(board, light, x, y)) continue;
        const glow = lookOf(board.get(x, y), looks).look.glow;
        if (glow) glows.push({ id: 'ground-' + x + '-' + y, ...Kit.boardGeometry.centreOf({ x, y }, tiling), radius: glow.radius, colour: glow.colour, flicker: glow.flicker === true });
      }
    }
    return glows;
  };


  /** The whole board as a range. @param {{w: number, h: number}} board @returns {CellRange} */
  const wholeRange = (board) => ({ x0: 0, y0: 0, x1: board.w, y1: board.h });

  /**
   * How much texture to draw at a zoom. @param {number} pixelsPerCell @returns {'flat'|'plain'|'full'}
   */
  const detailFor = (pixelsPerCell) => (pixelsPerCell < DETAIL_BANDS.plainFrom ? 'flat' : pixelsPerCell < DETAIL_BANDS.fullFrom ? 'plain' : 'full');

  /**
   * The ground of a range of cells as runs of one look each, so a painter sets a colour once per look. Cells
   * that are not seen are in no run.
   * @param {{w: number, h: number, get: function(number, number): *}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {CellRange} [range]                       default: the whole board
   * @param {Object<string, TerrainLook>} [looks]     default TERRAIN_LOOKS
   * @returns {GroundRun[]}
   * @complexity O(cells of the range) time and space. Hot path (once per redraw, 16,384 cells on the largest
   *   board), so it is an index loop that makes one object per look, not one per cell.
   */
  const ground = (board, light, range = wholeRange(board), looks = TERRAIN_LOOKS) => {
    const runs = new Map();
    for (let y = range.y0; y < range.y1; y++) {
      for (let x = range.x0; x < range.x1; x++) {
        if (!isSeen(board, light, x, y)) continue;
        const { id, look } = lookOf(board.get(x, y), looks);
        const run = runs.get(id) || { lookId: id, look, cells: [] };
        if (!run.cells.length) runs.set(id, run);
        run.cells.push(x, y);
      }
    }
    return [...runs.values()];
  };

  /** What a boundary row is drawn as. */
  const wallKindOf = (row) => {
    if (row.isDoor) return row.blocksMove === true || row.blocksSight === true ? 'door' : 'door-open';
    if (row.blocksSight === true && row.blocksMove === true) return 'wall';
    return row.blocksMove === true ? 'low' : 'veil';
  };

  /**
   * The walls and doors on the sides of hexagons, as segments: each edge row stands on one side of its cell, named
   * as Kit.edges names the sides of the board's tiling, and is the segment that side shares with the cell across it.
   * @param {{w: number, h: number, get: function(number, number): *}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {CellRange} range
   * @param {Object} tiling  a Kit.tiling with six sides, from Kit.boardCamera.tilingOf
   * @param {Array<Object>} rows  the board's edge rows
   * @returns {WallSegment[]}
   * @complexity O(edge rows)
   */
  const hexWalls = (board, light, range, tiling, rows) => {
    const isInRange = (cell) => cell.x >= range.x0 - 1 && cell.y >= range.y0 - 1 && cell.x <= range.x1 && cell.y <= range.y1;
    return rows
      .filter((row) => {
        const across = Kit.edges.cellAcross(row, row.side, tiling.id);
        return isInRange(row) && (isSeen(board, light, row.x, row.y) || isSeen(board, light, across.x, across.y));
      })
      .map((row) => {
        const segment = Kit.boardGeometry.sideSegment(row, row.side, tiling);
        return { ...segment, kind: wallKindOf(row) };
      });
  };

  /**
   * The walls and doors on cell boundaries, as segments. A boundary is drawn only when a cell beside it is
   * seen, so a wall deep in the dark is in no list. On hexagons a segment is a side of a hexagon, so it may slant.
   * @param {{w: number, h: number, get: function(number, number): *, tiling?: (string|Object), edges?: {rows: Array<Object>}|null}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {CellRange} [range]  default: the whole board; a boundary on the rim of the range is included
   * @returns {WallSegment[]}
   * @complexity O(edge rows) time, O(rows drawn) space
   */
  const walls = (board, light, range = wholeRange(board)) => {
    const rows = board.edges ? board.edges.rows : [];
    const tiling = Kit.boardCamera.tilingOf(board);
    if (!Kit.boardCamera.isSquareGrid(tiling)) return hexWalls(board, light, range, tiling, rows);
    const isInRange = (row) => row.x >= range.x0 - 1 && row.y >= range.y0 - 1 && row.x <= range.x1 && row.y <= range.y1;
    // An edge row is the north or the west side of its cell: the cell across it is the one above or to the left.
    const isBesideSeen = (row) => isSeen(board, light, row.x, row.y) || (row.side === 'north' ? isSeen(board, light, row.x, row.y - 1) : isSeen(board, light, row.x - 1, row.y));
    return rows.filter((row) => isInRange(row) && isBesideSeen(row)).map((row) => ({ x0: row.x, y0: row.y, x1: row.side === 'north' ? row.x + 1 : row.x, y1: row.side === 'north' ? row.y : row.y + 1, kind: wallKindOf(row) }));
  };

  /**
   * How much of the light of some pools reaches each cell of a map: 0 where none does, 1 at a pool's middle,
   * falling off evenly to its rim. Each pool stamps only the cells inside its own radius.
   * @param {Array<{x: number, y: number, radius: number}>} glows  pools, in cells
   * @param {number} x0       column of the map's first cell
   * @param {number} y0       row of the map's first cell
   * @param {number} columns
   * @param {number} rows
   * @param {Object} [tiling]  a Kit.tiling: where a cell's middle is; default squares
   * @returns {Float32Array} one share a cell, row by row
   * @complexity O(cells of the map + the cells inside each pool)
   */
  const poolLight = (glows, x0, y0, columns, rows, tiling) => {
    const lit = new Float32Array(Math.max(0, columns * rows));
    glows.forEach((glow) => {
      // A pool reaches this many cells either way along a column or row; on hexagons one more, for the half-cell shift of every second row or column.
      const reach = Math.ceil(glow.radius) + (tiling && !Kit.boardCamera.isSquareGrid(tiling) ? 1 : 0);
      const inCell = Kit.boardGeometry.cellAt(glow, tiling);
      const firstColumn = Math.max(0, inCell.x - reach - x0), lastColumn = Math.min(columns - 1, inCell.x + reach - x0);
      const firstRow = Math.max(0, inCell.y - reach - y0), lastRow = Math.min(rows - 1, inCell.y + reach - y0);
      for (let row = firstRow; row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
          const middle = Kit.boardGeometry.centreOf({ x: x0 + column, y: y0 + row }, tiling);
          const away = Math.hypot(middle.x - glow.x, middle.y - glow.y);
          const share = 1 - away / glow.radius;
          if (share > lit[row * columns + column]) lit[row * columns + column] = share;
        }
      }
    });
    return lit;
  };

  /**
   * @typedef {Object} DarknessMap   darkness over a range of cells, with a rim of one cell all round, so a painter
   *                                 that softens the map has the neighbours of every cell in view
   * @property {number} x0           column of the first byte's cell
   * @property {number} y0           row of the first byte's cell
   * @property {number} columns
   * @property {number} rows
   * @property {Uint8ClampedArray} darkness  a byte a cell, row by row: 0 clear, 255 black
   * @property {boolean} isClear     true when no byte holds any darkness
   */
  /**
   * A darkness map over a range, from a rule that gives each cell's darkness.
   * @param {CellRange} range
   * @param {function(number, number, number): number} darkAt  (x, y, index into the map) -> darkness 0..1
   * @returns {DarknessMap}
   * @complexity O(cells of the range) time and space; index loops, as it runs once per redraw
   */
  const darknessOver = (range, darkAt) => {
    const x0 = range.x0 - 1, y0 = range.y0 - 1, columns = range.x1 - range.x0 + 2, rows = range.y1 - range.y0 + 2;
    const darkness = new Uint8ClampedArray(Math.max(0, columns * rows));
    let isClear = true;
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const index = row * columns + column;
        darkness[index] = Math.round(darkAt(x0 + column, y0 + row, index) * FULL_DARKNESS);
        if (darkness[index] > 0) isClear = false;
      }
    }
    return { x0, y0, columns, rows, darkness, isClear };
  };

  /** The smoothstep ease: 0 to 1 with no kink at either end, so what it shapes has no visible rim. @param {number} share 0 to 1 @returns {number} */
  const smoothstep = (share) => share * share * (3 - 2 * share);

  /**
   * The fog over a range of cells: how dark each is drawn. A cell that is not seen is fully dark. A scene lit by
   * its own lights is darker away from them: `shade.ambient` is the brightness of ground no pool reaches, and
   * each pool of `shade.glows` lifts the dark around it.
   * @param {{w: number, h: number, get: function(number, number): *}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {CellRange} [range]  default: the whole board
   * @param {{ambient?: number, glows?: Array<{x: number, y: number, radius: number}>}} [shade]  default: full daylight
   * @returns {DarknessMap}
   * @complexity O(cells of the range + cells inside each pool) time and space
   */
  const fog = (board, light, range = wholeRange(board), shade = {}) => {
    const gloom = 1 - Kit.math.clamp(shade.ambient === undefined ? 1 : shade.ambient);
    const lit = gloom > 0 ? poolLight(shade.glows || [], range.x0 - 1, range.y0 - 1, range.x1 - range.x0 + 2, range.y1 - range.y0 + 2, Kit.boardCamera.tilingOf(board)) : null;
    return darknessOver(range, (x, y, index) => {
      const shown = isSeen(board, light, x, y) ? lightAt(board, light, x, y) : 0;
      // Light eases in towards a pool's middle (smoothstep), so its rim has no visible ring.
      const reached = lit ? smoothstep(lit[index]) : 1;
      return 1 - shown * (1 - gloom * (1 - reached));
    });
  };

  /**
   * The veil over a range of cells: black over every cell the viewer has not seen and nothing over the rest.
   * It is laid over drawings, which the dark between lights does not dim but unseen ground must still cut.
   * @param {{w: number, h: number, get: function(number, number): *}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {CellRange} [range]  default: the whole board
   * @returns {DarknessMap}
   * @complexity O(cells of the range) time and space
   */
  const veil = (board, light, range = wholeRange(board)) => darknessOver(range, (x, y) => (isSeen(board, light, x, y) ? 0 : 1));



  /**
   * The darkness map of a set of cells: every cell of the set at one strength and every other cell clear. Drawn scaled up with smoothing
   * (as the fog is), its edge is soft; it has no outline. What a game master's veil is made of.
   * @param {Cell[]} cells
   * @param {CellRange} range  the cells in view
   * @param {number} strength  0 to 1: how dark the veiled cells are
   * @returns {DarknessMap}
   * @complexity O(cells of the range) time and space, once the set has been seen; the first time for an array also O(cells of the set). Never change `cells` in place: a changed set is a new array
   */
  const cellsShade = (cells, range, strength) => {
    const held = keysOf(cells);
    return darknessOver(range, (x, y) => (held.has(x + ',' + y) ? strength : 0));
  };
  /** The keys ('x,y') of each array of cells a shade was asked for, kept for as long as the caller keeps the array: a pan asks again for every strip it uncovers. @type {WeakMap<Array<Cell>, Set<string>>} */
  const cellKeys = new WeakMap();
  /** The set of keys of an array of cells, made once for the array. @param {Cell[]} cells @returns {Set<string>} */
  const keysOf = (cells) => {
    if (!cellKeys.has(cells)) cellKeys.set(cells, new Set(cells.map((cell) => cell.x + ',' + cell.y)));
    return cellKeys.get(cells);
  };

  /**
   * The rim of a set of cells: each side of a cell that faces a cell outside the set, as a segment.
   * @param {Cell[]} cells
   * @param {Object} [tiling]  a Kit.tiling; on hexagons each side is a slanted segment
   * @returns {Array<{x0: number, y0: number, x1: number, y1: number}>}
   * @complexity O(cells) time and space
   */
  const rimOf = (cells, tiling) => {
    if (tiling && !Kit.boardCamera.isSquareGrid(tiling)) return Kit.boardGeometry.rimSegments(cells, tiling);
    const held = new Set(cells.map((cell) => cell.x + ',' + cell.y));
    const sides = [
      { stepX: 0, stepY: -1, of: (cell) => ({ x0: cell.x, y0: cell.y, x1: cell.x + 1, y1: cell.y }) },
      { stepX: 0, stepY: 1, of: (cell) => ({ x0: cell.x, y0: cell.y + 1, x1: cell.x + 1, y1: cell.y + 1 }) },
      { stepX: -1, stepY: 0, of: (cell) => ({ x0: cell.x, y0: cell.y, x1: cell.x, y1: cell.y + 1 }) },
      { stepX: 1, stepY: 0, of: (cell) => ({ x0: cell.x + 1, y0: cell.y, x1: cell.x + 1, y1: cell.y + 1 }) },
    ];
    return cells.flatMap((cell) => sides.filter((side) => !held.has(cell.x + side.stepX + ',' + (cell.y + side.stepY))).map((side) => side.of(cell)));
  };

  /**
   * The seen cells of a range as runs along each row: what the overlay layer is clipped to, so that nothing
   * laid over the ground (an aura, an area's outline, a reach a page should not have handed in) is painted on a
   * cell the viewer has not seen, not even in the soft edge of the fog.
   * @param {{w: number, h: number, get: function(number, number): *}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {CellRange} [range]  default: the whole board
   * @returns {number[]} three numbers a run: the row, the first column and the column after the last
   * @complexity O(cells of the range) time, O(runs) space: one run a row on a board with no fog
   */
  const seenRuns = (board, light, range = wholeRange(board)) => {
    const runs = [];
    for (let y = range.y0; y < range.y1; y++) {
      let start = -1;
      for (let x = range.x0; x <= range.x1; x++) {
        const isIn = x < range.x1 && isSeen(board, light, x, y);
        if (isIn && start < 0) start = x;
        if (!isIn && start >= 0) {
          runs.push(y, start, x);
          start = -1;
        }
      }
    }
    return runs;
  };

  /**
   * The grid's lines over the cells in view, split into the ordinary ones and the heavier one every so many
   * cells. Which lines are heavier is Kit.tiling.heavierLines over the whole board (counted from its first column
   * and first row, its edges left out), so they stay on the same boundaries as the view moves and agree with
   * every other view of a grid.
   * @param {{x0: number, y0: number, x1: number, y1: number}} range   the boundaries in view, whole numbers, both ends in
   * @param {number} [majorEvery=0]   cells between heavier lines; 0 for none
   * @param {{w: number, h: number}} [size]   the board's size in cells; needed when majorEvery is more than 0
   * @returns {{minor: {xs: number[], ys: number[]}, major: {xs: number[], ys: number[]}}} each boundary once, in order
   * @throws when majorEvery is not a whole number, 0 or more, or is asked for with no board size
   * @complexity O(columns + rows in view + the board's heavier lines)
   * @example Kit.boardPicture.gridLines({ x0: 0, y0: 0, x1: 10, y1: 4 }, 5, { w: 10, h: 4 }).major // { xs: [5], ys: [] }
   */
  const gridLines = (range, majorEvery = 0, size) => {
    if (!Number.isInteger(majorEvery) || majorEvery < 0) throw new Error('Kit.boardPicture.gridLines: majorEvery is ' + majorEvery + '; fix: pass a whole number of cells, or 0 for no heavier line');
    if (majorEvery > 0 && !size) throw new Error('Kit.boardPicture.gridLines: a heavier line every ' + majorEvery + ' cells was asked for with no board size; fix: pass { w, h } as the third value');
    const heavierColumns = new Set(majorEvery > 0 ? Kit.tiling.heavierLines(size.w, majorEvery) : []);
    const heavierRows = new Set(majorEvery > 0 ? Kit.tiling.heavierLines(size.h, majorEvery) : []);
    const linesBetween = (first, last) => Array.from({ length: Math.max(0, last - first + 1) }, (_unused, index) => first + index);
    const columns = linesBetween(range.x0, range.x1);
    const rows = linesBetween(range.y0, range.y1);
    return {
      minor: { xs: columns.filter((line) => !heavierColumns.has(line)), ys: rows.filter((line) => !heavierRows.has(line)) },
      major: { xs: columns.filter((line) => heavierColumns.has(line)), ys: rows.filter((line) => heavierRows.has(line)) },
    };
  };

  /**
   * The grid's lines over the hexagons in view: every side of every cell in the range, each shared side once, as
   * segments. Hexagons have no rows and columns of straight lines to draw instead, and no heavier line every so
   * many cells (that is a way of counting squares).
   * @param {CellRange} range  the cells in view
   * @param {Object} tiling  a Kit.tiling
   * @returns {Array<{x0: number, y0: number, x1: number, y1: number}>}
   * @complexity O(cells of the range) time and space
   * @example Kit.boardPicture.gridEdges({ x0: 0, y0: 0, x1: 2, y1: 1 }, Kit.tiling.of('hex-pointy')).length // 11: two hexagons share one side
   */
  const gridEdges = (range, tiling) => {
    const seen = new Set();
    const edges = [];
    for (let y = range.y0; y < range.y1; y++) {
      for (let x = range.x0; x < range.x1; x++) {
        const corners = tiling.corners({ x, y });
        corners.forEach((from, index) => {
          const to = corners[(index + 1) % corners.length];
          const key = [from.x + ',' + from.y, to.x + ',' + to.y].sort().join('|');
          if (seen.has(key)) return;
          seen.add(key);
          edges.push({ x0: from.x, y0: from.y, x1: to.x, y1: to.y });
        });
      }
    }
    return edges;
  };

  /**
   * A darkness map re-sampled for hexagons: a grid of texels laid over the map's whole box in board units, each
   * taking the darkness of the hexagon its middle lies in. Drawn scaled up with smoothing, the texels' steps become
   * soft edges that follow the hexagons' sides. Hexagons do not lie in rows of whole cells, so the one-pixel-a-cell
   * map of squares cannot be drawn directly.
   * @param {{x0: number, y0: number, columns: number, rows: number, darkness: Uint8ClampedArray}} map  from fog or veil
   * @param {Object} tiling  a Kit.tiling with six sides
   * @param {number} texelsPerCell  texels along one cell's length; fewer when the whole would pass mostTexels
   * @param {number} mostTexels  the most texels in all: bounds the memory and the time of one frame
   * @returns {{x0: number, y0: number, width: number, height: number, columns: number, rows: number, darkness: Uint8ClampedArray}}
   *   the box in board units, the texel grid, and one darkness (0 to 255) a texel, row by row
   * @complexity O(texels), at most mostTexels
   */
  const shadeTexels = (map, tiling, texelsPerCell, mostTexels) => {
    const box = Kit.boardCamera.boxOfRange(tiling, { x0: map.x0, y0: map.y0, x1: map.x0 + map.columns, y1: map.y0 + map.rows });
    const width = box.x1 - box.x0, height = box.y1 - box.y0;
    const wanted = Math.max(1, texelsPerCell);
    const affordable = Math.sqrt(mostTexels / Math.max(width * height, 1));
    const perCell = Math.min(wanted, affordable);
    const columns = Math.max(1, Math.ceil(width * perCell)), rows = Math.max(1, Math.ceil(height * perCell));
    const darkness = new Uint8ClampedArray(columns * rows);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const over = tiling.cellAt({ x: box.x0 + ((column + HALF_CELL) * width) / columns, y: box.y0 + ((row + HALF_CELL) * height) / rows });
        // A texel past the map's cells takes the nearest cell's darkness, so the rim of the box is not a seam.
        const cellColumn = Kit.math.clamp(over.x - map.x0, 0, map.columns - 1), cellRow = Kit.math.clamp(over.y - map.y0, 0, map.rows - 1);
        darkness[row * columns + column] = map.darkness[cellRow * map.columns + cellColumn];
      }
    }
    return { x0: box.x0, y0: box.y0, width, height, columns, rows, darkness };
  };


  /** What softShade does when its options say nothing: the blur and the ground edge in cells, the outline and the whole light as shares of the blurred ground. */
  const SOFT_SHADE = { smoothCells: 0.5, outlineAt: 0.55, fullAt: 1, groundEdgeCells: 0.25, walls: [], wallFootCells: 0.1 };

  /** Half a texel: from the middle of a texel to the side it shares with its neighbour. */
  const HALF_TEXEL = 0.5;
  /** How far round a texel softShade looks for the most the blurred ground reaches, in cells. */
  const PEAK_REACH_CELLS = 0.5;
  /** The share of that peak at which the light is whole in a thin gap, so a gap one cell wide is as lit as wide ground. */
  const MOST_OF_PEAK = 0.97;
  /** The least the blurred ground must rise from the outline to the whole light, as a share: a gap that never rises this far is lit by what it does reach, never by a step. */
  const LEAST_RISE = 0.05;
  /** The outline of ground too small to reach `outlineAt` is this share of the most its blur reaches (80%: wide ground peaks at 1, so its outline is untouched, and a lone cell's contour stays close to its own side). */
  const OUTLINE_MOST_OF_PEAK = 0.8;
  /** A weight under this is no seen texels at all in reach (a blur of the seen light has nothing to average). */
  const MOST_NOTHING = 1e-6;
  /**
   * The radius, in texels, of the box that makes a blur of this standard deviation when run twice (two boxes make a triangle of weights, near enough a bell).
   * Two boxes of radius r have variance 2r(r + 1) / 3.
   * @param {number} deviationTexels
   * @returns {number} a whole number of texels, 0 for no blur
   */
  const blurRadiusOf = (deviationTexels) => (deviationTexels <= 0 ? 0 : Math.max(1, Math.round((Math.sqrt(1 + 6 * deviationTexels * deviationTexels) - 1) / 2)));
  /** The weights of two box blurs of this radius run one after the other: a triangle, summing to 1, 4 x radius + 1 long. @param {number} radius @returns {Float32Array} */
  const triangleKernel = (radius) => {
    const boxWidth = 2 * radius + 1;
    return Float32Array.from({ length: 2 * boxWidth - 1 }, (_unused, index) => (boxWidth - Math.abs(index - (boxWidth - 1))) / (boxWidth * boxWidth));
  };
  /**
   * The highest value within a square reach of each texel: a grid of numbers with a running maximum along its rows and then its columns.
   * @param {ArrayLike<number>} values  row by row
   * @param {number} columns
   * @param {number} rows
   * @param {number} reach  texels each way
   * @returns {Float32Array} a new grid
   * @complexity O(texels x reach), two passes
   */
  const highestNear = (values, columns, rows, reach) => {
    const along = new Float32Array(values.length);
    const result = new Float32Array(values.length);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        let highest = 0;
        for (let step = -reach; step <= reach; step++) highest = Math.max(highest, values[row * columns + Math.min(columns - 1, Math.max(0, column + step))]);
        along[row * columns + column] = highest;
      }
    }
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        let highest = 0;
        for (let step = -reach; step <= reach; step++) highest = Math.max(highest, along[Math.min(rows - 1, Math.max(0, row + step)) * columns + column]);
        result[row * columns + column] = highest;
      }
    }
    return result;
  };
  /**
   * A grid of numbers blurred by a kernel along its rows and then its columns; a grid's edge repeats its last texel.
   * @param {ArrayLike<number>} values  row by row
   * @param {number} columns
   * @param {number} rows
   * @param {Float32Array} kernel  odd length, centred, from triangleKernel
   * @returns {Float32Array} a new grid
   * @complexity O(texels x kernel length), two passes; index loops, as it runs per fog made
   */
  const blurred = (values, columns, rows, kernel) => {
    const reach = (kernel.length - 1) / 2;
    const along = new Float32Array(values.length);
    const result = new Float32Array(values.length);
    // Along a row (stride 1), then down a column (stride `columns`). Away from the grid's edge a tap needs no clamp, which is nearly every texel, so that case has no per-tap test.
    const pass = (from, to, lineCount, lineLength, lineStep, stride) => {
      for (let line = 0; line < lineCount; line++) {
        const first = line * lineStep;
        for (let position = 0; position < lineLength; position++) {
          let total = 0;
          if (position >= reach && position < lineLength - reach) {
            for (let step = -reach; step <= reach; step++) total += kernel[step + reach] * from[first + (position + step) * stride];
          } else {
            for (let step = -reach; step <= reach; step++) total += kernel[step + reach] * from[first + Math.min(lineLength - 1, Math.max(0, position + step)) * stride];
          }
          to[first + position * stride] = total;
        }
      }
    };
    pass(values, along, rows, columns, columns, 1);
    pass(along, result, columns, rows, 1, columns);
    return result;
  };
  /**
   * The distance, in texels, from each texel to the nearest solid one (0 for a solid one): two passes of the 3-4 chamfer, which is within
   * 8 percent of the straight distance. A grid with nothing solid is all far.
   * @param {Uint8Array} isSolid  1 for solid, row by row
   * @param {number} columns
   * @param {number} rows
   * @returns {Float32Array}
   * @complexity O(texels), two passes
   */
  const distanceToSolid = (isSolid, columns, rows) => {
    const far = columns + rows;
    const distance = new Float32Array(isSolid.length);
    for (let index = 0; index < isSolid.length; index++) distance[index] = isSolid[index] ? 0 : far;
    const look = (column, row, cost, best) => (column < 0 || column >= columns || row < 0 || row >= rows ? best : Math.min(best, distance[row * columns + column] + cost));
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        let best = distance[row * columns + column];
        best = look(column - 1, row, 1, best);
        best = look(column - 1, row - 1, Math.SQRT2, best);
        best = look(column, row - 1, 1, best);
        best = look(column + 1, row - 1, Math.SQRT2, best);
        distance[row * columns + column] = best;
      }
    }
    for (let row = rows - 1; row >= 0; row--) {
      for (let column = columns - 1; column >= 0; column--) {
        let best = distance[row * columns + column];
        best = look(column + 1, row, 1, best);
        best = look(column + 1, row + 1, Math.SQRT2, best);
        best = look(column, row + 1, 1, best);
        best = look(column - 1, row + 1, Math.SQRT2, best);
        distance[row * columns + column] = best;
      }
    }
    return distance;
  };

  /**
   * The texel nearest a board point, as an index into a texel grid; -1 when the point is off the grid.
   * @param {{x0: number, y0: number, width: number, height: number, columns: number, rows: number}} texels
   * @param {{x: number, y: number}} point  board space
   * @returns {number}
   */
  const texelIndexAt = (texels, point) => {
    const column = Math.floor(((point.x - texels.x0) / texels.width) * texels.columns), row = Math.floor(((point.y - texels.y0) / texels.height) * texels.rows);
    return column < 0 || row < 0 || column >= texels.columns || row >= texels.rows ? -1 : row * texels.columns + column;
  };
  /** How far from a wall's middle softShade looks, on each side, for the seen ground it stands on: this share of the wall's length, a cell's side (half: a cell's middle on squares, inside the cell on hexagons), and never past this share of a cell for a longer segment. */
  const WALL_SIDE_LOOK = 0.5;
  /**
   * The fully dark texels near seen walls that softShade takes as seen ground running on past each wall, and the light each is given: the
   * light of the seen side, read from the fog at the cell beside the wall's middle. A wall with both sides seen, or neither side lit, adds nothing.
   * @param {{x0: number, y0: number, width: number, height: number, columns: number, rows: number, darkness: Uint8ClampedArray}} texels
   * @param {WallSegment[]} seenWalls  board space
   * @param {{footCells: number, reachCells: number}} reach  how far past a wall's line the foot runs (lit in the end) and the ground the blurs read (dark in the end), in cells
   * @returns {{light: Float32Array, isFoot: Uint8Array}|null} per texel: the light taken (0: none) and 1 on a wall's foot; null when no wall adds any
   * @complexity O(walls + texels in the box round each wall's reach)
   */
  const groundPastWalls = (texels, seenWalls, reach) => {
    const { columns, rows, darkness } = texels;
    const texelsPerCell = columns / texels.width;
    const light = new Float32Array(darkness.length);
    const isFoot = new Uint8Array(darkness.length);
    let isAny = false;
    seenWalls.forEach((wall) => {
      const alongX = wall.x1 - wall.x0, alongY = wall.y1 - wall.y0, length = Math.hypot(alongX, alongY);
      if (!(length > 0)) return;
      const unitX = alongX / length, unitY = alongY / length, normalX = -unitY, normalY = unitX;
      const middle = { x: wall.x0 + alongX / 2, y: wall.y0 + alongY / 2 }, look = Math.min(length, 1) * WALL_SIDE_LOOK;
      const darknessBeside = (sign) => {
        const index = texelIndexAt(texels, { x: middle.x + sign * normalX * look, y: middle.y + sign * normalY * look });
        return index < 0 ? FULL_DARKNESS : darkness[index];
      };
      const onPlus = darknessBeside(1), onMinus = darknessBeside(-1);
      // Only a wall with seen, lit ground on exactly one side has a dark side for the fog to end behind.
      if ((onPlus < FULL_DARKNESS) === (onMinus < FULL_DARKNESS)) return;
      const towardsDark = onPlus < FULL_DARKNESS ? -1 : 1;
      const seenLight = 1 - Math.min(onPlus, onMinus) / FULL_DARKNESS;
      // The texels in the box round the wall and its reach on both sides, then each tested against the strip it stands in.
      const pad = reach.reachCells;
      const firstColumn = Math.max(0, Math.floor((Math.min(wall.x0, wall.x1) - pad - texels.x0) * texelsPerCell));
      const lastColumn = Math.min(columns - 1, Math.ceil((Math.max(wall.x0, wall.x1) + pad - texels.x0) * texelsPerCell));
      const firstRow = Math.max(0, Math.floor((Math.min(wall.y0, wall.y1) - pad - texels.y0) * texelsPerCell));
      const lastRow = Math.min(rows - 1, Math.ceil((Math.max(wall.y0, wall.y1) + pad - texels.y0) * texelsPerCell));
      for (let row = firstRow; row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
          const index = row * columns + column;
          if (darkness[index] < FULL_DARKNESS) continue;
          const offsetX = texels.x0 + (column + HALF_TEXEL) / texelsPerCell - wall.x0, offsetY = texels.y0 + (row + HALF_TEXEL) / texelsPerCell - wall.y0;
          const along = offsetX * unitX + offsetY * unitY;
          const intoDark = towardsDark * (offsetX * normalX + offsetY * normalY);
          // Along the wall it reaches only a foot past each end: further, the ground taken would close a doorway beside the wall's end.
          if (along < -reach.footCells || along > length + reach.footCells || intoDark < -reach.footCells || intoDark > reach.reachCells) continue;
          light[index] = Math.max(light[index], seenLight);
          if (Math.abs(intoDark) <= reach.footCells) isFoot[index] = 1;
          isAny = true;
        }
      }
    });
    return isAny ? { light, isFoot } : null;
  };

  /**
   * A fog (a darkness map sampled to texels, see shadeTexels) with its edge made smooth. The fog of a viewer is dark over every cell they
   * have not seen, and the ground of a cell not seen is not drawn at all, so the seen ground ends along the cells' own sides. Drawn
   * as it comes, that edge is a staircase of squares however soft it is made. Here the outline is the outline of a blurred picture of
   * the seen ground (a diagonal of steps becomes a line, a corner is rounded), and the light comes in from nothing at that outline.
   *
   * What is kept: a texel that was fully dark stays fully dark (the ground of an unseen cell is never lit), but for the foot of a seen
   * wall; a seen texel keeps the light its cells gave it, blurred only among seen texels so the edge does not dim it twice; no light lies
   * on ground at the very side of a cell that is not seen, where the ground stops, whatever the blur says; a gap one cell wide stays a gap.
   *
   * A seen wall (one of `options.walls`, which Kit.boardPicture.walls gives: only walls beside a seen cell) ends the fog inside it, not at
   * its near edge: the seen ground is taken to run on past the wall, so it is whole right up to the wall line, and the strip of the wall's
   * foot on the far side (`wallFootCells`, and never less than one texel) is lit as the seen side is. Past that strip the ground stays
   * fully dark. A wall with neither side seen and lit (both fully dark) lights nothing, so a wall in the dark stays hidden.
   *
   * @param {{x0: number, y0: number, columns: number, rows: number, width: number, height: number, darkness: Uint8ClampedArray}} texels  from shadeTexels; not changed
   * @param {Object} [options]
   * @param {number} [options.smoothCells=0.5]   the blur that rounds the outline and evens out the light levels, in cells (about its standard deviation); 0 for none
   * @param {number} [options.outlineAt=0.55]    how much of the blurred seen ground there must be for light to begin: 0.5 puts the outline where a straight edge of cells is; a little more keeps the first sliver of ground at an edge dark
   * @param {number} [options.fullAt=1]          how much of it there must be for the light to be whole (in a gap too thin to reach this, what it does reach); the nearer this is to outlineAt, the harder the edge
   * @param {number} [options.groundEdgeCells=0.25]  how far from a cell that is not seen the light takes to come in, in cells: the ground ends there, and a light there would show it end
   * @param {WallSegment[]} [options.walls=[]]    the walls and doors the viewer sees, in board space (Kit.boardPicture.walls): the fog ends behind each
   * @param {number} [options.wallFootCells=0.1]  how far past a seen wall's line the light runs, in cells: about half the drawn foot of a wall, so the edge of the fog lies under the wall
   * @returns {{x0: number, y0: number, columns: number, rows: number, width: number, height: number, darkness: Uint8ClampedArray}} the same grid with the new darkness (and the other fields of `texels`)
   * @throws when smoothCells is below 0, outlineAt is not between 0 and fullAt, fullAt is over 1, groundEdgeCells is not above 0, or wallFootCells is below 0
   * @complexity O(texels x blur width + texels near each wall), blur width about 4 x the blur's radius in texels; a handful of passes over the texels and no allocation per texel
   * @example Kit.boardPicture.softShade(Kit.boardPicture.shadeTexels(Kit.boardPicture.fog(board, light), Kit.tiling.of('square'), 4, 120000)) // the fog of `light`, smooth at its edge
   */
  const softShade = (texels, options = {}) => {
    const { smoothCells, outlineAt, fullAt, groundEdgeCells, walls: seenWalls, wallFootCells } = { ...SOFT_SHADE, ...options };
    if (!(smoothCells >= 0)) throw new Error('Kit.boardPicture.softShade: smoothCells is ' + smoothCells + '; fix: pass 0 or more cells');
    if (!(outlineAt >= 0 && outlineAt < fullAt && fullAt <= 1)) throw new Error('Kit.boardPicture.softShade: outlineAt ' + outlineAt + ' and fullAt ' + fullAt + ' are not 0 <= outlineAt < fullAt <= 1; fix: pass two shares of the blurred ground, the light beginning at the first and whole at the second');
    if (!(groundEdgeCells > 0)) throw new Error('Kit.boardPicture.softShade: groundEdgeCells is ' + groundEdgeCells + '; fix: pass more than 0 cells');
    if (!(wallFootCells >= 0)) throw new Error('Kit.boardPicture.softShade: wallFootCells is ' + wallFootCells + '; fix: pass 0 or more cells');
    const { columns, rows, darkness } = texels;
    const texelsPerCell = columns / texels.width;
    const kernel = triangleKernel(blurRadiusOf(smoothCells * texelsPerCell));
    const peakReach = Math.round(PEAK_REACH_CELLS * texelsPerCell);
    // Ground taken to run on past each seen wall: far enough that the blurs and the distance read a texel at the wall's foot as deep inside seen ground.
    const pastWalls = groundPastWalls(texels, seenWalls || [], {
      footCells: Math.max(wallFootCells, 1 / texelsPerCell),
      reachCells: Math.max(wallFootCells, 1 / texelsPerCell) + ((kernel.length - 1) / 2 + peakReach + 1) / texelsPerCell,
    });
    // One index loop makes the three grids the blurs and the distance start from (a hot path: made again whenever the light changes).
    const isSolid = new Uint8Array(darkness.length);
    const seenMask = new Float32Array(darkness.length);
    const seenLight = new Float32Array(darkness.length);
    for (let index = 0; index < darkness.length; index++) {
      if (darkness[index] < FULL_DARKNESS) {
        seenMask[index] = 1;
        seenLight[index] = 1 - darkness[index] / FULL_DARKNESS;
      } else if (pastWalls && pastWalls.light[index] > 0) {
        seenMask[index] = 1;
        seenLight[index] = pastWalls.light[index];
      } else {
        isSolid[index] = 1;
      }
    }
    // The seen ground as a blurred picture: its outline (where it reads `outlineAt`) is smooth, the cells' staircase blurred away.
    const groundShare = blurred(seenMask, columns, rows, kernel);
    // What the blurred ground reaches within half a cell of each texel: a thin gap never reads as thick as wide ground, and its light is whole at what it does reach.
    const nearbyShare = highestNear(groundShare, columns, rows, peakReach);
    // Light of the seen texels, blurred among the seen texels only: the dark is not mixed in, as the outline is already its job.
    const lightSum = blurred(seenLight, columns, rows, kernel);
    // How far each seen texel is from a cell not seen, in cells: the chamfer distance between texel middles, less the half texel to the side they share.
    const nearest = distanceToSolid(isSolid, columns, rows);
    const softened = new Uint8ClampedArray(darkness.length);
    for (let index = 0; index < softened.length; index++) {
      // Ground taken to run on past a wall is there only for the blurs: beyond the wall's foot it stays as dark as it was.
      const isPastFoot = darkness[index] >= FULL_DARKNESS && !(pastWalls && pastWalls.isFoot[index]);
      if (isSolid[index] || isPastFoot) {
        softened[index] = FULL_DARKNESS;
        continue;
      }
      const fromGroundEdge = Math.max(0, (nearest[index] - HALF_TEXEL) / texelsPerCell);
      // Ground too small to blur to the outline (a cell seen on its own) has its outline at its own share of that ground's peak, so it is not closed.
      const outline = Math.min(outlineAt, nearbyShare[index] * OUTLINE_MOST_OF_PEAK);
      const whole = Math.max(outline + LEAST_RISE, Math.min(fullAt, nearbyShare[index] * MOST_OF_PEAK));
      const comeIn = smoothstep(Kit.math.clamp((groundShare[index] - outline) / (whole - outline))) * smoothstep(Kit.math.clamp(fromGroundEdge / groundEdgeCells));
      const light = groundShare[index] > MOST_NOTHING ? (lightSum[index] / groundShare[index]) * comeIn : 0;
      softened[index] = Math.round(FULL_DARKNESS * (1 - light));
    }
    return { ...texels, darkness: softened };
  };

  /**
   * Overlays less every cell a light map does not show: a reach without its cells in the fog, a path as far as
   * the first cell not seen (with only the step labels on the cells it keeps), and only the targets on seen ground. A page should not hand a viewer such cells at
   * all; this is the board refusing to draw or word them if one does. Templates are left as they are: a template
   * is a shape its page lays, and its cells are cut where they are worked out (`overlayShapes`).
   * @param {Object} [overlays]   { reach, path, targets, templates } as kit/ui/board.js documents them
   * @param {{w: number, h: number, get: function(number, number): *}|null} [board]  none: nothing is cut
   * @param {ArrayLike<number>|null} [light]   one brightness a cell; none: every cell of the board is seen
   * @returns {Object} overlays of the same shape; the ones handed in are not changed
   * @complexity O(reach cells + path cells + path labels + targets)
   */
  const seenOverlays = (overlays = {}, board, light) => {
    if (!board) return overlays;
    const shows = (cell) => isSeen(board, light, Math.floor(cell.x), Math.floor(cell.y));
    const hasReach = !!overlays.reach && Array.isArray(overlays.reach.cells);
    const hasPath = !!overlays.path && Array.isArray(overlays.path.cells);
    const firstUnseen = hasPath ? overlays.path.cells.findIndex((cell) => !shows(cell)) : -1;
    const hasLabels = hasPath && Array.isArray(overlays.path.labels);
    const pathCells = hasPath && firstUnseen >= 0 ? overlays.path.cells.slice(0, firstUnseen) : hasPath ? overlays.path.cells : [];
    // A label belongs to a place in the path, not to a cell: a path that goes into the dark and comes back over a
    // seen cell would otherwise keep the label of its second visit, which counts the steps taken in the dark.
    const keptLabels = () => Kit.walk.labelsByPlace(overlays.path.cells, overlays.path.labels).filter((placed) => placed.place < pathCells.length).map((placed) => placed.label);
    const cutPath = () => ({ ...overlays.path, cells: pathCells, ...(hasLabels ? { labels: keptLabels() } : {}) });
    return {
      ...overlays,
      reach: hasReach ? { ...overlays.reach, cells: overlays.reach.cells.filter(shows) } : overlays.reach,
      path: hasPath && (firstUnseen >= 0 || hasLabels) ? cutPath() : overlays.path,
      targets: (overlays.targets || []).filter(shows),
    };
  };

  /**
   * A path as the overlay layer draws it: a point at each cell's centre, each step label at the centre of its
   * cell, and where the path passes its budget.
   * @param {{cells: Array<{x: number, y: number, isOverBudget?: boolean}>, colour?: string, label?: string, piece?: string, labels?: Array<{x: number, y: number, text: string, isOverBudget?: boolean}>}} path
   *   cells: bare cells, or a plan's steps (Kit.walk.plan(...).steps), each of which says whether it is past the budget;
   *   labels: what Kit.walk.labels gives; a label on a cell that is not in the path is left out
   * @param {Object} [tiling]  a Kit.tiling: where a cell's middle is; default squares
   * @returns {{points: Point[], colour: (string|undefined), label: (string|null), piece: (string|null), labels: Array<{x: number, y: number, text: string, isOverBudget: boolean}>, pastFrom: (number|null)}}
   *   label: the page's words for the whole walk, drawn once at the path's end (null when the page gives none); piece: the id of the piece that walks it (null: the chosen one);
   *   labels: only decide where the budget runs out, none is drawn;
   *   pastFrom: the place in points of the first cell past the budget, said by the cell or by its label (Kit.walk.pastFrom); null when none is
   * @complexity O(cells + labels)
   */
  const pathShape = (path, tiling) => {
    const placed = Kit.walk.labelsByPlace(path.cells, path.labels);
    return {
      points: path.cells.map((cell) => Kit.boardGeometry.centreOf(cell, tiling)),
      colour: path.colour,
      label: typeof path.label === 'string' && path.label ? path.label : null,
      piece: typeof path.piece === 'string' ? path.piece : null,
      labels: placed.map((entry) => ({ ...Kit.boardGeometry.centreOf(path.cells[entry.place], tiling), text: String(entry.label.text), isOverBudget: entry.label.isOverBudget === true })),
      pastFrom: Kit.walk.pastFrom(path.cells, path.labels),
    };
  };

  /**
   * What the overlay layer draws: the cells a piece may reach with their rim, a path through cell centres,
   * highlighted cells, and each area template as its cells, their rim and the shape itself. Given the ground,
   * no cell its light does not show is in any of them (the rule of this file: an unseen cell is in no list but
   * the fog's).
   * @param {Object} [overlays]   { reach, path, targets, templates } as kit/ui/board.js documents them
   * @param {Object} [scale]      Kit.boardGeometry Scale: converts template sizes to cells
   * @param {{board: Object, light: (ArrayLike<number>|null|undefined)}|null} [ground]  the board and its light; none: nothing is cut
   * @returns {{reach: {cells: Array<Cell & {cost: number}>, rim: Array<Object>, strength: number}|null,
   *   path: {points: Point[], colour: (string|undefined), labels: Array<{x: number, y: number, text: string, isOverBudget: boolean}>, pastFrom: (number|null)}|null,
   *   targets: Array<{x: number, y: number, colour: string, label: (string|undefined)}>,
   *   templates: Array<{id: string, shape: string, colour: (string|undefined), origin: Point, direction: number, length: number, width: number, cells: Cell[], rim: Array<Object>}>}}
   * @complexity O(reach cells + path cells + targets + template cells)
   */
  const overlayShapes = (overlays = {}, scale, ground = null) => {
    const whole = Kit.boardGeometry.scaleOf(scale);
    const tiling = ground && ground.board ? Kit.boardCamera.tilingOf(ground.board) : undefined;
    const shown = ground ? seenOverlays(overlays, ground.board, ground.light) : overlays;
    const shows = (cell) => !ground || !ground.board || isSeen(ground.board, ground.light, cell.x, cell.y);
    const reachCells = shown.reach && Array.isArray(shown.reach.cells) ? shown.reach.cells : null;
    return {
      reach: reachCells ? { cells: reachCells, rim: rimOf(reachCells, tiling), strength: typeof shown.reach.strength === 'number' ? shown.reach.strength : 1 } : null,
      path: shown.path && shown.path.cells && shown.path.cells.length ? pathShape(shown.path, tiling) : null,
      targets: (shown.targets || []).map((target) => ({ x: target.x, y: target.y, colour: (TARGET_LOOKS[target.kind] || TARGET_LOOKS.target).colour, label: target.label })),
      templates: (shown.templates || []).map((template) => {
        const cells = Kit.boardGeometry.templateCells(template, whole, tiling).filter(shows);
        return {
          id: template.id, shape: template.shape, colour: template.colour, origin: template.origin, direction: template.direction || 0,
          length: template.size / whole.unitsPerCell, width: template.width === undefined ? 1 : template.width / whole.unitsPerCell, cells, rim: rimOf(cells, tiling),
        };
      }),
    };
  };

  /**
   * A ruler as what is drawn: its points, the distance at its far end, and the distance of each run for a
   * ruler with waypoints.
   * @param {Point[]} points
   * @param {Object} [scale]   Kit.boardGeometry Scale
   * @param {Object} [tiling]  the grid the distance is counted on (Kit.tiling.of(id)); default squares
   * @returns {{points: Point[], label: string, runs: Array<{at: Point, label: string}>}} runs: the middle of each
   *   run and its own distance; empty for a ruler of one run, whose label says it all
   * @complexity O(points)
   */
  const rulerShape = (points, scale, tiling) => {
    const total = Kit.boardGeometry.rulerDistance(points, scale, tiling);
    const runs = points.length > 2 ? points.slice(1).map((point, index) => ({ at: { x: (points[index].x + point.x) / 2, y: (points[index].y + point.y) / 2 }, label: Kit.boardGeometry.rulerDistance([points[index], point], scale, tiling).label })) : [];
    return { points, label: total.label, runs };
  };

  /**
   * The pings still alive at a moment, each with the rings to draw. A ping fades by its own time: nothing here
   * keeps or drops one, the list handed in is simply read.
   * @param {Array<{id: string, x: number, y: number, at: number, colour?: string, name?: string, pullsView?: boolean}>} pings  `at` in milliseconds
   * @param {number} now                  milliseconds on the same clock
   * @param {boolean} [isStill=false]     true under reduced motion: one ring that does not move, fading
   * @returns {Array<{id: string, x: number, y: number, colour: (string|undefined), name: (string|undefined), alpha: number, rings: Array<{radius: number, alpha: number}>}>}
   *   radius in cells, alpha 0 to 1
   * @complexity O(pings)
   */
  const pingRings = (pings, now, isStill = false) =>
    pings
      .filter((ping) => now >= ping.at && now - ping.at < PING.lifeMs)
      .map((ping) => {
        const age = now - ping.at, reach = ping.pullsView ? PING.pullRadius : PING.radius;
        const lifeShare = age / PING.lifeMs;
        const alpha = lifeShare < PING.fadeFromShare ? 1 : 1 - (lifeShare - PING.fadeFromShare) / (1 - PING.fadeFromShare);
        const moving = Array.from({ length: PING.rings }, (_unused, index) => (age - index * PING.ringEveryMs) / PING.ringLifeMs)
          .filter((ringShare) => ringShare >= 0)
          // Rings leave again and again for as long as the ping lives.
          .map((ringShare) => ringShare % 1)
          .map((ringShare) => ({ radius: reach * (0.15 + 0.85 * ringShare), alpha: 1 - ringShare }));
        return { id: ping.id, x: ping.x, y: ping.y, colour: ping.colour, name: ping.name, alpha, rings: isStill ? [{ radius: reach * HALF_CELL, alpha: 1 }] : moving };
      });

  /**
   * The passing effects to draw at one moment: the words of each, where they are, how faded, and the ring a hit
   * sends out. An effect on a piece the board was not handed is not drawn, so it tells nothing of a creature
   * the viewer cannot see. With `isStill` (the person asked for less motion) the words stand still for their
   * life and no ring moves.
   * @param {Array<{id: string, pieceId: string, kind?: string, text?: string, colour?: string, at: number}>} effects  each with the moment it began, milliseconds
   * @param {Array<{id: string, x: number, y: number, span: number}>} rows  from pieceRows: where each piece is drawn
   * @param {number} now   milliseconds on the same clock
   * @param {Object} [options]
   * @param {Object<string, PieceEffectLook>} [options.looks=PIECE_EFFECTS]
   * @param {boolean} [options.isStill=false]
   * @returns {Array<{id: string, x: number, y: number, text: string, colour: string, alpha: number, ring: ({x: number, y: number, radius: number, alpha: number}|null)}>}
   *   x, y and radius in cells; colour as the look or the effect gave it (a token name, a palette key or a CSS colour)
   * @complexity O(effects + pieces)
   * @example Kit.boardPicture.effectRows([{ id: 'e1', pieceId: 'wren', kind: 'hit', text: '-7', at: 1000 }], rows, 1200)[0].text // '-7'
   */
  const effectRows = (effects, rows, now, { looks = PIECE_EFFECTS, isStill = false } = {}) => {
    const placeOf = new Map(rows.map((row) => [row.id, row]));
    const live = (effects || []).filter((effect) => now >= effect.at && now - effect.at < PIECE_EFFECT.lifeMs && placeOf.has(effect.pieceId));
    return live.map((effect) => {
      const row = placeOf.get(effect.pieceId), look = looks[effect.kind || 'note'] || looks.note || PIECE_EFFECTS.note;
      const share = (now - effect.at) / PIECE_EFFECT.lifeMs;
      // Effects that began earlier on the same piece and still show are above this one: each takes a line.
      const earlier = live.filter((other) => other.pieceId === effect.pieceId && (other.at < effect.at || (other.at === effect.at && live.indexOf(other) < live.indexOf(effect)))).length;
      const climbed = isStill ? 0 : PIECE_EFFECT.rise * (1 - (1 - share) ** 2);
      const rim = (row.span * Kit.boardGeometry.PIECE_FILL) / 2;
      const ringShare = share / PIECE_EFFECT.ringShare;
      return {
        id: effect.id,
        x: row.x,
        y: row.y - rim - (PIECE_EFFECT.lift + climbed + earlier * PIECE_EFFECT.line) * row.span,
        text: effect.text || look.text || '',
        colour: effect.colour || look.colour,
        alpha: isStill || share < PIECE_EFFECT.fadeFromShare ? 1 : 1 - (share - PIECE_EFFECT.fadeFromShare) / (1 - PIECE_EFFECT.fadeFromShare),
        ring: look.ring && !isStill && ringShare < 1 ? { x: row.x, y: row.y, radius: row.span * (PIECE_EFFECT.ringFrom + (PIECE_EFFECT.ringTo - PIECE_EFFECT.ringFrom) * ringShare), alpha: 1 - ringShare } : null,
      };
    });
  };

  /** The values of the `namesShow` prop: every name always, a name only on intent, or no name. */
  const NAMES_SHOW = ['always', 'hover', 'never'];
  /** The default of `namesShow`: at rest a board shows its tokens and not their names. */
  const DEFAULT_NAMES_SHOW = 'hover';

  /**
   * What a piece shows besides its ring, from how it is being attended to. A person's intent is any of: the pointer over it, a finger
   * tapped on it, it being chosen, it being the creature whose turn it is, it being aimed at. A held key shows every name and nothing else.
   * Health is drawn from what the page handed (`hasBar`, `share`) and never worked out: a piece with no bar shows none in any state.
   * @param {Object} attention
   * @param {string} [attention.mode]   one of NAMES_SHOW; default DEFAULT_NAMES_SHOW
   * @param {boolean} [attention.isHovered]
   * @param {boolean} [attention.isTapped]    a touch pointer tapped it and nothing since has been tapped
   * @param {boolean} [attention.isChosen]
   * @param {boolean} [attention.isActing]    its turn
   * @param {boolean} [attention.isTargeted]  something is aimed at the cell it stands on
   * @param {boolean} [attention.isKeyHeld]   the key that shows every name is down
   * @param {number|null} [attention.share]   its health from 0 to 1 as the page handed it, null when the page handed none
   * @returns {{name: boolean, attended: boolean, lost: boolean, kept: boolean}} name: its plate shows the name; attended: any intent is on it (its plate is never held back for want of room); lost: the part of its ring that health has lost is darkened (below full health, always); kept: the part health has kept is brightened (on intent only)
   * @complexity O(1)
   * @example Kit.boardPicture.revealOf({ share: 0.5 }) // { name: false, attended: false, lost: true, kept: false }
   */
  const revealOf = ({ mode = DEFAULT_NAMES_SHOW, isHovered = false, isTapped = false, isChosen = false, isActing = false, isTargeted = false, isKeyHeld = false, share = null } = {}) => {
    const isAttended = isHovered || isTapped || isChosen || isActing || isTargeted;
    const hasBar = typeof share === 'number';
    const shown = NAMES_SHOW.includes(mode) ? mode : DEFAULT_NAMES_SHOW;
    return {
      name: shown === 'always' || (shown === 'hover' && (isAttended || isKeyHeld)),
      attended: isAttended,
      lost: hasBar && share < 1,
      kept: hasBar && isAttended,
    };
  };

  /**
   * The rows of the piece layer, in drawing order, each with the classes, custom properties and words its
   * states give it. The label is what a screen reader is told: the name, then each state's label, then each
   * badge's label, then its height, then its note. `words` are set beside the name on the board: the piece's
   * own `note`, else the words of each state it is in.
   * @param {Array<Object>} allPieces                    Piece rows as kit/ui/board.js documents them (those in a ghost state are set apart)
   * @param {Object} [options]
   * @param {string|null} [options.selected]             id of the chosen piece
   * @param {Object<string, PieceState>} [options.states]  default PIECE_STATES
   * @param {Object} [options.scale]                     Kit.boardGeometry Scale: converts an aura to cells
   * @param {Object} [options.tiling]                    a Kit.tiling: where a cell's middle is; default squares
   * @param {{cellPixels?: number, isBlocked?: function(number, number): boolean, withFigures?: boolean, places?: Array<{id: string, x: number, y: number}>}|null} [options.names]  given: each name is placed
   *   where it covers no neighbour (Kit.boardGeometry.nameLayout; `withFigures`: the bar's figures and the height are on the label too); absent: each takes the place its slot names
   * @returns {Array<{id: string, piece: Object, x: number, y: number, span: number, namePlace: string, nameCells: (number|null), nameBox: ({x0: number, y0: number, x1: number, y1: number}|null), words: string[], stateIds: string[], vars: Object<string, string>, marks: string[],
   *   isSelected: boolean, isUnder: boolean, isGhost: boolean, label: string, auraCells: number, auraColour: (string|undefined)}>}
   *   x, y: the centre of its drawing in cells; span: cells across; a piece in a ghost state (a `ghost: true` row) has no name, words, figures or label and comes after the others; auraCells: radius from its centre, 0 for none;
   *   nameCells: how wide its name label is drawn in cells where it has no room whole (cut short with an ellipsis; Kit.boardGeometry.nameLayout), else null
   *   nameBox: the cells its name label is taken to cover (Kit.boardGeometry.nameBox), null when names are not placed or its own is held back
   * @complexity O(n log n), n = pieces
   */
  const pieceRows = (allPieces, { selected = null, states = PIECE_STATES, scale, names = null, tiling } = {}) => {
    const whole = Kit.boardGeometry.scaleOf(scale);
    const knownStates = (piece) => (piece.states || []).filter((id) => states[id]);
    // A ghost is no creature on the board: it takes no name, no press and no room from the others, and is drawn last.
    const isGhost = (piece) => knownStates(piece).some((id) => states[id].isGhost === true);
    const pieces = allPieces.filter((piece) => !isGhost(piece));
    const isUnder = (piece) => knownStates(piece).some((id) => states[id].under === true);
    const everyPlaced = Kit.boardGeometry.placedPieces(pieces, isUnder, tiling);
    const wordsOf = (piece) => (piece.note ? [piece.note] : knownStates(piece).map((id) => states[id].words).filter(Boolean));
    // A label is as long as everything set on it: the name, the words of its states, and its figures where they show.
    const lettersOf = (piece) => [piece.name, ...wordsOf(piece), ...(names && names.withFigures ? [piece.barLabel, piece.elevation] : [])].filter(Boolean).join(' ').length;
    // What a label says after the name (the words of a state, the figures) is never cut: only the name is, so the numbers stay whole.
    const fixedLettersOf = (piece) => {
      const after = [...wordsOf(piece), ...(names && names.withFigures ? [piece.barLabel, piece.elevation] : [])].filter(Boolean);
      return after.length ? after.join(' ').length + 1 : 0;
    };
    const layout = names ? Kit.boardGeometry.nameLayout(everyPlaced, { ...names, lettersOf, fixedLettersOf }) : null;
    const placeRows = (names && names.places) || Kit.boardGeometry.NAME_PLACES;
    // Where the label lies, in cells, for a press on a name; none when names are not placed or this one is held back.
    const boxOf = (placed) => {
      const laid = layout ? layout.get(placed.piece.id) : null;
      const place = laid ? placeRows.find((row) => row.id === laid.place) : null;
      return place ? Kit.boardGeometry.nameBox(placed, place, lettersOf(placed.piece), names.cellPixels || Kit.boardGeometry.DEFAULT_CELL_PIXELS, laid.cells === null ? undefined : laid.cells, fixedLettersOf(placed.piece)) : null;
    };
    const ghostRows = Kit.boardGeometry.placedPieces(allPieces.filter(isGhost), () => false, tiling).map((placed) => {
      const piece = /** @type {Object} */ (placed.piece), stateIds = knownStates(piece);
      return {
        id: piece.id, piece, x: placed.x, y: placed.y, span: placed.span, namePlace: placed.name, nameCells: null, stateIds, words: [], nameBox: null, vars: Object.assign({}, ...stateIds.map((id) => states[id].vars || {})), marks: [],
        isSelected: false, isUnder: false, isGhost: true, label: '', auraCells: 0, auraColour: undefined,
      };
    });
    return everyPlaced.map((placed) => {
      const piece = /** @type {Object} */ (placed.piece), stateIds = knownStates(piece);
      const aura = typeof piece.aura === 'number' ? { radius: piece.aura } : piece.aura;
      // The bar's figures (hit points, as a page writes them) are spoken too: a page hands a viewer only what they may know.
      const spoken = [piece.name, piece.barLabel, ...stateIds.map((id) => states[id].label), ...(piece.badges || []).map((badge) => badge.label), piece.elevation ? 'height ' + piece.elevation : '', piece.note];
      return {
        id: piece.id, piece, x: placed.x, y: placed.y, span: placed.span, namePlace: layout ? layout.get(piece.id).place : placed.name, nameCells: layout ? layout.get(piece.id).cells : null, stateIds,
        words: wordsOf(piece),
        nameBox: boxOf(placed),
        vars: Object.assign({}, ...stateIds.map((id) => states[id].vars || {})),
        marks: stateIds.map((id) => states[id].mark).filter(Boolean),
        isSelected: piece.id === selected, isUnder: isUnder(piece), isGhost: false,
        label: spoken.filter(Boolean).join(', '),
        // An aura is measured from the piece's edge, so half its own size is added to reach from its centre.
        auraCells: aura && aura.radius > 0 ? aura.radius / whole.unitsPerCell + Kit.boardGeometry.sizeOf(piece) / 2 : 0,
        auraColour: aura ? aura.colour : undefined,
      };
    }).concat(ghostRows);
  };

  /** Where more regions than this lie on one cell, each is drawn as thinly as if this many did: lines further apart are no longer a pattern. */
  const MOST_SHARED = 4;
  /** A cell as the key of a map. */
  const cellKey = (cell) => cell.x + ',' + cell.y;

  /**
   * The places a label chip may ride some outline loops, in the order they are tried: the middle of every
   * straight run, topmost first and leftmost among those. Given a box, the middle of the part of each run that
   * lies in the box, and nothing for a run outside it: an edge half out of view still offers the part in view.
   * @param {Point[][]} loops  from Kit.boardGeometry.outline: every run lies along a row or a column
   * @param {{x0: number, y0: number, x1: number, y1: number}} [within]  cells; default: unbounded
   * @returns {Point[]}
   * @complexity O(c log c), c = corners of the loops
   * @example Kit.boardPicture.edgePlaces([[{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 0, y: 2 }]], { x0: 3, y0: -1, x1: 9, y1: 9 })[0] // { x: 3.5, y: 0 }
   */
  const edgePlaces = (loops, within = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity }) =>
    loops
      .flatMap((loop) =>
        loop.map((corner, index) => {
          const next = loop[(index + 1) % loop.length];
          const x0 = Math.max(Math.min(corner.x, next.x), within.x0), x1 = Math.min(Math.max(corner.x, next.x), within.x1);
          const y0 = Math.max(Math.min(corner.y, next.y), within.y0), y1 = Math.min(Math.max(corner.y, next.y), within.y1);
          return x0 > x1 || y0 > y1 ? null : { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
        })
      )
      .filter(Boolean)
      .sort((first, second) => first.y - second.y || first.x - second.x);

  /**
   * Whether a point lies inside some outline loops: a ray from it to the right crosses their runs an odd number
   * of times. A hole is a loop of its own, so a point in a hole is outside.
   * @param {Point[][]} loops  from Kit.boardGeometry.outline, on squares or hexagons
   * @param {Point} point
   * @returns {boolean}
   * @complexity O(c), c = corners of the loops
   */
  const isInside = (loops, point) =>
    loops.reduce(
      (inside, loop) =>
        loop.reduce((flipped, corner, index) => {
          const next = loop[(index + 1) % loop.length];
          // A run crosses a level ray when its ends lie either side of it; its lower end is counted and its upper end is not, so a ray through a corner is counted once.
          // Where it crosses is how far along it the ray's height falls: for an upright run that is its own column.
          const crossesLevel = corner.y > point.y !== next.y > point.y;
          const crossingX = crossesLevel ? corner.x + ((point.y - corner.y) * (next.x - corner.x)) / (next.y - corner.y) : Infinity;
          return crossesLevel && crossingX > point.x ? !flipped : flipped;
        }, inside),
      false
    );

  /**
   * Where a region's label may go in a box: the places of edgePlaces in it, or, when the region holds the whole
   * box and so none of its edge is in it, the points of the box nearest its edge, nearest first. A region that
   * covers all of a view still carries a label, at the side of the view where its edge lies beyond; a region
   * wholly out of the box offers nothing.
   * @param {Point[][]} loops  from Kit.boardGeometry.outline
   * @param {{x0: number, y0: number, x1: number, y1: number}} within  the box, in cells
   * @returns {Point[]}
   * @complexity O(c log c), c = corners of the loops
   * @example Kit.boardPicture.labelPlaces([[{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }, { x: 0, y: 9 }]], { x0: 2, y0: 3, x1: 4, y1: 5 })[0] // { x: 2, y: 4.5 }
   */
  const labelPlaces = (loops, within) => {
    const onEdge = edgePlaces(loops, within);
    if (onEdge.length || !isInside(loops, { x: (within.x0 + within.x1) / 2, y: (within.y0 + within.y1) / 2 })) return onEdge;
    const keptIn = (place) => ({ x: Kit.math.clamp(place.x, within.x0, within.x1), y: Kit.math.clamp(place.y, within.y0, within.y1) });
    return edgePlaces(loops)
      .map((place) => ({ at: keptIn(place), away: Math.hypot(place.x - keptIn(place).x, place.y - keptIn(place).y) }))
      .sort((first, second) => first.away - second.away)
      .map((candidate) => candidate.at);
  };

  /**
   * A region's cells sorted by how many regions lie on each, as outlines: what lets the layer draw a region more
   * thinly where others lie over it.
   * @param {Cell[]} cells   the region's own cells, each once
   * @param {Map<string, number>} counts  how many regions lie on each cell, by cellKey
   * @param {function(Cell[]): Point[][]} outlineOf
   * @param {Point[][]} whole  the outline of all of `cells`, used again when no other region lies on any of them
   * @returns {RegionPart[]} fewest sharing first
   */
  const sharedParts = (cells, counts, outlineOf, whole) => {
    const byShared = new Map();
    cells.forEach((cell) => {
      const shared = Math.min(counts.get(cellKey(cell)) || 1, MOST_SHARED);
      if (!byShared.has(shared)) byShared.set(shared, []);
      byShared.get(shared).push(cell);
    });
    return [...byShared.keys()].sort((first, second) => first - second).map((shared) => ({ shared, loops: byShared.size === 1 ? whole : outlineOf(byShared.get(shared)) }));
  };
  /** How many of some regions lie on each cell, by cellKey. Each region's cells are given once. */
  const sharedCounts = (cellLists) => {
    const counts = new Map();
    cellLists.forEach((cells) => cells.forEach((cell) => counts.set(cellKey(cell), (counts.get(cellKey(cell)) || 0) + 1)));
    return counts;
  };
  /** A region's cells, each once however often it was named. */
  const eachOnce = (cells) => [...new Map((cells || []).map((cell) => [cellKey(cell), cell])).values()];
  /** Whether a look draws lines across its region, and whether it tints it. */
  const isHatched = (look) => !!look.hatch && look.hatch !== 'none';
  const isTinted = (look) => look.fillOpacity > 0;

  /**
   * The rows of the region layer: each region with the look in force, its outline and where its label may ride.
   * A region is drawn on every cell it names, whether or not the viewer's light shows that cell: nothing here
   * reads a light map. That is the point of the layer (a game master is shown what a character sees on ground
   * that is dark on her own board), and it is why the page, not the board, decides who is handed a region.
   * A region with no cells has no row.
   *
   * What lies on a cell does not grow with the number of regions on it. Each row carries its cells sorted by how
   * many hatched regions lie on them (`hatchParts`) and by how many tinted ones do (`tintParts`): where three
   * hatched regions overlap each keeps one line in three, and each tint is a third as strong, so the ground and
   * the pieces under three regions are covered as they are under one, and each region's lines still run its own
   * way there. A region with no hatching (one that holds others) thins nobody's lines.
   * @param {Region[]|null|undefined} regions   drawn in this order
   * @param {Object} [options]
   * @param {Object<string, RegionLook>} [options.looks]  rows laid over REGION_LOOKS
   * @param {function(Cell[]): Point[][]} [options.outlineOf]  a caller that draws often hands one that remembers; default: Kit.boardGeometry.outline over `tiling`
   * @param {Object} [options.tiling]  a Kit.tiling the cells lie on; default squares
   * @returns {RegionRow[]}
   * @complexity O(total cells) for the outlines and the counts, plus O(c log c) to order each region's anchors, c = its outline's corners
   * @example Kit.boardPicture.regionRows([{ id: 'sees', cells: [{ x: 2, y: 3 }], label: 'Wren sees' }])[0].look.hatch // 'rising'
   */
  const regionRows = (regions, { looks = {}, tiling, outlineOf = (cells) => Kit.boardGeometry.outline(cells, tiling) } = {}) => {
    const table = { ...REGION_LOOKS, ...looks }, byPlace = Object.keys(REGION_LOOKS);
    const drawn = (regions || []).map((region, order) => {
      const named = Kit.boardGeometry.isRow(table, region.look) ? table[region.look] : REGION_LOOKS[byPlace[order % byPlace.length]];
      const look = region.colour ? { ...named, stroke: region.colour, fill: region.colour } : named;
      return { region, order, look, cells: eachOnce(region.cells), loops: outlineOf(region.cells || []) };
    });
    const hatchedRows = drawn.filter((row) => isHatched(row.look)), tintedRows = drawn.filter((row) => isTinted(row.look));
    // The same regions are most often both hatched and tinted: then they are counted and cut into parts once.
    const isOneSet = hatchedRows.length === tintedRows.length && hatchedRows.every((row, index) => row === tintedRows[index]);
    const hatched = sharedCounts(hatchedRows.map((row) => row.cells));
    const tinted = isOneSet ? hatched : sharedCounts(tintedRows.map((row) => row.cells));
    return drawn
      .filter((row) => row.loops.length > 0)
      .map(({ region, order, look, cells, loops }) => {
        const hatchParts = isHatched(look) ? sharedParts(cells, hatched, outlineOf, loops) : [];
        const tintParts = isOneSet ? hatchParts : isTinted(look) ? sharedParts(cells, tinted, outlineOf, loops) : [];
        return { id: region.id, label: region.label || '', look, order, loops, anchors: edgePlaces(loops), hatchParts, tintParts };
      });
  };

  /**
   * The words for the regions a cell lies in, to follow a cell's own words when a keyboard cursor lands on it:
   * the way someone who does not see the board tells the regions apart.
   * @param {Region[]|null|undefined} regions
   * @param {Cell} cell
   * @returns {string} for example " In: Wren sees, The party sees." or '' when the cell is in no labelled region
   * @complexity O(total cells of the regions)
   */
  const regionWords = (regions, cell) => {
    const holding = (regions || []).filter((region) => region.label && (region.cells || []).some((held) => held.x === cell.x && held.y === cell.y));
    return holding.length ? ' In: ' + holding.map((region) => region.label).join(', ') + '.' : '';
  };

  /**
   * The words for one cell, as read out when a keyboard cursor lands on it: where it is, what the ground is and
   * who stands there. A cell that is not seen says only that.
   * @param {{w: number, h: number, get: function(number, number): *}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {Array<Object>} pieces   Piece rows
   * @param {Cell} cell
   * @returns {string} for example "Column 5, row 3. Floor. Wren, their turn."
   * @complexity O(pieces)
   */
  const cellLabel = (board, light, pieces, cell) => {
    const place = 'Column ' + (cell.x + 1) + ', row ' + (cell.y + 1);
    if (!isSeen(board, light, cell.x, cell.y)) return place + '. Not seen.';
    const standing = pieceRows(pieces).filter((row) => Kit.boardGeometry.footprint(row.piece).some((foot) => foot.x === cell.x && foot.y === cell.y));
    const terrain = board.get(cell.x, cell.y);
    return [place, terrain.label || terrain.id || 'Ground', ...standing.map((row) => row.label)].join('. ') + '.';
  };

  /**
   * The smallest range of cells that holds every cell a light map shows, with a cell of margin: what "fit the
   * board" means for a viewer who has seen only part of it.
   * @param {{w: number, h: number, get: function(number, number): *}} board
   * @param {ArrayLike<number>|null|undefined} light
   * @param {number} [margin=1]  cells added on every side, kept on the board
   * @returns {{x0: number, y0: number, x1: number, y1: number}} the whole board when everything is seen, or nothing is
   * @complexity O(cells)
   */
  const seenRange = (board, light, margin = 1) => {
    const whole = { x0: 0, y0: 0, x1: board.w, y1: board.h };
    if (!light) return whole;
    let x0 = board.w, y0 = board.h, x1 = 0, y1 = 0;
    for (let y = 0; y < board.h; y++) {
      for (let x = 0; x < board.w; x++) {
        if (!isSeen(board, light, x, y)) continue;
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x + 1);
        y1 = Math.max(y1, y + 1);
      }
    }
    if (x1 <= x0) return whole;
    return { x0: Math.max(0, x0 - margin), y0: Math.max(0, y0 - margin), x1: Math.min(board.w, x1 + margin), y1: Math.min(board.h, y1 + margin) };
  };

  /**
   * A scene reduced to what a light map shows: the same board with every cell without light empty, only the
   * walls and doors that touch a cell with light, and only the pieces in sight: those with a foot on a cell lit
   * as brightly as `pieceLight` (by default fully lit, so a creature standing on ground that is only remembered
   * is left out), and those `keeps` names, such as the viewer's own. What it returns holds nothing of the dark
   * part and no creature out of sight, so it can be sent to a viewer who must not learn them. A page that wants a
   * creature drawn where it was last seen adds that piece itself, in the `remembered` state: that is the page's
   * decision. Art is passed through untouched: a picture is one file, so a server that must hide part of a
   * map sends a picture of its own for that viewer.
   * @param {Object} scene
   * @param {{w: number, h: number, tiling?: (string|Object), get: function(number, number): *, edges?: {rows: Array<Object>}|null}} scene.board
   * @param {ArrayLike<number>} scene.light             one brightness a cell
   * @param {Array<Object>} [scene.pieces]
   * @param {Object} [options]
   * @param {function(Object): boolean} [options.keeps]  a piece kept whatever the light; default: none
   * @param {number} [options.pieceLight]               the least brightness a piece is kept at, 0..1; default LIGHT.lit.
   *   LIGHT.dimmed keeps pieces on remembered ground too. Compared as 32-bit floats, so a light map held in a
   *   Float32Array (Kit.tabletop.lightLevels makes one) meets the value it was written from
   * @returns {{board: {w: number, h: number, tiling?: (string|Object), get: function(number, number): *, edges: Object|null}, light: number[], pieces: Array<Object>}}
   *   plain data but for `board.get` and the Kit.edges set
   * @throws when the options are a function (the keeps function goes inside them)
   * @complexity O(cells + edge rows + pieces x size^2) time and space
   */
  const cut = ({ board, light, pieces = [] }, options = {}) => {
    // The first version took the keeps function itself here: say so, as a function would otherwise be read as no options.
    if (typeof options === 'function') throw new Error('Kit.boardPicture.cut: the second argument is options, not a function; fix: pass { keeps } (and pieceLight, if pieces on remembered ground are wanted)');
    const { keeps = () => false, pieceLight = LIGHT.lit } = options;
    const kept = Array.from({ length: board.w * board.h }, (_unused, index) => {
      const x = index % board.w, y = Math.floor(index / board.w);
      return isSeen(board, light, x, y) ? board.get(x, y) : null;
    });
    const levels = kept.map((terrain, index) => (terrain ? lightAt(board, light, index % board.w, Math.floor(index / board.w)) : 0));
    const isKept = (x, y) => x >= 0 && y >= 0 && x < board.w && y < board.h && kept[y * board.w + x] !== null;
    const isInSight = (x, y) => isKept(x, y) && Math.fround(levels[y * board.w + x]) >= Math.fround(pieceLight);
    const tiling = Kit.boardCamera.tilingOf(board);
    // The cell across an edge row's side: one step north or west on squares, the neighbour that side names on hexagons.
    const acrossOf = (row) => (Kit.boardCamera.isSquareGrid(tiling) ? (row.side === 'north' ? { x: row.x, y: row.y - 1 } : { x: row.x - 1, y: row.y }) : Kit.edges.cellAcross(row, row.side, tiling.id));
    const edgeRows = (board.edges ? board.edges.rows : []).filter((row) => isKept(row.x, row.y) || isKept(acrossOf(row).x, acrossOf(row).y));
    return {
      board: { w: board.w, h: board.h, ...(board.tiling === undefined ? {} : { tiling: board.tiling }), get: (x, y) => (isKept(x, y) ? kept[y * board.w + x] : null), edges: edgeRows.length ? Kit.edges(edgeRows, tiling.id) : null },
      light: levels,
      pieces: pieces.filter((piece) => keeps(piece) || Kit.boardGeometry.footprint(piece).some((foot) => isInSight(foot.x, foot.y))),
    };
  };

  /**
   * How an area is hued, by kind. A row names a colour: a token of the board (kit/board-draw.js BOARD_TOKEN_DEFAULTS), a key of the page's
   * palette, or any CSS colour. Three kinds, one for each meaning (rule 4 of kit/BOARD.md): the area you may move over, the ground
   * you may affect, the ground that harms. A page adds rows by handing `areaLooks`, laid over this table as the other looks are.
   * @type {Object<string, AreaLook>}
   */
  const AREA_LOOKS = {
    move: { colour: '--board-area-move' },
    reach: { colour: '--board-area-reach' },
    harm: { colour: '--board-area-harm' },
  };

  /**
   * How real an area is, by tier: what share of its hue it is filled with (0 to 1) and how its outline runs when its area says nothing
   * of its own. The three strengths of rule 4: 8 percent for ground you could add, 12 for what you have now, 25 for what is about to
   * happen. Only what is not yet real is dashed (rule 3).
   * @type {Object<string, AreaTier>}
   */
  const AREA_TIERS = {
    could: { fill: 0.08, edge: 'dashed' },
    now: { fill: 0.12, edge: 'solid' },
    about: { fill: 0.25, edge: 'solid' },
  };
  /** The ways an area's outline may run. */
  const AREA_EDGES = ['solid', 'dashed'];
  /** The tier an area has when it names none. */
  const AREA_USUAL_TIER = 'now';

  /**
   * One area ready to draw: what kit/board-draw.js paints with one fill, one outline and a feather inside it, for the cells of the
   * area as the outline of their union. No cell is drawn alone.
   * @typedef {Object} AreaRow
   * @property {string} id
   * @property {string} kind      a row of the areaLooks in force
   * @property {string} colour    the look's colour: a token, a key of the page's palette, or a CSS colour
   * @property {string} tier      a row of AREA_TIERS
   * @property {number} fill      the tier's fill share, 0 to 1
   * @property {number} strength  0 to 1: what the whole area (fill, feather and outline) is scaled by
   * @property {string} edge      'solid' or 'dashed'
   * @property {Point[][]} loops  the outline of the area's cells, where its line runs: closed loops of corners, the set on the right (Kit.boardGeometry.outline); none for an area with a shape. For a band, the outline of both sets together
   * @property {Point[][]} fillLoops  the outline of what is filled: the same as loops, but for a band, the outline of its own cells less the inner area's
   * @property {?Object} shape  a template's true shape (shape, origin, length, direction, width), drawn instead of the cells' union, or null
   */

  /**
   * The rows of the areas a page handed in: each checked against the looks in force and given its outline. The outline is worked
   * out here, once, and kept by the caller for as long as the page keeps the area's cells: a pan or a zoom draws from it and never
   * walks a cell again. An area is never changed in place (a changed set is a new array), which is what lets a caller key on it.
   * @param {Array<{id: string, cells: Cell[], kind: string, tier?: string, strength?: number, edge?: string, within?: string, shape?: Object, colour?: string}>} [areas]  `within` names an earlier area of the list this one lies round; `shape` is drawn instead of the cells; `colour` replaces the look's
   * @param {Object} [options]
   * @param {Object<string, AreaLook>} [options.looks]  the looks in force: the kit's AREA_LOOKS with a page's laid over them
   * @param {Object} [options.tiling]  a Kit.tiling; squares when left out
   * @param {function(Cell[]): Point[][]} [options.outlineOf]  how a set of cells is outlined, where a caller keeps what it worked out
   * @param {function(Cell[], Cell[]): {fill: Point[][], edge: Point[][]}} [options.bandOf]  the same for a band: from the inner cells and its own
   * @returns {AreaRow[]}
   * @throws naming the area and the rows there are, when a kind or a tier has no row, or an edge is not one the board draws
   * @complexity O(cells) time and space for an outline not yet worked out, O(areas) when the caller has kept it
   * @example Kit.boardPicture.areaRows([{ id: 'walk', cells: [{ x: 1, y: 1 }], kind: 'move' }])[0].loops.length // 1
   */
  const areaRows = (areas = [], options = {}) => {
    const looks = options.looks || AREA_LOOKS;
    const outlineOf = options.outlineOf || ((cells) => Kit.boardGeometry.outline(cells, options.tiling));
    const bandOf = options.bandOf || ((inner, own) => Kit.boardGeometry.bandOutlines(inner, own, options.tiling));
    return areas.map((area, position) => {
      if (!Kit.boardGeometry.isRow(looks, area.kind)) throw new Error('Kit.boardPicture.areaRows: area "' + area.id + '" is of kind "' + area.kind + '", which has no row of areaLooks; the rows are ' + Object.keys(looks).join(', '));
      const tier = area.tier === undefined ? AREA_USUAL_TIER : area.tier;
      if (!Kit.boardGeometry.isRow(AREA_TIERS, tier)) throw new Error('Kit.boardPicture.areaRows: area "' + area.id + '" has tier "' + tier + '"; the tiers are ' + Object.keys(AREA_TIERS).join(', '));
      const edge = area.edge === undefined ? AREA_TIERS[tier].edge : area.edge;
      if (!AREA_EDGES.includes(edge)) throw new Error('Kit.boardPicture.areaRows: area "' + area.id + '" has edge "' + edge + '"; the edges are ' + AREA_EDGES.join(', '));
      const strength = typeof area.strength === 'number' ? Kit.math.clamp(area.strength, 0, 1) : 1;
      const row = { id: area.id, kind: area.kind, colour: area.colour || looks[area.kind].colour, tier, fill: AREA_TIERS[tier].fill, strength, edge, shape: area.shape || null };
      if (area.shape) return { ...row, loops: [], fillLoops: [] };
      if (area.within === undefined) {
        const loops = outlineOf(area.cells);
        return { ...row, loops, fillLoops: loops };
      }
      const inner = areas.slice(0, position).find((earlier) => earlier.id === area.within);
      if (!inner) throw new Error('Kit.boardPicture.areaRows: area "' + area.id + '" lies within "' + area.within + '", which is not an area before it; the ones before it are ' + (areas.slice(0, position).map((earlier) => earlier.id).join(', ') || 'none'));
      const band = bandOf(inner.cells, area.cells);
      return { ...row, loops: band.edge, fillLoops: band.fill };
    });
  };

  /**
   * The areas the overlays a page already hands in are drawn as: the reach of the piece whose turn it is, as an area of kind move, and
   * each area template, as an area of kind harm in the template's true shape. So the page of today needs no change.
   * @param {{reach: ?{cells: Cell[], strength: number}}} shapes  what overlayShapes gives
   * @param {Object} [options]  as areaRows
   * @returns {AreaRow[]}
   * @complexity as areaRows
   */
  const areaRowsOfOverlays = (shapes, options = {}) => areaRows(areasOfOverlays(shapes), options);
  /**
   * The area definitions of the overlays, before they are made into rows: so a page's own areas can lie round the reach (`within: 'reach'`).
   * @param {{reach: ?{cells: Cell[], strength: number}, templates?: Object[]}} shapes  what overlayShapes gives
   * @returns {Array<Object>}  areas as areaRows takes them
   * @complexity O(templates)
   */
  const areasOfOverlays = (shapes) => {
    const reach = shapes.reach ? [{ id: 'reach', cells: shapes.reach.cells, kind: 'move', tier: 'now', strength: shapes.reach.strength }] : [];
    const templates = (shapes.templates || []).map((template, index) => ({ id: 'template-' + index, cells: template.cells, kind: 'harm', tier: 'about', shape: template, colour: template.colour }));
    return [...reach, ...templates];
  };

  /**
   * The kit's tables a product may add rows to, by the prop of Kit.ui.Board that carries the product's rows.
   * @type {Object<string, Object<string, *>>}
   */
  const TABLES = { pieceStates: PIECE_STATES, terrainLooks: TERRAIN_LOOKS, figures: FIGURES, effectLooks: PIECE_EFFECTS, regionLooks: REGION_LOOKS, areaLooks: AREA_LOOKS };

  /**
   * The tables in force for a board: the product's rows laid over the kit's, table by table. A product that
   * hands only its own rows keeps every row of the kit's; a row of the same name replaces the kit's whole.
   * This is the one place the merge is made.
   * @param {Object<string, Object<string, *>|null|undefined>} [given]  the product's rows by prop name (the board's props, as they stand)
   * @param {Object<string, Object<string, *>>} [kit=TABLES]  the kit's tables by the same names; a caller adds tables of its own layer
   * @returns {Object<string, Object<string, *>>} one merged table for each name of `kit`
   * @complexity O(rows)
   * @example Kit.boardPicture.tablesFor({ pieceStates: { blessed: { label: 'blessed' } } }).pieceStates.turn.label // 'their turn'
   */
  const tablesFor = (given = {}, kit = TABLES) => Object.fromEntries(Object.keys(kit).map((name) => [name, { ...kit[name], ...(given[name] || {}) }]));

  Kit.boardPicture = {
    NAMES_SHOW, DEFAULT_NAMES_SHOW, revealOf,
    LAYERS, LIGHT, TERRAIN_LOOKS, PIECE_STATES, PIECE_EFFECTS, PIECE_EFFECT, REGION_LOOKS, AREA_LOOKS, AREA_TIERS, TARGET_LOOKS, FIGURES, DETAIL_BANDS, PING, TABLES, tablesFor,
    lightAt, isSeen, lookOf, lookGlows, detailFor, ground, walls, fog, veil, rimOf, seenRuns, seenOverlays, cellsShade, overlayShapes, gridLines, gridEdges, shadeTexels, softShade, rulerShape, pingRings, effectRows, pieceRows, regionRows, regionWords, areaRows, areasOfOverlays, areaRowsOfOverlays, edgePlaces, labelPlaces, isInside, cellLabel, seenRange, cut,
  };
})();
