/**
 * Page test of the plan screen (kit/plan-show.js): the confirm panel and the amount stepper, pressed and typed at the
 * way a person would, then read back from the page.
 *
 * Owns:  the checks of the `plan` screen: picking an act shows its plan; the stepper steps by key and by button and
 *        stops at its ends with the reason in words; a digit picks an amount; Confirm and Enter carry a plan out and
 *        the log says so; Cancel and Escape change nothing; a blocked plan cannot be confirmed by button or by Enter;
 *        a press too soon after a plan is shown does not confirm, and a double press confirms once; Enter on Cancel
 *        cancels, and after a Cancel the focus is back on the act; the focus stays in the stepper at its end; left and
 *        right step and a held modifier key is the browser's; one choosable
 *        row shows no buttons; every button is a finger wide; nothing is wider than the window; an oversize plan
 *        (a 5 MB title, 200,000 lines, too many rows, two identical blockers) draws within the kit's limits.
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
/**
 * The oversize plan the page draws, as in the security finding: a title of 5 MB, 200,000 lines whose values are a long
 * run of dots that does not end the text, and a stepper with 150 rows (50 over the kit's most of 100).
 */
const OVERSIZE = { titleChars: 5000000, lines: 200000, dotRun: 40000, rows: 150 };
/** How long drawing that plan may take, milliseconds: within the limits it is a small panel; before them it froze the page. */
const DRAW_WITHIN_MS = 1000;
/** The most characters the oversize plan may be read out in: what PLAN_LIMITS allows, summed, with room for the joining words. */
const SPOKEN_MOST_CHARS = 5000;

/** The most characters of the focused element's text the checks keep: enough to name an act, never the whole page. */
const FOCUS_TEXT_MOST = 60;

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
    focusedRole: document.activeElement ? document.activeElement.getAttribute('role') : null,
    focusedClass: document.activeElement ? String(document.activeElement.className) : null,
    focusedText: document.activeElement ? document.activeElement.textContent.replace(/\\s+/g, ' ').trim().slice(0, ${FOCUS_TEXT_MOST}) : null,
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
 * Draws a ConfirmPanel holding an oversize plan and an AmountStepper holding too many rows, off to one side of the
 * screen, then changes its two identical blockers to three, and reads back what was drawn. It runs in the page
 * (page.evaluate). The drawn panel stays until removeOversize, so a picture can be taken of it.
 * @param {{titleChars: number, lines: number, dotRun: number, rows: number}} sizes
 */
const drawOversize = async (sizes) => {
  const { html, mount, signal, ConfirmPanel, AmountStepper } = Kit.ui;
  const sameReason = 'The same reason.';
  const dots = '.'.repeat(sizes.dotRun) + 'x';
  const plan = signal({
    title: 'w'.repeat(sizes.titleChars),
    lines: Array.from({ length: sizes.lines }, () => ({ label: 'Line', value: dots })),
    blockers: [sameReason, sameReason],
  });
  const rows = Array.from({ length: sizes.rows }, (_, index) => ({ amount: index + 1, label: index + 1 + ' points', canChoose: true }));
  const box = document.createElement('div');
  box.className = 'plan-oversize-probe';
  box.style.cssText = 'position: fixed; top: 0; left: 0; z-index: 10; width: min(360px, 100vw); max-height: 100vh; overflow: auto;';
  document.body.appendChild(box);
  const startedAt = performance.now();
  let error = null;
  try {
    window.planOversizeView = mount(html`<${ConfirmPanel} plan=${plan}><${AmountStepper} label="Points" rows=${rows} amount=${1} /><//>`, box);
  } catch (thrown) {
    error = String(thrown && thrown.message);
  }
  const drawMs = performance.now() - startedAt;
  const texts = (selector) => [...box.querySelectorAll(selector)].map((each) => each.textContent.trim());
  const afterAFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  await afterAFrame();
  const drawn = {
    title: texts('.ui-plan-title')[0] || '',
    lines: texts('.ui-plan-line dd'),
    blockers: texts('.ui-plan-blockers li'),
    leftOut: texts('.ui-stepper-left-out')[0] || null,
    spoken: texts('[aria-live]')[0] || '',
  };
  plan.value = { ...plan.value, blockers: [sameReason, sameReason, 'Another reason.'] };
  await afterAFrame();
  return { error, drawMs, drawn, blockersAfter: texts('.ui-plan-blockers li') };
};

