#!/usr/bin/env node
/**
 * Tests for kit/ui/grid-logic.js: the sums the drawn grid (Kit.ui.GridView) needs, on every tiling of
 * Kit.tiling.KINDS.
 *
 * Run: node tools/test-grid.js
 *
 * Each sum is held against a witness worked out another way: the board's size against the corners of every cell, a
 * cell under a point against a test of which cell's corners hold the point, the keyboard cursor against the distance
 * between cell centres, and the pointer's point against the forward sum from a point of the board to the window.
 *
 * The kit is loaded as a selection (ui/grid-logic and what it declares it needs), so a missing @needs fails here.
 * Prints one line a test, then "test-grid: N passed, M failed", and exits 1 when any test failed.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');

const Kit = load(['ui/grid-logic', 'walk', 'rng', 'board-picture']);
const logic = Kit.uiLogic;
const { tiling } = Kit;

/** Largest difference allowed between two lengths that should be equal: room for the rounding of points text (a thousandth of a cell) and float sums. */
const TOLERANCE = 2e-3;
/** The board sizes every sum is tried on, columns by rows: one cell, a thin one, odd and even sides, and the screens' size. */
const BOARDS = [
  { columns: 1, rows: 1 },
  { columns: 1, rows: 4 },
  { columns: 5, rows: 1 },
  { columns: 7, rows: 5 },
  { columns: 12, rows: 9 },
];
/** Random points thrown at a board to find the cell under each. */
const RANDOM_POINTS = 3000;
const SEED = 20261129;
/** How much a cell is grown or shrunk about its centre to keep a point on its edge from deciding a test. */
const EDGE_SLACK = 1e-6;
/** The board the screens draw, and the docstrings' examples use: 12 columns by 9 rows. */
const SCREEN = { columns: 12, rows: 9 };
/** A small square board, 3 cells a side, for refusals and edges; and one of 4 a side that a cursor is left off. */
const SMALL_SIDE = 3;
const SHRUNK_SIDE = 4;
/** The margin of the docstring's example viewBox, in cells. */
const EXAMPLE_MARGIN = 0.1;
/** Room for float rounding alone, where no points text is rounded. */
const FLOAT_ROOM = 1e-9;
/** A walk of steps costing 5 against a budget of 15: three steps fit. */
const STEP_COST = 5;
const BUDGET = 15;
/** Pixels a side of a hidden element's box, and where a pointer is when it is asked about. */
const HIDDEN_AT = 5;
const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
/** Each arrow and the arrow that undoes it. */
const OPPOSITE = { ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft', ArrowUp: 'ArrowDown', ArrowDown: 'ArrowUp' };

const TILINGS = Object.keys(tiling.KINDS).map((id) => tiling.of(id));

const tests = [];
const test = (name, body) => tests.push({ name, body });

/** Objects from the kit's sandbox are from another realm: compare them as JSON. */
const same = (actual, expected, what) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), what);
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) <= TOLERANCE, what + ': ' + actual + ' is not ' + expected);
const keyOf = (cell) => cell.x + ',' + cell.y;
const distance = (first, second) => Math.hypot(first.x - second.x, first.y - second.y);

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

/** Every cell of a board, worked out with plain loops apart from the kit. */
const cellsOf = ({ columns, rows }) => {
  const list = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) list.push({ x, y });
  return list;
};

/** "x,y x,y" back into points. */
const pointsOfText = (text) => (text === '' ? [] : text.split(' ').map((pair) => ({ x: Number(pair.split(',')[0]), y: Number(pair.split(',')[1]) })));

/** Whether a point is inside a convex shape, by the sign of each corner's turn: worked out apart from the kit. */
const isInside = (point, corners) => {
  const signs = corners.map((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    return Math.sign((next.x - corner.x) * (point.y - corner.y) - (next.y - corner.y) * (point.x - corner.x));
  });
  return !(signs.includes(1) && signs.includes(-1));
};

/** A cell's corners grown (factor above 1) or shrunk (below 1) about its centre. */
const scaledCorners = (grid, cell, factor) => {
  const centre = grid.centre(cell);
  return grid.corners(cell).map((corner) => ({ x: centre.x + (corner.x - centre.x) * factor, y: centre.y + (corner.y - centre.y) * factor }));
};

