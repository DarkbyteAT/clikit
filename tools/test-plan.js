#!/usr/bin/env node
/**
 * Tests for kit/ui/plan-logic.js: the amount stepper's rules, the plan's checks and words, and the
 * plan-then-confirm flow with its guard against the second tap of a double tap.
 *
 * Run: node tools/test-plan.js
 *
 * The kit is loaded as a selection (ui/plan-logic and what it declares it needs), so a missing @needs fails here.
 * Prints one line a test, then "test-plan: N passed, M failed", and exits 1 when any test failed.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');

const Kit = load(['ui/plan-logic']);
const logic = Kit.uiLogic;

const tests = [];
const test = (name, body) => tests.push({ name, body });

/** Objects from the kit's sandbox are from another realm: compare them as JSON. */
const same = (actual, expected, what) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), what);

/** Asserts the call throws and its message matches, so a refusal names the function, the cause and the fix. */
const throwsNaming = (run, pattern, what) => {
  let message = null;
  try {
    run();
  } catch (error) {
    message = error.message;
  }
  assert.ok(message !== null, what + ': expected an error, but the call returned');
  assert.ok(pattern.test(message), what + ': the error "' + message + '" does not match ' + pattern);
};

/** A row as a caller would hand it in. */
const row = (amount, canChoose, why) => ({ amount, label: amount + ' points', cost: amount + ' of 5 points', canChoose, ...(why ? { why } : {}) });

/** A pool of 5 points spent in any amount from 1 to 7: 6 and 7 cannot be paid. */
const POOL = [row(1, true), row(2, true), row(3, true), row(4, true), row(5, true), row(6, false, 'only 5 left'), row(7, false, 'only 5 left')];
/** Numbered charges where level 2 is spent: the stepper passes over it. */
const CHARGES = [
  { amount: 1, label: 'Level 1', canChoose: true },
  { amount: 2, label: 'Level 2', canChoose: false, why: 'none left' },
  { amount: 3, label: 'Level 3', canChoose: true },
  { amount: 4, label: 'Level 4', canChoose: false, why: 'none left' },
];
const NONE_CHOOSABLE = [row(6, false, 'only 5 left'), row(7, false, 'only 5 left')];
const ONE_ROW = [row(2, true)];

// ---- the amount stepper -----------------------------------------------------------------------------------------

/** amountStart and amountLast: [rows, lowest, highest, what]. */
const END_CASES = [
  [POOL, 1, 5, 'a pool whose top rows cannot be paid'],
  [[row(1, false, 'spent'), row(2, true)], 2, 2, 'a first row that cannot be chosen is passed over'],
  [CHARGES, 1, 3, 'charges with spent levels between and above'],
  [[], null, null, 'no rows'],
  [NONE_CHOOSABLE, null, null, 'no row can be chosen'],
  [ONE_ROW, 2, 2, 'one row'],
];

test('amountStart and amountLast: the lowest and highest rows that can be chosen, null for no rows or none choosable', () => {
  END_CASES.forEach(([rows, lowest, highest, what]) => {
    assert.strictEqual(logic.amountStart(rows), lowest, 'amountStart, ' + what);
    assert.strictEqual(logic.amountLast(rows), highest, 'amountLast, ' + what);
  });
});

/** amountStepped: [rows, amount, direction, lands on, what]. */
const STEP_CASES = [
  [POOL, 2, 1, 3, 'up one'],
  [POOL, 2, -1, 1, 'down one'],
  [CHARGES, 1, 1, 3, 'level 2 is spent, so up from 1 lands on 3'],
  [CHARGES, 3, -1, 1, 'and down from 3 lands on 1'],
];

/** amountStepped at an end, where it stays: [rows, amount, direction, what]. */
const STAY_CASES = [
  [POOL, 1, -1, 'the bottom end'],
  [POOL, 5, 1, 'the top of what can be chosen, with rows above that cannot'],
  [CHARGES, 3, 1, 'level 4 is spent, so 3 is the top'],
  [ONE_ROW, 2, 1, 'one row, up'],
  [ONE_ROW, 2, -1, 'one row, down'],
  [[], 4, 1, 'no rows: nothing to step to'],
  [NONE_CHOOSABLE, 6, -1, 'no row can be chosen'],
  [POOL, 7, 1, 'an amount that cannot be paid with nothing payable above it'],
];

/** amountStepped from an amount that stopped being choosable: [rows, amount, direction, lands on, what]. */
const STOPPED_CASES = [
  [CHARGES, 2, 1, 3, 'the last level 2 charge went: up goes to 3'],
  [CHARGES, 2, -1, 1, 'the last level 2 charge went: down goes to 1'],
  [POOL, 7, -1, 5, 'at 7 of a pool that now holds 5: down goes to 5, the nearest that can be paid'],
];

test('amountStepped: one step either way, passing over rows that cannot be chosen', () => {
  STEP_CASES.forEach(([rows, amount, direction, landsOn, what]) => assert.strictEqual(logic.amountStepped(rows, amount, direction), landsOn, what));
});

test('amountStepped: at either end it stays', () => {
  STAY_CASES.forEach(([rows, amount, direction, what]) => assert.strictEqual(logic.amountStepped(rows, amount, direction), amount, what));
});

test('amountStepped: an amount that stopped being choosable moves to the nearest that can, in the direction asked', () => {
  STOPPED_CASES.forEach(([rows, amount, direction, landsOn, what]) => assert.strictEqual(logic.amountStepped(rows, amount, direction), landsOn, what));
});

/** amountStepped's refusals: [amount, direction, message pattern, what]. */
const STEP_REFUSALS = [
  [2, 2, /amountStepped: .*direction.*2.*\+1 or -1/, 'a step of 2'],
  [2, 0, /amountStepped: .*direction/, 'a step of 0'],
  [Number.NaN, 1, /amountStepped: .*amount.*NaN/, 'an amount that is not a number'],
];

test('amountStepped: refuses a direction that is not +1 or -1, or an amount that is not a number, naming the fix', () => {
  STEP_REFUSALS.forEach(([amount, direction, pattern, what]) => throwsNaming(() => logic.amountStepped(POOL, amount, direction), pattern, what));
});

/** Rows of every whole number from 1 to 20, all choosable: a stepper with a leap of 5. */
const STEPS_OF_ONE = Array.from({ length: 20 }, (_, index) => ({ amount: index + 1, label: String(index + 1), canChoose: true }));
/** A leap's rows with gaps and spent amounts in the way: [rows, amount, direction, by, lands on, what]. */
const LEAP_CASES = [
  [STEPS_OF_ONE, 10, 1, 5, 15, 'up by five'],
  [STEPS_OF_ONE, 10, -1, 5, 5, 'down by five'],
  [STEPS_OF_ONE, 1, 1, 5, 6, 'up by five from 1'],
  [STEPS_OF_ONE, 18, 1, 5, 20, 'a leap past the top lands on the highest that can be chosen'],
  [STEPS_OF_ONE, 3, -1, 5, 1, 'a leap below the start lands on the lowest that can be chosen'],
  [POOL, 1, 1, 5, 5, 'a leap past the last row that can be paid lands on it'],
  [POOL, 5, 1, 5, 5, 'a leap with nothing above stays'],
  [CHARGES, 1, 1, 2, 3, 'a leap over a spent row lands on the next that can be chosen'],
  [[{ amount: 1, label: '1', canChoose: true }, { amount: 8, label: '8', canChoose: true }, { amount: 12, label: '12', canChoose: true }], 1, 1, 5, 8, 'a leap between gaps lands on the first row at or past the target'],
  [[{ amount: 1, label: '1', canChoose: true }, { amount: 8, label: '8', canChoose: true }, { amount: 12, label: '12', canChoose: true }], 12, -1, 5, 1, 'and backwards on the first at or before it'],
];

