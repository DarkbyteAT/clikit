/**
 * Kit walk: a planned walk over a tiling, and what each step of it costs.
 *
 * Owns:  Kit.walk - `plan` (the cheapest walk between two cells under a cost the caller gives, with the cost of
 *        each step and the running total), `priced` (the same figures for a walk the caller already has, such as
 *        one a hand dragged), `reach` (every cell a budget reaches), `labels` (the words to draw on each step),
 *        and three ready costs: `flat`, `oneThenTwo` and `through`.
 * Does not own: the grid (Kit.tiling), what stands in a cell, what a rule system charges for a step (the caller's
 *        cost says), or drawing. Kit.measure in kit/sight.js keeps its own route for square boards with one
 *        multiplier a cell; this file is for a cost the caller writes, on any tiling, with every step priced.
 *
 * Hidden ground: a walk is only as secret as what its cost reads. A walk shown to one viewer is planned with a
 * cost and an `inside` built from what that viewer knows; one planned over the whole map and then cut to seen
 * cells still tells unseen walls and ground through its shape and its figures (kit/BOARD.md, "The page's job").
 *
 * Units: a cost is in whatever the caller counts movement in (feet, metres, movement points). The kit never
 * converts it; a budget and every figure handed back are in the same unit.
 *
 * @layer models
 * @needs core tiling
 */
