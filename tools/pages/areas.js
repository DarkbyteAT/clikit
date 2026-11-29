/**
 * Page test of the areas screen (kit/area-show.js): an area laid on the board by a press, counted under each rule,
 * on squares and on hexagons, then read back from the page.
 *
 * Owns:  the checks of the `areas` screen: a circle of size 4 laid from a corner on squares counts 52 cells under the
 *        half rule, 60 under "any" and 32 under "whole" (the figures tools/test-tiling.js proves); changing only the
 *        counting rule changes the tinted cells and the count and leaves the outline where it was; hexagons change
 *        the count; a cone can be chosen and aimed; the keyboard can place the area; nothing is wider than the window.
 * Does not own: the browser, the window sizes or the counting of checks (tools/test-pages.js), or the sums
 *        (tools/test-tiling.js, tools/test-grid.js).
 *
 * Run: node tools/test-pages.js --only areas [--shots <dir>]
 */
'use strict';

/** Room for a browser's rounding when a box is measured against the window, CSS pixels. */
const ROUNDING_PX = 0.5;
/** Where the checks press, in cells: a little off the grid corner (6, 5), so the press must be pulled to it. */
const PRESS_NEAR_CORNER = { x: 6.2, y: 5.15 };
/** The counts a circle of radius 4 from a grid corner covers on squares, by rule: tools/test-tiling.js proves them. */
const SQUARE_COUNTS = { half: 52, any: 60, whole: 32 };
/** The faintest counted cell is drawn at least this share as strong as the strongest: a counted cell is never lost. */
const LEAST_TINT_RATIO = 1 / 3;
/** Room for rounding when one drawn box is held inside another, in cells. */
const BOX_SLACK = 0.01;
const GRID_IDS = ['square', 'square-sides', 'hex-pointy', 'hex-flat'];
/** The areas screen's own words for the keys, handed to the grid view in place of the kit's. */
const AREA_KEYS_HINT = "Arrow keys move the cursor. Enter or Space starts the area at the cursor's cell.";

/** Everything the checks read from the screen, as plain data. */
const FACTS = `(() => {
  const root = document.querySelector('.area-show');
  const one = (selector) => root.querySelector(selector);
  const origin = one('.ui-grid-marker[data-marker="origin"]');
  const outline = one('.ui-grid-outline');
  return {
    count: one('.area-show-count') ? one('.area-show-count').textContent.replace(/\\s+/g, ' ').trim() : null,
    tinted: root.querySelectorAll('.ui-grid-tint[data-tint="area"] polygon').length,
    outline: outline ? outline.getAttribute('points') : null,
    origin: origin ? [Number(origin.getAttribute('cx')), Number(origin.getAttribute('cy'))] : null,
    tiling: one('.ui-grid') ? one('.ui-grid').getAttribute('data-tiling') : null,
    hasDirection: Boolean(one('#area-direction')),
    tintStrengths: [...root.querySelectorAll('.ui-grid-tint[data-tint="area"] polygon')].map((polygon) => Number(getComputedStyle(polygon).fillOpacity)),
    rings: root.querySelectorAll('.ui-grid-pointed, polygon.ui-grid-cursor').length,
    pointMarkers: [...root.querySelectorAll('.ui-grid-marker[data-at="point"]')].map((marker) => marker.getAttribute('data-marker') + '@' + marker.getAttribute('cx') + ',' + marker.getAttribute('cy')),
    keysHint: one('.ui-grid-board') ? document.getElementById(one('.ui-grid-board').getAttribute('aria-describedby')).textContent : null,
    lastMarker: root.querySelector('.ui-grid-markers') && root.querySelector('.ui-grid-markers').lastElementChild ? root.querySelector('.ui-grid-markers').lastElementChild.getAttribute('data-marker') : null,
  };
})()`;

/** Anything that reaches past the window's sides. */
const EDGES = `((rounding) => {
  const isShown = (element) => element.getClientRects().length > 0;
  const outside = [...document.querySelectorAll('.area-show *')]
    .filter(isShown)
    .filter((element) => !element.closest('.ui-scroll[data-axis="x"]') || element.matches('.ui-scroll[data-axis="x"]'))
    .map((element) => ({ element, box: element.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && (box.left < -rounding || box.right > innerWidth + rounding))
    .map(({ element, box }) => (element.getAttribute('class') || element.tagName) + ' ' + Math.round(box.left) + '..' + Math.round(box.right));
  return { outside, pageWidth: document.scrollingElement.scrollWidth, windowWidth: innerWidth };
})(${ROUNDING_PX})`;