test('amountStepped: a leap moves several rows at once, landing on a choosable row and clamping at the ends', () => {
  LEAP_CASES.forEach(([rows, amount, direction, by, landsOn, what]) => assert.strictEqual(logic.amountStepped(rows, amount, direction, by), landsOn, what));
  assert.strictEqual(logic.amountStepped(POOL, 2, 1), 3, 'leaving the leap out is still one row');
});

test('amountStepped: refuses a leap that is not a whole number of 1 or more, naming the fix', () => {
  [0, -2, 1.5, Number.NaN, '5', null].forEach((by) => {
    const pattern = /amountStepped: .*by.*fix: .*whole number/;
    throwsNaming(() => logic.amountStepped(POOL, 2, 1, by), pattern, 'a leap of ' + JSON.stringify(by));
  });
});

/** amountForKey: [rows, key, amount named, what]. */
const KEY_CASES = [
  [POOL, '3', 3, 'a row that can be chosen'],
  [POOL, '6', null, 'the row is there but cannot be chosen'],
  [POOL, '9', null, 'no row for 9'],
  [POOL, '0', null, 'no row for 0'],
  [[{ amount: 0, label: 'None', canChoose: true }], '0', 0, 'a row for 0 is named by 0'],
  [CHARGES, '2', null, 'a spent charge'],
  [POOL, 'a', null, 'not a digit'],
  [POOL, '12', null, 'two characters are not a key'],
  [POOL, 'ArrowUp', null, 'a named key'],
  [[], '1', null, 'no rows'],
];

test('amountForKey: a digit names an amount when that row can be chosen', () => {
  KEY_CASES.forEach(([rows, key, named, what]) => assert.strictEqual(logic.amountForKey(rows, key), named, what));
});

/** amountEnds: [rows, amount, can step down, can step up, what]. */
const ENDS_CASES = [
  [POOL, 1, false, true, 'the bottom'],
  [POOL, 3, true, true, 'the middle'],
  [POOL, 5, true, false, 'the top, rows beyond cannot be chosen'],
  [CHARGES, 3, true, false, 'level 4 is spent'],
  [ONE_ROW, 2, false, false, 'one row'],
  [[], 2, false, false, 'no rows'],
  [NONE_CHOOSABLE, 6, false, false, 'none choosable'],
  [CHARGES, 2, true, true, 'an amount that stopped being choosable can step both ways'],
];

test('amountEnds: which ways a step can still go', () => {
  ENDS_CASES.forEach(([rows, amount, canStepDown, canStepUp, what]) => same(logic.amountEnds(rows, amount), { canStepDown, canStepUp }, what));
});

test('amountRowOf: the row of an amount, or null', () => {
  assert.strictEqual(logic.amountRowOf(POOL, POOL[1].amount).label, POOL[1].label);
  assert.strictEqual(logic.amountRowOf(POOL, POOL[POOL.length - 1].amount + 1), null, 'above the last row');
  assert.strictEqual(logic.amountRowOf([], 1), null, 'no rows');
});

/** amountReasons: [rows, amount, the amounts explained, what]. */
const REASON_CASES = [
  [POOL, 5, [6], 'at the top: why the next one up cannot be chosen'],
  [POOL, 3, [], 'in the middle: nothing to explain'],
  [CHARGES, 3, [2, 4], 'both neighbours are spent'],
  [CHARGES, 2, [2], 'the amount itself stopped being choosable'],
  [[], 1, [], 'no rows'],
  [NONE_CHOOSABLE, 6, [6, 7], 'nothing can be chosen'],
];

test('amountReasons: the rows next to an amount, and the amount itself, that cannot be chosen', () => {
  REASON_CASES.forEach(([rows, amount, explained, what]) => same(logic.amountReasons(rows, amount).map((reason) => reason.amount), explained, what));
});

/** Rows the amount rules refuse: [rows, message pattern, what]. */
const ROW_REFUSALS = [
  ['rows', /amountStart: .*rows.* must be a list/, 'not a list'],
  [[{ amount: 1, label: '1', canChoose: 'yes' }], /amountStart: row 1 .*canChoose.*true or false/, 'canChoose is not a boolean'],
  [[{ amount: '1', label: '1', canChoose: true }], /amountStart: row 1 .*amount/, 'an amount that is text'],
  [[{ amount: 1, label: 3, canChoose: true }], /amountStart: row 1 .*label/, 'a label that is not text'],
  [[row(2, true), row(1, true)], /amountStart: row 2 .*lowest amount first/, 'rows out of order'],
  [[row(2, true), row(2, true)], /amountStart: row 2 .*lowest amount first/, 'two rows of one amount'],
  [[{ amount: 1, label: '1', canChoose: true, cost: 3 }], /amountStart: row 1 .*cost/, 'a cost that is not words'],
];

test('the amount rules refuse rows that are malformed or out of order, naming the row and the fix', () => {
  ROW_REFUSALS.forEach(([rows, pattern, what]) => throwsNaming(() => logic.amountStart(rows), pattern, what));
});

test('the amount rules never change the rows handed in', () => {
  const before = JSON.stringify(CHARGES);
  logic.amountStart(CHARGES);
  logic.amountStepped(CHARGES, CHARGES[1].amount, 1);
  logic.amountReasons(CHARGES, CHARGES[1].amount);
  assert.strictEqual(JSON.stringify(CHARGES), before);
});

// ---- the plan ----------------------------------------------------------------------------------------------------

const READY = { title: 'Lift', lines: [{ label: 'Does', value: 'Lifts 3 stones' }, { label: 'Leaves', value: '2 of 7 points', tone: 'warn' }], cost: '3 of 5 points, 2 left' };
const BLOCKED = { title: 'Heave', lines: [{ label: 'Does', value: 'Moves the cart' }], cost: '6 points', blockers: ['It needs 6 points and 5 are left.', 'The cart is stuck.'] };

test('planCanConfirm: true with no blockers or an empty list, false with any', () => {
  assert.strictEqual(logic.planCanConfirm(READY), true, 'no blockers field');
  assert.strictEqual(logic.planCanConfirm({ ...READY, blockers: [] }), true, 'an empty list');
  assert.strictEqual(logic.planCanConfirm(BLOCKED), false, 'two blockers');
  assert.strictEqual(logic.planCanConfirm({ ...READY, blockers: ['One reason.'] }), false, 'one blocker');
});

test('planChecked: fills the defaults and leaves the plan handed in as it was', () => {
  const before = JSON.stringify(READY);
  const checked = logic.planChecked(READY);
  assert.strictEqual(checked.confirmLabel, 'Confirm');
  assert.strictEqual(checked.cancelLabel, 'Cancel');
  same(checked.lines.map((line) => line.tone), ['plain', 'warn'], 'a line with no tone is plain; a given tone is kept');
  same(checked.blockers, [], 'no blockers is an empty list');
  assert.strictEqual(checked.cost, READY.cost);
  assert.strictEqual(JSON.stringify(READY), before, 'the plan handed in is unchanged');
  const named = logic.planChecked({ title: 'Go', lines: [], confirmLabel: 'Do it', cancelLabel: 'Not now' });
  assert.strictEqual(named.confirmLabel, 'Do it');
  assert.strictEqual(named.cancelLabel, 'Not now');
});

