/**
 * Kit ui seat: a panel that faces the person sitting at one end of a shared screen.
 *
 * Owns:  `Kit.ui.Seat`: places its children over a rectangle and turns them to face a seat, keeping clear of the
 *        phone's notch and rounded corners at that edge.
 * Does not own: which rectangle or which way (`Kit.facing.layout`) or what is in the panel.
 *
 * Buttons, scroll panes and focus work as usual inside it: the browser maps touches through the turn.
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css } = Kit.ui;

  /** Which of the phone's safe-area insets lies at a turned panel's own bottom edge, by the edge the person sits at. */
  const INSET_BY_EDGE = { bottom: 'bottom', top: 'top', left: 'left', right: 'right' };

  /**
   * A panel turned to face a seat.
   * @param {Object} props
   * @param {Object} props.seat a `FacingSeat` of `Kit.facing.layout` (or a signal of one)
   * @param {Object} [props.rect] cover this rectangle instead of the seat's own strip: a card in the middle of the
   *   stage that turns round to whoever is choosing
   * @param {string} [props.label] accessible name of the region
   * @param {string} [props.class] extra CSS classes, on the turned box
   * @param {*} [props.children]
   * @example
   * const seats = signal(Kit.facing.layout(ctx.size).seats);
   * ctx.ui.mount(html`<${Seat} seat=${computed(() => seats.value[1])} label="Blue player">Your turn<//>`);
   */
  const Seat = ({ seat, rect, label, class: className, children }) => {
    const { edge, textTurn, rect: strip } = read(seat);
    const covered = read(rect);
    const { left, top, width, height, turn } = Kit.facing.box(covered || strip, textTurn);
    // An upright panel at the left or right edge has its side there, not its bottom, so the inset pads that side.
    const paddedSide = covered ? null : textTurn === 0 && edge !== 'bottom' ? edge : 'bottom';
    const padding = paddedSide ? `padding-${paddedSide}: env(safe-area-inset-${INSET_BY_EDGE[edge]}, 0px);` : '';
    return html`<section class=${classes('ui-seat', className)} aria-label=${label} data-edge=${edge} style=${`left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px; transform: rotate(${turn}deg); ${padding}`}>${children}</section>`;
  };

  css(`
    .ui-seat { position: fixed; display: flex; flex-direction: column; pointer-events: none; color: var(--ink); font-family: var(--body); }
  `);

  Kit.ui.Seat = Seat;
})();
