#!/usr/bin/env node
/**
 * Board tests in a real browser: what a pure unit test cannot see of kit/ui/board.js, on the board screen
 * (kit/board-show.js), driven the way a person would (mouse, keys, fingers) and checked on the pixels.
 *
 * Owns:  the checks that the screen opens from its documented address, that a drag, a key and two fingers do
 *        what the contract says, that a player's canvas holds nothing of unseen ground, that the fog's edge
 *        never departs in hue from the ground and the page behind it, and that a colour handed in as a key of
 *        the page's palette is the colour painted; and, on a board the test mounts itself, that a name label
 *        takes no tap and covers no neighbour, that a label stays out from under a panel, that a phone's first
 *        view is the whole board between its panels, how a creature last seen is drawn, and that a passing
 *        effect shows over its piece and then goes.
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
/** Real milliseconds after which a passing effect on a piece is over, with room to spare (Kit.boardPicture.PIECE_EFFECT.lifeMs is 1600). */
const EFFECT_LIFE_MS = 2200;
/** How far a painted channel may sit from the colour asked for and still be that colour (smoothing, rounding). */
const CHANNEL_SLACK = 6;
/** Samples taken across the fog's edge, and how much bluer than the void one may be before it is a hue of its own. */
const EDGE_SAMPLES = 40;
const BLUE_SLACK = 2;
/** What the sample scene hands each seat: the pieces a player is sent (one of them as she last saw it), and all of them. */
const PIECES = { player: 10, gameMaster: 12 };
/** The drag of a piece: how many cells east, in how many mouse moves, and how close to the cell it must land (CSS pixels). */
const DRAG = { cells: 2, steps: 8, slack: 3 };
/** The pan tried on a piece that is not the player's: how far the hand goes, CSS pixels, and how close the board must follow. */
const PAN = { x: 60, y: 10, slack: 4 };
/** Where the note is placed: this many cells south of Wren, on the open floor of the nave's door. */
const NOTE_CELLS_SOUTH = 5;
/** Two fingers on the board, CSS pixels from its corner: where each starts, how far each then moves apart, in steps of how many pixels; and how many times larger the cells must then be (fingers 100 apart end 300 apart). */
const PINCH = { first: { id: 11, x: 600 }, second: { id: 12, x: 700 }, y: 700, spread: 100, step: 10, grows: { least: 2, most: 4 } };

/**
 * A board mounted by the test itself, over the screen, with props it knows: what the checks of one prop at a
 * time are made on. The map is open floor with one crate; a letter is a row of Kit.boardSample.TERRAIN.
 */
const BARE = {
  /** Where it is mounted in the window, CSS pixels: a desktop's worth, and a phone's. */
  desk: { left: 300, top: 120, width: 800, height: 600 },
  phone: { left: 500, top: 40, width: 390, height: 780 },
  map: ['............', '............', '............', '............', '..c.........', '............', '............', '............'],
  pieces: [
    { id: 'above', x: 5, y: 3, name: 'Wren', colour: '#4fd1c5' },
    { id: 'below', x: 5, y: 4, name: 'Bram', colour: '#f6ad55' },
    { id: 'by-crate', x: 2, y: 3, name: 'Tamsin', colour: '#7ddc8a' },
    { id: 'alone', x: 2, y: 6, name: 'Isolde', colour: '#b794f4' },
    { id: 'gone', x: 9, y: 2, name: 'Cinder Wisp', colour: '#e05252', states: ['remembered'] },
  ],
  /** Colours no token of the board is near, so a painted pixel of one can only be what the test handed in. */
  palette: { 'seat-green': '#00ff00', 'seat-blue': '#0000ff' },
  /** The panel the label checks pretend covers the right of the board, CSS pixels, and how far under it the cursor is put. */
  panel: 300,
  underPanel: 150,
  /** Room left for the cursor's arrowhead, CSS pixels: what is counted as its name begins past it. */
  arrowRoom: 20,
  /** The rows of the board's box searched for that name, CSS pixels from its top: the cursor is put at its middle, 300. */
  labelRows: { from: 260, to: 380 },
  /** The box searched for the words of an effect, CSS pixels round the top of its piece's disc. */
  effectBox: { side: 40, above: 70, below: 60 },
  /** The panels of the phone checks, CSS pixels: a title above, a rail below, then a taller sheet below. */
  phoneInsets: { top: 150, bottom: 110 },
  tallerInsets: { top: 150, bottom: 300 },
  /** A floor on the zoom that the whole map does not fit above on a phone, pixels a cell. */
  floor: 40,
};
/** A canvas pixel counts as painted solid from this alpha, and a channel as "on" or "off" past these. */
const SOLID_ALPHA = 200, CHANNEL_ON = 200, CHANNEL_OFF = 90;
/** Where a pixel's alpha is among its four bytes. */
const ALPHA = 3;
/** Lit ground is at least this many times as bright as the void. */
const LIT_TIMES_VOID = 3;
/** How far a channel of a ping's dot may sit from its person's colour: the dot is drawn over moving rings. */
const PING_SLACK = 40;
/** Real milliseconds for one paint to land after a prop changes. */
const BRIEF_MS = 300;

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
/**
 * Runs in the page: mounts the bare board (see BARE) in a box of the window and keeps, on `window.bare`, the
 * signals its props are read from, every intent it reports and its handle.
 */
