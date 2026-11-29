/**
 * Page test of the plan screen (kit/plan-show.js): the confirm panel and the amount stepper, pressed and typed at the
 * way a person would, then read back from the page.
 *
 * Owns:  the checks of the `plan` screen: picking an act shows its plan; the stepper steps by key and by button and
 *        stops at its ends with the reason in words; a digit picks an amount; Confirm and Enter carry a plan out and
 *        the log says so; Cancel and Escape change nothing; a blocked plan cannot be confirmed by button or by Enter;
 *        a press too soon after a plan is shown does not confirm, and a double press confirms once; one choosable
 *        row shows no buttons; every button is a finger wide; nothing is wider than the window.
 * Does not own: the browser, the window sizes or the counting (tools/test-pages.js), or the pure rules
 *        (tools/test-plan.js).
 *
 * Run: node tools/test-pages.js --only plan [--shots <dir>]
 */
'use strict';

/** Smallest size of anything a finger presses, CSS pixels (the kit's --ui-hit). */
const MIN_HIT_PX = 44;
/** Room for a browser's rounding when a box is measured against the window, CSS pixels. */
const ROUNDING_PX = 0.5;
/**
 * The amounts the screen's made-up data leads to for Lift: the most points the pool can pay at the start, and the
 * amount the digit key picks.
 */
const LIFT = { mostPayable: 5, byDigit: 4 };
/** How long a forced press on a disabled button may take before it gives up, milliseconds. */
const FORCED_PRESS_MS = 2000;
/** How much longer than the confirm guard to wait before a press that should confirm, milliseconds: a loaded machine is slow to draw. */
const GUARD_MARGIN_MS = 300;

/** Everything the checks read from the screen, as plain data. */
const FACTS = `(() => {
  const one = (selector) => document.querySelector('.plan-show ' + selector);
  const all = (selector) => [...document.querySelectorAll('.plan-show ' + selector)];
  const words = (selector) => (one(selector) ? one(selector).textContent.replace(/\\s+/g, ' ').trim() : null);
  const spin = one('.ui-stepper-value[role="spinbutton"]');
  const isDisabled = (selector) => (one(selector) ? one(selector).disabled : null);
  return {
    hasPanel: Boolean(one('.ui-plan')),
    isEmpty: Boolean(one('.ui-empty')),
    title: words('.ui-plan-title'),
    amount: spin ? Number(spin.getAttribute('aria-valuenow')) : null,
    valueText: spin ? spin.getAttribute('aria-valuetext') : null,
    bounds: spin ? [Number(spin.getAttribute('aria-valuemin')), Number(spin.getAttribute('aria-valuemax'))] : null,
    shown: words('.ui-stepper-amount'),
    hasStepper: Boolean(one('.ui-stepper')),
    stepButtons: all('.ui-stepper .ui-button').length,
    downDisabled: isDisabled('.ui-stepper-down'),
    upDisabled: isDisabled('.ui-stepper-up'),
    why: all('.ui-stepper-why li').map((item) => item.textContent.trim()).join(' | ') || null,
    blockers: all('.ui-plan-blockers li').map((item) => item.textContent.trim()),
    confirmDisabled: isDisabled('.ui-plan-confirm'),
    log: all('.plan-show-log li').map((item) => item.textContent.trim()),
    pools: all('.plan-show-pools [role="img"]').map((pool) => pool.getAttribute('aria-label')),
    status: words('.plan-show-status'),
    spoken: words('.ui-plan .ui-visually-hidden'),
  };
})()`;

