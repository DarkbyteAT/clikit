#!/usr/bin/env node
/**
 * Tests that the map maker, the viewer view and the board fit together with no code between them: a map made
 * with Kit.mapMake goes into Kit.viewerView.of as it is, and the view that comes out goes back onto the board's
 * ground through Kit.mapMake.mapOfView and boardOf. Each model has its own tests; this file is about the joins.
 *
 * Run: node tools/test-map-view.js
 *
 * The kit is loaded as a selection (the files named and what they declare they need), so a missing @needs fails here.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');

const Kit = load(['map-make', 'viewer-view', 'board-picture']);
const { mapMake, viewerView, boardPicture } = Kit;

/** The test map: a strip this many cells wide and high. The viewer sees its left part only. */
const WIDTH = 6;
const HEIGHT = 3;
/** Columns 0 to this one are seen by the viewer; the rest are not. */
const LAST_SEEN_COLUMN = 2;
/** A cell on the seen side and one on the unseen side, each with a thin wall on its east side. */
const NEAR = { x: 0, y: 0 };
const FAR = { x: 4, y: 0 };
/** Where the locked door fills a cell on the seen side. */
const DOOR_CELL = { x: 2, y: 1 };
const KEY = 'iron key';
/** Light ranges of the test lamps, in cells. */
const LAMP = { bright: 2, dim: 4 };
/** The board's ground runs list each cell as two numbers, its column then its row. */
const NUMBERS_A_CELL = 2;

const tests = [];
const test = (name, body) => tests.push({ name, body });
const same = (actual, expected, what) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), what);

/** 1 for each cell in the seen columns, 0 for the rest: what a sight rule would hand the viewer view. */
const seenMask = () => Array.from({ length: WIDTH * HEIGHT }, (_unused, index) => (index % WIDTH <= LAST_SEEN_COLUMN ? 1 : 0));

/** A made map with one of everything a map holds, on both the seen and the unseen side. */
const madeMap = () => {
  const bottomRow = Array.from({ length: WIDTH }, (_unused, x) => ({ x, y: HEIGHT - 1 }));
  const steps = [
    (map) => mapMake.wallSet(map, { ...NEAR, side: 'east' }, 'wall'),
    (map) => mapMake.wallSet(map, { ...FAR, side: 'east' }, 'wall'),
    (map) => mapMake.doorAdded(map, { id: 'vault', ...DOOR_CELL, side: null, state: 'locked', key: KEY }),
    (map) => mapMake.lightAdded(map, { id: 'near-lamp', x: 1, y: 1, ...LAMP }),
    (map) => mapMake.lightAdded(map, { id: 'far-lamp', x: 5, y: 1, ...LAMP }),
    (map) => mapMake.regionSet(map, { id: 'ditch', label: 'The ditch', cells: bottomRow }),
  ];
  return steps.reduce((map, step) => step(map), mapMake.blank(WIDTH, HEIGHT, 'floor'));
};

const PLAYER = { id: 'ann', owns: ['ann'], sees: seenMask() };
const REFEREE = { id: 'referee', seesAll: true };

test('a made map goes into the viewer view as it is, and the view holds only the seen side', () => {
  const view = viewerView.of(mapMake.sceneOf(madeMap()), PLAYER);
  same(view.things.walls, [{ ...NEAR, side: 'east', kind: 'wall' }], 'the wall beside a seen cell is sent, the far one is not');
  same(view.things.doors.map((door) => [door.id, door.state]), [['vault', 'shut']], 'the locked door is sent as it looks to someone who does not own it');
  same(view.things.lights.map((lamp) => lamp.id), ['near-lamp'], 'only the lamp on a seen cell is sent');
  same(view.things.regions.map((region) => [region.id, region.cells.length]), [['ditch', LAST_SEEN_COLUMN + 1]], 'the region is sent cut to the cells the viewer sees');
  same(view.board.tiles.filter((tile) => tile !== null).length, (LAST_SEEN_COLUMN + 1) * HEIGHT, 'tiles are sent for the seen cells only');
  // Control: the referee is sent both walls, both lamps, the whole region and the door as it is.
  const whole = viewerView.of(mapMake.sceneOf(madeMap()), REFEREE);
  same([whole.things.walls.length, whole.things.lights.length, whole.things.regions[0].cells.length, whole.things.doors[0].state], [2, 2, WIDTH, 'locked'], 'the referee is sent everything');
});

test('a change to the made map on the unseen side changes no byte the viewer is sent', () => {
  const before = viewerView.bytes(viewerView.of(mapMake.sceneOf(madeMap()), PLAYER));
  const farChanged = [
    (map) => mapMake.wallSet(map, { ...FAR, side: 'south' }, 'wall'),
    (map) => mapMake.lightSwitched(map, 'far-lamp', false),
    (map) => mapMake.painted(map, [{ x: 5, y: 0 }], 'water'),
  ].reduce((map, step) => step(map), madeMap());
  const after = viewerView.bytes(viewerView.of(mapMake.sceneOf(farChanged), PLAYER));
  assert.ok(Buffer.from(before).equals(Buffer.from(after)), 'equal bytes');
  // Control: the same kind of change on the seen side does reach the viewer.
  const nearChanged = mapMake.painted(madeMap(), [{ x: 1, y: 0 }], 'water');
  const nearBytes = viewerView.bytes(viewerView.of(mapMake.sceneOf(nearChanged), PLAYER));
  assert.ok(!Buffer.from(before).equals(Buffer.from(nearBytes)), 'a change on the seen side changes the bytes');
});

