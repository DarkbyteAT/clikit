/**
 * Kit ui popover: a little more, on request, next to the thing it is about.
 *
 * Owns:  `Kit.ui.Popover` (a button that opens a floating panel: a press, a tap, or Enter or Space on it while it has
 *        the focus opens it; a tap elsewhere or Escape closes it, and Escape closes only the panel, not a window it
 *        sits in; the native popover API, so it sits in the top layer, above everything, dialogs included, and no
 *        scrolling box around its button can cut it off; the button is a labelled text button, or a figure or a whole
 *        row given as its trigger), `Kit.ui.Breakdown` (the lines a number is made of and its total, as D&D Beyond's
 *        and Foundry's character sheets show one), `Kit.ui.placePanelBeside` (stands an open panel by its button,
 *        for any native popover a part draws) and `Kit.ui.Tooltip` (a short description shown on hover and on
 *        keyboard focus).
 * Does not own: menus of commands (use a Sheet with a List on a phone), modal questions (dialog.js), or the sums a
 *        breakdown shows (the caller's rules; Kit.uiLogic.breakdownRowsOf only writes them out).
 *
 * @layer presentation
 * @needs core ui ui/anchor-logic ui/parts-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, uid, useRef, useSignal, createElement } = Kit.ui;
  const { placeBeside, spaceBeside, breakdownRowsOf } = Kit.uiLogic;
  /** Space kept between a panel and the window's edge, and between it and its button, CSS pixels. */
  const PANEL_EDGE_PX = 8;

  /**
   * Stands an open panel under its button (over it when there is more room above), kept inside the window, and holds
   * it to the taller of the two rooms so a long panel scrolls inside itself instead of running off the screen.
   * @param {Element} button what the panel opened from
   * @param {HTMLElement} panel the open panel: `position: fixed`, laid out (a native popover that has just opened)
   * @returns {void}
   * @example const onToggle = (event) => event.newState === 'open' && placePanelBeside(button.current, panel.current);
   */
  const placePanelBeside = (button, panel) => {
    const room = { left: PANEL_EDGE_PX, top: PANEL_EDGE_PX, width: window.innerWidth - PANEL_EDGE_PX * 2, height: window.innerHeight - PANEL_EDGE_PX * 2 };
    const box = button.getBoundingClientRect();
    // Measured with no height of the last opening left on it, so a panel opened again in a larger room grows back.
    panel.style.maxHeight = '';
    const drawn = panel.getBoundingClientRect();
    const space = spaceBeside(box, room, PANEL_EDGE_PX);
    const height = Math.min(drawn.height, Math.max(space.below, space.above));
    const place = placeBeside({ box, size: { width: drawn.width, height }, room, side: 'below', gap: PANEL_EDGE_PX }) || { left: room.left, top: room.top };
    panel.style.maxHeight = height < drawn.height ? `${height}px` : '';
    panel.style.left = `${place.left}px`;
    panel.style.top = `${place.top}px`;
  };

  /** @param {*} value @returns {boolean} whether it is text with something in it */
  const hasWords = (value) => typeof value === 'string' && value.trim() !== '';
  /** A value as a message quotes it: text in quotes, anything else as it prints. */
  const quoted = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value));

  /**
   * A button with a floating panel. The button is either a text button (`label`) or a figure or a whole row the page
   * draws (`trigger`), as a character sheet's armour or a skill's row opens the lines it is made of. A press, a tap, or
   * Enter or Space while it has the focus opens the panel; a press elsewhere closes it, and Escape closes it and gives
   * the focus back to the button without closing a window around it. The panel is in the top layer, so a window's
   * scrolling body cannot cut it off, and it stands under the button, or over it when there is more room there.
   * @param {Object} props
   * @param {string} [props.label] the text of a text button
   * @param {*} [props.trigger] what the button shows instead of a label: phrasing content (spans, a figure, a row's
   *   name and value). It is drawn quietly, with a dotted rule under it as the sign that it opens something, and is at
   *   least a finger wide (--ui-hit)
   * @param {string|Object} [props.name] the button's spoken name, required with `trigger`: say the figure and what
   *   opens, such as "Armour 14, how it is worked out", since "14" alone tells a screen reader nothing
   * @param {boolean} [props.fill=false] the trigger spans the width it is given, its first and last parts at either end,
   *   as a row does
   * @param {*} [props.children] the panel's content (a Breakdown, a few lines)
   * @param {string} [props.class] extra CSS classes on the anchor
   * @throws when a trigger has no name, or both a label and a trigger are given
   * @example html`<${Popover} label="Drop rates"><p>Common 70%, rare 25%, epic 5%</p><//>`
   * @example
   * html`<${Popover} name="Armour 14, how it is worked out" trigger=${html`<small>Armour</small> <b>14</b>`}>
   *   <${Breakdown} base=${{ label: 'Base', amount: 10 }} terms=${[{ label: 'Dexterity', amount: 4 }]} total=${{ label: 'Armour', amount: 14 }} />
   * <//>`
   */
  const Popover = ({ label, trigger, name, fill = false, children, class: className }) => {
    const hasTrigger = trigger !== undefined && trigger !== null;
    const spokenName = read(name);
    if (hasTrigger && label !== undefined) throw new Error('Kit.ui.Popover: give either a label (a text button) or a trigger (a figure or a row), not both; fix: drop ' + quoted(label) + ' or the trigger');
    if (hasTrigger && !hasWords(spokenName)) throw new Error('Kit.ui.Popover: a trigger needs a name, and name is ' + quoted(spokenName) + '; fix: say the figure and what opens, such as name="Armour 14, how it is worked out"');
    const panelId = useRef(uid('popover')).current;
    const button = useRef(null);
    const panel = useRef(null);
    const isOpen = useSignal(false);
    // The panel is laid out when it opens: only then does it have a size to place.
    const onToggle = (event) => {
      isOpen.value = event.newState === 'open';
      if (isOpen.value) placePanelBeside(button.current, panel.current);
    };
    // Escape is taken here, before it bubbles to a window or a page around the button that would close itself on it.
    // The panel sits in the top layer but stays inside this element in the document, so its keys pass through here too.
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || !panel.current || !panel.current.matches(':popover-open')) return;
      event.preventDefault();
      event.stopPropagation();
      panel.current.hidePopover();
      button.current.focus({ preventScroll: true });
    };
    const face = hasTrigger
      ? html`<span class="ui-popover-trigger-body">${read(trigger)}</span>`
      : html`<span class="ui-button-text">${label}</span>`;
    return html`<span class=${classes('ui-popover-anchor', className)} data-fill=${fill ? '' : undefined} onKeyDown=${onKeyDown}>
      <button
        type="button"
        class=${hasTrigger ? 'ui-popover-trigger' : 'ui-button'}
        data-variant=${hasTrigger ? undefined : 'default'}
        aria-label=${hasTrigger ? spokenName : undefined}
        aria-expanded=${String(isOpen.value)}
        popovertarget=${panelId}
        ref=${button}
        onClick=${(event) => event.stopPropagation()}
      >${face}</button>
      <div class="ui-popover ui-floating" id=${panelId} popover="auto" ref=${panel} onToggle=${onToggle}>${children}</div>
    </span>`;
  };

  /**
   * What a number is made of, line by line, and its total under a rule: the panel D&D Beyond opens from a sheet's
   * armour class and Foundry shows over a figure. A base is shown plain, each part signed, the total plain unless
   * `total.signed`; text amounts ("1d8") as written (Kit.uiLogic.breakdownRowsOf). Amounts stand in one column of
   * tabular figures at the line's end. Any prop may be a plain value or a signal.
   * @param {Object} props
   * @param {string} [props.title] a heading over the lines, such as "Armour"
   * @param {{label: string, amount: number|string}} [props.base] where the figure starts
   * @param {Array<{label: string, amount: number|string}>} props.terms the parts, in the order they are added
   * @param {{label?: string, amount: number|string, signed?: boolean}} props.total the figure
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws what Kit.uiLogic.breakdownRowsOf throws: no total, nothing to add up, a part without a name or amount
   * @complexity O(terms) elements
   * @example html`<${Breakdown} title="Armour" base=${{ label: 'Base', amount: 10 }} terms=${[{ label: 'Dexterity', amount: 2 }]} total=${{ label: 'Armour', amount: 12 }} />`
   */
  const Breakdown = ({ title, base, terms, total, class: className, id }) => {
    const rows = breakdownRowsOf({ base: read(base), terms: read(terms), total: read(total) });
    const titleText = read(title);
    return html`<div id=${id} class=${classes('ui-breakdown', className)}>
      ${titleText ? html`<p class="ui-breakdown-title">${titleText}</p>` : null}
      <dl class="ui-breakdown-lines">
        ${rows.lines.map((line) => html`<div class="ui-breakdown-line"><dt>${line.label}</dt><dd>${line.shown}</dd></div>`)}
        <div class="ui-breakdown-line ui-breakdown-total" data-total=""><dt>${rows.total.label}</dt><dd>${rows.total.shown}</dd></div>
      </dl>
    </div>`;
  };

  /**
   * A short description attached to something. Shown on hover and on keyboard focus (`:focus-visible`), never by a
   * mouse press that only focuses the target.
   * Wrap something focusable (a Button, a Card with onClick), or pass `focusable` to give plain content a tab stop.
   * @param {{text: string, focusable?: boolean, children?: *}} props
   * @example html`<${Tooltip} text="Doubles ore for 10 s"><${Button}>Surge<//><//>`
   */
  const Tooltip = ({ text, focusable = false, children }) => {
    const tipId = useRef(uid('tip')).current;
    // A single native child carries its own description, so a screen reader announces it on the focused control
    // rather than on the wrapper around it.
    const single = Array.isArray(children) ? (children.length === 1 ? children[0] : null) : children;
    const isNativeChild = Boolean(single) && typeof single === 'object' && typeof single.type === 'string';
    // createElement takes key and ref out of props, so they are handed back or the child would lose them.
    const content = isNativeChild ? createElement(single.type, { ...single.props, key: single.key, ref: single.ref, 'aria-describedby': tipId }) : children;
    return html`<span class="ui-tooltip" aria-describedby=${isNativeChild ? undefined : tipId} tabindex=${focusable ? 0 : undefined}>
      ${content}
      <span class="ui-tip" role="tooltip" id=${tipId}>${read(text)}</span>
    </span>`;
  };

  css(`
    .ui-popover-anchor { display: inline-flex; pointer-events: auto; }
    .ui-popover {
      position: fixed; inset: auto; margin: 0; max-width: min(300px, calc(100vw - 16px)); overflow-y: auto; overscroll-behavior: contain; padding: var(--ui-pad); color: var(--ink); font: 400 var(--ui-panel-size) var(--body);
      background: var(--ui-float-floor); border: var(--border) solid var(--line); border-radius: var(--radius-lg); box-shadow: var(--shadow), 0 8px 24px rgba(0, 0, 0, .35);
    }
    .ui-popover::before { background: var(--panel); }
    .ui-popover p { margin: 0; }
    .ui-popover-anchor[data-fill] { display: flex; width: 100%; min-width: 0; }
    /* A figure or a row that opens a panel: quiet, with a dotted rule under it as its only mark, and never smaller than
       a finger. The edge is transparent, not absent, so forced-colours mode still draws the button. */
    .ui-popover-trigger {
      display: inline-flex; align-items: center; min-width: var(--ui-hit); min-height: var(--ui-hit); margin: 0; padding: 2px 6px;
      color: inherit; font: inherit; text-align: inherit; cursor: pointer; background: transparent;
      border: var(--border) solid transparent; border-bottom: var(--border) dotted color-mix(in srgb, var(--dim) 80%, transparent); border-radius: var(--radius) var(--radius) 0 0;
      transition: background var(--ui-speed);
    }
    .ui-popover-trigger:hover, .ui-popover-trigger[aria-expanded="true"] { background: color-mix(in srgb, var(--ink) 8%, transparent); }
    /* Inset, so a scrolling box around the trigger cannot cut its ring off. */
    .ui-popover-trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .ui-popover-anchor[data-fill] > .ui-popover-trigger { flex: 1 1 auto; min-width: 0; }
    .ui-popover-trigger-body { display: inline-flex; align-items: baseline; gap: 6px; min-width: 0; }
    .ui-popover-anchor[data-fill] .ui-popover-trigger-body { flex: 1 1 auto; justify-content: space-between; gap: var(--ui-gap); }
    .ui-breakdown { display: flex; flex-direction: column; gap: 6px; min-width: 12rem; }
    .ui-breakdown-title { margin: 0; font: 700 var(--ui-subtitle-size) var(--display); }
    .ui-breakdown-lines { display: flex; flex-direction: column; gap: 2px; margin: 0; }
    .ui-breakdown-line { display: flex; align-items: baseline; justify-content: space-between; gap: var(--ui-gap); }
    .ui-breakdown-line dt { color: var(--ink); }
    .ui-breakdown-line dd { margin: 0; color: var(--ink); font-variant-numeric: tabular-nums; text-align: right; }
    .ui-breakdown-total { margin-top: 4px; padding-top: 6px; border-top: var(--border) solid var(--line); font-weight: 700; }
    .ui-tooltip { position: relative; display: inline-flex; pointer-events: auto; border-radius: var(--radius); }
    .ui-tooltip:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .ui-tip {
      position: absolute; left: 50%; bottom: calc(100% + 6px); transform: translateX(-50%); width: max-content; max-width: 220px; padding: 5px 9px; z-index: 3;
      color: var(--ink); background: var(--panel); border: var(--border) solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow);
      font: 400 12px var(--body); text-align: center; pointer-events: none; opacity: 0; visibility: hidden; transition: opacity var(--ui-speed);
    }
    /* A mouse press focuses the target without keyboard focus, so it does not keep the tip shown after the pointer leaves. */
    .ui-tooltip:hover .ui-tip, .ui-tooltip:focus-visible .ui-tip, .ui-tooltip:has(:focus-visible) .ui-tip { opacity: 1; visibility: visible; }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { Popover, Breakdown, Tooltip, placePanelBeside });
})();
