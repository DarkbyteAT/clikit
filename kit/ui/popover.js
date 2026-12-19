/**
 * Kit ui popover: a little more, on request, next to the thing it is about.
 *
 * Owns:  `Kit.ui.Popover` (a button that opens a floating panel: tap or Enter opens it, a tap elsewhere or
 *        Escape closes it; the native popover API, so it sits above everything, dialogs included),
 *        `Kit.ui.placePanelBeside` (stands an open panel by its button, for any native popover a part draws) and
 *        `Kit.ui.Tooltip` (a short description shown on hover and on keyboard focus).
 * Does not own: menus of commands (use a Sheet with a List on a phone) or modal questions (dialog.js).
 *
 * @layer presentation
 * @needs core ui ui/anchor-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, uid, useRef, createElement } = Kit.ui;
  const { placeBeside, spaceBeside } = Kit.uiLogic;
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

  /**
   * A button with a floating panel.
   * @param {{label: string, children?: *, variant?: string, class?: string}} props `label` is the button's text;
   *   children are the panel's content
   * @example html`<${Popover} label="Drop rates"><p>Common 70%, rare 25%, epic 5%</p><//>`
   */
  const Popover = ({ label, children, class: className }) => {
    const panelId = useRef(uid('popover')).current;
    const button = useRef(null);
    const panel = useRef(null);
    // The panel is laid out when it opens: only then does it have a size to place.
    const onToggle = (event) => {
      if (event.newState === 'open') placePanelBeside(button.current, panel.current);
    };
    return html`<span class=${classes('ui-popover-anchor', className)}>
      <button type="button" class="ui-button" data-variant="default" popovertarget=${panelId} ref=${button} onClick=${(event) => event.stopPropagation()}><span class="ui-button-text">${label}</span></button>
      <div class="ui-popover ui-floating" id=${panelId} popover="auto" ref=${panel} onToggle=${onToggle}>${children}</div>
    </span>`;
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

  Object.assign(Kit.ui, { Popover, Tooltip, placePanelBeside });
})();
