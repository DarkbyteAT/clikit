#!/usr/bin/env node
/**
 * Tests for kit/tiling.js (`Kit.tiling`), kit/walk.js (`Kit.walk`) and kit/area.js (`Kit.area`): square and
 * hexagon grids, planned walks with a cost on each step, and the cells an area shape covers; and for what
 * kit/sight.js and kit/light.js do on hexagons: edges on a hexagon's six sides, field of view, line of sight,
 * routes and reach, and light levels.
 *
 * Run: node tools/test-tiling.js
 *
 * Each model is held against a witness worked out another way:
 *   - a tiling's `steps` against a plain flood over its own neighbours, and `cellAt` against a test of whether
 *     the point lies inside the corners of the cell it named;
 *   - a planned walk against a search that tries every walk by repeated relaxing (Bellman and Ford's method), on
 *     boards with seeded random walls, and against Kit.measure's own count of an open-ground walk;
 *   - a cell's covered share against a much finer measuring of the same cell, and area counts worked out by hand.
 *
 * The kit is loaded as a selection (the files named and what they declare they need), so a missing `@needs` fails here.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');

const Kit = load(['tiling', 'walk', 'area', 'rng', 'sight', 'light', 'space']);
const { tiling, walk, area } = Kit;

/** Largest difference allowed between two lengths that should be equal: room for float rounding only. */
const TOLERANCE = 1e-9;
/** How far from the origin the grid tests look, in cells each way. */
const SPAN = 4;
/** Seeded random boards a walk is planned on, and their side in cells. */
const RANDOM_BOARDS = 40;
const BOARD_SIDE = 7;
/** The share of a random board's cells that are walls. */
const WALL_SHARE = 0.25;
const SEED = 20261129;
/** Points a side in the fine measuring that the kit's 16 a side is held against. */
const FINE_SAMPLES = 96;
/** A cell whose finely measured share is this close to one half may fall either side at 16 points a side, so it is not compared. */
const NEAR_HALF = 0.03;

/** Board sizes an extent is checked on, with a single row and a single column among them. */
const BOARD_SHAPES = [{ columns: 5, rows: 4 }, { columns: 5, rows: 1 }, { columns: 1, rows: 5 }, { columns: 1, rows: 1 }];
/** A line one cell long and this many wide, laid at this column and row: far wider than it is long. */
const WIDE_LINE_WIDTH = 9;
const WIDE_LINE_COLUMN = 6;
const WIDE_LINE_ROW = 6;
/** A search limit far below a small board's cells, to see the search stop. */
const FEW_CELLS = 5;
/** A walk this many cells long against a budget of fewer: it passes its budget part of the way. */
const PAST_BUDGET_WALK = 6;
const PAST_BUDGET = 3;
/** Random paths that the quick matching of labels is held to the plain rule on: how many, how long, and over how few cells (so cells repeat). */
const RANDOM_PATHS = 60;
const RANDOM_PATH_LENGTH = 24;
const RANDOM_PATH_SPAN = 5;
/** A path this long with as many labels took over a second when each label passed over the whole path. */
const LONG_PATH = 20000;
/** A ring laid on the cell at this column and row, with these outer and inner sizes in cells. */
const RING_CENTRE = 5;
const RING_OUTER = 3;
const RING_INNER = 1.5;
/** A circle this size, in cells, laid on a cell's centre lies wholly inside that cell. */
const SMALL_CIRCLE = 0.3;

/** A size in cells far past any board: what a player might type to stall the page. */
const HUGE_SIZE = 100000;
/** The board the huge shape is cut to, in cells. */
const SMALL_BOARD = { w: 12, h: 10 };
/** The longest a refused or board-cut call may take, in milliseconds: a slow machine's worst, far under the seconds an unbounded call took. */
const QUICK_MS = 1000;
/** The largest circle radius the default limit measures with no board: its box is 100 cells a side, 10,000 cells at 16 points a side. */
const LARGEST_FREE_RADIUS = 49;

const TILINGS = [tiling.square(), tiling.square({ diagonals: false }), tiling.hex({ top: 'pointy' }), tiling.hex({ top: 'flat' })];
const cellsAround = () => {
  const list = [];
  for (let y = -SPAN; y <= SPAN; y++) for (let x = -SPAN; x <= SPAN; x++) list.push({ x, y });
  return list;
};
const keyOf = (cell) => cell.x + ',' + cell.y;
const distance = (first, second) => Math.hypot(first.x - second.x, first.y - second.y);

const tests = [];
const test = (name, body) => tests.push({ name, body });
const throwsNaming = (body, pattern, what) => assert.throws(body, (error) => pattern.test(error.message), what);

/** Whether a point is inside a convex shape, worked out apart from the kit's own test: by the sign of each corner's turn. */
const isInside = (point, corners) => {
  const signs = corners.map((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    return Math.sign((next.x - corner.x) * (point.y - corner.y) - (next.y - corner.y) * (point.x - corner.x));
  });
  return !(signs.includes(1) && signs.includes(-1));
};

// ---- Kit.tiling ------------------------------------------------------------------------------------------------------

test('tiling: a cell\'s centre lies in that cell, and inside its own corners', () => {
  TILINGS.forEach((grid) =>
    cellsAround().forEach((cell) => {
      const centre = grid.centre(cell);
      assert.deepStrictEqual({ ...grid.cellAt(centre) }, cell, grid.id + ' cellAt(centre) of ' + keyOf(cell));
      assert.ok(isInside(centre, grid.corners(cell)), grid.id + ' centre inside corners of ' + keyOf(cell));
      assert.strictEqual(grid.corners(cell).length, grid.sides);
    })
  );
});

test('tiling: any point lies inside the corners of the cell cellAt names', () => {
  const rng = Kit.rng(SEED);
  TILINGS.forEach((grid) => {
    for (let index = 0; index < 2000; index++) {
      const point = { x: rng.range(-SPAN, SPAN), y: rng.range(-SPAN, SPAN) };
      const corners = grid.corners(grid.cellAt(point));
      // A point on an edge may be given to either cell; widen each cell a hair so only a real miss fails.
      const centre = grid.centre(grid.cellAt(point));
      const widened = corners.map((corner) => ({ x: centre.x + (corner.x - centre.x) * (1 + 1e-6), y: centre.y + (corner.y - centre.y) * (1 + 1e-6) }));
      assert.ok(isInside(point, widened), grid.id + ' point ' + JSON.stringify(point) + ' is not in ' + keyOf(grid.cellAt(point)));
    }
  });
});

test('tiling: neighbours are one cell away, each way round, and never listed twice', () => {
  TILINGS.forEach((grid) =>
    cellsAround().forEach((cell) => {
      const neighbours = grid.neighbours(cell);
      assert.strictEqual(new Set(neighbours.map(keyOf)).size, neighbours.length);
      neighbours.forEach((neighbour) => {
        if (!neighbour.isDiagonal) assert.ok(Math.abs(distance(grid.centre(cell), grid.centre(neighbour)) - 1) < TOLERANCE, grid.id + ' side neighbours are one cell apart');
        assert.ok(grid.neighbours(neighbour).some((back) => back.x === cell.x && back.y === cell.y), grid.id + ' ' + keyOf(neighbour) + ' has ' + keyOf(cell) + ' as a neighbour too');
      });
    })
  );
  assert.strictEqual(tiling.square().neighbours({ x: 0, y: 0 }).length, 8);
  assert.strictEqual(tiling.square({ diagonals: false }).neighbours({ x: 0, y: 0 }).length, 4);
  assert.strictEqual(tiling.hex().neighbours({ x: 0, y: 0 }).length, 6);
  assert.ok(tiling.hex().neighbours({ x: 3, y: 3 }).every((neighbour) => !neighbour.isDiagonal), 'a hexagon has no diagonal neighbour');
});

test('tiling: a cell\'s neighbours come in the same directions whichever cell is asked', () => {
  TILINGS.forEach((grid) => {
    const directionsFrom = (cell) => grid.neighbours(cell).map((neighbour) => ({ x: grid.centre(neighbour).x - grid.centre(cell).x, y: grid.centre(neighbour).y - grid.centre(cell).y }));
    const first = directionsFrom({ x: 2, y: 2 });
    // Cells on an odd row and an odd column: where offset hexagon coordinates bend.
    [{ x: 2, y: 3 }, { x: 3, y: 2 }, { x: 3, y: 3 }].forEach((cell) => {
      directionsFrom(cell).forEach((direction, index) => {
        assert.ok(Math.hypot(direction.x - first[index].x, direction.y - first[index].y) < TOLERANCE, grid.id + ' neighbour ' + index + ' of ' + keyOf(cell) + ' lies the same way as from 2,2');
      });
    });
  });
});

test('tiling: steps is the length of the shortest walk a flood over the neighbours finds', () => {
  TILINGS.forEach((grid) => {
    const start = { x: 0, y: 0 };
    const found = new Map([[keyOf(start), 0]]);
    const queue = [start];
    for (let next = 0; next < queue.length; next++) {
      const here = queue[next];
      grid.neighbours(here).forEach((neighbour) => {
        const isNear = Math.abs(neighbour.x) <= SPAN + 2 && Math.abs(neighbour.y) <= SPAN + 2;
        if (!isNear || found.has(keyOf(neighbour))) return;
        found.set(keyOf(neighbour), found.get(keyOf(here)) + 1);
        queue.push({ x: neighbour.x, y: neighbour.y });
      });
    }
    cellsAround().forEach((cell) => assert.strictEqual(grid.steps(start, cell), found.get(keyOf(cell)), grid.id + ' steps to ' + keyOf(cell)));
  });
});

test('tiling: a hexagon corner is one point whichever of its three cells names it', () => {
  [tiling.hex({ top: 'pointy' }), tiling.hex({ top: 'flat' })].forEach((grid) => {
    const seen = new Map();
    cellsAround().forEach((cell) => grid.corners(cell).forEach((corner) => seen.set(keyOf(corner), (seen.get(keyOf(corner)) || 0) + 1)));
    const inner = cellsAround().filter((cell) => Math.abs(cell.x) < SPAN - 1 && Math.abs(cell.y) < SPAN - 1);
    inner.forEach((cell) => grid.corners(cell).forEach((corner) => assert.strictEqual(seen.get(keyOf(corner)), 3, grid.id + ' corner ' + keyOf(corner) + ' of ' + keyOf(cell))));
  });
});

test('tiling: cornerNear is the nearest corner of any cell around the point', () => {
  const rng = Kit.rng(SEED + 1);
  TILINGS.forEach((grid) => {
    for (let index = 0; index < 500; index++) {
      const point = { x: rng.range(-2, 2), y: rng.range(-2, 2) };
      const near = grid.cornerNear(point);
      const every = cellsAround().flatMap((cell) => grid.corners(cell));
      const least = Math.min(...every.map((corner) => distance(corner, point)));
      assert.ok(Math.abs(distance(near, point) - least) < 1e-6, grid.id + ' cornerNear ' + JSON.stringify(point));
    }
  });
  assert.deepStrictEqual({ ...tiling.square().cornerNear({ x: 2.6, y: 3.4 }) }, { x: 3, y: 3 });
});