// ---- the board's size and viewBox -------------------------------------------------------------------------------

test('gridBox: the board reaches from 0 to its width and height, as the corners of its cells do', () => {
  TILINGS.forEach((grid) =>
    BOARDS.forEach((board) => {
      const box = logic.gridBox(grid, board.columns, board.rows);
      const corners = cellsOf(board).flatMap((cell) => grid.corners(cell));
      const what = grid.id + ' ' + board.columns + 'x' + board.rows;
      near(Math.min(...corners.map((corner) => corner.x)), 0, what + ' left edge');
      near(Math.min(...corners.map((corner) => corner.y)), 0, what + ' top edge');
      near(Math.max(...corners.map((corner) => corner.x)), box.width, what + ' width');
      near(Math.max(...corners.map((corner) => corner.y)), box.height, what + ' height');
    })
  );
});

test('gridViewBox: the board with the margin all round, as text and as numbers', () => {
  TILINGS.forEach((grid) =>
    BOARDS.forEach((board) => {
      const margin = 0.25;
      const box = logic.gridBox(grid, board.columns, board.rows);
      const area = logic.gridViewBoxArea(grid, board.columns, board.rows, margin);
      const fromText = logic.gridViewBox(grid, board.columns, board.rows, margin).split(' ').map(Number);
      same(fromText, [area.x, area.y, area.width, area.height], grid.id + ' text and numbers agree');
      near(area.x, -margin, grid.id + ' x');
      near(area.y, -margin, grid.id + ' y');
      near(area.width, box.width + 2 * margin, grid.id + ' width');
      near(area.height, box.height + 2 * margin, grid.id + ' height');
    })
  );
  same(logic.gridViewBox(tiling.square(), SCREEN.columns, SCREEN.rows, EXAMPLE_MARGIN), '-0.1 -0.1 12.2 9.2', 'the example in the docstring');
});

test('gridBox and gridViewBox refuse a board or a margin they cannot draw, naming the fix', () => {
  const squares = tiling.square();
  throwsNaming(() => logic.gridBox(squares, 0, SMALL_SIDE), /gridBox: columns is 0; fix: pass a whole number/, 'no columns');
  throwsNaming(() => logic.gridBox(squares, SMALL_SIDE, 2.5), /gridBox: rows is 2\.5; fix/, 'half a row');
  throwsNaming(() => logic.gridBox({}, SMALL_SIDE, SMALL_SIDE), /not a Kit\.tiling; fix: pass Kit\.tiling\.square/, 'not a tiling');
  throwsNaming(() => logic.gridViewBox(squares, SMALL_SIDE, SMALL_SIDE, -1), /margin is -1; fix: pass 0 or more/, 'a negative margin');
});

// ---- cells, polygons and lines ----------------------------------------------------------------------------------

test('gridCells: every cell of the board once, row by row', () => {
  BOARDS.forEach((board) => {
    const cells = logic.gridCells(board.columns, board.rows);
    same(cells, cellsOf(board), board.columns + 'x' + board.rows);
    assert.strictEqual(new Set(cells.map(keyOf)).size, board.columns * board.rows);
  });
  throwsNaming(() => logic.gridCells(-1, SMALL_SIDE), /gridCells: columns is -1/, 'a negative size');
});

test('gridPolygon: a cell\'s corners, as many as the cell has sides, each where the tiling puts it', () => {
  TILINGS.forEach((grid) =>
    cellsOf({ columns: 7, rows: 5 }).forEach((cell) => {
      const points = pointsOfText(logic.gridPolygon(grid, cell));
      const corners = grid.corners(cell);
      assert.strictEqual(points.length, grid.sides, grid.id + ' corners of ' + keyOf(cell));
      points.forEach((point, index) => assert.ok(distance(point, corners[index]) <= TOLERANCE, grid.id + ' corner ' + index + ' of ' + keyOf(cell)));
    })
  );
  throwsNaming(() => logic.gridPolygon(tiling.square(), { x: 0.5, y: 1 }), /gridPolygon: cell is .*fix: pass \{ x, y \} with whole numbers/, 'a fractional cell');
});

