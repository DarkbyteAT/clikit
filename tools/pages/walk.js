/**
 * Page test of the walk screen (kit/walk-show.js): a walk planned on squares and on hexagons, pointed at and pressed
 * the way a person would, by mouse, by finger and by keyboard, then read back from the page.
 *
 * Owns:  the checks of the `walk` screen: pointing at a cell shows step labels whose last figure is the figure in
 *        the line of words; the cells are not drawn again when the walk changes; a cell past the budget is refused
 *        in words and the piece stays; a cell with no way to it says so; a cell within the budget moves the piece; a
 *        first tap plans and a second tap walks; the keyboard alone plans and walks; hexagons still plan a walk; the
 *        kit's full board gives the same line of words for the same cell; nothing is wider than the window, and the
 *        board and the switches do not overlap.
 * Does not own: the browser, the window sizes or the counting (tools/test-pages.js), or the pure rules
 *        (tools/test-tiling.js, tools/test-grid.js).
 *
 * Run: node tools/test-pages.js --only walk [--shots <dir>]
 */
'use strict';

/** Smallest size of anything a finger presses, CSS pixels (the kit's --ui-hit). */
const MIN_HIT_PX = 44;
/** Room for a browser's rounding when a box is measured against the window, CSS pixels. */
const ROUNDING_PX = 0.5;
/** Real milliseconds for the full board to draw after it is chosen: four canvases on a loaded machine. */
const BOARD_SETTLE_MS = 1200;
/** Real milliseconds between two pointer moves on the full board, which reports where it is pointed at most 20 times a second. */
const BOARD_MOVE_GAP_MS = 120;

/**
 * Cells of the screen's made-up yard that the checks lean on, with the Scout starting at (1, 4), 8 paces to spend
 * and every step costing one pace: a cell three open steps away, a far corner past the budget, the walled-in cell,
 * a cell two steps from the near one, and one the full board is pointed at after the budget is cut to one pace.
 */
const CELLS = {
  start: '1,4',
  near: { x: 4, y: 4 },
  far: { x: 11, y: 0 },
  walledIn: { x: 9, y: 7 },
  tapped: { x: 4, y: 6 },
  hexagon: { x: 7, y: 4 },
  onBoard: { x: 7, y: 2 },
};

/** Everything the checks read from the screen, as plain data. */
const FACTS = `(() => {
  const root = document.querySelector('.walk-show');
  const one = (selector) => root.querySelector(selector);
  const words = (selector) => (one(selector) ? one(selector).textContent.replace(/\\s+/g, ' ').trim() : null);
  const marker = one('.ui-grid-marker[data-marker="scout"]');
  return {
    plan: words('.walk-show-plan'),
    status: words('.walk-show-status'),
    labels: [...root.querySelectorAll('.ui-grid-label')].map((label) => label.textContent.trim()),
    overLabels: root.querySelectorAll('.ui-grid-label[data-over]').length,
    dashed: root.querySelectorAll('.ui-grid-path[data-over]').length,
    reach: root.querySelectorAll('.ui-grid-tint[data-tint="reach"] polygon').length,
    scout: marker ? marker.getAttribute('data-cell') : null,
    tiling: one('.ui-grid') ? one('.ui-grid').getAttribute('data-tiling') : null,
    said: words('.ui-grid-said'),
    note: words('.walk-show-note'),
    majors: [...root.querySelectorAll('.ui-grid-major')].map((line) => line.getAttribute('data-line')),
    costs: [...root.querySelectorAll('[id^="walk-cost-"]')].map((button) => button.id.slice('walk-cost-'.length) + (button.getAttribute('aria-pressed') === 'true' ? ' (chosen)' : '')),
    reachStyle: one('.ui-grid-tint[data-tint="reach"]') ? [...one('.ui-grid-tint[data-tint="reach"]').style].map((name) => name + ': ' + one('.ui-grid-tint[data-tint="reach"]').style.getPropertyValue(name).trim()) : null,
    reachFill: one('.ui-grid-tint[data-tint="reach"] polygon') ? getComputedStyle(one('.ui-grid-tint[data-tint="reach"] polygon')).fill : null,
    scoutFill: one('.ui-grid-marker[data-marker="scout"] circle') ? getComputedStyle(one('.ui-grid-marker[data-marker="scout"] circle')).fill : null,
    keysHint: one('.ui-grid-board') ? document.getElementById(one('.ui-grid-board').getAttribute('aria-describedby')).textContent : null,
    hasBoard: Boolean(one('.ui-board')),
  };
})()`;