test('tiling: extent holds every corner of a board, and cellsTouching leaves out no cell a box touches', () => {
  TILINGS.forEach((grid) => {
    // One row and one column too: hexagons shift every second row (or column), so a board of one has no shift to hold.
    BOARD_SHAPES.forEach(({ columns, rows }) => {
      const size = grid.extent(columns, rows);
      const corners = [];
      for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) corners.push(...grid.corners({ x, y }));
      const named = grid.id + ' ' + columns + ' by ' + rows;
      assert.ok(Math.abs(Math.max(...corners.map((corner) => corner.x)) - size.width) < 1e-6, named + ' width');
      assert.ok(Math.abs(Math.max(...corners.map((corner) => corner.y)) - size.height) < 1e-6, named + ' height');
      assert.ok(Math.min(...corners.map((corner) => corner.x)) > -1e-6 && Math.min(...corners.map((corner) => corner.y)) > -1e-6, named + ' starts at the origin');
    });
    const box = { x0: 0.3, y0: 0.9, x1: 2.2, y1: 1.4 };
    const listed = new Set(grid.cellsTouching(box).map(keyOf));
    // A cell touches the box when one of a fine spread of the box's points lies in it.
    for (let down = 0; down <= 20; down++) for (let across = 0; across <= 20; across++) {
      const point = { x: box.x0 + ((box.x1 - box.x0) * across) / 20, y: box.y0 + ((box.y1 - box.y0) * down) / 20 };
      assert.ok(listed.has(keyOf(grid.cellAt(point))), grid.id + ' cellsTouching misses ' + keyOf(grid.cellAt(point)));
    }
  });
});

test('tiling: sample points lie inside the cell, each with its mirror image, and a bad size is refused', () => {
  TILINGS.forEach((grid) => {
    const offsets = grid.sampleOffsets(16);
    const corners = grid.corners({ x: 0, y: 0 }), centre = grid.centre({ x: 0, y: 0 });
    const keys = new Set(offsets.map((offset) => offset.x.toFixed(9) + ',' + offset.y.toFixed(9)));
    offsets.forEach((offset) => {
      assert.ok(isInside({ x: centre.x + offset.x, y: centre.y + offset.y }, corners), grid.id + ' sample inside');
      assert.ok(keys.has((-offset.x).toFixed(9).replace('-0.000000000', '0.000000000') + ',' + (-offset.y).toFixed(9).replace('-0.000000000', '0.000000000')), grid.id + ' sample has a mirror image');
    });
    assert.ok(Math.abs(offsets.length / (16 * 16) - grid.cellArea / (grid.sides === 4 ? 1 : (2 / Math.sqrt(3)) * 1)) < 0.02, grid.id + ' the share of the box the samples fill is the share the cell fills');
    assert.strictEqual(grid.sampleOffsets(16), offsets, 'the same list is handed back, not built again');
  });
  throwsNaming(() => tiling.square().sampleOffsets(0), /sampleOffsets.*whole number/, 'no points a side');
});

test('tiling: of() gives each kind by name and refuses a name it does not have', () => {
  assert.deepStrictEqual(Object.keys(tiling.KINDS), ['square', 'square-sides', 'hex-pointy', 'hex-flat']);
  Object.keys(tiling.KINDS).forEach((id) => assert.strictEqual(tiling.of(id).id, id));
  throwsNaming(() => tiling.of('triangle'), /no such tiling.*square, square-sides, hex-pointy, hex-flat/, 'an unknown tiling');
  throwsNaming(() => tiling.hex({ top: 'sideways' }), /pointy.*flat/, 'an unknown way up');
  throwsNaming(() => tiling.square({ diagonals: 'yes' }), /true or false/, 'diagonals that are not a yes or a no');
  assert.strictEqual(tiling.isCell({ x: 1, y: 2 }), true);
  assert.strictEqual(tiling.isCell({ x: 1.5, y: 2 }), false);
  assert.strictEqual(tiling.isCell(null), false);
});

// ---- Kit.walk --------------------------------------------------------------------------------------------------------

const insideBoard = (side) => (cell) => cell.x >= 0 && cell.y >= 0 && cell.x < side && cell.y < side;

/**
 * The cheapest cost to every cell, worked out apart from the kit: every state (a cell and how many diagonal steps
 * came before, counted round the rhythm) is relaxed over and over until nothing gets cheaper.
 */
function cheapestByRelaxing(grid, from, rule, inside) {
  const rhythm = rule.rhythm || 1;
  const best = new Map([[keyOf(from) + '|0', { cell: from, phase: 0, total: 0 }]]);
  for (let changed = true; changed; ) {
    changed = false;
    [...best.values()].forEach((state) => {
      grid.neighbours(state.cell).forEach((neighbour) => {
        const to = { x: neighbour.x, y: neighbour.y };
        if (!inside(to)) return;
        const price = rule.of({ from: state.cell, to, isDiagonal: neighbour.isDiagonal, diagonalsBefore: state.phase, beside: grid.beside(state.cell, to) });
        if (price === Infinity) return;
        const phase = neighbour.isDiagonal ? (state.phase + 1) % rhythm : state.phase;
        const key = keyOf(to) + '|' + phase;
        if (best.has(key) && best.get(key).total <= state.total + price) return;
        best.set(key, { cell: to, phase, total: state.total + price });
        changed = true;
      });
    });
  }
  const byCell = new Map();
  best.forEach((state) => byCell.set(keyOf(state.cell), Math.min(state.total, byCell.has(keyOf(state.cell)) ? byCell.get(keyOf(state.cell)) : Infinity)));
  return byCell;
}

/** A seeded random set of a board's cells, as keys: each cell that may be chosen is in it with the chance WALL_SHARE. */
function randomCells(rng, mayChoose) {
  const chosen = new Set();
  for (let y = 0; y < BOARD_SIDE; y++) for (let x = 0; x < BOARD_SIDE; x++) if (rng.chance(WALL_SHARE) && mayChoose({ x, y })) chosen.add(x + ',' + y);
  return chosen;
}

/** The steps of a planned walk add up, each goes to a neighbour, and none lands on a wall. */
function assertRealWalk(grid, planned, walls) {
  assert.strictEqual(planned.steps[0].total, 0);
  planned.steps.slice(1).forEach((step, index) => {
    const before = planned.steps[index];
    assert.ok(grid.neighbours(before).some((neighbour) => neighbour.x === step.x && neighbour.y === step.y), 'each step goes to a neighbour');
    assert.ok(!walls.has(keyOf(step)), 'no step lands on a wall');
    assert.strictEqual(step.total, before.total + step.cost, 'the running total is the sum of the steps');
  });
}

test('walk: a planned walk costs what trying every walk finds, on random boards, for every tiling and ready cost', () => {
  const rng = Kit.rng(SEED + 2);
  const inside = insideBoard(BOARD_SIDE);
  for (let board = 0; board < RANDOM_BOARDS; board++) {
    // Walls anywhere but the starting cell, and rough ground anywhere.
    const walls = randomCells(rng, (cell) => cell.x !== 0 || cell.y !== 0);
    const rough = randomCells(rng, () => true);
    const ground = { enters: (cell) => inside(cell) && !walls.has(keyOf(cell)), multiplierOf: (cell) => (rough.has(keyOf(cell)) ? 2 : 1) };
    const grid = TILINGS[board % TILINGS.length];
    const rule = walk.through(board % 2 ? walk.oneThenTwo(5) : walk.flat(5), ground);
    const from = { x: 0, y: 0 };
    const expected = cheapestByRelaxing(grid, from, rule, inside);
    for (let y = 0; y < BOARD_SIDE; y++) for (let x = 0; x < BOARD_SIDE; x++) {
      const planned = walk.plan(grid, from, { x, y }, { cost: rule, inside });
      const want = expected.has(x + ',' + y) ? expected.get(x + ',' + y) : null;
      assert.strictEqual(planned ? planned.total : null, want, grid.id + ' board ' + board + ' to ' + x + ',' + y);
      if (planned) assertRealWalk(grid, planned, walls);
    }
  }
});

test('walk: on open squares the one-then-two cost is the count Kit.measure gives a ruler under its rule "alternating"', () => {
  const squares = tiling.square();
  for (let y = 0; y <= 6; y++) for (let x = 0; x <= 6; x++) {
    const planned = walk.plan(squares, { x: 0, y: 0 }, { x, y }, { cost: walk.oneThenTwo(1), inside: insideBoard(8) });
    assert.strictEqual(planned.total, Kit.measure.between({ x: 0, y: 0 }, { x, y }, 'alternating'), 'to ' + x + ',' + y);
    assert.strictEqual(walk.plan(squares, { x: 0, y: 0 }, { x, y }, { cost: walk.flat(1), inside: insideBoard(8) }).total, Math.max(x, y));
  }
});

test('walk: each step carries its own cost and the running total, and a budget marks where the walk runs out', () => {
  const planned = walk.plan(tiling.square(), { x: 1, y: 1 }, { x: 6, y: 4 }, { cost: walk.oneThenTwo(5), budget: 20, inside: insideBoard(10) });
  assert.deepStrictEqual(planned.steps.map((step) => step.cost), [0, 5, 10, 5, 5, 5]);
  assert.deepStrictEqual(planned.steps.map((step) => step.total), [0, 5, 15, 20, 25, 30]);
  assert.deepStrictEqual(planned.steps.map((step) => step.isOverBudget), [false, false, false, false, true, true]);
  assert.deepStrictEqual([planned.total, planned.budget, planned.left, planned.isWithinBudget, planned.affordableSteps, planned.refusedAt], [30, 20, -10, false, 3, null]);
  // Accept arm: the same walk with enough to spend is within budget on every step.
  const afforded = walk.plan(tiling.square(), { x: 1, y: 1 }, { x: 6, y: 4 }, { cost: walk.oneThenTwo(5), budget: 30, inside: insideBoard(10) });
  assert.deepStrictEqual([afforded.isWithinBudget, afforded.left, afforded.affordableSteps], [true, 0, 5]);
  const free = walk.plan(tiling.square(), { x: 1, y: 1 }, { x: 6, y: 4 }, { cost: walk.oneThenTwo(5), inside: insideBoard(10) });
  assert.deepStrictEqual([free.budget, free.left, free.isWithinBudget, free.affordableSteps], [null, null, true, 5]);
  assert.strictEqual(walk.plan(tiling.square(), { x: 1, y: 1 }, { x: 6, y: 4 }, { cost: walk.oneThenTwo(5), mostCost: 20, inside: insideBoard(10) }), null, 'no walk within mostCost');
});

