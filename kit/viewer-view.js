/**
 * Kit viewer view: what one viewer is sent of a scene, made only from what that viewer may see.
 *
 * Owns:  Kit.viewerView: `RULES` (the kit's rule rows for common kinds of thing: pieces, doors, marks, notes,
 *        lights), `rulesFor` (a caller's rows laid over them), `of` (one viewer's view of a scene), `remembered`
 *        (a viewer's memory, built from the views it was sent), `bytes` (a view as canonical JSON in UTF-8),
 *        `digest` (a short text for showing two byte strings are equal), `differences` (the paths at which two
 *        views differ) and `hiddenFrom` (what a viewer is not sent, for a referee's screen and for tests).
 * Does not own: sight or light (the caller hands in which cells the viewer sees now), any rule of a game or any
 *        list of roles (who may see what is the rule rows and the viewer's owner names), sending, or drawing.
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
 * - A kind with no rule is not sent at all (fail closed). With `kindWithoutRule: 'throw'` the call throws instead,
 *   naming the kind, so a missing row is found while developing.
 * - Tiles: a cell not seen now and never sent before is null. Light is sent only for cells seen now, so a light that
 *   stands on an unseen cell is not told, though the level of the seen cell it lights is (the caller's light map
 *   already holds that).
 * - Memory is built only from views, so it cannot hold anything the viewer was not sent. A memory names its viewer,
 *   and `of` refuses another viewer's memory.
 * - A thing last seen on a cell that is seen now, and not shown now, is dropped from what is remembered: the viewer
 *   is looking at the place and it is not there.
 * - Lights are shown by the cell they stand on (the kit's row), not by the cells they light.
 *
 * The caller must mind:
 * - Ids are sent with every shown thing. An id that says what a thing is ("trap-3") gives that away once the thing
 *   is shown; use ids that say nothing ("t-81f2"). The board's size (w, h) is sent to everyone.
 * - A thing that straddles seen and unseen cells (a piece two cells a side) is shown whole when any of its cells is
 *   seen, with its real place and size. A caller that wants it shown only when every cell is seen writes `shown` as
 *   a function.
 * - A door between a seen and an unseen cell is shown (a cell beside it is seen); what lies past it is not.
 * - A thing with no place (an empty `cellsOf`) is never in sight: give its kind 'owned', 'always' or a function.
 * - A mark that reaches from seen into unseen cells is sent whole, every point of it.
 * - A remembered tile is what the viewer saw last. When the map changes there, the viewer keeps the old tile until
 *   it sees the cell again; that is the point of memory, but a page that wants changes told must send them.
 * - Absent and null: a field missing from one thing and null on another is sent as it is. Where that difference
 *   itself tells something, give every thing the field.
 * - A `shown` function and a `cellsOf` are the caller's code: whatever they read decides what is sent.
 * - `fields` and `ownedFields` may be functions of (thing, viewer), so one kind sends different fields in different
 *   states: a card lying face up sends its face, face down only its back. Which names are sent is itself seen (a
 *   view holding `face` says the card is face up), so choose by state the viewer may know. And a thing keeps its id
 *   when it turns over or changes hands: a viewer who once saw a card's face knows that card again by its id when it
 *   lies face down. Give a card a new id when it is shuffled or passes out of sight, where that matters.
 * - Time: `of` takes longer for a scene with more things, hidden ones included. A viewer who can time the reply
 *   learns something of the hidden count; send at a fixed pace if that matters.
 * - A referee (`seesAll`) is sent every field of every thing of every kind that has a rule.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-viewer-view.js.
 *
 * @layer models
 * @needs core seeded
 */
