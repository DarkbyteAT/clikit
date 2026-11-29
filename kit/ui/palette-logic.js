/**
 * Kit ui palette logic: the sums a palette of rows needs, with no browser.
 *
 * Owns:  `Kit.uiLogic` members for a palette: the shapes of its rows and groups (PaletteRow, PaletteGroup), the
 *        check that refuses a malformed palette with an error naming the group, the row and the fix
 *        (paletteChecked), where an arrow key, Home or End moves the choice (paletteMoved), and finding a row with
 *        its group (paletteRowOf).
 * Does not own: any element or event (kit/ui/tile-palette.js draws the palette and applies these answers), what
 *        the rows mean (the caller's: kinds of ground, tools, viewers, anything chosen one at a time), or roving
 *        focus itself (Kit.uiLogic.rovingIndex in ui/logic.js, which paletteMoved asks).
 *
 * Pure: runs in node and is unit-tested by tools/test-palette.js.
 *
 * @layer models
 * @needs core ui/logic
 */
(() => {
  /**
   * @typedef {Object} PaletteSwatch   the little picture beside a row's label
   * @property {string} [fill]    what the swatch is filled with: a token name ("--board-floor") or a plain colour ("#8a7a64",
   *                               "teal", "rgb(138, 122, 100)"), the forms Kit.uiLogic.plainColourOf takes; nothing else
   * @property {string} [glyph]   one or two characters drawn on it, so a kind is never told by colour alone
   */
  /**
   * @typedef {Object} PaletteRow   one thing a person may choose
   * @property {string} id               unique in the whole palette: it is what the palette hands back
   * @property {string} label            what the row says
   * @property {PaletteSwatch} [swatch]
   * @property {string} [hint]           a short line under the label
   * @property {boolean} [isDisabled]    it cannot be chosen now
   * @property {string} [why]            why it cannot, in words; needed when isDisabled is true
   */
  /**
   * @typedef {Object} PaletteGroup   rows that belong together, shown under one heading
   * @property {string} id       unique among the groups
   * @property {string} label    the heading
   * @property {PaletteRow[]} rows
   */

  /** Keys that step one row on, or one row back. Home and End are asked by name. */
  const STEP_KEYS = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'];
  const FORWARD_KEYS = ['ArrowDown', 'ArrowRight'];
  const END_KEYS = ['Home', 'End'];

  /** A value as a message quotes it: text in quotes, anything else as it prints. */
  const quoted = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value));
  const isText = (value) => typeof value === 'string';
  const hasWords = (value) => isText(value) && value.trim().length > 0;
  const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

  /** @param {string} message @returns {never} */
  function fail(message) {
    throw new Error('Kit.uiLogic.paletteChecked: ' + message);
  }

  /** How a message names a group: by its id when it has one, else by its place (1 is the first). */
  const groupName = (group, index) => (isPlainObject(group) && hasWords(group.id) ? 'group ' + quoted(group.id) : 'group ' + (index + 1));
  /** How a message names a row: its place in its group, and its id when it has one. */
  const rowName = (row, index) => 'row ' + (index + 1) + (isPlainObject(row) && hasWords(row.id) ? ' (' + quoted(row.id) + ')' : '');

  /** Throw unless one group has the shape of a group (its rows are checked apart). */
  function checkGroupShape(group, index) {
    const where = groupName(group, index);
    if (!isPlainObject(group)) fail(where + ' is ' + quoted(group) + '; fix: give { id, label, rows: [...] }');
    if (!hasWords(group.id)) fail(where + ' has id ' + quoted(group.id) + '; fix: give each group an id as text');
    if (!hasWords(group.label)) fail(where + ' has no label; fix: give it a heading, such as "Ground"');
    if (!Array.isArray(group.rows)) fail(where + ' has rows ' + quoted(group.rows) + '; fix: give rows as a list, empty for none');
  }

  /** Throw unless an optional field is text. */
  function checkOptionalText(row, field, where) {
    if (row[field] !== undefined && !isText(row[field])) fail(where + ' has ' + field + ' ' + quoted(row[field]) + '; fix: give ' + field + ' as text, or leave it out');
  }

  /** Throw unless one row has the shape of a row. */
  function checkRowShape(row, where) {
    if (!isPlainObject(row)) fail(where + ' is ' + quoted(row) + '; fix: give { id, label, swatch?, hint?, isDisabled?, why? }');
    if (!hasWords(row.id)) fail(where + ' has id ' + quoted(row.id) + '; fix: give each row an id as text');
    if (!hasWords(row.label)) fail(where + ' has no label; fix: give it the words a person reads, such as "Floor"');
    const swatch = row.swatch;
    // A fill is held to the plain forms, so set as the swatch's one property it cannot carry a declaration or an address.
    const isFill = (fill) => fill === undefined || Kit.uiLogic.plainColourOf(fill) !== null;
    const isSwatch = swatch === undefined || (isPlainObject(swatch) && isFill(swatch.fill) && (swatch.glyph === undefined || isText(swatch.glyph)));
    if (!isSwatch) fail(where + ' has swatch ' + JSON.stringify(swatch) + '; fix: give { fill?: a token name such as "--board-floor" or a colour such as "#8a7a64", "teal" or rgb() of numbers, glyph?: one or two characters }, or leave it out');
    checkOptionalText(row, 'hint', where);
    checkOptionalText(row, 'why', where);
    if (row.isDisabled !== undefined && typeof row.isDisabled !== 'boolean') fail(where + ' has isDisabled ' + quoted(row.isDisabled) + '; fix: true, false, or leave it out');
    if (row.isDisabled === true && !hasWords(row.why)) fail(where + ' is disabled and does not say why; fix: give why, in words a person reads ("Needs the key")');
  }

  /**
   * The groups of a palette, checked: handed back as they are, or refused with an error that names the group, the
   * row and the fix. Row ids are unique across the whole palette, since an id is what the palette hands back.
   * @param {PaletteGroup[]} groups
   * @returns {PaletteGroup[]} the same list
   * @throws when the list, a group or a row is malformed, or an id is used twice
   * @complexity O(rows) time and space
   * @example Kit.uiLogic.paletteChecked([{ id: 'ground', label: 'Ground', rows: [{ id: 'floor', label: 'Floor' }] }])
   */
  const paletteChecked = (groups) => {
    if (!Array.isArray(groups)) fail('the groups are ' + quoted(groups) + '; fix: pass a list of { id, label, rows }');
    const groupOfId = new Map();
    const groupOfRowId = new Map();
    groups.forEach((group, groupIndex) => {
      checkGroupShape(group, groupIndex);
      const where = groupName(group, groupIndex);
      if (groupOfId.has(group.id)) fail('group ' + (groupIndex + 1) + ': the id ' + quoted(group.id) + ' is used twice; fix: give each group its own id');
      groupOfId.set(group.id, group);
      group.rows.forEach((row, rowIndex) => {
        const rowWhere = where + ', ' + rowName(row, rowIndex);
        checkRowShape(row, rowWhere);
        if (groupOfRowId.has(row.id)) fail(rowWhere + ': the id ' + quoted(row.id) + ' is used twice (also in group ' + quoted(groupOfRowId.get(row.id)) + '); fix: give each row its own id across the whole palette');
        groupOfRowId.set(row.id, group.id);
      });
    });
    return groups;
  };

  /** Every row of the palette in the order a person meets them: group by group, row by row. */
  const rowsInOrder = (groups) => groups.flatMap((group) => group.rows);

  /**
   * The id an arrow key, Home or End moves the choice to: arrows step across groups in order and wrap round the
   * ends, Home and End go to the first and last rows, and disabled rows are passed over. With no row chosen yet
   * (or an id not in the palette), a forward arrow goes to the first row and a backward one to the last.
   * @param {PaletteGroup[]} groups
   * @param {string|null|undefined} id   the row the choice is on now
   * @param {string} key                 a KeyboardEvent.key
   * @returns {string|null} the id to move to (the same id when it is the only row that can be chosen); null when the
   *   key is not one that moves, or no row can be chosen
   * @throws when the palette is malformed (see paletteChecked) or the key is not text
   * @complexity O(rows) time and space
   * @example Kit.uiLogic.paletteMoved(groups, 'floor', 'ArrowDown') // the next row that is not disabled
   */
  const paletteMoved = (groups, id, key) => {
    paletteChecked(groups);
    if (!isText(key)) throw new Error('Kit.uiLogic.paletteMoved: the key is ' + quoted(key) + '; fix: pass KeyboardEvent.key, such as "ArrowDown"');
    const isMoveKey = STEP_KEYS.includes(key) || END_KEYS.includes(key);
    const rows = rowsInOrder(groups);
    if (!isMoveKey || rows.length === 0) return null;
    const isDisabled = (index) => rows[index].isDisabled === true;
    const index = rows.findIndex((row) => row.id === id);
    // From nowhere, an arrow starts from the end it points away from: forward finds the first row, back the last.
    const fromNowhere = FORWARD_KEYS.includes(key) ? 'Home' : 'End';
    const asked = index < 0 && STEP_KEYS.includes(key) ? fromNowhere : key;
    const target = Kit.uiLogic.rovingIndex(asked, index, rows.length, isDisabled);
    if (target >= 0) return rows[target].id;
    // rovingIndex finds no other row to step to: the row the choice is on is the only one left.
    return index >= 0 && !isDisabled(index) ? id : null;
  };

  /**
   * A row of the palette with the group it is in.
   * @param {PaletteGroup[]} groups
   * @param {string} id
   * @returns {{row: PaletteRow, group: PaletteGroup}|null} null when no row has that id
   * @throws when the palette is malformed (see paletteChecked)
   * @complexity O(rows) time, O(1) space
   * @example Kit.uiLogic.paletteRowOf(groups, 'door') // { row: { id: 'door', label: 'Door' }, group: { id: 'things', ... } }
   */
  const paletteRowOf = (groups, id) => {
    paletteChecked(groups);
    const group = groups.find((candidate) => candidate.rows.some((row) => row.id === id));
    return group ? { row: group.rows.find((row) => row.id === id), group } : null;
  };

  Object.assign(Kit.uiLogic, { paletteChecked, paletteMoved, paletteRowOf });
})();
