// Kit tabletop: the rules of a shared tabletop, as plain data over Kit.net keys. Pure: no DOM, no THREE, no network of its own.
//
// Owns:  the key scheme below, the shape of every shared value (and cleaning untrusted ones), who may change what
//        (the `validate` function for Kit.net.session), the board grid built from map rows, a scene's own terrain
//        and the walls and doors on its cell boundaries, what a viewer can see (fog of war), turn order, ink stroke
//        packing, roll and ping announcements, a starter scene, and writing a board made elsewhere onto the table.
// Does not own: drawing, input, sound, or which transport carries the keys (games/table.js and Kit.net do that).
//
// KEY SCHEME (every value is small JSON; "GM" = a sender the transport vouches for as admin)
//   stage                    { scene: <sceneId> }: the scene everyone is looking at            GM
//   scene/<sceneId>          Scene                                                              GM
//   map/<sceneId>/<row>      string, one terrain character per cell of that row (see TERRAIN)   GM
//   terrain/<sceneId>/<code> Terrain: what the character with that UTF-16 code means in this scene's rows,
//                            instead of (or as well as) the built-in TERRAIN                    GM
//   edge/<sceneId>/<row>     EdgeRow { north, west }: character x of each string is the terrain standing on the north
//                            (or west) side of cell (x, row); a space is nothing. Row <height> and character <width>
//                            are the board's south and east rims                                GM
//   door/<sceneId>/<x>.<y>   1 while the door at that cell stands open (absent = closed)        GM, or a player with a token beside it
//   door/<sceneId>/<x>.<y>.<north|west>   1 while the door on that side of that cell stands open   GM, or a player with a
//                            token on one of the two cells the door separates
//   token/<id>               Token (it names the scene it stands in)   GM adds, removes and moves between scenes; its owner
//                            moves it and edits name, hp and conditions; any player may claim an unowned player character
//   sheet/<id>               Sheet for token <id>                      GM, or the token's owner
//   turn                     Turn                       GM; the owner of the token whose turn it is may end that turn
//   ink/<by>/<sceneId>/<stroke>.<part>   InkChunk       the player whose id is <by> (add or erase), or the GM
//   gm/<by>          1                          GM only: lets every screen label who the game masters are
// EVENTS (live moments, never stored; always cleaned before use)
//   roll   { notation, seed, label, tokenId }   everyone re-rolls the notation from the seed, so totals cannot disagree with dice
//   ping   { x, y }                             a pulse on the board, in cells
// PRESENCE (display only, never authority)
//   { name, color, scene: <sceneId they are looking at>, cursor: [x, y], drag: [tokenId, x, y] | null,
//     ruler: [x0, y0, x1, y1] | null, area: [shapeId, x, y, radius] | null }       board coordinates in cells
// A campaign is simply the set of keys: any durable transport store (the hosted database, or a loopback hub kept in
// browser storage with Kit.net.remember) persists and reloads it whole.
// A BOARD OF ANY SIZE travels one key per row: a map row is one string and an edge row two, so at the largest side a
// table can be configured for (LIMITS.BOARD_CEILING) each is a few hundred bytes of a message that may hold 4,000.
// What grows with the board is the number of keys, and so the seconds a session's outbox takes to send them.
//
// @layer compositions
// @needs core space net net-trust dice sight tiling
(() => {
  // ---- tables ------------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} Terrain
   * @property {string} id
   * @property {string} label          shown on the game master's palette
   * @property {boolean} blocksSight
   * @property {boolean} blocksMove
   * @property {number} moveCost       multiplier for stepping into the cell
   * @property {boolean} [isDoor]
   */
  /**
   * What each map character means. One row per kind of cell; add a row to add terrain.
   * @type {Object<string, Terrain>}
   */
  const TERRAIN = {
    '.': { id: 'floor', label: 'Floor', blocksSight: false, blocksMove: false, moveCost: 1 },
    '#': { id: 'wall', label: 'Wall', blocksSight: true, blocksMove: true, moveCost: 1 },
    '~': { id: 'rough', label: 'Rough', blocksSight: false, blocksMove: false, moveCost: 2 },
    '+': { id: 'door', label: 'Door', blocksSight: true, blocksMove: true, moveCost: 1, isDoor: true },
    o: { id: 'pillar', label: 'Pillar', blocksSight: true, blocksMove: true, moveCost: 1 },
    c: { id: 'crate', label: 'Crate', blocksSight: false, blocksMove: true, moveCost: 1 },
    '*': { id: 'brazier', label: 'Brazier', blocksSight: false, blocksMove: true, moveCost: 1 },
  };
  /** A door standing open: never stored in a map row, produced by overlaying door/<x>.<y> keys. */
  const OPEN_DOOR = { id: 'door-open', label: 'Open door', blocksSight: false, blocksMove: false, moveCost: 1, isDoor: true };
  /** What a character missing from TERRAIN (or a cell beyond a short row) is treated as. */
  const UNKNOWN_TERRAIN = TERRAIN['#'];
  const FLOOR_CHARACTER = '.';
  const DOOR_CHARACTER = '+';

  /** The generic abilities on a character sheet. @type {Array<{id: string, label: string}>} */
  const STATS = [
    { id: 'might', label: 'Might' },
    { id: 'agility', label: 'Agility' },
    { id: 'wits', label: 'Wits' },
    { id: 'spirit', label: 'Spirit' },
  ];
  /** The stat added to a d20 when turn order is rolled. */
  const INITIATIVE_STAT = 'agility';

  /** Markers a token can carry. @type {Array<{id: string, label: string, color: string}>} */
  const CONDITIONS = [
    { id: 'down', label: 'Down', color: '#b3261e' },
    { id: 'slowed', label: 'Slowed', color: '#3f7cac' },
    { id: 'shaken', label: 'Shaken', color: '#c98a1b' },
    { id: 'warded', label: 'Warded', color: '#4f8f5b' },
    { id: 'burning', label: 'Burning', color: '#d9601a' },
    { id: 'unseen', label: 'Unseen', color: '#6b5b95' },
  ];

  /** Bounds on every shared value. Values outside them are rejected, so one bad client cannot bloat or break a table. */
  const LIMITS = {
    BOARD_MIN: 4,
    /** Largest board side, in cells, of a table built without options. Kit.tabletop.configured({ boardMax }) builds a table that takes more (or less). */
    BOARD_MAX: 40,
    /**
     * Largest board side a table can be configured for, in cells. Not a limit of any one message (see the note on
     * boards above) but of what a table does with the whole board at once. A board is one key per row, plus one per
     * row that holds edges, and a session sends 20 messages a second: 128 rows with edges on every one take about
     * 13 seconds to share, 256 about 26. And every door that opens rebuilds the board: measured (DECISIONS.md), 0.8 ms
     * at 128 a side and 1.8 ms with a wall on a tenth of its boundaries, against 3.1 and 7.9 ms at 256, which is
     * half a frame for each door.
     */
    BOARD_CEILING: 128,
    /** Longest id or label of a scene's own terrain, in characters. */
    TERRAIN_NAME_LENGTH: 40,
    /**
     * Bounds on a terrain's move cost (the multiplier for stepping into a cell). Above nought, because a route search
     * needs every step to cost something: at 0.25 a search told to give up beyond 12 cells looks 48 cells out, and
     * nearer nought it would look across the whole board. At most 20, past which a cell is better marked as blocking.
     */
    MOVE_COST_MIN: 0.25,
    MOVE_COST_MAX: 20,
    NAME_LENGTH: 24,
    SCENE_NAME_LENGTH: 40,
    UNIT_NAME_LENGTH: 6,
    HIT_POINTS_MAX: 999,
    SIGHT_MAX: 30,
    STAT_MIN: -5,
    STAT_MAX: 10,
    NOTES_LENGTH: 600,
    OWNER_ID_LENGTH: 80,
    GUARD_MAX: 40,
    SPEED_MAX: 20,
    MOVES: 4, // named attacks or abilities per sheet
    MOVE_NAME_LENGTH: 20,
    AREA_RADIUS_MAX: 12,
    TURN_ORDER_LENGTH: 40,
    ROLL_LABEL_LENGTH: 40,
    /** Points per ink chunk: 160 points are at most about 2.2 KiB of JSON, well inside a 4 KiB message. */
    INK_POINTS_PER_CHUNK: 160,
    /** Events accepted from one peer per window before the rest are ignored (stops ping and roll floods). */
    EVENTS_PER_WINDOW: 8,
    EVENT_WINDOW_SECONDS: 2,
  };
  /** Ink points are stored as whole numbers of this fraction of a cell, which keeps strokes compact on the wire. */
  const INK_STEPS_PER_CELL = 20;
  /** Points closer than this to the line through their neighbours are dropped when a stroke is finished, in cells. */
  const INK_SIMPLIFY_TOLERANCE = 0.04;
  const DEFAULT_SIGHT = 8;
  const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
  /** Scene ids are part of keys, so they are kept short and to characters every transport's store accepts. */
  const SCENE_ID_PATTERN = /^[a-z0-9-]{1,24}$/;
  const isSceneId = (value) => typeof value === 'string' && SCENE_ID_PATTERN.test(value);
  /** Defaults of a new sheet: a guard an unmodified d20 beats about half the time, and a 30 ft move on a 5 ft grid. */
  const SHEET_DEFAULTS = { guard: 10, speed: 6 };
  /**
   * The largest board side of a table, read from its limits. Anything that is not a table's limits (a caller passing
   * a cleaner straight to Array.map hands it an index there) means the default table.
   * @param {*} limits  LIMITS, or the LIMITS of a table from configured()
   * @returns {number} cells
   */
  const boardMaxOf = (limits) => (limits && Number.isInteger(limits.BOARD_MAX) ? limits.BOARD_MAX : LIMITS.BOARD_MAX);

  // ---- cleaning untrusted values -----------------------------------------------------------------------------------

  const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
  const isWholeBetween = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
  const isShortText = (value, maxLength) => typeof value === 'string' && value.length <= maxLength;
  const isSameJson = (first, second) => JSON.stringify(first) === JSON.stringify(second);
  /** True when an untrusted object carries no fields beyond those its cleaned copy kept (cleaning has checked those). */
  const hasNoExtraFields = (untrusted, cleaned) => Object.keys(untrusted).length === Object.keys(cleaned).length;

  /**
   * @typedef {Object} Scene
   * @property {string} name
   * @property {number} width          cells
   * @property {number} height         cells
   * @property {boolean} fog           false lights the whole board for everyone
   * @property {string} rule           a key of Kit.measure.RULES
   * @property {number} unitsPerCell   for example 5
   * @property {string} unitName       for example "ft"
   * @property {{x: number, y: number}} entry  the cell a travelling party arrives at
   * @property {string} [tiling]       optional key of Kit.tiling.KINDS ('square', 'square-sides', 'hex-pointy', 'hex-flat')
   */
  /** Whether a tiling id is one of Kit.tiling.KINDS. */
  const isTilingId = (value) => typeof value === 'string' && Object.prototype.hasOwnProperty.call(Kit.tiling.KINDS, value);
  /** Whether a tiling id uses hexagons rather than squares. */
  const isHexTiling = (tiling) => tiling === 'hex-pointy' || tiling === 'hex-flat';

  /**
   * @param {*} value untrusted
   * @param {Object} [limits]  the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @returns {Scene|null} a copy holding only the known fields, or null when any is missing or out of bounds
   */
  function cleanScene(value, limits = LIMITS) {
    if (!isPlainObject(value)) return null;
    const { name, width, height, fog, rule, unitsPerCell, unitName, entry, tiling } = value;
    const boardMax = boardMaxOf(limits);
    const hasValidTiling = tiling === undefined || isTilingId(tiling);
    const isValid =
      isShortText(name, LIMITS.SCENE_NAME_LENGTH) && isWholeBetween(width, LIMITS.BOARD_MIN, boardMax) && isWholeBetween(height, LIMITS.BOARD_MIN, boardMax) &&
      typeof fog === 'boolean' && Object.prototype.hasOwnProperty.call(Kit.measure.RULES, rule) && Number.isFinite(unitsPerCell) && unitsPerCell > 0 && isShortText(unitName, LIMITS.UNIT_NAME_LENGTH) &&
      isPlainObject(entry) && isWholeBetween(entry.x, 0, width - 1) && isWholeBetween(entry.y, 0, height - 1) && hasValidTiling;
    if (!isValid) return null;
    const cleaned = { name, width, height, fog, rule, unitsPerCell, unitName, entry: { x: entry.x, y: entry.y } };
    return tiling === undefined ? cleaned : { ...cleaned, tiling };
  }

  /**
   * @param {*} value untrusted
   * @returns {{scene: string}|null} which scene the table is on
   */
  const cleanStage = (value) => (isPlainObject(value) && isSceneId(value.scene) ? { scene: value.scene } : null);

  /**
   * A kind of terrain a scene supplies for itself (the value of a terrain/<sceneId>/<code> key), checked.
   * @param {*} value untrusted
   * @returns {Terrain|null} a copy holding only the known fields (`isDoor` only when true), or null when a field is
   *   missing or out of bounds: the id must be 1 to LIMITS.TERRAIN_NAME_LENGTH characters, the label at most that,
   *   and the move cost from LIMITS.MOVE_COST_MIN to LIMITS.MOVE_COST_MAX
   */
  function cleanTerrain(value) {
    if (!isPlainObject(value)) return null;
    const { id, label, blocksSight, blocksMove, moveCost, isDoor } = value;
    const isValid =
      isShortText(id, LIMITS.TERRAIN_NAME_LENGTH) && id.length > 0 && isShortText(label, LIMITS.TERRAIN_NAME_LENGTH) && typeof blocksSight === 'boolean' && typeof blocksMove === 'boolean' &&
      Number.isFinite(moveCost) && moveCost >= LIMITS.MOVE_COST_MIN && moveCost <= LIMITS.MOVE_COST_MAX && (isDoor === undefined || typeof isDoor === 'boolean');
    if (!isValid) return null;
    const terrain = { id, label, blocksSight, blocksMove, moveCost };
    return isDoor === true ? { ...terrain, isDoor: true } : terrain;
  }

  /**
   * @typedef {Object} EdgeRow   the walls and doors on the cell boundaries of one board row
   * @property {string} [north]  character x is the terrain on the north side of cell (x, row); a space is nothing
   * @property {string} [west]   character x is the terrain on the west side of cell (x, row); a space is nothing
   * On a hex tiling a row holds the strings of whichever of that tiling's side names (Kit.edges.sidesFor) it has instead.
   */
  /**
   * @param {*} value untrusted
   * @param {Object} [limits]  the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @param {string} [tiling='square']  tiling id; hex edge rows carry whichever hex side strings are present
   * @returns {Object|null} a copy holding only valid side strings, or null when malformed
   * @complexity O(sides) time and space (at most six strings), each checked in O(its length)
   */
  function cleanEdgeRow(value, limits = LIMITS, tiling = 'square') {
    if (!isPlainObject(value)) return null;
    const longest = boardMaxOf(limits) + 1;
    if (!isHexTiling(tiling)) {
      return isShortText(value.north, longest) && isShortText(value.west, longest) ? { north: value.north, west: value.west } : null;
    }
    const validSides = Kit.edges.sidesFor(tiling);
    const entries = Object.entries(value).filter(([side]) => validSides.includes(side));
    if (!entries.length || !entries.every(([, text]) => isShortText(text, longest))) return null;
    return Object.fromEntries(entries);
  }

  /**
   * @typedef {Object} Token
   * @property {string} scene          id of the scene it stands in
   * @property {string} name
   * @property {string} color          "#rrggbb"
   * @property {number} x              column
   * @property {number} y              row
   * @property {number} hp             current hit points
   * @property {number} hpMax
   * @property {string[]} conditions   ids from CONDITIONS, each at most once
   * @property {string|null} owner     user id of the player who controls it; null = nobody (the GM, or a free seat)
   * @property {'pc'|'npc'} kind       player character or anything the GM runs
   * @property {boolean} hidden        true: only the GM sees it
   * @property {number} sight          how far it sees, in cells
   */
  const CONDITION_IDS = CONDITIONS.map((condition) => condition.id);
  const isConditionList = (value) => Array.isArray(value) && value.length <= CONDITION_IDS.length && value.every((id) => CONDITION_IDS.includes(id)) && new Set(value).size === value.length;
  /**
   * @param {*} value untrusted
   * @param {Object} [limits]  the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @returns {Token|null}
   */
  function cleanToken(value, limits = LIMITS) {
    if (!isPlainObject(value)) return null;
    const { scene, name, color, x, y, hp, hpMax, conditions, owner, kind, hidden, sight } = value;
    const boardMax = boardMaxOf(limits);
    const isValid =
      isSceneId(scene) && isShortText(name, LIMITS.NAME_LENGTH) && typeof color === 'string' && COLOR_PATTERN.test(color) &&
      isWholeBetween(x, 0, boardMax - 1) && isWholeBetween(y, 0, boardMax - 1) &&
      isWholeBetween(hpMax, 1, LIMITS.HIT_POINTS_MAX) && isWholeBetween(hp, 0, hpMax) && isConditionList(conditions) &&
      (owner === null || (isShortText(owner, LIMITS.OWNER_ID_LENGTH) && owner.length > 0)) && (kind === 'pc' || kind === 'npc') &&
      typeof hidden === 'boolean' && isWholeBetween(sight, 0, LIMITS.SIGHT_MAX);
    return isValid ? { scene, name, color, x, y, hp, hpMax, conditions: [...conditions], owner, kind, hidden, sight } : null;
  }

  /**
   * @typedef {Object} Move        a named attack or ability on a sheet
   * @property {string} name
   * @property {string} notation   dice notation rolled for its effect, for example "1d8+3"
   */
  /**
   * @typedef {Object} Sheet
   * @property {Object<string, number>} stats  one whole-number modifier per STATS id
   * @property {number} guard      what an attacker's check must reach to hit
   * @property {number} speed      cells it normally moves in a turn (longer drags are flagged, not forbidden)
   * @property {Move[]} moves
   * @property {string} notes
   */
  const isParsableNotation = (text) => {
    try {
      return !!Kit.dice.parse(text);
    } catch (parseError) {
      return false;
    }
  };
  const isMove = (value) => isPlainObject(value) && Object.keys(value).length === 2 && isShortText(value.name, LIMITS.MOVE_NAME_LENGTH) && value.name.length > 0 && isParsableNotation(value.notation);
  /**
   * @param {*} value untrusted
   * @returns {Sheet|null}
   * @complexity O(stats + moves) time and space; both are capped by LIMITS.
   */
  function cleanSheet(value) {
    if (!isPlainObject(value) || !isPlainObject(value.stats) || !isShortText(value.notes, LIMITS.NOTES_LENGTH)) return null;
    const { stats, guard, speed, moves, notes } = value;
    const isValid =
      STATS.every((stat) => isWholeBetween(stats[stat.id], LIMITS.STAT_MIN, LIMITS.STAT_MAX)) && isWholeBetween(guard, 0, LIMITS.GUARD_MAX) &&
      isWholeBetween(speed, 0, LIMITS.SPEED_MAX) && Array.isArray(moves) && moves.length <= LIMITS.MOVES && moves.every(isMove);
    return isValid ? { stats: Object.fromEntries(STATS.map((stat) => [stat.id, stats[stat.id]])), guard, speed, moves: moves.map((move) => ({ name: move.name, notation: move.notation })), notes } : null;
  }
  /** A sheet with every stat at zero and no moves, for tokens that have none yet. @returns {Sheet} */
  const blankSheet = () => ({ stats: Object.fromEntries(STATS.map((stat) => [stat.id, 0])), ...SHEET_DEFAULTS, moves: [], notes: '' });

  /**
   * @typedef {Object} Turn
   * @property {string[]} order                token ids, first to act first
   * @property {Object<string, number>} scores what each rolled
   * @property {number} index                  position in `order` of the token acting now
   * @property {number} round                  starts at 1
   */
  /**
   * @param {*} value untrusted
   * @returns {Turn|null}
   * @complexity O(order length) time and space, at most LIMITS.TURN_ORDER_LENGTH.
   */
  function cleanTurn(value) {
    if (!isPlainObject(value) || !Array.isArray(value.order) || !isPlainObject(value.scores)) return null;
    const { order, scores, index, round } = value;
    const isValid =
      order.length >= 1 && order.length <= LIMITS.TURN_ORDER_LENGTH && order.every((id) => isShortText(id, LIMITS.OWNER_ID_LENGTH)) && new Set(order).size === order.length &&
      order.every((id) => Number.isFinite(scores[id])) && isWholeBetween(index, 0, order.length - 1) && isWholeBetween(round, 1, Number.MAX_SAFE_INTEGER);
    return isValid ? { order: [...order], scores: Object.fromEntries(order.map((id) => [id, scores[id]])), index, round } : null;
  }

  /**
   * @typedef {Object} InkChunk
   * @property {string} color      "#rrggbb"
   * @property {number[]} points   x0, y0, x1, y1, ... in whole INK_STEPS_PER_CELL-ths of a cell
   */
  /**
   * @param {*} value untrusted
   * @param {Object} [limits]  the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @returns {InkChunk|null}
   * @complexity O(points) time and space, at most LIMITS.INK_POINTS_PER_CHUNK.
   */
  function cleanInk(value, limits = LIMITS) {
    if (!isPlainObject(value) || typeof value.color !== 'string' || !COLOR_PATTERN.test(value.color) || !Array.isArray(value.points)) return null;
    const { points } = value;
    const inkLimit = boardMaxOf(limits) * INK_STEPS_PER_CELL;
    const isValid = points.length >= 4 && points.length % 2 === 0 && points.length <= 2 * LIMITS.INK_POINTS_PER_CHUNK && points.every((step) => isWholeBetween(step, -inkLimit, inkLimit));
    return isValid ? { color: value.color, points: [...points] } : null;
  }

  /**
   * A roll announcement another player sent, checked and parsed.
   * @param {*} data untrusted event data
   * @returns {{plan: Object, seed: number, label: string, tokenId: string|null}|null}
   */
  function cleanRoll(data) {
    if (!isPlainObject(data) || !isWholeBetween(data.seed, 0, 2 ** 32 - 1) || !isShortText(data.label, LIMITS.ROLL_LABEL_LENGTH)) return null;
    try {
      return { plan: Kit.dice.parse(data.notation), seed: data.seed, label: data.label, tokenId: isShortText(data.tokenId, LIMITS.OWNER_ID_LENGTH) ? data.tokenId : null };
    } catch (parseError) {
      return null; // notation another player sent that does not parse is simply not a roll
    }
  }
  /** Is this a position along one axis of a board no larger than `boardMax`, in cells? Off the board by up to a board's width is allowed: a pointer may leave it. */
  const isBoardNumber = (value, boardMax) => Number.isFinite(value) && Math.abs(value) <= boardMax;
  /**
   * @param {*} data untrusted event data
   * @param {Object} [limits]  the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @returns {{x: number, y: number}|null} board position in cells
   */
  const cleanPing = (data, limits = LIMITS) => (isPlainObject(data) && isBoardNumber(data.x, boardMaxOf(limits)) && isBoardNumber(data.y, boardMaxOf(limits)) ? { x: data.x, y: data.y } : null);

  /**
   * @typedef {Object} Presence   what another player says about themselves right now; display only
   * @property {string} name                                   '' when they gave none
   * @property {string|null} color                             "#rrggbb", or null when they gave none
   * @property {string|null} scene                             id of the scene their pointer, drag, ruler and area refer to
   * @property {{x: number, y: number}|null} cursor            where they point, in cells
   * @property {{id: string, x: number, y: number}|null} drag  the token they are holding and where
   * @property {Array<{x: number, y: number}>|null} ruler      the two ends of their ruler
   * @property {{shape: string, x: number, y: number, radius: number}|null} area   the area template they are laying
   */
  const isNumberList = (value, length, boardMax) => Array.isArray(value) && value.length === length && value.every((number) => isBoardNumber(number, boardMax));
  const isAreaList = (value, boardMax) =>
    Array.isArray(value) && value.length === 4 && Object.prototype.hasOwnProperty.call(Kit.measure.AREAS, value[0]) && isNumberList(value.slice(1, 3), 2, boardMax) && Number.isFinite(value[3]) && value[3] >= 0 && value[3] <= LIMITS.AREA_RADIUS_MAX;
  /**
   * Another player's presence object, cleaned field by field: a malformed field becomes null (or '') rather than
   * spoiling the rest, because presence is typed by other pages and arrives many times a second.
   * @param {*} presence untrusted
   * @param {Object} [limits]  the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @returns {Presence}
   */
  function cleanPresence(presence, limits = LIMITS) {
    const given = isPlainObject(presence) ? presence : {};
    const { cursor, drag, ruler, area } = given;
    const boardMax = boardMaxOf(limits);
    return {
      name: isShortText(given.name, LIMITS.NAME_LENGTH) ? given.name : '',
      color: typeof given.color === 'string' && COLOR_PATTERN.test(given.color) ? given.color : null,
      scene: isSceneId(given.scene) ? given.scene : null,
      cursor: isNumberList(cursor, 2, boardMax) ? { x: cursor[0], y: cursor[1] } : null,
      drag: Array.isArray(drag) && drag.length === 3 && isShortText(drag[0], LIMITS.OWNER_ID_LENGTH) && isNumberList(drag.slice(1), 2, boardMax) ? { id: drag[0], x: drag[1], y: drag[2] } : null,
      ruler: isNumberList(ruler, 4, boardMax) ? [{ x: ruler[0], y: ruler[1] }, { x: ruler[2], y: ruler[3] }] : null,
      area: isAreaList(area, boardMax) ? { shape: area[0], x: area[1], y: area[2], radius: area[3] } : null,
    };
  }

  /**
   * A per-peer flood gate for events: each peer may have LIMITS.EVENTS_PER_WINDOW accepted per window.
   * @returns {function(string, number): boolean} (peerId, nowSeconds) -> accept this event?
   * @complexity O(LIMITS.EVENTS_PER_WINDOW) time per event; O(peers) space.
   */
  function eventGate() {
    const recentByPeer = new Map();
    return (peerId, nowSeconds) => {
      const recent = (recentByPeer.get(peerId) || []).filter((time) => nowSeconds - time < LIMITS.EVENT_WINDOW_SECONDS);
      const isAllowed = recent.length < LIMITS.EVENTS_PER_WINDOW;
      recentByPeer.set(peerId, isAllowed ? [...recent, nowSeconds] : recent);
      return isAllowed;
    };
  }

  // ---- keys --------------------------------------------------------------------------------------------------------

  /** The two sides by which an edge is stored and named in keys; the south and east sides of a cell are the north and west sides of the next. */
  const STORED_SIDES = ['north', 'west'];
  /**
   * Whether a side names an edge the way keys do. A type guard, so a caller that checked it may pass the side on as one.
   * @param {string} side
   * @returns {side is 'north'|'west'}
   */
  const isStoredSide = (side) => STORED_SIDES.includes(side);
  /** The cell on the far side of an edge from the cell that names it. */
  const ACROSS = { north: { x: 0, y: -1 }, west: { x: -1, y: 0 } };
  /** In an edge row, the character for a boundary with nothing on it. */
  const NO_EDGE_CHARACTER = ' ';

  /** Builders for every key in the scheme, so no other code spells a key by hand. */
  const KEYS = {
    stage: 'stage',
    turn: 'turn',
    scene: (sceneId) => `scene/${sceneId}`,
    mapRow: (sceneId, row) => `map/${sceneId}/${row}`,
    door: (sceneId, x, y) => `door/${sceneId}/${x}.${y}`,
    /** What one character means in one scene's map and edge rows. @param {string} sceneId @param {string} character  one UTF-16 unit */
    terrain: (sceneId, character) => `terrain/${sceneId}/${character.charCodeAt(0)}`,
    /** The walls and doors on the north and west sides of the cells of one row; row <height> holds the south rim. */
    edgeRow: (sceneId, row) => `edge/${sceneId}/${row}`,
    /**
     * The open-or-shut state of a door on a cell boundary, named as board.edges.rows names it.
     * @param {string} sceneId
     * @param {number} x  column of the cell
     * @param {number} y  row of the cell
     * @param {string} side
     * @param {string} [tiling='square']
     * @throws when `side` is anything else
     */
    edgeDoor(sceneId, x, y, side, tiling = 'square') {
      if (isHexTiling(tiling)) {
        const sides = Kit.edges.sidesFor(tiling);
        if (!sides.includes(side)) throw new Error(`Kit.tabletop.KEYS.edgeDoor: side is "${side}"; fix: use ${sides.map((name) => `"${name}"`).join(', ')}`);
      } else if (!STORED_SIDES.includes(side)) {
        throw new Error(`Kit.tabletop.KEYS.edgeDoor: side is "${side}"; fix: name the edge as board.edges.rows does, by its "north" or "west" side`);
      }
      return `door/${sceneId}/${x}.${y}.${side}`;
    },
    /** The key prefixes under which one scene's board lives, for listing or clearing it: net.keys(prefix). */
    boardPrefixes: (sceneId) => [`map/${sceneId}/`, `terrain/${sceneId}/`, `edge/${sceneId}/`, `door/${sceneId}/`],
    token: (id) => `token/${id}`,
    sheet: (id) => `sheet/${id}`,
    ink: (by, sceneId, strokeId, part) => `ink/${by}/${sceneId}/${strokeId}.${part}`,
    gm: (by) => `gm/${by}`,
  };
  /** Split "kind/rest" at the first slash. @param {string} key @returns {{kind: string, rest: string}} */
  const splitKey = (key) => {
    const slash = key.indexOf('/');
    return slash < 0 ? { kind: key, rest: '' } : { kind: key.slice(0, slash), rest: key.slice(slash + 1) };
  };

  // ---- the board ---------------------------------------------------------------------------------------------------

  /**
   * @callback Read   reads the current shared value of a key (net.get)
   * @param {string} key
   * @returns {*}
   */

  /** The id of the scene the table is on, or null before a game master has set one. @param {Read} read */
  const activeSceneId = (read) => (cleanStage(read(KEYS.stage)) || { scene: null }).scene;

  /**
   * What each character of one scene's rows means: the scene's own terrain row for it when it has a valid one, else
   * the built-in TERRAIN row, else solid. Each character is looked up once, however many cells hold it.
   * @param {Read} read
   * @param {string} sceneId
   * @returns {function(string=): Terrain} character -> terrain; no character (a cell past the end of a short row) is solid
   */
  function legendOf(read, sceneId) {
    const known = new Map();
    // A character the table does not know, or a cell past the end of a short row, is solid: never a hole to walk through.
    const lookedUp = (character) => (character === undefined ? UNKNOWN_TERRAIN : cleanTerrain(read(KEYS.terrain(sceneId, character))) || TERRAIN[character] || UNKNOWN_TERRAIN);
    // Hot path (once per cell of the board): one map read for a character already met.
    return (character) => {
      const met = known.get(character);
      if (met !== undefined) return met;
      const terrain = lookedUp(character);
      known.set(character, terrain);
      return terrain;
    };
  }
  /** A door of this kind standing open: the built-in open door, at this kind's own cost underfoot. @param {Terrain} terrain @returns {Terrain} */
  const openedDoor = (terrain) => (terrain.moveCost === OPEN_DOOR.moveCost ? OPEN_DOOR : { ...OPEN_DOOR, moveCost: terrain.moveCost });

  /**
   * The edges of one scene as rows for Kit.edges: each is its place and the terrain standing there, an open door
   * where a door's key says so. Characters past the board's rims are dropped.
   * @param {Read} read
   * @param {string} sceneId
   * @param {Scene} scene
   * @param {function(string=): Terrain} terrainOf  from legendOf()
   * @param {Object} limits
   * @returns {Array<Object>} { x, y, side: 'north'|'west', ...Terrain }
   * @complexity O(height + edge characters) time and space: one read a row, and nothing more for a row with no edges.
   */
  function edgeRowsOf(read, sceneId, scene, terrainOf, limits) {
    const activeTiling = scene.tiling || 'square';
    const standingOn = (x, y, side, terrain) => ({ x, y, side, ...(terrain.isDoor && read(KEYS.edgeDoor(sceneId, x, y, side, activeTiling)) === 1 ? openedDoor(terrain) : terrain) });
    const alongSide = (text, y, side, count) => text.slice(0, count).split('').flatMap((character, x) => (character === NO_EDGE_CHARACTER ? [] : [standingOn(x, y, side, terrainOf(character))]));
    if (isHexTiling(activeTiling)) {
      // As on squares, one row and one column more than the board: an edge on the rim is stored on the cell just off the board.
      return Array.from({ length: scene.height + 1 }, (unused, y) => cleanEdgeRow(read(KEYS.edgeRow(sceneId, y)), limits, activeTiling)).flatMap((edgeRow, y) =>
        edgeRow ? Object.entries(edgeRow).flatMap(([side, text]) => alongSide(text, y, side, scene.width + 1)) : []);
    }
    // Row <height> has only north sides (the south rim); character <width> of `west` is the east rim.
    return Array.from({ length: scene.height + 1 }, (unused, y) => cleanEdgeRow(read(KEYS.edgeRow(sceneId, y)), limits)).flatMap((edgeRow, y) =>
      edgeRow ? [...alongSide(edgeRow.north, y, 'north', scene.width), ...(y < scene.height ? alongSide(edgeRow.west, y, 'west', scene.width + 1) : [])] : []);
  }

  /**
   * The board of one scene as a Kit.grid of Terrain rows, built from the scene, its map rows, its own terrain (if it
   * supplies any) and its open doors. Walls and doors on cell boundaries come with it as `edges`.
   * @param {Read} read
   * @param {string|null} sceneId
   * @param {Object} [limits]  the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @returns {Object|null} a Kit.grid whose cells are Terrain objects, with `edges`: a Kit.edges set (or null), and
   *   `tiling` when the scene specifies a non-default tiling
   * @complexity O(width x height + edge characters) time and space
   */
  function boardOf(read, sceneId, limits = LIMITS) {
    const scene = sceneId ? cleanScene(read(KEYS.scene(sceneId)), limits) : null;
    if (!scene) return null;
    const rowText = (row) => (typeof read(KEYS.mapRow(sceneId, row)) === 'string' ? read(KEYS.mapRow(sceneId, row)) : '');
    const rows = Array.from({ length: scene.height }, (unused, row) => rowText(row));
    const terrainOf = legendOf(read, sceneId);
    const terrainAt = (x, y) => {
      const terrain = terrainOf(rows[y][x]);
      return terrain.isDoor && read(KEYS.door(sceneId, x, y)) === 1 ? openedDoor(terrain) : terrain;
    };
    const board = Kit.grid(scene.width, scene.height, { fill: terrainAt });
    const edgeRows = edgeRowsOf(read, sceneId, scene, terrainOf, limits);
    const activeTiling = scene.tiling || 'square';
    board.edges = edgeRows.length ? Kit.edges(edgeRows, activeTiling) : null;
    if (scene.tiling !== undefined) board.tiling = scene.tiling;
    return board;
  }
  /** Does this terrain stop a line of sight? @param {Terrain} terrain @returns {boolean} */
  const blocksSight = (terrain) => terrain.blocksSight;
  /** Can a piece stand on this terrain? @param {Terrain} terrain @returns {boolean} */
  const isWalkable = (terrain) => !terrain.blocksMove;
  /** Multiplier for stepping onto this terrain (2 for rough ground). @param {Terrain} terrain @returns {number} */
  const moveCostOf = (terrain) => terrain.moveCost;

  /**
   * The tokens on the table, cleaned: [[id, Token], ...]. Tokens that fail cleaning are left out.
   * @param {Object} net          the session
   * @param {string} [sceneId]    only tokens standing in this scene; omit for every scene
   * @param {Object} [limits]     the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @complexity O(tokens) time per call.
   */
  const tokensOf = (net, sceneId, limits = LIMITS) =>
    net.all('token/').map(([key, value]) => [splitKey(key).rest, cleanToken(value, limits)]).filter(([, token]) => token && (sceneId === undefined || token.scene === sceneId));

  // ---- who may change what -----------------------------------------------------------------------------------------

  /** Fields of a token its owner may change; everything else (owner, kind, hidden, hpMax, sight, color) is the GM's. */
  const OWNER_EDITABLE_TOKEN_FIELDS = ['x', 'y', 'hp', 'conditions', 'name'];
  const without = (object, fields) => Object.fromEntries(Object.entries(object).filter(([field]) => !fields.includes(field)));
  const isChangedOnlyIn = (before, after, fields) => isSameJson(without(before, fields), without(after, fields));
  const isBeside = (first, second) => Math.max(Math.abs(first.x - second.x), Math.abs(first.y - second.y)) <= 1;

  /**
   * @typedef {Read & {tokens: function(): Array<[string, Token]>}} RuleRead   what a rule reads the table with: a key's value,
   *   and every token with its id (`tokens`)
   */
  /**
   * @typedef {Object} PlayerChange   one write by a player, as its rule sees it
   * @property {string} rest          the key after its kind ("t1" for "token/t1")
   * @property {*} value              the new value; undefined for a deletion
   * @property {*} previous           the value before; undefined when the key did not exist
   * @property {string} by            the player's user id, vouched for by the transport
   * @property {RuleRead} read
   * @property {Object} limits        the LIMITS of the table the rules are for
   */
  /**
   * What a player (not a GM) may write, by key kind. A kind with no row here is GM-only.
   * @type {Object<string, function(PlayerChange): boolean>}
   */
  const PLAYER_RULES = {
    token({ value, previous, by, read, limits }) {
      const before = cleanToken(previous, limits), after = cleanToken(value, limits);
      // Players never add or remove tokens, and may not attach fields the table does not know.
      if (!before || !after || !hasNoExtraFields(value, after)) return false;
      const isClaimingFreeSeat = before.kind === 'pc' && before.owner === null && after.owner === by && isChangedOnlyIn(before, after, ['owner']);
      if (isClaimingFreeSeat) return true;
      if (before.owner !== by || !isChangedOnlyIn(before, after, OWNER_EDITABLE_TOKEN_FIELDS)) return false;
      const board = boardOf(read, after.scene, limits);
      const hasMoved = before.x !== after.x || before.y !== after.y;
      return !hasMoved || (!!board && board.inside(after.x, after.y) && isWalkable(board.get(after.x, after.y)));
    },
    sheet({ rest, value, by, read, limits }) {
      const token = cleanToken(read(KEYS.token(rest)), limits), sheet = cleanSheet(value);
      return !!token && token.owner === by && !!sheet && hasNoExtraFields(value, sheet) && hasNoExtraFields(value.stats, sheet.stats);
    },
    door({ rest, value, by, read, limits }) {
      const { kind: sceneId, rest: placeText } = splitKey(rest);
      const [x, y] = placeText.split('.').map(Number);
      const side = placeText.split('.')[2];
      const scene = cleanScene(read(KEYS.scene(sceneId)), limits);
      const activeTiling = (scene && scene.tiling) || 'square';
      const board = boardOf(read, sceneId, limits);
      const isOpeningOrClosing = value === 1 || value === undefined;
      const hasOwnTokenWhere = (isPlace) => read.tokens().some(([, token]) => token.owner === by && token.scene === sceneId && isPlace(token));
      if (isHexTiling(activeTiling) && side !== undefined) {
        if (!Kit.edges.sidesFor(activeTiling).includes(side)) return false;
        const edge = !!board && !!board.edges && rest === splitKey(KEYS.edgeDoor(sceneId, x, y, side, activeTiling)).rest ? board.edges.at(x, y, side) : undefined;
        const opposite = Kit.edges.oppositeSide(side, activeTiling);
        const isOnEitherSide = (token) => (token.x === x && token.y === y) || (!!board && !!board.edges && board.edges.at(token.x, token.y, opposite) === edge);
        return !!edge && !!edge.isDoor && isOpeningOrClosing && hasOwnTokenWhere(isOnEitherSide);
      }
      if (isStoredSide(side)) {
        // A door on a cell boundary: named exactly as its key builder names it, and worked from either cell it separates.
        const edge = !!board && !!board.edges && rest === splitKey(KEYS.edgeDoor(sceneId, x, y, side)).rest ? board.edges.at(x, y, side) : undefined;
        const isOnEitherSide = (token) => (token.x === x && token.y === y) || (token.x === x + ACROSS[side].x && token.y === y + ACROSS[side].y);
        return !!edge && !!edge.isDoor && isOpeningOrClosing && hasOwnTokenWhere(isOnEitherSide);
      }
      const isDoorCell = !!board && board.inside(x, y) && !!board.get(x, y).isDoor;
      const nearDoor = (token) => (isHexTiling(activeTiling) ? Kit.tiling.of(activeTiling).steps(token, { x, y }) <= 1 : isBeside(token, { x, y }));
      return isDoorCell && isOpeningOrClosing && hasOwnTokenWhere(nearDoor);
    },
    turn({ value, previous, by, read, limits }) {
      const before = cleanTurn(previous);
      if (!before) return false;
      const actingToken = cleanToken(read(KEYS.token(before.order[before.index])), limits);
      const isPresent = (id) => !!cleanToken(read(KEYS.token(id)), limits);
      return !!actingToken && actingToken.owner === by && isSameJson(cleanTurn(value), nextTurn(before, isPresent));
    },
    ink({ rest, value, by, limits }) {
      const isOwnStroke = rest.startsWith(by + '/');
      return isOwnStroke && (value === undefined || (!!cleanInk(value, limits) && hasNoExtraFields(value, cleanInk(value, limits))));
    },
  };

  /**
   * The `validate` function for Kit.net.session: game masters may write anything; a player only what PLAYER_RULES
   * allow; a sender with no identity nothing. Every screen runs it on everything it hears, live or stored.
   * @param {Object} net  the session the rules read current state from
   * @param {Object} [limits]  the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @returns {function(string, *, Object, Object=): boolean} (key, value, sender, previousEntry) -> accept?
   * @example
   * let rules = () => false;                       // the session needs validate before the rules can read the session
   * const net = Kit.net.session(transport, { validate: (...change) => rules(...change) });
   * rules = Kit.tabletop.rulesFor(net);
   */
  function rulesFor(net, limits = LIMITS) {
    const read = Object.assign((key) => net.get(key), { tokens: () => tokensOf(net, undefined, limits) });
    return (key, value, sender, previousEntry) => {
      if (sender.admin === true) return true;
      if (typeof sender.by !== 'string' || !sender.by) return false;
      const { kind, rest } = splitKey(key);
      const rule = PLAYER_RULES[kind];
      const previous = previousEntry && !previousEntry.del ? previousEntry.v : undefined;
      return !!rule && rule({ rest, value, previous, by: sender.by, read, limits });
    };
  }

  /**
   * @typedef {Object} Seat    one participant's handle on the table
   * @property {Object} net                              the Kit.net session
   * @property {function(string): *} read                current value of a key
   * @property {function(string, *): boolean} mayPut     would this write be accepted from this participant?
   * @property {function(string, *): boolean} put        write (or delete, with `undefined` as the value) if allowed; false when refused
   */
  /**
   * Sit at a table: run a session with the tabletop rules on a transport, and check this participant's own writes
   * against the same rules before sending them. (A session applies local writes without asking, so an unchecked
   * write that everyone else refuses would leave this screen showing something no one else sees.)
   * @param {Object} transport   any Kit.net transport whose senders carry `by` and `admin`
   * @param {{by: string|null, isGm: function(): boolean}} identity   who this participant is, as the transport vouches
   * @param {Object} [limits]    the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @returns {Seat}
   * @example
   * const seat = Kit.tabletop.seat(hub.join('ana'), { by: 'ana', isGm: () => false });
   * seat.put(Kit.tabletop.KEYS.door(3, 5), 1) || showRefusal();
   */
  function seat(transport, identity, limits = LIMITS) {
    /** @type {function(string, *, Object, Object): boolean} */
    let rules = () => false; // the session needs `validate` before the rules can read the session
    const net = Kit.net.session(transport, { validate: (key, value, sender, previousEntry) => rules(key, value, sender, previousEntry), rate: transport.rate });
    rules = rulesFor(net, limits);
    const own = Kit.net.checked(net, rules, () => ({ peer: transport.id, by: identity.by, admin: identity.isGm() }));
    return { net, read: (key) => net.get(key), mayPut: own.mayWrite, put: (key, value) => (value === undefined ? own.delete(key) : own.set(key, value)) };
  }

  // ---- what a viewer sees ------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} Viewer
   * @property {string|null} by    the viewer's user id
   * @property {boolean} isGm      true shows everything
   */
  /**
   * The tokens a viewer sees through: their own, or, for someone with no token (a spectator, or a GM previewing the
   * players' view), every player character, so the board is never simply black.
   * @param {Array<[string, Token]>} tokens
   * @param {Viewer} viewer
   * @returns {Token[]}
   * @complexity O(tokens) time and space.
   */
  function eyesOf(tokens, viewer) {
    const all = tokens.map(([, token]) => token);
    const own = all.filter((token) => viewer.by !== null && token.owner === viewer.by);
    return own.length ? own : all.filter((token) => token.kind === 'pc');
  }
  /**
   * Cells lit for a set of eyes: the union of each eye's field of view, stopped by cells that block sight and by
   * the board's edges that do (a wall or shut door on a cell boundary).
   * @param {Object} board   from boardOf(), or any Kit.grid of Terrain; its `edges`, if it has any, are honoured
   * @param {Token[]} eyes
   * @returns {Uint8Array} 1 = visible, index = y * board.w + x
   * @complexity O(eyes x sight^2) time, O(board cells) space: four characters seeing 8 cells is under a thousand
   *   cell visits, recomputed only when a token, door or map key of the scene changes. On a board with edges each
   *   lit cell also walks its line to the eye, O(sight) more (see Kit.sight.fov).
   */
  const visibleCells = (board, eyes) =>
    eyes.reduce((mask, eye) => Kit.sight.fov(board, eye.x, eye.y, { radius: eye.sight, blocks: blocksSight, into: mask, edges: board.edges, tiling: board.tiling }), new Uint8Array(board.w * board.h));
  /**
   * Should this viewer be shown this token? GMs see all; players see their own, and others only when not hidden and
   * standing on a lit cell.
   * @param {Token} token
   * @param {Viewer} viewer
   * @param {Uint8Array} visible  from visibleCells()
   * @param {number} boardWidth
   * @returns {boolean}
   */
  const isTokenShown = (token, viewer, visible, boardWidth) => viewer.isGm || (viewer.by !== null && token.owner === viewer.by) || (!token.hidden && visible[token.y * boardWidth + token.x] === 1);

  /**
   * @typedef {Object} LightLevels   brightness per kind of cell, 0 (black) to 1 (fully lit)
   * @property {number} inView       seen right now
   * @property {number} remembered   seen earlier, not now (players)
   * @property {number} unseen       never seen (players)
   * @property {number} gmUnseen     not seen by the players, as shown to a game master, who sees everything
   */
  /**
   * How brightly to draw each cell for a viewer: players get fog of war with memory; a game master sees the whole
   * board with the part the players cannot see dimmed, so they always know what is in view.
   * @param {Uint8Array} visible    from visibleCells()
   * @param {Uint8Array} explored   cells ever seen; same length
   * @param {boolean} isGm
   * @param {LightLevels} levels
   * @returns {Float32Array} one brightness per cell
   */
  const lightLevels = (visible, explored, isGm, levels) =>
    Float32Array.from(visible, (isVisible, cell) => (isVisible ? levels.inView : isGm ? levels.gmUnseen : explored[cell] ? levels.remembered : levels.unseen));

  /**
   * A short walk for a scripted player: a route from a token to a random free cell nearby that it can reach.
   * @param {Object} board                     from boardOf()
   * @param {Array<[string, Token]>} tokens    everyone on the table (their cells are not walked onto)
   * @param {Token} token                      the one that walks
   * @param {Object} rng                       a Kit.rng
   * @param {number} reach                     furthest destination, in cells along each axis
   * @returns {Array<{x: number, y: number}>|null} route cells including the start, or null when there is nowhere to go
   * @complexity O(candidates x route search) worst case; candidates lie within `reach`, so about (2 x reach + 1)^2 short searches, run once per bot action, never per frame.
   */
  function strollRoute(board, tokens, token, rng, reach) {
    const isTaken = (x, y) => tokens.some(([, other]) => other.x === x && other.y === y);
    const tiling = isHexTiling(board.tiling) ? Kit.tiling.of(board.tiling) : null;
    const isNear = (x, y) => (tiling ? tiling.steps(token, { x, y }) <= reach : Math.abs(x - token.x) <= reach && Math.abs(y - token.y) <= reach);
    const candidates = board.find((terrain, x, y) => isWalkable(terrain) && !isTaken(x, y) && isNear(x, y));
    const routes = rng.shuffle(candidates).map((cell) => walkRoute(board, token, cell, { maxCost: 2 * reach }));
    return routes.find((route) => route && route.length > 1) || null;
  }

  /**
   * The cheapest way for a piece to walk from one cell to another on a board: through cells it can stand on, at each
   * terrain's move cost, never across an edge that blocks movement (a wall or shut door on a cell boundary) and never
   * diagonally past the end of one.
   * @param {Object} board                    from boardOf(), or any Kit.grid of Terrain; its `edges` and `tiling` are honoured
   * @param {{x: number, y: number}} from
   * @param {{x: number, y: number}} to
   * @param {Object} [options]
   * @param {string} [options.rule='alternating']  the scene's distance rule (a key of Kit.measure.RULES): what a diagonal step costs
   * @param {number} [options.maxCost]        give up beyond this cost, in cells of that rule; default: no bound
   * @returns {Array<{x: number, y: number}>|null} cells from `from` to `to` inclusive, or null when there is no way
   * @throws when `rule` is not a key of Kit.measure.RULES
   * @example
   * const route = Kit.tabletop.walkRoute(board, token, cell, { rule: scene.rule, maxCost: sheet.speed });
   * @complexity That of Kit.measure.route: O(n log n) time, n = cells cheaper to reach than the destination (bounded by `maxCost`).
   */
  function walkRoute(board, from, to, { rule, maxCost } = {}) {
    return Kit.measure.route(board, from, to, { passable: isWalkable, costOf: moveCostOf, rule, maxCost, edges: board.edges, tiling: board.tiling });
  }

  // ---- turn order --------------------------------------------------------------------------------------------------

  /**
   * Roll turn order: each token rolls d20 plus its initiative stat; highest acts first, ties go to the higher
   * modifier and then to token id so every screen agrees.
   * @param {Array<[string, Token]>} tokens
   * @param {function(string): Sheet} sheetOf   token id -> its sheet
   * @param {Object} rng                        a Kit.rng
   * @returns {Turn|null} null when there are no tokens
   * @complexity O(n log n) time, O(n) space, n = tokens (at most LIMITS.TURN_ORDER_LENGTH).
   */
  function rollTurnOrder(tokens, sheetOf, rng) {
    const rolled = tokens.slice(0, LIMITS.TURN_ORDER_LENGTH).map(([id]) => {
      const modifier = sheetOf(id).stats[INITIATIVE_STAT];
      return { id, modifier, score: Kit.dice.roll(Kit.dice.check(modifier), rng).total };
    });
    if (!rolled.length) return null;
    const byScore = [...rolled].sort((first, second) => second.score - first.score || second.modifier - first.modifier || (first.id < second.id ? -1 : 1));
    return { order: byScore.map((entry) => entry.id), scores: Object.fromEntries(byScore.map((entry) => [entry.id, entry.score])), index: 0, round: 1 };
  }
  /**
   * The turn after this one: the next token in order that is still on the table; passing the end starts a new round.
   * @param {Turn} turn
   * @param {function(string): boolean} [isPresent]  token id -> still on the table; default: all are
   * @returns {Turn}
   * @complexity O(order length) time, O(1) extra space.
   */
  function nextTurn(turn, isPresent = () => true) {
    const steps = Array.from({ length: turn.order.length }, (unused, offset) => offset + 1);
    // If nobody in the order is left, fall through to a plain single step so the turn still advances.
    const step = steps.find((offset) => isPresent(turn.order[(turn.index + offset) % turn.order.length])) || 1;
    const position = turn.index + step;
    return { ...turn, index: position % turn.order.length, round: turn.round + Math.floor(position / turn.order.length) };
  }

  // ---- ink ---------------------------------------------------------------------------------------------------------

  /**
   * Pack a drawn stroke for sharing: simplify it, snap it to the ink grid, and cut it into chunks small enough for one
   * message each. Consecutive chunks share their joining point so the line has no gaps.
   * @param {Array<{x: number, y: number}>} points   board coordinates in cells
   * @param {string} color                           "#rrggbb"
   * @returns {InkChunk[]} empty when the stroke is a single point
   * @complexity O(points^2) worst case in the simplification (typically O(points log points)), O(points) space; runs once when a stroke ends.
   */
  function packStroke(points, color) {
    const simplified = Kit.line.simplify(points, INK_SIMPLIFY_TOLERANCE);
    if (simplified.length < 2) return [];
    const stride = LIMITS.INK_POINTS_PER_CHUNK - 1; // each chunk repeats the last point of the one before
    const chunkCount = Math.ceil((simplified.length - 1) / stride);
    return Array.from({ length: chunkCount }, (unused, chunk) => ({
      color,
      points: simplified.slice(chunk * stride, chunk * stride + LIMITS.INK_POINTS_PER_CHUNK).flatMap((point) => [Math.round(point.x * INK_STEPS_PER_CELL), Math.round(point.y * INK_STEPS_PER_CELL)]),
    }));
  }
  /**
   * The polyline of one ink chunk, back in cells.
   * @param {InkChunk} chunk  already cleaned
   * @returns {Array<{x: number, y: number}>}
   */
  const unpackInk = (chunk) => Array.from({ length: chunk.points.length / 2 }, (unused, index) => ({ x: chunk.points[2 * index] / INK_STEPS_PER_CELL, y: chunk.points[2 * index + 1] / INK_STEPS_PER_CELL }));

  // ---- the starter scene -------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} StarterToken
   * @property {string} id
   * @property {string} scene      id of the scene it starts in
   * @property {Object} token      Token fields that differ from TOKEN_DEFAULTS
   * @property {number[]} stats    modifiers in the order of STATS
   * @property {number} guard
   * @property {number} speed
   * @property {Move[]} moves
   */
  /** The campaign a brand-new table opens on: two scenes, a party of four and things waiting in the dark. */
  const STARTER = {
    stage: 'cellars',
    scenes: [
      {
        id: 'cellars',
        scene: { name: 'The Lamplit Cellars', fog: true, rule: 'alternating', unitsPerCell: 5, unitName: 'ft', entry: { x: 2, y: 15 } },
        map: [
          '################',
          '#.....#........#',
          '#.c...#...o....#',
          '#.....+........#',
          '#.*...#...o..c.#',
          '###+###........#',
          '#.....####+#####',
          '#.~~..#........#',
          '#.~~~.#..o..o..#',
          '#..~..+........#',
          '#.....#..o..o..#',
          '#.....#....*...#',
          '###+########+###',
          '#......#.....c.#',
          '#......#.......#',
          '#..c...+...~~..#',
          '#......#..~~~..#',
          '#......#.......#',
          '################',
        ],
      },
      {
        id: 'yard',
        scene: { name: 'The Overgrown Yard', fog: false, rule: 'alternating', unitsPerCell: 5, unitName: 'ft', entry: { x: 2, y: 9 } },
        map: [
          '##############',
          '#....~~......#',
          '#.c..~~~..o..#',
          '#....~~......#',
          '#.........c..#',
          '#..o.........#',
          '#......*.....#',
          '#.~~.........#',
          '#.~~~....o...#',
          '#............#',
          '#............#',
          '##############',
        ],
      },
    ],
    /** @type {StarterToken[]} */
    tokens: [
      { id: 'wren', scene: 'cellars', token: { name: 'Wren', color: '#d9902f', x: 2, y: 16, hp: 18, hpMax: 22, kind: 'pc' }, stats: [1, 3, 2, 0], guard: 13, speed: 6, moves: [{ name: 'Shortbow', notation: '1d6+3' }, { name: 'Knife', notation: '1d4+3' }] },
      { id: 'ash', scene: 'cellars', token: { name: 'Ash', color: '#3f8f8a', x: 4, y: 15, hp: 26, hpMax: 26, kind: 'pc' }, stats: [3, 0, 0, 2], guard: 16, speed: 5, moves: [{ name: 'Longblade', notation: '1d10+3' }] },
      { id: 'ivy', scene: 'cellars', token: { name: 'Ivy', color: '#7a5aa6', x: 3, y: 14, hp: 9, hpMax: 14, kind: 'pc' }, stats: [-1, 2, 3, 1], guard: 11, speed: 6, moves: [{ name: 'Spark', notation: '2d6' }, { name: 'Mend', notation: '1d8+3' }] },
      { id: 'tam', scene: 'cellars', token: { name: 'Tam', color: '#4c7a3d', x: 5, y: 16, hp: 20, hpMax: 20, kind: 'pc' }, stats: [2, 1, 0, 1], guard: 14, speed: 6, moves: [{ name: 'Staff', notation: '1d6+2' }] },
      { id: 'shade1', scene: 'cellars', token: { name: 'Cellar Shade', color: '#8c2f39', x: 11, y: 14, hp: 11, hpMax: 11, kind: 'npc' }, stats: [1, 2, -1, 0], guard: 12, speed: 6, moves: [{ name: 'Claw', notation: '1d6+1' }] },
      { id: 'shade2', scene: 'cellars', token: { name: 'Cellar Shade', color: '#8c2f39', x: 3, y: 8, hp: 11, hpMax: 11, kind: 'npc' }, stats: [1, 2, -1, 0], guard: 12, speed: 6, moves: [{ name: 'Claw', notation: '1d6+1' }] },
      { id: 'warden', scene: 'cellars', token: { name: 'The Warden', color: '#5b3a8c', x: 11, y: 3, hp: 40, hpMax: 40, kind: 'npc', hidden: true }, stats: [4, 0, 1, 3], guard: 15, speed: 5, moves: [{ name: 'Great chain', notation: '2d8+4' }, { name: 'Dread howl', notation: '3d6' }] },
      { id: 'thorn1', scene: 'yard', token: { name: 'Thornling', color: '#6a7a2f', x: 9, y: 3, hp: 7, hpMax: 7, kind: 'npc' }, stats: [0, 1, -2, 0], guard: 11, speed: 4, moves: [{ name: 'Lash', notation: '1d6' }] },
      { id: 'thorn2', scene: 'yard', token: { name: 'Thornling', color: '#6a7a2f', x: 10, y: 7, hp: 7, hpMax: 7, kind: 'npc' }, stats: [0, 1, -2, 0], guard: 11, speed: 4, moves: [{ name: 'Lash', notation: '1d6' }] },
    ],
  };
  /** Fields every token gets unless its row says otherwise. */
  const TOKEN_DEFAULTS = { conditions: [], owner: null, hidden: false, sight: DEFAULT_SIGHT };
  /** Size and settings of a scene a game master adds from nothing. */
  const BLANK_SCENE = { WIDTH: 16, HEIGHT: 16, settings: { fog: true, rule: 'alternating', unitsPerCell: 5, unitName: 'ft' } };

  /** The [key, value] entries of one scene: its settings and one map row per line of `map`. */
  const sceneEntries = (sceneId, settings, map) => [[KEYS.scene(sceneId), { ...settings, width: map[0].length, height: map.length }], ...map.map((row, index) => [KEYS.mapRow(sceneId, index), row])];

  /**
   * Every [key, value] of the starter campaign, ready to be written by a game master onto an empty table.
   * @param {Object<string, string>} [owners]  token id -> user id, to seat players from the start
   * @returns {Array<[string, *]>}
   * @complexity O(cells + tokens of the starter) time and space.
   */
  function starterEntries(owners = {}) {
    const scenes = STARTER.scenes.flatMap((row) => sceneEntries(row.id, row.scene, row.map));
    const tokens = STARTER.tokens.map((row) => [KEYS.token(row.id), { ...TOKEN_DEFAULTS, ...row.token, scene: row.scene, owner: owners[row.id] || null }]);
    const sheets = STARTER.tokens.map((row) => [KEYS.sheet(row.id), { stats: Object.fromEntries(STATS.map((stat, index) => [stat.id, row.stats[index]])), guard: row.guard, speed: row.speed, moves: row.moves, notes: '' }]);
    return [...scenes, ...tokens, ...sheets, [KEYS.stage, { scene: STARTER.stage }]];
  }

  /**
   * The entries of a new, empty scene: open floor inside a wall, entered near its top-left corner.
   * @param {string} sceneId  must match the scene id pattern (lower case letters, digits, "-")
   * @param {string} name
   * @returns {Array<[string, *]>}
   */
  function blankSceneEntries(sceneId, name) {
    const wall = '#'.repeat(BLANK_SCENE.WIDTH), open = '#' + FLOOR_CHARACTER.repeat(BLANK_SCENE.WIDTH - 2) + '#';
    const map = Array.from({ length: BLANK_SCENE.HEIGHT }, (unused, row) => (row === 0 || row === BLANK_SCENE.HEIGHT - 1 ? wall : open));
    return sceneEntries(sceneId, { ...BLANK_SCENE.settings, name, entry: { x: 1, y: 1 } }, map);
  }

  // ---- a board made elsewhere --------------------------------------------------------------------------------------

  /** The printable ASCII characters other than the space: "!" (33) to "~" (126). */
  const FIRST_PRINTABLE_CODE = 0x21, LAST_PRINTABLE_CODE = 0x7e;
  /** The two of them JSON writes as two characters, which would make a row longer on the wire than on the board. */
  const JSON_ESCAPED_CHARACTERS = ['"', '\\'];
  /**
   * The characters a scene's own kinds of terrain are given in its rows: printable, one byte each on the wire, and
   * none that a built-in kind, an empty boundary or JSON's own escapes already use. Their number is how many kinds
   * of its own one scene can hold.
   */
  const LEGEND_CHARACTERS = Array.from({ length: LAST_PRINTABLE_CODE - FIRST_PRINTABLE_CODE + 1 }, (unused, index) => String.fromCharCode(FIRST_PRINTABLE_CODE + index)).filter(
    (character) => !TERRAIN[character] && !JSON_ESCAPED_CHARACTERS.includes(character),
  );
  /** Two terrains are one kind when every field a table plays by is the same. @param {Terrain} terrain @returns {string} */
  const kindNameOf = (terrain) => JSON.stringify([terrain.id, terrain.label, terrain.blocksSight, terrain.blocksMove, terrain.moveCost, terrain.isDoor === true]);
  const BUILT_IN_CHARACTER_BY_KIND = new Map(Object.entries(TERRAIN).map(([character, terrain]) => [kindNameOf(terrain), character]));

  /** @param {string} message @returns {never} */
  function failBoardEntries(message) {
    throw new Error(`Kit.tabletop.boardEntries: ${message}`);
  }
  /** What to do about a board whose sides this table does not take, for the error. */
  function boardSizeFix(longestSide, boardMax) {
    if (longestSide > LIMITS.BOARD_CEILING) return `cut the map into scenes of at most ${LIMITS.BOARD_CEILING} cells a side`;
    if (longestSide > boardMax) return `build the table with Kit.tabletop.configured({ boardMax: ${longestSide} }) (at most ${LIMITS.BOARD_CEILING})`;
    return `pad the board to at least ${LIMITS.BOARD_MIN} cells a side`;
  }
  /**
   * Is this stored edge on a board of this size, rims included? On squares an edge is the north or west side of a cell, so
   * the rim is a row or column past the board; on hexagons an edge is on the board when either cell it separates is.
   * @param {{x: number, y: number, side: string}} edge
   * @param {number} width   cells
   * @param {number} height  cells
   * @param {string} [tiling='square']
   * @returns {boolean}
   */
  const isEdgeOnBoard = (edge, width, height, tiling = 'square') => {
    if (!isHexTiling(tiling)) return edge.side === 'north' ? edge.x < width && edge.y <= height : edge.x <= width && edge.y < height;
    const isCellOnBoard = (cell) => cell.x >= 0 && cell.y >= 0 && cell.x < width && cell.y < height;
    return isCellOnBoard(edge) || isCellOnBoard(Kit.edges.cellAcross(edge, edge.side, tiling));
  };
  /**
   * One side's string of an edge row: the character of each edge at its column, spaces between.
   * @param {Array<{x: number, character: string}>} [placed]  the edges on that side of that row; none when omitted
   * @returns {string}
   */
  function edgeSideText(placed = []) {
    const length = placed.reduce((longest, edge) => Math.max(longest, edge.x + 1), 0);
    const byColumn = new Map(placed.map((edge) => [edge.x, edge.character]));
    return Array.from({ length }, (unused, x) => byColumn.get(x) || NO_EDGE_CHARACTER).join('');
  }
  /**
   * Edges gathered by the board row and side they stand on, in one pass.
   * @param {Array<{x: number, y: number, side: string, character: string}>} placedEdges
   * @param {string} [tiling='square']
   * @returns {Map<number, Object<string, Array>>} row -> the edges on each side of it
   */
  function edgesByRow(placedEdges, tiling = 'square') {
    const byRow = new Map();
    const hex = isHexTiling(tiling);
    // Filled in place: the lists are this function's own until it returns them, and copying one per edge would be quadratic.
    placedEdges.forEach((edge) => {
      if (!byRow.has(edge.y)) byRow.set(edge.y, hex ? {} : { north: [], west: [] });
      const row = byRow.get(edge.y);
      if (!row[edge.side]) row[edge.side] = [];
      row[edge.side].push(edge);
    });
    return byRow;
  }

  /**
   * One key and its value as the pair a table is written with.
   * @param {string} key
   * @param {*} value
   * @returns {[string, *]}
   */
  const entryOf = (key, value) => [key, value];

  /**
   * Every [key, value] that puts a board made elsewhere (read from a map file, say) onto the table as a scene, ready
   * for a game master to write: the scene, a terrain row for each kind the kit does not already have, one map row per
   * board row, and one edge row per row that holds walls or doors on cell boundaries. `boardOf` reads them back as
   * the same board: a cell or edge that says what a built-in kind says comes back as that kind.
   *
   * It writes a scene whole and removes nothing. To replace a scene that is already on the table, first delete what
   * it had: `KEYS.boardPrefixes(sceneId).flatMap((prefix) => net.keys(prefix))`.
   * @param {string} sceneId       lower case letters, digits or "-", at most 24
   * @param {Object} settings      the Scene fields other than width and height: name, fog, rule, unitsPerCell, unitName, entry
   * @param {Object} board         a Kit.grid whose every cell is a Terrain (fields beyond Terrain's are not carried)
   * @param {Array<Object>} [edges]  rows as Kit.edges takes them, each also carrying its Terrain fields:
   *                               { x, y, side, id, label, blocksSight, blocksMove, moveCost, isDoor? }
   * @param {Object} [limits]      the LIMITS of the table asked, from configured(); default: a table 40 cells a side
   * @returns {Array<[string, *]>}
   * @throws when the scene id or settings are not valid, the board is a size this table does not take, a cell or an
   *   edge is not terrain, an edge is off the board, or the board has more kinds of terrain than a scene's legend
   *   holds; each error names the fix
   * @example
   * const table = Kit.tabletop.configured({ boardMax: 96 });
   * table.boardEntries('keep', { name: 'The Keep', fog: true, rule: 'equal', unitsPerCell: 5, unitName: 'ft', entry: { x: 2, y: 2 } }, grid, walls)
   *   .forEach(([key, value]) => seat.put(key, value));
   * @complexity O(width x height + edges) time and space, once per board written.
   */
  function boardEntries(sceneId, settings, board, edges = [], limits = LIMITS) {
    if (!isSceneId(sceneId)) failBoardEntries(`"${sceneId}" is not a scene id; fix: use 1 to 24 lower case letters, digits or "-"`);
    const boardMax = boardMaxOf(limits), { w: width, h: height } = board;
    const isSideTaken = (side) => isWholeBetween(side, LIMITS.BOARD_MIN, boardMax);
    if (!isSideTaken(width) || !isSideTaken(height)) failBoardEntries(`the board is ${width} by ${height} cells and this table takes boards from ${LIMITS.BOARD_MIN} to ${boardMax} a side; fix: ${boardSizeFix(Math.max(width, height), boardMax)}`);
    const withBoardTiling = isPlainObject(settings) && settings.tiling === undefined && isTilingId(board.tiling) ? { ...settings, tiling: board.tiling } : settings;
    const scene = cleanScene({ ...withBoardTiling, width, height }, limits);
    if (!scene) failBoardEntries(`the scene's settings are not valid (got ${JSON.stringify(settings)}); fix: give name, fog, rule (one of ${Object.keys(Kit.measure.RULES).join(', ')}), unitsPerCell, unitName and an entry cell on the board`);

    const activeTiling = scene.tiling || 'square';
    const terrainOrFail = (value, place, shape) => cleanTerrain(value) || failBoardEntries(`${place} is not terrain (got ${JSON.stringify(value)}); fix: give every ${shape} with a move cost from ${LIMITS.MOVE_COST_MIN} to ${LIMITS.MOVE_COST_MAX}`);
    const cellTerrains = Array.from({ length: width * height }, (unused, index) => {
      const x = index % width, y = Math.floor(index / width);
      return terrainOrFail(board.get(x, y), `the cell at (${x}, ${y})`, 'cell { id, label, blocksSight, blocksMove, moveCost }');
    });
    // Kit.edges names each boundary the stored way and keeps the later of two rows for one.
    const storedEdges = Kit.edges(edges, activeTiling).rows;
    const edgeTerrains = storedEdges.map((edge) => {
      const place = `the edge on the ${edge.side} side of (${edge.x}, ${edge.y})`;
      if (!isEdgeOnBoard(edge, width, height, activeTiling)) failBoardEntries(`${place} is off the ${width} by ${height} board; fix: name a side of a cell on the board`);
      return terrainOrFail(edge, place, 'edge { x, y, side, id, label, blocksSight, blocksMove, moveCost }');
    });

    // The scene's own kinds, in the order first met, each given the next legend character.
    const ownKinds = new Map([...cellTerrains, ...edgeTerrains].map((terrain) => entryOf(kindNameOf(terrain), terrain)).filter(([kindName]) => !BUILT_IN_CHARACTER_BY_KIND.has(kindName)));
    if (ownKinds.size > LEGEND_CHARACTERS.length) failBoardEntries(`the board has ${ownKinds.size} kinds of terrain that are not built in, and a scene's legend holds at most ${LEGEND_CHARACTERS.length}; fix: give cells that play the same the same id and label`);
    const characterByKind = new Map([...BUILT_IN_CHARACTER_BY_KIND, ...[...ownKinds.keys()].map((kindName, index) => entryOf(kindName, LEGEND_CHARACTERS[index]))]);
    const characterOf = (terrain) => characterByKind.get(kindNameOf(terrain));

    const legend = [...ownKinds.values()].map((terrain) => entryOf(KEYS.terrain(sceneId, characterOf(terrain)), terrain));
    const mapRows = Array.from({ length: height }, (unused, y) => entryOf(KEYS.mapRow(sceneId, y), cellTerrains.slice(y * width, (y + 1) * width).map(characterOf).join('')));
    const placedEdges = storedEdges.map((edge, index) => ({ x: edge.x, y: edge.y, side: edge.side, character: characterOf(edgeTerrains[index]) }));
    const edgeRows = [...edgesByRow(placedEdges, activeTiling)].sort(([firstRow], [secondRow]) => firstRow - secondRow).map(([y, sides]) => {
      if (isHexTiling(activeTiling)) {
        const value = Object.fromEntries(Object.entries(sides).map(([side, list]) => [side, edgeSideText(list)]));
        return entryOf(KEYS.edgeRow(sceneId, y), value);
      }
      return entryOf(KEYS.edgeRow(sceneId, y), { north: edgeSideText(sides.north), west: edgeSideText(sides.west) });
    });
    return [[KEYS.scene(sceneId), scene], ...legend, ...mapRows, ...edgeRows];
  }

  // ---- a table with other bounds -----------------------------------------------------------------------------------

  /** The options configured() takes. */
  const TABLE_OPTIONS = ['boardMax'];
  /**
   * A tabletop with bounds of its own: every name of Kit.tabletop, with the ones that depend on a bound (the
   * cleaners, boardOf, tokensOf, rulesFor, seat, boardEntries) holding to this table's, and `LIMITS` saying what
   * they are. Kit.tabletop itself is `configured()` with no options, and is not changed by a call. Every screen at
   * one table must be configured alike: a screen whose table takes smaller boards treats a larger scene as absent.
   * @param {Object} [options]
   * @param {number} [options.boardMax=40]  largest board side this table takes, in cells: a whole number from
   *   LIMITS.BOARD_MIN to LIMITS.BOARD_CEILING (see there for why the ceiling)
   * @returns {Object} the same names as Kit.tabletop
   * @throws when an option is unknown or out of range
   * @example
   * const table = Kit.tabletop.configured({ boardMax: 96 });
   * const seat = table.seat(transport, identity);
   * const board = table.boardOf(seat.read, table.activeSceneId(seat.read));
   * @complexity O(1): a fixed number of names, bound once.
   */
  function configured(options = {}) {
    const fail = (message) => {
      throw new Error(`Kit.tabletop.configured: ${message}`);
    };
    if (!isPlainObject(options)) fail(`options are ${options === null ? 'null' : typeof options}; fix: pass an object such as { boardMax: 96 }, or nothing for the default table`);
    const unknownOption = Object.keys(options).find((name) => !TABLE_OPTIONS.includes(name));
    if (unknownOption !== undefined) fail(`unknown option "${unknownOption}"; fix: the options are: ${TABLE_OPTIONS.join(', ')}`);
    const boardMax = options.boardMax === undefined ? LIMITS.BOARD_MAX : options.boardMax;
    if (!isWholeBetween(boardMax, LIMITS.BOARD_MIN, LIMITS.BOARD_CEILING)) fail(`boardMax is ${boardMax}; fix: give a whole number of cells from ${LIMITS.BOARD_MIN} to ${LIMITS.BOARD_CEILING} (the default is ${LIMITS.BOARD_MAX})`);
    const limits = { ...LIMITS, BOARD_MAX: boardMax };
    return {
      ...Kit.tabletop,
      LIMITS: limits,
      /** Kit.tabletop.cleanScene for this table. @param {*} value untrusted @returns {Scene|null} */
      cleanScene: (value) => cleanScene(value, limits),
      /** Kit.tabletop.cleanToken for this table. @param {*} value untrusted @returns {Token|null} */
      cleanToken: (value) => cleanToken(value, limits),
      /** Kit.tabletop.cleanInk for this table. @param {*} value untrusted @returns {InkChunk|null} */
      cleanInk: (value) => cleanInk(value, limits),
      /** Kit.tabletop.cleanPing for this table. @param {*} data untrusted @returns {{x: number, y: number}|null} */
      cleanPing: (data) => cleanPing(data, limits),
      /** Kit.tabletop.cleanPresence for this table. @param {*} presence untrusted @returns {Presence} */
      cleanPresence: (presence) => cleanPresence(presence, limits),
      /** Kit.tabletop.cleanEdgeRow for this table. @param {*} value untrusted @param {string} [tiling] @returns {Object|null} */
      cleanEdgeRow: (value, tiling) => cleanEdgeRow(value, limits, tiling),
      /** Kit.tabletop.boardOf for this table. @param {Read} read @param {string|null} sceneId @returns {Object|null} */
      boardOf: (read, sceneId) => boardOf(read, sceneId, limits),
      /** Kit.tabletop.tokensOf for this table. @param {Object} net @param {string} [sceneId] @returns {Array<[string, Token]>} */
      tokensOf: (net, sceneId) => tokensOf(net, sceneId, limits),
      /** Kit.tabletop.rulesFor for this table. @param {Object} net @returns {function(string, *, Object, Object=): boolean} */
      rulesFor: (net) => rulesFor(net, limits),
      /** Kit.tabletop.seat for this table. @param {Object} transport @param {{by: string|null, isGm: function(): boolean}} identity @returns {Seat} */
      seat: (transport, identity) => seat(transport, identity, limits),
      /** Kit.tabletop.boardEntries for this table. @param {string} sceneId @param {Object} settings @param {Object} board @param {Array<Object>} [edges] @returns {Array<[string, *]>} */
      boardEntries: (sceneId, settings, board, edges) => boardEntries(sceneId, settings, board, edges, limits),
    };
  }

  // ---- automations: travelling, areas, harm ------------------------------------------------------------------------

  /**
   * Where a group arriving at a cell can stand: the nearest free open cells, the entry first.
   * @param {Object} board                      from boardOf()
   * @param {{x: number, y: number}} entry
   * @param {Array<[string, Token]>} occupants  tokens already in that scene
   * @param {number} count                      cells wanted
   * @returns {Array<{x: number, y: number}>} up to `count` cells, nearest first
   * @complexity O(board cells) time and space (one flood fill outwards from the entry).
   */
  function arrivalCells(board, entry, occupants, count) {
    const isFree = (cell) => isWalkable(board.get(cell.x, cell.y)) && !occupants.some(([, token]) => token.x === cell.x && token.y === cell.y);
    const { edges } = board;
    // A party is stood where it could walk to: not on the far side of a wall or shut door on a cell boundary.
    const canStepOnto = edges && edges.stopsAnyStep ? (terrain, x, y, fromX, fromY) => isWalkable(terrain) && !edges.stopsStep(fromX, fromY, x, y) : isWalkable;
    if (!isHexTiling(board.tiling)) return board.flood(entry.x, entry.y, canStepOnto, true).filter(isFree).slice(0, count);
    if (!board.inside(entry.x, entry.y) || !isWalkable(board.get(entry.x, entry.y))) return [];
    const tiling = Kit.tiling.of(board.tiling);
    const visited = new Uint8Array(board.w * board.h);
    const queue = [{ x: entry.x, y: entry.y }];
    visited[entry.y * board.w + entry.x] = 1;
    const reached = [];
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      reached.push(current);
      for (const neighbour of tiling.neighbours(current)) {
        if (!board.inside(neighbour.x, neighbour.y)) continue;
        const flatIndex = neighbour.y * board.w + neighbour.x;
        if (visited[flatIndex]) continue;
        const terrain = board.get(neighbour.x, neighbour.y);
        if (!canStepOnto(terrain, neighbour.x, neighbour.y, current.x, current.y)) continue;
        visited[flatIndex] = 1;
        queue.push({ x: neighbour.x, y: neighbour.y });
      }
    }
    return reached.filter(isFree).slice(0, count);
  }

  /**
   * Bring the party to a scene: every player character not already there is placed around that scene's entry.
   * @param {Array<[string, Token]>} tokens   every token on the table, all scenes
   * @param {Object} board                    the destination scene's board
   * @param {Scene} scene                     the destination scene
   * @param {string} sceneId
   * @returns {Array<[string, Token]>} the tokens to write, each with its new scene and cell
   * @complexity O(board cells + tokens) time and space (one flood fill for the arrival cells).
   */
  function partyTravel(tokens, board, scene, sceneId) {
    const travellers = tokens.filter(([, token]) => token.kind === 'pc' && token.scene !== sceneId);
    const cells = arrivalCells(board, scene.entry, tokens.filter(([, token]) => token.scene === sceneId), travellers.length);
    // If the scene has fewer free cells than travellers, those without a cell stay where they are.
    return cells.map((cell, index) => [travellers[index][0], { ...travellers[index][1], scene: sceneId, x: cell.x, y: cell.y }]);
  }

  /**
   * The ids of the tokens standing on any of the given cells.
   * @param {Array<[string, Token]>} tokens
   * @param {Array<{x: number, y: number}>} cells
   * @returns {string[]}
   * @complexity O(tokens + cells) time: the cells are indexed once, then each token is one lookup.
   */
  function tokensOn(tokens, cells) {
    const covered = new Set(cells.map((cell) => `${cell.x},${cell.y}`));
    return tokens.filter(([, token]) => covered.has(`${token.x},${token.y}`)).map(([id]) => id);
  }

  const DOWN_CONDITION = 'down';
  /**
   * A token after taking harm (or healing, with a negative amount): hit points stay within 0 and the maximum, and
   * the "down" condition follows them, so nobody has to remember to mark it.
   * @param {Token} token
   * @param {number} amount  hit points lost; negative heals
   * @returns {Token}
   */
  function harmed(token, amount) {
    const hp = Math.min(token.hpMax, Math.max(0, token.hp - Math.round(amount)));
    const others = token.conditions.filter((id) => id !== DOWN_CONDITION);
    return { ...token, hp, conditions: hp === 0 ? [...others, DOWN_CONDITION] : others };
  }

  Kit.tabletop = {
    TERRAIN, OPEN_DOOR, FLOOR_CHARACTER, DOOR_CHARACTER, STATS, INITIATIVE_STAT, CONDITIONS, LIMITS, KEYS, STARTER, TOKEN_DEFAULTS, SHEET_DEFAULTS, INK_STEPS_PER_CELL,
    cleanScene, cleanStage, cleanToken, cleanSheet, cleanTurn, cleanInk, cleanRoll, cleanPing, cleanPresence, blankSheet, eventGate, splitKey,
    activeSceneId, boardOf, tokensOf, blocksSight, isWalkable, moveCostOf, rulesFor, seat, eyesOf, visibleCells, isTokenShown, lightLevels, strollRoute,
    rollTurnOrder, nextTurn, packStroke, unpackInk, starterEntries, blankSceneEntries, arrivalCells, partyTravel, tokensOn, harmed,
    cleanTerrain, cleanEdgeRow, walkRoute, boardEntries, configured,
  };
})();
