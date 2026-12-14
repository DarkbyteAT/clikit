/**
 * Kit board geometry: the questions a flat tabletop board is asked about points, cells, pieces and ink.
 *
 * Owns:  the cell under a point and snapping a point to the grid; where pieces are drawn (large ones, and several
 *        on one cell), which piece is under a point and which a press means (the nearest within reach of a piece drawn
 *        smaller than a fingertip); distance along a ruler or a walked path in a table's own
 *        units and rule; the cells an area template covers (cone, circle, line, square); which marks a point
 *        touches and which of them a person may erase; the door under a point; which pieces a person may move;
 *        the outline of any set of cells (closed loops along its outer edge and round its holes), a loop moved
 *        into its set, and where the label chips of several such sets go so that none covers another.
 *        On a board that names a `tiling` ('hex-pointy', 'hex-flat') the same questions are asked of hexagons: the
 *        functions that take a `tiling` last answer for it (a Kit.tiling, from `Kit.boardCamera.tilingOf(board)`), and
 *        with none they answer for squares, exactly as before.
 * Does not own: what is allowed in a game (a caller passes capabilities as plain data and decides what to do
 *        with an answer), sight and routes (kit/sight.js), the camera (kit/board-camera.js), input or drawing.
 *        Rulers are straight: nothing here bends round a wall, because a wall a viewer has not seen must not
 *        show in a distance.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core space sight board-camera
 */
