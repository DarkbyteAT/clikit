#!/usr/bin/env node
/**
 * Tests for the board's camera, geometry, picture and gestures on every grid: squares, hexagons with a point up
 * and hexagons with a flat side up (kit/board-camera.js, kit/board-geometry.js, kit/board-picture.js,
 * kit/board-gestures.js). A board names its grid with `tiling`; one that names none is squares, and the square
 * answers are the ones tools/test-kit.js holds.
 *
 * Run: node tools/test-board-tiling.js
 *
 * Each answer on hexagons is held against a witness worked out another way: where a cell is drawn against the
 * cell a point inside it names, an outline against the sides of its cells, a door's reach against its distance to a
 * side, a touch's reach against the fingertip's width.
 *
 * The kit is loaded as a selection (the files named and what they declare they need), so a missing @needs fails here.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');
const { recordingContext: recordingContextOf } = require('./dev/recording-context');

const Kit = load(['board-gestures', 'board-picture', 'board-draw', 'viewer-view', 'map-make']);
const { boardCamera, boardGeometry, boardPicture, boardGestures, tiling: tilings } = Kit;

/** The two grids of hexagons, by Kit.tiling id. */
const HEX_GRIDS = ['hex-pointy', 'hex-flat'];
/** A board's size in cells, and the box a viewer sees it through, CSS pixels. */
const COLUMNS = 6;
const ROWS = 5;
const VIEWPORT = { width: 600, height: 480 };
/** Largest difference allowed between two lengths that should be equal: room for float rounding only. */
const TOLERANCE = 1e-6;
/** Where a point is placed away from a cell's middle, as a share of the cell's own radius, to be inside it with room to spare. */
const WELL_INSIDE = 0.6;
/** The cell the door and drag checks use: an odd row and odd column, where a hex grid shifts. */
const HERE = { x: 3, y: 1 };
/** A tall board's size in cells, for a cell far from the corner where rows and columns differ from the grid's units. */
const FAR_COLUMNS = 12;
const FAR_ROWS = 20;
/** A cell with room round it on every side, for a brush two steps wide. */
const MIDDLE_OF_BOARD = { x: 3, y: 2 };
/** CSS pixels a cell is drawn across in the gesture checks: small, as on a phone's whole-board view. */
const SMALL_ZOOM = 30;
/** How far from a door's side a finger presses, CSS pixels: past a mouse's reach, within half a fingertip (22). */
const FINGER_GAP_PX = 18;
/** A fingertip's width, CSS pixels (Kit.boardGestures.TUNING.pieceLeastPress), and a zoom at which it is more than two cells across. */
const FINGERTIP_PX = 44;
const FAR_OUT_ZOOM = 18;

const tests = [];
const test = (name, body) => tests.push({ name, body });
const same = (actual, expected, what) => assert.deepStrictEqual(actual, expected, what);
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < TOLERANCE, what + ' (' + actual + ' against ' + expected + ')');

const FLOOR = { id: 'floor' };
const DOOR_TERRAIN = { isDoor: true, blocksSight: true, blocksMove: true };
/** A board of open floor on a grid, with edge rows laid on its cells' sides. */
const boardOn = (tilingId, edges = [], columns = COLUMNS, rows = ROWS) => {
  const board = Kit.grid(columns, rows, { fill: () => FLOOR });
  board.tiling = tilingId;
  board.edges = edges.length ? Kit.edges(edges, tilingId) : null;
  return board;
};
const everyCell = (columns = COLUMNS, rows = ROWS) => Array.from({ length: columns * rows }, (_unused, index) => ({ x: index % columns, y: Math.floor(index / columns) }));

// ---- the camera ----------------------------------------------------------------------------------------------------

test('the camera fits a board of hexagons by the box they fill, not by columns and rows', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id), extent = grid.extent(COLUMNS, ROWS);
    const camera = boardCamera.fit(boardOn(id), VIEWPORT);
    near(camera.x, extent.width / 2, id + ': centred across');
    near(camera.y, extent.height / 2, id + ': centred down');
    // The zoom is the one that fits the extent, which is not the one that fits columns by rows.
    const byExtent = boardCamera.ZOOM_LIMITS.fitMax;
    assert.ok(camera.zoom <= byExtent, id + ': never past the fit limit');
    const squares = boardCamera.fit(boardOn('square'), VIEWPORT);
    assert.notStrictEqual(camera.y, squares.y, id + ': the board is not as tall as squares of the same rows');
  });
  same(boardCamera.fit(boardOn('square'), VIEWPORT), boardCamera.fit(Kit.grid(COLUMNS, ROWS, { fill: () => FLOOR }), VIEWPORT), 'a board that names squares fits as one that names nothing');
});

test('the camera is held inside the box a board of hexagons fills', () => {
  HEX_GRIDS.forEach((id) => {
    const extent = tilings.of(id).extent(COLUMNS, ROWS);
    const held = boardCamera.held({ x: 1000, y: -1000, zoom: 40 }, boardOn(id));
    near(held.x, extent.width, id + ': stopped at the far side of the box, not at the column count');
    near(held.y, 0, id + ': stopped at the top');
  });
});

test('the cells in view of a board of hexagons include the cells a half-cell shift puts into the view', () => {
  HEX_GRIDS.forEach((id) => {
    const board = boardOn(id), grid = tilings.of(id);
    const whole = boardCamera.cellsInView(boardCamera.fit(board, VIEWPORT), VIEWPORT, board);
    same([whole.x0, whole.y0, whole.x1, whole.y1], [0, 0, COLUMNS, ROWS], id + ': the whole board in view is every cell');
    // A view just round the middle of one cell holds that cell, whichever way the grid shifts it.
    const middle = grid.centre(HERE), tight = { x: middle.x, y: middle.y, zoom: 100 };
    const range = boardCamera.cellsInView(tight, { width: 40, height: 40 }, board);
    assert.ok(range.x0 <= HERE.x && HERE.x < range.x1 && range.y0 <= HERE.y && HERE.y < range.y1, id + ': the cell at the middle of the view is in the range');
    // On a tall board the rows are closer than a unit apart, so a far cell is a long way from the row its y would name on squares.
    const tall = boardOn(id, [], FAR_COLUMNS, FAR_ROWS), farCell = { x: FAR_COLUMNS - 2, y: FAR_ROWS - 3 }, farMiddle = grid.centre(farCell);
    const farRange = boardCamera.cellsInView({ x: farMiddle.x, y: farMiddle.y, zoom: 100 }, { width: 40, height: 40 }, tall);
    assert.ok(farRange.x0 <= farCell.x && farCell.x < farRange.x1 && farRange.y0 <= farCell.y && farCell.y < farRange.y1, id + ': a far cell at the middle of the view is in the range, ' + JSON.stringify(farRange));
  });
});

// ---- the geometry --------------------------------------------------------------------------------------------------

test('a point inside a hexagon names that hexagon, and its middle is where the grid puts it', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id);
    everyCell().forEach((cell) => {
      const middle = boardGeometry.centreOf(cell, grid);
      same(JSON.parse(JSON.stringify(middle)), JSON.parse(JSON.stringify(grid.centre(cell))), id + ': the middle of ' + JSON.stringify(cell));
      same(JSON.parse(JSON.stringify(boardGeometry.cellAt(middle, grid))), cell, id + ': a middle names its cell');
      const corner = grid.corners(cell)[0];
      const inside = { x: middle.x + (corner.x - middle.x) * WELL_INSIDE, y: middle.y + (corner.y - middle.y) * WELL_INSIDE };
      // JSON, since a hexagon grid may name column 0 or row 0 as -0, which is the same cell.
      same(JSON.parse(JSON.stringify(boardGeometry.cellAt(inside, grid))), cell, id + ': a point toward a corner, well inside, names it');
    });
  });
  same(boardGeometry.cellAt({ x: 2.7, y: 3.2 }), { x: 2, y: 3 }, 'control: with no grid, squares');
  same(boardGeometry.snap({ x: 2.7, y: 3.2 }, 'centre', tilings.of('hex-pointy')), tilings.of('hex-pointy').centre(tilings.of('hex-pointy').cellAt({ x: 2.7, y: 3.2 })), 'snapping to a cell\'s middle on hexagons is the hexagon\'s middle');
});

test('the outline of hexagons is the sides that face no cell of the set', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id);
    const one = boardGeometry.outline([HERE], grid);
    assert.strictEqual(one.length, 1, id + ': one loop');
    assert.strictEqual(one[0].length, 6, id + ': one hexagon has six corners');
    const neighbour = grid.neighbours(HERE)[0];
    const two = boardGeometry.outline([HERE, neighbour], grid);
    assert.strictEqual(two.length, 1, id + ': two cells that share a side are one loop');
    assert.strictEqual(two[0].length, 10, id + ': round two hexagons that share a side, ten corners: six and six less the two they share');
    // The ring of a cell and its six neighbours has no hole; the six alone have one.
    const ring = grid.neighbours(HERE);
    assert.strictEqual(boardGeometry.outline([HERE, ...ring], grid).length, 1, id + ': a cell and its ring: one loop');
    assert.strictEqual(boardGeometry.outline(ring, grid).length, 2, id + ': the ring alone: an outer loop and the loop round the hole');
    // Every rim segment is a side of a cell in the set: it joins two corners of one of them.
    const segments = boardGeometry.rimSegments([HERE, neighbour], grid);
    assert.strictEqual(segments.length, 10, id + ': two hexagons have ten sides that face outward');
  });
  same(boardGeometry.outline([{ x: 1, y: 1 }]), [[{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }]], 'control: a square cell with no grid keeps its four corners');
});

test('a door on the side of a hexagon is found from either cell and from near the side, not from far', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id), sides = Kit.edges.sidesFor(id);
    sides.forEach((side) => {
      const across = Kit.edges.cellAcross(HERE, side, id);
      const board = boardOn(id, [{ x: HERE.x, y: HERE.y, side, blocksSight: true, blocksMove: true, isDoor: true }]);
      const segment = boardGeometry.sideSegment(HERE, side, grid);
      const middle = { x: (segment.x0 + segment.x1) / 2, y: (segment.y0 + segment.y1) / 2 };
      // The kit keeps a boundary on one of its two cells, so the door found may be named from the cell across: it is the same side drawn.
      const sameSide = (door) => {
        if (!door) return false;
        const found = boardGeometry.sideSegment(door, door.side, grid), key = (point) => point.x.toFixed(6) + ',' + point.y.toFixed(6);
        const ends = (part) => [key({ x: part.x0, y: part.y0 }), key({ x: part.x1, y: part.y1 })].sort().join('|');
        return ends(found) === ends(segment);
      };
      assert.ok(sameSide(boardGeometry.doorAt(board, middle, 0.1)), id + ': the door on side ' + side + ' is found at the middle of its side');
      // Pressed a hair into the cell across, or a hair into this cell, the same boundary is the door.
      const outward = { x: middle.x - grid.centre(HERE).x, y: middle.y - grid.centre(HERE).y };
      assert.ok(sameSide(boardGeometry.doorAt(board, { x: middle.x + outward.x * 0.05, y: middle.y + outward.y * 0.05 }, 0.1)), id + ': and from a hair past it, in ' + JSON.stringify(across));
      assert.ok(sameSide(boardGeometry.doorAt(board, { x: middle.x - outward.x * 0.05, y: middle.y - outward.y * 0.05 }, 0.1)), id + ': and from a hair inside this cell');
      assert.strictEqual(boardGeometry.doorAt(board, grid.centre(HERE), 0.1), null, id + ': the middle of the cell is far from every side');
    });
  });
});