/** Every pressable thing on the screen smaller than a finger, and anything that reaches past the window's sides. */
const SIZES_AND_EDGES = `((least, rounding) => {
  const isShown = (element) => element.getClientRects().length > 0;
  const pressable = [...document.querySelectorAll('.plan-show button, .plan-show [role="option"], .plan-show [role="spinbutton"]')].filter(isShown);
  const small = pressable
    .map((element) => ({ element, box: element.getBoundingClientRect() }))
    .filter(({ box }) => box.width < least || box.height < least)
    .map(({ element, box }) => (element.className || element.getAttribute('role')) + ' ' + Math.round(box.width) + 'x' + Math.round(box.height));
  const outside = [...document.querySelectorAll('.plan-show *')]
    .filter(isShown)
    .map((element) => ({ element, box: element.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && (box.left < -rounding || box.right > innerWidth + rounding))
    .map(({ element, box }) => (element.className || element.tagName) + ' ' + Math.round(box.left) + '..' + Math.round(box.right));
  const panel = document.querySelector('.plan-show .ui-plan');
  const acts = document.querySelector('.plan-show-acts');
  const panelBox = panel.getBoundingClientRect();
  const actsBox = acts.getBoundingClientRect();
  const isOverlapping = panelBox.left < actsBox.right && actsBox.left < panelBox.right && panelBox.top < actsBox.bottom && actsBox.top < panelBox.bottom;
  return { pressed: pressable.length, small, outside, pageWidth: document.scrollingElement.scrollWidth, windowWidth: innerWidth, isOverlapping };
})(${MIN_HIT_PX}, ${ROUNDING_PX})`;

/**
 * Picks an act, presses Confirm in the same moment, and says how long that took: the press must come sooner than
 * the guard for the check to mean anything. It runs in the page (page.evaluate), not in node.
 */
const pickThenPressAtOnce = async (actName) => {
  const option = [...document.querySelectorAll('.plan-show-acts [role="option"]')].find((each) => each.textContent.includes(actName));
  const startedAt = performance.now();
  option.click();
  // The panel is drawn on the next turn of the page's work, so wait that long and no longer.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const confirmButton = document.querySelector('.plan-show .ui-plan-confirm');
  if (confirmButton) confirmButton.click();
  return { foundConfirm: Boolean(confirmButton), wasDisabled: confirmButton ? confirmButton.disabled : null, gapMs: performance.now() - startedAt };
};

/**
 * The presses and readings every section of the checks uses, made once for one page.
 * @param {{page: Object, settle: function(number=): Promise<void>, read: function(string): Promise<*>}} harness from tools/test-pages.js
 * @param {number} guardMs the confirm guard of the page, milliseconds
 */
const pressesFor = ({ page, settle, read }, guardMs) => ({
  facts: () => read(FACTS),
  waitPastGuard: () => settle(guardMs + GUARD_MARGIN_MS),
  spin: page.locator('.plan-show .ui-stepper-value[role="spinbutton"]'),
  confirmButton: page.locator('.plan-show .ui-plan-confirm'),
  pick: async (actName) => {
    await page.locator('.plan-show-acts [role="option"]', { hasText: actName }).first().click();
    await settle();
  },
  keys: async (...names) => {
    for (const name of names) await page.keyboard.press(name);
    await settle();
  },
  typed: async (text) => {
    await page.keyboard.type(text);
    await settle();
  },
  showPanel: async () => {
    const panel = page.locator('.plan-show .ui-plan');
    if (await panel.count()) await panel.scrollIntoViewIfNeeded();
  },
});

