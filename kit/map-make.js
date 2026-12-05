/**
 * Kit map make: a map as plain data, the pure edits that make one, the rooms it holds, and the ground that
 * Kit.ui.Board, Kit.sight and Kit.measure read from it.
 *
 * Owns:  Kit.mapMake - the map (MapData: tiles, walls, doors, lights, regions, art), the kit's tile kinds
 *        (TILES) and wall kinds (WALL_KINDS) with a caller's rows laid over them (configured), a blank map, the
 *        edits (each returns a new map and throws an Error naming the fix on a bad cell, id or size; the paint
 *        bucket's reach is a row of FILL_REACHES, by default the room), the rooms of
 *        a map (rooms, roomRegions), the ground as a board (boardOf), cleaning a map read from saved data
 *        (cleaned, LIMITS) and saying why one is refused (cleanedOrWhy), a map as a scene for Kit.viewerView
 *        (sceneOf), and a viewer's view back as a map whose unknown cells are null (mapOfView), which boardOf
 *        draws as cells with no ground unless given a row for them (boardOf's unknown, UNKNOWN_GROUND), a Kit.walk
 *        cost over a board (walkCost), everything Kit.ui.Board takes for one viewer from that viewer's view
 *        (boardViewOf), and the Kit.viewerView rows a maker's scene needs (viewRules). A game's own plain-data
 *        fields on a tile, a wall kind or a door state ride on its row and on the board's cells and edges; its own
 *        fields on a map's rows (walls, doors, lights, regions, art) are kept by every edit and by cleaned, or
 *        refused naming the field.
 * Does not own: what a door's states and acts are (Kit.doors), light and sight (Kit.light, Kit.sight), routes and
 *        distances (Kit.measure, over boardOf), undo (Kit.history over whole maps), drawing, or any game rule: what
 *        a tile costs to cross or what a wall stops are rows the caller can replace. Squares only.
 *
 * @layer compositions
 * @needs core space sight doors light walk viewer-view tiling
 */