test('planChecked: refuses a malformed plan, naming the field and the fix', () => {
  throwsNaming(() => logic.planChecked(null), /planChecked: .*plan.*\{ title, lines \}/, 'no plan');
  throwsNaming(() => logic.planChecked({ lines: [] }), /planChecked: .*title/, 'no title');
  throwsNaming(() => logic.planChecked({ title: 'Go' }), /planChecked: .*lines.*list/, 'no lines');
  throwsNaming(() => logic.planChecked({ title: 'Go', lines: [{ label: 'Does' }] }), /planChecked: line 1 .*value/, 'a line with no value');
  throwsNaming(() => logic.planChecked({ title: 'Go', lines: [{ label: 'Does', value: 'x', tone: 'red' }] }), /planChecked: line 1 .*tone.*"red".*plain, good, warn, bad/, 'an unknown tone');
  throwsNaming(() => logic.planChecked({ title: 'Go', lines: [], blockers: 'stuck' }), /planChecked: .*blockers.*list/, 'blockers that are not a list');
  throwsNaming(() => logic.planChecked({ title: 'Go', lines: [], blockers: [7] }), /planChecked: blocker 1 .*text/, 'a blocker that is not text');
  throwsNaming(() => logic.planChecked({ title: 'Go', lines: [], cost: 3 }), /planChecked: .*cost/, 'a cost that is not words');
  throwsNaming(() => logic.planChecked({ title: 'Go', lines: [], confirmLabel: false }), /planChecked: .*confirmLabel/, 'a confirm label that is not text');
});

test('planSpoken: one sentence with the title, every line, the cost and whether it can be confirmed', () => {
  const ready = logic.planSpoken(READY);
  assert.strictEqual(ready, 'Lift: Does, Lifts 3 stones; Leaves, 2 of 7 points; cost, 3 of 5 points, 2 left; ready to confirm.');
  const blocked = logic.planSpoken(BLOCKED);
  assert.strictEqual(blocked, 'Heave: Does, Moves the cart; cost, 6 points; cannot be confirmed: It needs 6 points and 5 are left, The cart is stuck.');
  assert.strictEqual((blocked.match(/\./g) || []).length, 1, 'one sentence: the full stops inside the blockers are dropped');
  assert.strictEqual(logic.planSpoken({ title: 'Wait', lines: [] }), 'Wait: ready to confirm.', 'no lines and no cost');
});

// ---- the plan-then-confirm flow --------------------------------------------------------------------------------

const GUARD = logic.CONFIRM_GUARD_MS;
/** When the plan is shown in these tests, milliseconds: any time will do, as long as it is not 0. */
const SHOWN_AT = 10000;
/** The guard the approved rule uses, milliseconds. */
const APPROVED_GUARD_MS = 500;
/** A longer guard a page may choose, milliseconds. */
const LONG_GUARD_MS = 2000;
/** Long after the plan was shown: many guards later, milliseconds. */
const LONG_AFTER_MS = 60 * GUARD;

test('CONFIRM_GUARD_MS: the double-tap time is a named number of milliseconds, 500 as the approved rule', () => {
  assert.strictEqual(GUARD, APPROVED_GUARD_MS);
});

test('planFlowStart: nothing is planned', () => {
  same(logic.planFlowStart(), { phase: 'idle', plan: null, shownAt: null, lastPressAt: null, guardMs: GUARD, refusal: null, words: logic.PLAN_WORDS });
  assert.strictEqual(logic.planFlowStart({ confirmGuardMs: 0 }).guardMs, 0, 'a guard of 0 turns it off');
  throwsNaming(() => logic.planFlowStart({ confirmGuardMs: -1 }), /planFlowStart: .*confirmGuardMs.*-1/, 'a guard below 0');
  throwsNaming(() => logic.planFlowStart({ guard: LONG_GUARD_MS }), /planFlowStart: unknown option "guard".*confirmGuardMs/, 'a misspelt option');
});

/** A flow with READY proposed at SHOWN_AT. */
const proposed = (plan = READY, options) => logic.planFlowStep(logic.planFlowStart(options), { type: 'propose', plan }, SHOWN_AT);

test('propose: the plan is shown, checked, and timed', () => {
  const state = proposed();
  assert.strictEqual(state.phase, 'planned');
  assert.strictEqual(state.shownAt, SHOWN_AT);
  assert.strictEqual(state.plan.confirmLabel, 'Confirm', 'the plan is held with its defaults filled');
  assert.strictEqual(state.refusal, null);
});

test('confirm: just over the guard confirms; at the guard it confirms too', () => {
  const later = logic.planFlowStep(proposed(), { type: 'confirm' }, SHOWN_AT + GUARD + 1);
  assert.strictEqual(later.phase, 'confirmed');
  assert.strictEqual(later.refusal, null);
  assert.strictEqual(logic.planFlowStep(proposed(), { type: 'confirm' }, SHOWN_AT + GUARD).phase, 'confirmed', 'exactly the guard is not sooner than it');
});

test('confirm: just under the guard is refused; only the refusal and the time of the press change', () => {
  const before = proposed();
  const pressedAt = SHOWN_AT + GUARD - 1;
  const soon = logic.planFlowStep(before, { type: 'confirm' }, pressedAt);
  assert.strictEqual(soon.phase, 'planned');
  assert.strictEqual(soon.refusal.reason, 'too-soon');
  assert.ok(/double tap/.test(soon.refusal.words), soon.refusal.words);
  assert.strictEqual(soon.lastPressAt, pressedAt, 'a refused press is remembered');
  same({ ...soon, refusal: null, lastPressAt: null }, before, 'nothing but the refusal and the press changed');
  assert.strictEqual(before.refusal, null, 'the state handed in is unchanged');
  assert.strictEqual(before.lastPressAt, null, 'the state handed in keeps no press');
});

/**
 * The approved second-press rule, with a plan shown at 0 and a guard of 500 ms: a press may confirm only when 500 ms
 * have passed since the later of the plan being shown and the press before it, whether or not that press counted.
 * Each row is [pressed at, milliseconds; what the flow says].
 */
const TRIPLE_TAP = [
  [100, 'too-soon'],
  [550, 'too-soon'],
  [1050, 'confirmed'],
];
/** The same rule counted from a refused press at 100 ms: [pressed at, milliseconds; what the flow says; what it shows]. */
const AFTER_A_REFUSED_PRESS = [
  [599, 'too-soon', 'just under 500 ms after the press at 100'],
  [600, 'confirmed', 'exactly 500 ms after the press at 100'],
  [601, 'confirmed', 'just over 500 ms after the press at 100'],
];
/** A plan shown at 0 ms under the approved guard. */
const shownAtZero = () => logic.planFlowStep(logic.planFlowStart({ confirmGuardMs: APPROVED_GUARD_MS }), { type: 'propose', plan: READY }, 0);
/** What a confirm comes to: the refusal's reason, or the phase when it was not refused. */
const outcomeOf = (state) => (state.refusal ? state.refusal.reason : state.phase);

test('confirm: a triple tap is timed from each press, refused or not (shown at 0; presses at 100, 550, 1050)', () => {
  const outcomes = [];
  TRIPLE_TAP.reduce((state, [pressedAt]) => {
    const next = logic.planFlowStep(state, { type: 'confirm' }, pressedAt);
    outcomes.push(outcomeOf(next));
    assert.strictEqual(next.lastPressAt, pressedAt, 'the press at ' + pressedAt + ' is remembered');
    return next;
  }, shownAtZero());
  same(outcomes, TRIPLE_TAP.map(([, outcome]) => outcome), 'refused, refused, confirmed');
});