test('walk: the cost is the caller\'s, and is asked about every step with what it needs to answer', () => {
  const asked = [];
  // A made-up rule: stepping up a row costs 3, anything else 1, and column 2 cannot be entered from the left.
  const cost = (step) => {
    asked.push(step);
    if (step.to.x === 2 && step.from.x === 1) return Infinity;
    return step.to.y < step.from.y ? 3 : 1;
  };
  const planned = walk.plan(tiling.square({ diagonals: false }), { x: 0, y: 2 }, { x: 0, y: 0 }, { cost, inside: insideBoard(4) });
  assert.deepStrictEqual(planned.steps.map((step) => step.cost), [0, 3, 3]);
  assert.ok(asked.every((step) => tiling.isCell(step.from) && tiling.isCell(step.to) && typeof step.isDiagonal === 'boolean' && Array.isArray(step.beside) && step.diagonalsBefore === 0));
  assert.strictEqual(walk.plan(tiling.square({ diagonals: false }), { x: 0, y: 0 }, { x: 3, y: 0 }, { cost: (step) => (step.to.y === 0 && step.to.x === 2 ? null : 1), inside: insideBoard(4) }).total, 5, 'null refuses a step as Infinity does, so the walk goes round');
});

test('walk: a diagonal step does not pass between a wall and anything, unless the caller lets it', () => {
  const inside = insideBoard(3);
  const walls = new Set(['1,0']);
  const ground = { enters: (cell) => inside(cell) && !walls.has(keyOf(cell)) };
  const careful = walk.plan(tiling.square(), { x: 0, y: 0 }, { x: 1, y: 1 }, { cost: walk.through(walk.flat(1), ground), inside });
  assert.deepStrictEqual(careful.steps.map(keyOf), ['0,0', '0,1', '1,1']);
  const cutting = walk.plan(tiling.square(), { x: 0, y: 0 }, { x: 1, y: 1 }, { cost: walk.through(walk.flat(1), { ...ground, cutsCorners: true }), inside });
  assert.deepStrictEqual(cutting.steps.map(keyOf), ['0,0', '1,1']);
  const doorShut = walk.plan(tiling.square(), { x: 0, y: 1 }, { x: 0, y: 2 }, { cost: walk.through(walk.flat(1), { blocksStep: (from, to) => from.y + to.y === 3 && from.x === 0 && to.x === 0 }), inside });
  assert.strictEqual(doorShut.total, 2, 'a blocked boundary is walked round');
});

test('walk: reach lists exactly the cells a plan gets to within the budget', () => {
  const inside = insideBoard(BOARD_SIDE);
  const walls = new Set(['2,1', '2,2', '2,3', '4,4']);
  TILINGS.forEach((grid) => {
    const cost = walk.through(walk.oneThenTwo(5), { enters: (cell) => inside(cell) && !walls.has(keyOf(cell)) });
    const from = { x: 1, y: 2 };
    const reached = walk.reach(grid, from, { cost, budget: 15, inside });
    const byKey = new Map(reached.map((cell) => [keyOf(cell), cell.cost]));
    assert.ok(!byKey.has(keyOf(from)), 'the start is not listed');
    for (let y = 0; y < BOARD_SIDE; y++) for (let x = 0; x < BOARD_SIDE; x++) {
      if (x === from.x && y === from.y) continue;
      const planned = walk.plan(grid, from, { x, y }, { cost, inside });
      const isWithin = !!planned && planned.total <= 15;
      assert.strictEqual(byKey.has(x + ',' + y), isWithin, grid.id + ' reach of ' + x + ',' + y);
      if (isWithin) assert.strictEqual(byKey.get(x + ',' + y), planned.total);
    }
    const inOrder = [...reached].sort((first, second) => first.cost - second.cost || first.y - second.y || first.x - second.x);
    assert.deepStrictEqual(reached, inOrder, grid.id + ': nearest first, and cells that cost the same row by row, left to right');
    assert.ok(new Set(reached.map((cell) => cell.cost)).size < reached.length, 'control: some cells do cost the same');
  });
  assert.strictEqual(walk.reach(tiling.hex(), { x: 4, y: 4 }, { cost: walk.flat(1), budget: 3 }).length, 36, 'three rings of hexagons: 6 + 12 + 18');
  throwsNaming(() => walk.reach(tiling.hex(), { x: 4, y: 4 }, { cost: walk.flat(1) }), /reach needs a budget/, 'no budget');
});

test('walk: priced gives a walk already chosen the figures a plan has, and stops at a refused step', () => {
  const inside = insideBoard(10);
  const planned = walk.plan(tiling.square(), { x: 1, y: 1 }, { x: 6, y: 4 }, { cost: walk.oneThenTwo(5), budget: 20, inside });
  const again = walk.priced(tiling.square(), planned.steps.map((step) => ({ x: step.x, y: step.y })), { cost: walk.oneThenTwo(5), budget: 20 });
  assert.deepStrictEqual(again, planned);
  const walls = new Set(['3,2']);
  const cost = walk.through(walk.flat(1), { enters: (cell) => !walls.has(keyOf(cell)) });
  const stopped = walk.priced(tiling.square(), [{ x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }], { cost, budget: 1 });
  assert.deepStrictEqual([stopped.steps.length, stopped.total, stopped.refusedAt, stopped.left], [2, 1, 2, 0]);
  assert.deepStrictEqual(walk.priced(tiling.hex(), [{ x: 2, y: 2 }], { cost: walk.flat(1) }).steps, [{ x: 2, y: 2, cost: 0, total: 0, isOverBudget: false }]);
  throwsNaming(() => walk.priced(tiling.square(), [{ x: 0, y: 0 }, { x: 2, y: 0 }], { cost: walk.flat(1) }), /cells\[1\] \(2, 0\) is not next to cells\[0\]/, 'a jump');
  throwsNaming(() => walk.priced(tiling.square(), [], { cost: walk.flat(1) }), /priced needs the cells of a walk/, 'no cells');
});

test('walk: labels are the running totals, with the unit on the last step', () => {
  const planned = walk.plan(tiling.square(), { x: 1, y: 1 }, { x: 4, y: 4 }, { cost: walk.oneThenTwo(5), budget: 15, inside: insideBoard(10) });
  assert.deepStrictEqual(walk.labels(planned, { unitName: 'ft' }), [
    { x: 2, y: 2, text: '5', isOverBudget: false },
    { x: 3, y: 3, text: '15', isOverBudget: false },
    { x: 4, y: 4, text: '20 ft', isOverBudget: true },
  ]);
  assert.deepStrictEqual(walk.labels(planned, { show: 'step' }).map((label) => label.text), ['5', '10', '5']);
  const halves = walk.priced(tiling.hex(), [{ x: 0, y: 0 }, { x: 1, y: 0 }], { cost: walk.flat(1.5) });
  assert.deepStrictEqual(walk.labels(halves).map((label) => label.text), ['1.5']);
  throwsNaming(() => walk.labels(planned, { show: 'both' }), /total.*step/, 'an unknown figure');
});

test('walk: a mistake at the entry is refused with its fix', () => {
  const squares = tiling.square();
  throwsNaming(() => walk.plan(squares, { x: 0.5, y: 0 }, { x: 1, y: 1 }, { cost: walk.flat(1) }), /from is not a cell/, 'a fractional cell');
  throwsNaming(() => walk.plan(squares, { x: 0, y: 0 }, { x: 1, y: 1 }, {}), /needs a cost/, 'no cost');
  throwsNaming(() => walk.plan(squares, { x: 0, y: 0 }, { x: 1, y: 1 }), /plan needs options/, 'no options');
  throwsNaming(() => walk.plan(squares, { x: 0, y: 0 }, { x: 1, y: 1 }, { cost: () => -1 }), /the cost answered -1/, 'a negative cost');
  throwsNaming(() => walk.plan(squares, { x: 0, y: 0 }, { x: 1, y: 1 }, { cost: walk.flat(1), budget: -5 }), /budget is -5/, 'a negative budget');
  throwsNaming(() => walk.plan(squares, { x: 0, y: 0 }, { x: 1, y: 1 }, { cost: { of: () => 1, rhythm: 0 } }), /rhythm 0/, 'a rhythm of nothing');
  // A wall right round the destination on a board with no edge: the search must stop and say why.
  const sealed = walk.through(walk.flat(1), { enters: (cell) => Math.max(Math.abs(cell.x - 50), Math.abs(cell.y)) !== 1 });
  throwsNaming(() => walk.plan(squares, { x: 0, y: 0 }, { x: 50, y: 0 }, { cost: sealed }), /without ending.*inside/, 'a search with no end');
  // The limit is the caller's to set, and the error names the fix that is left once the board has an edge.
  const onSmallBoard = (cell) => cell.x >= 0 && cell.y >= 0 && cell.x < BOARD_SIDE && cell.y < BOARD_SIDE;
  const acrossBoard = { cost: walk.flat(1), inside: onSmallBoard };
  throwsNaming(() => walk.plan(squares, { x: 0, y: 0 }, { x: BOARD_SIDE - 1, y: BOARD_SIDE - 1 }, { ...acrossBoard, mostCells: FEW_CELLS }), /more than 5 cells without ending; fix: pass a budget or mostCost to stop it sooner, or raise mostCells/, 'a board with an edge that is larger than the limit');
  assert.ok(walk.plan(squares, { x: 0, y: 0 }, { x: BOARD_SIDE - 1, y: BOARD_SIDE - 1 }, { ...acrossBoard, mostCells: BOARD_SIDE * BOARD_SIDE }), 'the same walk with room to search the whole board');
  throwsNaming(() => walk.reach(squares, { x: 0, y: 0 }, { ...acrossBoard, budget: BOARD_SIDE, mostCells: FEW_CELLS }), /more than 5 cells without ending/, 'reach keeps to the limit too');
  throwsNaming(() => walk.plan(squares, { x: 0, y: 0 }, { x: 1, y: 0 }, { ...acrossBoard, mostCells: 0 }), /mostCells is 0; fix: pass a whole number, 1 or more/, 'a limit of no cells');
  assert.strictEqual(walk.plan(squares, { x: 0, y: 0 }, { x: 50, y: 0 }, { cost: sealed, mostCost: 60 }), null, 'the same search with a bound ends with no walk');
  assert.strictEqual(walk.plan(squares, { x: 0, y: 0 }, { x: 9, y: 9 }, { cost: walk.flat(1), inside: insideBoard(5) }), null, 'a destination off the board');
});

// ---- Kit.area --------------------------------------------------------------------------------------------------------

