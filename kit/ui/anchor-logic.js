/**
 * Kit ui anchor logic: where a small surface stands beside a box, inside a room, clear of what it must not cover.
 *
 * Owns:  `Kit.uiLogic.placeBeside` (the clearest place beside a box: a side, a corner and where a tail meets the box,
 *        or null when no place is free, or with `whenFull: 'cover'` the place that covers least), `placeBesideOrSmaller`
 *        (the whole surface where it fits, else a smaller stand-in of it, else nothing), `spaceBeside` (how much room each side of a box has), `sharedArea` (how
 *        much two boxes overlap), `tailChecked` (a tail's edge and offset, checked) and `ANCHOR_SIDES`.
 * Does not own: drawing or measuring (`Kit.ui.Anchored` measures its child and stands it where this says), or which
 *        boxes a product counts as taken or would rather keep clear (the caller hands them in).
 *
 * Every box is `{ left, top, width, height }` in one coordinate space the caller chooses (CSS pixels of the element
 * the surface is drawn in, or of the window); a DOMRect is one. Pure: runs in node and is unit-tested by
 * tools/test-kit.js.
 *
 * @layer models
 * @needs core ui/logic
 */
(() => {
  /**
   * @typedef {Object} PlaceBox a box, in CSS pixels of the caller's coordinate space
   * @property {number} left
   * @property {number} top
   * @property {number} width
   * @property {number} height
   */
  /**
   * @typedef {'above'|'below'|'right'|'left'} AnchorSide which side of its box a surface stands on
   */
  /**
   * @typedef {Object} AnchorTail where a surface's tail leaves it to point at its box
   * @property {'top'|'bottom'|'left'|'right'} edge the edge of the surface the tail leaves from: the one facing the box
   * @property {number} at how far along that edge the tail stands, in CSS pixels from the edge's start (its left end
   *   for top and bottom, its top end for left and right)
   */
  /**
   * @typedef {Object} AnchorPlace where a surface stands
   * @property {AnchorSide} side the side of the box it stands on
   * @property {number} left its left edge, in the caller's coordinate space
   * @property {number} top its top edge
   * @property {number} width its width, as handed in
   * @property {number} height its height, as handed in
   * @property {AnchorTail} tail where a tail meets it, pointing at the box
   * @property {number} along how far it is slid along its side from standing centred on the box, in CSS pixels
   *   (positive is right or down): with `side`, what `held` keeps
   * @property {boolean} [covers] true when no place was free and this one covers something taken, or its own box (only
   *   with `whenFull: 'cover'`)
   */

  /** The sides tried, in order, when the caller names none first: over the box first, the way speech and labels stand. */
  /** @type {ReadonlyArray<AnchorSide>} */
  const ANCHOR_SIDES = Object.freeze(['above', 'below', 'right', 'left']);
  /** Room between the box and the surface, in CSS pixels: a tail's length (8) and a little air, so the tail never touches what it points at. */
  const ANCHOR_GAP_PX = 10;
  /** How far apart the places tried along one side are, in CSS pixels: fine enough to fit a gap only a little wider than the surface. */
  const ANCHOR_STEP_PX = 8;
  /** How far a tail stays from the corners of its edge, in CSS pixels: past a rounded corner (the kit's largest radius is 14). */
  const TAIL_INSET_PX = 12;
  /** How finely what a place covers of a box it would rather keep clear is weighed: in quarters, so a sliver more or less of it moves nothing. */
  const AVOID_SHARE_STEPS = 4;

  /**
   * Per side: the edge of the surface that faces the box, and whether the side runs across (left to right) or down.
   * @type {Readonly<Record<AnchorSide, {edge: AnchorTail['edge'], isAcross: boolean}>>}
   */
  const SIDE_GEOMETRY = Object.freeze({
    above: { edge: 'bottom', isAcross: true },
    below: { edge: 'top', isAcross: true },
    right: { edge: 'left', isAcross: false },
    left: { edge: 'right', isAcross: false },
  });
  const TAIL_EDGES = Object.freeze(['top', 'bottom', 'left', 'right']);

  /** Throw a refusal naming the call and the fix. @param {string} call @param {string} message @returns {never} */
  function refuse(call, message) {
    throw new Error('Kit.uiLogic.' + call + ': ' + message);
  }

  /** @param {*} box @returns {boolean} whether every length of a box is a finite number and its sides are not negative */
  const isMeasured = (box) =>
    Boolean(box) && [box.left, box.top, box.width, box.height].every(Number.isFinite) && box.width >= 0 && box.height >= 0;

  /**
   * How much two boxes overlap.
   * @param {PlaceBox} one
   * @param {PlaceBox} other
   * @returns {number} the area they share, in square CSS pixels; 0 when they only touch or are apart
   * @complexity O(1) time and space
   * @example sharedArea({ left: 0, top: 0, width: 10, height: 10 }, { left: 5, top: 5, width: 10, height: 10 }) // 25
   */
  const sharedArea = (one, other) => {
    const wide = Math.min(one.left + one.width, other.left + other.width) - Math.max(one.left, other.left);
    const tall = Math.min(one.top + one.height, other.top + other.height) - Math.max(one.top, other.top);
    return wide > 0 && tall > 0 ? wide * tall : 0;
  };

  /**
   * How much of a box a place covers, in quarters of the smaller of the two: a token smaller than the surface counts by
   * how much of the token is hidden, and ground larger than the surface by how much of the surface lies over it.
   * @param {PlaceBox} place
   * @param {PlaceBox} kept
   * @returns {number} 0 to AVOID_SHARE_STEPS
   */
  const quartersCovered = (place, kept) => {
    const smaller = Math.min(place.width * place.height, kept.width * kept.height);
    return smaller > 0 ? Math.ceil((sharedArea(place, kept) / smaller) * AVOID_SHARE_STEPS) : 0;
  };

  /**
   * How much room each side of a box has inside a room, past the gap: the most a surface standing there could measure
   * across its side's depth (height above and below, width right and left).
   * @param {PlaceBox} box
   * @param {PlaceBox} room
   * @param {number} [gap=ANCHOR_GAP_PX] room kept between the box and the surface, CSS pixels
   * @returns {{above: number, below: number, right: number, left: number}} CSS pixels, never below 0
   * @complexity O(1) time and space
   * @example spaceBeside({ left: 100, top: 100, width: 40, height: 40 }, { left: 0, top: 0, width: 400, height: 300 }, 10) // { above: 90, below: 150, right: 250, left: 90 }
   */
  const spaceBeside = (box, room, gap = ANCHOR_GAP_PX) => ({
    above: Math.max(0, box.top - gap - room.top),
    below: Math.max(0, room.top + room.height - (box.top + box.height + gap)),
    right: Math.max(0, room.left + room.width - (box.left + box.width + gap)),
    left: Math.max(0, box.left - gap - room.left),
  });

  /**
   * A tail as a part draws it: an edge name, or an edge and how far along it.
   * @param {AnchorTail|string} tail
   * @returns {{edge: string, at: ?number}} `at` null for the middle of the edge
   * @throws when the edge is not one of top, bottom, left, right, or `at` is not a finite number of pixels
   * @complexity O(1) time and space
   * @example tailChecked('bottom') // { edge: 'bottom', at: null }
   */
  const tailChecked = (tail) => {
    const edge = typeof tail === 'string' ? tail : tail && tail.edge;
    if (!TAIL_EDGES.includes(edge)) refuse('tailChecked', 'the tail\'s edge is ' + JSON.stringify(edge) + '; fix: give one of ' + TAIL_EDGES.join(', ') + ' (the edge facing what the tail points at), or the `tail` of a place from placeBeside');
    const at = typeof tail === 'string' || tail.at === undefined || tail.at === null ? null : tail.at;
    if (at !== null && !Number.isFinite(at)) refuse('tailChecked', 'the tail\'s `at` is ' + JSON.stringify(at) + '; fix: give a number of CSS pixels from the edge\'s start, or leave it out for the middle');
    return { edge, at };
  };

  /**
   * The sides to try, in order: the held side alone first when there is one, then the caller's first side, then the rest.
   * @param {?AnchorSide} first
   * @returns {AnchorSide[]}
   */
  const sidesInOrder = (first) => {
    if (first === undefined || first === null) return [...ANCHOR_SIDES];
    if (!ANCHOR_SIDES.includes(first)) refuse('placeBeside', 'side is ' + JSON.stringify(first) + '; fix: give one of ' + ANCHOR_SIDES.join(', ') + ', or leave it out to try them in that order');
    return [first, ...ANCHOR_SIDES.filter((side) => side !== first)];
  };

  /**
   * Every place on one side of a box where a surface stands inside the room and its tail can reach the box, nearest to
   * standing centred first. The surface is slid along the side in steps, and each step is held inside the room; a
   * place whose tail would have to leave the box's span, or that the room cannot hold across the side's depth, is dropped.
   * @param {AnchorSide} side
   * @param {{box: PlaceBox, size: {width: number, height: number}, room: PlaceBox, gap: number}} placing
   * @returns {AnchorPlace[]}
   * @complexity O((surface length + box length) / ANCHOR_STEP_PX) time and space
   */
  const placesOnSide = (side, { box, size, room, gap }) => {
    const { edge, isAcross } = SIDE_GEOMETRY[side];
    // "Along" is the axis the side runs on; "depth" is the axis away from the box.
    const boxStart = isAcross ? box.left : box.top;
    const boxLength = isAcross ? box.width : box.height;
    const partLength = isAcross ? size.width : size.height;
    const roomStart = isAcross ? room.left : room.top;
    const roomEnd = roomStart + (isAcross ? room.width : room.height) - partLength;
    if (roomEnd < roomStart) return [];
    const depth = {
      above: box.top - gap - size.height,
      below: box.top + box.height + gap,
      right: box.left + box.width + gap,
      left: box.left - gap - size.width,
    }[side];
    const depthStart = isAcross ? room.top : room.left;
    const depthEnd = depthStart + (isAcross ? room.height : room.width) - (isAcross ? size.height : size.width);
    if (depth < depthStart || depth > depthEnd) return [];
    const centred = boxStart + boxLength / 2 - partLength / 2;
    // Slid far enough either way that the part and the box's span no longer share a tail's width, then no further.
    const reach = (partLength + boxLength) / 2;
    const steps = Math.ceil(reach / ANCHOR_STEP_PX);
    const offsets = [0, ...Array.from({ length: steps }, (_, index) => (index + 1) * ANCHOR_STEP_PX).flatMap((offset) => [offset, -offset])];
    const starts = offsets.map((offset) => Math.min(roomEnd, Math.max(roomStart, centred + offset)));
    const uniqueStarts = starts.filter((start, index) => starts.indexOf(start) === index);
    return uniqueStarts.flatMap((start) => {
      // The tail meets the box's middle, held inside both the box's span and the part's straight edge.
      const lowest = Math.max(start + TAIL_INSET_PX, boxStart);
      const highest = Math.min(start + partLength - TAIL_INSET_PX, boxStart + boxLength);
      if (lowest > highest) return [];
      const tailPoint = Math.min(highest, Math.max(lowest, boxStart + boxLength / 2));
      const left = isAcross ? start : depth;
      const top = isAcross ? depth : start;
      return [{ side, left, top, width: size.width, height: size.height, tail: { edge, at: tailPoint - start }, along: start - centred }];
    });
  };

  /**
   * How a place weighs against the boxes it would rather keep clear: one number per tier, most important first.
   * @param {AnchorPlace} place
   * @param {PlaceBox[][]} avoid
   * @returns {number[]}
   */
  const weightsOf = (place, avoid) => avoid.map((tier) => tier.reduce((sum, kept) => sum + quartersCovered(place, kept), 0));

  /** @param {number[]} one @param {number[]} other @returns {number} negative when `one` covers less, tier by tier */
  const lighterFirst = (one, other) => {
    const differing = one.findIndex((weight, tier) => weight !== other[tier]);
    return differing === -1 ? 0 : one[differing] - other[differing];
  };

  /** @param {number} value @param {number} lowest @param {number} highest @returns {number} value held between the two; the lowest wins when they cross */
  const heldBetween = (value, lowest, highest) => Math.max(lowest, Math.min(value, highest));

  /**
   * A place on each side as near the box as the room lets it stand, centred on the box and then pushed wholly inside the
   * room, whatever it covers: the places tried when nothing beside the box is free and the caller would rather cover than
   * not draw. Its tail is held inside the part's straight edge, aimed at the box's middle.
   * @param {AnchorSide[]} sides
   * @param {{box: PlaceBox, size: {width: number, height: number}, room: PlaceBox, gap: number}} placing
   * @returns {AnchorPlace[]}
   */
  const pushedInsidePlaces = (sides, { box, size, room, gap }) =>
    sides.map((side) => {
      const { edge, isAcross } = SIDE_GEOMETRY[side];
      const standing = {
        above: { left: box.left + box.width / 2 - size.width / 2, top: box.top - gap - size.height },
        below: { left: box.left + box.width / 2 - size.width / 2, top: box.top + box.height + gap },
        right: { left: box.left + box.width + gap, top: box.top + box.height / 2 - size.height / 2 },
        left: { left: box.left - gap - size.width, top: box.top + box.height / 2 - size.height / 2 },
      }[side];
      const left = heldBetween(standing.left, room.left, room.left + room.width - size.width);
      const top = heldBetween(standing.top, room.top, room.top + room.height - size.height);
      const start = isAcross ? left : top;
      const partLength = isAcross ? size.width : size.height;
      const boxMiddle = isAcross ? box.left + box.width / 2 : box.top + box.height / 2;
      const tailAt = heldBetween(boxMiddle - start, TAIL_INSET_PX, partLength - TAIL_INSET_PX);
      const centred = boxMiddle - partLength / 2;
      return { side, left, top, width: size.width, height: size.height, tail: { edge, at: tailAt }, along: start - centred, covers: true };
    });

  /** What a surface does when no place beside its box is free: is not drawn, or stands where it covers least. */
  const WHEN_FULL = Object.freeze(['hide', 'cover']);

  /**
   * The clearest place for a surface beside a box: inside `room`, touching none of `taken` and never its own box, and of
   * those, the one that covers least of `avoid`, tier by tier. Of places that weigh the same, the first side in order
   * wins, and on a side the place nearest to standing centred on the box. With `held` (the place chosen when the surface
   * appeared), its side is kept while any place on it is free, nearest to where it stood along that side, whatever
   * `avoid` says, so what walks under a surface never moves it; when its side has no free place left, the place is
   * chosen anew.
   * @param {Object} placing
   * @param {PlaceBox} placing.box what the surface stands beside and its tail points at
   * @param {{width: number, height: number}} placing.size the surface's size, CSS pixels
   * @param {PlaceBox} placing.room where the surface may stand: it stays wholly inside
   * @param {PlaceBox[]} [placing.taken] boxes the surface may never touch (other surfaces, controls, what must stay seen)
   * @param {PlaceBox[][]} [placing.avoid] boxes it had best not cover, in tiers, most important first; each box is weighed
   *   by how much of it (or of the surface, when the box is larger) is covered, in quarters
   * @param {AnchorSide} [placing.side] the side tried first; the others follow in ANCHOR_SIDES order
   * @param {?AnchorPlace} [placing.held] the place the surface stands at now, to keep its side
   * @param {number} [placing.gap=ANCHOR_GAP_PX] room between the box and the surface, CSS pixels
   * @param {'hide'|'cover'} [placing.whenFull='hide'] when no place is free: 'hide' gives null, so the surface is not drawn
   *   (speech, which can wait); 'cover' gives the place, pushed inside the room, that covers least of `taken`, then of the
   *   box, then of `avoid`, marked `covers` (a menu the person asked for, which must open)
   * @returns {?AnchorPlace} null when no place is free and `whenFull` is 'hide', or when a length is not a number (a page
   *   not laid out yet)
   * @throws when `side` or `held.side` is not one of ANCHOR_SIDES, or `whenFull` is not one of WHEN_FULL
   * @complexity O(S·K·n) time and O(S·K) space: S sides (4), K places along a side ((surface + box length) / 8 px), n
   *   boxes taken or avoided
   * @example
   * placeBeside({ box: { left: 100, top: 100, width: 40, height: 40 }, size: { width: 80, height: 30 }, room: { left: 0, top: 0, width: 400, height: 300 } });
   * // { side: 'above', left: 80, top: 60, width: 80, height: 30, tail: { edge: 'bottom', at: 40 }, along: 0 }
   */
  const placeBeside = ({ box, size, room, taken = [], avoid = [], side, held = null, gap = ANCHOR_GAP_PX, whenFull = 'hide' }) => {
    const sides = sidesInOrder(side);
    if (!WHEN_FULL.includes(whenFull)) refuse('placeBeside', 'whenFull is ' + JSON.stringify(whenFull) + '; fix: give ' + WHEN_FULL.map((each) => JSON.stringify(each)).join(' or ') + ', or leave it out for "hide"');
    if (held !== null && held !== undefined) sidesInOrder(held.side);
    const measuredSize = size && { left: 0, top: 0, width: size.width, height: size.height };
    if (![box, room, measuredSize, ...taken, ...avoid.flat()].every(isMeasured) || !Number.isFinite(gap)) return null;
    // A place beside the box stands a gap off it, so it never covers its own box: only what is taken can block it.
    const isFree = (place) => taken.every((kept) => sharedArea(place, kept) === 0);
    const placing = { box, size, room, gap };
    if (held) {
      const heldPlaces = placesOnSide(held.side, placing).filter(isFree);
      const nearestToHeld = heldPlaces.reduce((best, place) => (best === null || Math.abs(place.along - held.along) < Math.abs(best.along - held.along) ? place : best), null);
      if (nearestToHeld !== null) return nearestToHeld;
    }
    const beside = sides.flatMap((each) => placesOnSide(each, placing));
    const free = beside.filter(isFree);
    // Places are already in order (side, then nearness to centred), so the first of the lightest wins a tie.
    const lightest = (places, tiers) =>
      places.map((place) => ({ place, weights: weightsOf(place, tiers) })).reduce((best, one) => (lighterFirst(one.weights, best.weights) < 0 ? one : best)).place;
    if (free.length > 0) return lightest(free, avoid);
    if (whenFull === 'hide') return null;
    // What must not be covered now weighs first, as tiers above what had best not be: what is taken (a control, other
    // words) before the surface's own box, which a menu may stand over as it does in most tabletops.
    const covering = [...beside.map((place) => ({ ...place, covers: true })), ...pushedInsidePlaces(sides, placing)];
    return lightest(covering, [taken, [box], ...avoid]);
  };

  /**
   * The place for a surface or, when the whole of it has no free place, for a smaller stand-in of it (a bubble's
   * ellipsis in place of its words): the whole surface first, then the stand-in, each through placeBeside with the same
   * room, taken boxes, tiers and held side. Only when neither has a free place is nothing drawn.
   * @param {Parameters<typeof placeBeside>[0] & {smaller?: ?{width: number, height: number}}} placing what placeBeside
   *   takes, `size` being the whole surface's, and `smaller`: the stand-in's size, CSS pixels; left out when there is no
   *   stand-in, null while it has not been measured yet
   * @returns {{place: ?AnchorPlace, isSmaller: boolean}} `isSmaller`: the stand-in is what is drawn, at `place`; with no
   *   place it is drawn unseen (to be measured, or because it has no free place either)
   * @throws what placeBeside throws
   * @complexity twice placeBeside's at most: O(S·K·n) time and O(S·K) space
   * @example
   * placeBesideOrSmaller({ box: token, size: words, smaller: dots, room: board, taken: controls });
   * // { place: { side: 'above', ... }, isSmaller: true } when only the dots fit
   */
  const placeBesideOrSmaller = (placing) => {
    const { smaller, ...wholePlacing } = placing;
    const whole = placeBeside(wholePlacing);
    if (whole !== null || smaller === undefined) return { place: whole, isSmaller: false };
    if (smaller === null) return { place: null, isSmaller: true };
    return { place: placeBeside({ ...wholePlacing, size: smaller }), isSmaller: true };
  };

  Object.assign(Kit.uiLogic, { ANCHOR_SIDES, ANCHOR_GAP_PX, WHEN_FULL, placeBeside, placeBesideOrSmaller, spaceBeside, sharedArea, tailChecked });
})();