test('gridPathPoints: one point at each cell\'s centre, in order; none for no cells', () => {
  TILINGS.forEach((grid) => {
    const cells = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 1 }, { x: 2, y: 2 }];
    const points = pointsOfText(logic.gridPathPoints(grid, cells));
    assert.strictEqual(points.length, cells.length);
    points.forEach((point, index) => assert.ok(distance(point, grid.centre(cells[index])) <= TOLERANCE, grid.id + ' centre of step ' + index));
    assert.strictEqual(logic.gridPathPoints(grid, []), '');
  });
  same(pointsOfText(logic.gridOutlinePoints([{ x: 1.23456, y: 2 }, { x: 3, y: 4.5 }])), [{ x: 1.235, y: 2 }, { x: 3, y: 4.5 }], 'an outline keeps its points to a thousandth');
});

// ---- the keyboard cursor --------------------------------------------------------------------------------------

test('gridCursorMoved: from every cell, every arrow gives a cell on the board that is the same cell or a side neighbour, the arrow\'s way', () => {
  TILINGS.forEach((grid) =>
    BOARDS.forEach((board) =>
      cellsOf(board).forEach((cell) =>
        ARROWS.forEach((key) => {
          const next = logic.gridCursorMoved(grid, board.columns, board.rows, cell, key);
          const what = grid.id + ' ' + board.columns + 'x' + board.rows + ' ' + key + ' from ' + keyOf(cell) + ' gave ' + JSON.stringify(next);
          assert.ok(next && next.x >= 0 && next.y >= 0 && next.x < board.columns && next.y < board.rows, what + ': not on the board');
          if (next.x === cell.x && next.y === cell.y) return;
          const from = grid.centre(cell), to = grid.centre(next);
          // A side neighbour's centre is one cell away on every tiling; a square's corner neighbour is further.
          near(distance(from, to), 1, what + ': not a side neighbour');
          const isTheArrowsWay = { ArrowLeft: to.x < from.x, ArrowRight: to.x > from.x, ArrowUp: to.y < from.y, ArrowDown: to.y > from.y }[key];
          assert.ok(isTheArrowsWay, what + ': moved against the arrow');
        })
      )
    )
  );
});

test('gridCursorMoved: an arrow stays put only at the edge, and the opposite arrow comes back', () => {
  TILINGS.forEach((grid) =>
    BOARDS.forEach((board) =>
      cellsOf(board).forEach((cell) =>
        ARROWS.forEach((key) => {
          const next = logic.gridCursorMoved(grid, board.columns, board.rows, cell, key);
          const isAtEdge = { ArrowLeft: cell.x === 0, ArrowRight: cell.x === board.columns - 1, ArrowUp: cell.y === 0, ArrowDown: cell.y === board.rows - 1 }[key];
          const what = grid.id + ' ' + key + ' from ' + keyOf(cell);
          if (isAtEdge) return same(next, cell, what + ' at the edge stays');
          assert.notStrictEqual(keyOf(next), keyOf(cell), what + ' did not move, away from the edge');
          same(logic.gridCursorMoved(grid, board.columns, board.rows, next, OPPOSITE[key]), cell, what + ' then ' + OPPOSITE[key] + ' does not come back');
          same(logic.gridCursorMoved(grid, board.columns, board.rows, cell, key), next, what + ' is not the same every time');
        })
      )
    )
  );
});

test('gridCursorMoved: on hexagons the column (points up) or the row (flats up) is kept, so the choice is fixed', () => {
  same(logic.gridCursorMoved(tiling.hex({ top: 'pointy' }), SCREEN.columns, SCREEN.rows, { x: 3, y: 4 }, 'ArrowUp'), { x: 3, y: 3 }, 'points up, from an even row');
  same(logic.gridCursorMoved(tiling.hex({ top: 'pointy' }), SCREEN.columns, SCREEN.rows, { x: 3, y: 3 }, 'ArrowUp'), { x: 3, y: 2 }, 'points up, from an odd row');
  same(logic.gridCursorMoved(tiling.hex({ top: 'flat' }), SCREEN.columns, SCREEN.rows, { x: 3, y: 4 }, 'ArrowRight'), { x: 4, y: 4 }, 'flats up, from an odd column');
  same(logic.gridCursorMoved(tiling.hex({ top: 'flat' }), SCREEN.columns, SCREEN.rows, { x: 4, y: 4 }, 'ArrowRight'), { x: 5, y: 4 }, 'flats up, from an even column');
});

