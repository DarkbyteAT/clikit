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
 *        effect shows over its piece and then goes; and, on a rail the test mounts itself, that every tool and
 *        every option can be pressed on a phone 390 and 320 pixels wide, as on a desk.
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
/** How long a press is held before the test says its time is up, in milliseconds: past the half second of a long press. */
const LONG_PRESS_WAIT_MS = 650;
/**
 * A finger at rest on the bare board: the open cell it lies on, the pointer it is, and where it trembles to,
 * CSS pixels from where it came down: each well inside a finger's slop (Kit.boardGestures.TUNING.slop.touch, 10).
 */
const TREMBLE = { cell: { x: 8, y: 6 }, pointerId: 21, offsets: [{ x: 3, y: 0 }, { x: 0, y: 3 }, { x: -3, y: -2 }] };
/** The right button on the bare board: how far (CSS pixels) a click may land from where the hand pressed and still be where it pressed, and how far, in how many moves, a right drag goes. */
const CONTEXT = { slack: 1, dragPixels: 40, dragSteps: 4 };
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
/**
 * A foe's notched ring (kit/ui/board.js, .ui-board-piece-teeth), read at three sizes of cell in CSS pixels. A tooth stands past the
 * disc by its share of the disc's width where there is room (`share`), never under `least` CSS pixels until that would pass `most` of
 * the disc's width (the same lengths as TOOTH_LOOK in the board). `count`: the teeth round the rim, six to eight.
 */
const TEETH = { zooms: { roomy: 72, fitted: 30, far: 14 }, count: 8, share: 0.12, least: 4, most: 0.3, slack: 0.75, fewest: 6, mostTeeth: 8 };
/**
 * Figures beside names (kit/ui/board.js, showFiguresFrom). `oldDefault` is the bar before it was lowered: the
 * game master's fitted desk lies under it, so a test there shows the lowered default at work. `crowded` is a cell
 * under the default and over the band where names hide (Kit.boardPicture.DETAIL_BANDS.fullFrom), so a name shows
 * and its figures must not. `least` is how many heroes with figures the game master's sample board must show.
 * `zoomSlack`: how far, in pixels a cell, the view may end from `crowded` and still be the view the check is about.
 */
const FIGURES = { oldDefault: 44, pageBar: 28, crowded: 24, least: 4, zoomSlack: 0.01 };
/** Milliseconds a test waits to watch a reticle scale in: soon after it is shown (still moving), after it has settled (150 plus the board's few frames more), then once more to see nothing is repainted. */
const RETICLE_WATCH = { early: 60, settled: 400, after: 300 };
/**
 * A foe's notched ring read without colour (kit/ui/board.js, .ui-board-piece-teeth): read in grey off two screenshots, as drawn and with the
 * teeth hidden. Across each of the four teeth on the compass points, halfway along it, the spread of grey (0 to 255) as drawn, less the
 * spread on the same line with what lies under the teeth alone (turn ring, chosen ring, floor). `contrast` is the least that must be on
 * every tooth of a foe, and what no side of a non-foe may reach: a fifth of the scale. `margin`: CSS pixels scanned past the tooth's
 * own half-width on each side. The check prints its readings, so a margin that shrinks is seen before it is crossed. Zooms in CSS
 * pixels a cell: a desk's fitted zoom, and far out where discs are small.
 */
const TOOTH_GREY = { contrast: 50, margin: 4, zooms: { fitted: 30, far: 14 } };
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
  /** The board's danger colour for this board: pure red, so a path drawn "out of reach" can be told from one in reach (amber). */
  tokens: { '--board-danger': '#ff0000' },
  /**
   * The fog checks. The two columns from `darkFrom` are never seen, so column 9 is the last seen and 10 the
   * first in the fog. Each row of `edge` is one thing laid across that edge: the unseen cell that must stay as
   * it is with nothing handed in, and the seen cell beside it that must change (so the reader is known to see it).
   */
  fog: {
    darkFrom: 10,
    /** CSS pixels left out at each side of a cell: the seam between two cells belongs to both. */
    margin: 3,
    edge: [
      { what: 'reach', unseen: { x: 10, y: 6 }, seen: { x: 9, y: 6 } },
      { what: 'target', unseen: { x: 10, y: 5 }, seen: { x: 9, y: 5 } },
      { what: 'path', unseen: { x: 10, y: 7 }, seen: { x: 9, y: 7 } },
      { what: 'template', unseen: { x: 10, y: 1 }, seen: { x: 9, y: 1 } },
      { what: 'aura', unseen: { x: 10, y: 4 }, seen: { x: 9, y: 3 } },
    ],
    /** What a careless page hands in: every list runs into the fog. Sizes in the scale's units (5 a cell). */
    overlays: {
      reach: { budget: 60, cells: [3, 4, 5, 6, 7, 8, 9, 10, 11].map((x) => ({ x, y: 6, cost: (x - 2) * 5 })).concat([{ x: 3, y: 3, cost: 5 }, { x: 4, y: 3, cost: 10 }]) },
      targets: [{ x: 9, y: 5, kind: 'danger' }, { x: 10, y: 5, kind: 'danger' }],
      path: { cells: [{ x: 8, y: 7 }, { x: 9, y: 7 }, { x: 10, y: 7 }, { x: 11, y: 7 }], colour: 'seat-blue' },
      templates: [{ id: 'burst', shape: 'square', origin: { x: 10, y: 2 }, size: 10, colour: 'seat-green' }],
    },
    /** A piece by the edge whose aura (10 units: two cells) reaches into the fog. */
    lamp: { id: 'lamp', x: 9, y: 4, name: 'Lamp', colour: 'seat-blue', aura: 10 },
    /** The drags: a piece, the cell it is dragged to, and a cell its path crosses on the way. */
    intoFog: { id: 'alone', to: { x: 10, y: 6 }, crosses: { x: 4, y: 6 } },
    inReach: { id: 'by-crate', to: { x: 4, y: 3 }, crosses: { x: 3, y: 3 } },
    dragSteps: 8,
  },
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
/** How far past its disc a piece is dragged before Escape is pressed, CSS pixels. */
const ESCAPE_DRAG = 90;
/**
 * Words in a panel beside the bare board (which ends at 1100 CSS pixels from the window's left), for the check
 * that a drag from the board selects none of them: where the panel is, the cell of the map the drag begins on,
 * and how far inside the panel a drag starts (`inset`) and how far down it ends (`down`).
 */
const WORDS = { text: 'The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs.', left: 1110, top: 380, width: 300, inset: 4, down: 40, from: { x: 8, y: 5 } };
/** Real milliseconds between two looks at a canvas that flickers: long enough for the flicker to have moved. */
const FLICKER_MS = 450;
/** The middle of a cell, in cells from its corner. */
const HALF_CELL = 0.5;
/** What the checks of authority ask the show's page for: a cell for the game master's piece, and for Wren the cell by the vestry door that the review probed. */
const ASKED = { wardenTo: { x: 2, y: 2 }, wrenTo: { x: 19, y: 3 } };
/** Real milliseconds for one paint to land after a prop changes. */
const BRIEF_MS = 300;

/**
 * The region checks, on the bare board. The looks are in the test's own colours (pure green and pure blue, which
 * no token of the board is near) with a solid line, so a painted pixel can be told by rule.
 */
const REGIONS = {
  looks: {
    plain: { stroke: 'seat-green', line: 'solid', fill: 'seat-green', fillOpacity: 0.1, hatch: 'none' },
    green: { stroke: 'seat-green', line: 'solid', fill: 'seat-green', fillOpacity: 0.1, hatch: 'rising' },
    blue: { stroke: 'seat-blue', line: 'solid', fill: 'seat-blue', fillOpacity: 0.1, hatch: 'falling' },
    blueRising: { stroke: 'seat-blue', line: 'solid', fill: 'seat-blue', fillOpacity: 0.1, hatch: 'rising' },
  },
  /** Two cells side by side: the edge between them is at column `innerEdge`. */
  pair: { cells: [{ x: 7, y: 5 }, { x: 8, y: 5 }], innerEdge: { x: 8, y: 5 }, outerCell: { x: 7, y: 5 } },
  /** A row of cells that runs from seen ground into the fog (see BARE.fog). */
  intoDark: { cells: [{ x: 9, y: 6 }, { x: 10, y: 6 }, { x: 11, y: 6 }], unseen: { x: 11, y: 6 } },
  /** Two blocks that lie over each other, with a pair of cells only in the first, in both, and only in the second (none on an edge of either block). */
  first: { from: { x: 1, y: 0 }, to: { x: 6, y: 4 } },
  second: { from: { x: 4, y: 1 }, to: { x: 10, y: 5 } },
  onlyFirst: [{ x: 2, y: 2 }, { x: 2, y: 3 }],
  both: [{ x: 5, y: 2 }, { x: 5, y: 3 }],
  onlySecond: [{ x: 9, y: 2 }, { x: 9, y: 3 }],
  /** A third block over both: the cells of `both` lie in all three, and those of `onlyFirst` still in the first alone. Its look is the board's danger colour (pure red here), lying level. */
  third: { from: { x: 3, y: 2 }, to: { x: 8, y: 6 } },
  thirdLook: { stroke: '--board-danger', line: 'solid', fill: '--board-danger', fillOpacity: 0.1, hatch: 'level' },
  /**
   * How much of one region's hatching is left where three lie (a third, with room for where a pixel falls), how
   * much the three together may put there against one alone, and how far a tint's alpha byte may move.
   */
  thinned: { ownMost: 0.6, togetherMost: 2, tintSlack: 4 },
  /** A look's own hatching: lines twice as far apart leave between these shares of the pixels; a faint line's alpha byte is under `hatchAlpha` and over `faint.alpha` (a thin slanted line covers few pixels whole, so the bar is low; the probe has no tint). */
  ownGap: { gap: 18, least: 0.3, most: 0.7 },
  faint: { opacity: 0.2, alpha: 15 },
  /** A block whose top edge runs under the piece 'above' and its name: the first place its label would take. */
  room: { from: { x: 4, y: 3 }, to: { x: 6, y: 4 }, firstAnchor: { x: 5.5, y: 3 } },
  /** A block at the top of the map, for the label that must keep out from under a panel. */
  top: { from: { x: 4, y: 0 }, to: { x: 7, y: 1 }, edgeMiddle: { x: 6, y: 0 } },
  /** CSS pixels: kept off a cell's rim when only its inside is read (the outlines run there), half the width of the strip read across an edge, and how far below a panel's edge the top of the block is put. */
  rim: 16,
  strip: 5,
  belowPanel: 3,
  /**
   * A pixel of hatching is at least this solid: a tint alone is about 25 and two tints about 50, and a thin
   * slanted line covers few pixels whole, so the bar is set between a tint and a line. A label's plate covers
   * at least `chipPixels`.
   */
  hatchAlpha: 70,
  chipPixels: 400,
  /** Half the size of the smallest label chip, CSS pixels: what is taken as covered at its first place. */
  chipHalf: { x: 20, y: 9 },
  /** The sight switches turned on for the seat checks, and how many a game master has. */
  sight: ['wren', 'bram', 'players'],
  switches: 5,
  /** The switches a reviewer turned on when labels went under the panels, and how many steps of the screen's zoom in followed. */
  everySight: ['wren', 'bram', 'isolde', 'players'],
  zoomSteps: 2,
  /**
   * Three hatched regions over a piece (Isolde, alone at 2,6): the ring past its disc the regions leave clear,
   * CSS pixels (Kit.boardDraw.REGION.pieceClear), the most an alpha byte there may be (3 in 100: faint, not
   * clear, would still be a line round the rim), and a cell well away from every piece.
   */
  ring: { block: { from: { x: 0, y: 5 }, to: { x: 5, y: 7 } }, looks: ['green', 'blue', 'red'], pieceId: 'alone', clearPixels: 4, mostAlpha: 8, far: { x: 4, y: 6 } },
  /** A view held inside one region: `hall` holds every cell the view shows, `far` none of them. Cells, and pixels a cell. */
  inside: { hall: { from: { x: 0, y: 0 }, to: { x: 8, y: 7 } }, far: { from: { x: 10, y: 6 }, to: { x: 11, y: 7 } }, centre: { x: 3.5, y: 3.5 }, zoom: 120 },
};
/** Runs in the page: the sum of the alpha bytes of one of the bare board's canvases inside a box of the window, and how many are solid. */
const areaAlpha = ([canvasName, area, solidFrom]) => {
  const canvas = document.querySelector('#bare-board .ui-board-' + canvasName), box = canvas.getBoundingClientRect(), ratio = canvas.width / box.width;
  const left = Math.round((area.left - box.left) * ratio), top = Math.round((area.top - box.top) * ratio);
  const data = canvas.getContext('2d').getImageData(left, top, Math.round((area.right - area.left) * ratio), Math.round((area.bottom - area.top) * ratio)).data;
  let sum = 0, solid = 0;
  for (let index = 3; index < data.length; index += 4) {
    sum += data[index];
    if (data[index] >= solidFrom) solid += 1;
  }
  return { sum, solid };
};
/**
 * Runs in the page: how solid the bare board's regions canvas is round a piece's disc: the most solid alpha byte
 * in the ring from just past the rim to `clearPixels` past it, and the most solid in a band further out.
 */
const discRing = ([pieceId, clearPixels]) => {
  const canvas = document.querySelector('#bare-board .ui-board-regions'), box = canvas.getBoundingClientRect(), ratio = canvas.width / box.width;
  const disc = document.querySelector('#bare-board [data-piece="' + pieceId + '"]').getBoundingClientRect();
  const centre = { x: (disc.left + disc.right) / 2 - box.left, y: (disc.top + disc.bottom) / 2 - box.top }, radius = disc.width / 2;
  // The band outside is read past the fade, where the fill is whole again: a pixel of hatching there proves the reader sees fill.
  // ANTIALIAS: half a pixel either side of a ring's edge is shared; BAND: how wide the band read outside is, CSS pixels.
  const ANTIALIAS = 0.5, FADE = Kit.boardDraw.REGION.pieceFade, BAND = 10;
  const reach = radius + clearPixels + FADE + BAND;
  const left = Math.floor((centre.x - reach) * ratio), top = Math.floor((centre.y - reach) * ratio), side = Math.ceil(2 * reach * ratio);
  const data = canvas.getContext('2d').getImageData(left, top, side, side).data;
  let most = 0, pastRing = 0;
  for (let row = 0; row < side; row += 1) {
    for (let column = 0; column < side; column += 1) {
      const distance = Math.hypot((left + column + 0.5) / ratio - centre.x, (top + row + 0.5) / ratio - centre.y);
      const alpha = data[(row * side + column) * 4 + 3];
      if (distance > radius + ANTIALIAS && distance <= radius + clearPixels - ANTIALIAS) most = Math.max(most, alpha);
      if (distance > radius + clearPixels + FADE && distance <= reach) pastRing = Math.max(pastRing, alpha);
    }
  }
  return { radius, most, pastRing };
};
/** Every cell of a block of the map. */
const blockCells = ({ from, to }) => {
  const cells = [];
  for (let y = from.y; y <= to.y; y += 1) for (let x = from.x; x <= to.x; x += 1) cells.push({ x, y });
  return cells;
};
/** Runs in the page: what the regions canvas of a board holds: its size in pixels and the sum of its alpha. */
const regionsCanvas = (selector) => {
  const canvas = document.querySelector(selector + ' .ui-board-regions');
  if (!canvas.width || !canvas.height) return { width: canvas.width, height: canvas.height, painted: 0 };
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let painted = 0;
  for (let index = 3; index < data.length; index += 4) painted += data[index];
  return { width: canvas.width, height: canvas.height, painted };
};

/**
 * Runs in the page: each region the board screen's board is handed, whether any of its cells lies in the part of
 * the board the panels leave (the opening), and its label chip as the board drew it: whether the chip lies wholly
 * in the opening, whether it meets any panel of the page as the page lays it out (measured here, not taken from
 * the screen), whether it meets another chip, and how solid the canvas the chips are drawn on is at the chip's middle.
 */
const showLabels = () => {
  const shown = Kit.boardShow.state(), handed = Kit.boardShow.handed().regions;
  const board = document.querySelector('.board-show .ui-board').getBoundingClientRect();
  const viewport = { width: board.width, height: board.height, insets: shown.insets };
  const open = Kit.boardCamera.opening(viewport);
  const panels = Array.from(document.querySelectorAll('.board-show-panel, .board-show-rail'))
    .map((element) => element.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0)
    .map((box) => ({ x0: box.left - board.left, y0: box.top - board.top, x1: box.right - board.left, y1: box.bottom - board.top }));
  const meets = (first, second) => first.x0 < second.x1 && second.x0 < first.x1 && first.y0 < second.y1 && second.y0 < first.y1;
  const isCellInView = (cell) => {
    const corner = Kit.boardCamera.toScreen(shown.camera, viewport, cell), far = Kit.boardCamera.toScreen(shown.camera, viewport, { x: cell.x + 1, y: cell.y + 1 });
    return far.x > open.x && corner.x < open.x + open.width && far.y > open.y && corner.y < open.y + open.height;
  };
  // The chips are drawn on the canvas above the pieces (Kit.boardDraw's regionLabels layer).
  const canvas = document.querySelector('.board-show .ui-board-over'), ratio = canvas.width / board.width;
  const chips = shown.labels.map((label) => ({ id: label.id, x0: label.x, y0: label.y, x1: label.x + label.width, y1: label.y + label.height }));
  return handed.map((region) => {
    const chip = chips.find((candidate) => candidate.id === region.id);
    if (!chip) return { id: region.id, isInView: region.cells.some(isCellInView), chip: null };
    const middle = canvas.getContext('2d').getImageData(Math.round(((chip.x0 + chip.x1) / 2) * ratio), Math.round(((chip.y0 + chip.y1) / 2) * ratio), 1, 1).data;
    return {
      id: region.id,
      isInView: region.cells.some(isCellInView),
      chip: [chip.x0, chip.y0, chip.x1, chip.y1].map(Math.round),
      isInOpening: chip.x0 >= open.x && chip.y0 >= open.y && chip.x1 <= open.x + open.width && chip.y1 <= open.y + open.height,
      underPanels: panels.filter((panel) => meets(chip, panel)).length,
      overChips: chips.filter((other) => other !== chip && meets(chip, other)).length,
      middleAlpha: middle[3],
    };
  });
};
/** Whether every region with a cell in view has a chip, drawn, wholly in the opening, under no panel and on no other chip; and none out of view has one. */
const labelsReadable = (labels) => labels.every((label) => (label.isInView ? !!label.chip && label.isInOpening && label.underPanels === 0 && label.overChips === 0 && label.middleAlpha >= SOLID_ALPHA : !label.chip));

/**
 * Runs in the page: for each region label chip of the board screen's board, the canvas it is drawn on (the
 * topmost canvas solid at the chip's middle, or the one named by `holder`, for the reject arm) and the pieces
 * whose disc meets the chip that stack above that canvas, so cover its words. Canvases and the pieces' layer have
 * no z-index of their own (returned, so a check can hold that), so later in the board's element is above.
 */
const chipStacking = ([holder, solid]) => {
  const root = document.querySelector('.board-show .ui-board'), board = root.getBoundingClientRect();
  const layer = root.querySelector('.ui-board-pieces'), canvases = Array.from(root.querySelectorAll('.ui-board-canvas'));
  const follows = (later, earlier) => !!(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);
  const meets = (first, second) => first.x0 < second.x1 && second.x0 < first.x1 && first.y0 < second.y1 && second.y0 < first.y1;
  const alphaAt = (canvas, point) => {
    const ratio = canvas.width / board.width;
    return canvas.width ? canvas.getContext('2d').getImageData(Math.round(point.x * ratio), Math.round(point.y * ratio), 1, 1).data[3] : 0;
  };
  const discs = Array.from(root.querySelectorAll('[data-piece]')).map((element) => {
    const box = element.getBoundingClientRect();
    return { id: element.dataset.piece, x0: box.left - board.left, y0: box.top - board.top, x1: box.right - board.left, y1: box.bottom - board.top };
  });
  const labels = Kit.boardShow.state().labels.map((label) => {
    const chip = { x0: label.x, y0: label.y, x1: label.x + label.width, y1: label.y + label.height };
    const middle = { x: (chip.x0 + chip.x1) / 2, y: (chip.y0 + chip.y1) / 2 };
    const drawnOn = holder ? root.querySelector(holder) : canvases.filter((canvas) => alphaAt(canvas, middle) >= solid).pop();
    const onPieces = discs.filter((disc) => meets(chip, disc)).map((disc) => disc.id);
    return { label: label.label, drawnOn: drawnOn ? drawnOn.className : null, onPieces, coveredBy: drawnOn && follows(layer, drawnOn) ? onPieces : [] };
  });
  const zIndexes = [layer, ...canvases].map((element) => getComputedStyle(element).zIndex);
  return { labels, zIndexes };
};
/** Whether every chip is drawn, on a canvas no piece meeting it stacks above, with stacking by order alone. */
const chipsAbovePieces = (stacking) => stacking.zIndexes.every((zIndex) => zIndex === 'auto') && stacking.labels.every((label) => label.drawnOn && label.coveredBy.length === 0);
/**
 * Runs in the page: every shown name of a board whose piece's middle lies in the board's opening, and those of
 * them not wholly inside it or meeting a panel (`panelSelector`, measured here). `opening` is the opening as
 * the page hands it: the insets, which include the screen's edges by being a box of the board's.
 */
