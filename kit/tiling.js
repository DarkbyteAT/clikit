/**
 * Kit tiling: square and hexagon grids behind one set of questions, so a rule written once (a walk, an area, a
 * reach) works on either kind of board.
 *
 * Owns:  Kit.tiling - `square()` and `hex()`, each a Tiling: where a cell's centre and corners are, which cell a
 *        point lies in, which cells are next to a cell, how many steps apart two cells are, and the grid corner
 *        nearest a point. `of(id)` gives a tiling by name, for a page that lets a person choose a grid (the kit's
 *        made map, Kit.mapMake, is squares only and stores no grid). `heavierLines` says which grid lines of a
 *        square board are the heavier ones, for every view that draws them.
 * Does not own: what a cell holds (Kit.grid), what a step costs (Kit.walk), area shapes (Kit.area) or drawing
 *        (Kit.ui.GridView). A tiling has no size: a board's width and height are the caller's.
 *
 * Units: lengths are in cells. One cell is the distance between the centres of two cells that share a side, on
 * every tiling, so "6 cells away" means the same walk on squares and on hexagons. A cell is { x, y }: a column
 * and a row, whole numbers. On a hexagon board these are offset coordinates, so a board is still a rectangle of
 * w columns and h rows that a Kit.grid holds: with points up, odd rows sit half a cell to the right; with flats
 * up, odd columns sit half a cell down. Cell (0, 0) touches the lines x = 0 and y = 0, as on a square board.
 *
 * @layer models
 * @needs core
 */