test('gridCursorMoved: Home and End go to the ends of the row; no cursor starts in the middle; other keys are not answered', () => {
  TILINGS.forEach((grid) => {
    same(logic.gridCursorMoved(grid, SCREEN.columns, SCREEN.rows, { x: 5, y: 3 }, 'Home'), { x: 0, y: 3 }, grid.id + ' Home');
    same(logic.gridCursorMoved(grid, SCREEN.columns, SCREEN.rows, { x: 5, y: 3 }, 'End'), { x: 11, y: 3 }, grid.id + ' End');
    same(logic.gridCursorMoved(grid, SCREEN.columns, SCREEN.rows, null, 'ArrowLeft'), { x: 5, y: 4 }, grid.id + ' no cursor yet');
    same(logic.gridCursorMoved(grid, SCREEN.columns, SCREEN.rows, { x: 5, y: 3 }, 'a'), null, grid.id + ' a letter');
    same(logic.gridCursorMoved(grid, SCREEN.columns, SCREEN.rows, { x: 5, y: 3 }, 'Enter'), null, grid.id + ' Enter is the view\'s, not a move');
    same(logic.gridCursorMoved(grid, SHRUNK_SIDE, SHRUNK_SIDE, { x: 9, y: 9 }, 'ArrowUp'), { x: SHRUNK_SIDE - 1, y: SHRUNK_SIDE - 2 }, grid.id + ' a cursor off a board that shrank comes back first');
  });
  same(logic.gridCursorStart(1, 1), { x: 0, y: 0 }, 'one cell');
  throwsNaming(() => logic.gridCursorMoved(tiling.square(), SHRUNK_SIDE, SHRUNK_SIDE, { x: 1.5, y: 1 }, 'ArrowUp'), /gridCursorMoved: cell is .*or null/, 'a fractional cursor');
});

// ---- the pointer ---------------------------------------------------------------------------------------------

/** The forward sum, written apart from the kit: a point of the board to a place in the window. */
const clientOf = (box, viewBox, point) => {
  const scale = Math.min(box.width / viewBox.width, box.height / viewBox.height);
  const left = box.left + (box.width - viewBox.width * scale) / 2;
  const top = box.top + (box.height - viewBox.height * scale) / 2;
  return { x: left + (point.x - viewBox.x) * scale, y: top + (point.y - viewBox.y) * scale };
};

test('gridPointOf: undoes the drawing of the board in its box, with and without room left at the sides', () => {
  const viewBox = { x: -EXAMPLE_MARGIN, y: -EXAMPLE_MARGIN, width: SCREEN.columns + 2 * EXAMPLE_MARGIN, height: SCREEN.rows + 2 * EXAMPLE_MARGIN };
  const boxes = [
    { left: 10, top: 20, width: 610, height: 460 },
    { left: 0, top: 0, width: 900, height: 460 },
    { left: 33, top: 7, width: 300, height: 700 },
  ];
  const rng = Kit.rng(SEED);
  boxes.forEach((box) => {
    for (let index = 0; index < 200; index++) {
      const point = { x: rng.range(viewBox.x, viewBox.x + viewBox.width), y: rng.range(viewBox.y, viewBox.y + viewBox.height) };
      const client = clientOf(box, viewBox, point);
      const back = logic.gridPointOf(box, viewBox, client.x, client.y);
      assert.ok(distance(back, point) < FLOAT_ROOM, 'round trip in ' + JSON.stringify(box) + ' of ' + JSON.stringify(point) + ' gave ' + JSON.stringify(back));
    }
  });
  const wide = boxes[1];
  const middle = logic.gridPointOf(wide, viewBox, wide.left + wide.width / 2, wide.top + wide.height / 2);
  assert.ok(distance(middle, { x: viewBox.x + viewBox.width / 2, y: viewBox.y + viewBox.height / 2 }) < FLOAT_ROOM, 'the middle of a wide box is the middle of the board');
  same(logic.gridPointOf({ left: 0, top: 0, width: 0, height: 0 }, viewBox, HIDDEN_AT, HIDDEN_AT), null, 'a hidden element has no point');
});