test('confirm: one press at exactly the guard after the plan was shown confirms (the accept arm)', () => {
  assert.strictEqual(outcomeOf(logic.planFlowStep(shownAtZero(), { type: 'confirm' }, APPROVED_GUARD_MS)), 'confirmed');
});

test('confirm: just under and just over the guard, counted from the last press rather than from the plan', () => {
  const [firstPressAt] = TRIPLE_TAP[0];
  const afterFirst = logic.planFlowStep(shownAtZero(), { type: 'confirm' }, firstPressAt);
  assert.strictEqual(outcomeOf(afterFirst), 'too-soon', 'the first press, 100 ms after the plan');
  AFTER_A_REFUSED_PRESS.forEach(([pressedAt, outcome, what]) => assert.strictEqual(outcomeOf(logic.planFlowStep(afterFirst, { type: 'confirm' }, pressedAt)), outcome, what));
});

test('confirm: the guard counts from the last amend, not from the first proposal', () => {
  const amendedAt = SHOWN_AT + 2 * GUARD;
  const amended = logic.planFlowStep(proposed(), { type: 'amend', plan: { ...READY, title: 'Lift more' } }, amendedAt);
  assert.strictEqual(amended.shownAt, amendedAt);
  assert.strictEqual(amended.plan.title, 'Lift more');
  assert.strictEqual(logic.planFlowStep(amended, { type: 'confirm' }, amendedAt + GUARD - 1).refusal.reason, 'too-soon', 'just under, after the amend');
  assert.strictEqual(logic.planFlowStep(amended, { type: 'confirm' }, amendedAt + GUARD + 1).phase, 'confirmed', 'just over, after the amend');
});

test('confirm: refused with blockers, however long after', () => {
  const state = logic.planFlowStep(proposed(BLOCKED), { type: 'confirm' }, SHOWN_AT + LONG_AFTER_MS);
  assert.strictEqual(state.phase, 'planned');
  assert.strictEqual(state.refusal.reason, 'blocked');
  assert.ok(state.refusal.words.includes('It needs 6 points and 5 are left'), state.refusal.words);
});

test('confirm: refused when nothing is planned, and a second confirm never confirms twice', () => {
  assert.strictEqual(logic.planFlowStep(logic.planFlowStart(), { type: 'confirm' }, SHOWN_AT).refusal.reason, 'nothing-planned');
  const done = logic.planFlowStep(proposed(), { type: 'confirm' }, SHOWN_AT + GUARD);
  const again = logic.planFlowStep(done, { type: 'confirm' }, SHOWN_AT + LONG_AFTER_MS);
  assert.strictEqual(again.phase, 'confirmed');
  assert.strictEqual(again.refusal.reason, 'nothing-planned');
});

test('confirm: the guard is an option, and 0 lets a confirm through at once', () => {
  assert.strictEqual(logic.planFlowStep(proposed(READY, { confirmGuardMs: 0 }), { type: 'confirm' }, SHOWN_AT).phase, 'confirmed');
  const long = proposed(READY, { confirmGuardMs: LONG_GUARD_MS });
  assert.strictEqual(logic.planFlowStep(long, { type: 'confirm' }, SHOWN_AT + LONG_GUARD_MS - 1).refusal.reason, 'too-soon');
  assert.strictEqual(logic.planFlowStep(long, { type: 'confirm' }, SHOWN_AT + LONG_GUARD_MS).phase, 'confirmed');
});

test('cancel: drops the plan; with nothing planned it is refused', () => {
  const cancelled = logic.planFlowStep(proposed(), { type: 'cancel' }, SHOWN_AT + 1);
  assert.strictEqual(cancelled.phase, 'cancelled');
  assert.strictEqual(logic.planFlowStep(cancelled, { type: 'confirm' }, SHOWN_AT + LONG_AFTER_MS).refusal.reason, 'nothing-planned', 'a cancelled plan cannot be confirmed');
  assert.strictEqual(logic.planFlowStep(logic.planFlowStart(), { type: 'cancel' }, SHOWN_AT).refusal.reason, 'nothing-planned');
});

test('amend: needs a plan to amend; propose works from any phase', () => {
  assert.strictEqual(logic.planFlowStep(logic.planFlowStart(), { type: 'amend', plan: READY }, SHOWN_AT).refusal.reason, 'nothing-planned');
  const cancelled = logic.planFlowStep(proposed(), { type: 'cancel' }, SHOWN_AT);
  assert.strictEqual(logic.planFlowStep(cancelled, { type: 'propose', plan: BLOCKED }, SHOWN_AT).phase, 'planned');
});

test('planFlowStep: refuses a bad event, a bad plan or a bad time, naming the fix', () => {
  const state = logic.planFlowStart();
  throwsNaming(() => logic.planFlowStep(state, { type: 'go' }, SHOWN_AT), /planFlowStep: unknown event type "go".*propose, amend, confirm, cancel/, 'an unknown event');
  throwsNaming(() => logic.planFlowStep(state, { type: 'propose' }, SHOWN_AT), /planChecked: .*plan/, 'a proposal with no plan');
  throwsNaming(() => logic.planFlowStep(state, { type: 'confirm' }), /planFlowStep: .*nowMs/, 'no time');
  throwsNaming(() => logic.planFlowStep({ phase: 'done' }, { type: 'confirm' }, SHOWN_AT), /planFlowStep: .*state.*planFlowStart/, 'a state not made by planFlowStart');
});

// ---- the limits: words from other players cannot freeze a page -------------------------------------------------

/** A run of dots that does not end the text, as long as the one that froze a page for 3.3 seconds with a pattern. */
const DOT_RUN = 40000;
/** How long trimming that text may take, milliseconds: a walk from the end takes well under one; the pattern took 3,300. */
const TRIM_WITHIN_MS = 50;
/** The most characters planSpoken may say for any plan drawn within PLAN_LIMITS: their lengths summed, with room for the joining words. */
const SPOKEN_MOST_CHARS = 5000;
/** The size of the plan in the security finding: a title of 5 MB and 200,000 lines. */
const HUGE = { titleChars: 5000000, lines: 200000 };
/** Rows handed to one stepper in the finding's spirit: far over the limit. */
const HUGE_ROWS = 100000;
/** The code point of a face character, which JavaScript stores as two units, and the range of the first of those two units. */
const TWO_UNIT_CHARACTER = 0x1f600;
const FIRST_HALF_CODES = { lowest: 0xd800, highest: 0xdbff };

/** withoutFullStops: [words, trimmed, what]. The accept arm: ordinary words come out right. */
const TRIM_CASES = [
  ['Lifts 3 stones.', 'Lifts 3 stones', 'one full stop'],
  ['Wait...', 'Wait', 'several full stops'],
  ['  Spaced out.  ', 'Spaced out', 'spaces around'],
  ['a. b', 'a. b', 'a full stop inside is kept'],
  ['v1.2', 'v1.2', 'a dot in a number is kept'],
  ['No stop', 'No stop', 'nothing to trim'],
  ['...', '', 'only dots'],
];

test('withoutFullStops: ordinary words lose only their closing full stops (the accept arm)', () => {
  TRIM_CASES.forEach(([words, trimmed, what]) => assert.strictEqual(logic.withoutFullStops(words), trimmed, what));
});

