/**
 * Kit light: lights on a square board, how brightly each cell is lit, and what each viewer sees by that light.
 *
 * Owns:  Kit.light - the light row (LightRow), the sense row (SenseRow) and the level row (LevelRow) as plain data;
 *        the light levels as an ordered table (LEVEL_ROWS, darkest first by rank), each level's place in that order
 *        (LEVELS: the whole number a cell's level is) and a game's own levels laid over the kit's (configured); the
 *        level of every cell from a list of lights (levels); the cells a set of viewers sees now through their
 *        senses (seen); what has ever been seen (remembered); the brightness Kit.ui.Board draws each cell at
 *        (boardLight, by the BRIGHTNESS table, one row a level); the Board's pools of light for lights that are on
 *        (glows); and a few plain example senses (SENSES).
 * Does not own: lines of sight. Kit.sight.fov draws every line here, so a light and an eye are stopped by the same
 *        walls and doors, and sight stays the same from either end. Nor what blocks sight (the caller's blocksSight
 *        and edges), what a sense or a level is in a game (a caller writes its own rows), darkness that beats light
 *        (a light only ever raises a cell, so a spell that darkens lit ground is the caller's own pass over the
 *        levels this file returns), or drawing. Squares only, as Kit.sight is.
 *
 * @layer models
 * @needs core sight doors tiling
 */