/** Nothing picked, then an act picked and its stepper stepped by key, by button and by digit. */
async function checkStepping({ page, check, shot, settle }, presses) {
  const { facts, pick, keys, typed, showPanel, spin } = presses;
  const atStart = await facts();
  check('before a pick the panel says nothing is planned', atStart.isEmpty && !atStart.hasPanel, atStart);
  check('the pools start full of what the first way of paying holds', atStart.pools[0] === 'Points: 5 of 7' && atStart.log.length === 0, atStart);
  await shot('start');

  await pick('Lift');
  const picked = await facts();
  check('picking an act shows its plan, with the stepper at the lowest amount', picked.title === 'Lift' && picked.amount === 1 && picked.hasStepper, picked);
  check('the stepper is a spinbutton with its value said in words and its bounds', picked.valueText === '1 point, 1 of 5 points, 4 left' && JSON.stringify(picked.bounds) === '[1,5]', picked);
  check('the plan is put in words for a screen reader', /^Lift: Does, Lifts 1 stone; Leaves, 4 of 7 points; cost, 1 of 5 points, 4 left; ready to confirm\.$/.test(picked.spoken || ''), picked.spoken);
  check('at the lowest amount the minus button is disabled and the plus is not', picked.downDisabled === true && picked.upDisabled === false, picked);
  await showPanel();
  await shot('picked');

  await spin.focus();
  await keys('ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp');
  const top = await facts();
  check('arrow keys step up and stop at the top amount that can be paid', top.amount === LIFT.mostPayable && top.upDisabled === true && top.downDisabled === false, top);
  check('at the top the reason the next amount cannot be chosen is shown in words', top.why === '6 points: only 5 left', top.why);
  await showPanel();
  await shot('top-end');

  await keys('Home');
  const home = await facts();
  await keys('End');
  const end = await facts();
  check('Home goes to the lowest amount and End to the highest that can be paid', home.amount === 1 && home.downDisabled === true && end.amount === LIFT.mostPayable, { home: home.amount, end: end.amount });

  await keys('Home');
  await page.locator('.plan-show .ui-stepper-up').click();
  await settle();
  const afterPlus = await facts();
  await spin.focus();
  await typed('+');
  const afterPlusKey = await facts();
  await typed('-');
  const afterMinusKey = await facts();
  check('the plus button, the + key and the - key each step one', afterPlus.amount === 2 && afterPlusKey.amount === 3 && afterMinusKey.amount === 2, [afterPlus.amount, afterPlusKey.amount, afterMinusKey.amount]);

  await typed(String(LIFT.byDigit));
  const byDigit = await facts();
  await typed('6');
  const byUnpayableDigit = await facts();
  check('a digit key picks that amount', byDigit.amount === LIFT.byDigit, byDigit.amount);
  check('a digit naming an amount that cannot be paid changes nothing', byUnpayableDigit.amount === LIFT.byDigit, byUnpayableDigit.amount);
}

/** Cancel and Escape drop the plan and spend nothing. */
async function checkCancelling({ page, check, settle }, presses) {
  const { facts, pick, keys, confirmButton } = presses;
  await page.locator('.plan-show .ui-plan-cancel').click();
  await settle();
  const cancelled = await facts();
  check('Cancel drops the plan and spends nothing', cancelled.isEmpty && cancelled.pools[0] === 'Points: 5 of 7' && cancelled.log.length === 0, cancelled);

  await pick('Mend');
  await confirmButton.focus();
  await keys('Escape');
  const escaped = await facts();
  check('Escape with the focus in the panel cancels and spends nothing', escaped.isEmpty && escaped.pools[0] === 'Points: 5 of 7' && escaped.log.length === 0, escaped);
}

/** Confirm carries a plan out; a press too soon after a plan is shown does not; a double press confirms once. */
async function checkConfirming({ page, check, shot, settle }, presses, guardMs) {
  const { facts, pick, typed, showPanel, spin, confirmButton, waitPastGuard } = presses;
  await pick('Lift');
  await spin.focus();
  await typed('3');
  await waitPastGuard();
  await confirmButton.click();
  await settle();
  const confirmed = await facts();
  check('Confirm carries the plan out: the pool drops and the log says so', confirmed.pools[0] === 'Points: 2 of 7' && confirmed.log[0] === 'Lifted 3 stones (3 points).', confirmed);
  check('after a confirm the same act is planned again, at an amount that can still be paid', confirmed.title === 'Lift' && confirmed.amount === 2, confirmed);
  await showPanel();
  await shot('confirmed');

  const fast = await page.evaluate(pickThenPressAtOnce, 'Mend');
  await settle();
  const afterFast = await facts();
  check('the fast press came sooner than the guard, so the check means something', fast.foundConfirm && fast.gapMs < guardMs, fast);
  check('a press on Confirm right after picking does not confirm, and says why', afterFast.log.length === 1 && afterFast.pools[0] === 'Points: 2 of 7' && /double tap/.test(afterFast.status || ''), afterFast);

  await waitPastGuard();
  await confirmButton.dblclick();
  await settle();
  const afterDouble = await facts();
  check('a fast double press on Confirm confirms once, not twice', afterDouble.log.length === 2 && afterDouble.log[0] === 'Mended the fence (2 points).' && afterDouble.pools[0] === 'Points: 0 of 7', afterDouble);
}