test('withoutFullStops: a long run of dots that does not end the text is trimmed in time in line with its length', () => {
  const words = '.'.repeat(DOT_RUN) + 'x';
  const startedAt = Date.now();
  const trimmed = logic.withoutFullStops(words);
  const tookMs = Date.now() - startedAt;
  assert.strictEqual(trimmed, words, 'nothing is trimmed: the text does not end in a dot');
  assert.ok(tookMs <= TRIM_WITHIN_MS, 'trimming ' + (DOT_RUN + 1) + ' characters took ' + tookMs + ' ms, more than ' + TRIM_WITHIN_MS);
});

test('the limits are a frozen table of whole numbers above 0, with the mark a cut text ends in', () => {
  const limits = logic.PLAN_LIMITS;
  assert.ok(Object.isFrozen(limits), 'a page cannot change them');
  Object.keys(limits).forEach((name) => assert.ok(Number.isInteger(limits[name]) && limits[name] > 0, name + ' is ' + limits[name]));
  assert.ok(typeof logic.CUT_MARK === 'string' && logic.CUT_MARK.length > 0, 'the mark is some words');
});

/** Text of an exact length. */
const textOf = (length) => 'w'.repeat(length);

/** Each text a plan carries: [limit name, the plan with that text, how to read it back from planChecked]. */
const PLAN_TEXTS = [
  ['longestTitle', (words) => ({ title: words, lines: [] }), (plan) => plan.title],
  ['longestLabel', (words) => ({ title: 'Lift', lines: [{ label: words, value: 'Lifts 2 stones' }] }), (plan) => plan.lines[0].label],
  ['longestValue', (words) => ({ title: 'Lift', lines: [{ label: 'Does', value: words }] }), (plan) => plan.lines[0].value],
  ['longestCost', (words) => ({ title: 'Lift', lines: [], cost: words }), (plan) => plan.cost],
  ['longestReason', (words) => ({ title: 'Lift', lines: [], blockers: [words] }), (plan) => plan.blockers[0]],
  ['longestButton', (words) => ({ title: 'Lift', lines: [], confirmLabel: words }), (plan) => plan.confirmLabel],
  ['longestButton', (words) => ({ title: 'Lift', lines: [], cancelLabel: words }), (plan) => plan.cancelLabel],
];

/** Each text a stepper row carries: [limit name, a row with that text, how to read it back]. */
const ROW_TEXTS = [
  ['longestLabel', (words) => ({ amount: 1, label: words, canChoose: true }), (each) => each.label],
  ['longestCost', (words) => ({ amount: 1, label: '1 point', cost: words, canChoose: true }), (each) => each.cost],
  ['longestReason', (words) => ({ amount: 1, label: '1 point', why: words, canChoose: false }), (each) => each.why],
];

/** Asserts a text at its limit is kept whole and one over is cut to the limit, ending in the mark. */
const keptAtAndCutOver = (limitName, readBack, what) => {
  const most = logic.PLAN_LIMITS[limitName];
  assert.strictEqual(readBack(textOf(most)), textOf(most), what + ' at ' + limitName + ' is kept whole');
  const over = readBack(textOf(most + 1));
  assert.strictEqual(over.length, most, what + ' one over ' + limitName + ' is cut to the limit');
  assert.ok(over.endsWith(logic.CUT_MARK), what + ' one over ' + limitName + ' ends in the mark, so a reader sees it was cut');
};

test('planChecked: each text at its limit is kept, and one character over is cut with the mark', () => {
  PLAN_TEXTS.forEach(([limitName, planWith, readBack], index) => {
    keptAtAndCutOver(limitName, (words) => readBack(logic.planChecked(planWith(words))), 'plan text ' + (index + 1));
  });
});

test('the amount rules: each text of a row at its limit is kept, and one character over is cut with the mark', () => {
  ROW_TEXTS.forEach(([limitName, rowWith, readBack], index) => {
    keptAtAndCutOver(limitName, (words) => readBack(logic.amountRowOf([rowWith(words)], 1)), 'row text ' + (index + 1));
  });
});

test('a cut never splits a character made of two units', () => {
  const most = logic.PLAN_LIMITS.longestTitle;
  const title = logic.planChecked({ title: 'ww' + String.fromCodePoint(TWO_UNIT_CHARACTER).repeat(most), lines: [] }).title;
  assert.ok(title.length <= most, 'within the limit');
  const beforeMark = title.slice(0, -logic.CUT_MARK.length);
  const lastCode = beforeMark.charCodeAt(beforeMark.length - 1);
  assert.ok(lastCode < FIRST_HALF_CODES.lowest || lastCode > FIRST_HALF_CODES.highest, 'no half character before the mark');
});

/** Each list with a limit: [limit name, the thing at a count, the check that refuses one over, the error]. */
const COUNT_LIMITS = [
  ['mostLines', (count) => ({ title: 'Lift', lines: Array.from({ length: count }, (_, index) => ({ label: 'Line ' + index, value: 'v' })) }), logic.planChecked, /planChecked: `lines` holds \d+, more than the most of \d+ \(PLAN_LIMITS.mostLines\); fix: sum them up.*planDrawn/],
  ['mostBlockers', (count) => ({ title: 'Lift', lines: [], blockers: Array.from({ length: count }, () => 'The same reason.') }), logic.planChecked, /planChecked: `blockers` holds \d+, more than the most of \d+ \(PLAN_LIMITS.mostBlockers\)/],
  ['mostRows', (count) => Array.from({ length: count }, (_, index) => row(index + 1, true)), logic.amountStart, /amountStart: `rows` holds \d+, more than the most of \d+ \(PLAN_LIMITS.mostRows\).*amountRowsDrawn/],
];

test('the checks a page calls: each list at its limit passes, and one over is refused naming the limit and the fix', () => {
  COUNT_LIMITS.forEach(([limitName, atCount, checkOf, refusal]) => {
    const most = logic.PLAN_LIMITS[limitName];
    checkOf(atCount(most));
    throwsNaming(() => checkOf(atCount(most + 1)), refusal, limitName + ' one over');
  });
});

test('planDrawn: too many lines or blockers are kept to the limit, saying how many were left out; at the limit nothing changes', () => {
  const { mostLines, mostBlockers } = logic.PLAN_LIMITS;
  const [linesLimit, blockersLimit] = COUNT_LIMITS;
  same(logic.planDrawn(linesLimit[1](mostLines)), logic.planChecked(linesLimit[1](mostLines)), 'lines at the limit');
  const lines = logic.planDrawn(linesLimit[1](mostLines + 2)).lines;
  assert.strictEqual(lines.length, mostLines, 'lines kept to the limit');
  same(lines[mostLines - 1], { label: 'More', value: '3 more lines not shown', tone: 'plain' }, 'the last line says how many were left out');
  const blocked = logic.planDrawn(blockersLimit[1](mostBlockers + 1));
  assert.strictEqual(blocked.blockers.length, mostBlockers, 'blockers kept to the limit');
  assert.strictEqual(blocked.blockers[mostBlockers - 1], 'And 2 more reasons.', 'the last blocker says how many were left out');
  assert.strictEqual(logic.planCanConfirm(blocked), false, 'a plan with too many blockers stays blocked');
});

