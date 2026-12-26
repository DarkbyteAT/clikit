/**
 * Kit facing: two people round one screen. A phone or tablet lies between them and each reads and plays from their
 * own end; or they sit side by side at a monitor and both read it upright.
 *
 * Owns:  `Kit.facing.layout` (the screen size -> where each seat's strip is, which way it faces, and the stage left
 *        between them), `toSeat` (a screen offset as the person in that seat sees it) and `box` (the CSS box that fills
 *        a seat's strip once it is turned).
 * Does not own: drawing the strip (`Kit.ui.Seat`, kit/ui/seat.js), gestures (`Kit.slingshot` reads what `toSeat`
 *        returns, so one aim rule serves both ends), the camera or whose turn it is.
 *
 * A tall screen puts the seats at its bottom and top, a wide one at its left and right. Seat 0 is always the bottom or
 * the left. `turn` is the way a seat faces, for gestures: pulling "back" is toward that person's own edge. `textTurn` is
 * the way its words face: the same when the screen lies flat between two people, 0 when both look at it from one side.
 *
 * Conventions: CSS pixels, x right, y DOWN; turns in degrees, clockwise.
 *
 * Pure (no DOM): runs in node and is unit-tested by tools/test-kit.js.
 */
(() => {
  const RADIANS_PER_DEGREE = Math.PI / 180;
  const QUARTER_TURN = 90;

  /**
   * @typedef {Object} Rect
   * @property {number} x left edge, pixels
   * @property {number} y top edge, pixels
   * @property {number} w
   * @property {number} h
   */

  /**
   * @typedef {Object} FacingSeat
   * @property {number} index 0 (bottom or left) or 1 (top or right)
   * @property {'bottom'|'top'|'left'|'right'} edge the screen edge this person sits at
   * @property {Rect} rect the strip that is theirs
   * @property {number} turn degrees clockwise from the screen's up to this person's forward
   * @property {number} textTurn degrees clockwise that their words are turned
   */

  /**
   * @typedef {Object} FacingLayout
   * @property {boolean} isAcross seats at the bottom and top (true) or at the left and right (false)
   * @property {[FacingSeat, FacingSeat]} seats
   * @property {Rect} stage what is left between the strips
   */

  /** The seats of each arrangement. A row's `strip` cuts its rectangle from the screen. */
  const ARRANGEMENTS = {
    across: [
      { edge: 'bottom', turn: 0, strip: (w, h, depth) => ({ x: 0, y: h - depth, w, h: depth }) },
      { edge: 'top', turn: 180, strip: (w, _h, depth) => ({ x: 0, y: 0, w, h: depth }) },
    ],
    beside: [
      { edge: 'left', turn: 90, strip: (_w, h, depth) => ({ x: 0, y: 0, w: depth, h }) },
      { edge: 'right', turn: -90, strip: (w, h, depth) => ({ x: w - depth, y: 0, w: depth, h }) },
    ],
  };

  /**
   * Shares a screen between two people.
   * @param {{w: number, h: number}} size the screen (`ctx.size` fits)
   * @param {Object} [options]
   * @param {number} [options.depth=150] how deep each seat's strip is, pixels, measured from its edge. When their words
   *   stay upright at the left and right, `uprightDepth` is used instead: a column of text needs more width
   * @param {number} [options.uprightDepth=220]
   * @param {boolean} [options.isFlat=true] does the screen lie flat between them? False for a monitor both look at from
   *   the same side: every word then stays upright (`matchMedia('(pointer: coarse)').matches` is a good guess)
   * @returns {FacingLayout}
   * @complexity O(1)
   * @example
   * const { seats, stage } = Kit.facing.layout(ctx.size, { depth: 150 });
   * seats[1] // { index: 1, edge: 'top', rect: { x: 0, y: 0, w: 390, h: 150 }, turn: 180, textTurn: 180 }
   */
  const layout = (size, { depth = 150, uprightDepth = 220, isFlat = true } = {}) => {
    if (!(size && size.w > 0 && size.h > 0)) throw new Error('Kit.facing.layout: the first argument is the screen size in pixels, e.g. Kit.facing.layout({ w: 390, h: 844 }).');
    const isAcross = size.h >= size.w;
    const stripDepth = !isAcross && !isFlat ? uprightDepth : depth;
    const seats = /** @type {[FacingSeat, FacingSeat]} */ (
      ARRANGEMENTS[isAcross ? 'across' : 'beside'].map(({ edge, turn, strip }, index) => ({ index, edge, rect: strip(size.w, size.h, stripDepth), turn, textTurn: isFlat ? turn : 0 }))
    );
    const stage = isAcross ? { x: 0, y: stripDepth, w: size.w, h: size.h - 2 * stripDepth } : { x: stripDepth, y: 0, w: size.w - 2 * stripDepth, h: size.h };
    return { isAcross, seats, stage };
  };

  /**
   * A movement on the screen as the person in a seat sees it: their right is +x, toward them is +y.
   * @param {{turn: number}} seat
   * @param {number} dx pixels right on the screen
   * @param {number} dy pixels down on the screen
   * @returns {{x: number, y: number}}
   * @example Kit.facing.toSeat(seats[1], 0, -80) // { x: 0, y: 80 }: up the screen is toward whoever sits at the top
   */
  const toSeat = (seat, dx, dy) => {
    const angle = -seat.turn * RADIANS_PER_DEGREE;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  };

  /**
   * The box to lay a seat's content out in, so that after turning it about its centre it exactly fills a rectangle.
   * @param {Rect} rect
   * @param {number} turn degrees; a multiple of 90
   * @returns {{left: number, top: number, width: number, height: number, turn: number}} pixels, before the turn
   * @example Kit.facing.box({ x: 0, y: 0, w: 150, h: 400 }, 90) // { left: -125, top: 125, width: 400, height: 150, turn: 90 }
   */
  const box = (rect, turn) => {
    const isSideways = Math.abs(turn / QUARTER_TURN) % 2 === 1;
    const [width, height] = isSideways ? [rect.h, rect.w] : [rect.w, rect.h];
    return { left: rect.x + (rect.w - width) / 2, top: rect.y + (rect.h - height) / 2, width, height, turn };
  };

  Kit.facing = { layout, toSeat, box };
})();
