/**
 * Kit ui disclosure: one line that opens to show more beneath it, and shuts again.
 *
 * Owns:  `Kit.ui.Disclosure`: a summary line that is a real button (Enter, Space, a click or a tap opens and
 *        shuts it) announced as expanded or collapsed, and the panel it controls.
 * Does not own: what the panel holds, or a group that lets only one open at a time (keep one signal and pass each
 *        disclosure `open` and `onToggle` from it).
 *
 * A closed panel is not in the page's tab order or its reading order (the `hidden` attribute), so a screen reader
 * does not read what the summary has not opened.
 *
 * @layer presentation
 * @needs core sfx ui ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, isSignal, classes, css, uid, useRef, useSignal, useEffect } = Kit.ui;

  /**
   * A summary line that opens and shuts a panel beneath it.
   * @param {Object} props
   * @param {*} props.summary the line that is always shown: text or a template
   * @param {boolean|Object} [props.open=false] whether the panel is open: a signal you own (two-way), or the starting state, which the disclosure then keeps and follows when you pass another
   * @param {function(boolean): void} [props.onToggle] called with the new state when a person opens or shuts it
   * @param {boolean} [props.disabled] the line cannot be pressed
   * @param {'boxed'|'plain'} [props.variant='boxed'] `plain` draws the summary as a bare line: no border, no fill, no side padding, only the arrow and the words
   * @param {string} [props.id] prefix of the ids it makes for its parts
   * @param {string} [props.class] extra CSS classes
   * @param {*} [props.children] the panel's content
   * @example html`<${Disclosure} summary="Rolled 14 (d20 + 3)">The d20 showed 11, and the bonus added 3.<//>`
   * @example html`<${Disclosure} variant="plain" summary="Earlier moves">...<//>`
   */
  const Disclosure = ({ summary, open = false, onToggle, disabled, variant = 'boxed', id, class: className, children }) => {
    const own = useSignal(isSignal(open) ? undefined : Boolean(open));
    useEffect(() => {
      if (!isSignal(open)) own.value = Boolean(open);
    }, [open]);
    const state = isSignal(open) ? open : own;
    const partId = useRef(id || uid('disclosure')).current;
    const isOpen = Boolean(read(state));
    const toggle = (event) => {
      // A press stays out of the game's canvas input, as every control's does.
      event.stopPropagation();
      Kit.sfx.play('click');
      state.value = !isOpen;
      if (onToggle) onToggle(!isOpen);
    };
    return html`<div class=${classes('ui-disclosure', className)} data-variant=${variant} data-open=${isOpen ? '' : undefined}>
      <button
        type="button"
        id=${`${partId}-summary`}
        class="ui-disclosure-summary"
        aria-expanded=${String(isOpen)}
        aria-controls=${`${partId}-panel`}
        disabled=${Boolean(read(disabled))}
        onClick=${toggle}
        onKeyDown=${(event) => event.stopPropagation()}
        onKeyUp=${(event) => event.stopPropagation()}
      >
        <span class="ui-disclosure-mark" aria-hidden="true"></span>
        <span class="ui-disclosure-text">${summary}</span>
      </button>
      <div id=${`${partId}-panel`} class="ui-disclosure-panel" role="region" aria-labelledby=${`${partId}-summary`} hidden=${!isOpen}>${children}</div>
    </div>`;
  };

  css(`
    .ui-disclosure { display: flex; flex-direction: column; min-width: 0; pointer-events: auto; }
    .ui-disclosure-summary {
      display: flex; align-items: center; gap: var(--ui-gap); min-height: var(--ui-hit); width: 100%; padding: 4px var(--ui-pad); text-align: left;
      color: var(--ink); background: var(--panel); border: var(--border) solid var(--line); border-radius: var(--radius); font: 600 var(--ui-title-size) var(--body);
    }
    .ui-disclosure[data-variant="plain"] .ui-disclosure-summary { background: none; border-color: transparent; padding-inline: 0; border-radius: 0; }
    .ui-disclosure-summary:disabled { opacity: .5; cursor: not-allowed; }
    .ui-disclosure-text { flex: 1 1 auto; min-width: 0; }
    .ui-disclosure-mark { flex: none; width: 8px; height: 8px; border: solid var(--dim); border-width: 0 2px 2px 0; transform: translateY(-2px) rotate(-45deg); transition: transform var(--ui-speed); }
    .ui-disclosure[data-open] .ui-disclosure-mark { transform: translateY(-3px) rotate(45deg); }
    .ui-disclosure-panel { padding: var(--ui-gap) var(--ui-pad); color: var(--dim); font: 400 var(--ui-panel-size) var(--body); }
    .ui-disclosure-panel[hidden] { display: none; }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { Disclosure });
})();