test('gridCellUnder: every centre gives its own cell; any point gives the board cell that holds it, or null when none does', () => {
  const rng = Kit.rng(SEED);
  TILINGS.forEach((grid) =>
    BOARDS.forEach((board) => {
      const cells = cellsOf(board);
      cells.forEach((cell) => same(logic.gridCellUnder(grid, board.columns, board.rows, grid.centre(cell)), cell, grid.id + ' centre of ' + keyOf(cell)));
      const area = logic.gridViewBoxArea(grid, board.columns, board.rows, 1);
      for (let index = 0; index < RANDOM_POINTS / BOARDS.length; index++) {
        const point = { x: rng.range(area.x, area.x + area.width), y: rng.range(area.y, area.y + area.height) };
        const under = logic.gridCellUnder(grid, board.columns, board.rows, point);
        const what = grid.id + ' ' + board.columns + 'x' + board.rows + ' point ' + JSON.stringify(point) + ' gave ' + JSON.stringify(under);
        if (under === null) {
          const holder = cells.find((cell) => isInside(point, scaledCorners(grid, cell, 1 - EDGE_SLACK)));
          assert.ok(!holder, what + ', but ' + (holder && keyOf(holder)) + ' holds it');
        } else {
          assert.ok(under.x >= 0 && under.y >= 0 && under.x < board.columns && under.y < board.rows, what + ': off the board');
          assert.ok(isInside(point, scaledCorners(grid, under, 1 + EDGE_SLACK)), what + ': the point is not in that cell');
        }
      }
    })
  );
  same(logic.gridCellUnder(tiling.square(), SMALL_SIDE, SMALL_SIDE, null), null, 'no point');
  same(logic.gridCellUnder(tiling.square(), SMALL_SIDE, SMALL_SIDE, { x: 3.2, y: 1 }), null, 'just past the right edge');
  same(logic.gridCellUnder(tiling.square(), SMALL_SIDE, SMALL_SIDE, { x: -0.01, y: 1 }), null, 'just past the left edge');
});

// ---- the walk past its budget, fills and words -------------------------------------------------------------------

test('gridPathParts: the line splits on the last cell within the budget, from the steps or from the labels', () => {
  const squares = tiling.square();
  const inside = (cell) => cell.x >= 0 && cell.y >= 0 && cell.x < SCREEN.columns && cell.y < SCREEN.rows;
  const plan = Kit.walk.plan(squares, { x: 0, y: 0 }, { x: 6, y: 0 }, { cost: Kit.walk.flat(STEP_COST), budget: BUDGET, inside });
  const parts = logic.gridPathParts({ cells: plan.steps });
  same(parts.within.map(keyOf), ['0,0', '1,0', '2,0', '3,0'], 'within: the start and three steps');
  same(parts.beyond.map(keyOf), ['3,0', '4,0', '5,0', '6,0'], 'beyond: from the last cell within');
  const bare = { cells: plan.steps.map((step) => ({ x: step.x, y: step.y })), labels: Kit.walk.labels(plan) };
  same(logic.gridPathParts(bare), parts, 'the same from the labels alone');
  const short = Kit.walk.plan(squares, { x: 0, y: 0 }, { x: 2, y: 0 }, { cost: Kit.walk.flat(STEP_COST), budget: BUDGET, inside });
  same(logic.gridPathParts({ cells: short.steps }).beyond, [], 'a walk within its budget has no part beyond');
  throwsNaming(() => logic.gridPathParts({}), /gridPathParts: path is .*fix: pass \{ cells/, 'no cells');
  throwsNaming(() => logic.gridPathParts({ steps: plan.steps }), /gridPathParts: path is .*fix: pass \{ cells/, 'the old shape, steps, is refused by name');
});

test('gridPathParts: a walk that crosses one cell twice is split at the visit its label marks, as Kit.walk.pastFrom says', () => {
  // There and back along the top row: (1, 0) is passed going out (within the budget) and again coming back (past it).
  const cells = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 2, y: 0 },
    { x: 1, y: 0 },
    { x: 0, y: 0 },
  ];
  const labels = [
    { x: 1, y: 0, text: '1' },
    { x: 2, y: 0, text: '2' },
    { x: 1, y: 0, text: '3', isOverBudget: true },
    { x: 0, y: 0, text: '4', isOverBudget: true },
  ];
  const parts = logic.gridPathParts({ cells, labels });
  same(parts.within.map(keyOf), ['0,0', '1,0', '2,0'], 'within: out to the far cell, the first visit of (1, 0) included');
  same(parts.beyond.map(keyOf), ['2,0', '1,0', '0,0'], 'beyond: from the far cell back');
  same(parts.within.length, Kit.walk.pastFrom(cells, labels), 'the split is the place Kit.walk.pastFrom gives');
});

