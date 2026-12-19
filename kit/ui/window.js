/**
 * Kit ui window: a floating window over a page's play, moved by its bar, as a tabletop's sheets and journals are.
 *
 * Owns:  `Kit.ui.Window` (a bar of a grip, an icon, the title, a minimize button and a close button over a body that
 *        scrolls; it takes the focus as it opens and keeps Tab inside while the focus is in it, Escape and the close
 *        button close it, and the focus goes back to what had it; dragged by its bar, or moved by the arrow keys on its
 *        grip, and kept inside the element it stands in, its bar always reachable).
 * Does not own: where a window stands at first (the page's layout puts it; `offset` is how far it was moved from
 *        there), which window is on top (`onRaise` says it was pressed; the page orders them), whether it is open
 *        or minimized (the page's state: stop drawing it on onClose). The kit's `Dialog` is modal and is another thing:
 *        a window leaves the rest of the page in reach of the pointer. The decisions are `Kit.uiLogic`'s
 *        (ui/window-logic.js).
 *
 * @layer presentation
 * @needs core ui ui/window-logic ui/core ui/icon
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, css, classes, read, uid, useRef, useEffect, Icon } = Kit.ui;
  const { windowRoomOf, windowMoved, windowNudgeOf, focusWrapped } = Kit.uiLogic;

  /** The words a window says until the caller gives its own: each button's spoken name, and the grip's verb before the title. */
  const WINDOW_WORDS = Object.freeze({ close: 'Close', minimize: 'Minimize', restore: 'Restore', move: 'Move' });
  /** The drawings of the bar's buttons, on the icon's 24-unit square: a cross, a bar, a plus, and six dots to hold. */
  const CLOSE_PATH = 'M6 6l12 12M18 6L6 18';
  const MINIMIZE_PATH = 'M6 12h12';
  const RESTORE_PATH = 'M6 12h12M12 6v12';
  const GRIP_PATH = 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01';
  /** A window that has not been moved stands at its home. */
  const NOT_MOVED = Object.freeze({ dx: 0, dy: 0 });
  /** What Tab can reach inside a window. Hidden ones (a minimized body) are left out by their size when it is used. */
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /** A value as a message quotes it: text in quotes, anything else as it prints. */
  const quoted = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value));
  /** @param {*} value @returns {boolean} whether it is text with something in it */
  const hasWords = (value) => typeof value === 'string' && value.trim() !== '';

  /**
   * The caller's words laid over the kit's, each checked.
   * @param {Object<string, string>|undefined} words
   * @returns {typeof WINDOW_WORDS}
   * @throws when a word is not one the window says, or is not text with words in it
   */
  const windowWordsOf = (words) => {
    if (words === undefined || words === null) return WINDOW_WORDS;
    Object.keys(words).forEach((name) => {
      if (!(name in WINDOW_WORDS)) throw new Error('Kit.ui.Window: words has no ' + quoted(name) + '; fix: give any of ' + Object.keys(WINDOW_WORDS).join(', '));
      if (!hasWords(words[name])) throw new Error('Kit.ui.Window: words.' + name + ' is ' + quoted(words[name]) + '; fix: give the word as text, or leave it out for ' + quoted(WINDOW_WORDS[name]));
    });
    return { ...WINDOW_WORDS, ...words };
  };

  /**
   * An offset checked.
   * @param {*} offset
   * @returns {{dx: number, dy: number}}
   * @throws when it is not two finite numbers
   */
  const offsetChecked = (offset) => {
    const isOffset = Boolean(offset) && [offset.dx, offset.dy].every((value) => typeof value === 'number' && Number.isFinite(value));
    if (!isOffset) throw new Error('Kit.ui.Window: offset is ' + quoted(JSON.stringify(offset)) + '; fix: give { dx, dy }, how far it was moved from its home in CSS pixels, or leave it out');
    return offset;
  };

  /**
   * How far a window may move each way inside the element it stands in, measured now.
   * @param {HTMLElement} node the window
   * @returns {{left: number, right: number, up: number, down: number}}
   */
  const roomOf = (node) => {
    const bar = /** @type {HTMLElement} */ (node.querySelector('.ui-window-bar'));
    return windowRoomOf(node.getBoundingClientRect(), node.parentElement.getBoundingClientRect(), bar.getBoundingClientRect().height);
  };

  /** @param {HTMLElement} node @returns {HTMLElement[]} what Tab reaches inside it now, in order */
  const controlsOf = (node) => /** @type {HTMLElement[]} */ ([...node.querySelectorAll(FOCUSABLE)]).filter((control) => control.getClientRects().length > 0);

  /**
   * What holds a window while it is open: the focus taken as it opens and handed back as it closes, Tab kept inside,
   * Escape, the drag by its bar and the arrows on its grip, and a move back inside when its area shrinks. Hooks live
   * here so the window's own drawing reads without a page.
   * @param {Object} props
   * @param {{dx: number, dy: number}} props.offset where it stands now
   * @param {function(string): void} props.onClose
   * @param {function({dx: number, dy: number}): void} [props.onMove]
   * @param {function(): void} [props.onRaise]
   * @param {*} props.children
   */
  const WindowHold = ({ offset, onClose, onMove, onRaise, children, ...attributes }) => {
    const root = useRef(null);
    const latest = useRef(null);
    latest.current = { offset, onClose, onMove, onRaise };
    /** The drag in hand: which pointer, where it began, where the window stood, and its room then. Null when none. */
    const drag = useRef(null);

    useEffect(() => {
      const node = root.current;
      const opener = /** @type {?HTMLElement} */ (document.activeElement);
      node.focus({ preventScroll: true });
      // A window left past an edge when its area shrank (a phone turned, a panel opened) is brought back in.
      const keepIn = () => {
        const { onMove: move, offset: at } = latest.current;
        if (!move) return;
        const kept = windowMoved(at, NOT_MOVED, roomOf(node));
        if (kept.dx !== at.dx || kept.dy !== at.dy) move(kept);
      };
      keepIn();
      window.addEventListener('resize', keepIn);
      return () => {
        window.removeEventListener('resize', keepIn);
        const focused = document.activeElement;
        const focusWasInside = !focused || focused === document.body || node.contains(focused);
        if (focusWasInside && opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus({ preventScroll: true });
      };
    }, []);

    /** Escape closes; Tab is kept inside; an arrow on the grip moves the window. @param {KeyboardEvent} event */
    const onKeyDown = (event) => {
      const node = root.current;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        latest.current.onClose('escape');
        return;
      }
      if (event.key === 'Tab') {
        const controls = controlsOf(node);
        const target = focusWrapped(controls.indexOf(/** @type {HTMLElement} */ (document.activeElement)), controls.length, event.shiftKey);
        if (target < 0) return;
        event.preventDefault();
        controls[target].focus();
        return;
      }
      const nudge = windowNudgeOf(event.key);
      const isOnGrip = event.target instanceof Element && event.target.classList.contains('ui-window-grip');
      if (!nudge || !isOnGrip || !latest.current.onMove) return;
      event.preventDefault();
      // The arrows belong to the grip here, not to the board or the game under the window.
      event.stopPropagation();
      latest.current.onMove(windowMoved(latest.current.offset, nudge, roomOf(node)));
    };

    /** A press raises the window; a press on its bar, not on one of its buttons, begins a drag. @param {PointerEvent} event */
    const onPointerDown = (event) => {
      const node = root.current;
      if (latest.current.onRaise) latest.current.onRaise();
      if (!latest.current.onMove || event.button !== 0 || !(event.target instanceof Element)) return;
      const bar = event.target.closest('.ui-window-bar');
      const button = event.target.closest('button');
      if (!bar || !node.contains(bar) || (button && !button.classList.contains('ui-window-grip'))) return;
      // No text is selected and no page scroll begins while the bar is held.
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      drag.current = { pointerId: event.pointerId, from: { x: event.clientX, y: event.clientY }, start: latest.current.offset, room: roomOf(node) };
    };
    /** @param {PointerEvent} event */
    const onPointerMove = (event) => {
      const held = drag.current;
      if (!held || held.pointerId !== event.pointerId) return;
      latest.current.onMove(windowMoved(held.start, { dx: event.clientX - held.from.x, dy: event.clientY - held.from.y }, held.room));
    };
    /** @param {PointerEvent} event */
    const onPointerEnd = (event) => {
      if (drag.current && drag.current.pointerId === event.pointerId) drag.current = null;
    };

    return html`<section
      ...${attributes}
      ref=${root}
      tabindex=${-1}
      onKeyDown=${onKeyDown}
      onPointerDown=${onPointerDown}
      onPointerMove=${onPointerMove}
      onPointerUp=${onPointerEnd}
      onPointerCancel=${onPointerEnd}
    >${children}</section>`;
  };

  /**
   * A floating window: a bar of a grip, an icon, its title, a minimize button and a close button, over a body that
   * scrolls. Put it in the element it may move inside (a layer over a board); the page's layout gives it its home and
   * `offset` how far it was moved from there. It takes the focus as it opens, keeps Tab inside while the focus is in
   * it, closes on Escape and on its close button (calling `onClose` with `'escape'` or `'close'`; stop drawing it
   * then), and gives the focus back to what had it. A pointer stays free to press anything outside it.
   * @param {Object} props
   * @param {string} props.title what the window is, on its bar
   * @param {*} [props.icon] a drawing before the title (a Kit.ui.Icon)
   * @param {function(string): void} props.onClose called with why it closes; you stop drawing it
   * @param {function(): void} [props.onMinimize] draws a minimize button, called on a press; you flip `minimized`
   * @param {boolean} [props.minimized=false] only the bar shows
   * @param {{dx: number, dy: number}} [props.offset={dx: 0, dy: 0}] how far it stands from its home, CSS pixels
   * @param {function({dx: number, dy: number}): void} [props.onMove] makes it movable: called with the new offset as
   *   its bar is dragged or an arrow is pressed on its grip, and when its area shrinks past it; you store it
   * @param {function(): void} [props.onRaise] called on any press in it, so the page can put it on top
   * @param {Partial<typeof WINDOW_WORDS>} [props.words] its spoken words, over the kit's (another language)
   * @param {*} [props.children] the body
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when there is no title or no onClose, a word is not text, or the offset is not two numbers
   * @example
   * html`<${Window} title="Journal" onClose=${close} offset=${moved.value} onMove=${(to) => (moved.value = to)}>
   *   <${Rows}>...<//>
   * <//>`
   */
  const Window = ({ title, icon, onClose, onMinimize, minimized = false, offset = NOT_MOVED, onMove, onRaise, words, children, class: className, id }) => {
    const titleText = read(title);
    if (!hasWords(titleText)) throw new Error('Kit.ui.Window: title is ' + quoted(titleText) + '; fix: name what the window holds, such as "Journal"');
    if (typeof onClose !== 'function') throw new Error('Kit.ui.Window: onClose is ' + quoted(onClose) + '; fix: pass a function that stops drawing the window, so it can always be closed');
    const said = windowWordsOf(words);
    const at = offsetChecked(read(offset));
    const isMinimized = read(minimized) === true;
    const canMove = typeof onMove === 'function';
    const titleId = uid('window');
    const minimize = (event) => {
      event.stopPropagation();
      onMinimize();
    };
    const close = (event) => {
      event.stopPropagation();
      onClose('close');
    };
    return html`<${WindowHold}
      id=${id}
      class=${classes('ui-window ui-floating', className)}
      role="dialog"
      aria-labelledby=${titleId}
      data-minimized=${isMinimized ? 'true' : undefined}
      data-movable=${canMove ? 'true' : undefined}
      style=${`translate: ${at.dx}px ${at.dy}px`}
      offset=${at}
      onClose=${onClose}
      onMove=${onMove}
      onRaise=${onRaise}
    >
      <div class="ui-window-bar">
        ${canMove ? html`<button type="button" class="ui-window-grip" aria-label=${said.move + ' ' + titleText}><${Icon} path=${GRIP_PATH} /></button>` : null}
        ${icon ? html`<span class="ui-window-icon">${icon}</span>` : null}
        <h2 id=${titleId} class="ui-window-title" title=${titleText}>${titleText}</h2>
        ${typeof onMinimize === 'function'
          ? html`<button type="button" class="ui-window-button" aria-label=${isMinimized ? said.restore : said.minimize} aria-expanded=${String(!isMinimized)} onClick=${minimize}><${Icon} path=${isMinimized ? RESTORE_PATH : MINIMIZE_PATH} /></button>`
          : null}
        <button type="button" class="ui-window-button ui-window-close" aria-label=${said.close} aria-keyshortcuts="Escape" onClick=${close}><${Icon} path=${CLOSE_PATH} /></button>
      </div>
      <div class="ui-window-body" hidden=${isMinimized}>${children}</div>
    <//>`;
  };

  // No border between the bar and the body: space parts them. The window stands apart from the board by its own
  // surface and a soft shadow.
  css(`
    .ui-window {
      position: relative; display: flex; flex-direction: column; width: var(--ui-window-width); max-width: 100%; max-height: 100%; min-height: 0;
      pointer-events: auto; color: var(--ink); background: var(--ui-float-floor); border-radius: var(--radius-lg);
      box-shadow: var(--shadow), 0 8px 24px rgba(0, 0, 0, .35); outline: none;
      animation: ui-window-in .16s ease-out;
    }
    .ui-window::before { background: var(--panel); }
    /* The window takes the focus as it opens. The ring goes on its title, not round the whole window, where it read as
       a second frame. Inset, so the bar's edge does not cut it. */
    .ui-window:focus-visible { outline: none; }
    .ui-window:focus-visible > .ui-window-bar > .ui-window-title { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: var(--radius); }
    .ui-window-bar { flex: none; display: flex; align-items: center; gap: 2px; min-height: var(--ui-hit); padding: 0 2px; user-select: none; -webkit-user-select: none; }
    .ui-window[data-movable="true"] > .ui-window-bar { cursor: grab; touch-action: none; }
    .ui-window-grip, .ui-window-button {
      flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--ui-hit); height: var(--ui-hit);
      border-radius: var(--radius); color: var(--dim); transition: color var(--ui-speed), background var(--ui-speed);
    }
    .ui-window-grip { cursor: grab; touch-action: none; }
    .ui-window-grip:hover, .ui-window-button:hover { color: var(--ink); background: color-mix(in srgb, var(--ink) 8%, transparent); }
    .ui-window-icon { flex: none; display: inline-flex; padding-left: 4px; color: var(--dim); }
    .ui-window-title { flex: 1 1 auto; min-width: 0; margin: 0; padding: 0 4px; font: 700 var(--ui-title-size) var(--display); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ui-window-bar > .ui-window-title:first-child { padding-left: var(--ui-pad); }
    .ui-window-body {
      flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: var(--ui-gap);
      overflow-y: auto; overscroll-behavior: contain; padding: 0 var(--ui-pad) var(--ui-pad);
    }
    .ui-window-body[hidden] { display: none; }
    @keyframes ui-window-in { from { opacity: 0; transform: translateY(6px) scale(.98); } }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { Window, WINDOW_WORDS });
})();
