// Kit sight: what can be seen from a cell, and how far apart cells are, on a Kit.grid. Pure: no DOM, no THREE.
//
// Owns:  Kit.edges   - thin blockers on the boundary between two cells (a wall, a window, a shut door) as plain rows,
//                      indexed so that sight and routes can both ask about them
//        Kit.sight   - field of view (fog of war) and line of sight between two cells
//        Kit.measure - grid distance rules for rulers, cheapest routes through terrain for movement previews, and
//                      the cells a walk can reach within a budget
// Does not own: what a cell is. Callers say which cells block sight, which can be walked and what they cost,
//               so the same functions serve walls, doors, smoke or deep water. An edge row says the same two
//               things about a boundary (`blocksSight`, `blocksMove`), and nothing else is read from it.
//
// @layer models
// @needs core
(() => {
  // ---- Kit.edges ---------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} Edge   a thin blocker on the boundary between two cells: a wall, a window, a curtain, a shut door
   * @property {number} x                column of a cell the edge is a side of
   * @property {number} y                row of that cell
   * @property {'north'|'east'|'south'|'west'} side  which side of that cell; north is towards row 0. The east side of
   *                                     (3, 2) and the west side of (4, 2) are the same boundary
   * @property {boolean} [blocksSight]   a line of sight does not cross it
   * @property {boolean} [blocksMove]    a piece does not step across it
   */
  /**
   * @typedef {Object} EdgeSet   edge rows indexed by the boundary they stand on, from Kit.edges()
   * @property {Edge[]} rows             one row per boundary named, each stored as the north or the west side of a cell;
   *                                     every other field a row carried is kept
   * @property {boolean} stopsAnySight   false when no row blocks sight, so a caller can skip asking
   * @property {boolean} stopsAnyStep    false when no row blocks movement
   * @property {function(number, number, string): (Edge|undefined)} at   (x, y, side) -> the row on that side of that cell
   * @property {function(number, number, number, number): boolean} stopsSight   (fromX, fromY, toX, toY) -> does an edge
   *                                     stop the straight line between the centres of those two cells?
   * @property {function(number, number, number, number): boolean} stopsStep    (fromX, fromY, toX, toY) -> does an edge
   *                                     stop a step between those two neighbouring cells (orthogonal or diagonal)?
   */

  /**
   * How each side of a cell is stored: as the north or the west side of that cell, or of the next cell along.
   * `sightBit` and `stepBit` are the bits that mark, in the stored cell's byte of the index, that the boundary
   * blocks sight or movement.
   */
  const SIDES = {
    north: { stepX: 0, stepY: 0, stored: 'north', sightBit: 1, stepBit: 4 },
    west: { stepX: 0, stepY: 0, stored: 'west', sightBit: 2, stepBit: 8 },
    south: { stepX: 0, stepY: 1, stored: 'north', sightBit: 1, stepBit: 4 },
    east: { stepX: 1, stepY: 0, stored: 'west', sightBit: 2, stepBit: 8 },
  };
  const NORTH_STOPS_SIGHT = SIDES.north.sightBit, WEST_STOPS_SIGHT = SIDES.west.sightBit;
  const STOPS_STEP_EITHER_SIDE = SIDES.north.stepBit | SIDES.west.stepBit;
  /**
   * Largest column or row an edge row may name. The index is one byte for each cell of the rectangle from (0, 0)
   * that holds every row, so that a question is an array read; this bound keeps it to 16 MB at the very most
   * (a board 4,096 cells a side, far past what a grid of cell values can hold in memory).
   */
  const EDGE_COORDINATE_MAX = 4094;

  /** @param {string} message @returns {never} */
  function failEdges(message) {
    throw new Error(`Kit.edges: ${message}`);
  }

  /**
   * Check one edge row and name its boundary the stored way.
   * @param {*} row         as the caller wrote it
   * @param {number} index  its place in the list, for the error
   * @returns {Edge} a copy, as the north or the west side of a cell
   */
  function storedEdge(row, index) {
    if (!row || typeof row !== 'object') failEdges(`row ${index} is not an edge row (got ${row === null ? 'null' : typeof row}); fix: pass { x, y, side, blocksSight, blocksMove }`);
    const isCellNumber = (value) => Number.isInteger(value) && value >= 0 && value <= EDGE_COORDINATE_MAX;
    if (!isCellNumber(row.x) || !isCellNumber(row.y)) failEdges(`row ${index} is at (${row.x}, ${row.y}); fix: give the column and row of a cell as whole numbers from 0 to ${EDGE_COORDINATE_MAX}`);
    const side = Object.prototype.hasOwnProperty.call(SIDES, row.side) ? SIDES[row.side] : failEdges(`row ${index} has side "${row.side}"; fix: use "north", "east", "south" or "west"`);
    return { ...row, x: row.x + side.stepX, y: row.y + side.stepY, side: side.stored };
  }

  /**
   * Index edge rows by the boundary they stand on, so sight and routes can ask about them in constant time each.
   * The rows are plain data: a wall is `{ x, y, side, blocksSight: true, blocksMove: true }`, a window blocks only
   * movement, a curtain only sight, and a door is a row whose two flags its owner turns off while it stands open.
   * The same boundary named twice (from either side) keeps the later row. The rim of a board is a boundary like
   * any other: the north side of a cell in row 0, or the east side of a cell in the last column.
   *
   * Two rules decide what an edge stops, and both read the same from either end, so sight stays symmetric:
   * a line or a step that crosses a boundary is stopped by the edge on it; one that passes exactly through a grid
   * corner is judged by the (up to four) edges that end on that corner. A line of sight through a corner is
   * stopped only when edges lie on both sides of the line there (a straight wall's joint, or the corner of a
   * room), so it passes the free end of a wall; a diagonal step is stopped by any edge touching the corner, so no
   * piece squeezes past a wall end, as Kit.measure.route never cuts the corner of a solid cell.
   * @param {Edge[]} rows
   * @returns {EdgeSet}
   * @throws when `rows` is not a list, or a row names no cell or no side
   * @example
   * const walls = Kit.edges([{ x: 3, y: 2, side: 'east', blocksSight: true, blocksMove: true }]);
   * Kit.sight.fov(grid, 1, 2, { radius: 8, blocks, edges: walls });
   * Kit.measure.route(grid, from, to, { passable, edges: walls });
   * @complexity O(rows + columns x rows of the rectangle from (0, 0) that holds them) time and space to index, one
   *   byte a cell. `at` and `stopsStep` are O(1); `stopsSight` reads one boundary for each grid line the line
   *   crosses, O(columns apart + rows apart), and returns at once when no row blocks sight.
   */
  Kit.edges = (rows) => {
    if (!Array.isArray(rows)) failEdges(`needs a list of edge rows (got ${rows === null ? 'null' : typeof rows}); fix: pass an array, empty for a board with no edges`);
    const boundaryName = (x, y, side) => `${x},${y},${side}`;
    const byBoundary = new Map(rows.map((row, index) => storedEdge(row, index)).map((stored) => [boundaryName(stored.x, stored.y, stored.side), stored]));
    const stored = [...byBoundary.values()];
    const columns = stored.reduce((most, row) => Math.max(most, row.x + 1), 0), rowCount = stored.reduce((most, row) => Math.max(most, row.y + 1), 0);
    // One byte per cell: which of its north and west sides block sight, and which block a step.
    const blockers = new Uint8Array(columns * rowCount);
    stored.forEach((row) => {
      blockers[row.y * columns + row.x] |= (row.blocksSight === true ? SIDES[row.side].sightBit : 0) | (row.blocksMove === true ? SIDES[row.side].stepBit : 0);
    });
    const stopsAnySight = stored.some((row) => row.blocksSight === true), stopsAnyStep = stored.some((row) => row.blocksMove === true);
    /** The blocker bits of the north and west sides of a cell; nothing stands beyond the rows given. */
    const blockersAt = (x, y) => (x >= 0 && y >= 0 && x < columns && y < rowCount ? blockers[y * columns + x] : 0);

    /**
     * Is a line of sight stopped where it passes exactly through the grid corner at the top left of cell
     * (cornerX, cornerY)? Four boundaries end there. A line through the corner has two of them on each side of it:
     * which two depends only on whether the line falls to the right (down the rows as the columns rise) or climbs.
     * It is stopped when both sides hold a blocker.
     */
    const isLineStoppedAtCorner = (cornerX, cornerY, fallsToTheRight) => {
      const here = blockersAt(cornerX, cornerY);
      const down = (here & WEST_STOPS_SIGHT) !== 0, right = (here & NORTH_STOPS_SIGHT) !== 0;
      const up = (blockersAt(cornerX, cornerY - 1) & WEST_STOPS_SIGHT) !== 0, left = (blockersAt(cornerX - 1, cornerY) & NORTH_STOPS_SIGHT) !== 0;
      return fallsToTheRight ? (up || right) && (down || left) : (up || left) && (down || right);
    };

    /**
     * Does the line between two cell centres meet a sight blocker where it crosses the grid lines of one direction?
     * From start to end the line crosses `spanAcross` grid lines (the lines between columns, say) while it moves
     * `spanAlong` the other way (down the rows). Centres sit at half cells, so every length is doubled and the
     * arithmetic stays in whole numbers: nothing is rounded, which is what makes a line stopped identically from
     * either end. Hot path (once per lit cell per eye): index loop, no allocation, and plain comparisons where a
     * Math call would read better, because the walk is a few nanoseconds a grid line and a call would double it.
     * @param {number} fromAcross       the start cell's coordinate across the grid lines (its column, for column lines)
     * @param {number} fromAlong        its coordinate along them (its row)
     * @param {number} spanAcross       cells from start to end across the lines; may be negative
     * @param {number} spanAlong        cells from start to end along the lines; may be negative
     * @param {boolean} areColumnLines  true when the lines crossed are those between columns
     * @returns {boolean}
     */
    const meetsBlockerAcross = (fromAcross, fromAlong, spanAcross, spanAlong, areColumnLines) => {
      const direction = spanAcross < 0 ? -1 : 1, denominator = 2 * direction * spanAcross;
      const toAcross = fromAcross + spanAcross;
      const firstLine = (fromAcross < toAcross ? fromAcross : toAcross) + 1, lastLine = fromAcross < toAcross ? toAcross : fromAcross;
      for (let line = firstLine; line <= lastLine; line++) {
        // Where the line of sight meets this grid line, measured along it: numerator / denominator cells.
        const numerator = direction * (spanAcross * (2 * fromAlong + 1) + (2 * line - 2 * fromAcross - 1) * spanAlong);
        const remainder = numerator % denominator;
        const isOnCorner = remainder === 0;
        // The cell the meeting point lies in: the quotient rounded down, which for a negative remainder is one below the truncated one.
        const cell = (numerator - remainder) / denominator - (remainder < 0 ? 1 : 0);
        if (!isOnCorner && (areColumnLines ? blockersAt(line, cell) & WEST_STOPS_SIGHT : blockersAt(cell, line) & NORTH_STOPS_SIGHT)) return true;
        // Both directions' grid lines pass through a corner, so it is judged once, with the column lines.
        if (isOnCorner && areColumnLines && isLineStoppedAtCorner(line, cell, spanAcross * spanAlong > 0)) return true;
      }
      return false;
    };

    return {
      rows: stored,
      stopsAnySight,
      stopsAnyStep,
      /**
       * The row standing on one side of one cell, whichever side of the boundary named it.
       * @param {number} x     column of the cell
       * @param {number} y     row of the cell
       * @param {string} side  'north', 'east', 'south' or 'west'
       * @returns {Edge|undefined} the stored row; undefined when nothing stands there, or `side` is no side
       */
      at(x, y, side) {
        const named = Object.prototype.hasOwnProperty.call(SIDES, side) ? SIDES[side] : null;
        return named ? byBoundary.get(boundaryName(x + named.stepX, y + named.stepY, named.stored)) : undefined;
      },
      /**
       * Does an edge stop the straight line between the centres of two cells? The same answer from either end.
       * @param {number} fromX  column of one cell
       * @param {number} fromY  its row
       * @param {number} toX    column of the other
       * @param {number} toY    its row
       * @returns {boolean}
       * @complexity O(columns apart + rows apart) time, O(1) space; O(1) when no row blocks sight.
       */
      stopsSight(fromX, fromY, toX, toY) {
        if (!stopsAnySight) return false;
        const spanX = toX - fromX, spanY = toY - fromY;
        return meetsBlockerAcross(fromX, fromY, spanX, spanY, true) || meetsBlockerAcross(fromY, fromX, spanY, spanX, false);
      },
      /**
       * Does an edge stop a step between two neighbouring cells? A diagonal step is stopped by any blocker that
       * ends on the corner it passes through.
       * @param {number} fromX  column of the cell stepped from
       * @param {number} fromY  its row
       * @param {number} toX    column of the neighbour stepped to (orthogonal or diagonal)
       * @param {number} toY    its row
       * @returns {boolean}
       */
      stopsStep(fromX, fromY, toX, toY) {
        if (!stopsAnyStep) return false;
        // The boundary between two neighbours, and the corner between two diagonal ones, belong to the cell further along each axis.
        const cornerX = fromX > toX ? fromX : toX, cornerY = fromY > toY ? fromY : toY;
        const isAcrossColumns = fromX !== toX, isAcrossRows = fromY !== toY;
        // A diagonal step passes through a grid corner: any blocker ending on that corner stops it.
        if (isAcrossColumns && isAcrossRows) {
          const touching = (blockersAt(cornerX, cornerY) & STOPS_STEP_EITHER_SIDE) | (blockersAt(cornerX, cornerY - 1) & SIDES.west.stepBit) | (blockersAt(cornerX - 1, cornerY) & SIDES.north.stepBit);
          return touching !== 0;
        }
        if (isAcrossColumns) return (blockersAt(cornerX, fromY) & SIDES.west.stepBit) !== 0;
        return isAcrossRows && (blockersAt(fromX, cornerY) & SIDES.north.stepBit) !== 0;
      },
    };
  };

  // ---- Kit.sight ---------------------------------------------------------------------------------------------------

  /**
   * @callback CellTest
   * @param {*} value   what the grid holds at the cell
   * @param {number} x  column
   * @param {number} y  row
   * @returns {boolean}
   */

  /**
   * The four quarter-planes around an origin. Each maps (depth, column), "depth steps away, column steps sideways",
   * to grid offsets, so one scanning routine covers every direction.
   */
  const QUADRANTS = [
    (depth, column) => [column, -depth], // north
    (depth, column) => [column, depth], // south
    (depth, column) => [depth, column], // east
    (depth, column) => [-depth, column], // west
  ];

  /** Half a cell: a sight radius reaches the centre of the last cell, so its rim is half a cell further out. */
  const HALF_CELL = 0.5;

  // A row of cells spans columns depth * startSlope .. depth * endSlope. A cell exactly on the boundary belongs to the row:
  // rounding half up at the start and half down at the end includes it on both sides.
  const firstColumn = (depth, startSlope) => Math.floor(depth * startSlope + HALF_CELL);
  const lastColumn = (depth, endSlope) => Math.ceil(depth * endSlope - HALF_CELL);
  /** Slope of the line from the origin to the near-side corner of a cell: where a shadow edge starts or ends. */
  const edgeSlope = (depth, column) => (2 * column - 1) / (2 * depth);

  /**
   * Scan one quadrant with symmetric shadowcasting (after Albert Ford): rows are visited outwards, each row is narrowed
   * by the shadows of the opaque cells before it. Floor cells are lit only when their centre is inside the lit span,
   * which makes sight symmetric: if A sees B then B sees A.
   *
   * Hot path (runs for every token on every move), so it uses index loops and an explicit stack instead of recursion.
   * @param {function(number, number): boolean} isOpaque  (depth, column) -> blocks sight; out of bounds counts as opaque
   * @param {function(number, number): void} light        (depth, column) -> mark visible
   * @param {number} radius                               deepest row to scan
   */
  function scanQuadrant(isOpaque, light, radius) {
    const pendingRows = [{ depth: 1, startSlope: -1, endSlope: 1 }];
    while (pendingRows.length) {
      const row = pendingRows.pop();
      if (row.depth > radius) continue;
      let { startSlope } = row;
      let wasOpaque = null; // null until the first cell of the row has been seen
      const last = lastColumn(row.depth, row.endSlope);
      for (let column = firstColumn(row.depth, startSlope); column <= last; column++) {
        const opaque = isOpaque(row.depth, column);
        const isCentreLit = column >= row.depth * startSlope && column <= row.depth * row.endSlope;
        if (opaque || isCentreLit) light(row.depth, column);
        // Leaving a wall: the lit span restarts at this cell's near corner.
        if (wasOpaque === true && !opaque) startSlope = edgeSlope(row.depth, column);
        // Entering a wall: everything lit so far continues into the next row, ending at this cell's near corner.
        if (wasOpaque === false && opaque) pendingRows.push({ depth: row.depth + 1, startSlope, endSlope: edgeSlope(row.depth, column) });
        wasOpaque = opaque;
      }
      if (wasOpaque === false) pendingRows.push({ depth: row.depth + 1, startSlope, endSlope: row.endSlope });
    }
  }

  /**
   * Light the cells an eye on the board sees when only cells block sight: the shadowcast itself.
   * @param {Object} grid       a Kit.grid
   * @param {number} originX    column of the eye, on the board
   * @param {number} originY    row of the eye
   * @param {number} radius     how far the eye sees, in cells
   * @param {CellTest} blocks   true for cells that stop sight
   * @param {Uint8Array} mask   the mask to light
   * @returns {Uint8Array} `mask`
   */
  function lightCells(grid, originX, originY, radius, blocks, mask) {
    mask[originY * grid.w + originX] = 1;
    const reachSquared = (radius + HALF_CELL) * (radius + HALF_CELL);
    QUADRANTS.forEach((toOffset) => {
      const cellAt = (depth, column) => {
        const [offsetX, offsetY] = toOffset(depth, column);
        return [originX + offsetX, originY + offsetY];
      };
      const isOpaque = (depth, column) => {
        const [x, y] = cellAt(depth, column);
        return !grid.inside(x, y) || blocks(grid.get(x, y), x, y);
      };
      const light = (depth, column) => {
        const [x, y] = cellAt(depth, column);
        if (grid.inside(x, y) && depth * depth + column * column <= reachSquared) mask[y * grid.w + x] = 1;
      };
      scanQuadrant(isOpaque, light, radius);
    });
    return mask;
  }

  /**
   * Light the cells an eye on the board sees when edges block sight too. Edges only ever hide, so the shadowcast
   * over cells gives every candidate, and each is then held to the edges:
   *   an open cell is seen when no edge stops the straight line from the eye's centre to its own, which is the same
   *     test from either end, so two open cells still see each other or neither does;
   *   a solid cell is seen that way too, or when the open cell in front of it (one step nearer the eye along a row
   *     or a column, with no edge between the two) is seen, so lit ground never ends in darkness where rock stands.
   * Hot path (every eye, on every move): index loops.
   * @param {Object} grid       a Kit.grid
   * @param {number} originX    column of the eye, on the board
   * @param {number} originY    row of the eye
   * @param {number} radius     how far the eye sees, in cells
   * @param {CellTest} blocks   true for cells that stop sight
   * @param {EdgeSet} edges     from Kit.edges(), with at least one row that blocks sight
   * @param {Uint8Array} mask   the mask to light
   * @returns {Uint8Array} `mask`
   */
  function lightCellsPastEdges(grid, originX, originY, radius, blocks, edges, mask) {
    const candidates = lightCells(grid, originX, originY, radius, blocks, new Uint8Array(grid.w * grid.h));
    // The shadowcast reaches whole rows only, so nothing is lit further than this from the eye along either axis.
    const reach = Math.floor(radius);
    const firstX = Math.max(0, originX - reach), lastX = Math.min(grid.w - 1, originX + reach);
    const firstY = Math.max(0, originY - reach), lastY = Math.min(grid.h - 1, originY + reach);
    const isSolid = (x, y) => blocks(grid.get(x, y), x, y);
    const solidCandidates = [];
    // Open cells first. A hidden one is struck from the candidates, which then say which open cells this eye sees.
    for (let y = firstY; y <= lastY; y++) {
      for (let x = firstX; x <= lastX; x++) {
        const index = y * grid.w + x;
        if (!candidates[index]) continue;
        if (isSolid(x, y)) solidCandidates.push(x, y);
        else if (edges.stopsSight(originX, originY, x, y)) candidates[index] = 0;
        else mask[index] = 1;
      }
    }
    const isSeenOpenCell = (x, y) => grid.inside(x, y) && candidates[y * grid.w + x] === 1 && !isSolid(x, y);
    const showsFaceTo = (x, y, frontX, frontY) => isSeenOpenCell(frontX, frontY) && !edges.stopsSight(frontX, frontY, x, y);
    for (let entry = 0; entry < solidCandidates.length; entry += 2) {
      const x = solidCandidates[entry], y = solidCandidates[entry + 1];
      const towardsEyeX = Math.sign(originX - x), towardsEyeY = Math.sign(originY - y);
      const isCentreSeen = !edges.stopsSight(originX, originY, x, y);
      const isFaceSeen = (towardsEyeX !== 0 && showsFaceTo(x, y, x + towardsEyeX, y)) || (towardsEyeY !== 0 && showsFaceTo(x, y, x, y + towardsEyeY));
      if (isCentreSeen || isFaceSeen) mask[y * grid.w + x] = 1;
    }
    return mask;
  }

  /**
   * Cells visible from one cell. Opaque cells are visible themselves (you see the wall, not past it). Edges, when
   * given, hide what lies behind them and nothing else: with none (or none that block sight) the result is the
   * same cells at the same cost.
   * @complexity Without edges, O(radius^2) time (each cell inside the radius is visited at most once per quadrant,
   *   independent of the board's size) and O(board cells) space for the mask, or none when `into` is passed. A radius
   *   of 8 is about 200 cell visits, so recomputing for every token on every move is far inside a frame. With edges
   *   that block sight, each lit cell also walks its line to the eye: O(radius^3) time worst case, and one scratch
   *   mask of O(board cells) per call.
   * @param {Object} grid                     a Kit.grid
   * @param {number} originX                  column of the eye
   * @param {number} originY                  row of the eye
   * @param {Object} options
   * @param {number} options.radius           how far the eye sees, in cells
   * @param {CellTest} options.blocks         true for cells that stop sight
   * @param {Uint8Array} [options.into]       an existing mask to add to, so several eyes share one mask
   * @param {EdgeSet} [options.edges]         from Kit.edges(): thin walls and shut doors on cell boundaries
   * @returns {Uint8Array} mask of grid.w * grid.h entries, 1 = visible; index = y * grid.w + x
   * @example
   * const mask = Kit.sight.fov(grid, 3, 4, { radius: 8, blocks: (cell) => cell === '#' });
   * if (mask[y * grid.w + x]) drawLit(x, y);
   */
  function fov(grid, originX, originY, { radius, blocks, into, edges }) {
    const mask = into || new Uint8Array(grid.w * grid.h);
    if (!grid.inside(originX, originY)) return mask;
    const hasEdgesInTheWay = !!edges && edges.stopsAnySight;
    return hasEdgesInTheWay ? lightCellsPastEdges(grid, originX, originY, radius, blocks, edges, mask) : lightCells(grid, originX, originY, radius, blocks, mask);
  }

  /**
   * The cells a straight line passes through, from one cell centre to another (Bresenham), both ends included.
   * @complexity O(longer axis of the offset) time and space.
   * @param {{x: number, y: number}} from
   * @param {{x: number, y: number}} to
   * @returns {Array<{x: number, y: number}>}
   */
  function cellsBetween(from, to) {
    const stepX = Math.sign(to.x - from.x), stepY = Math.sign(to.y - from.y);
    const spanX = Math.abs(to.x - from.x), spanY = Math.abs(to.y - from.y);
    const cells = [];
    // `error` tracks how far the drawn cells have drifted from the true line; it decides whether to step in x, y or both.
    for (let x = from.x, y = from.y, error = spanX - spanY; ; ) {
      cells.push({ x, y });
      if (x === to.x && y === to.y) return cells;
      const doubled = 2 * error;
      if (doubled > -spanY) (error -= spanY), (x += stepX);
      if (doubled < spanX) (error += spanX), (y += stepY);
    }
  }

  /**
   * Is there a clear straight line between two cells? The end cells themselves never block (a token standing in a
   * doorway can be seen), only the cells strictly between them, and any edge the line between the two centres crosses.
   * @param {Object} grid  a Kit.grid
   * @param {{x: number, y: number}} from
   * @param {{x: number, y: number}} to
   * @param {CellTest} blocks
   * @param {EdgeSet} [edges]  from Kit.edges(): thin walls and shut doors on cell boundaries
   * @returns {boolean}
   * @complexity O(cells on the line) time and space.
   */
  const los = (grid, from, to, blocks, edges) =>
    cellsBetween(from, to).slice(1, -1).every((cell) => !blocks(grid.get(cell.x, cell.y), cell.x, cell.y)) && !(edges && edges.stopsSight(from.x, from.y, to.x, to.y));

  Kit.sight = { fov, los, cellsBetween };

  // ---- Kit.measure -------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} DistanceRule
   * @property {string} label                                   shown in a settings list
   * @property {function(number, number): number} between       distance in cells for a straight run of `straight` orthogonal
   *                                                            and `diagonal` diagonal steps
   */

  /**
   * How many cells a move counts as, by rule id. Each takes the number of orthogonal and diagonal steps of the move.
   * @type {Object<string, DistanceRule>}
   */
  const RULES = {
    /** Every second diagonal costs two cells: 5 ft, 10 ft, 5 ft... on a 5 ft grid. */
    alternating: { label: 'Diagonals 5-10-5', between: (straight, diagonal) => straight + diagonal + Math.floor(diagonal / 2) },
    /** Every diagonal costs one cell. */
    equal: { label: 'Diagonals count as one', between: (straight, diagonal) => straight + diagonal },
    /** Diagonals are two orthogonal steps. */
    manhattan: { label: 'No diagonals', between: (straight, diagonal) => straight + 2 * diagonal },
    /** True straight-line distance. */
    euclidean: { label: 'Straight line', between: (straight, diagonal) => Math.hypot(straight + diagonal, diagonal) },
  };

  const ruleOf = (ruleId) => RULES[ruleId] || fail(`unknown distance rule "${ruleId}" (known: ${Object.keys(RULES).join(', ')})`);
  /** @param {string} message @returns {never} */
  function fail(message) {
    throw new Error(`Kit.measure: ${message}`);
  }

  /**
   * Split a cell offset into the diagonal steps and the remaining orthogonal steps of the shortest king-move path.
   * @returns {{straight: number, diagonal: number}}
   */
  const splitSteps = (deltaX, deltaY) => {
    const longer = Math.max(Math.abs(deltaX), Math.abs(deltaY)), shorter = Math.min(Math.abs(deltaX), Math.abs(deltaY));
    return { straight: longer - shorter, diagonal: shorter };
  };

  /**
   * Distance in cells between two cells under a rule (a ruler from A to B).
   * @param {{x: number, y: number}} from
   * @param {{x: number, y: number}} to
   * @param {string} [ruleId='alternating']  a key of Kit.measure.RULES
   * @returns {number} cells (may be fractional for 'euclidean')
   * @example Kit.measure.between({ x: 0, y: 0 }, { x: 3, y: 4 }, 'alternating') // 5: three diagonals (4 cells) and one straight
   */
  function between(from, to, ruleId = 'alternating') {
    const { straight, diagonal } = splitSteps(to.x - from.x, to.y - from.y);
    return ruleOf(ruleId).between(straight, diagonal);
  }

  /**
   * Distance in cells along a path of adjacent cells (a walked route), under a rule. Diagonals are counted over the
   * whole path, so under 'alternating' the 5-10-5 rhythm carries across corners. `costOf` multiplies the step into a
   * cell (2 for difficult terrain).
   * @param {Array<{x: number, y: number}>} cells          each next to the one before
   * @param {string} [ruleId='alternating']
   * @param {function(number, number): number} [costOf]    (x, y) -> multiplier for entering that cell; default 1
   * @returns {number} cells
   * @complexity O(path length) time, O(1) space.
   */
  function along(cells, ruleId = 'alternating', costOf = () => 1) {
    const rule = ruleOf(ruleId);
    const walked = cells.slice(1).reduce(
      (tally, cell, index) => {
        const isDiagonal = cell.x !== cells[index].x && cell.y !== cells[index].y;
        const straight = tally.straight + (isDiagonal ? 0 : 1), diagonal = tally.diagonal + (isDiagonal ? 1 : 0);
        // The cost of this one step is how much the rule's running total grew by taking it.
        const stepLength = rule.between(straight, diagonal) - rule.between(tally.straight, tally.diagonal);
        return { straight, diagonal, total: tally.total + stepLength * costOf(cell.x, cell.y) };
      },
      { straight: 0, diagonal: 0, total: 0 }
    );
    return walked.total;
  }

  /**
   * Text for a distance: cells converted to table units.
   * @param {number} cells
   * @param {{unitsPerCell?: number, unitName?: string}} [scale]  defaults to 5 ft per cell
   * @returns {string}
   * @example Kit.measure.label(7) // "35 ft"
   */
  const label = (cells, { unitsPerCell = 5, unitName = 'ft' } = {}) => `${Math.round(cells * unitsPerCell)} ${unitName}`;

  /** Diagonal steps after which every rule's count repeats: 5-10-5 alternates every second diagonal, the others never vary. */
  const DIAGONAL_RHYTHM_STEPS = 2;
  /**
   * What a route search charges for one diagonal step under a rule, in cells: the rule's own count averaged over
   * its rhythm. That is 1 for 'equal', 2 for 'manhattan', the square root of 2 for 'euclidean', and 1.5 for
   * 'alternating', whose single steps cost 1 and 2 in turn: the search needs one price per step, and the average
   * is within half a cell of the 5-10-5 count of any route (measure the route with `along` for the exact count).
   * @param {DistanceRule} rule
   * @returns {number} cells
   */
  const diagonalStepOf = (rule) => rule.between(0, DIAGONAL_RHYTHM_STEPS) / DIAGONAL_RHYTHM_STEPS;

  /**
   * A minimal binary min-heap of { priority, value } for the route search.
   * @returns {{push: function(number, *): void, pop: function(): *, size: function(): number}}
   */
  function minHeap() {
    const items = [];
    const swap = (first, second) => ([items[first], items[second]] = [items[second], items[first]]);
    return {
      size: () => items.length,
      push(priority, value) {
        items.push({ priority, value });
        // Sift the new item up until its parent is no larger.
        for (let index = items.length - 1; index > 0; ) {
          const parent = (index - 1) >> 1;
          if (items[parent].priority <= items[index].priority) break;
          swap(parent, index);
          index = parent;
        }
      },
      pop() {
        const top = items[0], last = items.pop();
        if (!items.length) return top.value;
        items[0] = last;
        // Sift the moved item down, always towards the smaller child.
        for (let index = 0; ; ) {
          const left = 2 * index + 1, right = left + 1;
          let smallest = index;
          if (left < items.length && items[left].priority < items[smallest].priority) smallest = left;
          if (right < items.length && items[right].priority < items[smallest].priority) smallest = right;
          if (smallest === index) break;
          swap(smallest, index);
          index = smallest;
        }
        return top.value;
      },
    };
  }

  /**
   * The walk `route` and `reach` both make: outwards from a cell, cheapest first (Dijkstra over eight directions),
   * until a destination is taken off the frontier or nothing cheaper than `maxCost` is left. A diagonal step is
   * refused when either cell beside it is impassable, so a walk never cuts through wall corners; with edges, a step
   * is also refused across one that blocks movement, and a diagonal step past the end of one. An orthogonal step
   * costs one cell and a diagonal step what the distance rule counts for it (see `diagonalStepOf`), each multiplied
   * by `costOf` the cell entered.
   * @param {Object} grid                     a Kit.grid
   * @param {{x: number, y: number}} from
   * @param {{passable: CellTest, costOf?: CellTest, maxCost?: number, rule?: string, edges?: EdgeSet}} options  as `route` documents them
   * @param {{x: number, y: number}|null} [to]  stop when this cell is reached; null: walk everywhere the cost allows
   * @returns {{bestCost: Map<number, number>, cameFrom: Map<number, number>, isFound: boolean}} by cell index
   *   (y * grid.w + x): the cheapest cost found to each cell reached and the cell each was stepped to from
   * @complexity O(n log n) time and O(n) space, n = cells cheaper to reach than the destination or than `maxCost`
   */
  function spread(grid, from, { passable, costOf = () => 1, maxCost = Infinity, rule = 'alternating', edges }, to = null) {
    const diagonalStep = diagonalStepOf(ruleOf(rule));
    const hasEdgesInTheWay = !!edges && edges.stopsAnyStep;
    const indexOf = (x, y) => y * grid.w + x;
    const canEnter = (x, y) => grid.inside(x, y) && passable(grid.get(x, y), x, y);
    const bestCost = new Map([[indexOf(from.x, from.y), 0]]);
    const cameFrom = new Map();
    const frontier = minHeap();
    frontier.push(0, from);
    while (frontier.size()) {
      const cell = frontier.pop();
      const cellCost = bestCost.get(indexOf(cell.x, cell.y));
      if (to && cell.x === to.x && cell.y === to.y) return { bestCost, cameFrom, isFound: true };
      for (const [stepX, stepY] of grid.DIRS8) {
        const x = cell.x + stepX, y = cell.y + stepY;
        const isDiagonal = stepX !== 0 && stepY !== 0;
        if (!canEnter(x, y) || (isDiagonal && !(canEnter(cell.x + stepX, cell.y) && canEnter(cell.x, cell.y + stepY)))) continue;
        if (hasEdgesInTheWay && edges.stopsStep(cell.x, cell.y, x, y)) continue;
        const cost = cellCost + (isDiagonal ? diagonalStep : 1) * costOf(grid.get(x, y), x, y);
        if (cost > maxCost || cost >= (bestCost.has(indexOf(x, y)) ? bestCost.get(indexOf(x, y)) : Infinity)) continue;
        bestCost.set(indexOf(x, y), cost);
        cameFrom.set(indexOf(x, y), indexOf(cell.x, cell.y));
        frontier.push(cost, { x, y });
      }
    }
    return { bestCost, cameFrom, isFound: false };
  }

  /**
   * Cheapest walk between two cells (Dijkstra over eight directions). A diagonal step is refused when either cell
   * beside it is impassable, so routes never cut through wall corners; with edges, a step is also refused across
   * one that blocks movement, and a diagonal step past the end of one. An orthogonal step costs one cell and a
   * diagonal step what the distance rule counts for it (see `rule`), each multiplied by `costOf` the cell entered.
   * @complexity O(n log n) time and O(n) space, n = cells cheaper to reach than the destination (at most the board,
   *   or the disc that `maxCost` allows). A path preview on a 40 x 40 board is a few thousand heap operations; on a
   *   larger board pass `maxCost`, which bounds the search whatever the board's size. Edges add one constant-time
   *   question per step looked at, and nothing when there are none.
   * @param {Object} grid                     a Kit.grid
   * @param {{x: number, y: number}} from
   * @param {{x: number, y: number}} to
   * @param {Object} options
   * @param {CellTest} options.passable       true for cells that can be entered
   * @param {CellTest} [options.costOf]       multiplier for entering a cell (2 for difficult terrain); default 1
   * @param {number} [options.maxCost]        give up beyond this search cost, in cells of the rule in use (keeps previews cheap on big maps)
   * @param {string} [options.rule='alternating']  a key of Kit.measure.RULES: what a diagonal step costs. 'equal' 1,
   *                                          'manhattan' 2, 'euclidean' 1.41, and 'alternating' 1.5, the average of 5-10-5
   * @param {EdgeSet} [options.edges]         from Kit.edges(): thin walls and shut doors on cell boundaries
   * @returns {Array<{x: number, y: number}>|null} cells from `from` to `to` inclusive, or null when there is no way
   * @throws when `rule` is not a key of Kit.measure.RULES
   * @example
   * Kit.measure.route(grid, from, to, { passable: (cell) => cell !== '#', rule: 'equal', edges: Kit.edges(walls), maxCost: 12 });
   */
  function route(grid, from, to, options) {
    // An unknown rule is refused before anything else, whatever the destination.
    ruleOf(options.rule === undefined ? 'alternating' : options.rule);
    if (!(grid.inside(to.x, to.y) && options.passable(grid.get(to.x, to.y), to.x, to.y))) return null;
    const { cameFrom, isFound } = spread(grid, from, options, to);
    if (!isFound) return null;
    const cells = [];
    for (let index = to.y * grid.w + to.x; index !== undefined; index = cameFrom.get(index)) cells.unshift({ x: index % grid.w, y: Math.floor(index / grid.w) });
    return cells;
  }

  /**
   * Every cell a walk from `from` can end on within a budget, each with what the cheapest walk to it costs: the
   * cells a piece may move to this turn. The same walk as `route` (same steps refused, same price a step), so a
   * cell is listed exactly when `route` finds a way to it with `maxCost` set to the budget.
   * @param {Object} grid                     a Kit.grid
   * @param {{x: number, y: number}} from     where the walk starts; not listed
   * @param {Object} options
   * @param {CellTest} options.passable       true for cells that can be entered
   * @param {number} options.budget           how far the walk may go, in cells of the rule in use
   * @param {CellTest} [options.costOf]       multiplier for entering a cell (2 for difficult terrain); default 1
   * @param {string} [options.rule='alternating']  a key of Kit.measure.RULES: what a diagonal step costs, as for `route`
   * @param {EdgeSet} [options.edges]         from Kit.edges(): thin walls and shut doors on cell boundaries
   * @returns {Array<{x: number, y: number, cost: number}>} nearest first; `cost` in cells of the rule ('alternating'
   *   counts a diagonal as 1.5, so round a cost down for the 5-10-5 count of that walk)
   * @throws when `rule` is not a key of Kit.measure.RULES
   * @complexity O(n log n) time and O(n) space, n = cells within the budget, whatever the board's size: a turn's
   *   walk of 6 cells on open ground is about 110 cells and a few hundred heap operations
   * @example
   * Kit.measure.reach(grid, { x: 4, y: 4 }, { passable: (cell) => cell !== '#', budget: 6, rule: 'equal' });
   */
  function reach(grid, from, { passable, budget, costOf, rule, edges }) {
    const { bestCost } = spread(grid, from, { passable, costOf, maxCost: budget, rule, edges });
    const start = from.y * grid.w + from.x;
    return [...bestCost]
      .filter(([index]) => index !== start)
      .map(([index, cost]) => ({ x: index % grid.w, y: Math.floor(index / grid.w), cost }))
      .sort((first, second) => first.cost - second.cost || first.y - second.y || first.x - second.x);
  }

  /**
   * @typedef {Object} AreaShape
   * @property {string} label
   * @property {function(number, number, number, DistanceRule): boolean} covers  (offsetX, offsetY, radius in cells, rule) -> inside?
   */
  /**
   * Area templates by id: which cells around a centre an effect of a given radius covers. Add a row to add a shape.
   * @type {Object<string, AreaShape>}
   */
  const AREAS = {
    /** Every cell within `radius` of the centre, measured with the table's distance rule. */
    circle: { label: 'Burst', covers: (offsetX, offsetY, radius, rule) => rule.between(splitSteps(offsetX, offsetY).straight, splitSteps(offsetX, offsetY).diagonal) <= radius },
    /** A square block of cells: `radius` cells out from the centre along each axis. */
    square: { label: 'Block', covers: (offsetX, offsetY, radius) => Math.max(Math.abs(offsetX), Math.abs(offsetY)) <= radius },
  };

  /**
   * The cells an area template covers. Cells are not clipped to any board; filter with grid.inside if needed.
   * @param {string} shapeId                 a key of Kit.measure.AREAS
   * @param {{x: number, y: number}} centre  cell the area is centred on
   * @param {number} radius                  in cells
   * @param {string} [ruleId='alternating']  distance rule used by shapes that measure
   * @returns {Array<{x: number, y: number}>}
   * @complexity O(radius^2) time and space.
   * @example Kit.measure.area('circle', { x: 5, y: 5 }, 2).length // 21 under 5-10-5
   */
  function area(shapeId, centre, radius, ruleId = 'alternating') {
    const shape = AREAS[shapeId] || fail(`unknown area shape "${shapeId}" (known: ${Object.keys(AREAS).join(', ')})`);
    const rule = ruleOf(ruleId), reach = Math.max(0, Math.floor(radius));
    const offsets = Array.from({ length: 2 * reach + 1 }, (unused, index) => index - reach);
    return offsets.flatMap((offsetY) => offsets.filter((offsetX) => shape.covers(offsetX, offsetY, radius, rule)).map((offsetX) => ({ x: centre.x + offsetX, y: centre.y + offsetY })));
  }

  Kit.measure = { RULES, AREAS, between, along, label, route, reach, area };
})();
