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
// @needs core tiling
(() => {
  // ---- Kit.edges ---------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} Edge   a thin blocker on the boundary between two cells: a wall, a window, a curtain, a shut door
   * @property {number} x                column of a cell the edge is a side of
   * @property {number} y                row of that cell
   * @property {string} side             which side of that cell: 'north'/'east'/'south'/'west' on squares, or one of
   *                                     the six hex sides returned by Kit.edges.sidesFor(tiling)
   * @property {boolean} [blocksSight]   a line of sight does not cross it
   * @property {boolean} [blocksMove]    a piece does not step across it
   */
  /**
   * @typedef {Object} EdgeSet   edge rows indexed by the boundary they stand on, from Kit.edges()
   * @property {Edge[]} rows             one row per boundary named, stored on a canonical cell side; every other field is kept
   * @property {boolean} stopsAnySight   false when no row blocks sight, so a caller can skip asking
   * @property {boolean} stopsAnyStep    false when no row blocks movement
   * @property {function(number, number, string): (Edge|undefined)} at   (x, y, side) -> the row on that side of that cell
   * @property {function(number, number, number, number): boolean} stopsSight   (fromX, fromY, toX, toY) -> does an edge
   *                                     stop the straight line between the centres of those two cells?
   * @property {function(number, number, number, number): boolean} stopsStep    (fromX, fromY, toX, toY) -> does an edge
   *                                     stop a step between those two neighbouring cells?
   */

  /**
   * How each side of a cell is stored on squares: as the north or the west side of that cell, or of the next cell along.
   * `sightBit` and `stepBit` are the bits that mark, in the stored cell's byte of the index, that the boundary
   * blocks sight or movement.
   */
  const SIDES = {
    north: { stepX: 0, stepY: 0, stored: 'north', sightBit: 1, stepBit: 4 },
    west: { stepX: 0, stepY: 0, stored: 'west', sightBit: 2, stepBit: 8 },
    south: { stepX: 0, stepY: 1, stored: 'north', sightBit: 1, stepBit: 4 },
    east: { stepX: 1, stepY: 0, stored: 'west', sightBit: 2, stepBit: 8 },
  };
  const SQUARE_SIDE_NAMES = Object.freeze(['north', 'east', 'south', 'west']);
  const SQUARE_OPPOSITES = Object.freeze({ north: 'south', south: 'north', east: 'west', west: 'east' });
  const SQUARE_CANONICAL = new Set(['north', 'west']);
  const NORTH_STOPS_SIGHT = SIDES.north.sightBit, WEST_STOPS_SIGHT = SIDES.west.sightBit;
  const STOPS_STEP_EITHER_SIDE = SIDES.north.stepBit | SIDES.west.stepBit;
  /**
   * Largest column or row an edge row may name. The index is one byte for each cell of the rectangle from (0, 0)
   * that holds every row, so that a question is an array read; this bound keeps it to 16 MB at the very most
   * (a board 4,096 cells a side, far past what a grid of cell values can hold in memory).
   */
  const EDGE_COORDINATE_MAX = 4094;
  /** Small tolerance for floating-point corner intersections and angular occlusion checks. */
  const GEOMETRY_EPS = 1e-7;
  /** Tight slack for dot-product face direction checks and boundary inclusion. */
  const BOUNDARY_EPS = 1e-9;
  const TWO_PI = 2 * Math.PI;
  const HEX_SIDE_COUNT = 6;
  const HALF_SIDE_TURN = 3;
  const COMPASS_SECTOR_COUNT = 8;
  const COMPASS_SECTOR_RADIANS = Math.PI / 4;
  const COMPASS_NAMES = Object.freeze(['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast']);
  const HEX_CANONICAL_NAMES = Object.freeze({
    'hex-pointy': new Set(['northwest', 'northeast', 'west']),
    'hex-flat': new Set(['north', 'northwest', 'southwest']),
  });
  const HEX_START_SIDE = Object.freeze({ 'hex-pointy': 'northeast', 'hex-flat': 'north' });
  const DEFAULT_CONE_ANGLE = 2 * Math.atan(0.5);
  const DEFAULT_LINE_WIDTH = 1;
  const SPEC_CACHE = new Map();

  /** @param {string} message @returns {never} */
  function failEdges(message) {
    throw new Error(`Kit.edges: ${message}`);
  }

  /**
   * Resolve a tiling id or Tiling instance to a Tiling, defaulting to 'square'.
   * @param {string|Object} [tiling]
   * @returns {Object}
   */
  function resolveTiling(tiling) {
    if (tiling === undefined || tiling === null) return Kit.tiling.of('square');
    if (typeof tiling === 'object' && typeof tiling.id === 'string' && typeof tiling.neighbours === 'function') return tiling;
    return Kit.tiling.of(tiling);
  }

  /** Whether a resolved Tiling represents a square grid (8-way or 4-way). */
  const isSquareTiling = (tiling) => tiling.id === 'square' || tiling.id === 'square-sides';

  /**
   * Find the pair of cell corners shared across the side facing a neighbour step.
   * @param {Object[]} corners
   * @param {{x: number, y: number}} center
   * @param {number} stepX
   * @param {number} stepY
   * @returns {[number, number]}
   */
  function matchingCornerPair(corners, center, stepX, stepY) {
    let bestDot = -Infinity;
    let bestPair = /** @type {[number, number]} */ ([0, 1]);
    for (let cornerIdx = 0; cornerIdx < corners.length; cornerIdx++) {
      const nextIdx = (cornerIdx + 1) % corners.length;
      const midX = (corners[cornerIdx].x + corners[nextIdx].x) / 2 - center.x;
      const midY = (corners[cornerIdx].y + corners[nextIdx].y) / 2 - center.y;
      const dot = midX * stepX + midY * stepY;
      if (dot > bestDot) {
        bestDot = dot;
        bestPair = [cornerIdx, nextIdx];
      }
    }
    return bestPair;
  }

  /**
   * Derive side names, clockwise order, opposite mapping, corner indices and canonical sides directly from a Tiling.
   * @param {string|Object} [tilingInput]
   * @returns {{tiling: Object, names: ReadonlyArray<string>, entries: Array<Object>, byName: Object<string, Object>, opposite: Object<string, string>, canonical: Set<string>}}
   */
  function tilingSpec(tilingInput) {
    const tiling = resolveTiling(tilingInput);
    const cacheable = typeof tilingInput !== 'object' || tilingInput === null;
    if (cacheable && SPEC_CACHE.has(tiling.id)) return SPEC_CACHE.get(tiling.id);
    if (isSquareTiling(tiling)) {
      const origin = { x: 0, y: 0 };
      const center = tiling.centre(origin);
      const corners = tiling.corners(origin);
      const neighbours = tiling.neighbours(origin).filter((neighbour) => !neighbour.isDiagonal);
      const entries = SQUARE_SIDE_NAMES.map((name) => {
        const neighbourIndex = neighbours.findIndex((neighbour) => {
          const nCenter = tiling.centre(neighbour);
          const sector = ((Math.round(Math.atan2(nCenter.y - center.y, nCenter.x - center.x) / COMPASS_SECTOR_RADIANS) % COMPASS_SECTOR_COUNT) + COMPASS_SECTOR_COUNT) % COMPASS_SECTOR_COUNT;
          return COMPASS_NAMES[sector] === name;
        });
        const neighbour = neighbours[neighbourIndex];
        const nCenter = tiling.centre(neighbour);
        return {
          name,
          neighbourIndex,
          cornerIndices: matchingCornerPair(corners, center, nCenter.x - center.x, nCenter.y - center.y),
        };
      });
      const byName = Object.fromEntries(entries.map((entry) => [entry.name, entry]));
      const spec = { tiling, names: SQUARE_SIDE_NAMES, entries, byName, opposite: SQUARE_OPPOSITES, canonical: SQUARE_CANONICAL };
      if (cacheable) SPEC_CACHE.set(tiling.id, spec);
      return spec;
    }
    const origin = { x: 0, y: 0 };
    const center = tiling.centre(origin);
    const corners = tiling.corners(origin);
    const sideNeighbours = tiling.neighbours(origin).filter((neighbour) => !neighbour.isDiagonal);
    const rawEntries = sideNeighbours.map((neighbour, neighbourIndex) => {
      const nCenter = tiling.centre(neighbour);
      const deltaX = nCenter.x - center.x;
      const deltaY = nCenter.y - center.y;
      const angle = Math.atan2(deltaY, deltaX);
      const sector = ((Math.round(angle / COMPASS_SECTOR_RADIANS) % COMPASS_SECTOR_COUNT) + COMPASS_SECTOR_COUNT) % COMPASS_SECTOR_COUNT;
      return {
        name: COMPASS_NAMES[sector],
        angle,
        neighbourIndex,
        cornerIndices: matchingCornerPair(corners, center, deltaX, deltaY),
      };
    });
    const clockwise = [...rawEntries].sort((first, second) => first.cornerIndices[0] - second.cornerIndices[0]);
    const startSide = HEX_START_SIDE[tiling.id];
    const startIndex = startSide ? Math.max(0, clockwise.findIndex((entry) => entry.name === startSide)) : 0;
    const ordered = [...clockwise.slice(startIndex), ...clockwise.slice(0, startIndex)];
    const names = Object.freeze(ordered.map((entry) => entry.name));
    const oppositeMap = Object.fromEntries(ordered.map((entry, index) => [entry.name, ordered[(index + HALF_SIDE_TURN) % ordered.length].name]));
    const byName = Object.fromEntries(ordered.map((entry) => [entry.name, entry]));
    const canonical = HEX_CANONICAL_NAMES[tiling.id] || new Set(ordered.slice(0, ordered.length / 2).map((entry) => entry.name));
    const spec = { tiling, names, entries: ordered, byName, opposite: Object.freeze(oppositeMap), canonical };
    if (cacheable) SPEC_CACHE.set(tiling.id, spec);
    return spec;
  }

  /**
   * Canonical side names for a tiling, in order around the cell.
   * @param {string|Object} [tiling='square']
   * @returns {ReadonlyArray<string>}
   */
  const sidesFor = (tiling = 'square') => tilingSpec(tiling).names;

  /**
   * The opposite side name on the adjacent cell sharing a boundary.
   * @param {string} side
   * @param {string|Object} [tiling='square']
   * @returns {string}
   * @throws when `side` is not a valid side for `tiling`
   */
  function oppositeSide(side, tiling = 'square') {
    const spec = tilingSpec(tiling);
    if (typeof side !== 'string' || !Object.prototype.hasOwnProperty.call(spec.opposite, side)) {
      failEdges(`side "${side}" is not a side for tiling "${spec.tiling.id}"; fix: use ${spec.names.map((name) => `"${name}"`).join(', ')}`);
    }
    return spec.opposite[side];
  }

  /**
   * The cell on the other side of one side of a cell, which may lie off any board (a negative or too large column or row):
   * the boundary an edge row names is shared by exactly these two cells.
   * @param {{x: number, y: number}} cell
   * @param {string} side
   * @param {string|Object} [tiling='square']
   * @returns {{x: number, y: number}}
   * @throws when `side` is not a side for `tiling`
   * @complexity O(1) time and space
   */
  function cellAcross(cell, side, tiling = 'square') {
    const spec = tilingSpec(tiling);
    if (typeof side !== 'string' || !Object.prototype.hasOwnProperty.call(spec.byName, side)) {
      failEdges(`side "${side}" is not a side for tiling "${spec.tiling.id}"; fix: use ${spec.names.map((name) => `"${name}"`).join(', ')}`);
    }
    const sideNeighbours = spec.tiling.neighbours(cell).filter((neighbour) => !neighbour.isDiagonal);
    const { x, y } = sideNeighbours[spec.byName[side].neighbourIndex];
    return { x, y };
  }

  /**
   * Check one edge row on squares and name its boundary the stored way.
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
   * Index hex edge rows by canonical cell side and evaluate sight/step intersections geometrically.
   * @param {Edge[]} rows
   * @param {Object} spec
   * @returns {EdgeSet}
   */
  function hexEdges(rows, spec) {
    const { tiling, names, byName, opposite, canonical } = spec;
    const isCellNumber = (value) => Number.isInteger(value) && value >= 0 && value <= EDGE_COORDINATE_MAX;
    const canonicalBoundary = (cellX, cellY, sideName) => {
      if (!Object.prototype.hasOwnProperty.call(byName, sideName)) return null;
      if (canonical.has(sideName)) return { keyX: cellX, keyY: cellY, keySide: sideName, rowX: cellX, rowY: cellY, rowSide: sideName };
      const entry = byName[sideName];
      const neighbour = tiling.neighbours({ x: cellX, y: cellY })[entry.neighbourIndex];
      const opp = opposite[sideName];
      const keepGiven = neighbour.x < 0 || neighbour.y < 0;
      return {
        keyX: neighbour.x,
        keyY: neighbour.y,
        keySide: opp,
        rowX: keepGiven ? cellX : neighbour.x,
        rowY: keepGiven ? cellY : neighbour.y,
        rowSide: keepGiven ? sideName : opp,
      };
    };
    const byBoundary = new Map();
    rows.forEach((row, index) => {
      if (!row || typeof row !== 'object') failEdges(`row ${index} is not an edge row (got ${row === null ? 'null' : typeof row}); fix: pass { x, y, side, blocksSight, blocksMove }`);
      if (!isCellNumber(row.x) || !isCellNumber(row.y)) failEdges(`row ${index} is at (${row.x}, ${row.y}); fix: give the column and row of a cell as whole numbers from 0 to ${EDGE_COORDINATE_MAX}`);
      const boundary = canonicalBoundary(row.x, row.y, row.side);
      if (!boundary) failEdges(`row ${index} has side "${row.side}"; fix: use ${names.map((name) => `"${name}"`).join(', ')}`);
      byBoundary.set(`${boundary.keyX},${boundary.keyY},${boundary.keySide}`, { ...row, x: boundary.rowX, y: boundary.rowY, side: boundary.rowSide });
    });
    const stored = [...byBoundary.values()];
    const stopsAnySight = stored.some((row) => row.blocksSight === true);
    const stopsAnyStep = stored.some((row) => row.blocksMove === true);
    const sightSegments = [];
    const segmentsByVertex = new Map();
    if (stopsAnySight) {
      stored.forEach((row) => {
        if (row.blocksSight !== true) return;
        const corners = tiling.corners({ x: row.x, y: row.y });
        const [firstIdx, secondIdx] = byName[row.side].cornerIndices;
        const first = corners[firstIdx], second = corners[secondIdx];
        sightSegments.push({
          ax: first.x,
          ay: first.y,
          bx: second.x,
          by: second.y,
          minX: Math.min(first.x, second.x),
          maxX: Math.max(first.x, second.x),
          minY: Math.min(first.y, second.y),
          maxY: Math.max(first.y, second.y),
        });
        const firstKey = `${first.x},${first.y}`, secondKey = `${second.x},${second.y}`;
        if (!segmentsByVertex.has(firstKey)) segmentsByVertex.set(firstKey, []);
        if (!segmentsByVertex.has(secondKey)) segmentsByVertex.set(secondKey, []);
        segmentsByVertex.get(firstKey).push(second);
        segmentsByVertex.get(secondKey).push(first);
      });
    }
    const at = (cellX, cellY, side) => {
      if (!Number.isInteger(cellX) || !Number.isInteger(cellY)) return undefined;
      const boundary = canonicalBoundary(cellX, cellY, side);
      return boundary ? byBoundary.get(`${boundary.keyX},${boundary.keyY},${boundary.keySide}`) : undefined;
    };
    return {
      rows: stored,
      stopsAnySight,
      stopsAnyStep,
      at,
      stopsSight(fromX, fromY, toX, toY) {
        if (!stopsAnySight || (fromX === toX && fromY === toY)) return false;
        const fromPt = tiling.centre({ x: fromX, y: fromY });
        const toPt = tiling.centre({ x: toX, y: toY });
        const spanX = toPt.x - fromPt.x, spanY = toPt.y - fromPt.y;
        const lengthSq = spanX * spanX + spanY * spanY;
        const length = Math.sqrt(lengthSq);
        if (length === 0) return false;
        const crossTol = GEOMETRY_EPS * length;
        const minX = Math.min(fromPt.x, toPt.x) - GEOMETRY_EPS;
        const maxX = Math.max(fromPt.x, toPt.x) + GEOMETRY_EPS;
        const minY = Math.min(fromPt.y, toPt.y) - GEOMETRY_EPS;
        const maxY = Math.max(fromPt.y, toPt.y) + GEOMETRY_EPS;
        const hitVertices = new Set();
        for (let index = 0; index < sightSegments.length; index++) {
          const seg = sightSegments[index];
          if (seg.maxX < minX || seg.minX > maxX || seg.maxY < minY || seg.minY > maxY) continue;
          const crossA = spanX * (seg.ay - fromPt.y) - spanY * (seg.ax - fromPt.x);
          const crossB = spanX * (seg.by - fromPt.y) - spanY * (seg.bx - fromPt.x);
          if ((crossA > crossTol && crossB < -crossTol) || (crossA < -crossTol && crossB > crossTol)) {
            const frac = crossA / (crossA - crossB);
            const hitX = seg.ax + frac * (seg.bx - seg.ax), hitY = seg.ay + frac * (seg.by - seg.ay);
            const rayT = ((hitX - fromPt.x) * spanX + (hitY - fromPt.y) * spanY) / lengthSq;
            if (rayT > -GEOMETRY_EPS && rayT < 1 + GEOMETRY_EPS) return true;
          }
          if (Math.abs(crossA) <= crossTol) {
            const rayT = ((seg.ax - fromPt.x) * spanX + (seg.ay - fromPt.y) * spanY) / lengthSq;
            if (rayT > GEOMETRY_EPS && rayT < 1 - GEOMETRY_EPS) hitVertices.add(`${seg.ax},${seg.ay}`);
          }
          if (Math.abs(crossB) <= crossTol) {
            const rayT = ((seg.bx - fromPt.x) * spanX + (seg.by - fromPt.y) * spanY) / lengthSq;
            if (rayT > GEOMETRY_EPS && rayT < 1 - GEOMETRY_EPS) hitVertices.add(`${seg.bx},${seg.by}`);
          }
        }
        for (const vertexKey of hitVertices) {
          const others = segmentsByVertex.get(vertexKey) || [];
          let hasLeft = false, hasRight = false;
          for (let index = 0; index < others.length; index++) {
            const other = others[index];
            const crossOther = spanX * (other.y - fromPt.y) - spanY * (other.x - fromPt.x);
            if (crossOther > crossTol) hasLeft = true;
            else if (crossOther < -crossTol) hasRight = true;
            if (hasLeft && hasRight) return true;
          }
        }
        return false;
      },
      stopsStep(fromX, fromY, toX, toY) {
        if (!stopsAnyStep || (fromX === toX && fromY === toY)) return false;
        const neighbours = tiling.neighbours({ x: fromX, y: fromY });
        const neighbourIndex = neighbours.findIndex((neighbour) => neighbour.x === toX && neighbour.y === toY);
        if (neighbourIndex < 0) return false;
        const entry = spec.entries.find((item) => item.neighbourIndex === neighbourIndex);
        if (!entry) return false;
        const found = at(fromX, fromY, entry.name);
        return !!found && found.blocksMove === true;
      },
    };
  }

  /**
   * Index edge rows by the boundary they stand on, so sight and routes can ask about them in constant time each.
   * The rows are plain data: a wall is `{ x, y, side, blocksSight: true, blocksMove: true }`, a window blocks only
   * movement, a curtain only sight, and a door is a row whose two flags its owner turns off while it stands open.
   * The same boundary named twice (from either side) keeps the later row. The rim of a board is a boundary like
   * any other: on squares, north of row 0 or east of the last column; on hexagons, any of the cell's six sides.
   *
   * Two rules decide what an edge stops, and both read the same from either end, so sight stays symmetric:
   * a line or a step that crosses a boundary is stopped by the edge on it; one that passes exactly through a grid
   * corner is judged by the edges that end on that corner. A line of sight through a corner is stopped only when
   * edges lie on both sides of the line there (a straight wall's joint, or the corner of a room), so it passes the
   * free end of a wall.
   * @param {Edge[]} rows
   * @param {string|Object} [tiling='square']
   * @returns {EdgeSet}
   * @throws when `rows` is not a list, or a row names no cell or no side, or `tiling` is unknown
   * @example
   * const walls = Kit.edges([{ x: 3, y: 2, side: 'east', blocksSight: true, blocksMove: true }]);
   * Kit.sight.fov(grid, 1, 2, { radius: 8, blocks, edges: walls });
   * Kit.measure.route(grid, from, to, { passable, edges: walls });
   * @complexity O(rows + grid cells or sight segments) time and space to index. `at` and `stopsStep` are O(1);
   *   on squares `stopsSight` is O(columns + rows apart); on hexagons O(sight-blocking segments).
   */
  function createEdges(rows, tiling = 'square') {
    const spec = tilingSpec(tiling);
    if (!Array.isArray(rows)) failEdges(`needs a list of edge rows (got ${rows === null ? 'null' : typeof rows}); fix: pass an array, empty for a board with no edges`);
    if (!isSquareTiling(spec.tiling)) return hexEdges(rows, spec);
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
  }

  createEdges.sidesFor = sidesFor;
  createEdges.oppositeSide = oppositeSide;
  createEdges.cellAcross = cellAcross;
  Kit.edges = createEdges;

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

  /** Normalize an angle in radians into [0, 2 * Math.PI). */
  function normalizeAngle(angle) {
    const wrapped = angle % TWO_PI;
    return wrapped < 0 ? wrapped + TWO_PI : wrapped;
  }

  /** Split a [lo, hi] angular span around centerAngle into 1 or 2 intervals inside [0, 2 * Math.PI]. */
  function normalizedAngularPieces(centerAngle, cellCorners, originPt) {
    let minDelta = 0, maxDelta = 0;
    for (let index = 0; index < cellCorners.length; index++) {
      const corner = cellCorners[index];
      let delta = Math.atan2(corner.y - originPt.y, corner.x - originPt.x) - centerAngle;
      if (delta > Math.PI) delta -= TWO_PI;
      if (delta < -Math.PI) delta += TWO_PI;
      if (delta < minDelta) minDelta = delta;
      if (delta > maxDelta) maxDelta = delta;
    }
    const low = centerAngle + minDelta, high = centerAngle + maxDelta;
    if (low < 0) return [[low + TWO_PI, TWO_PI], [0, high]];
    if (high > TWO_PI) return [[low, TWO_PI], [0, high - TWO_PI]];
    return [[low, high]];
  }

  /** Sort and merge closed or touching angular intervals within [0, 2 * Math.PI]. */
  function mergedAngularIntervals(intervals) {
    if (intervals.length <= 1) return intervals.map((span) => [span[0], span[1]]);
    const sorted = intervals.map((span) => [span[0], span[1]]).sort((first, second) => first[0] - second[0] || first[1] - second[1]);
    const merged = [sorted[0]];
    for (let index = 1; index < sorted.length; index++) {
      const current = sorted[index];
      const previous = merged[merged.length - 1];
      if (current[0] <= previous[1] + GEOMETRY_EPS) {
        if (current[1] > previous[1]) previous[1] = current[1];
      } else {
        merged.push(current);
      }
    }
    return merged;
  }

  /** Whether merged [0, 2 * Math.PI] intervals span smoothly across the 0 / 2 * Math.PI wrap seam. */
  const wrapCoversZero = (merged) => {
    if (merged.length === 0) return false;
    const first = merged[0], last = merged[merged.length - 1];
    const touchesBothEnds = first[0] <= GEOMETRY_EPS && last[1] >= TWO_PI - GEOMETRY_EPS;
    // One interval touching both ends is the whole circle: a shadow all the way round, including the angle 0 itself.
    if (merged.length === 1) return touchesBothEnds;
    return touchesBothEnds && first[1] > GEOMETRY_EPS && last[0] < TWO_PI - GEOMETRY_EPS;
  };

  /** Whether `angle` lies strictly inside the union of merged blocked intervals. */
  function isAngleBlocked(merged, angle) {
    if ((angle <= GEOMETRY_EPS || angle >= TWO_PI - GEOMETRY_EPS) && wrapCoversZero(merged)) return true;
    for (let index = 0; index < merged.length; index++) {
      const span = merged[index];
      if (angle > span[0] + GEOMETRY_EPS && angle < span[1] - GEOMETRY_EPS) return true;
    }
    return false;
  }

  /** Whether any sub-span of `pieces` remains strictly uncovered by `merged` blocked intervals. */
  function isIntervalVisible(merged, pieces) {
    for (let pieceIndex = 0; pieceIndex < pieces.length; pieceIndex++) {
      let cursor = pieces[pieceIndex][0];
      const limit = pieces[pieceIndex][1];
      for (let index = 0; index < merged.length && cursor < limit - GEOMETRY_EPS; index++) {
        const span = merged[index];
        if (span[1] <= cursor + GEOMETRY_EPS) continue;
        if (span[0] > cursor + GEOMETRY_EPS) return true;
        if (span[1] > cursor) cursor = span[1];
      }
      if (limit - cursor > GEOMETRY_EPS) return true;
    }
    return false;
  }

  /**
   * Symmetric radial shell angular shadowcast for hex tilings.
   * @param {Object} grid
   * @param {number} originX
   * @param {number} originY
   * @param {number} radius
   * @param {CellTest} blocks
   * @param {Uint8Array} mask
   * @param {Object} tiling
   * @returns {Uint8Array}
   */
  function hexLightCells(grid, originX, originY, radius, blocks, mask, tiling) {
    mask[originY * grid.w + originX] = 1;
    const reach = radius + HALF_CELL;
    const reachSquared = reach * reach;
    const originPt = tiling.centre({ x: originX, y: originY });
    const touched = tiling.cellsTouching({
      x0: originPt.x - reach - 1,
      y0: originPt.y - reach - 1,
      x1: originPt.x + reach + 1,
      y1: originPt.y + reach + 1,
    });
    const candidates = [];
    for (let index = 0; index < touched.length; index++) {
      const cell = touched[index];
      if (cell.x === originX && cell.y === originY) continue;
      const center = tiling.centre(cell);
      const deltaX = center.x - originPt.x, deltaY = center.y - originPt.y;
      const distSquared = deltaX * deltaX + deltaY * deltaY;
      if (distSquared > reachSquared + GEOMETRY_EPS) continue;
      candidates.push({ x: cell.x, y: cell.y, inside: grid.inside(cell.x, cell.y), distSquared, centerAngle: normalizeAngle(Math.atan2(deltaY, deltaX)) });
    }
    candidates.sort((first, second) => first.distSquared - second.distSquared);
    let blocked = [];
    let cursor = 0;
    while (cursor < candidates.length) {
      const shellDist = candidates[cursor].distSquared;
      let shellEnd = cursor + 1;
      while (shellEnd < candidates.length && Math.abs(candidates[shellEnd].distSquared - shellDist) <= GEOMETRY_EPS) shellEnd++;
      const shellBlockers = [];
      for (let index = cursor; index < shellEnd; index++) {
        const item = candidates[index];
        const opaque = !item.inside || blocks(grid.get(item.x, item.y), item.x, item.y);
        if (!opaque) {
          if (item.inside && !isAngleBlocked(blocked, item.centerAngle)) mask[item.y * grid.w + item.x] = 1;
        } else {
          const pieces = normalizedAngularPieces(item.centerAngle, tiling.corners(item), originPt);
          if (item.inside && isIntervalVisible(blocked, pieces)) mask[item.y * grid.w + item.x] = 1;
          shellBlockers.push(...pieces);
        }
      }
      if (shellBlockers.length) blocked = mergedAngularIntervals([...blocked, ...shellBlockers]);
      cursor = shellEnd;
    }
    return mask;
  }

  /**
   * Filter hex shadowcast candidates by thin boundary sight blockers, preserving facing wall illumination.
   * @param {Object} grid
   * @param {number} originX
   * @param {number} originY
   * @param {number} radius
   * @param {CellTest} blocks
   * @param {EdgeSet} edges
   * @param {Uint8Array} mask
   * @param {Object} tiling
   * @returns {Uint8Array}
   */
  function hexLightCellsPastEdges(grid, originX, originY, radius, blocks, edges, mask, tiling) {
    const candidates = hexLightCells(grid, originX, originY, radius, blocks, new Uint8Array(grid.w * grid.h), tiling);
    const originPt = tiling.centre({ x: originX, y: originY });
    const reach = radius + HALF_CELL;
    const touched = tiling.cellsTouching({
      x0: originPt.x - reach - 1,
      y0: originPt.y - reach - 1,
      x1: originPt.x + reach + 1,
      y1: originPt.y + reach + 1,
    });
    const isSolid = (cellX, cellY) => blocks(grid.get(cellX, cellY), cellX, cellY);
    const solidCandidates = [];
    for (let index = 0; index < touched.length; index++) {
      const cell = touched[index];
      if (!grid.inside(cell.x, cell.y)) continue;
      const flatIndex = cell.y * grid.w + cell.x;
      if (!candidates[flatIndex]) continue;
      if (isSolid(cell.x, cell.y)) solidCandidates.push(cell.x, cell.y);
      else if (edges.stopsSight(originX, originY, cell.x, cell.y)) candidates[flatIndex] = 0;
      else mask[flatIndex] = 1;
    }
    const isSeenOpen = (cellX, cellY) => grid.inside(cellX, cellY) && candidates[cellY * grid.w + cellX] === 1 && !isSolid(cellX, cellY);
    for (let entry = 0; entry < solidCandidates.length; entry += 2) {
      const cellX = solidCandidates[entry], cellY = solidCandidates[entry + 1];
      if (!edges.stopsSight(originX, originY, cellX, cellY)) {
        mask[cellY * grid.w + cellX] = 1;
        continue;
      }
      const cellPt = tiling.centre({ x: cellX, y: cellY });
      const towardsEyeX = originPt.x - cellPt.x, towardsEyeY = originPt.y - cellPt.y;
      const neighbours = tiling.neighbours({ x: cellX, y: cellY });
      const facesSeen = neighbours.some((neighbour) => {
        if (!isSeenOpen(neighbour.x, neighbour.y)) return false;
        const nPt = tiling.centre(neighbour);
        const dot = (nPt.x - cellPt.x) * towardsEyeX + (nPt.y - cellPt.y) * towardsEyeY;
        return dot > BOUNDARY_EPS && !edges.stopsSight(neighbour.x, neighbour.y, cellX, cellY);
      });
      if (facesSeen) mask[cellY * grid.w + cellX] = 1;
    }
    return mask;
  }

  /**
   * Cells visible from one cell. Opaque cells are visible themselves (you see the wall, not past it). Edges, when
   * given, hide what lies behind them and nothing else: with none (or none that block sight) the result is the
   * same cells at the same cost.
   * @complexity Without edges, O(radius^2) on squares or O(radius^2 log radius) on hex tilings, and O(board cells)
   *   space for the mask, or none when `into` is passed. With edges that block sight, each lit cell also walks its
   *   line to the eye.
   * @param {Object} grid                     a Kit.grid
   * @param {number} originX                  column of the eye
   * @param {number} originY                  row of the eye
   * @param {Object} options
   * @param {number} options.radius           how far the eye sees, in cells
   * @param {CellTest} options.blocks         true for cells that stop sight
   * @param {Uint8Array} [options.into]       an existing mask to add to, so several eyes share one mask
   * @param {EdgeSet} [options.edges]         from Kit.edges(): thin walls and shut doors on cell boundaries
   * @param {string|Object} [options.tiling]  tiling name or Tiling instance (defaults to `grid.tiling` or 'square')
   * @returns {Uint8Array} mask of grid.w * grid.h entries, 1 = visible; index = y * grid.w + x
   * @example
   * const mask = Kit.sight.fov(grid, 3, 4, { radius: 8, blocks: (cell) => cell === '#' });
   * if (mask[y * grid.w + x]) drawLit(x, y);
   */
  function fov(grid, originX, originY, { radius, blocks, into, edges, tiling }) {
    const mask = into || new Uint8Array(grid.w * grid.h);
    if (!grid.inside(originX, originY)) return mask;
    const activeTiling = resolveTiling(tiling !== undefined ? tiling : grid.tiling);
    const hasEdgesInTheWay = !!edges && edges.stopsAnySight;
    if (isSquareTiling(activeTiling)) {
      return hasEdgesInTheWay ? lightCellsPastEdges(grid, originX, originY, radius, blocks, edges, mask) : lightCells(grid, originX, originY, radius, blocks, mask);
    }
    return hasEdgesInTheWay
      ? hexLightCellsPastEdges(grid, originX, originY, radius, blocks, edges, mask, activeTiling)
      : hexLightCells(grid, originX, originY, radius, blocks, mask, activeTiling);
  }

  /**
   * The cells a straight line passes through, from one cell centre to another, both ends included. Uses Bresenham
   * on squares and symmetric center-line interpolation on hexagons.
   * @complexity O(steps between from and to) time and space.
   * @param {{x: number, y: number}} from
   * @param {{x: number, y: number}} to
   * @param {string|Object} [tiling='square']
   * @returns {Array<{x: number, y: number}>}
   */
  function cellsBetween(from, to, tiling = 'square') {
    const activeTiling = resolveTiling(tiling);
    if (!isSquareTiling(activeTiling)) {
      const totalSteps = activeTiling.steps(from, to);
      if (totalSteps === 0) return [{ x: from.x, y: from.y }];
      const ordered = from.x < to.x || (from.x === to.x && from.y <= to.y);
      const start = ordered ? from : to, end = ordered ? to : from;
      const startPt = activeTiling.centre(start), endPt = activeTiling.centre(end);
      const cells = [];
      for (let step = 0; step <= totalSteps; step++) {
        const fraction = step / totalSteps;
        const picked = step === 0
          ? { x: start.x, y: start.y }
          : step === totalSteps
            ? { x: end.x, y: end.y }
            : activeTiling.cellAt({ x: startPt.x + (endPt.x - startPt.x) * fraction, y: startPt.y + (endPt.y - startPt.y) * fraction });
        const last = cells[cells.length - 1];
        if (!last || last.x !== picked.x || last.y !== picked.y) cells.push(picked);
      }
      if (!ordered) cells.reverse();
      return cells;
    }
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
   * @param {string|Object} [tiling]  tiling name or Tiling instance (defaults to `grid.tiling` or 'square')
   * @returns {boolean}
   * @complexity O(cells near the line) time and space.
   */
  function los(grid, from, to, blocks, edges, tiling) {
    const activeTiling = resolveTiling(tiling !== undefined ? tiling : grid.tiling);
    if (isSquareTiling(activeTiling)) {
      return cellsBetween(from, to).slice(1, -1).every((cell) => !blocks(grid.get(cell.x, cell.y), cell.x, cell.y)) && !(edges && edges.stopsSight(from.x, from.y, to.x, to.y));
    }
    if (from.x === to.x && from.y === to.y) return !(edges && edges.stopsSight(from.x, from.y, to.x, to.y));
    const fromPt = activeTiling.centre(from), toPt = activeTiling.centre(to);
    const deltaX = toPt.x - fromPt.x, deltaY = toPt.y - fromPt.y;
    const targetDistSq = deltaX * deltaX + deltaY * deltaY;
    const targetAngle = normalizeAngle(Math.atan2(deltaY, deltaX));
    const touched = activeTiling.cellsTouching({
      x0: Math.min(fromPt.x, toPt.x) - 1,
      y0: Math.min(fromPt.y, toPt.y) - 1,
      x1: Math.max(fromPt.x, toPt.x) + 1,
      y1: Math.max(fromPt.y, toPt.y) + 1,
    });
    const blockerSpans = [];
    for (let index = 0; index < touched.length; index++) {
      const cell = touched[index];
      if ((cell.x === from.x && cell.y === from.y) || (cell.x === to.x && cell.y === to.y)) continue;
      const center = activeTiling.centre(cell);
      const cDeltaX = center.x - fromPt.x, cDeltaY = center.y - fromPt.y;
      const distSq = cDeltaX * cDeltaX + cDeltaY * cDeltaY;
      if (distSq >= targetDistSq - GEOMETRY_EPS) continue;
      const opaque = !grid.inside(cell.x, cell.y) || blocks(grid.get(cell.x, cell.y), cell.x, cell.y);
      if (!opaque) continue;
      const centerAngle = normalizeAngle(Math.atan2(cDeltaY, cDeltaX));
      blockerSpans.push(...normalizedAngularPieces(centerAngle, activeTiling.corners(cell), fromPt));
    }
    const merged = mergedAngularIntervals(blockerSpans);
    return !isAngleBlocked(merged, targetAngle) && !(edges && edges.stopsSight(from.x, from.y, to.x, to.y));
  }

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
   * @param {string|Object} [tiling='square']  tiling id or Tiling instance
   * @returns {number} cells (may be fractional for 'euclidean')
   * @example Kit.measure.between({ x: 0, y: 0 }, { x: 3, y: 4 }, 'alternating') // 5: three diagonals (4 cells) and one straight
   */
  function between(from, to, ruleId = 'alternating', tiling = 'square') {
    const rule = ruleOf(ruleId);
    const activeTiling = resolveTiling(tiling);
    if (activeTiling.id === 'square') {
      const { straight, diagonal } = splitSteps(to.x - from.x, to.y - from.y);
      return rule.between(straight, diagonal);
    }
    if (ruleId === 'euclidean') {
      const firstPt = activeTiling.centre(from), secondPt = activeTiling.centre(to);
      return Math.hypot(secondPt.x - firstPt.x, secondPt.y - firstPt.y);
    }
    return activeTiling.steps(from, to);
  }

  /**
   * Distance in cells along a path of adjacent cells (a walked route), under a rule. Diagonals are counted over the
   * whole path, so under 'alternating' the 5-10-5 rhythm carries across corners. `costOf` multiplies the step into a
   * cell (2 for difficult terrain).
   * @param {Array<{x: number, y: number}>} cells          each next to the one before
   * @param {string} [ruleId='alternating']
   * @param {function(number, number): number} [costOf]    (x, y) -> multiplier for entering that cell; default 1
   * @param {string|Object} [tiling='square']              tiling id or Tiling instance
   * @returns {number} cells
   * @complexity O(path length) time, O(1) space.
   */
  function along(cells, ruleId = 'alternating', costOf = () => 1, tiling = 'square') {
    const rule = ruleOf(ruleId);
    const activeTiling = resolveTiling(tiling);
    if (activeTiling.id === 'square') {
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
    return cells.slice(1).reduce((total, cell, index) => {
      const stepLength = activeTiling.steps(cells[index], cell);
      return total + stepLength * costOf(cell.x, cell.y);
    }, 0);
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
   * The walk `route` and `reach` both make: outwards from a cell, cheapest first (Dijkstra over the tiling's
   * neighbours), until a destination is taken off the frontier or nothing cheaper than `maxCost` is left. A diagonal
   * step is refused when either cell beside it is impassable, so a walk never cuts through wall corners; with edges, a
   * step is also refused across one that blocks movement, and a diagonal step past the end of one.
   * @param {Object} grid                     a Kit.grid
   * @param {{x: number, y: number}} from
   * @param {{passable: CellTest, costOf?: function(*, number, number): number, maxCost?: number, rule?: string, edges?: EdgeSet, tiling?: string|Object}} options  as `route` documents them
   * @param {{x: number, y: number}|null} [to]  stop when this cell is reached; null: walk everywhere the cost allows
   * @returns {{bestCost: Map<number, number>, cameFrom: Map<number, number>, isFound: boolean}} by cell index
   *   (y * grid.w + x): the cheapest cost found to each cell reached and the cell each was stepped to from
   * @complexity O(n log n) time and O(n) space, n = cells cheaper to reach than the destination or than `maxCost`
   */
  function spread(grid, from, { passable, costOf = () => 1, maxCost = Infinity, rule = 'alternating', edges, tiling }, to = null) {
    const diagonalStep = diagonalStepOf(ruleOf(rule));
    const activeTiling = resolveTiling(tiling !== undefined ? tiling : grid.tiling);
    const hasEdgesInTheWay = !!edges && edges.stopsAnyStep;
    const indexOf = (x, y) => y * grid.w + x;
    const canEnter = (x, y) => grid.inside(x, y) && passable(grid.get(x, y), x, y);
    const bestCost = new Map([[indexOf(from.x, from.y), 0]]);
    const cameFrom = new Map();
    const frontier = minHeap();
    frontier.push(0, from);
    if (activeTiling.id === 'square') {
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
    while (frontier.size()) {
      const cell = frontier.pop();
      const cellCost = bestCost.get(indexOf(cell.x, cell.y));
      if (to && cell.x === to.x && cell.y === to.y) return { bestCost, cameFrom, isFound: true };
      const neighbours = activeTiling.neighbours(cell);
      for (let index = 0; index < neighbours.length; index++) {
        const neighbour = neighbours[index];
        const x = neighbour.x, y = neighbour.y;
        if (!canEnter(x, y)) continue;
        if (neighbour.isDiagonal && !activeTiling.beside(cell, neighbour).every((flank) => canEnter(flank.x, flank.y))) continue;
        if (hasEdgesInTheWay && edges.stopsStep(cell.x, cell.y, x, y)) continue;
        const cost = cellCost + (neighbour.isDiagonal ? diagonalStep : 1) * costOf(grid.get(x, y), x, y);
        const flatIndex = indexOf(x, y);
        if (cost > maxCost || cost >= (bestCost.has(flatIndex) ? bestCost.get(flatIndex) : Infinity)) continue;
        bestCost.set(flatIndex, cost);
        cameFrom.set(flatIndex, indexOf(cell.x, cell.y));
        frontier.push(cost, { x, y });
      }
    }
    return { bestCost, cameFrom, isFound: false };
  }

  /**
   * Cheapest walk between two cells (Dijkstra over the tiling's neighbours). A diagonal step is refused when either
   * cell beside it is impassable, so routes never cut through wall corners; with edges, a step is also refused across
   * one that blocks movement, and a diagonal step past the end of one.
   * @complexity O(n log n) time and O(n) space, n = cells cheaper to reach than the destination.
   * @param {Object} grid                     a Kit.grid
   * @param {{x: number, y: number}} from
   * @param {{x: number, y: number}} to
   * @param {Object} options
   * @param {CellTest} options.passable       true for cells that can be entered
   * @param {CellTest} [options.costOf]       multiplier for entering a cell (2 for difficult terrain); default 1
   * @param {number} [options.maxCost]        give up beyond this search cost, in cells of the rule in use
   * @param {string} [options.rule='alternating']  a key of Kit.measure.RULES
   * @param {EdgeSet} [options.edges]         from Kit.edges(): thin walls and shut doors on cell boundaries
   * @param {string|Object} [options.tiling]  tiling id or Tiling instance (defaults to `grid.tiling` or 'square')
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
   * Every cell a walk from `from` can end on within a budget, each with what the cheapest walk to it costs.
   * @param {Object} grid                     a Kit.grid
   * @param {{x: number, y: number}} from     where the walk starts; not listed
   * @param {Object} options
   * @param {CellTest} options.passable       true for cells that can be entered
   * @param {number} options.budget           how far the walk may go, in cells of the rule in use
   * @param {CellTest} [options.costOf]       multiplier for entering a cell (2 for difficult terrain); default 1
   * @param {string} [options.rule='alternating']  a key of Kit.measure.RULES
   * @param {EdgeSet} [options.edges]         from Kit.edges(): thin walls and shut doors on cell boundaries
   * @param {string|Object} [options.tiling]  tiling id or Tiling instance (defaults to `grid.tiling` or 'square')
   * @returns {Array<{x: number, y: number, cost: number}>} nearest first
   * @throws when `rule` is not a key of Kit.measure.RULES
   * @complexity O(n log n) time and O(n) space, n = cells within the budget
   * @example
   * Kit.measure.reach(grid, { x: 4, y: 4 }, { passable: (cell) => cell !== '#', budget: 6, rule: 'equal' });
   */
  function reach(grid, from, { passable, budget, costOf, rule, edges, tiling }) {
    const { bestCost } = spread(grid, from, { passable, costOf, maxCost: budget, rule, edges, tiling });
    const start = from.y * grid.w + from.x;
    return [...bestCost]
      .filter(([index]) => index !== start)
      .map(([index, cost]) => ({ x: index % grid.w, y: Math.floor(index / grid.w), cost }))
      .sort((first, second) => first.cost - second.cost || first.y - second.y || first.x - second.x);
  }

  /** Rotate (offsetX, offsetY) into components along and aside from `direction` (radians). */
  const turnedOffset = (offsetX, offsetY, direction) => ({
    along: offsetX * Math.cos(direction) + offsetY * Math.sin(direction),
    aside: -offsetX * Math.sin(direction) + offsetY * Math.cos(direction),
  });

  /**
   * @typedef {Object} AreaShape
   * @property {string} label
   * @property {function(number, number, number, DistanceRule, Object=): boolean} covers  (offsetX, offsetY, radius in cells, rule, options?) -> inside?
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
    /** A cone spreading from the centre along `direction` (radians, default 0) within `angle` (default 2 * atan(0.5)). */
    cone: {
      label: 'Cone',
      covers: (offsetX, offsetY, radius, _rule, options = {}) => {
        const direction = options.direction === undefined ? 0 : options.direction;
        const opening = options.angle === undefined ? DEFAULT_CONE_ANGLE : options.angle;
        const { along: alongAxis, aside } = turnedOffset(offsetX, offsetY, direction);
        const reachDist = options.distance === undefined ? Math.hypot(offsetX, offsetY) : options.distance;
        return reachDist <= radius + BOUNDARY_EPS && Math.abs(Math.atan2(aside, alongAxis)) <= opening / 2 + BOUNDARY_EPS;
      },
    },
    /** A line stretching `radius` cells from the centre along `direction` (radians, default 0), `width` cells wide (default 1). */
    line: {
      label: 'Line',
      covers: (offsetX, offsetY, radius, _rule, options = {}) => {
        const direction = options.direction === undefined ? 0 : options.direction;
        const halfWidth = (options.width === undefined ? DEFAULT_LINE_WIDTH : options.width) / 2;
        const { along: alongAxis, aside } = turnedOffset(offsetX, offsetY, direction);
        return alongAxis >= -BOUNDARY_EPS && alongAxis <= radius + BOUNDARY_EPS && Math.abs(aside) <= halfWidth + BOUNDARY_EPS;
      },
    },
  };

  /**
   * The cells an area template covers. Cells are not clipped to any board; filter with grid.inside if needed.
   * @param {string} shapeId                 a key of Kit.measure.AREAS
   * @param {{x: number, y: number}} centre  cell the area is centred on
   * @param {number} radius                  in cells
   * @param {string} [ruleId='alternating']  distance rule used by shapes that measure
   * @param {string|Object} [options]        optional tiling id/instance, or `{ tiling?, direction?, width?, angle? }`
   * @returns {Array<{x: number, y: number}>}
   * @complexity O(radius^2) time and space.
   * @example Kit.measure.area('circle', { x: 5, y: 5 }, 2).length // 21 under 5-10-5
   */
  function area(shapeId, centre, radius, ruleId = 'alternating', options = {}) {
    const shape = AREAS[shapeId] || fail(`unknown area shape "${shapeId}" (known: ${Object.keys(AREAS).join(', ')})`);
    const rule = ruleOf(ruleId);
    const parsedOptions = typeof options === 'string' || (options && typeof options.neighbours === 'function') ? { tiling: options } : (options || {});
    const activeTiling = resolveTiling(parsedOptions.tiling);
    const reachCells = Math.max(0, Math.floor(radius));
    if (activeTiling.id === 'square' && (shapeId === 'circle' || shapeId === 'square')) {
      const offsets = Array.from({ length: 2 * reachCells + 1 }, (unused, index) => index - reachCells);
      return offsets.flatMap((offsetY) => offsets.filter((offsetX) => shape.covers(offsetX, offsetY, radius, rule)).map((offsetX) => ({ x: centre.x + offsetX, y: centre.y + offsetY })));
    }
    const originPt = activeTiling.centre(centre);
    const boxSpan = Math.max(0, Math.ceil(radius)) + 1;
    const candidates = activeTiling.cellsTouching({
      x0: originPt.x - boxSpan,
      y0: originPt.y - boxSpan,
      x1: originPt.x + boxSpan,
      y1: originPt.y + boxSpan,
    });
    return candidates.filter((cell) => {
      const cellPt = activeTiling.centre(cell);
      const offsetX = cellPt.x - originPt.x, offsetY = cellPt.y - originPt.y;
      if (shapeId === 'circle') {
        return between(centre, cell, ruleId, activeTiling) <= radius + (ruleId === 'euclidean' ? BOUNDARY_EPS : 0);
      }
      if (shapeId === 'square') {
        return shape.covers(offsetX, offsetY, radius + BOUNDARY_EPS, rule);
      }
      const distance = between(centre, cell, ruleId, activeTiling);
      return shape.covers(offsetX, offsetY, radius, rule, { ...parsedOptions, distance });
    });
  }

  Kit.measure = { RULES, AREAS, between, along, label, route, reach, area };
})();