test('a view goes back onto the board: known cells have ground, unknown cells have none, and the board draws it', () => {
  const view = viewerView.of(mapMake.sceneOf(madeMap()), PLAYER);
  const board = mapMake.boardOf(mapMake.mapOfView(view));
  same([board.w, board.h], [WIDTH, HEIGHT], 'the board keeps the map\'s size');
  assert.strictEqual(board.get(NEAR.x, NEAR.y).id, 'floor', 'a seen cell has its ground');
  assert.strictEqual(board.get(FAR.x, FAR.y), null, 'a cell the viewer knows nothing of has none');
  assert.strictEqual(board.get(DOOR_CELL.x, DOOR_CELL.y).blocksMove, true, 'the door the viewer was sent as shut stops a step on the viewer\'s board');
  assert.ok(board.edges.rows.some((row) => row.blocksMove), 'the wall the viewer was sent is an edge of the viewer\'s board');
  // The board's own picture code reads this ground without a wrapper: it lists ground for seen cells only.
  const range = { x0: 0, y0: 0, x1: WIDTH, y1: HEIGHT };
  const runs = boardPicture.ground(board, view.board.seen, range);
  // A run lists its cells flat: x, y, x, y, and so on.
  const drawn = runs.reduce((count, run) => count + run.cells.length / NUMBERS_A_CELL, 0);
  assert.strictEqual(drawn, (LAST_SEEN_COLUMN + 1) * HEIGHT, 'the board lists ground for every seen cell and no other');
  assert.ok(boardPicture.walls(board, view.board.seen, range).length > 0, 'and the walls the viewer knows');
  // Control: the referee's view gives ground everywhere.
  const wholeBoard = mapMake.boardOf(mapMake.mapOfView(viewerView.of(mapMake.sceneOf(madeMap()), REFEREE)));
  assert.strictEqual(wholeBoard.get(FAR.x, FAR.y).id, 'floor', 'the referee\'s board has the far cell');
});

test('a map on hexagons goes through the viewer view and onto the board with its walls on the hexagons\' sides', () => {
  ['hex-pointy', 'hex-flat'].forEach((tilingId) => {
    const side = Kit.edges.sidesFor(tilingId)[1];
    const made = mapMake.wallSet(mapMake.blank({ w: WIDTH, h: HEIGHT, tiling: tilingId, tile: 'floor' }), { x: 1, y: 1, side }, 'wall');
    const view = viewerView.of(mapMake.sceneOf(made), REFEREE);
    assert.strictEqual(view.board.tiling, tilingId, tilingId + ': the view says which grid the board lies on');
    const board = mapMake.boardOf(mapMake.mapOfView(view));
    assert.strictEqual(board.tiling, tilingId, tilingId + ': and the board read back lies on it');
    const light = view.board.seen;
    const segments = boardPicture.walls(board, light);
    assert.strictEqual(segments.length, 1, tilingId + ': the wall is drawn once');
    const isSlanted = segments[0].x0 !== segments[0].x1 && segments[0].y0 !== segments[0].y1;
    // Pointy hexagons have two upright sides (east, west) and flat ones two level sides (north, south); the other four slant.
    const unslantedSides = tilingId === 'hex-pointy' ? ['east', 'west'] : ['north', 'south'];
    assert.strictEqual(isSlanted, !unslantedSides.includes(side), tilingId + ': side ' + side + ' is drawn ' + (isSlanted ? 'slanted' : 'upright or level'));
  });
});

test('a game\'s own door state is sent as its own row says, through the same join', () => {
  const maker = mapMake.configured({ doors: { states: { ajar: { label: 'Ajar', blocksMove: false, blocksSight: false } } } });
  const ownDoors = maker.doors;
  const withAjar = maker.doorAdded(maker.blank(WIDTH, HEIGHT, 'floor'), { id: 'gate', ...DOOR_CELL, side: null, state: 'ajar' });
  const rules = { doors: viewerView.doorsRule(ownDoors) };
  same(viewerView.of(maker.sceneOf(withAjar), PLAYER, { rules }).things.doors.map((door) => door.state), ['ajar'], 'a state that looks like itself is sent as itself');
  // Control: with the kit's own doors row, a state the kit does not have is refused, never sent as something else.
  assert.throws(() => viewerView.of(maker.sceneOf(withAjar), PLAYER), /ajar/, 'the kit\'s row refuses a state it does not know');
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
console.log('test-map-view: ' + (tests.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
