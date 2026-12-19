/**
 * Kit ui window logic: the pure decisions behind the kit's windows, a floating window and a phone's bottom panel.
 *
 * Owns:  `Kit.uiLogic` members for windows: how far a window may move each way inside its area (windowRoomOf), where a
 *        move or a drag leaves it (windowMoved), how far an arrow key moves it (windowNudgeOf, WINDOW_NUDGE_PX), where
 *        Tab goes at either end of the controls inside it (focusWrapped), and a bottom panel's tabs checked
 *        (bottomSheetChecked, BOTTOM_SHEET_MOST_TABS, TAB_MARK_MOST_CHARACTERS, TAB_WORD_MARK_MOST_CHARACTERS), a
 *        tab's mark classified (bottomSheetMarkOf), the tab it shows (bottomSheetTabOf) and what its handle asks for
 *        (bottomSheetToggled).
 * Does not own: any element, event or measurement (ui/window.js and ui/bottom-sheet.js measure boxes and apply these
 *        answers), or where a window stands at first (the page's layout puts it; a move is an offset from there).
 *
 * Pure: runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core ui/logic ui/parts-logic
 */
(() => {
  /**
   * @typedef {Object} WindowOffset how far a window stands from its home, in CSS pixels
   * @property {number} dx to the right
   * @property {number} dy down
   */
  /**
   * @typedef {Object} WindowRoom how far a window may move each way before it leaves its area, in CSS pixels; negative
   *   when it is already past that edge
   * @property {number} left
   * @property {number} right
   * @property {number} up
   * @property {number} down measured to the window's bar, so its body may go below the area but its bar never does
   */
  /**
   * @typedef {Object} SheetTab one tab of a BottomSheet
   * @property {string} id unique in the panel: what onOpen receives
   * @property {string} [label] one or two words under its icon, or the visible words when it has no icon; may be left
   *   out when the tab has an icon and an accessible `name`
   * @property {string} [name] its accessible name, separate from `mark` when the spoken name should differ from the
   *   visible label and mark; needed when the tab has no visible `label`
   * @property {*} [icon] its drawing (a Kit.ui.Icon)
   * @property {*} [content] what the panel shows while this tab is chosen
   * @property {boolean} [selected] the tab the panel shows when it is open; the first when none is
   * @property {string|number} [mark] a count drawn in a badge (a number, or count text of at most
   *   TAB_MARK_MOST_CHARACTERS such as "99+") or a word drawn as a dot (at most TAB_WORD_MARK_MOST_CHARACTERS such as
   *   "needs answer"); its text is said with the tab's name unless `name` is given
   * @property {'good'|'warn'|'bad'} [markTone] the mark's colour
   */
  /**
   * @typedef {Object} SheetMark a tab's mark as the panel draws and says it
   * @property {'count'|'word'} kind 'count' draws its text in a badge; 'word' draws a dot and its text is spoken
   * @property {string} text the count's drawn text ("99+" past 99), or the word
   */

  /** How far one press of an arrow key moves a window, CSS pixels: about a line of text, so a few presses clear a token. */
  const WINDOW_NUDGE_PX = 16;
  /** The most tabs along a phone's bottom panel: the platform conventions stop at five, past which a tab's words are cut. */
  const BOTTOM_SHEET_MOST_TABS = 5;
  /** The longest count mark drawn as text on a tab, in characters: room for "99+" on the corner of an icon. */
  const TAB_MARK_MOST_CHARACTERS = 3;
  /** The longest word mark on a tab, in characters: room for a short phrase such as "needs answer", and no sentence. */
  const TAB_WORD_MARK_MOST_CHARACTERS = 12;
  /** The largest count drawn as digits; a larger number reads "99+" in the badge. */
  const TAB_COUNT_MOST = 99;
  /** The badge text of a count past TAB_COUNT_MOST. */
  const TAB_COUNT_MOST_TEXT = TAB_COUNT_MOST + '+';
  /** A count written as text: digits and an optional plus, such as "3" or "99+". */
  const COUNT_MARK_SHAPE = /^\d+\+?$/;
  /** What each arrow key moves a window by, as a fraction of a nudge. */
  const NUDGE_DIRECTIONS = Object.freeze({
    ArrowLeft: { dx: -1, dy: 0 },
    ArrowRight: { dx: 1, dy: 0 },
    ArrowUp: { dx: 0, dy: -1 },
    ArrowDown: { dx: 0, dy: 1 },
  });

  /** A value as a message quotes it: text in quotes, anything else as it prints. */
  const quoted = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value));
  const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
  const hasWords = (value) => typeof value === 'string' && value.trim().length > 0;
  const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

  /** Throw a refusal naming the call and the fix. @param {string} where @param {string} message @returns {never} */
  function fail(where, message) {
    throw new Error('Kit.uiLogic.' + where + ': ' + message);
  }

  /**
   * Throw unless every named field of a value is a finite number.
   * @param {string} where the call, named in a refusal
   * @param {string} name the argument, named in a refusal
   * @param {*} value
   * @param {string[]} fields
   */
  function checkNumbers(where, name, value, fields) {
    const isWhole = isPlainObject(value) && fields.every((field) => isNumber(value[field]));
    if (!isWhole) fail(where, name + ' is ' + quoted(JSON.stringify(value)) + '; fix: give { ' + fields.join(', ') + ' } as numbers of CSS pixels');
  }

  /**
   * How far a window may move each way before it leaves its area. Its bar must stay inside at the bottom, so a window
   * can be pulled low and still be taken by its bar.
   * @param {{left: number, top: number, right: number, bottom: number}} windowBox the window's box, as getBoundingClientRect gives it
   * @param {{left: number, top: number, right: number, bottom: number}} areaBox the box it must stay inside
   * @param {number} barHeight the height of its bar, CSS pixels
   * @returns {WindowRoom}
   * @throws when a box is not numbers or the bar's height is negative
   * @complexity O(1) time and space
   * @example windowRoomOf({ left: 100, top: 50, right: 400, bottom: 450 }, { left: 0, top: 0, right: 800, bottom: 600 }, 44) // { left: 100, right: 400, up: 50, down: 506 }
   */
  const windowRoomOf = (windowBox, areaBox, barHeight) => {
    const sides = ['left', 'top', 'right', 'bottom'];
    checkNumbers('windowRoomOf', 'windowBox', windowBox, sides);
    checkNumbers('windowRoomOf', 'areaBox', areaBox, sides);
    if (!isNumber(barHeight) || barHeight < 0) fail('windowRoomOf', 'barHeight is ' + quoted(barHeight) + '; fix: give the height of the window\'s bar in CSS pixels, 0 or more');
    return {
      left: windowBox.left - areaBox.left,
      right: areaBox.right - windowBox.right,
      up: windowBox.top - areaBox.top,
      down: areaBox.bottom - windowBox.top - barHeight,
    };
  };

  /**
   * One way of a move, kept inside its room. Where both ends cannot hold (a window wider than its area), the start
   * end wins, so the left edge and the bar, where the title and the close button are, stay in sight.
   * @param {number} moved the move asked for along this way, CSS pixels
   * @param {number} towardStart the room toward the left or the top
   * @param {number} towardEnd the room toward the right or the bottom
   * @returns {number} the move kept
   */
  const keptAlong = (moved, towardStart, towardEnd) => Math.max(-towardStart, Math.min(towardEnd, moved));

  /**
   * Where a window stands after a move from `start`, kept inside its room. A move of nothing brings back a window
   * that is already past an edge (after its area shrank).
   * @param {WindowOffset} start where it stood when the move began
   * @param {WindowOffset} moved how far the move asks, CSS pixels
   * @param {WindowRoom} room measured when the move began
   * @returns {WindowOffset}
   * @throws when an offset or the room is not numbers
   * @complexity O(1) time and space
   * @example windowMoved({ dx: 0, dy: 0 }, { dx: 900, dy: 0 }, { left: 100, right: 400, up: 50, down: 506 }) // { dx: 400, dy: 0 }
   */
  const windowMoved = (start, moved, room) => {
    checkNumbers('windowMoved', 'start', start, ['dx', 'dy']);
    checkNumbers('windowMoved', 'moved', moved, ['dx', 'dy']);
    checkNumbers('windowMoved', 'room', room, ['left', 'right', 'up', 'down']);
    return {
      dx: start.dx + keptAlong(moved.dx, room.left, room.right),
      dy: start.dy + keptAlong(moved.dy, room.up, room.down),
    };
  };

  /**
   * How far an arrow key moves a window.
   * @param {string} key a KeyboardEvent.key
   * @returns {?WindowOffset} null for any key that is not an arrow
   * @complexity O(1) time and space
   * @example windowNudgeOf('ArrowLeft') // { dx: -16, dy: 0 }
   */
  const windowNudgeOf = (key) => {
    const direction = NUDGE_DIRECTIONS[key];
    if (!direction) return null;
    return { dx: direction.dx * WINDOW_NUDGE_PX, dy: direction.dy * WINDOW_NUDGE_PX };
  };

  /**
   * Where Tab takes the focus inside a window, which keeps it while it is open: past the last control back to the
   * first, and with Shift past the first to the last. Between them the browser's own order is kept.
   * @param {number} index the focused control among the window's controls; -1 when the window itself has the focus
   * @param {number} count how many controls the window holds
   * @param {boolean} backwards whether Shift is held
   * @returns {number} the control to focus, or -1 to let the browser move the focus
   * @complexity O(1) time and space
   * @example focusWrapped(3, 4, false) // 0
   */
  const focusWrapped = (index, count, backwards) => {
    if (count < 1) return -1;
    const last = count - 1;
    if (index < 0) return backwards ? last : 0;
    if (!backwards && index === last) return 0;
    if (backwards && index === 0) return last;
    return -1;
  };

  /** Throw unless one tab has the shape of a SheetTab, with an id not seen before. */
  function checkSheetTab(tab, index, seenIds) {
    const at = 'tab ' + (index + 1);
    if (!isPlainObject(tab)) fail('bottomSheetChecked', at + ' is ' + quoted(tab) + '; fix: give { id, label?, name?, icon?, content?, selected?, mark?, markTone? }');
    if (!hasWords(tab.id)) fail('bottomSheetChecked', at + ' has id ' + quoted(tab.id) + '; fix: give each tab an id as text');
    if (seenIds.has(tab.id)) fail('bottomSheetChecked', at + ': the id ' + quoted(tab.id) + ' is used twice; fix: give each tab its own id');
    seenIds.add(tab.id);
    const hasLabel = hasWords(tab.label);
    const hasIcon = tab.icon !== undefined && tab.icon !== null;
    if (tab.label !== undefined && tab.label !== null && !hasLabel) fail('bottomSheetChecked', at + ' (' + quoted(tab.id) + ') has label ' + quoted(tab.label) + '; fix: give the one or two words under its icon, or leave it out when the tab has an icon and a name');
    if (!hasLabel && !hasIcon) fail('bottomSheetChecked', at + ' (' + quoted(tab.id) + ') has neither a label nor an icon; fix: give the words under its icon, or an icon with a name for a screen reader');
    if (tab.name !== undefined && tab.name !== null && !hasWords(tab.name)) fail('bottomSheetChecked', at + ' (' + quoted(tab.id) + ') has name ' + quoted(tab.name) + '; fix: give the accessible name as text, or leave it out to say the label and mark');
    if (!hasLabel && !hasWords(tab.name)) fail('bottomSheetChecked', at + ' (' + quoted(tab.id) + ') has no label and no name; fix: give an accessible name for a tab that shows only its icon');
    if (tab.selected !== undefined && typeof tab.selected !== 'boolean') fail('bottomSheetChecked', at + ' (' + quoted(tab.id) + ') has selected ' + quoted(tab.selected) + '; fix: true, false, or leave it out');
    checkTabMark(tab, at);
  }

  /**
   * The text a count draws in its badge: its digits up to TAB_COUNT_MOST, else "99+".
   * @param {string|number} mark a count number or count text
   * @returns {string}
   * @complexity O(1) time and space
   */
  const countTextOf = (mark) => {
    const value = Number.parseInt(String(mark), 10);
    if (value > TAB_COUNT_MOST) return TAB_COUNT_MOST_TEXT;
    return typeof mark === 'string' && mark.endsWith('+') ? value + '+' : String(value);
  };

  /**
   * Why a mark is refused, or null when it is a count, a count text or a word.
   * @param {*} mark
   * @returns {?string} the refusal, naming the value and the fix
   * @complexity O(length of the mark) time
   */
  const markRefusalOf = (mark) => {
    if (mark === undefined || mark === null) return null;
    const refusal = 'mark ' + quoted(mark) + '; fix: give a count from 0 to ' + TAB_COUNT_MOST + ' (drawn as ' + TAB_COUNT_MOST_TEXT + ' above it, at most ' + TAB_MARK_MOST_CHARACTERS + ' characters as text) or a word of at most ' + TAB_WORD_MARK_MOST_CHARACTERS + ' characters (drawn as a dot); say more inside the tab';
    if (isNumber(mark)) return Number.isInteger(mark) && mark >= 0 ? null : refusal;
    if (typeof mark === 'string' && COUNT_MARK_SHAPE.test(mark)) return mark.length <= TAB_MARK_MOST_CHARACTERS ? null : refusal;
    if (hasWords(mark)) return mark.length <= TAB_WORD_MARK_MOST_CHARACTERS ? null : refusal;
    return refusal;
  };

  /**
   * A tab's mark as the panel draws and says it: a count draws its text in a badge (a number past 99 reads "99+"); a
   * word draws a dot, keeps its tone, and is said with the tab's name. A word is not drawn as text, so it never runs
   * into the next tab.
   * @param {string|number} [mark] the tab's mark
   * @returns {?SheetMark} null when the tab has no mark
   * @throws when the mark is not a whole count of 0 or more, count text of at most TAB_MARK_MOST_CHARACTERS, or a
   *   word of at most TAB_WORD_MARK_MOST_CHARACTERS
   * @complexity O(1) time and space
   * @example bottomSheetMarkOf(100) // { kind: 'count', text: '99+' }
   * @example bottomSheetMarkOf('needs answer') // { kind: 'word', text: 'needs answer' }
   */
  const bottomSheetMarkOf = (mark) => {
    const refusal = markRefusalOf(mark);
    if (refusal !== null) fail('bottomSheetMarkOf', refusal);
    if (mark === undefined || mark === null) return null;
    if (typeof mark === 'string' && !COUNT_MARK_SHAPE.test(mark)) return { kind: 'word', text: mark };
    return { kind: 'count', text: countTextOf(mark) };
  };

  /** Throw unless a tab's mark is a count or a short word, in a tone or none. */
  function checkTabMark(tab, at) {
    const refusal = markRefusalOf(tab.mark);
    if (refusal !== null) fail('bottomSheetChecked', at + ' (' + quoted(tab.id) + ') has ' + refusal);
    Kit.uiLogic.toneChecked(tab.markTone, 'a tab\'s mark');
  }

  /**
   * A bottom panel's tabs checked: handed back as they are, or refused with an error naming the tab and the fix.
   * @param {SheetTab[]} tabs
   * @returns {SheetTab[]} the same tabs
   * @throws when there are none or more than BOTTOM_SHEET_MOST_TABS, a tab is malformed, an id is used twice, two are
   *   selected, a mark is malformed or too long, or an icon-only tab has no accessible name
   * @complexity O(tabs) time and space
   * @example Kit.uiLogic.bottomSheetChecked([{ id: 'bag', label: 'Bag' }, { id: 'chat', label: 'Chat', mark: 2 }])
   */
  const bottomSheetChecked = (tabs) => {
    if (!Array.isArray(tabs)) fail('bottomSheetChecked', 'tabs is ' + quoted(tabs) + '; fix: pass a list of { id, label?, name?, icon?, content?, selected?, mark? }');
    if (tabs.length === 0) fail('bottomSheetChecked', 'there are no tabs; fix: give the panel at least one tab, or draw no panel');
    if (tabs.length > BOTTOM_SHEET_MOST_TABS) fail('bottomSheetChecked', 'there are ' + tabs.length + ' tabs; fix: at most ' + BOTTOM_SHEET_MOST_TABS + ' (five) fit a phone\'s width uncut, so gather the rest under one tab');
    const seenIds = new Set();
    tabs.forEach((tab, index) => checkSheetTab(tab, index, seenIds));
    const chosen = tabs.filter((tab) => tab.selected === true);
    if (chosen.length > 1) fail('bottomSheetChecked', chosen.length + ' tabs are selected (' + chosen.map((tab) => quoted(tab.id)).join(', ') + '); fix: the panel shows one tab, so set selected on one only');
    return tabs;
  };

  /**
   * The tab a bottom panel shows when it is open: the selected one, or the first when none is.
   * @param {SheetTab[]} tabs checked tabs
   * @returns {string} its id
   * @complexity O(tabs) time, O(1) space
   * @example bottomSheetTabOf([{ id: 'bag', label: 'Bag' }, { id: 'chat', label: 'Chat', selected: true }]) // 'chat'
   */
  const bottomSheetTabOf = (tabs) => (tabs.find((tab) => tab.selected === true) || tabs[0]).id;

  /**
   * What a press of a bottom panel's handle asks for: an open panel hides down to its tabs (null), and a hidden one
   * shows its selected tab again.
   * @param {boolean} isOpen whether the panel is open now
   * @param {SheetTab[]} tabs checked tabs
   * @returns {?string} the tab to show, or null to hide the panel
   * @complexity O(tabs) time, O(1) space
   * @example bottomSheetToggled(false, tabs) // the selected tab's id
   */
  const bottomSheetToggled = (isOpen, tabs) => (isOpen ? null : bottomSheetTabOf(tabs));

  Object.assign(Kit.uiLogic, {
    WINDOW_NUDGE_PX,
    BOTTOM_SHEET_MOST_TABS,
    TAB_MARK_MOST_CHARACTERS,
    TAB_WORD_MARK_MOST_CHARACTERS,
    bottomSheetMarkOf,
    windowRoomOf,
    windowMoved,
    windowNudgeOf,
    focusWrapped,
    bottomSheetChecked,
    bottomSheetTabOf,
    bottomSheetToggled,
  });
})();
