/**
 * Page test of the map maker screen (kit/map-make-show.js): a map painted, undone, pasted and played on, pressed
 * and read back the way a person would.
 *
 * Owns:  the checks of the `mapmaker` screen: choosing a kind of ground in the palette and tapping a cell paints that
 *        cell, and undo puts it back; arrow keys move the palette's choice; a drag paints every cell it crosses;
 *        broken text pasted as a map is refused in words and leaves the map as it was; in Play each viewer's board
 *        is handed only the ground that viewer sees or remembers; the viewer without the key is told in words why
 *        they cannot unlock the store room door, and the one with it can; the viewer who needs light sees fewer
 *        cells when the hall lamp is put out and the same again when it is lit; shutting a door cuts what lies
 *        beyond it from that viewer's sight, and the viewer looking is told only what they learn; a wall of a chosen
 *        kind is laid on a chosen side; a fill lays one room and a fill of all joined ground the corridor too; the
 *        first row of every group of the palette shows without a scroll; the window is handed to the board as an edge
 *        that stops a step and not sight; in Play the bytes Scout is sent stay equal through an edit where Scout has
 *        never seen and change with one in sight, the line under the board says how many and stays wholly in view,
 *        and Guard is shown the locked door as shut and told it is locked when he tries it; the screen reads its map
 *        maker from one place; the eraser takes a room's name away; a room smaller than 3 cells a side and a light
 *        inside a wall are refused; a ground's hint says what it costs to cross; Scout is sent the real light of
 *        each cell he sees and none elsewhere, and a lamp that lights nothing he sees is put out without one byte of
 *        his changing; the maker, who holds every key, may unlock the store room door; Guard's door panel says
 *        nothing of a lock and gives each refusal inside its button; switching who looks says the door panel closed;
 *        a door only remembered offers no act; a viewer is listed only the lights they see, may not drag a light, and
 *        is not moved onto ground they do not see, told the same words whatever is there; a pasted map smaller than
 *        the viewers' start cells is played, a map with no ground is refused for Play in words and stays in Make;
 *        a door whose key is named like a viewer's id is sent to that viewer as shut; every button is a finger wide;
 *        nothing is wider than the window; the grid is switched to hexagons of either kind and the board, the side palette and
 *        a brush follow it, a sample picture is laid and aligned to the grid by three pairs of taps, and the
 *        grid and picture controls are a finger wide.
 * Does not own: the browser, the window sizes or the counting (tools/test-pages.js), the palette's sums
 *        (tools/test-palette.js) or the models' promises (tools/test-map.js).
 *
 * Run: node tools/test-pages.js --only mapmaker [--shots <dir>]
 */
'use strict';

const fs = require('fs');
const path = require('path');

/** Smallest size of anything a finger presses, CSS pixels (the kit's --ui-hit). */
const MIN_HIT_PX = 44;
/** Room for a browser's rounding when a box is measured against the window, CSS pixels. */
const ROUNDING_PX = 0.5;
/** Real milliseconds for the board to draw again after the page hands it new data, on a loaded machine. */
const REDRAW_MS = 600;
/** Steps a dragged brush is moved through between its two ends, so the board hears every cell it crosses. */
const DRAG_STEPS = 12;
/** How many wrong cells or boxes a failing check names before it stops listing. */
const NAMED_IN_A_FAILURE = 4;
/** The least brightness of ground seen now (Kit.light.BRIGHTNESS.seenDark): anything fainter is only remembered. */
const SEEN_NOW_BRIGHTNESS = 0.5;
/** The cells the checks press, on the screen's made-up map (17 by 7: a hall, a corridor and a store room). */
const CELLS = {
  painted: { x: 3, y: 4 },
  dragFrom: { x: 1, y: 1 },
  dragTo: { x: 4, y: 1 },
  // Inside the store room, in line with the corridor: Scout sees it only while the store room door is open.
  beyondDoor: { x: 13, y: 3 },
  // Inside the hall, away from the cells painted before: a wall goes on its south side.
  wallAt: { x: 2, y: 2 },
  // Plain floor of the hall, joined to the corridor through the hall door.
  fillFrom: { x: 5, y: 2 },
  // Floor of the hall, inside the room named "the hall".
  erased: { x: 3, y: 2 },
  // A cell of the outer wall.
  inWall: { x: 0, y: 3 },
  // Two corners of a room 2 by 2, one cell too small, in the store room.
  smallRoomFrom: { x: 12, y: 1 },
  smallRoomTo: { x: 13, y: 2 },
  // Where the store lantern starts, and the far corner of the store room, from where it lights nothing Scout sees.
  lanternHome: { x: 13, y: 2 },
  lanternFar: { x: 15, y: 5 },
  // The hall lamp, and the cell beside it.
  hallLamp: { x: 4, y: 2 },
  besideHallLamp: { x: 3, y: 2 },
  // Where Scout starts, and a wall behind the corridor's north wall that Scout never sees.
  scoutStart: { x: 2, y: 3 },
  unseenWall: { x: 8, y: 1 },
};
/** The hall door stands on the boundary between the hall's last cell and the corridor's first. */
const HALL_DOOR_POINT = { x: 7, y: 3.5 };
/** The sizes of the blank maps pasted to start Play on, cells a side: both smaller than the made-up map. */
const PASTED_SIDES = [3, 8];
/** The store room door stands on the boundary between the corridor's last cell and the store room's first. */
const STORE_DOOR_POINT = { x: 10, y: 3.5 };
/** The palette rows and buttons the checks press, by the words a person reads on them. */
const WORDS = {
  water: 'Water',
  rough: 'Rough ground',
  pit: 'Pit',
  scout: 'Scout',
  guard: 'Guard',
  putOut: 'Put out the hall lamp',
  lightAgain: 'Light the hall lamp',
  putOutStore: 'Put out the store lantern',
  lightStore: 'Light the store lantern',
  open: 'Open',
  eraser: 'Eraser',
  light: 'Light',
  room: 'Room',
  maker: 'The maker',
  done: 'Done',
  wall: 'Wall on a side',
  south: 'South',
  window: 'Window',
  fillRoom: 'Fill a room',
  fillJoined: 'Fill all joined',
  brush: 'Brush',
};
/** The names of the rooms the fill checks count in, as the made-up map labels them. */
const ROOMS = { hall: 'the hall', corridor: 'the corridor' };
/** The two palettes of the screen, by their names for a screen reader. */
const PALETTES = { make: 'Paint with', lookers: 'Who is looking', side: 'Which side', kind: 'What kind', lay: 'Lay it by' };