/** The share of a cell a shape covers, measured apart from the kit and far more finely: a fine lattice over the cell's box. */
function fineShare(grid, cell, holds) {
  const corners = grid.corners(cell);
  const left = Math.min(...corners.map((corner) => corner.x)), top = Math.min(...corners.map((corner) => corner.y));
  const width = Math.max(...corners.map((corner) => corner.x)) - left, height = Math.max(...corners.map((corner) => corner.y)) - top;
  let inCell = 0, inShape = 0;
  for (let down = 0; down < FINE_SAMPLES; down++) for (let across = 0; across < FINE_SAMPLES; across++) {
    const point = { x: left + ((across + 0.5) / FINE_SAMPLES) * width, y: top + ((down + 0.5) / FINE_SAMPLES) * height };
    if (!isInside(point, corners)) continue;
    inCell += 1;
    if (holds(point)) inShape += 1;
  }
  return inShape / inCell;
}

test('area: a circle from a grid corner covers 4, 12, 32 and 52 squares at radius 1 to 4 when half a square counts', () => {
  const squares = tiling.square();
  const counts = [1, 2, 3, 4].map((size) => area.cells(squares, { shape: 'circle', origin: { x: 10, y: 10 }, size }).length);
  assert.deepStrictEqual(counts, [4, 12, 32, 52]);
  // By hand for radius 1: each of the four squares at the corner holds a quarter disc, pi / 4 = 0.785 of it.
  const quarter = area.share(squares, { x: 10, y: 10 }, { shape: 'circle', origin: { x: 10, y: 10 }, size: 1 });
  assert.ok(Math.abs(quarter - Math.PI / 4) < 0.01, 'a quarter disc covers pi / 4 of its square, got ' + quarter);
});

test('area: which cells count follows the caller\'s rule', () => {
  const squares = tiling.square();
  const circle = { shape: 'circle', origin: { x: 10, y: 10 }, size: 3 };
  const countOf = (counts) => area.cells(squares, circle, { counts }).length;
  const whole = countOf('whole'), half = countOf('half'), any = countOf('any');
  assert.ok(whole < half && half < any, 'whole ' + whole + ' < half ' + half + ' < any ' + any);
  assert.strictEqual(countOf(0.5), half, 'a least share of one half is the half rule');
  assert.strictEqual(countOf(0), any, 'a least share of nothing still needs the shape to touch the cell');
  assert.strictEqual(countOf(1), whole);
  assert.strictEqual(countOf((_share, isCentreInside) => isCentreInside), countOf('centre'));
  assert.strictEqual(area.cells(squares, circle, { counts: (share, _isCentreInside, cell) => cell.x === 10 && share > 0 }).every((cell) => cell.x === 10), true);
  throwsNaming(() => countOf('most'), /counts is "most".*half, centre, any, whole/, 'an unknown rule');
  throwsNaming(() => countOf(1.5), /counts is 1.5/, 'a share above the whole');
  // The centre rule and the half rule differ: a square a line's edge cuts in half has its centre on that edge.
  const strip = { shape: 'line', origin: { x: 2.5, y: 2.5 }, size: 6 };
  assert.deepStrictEqual(area.cells(squares, strip).map((cell) => [cell.x, cell.share]), [[2, 0.5], [3, 1], [4, 1], [5, 1], [6, 1], [7, 1], [8, 0.5]]);
  assert.strictEqual(area.cells(squares, strip, { counts: 0.75 }).length, 5, 'the two half-covered ends drop out when three quarters are needed');
  // The half rule from just below: slide the strip a sixteenth of a cell and its first square is 7 parts in 16 covered, which is not half.
  const slid = { ...strip, origin: { x: 2.5 + 1 / 16, y: 2.5 } };
  assert.strictEqual(area.share(squares, { x: 2, y: 2 }, slid), 7 / 16);
  assert.deepStrictEqual(area.cells(squares, slid).map((cell) => cell.x), [3, 4, 5, 6, 7, 8], 'a square a little under half covered does not count; the far end, now a little over half, does');
  assert.deepStrictEqual(area.cells(squares, slid, { counts: 0.4 }).map((cell) => cell.x), [2, 3, 4, 5, 6, 7, 8], 'control: it counts when two fifths are enough');
});

test('area: every cell\'s share agrees with a much finer measuring, for every shape on every tiling', () => {
  const shapes = [
    { shape: 'circle', size: 2.5 },
    { shape: 'cone', size: 4, direction: 0.4 },
    { shape: 'cone', size: 3, direction: 2, angle: Math.PI / 2 },
    { shape: 'line', size: 5, width: 1.5, direction: 1.1 },
    { shape: 'square', size: 3, direction: 0.3 },
  ];
  TILINGS.forEach((grid) => {
    const origin = area.origin(grid, { x: 6.2, y: 6.1 });
    shapes.forEach((shape) => {
      const laid = { ...shape, origin };
      const row = area.SHAPES[shape.shape];
      const measures = { size: shape.size, width: shape.width === undefined ? 1 : shape.width, direction: shape.direction || 0, angle: shape.angle === undefined ? area.DEFAULT_CONE_ANGLE : shape.angle };
      const holds = (point) => row.holds(point.x - origin.x, point.y - origin.y, measures);
      const counted = new Set(area.cells(grid, laid).map(keyOf));
      grid.cellsTouching({ x0: origin.x - 6, y0: origin.y - 6, x1: origin.x + 6, y1: origin.y + 6 }).forEach((cell) => {
        const fine = fineShare(grid, cell, holds);
        const coarse = area.share(grid, cell, laid);
        assert.ok(Math.abs(fine - coarse) < 0.04, grid.id + ' ' + shape.shape + ' share of ' + keyOf(cell) + ': ' + coarse + ' against ' + fine);
        if (Math.abs(fine - 0.5) > NEAR_HALF) assert.strictEqual(counted.has(keyOf(cell)), fine >= 0.5, grid.id + ' ' + shape.shape + ' cell ' + keyOf(cell) + ' at share ' + fine);
      });
    });
  });
});

test('area: a shape laid from a corner or a centre covers the same pattern each way it can be turned', () => {
  const squares = tiling.square();
  const origin = { x: 10, y: 10 };
  const pattern = (list, turn) => list.map((cell) => turn(cell.x - origin.x, cell.y - origin.y)).map(([x, y]) => x + ',' + y).sort().join(' ');
  // A quarter turn about a grid corner takes the square at offset (x, y) to the one at (-y - 1, x).
  const east = area.cells(squares, { shape: 'cone', origin, size: 6 });
  const south = area.cells(squares, { shape: 'cone', origin, size: 6, direction: Math.PI / 2 });
  assert.strictEqual(pattern(east, (x, y) => [-y - 1, x]), pattern(south, (x, y) => [x, y]), 'a cone turned a quarter covers the turned squares');
  assert.strictEqual(east.length, 16);
  const hexes = tiling.hex();
  const centre = hexes.centre({ x: 5, y: 5 });
  assert.deepStrictEqual([0.6, 1.2, 2.2].map((size) => area.cells(hexes, { shape: 'circle', origin: centre, size }).length), [1, 7, 19], 'rings of hexagons round a centre: 1, 1 + 6, 1 + 6 + 12');
  assert.strictEqual(area.cells(hexes, { shape: 'circle', origin: area.origin(hexes, centre), size: 0.9 }).length, 3, 'a small circle on a corner covers the three hexagons that meet there');
});

test('area: a cube laid from one face, a board\'s edge, and a shape of the caller\'s own', () => {
  const squares = tiling.square();
  // A square that starts at the origin and runs east is a line as wide as it is long.
  const cube = area.cells(squares, { shape: 'line', origin: { x: 6, y: 6.5 }, size: 3, width: 3 });
  assert.deepStrictEqual(cube.map(keyOf), ['6,5', '7,5', '8,5', '6,6', '7,6', '8,6', '6,7', '7,7', '8,7']);
  assert.ok(cube.every((cell) => cell.share === 1));
  const onBoard = area.cells(squares, { shape: 'circle', origin: { x: 0, y: 0 }, size: 2 }, { inside: (cell) => cell.x >= 0 && cell.y >= 0 });
  assert.strictEqual(onBoard.length, 3, 'a quarter of the twelve squares, at the corner of a board');
  // A ring: a shape the kit does not have, given as a row.
  const ring = { label: 'Ring', holds: (offsetX, offsetY, { size }) => Math.hypot(offsetX, offsetY) <= size && Math.hypot(offsetX, offsetY) >= size - 1, reach: ({ size }) => size };
  const ringCells = area.cells(squares, { shape: ring, origin: { x: 10, y: 10 }, size: 3 });
  assert.ok(ringCells.length > 0 && !ringCells.some((cell) => cell.x === 10 && cell.y === 10), 'the middle of a ring is not in it');
  assert.deepStrictEqual(area.edge({ shape: ring, origin: { x: 10, y: 10 }, size: 3 }), [], 'a shape with no outline of its own has none');
});

test('area: an origin is pulled to a corner, to a centre, or left alone; an outline lies on its shape', () => {
  const squares = tiling.square(), hexes = tiling.hex();
  assert.deepStrictEqual({ ...area.origin(squares, { x: 2.6, y: 3.4 }) }, { x: 3, y: 3 });
  assert.deepStrictEqual({ ...area.origin(squares, { x: 2.6, y: 3.4 }, 'centre') }, { x: 2.5, y: 3.5 });
  assert.deepStrictEqual({ ...area.origin(squares, { x: 2.6, y: 3.4 }, 'none') }, { x: 2.6, y: 3.4 });
  const corner = area.origin(hexes, { x: 2.6, y: 3.4 });
  assert.ok(hexes.corners(hexes.cellAt({ x: 2.6, y: 3.4 })).some((own) => own.x === corner.x && own.y === corner.y));
  throwsNaming(() => area.origin(squares, { x: 0, y: 0 }, 'edge'), /snap is "edge".*corner, centre, none/, 'an unknown snap');
  Object.keys(area.SHAPES).forEach((shape) => {
    const laid = { shape, origin: { x: 5, y: 5 }, size: 3, width: 2, direction: 0.7 };
    const outline = area.edge(laid, { segments: 12 });
    assert.ok(outline.length >= 4, shape + ' has an outline');
    // The points go round the shape without crossing: a crossed outline (a bow-tie) encloses no area by this sum.
    const enclosed = Math.abs(outline.reduce((sum, point, index) => sum + point.x * outline[(index + 1) % outline.length].y - outline[(index + 1) % outline.length].x * point.y, 0)) / 2;
    if (shape === 'line') assert.ok(Math.abs(enclosed - laid.size * laid.width) < 1e-6, 'a line\'s outline encloses its length times its width');
    else assert.ok(enclosed > 1, shape + ' outline encloses the shape');
    const row = area.SHAPES[shape];
    const measures = { size: 3, width: 2, direction: 0.7, angle: area.DEFAULT_CONE_ANGLE };
    // Every outline point is on the shape's rim: inside it, and no longer inside when pushed a little further out from the middle.
    const middle = { x: outline.reduce((sum, point) => sum + point.x, 0) / outline.length, y: outline.reduce((sum, point) => sum + point.y, 0) / outline.length };
    outline.forEach((point) => {
      assert.ok(row.holds(point.x - 5, point.y - 5, measures), shape + ' outline point is on the shape');
      const pushed = { x: middle.x + (point.x - middle.x) * 1.05, y: middle.y + (point.y - middle.y) * 1.05 };
      assert.ok(!row.holds(pushed.x - 5, pushed.y - 5, measures), shape + ' outline point is on the rim, not inside it');
    });
  });
});