const mountBare = ([box, bare, props]) => {
  const { html, mount, signal, Board } = Kit.ui;
  if (window.bare) window.bare.dispose();
  const host = document.createElement('div');
  host.id = 'bare-board';
  host.style.cssText = 'position: fixed; z-index: 50; left: ' + box.left + 'px; top: ' + box.top + 'px; width: ' + box.width + 'px; height: ' + box.height + 'px;';
  document.body.appendChild(host);
  const board = Kit.grid(bare.map[0].length, bare.map.length, { fill: (x, y) => Kit.boardSample.TERRAIN[bare.map[y][x]] });
  const given = { board, pieces: bare.pieces, palette: bare.palette, can: { movePieces: 'all' }, selected: null, insets: {}, cursors: [], effects: [], zoomLimits: undefined, ...props };
  const signals = Object.fromEntries(Object.entries(given).map(([name, value]) => [name, signal(value)]));
  const intents = [];
  const kept = { signals, intents, handle: null, dispose: () => {} };
  const mounted = mount(html`<${Board} ...${signals} onIntent=${(intent) => intents.push(intent)} onReady=${(handle) => (kept.handle = handle)} />`, host);
  kept.dispose = () => {
    mounted.dispose();
    host.remove();
  };
  window.bare = kept;
};
/** Runs in the page: hands the bare board new values for some props. */
const setBare = (props) => Object.entries(props).forEach(([name, value]) => (window.bare.signals[name].value = value));
/** Runs in the page: where things of the bare board are in the window: each piece's disc and name label, with the class that says where the name sits. */
const bareLayout = () =>
  Object.fromEntries(
    Array.from(document.querySelectorAll('#bare-board [data-piece]')).map((element) => {
      const box = (rect) => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
      const name = element.querySelector('.ui-board-piece-name');
      const place = Array.from(element.classList).find((entry) => entry.startsWith('is-name-'));
      return [element.dataset.piece, { disc: box(element.getBoundingClientRect()), name: box(name.getBoundingClientRect()), place, words: name.textContent, spoken: element.getAttribute('aria-label'), opacity: Number(getComputedStyle(element).opacity) }];
    })
  );
/**
 * Runs in the page: counts the pixels of the bare board's top canvas, inside a box of the window, that are
 * painted solid and match a rule ('dark': a label's plate; 'green', 'blue': the test's own palette).
 */