/** The cell indexes of a named room of the made map. */
const roomCells = (state, label) => {
  const region = state.made.regions.find((row) => row.label === label);
  return new Set(region ? region.cells.map((cell) => cell.y * state.made.w + cell.x) : []);
};
/** The indexes of the cells whose tile differs between two states of the made map. */
const changedCells = (before, after) => after.made.tiles.map((tile, index) => (tile === before.made.tiles[index] ? -1 : index)).filter((index) => index >= 0);

/**
 * The headings of the palette's groups whose first row does not show without a scroll: outside the window, or
 * outside a scrolling pane it sits in.
 * @param {Object} page
 * @param {string} paletteName
 * @returns {Promise<string[]>}
 */
const groupsOutOfSight = (page, paletteName) =>
  page.evaluate(
    ({ name, rounding }) => {
      const contains = (outer, inner) => inner.top >= outer.top - rounding && inner.bottom <= outer.bottom + rounding && inner.left >= outer.left - rounding && inner.right <= outer.right + rounding;
      const windowBox = { top: 0, left: 0, bottom: innerHeight, right: innerWidth };
      const paneBoxes = (element) => {
        const boxes = [];
        for (let at = element.parentElement; at; at = at.parentElement) if (at.classList.contains('ui-scroll')) boxes.push(at.getBoundingClientRect());
        return boxes;
      };
      const palette = document.querySelector('[role="radiogroup"][aria-label="' + name + '"]');
      const groups = [...palette.querySelectorAll('.ui-palette-group')];
      const isInSight = (group) => {
        const row = group.querySelector('.ui-palette-row');
        const box = row.getBoundingClientRect();
        return contains(windowBox, box) && paneBoxes(row).every((pane) => contains(pane, box));
      };
      return groups.filter((group) => !isInSight(group)).map((group) => group.querySelector('.ui-palette-heading').textContent);
    },
    { name: paletteName, rounding: ROUNDING_PX },
  );

/** The screen's source, read to check where it takes its tables from. */
const SCREEN_SOURCE = path.join(__dirname, '..', '..', 'kit', 'map-make-show.js');
/** Kit models whose tables a configured maker replaces: the screen reads each only through its one maker value. */
const MAKER_READS = /Kit\.(mapMake|doors|light)\b/g;

/**
 * The lines of the screen's code (comments left out) that read the map maker, the doors or the light from Kit
 * directly. One is right: the line that takes the maker.
 * @returns {string[]}
 */
const directModelReads = () =>
  fs
    .readFileSync(SCREEN_SOURCE, 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\*|\/\*|\/\/)/.test(line))
    .filter((line) => (line.match(MAKER_READS) || []).length > 0)
    .map((line) => line.trim());

/** Whether two lists of byte values are the same, byte for byte. */
const isSameBytes = (first, second) => Array.isArray(first) && Array.isArray(second) && first.length === second.length && first.every((value, index) => value === second[index]);
/** The bytes a looker was sent in Play. */
const sentBytes = (page, lookerId) => page.evaluate((id) => Kit.mapMakeShow.sentBytes(id), lookerId);

/**
 * Whether the line of facts under the board is wholly in view: inside the window, and in no part of the page that
 * scrolls (where a fade or a scroll could hide it).
 * @returns {Promise<{inView: boolean, box: Object|null, inScroller: boolean}>}
 */
const factsInView = (page) =>
  page.evaluate((rounding) => {
    const line = document.querySelector('.mapmaker-facts');
    if (!line) return { inView: false, box: null, inScroller: false };
    const box = line.getBoundingClientRect();
    const inWindow = box.top >= -rounding && box.left >= -rounding && box.bottom <= innerHeight + rounding && box.right <= innerWidth + rounding && box.height > 0;
    const inScroller = Boolean(line.closest('.ui-scroll'));
    return { inView: inWindow && !inScroller, box: { top: Math.round(box.top), bottom: Math.round(box.bottom) }, inScroller };
  }, ROUNDING_PX);

/** What a looker was sent, read back from its bytes: canonical JSON in UTF-8. */
const sentView = (page, lookerId) => page.evaluate((id) => JSON.parse(new TextDecoder().decode(Uint8Array.from(Kit.mapMakeShow.sentBytes(id)))), lookerId);

/**
 * One act's button of the door panel, found by the act's own words whatever else is written inside it.
 * @returns {Promise<{enabled: boolean, words: string}|null>} null when the panel offers no such act
 */
const doorAct = (page, label) =>
  page.evaluate((wanted) => {
    const button = [...document.querySelectorAll('.mapmaker-door .ui-button')].find((element) => element.querySelector('.ui-button-text').textContent.trim() === wanted);
    return button ? { enabled: !button.disabled, words: button.textContent.replace(/\s+/g, ' ').trim() } : null;
  }, label);

/** The acts the door panel offers, by their own words, Done left out. */
const doorActs = (page) =>
  page.evaluate(() => [...document.querySelectorAll('.mapmaker-door .ui-button .ui-button-text')].map((text) => text.textContent.trim()).filter((words) => words !== 'Done'));

/** The names of the lights the Lights panel lists. */
const listedLights = (page) => page.evaluate(() => [...document.querySelectorAll('.mapmaker-light > span')].map((line) => line.textContent.split(':')[0].trim()));

/** The hint a row of the Make palette gives, by the row's words. */
const paletteHint = (page, label) =>
  page.evaluate((wanted) => {
    const row = [...document.querySelectorAll('.ui-palette-row')].find((element) => element.querySelector('.ui-palette-label').textContent === wanted);
    const hint = row ? row.querySelector('.ui-palette-hint') : null;
    return hint ? hint.textContent : null;
  }, label);

/**
 * How many cells a viewer sees now that one light of the map being played on lights, worked out on its own, lit.
 * @returns {Promise<number>}
 */