/** A game's own words for a panel and a stepper, and the lower limits it draws them within. */
const OWN_WORDS = {
  panel: { costLabel: 'Price', blockedHeading: 'Not yet', spokenReady: 'all set' },
  stepper: { stepUp: 'more', stepDown: 'fewer', moreAmounts: '{count} hidden' },
  stepperLimits: { mostRows: 2 },
  stepperRows: 5,
  panelLimits: { mostBlockers: 2 },
};

/**
 * Draws a ConfirmPanel and an AmountStepper with a game's own words and lower limits, reads back what they show, and
 * takes them away again. It runs in the page (page.evaluate).
 * @param {typeof OWN_WORDS} own
 */
const drawOwnWords = async (own) => {
  const { html, mount, ConfirmPanel, AmountStepper } = Kit.ui;
  const plan = { title: 'Lift', lines: [], cost: '2 points', blockers: ['First.', 'Second.', 'Third.'] };
  const rows = Array.from({ length: own.stepperRows }, (_, index) => ({ amount: index + 1, label: index + 1 + ' points', canChoose: true }));
  const box = document.createElement('div');
  document.body.appendChild(box);
  const view = mount(
    html`<${ConfirmPanel} plan=${plan} words=${own.panel} limits=${own.panelLimits}><${AmountStepper} label="Points" rows=${rows} amount=${2} words=${own.stepper} limits=${own.stepperLimits} /><//>`,
    box,
  );
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  const texts = (selector) => [...box.querySelectorAll(selector)].map((each) => each.textContent.trim());
  const read = {
    labels: texts('.ui-plan .ui-label'),
    blockers: texts('.ui-plan-blockers li'),
    buttons: [...box.querySelectorAll('.ui-stepper .ui-button')].map((each) => each.getAttribute('aria-label')),
    leftOut: texts('.ui-stepper-left-out')[0] || null,
    bounds: (box.querySelector('[role="spinbutton"]') || { getAttribute: () => null }).getAttribute('aria-valuemax'),
  };
  view.dispose();
  box.remove();
  return read;
};

/** Takes away what drawOversize drew, and says whether it is gone. It runs in the page (page.evaluate). */
const removeOversize = () => {
  if (window.planOversizeView) window.planOversizeView.dispose();
  delete window.planOversizeView;
  const box = document.querySelector('.plan-oversize-probe');
  if (box) box.remove();
  return !document.querySelector('.plan-oversize-probe');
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

  await checkStepperFocusAndKeys({ page, check, settle }, presses);
}

/** The focus stays in the stepper when a press reaches its end, left and right step, and a held modifier is the browser's. */
async function checkStepperFocusAndKeys({ page, check, settle }, presses) {
  const { facts, keys, spin } = presses;
  const plusButton = page.locator('.plan-show .ui-stepper-up');
  await spin.focus();
  await keys('Home');
  for (let press = 1; press < LIFT.mostPayable - 1; press += 1) await plusButton.click();
  await settle();
  const beforeEnd = await facts();
  await plusButton.click();
  await settle();
  const atEnd = await facts();
  check('a press of plus that does not reach the end leaves the focus on plus', beforeEnd.amount === LIFT.mostPayable - 1 && /ui-stepper-up/.test(beforeEnd.focusedClass || ''), beforeEnd);
  check('a press of plus that reaches the end, disabling plus, moves the focus to the amount', atEnd.amount === LIFT.mostPayable && atEnd.upDisabled === true && atEnd.focusedRole === 'spinbutton', atEnd);

  // Each check below starts from the amount, so it does not hang on where the press above left the focus.
  await spin.focus();
  await keys('ArrowLeft');
  const afterLeft = await facts();
  await keys('ArrowRight');
  const afterRight = await facts();
  check('ArrowLeft steps down one and ArrowRight up one', afterLeft.amount === LIFT.mostPayable - 1 && afterRight.amount === LIFT.mostPayable, [afterLeft.amount, afterRight.amount]);

  await spin.focus();
  await keys('Control+Home', 'Alt+ArrowDown', 'Meta+ArrowDown');
  const afterModified = await facts();
  await keys('ArrowDown');
  const afterPlain = await facts();
  check('a key held with Ctrl, Alt or Meta is left to the browser: the amount stays', afterModified.amount === LIFT.mostPayable, afterModified.amount);
  check('and the same key without one steps (the accept arm)', afterPlain.amount === LIFT.mostPayable - 1, afterPlain.amount);
}

