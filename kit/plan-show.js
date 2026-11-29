/**
 * Kit plan show: the screen that shows the confirm panel and the amount stepper at work.
 *
 * Owns:  the `plan` screen (open the page with `?play=plan`): a short list of acts with made-up data; picking one
 *        shows its plan in a ConfirmPanel, with an AmountStepper when the act has an amount; Confirm carries it out
 *        (the pools drop and a line is added to a short log), Cancel and Escape change nothing and put the focus back
 *        on the act that was picked, and an act that
 *        cannot be paid says why and cannot be confirmed. A switch moves between two unlike ways of paying, a pool of
 *        points spent in any amount and numbered charges where a higher level is stronger and scarcer, to show that
 *        the components read the rows they are handed and know no rule. It plays the part of a game's page: the
 *        made-up rules for what each act costs live here, as they would in a game, and are handed in as rows.
 * Does not own: the panel and the stepper (kit/ui/plan.js), or the rules of stepping, of a plan and of the confirm
 *        flow (kit/ui/plan-logic.js), whose guard keeps the second tap of a double tap from confirming.
 *
 * @layer screens
 * @needs core ui/core ui/scroll ui/button ui/layout ui/collection ui/meter ui/plan ui/plan-logic
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, signal, computed, css } = Kit.ui;
  const { ScrollPane, Button, Cluster, Empty, List, Pips, ConfirmPanel, AmountStepper } = Kit.ui;
  const { amountStart, amountRowOf, amountStepped, planFlowStart, planFlowStep } = Kit.uiLogic;

  const BACKDROP_COLOR = 0x10141c;
  /** How many lines the log of what was done keeps, newest first: enough to see a few acts in a row. */
  const LOG_LINES = 5;

  /** "1 point", "3 points". */
  const countOf = (count, one, many) => count + ' ' + (count === 1 ? one : many);

  /** The whole numbers from `least` to `most`, both included. */
  const wholeNumbers = (least, most) => Array.from({ length: most - least + 1 }, (_, index) => least + index);

  /** A row's reason, only when it cannot be chosen. */
  const whyUnless = (canChoose, why) => (canChoose ? {} : { why });

  /**
   * The first way of paying: points from one pool, spent in any amount an act allows. A row is a number of points;
   * it can be chosen when the pool holds that many.
   * @type {Object}
   */
  const POOL_WAY = {
    id: 'pool',
    label: 'Points from one pool',
    note: 'Each act spends some points from one pool. Some acts let you choose how many.',
    stepperLabel: 'Points',
    start: { left: 5, total: 7 },
    acts: [
      { id: 'lift', name: 'Lift', least: 1, most: 6, does: (points) => 'Lifts ' + countOf(points, 'stone', 'stones'), done: (points) => 'Lifted ' + countOf(points, 'stone', 'stones') },
      { id: 'mend', name: 'Mend', least: 2, most: 2, does: () => 'Mends the fence', done: () => 'Mended the fence' },
      { id: 'heave', name: 'Heave', least: 6, most: 7, does: () => 'Moves the cart out of the mud', done: () => 'Moved the cart' },
      { id: 'look', name: 'Look around', isFree: true, does: () => 'Looks over the yard', done: () => 'Looked around' },
    ],
    summaryOf: (act) => (act.least === act.most ? countOf(act.least, 'point', 'points') : act.least + ' to ' + act.most + ' points'),
    rowsOf: (act, pool) =>
      wholeNumbers(act.least, act.most).map((points) => {
        const canChoose = points <= pool.left;
        const cost = canChoose ? { cost: points + ' of ' + pool.left + ' points, ' + (pool.left - points) + ' left' } : {};
        return { amount: points, label: countOf(points, 'point', 'points'), canChoose, ...cost, ...whyUnless(canChoose, pool.left === 0 ? 'none left' : 'only ' + pool.left + ' left') };
      }),
    paid: (pool, points) => ({ ...pool, left: pool.left - points }),
    leftAfter: (pool, points) => ({ words: pool.left - points + ' of ' + pool.total + ' points', isEmpty: pool.left - points === 0 }),
    shortfallOf: (act, pool) => 'It needs at least ' + countOf(act.least, 'point', 'points') + ', and ' + (pool.left === 0 ? 'none are' : countOf(pool.left, 'point is', 'points are')) + ' left.',
    poolsOf: (pool) => [{ label: 'Points', filled: pool.left, total: pool.total }],
  };

  /** Spends one charge of a level from the list of levels. */
  const withChargeSpent = (levels, level) => levels.map((charges) => (charges.level === level ? { ...charges, left: charges.left - 1 } : charges));

  /**
   * The second way of paying: numbered charges. An act uses one charge of a level it allows, and a higher level is
   * stronger and there are fewer of them. A row is a level; it can be chosen when a charge of that level is left.
   * @type {Object}
   */
  const CHARGE_WAY = {
    id: 'charges',
    label: 'Numbered charges',
    note: 'Each act uses one charge of a level. A higher level is stronger, and there are fewer of them.',
    stepperLabel: 'Level',
    start: [
      { level: 1, left: 2, total: 3 },
      { level: 2, left: 1, total: 2 },
      { level: 3, left: 0, total: 1 },
    ],
    acts: [
      { id: 'spark', name: 'Spark', from: 1, to: 3, does: (level) => 'A spark of strength ' + level, done: (level) => 'Made a spark of strength ' + level },
      { id: 'flare', name: 'Flare', from: 2, to: 3, does: (level) => 'A flare of strength ' + level, done: (level) => 'Sent up a flare of strength ' + level },
      { id: 'beacon', name: 'Beacon', from: 3, to: 3, does: () => 'Lights the beacon on the hill', done: () => 'Lit the beacon' },
      { id: 'wait', name: 'Wait', isFree: true, does: () => 'Waits a moment', done: () => 'Waited a moment' },
    ],
    summaryOf: (act) => (act.from === act.to ? 'Level ' + act.from : 'Level ' + act.from + ' or higher'),
    rowsOf: (act, levels) =>
      levels
        .filter((charges) => charges.level >= act.from && charges.level <= act.to)
        .map((charges) => {
          const canChoose = charges.left > 0;
          const cost = canChoose ? { cost: '1 of ' + countOf(charges.left, 'level ' + charges.level + ' charge', 'level ' + charges.level + ' charges') + ', ' + (charges.left - 1) + ' left' } : {};
          return { amount: charges.level, label: 'Level ' + charges.level, canChoose, ...cost, ...whyUnless(canChoose, 'none left') };
        }),
    paid: withChargeSpent,
    leftAfter: (levels, level) => {
      const charges = levels.find((each) => each.level === level);
      return { words: charges.left - 1 + ' of ' + countOf(charges.total, 'level ' + level + ' charge', 'level ' + level + ' charges'), isEmpty: charges.left - 1 === 0 };
    },
    shortfallOf: (act) => (act.from === act.to ? 'No level ' + act.from + ' charge is left.' : 'No charge of level ' + act.from + ' or higher is left.'),
    poolsOf: (levels) => levels.map((charges) => ({ label: 'Level ' + charges.level, filled: charges.left, total: charges.total })),
  };

  /** The ways of paying the switch offers, in its order. */
  const WAYS = [POOL_WAY, CHARGE_WAY];
  const wayOf = (wayId) => WAYS.find((way) => way.id === wayId);

  /** The rows an act hands the components: none for a free act. */
  const rowsFor = (way, act, means) => (act.isFree ? [] : way.rowsOf(act, means));

  /** The amount a stepper starts on: the lowest that can be paid, else the act's first row, so its reason shows. */
  const firstAmount = (rows) => {
    const start = amountStart(rows);
    if (start !== null) return start;
    return rows.length ? rows[0].amount : 0;
  };

  /**
   * The amount to keep after the means changed: the same when it can still be paid, else the nearest below it that
   * can, else the lowest that can.
   */
  const keptAmount = (rows, amount) => {
    const isStillPayable = (candidate) => Boolean(amountRowOf(rows, candidate) && amountRowOf(rows, candidate).canChoose);
    if (isStillPayable(amount)) return amount;
    const below = amountStepped(rows, amount, -1);
    return isStillPayable(below) ? below : firstAmount(rows);
  };

  /** Why an act cannot be done at an amount, in words: none when it can. */
  const blockersFor = (way, act, means, rows, row) => {
    if (row && row.canChoose) return [];
    if (amountStart(rows) === null) return [way.shortfallOf(act, means)];
    return [row.label + ': ' + row.why + '.'];
  };

  /**
   * The plan the panel is handed for an act at an amount. All the words of cost are worked out here, by the page;
   * the panel only shows them.
   * @returns {Object} a Plan (kit/ui/plan-logic.js)
   */
  const planFor = (way, act, means, amount) => {
    if (act.isFree) return { title: act.name, lines: [{ label: 'Does', value: act.does() }], cost: 'Nothing' };
    const rows = rowsFor(way, act, means);
    const row = amountRowOf(rows, amount);
    const blockers = blockersFor(way, act, means, rows, row);
    const after = blockers.length ? null : way.leftAfter(means, amount);
    const afterLine = after ? [{ label: 'Leaves', value: after.words, tone: after.isEmpty ? 'warn' : 'plain' }] : [];
    const cost = row && row.cost ? { cost: row.cost } : {};
    return { title: act.name, lines: [{ label: 'Does', value: act.does(amount) }, ...afterLine], ...cost, blockers };
  };

  /** The line the log gets for an act carried out. */
  const logLineFor = (way, act, means, amount) => {
    if (act.isFree) return act.done() + '.';
    const row = amountRowOf(rowsFor(way, act, means), amount);
    return act.done(amount) + ' (' + row.label + ').';
  };

  css(`
    .plan-show { align-self: stretch; flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; pointer-events: auto; color: var(--ink); font-family: var(--body); }
    .plan-show-inner { box-sizing: border-box; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; width: 100%; max-width: 980px; margin: 0 auto; padding: 4px 12px 24px; }
    .plan-show-column { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
    .plan-show-head h2 { margin: 0; font: 700 22px var(--display); }
    .plan-show-head p, .plan-show-note { margin: 0; color: var(--dim); font-size: 13px; line-height: 1.4; }
    .plan-show-head { display: flex; flex-direction: column; gap: 8px; }
    .plan-show-box { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: var(--ui-pad); border-radius: var(--radius-lg); background: var(--panel); border: var(--border) solid var(--line); box-shadow: var(--shadow); }
    .plan-show-box h3 { margin: 0; font: 700 11px var(--body); letter-spacing: var(--label-spacing); text-transform: var(--label-case); color: var(--dim); }
    .plan-show-pools { display: flex; flex-wrap: wrap; gap: 8px; }
    .plan-show-act { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .plan-show-act small { color: var(--dim); font-size: 12px; }
    .plan-show-status { margin: 0; min-height: 1.4em; font-size: 13px; line-height: 1.4; color: var(--dim); }
    .plan-show-log { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
    .plan-show-log li { font-size: 13px; line-height: 1.35; padding-left: 9px; border-left: 2px solid var(--line); overflow-wrap: anywhere; }
    .plan-show-log li:first-child { border-left-color: var(--accent); }
    @media (min-width: 760px) {
      .plan-show-inner { grid-template-columns: minmax(0, 1fr) minmax(0, 400px); align-items: start; padding-inline: 20px; }
    }
  `);

  /**
   * The state of the screen and everything that changes it: which way of paying is shown, what is left of each, the
   * act picked and its amount, the confirm flow, the log and the status line.
   * @returns {{view: *}}
   */
  const createShow = () => {
    const wayId = signal(POOL_WAY.id);
    const meansByWay = signal(Object.fromEntries(WAYS.map((way) => [way.id, way.start])));
    const pickedId = signal(null);
    const amount = signal(0);
    const flow = signal(planFlowStart());
    const log = signal([]);
    const status = signal('');

    const way = computed(() => wayOf(wayId.value));
    const means = computed(() => meansByWay.value[wayId.value]);
    const picked = computed(() => way.value.acts.find((act) => act.id === pickedId.value) || null);
    const rows = computed(() => (picked.value ? rowsFor(way.value, picked.value, means.value) : []));
    const planNow = () => planFor(way.value, picked.value, means.value, amount.value);

    /** Runs one event through the confirm flow at the time now and keeps the result. */
    const step = (event) => {
      flow.value = planFlowStep(flow.value, event, performance.now());
      return flow.value;
    };

    const pick = (actId) => {
      pickedId.value = actId;
      amount.value = firstAmount(rows.value);
      status.value = '';
      step({ type: 'propose', plan: planNow() });
    };

    const changeAmount = (next) => {
      amount.value = next;
      step({ type: 'amend', plan: planNow() });
    };

    /** Carries the plan out: the means drop, the log says so, and the same act is planned again from what is left. */
    const carryOut = () => {
      const act = picked.value;
      const line = logLineFor(way.value, act, means.value, amount.value);
      const after = act.isFree ? means.value : way.value.paid(means.value, amount.value);
      meansByWay.value = { ...meansByWay.value, [wayId.value]: after };
      log.value = [line, ...log.value].slice(0, LOG_LINES);
      status.value = 'Done: ' + line;
      amount.value = keptAmount(rows.value, amount.value);
      // A new plan, shown now: a second press that follows the first too closely is refused by the flow's guard.
      step({ type: 'propose', plan: planNow() });
    };

    const confirm = () => {
      const after = step({ type: 'confirm' });
      if (after.phase === 'confirmed') carryOut();
      else status.value = after.refusal.words;
    };

    const cancel = () => {
      step({ type: 'cancel' });
      pickedId.value = null;
      status.value = 'Cancelled. Nothing was spent.';
    };

    const switchWay = (nextId) => {
      wayId.value = nextId;
      pickedId.value = null;
      flow.value = planFlowStart();
      status.value = '';
    };

    const actView = (act) => {
      const actRows = rowsFor(way.value, act, means.value);
      const isUnpayable = !act.isFree && amountStart(actRows) === null;
      const summary = act.isFree ? 'Free' : way.value.summaryOf(act);
      return html`<span class="plan-show-act"><b>${act.name}</b><small>${summary}${isUnpayable ? ', cannot be paid now' : ''}</small></span>`;
    };

    /**
     * The act in the list, as an element, so the focus can go back to it after a Cancel takes the panel away. The list
     * draws its acts in order, one option each.
     */
    const actOptionOf = (act) => () => {
      const options = document.querySelectorAll('.plan-show-acts [role="option"]');
      return options[way.value.acts.indexOf(act)] || null;
    };

    /** The panel for the act picked, or what to do first. A new act draws a new panel (keyed), so its live region speaks. */
    const panelView = () => {
      if (!picked.value || flow.value.phase !== 'planned') return html`<${Empty} title="Nothing planned" text="Pick an act to see what it will do and what it costs." />`;
      const hasAmount = rows.value.length > 1;
      return html`<${ConfirmPanel} key=${wayId.value + '-' + picked.value.id} class="plan-show-panel" plan=${flow.value.plan} onConfirm=${confirm} onCancel=${cancel} returnFocus=${actOptionOf(picked.value)}>
        ${hasAmount ? html`<${AmountStepper} label=${way.value.stepperLabel} rows=${rows.value} amount=${amount.value} onAmount=${changeAmount} />` : null}
      <//>`;
    };

    const ShowView = () => html`<div class="plan-show">
      <${ScrollPane} fill id="plan-show-scroll" label="Plan and confirm" safe>
        <div class="plan-show-inner">
          <div class="plan-show-column">
            <header class="plan-show-head">
              <h2>Plan, then confirm</h2>
              <p>Pick an act. The panel says what it will do and what it costs before anything is spent. Change the amount, then confirm or cancel.</p>
            </header>
            <section class="plan-show-box" aria-label="Way of paying">
              <h3>Way of paying</h3>
              <${Cluster} class="plan-show-ways">
                ${WAYS.map((each) => html`<${Button} key=${each.id} id=${'plan-way-' + each.id} pressed=${wayId.value === each.id} onClick=${() => switchWay(each.id)}>${each.label}<//>`)}
              <//>
              <p class="plan-show-note">${way.value.note}</p>
              <div class="plan-show-pools">${way.value.poolsOf(means.value).map((pool) => html`<${Pips} key=${pool.label} label=${pool.label} filled=${pool.filled} total=${pool.total} />`)}</div>
            </section>
            <section class="plan-show-box" aria-label="Acts">
              <h3>Acts</h3>
              <${List} key=${wayId.value} class="plan-show-acts" label="Acts" items=${way.value.acts} selected=${pickedId} render=${actView} onSelect=${(_selection, act) => pick(act.id)} />
            </section>
          </div>
          <div class="plan-show-column">
            ${panelView()}
            <p class="plan-show-status" role="status">${status.value}</p>
            <section class="plan-show-box" aria-label="What was done">
              <h3>What was done</h3>
              ${log.value.length ? html`<ol class="plan-show-log">${log.value.map((line, index) => html`<li key=${log.value.length - index}>${line}</li>`)}</ol>` : html`<p class="plan-show-note">Nothing yet.</p>`}
            </section>
          </div>
        </div>
      <//>
    </div>`;

    return { view: html`<${ShowView} />` };
  };

  Kit.register({
    id: 'plan',
    kind: 'workbench',
    name: 'Plan and confirm',
    tagline: 'See what an act will do and cost, change the amount, then confirm or cancel',
    hook: 'Two ways of paying, one panel',
    color: 0x8fb8de,
    order: 996,
    theme: { skin: 'glass' },
    create(ctx) {
      ctx.scene.background = ctx.make.color(BACKDROP_COLOR);
      const show = createShow();
      ctx.ui.mount(show.view);
      return { update: () => {} };
    },
  });
})();
