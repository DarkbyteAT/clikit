/**
 * Kit viewer view: what one viewer is sent of a scene, made only from what that viewer may see.
 *
 * Owns:  Kit.viewerView: `RULES` (the kit's rule rows for common kinds of thing: pieces, doors, walls, regions,
 *        marks, notes, lights, each with the check of its own fields), `doorsRule` (the doors row over a set of
 *        door states, Kit.doors or a configured one, and who owns a door), `marksRule` (the marks row over a tiling,
 *        Kit.tiling), `NO_MAP_RULES` (the rows to lay for a game with no map), `rulesFor` (a caller's rows laid over
 *        them), `of` (one
 *        viewer's view of a scene), `remembered` (a viewer's memory, built from the views it was sent), `bytes` (a
 *        view as canonical JSON in UTF-8), `digest` (a short text for showing two byte strings are equal),
 *        `differences` (the paths at which two views differ) and `hiddenFrom` (what a viewer is not sent, for a
 *        referee's screen and for tests).
 * Does not own: sight or light (the caller hands in which cells the viewer sees now, and the light map), any rule
 *        of a game or any list of roles (who may see what is the rule rows and the viewer's owner names), who
 *        owns what (the caller hands in each viewer's owner names), door states and how each looks (Kit.doors),
 *        making a scene from a map or a map from a view (Kit.mapMake), sending, or drawing.
 *
 * The promise. A view is made only from the parts of a scene the viewer may see, so two scenes that differ only
 * in what the viewer may not see give that viewer equal views, and `bytes` gives equal views equal bytes. Equal
 * bytes are also equal in length, so the size of what is sent says nothing about hidden content either.
 *
 * Closed here (the caller need not mind them):
 * - A thing that is not shown leaves no trace: no entry, no blank, no count, no gap in a list, no field naming it.
 *   Every kind that has a rule is sent as a list, even an empty one, so whether a kind is present in the scene is
 *   not told either.
 * - List order and key order: every list of things is sorted by id, and `bytes` sorts object keys, so the order
 *   in which the scene's lists and objects were built never reaches the bytes.
 * - Fields: a shown thing carries only its rule's `fields` (and `ownedFields` for its owner). A field the thing
 *   lacks is left out and a field that is null is sent as null; numbers are written one way (-0 as 0), and
 *   undefined, NaN, Infinity, functions and class instances are refused, never silently changed.
 * - One check for every viewer. Every thing of a kind with a rule is copied as plain data once, and checked by its
 *   row (`check`: the kit's rows refuse a piece, door or light off the board, a mark whose points are not numbers,
 *   an owner that is not a text), refused when it has cells and none is on the board (as a memory's things are), and
 *   its cells, owner and look are worked out, all before anything about the
 *   viewer is read. So a bad thing anywhere in the scene, hidden or not, is refused for every viewer in the same
 *   words: it never gives its owner a view and breaks everyone else's. It is refused, not dropped, so the fault is
 *   found where it was made.
 * - Size: a piece's footprint is cut to the board before any of its cells is listed, so a piece given a huge size
 *   costs no more than one that covers the whole board.
 * - A kind with no rule is not sent at all (fail closed). With `kindWithoutRule: 'throw'` the call throws instead,
 *   naming the kind, so a missing row is found while developing. Kinds and rows are looked up by their own names
 *   only: a kind called "constructor", "toString" or "__proto__" is a kind like any other.
 * - Tiles: a cell not seen now and never sent before is null. Light is sent only for cells seen now. `board.light`
 *   is always sent: null when the scene has no light map.
 * - Owner names: a viewer owns only what its `owns` names. Its id is never an owner name, so a player cannot gain
 *   what an owner name owns by choosing that name as its id.
 * - The viewer is read once: its id, sees, owns and seesAll are copied at the entry and only the copy is read; a
 *   rule's functions are handed that copy (frozen), never the object the caller passed.
 * - Doors (the kit's row, doorsRule): a door's owner is what the row's ownerOf gives (the kit's row: the door's
 *   `owner` field when it is a text, else nobody). A viewer whose `owns` holds that name, and a referee, are sent the
 *   door's real state; anyone else is sent what that state looks like, as the door states in force say
 *   (Kit.doors.lookOf): the kit's locked door is sent as shut. A door with no owner is sent as it looks to every
 *   player. A door whose state is not one of those states is refused, in the same words for every viewer, so no
 *   state is sent that the states do not say how to show.
 * - Walls (the kit's row): a thin wall on a side of a cell stands on the cells either side of it, and is shown when
 *   one of them is seen; it is remembered. A wall has no id field, as a map holds it: its row's `idOf` names it by
 *   its boundary, and it is sent with only x, y, side and kind.
 * - Regions (the kit's row): what a viewer is told about a cell it does not see now never changes with the present.
 *   A region is in `things.regions` when one of its cells is seen now, its cells there cut to the cells seen now
 *   (`cutCells`), so the shape of a room past what is seen is not told. `lastSeen.regions` holds, for each region the
 *   viewer was sent before, the cells last sent that are not seen now, with the label and look last sent; a region
 *   with none of those is left out. `remembered` joins the two parts by id. So a region added, removed or changed
 *   only on cells the viewer does not see now changes no byte.
 * - Memory is built only from views, so it cannot hold anything the viewer was not sent. A memory names its viewer,
 *   and `of` refuses another viewer's memory. `of` checks a memory's whole shape: only its own keys, one tile a
 *   cell, each a text or null, each kind a list of things with ids of their own, each passing its row's check and
 *   standing on the board.
 * - A thing last seen on a cell that is seen now, and not shown now, is dropped from what is remembered: the viewer
 *   is looking at the place and it is not there.
 * - Lights are shown by the cell they stand on (the kit's row), not by the cells they light.
 *
 * The caller must mind:
 * - Owner names are set by whoever holds the scene, from its own record of who plays what, never taken from the
 *   viewer's own claim: `owns` is the whole of what a viewer may own, so list the viewer's own seat in it too.
 * - Light from lights the viewer is not shown. A light that is not shown is not sent, but the light level of every
 *   seen cell is, and that level is whatever the light map handed in holds. So a hidden light's glow on seen cells
 *   is told, and where the light stands can be worked out from it: four places of one hidden torch can give four
 *   different views. Many games want exactly that (the glow of a lamp round a corner). A game that wants no glow
 *   from lights the viewer is not shown builds the map it hands in from the lights that viewer is shown, one map a
 *   viewer: `const shown = Kit.viewerView.of({ ...scene, board: { ...scene.board, light: null } }, viewer).things.lights`,
 *   then `Kit.light.levels(grid, shown, { blocksSight })` (it takes any list of light rows), and the view is made
 *   with that map as `board.light`.
 * - Whether the scene has a light map is told (`board.light` is null without one). A game that turns light on and
 *   off for a reason the viewer may not know hands in a map every time (all bright for daylight).
 * - Errors. An error's words are for whoever holds the scene: they name kinds, ids and fields of things the viewer
 *   may not see. Never pass an error's text to a viewer; tell it only that its view could not be made.
 * - A refused thing stops every viewer's view until it is fixed, so check what a player hands in before it enters
 *   the scene (Kit.doors.cleaned for a door read from saved data).
 * - A memory is kept by whoever holds the scene, one for each viewer, and never taken from a viewer's machine.
 *   `of` checks its shape, but cannot tell a planted tile or thing from one that was sent.
 * - Ids are sent with every shown thing. An id that says what a thing is ("trap-3") gives that away once the thing
 *   is shown; use ids that say nothing ("t-81f2"). Names and labels are sent as they are, too. The board's size
 *   (w, h) is sent to everyone.
 * - A thing that straddles seen and unseen cells (a piece two cells a side) is shown whole when any of its cells is
 *   seen, with its real place and size. A caller that wants it shown only when every cell is seen writes `shown` as
 *   a function.
 * - A door between a seen and an unseen cell is shown (a cell beside it is seen); what lies past it is not.
 * - Door states of a game's own: configure them (Kit.doors.configured, each state saying what it looks like) and lay
 *   the doors row over them: `rules: { doors: Kit.viewerView.doorsRule(itsDoors) }`.
 * - Art: the kit has no row for art. A picture laid over cells shows what is drawn on every cell it covers, cells
 *   the viewer does not see included, so art is not sent (fail closed). A game that wants art sent adds a row, and
 *   chooses when a picture may show what it covers, such as `art: { cellsOf: (art) => the cells of its rectangle,
 *   shown: (art, viewer, isCellSeen) => true when every one of them is seen, fields: ['id', 'src', 'x', 'y', 'w',
 *   'h', 'opacity'] }`.
 * - Tilings. The scene's board may name its grid with `tiling` (a key of Kit.tiling.KINDS: 'square', 'hex-pointy' or
 *   'hex-flat'; absent is squares), and the view's board carries it. The kit's rows then read it: a piece's size is a
 *   block of cells, size by size in offset columns and rows from the piece's top-left cell, on any grid; a door or wall
 *   stands on a side of its cell, named as Kit.edges.sidesFor names the sides of that grid (north, east, south, west on
 *   squares; northeast, east, southeast, southwest, west, northwest on pointy hexagons; north, northeast, southeast,
 *   south, southwest, northwest on flat ones), and the cell across it is Kit.edges.cellAcross. A wall has no id field
 *   and is named by its cell and side: on squares the same boundary named from either side has one name; on hexagons
 *   the name is that of the side it is given on, so hand each wall once (Kit.mapMake rows already are). A game on
 *   another shape of cell replaces a row's cellsOf: `{ ...Kit.viewerView.RULES.pieces, cellsOf: (piece, board) => the
 *   cells it covers, cut to the board }`, and likewise for its doors and walls with its own sides.
 *   Marks take the tiling: the kit's row finds a point's cell on squares, and `Kit.viewerView.marksRule(tiling)` gives
 *   the row over another (Kit.tiling.hex()). Notes have no place; lights stand on a cell and regions list their
 *   cells, so both hold on any tiling.
 * - A game with no map (only cards and hands) passes a scene with no board: the view's board is null and no cell is
 *   seen. It lays `Kit.viewerView.NO_MAP_RULES`, which removes the kit's rows for things with a place, under its own:
 *   `rules: { ...Kit.viewerView.NO_MAP_RULES, cards }`. Without it a view holds an empty list for each map kind, and
 *   a thing of those kinds is refused, since it stands on no board.
 * - A thing with no place (an empty `cellsOf`) is never in sight: give its kind 'owned', 'always' or a function.
 * - A mark that reaches from seen into unseen cells is sent whole, every point of it.
 * - A remembered tile is what the viewer saw last. When the map changes there, the viewer keeps the old tile until
 *   it sees the cell again; that is the point of memory, but a page that wants changes told must send them.
 * - Absent and null: a field missing from one thing and null on another is sent as it is. Where that difference
 *   itself tells something, give every thing the field.
 * - A `shown` function, a `cellsOf`, an `idOf`, a `check` and a `seenAs` are the caller's code: whatever they read decides
 *   what is sent, and one that throws for one viewer and not another tells the difference.
 * - `fields` and `ownedFields` may be functions of (thing, viewer), so one kind sends different fields in different
 *   states: a card lying face up sends its face, face down only its back. Which names are sent is itself seen (a
 *   view holding `face` says the card is face up), so choose by state the viewer may know. And a thing keeps its id
 *   when it turns over or changes hands: a viewer who once saw a card's face knows that card again by its id when it
 *   lies face down. Give a card a new id when it is shuffled or passes out of sight, where that matters.
 * - Time: `of` takes longer for a scene with more things, hidden ones included. A viewer who can time the reply
 *   learns something of the hidden count; send at a fixed pace if that matters.
 * - A referee (`seesAll`) is sent every field of every thing of every kind that has a rule (a door's real state
 *   too), every tile and every light level; never a kind with no rule.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-viewer-view.js.
 *
 * @layer models
 * @needs core seeded doors sight tiling
 */
