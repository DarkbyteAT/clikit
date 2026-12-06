/**
 * Kit board show: the screen that shows the 2D board working, as a game master, as a player and on a phone.
 *
 * Owns:  the `board` screen (open the page with `?play=board`; add `&seat=ann` or `&seat=large`): the sample scene on a board
 *        that fills the screen with panels floating over it; a switch between a game master, a player and a
 *        spectator; the tool rail; a game master's switches for showing who sees what (each hero, and what the
 *        players are shown) as regions; a list of what the board reported, in words; what drawing cost; a
 *        second person's cursor, ruler and pings so presence is seen; and the largest board a tabletop allows,
 *        for measuring. It plays the part of a product's page: it answers each thing the board reports by
 *        handing in new data.
 * Does not own: the board (kit/ui/board.js), the rail (kit/ui/board-tools.js) or the scene and its sums
 *        (kit/board-sample.js).
 *
 * @layer screens
 * @needs core ui/core ui/board ui/board-tools board-camera board-sample board-picture board-gestures
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, signal, computed, css, classes } = Kit.ui;
  const { Board, BoardTools, boardToolForKey } = Kit.ui;
  const { PEOPLE, WALK_UNITS, scene: firstScene, viewFor, regionsFor, sightSwitches, reachOf, pathFor, areasFor, veilsFor, allows, personOf, moved, doorToggled, marked, erased, veiled, large } = Kit.boardSample;
  const { PING, PIECE_EFFECT, REGION_LOOKS } = Kit.boardPicture;

  const BACKDROP_COLOR = 0x06070c;
  /** Below this width the screen is laid out for a phone: the rail lies along the bottom and the report is one line. */
  const PHONE_WIDTH = 640;
  /**
   * The page's colours by key: each person's, under their id. What the screen hands the board for a cursor, a
   * ruler or a ping is the key, never the colour, as a product whose seats pick from a palette would.
   */
  const PALETTE = Object.fromEntries(PEOPLE.map((person) => [person.id, person.colour]));
  /** The colour to hand the board for a person: their key of the palette, or their own colour when they have none (a spectator). */
  const colourKeyOf = (person) => (Object.keys(PALETTE).includes(person.id) ? person.id : person.colour);
  /** How large a cell is when a phone opens on the viewer's own piece, in CSS pixels: a piece a thumb can press. */
  const PHONE_CELL_PIXELS = 46;
  /**
   * What the screen hands the board as insets is measured: every panel's box and the rail's, each frame, so
   * "centre", "fit" and the board's labels land clear of them however tall a panel grows (a second row of sight
   * switches, the rail's options, a report line, a phone's safe area). These are the parts that are not the
   * page's to measure, CSS pixels: the shell's own bar across the top (back, restart and the screen's name).
   */
  const UNMEASURED_INSETS = { top: 56 };
  /** Room kept between a panel and the part of the board the panels leave, in CSS pixels: a label's chip does not touch a panel's border. */
  const PANEL_GAP = 8;
  /**
   * A short phone with a tool's options open: the rail stands tall, and between it and the title and the sight
   * switches the board would be a strip (13 CSS pixels at 320 by 568 with the pen in hand). While the share of the
   * screen's area left to the board would be under `leastBoardShare`, the screen folds the `panels` away; they
   * come back when the rail is short again. A share, not pixels, so it holds on every phone: a phone with the
   * select tool leaves the board a quarter (320 by 568) to a half (390 by 844), which is kept; with the pen in hand
   * unfolded it was a twentieth at 320 by 568, and folded it is over a third.
   */
  const FOLD = { leastBoardShare: 0.2, panels: '.board-show-title, .board-show-sight' };
  /**
   * The rail along a phone's bottom, CSS pixels: how tall one row of it is (what it is taken to be until it is
   * measured), how far it sits above the screen's bottom edge, and the room between it and the report line
   * above it. The rail takes a second row when a seat's tools do not fit one, so the page measures it and moves
   * the report line up.
   */
  const PHONE_RAIL = { oneRow: 56, below: 12, toReport: 8 };
  /**
   * A swatch of a region look for a switch, as lines in a 14 by 14 box: the hatching the board draws for it.
   * The outline's dashes are the swatch's border. A product's page draws its own; these mirror Kit.boardDraw.
   */
  const SWATCH = {
    hatches: { none: '', rising: 'M-1 8 L8 -1 M3 15 L15 3', falling: 'M-1 6 L8 15 M6 -1 L15 8', level: 'M0 4.5 H14 M0 9.5 H14', upright: 'M4.5 0 V14 M9.5 0 V14' },
    dashes: { solid: 'none', dashed: '4 2.5', dotted: '0.1 3', 'dash-dot': '5 2.5 0.1 2.5' },
  };
  /** The seats the switch offers. */
  const SEATS = [
    { id: 'gm', label: 'Game master', note: 'Sees everything. Ground no player sees is dimmed; the Lurker is hers alone.' },
    { id: 'ann', label: 'Player', note: 'Ann plays Wren. Her board holds only what the party has seen: the rest was never sent.' },
    { id: 'watcher', label: 'Spectator', note: 'May look, pan, zoom, choose and measure. Nothing else.' },
  ];
  /** The switch that shows the largest board's regions. */
  const LARGE_SWITCH = 'large';
  const REPORT_LINES = 7;
  const LARGE_SIDE = 128;
  /** The cell size, CSS pixels, from which a name on this screen's board carries its piece's figures: below a desk's fitted zoom (about 33), so hit points show on the desk and not on a phone's whole-board view. */
  const FIGURES_FROM_PIXELS = 28;
  /** The other people at the table, as the screen plays them: seconds between Di's pings, and how fast Cy's cursor circles (turns a second). */
  const COMPANY = { pingEverySeconds: 7, cursorTurnsPerSecond: 0.07, cursorCentre: { x: 11.2, y: 13.1 }, cursorReach: { x: 1.6, y: 0.8 }, movesPerSecond: 15 };
  /**
   * What lands on whom while the screen is watched, one after another every `everySeconds`: a blow that hits, one
   * that misses, a wound closed. A page would hand these in as the game resolves them.
   */
  const BLOWS = { everySeconds: 5, rows: [{ pieceId: 'rat-a', kind: 'hit', text: '-4' }, { pieceId: 'wren', kind: 'miss' }, { pieceId: 'bram', kind: 'heal', text: '+6' }] };
  /** Where Di pings: the corner of the nave by the vestry door. */
  const PING_AT = { x: 15.5, y: 6.5 };
  /** The area Cy has laid before anyone touches the board: a cone from Isolde towards the Gloom Bat. */
  const FIRST_AREA = { id: 'area-cy', owner: 'cy', shape: 'cone', origin: { x: 9.5, y: 11 }, direction: -1.9, size: 15, colour: '#b794f4' };

  css(`
    .board-show { position: fixed; inset: 0; z-index: -1; pointer-events: auto; color: var(--ink); font-family: var(--body); }
    .board-show-panel { position: absolute; pointer-events: auto; background: var(--panel); border: var(--border) solid var(--line); border-radius: var(--radius-lg);
      backdrop-filter: blur(var(--blur)); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5); }
    .board-show-title { top: calc(env(safe-area-inset-top, 0px) + 58px); left: 16px; padding: 10px 12px; max-width: 330px; }
    .board-show-title h2 { margin: 0; font: 700 19px var(--display); letter-spacing: 0.04em; color: var(--ink); }
    .board-show-title p { margin: 6px 0 0; font-size: 12px; line-height: 1.4; color: var(--dim); }
    .board-show-seats { display: flex; gap: 4px; margin-top: 8px; flex-wrap: wrap; }
    .board-show-seat { height: 30px; padding: 0 11px; border-radius: 99px; font: 600 12px var(--body); color: var(--ink); background: color-mix(in srgb, var(--ink) 8%, transparent); border: var(--border) solid transparent; }
    .board-show-seat[aria-pressed="true"] { background: var(--accent); color: var(--accent-ink); }
    .board-show-rail { position: absolute; left: 16px; top: calc(env(safe-area-inset-top, 0px) + 216px); }
    .board-show-report { padding: 10px 12px; }
    .board-show-report h3 { margin: 0 0 6px; font: 700 11px var(--body); letter-spacing: var(--label-spacing); text-transform: var(--label-case); color: var(--dim); }
    .board-show-report ol { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; min-height: 60px; }
    .board-show-report li { font-size: 12.5px; line-height: 1.35; padding-left: 9px; border-left: 2px solid var(--accent); }
    .board-show-report li:not(:first-child) { opacity: 0.62; border-left-color: var(--line); }
    .board-show-report dl { margin: 10px 0 0; padding-top: 8px; border-top: var(--border) solid var(--line); display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; font-size: 12px; color: var(--dim); }
    .board-show-report dd { margin: 0; color: var(--ink); font-variant-numeric: tabular-nums; }
    .board-show-side { position: absolute; top: calc(env(safe-area-inset-top, 0px) + 58px); right: 16px; width: 284px; display: flex; flex-direction: column; gap: 10px; pointer-events: none; }
    .board-show-side > .board-show-panel { position: static; width: auto; }
    .board-show-sight { padding: 10px 12px; }
    .board-show-sight h3 { margin: 0 0 6px; font: 700 11px var(--body); letter-spacing: var(--label-spacing); text-transform: var(--label-case); color: var(--dim); }
    .board-show-sight-row { display: flex; flex-wrap: wrap; gap: 4px; }
    .board-show-sight-switch { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px 0 7px; border-radius: 99px; font: 600 12px var(--body); color: var(--dim);
      background: color-mix(in srgb, var(--ink) 6%, transparent); border: var(--border) solid transparent; }
    .board-show-sight-switch[aria-pressed="true"] { color: var(--ink); border-color: var(--sight-colour); background: color-mix(in srgb, var(--sight-colour) 14%, transparent); }
    .board-show-sight-switch svg { width: 14px; height: 14px; overflow: hidden; border-radius: 2px; }
    .board-show-sight-switch svg rect { fill: color-mix(in srgb, var(--sight-colour) 22%, transparent); stroke: var(--sight-colour); stroke-width: 2; stroke-linecap: round; }
    .board-show-sight-switch svg path { fill: none; stroke: var(--sight-colour); stroke-width: 1.2; }
    .board-show-view { right: 16px; bottom: calc(env(safe-area-inset-bottom, 0px) + 16px); display: flex; gap: 2px; padding: 4px; }
    .board-show-view button { min-width: 36px; height: 34px; padding: 0 10px; border-radius: var(--radius); font: 600 13px var(--body); color: var(--ink); }
    .board-show-view button:hover { background: color-mix(in srgb, var(--ink) 9%, transparent); }
    .board-show-hint { left: 50%; bottom: calc(env(safe-area-inset-bottom, 0px) + 16px); transform: translateX(-50%); padding: 7px 14px; border-radius: 99px; font-size: 12px; color: var(--dim); white-space: nowrap; }
    .board-show[data-phone] .board-show-title { left: 10px; right: 10px; max-width: none; padding: 8px 10px; }
    .board-show[data-phone] .board-show-title p { display: none; }
    .board-show[data-phone] .board-show-rail { left: 50%; top: auto; bottom: calc(env(safe-area-inset-bottom, 0px) + ${PHONE_RAIL.below}px); transform: translateX(-50%); }
    .board-show[data-phone] .board-show-side { display: contents; }
    .board-show[data-phone] .board-show-side > .board-show-panel { position: absolute; }
    .board-show[data-phone] .board-show-sight { top: calc(env(safe-area-inset-top, 0px) + 176px); left: 10px; right: 10px; padding: 6px 8px; }
    .board-show[data-phone] .board-show-sight h3 { display: none; }
    .board-show[data-phone] .board-show-sight-switch { height: 28px; padding: 0 8px 0 6px; font-size: 11.5px; }
    .board-show[data-phone] .board-show-report { top: auto; right: 10px; left: 10px; width: auto; bottom: calc(env(safe-area-inset-bottom, 0px) + var(--board-show-rail-tall, ${PHONE_RAIL.oneRow}px) + ${PHONE_RAIL.below + PHONE_RAIL.toReport}px); padding: 6px 10px; }
    .board-show[data-phone] .board-show-report h3, .board-show[data-phone] .board-show-report dl, .board-show[data-phone] .board-show-report li:not(:first-child) { display: none; }
    .board-show[data-phone] .board-show-report ol { min-height: 0; }
    .board-show[data-phone] .board-show-view, .board-show[data-phone] .board-show-hint { display: none; }
    .board-show[data-folded] .board-show-title, .board-show[data-folded] .board-show-sight { display: none; }
  `);

  /** A point as a person would say it. */
  const cellWords = (point) => 'column ' + (Math.floor(point.x) + 1) + ', row ' + (Math.floor(point.y) + 1);

  /**
   * What each thing the board reports reads as, by intent type. A type with no row is not listed (a pointer
   * moving, a hover, a camera: too many to read).
   */
  const REPORT_WORDS = {
    // A move asked for by a script (Kit.boardShow.ask) may carry no distance: only a hand has walked a path.
    pieceMoved: (intent, table) => table.nameOf(intent.id) + ' moved ' + (typeof intent.distance === 'number' ? intent.distance + ' ' + table.unit + ' ' : '') + 'to ' + cellWords(intent.to),
    pieceChosen: (intent, table) => (intent.id ? 'Chose ' + table.nameOf(intent.id) : 'Let go of the chosen piece'),
    cellChosen: (intent) => 'Chose ' + cellWords(intent),
    doorToggled: (intent) => (intent.isOpen ? 'Shut' : 'Opened') + ' the door at ' + cellWords(intent),
    rulerEnded: (intent, table) => (intent.points.length > 1 ? 'Measured ' + intent.distance + ' ' + table.unit : 'Put the ruler away'),
    pinged: (intent) => 'Pinged ' + cellWords(intent) + (intent.pullsView ? ', bringing every view there' : ''),
    markAdded: (intent) => (intent.mark.kind === 'text' ? 'Wrote "' + intent.mark.text + '"' : 'Drew a ' + intent.mark.kind),
    marksErased: (intent) => 'Erased ' + intent.ids.length + (intent.ids.length === 1 ? ' drawing' : ' drawings'),
    templatePlaced: (intent, table) => 'Laid a ' + intent.size + ' ' + table.unit + ' ' + intent.shape + ' over ' + intent.cells.length + ' cells',
    fogPainted: (intent) => (intent.reveal ? 'Showed ' : 'Kept ') + intent.cells.length + ' cells ' + (intent.reveal ? 'to' : 'from') + ' the players',
  };

  /**
   * The state of the screen and everything that changes it. Signals in, a view out; the board is handed plain
   * values read from them.
   * @returns {Object} { view, set, tick, state }
   */
  const createShow = () => {
    const table = signal(firstScene());
    const seat = signal('gm');
    const tool = signal({ id: 'select' });
    const selected = signal('wren');
    const pings = signal([]);
    const effects = signal([]);
    const areas = signal([FIRST_AREA]);
    const company = signal({ cursors: [], rulers: [] });
    /** The sight switches that are on, by id: none until the game master turns one on. @type {{value: string[]}} */
    const sight = signal([]);
    const report = signal(['Nothing yet: drag a piece, or pick a tool']);
    const cost = signal({ underMs: 0, lightMs: 0, regionsMs: 0, overMs: 0 });
    const isLarge = signal(false);
    /** Whether the chosen piece's Dash band and ranges are shown: off at rest, so the board holds only its pieces, as the contract's last rule says. */
    const isRangeShown = signal(false);
    const isPhone = signal(window.innerWidth < PHONE_WIDTH);
    /** How tall the rail stands in the page, CSS pixels: one row until it is measured. */
    const railTall = signal(PHONE_RAIL.oneRow);
    const railSizes = new ResizeObserver((entries) => (railTall.value = Math.round(/** @type {HTMLElement} */ (entries[0].target).offsetHeight)));
    /** Watches the rail's box for as long as it is in the page. */
    const watchRail = (element) => {
      railSizes.disconnect();
      if (element) railSizes.observe(element);
    };
    /** @type {{current: Object|null}} */ const handle = { current: null };
    const bigTable = large(LARGE_SIDE);

    /** What this seat's board is handed. */
    const view = computed(() => (isLarge.value ? { ...bigTable, marks: [], art: [], can: { movePieces: 'all', draw: true, erase: 'all', ping: true }, viewer: 'gm' } : viewFor(table.value, seat.value)));
    /** The switches for showing regions: on the sample scene a game master's, one a hero and one for the players; on the largest board one for its three. Nobody else has any. */
    const sightRows = computed(() => {
      if (isLarge.value) return [{ id: LARGE_SWITCH, label: 'Three watches', look: 'first' }];
      return personOf(seat.value).isGm ? sightSwitches(table.value) : [];
    });
    /** The regions this seat's board is handed: the page decides, and only a game master's seat is handed any. */
    const regions = computed(() => {
      if (isLarge.value) return sight.value.includes(LARGE_SWITCH) ? bigTable.regions : [];
      return regionsFor(table.value, seat.value, sight.value);
    });
    /** Reach, and with the ranges shown a path, for the chosen piece when this seat may move it; the area laid; a target. */
    const overlays = computed(() => {
      if (isLarge.value) return {};
      // The reach is worked out on the board this seat is shown, never on the whole map: see Kit.boardSample.reachOf.
      const reach = reachOf(table.value, seat.value, selected.value, WALK_UNITS);
      const isSeen = (cell) => Kit.boardPicture.isSeen(view.value.board, view.value.light, Math.floor(cell.x), Math.floor(cell.y));
      // A walk to the farthest cell a Dash reaches is shown with the ranges, and only then: at rest the board holds its pieces.
      const path = isRangeShown.value ? pathFor(table.value, seat.value, selected.value) : null;
      return { reach, ...(path ? { path } : {}), templates: areas.value.filter((area) => isSeen(area.origin)), targets: [{ x: 13, y: 7, kind: 'danger' }].filter(isSeen) };
    });

    /** The ground the chosen piece covers: its walk, the band a Dash adds, a bow's range and the long range round it. Only for a piece this seat may move. */
    const covered = computed(() => (isLarge.value || !isRangeShown.value ? [] : areasFor(table.value, seat.value, selected.value)));
    /** What the players are not shown, laid over the ground for a game master who has their switch on. */
    const veils = computed(() => (isLarge.value ? [] : veilsFor(table.value, seat.value, sight.value)));

    const nameOf = (id) => (table.value.pieces.find((piece) => piece.id === id) || { name: 'A piece' }).name;
    const say = (intent) => {
      const words = REPORT_WORDS[intent.type];
      if (words) report.value = [words(intent, { nameOf, unit: table.value.scale.unitName }), ...report.value].slice(0, REPORT_LINES);
    };
    const alive = (now) => pings.value.filter((ping) => now < ping.sentAt + PING.lifeMs);
    const pingFrom = (personId, point, pullsView) => {
      const person = personOf(personId), now = Date.now();
      // The colour is the person's key of the palette, and the ping carries no time: the board stamps it when it first sees it.
      pings.value = [...alive(now), { id: personId + '-' + now, owner: personId, name: person.name, colour: colourKeyOf(person), x: point.x, y: point.y, sentAt: now, pullsView }];
    };

    /** Something lands on a piece: the board is handed a row with no time, and shows it from the moment it first sees it. */
    const landOn = (pieceId, kind = 'hit', text = undefined) => {
      const now = Date.now();
      effects.value = [...effects.value.filter((effect) => now < effect.sentAt + PIECE_EFFECT.lifeMs), { id: pieceId + '-' + now, pieceId, kind, text, sentAt: now }];
    };

    /** The page's answer to each thing the board reports, by intent type: new data, which the board is then handed. */
    const ANSWERS = {
      pieceMoved: (intent) => {
        table.value = moved(table.value, intent.id, intent.to, seat.value);
      },
      pieceChosen: (intent) => {
        selected.value = intent.id;
      },
      doorToggled: (intent) => {
        table.value = doorToggled(table.value, intent);
      },
      markAdded: (intent) => {
        table.value = marked(table.value, intent.mark, seat.value);
      },
      marksErased: (intent) => {
        table.value = erased(table.value, intent.ids, seat.value);
      },
      fogPainted: (intent) => {
        table.value = veiled(table.value, intent.cells, intent.reveal);
      },
      pinged: (intent) => pingFrom(seat.value, intent, intent.pullsView),
      templatePlaced: (intent) => {
        const person = personOf(seat.value);
        areas.value = [...areas.value.filter((area) => area.owner !== seat.value), { id: 'area-' + seat.value, owner: seat.value, shape: intent.shape, origin: intent.origin, direction: intent.direction, size: intent.size, colour: person.colour }];
      },
    };
    /**
     * What the board reports is a request: the page asks whether this seat may ask it before it answers, as a
     * server would, whatever the board let the hand try.
     */
    const onIntent = (intent) => {
      if (isLarge.value && intent.type !== 'pinged' && intent.type !== 'pieceChosen') {
        say(intent);
        return;
      }
      if (!allows(table.value, seat.value, intent)) {
        report.value = ['Refused: ' + personOf(seat.value).name + ' may not ask for "' + intent.type + '"', ...report.value].slice(0, REPORT_LINES);
        return;
      }
      const answer = ANSWERS[intent.type];
      if (answer) answer(intent);
      say(intent);
    };

    /** The rail's shortcuts: a letter picks its tool wherever the focus is on the screen. */
    const onKeyDown = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // A letter typed into a field (the words of a note) is a letter, not a tool.
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
      const id = boardToolForKey(event.key, view.value.can);
      if (id) tool.value = { ...(Kit.boardGestures.TOOLS[id].defaults || {}), id };
    };

    /** What the panels cover: the insets that leave the board the most room clear of every panel, as they were last measured. */
    const insets = signal({ ...UNMEASURED_INSETS });
    /** @type {{current: HTMLElement|null}} */ const root = { current: null };
    /** Whether the title and the sight switches are folded away, so a short phone's board is not a strip. */
    const isFolded = signal(false);
    /** The box each foldable panel had when it last showed: what it would cover were it shown again. @type {Map<Element, Object>} */
    const foldedBoxes = new Map();
    /**
     * Fold the title and the sight switches away while, shown, they would leave the board under FOLD's share of
     * the screen, and bring them back once they would not. A folded panel is judged by its last box, so folding
     * it does not itself unfold it.
     * @param {{width: number, height: number}} size  the board's box, CSS pixels
     * @param {Array<Object>} covers  the boxes of what shows now
     * @param {function(Element): Object} boxOf
     * @param {function(Object): boolean} hasArea
     */
    const foldIfCramped = (size, covers, boxOf, hasArea) => {
      const foldable = Array.from(root.current.querySelectorAll(FOLD.panels));
      Array.from(foldedBoxes.keys()).filter((element) => !foldable.includes(element)).forEach((element) => foldedBoxes.delete(element));
      foldable.filter((element) => hasArea(boxOf(element))).forEach((element) => foldedBoxes.set(element, boxOf(element)));
      const hidden = foldable.filter((element) => !hasArea(boxOf(element)) && foldedBoxes.has(element)).map((element) => foldedBoxes.get(element));
      const shown = Kit.boardCamera.insetsClearOf(size, [...covers, ...hidden], { least: UNMEASURED_INSETS, gap: PANEL_GAP });
      const share = ((size.width - shown.left - shown.right) * (size.height - shown.top - shown.bottom)) / (size.width * size.height);
      isFolded.value = isPhone.value && share < FOLD.leastBoardShare;
    };
    /**
     * Measure every panel and the rail against the board's box and hand the board new insets when they change.
     * Run once a frame: a panel moves without changing size (the report line rises over a rail that grew), which
     * no ResizeObserver hears. Each frame costs one box read for each of a handful of elements, after the frame's
     * layout is done.
     */
    const measureCovers = () => {
      const board = root.current && root.current.querySelector('.ui-board');
      if (!board) return;
      const frame = board.getBoundingClientRect(), size = { width: frame.width, height: frame.height };
      const boxOf = (element) => {
        const box = element.getBoundingClientRect();
        return { x0: box.left - frame.left, y0: box.top - frame.top, x1: box.right - frame.left, y1: box.bottom - frame.top };
      };
      const hasArea = (box) => box.x1 > box.x0 && box.y1 > box.y0;
      const covers = Array.from(root.current.querySelectorAll('.board-show-panel, .board-show-rail')).map(boxOf).filter(hasArea);
      const next = Kit.boardCamera.insetsClearOf(size, covers, { least: UNMEASURED_INSETS, gap: PANEL_GAP });
      foldIfCramped(size, covers, boxOf, hasArea);
      const rounded = Object.fromEntries(Object.entries(next).map(([side, pixels]) => [side, Math.round(pixels)]));
      if (Object.keys(rounded).some((side) => rounded[side] !== insets.value[side])) insets.value = rounded;
    };

    /** The board, handed plain values. A component of its own, so only it is drawn again when the table changes. */
    const Stage = () => {
      const shown = view.value, others = company.value;
      return html`<${Board} label=${isLarge.value ? 'A board ' + LARGE_SIDE + ' cells a side' : table.value.name}
        board=${shown.board} light=${shown.light} scale=${shown.scale} art=${shown.art} pieces=${shown.pieces} marks=${shown.marks} glows=${shown.glows} ambient=${shown.ambient} palette=${PALETTE}
        selected=${selected.value} overlays=${overlays.value} areas=${covered.value} veils=${veils.value} pings=${pings.value} effects=${isLarge.value ? [] : effects.value} rulers=${isLarge.value ? [] : others.rulers} cursors=${isLarge.value ? [] : others.cursors}
        regions=${regions.value} tool=${tool.value} can=${shown.can} viewer=${shown.viewer} insets=${insets.value} showFiguresFrom=${FIGURES_FROM_PIXELS}
        onIntent=${onIntent} onReady=${onReady} />`;
    };

    const Seats = () => html`<div class="board-show-seats" role="group" aria-label="Whose board">
      ${SEATS.map((row) => html`<button type="button" class="board-show-seat" aria-pressed=${!isLarge.value && seat.value === row.id ? 'true' : 'false'} onClick=${() => set({ seat: row.id, large: false })}>${row.label}</button>`)}
      <button type="button" class="board-show-seat" aria-pressed=${isLarge.value ? 'true' : 'false'} onClick=${() => set({ large: !isLarge.value })}>Largest board</button>
      <button type="button" class="board-show-seat" aria-pressed=${isRangeShown.value ? 'true' : 'false'} onClick=${() => set({ ranges: !isRangeShown.value })}>Dash and range</button>
    </div>`;

    const Title = () => {
      const row = SEATS.find((candidate) => candidate.id === seat.value);
      return html`<header class="board-show-panel board-show-title">
        <h2>${isLarge.value ? LARGE_SIDE + ' by ' + LARGE_SIDE : table.value.name}</h2>
        <${Seats} />
        <p>${isLarge.value ? 'The largest board a tabletop takes, with ' + bigTable.pieces.length + ' pieces: what the numbers on the right are measured on.' : row.note}</p>
      </header>`;
    };

    const Report = () => {
      const milliseconds = (value) => value.toFixed(1) + ' ms';
      return html`<aside class="board-show-panel board-show-report" aria-label="What the board reported">
        <h3>The board reported</h3>
        <ol aria-live="polite">${report.value.map((line) => html`<li>${line}</li>`)}</ol>
        <dl>
          <dt>Ground, walls, marks</dt><dd>${milliseconds(cost.value.underMs)}</dd>
          <dt>Fog and effects</dt><dd>${milliseconds(cost.value.overMs)}</dd>
          <dt>Light</dt><dd>${milliseconds(cost.value.lightMs)}</dd>
          <dt>Regions</dt><dd>${milliseconds(cost.value.regionsMs || 0)}</dd>
        </dl>
      </aside>`;
    };

    /** Turn a sight switch on or off. */
    const toggleSight = (id) => {
      sight.value = sight.value.includes(id) ? sight.value.filter((other) => other !== id) : [...sight.value, id];
    };
    /** The switches for showing who sees what, each drawn with the look its region has; nothing for a seat that has none. */
    const Sight = () => {
      if (!sightRows.value.length) return null;
      return html`<section class="board-show-panel board-show-sight" aria-label="Who sees what">
        <h3>Who sees what</h3>
        <div class="board-show-sight-row" role="group" aria-label="Show what each sees">
          ${sightRows.value.map((row) => {
            const look = REGION_LOOKS[row.look];
            return html`<button type="button" class="board-show-sight-switch" style=${'--sight-colour: var(' + look.stroke + ')'} aria-pressed=${sight.value.includes(row.id) ? 'true' : 'false'} onClick=${() => toggleSight(row.id)}>
              <svg viewBox="0 0 14 14" aria-hidden="true"><rect x="1" y="1" width="12" height="12" stroke-dasharray=${SWATCH.dashes[look.line]} /><path d=${SWATCH.hatches[look.hatch]} /></svg>${row.label}
            </button>`;
          })}
        </div>
      </section>`;
    };

    const onReady = (ready) => {
      handle.current = ready;
      if (isPhone.value) openView();
    };
    const zoomBy = (factor) => handle.current && handle.current.centreOn(handle.current.camera(), handle.current.camera().zoom * factor);
    // A live attribute is taken off when its value is empty, so "on" is a word: with '' a window narrowed to a phone's width was never laid out as one.
    const view_ = html`<div ref=${(element) => (root.current = element)} class=${computed(() => classes('board-show'))} data-phone=${computed(() => (isPhone.value ? 'true' : undefined))} data-folded=${computed(() => (isFolded.value ? 'true' : undefined))} style=${computed(() => '--board-show-rail-tall: ' + railTall.value + 'px')} onKeyDown=${onKeyDown}>
      <${Stage} />
      <${Title} />
      <div class="board-show-rail" ref=${watchRail}><${BoardTools} tool=${tool} can=${computed(() => view.value.can)} scale=${computed(() => view.value.scale)} lying=${isPhone} onTool=${(next) => (tool.value = next)} onMarksCleared=${() => (table.value = { ...table.value, marks: [] })} /></div>
      <div class="board-show-side"><${Report} /><${Sight} /></div>
      <div class="board-show-panel board-show-view" role="group" aria-label="View">
        <button type="button" aria-label="Zoom out" onClick=${() => zoomBy(0.8)}>−</button>
        <button type="button" onClick=${() => handle.current && handle.current.fit()}>Fit</button>
        <button type="button" aria-label="Zoom in" onClick=${() => zoomBy(1.25)}>+</button>
      </div>
      <div class="board-show-panel board-show-hint">Drag a piece. Wheel or pinch to zoom. Hold to ping. Arrows walk the board.</div>
    </div>`;

    /**
     * Go to where a seat starts: everything it has seen, or on a phone its own piece at a size a thumb can
     * use (a whole chapel on a phone is pieces too small to press; Fit still shows it all).
     */
    const openView = () => {
      if (!handle.current) return;
      const own = isPhone.value && !isLarge.value ? view.value.pieces.find((piece) => piece.id === selected.value) : null;
      if (own) handle.current.centreOn({ x: own.x + (own.size || 1) / 2, y: own.y + (own.size || 1) / 2 }, PHONE_CELL_PIXELS);
      else handle.current.fit();
    };

    /**
     * Change what the screen shows: for the switch, and for a script or a console.
     * @param {{seat?: string, large?: boolean, tool?: Object, selected?: string|null, sight?: string[], ranges?: boolean}} options
     */
    const set = (options) => {
      if (options.seat !== undefined) seat.value = options.seat;
      if (options.large !== undefined) isLarge.value = options.large;
      if (options.tool !== undefined) tool.value = options.tool;
      if (options.selected !== undefined) selected.value = options.selected;
      if (options.sight !== undefined) sight.value = options.sight;
      if (options.ranges !== undefined) isRangeShown.value = options.ranges;
      if (options.seat === undefined && options.large === undefined) return;
      // A seat that may not use the tool in hand is given the plain one, and the view goes to what that seat sees.
      tool.value = options.tool || { id: 'select' };
      setTimeout(openView, 0);
    };

    let sinceMove = 0, sincePing = COMPANY.pingEverySeconds - 1, sinceCost = 0, sinceBlow = 0, blows = 0;
    /**
     * The other people at the table move: called once a frame by the shell.
     * @param {number} dt    seconds since the last frame
     * @param {number} time  seconds the screen has run
     */
    const tick = (dt, time) => {
      sinceCost += dt;
      if (sinceCost > 0.5 && handle.current) {
        sinceCost = 0;
        cost.value = handle.current.stats();
      }
      isPhone.value = window.innerWidth < PHONE_WIDTH;
      measureCovers();
      if (isLarge.value) return;
      sinceMove += dt;
      sincePing += dt;
      const isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (sinceMove >= 1 / COMPANY.movesPerSecond || !company.value.cursors.length) {
        sinceMove = 0;
        const turn = isStill ? 0.4 : time * COMPANY.cursorTurnsPerSecond * Math.PI * 2;
        const bram = table.value.pieces.find((piece) => piece.id === 'bram'), gnawer = table.value.pieces.find((piece) => piece.id === 'rat-a');
        const cy = personOf('cy'), bob = personOf('bob');
        company.value = {
          cursors: [{ owner: 'cy', name: cy.name, colour: colourKeyOf(cy), x: COMPANY.cursorCentre.x + Math.cos(turn) * COMPANY.cursorReach.x, y: COMPANY.cursorCentre.y + Math.sin(turn) * COMPANY.cursorReach.y }],
          rulers: [{ owner: 'bob', name: bob.name, colour: colourKeyOf(bob), points: [{ x: bram.x + 0.5, y: bram.y + 0.5 }, { x: gnawer.x + 0.5, y: gnawer.y + 0.5 }] }],
        };
      }
      if (sincePing >= COMPANY.pingEverySeconds && !isStill) {
        sincePing = 0;
        pingFrom('di', PING_AT, false);
      }
      sinceBlow += dt;
      if (sinceBlow >= BLOWS.everySeconds) {
        sinceBlow = 0;
        const blow = BLOWS.rows[blows++ % BLOWS.rows.length];
        landOn(blow.pieceId, blow.kind, blow.text);
      }
    };

    /** Ping as one of the company: Di, by the nave's east wall, unless told otherwise. */
    const ping = (personId = 'di', point = PING_AT, pullsView = false) => pingFrom(personId, point, pullsView);
    /** Everything this seat's board is handed that says something of the table: for a script that checks nothing leaks. */
    const handed = () => ({ ...view.value, overlays: overlays.value, areas: covered.value, veils: veils.value, selected: selected.value, regions: regions.value });
    return { view: view_, set, tick, ping, land: landOn, ask: onIntent, handed, state: () => ({ seat: seat.value, tool: tool.value.id, selected: selected.value, isLarge: isLarge.value, pieces: view.value.pieces.length, report: report.value[0], cost: cost.value, camera: handle.current ? handle.current.camera() : null, insets: insets.value, labels: handle.current ? handle.current.labels() : [] }) };
  };

  /**
   * The show that is running, for a script or a console. Until the screen is opened each call does nothing.
   * @example Kit.boardShow.set({ seat: 'ann' })
   */
  Kit.boardShow = {
    /**
     * Change what the screen shows.
     * @param {{seat?: string, large?: boolean, tool?: Object, selected?: string|null, sight?: string[], ranges?: boolean}} _options  a seat ('gm', 'ann', 'watcher'), the largest board, the tool in hand, the chosen piece,
     *   the sight switches that are on (a hero's piece id, 'players'; 'large' on the largest board): only a game master's seat is handed their regions;
     *   `ranges`: show the chosen piece's Dash band and ranges (off at rest)
     */
    set: (_options) => {},
    /**
     * Ping the board as one of the company.
     * @param {string} [_personId='di']  whose ping it is
     * @param {{x: number, y: number}} [_point]  where, in cells; default: by the nave's east wall
     * @param {boolean} [_pullsView=false]  true brings every view there
     */
    ping: (_personId, _point, _pullsView) => {},
    /**
     * What the screen shows now, for a script to assert on.
     * @returns {Object|null} { seat, tool, selected, isLarge, pieces, report, cost, camera, insets, labels }; null before the screen opens.
     *   insets: what the panels cover, as handed to the board; labels: the regions' label chips as drawn (Board's handle.labels())
     */
    state: () => null,
    /**
     * Land something on a piece: a passing effect the board shows over it.
     * @param {string} _pieceId  the piece it lands on
     * @param {string} [_kind='hit']  a row of Kit.boardPicture.PIECE_EFFECTS: 'hit', 'miss', 'heal', 'note'
     * @param {string} [_text]  the words shown, such as '-7'; default: the kind's own
     */
    land: (_pieceId, _kind, _text) => {},
    /**
     * Ask the page for something as the board would report it, from the seat that is showing: the page answers
     * as it answers a hand, and refuses what that seat may not ask.
     * @param {{type: string}} _intent  such as { type: 'pieceMoved', id: 'wren', to: { x: 12, y: 9 } }
     */
    ask: (_intent) => {},
    /**
     * Everything the showing seat's board is handed that says something of the table, for a script that checks
     * nothing leaks.
     * @returns {Object|null} { board, light, pieces, marks, glows, overlays, selected, regions, can, viewer, ... }; null before the screen opens
     */
    handed: () => null,
    people: PEOPLE,
  };

  Kit.register({
    id: 'board',
    kind: 'workbench',
    name: 'Board',
    tagline: 'A 2D tabletop board: fog, light, pieces, ruler, pings, drawing',
    hook: 'Game master, player, phone',
    color: 0xe8b65a,
    order: 998,
    theme: { tokens: { '--accent': '#e8b65a', '--accent-ink': '#1d1305', '--panel': 'rgba(20, 16, 13, 0.84)', '--line': 'rgba(232, 182, 90, 0.24)', '--ink': '#f3ebdc', '--dim': '#ab9d86', '--radius': '9px', '--radius-lg': '13px' } },
    create(ctx) {
      ctx.scene.background = ctx.make.color(BACKDROP_COLOR);
      const show = createShow();
      ctx.ui.mount(show.view);
      // The address may name a seat: ?play=board&seat=ann opens the player's board, &seat=large the largest one.
      const asked = /[?&]seat=([\w-]+)/.exec(location.search);
      if (asked) show.set(asked[1] === 'large' ? { large: true } : { seat: asked[1] });
      Object.assign(Kit.boardShow, { set: show.set, state: show.state, ping: show.ping, land: show.land, ask: show.ask, handed: show.handed });
      return { update: show.tick, debugState: show.state };
    },
  });

})();
