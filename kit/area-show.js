/**
 * Kit area show: the screen that lays an area on a grid and shows which cells it covers, under a counting rule the
 * person changes.
 *
 * Owns:  the `areas` screen (open the page with `?play=areas`): an open board on which a press places where an area
 *        starts, pulled to a grid corner, a cell's centre or left exactly where pointed (Kit.area.SNAPS). Switches
 *        choose the grid (four tilings), the shape (every row of Kit.area.SHAPES, read from the table), its size and
 *        the way it points, and the counting rule (every row of Kit.area.COUNTS, and a least share the person sets).
 *        The cells Kit.area.cells counts are tinted by how much of each is covered, the true outline (Kit.area.edge)
 *        is drawn over them, and one line of words says how many cells count and under which rule.
 * Does not own: the shapes, the counting or the snapping (Kit.area), the grid (Kit.tiling), the drawing (Kit.ui.GridView).
 *
 * @layer screens
 * @needs core tiling area ui/core ui/scroll ui/button ui/layout ui/field ui/grid-logic ui/grid-view
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, signal, computed, css } = Kit.ui;
  const { ScrollPane, Button, Cluster, Select, Slider, GridView } = Kit.ui;
  const { gridCellWords, gridIsOnBoard, gridBox } = Kit.uiLogic;

  const BACKDROP_COLOR = 0x0e1218;
  /** The board, in cells: room for a circle of radius 4 laid from its middle corner with a cell to spare all round. */
  const COLUMNS = 12;
  const ROWS = 10;
  /** The size of the area: at the start, and the range the slider gives, in cells. */
  const SIZE = { start: 4, least: 0.5, most: 6, step: 0.5 };
  /** Which way a cone, a line or a square points, in degrees: the slider's range and step. */
  const DIRECTION = { start: 0, most: 345, step: 15 };
  const DEGREES_PER_HALF_TURN = 180;
  /** The least share the person sets, from 0 to 1: at the start, and the slider's step. */
  const SHARE = { start: 0.25, least: 0.05, step: 0.05 };
  const PERCENT = 100;
  /** The id of the counting choice that is not a row of Kit.area.COUNTS: a least share the person sets. */
  const OWN_SHARE = 'share';

  /** Every grid Kit.tiling has, in its order, named in its own words; a grid with no words is named by its key. */
  const GRIDS = Object.keys(Kit.tiling.KINDS).map((id) => ({ id, label: Kit.tiling.LABELS[id] || id }));
  /** The words for each place an area may start, by its key in Kit.area.SNAPS. */
  const SNAP_WORDS = {
    corner: 'A grid corner',
    centre: "A cell's centre",
    none: 'Exactly where pointed',
  };
  /** What the size means for each shape of Kit.area.SHAPES; a shape added later is measured by its "size". */
  const SIZE_MEANS = { circle: 'radius', cone: 'length', line: 'length', square: 'side' };

  const wordsOfCount = (countId, leastShare) => {
    if (countId === OWN_SHARE) return 'at least ' + Math.round(leastShare * PERCENT) + '% of a cell covered';
    return Kit.area.COUNT_LABELS[countId] || 'counted by the rule "' + countId + '"';
  };
  const countChoices = () => [...Object.keys(Kit.area.COUNTS).map((id) => ({ id, label: 'Count: ' + wordsOfCount(id) })), { id: OWN_SHARE, label: 'Count: at least a share I set' }];
  const shapeChoices = () => Object.keys(Kit.area.SHAPES).map((id) => ({ id, label: Kit.area.SHAPES[id].label }));
  const snapChoices = () => Object.keys(Kit.area.SNAPS).map((id) => ({ id, label: SNAP_WORDS[id] || id }));

  const isOnBoard = (cell) => gridIsOnBoard(COLUMNS, ROWS, cell);
  /**
   * The middle of the board on a tiling, in cells: where the area starts until the person presses, pulled to the
   * grid like a press. Taken from each tiling's own size, so the first shape sits whole on every grid.
   */
  const middleOf = (tiling) => {
    const box = gridBox(tiling, COLUMNS, ROWS);
    return { x: box.width / 2, y: box.height / 2 };
  };
  /** Whether two points are the same place, to the thousandth of a cell the drawing keeps. */
  const POINT_SLACK = 1e-3;
  const isSamePoint = (first, second) => Math.abs(first.x - second.x) < POINT_SLACK && Math.abs(first.y - second.y) < POINT_SLACK;
  /** "1 cell", "52 cells". */
  const cellsOf = (count) => count + ' ' + (count === 1 ? 'cell' : 'cells');

  css(`
    .area-show { align-self: stretch; flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; pointer-events: auto; color: var(--ink); font-family: var(--body); }
    .area-show-inner { box-sizing: border-box; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; width: 100%; max-width: 1160px; margin: 0 auto; padding: 4px 12px 24px; }
    .area-show-column { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .area-show-head h2 { margin: 0; font: 700 22px var(--display); }
    .area-show-head p, .area-show-note { margin: 0; color: var(--dim); font-size: 13px; line-height: 1.4; }
    .area-show-head { display: flex; flex-direction: column; gap: 6px; }
    .area-show-box { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: var(--ui-pad); border-radius: var(--radius-lg); background: var(--panel); border: var(--border) solid var(--line); box-shadow: var(--shadow); }
    .area-show-box h3 { margin: 0; font: 700 11px var(--body); letter-spacing: var(--label-spacing); text-transform: var(--label-case); color: var(--dim); }
    .area-show-count { margin: 0; font: 700 16px var(--display); font-variant-numeric: tabular-nums; }
    @media (min-width: 880px) {
      .area-show-inner { grid-template-columns: minmax(0, 1fr) minmax(0, 340px); align-items: start; padding-inline: 20px; }
    }
  `);

  /**
   * The state of the screen and everything that changes it.
   * @returns {{view: *}}
   */
  const createShow = () => {
    const gridId = signal(GRIDS[0].id);
    const shapeId = signal(Object.keys(Kit.area.SHAPES)[0]);
    const size = signal(SIZE.start);
    const directionDegrees = signal(DIRECTION.start);
    const snapId = signal(Object.keys(Kit.area.SNAPS)[0]);
    const countId = signal(Object.keys(Kit.area.COUNTS)[0]);
    const leastShare = signal(SHARE.start);
    // Where the person last pressed, before it is pulled to the grid: a new grid or a new way of snapping pulls the
    // same place again. Null until the first press: the area then starts in the middle of whichever grid is chosen.
    const pressedAt = signal(null);
    const hoveredAt = signal(null);
    const cursor = signal(null);

    const tiling = computed(() => Kit.tiling.of(gridId.value));
    const origin = computed(() => Kit.area.origin(tiling.value, pressedAt.value || middleOf(tiling.value), snapId.value));
    const area = computed(() => ({ shape: shapeId.value, origin: origin.value, size: size.value, direction: (directionDegrees.value * Math.PI) / DEGREES_PER_HALF_TURN }));
    const counts = computed(() => (countId.value === OWN_SHARE ? leastShare.value : countId.value));
    const covered = computed(() => Kit.area.cells(tiling.value, area.value, { counts: counts.value, inside: isOnBoard }));
    const outline = computed(() => Kit.area.edge(area.value));
    const isAimed = computed(() => shapeId.value !== 'circle');

    const shareOfCell = (cell) => {
      const counted = covered.value.find((each) => each.x === cell.x && each.y === cell.y);
      return counted ? ', counted, ' + Math.round(counted.share * PERCENT) + '% covered' : ', not counted';
    };
    const describeCell = (cell) => gridCellWords(cell) + shareOfCell(cell);

    /**
     * One clear mark of where the area starts, and a paler one of where a press would start it, shown only when that
     * is somewhere else. The origin is drawn last, so nothing lies over it.
     */
    const markers = () => {
      const start = { id: 'origin', x: origin.value.x, y: origin.value.y, label: 'Where the area starts', tone: 'warn', at: 'point' };
      if (!hoveredAt.value) return [start];
      const next = Kit.area.origin(tiling.value, hoveredAt.value, snapId.value);
      if (isSamePoint(next, start)) return [start];
      return [{ id: 'next', x: next.x, y: next.y, label: 'Where a press would start it', tone: 'muted', at: 'point' }, start];
    };

    const GridDrawing = () => html`<${GridView}
      class="area-show-grid"
      label="The board"
      tiling=${tiling.value}
      columns=${COLUMNS}
      rows=${ROWS}
      tints=${[{ id: 'area', cells: covered.value, tone: 'area', label: 'Cells the area counts' }]}
      outlines=${[{ id: 'edge', points: outline.value, tone: 'area' }]}
      markers=${markers()}
      chooses="point"
      keysHint="Arrow keys move the cursor. Enter or Space starts the area at the cursor's cell."
      cursor=${cursor.value}
      onCursorMoved=${(cell) => {
        // The keyboard aims as a mouse does: where Enter would start the area is shown before it is pressed.
        cursor.value = cell;
        hoveredAt.value = tiling.value.centre(cell);
      }}
      onPointPressed=${(point) => {
        pressedAt.value = point;
      }}
      onPointPointed=${(point, how) => {
        hoveredAt.value = how.by === 'touch' ? null : point;
      }}
      describeCell=${describeCell}
    />`;

    const ShowView = () => html`<div class="area-show">
      <${ScrollPane} fill id="area-show-scroll" label="Lay an area" safe>
        <div class="area-show-inner">
          <div class="area-show-column">
            <header class="area-show-head">
              <h2>Lay an area</h2>
              <p>Press the board to place where the area starts. The tinted cells are the ones that count, stronger where more of the cell is covered; the line is the shape itself.</p>
            </header>
            <${GridDrawing} />
            <p class="area-show-count" role="status">${cellsOf(covered.value.length) + ': ' + wordsOfCount(countId.value, leastShare.value)}</p>
          </div>
          <div class="area-show-column">
            <section class="area-show-box" aria-label="Grid">
              <h3>Grid</h3>
              <${Cluster}>
                ${GRIDS.map((row) => html`<${Button} key=${row.id} id=${'area-grid-' + row.id} pressed=${gridId.value === row.id} onClick=${() => (gridId.value = row.id)}>${row.label}<//>`)}
              <//>
            </section>
            <section class="area-show-box" aria-label="Shape">
              <${Select} id="area-shape" label="Shape" options=${shapeChoices()} value=${shapeId.value} onChange=${(id) => (shapeId.value = id)} />
              <${Slider} id="area-size" label=${'Size (' + (SIZE_MEANS[shapeId.value] || 'size') + ')'} value=${size} min=${SIZE.least} max=${SIZE.most} step=${SIZE.step} format=${cellsOf} />
              ${isAimed.value ? html`<${Slider} id="area-direction" label="Turned from east" value=${directionDegrees} min=${0} max=${DIRECTION.most} step=${DIRECTION.step} format=${(degrees) => degrees + ' degrees'} />` : null}
              <${Select} id="area-snap" label="Starts at" options=${snapChoices()} value=${snapId.value} onChange=${(id) => (snapId.value = id)} />
            </section>
            <section class="area-show-box" aria-label="Counting">
              <${Select} id="area-count" label="Which cells count" options=${countChoices()} value=${countId.value} onChange=${(id) => (countId.value = id)} />
              ${countId.value === OWN_SHARE ? html`<${Slider} id="area-share" label="Least share covered" value=${leastShare} min=${SHARE.least} max=${1} step=${SHARE.step} format=${(share) => Math.round(share * PERCENT) + '%'} />` : null}
              <p class="area-show-note">Only the counting changes here: the shape and the outline stay where they are.</p>
            </section>
          </div>
        </div>
      <//>
    </div>`;

    return { view: html`<${ShowView} />` };
  };

  Kit.register({
    id: 'areas',
    kind: 'workbench',
    name: 'Lay an area',
    tagline: 'A circle, a cone, a line or a square on squares or hexagons, counted the way you choose',
    hook: 'Which cells does it cover?',
    color: 0xe0a85a,
    order: 993,
    theme: { skin: 'glass' },
    create(ctx) {
      ctx.scene.background = ctx.make.color(BACKDROP_COLOR);
      const show = createShow();
      ctx.ui.mount(show.view);
      return { update: () => {} };
    },
  });
})();
