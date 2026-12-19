/**
 * Kit ui pick logic: the pure rules of the step rail and the reading list, two parts a person moves through
 * choices with: a fixed order of steps, and a long list of rows read one at a time.
 *
 * Owns:  `Kit.uiLogic` members for the step rail (stepRailChecked, stepRailPlace, stepRailSaid,
 *        stepRailNeighbours, STEP_RAIL_WORDS) and for the reading list (readingListChecked, readingListShown,
 *        readingListLimited, READING_LIST_WORDS, READING_LIST_SEARCH_FROM), and laying a page's own words over
 *        either part's defaults (pickWords).
 * Does not own: any element or event (kit/ui/step-rail.js and kit/ui/reading-list.js draw the parts and apply
 *        these answers), what a step or a row means (the page's), or the search itself (Kit.uiLogic.searchRows).
 *
 * Pure: runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core ui/logic
 */
(() => {
  /**
   * @typedef {Object} RailStep one step of a StepRail
   * @property {string} id unique in the rail: it is what onChoose receives
   * @property {string} label the step's name ("Seeds")
   * @property {string} [answer] one line saying what was chosen at this step ("Fern and moss")
   * @property {boolean} [done] whether the step is answered
   * @property {boolean} [disabled] whether the step cannot be opened yet
   * @property {string} [why] why a disabled step cannot be opened: needed whenever `disabled` is true
   */

  /**
   * @typedef {Object} ReadingRow one row of a ReadingList
   * @property {string} id unique in the list: it is what onSelect receives
   * @property {string} label the row's name
   * @property {string} [line] one quiet line under the name (a summary, a cost)
   * @property {string} [keywords] more words a search finds the row by, never drawn
   * @property {boolean} [disabled] whether it cannot be chosen now
   * @property {string} [why] why a disabled row cannot be chosen: needed whenever `disabled` is true
   */

  /**
   * Every word the step rail adds of its own. `place` is the one line the rail becomes on a narrow screen;
   * `{at}`, `{count}` and `{label}` are filled in.
   */
  const STEP_RAIL_WORDS = Object.freeze({
    place: '{at} of {count}: {label}',
    done: 'Done',
    notDone: 'Not done yet',
    unavailable: 'Unavailable',
  });

  /**
   * Every word the reading list adds of its own. `{query}`, `{count}` and `{most}` are filled in.
   */
  const READING_LIST_WORDS = Object.freeze({
    search: 'Search',
    noMatch: 'Nothing matches "{query}".',
    chosen: '{count} of {most} chosen',
    full: 'Already {most} chosen',
    nothingRead: 'Choose a row to read about it here.',
    empty: 'Nothing to choose from yet.',
  });

  /**
   * More rows than this and the reading list offers a search field: twelve rows fit a desk screen at once, so a
   * person can scan them; beyond that, typing a few letters is faster than scrolling.
   */
  const READING_LIST_SEARCH_FROM = 12;
  /** The row fields a search reads, in order. */
  const SEARCHED_FIELDS = Object.freeze(['label', 'line', 'keywords']);

  /** A value as a message quotes it: text and lists as JSON would write them, anything else as it prints. */
  const quoted = (value) => (typeof value === 'string' || Array.isArray(value) ? JSON.stringify(value) : String(value));
  const isText = (value) => typeof value === 'string';
  const hasWords = (value) => isText(value) && value.trim().length > 0;
  const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

  /** Throw a refusal naming the call and the fix. @param {string} where @param {string} message @returns {never} */
  function fail(where, message) {
    throw new Error('Kit.uiLogic.' + where + ': ' + message);
  }

  /**
   * A page's own words laid over a part's defaults. Each given word must be text with words in it; a word the part
   * does not use is refused, so a misspelt key is caught at once rather than silently ignored.
   * @param {Readonly<Record<string, string>>} defaults the part's words (STEP_RAIL_WORDS, READING_LIST_WORDS)
   * @param {Record<string, string>} [given] the page's replacements for some of them
   * @param {string} [where='pickWords'] the call to name in a refusal
   * @returns {Record<string, string>} every word the part uses
   * @throws when a given word is unknown or is not text with words in it
   * @complexity O(words) time and space
   * @example pickWords(STEP_RAIL_WORDS, { done: 'Fait' }).done // 'Fait'
   */
  const pickWords = (defaults, given, where = 'pickWords') => {
    if (given === undefined || given === null) return { ...defaults };
    if (!isPlainObject(given)) fail(where, 'words is ' + quoted(given) + '; fix: give an object of word -> text, or leave it out');
    Object.entries(given).forEach(([key, text]) => {
      if (!Object.keys(defaults).includes(key)) fail(where, 'there is no word ' + quoted(key) + '; fix: give one of ' + Object.keys(defaults).join(', '));
      if (!hasWords(text)) fail(where, 'word ' + quoted(key) + ' is ' + quoted(text) + '; fix: give the text a person reads');
    });
    return { ...defaults, ...given };
  };

  /** Fills `{name}` holes in a template from a table of values. */
  const filled = (template, values) => template.replace(/\{(\w+)\}/g, (hole, name) => (name in values ? String(values[name]) : hole));

  /**
   * Throws unless one row of a rail or a list has an id, a label, optional text fields and a reason when disabled.
   * @param {string} where the call to name
   * @param {string} kind 'step' or 'row', for the message
   * @param {Object} row
   * @param {number} index its place, from 0
   * @param {Set<string>} seenIds ids met so far, to refuse one used twice
   * @param {string[]} textFields optional fields that must be text when given
   * @param {string} fix the shape to name in a refusal
   */
  function checkRow(where, kind, row, index, seenIds, textFields, fix) {
    const at = kind + ' ' + (index + 1);
    if (!isPlainObject(row)) fail(where, at + ' is ' + quoted(row) + '; fix: give ' + fix);
    if (!hasWords(row.id)) fail(where, at + ' has id ' + quoted(row.id) + '; fix: give each ' + kind + ' an id as text');
    if (seenIds.has(row.id)) fail(where, at + ': the id ' + quoted(row.id) + ' is used twice; fix: give each ' + kind + ' its own id');
    seenIds.add(row.id);
    const named = at + ' (' + quoted(row.id) + ')';
    if (!hasWords(row.label)) fail(where, named + ' has label ' + quoted(row.label) + '; fix: give the words a person reads');
    textFields.forEach((field) => {
      if (row[field] !== undefined && !isText(row[field])) fail(where, named + ' has ' + field + ' ' + quoted(row[field]) + '; fix: give ' + field + ' as text, or leave it out');
    });
    ['done', 'disabled'].forEach((flag) => {
      if (row[flag] !== undefined && typeof row[flag] !== 'boolean') fail(where, named + ' has ' + flag + ' ' + quoted(row[flag]) + '; fix: true, false, or leave it out');
    });
    if (row.disabled === true && !hasWords(row.why)) fail(where, named + ' is disabled and does not say why; fix: give why, the words that say what it waits for');
  }

  /**
   * Checks a step rail: a name, one or more steps, and the open step.
   * @param {{label: string, steps: RailStep[], current: string}} rail
   * @returns {{label: string, steps: RailStep[], current: string}} the same values, checked
   * @throws naming the step and the fix: no name, no steps, an id used twice, a step with no label, a disabled step
   *   that does not say why, an open step that is not in the rail or cannot be opened
   * @complexity O(steps) time and space
   * @example stepRailChecked({ label: 'Garden', steps: [{ id: 'bed', label: 'Bed' }], current: 'bed' })
   */
  const stepRailChecked = ({ label, steps, current } = /** @type {any} */ ({})) => {
    const where = 'stepRailChecked';
    if (!hasWords(label)) fail(where, 'label is ' + quoted(label) + '; fix: name the rail, as a screen reader says it ("Steps of the garden")');
    if (!Array.isArray(steps) || steps.length === 0) fail(where, 'steps is ' + quoted(steps) + '; fix: give a list of one or more { id, label, answer?, done?, disabled?, why? }');
    const seenIds = new Set();
    steps.forEach((step, index) => checkRow(where, 'step', step, index, seenIds, ['answer', 'why'], '{ id, label, answer?, done?, disabled?, why? }'));
    const open = steps.find((step) => step.id === current);
    if (!open) fail(where, 'current is ' + quoted(current) + ', which is not a step; fix: give the id of one of ' + steps.map((step) => step.id).join(', '));
    if (open.disabled === true) fail(where, 'current is ' + quoted(current) + ', which is disabled; fix: open a step that can be opened');
    return { label, steps, current };
  };

  /**
   * Where the open step stands, and the one line a narrow rail shows in place of the whole list.
   * @param {RailStep[]} steps checked steps
   * @param {string} current the open step's id
   * @param {Record<string, string>} [words] laid over STEP_RAIL_WORDS
   * @returns {{at: number, count: number, line: string}} `at` counts from 1
   * @complexity O(steps) time
   * @example stepRailPlace(steps, 'seeds').line // '3 of 5: Seeds'
   */
  const stepRailPlace = (steps, current, words) => {
    const said = pickWords(STEP_RAIL_WORDS, words, 'stepRailPlace');
    const index = steps.findIndex((step) => step.id === current);
    const at = index + 1;
    return { at, count: steps.length, line: filled(said.place, { at, count: steps.length, label: index >= 0 ? steps[index].label : '' }) };
  };

  /**
   * What a screen reader says of a step after its name: whether it is done and what was chosen, or why it cannot
   * be opened yet. The rail draws the same words, so nothing is said that is not shown.
   * @param {RailStep} step a checked step
   * @param {Record<string, string>} [words] laid over STEP_RAIL_WORDS
   * @returns {string} e.g. 'Done: Fern and moss', 'Not done yet', 'Unavailable: Choose a bed first'
   * @complexity O(1)
   */
  const stepRailSaid = (step, words) => {
    const said = pickWords(STEP_RAIL_WORDS, words, 'stepRailSaid');
    if (step.disabled === true) return said.unavailable + ': ' + step.why;
    const state = step.done === true ? said.done : said.notDone;
    return hasWords(step.answer) ? state + ': ' + step.answer : state;
  };

  /**
   * The steps Back and Next go to from the open one: the nearest before and after it that can be opened.
   * @param {RailStep[]} steps checked steps
   * @param {string} current the open step's id
   * @returns {{back: ?string, next: ?string}} null where there is none
   * @complexity O(steps) time
   */
  const stepRailNeighbours = (steps, current) => {
    const index = steps.findIndex((step) => step.id === current);
    const isOpenable = (step) => step.disabled !== true;
    const before = steps.slice(0, Math.max(index, 0)).filter(isOpenable);
    const after = steps.slice(index + 1).filter(isOpenable);
    return { back: before.length ? before[before.length - 1].id : null, next: after.length ? after[0].id : null };
  };

  /**
   * Checks a reading list: a name, its rows, the selection and how many may be chosen.
   * @param {{label: string, rows: ReadingRow[], selected?: ?string|string[], multiple?: boolean, most?: number}} list
   * @returns {{label: string, rows: ReadingRow[], selected: ?string|string[], multiple: boolean, most: ?number}}
   *   the selection is an id or null for one choice, a list of ids when `multiple`
   * @throws naming the row and the fix: no name, rows that are not a list, an id used twice, a row with no label,
   *   a disabled row that does not say why, a selection naming no row, a `most` that is not a whole number from 1,
   *   or a selection longer than `most`
   * @complexity O(rows + selected) time and space
   */
  const readingListChecked = ({ label, rows, selected, multiple = false, most } = /** @type {any} */ ({})) => {
    const where = 'readingListChecked';
    if (!hasWords(label)) fail(where, 'label is ' + quoted(label) + '; fix: name the list, as a screen reader says it ("Seeds")');
    if (!Array.isArray(rows)) fail(where, 'rows is ' + quoted(rows) + '; fix: give a list of { id, label, line?, keywords?, disabled?, why? }');
    const seenIds = new Set();
    rows.forEach((row, index) => checkRow(where, 'row', row, index, seenIds, ['line', 'keywords', 'why'], '{ id, label, line?, keywords?, disabled?, why? }'));
    if (most !== undefined && (!Number.isInteger(most) || most < 1)) fail(where, 'most is ' + quoted(most) + '; fix: a whole number from 1, or leave it out');
    if (most !== undefined && !multiple) fail(where, 'most is given but multiple is not; fix: give multiple: true, or leave most out');
    const chosen = multiple ? (Array.isArray(selected) ? selected : selected === undefined || selected === null ? [] : null) : selected === undefined ? null : selected;
    if (multiple && chosen === null) fail(where, 'selected is ' + quoted(selected) + ' but multiple is true; fix: give a list of row ids');
    if (!multiple && Array.isArray(chosen)) fail(where, 'selected is a list but multiple is not true; fix: give one row id, or multiple: true');
    const ids = /** @type {string[]} */ (multiple ? chosen : chosen === null ? [] : [chosen]);
    ids.forEach((id) => {
      if (!seenIds.has(id)) fail(where, 'selected names ' + quoted(id) + ', which is not a row; fix: give ids of rows in the list');
    });
    if (most !== undefined && ids.length > most) fail(where, ids.length + ' rows are selected and most is ' + most + '; fix: select at most ' + most);
    return { label, rows, selected: chosen, multiple, most: most === undefined ? null : most };
  };

  /**
   * The rows a reading list shows for what was typed, and whether it offers a search at all.
   * @param {ReadingRow[]} rows checked rows
   * @param {string} query what the person typed
   * @param {{searchFrom?: number}} [options] more rows than `searchFrom` (READING_LIST_SEARCH_FROM by default) offer a search
   * @returns {{rows: ReadingRow[], isSearchShown: boolean, isFiltered: boolean}} with no search shown, every row
   * @complexity O(rows x words x text length) time, O(rows) space (Kit.uiLogic.searchRows)
   */
  const readingListShown = (rows, query, { searchFrom = READING_LIST_SEARCH_FROM } = {}) => {
    const isSearchShown = rows.length > searchFrom;
    if (!isSearchShown) return { rows, isSearchShown, isFiltered: false };
    const found = Kit.uiLogic.searchRows(rows, query, SEARCHED_FIELDS);
    return { rows: found, isSearchShown, isFiltered: found.length !== rows.length };
  };

  /**
   * The rows as drawn when no more may be chosen: every row not chosen is disabled and says why. Below the most, or
   * with no most, the rows are handed back as they were.
   * @param {ReadingRow[]} rows checked rows
   * @param {string[]} selected the chosen ids
   * @param {?number} most how many may be chosen
   * @param {Record<string, string>} [words] laid over READING_LIST_WORDS
   * @returns {ReadingRow[]} new rows where one changed; the same objects otherwise
   * @complexity O(rows x selected) time, O(rows) space
   */
  const readingListLimited = (rows, selected, most, words) => {
    if (most === null || most === undefined || selected.length < most) return rows;
    const said = pickWords(READING_LIST_WORDS, words, 'readingListLimited');
    const why = filled(said.full, { most });
    return rows.map((row) => (selected.includes(row.id) || row.disabled === true ? row : { ...row, disabled: true, why }));
  };

  Object.assign(Kit.uiLogic, {
    STEP_RAIL_WORDS,
    READING_LIST_WORDS,
    READING_LIST_SEARCH_FROM,
    pickWords,
    stepRailChecked,
    stepRailPlace,
    stepRailSaid,
    stepRailNeighbours,
    readingListChecked,
    readingListShown,
    readingListLimited,
  });
})();
