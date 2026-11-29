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

/** The circle on squares under each rule, laid by a press near a corner. */
async function checkCounting({ check, shot }, presses) {
  const { facts, pressAt, chooseOption } = presses;
  await pressAt(PRESS_NEAR_CORNER);
  const half = await facts();
  check('a press near a corner places the area on that corner', JSON.stringify(half.origin) === '[6,5]', half.origin);
  check('a circle of size 4 from a corner on squares counts 52 cells under the half rule', half.count === SQUARE_COUNTS.half + ' cells: at least half of a cell covered' && half.tinted === SQUARE_COUNTS.half, half);
  await shot('half');

  await chooseOption('area-count', 'any');
  const any = await facts();
  check('the same circle counts 60 cells when any part of a cell is enough', any.count === SQUARE_COUNTS.any + ' cells: any part of a cell covered' && any.tinted === SQUARE_COUNTS.any, any);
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
    await checkCounting(harness, presses);
    await checkOtherShapes(harness, presses);
    await checkEdges(harness);
  },
};