test('a brush on hexagons covers the cells within so many steps, never a square of them', () => {
  HEX_GRIDS.forEach((id) => {
    const board = boardOn(id), grid = tilings.of(id);
    const middle = grid.centre(MIDDLE_OF_BOARD);
    same(boardGeometry.brushCells(middle, 0, board), [MIDDLE_OF_BOARD], id + ': radius 0 is the cell');
    const radiusOne = boardGeometry.brushCells(middle, 1, board);
    assert.strictEqual(radiusOne.length, 7, id + ': radius 1 is a cell and its six neighbours');
    radiusOne.forEach((cell) => assert.ok(grid.steps(MIDDLE_OF_BOARD, cell) <= 1, id + ': every cell is within one step'));
    assert.strictEqual(boardGeometry.brushCells(middle, 2, board).length, 19, id + ': radius 2 is nineteen cells');
  });
});

test('a piece is chosen by a press on its hexagon\'s disc, and one that is two cells wide stands between its cells', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id);
    const pieces = [{ id: 'a', x: HERE.x, y: HERE.y }, { id: 'big', x: 0, y: 0, size: 2 }];
    assert.strictEqual(boardGeometry.pieceAt(pieces, grid.centre(HERE), undefined, grid).id, 'a', id + ': a press on the middle of its cell chooses it');
    assert.strictEqual(boardGeometry.pieceAt(pieces, { x: grid.centre(HERE).x + 2, y: grid.centre(HERE).y }, undefined, grid), null, id + ': a press two cells away is nothing');
    const middle = boardGeometry.pieceCentre(pieces[1], grid);
    const cells = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }].map((cell) => grid.centre(cell));
    near(middle.x, cells.reduce((sum, centre) => sum + centre.x, 0) / 4, id + ': the big piece\'s middle is the mean of its four cells\' middles, x');
    near(middle.y, cells.reduce((sum, centre) => sum + centre.y, 0) / 4, id + ': and y');
    assert.strictEqual(boardGeometry.pieceAt(pieces, middle, undefined, grid).id, 'big', id + ': a press at that middle chooses it');
  });
});

test('a distance on hexagons is counted in steps: no diagonal is shorter', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id);
    const from = { x: 1, y: 1 }, to = { x: 4, y: 3 };
    const steps = grid.steps(from, to);
    const walked = boardGeometry.pathDistance([from, to], { unitsPerCell: 5, unitName: 'ft' }, grid);
    assert.strictEqual(walked.distance, steps * 5, id + ': the walk costs five feet a step');
    const ruled = boardGeometry.rulerDistance([grid.centre(from), grid.centre(to)], { unitsPerCell: 5, unitName: 'ft' }, grid);
    assert.strictEqual(ruled.label, steps * 5 + ' ft', id + ': the ruler says the same');
  });
});

// ---- the picture ---------------------------------------------------------------------------------------------------

test('a wall on a side of a hexagon is drawn along that side, and shows when either cell beside it is seen', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id), side = Kit.edges.sidesFor(id)[1], across = Kit.edges.cellAcross(HERE, side, id);
    const board = boardOn(id, [{ x: HERE.x, y: HERE.y, side, blocksSight: true, blocksMove: true }]);
    const light = Array.from({ length: COLUMNS * ROWS }, () => 0);
    same(boardPicture.walls(board, light), [], id + ': seen from nowhere, nothing is drawn');
    light[across.y * COLUMNS + across.x] = 1;
    const drawn = boardPicture.walls(board, light);
    assert.strictEqual(drawn.length, 1, id + ': seen from the cell across, it is drawn');
    const wanted = boardGeometry.sideSegment(HERE, side, grid);
    const ends = (part) => [[part.x0, part.y0], [part.x1, part.y1]].sort((first, second) => first[0] - second[0] || first[1] - second[1]);
    same(ends(drawn[0]), ends(wanted), id + ': along the side it stands on');
    assert.ok(Math.abs(drawn[0].x1 - drawn[0].x0) > 0 || Math.abs(drawn[0].y1 - drawn[0].y0) > 0, id + ': a segment of some length');
  });
});

test('the grid of hexagons draws each shared side once', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id);
    const edges = boardPicture.gridEdges({ x0: 0, y0: 0, x1: 2, y1: 1 }, grid);
    assert.strictEqual(edges.length, 11, id + ': two hexagons in a row have eleven sides, the shared one counted once');
    const wholeBoard = boardPicture.gridEdges({ x0: 0, y0: 0, x1: COLUMNS, y1: ROWS }, grid);
    const keys = new Set(wholeBoard.map((edge) => [edge.x0 + ',' + edge.y0, edge.x1 + ',' + edge.y1].sort().join('|')));
    assert.strictEqual(keys.size, wholeBoard.length, id + ': no side is listed twice');
  });
});

test('the fog of hexagons is sampled by hexagon: a texel takes the darkness of the cell its middle lies in', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id), board = boardOn(id);
    // Only cell HERE is lit.
    const light = Array.from({ length: COLUMNS * ROWS }, (_unused, index) => (index === HERE.y * COLUMNS + HERE.x ? 1 : 0));
    const map = boardPicture.fog(board, light);
    const texels = boardPicture.shadeTexels(map, grid, 4, 100000);
    const at = (point) => {
      const column = Math.floor(((point.x - texels.x0) / texels.width) * texels.columns), row = Math.floor(((point.y - texels.y0) / texels.height) * texels.rows);
      return texels.darkness[row * texels.columns + column];
    };
    const middle = grid.centre(HERE);
    assert.strictEqual(at(middle), 0, id + ': the middle of the lit cell is clear');
    const farCell = { x: 0, y: ROWS - 1 };
    assert.strictEqual(at(grid.centre(farCell)), 255, id + ': the middle of a cell that is not lit is dark');
    assert.ok(texels.columns * texels.rows <= 100000, id + ': within the most texels asked');
    const capped = boardPicture.shadeTexels(map, grid, 64, 500);
    assert.ok(capped.columns * capped.rows <= 500 * 1.5, id + ': a small allowance caps the texels (' + capped.columns * capped.rows + ')');
  });
});

test('a point in a loop of corners is found for slanted sides as for upright ones', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id), loops = boardGeometry.outline([HERE], grid);
    assert.ok(boardPicture.isInside(loops, grid.centre(HERE)), id + ': the middle is inside');
    assert.ok(!boardPicture.isInside(loops, grid.centre({ x: HERE.x + 2, y: HERE.y })), id + ': a cell two away is outside');
    // Just inside and just outside each corner's side, along the middle of every side.
    Kit.edges.sidesFor(id).forEach((side) => {
      const segment = boardGeometry.sideSegment(HERE, side, grid), middle = grid.centre(HERE);
      const edgeMiddle = { x: (segment.x0 + segment.x1) / 2, y: (segment.y0 + segment.y1) / 2 };
      const inside = { x: middle.x + (edgeMiddle.x - middle.x) * 0.9, y: middle.y + (edgeMiddle.y - middle.y) * 0.9 };
      const outside = { x: middle.x + (edgeMiddle.x - middle.x) * 1.1, y: middle.y + (edgeMiddle.y - middle.y) * 1.1 };
      assert.ok(boardPicture.isInside(loops, inside) && !boardPicture.isInside(loops, outside), id + ': ' + side + ': the side is the line between in and out');
    });
  });
});

// ---- the gestures --------------------------------------------------------------------------------------------------

/** A gesture context on a board of hexagons, seen at SMALL_ZOOM from its middle. */
const contextOn = (tilingId, edges = [], extra = {}) => {
  const board = boardOn(tilingId, edges), grid = tilings.of(tilingId), extent = grid.extent(COLUMNS, ROWS);
  const viewport = { width: 400, height: 320 };
  return { camera: { x: extent.width / 2, y: extent.height / 2, zoom: SMALL_ZOOM }, viewport, board, pieces: [{ id: 'wren', x: HERE.x, y: HERE.y, name: 'Wren' }], can: { movePieces: ['wren'], toggleDoors: true, paintFog: true }, viewer: 'me', ...extra };
};
const screenOf = (context, point) => boardCamera.toScreen(context.camera, context.viewport, point);
const play = (rows, context) => rows.reduce((so, row) => { const next = boardGestures.step(so.state, row, context); return { state: next.state, intents: so.intents.concat(next.intents) }; }, { state: boardGestures.initial(), intents: [] });
const press = (context, point, extra = {}) => ({ type: 'down', pointerId: 1, button: 0, pointerType: 'mouse', time: 0, ...screenOf(context, point), ...extra });
const moveTo = (context, point, time = 100) => ({ type: 'move', pointerId: 1, time, ...screenOf(context, point) });
const lift = (context, point, time = 200) => ({ type: 'up', pointerId: 1, time, ...screenOf(context, point) });

test('a tap on a hexagon chooses that cell, and a drag of a piece lands on the hexagon the hand ends over', () => {
  HEX_GRIDS.forEach((id) => {
    const context = contextOn(id), grid = tilings.of(id);
    const target = { x: 1, y: 3 };
    same(play([press(context, grid.centre(target)), lift(context, grid.centre(target))], context).intents, [{ type: 'cellChosen', x: 1, y: 3 }], id + ': a tap names the hexagon under it');
    const moved = play([press(context, grid.centre(HERE)), moveTo(context, grid.centre({ x: 2, y: 1 })), moveTo(context, grid.centre(target)), lift(context, grid.centre(target))], context).intents;
    assert.strictEqual(moved.length, 1, id + ': one report');
    same([moved[0].type, moved[0].id, moved[0].from, moved[0].to], ['pieceMoved', 'wren', HERE, target], id + ': the piece is moved from its cell to the cell it ends over');
    assert.ok(moved[0].distance > 0 && moved[0].distance % 5 === 0, id + ': the distance is whole steps of five feet (' + moved[0].distance + ')');
    // While held, the piece follows the hand: its preview carries the point it is drawn at.
    const held = play([press(context, grid.centre(HERE)), moveTo(context, { x: grid.centre(HERE).x + 0.3, y: grid.centre(HERE).y + 0.2 })], context);
    const preview = boardGestures.preview(held.state, context);
    assert.ok(preview.drag && preview.drag.centre, id + ': the preview of a held piece carries the point to draw its middle at');
    near(preview.drag.centre.x, grid.centre(HERE).x + 0.3, id + ': it follows the hand across');
    near(preview.drag.centre.y, grid.centre(HERE).y + 0.2, id + ': and down');
  });
});

