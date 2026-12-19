/**
 * Kit ui button: the one pressable control.
 *
 * Owns:  `Kit.ui.Button`: a native <button> with variants (default, primary, quiet, danger) and the states a
 *        button can be in: pressed (a toggle), disabled, busy, unavailable; a leading icon slot, a trailing key
 *        cap (Keycap) whose space can be kept while it hides, a hover line (`hint`, drawn with Tooltip), and the
 *        pointer and focus hooks a page uses to explain the button elsewhere.
 * Does not own: what a press does. Menus of buttons are a `Cluster` (layout.js); a row of exclusive choices is `Tabs`.
 *
 * @layer presentation
 * @needs core sfx ui ui/core ui/keycap ui/popover
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, Tooltip, Keycap } = Kit.ui;

  /**
   * An ARIA boolean prop as its attribute text, or undefined when the caller left it out.
   * @param {*} value the prop's plain value or signal
   * @returns {string|undefined}
   */
  const ariaBoolean = (value) => {
    const plain = read(value);
    return plain === undefined ? undefined : String(Boolean(plain));
  };

  /**
   * Key cap labels that differ from the key names aria-keyshortcuts expects (the KeyboardEvent.key values); any
   * other label is announced as written.
   */
  const ARIA_KEY_NAMES = { Esc: 'Escape', Del: 'Delete' };

  /**
   * The aria-keyshortcuts text for a button: its explicit shortcut, else the key its cap draws, else undefined.
   * @param {string|undefined} shortcut the `keyShortcuts` prop, read
   * @param {string|undefined} keyLabel the `keys` prop, read
   * @returns {string|undefined}
   */
  const announcedShortcut = (shortcut, keyLabel) => {
    if (shortcut) return shortcut;
    if (!keyLabel) return undefined;
    return ARIA_KEY_NAMES[keyLabel] || keyLabel;
  };

  /**
   * A button. Any prop may be a signal.
   * @param {Object} props
   * @param {'button'|'submit'|'reset'} [props.type='button'] the native button type; `submit` lets a form take the press and Enter
   * @param {'default'|'primary'|'quiet'|'danger'} [props.variant='default']
   * @param {boolean} [props.pressed] makes it a toggle and shows it held down (aria-pressed)
   * @param {boolean} [props.disabled]
   * @param {boolean} [props.unavailable] dimmed and marked aria-disabled="true", but still focusable and pressable so `onClick` fires and a page can say why; unlike `disabled`, which is a native disabled button
   * @param {boolean} [props.busy] work is under way: a spinner leads the words (in place of the icon) and presses are ignored
   * @param {boolean} [props.expanded] the open state of a button that opens a panel (aria-expanded)
   * @param {string} [props.sub] a small second line (a price, a shortcut)
   * @param {*} [props.icon] drawn before the words, as decoration only (hidden from assistive technology); usually an Icon
   * @param {string} [props.keys] the key that does the same as the button, drawn as a Keycap after the words ("Enter"); the cap is
   *   hidden from the accessible name and the key is announced as aria-keyshortcuts instead, unless `keyShortcuts` is given
   * @param {boolean} [props.hideKeycap=false] hide the key cap drawn from `keys`, as `hideLabel` hides a field's label
   * @param {boolean} [props.keepKeycapSpace=false] while `hideKeycap` is true, keep the key cap's width in place hidden so the button does not change width when the cap shows and hides; needs `keys`
   * @param {string} [props.keyShortcuts] the shortcut that activates the button, announced as aria-keyshortcuts; overrides the key taken from `keys` and draws no cap
   * @param {string} [props.hint] a short explanation on hover and keyboard focus, drawn with Tooltip; never a sentence under the label
   * @param {function(MouseEvent): void} [props.onClick]
   * @param {function(PointerEvent): void} [props.onPointerEnter] called when the pointer enters the button
   * @param {function(PointerEvent): void} [props.onPointerLeave] called when the pointer leaves the button
   * @param {function(FocusEvent): void} [props.onFocus] called when the button takes focus
   * @param {function(FocusEvent): void} [props.onBlur] called when the button loses focus
   * @param {?string} [props.sound='click'] Kit.sfx name played on a press; null for silence
   * @param {string} [props.label] accessible name, for a button whose content is not text
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @param {*} [props.children] the button's content
   * @example
   * html`<${Button} variant="primary" onClick=${save} busy=${isSaving}>Save<//>`
   * html`<${Button} pressed=${isMuted} onClick=${toggleMute}>Mute<//>`
   * html`<${Button} hint="Saves the current draft" keys="S">Save<//>`
   */
  const Button = ({ type = 'button', variant = 'default', pressed, disabled, unavailable, busy, expanded, sub, icon, keys, hideKeycap = false, keepKeycapSpace = false, keyShortcuts, hint, onClick, onPointerEnter, onPointerLeave, onFocus, onBlur, sound = 'click', label, id, class: className, children }) => {
    const isBusy = Boolean(read(busy));
    const isUnavailable = Boolean(read(unavailable));
    const isKeycapShown = !read(hideKeycap);
    const keepsKeycapSpace = Boolean(read(keepKeycapSpace));
    const hintText = read(hint);
    const iconView = read(icon);
    const keyLabel = read(keys);
    const hasKeycap = Boolean(keyLabel);
    const drawsKeycap = hasKeycap && (isKeycapShown || keepsKeycapSpace);
    const hidesKeycapInPlace = hasKeycap && !isKeycapShown && keepsKeycapSpace;
    const press = (event) => {
      // Presses stay out of the game's canvas input.
      event.stopPropagation();
      if (isBusy) return;
      if (sound) Kit.sfx.play(sound);
      if (onClick) onClick(event);
    };
    const button = html`<button
      type=${type}
      id=${id}
      class=${classes('ui-button', className)}
      data-variant=${variant}
      data-keycap-hidden=${hidesKeycapInPlace ? 'true' : undefined}
      aria-pressed=${ariaBoolean(pressed)}
      aria-expanded=${ariaBoolean(expanded)}
      aria-disabled=${isUnavailable ? 'true' : undefined}
      aria-keyshortcuts=${announcedShortcut(read(keyShortcuts), keyLabel)}
      aria-busy=${isBusy ? 'true' : undefined}
      aria-label=${label}
      disabled=${Boolean(read(disabled))}
      onClick=${press}
      onPointerEnter=${onPointerEnter}
      onPointerLeave=${onPointerLeave}
      onFocus=${onFocus}
      onBlur=${onBlur}
    >
      <span class="ui-button-body">
        ${isBusy ? html`<span class="ui-button-spinner" aria-hidden="true"></span>` : null}
        ${iconView && !isBusy ? html`<span class="ui-button-icon" aria-hidden="true">${iconView}</span>` : null}
        <span class="ui-button-text">${children}</span>
        ${drawsKeycap ? html`<${Keycap} keys=${keyLabel} class="ui-button-key" decorative />` : null}
      </span>
      ${read(sub) ? html`<small>${read(sub)}</small>` : null}
    </button>`;
    return hintText ? html`<${Tooltip} text=${hintText}>${button}<//>` : button;
  };

  css(`
    .ui-button {
      pointer-events: auto; min-height: var(--ui-hit); min-width: var(--ui-hit); padding: 6px 14px; display: inline-flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 1px; position: relative; color: var(--ink); background: var(--panel);
      border: var(--border) solid var(--line); border-bottom-width: calc(var(--border) + 2px); border-radius: var(--radius-lg);
      box-shadow: var(--shadow); font: 700 var(--ui-button-size) var(--display); transition: transform var(--ui-speed), opacity var(--ui-speed), background var(--ui-speed);
    }
    .ui-button-body { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-width: 0; }
    .ui-button-icon { flex: none; display: inline-flex; align-items: center; justify-content: center; }
    .ui-button-key { margin-left: 2px; }
    .ui-button small { font: 600 11px var(--body); color: var(--accent); font-variant-numeric: tabular-nums; }
    .ui-button:active:not(:disabled), .ui-button[aria-pressed="true"] { transform: translateY(2px); border-bottom-width: var(--border); margin-bottom: 2px; }
    .ui-button[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }
    .ui-button[data-variant="primary"] { background: var(--accent); color: var(--accent-ink); border-color: var(--accent-edge); }
    .ui-button[data-variant="primary"] small { color: inherit; }
    .ui-button[data-variant="quiet"] { background: transparent; border-color: transparent; box-shadow: none; text-decoration: underline; text-underline-offset: 3px; }
    .ui-button[data-variant="danger"] { border-color: var(--hot); color: var(--hot); }
    .ui-button:disabled { opacity: .5; filter: saturate(.4); cursor: not-allowed; }
    /* Unavailable is not disabled: it stays focusable and pressable so a page can say why, so it is dimmed less (its words keep more
       contrast than a disabled button's) and keeps the pointer cursor. Its edge is the enabled button's: no dashed edge marks a state. */
    .ui-button[aria-disabled="true"]:not(:disabled) { opacity: .65; filter: saturate(.45); }
    /* A hidden key cap keeps its box so the button does not change width under the pointer. */
    .ui-button[data-keycap-hidden="true"] .ui-button-key { visibility: hidden; }
    .ui-button[aria-busy="true"] { cursor: progress; }
    /* The spinner stands in the flow before the words, where an icon would, so it never covers the label. */
    .ui-button-spinner {
      flex: none; box-sizing: border-box; width: calc(var(--ui-icon-size) * .8); height: calc(var(--ui-icon-size) * .8); border-radius: 50%;
      border: 2px solid currentColor; border-right-color: transparent; animation: ui-spin .7s linear infinite;
    }
    @keyframes ui-spin { to { transform: rotate(1turn); } }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow it to Button's docstring (a member assigned from a local name is typed any).
  Object.assign(Kit.ui, { Button });
})();
