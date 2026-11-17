/**
 * Kit board draw: paints the picture of a board (kit/board-picture.js) on 2D canvas contexts, in colours read from theme tokens.
 *
 * Owns:  the board's tokens and their defaults (BOARD_TOKEN_DEFAULTS, dark by default), reading them off an
 *        element as colours a canvas takes (`palette`), and one painter for each named layer a canvas holds:
 *        ground, art, grid, walls, overlays, marks and light pools beneath the pieces; fog and effects (rulers,
 *        pings, cursors, the preview of the tool in hand, the keyboard cursor, the vignette) above them.
 * Does not own: what is in the picture (kit/board-picture.js decides, and leaves unseen cells out), the pieces
 *        (kit/ui/board.js draws them as elements, between the two canvases), the camera or input. A painter
 *        reads its frame and never changes it.
 *
 * How it stays cheap: only the cells in view are painted; below a zoom where a cell's texture could be seen it
 * is not drawn (Kit.boardPicture.DETAIL_BANDS); cells of one look are painted in one go; the fog is one small
 * image, a pixel a cell, scaled up with smoothing, which is also what makes its edge soft.
 *
 * @layer presentation
 * @needs core board-camera board-geometry board-picture
 */
(() => {
  /**
   * The tokens the board reads, with the value used when the page sets none: a torch-lit stone floor in the dark.
   * Colours are any CSS colour. A page restyles the board by setting them on the board or anything above it.
   * @type {Record<string, string>}
   */
  const BOARD_TOKEN_DEFAULTS = {
    '--board-void': '#06070c', // what lies behind the board and under ground never seen
    '--board-fog': '#04050a', // the darkness laid over ground that is dimmed
    '--board-floor': '#5c4f41', // plain ground
    '--board-wall': '#2b2521', // the top of solid cells
    '--board-rough': '#56513a', // ground that is slow to cross
    '--board-door': '#6e4c2c', // a shut door filling a cell
    '--board-water': '#1d4353',
    '--board-wood': '#5b432b',
    '--board-grass': '#39492c',
    '--board-grid': '#ffffff', // grid lines, drawn faint
    '--board-edge': '#bfae8e', // the lit top of a wall on a cell boundary
    '--board-edge-shade': '#100d0b', // its foot
    '--board-door-leaf': '#c08845', // a door on a cell boundary
    '--board-accent': 'var(--accent, #ffc145)', // reach, paths, the ruler, the chosen
    '--board-turn': '#ffd77a', // the halo of whoever's turn it is
    '--board-danger': 'var(--hot, #ff5d73)',
    '--board-good': '#7ddc8a',
    '--board-glow': '#ffae5e', // a pool of torchlight
    '--board-ink': 'var(--ink, #eef2ff)', // text of labels on the board
    '--board-label': '#0a0c14', // the plate behind that text
    '--board-piece': '#161925', // the face of a piece with no picture
    '--board-piece-ring': '#c9cfe6', // the ring of a piece with no colour of its own
  };

  /** A full turn, in radians. */
  const FULL_TURN = Math.PI * 2;
  const HALF = 0.5;
  /**
   * The look of the ground, in cells and shares of opacity. One table so the floor is tuned in one place.
   */
  const GROUND = {
    /** Cells are painted this much larger than a cell, in device pixels, so no hairline of the void shows between them. */
    overlapPixels: 0.6,
    /** How far a cell's tone strays from its look's colour, as opacity of white or black laid over it. */
    toneSwing: 0.07,
    /** Steps of tone: cells are laid over in this many goes, lightest to darkest. */
    toneSteps: 5,
    /** Joints between flagstones: width in cells, opacity. */
    jointWidth: 0.045, jointAlpha: 0.42,
    /** The lit lip along the top and left of each flag. */
    lipWidth: 0.03, lipAlpha: 0.07,
    /** The foot of a solid cell: the share of the cell its south face takes, and how dark that face is. */
    faceShare: 0.2, faceAlpha: 0.45,
    /** The shadow a solid cell lays on open ground to its south and east: reach in cells, opacity. */
    shadowReach: 0.26, shadowAlpha: 0.3,
  };
  /** Walls and doors on cell boundaries, in cells. */
  const EDGE = { footWidth: 0.2, topWidth: 0.1, doorLength: 0.72, doorWidth: 0.15, postLength: 0.14, lowWidth: 0.07, openAlpha: 0.75 };
  /** Overlays, in cells and opacity. */
  const OVERLAY = { reachFill: 0.13, reachRim: 0.75, rimWidth: 0.05, pathWidth: 0.11, pathDot: 0.09, targetCorner: 0.26, targetWidth: 0.07, templateFill: 0.2, auraFill: 0.09, auraRim: 0.5, brushFill: 0.28 };
  /** Marks: default width in cells, text height in cells, dash of a private mark in cells. */
  const INK = { width: 0.08, textHeight: 0.42, dash: [0.18, 0.14], boxFill: 0.07 };
  /** Rulers, pings, cursors and labels. Lengths in CSS pixels unless they say cells. */
  const EFFECT = {
    rulerWidth: 3, rulerDash: [9, 6], rulerDot: 5, labelFont: 13, labelPadX: 8, labelPadY: 5, labelRadius: 7, labelGap: 14, labelAlpha: 0.9,
    pingWidth: 3, pingDot: 5, cursorSize: 13, cursorCellWidth: 3, vignetteFrom: 0.55, vignetteAlpha: 0.5,
    /** A pool of light breathes by this share of its radius, this many times a second. */
    flickerShare: 0.05, flickerRate: 2.3, glowAlpha: 0.55,
  };

  /**
   * The board's tokens as colours a canvas takes, read off an element. A token may be written with var() or
   * any CSS colour; each is resolved through the browser, so the canvas is never handed text it cannot read.
   * @param {Element} element  the board, or anything inside the page's tokens
   * @returns {Object<string, string>} token name -> a colour such as 'rgb(75, 66, 56)'
   * @complexity O(tokens): one style read each. Call it when the theme may have changed, not per frame.
   */
  const palette = (element) => {
    const probe = document.createElement('span');
    probe.style.display = 'none';
    element.appendChild(probe);
    const colours = Object.fromEntries(
      Object.keys(BOARD_TOKEN_DEFAULTS).map((token) => {
        probe.style.color = 'var(' + token + ', ' + BOARD_TOKEN_DEFAULTS[token] + ')';
        return [token, getComputedStyle(probe).color];
      })
    );
    probe.remove();
    return colours;
  };

  /** A colour for a canvas: a token of the palette by name, else the text as it stands (any CSS colour). */
  const colourOf = (frame, nameOrColour, fallbackToken) => {
    if (!nameOrColour) return frame.palette[fallbackToken];
    return frame.palette[nameOrColour] || nameOrColour;
  };

  /**
   * A number from 0 to 1 that is always the same for the same cell and salt: the grain of the ground, with no
   * random source to seed and nothing to store.
   */
  const cellNoise = (x, y, salt = 0) => {
    const mixed = Math.imul(x + 7919 * salt, 374761393) ^ Math.imul(y, 668265263);
    const stirred = Math.imul(mixed ^ (mixed >>> 13), 1274126177);
    return ((stirred ^ (stirred >>> 16)) >>> 0) / 4294967295;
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

  /** Fill every cell of a list (x0, y0, x1, y1...) in the current fill style. Hot path: an index loop. */
  const fillCells = (context, cells, grow) => {
    for (let index = 0; index < cells.length; index += 2) context.fillRect(cells[index], cells[index + 1], 1 + grow, 1 + grow);
  };

  /** The textures of the ground, by detail id. Each paints over cells already filled with their look's colour. */
  const DETAILS = {
    none: () => {},
    /** Flagstones: a dark joint round each cell, a lit lip on two sides, and every few flags split in two. */
    flags: (context, cells) => {
      context.lineWidth = GROUND.jointWidth;
      context.strokeStyle = 'rgba(0, 0, 0, ' + GROUND.jointAlpha + ')';
      context.beginPath();
      for (let index = 0; index < cells.length; index += 2) {
        const x = cells[index], y = cells[index + 1];
        context.rect(x, y, 1, 1);
        const split = cellNoise(x, y, 3);
        if (split < 0.18) (context.moveTo(x + HALF, y), context.lineTo(x + HALF, y + 1));
        else if (split < 0.34) (context.moveTo(x, y + HALF), context.lineTo(x + 1, y + HALF));
      }
      context.stroke();
      context.lineWidth = GROUND.lipWidth;
      context.strokeStyle = 'rgba(255, 255, 255, ' + GROUND.lipAlpha + ')';
      context.beginPath();
      for (let index = 0; index < cells.length; index += 2) {
        const x = cells[index] + GROUND.jointWidth, y = cells[index + 1] + GROUND.jointWidth;
        context.moveTo(x, y + 1 - 2 * GROUND.jointWidth);
        context.lineTo(x, y);
        context.lineTo(x + 1 - 2 * GROUND.jointWidth, y);
      }
      context.stroke();
    },
    /** Cobbles: four rounded stones a cell, each a little off its place and its size. */
    cobbles: (context, cells) => {
      context.fillStyle = 'rgba(255, 255, 255, 0.07)';
      context.strokeStyle = 'rgba(0, 0, 0, 0.4)';
      context.lineWidth = 0.035;
      context.beginPath();
      for (let index = 0; index < cells.length; index += 2) {
        for (let stone = 0; stone < 4; stone++) {
          const x = cells[index] + (stone % 2) * HALF, y = cells[index + 1] + Math.floor(stone / 2) * HALF;
          const inset = 0.03 + 0.04 * cellNoise(cells[index], cells[index + 1], 10 + stone);
          context.roundRect(x + inset, y + inset, HALF - 2 * inset, HALF - 2 * inset, 0.12);
        }
      }
      context.fill();
      context.stroke();
    },
    /** Planks: three boards a cell, their ends staggered. */
    planks: (context, cells) => {
      context.strokeStyle = 'rgba(0, 0, 0, 0.38)';
      context.lineWidth = 0.035;
      context.beginPath();
      for (let index = 0; index < cells.length; index += 2) {
        const x = cells[index], y = cells[index + 1];
        for (let board = 0; board <= 3; board++) (context.moveTo(x, y + board / 3), context.lineTo(x + 1, y + board / 3));
        for (let board = 0; board < 3; board++) {
          const end = x + 0.15 + 0.7 * cellNoise(x, y, 20 + board);
          (context.moveTo(end, y + board / 3), context.lineTo(end, y + (board + 1) / 3));
        }
      }
      context.stroke();
    },
    /** Rough ground: a scatter of stones and tufts. */
    rough: (context, cells) => {
      context.fillStyle = 'rgba(0, 0, 0, 0.3)';
      context.beginPath();
      for (let index = 0; index < cells.length; index += 2) {
        for (let stone = 0; stone < 5; stone++) {
          const x = cells[index] + 0.12 + 0.76 * cellNoise(cells[index], cells[index + 1], 30 + stone), y = cells[index + 1] + 0.12 + 0.76 * cellNoise(cells[index], cells[index + 1], 40 + stone);
          const radius = 0.04 + 0.06 * cellNoise(cells[index], cells[index + 1], 50 + stone);
          (context.moveTo(x + radius, y), context.arc(x, y, radius, 0, FULL_TURN));
        }
      }
      context.fill();
      context.fillStyle = 'rgba(255, 255, 255, 0.08)';
      context.beginPath();
      for (let index = 0; index < cells.length; index += 2) {
        const x = cells[index] + 0.2 + 0.6 * cellNoise(cells[index], cells[index + 1], 60), y = cells[index + 1] + 0.2 + 0.6 * cellNoise(cells[index], cells[index + 1], 61);
        (context.moveTo(x + 0.07, y), context.arc(x, y, 0.07, 0, FULL_TURN));
      }
      context.fill();
    },
    /** Water: two short ripples a cell. */
    water: (context, cells) => {
      context.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      context.lineWidth = 0.035;
      context.lineCap = 'round';
      context.beginPath();
      for (let index = 0; index < cells.length; index += 2) {
        for (let ripple = 0; ripple < 2; ripple++) {
          const x = cells[index] + 0.1 + 0.45 * cellNoise(cells[index], cells[index + 1], 70 + ripple), y = cells[index + 1] + 0.25 + HALF * ripple + 0.1 * cellNoise(cells[index], cells[index + 1], 72 + ripple);
          (context.moveTo(x, y), context.quadraticCurveTo(x + 0.17, y - 0.08, x + 0.34, y));
        }
      }
      context.stroke();
    },
  };

  /** Things that stand on a cell, by prop id. Each paints one cell at (x, y). */
  const PROPS = {
    pillar: (context, frame, x, y) => {
      context.fillStyle = 'rgba(0, 0, 0, 0.4)';
      (context.beginPath(), context.arc(x + 0.56, y + 0.58, 0.36, 0, FULL_TURN), context.fill());
      context.fillStyle = frame.palette['--board-wall'];
      (context.beginPath(), context.arc(x + HALF, y + HALF, 0.36, 0, FULL_TURN), context.fill());
      context.fillStyle = frame.palette['--board-edge'];
      context.globalAlpha = 0.55;
      (context.beginPath(), context.arc(x + HALF, y + HALF, 0.27, 0, FULL_TURN), context.fill());
      context.globalAlpha = 1;
    },
    crate: (context, frame, x, y) => {
      context.fillStyle = 'rgba(0, 0, 0, 0.4)';
      context.fillRect(x + 0.2, y + 0.22, 0.7, 0.7);
      context.fillStyle = frame.palette['--board-wood'];
      context.fillRect(x + 0.14, y + 0.14, 0.72, 0.72);
      context.strokeStyle = 'rgba(0, 0, 0, 0.5)';
      context.lineWidth = 0.05;
      context.strokeRect(x + 0.14, y + 0.14, 0.72, 0.72);
      (context.beginPath(), context.moveTo(x + 0.14, y + 0.14), context.lineTo(x + 0.86, y + 0.86), context.moveTo(x + 0.86, y + 0.14), context.lineTo(x + 0.14, y + 0.86), context.stroke());
    },
    brazier: (context, frame, x, y) => {
      context.fillStyle = 'rgba(0, 0, 0, 0.55)';
      (context.beginPath(), context.arc(x + HALF, y + HALF, 0.34, 0, FULL_TURN), context.fill());
      context.fillStyle = frame.palette['--board-glow'];
      (context.beginPath(), context.arc(x + HALF, y + HALF, 0.2, 0, FULL_TURN), context.fill());
      context.fillStyle = 'rgba(255, 255, 255, 0.7)';
      (context.beginPath(), context.arc(x + HALF, y + HALF, 0.09, 0, FULL_TURN), context.fill());
    },
    threshold: (context, frame, x, y) => {
      context.fillStyle = frame.palette['--board-door-leaf'];
      context.globalAlpha = EDGE.openAlpha;
      context.fillRect(x + 0.04, y + 0.04, 0.14, 0.92);
      context.globalAlpha = 1;
    },
  };

  /** Lay the tone of each cell over a run: lighter and darker in a few goes, so the floor is not one flat sheet. */
  const paintTones = (context, cells, grow) => {
    const steps = Array.from({ length: GROUND.toneSteps }, () => []);
    for (let index = 0; index < cells.length; index += 2) steps[Math.min(GROUND.toneSteps - 1, Math.floor(cellNoise(cells[index], cells[index + 1]) * GROUND.toneSteps))].push(cells[index], cells[index + 1]);
    steps.forEach((stepCells, step) => {
      // From -1 (darkest) to 1 (lightest) across the steps; the middle step lays nothing.
      const lean = (2 * step) / (GROUND.toneSteps - 1) - 1;
      if (lean === 0 || !stepCells.length) return;
      context.fillStyle = (lean > 0 ? 'rgba(255, 255, 255, ' : 'rgba(0, 0, 0, ') + Math.abs(lean) * GROUND.toneSwing + ')';
      fillCells(context, stepCells, grow);
    });
  };

  /** The foot of every solid cell and the shadow it lays on open ground to its south and east. */
  const paintRaised = (context, frame, cells) => {
    const isOpenGround = (x, y) => {
      if (!Kit.boardPicture.isSeen(frame.board, frame.light, x, y)) return false;
      return !Kit.boardPicture.lookOf(frame.board.get(x, y), frame.looks).look.raised;
    };
    context.fillStyle = 'rgba(0, 0, 0, ' + GROUND.faceAlpha + ')';
    for (let index = 0; index < cells.length; index += 2) if (isOpenGround(cells[index], cells[index + 1] + 1)) context.fillRect(cells[index], cells[index + 1] + 1 - GROUND.faceShare, 1, GROUND.faceShare);
    context.fillStyle = 'rgba(0, 0, 0, ' + GROUND.shadowAlpha + ')';
    for (let index = 0; index < cells.length; index += 2) {
      const x = cells[index], y = cells[index + 1];
      if (isOpenGround(x, y + 1)) context.fillRect(x, y + 1, 1, GROUND.shadowReach);
      if (isOpenGround(x + 1, y)) context.fillRect(x + 1, y, GROUND.shadowReach * HALF, 1);
    }
    context.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    context.lineWidth = GROUND.lipWidth;
    context.beginPath();
    for (let index = 0; index < cells.length; index += 2) context.rect(cells[index] + 0.06, cells[index + 1] + 0.06, 0.88, 0.88 - GROUND.faceShare * HALF);
    context.stroke();
  };

  /**
   * The ground: every seen cell in view in its look's colour, with tone, texture, solid cells' feet and shadows,
   * and props, as the zoom allows. The void is painted first, so an unseen cell is simply not painted over.
   */
  const paintGround = (context, frame) => {
    toScreenSpace(context, frame);
    context.fillStyle = frame.palette['--board-void'];
    context.fillRect(0, 0, frame.viewport.width, frame.viewport.height);
    toBoardSpace(context, frame);
    const grow = GROUND.overlapPixels / (frame.camera.zoom * frame.pixelRatio);
    const detail = Kit.boardPicture.detailFor(frame.camera.zoom);
    Kit.boardPicture.ground(frame.board, frame.light, frame.range, frame.looks).forEach((run) => {
      context.fillStyle = colourOf(frame, run.look.fill, '--board-floor');
      fillCells(context, run.cells, grow);
      if (detail === 'flat') return;
      paintTones(context, run.cells, grow);
      if (detail === 'full') (DETAILS[run.look.detail] || DETAILS.none)(context, run.cells);
      if (run.look.raised) paintRaised(context, frame, run.cells);
      const prop = PROPS[run.look.prop];
      if (prop) for (let index = 0; index < run.cells.length; index += 2) prop(context, frame, run.cells[index], run.cells[index + 1]);
    });
  };

  /**
   * Map pictures, each over the cells it was placed on. A picture is then painted out again over every unseen
   * cell it covers, so no pixel of it shows where the viewer has not been.
   */
  const paintArt = (context, frame) => {
    toBoardSpace(context, frame);
    (frame.art || []).forEach((layer) => {
      if (!layer.image) return;
      context.globalAlpha = layer.opacity === undefined ? 1 : layer.opacity;
      context.drawImage(layer.image, layer.x, layer.y, layer.w, layer.h);
      context.globalAlpha = 1;
      context.fillStyle = frame.palette['--board-void'];
      const x0 = Math.max(frame.range.x0, Math.floor(layer.x)), x1 = Math.min(frame.range.x1, Math.ceil(layer.x + layer.w));
      const y0 = Math.max(frame.range.y0, Math.floor(layer.y)), y1 = Math.min(frame.range.y1, Math.ceil(layer.y + layer.h));
      const grow = GROUND.overlapPixels / (frame.camera.zoom * frame.pixelRatio);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (!Kit.boardPicture.isSeen(frame.board, frame.light, x, y)) context.fillRect(x, y, 1 + grow, 1 + grow);
    });
  };

  /** How the grid fades as cells shrink: full strength from this many pixels a cell, gone at the lower bound. */
  const GRID_FADE = { from: 8, to: 26, alpha: 0.1 };
  /** The grid: one line along each boundary in view, fainter as the cells get small. */
  const paintGrid = (context, frame) => {
    const strength = Kit.math.clamp((frame.camera.zoom - GRID_FADE.from) / (GRID_FADE.to - GRID_FADE.from));
    if (!frame.showGrid || strength <= 0) return;
    toBoardSpace(context, frame);
    const { x0, y0, x1, y1 } = frame.range;
    context.strokeStyle = frame.palette['--board-grid'];
    context.globalAlpha = GRID_FADE.alpha * strength;
    context.lineWidth = 1 / frame.camera.zoom;
    context.beginPath();
    for (let x = x0; x <= x1; x++) (context.moveTo(x, y0), context.lineTo(x, y1));
    for (let y = y0; y <= y1; y++) (context.moveTo(x0, y), context.lineTo(x1, y));
    context.stroke();
    context.globalAlpha = 1;
  };

  /** Stroke a list of segments as one path. */
  const strokeSegments = (context, segments) => {
    context.beginPath();
    segments.forEach((segment) => (context.moveTo(segment.x0, segment.y0), context.lineTo(segment.x1, segment.y1)));
    context.stroke();
  };
  /** The part of a segment between two shares of its length. */
  const partOf = (segment, from, to) => ({
    x0: segment.x0 + (segment.x1 - segment.x0) * from, y0: segment.y0 + (segment.y1 - segment.y0) * from,
    x1: segment.x0 + (segment.x1 - segment.x0) * to, y1: segment.y0 + (segment.y1 - segment.y0) * to,
  });
  /** A door standing open: its leaf swung a quarter turn about the post at its start. */
  const swungOpen = (segment) => {
    const hinge = partOf(segment, EDGE.postLength, EDGE.postLength);
    const alongX = segment.x1 - segment.x0, alongY = segment.y1 - segment.y0;
    return { x0: hinge.x0, y0: hinge.y0, x1: hinge.x0 - alongY * EDGE.doorLength, y1: hinge.y0 + alongX * EDGE.doorLength };
  };

  /** Walls and doors on cell boundaries: a dark foot under a lit top, doors as a leaf between two posts. */
  const paintWalls = (context, frame) => {
    const segments = Kit.boardPicture.walls(frame.board, frame.light, frame.range);
    if (!segments.length) return;
    toBoardSpace(context, frame);
    const ofKind = (kind) => segments.filter((segment) => segment.kind === kind);
    const doors = [...ofKind('door'), ...ofKind('door-open')];
    const posts = doors.flatMap((segment) => [partOf(segment, 0, EDGE.postLength), partOf(segment, 1 - EDGE.postLength, 1)]);
    const solid = [...ofKind('wall'), ...posts];
    context.lineCap = 'round';
    context.strokeStyle = frame.palette['--board-edge-shade'];
    context.lineWidth = EDGE.footWidth;
    strokeSegments(context, solid);
    context.strokeStyle = frame.palette['--board-edge'];
    context.lineWidth = EDGE.topWidth;
    strokeSegments(context, solid);
    context.lineCap = 'butt';
    const leaves = [...ofKind('door').map((segment) => partOf(segment, (1 - EDGE.doorLength) * HALF, (1 + EDGE.doorLength) * HALF)), ...ofKind('door-open').map(swungOpen)];
    context.strokeStyle = frame.palette['--board-edge-shade'];
    context.lineWidth = EDGE.doorWidth + 0.06;
    strokeSegments(context, leaves);
    context.strokeStyle = frame.palette['--board-door-leaf'];
    context.lineWidth = EDGE.doorWidth;
    strokeSegments(context, leaves);
    context.lineWidth = EDGE.lowWidth;
    context.strokeStyle = frame.palette['--board-edge'];
    context.globalAlpha = 0.6;
    strokeSegments(context, ofKind('low'));
    context.setLineDash([0.12, 0.1]);
    strokeSegments(context, ofKind('veil'));
    context.setLineDash([]);
    context.globalAlpha = 1;
  };

  /** Fill a list of cells ({x, y}) and stroke their rim, in one colour. */
  const paintCells = (context, cells, rim, colour, fillAlpha, rimAlpha) => {
    context.fillStyle = colour;
    context.globalAlpha = fillAlpha;
    cells.forEach((cell) => context.fillRect(cell.x, cell.y, 1, 1));
    context.strokeStyle = colour;
    context.globalAlpha = rimAlpha;
    context.lineWidth = OVERLAY.rimWidth;
    context.lineCap = 'round';
    strokeSegments(context, rim);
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
      const corner = (along, side) => [template.origin.x + alongX * along - alongY * side, template.origin.y + alongY * along + alongX * side];
      context.moveTo(...corner(0, -aside));
      [corner(template.length, -aside), corner(template.length, aside), corner(0, aside)].forEach((point) => context.lineTo(point[0], point[1]));
      context.closePath();
    },
  };

  /** One area template: its cells, their rim, and the shape itself as a fine dashed line. */
  const paintTemplate = (context, frame, template) => {
    const colour = colourOf(frame, template.colour, '--board-danger');
    paintCells(context, template.cells, template.rim, colour, OVERLAY.templateFill, OVERLAY.reachRim);
    const outline = TEMPLATE_OUTLINES[template.shape];
    if (!outline) return;
    context.strokeStyle = colour;
    context.lineWidth = 1.5 / frame.camera.zoom;
    context.setLineDash([0.14, 0.1]);
    context.beginPath();
    outline(context, template);
    context.stroke();
    context.setLineDash([]);
  };

  /** A path through points: a line with a dot at each cell it crosses and a larger one where it ends. */
  const paintPath = (context, points, colour) => {
    if (points.length < 2) return;
    context.strokeStyle = colour;
    context.fillStyle = colour;
    context.lineWidth = OVERLAY.pathWidth;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.beginPath();
    points.forEach((point, index) => (index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)));
    context.stroke();
    context.beginPath();
    points.forEach((point, index) => {
      const radius = index === points.length - 1 ? OVERLAY.pathDot * 2 : OVERLAY.pathDot;
      (context.moveTo(point.x + radius, point.y), context.arc(point.x, point.y, radius, 0, FULL_TURN));
    });
    context.fill();
  };

  /** The overlay layer: auras, reach, the path preview, targets, templates, and what the hand is aiming. */
  const paintOverlays = (context, frame) => {
    toBoardSpace(context, frame);
    const accent = frame.palette['--board-accent'];
    (frame.auras || []).forEach((aura) => {
      const colour = colourOf(frame, aura.colour, '--board-accent');
      context.fillStyle = colour;
      context.strokeStyle = colour;
      context.lineWidth = 1.5 / frame.camera.zoom;
      (context.beginPath(), context.arc(aura.x, aura.y, aura.radius, 0, FULL_TURN));
      (context.globalAlpha = OVERLAY.auraFill), context.fill();
      (context.globalAlpha = OVERLAY.auraRim), context.stroke();
      context.globalAlpha = 1;
    });
    const shapes = frame.overlay;
    if (shapes.reach) paintCells(context, shapes.reach.cells, shapes.reach.rim, accent, OVERLAY.reachFill, OVERLAY.reachRim);
    shapes.templates.forEach((template) => paintTemplate(context, frame, template));
    shapes.targets.forEach((target) => {
      const colour = colourOf(frame, target.colour, '--board-danger'), corner = OVERLAY.targetCorner, inset = 0.06;
      context.fillStyle = colour;
      (context.globalAlpha = OVERLAY.reachFill), context.fillRect(target.x, target.y, 1, 1);
      context.globalAlpha = 1;
      context.strokeStyle = colour;
      context.lineWidth = OVERLAY.targetWidth;
      context.lineCap = 'round';
      context.beginPath();
      [[0, 0, 1, 1], [1, 0, -1, 1], [0, 1, 1, -1], [1, 1, -1, -1]].forEach(([cornerX, cornerY, signX, signY]) => {
        const x = target.x + cornerX + signX * inset, y = target.y + cornerY + signY * inset;
        (context.moveTo(x + signX * corner, y), context.lineTo(x, y), context.lineTo(x, y + signY * corner));
      });
      context.stroke();
    });
    if (shapes.path) paintPath(context, shapes.path.points, colourOf(frame, shapes.path.colour, '--board-accent'));
    const preview = frame.preview;
    if (preview.template) paintTemplate(context, frame, preview.template);
    if (preview.fog) paintCells(context, preview.fog.cells, Kit.boardPicture.rimOf(preview.fog.cells), preview.fog.reveal ? frame.palette['--board-good'] : frame.palette['--board-danger'], OVERLAY.brushFill, OVERLAY.reachRim);
    if (preview.drag) paintPath(context, preview.drag.path.map(Kit.boardGeometry.centreOf), preview.drag.isOutOfReach ? frame.palette['--board-danger'] : accent);
  };

  /** How each kind of mark lays its path. Text is painted, not stroked, so it has no row here. */
  const MARK_PATHS = {
    stroke: (context, points) => {
      context.moveTo(points[0].x, points[0].y);
      // Through the middles of the points with each point as the bend, so a hand's corners come out round.
      for (let index = 1; index < points.length - 1; index++) context.quadraticCurveTo(points[index].x, points[index].y, (points[index].x + points[index + 1].x) * HALF, (points[index].y + points[index + 1].y) * HALF);
      context.lineTo(points[points.length - 1].x, points[points.length - 1].y);
    },
    line: (context, points) => (context.moveTo(points[0].x, points[0].y), context.lineTo(points[1].x, points[1].y)),
    box: (context, points) => context.rect(points[0].x, points[0].y, points[1].x - points[0].x, points[1].y - points[0].y),
    circle: (context, points) => context.arc(points[0].x, points[0].y, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y), 0, FULL_TURN),
  };

  /** One mark in its colour: ink with a dark edge so it reads on any ground; a private mark is dashed. */
  const paintMark = (context, frame, mark) => {
    const colour = mark.colour || frame.palette['--board-accent'], width = mark.width || INK.width;
    if (mark.kind === 'text') {
      if (!mark.text || !mark.points || !mark.points.length) return;
      context.font = '700 ' + INK.textHeight + 'px ' + frame.fontFamily;
      context.textBaseline = 'top';
      context.lineJoin = 'round';
      context.lineWidth = 0.09;
      context.strokeStyle = frame.palette['--board-label'];
      context.strokeText(mark.text, mark.points[0].x, mark.points[0].y);
      context.fillStyle = colour;
      context.fillText(mark.text, mark.points[0].x, mark.points[0].y);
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
    context.globalAlpha = 0.55;
    context.lineWidth = width + 0.05;
    context.stroke();
    context.globalAlpha = 1;
    context.strokeStyle = colour;
    context.lineWidth = width;
    context.stroke();
    if (mark.kind === 'box' || mark.kind === 'circle') {
      context.fillStyle = colour;
      (context.globalAlpha = INK.boxFill), context.fill();
      context.globalAlpha = 1;
    }
    context.setLineDash([]);
  };

  /** The marks layer: every mark handed in but those the eraser has taken, then the one being drawn. */
  const paintMarks = (context, frame) => {
    toBoardSpace(context, frame);
    const taken = frame.preview.erasedIds;
    (frame.marks || []).filter((mark) => !taken.includes(mark.id) && !frame.hiddenMarkIds.includes(mark.id)).forEach((mark) => paintMark(context, frame, mark));
    (frame.pendingMarks || []).forEach((mark) => paintMark(context, frame, mark));
    if (frame.preview.stroke) paintMark(context, frame, frame.preview.stroke);
  };

  /** Pools of warm light, each only where its own cell is seen, breathing unless the viewer asked for stillness. */
  const paintGlows = (context, frame) => {
    toBoardSpace(context, frame);
    (frame.glows || []).forEach((glow, index) => {
      if (!Kit.boardPicture.isSeen(frame.board, frame.light, Math.floor(glow.x), Math.floor(glow.y))) return;
      const breath = glow.flicker && !frame.isStill ? Math.sin(frame.time * 0.001 * EFFECT.flickerRate * FULL_TURN + index * 1.7) * Math.sin(frame.time * 0.001 * 1.3 + index) : 0;
      const radius = glow.radius * (1 + EFFECT.flickerShare * breath);
      const pool = context.createRadialGradient(glow.x, glow.y, 0, glow.x, glow.y, radius);
      pool.addColorStop(0, colourOf(frame, glow.colour, '--board-glow'));
      pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
      context.globalAlpha = EFFECT.glowAlpha * (1 + 0.12 * breath);
      context.fillStyle = pool;
      context.fillRect(glow.x - radius, glow.y - radius, 2 * radius, 2 * radius);
      context.globalAlpha = 1;
    });
  };

  /** The one small canvas the fog is written to before it is scaled up; kept so a redraw allocates nothing new. */
  let fogScratch = null;
  /** The fog: the darkness map as an image, a pixel a cell, drawn over the cells with smoothing so its edge is soft. */
  const paintFog = (context, frame) => {
    const map = Kit.boardPicture.fog(frame.board, frame.light, frame.range);
    if (map.isClear || !map.columns || !map.rows) return;
    fogScratch = fogScratch || document.createElement('canvas');
    if (fogScratch.width !== map.columns || fogScratch.height !== map.rows) (fogScratch.width = map.columns), (fogScratch.height = map.rows);
    const scratch = fogScratch.getContext('2d');
    const image = scratch.createImageData(map.columns, map.rows);
    const [red, green, blue] = frame.fogChannels;
    // Hot path (a pixel a cell in view, every redraw): an index loop writing four bytes each.
    for (let index = 0; index < map.darkness.length; index++) {
      image.data[4 * index] = red;
      image.data[4 * index + 1] = green;
      image.data[4 * index + 2] = blue;
      image.data[4 * index + 3] = map.darkness[index];
    }
    scratch.putImageData(image, 0, 0);
    toBoardSpace(context, frame);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    // A pixel of the map is one cell, so its centre is the cell's centre and the dark falls off across the boundary.
    context.drawImage(fogScratch, map.x0, map.y0, map.columns, map.rows);
  };

  /** A plate of text at a pixel: the label of a ruler, a ping, a cursor, a drag. */
  const paintLabel = (context, frame, pixel, text, colour) => {
    context.font = '600 ' + EFFECT.labelFont + 'px ' + frame.fontFamily;
    const width = context.measureText(text).width + 2 * EFFECT.labelPadX, height = EFFECT.labelFont + 2 * EFFECT.labelPadY;
    const x = Kit.math.clamp(pixel.x - width * HALF, 4, Math.max(4, frame.viewport.width - width - 4)), y = Kit.math.clamp(pixel.y - height * HALF, 4, Math.max(4, frame.viewport.height - height - 4));
    context.globalAlpha = EFFECT.labelAlpha;
    context.fillStyle = frame.palette['--board-label'];
    (context.beginPath(), context.roundRect(x, y, width, height, EFFECT.labelRadius), context.fill());
    context.globalAlpha = 1;
    context.strokeStyle = colour;
    context.lineWidth = 1.5;
    context.stroke();
    context.fillStyle = frame.palette['--board-ink'];
    context.textBaseline = 'middle';
    context.textAlign = 'left';
    context.fillText(text, x + EFFECT.labelPadX, y + height * HALF + 1);
  };

  /** One ruler: a dashed line with a dark edge, a dot at each point, the distance at its far end, and whose it is. */
  const paintRuler = (context, frame, ruler) => {
    if (ruler.points.length < 1) return;
    const colour = colourOf(frame, ruler.colour, '--board-accent');
    const pixels = ruler.points.map((point) => screenOf(frame, point));
    const trace = () => (context.beginPath(), pixels.forEach((pixel, index) => (index ? context.lineTo(pixel.x, pixel.y) : context.moveTo(pixel.x, pixel.y))));
    context.lineCap = 'round';
    context.lineJoin = 'round';
    (trace(), (context.strokeStyle = frame.palette['--board-label']), (context.lineWidth = EFFECT.rulerWidth + 3), context.stroke());
    context.setLineDash(EFFECT.rulerDash);
    (trace(), (context.strokeStyle = colour), (context.lineWidth = EFFECT.rulerWidth), context.stroke());
    context.setLineDash([]);
    context.fillStyle = colour;
    pixels.forEach((pixel) => (context.beginPath(), context.arc(pixel.x, pixel.y, EFFECT.rulerDot, 0, FULL_TURN), context.fill()));
    if (pixels.length < 2) return;
    const shape = Kit.boardPicture.rulerShape(ruler.points, frame.scale);
    shape.runs.forEach((run) => paintLabel(context, frame, screenOf(frame, run.at), run.label, colour));
    const end = pixels[pixels.length - 1], before = pixels[pixels.length - 2];
    const label = (ruler.name ? ruler.name + '  ' : '') + (ruler.label || shape.label);
    // The plate rides the middle of the last run, lifted off the line: clear of the hand at one end and of whatever is measured to at the other.
    paintLabel(context, frame, { x: (end.x + before.x) * HALF, y: (end.y + before.y) * HALF - EFFECT.labelGap }, label, colour);
  };

  /** The effects layer, in CSS pixels: rulers, pings, other people's cursors, what a drag has used, the keyboard cursor, the vignette. */
  const paintEffects = (context, frame) => {
    toScreenSpace(context, frame);
    const zoom = frame.camera.zoom, accent = frame.palette['--board-accent'];
    if (frame.cursorCell) {
      const corner = screenOf(frame, frame.cursorCell);
      context.strokeStyle = accent;
      context.lineWidth = EFFECT.cursorCellWidth;
      (context.beginPath(), context.roundRect(corner.x + 2, corner.y + 2, zoom - 4, zoom - 4, Math.min(8, zoom * 0.18)), context.stroke());
    }
    (frame.rulers || []).forEach((ruler) => paintRuler(context, frame, ruler));
    if (frame.preview.ruler) paintRuler(context, frame, { points: frame.preview.ruler.points });
    Kit.boardPicture.pingRings(frame.pings || [], frame.time, frame.isStill).forEach((ping) => {
      const centre = screenOf(frame, ping), colour = colourOf(frame, ping.colour, '--board-accent');
      context.strokeStyle = colour;
      context.fillStyle = colour;
      context.lineWidth = EFFECT.pingWidth;
      ping.rings.forEach((ring) => {
        context.globalAlpha = ping.alpha * ring.alpha;
        (context.beginPath(), context.arc(centre.x, centre.y, ring.radius * zoom, 0, FULL_TURN), context.stroke());
      });
      context.globalAlpha = ping.alpha;
      (context.beginPath(), context.arc(centre.x, centre.y, EFFECT.pingDot, 0, FULL_TURN), context.fill());
      if (ping.name) paintLabel(context, frame, { x: centre.x, y: centre.y - EFFECT.labelGap * 2 }, ping.name, colour);
      context.globalAlpha = 1;
    });
    (frame.cursors || []).forEach((cursor) => {
      const tip = screenOf(frame, cursor), colour = colourOf(frame, cursor.colour, '--board-accent'), size = EFFECT.cursorSize;
      context.fillStyle = colour;
      context.strokeStyle = frame.palette['--board-label'];
      context.lineWidth = 1.5;
      context.lineJoin = 'round';
      (context.beginPath(), context.moveTo(tip.x, tip.y), context.lineTo(tip.x + size * 0.38, tip.y + size), context.lineTo(tip.x + size * 0.62, tip.y + size * 0.62), context.lineTo(tip.x + size, tip.y + size * 0.38), context.closePath(), context.fill(), context.stroke());
      if (cursor.name) paintLabel(context, frame, { x: tip.x + size + 22, y: tip.y + size + 12 }, cursor.name, colour);
    });
    const drag = frame.preview.drag;
    if (drag) {
      const size = frame.dragSize || 1, top = screenOf(frame, { x: drag.x + size * HALF, y: drag.y });
      paintLabel(context, frame, { x: top.x, y: top.y - EFFECT.labelGap }, drag.label, drag.isOutOfReach ? frame.palette['--board-danger'] : accent);
    }
    const { width, height } = frame.viewport;
    const shade = context.createRadialGradient(width * HALF, height * HALF, Math.min(width, height) * EFFECT.vignetteFrom, width * HALF, height * HALF, Math.hypot(width, height) * HALF);
    shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
    shade.addColorStop(1, 'rgba(0, 0, 0, ' + EFFECT.vignetteAlpha + ')');
    context.fillStyle = shade;
    context.fillRect(0, 0, width, height);
  };

  /**
   * The painter of each layer a canvas holds, by layer name. `pieces` has none: the pieces are elements,
   * drawn by kit/ui/board.js between the layers before it and after it. The light pools have a canvas of their
   * own, blended over the ground as light is (it brightens, it does not paint), beneath the fog, so darkness
   * covers their spill.
   * @type {Object<string, function(CanvasRenderingContext2D, Object): void>}
   */
  const PAINTERS = {
    ground: paintGround,
    art: paintArt,
    grid: paintGrid,
    walls: paintWalls,
    overlays: paintOverlays,
    marks: paintMarks,
    light: paintGlows,
    fog: paintFog,
    effects: paintEffects,
  };

  /**
   * Paint some of a board's layers on one canvas context, in order, with the page's own layers after the
   * layer each names.
   * @param {CanvasRenderingContext2D} context
   * @param {Object} frame              what to paint, as kit/ui/board.js builds it (camera, viewport, pixelRatio,
   *                                    range, board, light, looks, palette, overlay, marks, preview, time ...)
   * @param {string[]} layerNames       which of Kit.boardPicture.LAYERS this canvas holds, in order
   * @param {boolean} [clears=true]     wipe the canvas first
   * @complexity O(cells in view + things drawn). Measured on the largest board (128 x 128): see METRICS.md.
   */
  const paint = (context, frame, layerNames, clears = true) => {
    if (clears) (context.setTransform(1, 0, 0, 1, 0, 0), context.clearRect(0, 0, context.canvas.width, context.canvas.height));
    layerNames.forEach((name) => {
      const painter = PAINTERS[name];
      if (painter) (context.save(), painter(context, frame), context.restore());
      (frame.extraLayers || []).filter((layer) => layer.over === name).forEach((layer) => {
        context.save();
        toBoardSpace(context, frame);
        layer.draw(context, { camera: frame.camera, pixelsPerCell: frame.camera.zoom, cells: frame.range, time: frame.time, reducedMotion: frame.isStill });
        context.restore();
      });
    });
  };

  /**
   * The red, green and blue of a palette colour, for the fog image.
   * @param {string} colour  as `palette` returns it: 'rgb(4, 5, 10)' or 'rgba(...)'
   * @returns {number[]} three bytes; black for text that holds no three numbers
   */
  const channelsOf = (colour) => {
    const numbers = (colour.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    return numbers.length === 3 ? numbers : [0, 0, 0];
  };

  Kit.boardDraw = { BOARD_TOKEN_DEFAULTS, GROUND, EDGE, OVERLAY, INK, EFFECT, PAINTERS, palette, paint, channelsOf, cellNoise };
})();