/** Marks the drawn cell (0, 0) so a later check can tell whether the cells were drawn again. */
const MARK_A_CELL = `(() => {
  const cell = document.querySelector('.walk-show .ui-grid-cell[data-cell="0,0"]');
  cell.keptFromBefore = true;
  return Boolean(cell);
})()`;
const IS_CELL_KEPT = `Boolean(document.querySelector('.walk-show .ui-grid-cell[data-cell="0,0"]').keptFromBefore)`;

/** Anything that reaches past the window's sides, buttons smaller than a finger, and whether the board and the switches overlap. */
const SIZES_AND_EDGES = `((least, rounding) => {
  const isShown = (element) => element.getClientRects().length > 0;
  const small = [...document.querySelectorAll('.walk-show button')]
    .filter(isShown)
    .map((element) => element.getBoundingClientRect())
    .filter((box) => box.width < least || box.height < least)
    .map((box) => Math.round(box.width) + 'x' + Math.round(box.height));
  const outside = [...document.querySelectorAll('.walk-show *')]
    .filter(isShown)
    .filter((element) => !element.closest('.ui-scroll[data-axis="x"]') || element.matches('.ui-scroll[data-axis="x"]'))
    .map((element) => ({ element, box: element.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && (box.left < -rounding || box.right > innerWidth + rounding))
    .map(({ element, box }) => (element.getAttribute('class') || element.tagName) + ' ' + Math.round(box.left) + '..' + Math.round(box.right));
  const [boardColumn, switchColumn] = [...document.querySelectorAll('.walk-show-column')].map((column) => column.getBoundingClientRect());
  const isOverlapping = boardColumn.left < switchColumn.right && switchColumn.left < boardColumn.right && boardColumn.top < switchColumn.bottom && switchColumn.top < boardColumn.bottom;
  return { small, outside, pageWidth: document.scrollingElement.scrollWidth, windowWidth: innerWidth, isOverlapping };
})(${MIN_HIT_PX}, ${ROUNDING_PX})`;

/** Where the full board's frame is and where the board's first and last cell centres are drawn, in window pixels. */
const FULL_BOARD_FRAME = `(() => {
  const frame = document.querySelector('.walk-show-full').getBoundingClientRect();
  return { top: frame.top, height: frame.height };
})()`;
/** The frame round the kit's full board may be at most this many times the board's own height. */
const MOST_FRAME_SHARE = 1.25;
/** The yard's rows: the last row's index is one fewer. */
const YARD_ROWS = 9;
/** The heavier lines the yard of 12 by 9 cells takes every 5 cells. */
const YARD_MAJORS = ['column 5', 'column 10', 'row 5'];
/** Words that say a diagonal step costs something: on a grid without diagonals no note may say them. */
const DIAGONAL_COST_WORDS = /diagonal one too|diagonal step costs/;
/** The Scout's own colour, as the browser gives a computed fill: the screen hands it to the reach tint and the marker. */
const SCOUT_FILL = 'rgb(127, 200, 169)';
/** The same colour as the screen hands it in. */
const SCOUT_COLOUR = '#7fc8a9';
/** The walk screen's own words for the keys, handed to the grid view in place of the kit's. */
const WALK_KEYS_HINT = 'Arrow keys move the cursor and plan a walk to its cell. Enter or Space walks there.';

/** The figure the line of words gives as the walk's total ("6 steps, 35 of 30 paces: ..."), or null. */
const totalInWords = (plan) => {
  const match = /^\d+ steps?, (\d+(?:\.\d+)?) of /.exec(plan || '');
  return match ? Number(match[1]) : null;
};
/** The figure on the last step's label, or null. */
const lastLabelFigure = (labels) => (labels.length ? Number(/[\d.]+/.exec(labels[labels.length - 1])[0]) : null);
const isSameFigure = (facts) => totalInWords(facts.plan) !== null && totalInWords(facts.plan) === lastLabelFigure(facts.labels);