test('a finger works a door from within half a fingertip of its side at any zoom; a mouse from the kit\'s reach alone', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id), side = Kit.edges.sidesFor(id)[2];
    // The only piece stands far from the door, so a press by it is not a press near a piece.
    const context = contextOn(id, [{ x: HERE.x, y: HERE.y, side, blocksSight: true, blocksMove: true, isDoor: true }], { pieces: [{ id: 'wren', x: 0, y: ROWS - 1, name: 'Wren' }] });
    const segment = boardGeometry.sideSegment(HERE, side, grid);
    const middle = { x: (segment.x0 + segment.x1) / 2, y: (segment.y0 + segment.y1) / 2 };
    const outward = { x: middle.x - grid.centre(HERE).x, y: middle.y - grid.centre(HERE).y }, length = Math.hypot(outward.x, outward.y);
    // A point FINGER_GAP_PX away from the side, toward the cell's middle: inside the hexagon, so the cell is the door's own.
    const gapCells = FINGER_GAP_PX / SMALL_ZOOM;
    const pressed = { x: middle.x - (outward.x / length) * gapCells, y: middle.y - (outward.y / length) * gapCells };
    const byTouch = play([press(context, pressed, { pointerType: 'touch' }), lift(context, pressed)], context).intents;
    assert.strictEqual(byTouch.length, 1, id + ': a finger ' + FINGER_GAP_PX + ' px from the side does something');
    assert.strictEqual(byTouch[0].type, 'doorToggled', id + ': it works the door');
    const byMouse = play([press(context, pressed), lift(context, pressed)], context).intents;
    assert.ok(byMouse.every((intent) => intent.type !== 'doorToggled'), id + ': a mouse the same distance away does not: it is a tap on the cell');
    assert.ok(boardGestures.TUNING.doorLeastPress >= FINGERTIP_PX, id + ': the least press is a fingertip');
  });
});

test('a finger paints the fog with a brush at least a fingertip wide, and a mouse with the tool\'s size', () => {
  HEX_GRIDS.forEach((id) => {
    const grid = tilings.of(id), context = contextOn(id, [], { tool: { id: 'fog', size: 0, reveal: true } });
    // Zoomed far out, as on a phone's whole-board view: a fingertip is more than two cells across.
    context.camera = { ...context.camera, zoom: FAR_OUT_ZOOM };
    const at = grid.centre(HERE);
    const cellsOf = (pointerType) => play([press(context, at, { pointerType }), lift(context, at)], context).intents.flatMap((intent) => (intent.type === 'fogPainted' ? intent.cells : []));
    const byMouse = cellsOf('mouse'), byTouch = cellsOf('touch');
    assert.strictEqual(byMouse.length, 1, id + ': a mouse paints the one cell');
    assert.ok(byTouch.length > byMouse.length, id + ': a finger, with cells ' + FAR_OUT_ZOOM + ' px across, paints more than one (' + byTouch.length + ')');
  });
});

test('the arrow keys step the cursor over hexagons without sticking, on every row and column', () => {
  HEX_GRIDS.forEach((id) => {
    const context = contextOn(id);
    ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].forEach((key) => {
      const first = play([{ type: 'key', key }], context).state;
      const second = boardGestures.step(first, { type: 'key', key }, context).state;
      assert.notDeepStrictEqual(second.cursor, first.cursor, id + ': ' + key + ' moves again');
    });
  });
});

// ---- squares are as they were --------------------------------------------------------------------------------------

test('squares: a board that names squares, and one that names nothing, are drawn and pressed alike', () => {
  const named = boardOn('square', [{ x: 2, y: 2, side: 'north', blocksSight: true, blocksMove: true }]);
  const plain = Kit.grid(COLUMNS, ROWS, { fill: () => FLOOR });
  plain.edges = Kit.edges([{ x: 2, y: 2, side: 'north', blocksSight: true, blocksMove: true }]);
  const light = Array.from({ length: COLUMNS * ROWS }, () => 1);
  same(boardPicture.walls(named, light), boardPicture.walls(plain, light), 'the walls');
  same(boardPicture.ground(named, light), boardPicture.ground(plain, light), 'the ground runs');
  same(boardPicture.fog(named, light), boardPicture.fog(plain, light), 'the fog');
  same(boardGeometry.brushCells({ x: 2.5, y: 2.5 }, 1, named), boardGeometry.brushCells({ x: 2.5, y: 2.5 }, 1, plain), 'the brush');
  same(boardCamera.cellsInView({ x: 3, y: 2.5, zoom: 40 }, VIEWPORT, named), boardCamera.cellsInView({ x: 3, y: 2.5, zoom: 40 }, VIEWPORT, plain), 'the cells in view');
});

// ---- the viewer's view and the map, joined to the hexagons -----------------------------------------------------------

test('a scene on hexagons is sent with its grid, its doors and walls on the grid\'s sides, and goes back to a map unchanged', () => {
  HEX_GRIDS.forEach((id) => {
    const sides = Kit.edges.sidesFor(id);
    let map = Kit.mapMake.blank({ w: 5, h: 4, tiling: id, tile: 'floor' });
    map = Kit.mapMake.wallSet(map, { x: 1, y: 1, side: sides[1] }, 'wall');
    map = Kit.mapMake.doorAdded(map, { id: 'gate', x: 2, y: 2, side: sides[2], state: 'shut' });
    const view = Kit.viewerView.of(Kit.mapMake.sceneOf(map), { id: 'gm', seesAll: true });
    assert.strictEqual(view.board.tiling, id, id + ': the view\'s board names its grid');
    assert.strictEqual(view.things.walls.length, 1, id + ': the wall is sent');
    assert.strictEqual(view.things.doors[0].side, sides[2], id + ': the door keeps its side');
    const back = Kit.mapMake.mapOfView(view);
    assert.strictEqual(back.tiling, id, id + ': the map read back lies on the same grid');
    same(back.walls, map.walls, id + ': with the same walls');
    // A door on a side the grid has not (north on pointy hexagons, east on flat ones) is refused, not guessed at.
    const strange = id === 'hex-pointy' ? 'north' : 'east';
    assert.throws(() => Kit.viewerView.of({ ...Kit.mapMake.sceneOf(map), things: { doors: [{ id: 'odd', x: 1, y: 1, side: strange, state: 'shut' }] } }, { id: 'gm', seesAll: true }), /has side/, id + ': a side the grid has not is refused');
  });
  assert.throws(() => Kit.viewerView.of({ board: { w: 2, h: 2, tiles: ['floor', 'floor', 'floor', 'floor'], tiling: 'triangles' }, things: {} }, { id: 'gm', seesAll: true }), /tiling/, 'a grid that is not a tiling is refused in words');
});

// ---- what lies over the ground: areas --------------------------------------------------------------------------------

/** Every grid the board can be drawn on. */
const EVERY_GRID = ['square', ...HEX_GRIDS];
/** The colours the painters read, as a palette gives them: any text will do, since a recording context takes it as it is. */
const PALETTE = Object.fromEntries(Object.keys(Kit.boardDraw.BOARD_TOKEN_DEFAULTS).map((token) => [token, 'colour' + token]));
/** A quarter of a cell: how far an area's corners are rounded (rule 1 of kit/BOARD.md). */
const QUARTER_CELL = 0.25;
/** The width of the line round an area, CSS pixels (rule 2 of kit/BOARD.md), at any zoom. */
const EDGE_PIXELS = 2;
/** Zooms an area is drawn at, CSS pixels a cell: the desk's fitted cell and a phone's. */
const DESK_ZOOM = 36;
const PHONE_ZOOM = 52;
/** The cells of an area: a block of this many columns and rows, from this corner. */
const BLOCK = { x: 2, y: 2, columns: 5, rows: 4 };

/** The cells of a block, as the cells a page hands in. */
const blockOf = ({ x, y, columns, rows } = BLOCK) => Array.from({ length: columns * rows }, (_unused, index) => ({ x: x + (index % columns), y: y + Math.floor(index / columns) }));

/** A recording context the size of the viewport the checks look through. */
const recordingContext = () => recordingContextOf(VIEWPORT);

/** A frame to paint the overlay layer of: a board on a grid, seen through a camera of this zoom, with these overlays and areas. */
const overlayFrame = (tilingId, { zoom, overlays = {}, areas = [], light = null }) => {
  const board = boardOn(tilingId, [], 12, 10);
  const camera = { ...boardCamera.fit(board, VIEWPORT), zoom };
  const grid = boardCamera.tilingOf(board);
  const overlay = boardPicture.overlayShapes(overlays, undefined, { board, light });
  return {
    camera, viewport: VIEWPORT, pixelRatio: 1, range: boardCamera.cellsInView(camera, VIEWPORT, board), board, tiling: grid, light, palette: PALETTE, fontFamily: 'sans-serif',
    auras: [], overlay, preview: {}, areas: [...boardPicture.areaRowsOfOverlays(overlay, { tiling: grid }), ...boardPicture.areaRows(areas, { tiling: grid })],
  };
};

/** What the overlay layer asked of the context for a frame. */
const paintedOverlays = (frame) => {
  const recorded = recordingContext();
  Kit.boardDraw.PAINTERS.overlays(recorded.context, frame);
  return recorded.calls;
};

/** The calls from the last path begun before an index up to it: the path a fill, a stroke or a clip was made of. */
const pathBefore = (calls, index) => {
  let start = index;
  while (start > 0 && calls[start].op !== 'beginPath') start--;
  return calls.slice(start, index);
};
const countOf = (calls, op) => calls.filter((call) => call.op === op).length;

test('reach is one soft area on every grid: one fill, one outline, a rounded corner at each turn of the outline, and nothing for any one cell', () => {
  EVERY_GRID.forEach((id) => {
    const cells = blockOf();
    const calls = paintedOverlays(overlayFrame(id, { zoom: DESK_ZOOM, overlays: { reach: { cells } } }));
    const corners = boardGeometry.outline(cells, boardCamera.tilingOf(boardOn(id)))[0].length;
    const afterClip = calls.slice(calls.findIndex((call) => call.op === 'clip') + 1);
    // Nothing is drawn a cell at a time: no dot, no square, no rim of one cell.
    ['arc', 'rect', 'fillRect', 'strokeRect', 'ellipse'].forEach((op) => assert.strictEqual(countOf(afterClip, op), 0, id + ': no ' + op + ' for a cell'));
    const fills = afterClip.filter((call) => call.op === 'fill');
    assert.strictEqual(fills.length, 1, id + ': one fill for the whole of the reach');
    // The fill is the one outline: a start, and a rounded corner at each of its corners.
    const fillPath = pathBefore(afterClip, afterClip.indexOf(fills[0]));
    assert.strictEqual(countOf(fillPath, 'moveTo'), 1, id + ': the fill starts one loop');
    assert.strictEqual(countOf(fillPath, 'arcTo'), corners, id + ': the fill rounds each of the outline\'s ' + corners + ' corners');
    fillPath.filter((call) => call.op === 'arcTo').forEach((call) => near(call.args[4], QUARTER_CELL, id + ': a corner is rounded by a quarter of a cell'));
    const outlines = afterClip.filter((call) => call.op === 'stroke' && Math.abs(call.lineWidth * DESK_ZOOM - EDGE_PIXELS) < TOLERANCE);
    assert.strictEqual(outlines.length, 1, id + ': one line round the reach, ' + EDGE_PIXELS + ' pixels wide');
  });
});

