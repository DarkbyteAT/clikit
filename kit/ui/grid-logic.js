/**
 * Kit ui grid logic: the sums a drawn grid needs, as pure functions, so they run in node and are tested there.
 *
 * Owns:  `Kit.uiLogic` members for a grid drawn as one SVG picture (kit/ui/grid-view.js): the board's size in
 *        cells and its viewBox, every cell of the board, a cell's corners and a walk's centres as SVG points text,
 *        the keyboard cursor's moves, the point and the cell under a pointer, the part of a walk past its budget,
 *        a fill written as a token name or a colour, the words that name a cell, and which boundaries take a
 *        heavier line every so many cells, with those lines as segments on squares.
 * Does not own: any element or event (kit/ui/grid-view.js applies these to the page), the grid's geometry
 *        (Kit.tiling, which this reads through the tiling it is handed), walks (Kit.walk) or areas (Kit.area).
 *
 * Units: lengths are in cells, as in kit/tiling.js; a viewBox and every point text are in cells too. Pixels appear
 * only in `gridPointOf`, which turns a place in the window into a point of the board.
 *
 * @layer models
 * @needs core ui/logic tiling
 */
(() => {
  /** Decimal places a point keeps in SVG points text: a thousandth of a cell is far below a pixel at any size the grid is drawn. */
  const POINT_DECIMALS = 3;

  /**
   * The keys that move the keyboard cursor, each as a step in columns and rows. Home and End are not steps: they go
   * to the ends of the cursor's row (see gridCursorMoved).
   * @type {Object<string, {x: number, y: number}>}
   */
  const GRID_CURSOR_STEPS = {
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
  };

  /** Every key gridCursorMoved answers; any other key gets null, so a view lets the key go on. */
  const GRID_CURSOR_KEYS = [...Object.keys(GRID_CURSOR_STEPS), 'Home', 'End'];

  /**
   * @typedef {{x: number, y: number}} Cell   a column and a row, whole numbers
   * @typedef {{x: number, y: number}} Point  a place on the board, in cells; fractions allowed
   * @typedef {{x: number, y: number, width: number, height: number}} Area  a box in cells: its top-left corner and its size
   * @typedef {{left: number, top: number, width: number, height: number}} ScreenBox  an element's box in the window, CSS pixels (getBoundingClientRect)
   */
  /**
   * @typedef {Object} PathStep   one cell of a walk as a page hands it in (Kit.walk.plan(...).steps)
   * @property {number} x
   * @property {number} y
   * @property {boolean} [isOverBudget]  true when the walk as far as this cell costs more than the budget
   */
  /**
   * @typedef {Object} PathLabel   the words drawn on one step (Kit.walk.labels(...))
   * @property {number} x
   * @property {number} y
   * @property {string} text
   * @property {boolean} [isOverBudget]
   */

  /** @param {string} name the function asked @param {string} message @returns {never} */
  function fail(name, message) {
    throw new Error('Kit.uiLogic.' + name + ': ' + message);
  }

  /** A number rounded for points text, with no trailing zeros. */
  const rounded = (value) => Number(value.toFixed(POINT_DECIMALS));

  /** One point as SVG writes it: "x,y". */
  const pointText = (point) => rounded(point.x) + ',' + rounded(point.y);

  /**
   * Throws unless the board's size is whole numbers of columns and rows, one or more.
   * @param {string} name the function asked
   * @param {number} columns
   * @param {number} rows
   */
  const requireBoard = (name, columns, rows) => {
    if (!Number.isInteger(columns) || columns < 1) fail(name, 'columns is ' + columns + '; fix: pass a whole number of columns, 1 or more');
    if (!Number.isInteger(rows) || rows < 1) fail(name, 'rows is ' + rows + '; fix: pass a whole number of rows, 1 or more');
  };

  /** Throws unless the tiling answers the questions a drawn grid asks. */
  const requireTiling = (name, tiling) => {
    const asks = ['extent', 'corners', 'centre', 'cellAt', 'neighbours'];
    if (!tiling || asks.some((ask) => typeof tiling[ask] !== 'function')) fail(name, 'the tiling is not a Kit.tiling; fix: pass Kit.tiling.square(), Kit.tiling.hex() or Kit.tiling.of(id)');
  };

  /**
   * Whether a cell lies on a board of this many columns and rows.
   * @param {number} columns
   * @param {number} rows
   * @param {Cell} cell
   * @returns {boolean}
   */
  const gridIsOnBoard = (columns, rows, cell) => Kit.tiling.isCell(cell) && cell.x >= 0 && cell.y >= 0 && cell.x < columns && cell.y < rows;

  /**
   * The size of a board of this many columns and rows, in cells: what the tiling says it covers.
   * @param {Object} tiling  a Kit.tiling
   * @param {number} columns
   * @param {number} rows
   * @returns {{width: number, height: number}} in cells
   * @throws when the tiling is not a tiling or the size is not whole numbers of 1 or more
   * @example Kit.uiLogic.gridBox(Kit.tiling.hex(), 12, 9)   // { width: 12.5, height: 7.79... }
   */
  const gridBox = (tiling, columns, rows) => {
    requireTiling('gridBox', tiling);
    requireBoard('gridBox', columns, rows);
    return tiling.extent(columns, rows);
  };

  /**
   * The area an SVG of the board shows: the board with a margin all round, so the outer edges and a cursor drawn on
   * an edge cell are not cut off.
   * @param {Object} tiling
   * @param {number} columns
   * @param {number} rows
   * @param {number} margin  in cells, 0 or more
   * @returns {Area}
   * @throws when the margin is not a number of 0 or more
   */
  const gridViewBoxArea = (tiling, columns, rows, margin) => {
    if (!Number.isFinite(margin) || margin < 0) fail('gridViewBoxArea', 'margin is ' + margin + '; fix: pass 0 or more, in cells');
    const box = gridBox(tiling, columns, rows);
    return { x: -margin, y: -margin, width: rounded(box.width + 2 * margin), height: rounded(box.height + 2 * margin) };
  };

  /**
   * The viewBox text of an SVG of the board (see gridViewBoxArea).
   * @param {Object} tiling
   * @param {number} columns
   * @param {number} rows
   * @param {number} margin  in cells
   * @returns {string} "x y width height"
   * @example Kit.uiLogic.gridViewBox(Kit.tiling.square(), 12, 9, 0.1)   // "-0.1 -0.1 12.2 9.2"
   */
  const gridViewBox = (tiling, columns, rows, margin) => {
    const area = gridViewBoxArea(tiling, columns, rows, margin);
    return [area.x, area.y, area.width, area.height].join(' ');
  };

  /**
   * Every cell of a board, row by row.
   * @param {number} columns
   * @param {number} rows
   * @returns {Cell[]}
   * @complexity O(columns x rows) time and space
   */
  const gridCells = (columns, rows) => {
    requireBoard('gridCells', columns, rows);
    const columnList = Array.from({ length: columns }, (_unused, index) => index);
    return Array.from({ length: rows }, (_unused, y) => columnList.map((x) => ({ x, y }))).flat();
  };

  /**
   * A cell's corners as SVG points text, for a polygon.
   * @param {Object} tiling
   * @param {Cell} cell
   * @returns {string} "x,y x,y ...", in cells
   * @complexity O(sides) time
   */
  const gridPolygon = (tiling, cell) => {
    if (!Kit.tiling.isCell(cell)) fail('gridPolygon', 'cell is ' + JSON.stringify(cell) + '; fix: pass { x, y } with whole numbers');
    return tiling.corners(cell).map(pointText).join(' ');
  };

  /**
   * A line through the centres of cells, as SVG points text, for a polyline.
   * @param {Object} tiling
   * @param {Cell[]} cells  in the order the line goes
   * @returns {string} "x,y x,y ...", in cells; empty for no cells
   * @complexity O(cells) time and space
   */
  const gridPathPoints = (tiling, cells) => cells.map((cell) => pointText(tiling.centre(cell))).join(' ');

  /**
   * Points of the board as SVG points text, for a closed outline (Kit.area.edge gives these).
   * @param {Point[]} points
   * @returns {string}
   * @complexity O(points) time and space
   */
  const gridOutlinePoints = (points) => points.map(pointText).join(' ');

  /**
   * Where the keyboard cursor starts when there is none yet: the cell at the middle of the board.
   * @param {number} columns
   * @param {number} rows
   * @returns {Cell}
   */
  const gridCursorStart = (columns, rows) => {
    requireBoard('gridCursorStart', columns, rows);
    return { x: Math.floor((columns - 1) / 2), y: Math.floor((rows - 1) / 2) };
  };

  /** A cell pulled onto the board: a cursor left off it by a board that shrank comes back to the nearest edge. */
  const keptOnBoard = (columns, rows, cell) => ({ x: Math.min(columns - 1, Math.max(0, cell.x)), y: Math.min(rows - 1, Math.max(0, cell.y)) });

  /**
   * The neighbour an arrow means when the cell one column or row along is not a neighbour on this tiling: the one
   * whose centre lies most nearly in the arrow's direction, the first in the tiling's own order on a tie.
   * No tiling of Kit.tiling.KINDS needs this; it keeps the rule whole for a tiling added later.
   * @returns {Cell}
   */
  const nearestNeighbourToward = (tiling, cell, step) => {
    const middle = tiling.centre(cell);
    const leaning = (neighbour) => {
      const centre = tiling.centre(neighbour);
      const across = centre.x - middle.x, down = centre.y - middle.y;
      return (across * step.x + down * step.y) / Math.hypot(across, down);
    };
    const best = tiling.neighbours(cell).reduce((chosen, neighbour) => (chosen === null || leaning(neighbour) > leaning(chosen) ? neighbour : chosen), null);
    return { x: best.x, y: best.y };
  };

  /** Whether one cell is among another's neighbours on a tiling. */
  const isNeighbour = (tiling, cell, other) => tiling.neighbours(cell).some((neighbour) => neighbour.x === other.x && neighbour.y === other.y);

  /**
   * Where a key moves the keyboard cursor.
   *
   * The rule: an arrow moves the cursor one column (Left, Right) or one row (Up, Down). On every tiling of
   * Kit.tiling.KINDS that cell is always a neighbour: on hexagons with points up, Up and Down keep the column, so
   * holding Up goes up the board in a zigzag between the two cells above; with flat sides up, Left and Right keep the
   * row, so holding Right zigzags along it. The choice is made by the cell's column and row alone, so it is the same
   * every time. If a tiling did not count that cell as a neighbour, the arrow would take the neighbour lying most
   * nearly its way. At the board's edge the cursor stays where it is. Home and End go to the first and the last cell
   * of the cursor's row. With no cursor yet, any of these keys puts it in the middle of the board.
   * @param {Object} tiling
   * @param {number} columns
   * @param {number} rows
   * @param {Cell|null} cell  where the cursor is now; one off the board is first brought onto it
   * @param {string} key      a KeyboardEvent key ('ArrowLeft', 'Home' ...)
   * @returns {Cell|null} a cell on the board, the same cell or a neighbour for an arrow; null for a key this does not answer
   * @complexity O(sides) time
   * @example Kit.uiLogic.gridCursorMoved(Kit.tiling.hex(), 12, 9, { x: 3, y: 4 }, 'ArrowUp')   // { x: 3, y: 3 }
   */
  const gridCursorMoved = (tiling, columns, rows, cell, key) => {
    requireTiling('gridCursorMoved', tiling);
    requireBoard('gridCursorMoved', columns, rows);
    if (!GRID_CURSOR_KEYS.includes(key)) return null;
    if (!cell) return gridCursorStart(columns, rows);
    if (!Kit.tiling.isCell(cell)) fail('gridCursorMoved', 'cell is ' + JSON.stringify(cell) + '; fix: pass { x, y } with whole numbers, or null');
    const here = keptOnBoard(columns, rows, cell);
    if (key === 'Home') return { x: 0, y: here.y };
    if (key === 'End') return { x: columns - 1, y: here.y };
    const step = GRID_CURSOR_STEPS[key];
    const along = { x: here.x + step.x, y: here.y + step.y };
    const next = isNeighbour(tiling, here, along) ? along : nearestNeighbourToward(tiling, here, step);
    return gridIsOnBoard(columns, rows, next) ? next : here;
  };

  /**
   * The point of the board under a place in the window. An SVG with a viewBox is drawn as large as fits its box and
   * centred in it, keeping its shape (preserveAspectRatio "xMidYMid meet", the default), and this undoes that.
   * @param {ScreenBox} box       the element's box in the window, CSS pixels
   * @param {Area} viewBox        the viewBox, in cells (an SVG element's viewBox.baseVal has these fields)
   * @param {number} clientX      CSS pixels from the window's left
   * @param {number} clientY      CSS pixels from the window's top
   * @returns {Point|null} in cells; null when the element has no size (it is hidden)
   * @example Kit.uiLogic.gridPointOf(svg.getBoundingClientRect(), svg.viewBox.baseVal, event.clientX, event.clientY)
   */
  const gridPointOf = (box, viewBox, clientX, clientY) => {
    if (!box || !viewBox || !(box.width > 0) || !(box.height > 0) || !(viewBox.width > 0) || !(viewBox.height > 0)) return null;
    const scale = Math.min(box.width / viewBox.width, box.height / viewBox.height);
    // The picture is centred in its box, so the space it leaves is shared equally on both sides.
    const leftOver = (box.width - viewBox.width * scale) / 2;
    const topOver = (box.height - viewBox.height * scale) / 2;
    return { x: viewBox.x + (clientX - box.left - leftOver) / scale, y: viewBox.y + (clientY - box.top - topOver) / scale };
  };

  /**
   * The cell of the board a point lies in.
   * @param {Object} tiling
   * @param {number} columns
   * @param {number} rows
   * @param {Point|null} point  in cells
   * @returns {Cell|null} null off the board (in the margin, between the half-cell shifts of a hexagon board's edge) or with no point
   * @complexity O(1) time
   */
  const gridCellUnder = (tiling, columns, rows, point) => {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    const cell = tiling.cellAt(point);
    return gridIsOnBoard(columns, rows, cell) ? { x: cell.x, y: cell.y } : null;
  };

  /** A text that names a cell, for comparing cells handed in by different callers. */
  const keyOfCell = (cell) => cell.x + ',' + cell.y;

  /**
   * A walk split where it passes its budget: the part within it, and the part past it. The second part starts on the
   * last cell within the budget, so the two lines meet. A step is past the budget when it says so, or when a label on
   * the same cell says so.
   * @param {{steps: PathStep[], labels?: PathLabel[]}} path
   * @returns {{within: Cell[], beyond: Cell[]}} beyond is empty for a walk within its budget
   * @complexity O(steps + labels) time and space
   * @example Kit.uiLogic.gridPathParts({ steps: plan.steps })   // { within: [...], beyond: [...] }
   */
  const gridPathParts = (path) => {
    if (!path || !Array.isArray(path.steps)) fail('gridPathParts', 'path is ' + JSON.stringify(path) + '; fix: pass { steps: [{ x, y }, ...], labels? }');
    const overLabels = new Set((path.labels || []).filter((label) => label.isOverBudget).map(keyOfCell));
    const isOver = (step) => step.isOverBudget === true || overLabels.has(keyOfCell(step));
    const firstOver = path.steps.findIndex(isOver);
    const cells = path.steps.map((step) => ({ x: step.x, y: step.y }));
    if (firstOver === -1) return { within: cells, beyond: [] };
    return { within: cells.slice(0, firstOver), beyond: cells.slice(Math.max(0, firstOver - 1)) };
  };

  /**
   * A fill as CSS writes it: a token name ("--panel") becomes var(--panel); anything else is taken as a CSS colour.
   * @param {string|undefined} fill
   * @returns {string|null} null with no fill
   */
  const gridFillOf = (fill) => {
    if (fill === undefined || fill === null || fill === '') return null;
    if (typeof fill !== 'string') fail('gridFillOf', 'fill is ' + JSON.stringify(fill) + '; fix: pass a token name such as "--panel" or a CSS colour');
    return fill.startsWith('--') ? 'var(' + fill + ')' : fill;
  };

  /**
   * The words that place a cell, counted from one as a person counts: "Row 3, column 4".
   * @param {Cell} cell
   * @returns {string}
   */
  const gridCellWords = (cell) => 'Row ' + (cell.y + 1) + ', column ' + (cell.x + 1);

  /** Corners a square has: a tiling whose cells have this many has straight lines between its rows and its columns. */
  const SQUARE_CORNER_COUNT = 4;

  /**
   * Throws unless "every" is a whole number of cells, 0 or more (0: no heavier line).
   * @param {string} name   the member asking, for the error
   * @param {*} every
   */
  const requireEvery = (name, every) => {
    if (!Number.isInteger(every) || every < 0) fail(name, 'every is ' + JSON.stringify(every) + '; fix: pass a whole number of cells, 0 or more (0 for no heavier line)');
  };

  /**
   * Which boundaries between cells take the heavier line drawn every so many cells: counted from the board's first
   * column and first row, a boundary after every "every" columns (or rows), inside the board. The board's own edge
   * is not one: it is the edge, not a line between cells.
   * @param {number} columns
   * @param {number} rows
   * @param {number} every  a whole number of cells; 0 means none
   * @returns {{columns: number[], rows: number[]}} each the number of columns (rows) that lie before the line
   * @throws when the size or "every" is not a whole number in range, naming the fix
   * @complexity O(columns + rows) time and space
   * @example Kit.uiLogic.gridMajorBoundaries(12, 9, 5)   // { columns: [5, 10], rows: [5] }
   */
  const gridMajorBoundaries = (columns, rows, every) => {
    requireBoard('gridMajorBoundaries', columns, rows);
    requireEvery('gridMajorBoundaries', every);
    if (every === 0) return { columns: [], rows: [] };
    const multiplesBelow = (count) => Array.from({ length: Math.ceil(count / every) - 1 }, (_unused, index) => (index + 1) * every);
    return { columns: multiplesBelow(columns), rows: multiplesBelow(rows) };
  };

  /**
   * The heavier lines as segments in cells, for a tiling whose rows and columns meet in straight lines (squares).
   * Hexagons have none: a line between two rows of hexagons zigzags along their sides and a column of them is not
   * straight, so a heavier line there would be a different drawing (an outline of a region), not a grid line. On
   * hexagons this asks nothing and gives no segments, so a page may pass the same option for every grid.
   * @param {Object} tiling   a Kit.tiling
   * @param {number} columns
   * @param {number} rows
   * @param {number} every    a whole number of cells; 0 means none
   * @returns {Array<{id: string, x1: number, y1: number, x2: number, y2: number}>} id names it, "column 5" or "row 5"
   * @throws when the tiling, the size or "every" is not one it can use, naming the fix
   * @complexity O(columns + rows) time and space
   * @example Kit.uiLogic.gridMajorLines(Kit.tiling.square(), 12, 9, 5).length   // 3
   */
  const gridMajorLines = (tiling, columns, rows, every) => {
    requireTiling('gridMajorLines', tiling);
    const boundaries = gridMajorBoundaries(columns, rows, every);
    if (tiling.corners({ x: 0, y: 0 }).length !== SQUARE_CORNER_COUNT) return [];
    // A square's corners give where its sides are, so the lines follow the tiling's own size of cell.
    const left = (cell) => Math.min(...tiling.corners(cell).map((corner) => corner.x));
    const top = (cell) => Math.min(...tiling.corners(cell).map((corner) => corner.y));
    const box = gridBox(tiling, columns, rows);
    const columnLine = (count) => ({ id: 'column ' + count, x1: left({ x: count, y: 0 }), y1: 0, x2: left({ x: count, y: 0 }), y2: box.height });
    const rowLine = (count) => ({ id: 'row ' + count, x1: 0, y1: top({ x: 0, y: count }), x2: box.width, y2: top({ x: 0, y: count }) });
    return [...boundaries.columns.map(columnLine), ...boundaries.rows.map(rowLine)];
  };

  Object.assign(Kit.uiLogic, {
    GRID_CURSOR_KEYS,
    gridIsOnBoard,
    gridBox,
    gridViewBoxArea,
    gridViewBox,
    gridCells,
    gridPolygon,
    gridPathPoints,
    gridOutlinePoints,
    gridCursorStart,
    gridCursorMoved,
    gridPointOf,
    gridCellUnder,
    gridPathParts,
    gridFillOf,
    gridCellWords,
    gridMajorBoundaries,
    gridMajorLines,
  });
})();
