/**
 * Kit board gestures: what a person's hand on a flat tabletop board means, as a pure state machine.
 *
 * Owns:  reading pointer, wheel and key input (as plain rows) against a board's plain data and the tool in hand,
 *        and answering with intents (chose a cell, asked to move a piece, measured, pinged, pressed for a context
 *        menu, drew, erased, placed a template, painted fog, moved the camera) and a local preview of what the hand
 *        is doing. A context press is a right click that does not move past the slop, a long press on a piece, a
 *        door or a thing, or the menu key (ContextMenu, Shift and F10), or a Mac's control click (a primary press the
 *        browser follows with a contextmenu event), or, when the board says longPressOnGround 'menu', a finger held on open
 *        ground; it names what lies under it and where. A pointer's tap
 *        off every disc chooses a piece whose centre is within half of TUNING.pieceLeastPress (or the board's
 *        pieceLeastPress) while no piece is chosen; drags, hover, long presses and keys read discs only. The table of
 *        what each tool does (TOOLS), the tuning of the hand (TUNING), and the keys (KEYS).
 * Does not own: what is allowed. Capabilities arrive as plain data (`context.can`) and only decide which
 *        intents are offered; nothing here changes a board, a piece or a mark. It reads no DOM event: the view
 *        (kit/ui/board.js) turns events into rows, calls `step`, applies camera intents and forwards the
 *        rest. A caller may feed it rows from anywhere, which is how it is tested without a browser.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core space board-camera board-geometry
 */