(() => {
  // ---- tables ------------------------------------------------------------------------------------------------------

  /**
   * @typedef {{x: number, y: number}} Cell
   */
  /**
   * @typedef {Object} WallRow   a thin wall on one side of a cell, as Kit.edges rows name a boundary
   * @property {number} x
   * @property {number} y
   * @property {'north'|'east'|'south'|'west'} side
   * @property {string} kind      a key of the wall kinds in force (WALL_KINDS by default)
   *   Every row of a map may carry fields of the game's own beside the kit's: plain data (Kit.doors.ownFieldsProblem)
   */
  /**
   * @typedef {Object} RegionRow   a named set of cells, as Kit.ui.Board draws regions
   * @property {string} id
   * @property {string} label
   * @property {Cell[]} cells
   * @property {string} [look]    a row of the Board's region looks
   */
  /**
   * @typedef {Object} ArtRow   a picture laid on the map, in cells, as Kit.ui.Board's "art" prop
   * @property {string} id
   * @property {string} src       a path, an https address, or a picture written into the data
   * @property {number} x
   * @property {number} y
   * @property {number} w
   * @property {number} h
   * @property {number} [opacity] 0 to 1
   * @property {boolean} [allowOverflow]  true when calibrated art extends outside [0, w] x [0, h] while overlapping the map
   */
  /**
   * @typedef {Object} MapData   a whole map. Plain JSON: it can be saved and sent as it is
   * @property {number} w                 columns
   * @property {number} h                 rows
   * @property {string[]} tiles           one tile id a cell, row by row (index y * w + x)
   * @property {WallRow[]} walls          at most one a boundary
   * @property {Object[]} doors           DoorRow (Kit.doors), at most one a boundary or cell
   * @property {Object[]} lights          LightRow (Kit.light)
   * @property {RegionRow[]} regions
   * @property {ArtRow[]} art
   * @property {string} [tiling]          optional key of Kit.tiling.KINDS (default 'square')
   */
  /**
   * @typedef {Object} TileKind   what one kind of ground does
   * @property {string} id
   * @property {string} label
   * @property {boolean} blocksMove
   * @property {boolean} blocksSight
   * @property {number} moveCost    multiplier for stepping onto it (Kit.measure's costOf)
   */
  /**
   * @typedef {Object} WallKind   what one kind of thin wall does
   * @property {string} label
   * @property {boolean} blocksMove
   * @property {boolean} blocksSight
   */
  /**
   * @typedef {Object} Room   cells a piece could walk between without crossing anything that blocks it, or a door
   * @property {string} id         'room-1', 'room-2', ... in the order of each room's first cell, row by row
   * @property {Cell[]} cells      row by row
   * @property {string[]} doors    ids of the doors on its edge, in the order of the map's doors
   */

  /**
   * The kit's tile kinds, by id. Water is slow to wade, as rough ground is; a game where water must be swum, or
   * stops a walker, lays its own row over it.
   * @type {Object<string, TileKind>}
   */
  const TILES = freezeRows({
    floor: { id: 'floor', label: 'Floor', blocksMove: false, blocksSight: false, moveCost: 1 },
    wall: { id: 'wall', label: 'Wall', blocksMove: true, blocksSight: true, moveCost: 1 },
    rough: { id: 'rough', label: 'Rough ground', blocksMove: false, blocksSight: false, moveCost: 2 },
    water: { id: 'water', label: 'Water', blocksMove: false, blocksSight: false, moveCost: 2 },
    pit: { id: 'pit', label: 'Pit', blocksMove: true, blocksSight: false, moveCost: 1 },
  });

  /**
   * The kit's wall kinds, by id. A window and a rail stop a step and not a look; a curtain stops a look and not a
   * step.
   * @type {Object<string, WallKind>}
   */
  const WALL_KINDS = freezeRows({
    wall: { label: 'Wall', blocksMove: true, blocksSight: true },
    window: { label: 'Window', blocksMove: true, blocksSight: false },
    curtain: { label: 'Curtain', blocksMove: false, blocksSight: true },
    rail: { label: 'Rail', blocksMove: true, blocksSight: false },
  });

  /** The tile a blank map is laid with. */
  const BLANK_TILE = 'floor';
  /** The largest board side, in cells: the size the kit's sight and the Board are measured at. */
  const SIDE_MAX = 128;

  /**
   * Bounds on a map read from saved data (cleaned) and on a map an edit makes. Sizes and counts are held so a
   * hostile file cannot make a huge board or thousands of rows; text lengths so it cannot carry a book in a label.
   */
  const LIMITS = Object.freeze({
    /** Columns or rows, at most. */
    SIDE_MAX,
    /** Walls, at most: one on every boundary of the largest board. */
    WALLS_MAX: 2 * SIDE_MAX * (SIDE_MAX + 1),
    DOORS_MAX: 512,
    LIGHTS_MAX: 256,
    REGIONS_MAX: 64,
    ART_MAX: 32,
    /** Characters in an id. */
    ID_LENGTH: 40,
    /** Characters in a label or a door's key. */
    LABEL_LENGTH: 60,
    KEY_LENGTH: 40,
    /** Characters in a light's colour (a CSS colour or a palette key). */
    COLOUR_LENGTH: 40,
    /** Characters in a picture's address. A picture written into the data needs more: a product raises this. */
    SOURCE_LENGTH: 2048,
    /** Cells a light may reach, bright and dim each. */
    LIGHT_REACH_MAX: 64,
    /**
     * Cells in all regions together, at most: every cell of the largest board in two regions (a room, and a zone
     * laid over it). Every viewer's view cuts every region's cells, so this bounds what one view costs: measured on a
     * board 128 cells a side at this bound (64 regions of 512 cells, half the board seen), one view about 30 ms
     * and 0.5 MB, and cleanedOrWhy 12 ms (node, on a loaded machine), where 64 regions of every cell took 0.8 s and
     * 8.5 MB a view; a pasted map of 17 MB holding those is now refused in about 2 ms, before any row is read.
     */
    REGION_CELLS_MAX: 2 * SIDE_MAX * SIDE_MAX,
    /**
     * The work of all lights together, at most: the cells of each light's square of reach (bright + dim each way),
     * cut to the map, summed over every light, lit or not (Kit.light.levels walks those cells, and a line to the
     * light from each). Four lights that each light the whole largest board; 20 torches reaching 8 cells take
     * 5,317. Measured on a board 128 cells a side of open ground with thin walls (the worst case) at this bound: one
     * levels pass about 50 ms for four lights that each reach the whole board, 15 ms for 256 small lights (node,
     * on a loaded machine), where 256 lights of the largest reach took 3.3 s.
     */
    LIGHT_WORK_MAX: 4 * SIDE_MAX * SIDE_MAX,
    /** A game's own fields on one row: the values in all of them, and the characters in one text (Kit.doors.LIMITS). */
    OWN_ITEMS_MAX: Kit.doors.LIMITS.OWN_ITEMS_MAX,
    OWN_TEXT_LENGTH: Kit.doors.LIMITS.OWN_TEXT_LENGTH,
    /** The values in the own fields of all a map's rows together: 128 rows each with the most one row may hold. */
    OWN_ITEMS_TOTAL_MAX: 128 * Kit.doors.LIMITS.OWN_ITEMS_MAX,
  });

  /**
   * The row a cell no one knows gets on a board for rules (boardOf's unknown): it stops a step and a line of sight,
   * so a walk, a light and a look over a viewer's own board stop at the edge of what that viewer knows.
   */
  const UNKNOWN_GROUND = Object.freeze({ id: 'unknown', label: 'Unknown', blocksMove: true, blocksSight: true, moveCost: 1 });

  /** The piece state Kit.ui.Board draws a piece in where it was last seen and is out of sight now (Kit.boardPicture.PIECE_STATES). */
  const REMEMBERED_PIECE_STATE = 'remembered';

  /** A path to a picture beside the page: letters, digits, "_", ".", "-" and "/", not starting with "/". */
  const PATH_FORM = /^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/;
  /** An https address: "https://" (in small letters) and the characters an address may hold unescaped. */
  const HTTPS_FORM = /^https:\/\/[A-Za-z0-9_.~:/?#=&%+@!$,;*-]+$/;
  /** A picture written into the data: a png, jpeg, webp or gif as base64. Not svg, which can hold a script. */
  const PICTURE_DATA_FORM = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
  /** The part of an https address that names the server: up to the first "/", "?" or "#" after "https://". */
  const serverOf = (address) => address.slice('https://'.length).split(/[/?#]/)[0];

  /**
   * The forms a picture's address may take, each a test of the whole address.
   *   path      a path beside the page, with no ".." part, so it cannot climb out of the page's own folder
   *   https     an https address naming a server, with no name or password before an "@" (which can make
   *             "https://good.example@other.example/" look like the first server when it is the second)
   *   picture   a png, jpeg, webp or gif written into the data
   */
  const SOURCE_FORMS = Object.freeze({
    path: (address) => PATH_FORM.test(address) && !address.split('/').includes('..'),
    https: (address) => HTTPS_FORM.test(address) && serverOf(address).length > 0 && !serverOf(address).includes('@'),
    picture: (address) => PICTURE_DATA_FORM.test(address),
  });

  /**
   * The forms a light's colour may take: "#" and 3, 4, 6 or 8 hex digits; a palette key (a letter, then letters,
   * digits, "-" or "_"); or a CSS variable's name ("--" and a palette key). Nothing else, so a colour written into
   * a style can never carry a second rule or an address.
   */
  const COLOUR_FORMS = Object.freeze([/^#(?:[0-9A-Fa-f]{3,4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/, /^(?:--)?[A-Za-z][A-Za-z0-9_-]*$/]);
  /** COLOUR_FORMS in words, for a fix. */
  const COLOUR_WORDS = 'a colour as "#" and 3, 4, 6 or 8 hex digits, a palette key such as "amber", or a CSS variable such as "--board-accent"';

  /** How Kit.ui.Board draws a door that fills a cell: its terrain looks for a door that blocks something, and one that blocks nothing. */
  const DOOR_LOOKS = Object.freeze({ blocking: 'door', open: 'door-open' });

  /** Each side of a cell as an index of Kit.grid.DIRS4 (east, south, west, north): the step to the cell across it. */
  const SIDE_DIRECTIONS = Object.freeze({ east: 0, south: 1, west: 2, north: 3 });

  /** The options configured() reads, by name. */
  const OPTION_NAMES = ['tiles', 'wallKinds', 'doors', 'light', 'limits', 'tiling'];
  /** Tolerance for 3x3 calibration determinant, axis variance, and bounding-box edge inclusion. */
  const CALIBRATION_EPS = 1e-9;
  const MIN_CALIBRATION_ANCHORS = 3;
  const BOX_CENTER_EPS = 1e-9;
  const OVERFLOW_SPAN_FACTOR = 3;
  const OVERFLOW_POS_FACTOR = 2;

  /** A map's lists of rows, in the order a map holds them, each a kind of thing in a scene (sceneOf). */
  const MAP_LISTS = Object.freeze(['walls', 'doors', 'lights', 'regions', 'art']);
  /** The kinds a viewer remembers where it last saw them (a view's lastSeen), which mapOfView puts beside those shown now. */
  const VIEW_REMEMBERED_LISTS = Object.freeze(['walls', 'doors']);
  /** The options boardOf, walkCost, boardViewOf and viewRules read, by name. */
  const BOARD_OPTION_NAMES = ['unknown'];
  const WALK_OPTION_NAMES = ['cost', 'cutsCorners'];
  const BOARD_VIEW_OPTION_NAMES = ['brightness', 'rememberedState', 'limits'];
  const VIEW_RULES_OPTION_NAMES = ['doorOwnerOf'];

  /**
   * How far the paint bucket (filled) spreads, by the value of its "within" option.
   *   room  as far as a piece could walk, by the rule rooms() uses for where a room ends: another tile, a wall kind
   *         that blocks movement, any door on a cell boundary (open or not) and a cell a door fills all stop it.
   *         The default, because filling a room should not also fill the corridor beyond its door.
   *   tile  only another tile stops it: it runs under thin walls and through doors, over all the joined ground of
   *         one tile.
   * @type {Object<string, {label: string, stopsWhereRoomsEnd: boolean}>}
   */
  const FILL_REACHES = Object.freeze({
    room: Object.freeze({ label: 'This room', stopsWhereRoomsEnd: true }),
    tile: Object.freeze({ label: 'All joined ground of this tile', stopsWhereRoomsEnd: false }),
  });
  /** The paint bucket's reach when the caller names none. */
  const DEFAULT_FILL_REACH = 'room';
  /** The options filled() reads, by name. */
  const FILL_OPTION_NAMES = ['within'];

  // ---- checks ------------------------------------------------------------------------------------------------------

  /**
   * Freeze a table and each of its rows.
   * @template T
   * @param {T} table
   * @returns {T} the same table, frozen
   */
  function freezeRows(table) {
    Object.values(table).forEach((row) => Object.freeze(row));
    return Object.freeze(table);
  }

  const hasOwn = (table, key) => typeof key === 'string' && Object.getOwnPropertyDescriptor(table, key) !== undefined;
  /** An object made as {} or Object.create(null) is: the kit's one rule for this (Kit.doors.isPlainObject). */
  const isPlainObject = (value) => Kit.doors.isPlainObject(value);
  const isWholeBetween = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
  const isBetween = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
  const shown = (value) => (value === undefined ? 'undefined' : JSON.stringify(value));
  /** A value in a reason a page may show: short plain text quoted, anything else described (Kit.doors.quoted). */
  const quoted = (value) => Kit.doors.quoted(value);
  /** Is this a light colour of at most that length (COLOUR_FORMS)? */
  const isColour = (value, maxLength) => typeof value === 'string' && value.length <= maxLength && COLOUR_FORMS.some((form) => form.test(value));

  /** @param {string} where @param {string} message @returns {never} */
  function fail(where, message) {
    throw new Error('Kit.mapMake.' + where + ': ' + message);
  }

  const isTilingId = (value) => typeof value === 'string' && Object.prototype.hasOwnProperty.call(Kit.tiling.KINDS, value);
  const resolveTiling = (tilingInput) => {
    if (tilingInput === undefined || tilingInput === null) return Kit.tiling.of('square');
    if (typeof tilingInput === 'object' && typeof tilingInput.id === 'string' && typeof tilingInput.neighbours === 'function') return tilingInput;
    return Kit.tiling.of(tilingInput);
  };
  const isSquareTiling = (tiling) => tiling.id === 'square' || tiling.id === 'square-sides';

  /** Throw unless this looks like a map: sizes, and a tile a cell. The rows inside are checked where they are read. */
  function checkMap(map, where) {
    if (!isPlainObject(map)) fail(where, 'the map is ' + shown(map) + '; fix: pass a map from Kit.mapMake.blank(w, h)');
    if (!isWholeBetween(map.w, 1, Number.MAX_SAFE_INTEGER) || !isWholeBetween(map.h, 1, Number.MAX_SAFE_INTEGER)) fail(where, 'the map is ' + map.w + ' by ' + map.h + '; fix: pass a map from Kit.mapMake.blank(w, h)');
    if (!Array.isArray(map.tiles) || map.tiles.length !== map.w * map.h) fail(where, 'the map has ' + (Array.isArray(map.tiles) ? map.tiles.length : 'no') + ' tiles for ' + map.w * map.h + ' cells; fix: one tile id a cell, row by row');
    if (map.tiling !== undefined && !isTilingId(map.tiling)) fail(where, 'the map has tiling ' + shown(map.tiling) + '; fix: use one of ' + Object.keys(Kit.tiling.KINDS).join(', '));
    const lists = MAP_LISTS.filter((name) => !Array.isArray(map[name]));
    if (lists.length) fail(where, 'the map has no list of ' + lists.join(', ') + '; fix: pass a map from Kit.mapMake.blank(w, h), or Kit.mapMake.cleaned(saved)');
  }

  /** Throw unless a cell lies on the map. */
  function checkCell(map, cell, where, what) {
    const isOnMap = isPlainObject(cell) && isWholeBetween(cell.x, 0, map.w - 1) && isWholeBetween(cell.y, 0, map.h - 1);
    if (!isOnMap) fail(where, what + ' is ' + (isPlainObject(cell) ? '(' + cell.x + ', ' + cell.y + ')' : shown(cell)) + ', off a map ' + map.w + ' by ' + map.h + '; fix: give x from 0 to ' + (map.w - 1) + ' and y from 0 to ' + (map.h - 1));
  }

  /** Throw unless an id is an id. */
  function checkId(id, where, what, bounds = LIMITS) {
    if (!Kit.doors.isId(id, bounds.ID_LENGTH)) fail(where, what + ' id ' + shown(id) + ' is not an id; fix: use up to ' + bounds.ID_LENGTH + ' letters, digits, "-" or "_", starting with a letter or digit');
  }

  /** Throw unless a text is plain text of at most that length. */
  function checkText(text, maxLength, where, what) {
    if (!Kit.doors.isPlainText(text, maxLength)) fail(where, what + ' is ' + shown(text) + '; fix: give text of at most ' + maxLength + ' characters with no "<", ">" or control characters');
  }

  /** The index of the row with this id in a list, or throw. */
  function indexOfId(rows, id, where, what) {
    const index = rows.findIndex((row) => row.id === id);
    if (index < 0) fail(where, 'no ' + what + ' has id ' + shown(id) + '; fix: use one of ' + (rows.map((row) => row.id).join(', ') || '(none yet)'));
    return index;
  }

  /** Throw when a list already holds a row with this id. */
  function checkFreeId(rows, id, where, what) {
    if (rows.some((row) => row.id === id)) fail(where, 'a ' + what + ' with id "' + id + '" is on the map already; fix: choose another id, or remove that one first');
  }

  /** A list with one row put in place of the row of the same id, or added at the end. */
  const withRow = (rows, row) => (rows.some((other) => other.id === row.id) ? rows.map((other) => (other.id === row.id ? row : other)) : [...rows, row]);
  const withoutRow = (rows, index) => rows.filter((_row, at) => at !== index);

  /** The fields of a tile row the kit reads; any other field is the game's own (cover, movement points by mode ...). */
  const TILE_FIELDS = Object.freeze(['id', 'label', 'blocksMove', 'blocksSight', 'moveCost']);
  /** Names a tile's own field may not take: the kit's fields, and those it puts on the cell a door fills. */
  const TILE_RESERVED_FIELDS = Object.freeze([...TILE_FIELDS, 'isDoor', 'doorId', 'state']);
  /** The fields of a wall kind row the kit reads; any other field is the game's own. */
  const WALL_KIND_FIELDS = Object.freeze(['label', 'blocksMove', 'blocksSight']);
  /** Names a wall kind's own field may not take: the kit's fields, and those it puts on the wall's edge row. */
  const WALL_KIND_RESERVED_FIELDS = Object.freeze([...WALL_KIND_FIELDS, 'x', 'y', 'side', 'id', 'kind', 'isDoor', 'state']);

  /** Throw when a caller's row has own fields that are not plain data, or take a name the kit uses. */
  function checkOwnFields(what, id, row, kitFields, reservedFields) {
    const problem = Kit.doors.ownFieldsProblem(row, kitFields, reservedFields);
    if (problem !== null) fail('configured', what + ' "' + id + '" ' + problem);
  }

  /** Check a caller's tile row: the kit's fields, then its own. */
  function checkTileRow(id, row) {
    const isGood = Kit.doors.isId(id, LIMITS.ID_LENGTH) && isPlainObject(row) && typeof row.label === 'string' && typeof row.blocksMove === 'boolean' && typeof row.blocksSight === 'boolean' && Number.isFinite(row.moveCost) && row.moveCost > 0;
    if (!isGood) fail('configured', 'tile "' + id + '" is ' + shown(row) + '; fix: give { label, blocksMove: true|false, blocksSight: true|false, moveCost: a number above 0 }');
    checkOwnFields('tile', id, row, TILE_FIELDS, TILE_RESERVED_FIELDS);
  }

  /** Check a caller's wall kind row: the kit's fields, then its own. */
  function checkWallKindRow(id, row) {
    const isGood = Kit.doors.isId(id, LIMITS.ID_LENGTH) && isPlainObject(row) && typeof row.label === 'string' && typeof row.blocksMove === 'boolean' && typeof row.blocksSight === 'boolean';
    if (!isGood) fail('configured', 'wall kind "' + id + '" is ' + shown(row) + '; fix: give { label, blocksMove: true|false, blocksSight: true|false }');
    checkOwnFields('wall kind', id, row, WALL_KIND_FIELDS, WALL_KIND_RESERVED_FIELDS);
  }

  /** A row's own fields (all but the kit's), as a frozen copy of plain data. */
  const ownCopy = (row, kitFields) => Kit.doors.frozenCopy(Kit.doors.ownFieldsOf(row, kitFields));

  // ---- a game's own fields on a map's rows ----------------------------------------------------------------------------

  /** The fields of a wall row the kit reads. */
  const WALL_FIELDS = Object.freeze(['x', 'y', 'side', 'kind']);
  /** Names a wall's own field may not take: its fields, and those of its edge row (boardOf). */
  const WALL_RESERVED_FIELDS = Object.freeze([...WALL_FIELDS, 'id', 'label', 'blocksSight', 'blocksMove', 'isDoor', 'state']);
  /** The fields of a region row the kit reads. */
  const REGION_FIELDS = Object.freeze(['id', 'label', 'cells', 'look']);
  /** The fields of a picture row the kit reads. */
  const ART_FIELDS = Object.freeze(['id', 'src', 'x', 'y', 'w', 'h', 'opacity', 'allowOverflow']);
  /** The fields the kit reads on the rows of each of a map's lists; any other field on a row is the game's own. */
  const ROW_FIELDS = Object.freeze({ walls: WALL_FIELDS, doors: Kit.doors.DOOR_FIELDS, lights: Kit.light.LIGHT_FIELDS, regions: REGION_FIELDS, art: ART_FIELDS });

  /** A row's own fields as a plain copy (unfrozen, as a map's rows are held). */
  const ownPlainCopy = (row, kitFields) => Kit.doors.plainCopy(Kit.doors.ownFieldsOf(row, kitFields));

  /** How many values a checked value holds: each text, number, true, false, null, list and object counts one. */
  const valueCount = (value) => {
    if (Array.isArray(value)) return 1 + value.reduce((sum, item) => sum + valueCount(item), 0);
    if (value !== null && typeof value === 'object') return 1 + Object.keys(value).reduce((sum, name) => sum + valueCount(value[name]), 0);
    return 1;
  };

  /** The values in the own fields of every row of a map, counted as OWN_ITEMS_MAX counts a row's. */
  const ownValuesOfMap = (map) => MAP_LISTS.reduce((sum, part) => {
    const ownOfRow = (row) => Object.values(Kit.doors.ownFieldsOf(row, ROW_FIELDS[part])).reduce((rowSum, value) => rowSum + valueCount(value), 0);
    return sum + map[part].reduce((partSum, row) => partSum + ownOfRow(row), 0);
  }, 0);

  /** The cells of a light's square of reach, cut to the map: the cells Kit.light.levels walks for it. */
  const lightWorkOf = (map, light) => {
    const reach = Math.floor(light.bright + light.dim);
    const across = Math.min(light.x + reach, map.w - 1) - Math.max(light.x - reach, 0) + 1;
    const down = Math.min(light.y + reach, map.h - 1) - Math.max(light.y - reach, 0) + 1;
    return across * down;
  };

  /** Why a map's rows break a bound taken together (LIGHT_WORK_MAX, OWN_ITEMS_TOTAL_MAX), or null. */
  const lightWorkProblem = (map, bounds) => {
    const work = map.lights.reduce((sum, light) => sum + lightWorkOf(map, light), 0);
    if (work <= bounds.LIGHT_WORK_MAX) return null;
    return 'the lights reach ' + work + ' cells in all (each light\'s square of reach, cut to the map); fix: at most ' + bounds.LIGHT_WORK_MAX + ' (LIGHT_WORK_MAX): fewer lights, or shorter reaches';
  };
  const ownTotalProblem = (map, bounds) => {
    const values = ownValuesOfMap(map);
    if (values <= bounds.OWN_ITEMS_TOTAL_MAX) return null;
    return 'the rows\' own fields hold ' + values + ' values in all; fix: at most ' + bounds.OWN_ITEMS_TOTAL_MAX + ' (OWN_ITEMS_TOTAL_MAX)';
  };
  /** The cells in all of a list of regions, counting only rows that hold a list of cells (the rest are refused on their own). */
  const regionCellCount = (regions) => regions.reduce((sum, region) => sum + (isPlainObject(region) && Array.isArray(region.cells) ? region.cells.length : 0), 0);
  const regionCellsTotalProblem = (regions, bounds) => {
    const cells = regionCellCount(regions);
    return cells <= bounds.REGION_CELLS_MAX ? null : 'regions hold ' + cells + ' cells in all; fix: at most ' + bounds.REGION_CELLS_MAX + ' (REGION_CELLS_MAX)';
  };

  /** Throw when a map an edit made breaks a bound that holds for the whole map. */
  function checkTotal(problem, where) {
    if (problem !== null) fail(where, problem);
  }

  /**
   * A table with a caller's rows laid over it: a row replaces the one of its id whole, and null removes it.
   * @param {Object} base                     the rows in force
   * @param {Object} given                    the caller's rows by id, null for one to remove
   * @param {string} what                     "tile" or "wall kind", for the words
   * @param {function(string, *): void} checkRow
   * @param {function(string, Object): Object} copyOf   the copy that is kept
   * @param {ReadonlyArray<string>} kept      ids that may not be removed
   * @returns {Object} frozen
   */
  function rowsLaidOver(base, given, what, checkRow, copyOf, kept) {
    const removed = Object.keys(given).filter((id) => given[id] === null);
    const notThere = removed.find((id) => !hasOwn(base, id));
    if (notThere !== undefined) fail('configured', what + ' ' + quoted(notThere) + ' is given as null, but there is no such ' + what + ' to remove; fix: the ' + what + 's are ' + Object.keys(base).join(', '));
    const needed = removed.find((id) => kept.includes(id));
    if (needed !== undefined) fail('configured', what + ' "' + needed + '" is given as null, but a blank map is laid with it; fix: keep it, or lay a row of your own over it');
    const laid = Object.keys(given).filter((id) => given[id] !== null);
    laid.forEach((id) => checkRow(id, given[id]));
    const stays = Object.keys(base).filter((id) => !removed.includes(id)).map((id) => [id, base[id]]);
    return freezeRows(Object.fromEntries([...stays, ...laid.map((id) => [id, copyOf(id, given[id])])]));
  }

  // ---- the functions over one set of tables ---------------------------------------------------------------------------

  /**
   * @typedef {Object} MapTables
   * @property {Object<string, TileKind>} tiles
   * @property {Object<string, WallKind>} wallKinds
   * @property {Object} doors   a set of Kit.doors functions
   * @property {Object} light   a set of Kit.light functions: the light levels a light's ranges may give
   * @property {Object} [limits]  active LIMITS overrides
   * @property {string} [tiling]  default tiling id ('square' when omitted)
   */

  /** Breadth-first flood fill over a tiling's neighbours, keeping inside [0..w-1, 0..h-1]. */
  function tilingFlood(width, height, tiling, startX, startY, canEnter) {
    const visited = new Uint8Array(width * height);
    const queue = [{ x: startX, y: startY }];
    visited[startY * width + startX] = 1;
    let cursor = 0;
    while (cursor < queue.length) {
      const current = queue[cursor++];
      const neighbours = tiling.neighbours(current);
      for (let index = 0; index < neighbours.length; index++) {
        const next = neighbours[index];
        if (next.x < 0 || next.y < 0 || next.x >= width || next.y >= height) continue;
        const flatIndex = next.y * width + next.x;
        if (visited[flatIndex] || !canEnter(next.x, next.y, current.x, current.y)) continue;
        visited[flatIndex] = 1;
        queue.push({ x: next.x, y: next.y });
      }
    }
    return queue;
  }

  /** Maximum 2D cross-product area determinant across triples of anchors, for 3x3 collinearity checks. */
  function maxTriangleDet(anchors, xKey, yKey) {
    let best = 0;
    for (let first = 0; first < anchors.length - 2; first++) {
      for (let second = first + 1; second < anchors.length - 1; second++) {
        for (let third = second + 1; third < anchors.length; third++) {
          const anchorA = anchors[first], anchorB = anchors[second], anchorC = anchors[third];
          const det = Math.abs((anchorB[xKey] - anchorA[xKey]) * (anchorC[yKey] - anchorA[yKey]) - (anchorC[xKey] - anchorA[xKey]) * (anchorB[yKey] - anchorA[yKey]));
          if (det > best) best = det;
        }
      }
    }
    return best;
  }

  /**
   * Solve a 2D scale-offset grid calibration fit from 3+ non-collinear image-pixel/grid-coordinate anchors and compute
   * the corresponding overlapping image bounds in grid cells (`artRect`).
   * @param {Array<{imageX: number, imageY: number, gridX: number, gridY: number}>} anchors
   * @param {{imageWidth: number, imageHeight: number, mapWidth?: number, mapHeight?: number}} options
   * @returns {{ok: true, tileWidth: number, tileHeight: number, offsetX: number, offsetY: number, artRect: {x: number, y: number, w: number, h: number, allowOverflow: true}, maxResidualPx: number} | {ok: false, why: string, fix: string}}
   * @complexity O(anchors^3) collinearity check over >= 3 anchors
   */
  function calibrateGrid(anchors, options) {
    if (!Array.isArray(anchors) || anchors.length < MIN_CALIBRATION_ANCHORS) {
      return { ok: false, why: 'calibration requires at least 3 anchors', fix: 'pass 3 non-collinear { imageX, imageY, gridX, gridY } points' };
    }
    for (let index = 0; index < anchors.length; index++) {
      const point = anchors[index];
      const isValidPoint = isPlainObject(point) && Number.isFinite(point.imageX) && Number.isFinite(point.imageY) && Number.isFinite(point.gridX) && Number.isFinite(point.gridY);
      if (!isValidPoint) return { ok: false, why: `anchor ${index} has non-finite coordinates`, fix: 'pass finite numbers for imageX, imageY, gridX and gridY on every anchor' };
    }
    if (!isPlainObject(options) || !Number.isFinite(options.imageWidth) || options.imageWidth <= 0 || !Number.isFinite(options.imageHeight) || options.imageHeight <= 0) {
      return { ok: false, why: 'imageWidth and imageHeight must be positive finite numbers', fix: 'pass { imageWidth, imageHeight } > 0' };
    }
    if (options.mapWidth !== undefined && (!Number.isFinite(options.mapWidth) || options.mapWidth <= 0)) {
      return { ok: false, why: 'mapWidth must be a positive finite number', fix: 'pass a positive mapWidth, or leave it out' };
    }
    if (options.mapHeight !== undefined && (!Number.isFinite(options.mapHeight) || options.mapHeight <= 0)) {
      return { ok: false, why: 'mapHeight must be a positive finite number', fix: 'pass a positive mapHeight, or leave it out' };
    }
    if (maxTriangleDet(anchors, 'gridX', 'gridY') <= CALIBRATION_EPS || maxTriangleDet(anchors, 'imageX', 'imageY') <= CALIBRATION_EPS) {
      return { ok: false, why: 'calibration anchors are collinear', fix: 'pick 3 anchors that form a non-degenerate triangle on the board' };
    }
    const count = anchors.length;
    const meanGx = anchors.reduce((sum, anchor) => sum + anchor.gridX, 0) / count;
    const meanGy = anchors.reduce((sum, anchor) => sum + anchor.gridY, 0) / count;
    const meanIx = anchors.reduce((sum, anchor) => sum + anchor.imageX, 0) / count;
    const meanIy = anchors.reduce((sum, anchor) => sum + anchor.imageY, 0) / count;
    const varGx = anchors.reduce((sum, anchor) => sum + (anchor.gridX - meanGx) * (anchor.gridX - meanGx), 0);
    const varGy = anchors.reduce((sum, anchor) => sum + (anchor.gridY - meanGy) * (anchor.gridY - meanGy), 0);
    if (varGx <= CALIBRATION_EPS || varGy <= CALIBRATION_EPS) {
      return { ok: false, why: 'calibration anchors collapse along a grid axis', fix: 'spread anchors across distinct x and y grid coordinates' };
    }
    const covX = anchors.reduce((sum, anchor) => sum + (anchor.gridX - meanGx) * (anchor.imageX - meanIx), 0);
    const covY = anchors.reduce((sum, anchor) => sum + (anchor.gridY - meanGy) * (anchor.imageY - meanIy), 0);
    const tileWidth = covX / varGx;
    const tileHeight = covY / varGy;
    if (!Number.isFinite(tileWidth) || !Number.isFinite(tileHeight) || tileWidth <= CALIBRATION_EPS || tileHeight <= CALIBRATION_EPS) {
      return { ok: false, why: 'calibration implies zero or negative tile scale', fix: 'ensure image coordinates increase along grid x and y' };
    }
    const offsetX = meanIx - tileWidth * meanGx;
    const offsetY = meanIy - tileHeight * meanGy;
    const maxResidualPx = anchors.reduce((worst, anchor) => {
      const errX = offsetX + tileWidth * anchor.gridX - anchor.imageX;
      const errY = offsetY + tileHeight * anchor.gridY - anchor.imageY;
      return Math.max(worst, Math.hypot(errX, errY));
    }, 0);
    const artRect = {
      x: -offsetX / tileWidth,
      y: -offsetY / tileHeight,
      w: options.imageWidth / tileWidth,
      h: options.imageHeight / tileHeight,
      allowOverflow: /** @type {true} */ (true),
    };
    if (options.mapWidth !== undefined && options.mapHeight !== undefined) {
      const overlaps = artRect.x + artRect.w > 0 && artRect.x < options.mapWidth && artRect.y + artRect.h > 0 && artRect.y < options.mapHeight;
      if (!overlaps) {
        return { ok: false, why: 'calibrated art rectangle does not overlap the map bounds', fix: 'align calibration anchors to points inside the map' };
      }
    }
    return { ok: true, tileWidth, tileHeight, offsetX, offsetY, artRect, maxResidualPx };
  }

  /**
   * The map functions over one set of tables.
   * @param {MapTables} tables
   * @returns {Object} the members of Kit.mapMake
   */
  function mapMakeOver(tables) {
    const { tiles, wallKinds, doors } = tables;
    const lightSet = tables.light;
    const activeLimits = tables.limits || LIMITS;
    const activeTiling = tables.tiling || 'square';
    const tilingOfMap = (map) => resolveTiling(map && map.tiling !== undefined ? map.tiling : activeTiling);

    const checkTile = (tileId, where) => {
      if (!hasOwn(tiles, tileId)) fail(where, 'unknown tile ' + shown(tileId) + '; fix: use one of ' + Object.keys(tiles).join(', ') + ', or add it with Kit.mapMake.configured({ tiles })');
    };
    const checkCells = (map, cells, where) => {
      if (!Array.isArray(cells)) fail(where, 'cells is ' + shown(cells) + '; fix: pass a list of { x, y }');
      cells.forEach((cell, index) => checkCell(map, cell, where, 'cell ' + index));
    };

    const doorsCache = new Map([[activeTiling, doors]]);
    const doorsOf = (map) => {
      const targetTiling = tilingOfMap(map).id;
      if (!doorsCache.has(targetTiling)) doorsCache.set(targetTiling, doors.configured({ tiling: targetTiling }));
      return doorsCache.get(targetTiling);
    };

    // ---- making and painting ------------------------------------------------------------------------------------

    /**
     * A map of one tile, with nothing else on it. Accepts positional `(w, h, tileId?, tiling?)` or `{ w, h, ground?, tile?, tiling? }`.
     * @param {number|{w: number, h: number, ground?: string, tile?: string, tiling?: string|Object}} wOrOptions
     * @param {number} [hArg]          rows, 1 to LIMITS.SIDE_MAX
     * @param {string} [tileArg]       default 'floor'
     * @param {string|Object} [tilingArg]  optional tiling id (defaults to maker's configured tiling or 'square')
     * @returns {MapData}
     * @complexity O(w x h)
     * @example Kit.mapMake.blank(24, 16)
     */
    const blank = (wOrOptions, hArg, tileArg = BLANK_TILE, tilingArg = undefined) => {
      const opts = isPlainObject(wOrOptions) ? /** @type {{w: number, h: number, ground?: string, tile?: string, tiling?: string|Object}} */ (wOrOptions) : null;
      const width = /** @type {number} */ (opts ? opts.w : wOrOptions);
      const height = /** @type {number} */ (opts ? opts.h : hArg);
      const tileId = opts ? (opts.ground !== undefined ? opts.ground : (opts.tile !== undefined ? opts.tile : BLANK_TILE)) : tileArg;
      const givenTiling = opts ? opts.tiling : tilingArg;
      if (!isWholeBetween(width, 1, activeLimits.SIDE_MAX) || !isWholeBetween(height, 1, activeLimits.SIDE_MAX)) fail('blank', 'a map ' + width + ' by ' + height + ' cells; fix: give whole numbers from 1 to ' + activeLimits.SIDE_MAX);
      checkTile(tileId, 'blank');
      const resolvedTiling = givenTiling !== undefined ? resolveTiling(givenTiling).id : activeTiling;
      const base = { w: width, h: height, tiles: Array.from({ length: width * height }, () => tileId), walls: [], doors: [], lights: [], regions: [], art: [] };
      return resolvedTiling !== 'square' || givenTiling !== undefined ? { ...base, tiling: resolvedTiling } : base;
    };

    /**
     * The map with some cells laid with one tile.
     * @param {MapData} map
     * @param {Cell[]} cells
     * @param {string} tileId
     * @returns {MapData}
     * @complexity O(cells of the map)
     */
    const painted = (map, cells, tileId) => {
      checkMap(map, 'painted');
      checkCells(map, cells, 'painted');
      checkTile(tileId, 'painted');
      const laid = map.tiles.slice();
      cells.forEach((cell) => {
        laid[cell.y * map.w + cell.x] = tileId;
      });
      return { ...map, tiles: laid };
    };

    /**
     * The paint bucket's reach row for its options, or throw naming the fix.
     * @param {*} options
     * @returns {{label: string, stopsWhereRoomsEnd: boolean}}
     */
    const fillReachOf = (options) => {
      if (!isPlainObject(options)) fail('filled', 'options are ' + shown(options) + '; fix: pass { within: "room" } or { within: "tile" }, or leave them out');
      const unknown = Object.keys(options).find((name) => !FILL_OPTION_NAMES.includes(name));
      if (unknown !== undefined) fail('filled', 'unknown option "' + unknown + '"; fix: the options are ' + FILL_OPTION_NAMES.join(', '));
      const within = options.within === undefined ? DEFAULT_FILL_REACH : options.within;
      if (!hasOwn(FILL_REACHES, within)) fail('filled', 'within is ' + shown(within) + '; fix: use "room" (stop where a room ends, the default) or "tile" (only another tile stops it)');
      return FILL_REACHES[within];
    };

    /**
     * The map with every cell joined to one cell, by steps through cells of the same tile, laid with a
     * tile: a paint bucket.
     * @param {MapData} map
     * @param {Cell} cell
     * @param {string} tileId
     * @param {{within?: 'room'|'tile'}} [options]
     * @returns {MapData}
     * @throws when the cell, the tile or the option is bad
     * @complexity O(cells of the map + walls + doors): flood fill
     * @example Kit.mapMake.filled(map, { x: 3, y: 4 }, 'rough')                     // this room only
     * @example Kit.mapMake.filled(map, { x: 3, y: 4 }, 'rough', { within: 'tile' })  // all the joined floor
     */
    const filled = (map, cell, tileId, options = {}) => {
      checkMap(map, 'filled');
      checkCell(map, cell, 'filled', 'the cell');
      checkTile(tileId, 'filled');
      const reach = fillReachOf(options);
      const mapTiling = tilingOfMap(map);
      const startTile = map.tiles[cell.y * map.w + cell.x];
      const isSameTile = (tile) => tile === startTile;
      if (isSquareTiling(mapTiling)) {
        const ground = Kit.grid(map.w, map.h, { fill: (x, y) => map.tiles[y * map.w + x] });
        if (!reach.stopsWhereRoomsEnd) return painted(map, ground.flood(cell.x, cell.y, isSameTile), tileId);
        const ends = roomEnds(map, 'filled');
        const filledByDoor = doorCells(map);
        // A cell a door fills is in no room, so a fill started there is that cell alone.
        if (filledByDoor.has(cell.y * map.w + cell.x)) return painted(map, [cell], tileId);
        const staysInRoom = (tile, x, y, fromX, fromY) => isSameTile(tile) && !filledByDoor.has(y * map.w + x) && !ends.stopsStep(fromX, fromY, x, y);
        return painted(map, ground.flood(cell.x, cell.y, staysInRoom), tileId);
      }
      if (!reach.stopsWhereRoomsEnd) {
        return painted(map, tilingFlood(map.w, map.h, mapTiling, cell.x, cell.y, (nextX, nextY) => isSameTile(map.tiles[nextY * map.w + nextX])), tileId);
      }
      const ends = roomEnds(map, 'filled');
      const filledByDoor = doorCells(map);
      if (filledByDoor.has(cell.y * map.w + cell.x)) return painted(map, [cell], tileId);
      const staysInHexRoom = (nextX, nextY, fromX, fromY) => {
        const nextIndex = nextY * map.w + nextX;
        return isSameTile(map.tiles[nextIndex]) && !filledByDoor.has(nextIndex) && !ends.stopsStep(fromX, fromY, nextX, nextY);
      };
      return painted(map, tilingFlood(map.w, map.h, mapTiling, cell.x, cell.y, staysInHexRoom), tileId);
    };

    /**
     * The map with a rectangle laid with a tile, whole or as its rim only. On hex maps, selects cells whose centres
     * lie inside the coordinate-space bounding box formed by `from` and `to`.
     * @param {MapData} map
     * @param {Cell} from          one corner
     * @param {Cell} to            the opposite corner; both corners are inside the rectangle
     * @param {string} tileId
     * @param {{hollow?: boolean}} [options]   hollow: only the rim (four walls of a room)
     * @returns {MapData}
     * @complexity O(cells of the map)
     * @example Kit.mapMake.boxed(map, { x: 2, y: 2 }, { x: 9, y: 6 }, 'wall', { hollow: true })
     */
    const boxed = (map, from, to, tileId, options = {}) => {
      checkMap(map, 'boxed');
      checkCell(map, from, 'boxed', 'from');
      checkCell(map, to, 'boxed', 'to');
      if (!isPlainObject(options) || (options.hollow !== undefined && typeof options.hollow !== 'boolean')) fail('boxed', 'options are ' + shown(options) + '; fix: pass { hollow: true|false }, or leave them out');
      const mapTiling = tilingOfMap(map);
      if (isSquareTiling(mapTiling)) {
        const left = Math.min(from.x, to.x), right = Math.max(from.x, to.x), top = Math.min(from.y, to.y), bottom = Math.max(from.y, to.y);
        const isRim = (x, y) => x === left || x === right || y === top || y === bottom;
        const rows = Array.from({ length: bottom - top + 1 }, (_unused, row) => top + row);
        const columns = Array.from({ length: right - left + 1 }, (_unused, column) => left + column);
        const cells = rows.flatMap((y) => columns.map((x) => ({ x, y }))).filter((cell) => options.hollow !== true || isRim(cell.x, cell.y));
        return painted(map, cells, tileId);
      }
      const fromPt = mapTiling.centre(from), toPt = mapTiling.centre(to);
      const minX = Math.min(fromPt.x, toPt.x) - BOX_CENTER_EPS, maxX = Math.max(fromPt.x, toPt.x) + BOX_CENTER_EPS;
      const minY = Math.min(fromPt.y, toPt.y) - BOX_CENTER_EPS, maxY = Math.max(fromPt.y, toPt.y) + BOX_CENTER_EPS;
      const insideBox = [];
      const insideSet = new Set();
      for (let y = 0; y < map.h; y++) {
        for (let x = 0; x < map.w; x++) {
          const center = mapTiling.centre({ x, y });
          if (center.x >= minX && center.x <= maxX && center.y >= minY && center.y <= maxY) {
            insideBox.push({ x, y });
            insideSet.add(`${x},${y}`);
          }
        }
      }
      if (options.hollow !== true) return painted(map, insideBox, tileId);
      const rimCells = insideBox.filter((cell) => mapTiling.neighbours(cell).some((neighbour) => !insideSet.has(`${neighbour.x},${neighbour.y}`)));
      return painted(map, rimCells, tileId);
    };

    // ---- walls and doors ------------------------------------------------------------------------------------------

    /**
     * The map with one boundary's wall set to a kind, or taken away. The boundary may be named from either side.
     * @param {MapData} map
     * @param {{x: number, y: number, side: string}} boundary   (x, y) on the map
     * @param {string|null} kind   a key of the wall kinds in force; null takes the wall away
     * @param {Object} [own]       the wall's own fields, the game's (plain data, as Kit.doors.ownFieldsProblem
     *                             checks them); a wall set again keeps only what this call gives
     * @returns {MapData}
     * @throws when a field of its own is not plain data or takes a name the kit uses, naming it
     * @complexity O(walls + the own fields of the map's rows)
     */
    const wallSet = (map, boundary, kind, own = {}) => {
      checkMap(map, 'wallSet');
      checkCell(map, boundary, 'wallSet', 'the cell');
      const mapTiling = tilingOfMap(map);
      const validSides = Kit.edges.sidesFor(mapTiling);
      if (!validSides.includes(boundary.side)) fail('wallSet', 'side ' + shown(boundary.side) + ' is not a side; fix: use ' + validSides.map((name) => '"' + name + '"').join(', '));
      if (kind !== null && !hasOwn(wallKinds, kind)) fail('wallSet', 'unknown wall kind ' + shown(kind) + '; fix: use one of ' + Object.keys(wallKinds).join(', ') + ', or null to take the wall away');
      if (!isPlainObject(own)) fail('wallSet', 'own is ' + quoted(own) + '; fix: pass the wall\'s own fields as a plain object, or leave it out');
      const wall = { x: boundary.x, y: boundary.y, side: boundary.side, kind, ...own };
      const ownWhy = Kit.doors.ownFieldsProblem(wall, WALL_FIELDS, WALL_RESERVED_FIELDS, activeLimits);
      if (ownWhy !== null) fail('wallSet', 'the wall ' + ownWhy);
      // Kit.edges knows which names are one boundary: ask it, rather than keep a second table of sides here.
      const here = Kit.edges([{ x: boundary.x, y: boundary.y, side: boundary.side }], mapTiling);
      const others = map.walls.filter((other) => here.at(other.x, other.y, other.side) === undefined);
      if (kind === null) return { ...map, walls: others };
      const walled = { ...map, walls: [...others, { x: wall.x, y: wall.y, side: wall.side, kind, ...ownPlainCopy(own, WALL_FIELDS) }] };
      checkTotal(ownTotalProblem(walled, activeLimits), 'wallSet');
      return walled;
    };

    /**
     * The map with a door added. A door on a boundary that holds a wall stands in that wall (it is drawn and
     * blocks as the door, and the wall comes back if the door is taken away).
     * @param {MapData} map
     * @param {Object} door   a DoorRow (Kit.doors); its cell on the map, its id new, its place free of other doors. Its
     *                        own fields (an owner, a trap) are kept as a plain copy
     * @returns {MapData}
     * @complexity O(doors + the own fields of the map's rows)
     */
    const doorAdded = (map, door) => {
      checkMap(map, 'doorAdded');
      const mapDoors = doorsOf(map);
      const problem = mapDoors.problemOf(door);
      if (problem) fail('doorAdded', problem);
      checkId(door.id, 'doorAdded', 'the door', activeLimits);
      checkCell(map, door, 'doorAdded', 'door "' + door.id + '"');
      if (door.label !== undefined) checkText(door.label, activeLimits.LABEL_LENGTH, 'doorAdded', 'the door\'s label');
      if (typeof door.key === 'string') checkText(door.key, activeLimits.KEY_LENGTH, 'doorAdded', 'the door\'s key');
      checkFreeId(map.doors, door.id, 'doorAdded', 'door');
      const standing = mapDoors.at(map.doors, door.x, door.y, door.side);
      if (standing) fail('doorAdded', 'door "' + standing.id + '" stands there already; fix: remove it first, or put this door elsewhere');
      const added = { ...map, doors: [...map.doors, mapDoors.doorCopy(door)] };
      checkTotal(ownTotalProblem(added, activeLimits), 'doorAdded');
      return added;
    };

    /**
     * The map without one door.
     * @param {MapData} map
     * @param {string} id
     * @returns {MapData}
     * @complexity O(doors)
     */
    const doorRemoved = (map, id) => {
      checkMap(map, 'doorRemoved');
      return { ...map, doors: withoutRow(map.doors, indexOfId(map.doors, id, 'doorRemoved', 'door')) };
    };

    /**
     * The map after an act on one of its doors, through Kit.doors (or the doors given to configured).
     * @param {MapData} map
     * @param {string} id       the door's id
     * @param {string} actId    a key of the acts in force
     * @param {Object} [actor]  { keys?: string[] }; absent: someone with no keys
     * @returns {{ok: boolean, map: MapData, why?: string}} a refused act returns the same map and why
     * @complexity O(doors)
     * @example Kit.mapMake.doorActed(map, 'cellar', 'unlock', { keys: ['iron'] })
     */
    const doorActed = (map, id, actId, actor) => {
      checkMap(map, 'doorActed');
      const index = indexOfId(map.doors, id, 'doorActed', 'door');
      const result = doorsOf(map).acted(map.doors[index], actId, actor);
      if (!result.ok) return { ok: false, map, why: result.why };
      return { ok: true, map: { ...map, doors: map.doors.map((door, at) => (at === index ? result.door : door)) } };
    };

    // ---- lights ---------------------------------------------------------------------------------------------------

    /** Throw unless a light row is good and fits on this map. */
    const checkLight = (map, light, where) => {
      const problem = lightSet.problemOf(light, activeLimits);
      if (problem) fail(where, problem);
      checkId(light.id, where, 'the light', activeLimits);
      checkCell(map, light, where, 'light "' + light.id + '"');
      if (light.bright > activeLimits.LIGHT_REACH_MAX || light.dim > activeLimits.LIGHT_REACH_MAX) fail(where, 'light "' + light.id + '" reaches ' + light.bright + ' and ' + light.dim + ' cells; fix: at most ' + activeLimits.LIGHT_REACH_MAX + ' each (LIGHT_REACH_MAX)');
      if (light.colour === undefined) return;
      checkText(light.colour, activeLimits.COLOUR_LENGTH, where, 'the light\'s colour');
      if (!isColour(light.colour, activeLimits.COLOUR_LENGTH)) fail(where, 'the light\'s colour is ' + quoted(light.colour) + '; fix: ' + COLOUR_WORDS);
    };

    /** A light row copied: the kit's fields (the levels its ranges give only when it names them), then its own. */
    const lightCopy = (light) => {
      const placed = { id: light.id, x: light.x, y: light.y, bright: light.bright, dim: light.dim };
      const gives = light.gives === undefined ? {} : { gives: Object.fromEntries(['bright', 'dim'].filter((range) => light.gives[range] !== undefined).map((range) => [range, light.gives[range]])) };
      const kitPart = { ...placed, ...(light.colour === undefined ? {} : { colour: light.colour }), ...(light.isOn === undefined ? {} : { isOn: light.isOn }), ...gives };
      return { ...kitPart, ...ownPlainCopy(light, Kit.light.LIGHT_FIELDS) };
    };

    /**
     * The map with a light added.
     * @param {MapData} map
     * @param {Object} light   a LightRow (Kit.light), standing on the map, with a new id; its own fields (a flicker)
     *                         kept as a plain copy
     * @returns {MapData}
     * @throws when the lights together would reach more than LIGHT_WORK_MAX cells, or a field is bad, naming it
     * @complexity O(lights + the own fields of the map's rows)
     */
    const lightAdded = (map, light) => {
      checkMap(map, 'lightAdded');
      checkLight(map, light, 'lightAdded');
      checkFreeId(map.lights, light.id, 'lightAdded', 'light');
      const lit = { ...map, lights: [...map.lights, lightCopy(light)] };
      checkTotal(lightWorkProblem(lit, activeLimits), 'lightAdded');
      checkTotal(ownTotalProblem(lit, activeLimits), 'lightAdded');
      return lit;
    };

    /**
     * The map with one light lit or put out, keeping its place in the list, so the order lights are listed and
     * drawn in stays the same.
     * @param {MapData} map
     * @param {string} id
     * @param {boolean} isOn   true lights it, false puts it out
     * @returns {MapData}
     * @throws when no light has that id or isOn is not true or false
     * @complexity O(lights)
     * @example Kit.mapMake.lightSwitched(map, 'hall-lamp', false)
     */
    const lightSwitched = (map, id, isOn) => {
      checkMap(map, 'lightSwitched');
      const index = indexOfId(map.lights, id, 'lightSwitched', 'light');
      if (typeof isOn !== 'boolean') fail('lightSwitched', 'isOn is ' + shown(isOn) + '; fix: true to light it, false to put it out');
      return { ...map, lights: map.lights.map((light, at) => (at === index ? { ...light, isOn } : light)) };
    };

    /**
     * The map with one light standing on another cell.
     * @param {MapData} map
     * @param {string} id
     * @param {Cell} cell
     * @returns {MapData}
     * @throws when the light's square of reach there takes the lights past LIGHT_WORK_MAX (a light in a corner
     *   reaches fewer cells than one in the middle)
     * @complexity O(lights)
     */
    const lightMoved = (map, id, cell) => {
      checkMap(map, 'lightMoved');
      const index = indexOfId(map.lights, id, 'lightMoved', 'light');
      checkCell(map, cell, 'lightMoved', 'the cell');
      const moved = { ...map, lights: map.lights.map((light, at) => (at === index ? { ...light, x: cell.x, y: cell.y } : light)) };
      checkTotal(lightWorkProblem(moved, activeLimits), 'lightMoved');
      return moved;
    };

    /**
     * The map without one light.
     * @param {MapData} map
     * @param {string} id
     * @returns {MapData}
     * @complexity O(lights)
     */
    const lightRemoved = (map, id) => {
      checkMap(map, 'lightRemoved');
      return { ...map, lights: withoutRow(map.lights, indexOfId(map.lights, id, 'lightRemoved', 'light')) };
    };

    // ---- regions and pictures -----------------------------------------------------------------------------------

    /**
     * The map with a region set: added, or put in place of the region with the same id. Its own fields (a
     * danger, a sound) are kept as a plain copy.
     * @param {MapData} map
     * @param {RegionRow} region
     * @returns {MapData}
     * @throws when a field is bad, or the regions together would hold more than REGION_CELLS_MAX cells, naming it
     * @complexity O(regions + their cells + the own fields of the map's rows)
     */
    const regionSet = (map, region) => {
      checkMap(map, 'regionSet');
      if (!isPlainObject(region)) fail('regionSet', 'the region is ' + shown(region) + '; fix: pass { id, label, cells, look? }');
      checkId(region.id, 'regionSet', 'the region', activeLimits);
      checkText(region.label, activeLimits.LABEL_LENGTH, 'regionSet', 'the region\'s label');
      checkCells(map, region.cells, 'regionSet');
      if (region.look !== undefined) checkId(region.look, 'regionSet', 'the region\'s look', activeLimits);
      const ownWhy = Kit.doors.ownFieldsProblem(region, REGION_FIELDS, REGION_FIELDS, activeLimits);
      if (ownWhy !== null) fail('regionSet', 'region "' + region.id + '" ' + ownWhy);
      const row = { id: region.id, label: region.label, cells: region.cells.map((cell) => ({ x: cell.x, y: cell.y })) };
      const kitPart = region.look === undefined ? row : { ...row, look: region.look };
      const set = { ...map, regions: withRow(map.regions, { ...kitPart, ...ownPlainCopy(region, REGION_FIELDS) }) };
      checkTotal(regionCellsTotalProblem(set.regions, activeLimits), 'regionSet');
      checkTotal(ownTotalProblem(set, activeLimits), 'regionSet');
      return set;
    };

    /**
     * The map without one region.
     * @param {MapData} map
     * @param {string} id
     * @returns {MapData}
     * @complexity O(regions)
     */
    const regionRemoved = (map, id) => {
      checkMap(map, 'regionRemoved');
      return { ...map, regions: withoutRow(map.regions, indexOfId(map.regions, id, 'regionRemoved', 'region')) };
    };

    /**
     * What is wrong with a picture row on this map, or null.
     * @returns {string|null}
     */
    const artProblem = (map, art, limits) => {
      if (!isPlainObject(art) || !Kit.doors.isId(art.id, limits.ID_LENGTH)) return 'the picture is ' + shown(art) + '; fix: pass { id, src, x, y, w, h, opacity? } with an id of letters, digits, "-" or "_"';
      const isSource = Kit.doors.isPlainText(art.src, limits.SOURCE_LENGTH) && Object.values(SOURCE_FORMS).some((isForm) => isForm(art.src));
      if (!isSource) return 'picture "' + art.id + '" has src ' + quoted(art.src) + '; fix: a path, an https address or a data:image address, at most ' + limits.SOURCE_LENGTH + ' characters (SOURCE_LENGTH), with no ".." part and no name before an "@"';
      if (art.allowOverflow !== undefined && typeof art.allowOverflow !== 'boolean') {
        return 'picture "' + art.id + '" has allowOverflow ' + quoted(art.allowOverflow) + '; fix: true, false, or leave it out';
      }
      if (art.allowOverflow === true && limits.strictBounds !== true) {
        const isBounded =
          isBetween(art.w, 0, map.w * OVERFLOW_SPAN_FACTOR) &&
          isBetween(art.h, 0, map.h * OVERFLOW_SPAN_FACTOR) &&
          art.w > 0 &&
          art.h > 0 &&
          isBetween(art.x, -map.w, map.w * OVERFLOW_POS_FACTOR) &&
          isBetween(art.y, -map.h, map.h * OVERFLOW_POS_FACTOR) &&
          isBetween(art.x + art.w, 0, map.w * (OVERFLOW_POS_FACTOR + 1)) &&
          isBetween(art.y + art.h, 0, map.h * (OVERFLOW_POS_FACTOR + 1));
        const intersects = isBounded && art.x + art.w > 0 && art.x < map.w && art.y + art.h > 0 && art.y < map.h;
        if (!intersects) return 'picture "' + art.id + '" lies at (' + quoted(art.x) + ', ' + quoted(art.y) + ') and is ' + quoted(art.w) + ' by ' + quoted(art.h) + '; fix: place calibrated art overlapping the map ' + map.w + ' by ' + map.h + ', within finite bounds';
      } else {
        const isSized = isBetween(art.w, 0, map.w) && isBetween(art.h, 0, map.h) && art.w > 0 && art.h > 0;
        // The far edges are checked as sums: a picture lies wholly on the map, so it never draws past the board.
        const isPlaced = isSized && isBetween(art.x, 0, map.w - art.w) && isBetween(art.y, 0, map.h - art.h);
        if (!isPlaced) return 'picture "' + art.id + '" lies at (' + quoted(art.x) + ', ' + quoted(art.y) + ') and is ' + quoted(art.w) + ' by ' + quoted(art.h) + '; fix: place it wholly on the map ' + map.w + ' by ' + map.h + ', in cells';
      }
      if (art.opacity !== undefined && !isBetween(art.opacity, 0, 1)) return 'picture "' + art.id + '" has opacity ' + quoted(art.opacity) + '; fix: a number from 0 to 1, or leave it out';
      const ownWhy = Kit.doors.ownFieldsProblem(art, ART_FIELDS, ART_FIELDS, limits);
      return ownWhy === null ? null : 'picture "' + art.id + '" ' + ownWhy;
    };
    const artCopy = (art) => {
      const placed = { id: art.id, src: art.src, x: art.x, y: art.y, w: art.w, h: art.h };
      const withOpacity = art.opacity === undefined ? placed : { ...placed, opacity: art.opacity };
      const kitPart = art.allowOverflow === undefined ? withOpacity : { ...withOpacity, allowOverflow: art.allowOverflow };
      return { ...kitPart, ...ownPlainCopy(art, ART_FIELDS) };
    };

    /**
     * The map with a picture placed: added, or put in place of the picture with the same id.
     * @param {MapData} map
     * @param {ArtRow} art
     * @param {Object} [limits]  optional LIMITS overrides (e.g. `{ SOURCE_LENGTH: 8192, strictBounds?: true }`)
     * @returns {MapData}
     * @complexity O(pictures)
     */
    const artPlaced = (map, art, limits) => {
      checkMap(map, 'artPlaced');
      const bounds = limits === undefined ? activeLimits : limitsOver(limits, 'artPlaced', activeLimits);
      const problem = artProblem(map, art, bounds);
      if (problem) fail('artPlaced', problem);
      const placed = { ...map, art: withRow(map.art, artCopy(art)) };
      checkTotal(ownTotalProblem(placed, bounds), 'artPlaced');
      return placed;
    };

    /**
     * The map without one picture.
     * @param {MapData} map
     * @param {string} id
     * @returns {MapData}
     * @complexity O(pictures)
     */
    const artRemoved = (map, id) => {
      checkMap(map, 'artRemoved');
      return { ...map, art: withoutRow(map.art, indexOfId(map.art, id, 'artRemoved', 'picture')) };
    };

    // ---- rooms --------------------------------------------------------------------------------------------------

    /** The tile row of one cell; null for a cell with no ground (a viewer's unknown cell); or throw when the map names a tile not in force. */
    const tileAt = (map, index, where) => {
      const tileId = map.tiles[index];
      if (tileId === null) return null;
      if (!hasOwn(tiles, tileId)) fail(where, 'cell (' + (index % map.w) + ', ' + Math.floor(index / map.w) + ') holds unknown tile ' + shown(tileId) + '; fix: paint it with one of ' + Object.keys(tiles).join(', ') + ', or add that tile with Kit.mapMake.configured({ tiles })');
      return tiles[tileId];
    };

    /** The wall kind row of a wall, or throw when it is not in force. */
    const wallKindOf = (wall, where) => {
      if (!isPlainObject(wall) || !hasOwn(wallKinds, wall.kind)) fail(where, 'a wall is ' + shown(wall) + '; fix: give { x, y, side, kind } with kind one of ' + Object.keys(wallKinds).join(', '));
      return wallKinds[wall.kind];
    };

    /** The cells doors fill, by index (y * w + x). */
    const doorCells = (map) => new Set(doorsOf(map).cellDoors(map.doors).map((door) => door.y * map.w + door.x));

    /** 1 for each cell a piece could stand on: it has ground, its tile does not block movement and no door fills it. */
    const standable = (map, where) => {
      const filledByDoor = doorCells(map);
      const canStandOn = (tile, index) => tile !== null && !tile.blocksMove && !filledByDoor.has(index);
      return Uint8Array.from(map.tiles, (_tileId, index) => (canStandOn(tileAt(map, index, where), index) ? 1 : 0));
    };

    /** What ends a room on a boundary: a wall whose kind blocks movement, and every door with a side, open or not. */
    const roomEnds = (map, where) => {
      const mapTiling = tilingOfMap(map);
      const mapDoors = doorsOf(map);
      const walls = map.walls.filter((wall) => wallKindOf(wall, where).blocksMove).map((wall) => ({ x: wall.x, y: wall.y, side: wall.side, blocksMove: true }));
      const sidedDoors = mapDoors.edgeRows(map.doors, mapTiling).map((door) => ({ x: door.x, y: door.y, side: door.side, blocksMove: true }));
      return Kit.edges([...walls, ...sidedDoors], mapTiling);
    };

    /** The cells a room beside a door could hold: either side of a door on a boundary, or the neighbours round a door that fills a cell. */
    const besideDoor = (door, mapTiling) => {
      if (isSquareTiling(mapTiling)) {
        if (door.side !== null) {
          const [stepX, stepY] = Kit.grid.DIRS4[SIDE_DIRECTIONS[door.side]];
          return [{ x: door.x, y: door.y }, { x: door.x + stepX, y: door.y + stepY }];
        }
        return Kit.grid.DIRS4.map(([stepX, stepY]) => ({ x: door.x + stepX, y: door.y + stepY }));
      }
      if (door.side !== null) {
        const probe = Kit.edges([{ x: door.x, y: door.y, side: door.side, blocksMove: true }], mapTiling);
        const other = mapTiling.neighbours({ x: door.x, y: door.y }).find((neighbour) => probe.stopsStep(door.x, door.y, neighbour.x, neighbour.y));
        return [{ x: door.x, y: door.y }, ...(other ? [{ x: other.x, y: other.y }] : [])];
      }
      return mapTiling.neighbours({ x: door.x, y: door.y }).map((neighbour) => ({ x: neighbour.x, y: neighbour.y }));
    };

    /**
     * The rooms of a map. A room is a set of cells a piece could walk between without crossing a tile that blocks
     * movement, a wall kind that blocks movement, or any door: a door always ends a room, open
     * or not, so opening a door never joins two rooms into one. A cell a door fills is in no room.
     * @param {MapData} map
     * @returns {Room[]} ids 'room-1', 'room-2', ... in the order of each room's first cell, row by row
     * @complexity O(cells + walls + doors) time and space: every cell is flooded once
     */
    const rooms = (map) => {
      checkMap(map, 'rooms');
      const mapTiling = tilingOfMap(map);
      const canStand = standable(map, 'rooms');
      const ends = roomEnds(map, 'rooms');
      const roomOf = new Int32Array(map.w * map.h).fill(-1);
      const starts = [];
      if (isSquareTiling(mapTiling)) {
        const ground = Kit.grid(map.w, map.h, { fill: (x, y) => canStand[y * map.w + x] === 1 });
        const canStep = (canStandThere, x, y, fromX, fromY) => canStandThere && !ends.stopsStep(fromX, fromY, x, y);
        // Row by row: the first cell not yet in a room starts the next room, which is what keeps ids stable.
        for (let index = 0; index < roomOf.length; index++) {
          if (!canStand[index] || roomOf[index] !== -1) continue;
          starts.push(index);
          ground.flood(index % map.w, Math.floor(index / map.w), canStep).forEach((cell) => {
            roomOf[cell.y * map.w + cell.x] = starts.length - 1;
          });
        }
      } else {
        const canStepHex = (nextX, nextY, fromX, fromY) => canStand[nextY * map.w + nextX] === 1 && !ends.stopsStep(fromX, fromY, nextX, nextY);
        for (let index = 0; index < roomOf.length; index++) {
          if (!canStand[index] || roomOf[index] !== -1) continue;
          starts.push(index);
          tilingFlood(map.w, map.h, mapTiling, index % map.w, Math.floor(index / map.w), canStepHex).forEach((cell) => {
            roomOf[cell.y * map.w + cell.x] = starts.length - 1;
          });
        }
      }
      const cellsOf = starts.map(() => []);
      roomOf.forEach((room, index) => {
        if (room !== -1) cellsOf[room].push({ x: index % map.w, y: Math.floor(index / map.w) });
      });
      const doorsOfRoom = starts.map(() => []);
      map.doors.forEach((door) => {
        const onEdge = besideDoor(door, mapTiling).filter((cell) => cell.x >= 0 && cell.y >= 0 && cell.x < map.w && cell.y < map.h).map((cell) => roomOf[cell.y * map.w + cell.x]);
        new Set(onEdge.filter((room) => room !== -1)).forEach((room) => doorsOfRoom[room].push(door.id));
      });
      return starts.map((_start, room) => ({ id: 'room-' + (room + 1), cells: cellsOf[room], doors: doorsOfRoom[room] }));
    };

    /**
     * Rows for Kit.ui.Board's "regions" prop, one a room.
     * @param {Room[]} roomList     from rooms()
     * @param {Object<string, string>} [names]   labels by room id; a room without one is "Room 1", "Room 2", ...
     * @returns {Array<{id: string, label: string, cells: Cell[]}>}
     * @complexity O(rooms)
     */
    const roomRegions = (roomList, names = {}) => {
      if (!Array.isArray(roomList)) fail('roomRegions', 'needs the rooms; fix: pass what Kit.mapMake.rooms(map) returned');
      if (!isPlainObject(names) || !Object.values(names).every((name) => typeof name === 'string')) fail('roomRegions', 'names are ' + shown(names) + '; fix: pass { "room-1": "the cellar", ... }');
      return roomList.map((room, index) => ({ id: room.id, label: hasOwn(names, room.id) ? names[room.id] : 'Room ' + (index + 1), cells: room.cells }));
    };

    // ---- the ground as a board ------------------------------------------------------------------------------------

    /**
     * The terrain a door that fills a cell stands as: its state's row, drawn as a door, with the state's own fields.
     * It costs what the ground under it costs to cross; a door on a cell with no ground costs what a blank map's
     * tile does.
     */
    const doorTerrain = (door, under, mapDoors) => {
      const state = mapDoors.STATES[door.state];
      const isBlocking = state.blocksMove || state.blocksSight;
      const ground = under === null ? tiles[BLANK_TILE] : under;
      return {
        ...mapDoors.stateOwnFields(door.state),
        id: isBlocking ? DOOR_LOOKS.blocking : DOOR_LOOKS.open,
        label: typeof door.label === 'string' ? door.label : state.label,
        blocksSight: state.blocksSight,
        blocksMove: state.blocksMove,
        moveCost: ground.moveCost,
        isDoor: true,
        doorId: door.id,
        state: door.state,
      };
    };

    /** The row boardOf's unknown option gives a null tile's cell, checked as a tile row; null when not given. */
    const unknownRowOf = (options) => {
      if (!isPlainObject(options)) fail('boardOf', 'options are ' + quoted(options) + '; fix: pass { unknown? }, or leave them out');
      const stray = Object.keys(options).find((name) => !BOARD_OPTION_NAMES.includes(name));
      if (stray !== undefined) fail('boardOf', 'unknown option ' + quoted(stray) + '; fix: the options are ' + BOARD_OPTION_NAMES.join(', '));
      const row = options.unknown;
      if (row === undefined || row === null) return null;
      const isGood = isPlainObject(row) && Kit.doors.isId(row.id, LIMITS.ID_LENGTH) && Kit.doors.isPlainText(row.label, LIMITS.LABEL_LENGTH) && typeof row.blocksMove === 'boolean' &&
        typeof row.blocksSight === 'boolean' && Number.isFinite(row.moveCost) && row.moveCost > 0;
      if (!isGood) fail('boardOf', 'unknown is ' + quoted(row) + '; fix: give a tile row { id, label, blocksMove: true|false, blocksSight: true|false, moveCost: a number above 0 }, such as Kit.mapMake.UNKNOWN_GROUND');
      const ownWhy = Kit.doors.ownFieldsProblem(row, TILE_FIELDS, TILE_RESERVED_FIELDS, LIMITS);
      if (ownWhy !== null) fail('boardOf', 'unknown ' + ownWhy);
      return Object.freeze({ id: row.id, label: row.label, blocksMove: row.blocksMove, blocksSight: row.blocksSight, moveCost: row.moveCost, ...ownCopy(row, TILE_FIELDS) });
    };

    /**
     * A Kit.walk cost over a board from boardOf: a step onto ground that stops a step (a wall, a pit, a shut door
     * that fills its cell) or onto a cell no one knows (null, or a row that stops a step) is refused; a step onto
     * other ground costs the open-ground cost times its moveCost; a step across an edge that stops a step (a thin
     * wall, a shut door on a boundary) is refused; and a diagonal step is refused when either cell it passes
     * between cannot be entered, unless cutsCorners. So no caller writes Kit.walk.through by hand for a map.
     * @param {Object} board   from boardOf, with or without { unknown }
     * @param {{cost?: Object, cutsCorners?: boolean}} [options]   cost: the cost of a step over open ground (a
     *   Kit.walk rule: Kit.walk.flat(5), Kit.walk.oneThenTwo(5); default Kit.walk.flat(1)); cutsCorners: default false
     * @returns {Object} a Kit.walk CostRule with the rhythm of cost
     * @throws when the board is not one from boardOf, or an option is unknown or malformed
     * @complexity O(1) for each step priced
     * @example
     * const board = Kit.mapMake.boardOf(map, { unknown: Kit.mapMake.UNKNOWN_GROUND });
     * const plan = Kit.walk.plan(Kit.tiling.square(), from, to, { cost: Kit.mapMake.walkCost(board, { cost: Kit.walk.oneThenTwo(5) }), inside: (cell) => board.inside(cell.x, cell.y) });
     */
    const walkCost = (board, options = {}) => {
      const isBoard = !!board && typeof board === 'object' && Number.isInteger(board.w) && Number.isInteger(board.h) && typeof board.get === 'function' &&
        typeof board.inside === 'function' && !!board.edges && typeof board.edges.stopsStep === 'function';
      if (!isBoard) fail('walkCost', 'the board is ' + quoted(board) + '; fix: pass Kit.mapMake.boardOf(map): w, h, get, inside and edges');
      if (!isPlainObject(options)) fail('walkCost', 'options are ' + quoted(options) + '; fix: pass { cost?, cutsCorners? }, or leave them out');
      const stray = Object.keys(options).find((name) => !WALK_OPTION_NAMES.includes(name));
      if (stray !== undefined) fail('walkCost', 'unknown option ' + quoted(stray) + '; fix: the options are ' + WALK_OPTION_NAMES.join(', '));
      if (options.cutsCorners !== undefined && typeof options.cutsCorners !== 'boolean') fail('walkCost', 'cutsCorners is ' + quoted(options.cutsCorners) + '; fix: true, false, or leave it out');
      const cost = options.cost === undefined ? Kit.walk.flat(1) : options.cost;
      const terrainAt = (cell) => board.get(cell.x, cell.y);
      const canEnter = (terrain) => terrain !== null && terrain !== undefined && !terrain.blocksMove;
      return Kit.walk.through(cost, {
        enters: (cell) => board.inside(cell.x, cell.y) && canEnter(terrainAt(cell)),
        multiplierOf: (cell) => terrainAt(cell).moveCost,
        blocksStep: (from, to) => board.edges.stopsStep(from.x, from.y, to.x, to.y),
        cutsCorners: options.cutsCorners === true,
      });
    };

    /** A wall as a Kit.edges row, carrying what it blocks, what the Board reads, its kind's own fields and its own. */
    const wallEdge = (wall) => {
      const kind = wallKindOf(wall, 'boardOf');
      const edge = { x: wall.x, y: wall.y, side: wall.side, id: wall.kind, kind: wall.kind, label: kind.label, blocksSight: kind.blocksSight, blocksMove: kind.blocksMove };
      // The wall's own fields over its kind's: a game's field on one wall (a crack, a rune) says more than its kind's.
      return { ...edge, ...Kit.doors.ownFieldsOf(kind, WALL_KIND_FIELDS), ...Kit.doors.ownFieldsOf(wall, WALL_FIELDS) };
    };

    /**
     * The ground as Kit.ui.Board, Kit.sight, Kit.light and Kit.measure take it: a Kit.grid of Terrain with an
     * edges set. A cell holds its tile's row ({ id, label, blocksSight, blocksMove, moveCost, and the game's own
     * fields }); a cell whose tile is null (a cell a viewer knows nothing of, from mapOfView) holds null, so the
     * Board draws nothing there; a cell a door fills holds the terrain its state says, drawn as a door. The edges
     * hold the walls, each blocking what its kind says, and the doors with a side, each blocking what its state
     * says (a door wins over a wall on its boundary); each carries its kind's or state's own fields. For rules (a
     * route, a light, a look) over a viewer's board, give unknown: a cell no one knows then holds that row, so a
     * rule reads a row on every cell; UNKNOWN_GROUND stops a step and a line of sight.
     * @param {MapData} map   tiles may be null, as mapOfView gives them
     * @param {{unknown?: TileKind}} [options]   unknown: the row a null tile's cell holds (id, label, blocksMove,
     *   blocksSight, moveCost, and the game's own fields as on a tile); absent, such a cell holds null (for drawing)
     * @returns {Object} a Kit.grid (w, h, get, inside and the rest) with one more field, edges: a Kit.edges set
     * @throws when the map or the unknown row is malformed, naming the fix
     * @complexity O(cells + walls + doors) time and space. Build it again after a door moves: the result is a copy.
     * @example
     * const board = Kit.mapMake.boardOf(map, { unknown: Kit.mapMake.UNKNOWN_GROUND });
     * Kit.measure.route(board, from, to, { passable: (terrain) => !terrain.blocksMove, costOf: (terrain) => terrain.moveCost, edges: board.edges });
     */
    const boardOf = (map, options = {}) => {
      checkMap(map, 'boardOf');
      const unknownGround = unknownRowOf(options);
      const mapTiling = tilingOfMap(map);
      const mapDoors = doorsOf(map);
      const terrainOf = Object.fromEntries(Object.keys(tiles).map((tileId) => [tileId, { ...tiles[tileId], id: tileId }]));
      const doorOf = new Map(mapDoors.cellDoors(map.doors).map((door) => [door.y * map.w + door.x, door]));
      const fill = (x, y) => {
        const index = y * map.w + x;
        const under = tileAt(map, index, 'boardOf');
        if (doorOf.has(index)) return doorTerrain(doorOf.get(index), under, mapDoors);
        return under === null ? unknownGround : terrainOf[map.tiles[index]];
      };
      // Doors come after walls, so where both stand on one boundary Kit.edges keeps the door.
      const edges = Kit.edges([...map.walls.map(wallEdge), ...mapDoors.edgeRows(map.doors, mapTiling)], mapTiling);
      const ground = Kit.grid(map.w, map.h, { fill });
      return map.tiling !== undefined || activeTiling !== 'square' ? Object.assign(ground, { edges, tiling: mapTiling.id }) : Object.assign(ground, { edges });
    };

    // ---- cleaning a saved map -----------------------------------------------------------------------------------

    /** A row read from saved data: its clean copy, or why it is refused. */
    const kept = (row) => ({ row, why: null });
    const refused = (why) => ({ row: null, why });
    const isOnMap = (map, cell) => isPlainObject(cell) && isWholeBetween(cell.x, 0, map.w - 1) && isWholeBetween(cell.y, 0, map.h - 1);
    const offMapWords = (map, what, cell) => what + ' is at (' + quoted(cell.x) + ', ' + quoted(cell.y) + '), off a map ' + map.w + ' by ' + map.h + '; fix: x from 0 to ' + (map.w - 1) + ' and y from 0 to ' + (map.h - 1);
    const idWords = (what, id, limits) => what + ' id ' + quoted(id) + ' is not an id; fix: up to ' + limits.ID_LENGTH + ' letters, digits, "-" or "_" (ID_LENGTH), starting with a letter or digit';

    /**
     * @typedef {Object} PartRule   how one list of a saved map is read
     * @property {string} part                 its field in the map
     * @property {number} most                 the most rows it may hold
     * @property {string} mostName             what that bound is, for the reason: a LIMITS name
     * @property {boolean} [isExact]           it must hold exactly "most" rows (the tiles: one a cell)
     * @property {function(*, number): {row: *, why: string|null}} cleanOne   (row, index) -> its copy, or why not
     * @property {function(Array): (string|null)} [listProblem]   why the list as a whole is refused, asked before any
     *   row is read (the cells in all regions)
     */

    /**
     * A list read from saved data, cleaned row by row, or why not: the first row refused, by its place in the list.
     * A hole in the list is read as undefined, so it is refused like any other missing row.
     * @param {*} list
     * @param {PartRule} rule
     * @returns {{rows: Array|null, why: string|null}}
     * @complexity O(rows)
     */
    const cleanList = (list, rule) => {
      const { part, most, mostName } = rule;
      if (!Array.isArray(list)) return { rows: null, why: part + ' is ' + quoted(list) + '; fix: a list of rows, empty for none' };
      if (list.length > most || (rule.isExact && list.length !== most)) return { rows: null, why: part + ' holds ' + list.length + ' rows; fix: ' + (rule.isExact ? 'exactly ' : 'at most ') + most + ' (' + mostName + ')' };
      const listWhy = rule.listProblem ? rule.listProblem(list) : null;
      if (listWhy !== null) return { rows: null, why: listWhy };
      const results = Array.from(list, rule.cleanOne);
      const failedAt = results.findIndex((result) => result.why !== null);
      if (failedAt >= 0) return { rows: null, why: part + '[' + failedAt + ']: ' + results[failedAt].why };
      return { rows: results.map((result) => result.row), why: null };
    };

    const cleanTile = (map, allowsNoGround) => (tileId, index) => {
      if (hasOwn(tiles, tileId) || (allowsNoGround && tileId === null)) return kept(tileId);
      const cell = '(' + (index % map.w) + ', ' + Math.floor(index / map.w) + ')';
      return refused('cell ' + cell + ' holds ' + quoted(tileId) + ', which is not a tile in force; fix: use one of ' + Object.keys(tiles).join(', ') + ', or read it with a maker configured with that tile');
    };
    const cleanWall = (map, limits, mapTiling) => {
      const validSides = Kit.edges.sidesFor(mapTiling);
      return (wall) => {
        if (!isPlainObject(wall)) return refused('the wall is ' + quoted(wall) + '; fix: give { x, y, side, kind }');
        if (!isOnMap(map, wall)) return refused(offMapWords(map, 'the wall', wall));
        if (!validSides.includes(wall.side)) return refused('the wall at (' + wall.x + ', ' + wall.y + ') has side ' + quoted(wall.side) + '; fix: use ' + validSides.join(', '));
        if (!hasOwn(wallKinds, wall.kind)) return refused('the wall at (' + wall.x + ', ' + wall.y + ') is of kind ' + quoted(wall.kind) + ', which is not a wall kind in force; fix: use one of ' + Object.keys(wallKinds).join(', '));
        const ownWhy = Kit.doors.ownFieldsProblem(wall, WALL_FIELDS, WALL_RESERVED_FIELDS, limits);
        if (ownWhy !== null) return refused('the wall at (' + wall.x + ', ' + wall.y + ') ' + ownWhy);
        return kept({ x: wall.x, y: wall.y, side: wall.side, kind: wall.kind, ...ownPlainCopy(wall, WALL_FIELDS) });
      };
    };
    const cleanDoor = (map, limits, mapDoors, mapTiling) => (door) => {
      const bounds = {
        ID_LENGTH: limits.ID_LENGTH, LABEL_LENGTH: limits.LABEL_LENGTH, KEY_LENGTH: limits.KEY_LENGTH, COORDINATE_MAX: Math.max(map.w, map.h) - 1,
        OWN_ITEMS_MAX: limits.OWN_ITEMS_MAX, OWN_TEXT_LENGTH: limits.OWN_TEXT_LENGTH, tiling: mapTiling.id,
      };
      const result = mapDoors.cleanedOrWhy(door, bounds);
      if (!result.ok) return refused(result.why);
      return isOnMap(map, result.door) ? kept(result.door) : refused(offMapWords(map, 'door "' + result.door.id + '"', result.door));
    };
    const cleanLight = (map, limits) => (light) => {
      const problem = lightSet.problemOf(light, limits);
      if (problem !== null) return refused(problem);
      if (!Kit.doors.isId(light.id, limits.ID_LENGTH)) return refused(idWords('the light', light.id, limits));
      const name = 'light "' + light.id + '"';
      if (!isOnMap(map, light)) return refused(offMapWords(map, name, light));
      if (light.bright > limits.LIGHT_REACH_MAX || light.dim > limits.LIGHT_REACH_MAX) return refused(name + ' reaches ' + light.bright + ' and ' + light.dim + ' cells; fix: at most ' + limits.LIGHT_REACH_MAX + ' each (LIGHT_REACH_MAX)');
      if (light.colour !== undefined && !isColour(light.colour, limits.COLOUR_LENGTH)) return refused(name + ' has colour ' + quoted(light.colour) + '; fix: ' + COLOUR_WORDS + ', at most ' + limits.COLOUR_LENGTH + ' characters (COLOUR_LENGTH)');
      return kept(lightCopy(light));
    };
    /** Why a region's cells are refused, or null: a list of cells on the map, at most one a cell of it. Repeats pass, as regionSet lets them. */
    const regionCellsProblem = (map, name, cells) => {
      if (!Array.isArray(cells) || cells.length > map.w * map.h) return name + ' has cells ' + quoted(cells) + '; fix: a list of { x, y }, at most one a cell of the map (' + map.w * map.h + ')';
      const offAt = Array.from(cells, (cell) => isOnMap(map, cell)).indexOf(false);
      if (offAt < 0) return null;
      const cell = cells[offAt];
      return name + ', cells[' + offAt + ']: ' + (isPlainObject(cell) ? offMapWords(map, 'the cell', cell) : 'is ' + quoted(cell) + '; fix: give { x, y }');
    };
    /** Why a region row read from saved data is refused, or null. */
    const regionProblem = (map, region, limits) => {
      if (!isPlainObject(region)) return 'the region is ' + quoted(region) + '; fix: give { id, label, cells, look? }';
      if (!Kit.doors.isId(region.id, limits.ID_LENGTH)) return idWords('the region', region.id, limits);
      const name = 'region "' + region.id + '"';
      if (!Kit.doors.isPlainText(region.label, limits.LABEL_LENGTH)) return name + ' has label ' + quoted(region.label) + '; fix: plain text of at most ' + limits.LABEL_LENGTH + ' characters (LABEL_LENGTH), with no angle brackets or control characters';
      const cellsWhy = regionCellsProblem(map, name, region.cells);
      if (cellsWhy !== null) return cellsWhy;
      if (region.look !== undefined && !Kit.doors.isId(region.look, limits.ID_LENGTH)) return name + ' has look ' + quoted(region.look) + '; fix: the id of one of the Board\'s region looks, or leave it out';
      const ownWhy = Kit.doors.ownFieldsProblem(region, REGION_FIELDS, REGION_FIELDS, limits);
      return ownWhy === null ? null : name + ' ' + ownWhy;
    };
    const cleanRegion = (map, limits) => (region) => {
      const problem = regionProblem(map, region, limits);
      if (problem !== null) return refused(problem);
      const row = { id: region.id, label: region.label, cells: Array.from(region.cells, (cell) => ({ x: cell.x, y: cell.y })) };
      const kitPart = region.look === undefined ? row : { ...row, look: region.look };
      return kept({ ...kitPart, ...ownPlainCopy(region, REGION_FIELDS) });
    };
    const cleanArt = (map, limits) => (art) => {
      const problem = artProblem(map, art, limits);
      return problem === null ? kept(artCopy(art)) : refused(problem);
    };

    /** How each list of a saved map is read, in the order a map holds them. */
    const partRules = (map, bounds, allowsNoGround, mapDoors, mapTiling) => [
      { part: 'tiles', most: map.w * map.h, mostName: 'one a cell of a map ' + map.w + ' by ' + map.h, isExact: true, cleanOne: cleanTile(map, allowsNoGround) },
      { part: 'walls', most: bounds.WALLS_MAX, mostName: 'WALLS_MAX', cleanOne: cleanWall(map, bounds, mapTiling) },
      { part: 'doors', most: bounds.DOORS_MAX, mostName: 'DOORS_MAX', cleanOne: cleanDoor(map, bounds, mapDoors, mapTiling) },
      { part: 'lights', most: bounds.LIGHTS_MAX, mostName: 'LIGHTS_MAX', cleanOne: cleanLight(map, bounds) },
      { part: 'regions', most: bounds.REGIONS_MAX, mostName: 'REGIONS_MAX', cleanOne: cleanRegion(map, bounds), listProblem: (list) => regionCellsTotalProblem(list, bounds) },
      { part: 'art', most: bounds.ART_MAX, mostName: 'ART_MAX', cleanOne: cleanArt(map, bounds) },
    ];

    /**
     * The first pair of rows in a list that share a key, or null.
     * @param {Object[]} rows
     * @param {function(Object): string} keyOf
     * @returns {{index: number, firstIndex: number}|null} the later row and the row before it with the same key
     * @complexity O(rows)
     */
    const firstRepeat = (rows, keyOf) => {
      const firstAt = new Map();
      for (let index = 0; index < rows.length; index++) {
        const key = keyOf(rows[index]);
        if (firstAt.has(key)) return { index, firstIndex: firstAt.get(key) };
        firstAt.set(key, index);
      }
      return null;
    };

    /** One name for a boundary, whichever cell beside it names it: the west side of (4, 2) is the east side of (3, 2). */
    const boundaryKey = (x, y, side, mapTiling) => {
      if (isSquareTiling(mapTiling)) {
        if (side === 'west') return (x - 1) + ',' + y + ',east';
        if (side === 'north') return x + ',' + (y - 1) + ',south';
        return x + ',' + y + ',' + side;
      }
      const canon = Kit.edges([{ x, y, side }], mapTiling).rows[0];
      return canon.x + ',' + canon.y + ',' + canon.side;
    };
    const doorPlaceKey = (mapTiling) => (door) => (door.side === null ? 'cell ' + door.x + ',' + door.y : boundaryKey(door.x, door.y, door.side, mapTiling));

    /** Why a cleaned map breaks a rule of the edits (one id a row, one wall a boundary, one door a place), or null. */
    const repeatProblem = (map, mapTiling) => {
      const idLists = [['doors', 'door'], ['lights', 'light'], ['regions', 'region'], ['art', 'picture']];
      for (const [part, what] of idLists) {
        const repeat = firstRepeat(map[part], (row) => row.id);
        if (repeat) return part + '[' + repeat.index + ']: id "' + map[part][repeat.index].id + '" is the id of ' + part + '[' + repeat.firstIndex + '] too; fix: give each ' + what + ' its own id';
      }
      const wallRepeat = firstRepeat(map.walls, (wall) => boundaryKey(wall.x, wall.y, wall.side, mapTiling));
      if (wallRepeat) return 'walls[' + wallRepeat.index + ']: stands on the boundary walls[' + wallRepeat.firstIndex + '] stands on; fix: one wall a boundary, so leave one out';
      const doorRepeat = firstRepeat(map.doors, doorPlaceKey(mapTiling));
      if (doorRepeat) return 'doors[' + doorRepeat.index + ']: stands where doors[' + doorRepeat.firstIndex + '] stands; fix: one door a boundary or cell, so move or leave one out';
      return null;
    };

    /** Why a saved map is not an object with a size in bounds, or null. */
    const savedSizeProblem = (untrusted, bounds) => {
      if (!isPlainObject(untrusted)) return 'the map is ' + quoted(untrusted) + '; fix: a saved map is an object { w, h, tiles, walls, doors, lights, regions, art }';
      const isSized = isWholeBetween(untrusted.w, 1, bounds.SIDE_MAX) && isWholeBetween(untrusted.h, 1, bounds.SIDE_MAX);
      if (isSized) return null;
      // A map with no size at all is said so: "undefined by undefined cells" tells a person nothing.
      const missing = ['w', 'h'].filter((side) => untrusted[side] === undefined);
      if (missing.length) return 'the map has no ' + missing.join(' and no ') + '; fix: give w and h, whole numbers from 1 to ' + bounds.SIDE_MAX + ' (SIDE_MAX)';
      return 'the map is ' + quoted(untrusted.w) + ' by ' + quoted(untrusted.h) + ' cells; fix: whole numbers from 1 to ' + bounds.SIDE_MAX + ' (SIDE_MAX)';
    };

    /** LIMITS with a caller's laid over them, each a whole number above 0 (or boolean strictBounds). */
    const limitsOver = (given, where = 'cleaned', base = activeLimits) => {
      if (!isPlainObject(given)) fail(where, 'limits are ' + shown(given) + '; fix: pass rows of LIMITS such as { SIDE_MAX: 64 }, or leave them out');
      Object.entries(given).forEach(([name, value]) => {
        if (name === 'strictBounds') {
          if (typeof value !== 'boolean') fail(where, 'limit strictBounds = ' + shown(value) + '; fix: pass true or false');
          return;
        }
        if (!hasOwn(LIMITS, name) || !isWholeBetween(value, 1, Number.MAX_SAFE_INTEGER)) fail(where, 'limit ' + name + ' = ' + shown(value) + '; fix: the limits are ' + Object.keys(LIMITS).join(', ') + ', each a whole number above 0');
      });
      return { ...base, ...given };
    };

    /**
     * A map read from saved or pasted data, checked, saying why when it is refused. The rules are those of cleaned.
     * @param {*} untrusted
     * @param {Object<string, number>} [limits]   rows laid over LIMITS
     * @returns {{ok: true, map: MapData, why: null} | {ok: false, map: null, why: string}}
     * @throws only when the limits themselves are malformed (they are the caller's, not the file's)
     * @complexity O(cells + rows + their text) time and space; sizes are checked before anything is walked
     * @example
     * const read = Kit.mapMake.cleanedOrWhy(JSON.parse(pasted));
     * if (!read.ok) status.textContent = 'Not loaded: ' + read.why;
     */
    const cleanedOrWhy = (untrusted, limits = {}) => readMap(untrusted, limitsOver(limits, 'cleaned', activeLimits), false);

    /**
     * A map read from data, checked by the rules of cleaned.
     * @param {*} untrusted
     * @param {Object<string, number>} bounds    LIMITS with the caller's laid over them
     * @param {boolean} allowsNoGround            a tile may be null: a cell with no ground (a viewer's unknown cell)
     * @returns {{ok: true, map: MapData, why: null} | {ok: false, map: null, why: string}}
     * @complexity O(cells + rows + their text)
     */
    const readMap = (untrusted, bounds, allowsNoGround) => {
      const sizeWhy = savedSizeProblem(untrusted, bounds);
      if (sizeWhy !== null) return { ok: false, map: null, why: sizeWhy };
      if (untrusted.tiling !== undefined && !isTilingId(untrusted.tiling)) {
        return { ok: false, map: null, why: 'the map has tiling ' + quoted(untrusted.tiling) + '; fix: use one of ' + Object.keys(Kit.tiling.KINDS).join(', ') + ', or leave it out' };
      }
      const map = /** @type {Object} */ ({ w: untrusted.w, h: untrusted.h, ...(untrusted.tiling !== undefined ? { tiling: untrusted.tiling } : {}) });
      const mapTiling = tilingOfMap(map);
      const mapDoors = doorsOf(map);
      for (const rule of partRules(map, bounds, allowsNoGround, mapDoors, mapTiling)) {
        const result = cleanList(untrusted[rule.part], rule);
        if (result.why !== null) return { ok: false, map: null, why: result.why };
        map[rule.part] = result.rows;
      }
      const whyNot = [repeatProblem(map, mapTiling), lightWorkProblem(map, bounds), ownTotalProblem(map, bounds)].find((why) => why !== null);
      return whyNot === undefined ? { ok: true, map, why: null } : { ok: false, map: null, why: whyNot };
    };

    // ---- a map as a scene, and a view as a map --------------------------------------------------------------------

    /** A copy of plain data, lists and objects copied all the way down, so a caller may change it freely. */
    const plainCopyOf = (value) => {
      if (Array.isArray(value)) return value.map(plainCopyOf);
      if (isPlainObject(value)) return Object.fromEntries(Object.keys(value).map((name) => [name, plainCopyOf(value[name])]));
      return value;
    };

    /**
     * A made map as a scene for Kit.viewerView.of: the ground as the board, and each of the map's own lists as a
     * kind of thing, plain copies with nothing added to a row and nothing left out (a game's own fields too).
     * @param {MapData} map
     * @returns {{board: {w: number, h: number, tiles: string[], tiling?: string}, things: Object<string, Object[]>}}
     * @complexity O(cells + rows)
     * @example
     * const scene = Kit.mapMake.sceneOf(map);
     * const view = Kit.viewerView.of({ board: { ...scene.board, light }, things: { ...scene.things, pieces } }, viewer, { rules: Kit.mapMake.viewRules() });
     */
    const sceneOf = (map) => {
      checkMap(map, 'sceneOf');
      const things = Object.fromEntries(MAP_LISTS.map((part) => [part, plainCopyOf(map[part])]));
      const board = { w: map.w, h: map.h, tiles: map.tiles.slice(), ...(map.tiling !== undefined ? { tiling: map.tiling } : {}) };
      return { board, things };
    };

    /** A list of a view's things, or none when the view has no such kind. */
    const viewListOf = (group, part) => (group === undefined || group[part] === undefined ? [] : group[part]);

    /**
     * A viewer's view back as map data of the shape of a made map, holding only what the view holds.
     * @param {Object} view                        what Kit.viewerView.of returned: { viewer, board, things, lastSeen }
     * @param {Object<string, number>} [limits]    rows laid over LIMITS
     * @returns {MapData} tiles may be null
     * @throws when the view is not of that shape, or a part of it breaks a rule of cleaned (the words say which)
     * @complexity O(cells + rows + their text)
     * @example const board = Kit.mapMake.boardOf(Kit.mapMake.mapOfView(view), { unknown: Kit.mapMake.UNKNOWN_GROUND });
     */
    const mapOfView = (view, limits = {}) => {
      const bounds = limitsOver(limits, 'mapOfView', activeLimits);
      const shapeFix = '; fix: pass what Kit.viewerView.of returned: { viewer, board: { w, h, tiles }, things, lastSeen }';
      if (!isPlainObject(view) || !isPlainObject(view.board) || !isPlainObject(view.things)) fail('mapOfView', 'the view is ' + viewWords(view) + shapeFix);
      if (view.lastSeen !== undefined && !isPlainObject(view.lastSeen)) fail('mapOfView', 'the view\'s lastSeen is ' + quoted(view.lastSeen) + shapeFix);
      const joined = (part) => {
        const shownNow = viewListOf(view.things, part);
        const before = VIEW_REMEMBERED_LISTS.includes(part) ? viewListOf(view.lastSeen, part) : [];
        if (!Array.isArray(shownNow) || !Array.isArray(before)) fail('mapOfView', 'the view\'s ' + part + ' is not a list' + shapeFix);
        return [...shownNow, ...before];
      };
      const listsOf = (part) => (part === 'regions' ? joinedRegions(joined('regions'), viewListOf(view.lastSeen, 'regions'), bounds) : joined(part));
      const untrusted = {
        w: view.board.w,
        h: view.board.h,
        tiles: view.board.tiles,
        ...(view.board.tiling !== undefined ? { tiling: view.board.tiling } : {}),
        ...Object.fromEntries(MAP_LISTS.map((part) => [part, listsOf(part)])),
      };
      const read = readMap(untrusted, bounds, true);
      if (!read.ok) fail('mapOfView', 'in the view, ' + read.why);
      return read.map;
    };

    /**
     * A region's two parts in a view joined by id: the part shown now with the cells last seen added (each cell
     * once), then the regions only last seen. Rows that are not regions with a list of cells, and parts that hold
     * more cells than REGION_CELLS_MAX, are left as they are, for the rules of cleaned to refuse in their words.
     * @param {Array} shownNow   things.regions
     * @param {*} before         lastSeen.regions
     * @param {Object} bounds
     * @returns {Array}
     * @complexity O(regions + their cells)
     */
    const joinedRegions = (shownNow, before, bounds) => {
      if (!Array.isArray(before)) fail('mapOfView', 'the view\'s lastSeen regions is not a list; fix: pass what Kit.viewerView.of returned');
      const isJoinable = (row) => isPlainObject(row) && typeof row.id === 'string' && Array.isArray(row.cells);
      const isSmall = regionCellCount([...shownNow, ...before]) <= bounds.REGION_CELLS_MAX;
      if (!isSmall || ![...shownNow, ...before].every(isJoinable)) return [...shownNow, ...before];
      const beforeById = new Map(before.map((row) => [row.id, row]));
      const shownIds = new Set(shownNow.map((row) => row.id));
      const joinedNow = shownNow.map((row) => (beforeById.has(row.id) ? { ...row, cells: cellsJoined(row.cells, beforeById.get(row.id).cells) } : row));
      return [...joinedNow, ...before.filter((row) => !shownIds.has(row.id))];
    };

    /** Two lists of cells as one, the first's cells then the second's not already in it. */
    const cellsJoined = (first, second) => {
      const keyOf = (cell) => (isPlainObject(cell) ? cell.x + ',' + cell.y : null);
      const inFirst = new Set(first.map(keyOf));
      return [...first, ...second.filter((cell) => !inFirst.has(keyOf(cell)))];
    };

    /** A view in a message: its own keys, or what it is. */
    const viewWords = (view) => (isPlainObject(view) ? 'an object with ' + (Object.keys(view).join(', ') || 'nothing') + ' (board ' + quoted(view.board) + ', things ' + quoted(view.things) + ')' : quoted(view));

    /**
     * A map read from saved data, checked: a copy holding only the known fields, or null when anything is out of
     * bounds. Sizes, counts and text lengths are held to LIMITS (or the caller's own), every id is an id, every tile
     * and wall kind is one in force, every row stands on the map, ids are not repeated in a list, no boundary holds
     * two walls and no place two doors, every light colour is a colour (COLOUR_WORDS), every picture address is one
     * of SOURCE_FORMS, and every text is plain text (Kit.doors.isPlainText). So a hostile file cannot make a huge
     * board or carry markup. To say why a map is refused, use cleanedOrWhy: this is its map, or null.
     * @param {*} untrusted   data as JSON.parse or structuredClone gives it (an object whose fields run code is not)
     * @param {Object<string, number>} [limits]   rows laid over LIMITS
     * @returns {MapData|null}
     * @throws only when the limits themselves are malformed (they are the caller's, not the file's)
     * @complexity O(cells + rows + their text) time and space; sizes are checked before anything is walked
     */
    const cleaned = (untrusted, limits = {}) => cleanedOrWhy(untrusted, limits).map;

    // ---- laying a caller's rows over these ------------------------------------------------------------------------

    /**
     * The same functions with a caller's rows, limits and optional tiling laid over these tables.
     * @param {{tiles?: Object<string, Object|null>, wallKinds?: Object<string, WallKind|null>, doors?: Object, light?: Object, limits?: Object<string, number>, tiling?: string|Object}} [options]
     * @returns {Object} the members of Kit.mapMake, over the merged tables
     * @throws when an option is unknown, a row is malformed, or null names a row not in force or the blank tile
     * @example
     * const maker = Kit.mapMake.configured({
     *   tiles: { lava: { label: 'Lava', blocksMove: false, blocksSight: false, moveCost: 4 } },
     *   wallKinds: { hedge: { label: 'Hedge', blocksMove: true, blocksSight: true } },
     *   doors: { states: { gate: { label: 'Gate shut', blocksMove: true, blocksSight: false } } },
     * });
     */
    const configured = (options = {}) => {
      if (!isPlainObject(options)) fail('configured', 'options are ' + shown(options) + '; fix: pass { tiles?, wallKinds?, doors?, light?, limits?, tiling? }');
      const unknown = Object.keys(options).find((name) => !OPTION_NAMES.includes(name));
      if (unknown !== undefined) fail('configured', 'unknown option "' + unknown + '"; fix: the options are ' + OPTION_NAMES.join(', '));
      const givenTiles = options.tiles === undefined ? {} : options.tiles;
      const givenWalls = options.wallKinds === undefined ? {} : options.wallKinds;
      if (!isPlainObject(givenTiles) || !isPlainObject(givenWalls)) fail('configured', 'tiles and wallKinds are tables of rows by id; fix: pass objects such as { lava: { label, blocksMove, blocksSight, moveCost } }');
      const nextLimits = options.limits === undefined ? activeLimits : limitsOver(options.limits, 'configured', activeLimits);
      const nextTiling = options.tiling === undefined ? activeTiling : resolveTiling(options.tiling).id;
      const nextDoors =
        options.tiling !== undefined
          ? doors.configured({ ...(options.doors || {}), ...(options.doors && options.doors.tiling !== undefined ? {} : { tiling: nextTiling }) })
          : options.doors === undefined
            ? doors
            : doors.configured(options.doors);
      const nextLight =
        options.tiling !== undefined
          ? lightSet.configured({ ...(options.light || {}), ...(options.light && options.light.tiling !== undefined ? {} : { tiling: nextTiling }) })
          : options.light === undefined
            ? lightSet
            : lightSet.configured(options.light);
      // The kit's fields as checked, then the game's own as a frozen copy, so a later change to the caller's object changes nothing here.
      const tileCopy = (id, row) => ({ id, label: row.label, blocksMove: row.blocksMove, blocksSight: row.blocksSight, moveCost: row.moveCost, ...ownCopy(row, TILE_FIELDS) });
      const wallKindCopy = (_id, row) => ({ label: row.label, blocksMove: row.blocksMove, blocksSight: row.blocksSight, ...ownCopy(row, WALL_KIND_FIELDS) });
      return mapMakeOver({
        tiles: rowsLaidOver(tiles, givenTiles, 'tile', checkTileRow, tileCopy, [BLANK_TILE]),
        wallKinds: rowsLaidOver(wallKinds, givenWalls, 'wall kind', checkWallKindRow, wallKindCopy, []),
        doors: nextDoors,
        light: nextLight,
        limits: nextLimits,
        tiling: nextTiling,
      });
    };

    // ---- a viewer's view as the Board draws it, and the rows a maker's scene needs ------------------------------

    /** A view's seen mask, checked against its board: one 0 or 1 a cell. */
    const seenMaskOf = (view, cells) => {
      const seen = view.board.seen;
      const isMask = !!seen && typeof seen === 'object' && seen.length === cells && Array.from(seen).every((value) => value === 0 || value === 1);
      if (!isMask) fail('boardViewOf', 'the view\'s board.seen is not one 0 or 1 a cell (' + cells + '); fix: pass what Kit.viewerView.of returned');
      return Uint8Array.from(seen);
    };

    /**
     * The light level of each cell of a view, as Kit.light.boardLight reads them: the view's level on a cell seen
     * now, 0 elsewhere (boardLight reads no level there); with no light map in the view, the brightest level on
     * every cell, so a scene with no lights is drawn fully lit where it is seen.
     */
    const viewLevelsOf = (view, seen) => {
      const levels = view.board.light;
      const brightest = lightSet.LEVEL_NAMES.length - 1;
      if (levels === null || levels === undefined) return Uint8Array.from(seen, () => brightest);
      if (typeof levels !== 'object' || levels.length !== seen.length) fail('boardViewOf', 'the view\'s board.light is not one level a cell; fix: pass what Kit.viewerView.of returned, made from a scene whose board.light is Kit.light.levels');
      return Uint8Array.from(seen, (isSeen, index) => {
        if (!isSeen) return 0;
        const level = levels[index];
        if (!isWholeBetween(level, 0, brightest)) fail('boardViewOf', 'the view\'s board.light at cell ' + index + ' is ' + quoted(level) + '; fix: a light level from 0 to ' + brightest + ' (Kit.light.LEVELS) on every cell seen now');
        return level;
      });
    };

    /** A view's list of pieces (things or lastSeen), checked as a list of plain rows, copied. */
    const viewPiecesOf = (group, where) => {
      const pieces = viewListOf(group, 'pieces');
      const isList = Array.isArray(pieces) && pieces.every((piece) => isPlainObject(piece) && (piece.states === undefined || Array.isArray(piece.states)));
      if (!isList) fail('boardViewOf', 'the view\'s ' + where + '.pieces is not a list of pieces (each with states a list, or none); fix: pass what Kit.viewerView.of returned');
      return pieces.map(plainCopyOf);
    };

    /** A piece last seen, carrying the remembered state once. */
    const rememberedPiece = (piece, state) => {
      const states = piece.states === undefined ? [] : piece.states;
      return { ...piece, states: states.includes(state) ? states : [...states, state] };
    };

    /** boardViewOf's options, checked, with their defaults. */
    const boardViewOptionsOf = (options) => {
      if (!isPlainObject(options)) fail('boardViewOf', 'options are ' + quoted(options) + '; fix: pass { brightness?, rememberedState?, limits? }, or leave them out');
      const stray = Object.keys(options).find((name) => !BOARD_VIEW_OPTION_NAMES.includes(name));
      if (stray !== undefined) fail('boardViewOf', 'unknown option ' + quoted(stray) + '; fix: the options are ' + BOARD_VIEW_OPTION_NAMES.join(', '));
      const rememberedState = options.rememberedState === undefined ? REMEMBERED_PIECE_STATE : options.rememberedState;
      if (!Kit.doors.isId(rememberedState, LIMITS.ID_LENGTH)) fail('boardViewOf', 'rememberedState is ' + quoted(rememberedState) + '; fix: the id of a piece state the Board draws, or leave it out for "' + REMEMBERED_PIECE_STATE + '"');
      return { brightness: options.brightness === undefined ? {} : options.brightness, rememberedState, limits: options.limits === undefined ? {} : options.limits };
    };

    /**
     * Everything Kit.ui.Board takes to draw one viewer's view, from that view alone, so a screen keeps no cutting,
     * lighting or remembering code of its own.
     * - board: boardOf(mapOfView(view)), null on a cell the viewer knows nothing of (draw that as no ground);
     * - light: one brightness a cell for the Board's light prop (Kit.light.boardLight, by the BRIGHTNESS rows of
     *   the light in force here): a cell seen now by the level the view gives it (with no light map in the view,
     *   fully lit), a cell known but not seen now by the remembered row, an unknown cell 0;
     * - pieces: the view's pieces shown now as sent, then those last seen, each carrying the rememberedState once;
     * - regions: the view's regions joined by id (mapOfView), each with id, label, look when it has one, cells,
     *   and the game's own fields the view carries.
     * @param {Object} view   what Kit.viewerView.of returned: { viewer, board: { w, h, tiles, seen, light }, things, lastSeen }
     * @param {{brightness?: Object<string, number>, rememberedState?: string, limits?: Object<string, number>}} [options]
     *   brightness: rows laid over Kit.light.BRIGHTNESS (seenBright, seenDim, seenDark, remembered, unseen, each 0
     *   to 1); rememberedState: the piece state of a piece last seen, default "remembered" (Kit.boardPicture
     *   PIECE_STATES); limits: rows laid over LIMITS, for mapOfView
     * @returns {{board: Object, light: Float32Array, pieces: Object[], regions: RegionRow[]}}
     * @throws when the view is not of that shape, breaks a rule of cleaned, or an option is unknown or malformed
     * @complexity O(cells + rows + their text)
     * @example
     * const drawn = maker.boardViewOf(view);
     * h(Kit.ui.Board, { board: drawn.board, light: drawn.light, pieces: drawn.pieces, regions: drawn.regions });
     */
    const boardViewOf = (view, options = {}) => {
      const chosen = boardViewOptionsOf(options);
      const map = mapOfView(view, chosen.limits);
      const board = boardOf(map);
      const seen = seenMaskOf(view, map.w * map.h);
      const known = Uint8Array.from(map.tiles, (tile) => (tile === null ? 0 : 1));
      const light = lightSet.boardLight(seen, known, viewLevelsOf(view, seen), chosen.brightness);
      const rememberedPieces = viewPiecesOf(view.lastSeen, 'lastSeen').map((piece) => rememberedPiece(piece, chosen.rememberedState));
      const pieces = [...viewPiecesOf(view.things, 'things'), ...rememberedPieces];
      return { board, light, pieces, regions: map.regions };
    };

    /**
     * The rows of Kit.viewerView a scene from this maker needs, so maker.sceneOf(map) goes through
     * Kit.viewerView.of for any configured maker: doors by this maker's door states (a game's own state is not
     * refused, and each looks as configured says).
     * @param {{doorOwnerOf?: function(Object): (string|null)}} [options]   doorOwnerOf(door) -> the name of the viewer
     *   who owns a door, or null (Kit.viewerView.doorsRule's ownerOf; default the door's owner field)
     * @returns {{doors: Object}} rows to pass as Kit.viewerView.of's rules
     * @throws when an option is unknown, or doorOwnerOf is not a function
     * @complexity O(1)
     * @example
     * const view = Kit.viewerView.of(maker.sceneOf(map), viewer, { rules: maker.viewRules({ doorOwnerOf: (door) => door.keeper }) });
     */
    const viewRules = (options = {}) => {
      if (!isPlainObject(options)) fail('viewRules', 'options are ' + quoted(options) + '; fix: pass { doorOwnerOf? }, or leave them out');
      const stray = Object.keys(options).find((name) => !VIEW_RULES_OPTION_NAMES.includes(name));
      if (stray !== undefined) fail('viewRules', 'unknown option ' + quoted(stray) + '; fix: the options are ' + VIEW_RULES_OPTION_NAMES.join(', '));
      const ownerOf = options.doorOwnerOf;
      if (ownerOf !== undefined && typeof ownerOf !== 'function') fail('viewRules', 'doorOwnerOf is ' + quoted(ownerOf) + '; fix: give doorOwnerOf(door) -> an owner name or null, or leave it out');
      return { doors: Kit.viewerView.doorsRule(doors, ownerOf === undefined ? {} : { ownerOf }) };
    };

    return {
      TILES: tiles, WALL_KINDS: wallKinds, LIMITS: activeLimits, FILL_REACHES, UNKNOWN_GROUND, doors, light: lightSet, configured, blank, painted, filled, boxed, wallSet, doorAdded, doorRemoved, doorActed,
      lightAdded, lightMoved, lightSwitched, lightRemoved, regionSet, regionRemoved, artPlaced, artRemoved, calibrateGrid, rooms, roomRegions, boardOf, walkCost, cleaned, cleanedOrWhy,
      sceneOf, mapOfView, boardViewOf, viewRules,
    };
  }

  Kit.mapMake = mapMakeOver({ tiles: TILES, wallKinds: WALL_KINDS, doors: Kit.doors, light: Kit.light, limits: LIMITS, tiling: 'square' });
})();
