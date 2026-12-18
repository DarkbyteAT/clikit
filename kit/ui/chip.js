/**
 * Kit ui chip: a cost or a state as a small pill rather than a sentence.
 *
 * Owns:  `Kit.ui.Chip`: a short label, optionally toned good, warn or bad; its border and fill are a wash of its
 *        own ink, so a tone changes the colour without a hard box.
 * Does not own: what the cost or state means, or a button that chooses among chips (use ChoiceRow).
 *
 * @layer presentation
 * @needs core ui ui/parts-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css } = Kit.ui;

  /**
   * A short tag for a cost or a state. `tone` and `children` may be signals.
   * @param {Object} props
   * @param {'good'|'warn'|'bad'} [props.tone] semantic tone; leave out for the neutral look
   * @param {*} [props.children] the chip's words or a small icon and words
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when `tone` is not one of good, warn or bad
   * @example html`<${Chip} tone="warn">Tight<//>`
   */
  const Chip = ({ tone, children, class: className, id }) => {
    const checkedTone = Kit.uiLogic.toneChecked(read(tone), 'Kit.ui.Chip');
    return html`<span id=${id} class=${classes('ui-chip', className)} data-tone=${checkedTone}>${children}</span>`;
  };

  css(`
    .ui-chip {
      display: inline-flex; align-items: center; gap: 4px; width: fit-content; max-width: 100%; padding: 2px 8px;
      border: var(--border) solid color-mix(in srgb, currentColor 36%, transparent); border-radius: 999px;
      background: color-mix(in srgb, currentColor 12%, transparent); color: var(--ink);
      font: 700 var(--ui-chip-size) var(--body); line-height: 1.3; overflow-wrap: anywhere;
    }
    .ui-chip[data-tone="good"] { color: var(--ui-good); }
    .ui-chip[data-tone="warn"] { color: var(--accent); }
    .ui-chip[data-tone="bad"] { color: var(--hot); }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow it to Chip's docstring.
  Object.assign(Kit.ui, { Chip });
})();
