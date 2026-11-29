/**
 * Kit walk show: the screen that shows a walk planned on a grid before anything moves.
 *
 * Owns:  the `walk` screen (open the page with `?play=walk`): a made-up yard of open ground, rough ground and walls
 *        with one piece, the Scout. Pointing at a cell (a mouse over it, a first tap, or the keyboard cursor) draws
 *        the walk Kit.walk.plan finds, with the running total on each step, the cells within reach tinted, and the
 *        part past the budget drawn dashed; one line of words says it. Pressing the cell again (a click, a second
 *        tap, Enter) walks there when the walk is within the budget, and refuses in words when it is not. Switches
 *        choose the grid (four tilings), the cost (three unlike costs, one written here as a function), how much the
 *        Scout has to spend, and, on squares, whether the small grid view or the kit's full board draws it: the same
 *        plan feeding two unlike drawings. It plays the part of a game's page: what the ground is and what a step
 *        costs are rows of this file, handed to Kit.walk.
 * Does not own: walks and their costs (Kit.walk), the grid (Kit.tiling), the drawing (Kit.ui.GridView, Kit.ui.Board).
 *
 * @layer screens
 * @needs core tiling walk ui/core ui/scroll ui/button ui/layout ui/field ui/grid-logic ui/grid-view ui/board
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, signal, computed, css } = Kit.ui;
  const { ScrollPane, Button, Cluster, Slider, Toggle, GridView, Board } = Kit.ui;
  const { gridCellWords, gridIsOnBoard } = Kit.uiLogic;

  const BACKDROP_COLOR = 0x0e1218;
  /**
   * The yard, one text a row, one character a cell: "." open ground, "," rough ground, "#" a wall. The walls at the
   * lower right close off one cell, so a cell with no way to it can be pointed at.
   */
  const YARD = [
    '............',
    '..##....,,..',
    '..#.....,,,.',
    '..#..##.....',
    '.....#..,,..',
    '.,,..#......',
    '.,,,....###.',
    '........#.#.',
    '........###.',
  ];
  const COLUMNS = YARD[0].length;
  const ROWS = YARD.length;

  /**
   * What each character of the yard is: its words, how the grid view draws it, how many times the open-ground cost
   * a step onto it costs, whether a walker may step onto it, and the terrain row the kit's full board reads.
   * @type {Object<string, {id: string, label: string, fill: string, pattern: string, multiplier: number, canEnter: boolean, terrain: Object}>}
   */
  const GROUND = {
    '.': { id: 'open', label: 'Open ground', fill: '--panel', pattern: 'none', multiplier: 1, canEnter: true, terrain: { id: 'floor', label: 'Open ground' } },
    ',': { id: 'rough', label: 'Rough ground', fill: '--accent-soft', pattern: 'dots', multiplier: 2, canEnter: true, terrain: { id: 'rough', label: 'Rough ground', moveCost: 2 } },
    '#': { id: 'wall', label: 'Wall', fill: '--line', pattern: 'hatch', multiplier: 1, canEnter: false, terrain: { id: 'wall', label: 'Wall', blocksMove: true, blocksSight: true } },
  };

  /** The piece: where it starts and its name. */
  const SCOUT = { id: 'scout', name: 'Scout', start: { x: 1, y: 4 }, colour: '#7fc8a9' };
  /** What a cost is counted in, in this screen's words. */
  const UNIT = { one: 'pace', many: 'paces' };
  /** How much the Scout has to spend: at the start, and the range the slider gives, in paces. */
  const BUDGET = { start: 8, least: 1, most: 20 };
  /** What a step up the board costs under the cost this screen writes itself, in paces: a slope rising to the north. */
  const UPHILL_COST = 2;
  /** A step counts as up the board when it ends at least this much higher, in cells: more than rounding, less than any real step. */
  const RISE_LEAST = 1e-6;

  /** Every grid Kit.tiling has, in its order, named in its own words; a grid with no words is named by its key. */
  const GRIDS = Object.keys(Kit.tiling.KINDS).map((id) => ({ id, label: Kit.tiling.LABELS[id] || id }));
  /** What the screen reader says the keys do on this screen, in its own words (GridView's keysHint). */
  const WALK_KEYS_HINT = 'Arrow keys move the cursor and plan a walk to its cell. Enter or Space walks there.';
  /** A heavier grid line every this many cells, when the person asks for one: a common map scale. */
  const MAJOR_EVERY = 5;
  /** The grids the kit's full board can draw: it is a board of squares. */
  const SQUARE_GRIDS = ['square', 'square-sides'];

  /** Whether a step ends higher on the board than it starts. */
  const isUphill = (tiling, step) => tiling.centre(step.to).y < tiling.centre(step.from).y - RISE_LEAST;

  /** A cell away from every edge, for asking a tiling which steps it has. */
  const INNER_CELL = { x: 1, y: 1 };
  /** Whether a tiling has diagonal steps: a step that passes between two cells (Kit.tiling's beside). */
  const hasDiagonals = (tiling) => tiling.neighbours(INNER_CELL).some((next) => tiling.beside(INNER_CELL, next).length > 0);

  /**
   * The costs the switch offers: what a step over open ground costs, as a row handed to Kit.walk. The third is
   * written here as a function, to show that the cost is the caller's. Each note has words for a grid with
   * diagonal steps and for one without, so the words always fit the grid chosen. A cost that is only about
   * diagonal steps (needsDiagonals) is offered only on a grid that has them.
   * @type {Array<{id: string, label: string, needsDiagonals?: boolean, notes: {diagonals: string, none?: string}, openGround: function(Object): Object}>}
   */
  const COSTS = [
    {
      id: 'even',
      label: 'Every step costs 1',
      notes: { diagonals: 'Every step costs one pace, a diagonal one too.', none: 'Every step costs one pace.' },
      openGround: () => Kit.walk.flat(1),
    },
    {
      id: 'one-then-two',
      label: 'Diagonals 1, then 2',
      needsDiagonals: true,
      notes: { diagonals: 'The first diagonal step costs one pace, the second two, and so on; a step along a side costs one.' },
      openGround: () => Kit.walk.oneThenTwo(1),
    },
    {
      id: 'uphill',
      label: 'Uphill costs 2',
      notes: {
        diagonals: 'The yard rises to the north: a step that ends higher up the board costs ' + UPHILL_COST + ' paces.',
        none: 'The yard rises to the north: a step that ends higher up the board costs ' + UPHILL_COST + ' paces.',
      },
      openGround: (tiling) => ({ rhythm: 1, of: (step) => (isUphill(tiling, step) ? UPHILL_COST : 1) }),
    },
  ];

  /** Who may draw the yard while it is on squares. */
  const DRAWINGS = [
    { id: 'grid', label: 'The small grid view' },
    { id: 'board', label: "The kit's full board" },
  ];

  const groundAt = (cell) => GROUND[YARD[cell.y][cell.x]];
  const isOnYard = (cell) => gridIsOnBoard(COLUMNS, ROWS, cell);
  const isSameCell = (first, second) => Boolean(first && second && first.x === second.x && first.y === second.y);
  /** "1 pace", "6 paces"; "1 step", "4 steps". */
  const countOf = (count, one, many) => count + ' ' + (count === 1 ? one : many);
  const pacesOf = (count) => countOf(count, UNIT.one, UNIT.many);

  /** The kinds the grid view is handed: the ground rows in its words. */
  const KINDS = Object.fromEntries(Object.values(GROUND).map((row) => [row.id, { label: row.label, fill: row.fill, pattern: row.pattern }]));
  const kindOf = (cell) => groundAt(cell).id;

  /** The yard as the kit's full board reads ground: its size and the terrain of each cell. */
  const BOARD_GROUND = { w: COLUMNS, h: ROWS, get: (x, y) => (isOnYard({ x, y }) ? groundAt({ x, y }).terrain : null) };

  /**
   * The cost Kit.walk is handed: a step over open ground as the chosen row says, times what the ground asks, and
   * none onto a wall or off the yard.
   * @param {Object} tiling
   * @param {Object} costRow  a row of COSTS
   * @returns {Object} a Kit.walk cost rule
   */
  const costFor = (tiling, costRow) =>
    Kit.walk.through(costRow.openGround(tiling), {
      enters: (cell) => isOnYard(cell) && groundAt(cell).canEnter,
      multiplierOf: (cell) => groundAt(cell).multiplier,
    });

  /** The line of words for a planned walk. */
  const wordsOf = (plan, cell) => {
    if (!cell) return 'Point at a cell to plan a walk there.';
    if (!plan) return 'No way there: walls close it off.';
    const steps = plan.steps.length - 1;
    if (steps === 0) return 'The ' + SCOUT.name + ' stands here.';
    const left = plan.left;
    const leftWords = left > 0 ? left + ' left' : left === 0 ? 'none left' : -left + ' too many';
    return countOf(steps, 'step', 'steps') + ', ' + plan.total + ' of ' + pacesOf(plan.budget) + ': ' + leftWords;
  };

  css(`
    .walk-show { align-self: stretch; flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; pointer-events: auto; color: var(--ink); font-family: var(--body); }
    .walk-show-inner { box-sizing: border-box; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; width: 100%; max-width: 1160px; margin: 0 auto; padding: 4px 12px 24px; }
    .walk-show-column { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .walk-show-head h2 { margin: 0; font: 700 22px var(--display); }
    .walk-show-head p, .walk-show-note { margin: 0; color: var(--dim); font-size: 13px; line-height: 1.4; }
    .walk-show-head { display: flex; flex-direction: column; gap: 6px; }
    .walk-show-box { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: var(--ui-pad); border-radius: var(--radius-lg); background: var(--panel); border: var(--border) solid var(--line); box-shadow: var(--shadow); }
    .walk-show-box h3 { margin: 0; font: 700 11px var(--body); letter-spacing: var(--label-spacing); text-transform: var(--label-case); color: var(--dim); }
    .walk-show-plan { margin: 0; font: 700 16px var(--display); font-variant-numeric: tabular-nums; min-height: 1.4em; }
    .walk-show-status { margin: 0; min-height: 1.4em; font-size: 14px; line-height: 1.4; color: var(--dim); }
    .walk-show-full { position: relative; width: 100%; aspect-ratio: ${COLUMNS} / ${ROWS}; border-radius: var(--radius-lg); overflow: hidden; }
    @media (min-width: 880px) {
      .walk-show-inner { grid-template-columns: minmax(0, 1fr) minmax(0, 340px); align-items: start; padding-inline: 20px; }
    }
  `);

  /**
   * The state of the screen and everything that changes it.
   * @returns {{view: *, boardClientOf: function({x: number, y: number}): ({x: number, y: number}|null)}}
   */
  const createShow = () => {
    const gridId = signal(GRIDS[0].id);
    const costId = signal(COSTS[0].id);
    const budget = signal(BUDGET.start);
    const drawnWith = signal(DRAWINGS[0].id);
    const isMajorShown = signal(false);
    const piece = signal(SCOUT.start);
    const target = signal(null);
    const cursor = signal(null);
    // The piece the kit's full board says the person chose: drawn chosen until a cell is pressed.
    const chosenId = signal(null);
    // The status tells the last act, and only while the board still shows what that act left: it is kept with the
    // state it was said about, and is not shown once the plan, the piece, the grid, the cost or the budget changes.
    const status = signal({ text: '', about: null });
    // Whether the cell a finger lands on was already the planned one: a touch press then walks when it lifts.
    let wasPlannedWhenTouched = false;
    let boardHandle = null;

    const tiling = computed(() => Kit.tiling.of(gridId.value));
    // The costs this grid can have. A cost the person chose that this grid cannot have (diagonals on hexagons) is
    // kept as their choice, and the first cost is used and shown pressed meanwhile; back on squares the choice returns.
    const costsOffered = computed(() => COSTS.filter((row) => !row.needsDiagonals || hasDiagonals(tiling.value)));
    const costShownId = computed(() => (costsOffered.value.some((row) => row.id === costId.value) ? costId.value : costsOffered.value[0].id));
    const costRow = computed(() => COSTS.find((row) => row.id === costShownId.value));
    const cost = computed(() => costFor(tiling.value, costRow.value));
    const isSquares = computed(() => SQUARE_GRIDS.includes(gridId.value));
    const usesBoard = computed(() => isSquares.value && drawnWith.value === 'board');
    const options = () => ({ cost: cost.value, budget: budget.value, inside: isOnYard });
    const planTo = (cell) => Kit.walk.plan(tiling.value, piece.value, cell, options());
    const reach = computed(() => Kit.walk.reach(tiling.value, piece.value, options()));
    const plan = computed(() => (target.value ? planTo(target.value) : null));
    const labels = computed(() => (plan.value ? Kit.walk.labels(plan.value) : []));
    // One path, in the shape both drawings take: the grid view and the kit's full board are handed the same object.
    const pathShown = computed(() => (plan.value ? { cells: plan.value.steps, labels: labels.value } : null));
    /** What the board shows now, as one text: a status said about anything else is no longer shown. */
    const shownState = computed(() => [gridId.value, costShownId.value, budget.value, Kit.tiling.keyOf(piece.value), target.value ? Kit.tiling.keyOf(target.value) : ''].join('|'));
    const say = (text) => {
      status.value = { text, about: shownState.value };
    };
    const statusWords = computed(() => (status.value.about === shownState.value ? status.value.text : ''));
    const costNote = computed(() => (hasDiagonals(tiling.value) ? costRow.value.notes.diagonals : costRow.value.notes.none));

    const describeCell = (cell) => gridCellWords(cell) + ', ' + groundAt(cell).label + '. ' + wordsOf(planTo(cell), cell);

    /** Walks to a cell when the walk there is within the budget; otherwise says why not, and the Scout stays. */
    const walkTo = (cell) => {
      const walk = planTo(cell);
      const where = gridCellWords(cell).toLowerCase();
      if (!walk) {
        say('No way to ' + where + ': walls close it off. The ' + SCOUT.name + ' stays.');
        return;
      }
      if (walk.steps.length === 1) {
        say('The ' + SCOUT.name + ' is already there.');
        return;
      }
      if (!walk.isWithinBudget) {
        say('Too far: that walk costs ' + pacesOf(walk.total) + ' and the ' + SCOUT.name + ' has ' + pacesOf(walk.budget) + '. The ' + SCOUT.name + ' stays.');
        return;
      }
      piece.value = { x: cell.x, y: cell.y };
      target.value = null;
      say('The ' + SCOUT.name + ' walked ' + countOf(walk.steps.length - 1, 'step', 'steps') + ' to ' + where + ' for ' + pacesOf(walk.total) + '.');
    };

    /** The person points at a cell: its walk is planned and shown. A finger's landing is noted for its lifting. */
    const pointAt = (cell, how) => {
      if (how && how.by === 'touch') wasPlannedWhenTouched = isSameCell(target.value, cell);
      if (cell) target.value = cell;
    };

    /**
     * The person presses a cell. A press on the walk already shown walks it; any other press plans it first. With a
     * finger, the walk shown is the one planned before this tap landed, so a first tap plans and a second walks.
     */
    const pressAt = (cell, how) => {
      const isTouch = Boolean(how && how.by === 'touch');
      const isSecondPress = isTouch ? wasPlannedWhenTouched : isSameCell(target.value, cell);
      target.value = cell;
      if (isSecondPress) walkTo(cell);
      else say(isTouch ? 'Tap the cell again to walk there.' : 'Press the cell again to walk there.');
    };

    const moveCursor = (cell) => {
      cursor.value = cell;
      target.value = cell;
    };

    const set = (change) => {
      if (change.gridId) gridId.value = change.gridId;
      if (change.costId) costId.value = change.costId;
      if (change.drawnWith) drawnWith.value = change.drawnWith;
    };

    /** What the kit's full board reports, answered the way the grid view's reports are. */
    const onBoardIntent = (intent) => {
      if (intent.type === 'pieceChosen') chosenId.value = intent.id;
      if (intent.type === 'cellChosen') pressAt({ x: intent.x, y: intent.y }, { by: 'board' });
      if (intent.type === 'cellFocused') moveCursor({ x: intent.x, y: intent.y });
      if (intent.type === 'pointerMoved' && intent.point) {
        const cell = { x: Math.floor(intent.point.x), y: Math.floor(intent.point.y) };
        if (isOnYard(cell)) pointAt(cell, { by: 'board' });
      }
    };

    const GridDrawing = () => html`<${GridView}
      class="walk-show-grid"
      label="The yard"
      tiling=${tiling.value}
      columns=${COLUMNS}
      rows=${ROWS}
      kindOf=${kindOf}
      kinds=${KINDS}
      tints=${[{ id: 'reach', cells: reach.value, fill: SCOUT.colour, label: 'Within reach of the ' + SCOUT.name }]}
      path=${pathShown.value}
      markers=${[{ id: SCOUT.id, x: piece.value.x, y: piece.value.y, label: SCOUT.name, fill: SCOUT.colour }]}
      gridMajorEvery=${isMajorShown.value ? MAJOR_EVERY : 0}
      keysHint=${WALK_KEYS_HINT}
      cursor=${cursor.value}
      onCursorMoved=${moveCursor}
      onCellPointed=${pointAt}
      onCellPressed=${pressAt}
      describeCell=${describeCell}
    />`;

    const BoardDrawing = () => html`<div class="walk-show-full">
      <${Board}
        label="The yard, drawn by the kit's full board"
        board=${BOARD_GROUND}
        scale=${{ unitsPerCell: 1, unitName: UNIT.many, rule: gridId.value === 'square-sides' ? 'manhattan' : 'equal' }}
        pieces=${[{ id: SCOUT.id, x: piece.value.x, y: piece.value.y, name: SCOUT.name, glyph: SCOUT.name[0] }]}
        selected=${chosenId.value}
        gridMajorEvery=${isMajorShown.value ? MAJOR_EVERY : 0}
        overlays=${{ reach: { pieceId: SCOUT.id, budget: budget.value, cells: reach.value }, path: pathShown.value }}
        onIntent=${onBoardIntent}
        onReady=${(handle) => {
          boardHandle = handle;
        }}
      />
    </div>`;

    const switchView = (rows, chosen, idPrefix, onPick) => html`<${Cluster}>
      ${rows.map((row) => html`<${Button} key=${row.id} id=${idPrefix + row.id} pressed=${chosen === row.id} onClick=${() => onPick(row.id)}>${row.label}<//>`)}
    <//>`;

    const ShowView = () => html`<div class="walk-show">
      <${ScrollPane} fill id="walk-show-scroll" label="Plan a walk" safe>
        <div class="walk-show-inner">
          <div class="walk-show-column">
            <header class="walk-show-head">
              <h2>Plan a walk</h2>
              <p>Point at a cell to see the walk there and what each step costs. Press it again to walk. Rough ground costs twice as much; walls cannot be crossed.</p>
            </header>
            ${usesBoard.value ? html`<${BoardDrawing} />` : html`<${GridDrawing} />`}
            <p class="walk-show-plan">${wordsOf(plan.value, target.value)}</p>
            <p class="walk-show-status" role="status">${statusWords.value}</p>
          </div>
          <div class="walk-show-column">
            <section class="walk-show-box" aria-label="Grid">
              <h3>Grid</h3>
              ${switchView(GRIDS, gridId.value, 'walk-grid-', (id) => set({ gridId: id }))}
              ${isSquares.value ? html`<${Toggle} id="walk-major" label=${'A heavier line every ' + MAJOR_EVERY + ' cells'} checked=${isMajorShown} />` : null}
            </section>
            <section class="walk-show-box" aria-label="Cost">
              <h3>What a step costs</h3>
              ${switchView(costsOffered.value, costShownId.value, 'walk-cost-', (id) => set({ costId: id }))}
              <p class="walk-show-note">${costNote.value}</p>
            </section>
            <section class="walk-show-box" aria-label="Budget">
              <${Slider} id="walk-budget" label=${'The ' + SCOUT.name + ' has'} value=${budget} min=${BUDGET.least} max=${BUDGET.most} step=${1} format=${pacesOf} />
            </section>
            ${isSquares.value
              ? html`<section class="walk-show-box" aria-label="Drawn with">
                  <h3>Drawn with</h3>
                  ${switchView(DRAWINGS, drawnWith.value, 'walk-drawn-', (id) => set({ drawnWith: id }))}
                </section>`
              : null}
          </div>
        </div>
      <//>
    </div>`;

    /** Where the centre of a cell is in the window while the full board draws the yard; null while it does not. */
    const boardClientOf = (cell) => (boardHandle && usesBoard.value ? boardHandle.toClient({ x: cell.x + 0.5, y: cell.y + 0.5 }) : null);

    return { view: html`<${ShowView} />`, boardClientOf };
  };

  Kit.register({
    id: 'walk',
    kind: 'workbench',
    name: 'Plan a walk',
    tagline: 'Point at a cell: see the walk, the cost of each step and where the budget runs out',
    hook: 'Squares or hexagons, any cost',
    color: 0x7fc8a9,
    order: 994,
    theme: { skin: 'glass' },
    create(ctx) {
      ctx.scene.background = ctx.make.color(BACKDROP_COLOR);
      const show = createShow();
      ctx.ui.mount(show.view);
      // For the page test: where to point at a cell of the full board, which draws on canvases with no element per cell.
      Kit.walkShow = { boardClientOf: show.boardClientOf };
      return { update: () => {} };
    },
  });
})();
