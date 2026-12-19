/**
 * Kit ui logic: the decisions the components make, as pure functions.
 *
 * Owns:  `Kit.uiLogic`: the notice queue (what is showing, what waits), roving focus (which item an arrow key
 *        lands on), selection (single and multiple), text search over rows, fraction clamping, the inner size of a
 *        measured box (boxSizeOf), which ends of a scroll pane have more beyond them, a
 *        stylesheet turned into one that one class beats, and whether a colour handed in is one of the plain forms
 *        that may be set in a style (plainColourOf).
 *        The form controls' own decisions are in ui/form-logic.js.
 * Does not own: any element or event (the component files beside this one apply these decisions to the DOM).
 *
 * Pure: runs in node and is unit-tested by tools/test-kit.js. It loads before kit/ui.js and needs nothing.
 *
 * @layer models
 * @needs core
 */
(() => {
  /**
   * @typedef {Object} NoticeQueue
   * @property {Object[]} showing notices on screen, oldest first (at most `limit`)
   * @property {Object[]} waiting notices held back until a slot frees, in arrival order
   * @property {number} limit how many may show at once
   */

  /**
   * An empty notice queue.
   * @param {number} [limit=1] how many notices may be on screen together
   * @returns {NoticeQueue}
   */
  const createQueue = (limit = 1) => ({ showing: [], waiting: [], limit });

  /**
   * Adds a notice: it shows at once if a slot is free, otherwise it waits its turn.
   * @param {NoticeQueue} queue
   * @param {Object} notice anything with a unique `id`
   * @returns {NoticeQueue} a new queue; the input is not changed
   * @complexity O(showing + waiting) time and space (the lists are copied)
   */
  const enqueue = (queue, notice) =>
    queue.showing.length < queue.limit ? { ...queue, showing: [...queue.showing, notice] } : { ...queue, waiting: [...queue.waiting, notice] };

  /**
   * Removes a notice by id (shown or still waiting) and promotes the longest-waiting notice into any freed slot.
   * @param {NoticeQueue} queue
   * @param {string|number} id
   * @returns {NoticeQueue} a new queue
   * @complexity O(showing + waiting) time and space
   */
  const dismiss = (queue, id) => {
    const showing = queue.showing.filter((notice) => notice.id !== id);
    const waiting = queue.waiting.filter((notice) => notice.id !== id);
    const freeSlots = queue.limit - showing.length;
    return { ...queue, showing: [...showing, ...waiting.slice(0, freeSlots)], waiting: waiting.slice(freeSlots) };
  };

  /** Keys that move focus within a row or column of items, as steps; Home and End are handled by name. */
  const FOCUS_STEPS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

  /**
   * Where focus goes when a key is pressed in a tab list, list or grid: arrows step and wrap around, Home and
   * End jump, and disabled items are skipped.
   * @param {string} key a KeyboardEvent.key
   * @param {number} index the focused item
   * @param {number} count how many items there are
   * @param {function(number): boolean} [isDisabled] items focus must skip
   * @returns {number} the new index, or -1 when the key is not a focus key (or every other item is disabled)
   * @complexity O(count) time in the worst case (a run of disabled items), O(1) space
   * @example rovingIndex('ArrowRight', 2, 3) // 0: wraps to the first tab
   */
  const rovingIndex = (key, index, count, isDisabled = () => false) => {
    if (count <= 0) return -1;
    const isJump = key === 'Home' || key === 'End';
    const step = isJump ? (key === 'Home' ? 1 : -1) : FOCUS_STEPS[key];
    if (!step) return -1;
    // A jump starts one step before the end it is heading for, so the scan below lands on that end first.
    const start = isJump ? (key === 'Home' ? -1 : count) : index;
    const candidates = Array.from({ length: count }, (_, offset) => (((start + step * (offset + 1)) % count) + count) % count);
    const target = candidates.find((candidate) => !isDisabled(candidate) && (isJump || candidate !== index));
    return target === undefined ? -1 : target;
  };

  /**
   * The selection after an item is picked. Single selection replaces; multiple selection toggles.
   * @param {*|Array} selected the current selection: one id (or null), or an array of ids when `multiple`
   * @param {*} id the picked item
   * @param {boolean} [multiple=false]
   * @returns {*|Array} the new selection, in the same shape
   * @example toggleSelection(['a'], 'b', true) // ['a', 'b'];  toggleSelection('a', 'b') // 'b'
   */
  const toggleSelection = (selected, id, multiple = false) => {
    if (!multiple) return id;
    const current = Array.isArray(selected) ? selected : [];
    return current.includes(id) ? current.filter((each) => each !== id) : [...current, id];
  };

  /** Is this id part of the selection (either shape)? */
  const isSelected = (selected, id) => (Array.isArray(selected) ? selected.includes(id) : selected === id);

  /**
   * Is a plain prop the same as the one a control last followed? Two arrays are the same when they hold the same
   * items in the same order, since a parent that rebuilds a selection of ids on every redraw has not changed it;
   * anything else compares by `Object.is`, so NaN is the same prop and -0 and 0 are not.
   * @param {*} followed the plain prop last followed
   * @param {*} prop the plain prop given now
   * @returns {boolean}
   * @complexity O(n) time for two arrays of n items, O(1) otherwise; O(1) space
   * @example sameFollowedProp(['a', 'b'], ['a', 'b']) // true
   */
  const sameFollowedProp = (followed, prop) => {
    if (Object.is(followed, prop)) return true;
    if (!Array.isArray(followed) || !Array.isArray(prop)) return false;
    return followed.length === prop.length && followed.every((item, index) => Object.is(item, prop[index]));
  };

  /**
   * The value a control that keeps its own copy shows for a plain prop: a prop that changed from the one last
   * followed replaces the copy at once, before any rule checks it against new choices; the same prop leaves the
   * copy as the person left it. `sameFollowedProp` compares, so a fresh array of the same ids is the same prop.
   * @param {{value: *, followed: *}} kept the copy and the plain prop it last followed
   * @param {*} prop the plain prop given now
   * @param {function(*): *} [normalise] applied to a replacement before it is kept
   * @returns {{value: *, followed: *}} the copy and the prop it now follows
   * @complexity O(1) time and space, plus normalise
   * @example followedValueOf({ value: 'a', followed: 'a' }, 'a') // { value: 'a', followed: 'a' }
   */
  const followedValueOf = ({ value, followed }, prop, normalise = (plain) => plain) =>
    sameFollowedProp(followed, prop) ? { value, followed } : { value: normalise(prop), followed: prop };

  /**
   * Rows whose text contains every word of a query, ignoring case. An empty query keeps every row.
   * @param {Object[]} rows
   * @param {string} query what the person typed
   * @param {string[]} fields the row properties to search
   * @returns {Object[]} matching rows, in their original order
   * @complexity O(rows x words x text length) time, O(rows) space
   * @example searchRows(games, 'neon run', ['name', 'tagline'])
   */
  const searchRows = (rows, query, fields) => {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return rows;
    const textOf = (row) => fields.map((field) => row[field] || '').join(' ').toLowerCase();
    return rows.filter((row) => words.every((word) => textOf(row).includes(word)));
  };

  /** A meter's value as a fraction 0..1; anything that is not a finite number counts as empty. */
  const clampFraction = (value) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

  /**
   * The inner size of a box in CSS pixels: what `clientWidth` and `clientHeight` report. A box that is not there yet
   * has no size.
   * @param {?{clientWidth: number, clientHeight: number}} box an element, or anything with those two numbers
   * @returns {{width: number, height: number}}
   * @complexity O(1) time and space
   * @example boxSizeOf({ clientWidth: 240, clientHeight: 96 }) // { width: 240, height: 96 }
   */
  const boxSizeOf = (box) => ({ width: box ? box.clientWidth : 0, height: box ? box.clientHeight : 0 });

  /**
   * Which ends of one scrolling direction have more content beyond them.
   * @param {{offset: number, extent: number, viewport: number}} measure how far the pane is scrolled, the full
   *   length of its content and the length of its visible window, all in CSS pixels along one direction
   * @param {number} tolerance pixels from an end that still count as "at the end" (sub-pixel layouts never land on 0)
   * @returns {{canScroll: boolean, before: boolean, after: boolean}} `before`: content lies above or to the left;
   *   `after`: below or to the right. Both are false when the content fits
   * @example edgesBeyond({ offset: 0, extent: 500, viewport: 200 }, 2) // { canScroll: true, before: false, after: true }
   */
  const edgesBeyond = ({ offset, extent, viewport }, tolerance) => {
    const canScroll = extent - viewport > tolerance;
    return { canScroll, before: canScroll && offset > tolerance, after: canScroll && offset < extent - viewport - tolerance };
  };

  /** Where a selector's pseudo-element starts (`::placeholder`), outside brackets and parentheses; -1 when it has none. */
  const pseudoElementStart = (selector) => {
    let depth = 0;
    for (let index = 0; index < selector.length; index += 1) {
      const character = selector[index];
      if (character === '(' || character === '[') depth += 1;
      else if (character === ')' || character === ']') depth -= 1;
      else if (depth === 0 && character === ':' && selector[index + 1] === ':') return index;
    }
    return -1;
  };

  /**
   * The two elements every page has, put in front of a selector to give it the weight of two element names (0,0,2).
   * Why not nothing: a page that resets a native element (`button { border: 0; background: none }`, which most
   * pages do) would beat a rule of no weight at all and strip the look of every button-like component. At this
   * weight such a reset loses whichever stylesheet comes last, while any class of the page still wins.
   */
  const SPECIFICITY_FLOOR_ELEMENTS = 'html body';

  /**
   * One selector as a rule that one class of the importing page beats and an element rule of the page does not:
   * the selector goes inside `:where()` (no weight) behind `html body` (two elements' weight). The part before a
   * pseudo-element is wrapped; the pseudo-element stays outside, where it is allowed.
   * @param {string} selector
   * @returns {string}
   * @example whereOfSelector('.ui-file::file-selector-button') // 'html body :where(.ui-file)::file-selector-button'
   */
  const whereOfSelector = (selector) => {
    const pseudoStart = pseudoElementStart(selector);
    const subject = pseudoStart < 0 ? selector : selector.slice(0, pseudoStart);
    if (!subject.trim()) return selector;
    return `${SPECIFICITY_FLOOR_ELEMENTS} :where(${subject.trim()})${pseudoStart < 0 ? '' : selector.slice(pseudoStart)}`;
  };

  /** Splits a selector list at its top-level commas (a comma inside `:is(a, b)` or `[x="a,b"]` is not one). */
  const splitSelectorList = (list) => {
    const parts = [];
    let depth = 0;
    let quote = '';
    let start = 0;
    for (let index = 0; index < list.length; index += 1) {
      const character = list[index];
      if (quote) quote = character === quote ? '' : quote;
      else if (character === '"' || character === "'") quote = character;
      else if (character === '(' || character === '[') depth += 1;
      else if (character === ')' || character === ']') depth -= 1;
      else if (character === ',' && depth === 0) {
        parts.push(list.slice(start, index));
        start = index + 1;
      }
    }
    return [...parts, list.slice(start)];
  };

  /** Where the block that opens at `openIndex` (a `{`) closes, counting nested braces and skipping strings. */
  const blockEnd = (text, openIndex) => {
    let depth = 0;
    let quote = '';
    for (let index = openIndex; index < text.length; index += 1) {
      const character = text[index];
      if (quote) quote = character === quote ? '' : quote;
      else if (character === '"' || character === "'") quote = character;
      else if (character === '{') depth += 1;
      else if (character === '}' && (depth -= 1) === 0) return index;
    }
    return text.length - 1;
  };

  /** At-rules whose block holds style rules of its own (and so needs the same treatment); `@keyframes` and `@font-face` do not. */
  const CONDITIONAL_AT_RULES = /^@(?:media|container|supports|layer)\b/;

  /**
   * A stylesheet whose rules have the weight of two element names whatever their selectors say, so a single class
   * of the importing page beats them wherever its own stylesheet sits, a page's element rule (`button { ... }`)
   * does not, and the rules keep their order among themselves. The rules inside `@media`, `@container`, `@supports` and `@layer` get the same treatment; other at-rules (`@keyframes`) are copied as they are.
   * @param {string} rules plain CSS without comments inside a selector
   * @returns {string}
   * @complexity O(rules length) time and space
   * @example lowSpecificityCss('.a, .b:hover { color: red; }') // 'html body :where(.a), html body :where(.b:hover) { color: red; }'
   */
  const lowSpecificityCss = (rules) => {
    let output = '';
    let cursor = 0;
    while (cursor < rules.length) {
      const open = rules.indexOf('{', cursor);
      if (open < 0) return output + rules.slice(cursor);
      const prelude = rules.slice(cursor, open);
      const close = blockEnd(rules, open);
      const body = rules.slice(open, close + 1);
      const leading = prelude.slice(0, prelude.length - prelude.trimStart().length);
      const head = prelude.trim();
      if (head.startsWith('@') && CONDITIONAL_AT_RULES.test(head)) output += `${prelude}{${lowSpecificityCss(body.slice(1, -1))}}`;
      else output += head.startsWith('@') ? prelude + body : `${leading}${splitSelectorList(head).map((selector) => whereOfSelector(selector.trim())).join(', ')} ${body}`;
      cursor = close + 1;
    }
    return output;
  };

  /**
   * The live-region role a banner takes: `alert` interrupts what a screen reader is saying, `status` waits its turn.
   * Urgency is said on its own; left out, it follows the tone (a "bad" banner is urgent), which is what a banner did before urgency existed.
   * @param {string|undefined} tone `'good'`, `'warn'`, `'bad'` or nothing
   * @param {string|undefined} urgency `'assertive'`, `'polite'` or nothing (follow the tone)
   * @returns {'alert'|'status'}
   * @example bannerRole('bad', 'polite') // 'status': a line that stands for minutes is not an alert
   */
  const bannerRole = (tone, urgency) => ((urgency || (tone === 'bad' ? 'assertive' : 'polite')) === 'assertive' ? 'alert' : 'status');

  /**
   * The CSS a colour handed in from outside is set as, or null when it is not one of a few plain forms. A token
   * name (two dashes, a letter, then letters, digits, "-" or "_", such as "--player-2") becomes var(--player-2). A
   * colour written as "#" and 3, 4, 6 or 8 hex digits, a colour name of letters only ("teal"), or rgb(), rgba(),
   * hsl() or hsla() holding only numbers, "%", ",", spaces and at most one "/" is kept as it is. Nothing else
   * passes, so no accepted text holds a ";", a brace, a quote, a backslash, a url( or a var( of its own: set as
   * one property's value it cannot add a declaration or load an address. This checks the form only; a page still
   * asks the browser (CSS.supports) whether a name is a colour it knows.
   * @param {*} value   the colour as handed in, such as a colour a player chose
   * @returns {string|null}
   * @complexity O(length of the text) time
   * @example plainColourOf('--player-2')   // "var(--player-2)"
   * @example plainColourOf('#7fc8a9')   // "#7fc8a9"
   * @example plainColourOf('red; transform: scale(9)')   // null
   */
  const plainColourOf = (value) => {
    // Longer than any plain colour needs: rgba() with spaces after each comma is under 40.
    const mostCharacters = 64;
    const tokenName = /^--[A-Za-z][A-Za-z0-9_-]*$/;
    const hashColour = /^#(?:[0-9A-Fa-f]{3,4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;
    const colourName = /^[A-Za-z]+$/;
    const numberColour = /^(?:rgba?|hsla?)\([0-9.%, ]*(?:\/[0-9.%, ]*)?\)$/;
    if (typeof value !== 'string' || value.length > mostCharacters) return null;
    if (tokenName.test(value)) return 'var(' + value + ')';
    return [hashColour, colourName, numberColour].some((form) => form.test(value)) ? value : null;
  };

  Kit.uiLogic = { createQueue, enqueue, dismiss, rovingIndex, toggleSelection, isSelected, sameFollowedProp, followedValueOf, searchRows, clampFraction, boxSizeOf, edgesBeyond, lowSpecificityCss, bannerRole, plainColourOf };
})();