(() => {
  /**
   * The most states one search looks at before it gives up with an error. A state is a cell (times the rule's
   * rhythm). A search with no edge to its board and no budget would otherwise never end; 200,000 is a board
   * 316 cells a side, far past any board the kit draws, and takes well under a second.
   */
  const MOST_STATES_SEARCHED = 200000;
  /** Diagonal steps after which the `oneThenTwo` cost repeats: the first costs one step, the second two, and so on. */
  const ONE_THEN_TWO_RHYTHM = 2;
  /** How many steps' worth every second diagonal step costs under `oneThenTwo`. */
  const DEAR_DIAGONAL_STEPS = 2;
  /** Decimal places a label keeps when a cost is not a whole number. */
  const LABEL_DECIMALS = 1;

  /**
   * @typedef {{x: number, y: number}} Cell
   */
  /**
   * @typedef {Object} Step   one step of a walk, as a cost is asked about it
   * @property {Cell} from
   * @property {Cell} to
   * @property {boolean} isDiagonal        a step to a square's corner neighbour
   * @property {number} diagonalsBefore    diagonal steps taken earlier in this walk, counted round the rule's rhythm (0 up to rhythm - 1)
   * @property {Cell[]} beside             for a diagonal step, the two cells it passes between; else none
   */
  /**
   * @callback StepCost
   * @param {Step} step
   * @returns {number} what the step costs, in the caller's unit: 0 or more. Infinity (or null) means the step cannot be taken
   */
  /**
   * @typedef {Object} CostRule
   * @property {StepCost} of
   * @property {number} [rhythm]  how many diagonal steps it takes for the rule's prices to repeat. 1 (the default)
   *                              when a diagonal step always costs the same; 2 for a rule whose diagonals cost 1, 2, 1, 2
   */
  /**
   * @typedef {Object} WalkStep
   * @property {number} x
   * @property {number} y
   * @property {number} cost            what stepping onto this cell cost; 0 for the cell the walk starts on
   * @property {number} total           the cost of the walk as far as this cell
   * @property {boolean} isOverBudget   true when the walk as far as this cell costs more than the budget
   */
  /**
   * @typedef {Object} WalkPlan
   * @property {WalkStep[]} steps          the cells of the walk in order; the first is where it starts
   * @property {number} total              what the whole walk costs
   * @property {number|null} budget        the budget it was planned against; null when none was given
   * @property {number|null} left          the budget less the total (negative when over); null with no budget
   * @property {boolean} isWithinBudget    true with no budget
   * @property {number} affordableSteps    how many steps (the start not counted) fit the budget; all of them with no budget
   * @property {number|null} refusedAt     only from `priced`: the place in the list handed in of the first cell that
   *                                       could not be stepped onto (the steps end before it); null when every step was taken
   */

  /** @param {string} message @returns {never} */
  function fail(message) {
    throw new Error('Kit.walk: ' + message);
  }

  /**
   * A cost in the shape the search uses, from either shape a caller may hand in.
   * @param {CostRule|StepCost} cost
   * @param {string} caller  the function asked, for the error
   * @returns {{of: StepCost, rhythm: number}}
   */
  const ruleOf = (cost, caller) => {
    const rule = typeof cost === 'function' ? { of: cost } : cost;
    if (!rule || typeof rule.of !== 'function') fail(caller + ' needs a cost; fix: pass { cost: Kit.walk.flat(1) }, another ready cost, or your own function (step) => number');
    const rhythm = rule.rhythm === undefined ? 1 : rule.rhythm;
    if (!Number.isInteger(rhythm) || rhythm < 1) fail(caller + ': the cost has rhythm ' + rhythm + '; fix: a whole number, 1 or more');
    return { of: rule.of, rhythm };
  };

  /**
   * What one step costs, with the cost's answer checked.
   * @param {{of: StepCost}} rule
   * @param {Step} step
   * @returns {number} 0 or more, or Infinity for a step that cannot be taken
   * @throws when the cost answers with a negative number or something that is not a number
   */
  const priceOf = (rule, step) => {
    const price = rule.of(step);
    if (price === null || price === Infinity) return Infinity;
    if (typeof price !== 'number' || Number.isNaN(price) || price < 0) fail('the cost answered ' + price + ' for the step from (' + step.from.x + ', ' + step.from.y + ') to (' + step.to.x + ', ' + step.to.y + '); fix: return 0 or more, or Infinity for a step that cannot be taken');
    return price;
  };

  /** @param {*} cell @param {string} name @param {string} caller */
  const requireCell = (cell, name, caller) => {
    if (!Kit.tiling.isCell(cell)) fail(caller + ': ' + name + ' is not a cell (got ' + JSON.stringify(cell) + '); fix: pass { x, y } with whole numbers');
  };

  /**
   * A queue that hands back its smallest item first: a binary heap ordered by cost, then by a tie-breaker, then by
   * the order items went in, so the same search always gives the same walk. (kit/sight.js keeps a heap of its own
   * for its routes; see the friction log in METRICS.md.)
   * @returns {{push: function(number, number, *): void, pop: function(): *, size: function(): number}}
   */
  function cheapestFirstQueue() {
    const items = [];
    let pushed = 0;
    const isBefore = (first, second) => first.cost < second.cost || (first.cost === second.cost && (first.tie < second.tie || (first.tie === second.tie && first.order < second.order)));
    const swap = (first, second) => ([items[first], items[second]] = [items[second], items[first]]);
    return {
      size: () => items.length,
      push(cost, tie, value) {
        items.push({ cost, tie, order: pushed++, value });
        // Lift the new item until its parent is no later than it.
        for (let index = items.length - 1; index > 0; ) {
          const parent = (index - 1) >> 1;
          if (!isBefore(items[index], items[parent])) break;
          swap(parent, index);
          index = parent;
        }
      },
      pop() {
        const top = items[0], last = items.pop();
        if (!items.length) return top.value;
        items[0] = last;
        // Sink the moved item, always towards the earlier child.
        for (let index = 0; ; ) {
          const left = 2 * index + 1, right = left + 1;
          let earliest = index;
          if (left < items.length && isBefore(items[left], items[earliest])) earliest = left;
          if (right < items.length && isBefore(items[right], items[earliest])) earliest = right;
          if (earliest === index) break;
          swap(earliest, index);
          index = earliest;
        }
        return top.value;
      },
    };
  }

  /**
   * The search `plan` and `reach` share: outwards from a cell, cheapest first (Dijkstra's algorithm), until the
   * destination is taken off the queue or nothing within `mostCost` is left. A state is a cell together with how
   * many diagonal steps the walk to it has taken, counted round the rule's rhythm, because under a rule such as
   * `oneThenTwo` the same cell reached after one diagonal step and after two is not the same place to go on from.
   * @param {Object} tiling                     a Kit.tiling
   * @param {Cell} from
   * @param {{of: StepCost, rhythm: number}} rule
   * @param {{inside: function(Cell): boolean, mostCost: number, mostCells: number, hasEdge: boolean, to: (Cell|null)}} bounds
   *   mostCells: how many cells (times the rule's rhythm) the search may settle before it stops with an error;
   *   hasEdge: whether the caller gave the board an edge, so the error names the fix that is left
   * @returns {{states: Map<string, {cell: Cell, phase: number, total: number, cost: number, cameFrom: (string|null)}>, endKey: (string|null)}}
   *   every state reached, by key, and the key of the cheapest state on the destination (null when it was not reached)
   * @complexity O(n log n) time and O(n) space, n = states cheaper to reach than the destination or than mostCost
   */
  function spread(tiling, from, rule, { inside, mostCost, mostCells, hasEdge, to }) {
    const stateKey = (cell, phase) => Kit.tiling.keyOf(cell) + '|' + phase;
    const startKey = stateKey(from, 0);
    const states = new Map([[startKey, { cell: from, phase: 0, total: 0, cost: 0, cameFrom: null }]]);
    const settled = new Set();
    // Among walks of the same cost, the one whose cells lie nearer the destination comes first, so a walk over open ground heads straight there.
    const target = to ? tiling.centre(to) : null;
    const tieOf = (cell) => (target ? Math.hypot(tiling.centre(cell).x - target.x, tiling.centre(cell).y - target.y) : 0);
    const queue = cheapestFirstQueue();
    queue.push(0, tieOf(from), startKey);
    while (queue.size()) {
      const key = queue.pop();
      if (settled.has(key)) continue;
      settled.add(key);
      if (settled.size > mostCells) fail(searchTooWide(mostCells, hasEdge));
      const here = states.get(key);
      if (to && here.cell.x === to.x && here.cell.y === to.y) return { states, endKey: key };
      tiling.neighbours(here.cell).forEach((neighbour) => {
        const cell = { x: neighbour.x, y: neighbour.y };
        if (!inside(cell)) return;
        const price = priceOf(rule, { from: here.cell, to: cell, isDiagonal: neighbour.isDiagonal, diagonalsBefore: here.phase, beside: tiling.beside(here.cell, cell) });
        // A step that cannot be taken leads nowhere; without this line a refused step would count as a walk of endless cost.
        if (price === Infinity) return;
        const total = here.total + price;
        if (total > mostCost) return;
        const phase = neighbour.isDiagonal ? (here.phase + 1) % rule.rhythm : here.phase;
        const nextKey = stateKey(cell, phase);
        const known = states.get(nextKey);
        if (known && known.total <= total) return;
        states.set(nextKey, { cell, phase, total, cost: price, cameFrom: key });
        queue.push(total, tieOf(cell), nextKey);
      });
    }
    return { states, endKey: null };
  }

  /**
   * A list of priced cells as a plan, measured against a budget.
   * @param {Array<{x: number, y: number, cost: number, total: number}>} priced  the walk's cells, the start first
   * @param {number|undefined|null} budget
   * @param {number|null} refusedAt
   * @returns {WalkPlan}
   */
  const planOf = (priced, budget, refusedAt) => {
    const hasBudget = typeof budget === 'number';
    const steps = priced.map((step) => ({ ...step, isOverBudget: hasBudget && step.total > budget }));
    const total = steps.length ? steps[steps.length - 1].total : 0;
    return {
      steps,
      total,
      budget: hasBudget ? budget : null,
      left: hasBudget ? budget - total : null,
      isWithinBudget: !hasBudget || total <= budget,
      affordableSteps: steps.filter((step, index) => index > 0 && !step.isOverBudget).length,
      refusedAt,
    };
  };

  /**
   * The words of the error when a search has looked at more cells than it may. The fix it names depends on what the
   * caller already gave: a board with an edge that is simply larger than the limit needs the limit raised.
   * @param {number} mostCells
   * @param {boolean} hasEdge   the caller passed inside
   * @returns {string}
   */
  const searchTooWide = (mostCells, hasEdge) => {
    const start = 'the search looked at more than ' + mostCells + ' cells without ending; fix: ';
    if (hasEdge) return start + 'pass a budget or mostCost to stop it sooner, or raise mostCells if the board is larger than that, and make sure open ground costs more than 0';
    return start + 'pass inside (the board\'s edge), or a budget or mostCost, and make sure open ground costs more than 0';
  };

  /** Throws unless the caller handed in options: every search needs at least a cost. */
  const requireOptions = (options, caller) => {
    if (!options || typeof options !== 'object') fail(caller + ' needs options; fix: pass { cost: Kit.walk.flat(1) }, another ready cost, or your own function (step) => number');
  };

  /** Checks the options every search shares, and gives the search its bounds. */
  const boundsOf = (options, caller) => {
    const { inside, budget, mostCost } = options;
    if (inside !== undefined && typeof inside !== 'function') fail(caller + ': inside is not a function; fix: pass (cell) => boolean, true for cells on the board');
    if (budget !== undefined && budget !== null && (typeof budget !== 'number' || Number.isNaN(budget) || budget < 0)) fail(caller + ': budget is ' + budget + '; fix: pass 0 or more, in the unit the cost uses');
    const mostCells = options.mostCells === undefined ? MOST_STATES_SEARCHED : options.mostCells;
    if (!Number.isInteger(mostCells) || mostCells < 1) fail(caller + ': mostCells is ' + options.mostCells + '; fix: pass a whole number, 1 or more (the default is ' + MOST_STATES_SEARCHED + ')');
    return { inside: inside || (() => true), mostCost: typeof mostCost === 'number' ? mostCost : Infinity, mostCells, hasEdge: typeof inside === 'function' };
  };

  /**
   * The cheapest walk from one cell to another under the caller's cost, with what each step costs and the running
   * total. Give a budget and each step also says whether the walk is still within it, so a page can draw the part
   * a piece can afford one way and the rest another.
   * @param {Object} tiling                 a Kit.tiling (Kit.tiling.square(), Kit.tiling.hex())
   * @param {Cell} from
   * @param {Cell} to
   * @param {Object} options
   * @param {CostRule|StepCost} options.cost       what a step costs: a ready cost (flat, oneThenTwo, through) or the caller's own
   * @param {function(Cell): boolean} [options.inside]  true for cells on the board; without it the board has no edge
   * @param {number} [options.budget]              how much the walker has to spend. The walk may cost more: its steps say where it runs out
   * @param {number} [options.mostCost]            give up beyond this cost. Pass the budget here too when a walk past the budget is of no use
   * @param {number} [options.mostCells]           how many cells the search may look at before it stops with an error (default
   *   MOST_STATES_SEARCHED, 200,000): raise it for a board larger than that, lower it to keep a search short
   * @returns {WalkPlan|null} null when there is no way (or none within mostCost)
   * @throws when a cell is not a cell, the cost is missing or answers with something that is not a cost, or the search cannot end
   * @complexity O(n log n) time and O(n) space, n = cells cheaper to reach than the destination, times the cost's rhythm
   * @example
   * const plan = Kit.walk.plan(Kit.tiling.square(), { x: 1, y: 1 }, { x: 6, y: 4 }, { cost: Kit.walk.oneThenTwo(5), budget: 30, inside });
   * plan.steps.map((step) => step.total)   // [0, 5, 15, 20, 25, 30]
   */
  function plan(tiling, from, to, options) {
    requireOptions(options, 'plan');
    requireCell(from, 'from', 'plan');
    requireCell(to, 'to', 'plan');
    const rule = ruleOf(options.cost, 'plan');
    const bounds = boundsOf(options, 'plan');
    if (!bounds.inside(to)) return null;
    const { states, endKey } = spread(tiling, from, rule, { ...bounds, to });
    if (endKey === null) return null;
    const priced = [];
    for (let key = endKey; key !== null; key = states.get(key).cameFrom) {
      const state = states.get(key);
      priced.unshift({ x: state.cell.x, y: state.cell.y, cost: state.cost, total: state.total });
    }
    return planOf(priced, options.budget, null);
  }

  /**
   * What a walk the caller already has costs, step by step: the cells a hand dragged a piece through, or a route
   * a rule system chose. The cells are priced in the order given; the walk ends before the first step the cost
   * refuses, and `refusedAt` says where that was.
   * @param {Object} tiling
   * @param {Cell[]} cells                  the walk, its starting cell first; each must be next to the one before
   * @param {{cost: (CostRule|StepCost), budget?: number}} options
   * @returns {WalkPlan}
   * @throws when a cell is not next to the one before it, naming its place in the list
   * @complexity O(cells) time and space
   * @example Kit.walk.priced(Kit.tiling.hex(), draggedCells, { cost: Kit.walk.flat(1), budget: 4 }).left
   */
  function priced(tiling, cells, options) {
    requireOptions(options, 'priced');
    if (!Array.isArray(cells) || !cells.length) fail('priced needs the cells of a walk, the starting cell first (got ' + (Array.isArray(cells) ? 'an empty list' : typeof cells) + ')');
    cells.forEach((cell, index) => requireCell(cell, 'cells[' + index + ']', 'priced'));
    const rule = ruleOf(options.cost, 'priced');
    boundsOf(options, 'priced');
    const walk = [{ x: cells[0].x, y: cells[0].y, cost: 0, total: 0 }];
    let diagonals = 0;
    for (let index = 1; index < cells.length; index++) {
      const from = cells[index - 1], to = cells[index];
      const neighbour = tiling.neighbours(from).find((candidate) => candidate.x === to.x && candidate.y === to.y);
      if (!neighbour) fail('priced: cells[' + index + '] (' + to.x + ', ' + to.y + ') is not next to cells[' + (index - 1) + '] (' + from.x + ', ' + from.y + ') on a ' + tiling.id + ' grid; fix: hand in every cell the walk passes through');
      const price = priceOf(rule, { from, to, isDiagonal: neighbour.isDiagonal, diagonalsBefore: diagonals % rule.rhythm, beside: tiling.beside(from, to) });
      if (price === Infinity) return planOf(walk, options.budget, index);
      if (neighbour.isDiagonal) diagonals += 1;
      walk.push({ x: to.x, y: to.y, cost: price, total: walk[walk.length - 1].total + price });
    }
    return planOf(walk, options.budget, null);
  }

  /**
   * Every cell a walk can end on within a budget, each with what the cheapest walk to it costs: where a piece may
   * move this turn. The same search as `plan`, so a cell is listed exactly when `plan` finds a walk to it that is
   * within the budget.
   * @param {Object} tiling
   * @param {Cell} from                     where the walk starts; not listed
   * @param {{cost: (CostRule|StepCost), budget: number, inside?: function(Cell): boolean, mostCells?: number}} options
   * @returns {Array<{x: number, y: number, cost: number}>} nearest first, then row by row
   * @throws when no budget is given: without one the search would not end
   * @complexity O(n log n) time and O(n) space, n = cells within the budget, times the cost's rhythm
   * @example Kit.walk.reach(Kit.tiling.hex(), { x: 4, y: 4 }, { cost: Kit.walk.flat(1), budget: 3 }).length   // 36
   */
  function reach(tiling, from, options) {
    requireOptions(options, 'reach');
    requireCell(from, 'from', 'reach');
    const rule = ruleOf(options.cost, 'reach');
    const bounds = boundsOf(options, 'reach');
    if (typeof options.budget !== 'number') fail('reach needs a budget; fix: pass { budget } in the unit the cost uses');
    const { states } = spread(tiling, from, rule, { ...bounds, mostCost: options.budget, to: null });
    const cheapest = new Map();
    states.forEach((state) => {
      const key = Kit.tiling.keyOf(state.cell);
      if (!cheapest.has(key) || state.total < cheapest.get(key).cost) cheapest.set(key, { x: state.cell.x, y: state.cell.y, cost: state.total });
    });
    cheapest.delete(Kit.tiling.keyOf(from));
    return [...cheapest.values()].sort((first, second) => first.cost - second.cost || first.y - second.y || first.x - second.x);
  }

  /** A cost as text: whole numbers as they are, others to one decimal place. */
  const costText = (cost) => (Number.isInteger(cost) ? String(cost) : cost.toFixed(LABEL_DECIMALS));

  /**
   * The words to draw on each step of a plan: the running total on each cell (or each step's own cost), with the
   * unit's name on the last. The starting cell has no label.
   * @param {WalkPlan} walkPlan
   * @param {{show?: 'total'|'step', unitName?: string}} [options]  show: which figure each cell carries (default 'total')
   * @returns {Array<{x: number, y: number, text: string, isOverBudget: boolean}>}
   * @throws when show is neither 'total' nor 'step'
   * @complexity O(steps) time and space
   * @example Kit.walk.labels(plan, { unitName: 'ft' }).map((label) => label.text)   // ['5', '15', '20 ft']
   */
  function labels(walkPlan, { show = 'total', unitName = '' } = {}) {
    if (show !== 'total' && show !== 'step') fail('labels({ show }) got "' + show + '"; fix: pass "total" or "step"');
    const last = walkPlan.steps.length - 1;
    return walkPlan.steps.slice(1).map((step, index) => ({
      x: step.x,
      y: step.y,
      text: costText(show === 'total' ? step.total : step.cost) + (unitName && index + 1 === last ? ' ' + unitName : ''),
      isOverBudget: step.isOverBudget,
    }));
  }

  /**
   * A cost that charges the same for every step, a square's diagonal steps included.
   * @param {number} [perStep=1]  what one step costs, in the caller's unit
   * @returns {CostRule}
   * @example Kit.walk.flat(5)   // five feet a square, any direction
   */
  const flat = (perStep = 1) => ({ rhythm: 1, of: () => perStep });

  /**
   * A cost whose diagonal steps cost one step, then two, then one, in turn (the count many square-grid games
   * use so that a diagonal walk is not shorter than it looks). Steps to a side neighbour always cost one.
   * Named for what it charges: `Kit.measure`'s rule 'alternating' (kit/sight.js) is the same count along a ruler,
   * but its search charges every diagonal step 1.5, so its reach is not this one's.
   * @param {number} [perStep=1]  what one ordinary step costs, in the caller's unit
   * @returns {CostRule}
   * @example Kit.walk.oneThenTwo(5)   // diagonals cost 5, 10, 5, 10 ...
   */
  const oneThenTwo = (perStep = 1) => ({
    rhythm: ONE_THEN_TWO_RHYTHM,
    of: (step) => (step.isDiagonal && step.diagonalsBefore % ONE_THEN_TWO_RHYTHM === 1 ? DEAR_DIAGONAL_STEPS * perStep : perStep),
  });

  /**
   * A cost made from another by saying what is in the way: cells that cannot be entered, ground that costs more to
   * cross, and boundaries that cannot be stepped over. What each of those is on the caller's board is the caller's
   * to say; this only puts the answers together.
   * @param {CostRule|StepCost} cost        the cost of a step over open ground
   * @param {Object} ground
   * @param {function(Cell): boolean} [ground.enters]        true for a cell a walker may step onto (default: every cell)
   * @param {function(Cell): number} [ground.multiplierOf]   how many times the open-ground cost entering a cell costs (2 for rough ground; default 1)
   * @param {function(Cell, Cell): boolean} [ground.blocksStep]  true when something on the boundary stops this step (a thin wall, a shut door)
   * @param {boolean} [ground.cutsCorners=false]             false: a diagonal step is refused when either cell it passes between cannot be entered
   * @returns {CostRule} with the rhythm of the cost it was made from
   * @complexity O(1) time and space for each step priced, beyond what the caller's own answers take
   * @example
   * // over a made map, or a viewer's own map (ground the viewer does not know stops a step):
   * const board = Kit.mapMake.boardOf(map, { unknown: Kit.mapMake.UNKNOWN_GROUND });
   * const cost = Kit.walk.through(Kit.walk.oneThenTwo(5), {
   *   enters: (cell) => board.inside(cell.x, cell.y) && !board.get(cell.x, cell.y).blocksMove,
   *   multiplierOf: (cell) => board.get(cell.x, cell.y).moveCost,
   *   blocksStep: (from, to) => board.edges.stopsStep(from.x, from.y, to.x, to.y),
   * });
   * // the same as Kit.mapMake.walkCost(board, { cost: Kit.walk.oneThenTwo(5) })
   */
  const through = (cost, { enters = () => true, multiplierOf = () => 1, blocksStep = () => false, cutsCorners = false } = {}) => {
    const open = ruleOf(cost, 'through');
    return {
      rhythm: open.rhythm,
      of: (step) => {
        if (!enters(step.to)) return Infinity;
        if (!cutsCorners && step.beside.some((cell) => !enters(cell))) return Infinity;
        if (blocksStep(step.from, step.to)) return Infinity;
        return priceOf(open, step) * multiplierOf(step.to);
      },
    };
  };

  /**
   * Each step label with the place in a path it belongs to. Labels are read in order, as `labels` gives them: each
   * is matched to the next cell of the path, after the last match, that is the very cell it names (the same whole
   * numbers; a label with a fraction or a text for a coordinate names no cell). A label that matches no later cell
   * is left out. A label belongs to a place, not to a cell, so a walk that crosses one cell twice keeps each label
   * on its own visit.
   * @param {Cell[]} cells   the path, in order
   * @param {Array<{x: number, y: number, text: string, isOverBudget?: boolean}>|undefined} stepLabels
   * @returns {Array<{place: number, label: {x: number, y: number, text: string, isOverBudget?: boolean}}>}
   * @complexity O(cells + labels) time and space: the cells are read once, and each visit to a cell is passed over
   *   at most once however many labels name it (a path and its labels may come from another player)
   * @example Kit.walk.labelsByPlace(plan.steps, Kit.walk.labels(plan))[0].place   // 1: the first label is on the second cell
   */
  function labelsByPlace(cells, stepLabels) {
    // Every place each cell is visited at, in order, with how many of them the labels so far have passed.
    const visits = new Map();
    cells.forEach((cell, place) => {
      if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y)) return;
      const key = Kit.tiling.keyOf(cell);
      if (!visits.has(key)) visits.set(key, { places: [], passed: 0 });
      visits.get(key).places.push(place);
    });
    const placed = [];
    let from = 0;
    (Array.isArray(stepLabels) ? stepLabels : []).forEach((label) => {
      const isCell = !!label && Number.isInteger(label.x) && Number.isInteger(label.y);
      const visit = isCell ? visits.get(Kit.tiling.keyOf(label)) : undefined;
      if (!visit) return;
      // Places before the last match can never be used again, so they are passed for good.
      while (visit.passed < visit.places.length && visit.places[visit.passed] < from) visit.passed++;
      if (visit.passed === visit.places.length) return;
      const place = visit.places[visit.passed];
      placed.push({ place, label });
      from = place + 1;
    });
    return placed;
  }

  /**
   * Where a path passes its budget: the place of the first cell that says so itself (a plan's step does) or whose
   * label says so. Every view that draws a path asks this, so a path is past its budget from the same cell in each.
   * @param {Array<{x: number, y: number, isOverBudget?: boolean}>} cells   the path, in order (a plan's steps, or bare cells)
   * @param {Array<{x: number, y: number, text: string, isOverBudget?: boolean}>} [stepLabels]
   * @returns {number|null} a place in cells; null for a path within its budget
   * @complexity O(cells + labels)
   * @example Kit.walk.pastFrom(Kit.walk.plan(Kit.tiling.square(), { x: 0, y: 0 }, { x: 6, y: 0 }, { cost: Kit.walk.flat(1), budget: 3 }).steps)   // 4: the fifth cell costs 4
   */
  function pastFrom(cells, stepLabels) {
    const saidByCell = cells.findIndex((cell) => !!cell && cell.isOverBudget === true);
    const saidByLabel = labelsByPlace(cells, stepLabels).filter((placed) => placed.label.isOverBudget === true).map((placed) => placed.place);
    const places = saidByCell >= 0 ? [saidByCell, ...saidByLabel] : saidByLabel;
    return places.length ? Math.min(...places) : null;
  }

  Kit.walk = { MOST_STATES_SEARCHED, plan, priced, reach, labels, labelsByPlace, pastFrom, flat, oneThenTwo, through };
})();