// ---- fills handed in from outside ---------------------------------------------------------------------------------

/** Characters a style must never be handed, written as their code numbers so this file holds no escapes. */
const QUOTE = String.fromCharCode(34);
const APOSTROPHE = String.fromCharCode(39);
const BACKSLASH = String.fromCharCode(92);
const NEW_LINE = String.fromCharCode(10);
/** A colour far longer than any plain one: rgb() with forty numbers. */
const LONG_COLOUR = 'rgb(' + '1, '.repeat(40) + '1)';
/**
 * Fills a page might be handed (a colour a player chose, say), each refused, beside the nearest fill that is accepted.
 * [what, refused, accepted, the CSS the accepted one is set as]
 */
const FILL_PAIRS = [
  ['a second declaration after a colour', 'red; transform: scale(9)', 'red', 'red'],
  ['a token name that closes its var( and adds a transform and an address', '--x); transform: scale(9); fill: url(https://example.com/a.svg#p', '--x', 'var(--x)'],
  ['an address', 'url(https://example.com/a.svg#p)', '#7fc8a9', '#7fc8a9'],
  ['a var( of its own', 'var(--panel)', '--panel', 'var(--panel)'],
  ['a brace that ends the rule', '#7fc8a9 } svg { display: none', '#7fc8a9', '#7fc8a9'],
  ['a semicolon inside rgb()', 'rgb(1, 2, 3; opacity: 0)', 'rgb(1, 2, 3)', 'rgb(1, 2, 3)'],
  ['two slashes in rgb()', 'rgb(1 2 3 / 50% / 1)', 'rgb(1 2 3 / 50%)', 'rgb(1 2 3 / 50%)'],
  ['a word inside hsl()', 'hsl(120deg 50% 50%)', 'hsl(120, 50%, 50%)', 'hsl(120, 50%, 50%)'],
  ['a double quote', 'red' + QUOTE, 'red', 'red'],
  ['an apostrophe', 'red' + APOSTROPHE, 'red', 'red'],
  ['a backslash in a token name', '--a' + BACKSLASH + '3b', '--a3b', 'var(--a3b)'],
  ['a new line after a colour name', 'red' + NEW_LINE, 'red', 'red'],
  ['five hex digits', '#12345', '#12345678', '#12345678'],
  ['a token name that starts with a digit', '--1x', '--x1', 'var(--x1)'],
  ['a function that is not a colour', 'expression(alert(1))', 'teal', 'teal'],
  ['a colour longer than any plain one', LONG_COLOUR, 'rgba(255, 255, 255, 0.5)', 'rgba(255, 255, 255, 0.5)'],
  ['a number', 5, '--panel', 'var(--panel)'],
];