(() => {
  /**
   * @typedef {Object} SceneBoard
   * @property {number} w                     columns, a whole number from 1
   * @property {number} h                     rows, a whole number from 1
   * @property {Array<string|null>} tiles     one tile id a cell, the cell (x, y) at y * w + x; null for nothing there
   * @property {ArrayLike<number>} [light]    one brightness a cell, finite numbers, same indexing
   */
  /**
   * @typedef {Object} Scene
   * @property {SceneBoard} board
   * @property {Object<string, Array<Object>>} things  lists of things by kind ('pieces', 'doors', ...). Every thing
   *   has an `id`, a text unique within its kind
   */
  /**
   * @typedef {Object} Viewer
   * @property {string} id                    who this view is for
   * @property {ArrayLike<number>} [sees]     1 for each cell seen now, 0 for the rest (index y * w + x). Absent: sees nothing
   * @property {string[]} [owns]              more owner names this viewer speaks for (a side, a team, a seat), besides its own id
   * @property {boolean} [seesAll]            a referee: sent everything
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
   * @property {function(Object): Array<{x: number, y: number}>} cellsOf  the cells it stands on or touches; empty for a
   *   thing with no place. When `remembers` is true it is also asked of the thing as it was sent, so it must work on
   *   the fields in `fields`
   * @property {ShownRule} shown
   * @property {FieldNames} fields            the only fields sent when it is shown (`id` is always sent)
   * @property {FieldNames} [ownedFields]      more fields sent to its owner
   * @property {function(Object): (string|null)} [ownerOf]  the owner name of a thing, or null; absent: nothing is owned
   * @property {boolean} [remembers]          a viewer's memory keeps things of this kind where they were last seen
   */
  /**
   * @typedef {Object} ViewBoard
   * @property {number} w
   * @property {number} h
   * @property {Array<string|null>} tiles     the tile of each cell seen now or remembered; null for the rest
   * @property {number[]} seen                1 for each cell seen now, 0 for the rest
   * @property {Array<number|null>} [light]   the brightness of each cell seen now, null for the rest; only when the scene has light
   */
  /**
   * @typedef {Object} View   what one viewer is sent: plain data
   * @property {string} viewer                the viewer's id
   * @property {ViewBoard} board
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

  const OPTION_NAMES = ['rules', 'memory', 'kindWithoutRule'];
  const KIND_WITHOUT_RULE = ['drop', 'throw'];
  /** How many hex digits a digest has: Kit.seeded.hasher gives a whole number below 2^53, which is 14 hex digits. */
  const DIGEST_HEX_DIGITS = 14;
  const HEX = 16;

  /** @param {string} name @param {string} message @returns {never} */
  const fail = (name, message) => {
    throw new Error('Kit.viewerView.' + name + ': ' + message);
  };
  const isTextList = (list) => Array.isArray(list) && list.every((name) => typeof name === 'string');
  const isPlainObject = (value) => value !== null && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
  const isArrayLike = (value) => Array.isArray(value) || ArrayBuffer.isView(value);
  const describe = (value) => (value === null ? 'null' : Array.isArray(value) ? 'a list' : typeof value);
  /** Text order by UTF-16 code units: the same on every machine and in every locale, unlike localeCompare. */
  const byText = (first, second) => (first < second ? -1 : first > second ? 1 : 0);
  const byId = (first, second) => byText(first.id, second.id);

  // ---- rows --------------------------------------------------------------------------------------------------------

  /** The owner of a thing in the kit's rows: its `owner` field when that is a text. */
  const ownerField = (thing) => (typeof thing.owner === 'string' ? thing.owner : null);
  /** The cells a piece covers: `size` cells a side from its top-left cell (x, y), as Kit.ui.Board places it. */
  const footprintCells = (piece) => {
    const side = Number.isInteger(piece.size) && piece.size > 0 ? piece.size : 1;
    const cells = [];
    for (let row = 0; row < side; row++) for (let column = 0; column < side; column++) cells.push({ x: piece.x + column, y: piece.y + row });
    return cells;
  };
  /** Where a side of a cell leads: the cell across that boundary. */
  const ACROSS = { north: { x: 0, y: -1 }, south: { x: 0, y: 1 }, west: { x: -1, y: 0 }, east: { x: 1, y: 0 } };
  /** The cells beside a door: its cell and the one across its side, or only its cell for a door that fills a cell. */
  const doorCells = (door) => {
    const across = ACROSS[door.side];
    return across ? [{ x: door.x, y: door.y }, { x: door.x + across.x, y: door.y + across.y }] : [{ x: door.x, y: door.y }];
  };
  /** The cells a mark's points lie in: a point (3.5, 2.5) is in cell (3, 2). */
  const markCells = (mark) => (Array.isArray(mark.points) ? mark.points.map((point) => ({ x: Math.floor(point.x), y: Math.floor(point.y) })) : []);
  /** The cell a thing stands on, from its x and y (fractions allowed). */
  const standingCell = (thing) => [{ x: Math.floor(thing.x), y: Math.floor(thing.y) }];
  const noPlace = () => [];
  /** A mark is its owner's, and anyone's who sees it unless it is on the private layer (Kit.ui.Board's two words). */
  const isMarkShown = (mark, viewer, isCellSeen) => {
    const isOwn = typeof mark.owner === 'string' && (mark.owner === viewer.id || (viewer.owns || []).includes(mark.owner));
    return isOwn || (mark.layer !== 'private' && markCells(mark).some((cell) => isCellSeen(cell.x, cell.y)));
  };

  /**
   * The kit's rows for the common kinds of thing. Their fields are those Kit.ui.Board reads, so a view's lists can be
   * handed to the board. A caller lays its own rows over these (rulesFor); a kind none names is not sent.
   * @type {Object<string, KindRule>}
   */
  const RULES = {
    /** A piece is its owner's, and anyone's whose sight reaches a cell it covers. Its bar and notes go to its owner only. */
    pieces: {
      cellsOf: footprintCells,
      shown: 'ownedOrInSight',
      fields: ['id', 'x', 'y', 'size', 'name', 'picture', 'glyph', 'figure', 'colour', 'states', 'facing', 'elevation', 'aura', 'owner'],
      ownedFields: ['bar', 'barLabel', 'note', 'badges'],
      ownerOf: ownerField,
      remembers: true,
    },
    /** A door on a side of a cell (side set) or filling a cell (no side), shown when a cell beside it is seen. */
    doors: { cellsOf: doorCells, shown: 'inSight', fields: ['id', 'x', 'y', 'side', 'isOpen', 'label'], remembers: true },
    /** A drawing on the board (Kit.ui.Board's Mark). */
    marks: { cellsOf: markCells, shown: isMarkShown, fields: ['id', 'owner', 'colour', 'kind', 'points', 'width', 'text', 'layer'], ownerOf: ownerField },
    /** Words with no place on the board, for their owner alone. */
    notes: { cellsOf: noPlace, shown: 'owned', fields: ['id', 'owner', 'text'], ownerOf: ownerField },
    /** A light, shown by the cell it stands on, never by the cells it lights. */
    lights: { cellsOf: standingCell, shown: 'inSight', fields: ['id', 'x', 'y', 'radius', 'colour', 'flicker'], remembers: true },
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
    if (!isPlainObject(row)) fail(caller, where + ' is ' + describe(row) + '; fix: give { cellsOf, shown, fields }, or null to remove the kit\'s row');
    if (typeof row.cellsOf !== 'function') fail(caller, where + ' has no cellsOf function; fix: give cellsOf(thing) -> [{ x, y }], () => [] for a thing with no place');
    const isNamedShown = typeof row.shown === 'string' && Object.prototype.hasOwnProperty.call(SHOWN, row.shown);
    if (!isNamedShown && typeof row.shown !== 'function') fail(caller, where + ' has shown ' + JSON.stringify(row.shown) + '; fix: use ' + Object.keys(SHOWN).join(', ') + ' or a function(thing, viewer, isCellSeen)');
    const isFieldNames = (names) => isTextList(names) || typeof names === 'function';
    if (!isFieldNames(row.fields)) fail(caller, where + ' has no list of fields; fix: give fields: [\'id\', ...], the only fields sent, or a function(thing, viewer) that returns them');
    if (row.ownedFields !== undefined && !isFieldNames(row.ownedFields)) fail(caller, where + ' has ownedFields that are not a list of names; fix: give a list of field names or a function(thing, viewer) that returns them, or leave it out');
    if (row.ownerOf !== undefined && typeof row.ownerOf !== 'function') fail(caller, where + ' has an ownerOf that is not a function; fix: give ownerOf(thing) -> an owner name or null');
    if (row.remembers !== undefined && typeof row.remembers !== 'boolean') fail(caller, where + ' has remembers ' + JSON.stringify(row.remembers) + '; fix: true or false');
    return row;
  };

  /**
   * The rules in force: the caller's rows laid over the kit's, kind by kind. A row of the same kind replaces the
   * kit's whole; null removes it.
   * @param {Object<string, KindRule|null>} [given]
   * @returns {Object<string, KindRule>}
   * @throws when a row is not a rule row, naming the kind and the fix
   * @complexity O(kinds)
   * @example Kit.viewerView.rulesFor({ cards: { cellsOf: () => [], shown: 'owned', fields: ['id', 'face'], ownerOf: (card) => card.holder } })
   */
  const rulesFor = (given = {}) => {
    if (!isPlainObject(given)) fail('rulesFor', 'the rows are ' + describe(given) + '; fix: pass an object of rows by kind, such as { cards: { cellsOf, shown, fields } }');
    const laid = { ...RULES, ...given };
    const kept = Object.keys(laid).filter((kind) => laid[kind] !== null);
    return Object.fromEntries(kept.map((kind) => [kind, checkedRule(kind, laid[kind], 'rulesFor')]));
  };

  // ---- plain data --------------------------------------------------------------------------------------------------

  /**
   * A copy of a value as plain JSON data, refusing anything that would not be written one way.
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
      const keys = Object.keys(value).filter((key) => value[key] !== undefined);
      return Object.fromEntries(keys.map((key) => [key, plainCopy(value[key], path + '.' + key, caller)]));
    }
    return fail(caller, path + ' is ' + (value === undefined ? 'undefined' : typeof value === 'object' ? 'an object that is not plain data (' + (value.constructor && value.constructor.name) + ')' : 'a ' + typeof value) + '; fix: hold plain data only: text, numbers, true or false, null, lists and plain objects');
  };

  // ---- checks at the entry -----------------------------------------------------------------------------------------

  /**
   * Check a scene and give back what the view is made from.
   * @param {Scene} scene
   * @param {string} caller
   * @returns {{w: number, h: number, tiles: Array<string|null>, light: (ArrayLike<number>|null), things: Object<string, Array<Object>>}}
   * @complexity O(cells + things)
   */
  const checkedScene = (scene, caller) => {
    if (!isPlainObject(scene)) fail(caller, 'the scene is ' + describe(scene) + '; fix: pass { board: { w, h, tiles }, things: { kind: [...] } }');
    const board = scene.board;
    if (!isPlainObject(board)) fail(caller, 'the scene has no board; fix: give board: { w, h, tiles }');
    const isSide = (side) => Number.isInteger(side) && side >= 1;
    if (!isSide(board.w) || !isSide(board.h)) fail(caller, 'the board is ' + board.w + ' by ' + board.h + '; fix: give w and h as whole numbers from 1');
    const cellCount = board.w * board.h;
    if (!Array.isArray(board.tiles) || board.tiles.length !== cellCount) fail(caller, 'the board has ' + (Array.isArray(board.tiles) ? board.tiles.length : 'no') + ' tiles for ' + cellCount + ' cells; fix: give one tile a cell, the cell (x, y) at y * w + x');
    const badTile = board.tiles.findIndex((tile) => tile !== null && typeof tile !== 'string');
    if (badTile >= 0) fail(caller, 'tile ' + badTile + ' is ' + describe(board.tiles[badTile]) + '; fix: a tile is a text id, or null for nothing there');
    const light = board.light === undefined || board.light === null ? null : board.light;
    if (light !== null && (!isArrayLike(light) || light.length !== cellCount)) fail(caller, 'the board\'s light has ' + (isArrayLike(light) ? light.length : 'no') + ' entries for ' + cellCount + ' cells; fix: give one brightness a cell, or no light');
    if (light !== null && !Array.from(light).every(Number.isFinite)) fail(caller, 'the board\'s light holds a value that is not a finite number; fix: give a brightness a cell as a number');
    const things = scene.things === undefined ? {} : scene.things;
    if (!isPlainObject(things)) fail(caller, 'the scene\'s things are ' + describe(things) + '; fix: give things: { kind: [ { id, ... } ] }');
    Object.keys(things).forEach((kind) => checkThings(kind, things[kind], caller));
    return { w: board.w, h: board.h, tiles: board.tiles, light, things };
  };

  /** Check one kind's list: every thing a plain object with an id of its own. */
  const checkThings = (kind, list, caller) => {
    if (!Array.isArray(list)) fail(caller, 'things.' + kind + ' is ' + describe(list) + '; fix: give a list of things');
    const ids = new Set();
    list.forEach((thing, index) => {
      if (!isPlainObject(thing)) fail(caller, 'things.' + kind + '[' + index + '] is ' + describe(thing) + '; fix: a thing is a plain object with an id');
      if (typeof thing.id !== 'string' || thing.id === '') fail(caller, 'things.' + kind + '[' + index + '] has no id; fix: give every thing an id, a text unique within its kind');
      if (ids.has(thing.id)) fail(caller, 'things.' + kind + ' holds the id "' + thing.id + '" twice; fix: give every thing of a kind its own id');
      ids.add(thing.id);
    });
  };

  /**
   * Check a viewer and give back what the view reads of it.
   * @param {Viewer} viewer
   * @param {number} cellCount
   * @param {string} caller
   * @returns {{viewer: Viewer, seen: Uint8Array, owners: Set<string>}}
   * @complexity O(cells)
   */
  const checkedViewer = (viewer, cellCount, caller) => {
    if (!isPlainObject(viewer)) fail(caller, 'the viewer is ' + describe(viewer) + '; fix: pass { id, sees }');
    if (typeof viewer.id !== 'string' || viewer.id === '') fail(caller, 'the viewer has no id; fix: give the viewer an id');
    if (viewer.seesAll !== undefined && typeof viewer.seesAll !== 'boolean') fail(caller, 'seesAll is ' + JSON.stringify(viewer.seesAll) + '; fix: true for a referee, or leave it out');
    if (viewer.owns !== undefined && !(Array.isArray(viewer.owns) && viewer.owns.every((name) => typeof name === 'string'))) fail(caller, 'owns is not a list of owner names; fix: give a list of texts, or leave it out');
    const seen = new Uint8Array(cellCount);
    if (viewer.seesAll === true) seen.fill(1);
    else if (viewer.sees !== undefined && viewer.sees !== null) {
      if (!isArrayLike(viewer.sees) || viewer.sees.length !== cellCount) fail(caller, 'sees has ' + (isArrayLike(viewer.sees) ? viewer.sees.length : 'no') + ' entries for ' + cellCount + ' cells; fix: give 1 or 0 a cell, the cell (x, y) at y * w + x');
      const sees = Array.from(viewer.sees);
      const badCell = sees.findIndex((value) => value !== 0 && value !== 1);
      if (badCell >= 0) fail(caller, 'sees[' + badCell + '] is ' + sees[badCell] + '; fix: 1 for a cell seen now, 0 for the rest (a light map is not a sight map)');
      seen.set(sees);
    }
    return { viewer, seen, owners: new Set([viewer.id, ...(viewer.owns || [])]) };
  };

  /** Check a memory against the scene and the viewer it is used for. */
  const checkMemory = (memory, scene, viewer, caller) => {
    if (memory === undefined || memory === null) return null;
    if (!isPlainObject(memory) || !Array.isArray(memory.tiles) || !isPlainObject(memory.things)) fail(caller, 'the memory is not one; fix: pass what Kit.viewerView.remembered returned, or null');
    if (memory.viewer !== viewer.id) fail(caller, 'the memory is ' + JSON.stringify(memory.viewer) + '\'s and the viewer is ' + JSON.stringify(viewer.id) + '; fix: keep one memory a viewer');
    if (memory.w !== scene.w || memory.h !== scene.h) fail(caller, 'the memory is of a board ' + memory.w + ' by ' + memory.h + ' and the scene\'s is ' + scene.w + ' by ' + scene.h + '; fix: start a new memory (null) when the board changes size');
    return memory;
  };

  /** Read the options, refusing a misspelt name. */
  const checkedOptions = (options, caller) => {
    if (!isPlainObject(options)) fail(caller, 'the options are ' + describe(options) + '; fix: pass { rules, memory, kindWithoutRule }, or nothing');
    const unknown = Object.keys(options).find((name) => !OPTION_NAMES.includes(name));
    if (unknown !== undefined) fail(caller, 'unknown option "' + unknown + '"; fix: the options are ' + OPTION_NAMES.join(', '));
    const kindWithoutRule = options.kindWithoutRule === undefined ? 'drop' : options.kindWithoutRule;
    if (!KIND_WITHOUT_RULE.includes(kindWithoutRule)) fail(caller, 'kindWithoutRule is ' + JSON.stringify(kindWithoutRule) + '; fix: \'drop\' or \'throw\'');
    return { rules: rulesFor(options.rules === undefined ? {} : options.rules), memory: options.memory, kindWithoutRule };
  };

  // ---- one viewer's view -------------------------------------------------------------------------------------------

  /**
   * The cells a rule says a thing stands on, checked.
   * @param {string} kind
   * @param {KindRule} rule
   * @param {Object} thing
   * @param {string} caller
   * @returns {Array<{x: number, y: number}>}
   */
  const cellsOfThing = (kind, rule, thing, caller) => {
    const cells = rule.cellsOf(thing);
    if (!Array.isArray(cells)) fail(caller, 'cellsOf for "' + kind + '" gave ' + describe(cells) + ' for "' + thing.id + '"; fix: return a list of { x, y }, empty for a thing with no place');
    return cells;
  };

  /** Is (x, y) a cell of the board that the viewer sees now? A cell off the board, or not a whole cell, is never seen. */
  const seenTest = (width, height, seen) => (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height && seen[y * width + x] === 1;

  /** Is this thing owned by this viewer: is its owner the viewer's id or one of the names it speaks for? */
  const isOwnedBy = (rule, thing, owners) => {
    const owner = rule.ownerOf ? rule.ownerOf(thing) : null;
    return typeof owner === 'string' && owners.has(owner);
  };

  /**
   * Does the viewer get this thing now?
   * @returns {boolean}
   */
  const isShown = (kind, rule, thing, looker, isCellSeen, caller) => {
    if (looker.viewer.seesAll === true) return true;
    const asked = {
      isOwned: isOwnedBy(rule, thing, looker.owners),
      isInSight: () => cellsOfThing(kind, rule, thing, caller).some((cell) => cell && isCellSeen(cell.x, cell.y)),
    };
    if (typeof rule.shown === 'function') return rule.shown(thing, looker.viewer, isCellSeen) === true;
    return SHOWN[rule.shown](asked);
  };

  /**
   * The field names a rule sends of one thing to one viewer: its list, or what its function gives for this thing.
   * @param {string} kind
   * @param {string} which    'fields' or 'ownedFields', for the error
   * @param {FieldNames} given
   * @param {Object} thing
   * @param {Viewer} viewer
   * @param {string} caller
   * @returns {string[]}
   * @throws when a function gives anything but a list of names
   */
  const fieldNamesOf = (kind, which, given, thing, viewer, caller) => {
    const names = typeof given === 'function' ? given(thing, viewer) : given;
    if (!isTextList(names)) fail(caller, which + ' for "' + kind + '" gave ' + describe(names) + ' for "' + thing.id + '"; fix: return a list of field names');
    return names;
  };

  /** A shown thing cut to what this viewer is sent of it: every field for a referee, else its rule's fields. */
  const cutThing = (kind, rule, thing, looker, caller) => {
    if (looker.viewer.seesAll === true) return plainCopy(thing, 'things.' + kind + '["' + thing.id + '"]', caller);
    const isOwner = isOwnedBy(rule, thing, looker.owners);
    const shared = fieldNamesOf(kind, 'fields', rule.fields, thing, looker.viewer, caller);
    const owned = isOwner && rule.ownedFields ? fieldNamesOf(kind, 'ownedFields', rule.ownedFields, thing, looker.viewer, caller) : [];
    const names = new Set(['id', ...shared, ...owned]);
    const kept = [...names].filter((name) => Object.prototype.hasOwnProperty.call(thing, name) && thing[name] !== undefined);
    return Object.fromEntries(kept.map((name) => [name, plainCopy(thing[name], 'things.' + kind + '["' + thing.id + '"].' + name, caller)]));
  };

  /**
   * The board as this viewer is sent it.
   * @returns {ViewBoard}
   * @complexity O(cells)
   */
  const boardFor = (scene, looker, memory) => {
    const tiles = scene.tiles.map((tile, index) => (looker.seen[index] === 1 ? tile : memory ? memory.tiles[index] : null));
    const board = { w: scene.w, h: scene.h, tiles: tiles.map((tile) => (tile === undefined ? null : tile)), seen: Array.from(looker.seen) };
    if (scene.light === null) return board;
    const light = Array.from(scene.light, (level, index) => (looker.seen[index] === 1 ? plainCopy(level, 'board.light[' + index + ']', 'of') : null));
    return { ...board, light };
  };

  /**
   * The things of one kind that a memory holds, are not shown now, and are not on a cell the viewer looks at now.
   * @complexity O(remembered things x their cells + shown things)
   */
  const lastSeenOf = (kind, rule, memory, shownIds, isCellSeen, caller) => {
    const held = memory && Array.isArray(memory.things[kind]) ? memory.things[kind] : [];
    const isLookedAt = (thing) => cellsOfThing(kind, rule, thing, caller).some((cell) => cell && isCellSeen(cell.x, cell.y));
    return held.filter((thing) => !shownIds.has(thing.id) && !isLookedAt(thing)).map((thing) => plainCopy(thing, 'memory.things.' + kind, caller)).sort(byId);
  };

  /**
   * One viewer's view of a scene: plain data made only from what that viewer may see.
   * @param {Scene} scene
   * @param {Viewer} viewer
   * @param {ViewOptions} [options]
   * @returns {View}
   * @throws when the scene, the viewer, a rule or an option is malformed, naming the fix; with kindWithoutRule 'throw',
   *   when the scene holds a kind that has no rule
   * @complexity O(cells + things x cells each + things log things) time and space
   * @example
   * const view = Kit.viewerView.of(scene, { id: 'ann', sees: seenMask, owns: ['blue'] }, { memory });
   * send(Kit.viewerView.bytes(view));
   * memory = Kit.viewerView.remembered(memory, view);
   */
  const of = (scene, viewer, options = {}) => {
    const { rules, memory: givenMemory, kindWithoutRule } = checkedOptions(options, 'of');
    const checked = checkedScene(scene, 'of');
    const looker = checkedViewer(viewer, checked.w * checked.h, 'of');
    const memory = checkMemory(givenMemory, checked, viewer, 'of');
    const unruled = Object.keys(checked.things).filter((kind) => !rules[kind]).sort(byText);
    if (unruled.length && kindWithoutRule === 'throw') fail('of', 'the scene holds the kind(s) ' + unruled.join(', ') + ' with no rule, so they are not sent; fix: add a row for each in options.rules, or leave kindWithoutRule as \'drop\'');
    const isCellSeen = seenTest(checked.w, checked.h, looker.seen);
    const kinds = Object.keys(rules).sort(byText);
    const shownOf = (kind) => (checked.things[kind] || []).filter((thing) => isShown(kind, rules[kind], thing, looker, isCellSeen, 'of'));
    const things = Object.fromEntries(kinds.map((kind) => [kind, shownOf(kind).map((thing) => cutThing(kind, rules[kind], thing, looker, 'of')).sort(byId)]));
    const remembering = kinds.filter((kind) => rules[kind].remembers === true);
    const lastSeen = Object.fromEntries(remembering.map((kind) => [kind, lastSeenOf(kind, rules[kind], memory, new Set(things[kind].map((thing) => thing.id)), isCellSeen, 'of')]));
    return { viewer: viewer.id, board: boardFor(checked, looker, memory), things, lastSeen };
  };

  /** Check that a value is a view as `of` makes them. */
  const checkView = (view, caller) => {
    const isView = isPlainObject(view) && typeof view.viewer === 'string' && isPlainObject(view.board) && Array.isArray(view.board.tiles) && isPlainObject(view.things) && isPlainObject(view.lastSeen);
    if (!isView) fail(caller, 'the view is not one; fix: pass what Kit.viewerView.of returned');
  };

  /**
   * A viewer's memory after it was sent a view: the tiles it has been sent, and every thing as last sent. Built only
   * from views, never from a scene, so it cannot hold anything the viewer was not sent.
   * @param {Memory|null|undefined} memory  the memory the view was made with (only its viewer is checked: the view already holds what it remembered)
   * @param {View} view                     from `of`, made with that memory
   * @returns {Memory} a new memory
   * @throws when the view is not one, or the memory is another viewer's
   * @complexity O(cells + things in the view)
   * @example memory = Kit.viewerView.remembered(memory, Kit.viewerView.of(scene, viewer, { memory }));
   */
  const remembered = (memory, view) => {
    checkView(view, 'remembered');
    if (memory !== undefined && memory !== null && (!isPlainObject(memory) || memory.viewer !== view.viewer)) fail('remembered', 'the memory is not this viewer\'s; fix: keep one memory a viewer, starting from null');
    const kinds = [...new Set([...Object.keys(view.things), ...Object.keys(view.lastSeen)])].sort(byText);
    const heldOf = (kind) => [...(view.things[kind] || []), ...(view.lastSeen[kind] || [])].sort(byId);
    const things = Object.fromEntries(kinds.map((kind) => [kind, plainCopy(heldOf(kind), 'view.things.' + kind, 'remembered')]));
    return { viewer: view.viewer, w: view.board.w, h: view.board.h, tiles: plainCopy(view.board.tiles, 'view.board.tiles', 'remembered'), things };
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
   * What a viewer is not sent: the ids, by kind, of things not shown now (a thing remembered but not in sight is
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
    const view = of(scene, viewer, { ...options, kindWithoutRule: 'drop' });
    const things = scene.things || {};
    const hiddenOf = (kind) => {
      const sent = new Set((view.things[kind] || []).map((thing) => thing.id));
      return things[kind].map((thing) => thing.id).filter((id) => !sent.has(id)).sort(byText);
    };
    const hidden = Object.keys(things).map((kind) => [kind, hiddenOf(kind)]).filter((entry) => entry[1].length);
    // A cell not seen now is not sent as it is now: a remembered tile is the past.
    const cells = view.board.seen.flatMap((isSeen, index) => (isSeen === 1 ? [] : [{ x: index % view.board.w, y: Math.floor(index / view.board.w) }]));
    return { things: Object.fromEntries(hidden.sort((first, second) => byText(first[0], second[0]))), cells };
  };

  Kit.viewerView = { RULES, SHOWN_RULES: Object.keys(SHOWN), rulesFor, of, remembered, bytes, digest, differences, hiddenFrom };
})();
