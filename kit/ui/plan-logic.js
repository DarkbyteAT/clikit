/**
 * Kit ui plan logic: the rules of the confirm panel and the amount stepper, as pure functions.
 *
 * Owns:  `Kit.uiLogic` members for the amount stepper (where it starts, where a step or a digit key lands, which
 *        ways it can still step, why a row near it cannot be chosen), for a plan (its checks and defaults, whether
 *        it can be confirmed, the one sentence a screen reader says for it) and for the plan-then-confirm flow (a
 *        state machine whose confirm is refused while the plan is blocked, when nothing is planned, and in the
 *        moment after a plan is shown, so the second tap of an accidental double tap never confirms).
 * Does not own: any element or event (kit/ui/plan.js draws ConfirmPanel and AmountStepper from these), or any rule
 *        of a game. What an amount costs, whether it can be paid and why not are worked out by the caller, who hands
 *        in rows that already say so; this file only reads the rows.
 *
 * Every refusal of a bad argument names the function, what was wrong and the fix, because the person reading it is
 * a developer who has just written the wrong call.
 *
 * Text a plan or a row carries may come from other players (a name, a note), so its size is bounded: see PLAN_LIMITS.
 *
 * @layer models
 * @needs core ui/logic ui/form-logic
 */
(() => {
  const { limitText } = Kit.uiLogic;

  /**
   * One amount a person may pick, as the caller hands it in. Rows come lowest amount first.
   * @typedef {Object} AmountRow
   * @property {number} amount the number the choice comes to: points spent, a level, a count
   * @property {string} label what the amount is called: "2 points", "Level 3"
   * @property {string} [cost] words for what it takes and leaves: "2 of 5 points, 3 left"
   * @property {boolean} canChoose whether it can be picked now
   * @property {string} [why] why it cannot be picked: "only 5 left"
   */

  /**
   * One line of a plan: a label and its value, in words.
   * @typedef {Object} PlanLine
   * @property {string} label "Target", "Reach"
   * @property {string} value "the Guard", "2 squares"
   * @property {'plain'|'good'|'warn'|'bad'} [tone='plain'] how the value is shaded; the words always carry the meaning
   */

  /**
   * What will happen and what it costs, before it happens.
   * @typedef {Object} Plan
   * @property {string} title the act, as the person picked it
   * @property {PlanLine[]} lines what it will do, line by line
   * @property {string} [cost] words for what it takes and leaves
   * @property {string[]} [blockers] the reasons it cannot be confirmed now, in words; none or empty means it can
   * @property {string} [confirmLabel='Confirm'] the words on the confirm button
   * @property {string} [cancelLabel='Cancel'] the words on the cancel button
   */

  /**
   * Why a step of the flow was refused.
   * @typedef {Object} PlanRefusal
   * @property {'nothing-planned'|'blocked'|'too-soon'} reason
   * @property {string} words the reason as a person reads it
   */

  /**
   * Where the plan-then-confirm flow stands.
   * @typedef {Object} PlanFlowState
   * @property {'idle'|'planned'|'confirmed'|'cancelled'} phase
   * @property {?Plan} plan the plan being shown, confirmed or cancelled, with its defaults filled; null while idle
   * @property {?number} shownAt when the plan was shown or last amended, in the caller's milliseconds; null while idle
   * @property {?number} lastPressAt when the last confirm was pressed, whether or not it counted, in the same milliseconds;
   *   null before the first
   * @property {number} guardMs how long after shownAt a confirm is refused, milliseconds
   * @property {?PlanRefusal} refusal why the last step was refused; null when it was not
   * @property {Readonly<Object<string, string>>} words the words its refusals are made of (PLAN_WORDS, or a game's laid over them)
   */

  /**
   * A confirm sooner than this after a plan is shown or amended is refused, in milliseconds. It is the second tap of
   * a double tap: the first tap picked or changed the plan, and the second would land on Confirm by accident. 500 is
   * the usual double-click limit on a computer, and the time the owner approved for the confirm on a game's screen.
   */
  const CONFIRM_GUARD_MS = 500;

  /** The tones a plan line may have, with the one a line gets when it names none first. */
  const PLAN_TONES = Object.freeze(['plain', 'good', 'warn', 'bad']);

  /** The words a plan gets when it names none. */
  const PLAN_DEFAULTS = Object.freeze({ confirmLabel: 'Confirm', cancelLabel: 'Cancel', tone: 'plain' });

  /** A key that is one digit, 0 to 9. */
  const DIGIT_KEY_PATTERN = /^[0-9]$/;

  /**
   * How much a plan and a stepper may hold. Words in a plan or a row can come from other players, so one very long
   * text must not freeze every viewer's page. Lengths are in characters as JavaScript counts them (UTF-16 units).
   *
   * Text longer than its limit is cut, with CUT_MARK at its end, wherever the kit reads it (planChecked, planDrawn and
   * the amount rules). A cut keeps the plan usable and shows that something was left out; a refusal would let one
   * player's words stop another player's act.
   *
   * A list longer than its limit (lines, blockers, rows) is refused by planChecked and the amount rules, with an
   * error naming the fix. A page builds those lists itself, so too many is a mistake in the page, and the fix is to
   * sum them up. The panel and the stepper draw through planDrawn and amountRowsDrawn instead, which keep the list to
   * its limit and say how many were left out, so drawing never throws because of what someone typed.
   *
   * No option raises these: no use found needs more, and a page that did would be showing more than a person reads.
   * @type {Readonly<{mostLines: number, mostBlockers: number, mostRows: number, longestTitle: number, longestLabel: number, longestValue: number, longestCost: number, longestReason: number, longestButton: number}>}
   */
  const PLAN_LIMITS = Object.freeze({
    mostLines: 12, // lines of a plan: about what a phone 320 CSS pixels wide shows above the buttons, and more than a person weighs before deciding
    mostBlockers: 6, // reasons a plan cannot be confirmed: a person acts on the first few; more is a list to sum up
    mostRows: 100, // amounts one stepper holds: a pool of 100 points stepped one at a time; a stepper with more is the wrong control
    longestTitle: 80, // characters of a plan's title: two lines of the title on a phone
    longestLabel: 40, // characters of a line's label and of a row's label: a few words
    longestValue: 160, // characters of a line's value: two or three lines on a phone
    longestCost: 160, // characters of a plan's cost and of a row's cost: as long as a value
    longestReason: 240, // characters of a blocker and of a row's why: a sentence or two
    longestButton: 32, // characters of the confirm and cancel words: both share one row on a phone
  });

  /** What ends a text that was cut to its limit, so a reader sees that something was left out. */
  const CUT_MARK = '…';

  /**
   * The lowest each limit may be lowered to for one panel or stepper (see planLimits): one item of a list, and for a
   * text one character and CUT_MARK. A limit can be lowered, never raised past PLAN_LIMITS.
   */
  const PLAN_LIMITS_LOWEST = Object.freeze({
    mostLines: 1,
    mostBlockers: 1,
    mostRows: 1,
    longestTitle: CUT_MARK.length + 1,
    longestLabel: CUT_MARK.length + 1,
    longestValue: CUT_MARK.length + 1,
    longestCost: CUT_MARK.length + 1,
    longestReason: CUT_MARK.length + 1,
    longestButton: CUT_MARK.length + 1,
  });

  /** Where a number goes in a word that counts what was left out. */
  const COUNT_PLACEHOLDER = '{count}';

  /**
   * Every word the confirm panel, the amount stepper and the flow add of their own, in English. A game lays its own
   * over these through planWords (a `words` option or prop); a word it leaves out keeps the kit's.
   */
  const PLAN_WORDS = Object.freeze({
    blankText: '(left blank)', // drawn for a text a player left blank: a reason, a row's label, a line's value
    costLabel: 'Cost', // the label before a plan's cost
    blockedHeading: 'Cannot confirm yet', // the heading over the reasons a plan cannot be confirmed
    stepDown: 'step down', // the minus button's name, after the stepper's label
    stepUp: 'step up', // the plus button's name, after the stepper's label
    stepDownBy: 'lower by {count}', // the leap button down, after the stepper's label
    stepUpBy: 'raise by {count}', // the leap button up, after the stepper's label
    noWhy: 'cannot be chosen now', // the reason shown for a row that cannot be chosen and gives none
    cannotBeChosen: 'cannot be chosen', // what a screen reader is told before that reason
    nothingToChoose: 'Nothing can be chosen.', // shown when no row can be chosen
    moreLinesLabel: 'More', // the label of the line that says lines were left out
    // A list kept to its limit gives up its last place to say what was left out, so lines and reasons are never
    // left out one at a time; rows are.
    moreLines: COUNT_PLACEHOLDER + ' more lines not shown',
    moreReasons: 'And ' + COUNT_PLACEHOLDER + ' more reasons.',
    oneMoreAmount: '1 more amount is not shown.',
    moreAmounts: COUNT_PLACEHOLDER + ' more amounts are not shown.',
    spokenCost: 'cost', // what a screen reader is told before the cost
    spokenReady: 'ready to confirm', // the end of the plan read out, when it can be confirmed
    spokenBlocked: 'cannot be confirmed', // the end of the plan read out, before its reasons
    refusedNothingPlanned: 'Nothing is planned, so there is nothing to confirm or cancel.',
    refusedBlocked: 'It cannot be confirmed yet', // before the reasons, when a blocked plan's confirm is refused
    refusedTooSoon: 'Pressed too soon after the plan was shown or changed, or after the press before it, so it was taken as part of a double tap. Wait a moment and press again to confirm.',
  });

  /** The words that count what was left out, so each must hold COUNT_PLACEHOLDER. */
  const COUNT_WORDS = Object.freeze(['moreLines', 'moreReasons', 'moreAmounts', 'stepDownBy', 'stepUpBy']);

  /** The longest a game's word may be, characters: as long as a reason, which is the longest text the kit bounds. */
  const PLAN_WORDS_LONGEST = PLAN_LIMITS.longestReason;

  // ---- shared: naming a value in a message, and checking words ---------------------------------------------

  /**
   * The most characters of a value an error message quotes, cut with CUT_MARK past that: enough to know the value
   * again, and never a whole page of someone's text copied into every error and every log.
   */
  const PLAN_ERROR_VALUE_MOST = 60;

  /**
   * A value as a message quotes it: text in quotes, anything else as it prints (`undefined`, `NaN`, `2.5`), cut to
   * PLAN_ERROR_VALUE_MOST characters.
   * @param {*} value
   * @returns {string}
   * @complexity O(PLAN_ERROR_VALUE_MOST) for text; a value that is not text is printed first, as String prints it
   */
  const quoted = (value) => {
    const shown = typeof value === 'string' ? value : String(value);
    const kept = cutText(shown, PLAN_ERROR_VALUE_MOST);
    return typeof value === 'string' ? JSON.stringify(kept) : kept;
  };

  /** Is this text (blank or not)? Text is what a person may have typed; anything else is a page's mistake. */
  const isText = (value) => typeof value === 'string';

  /** Is this text or left out? */
  const isTextOrAbsent = (value) => value === undefined || isText(value);

  /**
   * Text as the kit shows it: blank text (a player typed nothing, or only spaces) becomes the stand-in, so it is
   * never drawn as an empty gap and never stops a page; then it is cut to its limit.
   * @param {string} text
   * @param {number} longest the most characters, CUT_MARK included
   * @param {Object<string, string>} words PLAN_WORDS, or a table planWords made
   * @returns {string}
   * @complexity O(text length) to see whether it is blank, O(longest) to cut it
   */
  const shownText = (text, longest, words) => cutText(text.trim() === '' ? words.blankText : text, longest);

  /**
   * Text cut to a length, with CUT_MARK at its end when anything was left out. It never splits a character made of
   * two units (an emoji): limitText (kit/ui/form-logic.js) drops the whole character instead.
   * @param {string} text
   * @param {number} longest the most characters the result may have, CUT_MARK included
   * @returns {string}
   * @complexity O(longest) time and space, whatever the length of the text
   */
  const cutText = (text, longest) => (text.length <= longest ? text : limitText(text, longest - CUT_MARK.length).text + CUT_MARK);

  /**
   * Throws when a list holds more than its limit, naming the limit and the fix.
   * @param {string} caller
   * @param {Array} list
   * @param {string} field the list's name, for the message
   * @param {string} limitName its name in PLAN_LIMITS
   * @param {Object} limits PLAN_LIMITS, or a table planLimits made
   */
  const checkCount = (caller, list, field, limitName, limits) => {
    const most = limits[limitName];
    const source = limits === PLAN_LIMITS ? 'PLAN_LIMITS' : 'limits';
    if (list.length > most)
      throw new Error('Kit.uiLogic.' + caller + ': `' + field + '` holds ' + list.length + ', more than the most of ' + most + ' (' + source + '.' + limitName + '); fix: sum them up into fewer, or draw through ' + (field === 'rows' ? 'amountRowsDrawn' : 'planDrawn') + ', which keeps ' + most + ' and says how many were left out');
  };

  /**
   * A table of defaults with a caller's entries laid over it, each checked; a name the defaults do not have is
   * refused. The defaults' own names are the only ones looked at, never what an object inherits.
   * @param {string} caller the function's name, for the message
   * @param {string} kind what one entry is called, for the message: "word", "limit"
   * @param {Object} defaults
   * @param {*} overrides undefined for none
   * @param {function(string, *): ?string} problemOf the fix for a bad entry, or null when it is sound
   * @returns {Object} a frozen table; the defaults themselves when nothing is handed in
   * @complexity O(entries) time
   */
  const layered = (caller, kind, defaults, overrides, problemOf) => {
    if (overrides === undefined) return defaults;
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides))
      throw new Error('Kit.uiLogic.' + caller + ': the ' + kind + 's must be a table of names and ' + (kind === 'word' ? 'text' : 'numbers') + ' but got ' + quoted(overrides) + '; fix: pass e.g. { ' + Object.keys(defaults)[0] + ': ' + quoted(defaults[Object.keys(defaults)[0]]) + ' }, or leave them out');
    const names = Object.keys(defaults);
    Object.keys(overrides).forEach((name) => {
      if (!names.includes(name)) throw new Error('Kit.uiLogic.' + caller + ': unknown ' + kind + ' ' + quoted(name) + '; fix: use one of ' + names.join(', '));
      const problem = problemOf(name, overrides[name]);
      if (problem) throw new Error('Kit.uiLogic.' + caller + ': `' + name + '` is ' + quoted(overrides[name]) + '; fix: ' + problem);
    });
    return Object.freeze({ ...defaults, ...overrides });
  };

  /** What is wrong with one word a game hands in, or null. */
  const wordProblem = (name, word) => {
    if (typeof word !== 'string' || word.trim() === '' || word.length > PLAN_WORDS_LONGEST)
      return 'give plain text of 1 to ' + PLAN_WORDS_LONGEST + ' characters, such as ' + JSON.stringify(PLAN_WORDS[name]) + ', or leave it out for that';
    if (COUNT_WORDS.includes(name) && !word.includes(COUNT_PLACEHOLDER))
      return 'put ' + COUNT_PLACEHOLDER + ' where the number goes, such as ' + JSON.stringify(PLAN_WORDS[name]);
    return null;
  };

  /**
   * The words a panel, a stepper or a flow uses: the kit's (PLAN_WORDS) with a game's own laid over them.
   * @param {Object<string, string>} [words] any of PLAN_WORDS' names, each plain text of 1 to PLAN_WORDS_LONGEST
   *   characters; a word that counts (moreLines, moreReasons, moreAmounts) holds {count} where the number goes
   * @returns {Readonly<Object<string, string>>}
   * @throws for an unknown name, a word that is not plain text or is too long, or a count with nowhere to go
   * @complexity O(words) time
   * @example planWords({ costLabel: 'Price' }).costLabel // 'Price'
   */
  const planWords = (words) => layered('planWords', 'word', PLAN_WORDS, words, wordProblem);

  /** What is wrong with one limit a caller hands in, or null. */
  const limitProblem = (name, most) =>
    Number.isInteger(most) && most >= PLAN_LIMITS_LOWEST[name] && most <= PLAN_LIMITS[name]
      ? null
      : 'give a whole number from ' + PLAN_LIMITS_LOWEST[name] + ' to ' + PLAN_LIMITS[name] + ' (a limit can be lowered for one panel or stepper, not raised)';

  /**
   * The limits one panel or stepper keeps to: PLAN_LIMITS with a caller's lower ones laid over them.
   * @param {Object<string, number>} [limits] any of PLAN_LIMITS' names, each a whole number from PLAN_LIMITS_LOWEST
   *   to PLAN_LIMITS
   * @returns {Readonly<Object<string, number>>}
   * @throws for an unknown name, or a limit that is not a whole number in that range
   * @complexity O(limits) time
   * @example planLimits({ mostRows: 3 }).mostRows // 3
   */
  const planLimits = (limits) => layered('planLimits', 'limit', PLAN_LIMITS, limits, limitProblem);

  /** The options a function that checks, draws or says a plan or rows takes. */
  const DRAW_OPTIONS = Object.freeze(['words', 'limits']);

  /**
   * A drawing function's options, checked: its words and its limits as tables.
   * @param {string} caller
   * @param {{words?: Object, limits?: Object}} [options]
   * @returns {{words: Object<string, string>, limits: Object<string, number>}}
   * @throws for an option that is not a table, an unknown option, or bad words or limits
   */
  const drawOptions = (caller, options = {}) => {
    if (!options || typeof options !== 'object') throw new Error('Kit.uiLogic.' + caller + ': the options must be a table such as { limits: { mostRows: 3 } } but got ' + quoted(options) + '; fix: pass a table, or leave them out for the kit\'s');
    Object.keys(options).forEach((name) => {
      if (!DRAW_OPTIONS.includes(name)) throw new Error('Kit.uiLogic.' + caller + ': unknown option ' + quoted(name) + '; fix: use one of ' + DRAW_OPTIONS.join(', '));
    });
    return { words: planWords(options.words), limits: planLimits(options.limits) };
  };

  /** A word that counts, with the count put in where COUNT_PLACEHOLDER is. */
  const counted = (word, count) => word.split(COUNT_PLACEHOLDER).join(String(count));

  /**
   * A word that counts something, with the count put in where `{count}` is. Use it for a word from PLAN_WORDS or
   * planWords; a word that does not count simply comes back unchanged.
   * @param {string} word a word from planWords, such as words.moreAmounts
   * @param {number} count what goes where `{count}` is
   * @returns {string}
   * @complexity O(word length) time and space
   * @example planCounted('{count} more amounts are not shown.', 3) // '3 more amounts are not shown.'
   */
  const planCounted = counted;

  /**
   * The words a stepper shows when it left rows out.
   * @param {number} count how many rows were left out, 1 or more
   * @param {Object<string, string>} [words] a table from planWords; the kit's when left out
   * @returns {string}
   * @example amountsLeftOut(2) // '2 more amounts are not shown.'
   */
  const amountsLeftOut = (count, words = PLAN_WORDS) => (count === 1 ? words.oneMoreAmount : counted(words.moreAmounts, count));

  // ---- the amount stepper ------------------------------------------------------------------------------------

  /**
   * The first thing wrong with one row, as a message, or null when it is sound.
   * @param {*} row
   * @returns {?string}
   */
  const rowProblem = (row) => {
    if (!row || typeof row !== 'object') return 'is ' + quoted(row) + '; fix: pass { amount, label, canChoose }';
    if (typeof row.amount !== 'number' || !Number.isFinite(row.amount)) return 'has the amount ' + quoted(row.amount) + '; fix: give a number, such as 2';
    if (!isText(row.label)) return 'has the label ' + quoted(row.label) + '; fix: give the text the amount is called, such as "2 points"';
    if (typeof row.canChoose !== 'boolean') return 'has canChoose ' + quoted(row.canChoose) + '; fix: give true or false';
    if (!isTextOrAbsent(row.cost)) return 'has the cost ' + quoted(row.cost) + '; fix: give text, such as "2 of 5 points, 3 left", or leave it out';
    if (!isTextOrAbsent(row.why)) return 'has the why ' + quoted(row.why) + '; fix: give text, such as "only 5 left", or leave it out';
    return null;
  };

  /**
   * A sound row as the kit shows it: each text blank-filled and cut to its limit.
   * @param {AmountRow} row
   * @param {Object<string, number>} limits PLAN_LIMITS, or a table planLimits made
   * @param {Object<string, string>} words PLAN_WORDS, or a table planWords made (for the stand-in for blank text)
   * @returns {AmountRow}
   */
  const rowCut = (row, limits, words) => ({
    ...row,
    label: shownText(row.label, limits.longestLabel, words),
    ...(row.cost === undefined ? {} : { cost: shownText(row.cost, limits.longestCost, words) }),
    ...(row.why === undefined ? {} : { why: shownText(row.why, limits.longestReason, words) }),
  });

  /**
   * Checks the rows a caller handed in, and throws for the first one that is wrong.
   * @param {AmountRow[]} rows
   * @param {string} caller the name of the function the rows were handed to, for the message
   * @param {Object<string, string>} [words] for the stand-in for blank text; PLAN_WORDS when left out
   * @param {Object<string, number>} [limits] for each text's length; PLAN_LIMITS when left out
   * @returns {AmountRow[]} new rows, blank text replaced by words.blankText, each text cut to its limit with CUT_MARK
   * @throws when the rows are not a list, there are more than PLAN_LIMITS.mostRows, a row is malformed, or they are
   *   not lowest amount first
   * @complexity O(rows) time and space; each text costs at most its limit
   */
  const checkedRows = (rows, caller, words = PLAN_WORDS, limits = PLAN_LIMITS) => {
    if (!Array.isArray(rows)) throw new Error('Kit.uiLogic.' + caller + ': `rows` must be a list of { amount, label, canChoose } but got ' + quoted(rows) + '; fix: pass e.g. [{ amount: 1, label: "1 point", canChoose: true }], or [] for none');
    checkCount(caller, rows, 'rows', 'mostRows', PLAN_LIMITS);
    rows.forEach((row, index) => {
      const problem = rowProblem(row);
      if (problem) throw new Error('Kit.uiLogic.' + caller + ': row ' + (index + 1) + ' of `rows` ' + problem);
      const before = rows[index - 1];
      if (before && row.amount <= before.amount)
        throw new Error('Kit.uiLogic.' + caller + ': row ' + (index + 1) + ' of `rows` has the amount ' + row.amount + ', which is not above the row before it (' + before.amount + '); fix: hand the rows in lowest amount first, one row an amount');
    });
    return rows.map((row) => rowCut(row, limits, words));
  };

  /** Throws unless the amount is a finite number. */
  const checkAmount = (amount, caller) => {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) throw new Error('Kit.uiLogic.' + caller + ': `amount` must be a number but got ' + quoted(amount) + '; fix: pass the amount now shown, such as 2');
  };

  /** The amounts of the rows that can be chosen, lowest first. */
  const choosableAmounts = (rows) => rows.filter((row) => row.canChoose).map((row) => row.amount);

  /**
   * The lowest amount that can be chosen: where a stepper starts, and where Home goes.
   * @param {AmountRow[]} rows lowest amount first
   * @returns {?number} null when no row can be chosen (or there are none)
   * @complexity O(rows) time
   * @example amountStart([{ amount: 1, label: 'Level 1', canChoose: false }, { amount: 2, label: 'Level 2', canChoose: true }]) // 2
   */
  const amountStart = (rows) => {
    const amounts = choosableAmounts(checkedRows(rows, 'amountStart'));
    return amounts.length ? amounts[0] : null;
  };

  /**
   * The highest amount that can be chosen: where End goes.
   * @param {AmountRow[]} rows lowest amount first
   * @returns {?number} null when no row can be chosen (or there are none)
   * @complexity O(rows) time
   */
  const amountLast = (rows) => {
    const amounts = choosableAmounts(checkedRows(rows, 'amountLast'));
    return amounts.length ? amounts[amounts.length - 1] : null;
  };

  /** The choosable amounts beyond `amount` in a direction, nearest first. */
  const amountsBeyond = (rows, amount, direction) => {
    const amounts = choosableAmounts(rows);
    return direction > 0 ? amounts.filter((each) => each > amount) : amounts.filter((each) => each < amount).reverse();
  };

  /**
   * The amount one step lands on: the next that can be chosen in that direction, passing over rows that cannot. At an
   * end it stays. An amount that can no longer be chosen (it was spent while the stepper was open) moves to the
   * nearest that can, in the direction asked. With a `by`, it is a leap of that many units: it lands on the first
   * choosable row at or past the target, or on the farthest choosable row in that direction when the leap overshoots.
   * @param {AmountRow[]} rows lowest amount first
   * @param {number} amount the amount shown now
   * @param {1|-1} direction +1 for up, -1 for down
   * @param {number} [by=1] how far to move: a whole number of 1 or more, in the rows' own units
   * @returns {number}
   * @throws when the direction is not +1 or -1, the amount is not a number, or `by` is not a whole number of 1 or more
   * @complexity O(rows) time
   * @example amountStepped(rows, 1, 1) // 3, when level 2 cannot be chosen
   * @example amountStepped(rows, 10, 1, 5) // 15
   */
  const amountStepped = (rows, amount, direction, by = 1) => {
    const checked = checkedRows(rows, 'amountStepped');
    checkAmount(amount, 'amountStepped');
    if (direction !== 1 && direction !== -1) throw new Error('Kit.uiLogic.amountStepped: `direction` must be +1 (up) or -1 (down) but got ' + quoted(direction) + '; fix: pass +1 or -1');
    if (!Number.isInteger(by) || by < 1) throw new Error('Kit.uiLogic.amountStepped: `by` must be a whole number of 1 or more but got ' + quoted(by) + '; fix: pass a whole number such as 1 or 5, or leave it out for one row');
    const beyond = amountsBeyond(checked, amount, direction);
    if (!beyond.length) return amount;
    if (by === 1) return beyond[0];
    const target = amount + direction * by;
    const within = beyond.find((each) => (direction > 0 ? each >= target : each <= target));
    return within === undefined ? beyond[beyond.length - 1] : within;
  };

  /**
   * The amount a digit key names, when that row can be chosen.
   * @param {AmountRow[]} rows lowest amount first
   * @param {string} key a KeyboardEvent's key, such as '3'
   * @returns {?number} null for a key that is not one digit, names no row, or names a row that cannot be chosen
   * @complexity O(rows) time
   * @example amountForKey(rows, '3') // 3
   */
  const amountForKey = (rows, key) => {
    const checked = checkedRows(rows, 'amountForKey');
    if (!DIGIT_KEY_PATTERN.test(String(key))) return null;
    const named = checked.find((row) => row.amount === Number(key));
    return named && named.canChoose ? named.amount : null;
  };

  /**
   * Which ways a step can still go from an amount: a stepper disables a button that cannot.
   * @param {AmountRow[]} rows lowest amount first
   * @param {number} amount the amount shown now
   * @returns {{canStepDown: boolean, canStepUp: boolean}}
   * @complexity O(rows) time
   */
  const amountEnds = (rows, amount) => {
    const checked = checkedRows(rows, 'amountEnds');
    checkAmount(amount, 'amountEnds');
    return { canStepDown: amountsBeyond(checked, amount, -1).length > 0, canStepUp: amountsBeyond(checked, amount, 1).length > 0 };
  };

  /**
   * The row of an amount.
   * @param {AmountRow[]} rows
   * @param {number} amount
   * @returns {?AmountRow} null when no row has that amount; its texts cut to their limits
   * @complexity O(rows) time
   */
  const amountRowOf = (rows, amount) => checkedRows(rows, 'amountRowOf').find((row) => row.amount === amount) || null;

  /**
   * The rows a stepper explains: the amount itself and the rows just below and just above it, each only when it
   * cannot be chosen. These are what a person reaches for next, so a disabled button or a step that jumps a row
   * has its reason in words beside it.
   * @param {AmountRow[]} rows lowest amount first
   * @param {number} amount the amount shown now
   * @returns {AmountRow[]} lowest amount first; empty when there is nothing to explain
   * @complexity O(rows) time
   */
  const amountReasons = (rows, amount) => {
    const checked = checkedRows(rows, 'amountReasons');
    checkAmount(amount, 'amountReasons');
    const below = checked.filter((row) => row.amount < amount).slice(-1);
    const itself = checked.filter((row) => row.amount === amount);
    const above = checked.filter((row) => row.amount > amount).slice(0, 1);
    return [...below, ...itself, ...above].filter((row) => !row.canChoose);
  };

  /**
   * The rows a stepper draws: the lowest PLAN_LIMITS.mostRows of them (or a lower limit handed in), checked and with
   * each text cut, and how many were left out. Unlike the amount rules it does not refuse too many rows, so a stepper
   * never throws while drawing.
   * @param {AmountRow[]} rows lowest amount first
   * @param {{limits?: Object<string, number>}} [options] `limits`: lower limits, as planLimits takes them
   * @returns {{rows: AmountRow[], leftOut: number}}
   * @throws as the amount rules do for rows that are malformed or out of order
   * @complexity O(rows) time
   */
  const amountRowsDrawn = (rows, options) => {
    const { words, limits } = drawOptions('amountRowsDrawn', options);
    if (!Array.isArray(rows)) return { rows: checkedRows(rows, 'amountRowsDrawn'), leftOut: 0 };
    const kept = rows.slice(0, limits.mostRows);
    return { rows: checkedRows(kept, 'amountRowsDrawn', words, limits), leftOut: rows.length - kept.length };
  };

  // ---- the plan -----------------------------------------------------------------------------------------------

  /** Throws for the first thing wrong with one line of a plan. */
  const checkLine = (line, index) => {
    const place = 'Kit.uiLogic.planChecked: line ' + (index + 1) + ' of `lines`';
    if (!line || typeof line !== 'object') throw new Error(place + ' is ' + quoted(line) + '; fix: give { label, value }, such as { label: "Reach", value: "2 squares" }');
    if (!isText(line.label)) throw new Error(place + ' has the label ' + quoted(line.label) + '; fix: give it text, such as "Reach"');
    if (!isText(line.value)) throw new Error(place + ' (' + quoted(line.label) + ') has the value ' + quoted(line.value) + '; fix: give it text, such as "2 squares"');
    if (line.tone !== undefined && !PLAN_TONES.includes(line.tone)) throw new Error(place + ' (' + quoted(line.label) + ') has the tone ' + quoted(line.tone) + '; fix: use one of ' + PLAN_TONES.join(', ') + ', or leave it out for plain');
  };

  /** Throws for an optional text field of a plan that is there but not text. */
  const checkOptionalText = (plan, field, example) => {
    if (!isTextOrAbsent(plan[field])) throw new Error('Kit.uiLogic.planChecked: `' + field + '` is ' + quoted(plan[field]) + '; fix: give text, such as ' + JSON.stringify(example) + ', or leave it out');
  };

  /** A button's words as drawn: the kit's own when the plan's are left out or blank, cut to the limit. */
  const buttonText = (label, fallback, longest) => cutText(label === undefined || label.trim() === '' ? fallback : label, longest);

  /**
   * A sound plan as the kit shows it: blank text replaced by the stand-in, every text cut to its limit, the tones and
   * the button words filled in.
   */
  const planShown = (plan, blockers, limits, words) => {
    const { longestTitle, longestLabel, longestValue, longestCost, longestReason, longestButton } = limits;
    const shownLine = (line) => ({ ...line, label: shownText(line.label, longestLabel, words), value: shownText(line.value, longestValue, words), tone: line.tone || PLAN_DEFAULTS.tone });
    return {
      ...plan,
      title: shownText(plan.title, longestTitle, words),
      lines: plan.lines.map(shownLine),
      ...(plan.cost === undefined ? {} : { cost: shownText(plan.cost, longestCost, words) }),
      blockers: blockers.map((blocker) => shownText(blocker, longestReason, words)),
      confirmLabel: buttonText(plan.confirmLabel, PLAN_DEFAULTS.confirmLabel, longestButton),
      cancelLabel: buttonText(plan.cancelLabel, PLAN_DEFAULTS.cancelLabel, longestButton),
    };
  };

  /**
   * Checks a plan and fills its defaults: "Confirm" and "Cancel" for the buttons, a plain tone for each line, and an
   * empty list of blockers.
   * Every text longer than its PLAN_LIMITS length (or a lower one handed in) is cut, with CUT_MARK at its end. Blank
   * text (a player may have typed it) becomes words.blankText, and blank button words become the kit's own: neither
   * is refused, so what a player typed never stops a page. Text that is not text at all is a page's mistake, refused.
   * @param {Plan} plan
   * @param {{words?: Object<string, string>, limits?: Object<string, number>}} [options] `limits`: lower limits, as
   *   planLimits takes them; `words`: a game's words, as planWords takes them, for the stand-in for blank text
   * @returns {Plan} a new plan; the one handed in is not changed
   * @throws naming the field and the fix, when the title is missing, the lines are not a list of { label, value },
   *   a tone is unknown, the cost, a blocker or a button's words are not text, or there are more lines or blockers
   *   than the limits allow (draw such a plan through planDrawn), or for a bad option
   * @complexity O(lines + blockers) time and space; each text costs at most its limit
   * @example planChecked({ title: 'Lift', lines: [] }).confirmLabel // 'Confirm'
   */
  const planChecked = (plan, options) => {
    const { words, limits } = drawOptions('planChecked', options);
    if (!plan || typeof plan !== 'object') throw new Error('Kit.uiLogic.planChecked: the plan is ' + quoted(plan) + '; fix: pass { title, lines }, such as { title: "Lift", lines: [{ label: "Does", value: "Lifts 2 stones" }] }');
    if (!isText(plan.title)) throw new Error('Kit.uiLogic.planChecked: `title` is ' + quoted(plan.title) + '; fix: give the act its name, such as "Lift"');
    if (!Array.isArray(plan.lines)) throw new Error('Kit.uiLogic.planChecked: `lines` must be a list of { label, value } but got ' + quoted(plan.lines) + '; fix: pass [] for a plan with nothing more to say');
    checkCount('planChecked', plan.lines, 'lines', 'mostLines', limits);
    plan.lines.forEach(checkLine);
    const blockers = plan.blockers === undefined ? [] : plan.blockers;
    if (!Array.isArray(blockers)) throw new Error('Kit.uiLogic.planChecked: `blockers` must be a list of words but got ' + quoted(blockers) + '; fix: pass e.g. ["It needs 6 points and 5 are left."], or leave it out when the plan can be confirmed');
    checkCount('planChecked', blockers, 'blockers', 'mostBlockers', limits);
    blockers.forEach((blocker, index) => {
      if (!isText(blocker)) throw new Error('Kit.uiLogic.planChecked: blocker ' + (index + 1) + ' is ' + quoted(blocker) + '; fix: give the reason as text, such as "It needs 6 points and 5 are left."');
    });
    checkOptionalText(plan, 'cost', '2 of 5 points, 3 left');
    checkOptionalText(plan, 'confirmLabel', 'Lift');
    checkOptionalText(plan, 'cancelLabel', 'Not now');
    return planShown(plan, blockers, limits, words);
  };

  /** A list kept to its most, the last kept place saying how many were left out; a list within its most as it is. */
  const keptWithin = (list, most, leftOutItem) => (list.length <= most ? list : [...list.slice(0, most - 1), leftOutItem(list.length - most + 1)]);

  /**
   * The plan a panel draws: planChecked's plan, but with too many lines or blockers kept to the limits instead of
   * refused. The last line kept says how many lines were left out, and the last blocker kept how many reasons, so a
   * blocked plan stays blocked. A panel draws through this so it never throws because of the size of what it is handed.
   * @param {Plan} plan
   * @param {{words?: Object<string, string>, limits?: Object<string, number>}} [options] a game's words (planWords)
   *   for the lines and reasons left out, and lower limits (planLimits)
   * @returns {Plan}
   * @throws as planChecked does for a plan that is malformed (no title, lines that are not a list), or a bad option
   * @complexity O(lines + blockers) time
   */
  const planDrawn = (plan, options) => {
    const { words, limits } = drawOptions('planDrawn', options);
    if (!plan || typeof plan !== 'object' || !Array.isArray(plan.lines)) return planChecked(plan);
    const moreLines = (count) => ({ label: words.moreLinesLabel, value: counted(words.moreLines, count) });
    const moreReasons = (count) => counted(words.moreReasons, count);
    const lines = keptWithin(plan.lines, limits.mostLines, moreLines);
    const blockers = Array.isArray(plan.blockers) ? { blockers: keptWithin(plan.blockers, limits.mostBlockers, moreReasons) } : {};
    return planChecked({ ...plan, lines, ...blockers }, { words, limits });
  };

  /**
   * Whether the plan can be confirmed now: it has no blockers.
   * @param {Plan} plan
   * @returns {boolean}
   * @throws as planChecked does, for a malformed plan
   */
  const planCanConfirm = (plan) => planChecked(plan).blockers.length === 0;

  /**
   * Words with the full stops at their end taken off, and the spaces around them, so several can sit inside one
   * sentence. It walks back from the end one character at a time. A pattern for "dots at the end" would try again
   * from every dot in a long run of dots that does not end the text, which takes time that grows with the square of
   * its length: forty thousand dots and a letter froze a page for seconds.
   * @param {string} words
   * @returns {string}
   * @complexity O(length) time
   * @example withoutFullStops('Lifts 3 stones.') // 'Lifts 3 stones'
   */
  const withoutFullStops = (words) => {
    const trimmed = words.trim();
    let end = trimmed.length;
    // A loop, not a pattern, for the reason above.
    while (end > 0 && trimmed[end - 1] === '.') end -= 1;
    return trimmed.slice(0, end).trim();
  };
  const withoutFullStop = withoutFullStops;

  /**
   * The one sentence a screen reader says for the whole plan: its title, each line, the cost, and whether it can be
   * confirmed or why not.
   * @param {Plan} plan
   * @param {{words?: Object<string, string>, limits?: Object<string, number>}} [options] a game's words (planWords) for
   *   "cost", "ready to confirm" and "cannot be confirmed", and lower limits (planLimits)
   * @returns {string}
   * @throws as planChecked does, for a malformed plan, or for too many lines or blockers (speak planDrawn(plan) then)
   * @complexity O(lines + blockers) time; the sentence is bounded by PLAN_LIMITS
   * @example planSpoken({ title: 'Lift', lines: [{ label: 'Does', value: 'Lifts 3 stones' }], cost: '3 points' })
   *   // 'Lift: Does, Lifts 3 stones; cost, 3 points; ready to confirm.'
   */
  const planSpoken = (plan, options) => {
    const { words, limits } = drawOptions('planSpoken', options);
    const checked = planChecked(plan, { limits });
    const lineParts = checked.lines.map((line) => withoutFullStop(line.label) + ', ' + withoutFullStop(line.value));
    const costParts = checked.cost ? [words.spokenCost + ', ' + withoutFullStop(checked.cost)] : [];
    const verdict = checked.blockers.length ? words.spokenBlocked + ': ' + checked.blockers.map(withoutFullStop).join(', ') : words.spokenReady;
    return withoutFullStop(checked.title) + ': ' + [...lineParts, ...costParts, verdict].join('; ') + '.';
  };

  // ---- the plan-then-confirm flow -----------------------------------------------------------------------------

  /** The options planFlowStart takes, with what each means. */
  const FLOW_OPTIONS = Object.freeze({
    confirmGuardMs: 'milliseconds after a plan is shown or amended, or after the last press of confirm, during which a confirm is refused',
    words: 'a game\'s words for the refusals, laid over PLAN_WORDS (see planWords)',
  });

  /**
   * A flow with nothing planned.
   * @param {{confirmGuardMs?: number, words?: Object<string, string>}} [options] `confirmGuardMs`: how long after a plan
   *   is shown or amended, or after the last press of confirm, a confirm is refused, milliseconds, 0 or more (default
   *   CONFIRM_GUARD_MS); 0 lets a confirm through at once. `words`: a game's words for the refusals (refusedNothingPlanned,
   *   refusedBlocked, refusedTooSoon), as planWords takes them
   * @returns {PlanFlowState}
   * @throws for an unknown option, a guard that is not a number of 0 or more, or bad words
   * @complexity O(options) time: each option given is checked once
   * @example planFlowStart({ confirmGuardMs: 800 })
   */
  const planFlowStart = (options = {}) => {
    Object.keys(options).forEach((name) => {
      if (!Object.keys(FLOW_OPTIONS).includes(name)) throw new Error('Kit.uiLogic.planFlowStart: unknown option ' + quoted(name) + '; fix: use one of ' + Object.keys(FLOW_OPTIONS).join(', '));
    });
    const { confirmGuardMs = CONFIRM_GUARD_MS } = options;
    if (typeof confirmGuardMs !== 'number' || !Number.isFinite(confirmGuardMs) || confirmGuardMs < 0)
      throw new Error('Kit.uiLogic.planFlowStart: confirmGuardMs is ' + quoted(confirmGuardMs) + '; fix: give a number of milliseconds, 0 or more, or leave it out for ' + CONFIRM_GUARD_MS);
    return { phase: 'idle', plan: null, shownAt: null, lastPressAt: null, guardMs: confirmGuardMs, refusal: null, words: planWords(options.words) };
  };

  /** The words of each refusal, by reason, from the flow's words (the kit's, or a game's laid over them). */
  const REFUSAL_WORDS = {
    'nothing-planned': (words) => words.refusedNothingPlanned,
    blocked: (words, state) => words.refusedBlocked + ': ' + state.plan.blockers.map(withoutFullStop).join(', ') + '.',
    'too-soon': (words) => words.refusedTooSoon,
  };

  /** The state unchanged but for a refusal saying why. A state made before flows had words uses the kit's. */
  const refused = (state, reason) => ({ ...state, refusal: { reason, words: REFUSAL_WORDS[reason](state.words || PLAN_WORDS, state) } });

  /**
   * When the quiet time before a confirm starts: the later of when the plan was shown and when confirm was last
   * pressed. A press counts even when it was refused, so tapping three times fast never confirms on the third.
   */
  const quietSince = (state) => Math.max(state.shownAt, state.lastPressAt === null || state.lastPressAt === undefined ? state.shownAt : state.lastPressAt);

  /** The state with a plan shown at `nowMs`. */
  const planned = (state, plan, nowMs) => ({ ...state, phase: 'planned', plan: planChecked(plan), shownAt: nowMs, refusal: null });

  /**
   * Why a confirm at `nowMs` is refused, checked in order, or none: the first row whose test holds names the reason.
   * A time before the plan was shown, or before the last press, counts as too soon.
   */
  const CONFIRM_REFUSALS = [
    { reason: 'nothing-planned', holds: (state) => state.phase !== 'planned' },
    { reason: 'blocked', holds: (state) => state.plan.blockers.length > 0 },
    { reason: 'too-soon', holds: (state, nowMs) => nowMs - quietSince(state) < state.guardMs },
  ];

  /** What each event does to the flow, by type. */
  const FLOW_STEPS = {
    propose: (state, event, nowMs) => planned(state, event.plan, nowMs),
    amend: (state, event, nowMs) => (state.phase === 'planned' ? planned(state, event.plan, nowMs) : refused(state, 'nothing-planned')),
    confirm: (state, _event, nowMs) => {
      const refusal = CONFIRM_REFUSALS.find((row) => row.holds(state, nowMs));
      // Every press is remembered, refused or not: the next press is timed from it (the approved second-press rule).
      const pressed = { ...state, lastPressAt: nowMs };
      return refusal ? refused(pressed, refusal.reason) : { ...pressed, phase: 'confirmed', refusal: null };
    },
    cancel: (state) => (state.phase === 'planned' ? { ...state, phase: 'cancelled', refusal: null } : refused(state, 'nothing-planned')),
  };

  /** The phases a flow state can be in. */
  const FLOW_PHASES = Object.freeze(['idle', 'planned', 'confirmed', 'cancelled']);

  /**
   * One step of the plan-then-confirm flow. `propose` shows a plan from any phase; `amend` changes the plan shown;
   * `confirm` carries it out; `cancel` drops it. Every confirm sets `lastPressAt` to `nowMs`, whether it counts or not.
   * A confirm is refused (the state unchanged but for `lastPressAt` and `refusal`) when nothing is planned, when the plan
   * has blockers, or when it comes sooner than `guardMs` after the later of the plan being shown or last amended and the
   * press of confirm before it. An amend restarts that time, so a press that changed the amount is not taken as half
   * of a confirm.
   * @param {PlanFlowState} state from planFlowStart or an earlier step
   * @param {{type: 'propose'|'amend', plan: Plan}|{type: 'confirm'|'cancel'}} event
   * @param {number} nowMs the time now, in the same milliseconds every step uses (performance.now() in a page)
   * @returns {PlanFlowState} a new state; the one handed in is not changed
   * @throws for a state planFlowStart did not make, an unknown event, a malformed plan, or a time that is not a number
   * @complexity O(lines + blockers) time for propose and amend, O(1) for the rest
   * @example
   * let flow = planFlowStart();
   * flow = planFlowStep(flow, { type: 'propose', plan }, performance.now());
   * flow = planFlowStep(flow, { type: 'confirm' }, performance.now());
   * if (flow.phase === 'confirmed') apply(flow.plan); else say(flow.refusal.words);
   */
  const planFlowStep = (state, event, nowMs) => {
    if (!state || !FLOW_PHASES.includes(state.phase) || typeof state.guardMs !== 'number')
      throw new Error('Kit.uiLogic.planFlowStep: the state is ' + quoted(state && state.phase) + ' in phase; fix: pass a state made by planFlowStart() or returned by an earlier planFlowStep');
    const type = event && event.type;
    if (!Object.keys(FLOW_STEPS).includes(type)) throw new Error('Kit.uiLogic.planFlowStep: unknown event type ' + quoted(type) + '; fix: use one of ' + Object.keys(FLOW_STEPS).join(', '));
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) throw new Error('Kit.uiLogic.planFlowStep: `nowMs` must be the time now in milliseconds but got ' + quoted(nowMs) + '; fix: pass performance.now()');
    return FLOW_STEPS[type](state, event, nowMs);
  };

  Object.assign(Kit.uiLogic, {
    CONFIRM_GUARD_MS,
    PLAN_LIMITS,
    PLAN_LIMITS_LOWEST,
    CUT_MARK,
    PLAN_WORDS,
    PLAN_WORDS_LONGEST,
    PLAN_ERROR_VALUE_MOST,
    planWords,
    planLimits,
    amountsLeftOut,
    planCounted,
    amountStart,
    amountLast,
    amountStepped,
    amountForKey,
    amountEnds,
    amountRowOf,
    amountReasons,
    amountRowsDrawn,
    planChecked,
    planDrawn,
    withoutFullStops,
    planCanConfirm,
    planSpoken,
    planFlowStart,
    planFlowStep,
  });
})();