test('the line round an area is two CSS pixels wide at any zoom, so a phone and a desk look the same', () => {
  EVERY_GRID.forEach((id) => {
    [DESK_ZOOM, PHONE_ZOOM].forEach((zoom) => {
      const calls = paintedOverlays(overlayFrame(id, { zoom, overlays: { reach: { cells: blockOf() } } }));
      const widths = calls.filter((call) => call.op === 'stroke').map((call) => call.lineWidth * zoom);
      assert.ok(widths.some((width) => Math.abs(width - EDGE_PIXELS) < TOLERANCE), id + ' at ' + zoom + ': a line of ' + EDGE_PIXELS + ' pixels is stroked, not ' + JSON.stringify(widths));
    });
  });
});

test('an area handed a strength is that much fainter, fill and outline alike', () => {
  EVERY_GRID.forEach((id) => {
    const alphasOf = (strength) => {
      const calls = paintedOverlays(overlayFrame(id, { zoom: DESK_ZOOM, overlays: { reach: { cells: blockOf(), strength } } }));
      const fill = calls.find((call) => call.op === 'fill');
      const outline = calls.find((call) => call.op === 'stroke' && Math.abs(call.lineWidth * DESK_ZOOM - EDGE_PIXELS) < TOLERANCE);
      return { fill: fill.globalAlpha, outline: outline.globalAlpha };
    };
    const full = alphasOf(1), faint = alphasOf(0.4);
    assert.ok(full.fill > 0 && full.outline > 0, id + ': a reach at full strength is seen');
    near(faint.fill, full.fill * 0.4, id + ': the fill is 40 percent of the full one');
    near(faint.outline, full.outline * 0.4, id + ': the outline is 40 percent of the full one');
  });
});

test('an area is painted only over the cells the viewer has seen, whatever it is handed', () => {
  EVERY_GRID.forEach((id) => {
    const board = boardOn(id, [], 12, 10);
    // Every cell of the first two columns of the block is in the dark.
    const light = Array.from({ length: 12 * 10 }, (_unused, index) => (index % 12 < BLOCK.x + 2 ? 0 : 1));
    const frame = overlayFrame(id, { zoom: DESK_ZOOM, light, areas: [{ id: 'a', cells: blockOf(), kind: 'reach' }] });
    const calls = paintedOverlays(frame);
    const clipAt = calls.findIndex((call) => call.op === 'clip');
    assert.ok(clipAt > 0, id + ': the layer is clipped');
    assert.ok(clipAt < calls.findIndex((call) => call.op === 'fill'), id + ': before anything is filled');
    const clipPath = pathBefore(calls, clipAt);
    let seenCells = 0;
    for (let y = frame.range.y0; y < frame.range.y1; y++) for (let x = frame.range.x0; x < frame.range.x1; x++) if (boardPicture.isSeen(board, light, x, y)) seenCells++;
    // A run of squares is one rectangle a row; a hexagon is one start each.
    const inClip = id === 'square' ? clipPath.filter((call) => call.op === 'rect').reduce((total, call) => total + call.args[2], 0) : countOf(clipPath, 'moveTo');
    assert.strictEqual(inClip, seenCells, id + ': the clip holds the ' + seenCells + ' seen cells and no other');
  });
});

test('an area of a kind with no row of areaLooks is refused naming the rows, and a page\'s own row is taken beside the kit\'s', () => {
  const grid = boardCamera.tilingOf(boardOn('square'));
  assert.throws(() => boardPicture.areaRows([{ id: 'odd', cells: blockOf(), kind: 'gm' }], { tiling: grid }), /area "odd" is of kind "gm", which has no row of areaLooks; the rows are move, reach, harm/);
  assert.throws(() => boardPicture.areaRows([{ id: 'odd', cells: blockOf(), kind: 'reach', tier: 'sure' }], { tiling: grid }), /area "odd" has tier "sure"; the tiers are could, now, about/);
  // the accept arm: each of the kit's kinds, and a row of the page's own, are drawn
  const looks = boardPicture.tablesFor({ areaLooks: { calm: { colour: '--board-good' } } }).areaLooks;
  const rows = boardPicture.areaRows(['move', 'reach', 'harm', 'calm'].map((kind) => ({ id: kind, cells: blockOf(), kind })), { tiling: grid, looks });
  same(rows.map((row) => row.colour), ['--board-area-move', '--board-area-reach', '--board-area-harm', '--board-good'], 'each kind has its own colour');
  same(rows.map((row) => row.tier), ['now', 'now', 'now', 'now'], 'a tier left out is "now"');
  same(rows.map((row) => row.strength), [1, 1, 1, 1], 'a strength left out is 1');
});

// ---- bands, shapes, veils and the grid's strength --------------------------------------------------------------------

/** A set of cells as keys, to tell what a set holds. */
const keyOf = (cell) => cell.x + ',' + cell.y;
/** The cells of a block that a ring of one cell lies round: the block grown by one column and row each side, less the block. */
const ringAround = (cells) => {
  const held = new Set(cells.map(keyOf));
  const ring = new Map();
  cells.forEach((cell) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const near = { x: cell.x + dx, y: cell.y + dy };
      if (!held.has(keyOf(near))) ring.set(keyOf(near), near);
    }
  });
  return [...ring.values()];
};
/** The sides of closed loops as undirected pairs of corners, to tell whether two outlines draw the same side. */
const sidesOf = (loops) => loops.flatMap((loop) => loop.map((corner, index) => {
  const next = loop[(index + 1) % loop.length];
  return [corner.x.toFixed(4) + ',' + corner.y.toFixed(4), next.x.toFixed(4) + ',' + next.y.toFixed(4)].sort().join('>');
}));
/** Every path's calls up to the stroke or fill that made it: the lists of calls between a beginPath and the fill or stroke it ends in. */
const pathsOf = (calls) => {
  const paths = [];
  calls.forEach((call, index) => {
    if (call.op === 'fill' || call.op === 'stroke') paths.push({ op: call.op, call, path: pathBefore(calls, index) });
  });
  return paths;
};
/** The cells of the ring of cells round a block on a grid: the band round an area. */
const BAND_BLOCK = { x: 4, y: 4, columns: 3, rows: 2 };

test('a band is outlined as the two sets together and filled as the cells the inner set does not hold, so no side is drawn twice', () => {
  EVERY_GRID.forEach((id) => {
    const grid = boardCamera.tilingOf(boardOn(id));
    const inner = blockOf(BAND_BLOCK), own = ringAround(inner);
    const band = boardGeometry.bandOutlines(inner, own, grid);
    same(band.edge, boardGeometry.outline([...inner, ...own], grid), id + ': the line is the outline of both sets together');
    same(band.fill, boardGeometry.outline(own, grid), id + ': the fill is the outline of the ring alone');
    const innerSides = new Set(sidesOf(boardGeometry.outline(inner, grid)));
    assert.strictEqual(sidesOf(band.edge).filter((side) => innerSides.has(side)).length, 0, id + ': no side of the band\'s line lies on the inner area\'s line');
    // A band handed cells the inner set holds is filled only outside it: the inner cells are taken away.
    same(boardGeometry.bandOutlines(inner, [...own, ...inner], grid).fill, band.fill, id + ': cells the inner set holds are not filled twice');
  });
});

test('a band paints its fill outside the inner area and strokes only its own outer line, dashed when the tier is could', () => {
  EVERY_GRID.forEach((id) => {
    const grid = boardCamera.tilingOf(boardOn(id));
    const inner = blockOf(BAND_BLOCK);
    const areas = [{ id: 'near', cells: inner, kind: 'move' }, { id: 'far', cells: ringAround(inner), kind: 'move', tier: 'could', within: 'near' }];
    const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM }), areas: boardPicture.areaRows(areas, { tiling: grid }) };
    const rows = frame.areas;
    const paths = pathsOf(paintedOverlays(frame));
    const arcsOf = (path) => countOf(path, 'arcTo');
    const cornersOf = (loops) => loops.reduce((total, loop) => total + loop.length, 0);
    const fills = paths.filter((entry) => entry.op === 'fill');
    same(fills.map((entry) => arcsOf(entry.path)), rows.map((row) => cornersOf(row.fillLoops)), id + ': each fill follows its own fill outline, the band\'s being the ring alone');
    const edges = paths.filter((entry) => entry.op === 'stroke' && Math.abs(entry.call.lineWidth * DESK_ZOOM - EDGE_PIXELS) < TOLERANCE);
    same(edges.map((entry) => arcsOf(entry.path)), rows.map((row) => cornersOf(row.loops)), id + ': one line each, the band\'s round both');
    same(edges.map((entry) => entry.call.dash.length > 0), [false, true], id + ': only the band\'s line, a tier of could, is dashed');
  });
});

test('an area handed edge dashed dashes its line and nothing else', () => {
  EVERY_GRID.forEach((id) => {
    const grid = boardCamera.tilingOf(boardOn(id));
    const dashedStrokes = (edge) => {
      const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM }), areas: boardPicture.areaRows([{ id: 'a', cells: blockOf(), kind: 'reach', edge }], { tiling: grid }) };
      return paintedOverlays(frame).filter((call) => (call.op === 'stroke' || call.op === 'fill') && call.dash.length > 0).map((call) => call.op + ':' + (call.lineWidth * DESK_ZOOM).toFixed(1));
    };
    same(dashedStrokes('dashed'), ['stroke:' + EDGE_PIXELS.toFixed(1)], id + ': one dashed stroke, the ' + EDGE_PIXELS + ' pixel line');
    same(dashedStrokes('solid'), [], id + ': nothing dashed for a solid line');
  });
});