(() => {
  /** Half a cell: from a square's side to its centre, and from a hexagon's flat side to its centre. */
  const HALF_CELL = 0.5;
  /**
   * From a hexagon's centre to each of its corners, in cells. The centres of two hexagons that share a side
   * are one cell apart, and that distance is the square root of 3 times this one.
   */
  const HEX_CORNER_DISTANCE = 1 / Math.sqrt(3);
  /** How far apart two rows of hexagons with points up are (or two columns with flats up), in cells. */
  const HEX_ROW_PITCH = 1.5 * HEX_CORNER_DISTANCE;
  /** The area of one hexagon, in square cells: less than a square's 1, because six of them pack closer. */
  const HEX_AREA = Math.sqrt(3) / 2;
  /** Corners of a hexagon. */
  const HEX_CORNERS = 6;
  /** The angle between two corners of a hexagon, seen from its centre, in radians. */
  const HEX_CORNER_TURN = Math.PI / 3;
  /** The angle of a hexagon's first corner, in radians (0 is east, clockwise): straight up with points up, east with flats up. */
  const FIRST_CORNER_ANGLE = { pointy: -Math.PI / 2, flat: 0 };
  /**
   * Decimal places a corner's position is rounded to. Three hexagons share each corner, and working it out from
   * each gives numbers that differ in the sixteenth place; rounded, the corner is one point whichever cell named it.
   */
  const CORNER_DECIMALS = 9;
  /** The four steps to a square's side neighbours and the four to its corner neighbours, as columns and rows. */
  const SQUARE_SIDE_STEPS = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];
  const SQUARE_CORNER_STEPS = [{ x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }, { x: -1, y: -1 }];
  /**
   * The six steps to a hexagon's neighbours in axial coordinates (q, r), the coordinates in which every row of
   * hexagons is straight. Offset coordinates bend every second row, so neighbours are found here and turned back.
   */
  const HEX_AXIAL_STEPS = [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }];

  /**
   * @typedef {{x: number, y: number}} Cell   a column and a row, whole numbers
   * @typedef {{x: number, y: number}} Point  a place on the board, in cells; fractions allowed
   */
  /**
   * @typedef {Object} Neighbour
   * @property {number} x            column of the cell next door
   * @property {number} y            its row
   * @property {boolean} isDiagonal  true for a square's corner neighbour; never true on hexagons
   */
  /**
   * @typedef {Object} Tiling   one kind of grid, as questions about its cells
   * @property {string} id                   'square', 'square-sides', 'hex-pointy' or 'hex-flat'
   * @property {number} sides                sides of a cell: 4 or 6
   * @property {number} cellArea             area of one cell, in square cells
   * @property {function(Cell): Point} centre           the middle of a cell
   * @property {function(Cell): Point[]} corners        a cell's corners in order round it, clockwise on a screen whose y grows downwards
   * @property {function(Point): Cell} cellAt           the cell a point lies in
   * @property {function(Cell): Neighbour[]} neighbours the cells one step away, always in the same order
   * @property {function(Cell, Cell): Cell[]} beside    for a diagonal step between two squares, the two cells it passes between; else none
   * @property {function(Cell, Cell): number} steps     the fewest steps between two cells when nothing is in the way
   * @property {function(Point): Point} cornerNear      the grid corner nearest a point
   * @property {function(number, number): {width: number, height: number}} extent  the size of a board of this many columns and rows, in cells
   * @property {function({x0: number, y0: number, x1: number, y1: number}): Cell[]} cellsTouching  every cell that may touch a box of the board (a few more than do)
   * @property {function(number): Point[]} sampleOffsets  points spread evenly over one cell, as offsets from its centre, for measuring how much of a cell a shape covers
   */

  /** @param {string} message @returns {never} */
  function fail(message) {
    throw new Error('Kit.tiling: ' + message);
  }

  /** Whether a text is one of a table's own keys (and not a name every object has, such as "toString"). */
  const isKeyOf = (table, key) => typeof key === 'string' && Object.keys(table).includes(key);

  /** A number rounded so that one corner worked out from different cells is one value. */
  const roundedCorner = (value) => Number(value.toFixed(CORNER_DECIMALS));

  /**
   * Whether a point is inside a convex shape given as its corners in order.
   * @param {Point} point
   * @param {Point[]} corners  clockwise or anticlockwise, but all one way
   * @returns {boolean} true inside and on the edge
   */
  const isInsideConvex = (point, corners) => {
    const turns = corners.map((corner, index) => {
      const next = corners[(index + 1) % corners.length];
      return (next.x - corner.x) * (point.y - corner.y) - (next.y - corner.y) * (point.x - corner.x);
    });
    return turns.every((turn) => turn >= 0) || turns.every((turn) => turn <= 0);
  };

  /**
   * Points spread evenly over one cell, as offsets from its centre: a square lattice laid over the cell's box,
   * each point in the middle of its own small square, keeping the points that fall inside the cell. Every point
   * has a mirror image through the centre, so a shape covers as much of a cell on one side of itself as the other.
   * @param {Point[]} cornerOffsets  the cell's corners as offsets from its centre
   * @param {number} perSide         lattice points along each side of the cell's box
   * @returns {Point[]}
   * @complexity O(perSide^2) time and space
   */
  const latticeInside = (cornerOffsets, perSide) => {
    const left = Math.min(...cornerOffsets.map((corner) => corner.x)), top = Math.min(...cornerOffsets.map((corner) => corner.y));
    const width = Math.max(...cornerOffsets.map((corner) => corner.x)) - left, height = Math.max(...cornerOffsets.map((corner) => corner.y)) - top;
    const places = Array.from({ length: perSide }, (_unused, index) => (index + HALF_CELL) / perSide);
    return places.flatMap((down) => places.map((across) => ({ x: left + across * width, y: top + down * height }))).filter((offset) => isInsideConvex(offset, cornerOffsets));
  };

  /**
   * Keeps one list of sample offsets for each lattice size asked for, since every cell of a tiling is the same shape.
   * @param {Point[]} cornerOffsets
   * @returns {function(number): Point[]}
   */
  const sampleOffsetsOf = (cornerOffsets) => {
    const bySize = new Map();
    return (perSide) => {
      if (!Number.isInteger(perSide) || perSide < 1) fail('sampleOffsets(perSide) got ' + perSide + '; fix: pass a whole number of points a side, 1 or more');
      if (!bySize.has(perSide)) bySize.set(perSide, latticeInside(cornerOffsets, perSide));
      return bySize.get(perSide);
    };
  };

  /** Every cell of a rectangle of columns and rows, row by row. */
  const cellsOfRange = (firstX, firstY, lastX, lastY) => {
    const columns = Array.from({ length: Math.max(0, lastX - firstX + 1) }, (_unused, index) => firstX + index);
    const rows = Array.from({ length: Math.max(0, lastY - firstY + 1) }, (_unused, index) => firstY + index);
    return rows.flatMap((y) => columns.map((x) => ({ x, y })));
  };

  /**
   * A grid of squares. Cell (3, 2) covers x from 3 to 4 and y from 2 to 3, as on Kit.ui.Board.
   * @param {{diagonals?: boolean}} [options]  diagonals: whether a step may go to a corner neighbour (default true:
   *   eight neighbours; false: four, for a game that moves by sides only)
   * @returns {Tiling}
   * @complexity every method is O(1) time and space, except cellsTouching (O(cells the box touches)) and
   *   sampleOffsets (O(perSide^2) the first time a size is asked for, O(1) after)
   * @example
   * const squares = Kit.tiling.square();
   * squares.steps({ x: 0, y: 0 }, { x: 3, y: 2 })   // 3: three steps, two of them diagonal
   */
  const square = ({ diagonals = true } = {}) => {
    if (typeof diagonals !== 'boolean') fail('square({ diagonals }) got ' + diagonals + '; fix: pass true or false');
    const cornerOffsets = [{ x: -HALF_CELL, y: -HALF_CELL }, { x: HALF_CELL, y: -HALF_CELL }, { x: HALF_CELL, y: HALF_CELL }, { x: -HALF_CELL, y: HALF_CELL }];
    const centre = (cell) => ({ x: cell.x + HALF_CELL, y: cell.y + HALF_CELL });
    const stepsTaken = diagonals ? [...SQUARE_SIDE_STEPS.map((step) => ({ ...step, isDiagonal: false })), ...SQUARE_CORNER_STEPS.map((step) => ({ ...step, isDiagonal: true }))] : SQUARE_SIDE_STEPS.map((step) => ({ ...step, isDiagonal: false }));
    return {
      id: diagonals ? 'square' : 'square-sides',
      sides: 4,
      cellArea: 1,
      centre,
      corners: (cell) => cornerOffsets.map((offset) => ({ x: cell.x + HALF_CELL + offset.x, y: cell.y + HALF_CELL + offset.y })),
      cellAt: (point) => ({ x: Math.floor(point.x), y: Math.floor(point.y) }),
      neighbours: (cell) => stepsTaken.map((step) => ({ x: cell.x + step.x, y: cell.y + step.y, isDiagonal: step.isDiagonal })),
      // A diagonal step passes between the two cells that share a side with both ends.
      beside: (from, to) => (from.x !== to.x && from.y !== to.y ? [{ x: to.x, y: from.y }, { x: from.x, y: to.y }] : []),
      steps: (from, to) => {
        const across = Math.abs(to.x - from.x), down = Math.abs(to.y - from.y);
        return diagonals ? Math.max(across, down) : across + down;
      },
      cornerNear: (point) => ({ x: Math.round(point.x), y: Math.round(point.y) }),
      extent: (columns, rows) => ({ width: columns, height: rows }),
      cellsTouching: (box) => cellsOfRange(Math.floor(box.x0), Math.floor(box.y0), Math.ceil(box.x1) - 1, Math.ceil(box.y1) - 1),
      sampleOffsets: sampleOffsetsOf(cornerOffsets),
    };
  };

  /** A whole number halved and rounded down, also for negative numbers: how far an offset row or column has drifted from the straight axial one. */
  const halvedDown = (whole) => (whole - (whole & 1)) / 2;

  /**
   * The two ways hexagons are laid, by which part of a hexagon is up. Each says how a cell's column and row become
   * axial coordinates and back, and where an axial cell's centre is. 'pointy' shifts odd rows right; 'flat'
   * shifts odd columns down.
   */
  const HEX_LAYOUTS = {
    pointy: {
      toAxial: (cell) => ({ q: cell.x - halvedDown(cell.y), r: cell.y }),
      toCell: (axial) => ({ x: axial.q + halvedDown(axial.r), y: axial.r }),
      centreOfAxial: (axial) => ({ x: HALF_CELL + axial.q + axial.r / 2, y: HEX_CORNER_DISTANCE + HEX_ROW_PITCH * axial.r }),
      axialAt: (point) => {
        const axialRow = (point.y - HEX_CORNER_DISTANCE) / HEX_ROW_PITCH;
        return { q: point.x - HALF_CELL - axialRow / 2, r: axialRow };
      },
      extent: (columns, rows) => ({ width: columns + (rows > 1 ? HALF_CELL : 0), height: rows > 0 ? HEX_ROW_PITCH * (rows - 1) + 2 * HEX_CORNER_DISTANCE : 0 }),
    },
    flat: {
      toAxial: (cell) => ({ q: cell.x, r: cell.y - halvedDown(cell.x) }),
      toCell: (axial) => ({ x: axial.q, y: axial.r + halvedDown(axial.q) }),
      centreOfAxial: (axial) => ({ x: HEX_CORNER_DISTANCE + HEX_ROW_PITCH * axial.q, y: HALF_CELL + axial.r + axial.q / 2 }),
      axialAt: (point) => {
        const axialColumn = (point.x - HEX_CORNER_DISTANCE) / HEX_ROW_PITCH;
        return { q: axialColumn, r: point.y - HALF_CELL - axialColumn / 2 };
      },
      extent: (columns, rows) => ({ width: columns > 0 ? HEX_ROW_PITCH * (columns - 1) + 2 * HEX_CORNER_DISTANCE : 0, height: rows + (columns > 1 ? HALF_CELL : 0) }),
    },
  };

  /**
   * Fractional axial coordinates rounded to the hexagon they lie in. A third coordinate, s = -q - r, makes the three
   * add up to nothing; each is rounded, and the one that moved furthest is put right from the other two, which is
   * what keeps a point near a hexagon's edge in the right hexagon.
   * @param {{q: number, r: number}} axial
   * @returns {{q: number, r: number}} whole numbers
   */
  const roundedAxial = (axial) => {
    const third = -axial.q - axial.r;
    const wholeQ = Math.round(axial.q), wholeR = Math.round(axial.r), wholeS = Math.round(third);
    const movedQ = Math.abs(wholeQ - axial.q), movedR = Math.abs(wholeR - axial.r), movedS = Math.abs(wholeS - third);
    if (movedQ > movedR && movedQ > movedS) return { q: -wholeR - wholeS, r: wholeR };
    if (movedR > movedS) return { q: wholeQ, r: -wholeQ - wholeS };
    return { q: wholeQ, r: wholeR };
  };

  /**
   * A grid of hexagons.
   * @param {{top?: 'pointy'|'flat'}} [options]  which part of a hexagon is up (default 'pointy')
   * @returns {Tiling}
   * @throws when top is neither 'pointy' nor 'flat'
   * @complexity every method is O(1) time and space, except cellsTouching (O(cells the box touches)) and
   *   sampleOffsets (O(perSide^2) the first time a size is asked for, O(1) after)
   * @example
   * const hexes = Kit.tiling.hex({ top: 'flat' });
   * hexes.neighbours({ x: 2, y: 2 }).length   // 6
   */
  const hex = ({ top = 'pointy' } = {}) => {
    const layout = isKeyOf(HEX_LAYOUTS, top) ? HEX_LAYOUTS[top] : fail('hex({ top }) got "' + top + '"; fix: pass "pointy" or "flat"');
    const cornerOffsets = Array.from({ length: HEX_CORNERS }, (_unused, index) => {
      const angle = FIRST_CORNER_ANGLE[top] + index * HEX_CORNER_TURN;
      return { x: HEX_CORNER_DISTANCE * Math.cos(angle), y: HEX_CORNER_DISTANCE * Math.sin(angle) };
    });
    const centre = (cell) => layout.centreOfAxial(layout.toAxial(cell));
    const corners = (cell) => {
      const middle = centre(cell);
      return cornerOffsets.map((offset) => ({ x: roundedCorner(middle.x + offset.x), y: roundedCorner(middle.y + offset.y) }));
    };
    const cellAt = (point) => layout.toCell(roundedAxial(layout.axialAt(point)));
    const distanceTo = (point) => (corner) => Math.hypot(corner.x - point.x, corner.y - point.y);
    return {
      id: 'hex-' + top,
      sides: HEX_CORNERS,
      cellArea: HEX_AREA,
      centre,
      corners,
      cellAt,
      neighbours: (cell) => {
        const axial = layout.toAxial(cell);
        return HEX_AXIAL_STEPS.map((step) => ({ ...layout.toCell({ q: axial.q + step.q, r: axial.r + step.r }), isDiagonal: false }));
      },
      beside: () => [],
      steps: (from, to) => {
        const first = layout.toAxial(from), second = layout.toAxial(to);
        const alongQ = second.q - first.q, alongR = second.r - first.r;
        return (Math.abs(alongQ) + Math.abs(alongR) + Math.abs(alongQ + alongR)) / 2;
      },
      // Every point of a hexagon is nearer one of its own corners than any other cell's, so the cell's six are enough.
      cornerNear: (point) => {
        const own = corners(cellAt(point));
        const distances = own.map(distanceTo(point));
        return own[distances.indexOf(Math.min(...distances))];
      },
      extent: layout.extent,
      // The cells under the box's corners bound its columns and rows; one more all round takes in the half-cell shifts.
      cellsTouching: (box) => {
        const under = [{ x: box.x0, y: box.y0 }, { x: box.x1, y: box.y0 }, { x: box.x0, y: box.y1 }, { x: box.x1, y: box.y1 }].map(cellAt);
        const xs = under.map((cell) => cell.x), ys = under.map((cell) => cell.y);
        return cellsOfRange(Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1);
      },
      sampleOffsets: sampleOffsetsOf(cornerOffsets),
    };
  };

  /**
   * Which boundaries along a row of square cells are drawn heavier when a page asks for a heavier grid line every
   * so many cells: every "every"th boundary, counted from the first edge. The two edges are left out: an edge is
   * the board's outline, not a line between cells. Every view that draws such lines asks this, so they agree.
   * @param {number} count   cells along the row (columns for upright lines, rows for level ones), a whole number, 0 or more
   * @param {number} every   cells between heavier lines, a whole number; 0 for none
   * @returns {number[]} boundaries in order; boundary n has n cells before it
   * @throws when count or every is not a whole number, 0 or more, naming the fix
   * @complexity O(count / every) time and space
   * @example Kit.tiling.heavierLines(12, 5)   // [5, 10]
   * @example Kit.tiling.heavierLines(10, 5)   // [5]: boundary 10 is the far edge
   */
  const heavierLines = (count, every) => {
    if (!Number.isInteger(count) || count < 0) throw new Error('Kit.tiling.heavierLines: count is ' + count + '; fix: pass how many cells lie along the row, a whole number, 0 or more');
    if (!Number.isInteger(every) || every < 0) throw new Error('Kit.tiling.heavierLines: every is ' + every + '; fix: pass a whole number of cells, or 0 for no heavier line');
    if (every === 0) return [];
    const linesInside = Math.max(0, Math.ceil(count / every) - 1);
    return Array.from({ length: linesInside }, (_unused, index) => (index + 1) * every);
  };

  /**
   * The tilings by name, for a page that lets a person choose a grid. Add a row to add a grid.
   * @type {Object<string, function(): Tiling>}
   */
  const KINDS = {
    square: () => square(),
    'square-sides': () => square({ diagonals: false }),
    'hex-pointy': () => hex({ top: 'pointy' }),
    'hex-flat': () => hex({ top: 'flat' }),
  };

  /** What each row of KINDS is called, in words for a switch. A grid a game adds brings its own words. */
  const LABELS = {
    square: 'Squares',
    'square-sides': 'Squares, sides only',
    'hex-pointy': 'Hexagons, points up',
    'hex-flat': 'Hexagons, flat up',
  };

  /**
   * A tiling by name.
   * @param {string} id  a key of Kit.tiling.KINDS
   * @returns {Tiling}
   * @throws when no tiling has that name, listing the names there are
   * @example Kit.tiling.of('hex-flat').neighbours({ x: 4, y: 4 })   // the six cells round it
   */
  const of = (id) => (isKeyOf(KINDS, id) ? KINDS[id]() : fail('of("' + id + '"): no such tiling; fix: use one of ' + Object.keys(KINDS).join(', ')));

  /**
   * A text that names one cell, for a Set or a Map of cells.
   * @param {Cell} cell
   * @returns {string}
   * @example new Set(cells.map(Kit.tiling.keyOf)).has(Kit.tiling.keyOf({ x: 3, y: 2 }))
   */
  const keyOf = (cell) => cell.x + ',' + cell.y;

  /**
   * Whether a value is a cell: a column and a row that are both whole numbers.
   * @param {*} value
   * @returns {boolean}
   */
  const isCell = (value) => !!value && Number.isInteger(value.x) && Number.isInteger(value.y);

  Kit.tiling = { KINDS, LABELS, square, hex, of, keyOf, isCell, heavierLines };
})();