const namesOutOfOpening = ([rootSelector, insets, panelSelector]) => {
  const root = document.querySelector(rootSelector + ' .ui-board'), board = root.getBoundingClientRect();
  const relative = (box) => ({ x0: box.left - board.left, y0: box.top - board.top, x1: box.right - board.left, y1: box.bottom - board.top });
  const open = Kit.boardCamera.opening({ width: board.width, height: board.height, insets });
  const opening = { x0: open.x, y0: open.y, x1: open.x + open.width, y1: open.y + open.height };
  const panels = panelSelector ? Array.from(document.querySelectorAll(panelSelector)).map((element) => relative(element.getBoundingClientRect())).filter((box) => box.x1 > box.x0 && box.y1 > box.y0) : [];
  const meets = (first, second) => first.x0 < second.x1 && second.x0 < first.x1 && first.y0 < second.y1 && second.y0 < first.y1;
  // Half a CSS pixel: a box laid on the opening's rim by the board's sums lands a rounding error off it.
  const SLACK = 0.5;
  const isInside = (box) => box.x0 >= opening.x0 - SLACK && box.y0 >= opening.y0 - SLACK && box.x1 <= opening.x1 + SLACK && box.y1 <= opening.y1 + SLACK;
  const shown = Array.from(root.querySelectorAll('[data-piece]')).flatMap((element) => {
    const name = element.querySelector('.ui-board-piece-name'), disc = relative(element.getBoundingClientRect());
    const middle = { x: (disc.x0 + disc.x1) / 2, y: (disc.y0 + disc.y1) / 2 };
    if (!name || getComputedStyle(name).display === 'none' || middle.x < opening.x0 || middle.x > opening.x1 || middle.y < opening.y0 || middle.y > opening.y1) return [];
    return [{ id: element.dataset.piece, words: name.textContent, box: relative(name.getBoundingClientRect()) }];
  });
  const out = shown.filter((name) => !isInside(name.box) || panels.some((panel) => meets(name.box, panel))).map((name) => name.words);
  return { checked: shown.length, out };
};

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
/** The same, on the board a test mounted itself (see mountBare): the first board in the window is the screen's. */
const pixelUnderBare = ([canvasName, anchorId, anchorAt, point]) => {
  const root = document.querySelector('#bare-board .ui-board');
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
  Object.entries(bare.tokens).forEach(([name, value]) => host.style.setProperty(name, value));
  document.body.appendChild(host);
  const board = Kit.grid(bare.map[0].length, bare.map.length, { fill: (x, y) => Kit.boardSample.TERRAIN[bare.map[y][x]] });
  // Every name shows unless a test asks for the default (on intent): the layout checks read where names are.
  const given = { board, pieces: bare.pieces, palette: bare.palette, namesShow: 'always', can: { movePieces: 'all' }, selected: null, tool: { id: 'select' }, insets: {}, cursors: [], effects: [], zoomLimits: undefined, ...props };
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
/**
 * A board on hexagons (or squares), mounted like the bare board: `grid` names the tiling, `edges` are rows on cell
 * sides, `art` is handed to the board as it is. Keeps what mountBare keeps on `window.bare`.
 */
const mountOnGrid = ([box, bare, grid]) => {
  const { html, mount, signal, Board } = Kit.ui;
  if (window.bare) window.bare.dispose();
  const host = document.createElement('div');
  host.id = 'bare-board';
  host.style.cssText = 'position: fixed; z-index: 50; left: ' + box.left + 'px; top: ' + box.top + 'px; width: ' + box.width + 'px; height: ' + box.height + 'px;';
  Object.entries(bare.tokens).forEach(([name, value]) => host.style.setProperty(name, value));
  document.body.appendChild(host);
  const board = Kit.grid(grid.map[0].length, grid.map.length, { fill: (x, y) => Kit.boardSample.TERRAIN[grid.map[y][x]] });
  board.tiling = grid.tiling;
  board.edges = grid.edges.length ? Kit.edges(grid.edges, grid.tiling) : null;
  const given = { board, pieces: grid.pieces, palette: bare.palette, can: { movePieces: 'all', toggleDoors: true }, selected: null, tool: { id: 'select' }, insets: {}, cursors: [], effects: [], light: grid.light, art: grid.art, zoomLimits: undefined, regions: grid.regions || [], namesShow: grid.namesShow || 'hover' };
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
/**
 * Runs in the page: the pixels of the bare board's ground canvas a little outside its rim, points past the middle of
 * each outer side of the board's cells at each of several distances, as red, green, blue and alpha. These lie where the fog thins towards board, so
 * art that is not clipped to the board shows there.
 */
const rimPixelsOutside = ([tilingId, columns, rows, outwardSteps]) => {
  const tiling = Kit.tiling.of(tilingId);
  const cells = Array.from({ length: columns * rows }, (_unused, index) => ({ x: index % columns, y: Math.floor(index / columns) }));
  const canvas = document.querySelector('#bare-board .ui-board-under'), box = canvas.getBoundingClientRect(), ratio = canvas.width / box.width;
  return Kit.boardGeometry.rimSegments(cells, tiling).flatMap((segment) => outwardSteps.flatMap((outwardCells) => {
    const middle = { x: (segment.x0 + segment.x1) / 2, y: (segment.y0 + segment.y1) / 2 };
    // The segment's two normals; the one that leads off the board is outward.
    const run = { x: segment.x1 - segment.x0, y: segment.y1 - segment.y0 }, length = Math.hypot(run.x, run.y);
    const normal = { x: -run.y / length, y: run.x / length };
    const isOnBoard = (point) => {
      const cell = tiling.cellAt(point);
      return cell.x >= 0 && cell.y >= 0 && cell.x < columns && cell.y < rows;
    };
    const probe = 0.05;
    const outward = isOnBoard({ x: middle.x + normal.x * probe, y: middle.y + normal.y * probe }) ? { x: -normal.x, y: -normal.y } : normal;
    const at = window.bare.handle.toClient({ x: middle.x + outward.x * outwardCells, y: middle.y + outward.y * outwardCells });
    if (at.x < box.left || at.x >= box.right || at.y < box.top || at.y >= box.bottom) return [];
    return [Array.from(canvas.getContext('2d').getImageData(Math.round((at.x - box.left) * ratio), Math.round((at.y - box.top) * ratio), 1, 1).data)];
  }));
};
/** Runs in the page: where a piece of the bare board has its middle, in the window. */
const bareMiddleOf = (id) => {
  const box = document.querySelector('#bare-board [data-piece="' + id + '"]').getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, cell: parseFloat(document.querySelector('#bare-board .ui-board').style.getPropertyValue('--board-cell')) };
};
/** Runs in the page: a point of the board as a point of the window, CSS pixels. */
const clientOfBoardPoint = (point) => window.bare.handle.toClient(point);
/** Runs in the page: the red, green, blue and alpha, 0 to 255, of a pixel of one of the bare board's canvases under a point of the board. */
const pixelAtBoardPoint = ([canvasName, point]) => {
  const canvas = document.querySelector('#bare-board .ui-board-' + canvasName), box = canvas.getBoundingClientRect(), ratio = canvas.width / box.width;
  const at = window.bare.handle.toClient(point);
  return Array.from(canvas.getContext('2d').getImageData(Math.round((at.x - box.left) * ratio), Math.round((at.y - box.top) * ratio), 1, 1).data);
};
/** Runs in the page: a small picture as a data address, one colour all over, for a layer of art. */
const flatPicture = ([colour, side]) => {
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext('2d');
  context.fillStyle = colour;
  context.fillRect(0, 0, side, side);
  return canvas.toDataURL('image/png');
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
 * painted solid and match a rule ('dark': a label's plate; 'green', 'blue': the test's own palette; 'red': the
 * board's danger colour). Another canvas of the board may be named.
 */
const countOver = ([area, rule, solid, on, off, canvasName = 'over']) => {
  const canvas = document.querySelector('#bare-board .ui-board-' + canvasName), box = canvas.getBoundingClientRect(), ratio = canvas.width / box.width;
  const left = Math.max(0, Math.round((area.left - box.left) * ratio)), top = Math.max(0, Math.round((area.top - box.top) * ratio));
  const width = Math.min(canvas.width - left, Math.round((area.right - area.left) * ratio)), height = Math.min(canvas.height - top, Math.round((area.bottom - area.top) * ratio));
  if (width <= 0 || height <= 0) return 0;
  const data = canvas.getContext('2d').getImageData(left, top, width, height).data;
  const RULES = {
    dark: (red, green, blue) => red < off && green < off && blue < off,
    green: (red, green, blue) => green > on && red < off && blue < off,
    blue: (red, green, blue) => blue > on && red < off && green < off,
    red: (red, green, blue) => red > on && green < off && blue < off,
  };
  let count = 0;
  // Four bytes a pixel: red, green, blue, then how solid it is.
  const BYTES_A_PIXEL = 4, ALPHA_BYTE = 3;
  for (let index = 0; index < data.length; index += BYTES_A_PIXEL) if (data[index + ALPHA_BYTE] >= solid && RULES[rule](data[index], data[index + 1], data[index + 2])) count += 1;
  return count;
};
/**
 * Runs in the page: every byte one of the bare board's canvases holds inside a cell of its map, less a margin
 * of CSS pixels at each side (the seam between two cells is shared by both).
 */
const cellBytes = ([canvasName, cell, margin]) => {
  const canvas = document.querySelector('#bare-board .ui-board-' + canvasName), box = canvas.getBoundingClientRect(), ratio = canvas.width / box.width;
  const camera = window.bare.handle.camera();
  const corner = Kit.boardCamera.toScreen(camera, { width: box.width, height: box.height }, cell);
  const left = Math.round((corner.x + margin) * ratio), top = Math.round((corner.y + margin) * ratio), side = Math.round((camera.zoom - 2 * margin) * ratio);
  return Array.from(canvas.getContext('2d').getImageData(left, top, side, side).data);
};
/** Runs in the page: a box of the window round some cells of the bare board's map, from the corner of the first to the far corner of the last. */
const cellsBox = ([from, to]) => {
  const box = document.querySelector('#bare-board .ui-board').getBoundingClientRect(), camera = window.bare.handle.camera();
  const first = Kit.boardCamera.toScreen(camera, { width: box.width, height: box.height }, from), last = Kit.boardCamera.toScreen(camera, { width: box.width, height: box.height }, { x: to.x + 1, y: to.y + 1 });
  return { left: box.left + first.x, top: box.top + first.y, right: box.left + last.x, bottom: box.top + last.y };
};
/**
 * Runs in the page: a piece's disc and the teeth round it, CSS pixels: how wide the disc is, how wide the box of the teeth, how far a
 * tooth stands past the disc, how many teeth there are, what share of its step round the rim each is, and whether they are shown.
 */
const teethOf = (id) => {
  const piece = document.querySelector('#bare-board [data-piece="' + id + '"]'), teeth = piece.querySelector('.ui-board-piece-teeth');
  const style = getComputedStyle(teeth);
  const disc = piece.getBoundingClientRect().width, box = teeth.getBoundingClientRect().width;
  return { disc, box, reach: (box - disc) / 2, count: Number(style.getPropertyValue('--tooth-count')), share: Number(style.getPropertyValue('--tooth-share')), display: style.display };
};
/**
 * Runs in the page: where a piece of the bare board stands, CSS pixels of the window, and the side its name sits
 * on (that side is not read for barbs: a name may lie over one).
 */
const standing = (id) => {
  const piece = document.querySelector('#bare-board [data-piece="' + id + '"]');
  const box = piece.getBoundingClientRect();
  const place = (Array.from(piece.classList).find((entry) => entry.startsWith('is-name-')) || 'is-name-below').slice('is-name-'.length);
  return { id, x: box.left + box.width / 2, y: box.top + box.height / 2, place };
};
/**
 * Runs in the page: how well each piece's teeth read in grey, off two screenshots of the window (PNGs as base64): as drawn, and with
 * every tooth hidden (what lies under them: rings, floor). For each side (up, right, down, left) but the one its name sits on: the
 * spread of grey across the tooth halfway along it as drawn, less the spread across the same line with the teeth hidden. Returns, by
 * piece id, the least and the most over its sides.
 * @param {[string, string, Array<{id: string, x: number, y: number, disc: number, reach: number, count: number, share: number, place: string}>, number]} input
 * @returns {Promise<Object<string, {least: number, most: number}>>}
 */
const toothGrey = async ([drawnPng, underPng, pieces, margin]) => {
  /** A PNG's pixels and the device pixels to a CSS pixel. */
  const pixelsOf = async (png) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return { width: canvas.width, ratio: image.naturalWidth / window.innerWidth, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
  };
  const drawn = await pixelsOf(drawnPng), under = await pixelsOf(underPng);
  // Grey as the eye weighs the three channels (Rec. 709 luma).
  const greyAt = (picture, x, y) => {
    const index = (Math.round(y * picture.ratio) * picture.width + Math.round(x * picture.ratio)) * 4;
    return 0.2126 * picture.data[index] + 0.7152 * picture.data[index + 1] + 0.0722 * picture.data[index + 2];
  };
  /** The spread of grey along a line across the direction `angle`, at `distance` from the middle, `reach` to each side. */
  const spread = (picture, piece, angle, distance, reach) => {
    const greys = [];
    for (let step = -reach; step <= reach; step += 1 / picture.ratio) {
      greys.push(greyAt(picture, piece.x + Math.cos(angle) * distance - Math.sin(angle) * step, piece.y + Math.sin(angle) * distance + Math.cos(angle) * step));
    }
    return Math.max(...greys) - Math.min(...greys);
  };
  const SIDES = { right: 0, below: Math.PI / 2, left: Math.PI, above: -Math.PI / 2 };
  return Object.fromEntries(
    pieces.map((piece) => {
      // A tooth is a wedge of `share` of its step round the rim: halfway along it, half its width is the radius there times the sine of half its angle.
      const distance = piece.disc / 2 + piece.reach / 2;
      const halfAngle = (Math.PI * piece.share) / piece.count;
      const reach = distance * Math.sin(halfAngle) + margin;
      const sides = Object.entries(SIDES).filter(([side]) => side !== piece.place);
      const scores = sides.map(([, angle]) => spread(drawn, piece, angle, distance, reach) - spread(under, piece, angle, distance, reach));
      return [piece.id, { least: Math.round(Math.min(...scores)), most: Math.round(Math.max(...scores)) }];
    })
  );
};
/** Runs in the page: a colour of the board's tokens as three bytes. */
const tokenBytes = (token) => {
  const COLOUR_CHANNELS = 3;
  return (Kit.boardDraw.palette(document.querySelector('.ui-board'))[token].match(/[\d.]+/g) || []).slice(0, COLOUR_CHANNELS).map(Number);
};
const isNear = (pixel, colour, slack = CHANNEL_SLACK) => colour.every((channel, index) => Math.abs(pixel[index] - channel) <= slack);

/**
 * Runs in the page: takes a board's long-press timer, and the frame that timer asks for, out of the browser's
 * hands. `window.heldPress.timeIsUp(isBoardPress)` runs the timer the board last set, and throws when a press on
 * the board set none (the board's delay changed); `frameComes()` runs what it asked
 * of the next frame; `timersSet()` says how many times the board has set that timer since it was taken;
 * `release()` gives the browser its own functions back. Every other timer and frame runs as ever.
 */
const holdLongPress = () => {
  const real = { setTimeout: window.setTimeout, requestAnimationFrame: window.requestAnimationFrame };
  const longPressMs = Kit.boardGestures.TUNING.longPressMs + 1;
  const held = { timer: null, asked: [], timersSet: 0 };
  window.setTimeout = (callback, delay, ...rest) => {
    if (delay !== longPressMs) return real.setTimeout.call(window, callback, delay, ...rest);
    held.timer = callback;
    held.timersSet += 1;
    return 0;
  };
  window.heldPress = {
    timeIsUp: (isBoardPress = true) => {
      // A board whose long-press delay is no longer `longPressMs + 1` sets a timer this helper lets through: the
      // press would then be timed by the machine again, and a drag test would race. Say so, rather than pass by luck.
      // A press made off the board (on a panel's words) sets no timer, rightly.
      if (isBoardPress && !held.timersSet) throw new Error('holdLongPress caught no long-press timer: the board set no timer of ' + longPressMs + ' ms since the press. Its delay changed (kit/ui/board.js, TUNING.longPressMs); match it here.');
      // Whatever the timer asks of the next frame is kept, not run.
      window.requestAnimationFrame = (callback) => held.asked.push(callback);
      if (held.timer) held.timer();
      held.timer = null;
      window.requestAnimationFrame = real.requestAnimationFrame;
    },
    frameComes: () => held.asked.splice(0).forEach((callback) => callback(performance.now())),
    timersSet: () => held.timersSet,
    release: () => {
      window.setTimeout = real.setTimeout;
      delete window.heldPress;
    },
  };
};
/**
 * Press at a point of the window and drag to another, in steps, leaving the button down.
 *
 * The board's long-press timer is in the test's hands (holdLongPress) for the press and the first move, so
 * neither the driver nor the machine's load decides whether the press was a still one. With a button down
 * Playwright asks the page two things before it sends a move (it sets its own watch for a native drag), so the
 * first move is made about half a second after the press on a quiet machine and later on a loaded one, and a
 * press that has not moved for half a second is rightly a ping.
 *
 * With the first move heard the hand holds on past the time of a long press, and the test says that time is up
 * and lets the frame come: a board that takes a drag under way for a still press reports its ping here, on any
 * machine. So the first step must pass the mouse's slop: short of it the press is a still one.
 * @param {Object} page a Playwright page showing a board
 * @param {{x: number, y: number}} from where the press is made, CSS pixels of the window
 * @param {{x: number, y: number}} to where the drag ends, CSS pixels of the window
 * @param {number} steps how many mouse moves the drag is made of
 * @returns {Promise<void>}
 */
const pressAndDrag = async (page, from, to, steps) => {
  const at = (step) => ({ x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps });
  const slop = await page.evaluate(() => Kit.boardGestures.TUNING.slop.mouse);
  const firstStep = Math.hypot(to.x - from.x, to.y - from.y) / steps;
  if (firstStep <= slop) throw new Error('pressAndDrag: a first step of ' + firstStep + ' CSS pixels does not pass the mouse\'s slop (' + slop + '), so the board would rightly hear a still press. Drag further, or in fewer steps.');
  await page.mouse.move(from.x, from.y);
  const isBoardPress = await page.evaluate((point) => !!(document.elementFromPoint(point.x, point.y) || document.body).closest('.ui-board'), from);
  await page.evaluate(holdLongPress);
  await page.mouse.down();
  await page.mouse.move(at(1).x, at(1).y);
  await page.waitForTimeout(LONG_PRESS_WAIT_MS);
  await page.evaluate((isOnBoard) => {
    window.heldPress.timeIsUp(isOnBoard);
    window.heldPress.frameComes();
    window.heldPress.release();
  }, isBoardPress);
  for (let step = 2; step <= steps; step++) await page.mouse.move(at(step).x, at(step).y);
};
/** Runs in the page: the sum of every byte of one of the screen's board canvases, to tell whether it changed. */
const canvasSum = (canvasName) => {
  const canvas = document.querySelector('.ui-board .ui-board-' + canvasName);
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.reduce((total, value) => total + value, 0);
};
/** Runs in the page: how many animations of the screen's board are running. */
const runningAnimations = () => document.querySelector('.ui-board').getAnimations({ subtree: true }).filter((animation) => animation.playState === 'running').length;
/** Runs in the page: how many animations of the board (the first one on the page, or the one the selector names) never end: a count of iterations that is infinite. */
const loopingAnimations = (selector = '.ui-board') => document.querySelector(selector).getAnimations({ subtree: true }).filter((animation) => animation.effect.getComputedTiming().iterations === Infinity).length;

/**
 * The checks made on the board screen as it ships (kit/board-show.js): the address, a player's cut board, the
 * fog's edge, a drag, keys, two fingers, a ping, what the page refuses, the game master's board and a note.
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>, state: function(): Promise<Object>}} tools
 */
async function showChecks({ page, settle, shot, state }) {
  /** Wren's middle, as a board point: where the sample put her, until the drag below moves her two cells east. */
  let wrenAt = { x: 10.5, y: 9.5 };
  const under = (canvasName, point) => page.evaluate(pixelUnder, [canvasName, 'wren', wrenAt, point]);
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
  await pressAndDrag(page, wren, { x: wren.x + DRAG.cells * wren.cell, y: wren.y }, DRAG.steps);
  await shot('board-drag');
  await page.mouse.up();
  await settle();
  const moved = await state();
  check('dragging Wren two cells reports the move with its distance', /^Wren moved 10 ft/.test(moved.report), moved.report);
  const landed = await page.evaluate(middleOf, 'wren');
  check('and she stands where she was put', Math.abs(landed.x - (wren.x + DRAG.cells * wren.cell)) < DRAG.slack, { from: wren.x, to: landed.x });
  // Where the page put her, not where the drag meant her to go: if the drag failed, the checks after it still look in the right place.
  wrenAt = { x: wrenAt.x + Math.round((landed.x - wren.x) / wren.cell), y: wrenAt.y };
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
  check('every piece is a named button', names.length === PIECES.player && names.includes('Wren, 27/30, their turn') && names.includes('Gloom Bat, foe, height +15'), names);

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

  // ---- a board's word is a request: the page refuses what this seat may not ask, and answers what it may
  const placeOf = (id) => page.evaluate((pieceId) => { const piece = Kit.boardShow.handed().pieces.find((candidate) => candidate.id === pieceId); return piece ? [piece.x, piece.y] : null; }, id);
  const wardenWas = await placeOf('warden');
  await page.evaluate((to) => Kit.boardShow.ask({ type: 'pieceMoved', id: 'warden', to }), ASKED.wardenTo);
  await settle();
  const refusal = { warden: await placeOf('warden'), report: (await state()).report };
  check('a player\'s board that asks to move the game master\'s piece is refused by the page', String(refusal.warden) === String(wardenWas) && /^Refused: Ann may not ask for "pieceMoved"/.test(refusal.report), refusal);
  await page.evaluate((to) => Kit.boardShow.ask({ type: 'pieceMoved', id: 'wren', to }), ASKED.wrenTo);
  await settle();
  // ---- the rail shows what the board does with a tool this seat may not use: the plain one, with no options
  const railOf = () => page.evaluate(() => ({
    pressed: [...document.querySelectorAll('.ui-board-tools-button[aria-pressed="true"]')].map((button) => button.getAttribute('aria-label')),
    options: [...document.querySelectorAll('.ui-board-tools-options')].map((panel) => panel.getAttribute('aria-label')),
  }));
  await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'fog' } }));
  await settle();
  const playersRail = await railOf();
  await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'draw' } }));
  await settle();
  const pensRail = await railOf();
  await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'select' } }));
  await settle();
  check('handed the fog brush, a player\'s rail shows the plain tool and no fog options; handed the pen, the pen and its options', String(playersRail.pressed) === 'Move and choose' && playersRail.options.length === 0 && String(pensRail.pressed) === 'Draw' && pensRail.options.length === 1, { playersRail, pensRail });
  // ---- the reach a player's board is handed holds no cell she has not seen, wherever she stands
  await page.evaluate(() => Kit.boardShow.set({ ranges: true }));
  await settle();
  const reach = await page.evaluate(() => {
    const handed = Kit.boardShow.handed(), cells = [...(handed.overlays.reach ? handed.overlays.reach.cells : []), ...(handed.areas || []).flatMap((area) => area.cells), ...(handed.veils || []).flatMap((veil) => veil.cells)];
    return { cells: cells.length, unseen: cells.filter((cell) => !Kit.boardPicture.isSeen(handed.board, handed.light, cell.x, cell.y)).length };
  });
  await page.evaluate(() => Kit.boardShow.set({ ranges: false }));
  check('her own piece goes where she asks (the page answers what she may ask)', String(await placeOf('wren')) === String([ASKED.wrenTo.x, ASKED.wrenTo.y]), await placeOf('wren'));
  check('by the vestry door, where a walk on the whole map runs into unseen ground, the reach she is handed holds no unseen cell', reach.cells > 0 && reach.unseen === 0, reach);
  await page.evaluate((to) => Kit.boardShow.ask({ type: 'pieceMoved', id: 'wren', to }), { x: wrenAt.x - HALF_CELL, y: wrenAt.y - HALF_CELL });
  await settle();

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
}