test('an area with a shape is the shape itself, soft filled and lined once: no cell, no cell union and no second rim', () => {
  const SHAPES = {
    circle: { shape: 'circle', origin: { x: 6, y: 5 }, length: 2.5 },
    cone: { shape: 'cone', origin: { x: 4, y: 5 }, length: 4, direction: 0.3 },
    line: { shape: 'line', origin: { x: 3, y: 4 }, length: 5, direction: 0.2, width: 1 },
    square: { shape: 'square', origin: { x: 6, y: 5 }, length: 3 },
  };
  EVERY_GRID.forEach((id) => {
    const grid = boardCamera.tilingOf(boardOn(id));
    Object.entries(SHAPES).forEach(([name, shape]) => {
      const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM }), areas: boardPicture.areaRows([{ id: name, cells: blockOf(), kind: 'harm', shape }], { tiling: grid }) };
      const afterClip = ((calls) => calls.slice(calls.findIndex((call) => call.op === 'clip') + 1))(paintedOverlays(frame));
      const fills = afterClip.filter((call) => call.op === 'fill');
      assert.strictEqual(fills.length, 1, id + ' ' + name + ': one fill');
      assert.strictEqual(countOf(afterClip, 'arcTo'), 0, id + ' ' + name + ': no rounded cell outline under a shape');
      ['fillRect', 'strokeRect'].forEach((op) => assert.strictEqual(countOf(afterClip, op), 0, id + ' ' + name + ': no ' + op));
      const lines = afterClip.filter((call) => call.op === 'stroke' && Math.abs(call.lineWidth * DESK_ZOOM - EDGE_PIXELS) < TOLERANCE);
      assert.strictEqual(lines.length, 1, id + ' ' + name + ': one ' + EDGE_PIXELS + ' pixel line');
    });
    const circle = boardPicture.areaRows([{ id: 'c', cells: blockOf(), kind: 'harm', shape: SHAPES.circle }], { tiling: grid })[0];
    same(circle.loops, [], id + ': a shape is not outlined from cells: its row holds none');
  });
});

test('the template a page hands in overlays is drawn as an area of the harm kind, in its true shape', () => {
  EVERY_GRID.forEach((id) => {
    const template = { shape: 'circle', origin: { x: 6, y: 5 }, length: 2, cells: blockOf() };
    const frame = overlayFrame(id, { zoom: DESK_ZOOM, overlays: { templates: [template] } });
    assert.strictEqual(frame.areas.length, 1, id + ': one area for one template');
    same([frame.areas[0].kind, frame.areas[0].shape.shape], ['harm', 'circle'], id + ': of the harm kind, in the template\'s shape');
    const calls = paintedOverlays(frame);
    assert.strictEqual(countOf(calls, 'fillRect'), 0, id + ': no square for any cell of it');
  });
});

/**
 * Every image a shade has been written as. The painter keeps its scratch canvas from one frame to the next, so the canvas is one
 * object for the whole run and writes here, whichever test made it.
 */
const writtenImages = [];
const SHADE_CANVAS = { width: 0, height: 0, getContext: () => ({ createImageData: (columns, rows) => ({ columns, rows, data: new Uint8ClampedArray(columns * rows * 4) }), putImageData: (image) => writtenImages.push(image) }) };
/** Runs a test with a document that has just enough canvas for the shade painter; hands it the images written during the run. */
const withShadeCanvas = (run) => {
  writtenImages.length = 0;
  const before = globalThis.document;
  globalThis.document = { createElement: () => SHADE_CANVAS };
  try {
    run({ images: writtenImages });
  } finally {
    globalThis.document = before;
  }
};

test('a veil darkens exactly its cells and leaves the rest alone, with no outline, on every grid', () => {
  EVERY_GRID.forEach((id) => {
    withShadeCanvas(({ images }) => {
      const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM }), palette: { ...PALETTE, '--board-veil': 'rgb(138, 124, 255)' }, fogChannels: [0, 0, 0], veils: [{ id: 'unseen', cells: blockOf() }] };
      const recorded = recordingContext();
      Kit.boardDraw.PAINTERS.veils(recorded.context, frame);
      assert.strictEqual(countOf(recorded.calls, 'drawImage'), 1, id + ': one image laid over the board');
      ['stroke', 'arc', 'arcTo', 'fillRect'].forEach((op) => assert.strictEqual(countOf(recorded.calls, op), 0, id + ': no ' + op));
      const alphas = [];
      const image = images[images.length - 1];
      for (let index = 3; index < image.data.length; index += 4) alphas.push(image.data[index]);
      const level = Math.round(Kit.boardDraw.VEIL.strength * 255);
      same([...new Set(alphas.filter((alpha) => alpha > 0))], [level], id + ': every darkened texel is at the veil\'s strength');
      assert.ok(alphas.some((alpha) => alpha === 0), id + ': ground outside the veil is left clear');
      if (id === 'square') assert.strictEqual(alphas.filter((alpha) => alpha > 0).length, blockOf().length, 'a darkened pixel for each cell of the veil, and no other');
    });
  });
});

test('a veil is drawn for a viewer who sees none of the ground: it is not cut to what is seen', () => {
  EVERY_GRID.forEach((id) => {
    withShadeCanvas(() => {
      const unseen = Array.from({ length: 12 * 10 }, () => 0);
      const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM, light: unseen }), palette: { ...PALETTE, '--board-veil': 'rgb(138, 124, 255)' }, fogChannels: [0, 0, 0], veils: [{ id: 'unseen', cells: blockOf() }] };
      const recorded = recordingContext();
      Kit.boardDraw.PAINTERS.veils(recorded.context, frame);
      assert.strictEqual(countOf(recorded.calls, 'drawImage'), 1, id + ': drawn');
      assert.strictEqual(countOf(recorded.calls, 'clip'), 0, id + ': and not clipped');
    });
  });
});

// ---- the fog's edge is a smooth outline, not a staircase of cells ---------------------------------------------------------------

/** Half a cell, as a share of it: the middle of a cell and half a texel are both written with it. */
const HALF_CELL = 0.5;
/** Texels along one cell's length in the soft-fog checks: the painter's own. */
const FOG_TEXELS = Kit.boardDraw.SHADE_LOOK.texelsPerCell;
/** The board the soft-fog checks light, in cells. */
const FOG_BOARD = { columns: 14, rows: 12 };
/** Darkness is a byte: 0 clear, 255 black. */
const BLACK = 255;
const HALF_DARK = BLACK / 2;
/**
 * The soft-fog checks' cases, in cells of the board. `edgeX` is where straight ground ends (cells before it are seen); `middleY` a row through the middle of a cell;
 * `rim` how far from a side of unseen ground a point is taken to read the rim (under half a texel, so it is the texel beside the side); `hole` the one unseen cell;
 * `corridorRow` a row of cells seen on its own; `room` the cells of a lit room; `dimLevel` the light of a room that is not bright.
 */
const FOG_CASES = {
  edgeX: 7,
  middleY: 6.5,
  rim: 0.07,
  hole: { x: 6, y: 6 },
  corridorRow: 6,
  room: { x0: 2, x1: 11, y0: 2, y1: 9 },
  dimLevel: 0.6,
  /** The diagonal's rows, as texel rows: well inside the board, either end of it left out. */
  diagonalRows: [4 * FOG_TEXELS, 9 * FOG_TEXELS],
  /** How far the half-dark outline of a diagonal edge may stray from a straight line, cells; and how far the unsoftened staircase must (the measure's negative control). */
  mostStray: 0.1,
  leastStaircaseStray: 0.3,
  /** The least a ramp from a tenth dark to nine tenths dark may take, cells: a ramp, not an edge. */
  leastRamp: 0.4,
  /** The darkest a point beside the dark may be read at, as the share of black the rim must reach: two thirds. */
  rimDarkness: 170,
  /** The darkness of the first texel against ground that is not drawn (at the least), and of ground a cell and a half in (at the most). */
  /** The darkest the middle of a cell seen on its own may be: two thirds lit. */
  loneMiddle: 85,
  atGroundEdge: 235,
  wellInside: 8,
};
/** The fog of a light map, as a texel grid on squares, softened or not: the two things the painter chooses between for the fog. */
const fogTexelsOf = (cellsSeen, { level = 1, softened = true } = {}) => {
  const { columns, rows } = FOG_BOARD;
  const board = boardOn('square', [], columns, rows);
  const light = Array.from({ length: columns * rows }, (_unused, index) => (cellsSeen(index % columns, Math.floor(index / columns)) ? level : 0));
  const texels = boardPicture.shadeTexels(boardPicture.fog(board, light), boardCamera.tilingOf(board), FOG_TEXELS, 1e6);
  return softened ? boardPicture.softShade(texels) : texels;
};
/** The darkness (0 to 255) at a board point of a texel grid. */
const darknessAt = (texels, point) => {
  const column = Math.floor(((point.x - texels.x0) / texels.width) * texels.columns), row = Math.floor(((point.y - texels.y0) / texels.height) * texels.rows);
  return texels.darkness[row * texels.columns + column];
};
/** Where, along a texel row, the darkness crosses a level, as a board x found between two texels; null when the row has no crossing. */
const darknessCrossesAtRow = (texels, row, level) => {
  for (let column = 1; column < texels.columns; column++) {
    const before = texels.darkness[row * texels.columns + column - 1], after = texels.darkness[row * texels.columns + column];
    if (before <= level && after > level) return texels.x0 + ((column - HALF_CELL + (level - before) / (after - before)) * texels.width) / texels.columns;
  }
  return null;
};
/** How far, in cells, the half-dark outline of a diagonal edge strays from the one straight line through its points: the largest gap over the rows measured. */
const strayFromLine = (texels, [firstRow, lastRow]) => {
  const points = [];
  for (let row = firstRow; row <= lastRow; row++) {
    const x = darknessCrossesAtRow(texels, row, HALF_DARK);
    if (x !== null) points.push({ x, y: texels.y0 + ((row + HALF_CELL) * texels.height) / texels.rows });
  }
  const count = points.length, meanX = points.reduce((sum, point) => sum + point.x, 0) / count, meanY = points.reduce((sum, point) => sum + point.y, 0) / count;
  const slope = points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / points.reduce((sum, point) => sum + (point.y - meanY) ** 2, 0);
  return { count, stray: Math.max(...points.map((point) => Math.abs(meanX + slope * (point.y - meanY) - point.x))) };
};
/** The darkness a short way (FOG_CASES.rim) outside each side of the cell `cell` (it is the unseen one), on the seen ground beside it. */
const besideCell = (texels, cell) => {
  const middle = { x: cell.x + HALF_CELL, y: cell.y + HALF_CELL }, reach = HALF_CELL + FOG_CASES.rim;
  return [[-reach, 0], [reach, 0], [0, -reach], [0, reach]].map(([across, down]) => darknessAt(texels, { x: middle.x + across, y: middle.y + down }));
};

test('the edge of seen ground on a diagonal is one smooth line, where a cell by cell edge is a staircase of squares', () => {
  const isSeen = (x, y) => x <= y + 1;
  const staircase = strayFromLine(fogTexelsOf(isSeen, { softened: false }), FOG_CASES.diagonalRows);
  const smooth = strayFromLine(fogTexelsOf(isSeen), FOG_CASES.diagonalRows);
  assert.ok(staircase.stray > FOG_CASES.leastStaircaseStray, 'the measure sees the staircase of unsoftened cells (negative control): ' + staircase.stray.toFixed(3) + ' cells off a straight line');
  assert.ok(smooth.count >= FOG_CASES.diagonalRows[1] - FOG_CASES.diagonalRows[0], 'the softened outline is found on every row measured');
  assert.ok(smooth.stray < FOG_CASES.mostStray, 'the softened outline strays ' + smooth.stray.toFixed(3) + ' cells from a straight line, under ' + FOG_CASES.mostStray);
});