(() => {
  // ---- tables ------------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} LightRow   one light, as plain data
   * @property {string} id
   * @property {number} x               column of the cell it stands on
   * @property {number} y               row of that cell
   * @property {number} bright          how many cells out its inner range reaches; 0: it has none
   * @property {number} dim             how many cells further its outer range reaches
   * @property {{bright?: string, dim?: string}} [gives]   the level each range gives, by level id; absent (or a range
   *                                    left out): the inner range gives "bright" and the outer "dim"
   * @property {string} [colour]        for the Board's pool of light: a CSS colour or a palette key
   * @property {boolean} [isOn]         default true
   *   Any other field is the game's own (LIGHT_FIELDS are the kit's): plain data, as Kit.doors.ownFieldsProblem checks it
   */
  /**
   * @typedef {Object} SenseRow   one way of seeing
   * @property {string} id
   * @property {string} label
   * @property {string} needs           the id of the least light level a cell needs to be seen this way
   * @property {number|null} [range]    how many cells out it reaches; null or absent: no limit of its own
   */
  /**
   * @typedef {Object} LevelRow   one level of light
   * @property {string} label    what a page calls it ("Dim light")
   * @property {number} rank     its place among the levels: a darker level has a lower rank, and no two share one
   * @property {number} seen     how brightly Kit.ui.Board draws a cell seen at this level: above
   *                             MEMORY_BRIGHTNESS.remembered and at most 1, so memory never looks like sight
   */
  /**
   * @typedef {Object} LevelSet   the levels in force, and what is worked out from them once
   * @property {Object<string, LevelRow>} rows
   * @property {ReadonlyArray<string>} names       the level ids, darkest first
   * @property {Object<string, number>} indexOf    each level's place in names: the number a cell's level is
   * @property {ReadonlyArray<string>} seenKeys    the BRIGHTNESS key of a cell seen at each level, in names' order
   * @property {Object<string, number>} brightness  BRIGHTNESS: one seen row a level, then remembered and unseen
   */
  /**
   * @typedef {Object} Eye   one viewer: where they stand and how they see
   * @property {number} x
   * @property {number} y
   * @property {SenseRow[]} senses
   */
  /**
   * @typedef {Object} SightOptions
   * @property {function(*, number, number): boolean} blocksSight   (value, x, y) -> does this cell stop a line of sight
   * @property {Object} [edges]          a Kit.edges set: thin walls and shut doors on cell boundaries
   */

  /**
   * Freeze a table and each of its rows, so no caller changes the kit's rows by accident.
   * @template T
   * @param {T} table
   * @returns {T} the same table, frozen
   */
  function freezeRows(table) {
    Object.values(table).forEach((row) => Object.freeze(row));
    return Object.freeze(table);
  }

  /**
   * The kit's light levels, by id. A game lays its own over them with configured({ levels }): moonlight between
   * dark and dim (rank 0.5), or a darkness that night eyes do not see through (a rank below dark's, with a sense
   * of the game's own that needs it). A cell's level is its level's place in rank order, so these three keep the
   * numbers 0, 1 and 2.
   * @type {Object<string, LevelRow>}
   */
  const LEVEL_ROWS = freezeRows({
    dark: { label: 'Dark', rank: 0, seen: 0.5 },
    dim: { label: 'Dim light', rank: 1, seen: 0.7 },
    bright: { label: 'Bright light', rank: 2, seen: 1 },
  });

  /** How brightly Kit.ui.Board draws a cell seen before and not now (fainter than any seen level), and one never seen (0: fog). */
  const MEMORY_BRIGHTNESS = Object.freeze({ remembered: 0.35, unseen: 0 });

  /** The most levels a table may hold: a cell's level is one byte. */
  const LEVELS_MOST = 256;

  /** The level each range of a light gives when the light does not say. */
  const DEFAULT_GIVES = Object.freeze({ bright: 'bright', dim: 'dim' });
  /** A light's ranges, inner first. */
  const RANGE_NAMES = Object.freeze(Object.keys(DEFAULT_GIVES));

  /** The level of a cell no light reaches, when the caller does not say. */
  const DEFAULT_AMBIENT = 'dark';

  /** The options configured() reads, by name. */
  const OPTION_NAMES = ['levels', 'tiling'];

  /** The fields of a light row the kit reads; any other field is the game's own (a flicker, a fuel count), plain data. */
  const LIGHT_FIELDS = Object.freeze(['id', 'x', 'y', 'bright', 'dim', 'gives', 'colour', 'isOn']);
  /** Names a light's own field may not take: the kit's light fields, and the one the Board's pool of light adds (glows). */
  const LIGHT_RESERVED_FIELDS = Object.freeze([...LIGHT_FIELDS, 'radius']);
  /** The levels the kit itself names (a light's ranges by default, and the ambient level), which configured keeps. */
  const NAMED_LEVELS = Object.freeze([...new Set([...Object.values(DEFAULT_GIVES), DEFAULT_AMBIENT])]);

  /**
   * Plain examples of senses. A game writes its own rows; nothing in this file reads these ids.
   * @type {Object<string, SenseRow>}
   */
  const SENSES = Object.freeze({
    eyes: Object.freeze({ id: 'eyes', label: 'Eyes', needs: 'dim', range: null }),
    nightEyes: Object.freeze({ id: 'night-eyes', label: 'Eyes that see in the dark', needs: 'dark', range: 12 }),
    touch: Object.freeze({ id: 'touch', label: 'Feeling the way', needs: 'dark', range: 1 }),
  });

  /**
   * Half a cell. A light's reach, like a sight radius in Kit.sight.fov, ends at the rim of its last cell, half a cell
   * past that cell's centre, so a light of 2 lights the cell two along and the cell diagonal from it.
   */
  const HALF_CELL = 0.5;
  /** Minimum dot product confirming a hex neighbour lies on the side facing an eye. */
  const HEX_FACE_DOT_EPS = 1e-9;

  // ---- checks ------------------------------------------------------------------------------------------------------

  /** @param {string} where @param {string} message @returns {never} */
  function fail(where, message) {
    throw new Error('Kit.light.' + where + ': ' + message);
  }

  /** An object made as {} or Object.create(null) is: the kit's one rule for this (Kit.doors.isPlainObject). */
  const isPlainObject = (value) => Kit.doors.isPlainObject(value);
  const hasOwn = (table, key) => typeof key === 'string' && Object.getOwnPropertyDescriptor(table, key) !== undefined;
  const isReach = (value) => Number.isFinite(value) && value >= 0;
  /** A value in a message: short plain text quoted, anything else described, so a hostile value cannot fill a page. */
  const quoted = (value) => Kit.doors.quoted(value);
  /** Names as a reader says them: "dark", "dim" or "bright". */
  const eitherOf = (names) => {
    const said = names.map((name) => '"' + name + '"');
    return said.length < 2 ? said.join('') : said.slice(0, -1).join(', ') + ' or ' + said[said.length - 1];
  };

  /** The BRIGHTNESS key of a cell seen at a level: "seen" and the level's id with a capital, as seenDim. */
  const seenKeyOf = (levelId) => 'seen' + levelId.charAt(0).toUpperCase() + levelId.slice(1);

  /**
   * What is worked out once from a table of levels.
   * @param {Object<string, LevelRow>} rows
   * @returns {LevelSet}
   * @complexity O(levels x log levels)
   */
  function levelSetOf(rows) {
    const names = Object.keys(rows).sort((first, second) => rows[first].rank - rows[second].rank);
    const indexOf = Object.freeze(Object.fromEntries(names.map((name, index) => [name, index])));
    // Brightest first, as the kit's table has always been written.
    const seenRows = Object.fromEntries([...names].reverse().map((name) => [seenKeyOf(name), rows[name].seen]));
    return { rows, names: Object.freeze(names), indexOf, seenKeys: Object.freeze(names.map(seenKeyOf)), brightness: Object.freeze({ ...seenRows, ...MEMORY_BRIGHTNESS }) };
  }

  /** Throw unless this is something Kit.sight.fov can look across. */
  function checkGrid(grid, where) {
    const isGrid = !!grid && Number.isInteger(grid.w) && Number.isInteger(grid.h) && grid.w > 0 && grid.h > 0 && typeof grid.get === 'function' && typeof grid.inside === 'function';
    if (!isGrid) fail(where, 'needs a board with w, h, get(x, y) and inside(x, y); fix: pass a Kit.grid, or Kit.mapMake.boardOf(map)');
  }

  /** Throw unless the options say what blocks sight. @returns {SightOptions} */
  function sightOptions(options, where) {
    if (!isPlainObject(options) || typeof options.blocksSight !== 'function') fail(where, 'needs options with blocksSight; fix: pass { blocksSight: (value, x, y) => true for a cell that stops sight, edges? }');
    const { edges } = options;
    if (edges !== undefined && edges !== null && (typeof edges.stopsSight !== 'function' || typeof edges.stopsAnySight !== 'boolean')) fail(where, 'edges is not a Kit.edges set; fix: pass Kit.edges(rows), or leave it out');
    return options;
  }

  /**
   * What is wrong with the levels a light says its ranges give, if anything.
   * @param {*} gives          the light's gives field
   * @param {string} name      the light, as a message names it
   * @param {LevelSet} set
   * @returns {string|null}
   */
  function givesProblem(gives, name, set) {
    if (gives === undefined) return null;
    const fix = '; fix: give { bright?: a level id, dim?: a level id }, or leave it out for "bright" and "dim"';
    if (!isPlainObject(gives)) return name + ' gives ' + quoted(gives) + fix;
    const stray = Object.keys(gives).find((range) => !RANGE_NAMES.includes(range));
    if (stray !== undefined) return name + ' gives a level to ' + quoted(stray) + ', which is not one of its ranges' + fix;
    const unknownRange = RANGE_NAMES.find((range) => gives[range] !== undefined && !hasOwn(set.indexOf, gives[range]));
    if (unknownRange === undefined) return null;
    return name + ' gives level ' + quoted(gives[unknownRange]) + ' in its ' + unknownRange + ' range; fix: use one of ' + set.names.join(', ') + ', or add the level with Kit.light.configured({ levels })';
  }

  /**
   * What is wrong with a light row under these levels, if anything: the kit's fields, then the game's own (plain
   * data within the bounds, as Kit.doors.ownFieldsProblem checks them).
   * @param {*} light
   * @param {LevelSet} set
   * @param {Object} [bounds]   OWN_ITEMS_MAX and OWN_TEXT_LENGTH; default Kit.doors.LIMITS
   * @returns {string|null} the cause and the fix, or null for a good row
   */
  function lightProblem(light, set, bounds = Kit.doors.LIMITS) {
    if (!isPlainObject(light)) return 'a light is ' + quoted(light) + '; fix: pass { id, x, y, bright, dim }';
    if (typeof light.id !== 'string' || light.id.length === 0) return 'a light has id ' + quoted(light.id) + '; fix: give each light an id';
    const name = 'light ' + quoted(light.id);
    if (!Number.isInteger(light.x) || !Number.isInteger(light.y)) return name + ' is at (' + quoted(light.x) + ', ' + quoted(light.y) + '); fix: give the cell it stands on as whole numbers';
    if (!isReach(light.bright) || !isReach(light.dim)) return name + ' has bright ' + quoted(light.bright) + ' and dim ' + quoted(light.dim) + '; fix: give each as cells, 0 or more';
    if (light.isOn !== undefined && typeof light.isOn !== 'boolean') return name + ' has isOn ' + quoted(light.isOn) + '; fix: true, false, or leave it out';
    if (light.colour !== undefined && typeof light.colour !== 'string') return name + ' has colour ' + quoted(light.colour) + '; fix: a CSS colour or palette key as text, or leave it out';
    const givesWhy = givesProblem(light.gives, name, set);
    if (givesWhy !== null) return givesWhy;
    const ownWhy = Kit.doors.ownFieldsProblem(light, LIGHT_FIELDS, LIGHT_RESERVED_FIELDS, bounds);
    return ownWhy === null ? null : name + ' ' + ownWhy;
  }

  /** Throw unless every light is a good row standing on the board. */
  function checkLights(lights, grid, where, set) {
    if (!Array.isArray(lights)) fail(where, 'needs a list of lights; fix: pass an array, empty for none');
    lights.forEach((light) => {
      const problem = lightProblem(light, set);
      if (problem) fail(where, problem);
      if (!grid.inside(light.x, light.y)) fail(where, 'light ' + quoted(light.id) + ' stands at (' + light.x + ', ' + light.y + '), off a board ' + grid.w + ' by ' + grid.h + '; fix: move it onto the board or leave it out');
    });
  }

  /** Throw unless a sense row is good under these levels. */
  function checkSense(sense, where, set) {
    const isRange = isPlainObject(sense) && (sense.range === undefined || sense.range === null || isReach(sense.range));
    if (isRange && hasOwn(set.indexOf, sense.needs)) return;
    const words = isPlainObject(sense) ? '{ id ' + quoted(sense.id) + ', needs ' + quoted(sense.needs) + ', range ' + quoted(sense.range) + ' }' : quoted(sense);
    fail(where, 'a sense is ' + words + '; fix: give { id, label, needs: ' + set.names.map((name) => '"' + name + '"').join('|') + ', range?: cells or null }');
  }

  /** Throw unless every eye stands on the board with a list of good senses. */
  function checkEyes(eyes, grid, where, set) {
    if (!Array.isArray(eyes)) fail(where, 'needs a list of eyes; fix: pass [{ x, y, senses: [Kit.light.SENSES.eyes] }], empty for none');
    eyes.forEach((eye, index) => {
      if (!isPlainObject(eye) || !Number.isInteger(eye.x) || !Number.isInteger(eye.y) || !Array.isArray(eye.senses)) fail(where, 'eye ' + index + ' is ' + quoted(eye) + '; fix: give { x, y, senses: [...] }');
      if (!grid.inside(eye.x, eye.y)) fail(where, 'eye ' + index + ' stands at (' + eye.x + ', ' + eye.y + '), off a board ' + grid.w + ' by ' + grid.h + '; fix: leave out eyes that are not on this board');
      eye.senses.forEach((sense) => checkSense(sense, where, set));
    });
  }

  /** Throw unless a mask has one entry a cell. */
  function checkMask(mask, cellCount, name, where) {
    if (!mask || typeof mask.length !== 'number' || mask.length !== cellCount) fail(where, name + ' has ' + (mask ? quoted(mask.length) : mask) + ' entries; fix: pass one entry a cell (' + cellCount + '), index y * w + x');
  }

  // ---- a game's own levels -------------------------------------------------------------------------------------------

  /** Check one level row a caller lays over the kit's. */
  function checkLevelRow(id, row) {
    const fix = '; fix: give { label: text, rank: a number (darker is lower), seen: a number above ' + MEMORY_BRIGHTNESS.remembered + ' and at most 1 } under an id of letters, digits, "-" or "_"';
    const isSeen = isPlainObject(row) && Number.isFinite(row.seen) && row.seen > MEMORY_BRIGHTNESS.remembered && row.seen <= 1;
    const isGood = Kit.doors.isId(id) && isSeen && Kit.doors.isPlainText(row.label, Kit.doors.LIMITS.LABEL_LENGTH) && Number.isFinite(row.rank);
    if (isGood) return;
    const words = isPlainObject(row) ? '{ label ' + quoted(row.label) + ', rank ' + quoted(row.rank) + ', seen ' + quoted(row.seen) + ' }' : quoted(row);
    fail('configured', 'level ' + quoted(id) + ' is ' + words + fix);
  }

  /** Throw unless a level may be removed: it is in force, and the kit does not fall back to it. */
  function checkRemoval(base, id) {
    if (!hasOwn(base, id)) fail('configured', 'level ' + quoted(id) + ' is given as null, but there is no such level to remove; fix: the levels are ' + Object.keys(base).join(', '));
    if (NAMED_LEVELS.includes(id)) fail('configured', 'level "' + id + '" is given as null, but the kit falls back to it (a light\'s ranges give "bright" and "dim", and ambient light is "dark" unless said); fix: keep it, or lay a row of your own over it');
  }

  /** Throw unless the levels are few enough for a byte and no two share a rank. */
  function checkLevelOrder(rows) {
    const ids = Object.keys(rows);
    if (ids.length > LEVELS_MOST) fail('configured', 'there are ' + ids.length + ' levels; fix: at most ' + LEVELS_MOST + ', as a cell\'s level is one byte');
    const tied = ids.find((id, index) => ids.slice(index + 1).some((other) => rows[other].rank === rows[id].rank));
    if (tied !== undefined) fail('configured', 'level "' + tied + '" has rank ' + rows[tied].rank + ', as another level does; fix: give each level its own rank');
  }

  /**
   * The level rows a caller's options lay over a table of levels: a row of the same id replaces the old one whole,
   * null removes a row, and every other row stays. The levels the kit names (NAMED_LEVELS: dark, dim and bright)
   * cannot be removed, since a light's ranges and the ambient level fall back to them.
   * @param {Object<string, LevelRow>} base
   * @param {*} options
   * @returns {Object<string, LevelRow>}
   */
  /**
   * Resolve a tiling id or Tiling instance, defaulting to 'square'.
   * @param {string|Object} [tilingInput]
   * @returns {Object}
   */
  function resolveTiling(tilingInput) {
    if (tilingInput === undefined || tilingInput === null) return Kit.tiling.of('square');
    if (typeof tilingInput === 'object' && typeof tilingInput.id === 'string' && typeof tilingInput.centre === 'function') return tilingInput;
    return Kit.tiling.of(tilingInput);
  }

  /** Whether a Tiling is a square grid. */
  const isSquareTiling = (tiling) => tiling.id === 'square' || tiling.id === 'square-sides';

  /** Pick active tiling from options, then grid.tiling, then fallback default tiling. */
  const activeTilingOf = (options, grid, fallback) =>
    resolveTiling(options && options.tiling !== undefined ? options.tiling : grid && grid.tiling !== undefined ? grid.tiling : fallback);

  /** Validate configured tiling option if given, keeping base otherwise. */
  function tilingOver(baseTiling, options) {
    if (options.tiling === undefined) return baseTiling;
    return resolveTiling(options.tiling).id;
  }

  function levelRowsOver(base, options) {
    if (!isPlainObject(options)) fail('configured', 'options are ' + quoted(options) + '; fix: pass { levels?, tiling? }');
    const unknown = Object.keys(options).find((name) => !OPTION_NAMES.includes(name));
    if (unknown !== undefined) fail('configured', 'unknown option ' + quoted(unknown) + '; fix: the options are ' + OPTION_NAMES.join(', '));
    const given = options.levels === undefined ? {} : options.levels;
    if (!isPlainObject(given)) fail('configured', 'levels is ' + quoted(given) + '; fix: pass a table of rows by id, such as { moonlight: { label: "Moonlight", rank: 0.5, seen: 0.6 } }');
    const removed = Object.keys(given).filter((id) => given[id] === null);
    removed.forEach((id) => checkRemoval(base, id));
    const laid = Object.entries(given).filter(([, row]) => row !== null);
    laid.forEach(([id, row]) => checkLevelRow(id, row));
    const kept = Object.entries(base).filter(([id]) => !removed.includes(id));
    const rows = Object.fromEntries([...kept, ...laid.map(([id, row]) => [id, { label: row.label, rank: row.rank, seen: row.seen }])]);
    checkLevelOrder(rows);
    return freezeRows(rows);
  }

  // ---- lighting ----------------------------------------------------------------------------------------------------

  /** The squared distance, in cells, out to the rim of the cell a reach ends on. */
  const squaredRim = (cells) => (cells + HALF_CELL) * (cells + HALF_CELL);

  /**
   * The rectangle of cells covering a reach around a cell, cut to the board.
   * @param {Object} grid
   * @param {number} x
   * @param {number} y
   * @param {number} reach
   * @param {Object} activeTiling
   * @returns {{x0: number, y0: number, x1: number, y1: number}} inclusive
   */
  function boxAround(grid, x, y, reach, activeTiling) {
    if (isSquareTiling(activeTiling)) {
      const span = Math.floor(reach);
      return { x0: Math.max(0, x - span), y0: Math.max(0, y - span), x1: Math.min(grid.w - 1, x + span), y1: Math.min(grid.h - 1, y + span) };
    }
    const originPt = activeTiling.centre({ x, y });
    const span = reach + HALF_CELL;
    const touched = activeTiling.cellsTouching({ x0: originPt.x - span, y0: originPt.y - span, x1: originPt.x + span, y1: originPt.y + span });
    let minX = grid.w, minY = grid.h, maxX = -1, maxY = -1;
    for (let index = 0; index < touched.length; index++) {
      const cell = touched[index];
      if (!grid.inside(cell.x, cell.y)) continue;
      if (cell.x < minX) minX = cell.x;
      if (cell.y < minY) minY = cell.y;
      if (cell.x > maxX) maxX = cell.x;
      if (cell.y > maxY) maxY = cell.y;
    }
    return { x0: minX, y0: minY, x1: maxX, y1: maxY };
  }

  /** The level (its place in rank order) one range of a light gives. */
  const levelOfRange = (light, range, set) => {
    const levelId = isPlainObject(light.gives) && light.gives[range] !== undefined ? light.gives[range] : DEFAULT_GIVES[range];
    return set.indexOf[levelId];
  };

  /**
   * Raise each cell one light reaches to the level that light gives it.
   * @param {Object} grid
   * @param {LightRow} light
   * @param {SightOptions} sight
   * @param {Uint8Array} lit   the levels so far; raised in place (it is this file's own scratch array)
   * @param {LevelSet} set
   * @param {Object} activeTiling
   */
  function addLight(grid, light, sight, lit, set, activeTiling) {
    const reach = light.bright + light.dim;
    if (reach <= 0) return;
    const square = isSquareTiling(activeTiling);
    const reached = Kit.sight.fov(grid, light.x, light.y, {
      radius: reach,
      blocks: sight.blocksSight,
      edges: sight.edges || undefined,
      tiling: activeTiling.id,
    });
    const brightRim = light.bright > 0 ? squaredRim(light.bright) : -1;
    const innerLevel = levelOfRange(light, 'bright', set);
    const outerLevel = levelOfRange(light, 'dim', set);
    const box = boxAround(grid, light.x, light.y, reach, activeTiling);
    const lightPt = square ? null : activeTiling.centre({ x: light.x, y: light.y });
    // Hot path (every light, every time a door moves): index loops over the light's own region only.
    for (let y = box.y0; y <= box.y1; y++) {
      for (let x = box.x0; x <= box.x1; x++) {
        const index = y * grid.w + x;
        if (!reached[index]) continue;
        let offsetX = x - light.x, offsetY = y - light.y;
        if (!square && lightPt) {
          const cellPt = activeTiling.centre({ x, y });
          offsetX = cellPt.x - lightPt.x;
          offsetY = cellPt.y - lightPt.y;
        }
        const level = offsetX * offsetX + offsetY * offsetY <= brightRim ? innerLevel : outerLevel;
        if (level > lit[index]) lit[index] = level;
      }
    }
  }

  /**
   * The light level of every cell. A light lights only what a line from its cell reaches, so it does not pass a
   * wall or a shut door: each line is Kit.sight.fov's. A cell within "bright" cells of a light gets the level its
   * inner range gives (bright, unless the light's "gives" says another), a cell within "bright + dim" the level its
   * outer range gives (dim, unless it says another), and any other cell the ambient level; where lights overlap the
   * brightest wins, and no light makes a cell darker than the ambient level. A cell that blocks sight (a wall) is
   * lit when it faces a light, as fov sees it.
   * @param {Object} grid                 a Kit.grid, Kit.mapMake.boardOf(map), or anything with w, h, get and inside
   * @param {LightRow[]} lights           those with isOn false give no light
   * @param {SightOptions & {ambient?: string, tiling?: string|Object}} options
   * @param {LevelSet} set                the levels in force
   * @param {string|Object} [defaultTiling='square']
   * @returns {Uint8Array} one level a cell (its place in LEVEL_NAMES: Kit.light.LEVELS), index y * grid.w + x
   * @throws when the board, a light or an option is malformed, or a light stands off the board
   * @complexity O(cells + lights x (bright + dim)^2) time without edges; with edges that block sight each lit cell
   *   also walks its line to the light, O(lights x (bright + dim)^3) at worst.
   * @example
   * const board = Kit.mapMake.boardOf(map, { unknown: Kit.mapMake.UNKNOWN_GROUND });
   * const lit = Kit.light.levels(board, map.lights, { blocksSight: (tile) => tile.blocksSight, edges: board.edges });
   */
  function lightLevels(grid, lights, options, set, defaultTiling = 'square') {
    checkGrid(grid, 'levels');
    const sight = sightOptions(options, 'levels');
    const activeTiling = activeTilingOf(options, grid, defaultTiling);
    const ambient = options.ambient === undefined ? DEFAULT_AMBIENT : options.ambient;
    if (!hasOwn(set.indexOf, ambient)) fail('levels', 'ambient is ' + quoted(ambient) + '; fix: use ' + eitherOf(set.names));
    checkLights(lights, grid, 'levels', set);
    const lit = new Uint8Array(grid.w * grid.h).fill(set.indexOf[ambient]);
    lights.filter((light) => light.isOn !== false).forEach((light) => addLight(grid, light, sight, lit, set, activeTiling));
    return lit;
  }

  // ---- seeing ------------------------------------------------------------------------------------------------------

  /**
   * The open cell in front of a cell that blocks sight, as an eye looks at it: one step nearer the eye along the
   * row, along the column, or both. A wall is seen when one of these is seen and no edge stands between them.
   */
  const FRONTS = Object.freeze([[1, 0], [0, 1], [1, 1]]);

  /** How far a sense reaches, in cells: its own range, or mostRange for a sense with none. */
  const reachOf = (sense, mostRange) => (sense.range === undefined || sense.range === null ? mostRange : sense.range);

  /**
   * Mark the cells one eye sees through any of its senses.
   * @param {Object} grid
   * @param {Eye} eye
   * @param {ArrayLike<number>} lightLevels
   * @param {SightOptions} sight
   * @param {number} mostRange        cells: the reach of a sense with no range of its own
   * @param {Uint8Array} seenNow      raised in place (this file's own scratch array)
   * @param {LevelSet} set
   * @param {Object} activeTiling
   */
  function seeWithEye(grid, eye, lightLevels, sight, mostRange, seenNow, set, activeTiling) {
    if (eye.senses.length === 0) return;
    const reaches = eye.senses.map((sense) => reachOf(sense, mostRange));
    const edges = sight.edges || undefined;
    const inView = Kit.sight.fov(grid, eye.x, eye.y, {
      radius: Math.max(...reaches),
      blocks: sight.blocksSight,
      edges,
      tiling: activeTiling.id,
    });
    eye.senses.forEach((sense, index) =>
      seeWith(grid, eye, inView, { reach: reaches[index], needed: set.indexOf[sense.needs] }, lightLevels, sight, seenNow, activeTiling)
    );
  }

  /**
   * Mark the cells one eye sees through one sense.
   * @param {Object} grid
   * @param {Eye} eye
   * @param {Uint8Array} inView                         from Kit.sight.fov, out to at least this sense's reach
   * @param {{reach: number, needed: number}} sense     its reach in cells and the least light level it needs
   * @param {ArrayLike<number>} lightLevels
   * @param {SightOptions} sight
   * @param {Uint8Array} seenNow                        raised in place (this file's own scratch array)
   * @param {Object} activeTiling
   */
  function seeWith(grid, eye, inView, sense, lightLevels, sight, seenNow, activeTiling) {
    const bySense = new Uint8Array(grid.w * grid.h);
    const solid = markOpenCells(grid, eye, inView, sense, lightLevels, sight.blocksSight, bySense, activeTiling);
    // A wall is not seen by its own light, which may fall on its far face, but when the ground in front of it is.
    for (let entry = 0; entry < solid.length; entry += 2) {
      if (showsFace(grid, eye, solid[entry], solid[entry + 1], bySense, sight.edges, activeTiling)) bySense[solid[entry + 1] * grid.w + solid[entry]] = 1;
    }
    for (let index = 0; index < bySense.length; index++) if (bySense[index]) seenNow[index] = 1;
  }

  /**
   * Mark the open cells in view, within a sense's reach, that are lit enough for it, and list the cells in view
   * and in reach that block sight. Hot path (every eye and sense, every move).
   * @param {Object} grid
   * @param {Eye} eye
   * @param {Uint8Array} inView        from Kit.sight.fov
   * @param {{reach: number, needed: number}} sense
   * @param {ArrayLike<number>} lightLevels
   * @param {function(*, number, number): boolean} blocksSight
   * @param {Uint8Array} bySense       marked in place (this file's own scratch array)
   * @param {Object} activeTiling
   * @returns {number[]} the solid cells in view, as x, y, x, y, ...
   */
  function markOpenCells(grid, eye, inView, sense, lightLevels, blocksSight, bySense, activeTiling) {
    const square = isSquareTiling(activeTiling);
    const box = boxAround(grid, eye.x, eye.y, sense.reach, activeTiling);
    const rim = squaredRim(sense.reach);
    const eyePt = square ? null : activeTiling.centre({ x: eye.x, y: eye.y });
    const solid = [];
    for (let y = box.y0; y <= box.y1; y++) {
      for (let x = box.x0; x <= box.x1; x++) {
        const index = y * grid.w + x;
        if (!inView[index]) continue;
        let offsetX = x - eye.x, offsetY = y - eye.y;
        if (!square && eyePt) {
          const cellPt = activeTiling.centre({ x, y });
          offsetX = cellPt.x - eyePt.x;
          offsetY = cellPt.y - eyePt.y;
        }
        if (offsetX * offsetX + offsetY * offsetY > rim) continue;
        if (blocksSight(grid.get(x, y), x, y)) solid.push(x, y);
        else if (lightLevels[index] >= sense.needed) bySense[index] = 1;
      }
    }
    return solid;
  }

  /**
   * Does a cell that blocks sight face an open cell this eye sees through this sense?
   * @returns {boolean}
   */
  function showsFace(grid, eye, x, y, bySense, edges, activeTiling) {
    if (isSquareTiling(activeTiling)) {
      const towardsX = Math.sign(eye.x - x), towardsY = Math.sign(eye.y - y);
      return FRONTS.some(([alongX, alongY]) => {
        const frontX = x + alongX * towardsX, frontY = y + alongY * towardsY;
        if ((frontX === x && frontY === y) || !grid.inside(frontX, frontY) || !bySense[frontY * grid.w + frontX]) return false;
        return !(edges && edges.stopsAnySight && edges.stopsSight(frontX, frontY, x, y));
      });
    }
    const cellPt = activeTiling.centre({ x, y });
    const eyePt = activeTiling.centre({ x: eye.x, y: eye.y });
    const towardsEyeX = eyePt.x - cellPt.x, towardsEyeY = eyePt.y - cellPt.y;
    return activeTiling.neighbours({ x, y }).some((neighbour) => {
      if (!grid.inside(neighbour.x, neighbour.y) || !bySense[neighbour.y * grid.w + neighbour.x]) return false;
      const nPt = activeTiling.centre(neighbour);
      const dot = (nPt.x - cellPt.x) * towardsEyeX + (nPt.y - cellPt.y) * towardsEyeY;
      return dot > HEX_FACE_DOT_EPS && !(edges && edges.stopsAnySight && edges.stopsSight(neighbour.x, neighbour.y, x, y));
    });
  }

  /**
   * The cells some eyes see now. A sense sees a cell when the cell's light is at least the level the sense needs,
   * the cell is within the sense's range, and a line of sight reaches it (Kit.sight.fov). A cell that blocks sight
   * (a wall) is seen when it bounds a cell the same eye sees, on the side facing the eye.
   * @param {Object} grid                     as levels takes it
   * @param {Eye[]} eyes                      each sense needing a level in force
   * @param {ArrayLike<number>} lightLevels   from levels(), one level a cell
   * @param {SightOptions & {mostRange?: number, tiling?: string|Object}} options
   * @param {LevelSet} set                    the levels in force
   * @param {string|Object} [defaultTiling='square']
   * @returns {Uint8Array} 1 where at least one eye sees the cell through at least one sense, index y * grid.w + x
   * @throws when the board, an eye, a sense, the light levels or an option is malformed
   * @complexity One Kit.sight.fov an eye, out to its furthest sense.
   * @example
   * const now = Kit.light.seen(board, [{ x: 2, y: 3, senses: [Kit.light.SENSES.eyes] }], lit, { blocksSight, edges: board.edges });
   */
  function seenBy(grid, eyes, lightLevels, options, set, defaultTiling = 'square') {
    checkGrid(grid, 'seen');
    const sight = sightOptions(options, 'seen');
    const activeTiling = activeTilingOf(options, grid, defaultTiling);
    checkEyes(eyes, grid, 'seen', set);
    checkMask(lightLevels, grid.w * grid.h, 'lightLevels', 'seen');
    const mostRange = options.mostRange === undefined ? Math.max(grid.w, grid.h) : options.mostRange;
    if (!isReach(mostRange)) fail('seen', 'mostRange is ' + quoted(mostRange) + '; fix: give cells, 0 or more, or leave it out');
    const seenNow = new Uint8Array(grid.w * grid.h);
    eyes.forEach((eye) => seeWithEye(grid, eye, lightLevels, sight, mostRange, seenNow, set, activeTiling));
    return seenNow;
  }

  /**
   * What has ever been seen: 1 where either mask has 1.
   * @param {ArrayLike<number>|null} before   what was remembered so far; null: nothing yet
   * @param {ArrayLike<number>} now           what is seen now
   * @returns {Uint8Array}
   * @throws when the two differ in length
   * @complexity O(cells)
   */
  function remembered(before, now) {
    if (!now || typeof now.length !== 'number') fail('remembered', 'now is not a mask; fix: pass what Kit.light.seen returned');
    if (before !== null && before !== undefined) checkMask(before, now.length, 'before', 'remembered');
    return Uint8Array.from(now, (isSeen, index) => (isSeen || (before && before[index]) ? 1 : 0));
  }

  /**
   * The brightness Kit.ui.Board draws each cell at (its "light" prop): a seen cell by its level's row of
   * BRIGHTNESS, a remembered cell fainter, a cell never seen 0, which the Board draws as fog. A level past the
   * brightest in force is drawn as the brightest.
   * @param {ArrayLike<number>} seenNow               from seen()
   * @param {ArrayLike<number>|null} everSeen         from remembered(); null: nothing remembered
   * @param {ArrayLike<number>} lightLevels           from levels()
   * @param {Object<string, number>} brightness       rows laid over BRIGHTNESS, each 0 to 1
   * @param {LevelSet} set                            the levels in force
   * @returns {Float32Array} one brightness a cell
   * @throws when the masks differ in length or a brightness is not 0 to 1
   * @complexity O(cells)
   */
  function boardLightOf(seenNow, everSeen, lightLevels, brightness, set) {
    if (!seenNow || typeof seenNow.length !== 'number') fail('boardLight', 'seenNow is not a mask; fix: pass what Kit.light.seen returned');
    checkMask(lightLevels, seenNow.length, 'lightLevels', 'boardLight');
    if (everSeen !== null && everSeen !== undefined) checkMask(everSeen, seenNow.length, 'everSeen', 'boardLight');
    const table = brightnessTable(brightness, set);
    const brightest = set.names.length - 1;
    return Float32Array.from(seenNow, (isSeen, index) => {
      if (isSeen) return table[set.seenKeys[Math.min(lightLevels[index], brightest)]];
      return everSeen && everSeen[index] ? table.remembered : table.unseen;
    });
  }

  /** BRIGHTNESS with a caller's rows laid over it, checked. */
  function brightnessTable(brightness, set) {
    if (!isPlainObject(brightness)) fail('boardLight', 'brightness is not a table; fix: pass rows such as { remembered: 0.25 }, or leave it out');
    Object.entries(brightness).forEach(([name, value]) => {
      if (!hasOwn(set.brightness, name)) fail('boardLight', 'unknown brightness ' + quoted(name) + '; fix: the rows are ' + Object.keys(set.brightness).join(', '));
      if (!Number.isFinite(value) || value < 0 || value > 1) fail('boardLight', 'brightness ' + name + ' is ' + quoted(value) + '; fix: give a number from 0 to 1');
    });
    return { ...set.brightness, ...brightness };
  }

  /**
   * Rows for the Board's "glows" prop: a pool of light round each light that is on, as wide as it reaches.
   * @param {LightRow[]} lights
   * @param {LevelSet} set
   * @param {string|Object} [tilingInput='square']
   * @returns {Array<{id: string, x: number, y: number, radius: number, colour?: string}>} centres in cells
   * @throws when a light is malformed
   * @complexity O(lights)
   */
  function glowsOf(lights, set, tilingInput = 'square') {
    if (!Array.isArray(lights)) fail('glows', 'needs a list of lights; fix: pass an array, empty for none');
    const activeTiling = resolveTiling(tilingInput);
    const square = isSquareTiling(activeTiling);
    lights.forEach((light) => {
      const problem = lightProblem(light, set);
      if (problem) fail('glows', problem);
    });
    return lights.filter((light) => light.isOn !== false && light.bright + light.dim > 0).map((light) => {
      const center = square ? { x: light.x + HALF_CELL, y: light.y + HALF_CELL } : activeTiling.centre({ x: light.x, y: light.y });
      const pool = { id: light.id, x: center.x, y: center.y, radius: light.bright + light.dim };
      return light.colour === undefined ? pool : { ...pool, colour: light.colour };
    });
  }

  // ---- the functions over one table of levels ------------------------------------------------------------------------

  /**
   * The members of Kit.light over one table of levels.
   * @param {Object<string, LevelRow>} levelRows
   * @param {string} [defaultTiling='square']
   * @returns {Object} the members of Kit.light
   * @complexity O(levels x log levels) once
   */
  function lightOver(levelRows, defaultTiling = 'square') {
    const set = levelSetOf(levelRows);
    return {
      LEVEL_ROWS: levelRows,
      LEVELS: set.indexOf,
      LEVEL_NAMES: set.names,
      SENSES,
      BRIGHTNESS: set.brightness,
      levels: (grid, lights, options) => lightLevels(grid, lights, options, set, defaultTiling),
      seen: (grid, eyes, lightLevels, options) => seenBy(grid, eyes, lightLevels, options, set, defaultTiling),
      remembered,
      boardLight: (seenNow, everSeen, lightLevels, brightness = {}) => boardLightOf(seenNow, everSeen, lightLevels, brightness, set),
      glows: (lights, tilingOptions) => {
        const tilingArg = typeof tilingOptions === 'string' || (tilingOptions && typeof tilingOptions.neighbours === 'function')
          ? tilingOptions
          : tilingOptions && tilingOptions.tiling !== undefined
            ? tilingOptions.tiling
            : defaultTiling;
        return glowsOf(lights, set, tilingArg);
      },
      /**
       * What is wrong with a light row under these levels, or null.
       * @param {*} light
       * @param {Object} [bounds]   OWN_ITEMS_MAX and OWN_TEXT_LENGTH for its own fields; default Kit.doors.LIMITS
       * @returns {string|null} the cause and the fix
       */
      problemOf: (light, bounds) => lightProblem(light, set, bounds),
      LIGHT_FIELDS,
      /**
       * The same functions with a game's own levels and optional tiling laid over these: a row of the same id replaces
       * the old one whole, null removes a level the game added, and every other row stays, so "dark", "dim" and "bright"
       * are always there.
       * @param {{levels?: Object<string, LevelRow|null>, tiling?: string|Object}} [options]
       * @returns {Object} the members of Kit.light over the merged levels
       * @throws when an option is unknown, a row is malformed, null names a level not in force or one the kit names,
       *   two levels share a rank, or there are more than 256
       * @example
       * const light = Kit.light.configured({ levels: {
       *   moonlight: { label: 'Moonlight', rank: 0.5, seen: 0.6 },
       *   deepDark: { label: 'Magical darkness', rank: -1, seen: 0.4 },
       * } });
       * // light.LEVELS is { deepDark: 0, dark: 1, moonlight: 2, dim: 3, bright: 4 }; a sense needs: 'deepDark' sees in it
       */
      configured: (options = {}) => lightOver(levelRowsOver(levelRows, options), tilingOver(defaultTiling, options)),
    };
  }

  Kit.light = lightOver(LEVEL_ROWS, 'square');
})();