/**
 * The checks made on a board the test mounts itself (see BARE), one prop at a time.
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function bareChecks({ page, settle, shot }) {
  // ---- a board of the test's own, one prop at a time
  const count = (area, rule, canvasName = 'over') => page.evaluate(countOver, [area, rule, SOLID_ALPHA, CHANNEL_ON, CHANNEL_OFF, canvasName]);
  const bare = (expression, argument) => page.evaluate(expression, argument);
  const meets = (first, second) => first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom;
  await page.evaluate(mountBare, [BARE.desk, BARE, {}]);
  await settle();
  const layout = await page.evaluate(bareLayout);
  // What kit/BOARD.md tells a tester ("Driving the board from a test"): a press goes to the board's root, never to a canvas.
  const pressed = await bare(() => {
    const root = document.querySelector('#bare-board .ui-board'), box = root.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height - 4);
    return { canvases: Array.from(root.querySelectorAll('.ui-board-canvas')).map((canvas) => getComputedStyle(canvas).pointerEvents), hit: hit ? hit.className : null, isRoot: hit === root };
  });
  check('the canvases take no pointer event: over the ground the thing under the pointer is the board\'s root', pressed.canvases.length === 4 && pressed.canvases.every((value) => value === 'none') && pressed.isRoot, pressed);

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

  // (review 1, 11) nothing laid over the ground is painted on a cell the viewer has not seen, not even in the
  // soft edge of the fog, whatever a page hands in; and a drag never words a cell in the fog as one in reach
  const FOG = BARE.fog;
  const fogLight = BARE.map.flatMap((row) => Array.from(row, (_terrain, x) => (x >= FOG.darkFrom ? 0 : 1)));
  await page.evaluate(mountBare, [BARE.desk, BARE, { light: fogLight, overlays: {} }]);
  await settle();
  const cellsRead = async () => {
    const read = {};
    for (const row of FOG.edge) read[row.what] = { unseen: await page.evaluate(cellBytes, ['under', row.unseen, FOG.margin]), seen: await page.evaluate(cellBytes, ['under', row.seen, FOG.margin]) };
    return read;
  };
  const isSame = (first, second) => first.length === second.length && first.every((value, index) => value === second[index]);
  const plain = await cellsRead();
  await page.evaluate(setBare, { overlays: FOG.overlays, pieces: [...BARE.pieces, FOG.lamp] });
  await settle();
  const laid = await cellsRead();
  await shot('board-fog-edge');
  const changed = Object.fromEntries(FOG.edge.map((row) => [row.what, { unseen: !isSame(plain[row.what].unseen, laid[row.what].unseen), seen: !isSame(plain[row.what].seen, laid[row.what].seen), bytes: plain[row.what].unseen.length }]));
  check('a reach, a target, a path, an area and an aura that run into the fog change no pixel of an unseen cell', FOG.edge.every((row) => !changed[row.what].unseen && changed[row.what].bytes > 0), changed);
  check('and each is drawn on the seen cell beside it (the reader can see them)', FOG.edge.every((row) => changed[row.what].seen), changed);
  const dragged = async (drag) => {
    const from = (await bare(bareLayout))[drag.id].disc, cell = await bare(() => window.bare.handle.camera().zoom);
    const start = { x: (from.left + from.right) / 2, y: (from.top + from.bottom) / 2 };
    const end = await page.evaluate(cellsBox, [drag.to, drag.to]);
    await pressAndDrag(page, start, { x: (end.left + end.right) / 2, y: (end.top + end.bottom) / 2 }, FOG.dragSteps);
    await page.waitForTimeout(BRIEF_MS);
    const red = await count(await page.evaluate(cellsBox, [drag.crosses, drag.crosses]), 'red', 'under');
    await page.mouse.up();
    await settle();
    return { red, cell };
  };
  const within = await dragged(FOG.inReach), intoFog = await dragged(FOG.intoFog);
  check('a piece dragged onto a cell of its reach that lies in the fog is shown out of reach; onto a seen cell of it, in reach', intoFog.red > 0 && within.red === 0, { intoFog, within });

  // (page team b) Escape is the board's only while the board has something in hand; otherwise the page hears it
  await page.evaluate(mountBare, [BARE.desk, BARE, {}]);
  await settle();
  await bare(() => {
    window.heardEscape = [];
    document.addEventListener('keydown', (event) => event.key === 'Escape' && window.heardEscape.push(event.defaultPrevented));
  });
  const heard = () => bare(() => window.heardEscape.slice());
  const reported = (type) => bare(() => window.bare.intents.map((intent) => intent.type + (intent.id === null ? ' null' : ''))).then((types) => types.filter((entry) => entry.startsWith(type)));
  await page.focus('#bare-board .ui-board');
  await page.keyboard.press('Escape');
  const idle = await heard();
  check('Escape with nothing in hand is left to the page: heard, and its default not prevented', idle.length === 1 && idle[0] === false, idle);
  await page.evaluate(setBare, { selected: 'alone' });
  await settle();
  await page.keyboard.press('Escape');
  const letGo = { heard: (await heard()).length, asked: await reported('pieceChosen null') };
  check('Escape with a piece chosen lets go of it, and the page does not hear the key', letGo.heard === 1 && letGo.asked.length === 1, letGo);
  await page.evaluate(setBare, { selected: null });
  await settle();
  const aloneAt = (await bare(bareLayout)).alone.disc;
  await pressAndDrag(page, { x: (aloneAt.left + aloneAt.right) / 2, y: (aloneAt.top + aloneAt.bottom) / 2 }, { x: aloneAt.right + ESCAPE_DRAG, y: (aloneAt.top + aloneAt.bottom) / 2 }, FOG.dragSteps);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await settle();
  const dropped = { heard: (await heard()).length, moved: await reported('pieceMoved') };
  check('Escape during a drag puts the piece back: no move is asked for, and the page does not hear the key', dropped.heard === 1 && dropped.moved.length === 0, dropped);
  await page.keyboard.press('Escape');
  check('and with the hand empty again the page hears Escape again', (await heard()).length === 2, await heard());

  // (page team e) a person asks for the menu of what is under their hand: the right button, a long press, the menu key
  await page.evaluate(mountBare, [BARE.desk, BARE, { can: { movePieces: 'all', ping: true }, glows: [] }]);
  await settle();
  const menuHeard = () => bare(() => window.bare.intents.filter((intent) => intent.type === 'contextPressed').map((intent) => ({ target: intent.target, how: intent.how, client: intent.client })));
  const middleOfBox = (box) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
  const onDisc = middleOfBox((await bare(bareLayout)).alone.disc), onGround = middleOfBox(await page.evaluate(cellsBox, [TREMBLE.cell, TREMBLE.cell]));
  const isWhereClicked = (heard, point) => Math.abs(heard.client.x - point.x) <= CONTEXT.slack && Math.abs(heard.client.y - point.y) <= CONTEXT.slack;
  await bare(() => window.bare.intents.splice(0));
  await page.mouse.click(onDisc.x, onDisc.y, { button: 'right' });
  await settle();
  const rightOnPiece = await menuHeard();
  check('a right click on a piece asks for its menu: the piece, the mouse, and the window\'s pixels where the hand was', rightOnPiece.length === 1 && rightOnPiece[0].target.kind === 'piece' && rightOnPiece[0].target.id === 'alone' && rightOnPiece[0].how === 'mouse' && isWhereClicked(rightOnPiece[0], onDisc), rightOnPiece);
  await bare(() => window.bare.intents.splice(0));
  await page.mouse.click(onGround.x, onGround.y, { button: 'right' });
  await settle();
  const rightOnGround = await menuHeard();
  check('a right click on open ground asks for the menu of its cell', rightOnGround.length === 1 && JSON.stringify(rightOnGround[0].target) === JSON.stringify({ kind: 'cell', x: TREMBLE.cell.x, y: TREMBLE.cell.y }) && isWhereClicked(rightOnGround[0], onGround), rightOnGround);
  await bare(() => window.bare.intents.splice(0));
  await page.mouse.move(onGround.x, onGround.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(onGround.x + CONTEXT.dragPixels, onGround.y, { steps: CONTEXT.dragSteps });
  await page.mouse.up({ button: 'right' });
  await settle();
  const rightDragged = await bare(() => window.bare.intents.map((intent) => intent.type));
  check('a right drag still pans the board, and asks for no menu', rightDragged.includes('cameraChanged') && !rightDragged.includes('contextPressed'), rightDragged);
  // a light the page marks isPressable is pressed by a tap or a right click; one it does not mark is ground
  const lightCentre = { x: TREMBLE.cell.x + 0.5, y: TREMBLE.cell.y + 0.5 };
  const heardOfLight = () => bare(() => window.bare.intents.filter((intent) => ['lightPressed', 'contextPressed', 'cellChosen'].includes(intent.type)).map((intent) => ({ type: intent.type, id: intent.id, target: intent.target })));
  // The right drag above panned the view, so where the light is on screen is asked of the board, not taken from before the pan.
  const onLight = await page.evaluate(clientOfBoardPoint, lightCentre);
  await page.evaluate(setBare, { glows: [{ id: 'brazier', ...lightCentre, radius: 3 }] });
  await settle();
  await bare(() => window.bare.intents.splice(0));
  await page.mouse.click(onLight.x, onLight.y);
  await settle();
  const unmarkedLight = await heardOfLight();
  check('a light the page did not mark pressable is ground: a tap chooses the cell and no light is pressed', unmarkedLight.length === 1 && unmarkedLight[0].type === 'cellChosen', unmarkedLight);
  await page.evaluate(setBare, { glows: [{ id: 'brazier', ...lightCentre, radius: 3, isPressable: true }] });
  await settle();
  await bare(() => window.bare.intents.splice(0));
  await page.mouse.click(onLight.x, onLight.y);
  await settle();
  const tappedLight = await heardOfLight();
  check('a tap on a light marked isPressable raises lightPressed with its id, and chooses no cell', tappedLight.length === 1 && tappedLight[0].type === 'lightPressed' && tappedLight[0].id === 'brazier', tappedLight);
  await bare(() => window.bare.intents.splice(0));
  await page.mouse.click(onLight.x, onLight.y, { button: 'right' });
  await settle();
  const rightOnLight = await heardOfLight();
  check('a right click on that light asks for the menu of the light', rightOnLight.length === 1 && rightOnLight[0].type === 'contextPressed' && JSON.stringify(rightOnLight[0].target) === JSON.stringify({ kind: 'light', id: 'brazier' }), rightOnLight);
  await page.evaluate(setBare, { glows: [] });
  await settle();
  await bare(() => {
    window.heardF10 = [];
    document.addEventListener('keydown', (event) => event.key === 'F10' && window.heardF10.push(event.defaultPrevented));
    window.bare.intents.splice(0);
  });
  await page.focus('#bare-board [data-piece="alone"]');
  await page.keyboard.press('ContextMenu');
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('F10');
  await settle();
  const byKey = { heard: await menuHeard(), f10: await bare(() => window.heardF10.slice()) };
  check('the menu key, and Shift and F10, ask for the menu of the focused piece (the page does not also hear Shift and F10); F10 alone is left to the page, its default untouched', byKey.heard.length === 2 && byKey.heard.every((entry) => entry.how === 'key' && entry.target.id === 'alone') && String(byKey.f10) === 'true,false', byKey);


  // yet (a slow frame, a loaded machine) is heard first. The test takes the board's long-press timer and the
  // frame it asks for into its own hands, so the order is the test's and not the machine's.
  await page.evaluate(mountBare, [BARE.desk, BARE, { can: { movePieces: 'all', ping: true } }]);
  await settle();
  await bare(holdLongPress);
  const pressedLong = async (isMovedBeforeTheFrame) => {
    await bare(() => window.bare.intents.splice(0));
    const disc = (await bare(bareLayout)).alone.disc, start = { x: (disc.left + disc.right) / 2, y: (disc.top + disc.bottom) / 2 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.waitForTimeout(LONG_PRESS_WAIT_MS);
    await bare(() => window.heldPress.timeIsUp());
    if (isMovedBeforeTheFrame) await page.mouse.move(start.x + ESCAPE_DRAG, start.y);
    await bare(() => window.heldPress.frameComes());
    await page.mouse.up();
    await settle();
    return bare(() => window.bare.intents.map((intent) => intent.type).filter((type) => type === 'pinged' || type === 'pieceMoved' || type === 'contextPressed'));
  };
  // The still hold goes first: the drag leaves its move standing until the page answers or the board lets it go, and a press made where the piece is drawn then would be made where the board no longer holds it.
  const stillHold = await pressedLong(false), lateDrag = await pressedLong(true);
  await bare(() => window.heldPress.release());
  check('a drag whose first move is heard after the long press\'s time is up, but before the next frame, is a drag; a press on a piece still unmoved at that frame asks for its menu', String(lateDrag) === 'pieceMoved' && String(stillHold) === 'contextPressed', { lateDrag, stillHold });

  // a finger never lies quite still: a press that trembles inside the slop is one press, timed from when it was
  // made. A board that set its timer again at each tremble would never hear a long press from a real finger.
  await bare(holdLongPress);
  await bare(() => window.bare.intents.splice(0));
  const restingAt = await page.evaluate(cellsBox, [TREMBLE.cell, TREMBLE.cell]);
  const finger = (type, offset) =>
    bare(([eventType, x, y, pointerId]) => document.querySelector('#bare-board .ui-board').dispatchEvent(new PointerEvent(eventType, { pointerId, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: eventType === 'pointerup' ? 0 : 1 })), [type, (restingAt.left + restingAt.right) / 2 + offset.x, (restingAt.top + restingAt.bottom) / 2 + offset.y, TREMBLE.pointerId]);
  await finger('pointerdown', { x: 0, y: 0 });
  for (const offset of TREMBLE.offsets) await finger('pointermove', offset);
  const timersSet = await bare(() => window.heldPress.timersSet());
  await page.waitForTimeout(LONG_PRESS_WAIT_MS);
  await bare(() => {
    window.heldPress.timeIsUp();
    window.heldPress.frameComes();
  });
  await finger('pointerup', { x: 0, y: 0 });
  const trembling = { timersSet, heard: await bare(() => window.bare.intents.map((intent) => intent.type).filter((type) => type === 'pinged' || type === 'cellChosen')) };
  await bare(() => window.heldPress.release());
  check('a finger that trembles inside the slop is one press, timed from when it was made: the board sets its long-press timer once, and the press is a ping when that time is up', trembling.timersSet === 1 && String(trembling.heard) === 'pinged', trembling);

  // longPressOnGround: 'menu' makes the same trembling-free hold on open ground a menu, for a finger
  await page.evaluate(mountBare, [BARE.desk, BARE, { can: { movePieces: 'all', ping: true }, longPressOnGround: 'menu' }]);
  await settle();
  await bare(holdLongPress);
  await bare(() => window.bare.intents.splice(0));
  await finger('pointerdown', { x: 0, y: 0 });
  await page.waitForTimeout(LONG_PRESS_WAIT_MS);
  await bare(() => {
    window.heldPress.timeIsUp();
    window.heldPress.frameComes();
  });
  await finger('pointerup', { x: 0, y: 0 });
  const groundMenu = await bare(() => window.bare.intents.filter((intent) => ['pinged', 'cellChosen', 'contextPressed'].includes(intent.type)).map((intent) => ({ type: intent.type, target: intent.target, how: intent.how })));
  await bare(() => window.heldPress.release());
  check('with longPressOnGround "menu", a finger held on open ground asks for the menu of its cell, and neither pings nor chooses it', groundMenu.length === 1 && groundMenu[0].type === 'contextPressed' && groundMenu[0].how === 'touch' && JSON.stringify(groundMenu[0].target) === JSON.stringify({ kind: 'cell', x: TREMBLE.cell.x, y: TREMBLE.cell.y }), groundMenu);

  // (Mac) a control click is a primary press the browser follows with a contextmenu event
  await page.evaluate(mountBare, [BARE.desk, BARE, { can: { movePieces: 'all', ping: true } }]);
  await settle();
  const controlClick = (isFollowed) =>
    bare(([x, y, followed]) => {
      const root = document.querySelector('#bare-board .ui-board');
      const row = { pointerId: 31, pointerType: 'mouse', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, ctrlKey: true };
      root.dispatchEvent(new PointerEvent('pointerdown', { ...row, buttons: 1 }));
      const menu = new MouseEvent('contextmenu', { ...row, button: 2 });
      if (followed) root.dispatchEvent(menu);
      root.dispatchEvent(new PointerEvent('pointerup', { ...row, buttons: 0 }));
      return { isPrevented: menu.defaultPrevented, heard: window.bare.intents.map((intent) => ({ type: intent.type, target: intent.target, how: intent.how })).filter((intent) => ['pinged', 'cellChosen', 'pieceChosen', 'contextPressed'].includes(intent.type)) };
    }, [(restingAt.left + restingAt.right) / 2, (restingAt.top + restingAt.bottom) / 2, isFollowed]);
  await bare(() => window.bare.intents.splice(0));
  const controlled = await controlClick(true);
  check('a control click (primary press, then the browser\'s contextmenu event) asks for the menu of the cell, with no select and no ping, and the browser\'s own menu stays shut', controlled.isPrevented && controlled.heard.length === 1 && controlled.heard[0].type === 'contextPressed' && controlled.heard[0].how === 'mouse' && JSON.stringify(controlled.heard[0].target) === JSON.stringify({ kind: 'cell', x: TREMBLE.cell.x, y: TREMBLE.cell.y }), controlled);
  await bare(() => window.bare.intents.splice(0));
  const plainControl = await controlClick(false);
  check('control: a control click the browser sends no contextmenu event for is only a tap', plainControl.heard.length === 1 && plainControl.heard[0].type === 'cellChosen', plainControl);

  // (page team d) a press on a name label picks its piece only while the tool says names are being picked
  const nameOf = async (id) => {
    const box = (await bare(bareLayout))[id].name;
    return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  };
  await page.evaluate(setBare, { tool: { id: 'select', picksNames: true } });
  await settle();
  await bare(() => window.bare.intents.splice(0));
  const nameSpot = await nameOf('alone');
  await page.mouse.click(nameSpot.x, nameSpot.y);
  await settle();
  const picked = await bare(() => window.bare.intents.filter((intent) => intent.type === 'pieceChosen' || intent.type === 'cellChosen'));
  check('while the page says names are being picked, a press on a name label chooses its piece', picked.length === 1 && picked[0].type === 'pieceChosen' && picked[0].id === 'alone', picked);
  await page.evaluate(setBare, { tool: { id: 'select' } });
  await settle();
  await bare(() => window.bare.intents.splice(0));
  await page.mouse.click(nameSpot.x, nameSpot.y);
  await settle();
  const through = await bare(() => window.bare.intents.filter((intent) => intent.type === 'pieceChosen' || intent.type === 'cellChosen'));
  check('and otherwise the same press goes through to the ground', through.length === 1 && through[0].type === 'cellChosen', through);

  // (page team e) a drag that begins on the board selects no text in a panel beside it
  await bare((words) => {
    const panel = document.createElement('p');
    panel.id = 'bare-words';
    panel.textContent = words.text;
    panel.style.cssText = 'position: fixed; z-index: 50; margin: 0; left: ' + words.left + 'px; top: ' + words.top + 'px; width: ' + words.width + 'px; color: #fff; font: 16px/1.4 sans-serif; user-select: text; -webkit-user-select: text;';
    document.body.appendChild(panel);
  }, WORDS);
  const selected = () => bare(() => String(window.getSelection()));
  const ground = await page.evaluate(cellsBox, [WORDS.from, WORDS.from]);
  const inWords = { x: WORDS.left + WORDS.width - WORDS.inset, y: WORDS.top + WORDS.down };
  await pressAndDrag(page, { x: (ground.left + ground.right) / 2, y: (ground.top + ground.bottom) / 2 }, inWords, FOG.dragSteps);
  const during = await selected();
  await page.mouse.up();
  const afterDrag = await selected();
  check('a drag from the board out over the words of a panel selects none of them, during or after', during === '' && afterDrag === '', { during, afterDrag });
  await pressAndDrag(page, { x: WORDS.left + WORDS.inset, y: WORDS.top + WORDS.inset }, inWords, FOG.dragSteps);
  await page.mouse.up();
  const byHand = await selected();
  check('the same words are selected by a drag that begins on them (the measure can see a selection)', byHand.length > 0, byHand);
  await bare(() => { window.getSelection().removeAllRanges(); document.getElementById('bare-words').remove(); });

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
}

/**
 * Regions: named sets of cells drawn over the dark and under the pieces. On the bare board, the pixels; on the
 * board screen, who is handed one.
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function regionChecks({ page, settle, shot }) {
  const bare = (expression, argument) => page.evaluate(expression, argument);
  const painted = (area, rule, alpha = SOLID_ALPHA) => page.evaluate(countOver, [area, rule, alpha, CHANNEL_ON, CHANNEL_OFF, 'regions']);
  // The label chips are drawn on the canvas above the pieces, not with the regions.
  const chipPainted = (area, rule, alpha = SOLID_ALPHA) => page.evaluate(countOver, [area, rule, alpha, CHANNEL_ON, CHANNEL_OFF, 'over']);
  const boxOf = (from, to = from) => page.evaluate(cellsBox, [from, to]);
  const within = (box, rim) => ({ left: box.left + rim, top: box.top + rim, right: box.right - rim, bottom: box.bottom - rim });
  const meets = (first, second) => first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom;
  const fogLight = BARE.map.flatMap((row) => Array.from(row, (_terrain, x) => (x >= BARE.fog.darkFrom ? 0 : 1)));
  await page.evaluate(mountBare, [BARE.desk, BARE, { light: fogLight, regions: [], regionLooks: REGIONS.looks }]);
  await settle();

  // (a) no region, no pixels; the canvas lies over the light and under the pieces and takes no press
  const empty = await bare(regionsCanvas, '#bare-board');
  await bare(setBare, { regions: [{ id: 'pair', cells: REGIONS.pair.cells, look: 'plain' }] });
  await settle();
  const drawn = await bare(regionsCanvas, '#bare-board');
  check('a board handed no region holds no pixels for them; handed one, its canvas is the size of the others and painted', empty.width === 0 && empty.painted === 0 && drawn.width > 0 && drawn.painted > 0, { empty, drawn });
  const stack = await bare(() => {
    const root = document.querySelector('#bare-board .ui-board'), canvas = root.querySelector('.ui-board-regions');
    const follows = (first, second) => !!(root.querySelector(first).compareDocumentPosition(root.querySelector(second)) & Node.DOCUMENT_POSITION_FOLLOWING);
    return { overLight: follows('.ui-board-light', '.ui-board-regions'), underPieces: follows('.ui-board-regions', '.ui-board-pieces'), presses: getComputedStyle(canvas).pointerEvents, blend: getComputedStyle(canvas).mixBlendMode };
  });
  check('the regions canvas lies over the light and the dark and under the pieces, is not blended with them, and takes no press', stack.overLight && stack.underPieces && stack.presses === 'none' && stack.blend === 'normal', stack);

  // (b) an edge between two cells of one region carries no line; its outer edge does
  const inner = await boxOf(REGIONS.pair.innerEdge), outer = await boxOf(REGIONS.pair.outerCell);
  const strip = (box) => ({ left: box.left - REGIONS.strip, right: box.left + REGIONS.strip, top: box.top + REGIONS.rim, bottom: box.bottom - REGIONS.rim });
  const lines = { between: await painted(strip(inner), 'green'), outside: await painted(strip(outer), 'green') };
  check('the edge between two cells of one region carries no line, and the region\'s outer edge does', lines.between === 0 && lines.outside > 0, lines);

  // (c) a press on a region is a press on the ground under it
  const pressAt = { x: (inner.left + inner.right) / 2, y: (inner.top + inner.bottom) / 2 };
  const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).className, pressAt);
  await bare(() => (window.bare.intents.length = 0));
  await page.mouse.click(pressAt.x, pressAt.y);
  await settle();
  const pressed = await bare(() => window.bare.intents.filter((intent) => intent.type === 'cellChosen').map((intent) => [intent.x, intent.y]));
  check('a press on a cell of a region reports the cell, as it does with no region there', !/canvas/.test(under) && pressed.length === 1 && pressed[0][0] === REGIONS.pair.innerEdge.x && pressed[0][1] === REGIONS.pair.innerEdge.y, { under, pressed });

  // (d) a region is drawn on a cell this viewer has not seen
  await bare(setBare, { regions: [{ id: 'dark', cells: REGIONS.intoDark.cells, look: 'green' }] });
  await settle();
  const unseenBox = await boxOf(REGIONS.intoDark.unseen);
  const unseen = {
    isSeen: await bare((cell) => Kit.boardPicture.isSeen(window.bare.signals.board.value, window.bare.signals.light.value, cell.x, cell.y), REGIONS.intoDark.unseen),
    line: await painted(unseenBox, 'green'),
    hatching: await painted(within(unseenBox, REGIONS.rim), 'green', REGIONS.hatchAlpha),
  };
  check('a region is drawn, line and hatching, on a cell the viewer has not seen', unseen.isSeen === false && unseen.line > 0 && unseen.hatching > 0, unseen);

  // (e) two regions that overlap keep both patterns, whether their hatchings differ or are the same. No pieces
  // stand on the board for these: the regions leave the ground round a piece clear, which (e4) checks.
  await bare(setBare, { pieces: [] });
  const overlapOf = async (secondLook) => {
    await bare(setBare, { regions: [{ id: 'first', cells: blockCells(REGIONS.first), look: 'green' }, { id: 'second', cells: blockCells(REGIONS.second), look: secondLook }] });
    await settle();
    const read = async ([from, to]) => {
      const box = within(await boxOf(from, to), REGIONS.rim);
      return [await painted(box, 'green', REGIONS.hatchAlpha), await painted(box, 'blue', REGIONS.hatchAlpha)];
    };
    return { onlyFirst: await read(REGIONS.onlyFirst), both: await read(REGIONS.both), onlySecond: await read(REGIONS.onlySecond) };
  };
  const crossed = await overlapOf('blue');
  await shot('board-regions-overlap');
  check('where two regions overlap both hatchings are drawn; where only one lies, only its own', crossed.both[0] > 0 && crossed.both[1] > 0 && crossed.onlyFirst[0] > 0 && crossed.onlyFirst[1] === 0 && crossed.onlySecond[0] === 0 && crossed.onlySecond[1] > 0, crossed);
  const alike = await overlapOf('blueRising');
  check('two overlapping regions with the same hatching still show both: the later one\'s lines lie between the earlier one\'s', alike.both[0] > 0 && alike.both[1] > 0, alike);

  // (e2) a look's colours are read as every colour the board is handed, and the hatching is drawn in the stroke's
  const colourOfLook = async (look, rule) => {
    await bare(setBare, { regionLooks: { ...REGIONS.looks, probe: look }, regions: [{ id: 'probe', cells: blockCells(REGIONS.first), look: 'probe' }] });
    await settle();
    const inside = within(await boxOf(...REGIONS.onlyFirst), REGIONS.rim);
    return { line: await painted(await boxOf(REGIONS.first.from, REGIONS.first.to), rule), hatching: await painted(inside, rule, REGIONS.hatchAlpha) };
  };
  const plainLook = { line: 'solid', fillOpacity: 0.1, hatch: 'rising' };
  const read = {
    paletteKey: await colourOfLook({ ...plainLook, stroke: 'seat-blue', fill: 'seat-blue' }, 'blue'),
    token: await colourOfLook({ ...plainLook, stroke: '--board-danger', fill: '--board-danger' }, 'red'),
    cssColour: await colourOfLook({ ...plainLook, stroke: 'rgb(0, 255, 0)', fill: '#00ff00' }, 'green'),
    twoColours: await colourOfLook({ ...plainLook, stroke: 'seat-blue', fill: 'seat-green' }, 'blue'),
    twoColoursTint: await painted(within(await boxOf(...REGIONS.onlyFirst), REGIONS.rim), 'green', REGIONS.hatchAlpha),
  };
  const isDrawn = (seen) => seen.line > 0 && seen.hatching > 0;
  check('a look\'s stroke and fill may be a key of the page\'s palette, a board token by name or a CSS colour', isDrawn(read.paletteKey) && isDrawn(read.token) && isDrawn(read.cssColour), read);
  check('the hatching is drawn in the stroke\'s colour, not the fill\'s', isDrawn(read.twoColours) && read.twoColoursTint === 0, read);
  await bare(setBare, { regionLooks: REGIONS.looks });

  // (e3) three regions on a cell cover the ground no more than one does, and each still shows its own lines
  const block = (id, cells, look) => ({ id, cells: blockCells(cells), look });
  await bare(setBare, { regionLooks: { ...REGIONS.looks, red: REGIONS.thirdLook }, regions: [block('first', REGIONS.first, 'green'), block('second', REGIONS.second, 'blue'), block('third', REGIONS.third, 'red')] });
  await settle();
  const hatchingIn = async ([from, to]) => {
    const box = within(await boxOf(from, to), REGIONS.rim);
    return { green: await painted(box, 'green', REGIONS.hatchAlpha), blue: await painted(box, 'blue', REGIONS.hatchAlpha), red: await painted(box, 'red', REGIONS.hatchAlpha) };
  };
  const three = { alone: await hatchingIn(REGIONS.onlyFirst), together: await hatchingIn(REGIONS.both) };
  const together = three.together.green + three.together.blue + three.together.red;
  await shot('board-regions-three');
  check(
    'where three regions lie on a cell each keeps about one line in three, all three still show, and together they cover the ground no more than one does alone',
    three.alone.green > 0 && three.alone.blue === 0 && three.alone.red === 0 && three.together.green > 0 && three.together.blue > 0 && three.together.red > 0 && three.together.green <= three.alone.green * REGIONS.thinned.ownMost && together <= three.alone.green * REGIONS.thinned.togetherMost,
    three,
  );
  // The tint: two tinted regions on a cell tint it as one does. A look with no hatching, so every pixel inside a cell is the tint alone.
  const tintOf = async (cell) => {
    const bytes = await bare(cellBytes, ['regions', cell, REGIONS.rim]);
    return bytes[ALPHA];
  };
  await bare(setBare, { regionLooks: REGIONS.looks, regions: [block('first', REGIONS.first, 'plain'), block('second', REGIONS.second, 'plain')] });
  await settle();
  const tint = { alone: await tintOf(REGIONS.onlyFirst[0]), together: await tintOf(REGIONS.both[0]) };
  check('where two tinted regions lie on a cell the tint is as strong as where one lies', tint.alone > 0 && Math.abs(tint.together - tint.alone) <= REGIONS.thinned.tintSlack, tint);
  // A look's own gap and strength for its hatching.
  const hatchOfLook = async (look, alpha) => {
    await bare(setBare, { regionLooks: { ...REGIONS.looks, probe: { stroke: 'seat-green', line: 'solid', fill: 'seat-green', fillOpacity: 0, hatch: 'rising', ...look } }, regions: [block('probe', REGIONS.first, 'probe')] });
    await settle();
    return painted(within(await boxOf(...REGIONS.onlyFirst), REGIONS.rim), 'green', alpha);
  };
  const own = { plain: await hatchOfLook({}, REGIONS.hatchAlpha), wide: await hatchOfLook({ hatchGap: REGIONS.ownGap.gap }, REGIONS.hatchAlpha), faintSolid: await hatchOfLook({ hatchOpacity: REGIONS.faint.opacity }, REGIONS.hatchAlpha), faintSeen: await hatchOfLook({ hatchOpacity: REGIONS.faint.opacity }, REGIONS.faint.alpha) };
  check('a look may set how far apart its hatching\'s lines lie and how strongly they are drawn', own.plain > 0 && own.wide >= own.plain * REGIONS.ownGap.least && own.wide <= own.plain * REGIONS.ownGap.most && own.faintSolid === 0 && own.faintSeen > 0, own);
  await bare(setBare, { regionLooks: REGIONS.looks });

  // (e4) a piece stands on plain ground: three hatched regions over it leave a clear ring round its disc, and
  // their fill away from the pieces is what it is with no piece on the board
  const ringRegions = REGIONS.ring.looks.map((look, index) => block('ring-' + index, REGIONS.ring.block, look));
  await bare(setBare, { regionLooks: { ...REGIONS.looks, red: REGIONS.thirdLook }, regions: ringRegions, pieces: [] });
  await settle();
  const farBox = within(await boxOf(REGIONS.ring.far), REGIONS.rim);
  const bareFar = await bare(areaAlpha, ['regions', farBox, SOLID_ALPHA]);
  await bare(setBare, { pieces: BARE.pieces });
  await settle();
  const ringOf = await bare(discRing, [REGIONS.ring.pieceId, REGIONS.ring.clearPixels]);
  const ring = { ...ringOf, far: await bare(areaAlpha, ['regions', farBox, SOLID_ALPHA]), bareFar };
  await shot('board-regions-ring');
  check('three hatched regions over a piece leave the ring round its disc clear: no pixel of their fill there is more solid than ' + REGIONS.ring.mostAlpha + ' in 255, where just past the ring they are drawn', ring.most <= REGIONS.ring.mostAlpha && ring.pastRing > REGIONS.ring.mostAlpha, ring);
  check('away from the pieces the regions\' fill is the same, pixel for pixel, as with no piece on the board', ring.far.sum > 0 && ring.far.sum === ring.bareFar.sum && ring.far.solid === ring.bareFar.solid, ring);
  await bare(setBare, { regionLooks: REGIONS.looks, regions: [] });

  // (f) a label chip rides its region's edge clear of pieces, of names and of another region's chip
  await bare(setBare, { pieces: BARE.pieces });
  await settle();
  const layout = await page.evaluate(bareLayout);
  const everyBox = Object.values(layout).flatMap((piece) => [piece.disc, piece.name]);
  const board = await bare(() => { const box = document.querySelector('#bare-board .ui-board').getBoundingClientRect(); return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }; });
  const chipOver = async (boxes) => (await Promise.all(boxes.map((box) => chipPainted(box, 'dark')))).reduce((total, count) => total + count, 0);
  await bare(setBare, { regions: [{ id: 'room', cells: blockCells(REGIONS.room), look: 'plain', label: 'Wren sees' }] });
  await settle();
  const firstAt = await bare((point) => window.bare.handle.toClient(point), REGIONS.room.firstAnchor);
  const firstPlace = { left: firstAt.x - REGIONS.chipHalf.x, right: firstAt.x + REGIONS.chipHalf.x, top: firstAt.y - REGIONS.chipHalf.y, bottom: firstAt.y + REGIONS.chipHalf.y };
  const chip = { firstPlaceIsTaken: everyBox.some((box) => meets(firstPlace, box)), onPieces: await chipOver(everyBox), anywhere: await chipPainted(board, 'dark') };
  await shot('board-regions-label');
  check('a region\'s label keeps off every piece and every name, moving along its edge when the first place is taken', chip.firstPlaceIsTaken && chip.onPieces === 0 && chip.anywhere > REGIONS.chipPixels, chip);
  const twin = (id, label) => ({ id, cells: REGIONS.pair.cells, look: 'plain', label });
  await bare(setBare, { regions: [twin('one', 'One')] });
  await settle();
  const single = await chipPainted(board, 'dark');
  await bare(setBare, { regions: [twin('one', 'One'), twin('two', 'Two')] });
  await settle();
  const pairOfChips = await chipPainted(board, 'dark');
  check('two regions with one edge get a label each, side by side and not one over the other', single > REGIONS.chipPixels && pairOfChips > single * 1.7, { single, pairOfChips });

  // (g) a label keeps inside the room the panels leave
  const panel = BARE.phoneInsets.top;
  await bare(setBare, { pieces: [], insets: { top: panel }, regions: [{ id: 'top', cells: blockCells(REGIONS.top), look: 'plain', label: 'Wren sees' }] });
  await settle();
  // The view is moved so the block's top edge lies just below the panel: its label, centred on that edge, would reach under it.
  await bare(([point, opening, below]) => {
    const zoom = window.bare.handle.camera().zoom;
    window.bare.handle.centreOn({ x: point.x, y: ((opening.top + opening.bottom) / 2 - opening.top - below) / zoom }, zoom);
  }, [REGIONS.top.edgeMiddle, { top: panel, bottom: BARE.desk.height }, REGIONS.belowPanel]);
  await settle();
  await settle();
  const edgeAt = (await bare((point) => window.bare.handle.toClient(point), REGIONS.top.edgeMiddle)).y - board.top;
  const kept = { edgeBelowPanel: edgeAt - panel, underPanel: await chipPainted({ ...board, bottom: board.top + panel + REGIONS.strip }, 'dark'), anywhere: await chipPainted(board, 'dark') };
  check('a label on an edge at the rim of a panel is moved out from under it', kept.edgeBelowPanel >= 0 && kept.edgeBelowPanel < REGIONS.chipHalf.y && kept.underPanel === 0 && kept.anywhere > REGIONS.chipPixels, kept);

  // (g2) a region that holds the whole view still has its label; one wholly out of view has none (two checks: each can fail alone)
  const inside = REGIONS.inside;
  await bare(setBare, { pieces: [], insets: {}, regions: [{ id: 'hall', cells: blockCells(inside.hall), look: 'plain', label: 'Isolde sees' }, { id: 'far', cells: blockCells(inside.far), look: 'plain', label: 'Wren sees' }] });
  await settle();
  await bare(([point, zoom]) => window.bare.handle.centreOn(point, zoom), [inside.centre, inside.zoom]);
  await settle();
  await settle();
  const held = await bare(() => {
    const handle = window.bare.handle, host = document.querySelector('#bare-board').getBoundingClientRect();
    const view = { from: handle.toBoard(host.left, host.top), to: handle.toBoard(host.right, host.bottom) };
    return { view, labels: handle.labels().map((label) => ({ id: label.id, isInside: label.x >= 0 && label.y >= 0 && label.x + label.width <= host.width && label.y + label.height <= host.height })) };
  });
  const hallHoldsView = held.view.from.x >= inside.hall.from.x && held.view.to.x <= inside.hall.to.x + 1 && held.view.from.y >= inside.hall.from.y && held.view.to.y <= inside.hall.to.y + 1;
  const farOutOfView = held.view.to.x <= inside.far.from.x;
  const hallLabel = held.labels.find((label) => label.id === 'hall');
  check('a region that holds the whole view still has its label, inside the view', hallHoldsView && !!hallLabel && hallLabel.isInside, held);
  check('a region wholly out of view has no label', farOutOfView && !held.labels.some((label) => label.id === 'far'), held);
  await bare(() => window.bare.dispose());

  // (h) on the board screen: a game master's switches are off until she turns one on, and no other seat is handed a region
  const seatHolds = async () => {
    const canvas = await page.evaluate(regionsCanvas, '.board-show');
    const shown = await page.evaluate(() => ({ handed: Kit.boardShow.handed().regions.length, switches: document.querySelectorAll('.board-show-sight-switch').length, on: document.querySelectorAll('.board-show-sight-switch[aria-pressed="true"]').length }));
    return { ...shown, width: canvas.width, painted: canvas.painted };
  };
  await page.evaluate(() => Kit.boardShow.set({ seat: 'gm', sight: [] }));
  await settle();
  const atFirst = await seatHolds();
  check('the game master has a switch for each hero and one for the players, all off, and her board holds no region', atFirst.switches === REGIONS.switches && atFirst.on === 0 && atFirst.handed === 0 && atFirst.width === 0, atFirst);
  await page.locator('.board-show-sight-switch').first().click();
  await settle();
  const oneOn = await seatHolds();
  await page.evaluate((sight) => Kit.boardShow.set({ sight }), REGIONS.sight);
  await settle();
  const gameMaster = await seatHolds();
  await shot('board-regions-gm');
  check('a switch she presses shows that hero\'s region; with three on her board is handed three and paints them', oneOn.on === 1 && oneOn.handed === 1 && oneOn.painted > 0 && gameMaster.on === REGIONS.sight.length && gameMaster.handed === REGIONS.sight.length && gameMaster.painted > oneOn.painted, { oneOn, gameMaster });
  const others = {};
  for (const seat of ['ann', 'watcher']) {
    await page.evaluate((id) => Kit.boardShow.set({ seat: id }), seat);
    await settle();
    others[seat] = await seatHolds();
  }
  const holdsNone = (held) => held.handed === 0 && held.switches === 0 && held.width === 0 && held.painted === 0;
  check('with the switches still on, a player\'s and a spectator\'s board are handed no region: no switch in their page, no pixel on their canvas', holdsNone(others.ann) && holdsNone(others.watcher), others);
  await page.evaluate(() => Kit.boardShow.set({ seat: 'gm' }));
  await settle();
  const back = await seatHolds();
  check('back in the game master\'s seat the three regions are drawn again (the reader can see one)', back.handed === REGIONS.sight.length && back.painted > 0, back);

  // (i) every hero's label, and the players', readable at a desk: inside the part of the board the panels leave, at the fit and zoomed in
  await page.evaluate((sight) => Kit.boardShow.set({ seat: 'gm', sight }), REGIONS.everySight);
  await settle();
  const clickView = (words) => page.evaluate((label) => Array.from(document.querySelectorAll('.board-show-view button')).find((button) => button.textContent.trim() === label || button.getAttribute('aria-label') === label).click(), words);
  await clickView('Fit');
  await settle();
  const atFit = await page.evaluate(showLabels);
  await shot('board-regions-labels-fit');
  for (let step = 0; step < REGIONS.zoomSteps; step += 1) {
    await clickView('Zoom in');
    await settle();
  }
  const zoomedIn = await page.evaluate(showLabels);
  await shot('board-regions-labels-zoomed');
  check('every region with a cell in view has its label wholly inside the part of the board the panels leave, under no panel and on no other label, at the fit and zoomed in twice', atFit.length === REGIONS.everySight.length && labelsReadable(atFit) && labelsReadable(zoomedIn) && zoomedIn.some((label) => label.isInView), { atFit, zoomedIn });
  await clickView('Fit');
  await page.evaluate(() => Kit.boardShow.set({ sight: [] }));
  await settle();
}

/**
 * What the first page built on the board met: a product's rows laid over the kit's tables, a foe told by shape,
 * figures on names at any zoom, and an object painter of the product's own.
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function adoptionChecks({ page, settle, shot }) {
  const bare = (expression, argument) => page.evaluate(expression, argument);
  const count = (area, rule, canvasName) => page.evaluate(countOver, [area, rule, SOLID_ALPHA, CHANNEL_ON, CHANNEL_OFF, canvasName]);
  const boxOf = (from, to = from) => page.evaluate(cellsBox, [from, to]);
  const pieces = [
    { id: 'acting', x: 5, y: 3, name: 'Wren', colour: '#4fd1c5', states: ['turn'], bar: 0.9, barLabel: '27/30', figure: 'skull' },
    { id: 'unseen', x: 8, y: 3, name: 'Lurker', colour: '#e05252', states: ['hidden', 'foe'] },
    { id: 'own', x: 5, y: 6, name: 'Bram', colour: '#f6ad55', states: ['blessed'], figure: 'owl' },
  ];
  // Each table is handed with one row of the page's own and nothing else, as the page team handed them.
  const tables = {
    pieceStates: { blessed: { label: 'blessed', vars: { '--piece-opacity': '0.9' } } },
    terrainLooks: { mud: { fill: '--board-rough', detail: 'rough' } },
    figures: { owl: 'M8 60 L60 8 L112 60 L60 112 Z' },
    effectLooks: { burn: { colour: 'seat-blue', text: 'Burning' } },
  };
  await page.evaluate(mountBare, [BARE.desk, BARE, { ...tables, pieces, objectPainters: null, effects: [] }]);
  await settle();
  const drawnAs = () => bare(() => Object.fromEntries(Array.from(document.querySelectorAll('#bare-board [data-piece]')).map((element) => {
    const style = getComputedStyle(element), teeth = element.querySelector('.ui-board-piece-teeth'), disc = element.querySelector('.ui-board-piece-disc');
    return [element.dataset.piece, {
      turn: getComputedStyle(element.querySelector('.ui-board-piece-turn')).display, opacity: Number(style.opacity),
      spoken: element.getAttribute('aria-label'), drawing: !!element.querySelector('.ui-board-piece-face svg'), teeth: getComputedStyle(teeth).display,
      teethReach: Math.round(teeth.getBoundingClientRect().width - disc.getBoundingClientRect().width), loose: element.querySelectorAll('.ui-board-piece-barbs, .ui-board-piece-halo').length,
      figures: Array.from(element.querySelectorAll('.ui-board-piece-name em')).map((aside) => getComputedStyle(aside).display),
    }];
  })));
  const first = await drawnAs();
  check('with only a row of the page\'s own in pieceStates, the kit\'s states are still drawn and spoken: a turn shows its marker, a hidden creature is faint, and the page\'s row applies',
    first.acting.turn === 'block' && first.unseen.turn === 'none' && first.unseen.opacity === 0.5 && /hidden from players/.test(first.unseen.spoken) && first.own.opacity === 0.9 && /blessed/.test(first.own.spoken), first);
  check('with only a row of the page\'s own in figures, a kit figure and the page\'s figure are both drawn', first.acting.drawing && first.own.drawing, first);
  check('a foe carries a notched ring that stands out past its disc, and no other piece does; no piece has barbs or a halo; a screen reader hears "foe" and the hit points',
    first.unseen.teeth === 'block' && first.unseen.teethReach > 4 && first.acting.teeth === 'none' && first.own.teeth === 'none' && Object.values(first).every((state) => state.loose === 0) && /, foe/.test(first.unseen.spoken) && /^Wren, 27\/30, their turn$/.test(first.acting.spoken), first);
  await shot('board-foe-teeth');
  // The teeth keep their share of the disc where there is room, and a least size in CSS pixels zoomed out.
  const teethAt = async (zoom) => {
    await bare((cellPixels) => window.bare.handle.centreOn({ x: 6, y: 4 }, cellPixels), zoom);
    await settle();
    return bare(teethOf, 'unseen');
  };
  const teeth = { roomy: await teethAt(TEETH.zooms.roomy), fitted: await teethAt(TEETH.zooms.fitted), far: await teethAt(TEETH.zooms.far) };
  await shot('board-foe-teeth-fitted');
  const expectedReach = (disc) => Math.max(TEETH.share * disc, Math.min(TEETH.least, TEETH.most * disc));
  const isAbout = (value, wanted) => Math.abs(value - wanted) <= TEETH.slack;
  check(
    'a foe\'s teeth stand past its disc by an eighth of its width where a cell is large, never under 4 CSS pixels at a fitted zoom, and by under a third of the disc when the disc is too small to carry that',
    Object.values(teeth).every((entry) => isAbout(entry.reach, expectedReach(entry.disc))) && isAbout(teeth.fitted.reach, TEETH.least) && teeth.roomy.reach > teeth.fitted.reach && teeth.far.reach < TEETH.most * teeth.far.disc + TEETH.slack,
    teeth,
  );
  check('a foe\'s ring has six to eight teeth, each about half its step round the rim', Object.values(teeth).every((entry) => entry.count >= TEETH.fewest && entry.count <= TEETH.mostTeeth && entry.count === TEETH.count && entry.share > 0.3 && entry.share < 0.7), teeth);
  await bare(() => window.bare.handle.fit());
  await settle();

  // terrainLooks and effectLooks: the kit's crate is still an object, and a hit is still drawn in the danger colour
  const crate = BARE.map.flatMap((row, y) => [...row].map((letter, x) => (letter === 'c' ? { x, y } : null))).filter(Boolean)[0];
  const cratePixels = await bare(cellBytes, ['under', crate, BARE.fog.margin]), floorPixels = await bare(cellBytes, ['under', { x: crate.x + 6, y: crate.y }, BARE.fog.margin]);
  const differs = cratePixels.filter((byte, index) => Math.abs(byte - floorPixels[index]) > CHANNEL_SLACK * 4).length;
  await bare(setBare, { effects: [{ id: 'blow', pieceId: 'acting', kind: 'hit', text: '-7' }] });
  await page.waitForTimeout(BRIEF_MS);
  const disc = (await page.evaluate(bareLayout)).acting.disc;
  const hit = await count({ left: disc.left - BARE.effectBox.side, right: disc.right + BARE.effectBox.side, top: disc.top - BARE.effectBox.above, bottom: disc.top + BARE.effectBox.below }, 'red', 'over');
  check('with only rows of the page\'s own in terrainLooks and effectLooks, the kit\'s crate is still drawn as an object and a hit in the danger colour', differs > 200 && hit > 0, { differs, hit });

  // an object painter of the page's own, named by a terrain look
  const crateBox = await boxOf(crate);
  const before = await count(crateBox, 'blue', 'under');
  await bare(() => {
    window.bare.signals.objectPainters.value = { flag: (context, frame, x, y) => { context.fillStyle = frame.palette['seat-blue']; context.fillRect(x + 0.2, y + 0.2, 0.6, 0.6); } };
    window.bare.signals.terrainLooks.value = { crate: { fill: '--board-floor', detail: 'cobbles', prop: 'flag' } };
  });
  await settle();
  const painted = await count(crateBox, 'blue', 'under');
  await bare(() => (window.bare.signals.terrainLooks.value = { crate: { fill: '--board-floor', detail: 'cobbles', prop: 'barrel' } }));
  await settle();
  const kits = await count(crateBox, 'blue', 'under');
  check('a painter the page hands in is used for the terrain look that names it, and the kit\'s painters are still there beside it', before === 0 && painted > 400 && kits === 0, { before, painted, kits });

  await bare(() => window.bare.dispose());

  // figures on names: by default from a cell where names do not crowd, which a desk's fitted zoom is; a page may show them always
  // The game master's board on the screen, fitted to a desk: every hero's figures beside its name, not only the chosen one's.
  await page.evaluate(() => Kit.boardShow.set({ seat: 'gm', selected: null }));
  await settle();
  await page.evaluate(() => Array.from(document.querySelectorAll('.board-show button')).find((button) => button.textContent.trim() === 'Fit').click());
  await settle();
  // At rest a name shows on intent only (rule 5): hold the key that shows every name, as a game master reading the whole board would.
  await page.keyboard.down('Alt');
  await settle();
  const desk = await page.evaluate(() => {
    const named = Array.from(document.querySelectorAll('.board-show .ui-board [data-piece]')).filter((piece) => piece.querySelector('.ui-board-piece-name em'));
    const hidden = named.filter((piece) => Array.from(piece.querySelectorAll('.ui-board-piece-name em')).some((aside) => getComputedStyle(aside).display === 'none'));
    return { zoom: Kit.boardShow.state().camera.zoom, withFigures: named.length, hidden: hidden.map((piece) => piece.dataset.piece) };
  });
  await shot('board-figures-desk');
  await page.keyboard.up('Alt');
  await settle();
  check("the game master's board fitted to a desk (under the old bar of 44 a cell), with every name shown, shows the figures of every piece that has them", desk.zoom < FIGURES.oldDefault && desk.withFigures >= FIGURES.least && desk.hidden.length === 0, desk);
  // The page's own bar (a page that hands none has no figures on its names: the token checks hold that). null, not undefined: a value that is not there is not carried to the page, and the prop would have no signal to set.
  await page.evaluate(mountBare, [BARE.phone, BARE, { pieces, showFiguresFrom: FIGURES.pageBar }]);
  // The board hands over its handle once it has mounted.
  await settle();
  await bare((cellPixels) => window.bare.handle.centreOn({ x: 5, y: 4 }, cellPixels), FIGURES.crowded);
  // Away from every piece: a piece pointed at shows its figures at any size.
  await page.mouse.move(1, 1);
  await settle();
  const crowded = { zoom: await bare(() => window.bare.handle.camera().zoom), seen: (await drawnAs()).acting, name: await bare(() => getComputedStyle(document.querySelector('#bare-board [data-piece="acting"] .ui-board-piece-name')).display) };
  check('where cells are small enough for names to crowd (the view at ' + FIGURES.crowded + ' pixels a cell), a name shows and its figures do not', Math.abs(crowded.zoom - FIGURES.crowded) < FIGURES.zoomSlack && crowded.name !== 'none' && crowded.seen.figures.length > 0 && crowded.seen.figures.every((display) => display === 'none'), crowded);
  await bare(setBare, { showFiguresFrom: 0 });
  await settle();
  const always = (await drawnAs()).acting.figures;
  await bare(setBare, { showFiguresFrom: 400 });
  await bare(() => window.bare.handle.fit());
  await settle();
  const never = (await drawnAs()).acting.figures;
  check('showFiguresFrom 0 shows figures at any zoom, and a high bar hides them', always[0] !== 'none' && never[0] === 'none', { always, never });
  await bare(setBare, { showFiguresFrom: 0 });
  await settle();
  await shot('board-figures-always');
  await bare(() => window.bare.dispose());
}

/**
 * The surface kit/README.md promises for the board and its rail, on the board screen: every promised class is
 * drawn, and one class of a page's own restyles a part wherever the page's stylesheet sits.
 * @param {{page: Object, settle: function(): Promise<void>}} tools
 */
