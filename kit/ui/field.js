/**
 * Kit ui field: the controls a person sets a value with.
 *
 * Owns:  `Kit.ui.TextField` (a labelled text or search input), `Kit.ui.TextArea` (many lines, as pasted),
 *        `Kit.ui.Select` (one of several named options), `Kit.ui.FileField` (a file from the person's own
 *        machine, read and handed over as data), `Kit.ui.Toggle` (an on / off switch) and `Kit.ui.Slider` (a
 *        number in a range). All are native inputs, so the keyboard, the on-screen keyboard, autofill and
 *        assistive technology already know them.
 * Does not own: validation rules (pass `error` to show the message your rule produced), or the decisions the
 *        text area, select and file field make about their props and input (ui/form-logic.js, pure and tested).
 *
 * `value` / `checked` may be a signal you own: the control writes to it as the person changes it, and shows it
 * when you change it. Key presses inside a control never reach the game underneath.
 *
 * @layer presentation
 * @needs core sfx ui ui/form-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, isSignal, classes, css, uid, useRef, useSignal, useEffect } = Kit.ui;
  const { textAreaRules, lineEndsAsNewlines, limitText, lengthNotes, selectRules, optionOfText, fileRules, takeFile } = Kit.uiLogic;

  /** Writes a control's new value into the caller's signal (when there is one) and tells the caller. */
  const report = (target, value, onChange) => {
    if (isSignal(target)) target.value = value;
    if (onChange) onChange(value);
  };

  /**
   * Keys that leave a field or move between controls, never typing: they go on to what holds the field, so a window
   * or a panel around it can close on Escape and keep Tab inside. No game key is among them (kit/input.js).
   */
  const PASSING_KEYS = Object.freeze(['Escape', 'Tab']);
  /** Typing must not steer the game: its key handlers listen on window (kit/input.js). */
  const keepFromGame = (event) => {
    if (!PASSING_KEYS.includes(event.key)) event.stopPropagation();
  };

  /**
   * A labelled text input.
   * @param {Object} props
   * @param {string} props.label always given; `hideLabel` keeps it for screen readers only
   * @param {string|Object} [props.value] the text, plain or a signal
   * @param {function(string): void} [props.onInput] called with the text on every edit
   * @param {'text'|'search'|'number'} [props.type='text']
   * @param {string} [props.placeholder]
   * @param {string} [props.hint] a line of help under the field
   * @param {string|Object} [props.error] a problem to show instead of the hint (marks the field invalid)
   * @param {number} [props.maxLength]
   * @param {number} [props.min] least value of a number field
   * @param {number} [props.max] most value of a number field
   * @param {number} [props.step] step of a number field
   * @param {string} [props.inputMode] what kind of keyboard a phone shows: 'numeric', 'decimal', 'email', 'search', and so on
   * @param {boolean} [props.required]
   * @param {boolean} [props.disabled]
   * @param {function(string): void} [props.onChange] called with the text when the browser reports a finished edit (blur or Enter), beside onInput
   * @param {{current: ?HTMLInputElement}|function(?HTMLInputElement): void} [props.inputRef] a ref given the `<input>` itself, so a page can focus it and move the cursor to the end of its text; named `inputRef` because Preact keeps a component's own `ref` for the component
   * @param {function(FocusEvent): void} [props.onFocus] called when the input takes focus
   * @param {function(FocusEvent): void} [props.onBlur] called when the input loses focus
   * @param {boolean} [props.hideLabel=false] keep the label for screen readers only
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @example html`<${TextField} label="Find a game" type="search" value=${query} placeholder="Search" hideLabel />`
   * @example
   * const nameBox = Kit.ui.useRef(null);
   * html`<${TextField} label="Name" inputRef=${nameBox} onFocus=${showHint} onBlur=${hideHint} />`
   */
  const TextField = ({ label, value, onInput, onChange, type = 'text', placeholder, hint, error, maxLength, min, max, step, inputMode, required, disabled, inputRef, onFocus, onBlur, hideLabel = false, id, class: className }) => {
    const fieldId = useRef(id || uid('field')).current;
    const problem = read(error);
    const note = problem || hint;
    const isRequired = Boolean(read(required));
    return html`<div class=${classes('ui-field', className)}>
      <label class=${classes('ui-label', { 'ui-visually-hidden': hideLabel })} for=${fieldId}>${label}</label>
      <input
        id=${fieldId}
        ref=${inputRef}
        class="ui-input"
        type=${type}
        value=${read(value)}
        placeholder=${placeholder}
        maxlength=${read(maxLength)}
        min=${read(min)}
        max=${read(max)}
        step=${read(step)}
        inputmode=${read(inputMode)}
        required=${isRequired ? true : undefined}
        disabled=${Boolean(read(disabled))}
        autocomplete="off"
        enterkeyhint=${type === 'search' ? 'search' : undefined}
        aria-invalid=${problem ? 'true' : undefined}
        aria-describedby=${note ? `${fieldId}-note` : undefined}
        onInput=${(event) => report(value, event.target.value, onInput)}
        onChange=${onChange ? (event) => onChange(event.target.value) : undefined}
        onFocus=${onFocus}
        onBlur=${onBlur}
        onKeyDown=${keepFromGame}
        onKeyUp=${keepFromGame}
      />
      ${note ? html`<small id=${`${fieldId}-note`} class="ui-field-note" data-error=${problem ? '' : undefined}>${note}</small>` : null}
    </div>`;
  };

  /**
   * The signal a control keeps its value in: yours when `value` is a signal, otherwise its own, which follows
   * `value` whenever the caller passes a different one (a statblock loaded from a file replaces what was typed).
   * @param {*|Object} value the caller's plain value or signal
   * @param {function(*): *} [normalise] applied to a plain value before it is kept
   * @returns {Object} a signal holding the current value
   */
  const useValueState = (value, normalise = (plain) => plain) => {
    const own = useSignal(isSignal(value) ? undefined : normalise(value));
    useEffect(() => {
      if (!isSignal(value)) own.value = normalise(value);
    }, [value]);
    return isSignal(value) ? value : own;
  };

  /**
   * A labelled field for many lines of text: line ends are kept as pasted (a statblock, a list of notes), and a
   * limit is counted and said in words rather than cut silently.
   * @param {Object} props
   * @param {string} props.label always given; `hideLabel` keeps it for screen readers only
   * @param {string|Object} [props.value] the text, plain or a signal. A plain value is kept by the field, which follows it when you pass another
   * @param {function(string): void} [props.onInput] called with the text on every edit; line ends are always one newline
   * @param {number} [props.rows=4] lines tall (1 to 40); the field scrolls past them
   * @param {string} [props.placeholder]
   * @param {string} [props.hint] a line of help under the field
   * @param {string|Object} [props.error] a problem to show instead of the hint (marks the field invalid)
   * @param {number} [props.maxLength] characters allowed; the count is shown, and text pasted past it is cut with a notice that says how much
   * @param {boolean} [props.hideLabel=false] keep the label for screen readers only
   * @param {boolean} [props.disabled]
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @throws when `rows` or `maxLength` is out of range, naming the prop and the fix
   * @complexity O(text length) time and space per edit (line ends are normalised and the limit applied to the whole text)
   * @example html`<${TextArea} label="Paste a statblock" rows=${10} value=${statblockText} hint="One line per row of the block" />`
   */
  const TextArea = ({ label, value, onInput, rows, placeholder, hint, error, maxLength, hideLabel = false, disabled, id, class: className }) => {
    const { rows: rowCount, maxLength: limit } = textAreaRules({ rows, maxLength });
    const fieldId = useRef(id || uid('field')).current;
    const state = useValueState(value, lineEndsAsNewlines);
    // Units the last edit lost to the limit; kept so the notice can say how much did not fit.
    const droppedByLastEdit = useSignal(0);
    const text = lineEndsAsNewlines(read(state));
    const problem = read(error);
    const note = problem || hint;
    const { count, notice } = lengthNotes({ length: text.length, maxLength: limit, dropped: droppedByLastEdit.value });
    const onEdit = (event) => {
      const { text: kept, dropped } = limitText(lineEndsAsNewlines(event.target.value), limit);
      // The box shows what is kept, so what is said and what is seen agree.
      if (kept !== event.target.value) event.target.value = kept;
      droppedByLastEdit.value = dropped;
      report(state, kept, onInput);
    };
    const describedBy = [note ? `${fieldId}-note` : null, count ? `${fieldId}-count` : null].filter(Boolean).join(' ');
    return html`<div class=${classes('ui-field', className)}>
      <label class=${classes('ui-label', { 'ui-visually-hidden': hideLabel })} for=${fieldId}>${label}</label>
      <textarea
        id=${fieldId}
        class="ui-input ui-textarea"
        rows=${rowCount}
        value=${text}
        placeholder=${placeholder}
        disabled=${Boolean(read(disabled))}
        autocomplete="off"
        aria-invalid=${problem ? 'true' : undefined}
        aria-describedby=${describedBy || undefined}
        onInput=${onEdit}
        onKeyDown=${keepFromGame}
        onKeyUp=${keepFromGame}
      ></textarea>
      <div class="ui-field-foot">
        ${note ? html`<small id=${`${fieldId}-note`} class="ui-field-note" data-error=${problem ? '' : undefined}>${note}</small>` : null}
        ${count ? html`<small id=${`${fieldId}-count`} class="ui-field-note ui-field-count">${count}</small>` : null}
      </div>
      <small class="ui-field-note ui-visually-hidden" role="status">${notice}</small>
      ${notice ? html`<small class="ui-field-note" aria-hidden="true">${notice}</small>` : null}
    </div>`;
  };

  /**
   * A labelled choice of one among several named options, drawn as the browser's own select (so the picker
   * on a phone is the system's, and screen readers and the keyboard already know it).
   * @param {Object} props
   * @param {string} props.label always given; `hideLabel` keeps it for screen readers only
   * @param {{id: string|number, label: string, disabled?: boolean}[]} props.options at least one `{ id, label, disabled? }`; ids are unique and never empty text ('' is what a native select holds for no choice)
   * @param {string|number|Object} [props.value] the chosen option's id, plain or a signal; leave it out for no choice yet
   * @param {function(string|number): void} [props.onChange] called with the chosen option's id, as you gave it (a number stays a number)
   * @param {string} [props.placeholder='Choose one'] what is shown while nothing is chosen
   * @param {string} [props.hint] a line of help under the field
   * @param {string|Object} [props.error] a problem to show instead of the hint (marks the field invalid)
   * @param {boolean} [props.hideLabel=false] keep the label for screen readers only
   * @param {boolean} [props.disabled]
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @throws when `options` is empty or malformed, an option's id is missing or empty text, two options share an id, or `value` names no option, naming the fix
   * @example html`<${Select} label="Roll" value=${kind} options=${[{ id: 'attack', label: 'Attack' }, { id: 'save', label: 'Saving throw' }]} onChange=${setKind} />`
   */
  const Select = ({ label, options, value, onChange, placeholder = 'Choose one', hint, error, hideLabel = false, disabled, id, class: className }) => {
    const fieldId = useRef(id || uid('field')).current;
    const state = useValueState(value);
    const { chosen } = selectRules(options, read(state));
    const problem = read(error);
    const note = problem || hint;
    const choose = (event) => {
      const option = optionOfText(options, event.target.value);
      if (option) report(state, option.id, onChange);
    };
    return html`<div class=${classes('ui-field', className)}>
      <label class=${classes('ui-label', { 'ui-visually-hidden': hideLabel })} for=${fieldId}>${label}</label>
      <div class="ui-select-box">
        <select
          id=${fieldId}
          class="ui-input ui-select"
          value=${chosen ? String(chosen.id) : ''}
          disabled=${Boolean(read(disabled))}
          aria-invalid=${problem ? 'true' : undefined}
          aria-describedby=${note ? `${fieldId}-note` : undefined}
          onChange=${choose}
          onKeyDown=${keepFromGame}
          onKeyUp=${keepFromGame}
        >
          ${chosen ? null : html`<option value="" disabled hidden>${placeholder}</option>`}
          ${options.map((option) => html`<option key=${option.id} value=${String(option.id)} disabled=${Boolean(option.disabled)}>${option.label}</option>`)}
        </select>
      </div>
      ${note ? html`<small id=${`${fieldId}-note`} class="ui-field-note" data-error=${problem ? '' : undefined}>${note}</small>` : null}
    </div>`;
  };

  /** Bytes to text, refusing bytes that are not UTF-8 (the file field then says so in words). */
  const decodeUtf8 = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

  /**
   * A labelled control that takes one file from the person's own machine, reads it and hands it over as plain
   * data. A file that is refused (the wrong kind, too large, not text, gone) is said in words under the field,
   * and nothing is handed over.
   * @param {Object} props
   * @param {string} props.label always given
   * @param {function({name: string, type: string, size: number, text: ?string, bytes: Uint8Array}): void} props.onFile called once with `{ name, type, size, text, bytes }` when a file has been read; `text` keeps the file's own line ends
   * @param {function({reason: 'kind'|'size'|'not-text'|'unreadable', name: string, message: string}): void} [props.onRefuse] called with `{ reason, name, message }` when the file is refused, if you want to react as well as show it
   * @param {string} [props.accept] kinds taken, as an `<input accept>` writes them: `.txt, application/json, image/*`; any file when left out
   * @param {number} [props.maxBytes=5242880] the largest file taken, in bytes (1 to 268435456)
   * @param {'text'|'bytes'} [props.read='text'] `bytes` takes a file that is not text (`text` is then null)
   * @param {string} [props.hint] a line of help under the field
   * @param {string|Object} [props.error] a problem of your own to show (marks the field invalid)
   * @param {boolean} [props.disabled]
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @throws when `onFile` is not a function, `accept` holds something that is not a kind, or a limit is out of range, naming the fix
   * @example html`<${FileField} label="Choose a map" accept=".json" onFile=${({ name, text }) => loadMap(name, JSON.parse(text))} />`
   */
  const FileField = ({ label, onFile, onRefuse, accept, maxBytes, read: readAs, hint, error, disabled, id, class: className }) => {
    if (typeof onFile !== 'function') throw new Error('Kit.ui.FileField: `onFile` must be a function but got ' + typeof onFile + '. Pass e.g. onFile=${({ name, text }) => use(text)}.');
    const rules = fileRules({ accept, maxBytes, read: readAs });
    const fieldId = useRef(id || uid('field')).current;
    const refusalMessage = useSignal('');
    const isReading = useSignal(false);
    // Only the latest choice may answer: a slow earlier file must not overwrite a later one.
    const latestChoice = useRef(0);
    const choose = async (event) => {
      const input = event.target;
      const source = input.files && input.files[0];
      if (!source) return;
      latestChoice.current += 1;
      const thisChoice = latestChoice.current;
      refusalMessage.value = '';
      isReading.value = true;
      const { file, refusal } = await takeFile(source, rules, decodeUtf8);
      if (thisChoice !== latestChoice.current) return;
      isReading.value = false;
      if (refusal) {
        // Cleared so choosing the same file again (after fixing it) still fires a change.
        input.value = '';
        refusalMessage.value = refusal.message;
        if (onRefuse) onRefuse(refusal);
        return;
      }
      onFile(file);
    };
    const problem = refusalMessage.value || read(error);
    const note = problem || hint;
    return html`<div class=${classes('ui-field', className)}>
      <label class="ui-label" for=${fieldId}>${label}</label>
      <input
        id=${fieldId}
        class="ui-input ui-file"
        type="file"
        accept=${rules.accept.length ? rules.accept.join(',') : undefined}
        disabled=${Boolean(read(disabled))}
        aria-invalid=${problem ? 'true' : undefined}
        aria-busy=${isReading.value ? 'true' : undefined}
        aria-describedby=${note ? `${fieldId}-note` : undefined}
        onChange=${choose}
        onKeyDown=${keepFromGame}
        onKeyUp=${keepFromGame}
      />
      ${note ? html`<small id=${`${fieldId}-note`} class="ui-field-note" role=${refusalMessage.value ? 'alert' : undefined} data-error=${problem ? '' : undefined}>${note}</small>` : null}
    </div>`;
  };

  /**
   * An on / off switch (a checkbox announced as a switch).
   * @param {{label: string, checked?: boolean|Object, onChange?: function(boolean): void, disabled?: boolean, id?: string, class?: string}} props
   * @example html`<${Toggle} label="Screen shake" checked=${shakeEnabled} />`
   */
  const Toggle = ({ label, checked, onChange, disabled, id, class: className }) =>
    html`<label class=${classes('ui-toggle', className)}>
      <input
        id=${id}
        type="checkbox"
        role="switch"
        checked=${Boolean(read(checked))}
        disabled=${Boolean(read(disabled))}
        onChange=${(event) => {
          Kit.sfx.play('click');
          report(checked, event.target.checked, onChange);
        }}
        onKeyDown=${keepFromGame}
      />
      <i aria-hidden="true"></i>
      <span>${label}</span>
    </label>`;

  /**
   * A number picked from a range. Arrow keys step it; a finger drags it.
   * @param {Object} props
   * @param {string} props.label
   * @param {number|Object} props.value plain or a signal
   * @param {number} [props.min=0]
   * @param {number} [props.max=1]
   * @param {number} [props.step=0.01]
   * @param {function(number): void} [props.onInput] called with the number as it moves
   * @param {function(number): string} [props.format] how the value is written beside the label (default: a percentage of the range)
   * @param {boolean} [props.disabled]
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @example html`<${Slider} label="Music" value=${musicVolume} />`
   */
  const Slider = ({ label, value, min = 0, max = 1, step = 0.01, onInput, format, disabled, id, class: className }) => {
    const fieldId = useRef(id || uid('slider')).current;
    // A plain `value` is only the starting point: the slider then keeps its own state, so its readout follows the thumb.
    const own = useSignal(isSignal(value) ? undefined : value);
    const state = isSignal(value) ? value : own;
    const current = Number(read(state));
    const fraction = (current - min) / (max - min || 1);
    const shown = format ? format(current) : `${Math.round(fraction * 100)}%`;
    return html`<div class=${classes('ui-field ui-slider', className)}>
      <label class="ui-label" for=${fieldId}><span>${label}</span><output for=${fieldId}>${shown}</output></label>
      <input
        id=${fieldId}
        type="range"
        min=${min}
        max=${max}
        step=${step}
        value=${current}
        disabled=${Boolean(read(disabled))}
        style=${`--ui-value: ${fraction}`}
        onInput=${(event) => report(state, Number(event.target.value), onInput)}
        onKeyDown=${keepFromGame}
      />
    </div>`;
  };

  css(`
    .ui-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; pointer-events: auto; }
    .ui-input {
      min-height: var(--ui-hit); width: 100%; padding: 8px var(--ui-pad); color: var(--ink); background: var(--panel); border: var(--border) solid var(--line);
      border-radius: var(--radius); font: 400 16px var(--body); -webkit-user-select: text; user-select: text; appearance: none;
    }
    .ui-input::placeholder { color: var(--dim); opacity: .8; }
    .ui-input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .ui-input[aria-invalid="true"] { border-color: var(--hot); }
    .ui-field-note { font-size: var(--ui-note-size); color: var(--dim); }
    .ui-field-note[data-error] { color: var(--hot); }
    .ui-field-foot { display: flex; justify-content: space-between; gap: var(--ui-gap); }
    .ui-field-foot .ui-field-note { flex: 1 1 auto; }
    .ui-field-foot .ui-field-count { flex: none; margin-left: auto; font-variant-numeric: tabular-nums; }
    .ui-textarea { min-height: calc(var(--ui-hit) * 1.5); resize: vertical; line-height: 1.4; font-family: var(--body); }
    .ui-select-box { position: relative; display: flex; }
    .ui-select-box::after { content: ""; position: absolute; right: var(--ui-pad); top: 50%; width: 8px; height: 8px; margin-top: -6px; border: solid var(--dim); border-width: 0 2px 2px 0; transform: rotate(45deg); pointer-events: none; }
    .ui-select { padding-right: calc(var(--ui-pad) * 2 + 10px); cursor: pointer; text-overflow: ellipsis; }
    .ui-select:disabled, .ui-input:disabled { opacity: .5; cursor: not-allowed; }
    /* The picker's list is drawn by the system on its own surface, which a translucent panel would leave unreadable: it follows the page's colour scheme. */
    .ui-select option { color: CanvasText; background-color: Canvas; }
    .ui-file { padding-block: 6px; cursor: pointer; }
    .ui-file::file-selector-button {
      min-height: calc(var(--ui-hit) - 14px); margin-right: var(--ui-pad); padding: 4px 14px; color: var(--accent-ink); background: var(--accent); border: var(--border) solid var(--accent-edge);
      border-radius: var(--radius); font: 700 14px var(--display); cursor: pointer;
    }
    .ui-file[aria-busy="true"] { cursor: progress; opacity: .7; }
    .ui-toggle { pointer-events: auto; display: inline-flex; align-items: center; gap: 10px; min-height: var(--ui-hit); cursor: pointer; color: var(--ink); position: relative; }
    .ui-toggle input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: inherit; }
    .ui-toggle i { flex: none; width: 46px; height: 26px; border-radius: 13px; background: var(--panel); border: var(--border) solid var(--line); position: relative; transition: background var(--ui-speed); }
    .ui-toggle i::after { content: ""; position: absolute; top: 50%; left: 3px; width: 18px; height: 18px; margin-top: -9px; border-radius: 50%; background: var(--dim); transition: transform var(--ui-speed), background var(--ui-speed); }
    .ui-toggle input:checked + i { background: var(--accent); border-color: var(--accent-edge); }
    .ui-toggle input:checked + i::after { transform: translateX(20px); background: var(--accent-ink); }
    .ui-toggle input:focus-visible + i { outline: 2px solid var(--accent); outline-offset: 2px; }
    .ui-toggle input:disabled ~ * { opacity: .5; }
    .ui-slider label { display: flex; justify-content: space-between; gap: var(--ui-gap); }
    .ui-slider output { color: var(--ink); font-variant-numeric: tabular-nums; }
    .ui-slider input { width: 100%; height: var(--ui-hit); margin: 0; background: none; accent-color: var(--accent); touch-action: pan-y; cursor: pointer; }
    .ui-slider input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: var(--radius); }
    .ui-slider input:disabled { opacity: .5; }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { TextField, TextArea, Select, FileField, Toggle, Slider });
})();