const cellsLitFor = (page, lightId, viewerId) =>
  page.evaluate(
    ({ id, viewer }) => {
      const state = Kit.mapMakeShow.state();
      const maker = Kit.mapMake;
      const board = maker.boardOf(state.played);
      const light = state.played.lights.find((row) => row.id === id);
      const levels = maker.light.levels(board, [{ ...light, isOn: true }], { blocksSight: (terrain) => terrain.blocksSight, edges: board.edges });
      return Array.from(levels).filter((level, index) => level > 0 && state.seen[viewer][index] === 1).length;
    },
    { id: lightId, viewer: viewerId },
  );

/** The store room door as the map being played on holds it. */
const storeDoorOf = (state) => state.played.doors.find((door) => door.id === 'store-door');

/** Open the box that holds the map as text, when it is shut. */
const openMapText = async (page, settle) => {
  const textBox = page.getByRole('textbox', { name: 'The map as text' });
  if (!(await textBox.isVisible())) {
    await page.getByRole('button', { name: 'The map as text' }).click();
    await settle();
  }
  return textBox;
};

/** What the screen says it shows. */
const readState = (page) => page.evaluate(() => Kit.mapMakeShow.state());
/** What the board is handed now. */
const readHanded = (page) => page.evaluate(() => Kit.mapMakeShow.handed());
/** The tile of one cell of the made map. */
const tileAt = (state, cell) => state.made.tiles[cell.y * state.made.w + cell.x];
/** Where a point of the board is in the window. */
const clientOf = (page, point) => page.evaluate((asked) => Kit.mapMakeShow.clientOf(asked), point);
const middleOf = (cell) => ({ x: cell.x + 0.5, y: cell.y + 0.5 });
const countOf = (mask) => mask.filter((value) => value === 1).length;
const isSameCell = (first, second) => first.x === second.x && first.y === second.y;

/** Tap the board at a point, as a person would with a mouse. */
const tapAt = async (page, settle, point) => {
  const at = await clientOf(page, point);
  await page.mouse.click(at.x, at.y);
  await settle(REDRAW_MS);
};

/** Drag across the board from the middle of one cell to the middle of another. */
const dragAcross = async (page, settle, from, to) => {
  const start = await clientOf(page, middleOf(from));
  const end = await clientOf(page, middleOf(to));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: DRAG_STEPS });
  await page.mouse.up();
  await settle(REDRAW_MS);
};

/** A palette's row by the words of its label. */
const paletteRow = (page, paletteName, label) =>
  page.locator('[role="radiogroup"][aria-label="' + paletteName + '"] .ui-palette-row').filter({ has: page.locator('.ui-palette-label').getByText(label, { exact: true }) });

/** Choose a palette row by its words, as a person would. */
const choose = async (page, settle, paletteName, label) => {
  await paletteRow(page, paletteName, label).click();
  await settle();
};

/** Press a button by its words. */
const press = async (page, settle, name) => {
  await page.getByRole('button', { name, exact: true }).click();
  await settle(REDRAW_MS);
};

/** The labels of a palette's rows that are marked chosen. */
const checkedLabels = (page, paletteName) =>
  page.evaluate((name) => [...document.querySelectorAll('[role="radiogroup"][aria-label="' + name + '"] [role="radio"][aria-checked="true"] .ui-palette-label')].map((label) => label.textContent), paletteName);

/** The words of the line that says what the last action did. */
const saidLine = (page) => page.evaluate(() => document.querySelector('.mapmaker-said').textContent.trim());

/**
 * What a viewer's board was handed that they may not know: ground handed on a cell they neither see nor remember,
 * ground missing where they do, and pieces handed on a cell they do not see now (their own piece aside).
 * @param {Object} handed   from readHanded
 * @param {Object} state    from readState
 * @param {string} viewerId
 * @returns {string[]} what is wrong; empty when nothing is
 */
const leaksFor = (handed, state, viewerId) => {
  const remembered = state.remembered[viewerId], seen = state.seen[viewerId];
  const map = state.played;
  const wrongCells = handed.cells.map((terrain, index) => ((terrain !== null) !== (remembered[index] === 1) ? index : -1)).filter((index) => index >= 0);
  const pieceCell = (pieceId) => {
    const light = map.lights.find((row) => 'light:' + row.id === pieceId);
    return light ? light.y * map.w + light.x : null;
  };
  const unseenPieces = handed.pieces.filter((pieceId) => pieceId !== viewerId && pieceCell(pieceId) !== null && seen[pieceCell(pieceId)] !== 1);
  const problems = [];
  if (wrongCells.length) problems.push(wrongCells.length + ' cells handed that are not what the viewer remembers, first ' + wrongCells.slice(0, NAMED_IN_A_FAILURE).join(', '));
  if (handed.cells.every((terrain) => terrain !== null)) problems.push('the whole map was handed');
  if (unseenPieces.length) problems.push('pieces on unseen ground: ' + unseenPieces.join(', '));
  return problems;
};

/** The words of the door panel, or null when it is shut. */
const doorPanelWords = (page) => page.evaluate(() => {
  const panel = document.querySelector('.mapmaker-door');
  return panel ? panel.textContent.replace(/\s+/g, ' ').trim() : null;
});
/** Whether a button with these exact words is shown and may be pressed. */
const isEnabled = (page, name) => page.getByRole('button', { name, exact: true }).isEnabled();

/**
 * Buttons of the screen smaller than a finger, and anything outside the board that reaches past the window's sides.
 * The board clips what it draws, so its own box is measured and not the names inside it.
 * @param {Object} page
 * @returns {Promise<{small: string[], outside: string[], pageWidth: number, windowWidth: number}>}
 */
