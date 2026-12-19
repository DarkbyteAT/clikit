/**
 * Kit ui keycap: the key that does the same as a control, drawn as a small key cap.
 *
 * Owns:  `Kit.ui.Keycap`: a `<kbd>` showing a key's name ("Enter", "Esc"), in the ink of the control it sits in.
 * Does not own: what the key does or where it is handled (the page's own key handling), or a row of shortcuts.
 *
 * @layer presentation
 * @needs core ui ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css } = Kit.ui;

  /**
   * One key cap. `keys` may be a signal.
   * @param {Object} props
   * @param {string|Object} props.keys the key's name, such as "Enter" or "Esc"
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @param {boolean} [props.decorative=false] hide the cap from assistive technology (aria-hidden), for a cap inside a control that
   *   announces its key itself with aria-keyshortcuts, so the key's name is not read as part of the control's name
   * @throws when `keys` is not non-empty text, naming the prop and the fix
   * @example html`<${Keycap} keys="Esc" />`
   */
  const Keycap = ({ keys, class: className, id, decorative = false }) => {
    const label = read(keys);
    if (typeof label !== 'string' || label.trim() === '') {
      throw new Error('Kit.ui.Keycap: keys is ' + JSON.stringify(label) + '; fix: pass the key\'s label as text, such as "Enter" or "Esc".');
    }
    return html`<kbd id=${id} class=${classes('ui-keycap', className)} aria-hidden=${decorative ? 'true' : undefined}>${label}</kbd>`;
  };

  css(`
    .ui-keycap {
      display: inline-block; padding: 1px 5px; border: var(--border) solid color-mix(in srgb, currentColor 30%, transparent);
      border-radius: min(4px, var(--radius)); background: color-mix(in srgb, currentColor 10%, transparent); color: inherit;
      font: 700 var(--ui-keycap-size) var(--display); line-height: 1.2; white-space: nowrap;
    }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow it to Keycap's docstring.
  Object.assign(Kit.ui, { Keycap });
})();
