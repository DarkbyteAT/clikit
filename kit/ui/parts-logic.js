/**
 * Kit ui parts logic: the pure decisions shared by the small parts of the component library.
 *
 * Owns:  `Kit.uiLogic` members for the small parts: resolving an icon path (iconPathOf), checking a choice row
 *        (choiceRowChecked), where a choice row's arrow, Home and End keys move (choiceRowMoved), the heading tag
 *        for a level (headingTagOf), checking a semantic tone (toneChecked), checking how many lines words are cut
 *        to (mostLinesChecked), the aria-keyshortcuts text for a key cap (announcedShortcut), what a key does in
 *        a menu of rows (menuKeyAction) and the lines of a number's breakdown (breakdownRowsOf).
 * Does not own: any element or event (the component files beside this one draw the parts and apply these
 *        answers), or the drawings themselves (the caller's table).
 *
 * Pure: runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core ui/logic
 */
(() => {
  /**
   * @typedef {Object} ChoiceOption one choice in a ChoiceRow
   * @property {string} id unique in the row: it is what onChoose receives
   * @property {string} label what the choice says
   * @property {string} [hint] the hover line
   * @property {boolean} [selected] the one chosen option
   * @property {boolean} [disabled] whether it cannot be chosen now
   */

  /** The semantic tones a chip or a note may carry. */
  const TONES = Object.freeze(['good', 'warn', 'bad']);
  /** Keys that step one choice on or back; Home and End are asked by name. */
  const STEP_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
  const FORWARD_KEYS = ['ArrowRight', 'ArrowDown'];

  /** A value as a message quotes it: text in quotes, anything else as it prints. */
  const quoted = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value));
  const isText = (value) => typeof value === 'string';
  const hasWords = (value) => isText(value) && value.trim().length > 0;
  const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

  /** Throw an iconPathOf refusal, naming the call and the fix. @param {string} message @returns {never} */
  function failIcon(message) {
    throw new Error('Kit.uiLogic.iconPathOf: ' + message);
  }

  /**
   * The path data of an icon: given as `path`, or the one named `name` in the caller's `icons` table.
   * @param {{path?: string, name?: string, icons?: Record<string, string>}} [icon]
   * @returns {string} the SVG path data
   * @throws when neither or both of path and name are given, when the table is missing, or when the name is not in it
   * @complexity O(names in the table) time and space for a named icon (only the table's own names count), O(1) for a path
   * @example
   * iconPathOf({ path: 'M5 12l5 5L20 7' });                    // 'M5 12l5 5L20 7'
   * iconPathOf({ name: 'check', icons: { check: 'M5 12l5 5L20 7' } });
   */
  const iconPathOf = ({ path, name, icons } = {}) => {
    const hasPath = path !== undefined && path !== null;
    const hasName = name !== undefined && name !== null;
    if (hasPath && hasName) failIcon('got both path and name; fix: give either path or name with icons, not both');
    if (!hasPath && !hasName) failIcon('got neither path nor name; fix: give path (SVG path data) or name with icons (a table of name -> path)');
    if (hasPath) {
      if (!hasWords(path)) failIcon('path is ' + quoted(path) + '; fix: give the drawing\'s SVG path data as text');
      return path;
    }
    if (!hasWords(name)) failIcon('name is ' + quoted(name) + '; fix: give the drawing\'s name as text, such as "check"');
    if (!isPlainObject(icons)) failIcon('name ' + quoted(name) + ' needs icons, a table of name -> path, but got ' + quoted(icons) + '; fix: pass the product\'s own icon table');
    if (!Object.keys(icons).includes(name)) failIcon('there is no icon ' + quoted(name) + ' in icons; fix: draw one of: ' + Object.keys(icons).join(', ') + '; or add it to the table');
    const drawing = icons[name];
    if (!hasWords(drawing)) failIcon('icons[' + quoted(name) + '] is ' + quoted(drawing) + '; fix: give its SVG path data as text');
    return drawing;
  };

  /** Throw a refusal of one of the choice row calls, naming the call and the fix. @param {string} where @param {string} message @returns {never} */
  function failChoice(where, message) {
    throw new Error('Kit.uiLogic.' + where + ': ' + message);
  }

  /** Throw unless one option has the shape of a choice, with a unique id. */
  function checkChoiceOption(option, index, seenIds, where) {
    const at = 'option ' + (index + 1);
    if (!isPlainObject(option)) failChoice(where, at + ' is ' + quoted(option) + '; fix: give { id, label, hint?, selected?, disabled? }');
    if (!hasWords(option.id)) failChoice(where, at + ' has id ' + quoted(option.id) + '; fix: give each option an id as text');
    if (seenIds.has(option.id)) failChoice(where, at + ': the id ' + quoted(option.id) + ' is used twice; fix: give each option its own id');
    seenIds.add(option.id);
    if (!hasWords(option.label)) failChoice(where, at + ' (' + quoted(option.id) + ') has label ' + quoted(option.label) + '; fix: give the words a person reads');
    if (option.hint !== undefined && !isText(option.hint)) failChoice(where, at + ' (' + quoted(option.id) + ') has hint ' + quoted(option.hint) + '; fix: give hint as text, or leave it out');
    if (option.selected !== undefined && typeof option.selected !== 'boolean') failChoice(where, at + ' (' + quoted(option.id) + ') has selected ' + quoted(option.selected) + '; fix: true, false, or leave it out');
    if (option.disabled !== undefined && typeof option.disabled !== 'boolean') failChoice(where, at + ' (' + quoted(option.id) + ') has disabled ' + quoted(option.disabled) + '; fix: true, false, or leave it out');
  }

  /** Throw unless the options are a list of well-formed choices with at most one selected. */
  function checkChoiceOptions(options, where) {
    if (!Array.isArray(options)) failChoice(where, 'options is ' + quoted(options) + '; fix: pass a list of { id, label, hint?, selected?, disabled? }');
    const seenIds = new Set();
    options.forEach((option, index) => checkChoiceOption(option, index, seenIds, where));
    const chosen = options.filter((option) => option.selected === true);
    if (chosen.length > 1) failChoice(where, chosen.length + ' options are selected (' + chosen.map((option) => quoted(option.id)).join(', ') + '); fix: a choice row picks one option, so set selected on one only');
    return options;
  }

  /**
   * A choice row checked: handed back as it is, or refused with an error naming the row, the option and the fix.
   * @param {{label: string, options: ChoiceOption[]}} [row]
   * @returns {{label: string, options: ChoiceOption[]}} the checked row
   * @throws when the label or an option is malformed, an id is used twice, or two options are selected
   * @complexity O(options) time and space
   * @example Kit.uiLogic.choiceRowChecked({ label: 'Sort order', options: [{ id: 'name', label: 'Name', selected: true }] })
   */
  const choiceRowChecked = ({ label, options } = { label: '', options: [] }) => {
    if (!hasWords(label)) failChoice('choiceRowChecked', 'label is ' + quoted(label) + '; fix: give the row a name, such as "Sort order"');
    return { label, options: checkChoiceOptions(options, 'choiceRowChecked') };
  };

  /**
   * The id an arrow key, Home or End moves a choice row to: arrows step and wrap, Home and End jump, and disabled
   * choices are passed over. With no choice focused (an id not in the row), a forward arrow starts at the first
   * enabled choice and a backward one at the last.
   * @param {ChoiceOption[]} options
   * @param {string|undefined} id the focused option's id
   * @param {string} key a KeyboardEvent.key
   * @returns {string|null} the id to move to, or null when the key does not move the row or no choice can be made
   * @throws when the options are malformed or the key is not text
   * @complexity O(options) time and space
   * @example Kit.uiLogic.choiceRowMoved(options, 'name', 'ArrowRight') // the next enabled choice
   */
  const choiceRowMoved = (options, id, key) => {
    checkChoiceOptions(options, 'choiceRowMoved');
    if (!isText(key)) failChoice('choiceRowMoved', 'the key is ' + quoted(key) + '; fix: pass KeyboardEvent.key, such as "ArrowRight"');
    const isMoveKey = STEP_KEYS.includes(key) || key === 'Home' || key === 'End';
    if (!isMoveKey || options.length === 0) return null;
    const isDisabled = (index) => options[index].disabled === true;
    const index = options.findIndex((option) => option.id === id);
    const asked = index < 0 && STEP_KEYS.includes(key) ? (FORWARD_KEYS.includes(key) ? 'Home' : 'End') : key;
    const target = Kit.uiLogic.rovingIndex(asked, index, options.length, isDisabled);
    if (target >= 0) return options[target].id;
    return index >= 0 && !isDisabled(index) ? id : null;
  };

  /** Throw a refusal of a text or tone decision. @param {string} where @param {string} message @returns {never} */
  function failText(where, message) {
    throw new Error('Kit.uiLogic.' + where + ': ' + message);
  }

  /**
   * The tag of a heading at a level from 1 (the page title) to 6 (the deepest heading).
   * @param {number} level a whole number from 1 to 6
   * @returns {string} 'h1' through 'h6'
   * @throws when the level is not a whole number from 1 to 6
   * @example headingTagOf(3) // 'h3'
   */
  const headingTagOf = (level) => {
    if (!Number.isInteger(level) || level < 1 || level > 6) failText('headingTagOf', 'level is ' + quoted(level) + '; fix: pass a whole number from 1 to 6 (1 is the page title, 3 a group heading)');
    return 'h' + level;
  };

  /**
   * A semantic tone checked: one of `good`, `warn` or `bad`, or nothing for the component's neutral look.
   * @param {string|undefined} tone
   * @param {string} [component='tone'] the component asking, named in a refusal
   * @returns {string|undefined} the tone, or undefined when none was given
   * @throws when the tone is not one of the three
   * @example toneChecked('warn', 'Chip') // 'warn'
   */
  const toneChecked = (tone, component = 'tone') => {
    if (tone === undefined || tone === null) return undefined;
    if (!TONES.includes(tone)) failText('toneChecked', component + ': tone is ' + quoted(tone) + '; fix: pass one of ' + TONES.join(', ') + ', or leave it out');
    return tone;
  };

  /**
   * How many lines words are cut to, checked: a whole number from 1.
   * @param {number} mostLines
   * @param {string} component the part asking, named in a refusal
   * @returns {number} the same number
   * @throws when it is not a whole number of 1 or more
   * @complexity O(1) time and space
   * @example mostLinesChecked(3, 'Bubble') // 3
   */
  const mostLinesChecked = (mostLines, component) => {
    if (!Number.isInteger(mostLines) || mostLines < 1) failText('mostLinesChecked', component + ': mostLines is ' + quoted(mostLines) + '; fix: give a whole number of lines from 1, or leave it out for the part\'s own');
    return mostLines;
  };

  /** Keys that step one row down or up a menu; a menu runs down, so left and right are not among them. */
  const MENU_STEP_KEYS = Object.freeze({ ArrowDown: 'ArrowDown', ArrowUp: 'ArrowUp', Home: 'Home', End: 'End' });
  /** Keys that close a menu, and the reason handed to its onClose. */
  const MENU_CLOSE_KEYS = Object.freeze({ Escape: 'escape', Tab: 'tab' });
  /**
   * Key cap labels that differ from the key names aria-keyshortcuts expects (the KeyboardEvent.key values); any other
   * label is announced as written.
   */
  const KEY_SHORTCUT_NAMES = /** @type {Readonly<Record<string, string>>} */ (Object.freeze({ Esc: 'Escape', Del: 'Delete' }));

  /**
   * The aria-keyshortcuts text for a control: its explicit shortcut when given, else its key cap's label as the key
   * name a browser reports. Esc is announced as Escape and Del as Delete; any other cap label is announced as written.
   * @param {string|undefined} shortcut the explicit shortcut the caller gave, if any
   * @param {string|undefined} keyLabel the key cap's label, if it has one
   * @returns {string|undefined} the aria-keyshortcuts text, or undefined when there is no shortcut
   * @complexity O(1) time and space
   * @example announcedShortcut(undefined, 'Esc') // 'Escape'
   */
  const announcedShortcut = (shortcut, keyLabel) => {
    if (shortcut) return shortcut;
    if (!keyLabel) return undefined;
    return KEY_SHORTCUT_NAMES[keyLabel] || keyLabel;
  };

  /**
   * What a key does in a menu of rows. Arrows step and wrap over every row, a disabled one too (it is said, so a person
   * learns why it cannot be pressed, as menus do); Home and End jump; a row's own key presses it (a disabled row's only
   * focuses it); Escape and Tab close the menu.
   * @param {string} key a KeyboardEvent.key
   * @param {number} index the focused row, -1 for none
   * @param {Array<{keys?: string, disabled?: boolean}>} rows each row's key (as its key cap shows it) and whether it is disabled
   * @returns {?({focus: number}|{press: number}|{close: 'escape'|'tab'})} null when the key is not the menu's
   * @complexity O(rows) time and space
   * @example menuKeyAction('ArrowDown', 0, [{}, {}]) // { focus: 1 }
   */
  const menuKeyAction = (key, index, rows) => {
    if (MENU_CLOSE_KEYS[key]) return { close: MENU_CLOSE_KEYS[key] };
    if (rows.length === 0) return null;
    if (MENU_STEP_KEYS[key]) {
      // With no row focused, a step down starts at the first row and a step up at the last.
      const asked = index < 0 && (key === 'ArrowDown' || key === 'ArrowUp') ? (key === 'ArrowDown' ? 'Home' : 'End') : key;
      const target = Kit.uiLogic.rovingIndex(asked, index, rows.length);
      return target < 0 ? null : { focus: target };
    }
    const keyed = rows.findIndex((row) => isText(row.keys) && row.keys.toLowerCase() === key.toLowerCase());
    if (keyed < 0) return null;
    return rows[keyed].disabled === true ? { focus: keyed } : { press: keyed };
  };

  /** The sign a breakdown puts before a part below nought: the true minus sign, not a hyphen, as type sets it. */
  const MINUS_SIGN = '\u{2212}';
  /** What a breakdown's total line is called when the caller names it nothing. */
  const BREAKDOWN_TOTAL_LABEL = 'Total';
  /** What breakdownRowsOf reads when it is called with nothing: no terms and no total, so it refuses with the fix. */
  const NO_BREAKDOWN = /** @type {*} */ (Object.freeze({}));

  /** Throw a breakdownRowsOf refusal, naming the call and the fix. @param {string} message @returns {never} */
  function failBreakdown(message) {
    throw new Error('Kit.uiLogic.breakdownRowsOf: ' + message);
  }

  /**
   * One amount as a breakdown line shows it: a number signed or plain, or text exactly as written.
   * @param {number|string} amount
   * @param {boolean} isSigned put + before nought and above, the minus sign below
   * @param {string} where which line it is, for the refusal
   * @returns {string}
   */
  const breakdownAmountShown = (amount, isSigned, where) => {
    if (typeof amount === 'string' && amount.trim() !== '') return amount.trim();
    if (typeof amount !== 'number' || !Number.isFinite(amount)) failBreakdown(where + '.amount is ' + quoted(amount) + '; fix: give a finite number, or text such as "1d8" shown as written');
    if (!isSigned) return amount < 0 ? MINUS_SIGN + Math.abs(amount) : String(amount);
    return (amount < 0 ? MINUS_SIGN : '+') + Math.abs(amount);
  };

  /**
   * One named line of a breakdown, checked and shown.
   * @param {{label: string, amount: number|string}} line
   * @param {boolean} isSigned
   * @param {string} where
   * @returns {{label: string, shown: string}}
   */
  const breakdownLineOf = (line, isSigned, where) => {
    if (!isPlainObject(line)) failBreakdown(where + ' is ' + quoted(line) + '; fix: give { label, amount }');
    if (!hasWords(line.label)) failBreakdown(where + '.label is ' + quoted(line.label) + '; fix: name the part, such as "Dexterity"');
    return { label: line.label.trim(), shown: breakdownAmountShown(line.amount, isSigned, where) };
  };

  /**
   * The lines of a number's breakdown, as D&D Beyond's and Foundry's character sheets show one under a figure: where
   * it starts (a base such as 10, shown plain), each part added to it (signed: +2, the minus sign for -1, +0), and the
   * total. The total is plain unless the caller asks for a sign (a bonus made of bonuses, such as +5 to hit). An
   * amount given as text ("1d8") is shown as written. The parts are not added up here: a total may be capped or
   * rounded by a rule this function does not know.
   * @param {Object} breakdown
   * @param {{label: string, amount: number|string}} [breakdown.base] where the figure starts
   * @param {Array<{label: string, amount: number|string}>} breakdown.terms the parts, in the order they are added
   * @param {{label?: string, amount: number|string, signed?: boolean}} breakdown.total the figure itself; label 'Total' when left out
   * @returns {{lines: Array<{label: string, shown: string}>, total: {label: string, shown: string}}} the base first, then the parts
   * @throws when there is no total, nothing to add up, a part without a name, or an amount that is neither a number nor text
   * @complexity O(terms) time and space
   * @example breakdownRowsOf({ base: { label: 'Base', amount: 10 }, terms: [{ label: 'Dexterity', amount: 2 }], total: { label: 'Armour', amount: 12 } })
   * // { lines: [{ label: 'Base', shown: '10' }, { label: 'Dexterity', shown: '+2' }], total: { label: 'Armour', shown: '12' } }
   */
  const breakdownRowsOf = ({ base, terms, total } = NO_BREAKDOWN) => {
    if (!Array.isArray(terms)) failBreakdown('terms is ' + quoted(terms) + '; fix: give a list of { label, amount }, empty when the figure is its base alone');
    if (!isPlainObject(total)) failBreakdown('total is ' + quoted(total) + '; fix: give { label, amount }, the figure the parts make');
    if (base === undefined && terms.length === 0) failBreakdown('there is nothing to add up: no base and no terms; fix: give the base, the parts, or both');
    const baseLines = base === undefined ? [] : [breakdownLineOf(base, false, 'base')];
    const partLines = terms.map((term, index) => breakdownLineOf(term, true, 'terms[' + index + ']'));
    const totalLabel = total.label === undefined ? BREAKDOWN_TOTAL_LABEL : total.label;
    return { lines: [...baseLines, ...partLines], total: breakdownLineOf({ label: totalLabel, amount: total.amount }, total.signed === true, 'total') };
  };

  Object.assign(Kit.uiLogic, { iconPathOf, choiceRowChecked, choiceRowMoved, headingTagOf, toneChecked, mostLinesChecked, announcedShortcut, menuKeyAction, breakdownRowsOf });
})();
