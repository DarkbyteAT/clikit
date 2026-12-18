/**
 * Kit ui inline form: one line of fields and a submit button.
 *
 * Owns:  `Kit.ui.InlineForm`: a native <form> whose children are fields or controls, followed by a submit Button
 *        (`submitLabel`, with an optional key cap `submitKeys`); Enter in a field or a press of the button calls
 *        `onSubmit`, unless `canSubmit` is false.
 * Does not own: the fields (TextField, Select and the others in field.js), what the submit does, or validation of
 *        the fields' values (the caller's rule decides `canSubmit`).
 *
 * Native form semantics mean Enter in a text field submits through the browser's own path, and the button is a
 * `type="submit"` Button rather than a second button implementation.
 *
 * @layer presentation
 * @needs core ui ui/core ui/button
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, Button } = Kit.ui;

  /**
   * One line of fields and a submit button. Any prop may be a plain value or a signal.
   * @param {Object} props
   * @param {function(Event): void} props.onSubmit called when the form submits and `canSubmit` is not false
   * @param {string} props.submitLabel the submit button's words
   * @param {string} [props.submitKeys] the key that does the same as the submit button, drawn as a key cap after its words (Button's `keys`); may be a signal
   * @param {boolean} [props.canSubmit=true] false disables the button and ignores a submit that still arrives
   * @param {*} [props.children] the fields or controls; kit fields grow to share the line, others keep their width
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when `onSubmit` is not a function or `submitLabel` is not words
   * @example
   * html`<${InlineForm} submitLabel="Add item" submitKeys="Enter" canSubmit=${name.value.trim() !== ''} onSubmit=${addItem}>
   *   <${TextField} label="Item name" value=${name} />
   * <//>`
   */
  const InlineForm = ({ onSubmit, submitLabel, submitKeys, canSubmit, children, class: className, id }) => {
    if (typeof onSubmit !== 'function') {
      throw new Error('Kit.ui.InlineForm: `onSubmit` must be a function but got ' + typeof onSubmit + '; fix: pass the function that sends the form, such as addItem.');
    }
    const label = read(submitLabel);
    if (typeof label !== 'string' || label.trim() === '') {
      throw new Error('Kit.ui.InlineForm: `submitLabel` must be the submit button\'s words as text but got ' + JSON.stringify(label) + '; fix: pass words such as "Add item".');
    }
    const wantsSubmit = read(canSubmit);
    const allowed = wantsSubmit === undefined || wantsSubmit === null ? true : Boolean(wantsSubmit);
    const submit = (event) => {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (allowed) onSubmit(event);
    };
    return html`<form id=${id} class=${classes('ui-inline-form', className)} onSubmit=${submit}>
      ${children}
      <${Button} type="submit" keys=${submitKeys} disabled=${!allowed}>${label}<//>
    </form>`;
  };

  css(`
    .ui-inline-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--ui-gap); min-width: 0; pointer-events: auto; }
    .ui-inline-form > .ui-field { flex: 1 1 calc(var(--ui-hit) * 3); min-width: 0; }
    .ui-inline-form > * { min-width: 0; }
    .ui-inline-form > .ui-button { flex: none; }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow it to InlineForm's docstring.
  Object.assign(Kit.ui, { InlineForm });
})();
