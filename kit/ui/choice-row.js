/**
 * Kit ui choice row: one setting and its exclusive choices, as a row of pills.
 *
 * Owns:  `Kit.ui.ChoiceRow`: a labelled row of choices, drawn as one radio group (one stop in the Tab order;
 *        arrow keys, Home and End move the choice and focus, passing over disabled choices), with an option's
 *        hint as its hover line and a disabled option still announced as disabled.
 * Does not own: what the choices mean (the caller hands rows and is handed back an id), the validation and
 *        keyboard moves (Kit.uiLogic.choiceRowChecked and choiceRowMoved in ui/parts-logic.js), or a long list
 *        of rows with more than one setting (a list of ChoiceRows, or Tabs).
 *
 * @layer presentation
 * @needs core sfx ui ui/parts-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, uid } = Kit.ui;

  /**
   * The id of the one option in the Tab order: the chosen option when it can be chosen, else the first enabled one.
   * @param {Object[]} options checked choice options
   * @returns {string|null}
   * @complexity O(options)
   */
  const tabStopOf = (options) => {
    const chosen = options.find((option) => option.selected === true && option.disabled !== true);
    if (chosen) return chosen.id;
    const first = options.find((option) => option.disabled !== true);
    return first ? first.id : null;
  };

  /**
   * A labelled row of exclusive choices. Any prop may be a plain value or a signal.
   * @param {Object} props
   * @param {string|Object} props.label the row's name, shown above the choices and read as the group's name
   * @param {Array<{id: string, label: string, hint?: string, selected?: boolean, disabled?: boolean}>} props.options
   *   the choices, at most one with `selected: true`; a malformed row throws from Kit.uiLogic.choiceRowChecked
   * @param {function(string): void} [props.onChoose] called with the id a person chooses (by a press, an arrow key, Home or End)
   * @param {?string} [props.sound='click'] Kit.sfx name played when a choice is pressed; null for silence, as Button takes
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @complexity O(options) elements and time a drawing; a key press is O(options)
   * @example
   * html`<${ChoiceRow} label="Sort order" options=${options} onChoose=${(id) => (sort.value = id)} />`
   */
  const ChoiceRow = ({ label, options, onChoose, sound = 'click', class: className, id }) => {
    const checked = Kit.uiLogic.choiceRowChecked({ label: read(label), options: read(options) });
    const labelId = uid('choice');
    const choose = (optionId) => {
      if (onChoose) onChoose(optionId);
    };
    const onKeyDown = (event, optionId) => {
      const nextId = Kit.uiLogic.choiceRowMoved(checked.options, optionId, event.key);
      if (nextId === null) return;
      event.preventDefault();
      // Arrow keys belong to the choice row here, not to the game underneath.
      event.stopPropagation();
      if (nextId !== optionId) choose(nextId);
      const nextIndex = checked.options.findIndex((option) => option.id === nextId);
      const buttons = event.currentTarget.parentElement ? event.currentTarget.parentElement.children : [];
      const next = buttons[nextIndex];
      if (next) next.focus();
    };
    const tabStop = tabStopOf(checked.options);
    return html`<div id=${id} class=${classes('ui-choice-row', className)}>
      <span id=${labelId} class="ui-label ui-choice-label">${checked.label}</span>
      <div class="ui-choice-options" role="radiogroup" aria-labelledby=${labelId}>
        ${checked.options.map((option) => html`<button
          key=${option.id}
          type="button"
          role="radio"
          class="ui-choice-option"
          aria-checked=${option.selected === true ? 'true' : 'false'}
          aria-disabled=${option.disabled === true ? 'true' : undefined}
          title=${option.hint}
          tabindex=${option.id === tabStop ? 0 : -1}
          onClick=${(event) => {
            event.stopPropagation();
            if (option.disabled === true) return;
            if (sound) Kit.sfx.play(sound);
            choose(option.id);
          }}
          onKeyDown=${(event) => onKeyDown(event, option.id)}
        >${option.label}</button>`)}
      </div>
    </div>`;
  };

  css(`
    .ui-choice-row { display: flex; flex-direction: column; gap: 4px; min-width: 0; pointer-events: auto; }
    .ui-choice-options { display: flex; flex-wrap: wrap; gap: 4px; min-width: 0; }
    .ui-choice-option {
      min-height: var(--ui-hit); min-width: var(--ui-hit); padding: 4px 12px; border: var(--border) solid var(--line);
      border-radius: 999px; background: var(--panel); color: var(--dim); font: 700 var(--ui-tab-size) var(--display);
      transition: border-color var(--ui-speed), background var(--ui-speed), color var(--ui-speed);
    }
    .ui-choice-option:hover:not([aria-disabled="true"]) { background: color-mix(in srgb, var(--ink) 8%, var(--panel)); color: var(--ink); }
    .ui-choice-option[aria-checked="true"] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
    .ui-choice-option[aria-disabled="true"] { opacity: .5; cursor: not-allowed; }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow it to ChoiceRow's docstring.
  Object.assign(Kit.ui, { ChoiceRow });
})();
