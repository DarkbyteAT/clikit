#!/usr/bin/env node
/**
 * Board tests in a real browser: what a pure unit test cannot see of kit/ui/board.js, on the board screen
 * (kit/board-show.js), driven the way a person would (mouse, keys, fingers) and checked on the pixels.
 *
 * Owns:  the checks that the screen opens from its documented address, that a drag, a key and two fingers do
 *        what the contract says, that a player's canvas holds nothing of unseen ground, that the fog's edge
 *        never departs in hue from the ground and the page behind it, and that a colour handed in as a key of
 *        the page's palette is the colour painted.
 * Does not own: the pure rules (tools/test-kit.js covers camera, geometry, picture, gestures and the sample).
 *
 *   node tools/test-board.js                 run every check (one headless browser; waits for a machine-wide slot)
 *   node tools/test-board.js --shots <dir>   also save pictures of the states it passes through
 *
 * Exit code 1 when any check fails. A check prints ok or FAIL with what was seen.
 */
'use strict';

const path = require('path');
const { openArcade } = require('./dev/browser');

/** The window the checks run in, CSS pixels: a desktop, so both seats' boards are in view with room around them. */
const WINDOW = { width: 1440, height: 900 };
/** Real milliseconds for a seat change, a glide or a render to land on a loaded machine. */
const SETTLE_MS = 900;
/** How far a painted channel may sit from the colour asked for and still be that colour (smoothing, rounding). */
const CHANNEL_SLACK = 6;
/** Samples taken across the fog's edge, and how much bluer than the void one may be before it is a hue of its own. */
const EDGE_SAMPLES = 40;
const BLUE_SLACK = 2;
/** What the sample scene hands each seat: the pieces a player is sent, and all of them. */
const PIECES = { player: 9, gameMaster: 12 };
/** The drag of a piece: how many cells east, in how many mouse moves, and how close to the cell it must land (CSS pixels). */
const DRAG = { cells: 2, steps: 8, slack: 3 };
/** The pan tried on a piece that is not the player's: how far the hand goes, CSS pixels, and how close the board must follow. */
const PAN = { x: 60, y: 10, slack: 4 };
/** Two fingers on the board, CSS pixels from its corner: where each starts, how far each then moves apart, in steps of how many pixels. */
/** Where the note is placed: this many cells south of Wren, on the open floor of the nave's door. */
const NOTE_CELLS_SOUTH = 5;
const PINCH = { first: { id: 11, x: 600 }, second: { id: 12, x: 700 }, y: 700, spread: 100, step: 10 };

const args = process.argv.slice(2);
const shotsDir = args.includes('--shots') ? path.resolve(args[args.indexOf('--shots') + 1]) : null;
const failures = [];
/** Records one check. */
const check = (name, passed, seen = '') => {
  if (!passed) failures.push(name);
  console.log('  ' + (passed ? 'ok  ' : 'FAIL') + ' ' + name + (passed || seen === '' ? '' : ' (saw: ' + JSON.stringify(seen) + ')'));
};

/**
 * Runs in the page: the pixel of one of the board's canvases under a point of the board, found from where a
 * known piece stands so the test needs nothing the board does not show.
 */
const pixelUnder = ([canvasName, anchorId, anchorAt, point]) => {
  const root = document.querySelector('.ui-board');
  const cell = parseFloat(root.style.getPropertyValue('--board-cell'));
  const piece = root.querySelector('[data-piece="' + anchorId + '"]').getBoundingClientRect();
  const box = root.getBoundingClientRect();
  const x = piece.left + piece.width / 2 - box.left + (point.x - anchorAt.x) * cell;
  const y = piece.top + piece.height / 2 - box.top + (point.y - anchorAt.y) * cell;
  const canvas = root.querySelector('.ui-board-' + canvasName);
  const ratio = canvas.width / box.width;
  return Array.from(canvas.getContext('2d').getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data);
};
/** Runs in the page: where a piece's middle is, in the window. */
const middleOf = (id) => {
  const box = document.querySelector('.ui-board [data-piece="' + id + '"]').getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, cell: parseFloat(document.querySelector('.ui-board').style.getPropertyValue('--board-cell')) };
};
/** Runs in the page: a colour of the board's tokens as three bytes. */
const tokenBytes = (token) => (Kit.boardDraw.palette(document.querySelector('.ui-board'))[token].match(/[\d.]+/g) || []).slice(0, 3).map(Number);
const isNear = (pixel, colour, slack = CHANNEL_SLACK) => colour.every((channel, index) => Math.abs(pixel[index] - channel) <= slack);

