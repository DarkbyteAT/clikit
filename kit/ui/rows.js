/**
 * Kit ui rows: a list of one-line-of-meaning rows, each a label, an optional value, an optional note and optional
 * controls.
 *
 * Owns:  `Kit.ui.Rows` (a native list of rows) and `Kit.ui.Row` (one row: label, value, note and its controls).
 * Does not own: the controls a row holds (Buttons, a ChoiceRow, a Chip and so on), or what a list of rows means.
 *
 * @layer presentation
 * @needs core ui ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css } = Kit.ui;

  /**
   * A list of rows. Any prop may be a plain value or a signal.
   * @param {Object} props
   * @param {string} [props.label] accessible name of the list
   * @param {*} [props.children] the Row elements (or anything else as list items)
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @example html`<${Rows} label="Gear"><${Row} label="Torch" value="3" note="Burns for one hour" /><//>`
   */
  const Rows = ({ label, children, class: className, id }) =>
    html`<ul id=${id} class=${classes('ui-rows', className)} aria-label=${read(label)}>${read(children)}</ul>`;

  /**
   * One row of a list: its name, an optional value beside it, a quiet note under it and any controls at its end.
   * Any prop may be a plain value or a signal. Use it inside Rows.
   * @param {Object} props
   * @param {*} [props.label] the row's name (a name like "Torch", or a small group of words)
   * @param {*} [props.value] a short value shown on the label's line, such as a count or a distance
   * @param {*} [props.note] one quiet line under the label and value
   * @param {*} [props.children] the row's controls (Buttons, a ChoiceRow, a Chip); they wrap under the label when
   *   the row is narrow
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @example
   * html`<${Row} label="Torch" value="3" note="Burns for one hour"><${Button} onClick=${useTorch}>Use<//><//>`
   */
  const Row = ({ label, value, note, children, class: className, id }) => {
    const labelView = read(label);
    const valueView = read(value);
    const noteView = read(note);
    const controls = read(children);
    return html`<li id=${id} class=${classes('ui-row', className)}>
      <span class="ui-row-main">
        <span class="ui-row-line">
          ${labelView !== undefined && labelView !== null ? html`<span class="ui-row-label">${labelView}</span>` : null}
          ${valueView !== undefined && valueView !== null ? html`<span class="ui-row-value">${valueView}</span>` : null}
        </span>
        ${noteView ? html`<small class="ui-row-note">${noteView}</small>` : null}
      </span>
      ${controls ? html`<span class="ui-row-controls">${controls}</span>` : null}
    </li>`;
  };

  css(`
    .ui-rows { display: flex; flex-direction: column; gap: var(--ui-gap); margin: 0; padding: 0; list-style: none; min-width: 0; pointer-events: auto; }
    .ui-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ui-gap); min-width: 0; }
    /* The label takes the line's spare width, so the controls stand at the row's end. It asks for 12rem (room for a
       short name on one line) before it shares the line: a row narrower than that and its controls puts them under it. */
    .ui-row-main { display: flex; flex-direction: column; gap: 2px; flex: 1 1 12rem; min-width: 0; }
    .ui-row-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--ui-gap); min-width: 0; }
    .ui-row-label { color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }
    .ui-row-value { color: var(--dim); font-size: var(--ui-detail-size); font-variant-numeric: tabular-nums; }
    .ui-row-note { color: var(--dim); font-size: var(--ui-note-size); line-height: 1.35; overflow-wrap: anywhere; }
    .ui-row-controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--ui-gap); flex: 0 1 auto; min-width: 0; margin-inline-start: auto; }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow them to their docstrings.
  Object.assign(Kit.ui, { Rows, Row });
})();