async function surfaceChecks({ page, settle }) {
  const promised = require('./dev/surface').readPromisedSurface(require('fs').readFileSync(path.join(__dirname, '..', 'kit', 'README.md'), 'utf8')).filter((row) => ['Board', 'BoardTools'].includes(row.component));
  await page.evaluate(() => Kit.boardShow.set({ seat: 'gm', selected: 'wren', tool: { id: 'draw' } }));
  await settle();
  const absent = await page.evaluate((rows) => rows.flatMap((row) => row.classes.filter((name) => !document.querySelector('.board-show .' + name)).map((name) => row.component + ' ' + name)), promised);
  check('promised surface: every class kit/README.md promises for the board and its rail is drawn on the board screen', promised.length === 2 && promised.every((row) => row.classes.length > 4) && absent.length === 0, absent);
  // The page's rule is put before every stylesheet of the kit: it wins by weight, not by coming last.
  const restyled = await page.evaluate(() => {
    const sheet = document.createElement('style');
    sheet.textContent = '.page-own { border-radius: 1px; }';
    document.head.prepend(sheet);
    const parts = ['.ui-board-tools', '.ui-board-piece-name'].map((selector) => document.querySelector('.board-show ' + selector));
    const before = parts.map((part) => getComputedStyle(part).borderTopLeftRadius);
    parts.forEach((part) => part.classList.add('page-own'));
    const after = parts.map((part) => getComputedStyle(part).borderTopLeftRadius);
    parts.forEach((part) => part.classList.remove('page-own'));
    sheet.remove();
    return { before, after };
  });
  check('one class of a page\'s own restyles the rail and a piece\'s name, though its stylesheet comes first', restyled.before.every((radius) => radius !== '1px') && restyled.after.every((radius) => radius === '1px'), restyled);
  await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'select' } }));
  await settle();
}