test('area: a mistake at the entry is refused with its fix', () => {
  const squares = tiling.square();
  throwsNaming(() => area.cells(squares, { shape: 'blob', origin: { x: 0, y: 0 }, size: 1 }), /unknown shape "blob".*circle, cone, line, square/, 'an unknown shape');
  throwsNaming(() => area.cells(squares, { shape: 'circle', origin: { x: 0 }, size: 1 }), /origin is/, 'half an origin');
  throwsNaming(() => area.cells(squares, { shape: 'circle', origin: { x: 0, y: 0 }, size: -1 }), /size is -1/, 'a negative size');
  throwsNaming(() => area.cells(squares, { shape: 'line', origin: { x: 0, y: 0 }, size: 1, width: NaN }), /width is NaN/, 'a width that is not a number');
  throwsNaming(() => area.share(squares, { x: 0.5, y: 0 }, { shape: 'circle', origin: { x: 0, y: 0 }, size: 1 }), /cell is/, 'a fractional cell');
  throwsNaming(() => area.cells(squares), /needs an area/, 'no area');
  assert.deepStrictEqual(area.cells(squares, { shape: 'circle', origin: { x: 0, y: 0 }, size: 0 }), [], 'a circle of no size covers nothing');
});

test('area: a shape too large to measure is refused before any cell is listed, and a board cuts the work to its cells', () => {
  const squares = tiling.square();
  const huge = { shape: 'circle', origin: { x: 6, y: 5 }, size: HUGE_SIZE };
  const started = Date.now();
  throwsNaming(() => area.cells(squares, huge), /sample points, and the most is 2560000; fix: pass \{ board/, 'a huge size with no board');
  const onBoard = area.cells(squares, huge, { board: SMALL_BOARD });
  assert.ok(Date.now() - started < QUICK_MS, 'neither call takes long: the size is never walked');
  assert.strictEqual(onBoard.length, SMALL_BOARD.w * SMALL_BOARD.h, 'on a board, a shape far larger than it covers every cell of the board and no other');
  // Accept arm: the largest circle the default allows is measured, and one cell more of radius is not.
  assert.ok(area.cells(squares, { shape: 'circle', origin: { x: 0, y: 0 }, size: LARGEST_FREE_RADIUS }).length > 0, 'the largest radius the default allows');
  throwsNaming(() => area.cells(squares, { shape: 'circle', origin: { x: 0, y: 0 }, size: LARGEST_FREE_RADIUS + 1 }), /the most is 2560000/, 'one cell more');
  assert.ok(area.cells(squares, { shape: 'circle', origin: { x: 0, y: 0 }, size: LARGEST_FREE_RADIUS + 1 }, { mostPoints: 2 * area.MOST_POINTS_MEASURED }).length > 0, 'a caller may raise the limit');
  // A board cuts exactly as a rule that asks whether a cell is on it, for every tiling.
  TILINGS.forEach((grid) => {
    const laid = { shape: 'circle', origin: { x: 1, y: 1 }, size: SPAN };
    const isOn = (cell) => cell.x >= 0 && cell.y >= 0 && cell.x < SMALL_BOARD.w && cell.y < SMALL_BOARD.h;
    assert.deepStrictEqual(area.cells(grid, laid, { board: SMALL_BOARD }), area.cells(grid, laid, { inside: isOn }), grid.id + ': the board option and an inside rule agree');
  });
  assert.deepStrictEqual(area.cells(squares, { shape: 'circle', origin: { x: -HUGE_SIZE, y: 0 }, size: 1 }, { board: SMALL_BOARD }), [], 'a shape wholly off the board covers nothing');
  throwsNaming(() => area.cells(squares, huge, { board: { w: 2.5, h: 3 } }), /board is .*fix: pass \{ w, h \}/, 'a board that is not whole cells');
  throwsNaming(() => area.cells(squares, { shape: 'circle', origin: { x: 0, y: 0 }, size: 1 }, { samplesPerSide: 0 }), /samplesPerSide is 0/, 'no sample points');
  throwsNaming(() => area.share(squares, { x: 0, y: 0 }, { shape: 'circle', origin: { x: 0, y: 0 }, size: 1 }, { samplesPerSide: HUGE_SIZE }), /samplesPerSide is/, 'a measuring far too fine for one cell');
});

test('area: a short, wide line counts cells out to its full width', () => {
  // The line runs one cell along from the middle of a column's left side and is nine cells wide: the nine cells of that column.
  const wide = { shape: 'line', origin: { x: WIDE_LINE_COLUMN, y: WIDE_LINE_ROW + 0.5 }, size: 1, width: WIDE_LINE_WIDTH, direction: 0 };
  const counted = area.cells(tiling.square(), wide, { counts: 'centre' }).map((cell) => ({ x: cell.x, y: cell.y }));
  const column = Array.from({ length: WIDE_LINE_WIDTH }, (_unused, index) => ({ x: WIDE_LINE_COLUMN, y: WIDE_LINE_ROW - (WIDE_LINE_WIDTH - 1) / 2 + index }));
  assert.deepStrictEqual(counted.sort((first, second) => first.y - second.y), column, 'every cell across the width, however short the line');
});

test('tiling and area: every grid and every counting rule has its words', () => {
  assert.deepStrictEqual(Object.keys(tiling.LABELS), Object.keys(tiling.KINDS), 'a label for each kind of grid, in the same order');
  assert.deepStrictEqual(Object.keys(area.COUNT_LABELS), Object.keys(area.COUNTS), 'a label for each counting rule, in the same order');
  [...Object.values(tiling.LABELS), ...Object.values(area.COUNT_LABELS)].forEach((label) => assert.ok(typeof label === 'string' && label.trim().length > 0, 'each label is words'));
  // Each counting rule's words say that rule and no other: a switch that swapped two would mislead.
  Object.keys(area.COUNTS).forEach((rule) => {
    Object.keys(area.COUNTS).forEach((other) => {
      assert.strictEqual(area.COUNT_LABELS[rule].includes(other), other === rule, 'the words for "' + rule + '" name ' + (other === rule ? 'it' : 'no other rule ("' + other + '")'));
    });
  });
});

test('walk: a label keeps its own place on a path, and a path is past its budget where a step or a label says', () => {
  const squares = tiling.square();
  const onStrip = (cell) => cell.y === 0 && cell.x >= 0 && cell.x <= PAST_BUDGET_WALK;
  const planned = walk.plan(squares, { x: 0, y: 0 }, { x: PAST_BUDGET_WALK, y: 0 }, { cost: walk.flat(1), budget: PAST_BUDGET, inside: onStrip });
  const stepLabels = walk.labels(planned);
  assert.deepStrictEqual(walk.labelsByPlace(planned.steps, stepLabels).map((placed) => placed.place), planned.steps.slice(1).map((_step, index) => index + 1), 'each label is on the step it was made for');
  assert.strictEqual(walk.pastFrom(planned.steps), PAST_BUDGET + 1, 'the steps say where the walk passes its budget, with no labels');
  const bareCells = planned.steps.map((step) => ({ x: step.x, y: step.y }));
  assert.strictEqual(walk.pastFrom(bareCells, stepLabels), PAST_BUDGET + 1, 'bare cells with labels give the same place');
  assert.strictEqual(walk.pastFrom(bareCells), null, 'control: bare cells and no labels say nothing about a budget');
  assert.strictEqual(walk.pastFrom(walk.plan(squares, { x: 0, y: 0 }, { x: PAST_BUDGET, y: 0 }, { cost: walk.flat(1), budget: PAST_BUDGET, inside: onStrip }).steps), null, 'control: a walk that just fits is not past it');
  // A walk out and back over the same cells: the label of the second visit belongs to the second visit.
  const outAndBack = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0 }];
  const itsLabels = [{ x: 1, y: 0, text: '1' }, { x: 2, y: 0, text: '2' }, { x: 1, y: 0, text: '3', isOverBudget: true }];
  assert.deepStrictEqual(walk.labelsByPlace(outAndBack, itsLabels).map((placed) => placed.place), [1, 2, 3], 'a cell crossed twice keeps a label for each visit');
  assert.strictEqual(walk.pastFrom(outAndBack, itsLabels), 3, 'and the walk is past its budget from the second visit, not the first');
  assert.deepStrictEqual(walk.labelsByPlace(outAndBack, [{ x: 7, y: 7, text: 'stray' }, { x: 0.5, y: 0, text: 'half' }]), [], 'a label that names no cell of the path is left out');
});

test('walk: labels by place agrees with the plain rule on random paths, and a long path with many labels is quick', () => {
  // The plain rule, written the slow way: each label takes the first later cell that is the cell it names.
  const plainly = (cells, stepLabels) => {
    const placed = [];
    let from = 0;
    stepLabels.forEach((label) => {
      const place = cells.findIndex((cell, index) => index >= from && cell.x === label.x && cell.y === label.y);
      if (place < 0) return;
      placed.push({ place, label });
      from = place + 1;
    });
    return placed;
  };
  const rng = Kit.rng(SEED + 3);
  const cellOnStrip = () => ({ x: Math.floor(rng.range(0, RANDOM_PATH_SPAN)), y: 0 });
  let placedInAll = 0;
  for (let round = 0; round < RANDOM_PATHS; round++) {
    const cells = Array.from({ length: RANDOM_PATH_LENGTH }, cellOnStrip);
    const stepLabels = Array.from({ length: RANDOM_PATH_LENGTH }, () => ({ ...cellOnStrip(), text: 'x' }));
    assert.deepStrictEqual(walk.labelsByPlace(cells, stepLabels), plainly(cells, stepLabels), 'round ' + round + ': the same places as the plain rule');
    placedInAll += plainly(cells, stepLabels).length;
  }
  assert.ok(placedInAll > RANDOM_PATHS, 'control: the random paths do place labels, more than one a path on average (' + placedInAll + ')');
  // A path and its labels may come from another player: labels that name no cell of a long path must not cost a pass over the path each.
  const longPath = Array.from({ length: LONG_PATH }, (_unused, index) => ({ x: index, y: 0 }));
  const strayLabels = Array.from({ length: LONG_PATH }, () => ({ x: -1, y: 0, text: 'stray' }));
  const started = Date.now();
  assert.deepStrictEqual(walk.labelsByPlace(longPath, strayLabels), [], 'no stray label is placed');
  assert.strictEqual(walk.labelsByPlace(longPath, longPath.map((cell) => ({ ...cell, text: 'x' }))).length, LONG_PATH, 'control: a label for every cell is placed on it');
  assert.ok(Date.now() - started < QUICK_MS, 'both take well under a second');
});

