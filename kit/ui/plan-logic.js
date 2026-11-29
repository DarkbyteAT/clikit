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
 * @layer models
 * @needs core ui/logic
 */
(() => {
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

  // ---- shared: naming a value in a message, and checking words ---------------------------------------------

  /** A value as a message quotes it: text in quotes, anything else as it prints (`undefined`, `NaN`, `2.5`). */
  const quoted = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value));

  /** Is this text with something in it? */
  const isWords = (value) => typeof value === 'string' && value.trim() !== '';

  /** Is this words or left out? */
  const isWordsOrAbsent = (value) => value === undefined || isWords(value);

  // ---- the amount stepper ------------------------------------------------------------------------------------

  /**
   * The first thing wrong with one row, as a message, or null when it is sound.
   * @param {*} row
   * @returns {?string}
   */
  const rowProblem = (row) => {
    if (!row || typeof row !== 'object') return 'is ' + quoted(row) + ', not { amount, label, canChoose }';
    if (typeof row.amount !== 'number' || !Number.isFinite(row.amount)) return 'has the amount ' + quoted(row.amount) + '; give a number, such as 2';
    if (!isWords(row.label)) return 'has the label ' + quoted(row.label) + '; give the words the amount is called, such as "2 points"';
    if (typeof row.canChoose !== 'boolean') return 'has canChoose ' + quoted(row.canChoose) + '; give true or false';
    if (!isWordsOrAbsent(row.cost)) return 'has the cost ' + quoted(row.cost) + '; give words, such as "2 of 5 points, 3 left", or leave it out';
    if (!isWordsOrAbsent(row.why)) return 'has the why ' + quoted(row.why) + '; give words, such as "only 5 left", or leave it out';
    return null;
  };

  /**
   * Checks the rows a caller handed in, and throws for the first one that is wrong.
   * @param {AmountRow[]} rows
   * @param {string} caller the name of the function the rows were handed to, for the message
   * @returns {AmountRow[]} the same rows
   * @throws when the rows are not a list, a row is malformed, or they are not lowest amount first
   * @complexity O(rows) time, O(1) space
   */
  const checkedRows = (rows, caller) => {
    if (!Array.isArray(rows)) throw new Error('Kit.uiLogic.' + caller + ': `rows` must be a list of { amount, label, canChoose } but got ' + quoted(rows) + '. Pass e.g. [{ amount: 1, label: "1 point", canChoose: true }], or [] for none.');
    rows.forEach((row, index) => {
      const problem = rowProblem(row);
      if (problem) throw new Error('Kit.uiLogic.' + caller + ': row ' + (index + 1) + ' of `rows` ' + problem + '.');
      const before = rows[index - 1];
      if (before && row.amount <= before.amount)
        throw new Error('Kit.uiLogic.' + caller + ': row ' + (index + 1) + ' of `rows` has the amount ' + row.amount + ', which is not above the row before it (' + before.amount + '). Hand the rows in lowest amount first, one row an amount.');
    });
    return rows;
  };

  /** Throws unless the amount is a finite number. */
  const checkAmount = (amount, caller) => {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) throw new Error('Kit.uiLogic.' + caller + ': `amount` must be a number but got ' + quoted(amount) + '. Pass the amount now shown, such as 2.');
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
   * nearest that can, in the direction asked.
   * @param {AmountRow[]} rows lowest amount first
   * @param {number} amount the amount shown now
   * @param {1|-1} direction +1 for up, -1 for down
   * @returns {number}
   * @throws when the direction is not +1 or -1, or the amount is not a number
   * @complexity O(rows) time
   * @example amountStepped(rows, 1, 1) // 3, when level 2 cannot be chosen
   */
  const amountStepped = (rows, amount, direction) => {
    checkedRows(rows, 'amountStepped');
    checkAmount(amount, 'amountStepped');
    if (direction !== 1 && direction !== -1) throw new Error('Kit.uiLogic.amountStepped: `direction` must be +1 (up) or -1 (down) but got ' + quoted(direction) + '. Pass +1 or -1.');
    const beyond = amountsBeyond(rows, amount, direction);
    return beyond.length ? beyond[0] : amount;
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
    checkedRows(rows, 'amountForKey');
    if (!DIGIT_KEY_PATTERN.test(String(key))) return null;
    const named = rows.find((row) => row.amount === Number(key));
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
    checkedRows(rows, 'amountEnds');
    checkAmount(amount, 'amountEnds');
    return { canStepDown: amountsBeyond(rows, amount, -1).length > 0, canStepUp: amountsBeyond(rows, amount, 1).length > 0 };
  };

  /**
   * The row of an amount.
   * @param {AmountRow[]} rows
   * @param {number} amount
   * @returns {?AmountRow} null when no row has that amount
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
    checkedRows(rows, 'amountReasons');
    checkAmount(amount, 'amountReasons');
    const below = rows.filter((row) => row.amount < amount).slice(-1);
    const itself = rows.filter((row) => row.amount === amount);
    const above = rows.filter((row) => row.amount > amount).slice(0, 1);
    return [...below, ...itself, ...above].filter((row) => !row.canChoose);
  };

  // ---- the plan -----------------------------------------------------------------------------------------------

  /** Throws for the first thing wrong with one line of a plan. */
  const checkLine = (line, index) => {
    const place = 'Kit.uiLogic.planChecked: line ' + (index + 1) + ' of `lines`';
    if (!line || typeof line !== 'object') throw new Error(place + ' is ' + quoted(line) + '. Give { label, value }, such as { label: "Reach", value: "2 squares" }.');
    if (!isWords(line.label)) throw new Error(place + ' has the label ' + quoted(line.label) + '. Give it words, such as "Reach".');
    if (!isWords(line.value)) throw new Error(place + ' (' + line.label + ') has the value ' + quoted(line.value) + '. Give it words, such as "2 squares".');
    if (line.tone !== undefined && !PLAN_TONES.includes(line.tone)) throw new Error(place + ' (' + line.label + ') has the tone ' + quoted(line.tone) + '. Use one of ' + PLAN_TONES.join(', ') + ', or leave it out for plain.');
  };

  /** Throws for the first optional words field of a plan that is there but empty or not text. */
  const checkOptionalWords = (plan, field, example) => {
    if (!isWordsOrAbsent(plan[field])) throw new Error('Kit.uiLogic.planChecked: `' + field + '` is ' + quoted(plan[field]) + '. Give words, such as ' + JSON.stringify(example) + ', or leave it out.');
  };

  /**
   * Checks a plan and fills its defaults: "Confirm" and "Cancel" for the buttons, a plain tone for each line, and an
   * empty list of blockers.
   * @param {Plan} plan
   * @returns {Plan} a new plan; the one handed in is not changed
   * @throws naming the field and the fix, when the title is missing, the lines are not a list of { label, value },
   *   a tone is unknown, or the cost, a blocker or a button's words are not words
   * @complexity O(lines + blockers) time and space
   * @example planChecked({ title: 'Lift', lines: [] }).confirmLabel // 'Confirm'
   */
  const planChecked = (plan) => {
    if (!plan || typeof plan !== 'object') throw new Error('Kit.uiLogic.planChecked: the plan is ' + quoted(plan) + '. Pass { title, lines }, such as { title: "Lift", lines: [{ label: "Does", value: "Lifts 2 stones" }] }.');
    if (!isWords(plan.title)) throw new Error('Kit.uiLogic.planChecked: `title` is ' + quoted(plan.title) + '. Give the act its name, such as "Lift".');
    if (!Array.isArray(plan.lines)) throw new Error('Kit.uiLogic.planChecked: `lines` must be a list of { label, value } but got ' + quoted(plan.lines) + '. Pass [] for a plan with nothing more to say.');
    plan.lines.forEach(checkLine);
    const blockers = plan.blockers === undefined ? [] : plan.blockers;
    if (!Array.isArray(blockers)) throw new Error('Kit.uiLogic.planChecked: `blockers` must be a list of words but got ' + quoted(blockers) + '. Pass e.g. ["It needs 6 points and 5 are left."], or leave it out when the plan can be confirmed.');
    blockers.forEach((blocker, index) => {
      if (!isWords(blocker)) throw new Error('Kit.uiLogic.planChecked: blocker ' + (index + 1) + ' is ' + quoted(blocker) + '. Give the reason in words, such as "It needs 6 points and 5 are left."');
    });
    checkOptionalWords(plan, 'cost', '2 of 5 points, 3 left');
    checkOptionalWords(plan, 'confirmLabel', 'Lift');
    checkOptionalWords(plan, 'cancelLabel', 'Not now');
    return {
      ...plan,
      lines: plan.lines.map((line) => ({ ...line, tone: line.tone || PLAN_DEFAULTS.tone })),
      blockers: [...blockers],
      confirmLabel: plan.confirmLabel || PLAN_DEFAULTS.confirmLabel,
      cancelLabel: plan.cancelLabel || PLAN_DEFAULTS.cancelLabel,
    };
  };

  /**
   * Whether the plan can be confirmed now: it has no blockers.
   * @param {Plan} plan
   * @returns {boolean}
   * @throws as planChecked does, for a malformed plan
   */
  const planCanConfirm = (plan) => planChecked(plan).blockers.length === 0;

  /** Words with the full stop at their end taken off, so several can sit inside one sentence. */
  const withoutFullStop = (words) => words.trim().replace(/\.+$/, '');

  /**
   * The one sentence a screen reader says for the whole plan: its title, each line, the cost, and whether it can be
   * confirmed or why not.
   * @param {Plan} plan
   * @returns {string}
   * @throws as planChecked does, for a malformed plan
   * @complexity O(lines + blockers) time
   * @example planSpoken({ title: 'Lift', lines: [{ label: 'Does', value: 'Lifts 3 stones' }], cost: '3 points' })
   *   // 'Lift: Does, Lifts 3 stones; cost, 3 points; ready to confirm.'
   */
  const planSpoken = (plan) => {
    const checked = planChecked(plan);
    const lineParts = checked.lines.map((line) => withoutFullStop(line.label) + ', ' + withoutFullStop(line.value));
    const costParts = checked.cost ? ['cost, ' + withoutFullStop(checked.cost)] : [];
    const verdict = checked.blockers.length ? 'cannot be confirmed: ' + checked.blockers.map(withoutFullStop).join(', ') : 'ready to confirm';
    return withoutFullStop(checked.title) + ': ' + [...lineParts, ...costParts, verdict].join('; ') + '.';
  };

  // ---- the plan-then-confirm flow -----------------------------------------------------------------------------

  /** The options planFlowStart takes, with what each means. */
  const FLOW_OPTIONS = Object.freeze({ confirmGuardMs: 'milliseconds after a plan is shown or amended, or after the last press of confirm, during which a confirm is refused' });

  /**
   * A flow with nothing planned.
   * @param {{confirmGuardMs?: number}} [options] `confirmGuardMs`: how long after a plan is shown or amended, or after the
   *   last press of confirm, a confirm is refused, milliseconds, 0 or more (default CONFIRM_GUARD_MS); 0 lets a confirm through at once
   * @returns {PlanFlowState}
   * @throws for an unknown option or a guard that is not a number of 0 or more
   * @complexity O(options) time: each option given is checked once
   * @example planFlowStart({ confirmGuardMs: 800 })
   */
  const planFlowStart = (options = {}) => {
    Object.keys(options).forEach((name) => {
      if (!(name in FLOW_OPTIONS)) throw new Error('Kit.uiLogic.planFlowStart: unknown option ' + quoted(name) + '. The options are: ' + Object.keys(FLOW_OPTIONS).join(', ') + '.');
    });
    const { confirmGuardMs = CONFIRM_GUARD_MS } = options;
    if (typeof confirmGuardMs !== 'number' || !Number.isFinite(confirmGuardMs) || confirmGuardMs < 0)
      throw new Error('Kit.uiLogic.planFlowStart: confirmGuardMs is ' + quoted(confirmGuardMs) + '. Give a number of milliseconds, 0 or more, or leave it out for ' + CONFIRM_GUARD_MS + '.');
    return { phase: 'idle', plan: null, shownAt: null, lastPressAt: null, guardMs: confirmGuardMs, refusal: null };
  };

  /** The words of each refusal, by reason. */
  const REFUSAL_WORDS = {
    'nothing-planned': () => 'Nothing is planned, so there is nothing to confirm or cancel.',
    blocked: (state) => 'It cannot be confirmed yet: ' + state.plan.blockers.map(withoutFullStop).join(', ') + '.',
    'too-soon': () => 'Pressed too soon after the plan was shown or changed, or after the press before it, so it was taken as part of a double tap. Wait a moment and press again to confirm.',
  };

  /** The state unchanged but for a refusal saying why. */
  const refused = (state, reason) => ({ ...state, refusal: { reason, words: REFUSAL_WORDS[reason](state) } });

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
      throw new Error('Kit.uiLogic.planFlowStep: the state is ' + quoted(state && state.phase) + ' in phase. Pass a state made by planFlowStart() or returned by an earlier planFlowStep.');
    const type = event && event.type;
    if (!Object.keys(FLOW_STEPS).includes(type)) throw new Error('Kit.uiLogic.planFlowStep: unknown event type ' + quoted(type) + '. Use one of ' + Object.keys(FLOW_STEPS).join(', ') + '.');
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) throw new Error('Kit.uiLogic.planFlowStep: `nowMs` must be the time now in milliseconds but got ' + quoted(nowMs) + '. Pass performance.now().');
    return FLOW_STEPS[type](state, event, nowMs);
  };

  Object.assign(Kit.uiLogic, {
    CONFIRM_GUARD_MS,
    amountStart,
    amountLast,
    amountStepped,
    amountForKey,
    amountEnds,
    amountRowOf,
    amountReasons,
    planChecked,
    planCanConfirm,
    planSpoken,
    planFlowStart,
    planFlowStep,
  });
})();