/**
 * The rail checks. A rail is mounted by the test itself, placed as a page places one (lying: in the middle, a
 * little above the screen's bottom edge; standing: at the left), for a seat that holds every capability.
 */
const RAIL = {
  /** The phone screens it is tried on, CSS pixels: a current phone, and the narrowest and shortest a browser still runs on. */
  phones: [{ width: 390, height: 844 }, { width: 320, height: 568 }],
  /** Every capability that puts a button, or an option, on the rail. */
  can: { movePieces: 'all', measure: true, ping: true, pingPullsView: true, draw: true, erase: 'all', placeTemplates: true, paintFog: true, clearAll: true },
  /** The tools that seat is offered, in rail order; the clear button follows them. */
  tools: ['select', 'pan', 'ruler', 'ping', 'draw', 'erase', 'template', 'fog'],
  /** The tools that show options while in hand. */
  withOptions: ['ping', 'draw', 'template', 'fog'],
  /** How the nine buttons are shared between two lines on either phone: evenly, never seven and two. */
  lines: [5, 4],
  /** The least side of a rail button a thumb takes, and of a control among a tool's options, CSS pixels. */
  thumb: 44,
  option: 36,
  /** A rail of one tool and no clear button: narrower than that tool's options. */
  few: { tools: ['draw'], can: { draw: true } },
  /** How wide a lying rail grows to lay its options out in rows, CSS pixels, when its buttons are narrower; never past the screen. */
  optionsWide: 240,
  /** The room a standing rail is given for the check that it too breaks into lines, CSS pixels: less than nine buttons tall. */
  standingRoom: 200,
  /**
   * The board screen on a phone: the share of the screen's area the board must keep with a tool's options open
   * (below it the board was a strip 13 pixels tall at 320 by 568), and the panels a phone's opening must clear.
   */
  leastBoardShare: 0.2,
  phonePanels: ['.board-show-title', '.board-show-sight', '.board-show-report', '.board-show-rail'],
  /** What the pure rule answers: [buttons, the most a line has room for, buttons in each full line]. */
  perLine: [[9, 7, 5], [9, 6, 5], [9, 9, 9], [9, Infinity, 9], [7, 6, 4], [10, 5, 5], [11, 5, 4], [6, 5, 3], [1, 1, 1], [0, 5, 1], [5, 0, 1]],
};

/**
 * The checks that labels and names stay where they are read. `panels`: what covers the board screen's board;
 * `deskPans`: hand pans of a desk's view from Fit, CSS pixels (each takes some piece's name to a panel or an edge
 * on the old board), in `panSteps` moves; `edgePiece`: a piece on the bare board put `fromEdgeCells` from the
 * right edge of a phone at `zoom` pixels a cell (names show from there), and the one place a page may hold it to.
 */
const OPENING = {
  panels: '.board-show-panel, .board-show-rail',
  deskPans: [{ x: -260, y: 0 }, { x: 0, y: 200 }, { x: 300, y: -100 }, { x: 200, y: 150 }],
  panSteps: 8,
  edgePiece: { piece: { id: 'edge', x: 6, y: 3, name: 'Acolyte', colour: '#e05252' }, zoom: 46, fromEdgeCells: 0.5, onlyPlace: { id: 'below', x: 0, y: 1 } },
};

/**
 * Runs in the page: mounts a rail of its own over the screen and keeps, on `window.rail`, the tool it is
 * handed, every tool it reported picked and how often it asked for the drawings to be cleared.
 */
const mountRail = ([can, placed]) => {
  const { html, mount, signal, BoardTools } = Kit.ui;
  if (window.rail) window.rail.dispose();
  const host = document.createElement('div');
  host.id = 'bare-rail';
  host.style.cssText = 'position: fixed; z-index: 60; ' + (placed.lying ? 'left: 50%; bottom: 12px; transform: translateX(-50%);' : 'left: 16px; top: 16px;');
  if (placed.room) host.style.setProperty('--board-tools-room', placed.room + 'px');
  document.body.appendChild(host);
  const tool = signal({ id: 'select' });
  const kept = { tool, picked: [], cleared: 0, dispose: () => {} };
  const picked = (next) => {
    kept.picked.push(next.id);
    tool.value = next;
  };
  const mounted = mount(html`<${BoardTools} tool=${tool} can=${can} tools=${placed.tools} lying=${placed.lying} onTool=${picked} onMarksCleared=${() => (kept.cleared += 1)} />`, host);
  kept.dispose = () => {
    mounted.dispose();
    host.remove();
    window.rail = null;
  };
  window.rail = kept;
};
/**
 * Runs in the page: where a rail's parts are and whether a finger can reach each: its box, whether all of it
 * is inside the screen, and whether it is what a press at its middle lands on (nothing lies over it).
 * The rail is the one under `under` (a selector). A part also says whether it lies inside the rail's own box.
 */
const railLayout = (under) => {
  const rail = document.querySelector(under + ' .ui-board-tools');
  const within = rail.getBoundingClientRect();
  const part = (element) => {
    const box = element.getBoundingClientRect();
    const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const hit = document.elementFromPoint(middle.x, middle.y);
    return {
      label: element.getAttribute('aria-label') || element.textContent.trim(),
      ...middle,
      width: box.width,
      height: box.height,
      isPressed: element.getAttribute('aria-pressed') === 'true',
      isInside: box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight,
      isOnTop: hit === element || element.contains(hit),
      isInRail: box.left >= within.left && box.top >= within.top && box.right <= within.right && box.bottom <= within.bottom,
    };
  };
  return {
    box: { left: within.left, top: within.top, right: within.right, bottom: within.bottom },
    lines: Array.from(rail.querySelectorAll('.ui-board-tools-line')).map((line) => line.querySelectorAll('.ui-board-tools-button').length),
    buttons: Array.from(rail.querySelectorAll('.ui-board-tools-button')).map(part),
    options: Array.from(rail.querySelectorAll('.ui-board-tools-options button, .ui-board-tools-options input')).map(part),
  };
};
/** The labels of the parts that lie outside the rail's own box. */
const outsideRail = (parts) => parts.filter((part) => !part.isInRail).map((part) => part.label);
/** The parts of a rail's layout a finger cannot reach whole, by label: outside the screen, under something, or smaller than `least`. */
const outOfReach = (parts, least) => parts.filter((part) => !part.isInside || !part.isOnTop || part.width < least || part.height < least).map((part) => part.label);

/**
 * The rail on a narrow screen, and standing on a desk: every tool a seat may use can be pressed.
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function railChecks({ page, settle, shot }) {
  const brief = () => page.waitForTimeout(BRIEF_MS);
  const layout = () => page.evaluate(railLayout, '#bare-rail');
  // The board the earlier checks mounted lies over part of a narrow screen: it is done with.
  await page.evaluate(() => {
    if (window.bare) window.bare.dispose();
    window.bare = null;
  });
  const rule = await page.evaluate((cases) => cases.filter(([count, most, held]) => Kit.ui.boardToolsPerLine(count, most) !== held).map(([count, most]) => [count, most, Kit.ui.boardToolsPerLine(count, most)]), RAIL.perLine);
  check('the rail shares its buttons evenly between as few lines as hold them (nine where seven fit: five and four)', rule.length === 0, rule);

  /** Presses every button of the mounted rail in turn, at its middle, and says what the rail reported and whether the tool in hand stayed in view. */
  const pressEach = async () => {
    const count = (await layout()).buttons.length;
    const inHandOutOfView = [];
    for (let index = 0; index < count; index += 1) {
      const button = (await layout()).buttons[index];
      await page.mouse.click(button.x, button.y);
      await brief();
      const pressed = (await layout()).buttons.filter((other) => other.isPressed);
      if (pressed.length !== 1 || !pressed[0].isInside || !pressed[0].isOnTop) inHandOutOfView.push(button.label);
    }
    return { ...(await page.evaluate(() => ({ picked: window.rail.picked, cleared: window.rail.cleared }))), inHandOutOfView };
  };
  /**
   * Takes each tool that has options in hand and says which of its options cannot be reached, before and after
   * one of them is pressed, and whether the press was heard. `least`: the least side an option may have, CSS
   * pixels (a finger's on a phone; any on a desk, where a mouse points). `inRail`: the options must lie inside
   * the rail's own box, as they do when it lies down.
   */
  const optionsOf = async (least, inRail) => {
    const faults = [];
    for (const id of RAIL.withOptions) {
      await page.evaluate((toolId) => document.querySelectorAll('#bare-rail .ui-board-tools-button')[toolId].click(), RAIL.tools.indexOf(id));
      await brief();
      const before = await layout();
      if (before.options.length === 0) faults.push(id + ': no options');
      faults.push(...outOfReach(before.options, least).map((label) => id + ': ' + label));
      if (inRail) faults.push(...outsideRail(before.options).map((label) => id + ' outside the rail: ' + label));
      // The last choice not yet made: for the pen it is "Words", which opens the field the words are typed in.
      const choice = before.options.filter((option) => !option.isPressed).pop();
      const toolBefore = await page.evaluate(() => JSON.stringify(window.rail.tool.value));
      await page.mouse.click(choice.x, choice.y);
      await brief();
      if (toolBefore === (await page.evaluate(() => JSON.stringify(window.rail.tool.value)))) faults.push(id + ': pressing "' + choice.label + '" changed nothing');
      const after = await layout();
      faults.push(...outOfReach(after.options, least).map((label) => id + ' then: ' + label));
      faults.push(...outOfReach(after.buttons, 0).map((label) => id + ' in hand: ' + label));
    }
    return faults;
  };

  for (const phone of RAIL.phones) {
    const wide = phone.width + ' wide';
    await page.setViewportSize(phone);
    await page.evaluate(mountRail, [RAIL.can, { lying: true }]);
    await brief();
    const first = await layout();
    check('a phone ' + wide + ': the rail holds every tool of a seat that may use them all, and the clear button, each whole inside the screen, under nothing, and a thumb wide', first.buttons.length === RAIL.tools.length + 1 && outOfReach(first.buttons, RAIL.thumb).length === 0 && first.box.left >= 0 && first.box.right <= phone.width, { buttons: first.buttons.length, outOfReach: outOfReach(first.buttons, RAIL.thumb), box: first.box });
    check('a phone ' + wide + ': the buttons that do not fit one line are shared evenly with a second', String(first.lines) === String(RAIL.lines), first.lines);
    const pressed = await pressEach();
    check('a phone ' + wide + ': a press on each button picks that tool, the last clears the drawings, and the tool in hand stays in view', String(pressed.picked) === String(RAIL.tools) && pressed.cleared === 1 && pressed.inHandOutOfView.length === 0, pressed);
    const faults = await optionsOf(RAIL.option, true);
    check("a phone " + wide + ": every option of every tool is inside the screen and the rail's own box, under nothing, large enough for a finger, and a press on one is heard", faults.length === 0, faults);
    await shot('rail-phone-' + phone.width);
    // A rail of one tool is narrower than that tool's options: it widens to hold them, so its box is still all it covers.
    await page.evaluate(mountRail, [RAIL.few.can, { lying: true, tools: RAIL.few.tools }]);
    await page.evaluate(() => document.querySelector('#bare-rail .ui-board-tools-button').click());
    await brief();
    const few = await layout();
    const fewWide = few.box.right - few.box.left;
    check('a phone ' + wide + ": a rail of one tool widens to lay that tool's options out in rows, inside its own box and the screen", few.buttons.length === 1 && few.options.length > 0 && fewWide >= RAIL.optionsWide && outsideRail(few.options).length === 0 && outOfReach(few.options, 0).length === 0 && outOfReach(few.buttons, 0).length === 0, { options: few.options.length, wide: fewWide, outsideRail: outsideRail(few.options), outOfReach: outOfReach(few.options, 0) });
  }

  // ---- the board screen on a phone: the page keeps what it draws off the rail, however tall the rail stands
  await page.evaluate(() => window.rail.dispose());
  await page.setViewportSize(RAIL.phones[0]);
  // The screen notices its new width on its next frame: only then is a seat opened as a phone opens it.
  await settle();
  await page.evaluate(() => Kit.boardShow.set({ seat: 'gm', tool: { id: 'draw', shape: 'text' } }));
  await settle();
  const laidOut = await page.evaluate(() => ({ isPhone: document.querySelector('.board-show').hasAttribute('data-phone'), isLying: document.querySelector('.board-show .ui-board-tools').hasAttribute('data-lying') }));
  check("a window narrowed to a phone's width: the board screen lays itself out as a phone's, the rail lying along the bottom", laidOut.isPhone && laidOut.isLying, laidOut);
  const screen = await page.evaluate(railLayout, '.board-show');
  check("the board screen on a phone: the game master's rail and the pen's options are whole inside the screen and under nothing of the page's", screen.buttons.length === RAIL.tools.length + 1 && String(screen.lines) === String(RAIL.lines) && outOfReach(screen.buttons, 0).length === 0 && screen.options.length > 0 && outOfReach(screen.options, 0).length === 0, { lines: screen.lines, buttons: outOfReach(screen.buttons, 0), options: outOfReach(screen.options, 0) });
  await shot('rail-screen-phone');

  // ---- the board screen on a phone: the part of the board the panels leave lies under none of them, the report line included
  /** Runs in the page: the opening the screen hands its board, and each named panel's box, as boxes of the board's. */
  const phoneOpening = (selectors) => {
    const board = document.querySelector('.board-show .ui-board').getBoundingClientRect();
    const open = Kit.boardCamera.opening({ width: board.width, height: board.height, insets: Kit.boardShow.state().insets });
    const opening = { x0: open.x, y0: open.y, x1: open.x + open.width, y1: open.y + open.height };
    const panels = selectors.map((selector) => {
      const element = document.querySelector(selector);
      const box = element ? element.getBoundingClientRect() : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
      return { selector, isShown: box.width > 0 && box.height > 0, box: { x0: box.left - board.left, y0: box.top - board.top, x1: box.right - board.left, y1: box.bottom - board.top } };
    });
    const meets = (first, second) => first.x0 < second.x1 && second.x0 < first.x1 && first.y0 < second.y1 && second.y0 < first.y1;
    return { opening, share: (open.width * open.height) / (board.width * board.height), under: panels.filter((panel) => panel.isShown && meets(opening, panel.box)).map((panel) => panel.selector), shown: panels.filter((panel) => panel.isShown).map((panel) => panel.selector) };
  };
  await page.setViewportSize(RAIL.phones[0]);
  await settle();
  await page.evaluate((sight) => Kit.boardShow.set({ seat: 'gm', tool: { id: 'select' }, sight }), REGIONS.everySight);
  await settle();
  await settle();
  const onPhone = await page.evaluate(phoneOpening, RAIL.phonePanels);
  const phoneLabels = await page.evaluate(showLabels);
  await shot('board-regions-phone-labels');
  check("a phone 390 by 844: the board's opening lies under none of its panels, the report line and the rail included, and every region's label in view is inside it", onPhone.shown.length === RAIL.phonePanels.length && onPhone.under.length === 0 && labelsReadable(phoneLabels), { onPhone, phoneLabels });

  // ---- a short phone with a tool's options open: the title and the sight switches fold away, so the board is not a strip
  await page.setViewportSize(RAIL.phones[1]);
  await settle();
  await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'draw' } }));
  await settle();
  await settle();
  const drawing = await page.evaluate(phoneOpening, RAIL.phonePanels);
  await shot('board-short-phone-folded');
  await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'select' } }));
  await settle();
  await settle();
  const selecting = await page.evaluate(phoneOpening, RAIL.phonePanels);
  check('a phone 320 by 568 with the pen in hand: the title and the sight switches fold away and the board keeps at least ' + RAIL.leastBoardShare + ' of the screen, under no panel; with the plain tool they are back', drawing.share >= RAIL.leastBoardShare && drawing.under.length === 0 && !drawing.shown.includes('.board-show-title') && !drawing.shown.includes('.board-show-sight') && selecting.shown.length === RAIL.phonePanels.length && selecting.under.length === 0, { drawing, selecting });
  await page.evaluate(() => Kit.boardShow.set({ sight: [] }));

  // ---- the desk: one standing line, as it was (the checks above can pass, so their failing means something)
  await page.setViewportSize(WINDOW);
  await settle();
  await page.evaluate(() => Kit.boardShow.set({ seat: 'gm' }));
  await page.evaluate(mountRail, [RAIL.can, { lying: false }]);
  await settle();
  const desk = await layout();
  const upright = await page.evaluate(() => document.querySelector('#bare-rail .ui-board-tools').getAttribute('aria-orientation'));
  check('a desk: the standing rail is one line of every tool, each inside the screen and under nothing', upright === 'vertical' && String(desk.lines) === String([RAIL.tools.length + 1]) && outOfReach(desk.buttons, 0).length === 0, { upright, lines: desk.lines, outOfReach: outOfReach(desk.buttons, 0) });
  const deskPressed = await pressEach();
  const deskFaults = await optionsOf(0, false);
  check('a desk: a press on each button picks that tool, and every option beside the rail can be pressed', String(deskPressed.picked) === String(RAIL.tools) && deskPressed.cleared === 1 && deskFaults.length === 0, { ...deskPressed, deskFaults });
  // A standing rail is limited only when the page says how much room it has: then it too breaks into lines.
  await page.evaluate(mountRail, [RAIL.can, { lying: false, room: RAIL.standingRoom }]);
  await brief();
  const short = await layout();
  check('a standing rail told how much room it has stays inside it, in more lines', short.lines.length > 1 && short.box.bottom - short.box.top <= RAIL.standingRoom && short.buttons.length === RAIL.tools.length + 1 && outOfReach(short.buttons, 0).length === 0, { lines: short.lines, tall: short.box.bottom - short.box.top });
  await page.evaluate(() => window.rail.dispose());
  await settle();
}

/**
 * A path a piece would walk, on a board a test mounts itself: the piece that walks it stands at the path's end as a ghost (its own face at
 * 40 percent, no name, not a button, not read aloud, nothing to press), and takes no room from the others; a target's reticle scales in for a
 * moment when it is first shown and the board then stops repainting for it.
 * @param {{page: Object, settle: function(): Promise<void>}} tools
 */