test('a fill is held to the plain forms: each hostile fill refused, the one beside it accepted', () => {
  FILL_PAIRS.forEach(([what, refused, accepted, css]) => {
    same(Kit.uiLogic.plainColourOf(refused), null, what + ': refused by the kit\'s one checker');
    throwsNaming(() => logic.gridFillOf(refused), /gridFillOf: fill is .*; fix: pass a token name/, what + ': refused as a fill');
    same(Kit.uiLogic.plainColourOf(accepted), css, what + ': the fill beside it is accepted');
    same(logic.gridFillOf(accepted), css, what + ': and set as that CSS');
    same(logic.gridToneStyle({ fill: accepted }, {}, [], '--accent'), { '--ui-grid-tone': css }, what + ': as one property of a style object');
  });
  same(logic.gridFillOf(undefined), null, 'no fill');
  same(logic.gridFillOf(''), null, 'an empty fill is no fill');
});

test('gridCellWords and gridIsOnBoard', () => {
  same(logic.gridCellWords({ x: 3, y: 2 }), 'Row 3, column 4', 'counted from one');
  const { columns, rows } = SCREEN;
  assert.ok(logic.gridIsOnBoard(columns, rows, { x: columns - 1, y: rows - 1 }), 'the last cell is on the board');
  assert.ok(!logic.gridIsOnBoard(columns, rows, { x: columns, y: rows - 1 }), 'one column past the edge is not');
  assert.ok(!logic.gridIsOnBoard(columns, rows, { x: 0, y: -1 }), 'a row above the top is not');
  assert.ok(!logic.gridIsOnBoard(columns, rows, { x: 0.5, y: 1 }), 'half a column is not a cell');
});

// ---- the heavier line every so many cells -------------------------------------------------------------------------

/** The spacings of the heavier line tried on every board: none, every cell, and up to past the widest board. */
const MOST_EVERY = 13;
/** Corners a square has, to tell the tilings with straight lines from hexagons. */
const SQUARE_CORNERS = 4;
/** The docstring's spacing, and a spacing that is not a whole number of cells 0 or more. */
const EXAMPLE_EVERY = 5;
const BELOW_ZERO = -1;
/** Whether two lengths are equal within the rounding of points text. */
const close = (actual, expected) => Math.abs(actual - expected) <= TOLERANCE;
/** The boundaries a set of line segments names, by the number of cells before each: { xs, ys }, as the full board gives them. */
const boundariesOf = (lines) => ({
  xs: lines.filter((line) => line.id.startsWith('column ')).map((line) => Number(line.id.slice('column '.length))),
  ys: lines.filter((line) => line.id.startsWith('row ')).map((line) => Number(line.id.slice('row '.length))),
});

test('gridMajorLines and the kit\'s full board put the heavier lines on the same boundaries, for every board and spacing', () => {
  TILINGS.filter((grid) => grid.corners({ x: 0, y: 0 }).length === SQUARE_CORNERS).forEach((grid) =>
    BOARDS.concat([SCREEN]).forEach((board) => {
      for (let every = 0; every <= MOST_EVERY; every++) {
        const ours = boundariesOf(logic.gridMajorLines(grid, board.columns, board.rows, every));
        const whole = { x0: 0, y0: 0, x1: board.columns, y1: board.rows };
        const theBoards = Kit.boardPicture.gridLines(whole, every, { w: board.columns, h: board.rows }).major;
        same(ours, theBoards, grid.id + ' ' + board.columns + 'x' + board.rows + ' every ' + every);
      }
    })
  );
  same(boundariesOf(logic.gridMajorLines(tiling.square(), SCREEN.columns, SCREEN.rows, EXAMPLE_EVERY)), { xs: [EXAMPLE_EVERY, 2 * EXAMPLE_EVERY], ys: [EXAMPLE_EVERY] }, 'the docstring example: 12 by 9, every 5');
});

