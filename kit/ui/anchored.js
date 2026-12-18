/**
 * Kit ui anchored: a small surface stood beside a box, inside a room, clear of what it must not cover.
 *
 * Owns:  `Kit.ui.Anchored` (measures its child and stands it at the clearest place beside a box, holding the side
 *        it first chose while the box moves, or stands a smaller stand-in there when the child has no free place) and `Kit.ui.AnchoredAt` (stands its child at a place already found,
 *        for a caller that places several surfaces in one pass).
 * Does not own: the choice of a place (`Kit.uiLogic.placeBeside`, pure, in ui/anchor-logic.js), what is drawn there
 *        (a Bubble, a ContextMenu, a label), or which boxes count as taken: the caller hands them in.
 *
 * Every box is in CSS pixels of the positioned element the part is drawn in (its containing block): a board's own
 * box, say. The part is `position: absolute` in it.
 *
 * @layer presentation
 * @needs core ui ui/anchor-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, css, classes, useRef, useState, useLayoutEffect } = Kit.ui;
  const { placeBesideOrSmaller, ANCHOR_SIDES } = Kit.uiLogic;

  /**
   * The shapes `Kit.uiLogic.placeBeside` takes and gives (ui/anchor-logic.js), restated for this file's checks.
   * @typedef {{left: number, top: number, width: number, height: number}} PlaceBox a box, in CSS pixels
   * @typedef {Object} AnchorPlace where a surface stands
   * @property {'above'|'below'|'right'|'left'} side
   * @property {number} left
   * @property {number} top
   * @property {number} width
   * @property {number} height
   * @property {{edge: 'top'|'bottom'|'left'|'right', at: number}} tail
   * @property {number} along
   * @property {boolean} [covers]
   */

  /** The facing edge of a surface on each side: what a child is told while it is being measured, before it has a place. */
  const EDGE_OF_SIDE = Object.freeze({ above: 'bottom', below: 'top', right: 'left', left: 'right' });

  /** @param {?Object} one @param {?Object} other @returns {boolean} whether two places stand at the same spot on the same side */
  const isSamePlace = (one, other) =>
    one === other || (one !== null && other !== null && one.side === other.side && one.left === other.left && one.top === other.top && one.tail.at === other.tail.at);

  /**
   * A child stood at a place already found. With no place it is drawn unseen (so it can still be measured), takes no
   * press and is not read out.
   * @param {Object} props
   * @param {?AnchorPlace} props.place where it stands, from `Kit.uiLogic.placeBeside`; null for nowhere
   * @param {*|function(Object): *} props.children what stands there; a function is handed the place (or, with none, a
   *   stand-in on the first side so a tail can be drawn while it is measured)
   * @param {*} [props.elementRef] a ref given the element, for measuring
   * @param {boolean} [props.isSmaller] what stands there is a stand-in for something larger (said as `data-smaller`)
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @example html`<${AnchoredAt} place=${place}>${(at) => html`<${Bubble} tailToward=${at.tail}>Hello<//>`}<//>`
   */
  const AnchoredAt = ({ place, children, elementRef, isSmaller = false, class: className, id }) => {
    const isPlaced = place !== null && place !== undefined;
    const handed = isPlaced ? place : { side: ANCHOR_SIDES[0], tail: { edge: EDGE_OF_SIDE[ANCHOR_SIDES[0]], at: null } };
    const content = typeof children === 'function' ? children(handed) : children;
    return html`<div
      id=${id}
      ref=${elementRef}
      class=${classes('ui-anchored', className)}
      data-placed=${isPlaced ? 'true' : 'false'}
      data-side=${isPlaced ? place.side : undefined}
      data-smaller=${isSmaller ? 'true' : undefined}
      aria-hidden=${isPlaced ? undefined : 'true'}
      style=${isPlaced ? `left: ${place.left}px; top: ${place.top}px` : 'left: 0px; top: 0px'}
    >${content}</div>`;
  };

  /**
   * A small surface beside a box: over it first, then under, right and left, inside `room`, touching none of `taken`
   * and never the box itself, and of the free places the one covering least of `avoid`, tier by tier. The side it first
   * takes is held while it is up, so it follows its box and does not jump when something walks under it; it is chosen
   * anew only when its side has no free place left. When no place is free, a `smaller` stand-in is drawn in its stead
   * where one is free (a bubble's ellipsis for its words), and with none it is not shown (`onPlace(null)`): say the
   * same thing elsewhere, as a log does for speech. A surface that must open, as a menu the person asked for, says
   * `whenFull="cover"` and stands where it covers least instead. It measures what it draws after every drawing; the
   * whole child is measured while it is drawn, so key the part by its words when they change.
   * @param {Object} props
   * @param {PlaceBox} props.box what it stands beside, in CSS pixels of the element it is drawn in
   * @param {PlaceBox} props.room where it may stand, in the same pixels
   * @param {PlaceBox[]} [props.taken] boxes it may never touch: controls, other surfaces
   * @param {PlaceBox[][]} [props.avoid] boxes it had best not cover, in tiers, most important first
   * @param {'above'|'below'|'right'|'left'} [props.side] the side tried first
   * @param {number} [props.gap] room between the box and the surface, CSS pixels (`Kit.uiLogic.ANCHOR_GAP_PX`, 10, by default)
   * @param {'hide'|'cover'} [props.whenFull='hide'] when no place is free: not shown (or its `smaller` shown), or shown
   *   where it covers least
   * @param {*|function(Object): *} [props.smaller] what stands in for the child when the child has no free place: a
   *   function is handed its place, as `children` is. Placed the same way; when it has no free place either, nothing is
   *   shown. Give it a press that says the whole where it is read whole (a log), and let that surface go first, so the
   *   whole stands wherever it then fits
   * @param {function(?Object): void} [props.onPlace] told each new place, null when it has none: what a caller needs
   *   to keep later surfaces clear of this one. Hand a place on to the surfaces drawn after it only, never back: two
   *   surfaces that each kept clear of the other would chase each other round their boxes. A stand-in's place is told too
   * @param {*|function(Object): *} props.children what stands there; a function is handed the place, whose `tail` a
   *   Bubble points with
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @example
   * html`<${Anchored} box=${tokenBox} room=${boardBox} taken=${controls}>
   *   ${(place) => html`<${Bubble} tailToward=${place.tail}>Hold the bridge!<//>`}
   * <//>`
   * @example
   * html`<${Anchored} box=${tokenBox} room=${boardBox} taken=${[...controls, ...otherTokens]}
   *   smaller=${(place) => html`<${Bubble} small tailToward=${place.tail} onPress=${sayInLog}>${words}<//>`}>
   *   ${(place) => html`<${Bubble} tailToward=${place.tail}>${words}<//>`}
   * <//>`
   */
  const Anchored = ({ box, room, taken = [], avoid = [], side, gap, whenFull, smaller, onPlace, children, class: className, id }) => {
    const element = useRef(null);
    const held = useRef(null);
    // The last size of the whole child and of its stand-in: only the one drawn can be measured, so the other is remembered.
    const sizes = useRef({ whole: null, smaller: null });
    const [shown, setShown] = useState({ place: null, isSmaller: false });
    // Measured after every drawing: the words, the box or the room may all have changed, and the place follows them.
    useLayoutEffect(() => {
      const node = element.current;
      if (!node) return;
      const measured = { width: node.offsetWidth, height: node.offsetHeight };
      sizes.current = { ...sizes.current, [shown.isSmaller ? 'smaller' : 'whole']: measured };
      const hasStandIn = smaller !== undefined && smaller !== null;
      const next = placeBesideOrSmaller({ box, size: sizes.current.whole, smaller: hasStandIn ? sizes.current.smaller : undefined, room, taken, avoid, side, held: held.current, gap, whenFull });
      held.current = next.place;
      const isSamePlaceShown = isSamePlace(next.place, shown.place);
      if (isSamePlaceShown && next.isSmaller === shown.isSmaller) return;
      setShown(next);
      if (onPlace && !isSamePlaceShown) onPlace(next.place);
    });
    return html`<${AnchoredAt} place=${shown.place} elementRef=${element} class=${className} id=${id} isSmaller=${shown.isSmaller}>${shown.isSmaller ? smaller : children}<//>`;
  };

  css(`
    .ui-anchored { position: absolute; width: max-content; z-index: 2; pointer-events: none; }
    .ui-anchored > * { pointer-events: auto; }
    .ui-anchored[data-placed="false"] { visibility: hidden; }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { Anchored, AnchoredAt });
})();