test('amountRowsDrawn: too many rows are kept to the limit, saying how many were left out; at the limit nothing is left out', () => {
  const { mostRows } = logic.PLAN_LIMITS;
  const rowsAt = (count) => COUNT_LIMITS[2][1](count);
  same(logic.amountRowsDrawn(rowsAt(mostRows)), { rows: rowsAt(mostRows), leftOut: 0 }, 'rows at the limit');
  const drawn = logic.amountRowsDrawn(rowsAt(mostRows + 1));
  assert.strictEqual(drawn.rows.length, mostRows, 'rows kept to the limit');
  assert.strictEqual(drawn.leftOut, 1, 'one left out');
  assert.strictEqual(logic.amountLast(drawn.rows), mostRows, 'the rows drawn are the lowest, and the amount rules take them');
});

test('the plan in the finding (a 5 MB title, 200,000 lines, a long run of dots) is drawn and spoken in bounded size', () => {
  const huge = {
    title: textOf(HUGE.titleChars),
    lines: Array.from({ length: HUGE.lines }, () => ({ label: 'Line', value: '.'.repeat(DOT_RUN) + 'x' })),
    blockers: ['.'.repeat(DOT_RUN) + 'x'],
  };
  const drawn = logic.planDrawn(huge);
  assert.strictEqual(drawn.title.length, logic.PLAN_LIMITS.longestTitle, 'the title is cut');
  assert.strictEqual(drawn.lines.length, logic.PLAN_LIMITS.mostLines, 'the lines are kept to the limit');
  const spoken = logic.planSpoken(drawn);
  assert.ok(spoken.length <= SPOKEN_MOST_CHARS, 'the spoken text is ' + spoken.length + ' characters');
  const shown = logic.planFlowStep(logic.planFlowStart(), { type: 'propose', plan: drawn }, SHOWN_AT);
  const pressed = logic.planFlowStep(shown, { type: 'confirm' }, LONG_AFTER_MS);
  assert.ok(pressed.refusal.words.length <= SPOKEN_MOST_CHARS, 'the refusal says the long blocker, cut');
  const manyRows = logic.amountRowsDrawn(COUNT_LIMITS[2][1](HUGE_ROWS));
  assert.strictEqual(manyRows.leftOut, HUGE_ROWS - logic.PLAN_LIMITS.mostRows, 'the rows past the limit are counted');
});

test('planFlowStart: an option name only an object inherits is refused like any unknown name', () => {
  ['toString', 'constructor', 'hasOwnProperty'].forEach((name) => {
    throwsNaming(() => logic.planFlowStart({ [name]: 1 }), new RegExp('planFlowStart: unknown option "' + name + '"; fix: use one of confirmGuardMs'), name);
  });
});

// ---- a game's own words and lower limits ----------------------------------------------------------------------

/** A low limit a caller sets for one stepper or panel, and a count of rows left out, as used below. */
const LOW_LIMIT = 3;
const MANY_LEFT_OUT = 3;
/** A plan that can be confirmed, with more lines than a low limit keeps. */
const FOUR_LINES = { title: 'Lift', lines: ['One', 'Two', 'Three', 'Four'].map((label) => ({ label, value: 'v' })), cost: '2 points' };

test('planWords: with nothing handed in, the kit\'s words, frozen', () => {
  same(logic.planWords(), logic.PLAN_WORDS, 'the kit\'s words');
  assert.ok(Object.isFrozen(logic.PLAN_WORDS) && Object.isFrozen(logic.planWords({ spokenReady: 'all set' })), 'neither can be changed');
});

test('planWords: a caller\'s words are used, and a word it leaves out keeps the kit\'s', () => {
  const words = logic.planWords({ spokenReady: 'all set' });
  assert.strictEqual(words.spokenReady, 'all set', 'the caller\'s word');
  assert.strictEqual(words.costLabel, logic.PLAN_WORDS.costLabel, 'a word left out keeps the kit\'s');
});

test('the caller\'s words reach what is said, what is drawn and what the flow refuses with', () => {
  assert.ok(logic.planSpoken(FOUR_LINES, { words: { spokenReady: 'all set', spokenCost: 'price' } }).endsWith('; price, 2 points; all set.'), 'planSpoken');
  assert.ok(logic.planSpoken(FOUR_LINES).endsWith('; cost, 2 points; ready to confirm.'), 'and the kit\'s words when none are handed in');
  const drawn = logic.planDrawn(FOUR_LINES, { limits: { mostLines: 2 }, words: { moreLinesLabel: 'Also', moreLines: '{count} lines hidden' } });
  same(drawn.lines[1], { label: 'Also', value: '3 lines hidden', tone: 'plain' }, 'planDrawn, many left out');
  const blocked = logic.planDrawn({ ...FOUR_LINES, blockers: ['a', 'b', 'c'] }, { limits: { mostBlockers: 2 }, words: { moreReasons: 'Plus {count} reasons.' } });
  assert.strictEqual(blocked.blockers[1], 'Plus 2 reasons.', 'planDrawn, reasons left out');
  const flow = logic.planFlowStart({ words: { refusedTooSoon: 'Slow down.', refusedBlocked: 'Not yet' } });
  const shown = logic.planFlowStep(flow, { type: 'propose', plan: READY }, SHOWN_AT);
  assert.strictEqual(logic.planFlowStep(shown, { type: 'confirm' }, SHOWN_AT).refusal.words, 'Slow down.', 'a refusal too soon');
  const shownBlocked = logic.planFlowStep(flow, { type: 'propose', plan: { title: 'Heave', lines: [], blockers: ['It needs 6 points.'] } }, SHOWN_AT);
  assert.strictEqual(logic.planFlowStep(shownBlocked, { type: 'confirm' }, LONG_AFTER_MS).refusal.words, 'Not yet: It needs 6 points.', 'a refusal while blocked');
});

test('amountsLeftOut: the words for rows left out, one or many, the caller\'s or the kit\'s', () => {
  assert.strictEqual(logic.amountsLeftOut(1, logic.planWords({ oneMoreAmount: 'one hidden' })), 'one hidden', 'the caller\'s word for one');
  assert.strictEqual(logic.amountsLeftOut(MANY_LEFT_OUT, logic.planWords({ moreAmounts: '{count} hidden' })), '3 hidden', 'the caller\'s word for many');
  assert.strictEqual(logic.amountsLeftOut(1), '1 more amount is not shown.', 'the kit\'s for one');
  assert.strictEqual(logic.amountsLeftOut(MANY_LEFT_OUT), '3 more amounts are not shown.', 'the kit\'s for many');
});

test('the stepper\'s leap words hold a count, and planCounted puts the count in', () => {
  const words = logic.planWords();
  assert.ok(words.stepUpBy.includes('{count}') && words.stepDownBy.includes('{count}'), 'the kit\'s leap words count the leap');
  assert.strictEqual(logic.planCounted(words.stepUpBy, 5), words.stepUpBy.replace('{count}', '5'));
  assert.strictEqual(logic.planCounted('{count} left', 3), '3 left');
  assert.strictEqual(logic.planWords({ stepUpBy: 'up {count}' }).stepUpBy, 'up {count}', 'a caller\'s leap word is kept');
  throwsNaming(() => logic.planWords({ stepUpBy: 'up' }), /planWords: `stepUpBy` is "up"; fix: put \{count\} where the number goes/, 'a leap word with no place for the count');
});

