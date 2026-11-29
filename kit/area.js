/**
 * Kit area: the cells an area shape covers on a tiling, counted by how much of each cell the shape covers.
 *
 * Owns:  Kit.area - `cells` (the cells a circle, a cone, a line or a square covers, each with the share of it
 *        that is covered), `share` (that share for one cell), `origin` (a point pulled to a grid corner or a
 *        cell's centre), `edge` (the outline of the true shape, for drawing it over the cells), the shapes as
 *        a table (`SHAPES`) and the ways of counting a cell as a table (`COUNTS`).
 * Does not own: the grid (Kit.tiling), what an area does to what stands in it, or drawing. Kit.boardGeometry's
 *        templateCells keeps its own rule for the board's template tool (a square counts when its centre is inside).
 *
 * Units: every length is in cells (see kit/tiling.js): a caller whose cells are five feet across divides feet
 * by five. Angles are in radians, 0 pointing east and growing clockwise on a screen whose y grows downwards.
 *
 * @layer models
 * @needs core tiling
 */
(() => {
  /**
   * How many sample points lie along each side of a cell's box when measuring how much of the cell a shape
   * covers. 16 gives 256 points on a square (1 part in 256), enough that no cell near half covered is misjudged,
   * and an even number so that a straight edge through a square's middle covers exactly half of its points.
   */
  const SAMPLES_PER_SIDE = 16;
  /**
   * The most sample points one call to `cells` measures before it refuses with an error. A shape's size may come
   * from another player, and the work grows with its square. 2,560,000 points is 10,000 cells at 16 points a side
   * (a circle of radius 49 with no board given) and takes about a quarter of a second.
   */
  const MOST_POINTS_MEASURED = 2560000;
  /** The finest measuring `share` takes for one cell, in points a side: 1,600 squared is MOST_POINTS_MEASURED. */
  const MOST_SAMPLES_PER_SIDE = 1600;
  /** Cells added to each side of a shape's box when its cells are counted: a box touches the cells on both of its edges. */
  const BOX_RIM_CELLS = 2;
  /** The share of a cell that must be covered for the cell to count under the usual rule: half. */
  const HALF_SHARE = 0.5;
  /** A share this close to 1 counts as the whole cell: room for the rounding of a shape's edge that runs along a cell's side. */
  const WHOLE_SLACK = 1e-9;
  /** A point exactly on a shape's edge counts as inside; this much slack keeps rounding from dropping it. */
  const RIM_SLACK = 1e-9;
  /**
   * The opening of a cone when the caller gives none, in radians: as wide at any distance as it is long to
   * there, so half the opening is the angle whose tangent is one half.
   */
  const DEFAULT_CONE_ANGLE = 2 * Math.atan(0.5);
  /** Straight pieces a curved edge is drawn with by `edge`, when the caller gives none. */
  const EDGE_SEGMENTS = 48;
  /** A full turn, in radians. */
  const FULL_TURN = 2 * Math.PI;

  /**
   * @typedef {{x: number, y: number}} Cell
   * @typedef {{x: number, y: number}} Point
   */
  /**
   * @typedef {Object} Measures   an area's sizes as a shape reads them, in cells and radians
   * @property {number} size        radius of a circle, length of a cone or a line, side of a square
   * @property {number} width       width of a line
   * @property {number} direction   which way a cone or a line points, and how a square is turned
   * @property {number} angle       opening of a cone
   *   Every other field of the area is passed on as given, for a shape of the caller's own (a ring's inner size).
   */
  /**
   * @typedef {Object} AreaShape   one row of SHAPES
   * @property {string} label
   * @property {function(number, number, Measures): boolean} holds  is the point this far east and south of the origin inside the shape?
   * @property {function(Measures): number} reach                   the furthest any point of the shape is from the origin
   * @property {function(Measures, number): Point[]} edge           the shape's outline as offsets from the origin, curves in this many pieces
   */
  /**
   * @typedef {Object} Area   an area a caller lays on a board
   * @property {string|AreaShape} shape   a key of SHAPES, or a row of the caller's own
   * @property {Point} origin             where it starts (cone, line) or its centre (circle, square)
   * @property {number} size              radius of a circle, length of a cone or a line, side of a square, in cells
   * @property {number} [width]           of a line, in cells; default 1
   * @property {number} [direction]       radians; default 0 (east)
   * @property {number} [angle]           opening of a cone in radians; default as wide as it is long
   */

  /** @param {string} message @returns {never} */
  function fail(message) {
    throw new Error('Kit.area: ' + message);
  }

  /** Whether a text is one of a table's own keys (and not a name every object has, such as "toString"). */
  const isKeyOf = (table, key) => typeof key === 'string' && Object.keys(table).includes(key);

  /**
   * A point's offset from the origin, turned so that the area's direction lies along the first axis.
   * @param {number} offsetX
   * @param {number} offsetY
   * @param {number} direction  radians
   * @returns {{along: number, aside: number}} how far along the direction, and how far to its right
   */
  const turned = (offsetX, offsetY, direction) => ({
    along: offsetX * Math.cos(direction) + offsetY * Math.sin(direction),
    aside: -offsetX * Math.sin(direction) + offsetY * Math.cos(direction),
  });
  /** The offset that lies this far along a direction and this far to its right: `turned` undone. */
  const unturned = (along, aside, direction) => ({ x: along * Math.cos(direction) - aside * Math.sin(direction), y: along * Math.sin(direction) + aside * Math.cos(direction) });
  /** Points on an arc of a circle round the origin, as offsets, both ends included. */
  const arc = (radius, fromAngle, toAngle, pieces) => Array.from({ length: pieces + 1 }, (_unused, index) => {
    const angle = fromAngle + ((toAngle - fromAngle) * index) / pieces;
    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
  });

  /**
   * The area shapes by id. Add a row to add a shape; a caller may also hand `cells` a row of its own.
   *
   * Two shapes a rule book may ask for are these with other numbers: a square that starts at the origin and runs
   * one way (a cube laid from one of its faces) is a line as wide as it is long; a square with the origin at one
   * corner is a square whose origin the caller moves half a side along each axis.
   * @type {Object<string, AreaShape>}
   */
  const SHAPES = {
    /** Everything within `size` of the origin, in a straight line. */
    circle: {
      label: 'Circle',
      holds: (offsetX, offsetY, { size }) => Math.hypot(offsetX, offsetY) <= size + RIM_SLACK,
      reach: ({ size }) => size,
      edge: ({ size }, pieces) => arc(size, 0, FULL_TURN, pieces).slice(0, pieces),
    },
    /** A wedge from the origin: within `size` of it and within half of `angle` of the direction. */
    cone: {
      label: 'Cone',
      holds: (offsetX, offsetY, { size, direction, angle }) => {
        const { along, aside } = turned(offsetX, offsetY, direction);
        // The angle test alone keeps out what lies behind the origin, and lets a cone open wider than a half turn.
        return Math.hypot(offsetX, offsetY) <= size + RIM_SLACK && Math.abs(Math.atan2(aside, along)) <= angle / 2 + RIM_SLACK;
      },
      reach: ({ size }) => size,
      edge: ({ size, direction, angle }, pieces) => [{ x: 0, y: 0 }, ...arc(size, direction - angle / 2, direction + angle / 2, pieces)],
    },
    /** A straight strip from the origin: `size` long and `width` wide. */
    line: {
      label: 'Line',
      holds: (offsetX, offsetY, { size, width, direction }) => {
        const { along, aside } = turned(offsetX, offsetY, direction);
        return along >= -RIM_SLACK && along <= size + RIM_SLACK && Math.abs(aside) <= width / 2 + RIM_SLACK;
      },
      reach: ({ size, width }) => Math.hypot(size, width / 2),
      edge: ({ size, width, direction }) => [unturned(0, -width / 2, direction), unturned(size, -width / 2, direction), unturned(size, width / 2, direction), unturned(0, width / 2, direction)],
    },
    /** A square of side `size` with the origin at its centre, turned by the direction. */
    square: {
      label: 'Square',
      holds: (offsetX, offsetY, { size, direction }) => {
        const { along, aside } = turned(offsetX, offsetY, direction);
        return Math.max(Math.abs(along), Math.abs(aside)) <= size / 2 + RIM_SLACK;
      },
      reach: ({ size }) => (size / 2) * Math.SQRT2,
      edge: ({ size, direction }) => [unturned(-size / 2, -size / 2, direction), unturned(size / 2, -size / 2, direction), unturned(size / 2, size / 2, direction), unturned(-size / 2, size / 2, direction)],
    },
  };

  /**
   * @callback CountRule
   * @param {number} share              how much of the cell the shape covers, 0 to 1
   * @param {boolean} isCentreInside    whether the cell's centre is inside the shape
   * @param {Cell} cell
   * @returns {boolean} whether the cell is in the area
   */
  /**
   * The ways of deciding that a cell is in an area, by id. Rule books differ: 'half' (at least half the cell is
   * covered) is the usual one for an area laid from a grid corner; 'centre' asks only whether the cell's centre is
   * inside; 'any' takes every cell the shape touches; 'whole' only the cells it covers entirely.
   * @type {Object<string, CountRule>}
   */
  const COUNTS = {
    half: (share) => share >= HALF_SHARE,
    centre: (_share, isCentreInside) => isCentreInside,
    any: (share) => share > 0,
    whole: (share) => share >= 1 - WHOLE_SLACK,
  };

  /** What each row of COUNTS asks of a cell, in words for a switch or a status line. A game's own rule brings its own words. */
  const COUNT_LABELS = {
    half: 'at least half of a cell covered',
    centre: "a cell's centre covered",
    any: 'any part of a cell covered',
    whole: 'the whole cell covered',
  };

  /**
   * A caller's counting rule as a function: a key of COUNTS, a least share from 0 to 1, or a function of its own.
   * @param {string|number|CountRule} counts
   * @returns {CountRule}
   */
  const countRuleOf = (counts) => {
    if (typeof counts === 'function') return counts;
    if (typeof counts === 'number' && counts >= 0 && counts <= 1) return (share) => share >= counts && share > 0;
    if (isKeyOf(COUNTS, counts)) return COUNTS[counts];
    return fail('counts is ' + JSON.stringify(counts) + '; fix: pass one of ' + Object.keys(COUNTS).join(', ') + ', a least share from 0 to 1, or a function (share, isCentreInside, cell) => boolean');
  };

  /**
   * The shape row an area names: a row of SHAPES by its key, or a row of the caller's own.
   * @param {string|AreaShape} shape
   * @param {string} caller  the function asked, for the error
   * @returns {AreaShape}
   */
  const shapeOf = (shape, caller) => {
    if (typeof shape === 'string' && isKeyOf(SHAPES, shape)) return SHAPES[shape];
    if (shape && typeof shape === 'object' && typeof shape.holds === 'function' && typeof shape.reach === 'function') return shape;
    return fail(caller + ': unknown shape ' + JSON.stringify(shape) + '; fix: use one of ' + Object.keys(SHAPES).join(', ') + ', or pass a row { label, holds, reach, edge } of your own');
  };

  /**
   * An area checked and with its defaults filled in.
   * @param {Area} area
   * @param {string} caller  the function asked, for the error
   * @returns {{shape: AreaShape, origin: Point, measures: Measures}}
   */
  const readArea = (area, caller) => {
    if (!area || typeof area !== 'object') fail(caller + ' needs an area; fix: pass { shape, origin: { x, y }, size }');
    const shape = shapeOf(area.shape, caller);
    const isPoint = !!area.origin && Number.isFinite(area.origin.x) && Number.isFinite(area.origin.y);
    if (!isPoint) fail(caller + ': origin is ' + JSON.stringify(area.origin) + '; fix: pass a point { x, y } in cells');
    if (!Number.isFinite(area.size) || area.size < 0) fail(caller + ': size is ' + area.size + '; fix: pass 0 or more, in cells (divide a distance by what one cell stands for)');
    const width = area.width === undefined ? 1 : area.width;
    if (!Number.isFinite(width) || width < 0) fail(caller + ': width is ' + area.width + '; fix: pass 0 or more, in cells');
    // Every other field of the area goes to the shape as it was given, so a shape of the caller's own can have measures of its own (a ring's inner size).
    const { shape: _shape, origin: _origin, ...ownMeasures } = area;
    return { shape, origin: area.origin, measures: { ...ownMeasures, size: area.size, width, direction: area.direction || 0, angle: area.angle === undefined ? DEFAULT_CONE_ANGLE : area.angle } };
  };

  /**
   * How much of one cell a read area covers: the share of the cell's sample points that lie inside the shape.
   * @returns {number} 0 to 1
   */
  const shareOf = (tiling, cell, { shape, origin, measures }, perSide) => {
    const centre = tiling.centre(cell);
    const offsets = tiling.sampleOffsets(perSide);
    const inside = offsets.filter((offset) => shape.holds(centre.x + offset.x - origin.x, centre.y + offset.y - origin.y, measures)).length;
    return inside / offsets.length;
  };

  /**
   * The box round a read area, in cells, cut to a board when one is given.
   * @param {Object} tiling
   * @param {{shape: AreaShape, origin: Point, measures: Measures}} read
   * @param {{w: number, h: number}|null} board
   * @returns {{x0: number, y0: number, x1: number, y1: number}|null} null when no part of the box is on the board
   */
  const boxOf = (tiling, read, board) => {
    const reach = read.shape.reach(read.measures);
    if (!Number.isFinite(reach) || reach < 0) fail('cells: the shape reaches ' + reach + ' cells; fix: its reach(measures) gives 0 or more, and never Infinity');
    const box = { x0: read.origin.x - reach, y0: read.origin.y - reach, x1: read.origin.x + reach, y1: read.origin.y + reach };
    if (board === null) return box;
    const isBoard = !!board && Number.isInteger(board.w) && Number.isInteger(board.h) && board.w >= 0 && board.h >= 0;
    if (!isBoard) fail('cells: board is ' + JSON.stringify(board) + '; fix: pass { w, h } in whole cells, or leave it out');
    const size = tiling.extent(board.w, board.h);
    const cut = { x0: Math.max(box.x0, 0), y0: Math.max(box.y0, 0), x1: Math.min(box.x1, size.width), y1: Math.min(box.y1, size.height) };
    return cut.x1 < cut.x0 || cut.y1 < cut.y0 ? null : cut;
  };

  /**
   * Refuse a measuring that is not one, or that would take more sample points than the caller allows. The count
   * is worked out from the box before any cell is listed, so a huge size costs nothing.
   * @param {Object} tiling
   * @param {{x0: number, y0: number, x1: number, y1: number}} box
   * @param {number} samplesPerSide
   * @param {number} mostPoints
   * @param {string} caller  the function asked, for the error
   */
  const checkWork = (tiling, box, samplesPerSide, mostPoints, caller) => {
    if (!Number.isInteger(samplesPerSide) || samplesPerSide < 1) fail(caller + ': samplesPerSide is ' + samplesPerSide + '; fix: pass a whole number, 1 or more (the default is ' + SAMPLES_PER_SIDE + ')');
    if (!Number.isFinite(mostPoints) || mostPoints < 1) fail(caller + ': mostPoints is ' + mostPoints + '; fix: pass a number, 1 or more (the default is ' + MOST_POINTS_MEASURED + ')');
    // A box touches every cell it overlaps, so each side counts one cell more than its length.
    const boxCells = ((box.x1 - box.x0 + BOX_RIM_CELLS) * (box.y1 - box.y0 + BOX_RIM_CELLS)) / tiling.cellArea;
    const points = boxCells * samplesPerSide * samplesPerSide;
    if (points > mostPoints) {
      fail(caller + ': the box round this shape holds about ' + Math.round(boxCells) + ' cells, ' + Math.round(points) + ' sample points, and the most is ' + mostPoints + '; fix: pass { board: { w, h } } so only cells on the board are measured, lay a smaller shape, or raise mostPoints');
    }
  };

  /**
   * How much of one cell an area covers.
   * @param {Object} tiling   a Kit.tiling
   * @param {Cell} cell
   * @param {Area} area
   * @param {{samplesPerSide?: number}} [options]  how finely the cell is measured (default 16 points a side)
   * @returns {number} 0 (untouched) to 1 (wholly covered), to within one part in the number of sample points
   * @complexity O(samplesPerSide^2) time
   * @example Kit.area.share(Kit.tiling.square(), { x: 2, y: 0 }, { shape: 'circle', origin: { x: 0, y: 0 }, size: 3 })
   */
  const share = (tiling, cell, area, { samplesPerSide = SAMPLES_PER_SIDE } = {}) => {
    if (!Kit.tiling.isCell(cell)) fail('share: cell is ' + JSON.stringify(cell) + '; fix: pass { x, y } with whole numbers');
    if (!Number.isInteger(samplesPerSide) || samplesPerSide < 1 || samplesPerSide > MOST_SAMPLES_PER_SIDE) fail('share: samplesPerSide is ' + samplesPerSide + '; fix: pass a whole number from 1 to ' + MOST_SAMPLES_PER_SIDE);
    return shareOf(tiling, cell, readArea(area, 'share'), samplesPerSide);
  };

  /**
   * The cells an area covers. Each cell near the shape is measured for how much of it the shape covers, and the
   * counting rule decides whether it is in: by default a cell counts when at least half of it is covered. Cells
   * are not cut to any board unless `inside` is given.
   * @param {Object} tiling                 a Kit.tiling: the same call serves squares and hexagons
   * @param {Area} area
   * @param {Object} [options]
   * @param {string|number|CountRule} [options.counts='half']  a key of COUNTS, a least share (0.25: a quarter covered is enough), or the caller's own rule
   * @param {function(Cell): boolean} [options.inside]   true for cells that may be in the area (on the board, not solid rock)
   * @param {number} [options.samplesPerSide=16]         how finely each cell is measured
   * @param {{w: number, h: number}|null} [options.board]  a board this many cells across and down: cells off it are left out, and are never measured
   * @param {number} [options.mostPoints=2560000]        the most sample points this call may measure (see MOST_POINTS_MEASURED)
   * @returns {Array<{x: number, y: number, share: number}>} row by row, each with the share of it that is covered
   * @throws when the shape, the origin, a size or the counting rule is not one this can read, or the shape's box
   *   holds more cells than mostPoints allows (a size typed by another player must not stall the page), naming the fix
   * @complexity O(c x samplesPerSide^2) time and O(c) space, c = cells in the box round the shape, about (2 x reach + 2)^2
   * @example
   * // A circle of radius 4 cells laid from a grid corner covers 52 squares when half a square is enough.
   * Kit.area.cells(Kit.tiling.square(), { shape: 'circle', origin: { x: 6, y: 6 }, size: 4 }).length
   */
  const cells = (tiling, area, { counts = 'half', inside = () => true, samplesPerSide = SAMPLES_PER_SIDE, board = null, mostPoints = MOST_POINTS_MEASURED } = {}) => {
    const read = readArea(area, 'cells');
    const isCounted = countRuleOf(counts);
    const box = boxOf(tiling, read, board);
    if (box === null) return [];
    checkWork(tiling, box, samplesPerSide, mostPoints, 'cells');
    const isOnBoard = board ? (cell) => cell.x >= 0 && cell.y >= 0 && cell.x < board.w && cell.y < board.h : () => true;
    return tiling
      .cellsTouching(box)
      .filter((cell) => isOnBoard(cell) && inside(cell))
      .map((cell) => {
        const centre = tiling.centre(cell);
        const covered = shareOf(tiling, cell, read, samplesPerSide);
        const isCentreInside = read.shape.holds(centre.x - read.origin.x, centre.y - read.origin.y, read.measures);
        return { cell: { x: cell.x, y: cell.y, share: covered }, isIn: isCounted(covered, isCentreInside, cell) };
      })
      .filter((measured) => measured.isIn)
      .map((measured) => measured.cell);
  };

  /**
   * The ways a point is pulled to the grid before an area is laid from it, by id.
   * @type {Object<string, function(Object, Point): Point>}
   */
  const SNAPS = {
    corner: (tiling, point) => tiling.cornerNear(point),
    centre: (tiling, point) => tiling.centre(tiling.cellAt(point)),
    none: (_tiling, point) => ({ x: point.x, y: point.y }),
  };

  /**
   * Where an area starts when a person points somewhere: the pointed place pulled to the nearest grid corner (the
   * usual origin of an area), to the centre of the cell pointed at, or left where it is.
   * @param {Object} tiling
   * @param {Point} point
   * @param {'corner'|'centre'|'none'} [snap='corner']
   * @returns {Point}
   * @throws when snap is not a key of SNAPS
   * @example Kit.area.origin(Kit.tiling.hex(), pointerOnBoard)   // the nearest corner where three hexagons meet
   */
  const origin = (tiling, point, snap = 'corner') => (isKeyOf(SNAPS, snap) ? SNAPS[snap](tiling, point) : fail('origin: snap is "' + snap + '"; fix: use one of ' + Object.keys(SNAPS).join(', ')));

  /**
   * The outline of the true shape, as points of the board in order round it: what to draw over the cells so a
   * person sees the circle or the cone itself and why each cell is in or out.
   * @param {Area} area
   * @param {{segments?: number}} [options]  straight pieces a curve is drawn with (default 48)
   * @returns {Point[]} empty for a caller's own shape that has no `edge`
   * @complexity O(segments) time and space
   * @example Kit.area.edge({ shape: 'cone', origin: { x: 4, y: 4 }, size: 3, direction: Math.PI / 2 })
   */
  const edge = (area, { segments = EDGE_SEGMENTS } = {}) => {
    const read = readArea(area, 'edge');
    if (typeof read.shape.edge !== 'function') return [];
    return read.shape.edge(read.measures, segments).map((offset) => ({ x: read.origin.x + offset.x, y: read.origin.y + offset.y }));
  };

  Kit.area = { SHAPES, COUNTS, COUNT_LABELS, SNAPS, SAMPLES_PER_SIDE, MOST_POINTS_MEASURED, DEFAULT_CONE_ANGLE, cells, share, origin, edge };
})();