/**
 * The presses and readings every section uses, made once for one page.
 * @param {{page: Object, settle: function(number=): Promise<void>, read: function(string): Promise<*>}} harness from tools/test-pages.js
 */
const pressesFor = ({ page, settle, read }) => {
  /** Where a drawn cell's middle is in the window, after scrolling it into view. */
  const cellCentre = (cell) =>
    page.evaluate(([x, y]) => {
      const element = document.querySelector('.walk-show .ui-grid-cell[data-cell="' + x + ',' + y + '"]');
      element.scrollIntoView({ block: 'center', inline: 'center' });
      const box = element.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, [cell.x, cell.y]);
  return {
    facts: () => read(FACTS),
    point: async (cell) => {
      const centre = await cellCentre(cell);
      await page.mouse.move(centre.x, centre.y);
      await settle();
    },
    click: async (cell) => {
      const centre = await cellCentre(cell);
      await page.mouse.click(centre.x, centre.y);
      await settle();
    },
    tap: async (cell) => {
      const centre = await cellCentre(cell);
      await page.touchscreen.tap(centre.x, centre.y);
      await settle();
    },
    keys: async (...names) => {
      for (const name of names) await page.keyboard.press(name);
      await settle();
    },
    choose: async (id) => {
      await page.locator('#' + id).click();
      await settle();
    },
    /** The note under the costs, for each cost the grid now chosen offers, in turn; the first cost is chosen after. */
    notesOfCosts: async () => {
      const notes = {};
      const offered = (await read(FACTS)).costs.map((cost) => cost.split(' ')[0]);
      for (const id of offered) {
        await page.locator('#walk-cost-' + id).click();
        await settle();
        notes[id] = (await read(FACTS)).note;
      }
      await page.locator('#walk-cost-' + offered[0]).click();
      await settle();
      return notes;
    },
    flip: async (id) => {
      await page.locator('label:has(#' + id + ')').click();
      await settle();
    },
  };
};

/** Pointing at cells by mouse: a walk within the budget, one past it, and a cell with no way to it. */
async function checkPointing({ page, check, shot, read }, presses) {
  const { facts, point, click } = presses;
  const atStart = await facts();
  check('at the start nothing is planned, the Scout is on its cell and the cells within reach are tinted', /^Point at a cell/.test(atStart.plan || '') && atStart.scout === CELLS.start && atStart.reach > 0, atStart);
  check('the reach and the Scout are drawn in the colour the screen hands in for the Scout, not a tone\'s', atStart.reachFill === SCOUT_FILL && atStart.scoutFill === SCOUT_FILL, { reach: atStart.reachFill, scout: atStart.scoutFill });
  check('the screen reader is told what the keys do in the screen\'s own words', atStart.keysHint === WALK_KEYS_HINT, atStart.keysHint);
  check("the reach tint, in the Scout's colour, holds exactly one property in its style", JSON.stringify(atStart.reachStyle) === JSON.stringify(['--ui-grid-tone: ' + SCOUT_COLOUR]), atStart.reachStyle);
  await shot('start');

  check('a cell of the grid can be marked to see whether it is drawn again', await read(MARK_A_CELL));
  await point(CELLS.near);
  const near = await facts();
  check('pointing at a cell shows step labels whose last figure is the figure in the line of words', isSameFigure(near) && near.labels.length === 3, near);
  check('a walk within the budget says what is left and has no dashed part', /: \d+ left$/.test(near.plan) && near.dashed === 0 && near.overLabels === 0, near);
  check('drawing the walk keeps the drawn cells: the same elements stay on the page', await read(IS_CELL_KEPT));
  await shot('within');

  await point(CELLS.far);
  const far = await facts();
  check('a walk past the budget says how many too many, and its labels end on the same figure', /too many$/.test(far.plan || '') && isSameFigure(far), far);
  check('the part past the budget is drawn dashed and its labels are marked', far.dashed === 1 && far.overLabels > 0, far);
  await shot('over');
  await click(CELLS.far);
  const refused = await facts();
  check('pressing a cell past the budget refuses in words and the Scout stays', /^Too far: that walk costs \d+ paces and the Scout has 8 paces\. The Scout stays\.$/.test(refused.status || '') && refused.scout === CELLS.start, refused);

  await point(CELLS.walledIn);
  const walled = await facts();
  await click(CELLS.walledIn);
  const walledPressed = await facts();
  check('a cell with no way to it says so, and pressing it moves nothing', /^No way there/.test(walled.plan || '') && /^No way to row 8, column 10/.test(walledPressed.status || '') && walledPressed.scout === CELLS.start, { walled, walledPressed });

  await click(CELLS.near);
  const walked = await facts();
  check('pressing a cell within the budget walks there', walked.scout === CELLS.near.x + ',' + CELLS.near.y && /^The Scout walked 3 steps to row 5, column 5 for 3 paces\.$/.test(walked.status || ''), walked);
  await shot('walked');
  await page.mouse.move(0, 0);
}

/** A finger: the first tap plans, the second walks. */
async function checkTapping({ check, shot }, presses) {
  const { facts, tap } = presses;
  await tap(CELLS.tapped);
  const once = await facts();
  check('a first tap plans the walk and moves nothing', /^2 steps, 2 of 8 paces/.test(once.plan || '') && once.scout === CELLS.near.x + ',' + CELLS.near.y && /Tap the cell again/.test(once.status || ''), once);
  await shot('tapped-once');
  await tap(CELLS.tapped);
  const twice = await facts();
  check('a second tap on the same cell walks there', twice.scout === CELLS.tapped.x + ',' + CELLS.tapped.y, twice);
}

/** The keyboard alone: arrows plan, Enter walks, and the cell is read out. */
async function checkKeyboard({ page, check, shot }, presses) {
  const { facts, keys } = presses;
  await page.locator('.walk-show .ui-grid-board').focus();
  // The first arrow puts the cursor in the middle of the yard, (5, 4), a wall; Left then moves it to (4, 4).
  await keys('ArrowUp');
  const onWall = await facts();
  await keys('ArrowLeft');
  const planned = await facts();
  check('the first arrow puts the cursor on the board and its cell is read out', onWall.said === 'Row 5, column 6, Wall. No way there: walls close it off.', onWall.said);
  check('an arrow moves the cursor and plans the walk to its cell, read out politely', /^2 steps, 2 of 8 paces/.test(planned.plan || '') && /^Row 5, column 5, Open ground\. 2 steps/.test(planned.said || ''), planned);
  check('once a new walk is planned, the status line no longer tells the walk before it', onWall.status === '' && planned.status === '', { onWall: onWall.status, planned: planned.status });
  await shot('keyboard');
  await keys('Enter');
  const walked = await facts();
  check('Enter walks to the cursor\'s cell', walked.scout === CELLS.near.x + ',' + CELLS.near.y, walked);
  check('and the status line then tells that walk', /^The Scout walked 2 steps to row 5, column 5 for 2 paces\.$/.test(walked.status || ''), walked.status);
}

/** The heavier line every 5 cells: drawn when asked, on the boundaries it should be, and gone when not. */
async function checkMajorLines({ check, shot }, presses) {
  const { facts, flip } = presses;
  const before = await facts();
  await flip('walk-major');
  const shown = await facts();
  check('asking for a heavier line every 5 cells draws one on each boundary 5 cells apart, and none before', before.majors.length === 0 && JSON.stringify(shown.majors) === JSON.stringify(YARD_MAJORS), { before: before.majors, shown: shown.majors });
  await shot('major-lines');
  await flip('walk-major');
  const hidden = await facts();
  check('turning it off takes the heavier lines away', hidden.majors.length === 0, hidden.majors);
}

/** Hexagons: the same screen plans a walk on another tiling. */
async function checkHexagons({ check, shot }, presses) {
  const { facts, point, choose } = presses;
  const onSquares = await presses.notesOfCosts();
  await choose('walk-grid-square-sides');
  const onSides = await presses.notesOfCosts();
  await choose('walk-grid-hex-pointy');
  const onHexes = await presses.notesOfCosts();
  const saysNoDiagonalCost = (notes) => Object.values(notes).every((note) => note && !DIAGONAL_COST_WORDS.test(note));
  check('on squares the costs say what a diagonal step costs', DIAGONAL_COST_WORDS.test(onSquares.even || '') && DIAGONAL_COST_WORDS.test(onSquares['one-then-two'] || ''), onSquares);
  check('on squares by sides and on hexagons no cost says a diagonal step costs anything', saysNoDiagonalCost(onSides) && saysNoDiagonalCost(onHexes), { onSides, onHexes });

  // A cost about diagonal steps is offered only where there are some; a choice of it waits while the grid has none.
  await choose('walk-grid-square');
  await choose('walk-cost-one-then-two');
  await choose('walk-grid-hex-pointy');
  const whileHexes = await facts();
  await choose('walk-grid-square');
  const backOnSquares = await facts();
  check('on hexagons the diagonal cost is not offered, and a choice of it uses "every step costs 1" meanwhile', JSON.stringify(whileHexes.costs) === JSON.stringify(['even (chosen)', 'uphill']), whileHexes.costs);
  check('back on squares the diagonal cost the person chose is chosen again', backOnSquares.costs.includes('one-then-two (chosen)'), backOnSquares.costs);
  await choose('walk-cost-even');
  await choose('walk-grid-hex-pointy');
  await point(CELLS.hexagon);
  const hexes = await facts();
  check('on hexagons a walk is still planned, and its labels end on the figure in the words', hexes.tiling === 'hex-pointy' && hexes.labels.length > 0 && isSameFigure(hexes), hexes);
  await shot('hexagons');
}

/** The kit's full board: the same plan, drawn by another component, gives the same line of words. */
async function checkFullBoard({ page, check, shot, settle, read }, presses) {
  const { facts, point, choose } = presses;
  await choose('walk-grid-square');
  await page.locator('#walk-budget').focus();
  await page.keyboard.press('Home');
  await settle();
  await point(CELLS.onBoard);
  const byGrid = await facts();
  check('with one pace to spend the walk to the far cell is past the budget', /too many$/.test(byGrid.plan || ''), byGrid);
  await page.mouse.move(0, 0);
  await choose('walk-drawn-board');
  await page.locator('.walk-show-full').scrollIntoViewIfNeeded();
  await settle(BOARD_SETTLE_MS);
  const client = await read(`Kit.walkShow.boardClientOf(${JSON.stringify(CELLS.onBoard)})`);
  check('the full board is drawn and says where its cells are', Boolean(client) && (await facts()).hasBoard, client);
  if (!client) return;
  await page.mouse.move(client.x - 2, client.y - 2);
  await settle(BOARD_MOVE_GAP_MS);
  await page.mouse.move(client.x, client.y);
  await settle();
  const byBoard = await facts();
  check('pointing at the same cell of the full board gives the same line of words', byBoard.plan === byGrid.plan, { grid: byGrid.plan, board: byBoard.plan });
  const frame = await read(FULL_BOARD_FRAME);
  const firstRow = await read(`Kit.walkShow.boardClientOf({ x: 0, y: 0 })`);
  const lastRow = await read(`Kit.walkShow.boardClientOf({ x: 0, y: ${YARD_ROWS - 1} })`);
  // From the first row's centre to the last's is one row fewer than the board is tall.
  const boardHeight = ((lastRow.y - firstRow.y) * YARD_ROWS) / (YARD_ROWS - 1);
  check('the frame round the full board fits the board, not twice its height', frame.height <= boardHeight * MOST_FRAME_SHARE, { frame: Math.round(frame.height), board: Math.round(boardHeight) });
  await shot('full-board');
}

/** Sizes and edges, measured on the grid view. */
async function checkEdges({ check, read }, presses) {
  await presses.choose('walk-drawn-grid');
  const edges = await read(SIZES_AND_EDGES);
  check('every button is at least 44 by 44 CSS pixels', edges.small.length === 0, edges.small);
  check('nothing is wider than the window', edges.pageWidth <= edges.windowWidth && edges.outside.length === 0, { pageWidth: edges.pageWidth, windowWidth: edges.windowWidth, outside: edges.outside.slice(0, 5) });
  check('the board and the switches do not overlap', !edges.isOverlapping, edges.isOverlapping);
}

/** The least size a fingertip presses, in CSS pixels: the board's Kit.boardGestures.TUNING.pieceLeastPress, and the shell's chips. */
const LEAST_PRESS_PX = 44;
/** How far from a small piece's centre the press beside it lands, in CSS pixels: off its disc, inside half the least press size. */
const PRESS_BESIDE_PX = 15;
/** How far past half the least press size the press that must be the cell's lands, in CSS pixels. */
const PRESS_OUTSIDE_SLACK_PX = 4;
/** How tall the shell's chips are drawn, in CSS pixels (index.html): their press area must not change it. */
const CHIP_DRAWN_PX = 38;
/** The widest window, in CSS pixels, the shell lays out as a phone (index.html's narrow rule). */
const PHONE_MOST_WIDTH_PX = 560;
/** The step, in CSS pixels, a press area is measured in, walking out from a chip's centre. */
const PRESS_PROBE_STEP_PX = 0.25;

/** The Scout's piece on the full board: its disc's centre and radius in the window, and whether it is drawn chosen. */
const SCOUT_ON_BOARD = `(() => {
  const button = document.querySelector('.walk-show-full [data-piece="scout"]');
  if (!button) return null;
  const disc = button.querySelector('.ui-board-piece-disc').getBoundingClientRect();
  return { x: disc.left + disc.width / 2, y: disc.top + disc.height / 2, radius: disc.width / 2, isChosen: button.getAttribute('aria-pressed') === 'true' };
})()`;

/**
 * The shell's chips: the size each is drawn at, and the size it takes presses at, measured by walking out from its
 * centre in each direction until a point is no longer the chip's.
 */
const CHIP_PRESS_AREAS = `((step) => ['back', 'restart'].map((id) => {
  const chip = document.getElementById(id);
  const box = chip.getBoundingClientRect();
  const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const reach = (dx, dy) => {
    let distance = 0;
    const isChip = (far) => { const hit = document.elementFromPoint(centre.x + dx * far, centre.y + dy * far); return Boolean(hit && hit.closest('#' + id)); };
    while (distance < 100 && isChip(distance + step)) distance += step;
    return distance;
  };
  const left = reach(-1, 0), right = reach(1, 0), up = reach(0, -1), down = reach(0, 1);
  const before = getComputedStyle(chip, '::before');
  return {
    id,
    drawn: { width: box.width, height: box.height },
    press: { width: left + right + step, height: up + down + step, left: centre.x - left, right: centre.x + right },
    drawsNothing: before.backgroundColor === 'rgba(0, 0, 0, 0)' && before.borderTopWidth === '0px' && before.boxShadow === 'none',
  };
}))(${PRESS_PROBE_STEP_PX})`;

/**
 * Pressing beside a small piece on the full board: a press off its disc within half the least press size chooses
 * it, one further out is the cell's, and with the piece chosen the press beside it is the cell's (a move there).
 * Then the shell's chips: drawn as before, pressed at 44 pixels or more, and no press area reaching the other's.
 */
async function checkPressBeside({ page, check, settle, read, shot }) {
  const before = await read(SCOUT_ON_BOARD);
  const isSmall = Boolean(before) && before.radius * 2 < LEAST_PRESS_PX && before.radius < PRESS_BESIDE_PX;
  const isPhone = (await page.evaluate(() => innerWidth)) <= PHONE_MOST_WIDTH_PX;
  if (isPhone) check('at a phone\'s size the Scout on the full board is drawn smaller than a fingertip, so a press 15 px from its centre is off its disc', isSmall, before);
  if (isSmall) {
    const outside = LEAST_PRESS_PX / 2 + PRESS_OUTSIDE_SLACK_PX;
    await page.mouse.click(before.x + outside, before.y);
    await settle();
    const afterOutside = await read(SCOUT_ON_BOARD);
    check('a press off the Scout\'s disc and outside half the least press size of its centre is the cell\'s, as before', !afterOutside.isChosen, { at: outside, scout: afterOutside });
    await page.mouse.click(before.x + PRESS_BESIDE_PX, before.y);
    await settle();
    const beside = await read(SCOUT_ON_BOARD);
    check('a press 15 px from the Scout\'s centre, off its disc, chooses the Scout', beside.isChosen, { radius: before.radius, scout: beside });
    await shot('pressed-beside');
    await page.mouse.click(before.x + PRESS_BESIDE_PX, before.y);
    await settle();
    const moving = await read(SCOUT_ON_BOARD);
    check('with the Scout chosen, the same press beside it is the cell\'s, so a one-cell move can be asked for', !moving.isChosen, moving);
  }
  const chips = await read(CHIP_PRESS_AREAS);
  const shortOf = chips.filter((chip) => chip.press.width < LEAST_PRESS_PX - PRESS_PROBE_STEP_PX || chip.press.height < LEAST_PRESS_PX - PRESS_PROBE_STEP_PX);
  check('the shell\'s Back and Restart chips take presses over 44 px or more each way', shortOf.length === 0, chips.map((chip) => ({ id: chip.id, press: chip.press })));
  const redrawn = chips.filter((chip) => chip.drawn.height !== CHIP_DRAWN_PX || !chip.drawsNothing);
  check('and are drawn as before: 38 px tall, the press area drawing nothing', redrawn.length === 0, chips.map((chip) => ({ id: chip.id, drawn: chip.drawn, drawsNothing: chip.drawsNothing })));
  const [back, restart] = chips;
  check('Back\'s press area does not reach Restart\'s', back.press.right < restart.press.left, { back: back.press, restart: restart.press });
}

/** Fills a page might be handed from outside (a colour a player chose): each would add a declaration or load an address. */
const HOSTILE_FILLS = [
  'red; transform: scale(9)',
  '--x); transform: scale(9); fill: url(https://example.com/a.svg#p',
  'url(https://example.com/a.svg#p)',
  '#7fc8a9 } svg { display: none',
];
/** How many rows a failed check shows, so its line stays readable. */
const FAULTS_SHOWN = 3;
/** The rows of the grid view that take a fill. */
const FILL_PLACES = ['kind', 'tint', 'outline', 'marker'];

/**
 * Fills handed to the grid view: a hostile one is refused before anything is drawn, in every row that takes one, and
 * an accepted one is set as one property and nothing else. The grid view is mounted on its own beside the screen and
 * taken away after.
 */
async function checkFills({ page, check }) {
  const seen = await page.evaluate(([hostile, places]) => {
    const { html, mount, GridView } = Kit.ui;
    const parent = document.body.appendChild(document.createElement('div'));
    const propertiesOf = (element) => (element ? [...element.style].map((name) => name + ': ' + element.style.getPropertyValue(name).trim()) : null);
    const drawn = (fill, place) => {
      const rows = {
        kinds: { open: { label: 'Open', fill: place === 'kind' ? fill : undefined } },
        tints: place === 'tint' ? [{ id: 'mine', cells: [{ x: 0, y: 0 }], fill, label: 'Mine' }] : [],
        outlines: place === 'outline' ? [{ id: 'mine', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], fill }] : [],
        markers: place === 'marker' ? [{ id: 'me', x: 1, y: 1, label: 'Me', fill }] : [],
      };
      try {
        const shown = mount(html`<${GridView} label="Fills" tiling=${Kit.tiling.square()} columns=${2} rows=${2} kindOf=${() => 'open'}
          kinds=${rows.kinds} tints=${rows.tints} outlines=${rows.outlines} markers=${rows.markers} />`, parent);
        const selector = { kind: '.ui-grid-cell[data-kind="open"]', tint: '.ui-grid-tint', outline: '.ui-grid-outline', marker: '.ui-grid-marker' }[place];
        const properties = propertiesOf(shown.el.querySelector(selector));
        shown.dispose();
        return { drawn: properties };
      } catch (error) {
        return { threw: error.message };
      }
    };
    const refused = hostile.flatMap((fill) => places.map((place) => ({ fill, place, ...drawn(fill, place) })));
    const accepted = places.map((place) => ({ place, ...drawn('#7fc8a9', place) }));
    // A grid's own tones, laid over the kit's table: one grid's rows reach no other grid, and the table stays as it is.
    const toneStyle = (tones, tone) => {
      try {
        const shown = mount(html`<${GridView} label="Tones" tiling=${Kit.tiling.square()} columns=${2} rows=${2} kindOf=${() => 'open'} kinds=${{ open: { label: 'Open' } }}
          tones=${tones} tints=${[{ id: 'mine', cells: [{ x: 0, y: 0 }], tone, label: 'Mine' }]} />`, parent);
        const properties = propertiesOf(shown.el.querySelector('.ui-grid-tint'));
        shown.dispose();
        return properties;
      } catch (error) {
        return 'threw: ' + error.message;
      }
    };
    const tones = {
      own: toneStyle({ ally: '--x-ally' }, 'ally'),
      otherGrid: toneStyle(undefined, 'ally'),
      kitLaidOver: toneStyle({ reach: '--x-reach' }, 'reach'),
      kitAsShipped: toneStyle(undefined, 'reach'),
      hostile: toneStyle({ ally: '--x), url(https://example.com/a.svg#p' }, 'ally'),
      isTableFrozen: Object.isFrozen(Kit.ui.GRID_TONES),
    };
    parent.remove();
    return { refused, accepted, tones };
  }, [HOSTILE_FILLS, FILL_PLACES]);
  const { tones } = seen;
  check('a grid\'s own tone (the tones prop) is drawn in its property, and another grid on the page does not know it', JSON.stringify(tones.own) === JSON.stringify(['--ui-grid-tone: var(--x-ally, var(--accent))']) && /has tone "ally"; fix/.test(String(tones.otherGrid)), { own: tones.own, otherGrid: tones.otherGrid });
  check('a kit tone laid over with another property is drawn in it, and as shipped is left to the style sheet', JSON.stringify(tones.kitLaidOver) === JSON.stringify(['--ui-grid-tone: var(--x-reach, var(--accent))']) && JSON.stringify(tones.kitAsShipped) === '[]', { laidOver: tones.kitLaidOver, asShipped: tones.kitAsShipped });
  check('the kit\'s tones table is frozen, and a tone drawn in a property that is not a token name is refused', tones.isTableFrozen && /tones has "ally" drawn in .*; fix: a token name/.test(String(tones.hostile)), { frozen: tones.isTableFrozen, hostile: tones.hostile });
  const notRefused = seen.refused.filter((row) => !/has fill .*; fix: a token name/.test(row.threw || ''));
  check('a hostile fill handed to the grid view is refused, naming the fix, in a kind, a tint, an outline and a marker', notRefused.length === 0 && seen.refused.length === HOSTILE_FILLS.length * FILL_PLACES.length, notRefused.slice(0, FAULTS_SHOWN));
  const property = { kind: 'fill', tint: '--ui-grid-tone', outline: '--ui-grid-tone', marker: '--ui-grid-tone' };
  const notOne = seen.accepted.filter((row) => !(row.drawn && row.drawn.length === 1 && row.drawn[0].startsWith(property[row.place] + ': ')));
  check('an accepted fill is set as exactly one property, in a kind, a tint, an outline and a marker', notOne.length === 0, seen.accepted);
}

module.exports = {
  screen: 'walk',
  checks: async (harness) => {
    const presses = pressesFor(harness);
    // Each section starts where the one before left the screen, so they run in this order.
    await checkPointing(harness, presses);
    await checkTapping(harness, presses);
    await checkKeyboard(harness, presses);
    await checkMajorLines(harness, presses);
    await checkHexagons(harness, presses);
    await checkFullBoard(harness, presses);
    await checkPressBeside(harness);
    await checkFills(harness);
    await checkEdges(harness, presses);
  },
};
