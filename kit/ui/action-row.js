/**
 * Kit ui action row: the row of controls at the foot of a surface, with one strong button at most.
 *
 * Owns:  `Kit.ui.ActionRow`: a wrapping row of buttons aligned to the end of its width, refusing more than one
 *        Button of `variant="primary"` in the row (one strong button to a surface; the rest are default, quiet or
 *        danger).
 * Does not own: what the buttons do, or a modal's footer (a Dialog's own actions are its contract).
 *
 * @layer presentation
 * @needs core ui ui/core ui/button
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, Button, Fragment } = Kit.ui;

  /** Children flattened to the elements they are, reading through arrays and fragments. */
  const flattened = (value) => {
    const raw = read(value);
    if (Array.isArray(raw)) return raw.flatMap(flattened);
    if (raw && typeof raw === 'object' && raw.type === Fragment) return flattened(raw.props.children);
    return [raw];
  };

  /** Is this node a primary Button? A variant given as a signal is read. */
  const isPrimaryButton = (node) => Boolean(node) && typeof node === 'object' && node.type === Button && Boolean(node.props) && read(node.props.variant) === 'primary';

  /**
   * A row of buttons at the foot of a surface. Any prop may be a signal.
   * @param {Object} props
   * @param {*} [props.children] the buttons; at most one may be a Button with `variant="primary"`
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when more than one primary Button is in the row, naming the count and the fix
   * @complexity O(children) time to check the row, O(1) space
   * @example
   * html`<${ActionRow}><${Button} variant="quiet">Cancel<//><${Button} variant="primary">Save<//><//>`
   */
  const ActionRow = ({ children, class: className, id }) => {
    const content = read(children);
    const primaryCount = flattened(content).filter(isPrimaryButton).length;
    if (primaryCount > 1) {
      throw new Error('Kit.ui.ActionRow: ' + primaryCount + ' primary buttons are in one row; fix: keep one strong button per surface and make the others variant="default" or "quiet".');
    }
    return html`<div id=${id} class=${classes('ui-action-row', className)}>${content}</div>`;
  };

  css(`
    .ui-action-row {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--ui-gap);
      min-width: 0; pointer-events: auto;
    }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow it to ActionRow's docstring.
  Object.assign(Kit.ui, { ActionRow });
})();