/** The outline's box and the cells' box, in cells, to see whether the shape lies whole on the board. */
const SHAPE_ON_BOARD = `(() => {
  const root = document.querySelector('.area-show');
  const boxOf = (element) => {
    const box = element.getBBox();
    return { x0: box.x, y0: box.y, x1: box.x + box.width, y1: box.y + box.height };
  };
  return { outline: boxOf(root.querySelector('.ui-grid-outline')), cells: boxOf(root.querySelector('.ui-grid-cells')) };
})()`;
const isWithin = (inner, outer) => inner.x0 >= outer.x0 - BOX_SLACK && inner.y0 >= outer.y0 - BOX_SLACK && inner.x1 <= outer.x1 + BOX_SLACK && inner.y1 <= outer.y1 + BOX_SLACK;

/** The number of cells the line of words gives ("52 cells: ..."), or null. */
const countInWords = (count) => {
  const match = /^(\d+) cells?: /.exec(count || '');
  return match ? Number(match[1]) : null;
};

/**
 * The presses and readings every section uses, made once for one page.
 * @param {{page: Object, settle: function(number=): Promise<void>, read: function(string): Promise<*>}} harness from tools/test-pages.js
 */
const pressesFor = ({ page, settle, read }) => {
  /** Where a point of the board, in cells, is in the window, after scrolling the board into view. */
  const clientOf = (point) =>
    page.evaluate(([x, y]) => {
      const board = document.querySelector('.area-show .ui-grid-board');
      board.scrollIntoView({ block: 'center', inline: 'center' });
      const placed = new DOMPoint(x, y).matrixTransform(board.getScreenCTM());
      return { x: placed.x, y: placed.y };
    }, [point.x, point.y]);
  return {
    facts: () => read(FACTS),
    pressAt: async (point) => {
      const client = await clientOf(point);
      await page.mouse.click(client.x, client.y);
      await settle();
    },
    chooseOption: async (id, value) => {
      await page.locator('#' + id).selectOption(value);
      await settle();
    },
    choose: async (id) => {
      await page.locator('#' + id).click();
      await settle();
    },
    showBoard: () => page.locator('.area-show .ui-grid-board').scrollIntoViewIfNeeded(),
  };
};

/** Before any press: the first shape lies whole on the board on every grid. */
async function checkFirstShape({ check, shot, read }, presses) {
  const misfits = [];
  for (const id of GRID_IDS) {
    await presses.choose('area-grid-' + id);
    const boxes = await read(SHAPE_ON_BOARD);
    if (!isWithin(boxes.outline, boxes.cells)) misfits.push({ id, ...boxes });
    if (id === 'hex-pointy') await shot('first-hexagons');
  }
  check('before any press the first shape lies whole on the board on all four grids', misfits.length === 0, misfits);
  await presses.choose('area-grid-square');
}

/** The board's size on the areas screen, in cells (kit/area-show.js). */
const BOARD = { columns: 12, rows: 10 };
/** How far inside a board corner, as a share of a cell along each side, the corner presses land: from a hair to a tenth. */
const CORNER_SHARES = [0.01, 0.02, 0.05, 0.1];

/** Where a point of the board is in the window by the grid's own sum (gridPointOf), against the browser's (getScreenCTM). */
const MAPPED_BOTH_WAYS = `((point) => {
  const board = document.querySelector('.area-show .ui-grid-board');
  const client = new DOMPoint(point.x, point.y).matrixTransform(board.getScreenCTM());
  const back = Kit.uiLogic.gridPointOf(board.getBoundingClientRect(), board.viewBox.baseVal, client.x, client.y);
  const hit = document.elementFromPoint(client.x, client.y);
  return { client: { x: client.x, y: client.y }, back, hit: hit ? (hit.getAttribute('class') || hit.tagName) : null };
})`;

/**
 * A press just inside each of the board's four corners, from a hair to a tenth of a cell in, lays the area on
 * that corner. Each press is made after one near the middle, so a press that does nothing shows.
 */
async function checkCorners({ check, read }, presses) {
  const corners = [{ x: 0, y: 0 }, { x: BOARD.columns, y: 0 }, { x: 0, y: BOARD.rows }, { x: BOARD.columns, y: BOARD.rows }];
  const missed = [];
  for (const corner of corners) {
    for (const share of CORNER_SHARES) {
      const inward = { x: corner.x === 0 ? share : corner.x - share, y: corner.y === 0 ? share : corner.y - share };
      await presses.pressAt(PRESS_NEAR_CORNER);
      await presses.pressAt(inward);
      const landed = (await presses.facts()).origin;
      if (JSON.stringify(landed) !== JSON.stringify([corner.x, corner.y])) missed.push({ corner, share, landed, mapped: await read(MAPPED_BOTH_WAYS + '(' + JSON.stringify(inward) + ')') });
    }
  }
  check('a press from a hair to a tenth of a cell inside each of the four board corners lays the area on that corner', missed.length === 0, missed.slice(0, 4));
}

