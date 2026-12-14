/**
 * Kit ui board: a 2D tabletop board a page mounts. Plain data in, what the person did out.
 *
 * Owns:  `Kit.ui.Board`: the element (two canvases for ground and fog, a third for pools of light, a fourth for
 *        regions that has no pixels while no region is handed in, and the pieces above them as real buttons a
 *        keyboard and a screen reader reach), its size and pixel density,
 *        the camera it shows, turning pointer, wheel and key events into rows for Kit.boardGestures (the context press's `client` pixels
 *        are added here, the one thing the pure machine cannot know; a tap beside a
 *        piece drawn smaller than pieceLeastPress, 44 px by default, chooses it, while no piece is chosen), the short
 *        local previews (a dragged piece, a mark or a move until the page answers), following a ping that pulls
 *        views, and when to repaint.
 * Does not own: any rule (who may do what arrives as `can`; what is seen arrives as `light`), what the picture
 *        holds (kit/board-picture.js), how it is painted (kit/board-draw.js), what a gesture means
 *        (kit/board-gestures.js), the tool rail (kit/ui/board-tools.js), or a network.
 *
 * Any prop may be a plain value or a signal. The board changes nothing it is handed: a move, a mark, a door is
 * an event the page answers by handing in new data.
 *
 * @layer presentation
 * @needs core theme ui ui/core board-camera board-geometry board-picture board-gestures board-draw
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, useRef, useEffect, useSignal } = Kit.ui;
  const { toScreen, toBoard, fit, held, cellsInView, centredOn, between, isSame, opening, tilingOf } = Kit.boardCamera;
  const { isRow, sizeOf, scaleOf, mayMove, PIECE_FILL, NAME_BOX } = Kit.boardGeometry;
  const { PIECE_EFFECT, PING, TABLES, tablesFor, detailFor, overlayShapes, seenOverlays, pieceRows, effectRows, regionRows, areaRows, areasOfOverlays, regionWords, cellLabel, seenRange, lookGlows, lookOf, isSeen } = Kit.boardPicture;
  const { TUNING, KEYS, initial, step, preview, isPressing, holds, toolOf } = Kit.boardGestures;
  const { BOARD_TOKEN_DEFAULTS, PROPS, palette, paint, channelsOf } = Kit.boardDraw;
  /**
   * The tables a product may add rows to, by the prop that carries its rows: the picture's (drawn states,
   * terrain looks, figures, passing effects, region looks) and the painter's objects. Each is the kit's rows
   * with the product's laid over them (Kit.boardPicture.tablesFor): handing a few rows never loses the kit's.
   */
  const KIT_TABLES = { ...TABLES, objectPainters: PROPS };

  /** The props that are data (each may be a signal). The `on...` props are callbacks and are passed as they are. */
  const DATA_PROPS = ['board', 'light', 'scale', 'art', 'showGrid', 'gridMajorEvery', 'pieces', 'selected', 'overlays', 'areas', 'areaLooks', 'veils', 'gridStrength', 'marks', 'rulers', 'pings', 'cursors', 'glows', 'effects', 'effectLooks', 'regions', 'regionLooks', 'ambient', 'palette', 'figures', 'fitTo', 'namePlaces', 'tool', 'can', 'viewer', 'camera', 'insets', 'label', 'terrainLooks', 'pieceStates', 'objectPainters', 'showFiguresFrom', 'vignette', 'namesShow', 'namesKey', 'layers', 'zoomLimits', 'pieceLeastPress', 'longPressOnGround', 'class'];
  /** The callback each intent of Kit.boardGestures is delivered to, beside `onIntent` which gets them all. */
  const INTENT_HANDLERS = {
    pieceMoved: 'onPieceMoved', pieceChosen: 'onPieceChosen', pieceHovered: 'onPieceHovered', cellChosen: 'onCellChosen', cellFocused: 'onCellFocused',
    doorToggled: 'onDoorToggled', lightPressed: 'onLightPressed', rulerChanged: 'onRulerChanged', rulerEnded: 'onRulerEnded', pinged: 'onPinged', contextPressed: 'onContextPressed', markAdded: 'onMarkAdded',
    marksErased: 'onMarksErased', templatePlaced: 'onTemplatePlaced', fogPainted: 'onFogPainted', cameraChanged: 'onCameraChanged', pointerMoved: 'onPointerMoved',
  };
  /** Which named layers each canvas holds, lowest first. The pieces are elements between `regions` and `over`. */
  const CANVAS_LAYERS = { under: ['ground', 'art', 'grid', 'walls', 'overlays', 'fog', 'veils', 'marks'], light: ['light'], regions: ['regions'], over: ['pieces', 'regionLabels', 'effects'] };
  /**
   * The canvases whose picture moves with the board. A pan copies such a canvas onto itself, shifted, and paints only the strips the
   * shift uncovered (Kit.boardDraw.paintPanned). The top canvas is not one: it holds the vignette, which stays with the screen.
   */
  const SHIFTED_CANVASES = ['under', 'light', 'regions'];
  /** The canvas that has pixels only while a page hands regions in: most boards (every player's) never do. */
  const REGIONS_CANVAS = 'regions';
  const EVERY_CANVAS = Object.keys(CANVAS_LAYERS);
  /**
   * The canvases a change of each data prop repaints. A prop with no row repaints none (the pieces are
   * elements, and are drawn again by the render itself): someone else's moving cursor repaints the effects
   * and never the ground.
   * @type {Object<string, string[]>}
   */
  const PROP_CANVASES = {
    board: EVERY_CANVAS, light: EVERY_CANVAS, layers: EVERY_CANVAS, palette: EVERY_CANVAS, terrainLooks: ['under', 'light'], objectPainters: ['under'], art: ['under'], showGrid: ['under'], gridMajorEvery: ['under'], vignette: ['over'], overlays: ['under', 'over'], areas: ['under'], areaLooks: ['under'], veils: ['under'], gridStrength: ['under'], marks: ['under'],
    // A piece's aura is painted under it; the dark between pools of light is part of the fog, which also trims the pools.
    // A region's fill is cleared round each piece, and its label chip keeps clear of the pieces (drawn on 'over', above them): both follow a move.
    pieces: ['under', REGIONS_CANVAS, 'over'], pieceStates: ['under'], glows: ['under', 'light'], ambient: ['under', 'light'], regions: [REGIONS_CANVAS, 'over'], regionLooks: [REGIONS_CANVAS, 'over'],
    scale: ['under', 'over'], tool: ['under', 'over'], rulers: ['over'], pings: ['over'], cursors: ['over'], effects: ['over'], effectLooks: ['over'],
  };
  /** Names are placed again each time a cell grows or shrinks by this many CSS pixels: a label's size against the cells changes with the zoom. */
  const NAME_STEP_PIXELS = 4;
  /**
   * The opening names are kept in is taken to this share of a cell: finer than a name's own estimate of its width
   * is worth (Kit.boardGeometry.NAME_BOX), and coarse enough that a view nudged by a rounding error places no name again.
   */
  const NAME_OPENING_GRAIN = 0.05;
  /**
   * A foe's notched ring: teeth standing out from the rim of its token, in the foe's colour, so a foe is told from a friend by shape and not by colour alone
   * (a page sets `--piece-teeth` in a pieceStates row to turn them on). Every length scales with the token.
   *   teeth           how many teeth stand round the rim: six to eight read as a notched ring; fewer look like a star, more like a cog
   *   toothShare      the share of each tooth's step round the rim that is tooth (the rest is notch): near half, so tooth and notch are as wide as each other
   *   reachShare      how far a tooth stands past the rim, as a share of the token's width, where there is room
   *   leastPixels     but at least this many CSS pixels, so a tooth does not shrink to a speck at a fitted zoom (until it would pass `mostShare`)
   *   mostShare       and never more than this share of the token's width, so a small token is not buried in its own teeth
   *   edgePixels      width of the dark line round the teeth, CSS pixels: what keeps them apart from the ground in grey, as a pale floor and a dark one both lie beside it
   *   edge            that line's colour
   *   whiteShare      percent of white mixed into the foe's colour for the teeth: a lighter tooth stands out from the ground in grey where the colour alone is as dark as the floor
   */
  const TOOTH_LOOK = { teeth: 8, toothShare: 0.5, reachShare: 0.12, leastPixels: 4, mostShare: 0.3, edgePixels: 1, edge: 'rgba(0, 0, 0, 0.9)', whiteShare: 25 };
  /**
   * The mark on the ground under the creature whose turn it is: a soft ring and a small still chevron over it, in the turn colour (`--board-turn`, read in
   * `--piece-turn-colour`), and one ripple when the turn begins. None of it loops.
   *   ringPixels      width of the ring, CSS pixels
   *   gapPixels       how far outside the token (and its notched ring) the ring lies, CSS pixels: clear of the chosen ring, which lies closer in
   *   glowPixels      blur of the soft light round the ring, CSS pixels
   *   edgePixels, edge  a dark hairline each side of the ring, so it reads on pale floor as well as dark: its width in CSS pixels and its colour
   *   ringShare       percent of the turn colour in the ring itself (the glow is half of it again): soft, not a hard line
   *   chevronPixels   the chevron's side, CSS pixels
   *   rippleMs        how long the one ripple at the start of a turn runs
   *   rippleFromScale, rippleToScale   the ripple's ring grows from the first to the second, as a multiple of the turn ring
   *   rippleAlpha     how opaque the ripple starts; it fades to nothing
   */
  const TURN_LOOK = { ringPixels: 3, gapPixels: 9, glowPixels: 9, edgePixels: 1, edge: 'rgba(0, 0, 0, 0.4)', ringShare: 70, chevronPixels: 8, rippleMs: 600, rippleFromScale: 0.92, rippleToScale: 1.9, rippleAlpha: 0.85 };
  /**
   * The ring of the chosen piece: solid, in the focus colour, with a soft glow, and one short scale-in when it appears. It does not turn.
   *   ringPixels   width, CSS pixels
   *   gapPixels    how far outside the token (and its notched ring) it lies, CSS pixels
   *   glowPixels   blur of the glow, CSS pixels
   *   glowShare    percent of the focus colour in the glow
   *   scaleInMs    how long the one scale-in runs
   *   scaleFrom    the ring starts at this multiple of its size
   */
  const CHOSEN_LOOK = { ringPixels: 2, gapPixels: 3, glowPixels: 8, glowShare: 55, scaleInMs: 150, scaleFrom: 0.88 };
  /** How far past a piece's rim, in cells, a target's cell centre may be and the piece still count as aimed at: rounding only. */
  const TARGET_ON_PIECE_SLACK = 1e-6;
  /** The key that shows every name while it is held, when the page names none (`props.namesKey`): an event's `key`. */
  const DEFAULT_NAMES_KEY = 'Alt';
  /**
   * How the part of a token's ring that health has lost, and the part it has kept, are drawn. The ring is the token's side colour; the lost part is
   * darkened by laying this shade over it, and the kept part is lightened (only on a piece being attended to) by mixing this share of white into it.
   *   lostShade       the colour laid over the lost part of the ring: near black, so it reads on a ring of any hue and without colour
   *   keptWhiteShare  percent of white mixed into the ring's colour over the kept part: enough to read as lit beside the lost part, not so much that the side's hue is lost
   */
  const HEALTH_LOOK = { lostShade: 'rgba(8, 6, 5, 0.78)', keptWhiteShare: 42 };
  /** Times, in milliseconds. */
  const TIMING = {
    /** A move, a mark or an erasure the person just made is shown this long while the page has not yet answered; then it is taken to be refused. */
    pendingMs: 1500,
    /** A view pulled by a ping, or sent somewhere by the page, glides this long. */
    glideMs: 420,
    /** A piece handed in at a new place slides there this long. */
    slideMs: 170,
    /** A ping older than this when it is first handed in does not pull the view: it is history, not a call. */
    freshPingMs: 1500,
    /** The ground is painted this long after a new target's reticle has settled, so the last frame drawn is the settled one, not one that was a frame short. */
    reticleSettleMs: 50,
    /**
     * A pan shifts a canvas by whole device pixels, so what it shows can be up to half a pixel from where the board is. This long
     * after the last such frame the canvases are painted afresh at the camera's own place. Long enough that a hand still moving is
     * never interrupted by it, short enough that a view at rest is exact before it is looked at.
     */
    panSettleMs: 120,
  };
  /** A pan frame is as exact as a whole paint when the board is within this many device pixels of where the shift put it (rounding in the arithmetic, nothing a person could see). */
  const PAN_EXACT_PIXELS = 0.001;
  /** The most device pixels a CSS pixel is drawn at: beyond 3 a phone pays for sharpness nobody sees. */
  const MOST_PIXEL_RATIO = 3;
  /** Wheel travel reported in lines, as pixels a line. */
  const WHEEL_LINE_PIXELS = 16;
  /** WheelEvent.deltaMode values: travel counted in lines, and in pages. */
  const WHEEL_IN_LINES = 1;
  const WHEEL_IN_PAGES = 2;

  /** The class on the document's root while a pointer is down on a board: nothing on the page can then be selected. */
  const NO_SELECT_CLASS = 'ui-board-pointer-down';
  /** How many boards of the page have a pointer down on them: the class stays on until the last lets go. */
  let boardsPressed = 0;
  css(Kit.theme.defaultsCss(BOARD_TOKEN_DEFAULTS));
  css('.' + NO_SELECT_CLASS + ', .' + NO_SELECT_CLASS + ' * { user-select: none !important; -webkit-user-select: none !important; }');
  css(`
    .ui-board { position: relative; width: 100%; height: 100%; overflow: hidden; background: var(--board-void); color: var(--board-ink); font-family: var(--body);
      touch-action: none; user-select: none; -webkit-user-select: none; outline: none; cursor: default; isolation: isolate; }
    .ui-board:focus-visible::after { content: ''; position: absolute; inset: 0; border: 2px solid var(--board-accent); pointer-events: none; }
    .ui-board[data-tool="pan"], .ui-board[data-hover="movable"] { cursor: grab; }
    .ui-board[data-tool="ruler"], .ui-board[data-tool="draw"], .ui-board[data-tool="template"], .ui-board[data-tool="fog"], .ui-board[data-tool="ping"] { cursor: crosshair; }
    .ui-board[data-tool="erase"] { cursor: cell; }
    .ui-board[data-panning], .ui-board[data-dragging] { cursor: grabbing; }
    .ui-board-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .ui-board-light { mix-blend-mode: screen; }
    .ui-board-pieces { position: absolute; left: 0; top: 0; width: 0; height: 0; }
    .ui-board-piece { --piece-unit: calc(var(--piece-span) * var(--board-cell)); --piece-d: calc(var(--piece-unit) * var(--piece-fill)); --piece-ring-room: calc(var(--tooth-reach) * var(--piece-teeth-room, 0)); --piece-turn-colour: var(--board-turn);
      --tooth-reach: max(calc(var(--piece-d) * ${TOOTH_LOOK.reachShare}), min(${TOOTH_LOOK.leastPixels}px, calc(var(--piece-d) * ${TOOTH_LOOK.mostShare}))); position: absolute; left: calc(var(--piece-x) * var(--board-cell)); top: calc(var(--piece-y) * var(--board-cell));
      width: calc(var(--piece-unit) * var(--piece-fill)); height: calc(var(--piece-unit) * var(--piece-fill));
      padding: 0; border: 0; background: none; border-radius: 50%; opacity: var(--piece-opacity, 1); cursor: inherit; -webkit-tap-highlight-color: transparent;
      transform: translate(-50%, -50%) translateY(var(--piece-lift, 0px)) scale(var(--piece-scale, 1)); transition: transform 0.12s ease-out; }
    .ui-board-piece.is-ghost { pointer-events: none; z-index: 0; }
    .ui-board-piece:focus-visible { outline: 2px solid var(--board-ink); outline-offset: calc(var(--piece-unit) * 0.1); }
    /* A foe's notched ring: teeth in the foe's colour, cut out of a child (::before) by a ring (radial) crossed with the wedges of the teeth (conic), and outlined by a dark line on this box (a filter is
       drawn before a mask on the same box, so a line drawn there would be cut away). The ring starts a pixel inside the rim so no hairline of ground shows between them. */
    .ui-board-piece-teeth { --tooth-count: ${TOOTH_LOOK.teeth}; --tooth-share: ${TOOTH_LOOK.toothShare}; --tooth-angle: calc(360deg * var(--tooth-share) / var(--tooth-count));
      --tooth-from: calc(var(--piece-d) / 2 - 1px); --tooth-to: calc(var(--piece-d) / 2 + var(--tooth-reach));
      display: var(--piece-teeth, none); position: absolute; inset: calc(-1 * var(--tooth-reach)); pointer-events: none; filter: drop-shadow(${TOOTH_LOOK.edgePixels}px 0 0 ${TOOTH_LOOK.edge}) drop-shadow(-${TOOTH_LOOK.edgePixels}px 0 0 ${TOOTH_LOOK.edge}) drop-shadow(0 ${TOOTH_LOOK.edgePixels}px 0 ${TOOTH_LOOK.edge}) drop-shadow(0 -${TOOTH_LOOK.edgePixels}px 0 ${TOOTH_LOOK.edge}); }
    .ui-board-piece-teeth::before { content: ''; position: absolute; inset: 0; background: color-mix(in srgb, var(--piece-colour) ${100 - TOOTH_LOOK.whiteShare}%, white);
      -webkit-mask-image: radial-gradient(circle closest-side, transparent var(--tooth-from), #000 var(--tooth-from), #000 var(--tooth-to), transparent var(--tooth-to)), repeating-conic-gradient(from calc(var(--tooth-angle) / -2), #000 0 var(--tooth-angle), transparent 0 calc(360deg / var(--tooth-count)));
      mask-image: radial-gradient(circle closest-side, transparent var(--tooth-from), #000 var(--tooth-from), #000 var(--tooth-to), transparent var(--tooth-to)), repeating-conic-gradient(from calc(var(--tooth-angle) / -2), #000 0 var(--tooth-angle), transparent 0 calc(360deg / var(--tooth-count)));
      -webkit-mask-composite: source-in; mask-composite: intersect; }
    /* The turn marker lies under the token. The ring is soft; the chevron over it points down at the token and is still; the ripple is the ring's twin, grown and faded once when the marker first shows (a display change restarts it). */
    .ui-board-piece-turn { display: var(--piece-turn, none); position: absolute; inset: calc(-1 * (var(--piece-ring-room) + ${TURN_LOOK.gapPixels}px)); border-radius: 50%; pointer-events: none;
      border: ${TURN_LOOK.ringPixels}px solid color-mix(in srgb, var(--piece-turn-colour) ${TURN_LOOK.ringShare}%, transparent);
      box-shadow: 0 0 0 ${TURN_LOOK.edgePixels}px ${TURN_LOOK.edge}, inset 0 0 0 ${TURN_LOOK.edgePixels}px ${TURN_LOOK.edge}, 0 0 ${TURN_LOOK.glowPixels}px color-mix(in srgb, var(--piece-turn-colour) ${TURN_LOOK.ringShare / 2}%, transparent), inset 0 0 ${TURN_LOOK.glowPixels}px color-mix(in srgb, var(--piece-turn-colour) ${TURN_LOOK.ringShare / 2}%, transparent); }
    .ui-board-piece-turn::before { content: ''; position: absolute; left: 50%; top: calc(${-TURN_LOOK.chevronPixels}px - ${TURN_LOOK.ringPixels}px / 2); width: ${TURN_LOOK.chevronPixels}px; height: ${TURN_LOOK.chevronPixels}px;
      border: solid var(--piece-turn-colour); border-width: 0 ${TURN_LOOK.ringPixels}px ${TURN_LOOK.ringPixels}px 0; transform: translate(-50%, 35%) rotate(45deg); filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.7)); }
    .ui-board-piece-turn::after { content: ''; position: absolute; inset: -${TURN_LOOK.ringPixels}px; border: ${TURN_LOOK.ringPixels}px solid var(--piece-turn-colour); border-radius: 50%; opacity: 0;
      filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.55)); animation: ui-board-ripple ${TURN_LOOK.rippleMs}ms ease-out 1 both; }
    @keyframes ui-board-ripple { from { transform: scale(${TURN_LOOK.rippleFromScale}); opacity: ${TURN_LOOK.rippleAlpha}; } to { transform: scale(${TURN_LOOK.rippleToScale}); opacity: 0; } }
    .ui-board-piece-disc { position: absolute; inset: 0; border-radius: 50%; background: var(--board-piece-rim); filter: var(--piece-filter, none);
      box-shadow: 0 calc(var(--piece-unit) * 0.09) calc(var(--piece-unit) * 0.1) rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(0, 0, 0, 0.5); }
    .ui-board-piece-face { position: absolute; inset: 3%; border-radius: 50%; overflow: hidden; display: grid; place-items: center;
      border: max(2px, calc(var(--piece-unit) * 0.05)) var(--piece-ring-style, solid) var(--piece-colour);
      background: radial-gradient(circle at 50% 30%, color-mix(in srgb, var(--piece-colour) 40%, var(--board-piece)), color-mix(in srgb, var(--piece-colour) 9%, var(--board-piece)) 82%); }
    .ui-board-piece-face::after { content: ''; position: absolute; inset: 0; border-radius: 50%; pointer-events: none;
      background: radial-gradient(circle at 34% 22%, rgba(255, 255, 255, 0.3), transparent 46%), radial-gradient(circle at 50% 118%, rgba(0, 0, 0, 0.5), transparent 62%); }
    .ui-board-piece-face img { width: 100%; height: 100%; object-fit: cover; -webkit-user-drag: none; }
    .ui-board-piece-face svg { width: 72%; height: 72%; fill: color-mix(in srgb, var(--piece-colour) 24%, var(--board-ink)); filter: drop-shadow(0 calc(var(--piece-unit) * 0.025) calc(var(--piece-unit) * 0.02) rgba(0, 0, 0, 0.75)); }
    .ui-board-piece-glyph { font: 700 calc(var(--piece-unit) * 0.4) var(--display); line-height: 1; color: color-mix(in srgb, var(--piece-colour) 24%, var(--board-ink)); text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8); }
    /* Health is two arcs of the token's one ring: the same box and border width as the face's, masked to a sector from the top. The lost part is darkened (below full health, at rest too);
       the kept part is lightened (only on a piece being attended to). --health-share is 0 to 1. */
    .ui-board-piece-health { position: absolute; inset: 3%; border-radius: 50%; pointer-events: none; border: max(2px, calc(var(--piece-unit) * 0.05)) solid transparent; }
    .ui-board-piece-health.is-lost { border-color: ${HEALTH_LOOK.lostShade};
      -webkit-mask-image: conic-gradient(from calc(var(--health-share) * 360deg), #000 calc((1 - var(--health-share)) * 360deg), transparent 0);
      mask-image: conic-gradient(from calc(var(--health-share) * 360deg), #000 calc((1 - var(--health-share)) * 360deg), transparent 0); }
    .ui-board-piece-health.is-kept { border-color: color-mix(in srgb, var(--piece-colour) ${100 - HEALTH_LOOK.keptWhiteShare}%, white);
      -webkit-mask-image: conic-gradient(#000 calc(var(--health-share) * 360deg), transparent 0);
      mask-image: conic-gradient(#000 calc(var(--health-share) * 360deg), transparent 0); }
    /* The chosen ring: solid, the focus colour, a soft glow, and one scale-in (it does not turn). */
    .ui-board-piece-chosen { position: absolute; inset: calc(-1 * (var(--piece-ring-room) + ${CHOSEN_LOOK.gapPixels}px)); border-radius: 50%; pointer-events: none; border: ${CHOSEN_LOOK.ringPixels}px solid var(--board-accent);
      box-shadow: 0 0 ${CHOSEN_LOOK.glowPixels}px color-mix(in srgb, var(--board-accent) ${CHOSEN_LOOK.glowShare}%, transparent); animation: ui-board-chosen-in ${CHOSEN_LOOK.scaleInMs}ms ease-out 1 both; }
    @keyframes ui-board-chosen-in { from { transform: scale(${CHOSEN_LOOK.scaleFrom}); opacity: 0; } to { transform: scale(1); opacity: 1; } }
    .ui-board-piece.is-selected { --piece-lift: calc(var(--board-cell) * -0.05); z-index: 2; }
    .ui-board-piece.is-dragging { --piece-lift: calc(var(--board-cell) * -0.12); --piece-scale: 1.08; z-index: 3; transition: none; }
    .ui-board-piece.is-dragging .ui-board-piece-disc { box-shadow: 0 calc(var(--piece-unit) * 0.22) calc(var(--piece-unit) * 0.2) rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(0, 0, 0, 0.5); }
    .ui-board-piece.is-under { z-index: 0; }
    .ui-board-piece-facing { position: absolute; inset: -9%; pointer-events: none; }
    .ui-board-piece-facing::after { content: ''; position: absolute; right: -5%; top: 50%; width: 15%; height: 15%; background: var(--piece-colour); transform: translateY(-50%) rotate(45deg); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6); }
    .ui-board-piece-mark { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none; font: 700 calc(var(--piece-unit) * 0.6) var(--display); line-height: 1; color: var(--board-danger); text-shadow: 0 1px 3px #000; }
    .ui-board-piece-badges { position: absolute; top: -8%; right: -12%; display: flex; gap: 1px; pointer-events: none; }
    .ui-board-piece-badges span { display: grid; place-items: center; width: max(14px, calc(var(--board-cell) * 0.32)); height: max(14px, calc(var(--board-cell) * 0.32)); border-radius: 50%;
      font: 700 max(8px, calc(var(--board-cell) * 0.19)) var(--body); line-height: 1; color: var(--board-ink); background: var(--badge-colour, var(--board-label)); box-shadow: 0 0 0 1.5px var(--board-piece-rim), 0 1px 3px rgba(0, 0, 0, 0.6); }
    .ui-board-piece-name { position: absolute; left: 50%; top: calc(50% + var(--piece-unit) * ${NAME_BOX.reach}); transform: translateX(-50%); pointer-events: none; white-space: nowrap; display: flex; align-items: baseline;
      /* The plate is as wide as what it says. Where there is no room whole the layout sets --name-cells, and the name gives way first: the words of a state and the figures never do. */
      max-width: calc(var(--board-cell) * var(--name-cells));
      padding: 0.12em 0.62em 0.2em; border-radius: 99px; font: 600 clamp(${NAME_BOX.font.least}px, calc(var(--board-cell) * ${NAME_BOX.font.share}), ${NAME_BOX.font.most}px) var(--body); letter-spacing: 0.01em; color: var(--board-ink);
      background: color-mix(in srgb, var(--board-label) 93%, transparent); box-shadow: 0 0 0 1px var(--piece-colour), 0 2px 6px rgba(0, 0, 0, 0.55); }
    .ui-board-piece-who { font-weight: inherit; min-width: 0; max-width: calc(var(--board-cell) * ${NAME_BOX.mostCells}); overflow: hidden; text-overflow: ellipsis; }
    .ui-board-piece-name i, .ui-board-piece-name em { flex: none; }
    /* At rest a plate shows only the words a state gives (hidden, last seen); the name is on intent (is-named), and figures only on a board whose page asked for them (data-figures). */
    .ui-board-piece:not(.is-named, .has-words) .ui-board-piece-name { display: none; }
    .ui-board-piece:not(.is-named) .ui-board-piece-who { display: none; }
    .ui-board-piece:not(.is-named) .ui-board-piece-name i { margin-left: 0; }
    .ui-board:not([data-figures]) .ui-board-piece-name em, .ui-board-piece:not(.is-named) .ui-board-piece-name em { display: none; }
    .ui-board-piece-name em { font-style: normal; font-weight: 500; opacity: 0.7; margin-left: 0.45em; font-variant-numeric: tabular-nums; }
    .ui-board:not([data-roomy]) .ui-board-piece:not(.is-selected, .is-hovered, .is-tapped, :focus-visible) .ui-board-piece-name em { display: none; }
    .ui-board-piece-name i { font-style: normal; font-weight: 500; opacity: 0.8; margin-left: 0.45em; }
    .ui-board-piece.is-name-above .ui-board-piece-name { top: auto; bottom: calc(50% + var(--piece-unit) * ${NAME_BOX.reach}); }
    .ui-board-piece.is-name-right .ui-board-piece-name { left: calc(50% + var(--piece-unit) * ${NAME_BOX.reach}); top: 50%; transform: translateY(-50%); }
    .ui-board-piece.is-name-left .ui-board-piece-name { left: auto; right: calc(50% + var(--piece-unit) * ${NAME_BOX.reach}); top: 50%; transform: translateY(-50%); }
    .ui-board-piece.is-name-held:not(.is-selected, .is-hovered, .is-attended, :focus-visible) .ui-board-piece-name { display: none; }
    .ui-board-piece.is-selected .ui-board-piece-name { box-shadow: 0 0 0 1.5px var(--board-accent), 0 2px 6px rgba(0, 0, 0, 0.55); }
    .ui-board[data-detail="plain"] .ui-board-piece:not(.is-selected, .is-hovered, :focus-visible) .ui-board-piece-name,
    .ui-board[data-detail="flat"] .ui-board-piece-name, .ui-board[data-detail="flat"] .ui-board-piece-badges, .ui-board[data-detail="flat"] .ui-board-piece-chosen, .ui-board[data-detail="flat"] .ui-board-piece-face > * { display: none; }
    .ui-board-piece.is-hovered, .ui-board-piece:focus-visible { z-index: 2; }
    @media (prefers-reduced-motion: reduce) { .ui-board-piece-chosen, .ui-board-piece-turn::after { animation: none; } .ui-board-piece { transition: none; } }
    /* Reduced motion (above) turns every one-off motion off: the chosen ring's scale-in, the turn ripple and the glide of a piece. The ring and the chevron stay, still.
       (A comment may not stand before an at-rule here: the low-specificity pass reads it as part of the rule's head.) */
  `, { lowSpecificity: true });

  /**
   * A colour the board was handed, for CSS: a key of the page's palette, else a token by name, else any CSS
   * colour as it stands; nothing handed is the plain ring.
   * @param {string|undefined} colour
   * @param {Object<string, string>} [named]  the page's palette: key -> CSS colour
   * @returns {string}
   */
  const cssColour = (colour, named = {}) => {
    if (!colour) return 'var(--board-piece-ring)';
    if (isRow(named, colour)) return named[colour];
    return colour.startsWith('--') ? 'var(' + colour + ')' : colour;
  };

  /** The inline style of a piece: where it stands, how large, its colour, and what its states set. */
  const pieceStyle = (row, named) => {
    const own = { '--piece-x': row.x, '--piece-y': row.y, '--piece-span': row.span, '--piece-colour': cssColour(row.piece.colour, named), ...(row.nameCells ? { '--name-cells': row.nameCells } : {}) };
    return Object.entries({ ...own, ...row.vars }).map(([name, value]) => name + ': ' + value).join('; ');
  };

  /**
   * What is drawn on a piece's face: its own picture, else its glyph, else the row of the figures table for
   * what it is (a portrait, or a drawn figure in the piece's colour), else the first letter of its name.
   */
  const pieceFace = (piece, figures) => {
    const figure = piece.figure && isRow(figures, piece.figure) ? figures[piece.figure] : null;
    const picture = piece.picture || (figure && typeof figure === 'object' ? figure.picture : null);
    if (picture) return html`<img src=${picture} alt="" draggable=${false} />`;
    if (piece.glyph) return html`<span class="ui-board-piece-glyph">${piece.glyph}</span>`;
    if (typeof figure === 'string') return html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d=${figure} fill-rule="evenodd" /></svg>`;
    return html`<span class="ui-board-piece-glyph">${(piece.name || '?').slice(0, 1)}</span>`;
  };

  /** The ring of the chosen piece (CHOSEN_LOOK): drawn by the style sheet, on the piece that is chosen and no other. */
  const pieceChosenRing = (row) => (row.isSelected ? html`<span class="ui-board-piece-chosen" aria-hidden="true"></span>` : null);
  /**
   * The health of a piece as arcs of its one ring, from what the page handed (`piece.bar`, 0 to 1): the lost part darkened when below full, the kept
   * part lightened when the piece is attended to (Kit.boardPicture.revealOf). A piece handed no bar gets none.
   * @param {{piece: {bar?: number}}} row
   * @param {{lost: boolean, kept: boolean}} reveal
   */
  const pieceHealth = (row, reveal) => {
    if (typeof row.piece.bar !== 'number') return null;
    const style = '--health-share: ' + Kit.math.clamp(row.piece.bar);
    return html`${reveal.lost ? html`<span class="ui-board-piece-health is-lost" style=${style}></span>` : null}${reveal.kept ? html`<span class="ui-board-piece-health is-kept" style=${style}></span>` : null}`;
  };

  /** One piece: a button, so it takes focus and is named; everything on it is decoration. */
  const Piece = ({ row, isDragging, isHovered, isTapped, reveal, named, figures }) => {
    const piece = row.piece;
    // The ghost of a path (A9): the piece's own face at its end, faint, with nothing to press or read.
    if (row.isGhost) return html`<span class="ui-board-piece is-ghost" data-ghost=${row.id} aria-hidden="true" style=${pieceStyle(row, named)}><span class="ui-board-piece-disc"><span class="ui-board-piece-face">${pieceFace(piece, figures)}</span></span></span>`;
    const facing = typeof piece.facing === 'number' ? html`<span class="ui-board-piece-facing" style=${'transform: rotate(' + piece.facing + 'rad)'}></span>` : null;
    const badge = (row) => html`<span style=${row.colour ? '--badge-colour: ' + cssColour(row.colour, named) : ''} title=${row.label}>${row.icon}</span>`;
    const badges = (piece.badges || []).length ? html`<span class="ui-board-piece-badges" aria-hidden="true">${piece.badges.map(badge)}</span>` : null;
    // Words that say what state it is in (or the page's own note) always show; figures show where there is room.
    const words = row.words.map((text) => html`<i>${text}</i>`);
    const asides = [piece.barLabel, piece.elevation].filter(Boolean).map((aside) => html`<em>${aside}</em>`);
    return html`<button type="button" class=${classes('ui-board-piece', 'is-name-' + row.namePlace, row.isSelected && 'is-selected', row.isUnder && 'is-under', isDragging && 'is-dragging', isHovered && 'is-hovered', isTapped && 'is-tapped', reveal.attended && 'is-attended', reveal.name && 'is-named', row.words.length > 0 && 'has-words')}
      data-piece=${row.id} aria-label=${row.label} aria-pressed=${row.isSelected ? 'true' : 'false'} style=${pieceStyle(row, named)}>
      <span class="ui-board-piece-turn"></span>
      <span class="ui-board-piece-teeth"></span>
      <span class="ui-board-piece-disc"><span class="ui-board-piece-face">${pieceFace(piece, figures)}</span></span>
      ${pieceHealth(row, reveal)}
      ${pieceChosenRing(row)}
      ${facing}
      ${row.marks.map((mark) => html`<span class="ui-board-piece-mark" aria-hidden="true">${mark}</span>`)}
      ${badges}
      <span class="ui-board-piece-name" aria-hidden="true"><b class="ui-board-piece-who">${piece.name}</b>${words}${asides}</span>
    </button>`;
  };

  /**
   * The working parts of one mounted board: everything that is not markup. One is made per Board and lives as
   * long as it does.
   * @param {function(): void} rerender   asks the component to draw its pieces again
   * @param {function(string): void} say  puts words in the live region, for a screen reader
   * @returns {Object} what the component calls: setProps, attach, detach, afterRender, rows, and what the hand is on
   */
  const createView = (rerender, say) => {
    const local = {
      /** @type {Object<string, *>} */ props: {},
      /** @type {{x: number, y: number, zoom: number}|null} */ camera: null,
      viewport: { width: 0, height: 0, insets: {} },
      gesture: initial(),
      /** @type {Object|null} */ shown: null,
      /** @type {HTMLElement|null} */ root: null,
      /** @type {Object<string, CanvasRenderingContext2D>} */ contexts: {},
      dirty: { under: true, light: true, regions: true, over: true },
      /** Is a canvas stale only because the camera moved without zooming? Then it may be shifted instead of painted again. */
      panOnly: { under: false, light: false, regions: false, over: false },
      /**
       * What each canvas shows, as it was last painted: where the board's corner lay (CSS pixels), the zoom, the view's size, the screen's
       * density and the canvas's own pixels. A pan is a shift of a canvas only while all of these still hold.
       * @type {Object<string, {origin: {x: number, y: number}, zoom: number, width: number, height: number, pixelRatio: number, pixelsWide: number, pixelsHigh: number}>}
       */
      painted: {},
      /** @type {*} */ panSettleTimer: 0,
      frameId: 0,
      /** @type {*} */ pressTimer: 0,
      pressFrame: 0,
      /** @type {Object|null} the press the long-press timer is running for, as the gesture machine holds it */ armedPress: null,
      /** @type {*} */ pendingTimer: 0,
      /** @type {Map<string, {x: number, y: number, fromX: number, fromY: number}>} */ pendingMoves: new Map(),
      /** @type {Array<Object>} */ pendingMarks: [],
      /** @type {string[]} */ hiddenMarkIds: [],
      /** @type {Map<string, HTMLImageElement>} */ images: new Map(),
      /** @type {Map<string, number>} */ pingTimes: new Map(),
      /** When each target (by its cell, 'x,y') was first shown: its reticle scales in once from then. @type {Map<string, number>} */ targetTimes: new Map(),
      /** @type {Map<string, number>} */ effectTimes: new Map(),
      /** @type {{key: Array<*>, rows: Array<Object>}|null} */ rows: null,
      /** @type {{key: Array<*>, value: Object}|null} */ seenOverlays: null,
      /** @type {{key: Array<*>, rows: Array<Object>}|null} */ regionRows: null,
      /** @type {{key: Array<*>, value: Object<string, Object<string, *>>}|null} */ tables: null,
      /** The outline of each set of cells handed in as a region, kept for as long as the page keeps the array. @type {WeakMap<Array<Object>, Array<Array<{x: number, y: number}>>>} */ outlines: new WeakMap(),
      /** The two outlines of each band, by the array of the inner area's cells and then the band's own: kept for as long as the page keeps both arrays. @type {WeakMap<Array<Object>, WeakMap<Array<Object>, {fill: Array<Array<Object>>, edge: Array<Array<Object>>}>>} */ bands: new WeakMap(),
      /** The grid those outlines were made for. @type {Object|null} */ outlineTiling: null,
      /** The overlays as they are drawn, worked out once for the overlays, scale, board and light handed in. @type {{key: Array<*>, value: Object}|null} */ drawnOverlays: null,
      /** The areas as they are drawn, worked out once for what they are made of. @type {{key: Array<*>, rows: Array<Object>}|null} */ areaRows: null,
      /** Has this board put the page's "nothing can be selected" class on, for a pointer that is down on it? */
      holdsSelection: false,
      /** The cell size names are placed for, in steps of NAME_STEP_PIXELS; 0 while names are not shown. */
      nameStep: 0,
      /** The opening names are kept in, in cells, as it was when the view last came to rest; null before the first view. @type {{x0: number, y0: number, x1: number, y1: number}|null} */
      nameOpening: null,
      /** Is the view the fit, untouched by the hand since? Then a new size or new panels fit it again. */
      isFitted: false,
      isTakingProps: false,
      /** @type {{board: Object, light: *, looks: Object, glows: Array<Object>}|null} */ groundGlows: null,
      /** @type {Map<string, {x: number, y: number}>} */ places: new Map(),
      /** @type {{from: Object, to: Object, start: number, reason: string}|null} */ glide: null,
      /** @type {Object|null} */ palette: null,
      /** @type {{board: Object, light: *, range: Object}|null} */ seen: null,
      fogChannels: [0, 0, 0],
      fontFamily: 'sans-serif',
      pixelRatio: 1,
      isStill: false,
      isKeyboard: false,
      /** @type {string|null} */ hoverId: null,
      /** The piece a touch pointer last tapped, until another piece or the ground is tapped: a phone has no hover and no held key. */
      /** @type {string|null} */ tappedId: null,
      /** Is the key that shows every name down (`props.namesKey`)? */
      isNamesKeyDown: false,
      keys: { under: '', over: '' },
      stats: { underMs: 0, lightMs: 0, regionsMs: 0, overMs: 0, underPaints: 0, lightPaints: 0, regionsPaints: 0, overPaints: 0, paints: 0, panPaints: 0, underPanPixels: 0, lightPanPixels: 0, regionsPanPixels: 0 },
      /** @type {Array<function(): void>} */ disposers: [],
    };

    const boardOf = () => local.props.board;
    /** The tables in force: the kit's rows with this board's laid over them, made again only when one of those props changes. */
    const tablesOf = () => {
      const key = Object.keys(KIT_TABLES).map((name) => local.props[name]);
      if (!local.tables || local.tables.key.some((part, index) => part !== key[index])) local.tables = { key, value: tablesFor(local.props, KIT_TABLES) };
      return local.tables.value;
    };
    const statesOf = () => tablesOf().pieceStates;
    /** Say on the element whether names carry their figures at this zoom: the style sheet shows or hides them by it. */
    const showFigures = () => {
      if (!local.root) return;
      // data-figures: the page asked for figures on names at all; data-roomy: this zoom is one where they show on every name.
      local.root.toggleAttribute('data-figures', Number.isFinite(roomyFrom()));
      if (local.camera) local.root.toggleAttribute('data-roomy', local.camera.zoom >= roomyFrom());
    };
    /** The cell size from which a name carries its figures: the page's; a page that names none has no figures on its names (Infinity). */
    const roomyFrom = () => (typeof local.props.showFiguresFrom === 'number' ? local.props.showFiguresFrom : Infinity);
    /** Which of the three ways names are shown the page chose: a value that is none of them is the default. */
    const namesModeOf = () => (Kit.boardPicture.NAMES_SHOW.includes(local.props.namesShow) ? local.props.namesShow : Kit.boardPicture.DEFAULT_NAMES_SHOW);
    /** Is the creature standing on this row's cell aimed at: is a target of the page's overlays on it? */
    const isTargeted = (row) => {
      const targets = (local.props.overlays && local.props.overlays.targets) || [];
      const tiling = boardOf() ? tilingOf(boardOf()) : undefined;
      return targets.some((target) => {
        const centre = Kit.boardGeometry.centreOf({ x: target.x, y: target.y }, tiling);
        return Math.hypot(centre.x - row.x, centre.y - row.y) <= row.span / 2 + TARGET_ON_PIECE_SLACK;
      });
    };
    /** Is it this creature's turn: in a state of the page named 'turn', or the one the page's reach belongs to? */
    const isActing = (row) => row.stateIds.includes('turn') || (!!local.props.overlays && !!local.props.overlays.reach && local.props.overlays.reach.pieceId === row.id);
    /** What a piece shows on its ring and its plate, from how it is being attended to (Kit.boardPicture.revealOf). */
    const revealOf = (row) => {
      const share = typeof row.piece.bar === 'number' ? Kit.math.clamp(row.piece.bar) : null;
      return Kit.boardPicture.revealOf({
        mode: namesModeOf(), isHovered: row.id === local.hoverId, isTapped: row.id === local.tappedId, isChosen: row.isSelected,
        isActing: isActing(row), isTargeted: isTargeted(row), isKeyHeld: local.isNamesKeyDown, share,
      });
    };
    const isUnder = (piece) => (piece.states || []).some((id) => statesOf()[id] && statesOf()[id].under === true);
    /** The cells "fit" shows: what this viewer has seen, worked out once for each board and light handed in; null (the whole board) when the page asks for that. */
    const seenOf = () => {
      if (local.props.fitTo === 'board') return null;
      const memo = local.seen;
      if (memo && memo.board === boardOf() && memo.light === local.props.light) return memo.range;
      local.seen = { board: boardOf(), light: local.props.light, range: seenRange(boardOf(), local.props.light) };
      return local.seen.range;
    };
    /** The camera that fits what this viewer has seen of the board (all of it, for someone who sees all), in the part no panel covers. */
    const fitted = () => fit(boardOf(), local.viewport, local.props.zoomLimits, seenOf());
    const nameOf = (id) => ((local.props.pieces || []).find((piece) => piece.id === id) || { name: 'Piece' }).name;

    /** The pieces as they are shown: a move just made stands until the page answers, a dragged piece follows the hand. */
    const shownPieces = () => {
      const drag = local.shown && local.shown.drag;
      return (local.props.pieces || []).map((piece) => {
        if (drag && drag.id === piece.id) return { ...piece, x: drag.x, y: drag.y, ...(drag.centre ? { centre: drag.centre } : {}) };
        const pending = local.pendingMoves.get(piece.id);
        return pending ? { ...piece, x: pending.x, y: pending.y } : piece;
      });
    };

    /** The pieces as the hand finds them: where they are shown, but for the one being dragged, which the machine itself follows. */
    const heldPieces = () =>
      (local.props.pieces || []).map((piece) => {
        const pending = local.pendingMoves.get(piece.id);
        return pending ? { ...piece, x: pending.x, y: pending.y } : piece;
      });

    /**
     * The overlays the hand is told of: what the page handed in less every cell this viewer has not seen, so a
     * drag never words a cell in the fog as one in reach. Kept until the overlays, the board or the light change.
     */
    const overlaysOf = () => {
      const key = [local.props.overlays, boardOf(), local.props.light];
      const kept = local.seenOverlays;
      if (kept && key.every((part, index) => part === kept.key[index])) return kept.value;
      local.seenOverlays = { key, value: seenOverlays(local.props.overlays, boardOf(), local.props.light) };
      return local.seenOverlays.value;
    };

    /**
     * Where each name label lies, for a tool that picks pieces by their names (`tool.picksNames`). With any
     * other tool a label is ground and nothing is listed.
     */
    const namesOf = () => {
      const picksNames = !!local.props.tool && local.props.tool.picksNames === true;
      return picksNames ? rows().filter((row) => row.nameBox).map((row) => ({ id: row.id, ...row.nameBox })) : [];
    };

    /** A region's outline: worked out once for each array of cells, so a region that did not change costs nothing when another does. A board on another grid has other outlines, so they are made again. */
    const outlineOf = (cells) => {
      const tiling = tilingOf(boardOf());
      if (local.outlineTiling !== tiling) {
        local.outlines = new WeakMap();
        local.bands = new WeakMap();
        local.outlineTiling = tiling;
      }
      // Looked up on the kit at the moment it is wanted, so a test that counts the outlines worked out sees every one.
      if (!local.outlines.has(cells)) local.outlines.set(cells, Kit.boardGeometry.outline(cells, tiling));
      return local.outlines.get(cells);
    };
    /** A band's outlines: worked out once for each pair of arrays of cells, as a region's outline is. */
    const bandOf = (inner, own) => {
      outlineOf(inner);
      if (!local.bands.has(inner)) local.bands.set(inner, new WeakMap());
      const ofInner = local.bands.get(inner);
      if (!ofInner.has(own)) ofInner.set(own, Kit.boardGeometry.bandOutlines(inner, own, local.outlineTiling));
      return ofInner.get(own);
    };
    /**
     * What the overlay layer draws, worked out once for the overlays, the scale, the board and the light handed in: a pan or a zoom
     * draws the same shapes again and walks none of their cells.
     */
    const overlayDrawnOf = () => {
      const key = [local.props.overlays, local.props.scale, boardOf(), local.props.light];
      const kept = local.drawnOverlays;
      if (kept && key.every((part, index) => part === kept.key[index])) return kept.value;
      local.drawnOverlays = { key, value: overlayShapes(local.props.overlays, local.props.scale, { board: boardOf(), light: local.props.light }) };
      return local.drawnOverlays.value;
    };
    /**
     * The areas the board draws: the reach the overlays hand in, as an area of the move kind. Each is outlined once, for as long as the
     * page keeps the array of its cells, so painting it again walks no cell.
     */
    const areasOf = () => {
      const overlay = overlayDrawnOf();
      const key = [overlay, local.props.areas, tablesOf().areaLooks, tilingOf(boardOf())];
      const kept = local.areaRows;
      if (kept && key.every((part, index) => part === kept.key[index])) return kept.rows;
      const options = { looks: tablesOf().areaLooks, outlineOf, bandOf, tiling: tilingOf(boardOf()) };
      local.areaRows = { key, rows: areaRows([...areasOfOverlays(overlay), ...(local.props.areas || [])], options) };
      return local.areaRows.rows;
    };
    /** The rows of the region layer, worked out once for each list of regions and table of looks handed in. */
    const regionsOf = () => {
      const key = [local.props.regions, local.props.regionLooks, tilingOf(boardOf())];
      if (local.regionRows && local.regionRows.key.every((part, index) => part === key[index])) return local.regionRows.rows;
      local.regionRows = { key, rows: regionRows(local.props.regions, { looks: tablesOf().regionLooks, outlineOf, tiling: tilingOf(boardOf()) }) };
      return local.regionRows.rows;
    };
    /** The rows of the pieces that are on the board: all but a path's ghost, which has no name, no disc the regions keep clear of and no effects. */
    const solidRows = () => rows().filter((row) => !row.isGhost);
    /** Each piece's disc, its middle and radius in cells: what the regions leave clear round. Nothing while no region is handed in. */
    const pieceDiscs = () => (regionsOf().length ? solidRows().map((row) => ({ x: row.x, y: row.y, radius: (row.span * PIECE_FILL) / 2 })) : []);
    /** What a region's label chip keeps clear of, as boxes in cells: each piece's disc and its name. Nothing while no region is handed in. */
    const regionBlocks = () =>
      pieceDiscs().flatMap((disc, index) => {
        const box = { x0: disc.x - disc.radius, y0: disc.y - disc.radius, x1: disc.x + disc.radius, y1: disc.y + disc.radius };
        const name = solidRows()[index].nameBox;
        return name ? [box, name] : [box];
      });

    /** What Kit.boardGestures reads: the board as it stands. */
    const contextOf = () => ({
      camera: local.camera,
      viewport: local.viewport,
      board: boardOf(),
      pieces: heldPieces(),
      marks: local.props.marks,
      tool: local.props.tool,
      can: local.props.can,
      viewer: local.props.viewer,
      scale: local.props.scale,
      selected: local.props.selected,
      overlays: overlaysOf(),
      names: namesOf(),
      isUnder,
      zoomLimits: local.props.zoomLimits,
      pieceLeastPress: local.props.pieceLeastPress,
      longPressOnGround: local.props.longPressOnGround,
      lights: pressableLightsOf(),
      seen: seenOf(),
    });

    /** Ask for a repaint of some canvases on the next frame. */
    const invalidate = (...names) => {
      names.forEach((name) => {
        local.dirty[name] = true;
        local.panOnly[name] = false;
      });
      if (!local.frameId && local.root) local.frameId = requestAnimationFrame(frame);
    };
    const invalidateAll = () => invalidate(...EVERY_CANVAS);

    /**
     * How far the board has moved on a canvas since the canvas was painted, in whole device pixels, when that is all that has changed
     * (the zoom, the view's size, the density and the canvas's pixels are as they were); else null.
     * @param {string} name  a key of CANVAS_LAYERS
     * @returns {{dx: number, dy: number, origin: {x: number, y: number}}|null}  `origin`: where the board's corner then lies on the canvas, CSS pixels
     * @complexity O(1)
     */
    const panShiftOf = (name) => {
      const record = local.painted[name], canvas = local.contexts[name] && local.contexts[name].canvas;
      if (!record || !local.camera || !canvas || !canvas.width) return null;
      const { viewport, camera, pixelRatio } = local;
      const isUnchanged = record.zoom === camera.zoom && record.width === viewport.width && record.height === viewport.height && record.pixelRatio === pixelRatio && record.pixelsWide === canvas.width && record.pixelsHigh === canvas.height;
      if (!isUnchanged) return null;
      const corner = toScreen(camera, viewport, { x: 0, y: 0 });
      const dx = Math.round((corner.x - record.origin.x) * pixelRatio), dy = Math.round((corner.y - record.origin.y) * pixelRatio);
      return { dx, dy, origin: { x: record.origin.x + dx / pixelRatio, y: record.origin.y + dy / pixelRatio } };
    };

    /** The camera moved: a canvas that only has to follow the board is shifted on the next frame; any other is painted again. */
    const invalidateForCamera = () => {
      const shifted = EVERY_CANVAS.filter((name) => panShiftOf(name));
      shifted.forEach((name) => {
        if (!local.dirty[name]) local.panOnly[name] = true;
        local.dirty[name] = true;
      });
      invalidate(...EVERY_CANVAS.filter((name) => !shifted.includes(name)));
    };

    /**
     * Keep names inside the opening (the part of the board's box no panel covers, and so the screen's edges too)
     * as it is once the view is at rest. While a hand pans or pinches, or a glide runs, the names keep the
     * places they had: placing them again each step would restyle every piece on every frame of a pan, which
     * the board never does. The opening is taken in cells, rounded to NAME_OPENING_GRAIN, so a view that comes
     * back to rest where it was places nothing again.
     * @complexity O(1) when the opening is unchanged; else one placing of every name, O(n * places * k) (Kit.boardGeometry.namePlaces), and a render of the pieces
     */
    const settleNameOpening = () => {
      if (!local.root || !local.camera || !local.viewport.width) return;
      if (local.glide || (local.shown && local.shown.isPanning)) return;
      const open = opening(local.viewport);
      const from = toBoard(local.camera, local.viewport, { x: open.x, y: open.y }), to = toBoard(local.camera, local.viewport, { x: open.x + open.width, y: open.y + open.height });
      const grain = (value) => Math.round(value / NAME_OPENING_GRAIN) * NAME_OPENING_GRAIN;
      const next = { x0: grain(from.x), y0: grain(from.y), x1: grain(to.x), y1: grain(to.y) };
      const last = local.nameOpening;
      if (last && last.x0 === next.x0 && last.y0 === next.y0 && last.x1 === next.x1 && last.y1 === next.y1) return;
      local.nameOpening = next;
      // While props are being taken the render that brought them draws the pieces itself.
      if (!local.isTakingProps) rerender();
    };

    /** Put the camera on the page: the size of a cell, where the board's corner is, how much detail the pieces show. */
    const applyCamera = () => {
      if (!local.root || !local.camera) return;
      const origin = toScreen(local.camera, local.viewport, { x: 0, y: 0 });
      local.root.style.setProperty('--board-cell', local.camera.zoom + 'px');
      local.root.dataset.detail = detailFor(local.camera.zoom);
      showFigures();
      const nameStep = detailFor(local.camera.zoom) === 'full' ? Math.max(1, Math.round(local.camera.zoom / NAME_STEP_PIXELS)) : 0;
      if (nameStep !== local.nameStep) {
        local.nameStep = nameStep;
        // While props are being taken the render that brought them draws the pieces itself.
        if (!local.isTakingProps) rerender();
      }
      const layer = /** @type {HTMLElement} */ (local.root.querySelector('.ui-board-pieces'));
      layer.style.transform = 'translate(' + origin.x + 'px, ' + origin.y + 'px)';
      settleNameOpening();
      invalidateForCamera();
    };

    /** Deliver an intent: to `onIntent`, and to its own callback without the `type`. */
    const emit = (intent) => {
      const { onIntent } = local.props, handler = local.props[INTENT_HANDLERS[intent.type]];
      if (onIntent) onIntent(intent);
      if (!handler) return;
      const { type: _type, ...detail } = intent;
      handler(detail);
    };

    /** Move the camera, keep it on the board, and say so. */
    const moveCamera = (camera, reason) => {
      const next = held(camera, boardOf(), local.props.zoomLimits);
      local.isFitted = reason === 'fit';
      if (local.camera && isSame(next, local.camera)) return;
      local.camera = next;
      applyCamera();
      emit({ type: 'cameraChanged', ...next, reason });
    };

    /** Glide the camera to another, or jump there when the person asked for stillness. */
    const glideTo = (camera, reason) => {
      // The view is no longer the fit from the moment another place is asked for: new panels arriving before the
      // glide ends must not fit the board again over what the page asked.
      local.isFitted = reason === 'fit';
      const next = held(camera, boardOf(), local.props.zoomLimits);
      if (local.isStill || !local.camera || isSame(next, local.camera)) {
        local.glide = null;
        moveCamera(next, reason);
        return;
      }
      local.glide = { from: local.camera, to: next, start: performance.now(), reason };
      invalidate('over');
    };

    /** Start (or restart) the wait after which unanswered moves, marks and erasures are let go. */
    const holdPending = () => {
      clearTimeout(local.pendingTimer);
      local.pendingTimer = setTimeout(() => {
        local.pendingMoves.clear();
        local.pendingMarks = [];
        local.hiddenMarkIds = [];
        invalidate('under', REGIONS_CANVAS);
        rerender();
      }, TIMING.pendingMs);
    };

    /** What the board itself does about an intent before the page hears of it, by type. */
    const LOCAL_EFFECTS = {
      cameraChanged: (intent) => {
        local.glide = null;
        local.isFitted = intent.reason === 'fit';
        local.camera = { x: intent.x, y: intent.y, zoom: intent.zoom };
        applyCamera();
      },
      pieceMoved: (intent) => {
        local.pendingMoves.set(intent.id, { x: intent.to.x, y: intent.to.y, fromX: intent.from.x, fromY: intent.from.y });
        holdPending();
        if (local.isKeyboard) say(nameOf(intent.id) + ' to column ' + (intent.to.x + 1) + ', row ' + (intent.to.y + 1) + '.');
        rerender();
      },
      markAdded: (intent) => {
        local.pendingMarks = [...local.pendingMarks, intent.mark];
        holdPending();
      },
      marksErased: (intent) => {
        local.hiddenMarkIds = [...local.hiddenMarkIds, ...intent.ids];
        holdPending();
      },
      cellFocused: (intent) => say(cellLabel(boardOf(), local.props.light, local.props.pieces || [], intent) + regionWords(local.props.regions, intent)),
      pieceHovered: (intent) => {
        local.hoverId = intent.id;
        rerender();
      },
      rulerEnded: (intent) => {
        if (local.isKeyboard && intent.points.length > 1) say(intent.distance + ' ' + scaleOf(local.props.scale).unitName + '.');
      },
    };

    /** The parts of a preview that change what a canvas shows, as short text: a repaint is asked for only when one differs. */
    const previewKeys = (shown) => {
      const lastOf = (points) => points[points.length - 1];
      return {
        under: JSON.stringify([shown.template && [shown.template.origin, shown.template.direction], shown.fog && shown.fog.cells.length, shown.drag && [shown.drag.to, shown.drag.path.length], shown.stroke && [shown.stroke.points.length, lastOf(shown.stroke.points)], shown.erasedIds]),
        over: JSON.stringify([shown.ruler, shown.drag && [shown.drag.x, shown.drag.y, shown.drag.centre, shown.drag.label], local.isKeyboard && shown.cursor]),
      };
    };

    /**
     * Ask, once a press has been held long enough, whether it is a long press. The clock alone does not decide:
     * the question waits for the next frame, and a browser hands a frame the pointer moves that were waiting
     * before it runs the frame's callbacks. So a drag begun while the page was too busy to hear it move (a
     * long frame, a loaded machine) is heard as a drag first, and is not taken for a press that stayed still.
     *
     * The time is the press's own. A finger never lies quite still, and each tremble inside the slop is a step
     * of the same press: it keeps the timer it was given when it was made, or it would never be a long one.
     */
    const armLongPress = () => {
      const press = isPressing(local.gesture) ? local.gesture.gesture : null;
      if (press && press === local.armedPress) return;
      clearTimeout(local.pressTimer);
      cancelAnimationFrame(local.pressFrame);
      local.armedPress = press;
      if (!press) return;
      const ask = () => input({ type: 'tick', time: performance.now() });
      local.pressTimer = setTimeout(() => (local.pressFrame = requestAnimationFrame(ask)), TUNING.longPressMs + 1);
    };

    /** After a step: refresh the preview, repaint what it changed, arm the long press, and redraw the pieces if a drag moved. */
    const afterStep = () => {
      const before = local.shown, shown = preview(local.gesture, contextOf());
      local.shown = shown;
      const keys = previewKeys(shown);
      if (keys.under !== local.keys.under) invalidate('under');
      if (keys.over !== local.keys.over) invalidate('over');
      local.keys = keys;
      // A pan or pinch that has just ended leaves the view at rest: the names are placed for where it lies.
      if (before && before.isPanning && !shown.isPanning) settleNameOpening();
      armLongPress();
      local.root.toggleAttribute('data-panning', shown.isPanning);
      local.root.toggleAttribute('data-dragging', !!shown.drag);
      const dragKey = (drag) => (drag ? drag.id + ':' + drag.x + ':' + drag.y + (drag.centre ? ':' + drag.centre.x + ':' + drag.centre.y : '') : '');
      if (dragKey(before && before.drag) !== dragKey(shown.drag)) {
        // The regions leave a clear ring round each piece where it is drawn, the dragged one included.
        if (regionsOf().length) invalidate(REGIONS_CANVAS);
        rerender();
      }
    };

    /**
     * A context press with where it was made in the window's own pixels too (`client`): a page places its menu there, and the machine
     * that made the intent knows only the board's box.
     * @param {Object} intent  as the machine gave it
     * @returns {Object} the same, with `client` added to a context press
     */
    const withClient = (intent) => {
      if (intent.type !== 'contextPressed') return intent;
      const box = local.root.getBoundingClientRect();
      return { ...intent, client: { x: box.left + intent.screen.x, y: box.top + intent.screen.y } };
    };

    /**
     * Feed one row to the gesture machine and act on what comes out.
     * @param {Object} row  a Kit.boardGestures input
     * @returns {Array<Object>} the intents it gave
     */
    const input = (row) => {
      if (!local.root || !local.camera || !boardOf()) return [];
      const result = step(local.gesture, row, contextOf());
      local.gesture = result.state;
      result.intents.map(withClient).forEach((intent) => {
        const effect = LOCAL_EFFECTS[intent.type];
        if (effect) effect(intent);
        emit(intent);
      });
      if (row.type === 'up' && row.pointerType === 'touch') noteTap(result.intents);
      afterStep();
      return result.intents;
    };

    /**
     * A touch has no hover and no held key, so a tap is how a person on a phone asks a piece for its name and health: the piece a tap chose
     * keeps them until a tap chooses another piece or the ground. A drag, a pinch and a tap that did something else leave it as it was.
     * @param {Array<Object>} intents  what the tap gave
     */
    const noteTap = (intents) => {
      const chosen = intents.find((intent) => intent.type === 'pieceChosen');
      const onGround = intents.some((intent) => intent.type === 'cellChosen');
      const next = chosen ? chosen.id : onGround ? null : local.tappedId;
      if (next === local.tappedId) return;
      local.tappedId = next;
      rerender();
    };

    /** A pointer event as a gesture row. */
    const pointerRow = (type, event) => {
      const box = local.root.getBoundingClientRect();
      return {
        type,
        pointerId: event.pointerId,
        x: event.clientX - box.left,
        y: event.clientY - box.top,
        button: event.button,
        pointerType: event.pointerType || 'mouse',
        time: event.timeStamp,
        shift: event.shiftKey,
        alt: event.altKey,
        ctrl: event.ctrlKey || event.metaKey,
        // The Control key alone: a Mac's control click is a right click, and a Command click is not.
        control: event.ctrlKey,
      };
    };

    /** Wheel travel in pixels, whatever unit the device reports it in. */
    const wheelPixels = (event) => {
      if (event.deltaMode === WHEEL_IN_LINES) return event.deltaY * WHEEL_LINE_PIXELS;
      if (event.deltaMode === WHEEL_IN_PAGES) return event.deltaY * local.viewport.height;
      return event.deltaY;
    };

    /** The DOM events the board listens to, each turned into a row. */
    const LISTENERS = {
      pointerdown: (event) => {
        local.isKeyboard = false;
        // Capture, so a drag that leaves the board (or crosses a piece) still ends here.
        if (event.isTrusted) local.root.setPointerCapture(event.pointerId);
        input(pointerRow('down', event));
        holdSelection();
      },
      pointermove: (event) => input(pointerRow('move', event)),
      pointerup: (event) => {
        input(pointerRow('up', event));
        holdSelection();
      },
      pointercancel: (event) => {
        input({ type: 'cancel', pointerId: event.pointerId });
        holdSelection();
      },
      // A press that begins on the board never begins a selection of text.
      selectstart: (event) => event.preventDefault(),
      pointerleave: (event) => {
        if (!event.buttons) input({ type: 'leave' });
      },
      // The browser's own menu never opens on the board. A control click's press is told of this event, which is what makes it a right click.
      contextmenu: (event) => {
        event.preventDefault();
        input(pointerRow('contextmenu', event));
      },
      wheel: (event) => {
        event.preventDefault();
        const box = local.root.getBoundingClientRect();
        input({ type: 'wheel', x: event.clientX - box.left, y: event.clientY - box.top, deltaY: wheelPixels(event), ctrl: event.ctrlKey });
      },
      keydown: (event) => {
        if (!isRow(KEYS, event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
        // A key that is the board's only with Shift (F10: the menu key of a keyboard with none) is left to the page without it.
        if (KEYS[event.key].needsShift === true && !event.shiftKey) return;
        const putsAway = KEYS[event.key].act === 'putAway';
        // The put-away key (Escape) is the board's only while the board has something in hand: a gesture, a
        // ruler, a chosen piece, or the cell cursor. With nothing in hand it is left untouched for whatever
        // holds the board (a dialog closes on it); with something, the page must not also act on it.
        if (putsAway && !holds(local.gesture, contextOf()) && !isCursorShown()) return;
        const focused = /** @type {HTMLElement|null} */ (document.activeElement);
        const pieceId = focused && local.root.contains(focused) ? focused.dataset.piece || null : null;
        local.isKeyboard = !putsAway;
        input({ type: 'key', key: event.key, shift: event.shiftKey, pieceId, time: event.timeStamp });
        event.preventDefault();
        if (putsAway) event.stopPropagation();
        invalidate('over');
      },
    };

    /** Is the cell cursor of the keyboard on show? */
    const isCursorShown = () => local.isKeyboard && !!local.gesture.cursor;

    /**
     * While a pointer is down on the board, nothing on the page can be selected: a drag that draws, measures
     * or moves and runs out over a panel beside the board must not select the panel's text. The class is on
     * the document's root (the selection belongs to the page, not to the board) and comes off with the last pointer.
     */
    const holdSelection = () => {
      const isDown = Object.keys(local.gesture.pointers).length > 0;
      if (isDown === local.holdsSelection) return;
      local.holdsSelection = isDown;
      boardsPressed = Math.max(0, boardsPressed + (isDown ? 1 : -1));
      document.documentElement.classList.toggle(NO_SELECT_CLASS, boardsPressed > 0);
    };

    /**
     * Give each canvas its pixels: the element's size at the screen's density. The regions canvas has none
     * while no region is handed in, so a board that never shows one does not hold a fourth screen of pixels.
     */
    const sizeCanvases = () => {
      Object.keys(local.contexts).forEach((name) => {
        const isUsed = name !== REGIONS_CANVAS || regionsOf().length > 0, canvas = local.contexts[name].canvas;
        const wide = isUsed ? Math.round(local.viewport.width * local.pixelRatio) : 0, high = isUsed ? Math.round(local.viewport.height * local.pixelRatio) : 0;
        if (canvas.width === wide && canvas.height === high) return;
        canvas.width = wide;
        canvas.height = high;
      });
    };

    /** Size the canvases to the element, at the screen's pixel density; fit the board the first time. */
    const measure = () => {
      const width = local.root.clientWidth, height = local.root.clientHeight;
      if (!width || !height) return;
      local.pixelRatio = Math.min(MOST_PIXEL_RATIO, window.devicePixelRatio || 1);
      local.viewport = { width, height, insets: local.props.insets || {} };
      sizeCanvases();
      if (!local.camera && boardOf()) {
        local.camera = held(local.props.camera || fitted(), boardOf(), local.props.zoomLimits);
        local.isFitted = !local.props.camera;
      } else if (local.isFitted && boardOf()) {
        // The view is still the fit nobody has moved: a new size (a phone turned, a layout settling) is fitted again.
        moveCamera(fitted(), 'fit');
      }
      applyCamera();
    };

    /** Read the theme off the page: colours for the canvases and the text face. */
    const readTheme = () => {
      if (!local.root) return;
      local.palette = palette(local.root, local.props.palette);
      local.fogChannels = channelsOf(local.palette['--board-fog']);
      local.fontFamily = getComputedStyle(local.root).fontFamily || 'sans-serif';
      invalidateAll();
    };

    /** The map pictures, loaded: a picture not yet loaded is left out and painted when it arrives. */
    const artOf = () =>
      (local.props.art || []).map((layer) => {
        if (!local.images.has(layer.src)) {
          const fresh = new Image();
          fresh.onload = () => invalidate('under');
          fresh.src = layer.src;
          local.images.set(layer.src, fresh);
        }
        const image = local.images.get(layer.src);
        return { ...layer, image: image.complete && image.naturalWidth ? image : null };
      });

    /** The lights the ground itself gives (a brazier, a torch), worked out once for each board, light and looks handed in. */
    const groundGlowsOf = () => {
      const board = boardOf(), light = local.props.light, looks = tablesOf().terrainLooks, kept = local.groundGlows;
      if (!kept || kept.board !== board || kept.light !== light || kept.looks !== looks) local.groundGlows = { board, light, looks, glows: lookGlows(board, light, looks) };
      return local.groundGlows.glows;
    };
    /** Every light on the board: those handed in, then those of the ground. */
    const glowsOf = () => [...(local.props.glows || []), ...groundGlowsOf()];
    /**
     * The lights a press can land on: the rows handed in as `glows` that the page marked `isPressable`. A light of the ground
     * (a brazier's own) is pressed as the cell it stands on, through `isThing`. Off by default, so no other game changes.
     * @complexity O(glows) time and space, each pointer step
     */
    const pressableLightsOf = () => (local.props.glows || []).filter((glow) => glow.isPressable === true && typeof glow.id === 'string');
    /** Rows that pass (pings, effects), each with the moment it began: its own `at`, else when this board first saw it. */
    const begun = (passing, times) => (passing || []).map((row) => (typeof row.at === 'number' ? row : { ...row, at: times.get(row.id) || Date.now() }));
    const pingsOf = () => begun(local.props.pings, local.pingTimes);
    const effectsOf = () => begun(local.props.effects, local.effectTimes);

    /**
     * The ghost of the piece that walks the path in view: its own markup at the path's last cell, in the ghost state. The path's own piece, else the one the reach is of (the page hands a reach only for the piece that walks), else the
     * chosen one; none when there is no path of a step or more, or that piece is not on the board. It has no name and takes no room (Kit.boardPicture.pieceRows).
     */
    const ghostsOf = () => {
      const path = local.props.overlays && local.props.overlays.path ? overlaysOf().path : null;
      if (!path || !Array.isArray(path.cells) || path.cells.length < 2) return [];
      const reach = local.props.overlays.reach;
      const walker = shownPieces().find((piece) => piece.id === (path.piece || (reach && reach.pieceId) || local.props.selected));
      if (!walker) return [];
      const end = path.cells[path.cells.length - 1];
      return [{ id: 'ghost:' + walker.id, x: end.x, y: end.y, size: walker.size, name: walker.name, colour: walker.colour, picture: walker.picture, glyph: walker.glyph, figure: walker.figure, states: ['ghost'] }];
    };

    /**
     * The rows the pieces are drawn from, with each name placed where it covers no neighbour. Worked out once
     * for each state of the board that changes them: a frame, a render and a slide all read the same rows.
     */
    const rows = () => {
      const drag = local.shown && local.shown.drag, board = boardOf(), light = local.props.light, looks = tablesOf().terrainLooks;
      const pending = [...local.pendingMoves].map(([id, move]) => id + ':' + move.x + ':' + move.y).join(' ');
      const key = [local.props.pieces, local.props.selected, local.props.overlays && local.props.overlays.path, local.props.overlays && local.props.overlays.reach && local.props.overlays.reach.pieceId, statesOf(), local.props.scale, board, light, looks, local.props.namePlaces, local.nameStep, roomyFrom(), pending, drag ? drag.id + ':' + drag.x + ':' + drag.y + (drag.centre ? ':' + drag.centre.x + ':' + drag.centre.y : '') : '', local.nameOpening];
      if (local.rows && local.rows.key.every((part, index) => part === key[index])) return local.rows.rows;
      // An object standing on a seen cell is something a name should not lie on.
      const isBlocked = (x, y) => isSeen(board, light, x, y) && !!lookOf(board.get(x, y), looks).look.prop;
      const names = local.nameStep && board ? { cellPixels: local.nameStep * NAME_STEP_PIXELS, isBlocked, withFigures: local.nameStep * NAME_STEP_PIXELS >= roomyFrom(), places: local.props.namePlaces, opening: local.nameOpening || undefined } : null;
      local.rows = { key, rows: pieceRows([...shownPieces(), ...ghostsOf()], { selected: local.props.selected, states: statesOf(), scale: local.props.scale, names, tiling: board ? tilingOf(board) : undefined }) };
      return local.rows.rows;
    };

    /** Everything a painter reads, for this instant. */
    const frameOf = () => {
      const drag = local.shown && local.shown.drag, now = Date.now();
      return {
        camera: local.camera,
        viewport: local.viewport,
        pixelRatio: local.pixelRatio,
        range: Kit.boardDraw.paintedRange(local.camera, local.viewport, boardOf()),
        board: boardOf(),
        tiling: tilingOf(boardOf()),
        light: local.props.light,
        looks: tablesOf().terrainLooks,
        objectPainters: tablesOf().objectPainters,
        palette: local.palette,
        fogChannels: local.fogChannels,
        fontFamily: local.fontFamily,
        showGrid: local.props.showGrid !== false,
        hasVignette: local.props.vignette !== false,
        gridMajorEvery: local.props.gridMajorEvery || 0,
        art: artOf(),
        scale: local.props.scale,
        auras: rows().filter((row) => row.auraCells > 0).map((row) => ({ x: row.x, y: row.y, radius: row.auraCells, colour: row.auraColour || row.piece.colour })),
        overlay: overlayDrawnOf(),
        areas: areasOf(),
        areaLooks: tablesOf().areaLooks,
        veils: local.props.veils,
        gridStrength: local.props.gridStrength,
        preview: local.shown || preview(local.gesture, contextOf()),
        marks: local.props.marks,
        hiddenMarkIds: local.hiddenMarkIds,
        pendingMarks: local.pendingMarks,
        glows: glowsOf(),
        ambient: local.props.ambient,
        rulers: local.props.rulers,
        pings: pingsOf(),
        pieceEffects: effectRows(effectsOf(), solidRows(), now, { looks: tablesOf().effectLooks, isStill: local.isStill }),
        regions: regionsOf(),
        regionBlocks: regionBlocks(),
        pieceDiscs: pieceDiscs(),
        cursors: local.props.cursors,
        cursorCell: local.isKeyboard && local.shown ? local.shown.cursor : null,
        dragSize: drag ? sizeOf((local.props.pieces || []).find((piece) => piece.id === drag.id) || {}) : 1,
        dragCentre: drag && drag.centre ? drag.centre : null,
        time: now,
        targetAges: new Map([...local.targetTimes].map(([id, at]) => [id, now - at])),
        isStill: local.isStill,
        extraLayers: local.props.layers,
      };
    };

    /** The canvas a page's own layer is painted on: the one that holds the layer it sits over. */
    const canvasOf = (layerName) => Object.keys(CANVAS_LAYERS).find((name) => CANVAS_LAYERS[name].includes(layerName)) || 'over';

    /** The canvases on which something is moving by itself, so the next frame must paint them too. */
    const moving = (now) => {
      const names = [];
      if (local.glide || pingsOf().some((ping) => now < ping.at + PING.lifeMs) || effectsOf().some((effect) => now < effect.at + PIECE_EFFECT.lifeMs)) names.push('over');
      if (local.isStill) return names;
      if ([...local.targetTimes.values()].some((at) => now - at < Kit.boardDraw.TARGET.scaleMs + TIMING.reticleSettleMs)) names.push('under');
      if (glowsOf().some((glow) => glow.flicker)) names.push('light');
      (local.props.layers || []).filter((layer) => layer.animated).forEach((layer) => names.push(canvasOf(layer.over)));
      return names;
    };

    /** Remember what a canvas now shows, for the next pan. */
    const notePainted = (name, origin) => {
      const canvas = local.contexts[name].canvas;
      local.painted[name] = { origin, zoom: local.camera.zoom, width: local.viewport.width, height: local.viewport.height, pixelRatio: local.pixelRatio, pixelsWide: canvas.width, pixelsHigh: canvas.height };
    };

    /**
     * Paint one stale canvas. After a pan alone: the top canvas is left as it is while it holds only the vignette; the others are shifted
     * and their uncovered strips painted, at a camera moved by whole device pixels from the one they were painted at (so what is there is
     * exactly what a whole paint at that camera makes), and a whole paint at the camera's own place follows once the view rests.
     * Anything else, and the first paint, is a whole paint.
     * @param {string} name  a key of CANVAS_LAYERS
     * @param {Object} drawing  what a painter reads, for this instant
     * @complexity O(pixels copied + the strips uncovered) after a pan; as paint after anything else
     */
    const repaint = (name, drawing) => {
      const layers = CANVAS_LAYERS[name], context = local.contexts[name];
      const wasOnlyPanned = local.panOnly[name];
      local.panOnly[name] = false;
      const shift = wasOnlyPanned ? panShiftOf(name) : null;
      if (shift && name === 'over' && Kit.boardDraw.isFixedToScreen(drawing, layers)) return;
      // The light canvas shows a pool for each light and nothing else: with no light it is blank before the pan and after it.
      if (shift && name === 'light' && !(drawing.glows || []).length) return;
      if (shift && SHIFTED_CANVASES.includes(name)) {
        const { viewport, camera } = local, corner = toScreen(camera, viewport, { x: 0, y: 0 });
        const movedCamera = { ...camera, x: camera.x + (corner.x - shift.origin.x) / camera.zoom, y: camera.y + (corner.y - shift.origin.y) / camera.zoom };
        local.stats[name + 'PanPixels'] = Kit.boardDraw.paintPanned(context, { ...drawing, camera: movedCamera }, layers, shift);
        local.stats.panPaints += 1;
        notePainted(name, shift.origin);
        const missed = Math.max(Math.abs(corner.x - shift.origin.x), Math.abs(corner.y - shift.origin.y)) * local.pixelRatio;
        if (missed > PAN_EXACT_PIXELS) {
          clearTimeout(local.panSettleTimer);
          local.panSettleTimer = setTimeout(() => invalidate(...SHIFTED_CANVASES), TIMING.panSettleMs);
        }
        return;
      }
      paint(context, drawing, layers);
      notePainted(name, toScreen(local.camera, local.viewport, { x: 0, y: 0 }));
    };

    /** One animation frame: advance a glide, paint each canvas that is stale, and ask for another frame while anything moves. */
    const frame = () => {
      local.frameId = 0;
      if (!local.root || !local.camera || !boardOf() || !local.palette) return;
      if (local.glide) {
        const glide = local.glide, progress = Math.min(1, (performance.now() - glide.start) / TIMING.glideMs);
        if (progress >= 1) local.glide = null;
        // Ease out: fast away, slow to rest.
        moveCamera(between(glide.from, glide.to, 1 - (1 - progress) ** 3), glide.reason);
        if (!local.glide) settleNameOpening();
      }
      const drawing = frameOf();
      Object.keys(CANVAS_LAYERS).forEach((name) => {
        if (!local.dirty[name]) return;
        local.dirty[name] = false;
        const started = performance.now();
        repaint(name, drawing);
        local.stats[name + 'Ms'] = performance.now() - started;
        local.stats[name + 'Paints'] += 1;
      });
      local.stats.paints += 1;
      const stillMoving = moving(Date.now());
      if (stillMoving.length) invalidate(...stillMoving);
    };

    /**
     * Stamp the rows handed in for the first time with the moment each began (its own `at`, else now), and let
     * go of the stamps of rows no longer handed in.
     * @param {Map<string, number>} times  the stamps kept so far, by id
     * @param {Array<{id: string, at?: number}>} passing  the rows handed in now
     * @returns {Array<Object>} the rows seen for the first time
     */
    const stamp = (times, passing) => {
      const now = Date.now(), fresh = passing.filter((row) => !times.has(row.id));
      fresh.forEach((row) => times.set(row.id, typeof row.at === 'number' ? row.at : now));
      const live = new Set(passing.map((row) => row.id));
      [...times.keys()].filter((id) => !live.has(id)).forEach((id) => times.delete(id));
      return fresh;
    };

    /** Pings handed in for the first time are stamped, and a fresh one that pulls views sends the camera there. */
    const followPings = () => {
      const now = Date.now();
      stamp(local.pingTimes, local.props.pings || []).forEach((ping) => {
        if (ping.pullsView && now - local.pingTimes.get(ping.id) < TIMING.freshPingMs && local.camera) glideTo(centredOn(local.camera, ping), 'ping');
      });
    };

    /** Let go of the moves the page has answered: the piece is gone, or no longer where it was when the hand moved it. */
    const settleMoves = (pieces) => {
      local.pendingMoves.forEach((pending, id) => {
        const piece = (pieces || []).find((candidate) => candidate.id === id);
        if (!piece || piece.x !== pending.fromX || piece.y !== pending.fromY) local.pendingMoves.delete(id);
      });
    };

    /** The camera a change of props asks for, or null when it asks for none: a camera handed in, else a fit when the board changed size. */
    const cameraAsked = (previous, next) => {
      if (!next.board) return null;
      if (next.camera && (previous.camera !== next.camera || !local.camera)) return next.camera;
      const isResized = !previous.board || previous.board.w !== next.board.w || previous.board.h !== next.board.h || tilingOf(previous.board) !== tilingOf(next.board);
      return isResized && local.viewport.width ? fitted() : null;
    };

    /**
     * Move the view as a change of props asks: a camera handed in, a board of another size, and, while the view
     * is still the fit nobody has moved, new panels or new limits (they are fitted again).
     * @param {Object} previous  the props before
     * @param {Object} next      the props now
     * @param {{insets: boolean, fit: boolean}} has  whether the insets changed, and whether what "fit" means did
     */
    const moveView = (previous, next, has) => {
      if (has.insets) local.viewport = { ...local.viewport, insets: next.insets || {} };
      const asked = cameraAsked(previous, next);
      const refit = !asked && local.isFitted && local.camera && next.board && (has.insets || has.fit) ? fitted() : null;
      if (asked || refit) {
        local.glide = null;
        local.camera = held(asked || refit, next.board, next.zoomLimits);
        local.isFitted = asked !== next.camera;
      }
      if (asked || refit || has.insets) applyCamera();
    };

    /**
     * Take this render's props. What changed decides what is repainted; a move the page has now answered is
     * no longer held.
     * @param {Object<string, *>} next  plain values (signals already read)
     */
    const setProps = (next) => {
      const previous = local.props;
      local.props = next;
      local.isTakingProps = true;
      const changed = (name) => previous[name] !== next[name];
      if (changed('pieces')) settleMoves(next.pieces);
      if (changed('marks')) {
        local.pendingMarks = [];
        local.hiddenMarkIds = [];
      }
      // Pings are stamped before anything is painted, so one with no `at` begins at the render that brought it.
      if (changed('pings')) followPings();
      if (changed('effects')) stamp(local.effectTimes, next.effects || []);
      if (changed('overlays')) stamp(local.targetTimes, ((next.overlays && next.overlays.targets) || []).map((target) => ({ id: target.x + ',' + target.y })));
      if (!local.root) {
        local.isTakingProps = false;
        return;
      }
      moveView(previous, next, { insets: changed('insets'), fit: changed('zoomLimits') || changed('fitTo') });
      if (changed('class') || changed('palette')) readTheme();
      // The first region handed in gives its canvas pixels; the last taken away gives them back. Nothing is done when no size changes.
      sizeCanvases();
      showFigures();
      if (changed('tool') && local.camera) {
        // A tool put down mid-stroke leaves nothing half done.
        local.gesture = step(local.gesture, { type: 'cancel', pointerId: -1 }, contextOf()).state;
        local.shown = preview(local.gesture, contextOf());
      }
      invalidate(...DATA_PROPS.filter(changed).flatMap((name) => PROP_CANVASES[name] || []));
      local.isTakingProps = false;
    };

    /** After the pieces are drawn: slide any that the page moved from where it last stood. */
    const afterRender = () => {
      if (!local.root) return;
      const drag = local.shown && local.shown.drag;
      solidRows().forEach((row) => {
        const last = local.places.get(row.id);
        local.places.set(row.id, { x: row.x, y: row.y });
        if (!last || local.isStill || (drag && drag.id === row.id) || (last.x === row.x && last.y === row.y)) return;
        const element = /** @type {HTMLElement|null} */ (local.root.querySelector('[data-piece="' + CSS.escape(row.id) + '"]'));
        if (!element || !element.animate) return;
        const from = 'calc(var(--board-cell) * ' + (last.x - row.x) + ') calc(var(--board-cell) * ' + (last.y - row.y) + ')';
        element.animate([{ translate: from }, { translate: '0px 0px' }], { duration: TIMING.slideMs, easing: 'ease-out' });
      });
    };

    /**
     * What a page may ask of a mounted board (handed to `onReady`).
     */
    const handle = {
      /** Show the whole board. */
      fit: () => glideTo(fitted(), 'fit'),
      /** Look at a board point (cells), optionally at a zoom (pixels a cell). It lands clear of the insets. */
      centreOn: (point, zoom) => glideTo(centredOn(local.camera, point, zoom), 'centre'),
      /** The board point under a place on the page (client pixels). */
      toBoard: (clientX, clientY) => {
        const box = local.root.getBoundingClientRect();
        return toBoard(local.camera, local.viewport, { x: clientX - box.left, y: clientY - box.top });
      },
      /** Where a board point is on the page (client pixels): for anchoring a popover to a piece. */
      toClient: (point) => {
        const box = local.root.getBoundingClientRect(), pixel = toScreen(local.camera, local.viewport, point);
        return { x: pixel.x + box.left, y: pixel.y + box.top };
      },
      /** The camera now. */
      camera: () => ({ ...local.camera }),
      /** How long the last paint of each canvas took, in milliseconds, and how many frames were painted. */
      stats: () => ({ ...local.stats }),
      /**
       * The label chips of the regions as they are drawn now: each one's region id, its words and its box, in CSS
       * pixels of the board's box. For a page that keeps its own things clear of them, and for a test.
       * @returns {Array<{id: string, label: string, x: number, y: number, width: number, height: number, isClear: boolean}>}
       */
      labels: () => {
        if (!local.root || !local.camera || !boardOf() || !local.palette) return [];
        return Kit.boardDraw.regionChips(local.contexts.regions, frameOf()).map(({ row, ...chip }) => chip);
      },
    };

    /**
     * Start: find the canvases, listen, watch the size, the theme and the motion setting.
     * @param {HTMLElement} root  the board's element
     */
    const attach = (root) => {
      local.root = root;
      Object.keys(CANVAS_LAYERS).forEach((name) => {
        local.contexts[name] = /** @type {HTMLCanvasElement} */ (root.querySelector('.ui-board-' + name)).getContext('2d');
      });
      Object.entries(LISTENERS).forEach(([type, listener]) => {
        root.addEventListener(type, listener, { passive: false });
        local.disposers.push(() => root.removeEventListener(type, listener));
      });
      // The key that shows every name is the page's, not the board's: it counts while the window has focus, wherever it is in the page.
      const namesKeyOf = () => (typeof local.props.namesKey === 'string' && local.props.namesKey ? local.props.namesKey : DEFAULT_NAMES_KEY);
      const onKeyDown = (event) => {
        if (event.key !== namesKeyOf() || local.isNamesKeyDown || namesModeOf() !== 'hover') return;
        local.isNamesKeyDown = true;
        rerender();
      };
      // Releasing Alt can focus the browser's menu bar: the release is taken when the names were on show for it.
      const onKeyUp = (event) => {
        if (event.key !== namesKeyOf() || !local.isNamesKeyDown) return;
        local.isNamesKeyDown = false;
        event.preventDefault();
        rerender();
      };
      // A key released in another window is never heard here: names shown for the key go when the window loses focus.
      const onBlur = () => {
        if (!local.isNamesKeyDown) return;
        local.isNamesKeyDown = false;
        rerender();
      };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
      local.disposers.push(() => window.removeEventListener('keydown', onKeyDown), () => window.removeEventListener('keyup', onKeyUp), () => window.removeEventListener('blur', onBlur));
      const sizes = new ResizeObserver(measure);
      sizes.observe(root);
      // A theme is tokens set on the page's body or root: when either changes, the canvases' colours are read again.
      const themes = new MutationObserver(readTheme);
      [document.body, document.documentElement].forEach((element) => themes.observe(element, { attributes: true, attributeFilter: ['style', 'class'] }));
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onMotion = () => {
        local.isStill = motion.matches;
        invalidateAll();
      };
      motion.addEventListener('change', onMotion);
      local.disposers.push(() => sizes.disconnect(), () => themes.disconnect(), () => motion.removeEventListener('change', onMotion));
      local.isStill = motion.matches;
      root.style.setProperty('--piece-fill', String(PIECE_FILL));
      readTheme();
      measure();
      followPings();
      stamp(local.effectTimes, local.props.effects || []);
      // Web fonts arrive after the first paint: labels on the canvas are painted again in the right face.
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(readTheme);
      if (local.props.onReady) local.props.onReady(handle);
    };

    /** Stop: every listener, observer and timer is let go. */
    const detach = () => {
      // A board taken away with a pointer still down gives the page its selection back.
      local.gesture = initial();
      holdSelection();
      local.disposers.forEach((dispose) => dispose());
      local.disposers = [];
      cancelAnimationFrame(local.frameId);
      cancelAnimationFrame(local.pressFrame);
      clearTimeout(local.pressTimer);
      clearTimeout(local.pendingTimer);
      clearTimeout(local.panSettleTimer);
      local.frameId = 0;
      local.root = null;
    };

    return {
      setProps,
      attach,
      detach,
      afterRender,
      rows,
      tables: tablesOf,
      toolId: () => toolOf(contextOf()).id,
      dragId: () => (local.shown && local.shown.drag ? local.shown.drag.id : null),
      hoverId: () => local.hoverId,
      revealOf,
      tappedId: () => local.tappedId,
      canMove: (id) => mayMove(local.props.can, id),
    };
  };

  /**
   * A 2D tabletop board. Hand it the scene as plain data; it draws only that, and reports what the person did.
   * Every prop, type and event is listed with its shape in the typed declarations a bundle writes; in short:
   *
   * @param {Object} props
   * @param {Object} props.board              the ground: { w, h, get(x, y) -> Terrain | null, edges?, tiling? } (a Kit.grid from Kit.tabletop.boardOf fits). `tiling` is a key of Kit.tiling.KINDS: 'hex-pointy' or 'hex-flat' draw the board on hexagons (a piece's x and y are then its column and row, odd rows or columns lying half a cell over), and absent means squares
   * @param {ArrayLike<number>} [props.light] brightness 0..1 a cell, at y * w + x; a cell at 0 is drawn as fog and nothing else
   * @param {Object} [props.scale]            { unitsPerCell = 5, unitName = 'ft', rule = 'alternating' }
   * @param {Array<Object>} [props.pieces]    { id, x, y, size, name, picture | glyph | figure, colour, states, badges, bar, barLabel, note, aura, facing, elevation }
   * @param {string|null} [props.selected]    id of the chosen piece
   * @param {Object} [props.overlays]         { reach, path, targets, templates }: the reach and each template are drawn as areas (below), so a page that hands them needs nothing more. A path is `{ cells, label?, colour?, piece?, labels? }`: one ribbon through the cells, one ring at its end, the piece that walks it (`piece`, else the one `reach.pieceId` names, else the chosen one) as a ghost in the ring, and `label`, the page's words for the whole walk, once above the ring (the board has no words of its own); `labels` (Kit.walk.labels) only say where the budget runs out, from which the ribbon is red. A target `{ x, y, kind?, colour? }` is one still reticle on its cell, scaling in once when first shown
   * @param {Array<{id: string, cells: Array<{x: number, y: number}>, kind: string, tier?: 'could'|'now'|'about', strength?: number, edge?: 'solid'|'dashed', within?: string, shape?: Object, colour?: string}>} [props.areas]
   *   ground that is covered by something: where a creature may move, may affect, is harmed. One soft fill of the union of the cells, a glow inside its edge and one rounded 2 pixel line; never a mark in a cell. `kind` is a row of `areaLooks`;
   *   `tier` is how real it is (fill 8, 12 or 25 percent; 'could' is dashed); `strength` (0 to 1) scales all of it; `within` names an earlier area this one lies round (a band: filled outside it, lined round both); `shape` is a template's true shape drawn instead of the cells.
   *   Drawn on the ground canvas inside the cells the viewer has seen. Never change `cells` in place: a changed set is a new array, its outline is kept for as long as the page keeps the array.
   *   Cost: a repaint draws from the kept outline, O(corners of the outline) with no cell visited; a new array of cells costs one outline, O(cells)
   * @param {Object<string, {colour: string}>} [props.areaLooks]  rows laid over Kit.boardPicture.AREA_LOOKS (move, reach, harm): the colour of each kind, a --board-* token, a key of props.palette or a CSS colour
   * @param {Array<{id: string, cells: Array<{x: number, y: number}>, colour?: string}>} [props.veils]  cells darkened in the game master's hue (`--board-veil`, or `colour`), soft at the edge, with no outline: what the players cannot see, shown to a game master who can.
   *   The board draws every cell it is handed, seen by this viewer or not, so hand a veil only to a viewer who may know those cells
   * @param {number} [props.gridStrength]       how strongly the grid lines are drawn, 0 to 1 (kept inside); 0.13 when left out
   * @param {number} [props.ambient]          0..1, default 1: how bright ground is that no pool of props.glows reaches (a scene lit by its own torches)
   * @param {Array<Object>} [props.marks]     drawings; also props.rulers (other people's), props.pings, props.cursors, props.glows (a row with `isPressable: true` and an `id` can be pressed: see `onLightPressed`), props.art
   * @param {Array<Object>} [props.effects]   passing effects on pieces: { id, pieceId, kind?, text?, colour?, at? }; kind is a row of props.effectLooks (default Kit.boardPicture.PIECE_EFFECTS: hit, miss, heal, note); at absent: the moment the board first saw the id
   * @param {Array<{id: string, cells: Array<{x: number, y: number}>, look?: string, label?: string, colour?: string}>} [props.regions]  named sets of cells drawn over the ground, the fog and the dark and under the pieces, in this order:
   *   who sees what, a hazard, claimed ground. Each is outlined along its own outer edge (holes too), tinted and hatched by its look, with its label on a chip at its edge. A region takes no press and changes no gesture.
   *   The board draws every cell it is handed, seen by this viewer or not: hand a viewer only the regions they may see. `colour` (a CSS colour, a --board-* token or a key of props.palette) overrides the look's colours
   * @param {Object<string, {stroke: string, line: 'solid'|'dashed'|'dotted'|'dash-dot', fill: string, fillOpacity: number, hatch: 'none'|'rising'|'falling'|'level'|'upright'}>} [props.regionLooks]  rows laid over
   *   Kit.boardPicture.REGION_LOOKS (first to sixth: six that differ in colour and in pattern); a region with no `look`, or one with no row, takes the kit's look for its place in the list
   * @param {'seen'|'board'} [props.fitTo]    what "fit" shows: everything this viewer has seen (default), or the whole board. The first view is the fit, in the part the insets leave, and stays the fit (through a new size, new insets, new limits) until a hand or the page moves it
   * @param {Array<{id: string, x: number, y: number}>} [props.namePlaces]  where a piece's name may sit, in the order tried: rows of Kit.boardGeometry.NAME_PLACES ('below', 'above', 'right', 'left'), all four by default. A name takes the first place where it covers no other piece, object or name
   * @param {Object<string, string>} [props.palette]  the page's colours by key: every colour the board is handed (a piece's ring, a mark, a ruler, a ping, a cursor, a template, a glow, the tool's) may be a CSS colour or a key of this; an event carries back exactly what the tool carried
   * @param {Object<string, string|{picture: string}>} [props.figures]  what a piece is drawn as by its `figure`: rows laid over Kit.boardPicture.FIGURES
   * @param {Object<string, Object>} [props.pieceStates]  drawn states of a piece, by id: rows laid over Kit.boardPicture.PIECE_STATES (turn, hidden, foe, down, dead, remembered, ghost)
   * @param {Object<string, Object>} [props.terrainLooks]  how each kind of terrain is drawn, by terrain id: rows laid over Kit.boardPicture.TERRAIN_LOOKS
   * @param {Object<string, {colour: string, ring?: boolean, text?: string}>} [props.effectLooks]  passing effects by kind: rows laid over Kit.boardPicture.PIECE_EFFECTS.
   *   Every one of these tables, and props.regionLooks and props.objectPainters, is the kit's rows with the page's laid over them: handing one row of your own loses none of the kit's; a row of the same name replaces the kit's whole
   * @param {Object<string, function(CanvasRenderingContext2D, {palette: Object<string, string>}, number, number): void>} [props.objectPainters]  things that stand on a cell, by the id a terrain look's `prop` names:
   *   rows laid over Kit.boardDraw.PROPS. Each paints one cell at (x, y) on a context whose unit is one cell; `frame.palette` holds the board's tokens and the page's colours as colours a canvas takes
   * @param {boolean} [props.vignette=true]  the soft darkening toward the edges of the box, painted by the board over everything on it; false paints none, for a page whose art or own layer has an edge of its own
   * @param {'always'|'hover'|'never'} [props.namesShow='hover']  when a name shows beside its token: 'always'; 'hover': on the piece under the pointer, the chosen one, the one whose turn it is (state `turn`, or the piece the `overlays.reach` is for), the ones aimed at (`overlays.targets`), the one a touch last tapped, and on every piece while `namesKey` is held; 'never'. The words a state gives ("last seen") show whatever this says
   * @param {string} [props.namesKey='Alt']  the `key` of the keyboard event that shows every name while it is held (with 'hover'); released, or when the window loses focus, they go. The release is taken (default prevented) when names were shown for it, so a browser does not open its menu bar
   * @param {number} [props.showFiguresFrom]  the cell size, in CSS pixels, from which every name carries its piece's figures (`barLabel`, `elevation`); below it only the piece pointed at, chosen, tapped or focused shows them. A page that hands none has no figures on its names. 0 shows them always; a name with figures is longer, so fewer fit beside their pieces
   *   0 shows them always (a game master reading hit points at a glance on a board fitted small); names with figures are longer, so fewer fit beside their pieces
   * @param {number} [props.pieceLeastPress=44]  CSS pixels: the least size a piece can be pressed at. A tap (a pointer's, with
   *   a choosing tool, while no piece is chosen) off every piece's disc but within half of this of one or more piece
   *   centres chooses the nearest of them; the drawn piece does not grow. Discs, names and doors are asked first, and
   *   drags, hover, long presses and the keyboard are as they were. 0 switches the wider area off, for a screen where a
   *   press beside a piece means its cell (painting ground beside a lamp). Default Kit.boardGestures.TUNING.pieceLeastPress
   * @param {'point'|'menu'} [props.longPressOnGround='point']  what a finger or pen held still on open ground (no piece, door or thing under it) asks for: 'point' pings (`onPinged`, with `can.ping`); 'menu' raises `onContextPressed` with the cell as target and pings nothing, as mobile games do. A mouse held on ground always pings (it has the right button). Any other value throws, naming the two
   * @param {{min?: number, max?: number, fitMax?: number}} [props.zoomLimits]  pixels a cell: the least, the most, and the most "fit" may choose (default 6, 160, 72)
   * @param {Object} [props.tool]             { id: 'select' | 'pan' | 'ruler' | 'ping' | 'draw' | 'erase' | 'template' | 'fog', ...options }.
   *   `picksNames: true` (with 'select') says the page is asking for a creature: a press on a name label then chooses its piece; otherwise a label is ground and the press goes to the cell beneath it
   * @param {Object} [props.can]              what this person may do; absent: look, pan, zoom, choose and measure
   * @param {string} [props.viewer]           this person's id (whose marks are "own")
   * @param {{x: number, y: number, zoom: number}} [props.camera]  moves the view whenever its value changes; the board follows the hand by itself
   * @param {{top?: number, right?: number, bottom?: number, left?: number}} [props.insets]  CSS pixels panels cover on each side
   * @param {string} [props.label]            what a screen reader calls the board
   * @param {function(Object): void} [props.onIntent]  every event, as { type, ... }; each also has its own callback (onPieceMoved, onPinged ...)
   * @param {function({target: Object, point: Object, screen: Object, client: Object, how: string}): void} [props.onContextPressed]  the person asked for the menu of what is under their hand: a right click that did not move
   *   past the slop (one that moved is a pan; a Mac's control click is one), a long press on a piece, a door, a pressable light or a thing (terrain with `isThing`; on open ground it pings, unless `longPressOnGround` is 'menu' and the hand is a finger or pen), or the menu key (ContextMenu, or Shift and F10) on the focused piece or the cell cursor.
   *   `target`: { kind: 'piece', id } | { kind: 'door', x, y, side, isOpen } | { kind: 'light', id } | { kind: 'cell', x, y }; `point`: where, in cells; `screen`: where, CSS pixels from the board's top left corner; `client`: the same in the window's pixels
   *   (place a menu there); `how`: 'mouse' | 'touch' | 'pen' | 'key'. The board opens nothing and changes nothing itself; no capability is needed, and what the menu offers is the page's to decide
   * @param {function({id: string}): void} [props.onLightPressed]  a tap (a press that did not move past the slop, with a choosing tool) on a light the page marked `isPressable` in `props.glows`: `id` is that row's. It needs no capability (the page decides who may switch a light), raises no `onCellChosen`, and a piece under the press wins. A mouse presses within TUNING.lightReach (0.35 cell) of the light's middle, a finger within half of TUNING.lightLeastPress (44 px). Rows not marked are only light
   * @param {function(Object): void} [props.onReady]   handed { fit, centreOn, toBoard, toClient, camera, stats, labels } once mounted
   * @complexity a repaint is O(cells in view + things drawn); a pan or zoom repaints, moves one element and restyles none; a render is O(pieces)
   * @example html`<${Kit.ui.Board} board=${board} light=${light} pieces=${pieces} can=${{ movePieces: ['wren'] }} onPieceMoved=${(move) => send(move)} />`
   */
  const Board = (props) => {
    const version = useSignal(0), said = useSignal('');
    const holder = useRef(null), element = useRef(null);
    if (!holder.current) {
      holder.current = createView(
        () => {
          version.value += 1;
        },
        (words) => {
          said.value = words;
        }
      );
    }
    const view = holder.current;
    // Reading the counter subscribes this component to it: a drag or a hover asks for the pieces to be drawn again.
    const drawn = version.value;
    const plain = Object.fromEntries(DATA_PROPS.map((name) => [name, read(props[name])]));
    view.setProps({ ...props, ...plain });
    useEffect(() => {
      view.attach(element.current);
      return view.detach;
    }, []);
    useEffect(() => view.afterRender());
    const dragId = view.dragId(), hoverId = view.hoverId();
    const hover = hoverId && view.canMove(hoverId) && view.toolId() === 'select' ? 'movable' : hoverId ? 'piece' : undefined;
    const pieces = plain.board ? view.rows().map((row) => html`<${Piece} key=${row.id} row=${row} isDragging=${row.id === dragId} isHovered=${row.id === hoverId} isTapped=${row.id === view.tappedId()} reveal=${view.revealOf(row)} named=${plain.palette} figures=${view.tables().figures} />`) : null;
    return html`<div ref=${element} class=${classes('ui-board', plain.class)} tabindex="0" role="application" aria-roledescription="game board" aria-label=${plain.label || 'Game board'} data-tool=${view.toolId()} data-hover=${hover} data-drawn=${drawn}>
      <canvas class="ui-board-canvas ui-board-under" aria-hidden="true"></canvas>
      <canvas class="ui-board-canvas ui-board-light" aria-hidden="true"></canvas>
      <canvas class="ui-board-canvas ui-board-regions" aria-hidden="true"></canvas>
      <div class="ui-board-pieces">${pieces}</div>
      <canvas class="ui-board-canvas ui-board-over" aria-hidden="true"></canvas>
      <div class="ui-visually-hidden" aria-live="polite">${said}</div>
    </div>`;
  };

  Object.assign(Kit.ui, { Board });
})();
