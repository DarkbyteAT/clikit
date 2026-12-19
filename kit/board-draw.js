/**
 * Kit board draw: paints the picture of a board (kit/board-picture.js) on 2D canvas contexts, in colours read from theme tokens.
 *
 * Owns:  the board's tokens and their defaults (BOARD_TOKEN_DEFAULTS: torch-lit stone in the dark), reading
 *        them off an element as colours a canvas takes (`palette`), the textures of the ground (cobbles,
 *        flags, dressed blocks, planks, rubble, water: each drawn once as a tile and laid as a pattern), and
 *        one painter for each named layer a canvas holds: ground, art, grid, walls, overlays, fog,
 *        marks, light, regions (named sets of cells: a tint, hatching, an outline just inside the set's edge and a
 *        label chip) and effects (rulers, pings, cursors, the preview of the tool in hand, the keyboard cursor, the
 *        vignette).
 *        On a board of hexagons (`board.tiling` 'hex-pointy' or 'hex-flat', `frame.tiling`) every cell is a hexagon path, the fog is a
 *        soft image sampled by hexagon, and what is laid over the ground (reach, an area, a target, the fog brush, the keyboard
 *        cursor) is a soft tint with at most one line; HEX_LOOK holds every number of that look in one table.
 * Does not own: what is in the picture (kit/board-picture.js decides, and leaves unseen cells out), the pieces
 *        (kit/ui/board.js draws them as elements), the camera or input. A painter reads its frame and never
 *        changes it.
 *
 * How it stays cheap: only the cells in view are painted; cells of one look are filled in one go, with one
 * pattern; below a zoom where a texture could be seen it is not drawn (Kit.boardPicture.DETAIL_BANDS); the
 * fog is one small image, a pixel a cell, scaled up with smoothing, which is also what makes its edge soft.
 *
 * @layer presentation
 * @needs core sight board-camera board-geometry board-picture
 */
