/**
 * Kit ui tile palette: rows a person chooses one of, each with a swatch and its label, standing in a column or
 * lying along the bottom of a narrow screen.
 *
 * Owns:  `Kit.ui.TilePalette`: the rows it is handed, in their groups, drawn as one radio group (one stop in the Tab
 *        order; arrow keys, Home and End move the choice across groups and pass over disabled rows); each row a
 *        button a finger wide with a swatch (a fill and a glyph, so a kind is never told by colour alone), its
 *        label, a hint, and for a disabled row why it cannot be chosen, in words. Lying, the rows run in one line
 *        that scrolls sideways inside a Kit.ui.ScrollPane.
 * Does not own: what the rows are (kinds of ground, tools, viewers: the caller hands rows and is handed back an
 *        id), the checks and the keyboard moves (Kit.uiLogic.paletteChecked and paletteMoved in
 *        ui/palette-logic.js), or where it sits on the page.
 *
 * @layer presentation
 * @needs core ui ui/core ui/logic ui/palette-logic ui/scroll
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, isSignal, classes, css, uid, useRef } = Kit.ui;

  css(`
    .ui-palette { display: flex; flex-direction: column; gap: 10px; min-width: 0; pointer-events: auto; color: var(--ink); }
    .ui-palette-group { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .ui-palette-heading { font: 700 11px var(--body); letter-spacing: var(--label-spacing); text-transform: var(--label-case); color: var(--dim); }
    .ui-palette-rows { display: flex; flex-direction: column; gap: 4px; }
    .ui-palette-row {
      display: flex; align-items: center; gap: 10px; min-height: var(--ui-hit); min-width: var(--ui-hit); padding: 5px 10px 5px 6px; text-align: left;
      color: var(--ink); background: var(--panel); border: var(--border) solid var(--line); border-radius: var(--radius); transition: border-color var(--ui-speed), background var(--ui-speed);
    }
    .ui-palette-row:hover:not([aria-disabled="true"]) { background: color-mix(in srgb, var(--ink) 8%, var(--panel)); }
    .ui-palette-row[aria-checked="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 2px var(--accent); background: color-mix(in srgb, var(--accent) 16%, var(--panel)); }
    .ui-palette-row[aria-disabled="true"] { cursor: not-allowed; color: var(--dim); }
    .ui-palette-row[aria-disabled="true"] .ui-palette-swatch { opacity: 0.45; }
    .ui-palette-row:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .ui-palette-swatch {
      flex: none; position: relative; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 6px;
      background: var(--ui-palette-fill, transparent); border: var(--border) solid var(--line); box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.35);
    }
    .ui-palette-glyph { font: 700 15px/1 var(--display); color: #fff; text-shadow: 0 0 2px #000, 0 0 4px #000; }
    .ui-palette-text { display: flex; flex-direction: column; min-width: 0; }
    .ui-palette-label { font: 600 14px/1.2 var(--body); }
    .ui-palette-hint, .ui-palette-why { font-size: 12px; line-height: 1.25; color: var(--dim); }
    .ui-palette-why { color: var(--hot); }
    /* The chosen row's mark: a dot on the swatch's corner, which a person sees without telling colours apart. */
    .ui-palette-row[aria-checked="true"] .ui-palette-swatch::after {
      content: ""; position: absolute; right: -5px; bottom: -5px; width: 12px; height: 12px; border-radius: 50%;
      background: var(--accent); border: 2px solid var(--panel);
    }
    .ui-palette[data-lying] { display: block; }
    .ui-palette[data-lying] .ui-palette-line { display: flex; gap: 12px; width: max-content; padding: 2px 2px 6px; }
    .ui-palette[data-lying] .ui-palette-group { flex: none; }
    .ui-palette[data-lying] .ui-palette-rows { flex-direction: row; }
    .ui-palette[data-lying] .ui-palette-row { flex-direction: column; justify-content: center; gap: 3px; width: 76px; padding: 5px 4px; text-align: center; }
    .ui-palette[data-lying] .ui-palette-text { align-items: center; }
    .ui-palette[data-lying] .ui-palette-label { font-size: 12px; }
    .ui-palette[data-lying] .ui-palette-hint { display: none; }
    .ui-palette[data-lying] .ui-palette-why { font-size: 11px; }
  `, { lowSpecificity: true });

  /**
   * The id of the row that holds the palette's one stop in the Tab order: the chosen row when it can be chosen,
   * else the first row that can.
   * @param {Object[]} groups   checked PaletteGroup rows
   * @param {string|null} chosenId
   * @returns {string|null}
   * @complexity O(rows)
   */
  const tabStopOf = (groups, chosenId) => {
    const found = Kit.uiLogic.paletteRowOf(groups, chosenId);
    if (found && found.row.isDisabled !== true) return chosenId;
    return Kit.uiLogic.paletteMoved(groups, null, 'Home');
  };

  /**
   * One row: a radio button with its swatch, label, and hint or why.
   * @param {Object} props
   * @param {Object} props.row             a PaletteRow
   * @param {boolean} props.isChosen
   * @param {boolean} props.isTabStop
   * @param {string} props.idPrefix        for the id that ties the row to its words
   * @param {function(string): void} props.onPick
   * @param {function(string, HTMLElement|null): void} props.keep   remembers the row's element, to move focus to it
   */
  const Row = ({ row, isChosen, isTabStop, idPrefix, onPick, keep }) => {
    const isDisabled = row.isDisabled === true;
    const swatch = row.swatch || {};
    const noteId = idPrefix + '-note';
    const hint = row.hint ? html`<small id=${noteId} class="ui-palette-hint">${row.hint}</small>` : null;
    const note = isDisabled ? html`<small id=${noteId} class="ui-palette-why">${row.why}</small>` : hint;
    // The fill was held to the plain forms (paletteChecked); it is set as one custom property through the style
    // object, a token name as the var() that reads it, and a colour this browser does not read is refused.
    const fill = swatch.fill ? Kit.uiLogic.plainColourOf(swatch.fill) : null;
    if (fill !== null && !swatch.fill.startsWith('--') && !CSS.supports('color', fill)) {
      throw new Error('Kit.ui.TilePalette: the row "' + row.id + '" has fill ' + JSON.stringify(swatch.fill) + '; fix: a token name such as "--board-floor", or a colour the browser reads');
    }
    const fillStyle = fill ? { '--ui-palette-fill': fill } : undefined;
    const glyph = swatch.glyph ? html`<span class="ui-palette-glyph">${swatch.glyph}</span>` : null;
    const press = (event) => {
      event.stopPropagation();
      if (!isDisabled) onPick(row.id);
    };
    return html`<button
      type="button"
      role="radio"
      ref=${(element) => keep(row.id, element)}
      class="ui-palette-row"
      aria-checked=${isChosen ? 'true' : 'false'}
      aria-disabled=${isDisabled ? 'true' : undefined}
      aria-describedby=${note ? noteId : undefined}
      tabindex=${isTabStop ? 0 : -1}
      onClick=${press}
    >
      <span class="ui-palette-swatch" style=${fillStyle} aria-hidden="true">${glyph}</span>
      <span class="ui-palette-text"><span class="ui-palette-label">${row.label}</span>${note}</span>
    </button>`;
  };

  /**
   * A palette: rows in groups, one of them chosen. The caller holds the choice: hand it in as value, and take the
   * next one from onChoose. Any prop may be a plain value or a signal; a signal handed as value is also written.
   * @param {Object} props
   * @param {Object[]} props.groups          PaletteGroup rows (Kit.uiLogic.paletteChecked); a malformed list throws
   * @param {string|null|Object} [props.value]   the chosen row's id: plain, or a signal (which a choice also writes)
   * @param {function(string): void} [props.onChoose]   the id a person chose (by a press, an arrow key, Home or End)
   * @param {string} props.label             the palette's name for a screen reader ("Paint with")
   * @param {boolean} [props.lying]          lie along the bottom of a narrow screen, scrolling sideways, instead of standing
   * @param {string} [props.class]
   * @complexity O(rows) elements and time a drawing; a key press is O(rows)
   * @example html`<${Kit.ui.TilePalette} label="Paint with" groups=${groups} value=${chosen} onChoose=${(id) => (chosen.value = id)} />`
   */
  const TilePalette = ({ groups, value, onChoose, label, lying, class: className }) => {
    const checked = Kit.uiLogic.paletteChecked(read(groups));
    const chosenId = read(value);
    const isLying = Boolean(read(lying));
    const name = read(label);
    const elements = useRef(new Map()).current;
    const idPrefix = useRef(uid('palette')).current;
    const keep = (id, element) => (element ? elements.set(id, element) : elements.delete(id));
    const choose = (id) => {
      if (isSignal(value)) value.value = id;
      if (onChoose) onChoose(id);
    };
    const onKeyDown = (event) => {
      const next = Kit.uiLogic.paletteMoved(checked, chosenId, event.key);
      if (next === null) return;
      event.preventDefault();
      // Arrow keys belong to the palette here, not to the board or game underneath.
      event.stopPropagation();
      if (next !== chosenId) choose(next);
      const element = elements.get(next);
      if (element) element.focus();
    };
    const tabStop = tabStopOf(checked, chosenId);
    const drawRow = (groupIndex) => (row, rowIndex) =>
      html`<${Row} key=${row.id} row=${row} isChosen=${row.id === chosenId} isTabStop=${row.id === tabStop} idPrefix=${idPrefix + '-' + groupIndex + '-' + rowIndex} onPick=${choose} keep=${keep} />`;
    const drawGroup = (group, groupIndex) => {
      const headingId = idPrefix + '-group-' + groupIndex;
      return html`<div class="ui-palette-group" role="group" aria-labelledby=${headingId} key=${group.id}>
        <span class="ui-palette-heading" id=${headingId}>${group.label}</span>
        <div class="ui-palette-rows" role="none">${group.rows.map(drawRow(groupIndex))}</div>
      </div>`;
    };
    const content = checked.map(drawGroup);
    const body = isLying ? html`<${Kit.ui.ScrollPane} axis="x" label=${name}><div class="ui-palette-line">${content}</div><//>` : content;
    return html`<div class=${classes('ui-palette', className)} role="radiogroup" aria-label=${name} aria-orientation=${isLying ? 'horizontal' : 'vertical'} data-lying=${isLying ? '' : undefined} onKeyDown=${onKeyDown}>${body}</div>`;
  };

  // Written as an object literal so a bundle's type declarations follow it to TilePalette's docstring.
  Object.assign(Kit.ui, { TilePalette });
})();