async function pathChecks({ page, settle }) {
  const bare = (expression, argument) => page.evaluate(expression, argument);
  const pieces = [
    { id: 'wren', x: 2, y: 5, name: 'Wren', colour: '#4fd1c5' },
    { id: 'bram', x: 6, y: 5, name: 'Bram', colour: '#f6ad55' },
  ];
  const walk = [{ x: 2, y: 5 }, { x: 3, y: 5 }, { x: 4, y: 5 }];
  /** Runs in the page: what stands in the board's ghost's place, and what every piece button says. */
  const ghostFacts = () => {
    const root = document.querySelector('#bare-board .ui-board');
    const ghosts = [...root.querySelectorAll('[data-ghost]')];
    const wren = root.querySelector('[data-piece="wren"]').getBoundingClientRect();
    const bram = root.querySelector('[data-piece="bram"]').getBoundingClientRect();
    const cell = (bram.left - wren.left) / 4;
    const ghost = ghosts[0];
    const box = ghost ? ghost.getBoundingClientRect() : null;
    return {
      count: ghosts.length,
      id: ghost ? ghost.dataset.ghost : null,
      isButton: ghost ? ghost.tagName === 'BUTTON' : null,
      isHidden: ghost ? ghost.getAttribute('aria-hidden') === 'true' : null,
      opacity: ghost ? getComputedStyle(ghost).opacity : null,
      takesPress: ghost ? getComputedStyle(ghost).pointerEvents !== 'none' : null,
      hasName: ghost ? !!ghost.querySelector('.ui-board-piece-name') : null,
      cellsRight: box ? Math.round(((box.left + box.width / 2 - (wren.left + wren.width / 2)) / cell) * 100) / 100 : null,
      pieceButtons: root.querySelectorAll('button[data-piece]').length,
      names: [...root.querySelectorAll('.ui-board-piece-name')].length,
    };
  };
  await page.evaluate(mountBare, [BARE.desk, BARE, { pieces, selected: 'wren', overlays: { path: { cells: walk, label: '10 ft, 20 left' } } }]);
  await settle();
  const walking = await bare(ghostFacts);
  check('a path puts the chosen piece at its end as one ghost: its own face, 40 percent, two cells on from where it stands', walking.count === 1 && walking.id === 'ghost:wren' && walking.opacity === '0.4' && walking.cellsRight === 2, walking);
  check('the ghost has no name, is no button, is hidden from a screen reader and takes no press; no other piece gained a name or a button', walking.hasName === false && walking.isButton === false && walking.isHidden === true && walking.takesPress === false && walking.pieceButtons === 2 && walking.names === 2, walking);
  await bare((cells) => (window.bare.signals.overlays.value = { path: { cells, piece: 'bram' } }), walk);
  await settle();
  check("the path's own piece is the one that walks it, whoever is chosen", (await bare(ghostFacts)).id === 'ghost:bram', await bare(ghostFacts));
  await bare((cells) => (window.bare.signals.overlays.value = { reach: { pieceId: 'bram', cells }, path: { cells } }), walk);
  await settle();
  check('with no piece named, the piece the reach is of walks the path, not the chosen one (a person aiming has the target chosen)', (await bare(ghostFacts)).id === 'ghost:bram', await bare(ghostFacts));
  await bare((cells) => (window.bare.signals.overlays.value = { path: { cells } }), walk.slice(0, 1));
  await settle();
  check('a path of no step has no ghost', (await bare(ghostFacts)).count === 0, await bare(ghostFacts));
  await bare(() => (window.bare.signals.overlays.value = {}));
  await settle();
  check('with no path there is no ghost', (await bare(ghostFacts)).count === 0, await bare(ghostFacts));
  // A target's reticle scales in over 150 ms once and the board then paints nothing more for it; under reduced motion it never moves.
  const painted = () => bare(() => window.bare.handle.stats().paints);
  await bare(() => (window.bare.signals.overlays.value = {}));
  await settle();
  const before = await painted();
  await bare(() => (window.bare.signals.overlays.value = { targets: [{ x: 6, y: 5, kind: 'danger' }] }));
  await page.waitForTimeout(RETICLE_WATCH.early);
  const early = await painted();
  await page.waitForTimeout(RETICLE_WATCH.settled);
  const settled = await painted();
  await page.waitForTimeout(RETICLE_WATCH.after);
  const after = await painted();
  check('a target scales in over a few frames when first shown, and the board stops painting for it once it has settled', early - before >= 2 && after === settled, { before, early, settled, after });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await bare(() => (window.bare.signals.overlays.value = {}));
  await settle();
  const still = await painted();
  await bare(() => (window.bare.signals.overlays.value = { targets: [{ x: 6, y: 5, kind: 'danger' }] }));
  await page.waitForTimeout(RETICLE_WATCH.early + RETICLE_WATCH.settled);
  const stillAfter = await painted();
  check('under reduced motion a target is drawn once, in its place, with no scale-in', stillAfter - still <= 2, { still, stillAfter });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await bare(() => window.bare.dispose());
}

/**
 * A foe told from a friend without colour: in grey, its teeth stand out from what lies under them in every state a foe is drawn in
 * (with a ring of its own hue under it, a row the page adds; acting; chosen; far out, where its disc is small), and a friend in the same
 * states has nothing there.
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function toothGreyChecks({ page, settle, shot }) {
  const bare = (expression, argument) => page.evaluate(expression, argument);
  const RED = '#e05252';
  const pieces = [
    { id: 'ringed-foe', x: 2, y: 2, name: 'Bone Warden', colour: RED, states: ['foe', 'ringed'] },
    { id: 'acting-foe', x: 6, y: 2, name: 'Gnawer', colour: RED, states: ['foe', 'turn'] },
    { id: 'chosen-foe', x: 10, y: 2, name: 'Acolyte', colour: RED, states: ['foe'] },
    { id: 'ringed-friend', x: 2, y: 6, name: 'Bram', colour: RED, states: ['ringed'] },
    { id: 'acting-friend', x: 6, y: 6, name: 'Wren', colour: RED, states: ['turn'] },
  ];
  const foes = pieces.filter((piece) => piece.states.includes('foe')).map((piece) => piece.id);
  const friends = pieces.filter((piece) => !piece.states.includes('foe')).map((piece) => piece.id);
  // Plain floor and no grid: the only thing under a tooth is then a ring, and a cobble's own spread of grey
  // neither hides a tooth nor fakes one where a friend has none.
  const plainFloor = { floor: { fill: '--board-floor', detail: 'plain' } };
  await page.evaluate(mountBare, [BARE.desk, BARE, { pieces, selected: 'chosen-foe', terrainLooks: plainFloor, showGrid: false, pieceStates: { ringed: { label: 'ringed', vars: { '--piece-turn': 'block', '--piece-turn-colour': 'var(--board-danger, #ff5d73)' } } } }]);
  // A ripple grows and fades: held still (the ripple is not drawn), the foe and the friend under it are read alike.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The board hands over its handle once it has mounted.
  await settle();
  const greyAt = async (zoom) => {
    await bare((cellPixels) => window.bare.handle.centreOn({ x: 6, y: 4 }, cellPixels), zoom);
    await settle();
    // A friend has no teeth to measure: its lines are laid where a foe's of the same size are.
    const size = await bare(teethOf, foes[0]);
    const where = await Promise.all(pieces.map((piece) => bare(standing, piece.id)));
    const drawnPng = (await page.screenshot()).toString('base64');
    const hiding = await page.addStyleTag({ content: '.ui-board-piece-teeth { visibility: hidden !important; }' });
    const underPng = (await page.screenshot()).toString('base64');
    await hiding.evaluate((element) => element.remove());
    return bare(toothGrey, [drawnPng, underPng, where.map((spot) => ({ ...spot, ...size })), TOOTH_GREY.margin]);
  };
  const seen = { fitted: await greyAt(TOOTH_GREY.zooms.fitted) };
  await shot('board-foe-teeth-grey-fitted');
  seen.far = await greyAt(TOOTH_GREY.zooms.far);
  await shot('board-foe-teeth-grey-far');
  const readAt = (zoom) => foes.every((id) => seen[zoom][id].least >= TOOTH_GREY.contrast);
  const noneAt = (zoom) => friends.every((id) => seen[zoom][id].most < TOOTH_GREY.contrast);
  check("in grey, every tooth of a foe stands out from what lies under it, ringed (a turn ring of its own hue), acting and chosen, at a desk's fitted zoom and far out", readAt('fitted') && readAt('far'), seen);
  check('in grey, a friend in the same states and colour has nothing standing out where a tooth would be', noneAt('fitted') && noneAt('far'), seen);
  // The readings, passed or not: the margin over the bar is a number to watch, not only a verdict.
  console.log('       tooth grey readings (least on each foe, most on each friend; bar ' + TOOTH_GREY.contrast + '): ' + JSON.stringify(seen));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await bare(() => window.bare.dispose());
}

/**
 * The turn marker and the chosen ring (kit/ui/board.js, TURN_LOOK and CHOSEN_LOOK), on the bare board. The marker: a soft ring and a small
 * chevron on the ground under the creature whose turn it is, still, in the colour of `--board-turn`, with one ripple of 600 ms when the
 * turn begins. The chosen ring: solid, 2 pixels, the focus colour, a soft glow, one scale-in of 150 ms, and no rotation. Nothing of a piece
 * loops; reduced motion turns every one-off motion off.
 */
/** The bare board of these checks: the page's first board may be another (the kit's screen). */
const BARE_BOARD = '#bare-board .ui-board';
const MOTION = { rippleMs: 600, scaleInMs: 150, chosenPixels: 2, soonMs: 40, afterMs: 900, laterMs: 250, turnColour: '#00ff00' };
/**
 * Runs in the page: the animations of one piece and what it draws, by name, with each one's duration, iteration count and state.
 * @param {string} id
 */
const motionOf = (id) => {
  const piece = document.querySelector('#bare-board [data-piece="' + id + '"]');
  const animations = piece.getAnimations({ subtree: true }).map((animation) => {
    const timing = animation.effect.getComputedTiming();
    return { name: animation.animationName, duration: timing.duration, iterations: timing.iterations, state: animation.playState };
  });
  const chosen = piece.querySelector('.ui-board-piece-chosen'), turn = piece.querySelector('.ui-board-piece-turn');
  const glide = getComputedStyle(piece).transitionDuration;
  const ring = chosen && getComputedStyle(chosen);
  return {
    animations, glide,
    chosen: ring && { style: ring.borderTopStyle, width: ring.borderTopWidth, colour: ring.borderTopColor, shadow: ring.boxShadow, transform: ring.transform, name: ring.animationName },
    turn: turn && { display: getComputedStyle(turn).display, chevron: getComputedStyle(turn, '::before').content, rippleName: getComputedStyle(turn, '::after').animationName, rippleColour: getComputedStyle(turn, '::after').borderTopColor, ringColour: getComputedStyle(turn).borderTopColor },
  };
};
/** Runs in the page: how many rules of the page's style sheets that name a piece of the board also loop (an infinite animation). */
const loopingPieceRules = () => Array.from(document.styleSheets).flatMap((sheet) => { try { return Array.from(sheet.cssRules); } catch (error) { return []; } })
  .filter((rule) => /ui-board-piece/.test(rule.cssText) && /infinite/.test(rule.cssText)).length;
/**
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function turnChecks({ page, settle, shot }) {
  const bare = (expression, argument) => page.evaluate(expression, argument);
  const pieces = [
    { id: 'hero', x: 3, y: 3, name: 'Wren', colour: '#4fd1c5', bar: 0.8, states: [] },
    { id: 'foe', x: 7, y: 3, name: 'Gnawer', colour: '#e05252', states: ['foe'] },
  ];
  const acting = [{ ...pieces[0], states: ['turn'] }, pieces[1]];
  await page.evaluate(mountBare, [BARE.desk, BARE, { pieces, namesShow: 'always' }]);
  await settle();
  const quiet = await bare(motionOf, 'hero');
  check('a piece with no turn has no ripple running and no chosen ring', quiet.animations.length === 0 && quiet.chosen === null && quiet.turn.display === 'none', quiet);

  // ---- the turn begins: one ripple, 600 ms, once; then still
  await page.evaluate(setBare, { pieces: acting });
  await page.waitForTimeout(MOTION.soonMs);
  const started = await bare(motionOf, 'hero');
  const ripples = started.animations.filter((animation) => animation.name === 'ui-board-ripple');
  check('when a turn begins the marker plays one ripple of 600 ms, once', ripples.length === 1 && ripples[0].duration === MOTION.rippleMs && ripples[0].iterations === 1 && started.animations.length === 1, started);
  await page.waitForTimeout(MOTION.afterMs);
  const still = await bare(motionOf, 'hero');
  check('after the ripple the marker is still: a ring and a chevron, and nothing running', still.animations.every((animation) => animation.state === 'finished') && still.turn.display === 'block' && still.turn.chevron !== 'none' && (await bare(loopingAnimations, BARE_BOARD)) === 0, still);
  await page.evaluate(setBare, { pieces: acting.map((piece) => ({ ...piece })) });
  await page.waitForTimeout(MOTION.soonMs);
  const handedAgain = await bare(motionOf, 'hero');
  check('the same turn handed again does not ripple again', handedAgain.animations.every((animation) => animation.state === 'finished'), handedAgain);
  await shot('board-turn-still');

  // ---- the marker's colour is the board's turn colour
  await bare((colour) => document.querySelector('#bare-board .ui-board').style.setProperty('--board-turn', colour), MOTION.turnColour);
  const coloured = await bare(motionOf, 'hero');
  const [, red, green, blue] = (coloured.turn.rippleColour.match(/(\d+)\D+(\d+)\D+(\d+)/) || []).map(Number);
  check('the marker is drawn in the colour of --board-turn, read from the board', red === 0 && green === 255 && blue === 0, coloured.turn);
  await bare(() => document.querySelector('#bare-board .ui-board').style.removeProperty('--board-turn'));

  // ---- the chosen ring: solid, 2 pixels, the focus colour, a soft glow, one scale-in of 150 ms, no rotation
  await page.evaluate(setBare, { selected: 'foe' });
  await page.waitForTimeout(MOTION.soonMs);
  const choosing = await bare(motionOf, 'foe');
  const scaleIn = choosing.animations.filter((animation) => animation.name === 'ui-board-chosen-in');
  check('a piece that is chosen gets one scale-in of 150 ms', scaleIn.length === 1 && scaleIn[0].duration === MOTION.scaleInMs && scaleIn[0].iterations === 1, choosing);
  await page.waitForTimeout(MOTION.afterMs);
  const chosen = await bare(motionOf, 'foe');
  await page.waitForTimeout(MOTION.laterMs);
  const later = await bare(motionOf, 'foe');
  const accent = await bare(tokenBytes, '--board-accent');
  const ringColour = (chosen.chosen.colour.match(/\d+/g) || []).slice(0, 3).map(Number);
  check('the chosen ring is solid, 2 pixels, in the focus colour, with a soft glow', chosen.chosen.style === 'solid' && chosen.chosen.width === MOTION.chosenPixels + 'px' && isNear(ringColour, accent) && chosen.chosen.shadow !== 'none', { chosen: chosen.chosen, accent });
  check('the chosen ring does not turn: its transform is the same a quarter of a second on, and has no rotation in it', chosen.chosen.transform === later.chosen.transform && /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/.test(later.chosen.transform) && later.animations.every((animation) => animation.state === 'finished'), { chosen: chosen.chosen, later: later.chosen });
  check('nothing of a piece loops: no animation of the board is infinite, and no rule of a piece names one', (await bare(loopingAnimations, BARE_BOARD)) === 0 && (await bare(loopingPieceRules)) === 0, { looping: await bare(loopingAnimations, BARE_BOARD), rules: await bare(loopingPieceRules) });
  await shot('board-chosen-ring');

  // ---- the measure can see a loop: one that is added is counted
  const sheet = await page.addStyleTag({ content: '@keyframes test-loop { to { opacity: 0.5; } } #bare-board .ui-board-piece-name { animation: test-loop 1s linear infinite; }' });
  check('control: both measures count an animation that never ends', (await bare(loopingAnimations, BARE_BOARD)) > 0 && (await bare(loopingPieceRules)) > 0, { looping: await bare(loopingAnimations, BARE_BOARD), rules: await bare(loopingPieceRules) });
  await sheet.evaluate((element) => element.remove());

  // ---- reduced motion: no one-off motion at all
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(setBare, { selected: null, pieces: pieces });
  await settle();
  await page.evaluate(setBare, { selected: 'hero', pieces: acting });
  await page.waitForTimeout(MOTION.soonMs);
  const calm = await bare(motionOf, 'hero');
  check('with reduced motion a turn has no ripple, a chosen piece no scale-in and a piece no glide: nothing of the piece animates, and the ring and chevron stay', calm.animations.length === 0 && calm.glide === '0s' && calm.chosen.name === 'none' && calm.turn.display === 'block' && calm.turn.chevron !== 'none', calm);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await bare(() => window.bare.dispose());
}

/**
 * Stillness when asked for, on the board screen.
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function stillChecks({ page, settle, shot }) {
  // ---- stillness when asked for: no rule of the board outranks it, in the style sheet or in the canvas loop
  const twoLooks = async () => {
    const first = await page.evaluate(canvasSum, 'light');
    await page.waitForTimeout(FLICKER_MS);
    return first !== (await page.evaluate(canvasSum, 'light'));
  };
  await page.evaluate(() => Kit.boardShow.set({ selected: 'wren' }));
  await settle();
  const lively = { loops: await page.evaluate(loopingAnimations), lightMoves: await twoLooks() };
  check('with motion allowed no piece of the board animates on and on, and the firelight flickers (the measure can see motion)', lively.loops === 0 && lively.lightMoves, lively);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settle();
  const calm = { animations: await page.evaluate(runningAnimations), lightMoves: await twoLooks() };
  check('with reduced motion no animation of the board runs and the firelight holds still', calm.animations === 0 && !calm.lightMoves, calm);
  await shot('board-still');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}

/**
 * What a game master and a player can read on a phone and at a desk: every region's label above the pieces, and
 * every name whose piece is in the opening wholly inside it (not under a panel, not past the screen's edge).
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function openingChecks({ page, settle, shot }) {
  const fitView = () => page.evaluate(() => Array.from(document.querySelectorAll('.board-show button')).find((button) => button.textContent === 'Fit').click());
  const screenNames = () => page.evaluate(() => Kit.boardShow.state().insets).then((insets) => page.evaluate(namesOutOfOpening, ['.board-show', insets, OPENING.panels]));

  // ---- a game master on a phone, on Fit, with every sight switch on: each label's words above any piece under it
  await page.evaluate((sight) => Kit.boardShow.set({ seat: 'gm', tool: { id: 'select' }, sight }), REGIONS.everySight);
  const stackings = {};
  for (const size of RAIL.phones) {
    await page.setViewportSize(size);
    await settle();
    await fitView();
    await settle();
    await settle();
    stackings[size.width + 'x' + size.height] = await page.evaluate(chipStacking, [null, SOLID_ALPHA]);
  }
  const short = RAIL.phones[1];
  await shot('board-regions-labels-short-phone');
  // The reject arm: the same reader, told the chips lie on the regions canvas (where they once were drawn), finds them covered.
  const underPieces = await page.evaluate(chipStacking, ['.ui-board-regions', SOLID_ALPHA]);
  const shortStacking = stackings[short.width + 'x' + short.height];
  check('a game master on a phone on Fit (320 by 568 and 390 by 844): every region\'s label is drawn above the pieces, so no piece covers its words, some lying on a piece at 320 by 568', Object.values(stackings).every(chipsAbovePieces) && shortStacking.labels.some((label) => label.onPieces.length > 0), stackings);
  check('the label reader sees a covered label: a chip on the regions canvas, under the pieces, is covered by the pieces it meets', underPieces.labels.some((label) => label.coveredBy.length > 0), underPieces);
  await page.evaluate(() => Kit.boardShow.set({ sight: [] }));

  // ---- names inside the opening: a player at 320 by 568 on her own piece, a game master at 390 by 844, a desk panned
  const names = {};
  await page.setViewportSize(short);
  await settle();
  await page.evaluate(() => Kit.boardShow.set({ seat: 'ann' }));
  await settle();
  await settle();
  names.playerShortPhone = await screenNames();
  await page.setViewportSize(RAIL.phones[0]);
  await settle();
  await page.evaluate(() => Kit.boardShow.set({ seat: 'gm' }));
  await settle();
  await settle();
  names.gameMasterPhone = await screenNames();
  await shot('board-names-gm-phone');
  await page.setViewportSize(WINDOW);
  await settle();
  await page.evaluate(() => Kit.boardShow.set({ seat: 'gm' }));
  await settle();
  await settle();
  await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'pan' } }));
  const middle = { x: WINDOW.width / 2, y: WINDOW.height / 2 };
  for (const [index, pan] of OPENING.deskPans.entries()) {
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(middle.x + pan.x, middle.y + pan.y, { steps: OPENING.panSteps });
    await page.mouse.up();
    await settle();
    names['deskPanned' + index] = await screenNames();
  }
  await page.evaluate(() => Kit.boardShow.set({ tool: { id: 'select' } }));
  check('every name whose piece is in the opening lies wholly inside it, under no panel and not past the screen\'s edge: a player at 320 by 568, a game master at 390 by 844, a desk panned four ways', Object.values(names).every((seen) => seen.checked > 0 && seen.out.length === 0), names);

  // ---- the same on the bare board, a piece one half cell from the right edge: with the four places its name turns
  // inside; held to the one place below (a page's own list), it runs past the edge, and the reader sees that
  const edge = OPENING.edgePiece;
  await page.evaluate(mountBare, [BARE.phone, BARE, { pieces: [edge.piece], namePlaces: undefined }]);
  await settle();
  await page.evaluate(([piece, box, zoom, fromEdge]) => window.bare.handle.centreOn({ x: piece.x + 0.5 + (box.width / 2 - fromEdge * zoom) / zoom, y: piece.y + 0.5 }, zoom), [edge.piece, BARE.phone, edge.zoom, edge.fromEdgeCells]);
  await settle();
  await settle();
  const turned = await page.evaluate(namesOutOfOpening, ['#bare-board', {}, null]);
  await page.evaluate(setBare, { namePlaces: [edge.onlyPlace] });
  await settle();
  const held = await page.evaluate(namesOutOfOpening, ['#bare-board', {}, null]);
  check('a name whose piece stands half a cell from the right edge turns inside rather than run off the screen', turned.checked === 1 && turned.out.length === 0, turned);
  check('the name reader sees a name past the edge: held to the place below, the same name runs off the screen', held.checked === 1 && held.out.length === 1, held);
  await page.evaluate(() => window.bare.dispose());
  await page.setViewportSize(WINDOW);
  await settle();
}

/**
 * Name plates beside their tokens (kit/ui/board.js, Kit.boardGeometry.namePlaces), read off the page on squares and on pointy hexagons: where
 * three tokens stand in a row and one pair stands across rows, with a region whose label chip lies among them. `zooms` are cells in CSS
 * pixels (a roomy one, a desk's fitted one, a phone's); `slack` how far, CSS pixels, two boxes may come into each other and still be taken for
 * touching, not overlapping (the pill's own antialiased edge); `ellipsis` the least a shortened plate may be left, CSS pixels.
 */
const PLATES = {
  tilings: ['square', 'hex-pointy'],
  zooms: [60, 36, 26],
  /** At this zoom and below, side by side, two plates would meet below their tokens: they take one side each. At a roomier zoom both may lie below. */
  stackFrom: 36,
  slack: 0.5,
  /** The narrowest a cut-short plate may be left, CSS pixels: a few letters and the ellipsis (NAME_BOX.leastPixels is 56 less the pill's own padding). */
  leastCutWidth: 48,
  row: [{ id: 'first', x: 3, y: 3, name: 'Wren' }, { id: 'second', x: 4, y: 3, name: 'Bram' }, { id: 'third', x: 5, y: 3, name: 'Isolde the Unwavering' }],
  pair: [{ id: 'upper', x: 8, y: 1, name: 'Tamsin' }, { id: 'lower', x: 8, y: 2, name: 'Gnawer' }],
  region: { id: 'hall', look: 'plain', label: 'Wren sees', cells: [{ x: 2, y: 4 }, { x: 3, y: 4 }, { x: 4, y: 4 }, { x: 2, y: 5 }, { x: 3, y: 5 }, { x: 4, y: 5 }] },
  colour: '#4fd1c5',
  /** A name too long for its plate, with a word of state and hit points: the name is what gives way. */
  figured: { id: 'long', x: 5, y: 3, name: 'Isolde the Unwavering of the Seven Hills', note: 'Snared', barLabel: '12/22', colour: '#4fd1c5' },
};
/** The boards on hexagons: a map of open floor, where things are, and how far a cell's centre may sit from where a press lands. */
const HEX_BOARD = {
  box: { left: 300, top: 120, width: 800, height: 600 },
  map: ['..........', '..........', '..........', '..........', '..........', '..........'],
  /** The cell a piece starts on, the cell it is dragged to, and a cell tapped with nothing on it. */
  piece: { id: 'wren', x: 2, y: 2, name: 'Wren', colour: '#4fd1c5' },
  dragTo: { x: 5, y: 3 },
  tapped: { x: 7, y: 4 },
  /** A door on this side of this cell (by the grid's own names), pressed a little inside its side. */
  door: { x: 4, y: 1, sides: { 'hex-pointy': 'northeast', 'hex-flat': 'north' } },
  /** Pixels a press is moved in from a door's side, toward the cell's middle: a mouse's reach is under a pixel or two at this zoom. */
  doorInsetPx: 3,
  /** Steps the hand takes on a drag; and how far (CSS pixels) the piece's middle may sit from the hand when held. */
  dragSteps: 6,
  heldSlack: 2,
  /** Milliseconds left after each step of the hand for the board to draw it (a few frames), and the step from which the piece is held: the first only passes the slop. */
  frameWaitMs: 80,
  /** How far a held piece is lifted above the hand, as a share of a cell (the board's own --piece-lift while dragging: -0.12 cells). */
  heldLiftShare: 0.12,
  firstHeldStep: 2,
  /** The seen cell and unseen cell of the fog check, and how much brighter (sum of red, green and blue, 0 to 765) the seen cell's ground must read than the fog. */
  seen: { x: 1, y: 1 },
  unseen: { x: 8, y: 4 },
  fogBrighterBy: 60,
  /** The art: a square picture laid with its corner off the board (a calibrated map's margin), and where inside and beyond the board to read it. */
  art: { x: -1.5, y: -1.5, w: 14, h: 10, colour: '#ff00ff', side: 8 },
  artInside: { x: 1, y: 1 },
  /** How much more red and blue than green a pixel of the magenta picture carries, 0 to 255, however the ground tints it. */
  artShowsBy: 40,
  /** How far past the board's rim the pixels are read, in cells (several, since the fog thins over a short way); the most a channel may differ with the picture there (0 to 255); the fewest points that make the reading mean something. */
  rimOutwardCells: [0.03, 0.06, 0.09, 0.12],
  pixelDifference: 6,
  leastRimPoints: 20,
};

