/**
 * Kit ui plan: the confirm panel and the amount stepper.
 *
 * Owns:  `Kit.ui.ConfirmPanel` (what an act will do and cost, the reasons it cannot be done yet, and Confirm and Cancel;
 *        Enter confirms and Escape cancels while the focus is inside it, but Enter on Cancel or on another control that
 *        owns its Enter does that control's own act; after a Cancel it can hand the focus back to the control the
 *        page names, such as the act that was picked) and `Kit.ui.AmountStepper` (a minus button, the
 *        amount with its cost, a plus button; arrow keys, + and -, a digit, Home and End; the reason the next amount
 *        cannot be chosen, in words; when a press of a button reaches the end, so that button is disabled, the focus
 *        moves to the amount rather than being lost). A key held with Ctrl, Alt or Meta is left to the browser and the
 *        system in both (Alt+ArrowLeft goes back a page; Ctrl+End stays the browser's).
 * Does not own: what an amount costs or whether a plan can be done (the caller hands in rows and plans that already
 *        say so), the rules of stepping, of a plan and of the confirm flow (kit/ui/plan-logic.js), or what a confirm
 *        does. A page that wants the guard against a double tap runs each press through Kit.uiLogic.planFlowStep
 *        before it carries the plan out, as kit/plan-show.js does.
 *
 * Both draw what they are handed within Kit.uiLogic.PLAN_LIMITS: a long text is cut with a mark, and too many lines,
 * blockers or rows are kept to the limit with a note of how many were left out, so what another player typed never
 * makes them throw. A page that wants too many refused calls Kit.uiLogic.planChecked when it builds the plan.
 *
 * Every word they add of their own (Cost, step up, the left-out notes and the rest) is a game's to change through a
 * `words` prop, laid over Kit.uiLogic.PLAN_WORDS; a `limits` prop lowers Kit.uiLogic.PLAN_LIMITS for one of them.
 *
 * Any prop may be a plain value or a signal. Both components draw from the theme tokens and Button, so a page
 * restyles them the way it restyles every component (see "Restyling a component" in kit/README.md).
 *
 * @layer presentation
 * @needs core ui ui/core ui/button ui/plan-logic
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, uid, useRef, useEffect, useSignal } = Kit.ui;
  const { Button } = Kit.ui;
  const { planDrawn, planSpoken, planWords, planCounted, amountsLeftOut, amountRowsDrawn, amountStart, amountLast, amountStepped, amountForKey, amountEnds, amountRowOf, amountReasons } = Kit.uiLogic;

    /**
   * Elements that do their own thing with Enter, so the panel leaves it to them: a button presses itself (Confirm
   * confirms, Cancel cancels), a link follows, a field types a line.
   */
  const OWNS_ENTER = 'button, a[href], input, textarea, select, [contenteditable="true"]';

  /**
   * The keys that step the amount, by key, with the direction each goes. Left and right step too, because the
   * stepper lies in a row; "=" is the key "+" shares on most keyboards, so + works without Shift.
   */
  const STEP_KEYS = Object.freeze({ ArrowUp: 1, ArrowRight: 1, '+': 1, '=': 1, ArrowDown: -1, ArrowLeft: -1, '-': -1 });

  /** The keys that jump to an end, by key, with the rule that finds it. */
  const END_KEYS = Object.freeze({ Home: amountStart, End: amountLast });

  /** Is a modifier held, so the key belongs to the browser or the system (Ctrl+End, Alt+ArrowLeft)? */
  const isModified = (event) => event.ctrlKey || event.metaKey || event.altKey;

  // ---- ConfirmPanel ---------------------------------------------------------------------------------------------

  /** One line of the plan: its label and its value, shaded by its tone. */
  const PlanLineView = ({ line }) => html`<div class="ui-plan-line" data-tone=${line.tone}><dt>${line.label}</dt><dd>${line.value}</dd></div>`;

  /**
   * The reasons a plan cannot be confirmed, each in words, under a heading that says so. Each is keyed by its place:
   * two players can give the same reason, and words are not a key.
   */
  const Blockers = ({ blockers, heading }) =>
    html`<div class="ui-plan-blockers">
      <span class="ui-label">${heading}</span>
      <ul>${blockers.map((blocker, index) => html`<li key=${index}>${blocker}</li>`)}</ul>
    </div>`;

  /**
   * Puts the focus in the panel, as a page asks with autoFocus: on Confirm when it can be pressed, else on the
   * panel itself, so Escape still cancels.
   * @param {HTMLElement} panel
   */
  const focusPanel = (panel) => {
    const confirmButton = /** @type {?HTMLButtonElement} */ (panel.querySelector('.ui-plan-confirm'));
    const target = confirmButton && !confirmButton.disabled ? confirmButton : panel;
    target.focus({ preventScroll: true });
  };

  /**
   * Puts the focus on what `find` returns, once the page has drawn the change a press made. A page redraws on the
   * next turn of its work (Preact batches renders), so asking at once would find the panel still there and the
   * element the page names not yet drawn; a timer of 0 runs after that redraw.
   * @param {function(): ?HTMLElement} find
   */
  const focusAfterRedraw = (find) => {
    setTimeout(() => {
      const target = find();
      if (target) target.focus();
    }, 0);
  };

  /**
   * What an act will do and what it costs, before it happens, with Confirm and Cancel.
   *
   * It shows the title, each line as a label and a value, the cost, and every reason it cannot be confirmed yet in
   * words. Confirm is disabled while there is a reason. Enter confirms and Escape cancels while the focus is inside
   * it (a button keeps its own Enter). It is a group named by its title, and a screen reader is told the whole plan
   * politely each time it changes. It takes the focus only when `autoFocus` is set, and then once, as it appears.
   * @param {Object} props
   * @param {Object} props.plan a Plan (kit/ui/plan-logic.js): { title, lines, cost?, blockers?, confirmLabel?, cancelLabel? }
   * @param {function(): void} [props.onConfirm] called on Confirm or Enter, only when there is no blocker and it is not busy
   * @param {function(): void} [props.onCancel] called on Cancel or Escape
   * @param {boolean} [props.busy] the confirm is under way: Confirm shows it and ignores presses
   * @param {boolean} [props.autoFocus] put the focus in the panel when it appears
   * @param {function(): ?HTMLElement} [props.returnFocus] after Cancel or Escape, the panel calls this once the page has
   *   drawn what onCancel changed, and puts the focus on what it returns (the act that was picked, say). A page that
   *   takes the panel away on Cancel passes it, so a keyboard user does not start again from the top of the page.
   * @param {Object<string, string>} [props.words] a game's own words for what the panel adds (costLabel, blockedHeading,
   *   spokenCost, spokenReady, spokenBlocked, moreLinesLabel, moreLines, moreReasons), laid over Kit.uiLogic.PLAN_WORDS
   * @param {Object<string, number>} [props.limits] lower limits for this panel, laid over Kit.uiLogic.PLAN_LIMITS
   * @param {string} [props.class] extra CSS classes
   * @param {*} [props.children] drawn between the lines and the buttons: an AmountStepper goes here
   * @throws as Kit.uiLogic.planDrawn does, naming the field of a malformed plan (no title, a line with no words) and
   *   the fix, or for bad `words` or `limits` (the page's own); never for a text that is too long or a list that is too long
   * @example
   * html`<${ConfirmPanel} plan=${plan} onConfirm=${confirm} onCancel=${cancel}>
   *   <${AmountStepper} label="Points" rows=${rows} amount=${amount} onAmount=${(next) => (amount.value = next)} />
   * <//>`
   */
  const ConfirmPanel = ({ plan, onConfirm, onCancel, busy, autoFocus, returnFocus, words: ownWords, limits, class: className, children }) => {
    const drawing = { words: read(ownWords), limits: read(limits) };
    const words = planWords(drawing.words);
    const checked = planDrawn(read(plan), drawing);
    const isBusy = Boolean(read(busy));
    const canConfirm = checked.blockers.length === 0;
    const titleId = useRef(uid('ui-plan')).current;
    const panel = useRef(null);
    // The live region starts empty and is filled after the panel is drawn, so the first plan is read out too:
    // a region that arrives already holding its words is not announced by every screen reader.
    const spoken = useSignal('');
    const spokenNow = planSpoken(checked, drawing);
    useEffect(() => {
      spoken.value = spokenNow;
    }, [spokenNow]);
    const wantsFocus = Boolean(read(autoFocus));
    useEffect(() => {
      if (wantsFocus) focusPanel(panel.current);
    }, []);

    const confirm = () => {
      if (canConfirm && !isBusy && onConfirm) onConfirm();
    };
    const cancel = () => {
      if (onCancel) onCancel();
      if (returnFocus) focusAfterRedraw(returnFocus);
    };
    const onKeyDown = (event) => {
      if (isModified(event)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel();
        return;
      }
      if (event.key !== 'Enter' || event.target.closest(OWNS_ENTER)) return;
      event.preventDefault();
      event.stopPropagation();
      confirm();
    };

    return html`<section
      ref=${panel}
      class=${classes('ui-plan', className)}
      role="group"
      aria-labelledby=${titleId}
      aria-busy=${isBusy ? 'true' : undefined}
      data-blocked=${canConfirm ? undefined : ''}
      tabindex=${wantsFocus ? -1 : undefined}
      onKeyDown=${onKeyDown}
    >
      <b class="ui-plan-title" id=${titleId}>${checked.title}</b>
      ${checked.lines.length ? html`<dl class="ui-plan-lines">${checked.lines.map((line, index) => html`<${PlanLineView} key=${index} line=${line} />`)}</dl>` : null}
      ${checked.cost ? html`<p class="ui-plan-cost"><span class="ui-label">${words.costLabel}</span> <span>${checked.cost}</span></p>` : null}
      ${canConfirm ? null : html`<${Blockers} blockers=${checked.blockers} heading=${words.blockedHeading} />`}
      ${children}
      <div class="ui-plan-buttons">
        <${Button} variant="primary" class="ui-plan-confirm" disabled=${!canConfirm} busy=${isBusy} onClick=${confirm}>${checked.confirmLabel}<//>
        <${Button} class="ui-plan-cancel" onClick=${cancel}>${checked.cancelLabel}<//>
      </div>
      <p class="ui-visually-hidden" aria-live="polite">${spoken}</p>
    </section>`;
  };

  // ---- AmountStepper --------------------------------------------------------------------------------------------

  /** What a screen reader says for the amount shown: its label, its cost, and why not when it cannot be chosen. */
  const valueTextOf = (row, words) => {
    const reason = row.canChoose ? [] : [words.cannotBeChosen + ': ' + (row.why || words.noWhy)];
    return [row.label, row.cost, ...reason].filter(Boolean).join(', ');
  };

  /** The reasons beside the stepper: each nearby row that cannot be chosen, by its label, with why. */
  const Reasons = ({ id, reasons, words }) =>
    reasons.length
      ? html`<ul class="ui-stepper-why" id=${id}>${reasons.map((row) => html`<li key=${row.amount}>${row.label}: ${row.why || words.noWhy}</li>`)}</ul>`
      : null;

  /**
   * The amount a key asks for: arrows and + and - step one, PageUp and PageDown leap when the stepper has a leap,
   * a digit names its row, and Home and End jump to the ends.
   * @param {Object[]} rows AmountRow[], lowest amount first
   * @param {number} current the amount shown now
   * @param {string} key a KeyboardEvent's key
   * @param {number} [leap] the leap's size, when the stepper has one
   * @returns {?number|undefined} undefined when the key is not the stepper's; null when it names nothing that can be chosen
   */
  const amountOfKey = (rows, current, key, leap) => {
    if (Object.keys(STEP_KEYS).includes(key)) return amountStepped(rows, current, STEP_KEYS[key]);
    if (leap !== undefined && key === 'PageUp') return amountStepped(rows, current, 1, leap);
    if (leap !== undefined && key === 'PageDown') return amountStepped(rows, current, -1, leap);
    if (Object.keys(END_KEYS).includes(key)) return END_KEYS[key](rows);
    return /^[0-9]$/.test(key) ? amountForKey(rows, key) : undefined;
  };

  /** The amount shown: its label and cost, or that nothing can be chosen when there is no row for it. */
  const AmountShown = ({ row, words }) =>
    row
      ? html`<b class="ui-stepper-amount">${row.label}</b>${row.cost ? html`<span class="ui-stepper-cost">${row.cost}</span>` : null}`
      : html`<b class="ui-stepper-amount">${words.nothingToChoose}</b>`;

  /**
   * The middle of the stepper: a spinbutton a person focuses and steps with keys. The bounds it reports are the
   * lowest and highest amounts that can be chosen, widened to hold the amount shown when that one cannot.
   */
  const SpinValue = ({ box, rows, current, row, ids, describedBy, words, onKeyDown }) => {
    const lowest = amountStart(rows);
    const highest = amountLast(rows);
    return html`<div
      ref=${box}
      class="ui-stepper-value"
      role="spinbutton"
      tabindex="0"
      aria-labelledby=${ids.label}
      aria-describedby=${describedBy}
      aria-valuenow=${current}
      aria-valuetext=${row ? valueTextOf(row, words) : words.nothingToChoose}
      aria-valuemin=${lowest === null ? current : Math.min(lowest, current)}
      aria-valuemax=${highest === null ? current : Math.max(highest, current)}
      aria-invalid=${row && !row.canChoose ? 'true' : undefined}
      onKeyDown=${onKeyDown}
    ><${AmountShown} row=${row} words=${words} /></div>`;
  };

  /** Is there exactly one amount that can be chosen, and is it the one shown? Then there is nothing to step. */
  const isOnlyChoice = (rows, current) => {
    const lowest = amountStart(rows);
    return lowest !== null && lowest === amountLast(rows) && current === lowest;
  };

  /**
   * Picks an amount from rows the caller hands in: a minus button, the amount's label and cost, a plus button.
   *
   * Arrow keys and + and - step, passing over rows that cannot be chosen; a digit picks that amount; Home and End
   * go to the lowest and highest that can be chosen. A button with nothing choosable beyond it is disabled, and the
   * reason the next row cannot be chosen is shown in words. It is a spinbutton (aria-valuenow, aria-valuetext,
   * aria-valuemin, aria-valuemax) named by its label. With one choosable row it shows that row and no buttons.
   * Rows past the row limit (Kit.uiLogic.PLAN_LIMITS.mostRows, or a lower one) are left out with a note saying how
   * many, and long texts are cut.
   * @param {Object} props
   * @param {Object[]} props.rows AmountRow[] (kit/ui/plan-logic.js), lowest amount first: { amount, label, cost?, canChoose, why? }
   * @param {number} props.amount the amount shown now
   * @param {function(number): void} props.onAmount called with the amount a press or a key asks for; the caller sets `amount`
   * @param {string} props.label what the amount is, for the stepper's name: "Points", "Level"
   * @param {Object<string, string>} [props.words] a game's own words for what the stepper adds (stepDown, stepUp, noWhy,
   *   cannotBeChosen, nothingToChoose, oneMoreAmount, moreAmounts), laid over Kit.uiLogic.PLAN_WORDS
   * @param {Object<string, number>} [props.limits] lower limits for this stepper (mostRows and the row texts), laid
   *   over Kit.uiLogic.PLAN_LIMITS
   * @param {number} [props.leap] a whole number of 2 or more: adds outer buttons that step by that many rows, and
   *   makes PageUp and PageDown leap too
   * @param {boolean} [props.hideLabel=false] keep the label for screen readers only, for a stepper named by its surroundings
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws as the amount rules of Kit.uiLogic do, naming a malformed row and the fix, or for bad `words` or `limits`
   *   (the page's own); never for too many rows
   * @complexity O(rows) per render
   * @example html`<${AmountStepper} label="Points" rows=${rows} amount=${amount} onAmount=${(next) => (amount.value = next)} />`
   */
  const AmountStepper = ({ rows, amount, onAmount, label, words: ownWords, limits, leap, hideLabel = false, class: className, id }) => {
    const words = planWords(read(ownWords));
    const drawn = amountRowsDrawn(read(rows), { limits: read(limits) });
    const rowList = drawn.rows;
    const current = read(amount);
    const name = read(label);
    const givenLeap = read(leap);
    const hasLeap = givenLeap !== undefined && givenLeap !== null;
    if (hasLeap && (!Number.isInteger(givenLeap) || givenLeap < 2)) {
      throw new Error('Kit.ui.AmountStepper: `leap` must be a whole number of 2 or more but got ' + JSON.stringify(givenLeap) + '; fix: pass e.g. leap=5, or leave it out for one step.');
    }
    const leapBy = hasLeap ? givenLeap : undefined;
    const ids = useRef({ label: uid('ui-stepper'), why: uid('ui-stepper-why') }).current;
    const stepper = useRef(null);
    const valueBox = useRef(null);
    const row = amountRowOf(rowList, current);
    const ends = amountEnds(rowList, current);
    const reasons = amountReasons(rowList, current);
    const describedBy = reasons.length ? ids.why : undefined;
    const isSingle = isOnlyChoice(rowList, current);

    const choose = (next) => {
      if (next !== null && next !== current && onAmount) onAmount(next);
    };
    /** A button press: one step (or a leap), and the focus kept in the stepper when that button is about to be disabled. */
    const pressStep = (direction, by = 1) => {
      const next = amountStepped(rowList, current, direction, by);
      const after = amountEnds(rowList, next);
      const isEndReached = direction > 0 ? !after.canStepUp : !after.canStepDown;
      const hasFocus = stepper.current.contains(document.activeElement);
      choose(next);
      if (isEndReached && hasFocus && valueBox.current) valueBox.current.focus({ preventScroll: true });
    };
    const onKeyDown = (event) => {
      if (isModified(event)) return;
      const next = amountOfKey(rowList, current, event.key, leapBy);
      if (next === undefined) return;
      // The key is the stepper's: keep it from scrolling the page or moving a game's piece. Enter is not one of
      // them, so it reaches a ConfirmPanel around the stepper.
      event.preventDefault();
      event.stopPropagation();
      choose(next);
    };

    const single = html`<div class="ui-stepper-value" role="group" aria-labelledby=${ids.label} aria-describedby=${describedBy}><${AmountShown} row=${row} words=${words} /></div>`;
    const spin = html`<${SpinValue} box=${valueBox} rows=${rowList} current=${current} row=${row} ids=${ids} describedBy=${describedBy} words=${words} onKeyDown=${onKeyDown} />`;
    const stepButton = (direction, isOpen, by = 1, isLeap = false) =>
      html`<${Button}
        class=${classes(direction > 0 ? 'ui-stepper-up' : 'ui-stepper-down', { 'ui-stepper-leap': isLeap, 'ui-stepper-leap-up': isLeap && direction > 0, 'ui-stepper-leap-down': isLeap && direction < 0 })}
        label=${name + ': ' + (isLeap ? planCounted(direction > 0 ? words.stepUpBy : words.stepDownBy, by) : direction > 0 ? words.stepUp : words.stepDown)}
        disabled=${!isOpen}
        onClick=${() => pressStep(direction, by)}
      >${direction > 0 ? '+' : '−'}${isLeap ? by : ''}<//>`;

    return html`<div ref=${stepper} id=${id} class=${classes('ui-stepper', className)} data-single=${isSingle ? '' : undefined}>
      <span class=${classes('ui-label', { 'ui-visually-hidden': Boolean(read(hideLabel)) })} id=${ids.label}>${name}</span>
      <div class="ui-stepper-row">
        ${isSingle ? single : [leapBy === undefined ? null : stepButton(-1, ends.canStepDown, leapBy, true), stepButton(-1, ends.canStepDown), spin, stepButton(1, ends.canStepUp), leapBy === undefined ? null : stepButton(1, ends.canStepUp, leapBy, true)]}
      </div>
      <${Reasons} id=${ids.why} reasons=${reasons} words=${words} />
      ${drawn.leftOut ? html`<p class="ui-stepper-left-out">${amountsLeftOut(drawn.leftOut, words)}</p>` : null}
    </div>`;
  };

  css(`
    .ui-plan {
      display: flex; flex-direction: column; gap: var(--ui-gap); min-width: 0; max-width: 100%; padding: var(--ui-pad); pointer-events: auto;
      color: var(--ink); background: var(--panel); border: var(--border) solid var(--line); border-radius: var(--radius-lg); box-shadow: var(--shadow);
      overflow-wrap: anywhere;
    }
    .ui-plan:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .ui-plan-title { display: block; font: 700 var(--ui-title-size)/1.25 var(--display); }
    .ui-plan-lines { display: flex; flex-direction: column; gap: 4px; margin: 0; }
    .ui-plan-line { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-size: var(--ui-detail-size); line-height: 1.35; }
    .ui-plan-line dt { color: var(--dim); }
    .ui-plan-line dd { margin: 0; font-weight: 600; text-align: end; font-variant-numeric: tabular-nums; }
    .ui-plan-line[data-tone="good"] dd { color: var(--ui-good); }
    .ui-plan-line[data-tone="warn"] dd { color: var(--accent); }
    .ui-plan-line[data-tone="bad"] dd { color: var(--hot); }
    .ui-plan-cost { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; font-size: var(--ui-detail-size); font-variant-numeric: tabular-nums; }
    .ui-plan-blockers { display: flex; flex-direction: column; gap: 2px; padding: 6px 10px; border-left: 3px solid var(--hot); border-radius: var(--radius);
      background: color-mix(in srgb, var(--hot) 12%, transparent); }
    .ui-plan-blockers ul { margin: 0; padding: 0 0 0 1.1em; font-size: var(--ui-detail-size); line-height: 1.35; }
    .ui-plan-buttons { display: flex; flex-wrap: wrap; gap: var(--ui-gap); }
    .ui-plan-buttons .ui-button { flex: 1 1 auto; }
    .ui-stepper { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .ui-stepper-row { display: flex; align-items: stretch; gap: var(--ui-gap); }
    .ui-stepper-row .ui-button { flex: none; font-size: calc(var(--ui-button-size) + 4px); }
    .ui-stepper-value {
      flex: 1 1 auto; min-width: 0; min-height: var(--ui-hit); padding: 4px 10px; display: flex; flex-direction: column; justify-content: center; align-items: center;
      text-align: center; border: var(--border) solid var(--line); border-radius: var(--radius); background: color-mix(in srgb, var(--ink) 5%, transparent);
    }
    .ui-stepper-value[role="spinbutton"]:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .ui-stepper-value[aria-invalid="true"] { border-color: var(--hot); }
    .ui-stepper-amount { font: 700 var(--ui-title-size)/1.2 var(--display); font-variant-numeric: tabular-nums; }
    .ui-stepper-cost { font-size: var(--ui-note-size); color: var(--dim); font-variant-numeric: tabular-nums; }
    .ui-stepper-why { margin: 0; padding: 0; list-style: none; font-size: var(--ui-note-size); line-height: 1.35; color: var(--dim); }
    .ui-stepper-left-out { margin: 0; font-size: var(--ui-note-size); line-height: 1.35; color: var(--dim); }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow each name to its docstring.
  Object.assign(Kit.ui, { ConfirmPanel, AmountStepper });
})();
