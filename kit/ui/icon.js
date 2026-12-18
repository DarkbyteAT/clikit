/**
 * Kit ui icon: a line drawing from a path or from a product's own table of drawings.
 *
 * Owns:  `Kit.ui.Icon`: one SVG `<path>` on a 24-unit square, drawn in the colour of the text around it and
 *        hidden from a screen reader, because an icon is decoration beside a word (a control is named in words).
 * Does not own: the drawings themselves (the product's table), or what an icon beside a control does (Button
 *        takes an icon slot).
 *
 * @layer presentation
 * @needs core ui ui/parts-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css } = Kit.ui;
  /** The side of the square every path is drawn on, in the path's own units: line-icon tables share one 24-unit box. */
  const ICON_SQUARE = 24;

  /**
   * An icon, drawn from a path given or from a name looked up in the caller's table. Any prop may be a signal.
   * @param {Object} props
   * @param {string} [props.path] SVG path data on the 24-unit square
   * @param {string} [props.name] a key of `icons`: the name of a drawing in the product's own table
   * @param {Record<string, string>} [props.icons] the product's table of drawings, name -> SVG path data
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @example html`<${Icon} path="M5 12l5 5L20 7" />`
   * @example html`<${Icon} name="check" icons=${ICONS} />`
   */
  const Icon = ({ path, name, icons, class: className, id }) => {
    const drawing = Kit.uiLogic.iconPathOf({ path: read(path), name: read(name), icons: read(icons) });
    return html`<svg id=${id} class=${classes('ui-icon', className)} viewBox=${`0 0 ${ICON_SQUARE} ${ICON_SQUARE}`} aria-hidden="true" focusable="false"><path d=${drawing} /></svg>`;
  };

  css(`
    .ui-icon {
      flex: none; width: var(--ui-icon-size); height: var(--ui-icon-size); fill: none; stroke: currentColor;
      stroke-width: var(--ui-icon-stroke); stroke-linecap: round; stroke-linejoin: round; vertical-align: middle;
    }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow it to Icon's docstring.
  Object.assign(Kit.ui, { Icon });
})();
