/**
 * Kit ui context menu: the short menu that opens on a thing, as a right click or a long press opens one.
 *
 * Owns:  `Kit.ui.ContextMenu` (a title, at most one quiet line about the thing, a close button and its rows as one
 *        named menu: the first row has the focus when it opens; arrows, Home and End move; a row's key presses it;
 *        Escape, Tab, the close button or a press anywhere outside close it, and the focus goes back where it was) and
 *        `Kit.ui.MenuRow` (one row: a verb, at most a few words of note, a key cap).
 * Does not own: where the menu stands (put it in `Kit.ui.Anchored` beside the thing), what a row does, or whether a
 *        row's press closes the menu (call your onClose from the row's onPress when it should). The kit's `Menu` is
 *        the main menu of games (ui/menu.js), another thing. What a key does is `Kit.uiLogic.menuKeyAction`.
 *
 * @layer presentation
 * @needs core ui sfx ui/parts-logic ui/core ui/icon ui/keycap
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, css, classes, read, uid, useRef, useEffect, Icon, Keycap } = Kit.ui;
  const { menuKeyAction } = Kit.uiLogic;

  /** The word on the close button until the caller gives its own (another language, or another voice). */
  const DEFAULT_CLOSE_LABEL = 'Close';
  /** The close button's drawing: a cross on the icon's 24-unit square. */
  const CLOSE_PATH = 'M6 6l12 12M18 6L6 18';
  const ROW_SELECTOR = '[role="menuitem"]';

  /** @param {*} value @returns {boolean} whether it is text with something in it */
  const hasWords = (value) => typeof value === 'string' && value.trim() !== '';

  /** @param {Element} menu @returns {HTMLElement[]} the menu's rows, in order */
  const rowsOf = (menu) => /** @type {HTMLElement[]} */ ([...menu.querySelectorAll(ROW_SELECTOR)]);

  /**
   * What holds a menu open: the first row focused when it opens, a press outside or Escape and Tab anywhere in it
   * closing it, and the focus handed back to what had it before once it closes. Hooks live here so the menu's own
   * drawing reads without a page.
   * @param {{onClose: function(string): void, children: *, id?: string, class?: string}} props
   */
  /** How many frames the menu tries to focus its first row while it may still be hidden, measuring: a sixth of a second at 60 frames a second, longer than any measure takes. */
  const FOCUS_TRIES_FRAMES = 10;

  const MenuHold = ({ onClose, children, id, class: className }) => {
    const root = useRef(null);
    const latestClose = useRef(onClose);
    latestClose.current = onClose;
    useEffect(() => {
      const node = root.current;
      const opener = /** @type {?HTMLElement} */ (document.activeElement);
      // The menu may still be hidden while its surface measures where it goes, and a hidden row cannot take focus: so
      // focus is tried again on the next few frames until it lands.
      let triesLeft = FOCUS_TRIES_FRAMES;
      let frame = 0;
      const focusFirstRow = () => {
        const first = rowsOf(node)[0];
        if (!first || node.contains(document.activeElement)) return;
        first.focus({ preventScroll: true });
        triesLeft -= 1;
        if (document.activeElement !== first && triesLeft > 0) frame = requestAnimationFrame(focusFirstRow);
      };
      focusFirstRow();
      // Caught before the page sees it, so a press on the board under the menu closes the menu and does nothing else first.
      const onOutside = (event) => {
        if (!node.contains(event.target)) latestClose.current('outside');
      };
      document.addEventListener('pointerdown', onOutside, true);
      return () => {
        cancelAnimationFrame(frame);
        document.removeEventListener('pointerdown', onOutside, true);
        const focusWasInside = node.contains(document.activeElement) || document.activeElement === document.body;
        if (focusWasInside && opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus({ preventScroll: true });
      };
    }, []);
    const onKeyDown = (event) => {
      const action = menuKeyAction(event.key, -1, []);
      if (!action || !action.close) return;
      event.preventDefault();
      event.stopPropagation();
      latestClose.current(action.close);
    };
    return html`<div id=${id} ref=${root} class=${classes('ui-context-menu', className)} onKeyDown=${onKeyDown}>${children}</div>`;
  };

  /**
   * Arrows, Home, End and a row's own key, inside the rows. Keys held with Ctrl, Alt or Meta are the browser's.
   * @param {KeyboardEvent} event
   */
  const onRowsKey = (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const rows = rowsOf(/** @type {Element} */ (event.currentTarget));
    const action = menuKeyAction(event.key, rows.indexOf(/** @type {HTMLElement} */ (document.activeElement)), rows.map((row) => ({ keys: row.dataset.keys, disabled: row.getAttribute('aria-disabled') === 'true' })));
    if (!action || action.close) return;
    event.preventDefault();
    // The keys belong to the menu here, not to the board or the game under it.
    event.stopPropagation();
    if ('focus' in action) rows[action.focus].focus({ preventScroll: true });
    if ('press' in action) rows[action.press].click();
  };

  /**
   * A short menu on a thing: its name, at most one quiet line about it, a close button, and rows of verbs. Stand it
   * beside the thing with `Anchored`. It opens with the first row focused and closes on Escape, Tab, its close button
   * or a press outside it, each calling `onClose` with why (`'escape'`, `'tab'`, `'close'`, `'outside'`); stop
   * drawing it then, and the focus goes back to what had it.
   * @param {Object} props
   * @param {string} props.title what the menu is on, such as the name of a thing
   * @param {*} [props.about] one quiet line about it
   * @param {function(string): void} props.onClose called with why it closes; you stop drawing it
   * @param {string} [props.closeLabel='Close'] the close button's spoken word
   * @param {*} props.children its `MenuRow`s
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when there is no title or no onClose
   * @example
   * html`<${ContextMenu} title="Crate" about="Nailed shut" onClose=${close}>
   *   <${MenuRow} label="Open" keycap="O" onPress=${open} />
   *   <${MenuRow} label="Push" note="5 ft" onPress=${push} />
   * <//>`
   */
  const ContextMenu = ({ title, about, onClose, closeLabel = DEFAULT_CLOSE_LABEL, children, class: className, id }) => {
    const titleText = read(title);
    if (!hasWords(titleText)) throw new Error('Kit.ui.ContextMenu: title is ' + JSON.stringify(titleText) + '; fix: name what the menu is on, such as "Crate"');
    if (typeof onClose !== 'function') throw new Error('Kit.ui.ContextMenu: onClose is ' + typeof onClose + '; fix: pass a function that stops drawing the menu, so it can always be closed');
    const titleId = uid('menu');
    const aboutText = read(about);
    return html`<${MenuHold} onClose=${onClose} id=${id} class=${className}>
      <div class="ui-menu-head">
        <span class="ui-menu-heading">
          <span id=${titleId} class="ui-menu-title">${titleText}</span>
          ${aboutText ? html`<span class="ui-menu-about">${aboutText}</span>` : null}
        </span>
        <button type="button" class="ui-menu-close" aria-label=${closeLabel} onClick=${() => onClose('close')}><${Icon} path=${CLOSE_PATH} /></button>
      </div>
      <div class="ui-menu-rows" role="menu" aria-labelledby=${titleId} onKeyDown=${onRowsKey}>${children}</div>
    <//>`;
  };

  /**
   * One row of a ContextMenu: a verb, at most a few words of note, and the key that presses it. A disabled row is
   * still reached by the arrows and said to be unavailable; put why in its note.
   * @param {Object} props
   * @param {string} props.label the verb, one to three words
   * @param {*} [props.note] a few quiet words: a cost, a range, why it cannot be done
   * @param {string} [props.keycap] the key that presses it while the menu is open, as its key cap shows it ("M", "Delete")
   * @param {boolean} [props.disabled] cannot be pressed now
   * @param {function(Event): void} [props.onPress]
   * @param {?string} [props.sound='click'] the Kit.sfx name played on a press; null for silence
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when the label is not text with words in it
   * @example html`<${MenuRow} label="Move" note="30 ft" keycap="M" onPress=${move} />`
   */
  const MenuRow = ({ label, note, keycap, disabled = false, onPress, sound = 'click', class: className, id }) => {
    const labelText = read(label);
    if (!hasWords(labelText)) throw new Error('Kit.ui.MenuRow: label is ' + JSON.stringify(labelText) + '; fix: give the row its verb, such as "Move"');
    const noteText = read(note);
    const isDisabled = read(disabled) === true;
    const press = (event) => {
      event.stopPropagation();
      if (isDisabled) return;
      if (sound) Kit.sfx.play(sound);
      if (onPress) onPress(event);
    };
    return html`<button
      id=${id}
      type="button"
      role="menuitem"
      tabindex=${-1}
      class=${classes('ui-menu-row', className)}
      aria-disabled=${isDisabled ? 'true' : undefined}
      aria-keyshortcuts=${keycap}
      data-keys=${keycap}
      onClick=${press}
    >
      <span class="ui-menu-row-text">
        <span class="ui-menu-row-label">${labelText}</span>
        ${noteText ? html`<small class="ui-menu-row-note">${noteText}</small>` : null}
      </span>
      ${keycap ? html`<${Keycap} keys=${keycap} />` : null}
    </button>`;
  };

  css(`
    .ui-context-menu {
      display: flex; flex-direction: column; gap: 2px; width: max-content; min-width: var(--ui-menu-width); max-width: min(var(--ui-menu-width-most), calc(100vw - 16px));
      max-height: 100%; overflow-y: auto; overscroll-behavior: contain; padding: 4px; pointer-events: auto;
      color: var(--ink); background: var(--panel); border-radius: var(--radius-lg); box-shadow: var(--shadow), 0 8px 24px rgba(0, 0, 0, .35); backdrop-filter: blur(var(--blur));
    }
    .ui-menu-head { display: flex; align-items: flex-start; gap: var(--ui-gap); padding: 6px 4px 4px 10px; }
    .ui-menu-heading { display: flex; flex-direction: column; gap: 1px; flex: 1 1 auto; min-width: 0; }
    .ui-menu-title { font: 700 var(--ui-title-size) var(--display); overflow-wrap: anywhere; }
    .ui-menu-about { color: var(--dim); font-size: var(--ui-note-size); overflow-wrap: anywhere; }
    .ui-menu-close { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--ui-hit); height: var(--ui-hit); margin: -6px -2px -4px 0; border-radius: var(--radius); color: var(--dim); }
    .ui-menu-close:hover { color: var(--ink); background: color-mix(in srgb, var(--ink) 8%, transparent); }
    .ui-menu-rows { display: flex; flex-direction: column; gap: 2px; }
    .ui-menu-row {
      display: flex; align-items: center; justify-content: space-between; gap: var(--ui-gap); width: 100%; min-height: var(--ui-hit);
      padding: 4px 10px; border-radius: var(--radius); text-align: left; color: var(--ink); font: 600 var(--ui-button-size) var(--body);
      transition: background var(--ui-speed);
    }
    .ui-menu-row:hover:not([aria-disabled="true"]), .ui-menu-row:focus-visible { background: color-mix(in srgb, var(--accent) 16%, transparent); }
    .ui-menu-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .ui-menu-row[aria-disabled="true"] { cursor: default; color: var(--dim); }
    .ui-menu-row-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .ui-menu-row-label { overflow-wrap: anywhere; }
    .ui-menu-row-note { color: var(--dim); font: 400 var(--ui-note-size) var(--body); }
    .ui-menu-row .ui-keycap { flex: none; color: var(--dim); }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { ContextMenu, MenuRow });
})();