/** An act that cannot be paid says why and cannot be confirmed by button or by Enter. */
async function checkBlocked({ check, shot, settle }, presses) {
  const { facts, pick, keys, showPanel, spin, confirmButton } = presses;
  await pick('Heave');
  const blocked = await facts();
  check('an act that cannot be paid says why in words, and Confirm is disabled', blocked.blockers[0] === 'It needs at least 6 points, and none are left.' && blocked.confirmDisabled === true, blocked);
  check('its stepper has both buttons disabled and says why each amount cannot be chosen', blocked.downDisabled === true && blocked.upDisabled === true && blocked.why === '6 points: none left | 7 points: none left', blocked);
  await spin.focus();
  await keys('Enter');
  await confirmButton.click({ force: true, timeout: FORCED_PRESS_MS });
  await settle();
  const stillBlocked = await facts();
  check('a blocked plan is not confirmed by Enter or by pressing Confirm', stillBlocked.log.length === 2 && stillBlocked.pools[0] === 'Points: 0 of 7' && stillBlocked.title === 'Heave', stillBlocked);
  await showPanel();
  await shot('blocked');
}

/** The other way of paying: the same components read other rows; one choosable row; the screen's sizes and edges. */
async function checkCharges({ page, check, shot, settle, read }, presses) {
  const { facts, pick, keys, showPanel, spin, waitPastGuard } = presses;
  await page.locator('#plan-way-charges').click();
  await settle();
  const charges = await facts();
  check('the switch shows numbered charges: other rows, read by the same components', JSON.stringify(charges.pools) === JSON.stringify(['Level 1: 2 of 3', 'Level 2: 1 of 2', 'Level 3: 0 of 1']) && charges.isEmpty, charges);

  await pick('Flare');
  const single = await facts();
  check('with one choosable row the stepper shows that row and no buttons', single.hasStepper && single.stepButtons === 0 && single.shown === 'Level 2' && single.amount === null, single);
  check('and it still says why the other row cannot be chosen', single.why === 'Level 3: none left', single.why);
  await showPanel();
  await shot('single');

  await pick('Spark');
  await spin.focus();
  await keys('End');
  const sparkTop = await facts();
  check('End stops below the spent level, with its reason shown', sparkTop.amount === 2 && sparkTop.upDisabled === true && sparkTop.why === 'Level 3: none left', sparkTop);
  await showPanel();
  await shot('charges');

  const edges = await read(SIZES_AND_EDGES);
  check('every button, act and stepper is at least 44 by 44 CSS pixels', edges.pressed > 0 && edges.small.length === 0, edges.small);
  check('nothing is wider than the window', edges.pageWidth <= edges.windowWidth && edges.outside.length === 0, { pageWidth: edges.pageWidth, windowWidth: edges.windowWidth, outside: edges.outside.slice(0, 5) });
  check('the panel and the list of acts do not overlap', !edges.isOverlapping, edges.isOverlapping);

  await waitPastGuard();
  await spin.focus();
  await keys('Enter');
  const sparked = await facts();
  check('Enter in the stepper confirms a plan that can be paid', sparked.log[0] === 'Made a spark of strength 2 (Level 2).' && sparked.pools[1] === 'Level 2: 0 of 2', sparked);
  // Level 2 is now spent too, so level 1 is the only one left: the stepper shows it with no buttons.
  check('the spent level is passed over: the stepper moves to the nearest level left', sparked.shown === 'Level 1' && sparked.stepButtons === 0 && sparked.why === 'Level 2: none left', sparked);
  await showPanel();
  await shot('charges-confirmed');
}

module.exports = {
  screen: 'plan',
  checks: async (harness) => {
    const guardMs = await harness.read('Kit.uiLogic.CONFIRM_GUARD_MS');
    const presses = pressesFor(harness, guardMs);
    // Each section starts where the one before left the screen, so they run in this order.
    await checkStepping(harness, presses);
    await checkCancelling(harness, presses);
    await checkConfirming(harness, presses, guardMs);
    await checkBlocked(harness, presses);
    await checkCharges(harness, presses);
  },
};