/** Words planWords refuses: [the words, the error, what]. */
const WORD_REFUSALS = [
  [{ readyy: 'x' }, /planWords: unknown word "readyy"; fix: use one of blankText, costLabel, /, 'an unknown name'],
  [{ toString: 'x' }, /planWords: unknown word "toString"/, 'a name only an object inherits'],
  [{ spokenReady: 5 }, /planWords: `spokenReady` is 5; fix: give plain text of 1 to \d+ characters/, 'not text'],
  [{ spokenReady: '  ' }, /planWords: `spokenReady` is " {2}"/, 'blank'],
  [{ moreLines: 'some lines hidden' }, /planWords: `moreLines` is "some lines hidden"; fix: put \{count\} where the number goes/, 'a count with nowhere to go'],
  ['words', /planWords: the words must be a table of names and text but got "words"/, 'not a table'],
];

test('planWords: an unknown name, a word that is not plain text, or a count with nowhere to go is refused, naming the fix', () => {
  WORD_REFUSALS.forEach(([words, refusal, what]) => throwsNaming(() => logic.planWords(words), refusal, what));
});

test('planWords: a word at the longest allowed passes, and one character over is refused', () => {
  const longest = logic.PLAN_WORDS_LONGEST;
  assert.strictEqual(logic.planWords({ spokenReady: textOf(longest) }).spokenReady.length, longest, 'at the longest');
  throwsNaming(() => logic.planWords({ spokenReady: textOf(longest + 1) }), /planWords: `spokenReady` is "w+…"; fix: give plain text of 1 to \d+ characters/, 'one over');
});

test('planLimits: with nothing handed in, the kit\'s limits; a caller lowers one and keeps the rest', () => {
  same(logic.planLimits(), logic.PLAN_LIMITS, 'the kit\'s limits');
  const limits = logic.planLimits({ mostRows: LOW_LIMIT });
  assert.strictEqual(limits.mostRows, LOW_LIMIT, 'lowered');
  assert.strictEqual(limits.mostLines, logic.PLAN_LIMITS.mostLines, 'the rest kept');
});

test('a lower limit reaches the rows a stepper draws and the texts a plan keeps', () => {
  const drawn = logic.amountRowsDrawn(POOL, { limits: { mostRows: LOW_LIMIT } });
  assert.strictEqual(drawn.rows.length, LOW_LIMIT, 'three rows drawn');
  assert.strictEqual(drawn.leftOut, POOL.length - LOW_LIMIT, 'the rest counted as left out');
  const cutRow = logic.amountRowsDrawn([row(1, true)], { limits: { longestLabel: 4 } }).rows[0].label;
  assert.ok(cutRow.length === 4 && cutRow.endsWith(logic.CUT_MARK), 'a row label cut to a lower limit');
  const title = logic.planChecked({ title: textOf(20), lines: [] }, { limits: { longestTitle: 10 } }).title;
  assert.ok(title.length === 10 && title.endsWith(logic.CUT_MARK), 'a title cut to a lower limit');
  throwsNaming(() => logic.planChecked(FOUR_LINES, { limits: { mostLines: LOW_LIMIT } }), /planChecked: `lines` holds 4, more than the most of 3 \(limits\.mostLines\)/, 'planChecked refuses past a lowered limit');
});

test('planLimits: each limit from the lowest to the kit\'s passes, and one past either end is refused', () => {
  Object.keys(logic.PLAN_LIMITS).forEach((name) => {
    const lowest = logic.PLAN_LIMITS_LOWEST[name];
    const highest = logic.PLAN_LIMITS[name];
    assert.strictEqual(logic.planLimits({ [name]: lowest })[name], lowest, name + ' at its lowest');
    assert.strictEqual(logic.planLimits({ [name]: highest })[name], highest, name + ' at the kit\'s');
    const refusal = new RegExp('planLimits: `' + name + '` is \\S+; fix: give a whole number from ' + lowest + ' to ' + highest);
    throwsNaming(() => logic.planLimits({ [name]: lowest - 1 }), refusal, name + ' one under');
    throwsNaming(() => logic.planLimits({ [name]: highest + 1 }), refusal, name + ' one over: a limit can be lowered, not raised');
  });
});

test('planLimits and the drawing options: a fraction, an unknown name or an unknown option is refused', () => {
  throwsNaming(() => logic.planLimits({ mostRows: 2.5 }), /planLimits: `mostRows` is 2\.5; fix: give a whole number/, 'a fraction');
  throwsNaming(() => logic.planLimits({ toString: 1 }), /planLimits: unknown limit "toString"; fix: use one of mostLines, /, 'an inherited name');
  throwsNaming(() => logic.planDrawn(FOUR_LINES, { colour: 'red' }), /planDrawn: unknown option "colour"; fix: use one of words, limits/, 'an unknown option');
  throwsNaming(() => logic.planFlowStart({ words: { readyy: 'x' } }), /planWords: unknown word "readyy"/, 'the flow checks its words');
});

// ---- blank and long text from players, the size of an error, and the kit's form of an error -----------------

/** A value far longer than an error may quote, characters. */
const HUGE_VALUE_CHARS = 1000000;
/** Room in an error for its own words around the value it quotes, characters. */
const ERROR_WORDS_ROOM = 600;

test('blank text a player may have typed gets the stand-in from PLAN_WORDS, and the plan still draws', () => {
  const blank = logic.PLAN_WORDS.blankText;
  const plan = logic.planChecked({ title: '  ', lines: [{ label: '', value: ' ' }], cost: '', blockers: [' '], confirmLabel: ' ', cancelLabel: '' });
  assert.strictEqual(plan.title, blank, 'the title');
  same(plan.lines[0], { label: blank, value: blank, tone: 'plain' }, 'a line');
  assert.strictEqual(plan.cost, blank, 'the cost');
  same(plan.blockers, [blank], 'a reason, so the plan stays blocked');
  assert.strictEqual(plan.confirmLabel, 'Confirm', 'a blank button keeps the kit\'s word for it');
  assert.strictEqual(plan.cancelLabel, 'Cancel', 'and so does the other');
  const blankRow = logic.amountRowOf([{ amount: 1, label: ' ', cost: '', why: '', canChoose: false }], 1);
  same([blankRow.label, blankRow.cost, blankRow.why], [blank, blank, blank], 'a row\'s label, cost and why');
});

test('a game\'s own stand-in for blank text is used where it draws', () => {
  const words = { blankText: 'Nothing said' };
  assert.strictEqual(logic.planDrawn({ title: 'Lift', lines: [], blockers: [''] }, { words }).blockers[0], 'Nothing said', 'planDrawn');
  assert.strictEqual(logic.amountRowsDrawn([{ amount: 1, label: '', canChoose: true }], { words }).rows[0].label, 'Nothing said', 'amountRowsDrawn');
});

test('ordinary text is kept as it was (the accept arm beside the stand-in)', () => {
  const plan = logic.planChecked(READY);
  assert.strictEqual(plan.title, READY.title, 'the title');
  same(plan.lines.map((line) => line.value), READY.lines.map((line) => line.value), 'the values');
  assert.strictEqual(logic.amountRowOf(POOL, 2).label, '2 points', 'a row label');
});

/** A developer's mistakes, still refused: [the call, the error, what]. */
const MISTAKES = [
  [() => logic.planChecked({ title: 5, lines: [] }), /planChecked: `title` is 5; fix: /, 'a title that is not text'],
  [() => logic.planChecked({ lines: [] }), /planChecked: `title` is undefined; fix: /, 'no title'],
  [() => logic.planChecked({ title: 'Go', lines: [{ label: 'Does', value: null }] }), /planChecked: line 1 .*value null; fix: /, 'a value that is not text'],
  [() => logic.amountStart([{ amount: 1, label: 3, canChoose: true }]), /amountStart: row 1 of `rows` has the label 3; fix: /, 'a row label that is not text'],
  [() => logic.amountStart([{ amount: 1, label: '1', why: 4, canChoose: false }]), /amountStart: row 1 of `rows` has the why 4; fix: /, 'a why that is not text'],
];