test('tiling: the heavier grid lines are every so many cells from the first edge, the edges left out', () => {
  assert.deepStrictEqual(tiling.heavierLines(12, 5), [5, 10], 'every fifth boundary of twelve cells');
  assert.deepStrictEqual(tiling.heavierLines(10, 5), [5], 'boundary 10 is the far edge of ten cells, so it is not one');
  assert.deepStrictEqual(tiling.heavierLines(5, 5), [], 'a row no longer than the spacing has none');
  assert.deepStrictEqual(tiling.heavierLines(4, 1), [1, 2, 3], 'every line inside the board');
  assert.deepStrictEqual([tiling.heavierLines(12, 0), tiling.heavierLines(0, 5)], [[], []], 'none asked for, and no cells');
  throwsNaming(() => tiling.heavierLines(12, 2.5), /every is 2.5; fix: pass a whole number/, 'a spacing that is not whole cells');
  throwsNaming(() => tiling.heavierLines(-1, 5), /count is -1; fix/, 'fewer than no cells');
});

test('area: a shape of the caller\'s own reads measures of its own, and a least share of nothing still needs some cover', () => {
  const squares = tiling.square();
  // A ring: inside the outer size and outside an inner one that only this shape knows.
  const ring = { label: 'Ring', holds: (offsetX, offsetY, { size, inner }) => Math.hypot(offsetX, offsetY) <= size && Math.hypot(offsetX, offsetY) >= inner, reach: ({ size }) => size, edge: () => [] };
  const centreOfCell = { x: RING_CENTRE + 0.5, y: RING_CENTRE + 0.5 };
  const covered = area.cells(squares, { shape: ring, origin: centreOfCell, size: RING_OUTER, inner: RING_INNER }, { counts: 'centre' });
  const hasCell = (cells, x, y) => cells.some((cell) => cell.x === x && cell.y === y);
  assert.ok(covered.length > 0, 'the ring covers cells: its inner size reached the shape');
  assert.ok(!hasCell(covered, RING_CENTRE, RING_CENTRE), 'the cell at the middle is in the hole');
  assert.ok(hasCell(covered, RING_CENTRE + RING_OUTER, RING_CENTRE), 'a cell at the outer size is covered');
  assert.ok(hasCell(area.cells(squares, { shape: ring, origin: centreOfCell, size: RING_OUTER, inner: 0 }, { counts: 'centre' }), RING_CENTRE, RING_CENTRE), 'control: with no hole the middle cell is covered');
  // A least share of 0 means "any cover at all", never "every cell near the shape".
  // On hexagons more cells are measured than the shape touches, so the two rules can be told apart.
  const hexagons = tiling.hex();
  const small = { shape: 'circle', origin: hexagons.centre({ x: RING_CENTRE, y: RING_CENTRE }), size: SMALL_CIRCLE };
  assert.deepStrictEqual(area.cells(hexagons, small, { counts: 0 }), area.cells(hexagons, small, { counts: 'any' }), 'a least share of 0 counts the cells with any cover');
  assert.deepStrictEqual(area.cells(hexagons, small, { counts: 0 }).map((cell) => ({ x: cell.x, y: cell.y })), [{ x: RING_CENTRE, y: RING_CENTRE }], 'here that is the one cell the small circle lies in');
  assert.ok(area.cells(hexagons, small, { counts: () => true }).length > 1, 'control: a rule that takes every cell measured takes its neighbours too');
});

// ---- Kit.edges, Kit.sight, Kit.measure and Kit.light on hexagons ------------------------------------------------------
//
// Each is held against a witness worked out another way: a side's neighbour against the unit direction that side
// points (a table written by hand below), a walk against a distance in cube coordinates (the textbook count for
// offset hex grids, which never asks the kit for a neighbour), a field of view against the straight distance
// between centres, and a light level against that same distance.

/** The two hexagon layouts, by the id Kit.edges, Kit.sight, Kit.measure and Kit.light take. */
const HEX_IDS = ['hex-pointy', 'hex-flat'];
/** The sine of 60 degrees: the height of the triangle two neighbouring hexagon centres make with a cell's corner. */
const SINE_SIXTY = Math.sqrt(3) / 2;
const HALF_CELL = 0.5;
/**
 * The side names of each layout, each with the direction in cells (x to the right, y down) from a cell's centre to the
 * centre of the neighbour across that side. One cell is the distance between two centres that share a side.
 */
const SIDE_DIRECTIONS = {
  'hex-pointy': {
    east: [1, 0],
    west: [-1, 0],
    northeast: [HALF_CELL, -SINE_SIXTY],
    northwest: [-HALF_CELL, -SINE_SIXTY],
    southeast: [HALF_CELL, SINE_SIXTY],
    southwest: [-HALF_CELL, SINE_SIXTY],
  },
  'hex-flat': {
    north: [0, -1],
    south: [0, 1],
    northeast: [SINE_SIXTY, -HALF_CELL],
    southeast: [SINE_SIXTY, HALF_CELL],
    northwest: [-SINE_SIXTY, -HALF_CELL],
    southwest: [-SINE_SIXTY, HALF_CELL],
  },
};
/** A board for the hex tests, in cells a side, and the cell at its middle (an even column and row, then its odd neighbours). */
const HEX_BOARD_SIDE = 15;
const HEX_MIDDLE = 7;
/** Cells (columns and rows) the side tests visit: all away from the board's edge, both even and odd. */
const SIDE_TEST_CELLS = [2, 3, 4, 5];
/** Most radius the open-ground field of view is checked at, in cells. */
const MOST_FOV_RADIUS = 4;
/** Random caves the field of view is held to symmetry on, their side, the share of cells that are wall and the eye's radius. */
const CAVE_COUNT = 8;
const CAVE_SIDE = 9;
const CAVE_WALL_SHARE = 0.2;
const CAVE_RADIUS = 6;
/** Random boards a walk is held to the textbook search on, and the share of their cells that are wall. */
const HEX_WALK_BOARDS = 12;
const HEX_WALL_SHARE = 0.25;
/** The light the hex tests place: bright out to this many cells, and dim for this many cells more (a light's dim range is added to its bright one). */
const TEST_BRIGHT_RANGE = 1;
const TEST_DIM_RANGE = 3;
const TEST_LIGHT_REACH = TEST_BRIGHT_RANGE + TEST_DIM_RANGE;
/** The distance from a light's centre out to the rim of the last cell it reaches: half a cell past its range. */
const RIM_PAST_RANGE = HALF_CELL;
/** The most a distance computed two ways may differ by: float rounding only. */
const DISTANCE_TOLERANCE = 1e-9;

/** Cube coordinates of an offset cell: pointy layouts shift odd rows right, flat layouts shift odd columns down. */
const cubeOf = (layout, cell) =>
  layout === 'hex-pointy' ? { q: cell.x - (cell.y - (cell.y & 1)) / 2, r: cell.y } : { q: cell.x, r: cell.y - (cell.x - (cell.x & 1)) / 2 };
/** Steps between two cells by the cube-coordinate formula. */
const cubeDistance = (layout, from, to) => {
  const first = cubeOf(layout, from), second = cubeOf(layout, to);
  const deltaQ = first.q - second.q, deltaR = first.r - second.r;
  return Math.max(Math.abs(deltaQ), Math.abs(deltaR), Math.abs(deltaQ + deltaR));
};
const centreDistance = (layout, from, to) => {
  const hexagons = tiling.of(layout);
  return distance(hexagons.centre(from), hexagons.centre(to));
};
/** A board of open ground ('.') with walls ('#') where isWall says so. */
const hexBoard = (width, height, isWall = () => false) => Kit.grid(width, height, { fill: (x, y) => (isWall(x, y) ? '#' : '.') });
const isWallTile = (tile) => tile === '#';
const allCells = (width, height) => Array.from({ length: width * height }, (_unused, index) => ({ x: index % width, y: Math.floor(index / width) }));
const maskHas = (mask, width, cell) => mask[cell.y * width + cell.x] === 1;

test('edges on hexagons: every side of a cell names the neighbour that lies that way, and the boundary is one edge from both cells', () => {
  HEX_IDS.forEach((layout) => {
    const hexagons = tiling.of(layout), directions = SIDE_DIRECTIONS[layout];
    assert.deepStrictEqual([...Kit.edges.sidesFor(layout)].sort(), Object.keys(directions).sort(), layout + ' has these six sides');
    SIDE_TEST_CELLS.forEach((y) =>
      SIDE_TEST_CELLS.forEach((x) => {
        const cell = { x, y }, here = hexagons.centre(cell);
        Object.entries(directions).forEach(([side, [directionX, directionY]]) => {
          const named = layout + ' ' + side + ' of ' + keyOf(cell);
          const lyingThatWay = hexagons.cellAt({ x: here.x + directionX, y: here.y + directionY });
          const across = Kit.edges.cellAcross(cell, side, layout);
          assert.deepStrictEqual(across, { x: lyingThatWay.x, y: lyingThatWay.y }, named + ': the cell across');
          const opposite = Kit.edges.oppositeSide(side, layout);
          assert.deepStrictEqual(SIDE_DIRECTIONS[layout][opposite], directions[side].map((part) => -part + 0), named + ': the opposite side points the other way');
          const wall = Kit.edges([{ x, y, side, blocksSight: true, blocksMove: true }], layout);
          assert.strictEqual(wall.rows.length, 1, named + ': one row');
          assert.ok(wall.at(x, y, side) && wall.at(across.x, across.y, opposite), named + ': found from both cells');
          assert.ok(wall.stopsStep(x, y, across.x, across.y) && wall.stopsStep(across.x, across.y, x, y), named + ': stops a step both ways');
          assert.ok(wall.stopsSight(x, y, across.x, across.y) && wall.stopsSight(across.x, across.y, x, y), named + ': stops sight both ways');
          Object.keys(directions).filter((other) => other !== side).forEach((other) => {
            const beside = Kit.edges.cellAcross(cell, other, layout);
            assert.ok(!wall.stopsStep(x, y, beside.x, beside.y), named + ': leaves the step to the ' + other + ' open');
            assert.ok(!wall.stopsSight(x, y, beside.x, beside.y), named + ': leaves the view to the ' + other + ' open');
          });
        });
      })
    );
  });
});