(() => {
  const { isSquareGrid } = Kit.boardCamera;

  /**
   * Is this key a row of a table? The board's pieces are configured by tables of rows (tools, keys, states,
   * looks, a page's palette), and a key that came from outside is looked up through this: "constructor" is a
   * key of every object and a row of none.
   * @param {Object} table
   * @param {*} key
   * @returns {boolean}
   */
  const isRow = (table, key) => Object.keys(table).includes(String(key));

  /** @typedef {{x: number, y: number}} Cell   a column and a row */
  /** @typedef {{x: number, y: number}} Point  a point in cells: (3.5, 2.5) is the centre of cell (3, 2) */
  /**
   * @typedef {Object} Scale   how far a cell is and how diagonals count: the vocabulary of Kit.measure and of a Kit.tabletop scene
   * @property {number} [unitsPerCell]  distance units to a cell; default 5
   * @property {string} [unitName]      what the unit is called; default 'ft'
   * @property {string|function(Cell, Cell): number} [rule]  a key of Kit.measure.RULES, or a function giving the
   *                                    distance in cells between two cells; default 'alternating'
   */
  /**
   * @typedef {Object} Distance
   * @property {number} cells      distance in cells under the rule
   * @property {number} distance   the same in the scale's units
   * @property {string} label      for example "35 ft"
   */
  /**
   * @typedef {Object} PieceLike   the fields of a piece geometry reads
   * @property {string} id
   * @property {number} x          column of the top left cell of its footprint; fractions allowed
   * @property {number} y          row of that cell
   * @property {number} [size]     cells a side; default 1
   * @property {string[]} [states] drawn states; a state the caller names as lying down is drawn beneath the others
   * @property {string} [name]     what it is called: its length is how long its label is
   */
  /**
   * @typedef {Object} PlacedPiece   where one piece is drawn
   * @property {PieceLike} piece
   * @property {number} x          column coordinate of the centre of its drawing, in cells
   * @property {number} y          row coordinate of that centre
   * @property {number} span       cells across its drawing: its size, or less when it shares a cell
   * @property {string} name       where its name goes by its slot: 'below', 'above', or 'held' until it is pointed at (namePlaces then finds room)
   */
  /**
   * @typedef {Object} MarkLike    the fields of a drawing geometry reads
   * @property {string} id
   * @property {string} [owner]
   * @property {'stroke'|'line'|'box'|'circle'|'text'} kind
   * @property {Point[]} points    stroke: the polyline; line, box: two corners; circle: centre and a rim point; text: where it starts
   * @property {string} [text]
   */
  /**
   * @typedef {Object} TemplateLike
   * @property {string} shape      a key of TEMPLATE_SHAPES: 'cone', 'circle', 'line', 'square'
   * @property {Point} origin      where it starts (cone, line) or its centre (circle, square)
   * @property {number} [direction] radians, 0 = east, turning clockwise on screen; cone and line
   * @property {number} size       scale units: length of a cone or line, radius of a circle, side of a square
   * @property {number} [width]    scale units, line only; default one cell
   */

  const DEFAULT_SCALE = { unitsPerCell: 5, unitName: 'ft', rule: 'alternating' };
  /** Distances are shown to this many parts of a unit: tenths. */
  const SHOWN_PER_UNIT = 10;
  /** The middle of a cell, measured from its corner. */
  const HALF_CELL = 0.5;
  /**
   * How pieces that share a cell are drawn, by how many share it: offsets of each centre from the cell's centre
   * and the share of the cell each is drawn across. Two sit corner to corner, three in a triangle, four in the
   * corners; more than four are drawn as four with the rest beneath, which a caller's list still names.
   * `name` is where each one's name goes so that names do not lie on each other: 'below' its disc, 'above' it,
   * or 'held' back until the piece is pointed at, chosen or focused.
   * @type {Array<Array<{dx: number, dy: number, scale: number, name: string}>>}
   */
  const STACK_SLOTS = [
    [{ dx: 0, dy: 0, scale: 1, name: 'below' }],
    [{ dx: -0.2, dy: -0.2, scale: 0.62, name: 'above' }, { dx: 0.2, dy: 0.2, scale: 0.62, name: 'below' }],
    [{ dx: 0, dy: -0.22, scale: 0.54, name: 'above' }, { dx: -0.23, dy: 0.2, scale: 0.54, name: 'held' }, { dx: 0.23, dy: 0.2, scale: 0.54, name: 'held' }],
    [{ dx: -0.23, dy: -0.23, scale: 0.5, name: 'held' }, { dx: 0.23, dy: -0.23, scale: 0.5, name: 'held' }, { dx: -0.23, dy: 0.23, scale: 0.5, name: 'held' }, { dx: 0.23, dy: 0.23, scale: 0.5, name: 'held' }],
  ];
  /** Share of its cells a piece's disc is drawn across: the rest is the gap that shows the ground between neighbours. */
  const PIECE_FILL = 0.84;
  /**
   * Where a piece's name may sit round it, in the order tried: which way from the piece's middle the label lies
   * (x and y, each -1, 0 or 1). The first place whose label covers no other piece, no cell that is blocked (an
   * object stands on it) and no name already placed is taken; when none is free the first stays. A piece that
   * shares its cell tries the place its slot names first. A product may hand `namePlaces` another list.
   * @type {Array<{id: string, x: number, y: number}>}
   */
  const NAME_PLACES = [
    { id: 'below', x: 0, y: 1 },
    { id: 'above', x: 0, y: -1 },
    { id: 'right', x: 1, y: 0 },
    { id: 'left', x: -1, y: 0 },
  ];
  /**
   * The size of a name label, so that where it would lie can be worked out without drawing it. The component's
   * style sheet is written from the same numbers.
   *   reach      from a piece's middle to the near edge of its label, in spans of the piece
   *   font       the label's type size in CSS pixels: `share` of a cell, never under `least` (12, the least pale text on a dark pill that reads on a phone) or over `most` (13, the type of the labels on the canvases)
   *   letter     width of an average letter, in type sizes: a little over the measured average (0.6) so a label is never wider than the room worked out for it
   *   padding    both ends of the pill together and its edge, in type sizes
   *   height     of the pill, in type sizes
   *   mostCells  the widest a label is drawn, in cells: a longer name is cut short
   *   leastPixels  the narrowest a label is cut to where it has no room whole, CSS pixels: about four letters and the ellipsis
   *   stepCells  how much narrower each try is, in cells, when a label is cut to fit
   *   inset      how far, in cells, a label may reach onto a blocked cell before it counts as covering it
   */
  /** The cell size names are placed for when none is given, CSS pixels: a board at an ordinary zoom. */
  const DEFAULT_CELL_PIXELS = 48;
  const NAME_BOX = { reach: 0.52, font: { least: 12, share: 0.22, most: 13 }, letter: 0.62, padding: 1.4, height: 1.7, mostCells: 3.4, leastPixels: 56, stepCells: 0.25, inset: 0.08 };
  /**
   * Opening of a cone, in radians: a cone is as wide at any distance as it is long to there (the common tabletop
   * rule), so half its opening is the angle whose tangent is one half.
   */
  const CONE_OPENING = 2 * Math.atan(HALF_CELL);
  /** A cell counts as inside a template when its centre is; this much slack keeps a centre exactly on the rim inside. */
  const RIM_SLACK = 1e-9;
  /** Height of a line of mark text in cells, and the width of one of its characters: enough to hit-test a note. */
  const TEXT_LINE_HEIGHT = 0.5, TEXT_CHARACTER_WIDTH = 0.26;

  /** The four ways an outline runs, in the order a walk with the set on its right turns through them: east, south, west, north (y grows downwards). */
  const HEADINGS = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];
  /** At a corner an outline turns right if it can, else goes straight on, else turns left: as steps through HEADINGS. */
  const TURNS = [1, 0, HEADINGS.length - 1];

  /** @param {string} message @returns {never} */
  function fail(message) {
    throw new Error('Kit.boardGeometry: ' + message);
  }

  /** Is this the grid of unit squares (none given: it is)? Squares keep their own short sums, which hexagons cannot share. */
  const isSquares = (tiling) => !tiling || isSquareGrid(tiling);

  /**
   * The cell a point lies in.
   * @param {Point} point
   * @param {Object} [tiling]  a Kit.tiling; default squares
   * @returns {Cell}
   */
  const cellAt = (point, tiling) => (isSquares(tiling) ? { x: Math.floor(point.x), y: Math.floor(point.y) } : tiling.cellAt(point));
  /**
   * The centre of a cell.
   * @param {Cell} cell
   * @param {Object} [tiling]  a Kit.tiling; default squares
   * @returns {Point}
   */
  const centreOf = (cell, tiling) => (isSquares(tiling) ? { x: cell.x + HALF_CELL, y: cell.y + HALF_CELL } : tiling.centre(cell));

  /**
   * How a point is pulled to the grid, by mode id. Each takes the point and the board's tiling (none: squares).
   * @type {Object<string, function(Point, Object=): Point>}
   */
  const SNAPS = {
    centre: (point, tiling) => centreOf(cellAt(point, tiling), tiling),
    corner: (point, tiling) => (isSquares(tiling) ? { x: Math.round(point.x), y: Math.round(point.y) } : tiling.cornerNear(point)),
    none: (point) => ({ x: point.x, y: point.y }),
  };
  /**
   * A point pulled to the grid.
   * @param {Point} point
   * @param {string} [mode='centre']  a key of SNAPS: 'centre' (of the cell it lies in), 'corner' (the nearest grid corner), 'none'
   * @param {Object} [tiling]  a Kit.tiling; default squares
   * @returns {Point}
   * @throws when the mode is not a key of SNAPS
   */
  const snap = (point, mode = 'centre', tiling) => (SNAPS[mode] || fail('unknown snap "' + mode + '" (known: ' + Object.keys(SNAPS).join(', ') + ')'))(point, tiling);

  /** Cells a side of a piece: a whole number, at least 1. @param {PieceLike} piece @returns {number} */
  const sizeOf = (piece) => Math.max(1, Math.round(piece.size || 1));

  /**
   * The cells a piece stands on.
   * @param {PieceLike} piece
   * @returns {Cell[]} size x size cells from its top left
   * @complexity O(size^2)
   */
  const footprint = (piece) => {
    const size = sizeOf(piece), left = Math.round(piece.x), top = Math.round(piece.y);
    return Array.from({ length: size * size }, (_unused, index) => ({ x: left + (index % size), y: top + Math.floor(index / size) }));
  };

  /**
   * The middle of a piece's drawing before it shares a cell: the middle of its footprint, or where the page says
   * (`centre`, set on a piece the hand is dragging, which follows the hand and not the grid). On hexagons a
   * footprint is the block of `size` columns and rows of cells from the piece's cell, and its middle is the
   * middle of those cells' centres.
   * @param {PieceLike & {centre?: Point}} piece
   * @param {Object} [tiling]  a Kit.tiling; default squares
   * @returns {Point}
   * @complexity O(size^2) on hexagons, O(1) on squares
   */
  const pieceCentre = (piece, tiling) => {
    if (piece.centre) return piece.centre;
    const size = sizeOf(piece);
    if (isSquares(tiling)) return { x: piece.x + size / 2, y: piece.y + size / 2 };
    const centres = footprint(piece).map((cell) => tiling.centre(cell));
    return { x: centres.reduce((sum, centre) => sum + centre.x, 0) / centres.length, y: centres.reduce((sum, centre) => sum + centre.y, 0) / centres.length };
  };

  /**
   * Where each of several pieces sharing one cell is drawn.
   * @param {number} count  how many share the cell, 1 or more
   * @returns {Array<{dx: number, dy: number, scale: number, name: string}>} one slot per piece (the pieces past the
   *   fourth take the fourth slot): the offset of its centre from the cell's centre in cells, the share of the
   *   cell it spans, and where its name goes
   */
  const stackSlots = (count) => {
    const slots = STACK_SLOTS[Math.min(count, STACK_SLOTS.length) - 1] || STACK_SLOTS[0];
    return Array.from({ length: Math.max(1, count) }, (_unused, index) => slots[Math.min(index, slots.length - 1)]);
  };

  /**
   * Where every piece is drawn, in drawing order: pieces lying down first, then by row so a nearer piece overlaps
   * a further one. Single-cell pieces on the same cell share it by STACK_SLOTS; a large piece is never shrunk.
   * @param {PieceLike[]} pieces
   * @param {function(PieceLike): boolean} [isUnder]  true for a piece drawn beneath the others (fallen); default: none
   * @param {Object} [tiling]  a Kit.tiling: where a cell's middle is; default squares
   * @returns {PlacedPiece[]}
   * @complexity O(n log n) time for the ordering, O(n) space, n = pieces
   */
  const placedPieces = (pieces, isUnder = () => false, tiling) => {
    const sharing = new Map();
    pieces.filter((piece) => sizeOf(piece) === 1).forEach((piece) => {
      const key = Math.round(piece.x) + ',' + Math.round(piece.y);
      sharing.set(key, [...(sharing.get(key) || []), piece]);
    });
    const placed = pieces.map((piece) => {
      const size = sizeOf(piece);
      const sharers = size === 1 ? sharing.get(Math.round(piece.x) + ',' + Math.round(piece.y)) : [piece];
      const slot = stackSlots(sharers.length)[sharers.indexOf(piece)], middle = pieceCentre(piece, tiling);
      return { piece, x: middle.x + slot.dx, y: middle.y + slot.dy, span: size * slot.scale, name: slot.name };
    });
    const layerOf = (row) => (isUnder(row.piece) ? 0 : 1);
    // Sorting is stable, so pieces on one row keep the order the caller gave them.
    return placed.sort((first, second) => layerOf(first) - layerOf(second) || first.y - second.y);
  };

  /** The type size of a label, in cells, at a cell size in CSS pixels: a share of a cell, never under the least that reads or over the most. @param {number} cellPixels @returns {number} */
  const nameTypeCells = (cellPixels) => Kit.math.clamp(cellPixels * NAME_BOX.font.share, NAME_BOX.font.least, NAME_BOX.font.most) / cellPixels;

  /**
   * The cells a name label would cover, sitting at one of NAME_PLACES beside a placed piece.
   * @param {{x: number, y: number, span: number}} placed  a row of placedPieces
   * @param {{x: number, y: number}} place                  a row of NAME_PLACES
   * @param {number} letters      how many letters the label holds
   * @param {number} cellPixels   CSS pixels a cell is drawn at: a label's type has a least size, so it is larger in cells when the board is small
   * @param {number} [mostCells=Infinity]  the widest the label may be, in cells: a label with no room whole is cut to what it has (nameLayout)
   * @param {number} [fixedLetters=0]  how many of `letters` are never cut: the words of a state and the figures set after the name. `NAME_BOX.mostCells` caps the rest, the name
   * @returns {{x0: number, y0: number, x1: number, y1: number}} in cells
   */
  const nameBox = (placed, place, letters, cellPixels, mostCells = Infinity, fixedLetters = 0) => {
    const type = nameTypeCells(cellPixels);
    const width = Math.min(mostCells, NAME_BOX.mostCells + fixedLetters * NAME_BOX.letter * type, (letters * NAME_BOX.letter + NAME_BOX.padding) * type), height = NAME_BOX.height * type;
    const near = NAME_BOX.reach * placed.span;
    // Along the way the label lies it starts at the piece's reach; across it, it is centred on the piece.
    const from = (step, length) => (step === 0 ? -length / 2 : step > 0 ? near : -near - length);
    const x0 = placed.x + from(place.x, width), y0 = placed.y + from(place.y, height);
    return { x0, y0, x1: x0 + width, y1: y0 + height };
  };

  /**
   * The piece whose name label a point is on, among labels given as boxes: for a page that is asking the
   * person to pick a creature, when a press on a name counts as a press on its piece.
   * @param {Array<{id: string, x0: number, y0: number, x1: number, y1: number}>} names  in drawing order, cells
   * @param {Point} point
   * @returns {string|null} the id of the piece drawn last among those whose label holds the point
   * @complexity O(names)
   */
  const nameAt = (names, point) => {
    const hit = names.filter((box) => point.x >= box.x0 && point.x <= box.x1 && point.y >= box.y0 && point.y <= box.y1).pop();
    return hit ? hit.id : null;
  };

  /** A box that holds everything: an opening when no panel covers the board. */
  const UNBOUNDED = Object.freeze({ x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity });
  /** Does a box hold a point (its rim included)? @param {Point} point @param {{x0: number, y0: number, x1: number, y1: number}} box @returns {boolean} */
  const isPointInBox = (point, box) => point.x >= box.x0 && point.x <= box.x1 && point.y >= box.y0 && point.y <= box.y1;
  /** Does the outer box hold all of the inner one? @param {{x0: number, y0: number, x1: number, y1: number}} inner @param {{x0: number, y0: number, x1: number, y1: number}} outer @returns {boolean} */
  const isBoxInBox = (inner, outer) => inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;
  /** Do two boxes overlap? @param {{x0: number, y0: number, x1: number, y1: number}} first @param {{x0: number, y0: number, x1: number, y1: number}} second @returns {boolean} */
  const boxesMeet = (first, second) => first.x0 < second.x1 && second.x0 < first.x1 && first.y0 < second.y1 && second.y0 < first.y1;

  /**
   * Where each piece's name sits and how wide it is drawn, so that as few as can be lie on a neighbouring piece, on an object or on
   * another name, and none whose piece stands in the opening runs out of it (under a panel). Pieces are placed
   * in the order given: an earlier one keeps its place and a later one moves. Of the places a name may take, the
   * first that lies in the opening and covers nothing is taken. Where no place holds the name whole, it is cut short with an ellipsis to the
   * widest that does fit at some place (never narrower than `NAME_BOX.leastPixels` for the name and the room for the label's fixed letters), the first such place in order if two fit alike. Where none
   * fits even so, the first place that lies in the opening (a name on a neighbour is still read, one under a panel is not), else the first.
   * A piece whose middle is outside the opening is placed as if there were none. A piece whose slot holds its name back (three or more sharing
   * a cell) stays held.
   * @param {Array<{piece: PieceLike, x: number, y: number, span: number, name: string}>} placed  rows of placedPieces
   * @param {Object} [options]
   * @param {number} [options.cellPixels=48]  CSS pixels a cell is drawn at
   * @param {function(number, number): boolean} [options.isBlocked]  is something standing on this cell that a label should not cover
   * @param {Array<{id: string, x: number, y: number}>} [options.places=NAME_PLACES]
   * @param {function(PieceLike): number} [options.lettersOf]  how many letters a piece's label holds; default: its name's
   * @param {function(PieceLike): number} [options.fixedLettersOf]  how many of those are never cut (the words of a state, the figures, with the space before each); default: none. A label is cut at its name alone
   * @param {{x0: number, y0: number, x1: number, y1: number}} [options.opening]  the part of the board no panel covers, in cells; default: unbounded
   * @returns {Map<string, {place: string, cells: (number|null)}>} piece id to the id of a place, or 'held', and how wide its label is drawn in cells: null where it is drawn whole
   * @complexity O(n * places * widths * k), n = pieces, widths = the tries at one place (a handful), k = pieces and names within a label's length of each (a hash by cell finds them)
   * @example Kit.boardGeometry.nameLayout(Kit.boardGeometry.placedPieces([{ id: 'a', x: 1, y: 1, name: 'Wren' }, { id: 'b', x: 1, y: 2, name: 'Bram' }])).get('a') // { place: 'above', cells: null }: Bram stands below
   */
  const nameLayout = (placed, { cellPixels = DEFAULT_CELL_PIXELS, isBlocked = () => false, places = NAME_PLACES, lettersOf = (piece) => String(piece.name || '').length, fixedLettersOf = () => 0, opening = UNBOUNDED } = {}) => {
    // Everything a label might lie on is filed under each cell it touches, so a label looks only at its own cells.
    const filed = new Map();
    const cellsOf = (box) => {
      const cells = [];
      for (let y = Math.floor(box.y0); y <= Math.floor(box.y1); y++) for (let x = Math.floor(box.x0); x <= Math.floor(box.x1); x++) cells.push(x + ',' + y);
      return cells;
    };
    const file = (entry) => cellsOf(entry.box).forEach((key) => filed.set(key, [...(filed.get(key) || []), entry]));
    placed.forEach((row) => {
      const radius = (row.span * PIECE_FILL) / 2;
      file({ owner: row, radius, box: { x0: row.x - radius, y0: row.y - radius, x1: row.x + radius, y1: row.y + radius } });
    });
    const coversDisc = (box, disc) => Math.hypot(disc.owner.x - Kit.math.clamp(disc.owner.x, box.x0, box.x1), disc.owner.y - Kit.math.clamp(disc.owner.y, box.y0, box.y1)) < disc.radius;
    const coversBlocked = (box) => {
      for (let y = Math.floor(box.y0 + NAME_BOX.inset); y <= Math.floor(box.y1 - NAME_BOX.inset); y++) for (let x = Math.floor(box.x0 + NAME_BOX.inset); x <= Math.floor(box.x1 - NAME_BOX.inset); x++) if (isBlocked(x, y)) return true;
      return false;
    };
    const isFree = (box, row) => {
      const near = new Set(cellsOf(box).flatMap((key) => filed.get(key) || []));
      for (const entry of near) {
        if (entry.owner === row) continue;
        if (entry.radius === undefined ? boxesMeet(box, entry.box) : coversDisc(box, entry)) return false;
      }
      return !coversBlocked(box);
    };
    const leastNameCells = NAME_BOX.leastPixels / cellPixels;
    const layout = new Map();
    placed.forEach((row) => {
      if (row.name === 'held') {
        layout.set(row.piece.id, { place: 'held', cells: null });
        return;
      }
      const letters = lettersOf(row.piece), fixedLetters = fixedLettersOf(row.piece);
      // A label is cut at its name only: it keeps room for the words and figures after it, and the least of the name.
      const leastCells = leastNameCells + fixedLetters * NAME_BOX.letter * nameTypeCells(cellPixels);
      const own = places.find((place) => place.id === row.name);
      const order = own ? [own, ...places.filter((place) => place !== own)] : places;
      const boxOf = (place, mostCells) => nameBox(row, place, letters, cellPixels, mostCells, fixedLetters);
      // A piece out of the opening has no side that keeps its name in view, so every place fits it alike.
      const fits = isPointInBox(row, opening) ? (box) => isBoxInBox(box, opening) : () => true;
      const whole = order.find((candidate) => fits(boxOf(candidate)) && isFree(boxOf(candidate), row));
      if (whole) {
        layout.set(row.piece.id, { place: whole.id, cells: null });
        file({ owner: row, box: boxOf(whole) });
        return;
      }
      // No place holds it whole: the widest cut that fits anywhere, the first place in order on a tie.
      const fullBox = nameBox(row, order[0], letters, cellPixels, undefined, fixedLetters);
      const fullCells = fullBox.x1 - fullBox.x0;
      let cut = null;
      for (let cells = fullCells - NAME_BOX.stepCells; cells >= leastCells && !cut; cells -= NAME_BOX.stepCells) {
        const place = order.find((candidate) => fits(boxOf(candidate, cells)) && isFree(boxOf(candidate, cells), row));
        if (place) cut = { place, cells };
      }
      if (cut) {
        layout.set(row.piece.id, { place: cut.place.id, cells: cut.cells });
        file({ owner: row, box: boxOf(cut.place, cut.cells) });
        return;
      }
      const place = order.find((candidate) => fits(boxOf(candidate))) || order[0];
      layout.set(row.piece.id, { place: place.id, cells: null });
      file({ owner: row, box: boxOf(place) });
    });
    return layout;
  };

  /**
   * Where each piece's name sits: the places of nameLayout alone, for a caller that does not cut a label short.
   * @param {Array<{piece: PieceLike, x: number, y: number, span: number, name: string}>} placed  rows of placedPieces
   * @param {Object} [options]  as for nameLayout
   * @returns {Map<string, string>} piece id to the id of a place, or 'held'
   * @complexity as nameLayout
   * @example Kit.boardGeometry.namePlaces(Kit.boardGeometry.placedPieces([{ id: 'a', x: 1, y: 1, name: 'Wren' }, { id: 'b', x: 1, y: 2, name: 'Bram' }])).get('a') // 'above': Bram stands below
   */
  const namePlaces = (placed, options) => new Map([...nameLayout(placed, options)].map(([id, entry]) => [id, entry.place]));

  /**
   * The piece under a point: the last drawn of those whose disc holds it, so what is on top is what is picked.
   * @param {PieceLike[]} pieces
   * @param {Point} point
   * @param {function(PieceLike): boolean} [isUnder]  as for placedPieces
   * @param {Object} [tiling]  as for placedPieces
   * @returns {PieceLike|null}
   * @complexity O(n log n), n = pieces (it places them first)
   */
  const pieceAt = (pieces, point, isUnder, tiling) => {
    const holds = (row) => Math.hypot(point.x - row.x, point.y - row.y) <= (row.span * PIECE_FILL) / 2;
    const hit = placedPieces(pieces, isUnder, tiling).filter(holds).pop();
    return hit ? hit.piece : null;
  };

  /**
   * The piece a press means: the one whose disc holds it (pieceAt), else, within reach, the piece whose centre is
   * nearest, so a piece drawn smaller than a fingertip can still be pressed beside its disc without the disc
   * growing. Where two centres are equally near, the piece drawn last (on top) wins, as it does where discs overlap:
   * one fixed answer.
   * @param {PieceLike[]} pieces
   * @param {Point} point
   * @param {function(PieceLike): boolean} [isUnder]  as for placedPieces
   * @param {number} [reach=0]  cells from a piece's centre within which a press off every disc is still that piece's; 0: discs only
   * @param {Object} [tiling]  as for placedPieces
   * @returns {PieceLike|null}
   * @complexity O(n log n), n = pieces (it places them first)
   * @example Kit.boardGeometry.pieceNear([{ id: 'scout', x: 2, y: 3 }], { x: 3.05, y: 3.5 }, undefined, 0.85)   // the scout: off its disc, 0.55 cells from its centre
   */
  const pieceNear = (pieces, point, isUnder, reach = 0, tiling) => {
    const onDisc = pieceAt(pieces, point, isUnder, tiling);
    if (onDisc || !(reach > 0)) return onDisc;
    const distanceOf = (row) => Math.hypot(point.x - row.x, point.y - row.y);
    // Later rows are drawn later, so "<=" lets the one on top win a tie.
    const nearest = placedPieces(pieces, isUnder, tiling).reduce((best, row) => {
      const isWithin = distanceOf(row) <= reach;
      return isWithin && (best === null || distanceOf(row) <= distanceOf(best)) ? row : best;
    }, null);
    return nearest ? nearest.piece : null;
  };

  /**
   * May this person move this piece?
   * @param {{movePieces?: string[]|'all'}|undefined} can  capabilities; undefined: a spectator, who moves nothing
   * @param {string} pieceId
   * @returns {boolean}
   */
  const mayMove = (can, pieceId) => !!can && (can.movePieces === 'all' || (Array.isArray(can.movePieces) && can.movePieces.includes(pieceId)));

  /**
   * A scale with every field present.
   * @param {Scale} [scale]
   * @returns {{unitsPerCell: number, unitName: string, rule: string|function(Cell, Cell): number}}
   * @throws when the rule is a name Kit.measure.RULES does not hold
   */
  const scaleOf = (scale = {}) => {
    const whole = { ...DEFAULT_SCALE, ...scale };
    if (typeof whole.rule === 'string' && !Kit.measure.RULES[whole.rule]) fail('unknown distance rule "' + whole.rule + '" (known: ' + Object.keys(Kit.measure.RULES).join(', ') + ', or a function (from, to) => cells)');
    return whole;
  };

  /**
   * Distance in cells of one straight run between two points under a scale's rule. A named rule counts the
   * columns and rows between the points as Kit.measure counts steps, so two cell centres (or two corners) give
   * exactly what the table's rule gives; a function rule is asked about the two cells the points lie in.
   */
  const runCells = (from, to, whole, tiling) => {
    // Hexagons have no diagonals for a rule to count: a run is as many steps as lie between the cells it joins.
    if (!isSquares(tiling)) return typeof whole.rule === 'function' ? whole.rule(tiling.cellAt(from), tiling.cellAt(to)) : tiling.steps(tiling.cellAt(from), tiling.cellAt(to));
    if (typeof whole.rule === 'function') return whole.rule(cellAt(from), cellAt(to));
    const across = Math.abs(to.x - from.x), down = Math.abs(to.y - from.y);
    return Kit.measure.RULES[whole.rule].between(Math.max(across, down) - Math.min(across, down), Math.min(across, down));
  };

  /**
   * A distance in a table's units as it is shown: to the nearest tenth, so a 2.5 unit cell reads true.
   * @param {number} distance  units
   * @returns {number}
   */
  const rounded = (distance) => Math.round(distance * SHOWN_PER_UNIT) / SHOWN_PER_UNIT;

  /** A distance in cells as cells, units and words. */
  const distanceOf = (cells, whole) => {
    const distance = rounded(cells * whole.unitsPerCell);
    return { cells, distance, label: distance + ' ' + whole.unitName };
  };

  /**
   * Length of a ruler: straight runs between its points, each counted by the scale's rule and added up. It
   * never routes round anything.
   * @param {Point[]} points   the ruler's ends and any waypoints between; fewer than two measure nothing
   * @param {Scale} [scale]
   * @param {Object} [tiling]  a Kit.tiling; on hexagons a run is the steps between the cells its ends lie in (a named rule has no diagonals to count)
   * @returns {Distance}
   * @complexity O(points)
   * @example Kit.boardGeometry.rulerDistance([{ x: 0.5, y: 0.5 }, { x: 3.5, y: 4.5 }]).label // "25 ft": three diagonals and a straight under 5-10-5
   */
  const rulerDistance = (points, scale, tiling) => {
    const whole = scaleOf(scale);
    const cells = points.slice(1).reduce((total, point, index) => total + runCells(points[index], point, whole, tiling), 0);
    return distanceOf(cells, whole);
  };

  /**
   * Length of a walked path of neighbouring cells, counted over the whole path so a 5-10-5 rhythm carries round
   * corners (Kit.measure.along).
   * @param {Cell[]} cells     each next to the one before; fewer than two measure nothing
   * @param {Scale} [scale]
   * @param {Object} [tiling]  a Kit.tiling; on hexagons every step costs one cell, whatever the named rule
   * @returns {Distance}
   * @complexity O(cells)
   */
  const pathDistance = (cells, scale, tiling) => {
    const whole = scaleOf(scale);
    const stepCells = (from, to) => (typeof whole.rule === 'function' ? /** @type {function(Cell, Cell): number} */ (whole.rule)(from, to) : tiling.steps(from, to));
    const total = !isSquares(tiling) ? cells.slice(1).reduce((sum, cell, index) => sum + stepCells(cells[index], cell), 0) : typeof whole.rule === 'function' ? cells.slice(1).reduce((sum, cell, index) => sum + /** @type {function(Cell, Cell): number} */ (whole.rule)(cells[index], cell), 0) : Kit.measure.along(cells, whole.rule);
    return distanceOf(total, whole);
  };

  /**
   * A drag's path grown to a new cell: the straight run of cells from where the path ends to the new cell is
   * added, and a step back onto the cell before the last one takes the last step off again, so a hand that
   * retraces its way shortens the path instead of doubling it.
   * @param {Cell[]} path  at least one cell
   * @param {Cell} cell    where the hand is now
   * @param {Object} [tiling]  a Kit.tiling: the run of cells is the one of that grid (Kit.sight.cellsBetween)
   * @returns {Cell[]} a new list
   * @complexity O(path + cells added)
   */
  const pathExtended = (path, cell, tiling) => {
    const last = path[path.length - 1], beforeLast = path[path.length - 2];
    if (last.x === cell.x && last.y === cell.y) return path;
    if (beforeLast && beforeLast.x === cell.x && beforeLast.y === cell.y) return path.slice(0, -1);
    return path.concat((isSquares(tiling) ? Kit.sight.cellsBetween(last, cell) : Kit.sight.cellsBetween(last, cell, tiling)).slice(1));
  };

  /**
   * @typedef {Object} TemplateShape
   * @property {string} label
   * @property {function(number, number, {length: number, width: number, direction: number}): boolean} covers
   *   (offsetX, offsetY, measures) -> is a point this far from the origin, in cells, inside the shape?
   */
  /**
   * Area templates by id: a cell is covered when its centre is inside the shape. Add a row to add a shape.
   * @type {Object<string, TemplateShape>}
   */
  const TEMPLATE_SHAPES = {
    /** Everything within the length of the origin, straight-line. */
    circle: { label: 'Burst', covers: (offsetX, offsetY, { length }) => Math.hypot(offsetX, offsetY) <= length + RIM_SLACK },
    /** A square of side length centred on the origin. */
    square: { label: 'Block', covers: (offsetX, offsetY, { length }) => Math.max(Math.abs(offsetX), Math.abs(offsetY)) <= length / 2 + RIM_SLACK },
    /** A wedge from the origin, as wide at any distance as it is long to there. */
    cone: {
      label: 'Cone',
      covers: (offsetX, offsetY, { length, direction }) => {
        const along = offsetX * Math.cos(direction) + offsetY * Math.sin(direction), aside = Math.abs(-offsetX * Math.sin(direction) + offsetY * Math.cos(direction));
        return along > 0 && Math.hypot(offsetX, offsetY) <= length + RIM_SLACK && Math.atan2(aside, along) <= CONE_OPENING / 2 + RIM_SLACK;
      },
    },
    /** A straight strip from the origin. */
    line: {
      label: 'Line',
      covers: (offsetX, offsetY, { length, width, direction }) => {
        const along = offsetX * Math.cos(direction) + offsetY * Math.sin(direction), aside = Math.abs(-offsetX * Math.sin(direction) + offsetY * Math.cos(direction));
        return along >= -RIM_SLACK && along <= length + RIM_SLACK && aside <= width / 2 + RIM_SLACK;
      },
    },
  };

  /**
   * The cells an area template covers: those whose centre lies inside the shape. Cells are not clipped to any
   * board; filter with a grid's inside() if needed.
   * @param {TemplateLike} template
   * @param {Scale} [scale]     converts the template's size and width from units to cells
   * @param {Object} [tiling]   a Kit.tiling: the cells are those of that grid, and a cell is covered when its centre is inside the shape
   * @returns {Cell[]} row by row
   * @throws when the shape is not a key of TEMPLATE_SHAPES
   * @complexity O((size in cells)^2) time and space
   * @example Kit.boardGeometry.templateCells({ shape: 'circle', origin: { x: 5, y: 5 }, size: 10 }).length // 12: the cells whose centres are within 2 cells of the corner (5, 5)
   */
  const templateCells = (template, scale, tiling) => {
    const shape = TEMPLATE_SHAPES[template.shape] || fail('unknown template shape "' + template.shape + '" (known: ' + Object.keys(TEMPLATE_SHAPES).join(', ') + ')');
    const whole = scaleOf(scale);
    const measures = { length: template.size / whole.unitsPerCell, width: template.width === undefined ? 1 : template.width / whole.unitsPerCell, direction: template.direction || 0 };
    // Nothing a shape covers is further from the origin than its length (or half its width, for a short wide line).
    const reach = Math.ceil(Math.max(measures.length, measures.width / 2)) + 1;
    if (!isSquares(tiling)) {
      const within = tiling.cellsTouching({ x0: template.origin.x - reach, y0: template.origin.y - reach, x1: template.origin.x + reach, y1: template.origin.y + reach });
      const covered = within.filter((cell) => {
        const middle = tiling.centre(cell);
        return shape.covers(middle.x - template.origin.x, middle.y - template.origin.y, measures);
      });
      return covered.sort((first, second) => first.y - second.y || first.x - second.x);
    }
    const firstX = Math.floor(template.origin.x) - reach, firstY = Math.floor(template.origin.y) - reach;
    const side = 2 * reach + 1;
    return Array.from({ length: side * side }, (_unused, index) => ({ x: firstX + (index % side), y: firstY + Math.floor(index / side) })).filter((cell) =>
      shape.covers(cell.x + HALF_CELL - template.origin.x, cell.y + HALF_CELL - template.origin.y, measures)
    );
  };

  /**
   * The outline of a set of cells: closed loops along its outer edge and round each hole in it, with no line
   * between two cells of the set. Any set will do (what a creature sees, a hazard, claimed ground): it need not
   * be in one piece, nor convex, nor a shape with a name.
   *
   * Each loop lists only the grid corners where the line turns, and runs with the set on its right: clockwise
   * round the outside (y grows downwards) and the other way round a hole, so filling the loops by the non-zero
   * rule leaves the holes open. Two cells that touch only at a corner are outlined apart (two loops); two holes
   * that touch only at a corner share one loop that passes through the corner twice. A loop starts at its
   * topmost corner, the leftmost of those; loops come in the order the cells were given.
   * @param {Cell[]} cells  whole-numbered cells in any order; a cell given twice counts once
   * @param {Object} [tiling]  a Kit.tiling; on hexagons the loops run along the cells' slanted sides, each corner a turn, and the
   *   same rules hold (the set on the right, holes the other way round, loops start at their topmost corner)
   * @returns {Point[][]} one array of corners a loop; the last corner joins the first
   * @complexity O(n) time and space, n = cells: each cell is looked up a constant number of times by a number
   *   key, and each edge of the outline is walked once. Measured in DECISIONS.md, "Regions on the board".
   * @example Kit.boardGeometry.outline([{ x: 2, y: 3 }]) // [[{ x: 2, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 4 }, { x: 2, y: 4 }]]
   */
  const outline = (cells, tiling) => (isSquares(tiling) ? outlineOfSquares(cells) : outlineOfHexagons(cells, tiling));

  /**
   * The two outlines of a band: an area that lies round another (an area of kind and tier of its own with `within` naming the inner one).
   * The band is filled only on the cells the inner set does not hold, and its line runs round the two sets together, so the inner area's
   * own line is the line between them and no side is drawn twice.
   * @param {Cell[]} inner  the cells of the area the band lies round
   * @param {Cell[]} own  the band's own cells (those the inner set holds are not filled twice)
   * @param {Object} [tiling]  a Kit.tiling; squares when left out
   * @returns {{fill: Point[][], edge: Point[][]}}  the outline of the band's cells less the inner set, and of the two sets together
   * @complexity O(n) time and space, n = the cells of both sets: two outlines
   * @example Kit.boardGeometry.bandOutlines([{ x: 1, y: 1 }], [{ x: 2, y: 1 }]).edge.length // 1: one loop round both cells
   */
  const bandOutlines = (inner, own, tiling) => {
    const held = new Set(inner.map((cell) => cell.x + ',' + cell.y));
    const ring = own.filter((cell) => !held.has(cell.x + ',' + cell.y));
    return { fill: outline(ring, tiling), edge: outline([...inner, ...ring], tiling) };
  };

  /** Decimal places a corner is keyed at: Kit.tiling already rounds each corner to nine, so one corner named from three cells is one key. */
  const CORNER_KEY_DECIMALS = 9;
  /** A corner as the key of a map. @param {Point} corner @returns {string} */
  const cornerKey = (corner) => corner.x.toFixed(CORNER_KEY_DECIMALS) + ',' + corner.y.toFixed(CORNER_KEY_DECIMALS);
  /** Two corners are the same corner when they are this near, in cells: far under the length of a side. */
  const CORNER_SLACK = 1e-6;
  /** A turn this small, in radians, is no turn: three corners in a line. */
  const STRAIGHT_SLACK = 1e-9;
  /** @typedef {{from: Point, to: Point, id: string, between: string}} BoundaryEdge  one side of a cell, as the run from one corner to the next going clockwise round its cell; `between` names the side whichever cell it is reached from */

  /**
   * The sides of a set of cells that face a cell outside the set, each as the run from one corner to the next
   * clockwise round its own cell on a screen whose y grows down, so the set lies on its right: the edges an outline walks.
   * @param {Cell[]} cells  any order; a cell given twice counts once
   * @param {Object} tiling  a Kit.tiling
   * @returns {BoundaryEdge[]}
   * @complexity O(n) time and space, n = cells: each side of each cell is keyed once
   */
  const boundaryEdges = (cells, tiling) => {
    const distinct = [...new Map(cells.map((cell) => [cell.x + ',' + cell.y, cell])).values()];
    const sides = distinct.flatMap((cell) => {
      const corners = tiling.corners(cell);
      return corners.map((from, index) => {
        const to = corners[(index + 1) % corners.length];
        const keys = [cornerKey(from), cornerKey(to)];
        return { from, to, id: keys[0] + '>' + keys[1], between: keys.slice().sort().join('|') };
      });
    });
    const held = new Map();
    sides.forEach((side) => held.set(side.between, (held.get(side.between) || 0) + 1));
    // A side two cells of the set share is inside the set; only a side held once lies on its edge.
    return sides.filter((side) => held.get(side.between) === 1);
  };

  /** The way a run goes, in radians (0 east, turning clockwise on a screen). @param {{from: Point, to: Point}} edge @returns {number} */
  const headingOf = (edge) => Math.atan2(edge.to.y - edge.from.y, edge.to.x - edge.from.x);
  /** A turn between two headings brought to between minus half a turn and half a turn: positive is to the right. */
  const turnBetween = (arriving, leaving) => {
    const turn = leaving - arriving;
    return Math.atan2(Math.sin(turn), Math.cos(turn));
  };

  /**
   * The outline of a set of hexagons: the same closed loops as on squares, the set always on the right of the way a
   * loop runs, but with a corner wherever the line turns (every corner of a hexagon is a turn). At a corner where
   * two hexagons of the set touch only there, the loop turns right, so each keeps a loop of its own.
   * @param {Cell[]} cells
   * @param {Object} tiling  a Kit.tiling with six sides
   * @returns {Point[][]}
   * @complexity O(n log n) time (each loop is rotated to start at its top corner), O(n) space
   */
  const outlineOfHexagons = (cells, tiling) => {
    const edges = boundaryEdges(cells, tiling);
    const leaving = new Map();
    edges.forEach((edge) => leaving.set(cornerKey(edge.from), [...(leaving.get(cornerKey(edge.from)) || []), edge]));
    const walked = new Set();
    /** The edge a walk takes after this one: of those leaving its end, the one furthest to the right. */
    const nextAfter = (edge) => {
      const arriving = headingOf(edge);
      return (leaving.get(cornerKey(edge.to)) || []).reduce((best, candidate) => (!best || turnBetween(arriving, headingOf(candidate)) > turnBetween(arriving, headingOf(best)) ? candidate : best), null);
    };
    const loopFrom = (first) => {
      const corners = [];
      let edge = first;
      do {
        walked.add(edge.id);
        corners.push(edge.from);
        edge = nextAfter(edge);
      } while (edge && !walked.has(edge.id));
      const turns = corners.filter((corner, index) => {
        const before = corners[(index + corners.length - 1) % corners.length], after = corners[(index + 1) % corners.length];
        return Math.abs(turnBetween(headingOf({ from: before, to: corner }), headingOf({ from: corner, to: after }))) > STRAIGHT_SLACK;
      });
      const top = turns.reduce((best, corner, index) => (corner.y < turns[best].y - CORNER_SLACK || (Math.abs(corner.y - turns[best].y) <= CORNER_SLACK && corner.x < turns[best].x) ? index : best), 0);
      return [...turns.slice(top), ...turns.slice(0, top)];
    };
    return edges.filter((edge) => !walked.has(edge.id)).map(loopFrom).filter((loop) => loop.length > 0);
  };

  /**
   * The sides of a set of cells that face outside it, as segments: what a reach, an area or a fog brush is rimmed with.
   * @param {Cell[]} cells
   * @param {Object} tiling  a Kit.tiling
   * @returns {Array<{x0: number, y0: number, x1: number, y1: number}>}
   * @complexity O(n) time and space, n = cells
   */
  const rimSegments = (cells, tiling) => boundaryEdges(cells, tiling).map((edge) => ({ x0: edge.from.x, y0: edge.from.y, x1: edge.to.x, y1: edge.to.y }));

  /**
   * The segment two neighbouring cells share: the corners their outlines have in common, as the side of the first
   * that faces the second. The cell across may lie off any board.
   * @param {Cell} cell
   * @param {string} side   one of Kit.edges.sidesFor(tiling)
   * @param {Object} tiling  a Kit.tiling made by Kit.tiling.of(id), so its sides are known by that id
   * @returns {{x0: number, y0: number, x1: number, y1: number}}
   * @throws when the side is not a side of the tiling (Kit.edges.cellAcross)
   * @complexity O(1)
   */
  const sideSegment = (cell, side, tiling) => {
    const across = Kit.edges.cellAcross(cell, side, tiling.id);
    const others = tiling.corners(across);
    const shared = tiling.corners(cell).filter((corner) => others.some((other) => Math.hypot(other.x - corner.x, other.y - corner.y) < CORNER_SLACK));
    if (shared.length < 2) fail('side "' + side + '" of (' + cell.x + ', ' + cell.y + ') shares no side with the cell across it on ' + tiling.id + '; fix: pass a side of Kit.edges.sidesFor("' + tiling.id + '")');
    return { x0: shared[0].x, y0: shared[0].y, x1: shared[1].x, y1: shared[1].y };
  };

  /** The outline of a set of squares: the corners where its line turns, every run along a row or a column. @param {Cell[]} cells @returns {Point[][]} */
  const outlineOfSquares = (cells) => {
    if (!cells.length) return [];
    const left = cells.reduce((least, cell) => Math.min(least, cell.x), Infinity), top = cells.reduce((least, cell) => Math.min(least, cell.y), Infinity);
    const right = cells.reduce((most, cell) => Math.max(most, cell.x), -Infinity);
    // A corner's key: its row times the corners a row can hold (one more than the cells, and one spare so the
    // column left of the first never lands on a cell of the row before).
    const span = right - left + 2;
    const keyOf = (x, y) => (y - top) * span + (x - left);
    const inSet = new Set(cells.map((cell) => keyOf(cell.x, cell.y)));
    const has = (x, y) => inSet.has(keyOf(x, y));
    // Every side of a cell that faces out of the set is an edge of the outline. It is kept by the corner it
    // leaves from, as one bit a heading: the top of a cell runs east from its top left corner, and so round.
    const leaving = new Map();
    const lay = (x, y, heading) => leaving.set(keyOf(x, y), (leaving.get(keyOf(x, y)) || 0) | (1 << heading));
    inSet.forEach((key) => {
      const x = left + (key % span), y = top + Math.floor(key / span);
      if (!has(x, y - 1)) lay(x, y, 0);
      if (!has(x + 1, y)) lay(x + 1, y, 1);
      if (!has(x, y + 1)) lay(x + 1, y + 1, 2);
      if (!has(x - 1, y)) lay(x, y + 1, HEADINGS.length - 1);
    });
    const walked = new Set();
    const edgeKey = (corner, heading) => corner * HEADINGS.length + heading;
    /** The loop an edge is part of: follow it, turning right first at each corner, until it comes round. */
    const loopFrom = (firstCorner, firstHeading) => {
      const corners = [], headings = [];
      let x = left + (firstCorner % span), y = top + Math.floor(firstCorner / span), heading = firstHeading;
      do {
        walked.add(edgeKey(keyOf(x, y), heading));
        corners.push({ x, y });
        headings.push(heading);
        x += HEADINGS[heading].x;
        y += HEADINGS[heading].y;
        const there = leaving.get(keyOf(x, y)) || 0, arrived = heading;
        // Where two cells of the set touch only at this corner two edges leave it: the right turn is the one
        // that stays with the cell this edge belongs to, so each cell keeps a loop of its own.
        heading = TURNS.map((turn) => (arrived + turn) % HEADINGS.length).find((candidate) => there & (1 << candidate));
      } while (!walked.has(edgeKey(keyOf(x, y), heading)));
      // Only the corners where the line turns: the edge before each is on another heading.
      const turns = corners.filter((_corner, index) => headings[index] !== headings[(index + headings.length - 1) % headings.length]);
      const first = turns.reduce((best, corner, index) => (corner.y < turns[best].y || (corner.y === turns[best].y && corner.x < turns[best].x) ? index : best), 0);
      return [...turns.slice(first), ...turns.slice(0, first)];
    };
    const loops = [];
    leaving.forEach((headings, corner) => {
      HEADINGS.forEach((_heading, heading) => {
        if (headings & (1 << heading) && !walked.has(edgeKey(corner, heading))) loops.push(loopFrom(corner, heading));
      });
    });
    return loops;
  };

  /**
   * A loop of `outline` moved into its own set by some distance: each corner goes that far in from both edges
   * that meet at it. Two sets that share an edge can then each draw a line just inside their own side of it,
   * and both lines are seen.
   * @param {Point[]} loop      one loop of outline(): corners only, the set on the right of the way it runs
   * @param {number} distance   in cells; under half a cell, or a passage one cell wide closes on itself
   * @returns {Point[]} as many corners, in the same order. Each corner moves along the bisector of the two edges that meet at it
   *   (a mitre), so every edge keeps its direction and ends up exactly `distance` from where it was, on squares and hexagons alike
   * @complexity O(corners)
   * @example Kit.boardGeometry.inset([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 1 }], 0.25)[0] // { x: 0.25, y: 0.25 }
   */
  const inset = (loop, distance) =>
    loop.map((corner, index) => {
      const before = loop[(index + loop.length - 1) % loop.length], after = loop[(index + 1) % loop.length];
      const direction = (from, to) => {
        const length = Math.hypot(to.x - from.x, to.y - from.y);
        return length > 0 ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length } : { x: 0, y: 0 };
      };
      const arriving = direction(before, corner), departing = direction(corner, after);
      // With y growing downwards, the right of a heading (x, y) is (-y, x): that is where the set lies.
      const rightOf = (heading) => ({ x: -heading.y, y: heading.x });
      const arrivingRight = rightOf(arriving), departingRight = rightOf(departing);
      // The mitre: the sum of the two normals, stretched so each edge moves a whole distance. A reversal (no corner worth the name) has nothing to stretch by.
      const alignment = arriving.x * departing.x + arriving.y * departing.y;
      const stretch = 1 + alignment > STRAIGHT_SLACK ? distance / (1 + alignment) : distance;
      return { x: corner.x + stretch * (arrivingRight.x + departingRight.x), y: corner.y + stretch * (arrivingRight.y + departingRight.y) };
    });

  /**
   * How far outside the opening an anchor may lie and still count as in it, in the caller's unit (a painter's
   * pixels): an anchor put on the opening's rim, carried through a camera's sums, lands a rounding error off it.
   */
  const CHIP_RIM_SLACK = 0.5;
  /**
   * Where the label chip of each of several outlined sets goes. A chip rides its set's edge: it is centred on
   * the first of the set's anchors that lies in the opening and where its box, kept inside the opening, meets
   * nothing blocked (a piece, a name) and no chip placed before it. When every such place meets something, the
   * first that meets no other chip is taken, else the first; a set with no anchor in the opening gets no chip.
   * All lengths are in one unit of the caller's choosing: a painter hands in pixels.
   * @param {Array<{id: string, anchors: Point[], width: number, height: number}>} chips  in the order they claim
   *   room; each with its anchors best first, and the size of its box
   * @param {Object} [options]
   * @param {Array<{x0: number, y0: number, x1: number, y1: number}>} [options.blocked]  boxes no chip should cover
   * @param {{x0: number, y0: number, x1: number, y1: number}} [options.opening]  the box chips are kept inside; default: unbounded
   * @param {number} [options.margin=0]  kept clear between a chip and the opening's edge
   * @returns {Array<{id: string, x: number, y: number, isClear: boolean}>} the top left corner of each chip
   *   that has a place, in the order given; isClear is false for one that had to cover something
   * @complexity O(chips x anchors x (blocked + chips)) at worst; a chip whose first anchor is free costs O(blocked + chips)
   * @example Kit.boardGeometry.chipPlaces([{ id: 'a', anchors: [{ x: 50, y: 20 }], width: 40, height: 10 }])[0] // { id: 'a', x: 30, y: 15, isClear: true }
   */
  const chipPlaces = (chips, { blocked = [], opening = UNBOUNDED, margin = 0 } = {}) => {
    const kept = (middle, length, from, to) => Kit.math.clamp(middle - length / 2, from + margin, Math.max(from + margin, to - margin - length));
    const taken = [], placed = [];
    chips.forEach((chip) => {
      const boxAt = (anchor) => {
        const x = kept(anchor.x, chip.width, opening.x0, opening.x1), y = kept(anchor.y, chip.height, opening.y0, opening.y1);
        return { x0: x, y0: y, x1: x + chip.width, y1: y + chip.height };
      };
      const inView = chip.anchors.filter((anchor) => anchor.x >= opening.x0 - CHIP_RIM_SLACK && anchor.x <= opening.x1 + CHIP_RIM_SLACK && anchor.y >= opening.y0 - CHIP_RIM_SLACK && anchor.y <= opening.y1 + CHIP_RIM_SLACK);
      if (!inView.length) return;
      const isFree = (box) => ![...blocked, ...taken].some((other) => boxesMeet(box, other));
      const isClearOfChips = (box) => !taken.some((other) => boxesMeet(box, other));
      const boxes = inView.map(boxAt);
      const clear = boxes.find(isFree);
      // With nowhere free a chip would rather cover a piece than another chip: a chip on a chip hides its words
      // whole, while a chip is drawn above the pieces (Kit.boardDraw's regionLabels layer), so its words stay read.
      const box = clear || boxes.find(isClearOfChips) || boxes[0];
      taken.push(box);
      placed.push({ id: chip.id, x: box.x0, y: box.y0, isClear: !!clear });
    });
    return placed;
  };

  /** The four corners of the box two points span, as a closed polyline. @param {Point[]} points @returns {Point[]} */
  const boxOutline = ([first, second]) => [first, { x: second.x, y: first.y }, second, { x: first.x, y: second.y }, first];

  /**
   * How far a point is from the ink of each kind of mark, in cells.
   * @type {Object<string, function(MarkLike, Point): number>}
   */
  const MARK_DISTANCES = {
    stroke: (mark, point) => Kit.line.nearest(mark.points, point).d,
    line: (mark, point) => Kit.line.nearest(mark.points, point).d,
    box: (mark, point) => Kit.line.nearest(boxOutline(mark.points), point).d,
    circle: (mark, point) => Math.abs(Math.hypot(point.x - mark.points[0].x, point.y - mark.points[0].y) - Math.hypot(mark.points[1].x - mark.points[0].x, mark.points[1].y - mark.points[0].y)),
    // A note is hit anywhere on its words: zero inside the box they fill, else the distance to that box.
    text: (mark, point) => {
      const start = mark.points[0], width = (mark.text || '').length * TEXT_CHARACTER_WIDTH;
      const outsideX = Math.max(start.x - point.x, 0, point.x - (start.x + width)), outsideY = Math.max(start.y - point.y, 0, point.y - (start.y + TEXT_LINE_HEIGHT));
      return Math.hypot(outsideX, outsideY);
    },
  };

  /**
   * Distance from a point to the ink of a mark.
   * @param {MarkLike} mark
   * @param {Point} point
   * @returns {number} cells; Infinity for a mark with no points or a kind this file does not know
   * @complexity O(points of the mark)
   */
  const markDistance = (mark, point) => {
    const measure = MARK_DISTANCES[mark.kind];
    const needed = mark.kind === 'stroke' || mark.kind === 'text' ? 1 : 2;
    return measure && Array.isArray(mark.points) && mark.points.length >= needed ? measure(mark, point) : Infinity;
  };

  /**
   * The marks whose ink passes within a tolerance of a point (an eraser's tip).
   * @param {MarkLike[]} marks
   * @param {Point} point
   * @param {number} tolerance  cells
   * @returns {MarkLike[]}
   * @complexity O(points of all marks)
   */
  const marksAt = (marks, point, tolerance) => marks.filter((mark) => markDistance(mark, point) <= tolerance);

  /**
   * The marks a person may erase: all of them, their own, or none, by the capability they were given.
   * @param {MarkLike[]} marks
   * @param {{erase?: 'none'|'own'|'all'}} [can]  capabilities; absent erases nothing
   * @param {string|null} [viewer]               this person's id, compared with each mark's owner for 'own'
   * @returns {MarkLike[]}
   * @complexity O(marks)
   */
  const erasable = (marks, can, viewer = null) => {
    const erase = (can && can.erase) || 'none';
    if (erase === 'all') return marks;
    return erase === 'own' && viewer !== null ? marks.filter((mark) => mark.owner === viewer) : [];
  };

  /**
   * Does this door stand open? A door is open when it stops neither a step nor a line of sight.
   * @param {{blocksMove?: boolean, blocksSight?: boolean}} terrain  the terrain of a cell or of a boundary
   * @returns {boolean}
   */
  const isOpenDoor = (terrain) => terrain.blocksMove !== true && terrain.blocksSight !== true;

  /**
   * Each side of a cell with how far a point is from it, in cells: the four sides of a square (the distance to the
   * line the side lies on, as it always was), or the six of a hexagon (the distance to the side itself).
   * @param {Point} point
   * @param {Cell} cell  the cell the point lies in
   * @param {Object} tiling  a Kit.tiling
   * @returns {Array<{side: string, gap: number}>}
   */
  const sidesNear = (point, cell, tiling) => {
    if (isSquares(tiling)) {
      const insideX = point.x - cell.x, insideY = point.y - cell.y;
      return [
        { side: 'north', gap: insideY },
        { side: 'south', gap: 1 - insideY },
        { side: 'west', gap: insideX },
        { side: 'east', gap: 1 - insideX },
      ];
    }
    return Kit.edges.sidesFor(tiling.id).map((side) => {
      const segment = sideSegment(cell, side, tiling);
      return { side, gap: Kit.line.nearest([{ x: segment.x0, y: segment.y0 }, { x: segment.x1, y: segment.y1 }], point).d };
    });
  };

  /**
   * The door under a point: a door that fills the cell the point lies in, or else a door on the boundary of
   * that cell nearest the point, when that boundary is within the tolerance. On hexagons the boundary is one of
   * the cell's six sides (Kit.edges.sidesFor), and its distance is that to the side itself.
   * @param {{get: function(number, number): *, tiling?: (string|Object), edges?: {at: function(number, number, string): *}|null}} board
   * @param {Point} point
   * @param {number} tolerance  cells from a boundary within which its door is pressed
   * @returns {{x: number, y: number, side: (string|null), isOpen: boolean}|null} the door as the board stores
   *   it (on squares an edge is the north or west side of a cell, on hexagons one of the sides Kit.edges stores
   *   by; side null is a door filling a cell); null when none
   * @complexity O(1)
   */
  const doorAt = (board, point, tolerance) => {
    const tiling = Kit.boardCamera.tilingOf(board);
    const cell = cellAt(point, tiling), terrain = board.get(cell.x, cell.y);
    if (terrain && terrain.isDoor) return { x: cell.x, y: cell.y, side: null, isOpen: isOpenDoor(terrain) };
    if (!board.edges) return null;
    const nearest = sidesNear(point, cell, tiling)
      .filter((candidate) => candidate.gap <= tolerance)
      .sort((first, second) => first.gap - second.gap)
      .map((candidate) => board.edges.at(cell.x, cell.y, candidate.side))
      .find((row) => row && row.isDoor);
    return nearest ? { x: nearest.x, y: nearest.y, side: nearest.side, isOpen: isOpenDoor(nearest) } : null;
  };

  /**
   * The cells within a brush of a point (a fog brush, a wide eraser), clipped to a board.
   * @param {Point} point
   * @param {number} radius            cells; 0 is the one cell under the point
   * @param {{w: number, h: number, tiling?: (string|Object)}} board  on hexagons the brush is a hexagon of cells: those at most
   *   as many steps from the cell under the point as the radius rounds to (a radius of 1 is seven cells)
   * @returns {Cell[]}
   * @complexity O(radius^2)
   */
  const brushCells = (point, radius, board) => {
    const tiling = Kit.boardCamera.tilingOf(board);
    if (!isSquares(tiling)) {
      const centre = tiling.cellAt(point), steps = Math.floor(radius + HALF_CELL);
      const near = tiling.cellsTouching({ x0: point.x - steps - 1, y0: point.y - steps - 1, x1: point.x + steps + 1, y1: point.y + steps + 1 });
      return near.filter((cell) => cell.x >= 0 && cell.y >= 0 && cell.x < board.w && cell.y < board.h && tiling.steps(centre, cell) <= steps).sort((first, second) => first.y - second.y || first.x - second.x);
    }
    const reach = Math.ceil(radius), centre = cellAt(point), side = 2 * reach + 1;
    return Array.from({ length: side * side }, (_unused, index) => ({ x: centre.x - reach + (index % side), y: centre.y - reach + Math.floor(index / side) })).filter(
      (cell) => cell.x >= 0 && cell.y >= 0 && cell.x < board.w && cell.y < board.h && Math.hypot(cell.x + HALF_CELL - point.x, cell.y + HALF_CELL - point.y) <= radius + HALF_CELL
    );
  };

  Kit.boardGeometry = {
    DEFAULT_SCALE, DEFAULT_CELL_PIXELS, SNAPS, STACK_SLOTS, PIECE_FILL, NAME_PLACES, NAME_BOX, CONE_OPENING, TEMPLATE_SHAPES,
    isRow, cellAt, centreOf, snap, sizeOf, footprint, pieceCentre, stackSlots, placedPieces, nameBox, nameLayout, namePlaces, nameAt, pieceAt, pieceNear, mayMove, scaleOf, rulerDistance, pathDistance, pathExtended,
    templateCells, markDistance, marksAt, erasable, isOpenDoor, doorAt, brushCells, rounded, outline, bandOutlines, rimSegments, sideSegment, inset, chipPlaces,
  };
})();