(() => {
  /**
   * The tokens the board reads, with the value used when the page sets none. Colours are any CSS colour. A
   * page restyles the board by setting them on the board or anything above it.
   * @type {Record<string, string>}
   */
  const BOARD_TOKEN_DEFAULTS = {
    '--board-void': '#050507', // what lies behind the board and under ground never seen: night
    // The darkness laid over ground by how little light it has. It is the void's own colour unless a page says
    // otherwise: a fog of another hue shows as a box where the board's fog ends and the page begins.
    '--board-fog': 'var(--board-void, #050507)',
    '--board-floor': '#75634f', // the stones of plain ground
    '--board-mortar': '#2a221b', // what lies between them
    '--board-wall': '#443c34', // dressed stone: the top of a solid cell
    '--board-rough': '#3d3023', // churned ground that is slow to cross
    '--board-rough-detail': '#5a6a3c', // the moss and grass in it
    '--board-water': '#1f4a5c',
    '--board-wood': '#5b4330', // planks: a door, a crate, a dais
    '--board-straw': '#84703a', // a bale of hay: dry straw, no lighter than the lit top of a wall, so a bale in the dark does not glow among the stones
    '--board-grass': '#3b4d2c',
    '--board-grid': '#fff0d0', // the lines between cells, drawn faint
    '--board-grid-major': '#0f0b08', // the heavier line every so many cells, when a page asks for one (gridMajorEvery): darker than the ground, so it reads beside the pale lines
    '--board-edge': '#8a7b68', // the lit top of a wall on a cell boundary
    '--board-edge-shade': '#0f0b08', // its foot, and the outline of anything raised
    '--board-door-leaf': '#9a7146', // a door
    '--board-accent': 'var(--accent, #ffc27a)', // reach, paths, the chosen
    // The three hues of an area (Kit.boardPicture.AREA_LOOKS): ember for the ground you may move over, steel blue for the ground you may
    // affect, red for the ground that harms. A page that sets --board-accent or --board-danger moves the first and the last with it.
    '--board-area-move': 'var(--board-accent, #ffc27a)',
    '--board-area-reach': '#6fa3d8',
    '--board-area-harm': 'var(--board-danger, #ff7466)',
    // What a game master's veil is laid in: ground a viewer cannot see, that the game master can. A page that sets --gm moves it.
    '--board-veil': 'var(--gm, #8a7cff)',
    '--board-turn': '#fffaf0', // the ring on the ground under whoever's turn it is: ivory, which stays well apart from torchlight and from the chosen ring's ember for every kind of sight (tools/test-kit.js holds that)
    '--board-danger': 'var(--hot, #ff7466)',
    '--board-good': '#8fdca6',
    '--board-glow': '#ffb060', // a pool of torchlight
    '--board-ink': '#f5ecdc', // text of labels on the board
    '--board-label': '#120f0d', // the plate behind that text
    '--board-piece': '#17110d', // the face of a piece with no picture
    '--board-piece-rim': '#0b0806', // the dark rim a piece sits in
    '--board-piece-ring': '#d6c8b0', // the ring of a piece with no colour of its own
    // The colours of the six region looks (Kit.boardPicture.REGION_LOOKS): the Okabe and Ito set, published for
    // being told apart by people with the common kinds of colour blindness. tools/test-kit.js simulates
    // protanopia, deuteranopia and tritanopia over these six and fails if any two come closer than it allows.
    '--board-region-1': '#56b4e9', // sky blue
    '--board-region-2': '#e69f00', // orange
    '--board-region-3': '#cc79a7', // reddish purple
    '--board-region-4': '#009e73', // bluish green
    '--board-region-5': '#f0e442', // yellow
    '--board-region-6': '#d55e00', // vermillion
  };

  /** A full turn, in radians. */
  const FULL_TURN = Math.PI * 2;
  /** A target's reticle has a tick at each point of the compass. */
  const TARGET_TICKS = 4;
  const HALF = 0.5;
  const QUARTER_TURN = Math.PI / 2;
  /** A pixel of canvas image data is four bytes: red, green, blue, opacity. A colour is the first three. */
  const BYTES_A_PIXEL = 4;
  const COLOUR_CHANNELS = 3;
  /** Pixels of a texture tile to one cell: enough that a stone's edge is crisp at the zooms a board is played at. */
  const TEXTURE_PIXELS = 72;
  /** The ground, in cells and shares of opacity. One table, so the floor is tuned in one place. */
  const GROUND = {
    /** Cells are painted this much larger than a cell, in device pixels, so no hairline of the void shows between them. */
    overlapPixels: 0.6,
    /** How far a cell's tone strays from its look's colour, as opacity of white or black laid over it, and in how many steps. */
    toneSwing: 0.07,
    toneSteps: 5,
    /** The shadow a raised cell lays on open ground to its south and east: reach in cells, opacity. */
    shadowReach: 0.3,
    shadowAlpha: 0.42,
    /** The lit rim along the top of a raised cell that faces open ground, in cells and opacity. */
    rimWidth: 0.07,
    rimAlpha: 0.2,
    /** The dark outline of raised ground against open ground, in cells. */
    outlineWidth: 0.05,
    /** A texture is laid from this many CSS pixels a cell: below it a stone is under a pixel and only shimmers. */
    textureFrom: 12,
  };
  /** Cobbles: rows of uneven stones. Sizes in cells; a stone's tone strays this far from the floor's colour. */
  const COBBLES = { tileCells: 3, rowsPerCell: 3, leastWidth: 0.3, mostWidth: 0.56, gap: 0.05, roundness: 0.1, toneSwing: 0.2, seed: 7 };
  /**
   * Walls and doors on cell boundaries, in cells. A door is a gap in the wall with a leaf in it: square-ended posts stand either side, the leaf (doorLength of the side, set
   * between them) has a dark outline and two iron bands across it at doorBandAt, so it reads as planks and not as a bar.
   */
  const EDGE = { footWidth: 0.22, topWidth: 0.11, doorLength: 0.72, doorWidth: 0.16, doorOutline: 0.06, doorBandAt: [0.2, 0.8], doorBandWidth: 0.05, postLength: 0.14, lowWidth: 0.07, lowAlpha: 0.7, veilDash: [0.12, 0.1] };
  /** A door filling a cell, in cells: its leaf's length and thickness, its dark outline, the iron bands across it, and how far an open leaf stands off the jamb. */
  const DOOR = { length: 0.96, thickness: 0.3, outline: 0.03, band: 0.05, bandAt: [0.22, 0.78], openThickness: 0.14, jambGap: 0.02 };
  /** Overlays, in cells and opacity: an aura's tint and rim, and the dash of the outline a drawn aura or region may take. A reach is an area (AREA below); a path and a target have their own rows (PATH, TARGET). */
  const OVERLAY = { auraFill: 0.07, auraRim: 0.45, outlinePixels: 1.5, outlineDash: [0.14, 0.1] };
  /**
   * A path a piece would walk (rule 6 and rule 7 of kit/BOARD.md): one ribbon through the cell centres, one ring where it ends, the page's
   * words for the whole walk on one label above the ring, and the piece itself at 40 percent in the ring (a piece in the ghost state,
   * placed by kit/ui/board.js). Part of it past what can be spent is red from the step where the budget runs out, as a solid ribbon.
   * Lengths in CSS pixels unless they say cells.
   *   ribbonPixels        the ribbon's width: a body, wider than the 2 pixel line round an area
   *   ribbonAlpha         its opacity, so the cobbles show through it
   *   ringPixels          the ring's line: 2
   *   ringCells           the ring's radius, in cells: a piece's own disc fits inside it
   *   chevronsOverCells   a path of more steps than this carries chevrons: on a long path the ribbon alone no longer says which end is the walker's;
   *                       a short one is plain enough, and a chevron on it only crowds the ghost
   *   chevronEverySteps   one chevron on every this many steps, so they thin out as the path grows
   *   chevronPixels       half the length of a chevron, which is a small solid triangle in the label's ink
   * @type {Object<string, number>}
   */
  const PATH = { ribbonPixels: 4, ribbonAlpha: 0.9, ringPixels: 2, ringCells: 0.4, chevronsOverCells: 9, chevronEverySteps: 2, chevronPixels: 5 };
  /**
   * A chosen target (rule 6): one still reticle on the creature, a ring and four short ticks, in the target's hue. It appears at 1.15 times its
   * size and settles to 1 over scaleMs, once, when it is first shown; under reduced motion it does not move at all. It tints no cell and has
   * no corners. Radii are in cells from the middle of the cell.
   *   ringPixels      the ring's and the ticks' line: 2
   *   ringCells       the ring's radius: outside a piece's disc (0.42 of a cell) and the tips of a foe's teeth (about 0.1 of a cell past the disc where a cell is 48 pixels), so the piece is not hidden by its own mark
   *   tickFromCells, tickToCells   each tick runs from the first radius to the second, outside the ring, on the diagonals
   *   scaleFrom, scaleMs   the size it appears at, and how long it takes to settle, in milliseconds
   * @type {Object<string, number>}
   */
  const TARGET = { ringPixels: 2, ringCells: 0.56, tickFromCells: 0.64, tickToCells: 0.82, scaleFrom: 1.15, scaleMs: 150 };
  /** Marks: default width in cells, text height in cells, dash of a private mark in cells, how much of a closed shape is filled. */
  const INK = { width: 0.08, edge: 0.05, edgeAlpha: 0.55, textHeight: 0.42, textEdge: 0.09, dash: [0.18, 0.14], boxFill: 0.07 };
  /** Rulers, pings, what lands on a piece, cursors and labels. Lengths in CSS pixels; the words of an effect are a share of a cell within a least and a most, and their dark edge a share of their size. */
  const EFFECT = {
    rulerWidth: 3, rulerEdge: 3, rulerDot: 5, labelFont: 13, labelPadX: 9, labelPadY: 4, labelGap: 15, labelAlpha: 0.94, labelMargin: 4,
    pingWidth: 3, pingDot: 5, effectFont: { least: 18, share: 0.44, most: 38 }, effectEdge: 0.22, effectRing: 3, cursorSize: 14, cursorCellWidth: 3, cursorCellInset: 2, cursorCellRadius: 8, vignetteFrom: 0.6, vignetteAlpha: 0.55,
  };
  /** A pool of light: how strong, where its hot middle ends, and how it breathes (share of its radius, times a second). */
  const POOL = { alpha: 0.62, coreAt: 0.18, coreAlpha: 0.95, midAt: 0.5, midAlpha: 0.42, flickerShare: 0.045, flickerRate: 2.3, driftRate: 1.3, apart: 1.7 };
  /**
   * How the board looks on hexagons: one table, so a restyle is an edit to a row. What lies over the ground is a soft
   * tint with at most one line, never a dot in each cell and never an outline round each cell. Opacities are 0 to 1; lengths in
   * cells unless they say CSS pixels.
   *   raisedOutlineWidth                     the dark line between raised ground (a wall cell) and open ground
   *   propScale                              a thing standing on a cell is drawn for a square; on a hexagon it is drawn at this share of its size, so it stands inside the hexagon
   *   cursorWidth, cursorInset               the keyboard cursor's one line, in CSS pixels, and how far inside the cell's rim it runs
   */
  const HEX_LOOK = {
    raisedOutlineWidth: 0.05,
    propScale: 0.82,
    cursorWidth: 3, cursorInset: 3,
  };
  /**
   * How the board's darkness is made into an image, on every grid.
   *   texelsPerCell, mostTexels   a shade is an image sampled a few times a cell (more are smoother and costlier), and never more texels than mostTexels in all
   */
  const SHADE_LOOK = { texelsPerCell: 4, mostTexels: 120000 };
  /**
   * The shades whose edge is smoothed (Kit.boardPicture.softShade), each with what it hands softShade from a frame whose range is the cells covered:
   * the fog, whose seen ground ends along the cells' sides, and ends behind each wall the viewer sees (the walls the walls layer draws,
   * so one list says which walls a viewer is shown). A veil of a game master's is drawn over ground that is all there, so its cells' own edge stands.
   * @type {Object<string, function(Object): Object>}
   */
  const SOFT_SHADES = { fog: (frame) => ({ walls: Kit.boardPicture.walls(frame.board, frame.light, frame.range) }) };
  /**
   * How an area is drawn (Kit.boardPicture.areaRows says what is drawn: its hue, its tier, its outline). One look for every grid and
   * every area: reach, a band, a range, a template. A fill of the whole area, a feather just inside its edge, and one line round it;
   * never a mark in a cell and never a line round a cell. Lengths in CSS pixels unless they say cells, so a phone and a desk look alike.
   *   cornerRadius    how far the outline's corners are rounded, in cells: a quarter (rule 1)
   *   edgePixels      the line round the area: 2 (rule 2)
   *   edgeAlpha       its opacity at full strength
   *   featherPixels   how far inside the edge the glow reaches
   *   featherSteps    the glow is this many strokes of the outline, each narrower and laid over the last, so it thins as it goes in
   *   featherAlpha    the glow's opacity at the edge, all its strokes together. A few strokes of the cached outline, clipped to the fill:
   *                   no shadow blur, no filter and no gradient a cell, each of which costs a phone too much a frame
   *   dashPixels      the dash and the gap of an outline that is not yet real (rule 3)
   * @type {Object<string, *>}
   */
  /**
   * A game master's veil: how dark the veiled cells are (0 to 1) and its usual hue, a token. Soft at its edge by being an image scaled up
   * with smoothing, as the fog is; it has no outline and no hatching.
   * @type {{strength: number, colour: string}}
   */
  const VEIL = { strength: 0.35, colour: '--board-veil' };
  const AREA = { cornerRadius: 0.25, edgePixels: 2, edgeAlpha: 0.85, featherPixels: 6, featherSteps: 3, featherAlpha: 0.3, dashPixels: [6, 5] };
  const { isSquareGrid } = Kit.boardCamera;
  /** The grid a frame is drawn on: the frame's own, else the board's, else squares. */
  const tilingOfFrame = (frame) => frame.tiling || Kit.boardCamera.tilingOf(frame.board);
  const isSquareFrame = (frame) => isSquareGrid(tilingOfFrame(frame));

  /**
   * The board's tokens as colours a canvas takes, read off an element. A token may be written with var() or
   * any CSS colour; each is resolved through the browser, so the canvas is never handed text it cannot read.
   * A page's own colours by key (the palette prop of Kit.ui.Board) are resolved the same way and returned
   * beside the tokens, so anything the board is handed may name a colour by a key of either.
   * @param {Element} element  the board, or anything inside the page's tokens
   * @param {Object<string, string>} [named]  the page's colours: key -> any CSS colour
   * @returns {Object<string, string>} token name or key -> a colour such as 'rgb(75, 66, 56)'
   * @complexity O(tokens + keys): one style read each. Call it when the theme may have changed, not per frame.
   */
  const palette = (element, named = {}) => {
    const probe = document.createElement('span');
    probe.style.display = 'none';
    element.appendChild(probe);
    const read = (colour) => {
      probe.style.color = '';
      probe.style.color = colour;
      return getComputedStyle(probe).color;
    };
    const ofPage = Object.keys(named).map((key) => [key, read(named[key])]);
    const ofTokens = Object.keys(BOARD_TOKEN_DEFAULTS).map((token) => [token, read('var(' + token + ', ' + BOARD_TOKEN_DEFAULTS[token] + ')')]);
    probe.remove();
    // A token wins over a page's key of the same name: the tokens are how a theme restyles the board.
    return Object.fromEntries([...ofPage, ...ofTokens]);
  };

  /** A colour for a canvas: a token or a key of the page's palette by name, else the text as it stands (any CSS colour), else a fallback token. */
  const colourOf = (frame, nameOrColour, fallbackToken) => {
    if (!nameOrColour) return frame.palette[fallbackToken];
    return frame.palette[nameOrColour] || nameOrColour;
  };
  /** Black or white at some opacity: how a tone, a shadow or a highlight is laid over a colour. */
  const shadeOf = (alpha) => 'rgba(0, 0, 0, ' + alpha + ')';
  const tintOf = (alpha) => 'rgba(255, 255, 255, ' + alpha + ')';

  /** The largest whole number the noise below divides by: 2 to the 32nd, less one. */
  const NOISE_SPAN = 4294967295;
  /**
   * A number from 0 to 1 that is always the same for the same cell and salt: the grain of the ground, with no
   * random source to seed and nothing to store.
   * @param {number} x
   * @param {number} y
   * @param {number} [salt=0]  a different salt gives a different grain for the same cell
   * @returns {number}
   */
  const cellNoise = (x, y, salt = 0) => {
    const mixed = Math.imul(x + 7919 * salt, 374761393) ^ Math.imul(y, 668265263);
    const stirred = Math.imul(mixed ^ (mixed >>> 13), 1274126177);
    return ((stirred ^ (stirred >>> 16)) >>> 0) / NOISE_SPAN;
  };
  /** A run of such numbers, each call the next: for laying a tile the same way every time. */
  const noiseRun = (seed) => {
    let drawn = 0;
    return () => cellNoise(drawn++, seed, seed);
  };

  /**
   * Set a context to board coordinates: one unit is one cell, the origin is the board's top left corner.
   * @param {CanvasRenderingContext2D} context
   * @param {Object} frame  { camera, viewport, pixelRatio }
   */
  const toBoardSpace = (context, frame) => {
    const origin = Kit.boardCamera.toScreen(frame.camera, frame.viewport, { x: 0, y: 0 });
    const scale = frame.camera.zoom * frame.pixelRatio;
    context.setTransform(scale, 0, 0, scale, origin.x * frame.pixelRatio, origin.y * frame.pixelRatio);
  };
  /** Set a context to CSS pixels of the board's box. */
  const toScreenSpace = (context, frame) => context.setTransform(frame.pixelRatio, 0, 0, frame.pixelRatio, 0, 0);
  /** Where a board point is in CSS pixels. */
  const screenOf = (frame, point) => Kit.boardCamera.toScreen(frame.camera, frame.viewport, point);
  /** A dot: a filled circle. */
  const dot = (context, x, y, radius) => {
    context.beginPath();
    context.arc(x, y, radius, 0, FULL_TURN);
    context.fill();
  };
  /** Stroke a list of segments ({x0, y0, x1, y1}) as one path. */
  const strokeSegments = (context, segments) => {
    context.beginPath();
    segments.forEach((segment) => {
      context.moveTo(segment.x0, segment.y0);
      context.lineTo(segment.x1, segment.y1);
    });
    context.stroke();
  };
  /**
   * Add one hexagon to the current path, grown a little about its middle so that neighbours overlap and no hairline of what lies under shows between them.
   * @param {CanvasRenderingContext2D} context
   * @param {{x: number, y: number}} cell
   * @param {Object} tiling  a Kit.tiling with six sides
   * @param {number} [grow=0]  how far each side moves out, in cells
   */
  const addHexagon = (context, cell, tiling, grow = 0) => {
    const middle = tiling.centre(cell), scale = 1 + grow / HALF;
    tiling.corners(cell).forEach((corner, index) => {
      const x = middle.x + (corner.x - middle.x) * scale, y = middle.y + (corner.y - middle.y) * scale;
      if (index) context.lineTo(x, y);
      else context.moveTo(x, y);
    });
    context.closePath();
  };
  /**
   * One path holding every cell of a list (x0, y0, x1, y1...), each grown a little: a rectangle on squares, a hexagon
   * on hexagons. Hot path: an index loop.
   * @param {CanvasRenderingContext2D} context
   * @param {number[]} cells  two numbers a cell: its column then its row
   * @param {number} grow     in cells
   * @param {Object} [tiling]  a Kit.tiling; default squares
   */
  const traceCells = (context, cells, grow, tiling) => {
    context.beginPath();
    if (tiling && !isSquareGrid(tiling)) {
      for (let index = 0; index < cells.length; index += 2) addHexagon(context, { x: cells[index], y: cells[index + 1] }, tiling, grow);
      return;
    }
    for (let index = 0; index < cells.length; index += 2) context.rect(cells[index], cells[index + 1], 1 + grow, 1 + grow);
  };

  /** The stones of one tile of cobbles: rows of uneven stones, each a little lighter or darker than the floor. */
  const cobbleStones = () => {
    const next = noiseRun(COBBLES.seed), rowHeight = 1 / COBBLES.rowsPerCell, stones = [];
    for (let row = 0; row < COBBLES.tileCells * COBBLES.rowsPerCell; row++) {
      let x = -next() * COBBLES.leastWidth;
      while (x < COBBLES.tileCells) {
        const width = COBBLES.leastWidth + next() * (COBBLES.mostWidth - COBBLES.leastWidth);
        const left = Math.max(0, x), right = Math.min(COBBLES.tileCells, x + width);
        const lift = (next() - HALF) * COBBLES.gap, tone = next() * 2 - 1;
        if (right - left > COBBLES.gap * 2) stones.push({ x: left + COBBLES.gap * HALF, y: row * rowHeight + COBBLES.gap * HALF + lift, width: right - left - COBBLES.gap, height: rowHeight - COBBLES.gap, tone });
        x += width;
      }
    }
    return stones;
  };

  /** Stroke lines given as [x0, y0, x1, y1] rows. */
  const strokeLines = (context, lines) => strokeSegments(context, lines.map(([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 })));

  /**
   * The textures of the ground, by detail id: the size of the tile in cells, and how it is drawn, in cells,
   * over nothing (the tile is laid over cells already filled with their look's colour, so a texture is only
   * joints, shadows and highlights, or stones that hide the fill).
   * @type {Object<string, {tile: {w: number, h: number}, draw: function(CanvasRenderingContext2D, Object<string, string>): void}>}
   */
  const TEXTURES = {
    /** Rows of rounded stones over mortar. */
    cobbles: {
      tile: { w: COBBLES.tileCells, h: COBBLES.tileCells },
      draw: (context, colours) => {
        context.fillStyle = colours['--board-mortar'];
        context.fillRect(0, 0, COBBLES.tileCells, COBBLES.tileCells);
        cobbleStones().forEach((stone) => {
          context.beginPath();
          context.roundRect(stone.x, stone.y, stone.width, stone.height, COBBLES.roundness);
          context.fillStyle = colours['--board-floor'];
          context.fill();
          context.fillStyle = stone.tone > 0 ? tintOf(stone.tone * COBBLES.toneSwing) : shadeOf(-stone.tone * COBBLES.toneSwing);
          context.fill();
          // A lit top edge and a dark foot give each stone a little height.
          context.fillStyle = tintOf(0.1);
          context.fillRect(stone.x + COBBLES.roundness, stone.y, stone.width - 2 * COBBLES.roundness, 0.025);
          context.fillStyle = shadeOf(0.22);
          context.fillRect(stone.x + COBBLES.roundness, stone.y + stone.height - 0.03, stone.width - 2 * COBBLES.roundness, 0.03);
        });
      },
    },
    /** Flagstones the size of a cell, some split in two. */
    flags: {
      tile: { w: 2, h: 2 },
      draw: (context) => {
        context.strokeStyle = shadeOf(0.5);
        context.lineWidth = 0.05;
        strokeLines(context, [[0, 0, 2, 0], [0, 1, 2, 1], [0, 0, 0, 2], [1, 0, 1, 2], [0.5, 0, 0.5, 1], [1, 1.5, 2, 1.5]]);
        context.strokeStyle = tintOf(0.09);
        context.lineWidth = 0.03;
        strokeLines(context, [[0.06, 0.06, 0.44, 0.06], [0.56, 0.06, 0.94, 0.06], [1.06, 0.06, 1.94, 0.06], [0.06, 1.06, 0.94, 1.06], [1.06, 1.06, 1.94, 1.06], [1.06, 1.56, 1.94, 1.56]]);
      },
    },
    /** Dressed blocks in courses, their joints staggered: a wall seen from above. */
    blocks: {
      tile: { w: 1.6, h: 1 },
      draw: (context) => {
        context.strokeStyle = shadeOf(0.55);
        context.lineWidth = 0.05;
        strokeLines(context, [[0, 0, 1.6, 0], [0, 0.5, 1.6, 0.5], [0.4, 0, 0.4, 0.5], [1.2, 0, 1.2, 0.5], [0.8, 0.5, 0.8, 1], [0, 0.5, 0, 1]]);
        context.strokeStyle = tintOf(0.13);
        context.lineWidth = 0.03;
        strokeLines(context, [[0.45, 0.06, 1.15, 0.06], [0.05, 0.56, 0.75, 0.56], [1.25, 0.06, 1.55, 0.06], [0.85, 0.56, 1.55, 0.56], [0.05, 0.06, 0.35, 0.06]]);
      },
    },
    /** Planks with a seam and a little grain. */
    planks: {
      tile: { w: 1, h: 0.5 },
      draw: (context) => {
        context.strokeStyle = shadeOf(0.5);
        context.lineWidth = 0.035;
        strokeLines(context, [[0, 0, 1, 0], [0.6, 0, 0.6, 0.5]]);
        context.strokeStyle = tintOf(0.12);
        context.lineWidth = 0.025;
        strokeLines(context, [[0.08, 0.16, 0.44, 0.16], [0.68, 0.34, 0.92, 0.34], [0.16, 0.38, 0.36, 0.38]]);
      },
    },
    /** Churned ground: dark blots, and blades of moss and grass. */
    rough: {
      tile: { w: 2, h: 2 },
      draw: (context, colours) => {
        const next = noiseRun(COBBLES.seed + 1);
        context.fillStyle = shadeOf(0.28);
        [[0.6, 0.7, 0.5, 0.3], [1.5, 1.5, 0.4, 0.35], [1.5, 0.4, 0.3, 0.2], [0.4, 1.6, 0.3, 0.22]].forEach(([x, y, radiusX, radiusY]) => {
          context.beginPath();
          context.ellipse(x, y, radiusX, radiusY, 0, 0, FULL_TURN);
          context.fill();
        });
        context.strokeStyle = colours['--board-rough-detail'];
        context.lineWidth = 0.03;
        context.lineCap = 'round';
        const blades = [];
        for (let tuft = 0; tuft < 9; tuft++) {
          const x = 0.15 + next() * 1.7, y = 0.25 + next() * 1.6;
          [-0.07, 0.01, 0.09].forEach((lean) => blades.push([x, y, x + lean, y - 0.13 - next() * 0.08]));
        }
        strokeLines(context, blades);
      },
    },
    /** Grass: blades in tufts, some lit and some in shade. */
    grass: {
      tile: { w: 3, h: 3 },
      draw: (context) => {
        const next = noiseRun(COBBLES.seed + 3);
        context.lineWidth = 0.028;
        context.lineCap = 'round';
        [tintOf(0.13), shadeOf(0.3)].forEach((colour) => {
          const blades = [];
          for (let tuft = 0; tuft < 26; tuft++) {
            const x = 0.1 + next() * 2.8, y = 0.2 + next() * 2.7;
            [-0.06, 0.01, 0.08].forEach((lean) => blades.push([x, y, x + lean + (next() - HALF) * 0.04, y - 0.1 - next() * 0.09]));
          }
          context.strokeStyle = colour;
          strokeLines(context, blades);
        });
      },
    },
    /** Water: short ripples. */
    water: {
      tile: { w: 2, h: 2 },
      draw: (context) => {
        const next = noiseRun(COBBLES.seed + 2);
        context.strokeStyle = tintOf(0.16);
        context.lineWidth = 0.035;
        context.lineCap = 'round';
        context.beginPath();
        for (let ripple = 0; ripple < 7; ripple++) {
          const x = 0.1 + next() * 1.5, y = 0.2 + next() * 1.6;
          context.moveTo(x, y);
          context.quadraticCurveTo(x + 0.17, y - 0.08, x + 0.34, y);
        }
        context.stroke();
      },
    },
  };

  /** The patterns made for each palette, so a tile is drawn once and laid for as long as the theme stands. */
  const patternsByPalette = new WeakMap();
  /**
   * The pattern of a texture, drawn once for a palette and scaled to the board when it is laid.
   * @param {CanvasRenderingContext2D} context
   * @param {Object} frame
   * @param {string} detail  a row of TEXTURES
   * @returns {CanvasPattern|null} null for a detail with no row
   */
  const patternOf = (context, frame, detail) => {
    const texture = TEXTURES[detail];
    if (!texture) return null;
    const made = patternsByPalette.get(frame.palette) || {};
    patternsByPalette.set(frame.palette, made);
    if (!made[detail]) {
      const tile = document.createElement('canvas');
      tile.width = Math.round(texture.tile.w * TEXTURE_PIXELS);
      tile.height = Math.round(texture.tile.h * TEXTURE_PIXELS);
      const tileContext = tile.getContext('2d');
      tileContext.scale(tile.width / texture.tile.w, tile.height / texture.tile.h);
      texture.draw(tileContext, frame.palette);
      made[detail] = { pattern: context.createPattern(tile, 'repeat'), scaleX: texture.tile.w / tile.width, scaleY: texture.tile.h / tile.height };
    }
    // The pattern is laid in board space: a tile pixel is this share of a cell, whatever the zoom.
    made[detail].pattern.setTransform(new DOMMatrix().scale(made[detail].scaleX, made[detail].scaleY));
    return made[detail].pattern;
  };

  /** Is the ground at a cell open: seen, and not raised? Shadows fall on it and rims face it. */
  const isOpenGround = (frame, x, y) => {
    if (!Kit.boardPicture.isSeen(frame.board, frame.light, x, y)) return false;
    return !Kit.boardPicture.lookOf(frame.board.get(x, y), frame.looks).look.raised;
  };
  /** Can a step be taken onto this cell, as far as the viewer has seen? A door is turned across the way through it. */
  const isWalkable = (frame, x, y) => {
    if (!Kit.boardPicture.isSeen(frame.board, frame.light, x, y)) return false;
    return !frame.board.get(x, y).blocksMove;
  };

  /** A door's leaf across a cell: planks with two iron bands, lying across the way through it. */
  const paintDoorLeaf = (context, frame, x, y, thickness, along) => {
    const isAcross = isWalkable(frame, x, y - 1) || isWalkable(frame, x, y + 1);
    context.save();
    context.translate(x + HALF, y + HALF);
    if (!isAcross) context.rotate(QUARTER_TURN);
    const left = -DOOR.length * HALF, top = along === 'jamb' ? -HALF + DOOR.jambGap : -thickness * HALF;
    context.fillStyle = frame.palette['--board-edge-shade'];
    context.fillRect(left - DOOR.outline, top - DOOR.outline, DOOR.length + 2 * DOOR.outline, thickness + 2 * DOOR.outline);
    context.fillStyle = frame.palette['--board-door-leaf'];
    context.fillRect(left, top, DOOR.length, thickness);
    context.fillStyle = tintOf(0.14);
    context.fillRect(left, top, DOOR.length, thickness * 0.2);
    context.fillStyle = frame.palette['--board-edge-shade'];
    DOOR.bandAt.forEach((share) => context.fillRect(left + DOOR.length * share - DOOR.band * HALF, top, DOOR.band, thickness));
    context.restore();
  };

  /**
   * Things that stand on a cell, in cells and shares of opacity: the dark outline and the shadow every one of
   * them has, the line a lid or a plank is ruled with, and each thing's own size.
   */
  const OBJECT = {
    outline: 0.035, shadowDrop: 0.07, shadowAlpha: 0.45, line: 0.045, lineAlpha: 0.55, lightAlpha: 0.14, lidShare: 0.7, litArc: 0.78,
    barrel: 0.33, chest: { width: 0.66, height: 0.46 }, table: { width: 0.84, height: 0.6 }, cart: { width: 0.8, height: 0.5, wheel: { width: 0.3, height: 0.09 } },
    well: { rim: 0.4, shaft: 0.25 }, statue: { plinth: 0.7, figure: 0.24 }, torch: 0.13, campfire: { log: 0.11, reach: 0.26, flame: 0.2 },
    hay: { width: 0.76, height: 0.56, twineAt: [0.3, 0.7], underFrom: 0.58, underAlpha: 0.2 }, trough: { width: 0.88, height: 0.4, wall: 0.07 },
  };
  /** Where the seams between the planks of a table top or a cart bed lie, as shares of its span. */
  const PLANK_SHARES = [0.25, 0.5, 0.75];
  /** A box seen from above: its shadow, a dark outline, its top in a token's colour, and a lit edge along the top. */
  const paintBox = (context, frame, left, top, width, height, token) => {
    context.fillStyle = shadeOf(OBJECT.shadowAlpha);
    context.fillRect(left + OBJECT.shadowDrop, top + OBJECT.shadowDrop, width, height);
    context.fillStyle = frame.palette['--board-edge-shade'];
    context.fillRect(left - OBJECT.outline, top - OBJECT.outline, width + 2 * OBJECT.outline, height + 2 * OBJECT.outline);
    context.fillStyle = frame.palette[token];
    context.fillRect(left, top, width, height);
    context.fillStyle = tintOf(OBJECT.lightAlpha);
    context.fillRect(left, top, width, OBJECT.line);
  };
  /** A flame seen from above: a dark cup, the fire in the glow's colour, and its white heart. */
  const paintFlame = (context, frame, x, y, radius) => {
    context.fillStyle = frame.palette['--board-edge-shade'];
    dot(context, x + HALF, y + HALF, radius + OBJECT.outline * 2);
    context.fillStyle = frame.palette['--board-glow'];
    dot(context, x + HALF, y + HALF, radius);
    context.fillStyle = tintOf(0.75);
    dot(context, x + HALF, y + HALF, radius * HALF);
  };
  /**
   * Things that stand on a cell, by prop id (what a terrain look's `prop` names). Each paints one cell at
   * (x, y), in cells, on a context set to board space (one unit is one cell); `frame.palette` holds the board's
   * tokens and the page's colours by key, as colours a canvas takes. A product hands painters of its own to
   * Kit.ui.Board as `objectPainters`: they are laid over these, and a terrain look names one as its `prop`.
   * @type {Object<string, function(CanvasRenderingContext2D, Object, number, number): void>}
   */
  const PROPS = {
    pillar: (context, frame, x, y) => {
      context.fillStyle = shadeOf(0.45);
      dot(context, x + 0.57, y + 0.6, 0.38);
      context.fillStyle = frame.palette['--board-edge-shade'];
      dot(context, x + HALF, y + HALF, 0.39);
      context.fillStyle = frame.palette['--board-wall'];
      dot(context, x + HALF, y + HALF, 0.35);
      context.fillStyle = frame.palette['--board-edge'];
      context.globalAlpha = 0.5;
      dot(context, x + 0.47, y + 0.46, 0.25);
      context.globalAlpha = 1;
    },
    crate: (context, frame, x, y) => {
      context.fillStyle = shadeOf(0.45);
      context.fillRect(x + 0.2, y + 0.23, 0.72, 0.72);
      context.fillStyle = frame.palette['--board-edge-shade'];
      context.fillRect(x + 0.12, y + 0.12, 0.76, 0.76);
      context.fillStyle = frame.palette['--board-wood'];
      context.fillRect(x + 0.15, y + 0.15, 0.7, 0.7);
      context.fillStyle = tintOf(0.1);
      context.fillRect(x + 0.15, y + 0.15, 0.7, 0.08);
      context.strokeStyle = shadeOf(0.5);
      context.lineWidth = 0.05;
      strokeLines(context, [[x + 0.17, y + 0.17, x + 0.83, y + 0.83], [x + 0.83, y + 0.17, x + 0.17, y + 0.83]]);
    },
    brazier: (context, frame, x, y) => {
      context.fillStyle = frame.palette['--board-edge-shade'];
      dot(context, x + HALF, y + HALF, 0.34);
      context.fillStyle = frame.palette['--board-wall'];
      dot(context, x + HALF, y + HALF, 0.29);
      context.fillStyle = frame.palette['--board-glow'];
      dot(context, x + HALF, y + HALF, 0.21);
      context.fillStyle = tintOf(0.75);
      dot(context, x + HALF, y + HALF, 0.1);
    },
    barrel: (context, frame, x, y) => {
      context.fillStyle = shadeOf(OBJECT.shadowAlpha);
      dot(context, x + HALF + OBJECT.shadowDrop, y + HALF + OBJECT.shadowDrop, OBJECT.barrel);
      context.fillStyle = frame.palette['--board-edge-shade'];
      dot(context, x + HALF, y + HALF, OBJECT.barrel + OBJECT.outline);
      context.fillStyle = frame.palette['--board-wood'];
      dot(context, x + HALF, y + HALF, OBJECT.barrel);
      // The lid: a hoop, the round of staves inside it, and the seam across them.
      context.strokeStyle = shadeOf(OBJECT.lineAlpha);
      context.lineWidth = OBJECT.line;
      context.beginPath();
      context.arc(x + HALF, y + HALF, OBJECT.barrel * OBJECT.lidShare, 0, FULL_TURN);
      context.stroke();
      strokeLines(context, [[x + HALF - OBJECT.barrel * OBJECT.lidShare, y + HALF, x + HALF + OBJECT.barrel * OBJECT.lidShare, y + HALF]]);
      context.strokeStyle = tintOf(OBJECT.lightAlpha);
      context.beginPath();
      context.arc(x + HALF, y + HALF, OBJECT.barrel - OBJECT.line, FULL_TURN * HALF, FULL_TURN * OBJECT.litArc);
      context.stroke();
    },
    chest: (context, frame, x, y) => {
      const { width, height } = OBJECT.chest;
      paintBox(context, frame, x + HALF - width * HALF, y + HALF - height * HALF, width, height, '--board-wood');
      context.fillStyle = frame.palette['--board-edge-shade'];
      context.fillRect(x + HALF - width * HALF, y + HALF - OBJECT.line, width, 2 * OBJECT.line);
      context.fillStyle = frame.palette['--board-accent'];
      context.fillRect(x + HALF - OBJECT.line * 1.5, y + HALF - OBJECT.line * 1.5, 3 * OBJECT.line, 3 * OBJECT.line);
    },
    table: (context, frame, x, y) => {
      const { width, height } = OBJECT.table, left = x + HALF - width * HALF, top = y + HALF - height * HALF;
      paintBox(context, frame, left, top, width, height, '--board-wood');
      context.strokeStyle = shadeOf(OBJECT.lineAlpha);
      context.lineWidth = OBJECT.line * HALF;
      strokeLines(context, PLANK_SHARES.map((share) => [left, top + height * share, left + width, top + height * share]));
    },
    cart: (context, frame, x, y) => {
      const { width, height, wheel } = OBJECT.cart, left = x + HALF - width * HALF, top = y + HALF - height * HALF;
      context.fillStyle = frame.palette['--board-edge-shade'];
      [-1, 1].forEach((side) => context.fillRect(x + HALF - wheel.width * HALF, y + HALF + side * (height * HALF + wheel.height * HALF) - wheel.height * HALF, wheel.width, wheel.height));
      paintBox(context, frame, left, top, width, height, '--board-wood');
      context.strokeStyle = shadeOf(OBJECT.lineAlpha);
      context.lineWidth = OBJECT.line * HALF;
      strokeLines(context, PLANK_SHARES.map((share) => [left + width * share, top, left + width * share, top + height]));
    },
    well: (context, frame, x, y) => {
      context.fillStyle = shadeOf(OBJECT.shadowAlpha);
      dot(context, x + HALF + OBJECT.shadowDrop, y + HALF + OBJECT.shadowDrop, OBJECT.well.rim);
      context.fillStyle = frame.palette['--board-edge-shade'];
      dot(context, x + HALF, y + HALF, OBJECT.well.rim + OBJECT.outline);
      context.fillStyle = frame.palette['--board-edge'];
      dot(context, x + HALF, y + HALF, OBJECT.well.rim);
      context.fillStyle = frame.palette['--board-edge-shade'];
      dot(context, x + HALF, y + HALF, OBJECT.well.shaft + OBJECT.outline);
      context.fillStyle = frame.palette['--board-water'];
      dot(context, x + HALF, y + HALF, OBJECT.well.shaft);
      context.fillStyle = shadeOf(OBJECT.shadowAlpha);
      dot(context, x + HALF - OBJECT.outline, y + HALF - OBJECT.outline, OBJECT.well.shaft * HALF);
    },
    statue: (context, frame, x, y) => {
      const { plinth, figure } = OBJECT.statue;
      paintBox(context, frame, x + HALF - plinth * HALF, y + HALF - plinth * HALF, plinth, plinth, '--board-wall');
      context.fillStyle = frame.palette['--board-edge-shade'];
      dot(context, x + HALF, y + HALF, figure + OBJECT.outline);
      context.fillStyle = frame.palette['--board-edge'];
      dot(context, x + HALF, y + HALF, figure);
      context.fillStyle = tintOf(OBJECT.lightAlpha * 2);
      dot(context, x + HALF - figure * OBJECT.lidShare * HALF, y + HALF - figure * OBJECT.lidShare * HALF, figure * HALF);
    },
    torch: (context, frame, x, y) => paintFlame(context, frame, x, y, OBJECT.torch),
    campfire: (context, frame, x, y) => {
      context.strokeStyle = frame.palette['--board-edge-shade'];
      context.lineWidth = OBJECT.campfire.log + OBJECT.outline;
      context.lineCap = 'round';
      const reach = OBJECT.campfire.reach;
      const logs = [[x + HALF - reach, y + HALF - reach, x + HALF + reach, y + HALF + reach], [x + HALF + reach, y + HALF - reach, x + HALF - reach, y + HALF + reach]];
      strokeLines(context, logs);
      context.strokeStyle = frame.palette['--board-wood'];
      context.lineWidth = OBJECT.campfire.log;
      strokeLines(context, logs);
      paintFlame(context, frame, x, y, OBJECT.campfire.flame);
    },
    // A bale: straw bound by two lines of twine, with the lie of the straw ruled along it.
    hay: (context, frame, x, y) => {
      const { width, height, twineAt, underFrom, underAlpha } = OBJECT.hay, left = x + HALF - width * HALF, top = y + HALF - height * HALF;
      paintBox(context, frame, left, top, width, height, '--board-straw');
      // A bale is round on top: its lower part lies in its own shade, so it is not one flat sheet of colour.
      context.fillStyle = shadeOf(underAlpha);
      context.fillRect(left, top + height * underFrom, width, height * (1 - underFrom));
      context.lineWidth = OBJECT.line * HALF;
      context.strokeStyle = shadeOf(OBJECT.lineAlpha * HALF);
      strokeLines(context, PLANK_SHARES.map((share) => [left, top + height * share, left + width, top + height * share]));
      context.lineWidth = OBJECT.line;
      context.strokeStyle = shadeOf(OBJECT.lineAlpha);
      strokeLines(context, twineAt.map((share) => [left + width * share, top, left + width * share, top + height]));
    },
    // A trough: a long box of planks with water standing in it.
    trough: (context, frame, x, y) => {
      const { width, height, wall } = OBJECT.trough, left = x + HALF - width * HALF, top = y + HALF - height * HALF;
      paintBox(context, frame, left, top, width, height, '--board-wood');
      context.fillStyle = frame.palette['--board-edge-shade'];
      context.fillRect(left + wall - OBJECT.outline, top + wall - OBJECT.outline, width - 2 * wall + 2 * OBJECT.outline, height - 2 * wall + 2 * OBJECT.outline);
      context.fillStyle = frame.palette['--board-water'];
      context.fillRect(left + wall, top + wall, width - 2 * wall, height - 2 * wall);
      context.fillStyle = tintOf(OBJECT.lightAlpha);
      context.fillRect(left + wall, top + wall, width - 2 * wall, OBJECT.line);
    },
    door: (context, frame, x, y) => paintDoorLeaf(context, frame, x, y, DOOR.thickness, 'middle'),
    'door-open': (context, frame, x, y) => paintDoorLeaf(context, frame, x, y, DOOR.openThickness, 'jamb'),
  };

  /** Lay the tone of each cell over a run: lighter and darker in a few goes, so a floor is not one flat sheet. */
  const paintTones = (context, cells, grow, tiling) => {
    const steps = Array.from({ length: GROUND.toneSteps }, () => []);
    for (let index = 0; index < cells.length; index += 2) {
      const step = Math.min(GROUND.toneSteps - 1, Math.floor(cellNoise(cells[index], cells[index + 1]) * GROUND.toneSteps));
      steps[step].push(cells[index], cells[index + 1]);
    }
    steps.forEach((stepCells, step) => {
      // From -1 (darkest) to 1 (lightest) across the steps; the middle step lays nothing.
      const lean = (2 * step) / (GROUND.toneSteps - 1) - 1;
      if (lean === 0 || !stepCells.length) return;
      context.fillStyle = lean > 0 ? tintOf(lean * GROUND.toneSwing) : shadeOf(-lean * GROUND.toneSwing);
      traceCells(context, stepCells, grow, tiling);
      context.fill();
    });
  };

  /**
   * Raised ground against open ground on hexagons: the dark line along each side of a raised cell that faces open
   * ground. A hexagon has no south and east for a shadow to fall to, so the line is all the raising there is: one weight, no lit rim.
   */
  const paintRaisedHexagons = (context, frame, cells) => {
    const outline = [];
    for (let index = 0; index < cells.length; index += 2) {
      const cell = { x: cells[index], y: cells[index + 1] };
      Kit.edges.sidesFor(frame.tiling.id).forEach((side) => {
        const across = Kit.edges.cellAcross(cell, side, frame.tiling.id);
        if (isOpenGround(frame, across.x, across.y)) outline.push(Kit.boardGeometry.sideSegment(cell, side, frame.tiling));
      });
    }
    context.lineCap = 'round';
    context.strokeStyle = frame.palette['--board-edge-shade'];
    context.lineWidth = HEX_LOOK.raisedOutlineWidth;
    strokeSegments(context, outline);
  };

  /** Paint a thing that stands on a cell (a row of PROPS): as it is on squares; on a hexagon, shrunk about its middle and moved to the hexagon's. */
  const paintProp = (context, frame, prop, x, y) => {
    if (isSquareGrid(frame.tiling)) {
      prop(context, frame, x, y);
      return;
    }
    const middle = frame.tiling.centre({ x, y });
    context.save();
    context.translate(middle.x, middle.y);
    context.scale(HEX_LOOK.propScale, HEX_LOOK.propScale);
    // A prop is painted for the unit square of its cell: move that square's middle to the origin.
    context.translate(-(x + HALF), -(y + HALF));
    prop(context, frame, x, y);
    context.restore();
  };

  /** Raised ground against open ground: the shadow it lays to its south and east, a dark outline, and a lit rim on top. */
  const paintRaised = (context, frame, cells) => {
    const shadow = [], rim = [], outline = [];
    for (let index = 0; index < cells.length; index += 2) {
      const x = cells[index], y = cells[index + 1];
      if (isOpenGround(frame, x, y + 1)) {
        shadow.push([x, y + 1, 1, GROUND.shadowReach]);
        outline.push({ x0: x, y0: y + 1, x1: x + 1, y1: y + 1 });
      }
      if (isOpenGround(frame, x + 1, y)) {
        shadow.push([x + 1, y, GROUND.shadowReach * HALF, 1]);
        outline.push({ x0: x + 1, y0: y, x1: x + 1, y1: y + 1 });
      }
      if (isOpenGround(frame, x, y - 1)) {
        rim.push({ x0: x, y0: y + GROUND.rimWidth * HALF, x1: x + 1, y1: y + GROUND.rimWidth * HALF });
        outline.push({ x0: x, y0: y, x1: x + 1, y1: y });
      }
      if (isOpenGround(frame, x - 1, y)) {
        rim.push({ x0: x + GROUND.rimWidth * HALF, y0: y, x1: x + GROUND.rimWidth * HALF, y1: y + 1 });
        outline.push({ x0: x, y0: y, x1: x, y1: y + 1 });
      }
    }
    context.fillStyle = shadeOf(GROUND.shadowAlpha);
    shadow.forEach(([x, y, width, height]) => context.fillRect(x, y, width, height));
    context.lineCap = 'butt';
    context.strokeStyle = tintOf(GROUND.rimAlpha);
    context.lineWidth = GROUND.rimWidth;
    strokeSegments(context, rim);
    context.lineCap = 'square';
    context.strokeStyle = frame.palette['--board-edge-shade'];
    context.lineWidth = GROUND.outlineWidth;
    strokeSegments(context, outline);
  };

  /**
   * The ground: every seen cell in view in its look's colour, with tone, texture, raised ground's shadows and
   * rims, and props, as the zoom allows. The void is painted first, so an unseen cell is simply not painted over.
   */
  const paintGround = (context, frame) => {
    toScreenSpace(context, frame);
    context.fillStyle = frame.palette['--board-void'];
    context.fillRect(0, 0, frame.viewport.width, frame.viewport.height);
    toBoardSpace(context, frame);
    const grow = GROUND.overlapPixels / (frame.camera.zoom * frame.pixelRatio);
    const detail = Kit.boardPicture.detailFor(frame.camera.zoom);
    const runs = Kit.boardPicture.ground(frame.board, frame.light, frame.range, frame.looks);
    runs.forEach((run) => {
      traceCells(context, run.cells, grow, frame.tiling);
      context.fillStyle = colourOf(frame, run.look.fill, '--board-floor');
      context.fill();
      if (detail === 'flat') return;
      const pattern = frame.camera.zoom >= GROUND.textureFrom ? patternOf(context, frame, run.look.detail) : null;
      if (pattern) {
        context.fillStyle = pattern;
        context.fill();
      }
      paintTones(context, run.cells, grow, frame.tiling);
    });
    if (detail === 'flat') return;
    // Raised ground and props go on last, so a shadow falls over whatever floor lies beside it.
    runs.filter((run) => run.look.raised).forEach((run) => (isSquareGrid(frame.tiling) ? paintRaised(context, frame, run.cells) : paintRaisedHexagons(context, frame, run.cells)));
    runs.forEach((run) => {
      const painters = frame.objectPainters || PROPS;
      const prop = Kit.boardGeometry.isRow(painters, run.look.prop) ? painters[run.look.prop] : null;
      if (!prop) return;
      for (let index = 0; index < run.cells.length; index += 2) paintProp(context, frame, prop, run.cells[index], run.cells[index + 1]);
    });
  };

  /**
   * Map pictures, each over the cells it was placed on. A picture is then painted out again over every unseen
   * cell it covers, so no pixel of it shows where the viewer has not been.
   */
  const paintArt = (context, frame) => {
    const layers = (frame.art || []).filter((layer) => layer.image);
    if (!layers.length) return;
    toBoardSpace(context, frame);
    const grow = GROUND.overlapPixels / (frame.camera.zoom * frame.pixelRatio);
    // A picture placed past the board's edge (a calibrated map whose margin overhangs the grid) shows only where there is board.
    context.beginPath();
    clipBoardPath(context, frame);
    context.clip();
    layers.forEach((layer) => {
      context.globalAlpha = layer.opacity === undefined ? 1 : layer.opacity;
      context.drawImage(layer.image, layer.x, layer.y, layer.w, layer.h);
      context.globalAlpha = 1;
      context.fillStyle = frame.palette['--board-void'];
      context.beginPath();
      unseenCellsUnder(frame, layer).forEach((cell) => addCellOf(context, tilingOfFrame(frame), cell, grow));
      context.fill();
    });
  };

  /** Add one cell to the current path: a rectangle, or a hexagon on hexagons, grown by `grow` cells. */
  const addCellOf = (context, tiling, cell, grow) => {
    if (isSquareGrid(tiling)) context.rect(cell.x, cell.y, 1 + grow, 1 + grow);
    else addHexagon(context, cell, tiling, grow);
  };

  /**
   * The cells of the board in view that a picture covers and the viewer has not seen: a picture is painted out over
   * each, so no pixel of it shows where the viewer has not been. A cell counts as covered when any of it can lie
   * under the picture's box (on hexagons, when the box reaches within a cell of its middle).
   * @param {Object} frame
   * @param {{x: number, y: number, w: number, h: number}} layer  the picture's box, in board units
   * @returns {Array<{x: number, y: number}>}
   * @complexity O(cells of the range)
   */
  const unseenCellsUnder = (frame, layer) => {
    const tiling = tilingOfFrame(frame), range = frame.range, cells = [];
    for (let y = range.y0; y < range.y1; y++) {
      for (let x = range.x0; x < range.x1; x++) {
        const middle = tiling.centre({ x, y });
        const isUnder = middle.x + 1 > layer.x && middle.x - 1 < layer.x + layer.w && middle.y + 1 > layer.y && middle.y - 1 < layer.y + layer.h;
        if (isUnder && !Kit.boardPicture.isSeen(frame.board, frame.light, x, y)) cells.push({ x, y });
      }
    }
    return cells;
  };

  /**
   * Add to the current path everything that is board: its rectangle on squares; on hexagons the hexagons in view, since
   * the rectangle of a hexagonal board has notches along its rim that are not board.
   */
  const clipBoardPath = (context, frame) => {
    const tiling = tilingOfFrame(frame);
    if (isSquareGrid(tiling)) {
      context.rect(0, 0, frame.board.w, frame.board.h);
      return;
    }
    const range = frame.range;
    for (let y = range.y0; y < range.y1; y++) for (let x = range.x0; x < range.x1; x++) addHexagon(context, { x, y }, tiling);
  };

  /** How the grid fades as cells shrink: gone at `from` pixels a cell, at full strength from `to`. */
  const GRID_FADE = { from: 8, to: 26, alpha: 0.13 };
  /** The heavier line every so many cells (frame.gridMajorEvery): its strength at full zoom, and its width in ordinary lines. */
  const GRID_MAJOR = { alpha: 0.5, widths: 2 };
  /** Stroke one set of grid lines across the cells in view. */
  const strokeGridLines = (context, range, lines) => {
    context.beginPath();
    lines.xs.forEach((x) => {
      context.moveTo(x, range.y0);
      context.lineTo(x, range.y1);
    });
    lines.ys.forEach((y) => {
      context.moveTo(range.x0, y);
      context.lineTo(range.x1, y);
    });
    context.stroke();
  };
  /**
   * The grid: one line along each boundary in view, fainter as the cells get small, and a heavier line in its own
   * colour every frame.gridMajorEvery cells when a page asks for one. Which lines are which is Kit.boardPicture.gridLines.
   */
  const paintGrid = (context, frame) => {
    const strength = Kit.math.clamp((frame.camera.zoom - GRID_FADE.from) / (GRID_FADE.to - GRID_FADE.from));
    if (!frame.showGrid || strength <= 0) return;
    toBoardSpace(context, frame);
    const hairline = 1 / frame.camera.zoom;
    context.strokeStyle = frame.palette['--board-grid'];
    const asked = typeof frame.gridStrength === 'number' ? Kit.math.clamp(frame.gridStrength) : GRID_FADE.alpha;
    context.globalAlpha = asked * strength;
    context.lineWidth = hairline;
    if (!isSquareFrame(frame)) {
      // Hexagons have no heavier line every so many cells: one hairline along each side, each shared side once.
      context.lineCap = 'round';
      strokeSegments(context, Kit.boardPicture.gridEdges(frame.range, tilingOfFrame(frame)));
      context.globalAlpha = 1;
      return;
    }
    const lines = Kit.boardPicture.gridLines(frame.range, frame.gridMajorEvery || 0, { w: frame.board.w, h: frame.board.h });
    strokeGridLines(context, frame.range, lines.minor);
    if (lines.major.xs.length + lines.major.ys.length > 0) {
      context.strokeStyle = frame.palette['--board-grid-major'];
      context.globalAlpha = GRID_MAJOR.alpha * strength;
      context.lineWidth = GRID_MAJOR.widths * hairline;
      strokeGridLines(context, frame.range, lines.major);
    }
    context.globalAlpha = 1;
  };

  /** The part of a segment between two shares of its length. */
  const partOf = (segment, from, to) => ({
    x0: segment.x0 + (segment.x1 - segment.x0) * from,
    y0: segment.y0 + (segment.y1 - segment.y0) * from,
    x1: segment.x0 + (segment.x1 - segment.x0) * to,
    y1: segment.y0 + (segment.y1 - segment.y0) * to,
  });
  /** A door standing open: its leaf swung a quarter turn about the post at its start. */
  const swungOpen = (segment) => {
    const hinge = partOf(segment, EDGE.postLength, EDGE.postLength);
    const alongX = segment.x1 - segment.x0, alongY = segment.y1 - segment.y0;
    return { x0: hinge.x0, y0: hinge.y0, x1: hinge.x0 - alongY * EDGE.doorLength, y1: hinge.y0 + alongX * EDGE.doorLength };
  };

  /** The iron bands across some door leaves: a short line across each leaf, as wide as the leaf is thick, at each of EDGE.doorBandAt along it. */
  const doorBands = (leaves) =>
    leaves.flatMap((leaf) => {
      const alongX = leaf.x1 - leaf.x0, alongY = leaf.y1 - leaf.y0, length = Math.hypot(alongX, alongY);
      if (!(length > 0)) return [];
      const across = { x: ((-alongY / length) * EDGE.doorWidth) * HALF, y: ((alongX / length) * EDGE.doorWidth) * HALF };
      return EDGE.doorBandAt.map((share) => {
        const at = { x: leaf.x0 + alongX * share, y: leaf.y0 + alongY * share };
        return { x0: at.x - across.x, y0: at.y - across.y, x1: at.x + across.x, y1: at.y + across.y };
      });
    });

  /** Walls and doors on cell boundaries: a dark foot under a lit top, doors as a leaf between two posts. */
  const paintWalls = (context, frame) => {
    const segments = Kit.boardPicture.walls(frame.board, frame.light, frame.range);
    if (!segments.length) return;
    toBoardSpace(context, frame);
    const ofKind = (kind) => segments.filter((segment) => segment.kind === kind);
    const doors = [...ofKind('door'), ...ofKind('door-open')];
    const posts = doors.flatMap((segment) => [partOf(segment, 0, EDGE.postLength), partOf(segment, 1 - EDGE.postLength, 1)]);
    // A wall ends in a round cap; a door's post ends square, so the opening is cut clean and the leaf sits in it.
    [['round', ofKind('wall')], ['butt', posts]].forEach(([cap, solid]) => {
      context.lineCap = cap;
      context.strokeStyle = frame.palette['--board-edge-shade'];
      context.lineWidth = EDGE.footWidth;
      strokeSegments(context, solid);
      context.strokeStyle = frame.palette['--board-edge'];
      context.lineWidth = EDGE.topWidth;
      strokeSegments(context, solid);
    });
    context.lineCap = 'butt';
    const shut = ofKind('door').map((segment) => partOf(segment, (1 - EDGE.doorLength) * HALF, (1 + EDGE.doorLength) * HALF));
    const leaves = [...shut, ...ofKind('door-open').map(swungOpen)];
    context.strokeStyle = frame.palette['--board-edge-shade'];
    context.lineWidth = EDGE.doorWidth + EDGE.doorOutline;
    strokeSegments(context, leaves);
    context.strokeStyle = frame.palette['--board-door-leaf'];
    context.lineWidth = EDGE.doorWidth;
    strokeSegments(context, leaves);
    context.strokeStyle = frame.palette['--board-edge-shade'];
    context.lineWidth = EDGE.doorBandWidth;
    strokeSegments(context, doorBands(leaves));
    context.lineWidth = EDGE.lowWidth;
    context.strokeStyle = frame.palette['--board-edge'];
    context.globalAlpha = EDGE.lowAlpha;
    strokeSegments(context, ofKind('low'));
    context.setLineDash(EDGE.veilDash);
    strokeSegments(context, ofKind('veil'));
    context.setLineDash([]);
    context.globalAlpha = 1;
  };

  /** The true outline of a template, by shape: what the cells stand for. */
  const TEMPLATE_OUTLINES = {
    circle: (context, template) => context.arc(template.origin.x, template.origin.y, template.length, 0, FULL_TURN),
    square: (context, template) => context.rect(template.origin.x - template.length * HALF, template.origin.y - template.length * HALF, template.length, template.length),
    cone: (context, template) => {
      const half = Kit.boardGeometry.CONE_OPENING * HALF;
      context.moveTo(template.origin.x, template.origin.y);
      context.arc(template.origin.x, template.origin.y, template.length, template.direction - half, template.direction + half);
      context.closePath();
    },
    line: (context, template) => {
      const alongX = Math.cos(template.direction), alongY = Math.sin(template.direction), aside = template.width * HALF;
      const corner = (along, side) => ({ x: template.origin.x + alongX * along - alongY * side, y: template.origin.y + alongY * along + alongX * side });
      const corners = [corner(0, -aside), corner(template.length, -aside), corner(template.length, aside), corner(0, aside)];
      corners.forEach((point, index) => (index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)));
      context.closePath();
    },
  };

  /** The ribbon of a path: one soft line through the points (the bends are rounded through the middle of each side), round at the joins and the ends, 4 screen pixels wide. */
  const paintRibbon = (context, frame, points, colour) => {
    if (points.length < 2) return;
    context.strokeStyle = colour;
    context.lineWidth = PATH.ribbonPixels / frame.camera.zoom;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.globalAlpha = PATH.ribbonAlpha;
    context.beginPath();
    MARK_PATHS.stroke(context, points);
    context.stroke();
    context.globalAlpha = 1;
  };

  /** The ring where a path ends: one circle in the path's colour, 2 screen pixels, round the piece that will stand there. */
  const paintPathRing = (context, frame, end, colour) => {
    context.strokeStyle = colour;
    context.lineWidth = PATH.ringPixels / frame.camera.zoom;
    context.beginPath();
    context.arc(end.x, end.y, PATH.ringCells, 0, FULL_TURN);
    context.stroke();
  };

  /** A chevron: a small solid triangle at a point of the path, its tip along the way the walker goes. */
  const paintChevron = (context, frame, from, to) => {
    const reach = PATH.chevronPixels / frame.camera.zoom, length = Math.hypot(to.x - from.x, to.y - from.y);
    if (!(length > 0)) return;
    const along = { x: (to.x - from.x) / length, y: (to.y - from.y) / length }, middle = { x: (from.x + to.x) * HALF, y: (from.y + to.y) * HALF };
    context.beginPath();
    context.moveTo(middle.x + along.x * reach, middle.y + along.y * reach);
    context.lineTo(middle.x - along.x * reach - along.y * reach, middle.y - along.y * reach + along.x * reach);
    context.lineTo(middle.x - along.x * reach + along.y * reach, middle.y - along.y * reach - along.x * reach);
    context.closePath();
    context.fill();
  };

  /**
   * The path a page hands in: one ribbon in the path's colour as far as the walker can afford, red from where the budget runs out (solid:
   * what cannot be walked is not a preview), one ring at the end and, on a long path only, a chevron every few steps. No cell has a mark
   * or a number; the page's words for the walk are the label of the effects layer.
   */
  const paintStepPath = (context, frame, path) => {
    const colour = colourOf(frame, path.colour, '--board-accent'), danger = frame.palette['--board-danger'];
    const affordable = path.pastFrom === null ? path.points : path.points.slice(0, path.pastFrom);
    paintRibbon(context, frame, affordable, colour);
    // The red part starts at the last cell the walker can afford, so the two parts join.
    if (path.pastFrom !== null) paintRibbon(context, frame, path.points.slice(Math.max(0, path.pastFrom - 1)), danger);
    const end = path.points[path.points.length - 1];
    paintPathRing(context, frame, end, path.pastFrom === null ? colour : danger);
    if (path.points.length - 1 <= PATH.chevronsOverCells) return;
    context.fillStyle = frame.palette['--board-ink'];
    for (let step = 1; step < path.points.length; step += PATH.chevronEverySteps) paintChevron(context, frame, path.points[step - 1], path.points[step]);
  };

  /** How much bigger than its settled size a target's reticle is, a time after it was first shown (milliseconds; none known: settled). */
  const targetScale = (age, isStill) => {
    if (isStill || typeof age !== 'number' || age >= TARGET.scaleMs) return 1;
    const left = 1 - Math.max(0, age) / TARGET.scaleMs;
    // Ease out: it lands fast and rests slowly.
    return 1 + (TARGET.scaleFrom - 1) * left * left;
  };

  /**
   * A target: one still reticle on the creature, a ring and four short ticks in the target's hue. It tints no cell and has no corner marks, on any grid.
   * It scales in once as it first appears (targetScale) and does not move after, or at all under reduced motion.
   */
  const paintTarget = (context, frame, target) => {
    const colour = colourOf(frame, target.colour, '--board-danger');
    const middle = Kit.boardGeometry.centreOf(target, tilingOfFrame(frame));
    const scale = targetScale(frame.targetAges && frame.targetAges.get(target.x + ',' + target.y), frame.isStill);
    context.strokeStyle = colour;
    context.lineWidth = TARGET.ringPixels / frame.camera.zoom;
    context.lineCap = 'round';
    context.beginPath();
    context.arc(middle.x, middle.y, TARGET.ringCells * scale, 0, FULL_TURN);
    context.stroke();
    context.beginPath();
    for (let tick = 0; tick < TARGET_TICKS; tick++) {
      const turn = ((tick + HALF) * FULL_TURN) / TARGET_TICKS, along = { x: Math.cos(turn), y: Math.sin(turn) };
      context.moveTo(middle.x + along.x * TARGET.tickFromCells * scale, middle.y + along.y * TARGET.tickFromCells * scale);
      context.lineTo(middle.x + along.x * TARGET.tickToCells * scale, middle.y + along.y * TARGET.tickToCells * scale);
    }
    context.stroke();
  };

  /**
   * Lay closed loops of corners as one path with every corner rounded: the path starts in the middle of the side before the first
   * corner and takes each corner as an arc that ends in the middle of the side after it, so the sides join smoothly and no side is
   * drawn twice. A corner is rounded by the radius asked, or less where a short side would not hold it (the arc starts no further
   * from the corner than half a side).
   * @param {CanvasRenderingContext2D} context  in board space
   * @param {Array<Array<{x: number, y: number}>>} loops  closed loops of corners, as Kit.boardGeometry.outline gives them
   * @param {number} radius  in cells
   * @complexity O(corners)
   */
  const traceRoundedLoops = (context, loops, radius) => {
    context.beginPath();
    loops.forEach((loop) => {
      const count = loop.length;
      const middleOf = (from, to) => ({ x: (from.x + to.x) * HALF, y: (from.y + to.y) * HALF });
      const start = middleOf(loop[count - 1], loop[0]);
      context.moveTo(start.x, start.y);
      loop.forEach((corner, index) => {
        const before = loop[(index + count - 1) % count], after = loop[(index + 1) % count];
        const arriving = Math.hypot(corner.x - before.x, corner.y - before.y), leaving = Math.hypot(after.x - corner.x, after.y - corner.y);
        // The turn at the corner: an arc of radius r starts r * tan(turn / 2) from it, and may not start past the middle of a side.
        const turn = Math.abs(Math.atan2((corner.x - before.x) * (after.y - corner.y) - (corner.y - before.y) * (after.x - corner.x), (corner.x - before.x) * (after.x - corner.x) + (corner.y - before.y) * (after.y - corner.y)));
        const reach = Math.tan(turn * HALF);
        const roomy = reach > 0 ? (Math.min(arriving, leaving) * HALF) / reach : radius;
        const next = middleOf(corner, after);
        context.arcTo(corner.x, corner.y, next.x, next.y, Math.min(radius, roomy));
      });
      context.closePath();
    });
  };

  /**
   * A path written down as the calls that make it, so it can be laid again without working it out again.
   * @param {function(Object): void} trace  draws the path on the object it is given (beginPath, moveTo, arcTo, closePath)
   * @returns {Array<[string, number[]]>} each call by name and arguments
   * @complexity O(calls of the path)
   */
  const writtenPath = (trace) => {
    const calls = [];
    const writer = Object.fromEntries(['beginPath', 'moveTo', 'arcTo', 'closePath'].map((name) => [name, (...args) => calls.push([name, args])]));
    trace(writer);
    return calls;
  };
  /** Lay a written path on a context. @param {CanvasRenderingContext2D} context @param {Array<[string, number[]]>} calls from writtenPath */
  const replayPath = (context, calls) => calls.forEach(([name, args]) => context[name](...args));
  /** The rounded fill and edge paths of each area row at the zoom they were last asked for: working them out is a pass over the corners, laying them is not, and a pan asks again for every strip. @type {WeakMap<Object, {zoom: number, fill: Array, edge: Array}>} */
  const roundedPaths = new WeakMap();
  /**
   * The fill path and the edge path of an area, as written paths: the outline inset by half the line's width and its corners rounded.
   * @param {Object} row  a Kit.boardPicture.AreaRow without a shape
   * @param {number} zoom  CSS pixels a cell: the inset and the corners are in cells of this size
   * @returns {{fill: Array<[string, number[]]>, edge: Array<[string, number[]]>}}
   * @complexity O(corners) the first time at a zoom for a row, O(1) after
   */
  const roundedPathsOf = (row, zoom) => {
    const kept = roundedPaths.get(row);
    if (kept && kept.zoom === zoom) return kept;
    const inset = (loops) => loops.map((loop) => Kit.boardGeometry.inset(loop, (AREA.edgePixels * HALF) / zoom));
    const made = { zoom, fill: writtenPath((writer) => traceRoundedLoops(writer, inset(row.fillLoops), AREA.cornerRadius)), edge: writtenPath((writer) => traceRoundedLoops(writer, inset(row.loops), AREA.cornerRadius)) };
    roundedPaths.set(row, made);
    return made;
  };
  /**
   * One area: a soft fill of the whole of it, a glow inside its edge and one rounded line round it, over the cells it covers, which the
   * overlay layer has clipped to what the viewer has seen. The line is inset by half its width so it lies inside the area and not on its
   * neighbours. An area with a shape (a template) is that shape, drawn as it is, and not a union of cells. A band is filled on its own
   * ring only and lined round the inner area and itself together. Everything is scaled by the area's strength.
   * @param {CanvasRenderingContext2D} context  in board space
   * @param {Object} frame
   * @param {Object} row  a Kit.boardPicture.AreaRow
   * @complexity O(corners of the outline), a few strokes of it: no cell is visited, whatever the area covers
   */
  const paintArea = (context, frame, row) => {
    const pixel = 1 / frame.camera.zoom;
    const colour = colourOf(frame, row.colour, '--board-accent');
    const rounded = row.shape ? null : roundedPathsOf(row, frame.camera.zoom);
    const fillPath = row.shape ? () => traceShape(context, row.shape) : () => replayPath(context, rounded.fill);
    const edgePath = row.shape ? fillPath : () => replayPath(context, rounded.edge);
    context.save();
    context.fillStyle = colour;
    context.strokeStyle = colour;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    fillPath();
    context.globalAlpha = row.fill * row.strength;
    context.fill();
    // The glow: the outline of the fill stroked wider and wider, kept inside the fill, so the edge brightens towards the line.
    context.save();
    context.clip();
    for (let step = 1; step <= AREA.featherSteps; step++) {
      context.lineWidth = 2 * AREA.featherPixels * pixel * (step / AREA.featherSteps);
      context.globalAlpha = (AREA.featherAlpha * row.strength) / AREA.featherSteps;
      context.stroke();
    }
    context.restore();
    edgePath();
    context.globalAlpha = AREA.edgeAlpha * row.strength;
    context.lineWidth = AREA.edgePixels * pixel;
    context.setLineDash(row.edge === 'dashed' ? AREA.dashPixels.map((length) => length * pixel) : []);
    context.stroke();
    context.restore();
  };

  /** Lay a template's true shape as a path: a circle, a square, a cone or a line, as it is, so the picture is what the rule means. */
  const traceShape = (context, template) => {
    context.beginPath();
    TEMPLATE_OUTLINES[template.shape](context, template);
  };

  /** The box round each area's outline, in board units: made once for a row, as the row is kept for as long as its cells. @type {WeakMap<Object, {x0: number, y0: number, x1: number, y1: number}>} */
  const areaBoxes = new WeakMap();
  /**
   * Does an area lie near the cells being painted? A pan paints a strip, and an area wholly clear of it is not drawn there: its outline
   * is a few hundred corners, a stroke of it costs the same however little of it shows. "Near" is a cell: a stroke, the glow and the
   * line reach a little past the outline.
   * @param {Object} frame  its `range` is the cells being painted
   * @param {Object} row    a Kit.boardPicture.AreaRow
   * @returns {boolean}  true for an area with no outline to measure (a template's shape)
   * @complexity O(corners) the first time for a row, O(1) after
   */
  const isNearRange = (frame, row) => {
    const corners = (row.loops || []).flat();
    if (!corners.length) return true;
    if (!areaBoxes.has(row)) {
      const xs = corners.map((corner) => corner.x), ys = corners.map((corner) => corner.y);
      areaBoxes.set(row, { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
    }
    const box = areaBoxes.get(row), view = Kit.boardCamera.boxOfRange(tilingOfFrame(frame), frame.range);
    return box.x1 >= view.x0 - 1 && box.x0 <= view.x1 + 1 && box.y1 >= view.y0 - 1 && box.y0 <= view.y1 + 1;
  };

  /** How many numbers Kit.boardPicture.seenRuns gives for a run: its row, its first column, the column after its last. */
  const RUN_NUMBERS = 3;
  /**
   * The overlay layer: auras, reach, the path preview, targets, templates, and what the hand is aiming, all
   * clipped to the cells the viewer has seen. The fog over an unseen cell thins towards seen ground, so anything
   * painted there would show through its edge: the clip is what keeps an unseen cell the void and nothing else.
   */
  const paintOverlays = (context, frame) => {
    toBoardSpace(context, frame);
    context.save();
    context.beginPath();
    if (isSquareFrame(frame)) {
      const runs = Kit.boardPicture.seenRuns(frame.board, frame.light, frame.range);
      for (let index = 0; index < runs.length; index += RUN_NUMBERS) context.rect(runs[index + 1], runs[index], runs[index + 2] - runs[index + 1], 1);
    } else {
      // Hexagons do not lie in runs of whole cells along a row: the clip is each seen hexagon.
      for (let y = frame.range.y0; y < frame.range.y1; y++) {
        for (let x = frame.range.x0; x < frame.range.x1; x++) if (Kit.boardPicture.isSeen(frame.board, frame.light, x, y)) addHexagon(context, { x, y }, tilingOfFrame(frame));
      }
    }
    context.clip();
    paintOverlayShapes(context, frame);
    context.restore();
  };

  /** What the overlay layer holds, painted in board space inside the clip paintOverlays sets. */
  const paintOverlayShapes = (context, frame) => {
    const accent = frame.palette['--board-accent'];
    (frame.auras || []).forEach((aura) => {
      const colour = colourOf(frame, aura.colour, '--board-accent');
      context.fillStyle = colour;
      context.strokeStyle = colour;
      context.lineWidth = OVERLAY.outlinePixels / frame.camera.zoom;
      context.beginPath();
      context.arc(aura.x, aura.y, aura.radius, 0, FULL_TURN);
      context.globalAlpha = OVERLAY.auraFill;
      context.fill();
      context.globalAlpha = OVERLAY.auraRim;
      context.stroke();
      context.globalAlpha = 1;
    });
    const shapes = frame.overlay, preview = frame.preview;
    (frame.areas || []).filter((row) => isNearRange(frame, row)).forEach((row) => paintArea(context, frame, row));
    shapes.targets.forEach((target) => paintTarget(context, frame, target));
    if (shapes.path) paintStepPath(context, frame, shapes.path);
    // What a hand is placing is an area too, the same look as when it is placed: a template in its true shape, the fog brush's cells as one.
    const placing = [];
    if (preview.template) placing.push({ id: 'placing', cells: preview.template.cells, kind: 'harm', tier: 'about', shape: preview.template, colour: preview.template.colour });
    if (preview.fog) placing.push({ id: 'brush', cells: preview.fog.cells, kind: 'move', tier: 'now', colour: preview.fog.reveal ? '--board-good' : '--board-danger' });
    Kit.boardPicture.areaRows(placing, { tiling: tilingOfFrame(frame), looks: frame.areaLooks }).forEach((row) => paintArea(context, frame, row));
    if (preview.drag) paintRibbon(context, frame, preview.drag.path.map((cell) => Kit.boardGeometry.centreOf(cell, tilingOfFrame(frame))), preview.drag.isOutOfReach ? frame.palette['--board-danger'] : accent);
  };

  /** How each kind of mark lays its path. Text is painted, not stroked, so it has no row here. */
  const MARK_PATHS = {
    stroke: (context, points) => {
      context.moveTo(points[0].x, points[0].y);
      // Through the middles of the points with each point as the bend, so a hand's corners come out round.
      for (let index = 1; index < points.length - 1; index++) {
        context.quadraticCurveTo(points[index].x, points[index].y, (points[index].x + points[index + 1].x) * HALF, (points[index].y + points[index + 1].y) * HALF);
      }
      context.lineTo(points[points.length - 1].x, points[points.length - 1].y);
    },
    line: (context, points) => {
      context.moveTo(points[0].x, points[0].y);
      context.lineTo(points[1].x, points[1].y);
    },
    box: (context, points) => context.rect(points[0].x, points[0].y, points[1].x - points[0].x, points[1].y - points[0].y),
    circle: (context, points) => context.arc(points[0].x, points[0].y, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y), 0, FULL_TURN),
  };
  /** The kinds of mark that enclose ground, and so are faintly filled. */
  const CLOSED_MARKS = ['box', 'circle'];

  /** A mark of words: the text in the mark's colour with a dark edge. */
  const paintTextMark = (context, frame, mark, colour) => {
    if (!mark.text || !mark.points || !mark.points.length) return;
    context.font = '700 ' + INK.textHeight + 'px ' + frame.fontFamily;
    context.textBaseline = 'top';
    context.lineJoin = 'round';
    context.lineWidth = INK.textEdge;
    context.strokeStyle = frame.palette['--board-label'];
    context.strokeText(mark.text, mark.points[0].x, mark.points[0].y);
    context.fillStyle = colour;
    context.fillText(mark.text, mark.points[0].x, mark.points[0].y);
  };

  /** One mark in its colour: ink with a dark edge so it reads on any ground; a private mark is dashed. */
  const paintMark = (context, frame, mark) => {
    const colour = colourOf(frame, mark.colour, '--board-accent'), width = mark.width || INK.width;
    if (mark.kind === 'text') {
      paintTextMark(context, frame, mark, colour);
      return;
    }
    const path = MARK_PATHS[mark.kind];
    if (!path || !mark.points || mark.points.length < 2) return;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.setLineDash(mark.layer === 'private' ? INK.dash : []);
    context.beginPath();
    path(context, mark.points);
    context.strokeStyle = frame.palette['--board-label'];
    context.globalAlpha = INK.edgeAlpha;
    context.lineWidth = width + INK.edge;
    context.stroke();
    context.globalAlpha = 1;
    context.strokeStyle = colour;
    context.lineWidth = width;
    context.stroke();
    if (CLOSED_MARKS.includes(mark.kind)) {
      context.fillStyle = colour;
      context.globalAlpha = INK.boxFill;
      context.fill();
      context.globalAlpha = 1;
    }
    context.setLineDash([]);
  };

  /**
   * The marks layer: every mark handed in but those the eraser has taken, then those just drawn, then the one
   * being drawn; and over them the veil, so no drawing shows on ground the viewer has not seen.
   */
  const paintMarks = (context, frame) => {
    toBoardSpace(context, frame);
    const taken = [...frame.preview.erasedIds, ...frame.hiddenMarkIds];
    (frame.marks || []).filter((mark) => !taken.includes(mark.id)).forEach((mark) => paintMark(context, frame, mark));
    (frame.pendingMarks || []).forEach((mark) => paintMark(context, frame, mark));
    if (frame.preview.stroke) paintMark(context, frame, frame.preview.stroke);
    drawShade(context, frame, 'veil');
  };

  /**
   * The red, green and blue of a palette colour.
   * @param {string} colour  as `palette` returns it: 'rgb(4, 5, 10)' or 'rgba(...)'
   * @returns {number[]} three bytes; black for text that holds no three numbers
   * @complexity O(1): one short text match
   */
  const channelsOf = (colour) => {
    const numbers = (colour.match(/[\d.]+/g) || []).slice(0, COLOUR_CHANNELS).map(Number);
    return numbers.length === COLOUR_CHANNELS ? numbers : [0, 0, 0];
  };
  /** A colour at some opacity. A colour not written as rgb() (a glow given as '#a98cf0') is read through a canvas first. */
  const withAlpha = (colour, alpha) => {
    const channels = /^rgba?\(/.test(colour) ? channelsOf(colour) : channelsOf(resolved(colour));
    return 'rgba(' + channels.join(', ') + ', ' + alpha + ')';
  };
  /** Any CSS colour as rgb() text, read back from a canvas pixel; kept, as a scene has few colours. */
  const resolvedColours = new Map();
  const resolved = (colour) => {
    if (!resolvedColours.has(colour)) {
      const scratch = document.createElement('canvas').getContext('2d');
      scratch.fillStyle = colour;
      scratch.fillRect(0, 0, 1, 1);
      const pixel = scratch.getImageData(0, 0, 1, 1).data;
      resolvedColours.set(colour, 'rgb(' + pixel[0] + ', ' + pixel[1] + ', ' + pixel[2] + ')');
    }
    return resolvedColours.get(colour);
  };

  /**
   * The two darkness maps a frame is shaded by, each from Kit.boardPicture: the fog (how dark the ground is
   * drawn) and the veil (black over what the viewer has not seen, which also cuts the drawings).
   * @type {Object<string, function(Object): Object>}
   */
  const SHADES = {
    fog: (frame) => Kit.boardPicture.fog(frame.board, frame.light, frame.range, { ambient: frame.ambient, glows: frame.glows }),
    veil: (frame) => Kit.boardPicture.veil(frame.board, frame.light, frame.range),
  };
  /** For each shade by key: the small canvas it is written to before it is scaled up, the map and the cells it covers, and what it was made from (see drawShade). Kept, so a redraw allocates no canvas. */
  const shadeScratch = {};
  /** Write a darkness map to a canvas as an image, a pixel a cell, in the fog's colour. Hot path: an index loop writing four bytes each. */
  const writeShade = (canvas, map, channels) => {
    if (canvas.width !== map.columns || canvas.height !== map.rows) {
      canvas.width = map.columns;
      canvas.height = map.rows;
    }
    const scratch = canvas.getContext('2d');
    const image = scratch.createImageData(map.columns, map.rows);
    for (let index = 0; index < map.darkness.length; index++) {
      const first = BYTES_A_PIXEL * index;
      image.data[first] = channels[0];
      image.data[first + 1] = channels[1];
      image.data[first + 2] = channels[2];
      image.data[first + COLOUR_CHANNELS] = map.darkness[index];
    }
    scratch.putImageData(image, 0, 0);
  };
  /**
   * How much of a shade is made beyond the cells in view, as a share of the view's cells on each side. A pan then paints from the same
   * image until it has moved this far, instead of making one for every strip it uncovers: the image costs a pass over every cell it
   * covers (and on hexagons over every texel), the paint from it costs one draw.
   */
  const SHADE_PAD = 0.5;
  /** A cell range grown by the shade's padding on every side, and kept inside the board. */
  const paddedRange = (range, board) => {
    const padColumns = Math.ceil((range.x1 - range.x0) * SHADE_PAD), padRows = Math.ceil((range.y1 - range.y0) * SHADE_PAD);
    return { x0: Math.max(0, range.x0 - padColumns), y0: Math.max(0, range.y0 - padRows), x1: Math.min(board.w, range.x1 + padColumns), y1: Math.min(board.h, range.y1 + padRows) };
  };
  const rangeHolds = (outer, inner) => outer.x0 <= inner.x0 && outer.y0 <= inner.y0 && outer.x1 >= inner.x1 && outer.y1 >= inner.y1;
  const sameList = (first, second) => first.length === second.length && first.every((item, index) => item === second[index]);
  /** What each shade is made from besides the cells it covers: the shade is made again when any of these is another thing. */
  const SHADE_INPUTS = { fog: (frame) => [frame.board, frame.light, frame.ambient, ...(frame.glows || [])], veil: (frame) => [frame.board, frame.light] };
  /**
   * Lay one of a frame's shades over its cells, scaled up with smoothing: that is what makes its edge soft.
   * The image is kept, and made again only when what it is made from changes (the board, the light, the glows, the cells of a veil, its
   * colour, the grid) or the cells in view leave the cells it covers. So it is made once for a whole pan, and once however many layers
   * ask for it (the fog itself, and the light it trims). The things it is made from are never changed in place: a change is a new one.
   * @param {CanvasRenderingContext2D} context
   * @param {Object} frame  `range` is the cells to paint; `viewRange`, when it is not the whole view (a strip of a pan), is the cells of the whole view
   * @param {string} kind  a row of SHADES
   * @param {Object} [options]  `key` names the scratch image kept (a veil of its own hue has its own), `makeMap` makes the darkness map from a frame whose range is the cells to cover, `channels` is the colour, `inputs` what the map is made from besides the range
   * @complexity O(cells covered + cells inside each pool of light) when the image is made, O(1) after
   */
  const drawShade = (context, frame, kind, { key = kind, makeMap = SHADES[kind], channels = frame.fogChannels, inputs = SHADE_INPUTS[kind] ? SHADE_INPUTS[kind](frame) : [] } = {}) => {
    if (!shadeScratch[key]) shadeScratch[key] = { canvas: null, map: null, texels: null, range: null, inputs: [], tiling: null, colour: '' };
    const kept = shadeScratch[key];
    const tiling = tilingOfFrame(frame), colour = channels.join();
    const isKept = kept.map && kept.tiling === tiling && kept.colour === colour && sameList(kept.inputs, inputs) && rangeHolds(kept.range, frame.range);
    if (!isKept) {
      // Padded from the whole view, not from the strip being painted: every strip of a pan is then covered by the one image.
      const covered = paddedRange(frame.viewRange || frame.range, frame.board);
      Object.assign(kept, { range: covered, inputs, tiling, colour, map: makeMap({ ...frame, range: covered }) });
      kept.canvas = kept.canvas || document.createElement('canvas');
      kept.texels = null;
      if (!kept.map.isClear && kept.map.columns && kept.map.rows) {
        // On hexagons the map is re-sampled to a texel grid over its box, so a hexagon's darkness fills the hexagon; a shade with a smoothed edge is sampled the same way on squares.
        const softOptions = SOFT_SHADES[kind];
        if (softOptions || !isSquareFrame(frame)) {
          const sampled = Kit.boardPicture.shadeTexels(kept.map, tiling, SHADE_LOOK.texelsPerCell, SHADE_LOOK.mostTexels);
          kept.texels = softOptions ? Kit.boardPicture.softShade(sampled, softOptions({ ...frame, range: covered })) : sampled;
        }
        writeShade(kept.canvas, kept.texels || kept.map, channels);
      }
    }
    const map = kept.map;
    if (map.isClear || !map.columns || !map.rows) return;
    toBoardSpace(context, frame);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    if (kept.texels) {
      context.drawImage(kept.canvas, kept.texels.x0, kept.texels.y0, kept.texels.width, kept.texels.height);
      return;
    }
    // A pixel of the map is one cell, so its centre is the cell's centre and the dark falls off across the boundary.
    context.drawImage(kept.canvas, map.x0, map.y0, map.columns, map.rows);
  };
  /** The fog: darkness over every cell by how little light it has. */
  const paintFog = (context, frame) => drawShade(context, frame, 'fog');
  /** The veils handed in, each with the palette their colours were read from, and their cells by colour: made once for a list of veils, so a pan does not join them again. @type {WeakMap<Array<Object>, {palette: Object, byColour: Map<string, Array<Object>>}>} */
  const veilGroups = new WeakMap();
  /**
   * The cells of a frame's veils, joined by the colour they are drawn in. The joined arrays are kept for as long as the page keeps the
   * array of veils, which is also what lets Kit.boardPicture.cellsShade keep the keys of each.
   * @param {Object} frame
   * @returns {Map<string, Array<{x: number, y: number}>>}
   * @complexity O(cells of the veils) the first time for a list of veils and a palette, O(1) after
   */
  const veilsByColour = (frame) => {
    const veils = frame.veils || [];
    const kept = veilGroups.get(veils);
    if (kept && kept.palette === frame.palette) return kept.byColour;
    const byColour = new Map();
    veils.forEach((veil) => {
      const colour = colourOf(frame, veil.colour, VEIL.colour);
      byColour.set(colour, [...(byColour.get(colour) || []), ...veil.cells]);
    });
    veilGroups.set(veils, { palette: frame.palette, byColour });
    return byColour;
  };
  /**
   * A game master's veils: each a set of cells darkened in the veil's hue, soft at its edge as the fog is, and with no outline. They are
   * drawn for a viewer who may see the whole board, so they are not cut to the cells seen; a page hands a veil only to a viewer who may know
   * those cells. Veils of one hue are one image.
   * @complexity O(cells in view + cells of the veils) a frame, as the fog is
   */
  const paintVeils = (context, frame) => {
    veilsByColour(frame).forEach((cells, colour) => {
      drawShade(context, frame, 'veils', { key: 'veils:' + colour, makeMap: (shadeFrame) => Kit.boardPicture.cellsShade(cells, shadeFrame.range, VEIL.strength), inputs: [cells], channels: channelsOf(/^rgba?\(/.test(colour) ? colour : resolved(colour)) });
    });
  };

  /** A millisecond, in seconds. */
  const SECONDS = 0.001;
  /**
   * How a region is drawn. Lengths are CSS pixels unless they say cells: a region's line, its hatching and its
   * chip keep their weight whatever the zoom.
   *   lineWidth, casing   the outline, and how much wider the dark line under it is, so it reads on any ground
   *   depthStep, depths   each later region of the list draws its line this much further inside its own edge, so
   *                       where two regions share an edge both lines are seen; after `depths` regions the depth starts again
   *   mostDepth           the deepest a line goes, in cells: on a board zoomed far out the steps are not allowed to cross a cell
   *   dashes              the outline's dashes by `line` (drawn with round ends: a dash of nearly nothing is a dot)
   *   hatchGap, hatchWidth, hatchAlpha   between hatching lines, their weight, and how strongly they are drawn
   *   hatchGaps           the least and the most a look may set its own gap to (`hatchGap`), CSS pixels: closer is a tint, further is not a pattern
   *   hatchShift          how far each later region's hatching is moved, in gaps: two regions with one hatching still show both
   *   chip...             the label chip: its type size, the room round its words, its swatch of the region's look, the gap after it, and how far it keeps from the opening's edge
   *   pieceClear          the ring round each piece's disc that a region's tint and hatching leave clear, so a piece's rim stands on plain ground:
   *                       clear for `pieceClear` past the rim, then fading back in over `pieceFade` (a hole with a hard edge would read as one more line)
   */
  const REGION = {
    lineWidth: 2.5, casing: 2, casingAlpha: 0.6, depthStep: 4.5, depths: 4, mostDepth: 0.32,
    dashes: { solid: [], dashed: [8, 6.5], dotted: [0.1, 6], 'dash-dot': [10, 6, 0.1, 6] },
    hatchGap: 9, hatchGaps: [4, 40], hatchWidth: 1.3, hatchAlpha: 0.6, hatchShift: 0.34,
    chipFont: 12, chipPadX: 7, chipPadY: 4, chipSwatch: 11, chipGap: 5, chipMargin: 6, chipAlpha: 0.94, chipSwatchAlpha: 0.3,
    pieceClear: 4, pieceFade: 6,
  };
  /**
   * How each hatching runs across its square tile: the ends of its lines, in tile lengths. A slanted hatching
   * is laid three times so the tile joins at its corners.
   * @type {Object<string, number[][]>}
   */
  const HATCHES = {
    rising: [[-1, 1, 0, 0], [0, 1, 1, 0], [1, 1, 2, 0]],
    falling: [[-1, 0, 0, 1], [0, 0, 1, 1], [1, 0, 2, 1]],
    level: [[0, 0.5, 1, 0.5]],
    upright: [[0.5, 0, 0.5, 1]],
  };

  /** How a pool's colour fades from its middle to its rim: [share of the radius, opacity]. One colour throughout, so its rim does not grey. */
  const POOL_STOPS = [[0, POOL.coreAlpha], [POOL.coreAt, POOL.coreAlpha], [POOL.midAt, POOL.midAlpha], [1, 0]];
  /**
   * Pools of warm light, each only where its own cell is seen, breathing unless the viewer asked for
   * stillness. The fog is then cut out of them, so no light lies on ground the viewer cannot see.
   */
  const paintLight = (context, frame) => {
    toBoardSpace(context, frame);
    const seconds = frame.time * SECONDS;
    (frame.glows || []).forEach((glow, index) => {
      const glowCell = Kit.boardGeometry.cellAt(glow, tilingOfFrame(frame));
      if (!Kit.boardPicture.isSeen(frame.board, frame.light, glowCell.x, glowCell.y)) return;
      // Two slow waves of different rates, multiplied, never repeat in step: a flame, not a pulse.
      const breath = glow.flicker && !frame.isStill ? Math.sin(seconds * POOL.flickerRate * FULL_TURN + index * POOL.apart) * Math.sin(seconds * POOL.driftRate + index) : 0;
      const radius = glow.radius * (1 + POOL.flickerShare * breath);
      const colour = colourOf(frame, glow.colour, '--board-glow');
      const pool = context.createRadialGradient(glow.x, glow.y, 0, glow.x, glow.y, radius);
      POOL_STOPS.forEach(([at, alpha]) => pool.addColorStop(at, withAlpha(colour, alpha)));
      context.globalAlpha = POOL.alpha * (1 + POOL.flickerShare * breath);
      context.fillStyle = pool;
      context.fillRect(glow.x - radius, glow.y - radius, 2 * radius, 2 * radius);
    });
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'destination-out';
    drawShade(context, frame, 'fog');
  };

  /** The hatching tiles made for each palette: a tile is drawn once for a hatching, a colour and a pixel density. */
  const hatchesByPalette = new WeakMap();
  /**
   * A hatching as a pattern to fill with, or null for 'none' and for a hatching with no row.
   * @param {CanvasRenderingContext2D} context
   * @param {Object} frame
   * @param {Object} look       a RegionLook: its `hatch` (a row of HATCHES), and its own `hatchGap` and `hatchOpacity` when it sets them
   * @param {string} colour     a colour a canvas takes
   * @param {number} devicePixel  the size of one device pixel in the space the context is set to: the lines keep
   *                              their weight and their gap whatever that space is
   * @param {number} [order=0]  the region's place in the list: each later one's hatching is moved a little
   * @param {number} [shared=1] how many hatched regions lie on the cells to be filled: one line in that many is kept
   * @returns {CanvasPattern|null}
   */
  const hatchOf = (context, frame, look, colour, devicePixel, order = 0, shared = 1) => {
    const hatch = look.hatch;
    if (!Kit.boardGeometry.isRow(HATCHES, hatch)) return null;
    const made = hatchesByPalette.get(frame.palette) || {};
    hatchesByPalette.set(frame.palette, made);
    const gap = Kit.math.clamp(Number.isFinite(look.hatchGap) ? look.hatchGap : REGION.hatchGap, REGION.hatchGaps[0], REGION.hatchGaps[1]);
    const alpha = Kit.math.clamp(Number.isFinite(look.hatchOpacity) ? look.hatchOpacity : REGION.hatchAlpha, 0, 1);
    const key = [hatch, colour, frame.pixelRatio, gap, alpha, shared].join(' ');
    if (!made[key]) {
      // A slanted line crosses its tile cornerwise: the tile is larger by the square root of two, so slanted
      // lines lie as far apart as level ones.
      const lone = Math.max(2, Math.round(gap * frame.pixelRatio * (HATCHES[hatch].length > 1 ? Math.SQRT2 : 1)));
      // A tile that many times larger holds one line where the lone tile's would hold that many: the lines kept
      // are lines of the lone hatching, so a line does not jump where another region begins.
      const side = lone * shared;
      const tile = document.createElement('canvas');
      tile.width = side;
      tile.height = side;
      const tileContext = tile.getContext('2d');
      tileContext.strokeStyle = colour;
      tileContext.globalAlpha = alpha;
      tileContext.lineWidth = REGION.hatchWidth * frame.pixelRatio;
      tileContext.beginPath();
      HATCHES[hatch].forEach(([x0, y0, x1, y1]) => {
        tileContext.moveTo(x0 * side, y0 * side);
        tileContext.lineTo(x1 * side, y1 * side);
      });
      tileContext.stroke();
      made[key] = { pattern: context.createPattern(tile, 'repeat'), lone };
    }
    // The tile is pinned to the origin of the space it is laid in (the board's corner, for a region), so the
    // hatching does not swim when the view is panned. A shift along both axes moves every kind of hatching.
    const shift = (order % Math.round(1 / REGION.hatchShift)) * REGION.hatchShift * made[key].lone;
    made[key].pattern.setTransform(new DOMMatrix().scale(devicePixel).translate(shift, shift * HALF));
    return made[key].pattern;
  };

  /** Lay closed loops of corners as one path. */
  const traceLoops = (context, loops) => {
    context.beginPath();
    loops.forEach((loop) => {
      loop.forEach((corner, index) => (index ? context.lineTo(corner.x, corner.y) : context.moveTo(corner.x, corner.y)));
      context.closePath();
    });
  };

  /**
   * One region's fill, in board space: a faint tint in its look's `fill` and its hatching in its look's
   * `stroke`. Its outline is paintRegionOutline's, drawn after every region's fill (and after the clear rings
   * round the pieces), just inside its own edge (deeper for each later region) over a dark line so it reads on
   * lit stone and on the void alike. The tint and the hatching are laid part by part (see
   * Kit.boardPicture.regionRows): where other regions lie on its cells the tint is that much fainter and the
   * hatching keeps one line in that many, so what covers the ground does not grow with the number of regions.
   * Both colours are read as every colour the board is handed: a key
   * of the page's palette, a board token by name, or any CSS colour.
   * @param {CanvasRenderingContext2D} context
   * @param {Object} frame
   * @param {Object} row     a RegionRow of Kit.boardPicture.regionRows
   * @param {number} pixel   one CSS pixel, in cells
   */
  const paintRegionFill = (context, frame, row, pixel) => {
    const fill = colourOf(frame, row.look.fill, '--board-region-1'), stroke = colourOf(frame, row.look.stroke, '--board-region-1');
    context.fillStyle = fill;
    row.tintParts.forEach((part) => {
      traceLoops(context, part.loops);
      context.globalAlpha = Kit.math.clamp(row.look.fillOpacity || 0, 0, 1) / part.shared;
      context.fill();
    });
    context.globalAlpha = 1;
    // The hatching is the outline's colour, not the tint's: a look that names two colours is told by its lines.
    row.hatchParts.forEach((part) => {
      const hatch = hatchOf(context, frame, row.look, stroke, pixel / frame.pixelRatio, row.order, part.shared);
      if (!hatch) return;
      traceLoops(context, part.loops);
      context.fillStyle = hatch;
      context.fill();
    });
  };

  /** One region's outline, in board space: just inside its own edge (deeper for each later region), over a dark line. See paintRegionFill. */
  const paintRegionOutline = (context, frame, row, pixel) => {
    const stroke = colourOf(frame, row.look.stroke, '--board-region-1');
    const depth = Math.min(REGION.mostDepth, ((REGION.lineWidth + REGION.casing) * HALF + (row.order % REGION.depths) * REGION.depthStep) * pixel);
    traceLoops(context, row.loops.map((loop) => Kit.boardGeometry.inset(loop, depth)));
    const dashes = Kit.boardGeometry.isRow(REGION.dashes, row.look.line) ? REGION.dashes[row.look.line] : REGION.dashes.solid;
    context.setLineDash(dashes.map((length) => length * pixel));
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = frame.palette['--board-label'];
    context.globalAlpha = REGION.casingAlpha;
    context.lineWidth = (REGION.lineWidth + REGION.casing) * pixel;
    context.stroke();
    context.globalAlpha = 1;
    context.strokeStyle = stroke;
    context.lineWidth = REGION.lineWidth * pixel;
    context.stroke();
    context.setLineDash([]);
  };

  /**
   * Where the label chips of the regions go, in CSS pixels of the board's box: each rides its region's edge where
   * it covers no piece, no name and no other chip (Kit.boardGeometry.chipPlaces), inside the part of the board's
   * box no panel covers. A region with any of its cells in view has a chip; one wholly out of view has none.
   * @param {CanvasRenderingContext2D} context  any context of the board's: the words are measured in it
   * @param {Object} frame  as kit/ui/board.js builds it (its regions are rows of Kit.boardPicture.regionRows)
   * @returns {Array<{id: string, label: string, x: number, y: number, width: number, height: number, isClear: boolean, row: Object}>}
   *   the top left corner and size of each chip, in the order the regions were handed in
   * @complexity O(regions x edge places x (pieces + regions)) at worst
   */
  const regionChips = (context, frame) => {
    const labelled = (frame.regions || []).filter((row) => row.label);
    if (!labelled.length) return [];
    context.font = '700 ' + REGION.chipFont + 'px ' + frame.fontFamily;
    const height = REGION.chipFont + 2 * REGION.chipPadY;
    const open = Kit.boardCamera.opening(frame.viewport);
    const opening = { x0: open.x, y0: open.y, x1: open.x + open.width, y1: open.y + open.height };
    // A chip rides the part of its region's edge that is in view: an edge half off the screen still carries one,
    // and a region that holds the whole view carries one at the side its edge lies beyond.
    const from = Kit.boardCamera.toBoard(frame.camera, frame.viewport, { x: opening.x0, y: opening.y0 }), to = Kit.boardCamera.toBoard(frame.camera, frame.viewport, { x: opening.x1, y: opening.y1 });
    const inView = { x0: from.x, y0: from.y, x1: to.x, y1: to.y };
    const chips = labelled.map((row) => ({
      id: row.id,
      anchors: Kit.boardPicture.labelPlaces(row.loops, inView).map((anchor) => screenOf(frame, anchor)),
      width: 2 * REGION.chipPadX + REGION.chipSwatch + REGION.chipGap + context.measureText(row.label).width,
      height,
    }));
    const blocked = (frame.regionBlocks || []).map((box) => {
      const corner = screenOf(frame, { x: box.x0, y: box.y0 }), far = screenOf(frame, { x: box.x1, y: box.y1 });
      return { x0: corner.x, y0: corner.y, x1: far.x, y1: far.y };
    });
    return Kit.boardGeometry.chipPlaces(chips, { blocked, opening, margin: REGION.chipMargin }).map((place) => {
      const row = labelled.find((candidate) => candidate.id === place.id), chip = chips.find((candidate) => candidate.id === place.id);
      return { id: place.id, label: row.label, x: place.x, y: place.y, width: chip.width, height, isClear: place.isClear, row };
    });
  };

  /**
   * The regionLabels layer: the label chips of the regions, where regionChips puts them, in screen space. A chip
   * carries a swatch of its region's look beside its words, so the words are tied to the pattern as well as to
   * the colour. The layer lies above the pieces: a chip is placed clear of every piece and name it can be, and
   * where it cannot, its words are still read over the piece rather than lost under it.
   */
  const paintRegionChips = (context, frame) => {
    toScreenSpace(context, frame);
    regionChips(context, frame).forEach((place) => {
      const row = place.row, height = place.height;
      const stroke = colourOf(frame, row.look.stroke, '--board-region-1'), fill = colourOf(frame, row.look.fill, '--board-region-1');
      context.globalAlpha = REGION.chipAlpha;
      context.fillStyle = frame.palette['--board-label'];
      context.beginPath();
      context.roundRect(place.x, place.y, place.width, height, height * HALF);
      context.fill();
      context.globalAlpha = 1;
      context.strokeStyle = stroke;
      context.lineWidth = 1;
      context.stroke();
      const swatchX = place.x + REGION.chipPadX, swatchY = place.y + (height - REGION.chipSwatch) * HALF;
      context.beginPath();
      context.rect(swatchX, swatchY, REGION.chipSwatch, REGION.chipSwatch);
      context.globalAlpha = REGION.chipSwatchAlpha;
      context.fillStyle = fill;
      context.fill();
      context.globalAlpha = 1;
      const hatch = hatchOf(context, frame, row.look, stroke, 1 / frame.pixelRatio);
      if (hatch) {
        context.fillStyle = hatch;
        context.fill();
      }
      context.lineWidth = 1;
      context.stroke();
      context.fillStyle = frame.palette['--board-ink'];
      context.textBaseline = 'middle';
      context.textAlign = 'left';
      context.fillText(row.label, swatchX + REGION.chipSwatch + REGION.chipGap, place.y + height * HALF + 1);
    });
  };

  /**
   * The regions layer: every region handed in, in order. Nothing here reads the light map: a region is drawn on
   * every cell it names, seen by this viewer or not, over the fog and the dark. The page decides who is handed a
   * region. Their label chips are a layer of their own (regionLabels), above the pieces.
   */
  const paintRegions = (context, frame) => {
    const rows = frame.regions || [];
    if (!rows.length) return;
    toBoardSpace(context, frame);
    const pixel = 1 / frame.camera.zoom;
    rows.forEach((row) => paintRegionFill(context, frame, row, pixel));
    clearRoundPieces(context, frame, pixel);
    rows.forEach((row) => paintRegionOutline(context, frame, row, pixel));
  };

  /**
   * Take the regions' tint and hatching away round each piece's disc (REGION.pieceClear, then pieceFade), so a
   * piece stands on plain ground however many regions lie under it: three hatchings on a cell otherwise run to
   * the rim of every piece there and blur its edge. Only the fill: the outlines are drawn after, whole.
   * @param {CanvasRenderingContext2D} context  in board space
   * @param {Object} frame  frame.pieceDiscs: {x, y, radius} in cells
   * @param {number} pixel  one CSS pixel, in cells
   * @complexity O(pieces in view)
   */
  const clearRoundPieces = (context, frame, pixel) => {
    const range = frame.range;
    const inView = (disc) => !range || (disc.x + disc.radius >= range.x0 && disc.x - disc.radius <= range.x1 && disc.y + disc.radius >= range.y0 && disc.y - disc.radius <= range.y1);
    context.globalCompositeOperation = 'destination-out';
    (frame.pieceDiscs || []).filter(inView).forEach((disc) => {
      const clearTo = disc.radius + REGION.pieceClear * pixel, fadeTo = clearTo + REGION.pieceFade * pixel;
      const ring = context.createRadialGradient(disc.x, disc.y, clearTo, disc.x, disc.y, fadeTo);
      ring.addColorStop(0, 'rgba(0, 0, 0, 1)');
      ring.addColorStop(1, 'rgba(0, 0, 0, 0)');
      context.fillStyle = ring;
      context.beginPath();
      context.arc(disc.x, disc.y, fadeTo, 0, 2 * Math.PI);
      context.fill();
    });
    context.globalCompositeOperation = 'source-over';
  };

  /**
   * The one look of every label on the canvases (rule 7 of kit/BOARD.md): a dark pill, pale text and a 1 pixel edge in the hue of what it
   * labels. A path's words, a ruler's distance, a ping's owner, a cursor's name, a drag's cost and a region's chip are all this.
   */
  const plateOf = (frame, colour) => ({ fill: frame.palette['--board-label'], ink: frame.palette['--board-ink'], edge: colour });
  /** A plate of text centred on a pixel and kept inside the part of the board's box no panel covers: the label of a path, a ruler, a ping, a cursor, a drag. */
  const paintLabel = (context, frame, pixel, text, plate) => {
    context.font = '700 ' + EFFECT.labelFont + 'px ' + frame.fontFamily;
    const width = context.measureText(text).width + 2 * EFFECT.labelPadX, height = EFFECT.labelFont + 2 * EFFECT.labelPadY;
    // Never under a panel: the plate is pushed in to the part of the board's box the page left uncovered.
    const { x, y } = Kit.boardCamera.keptInOpening(frame.viewport, pixel, { width, height }, EFFECT.labelMargin);
    context.globalAlpha = EFFECT.labelAlpha;
    context.fillStyle = plate.fill;
    context.beginPath();
    context.roundRect(x, y, width, height, height * HALF);
    context.fill();
    context.globalAlpha = 1;
    context.strokeStyle = plate.edge;
    context.lineWidth = 1;
    context.stroke();
    context.fillStyle = plate.ink;
    context.textBaseline = 'middle';
    context.textAlign = 'left';
    context.fillText(text, x + EFFECT.labelPadX, y + height * HALF + 1);
  };

  /** A tick across a ruler's line, at each cell of its length: the ruler is counted off as a tape measure is. A tick is this many CSS pixels long, half on each side of the line. */
  const RULER_TICK_PIXELS = 10;

  /** The ticks of one run of a ruler, between interior cell counts, as one path: a short line across the run at each whole cell it measures, but not at its ends, where its dots are. */
  const traceRulerTicks = (context, frame, from, to) => {
    const cells = Kit.boardGeometry.rulerDistance([from, to], frame.scale, tilingOfFrame(frame)).cells;
    const start = screenOf(frame, from), end = screenOf(frame, to), length = Math.hypot(end.x - start.x, end.y - start.y);
    if (!(length > 0)) return;
    const across = { x: (-(end.y - start.y) / length) * RULER_TICK_PIXELS * HALF, y: ((end.x - start.x) / length) * RULER_TICK_PIXELS * HALF };
    for (let cell = 1; cell < cells; cell++) {
      const at = { x: start.x + ((end.x - start.x) * cell) / cells, y: start.y + ((end.y - start.y) * cell) / cells };
      context.moveTo(at.x - across.x, at.y - across.y);
      context.lineTo(at.x + across.x, at.y + across.y);
    }
  };

  /** One ruler: a solid line with a dark edge, a tick at each cell and a dot at each point, each run's distance, and the whole at the middle of its last run, all on the one label. */
  const paintRuler = (context, frame, ruler) => {
    if (ruler.points.length < 1) return;
    const colour = colourOf(frame, ruler.colour, '--board-accent');
    const pixels = ruler.points.map((point) => screenOf(frame, point));
    const trace = () => {
      context.beginPath();
      pixels.forEach((pixel, index) => (index ? context.lineTo(pixel.x, pixel.y) : context.moveTo(pixel.x, pixel.y)));
    };
    context.lineCap = 'round';
    context.lineJoin = 'round';
    trace();
    context.strokeStyle = frame.palette['--board-label'];
    context.lineWidth = EFFECT.rulerWidth + EFFECT.rulerEdge;
    context.stroke();
    trace();
    context.strokeStyle = colour;
    context.lineWidth = EFFECT.rulerWidth;
    context.stroke();
    context.beginPath();
    ruler.points.slice(1).forEach((point, index) => traceRulerTicks(context, frame, ruler.points[index], point));
    context.lineWidth = 2;
    context.stroke();
    context.fillStyle = colour;
    pixels.forEach((pixel) => dot(context, pixel.x, pixel.y, EFFECT.rulerDot));
    if (pixels.length < 2) return;
    const shape = Kit.boardPicture.rulerShape(ruler.points, frame.scale, tilingOfFrame(frame));
    shape.runs.forEach((run) => paintLabel(context, frame, screenOf(frame, run.at), run.label, plateOf(frame, colour)));
    const end = pixels[pixels.length - 1], before = pixels[pixels.length - 2];
    const middle = { x: (end.x + before.x) * HALF, y: (end.y + before.y) * HALF };
    // The distance rides the middle of the last run: clear of the hand at one end and of what is measured to at the other.
    // Someone else's ruler says whose it is on the same plate, so one ruler is one label.
    const distance = ruler.label || shape.label;
    paintLabel(context, frame, middle, ruler.name ? ruler.name + ' · ' + distance : distance, plateOf(frame, colour));
  };

  /** The page's words for a walk, once, on the one label above the ring where the path ends (rule 7): red-edged when the walk runs past what can be spent. Nothing when the page gives none: the kit has no words of its own. */
  const paintPathLabel = (context, frame) => {
    const path = frame.overlay && frame.overlay.path;
    if (!path || !path.label || !path.points.length) return;
    const end = screenOf(frame, path.points[path.points.length - 1]);
    const colour = path.pastFrom === null ? colourOf(frame, path.colour, '--board-accent') : frame.palette['--board-danger'];
    paintLabel(context, frame, { x: end.x, y: end.y - frame.camera.zoom * (PATH.ringCells + HALF * HALF) - EFFECT.labelGap * HALF }, path.label, plateOf(frame, colour));
  };

  /** Pings: rings that widen and fade about a dot, with whose it is. */
  const paintPings = (context, frame) => {
    Kit.boardPicture.pingRings(frame.pings || [], frame.time, frame.isStill).forEach((ping) => {
      const centre = screenOf(frame, ping), colour = colourOf(frame, ping.colour, '--board-accent');
      context.strokeStyle = colour;
      context.fillStyle = colour;
      context.lineWidth = EFFECT.pingWidth;
      ping.rings.forEach((ring) => {
        context.globalAlpha = ping.alpha * ring.alpha;
        context.beginPath();
        context.arc(centre.x, centre.y, ring.radius * frame.camera.zoom, 0, FULL_TURN);
        context.stroke();
      });
      context.globalAlpha = ping.alpha;
      dot(context, centre.x, centre.y, EFFECT.pingDot);
      if (ping.name) paintLabel(context, frame, { x: centre.x, y: centre.y - EFFECT.labelGap * 1.6 }, ping.name, plateOf(frame, colour));
      context.globalAlpha = 1;
    });
  };

  /** Passing effects on pieces: the words of each in its colour with a dark edge, and the ring a hit sends out. */
  const paintPieceEffects = (context, frame) => {
    (frame.pieceEffects || []).forEach((effect) => {
      const colour = colourOf(frame, effect.colour, '--board-accent');
      if (effect.ring) {
        const centre = screenOf(frame, effect.ring);
        context.globalAlpha = effect.ring.alpha;
        context.strokeStyle = colour;
        context.lineWidth = EFFECT.effectRing;
        context.beginPath();
        context.arc(centre.x, centre.y, effect.ring.radius * frame.camera.zoom, 0, FULL_TURN);
        context.stroke();
      }
      if (!effect.text) return;
      const foot = screenOf(frame, effect);
      context.globalAlpha = effect.alpha;
      // The words grow with the cells, within what stays readable on a small board and modest on a large one.
      const size = Kit.math.clamp(frame.camera.zoom * EFFECT.effectFont.share, EFFECT.effectFont.least, EFFECT.effectFont.most);
      context.font = '800 ' + size + 'px ' + frame.fontFamily;
      context.textAlign = 'center';
      context.textBaseline = 'alphabetic';
      context.lineJoin = 'round';
      context.lineWidth = size * EFFECT.effectEdge;
      context.strokeStyle = frame.palette['--board-label'];
      context.strokeText(effect.text, foot.x, foot.y);
      context.fillStyle = colour;
      context.fillText(effect.text, foot.x, foot.y);
    });
    context.globalAlpha = 1;
  };

  /** The outline of a cursor's arrowhead from its tip, in shares of its size. */
  const CURSOR_ARROW = [[0, 0], [0.36, 1], [0.58, 0.58], [1, 0.36]];
  /** Other people's cursors: an arrowhead in their colour with their name beside it. */
  const paintCursors = (context, frame) => {
    (frame.cursors || []).forEach((cursor) => {
      const tip = screenOf(frame, cursor), colour = colourOf(frame, cursor.colour, '--board-accent'), size = EFFECT.cursorSize;
      context.fillStyle = colour;
      context.strokeStyle = frame.palette['--board-label'];
      context.lineWidth = 1.5;
      context.lineJoin = 'round';
      context.beginPath();
      CURSOR_ARROW.forEach(([alongX, alongY], index) => (index ? context.lineTo(tip.x + size * alongX, tip.y + size * alongY) : context.moveTo(tip.x, tip.y)));
      context.closePath();
      context.fill();
      context.stroke();
      if (cursor.name) paintLabel(context, frame, { x: tip.x + size + EFFECT.labelGap, y: tip.y + size + EFFECT.labelGap * HALF }, cursor.name, plateOf(frame, colour));
    });
  };

  /** The effects layer, in CSS pixels: the keyboard cursor, rulers, pings, what just landed on a piece, other people's cursors, what a drag has used, the vignette (unless `frame.hasVignette` is false). */
  const paintEffects = (context, frame) => {
    toScreenSpace(context, frame);
    const zoom = frame.camera.zoom;
    const { width, height } = frame.viewport;
    // The vignette belongs to the screen, and is the board's own finish: a page that paints its own edge darkening (or whose art has one) turns it off.
    if (frame.hasVignette !== false) {
      const shade = context.createRadialGradient(width * HALF, height * HALF, Math.min(width, height) * EFFECT.vignetteFrom, width * HALF, height * HALF, Math.hypot(width, height) * HALF);
      shade.addColorStop(0, shadeOf(0));
      shade.addColorStop(1, shadeOf(EFFECT.vignetteAlpha));
      context.fillStyle = shade;
      context.fillRect(0, 0, width, height);
    }
    if (frame.cursorCell && !isSquareFrame(frame)) {
      // One line just inside the hexagon's rim: its six corners, brought in by the same inset in CSS pixels.
      const tiling = tilingOfFrame(frame), middle = tiling.centre(frame.cursorCell), shrink = 1 - HEX_LOOK.cursorInset / (zoom * HALF);
      context.strokeStyle = frame.palette['--board-ink'];
      context.lineWidth = HEX_LOOK.cursorWidth;
      context.lineJoin = 'round';
      context.beginPath();
      tiling.corners(frame.cursorCell).forEach((corner, index) => {
        const at = screenOf(frame, { x: middle.x + (corner.x - middle.x) * shrink, y: middle.y + (corner.y - middle.y) * shrink });
        if (index) context.lineTo(at.x, at.y);
        else context.moveTo(at.x, at.y);
      });
      context.closePath();
      context.stroke();
    } else if (frame.cursorCell) {
      const corner = screenOf(frame, frame.cursorCell), inset = EFFECT.cursorCellInset;
      context.strokeStyle = frame.palette['--board-ink'];
      context.lineWidth = EFFECT.cursorCellWidth;
      context.beginPath();
      context.roundRect(corner.x + inset, corner.y + inset, zoom - 2 * inset, zoom - 2 * inset, Math.min(EFFECT.cursorCellRadius, zoom * 0.18));
      context.stroke();
    }
    (frame.rulers || []).forEach((ruler) => paintRuler(context, frame, ruler));
    if (frame.preview.ruler) paintRuler(context, frame, { points: frame.preview.ruler.points });
    paintPings(context, frame);
    paintPathLabel(context, frame);
    paintPieceEffects(context, frame);
    paintCursors(context, frame);
    const drag = frame.preview.drag;
    if (drag) {
      // On hexagons the held piece's drawn middle follows the hand, and the label rides half a cell over its top.
      const top = frame.dragCentre ? screenOf(frame, { x: frame.dragCentre.x, y: frame.dragCentre.y - (frame.dragSize || 1) * HALF }) : screenOf(frame, { x: drag.x + (frame.dragSize || 1) * HALF, y: drag.y });
      paintLabel(context, frame, { x: top.x, y: top.y - EFFECT.labelGap * 1.4 }, drag.label, plateOf(frame, drag.isOutOfReach ? frame.palette['--board-danger'] : frame.palette['--board-accent']));
    }
  };

  /**
   * The painter of each layer a canvas holds, by layer name. `pieces` has none: the pieces are elements,
   * drawn by kit/ui/board.js between the layers before it and after it.
   * @type {Object<string, function(CanvasRenderingContext2D, Object): void>}
   */
  const PAINTERS = { ground: paintGround, art: paintArt, grid: paintGrid, walls: paintWalls, overlays: paintOverlays, fog: paintFog, veils: paintVeils, marks: paintMarks, light: paintLight, regions: paintRegions, regionLabels: paintRegionChips, effects: paintEffects };

  /**
   * Paint some of a board's layers on one canvas context, in order, with the page's own layers after the
   * layer each names.
   * @param {CanvasRenderingContext2D} context
   * @param {Object} frame              what to paint, as kit/ui/board.js builds it (camera, viewport, pixelRatio,
   *                                    range, board, light, looks, palette, overlay, marks, preview, time ...)
   * @param {string[]} layerNames       which of Kit.boardPicture.LAYERS this canvas holds, in order
   * @complexity O(cells in view + things drawn). Measured with the largest board (128 by 128, 441 pieces, 49
   *   lights) whole in view: 2.2 to 2.9 ms for the ground canvas, 0.7 ms for the light (DECISIONS.md, "The 2D board").
   */
  const paint = (context, frame, layerNames) => {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    layerNames.forEach((name) => {
      const painter = PAINTERS[name];
      if (painter) {
        context.save();
        painter(context, frame);
        context.restore();
      }
      (frame.extraLayers || []).filter((layer) => layer.over === name).forEach((layer) => {
        context.save();
        toBoardSpace(context, frame);
        layer.draw(context, { camera: frame.camera, pixelsPerCell: frame.camera.zoom, cells: frame.range, time: frame.time, reducedMotion: frame.isStill });
        context.restore();
      });
    });
  };

  /**
   * How a pan is painted: the pixels already on a canvas move with the board, and only the strips the move uncovered are painted.
   *   growCells   a strip is painted for the cells that touch it and this many more on every side, because a cell draws a little past
   *               its own edge (the shadow a raised cell throws, 0.3 of a cell; a prop that overhangs) and what is drawn in the strip
   *               must not depend on where the strip's cells end. Any more and, on a phone, a strip of a few pixels is most of the view
   */
  const PAN = { growCells: 0.5 };

  /**
   * The cells a whole view is painted for: the cells that touch it, and PAN.growCells more on every side. A cell just outside the view
   * lays its shadow and the rim of its props on the view's edge, so painting only the cells in view leaves the edge differently lit
   * from the same ground a pan has moved in from the middle of the screen.
   * @param {Object} camera
   * @param {Object} viewport
   * @param {Object} board
   * @returns {{x0: number, y0: number, x1: number, y1: number}} cells, clipped to the board
   * @complexity O(1)
   */
  const paintedRange = (camera, viewport, board) => Kit.boardCamera.cellsInRectangle(camera, viewport, board, { x: 0, y: 0, width: viewport.width, height: viewport.height }, PAN.growCells);

  /**
   * The parts of a canvas a shift leaves without pixels: a band along the edge the board moved away from, and one along the other axis
   * (the band along the first axis is not repeated in the corner). A shift of a whole canvas or more leaves all of it.
   * @param {number} width   canvas pixels
   * @param {number} height  canvas pixels
   * @param {{dx: number, dy: number}} shift  device pixels the board moved: right and down are positive
   * @returns {Array<{x: number, y: number, width: number, height: number}>} canvas pixels; none when there is no shift
   * @example exposedStrips(100, 80, { dx: 3, dy: 0 }) // [{ x: 0, y: 0, width: 3, height: 80 }]
   */
  const exposedStrips = (width, height, shift) => {
    const { dx, dy } = shift;
    if (Math.abs(dx) >= width || Math.abs(dy) >= height) return [{ x: 0, y: 0, width, height }];
    const rows = dy === 0 ? [] : [{ x: 0, y: dy > 0 ? 0 : height + dy, width, height: Math.abs(dy) }];
    const columns = dx === 0 ? [] : [{ x: dx > 0 ? 0 : width + dx, y: dy > 0 ? dy : 0, width: Math.abs(dx), height: height - Math.abs(dy) }];
    return [...rows, ...columns];
  };

  /**
   * Paint a pan: the canvas is copied onto itself shifted by whole device pixels, and each strip the shift uncovered is painted as
   * the layers paint it, clipped to the strip and over only the cells that touch it. What is on the canvas afterwards is what a
   * whole paint at `frame.camera` would have made, because the shift is exactly the move of the board from the camera the
   * canvas was painted at to `frame.camera` (the caller chooses `frame.camera` for that).
   * @param {CanvasRenderingContext2D} context  holds the picture of the layers before the pan
   * @param {Object} frame                      as for paint; its camera is the one the pan ends at
   * @param {string[]} layerNames               the layers the canvas holds, as for paint
   * @param {{dx: number, dy: number}} shift    whole device pixels the board moved
   * @returns {number} the device pixels painted anew
   * @complexity O(pixels copied) for the copy, then as paint over the strips: O(cells touching the strips + things drawn in them)
   */
  const paintPanned = (context, frame, layerNames, shift) => {
    const { width, height } = context.canvas;
    const strips = exposedStrips(width, height, shift);
    if (!strips.length) return 0;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    // 'copy', not the usual 'source-over': the canvas is moved, not drawn over itself (on a canvas with clear pixels the old picture would stay beside the new).
    context.globalCompositeOperation = 'copy';
    context.drawImage(context.canvas, shift.dx, shift.dy);
    context.restore();
    const pixel = 1 / frame.pixelRatio;
    const viewRange = paintedRange(frame.camera, frame.viewport, frame.board);
    strips.forEach((strip) => {
      context.save();
      context.beginPath();
      context.rect(strip.x, strip.y, strip.width, strip.height);
      context.clip();
      const rectangle = { x: strip.x * pixel, y: strip.y * pixel, width: strip.width * pixel, height: strip.height * pixel };
      paint(context, { ...frame, viewRange, range: Kit.boardCamera.cellsInRectangle(frame.camera, frame.viewport, frame.board, rectangle, PAN.growCells) }, layerNames);
      context.restore();
    });
    return strips.reduce((total, strip) => total + strip.width * strip.height, 0);
  };

  /**
   * Is the effects canvas (the one above the pieces) the same picture however the board is panned? It is when it holds only the
   * vignette, which belongs to the screen; any other thing it draws (a ruler, a ping, a cursor, a label, a region's chip, a page's own
   * layer) is placed by the camera and must be painted again.
   * @param {Object} frame  as kit/ui/board.js builds it
   * @param {string[]} layerNames  the layers that canvas holds
   * @returns {boolean}
   * @complexity O(things the canvas could draw)
   */
  const isFixedToScreen = (frame, layerNames) => {
    const preview = frame.preview || {};
    const placedByCamera = frame.cursorCell || (frame.rulers || []).length || preview.ruler || preview.drag || (frame.pings || []).length || (frame.pieceEffects || []).length
      || (frame.cursors || []).length || (frame.overlay && frame.overlay.path && frame.overlay.path.label) || (frame.regions || []).some((row) => row.label)
      || (frame.extraLayers || []).some((layer) => layerNames.includes(layer.over));
    return !placedByCamera;
  };

  Kit.boardDraw = { PAN, paintedRange, exposedStrips, paintPanned, isFixedToScreen, BOARD_TOKEN_DEFAULTS, TEXTURES, PROPS, GROUND, EDGE, OVERLAY, PATH, TARGET, AREA, VEIL, INK, EFFECT, POOL, SHADE_LOOK, REGION, HATCHES, PAINTERS, palette, paint, regionChips, channelsOf, cellNoise };
})();