/**
 * A board on each grid of hexagons, pressed and dragged the way a person would: a tap names the hexagon under
 * it, a held piece's middle follows the hand and lands on the hexagon it ends over, a door is worked from its
 * side, the fog is dark over hexagons it does not light, art placed past the board's edge shows only on the board,
 * and the arrow keys walk the cursor.
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function hexChecks({ page, settle, shot }) {
  const lit = (grid, seen) => Array.from({ length: grid.map.length * grid.map[0].length }, (_unused, index) => (seen.some((cell) => cell.y * grid.map[0].length + cell.x === index) ? 1 : 0));
  for (const tilingId of ['hex-pointy', 'hex-flat']) {
    const side = HEX_BOARD.door.sides[tilingId];
    const grid = { tiling: tilingId, map: HEX_BOARD.map, pieces: [HEX_BOARD.piece], edges: [{ x: HEX_BOARD.door.x, y: HEX_BOARD.door.y, side, isDoor: true, blocksSight: true, blocksMove: true }], light: null, art: [] };
    await page.evaluate(mountOnGrid, [HEX_BOARD.box, BARE, grid]);
    await settle();
    const centreOf = (cell) => page.evaluate(([tiling, at]) => window.bare.handle.toClient(Kit.tiling.of(tiling).centre(at)), [tilingId, cell]);
    await shot('board-' + tilingId + '-plain');

    // A tap on an empty hexagon names it.
    const tapAt = await centreOf(HEX_BOARD.tapped);
    await page.mouse.click(tapAt.x, tapAt.y);
    await settle();
    const taps = await page.evaluate(() => window.bare.intents.filter((intent) => intent.type === 'cellChosen'));
    check(tilingId + ': a tap on a hexagon chooses that hexagon', taps.length === 1 && taps[0].x === HEX_BOARD.tapped.x && taps[0].y === HEX_BOARD.tapped.y, taps);

    // A held piece follows the hand and lands on the hexagon the hand ends over.
    const from = await centreOf(HEX_BOARD.piece), to = await centreOf(HEX_BOARD.dragTo);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    let heldOff = 0;
    for (let step = 1; step <= HEX_BOARD.dragSteps; step++) {
      const hand = { x: from.x + ((to.x - from.x) * step) / HEX_BOARD.dragSteps, y: from.y + ((to.y - from.y) * step) / HEX_BOARD.dragSteps };
      await page.mouse.move(hand.x, hand.y);
      await page.waitForTimeout(HEX_BOARD.frameWaitMs);
      if (step < HEX_BOARD.firstHeldStep) continue;
      const middle = await page.evaluate(bareMiddleOf, HEX_BOARD.piece.id);
      const lift = HEX_BOARD.heldLiftShare * middle.cell;
      heldOff = Math.max(heldOff, Math.hypot(middle.x - hand.x, middle.y + lift - hand.y));
    }
    await page.mouse.up();
    await settle();
    const moves = await page.evaluate(() => window.bare.intents.filter((intent) => intent.type === 'pieceMoved'));
    check(tilingId + ': a held piece\'s middle follows the hand (lifted a little above it), within ' + HEX_BOARD.heldSlack + ' px', heldOff <= HEX_BOARD.heldSlack, heldOff);
    check(tilingId + ': a piece dropped over a hexagon is moved onto it', moves.length === 1 && moves[0].to.x === HEX_BOARD.dragTo.x && moves[0].to.y === HEX_BOARD.dragTo.y, moves);

    // A door on a side is worked from a press a little inside the side, and a press at the cell's middle is no door.
    await page.evaluate(() => (window.bare.intents.length = 0));
    const doorSide = await page.evaluate(([tiling, cell, doorSideName]) => {
      const tilingOf = Kit.tiling.of(tiling), segment = Kit.boardGeometry.sideSegment(cell, doorSideName, tilingOf);
      return { middle: { x: (segment.x0 + segment.x1) / 2, y: (segment.y0 + segment.y1) / 2 }, centre: tilingOf.centre(cell) };
    }, [tilingId, HEX_BOARD.door, side]);
    const zoom = await page.evaluate(() => window.bare.handle.camera().zoom);
    const inward = { x: doorSide.centre.x - doorSide.middle.x, y: doorSide.centre.y - doorSide.middle.y }, inwardLength = Math.hypot(inward.x, inward.y);
    const pressedAt = await page.evaluate(clientOfBoardPoint, { x: doorSide.middle.x + (inward.x / inwardLength) * (HEX_BOARD.doorInsetPx / zoom), y: doorSide.middle.y + (inward.y / inwardLength) * (HEX_BOARD.doorInsetPx / zoom) });
    await page.mouse.click(pressedAt.x, pressedAt.y);
    await settle();
    const doors = await page.evaluate(() => window.bare.intents.filter((intent) => intent.type === 'doorToggled'));
    check(tilingId + ': a press just inside the side a door stands on works that door', doors.length === 1, doors);
    const inMiddle = await page.evaluate(clientOfBoardPoint, doorSide.centre);
    await page.evaluate(() => (window.bare.intents.length = 0));
    await page.mouse.click(inMiddle.x, inMiddle.y);
    await settle();
    const none = await page.evaluate(() => window.bare.intents.filter((intent) => intent.type === 'doorToggled'));
    check(tilingId + ': a press at the middle of that cell works no door', none.length === 0, none);

    // The fog: dark over hexagons the light does not reach, clear over the one it does.
    await page.evaluate(setBare, { light: lit(grid, [HEX_BOARD.seen]) });
    await settle();
    await settle();
    const brightness = ([red, green, blue]) => red + green + blue;
    const centreIn = ([tiling, cell]) => Kit.tiling.of(tiling).centre(cell);
    const clear = await page.evaluate(pixelAtBoardPoint, ['under', await page.evaluate(centreIn, [tilingId, HEX_BOARD.seen])]);
    const dark = await page.evaluate(pixelAtBoardPoint, ['under', await page.evaluate(centreIn, [tilingId, HEX_BOARD.unseen])]);
    await shot('board-' + tilingId + '-fog');
    check(tilingId + ': the hexagon the light reaches reads brighter than one it does not (' + brightness(clear) + ' against ' + brightness(dark) + ')', brightness(clear) >= brightness(dark) + HEX_BOARD.fogBrighterBy, { clear, dark });
    await page.evaluate(setBare, { light: null });

    // Art with its corner past the board's edge shows on the board and not beyond it.
    const address = await page.evaluate(flatPicture, [HEX_BOARD.art.colour, HEX_BOARD.art.side]);
    await page.evaluate(setBare, { art: [{ id: 'picture', src: address, x: HEX_BOARD.art.x, y: HEX_BOARD.art.y, w: HEX_BOARD.art.w, h: HEX_BOARD.art.h }] });
    await settle();
    await settle();
    // The art lies under the ground, so what is read is the art canvas's neighbour: the whole under canvas, where the picture was painted, then the ground over it, so the test hides the ground by asking for a board of no ground at the edge.
    const inside = await page.evaluate(pixelAtBoardPoint, ['under', await page.evaluate(([tiling, cell]) => Kit.tiling.of(tiling).centre(cell), [tilingId, HEX_BOARD.artInside])]);
    // The picture is one colour, magenta: green is the least of the three where it shows, so green well under red and blue says the art is drawn.
    check(tilingId + ': art laid under the board shows on a hexagon of the board (the picture is read: ' + inside.slice(0, 3).join(', ') + ')', inside[0] - inside[1] >= HEX_BOARD.artShowsBy && inside[2] - inside[1] >= HEX_BOARD.artShowsBy, inside);
    // Just outside the board's rim the fog is thin: art that is not clipped to the board would show there, so the same points are read with and without the picture.
    const rimWith = await page.evaluate(rimPixelsOutside, [tilingId, HEX_BOARD.map[0].length, HEX_BOARD.map.length, HEX_BOARD.rimOutwardCells]);
    await page.evaluate(setBare, { art: [] });
    await settle();
    await settle();
    const rimWithout = await page.evaluate(rimPixelsOutside, [tilingId, HEX_BOARD.map[0].length, HEX_BOARD.map.length, HEX_BOARD.rimOutwardCells]);
    const changedByArt = rimWith.filter((pixel, index) => pixel.some((channel, at) => Math.abs(channel - rimWithout[index][at]) > HEX_BOARD.pixelDifference));
    check(tilingId + ': art laid past the board\'s edge paints nothing outside the board: ' + rimWith.length + ' points just past its rim read the same with and without the picture', rimWith.length >= HEX_BOARD.leastRimPoints && changedByArt.length === 0, { points: rimWith.length, changed: changedByArt.slice(0, 3) });

    // The arrow keys walk the cursor: each press of one key moves it, on every row and column.
    await page.evaluate(() => (window.bare.intents.length = 0));
    await page.focus('#bare-board .ui-board');
    const steps = [];
    for (let press = 0; press < 3; press++) {
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await settle();
      steps.push(await page.evaluate(() => window.bare.intents.filter((intent) => intent.type === 'cellChosen').map((intent) => intent.y)));
    }
    const rows = steps[steps.length - 1];
    check(tilingId + ': three presses of the down arrow take the cursor down three rows', rows.length >= 3 && rows[rows.length - 1] - rows[rows.length - 3] === 2, steps);
    await page.evaluate(() => window.bare.dispose());
  }
}

/**
 * The overlays that lie over the ground: an area's outline is worked out once for the array of cells a page keeps, a change of areas
 * repaints the ground canvas and no other, a veil darkens the ground it names, and the grid is drawn as strongly as the page asks.
 * @param {{page: Object, settle: function(): Promise<void>}} tools
 */
async function areaChecks({ page, settle }) {
  const ABOVE_AT = { x: 5, y: 3 };
  const AREA_CELLS = [{ x: 7, y: 2 }, { x: 8, y: 2 }, { x: 7, y: 3 }, { x: 8, y: 3 }, { x: 9, y: 3 }];
  const OUTSIDE_CELL = { x: 10, y: 6 };
  const under = (point) => page.evaluate(pixelUnderBare, ['under', 'above', ABOVE_AT, point]);
  const stats = () => page.evaluate(() => window.bare.handle.stats());
  await page.evaluate(mountBare, [BARE.desk, BARE, { areas: [], veils: [], gridStrength: undefined, showGrid: true }]);
  await settle();
  await page.evaluate(() => {
    window.outlineCalls = 0;
    const real = Kit.boardGeometry.outline;
    window.restoreOutline = () => (Kit.boardGeometry.outline = real);
    Kit.boardGeometry.outline = (...args) => {
      window.outlineCalls += 1;
      return real(...args);
    };
  });
  const calls = () => page.evaluate(() => window.outlineCalls);
  const area = (cells) => [{ id: 'walk', cells, kind: 'reach' }];
  const kept = AREA_CELLS.slice();
  await page.evaluate(setBare, { areas: area(kept) });
  await settle();
  const first = await calls();
  await page.evaluate(setBare, { gridStrength: 0.5 });
  await settle();
  await page.evaluate(setBare, { gridStrength: 0.3 });
  await settle();
  check('an area is outlined once for the array of cells the page keeps, however often the board is painted again', first === 1 && (await calls()) === 1, { first, later: await calls() });
  await page.evaluate(setBare, { areas: area(kept.slice()) });
  await settle();
  check('the outline is worked out again when the page hands a new array of cells', (await calls()) === 2, await calls());
  await page.evaluate(() => window.restoreOutline());

  const before = await stats();
  await page.evaluate(setBare, { areas: area(AREA_CELLS.slice(0, 3)) });
  await settle();
  const after = await stats();
  check('a change of areas repaints the ground canvas and no other', after.underPaints > before.underPaints && after.lightPaints === before.lightPaints && after.regionsPaints === before.regionsPaints && after.overPaints === before.overPaints, { before, after });

  const inside = await under(AREA_CELLS[0]);
  const outside = await under(OUTSIDE_CELL);
  await page.evaluate(setBare, { areas: [] });
  await settle();
  const bareInside = await under(AREA_CELLS[0]);
  check('the ground of an area is tinted and the ground beside it is not', inside.join() !== bareInside.join(), { inside, bareInside });
  const bareOutside = await under(OUTSIDE_CELL);
  check('ground the area does not cover is as it was without one', outside.join() === bareOutside.join(), { outside, bareOutside });

  await page.evaluate(setBare, { veils: [{ id: 'unseen', cells: AREA_CELLS }] });
  await settle();
  const veiled = await under(AREA_CELLS[0]);
  const beside = await under(OUTSIDE_CELL);
  check('a veil darkens the ground it names and leaves the rest as it was', veiled.join() !== bareInside.join() && beside.join() === bareOutside.join(), { veiled, bareInside, beside, bareOutside });
  await page.evaluate(setBare, { veils: [] });
  await settle();

  // The grid line between two open cells lies on the boundary of cells 1 and 2 in row 6: its pixel is brighter when it is asked for more.
  const lineAt = async (strength) => {
    await page.evaluate(setBare, { gridStrength: strength });
    await settle();
    return under({ x: 4, y: 6.5 }).then((pixel) => pixel);
  };
  const faint = await lineAt(0.05), strong = await lineAt(0.9);
  check('the grid is drawn at the strength the page asks for: the line between two cells changes with it', faint.join() !== strong.join(), { faint, strong });
  await page.evaluate(() => window.bare.dispose());
}

/**
 * The pieces of the token checks, on the bare board's map (12 by 8): six that differ in health and in what is happening to them, and one that is
 * remembered. `aimed` stands where the page's overlay aims; `acting` is in the turn state.
 */
const TOKEN = {
  pieces: [
    { id: 'full', x: 2, y: 1, name: 'Fenwick', colour: '#4fd1c5', bar: 1 },
    { id: 'hurt', x: 5, y: 1, name: 'Hester', colour: '#f6ad55', bar: 0.5 },
    { id: 'nobar', x: 8, y: 1, name: 'Nimble', colour: '#7ddc8a' },
    { id: 'acting', x: 2, y: 4, name: 'Acton', colour: '#b794f4', bar: 1, states: ['turn'] },
    { id: 'aimed', x: 5, y: 4, name: 'Aimee', colour: '#e05252', bar: 1 },
    { id: 'spare', x: 8, y: 4, name: 'Sparrow', colour: '#63b3ed', bar: 1 },
    { id: 'gone', x: 10, y: 6, name: 'Cinder Wisp', colour: '#e05252', states: ['remembered'], barLabel: '3/3' },
  ],
  aim: { x: 5, y: 4 },
  /** A cell of bare floor with no piece near it, where a tap lands on the ground. */
  groundCell: { x: 0.5, y: 7.5 },
  /** The brightest a name plate's background may be (a dark pill), the darkest its text may be (pale text), and the smallest text, CSS pixels. */
  plate: { mostBackground: 0.25, leastInk: 0.7, leastFont: 12 },
  /** The key a page may name in place of Alt. */
  otherKey: 'Shift',
  /** Pointer ids of the touch taps. */
  finger: 7,
};
/** Runs in the page: what each piece of the bare board shows now. */
const tokenStates = () =>
  Object.fromEntries(
    Array.from(document.querySelectorAll('#bare-board [data-piece]')).map((element) => {
      const shown = (node) => !!node && getComputedStyle(node).display !== 'none';
      const plate = element.querySelector('.ui-board-piece-name');
      return [
        element.dataset.piece,
        {
          plate: shown(plate),
          name: shown(plate) && shown(element.querySelector('.ui-board-piece-who')),
          figures: Array.from(element.querySelectorAll('.ui-board-piece-name em')).some(shown),
          lost: !!element.querySelector('.ui-board-piece-health.is-lost'),
          kept: !!element.querySelector('.ui-board-piece-health.is-kept'),
          oldBar: element.querySelectorAll('.ui-board-piece-bar, .ui-board-piece-bar-track').length,
          rings: element.querySelectorAll('.ui-board-piece-chosen').length,
        },
      ];
    })
  );
/** Runs in the page: the middle of a piece of the bare board in the window. */
const tokenCentre = (id) => {
  const box = document.querySelector('#bare-board [data-piece="' + id + '"]').getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};