test('seen ground fades to the dark at its edge, with no rim of light against ground that is not drawn, and is whole further in', () => {
  const { edgeX, middleY, wellInside } = FOG_CASES;
  const texels = fogTexelsOf((x) => x < edgeX);
  const justInside = darknessAt(texels, { x: edgeX - FOG_CASES.rim, y: middleY }), farInside = darknessAt(texels, { x: edgeX - 1.5, y: middleY });
  // The ground ends at the line x = edgeX. A point just inside it must be all but dark: a lit point would show a hard rim.
  assert.ok(justInside >= FOG_CASES.atGroundEdge, 'a point beside the edge is dark (' + justInside + ' of 255)');
  assert.ok(farInside <= wellInside, 'ground a cell and a half inside is clear (' + farInside + ')');
  const across = Array.from({ length: 24 }, (_unused, step) => darknessAt(texels, { x: edgeX - 1.4 + step / 10, y: middleY }));
  assert.ok(across.every((value, index) => index === 0 || value >= across[index - 1]), 'darker the whole way out, with no band of light between: ' + across.join(' '));
  const row = Math.floor(((middleY - texels.y0) / texels.height) * texels.rows);
  const nearlyClear = darknessCrossesAtRow(texels, row, 25), nearlyDark = darknessCrossesAtRow(texels, row, 230);
  assert.ok(nearlyDark - nearlyClear >= FOG_CASES.leastRamp, 'from a tenth dark to nine tenths dark takes at least ' + FOG_CASES.leastRamp + ' cells: a ramp, not an edge (' + (nearlyDark - nearlyClear).toFixed(2) + ')');
});

test('a cell not seen inside seen ground, and the far side of a corner, leave no rim of light on the ground beside them', () => {
  const { hole } = FOG_CASES;
  const beside = besideCell(fogTexelsOf((x, y) => !(x === hole.x && y === hole.y)), hole);
  assert.ok(beside.every((value) => value >= FOG_CASES.rimDarkness), 'a point near each side of a one cell hole is at least two thirds dark: ' + beside.join(' '));
  // An L: seen ground is the left columns and the top rows; the unseen cell is the corner of the L's inside.
  const corner = fogTexelsOf((x, y) => x < hole.x || y < hole.y);
  const [toTheLeft, , above] = besideCell(corner, hole);
  assert.ok(toTheLeft >= FOG_CASES.rimDarkness && above >= FOG_CASES.rimDarkness, 'and at the inner corner of an L shaped edge, on its two seen sides: ' + toTheLeft + ' ' + above);
});

test('ground that is not seen stays fully dark on the soft fog, in every texel of every cell the viewer cannot see', () => {
  const isSeen = (x, y) => (x - 6) ** 2 + (y - 5) ** 2 <= 9;
  const texels = fogTexelsOf(isSeen);
  const insideCell = [0.05, 0.5, 0.95];
  const lit = [];
  for (let y = 0; y < FOG_BOARD.rows; y++) for (let x = 0; x < FOG_BOARD.columns; x++) if (!isSeen(x, y)) for (const across of insideCell) for (const down of insideCell) if (darknessAt(texels, { x: x + across, y: y + down }) < BLACK) lit.push([x, y, across, down]);
  assert.deepStrictEqual(lit, [], 'every texel inside a cell that is not seen is fully dark');
});

test('a one cell wide gap in the dark stays a gap: a doorway does not close to a line of fog', () => {
  const { corridorRow } = FOG_CASES;
  const texels = fogTexelsOf((x, y) => y === corridorRow && x >= 1 && x < FOG_BOARD.columns - 1);
  const middle = darknessAt(texels, { x: FOG_BOARD.columns / 2 + HALF_CELL, y: corridorRow + HALF_CELL });
  assert.ok(middle <= HALF_DARK / 2, 'the middle of a corridor one cell wide is at least three quarters lit (darkness ' + middle + ')');
  assert.ok(darknessAt(texels, { x: FOG_BOARD.columns / 2 + HALF_CELL, y: corridorRow - 1 + HALF_CELL }) >= BLACK - 1, 'the cell beside it is dark');
});

test('a lone seen cell, on squares and on hexagons, is lit at its middle: the soft edge never closes a cell the viewer sees', () => {
  const lone = { x: 5, y: 2 };
  [ 'square', ...HEX_GRIDS ].forEach((id) => {
    const board = boardOn(id, [], FOG_BOARD.columns, FOG_BOARD.rows);
    const light = Array.from({ length: FOG_BOARD.columns * FOG_BOARD.rows }, (_unused, index) => (index % FOG_BOARD.columns === lone.x && Math.floor(index / FOG_BOARD.columns) === lone.y ? 1 : 0));
    const texels = boardPicture.softShade(boardPicture.shadeTexels(boardPicture.fog(board, light), boardCamera.tilingOf(board), FOG_TEXELS, 1e6));
    const middle = tilings.of(id).centre(lone);
    assert.ok(darknessAt(texels, middle) <= FOG_CASES.loneMiddle, id + ': the middle of a cell seen on its own is at least two thirds lit (darkness ' + darknessAt(texels, middle) + ')');
  });
});

test('a lone seen hexagon walled on every side: each wall reads clear and the cells beyond it stay dark', () => {
  const lone = { x: 5, y: 4 };
  HEX_GRIDS.forEach((id) => {
    const board = boardOn(id, Kit.edges.sidesFor(id).map((side) => ({ x: lone.x, y: lone.y, side, blocksSight: true, blocksMove: true })), FOG_BOARD.columns, FOG_BOARD.rows);
    const light = Array.from({ length: FOG_BOARD.columns * FOG_BOARD.rows }, (_unused, index) => (index % FOG_BOARD.columns === lone.x && Math.floor(index / FOG_BOARD.columns) === lone.y ? 1 : 0));
    const walls = boardPicture.walls(board, light);
    assert.strictEqual(walls.length, 6, id + ': six walls round the cell');
    const texels = boardPicture.softShade(boardPicture.shadeTexels(boardPicture.fog(board, light), boardCamera.tilingOf(board), FOG_TEXELS, 1e6), { walls });
    const middle = tilings.of(id).centre(lone);
    walls.forEach((wall) => {
      const onWall = { x: (wall.x0 + wall.x1) / 2, y: (wall.y0 + wall.y1) / 2 };
      const beyond = { x: onWall.x + (onWall.x - middle.x), y: onWall.y + (onWall.y - middle.y) };
      assert.ok(darknessAt(texels, onWall) <= HALF_DARK / 2, id + ': the middle of a wall round the cell is clear (darkness ' + darknessAt(texels, onWall) + ')');
      assert.strictEqual(darknessAt(texels, beyond), BLACK, id + ': the middle of the cell beyond it is fully dark');
    });
  });
});

test('the painter ends the fog behind the walls the viewer is shown: the same walls the walls layer draws', () => {
  const columns = 12, rows = 10, wallX = 6;
  const light = Array.from({ length: columns * rows }, (_unused, index) => (index % columns < wallX ? 1 : 0));
  /** The texels the fog image leaves lit (any alpha under black), for a board with or without a wall down the line x = wallX. */
  const litTexels = (isWalled) => {
    let lit = 0;
    withShadeCanvas(({ images }) => {
      const board = boardOn('square', isWalled ? Array.from({ length: rows }, (_unused, y) => ({ x: wallX - 1, y, side: 'east', blocksSight: true, blocksMove: true })) : [], columns, rows);
      const frame = { ...overlayFrame('square', { zoom: DESK_ZOOM, light }), board, fogChannels: [0, 0, 0] };
      Kit.boardDraw.PAINTERS.fog(recordingContext().context, frame);
      const image = images[images.length - 1];
      for (let index = 3; index < image.data.length; index += 4) if (image.data[index] < BLACK) lit++;
    });
    return lit;
  };
  const open = litTexels(false), walled = litTexels(true);
  assert.ok(walled > open, 'the fog lights more of the board when the edge of the seen ground is a wall the viewer sees (' + walled + ' lit texels against ' + open + ')');
});

test('the light levels of seen cells survive the softening: a dim room is as dim as it was inside, and a bright one is clear', () => {
  const { room, dimLevel } = FOG_CASES;
  const inRoom = (x, y) => x >= room.x0 && x <= room.x1 && y >= room.y0 && y <= room.y1;
  const middle = { x: (room.x0 + room.x1) / 2 + HALF_CELL, y: (room.y0 + room.y1) / 2 + HALF_CELL };
  assert.ok(Math.abs(darknessAt(fogTexelsOf(inRoom, { level: dimLevel }), middle) - Math.round(BLACK * (1 - dimLevel))) <= 3, 'deep inside a room lit to ' + dimLevel + ', darkness is what the cells gave it');
  assert.ok(darknessAt(fogTexelsOf(inRoom), middle) <= 3, 'deep inside a fully lit room it is clear');
});

test('the painter lays the fog as a soft image of several texels a cell on squares and on hexagons: the edge of seen ground is not one pixel a cell', () => {
  const boardColumns = 12, boardRows = 10, leastTexelsPerColumn = 3, leastStrengths = 8;
  EVERY_GRID.forEach((id) => {
    withShadeCanvas(({ images }) => {
      const light = Array.from({ length: boardColumns * boardRows }, (_unused, index) => (index % boardColumns < boardColumns / 2 ? 1 : 0));
      const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM, light }), fogChannels: [0, 0, 0] };
      const recorded = recordingContext();
      Kit.boardDraw.PAINTERS.fog(recorded.context, frame);
      assert.strictEqual(countOf(recorded.calls, 'drawImage'), 1, id + ': one image laid over the board');
      const image = images[images.length - 1];
      assert.ok(image.columns >= leastTexelsPerColumn * boardColumns, id + ': at least ' + leastTexelsPerColumn + ' texels for each of the board\'s columns (' + image.columns + ')');
      const alphas = [];
      for (let index = 3; index < image.data.length; index += 4) alphas.push(image.data[index]);
      assert.ok(new Set(alphas).size > leastStrengths, id + ': a ramp of many strengths, not a few steps (' + new Set(alphas).size + ')');
    });
  });
});

test('the grid is drawn at the strength the page asks for, kept between 0 and 1, and at 0.13 when it asks for none', () => {
  EVERY_GRID.forEach((id) => {
    const alphaOf = (gridStrength) => {
      const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM }), showGrid: true, gridMajorEvery: 0, gridStrength };
      const recorded = recordingContext();
      Kit.boardDraw.PAINTERS.grid(recorded.context, frame);
      const stroke = recorded.calls.find((call) => call.op === 'stroke');
      return stroke ? stroke.globalAlpha : 0;
    };
    near(alphaOf(undefined), 0.13, id + ': none asked for, the usual 0.13');
    near(alphaOf(0.42), 0.42, id + ': 0.42 asked for, 0.42');
    near(alphaOf(3), 1, id + ': more than 1 is kept at 1');
    near(alphaOf(-1), 0, id + ': less than 0 is kept at 0');
  });
});