const countOver = ([area, rule, solid, on, off]) => {
  const canvas = document.querySelector('#bare-board .ui-board-over'), box = canvas.getBoundingClientRect(), ratio = canvas.width / box.width;
  const left = Math.max(0, Math.round((area.left - box.left) * ratio)), top = Math.max(0, Math.round((area.top - box.top) * ratio));
  const width = Math.min(canvas.width - left, Math.round((area.right - area.left) * ratio)), height = Math.min(canvas.height - top, Math.round((area.bottom - area.top) * ratio));
  if (width <= 0 || height <= 0) return 0;
  const data = canvas.getContext('2d').getImageData(left, top, width, height).data;
  const RULES = {
    dark: (red, green, blue) => red < off && green < off && blue < off,
    green: (red, green, blue) => green > on && red < off && blue < off,
    blue: (red, green, blue) => blue > on && red < off && green < off,
  };
  let count = 0;
  // Four bytes a pixel: red, green, blue, then how solid it is.
  const BYTES_A_PIXEL = 4, ALPHA_BYTE = 3;
  for (let index = 0; index < data.length; index += BYTES_A_PIXEL) if (data[index + ALPHA_BYTE] >= solid && RULES[rule](data[index], data[index + 1], data[index + 2])) count += 1;
  return count;
};
/** Runs in the page: a colour of the board's tokens as three bytes. */
const tokenBytes = (token) => {
  const COLOUR_CHANNELS = 3;
  return (Kit.boardDraw.palette(document.querySelector('.ui-board'))[token].match(/[\d.]+/g) || []).slice(0, COLOUR_CHANNELS).map(Number);
};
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
    const brightness = (pixel) => pixel[0] + pixel[1] + pixel[2];
    check('ground she stands on is painted', brightness(lit) > LIT_TIMES_VOID * brightness(voidColour), lit);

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
    check('two fingers moving apart zoom in, by about how far they spread', pinched > before * PINCH.grows.least && pinched < before * PINCH.grows.most, { before, pinched });
    await page.keyboard.press('0');
    await settle();

    // ---- a colour handed in as a key of the page's palette is the colour painted; a ping with no time lives
    const di = await page.evaluate(() => Kit.boardShow.people.find((person) => person.id === 'di').colour.match(/[0-9a-f]{2}/gi).map((pair) => parseInt(pair, 16)));
    await page.evaluate(() => Kit.boardShow.ping('di', { x: 12.5, y: 12.5 }, false));
    await page.waitForTimeout(BRIEF_MS);
    const dot = await under('over', { x: 12.5, y: 12.5 });
    check('a ping given a palette key and no time is drawn at once, in that person\'s colour', isNear(dot, di, PING_SLACK) && dot[ALPHA] > SOLID_ALPHA, { dot, di });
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

    // ---- for the eyes: something lands on three pieces of the screen's own board
    await page.evaluate(() => [['warden', 'hit', '-7'], ['wren', 'miss'], ['bram', 'heal', '+6']].forEach((blow) => Kit.boardShow.land(...blow)));
    await page.waitForTimeout(BRIEF_MS);
    await shot('board-effects');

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

    // ---- a board of the test's own, one prop at a time
    const count = (area, rule) => page.evaluate(countOver, [area, rule, SOLID_ALPHA, CHANNEL_ON, CHANNEL_OFF]);
    const bare = (expression) => page.evaluate(expression);
    const meets = (first, second) => first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom;
    await page.evaluate(mountBare, [BARE.desk, BARE, {}]);
    await settle();
    const layout = await page.evaluate(bareLayout);

    // (a) a name label never takes a tap meant for the ground under it
    const label = layout.alone.name, tapAt = { x: (label.left + label.right) / 2, y: (label.top + label.bottom) / 2 };
    const hitElement = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y).closest('[data-piece]'), tapAt);
    await page.mouse.click(tapAt.x, tapAt.y);
    await settle();
    const tapped = await bare(() => window.bare.intents.filter((intent) => intent.type === 'cellChosen' || intent.type === 'pieceChosen'));
    check('a tap on a name label goes to the ground under it, not to the piece', !hitElement && tapped.length === 1 && tapped[0].type === 'cellChosen' && tapped[0].x === 2 && tapped[0].y === 7, { hitElement, tapped });

    // (b) a name sits where it covers no neighbour and no object
    check('a name with a piece below it sits above', layout.above.place === 'is-name-above' && !meets(layout.above.name, layout.below.disc), layout.above);
    check('a name with an object below it sits above', layout['by-crate'].place === 'is-name-above', layout['by-crate'].place);
    check('a name with room below sits below, and no name lies on any other piece', layout.alone.place === 'is-name-below' && Object.keys(layout).every((id) => Object.keys(layout).every((other) => other === id || !meets(layout[id].name, layout[other].disc))), layout.alone.place);

    // (e) last seen, not seen now: faded, said in words, and drawn above the dark
    const aboveDark = await bare(() => {
      const root = document.querySelector('#bare-board .ui-board'), piece = root.querySelector('[data-piece="gone"]');
      const follows = (canvas) => !!(root.querySelector(canvas).compareDocumentPosition(piece) & Node.DOCUMENT_POSITION_FOLLOWING);
      return follows('.ui-board-under') && follows('.ui-board-light');
    });
    check('a creature last seen is faded, says so beside its name and to a screen reader, and is drawn above the fog and the light', layout.gone.opacity < 1 && /last seen/.test(layout.gone.words) && /last seen here/.test(layout.gone.spoken) && aboveDark, layout.gone);

    // (c) a label keeps inside the room the panels leave
    const deskRight = BARE.desk.left + BARE.desk.width, bandRight = deskRight - BARE.panel;
    const putCursor = async (insets) => {
      await page.evaluate(setBare, { insets });
      await settle();
      await page.evaluate((fromRight) => {
        const box = document.querySelector('#bare-board').getBoundingClientRect();
        window.bare.signals.cursors.value = [{ owner: 'cy', name: 'Cyprian the Careful', colour: 'seat-green', ...window.bare.handle.toBoard(box.right - fromRight, box.top + box.height / 2) }];
      }, BARE.underPanel);
      await settle();
    };
    // Under the panel, to the right of the cursor's own arrowhead (which is where it is, panel or no panel).
    const underPanel = { left: deskRight - BARE.underPanel + BARE.arrowRoom, top: BARE.desk.top + BARE.labelRows.from, right: deskRight, bottom: BARE.desk.top + BARE.labelRows.to };
    const inBand = { left: BARE.desk.left, top: BARE.desk.top + BARE.labelRows.from, right: bandRight, bottom: BARE.desk.top + BARE.labelRows.to };
    await putCursor({ right: BARE.panel });
    const kept = { under: await count(underPanel, 'dark'), band: await count(inBand, 'dark') };
    check('the name of a cursor that is under a side panel is drawn in the room the panel leaves', kept.under === 0 && kept.band > 0, kept);
    await putCursor({});
    const free = await count(underPanel, 'dark');
    check('with no panel the same name is drawn beside its cursor (the measure can see a label there)', free > 0, free);
    await page.evaluate(setBare, { cursors: [] });

    // the want: something landed on this one
    await page.evaluate(setBare, { effects: [{ id: 'blow', pieceId: 'above', kind: 'hit', text: '-7', colour: 'seat-green' }, { id: 'ghost', pieceId: 'nobody', kind: 'hit', text: '-3', colour: 'seat-blue' }] });
    await page.waitForTimeout(BRIEF_MS);
    const whole = { left: BARE.desk.left, top: BARE.desk.top, right: deskRight, bottom: BARE.desk.top + BARE.desk.height };
    const overPiece = { left: layout.above.disc.left - BARE.effectBox.side, top: layout.above.disc.top - BARE.effectBox.above, right: layout.above.disc.right + BARE.effectBox.side, bottom: layout.above.disc.top + BARE.effectBox.below };
    const painted = { green: await count(overPiece, 'green'), blue: await count(whole, 'blue') };
    check('an effect is shown over its piece in the colour its palette key names, and one on a piece not handed in is not shown', painted.green > 0 && painted.blue === 0, painted);
    await shot('board-bare');
    await page.waitForTimeout(EFFECT_LIFE_MS);
    const lingering = await count(whole, 'green');
    check('and it is gone when its life is over', lingering === 0, lingering);

    // (d) on a phone the first view is the whole board in the band the panels leave, and stays so until a hand moves it
    await page.evaluate(mountBare, [BARE.phone, BARE, { insets: BARE.phoneInsets }]);
    await settle();
    const corners = () =>
      bare(() => {
        const { handle, signals } = window.bare, board = signals.board.value, box = document.querySelector('#bare-board').getBoundingClientRect(), insets = signals.insets.value;
        const near = handle.toClient({ x: 0, y: 0 }), far = handle.toClient({ x: board.w, y: board.h });
        const band = { left: box.left, right: box.right, top: box.top + (insets.top || 0), bottom: box.bottom - (insets.bottom || 0) };
        return { isInBand: near.x >= band.left - 1 && far.x <= band.right + 1 && near.y >= band.top - 1 && far.y <= band.bottom + 1, zoom: handle.camera().zoom, middle: (near.y + far.y) / 2 - (band.top + band.bottom) / 2 };
      });
    const first = await corners();
    check('on a phone the whole board is first shown inside the band between the panels, in its middle', first.isInBand && Math.abs(first.middle) < 2, first);
    await page.evaluate(setBare, { insets: BARE.tallerInsets });
    await settle();
    const refit = await corners();
    check('a panel that grows before anyone has moved the view fits the board again', refit.isInBand && Math.abs(refit.middle) < 2 && refit.zoom <= first.zoom, refit);
    await page.evaluate(setBare, { zoomLimits: { min: BARE.floor } });
    await settle();
    const floored = await corners();
    check('the least zoom is the floor of a fit: the board is then larger than the band', floored.zoom === BARE.floor && !floored.isInBand, floored);
    await page.evaluate(setBare, { zoomLimits: undefined });
    await settle();
    await page.mouse.move(BARE.phone.left + BARE.phone.width / 2, BARE.phone.top + BARE.phone.height / 2);
    await page.mouse.wheel(0, -240);
    await settle();
    const zoomed = await corners();
    await page.evaluate(setBare, { insets: BARE.phoneInsets });
    await settle();
    const stayed = await corners();
    check('once a hand has moved the view, new panels leave it where the hand put it', zoomed.zoom > refit.zoom && stayed.zoom === zoomed.zoom, { zoomed: zoomed.zoom, stayed: stayed.zoom });
    await bare(() => window.bare.dispose());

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