/** Runs in the page: a tap of a finger (pointer events of type touch) at a point of the window, as the board hears it. */
const touchTap = ([point, finger]) => {
  const target = document.elementFromPoint(point.x, point.y);
  const row = (type) => new PointerEvent(type, { pointerId: finger, pointerType: 'touch', isPrimary: true, clientX: point.x, clientY: point.y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true });
  target.dispatchEvent(row('pointerdown'));
  target.dispatchEvent(row('pointerup'));
};
/** Runs in the page: the plate of a piece, in the terms the label style is held to. */
const plateLook = (id) => {
  const element = document.querySelector('#bare-board [data-piece="' + id + '"] .ui-board-piece-name'), style = getComputedStyle(element);
  const luminance = (text) => {
    const [red, green, blue] = (text.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    return (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  };
  return { background: luminance(style.backgroundColor), ink: luminance(style.color), font: parseFloat(style.fontSize), edge: style.boxShadow };
};

/**
 * What a token shows: one ring, health only where it tells something, names on intent (kit/ui/board.js, Kit.boardPicture.revealOf).
 * @param {{page: Object, settle: function(): Promise<void>}} tools
 */
async function tokenChecks({ page, settle }) {
  const mount = (props) => page.evaluate(mountBare, [BARE.desk, { ...BARE, pieces: TOKEN.pieces }, { overlays: { targets: [TOKEN.aim] }, namesShow: null, namesKey: null, showFiguresFrom: null, ...props }]);
  const states = () => page.evaluate(tokenStates);
  const names = (all) => Object.entries(all).filter(([, state]) => state.name).map(([id]) => id).sort();
  await mount({});
  await settle();
  await page.mouse.move(1, 1);
  await settle();
  const rest = await states();
  check('at rest, with the default, only the creature whose turn it is and the one aimed at show a name; the one a state gives words to ("last seen") shows its words and not its name', names(rest).join() === ['acting', 'aimed'].join() && rest.gone.plate && !rest.gone.name, { names: names(rest), gone: rest.gone });
  check('at full health nothing is drawn of it, at rest: no darkened segment, no lightened one', !rest.full.lost && !rest.full.kept && !rest.spare.lost && !rest.spare.kept, { full: rest.full, spare: rest.spare });
  check('below full health the lost part of the ring is darkened at rest, and the kept part is not lightened', rest.hurt.lost && !rest.hurt.kept, rest.hurt);
  check('every token wears one ring: no second ring, no bar track, and the chosen ring only on the chosen one', Object.values(rest).every((state) => state.oldBar === 0 && state.rings === 0), rest);

  const acting = (await states()).acting;
  check('the creature whose turn it is shows its name and, at full health, the kept part of its ring', acting.name && acting.kept && !acting.lost, acting);
  const aimed = (await states()).aimed;
  check('a creature aimed at shows its name and its health', aimed.name && aimed.kept, aimed);

  const over = await page.evaluate(tokenCentre, 'full');
  await page.mouse.move(over.x, over.y);
  await settle();
  const hovered = await states();
  check('the creature under the pointer shows its name and its health, at full health, and no other full creature does', hovered.full.name && hovered.full.kept && !hovered.spare.name && !hovered.spare.kept, { full: hovered.full, spare: hovered.spare });
  await page.mouse.move(1, 1);
  await settle();
  check('the name and health go when the pointer leaves', !(await states()).full.name && !(await states()).full.kept);

  await page.evaluate(setBare, { selected: 'spare' });
  await settle();
  const chosen = (await states()).spare;
  check('the chosen creature shows its name and its health with the default, and wears the chosen ring', chosen.name && chosen.kept && chosen.rings === 1, chosen);
  await page.evaluate(setBare, { selected: null });
  await settle();

  await page.evaluate(setBare, { selected: 'nobar', overlays: { targets: [{ x: 8, y: 1 }], reach: { pieceId: 'nobar', cells: [] } } });
  await settle();
  await page.mouse.move((await page.evaluate(tokenCentre, 'nobar')).x, (await page.evaluate(tokenCentre, 'nobar')).y);
  await settle();
  const handedNone = (await states()).nobar;
  check('a piece the page handed no bar shows no health mark, whether it is hovered, chosen, acting or aimed at; its name shows', handedNone.name && !handedNone.lost && !handedNone.kept, handedNone);
  await page.mouse.move(1, 1);
  await page.evaluate(setBare, { selected: null, overlays: { targets: [TOKEN.aim] } });
  await settle();

  await page.keyboard.down('Alt');
  await settle();
  const held = await states();
  check('holding Alt shows every name, and no health that was not already there', Object.keys(held).every((id) => held[id].name) && !held.full.kept && !held.spare.kept, held);
  const released = await page.evaluate(() => {
    const event = new KeyboardEvent('keyup', { key: 'Alt', cancelable: true, bubbles: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  await page.keyboard.up('Alt');
  await settle();
  check('releasing Alt hides them again, and the release is taken so the browser does not open its menu bar', released && !(await states()).spare.name, { released });
  const unheld = await page.evaluate(() => {
    const event = new KeyboardEvent('keyup', { key: 'Alt', cancelable: true, bubbles: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  check('a release of Alt when no names were shown for it is left to the browser', unheld === false, { unheld });
  await page.keyboard.down('Alt');
  await settle();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await settle();
  check('names shown for the key go when the window loses focus with the key down', !(await states()).spare.name);
  await page.keyboard.up('Alt');

  await page.evaluate(setBare, { namesKey: TOKEN.otherKey });
  await page.keyboard.down('Alt');
  await settle();
  const wrongKey = (await states()).spare.name;
  await page.keyboard.up('Alt');
  await page.keyboard.down(TOKEN.otherKey);
  await settle();
  const rightKey = (await states()).spare.name;
  await page.keyboard.up(TOKEN.otherKey);
  check('the key that shows every name is the page\'s: namesKey replaces Alt', !wrongKey && rightKey, { wrongKey, rightKey });
  await page.evaluate(setBare, { namesKey: null });

  await page.evaluate(setBare, { namesShow: 'always' });
  await settle();
  check("namesShow 'always' shows every name at rest", Object.values(await states()).every((state) => state.name));
  await page.evaluate(setBare, { namesShow: 'never' });
  await settle();
  const over2 = await page.evaluate(tokenCentre, 'full');
  await page.mouse.move(over2.x, over2.y);
  await page.keyboard.down('Alt');
  await settle();
  const never = await states();
  await page.keyboard.up('Alt');
  check("namesShow 'never' shows no name, hovered, acting, aimed at or with the key held; health still shows", names(never).length === 0 && never.full.kept && never.hurt.lost, { names: names(never) });
  await page.mouse.move(1, 1);
  await page.evaluate(setBare, { namesShow: null });
  await settle();

  // A phone has no hover and no held key: a tap is how a person asks for a name.
  await page.evaluate(setBare, { selected: null });
  const full = await page.evaluate(tokenCentre, 'full');
  await page.evaluate(touchTap, [full, TOKEN.finger]);
  await settle();
  const tapped = await states();
  const intents = await page.evaluate(() => window.bare.intents.filter((intent) => intent.type === 'pieceChosen').map((intent) => intent.id));
  check('a tap of a finger on a creature shows its name and its health, and the tap still chooses it', tapped.full.name && tapped.full.kept && intents.includes('full'), { full: tapped.full, intents });
  const spare = await page.evaluate(tokenCentre, 'spare');
  await page.evaluate(touchTap, [spare, TOKEN.finger]);
  await settle();
  const tappedAnother = await states();
  check('tapping another creature moves them to it', !tappedAnother.full.name && !tappedAnother.full.kept && tappedAnother.spare.name && tappedAnother.spare.kept, { full: tappedAnother.full, spare: tappedAnother.spare });
  // A cell of bare floor, in the board's far corner.
  const ground = await page.evaluate((cell) => window.bare.handle.toClient(cell), TOKEN.groundCell);
  await page.evaluate(touchTap, [ground, TOKEN.finger]);
  await settle();
  const tappedGround = await states();
  check('tapping the ground takes them away', !tappedGround.spare.name && !tappedGround.spare.kept, tappedGround.spare);

  // Figures on a name are the page's choice: a page that hands showFiguresFrom has them, one that hands none has none, hovered or not.
  await page.evaluate(setBare, { pieces: TOKEN.pieces.map((piece) => (piece.id === 'full' ? { ...piece, barLabel: '9/9' } : piece)), selected: 'full' });
  await settle();
  const without = (await states()).full.figures;
  await page.evaluate(setBare, { showFiguresFrom: 0 });
  await settle();
  const afterBar = await states();
  const withFigures = afterBar.full.figures;
  check('a name carries its figures only where the page passes showFiguresFrom, however the creature is attended to', !without && withFigures, { without, withFigures });
  check('a plate that shows only a state\'s words ("last seen") carries no figures, though the page asks for them', afterBar.gone.plate && !afterBar.gone.name && !afterBar.gone.figures, afterBar.gone);
  await page.evaluate(setBare, { showFiguresFrom: null, selected: null });
  await settle();

  const look = await page.evaluate(plateLook, 'full');
  check('a name plate is a dark pill with pale text from 12 pixels and a 1 pixel edge in the side\'s colour', look.background < TOKEN.plate.mostBackground && look.ink > TOKEN.plate.leastInk && look.font >= TOKEN.plate.leastFont && look.edge.includes('0px 0px 0px 1px') && look.edge.includes('rgb(79, 209, 197)'), look);
  await page.evaluate(() => window.bare.dispose());
}

/**
 * The pan checks (kit/ui/board.js `repaint`, Kit.boardDraw.paintPanned). A board with the things that make a canvas hard to shift: raised
 * ground and props, fog with lights in it, areas, a veil and regions. `side`: cells a side; `zoom`: CSS pixels a cell, with the board
 * centred; `steps`: whole-pixel pans (CSS pixels at density 1, so whole device pixels); `fractions`: a pan that lands between pixels, which the
 * board settles with a paint of its own; `mostShare`: the share of a canvas's pixels a pan frame may paint anew (a strip is a few percent of it);
 * `frames`: animation frames to wait for a pan to be painted (not so many that the settling paint, after `TIMING.panSettleMs`, has run).
 */
const PAN_CHECK = {
  side: 24,
  zoom: 40,
  steps: [{ x: 37, y: -23 }, { x: -61, y: 14 }, { x: 5, y: 80 }],
  fractions: { x: 12.4, y: -7.6 },
  mostShare: 0.2,
  frames: 3,
  settleMs: 400,
  /** Levels of 255 (alpha-weighted) a pixel may differ by and still count as the same: antialiasing of a shape cut at a strip's seam. */
  levelTolerance: 8,
  /** The share of a canvas's pixels that may differ by more than that between a pan frame and a whole paint: the cast shade and raised rims of cells a little past the edge, which a strip paints from only the cells it can see; the settling paint redoes them. A pan that shifted wrongly differs in tens of percent. */
  strayShare: 0.01,
  /** Rounding of a colour kept premultiplied by a mostly clear pixel. */
  settledTolerance: 1,
};
const PAN_CANVASES = ['under', 'light', 'regions'];
/** The canvases' pixels of the bare board, as plain arrays, kept on the window under a name. */
const keepPixels = (name) => {
  window[name] = Object.fromEntries(['under', 'light', 'regions'].map((canvasName) => {
    const canvas = document.querySelector('#bare-board .ui-board-' + canvasName);
    return [canvasName, canvas.width ? canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data : new Uint8ClampedArray(0)];
  }));
};
/** How many pixels of each canvas differ, by more than `tolerance` levels once weighed by their alpha, between two kept sets of pixels (-1: not the same size). */
const pixelsDiffering = ([first, second, tolerance]) =>
  Object.fromEntries(Object.keys(window[first]).map((canvasName) => {
    const before = window[first][canvasName], after = window[second][canvasName];
    let differing = 0;
    for (let index = 0; index < before.length; index += 4) {
      const weighed = (data, channel) => (data[index + channel] * data[index + 3]) / 255;
      const colourGaps = [0, 1, 2].map((channel) => Math.abs(weighed(before, channel) - weighed(after, channel)));
      const gap = Math.max(...colourGaps, Math.abs(before[index + 3] - after[index + 3]));
      if (gap > tolerance) differing += 1;
    }
    return [canvasName, before.length === after.length ? differing : -1];
  }));
/** Runs in the page: waits for some animation frames. */
const afterFrames = (count) => new Promise((resolve) => (function next(left) { return left ? requestAnimationFrame(() => next(left - 1)) : resolve(); })(count));
/**
 * Runs in the page: mounts the board the pan checks look at, in a box of the window. The terrain is a fixed scatter of every kind of
 * ground, a block of the board is unseen and a band half lit, two lights stand in it, and areas, a veil and two regions are laid over it.
 * Keeps what mountBare keeps on `window.bare`, and the things it handed in on `window.panSpec`, to be handed in again as new arrays.
 */
const mountPanBoard = ([box, spec]) => {
  const { html, mount, signal, Board } = Kit.ui;
  if (window.bare) window.bare.dispose();
  const host = document.createElement('div');
  host.id = 'bare-board';
  host.style.cssText = 'position: fixed; z-index: 50; left: ' + box.left + 'px; top: ' + box.top + 'px; width: ' + box.width + 'px; height: ' + box.height + 'px;';
  document.body.appendChild(host);
  const { side, zoom } = spec, middle = side / 2;
  // No brazier: its light breathes by itself, which is painted every frame whether or not the board is panned.
  const grounds = ['.', '.', '.', '#', '~', 'c', 'w', 'g', 'p', 'b', 'o'];
  const board = Kit.grid(side, side, { fill: (x, y) => Kit.boardSample.TERRAIN[grounds[(x * 7 + y * 13) % grounds.length]] });
  if (spec.tiling !== 'square') board.tiling = spec.tiling;
  const light = new Float32Array(side * side).fill(1);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) light[y * side + x] = x < 3 ? 0 : x < 5 ? 0.5 : 1;
  const disc = (radius, around) => Array.from({ length: side * side }, (_unused, index) => ({ x: index % side, y: Math.floor(index / side) })).filter((cell) => Math.hypot(cell.x - around.x, cell.y - around.y) <= radius);
  const reach = disc(4, { x: middle, y: middle });
  const props = {
    board, light, pieces: [{ id: 'wren', x: middle, y: middle, name: 'Wren', colour: '#4fd1c5' }, { id: 'bram', x: middle + 2, y: middle + 1, name: 'Bram', colour: '#f6ad55' }],
    palette: {}, can: { movePieces: 'all' }, selected: null, tool: { id: 'select' }, insets: {}, cursors: [], effects: [],
    areas: [{ id: 'reach', cells: reach, kind: 'move' }, { id: 'band', cells: disc(6, { x: middle, y: middle }), kind: 'move', tier: 'could', within: 'reach' }],
    veils: [{ id: 'unseen', cells: disc(5, { x: middle + 4, y: middle - 3 }) }],
    glows: [{ x: middle + 3.5, y: middle - 2.5, radius: 4 }, { x: middle - 4.5, y: middle + 3.5, radius: 3 }],
    regions: [{ id: 'one', cells: disc(3, { x: middle - 3, y: middle - 3 }) }, { id: 'two', cells: disc(3, { x: middle + 1, y: middle + 5 }) }],
    camera: { x: middle, y: middle, zoom }, zoomLimits: undefined,
  };
  const signals = Object.fromEntries(Object.entries(props).map(([name, value]) => [name, signal(value)]));
  const kept = { signals, intents: [], handle: null, dispose: () => {} };
  const mounted = mount(html`<${Board} ...${signals} onIntent=${(intent) => kept.intents.push(intent)} onReady=${(handle) => (kept.handle = handle)} />`, host);
  kept.dispose = () => {
    mounted.dispose();
    host.remove();
  };
  window.bare = kept;
};
/** Runs in the page: the camera that puts the board's corner on a whole pixel of the box (so a pan by whole pixels is exact), at the zoom asked. */
const cameraOnWholePixel = (zoom) => {
  const root = document.querySelector('#bare-board .ui-board'), viewport = { width: root.clientWidth, height: root.clientHeight, insets: {} };
  const focus = Kit.boardCamera.focusOf(viewport), middle = window.bare.handle.camera();
  const corner = Kit.boardCamera.toScreen({ ...middle, zoom }, viewport, { x: 0, y: 0 });
  return { x: (focus.x - Math.round(corner.x)) / zoom, y: (focus.y - Math.round(corner.y)) / zoom, zoom };
};
/** Runs in the page: hands the board the arrays it has as new ones, so every canvas is painted whole at the camera it has. */
const paintWholeNow = () => {
  const { signals } = window.bare;
  ['areas', 'glows', 'regions', 'veils'].forEach((name) => (signals[name].value = signals[name].value.slice()));
};

/**
 * Runs in the page: every plate shown on the bare board and every region chip, as boxes in CSS pixels of the board, and whether a plate is cut short
 * with an ellipsis (its text is wider than the box it is drawn in).
 * @returns {{plates: Array<{id: string, place: string, x0: number, y0: number, x1: number, y1: number, isShortened: boolean}>, chips: Array<{id: string, x0: number, y0: number, x1: number, y1: number}>}}
 */
const platesAndChips = () => {
  const root = document.querySelector('#bare-board .ui-board'), board = root.getBoundingClientRect();
  const relative = (rect) => ({ x0: rect.left - board.left, y0: rect.top - board.top, x1: rect.right - board.left, y1: rect.bottom - board.top });
  const plates = Array.from(root.querySelectorAll('[data-piece]'))
    .map((piece) => ({ piece, name: piece.querySelector('.ui-board-piece-name') }))
    .filter(({ name }) => name && getComputedStyle(name).display !== 'none')
    .map(({ piece, name }) => ({ id: piece.dataset.piece, place: (Array.from(piece.classList).find((entry) => entry.startsWith('is-name-')) || '').slice('is-name-'.length), ...relative(name.getBoundingClientRect()), isShortened: name.scrollWidth > name.clientWidth + 1 }));
  const chips = window.bare.handle.labels().map((chip) => ({ id: chip.id, x0: chip.x, y0: chip.y, x1: chip.x + chip.width, y1: chip.y + chip.height }));
  return { plates, chips };
};
/**
 * Runs in the page: the parts of the first name plate of the bare board: the name, the words of a state and the figures, each with its box and whether it is
 * cut short, and the plate's own box and whether anything on it runs past its edge.
 * @returns {{plate: {x0: number, x1: number, overflows: boolean}, parts: Object<string, {text: string, x0: number, x1: number, isShown: boolean, isShortened: boolean}>}}
 */
const plateParts = () => {
  const plate = document.querySelector('#bare-board .ui-board-piece-name'), box = plate.getBoundingClientRect();
  const part = (selector) => {
    const element = plate.querySelector(selector);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { text: element.textContent, x0: rect.left, x1: rect.right, isShown: getComputedStyle(element).display !== 'none', isShortened: element.scrollWidth > element.clientWidth + 1 };
  };
  return { plate: { x0: box.left, x1: box.right, overflows: plate.scrollWidth > plate.clientWidth + 1 }, parts: { name: part('.ui-board-piece-who'), words: part('i'), figures: part('em') } };
};
/** Do two boxes overlap by more than `slack` CSS pixels in both directions? */
const boxesOverlap = (first, second, slack) => first.x0 < second.x1 - slack && second.x0 < first.x1 - slack && first.y0 < second.y1 - slack && second.y0 < first.y1 - slack;
/** The pairs of plates, and plates and chips, that overlap, as text. */
const overlapsIn = ({ plates, chips }, slack) => [
  ...plates.flatMap((plate, index) => plates.slice(index + 1).filter((other) => boxesOverlap(plate, other, slack)).map((other) => plate.id + ' on ' + other.id)),
  ...plates.flatMap((plate) => chips.filter((chip) => boxesOverlap(plate, chip, slack)).map((chip) => plate.id + ' on chip ' + chip.id)),
];
/**
 * Name plates of neighbours do not run into each other or into a region's chip, on squares and on pointy hexagons, from a roomy zoom to a phone's:
 * two tokens side by side take one plate above and one below; three in a row resolve, the third plate cut short with an ellipsis when it must be.
 * @param {{page: Object, settle: function(): Promise<void>, shot: function(string): Promise<*>}} tools
 */
async function plateChecks({ page, settle, shot }) {
  const pieces = [...PLATES.row, ...PLATES.pair].map((piece) => ({ ...piece, colour: PLATES.colour }));
  const seen = {};
  for (const tilingId of PLATES.tilings) {
    const grid = { tiling: tilingId, map: HEX_BOARD.map, pieces, edges: [], light: null, art: [], regions: [PLATES.region], namesShow: 'always' };
    await page.evaluate(mountOnGrid, [HEX_BOARD.box, BARE, grid]);
    await settle();
    for (const zoom of PLATES.zooms) {
      await page.evaluate(([tiling, cell, cellPixels]) => window.bare.handle.centreOn(Kit.tiling.of(tiling).centre(cell), cellPixels), [tilingId, { x: 5, y: 3 }, zoom]);
      await settle();
      await settle();
      seen[tilingId + ' at ' + zoom] = await page.evaluate(platesAndChips);
      if (zoom === PLATES.zooms[1]) await shot('board-plates-' + tilingId);
    }
    await page.evaluate(() => window.bare.dispose());
  }
  const found = Object.fromEntries(Object.entries(seen).map(([key, reading]) => [key, overlapsIn(reading, PLATES.slack)]));
  check('name plates of neighbours and region chips never overlap, on squares and on pointy hexagons, at a roomy, a fitted and a phone zoom', Object.values(found).every((list) => list.length === 0) && Object.values(seen).every((reading) => reading.plates.length === pieces.length), { found, seen });
  const sidesOf = (reading, ids) => ids.map((id) => reading.plates.find((plate) => plate.id === id).place);
  const pairs = Object.entries(seen).map(([key, reading]) => [key, sidesOf(reading, ['upper', 'lower'])]);
  check('two tokens one above the other take one plate above and one below', pairs.every(([, sides]) => new Set(sides).size === 2 && sides.includes('above') && sides.includes('below')), pairs);
  const sideBySide = Object.entries(seen).filter(([key]) => Number(key.split(' at ')[1]) <= PLATES.stackFrom).map(([key, reading]) => [key, sidesOf(reading, ['first', 'second'])]);
  check('two tokens side by side, where their plates would meet, take one plate above and one below', sideBySide.length > 0 && sideBySide.every(([, sides]) => sides.includes('above') && sides.includes('below')), sideBySide);
  const third = Object.entries(seen).map(([key, reading]) => [key, reading.plates.find((plate) => plate.id === 'third')]);
  check('of three in a row the third resolves: a plate of its own, whole or cut short with an ellipsis to no less than a few letters', third.every(([, plate]) => plate && plate.x1 - plate.x0 >= PLATES.leastCutWidth), third);
  // ---- what a plate says besides the name is never the part that is cut
  await page.evaluate(mountBare, [BARE.desk, BARE, { pieces: [PLATES.figured], showFiguresFrom: 0, namesShow: 'always' }]);
  await settle();
  const read = await page.evaluate(plateParts);
  const { name, words, figures } = read.parts, inside = (part) => part && part.x0 >= read.plate.x0 - 0.5 && part.x1 <= read.plate.x1 + 0.5;
  check('a name too long for its plate is cut with an ellipsis (the measure can see a cut)', name && name.isShortened, read);
  check('the word of state and the hit points beside it are shown whole, inside the plate, and are not what is cut', words && figures && words.isShown && figures.isShown && inside(words) && inside(figures) && !words.isShortened && !figures.isShortened && words.text === 'Snared' && figures.text === '12/22' && !read.plate.overflows, read);
  await shot('board-plate-figures');
  await page.evaluate(() => window.bare.dispose());
}

/**
 * Runs in the page: the alpha, 0 to 255, of the corner pixel of the bare board's top canvas, where the vignette is darkest and nothing else of an
 * empty bare board is drawn.
 * @returns {number}
 */
const topCornerAlpha = () => {
  const canvas = document.querySelector('#bare-board .ui-board-over');
  return canvas.getContext('2d').getImageData(0, 0, 1, 1).data[3];
};
/**
 * The vignette is the board's own and a prop turns it off: painted by default and when true, not at all when false, and painted again when
 * handed back, on a board with nothing else on its top canvas.
 * @param {{page: Object, settle: function(): Promise<void>}} tools
 */
async function vignetteChecks({ page, settle }) {
  await page.evaluate(mountBare, [BARE.desk, BARE, { pieces: [] }]);
  await settle();
  const byDefault = await page.evaluate(topCornerAlpha);
  await page.evaluate(mountBare, [BARE.desk, BARE, { pieces: [], vignette: true }]);
  await settle();
  await page.evaluate(() => (window.bare.signals.vignette.value = false));
  await settle();
  const off = await page.evaluate(topCornerAlpha);
  await page.evaluate(() => (window.bare.signals.vignette.value = true));
  await settle();
  const on = await page.evaluate(topCornerAlpha);
  check('the vignette is painted by default, none is painted when the prop is false, and it comes back when it is true', byDefault > 0 && off === 0 && on > 0, { byDefault, off, on });
  await page.evaluate(() => window.bare.dispose());
}

/**
 * A pan moves what is on the canvases and paints only the strips it uncovered, and what it leaves is what a whole paint would have made:
 * the same pixels on every canvas (ground, light, regions), on squares and on hexagons; a pan that lands between pixels is painted whole
 * once the view rests; a zoom and a change of what is drawn are whole paints.
 * @param {{page: Object, settle: function(): Promise<void>}} tools
 */
async function panChecks({ page, settle }) {
  for (const tilingId of ['square', 'hex-pointy']) {
    await page.evaluate(mountPanBoard, [BARE.desk, { ...PAN_CHECK, tiling: tilingId }]);
    await settle();
    const wholePixels = await page.evaluate(() => {
      const canvas = document.querySelector('#bare-board .ui-board-under');
      return canvas.width * canvas.height;
    });
    const start = await page.evaluate(cameraOnWholePixel, PAN_CHECK.zoom);
    await page.evaluate(setBare, { camera: start });
    await settle();
    let camera = start;
    for (const step of PAN_CHECK.steps) {
      // The hand drags the board by (x, y) pixels: the camera moves the other way (Kit.boardCamera.panned).
      camera = { ...camera, x: camera.x - step.x / camera.zoom, y: camera.y - step.y / camera.zoom };
      const before = await page.evaluate(() => window.bare.handle.stats());
      await page.evaluate(setBare, { camera });
      await page.evaluate(afterFrames, PAN_CHECK.frames);
      const after = await page.evaluate(() => window.bare.handle.stats());
      await page.evaluate(keepPixels, 'panned');
      await page.evaluate(paintWholeNow);
      await page.evaluate(afterFrames, PAN_CHECK.frames);
      await page.evaluate(keepPixels, 'whole');
      const differing = await page.evaluate(pixelsDiffering, ['panned', 'whole', PAN_CHECK.levelTolerance]);
      const label = tilingId + ': a pan of ' + step.x + ', ' + step.y;
      check(label + ' paints the ground canvas by shifting it and painting strips: ' + (after.panPaints - before.panPaints) + ' shifted paint(s), ' + after.underPanPixels + ' of ' + wholePixels + ' pixels painted anew', after.panPaints > before.panPaints && after.underPanPixels > 0 && after.underPanPixels < wholePixels * PAN_CHECK.mostShare, { before, after });
      check(label + ' leaves every canvas as a whole paint would, to within ' + PAN_CHECK.strayShare * 100 + '% of its pixels: ' + JSON.stringify(differing) + ' pixels of ' + wholePixels + ' differ', PAN_CANVASES.every((name) => differing[name] >= 0 && differing[name] <= wholePixels * PAN_CHECK.strayShare), differing);
    }
    // A pan that lands between device pixels is shifted by the nearest whole pixels and then painted whole, once the view rests.
    const beforeFraction = await page.evaluate(() => window.bare.handle.stats().paints);
    camera = { ...camera, x: camera.x - PAN_CHECK.fractions.x / camera.zoom, y: camera.y - PAN_CHECK.fractions.y / camera.zoom };
    await page.evaluate(setBare, { camera });
    await page.evaluate(afterFrames, PAN_CHECK.frames);
    const duringFraction = await page.evaluate(() => window.bare.handle.stats().paints);
    await page.waitForTimeout(PAN_CHECK.settleMs);
    const afterFraction = await page.evaluate(() => window.bare.handle.stats().paints);
    await page.evaluate(keepPixels, 'panned');
    await page.evaluate(paintWholeNow);
    await page.evaluate(afterFrames, PAN_CHECK.frames);
    await page.evaluate(keepPixels, 'whole');
    const settled = await page.evaluate(pixelsDiffering, ['panned', 'whole', PAN_CHECK.settledTolerance]);
    check(tilingId + ': a pan between pixels is painted whole once the view rests: ' + (duringFraction - beforeFraction) + ' frame(s) of the pan, ' + (afterFraction - duringFraction) + ' of the settling', afterFraction > duringFraction && PAN_CANVASES.every((name) => settled[name] === 0), { settled });
    // A zoom is not a pan: the canvases are painted whole.
    const beforeZoom = await page.evaluate(() => window.bare.handle.stats());
    await page.evaluate(setBare, { camera: { ...camera, zoom: camera.zoom * 1.25 } });
    await page.evaluate(afterFrames, PAN_CHECK.frames);
    const afterZoom = await page.evaluate(() => window.bare.handle.stats());
    check(tilingId + ': a zoom paints the ground canvas whole', afterZoom.paints > beforeZoom.paints && afterZoom.panPaints === beforeZoom.panPaints, { beforeZoom, afterZoom });
    await page.evaluate(() => window.bare.dispose());
  }
}

async function main() {
  const session = await openArcade({ size: WINDOW });
  const { page } = session;
  const tools = {
    page,
    settle: () => page.waitForTimeout(SETTLE_MS),
    state: () => page.evaluate(() => Kit.boardShow.state()),
    shot: async (name) => shotsDir && page.screenshot({ path: path.join(shotsDir, name + '.png') }),
  };
  try {
    // `--only=token,pan` runs just those groups (the group's name without "Checks"), for working on one; with none, every group runs.
    const only = (process.argv.find((argument) => argument.startsWith('--only=')) || '').slice('--only='.length).split(',').filter(Boolean);
    const groups = { show: showChecks, bare: bareChecks, hex: hexChecks, area: areaChecks, pan: panChecks, token: tokenChecks, path: pathChecks, region: regionChecks, adoption: adoptionChecks, toothGrey: toothGreyChecks, turn: turnChecks, plate: plateChecks, vignette: vignetteChecks, surface: surfaceChecks, rail: railChecks, opening: openingChecks, still: stillChecks };
    const unknown = only.filter((name) => !groups[name]);
    if (unknown.length) throw new Error('test-board: no check group named ' + unknown.join(', ') + '. Groups: ' + Object.keys(groups).join(', '));
    for (const [name, run] of Object.entries(groups)) if (!only.length || only.includes(name)) await run(tools);
    if (!only.length) check('no page error and no console error', session.errors.length === 0, session.errors);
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
