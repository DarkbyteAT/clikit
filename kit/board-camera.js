/**
 * Kit board camera: where a flat board sits on a screen, as plain data and the maths over it.
 *
 * Owns:  the camera of a 2D board (`{ x, y, zoom }`: the board point at the centre of the part of the viewport no
 *        panel covers, and how many pixels a cell is drawn at), the two conversions between board points and
 *        screen pixels, and the moves a person makes: pan, zoom about a point, pinch, fit, centre on, keep in
 *        reach, bring a point into view, and the in-between cameras of a glide.
 *        Also which grid a board lies on (`tilingOf`): a board that names a `tiling` (a key of Kit.tiling.KINDS) is
 *        drawn on squares, or on hexagons with points up or flats up, and the camera's points are then the board's
 *        own: the pixel-like cell units of Kit.tiling, not column and row numbers.
 * Does not own: input (kit/board-gestures.js turns pointers and keys into calls here), drawing, or the board
 *        itself: every function takes sizes as arguments, so the same camera serves any flat map.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core tiling
 */
(() => {
  /** @typedef {{x: number, y: number}} Point  a point of the board in cells: (3.5, 2.5) is the centre of cell (3, 2) */
  /** @typedef {{x: number, y: number}} Pixel  a point of the viewport in CSS pixels from its top left corner */
  /**
   * @typedef {Object} Camera
   * @property {number} x     column coordinate, in cells, of the board point shown at the centre of the uncovered part of the viewport
   * @property {number} y     row coordinate of that point
   * @property {number} zoom  CSS pixels one cell is drawn at
   */
  /**
   * @typedef {Object} Insets   how much of each side of the viewport floating panels cover, in CSS pixels
   * @property {number} [top]
   * @property {number} [right]
   * @property {number} [bottom]
   * @property {number} [left]
   */
  /**
   * @typedef {Object} Viewport   the box a board is drawn in
   * @property {number} width     CSS pixels
   * @property {number} height    CSS pixels
   * @property {Insets} [insets]  the sides panels cover; "centre" then means the centre of what is left
   */
  /**
   * @typedef {Object} ZoomLimits
   * @property {number} min  fewest pixels a cell may be drawn at
   * @property {number} max  most
   * @property {number} [fitMax]  the most that "fit" may choose: a map of a few cells is not blown up to fill the
   *                              screen. Default 72, about a thumb and a half; the hand may zoom past it up to max
   */
  /** @typedef {{x0: number, y0: number, x1: number, y1: number}} CellRange  columns x0 to x1 - 1 and rows y0 to y1 - 1 */

  /**
   * How small and how large a cell may be drawn, in CSS pixels. At 6 the largest board a tabletop takes (128 cells
   * a side) fits a 768 pixel box and a piece is still a visible dot; at 160 one cell nearly fills the width of a
   * small phone, which is as close as reading a token's art needs. "Fit" stops at 72: a piece is then a
   * comfortable medallion, and a room of six cells does not fill a desktop screen with six paving stones.
   */
  const ZOOM_LIMITS = { min: 6, max: 160, fitMax: 72 };
  /**
   * Limits with every field: what a page left out is the default, so a page may hand in only what it changes.
   * @param {Partial<ZoomLimits>} [limits]
   * @returns {Required<ZoomLimits>}
   */
  const limitsOf = (limits) => ({ ...ZOOM_LIMITS, ...(limits || {}) });
  /** Share of the uncovered part of the viewport a fitted board fills: the rest is a margin, so its rim is seen to be the rim. */
  const FIT_SHARE = 0.94;
  /** Smallest uncovered width or height a camera works with, in pixels: panels that cover everything leave this much. */
  const SMALLEST_OPENING = 1;

  /** Sides of a cell on a grid of squares: such a cell is the unit square of its column and row, so a point's cell is the floor of its coordinates. */
  const SQUARE_SIDES = 4;
  /** The tiling a board lies on when it names none. */
  const DEFAULT_TILING_ID = 'square';
  /** Each tiling a board has named, made once: a tiling is a few closures, and it is asked on every pointer move and every frame. */
  const tilingsById = new Map();

  /**
   * The grid a board's cells lie on.
   * @param {{tiling?: (string|Object)}|null|undefined} board  names its grid in `tiling`: a key of Kit.tiling.KINDS ('square', 'square-sides', 'hex-pointy', 'hex-flat'), or a Kit.tiling itself; absent: squares
   * @returns {Object} a Kit.tiling
   * @throws when the board names a grid the kit does not have, listing the grids there are
   * @complexity O(1) after the first ask for each name
   * @example Kit.boardCamera.tilingOf({ w: 8, h: 8, tiling: 'hex-flat' }).sides // 6
   */
  const tilingOf = (board) => {
    const named = board ? board.tiling : undefined;
    if (named && typeof named === 'object') return named;
    const id = named || DEFAULT_TILING_ID;
    if (!tilingsById.has(id)) tilingsById.set(id, Kit.tiling.of(id));
    return tilingsById.get(id);
  };

  /** Does this tiling lie on whole columns and rows of unit squares (a cell is the floor of a point)? @param {{sides: number}} tiling @returns {boolean} */
  const isSquareGrid = (tiling) => tiling.sides === SQUARE_SIDES;

  /**
   * The box of the board that a range of cells fills: on squares the range itself; on hexagons the box round the
   * corners of the cells on the range's four edges, since every extreme of a block of hexagons lies on one of them.
   * @param {Object} tiling  a Kit.tiling
   * @param {CellRange} range  a range of at least one cell
   * @returns {{x0: number, y0: number, x1: number, y1: number}} in cells
   * @complexity O(columns + rows of the range)
   */
  const boxOfRange = (tiling, range) => {
    if (isSquareGrid(tiling)) return { x0: range.x0, y0: range.y0, x1: range.x1, y1: range.y1 };
    const along = (first, past) => Array.from({ length: Math.max(0, past - first) }, (_unused, index) => first + index);
    const edgeCells = [
      ...along(range.x0, range.x1).flatMap((x) => [{ x, y: range.y0 }, { x, y: range.y1 - 1 }]),
      ...along(range.y0, range.y1).flatMap((y) => [{ x: range.x0, y }, { x: range.x1 - 1, y }]),
    ];
    const corners = edgeCells.flatMap((cell) => tiling.corners(cell));
    const xs = corners.map((corner) => corner.x), ys = corners.map((corner) => corner.y);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  };

  /** The four insets of a viewport, each 0 when not given. @param {Viewport} viewport @returns {Required<Insets>} */
  const insetsOf = (viewport) => {
    const { top = 0, right = 0, bottom = 0, left = 0 } = viewport.insets || {};
    return { top, right, bottom, left };
  };

  /**
   * The part of a viewport no panel covers.
   * @param {Viewport} viewport
   * @returns {{x: number, y: number, width: number, height: number}} its top left corner and size, in pixels
   */
  const opening = (viewport) => {
    const insets = insetsOf(viewport);
    return {
      x: insets.left,
      y: insets.top,
      width: Math.max(SMALLEST_OPENING, viewport.width - insets.left - insets.right),
      height: Math.max(SMALLEST_OPENING, viewport.height - insets.top - insets.bottom),
    };
  };

  /**
   * The insets that leave the largest part of a board's box clear of the panels laid over it. Each side may be
   * pushed in past any of the panels; of every way of clearing them all, the one leaving the most room is taken.
   * A page measures its panels and hands the result to a board as `insets`, so "fit", "centre" and every label
   * the board keeps inside its opening land clear of them, however large the panels grow.
   * @param {{width: number, height: number}} size  the board's box, CSS pixels
   * @param {Array<{x0: number, y0: number, x1: number, y1: number}>} covers  the panels, CSS pixels from the box's
   *   top left corner; a panel with no area, or wholly outside the box, covers nothing
   * @param {{least?: Insets, gap?: number}} [options]  least: insets kept whatever the panels (a bar the page does
   *   not measure); gap: room kept between a panel and the opening, CSS pixels
   * @returns {Required<Insets>} `least` when no part of the box is clear
   * @complexity O(n^5) time, O(n) space, for n panels: each side tries n + 1 places, and each of the (n + 1)^4
   *   boxes is checked against every panel. A page has a handful of panels: eight cost about 50,000 steps.
   * @example Kit.boardCamera.insetsClearOf({ width: 800, height: 600 }, [{ x0: 0, y0: 0, x1: 300, y1: 100 }]) // { top: 100, right: 0, bottom: 0, left: 0 }
   */
  const insetsClearOf = (size, covers, { least = {}, gap = 0 } = {}) => {
    const floor = insetsOf({ ...size, insets: least });
    const inside = covers.filter((cover) => cover.x1 > Math.max(cover.x0, 0) && cover.y1 > Math.max(cover.y0, 0) && cover.x0 < size.width && cover.y0 < size.height);
    // Every place a side may stand: where the floor puts it, or just past a panel.
    const lefts = [floor.left, ...inside.map((cover) => cover.x1 + gap)].filter((x) => x >= floor.left);
    const tops = [floor.top, ...inside.map((cover) => cover.y1 + gap)].filter((y) => y >= floor.top);
    const rights = [size.width - floor.right, ...inside.map((cover) => cover.x0 - gap)].filter((x) => x <= size.width - floor.right);
    const bottoms = [size.height - floor.bottom, ...inside.map((cover) => cover.y0 - gap)].filter((y) => y <= size.height - floor.bottom);
    const isClear = (box) => !inside.some((cover) => cover.x0 < box.x1 && cover.x1 > box.x0 && cover.y0 < box.y1 && cover.y1 > box.y0);
    const boxes = lefts.flatMap((x0) => rights.flatMap((x1) => tops.flatMap((y0) => bottoms.map((y1) => ({ x0, y0, x1, y1 })))));
    const room = (box) => (box.x1 - box.x0) * (box.y1 - box.y0);
    const best = boxes.filter((box) => box.x1 > box.x0 && box.y1 > box.y0 && isClear(box)).reduce((most, box) => (!most || room(box) > room(most) ? box : most), null);
    if (!best) return floor;
    return { top: best.y0, right: size.width - best.x1, bottom: size.height - best.y1, left: best.x0 };
  };

  /**
   * Where to put a box so that all of it lies in the uncovered part of a viewport: centred on a pixel when
   * there is room, else pushed in from the side it would cross. What a label does, so that none is drawn under
   * a panel. A box larger than the opening starts at its top left.
   * @param {Viewport} viewport
   * @param {Pixel} centre  where the box would like its middle, in pixels
   * @param {{width: number, height: number}} size  of the box, in pixels
   * @param {number} [margin=0]  pixels kept clear between the box and the opening's edge
   * @returns {Pixel} the box's top left corner
   * @example Kit.boardCamera.keptInOpening({ width: 800, height: 600, insets: { right: 300 } }, { x: 700, y: 50 }, { width: 80, height: 20 }) // { x: 420, y: 40 }
   */
  const keptInOpening = (viewport, centre, size, margin = 0) => {
    const open = opening(viewport);
    const along = (middle, length, from, room) => Kit.math.clamp(middle - length / 2, from + margin, Math.max(from + margin, from + room - length - margin));
    return { x: along(centre.x, size.width, open.x, open.width), y: along(centre.y, size.height, open.y, open.height) };
  };

  /** The pixel the camera's own point is drawn at: the centre of the opening. @param {Viewport} viewport @returns {Pixel} */
  const focusOf = (viewport) => {
    const open = opening(viewport);
    return { x: open.x + open.width / 2, y: open.y + open.height / 2 };
  };

  /**
   * Where a board point is drawn.
   * @param {Camera} camera
   * @param {Viewport} viewport
   * @param {Point} point  in cells
   * @returns {Pixel}
   * @example Kit.boardCamera.toScreen({ x: 5, y: 5, zoom: 40 }, { width: 800, height: 600 }, { x: 6, y: 5 }) // { x: 440, y: 300 }
   */
  const toScreen = (camera, viewport, point) => {
    const focus = focusOf(viewport);
    return { x: focus.x + (point.x - camera.x) * camera.zoom, y: focus.y + (point.y - camera.y) * camera.zoom };
  };

  /**
   * The board point drawn at a pixel: the inverse of toScreen.
   * @param {Camera} camera
   * @param {Viewport} viewport
   * @param {Pixel} pixel
   * @returns {Point} in cells; Math.floor of each coordinate is the cell under the pixel
   */
  const toBoard = (camera, viewport, pixel) => {
    const focus = focusOf(viewport);
    return { x: camera.x + (pixel.x - focus.x) / camera.zoom, y: camera.y + (pixel.y - focus.y) / camera.zoom };
  };

  /** A zoom held inside limits. @param {number} zoom @param {ZoomLimits} [limits] @returns {number} */
  const heldZoom = (zoom, limits = ZOOM_LIMITS) => Kit.math.clamp(zoom, limitsOf(limits).min, limitsOf(limits).max);

  /**
   * The camera after the board is dragged by some pixels: the board follows the hand, so the camera's point moves
   * the other way.
   * @param {Camera} camera
   * @param {number} deltaX  pixels the hand moved right
   * @param {number} deltaY  pixels the hand moved down
   * @returns {Camera}
   */
  const panned = (camera, deltaX, deltaY) => ({ ...camera, x: camera.x - deltaX / camera.zoom, y: camera.y - deltaY / camera.zoom });

  /**
   * The camera after zooming by a factor while the board point under one pixel stays under it (a wheel turn
   * about the pointer, a pinch about its middle).
   * @param {Camera} camera
   * @param {Viewport} viewport
   * @param {Pixel} pixel             the pixel that keeps its board point
   * @param {number} factor           above 1 zooms in
   * @param {ZoomLimits} [limits]
   * @returns {Camera}
   */
  const zoomedAt = (camera, viewport, pixel, factor, limits = ZOOM_LIMITS) => {
    const anchor = toBoard(camera, viewport, pixel);
    const zoom = heldZoom(camera.zoom * factor, limits);
    const focus = focusOf(viewport);
    // Solve toScreen(next, anchor) = pixel for the next camera's point.
    return { x: anchor.x - (pixel.x - focus.x) / zoom, y: anchor.y - (pixel.y - focus.y) / zoom, zoom };
  };

  /**
   * The camera after two fingers move: the board point under the middle of the fingers stays under it, and the
   * zoom follows how far apart they are.
   * @param {Camera} camera
   * @param {Viewport} viewport
   * @param {[Pixel, Pixel]} before   where the two fingers were
   * @param {[Pixel, Pixel]} after    where they are now
   * @param {ZoomLimits} [limits]
   * @returns {Camera}
   */
  const pinched = (camera, viewport, before, after, limits = ZOOM_LIMITS) => {
    const middleOf = (pair) => ({ x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 });
    const spreadOf = (pair) => Math.hypot(pair[1].x - pair[0].x, pair[1].y - pair[0].y);
    const from = middleOf(before), to = middleOf(after);
    // Fingers that start on one pixel have no spread to compare with: that is a pan, not a zoom.
    const factor = spreadOf(before) > 0 ? spreadOf(after) / spreadOf(before) : 1;
    return zoomedAt(panned(camera, to.x - from.x, to.y - from.y), viewport, to, factor, limits);
  };

  /**
   * The camera that shows a whole board in the uncovered part of a viewport, centred, with a margin; or, given a
   * range of cells, just those (the part of a board a player has seen, so a phone is not filled with fog).
   * @param {{w: number, h: number, tiling?: (string|Object)}} board  columns and rows, and the grid they lie on
   * @param {Viewport} viewport
   * @param {ZoomLimits} [limits]
   * @param {CellRange|null} [range]        the cells to show; default (or an empty range): the whole board
   * @returns {Camera}
   * @example Kit.boardCamera.fit({ w: 20, h: 10 }, { width: 800, height: 600 }) // { x: 10, y: 5, zoom: 37.6 }
   */
  const fit = (board, viewport, limits = ZOOM_LIMITS, range = null) => {
    const shown = range && range.x1 > range.x0 && range.y1 > range.y0 ? range : { x0: 0, y0: 0, x1: board.w, y1: board.h };
    const box = boxOfRange(tilingOf(board), shown);
    const open = opening(viewport);
    const whole = limitsOf(limits);
    // "Fit" never blows a small map up past a comfortable cell: the hand may still zoom in further.
    const zoom = Kit.math.clamp(FIT_SHARE * Math.min(open.width / (box.x1 - box.x0), open.height / (box.y1 - box.y0)), whole.min, Math.min(whole.max, whole.fitMax));
    return { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2, zoom };
  };

  /**
   * The camera looking at a point: that point is drawn at the centre of the uncovered part, never under a panel.
   * @param {Camera} camera
   * @param {Point} point     in cells
   * @param {number} [zoom]   pixels per cell; default: unchanged
   * @returns {Camera}
   */
  const centredOn = (camera, point, zoom = camera.zoom) => ({ x: point.x, y: point.y, zoom });

  /**
   * A camera kept within reach of its board: its point never leaves the board, so a pan cannot lose the map, and
   * its zoom stays inside the limits.
   * @param {Camera} camera
   * @param {{w: number, h: number, tiling?: (string|Object)}} board
   * @param {ZoomLimits} [limits]
   * @returns {Camera}
   */
  const held = (camera, board, limits = ZOOM_LIMITS) => {
    const size = tilingOf(board).extent(board.w, board.h);
    return { x: Kit.math.clamp(camera.x, 0, size.width), y: Kit.math.clamp(camera.y, 0, size.height), zoom: heldZoom(camera.zoom, limits) };
  };

  /**
   * The cells that are at least partly inside a rectangle of the viewport, for drawing only those: the whole view, or
   * a strip of it that a pan has uncovered.
   * @param {Camera} camera
   * @param {Viewport} viewport
   * @param {{w: number, h: number, tiling?: (string|Object)}} board
   * @param {{x: number, y: number, width: number, height: number}} rectangle  in CSS pixels of the board's box
   * @param {number} [grow=0]  cells added on every side, for a painter that draws a little past its own cell
   * @returns {CellRange} clipped to the board; x1 <= x0 or y1 <= y0 when none of the board is in the rectangle. On hexagons
   *   the range is wide enough to hold the half-cell shift of every second row or column, so no cell in view is left out
   * @complexity O(1)
   */
  const cellsInRectangle = (camera, viewport, board, rectangle, grow = 0) => {
    const topLeft = toBoard(camera, viewport, { x: rectangle.x, y: rectangle.y });
    const bottomRight = toBoard(camera, viewport, { x: rectangle.x + rectangle.width, y: rectangle.y + rectangle.height });
    topLeft.x -= grow;
    topLeft.y -= grow;
    bottomRight.x += grow;
    bottomRight.y += grow;
    const tiling = tilingOf(board);
    if (!isSquareGrid(tiling)) {
      const cells = tiling.cellsTouching({ x0: topLeft.x, y0: topLeft.y, x1: bottomRight.x, y1: bottomRight.y });
      const columns = cells.map((cell) => cell.x), rows = cells.map((cell) => cell.y);
      return {
        x0: Kit.math.clamp(Math.min(...columns), 0, board.w),
        y0: Kit.math.clamp(Math.min(...rows), 0, board.h),
        x1: Kit.math.clamp(Math.max(...columns) + 1, 0, board.w),
        y1: Kit.math.clamp(Math.max(...rows) + 1, 0, board.h),
      };
    }
    return {
      x0: Kit.math.clamp(Math.floor(topLeft.x), 0, board.w),
      y0: Kit.math.clamp(Math.floor(topLeft.y), 0, board.h),
      x1: Kit.math.clamp(Math.ceil(bottomRight.x), 0, board.w),
      y1: Kit.math.clamp(Math.ceil(bottomRight.y), 0, board.h),
    };
  };

  /**
   * The cells that are at least partly inside a viewport, for drawing only those.
   * @param {Camera} camera
   * @param {Viewport} viewport
   * @param {{w: number, h: number, tiling?: (string|Object)}} board
   * @returns {CellRange} clipped to the board (see cellsInRectangle)
   * @complexity O(1)
   */
  const cellsInView = (camera, viewport, board) => cellsInRectangle(camera, viewport, board, { x: 0, y: 0, width: viewport.width, height: viewport.height });

  /**
   * The camera moved the least that brings a board point into the uncovered part of the viewport, with a margin
   * around it (a keyboard cursor that walks off the edge pulls the view after it). Unchanged when already inside.
   * @param {Camera} camera
   * @param {Viewport} viewport
   * @param {Point} point      in cells
   * @param {number} [margin]  cells kept between the point and the rim of the opening; default 1
   * @returns {Camera}
   */
  const revealed = (camera, viewport, point, margin = 1) => {
    const open = opening(viewport);
    // Half the opening in cells, less the margin; never negative, so a tiny opening simply centres the point.
    const reachX = Math.max(0, open.width / (2 * camera.zoom) - margin), reachY = Math.max(0, open.height / (2 * camera.zoom) - margin);
    return { ...camera, x: Kit.math.clamp(camera.x, point.x - reachX, point.x + reachX), y: Kit.math.clamp(camera.y, point.y - reachY, point.y + reachY) };
  };

  /**
   * The camera part of the way from one camera to another, for a glide. The point moves in a straight line; the
   * zoom moves by equal ratios, which is what looks like steady zooming.
   * @param {Camera} from
   * @param {Camera} to
   * @param {number} progress  0 (from) to 1 (to)
   * @returns {Camera}
   */
  const between = (from, to, progress) => {
    const share = Kit.math.clamp(progress, 0, 1);
    return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share, zoom: from.zoom * Math.pow(to.zoom / from.zoom, share) };
  };

  /** Are two cameras the same view? @param {Camera} first @param {Camera} second @returns {boolean} */
  const isSame = (first, second) => first.x === second.x && first.y === second.y && first.zoom === second.zoom;

  Kit.boardCamera = { ZOOM_LIMITS, tilingOf, isSquareGrid, boxOfRange, limitsOf, opening, insetsClearOf, keptInOpening, focusOf, toScreen, toBoard, panned, zoomedAt, pinched, fit, centredOn, held, cellsInView, cellsInRectangle, revealed, between, isSame };
})();