/** The circle on squares under each rule, laid by a press near a corner. */
async function checkCounting({ check, shot }, presses) {
  const { facts, pressAt, chooseOption } = presses;
  await pressAt(PRESS_NEAR_CORNER);
  const half = await facts();
  check('a press near a corner places the area on that corner', JSON.stringify(half.origin) === '[6,5]', half.origin);
  check('the screen reader is told what the keys do in the screen\'s own words', half.keysHint === AREA_KEYS_HINT, half.keysHint);
  check('the origin is one clear mark drawn over everything else, and no cell is ringed when a press chose a point', half.rings === 0 && half.pointMarkers.length === 1 && half.lastMarker === 'origin', { rings: half.rings, markers: half.pointMarkers, last: half.lastMarker });
  check('a circle of size 4 from a corner on squares counts 52 cells under the half rule', half.count === SQUARE_COUNTS.half + ' cells: at least half of a cell covered' && half.tinted === SQUARE_COUNTS.half, half);
  await shot('half');

  await chooseOption('area-count', 'any');
  const any = await facts();
  check('the same circle counts 60 cells when any part of a cell is enough', any.count === SQUARE_COUNTS.any + ' cells: any part of a cell covered' && any.tinted === SQUARE_COUNTS.any, any);
  const faintest = Math.min(...any.tintStrengths);
  const strongest = Math.max(...any.tintStrengths);
  check('under "any part of a cell" the faintest counted cell is still at least a third as strong as a covered one', any.tintStrengths.length === SQUARE_COUNTS.any && faintest >= strongest * LEAST_TINT_RATIO && faintest > 0, { faintest, strongest });
  check('changing only the counting rule leaves the outline and the origin where they were', any.outline === half.outline && JSON.stringify(any.origin) === JSON.stringify(half.origin), { before: half.origin, after: any.origin });
  await shot('any');

  await chooseOption('area-count', 'whole');
  const whole = await facts();
  check('and 32 cells when only whole cells count', whole.count === SQUARE_COUNTS.whole + ' cells: the whole cell covered' && whole.tinted === SQUARE_COUNTS.whole, whole);
  await shot('whole');

  await chooseOption('area-count', 'share');
  const ownShare = await facts();
  check('a least share the person sets is a counting rule too, said in words', /^\d+ cells: at least 25% of a cell covered$/.test(ownShare.count || '') && countInWords(ownShare.count) === ownShare.tinted, ownShare);
  await chooseOption('area-count', 'half');
}

/** Hexagons, a cone, and the keyboard. */
async function checkOtherShapes({ page, check, shot, settle }, presses) {
  const { facts, chooseOption, choose, showBoard } = presses;
  await choose('area-grid-hex-pointy');
  const hexes = await facts();
  check('switching to hexagons changes the count', hexes.tiling === 'hex-pointy' && countInWords(hexes.count) !== null && countInWords(hexes.count) !== SQUARE_COUNTS.half && countInWords(hexes.count) === hexes.tinted, hexes);
  await shot('hexagons');

  await chooseOption('area-shape', 'cone');
  const cone = await facts();
  await page.locator('#area-direction').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await settle();
  const aimed = await facts();
  check('a cone can be chosen, and the second control aims it', cone.hasDirection && countInWords(cone.count) > 0 && aimed.outline !== cone.outline, { cone: cone.count, aimed: aimed.count });
  await showBoard();
  await shot('cone');

  const before = await facts();
  await page.locator('.area-show .ui-grid-board').focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await settle();
  const placed = await facts();
  check('the keyboard alone can place the area', JSON.stringify(placed.origin) !== JSON.stringify(before.origin) && countInWords(placed.count) === placed.tinted, { before: before.origin, after: placed.origin });
}

/** Nothing reaches past the window's sides. */
async function checkEdges({ check, read }) {
  const edges = await read(EDGES);
  check('nothing is wider than the window', edges.pageWidth <= edges.windowWidth && edges.outside.length === 0, { pageWidth: edges.pageWidth, windowWidth: edges.windowWidth, outside: edges.outside.slice(0, 5) });
}

module.exports = {
  screen: 'areas',
  checks: async (harness) => {
    const presses = pressesFor(harness);
    // Each section starts where the one before left the screen, so they run in this order.
    await checkFirstShape(harness, presses);
    await checkCorners(harness, presses);
    await checkCounting(harness, presses);
    await checkOtherShapes(harness, presses);
    await checkEdges(harness);
  },
};