(() => {
  /**
   * @typedef {Object} SceneBoard
   * @property {number} w                     columns, a whole number from 1
   * @property {number} h                     rows, a whole number from 1
   * @property {Array<string|null>} tiles     one tile id a cell, the cell (x, y) at y * w + x; null for nothing there
   * @property {ArrayLike<number>|null} [light]  one brightness a cell, finite numbers, same indexing; absent or null: no light map
   */
  /**
   * @typedef {Object} Scene
   * @property {SceneBoard|null} [board]     absent or null for a game with no map: no cell is seen
   * @property {Object<string, Array<Object>>} things  lists of things by kind ('pieces', 'doors', ...). Every thing
   *   has an `id`, a text unique within its kind, unless its row names it with `idOf`
   */
  /**
   * @typedef {Object} Viewer
   * @property {string} id                    who this view is for; never an owner name
   * @property {ArrayLike<number>} [sees]     1 for each cell seen now, 0 for the rest (index y * w + x). Absent: sees nothing
   * @property {string[]} [owns]              every owner name this viewer speaks for (its own seat, a side, a team), set by
   *   whoever holds the scene. Absent: it owns nothing
   * @property {boolean} [seesAll]            a referee: sent everything
   */
  /**
   * @typedef {Object} BoardSize   the board's size, handed to a rule's cellsOf and check; 0 by 0 for a scene with no board
   * @property {number} w
   * @property {number} h
   * @property {string} [tiling]  the board's grid, a key of Kit.tiling.KINDS; absent: squares
   */
  /**
   * @typedef {'inSight'|'owned'|'ownedOrInSight'|'always'|'never'|function(Object, Viewer, function(number, number): boolean): boolean} ShownRule
   *   when a thing of the kind is sent. A function is asked (thing, viewer, isCellSeen) and returns true to send it
   */
  /**
   * @typedef {string[]|function(Object, Viewer): string[]} FieldNames   the names of the fields sent: a fixed list, or a
   *   function asked (thing, viewer) for one thing, so that one kind can send different fields in different states (a
   *   card's face while it lies face up, its back while it lies face down)
   */
  /**
   * @typedef {Object} KindRule   how one kind of thing is shown: a row
   * @property {function(Object, BoardSize): Array<{x: number, y: number}>} cellsOf  the cells it stands on or touches;
   *   empty for a thing with no place. When `remembers` is true it is also asked of the thing as it was sent, so it
   *   must work on the fields in `fields`
   * @property {ShownRule} shown
   * @property {FieldNames} fields            the only fields sent when it is shown (`id` is always sent, unless the row has idOf)
   * @property {FieldNames} [ownedFields]      more fields sent to its owner
   * @property {function(Object): (string|null)} [ownerOf]  the owner name of a thing, or null; absent: nothing is owned
   * @property {boolean} [remembers]          a viewer's memory keeps things of this kind where they were last seen
   * @property {function(Object, BoardSize): (string|null)} [check]  what is wrong with a thing, in words that follow its
   *   name ("stands at (9, 0), off a board 5 by 2; fix: ..."), or null for a good one. Asked once of every thing for
   *   the whole scene, and of things in a memory as they were sent, so it must pass the fields in `fields`
   * @property {function(Object): Object} [seenAs]  the thing as it looks to a viewer who does not own it (a locked door
   *   looks shut); it keeps its id. Absent: it looks as it is
   * @property {function(Object): string} [idOf]  the name of a thing that has no id field (a wall, by its boundary),
   *   unique within its kind; it is also asked of things as they were sent, so it must work on the fields in `fields`.
   *   Things of such a kind are sent without an id
   * @property {string[]} [cutCells]          fields holding lists of cells ({ x, y }) that are cut, for each viewer, to the
   *   cells it sees now (a region's cells). With `remembers`, lastSeen holds the thing as last sent with those fields
   *   cut to the cells not seen now (left out when they are all empty), and `remembered` joins the two parts by name
   */
  /**
   * @typedef {Object} ViewBoard
   * @property {number} w
   * @property {number} h
   * @property {Array<string|null>} tiles     the tile of each cell seen now or remembered; null for the rest
   * @property {string} [tiling]             the board's grid, as the scene named it; absent for squares
   * @property {number[]} seen                1 for each cell seen now, 0 for the rest
   * @property {Array<number|null>|null} light  the brightness of each cell seen now, null for the rest; null when the scene has no light map
   */
  /**
   * @typedef {Object} View   what one viewer is sent: plain data
   * @property {string} viewer                the viewer's id
   * @property {ViewBoard|null} board         null for a scene with no board
   * @property {Object<string, Array<Object>>} things    for each kind with a rule, the things shown now, cut to their fields, sorted by id
   * @property {Object<string, Array<Object>>} lastSeen  for each kind whose rule remembers, things not shown now as they
   *   were last sent, sorted by id; empty without a memory
   */
  /**
   * @typedef {Object} Memory   what a viewer has been sent before, from `remembered`
   * @property {string} viewer
   * @property {number} w
   * @property {number} h
   * @property {Array<string|null>} tiles     the last tile sent for each cell, null for a cell never sent
   * @property {Object<string, Array<Object>>} things  by kind, every thing as it was last sent
   */
  /**
   * @typedef {Object} ViewOptions
   * @property {Object<string, KindRule|null>} [rules]  rows laid over RULES (see rulesFor); null removes the kit's row
   * @property {Memory|null} [memory]        this viewer's memory, from `remembered`
   * @property {'drop'|'throw'} [kindWithoutRule='drop']  what to do with a kind in the scene that has no rule: leave it
   *   out of the view, or throw naming it (for development)
   */
  /**
   * @typedef {Object} Placed   one thing of the scene with what is worked out about it once, for every viewer
   * @property {Object} thing                  a plain copy of the thing
   * @property {Array<{x: number, y: number}>} cells   from its rule's cellsOf
   * @property {string|null} owner             from its rule's ownerOf
   * @property {Object} looks                  the thing as a viewer who does not own it sees it (seenAs)
   * @property {string} key                    its id, or what its row's idOf names it
   */

  const OPTION_NAMES = ['rules', 'memory', 'kindWithoutRule'];
  const KIND_WITHOUT_RULE = ['drop', 'throw'];
  /** The keys a memory has, as `remembered` makes it. */
  const MEMORY_KEYS = ['viewer', 'w', 'h', 'tiles', 'things'];
  /** How many hex digits a digest has: Kit.seeded.hasher gives a whole number below 2^53, which is 14 hex digits. */
  const DIGEST_HEX_DIGITS = 14;
  const HEX = 16;

  /** @param {string} name @param {string} message @returns {never} */
  const fail = (name, message) => {
    throw new Error('Kit.viewerView.' + name + ': ' + message);
  };
  /** Does a table hold this key as its own, not by way of Object.prototype ("constructor", "toString")? */
  const hasOwn = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
  /** A table's own value for a key, or undefined: never one it inherits. */
  const ownValue = (table, key) => (hasOwn(table, key) ? table[key] : undefined);
  const isTextList = (list) => Array.isArray(list) && list.every((name) => typeof name === 'string');
  /** A plain object (made by {} or JSON), as Kit.doors tells one: the kit's one test, so every file means the same. */
  const isPlainObject = Kit.doors.isPlainObject;
  const isArrayLike = (value) => Array.isArray(value) || ArrayBuffer.isView(value);
  const isAbsent = (value) => value === undefined || value === null;
  const describe = (value) => (value === null ? 'null' : Array.isArray(value) ? 'a list' : typeof value);
  /** A value in a problem's words: a text quoted, a number as it is, anything else by its kind. */
  const valueWords = (value) => (typeof value === 'string' ? JSON.stringify(value) : typeof value === 'number' || typeof value === 'boolean' ? String(value) : describe(value));
  /** Text order by UTF-16 code units: the same on every machine and in every locale, unlike localeCompare. */
  const byText = (first, second) => (first < second ? -1 : first > second ? 1 : 0);
  const byKey = (first, second) => byText(first.key, second.key);
  /** A thing's name within its kind: what its row's idOf gives, or its id. */
  const keyOf = (rule, thing) => (rule.idOf ? rule.idOf(thing) : thing.id);
  /** Is (x, y) a whole cell of a board of this size? */
  const isCellOf = (board, x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < board.w && y < board.h;

  // ---- the kit's rows: checks --------------------------------------------------------------------------------------

  /** The sides a door or wall can stand on, as Kit.doors names them; a door with no side fills its cell. */
  const SIDES = Kit.doors.SIDES;
  /** Is this board on hexagons: does it name a grid with six sides to a cell? */
  const isHexBoard = (board) => Boolean(board) && typeof board.tiling === 'string' && board.tiling !== 'square' && Kit.tiling.of(board.tiling).sides !== SIDES.length;
  /** The sides a door or wall can stand on on this board: the kit's four on squares, the six of the grid on hexagons. */
  const sidesOfBoard = (board) => (isHexBoard(board) ? Kit.edges.sidesFor(board.tiling) : SIDES);

  /**
   * The first problem a list of checks finds with a thing, or null. Each check is asked only while none has found one.
   * @param {Object} thing
   * @param {BoardSize} board
   * @param {Array<function(Object, BoardSize): (string|null)>} checks
   * @returns {string|null}
   */
  const firstProblem = (thing, board, checks) => {
    // A loop, not a map: a later check may read a field an earlier one found missing.
    for (const check of checks) {
      const problem = check(thing, board);
      if (problem !== null) return problem;
    }
    return null;
  };

  const ownerProblem = (thing) => (isAbsent(thing.owner) || typeof thing.owner === 'string' ? null : 'has owner ' + valueWords(thing.owner) + '; fix: give an owner name as text, or leave it out');
  const placeProblem = (thing, board) => {
    if (isCellOf(board, thing.x, thing.y)) return null;
    const at = 'stands at (' + valueWords(thing.x) + ', ' + valueWords(thing.y) + ')';
    if (board.w === 0) return at + ', and the scene has no board; fix: give the scene a board, or remove the kit\'s row for this kind (rules: { kind: null })';
    return at + ', off a board ' + board.w + ' by ' + board.h + '; fix: give the cell it stands on as whole numbers on the board';
  };
  const sizeProblem = (piece) => (isAbsent(piece.size) || (Number.isInteger(piece.size) && piece.size >= 1) ? null : 'has size ' + valueWords(piece.size) + '; fix: give a whole number of cells from 1, or leave it out');
  const sideProblem = (door, board) => {
    const sides = sidesOfBoard(board);
    return isAbsent(door.side) || sides.includes(door.side) ? null : 'has side ' + valueWords(door.side) + '; fix: use ' + sides.join(', ') + ', or leave it out for a door that fills its cell';
  };
  const isPoint = (point) => isPlainObject(point) && Number.isFinite(point.x) && Number.isFinite(point.y);
  const pointsProblem = (mark) => (Array.isArray(mark.points) && mark.points.every(isPoint) ? null : 'has points that are not a list of { x, y } with finite numbers; fix: give points: [{ x, y }, ...]');
  const isReach = (value) => Number.isFinite(value) && value >= 0;
  const reachProblem = (light) => (isReach(light.bright) && isReach(light.dim) ? null : 'has bright ' + valueWords(light.bright) + ' and dim ' + valueWords(light.dim) + '; fix: give each as cells, 0 or more, as Kit.light rows hold them');
  /**
   * Is a light's `gives` absent, or a plain object of texts (a level id by range)? Which ranges a light has and which
   * ids are levels are Kit.light's to say (Kit.light.problemOf, Kit.light.configured), so they are not checked here:
   * a range or level added to Kit.light needs no change to this row. This row checks only that what is sent is plain.
   */
  const givesProblem = (light) => {
    const gives = light.gives;
    if (gives === undefined) return null;
    const isLevelId = (level) => typeof level === 'string' && level !== '';
    const isGives = isPlainObject(gives) && Object.values(gives).every(isLevelId);
    return isGives ? null : 'has gives ' + (isPlainObject(gives) ? JSON.stringify(gives) : valueWords(gives)) + '; fix: give { range: a level id, ... } as Kit.light rows hold it ({ bright?: \'dim\', dim?: \'dark\' }), or leave it out';
  };
  const isOnProblem = (light) => (light.isOn === undefined || typeof light.isOn === 'boolean' ? null : 'has isOn ' + valueWords(light.isOn) + '; fix: true, false, or leave it out');

  // ---- the kit's rows: places and looks ----------------------------------------------------------------------------

  /** The owner of a thing in the kit's rows: its `owner` field when that is a text. */
  const ownerField = (thing) => (typeof thing.owner === 'string' ? thing.owner : null);
  /**
   * The cells a piece covers on the board: a square of `size` cells a side from its top-left cell (x, y), on a square
   * grid, as Kit.ui.Board places it, cut to the board before any cell is listed, so a huge size costs no more than the board's own cells.
   * @param {Object} piece
   * @param {BoardSize} board
   * @returns {Array<{x: number, y: number}>}
   * @complexity O(the cells it covers on the board), at most w x h
   */
  const footprintCells = (piece, board) => {
    const side = Number.isInteger(piece.size) && piece.size > 0 ? piece.size : 1;
    const firstColumn = Math.max(piece.x, 0);
    const firstRow = Math.max(piece.y, 0);
    const pastColumn = Math.min(piece.x + side, board.w);
    const pastRow = Math.min(piece.y + side, board.h);
    const cells = [];
    for (let y = firstRow; y < pastRow; y++) for (let x = firstColumn; x < pastColumn; x++) cells.push({ x, y });
    return cells;
  };
  /** Where a side of a cell leads: the cell across that boundary. */
  const ACROSS = { north: { x: 0, y: -1 }, south: { x: 0, y: 1 }, west: { x: -1, y: 0 }, east: { x: 1, y: 0 } };
  /**
   * The cell across a side of a cell, or null when the side is none of this board's sides.
   * @param {{x: number, y: number}} cell
   * @param {string} side
   * @param {BoardSize} board
   * @returns {{x: number, y: number}|null}
   */
  const cellAcrossOf = (cell, side, board) => {
    if (isHexBoard(board)) return sidesOfBoard(board).includes(side) ? Kit.edges.cellAcross(cell, side, board.tiling) : null;
    const across = ownValue(ACROSS, side);
    return across ? { x: cell.x + across.x, y: cell.y + across.y } : null;
  };
  /** The cells beside a door: its cell and the one across its side, or only its cell for a door that fills a cell. */
  const doorCells = (door, board) => {
    const across = cellAcrossOf(door, door.side, board);
    return across ? [{ x: door.x, y: door.y }, across] : [{ x: door.x, y: door.y }];
  };
  /**
   * The cells a thin wall stands on: the cell (x, y) and the one across its side, cut to the board (a wall on the
   * board's rim has only the one).
   */
  const wallCells = (wall, board) => {
    const across = cellAcrossOf(wall, wall.side, board);
    const cells = across ? [{ x: wall.x, y: wall.y }, across] : [{ x: wall.x, y: wall.y }];
    return cells.filter((cell) => isCellOf(board, cell.x, cell.y));
  };
  /**
   * The side of a boundary a wall is named by, and the step to the cell that names it so: the east side of (3, 2)
   * is the west side of (4, 2), and the south side of (3, 2) the north side of (3, 3).
   */
  const NAMED_FROM = { north: { side: 'north', x: 0, y: 0 }, west: { side: 'west', x: 0, y: 0 }, east: { side: 'west', x: 1, y: 0 }, south: { side: 'north', x: 0, y: 1 } };
  /**
   * A wall's name within its kind, from its boundary: the same boundary named from either side gives the same name.
   * @param {{x: number, y: number, side: string}} wall
   * @returns {string} such as "wall 4,2 west"
   */
  const wallId = (wall) => {
    const named = ownValue(NAMED_FROM, wall.side);
    return named ? 'wall ' + (wall.x + named.x) + ',' + (wall.y + named.y) + ' ' + named.side : 'wall ' + wall.x + ',' + wall.y + ' ' + wall.side;
  };
  const wallSideProblem = (wall, board) => {
    const sides = sidesOfBoard(board);
    return sides.includes(wall.side) ? null : 'has side ' + valueWords(wall.side) + '; fix: a wall stands on a side of its cell: ' + sides.join(', ');
  };
  const wallKindProblem = (wall) => (typeof wall.kind === 'string' && wall.kind !== '' ? null : 'has kind ' + valueWords(wall.kind) + '; fix: give the wall kind as text, as Kit.mapMake rows hold it');
  /** The cells a region covers, as it lists them. Its cells are checked first. */
  const regionCells = (region) => region.cells;
  const regionCellsProblem = (region, board) => {
    const isCell = (cell) => isPlainObject(cell) && isCellOf(board, cell.x, cell.y);
    return Array.isArray(region.cells) && region.cells.every(isCell) ? null : 'has cells that are not a list of { x, y } on the board; fix: give cells: [{ x, y }, ...], whole numbers on a board ' + board.w + ' by ' + board.h;
  };
  const labelProblem = (thing) => (isAbsent(thing.label) || typeof thing.label === 'string' ? null : 'has label ' + valueWords(thing.label) + '; fix: give the label as text, or leave it out');
  const lookProblem = (thing) => (isAbsent(thing.look) || typeof thing.look === 'string' ? null : 'has look ' + valueWords(thing.look) + '; fix: give the look as text, or leave it out');

  /**
   * The doors row over a set of door states: Kit.doors, or what Kit.doors.configured gave. A door's owner is what
   * ownerOf gives; a viewer whose owns holds it is sent the door's real state, and anyone else (a referee aside) the
   * state as the states say it looks (doors.lookOf: the kit's locked door looks shut). A door whose state is not one
   * of these states is refused, in the same words for every viewer.
   * @param {Object} doors   Kit.doors or a configured one: STATES, and lookOf(stateId) -> the id it looks like
   * @param {{ownerOf?: function(Object): (string|null)}} [options]  ownerOf(door) -> an owner name or null; default:
   *   the door's `owner` field when it is a text, else no owner
   * @returns {KindRule}
   * @throws when doors has no table of STATES, or an option is unknown or not a function
   * @complexity O(1)
   * @example rules: { doors: Kit.viewerView.doorsRule(Kit.doors.configured({ states: { ajar: { label: 'Ajar', blocksMove: false, blocksSight: false } } }), { ownerOf: (door) => (door.key ? 'key:' + door.key : null) }) }
   */
  const doorsRule = (doors, options = {}) => {
    if (!doors || typeof doors !== 'object' || !isPlainObject(doors.STATES)) fail('doorsRule', 'needs a set of doors with STATES; fix: pass Kit.doors, or what Kit.doors.configured returned');
    const ownerOf = doorOwnerOption(options);
    // Read when a door is checked, not here, so the row can be made before every part of the doors set is in place;
    // a doors set without lookOf refuses every door rather than send one it cannot say how to show.
    const lookOf = (stateId) => {
      if (typeof doors.lookOf !== 'function') fail('doorsRule', 'the doors set has no lookOf, so how a state looks is not known; fix: pass Kit.doors, or what Kit.doors.configured returned');
      return doors.lookOf(stateId);
    };
    const stateProblem = (door) => {
      if (typeof door.state === 'string' && hasOwn(doors.STATES, door.state) && typeof lookOf(door.state) === 'string') return null;
      return 'has state ' + valueWords(door.state) + ', which is not a door state in force; fix: use one of ' + Object.keys(doors.STATES).join(', ') + ', or add it with Kit.doors.configured({ states })';
    };
    return {
      cellsOf: doorCells,
      shown: 'inSight',
      fields: ['id', 'x', 'y', 'side', 'state', 'label'],
      remembers: true,
      ownerOf,
      check: (door, board) => firstProblem(door, board, [placeProblem, sideProblem, stateProblem]),
      seenAs: (door) => ({ ...door, state: lookOf(door.state) }),
    };
  };
  /** The names doorsRule's options may have. */
  const DOOR_OPTION_NAMES = ['ownerOf'];
  /** doorsRule's ownerOf, checked: the caller's function, or the door's owner field. */
  const doorOwnerOption = (options) => {
    if (!isPlainObject(options)) fail('doorsRule', 'the options are ' + describe(options) + '; fix: pass { ownerOf }, or leave them out');
    const unknown = Object.keys(options).find((name) => !DOOR_OPTION_NAMES.includes(name));
    if (unknown !== undefined) fail('doorsRule', 'unknown option "' + unknown + '"; fix: the options are ' + DOOR_OPTION_NAMES.join(', '));
    if (options.ownerOf === undefined) return ownerField;
    if (typeof options.ownerOf !== 'function') fail('doorsRule', 'ownerOf is ' + describe(options.ownerOf) + '; fix: give ownerOf(door) -> an owner name or null');
    return options.ownerOf;
  };
  /** The cell a thing stands on, from its x and y. */
  const standingCell = (thing) => [{ x: thing.x, y: thing.y }];
  const noPlace = () => [];
  /**
   * The marks row over a tiling (Kit.tiling.square(), Kit.tiling.hex(), ...): a mark (Kit.ui.Board's Mark) stands on
   * the cells its points lie in, as the tiling's cellAt finds them, and is its owner's, and anyone's who sees one of
   * those cells unless it is on the private layer (Kit.ui.Board's two words).
   * @param {{cellAt: function({x: number, y: number}): {x: number, y: number}}} tiling  from Kit.tiling
   * @returns {KindRule}
   * @throws when the tiling has no cellAt
   * @complexity O(1)
   * @example rules: { marks: Kit.viewerView.marksRule(Kit.tiling.hex()) }
   */
  const marksRule = (tiling) => {
    if (!tiling || typeof tiling.cellAt !== 'function') fail('marksRule', 'needs a tiling with cellAt; fix: pass Kit.tiling.square(), Kit.tiling.hex() or Kit.tiling.of(id)');
    // Its points are checked first (pointsProblem), so each is { x, y } of finite numbers here.
    const markCells = (mark) => mark.points.map((point) => {
      const cell = tiling.cellAt({ x: point.x, y: point.y });
      return { x: cell.x, y: cell.y };
    });
    const isMarkShown = (mark, viewer, isCellSeen) => {
      const isOwn = typeof mark.owner === 'string' && viewer.owns.includes(mark.owner);
      return isOwn || (mark.layer !== 'private' && markCells(mark).some((cell) => isCellSeen(cell.x, cell.y)));
    };
    return {
      cellsOf: markCells,
      shown: isMarkShown,
      fields: ['id', 'owner', 'colour', 'kind', 'points', 'width', 'text', 'layer'],
      ownerOf: ownerField,
      check: (mark, board) => firstProblem(mark, board, [pointsProblem, ownerProblem]),
    };
  };

  /**
   * The kit's rows for the common kinds of thing. Their fields are those Kit.ui.Board, Kit.doors and Kit.light read,
   * so a view's lists can be handed to them. A caller lays its own rows over these (rulesFor); a kind none names is
   * not sent.
   * @type {Object<string, KindRule>}
   */
  const RULES = {
    /**
     * A piece is its owner's, and anyone's whose sight reaches a cell it covers. Its bar and notes go to its owner
     * only. Its size is a square of cells (see footprintCells); a game on hexagons replaces cellsOf.
     */
    pieces: {
      cellsOf: footprintCells,
      shown: 'ownedOrInSight',
      fields: ['id', 'x', 'y', 'size', 'name', 'picture', 'glyph', 'figure', 'colour', 'states', 'facing', 'elevation', 'aura', 'owner'],
      ownedFields: ['bar', 'barLabel', 'note', 'badges'],
      ownerOf: ownerField,
      remembers: true,
      check: (piece, board) => firstProblem(piece, board, [placeProblem, sizeProblem, ownerProblem]),
    },
    /**
     * A Kit.doors row: on a side of a cell (side set) or filling a cell (no side), shown when a cell beside it is
     * seen. Its state is sent as it looks under Kit.doors (seenAs); its key never.
     */
    doors: doorsRule(Kit.doors),
    /**
     * A thin wall of a made map (Kit.mapMake): it stands on the cells either side of its boundary and is shown when
     * one of them is seen. It has no id field; idOf names it by its boundary.
     */
    walls: {
      cellsOf: wallCells,
      shown: 'inSight',
      fields: ['x', 'y', 'side', 'kind'],
      remembers: true,
      idOf: wallId,
      check: (wall, board) => firstProblem(wall, board, [placeProblem, wallSideProblem, wallKindProblem]),
    },
    /**
     * A named set of cells of a made map (a room). Shown when one of its cells is seen now, its cells cut to those;
     * the cells sent before and not seen now are in lastSeen as they were last sent.
     */
    regions: {
      cellsOf: regionCells,
      shown: 'inSight',
      fields: ['id', 'label', 'look', 'cells'],
      remembers: true,
      cutCells: ['cells'],
      check: (region, board) => firstProblem(region, board, [regionCellsProblem, labelProblem, lookProblem]),
    },
    /** A drawing on the board (Kit.ui.Board's Mark), its points found in their cells on squares. */
    marks: marksRule(Kit.tiling.square()),
    /** Words with no place on the board, for their owner alone. */
    notes: { cellsOf: noPlace, shown: 'owned', fields: ['id', 'owner', 'text'], ownerOf: ownerField, check: ownerProblem },
    /** A Kit.light row, shown by the cell it stands on, never by the cells it lights. */
    lights: {
      cellsOf: standingCell,
      shown: 'inSight',
      fields: ['id', 'x', 'y', 'bright', 'dim', 'gives', 'colour', 'isOn'],
      remembers: true,
      check: (light, board) => firstProblem(light, board, [placeProblem, reachProblem, isOnProblem, givesProblem]),
    },
  };

  /** How each named `shown` decides, from whether the viewer owns the thing and whether it is in sight now. */
  const SHOWN = {
    inSight: (asked) => asked.isInSight(),
    owned: (asked) => asked.isOwned,
    ownedOrInSight: (asked) => asked.isOwned || asked.isInSight(),
    always: () => true,
    never: () => false,
  };

  /**
   * Check one rule row and name its fault.
   * @param {string} kind
   * @param {*} row
   * @param {string} caller  the function name for the error
   * @returns {KindRule} the row as given
   */
  const checkedRule = (kind, row, caller) => {
    const where = 'the rule for "' + kind + '"';
    const isOptionalFunction = (value) => value === undefined || typeof value === 'function';
    const isFieldNames = (names) => isTextList(names) || typeof names === 'function';
    if (!isPlainObject(row)) fail(caller, where + ' is ' + describe(row) + '; fix: give { cellsOf, shown, fields }, or null to remove the kit\'s row');
    if (typeof row.cellsOf !== 'function') fail(caller, where + ' has no cellsOf function; fix: give cellsOf(thing, board) -> [{ x, y }], () => [] for a thing with no place');
    const isNamedShown = typeof row.shown === 'string' && hasOwn(SHOWN, row.shown);
    if (!isNamedShown && typeof row.shown !== 'function') fail(caller, where + ' has shown ' + JSON.stringify(row.shown) + '; fix: use ' + Object.keys(SHOWN).join(', ') + ' or a function(thing, viewer, isCellSeen)');
    if (!isFieldNames(row.fields)) fail(caller, where + ' has no list of fields; fix: give fields: [\'id\', ...], the only fields sent, or a function(thing, viewer) that returns them');
    if (row.ownedFields !== undefined && !isFieldNames(row.ownedFields)) fail(caller, where + ' has ownedFields that are not a list of names; fix: give a list of field names or a function(thing, viewer) that returns them, or leave it out');
    if (!isOptionalFunction(row.ownerOf)) fail(caller, where + ' has an ownerOf that is not a function; fix: give ownerOf(thing) -> an owner name or null');
    if (row.remembers !== undefined && typeof row.remembers !== 'boolean') fail(caller, where + ' has remembers ' + JSON.stringify(row.remembers) + '; fix: true or false');
    if (!isOptionalFunction(row.check)) fail(caller, where + ' has a check that is not a function; fix: give check(thing, board) -> words saying what is wrong, or null');
    if (!isOptionalFunction(row.seenAs)) fail(caller, where + ' has a seenAs that is not a function; fix: give seenAs(thing) -> the thing as it looks to a viewer who does not own it');
    checkNaming(row, where, caller);
    return row;
  };

  /** Check a row's idOf and cutCells, the parts that name a thing with no id and cut its cells. */
  const checkNaming = (row, where, caller) => {
    if (row.idOf !== undefined && typeof row.idOf !== 'function') fail(caller, where + ' has an idOf that is not a function; fix: give idOf(thing) -> its name within the kind, or leave it out for things with an id');
    if (row.cutCells !== undefined && !isTextList(row.cutCells)) fail(caller, where + ' has cutCells that are not a list of field names; fix: give the names of the fields that hold lists of cells, or leave it out');
  };

  /**
   * The rules in force: the caller's rows laid over the kit's, kind by kind. A row of the same kind replaces the
   * kit's whole; null removes it. Kinds are the rows' own keys, so a row read from JSON named "__proto__" or
   * "constructor" is a row like any other.
   * @param {Object<string, KindRule|null>} [given]
   * @returns {Object<string, KindRule>}
   * @throws when a row is not a rule row, naming the kind and the fix
   * @complexity O(kinds)
   * @example Kit.viewerView.rulesFor({ cards: { cellsOf: () => [], shown: 'owned', fields: ['id', 'face'], ownerOf: (card) => card.holder } })
   */
  const rulesFor = (given = {}) => {
    if (!isPlainObject(given)) fail('rulesFor', 'the rows are ' + describe(given) + '; fix: pass an object of rows by kind, such as { cards: { cellsOf, shown, fields } }');
    const laid = new Map([...Object.entries(RULES), ...Object.entries(given)]);
    const kept = [...laid].filter((entry) => entry[1] !== null);
    return Object.fromEntries(kept.map(([kind, row]) => [kind, checkedRule(kind, row, 'rulesFor')]));
  };

  // ---- plain data --------------------------------------------------------------------------------------------------

  /**
   * A copy of a value as plain JSON data, refusing anything that would not be written one way. Each key is read once.
   * @param {*} value
   * @param {string} path      where it is, for the error
   * @param {string} caller
   * @returns {*} strings, finite numbers (-0 as 0), booleans, null, lists and plain objects; a key whose value is undefined is left out
   * @complexity O(size of the value)
   */
  const plainCopy = (value, path, caller) => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) fail(caller, path + ' is ' + value + '; fix: send finite numbers only');
      return value === 0 ? 0 : value;
    }
    if (Array.isArray(value)) {
      return Array.from(value, (item, index) => {
        if (item === undefined) fail(caller, path + '[' + index + '] is undefined; fix: use null for an empty place in a list');
        return plainCopy(item, path + '[' + index + ']', caller);
      });
    }
    if (isPlainObject(value)) {
      const entries = Object.keys(value).map((key) => [key, value[key]]);
      const kept = entries.filter((entry) => entry[1] !== undefined);
      return Object.fromEntries(kept.map(([key, item]) => [key, plainCopy(item, path + '.' + key, caller)]));
    }
    return fail(caller, path + ' is ' + notPlainWords(value) + '; fix: hold plain data only: text, numbers, true or false, null, lists and plain objects');
  };
  /** What a value that is not plain data is, in words. */
  const notPlainWords = (value) => {
    if (value === undefined) return 'undefined';
    if (typeof value === 'object') return 'an object that is not plain data (' + (value.constructor && value.constructor.name) + ')';
    return 'a ' + typeof value;
  };

  // ---- checks at the entry: the scene, once for every viewer -------------------------------------------------------

  /**
   * The cells a rule says a thing stands on, checked.
   * @param {string} kind
   * @param {KindRule} rule
   * @param {Object} thing
   * @param {string} key      its name, for the error
   * @param {BoardSize} board
   * @param {string} caller
   * @returns {Array<{x: number, y: number}>}
   */
  const cellsOfThing = (kind, rule, thing, key, board, caller) => {
    const cells = rule.cellsOf(thing, board);
    const isCellList = Array.isArray(cells) && cells.every((cell) => cell !== null && typeof cell === 'object');
    if (!isCellList) fail(caller, 'cellsOf for "' + kind + '" gave ' + describe(cells) + ' for "' + key + '"; fix: return a list of { x, y }, empty for a thing with no place');
    return cells;
  };

  /**
   * What a rule's check says is wrong with a thing, or null.
   * @param {string} kind
   * @param {KindRule} rule
   * @param {Object} thing
   * @param {BoardSize} board
   * @param {string} caller
   * @returns {string|null}
   */
  const problemOf = (kind, rule, thing, board, caller) => {
    if (!rule.check) return null;
    const problem = rule.check(thing, board);
    if (problem !== null && problem !== undefined && typeof problem !== 'string') fail(caller, 'check for "' + kind + '" gave ' + describe(problem) + '; fix: return words saying what is wrong, or null');
    return problem || null;
  };

  /**
   * One thing of a kind with a rule, read once: a plain copy of it, checked to be a plain object with a name of its
   * own (its id, or what its row's idOf gives).
   * @param {string} kind
   * @param {KindRule} rule
   * @param {*} given
   * @param {number} index
   * @param {string} caller
   * @returns {{thing: Object, key: string}}
   */
  const copiedThing = (kind, rule, given, index, caller) => {
    if (!isPlainObject(given)) fail(caller, 'things.' + kind + '[' + index + '] is ' + describe(given) + '; fix: a thing is a plain object with an id');
    if (rule.idOf) {
      const thing = plainCopy(given, 'things.' + kind + '[' + index + ']', caller);
      return { thing, key: checkedKey(kind, rule, thing, 'things.' + kind + '[' + index + ']', caller) };
    }
    const id = given.id;
    if (typeof id !== 'string' || id === '') fail(caller, 'things.' + kind + '[' + index + '] has no id; fix: give every thing an id, a text unique within its kind');
    const thing = plainCopy(given, 'things.' + kind + '["' + id + '"]', caller);
    if (thing.id !== id) fail(caller, 'things.' + kind + '[' + index + '] gave another id when read again; fix: hold plain data, not getters');
    return { thing, key: id };
  };

  /** What a row's idOf names a thing, checked to be a text. */
  const checkedKey = (kind, rule, thing, where, caller) => {
    const key = rule.idOf(thing);
    if (typeof key !== 'string' || key === '') fail(caller, 'idOf for "' + kind + '" gave ' + describe(key) + ' for ' + where + '; fix: return a text that names the thing within its kind');
    return key;
  };

  /**
   * The things of one kind with a rule, each copied and checked, with what is worked out about it for every viewer:
   * its cells, its owner and how it looks to a viewer who does not own it.
   * @param {string} kind
   * @param {KindRule} rule
   * @param {Array} list
   * @param {BoardSize} board
   * @param {string} caller
   * @returns {Placed[]}
   * @throws naming the first bad thing; the words do not depend on any viewer
   * @complexity O(size of the things + their cells)
   */
  const placedThings = (kind, rule, list, board, caller) => {
    const keys = new Set();
    return list.map((given, index) => {
      const { thing, key } = copiedThing(kind, rule, given, index, caller);
      const name = 'things.' + kind + '["' + key + '"]';
      if (keys.has(key)) fail(caller, 'things.' + kind + ' holds ' + (rule.idOf ? '' : 'the id ') + '"' + key + '" twice; fix: give every thing of a kind its own ' + (rule.idOf ? 'place' : 'id'));
      keys.add(key);
      const problem = problemOf(kind, rule, thing, board, caller);
      if (problem !== null) fail(caller, name + ' ' + problem);
      const cells = cellsOfThing(kind, rule, thing, key, board, caller);
      // The same test a memory's things pass, so nothing is sent that a memory would then refuse.
      if (cells.length && !cells.some((cell) => isCellOf(board, cell.x, cell.y))) fail(caller, name + ' stands on no cell of the board; fix: put it on the board, or give it no cells (an empty cellsOf) for a thing with no place');
      const owner = rule.ownerOf ? rule.ownerOf(thing) : null;
      return { thing, key, cells, owner: typeof owner === 'string' ? owner : null, looks: looksOf(kind, rule, thing, key, caller) };
    });
  };

  /** A thing as it looks to a viewer who does not own it, from its rule's seenAs, checked to keep its name. */
  const looksOf = (kind, rule, thing, key, caller) => {
    if (!rule.seenAs) return thing;
    const looks = plainCopy(rule.seenAs(thing), 'seenAs for "' + kind + '" of "' + key + '"', caller);
    if (!isPlainObject(looks) || keyOf(rule, looks) !== key) fail(caller, 'seenAs for "' + kind + '" gave ' + describe(looks) + ' that is not "' + key + '"; fix: return the thing as it looks, keeping its id');
    return looks;
  };

  /** Check one list of a kind with no rule: every thing a plain object with an id of its own. Nothing else is read. */
  const checkThings = (kind, list, caller) => {
    const ids = new Set();
    list.forEach((thing, index) => {
      if (!isPlainObject(thing)) fail(caller, 'things.' + kind + '[' + index + '] is ' + describe(thing) + '; fix: a thing is a plain object with an id');
      if (typeof thing.id !== 'string' || thing.id === '') fail(caller, 'things.' + kind + '[' + index + '] has no id; fix: give every thing an id, a text unique within its kind');
      if (ids.has(thing.id)) fail(caller, 'things.' + kind + ' holds the id "' + thing.id + '" twice; fix: give every thing of a kind its own id');
      ids.add(thing.id);
    });
  };

  /**
   * Check a board and read it once. A scene with no board (a game with no map) has a board 0 by 0: no cell to see.
   * @param {*} board
   * @param {string} caller
   * @returns {{w: number, h: number, tiles: Array<string|null>, light: (number[]|null), hasBoard: boolean, tiling?: string}}
   * @complexity O(cells)
   */
  const checkedBoard = (board, caller) => {
    if (isAbsent(board)) return { w: 0, h: 0, tiles: [], light: null, hasBoard: false };
    if (!isPlainObject(board)) fail(caller, 'the scene\'s board is ' + describe(board) + '; fix: give board: { w, h, tiles }, or leave it out for a game with no map');
    const { w: columns, h: rows, tiles: givenTiles, light: givenLight, tiling } = board;
    if (!isAbsent(tiling) && !Object.prototype.hasOwnProperty.call(Kit.tiling.KINDS, tiling)) fail(caller, 'the board\'s tiling is ' + valueWords(tiling) + '; fix: use one of ' + Object.keys(Kit.tiling.KINDS).join(', ') + ', or leave it out for squares');
    const isSide = (side) => Number.isInteger(side) && side >= 1;
    if (!isSide(columns) || !isSide(rows)) fail(caller, 'the board is ' + columns + ' by ' + rows + '; fix: give w and h as whole numbers from 1');
    const cellCount = columns * rows;
    if (!Array.isArray(givenTiles) || givenTiles.length !== cellCount) fail(caller, 'the board has ' + (Array.isArray(givenTiles) ? givenTiles.length : 'no') + ' tiles for ' + cellCount + ' cells; fix: give one tile a cell, the cell (x, y) at y * w + x');
    const tiles = Array.from(givenTiles);
    const badTile = tiles.findIndex((tile) => tile !== null && typeof tile !== 'string');
    if (badTile >= 0) fail(caller, 'tile ' + badTile + ' is ' + describe(tiles[badTile]) + '; fix: a tile is a text id, or null for nothing there');
    return { w: columns, h: rows, tiles, light: checkedLight(givenLight, cellCount, caller), hasBoard: true, ...(isAbsent(tiling) ? {} : { tiling }) };
  };

  /** A board's light map read once and checked: null when there is none, else one finite brightness a cell. */
  const checkedLight = (givenLight, cellCount, caller) => {
    if (isAbsent(givenLight)) return null;
    const light = isArrayLike(givenLight) ? Array.from(/** @type {ArrayLike<number>} */ (givenLight)) : null;
    if (light === null || light.length !== cellCount) fail(caller, 'the board\'s light has ' + (light ? light.length : 'no') + ' entries for ' + cellCount + ' cells; fix: give one brightness a cell, or no light');
    if (!light.every(Number.isFinite)) fail(caller, 'the board\'s light holds a value that is not a finite number; fix: give a brightness a cell as a number');
    return light.map((level) => (level === 0 ? 0 : level));
  };

  /** The first place in a list that holds nothing at all (a hole), or -1. */
  const holeIn = (list) => {
    for (let index = 0; index < list.length; index++) if (!(index in list)) return index;
    return -1;
  };

  /**
   * Check a scene and work out, once and for every viewer, what the views are made from. Nothing here reads the
   * viewer, so a scene is refused, or not, in the same words for everyone.
   * @param {Scene} scene
   * @param {Map<string, KindRule>} rules
   * @param {'drop'|'throw'} kindWithoutRule
   * @param {string} caller
   * @returns {{w: number, h: number, tiles: Array<string|null>, light: (number[]|null), hasBoard: boolean, tiling?: string, placed: Map<string, Placed[]>, ids: Map<string, string[]>}}
   * @complexity O(cells + size of the things + their cells)
   */
  const checkedScene = (scene, rules, kindWithoutRule, caller) => {
    if (!isPlainObject(scene)) fail(caller, 'the scene is ' + describe(scene) + '; fix: pass { board: { w, h, tiles }, things: { kind: [...] } }');
    const { board: givenBoard, things: givenThings } = scene;
    const board = checkedBoard(givenBoard, caller);
    const things = givenThings === undefined ? {} : givenThings;
    if (!isPlainObject(things)) fail(caller, 'the scene\'s things are ' + describe(things) + '; fix: give things: { kind: [ { id, ... } ] }');
    const lists = new Map(Object.keys(things).map((kind) => [kind, things[kind]]));
    lists.forEach((list, kind) => {
      if (!Array.isArray(list)) fail(caller, 'things.' + kind + ' is ' + describe(list) + '; fix: give a list of things');
      // A hole (a list made with a gap, or a length set past its end) is skipped by map and forEach: refuse it here.
      const hole = holeIn(list);
      if (hole >= 0) fail(caller, 'things.' + kind + '[' + hole + '] is missing, a hole in the list; fix: give every place in the list a thing, or leave the place out');
    });
    const unruled = [...lists.keys()].filter((kind) => !rules.has(kind)).sort(byText);
    unruled.forEach((kind) => checkThings(kind, lists.get(kind), caller));
    if (unruled.length && kindWithoutRule === 'throw') fail(caller, 'the scene holds the kind(s) ' + unruled.join(', ') + ' with no rule, so they are not sent; fix: add a row for each in options.rules, or leave kindWithoutRule as \'drop\'');
    const size = { w: board.w, h: board.h, ...(board.tiling === undefined ? {} : { tiling: board.tiling }) };
    const ruled = [...lists.keys()].filter((kind) => rules.has(kind));
    const placed = new Map(ruled.map((kind) => [kind, placedThings(kind, rules.get(kind), lists.get(kind), size, caller)]));
    const idsOf = (kind) => (placed.has(kind) ? placed.get(kind).map((entry) => entry.key) : lists.get(kind).map((thing) => thing.id));
    const ids = new Map([...lists.keys()].map((kind) => [kind, idsOf(kind)]));
    return { ...board, placed, ids };
  };

  // ---- checks at the entry: the viewer, the memory, the options ----------------------------------------------------

  /**
   * @typedef {Object} Looker   the viewer as the view reads it: copied once at the entry
   * @property {string} id
   * @property {Viewer} viewer        a frozen copy { id, owns, seesAll }, handed to a rule's functions
   * @property {boolean} seesAll
   * @property {Uint8Array} seen      1 for each cell seen now
   * @property {Set<string>} owners   the owner names from `owns`, and nothing else
   */

  /**
   * Check a viewer and copy what the view reads of it. Each of its fields is read once, here; nothing after this
   * reads the object the caller passed.
   * @param {Viewer} viewer
   * @param {number} cellCount
   * @param {string} caller
   * @returns {Looker}
   * @complexity O(cells)
   */
  const checkedViewer = (viewer, cellCount, caller) => {
    if (!isPlainObject(viewer)) fail(caller, 'the viewer is ' + describe(viewer) + '; fix: pass { id, owns, sees }');
    const { id, sees, owns, seesAll } = viewer;
    if (typeof id !== 'string' || id === '') fail(caller, 'the viewer has no id; fix: give the viewer an id');
    if (seesAll !== undefined && typeof seesAll !== 'boolean') fail(caller, 'seesAll is ' + JSON.stringify(seesAll) + '; fix: true for a referee, or leave it out');
    const ownNames = owns === undefined ? [] : Array.isArray(owns) ? Array.from(owns) : null;
    if (!isTextList(ownNames)) fail(caller, 'owns is not a list of owner names; fix: give a list of texts, or leave it out');
    const isReferee = seesAll === true;
    const seen = new Uint8Array(cellCount);
    if (isReferee) seen.fill(1);
    else if (!isAbsent(sees)) seen.set(checkedSees(sees, cellCount, caller));
    // Frozen, so a rule's function cannot change what the rest of the view reads.
    Object.freeze(ownNames);
    const copy = Object.freeze({ id, owns: ownNames, seesAll: isReferee });
    return { id, viewer: copy, seesAll: isReferee, seen, owners: new Set(ownNames) };
  };

  /** A sight map read once and checked: one 1 or 0 a cell. */
  const checkedSees = (sees, cellCount, caller) => {
    const copy = isArrayLike(sees) ? Array.from(/** @type {ArrayLike<number>} */ (sees)) : null;
    if (copy === null || copy.length !== cellCount) fail(caller, 'sees has ' + (copy ? copy.length : 'no') + ' entries for ' + cellCount + ' cells; fix: give 1 or 0 a cell, the cell (x, y) at y * w + x');
    const badCell = copy.findIndex((value) => value !== 0 && value !== 1);
    if (badCell >= 0) fail(caller, 'sees[' + badCell + '] is ' + copy[badCell] + '; fix: 1 for a cell seen now, 0 for the rest (a light map is not a sight map)');
    return copy;
  };

  /**
   * Check a memory's whole shape against the scene, the rules and the viewer it is used for, and copy it once.
   * @param {*} memory
   * @param {{w: number, h: number, tiling?: string}} scene
   * @param {Map<string, KindRule>} rules
   * @param {string} viewerId
   * @param {string} caller
   * @returns {Memory|null}
   * @complexity O(cells + size of the memory + its things' cells)
   */
  const checkedMemory = (memory, scene, rules, viewerId, caller) => {
    if (isAbsent(memory)) return null;
    const notOne = 'fix: pass what Kit.viewerView.remembered returned, kept where the scene is held, or null';
    if (!isPlainObject(memory)) fail(caller, 'the memory is not one; ' + notOne);
    const copy = plainCopy(memory, 'memory', caller);
    const strange = Object.keys(copy).find((key) => !MEMORY_KEYS.includes(key));
    if (strange !== undefined) fail(caller, 'the memory holds "' + strange + '", which a memory does not have; ' + notOne);
    if (copy.viewer !== viewerId) fail(caller, 'the memory is ' + JSON.stringify(copy.viewer) + '\'s and the viewer is ' + JSON.stringify(viewerId) + '; fix: keep one memory a viewer');
    if (copy.w !== scene.w || copy.h !== scene.h) fail(caller, 'the memory is of a board ' + copy.w + ' by ' + copy.h + ' and the scene\'s is ' + scene.w + ' by ' + scene.h + '; fix: start a new memory (null) when the board changes size');
    const cellCount = scene.w * scene.h;
    if (!Array.isArray(copy.tiles) || copy.tiles.length !== cellCount) fail(caller, 'the memory has ' + (Array.isArray(copy.tiles) ? copy.tiles.length : 'no') + ' tiles for ' + cellCount + ' cells; ' + notOne);
    const badTile = copy.tiles.findIndex((tile) => tile !== null && typeof tile !== 'string');
    if (badTile >= 0) fail(caller, 'the memory\'s tile ' + badTile + ' is ' + describe(copy.tiles[badTile]) + '; ' + notOne);
    if (!isPlainObject(copy.things)) fail(caller, 'the memory has no things by kind; ' + notOne);
    const size = { w: scene.w, h: scene.h, ...(scene.tiling === undefined ? {} : { tiling: scene.tiling }) };
    Object.keys(copy.things).forEach((kind) => checkRemembered(kind, copy.things[kind], rules.get(kind), size, caller));
    return copy;
  };

  /** The name of a thing a memory holds: what its row's idOf gives, or its own id, which it must have. */
  const rememberedKey = (kind, rule, thing, where, caller) => {
    if (rule && rule.idOf && isPlainObject(thing)) return checkedKey(kind, rule, thing, where, caller);
    if (!isPlainObject(thing) || typeof thing.id !== 'string' || thing.id === '') fail(caller, where + ' has no id; fix: a memory holds things as they were sent');
    return thing.id;
  };

  /**
   * Check the things a memory holds of one kind: plain things with names of their own (an id, or what the row's idOf
   * gives), each good by its row and on the board.
   */
  const checkRemembered = (kind, list, rule, board, caller) => {
    const where = 'memory.things.' + kind;
    if (!Array.isArray(list)) fail(caller, where + ' is ' + describe(list) + '; fix: a memory holds a list a kind');
    const keys = new Set();
    list.forEach((thing, index) => {
      const isNamedByRow = Boolean(rule && rule.idOf) && isPlainObject(thing);
      const key = rememberedKey(kind, rule, thing, where + '[' + index + ']', caller);
      if (keys.has(key)) fail(caller, where + ' holds ' + (isNamedByRow ? '' : 'the id ') + '"' + key + '" twice; fix: a memory holds each thing once');
      keys.add(key);
      if (!rule) return;
      const problem = problemOf(kind, rule, thing, board, caller);
      if (problem !== null) fail(caller, where + '["' + key + '"] ' + problem);
      const cells = cellsOfThing(kind, rule, thing, key, board, caller);
      if (cells.length && !cells.some((cell) => isCellOf(board, cell.x, cell.y))) fail(caller, where + '["' + key + '"] stands off the board; fix: a memory holds only things that were sent');
    });
  };

  /** Read the options, refusing a misspelt name. The rules come back as a Map, so a kind is never found on Object.prototype. */
  const checkedOptions = (options, caller) => {
    if (!isPlainObject(options)) fail(caller, 'the options are ' + describe(options) + '; fix: pass { rules, memory, kindWithoutRule }, or nothing');
    const unknown = Object.keys(options).find((name) => !OPTION_NAMES.includes(name));
    if (unknown !== undefined) fail(caller, 'unknown option "' + unknown + '"; fix: the options are ' + OPTION_NAMES.join(', '));
    const kindWithoutRule = options.kindWithoutRule === undefined ? 'drop' : options.kindWithoutRule;
    if (!KIND_WITHOUT_RULE.includes(kindWithoutRule)) fail(caller, 'kindWithoutRule is ' + JSON.stringify(kindWithoutRule) + '; fix: \'drop\' or \'throw\'');
    const rules = new Map(Object.entries(rulesFor(options.rules === undefined ? {} : options.rules)));
    return { rules, memory: options.memory, kindWithoutRule };
  };

  // ---- one viewer's view -------------------------------------------------------------------------------------------

  /** Is (x, y) a cell of the board that the viewer sees now? A cell off the board, or not a whole cell, is never seen. */
  const seenTest = (width, height, seen) => (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height && seen[y * width + x] === 1;

  /** Is this thing owned by this viewer: is its owner one of the names the viewer's `owns` lists? */
  const isOwnedBy = (entry, looker) => entry.owner !== null && looker.owners.has(entry.owner);

  /**
   * Does the viewer get this thing now?
   * @param {KindRule} rule
   * @param {Placed} entry
   * @param {Looker} looker
   * @param {function(number, number): boolean} isCellSeen
   * @returns {boolean}
   */
  const isShown = (rule, entry, looker, isCellSeen) => {
    if (looker.seesAll) return true;
    if (typeof rule.shown === 'function') return rule.shown(entry.thing, looker.viewer, isCellSeen) === true;
    const asked = { isOwned: isOwnedBy(entry, looker), isInSight: () => entry.cells.some((cell) => isCellSeen(cell.x, cell.y)) };
    return SHOWN[rule.shown](asked);
  };

  /**
   * The field names a rule sends of one thing to one viewer: its list, or what its function gives for this thing.
   * @param {string} kind
   * @param {string} which    'fields' or 'ownedFields', for the error
   * @param {FieldNames} given
   * @param {Object} thing
   * @param {string} key      its name, for the error
   * @param {Viewer} viewer   the frozen copy
   * @param {string} caller
   * @returns {string[]}
   * @throws when a function gives anything but a list of names
   */
  const fieldNamesOf = (kind, which, given, thing, key, viewer, caller) => {
    const names = typeof given === 'function' ? given(thing, viewer) : given;
    if (!isTextList(names)) fail(caller, which + ' for "' + kind + '" gave ' + describe(names) + ' for "' + key + '"; fix: return a list of field names');
    return names;
  };

  /**
   * A shown thing cut to what this viewer is sent of it: every field for a referee; else its owner is sent the
   * thing as it is, anyone else the thing as it looks, each cut to its rule's fields, and the lists of cells its rule
   * names in cutCells cut to the cells this viewer sees now (sorted by row, then column).
   * @returns {Object}
   */
  const cutThing = (kind, rule, entry, looker, isCellSeen, caller) => {
    // The entry's thing is this call's own copy, so a referee is handed it as it is.
    if (looker.seesAll) return entry.thing;
    const isOwner = isOwnedBy(entry, looker);
    const source = isOwner ? entry.thing : entry.looks;
    const shared = fieldNamesOf(kind, 'fields', rule.fields, source, entry.key, looker.viewer, caller);
    const owned = isOwner && rule.ownedFields ? fieldNamesOf(kind, 'ownedFields', rule.ownedFields, source, entry.key, looker.viewer, caller) : [];
    // A thing named by its row's idOf has no id field to send.
    const names = new Set(rule.idOf ? [...shared, ...owned] : ['id', ...shared, ...owned]);
    const kept = [...names].filter((name) => hasOwn(source, name));
    const cut = rule.cutCells || [];
    const sentValue = (name) => (cut.includes(name) && Array.isArray(source[name]) ? cellsWhere(source[name], isCellSeen) : source[name]);
    return Object.fromEntries(kept.map((name) => [name, sentValue(name)]));
  };

  /** The cells of a list that pass a test, each once, sorted by row then column, so no other cell leaves a trace. */
  const cellsWhere = (cells, test) => {
    const known = cells.filter((cell) => isPlainObject(cell) && test(cell.x, cell.y));
    const byPlace = (first, second) => first.y - second.y || first.x - second.x;
    const once = new Map(known.map((cell) => [cell.x + ',' + cell.y, { x: cell.x, y: cell.y }]));
    return [...once.values()].sort(byPlace);
  };

  /**
   * The board as this viewer is sent it; null for a scene with no board.
   * @returns {ViewBoard|null}
   * @complexity O(cells)
   */
  const boardFor = (scene, looker, memory) => {
    if (!scene.hasBoard) return null;
    const isSeen = (index) => looker.seen[index] === 1;
    const tiles = scene.tiles.map((tile, index) => (isSeen(index) ? tile : memory ? memory.tiles[index] : null));
    const light = scene.light === null ? null : scene.light.map((level, index) => (isSeen(index) ? level : null));
    return { w: scene.w, h: scene.h, ...(scene.tiling === undefined ? {} : { tiling: scene.tiling }), tiles, seen: Array.from(looker.seen), light };
  };

  /**
   * The things of one kind that a memory holds, are not shown now, and are not on a cell the viewer looks at now. For
   * a row with cutCells: every thing the memory holds, its cut fields cut to the cells not seen now, left out when
   * they are all empty, whether it is shown now or not (its part on cells seen now is in things).
   * @complexity O(remembered things x their cells + shown things)
   */
  const lastSeenOf = (kind, rule, memory, shownKeys, board, isCellSeen, caller) => {
    const given = memory ? ownValue(memory.things, kind) : undefined;
    const held = Array.isArray(given) ? given.map((thing) => ({ thing, key: keyOf(rule, thing) })) : [];
    if (rule.cutCells) return unseenParts(rule, held, isCellSeen);
    const isLookedAt = (entry) => cellsOfThing(kind, rule, entry.thing, entry.key, board, caller).some((cell) => isCellSeen(cell.x, cell.y));
    return held.filter((entry) => !shownKeys.has(entry.key) && !isLookedAt(entry)).sort(byKey).map((entry) => entry.thing);
  };

  /**
   * The parts of remembered things that lie on cells not seen now: each cut field cut to those cells, a thing left out
   * when every cut field is empty, sorted by name. Read only from the memory and the cells seen now, never the scene.
   */
  const unseenParts = (rule, held, isCellSeen) => {
    const isUnseen = (x, y) => !isCellSeen(x, y);
    const cutOf = (thing) => {
      const cutFields = rule.cutCells.filter((name) => Array.isArray(thing[name])).map((name) => [name, cellsWhere(thing[name], isUnseen)]);
      return { ...thing, ...Object.fromEntries(cutFields) };
    };
    const hasCells = (thing) => rule.cutCells.some((name) => Array.isArray(thing[name]) && thing[name].length > 0);
    return held.map((entry) => ({ thing: cutOf(entry.thing), key: entry.key })).filter((entry) => hasCells(entry.thing)).sort(byKey).map((entry) => entry.thing);
  };

  /**
   * A view, the checked scene it was made from, and the names of the things sent by kind (hiddenFrom reads them).
   * @returns {{view: View, checked: Object, sentKeys: Map<string, Set<string>>}}
   */
  const viewAndScene = (scene, viewer, options, caller) => {
    const { rules, memory: givenMemory, kindWithoutRule } = checkedOptions(options, caller);
    // Everything about the scene is checked and worked out before the viewer is read.
    const checked = checkedScene(scene, rules, kindWithoutRule, caller);
    const looker = checkedViewer(viewer, checked.w * checked.h, caller);
    const memory = checkedMemory(givenMemory, checked, rules, looker.id, caller);
    const isCellSeen = seenTest(checked.w, checked.h, looker.seen);
    const size = { w: checked.w, h: checked.h, ...(checked.tiling === undefined ? {} : { tiling: checked.tiling }) };
    const kinds = [...rules.keys()].sort(byText);
    const shownOf = (kind) => {
      const rule = rules.get(kind);
      const entries = checked.placed.get(kind) || [];
      return entries.filter((entry) => isShown(rule, entry, looker, isCellSeen)).sort(byKey);
    };
    const shown = new Map(kinds.map((kind) => [kind, shownOf(kind)]));
    const sentOf = (kind) => shown.get(kind).map((entry) => cutThing(kind, rules.get(kind), entry, looker, isCellSeen, caller));
    const things = new Map(kinds.map((kind) => [kind, sentOf(kind)]));
    const sentKeys = new Map(kinds.map((kind) => [kind, new Set(shown.get(kind).map((entry) => entry.key))]));
    const remembering = kinds.filter((kind) => rules.get(kind).remembers === true);
    const lastSeenOfKind = (kind) => lastSeenOf(kind, rules.get(kind), memory, sentKeys.get(kind), size, isCellSeen, caller);
    const lastSeen = new Map(remembering.map((kind) => [kind, lastSeenOfKind(kind)]));
    const view = { viewer: looker.id, board: boardFor(checked, looker, memory), things: Object.fromEntries(things), lastSeen: Object.fromEntries(lastSeen) };
    return { view, checked, sentKeys };
  };

  /**
   * One viewer's view of a scene: plain data made only from what that viewer may see.
   * @param {Scene} scene
   * @param {Viewer} viewer
   * @param {ViewOptions} [options]
   * @returns {View}
   * @throws when the scene, a thing, the viewer, a memory, a rule or an option is malformed, naming the fix; with
   *   kindWithoutRule 'throw', when the scene holds a kind that has no rule. The words are for whoever holds the
   *   scene: never pass them to a viewer
   * @complexity O(cells + size of the things + things x their cells + things log things) time and space; a kit
   *   piece's cells are cut to the board, so at most w x h each
   * @example
   * const view = Kit.viewerView.of(scene, { id: 'ann', sees: seenMask, owns: ['ann', 'blue'] }, { memory });
   * send(Kit.viewerView.bytes(view));
   * memory = Kit.viewerView.remembered(memory, view);
   */
  const of = (scene, viewer, options = {}) => viewAndScene(scene, viewer, options, 'of').view;

  /** Check that a value is a view as `of` makes them. */
  const checkView = (view, caller) => {
    const isBoard = view && (view.board === null || (isPlainObject(view.board) && Array.isArray(view.board.tiles)));
    const isView = isPlainObject(view) && typeof view.viewer === 'string' && isBoard && isPlainObject(view.things) && isPlainObject(view.lastSeen);
    if (!isView) fail(caller, 'the view is not one; fix: pass what Kit.viewerView.of returned');
  };

  /**
   * A viewer's memory after it was sent a view: the tiles it has been sent, and every thing as last sent. Built only
   * from views, never from a scene, so it cannot hold anything the viewer was not sent. A kind whose row cuts cells
   * (`cutCells`, the kit's regions) is held as one thing a name: its part sent now and its part in lastSeen joined,
   * the cut cells of both together and every other field as sent now.
   * @param {Memory|null|undefined} memory  the memory the view was made with (only its viewer is checked: the view already holds what it remembered)
   * @param {View} view                     from `of`, made with that memory
   * @param {{rules?: Object<string, KindRule|null>}} [options]  the rows the view was made with (rulesFor), so the
   *   rows that cut cells are known; default the kit's
   * @returns {Memory} a new memory
   * @throws when the view is not one, the memory is another viewer's, or an option is unknown
   * @complexity O(cells + things in the view)
   * @example memory = Kit.viewerView.remembered(memory, Kit.viewerView.of(scene, viewer, { memory, rules }), { rules });
   */
  const remembered = (memory, view, options = {}) => {
    checkView(view, 'remembered');
    if (!isAbsent(memory) && (!isPlainObject(memory) || memory.viewer !== view.viewer)) fail('remembered', 'the memory is not this viewer\'s; fix: keep one memory a viewer, starting from null');
    if (!isPlainObject(options) || Object.keys(options).some((name) => name !== 'rules')) fail('remembered', 'the options are not { rules }; fix: pass the rules the view was made with, or nothing');
    const rules = new Map(Object.entries(rulesFor(options.rules === undefined ? {} : options.rules)));
    const kinds = [...new Set([...Object.keys(view.things), ...Object.keys(view.lastSeen)])].sort(byText);
    const listOf = (table, kind) => {
      const list = ownValue(table, kind);
      return Array.isArray(list) ? list : [];
    };
    const things = Object.fromEntries(kinds.map((kind) => [kind, plainCopy(heldOf(rules.get(kind), listOf(view.things, kind), listOf(view.lastSeen, kind)), 'view.things.' + kind, 'remembered')]));
    const board = view.board === null ? { w: 0, h: 0, tiles: [] } : view.board;
    return { viewer: view.viewer, w: board.w, h: board.h, tiles: plainCopy(board.tiles, 'view.board.tiles', 'remembered'), things };
  };

  /**
   * What a memory holds of one kind: the things sent now and those last seen, one order whatever order they came in.
   * For a row that cuts cells, the two parts of one name are joined (joinedParts).
   */
  const heldOf = (rule, sentNow, lastSeen) => {
    // A thing with no id and no row to name it is placed by its canonical text, so a memory has one order.
    const nameOf = (thing) => {
      if (rule && rule.idOf && isPlainObject(thing)) return rule.idOf(thing);
      return isPlainObject(thing) && typeof thing.id === 'string' ? thing.id : canonicalText(thing, 'view.things');
    };
    const named = (list) => list.map((thing) => ({ thing, key: nameOf(thing) }));
    if (rule && rule.cutCells) return joinedParts(rule, named(sentNow), named(lastSeen));
    return [...named(sentNow), ...named(lastSeen)].sort(byKey).map((entry) => entry.thing);
  };

  /** Two parts of the things of a kind that cuts cells, joined by name: the cut cells together, the rest as sent now. */
  const joinedParts = (rule, sentNow, lastSeen) => {
    const byName = new Map(lastSeen.map((entry) => [entry.key, entry.thing]));
    sentNow.forEach((entry) => {
      const before = byName.get(entry.key);
      if (!before) {
        byName.set(entry.key, entry.thing);
        return;
      }
      const joinedFields = rule.cutCells.filter((name) => Array.isArray(entry.thing[name]) || Array.isArray(before[name])).map((name) => [name, cellsWhere([...(before[name] || []), ...(entry.thing[name] || [])], () => true)]);
      byName.set(entry.key, { ...before, ...entry.thing, ...Object.fromEntries(joinedFields) });
    });
    return [...byName].map(([key, thing]) => ({ key, thing })).sort(byKey).map((entry) => entry.thing);
  };

  // ---- bytes and comparing -----------------------------------------------------------------------------------------

  /**
   * A value as canonical JSON text: keys sorted, lists in their order, numbers written one way.
   * @param {*} value
   * @param {string} path
   * @returns {string}
   * @complexity O(size of the value), plus sorting each object's keys
   */
  const canonicalText = (value, path) => {
    if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) fail('bytes', path + ' is ' + value + '; fix: views hold finite numbers only');
      return JSON.stringify(value === 0 ? 0 : value);
    }
    if (Array.isArray(value)) {
      const items = Array.from(value, (item, index) => {
        if (item === undefined) fail('bytes', path + '[' + index + '] is undefined; fix: use null for an empty place');
        return canonicalText(item, path + '[' + index + ']');
      });
      return '[' + items.join(',') + ']';
    }
    if (isPlainObject(value)) {
      const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort(byText);
      return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonicalText(value[key], path + '.' + key)).join(',') + '}';
    }
    return fail('bytes', path + ' is ' + (value === undefined ? 'undefined' : 'not plain data') + '; fix: pass a view from Kit.viewerView.of');
  };

  /**
   * A view as canonical JSON in UTF-8: object keys sorted, lists in the order `of` gives, no undefined, numbers
   * written one way. Equal views give equal bytes, and so bytes of equal length, whatever order the scene's lists
   * and objects were built in.
   * @param {View} view  or any plain data
   * @returns {Uint8Array}
   * @throws when the value holds something that is not plain data (a function, undefined in a list, NaN)
   * @complexity O(size of the view)
   * @example socket.send(Kit.viewerView.bytes(Kit.viewerView.of(scene, viewer)));
   */
  const bytes = (view) => new TextEncoder().encode(canonicalText(view, 'view'));

  /**
   * A short hex text of some bytes, for showing on a screen that two byte strings are equal. A plain,
   * non-cryptographic hash (Kit.seeded.hasher, 53 bits): two different byte strings share a digest about once in
   * 10^15 pairs by chance, and anyone can make two that share one on purpose. Never use it to prove anything to
   * someone who might cheat; compare the bytes for that.
   * @param {Uint8Array} data  from `bytes`
   * @returns {string} 14 hex digits
   * @throws when given anything but a Uint8Array
   * @complexity O(bytes)
   * @example Kit.viewerView.digest(Kit.viewerView.bytes(view)) // '0a3f19c2e4b871'
   */
  const digest = (data) => {
    if (!(data instanceof Uint8Array)) fail('digest', 'needs a Uint8Array (got ' + describe(data) + '); fix: pass what Kit.viewerView.bytes returned');
    const hasher = Kit.seeded.hasher();
    hasher.reset();
    data.forEach(hasher.absorb);
    // The length too, so a run of zero bytes added at the end changes the digest.
    hasher.absorb(data.length);
    return hasher.value().toString(HEX).padStart(DIGEST_HEX_DIGITS, '0');
  };

  /** Is every item of both lists an object with a text id, so they can be matched by id? */
  const isListOfThings = (first, second) => [...first, ...second].every((item) => isPlainObject(item) && typeof item.id === 'string');

  /**
   * Walk two values and collect the paths at which they differ.
   * @param {*} first
   * @param {*} second
   * @param {string} path
   * @param {string[]} found  paths found so far (added to)
   * @returns {string[]} found
   */
  const collectDifferences = (first, second, path, found) => {
    if (Array.isArray(first) && Array.isArray(second)) {
      if (isListOfThings(first, second)) {
        const byIdOf = (list) => new Map(list.map((item) => [item.id, item]));
        const firstById = byIdOf(first), secondById = byIdOf(second);
        const ids = [...new Set([...firstById.keys(), ...secondById.keys()])].sort(byText);
        ids.forEach((id) => collectDifferences(firstById.get(id), secondById.get(id), path + '[id=' + id + ']', found));
        return found;
      }
      const length = Math.max(first.length, second.length);
      for (let index = 0; index < length; index++) collectDifferences(first[index], second[index], path + '[' + index + ']', found);
      return found;
    }
    if (isPlainObject(first) && isPlainObject(second)) {
      const keys = [...new Set([...Object.keys(first), ...Object.keys(second)])].sort(byText);
      keys.forEach((key) => collectDifferences(first[key], second[key], path ? path + '.' + key : key, found));
      return found;
    }
    const isSame = first === second || (Number.isNaN(first) && Number.isNaN(second));
    if (!isSame) found.push(path);
    return found;
  };

  /**
   * The paths at which two views differ, such as 'things.pieces[id=scout].x' or 'board.tiles[12]', for a test's
   * message and for a screen. Lists of things are matched by id, other lists by place.
   * @param {View} first
   * @param {View} second
   * @returns {string[]} sorted paths; empty when the views are equal
   * @complexity O(size of the views)
   * @example Kit.viewerView.differences(before, after) // ['things.pieces[id=guard].x']
   */
  const differences = (first, second) => collectDifferences(first, second, '', []);

  /**
   * What a viewer is not sent: the ids (or idOf names), by kind, of things not shown now (a thing remembered but not in sight is
   * listed, since what is sent of it is the past), every id of a kind with no rule, and the cells not seen now
   * (a remembered tile is the past too). For a referee's screen and for tests; it is never part of a view.
   * @param {Scene} scene
   * @param {Viewer} viewer
   * @param {ViewOptions} [options]  the options the view is made with
   * @returns {{things: Object<string, string[]>, cells: Array<{x: number, y: number}>}} only kinds with something hidden are listed
   * @complexity as `of`
   * @example Kit.viewerView.hiddenFrom(scene, { id: 'ref', seesAll: true }) // { things: {}, cells: [] }
   */
  const hiddenFrom = (scene, viewer, options = {}) => {
    const { view, checked, sentKeys } = viewAndScene(scene, viewer, { ...options, kindWithoutRule: 'drop' }, 'hiddenFrom');
    const hiddenOf = (kind) => {
      const sent = sentKeys.get(kind) || new Set();
      return checked.ids.get(kind).filter((id) => !sent.has(id)).sort(byText);
    };
    const hidden = [...checked.ids.keys()].sort(byText).map((kind) => [kind, hiddenOf(kind)]).filter((entry) => entry[1].length);
    // A cell not seen now is not sent as it is now: a remembered tile is the past.
    const board = view.board === null ? { w: 0, seen: [] } : view.board;
    const cells = board.seen.flatMap((isSeen, index) => (isSeen === 1 ? [] : [{ x: index % board.w, y: Math.floor(index / board.w) }]));
    return { things: Object.fromEntries(hidden), cells };
  };

  /**
   * The rows a game with no map lays under its own: every kit row for a thing with a place removed, so a view holds
   * only the game's own kinds and the kit's notes.
   * @example Kit.viewerView.of({ things: { cards, notes } }, viewer, { rules: { ...Kit.viewerView.NO_MAP_RULES, cards: cardRow } })
   */
  const NO_MAP_RULES = Object.freeze({ pieces: null, doors: null, walls: null, regions: null, lights: null, marks: null });

  Kit.viewerView = { RULES, SHOWN_RULES: Object.keys(SHOWN), NO_MAP_RULES, doorsRule, marksRule, rulesFor, of, remembered, bytes, digest, differences, hiddenFrom };
})();