// ---- a path, a target, a label and a ruler ---------------------------------------------------------------------------

/** The width of a path's ribbon, CSS pixels: a body, not an edge (rule 2 of kit/BOARD.md). */
const RIBBON_PIXELS = 4;
/** The cells of a walk along a row, from this cell: as many as it is asked. */
const walkOf = (cells, from = { x: 2, y: 5 }) => Array.from({ length: cells }, (_unused, index) => ({ x: from.x + index, y: from.y }));
/** A path longer than this many cells carries chevrons (Kit.boardDraw.PATH.chevronsOverCells): a short one is plain enough. */
const LONG_PATH_CELLS = 9;
const PATH_WORDS = '15 ft, 15 left';

/** The calls the effects layer (rulers, pings, the path's label) made for a frame. */
const paintedEffects = (frame) => {
  const recorded = recordingContext();
  Kit.boardDraw.PAINTERS.effects(recorded.context, { pings: [], rulers: [], pieceEffects: [], cursors: [], time: 0, isStill: false, targetAges: new Map(), ...frame });
  return recorded.calls;
};
const withPath = (id, path, extra = {}) => ({ ...overlayFrame(id, { zoom: DESK_ZOOM, overlays: { path } }), targetAges: new Map(), ...extra });

test('a path is one 4 pixel ribbon with round joins, one ring at its end and no mark in any cell, on every grid', () => {
  EVERY_GRID.forEach((id) => {
    const calls = paintedOverlays(withPath(id, { cells: walkOf(6), label: PATH_WORDS })).slice();
    const afterClip = calls.slice(calls.findIndex((call) => call.op === 'clip') + 1);
    const ribbons = afterClip.filter((call) => call.op === 'stroke' && Math.abs(call.lineWidth * DESK_ZOOM - RIBBON_PIXELS) < TOLERANCE);
    assert.strictEqual(ribbons.length, 1, id + ': one ribbon, ' + RIBBON_PIXELS + ' pixels wide');
    same([ribbons[0].lineJoin, ribbons[0].lineCap], ['round', 'round'], id + ': round joins and ends');
    assert.strictEqual(countOf(afterClip, 'arc'), 1, id + ': one arc in all, the ring at the end, and no dot in any cell');
    const rings = afterClip.filter((call) => call.op === 'stroke' && Math.abs(call.lineWidth * DESK_ZOOM - EDGE_PIXELS) < TOLERANCE);
    assert.strictEqual(rings.length, 1, id + ': the ring is a ' + EDGE_PIXELS + ' pixel line');
    assert.strictEqual(countOf(afterClip, 'fillText') + countOf(afterClip, 'strokeText'), 0, id + ': no number or word on the floor');
  });
});

test('a path carries one label, the page\'s words, and none when the page gives none', () => {
  EVERY_GRID.forEach((id) => {
    const words = (path) => paintedEffects(withPath(id, path)).filter((call) => call.op === 'fillText').map((call) => call.args[0]);
    same(words({ cells: walkOf(6), label: PATH_WORDS }), [PATH_WORDS], id + ': one label, as handed');
    same(words({ cells: walkOf(6) }), [], id + ': no words of the kit\'s own');
    same(words({ cells: walkOf(6), labels: [{ x: 3, y: 5, text: '5 ft' }, { x: 4, y: 5, text: '10 ft' }] }), [], id + ': a step\'s own number is not drawn');
  });
});

test('the part of a path past what can be afforded is red from the step where the budget runs out', () => {
  EVERY_GRID.forEach((id) => {
    const cells = walkOf(8).map((cell, index) => (index >= 5 ? { ...cell, isOverBudget: true } : cell));
    const calls = paintedOverlays(withPath(id, { cells }));
    const ribbons = calls.filter((call) => call.op === 'stroke' && Math.abs(call.lineWidth * DESK_ZOOM - RIBBON_PIXELS) < TOLERANCE);
    same(ribbons.map((call) => call.strokeStyle), [PALETTE['--board-accent'], PALETTE['--board-danger']], id + ': the ribbon in the accent, then in danger');
    assert.strictEqual(ribbons[1].dash.length, 0, id + ': red is a solid line: what cannot be walked is not a preview');
  });
});

test('chevrons ride a long path and a short one has none', () => {
  EVERY_GRID.forEach((id) => {
    const chevrons = (length) => paintedOverlays(withPath(id, { cells: walkOf(length, { x: 0, y: 5 }) })).filter((call) => call.op === 'fill').length;
    assert.strictEqual(chevrons(LONG_PATH_CELLS - 4), 0, id + ': none on a short walk');
    assert.ok(chevrons(LONG_PATH_CELLS + 3) > 0, id + ': some on a long one');
  });
});

/** The reticle's four ticks: short lines out from the ring along the compass. */
const TICKS = 4;
test('a target is one still reticle: a 2 pixel ring and four ticks, no tint of the cell and no corner brackets', () => {
  EVERY_GRID.forEach((id) => {
    const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM, overlays: { targets: [{ x: 6, y: 5, kind: 'danger' }] } }), targetAges: new Map() };
    const calls = paintedOverlays(frame);
    const afterClip = calls.slice(calls.findIndex((call) => call.op === 'clip') + 1);
    ['fill', 'fillRect', 'rect'].forEach((op) => assert.strictEqual(countOf(afterClip, op), 0, id + ': no ' + op + ': the floor is not tinted'));
    assert.strictEqual(countOf(afterClip, 'arc'), 1, id + ': one ring');
    const strokes = afterClip.filter((call) => call.op === 'stroke');
    assert.ok(strokes.every((call) => Math.abs(call.lineWidth * DESK_ZOOM - EDGE_PIXELS) < TOLERANCE), id + ': every line is ' + EDGE_PIXELS + ' pixels');
    assert.strictEqual(countOf(afterClip, 'lineTo'), TICKS, id + ': four ticks, and no bracket (a bracket is two lines at a corner)');
  });
});

test('a target and a path are solid lines even after a dashed area has been drawn: the dash of one painter does not leak into the next', () => {
  EVERY_GRID.forEach((id) => {
    const dashed = [{ id: 'maybe', cells: blockOf({ x: 7, y: 2, columns: 3, rows: 3 }), kind: 'move', tier: 'could' }];
    const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM, areas: dashed, overlays: { targets: [{ x: 6, y: 5, kind: 'danger' }], path: { cells: walkOf(5) } } }), targetAges: new Map() };
    const calls = paintedOverlays(frame);
    assert.ok(calls.some((call) => call.op === 'stroke' && call.dash.length > 0), id + ': control: the area is dashed');
    const reticle = calls.findIndex((call) => call.op === 'arc');
    const lines = calls.slice(reticle).filter((call) => call.op === 'stroke');
    assert.ok(lines.length > 0 && lines.every((call) => call.dash.length === 0), id + ': the reticle and the path are solid');
    const ribbons = calls.filter((call) => call.op === 'stroke' && Math.abs(call.lineWidth * DESK_ZOOM - RIBBON_PIXELS) < TOLERANCE);
    assert.ok(ribbons.length > 0 && ribbons.every((call) => call.dash.length === 0), id + ': the ribbon is solid');
  });
});

test('a target scales in from 1.15 to 1 over 150 ms the first time it is shown, holds still after, and does not move under reduced motion', () => {
  EVERY_GRID.forEach((id) => {
    const radiusAt = (age, isStill) => {
      const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM, overlays: { targets: [{ x: 6, y: 5, kind: 'danger' }] } }), isStill, targetAges: new Map([['6,5', age]]) };
      return paintedOverlays(frame).find((call) => call.op === 'arc').args[2];
    };
    const held = radiusAt(10000, false);
    near(radiusAt(0, false) / held, 1.15, id + ': 1.15 as it appears');
    assert.ok(radiusAt(75, false) < radiusAt(0, false) && radiusAt(75, false) > held, id + ': between, half way');
    near(radiusAt(150, false), held, id + ': settled at 150 ms');
    near(radiusAt(0, true), held, id + ': no motion under reduced motion');
  });
});

test('every label on the canvases is one style: a dark pill, pale text from 12 pixels, a 1 pixel edge in the hue of what it labels', () => {
  assert.ok(Kit.boardDraw.EFFECT.labelFont >= 12 && Kit.boardDraw.REGION.chipFont >= 12, 'text is 12 pixels or more everywhere');
  EVERY_GRID.forEach((id) => {
    const ruler = { points: [{ x: 2.5, y: 5.5 }, { x: 6.5, y: 5.5 }], colour: '--board-good' };
    const calls = paintedEffects({ ...overlayFrame(id, { zoom: DESK_ZOOM }), scale: undefined, rulers: [ruler], viewport: VIEWPORT });
    const plates = calls.filter((call) => call.op === 'fill' && call.fillStyle !== PALETTE['--board-good']);
    assert.ok(plates.length > 0 && plates.every((call) => call.fillStyle === PALETTE['--board-label']), id + ': a ruler\'s distance is on the dark pill, and nothing else is filled');
    const edges = calls.filter((call) => call.op === 'stroke' && call.lineWidth === 1);
    assert.ok(edges.some((call) => call.strokeStyle === PALETTE['--board-good']), id + ': the pill\'s 1 pixel edge is the ruler\'s hue');
  });
});

test('a ruler is a solid line with a tick at each whole cell it measures between its ends', () => {
  EVERY_GRID.forEach((id) => {
    const ruler = { points: [{ x: 1.5, y: 5.5 }, { x: 8.5, y: 5.5 }] };
    const frame = { ...overlayFrame(id, { zoom: DESK_ZOOM }), rulers: [ruler], viewport: VIEWPORT };
    const calls = paintedEffects(frame);
    assert.strictEqual(calls.filter((call) => call.op === 'stroke' && call.dash.length > 0).length, 0, id + ': nothing dashed: a ruler is real');
    const cells = boardGeometry.rulerDistance(ruler.points, undefined, boardCamera.tilingOf(frame.board)).cells;
    const ticks = Math.ceil(cells) - 1;
    assert.ok(ticks >= 3, id + ': the ruler is long enough to tell ticks from no ticks (' + ticks + ')');
    // Its line is one lineTo, and each tick is a moveTo and a lineTo.
    assert.strictEqual(countOf(calls, 'lineTo') - 2 * 1, ticks + 0, id + ': one tick at each whole cell between the ends (its line is drawn twice, edge and body)');
  });
});

