/**
 * Kit light: lights on a square board, how brightly each cell is lit, and what each viewer sees by that light.
 *
 * Owns:  Kit.light - the light row (LightRow) and the sense row (SenseRow) as plain data; the named light levels
 *        (LEVELS); the level of every cell from a list of lights (levels); the cells a set of viewers sees now
 *        through their senses (seen); what has ever been seen (remembered); the brightness Kit.ui.Board draws each
 *        cell at (boardLight, by the BRIGHTNESS table); the Board's pools of light for lights that are on (glows);
 *        and a few plain example senses (SENSES).
 * Does not own: lines of sight. Kit.sight.fov draws every line here, so a light and an eye are stopped by the same
 *        walls and doors, and sight stays the same from either end. Nor what blocks sight (the caller's blocksSight
 *        and edges), what a sense is in a game (a caller writes its own rows), or drawing. Squares only, as
 *        Kit.sight is.
 *
 * @layer models
 * @needs core sight
 */
(() => {
  // ---- tables ------------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} LightRow   one light, as plain data
   * @property {string} id
   * @property {number} x               column of the cell it stands on
   * @property {number} y               row of that cell
   * @property {number} bright          how many cells out it lights brightly; 0 lights nothing brightly
   * @property {number} dim             how many cells further it lights dimly
   * @property {string} [colour]        for the Board's pool of light: a CSS colour or a palette key
   * @property {boolean} [isOn]         default true
   */
  /**
   * @typedef {Object} SenseRow   one way of seeing
   * @property {string} id
   * @property {string} label
   * @property {'dark'|'dim'|'bright'} needs   the least light a cell needs to be seen this way
   * @property {number|null} [range]           how many cells out it reaches; null or absent: no limit of its own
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
   * Light levels, darkest first. A cell's level is a whole number so a mask of them is one byte a cell.
   * @type {{dark: number, dim: number, bright: number}}
   */
  const LEVELS = Object.freeze({ dark: 0, dim: 1, bright: 2 });
  /** The names of the levels, in order: LEVEL_NAMES[level] is the name of that level. */
  const LEVEL_NAMES = Object.freeze(Object.keys(LEVELS).sort((first, second) => LEVELS[first] - LEVELS[second]));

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
   * How brightly Kit.ui.Board draws a cell, 0 to 1 (0 is drawn as fog). Seen cells are told apart by their light, so
   * a viewer can tell a lit room from one they make out in the dark; what was seen before and is not now is fainter
   * than any of them, so memory never looks like sight.
   * @type {{seenBright: number, seenDim: number, seenDark: number, remembered: number, unseen: number}}
   */
  const BRIGHTNESS = Object.freeze({ seenBright: 1, seenDim: 0.7, seenDark: 0.5, remembered: 0.35, unseen: 0 });
  /** The BRIGHTNESS key for a seen cell at each level. */
  const SEEN_BRIGHTNESS_KEYS = Object.freeze(['seenDark', 'seenDim', 'seenBright']);

  /**
   * Half a cell. A light's reach, like a sight radius in Kit.sight.fov, ends at the rim of its last cell, half a cell
   * past that cell's centre, so a light of 2 lights the cell two along and the cell diagonal from it.
   */
  const HALF_CELL = 0.5;

  // ---- checks ------------------------------------------------------------------------------------------------------

  /** @param {string} where @param {string} message @returns {never} */
  function fail(where, message) {
    throw new Error('Kit.light.' + where + ': ' + message);
  }

  const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
  const hasOwn = (table, key) => typeof key === 'string' && Object.getOwnPropertyDescriptor(table, key) !== undefined;
  const isReach = (value) => Number.isFinite(value) && value >= 0;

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
   * What is wrong with a light row, if anything.
   * @param {*} light
   * @returns {string|null} the cause and the fix, or null for a good row
   */
  function problemOf(light) {
    if (!isPlainObject(light)) return 'a light is ' + (light === null ? 'null' : typeof light) + '; fix: pass { id, x, y, bright, dim }';
    if (typeof light.id !== 'string' || light.id.length === 0) return 'a light has id ' + JSON.stringify(light.id) + '; fix: give each light an id';
    if (!Number.isInteger(light.x) || !Number.isInteger(light.y)) return 'light "' + light.id + '" is at (' + light.x + ', ' + light.y + '); fix: give the cell it stands on as whole numbers';
    if (!isReach(light.bright) || !isReach(light.dim)) return 'light "' + light.id + '" has bright ' + light.bright + ' and dim ' + light.dim + '; fix: give each as cells, 0 or more';
    if (light.isOn !== undefined && typeof light.isOn !== 'boolean') return 'light "' + light.id + '" has isOn ' + JSON.stringify(light.isOn) + '; fix: true, false, or leave it out';
    if (light.colour !== undefined && typeof light.colour !== 'string') return 'light "' + light.id + '" has colour ' + JSON.stringify(light.colour) + '; fix: a CSS colour or palette key as text, or leave it out';
    return null;
  }

  /** Throw unless every light is a good row standing on the board. */
  function checkLights(lights, grid, where) {
    if (!Array.isArray(lights)) fail(where, 'needs a list of lights; fix: pass an array, empty for none');
    lights.forEach((light) => {
      const problem = problemOf(light);
      if (problem) fail(where, problem);
      if (!grid.inside(light.x, light.y)) fail(where, 'light "' + light.id + '" stands at (' + light.x + ', ' + light.y + '), off a board ' + grid.w + ' by ' + grid.h + '; fix: move it onto the board or leave it out');
    });
  }

  /** Throw unless a sense row is good. */
  function checkSense(sense, where) {
    const isRange = sense && (sense.range === undefined || sense.range === null || isReach(sense.range));
    if (!isPlainObject(sense) || !hasOwn(LEVELS, sense.needs) || !isRange) fail(where, 'a sense is ' + JSON.stringify(sense) + '; fix: give { id, label, needs: "dark"|"dim"|"bright", range?: cells or null }');
  }

  /** Throw unless every eye stands on the board with a list of good senses. */
  function checkEyes(eyes, grid, where) {
    if (!Array.isArray(eyes)) fail(where, 'needs a list of eyes; fix: pass [{ x, y, senses: [Kit.light.SENSES.eyes] }], empty for none');
    eyes.forEach((eye, index) => {
      if (!isPlainObject(eye) || !Number.isInteger(eye.x) || !Number.isInteger(eye.y) || !Array.isArray(eye.senses)) fail(where, 'eye ' + index + ' is ' + JSON.stringify(eye) + '; fix: give { x, y, senses: [...] }');
      if (!grid.inside(eye.x, eye.y)) fail(where, 'eye ' + index + ' stands at (' + eye.x + ', ' + eye.y + '), off a board ' + grid.w + ' by ' + grid.h + '; fix: leave out eyes that are not on this board');
      eye.senses.forEach((sense) => checkSense(sense, where));
    });
  }

  /** Throw unless a mask has one entry a cell. */
  function checkMask(mask, cellCount, name, where) {
    if (!mask || typeof mask.length !== 'number' || mask.length !== cellCount) fail(where, name + ' has ' + (mask ? mask.length : mask) + ' entries; fix: pass one entry a cell (' + cellCount + '), index y * w + x');
  }

  // ---- lighting ----------------------------------------------------------------------------------------------------

  /** The squared distance, in cells, out to the rim of the cell a reach ends on. */
  const squaredRim = (cells) => (cells + HALF_CELL) * (cells + HALF_CELL);

  /**
   * The square of cells within a reach of a cell, cut to the board.
   * @returns {{x0: number, y0: number, x1: number, y1: number}} inclusive
   */
  const boxAround = (grid, x, y, reach) => {
    const span = Math.floor(reach);
    return { x0: Math.max(0, x - span), y0: Math.max(0, y - span), x1: Math.min(grid.w - 1, x + span), y1: Math.min(grid.h - 1, y + span) };
  };

  /**
   * Raise each cell one light reaches to the level that light gives it.
   * @param {Object} grid
   * @param {LightRow} light
   * @param {SightOptions} sight
   * @param {Uint8Array} lit   the levels so far; raised in place (it is this file's own scratch array)
   */
  function addLight(grid, light, sight, lit) {
    const reach = light.bright + light.dim;
    if (reach <= 0) return;
    const reached = Kit.sight.fov(grid, light.x, light.y, { radius: reach, blocks: sight.blocksSight, edges: sight.edges || undefined });
    const brightRim = light.bright > 0 ? squaredRim(light.bright) : -1;
    const box = boxAround(grid, light.x, light.y, reach);
    // Hot path (every light, every time a door moves): index loops over the light's own square only.
    for (let y = box.y0; y <= box.y1; y++) {
      for (let x = box.x0; x <= box.x1; x++) {
        const index = y * grid.w + x;
        if (!reached[index]) continue;
        const offsetX = x - light.x, offsetY = y - light.y;
        const level = offsetX * offsetX + offsetY * offsetY <= brightRim ? LEVELS.bright : LEVELS.dim;
        if (level > lit[index]) lit[index] = level;
      }
    }
  }

  /**
   * The light level of every cell. A light lights only what a line from its cell reaches, so it does not pass a
   * wall or a shut door: each line is Kit.sight.fov's. A cell is bright within "bright" cells of the light, dim
   * within "bright + dim", and otherwise at the ambient level; where lights overlap the brightest wins. A cell
   * that blocks sight (a wall) is lit when it faces a light, as fov sees it.
   * @param {Object} grid                 a Kit.grid, Kit.mapMake.boardOf(map), or anything with w, h, get and inside
   * @param {LightRow[]} lights           those with isOn false give no light
   * @param {SightOptions & {ambient?: 'dark'|'dim'|'bright'}} options   ambient: the level of a cell no light reaches;
   *                                      default 'dark', 'bright' for daylight
   * @returns {Uint8Array} one level a cell (Kit.light.LEVELS), index y * grid.w + x
   * @throws when the board, a light or an option is malformed, or a light stands off the board
   * @complexity O(cells + lights x (bright + dim)^2) time without edges; with edges that block sight each lit cell
   *   also walks its line to the light, O(lights x (bright + dim)^3) at worst, and every light takes one scratch mask
   *   of O(cells). Measured on a board 128 cells a side with 20 lights reaching 8 cells: 0.9 to 2.6 ms with walls
   *   and doors (node, on a loaded machine).
   * @example
   * const board = Kit.mapMake.boardOf(map);
   * const lit = Kit.light.levels(board, map.lights, { blocksSight: (tile) => tile.blocksSight, edges: board.edges });
   */
  function levels(grid, lights, options) {
    checkGrid(grid, 'levels');
    const sight = sightOptions(options, 'levels');
    const ambient = options.ambient === undefined ? 'dark' : options.ambient;
    if (!hasOwn(LEVELS, ambient)) fail('levels', 'ambient is ' + JSON.stringify(ambient) + '; fix: use "dark", "dim" or "bright"');
    checkLights(lights, grid, 'levels');
    const lit = new Uint8Array(grid.w * grid.h).fill(LEVELS[ambient]);
    lights.filter((light) => light.isOn !== false).forEach((light) => addLight(grid, light, sight, lit));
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
   * Mark the cells one eye sees through any of its senses. The line of sight is worked out once, out to the
   * furthest of its senses, and each sense then keeps the part within its own reach: a cell within a shorter
   * reach is seen from the eye the same way however far the look goes on, as nearer cells alone cast shadows.
   * @param {Object} grid
   * @param {Eye} eye
   * @param {ArrayLike<number>} lightLevels
   * @param {SightOptions} sight
   * @param {number} mostRange        cells: the reach of a sense with no range of its own
   * @param {Uint8Array} seenNow      raised in place (this file's own scratch array)
   */
  function seeWithEye(grid, eye, lightLevels, sight, mostRange, seenNow) {
    if (eye.senses.length === 0) return;
    const reaches = eye.senses.map((sense) => reachOf(sense, mostRange));
    const edges = sight.edges || undefined;
    const inView = Kit.sight.fov(grid, eye.x, eye.y, { radius: Math.max(...reaches), blocks: sight.blocksSight, edges });
    eye.senses.forEach((sense, index) => seeWith(grid, eye, inView, { reach: reaches[index], needed: LEVELS[sense.needs] }, lightLevels, sight, seenNow));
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
   */
  function seeWith(grid, eye, inView, sense, lightLevels, sight, seenNow) {
    const bySense = new Uint8Array(grid.w * grid.h);
    const solid = markOpenCells(grid, eye, inView, sense, lightLevels, sight.blocksSight, bySense);
    // A wall is not seen by its own light, which may fall on its far face, but when the ground in front of it is.
    for (let entry = 0; entry < solid.length; entry += 2) {
      if (showsFace(grid, eye, solid[entry], solid[entry + 1], bySense, sight.edges)) bySense[solid[entry + 1] * grid.w + solid[entry]] = 1;
    }
    for (let index = 0; index < bySense.length; index++) if (bySense[index]) seenNow[index] = 1;
  }

  /**
   * Mark the open cells in view, within a sense's reach, that are lit enough for it, and list the cells in view
   * and in reach that block sight. Hot path (every eye and sense, every move): index loops over the sense's square.
   * @param {Object} grid
   * @param {Eye} eye
   * @param {Uint8Array} inView        from Kit.sight.fov
   * @param {{reach: number, needed: number}} sense
   * @param {ArrayLike<number>} lightLevels
   * @param {function(*, number, number): boolean} blocksSight
   * @param {Uint8Array} bySense       marked in place (this file's own scratch array)
   * @returns {number[]} the solid cells in view, as x, y, x, y, ...
   */
  function markOpenCells(grid, eye, inView, sense, lightLevels, blocksSight, bySense) {
    const box = boxAround(grid, eye.x, eye.y, sense.reach);
    const rim = squaredRim(sense.reach);
    const solid = [];
    for (let y = box.y0; y <= box.y1; y++) {
      for (let x = box.x0; x <= box.x1; x++) {
        const index = y * grid.w + x;
        const offsetX = x - eye.x, offsetY = y - eye.y;
        if (!inView[index] || offsetX * offsetX + offsetY * offsetY > rim) continue;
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
  function showsFace(grid, eye, x, y, bySense, edges) {
    const towardsX = Math.sign(eye.x - x), towardsY = Math.sign(eye.y - y);
    return FRONTS.some(([alongX, alongY]) => {
      const frontX = x + alongX * towardsX, frontY = y + alongY * towardsY;
      if ((frontX === x && frontY === y) || !grid.inside(frontX, frontY) || !bySense[frontY * grid.w + frontX]) return false;
      return !(edges && edges.stopsAnySight && edges.stopsSight(frontX, frontY, x, y));
    });
  }

  /**
   * The cells some eyes see now. A sense sees a cell when the cell's light is at least what the sense needs, the
   * cell is within the sense's range, and a line of sight reaches it (Kit.sight.fov). A cell that blocks sight (a
   * wall) is seen when it bounds a cell the same eye sees, on the side facing the eye.
   * @param {Object} grid                     as levels takes it
   * @param {Eye[]} eyes
   * @param {ArrayLike<number>} lightLevels   from levels(), one level a cell
   * @param {SightOptions & {mostRange?: number}} options   mostRange: cells, how far a sense with no range of its own
   *                                          reaches, so the work stays bounded on a large board; default the
   *                                          board's longer side
   * @returns {Uint8Array} 1 where at least one eye sees the cell through at least one sense, index y * grid.w + x
   * @throws when the board, an eye, a sense, the light levels or an option is malformed
   * @complexity One Kit.sight.fov an eye, out to its furthest sense: O(eyes x (R^2 + senses x (r^2 + cells))) time
   *   without edges, R the furthest reach and r each sense's; with edges that block sight O(eyes x R^3) at worst,
   *   Measured on a board 128 cells a side (node, on a loaded machine): six eyes with two senses each, among walls
   *   and doors, 2.2 to 3.5 ms; six eyes with no range on open daylit ground with thin walls, the worst case, 160
   *   to 450 ms, and 6 to 16 ms with mostRange 24. Pass mostRange on a large open board.
   *   O(cells) scratch space for each eye and sense.
   * @example
   * const now = Kit.light.seen(board, [{ x: 2, y: 3, senses: [Kit.light.SENSES.eyes] }], lit, { blocksSight, edges: board.edges });
   */
  function seen(grid, eyes, lightLevels, options) {
    checkGrid(grid, 'seen');
    const sight = sightOptions(options, 'seen');
    checkEyes(eyes, grid, 'seen');
    checkMask(lightLevels, grid.w * grid.h, 'lightLevels', 'seen');
    const mostRange = options.mostRange === undefined ? Math.max(grid.w, grid.h) : options.mostRange;
    if (!isReach(mostRange)) fail('seen', 'mostRange is ' + mostRange + '; fix: give cells, 0 or more, or leave it out');
    const seenNow = new Uint8Array(grid.w * grid.h);
    eyes.forEach((eye) => seeWithEye(grid, eye, lightLevels, sight, mostRange, seenNow));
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
   * The brightness Kit.ui.Board draws each cell at (its "light" prop): seen cells by their light, remembered cells
   * fainter, cells never seen 0, which the Board draws as fog.
   * @param {ArrayLike<number>} seenNow               from seen()
   * @param {ArrayLike<number>|null} everSeen         from remembered(); null: nothing remembered
   * @param {ArrayLike<number>} lightLevels           from levels()
   * @param {Object<string, number>} [brightness]     rows laid over BRIGHTNESS, each 0 to 1
   * @returns {Float32Array} one brightness a cell
   * @throws when the masks differ in length or a brightness is not 0 to 1
   * @complexity O(cells)
   */
  function boardLight(seenNow, everSeen, lightLevels, brightness = {}) {
    if (!seenNow || typeof seenNow.length !== 'number') fail('boardLight', 'seenNow is not a mask; fix: pass what Kit.light.seen returned');
    checkMask(lightLevels, seenNow.length, 'lightLevels', 'boardLight');
    if (everSeen !== null && everSeen !== undefined) checkMask(everSeen, seenNow.length, 'everSeen', 'boardLight');
    const table = brightnessTable(brightness);
    return Float32Array.from(seenNow, (isSeen, index) => {
      if (isSeen) return table[SEEN_BRIGHTNESS_KEYS[Math.min(lightLevels[index], LEVELS.bright)]];
      return everSeen && everSeen[index] ? table.remembered : table.unseen;
    });
  }

  /** BRIGHTNESS with a caller's rows laid over it, checked. */
  function brightnessTable(brightness) {
    if (!isPlainObject(brightness)) fail('boardLight', 'brightness is not a table; fix: pass rows such as { remembered: 0.25 }, or leave it out');
    Object.entries(brightness).forEach(([name, value]) => {
      if (!hasOwn(BRIGHTNESS, name)) fail('boardLight', 'unknown brightness "' + name + '"; fix: the rows are ' + Object.keys(BRIGHTNESS).join(', '));
      if (!Number.isFinite(value) || value < 0 || value > 1) fail('boardLight', 'brightness ' + name + ' is ' + value + '; fix: give a number from 0 to 1');
    });
    return { ...BRIGHTNESS, ...brightness };
  }

  /**
   * Rows for the Board's "glows" prop: a pool of light round each light that is on, as wide as it reaches.
   * @param {LightRow[]} lights
   * @returns {Array<{id: string, x: number, y: number, radius: number, colour?: string}>} centres in cells
   * @throws when a light is malformed
   * @complexity O(lights)
   */
  function glows(lights) {
    if (!Array.isArray(lights)) fail('glows', 'needs a list of lights; fix: pass an array, empty for none');
    lights.forEach((light) => {
      const problem = problemOf(light);
      if (problem) fail('glows', problem);
    });
    return lights.filter((light) => light.isOn !== false && light.bright + light.dim > 0).map((light) => {
      const pool = { id: light.id, x: light.x + HALF_CELL, y: light.y + HALF_CELL, radius: light.bright + light.dim };
      return light.colour === undefined ? pool : { ...pool, colour: light.colour };
    });
  }

  Kit.light = { LEVELS, LEVEL_NAMES, SENSES, BRIGHTNESS, levels, seen, remembered, boardLight, glows, problemOf };
})();