const readSizes = (page) =>
  page.evaluate(
    ({ least, rounding }) => {
      const isShown = (element) => element.getClientRects().length > 0;
      const nameOf = (element, box) => (element.className || element.tagName) + ' ' + Math.round(box.left) + '..' + Math.round(box.right) + ' ' + Math.round(box.width) + 'x' + Math.round(box.height);
      // A row of a palette lying in its sideways pane may be scrolled out of the pane: it is measured, not its place.
      const small = [...document.querySelectorAll('.mapmaker-show .ui-button, .mapmaker-show .ui-palette-row')]
        .filter(isShown)
        .map((element) => ({ element, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width < least || box.height < least)
        .map(({ element, box }) => nameOf(element, box));
      const insideScroller = (element) => element.parentElement && element.parentElement.closest('.ui-scroll[data-axis="x"]');
      const outside = [...document.querySelectorAll('.mapmaker-show *')]
        .filter((element) => isShown(element) && !(element.parentElement && element.parentElement.closest('.ui-board')) && !insideScroller(element))
        .map((element) => ({ element, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.left < -rounding || box.right > innerWidth + rounding))
        .map(({ element, box }) => nameOf(element, box));
      return { small, outside, pageWidth: document.scrollingElement.scrollWidth, windowWidth: innerWidth };
    },
    { least: MIN_HIT_PX, rounding: ROUNDING_PX },
  );

/** Make: paint a cell, undo it, move the palette by keys, paint by a drag, and paste broken maps. */
const checkMake = async ({ page, check, shot, settle }) => {
  const start = await readState(page);
  const startHanded = await readHanded(page);
  await shot('start');
  check('the screen opens in Make on its made-up map', start.mode === 'make' && start.made.w === 17 && start.made.lights.length === 2 && start.made.doors.length === 2, [start.mode, start.made.w, start.made.lights.length]);
  check('the maker is handed every cell of the map', startHanded.cells.every((terrain) => terrain !== null), startHanded.cells.filter((terrain) => terrain === null).length);
  check('the line of words says something before the first tap', (await saidLine(page)).length > 0);
  const outOfSight = await groupsOutOfSight(page, PALETTES.make);
  check('the first row of every group of the palette shows without a scroll', outOfSight.length === 0, outOfSight);

  await choose(page, settle, PALETTES.make, WORDS.water);
  check('choosing Water marks Water, and only Water, as chosen', JSON.stringify(await checkedLabels(page, PALETTES.make)) === JSON.stringify([WORDS.water]), await checkedLabels(page, PALETTES.make));
  const before = tileAt(start, CELLS.painted);
  await tapAt(page, settle, middleOf(CELLS.painted));
  const painted = await readState(page);
  await shot('painted-water');
  check('tapping a cell with Water chosen lays water there', before === 'floor' && tileAt(painted, CELLS.painted) === 'water', [before, tileAt(painted, CELLS.painted)]);
  check('the line of words says what was painted', painted.said.includes('Water'), painted.said);
  const handedPainted = await readHanded(page);
  check('the board is handed the water', handedPainted.cells[CELLS.painted.y * painted.made.w + CELLS.painted.x] === 'water', handedPainted.cells[CELLS.painted.y * painted.made.w + CELLS.painted.x]);

  await press(page, settle, 'Undo');
  const undone = await readState(page);
  check('undo puts the cell back as it was', tileAt(undone, CELLS.painted) === before, tileAt(undone, CELLS.painted));
  await press(page, settle, 'Redo');
  check('redo lays the water again', tileAt(await readState(page), CELLS.painted) === 'water');

  // The arrow keys move the choice from the row in focus: Water, then Pit, the next row of the ground.
  await paletteRow(page, PALETTES.make, WORDS.water).focus();
  await page.keyboard.press('ArrowDown');
  await settle();
  const focusedLabel = await page.evaluate(() => (document.activeElement.querySelector('.ui-palette-label') || {}).textContent);
  check('an arrow key moves the choice and the focus to the next row', JSON.stringify(await checkedLabels(page, PALETTES.make)) === JSON.stringify([WORDS.pit]) && focusedLabel === WORDS.pit, [await checkedLabels(page, PALETTES.make), focusedLabel]);

  await choose(page, settle, PALETTES.make, WORDS.rough);
  await dragAcross(page, settle, CELLS.dragFrom, CELLS.dragTo);
  const dragged = await readState(page);
  await shot('dragged-rough');
  const crossed = Array.from({ length: CELLS.dragTo.x - CELLS.dragFrom.x + 1 }, (_unused, step) => tileAt(dragged, { x: CELLS.dragFrom.x + step, y: CELLS.dragFrom.y }));
  check('a drag with Rough ground chosen paints every cell it crosses', crossed.every((tile) => tile === 'rough'), crossed);

  await page.getByRole('button', { name: 'The map as text' }).click();
  await settle();
  const textBox = page.getByRole('textbox', { name: 'The map as text' });
  check('the map as text holds the map as it stands', JSON.stringify(JSON.parse(await textBox.inputValue()).tiles) === JSON.stringify(dragged.made.tiles));
  await textBox.fill('this is not a map');
  await press(page, settle, 'Use this text');
  const notJson = await readState(page);
  check('text that is not a map is refused in words', /not a map/.test(notJson.said) && /Nothing was changed/.test(notJson.said), notJson.said);
  check('and the map is as it was', JSON.stringify(notJson.made) === JSON.stringify(dragged.made));
  await textBox.fill(JSON.stringify({ w: 3, h: 2, tiles: ['floor'], walls: [], doors: [], lights: [], regions: [], art: [] }));
  await press(page, settle, 'Use this text');
  const badMap = await readState(page);
  await shot('paste-refused');
  check('a map that fails the checks is refused in words', /refused/.test(badMap.said) && /Nothing was changed/.test(badMap.said), badMap.said);
  check('and the map is as it was', JSON.stringify(badMap.made) === JSON.stringify(dragged.made));

  await checkWallAndFill({ page, check, shot, settle });
};

/** Make: a wall of a chosen kind on a chosen side, then a fill of one room and a fill of all joined ground. */
const checkWallAndFill = async ({ page, check, shot, settle }) => {
  await choose(page, settle, PALETTES.make, WORDS.wall);
  await choose(page, settle, PALETTES.side, WORDS.south);
  await choose(page, settle, PALETTES.kind, WORDS.window);
  const chosenOptions = [await checkedLabels(page, PALETTES.side), await checkedLabels(page, PALETTES.kind)];
  check('the side and the kind chosen are marked, one each', JSON.stringify(chosenOptions) === JSON.stringify([[WORDS.south], [WORDS.window]]), chosenOptions);
  const beforeWall = await readState(page);
  await tapAt(page, settle, middleOf(CELLS.wallAt));
  const walled = await readState(page);
  await shot('wall-window');
  const below = { x: CELLS.wallAt.x, y: CELLS.wallAt.y + 1 };
  const isTheWall = (wall) => wall.kind === 'window' && ((wall.x === CELLS.wallAt.x && wall.y === CELLS.wallAt.y && wall.side === 'south') || (wall.x === below.x && wall.y === below.y && wall.side === 'north'));
  check('a tap lays a window on the south side of the cell', walled.made.walls.length === beforeWall.made.walls.length + 1 && walled.made.walls.some(isTheWall), walled.made.walls.slice(-1));
  // The board keeps a boundary as the north side of the cell below it.
  const windowEdge = (await readHanded(page)).edges.find((edge) => edge.x === below.x && edge.y === below.y && edge.side === 'north');
  check('the window is handed to the board as an edge that stops a step and not sight', Boolean(windowEdge) && windowEdge.blocksMove && !windowEdge.blocksSight, windowEdge);
  await press(page, settle, 'Undo');

  await choose(page, settle, PALETTES.make, WORDS.water);
  await choose(page, settle, PALETTES.lay, WORDS.fillRoom);
  const beforeFill = await readState(page);
  const hall = roomCells(beforeFill, ROOMS.hall), corridor = roomCells(beforeFill, ROOMS.corridor);
  await tapAt(page, settle, middleOf(CELLS.fillFrom));
  const roomFilled = changedCells(beforeFill, await readState(page));
  await shot('fill-room');
  check('Fill a room lays the hall and nothing beyond it', roomFilled.length > 0 && roomFilled.every((index) => hall.has(index)), { painted: roomFilled.length, outsideTheHall: roomFilled.filter((index) => !hall.has(index)).slice(0, NAMED_IN_A_FAILURE) });
  await press(page, settle, 'Undo');

  await choose(page, settle, PALETTES.lay, WORDS.fillJoined);
  await tapAt(page, settle, middleOf(CELLS.fillFrom));
  const joinedFilled = changedCells(beforeFill, await readState(page));
  await shot('fill-joined');
  check('Fill all joined lays the hall and the corridor too', joinedFilled.length > roomFilled.length && [...corridor].every((index) => joinedFilled.includes(index)), { room: roomFilled.length, joined: joinedFilled.length, corridor: corridor.size });
  await press(page, settle, 'Undo');
  await choose(page, settle, PALETTES.lay, WORDS.brush);
  check('the map is back as it was before the wall and the fills', JSON.stringify((await readState(page)).made) === JSON.stringify(beforeWall.made));
  await checkRefusals({ page, check, settle });
};

/** Make: the eraser takes a name away; a light inside a wall and a room too small are refused; a hint gives the cost. */
const checkRefusals = async ({ page, check, settle }) => {
  const before = await readState(page);
  await choose(page, settle, PALETTES.make, WORDS.eraser);
  await tapAt(page, settle, middleOf(CELLS.erased));
  const erased = await readState(page);
  check('the eraser on a named room takes the name away', before.made.regions.some((region) => region.label === ROOMS.hall) && !erased.made.regions.some((region) => region.label === ROOMS.hall), [erased.said, erased.made.regions.map((region) => region.label)]);
  await press(page, settle, 'Undo');

  await choose(page, settle, PALETTES.make, WORDS.light);
  await tapAt(page, settle, middleOf(CELLS.inWall));
  const walledLight = await readState(page);
  check('a light is refused inside a wall, in words', walledLight.made.lights.length === before.made.lights.length && /cannot stand inside/.test(walledLight.said), [walledLight.made.lights.length, walledLight.said]);

  await choose(page, settle, PALETTES.make, WORDS.room);
  await dragAcross(page, settle, CELLS.smallRoomFrom, CELLS.smallRoomTo);
  const smallRoom = await readState(page);
  check('a room 2 cells a side is refused in words, and nothing is laid', JSON.stringify(smallRoom.made) === JSON.stringify(before.made) && /at least 3 cells a side/.test(smallRoom.said), smallRoom.said);

  const cost = await page.evaluate(() => Kit.mapMake.TILES.rough.moveCost);
  const roughHint = await paletteHint(page, WORDS.rough);
  check("rough ground's hint says what it costs to cross", cost > 1 && roughHint !== null && roughHint.includes('costs ' + cost + ' to cross'), [cost, roughHint]);
  check('the map is as it was after the refusals', JSON.stringify((await readState(page)).made) === JSON.stringify(before.made));
};

/** Play: who sees what, a door that needs a key, a lamp put out and lit, a door opened and shut. */
const checkPlay = async ({ page, check, shot, settle }) => {
  await press(page, settle, 'Play');
  const asMaker = await readHanded(page);
  await shot('play-maker');
  check('Play opens as the maker, who is handed every cell', (await readState(page)).mode === 'play' && asMaker.cells.every((terrain) => terrain !== null));
  const makerFacts = await factsInView(page);
  check('the line under the board says how many bytes were sent, and is wholly in view', makerFacts.inView && /Sent [\d,]+ bytes/.test(await page.evaluate(() => document.querySelector('.mapmaker-facts').textContent)), makerFacts);

  // The light sent is the sum sight was worked out with, on the cells seen now only.
  const scoutSent = await sentView(page, 'scout');
  const makerSent = await sentView(page, 'maker');
  const wrongLight = scoutSent.board.light.map((level, index) => ((scoutSent.board.seen[index] === 1 ? level !== makerSent.board.light[index] : level !== null) ? index : -1)).filter((index) => index >= 0);
  check('Scout is sent the real light of each cell Scout sees now, and no light elsewhere', scoutSent.board.seen.includes(1) && wrongLight.length === 0, wrongLight.slice(0, NAMED_IN_A_FAILURE));

  // The maker holds every key.
  await tapAt(page, settle, STORE_DOOR_POINT);
  const makerUnlock = await doorAct(page, 'Unlock');
  check('the maker, who holds every key, may unlock the store room door', makerUnlock !== null && makerUnlock.enabled, [makerUnlock, await doorPanelWords(page)]);
  await press(page, settle, 'Unlock');
  const makerUnlocked = storeDoorOf(await readState(page)).state;
  await press(page, settle, 'Lock');
  check('and unlocking it and locking it again leaves it as it was', makerUnlocked === 'shut' && storeDoorOf(await readState(page)).state === 'locked', makerUnlocked);
  await press(page, settle, WORDS.done);

  // A lamp that lights no cell Scout sees: what the maker does with it reaches Scout not at all.
  await dragAcross(page, settle, CELLS.lanternHome, CELLS.lanternFar);
  const lantern = (await readState(page)).played.lights.find((light) => light.id === 'store-lantern');
  const litForScout = await cellsLitFor(page, 'store-lantern', 'scout');
  check('the maker drags the store lantern to the far corner, from where it lights no cell Scout sees', lantern.x === CELLS.lanternFar.x && lantern.y === CELLS.lanternFar.y && litForScout === 0, [lantern, litForScout]);
  const scoutFirst = await sentBytes(page, 'scout');
  await press(page, settle, WORDS.putOutStore);
  const scoutAfterUnseen = await sentBytes(page, 'scout');
  check('a lamp that lights no cell Scout sees is put out without one byte Scout is sent changing', isSameBytes(scoutFirst, scoutAfterUnseen), [scoutFirst.length, scoutAfterUnseen.length]);
  await press(page, settle, WORDS.lightStore);
  await press(page, settle, WORDS.putOut);
  const scoutAfterSeen = await sentBytes(page, 'scout');
  check('an edit by the maker in Scout\'s sight changes the bytes Scout is sent', !isSameBytes(scoutFirst, scoutAfterSeen), [scoutFirst.length, scoutAfterSeen.length]);
  await press(page, settle, WORDS.lightAgain);
  await dragAcross(page, settle, CELLS.lanternFar, CELLS.lanternHome);

  await choose(page, settle, PALETTES.lookers, WORDS.guard);
  const guardState = await readState(page);
  const guardHanded = await readHanded(page);
  check("Guard's board is handed only what Guard sees or remembers", leaksFor(guardHanded, guardState, 'guard').length === 0, leaksFor(guardHanded, guardState, 'guard'));
  await tapAt(page, settle, STORE_DOOR_POINT);
  const guardDoor = await doorPanelWords(page);
  await shot('guard-no-key');
  check('pressing the store room door shows Guard the door as he was sent it: shut, not locked', guardDoor !== null && guardDoor.includes('Shut') && !guardDoor.includes('Locked'), guardDoor);
  check('the door panel tells Guard nothing of whether the door has a lock or a key', guardDoor !== null && !/Needs the key|has no lock/.test(guardDoor), guardDoor);
  const guardLock = await doorAct(page, 'Lock');
  check("a refused act gives its reason inside its own button, so it is read with it", guardLock !== null && !guardLock.enabled && /Guard cannot lock: holds no key/.test(guardLock.words), guardLock);
  await press(page, settle, WORDS.open);
  const guardTried = await readState(page);
  check('Guard, who holds no key, tries the door and is told in words that it is locked', /Guard cannot open .*locked/.test(guardTried.said) && storeDoorOf(guardTried).state === 'locked', [guardTried.said, storeDoorOf(guardTried).state]);

  await choose(page, settle, PALETTES.lookers, WORDS.scout);
  const scoutLit = await readState(page);
  const scoutHanded = await readHanded(page);
  await shot('scout');
  check('switching who looks while the door panel is open says it was closed', /door panel was closed/.test(scoutLit.said) && (await doorPanelWords(page)) === null, scoutLit.said);
  check("Scout's board is handed only what Scout sees or remembers", leaksFor(scoutHanded, scoutLit, 'scout').length === 0, leaksFor(scoutHanded, scoutLit, 'scout'));
  const scoutLights = await listedLights(page);
  check('Scout is listed only the lights Scout sees: the hall lamp, not the store lantern', JSON.stringify(scoutLights) === JSON.stringify(['The hall lamp']), scoutLights);

  await dragAcross(page, settle, CELLS.hallLamp, CELLS.besideHallLamp);
  const hallLamp = (await readState(page)).played.lights.find((light) => light.id === 'hall-lamp');
  check('Scout may not drag a light', hallLamp.x === CELLS.hallLamp.x && hallLamp.y === CELLS.hallLamp.y, hallLamp);
  await dragAcross(page, settle, CELLS.scoutStart, CELLS.unseenWall);
  const walked = await readState(page);
  check('Scout dropped on ground he does not see stays where he is, told nothing of what is there', isSameCell(walked.at.scout, CELLS.scoutStart) && walked.said === 'Scout walks only onto ground they see. They stay where they are.', [walked.at.scout, walked.said]);

  const litCount = countOf(scoutLit.seen.scout);
  await press(page, settle, WORDS.putOut);
  const dark = await readState(page);
  await shot('lamp-out');
  check('with the hall lamp out, Scout, who needs light, sees fewer cells', countOf(dark.seen.scout) < litCount, [litCount, countOf(dark.seen.scout)]);
  check("Scout's board is still handed only what Scout sees or remembers", leaksFor(await readHanded(page), dark, 'scout').length === 0);
  await tapAt(page, settle, HALL_DOOR_POINT);
  const rememberedDoor = await doorPanelWords(page);
  const rememberedActs = await doorActs(page);
  await shot('door-remembered');
  check('a door Scout only remembers offers no act, and says how it was last seen', rememberedDoor !== null && /last seen open/.test(rememberedDoor) && rememberedActs.length === 0, [rememberedDoor, rememberedActs]);
  await press(page, settle, WORDS.done);
  // Scout sees no lamp in the dark, so the maker lights it again.
  await choose(page, settle, PALETTES.lookers, WORDS.maker);
  await press(page, settle, WORDS.lightAgain);
  await choose(page, settle, PALETTES.lookers, WORDS.scout);
  check('lit again, Scout sees the same cells as before', countOf((await readState(page)).seen.scout) === litCount, [litCount, countOf((await readState(page)).seen.scout)]);

  await tapAt(page, settle, STORE_DOOR_POINT);
  check('Scout, who holds the key, may unlock the store room door', await isEnabled(page, 'Unlock'), await doorPanelWords(page));
  await press(page, settle, 'Unlock');
  await press(page, settle, 'Open');
  const open = await readState(page);
  const beyond = CELLS.beyondDoor.y * open.played.w + CELLS.beyondDoor.x;
  await shot('door-open');
  check('with the door open, Scout sees into the store room', open.seen.scout[beyond] === 1 && storeDoorOf(open).state === 'open', [open.seen.scout[beyond], open.said]);
  await press(page, settle, 'Shut');
  const shut = await readState(page);
  const shutHanded = await readHanded(page);
  await shot('door-shut');
  check('shutting the door cuts the store room from Scout\'s sight', shut.seen.scout[beyond] === 0 && countOf(shut.seen.scout) < countOf(open.seen.scout), [shut.seen.scout[beyond], countOf(open.seen.scout), countOf(shut.seen.scout)]);
  check('the line of words says what shutting the door did', /^Shut the store room door: .*Scout/.test(shut.said), shut.said);
  check('while Scout looks, the line of words says only what Scout learns', !shut.said.includes(WORDS.guard), shut.said);
  const shutFacts = await factsInView(page);
  check('after the door panel is used, the line of facts is still wholly in view', shutFacts.inView, shutFacts);
  check('what Scout saw beyond the door is handed only as remembered ground', shutHanded.cells[beyond] !== null && shutHanded.light[beyond] < SEEN_NOW_BRIGHTNESS, [shutHanded.cells[beyond], shutHanded.light[beyond]]);
};

/** The JSON of a map made in the page by Kit.mapMake, from a plain description. */
const mapJson = (page, made) =>
  page.evaluate(({ w, h, tile, door }) => {
    const maker = Kit.mapMake;
    const blank = maker.blank(w, h, tile);
    return JSON.stringify(door ? maker.doorAdded(blank, door) : blank);
  }, made);

/** Paste a map's text, use it, and press Play. @returns {Promise<Object>} the state after */
const pasteAndPlay = async (page, settle, text) => {
  const textBox = await openMapText(page, settle);
  await textBox.fill(text);
  await press(page, settle, 'Use this text');
  await press(page, settle, 'Play');
  return readState(page);
};

/** Pasted maps: smaller than the start cells, with no ground at all, and with a door whose key is named like a viewer. */
const checkPastedMaps = async ({ page, check, shot, settle }) => {
  for (const side of PASTED_SIDES) {
    await press(page, settle, 'Make');
    const played = await pasteAndPlay(page, settle, await mapJson(page, { w: side, h: side }));
    const handed = await readHanded(page);
    await shot('pasted-' + side);
    check('a pasted map ' + side + ' by ' + side + ', smaller than the start cells, is played on a board of its size', played.mode === 'play' && handed.w === side && handed.h === side && /^Play/.test(played.said), [played.mode, handed.w, handed.h, played.said]);
  }

  await press(page, settle, 'Make');
  const walled = await pasteAndPlay(page, settle, await mapJson(page, { w: 4, h: 4, tile: 'wall' }));
  const walledHanded = await readHanded(page);
  const playPressed = await page.getByRole('button', { name: 'Play', exact: true }).getAttribute('aria-pressed');
  await shot('pasted-no-ground');
  check('a map with no ground is refused for Play in words, and the screen stays in Make', walled.mode === 'make' && playPressed === 'false' && walledHanded.w === 4 && /no ground a viewer can stand on/.test(walled.said), [walled.mode, playPressed, walledHanded.w, walled.said]);

  // A door whose key is named "guard", like the Guard's id: holding no such key, he is sent it as shut.
  const door = { id: 'cell-door', x: 1, y: 1, side: 'east', state: 'locked', key: 'guard', label: 'the cell door' };
  const keyed = await pasteAndPlay(page, settle, await mapJson(page, { w: 5, h: 3, door }));
  const sentToGuard = await sentView(page, 'guard');
  const guardSees = sentToGuard.things.doors.find((row) => row.id === door.id);
  check('a door whose key is named like the Guard is sent to the Guard as shut', keyed.mode === 'play' && guardSees !== undefined && guardSees.state === 'shut', [keyed.mode, guardSees]);
};

/** A map of open floor on a grid, as the screen's text form: the made map with its grid named. */
const floorMapOn = (page, side, tilingId) =>
  page.evaluate(({ w, h, tiling }) => JSON.stringify(Kit.mapMake.blank({ w, h, ground: 'floor', tiling })), { w: side.w, h: side.h, tiling: tilingId });

/** The size of the blank maps the grid and picture checks work on, in cells (columns, rows). */
const HEX_MAP = { w: 8, h: 6 };
/** The cells a brush is tried on, and the three cells an alignment pairs with spots of the picture: not in a line. */
const HEX_CELLS = { painted: { x: 2, y: 2 }, anchors: [{ x: 1, y: 1 }, { x: 6, y: 1 }, { x: 3, y: 4 }] };
/** How many sides a hexagon has, and the words the grid's palette gives each grid. */
const HEXAGON_SIDES = 6;
const GRID_WORDS = { summary: 'Grid shape and background picture', pointy: 'Hexagons, point up', flat: 'Hexagons, flat side up', squares: 'Squares', lay: 'Lay a sample picture', align: 'Align it to the grid', take: 'Take the picture away' };
/** How far, in columns, the alignment test pairs each spot of the picture with a cell to the right of the one it lies on: the picture must move by this much. */
const SHIFT_COLUMNS = 1;
/** How far the aligned picture's place may differ from the shift asked for, in cells. */
const ALIGNED_SLACK = 0.05;

/**
 * Hexagons and a picture, pressed as a person would: the grid is switched to hexagons and the board follows, a wall
 * may stand on any of six sides, a brush paints the hexagon it is tapped on, a sample picture is laid and aligned to
 * the grid by three pairs of taps, and the buttons that does it are a finger wide on whatever size the window is.
 */
const checkHexAndPicture = async ({ page, check, shot, settle }) => {
  await press(page, settle, 'Make');
  const textBox = await openMapText(page, settle);
  await textBox.fill(await floorMapOn(page, HEX_MAP, 'square'));
  await press(page, settle, 'Use this text');
  const summary = page.getByText(GRID_WORDS.summary, { exact: true });
  if (!(await page.locator('[role="radiogroup"][aria-label="Grid shape"]').isVisible())) await summary.click();
  await settle();
  const squareState = await readState(page);
  check('a map starts on squares, and the grid palette says so', squareState.grid === 'square' && (await checkedLabels(page, 'Grid shape'))[0] === GRID_WORDS.squares, [squareState.grid, await checkedLabels(page, 'Grid shape')]);

  await choose(page, settle, 'Grid shape', GRID_WORDS.pointy);
  const pointy = await readState(page);
  const pointyHanded = await readHanded(page);
  await shot('hex-pointy-make');
  check('choosing hexagons with a point up changes the map and the board to that grid, in words', pointy.grid === 'hex-pointy' && pointyHanded.tiling === 'hex-pointy' && /hexagons/i.test(pointy.said), [pointy.grid, pointyHanded.tiling, pointy.said]);

  await choose(page, settle, PALETTES.make, WORDS.wall);
  const sideRows = await page.evaluate(() => [...document.querySelectorAll('[role="radiogroup"][aria-label="Which side"] .ui-palette-label')].map((label) => label.textContent));
  const expected = await page.evaluate(() => Kit.edges.sidesFor('hex-pointy').length);
  check('with a wall to lay on hexagons the side palette offers the six sides of a hexagon, not four', sideRows.length === HEXAGON_SIDES && expected === HEXAGON_SIDES, sideRows);
  const foreign = ['North', 'South'].filter((side) => sideRows.includes(side));
  check('the sides offered are the grid\'s own: a hexagon with a point up has no north side', foreign.length === 0, sideRows);

  await choose(page, settle, PALETTES.make, WORDS.water);
  await choose(page, settle, PALETTES.lay, WORDS.brush);
  const paintedAt = await page.evaluate((cell) => Kit.tiling.of('hex-pointy').centre(cell), HEX_CELLS.painted);
  const before = await readState(page);
  await tapAt(page, settle, paintedAt);
  const after = await readState(page);
  const changed = changedCells(before, after);
  check('tapping a hexagon with the brush paints that hexagon alone', changed.length === 1 && changed[0] === HEX_CELLS.painted.y * after.made.w + HEX_CELLS.painted.x, changed);
  await press(page, settle, 'Undo');

  await press(page, settle, GRID_WORDS.lay);
  const laid = await readState(page);
  await shot('hex-pointy-picture');
  check('a sample picture is laid on the map under the grid', laid.made.art.length === 1, laid.made.art);

  await press(page, settle, GRID_WORDS.align);
  const started = await readState(page);
  check('aligning begins at point 1 with nothing taken, in words', started.calibration !== null && started.calibration.pairs === 0 && /Point 1 of 3/.test(started.said), [started.calibration, started.said]);
  // Each spot is a point of the picture where a cell's middle lies; it is paired with the cell one column to the right, so the picture must move one column right.
  for (const cell of HEX_CELLS.anchors) {
    const [spot, target] = await page.evaluate(({ at, shift }) => [Kit.tiling.of('hex-pointy').centre(at), Kit.tiling.of('hex-pointy').centre({ x: at.x + shift, y: at.y })], { at: cell, shift: SHIFT_COLUMNS });
    await tapAt(page, settle, spot);
    await tapAt(page, settle, target);
  }
  const aligned = await readState(page);
  await shot('hex-pointy-aligned');
  check('three pairs of taps align the picture: the alignment ends and the maker is told', aligned.calibration === null && /aligned to the grid/.test(aligned.said), [aligned.calibration, aligned.said]);
  const art = aligned.made.art[0];
  check('the aligned picture has a finite place and size on the map', art !== undefined && [art.x, art.y, art.w, art.h].every(Number.isFinite) && art.w > 0 && art.h > 0, art);
  const laidArt = laid.made.art[0];
  check('the picture moved one column right and no more, and kept its size: it is where the three pairs say', art !== undefined && Math.abs(art.x - laidArt.x - SHIFT_COLUMNS) < ALIGNED_SLACK && Math.abs(art.y - laidArt.y) < ALIGNED_SLACK && Math.abs(art.w - laidArt.w) < ALIGNED_SLACK && Math.abs(art.h - laidArt.h) < ALIGNED_SLACK, [laidArt, art].map((row) => row && [row.x, row.y, row.w, row.h]));
  check('and it is the picture that was laid, not another', art !== undefined && art.id === laidArt.id && art.src === laidArt.src, art && art.id);

  await choose(page, settle, 'Grid shape', GRID_WORDS.flat);
  const flat = await readState(page);
  await shot('hex-flat-make');
  check('choosing hexagons with a flat side changes the grid again, and the picture is kept', flat.grid === 'hex-flat' && flat.made.art.length === 1, [flat.grid, flat.made.art.length]);
  const flatSides = await page.evaluate(() => Kit.edges.sidesFor('hex-flat'));
  check('the flat grid\'s sides are not the pointy grid\'s', flatSides.includes('north') && !flatSides.includes('east'), flatSides);

  const sizes = await readSizes(page);
  check('with the grid and picture panel open every button and palette row is a finger wide, and nothing is wider than the window', sizes.small.length === 0 && sizes.outside.length === 0, { small: sizes.small, outside: sizes.outside.slice(0, NAMED_IN_A_FAILURE) });

  await press(page, settle, GRID_WORDS.take);
  const taken = await readState(page);
  check('taking the picture away leaves the map with none', taken.made.art.length === 0, taken.made.art);
  await choose(page, settle, 'Grid shape', GRID_WORDS.squares);
  const back = await readState(page);
  check('switching back to squares returns the board to squares', back.grid === 'square' && (await readHanded(page)).tiling === 'square', back.grid);
};

module.exports = {
  screen: 'mapmaker',
  checks: async (context) => {
    const { page, check, settle } = context;
    await settle(REDRAW_MS);
    const reads = directModelReads();
    check('the screen reads the map maker, the doors and the light only through its one maker value', reads.length === 1 && reads[0].startsWith('const maker = Kit.mapMake'), reads.slice(0, NAMED_IN_A_FAILURE));
    await checkMake(context);
    await checkPlay(context);
    const sizes = await readSizes(page);
    check('every button and palette row is a finger wide', sizes.small.length === 0, sizes.small);
    check('nothing is wider than the window', sizes.outside.length === 0 && sizes.pageWidth <= sizes.windowWidth, { outside: sizes.outside.slice(0, NAMED_IN_A_FAILURE), pageWidth: sizes.pageWidth, windowWidth: sizes.windowWidth });
    await checkPastedMaps(context);
    await checkHexAndPicture(context);
  },
};