test('a piece in the ghost state is a ghost: faint, with no name, no press and nothing for a screen reader; and the targeted halo is gone', () => {
  assert.ok(boardPicture.PIECE_STATES.ghost && boardPicture.PIECE_STATES.ghost.vars['--piece-opacity'] === '0.4', 'the ghost is drawn at 40 percent');
  assert.strictEqual(boardPicture.PIECE_STATES.targeted, undefined, 'the reticle replaces the targeted halo');
  const rows = boardPicture.pieceRows([{ id: 'a', x: 2, y: 2, name: 'Wren', states: ['ghost'] }, { id: 'b', x: 4, y: 2, name: 'Bram', states: [] }]);
  same(rows.map((row) => [row.id, row.isGhost, row.label]), [['b', false, 'Bram'], ['a', true, '']], 'only the piece in the ghost state is one, it has no spoken label, and it comes after the others');
  assert.strictEqual(rows.find((row) => row.id === 'b').nameBox, null, 'control: no names are placed when none are asked for');
});

// ---- doors -----------------------------------------------------------------------------------------------------------

/** The calls the wall layer made for a board with one shut door, on a grid. */
const paintedDoor = (tilingId) => {
  const side = Kit.edges.sidesFor(tilingId)[1];
  const board = boardOn(tilingId, [{ x: 4, y: 4, side, isDoor: true, blocksSight: true, blocksMove: true }]);
  const camera = { ...boardCamera.fit(board, VIEWPORT), zoom: DESK_ZOOM };
  const frame = { camera, viewport: VIEWPORT, pixelRatio: 1, range: boardCamera.cellsInView(camera, VIEWPORT, board), board, tiling: boardCamera.tilingOf(board), light: null, palette: PALETTE, fontFamily: 'sans-serif' };
  const recorded = recordingContext();
  Kit.boardDraw.PAINTERS.walls(recorded.context, frame);
  return recorded.calls;
};

test('a door is a gap in the wall with a leaf in it: square-ended posts either side, and two iron bands across the leaf', () => {
  EVERY_GRID.forEach((id) => {
    const calls = paintedDoor(id);
    const strokes = calls.filter((call) => call.op === 'stroke');
    const postStrokes = strokes.filter((call) => call.lineCap === 'butt' && Math.abs(call.lineWidth - Kit.boardDraw.EDGE.footWidth) < TOLERANCE);
    assert.ok(postStrokes.length >= 1, id + ': the posts are cut square, so the opening has clean sides');
    const bands = strokes.filter((call) => Math.abs(call.lineWidth - Kit.boardDraw.EDGE.doorBandWidth) < TOLERANCE);
    assert.strictEqual(bands.length, 1, id + ': the bands are one stroke');
    // A band is a move and a line across the leaf: two of them for one door.
    const afterLeaf = calls.slice(calls.indexOf(strokes.find((call) => Math.abs(call.lineWidth - Kit.boardDraw.EDGE.doorWidth) < TOLERANCE)));
    assert.strictEqual(countOf(afterLeaf.slice(0, afterLeaf.indexOf(bands[0]) + 1).filter((call) => call.op === 'lineTo'), 'lineTo'), 2, id + ': two bands across the leaf');
  });
});

/** A canvas of the pan checks, device pixels, and a shift small enough to leave most of it in place. */
const PAN_CANVAS = { width: 100, height: 80 };
const strips = (shift) => Kit.boardDraw.exposedStrips(PAN_CANVAS.width, PAN_CANVAS.height, shift);
/** CSS pixels a cell is drawn across when the view is smaller than the board, so a grown strip is not cut by the board's edge. */
const PAN_ZOOM = 60;
const areaOf = (list) => list.reduce((total, strip) => total + strip.width * strip.height, 0);

test('a pan uncovers an L of strips and no more: a shift right and up exposes the left edge and the bottom', () => {
  same(strips({ dx: 3, dy: -2 }), [{ x: 0, y: 78, width: 100, height: 2 }, { x: 0, y: 0, width: 3, height: 78 }], 'a row along the bottom, a column down the left above it');
  same(strips({ dx: -3, dy: 2 }), [{ x: 0, y: 0, width: 100, height: 2 }, { x: 97, y: 2, width: 3, height: 78 }], 'the other corner');
  same(strips({ dx: 0, dy: 4 }), [{ x: 0, y: 0, width: 100, height: 4 }], 'one direction only is one strip');
  same(strips({ dx: 0, dy: 0 }), [], 'no shift uncovers nothing');
});

test('the strips and the part kept cover the canvas exactly once: no pixel is left unpainted, none painted twice', () => {
  [{ dx: 7, dy: 5 }, { dx: -13, dy: 9 }, { dx: 21, dy: -30 }, { dx: -1, dy: -1 }].forEach((shift) => {
    const kept = (PAN_CANVAS.width - Math.abs(shift.dx)) * (PAN_CANVAS.height - Math.abs(shift.dy));
    same(areaOf(strips(shift)) + kept, PAN_CANVAS.width * PAN_CANVAS.height, JSON.stringify(shift));
  });
});

test('a shift past the canvas keeps nothing, so it is painted whole', () => {
  same(strips({ dx: 100, dy: 0 }), [{ x: 0, y: 0, width: 100, height: 80 }], 'a whole width');
  same(strips({ dx: 0, dy: -90 }), [{ x: 0, y: 0, width: 100, height: 80 }], 'more than the height');
});

test('the cells that touch the whole viewport are the cells in view, on every grid, and a grown rectangle holds more', () => {
  EVERY_GRID.forEach((id) => {
    const board = boardOn(id, [], FAR_COLUMNS, FAR_ROWS);
    const camera = { x: FAR_COLUMNS / 2, y: FAR_ROWS / 2, zoom: PAN_ZOOM };
    const whole = { x: 0, y: 0, width: VIEWPORT.width, height: VIEWPORT.height };
    same(boardCamera.cellsInRectangle(camera, VIEWPORT, board, whole), boardCamera.cellsInView(camera, VIEWPORT, board), id + ': the whole viewport');
    const strip = { x: 0, y: 0, width: 10, height: VIEWPORT.height };
    const bare = boardCamera.cellsInRectangle(camera, VIEWPORT, board, strip);
    const grown = boardCamera.cellsInRectangle(camera, VIEWPORT, board, strip, 1);
    const cellsIn = (range) => (range.x1 - range.x0 + 1) * (range.y1 - range.y0 + 1);
    assert.ok(cellsIn(grown) > cellsIn(bare), id + ': growing by a cell takes in cells beyond the strip');
    assert.ok(bare.x1 - bare.x0 < boardCamera.cellsInView(camera, VIEWPORT, board).x1 - boardCamera.cellsInView(camera, VIEWPORT, board).x0, id + ': a strip touches fewer columns than the view');
  });
});

test('the vignette is painted by default and not at all where the page turns it off, and an effects canvas with none is still fixed to the screen', () => {
  const FULL_BOX_FILLS = 1;
  const frameOf = (extra = {}) => ({ ...overlayFrame('square', { zoom: DESK_ZOOM }), ...extra });
  assert.strictEqual(countOf(paintedEffects(frameOf()), 'fillRect'), FULL_BOX_FILLS, 'a board that says nothing paints the vignette: one fill over the whole box');
  assert.strictEqual(countOf(paintedEffects(frameOf({ hasVignette: true })), 'fillRect'), FULL_BOX_FILLS, 'asked for, it paints');
  assert.strictEqual(countOf(paintedEffects(frameOf({ hasVignette: false })), 'fillRect'), 0, 'turned off, it paints nothing');
  assert.strictEqual(Kit.boardDraw.isFixedToScreen({ hasVignette: false }, ['effects']), true, 'with no vignette and nothing else, the canvas is empty and the same under a pan');
});

test('the effects canvas is the same picture under a pan only when it holds the vignette alone', () => {
  const layers = ['effects'];
  assert.strictEqual(Kit.boardDraw.isFixedToScreen({}, layers), true, 'nothing placed by the camera');
  assert.strictEqual(Kit.boardDraw.isFixedToScreen({ pings: [{ x: 1, y: 1 }] }, layers), false, 'a ping is on a cell');
  assert.strictEqual(Kit.boardDraw.isFixedToScreen({ cursors: [{ cell: { x: 0, y: 0 } }] }, layers), false, 'a cursor is on a cell');
  assert.strictEqual(Kit.boardDraw.isFixedToScreen({ preview: { drag: {} } }, layers), false, 'a drag preview follows the camera');
  assert.strictEqual(Kit.boardDraw.isFixedToScreen({ regions: [{ id: 'a', label: 'Hall' }] }, layers), false, 'a region chip is on its region');
  assert.strictEqual(Kit.boardDraw.isFixedToScreen({ regions: [{ id: 'a' }] }, layers), true, 'a region with no chip draws nothing here');
});

/** What each way of attending to a piece does to its plate and its ring (Kit.boardPicture.revealOf). */
const reveal = (attention) => boardPicture.revealOf(attention);
const ATTENTIONS = ['isHovered', 'isTapped', 'isChosen', 'isActing', 'isTargeted'];

test('a name shows on any intent, with the default, and on none at rest; a held key shows every name and no health', () => {
  same(reveal({ share: 1 }), { name: false, attended: false, lost: false, kept: false }, 'at rest, full health: nothing');
  ATTENTIONS.forEach((kind) => {
    const shown = reveal({ [kind]: true, share: 1 });
    assert.ok(shown.name && shown.attended && shown.kept && !shown.lost, kind + ': the name and the kept part of the ring, no lost part at full health');
  });
  same(reveal({ isKeyHeld: true, share: 1 }), { name: true, attended: false, lost: false, kept: false }, 'the key: the name only');
});

test('health is drawn from what the page handed: below full it darkens the lost part at rest, and a piece with no bar shows none in any state', () => {
  same(reveal({ share: 0.4 }), { name: false, attended: false, lost: true, kept: false }, 'wounded at rest');
  same(reveal({ share: 0 }), { name: false, attended: false, lost: true, kept: false }, 'down at rest');
  ATTENTIONS.forEach((kind) => {
    const shown = reveal({ [kind]: true, share: null });
    assert.ok(!shown.lost && !shown.kept, kind + ': no bar, no health mark');
  });
  same(reveal({ isHovered: true, isKeyHeld: true, isActing: true }), { name: true, attended: true, lost: false, kept: false }, 'all of them at once, still no bar');
});

test("namesShow: 'always' shows every name, 'never' none, and a value that is neither is the default", () => {
  same(reveal({ mode: 'always', share: 1 }).name, true, 'always, at rest');
  ATTENTIONS.concat('isKeyHeld').forEach((kind) => same(reveal({ mode: 'never', [kind]: true, share: 1 }).name, false, 'never, ' + kind));
  same(reveal({ mode: 'never', isHovered: true, share: 0.5 }).kept, true, 'never hides names and not health');
  same(reveal({ mode: 'nonsense', isHovered: true }).name, true, 'unknown: the default, hover');
  same(reveal({ mode: 'nonsense' }).name, false, 'unknown at rest: hidden');
  same([boardPicture.DEFAULT_NAMES_SHOW, boardPicture.NAMES_SHOW], ['hover', ['always', 'hover', 'never']], 'the values and the default');
});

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
console.log('test-board-tiling: ' + (tests.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
