/**
 * Kit ui bubble: words in a rounded surface with a tail toward who or what said them.
 *
 * Owns:  `Kit.ui.Bubble` (the words, cut to a number of lines with an ellipsis, on a surface of their own with a tail
 *        leaving one edge; it appears with a short rise, and still under reduced motion; with `onPress`, a press takes
 *        the press, calls back and reaches nothing under it, and without one every press passes through it).
 * Does not own: where it stands (put it in `Kit.ui.Anchored`, whose place gives the tail), how long it stays or who
 *        sees it (the caller's), or the whole of long words (say them where they can be read whole too, as a log does:
 *        a bubble is for a glance).
 *
 * @layer presentation
 * @needs core ui ui/parts-logic ui/anchor-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, css, classes } = Kit.ui;
  const { tailChecked, mostLinesChecked } = Kit.uiLogic;

  /** Lines a bubble shows before it cuts its words: about 120 characters at a phone's width, a sentence read at a glance. */
  const BUBBLE_MOST_LINES = 3;

  /** @typedef {{edge: 'top'|'bottom'|'left'|'right', at?: ?number}} AnchorTail where a tail leaves a surface (ui/anchor-logic.js) */

  /** @param {Event} event */
  const stopHere = (event) => event.stopPropagation();

  /**
   * Words in a rounded surface with a tail toward a point: speech over a token, a label on a pin. Its surface, ink,
   * width and text size are tokens (`--ui-bubble-surface`, `--ui-bubble-ink`, `--ui-bubble-width`,
   * `--ui-bubble-size`). It holds no control: a pressable bubble is a convenience for taking it off, and leaves by
   * itself for a keyboard.
   * @param {Object} props
   * @param {*} props.children the words
   * @param {AnchorTail|'top'|'bottom'|'left'|'right'} [props.tailToward='bottom'] the edge
   *   the tail leaves from, and how far along it in CSS pixels (the `tail` of an Anchored place); an edge alone puts it
   *   in the middle
   * @param {number} [props.mostLines=3] lines shown before the words are cut with an ellipsis
   * @param {function(Event): void} [props.onPress] makes it pressable: a press calls this and goes no further
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when the tail's edge is not one of the four, or mostLines is not a whole number from 1
   * @example html`<${Anchored} box=${token} room=${board}>${(at) => html`<${Bubble} tailToward=${at.tail} onPress=${hide}>Hold the bridge!<//>`}<//>`
   */
  const Bubble = ({ children, tailToward = 'bottom', mostLines = BUBBLE_MOST_LINES, onPress, class: className, id }) => {
    const tail = tailChecked(tailToward);
    const lines = mostLinesChecked(mostLines, 'Kit.ui.Bubble');
    const isPressable = typeof onPress === 'function';
    const tailStyle = tail.at === null ? '' : `; --ui-bubble-tail-at: ${tail.at}px`;
    const press = (event) => {
      stopHere(event);
      onPress(event);
    };
    return html`<div
      id=${id}
      class=${classes('ui-bubble', className)}
      data-edge=${tail.edge}
      data-pressable=${isPressable ? 'true' : undefined}
      style=${`--ui-most-lines: ${lines}${tailStyle}`}
      onPointerDown=${isPressable ? stopHere : undefined}
      onPointerUp=${isPressable ? stopHere : undefined}
      onContextMenu=${isPressable ? stopHere : undefined}
      onClick=${isPressable ? press : undefined}
    ><span class="ui-bubble-words ui-lines-cut">${children}</span></div>`;
  };

  // The tail is a square turned to a diamond, half of it out past the edge; the shadow is a drop shadow so the tail
  // casts it too. No border: the surface stands apart from the map by its own colour.
  css(`
    .ui-bubble {
      position: relative; display: block; width: max-content; max-width: var(--ui-bubble-width); padding: 6px 12px;
      color: var(--ui-bubble-ink); background: var(--ui-bubble-surface); border-radius: var(--radius-lg);
      font: 500 var(--ui-bubble-size) / 1.35 var(--body); overflow-wrap: anywhere; pointer-events: none;
      filter: drop-shadow(0 2px 6px rgba(0, 0, 0, .35)); animation: ui-bubble-in .2s ease-out;
    }
    .ui-bubble[data-pressable="true"] { pointer-events: auto; cursor: pointer; min-height: var(--ui-hit); display: flex; align-items: center; }
    .ui-bubble::after { content: ''; position: absolute; width: 12px; height: 12px; background: inherit; transform: rotate(45deg); }
    .ui-bubble[data-edge="bottom"]::after { bottom: -6px; left: calc(var(--ui-bubble-tail-at, 50%) - 6px); }
    .ui-bubble[data-edge="top"]::after { top: -6px; left: calc(var(--ui-bubble-tail-at, 50%) - 6px); }
    .ui-bubble[data-edge="left"]::after { left: -6px; top: calc(var(--ui-bubble-tail-at, 50%) - 6px); }
    .ui-bubble[data-edge="right"]::after { right: -6px; top: calc(var(--ui-bubble-tail-at, 50%) - 6px); }
    .ui-bubble-words { position: relative; z-index: 1; }
    @keyframes ui-bubble-in { from { opacity: 0; transform: translateY(4px); } }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { Bubble });
})();
