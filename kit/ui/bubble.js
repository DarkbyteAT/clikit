/**
 * Kit ui bubble: words in a rounded surface with a tail toward who or what said them.
 *
 * Owns:  `Kit.ui.Bubble` (the words, cut to a number of lines with an ellipsis, on a surface of their own with a tail
 *        leaving one edge; or, `small`, an ellipsis standing for words that have no room, its dots pulsing (held still
 *        under reduced motion); it appears with a short rise, and still under reduced motion; with `onPress`, a press takes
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
  /** Seconds one pulse of a small bubble's ellipsis takes: slow, so it reads as someone speaking, not as an alarm. */
  const ELLIPSIS_PULSE_S = 1.2;
  /** Seconds between one dot's pulse and the next's: a third of a beat, so the pulse runs along the three dots. */
  const ELLIPSIS_STAGGER_S = 0.2;
  /** How many dots the ellipsis has: the written one's three. */
  const ELLIPSIS_DOTS = 3;

  /**
   * What a bubble holds: its words cut to their lines, or, small, three dots for the eye with the words kept for a
   * screen reader (the dots are hidden from it).
   * @param {*} children the words
   * @param {boolean} isSmall
   * @returns {*}
   */
  const bubbleContent = (children, isSmall) =>
    isSmall
      ? html`<span class="ui-bubble-dots" aria-hidden="true">${Array.from({ length: ELLIPSIS_DOTS }, (_, index) => html`<i key=${index} class="ui-bubble-dot"></i>`)}</span><span class="ui-visually-hidden">${children}</span>`
      : html`<span class="ui-bubble-words ui-lines-cut">${children}</span>`;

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
   * @param {boolean} [props.small=false] a small bubble with a pulsing ellipsis, for words that have no room (the stand-in
   *   `Kit.ui.Anchored` draws through its `smaller`); the words stay in it for a screen reader, and as its title when
   *   they are text. Give it an `onPress` that shows the whole line (in a log, and by letting its speaker speak first):
   *   a small bubble is a promise of words
   * @param {function(Event): void} [props.onPress] makes it pressable: a press calls this and goes no further
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when the tail's edge is not one of the four, mostLines is not a whole number from 1, or small is not true or false
   * @example html`<${Anchored} box=${token} room=${board}>${(at) => html`<${Bubble} tailToward=${at.tail} onPress=${hide}>Hold the bridge!<//>`}<//>`
   */
  const Bubble = ({ children, tailToward = 'bottom', mostLines = BUBBLE_MOST_LINES, small = false, onPress, class: className, id }) => {
    const tail = tailChecked(tailToward);
    const lines = mostLinesChecked(mostLines, 'Kit.ui.Bubble');
    if (typeof small !== 'boolean') throw new Error('Kit.ui.Bubble: small is ' + JSON.stringify(small) + '; fix: true or false, or leave it out for the whole words');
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
      data-small=${small ? 'true' : undefined}
      title=${small && typeof children === 'string' ? children : undefined}
      style=${`--ui-most-lines: ${lines}${tailStyle}`}
      onPointerDown=${isPressable ? stopHere : undefined}
      onPointerUp=${isPressable ? stopHere : undefined}
      onContextMenu=${isPressable ? stopHere : undefined}
      onClick=${isPressable ? press : undefined}
    >${bubbleContent(children, small)}</div>`;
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
    .ui-bubble[data-small="true"] { display: flex; align-items: center; justify-content: center; min-width: var(--ui-hit); padding: 6px 10px; }
    .ui-bubble-dots { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 4px; height: 1.35em; }
    .ui-bubble-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; animation: ui-bubble-dot ${ELLIPSIS_PULSE_S}s ease-in-out infinite; }
    ${Array.from({ length: ELLIPSIS_DOTS }, (_, index) => `.ui-bubble-dot:nth-child(${index + 1}) { animation-delay: ${index * ELLIPSIS_STAGGER_S}s; }`).join('\n    ')}
    @keyframes ui-bubble-in { from { opacity: 0; transform: translateY(4px); } }
    @keyframes ui-bubble-dot { 0%, 70%, 100% { opacity: .3; } 35% { opacity: 1; } }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { Bubble });
})();