test('edges on hexagons: a boundary written from both of its cells is one row, the later wins, and a side the layout lacks is refused', () => {
  const twice = Kit.edges(
    [
      { x: 3, y: 3, side: 'east', id: 'first', blocksSight: true },
      { x: 4, y: 3, side: 'west', id: 'second', blocksSight: true },
    ],
    'hex-pointy'
  );
  assert.deepStrictEqual(twice.rows.map((row) => row.id), ['second'], 'the same boundary named from each side keeps the later row');
  const apart = Kit.edges(
    [
      { x: 3, y: 3, side: 'east', id: 'first', blocksSight: true },
      { x: 3, y: 3, side: 'west', id: 'second', blocksSight: true },
    ],
    'hex-pointy'
  );
  assert.strictEqual(apart.rows.length, 2, 'control: two different boundaries are two rows');
  throwsNaming(() => Kit.edges([{ x: 1, y: 1, side: 'north', blocksSight: true }], 'hex-pointy'), /row 0 has side "north"; fix: use "northeast", "east", "southeast", "southwest", "west", "northwest"/, 'a pointy layout has no north side');
  throwsNaming(() => Kit.edges([{ x: 1, y: 1, side: 'east', blocksSight: true }], 'hex-flat'), /row 0 has side "east"; fix: use "north", "northeast", "southeast", "south", "southwest", "northwest"/, 'a flat layout has no east side');
  assert.strictEqual(Kit.edges([{ x: 1, y: 1, side: 'east', blocksSight: true }], 'hex-pointy').rows.length, 1, 'accept arm: the same row on the layout that has the side');
  throwsNaming(() => Kit.edges.cellAcross({ x: 1, y: 1 }, 'south', 'hex-pointy'), /side "south" is not a side for tiling "hex-pointy"/, 'cellAcross refuses a side the layout lacks');
});

test('sight.fov on hexagons: open ground is every cell whose centre lies within the radius and half a cell, from any parity of cell', () => {
  HEX_IDS.forEach((layout) => {
    const board = hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE);
    [HEX_MIDDLE, HEX_MIDDLE + 1].forEach((eyeY) =>
      [HEX_MIDDLE, HEX_MIDDLE + 1].forEach((eyeX) => {
        const eye = { x: eyeX, y: eyeY };
        for (let radius = 1; radius <= MOST_FOV_RADIUS; radius++) {
          const mask = Kit.sight.fov(board, eye.x, eye.y, { radius, blocks: isWallTile, tiling: layout });
          const expected = allCells(HEX_BOARD_SIDE, HEX_BOARD_SIDE).filter((cell) => centreDistance(layout, eye, cell) <= radius + RIM_PAST_RANGE + DISTANCE_TOLERANCE);
          const seen = allCells(HEX_BOARD_SIDE, HEX_BOARD_SIDE).filter((cell) => maskHas(mask, HEX_BOARD_SIDE, cell));
          assert.deepStrictEqual(seen, expected, layout + ' from ' + keyOf(eye) + ' at radius ' + radius);
        }
      })
    );
  });
  const taggedBoard = hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE);
  taggedBoard.tiling = 'hex-flat';
  const readFromBoard = Kit.sight.fov(taggedBoard, HEX_MIDDLE, HEX_MIDDLE, { radius: 1, blocks: isWallTile });
  assert.strictEqual(readFromBoard.reduce((total, value) => total + value, 0), 7, 'a board that says its tiling is read as that tiling: one cell and its six neighbours');
});

test('sight.fov on hexagons: a wall hides everything straight behind it, is itself seen, and leaves the other directions open', () => {
  HEX_IDS.forEach((layout) => {
    Object.keys(SIDE_DIRECTIONS[layout]).forEach((side) => {
      const eye = { x: HEX_MIDDLE, y: HEX_MIDDLE };
      const wall = Kit.edges.cellAcross(eye, side, layout), behind = Kit.edges.cellAcross(wall, side, layout), farBehind = Kit.edges.cellAcross(behind, side, layout);
      const named = layout + ' wall to the ' + side;
      const withWall = hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE, (x, y) => x === wall.x && y === wall.y);
      const mask = Kit.sight.fov(withWall, eye.x, eye.y, { radius: MOST_FOV_RADIUS, blocks: isWallTile, tiling: layout });
      assert.ok(maskHas(mask, HEX_BOARD_SIDE, wall), named + ': the wall is seen');
      assert.ok(!maskHas(mask, HEX_BOARD_SIDE, behind) && !maskHas(mask, HEX_BOARD_SIDE, farBehind), named + ': the cells behind it are not');
      const openGround = hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE);
      const openMask = Kit.sight.fov(openGround, eye.x, eye.y, { radius: MOST_FOV_RADIUS, blocks: isWallTile, tiling: layout });
      assert.ok(maskHas(openMask, HEX_BOARD_SIDE, behind) && maskHas(openMask, HEX_BOARD_SIDE, farBehind), named + ': control, with no wall they are');
      Object.keys(SIDE_DIRECTIONS[layout]).filter((other) => other !== side).forEach((other) => {
        assert.ok(maskHas(mask, HEX_BOARD_SIDE, Kit.edges.cellAcross(eye, other, layout)), named + ': the neighbour to the ' + other + ' is still seen');
      });
      assert.strictEqual(Kit.sight.los(withWall, eye, behind, isWallTile, undefined, layout), false, named + ': los agrees, no line through the wall');
      assert.strictEqual(Kit.sight.los(openGround, eye, behind, isWallTile, undefined, layout), true, named + ': los, control, open ground');
    });
  });
});

test('sight.fov on hexagons: an eye walled in on every side sees nothing past the wall, whichever way it looks', () => {
  // A pointy board's bottom-left corner: the board's edge is the wall on four sides, the tiles on the other two. The line
  // from the eye straight east lies on the seam of the angles (zero), where a shadow all the way round once let it through.
  const width = 5, height = 5;
  const corner = { x: 0, y: height - 1 }, east = { x: 1, y: height - 1 }, northeast = { x: 0, y: height - 2 }, farEast = { x: 2, y: height - 1 };
  const walled = hexBoard(width, height, (x, y) => (x === east.x && y === east.y) || (x === northeast.x && y === northeast.y));
  const fromCorner = Kit.sight.fov(walled, corner.x, corner.y, { radius: CAVE_RADIUS, blocks: isWallTile, tiling: 'hex-pointy' });
  assert.ok(!maskHas(fromCorner, width, farEast), 'the cell behind the east wall is hidden from the corner');
  const fromFar = Kit.sight.fov(walled, farEast.x, farEast.y, { radius: CAVE_RADIUS, blocks: isWallTile, tiling: 'hex-pointy' });
  assert.ok(!maskHas(fromFar, width, corner), 'and the corner is hidden from it: sight is symmetric');
  assert.strictEqual(Kit.sight.los(walled, corner, farEast, isWallTile, undefined, 'hex-pointy'), false, 'los says the same from the corner');
  assert.strictEqual(Kit.sight.los(walled, farEast, corner, isWallTile, undefined, 'hex-pointy'), false, 'and from the other end');
  const opened = hexBoard(width, height, (x, y) => x === northeast.x && y === northeast.y);
  assert.ok(maskHas(Kit.sight.fov(opened, corner.x, corner.y, { radius: CAVE_RADIUS, blocks: isWallTile, tiling: 'hex-pointy' }), width, farEast), 'accept arm: with the east wall gone the far cell is seen');
});

test('sight.fov on hexagons is symmetric between floor cells of a random cave, and sight.los agrees with it', () => {
  HEX_IDS.forEach((layout) => {
    const hexagons = tiling.of(layout);
    for (let seed = 1; seed <= CAVE_COUNT; seed++) {
      const rng = Kit.rng(SEED + seed);
      const cave = hexBoard(CAVE_SIDE, CAVE_SIDE, () => rng.next() < CAVE_WALL_SHARE);
      const floor = allCells(CAVE_SIDE, CAVE_SIDE).filter((cell) => !isWallTile(cave.get(cell.x, cell.y)));
      const fields = new Map(floor.map((cell) => [keyOf(cell), Kit.sight.fov(cave, cell.x, cell.y, { radius: CAVE_RADIUS, blocks: isWallTile, tiling: layout })]));
      floor.forEach((first) =>
        floor.forEach((second) => {
          const named = layout + ' cave ' + seed + ' ' + keyOf(first) + ' and ' + keyOf(second);
          const firstSeesSecond = maskHas(fields.get(keyOf(first)), CAVE_SIDE, second);
          assert.strictEqual(firstSeesSecond, maskHas(fields.get(keyOf(second)), CAVE_SIDE, first), named + ': symmetric');
          const isInReach = distance(hexagons.centre(first), hexagons.centre(second)) <= CAVE_RADIUS + RIM_PAST_RANGE;
          if (isInReach) assert.strictEqual(Kit.sight.los(cave, first, second, isWallTile, undefined, layout), firstSeesSecond, named + ': los agrees with fov');
        })
      );
    }
  });
});

test('sight.fov and sight.los on hexagons honour edges: a thin wall hides what is behind it, an open door or another direction does not', () => {
  HEX_IDS.forEach((layout) => {
    const board = hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE);
    const eye = { x: HEX_MIDDLE, y: HEX_MIDDLE + 1 };
    Object.keys(SIDE_DIRECTIONS[layout]).forEach((side) => {
      const named = layout + ' edge on the ' + side + ' of ' + keyOf(eye);
      const next = Kit.edges.cellAcross(eye, side, layout), beyond = Kit.edges.cellAcross(next, side, layout);
      const wall = Kit.edges([{ x: eye.x, y: eye.y, side, blocksSight: true, blocksMove: true }], layout);
      const doorway = Kit.edges([{ x: eye.x, y: eye.y, side, blocksSight: false, blocksMove: false }], layout);
      const walled = Kit.sight.fov(board, eye.x, eye.y, { radius: MOST_FOV_RADIUS, blocks: isWallTile, edges: wall, tiling: layout });
      assert.ok(!maskHas(walled, HEX_BOARD_SIDE, next) && !maskHas(walled, HEX_BOARD_SIDE, beyond), named + ': the cells through it are hidden');
      Object.keys(SIDE_DIRECTIONS[layout]).filter((other) => other !== side).forEach((other) => assert.ok(maskHas(walled, HEX_BOARD_SIDE, Kit.edges.cellAcross(eye, other, layout)), named + ': the ' + other + ' neighbour is seen'));
      const throughDoorway = Kit.sight.fov(board, eye.x, eye.y, { radius: MOST_FOV_RADIUS, blocks: isWallTile, edges: doorway, tiling: layout });
      assert.ok(maskHas(throughDoorway, HEX_BOARD_SIDE, next) && maskHas(throughDoorway, HEX_BOARD_SIDE, beyond), named + ': an edge that does not block sight hides nothing');
      assert.strictEqual(Kit.sight.los(board, eye, next, isWallTile, wall, layout), false, named + ': los, blocked');
      assert.strictEqual(Kit.sight.los(board, next, eye, isWallTile, wall, layout), false, named + ': los, blocked the other way');
      assert.strictEqual(Kit.sight.los(board, eye, next, isWallTile, doorway, layout), true, named + ': los, through the doorway');
    });
  });
});