(() => {
  /** @typedef {{x: number, y: number}} Cell */
  /** @typedef {{x: number, y: number}} Point */
  /**
   * @typedef {Object} GestureInput   one thing the hand did, as a plain row
   * @property {'down'|'move'|'up'|'cancel'|'leave'|'wheel'|'key'|'tick'|'contextmenu'} type
   * @property {number} [pointerId]   which pointer (down, move, up, cancel)
   * @property {number} [x]           CSS pixels from the left of the board's box
   * @property {number} [y]           CSS pixels from its top
   * @property {number} [button]      0 primary, 1 middle, 2 secondary (down)
   * @property {'mouse'|'touch'|'pen'} [pointerType]
   * @property {number} [time]        milliseconds on any steady clock
   * @property {boolean} [shift]
   * @property {boolean} [alt]
   * @property {boolean} [control]    down: the Control key itself is held (not the Command key); with the primary button of a mouse, the press is a control click if a `contextmenu` input follows
   * @property {boolean} [ctrl]       wheel: a pinch on a trackpad arrives as a wheel with ctrl held
   * @property {number} [deltaY]      wheel: pixels, positive away from the person
   * @property {string} [key]         key: KeyboardEvent.key
   * @property {string|null} [pieceId] key: the piece that has keyboard focus, if one has
   */
  /**
   * @typedef {Object} GestureContext   the board as it stands, read and never changed
   * @property {{x: number, y: number, zoom: number}} camera
   * @property {{width: number, height: number, insets?: Object}} viewport
   * @property {{w: number, h: number, get: function(number, number): *, edges?: Object|null}} board
   * @property {Array<Object>} [pieces]
   * @property {Array<Object>} [marks]
   * @property {Object} [tool]          { id, colour, width, shape, size, text, layer, snap, reveal, pullsView, picksNames }
   * @property {Array<{id: string, x0: number, y0: number, x1: number, y1: number}>} [names]  where each piece's name label lies, in cells: read only while `tool.picksNames` is true, when a tap on a label picks its piece
   * @property {Object} [can]           capabilities; absent: a spectator
   * @property {string|null} [viewer]   this person's id, for erasing their own marks
   * @property {Object} [scale]         Kit.boardGeometry Scale
   * @property {string|null} [selected] id of the chosen piece
   * @property {Object} [overlays]      read for `reach`: what a dragged piece has used and has left
   * @property {function(Object): boolean} [isUnder]  true for a piece drawn beneath the others
   * @property {{min: number, max: number}} [zoomLimits]
   * @property {{x0: number, y0: number, x1: number, y1: number}} [seen]  the cells "fit" shows; default: the whole board
   * @property {number} [pieceLeastPress]  CSS pixels; default TUNING.pieceLeastPress: a tap off a piece's disc within half of this of its centre chooses it, while no piece is chosen; 0: never
   * @property {'point'|'menu'} [longPressOnGround]  what a finger or pen held still on open ground (no piece, door or thing under it) asks for: 'point' (default) pings; 'menu' is a context press on the cell. A mouse held on ground always pings
   * @property {Array<{id: string, x: number, y: number}>} [lights]  the lights the page lets be pressed, each at its middle in board units (the board hands those of its `glows` rows marked `isPressable`); absent: none, and a press near a light is a press on the ground
   */
  /** @typedef {{type: string} & Object<string, *>} Intent  one thing the person asked for; see kit/ui/board.js for each shape */
  /**
   * What a context press lands on, as a row: a piece by id, a door as the board stores it, a light by id, or else the cell.
   * @typedef {{kind: 'piece', id: string} | {kind: 'door', x: number, y: number, side: (string|null), isOpen: boolean} | {kind: 'light', id: string} | {kind: 'cell', x: number, y: number}} ContextTarget
   */
  /**
   * The intent a context press gives: the page opens its menu for `target` at `screen`.
   * @typedef {Object} ContextPress
   * @property {'contextPressed'} type
   * @property {ContextTarget} target
   * @property {Point} point    where, in cells (the piece's middle when a key pressed it)
   * @property {Point} screen   where, in CSS pixels from the board's top left corner (the view adds `client`, the same in the window's)
   * @property {'mouse'|'touch'|'pen'|'key'} how
   */

  /**
   * The tuning of the hand. Distances on screen are CSS pixels, on the board cells, times milliseconds.
   */
  const TUNING = {
    /** How far a pointer may wander and still be a tap: a finger rolls further than a mouse slips. */
    slop: { mouse: 4, pen: 6, touch: 10 },
    /** How long a still press is held before it pings, or opens the menu of what it is held on: long enough not to fire on a slow tap, short enough to feel answered. */
    longPressMs: 500,
    /** A ruler or a pointer in motion is reported at most this often (20 a second), so a table's messages stay few. */
    reportEveryMs: 50,
    /** Zoom per pixel of wheel travel, and per pixel of a trackpad pinch, which sends far smaller deltas. */
    wheelZoomRate: 0.0015,
    pinchZoomRate: 0.01,
    /** One press of + or - zooms by this factor. */
    keyZoomFactor: 1.25,
    /** Shift and an arrow pans by this share of the uncovered part of the viewport. */
    keyPanShare: 0.2,
    /** How near a boundary, in cells, a press counts as on its door. */
    doorReach: 0.28,
    /**
     * The least size, in CSS pixels, of the place a finger presses to work a door (44, as pieceLeastPress): a
     * touch within half of this of a door's boundary is on it, however small the cells are drawn, so a door on a
     * phone can be hit with a fingertip. A mouse keeps doorReach, which a pixel-exact pointer needs no more of.
     */
    doorLeastPress: 44,
    /** How near a light's middle, in cells, a mouse press counts as on that light: about the flame's own size, so a light's pool, which is far wider, is not all pressable. */
    lightReach: 0.35,
    /**
     * The least size, in CSS pixels, of the place a finger presses to work a light (44, as doorLeastPress): a touch
     * within half of this of a light's middle is on it, however small the cells are drawn.
     */
    lightLeastPress: 44,
    /**
     * The least width, in CSS pixels, of what a finger paints with the fog tool: the brush grows past its
     * size in cells at a zoom where that is narrower than a fingertip, and is never smaller than one cell.
     */
    brushLeastPress: 44,
    /** How near a mark's ink, in cells, an eraser's tip takes it. */
    eraseReach: 0.3,
    /** A drawn stroke keeps a new point only when it is this far, in cells, from the last: a still hand adds nothing. */
    strokeSpacing: 0.04,
    /** Points nearer than this, in cells, to the line through their neighbours are dropped from a finished stroke. */
    strokeTolerance: 0.03,
    /** Longest stroke kept, in points: a hand that never lifts cannot make one message grow without bound. */
    strokePoints: 1500,
    /** A template turns to follow the hand once the hand is this far, in cells, from its origin. */
    aimFrom: 0.2,
    /**
     * The least size, in CSS pixels, a piece can be pressed at: a press off a smaller piece's disc but within half
     * of this of its centre is that piece's (Kit.boardGeometry.pieceNear). 44 is the least target a fingertip hits
     * reliably (the size WCAG 2.5.5 and the platforms' guidelines name). The drawn piece does not grow. A board
     * takes its own as the pieceLeastPress prop; 0 switches the wider area off.
     */
    pieceLeastPress: 44,
  };

  /**
   * What each tool is, by id: the capability it needs (absent: anyone may use it), how a press starts (`starts`:
   * 'press' waits to see whether the hand taps or drags, the others begin at once), and its options' defaults.
   * A tool the person lacks the capability for behaves as `select`.
   */
  const TOOLS = {
    select: { label: 'Move and choose', starts: 'press' },
    pan: { label: 'Pan', starts: 'press' },
    ruler: { label: 'Measure', starts: 'press', needs: (can) => can.measure !== false, defaults: { snap: 'centre' } },
    ping: { label: 'Ping', starts: 'press', needs: (can) => can.ping === true },
    draw: { label: 'Draw', starts: 'draw', needs: (can) => can.draw === true, defaults: { shape: 'stroke', width: 0.08, colour: '#ffc145', layer: 'shared' } },
    erase: { label: 'Erase', starts: 'erase', needs: (can) => can.erase === 'own' || can.erase === 'all' },
    template: { label: 'Area', starts: 'template', needs: (can) => can.placeTemplates === true, defaults: { shape: 'cone', snap: 'corner' } },
    fog: { label: 'Fog', starts: 'fog', needs: (can) => can.paintFog === true, defaults: { size: 1, reveal: true } },
  };
  /** Template shapes laid where the hand is; the others start at the press and turn towards the hand. */
  const TEMPLATES_THAT_FOLLOW = ['circle', 'square'];
  /** A template with no size of its own is this many cells long. */
  const DEFAULT_TEMPLATE_CELLS = 3;

  /** What the keys do, by KeyboardEvent.key. Arrows carry the step they take, in cells. */
  const KEYS = {
    ArrowUp: { step: { x: 0, y: -1 } },
    ArrowDown: { step: { x: 0, y: 1 } },
    ArrowLeft: { step: { x: -1, y: 0 } },
    ArrowRight: { step: { x: 1, y: 0 } },
    Enter: { act: 'tap' },
    ' ': { act: 'tap' },
    Escape: { act: 'putAway' },
    '+': { act: 'zoomIn' },
    '=': { act: 'zoomIn' },
    '-': { act: 'zoomOut' },
    0: { act: 'fit' },
    // The menu key, and Shift and F10 for a keyboard without one. F10 alone is the page's (a menu bar), so a view lets it by.
    ContextMenu: { act: 'contextPress' },
    F10: { act: 'contextPress', needsShift: true },
  };

  const { isRow, cellAt, centreOf, snap, pieceAt, pieceNear, pieceCentre, nameAt, mayMove, sizeOf, rulerDistance, pathDistance, pathExtended, marksAt, erasable, doorAt, brushCells, templateCells, scaleOf } = Kit.boardGeometry;
  const { tilingOf, isSquareGrid } = Kit.boardCamera;
  /** The grid the board's cells lie on: squares unless the board names another. */
  const tilingOfContext = (context) => tilingOf(context.board);

  /**
   * A machine at rest.
   * @returns {Object} the state `step` takes and returns: plain data, to be treated as opaque but for `preview`
   */
  const initial = () => ({ pointers: {}, gesture: null, ruler: null, cursor: null, hover: null, reportedAt: -Infinity });

  /**
   * The tool in hand with its defaults filled in, or `select` when the person may not use it.
   * @param {GestureContext} context
   * @returns {Object} a Tool row: { id, ...options }
   */
  const toolOf = (context) => {
    const asked = context.tool || { id: 'select' };
    const row = TOOLS[asked.id];
    const isAllowed = !!row && (!row.needs || row.needs(context.can || {}));
    return isAllowed ? { ...(row.defaults || {}), ...asked } : { id: 'select' };
  };
  const pixelOf = (input) => ({ x: input.x, y: input.y });
  const pointOf = (input, context) => Kit.boardCamera.toBoard(context.camera, context.viewport, pixelOf(input));
  const isOnBoard = (cell, board) => cell.x >= 0 && cell.y >= 0 && cell.x < board.w && cell.y < board.h;
  const isSameCell = (first, second) => first.x === second.x && first.y === second.y;
  /** A camera held to its board, as an intent. */
  const cameraIntent = (camera, context, reason) => ({ type: 'cameraChanged', ...Kit.boardCamera.held(camera, context.board, context.zoomLimits), reason });
  const done = (state, intents = []) => ({ state, intents });

  /** A ruler as an intent: its points, with the hand's end when it is still being pulled. */
  const rulerIntent = (type, ruler, context) => {
    const points = ruler.hover ? [...ruler.points, ruler.hover] : ruler.points;
    const measured = rulerDistance(points, context.scale, tilingOfContext(context));
    return { type, points, distance: measured.distance, cells: measured.cells };
  };
  /** A report of something in motion, held to TUNING.reportEveryMs. */
  const reported = (state, input, intent) => {
    const time = input.time || 0;
    return time - state.reportedAt >= TUNING.reportEveryMs ? done({ ...state, reportedAt: time }, [intent]) : done(state);
  };

  /** The ping a press or a tap asks for, or nothing when the person may not ping. */
  const pingIntents = (point, wantsPull, context) => {
    const can = context.can || {};
    return can.ping === true ? [{ type: 'pinged', x: point.x, y: point.y, pullsView: wantsPull && can.pingPullsView === true }] : [];
  };

  /**
   * What a tap means, by the tool in hand.
   * @param {boolean} [isPointer]  a pointer's tap, which may choose a piece beside its disc; the keyboard's tap at
   *   the cell cursor is the cell's, as it always was
   * @returns {{state: Object, intents: Intent[]}}
   */
  const tapped = (state, point, modifiers, context, isPointer = false) => {
    const tool = toolOf(context), tiling = tilingOfContext(context), cell = cellAt(point, tiling);
    const settled = { ...state, cursor: isOnBoard(cell, context.board) ? cell : state.cursor };
    if (modifiers.alt) return done(settled, pingIntents(point, modifiers.shift, context));
    if (tool.id === 'ping') return done(settled, pingIntents(point, modifiers.shift || tool.pullsView === true, context));
    if (tool.id === 'ruler') return rulerTapped(settled, snap(point, tool.snap, tiling), context);
    if (tool.id === 'draw') {
      const isNote = tool.shape === 'text' && typeof tool.text === 'string' && tool.text.length > 0;
      return done(settled, isNote ? [{ type: 'markAdded', mark: { kind: 'text', colour: tool.colour, layer: tool.layer, text: tool.text, points: [point] } }] : []);
    }
    return done(settled, chosenAt(point, context, isPointer ? pressReachOf(context) : 0, isPointer ? modifiers.pointerType : undefined));
  };

  /** What a long press on open ground may mean, the first being the default. */
  /** @type {ReadonlyArray<'point'|'menu'>} */
  const LONG_PRESS_ON_GROUND = ['point', 'menu'];

  /**
   * What a long press on open ground asks for. Absent is 'point'.
   * @param {string} [word]  the board's `longPressOnGround`
   * @returns {'point'|'menu'}
   * @throws when it is neither, naming the two words
   */
  const checkedLongPressOnGround = (word) => {
    if (word === undefined) return LONG_PRESS_ON_GROUND[0];
    const known = LONG_PRESS_ON_GROUND.find((candidate) => candidate === word);
    if (!known) {
      throw new Error('Kit.boardGestures: longPressOnGround is ' + JSON.stringify(word) + '; fix: "point" (a long press on open ground pings) or "menu" (it asks for the menu of the cell)');
    }
    return known;
  };

  /**
   * How far, in cells, from a piece's centre a tap off its disc still chooses it: half the least press size at the
   * zoom the board is drawn at. While a piece is chosen it is 0, for every piece: the next press is then most often
   * where the chosen piece goes, and a cell beside it, or beside any other piece, must stay a cell (on a phone a
   * one-cell move would otherwise be impossible). A piece is still chosen instead by a press on its disc.
   * @param {GestureContext} context
   * @returns {number} cells, 0 or more
   * @throws when the board's pieceLeastPress is not a number of pixels 0 or more, naming the fix
   */
  const pressReachOf = (context) => {
    const least = context.pieceLeastPress === undefined ? TUNING.pieceLeastPress : context.pieceLeastPress;
    if (typeof least !== 'number' || !Number.isFinite(least) || least < 0) {
      throw new Error('Kit.boardGestures.step: pieceLeastPress is ' + JSON.stringify(least) + '; fix: CSS pixels, 0 or more (0: only a press on a piece\'s disc chooses it)');
    }
    if (context.selected) return 0;
    return least / 2 / context.camera.zoom;
  };

  /**
   * How near a boundary, in cells, a press is on its door: TUNING.doorReach, and for a finger (touch or pen) at
   * least half of TUNING.doorLeastPress CSS pixels at the zoom the board is drawn at.
   * @param {GestureContext} context
   * @param {string} [pointerType]
   * @returns {number} cells
   */
  const doorReachOf = (context, pointerType) => (pointerType === 'touch' || pointerType === 'pen' ? Math.max(TUNING.doorReach, TUNING.doorLeastPress / 2 / context.camera.zoom) : TUNING.doorReach);

  /**
   * How near a light's middle, in cells, a press is on it: TUNING.lightReach, and for a finger (touch or pen) at
   * least half of TUNING.lightLeastPress CSS pixels at the zoom the board is drawn at.
   * @param {GestureContext} context
   * @param {string} [pointerType]
   * @returns {number} cells
   */
  const lightReachOf = (context, pointerType) => (pointerType === 'touch' || pointerType === 'pen' ? Math.max(TUNING.lightReach, TUNING.lightLeastPress / 2 / context.camera.zoom) : TUNING.lightReach);

  /**
   * The pressable light a point is on: the one whose middle is nearest within reach (the first listed on a tie).
   * @complexity O(lights) time, O(1) space
   * @param {Point} point  in board units
   * @param {GestureContext} context
   * @param {string} [pointerType]
   * @returns {{id: string, x: number, y: number}|null}
   */
  const lightAt = (point, context, pointerType) => {
    const reach = lightReachOf(context, pointerType);
    const distanceTo = (light) => Math.hypot(light.x - point.x, light.y - point.y);
    return (context.lights || []).reduce((nearest, light) => (distanceTo(light) <= reach && (!nearest || distanceTo(light) < distanceTo(nearest)) ? light : nearest), null);
  };

  /**
   * The radius, in cells, a fog brush paints with: the tool's size, and for a finger at least wide enough that the
   * cells it covers are TUNING.brushLeastPress CSS pixels across at this zoom.
   * @param {number} size  the tool's radius in cells
   * @param {GestureContext} context
   * @param {string} [pointerType]
   * @returns {number} cells
   */
  const brushRadiusOf = (size, context, pointerType) => {
    if (pointerType !== 'touch' && pointerType !== 'pen') return size;
    const fingerRadius = Math.max(0, (TUNING.brushLeastPress / context.camera.zoom - 1) / 2);
    return Math.max(size, fingerRadius);
  };

  /**
   * What a tap with the choosing tools picks: the piece under it, else a door the person may work, else a piece
   * whose centre is within reach (the nearest: a small piece pressed beside its disc), else a light the page lets be pressed, else the cell. A name
   * label is ground (a press on it goes to the cell beneath) unless the tool says names are being picked
   * (`tool.picksNames`: the page is asking for a creature), when it picks its piece.
   * @param {Point} point
   * @param {GestureContext} context
   * @param {number} reach  cells (pressReachOf); 0: only a disc chooses a piece
   * @param {string} [pointerType]  what pressed: a touch or a pen works a door from as near as a fingertip is wide (TUNING.doorLeastPress)
   */
  const chosenAt = (point, context, reach, pointerType) => {
    const tiling = tilingOfContext(context);
    const piece = pieceAt(context.pieces || [], point, context.isUnder, tiling);
    if (piece) return [{ type: 'pieceChosen', id: piece.id }];
    const named = toolOf(context).picksNames === true ? nameAt(context.names || [], point) : null;
    if (named !== null) return [{ type: 'pieceChosen', id: named }];
    const door = (context.can || {}).toggleDoors === true ? doorAt(context.board, point, doorReachOf(context, pointerType)) : null;
    if (door) return [{ type: 'doorToggled', ...door }];
    const near = pieceNear(context.pieces || [], point, context.isUnder, reach, tiling);
    if (near) return [{ type: 'pieceChosen', id: near.id }];
    const light = lightAt(point, context, pointerType);
    if (light) return [{ type: 'lightPressed', id: light.id }];
    const cell = cellAt(point, tiling);
    if (!isOnBoard(cell, context.board)) return [];
    return [{ type: 'cellChosen', x: cell.x, y: cell.y }, ...(context.selected ? [{ type: 'pieceChosen', id: null }] : [])];
  };

  /**
   * What a context press lands on: the piece under it, else a door (whether or not the person may work it: a menu
   * is not the door's tap), else a piece whose centre is within reach, else a light the page lets be pressed, else the cell. As for a tap, a name label is
   * ground, and a point off the board is nothing.
   * @param {Point} point
   * @param {GestureContext} context
   * @param {number} reach  cells (pressReachOf); 0: only a disc counts as a piece
   * @param {string} [pointerType]  a finger works a door from as near as a fingertip is wide (TUNING.doorLeastPress)
   * @returns {ContextTarget|null}
   */
  const contextTargetAt = (point, context, reach, pointerType) => {
    const tiling = tilingOfContext(context);
    const piece = pieceAt(context.pieces || [], point, context.isUnder, tiling);
    if (piece) return { kind: 'piece', id: piece.id };
    const door = doorAt(context.board, point, doorReachOf(context, pointerType));
    if (door) return { kind: 'door', ...door };
    const near = pieceNear(context.pieces || [], point, context.isUnder, reach, tiling);
    if (near) return { kind: 'piece', id: near.id };
    const light = lightAt(point, context, pointerType);
    if (light) return { kind: 'light', id: light.id };
    const cell = cellAt(point, tiling);
    return isOnBoard(cell, context.board) ? { kind: 'cell', x: cell.x, y: cell.y } : null;
  };

  /**
   * Is a context target something a long press should open a menu on, and not ping? A piece and a door are; a cell
   * is only when its terrain says so (`isThing`: a crate, a brazier, a lever, whatever the page lets be pressed on).
   * The kit does not guess from a terrain's name or its blocking: the page declares it.
   * @param {ContextTarget} target
   * @param {GestureContext} context
   * @returns {boolean}
   */
  const isThingTarget = (target, context) => target.kind !== 'cell' || (context.board.get(target.x, target.y) || {}).isThing === true;

  /**
   * The intent of a context press.
   * @param {ContextTarget} target
   * @param {Point} point  in cells
   * @param {Point} screen  CSS pixels from the board's top left corner
   * @param {'mouse'|'touch'|'pen'|'key'} how
   * @returns {ContextPress}
   */
  const contextIntent = (target, point, screen, how) => ({ type: 'contextPressed', target, point, screen: { x: screen.x, y: screen.y }, how });

  /** The context press a pointer made at a pixel, or nothing when it fell off the board. */
  const contextPressedAt = (pixel, pointerType, context) => {
    const point = Kit.boardCamera.toBoard(context.camera, context.viewport, pixel);
    const target = contextTargetAt(point, context, pressReachOf(context), pointerType);
    return target ? [contextIntent(target, point, pixel, pointerType)] : [];
  };

  /** A tap with the ruler: the first lays its start, each next adds a point, and a tap on the last point ends it. */
  const rulerTapped = (state, point, context) => {
    const open = state.ruler && state.ruler.isOpen ? state.ruler : null;
    if (!open) {
      const ruler = { points: [point], hover: null, isOpen: true };
      return done({ ...state, ruler }, [rulerIntent('rulerChanged', ruler, context)]);
    }
    const last = open.points[open.points.length - 1];
    if (isSameCell(last, point)) {
      const ruler = { points: open.points, hover: null, isOpen: false };
      return done({ ...state, ruler }, [rulerIntent('rulerEnded', ruler, context)]);
    }
    const ruler = { points: [...open.points, point], hover: null, isOpen: true };
    return done({ ...state, ruler }, [rulerIntent('rulerChanged', ruler, context)]);
  };

  /** The gesture a press begins, by the tool in hand. */
  const gestureStarted = (input, context) => {
    const tool = toolOf(context), point = pointOf(input, context), start = TOOLS[tool.id].starts;
    const base = { pointerId: input.pointerId };
    if (start === 'draw' && tool.shape !== 'text') return { ...base, kind: 'draw', shape: tool.shape, points: tool.shape === 'stroke' ? [point] : [point, point] };
    if (start === 'erase') return { ...base, kind: 'erase', ids: erasedAt([], point, context) };
    const tiling = tilingOfContext(context);
    if (start === 'template') return { ...base, kind: 'template', origin: snap(point, tool.snap, tiling), direction: 0 };
    if (start === 'fog') return { ...base, kind: 'fog', pointerType: input.pointerType || 'mouse', cells: brushCells(point, brushRadiusOf(tool.size, context, input.pointerType), context.board) };
    const piece = tool.id === 'select' ? pieceAt(context.pieces || [], point, context.isUnder, tiling) : null;
    return { ...base, kind: 'press', start: pixelOf(input), time: input.time || 0, pieceId: piece ? piece.id : null, alt: input.alt === true, shift: input.shift === true, pointerType: input.pointerType || 'mouse' };
  };

  /** The ids an eraser has taken so far, with those under its tip now that the person may erase. */
  const erasedAt = (ids, point, context) => {
    const taken = marksAt(erasable(context.marks || [], context.can, context.viewer), point, TUNING.eraseReach).map((mark) => mark.id);
    return ids.concat(taken.filter((id) => !ids.includes(id)));
  };

  /** A piece drag begun from a press that moved: where the hand holds the piece, and the path so far. */
  const pieceDragStarted = (gesture, context) => {
    const piece = (context.pieces || []).find((candidate) => candidate.id === gesture.pieceId);
    const from = { x: Math.round(piece.x), y: Math.round(piece.y) };
    const held = Kit.boardCamera.toBoard(context.camera, context.viewport, gesture.start);
    const tiling = tilingOfContext(context);
    if (!isSquareGrid(tiling)) {
      // On hexagons a piece's column and row are not where it is drawn, so the hand holds the piece by its drawn middle: `centre` follows the hand, `at` is the cell it is over.
      const middle = pieceCentre(piece, tiling);
      return { kind: 'piece', pointerId: gesture.pointerId, id: piece.id, size: sizeOf(piece), from, grab: { x: held.x - middle.x, y: held.y - middle.y }, path: [from], at: from, centre: middle };
    }
    return { kind: 'piece', pointerId: gesture.pointerId, id: piece.id, size: sizeOf(piece), from, grab: { x: held.x - piece.x, y: held.y - piece.y }, path: [from], at: { x: piece.x, y: piece.y } };
  };

  /** A press that has moved past the slop becomes the drag its tool and target call for. */
  const pressBecomes = (state, gesture, context) => {
    const tool = toolOf(context);
    if (gesture.pieceId && mayMove(context.can, gesture.pieceId)) return { ...state, gesture: pieceDragStarted(gesture, context) };
    if (tool.id === 'ruler') {
      const from = snap(Kit.boardCamera.toBoard(context.camera, context.viewport, gesture.start), tool.snap, tilingOfContext(context));
      return { ...state, gesture: { kind: 'ruler', pointerId: gesture.pointerId }, ruler: { points: [from], hover: from, isOpen: false } };
    }
    return { ...state, gesture: { kind: 'pan', pointerId: gesture.pointerId, last: gesture.start } };
  };

  /** How a live gesture follows the hand, by kind. Each returns { state, intents }. */
  const FOLLOWS = {
    press: (state, input, context) => {
      const gesture = state.gesture, moved = Math.hypot(input.x - gesture.start.x, input.y - gesture.start.y);
      if (moved <= TUNING.slop[gesture.pointerType]) return done(state);
      const begun = pressBecomes(state, gesture, context);
      return FOLLOWS[begun.gesture.kind](begun, input, context);
    },
    spent: (state) => done(state),
    secondary: (state, input, context) => {
      const gesture = state.gesture, moved = Math.hypot(input.x - gesture.start.x, input.y - gesture.start.y);
      if (moved <= TUNING.slop[gesture.pointerType]) return done(state);
      // It pans from where it was pressed, so the board does not jump by the slop.
      return FOLLOWS.pan({ ...state, gesture: { kind: 'pan', pointerId: gesture.pointerId, last: gesture.start } }, input, context);
    },
    pan: (state, input, context) => {
      const last = state.gesture.last;
      const camera = Kit.boardCamera.panned(context.camera, input.x - last.x, input.y - last.y);
      return done({ ...state, gesture: { ...state.gesture, last: pixelOf(input) } }, [cameraIntent(camera, context, 'pan')]);
    },
    piece: (state, input, context) => {
      const gesture = state.gesture, point = pointOf(input, context), tiling = tilingOfContext(context);
      const at = { x: point.x - gesture.grab.x, y: point.y - gesture.grab.y };
      if (!isSquareGrid(tiling)) {
        // The cell the held piece's middle is over, kept on the board; the drawn middle itself follows the hand.
        const over = tiling.cellAt(at);
        const cell = { x: Kit.math.clamp(over.x, 0, context.board.w - gesture.size), y: Kit.math.clamp(over.y, 0, context.board.h - gesture.size) };
        return done({ ...state, gesture: { ...gesture, at: cell, centre: at, path: pathExtended(gesture.path, cell, tiling) } });
      }
      const anchor = { x: Kit.math.clamp(Math.round(at.x), 0, context.board.w - gesture.size), y: Kit.math.clamp(Math.round(at.y), 0, context.board.h - gesture.size) };
      return done({ ...state, gesture: { ...gesture, at, path: pathExtended(gesture.path, anchor) } });
    },
    ruler: (state, input, context) => {
      const ruler = { ...state.ruler, hover: snap(pointOf(input, context), toolOf(context).snap, tilingOfContext(context)) };
      return reported({ ...state, ruler }, input, rulerIntent('rulerChanged', ruler, context));
    },
    draw: (state, input, context) => {
      const gesture = state.gesture, point = pointOf(input, context);
      if (gesture.shape !== 'stroke') return done({ ...state, gesture: { ...gesture, points: [gesture.points[0], point] } });
      const last = gesture.points[gesture.points.length - 1];
      const isWorthKeeping = Math.hypot(point.x - last.x, point.y - last.y) >= TUNING.strokeSpacing && gesture.points.length < TUNING.strokePoints;
      return done(isWorthKeeping ? { ...state, gesture: { ...gesture, points: [...gesture.points, point] } } : state);
    },
    erase: (state, input, context) => done({ ...state, gesture: { ...state.gesture, ids: erasedAt(state.gesture.ids, pointOf(input, context), context) } }),
    template: (state, input, context) => {
      const gesture = state.gesture, tool = toolOf(context), point = pointOf(input, context);
      if (TEMPLATES_THAT_FOLLOW.includes(tool.shape)) return done({ ...state, gesture: { ...gesture, origin: snap(point, tool.snap, tilingOfContext(context)) } });
      const reach = Math.hypot(point.x - gesture.origin.x, point.y - gesture.origin.y);
      return done(reach >= TUNING.aimFrom ? { ...state, gesture: { ...gesture, direction: Math.atan2(point.y - gesture.origin.y, point.x - gesture.origin.x) } } : state);
    },
    fog: (state, input, context) => {
      const gesture = state.gesture;
      const fresh = brushCells(pointOf(input, context), brushRadiusOf(toolOf(context).size, context, gesture.pointerType), context.board).filter((cell) => !gesture.cells.some((held) => isSameCell(held, cell)));
      return done(fresh.length ? { ...state, gesture: { ...gesture, cells: [...gesture.cells, ...fresh] } } : state);
    },
  };

  /** The template a gesture describes, in the scale's units. */
  const templateOf = (gesture, context) => {
    const tool = toolOf(context), whole = scaleOf(context.scale);
    return { shape: tool.shape, origin: gesture.origin, direction: gesture.direction, size: tool.size === undefined ? DEFAULT_TEMPLATE_CELLS * whole.unitsPerCell : tool.size, width: tool.width, colour: tool.colour };
  };

  /** The mark a finished draw gesture made, or null when the hand drew nothing worth keeping. */
  const markOf = (gesture, context) => {
    const tool = toolOf(context);
    const points = gesture.shape === 'stroke' ? Kit.line.simplify(gesture.points, TUNING.strokeTolerance) : gesture.points;
    const hasLength = points.length >= 2 && Kit.line.length(points) >= TUNING.strokeSpacing;
    return hasLength ? { kind: gesture.shape, colour: tool.colour, width: tool.width, layer: tool.layer, points } : null;
  };

  /** What a gesture asks for when the hand lifts, by kind. Each returns { state, intents }; the gesture is over either way. */
  const ENDS = {
    press: (state, _input, context) => tapped(state, Kit.boardCamera.toBoard(context.camera, context.viewport, state.gesture.start), state.gesture, context, true),
    spent: (state) => done(state),
    secondary: (state, _input, context) => done(state, contextPressedAt(state.gesture.start, state.gesture.pointerType, context)),
    pan: (state) => done(state),
    piece: (state, _input, context) => {
      const gesture = state.gesture, to = gesture.path[gesture.path.length - 1];
      if (isSameCell(to, gesture.from)) return done(state, [{ type: 'pieceChosen', id: gesture.id }]);
      return done(state, [{ type: 'pieceMoved', id: gesture.id, from: gesture.from, to, path: gesture.path, distance: pathDistance(gesture.path, context.scale, tilingOfContext(context)).distance }]);
    },
    ruler: (state, _input, context) => {
      const ruler = { points: [...state.ruler.points, state.ruler.hover], hover: null, isOpen: false };
      return done({ ...state, ruler }, [rulerIntent('rulerEnded', ruler, context)]);
    },
    draw: (state, _input, context) => {
      const mark = markOf(state.gesture, context);
      return done(state, mark ? [{ type: 'markAdded', mark }] : []);
    },
    erase: (state) => done(state, state.gesture.ids.length ? [{ type: 'marksErased', ids: state.gesture.ids }] : []),
    template: (state, _input, context) => {
      const template = templateOf(state.gesture, context);
      return done(state, [{ type: 'templatePlaced', shape: template.shape, origin: template.origin, direction: template.direction, size: template.size, width: template.width, colour: template.colour, cells: templateCells(template, context.scale, tilingOfContext(context)) }]);
    },
    fog: (state, _input, context) => done(state, [{ type: 'fogPainted', cells: state.gesture.cells, reveal: toolOf(context).reveal !== false }]),
  };

  /** The other finger of a pinch: the pointer that is not this one. */
  const otherPointer = (pointers, pointerId) => Object.keys(pointers).map(Number).find((id) => id !== pointerId);

  /** What each key act does. Each returns { state, intents }. */
  const KEY_ACTS = {
    tap: (state, input, context) => {
      const tool = toolOf(context);
      if (input.pieceId && tool.id === 'select') return done(state, [{ type: 'pieceChosen', id: input.pieceId }]);
      const cursor = state.cursor || cursorStart(input, context);
      return tapped({ ...state, cursor }, centreOf(cursor, tilingOfContext(context)), { alt: false, shift: input.shift === true }, context);
    },
    contextPress: (state, input, context) => {
      if (KEYS[input.key].needsShift && input.shift !== true) return done(state);
      const tiling = tilingOfContext(context);
      const focused = input.pieceId ? (context.pieces || []).find((candidate) => candidate.id === input.pieceId) : null;
      const cursor = focused ? state.cursor : state.cursor || cursorStart(input, context);
      const point = focused ? pieceCentre(focused, tiling) : centreOf(cursor, tiling);
      // The cell's middle is a point no wider than the cell, so only a disc or a door that fills the cell can answer there.
      /** @type {ContextTarget|null} */
      const target = focused ? { kind: 'piece', id: focused.id } : contextTargetAt(point, context, 0, 'mouse');
      if (!target) return done(state);
      return done({ ...state, cursor }, [contextIntent(target, point, Kit.boardCamera.toScreen(context.camera, context.viewport, point), 'key')]);
    },
    // Everything in hand is put away at once: what the hand is doing, a ruler, the cell cursor, and the choice of a piece.
    putAway: (state, _input, context) => {
      const hadRuler = !!state.ruler;
      const intents = [...(hadRuler ? [rulerIntent('rulerEnded', { points: [], hover: null }, context)] : []), ...(context.selected ? [{ type: 'pieceChosen', id: null }] : [])];
      return done({ ...state, gesture: state.gesture ? { kind: 'spent', pointerId: state.gesture.pointerId } : null, ruler: null, cursor: null }, intents);
    },
    zoomIn: (state, _input, context) => done(state, [cameraIntent(Kit.boardCamera.zoomedAt(context.camera, context.viewport, Kit.boardCamera.focusOf(context.viewport), TUNING.keyZoomFactor, context.zoomLimits), context, 'key')]),
    zoomOut: (state, _input, context) => done(state, [cameraIntent(Kit.boardCamera.zoomedAt(context.camera, context.viewport, Kit.boardCamera.focusOf(context.viewport), 1 / TUNING.keyZoomFactor, context.zoomLimits), context, 'key')]),
    fit: (state, _input, context) => done(state, [cameraIntent(Kit.boardCamera.fit(context.board, context.viewport, context.zoomLimits, context.seen), context, 'fit')]),
  };

  /** Where a keyboard cursor starts: on the focused piece, else the chosen piece, else the cell the camera looks at. */
  const cursorStart = (input, context) => {
    const piece = (context.pieces || []).find((candidate) => candidate.id === input.pieceId) || (context.pieces || []).find((candidate) => candidate.id === context.selected);
    const cell = piece ? { x: Math.round(piece.x), y: Math.round(piece.y) } : cellAt(context.camera, tilingOfContext(context));
    return { x: Kit.math.clamp(cell.x, 0, context.board.w - 1), y: Kit.math.clamp(cell.y, 0, context.board.h - 1) };
  };

  /** An arrow key: pan with shift, move the focused piece when it may be moved, else walk the cell cursor. */
  const arrowPressed = (state, input, context, step) => {
    if (input.shift) {
      const open = Kit.boardCamera.opening(context.viewport);
      // Panning is in the hand's sense (the board follows a drag), so looking right drags the board left.
      return done(state, [cameraIntent(Kit.boardCamera.panned(context.camera, -step.x * open.width * TUNING.keyPanShare, -step.y * open.height * TUNING.keyPanShare), context, 'key')]);
    }
    const piece = input.pieceId ? (context.pieces || []).find((candidate) => candidate.id === input.pieceId) : null;
    if (piece && mayMove(context.can, piece.id)) {
      const size = sizeOf(piece), from = { x: Math.round(piece.x), y: Math.round(piece.y) };
      const to = { x: Kit.math.clamp(from.x + step.x, 0, context.board.w - size), y: Kit.math.clamp(from.y + step.y, 0, context.board.h - size) };
      return done(state, isSameCell(from, to) ? [] : [{ type: 'pieceMoved', id: piece.id, from, to, path: [from, to], distance: pathDistance([from, to], context.scale, tilingOfContext(context)).distance }]);
    }
    const start = state.cursor || cursorStart(input, context);
    const cursor = { x: Kit.math.clamp(start.x + step.x, 0, context.board.w - 1), y: Kit.math.clamp(start.y + step.y, 0, context.board.h - 1) };
    const camera = Kit.boardCamera.revealed(context.camera, context.viewport, centreOf(cursor, tilingOfContext(context)));
    const follow = Kit.boardCamera.isSame(camera, context.camera) ? [] : [cameraIntent(camera, context, 'key')];
    const ruler = state.ruler && state.ruler.isOpen ? { ...state.ruler, hover: snap(centreOf(cursor, tilingOfContext(context)), toolOf(context).snap, tilingOfContext(context)) } : state.ruler;
    return done({ ...state, cursor, ruler }, [{ type: 'cellFocused', x: cursor.x, y: cursor.y }, ...follow]);
  };

  /** What each kind of input does. Each returns { state, intents }. */
  const INPUTS = {
    down: (state, input, context) => {
      const pointers = { ...state.pointers, [input.pointerId]: pixelOf(input) };
      const count = Object.keys(pointers).length;
      if (count === 2) return done({ ...state, pointers, gesture: { kind: 'pinch' } });
      if (count > 2) return done({ ...state, pointers });
      // A ruler left on show from the last measure is put away by the next press; one being laid by taps stays.
      const ruler = state.ruler && state.ruler.isOpen ? state.ruler : null;
      // The middle button pans at once. The secondary one waits, as a press does: still, it is a context press; moved past the slop, a pan.
      const gesture = input.button === 1 ? { kind: 'pan', pointerId: input.pointerId, last: pixelOf(input) } : input.button === 2 ? { kind: 'secondary', pointerId: input.pointerId, start: pixelOf(input), pointerType: input.pointerType || 'mouse' } : gestureStarted(input, context);
      // A control click is a primary press of a mouse that the browser follows with a contextmenu event: the press is kept to be told so (see `contextmenu`).
      const isControlClick = input.control === true && (input.button || 0) === 0 && (input.pointerType || 'mouse') === 'mouse' && gesture.kind === 'press';
      return done({ ...state, pointers, gesture: isControlClick ? { ...gesture, control: true } : gesture, ruler });
    },
    move: (state, input, context) => {
      const isHeld = isRow(state.pointers, input.pointerId);
      if (!isHeld) return hovered(state, input, context);
      const pointers = { ...state.pointers, [input.pointerId]: pixelOf(input) };
      const gesture = state.gesture;
      if (gesture && gesture.kind === 'pinch') {
        const other = otherPointer(state.pointers, input.pointerId);
        if (other === undefined) return done({ ...state, pointers });
        const camera = Kit.boardCamera.pinched(context.camera, context.viewport, [state.pointers[input.pointerId], state.pointers[other]], [pixelOf(input), state.pointers[other]], context.zoomLimits);
        return done({ ...state, pointers }, [cameraIntent(camera, context, 'zoom')]);
      }
      if (!gesture || gesture.pointerId !== input.pointerId) return done({ ...state, pointers });
      return FOLLOWS[gesture.kind]({ ...state, pointers }, input, context);
    },
    up: (state, input, context) => {
      const pointers = { ...state.pointers };
      delete pointers[input.pointerId];
      const gesture = state.gesture;
      if (gesture && gesture.kind === 'pinch') {
        // The finger left on the glass goes on as a pan from where it is, so the board does not jump.
        const left = Object.keys(pointers).map(Number)[0];
        return done({ ...state, pointers, gesture: left === undefined ? null : { kind: 'pan', pointerId: left, last: pointers[left] } });
      }
      if (!gesture || gesture.pointerId !== input.pointerId) return done({ ...state, pointers });
      const ended = ENDS[gesture.kind](state, input, context);
      return done({ ...ended.state, pointers, gesture: null }, ended.intents);
    },
    cancel: (state, input) => {
      const pointers = { ...state.pointers };
      delete pointers[input.pointerId];
      return done({ ...state, pointers, gesture: null });
    },
    leave: (state) => done({ ...state, hover: null }, [...(state.hover ? [{ type: 'pieceHovered', id: null }] : []), { type: 'pointerMoved', point: null }]),
    wheel: (state, input, context) => {
      const rate = input.ctrl ? TUNING.pinchZoomRate : TUNING.wheelZoomRate;
      const camera = Kit.boardCamera.zoomedAt(context.camera, context.viewport, pixelOf(input), Math.exp(-(input.deltaY || 0) * rate), context.zoomLimits);
      return done(state, [cameraIntent(camera, context, 'zoom')]);
    },
    key: (state, input, context) => {
      const row = isRow(KEYS, input.key) ? KEYS[input.key] : null;
      if (!row) return done(state);
      return row.step ? arrowPressed(state, input, context, row.step) : KEY_ACTS[row.act](state, input, context);
    },
    // The browser's contextmenu event, after a control click's press: the press, if it has not moved past the slop, was a right click.
    contextmenu: (state, input, context) => {
      const gesture = state.gesture;
      if (!gesture || gesture.kind !== 'press' || gesture.control !== true) return done(state);
      const moved = Math.hypot((input.x || 0) - gesture.start.x, (input.y || 0) - gesture.start.y);
      if (moved > TUNING.slop[gesture.pointerType]) return done(state);
      return done({ ...state, gesture: { kind: 'spent', pointerId: gesture.pointerId } }, contextPressedAt(gesture.start, gesture.pointerType, context));
    },
    tick: (state, input, context) => {
      const gesture = state.gesture;
      const isHeldLong = !!gesture && gesture.kind === 'press' && (input.time || 0) - gesture.time >= TUNING.longPressMs;
      if (!isHeldLong) return done(state);
      // Held on a piece, a door or a thing, a press asks for its menu (whoever the person is); held on open ground, it points.
      const menu = contextPressedAt(gesture.start, gesture.pointerType, context);
      // A finger or pen on open ground asks for a menu too when the page says so (a phone has no right button); a mouse has one, so it keeps pointing.
      const isMenuOnGround = checkedLongPressOnGround(context.longPressOnGround) === 'menu' && gesture.pointerType !== 'mouse';
      if (menu.length && (isMenuOnGround || isThingTarget(menu[0].target, context))) return done({ ...state, gesture: { kind: 'spent', pointerId: gesture.pointerId } }, menu);
      const intents = pingIntents(Kit.boardCamera.toBoard(context.camera, context.viewport, gesture.start), gesture.shift, context);
      // A long press that may not ping is still a press: it goes on waiting to be a tap or a drag.
      return intents.length ? done({ ...state, gesture: { kind: 'spent', pointerId: gesture.pointerId } }, intents) : done(state);
    },
  };

  /** A pointer moving with nothing pressed: which piece it is over, the end of a ruler being laid, and where it points. */
  const hovered = (state, input, context) => {
    const point = pointOf(input, context);
    const piece = pieceAt(context.pieces || [], point, context.isUnder, tilingOfContext(context));
    const hover = piece ? piece.id : null;
    const ruler = state.ruler && state.ruler.isOpen ? { ...state.ruler, hover: snap(point, toolOf(context).snap, tilingOfContext(context)) } : state.ruler;
    const moved = reported({ ...state, hover, ruler }, input, { type: 'pointerMoved', point });
    return done(moved.state, [...(hover !== state.hover ? [{ type: 'pieceHovered', id: hover }] : []), ...moved.intents]);
  };

  /**
   * Feed the machine one input.
   * @param {Object} state            from `initial()` or the last `step`
   * @param {GestureInput} input
   * @param {GestureContext} context
   * @returns {{state: Object, intents: Intent[]}} the next state (the one given is not changed) and what the person
   *   asked for, in order. A `cameraChanged` intent carries the whole next camera, already held to the board
   * @throws when the input's type is not one of GestureInput's
   * @complexity O(1) for most inputs; a move over pieces or marks is O(pieces log pieces) or O(points of the marks),
   *   a stroke O(points so far) for the copy, a fog brush O(cells painted so far x brush)
   * @example
   * let hand = Kit.boardGestures.initial();
   * const { state, intents } = Kit.boardGestures.step(hand, { type: 'wheel', x: 400, y: 300, deltaY: -120 }, context);
   * hand = state; // intents[0] is { type: 'cameraChanged', x, y, zoom, reason: 'zoom' }
   */
  const step = (state, input, context) => {
    const handle = isRow(INPUTS, input.type) ? INPUTS[input.type] : null;
    checkedLongPressOnGround(context.longPressOnGround);
    if (!handle) throw new Error('Kit.boardGestures.step: unknown input type "' + input.type + '" (known: ' + Object.keys(INPUTS).join(', ') + ')');
    return handle(state, input, context);
  };

  /**
   * What a dragged piece has used of its reach and has left, in words, when the page handed reach for it. The
   * reach read here is what the board was handed less every cell its viewer has not seen (kit/ui/board.js hands
   * Kit.boardPicture.seenOverlays), so a cell in the fog is never worded as one that can be reached.
   */
  const reachWords = (gesture, context) => {
    const reach = context.overlays && context.overlays.reach;
    const whole = scaleOf(context.scale), to = gesture.path[gesture.path.length - 1];
    const walked = pathDistance(gesture.path, context.scale, tilingOfContext(context));
    if (!reach || (reach.pieceId && reach.pieceId !== gesture.id)) return { label: walked.label, isOutOfReach: false };
    const cell = reach.cells.find((candidate) => isSameCell(candidate, to));
    if (!cell) return { label: walked.label, isOutOfReach: !isSameCell(to, gesture.from) };
    const left = typeof reach.budget === 'number' ? ', ' + Kit.boardGeometry.rounded(Math.max(0, reach.budget - cell.cost)) + ' ' + whole.unitName + ' left' : '';
    return { label: cell.cost + ' ' + whole.unitName + left, isOutOfReach: false };
  };

  /**
   * Is there anything in hand that the put-away key (Escape) would put away: a press, drag, stroke or other
   * gesture under way, a ruler laid or being laid, or a chosen piece? When there is not, the key is not the
   * board's, and the page that holds the board must still hear it (a dialog closes on it). A cell cursor is the
   * view's to know (it is shown only while the keyboard is in use), so the view adds that itself.
   * @param {{gesture: (Object|null), ruler: (Object|null)}} state  as `initial` and `step` give it
   * @param {{selected?: (string|null)}} context
   * @returns {boolean}
   */
  const holds = (state, context) => (!!state.gesture && state.gesture.kind !== 'spent') || !!state.ruler || !!context.selected;

  /**
   * What the hand is doing right now, for the view to draw: nothing here has been asked for yet.
   * @param {Object} state            from `step`
   * @param {GestureContext} context
   * @returns {{drag: ({id: string, x: number, y: number, centre?: Point, to: Cell, path: Cell[], label: string, isOutOfReach: boolean}|null),
   *   ruler: ({points: Point[], isOpen: boolean}|null), stroke: (Object|null), erasedIds: string[], template: (Object|null),
   *   fog: ({cells: Cell[], reveal: boolean}|null), cursor: (Cell|null), hover: (string|null), isPanning: boolean}}
   *   drag: the piece held, where its top left is (in cells, following the hand; on hexagons the cell it is over, with
   *   `centre`, the drawn middle that follows the hand), the cell it would land on, the cells crossed and the words for the distance; ruler: its points with the hand's end; stroke: the mark being
   *   drawn; erasedIds: marks the eraser has taken; template: the template being aimed; fog: cells under the brush
   * @complexity O(what the gesture holds)
   */
  const preview = (state, context) => {
    const gesture = state.gesture || { kind: 'none' };
    const tool = toolOf(context);
    return {
      drag: gesture.kind === 'piece' ? { id: gesture.id, x: gesture.at.x, y: gesture.at.y, ...(gesture.centre ? { centre: gesture.centre } : {}), to: gesture.path[gesture.path.length - 1], path: gesture.path, ...reachWords(gesture, context) } : null,
      ruler: state.ruler ? { points: state.ruler.hover ? [...state.ruler.points, state.ruler.hover] : state.ruler.points, isOpen: state.ruler.isOpen } : null,
      stroke: gesture.kind === 'draw' ? { kind: gesture.shape, points: gesture.points, colour: tool.colour, width: tool.width, layer: tool.layer } : null,
      erasedIds: gesture.kind === 'erase' ? gesture.ids : [],
      template: gesture.kind === 'template' ? templateOf(gesture, context) : null,
      fog: gesture.kind === 'fog' ? { cells: gesture.cells, reveal: tool.reveal !== false } : null,
      cursor: state.cursor,
      hover: state.hover,
      isPanning: gesture.kind === 'pan' || gesture.kind === 'pinch',
    };
  };

  /**
   * Is a press waiting to become a tap, a drag or a long press? While it is, the view sends a `tick` once
   * TUNING.longPressMs has passed.
   * @param {Object} state
   * @returns {boolean}
   */
  const isPressing = (state) => !!state.gesture && state.gesture.kind === 'press';

  Kit.boardGestures = { LONG_PRESS_ON_GROUND, checkedLongPressOnGround, TUNING, TOOLS, KEYS, initial, step, preview, isPressing, holds, toolOf };
})();