test('gridMajorLines: on squares each line runs along the cells\' sides from edge to edge; hexagons get none', () => {
  TILINGS.forEach((grid) => {
    const isSquare = grid.corners({ x: 0, y: 0 }).length === SQUARE_CORNERS;
    BOARDS.concat([SCREEN]).forEach((board) => {
      for (let every = 0; every <= MOST_EVERY; every++) {
        const lines = logic.gridMajorLines(grid, board.columns, board.rows, every);
        const what = grid.id + ' ' + board.columns + 'x' + board.rows + ' every ' + every;
        if (!isSquare) {
          same(lines, [], what + ': hexagons draw nothing extra');
          continue;
        }
        const boundaries = boundariesOf(lines);
        // The witness: the right side of the last cell before the line, and the far sides of the board, from corners.
        const most = (cell, axis) => Math.max(...grid.corners(cell).map((corner) => corner[axis]));
        const bottom = most({ x: 0, y: board.rows - 1 }, 'y');
        const right = most({ x: board.columns - 1, y: 0 }, 'x');
        boundaries.xs.forEach((count) => {
          const line = lines.find((each) => each.id === 'column ' + count);
          const side = most({ x: count - 1, y: 0 }, 'x');
          assert.ok(close(line.x1, side) && close(line.x2, side) && close(line.y1, 0) && close(line.y2, bottom), what + ': column ' + count + ' is ' + JSON.stringify(line));
        });
        boundaries.ys.forEach((count) => {
          const line = lines.find((each) => each.id === 'row ' + count);
          const side = most({ x: 0, y: count - 1 }, 'y');
          assert.ok(close(line.y1, side) && close(line.y2, side) && close(line.x1, 0) && close(line.x2, right), what + ': row ' + count + ' is ' + JSON.stringify(line));
        });
      }
    });
  });
  throwsNaming(() => logic.gridMajorLines(tiling.of('hex-flat'), SCREEN.columns, SCREEN.rows, BELOW_ZERO), /heavierLines: every is -1; fix/, 'hexagons still refuse a spacing that is not one');
  throwsNaming(() => logic.gridMajorLines({}, SCREEN.columns, SCREEN.rows, EXAMPLE_EVERY), /gridMajorLines: the tiling is not a Kit.tiling; fix/, 'not a tiling');
});

// ---- the colour a row is drawn in ---------------------------------------------------------------------------------

test('gridToneStyle: a row\'s own fill wins; a tone the sheet draws is left to it; a tone a page added is drawn in its property', () => {
  const tones = { reach: '--ui-grid-reach', ally: '--ui-grid-ally' };
  const inSheet = ['reach'];
  const untilSet = '--gold';
  same(logic.gridToneStyle({ fill: '#7fc8a9', tone: 'reach' }, tones, inSheet, untilSet), { '--ui-grid-tone': '#7fc8a9' }, 'a colour of its own, over its tone');
  same(logic.gridToneStyle({ fill: '--player-two' }, tones, inSheet, untilSet), { '--ui-grid-tone': 'var(--player-two)' }, 'a token name of its own');
  same(logic.gridToneStyle({ tone: 'reach' }, tones, inSheet, untilSet), null, 'a tone the style sheet has a rule for');
  same(logic.gridToneStyle({ tone: 'ally' }, tones, inSheet, untilSet), { '--ui-grid-tone': 'var(--ui-grid-ally, var(--gold))' }, 'an added tone: its property, and the token the view names until it is set');
  throwsNaming(() => logic.gridToneStyle({ tone: 'ally' }, tones, inSheet), /the colour until the tone is set is undefined; fix: pass a token name/, 'an added tone with no colour to fall back on');
  throwsNaming(() => logic.gridToneStyle({ tone: 'ally' }, tones, inSheet, 'gold; opacity: 0'), /the colour until the tone is set is "gold; opacity: 0"; fix: pass a token name/, 'a fallback that is not a token name');
  throwsNaming(() => logic.gridToneStyle({ tone: 'ally' }, { ally: '--x), url(https://example.com/a.svg#p' }, [], untilSet), /the tone "ally" is drawn in .*; fix: pass a token name/, 'an added tone whose property is not a token name');
  same(logic.gridToneStyle({}, tones, inSheet, untilSet), null, 'neither: the accent of the style sheet');
  throwsNaming(() => logic.gridToneStyle({ tone: 'enemy' }, tones, inSheet, untilSet), /gridToneStyle: the tone "enemy" is not in the tones table; fix/, 'a tone no table names');
  throwsNaming(() => logic.gridToneStyle({ fill: 3 }, tones, inSheet, untilSet), /gridFillOf: fill is 3; fix/, 'a fill that is not text');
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
console.log('test-grid: ' + (tests.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
