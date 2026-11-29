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
 *        maker from one place; every button is a finger wide; nothing is wider than the window.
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
};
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
};

/** Play: who sees what, a door that needs a key, a lamp put out and lit, a door opened and shut. */
const checkPlay = async ({ page, check, shot, settle }) => {
  await press(page, settle, 'Play');
  const asMaker = await readHanded(page);
  await shot('play-maker');
  check('Play opens as the maker, who is handed every cell', (await readState(page)).mode === 'play' && asMaker.cells.every((terrain) => terrain !== null));
  const makerFacts = await factsInView(page);
  check('the line under the board says how many bytes were sent, and is wholly in view', makerFacts.inView && /Sent [\d,]+ bytes/.test(await page.evaluate(() => document.querySelector('.mapmaker-facts').textContent)), makerFacts);

  // The store room is behind a locked door and Scout has never seen it: what the maker does there reaches Scout not at all.
  const scoutFirst = await sentBytes(page, 'scout');
  await press(page, settle, WORDS.putOutStore);
  const scoutAfterUnseen = await sentBytes(page, 'scout');
  check('an edit by the maker where Scout has never seen leaves the bytes Scout is sent equal', isSameBytes(scoutFirst, scoutAfterUnseen), [scoutFirst.length, scoutAfterUnseen.length]);
  await press(page, settle, WORDS.lightStore);
  await press(page, settle, WORDS.putOut);
  const scoutAfterSeen = await sentBytes(page, 'scout');
  check('an edit by the maker in Scout\'s sight changes the bytes Scout is sent', !isSameBytes(scoutFirst, scoutAfterSeen), [scoutFirst.length, scoutAfterSeen.length]);
  await press(page, settle, WORDS.lightAgain);

  await choose(page, settle, PALETTES.lookers, WORDS.guard);
  const guardState = await readState(page);
  const guardHanded = await readHanded(page);
  check("Guard's board is handed only what Guard sees or remembers", leaksFor(guardHanded, guardState, 'guard').length === 0, leaksFor(guardHanded, guardState, 'guard'));
  await tapAt(page, settle, STORE_DOOR_POINT);
  const guardDoor = await doorPanelWords(page);
  await shot('guard-no-key');
  check('pressing the store room door shows Guard the door as he was sent it: shut, not locked', guardDoor !== null && guardDoor.includes('Shut') && !guardDoor.includes('Locked'), guardDoor);
  await press(page, settle, WORDS.open);
  const guardTried = await readState(page);
  const storeDoorNow = guardTried.played.doors.find((door) => door.id === 'store-door');
  check('Guard, who holds no key, tries the door and is told in words that it is locked', /Guard cannot open .*locked/.test(guardTried.said) && storeDoorNow.state === 'locked', [guardTried.said, storeDoorNow.state]);

  await choose(page, settle, PALETTES.lookers, WORDS.scout);
  const scoutLit = await readState(page);
  const scoutHanded = await readHanded(page);
  await shot('scout');
  check("Scout's board is handed only what Scout sees or remembers", leaksFor(scoutHanded, scoutLit, 'scout').length === 0, leaksFor(scoutHanded, scoutLit, 'scout'));
  const litCount = countOf(scoutLit.seen.scout);
  await press(page, settle, WORDS.putOut);
  const dark = await readState(page);
  await shot('lamp-out');
  check('with the hall lamp out, Scout, who needs light, sees fewer cells', countOf(dark.seen.scout) < litCount, [litCount, countOf(dark.seen.scout)]);
  check("Scout's board is still handed only what Scout sees or remembers", leaksFor(await readHanded(page), dark, 'scout').length === 0);
  await press(page, settle, WORDS.lightAgain);
  check('lit again, Scout sees the same cells as before', countOf((await readState(page)).seen.scout) === litCount, [litCount, countOf((await readState(page)).seen.scout)]);

  await tapAt(page, settle, STORE_DOOR_POINT);
  check('Scout, who holds the key, may unlock the store room door', await isEnabled(page, 'Unlock'), await doorPanelWords(page));
  await press(page, settle, 'Unlock');
  await press(page, settle, 'Open');
  const open = await readState(page);
  const beyond = CELLS.beyondDoor.y * open.played.w + CELLS.beyondDoor.x;
  await shot('door-open');
  check('with the door open, Scout sees into the store room', open.seen.scout[beyond] === 1 && open.played.doors.find((door) => door.id === 'store-door').state === 'open', [open.seen.scout[beyond], open.said]);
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
  },
};