async function main() {
  const session = await openArcade({ size: WINDOW });
  const { page } = session;
  const settle = () => page.waitForTimeout(SETTLE_MS);
  const state = () => page.evaluate(() => Kit.boardShow.state());
  const shot = async (name) => shotsDir && page.screenshot({ path: path.join(shotsDir, name + '.png') });
  /** Wren's middle, as a board point: where the sample put her, until the drag below moves her two cells east. */
  let wrenAt = { x: 10.5, y: 9.5 };
  const under = (canvasName, point) => page.evaluate(pixelUnder, [canvasName, 'wren', wrenAt, point]);
  try {
    // ---- the documented address opens the screen, on the seat it names
    await page.goto(page.url().split('?')[0] + '?play=board&seat=ann', { waitUntil: 'load' });
    // As tools/dev/browser.js does for the first load: the bloom pass of the 3D layer behind every screen is
    // seconds a frame in a software renderer, and input waits on frames.
    await page.evaluate(() => Kit.post_ && Kit.post_.disable());
    await settle();
    await settle();
    const opened = await state();
    check('the address ?play=board&seat=ann opens the board on the player\'s seat', opened && opened.seat === 'ann' && opened.pieces === PIECES.player, opened);
    const voidColour = await page.evaluate(tokenBytes, '--board-void');

    // ---- a player's canvas holds nothing of ground she has not seen
    const unseen = await under('under', { x: 20.5, y: 10.5 });
    check('ground a player has not seen is painted as the void and nothing else', isNear(unseen, voidColour, 0), { unseen, voidColour });
    const lit = await under('under', { x: 11.5, y: 8.5 });
    check('ground she stands on is painted', lit[0] + lit[1] + lit[2] > 3 * (voidColour[0] + voidColour[1] + voidColour[2]), lit);

    // ---- the fog's edge: no hue of its own between the ground and the page behind it
    const across = async () => {
      const samples = [];
      for (let index = 0; index <= EDGE_SAMPLES; index++) samples.push(await under('under', { x: 15.2 + (3.6 * index) / EDGE_SAMPLES, y: 9.5 }));
      return samples;
    };
    const bluest = (samples) => Math.max(...samples.map((pixel) => pixel[2] - pixel[0]));
    const voidBlue = voidColour[2] - voidColour[0];
    const edge = await across();
    check('across the fog\'s edge no pixel is bluer than the void it fades into', bluest(edge) <= voidBlue + BLUE_SLACK, { bluest: bluest(edge), voidBlue });
    check('and the fog ends in the void exactly', isNear(edge[edge.length - 1], voidColour, 0), edge[edge.length - 1]);
    // The same measure must go red when the fog is given a hue of its own: otherwise it proves nothing.
    await page.evaluate(() => document.body.style.setProperty('--board-fog', '#0a1440'));
    await settle();
    const tinted = await across();
    check('the measure sees a fog of another hue (negative control)', bluest(tinted) > voidBlue + BLUE_SLACK, { bluest: bluest(tinted), voidBlue });
    await page.evaluate(() => document.body.style.removeProperty('--board-fog'));
    await settle();

    // ---- a drag moves her own piece, and the page's answer stands
    const wren = await page.evaluate(middleOf, 'wren');
    await page.mouse.move(wren.x, wren.y);
    await page.mouse.down();
    for (let step = 1; step <= DRAG.steps; step++) await page.mouse.move(wren.x + (DRAG.cells * wren.cell * step) / DRAG.steps, wren.y);
    await shot('board-drag');
    await page.mouse.up();
    await settle();
    const moved = await state();
    check('dragging Wren two cells reports the move with its distance', /^Wren moved 10 ft/.test(moved.report), moved.report);
    const landed = await page.evaluate(middleOf, 'wren');
    check('and she stands where she was put', Math.abs(landed.x - (wren.x + DRAG.cells * wren.cell)) < DRAG.slack, { from: wren.x, to: landed.x });
    wrenAt = { x: wrenAt.x + DRAG.cells, y: wrenAt.y };
    const foe = await page.evaluate(middleOf, 'warden');
    await page.mouse.move(foe.x, foe.y);
    await page.mouse.down();
    await page.mouse.move(foe.x + PAN.x / 2, foe.y + PAN.y / 2);
    await page.mouse.move(foe.x + PAN.x, foe.y + PAN.y);
    await page.mouse.up();
    await settle();
    const after = await page.evaluate(middleOf, 'warden');
    check('a piece that is not hers is not dragged: the board pans under the hand', Math.abs(after.x - (foe.x + PAN.x)) < PAN.slack && !/Bone Warden moved/.test((await state()).report), { before: foe.x, after: after.x });

    // ---- keys: the fit key, and a cell cursor that is read out
    await page.focus('.ui-board');
    await page.keyboard.press('0');
    await settle();
    const fitted = await state();
    check('the 0 key fits what she has seen', Math.abs(fitted.camera.zoom - opened.camera.zoom) < 0.01, { zoom: fitted.camera.zoom, was: opened.camera.zoom });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await settle();
    const said = await page.evaluate(() => document.querySelector('.ui-board [aria-live]').textContent);
    check('arrow keys walk a cell cursor and the cell is read out', /^Column \d+, row \d+\./.test(said), said);
    const names = await page.evaluate(() => Array.from(document.querySelectorAll('.ui-board [data-piece]')).map((piece) => piece.getAttribute('aria-label')));
    check('every piece is a named button', names.length === PIECES.player && names.includes('Wren, their turn') && names.includes('Gloom Bat, height +15'), names);

    // ---- two fingers zoom about the point between them
    const before = (await state()).camera.zoom;
    await page.evaluate(({ first, second, y, spread, step }) => {
      const root = document.querySelector('.ui-board'), box = root.getBoundingClientRect();
      const send = (type, finger, x) => root.dispatchEvent(new PointerEvent(type, { pointerId: finger.id, pointerType: 'touch', isPrimary: finger === first, clientX: box.left + x, clientY: box.top + y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
      send('pointerdown', first, first.x);
      send('pointerdown', second, second.x);
      for (let apart = step; apart <= spread; apart += step) {
        send('pointermove', first, first.x - apart);
        send('pointermove', second, second.x + apart);
      }
      send('pointerup', first, first.x - spread);
      send('pointerup', second, second.x + spread);
    }, PINCH);
    await settle();
    const pinched = (await state()).camera.zoom;
    check('two fingers moving apart zoom in, by about how far they spread', pinched > before * 2 && pinched < before * 4, { before, pinched });
    await page.keyboard.press('0');
    await settle();

    // ---- a colour handed in as a key of the page's palette is the colour painted; a ping with no time lives
    const di = await page.evaluate(() => Kit.boardShow.people.find((person) => person.id === 'di').colour.match(/[0-9a-f]{2}/gi).map((pair) => parseInt(pair, 16)));
    await page.evaluate(() => Kit.boardShow.ping('di', { x: 12.5, y: 12.5 }, false));
    await page.waitForTimeout(300);
    const dot = await under('over', { x: 12.5, y: 12.5 });
    check('a ping given a palette key and no time is drawn at once, in that person\'s colour', isNear(dot, di, 40) && dot[3] > 200, { dot, di });
    await shot('board-ping');

    // ---- the game master's board: no box where the fog ends and the page begins
    await page.evaluate(() => Kit.boardShow.set({ seat: 'gm' }));
    await settle();
    await settle();
    const gm = await state();
    check('the game master is handed every piece', gm.pieces === PIECES.gameMaster, gm.pieces);
    const rim = [];
    for (const x of [25.7, 26.2, 26.7, 27.2, 27.9]) rim.push(await under('under', { x, y: -0.6 }));
    const outside = rim.slice(1);
    check('off the board the canvas is the void exactly, with no box where the fog stops', outside.every((pixel) => isNear(pixel, voidColour, 0)), { outside, voidColour });
    await shot('board-gm');

    // ---- words typed on the rail are placed with a tap, and typing them changes no tool
    await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'draw', shape: 'text', colour: '#e8b65a', layer: 'shared' } }));
    await settle();
    await page.focus('.ui-board-tools-words');
    await page.keyboard.type('dead end');
    await settle();
    check('letters typed into the note field are letters, not tool keys', (await state()).tool === 'draw', (await state()).tool);
    const from = await page.evaluate(middleOf, 'wren');
    await page.mouse.click(from.x, from.y + NOTE_CELLS_SOUTH * from.cell);
    await settle();
    check('a tap with words in hand places them on the board', (await state()).report === 'Wrote "dead end"', (await state()).report);
    await shot('board-note');
    await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'select' } }));

    // ---- stillness when asked for
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await settle();
    const still = await page.evaluate(() => getComputedStyle(document.querySelector('.ui-board [data-piece="wren"] .ui-board-piece-halo')).animationName);
    check('reduced motion stops the halo beating', still === 'none', still);
    await shot('board-still');
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    check('no page error and no console error', session.errors.length === 0, session.errors);
  } finally {
    await session.close();
  }
  console.log(failures.length ? 'BOARD TESTS FAILED: ' + failures.length : 'board tests passed');
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