test('measure on hexagons: distance, route and reach are the cube-coordinate count, on odd and even rows and columns alike', () => {
  const board = hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE);
  const passable = (tile) => !isWallTile(tile);
  HEX_IDS.forEach((layout) => {
    const origins = [{ x: HEX_MIDDLE, y: HEX_MIDDLE }, { x: HEX_MIDDLE + 1, y: HEX_MIDDLE }, { x: HEX_MIDDLE, y: HEX_MIDDLE + 1 }, { x: HEX_MIDDLE + 1, y: HEX_MIDDLE + 1 }];
    origins.forEach((origin) => {
      const named = layout + ' from ' + keyOf(origin);
      allCells(HEX_BOARD_SIDE, HEX_BOARD_SIDE).forEach((cell) => {
        const steps = cubeDistance(layout, origin, cell);
        ['equal', 'alternating', 'manhattan'].forEach((rule) => assert.strictEqual(Kit.measure.between(origin, cell, rule, layout), steps, named + ' to ' + keyOf(cell) + ' by ' + rule));
        assert.ok(Math.abs(Kit.measure.between(origin, cell, 'euclidean', layout) - centreDistance(layout, origin, cell)) < DISTANCE_TOLERANCE, named + ' to ' + keyOf(cell) + ' by the straight line');
        if (steps > MOST_FOV_RADIUS) return;
        const walk = Kit.measure.route(board, origin, cell, { passable, rule: 'equal', tiling: layout });
        assert.strictEqual(walk.length, steps + 1, named + ' to ' + keyOf(cell) + ': a walk of as many steps as cells apart');
        walk.slice(1).forEach((step, index) => assert.strictEqual(cubeDistance(layout, walk[index], step), 1, named + ': each step goes to a neighbour'));
      });
      for (let budget = 1; budget <= MOST_FOV_RADIUS; budget++) {
        const reached = Kit.measure.reach(board, origin, { passable, budget, rule: 'equal', tiling: layout });
        const expected = allCells(HEX_BOARD_SIDE, HEX_BOARD_SIDE).filter((cell) => cubeDistance(layout, origin, cell) <= budget && !(cell.x === origin.x && cell.y === origin.y));
        assert.strictEqual(reached.length, 3 * budget * (budget + 1), named + ' budget ' + budget + ': six, then twelve, then eighteen cells in each ring');
        assert.deepStrictEqual(reached.map(({ x, y }) => keyOf({ x, y })).sort(), expected.map(keyOf).sort(), named + ' budget ' + budget + ': the cells within that many steps');
        reached.forEach((cell) => assert.strictEqual(cell.cost, cubeDistance(layout, origin, cell), named + ' budget ' + budget + ': each at its distance'));
      }
    });
  });
});

/** The fewest steps between two cells over open ground and walls, by a plain search whose neighbours are the cells one cube step away. */
function cubeSearchSteps(layout, width, height, isWall, from, to) {
  const known = new Map([[keyOf(from), 0]]);
  const queue = [from];
  const all = allCells(width, height);
  for (let head = 0; head < queue.length; head++) {
    const here = queue[head];
    all.filter((cell) => !isWall(cell.x, cell.y) && cubeDistance(layout, here, cell) === 1 && !known.has(keyOf(cell))).forEach((cell) => {
      known.set(keyOf(cell), known.get(keyOf(here)) + 1);
      queue.push(cell);
    });
  }
  return known.has(keyOf(to)) ? known.get(keyOf(to)) : null;
}

test('measure.route on hexagons matches a plain search on random boards of walls, and gives up when walled in', () => {
  HEX_IDS.forEach((layout) => {
    for (let boardIndex = 0; boardIndex < HEX_WALK_BOARDS; boardIndex++) {
      const rng = Kit.rng(SEED + boardIndex);
      const side = BOARD_SIDE;
      const isWall = (() => {
        const walls = new Set(allCells(side, side).filter(() => rng.next() < HEX_WALL_SHARE).map(keyOf));
        return (x, y) => walls.has(keyOf({ x, y }));
      })();
      const board = hexBoard(side, side, isWall);
      const open = allCells(side, side).filter((cell) => !isWall(cell.x, cell.y));
      const from = open[0], to = open[open.length - 1];
      const expected = cubeSearchSteps(layout, side, side, isWall, from, to);
      const walk = Kit.measure.route(board, from, to, { passable: (tile) => !isWallTile(tile), rule: 'equal', tiling: layout });
      if (expected === null) assert.strictEqual(walk, null, layout + ' board ' + boardIndex + ': no way, and none is found');
      else {
        assert.strictEqual(walk.length - 1, expected, layout + ' board ' + boardIndex + ': as short as the plain search');
        assert.ok(walk.every((cell) => !isWall(cell.x, cell.y)), layout + ' board ' + boardIndex + ': over open ground');
      }
    }
    const surrounded = hexBoard(BOARD_SIDE, BOARD_SIDE, (x, y) => cubeDistance(layout, { x: HEX_MIDDLE - 3, y: HEX_MIDDLE - 3 }, { x, y }) === 1);
    const trapped = { x: HEX_MIDDLE - 3, y: HEX_MIDDLE - 3 };
    assert.strictEqual(Kit.measure.route(surrounded, trapped, { x: 0, y: 0 }, { passable: (tile) => !isWallTile(tile), tiling: layout }), null, layout + ': a cell ringed by walls has no way out');
  });
});

test('measure on hexagons honours edges that stop a step: a walk goes round one, and a cell ringed by them reaches nowhere', () => {
  const board = hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE);
  const passable = (tile) => !isWallTile(tile);
  HEX_IDS.forEach((layout) => {
    const origin = { x: HEX_MIDDLE, y: HEX_MIDDLE + 1 };
    const sides = Object.keys(SIDE_DIRECTIONS[layout]);
    const wallOn = (side) => ({ x: origin.x, y: origin.y, side, blocksSight: true, blocksMove: true });
    sides.forEach((side) => {
      const named = layout + ' wall on the ' + side;
      const next = Kit.edges.cellAcross(origin, side, layout);
      const straight = Kit.measure.route(board, origin, next, { passable, rule: 'equal', tiling: layout });
      assert.strictEqual(straight.length, 2, named + ': control, one step with no wall');
      const around = Kit.measure.route(board, origin, next, { passable, rule: 'equal', tiling: layout, edges: Kit.edges([wallOn(side)], layout) });
      assert.strictEqual(around.length, 3, named + ': two steps round it (the two cells both share are the only ways)');
      around.slice(1).forEach((step, index) => assert.ok(!(around[index].x === origin.x && around[index].y === origin.y && step.x === next.x && step.y === next.y), named + ': never across it'));
    });
    const ringed = Kit.edges(sides.map(wallOn), layout);
    assert.strictEqual(Kit.measure.reach(board, origin, { passable, budget: MOST_FOV_RADIUS, rule: 'equal', tiling: layout, edges: ringed }).length, 0, layout + ': six walls around a cell leave it nowhere to go');
    const oneOpen = Kit.edges(sides.slice(1).map(wallOn), layout);
    const throughTheGap = Kit.measure.reach(board, origin, { passable, budget: 1, rule: 'equal', tiling: layout, edges: oneOpen });
    assert.deepStrictEqual(throughTheGap.map(({ x, y }) => ({ x, y })), [Kit.edges.cellAcross(origin, sides[0], layout)], layout + ': five walls leave the one step through the sixth side');
  });
});

test('light.levels on hexagons falls off with the distance between centres, stops at walls and at thin walls on a boundary', () => {
  const lightAt = (cell) => [{ id: 'torch', x: cell.x, y: cell.y, bright: TEST_BRIGHT_RANGE, dim: TEST_DIM_RANGE }];
  const levelOf = (distanceInCells) => (distanceInCells <= TEST_BRIGHT_RANGE + RIM_PAST_RANGE + DISTANCE_TOLERANCE ? Kit.light.LEVELS.bright : distanceInCells <= TEST_LIGHT_REACH + RIM_PAST_RANGE + DISTANCE_TOLERANCE ? Kit.light.LEVELS.dim : Kit.light.LEVELS.dark);
  HEX_IDS.forEach((layout) => {
    const board = hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE);
    [HEX_MIDDLE, HEX_MIDDLE + 1].forEach((torchY) => {
      const torch = { x: HEX_MIDDLE, y: torchY };
      const named = layout + ' torch at ' + keyOf(torch);
      const levels = Kit.light.levels(board, lightAt(torch), { blocksSight: isWallTile, tiling: layout });
      allCells(HEX_BOARD_SIDE, HEX_BOARD_SIDE).forEach((cell) => assert.strictEqual(levels[cell.y * HEX_BOARD_SIDE + cell.x], levelOf(centreDistance(layout, torch, cell)), named + ' at ' + keyOf(cell)));
      assert.strictEqual(levels.filter((level) => level === Kit.light.LEVELS.bright).length, 7, named + ': bright on the cell and its six neighbours');
      const next = Kit.edges.cellAcross(torch, Object.keys(SIDE_DIRECTIONS[layout])[0], layout), behind = Kit.edges.cellAcross(next, Object.keys(SIDE_DIRECTIONS[layout])[0], layout);
      const walled = hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE, (x, y) => x === next.x && y === next.y);
      const shadowed = Kit.light.levels(walled, lightAt(torch), { blocksSight: isWallTile, tiling: layout });
      assert.strictEqual(shadowed[behind.y * HEX_BOARD_SIDE + behind.x], Kit.light.LEVELS.dark, named + ': the cell behind a wall tile is dark');
      assert.strictEqual(levels[behind.y * HEX_BOARD_SIDE + behind.x], Kit.light.LEVELS.dim, named + ': control, in the open it is dim');
      const thin = Kit.edges([{ x: torch.x, y: torch.y, side: Object.keys(SIDE_DIRECTIONS[layout])[0], blocksSight: true, blocksMove: true }], layout);
      const behindThin = Kit.light.levels(board, lightAt(torch), { blocksSight: isWallTile, edges: thin, tiling: layout });
      assert.strictEqual(behindThin[next.y * HEX_BOARD_SIDE + next.x], Kit.light.LEVELS.dark, named + ': the cell across a thin wall is dark');
    });
  });
  assert.strictEqual(Kit.light.levels(hexBoard(HEX_BOARD_SIDE, HEX_BOARD_SIDE), lightAt({ x: HEX_MIDDLE, y: HEX_MIDDLE }), { blocksSight: isWallTile })[HEX_MIDDLE * HEX_BOARD_SIDE + HEX_MIDDLE + 1], Kit.light.LEVELS.bright, 'control: with no tiling given the light falls on squares, where the next cell along is bright');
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
console.log('test-tiling: ' + (tests.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