test('a developer\'s mistake (a wrong type, a missing field) is still refused', () => {
  MISTAKES.forEach(([call, refusal, what]) => throwsNaming(call, refusal, what));
});

/** Calls that refuse a value far too long to quote whole: [the call, what]. */
const HUGE_REFUSALS = [
  [() => logic.planChecked({ title: 'x', lines: 'a'.repeat(HUGE_VALUE_CHARS) }), 'lines that are a long text'],
  [() => logic.planWords({ spokenReady: 'a'.repeat(HUGE_VALUE_CHARS) }), 'a word far too long'],
  [() => logic.amountStart('a'.repeat(HUGE_VALUE_CHARS)), 'rows that are a long text'],
  [() => logic.planFlowStep(logic.planFlowStart(), { type: 'a'.repeat(HUGE_VALUE_CHARS) }, SHOWN_AT), 'an event type that is a long text'],
];

/** The message of a call that throws, or null. */
const messageOf = (call) => {
  try {
    call();
  } catch (error) {
    return error.message;
  }
  return null;
};

test('an error quotes at most PLAN_ERROR_VALUE_MOST characters of a value, cut with the mark', () => {
  const most = logic.PLAN_ERROR_VALUE_MOST;
  HUGE_REFUSALS.forEach(([call, what]) => {
    const message = messageOf(call);
    assert.ok(message !== null, what + ': refused');
    assert.ok(message.length <= most + ERROR_WORDS_ROOM, what + ': the message is ' + message.length + ' characters');
    assert.ok(message.includes(logic.CUT_MARK), what + ': the quoted value shows it was cut');
  });
});

test('a short value is quoted whole in an error (the accept arm)', () => {
  assert.ok(messageOf(() => logic.planChecked({ title: 'x', lines: 'abc' })).includes('"abc"'), 'the whole value');
});

/** Every kind of refusal, beside a call that is accepted: [the refused call, the accepted call, what]. */
const FORMS = [
  [() => logic.amountStart('rows'), () => logic.amountStart([]), 'rows not a list'],
  [() => logic.amountStart([row(2, true), row(1, true)]), () => logic.amountStart([row(1, true), row(2, true)]), 'rows out of order'],
  [() => logic.amountStart([{ amount: 'x', label: '1', canChoose: true }]), () => logic.amountStart([row(1, true)]), 'a row'],
  [() => logic.amountStart(Array.from({ length: logic.PLAN_LIMITS.mostRows + 1 }, (_, index) => row(index + 1, true))), () => logic.amountStart(POOL), 'too many rows'],
  [() => logic.amountStepped(POOL, Number.NaN, 1), () => logic.amountStepped(POOL, 1, 1), 'an amount'],
  [() => logic.amountStepped(POOL, 1, 2), () => logic.amountStepped(POOL, 1, -1), 'a direction'],
  [() => logic.planChecked(null), () => logic.planChecked(READY), 'no plan'],
  [() => logic.planChecked({ title: 'Go' }), () => logic.planChecked({ title: 'Go', lines: [] }), 'no lines'],
  [() => logic.planChecked({ title: 'Go', lines: [3] }), () => logic.planChecked({ title: 'Go', lines: [{ label: 'a', value: 'b' }] }), 'a line'],
  [() => logic.planChecked({ title: 'Go', lines: [{ label: 'a', value: 'b', tone: 'red' }] }), () => logic.planChecked({ title: 'Go', lines: [{ label: 'a', value: 'b', tone: 'bad' }] }), 'a tone'],
  [() => logic.planChecked({ title: 'Go', lines: [], blockers: 'x' }), () => logic.planChecked({ title: 'Go', lines: [], blockers: ['x'] }), 'blockers'],
  [() => logic.planChecked({ title: 'Go', lines: [], cost: 3 }), () => logic.planChecked({ title: 'Go', lines: [], cost: '3' }), 'a cost'],
  [() => logic.planWords('x'), () => logic.planWords({}), 'words not a table'],
  [() => logic.planWords({ nope: 'x' }), () => logic.planWords({ costLabel: 'x' }), 'an unknown word'],
  [() => logic.planWords({ costLabel: 3 }), () => logic.planWords({ costLabel: 'Price' }), 'a word'],
  [() => logic.planWords({ moreLines: 'many' }), () => logic.planWords({ moreLines: '{count} more' }), 'a count with nowhere to go'],
  [() => logic.planLimits({ mostRows: 0 }), () => logic.planLimits({ mostRows: 1 }), 'a limit'],
  [() => logic.planDrawn(READY, { colour: 1 }), () => logic.planDrawn(READY, {}), 'an option'],
  [() => logic.planDrawn(READY, 'x'), () => logic.planDrawn(READY), 'options not a table'],
  [() => logic.planFlowStart({ nope: 1 }), () => logic.planFlowStart({}), 'a flow option'],
  [() => logic.planFlowStart({ confirmGuardMs: -1 }), () => logic.planFlowStart({ confirmGuardMs: 0 }), 'a guard'],
  [() => logic.planFlowStep({ phase: 'x' }, { type: 'cancel' }, SHOWN_AT), () => logic.planFlowStep(logic.planFlowStart(), { type: 'cancel' }, SHOWN_AT), 'a state'],
  [() => logic.planFlowStep(logic.planFlowStart(), { type: 'go' }, SHOWN_AT), () => logic.planFlowStep(logic.planFlowStart(), { type: 'cancel' }, SHOWN_AT), 'an event'],
  [() => logic.planFlowStep(logic.planFlowStart(), { type: 'cancel' }), () => logic.planFlowStep(logic.planFlowStart(), { type: 'cancel' }, SHOWN_AT), 'a time'],
];

test('every refusal is written the kit\'s way: the function, the cause, then "; fix: " and what to do', () => {
  FORMS.forEach(([refused, accepted, what]) => {
    accepted();
    throwsNaming(refused, /^Kit\.uiLogic\.[A-Za-z]+: [\s\S]*; fix: [a-z]/, what);
    const message = messageOf(refused);
    assert.ok(!/\. (Give|Pass|Use|Hand|Sum|Leave|The \w+ are)/.test(message), what + ': no sentence after the cause in the old form: ' + message);
  });
});

test('a blocked plan pressed at once says it is blocked, not too soon; a ready plan pressed at once says too soon', () => {
  const blocked = logic.planFlowStep(logic.planFlowStart(), { type: 'propose', plan: BLOCKED }, SHOWN_AT);
  assert.strictEqual(logic.planFlowStep(blocked, { type: 'confirm' }, SHOWN_AT).refusal.reason, 'blocked', 'the reason a person can act on comes first');
  const ready = logic.planFlowStep(logic.planFlowStart(), { type: 'propose', plan: READY }, SHOWN_AT);
  assert.strictEqual(logic.planFlowStep(ready, { type: 'confirm' }, SHOWN_AT).refusal.reason, 'too-soon', 'the accept arm: with no blocker it is the guard');
});

// ---- runner --------------------------------------------------------------------------------------------------------

let failed = 0;
tests.forEach(({ name, body }) => {
  try {
    body();
    console.log('ok    ' + name);
  } catch (error) {
    failed++;
    console.log('FAIL  ' + name + '\n      ' + error.message);
  }
});
console.log('test-plan: ' + (tests.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