/** Cancel and Escape drop the plan and spend nothing. */
async function checkCancelling({ page, check, settle }, presses) {
  const { facts, pick, keys, confirmButton, waitPastGuard } = presses;
  const cancelButton = page.locator('.plan-show .ui-plan-cancel');
  await cancelButton.click();
  await settle();
  const cancelled = await facts();
  check('Cancel drops the plan and spends nothing', cancelled.isEmpty && cancelled.pools[0] === 'Points: 5 of 7' && cancelled.log.length === 0, cancelled);
  check('after Cancel the focus is on the act that was picked', isOnAct(cancelled, 'Lift'), focusOf(cancelled));

  await pick('Lift');
  await cancelButton.focus();
  await waitPastGuard();
  await keys('Enter');
  const enteredOnCancel = await facts();
  check('Enter on Cancel, past the guard, cancels: nothing is spent and nothing is logged', enteredOnCancel.isEmpty && enteredOnCancel.pools[0] === 'Points: 5 of 7' && enteredOnCancel.log.length === 0, enteredOnCancel);
  check('and the focus goes back to the act that was picked, not to the page', isOnAct(enteredOnCancel, 'Lift'), focusOf(enteredOnCancel));

  await pick('Mend');
  await confirmButton.focus();
  await keys('Escape');
  const escaped = await facts();
  check('Escape with the focus in the panel cancels and spends nothing', escaped.isEmpty && escaped.pools[0] === 'Points: 5 of 7' && escaped.log.length === 0, escaped);
  check('after Escape the focus is on the act that was picked', isOnAct(escaped, 'Mend'), focusOf(escaped));
}

/** Is the focus on the option of this act in the list of acts? */
const isOnAct = (seen, actName) => seen.focusedRole === 'option' && (seen.focusedText || '').startsWith(actName);

/** Where the focus is, for a failed check's evidence. */
const focusOf = (seen) => ({ role: seen.focusedRole, class: seen.focusedClass, text: seen.focusedText });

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

/** An oversize plan from other players is drawn within the kit's limits, without throwing or freezing the page. */
async function checkOversize({ page, check, shot, read }) {
  const limits = await read('Kit.uiLogic.PLAN_LIMITS');
  const cutMark = await read('Kit.uiLogic.CUT_MARK');
  const { error, drawMs, drawn, blockersAfter } = await page.evaluate(drawOversize, OVERSIZE);
  check('a panel handed a 5 MB title and 200,000 lines of dots draws without throwing', error === null, error);
  check('and draws within ' + DRAW_WITHIN_MS + ' ms', drawMs <= DRAW_WITHIN_MS, drawMs);
  check('the title is cut to its limit and ends in the mark', drawn.title.length === limits.longestTitle && drawn.title.endsWith(cutMark), drawn.title.length);
  check('the lines are kept to their limit, the last saying how many were left out', drawn.lines.length === limits.mostLines && drawn.lines[limits.mostLines - 1] === OVERSIZE.lines - limits.mostLines + 1 + ' more lines not shown', drawn.lines.slice(-1));
  check('each long value is cut to its limit', drawn.lines.slice(0, -1).every((value) => value.length === limits.longestValue && value.endsWith(cutMark)), drawn.lines.length);
  check('the stepper says how many rows were left out', drawn.leftOut === OVERSIZE.rows - limits.mostRows + ' more amounts are not shown.', drawn.leftOut);
  check('the plan is read out in bounded words', drawn.spoken.length > 0 && drawn.spoken.length <= SPOKEN_MOST_CHARS, drawn.spoken.length);
  check('two blockers with the same words are both drawn', JSON.stringify(drawn.blockers) === JSON.stringify(['The same reason.', 'The same reason.']), drawn.blockers);
  check('and when a third is added all three are drawn, in order', JSON.stringify(blockersAfter) === JSON.stringify(['The same reason.', 'The same reason.', 'Another reason.']), blockersAfter);
  await shot('oversize');
  check('the oversize panel is taken away again', await page.evaluate(removeOversize), null);

  const own = await page.evaluate(drawOwnWords, OWN_WORDS);
  check('a panel handed a game\'s words labels its cost and its reasons in them', own.labels.includes('Price') && own.labels.includes('Not yet') && own.labels.includes('Points'), own.labels);
  check('a panel handed a lower limit keeps 2 reasons, the last saying how many more', JSON.stringify(own.blockers) === JSON.stringify(['First.', 'And 2 more reasons.']), own.blockers);
  check('a stepper handed a game\'s words names its buttons in them', JSON.stringify(own.buttons) === JSON.stringify(['Points: fewer', 'Points: more']), own.buttons);
  check('a stepper handed a lower row limit draws 2 rows and says the rest in the game\'s words', own.leftOut === OWN_WORDS.stepperRows - OWN_WORDS.stepperLimits.mostRows + ' hidden' && own.bounds === String(OWN_WORDS.stepperLimits.mostRows), own);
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
    await checkOversize(harness);
  },
};
