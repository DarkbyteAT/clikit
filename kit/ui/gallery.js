/**
 * Kit ui gallery: every component of kit/ui/ in every state, on one screen, under any skin.
 *
 * Owns:  the `gallery` screen (`Kit.play('gallery')`, or "Components" in the menu footer): a skin switcher and
 *        one section per component file, with live values so bindings can be watched and a readout that shows a
 *        pane really moved under a finger (useful on a real phone, where the automated touch test cannot go).
 * Does not own: the components (the files beside this one). A new component is added here in the same change.
 *
 * It is registered like a game (last on the menu), so the shell gives it a HUD, a back button and clean-up, and
 * `bun tools/smoke.js gallery` and the play tools reach it like any other.
 *
 * @layer screens
 * @needs core theme tiling ui/core ui/scroll ui/button ui/layout ui/meter ui/tabs ui/collection ui/field ui/disclosure ui/dialog ui/notice ui/popover ui/plan ui/grid-view ui/tile-palette ui/icon ui/keycap ui/chip ui/choice-row ui/action-row ui/section ui/inline-form ui/rows ui/measure ui/anchored ui/context-menu ui/bubble ui/window ui/bottom-sheet ui/pick-logic ui/step-rail ui/reading-list creator-part
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, signal, computed, css } = Kit.ui;
  const { ScrollPane, Button, Stack, Cluster, Empty, Meter, Progress, Stat, Pips, Tabs, Card, List, Grid, TextField, TextArea, Select, FileField, Toggle, Slider, Banner, Disclosure, Dialog, Sheet, Popover, Breakdown, Tooltip, ConfirmPanel, AmountStepper, GridView, TilePalette, Icon, Keycap, Chip, ChoiceRow, ActionRow, Section, Heading, Note, InlineForm, Rows, Row, Anchored, Bubble, ContextMenu, MenuRow, Window, BottomSheet, StepRail, ReadingList } = Kit.ui;
  const { useRef, useMeasured } = Kit.ui;

  const BACKDROP_COLOR = 0x1b2440;
  const DEMO_ROW_COUNT = 14;
  const DEMO_PAGE_COUNT = 5;
  /** How fast the demo values swing, radians per game second. */
  const SWING_RATE = 1.3;
  const DEMO_LIVES = 5;
  /** The statblock the text area starts with: several lines, so a lost line end shows. */
  const DEMO_STATBLOCK = 'Hollow Warden\nArmor Class 14\nHit Points 38\nSpeed 30 ft.\n\nActions\nRusted Halberd. +5 to hit, 1d10 + 3 slashing.';
  /** The characters the limited text area allows in the gallery: few, so the count and the full state are reachable. */
  const DEMO_NOTE_LIMIT = 60;
  /** The largest file the gallery's file field takes, bytes: small, so a refusal for size is easy to reach. */
  const GALLERY_FILE_LIMIT_BYTES = 20 * 1024;
  /** Size of the map the two-way pane pans, CSS pixels: larger than any pane the gallery draws. */
  const DEMO_MAP_PX = { width: 960, height: 720 };
  const ROLL_KINDS = [
    { id: 'attack', label: 'Attack roll' },
    { id: 'save', label: 'Saving throw' },
    { id: 'check', label: 'Ability check' },
    { id: 'secret', label: 'Secret roll (the DM only)', disabled: true },
  ];
  const BUSY_DEMO_MS = 1500;

  /**
   * The tile palette's demo: made-up kinds of ground and tools in two groups. Every row has a swatch with a glyph
   * and a hint, and one cannot be chosen and says why, so between them the two palettes draw every part.
   */
  const DEMO_PALETTE_GROUPS = [
    {
      id: 'demo-ground',
      label: 'Ground',
      rows: [
        { id: 'demo-floor', label: 'Floor', hint: 'Open', swatch: { fill: '#8a7a64', glyph: '.' } },
        { id: 'demo-moss', label: 'Moss', hint: 'Soft underfoot', swatch: { fill: '#4f7a45', glyph: '"' } },
        { id: 'demo-ice', label: 'Ice', hint: 'Slippery', swatch: { fill: '#9fd3e6', glyph: '*' }, isDisabled: true, why: 'Not in summer' },
        { id: 'demo-sand', label: 'Sand', hint: 'Costs 2 to cross', swatch: { fill: '#d8bf7a', glyph: ':' } },
      ],
    },
    {
      id: 'demo-tools',
      label: 'Tools',
      rows: [
        { id: 'demo-door', label: 'Door', hint: 'Tap a side', swatch: { fill: '#a0703a', glyph: '|' } },
        { id: 'demo-lamp', label: 'Lamp', hint: 'Lights 3 cells', swatch: { fill: '#ffb060', glyph: '+' } },
      ],
    },
  ];

  /** The confirm panel's demo: points from a pool of 4, spent 1 to 5 at a time, so 5 cannot be paid. */
  const DEMO_POINT_POOL = 4;
  const DEMO_POINT_START = 2;
  /** @type {Array<{amount: number, label: string, canChoose: boolean, cost?: string, why?: string}>} */
  const DEMO_POINT_ROWS = [1, 2, 3, 4, 5].map((points) => ({
    amount: points,
    label: points + (points === 1 ? ' point' : ' points'),
    canChoose: points <= DEMO_POINT_POOL,
    ...(points <= DEMO_POINT_POOL ? { cost: points + ' of ' + DEMO_POINT_POOL + ' points, ' + (DEMO_POINT_POOL - points) + ' left' } : { why: 'only ' + DEMO_POINT_POOL + ' left' }),
  }));
  /** A row limit below the demo's 5 rows, so a stepper shows the line that says how many rows it left out. */
  const DEMO_ROW_LIMITS = Object.freeze({ mostRows: 3 });
  /** A made-up guard figure and what it is made of, opened from the figure itself. */
  const DEMO_GUARD = Object.freeze({ base: { label: 'Base', amount: 10 }, terms: [{ label: 'Quickness', amount: 2 }, { label: 'Buckler', amount: 2 }, { label: 'Tired', amount: -1 }], total: { label: 'Guard', amount: 13 } });
  /** Made-up skills: each row opens the bonuses it adds up. */
  const DEMO_SKILLS = Object.freeze([
    { id: 'hide', label: 'Hide', shown: '+5', total: 5, terms: [{ label: 'Quickness', amount: 2 }, { label: 'Practised', amount: 3 }] },
    { id: 'climb', label: 'Climb', shown: '+1', total: 1, terms: [{ label: 'Strength', amount: 1 }] },
  ]);
  /** The plan the first demo panel shows at an amount of points. */
  const pointPlanAt = (points) => ({
    title: 'Lift',
    lines: [
      { label: 'Does', value: 'Lifts ' + points + (points === 1 ? ' stone' : ' stones') },
      { label: 'Leaves', value: DEMO_POINT_POOL - points + ' of ' + DEMO_POINT_POOL + ' points', tone: points === DEMO_POINT_POOL ? 'warn' : 'plain' },
      { label: 'Footing', value: 'Firm', tone: 'good' },
    ],
    cost: DEMO_POINT_ROWS[points - 1].cost,
  });
  /** Levels for the blocked demo: level 1 is left, level 2 is spent, so the stepper has one row to show. */
  const DEMO_LEVEL_ROWS = [
    { amount: 1, label: 'Level 1', cost: '1 of 1 level 1 charge, 0 left', canChoose: true },
    { amount: 2, label: 'Level 2', canChoose: false, why: 'none left' },
  ];
  /** A plan that cannot be confirmed: its reasons are words, never colour alone. */
  const DEMO_BLOCKED_PLAN = {
    title: 'Signal',
    lines: [{ label: 'Reach', value: 'Out of sight', tone: 'bad' }],
    cost: '1 of 1 level 1 charge, 0 left',
    blockers: ['The hill is not in sight.', 'It is not your turn.'],
  };

  /** The grid view's demo: a small square yard (open ground, rough ground, walls) and a small field of hexagons. */
  const DEMO_YARD = ['..........', '.##...,,..', '.#....,,..', '.#..##....', '..........', '...,,.....'];
  const DEMO_YARD_KINDS = {
    open: { label: 'Open ground' },
    rough: { label: 'Rough ground', fill: '--accent-soft', pattern: 'dots' },
    wall: { label: 'Wall', fill: '--line', pattern: 'hatch' },
  };
  const DEMO_YARD_GROUND = { '.': 'open', ',': 'rough', '#': 'wall' };
  /** A heavier line every this many cells on the yard. */
  const DEMO_MAJOR_EVERY = 5;
  /** A walk along the fifth row of 4 paces, so its fifth step is past the budget. */
  const DEMO_WALK_BUDGET = 4;
  const DEMO_WALK = [0, 1, 2, 3, 4, 5].map((x) => ({ x, y: 4, isOverBudget: x > DEMO_WALK_BUDGET }));
  /** Two players' colours, each tint and piece drawn in its own: a co-operative game's table. */
  const DEMO_PLAYER_COLOURS = { wren: '#7fc8a9', bram: '#b794f4' };
  const DEMO_BRAM = { x: 8, y: 1 };
  const DEMO_BRAM_REACH = [
    { x: 8, y: 0 },
    { x: 9, y: 0 },
    { x: 9, y: 1 },
    { x: 8, y: 2 },
    { x: 9, y: 2 },
  ];
  const DEMO_WALK_LABELS = DEMO_WALK.slice(1).map((step) => ({ x: step.x, y: step.y, text: String(step.x), isOverBudget: step.isOverBudget }));
  const DEMO_WREN_REACH = [
    { x: 0, y: 3 },
    { x: 0, y: 5 },
    { x: 1, y: 5 },
    { x: 2, y: 5 },
  ];
  /** The hexagons' demo: cells an area covers by share, the area's outline and where it starts, in cells. */
  const DEMO_HEX_SIZE = { columns: 7, rows: 4 };
  const DEMO_AREA_CELLS = [
    { x: 3, y: 1, share: 1 },
    { x: 2, y: 1, share: 0.6 },
    { x: 3, y: 2, share: 0.6 },
    { x: 4, y: 1, share: 0.15 },
  ];
  const DEMO_AREA_ORIGIN = { x: 3.5, y: 0.6 };
  const DEMO_AREA_EDGE = [DEMO_AREA_ORIGIN, { x: 5, y: 3 }, { x: 2, y: 3 }];

  const ORES = [
    { id: 'copper', name: 'Copper', note: 'Soft, common' },
    { id: 'silver', name: 'Silver', note: 'Conducts sparks' },
    { id: 'obsidian', name: 'Obsidian', note: 'Needs a steel pick', locked: true },
    { id: 'starglass', name: 'Starglass', note: 'Falls at night' },
  ];
  const SEEDS = ['Fern', 'Moss', 'Reed', 'Lily', 'Sage', 'Thyme'].map((name) => ({ id: name.toLowerCase(), name }));
  /** The drawings the gallery's icon demos use: simple generic marks, not any product's table. */
  const DEMO_ICONS = Object.freeze({
    check: 'M5 12l5 5L20 7',
    search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM16 16l4 4',
    plus: 'M12 5v14M5 12h14',
    dot: 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z',
    wait: 'M7 4h10M7 20h10M8 4c0 5 8 5 8 8s-8 3-8 8M16 4c0 5-8 5-8 8s8 3 8 8',
    book: 'M6 4h10a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2zM6 18a2 2 0 0 1 2-2h10',
    bag: 'M6 8h12l-1 12H7zM9 8V6a3 3 0 0 1 6 0v2',
    note: 'M6 4h12v16H6zM9 9h6M9 13h6M9 17h3',
    chat: 'M4 5h16v11H9l-5 4z',
    people: 'M9 11a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M17 14a6 6 0 0 1 4 6',
  });
  /** The gallery's choice row: a chosen option, an unchosen one, a hint, and one disabled option. */
  const DEMO_SORTS = [
    { id: 'name', label: 'Name', hint: 'Alphabetical' },
    { id: 'size', label: 'Size', hint: 'Largest first' },
    { id: 'recent', label: 'Recent' },
    { id: 'manual', label: 'Manual', hint: 'Not kept in this demo', disabled: true },
  ];

  /** The number field's demo: a count from 1 to 9, so min, max and step all show. */
  const DEMO_COPIES = Object.freeze({ least: 1, most: 9, step: 1, start: '2' });
  /** The leaping stepper's demo: 1 to 20, one at a time or five at a time. */
  const DEMO_LEAP_ROWS = Array.from({ length: 20 }, (_, index) => ({ amount: index + 1, label: String(index + 1), canChoose: true }));
  const DEMO_LEAP_BY = 5;
  const DEMO_LEAP_START = 5;
  /** The two widths the measured box takes, CSS pixels: the readout under it follows each. */
  const DEMO_MEASURE_WIDTHS_PX = Object.freeze({ narrow: 120, wide: 240 });

  /**
   * A box whose size the hook reads back as it changes: a button swaps its width, and the readout follows.
   * A component of its own, because a hook runs only inside one.
   */
  const MeasuredDemo = () => {
    const isWide = Kit.ui.useSignal(false);
    const box = useRef(null);
    const size = useMeasured(box);
    const width = isWide.value ? DEMO_MEASURE_WIDTHS_PX.wide : DEMO_MEASURE_WIDTHS_PX.narrow;
    return html`<div class="gallery-demo">
      <div ref=${box} id="gallery-measure-box" class="gallery-measure-box" style=${{ width: width + 'px' }}></div>
      <${Cluster}>
        <span class="gallery-note" id="gallery-measure-readout">${size.value.width + ' × ' + size.value.height}</span>
        <${Button} id="gallery-measure-toggle" onClick=${() => (isWide.value = !isWide.value)}>${isWide.value ? 'Narrower' : 'Wider'}<//>
      <//>
    </div>`;
  };

/** The size of a pretend token on the gallery's board, CSS pixels: a finger's width. */
  const DEMO_TOKEN_PX = 44;
  /** How far the pretend board's own control (kept clear by every surface) stands in from the board's top right corner, CSS pixels. */
  const DEMO_CONTROL_INSET_PX = 8;
  /** How far every surface stays from the board's edge, CSS pixels: the board's own rounded corner and a little air. */
  const DEMO_ROOM_INSET_PX = 8;
  /** How far one press of Walk moves the archer, CSS pixels. */
  const DEMO_WALK_PX = 24;
  /**
   * Pieces on the pretend board, placed in CSS pixels from its top left, near enough that their words must make room for each
   * other. Made-up people and a crate: generic marks, not any product's.
   */
  const DEMO_PIECES = Object.freeze([
    { id: 'archer', mark: 'A', name: 'Archer', left: 64, top: 190 },
    { id: 'knight', mark: 'K', name: 'Knight', left: 118, top: 190 },
    { id: 'crate', mark: 'C', name: 'Crate', left: 160, top: 40 },
  ]);
  /** Two more pieces that join the board when the crowd comes, hemmed in among the others so their words have no room. */
  const DEMO_CROWD = Object.freeze([
    { id: 'scout', mark: 'S', name: 'Scout', left: 64, top: 120 },
    { id: 'warden', mark: 'W', name: 'Warden', left: 118, top: 120 },
  ]);
  /** What the two speakers say, in turn: short lines and one long enough to be cut to three lines. */
  const DEMO_LINES = Object.freeze({
    archer: ['Hold the bridge!', 'Two on the left, behind the cart.', 'If the gate falls before the bells ring, we fall back to the mill and hold the stairs until the river rises.'],
    knight: ['On me.', 'Shields up!', 'I will keep them busy; you find the lever.'],
  });
  /** What the crowd says, all at once and at length, so the later speakers are left with no room for their words. */
  const DEMO_CROWD_LINES = Object.freeze({
    scout: 'Riders on the north road, six of them, with a wagon and two dogs; they will reach the ford before dusk.',
    warden: 'Nobody crosses the bridge until the mayor says so, and the mayor is asleep, so nobody crosses at all.',
  });
  /** Who speaks first: a later speaker keeps clear of every earlier one, never the other way (two would chase each other). */
  const DEMO_SPEAKING_ORDER = Object.freeze(['archer', 'knight', 'scout', 'warden']);

  /** @param {{left: number, top: number}} piece @returns {{left: number, top: number, width: number, height: number}} its box on the board */
  const tokenBoxOf = (piece) => ({ left: piece.left, top: piece.top, width: DEMO_TOKEN_PX, height: DEMO_TOKEN_PX });

  /**
   * A pretend board with three pieces: two speak in bubbles that stand clear of each other, of the board's control and,
   * where they can, of the other pieces; the crate opens a short menu beside it on a press or a right click.
   * A component of its own, because it measures the board and holds what is open.
   */
  const OverBoardDemo = () => {
    const board = useRef(null);
    const room = useMeasured(board);
    const controlSlot = useRef(null);
    const controlSize = useMeasured(controlSlot);
    const walked = Kit.ui.useSignal(0);
    const lineAt = Kit.ui.useSignal(0);
    const isCrowded = Kit.ui.useSignal(false);
    const shown = Kit.ui.useSignal({ archer: true, knight: true });
    const firstSpeaker = Kit.ui.useSignal(null);
    const places = Kit.ui.useSignal({});
    const menuOn = Kit.ui.useSignal(null);
    const readout = Kit.ui.useSignal('Nothing chosen yet');
    const allPieces = isCrowded.value ? [...DEMO_PIECES, ...DEMO_CROWD] : DEMO_PIECES;
    const pieces = allPieces.map((piece) => (piece.id === 'archer' ? { ...piece, left: piece.left + walked.value } : piece));
    const roomBox = { left: DEMO_ROOM_INSET_PX, top: DEMO_ROOM_INSET_PX, width: room.value.width - DEMO_ROOM_INSET_PX * 2, height: room.value.height - DEMO_ROOM_INSET_PX * 2 };
    // The control's box is measured, not assumed: its width is its word's, which a theme or a language changes.
    const control = { left: room.value.width - DEMO_CONTROL_INSET_PX - controlSize.value.width, top: DEMO_CONTROL_INSET_PX, width: controlSize.value.width, height: controlSize.value.height };
    const otherTokens = (id) => pieces.filter((piece) => piece.id !== id).map(tokenBoxOf);
    const placed = (id) => (place) => (places.value = { ...places.value, [id]: place });
    const wordsOf = (id) => (id in DEMO_CROWD_LINES ? DEMO_CROWD_LINES[id] : DEMO_LINES[id][lineAt.value % DEMO_LINES[id].length]);
    // Who speaks first: the one whose small bubble was pressed last, then the usual order.
    const speakingOrder = firstSpeaker.value ? [firstSpeaker.value, ...DEMO_SPEAKING_ORDER.filter((id) => id !== firstSpeaker.value)] : DEMO_SPEAKING_ORDER;
    const takeOff = (id) => () => (shown.value = { ...shown.value, [id]: false });
    // A press on a small bubble asks to read its words. They are said whole in the page's own line, as a log would say
    // them, and the speaker goes first, so its words stand whole beside it wherever they then fit, never over a piece.
    const readWhole = (id) => () => {
      firstSpeaker.value = id;
      readout.value = allPieces.find((piece) => piece.id === id).name + ': ' + wordsOf(id);
    };
    const bubbleOf = (id) => {
      const piece = pieces.find((each) => each.id === id);
      // Words never cover a piece: with no room clear of them they stand as a small ellipsis instead. Earlier speakers keep
      // their places and later ones give way: two surfaces that each kept clear of the other would chase each other round
      // their tokens.
      const earlier = speakingOrder.slice(0, speakingOrder.indexOf(id)).filter((each) => shown.value[each] && places.value[each]).map((each) => places.value[each]);
      const words = wordsOf(id);
      // Keyed by the line: a new line is a new bubble, placed afresh; the same line keeps its side while its speaker walks.
      return html`<${Anchored} key=${id + lineAt.value} id=${'gallery-said-' + id} box=${tokenBoxOf(piece)} room=${roomBox} taken=${[control, ...otherTokens(id), ...earlier]} onPlace=${placed(id)}
        smaller=${(place) => html`<${Bubble} small tailToward=${place.tail} onPress=${readWhole(id)}>${words}<//>`}>
        ${(place) => html`<${Bubble} tailToward=${place.tail} onPress=${takeOff(id)}>${words}<//>`}
      <//>`;
    };
    const closeMenu = () => (menuOn.value = null);
    const chose = (verb) => () => {
      readout.value = 'Chose: ' + verb;
      closeMenu();
    };
    const openMenu = (event, piece) => {
      event.preventDefault();
      if (piece.id === 'crate') menuOn.value = piece.id;
    };
    const crate = pieces.find((piece) => piece.id === 'crate');
    const bubblesShown = speakingOrder.filter((id) => shown.value[id]);
    return html`<div class="gallery-demo">
      <div ref=${board} id="gallery-board" class="gallery-board">
        ${pieces.map((piece) => html`<button key=${piece.id} type="button" id=${'gallery-piece-' + piece.id} class="gallery-piece" aria-label=${piece.name} style=${{ left: piece.left + 'px', top: piece.top + 'px' }} onClick=${(event) => openMenu(event, piece)} onContextMenu=${(event) => openMenu(event, piece)}>${piece.mark}</button>`)}
        <span ref=${controlSlot} class="gallery-board-control" style=${{ top: DEMO_CONTROL_INSET_PX + 'px', right: DEMO_CONTROL_INSET_PX + 'px' }}><${Button} id="gallery-board-control" hint="Fit the board">Fit<//></span>
        ${room.value.width > 0 ? bubblesShown.map(bubbleOf) : null}
        ${menuOn.value && room.value.width > 0
          ? html`<${Anchored} id="gallery-crate-menu" box=${tokenBoxOf(crate)} room=${roomBox} side="right" whenFull="cover" taken=${[control]} avoid=${[speakingOrder.filter((id) => shown.value[id] && places.value[id]).map((id) => places.value[id])]}>
              <${ContextMenu} title="Crate" about="Wooden, nailed shut" onClose=${closeMenu}>
                <${MenuRow} label="Open" keycap="O" onPress=${chose('Open')} />
                <${MenuRow} label="Push" note="5 ft" keycap="P" onPress=${chose('Push')} />
                <${MenuRow} label="Pick the lock" note="Needs a pick" disabled onPress=${chose('Pick the lock')} />
                <${MenuRow} label="Burn" keycap="B" onPress=${chose('Burn')} />
              <//>
            <//>`
          : null}
      </div>
      <${Cluster}>
        <${Button} id="gallery-said-next" onClick=${() => {
          lineAt.value += 1;
          shown.value = { archer: true, knight: true, scout: isCrowded.value, warden: isCrowded.value };
          firstSpeaker.value = null;
        }}>Next line<//>
        <${Button} id="gallery-said-walk" onClick=${() => (walked.value += DEMO_WALK_PX)}>Walk<//>
        <${Button} id="gallery-said-crowd" pressed=${isCrowded.value} onClick=${() => {
          isCrowded.value = !isCrowded.value;
          shown.value = { ...shown.value, scout: isCrowded.value, warden: isCrowded.value };
        }}>Crowd<//>
        <span class="gallery-note" id="gallery-board-readout">${readout.value}</span>
      <//>
    </div>`;
  };

  /**
   * The four kinds of line a page shows over its play: each Dismiss takes its line away, the standing line's button
   * says it was pressed, and one button brings them all back. A component of its own, because it holds which are gone.
   */
  const BannerKindsDemo = () => {
    const gone = Kit.ui.useSignal([]);
    const said = Kit.ui.useSignal('');
    const dismiss = (id) => () => (gone.value = [...gone.value, id]);
    const isUp = (id) => !gone.value.includes(id);
    return html`<div class="gallery-demo">
      ${isUp('refusal') ? html`<${Banner} id="gallery-banner-refusal" tone="bad" title="That move was refused" text="The way is blocked." onDismiss=${dismiss('refusal')} />` : null}
      <${Banner} id="gallery-banner-standing" icon=${html`<${Icon} path=${DEMO_ICONS.wait} />`} title="Waiting for the host" text=${said.value} action=${{ label: 'Open', onClick: () => (said.value = 'Opened') }} />
      ${isUp('quiet') ? html`<${Banner} id="gallery-banner-quiet" title="Your marks were cleared." onDismiss=${dismiss('quiet')} />` : null}
      ${isUp('cut') ? html`<div class="gallery-narrow"><${Banner} id="gallery-banner-cut" tone="warn" mostLines=${1} title="The map could not be read" text="Its tiles name a picture that is not in the folder you chose." onDismiss=${dismiss('cut')} /></div>` : null}
      ${gone.value.length ? html`<${Button} id="gallery-banners-again" onClick=${() => (gone.value = [])}>Show them again<//>` : null}
    </div>`;
  };

  /**
   * The garden plan's seeds: made-up plants, more than the reading list's search threshold, one out of season.
   * Each row's `about` is what the reading pane shows.
   */
  const DEMO_SEEDS = Object.freeze([
    { id: 'pea', label: 'Pea', line: 'Climbs, needs a frame', about: 'Sown early in cool soil. Pick the pods young and the plant keeps flowering for weeks.' },
    { id: 'bean', label: 'Runner bean', line: 'Climbs, full sun', about: 'Twines up a pole to head height. Red flowers bring bees to the whole bed.' },
    { id: 'carrot', label: 'Carrot', line: 'Root, deep loose soil', about: 'Sown thinly and left alone. Stony ground forks the roots, so the soil is sieved first.' },
    { id: 'beet', label: 'Beetroot', line: 'Root, any soil', about: 'Each seed is a cluster of several, so seedlings are thinned to one a hand apart.' },
    { id: 'lettuce', label: 'Lettuce', line: 'Leaf, part shade', about: 'Cut leaves from the outside and the heart grows on. Bolts quickly in a hot spell.' },
    { id: 'chard', label: 'Chard', line: 'Leaf, stems in colours', about: 'Stems of red, yellow and white. One sowing crops from summer into the next spring.' },
    { id: 'kale', label: 'Kale', line: 'Leaf, hardy', about: 'Stands through frost and tastes sweeter for it. Netted against pigeons in winter.' },
    { id: 'onion', label: 'Onion', line: 'Bulb, full sun', about: 'Grown from small sets pressed into the soil, tips showing. Lifted when the tops fall over.' },
    { id: 'garlic', label: 'Garlic', line: 'Bulb, sown in autumn', disabled: true, why: 'Sown in autumn only', about: 'Each clove planted in autumn becomes a whole bulb by midsummer.' },
    { id: 'squash', label: 'Squash', line: 'Fruit, sprawls', about: 'One plant covers a square metre. Kept off wet ground on a tile so the fruit does not rot.' },
    { id: 'tomato', label: 'Tomato', line: 'Fruit, warm and sheltered', about: 'Pinch out the side shoots and tie the stem to a cane as it grows.' },
    { id: 'pepper', label: 'Pepper', line: 'Fruit, warmest spot', about: 'Slow to start: sown indoors in late winter and moved out once nights are warm.' },
    { id: 'radish', label: 'Radish', line: 'Root, ready in a month', about: 'The quickest crop of all, sown between slower rows to mark where they are.' },
    { id: 'spinach', label: 'Spinach', line: 'Leaf, cool weather', about: 'Best in spring and autumn. Kept watered or it runs to seed.' },
    { id: 'leek', label: 'Leek', line: 'Stem, long season', about: 'Dropped into deep holes and watered in, so the stems grow long and white.' },
    { id: 'sunflower', label: 'Sunflower', line: 'Flower, very tall', about: 'Grown for the birds as much as for the seeds. Staked against the wind.' },
  ]);
  /** The beds a garden may have: four rows, so the reading list draws no search. */
  const DEMO_BEDS = Object.freeze([
    { id: 'raised', label: 'Raised bed', line: '2 by 1 metres', about: 'Warms early in spring and drains well. Its edges keep the paths tidy.' },
    { id: 'border', label: 'Border', line: 'Along a wall', about: 'The wall holds the day\'s heat into the evening: good for fruit that likes warmth.' },
    { id: 'pots', label: 'Pots', line: 'On a step or a sill', about: 'Moved to follow the sun. Dries out fast, so watered every day in summer.' },
    { id: 'rows', label: 'Open rows', line: 'Dug ground', about: 'The most room for the least work, once the ground is cleared of weeds.' },
  ]);
  const DEMO_WATERINGS = Object.freeze([{ id: 'can', label: 'By can' }, { id: 'hose', label: 'Soaker hose' }, { id: 'rain', label: 'Rain only' }]);
  /** The most seeds one bed holds in the demo, so the count and the refusal past it are reachable. */
  const DEMO_SEED_MOST = 3;
  /** Below this width, CSS pixels, the garden lays its rail along the top as one line, as a phone screen would. */
  const DEMO_RAIL_LYING_BELOW_PX = 560;

  /**
   * A garden planned in five steps: a rail beside the open step, each step answered with kit parts (a reading list
   * for the beds and one with a search for the seeds, a choice row, a text field), Back, Next and Fill in the rest.
   * Watering waits until a seed is chosen. A component of its own, because it holds the answers and the open step.
   */
  const GardenStepsDemo = () => {
    const box = useRef(null);
    const size = useMeasured(box);
    const open = Kit.ui.useSignal('bed');
    const bed = Kit.ui.useSignal(null);
    const seeds = Kit.ui.useSignal([]);
    const watering = Kit.ui.useSignal(null);
    const name = Kit.ui.useSignal('');
    const labelOf = (rows, id) => (rows.find((row) => row.id === id) || {}).label;
    /** @type {Array<{id: string, label: string, done: boolean, answer?: string, disabled?: boolean, why?: string}>} */
    const steps = [
      { id: 'bed', label: 'Bed', answer: labelOf(DEMO_BEDS, bed.value), done: Boolean(bed.value) },
      { id: 'seeds', label: 'Seeds', answer: seeds.value.map((id) => labelOf(DEMO_SEEDS, id)).join(', ') || undefined, done: seeds.value.length > 0 },
      { id: 'water', label: 'Watering', answer: labelOf(DEMO_WATERINGS, watering.value), done: Boolean(watering.value), ...(seeds.value.length ? {} : { disabled: true, why: 'Choose seeds first' }) },
      { id: 'name', label: 'Name', answer: name.value.trim() || undefined, done: name.value.trim() !== '' },
      { id: 'review', label: 'Review', done: false },
    ];
    const { back, next } = Kit.uiLogic.stepRailNeighbours(steps, open.value);
    const fillTheRest = () => {
      if (!bed.value) bed.value = DEMO_BEDS[0].id;
      if (!seeds.value.length) seeds.value = DEMO_SEEDS.slice(0, DEMO_SEED_MOST).map((seed) => seed.id);
      if (!watering.value) watering.value = DEMO_WATERINGS[0].id;
      if (!name.value.trim()) name.value = 'Back garden';
      open.value = 'review';
    };
    const reading = (row) => html`<p>${row.about}</p>`;
    const STEP_VIEWS = {
      bed: () => html`<${ReadingList} id="gallery-beds" label="Beds" rows=${DEMO_BEDS} selected=${bed} reading=${reading} />`,
      seeds: () => html`<${ReadingList} id="gallery-seeds" label="Seeds" rows=${DEMO_SEEDS} selected=${seeds} multiple most=${DEMO_SEED_MOST} reading=${reading} />`,
      water: () => html`<${ChoiceRow} id="gallery-watering" label="Watering" options=${DEMO_WATERINGS.map((option) => ({ ...option, selected: option.id === watering.value }))} onChoose=${(id) => (watering.value = id)} />`,
      name: () => html`<${TextField} id="gallery-garden-name" label="Name of the garden" value=${name} maxLength=${40} />`,
      review: () => html`<${Rows} id="gallery-garden-review" label="The plan">${steps.slice(0, -1).map((step) => html`<${Row} key=${step.id} label=${step.label} value=${step.answer || 'Not chosen'} />`)}<//>`,
    };
    const isLying = size.value.width > 0 && size.value.width < DEMO_RAIL_LYING_BELOW_PX;
    return html`<div ref=${box} id="gallery-garden" class="gallery-garden" data-lying=${isLying ? '' : undefined}>
      <${StepRail} id="gallery-steps" class="gallery-garden-rail" label="Steps of the garden" steps=${steps} current=${open.value} lying=${isLying} onChoose=${(id) => (open.value = id)} />
      <div class="gallery-garden-step">
        <div class="gallery-garden-work">${STEP_VIEWS[open.value]()}</div>
        <${ActionRow} id="gallery-garden-actions">
          <${Button} id="gallery-garden-back" variant="quiet" disabled=${back === null} onClick=${() => (open.value = back)}>Back<//>
          <${Button} id="gallery-garden-fill" variant="quiet" onClick=${fillTheRest}>Fill in the rest<//>
          <${Button} id="gallery-garden-next" variant="primary" disabled=${next === null} onClick=${() => (open.value = next)}>Next<//>
        <//>
      </div>
    </div>`;
  };

  /**
   * A pretend profile page holding the character creator's look editor as one of its parts, in a window opened from
   * the page: what the page is handed after each edit shows under it. A component of its own, because it holds whether
   * the window is open, where it was moved, and the last code.
   */
  const LookEditorDemo = () => {
    const isOpen = Kit.ui.useSignal(false);
    const offset = Kit.ui.useSignal({ dx: 0, dy: 0 });
    const code = Kit.ui.useSignal('');
    const edits = Kit.ui.useSignal(0);
    const onChange = (recipe, shareCode) => {
      code.value = shareCode;
      edits.value += 1;
    };
    return html`<div class="gallery-demo">
      <div id="gallery-profile" class="gallery-desk gallery-profile">
        ${isOpen.value
          ? html`<${Window} id="gallery-window-look" class="gallery-window-look" title="Look" offset=${offset.value} onMove=${(to) => (offset.value = to)} onClose=${() => (isOpen.value = false)}>
              <div class="gallery-look-box"><${Kit.creator.LookEditor} id="gallery-look" label="Look" code=${code.value || undefined} onChange=${onChange} /></div>
            <//>`
          : null}
      </div>
      <${Cluster}>
        <${Button} id="gallery-open-look" expanded=${isOpen.value} onClick=${() => (isOpen.value = !isOpen.value)}>${isOpen.value ? 'Close the look' : 'Edit the look'}<//>
        <span class="gallery-note" id="gallery-look-readout">${edits.value ? 'Edits: ' + edits.value + '. Look code: ' + code.value.length + ' characters' : 'No edit yet'}</span>
      <//>
    </div>`;
  };

  /** The window demo's light choices: one row of three, as a lantern's settings might be. */
  const DEMO_LIGHTS = Object.freeze([{ id: 'dim', label: 'Dim' }, { id: 'bright', label: 'Bright' }, { id: 'out', label: 'Out' }]);
  /** A pretend journal's entries. Made-up places, no product's. */
  const DEMO_ENTRIES = Object.freeze([
    { id: 'one', label: 'Day one', value: 'The bridge' },
    { id: 'two', label: 'Day two', value: 'The mill' },
    { id: 'three', label: 'Day three', value: 'The river' },
  ]);
  /** What the journal's pace is made of: a made-up rule, shown by a Breakdown from the figure. */
  const DEMO_PACE = Object.freeze({ base: { label: 'Walking', amount: 30 }, terms: [{ label: 'Heavy pack', amount: -10 }, { label: 'Boots', amount: 5 }], total: { label: 'Pace', amount: 25 } });
  /** Where the demo's windows stand before anyone moves them: at the homes their classes give. */
  const WINDOWS_AT_HOME = Object.freeze({ journal: { dx: 0, dy: 0 }, lantern: { dx: 0, dy: 0 } });

  /**
   * A pretend desk with a piece on it and two windows a person opens from the buttons under it: a journal (an icon,
   * minimize, a field) and a lantern's settings. The one pressed last is on top; the piece stays in reach of the pointer.
   * A component of its own, because it holds which windows are open, where they were moved and how each was closed.
   */
  const WindowsDemo = () => {
    const open = Kit.ui.useSignal([]);
    const offsets = Kit.ui.useSignal(WINDOWS_AT_HOME);
    const isMinimized = Kit.ui.useSignal(false);
    const light = Kit.ui.useSignal('dim');
    const readout = Kit.ui.useSignal('No window closed yet');
    const isOpen = (id) => open.value.includes(id);
    // The open list is the order of the windows from the bottom up: the last is on top.
    const toTop = (id) => {
      if (open.value[open.value.length - 1] !== id) open.value = [...open.value.filter((each) => each !== id), id];
    };
    const closeOne = (id) => (why) => {
      open.value = open.value.filter((each) => each !== id);
      readout.value = 'Closed by: ' + why;
    };
    const moveOne = (id) => (to) => (offsets.value = { ...offsets.value, [id]: to });
    // A class for each place in the open list, so the page orders the windows without moving their elements.
    const layerOf = (id) => 'gallery-window-layer-' + (open.value.indexOf(id) + 1);
    const journal = html`<${Window}
      id="gallery-window-journal"
      class=${'gallery-window-journal ' + layerOf('journal')}
      title="Journal"
      icon=${html`<${Icon} path=${DEMO_ICONS.book} />`}
      offset=${offsets.value.journal}
      onMove=${moveOne('journal')}
      onRaise=${() => toTop('journal')}
      minimized=${isMinimized.value}
      onMinimize=${() => (isMinimized.value = !isMinimized.value)}
      onClose=${closeOne('journal')}
    >
      <${Rows} label="Entries">${DEMO_ENTRIES.map((entry) => html`<${Row} key=${entry.id} label=${entry.label} value=${entry.value} />`)}<//>
      <${Popover} class="gallery-journal-pace" name=${'Pace ' + DEMO_PACE.total.amount + ', how it is worked out'} trigger=${html`<span class="gallery-figure"><small>Pace</small><b>${DEMO_PACE.total.amount}</b></span>`}><${Breakdown} title="Pace" ...${DEMO_PACE} /><//>
      <${TextField} id="gallery-journal-note" label="Note" />
    <//>`;
    const lantern = html`<${Window}
      id="gallery-window-lantern"
      class=${'gallery-window-lantern ' + layerOf('lantern')}
      title="Lantern"
      offset=${offsets.value.lantern}
      onMove=${moveOne('lantern')}
      onRaise=${() => toTop('lantern')}
      onClose=${closeOne('lantern')}
    >
      <${ChoiceRow} label="Light" options=${DEMO_LIGHTS.map((option) => ({ ...option, selected: option.id === light.value }))} onChoose=${(id) => (light.value = id)} />
    <//>`;
    return html`<div class="gallery-demo">
      <div id="gallery-desk" class="gallery-desk">
        <button type="button" id="gallery-desk-piece" class="gallery-piece gallery-desk-piece" aria-label="Archer" onClick=${() => (readout.value = 'Piece pressed')}>A</button>
        ${isOpen('journal') ? journal : null}
        ${isOpen('lantern') ? lantern : null}
      </div>
      <${Cluster}>
        <${Button} id="gallery-open-journal" onClick=${() => toTop('journal')}>Journal<//>
        <${Button} id="gallery-open-lantern" onClick=${() => toTop('lantern')}>Lantern<//>
        <span class="gallery-note" id="gallery-windows-readout">${readout.value}</span>
      <//>
    </div>`;
  };

  /** What the bottom sheet demo's tabs list. Made-up things and people, no product's. */
  const DEMO_SHEET_ROWS = Object.freeze({
    bag: [{ id: 'rope', label: 'Rope', value: '50 ft' }, { id: 'lamp', label: 'Lantern', value: 'Lit' }, { id: 'food', label: 'Rations', value: '3 days' }],
    chat: [{ id: 'one', label: 'Wren', value: 'Left at the mill?' }, { id: 'two', label: 'Ash', value: 'Yes, then the bridge.' }],
    requests: [{ id: 'one', label: 'Wren', value: 'Needs an answer' }, { id: 'two', label: 'Ash', value: 'Waiting at the mill' }],
    prep: [{ id: 'wren', label: 'Wren', value: 'Scout' }, { id: 'ash', label: 'Ash', value: 'Healer' }],
  });

  /**
   * A pretend phone screen: a piece on a board and, along its bottom, a panel with five tabs and a board control riding
   * its top edge. The note under Notes is not held by the demo, so it is kept only because the panel keeps every tab.
   * One tab carries a word mark (drawn as a dot) and its neighbour a count (drawn as a badge). A component of its own,
   * because it holds which tab is chosen and whether the panel is open.
   */
  const BottomSheetDemo = () => {
    const isOpen = Kit.ui.useSignal(false);
    const chosen = Kit.ui.useSignal('bag');
    const onOpen = (id) => {
      if (id !== null) chosen.value = id;
      isOpen.value = id !== null;
    };
    const rowsOf = (label, rows) => html`<${Rows} label=${label}>${rows.map((row) => html`<${Row} key=${row.id} label=${row.label} value=${row.value} />`)}<//>`;
    const iconOf = (name) => html`<${Icon} path=${DEMO_ICONS[name]} />`;
    const tabs = [
      { id: 'bag', label: 'Bag', icon: iconOf('bag'), content: rowsOf('Bag', DEMO_SHEET_ROWS.bag) },
      { id: 'notes', label: 'Notes', icon: iconOf('note'), content: html`<${TextField} id="gallery-sheet-note" label="Note" />` },
      { id: 'chat', label: 'Chat', icon: iconOf('chat'), mark: DEMO_SHEET_ROWS.chat.length, name: 'Chat, two new messages', content: rowsOf('Chat', DEMO_SHEET_ROWS.chat) },
      { id: 'requests', label: 'Requests', icon: iconOf('chat'), mark: 'needs answer', markTone: 'warn', content: rowsOf('Requests', DEMO_SHEET_ROWS.requests) },
      { id: 'prep', label: 'Prep', icon: iconOf('people'), mark: '99+', markTone: 'bad', content: rowsOf('Prep', DEMO_SHEET_ROWS.prep) },
    ].map((tab) => ({ ...tab, selected: tab.id === chosen.value }));
    return html`<div id="gallery-phone" class="gallery-phone">
      <button type="button" class="gallery-piece gallery-phone-piece" aria-label="Knight">K</button>
      <${BottomSheet} id="gallery-sheet" class="gallery-sheet" label="Panels" tabs=${tabs} open=${isOpen.value} onOpen=${onOpen} head=${html`<${Button} id="gallery-sheet-fit" hint="Fit the board">Fit<//>`} />
    </div>`;
  };

  /** One titled block of the gallery. */
  const GallerySection = ({ title, note, children }) =>
    html`<section class="gallery-section">
      <h3>${title}</h3>
      ${note ? html`<p class="gallery-note">${note}</p>` : null}
      ${children}
    </section>`;

  /** A captioned example inside a section. */
  const Demo = ({ caption, children }) => html`<div class="gallery-demo"><span class="ui-label">${caption}</span>${children}</div>`;

  /**
   * Builds the gallery view and the signals behind it.
   * @param {Object} ctx the shell context
   * @returns {{view: *, level: Object, lives: Object, isAnimated: Object}} the template plus the live values the frame loop drives
   */
  const createGallery = (ctx) => {
    const skin = signal('glass');
    const level = signal(0.4);
    const lives = signal(3);
    const coins = signal(1250);
    const isAnimated = signal(true);
    const isMuted = signal(false);
    const isBusy = signal(false);
    const isExpanded = signal(false);
    const isKeycapHidden = signal(false);
    const buttonPressed = signal('none');
    const pointedButton = signal('');
    const focusedButton = signal('');
    const isDialogOpen = signal(false);
    const isSheetOpen = signal(false);
    const isRequiredOpen = signal(false);
    const lastAnswer = signal('nothing yet');
    const playerName = signal('Wren');
    const refFieldText = signal('Rook');
    const refFieldState = signal('not focused');
    const nameError = computed(() => (playerName.value.trim() ? '' : 'A name is needed to join a table.'));
    const volume = signal(0.6);
    const chosenOre = signal('copper');
    const chosenSeeds = signal(['fern', 'reed']);
    const scrolledBy = signal(0);
    const statblock = signal(DEMO_STATBLOCK);
    const emptyNote = signal('');
    const limitedNote = signal('The door is trapped. Check the hinges.');
    const rollKind = signal('save');
    const noRollKind = signal(undefined);
    const lastFile = signal('No file read yet');
    const isBannerShown = signal(true);
    const isDisclosureOpen = signal(false);
    const planAmount = signal(DEMO_POINT_START);
    const planAnswer = signal('nothing yet');
    const galleryPlan = computed(() => pointPlanAt(planAmount.value));
    const yardCursor = signal({ x: 2, y: 2 });
    const hexCursor = signal({ x: 5, y: 2 });
    const standingChoice = signal('demo-floor');
    const lyingChoice = signal('demo-lamp');
    const sortChoice = signal('name');
    const sortOptions = computed(() => DEMO_SORTS.map((option) => ({ ...option, selected: option.id === sortChoice.value })));
    const copies = signal(DEMO_COPIES.start);
    const copiesChanged = signal('none yet');
    const itemName = signal('');
    const itemCount = signal('1');
    const itemsAdded = signal([]);
    const leapAmount = signal(DEMO_LEAP_START);
    let toastCount = 0;
    const addItem = () => {
      itemsAdded.value = [...itemsAdded.value, itemName.value.trim()];
      itemName.value = '';
    };

    const wear = (name) => {
      skin.value = name;
      Kit.theme.apply('gallery', { skin: name });
    };
    const demoBusy = () => {
      isBusy.value = true;
      setTimeout(() => (isBusy.value = false), BUSY_DEMO_MS);
    };
    const answerButtons = (close) => html`<${Button} onClick=${() => close('later')}>Later<//><${Button} variant="primary" onClick=${() => close('sell')}>Sell<//>`;
    const rows = Array.from({ length: DEMO_ROW_COUNT }, (_, index) => html`<${Card} key=${index} mark=${index + 1} title=${`Row ${index + 1}`} text="Drag, wheel, or focus the pane and use the arrow keys" />`);
    const pages = Array.from({ length: DEMO_PAGE_COUNT }, (_, index) => html`<${Card} key=${index} class="gallery-page" title=${`Page ${index + 1} of ${DEMO_PAGE_COUNT}`} text="Swipe sideways; it settles on a page" />`);

    /** A banner the person can dismiss, and a button that brings it back: a component, so it re-draws when the signal changes. */
    const DismissibleBanner = () =>
      isBannerShown.value
        ? html`<${Banner} id="gallery-inline-banner" title="You can dismiss this one" tone="warn" onDismiss=${() => (isBannerShown.value = false)} />`
        : html`<${Button} id="gallery-banner-again" onClick=${() => (isBannerShown.value = true)}>Show the banner again<//>`;

    /** A field the page focuses through its ref and moves the cursor to the end of, reporting focus and blur. */
    const RefFieldDemo = () => {
      const field = useRef(null);
      const focusAtEnd = () => {
        const input = field.current;
        if (!input) return;
        input.focus();
        const end = input.value.length;
        input.setSelectionRange(end, end);
      };
      return html`<div class="gallery-demo">
        <${TextField} id="gallery-ref-field" label="Focus from a ref" value=${refFieldText} inputRef=${field} onFocus=${() => (refFieldState.value = 'focused')} onBlur=${() => (refFieldState.value = 'blurred')} />
        <${Cluster}>
          <${Button} id="gallery-ref-focus" onClick=${focusAtEnd}>Focus at end<//>
          <span class="gallery-note" id="gallery-ref-readout">${refFieldState}</span>
        <//>
      </div>`;
    };

    const view = html`<div class="gallery">
      <${ScrollPane} fill id="gallery-scroll" label="Component gallery" safe>
        <div class="gallery-inner">
          <header class="gallery-head">
            <h2>clikit components</h2>
            <p>Every component of kit/ui in every state. Pick a skin to see the same markup under each theme.</p>
            <${Cluster} class="gallery-skins">
              ${Object.keys(Kit.theme.SKINS).map((name) => html`<${Button} key=${name} id=${'skin-' + name} pressed=${computed(() => skin.value === name)} onClick=${() => wear(name)}>${name}<//>`)}
            <//>
          </header>

          <${GallerySection} title="Scroll pane" note="Native scrolling: momentum, overscroll kept inside, fade edges where more lies beyond, arrow keys when focused.">
            <${Demo} caption=${computed(() => `Vertical with snap. Scrolled ${scrolledBy.value}px`)}>
              <div onScrollCapture=${(event) => (scrolledBy.value = Math.round(event.target.scrollTop))}>
                <${ScrollPane} id="gallery-pane" class="gallery-pane" snap="start" label="Demo rows"><${Stack}>${rows}<//><//>
              </div>
            <//>
            <${Demo} caption="Horizontal, snapping to the centre">
              <${ScrollPane} id="gallery-pages" axis="x" snap="center" label="Demo pages"><div class="gallery-pages">${pages}</div><//>
            <//>
          <//>

          <${GallerySection} title="Buttons" note="Variants, and the states a button can be in.">
            <${Cluster}>
              <${Button}>Default<//>
              <${Button} variant="primary">Primary<//>
              <${Button} variant="quiet">Quiet<//>
              <${Button} variant="danger">Danger<//>
              <${Button} sub="120 coins">With a sub line<//>
            <//>
            <${Cluster}>
              <${Button} id="gallery-toggle" pressed=${isMuted} onClick=${() => (isMuted.value = !isMuted.value)}>${computed(() => (isMuted.value ? 'Pressed' : 'Not pressed'))}<//>
              <${Button} disabled>Disabled<//>
              <${Button} variant="primary" disabled>Disabled primary<//>
              <${Button} id="gallery-busy" variant="primary" busy=${isBusy} onClick=${demoBusy}>Press to be busy<//>
              <${Button} busy>Busy<//>
            <//>
            <${Cluster}>
              <${Button} id="gallery-key-button" icon=${html`<${Icon} name="check" icons=${DEMO_ICONS} />`} keys="Enter" onClick=${() => {}}>Confirm<//>
              <${Button} id="gallery-hint-button" hint="Saves the current draft" onClick=${() => Kit.ui.notify('Saved')}>Save<//>
            <//>
            <${Cluster}>
              <${Button} id="gallery-unavailable" unavailable onClick=${() => (buttonPressed.value = 'unavailable')}>Unavailable<//>
              <${Button} id="gallery-expanded" expanded=${isExpanded} onClick=${() => (isExpanded.value = !isExpanded.value)}>${computed(() => (isExpanded.value ? 'Panel open' : 'Panel shut'))}<//>
              <${Button} id="gallery-shortcut" keyShortcuts="Alt+K" onClick=${() => (buttonPressed.value = 'shortcut')}>Shortcut<//>
            <//>
            <${Cluster}>
              <${Button} id="gallery-events-button" onPointerEnter=${() => (pointedButton.value = 'events')} onPointerLeave=${() => (pointedButton.value = '')} onFocus=${() => (focusedButton.value = 'events')} onBlur=${() => (focusedButton.value = '')} onClick=${() => (buttonPressed.value = 'events')}>Hover or focus<//>
              <span class="gallery-note" id="gallery-button-readout">${computed(() => `Pressed: ${buttonPressed.value}; pointed: ${pointedButton.value || 'none'}; focused: ${focusedButton.value || 'none'}`)}</span>
            <//>
            <${Cluster}>
              <${Button} id="gallery-keep-keycap" keys="K" hideKeycap=${isKeycapHidden} keepKeycapSpace onClick=${() => (buttonPressed.value = 'keep')}>Keep key width<//>
              <${Button} id="gallery-lose-keycap" keys="K" hideKeycap=${isKeycapHidden} onClick=${() => (buttonPressed.value = 'lose')}>Lose key width<//>
              <${Button} id="gallery-keycap-toggle" onClick=${() => (isKeycapHidden.value = !isKeycapHidden.value)}>Toggle key cap<//>
            <//>
          <//>

          <${GallerySection} title="Meter, progress, stat, pips" note="Bound to signals: each frame writes only the value that changed.">
            <${Toggle} id="gallery-animate" label="Animate the values" checked=${isAnimated} />
            <${Stack} rowAt="medium">
              <${Meter} label="Heat" value=${level} tone="warn" />
              <${Meter} label="Hull" value=${computed(() => 1 - level.value)} tone="bad" />
              <${Meter} label="Charge" value=${0.85} tone="good" />
            <//>
            <${Stack} rowAt="medium">
              <${Progress} label="Level 2" value=${level} />
              <${Progress} label="Joining table" />
            <//>
            <${Cluster}>
              <${Stat} label="Coins" value=${coins} />
              <${Stat} label="Depth" value="42 m" />
              <${Pips} label="Lives" filled=${lives} total=${DEMO_LIVES} />
            <//>
          <//>

          <${GallerySection} title="Dialog and sheet" note="Native dialog: focus stays inside, Escape closes, focus returns to the button that opened it.">
            <${Cluster}>
              <${Button} id="open-dialog" onClick=${() => (isDialogOpen.value = true)}>Open dialog<//>
              <${Button} id="open-sheet" onClick=${() => (isSheetOpen.value = true)}>Open sheet<//>
              <${Button} id="open-required" onClick=${() => (isRequiredOpen.value = true)}>Dialog that needs an answer<//>
            <//>
            <p class="gallery-note" id="gallery-answer">Last answer: ${lastAnswer}</p>
            <${Dialog} open=${isDialogOpen} title="Sell all fish?" onClose=${(value) => (lastAnswer.value = value || 'dismissed')} actions=${answerButtons}>
              <p>You keep the rare ones. This frees 12 slots in the cooler.</p>
            <//>
            <${Sheet} open=${isSheetOpen} title="Backpack" onClose=${() => (lastAnswer.value = 'sheet closed')}>
              <${TextField} label="Label this bag" value=${playerName} />
              <${Stack}>${rows}<//>
            <//>
            <${Dialog} open=${isRequiredOpen} title="Pick a shaft" dismissable=${false} onClose=${(value) => (lastAnswer.value = value)} actions=${(close) => html`<${Button} onClick=${() => close('left')}>Left<//><${Button} onClick=${() => close('right')}>Right<//>`}>
              <p>Escape and the backdrop do nothing here: the run cannot go on without a choice.</p>
            <//>
          <//>

          <${GallerySection} title="Tabs" note="Arrow keys move between tabs; a disabled tab is skipped.">
            <${Tabs}
              label="Demo tabs"
              tabs=${[
                { id: 'bag', label: 'Bag', content: html`<${Empty} title="The bag is empty" text="Break ore to fill it."><${Button}>Go mining<//><//>` },
                { id: 'gear', label: 'Gear', content: html`<${Cluster}><${Stat} label="Pick" value="Bronze" /><${Stat} label="Lamp" value="Tallow" /><//>` },
                { id: 'relics', label: 'Relics', content: html`<p class="gallery-note">Relics change a rule for the rest of the run.</p>` },
                { id: 'locked', label: 'Locked', disabled: true, content: null },
              ]}
            />
          <//>

          <${GallerySection} title="List, grid and cards" note="Selection with touch, mouse or keyboard (arrows, then Enter or Space).">
            <${Stack} rowAt="medium">
              <${Demo} caption=${computed(() => `List, one choice: ${chosenOre.value}`)}>
                <${List} label="Ore" items=${ORES} selected=${chosenOre} isDisabled=${(ore) => Boolean(ore.locked)} render=${(ore) => html`<span><b>${ore.name}</b><br /><small>${ore.note}</small></span>`} />
              <//>
              <${Demo} caption=${computed(() => `Grid, several: ${chosenSeeds.value.join(', ') || 'none'}`)}>
                <${Grid} label="Seeds" multiple items=${SEEDS} selected=${chosenSeeds} minWidth="84px" />
              <//>
            <//>
            <${Stack} rowAt="medium">
              <${Card} mark="7" title="Pressable card" text="A real button: it has a pressed state and a focus ring" tag="Tag line" onClick=${() => Kit.ui.notify('Card pressed')} />
              <${Card} title="Plain card" text="An article: nothing to press" color="#4de2c5" tag="With its own colour" />
              <${Card} mark="x" title="Disabled card" text="Cannot be pressed" disabled onClick=${() => {}} />
            <//>
            <${Card}
              id="gallery-card-head-foot"
              head=${html`<${Chip} tone="warn">Waiting<//>`}
              title="Trade offer"
              text="Two copper for a coil of rope"
              foot=${html`<${ActionRow}><${Button} variant="quiet">Decline<//><${Button} variant="primary">Accept<//><//>`}
            />
          <//>

          <${GallerySection} title="Toasts and banners" note="Toasts queue three at a time and leave by themselves; banners show one at a time until dismissed.">
            <${Cluster}>
              <${Button} id="gallery-toast" onClick=${() => Kit.ui.notify(`Saved slot ${++toastCount}`)}>Toast<//>
              <${Button} id="gallery-burst" onClick=${() => ['good', 'warn', 'bad', undefined, 'good'].forEach((tone, index) => Kit.ui.notify(`Burst ${index + 1} of 5`, { tone }))}>Burst of five<//>
              <${Button} id="gallery-banner" onClick=${() => Kit.ui.announce({ title: 'Table closed', text: 'The host left the table.', tone: 'warn', action: { label: 'Rejoin', onClick: () => Kit.ui.notify('Rejoining', { tone: 'good' }) } })}>Banner<//>
            <//>
          <//>

          <${GallerySection} title="Popover and tooltip">
            <${Cluster}>
              <${Popover} class="gallery-drop-rates" label="Drop rates"><p>Common 70%, rare 25%, epic 5%. Luck shifts five points toward rare.</p><//>
              <${Tooltip} text="Doubles ore for 10 seconds"><${Button}>Hover or focus me<//><//>
              <${Tooltip} text="Plain text can carry a tip too" focusable><span class="gallery-note">What is luck?</span><//>
            <//>
            <${Demo} caption="A figure and a whole row as the trigger: a press, a tap, or Enter or Space opens what the number is made of">
              <${Cluster}>
                <${Popover} class="gallery-guard-figure" name=${'Guard ' + DEMO_GUARD.total.amount + ', how it is worked out'} trigger=${html`<span class="gallery-figure"><small>Guard</small><b>${DEMO_GUARD.total.amount}</b></span>`}><${Breakdown} title="Guard" ...${DEMO_GUARD} /><//>
              <//>
              <${Rows} id="gallery-skill-rows" label="Skills">
                ${DEMO_SKILLS.map((skill) => html`<li key=${skill.id}><${Popover} fill name=${skill.label + ' ' + skill.shown + ', how it is worked out'} trigger=${html`<span>${skill.label}</span><span class="gallery-figure-value">${skill.shown}</span>`}><${Breakdown} title=${skill.label} terms=${skill.terms} total=${{ label: skill.label, amount: skill.total, signed: true }} /><//></li>`)}
              <//>
            <//>
          <//>

          <${GallerySection} title="Text field, toggle, slider">
            <${Stack} rowAt="medium">
              <${TextField} id="gallery-name" label="Player name" value=${playerName} error=${nameError} hint="Shown to the table" maxLength=${16} />
              <${TextField} label="Search" type="search" placeholder="Search recipes" />
            <//>
            <${Stack} rowAt="medium">
              <${TextField} id="gallery-number" label="Copies" type="number" value=${copies} min=${DEMO_COPIES.least} max=${DEMO_COPIES.most} step=${DEMO_COPIES.step} inputMode="numeric" required hint="One to nine" onChange=${(text) => (copiesChanged.value = text)} />
              <${TextField} id="gallery-number-locked" label="Locked" type="number" value="4" disabled />
            <//>
            <span class="gallery-note">Last finished edit: <b id="gallery-number-changed">${copiesChanged}</b></span>
            <${Cluster}>
              <${Toggle} label="Screen shake" checked=${true} />
              <${Toggle} label="Off" />
              <${Toggle} label="Disabled" disabled />
            <//>
            <${Stack} rowAt="medium">
              <${Slider} id="gallery-volume" label="Music" value=${volume} />
              <${Slider} label="Bet" value=${3} min=${1} max=${10} step=${1} format=${(amount) => `${amount} coins`} />
              <${Slider} label="Disabled" value=${0.3} disabled />
            <//>
            <${RefFieldDemo} />
          <//>

          <${GallerySection} title="Many-line text, select, file" note="A statblock pasted here keeps its line ends; the select is the system's own; a file that cannot be read is said in words.">
            <${Stack} rowAt="medium">
              <${TextArea} id="gallery-statblock" label="Statblock" rows=${7} value=${statblock} hint="One line per row of the block" />
              <${TextArea} id="gallery-note" label="Note to the table" value=${limitedNote} maxLength=${DEMO_NOTE_LIMIT} />
            <//>
            <${Stack} rowAt="medium">
              <${TextArea} label="Empty, with a placeholder" value=${emptyNote} placeholder="Describe the room" rows=${3} />
              <${TextArea} label="With a problem" value="" rows=${3} error="A description is needed before the room can be saved." />
              <${TextArea} label="Disabled" value="Read only for now" rows=${3} disabled />
            <//>
            <${Stack} rowAt="medium">
              <${Select} id="gallery-roll" label="Kind of roll" value=${rollKind} options=${ROLL_KINDS} hint="The secret roll is shown, not pickable" />
              <${Select} label="Nothing chosen yet" value=${noRollKind} options=${ROLL_KINDS} placeholder="Choose a roll" />
              <${Select} label="With a problem" value="attack" options=${ROLL_KINDS} error="This roll is not allowed here." />
              <${Select} label="Disabled" value="check" options=${ROLL_KINDS} disabled />
            <//>
            <${Cluster}><span class="gallery-note" id="gallery-roll-readout">${computed(() => `Chosen: ${rollKind.value}`)}</span><//>
            <${Stack} rowAt="medium">
              <${FileField} id="gallery-file" label="Load a map" accept=".txt,.json,text/plain" maxBytes=${GALLERY_FILE_LIMIT_BYTES} hint="A .txt or .json file, up to 20 KB" onFile=${(file) => (lastFile.value = `Read "${file.name}": ${file.size} bytes, ${file.text.split('\n').length} lines`)} onRefuse=${(refusal) => (lastFile.value = `Refused: ${refusal.reason}`)} />
              <${FileField} label="With a problem" error="The server could not take that map." onFile=${() => {}} />
              <${FileField} label="Disabled" disabled onFile=${() => {}} />
            <//>
            <${Cluster}><span class="gallery-note" id="gallery-file-readout">${lastFile}</span><//>
          <//>

          <${GallerySection} title="Banner and disclosure" note="A banner is drawn where it is put, in the flow of the page; a disclosure is one line that opens and shuts.">
            <${Banner} title="Table closed" text="The host left. Rejoin to carry on." tone="warn" action=${{ label: 'Rejoin', onClick: () => {} }} />
            <${Banner} title="Saved" tone="good" />
            <${Banner} title="That move was refused" text="The Hollow Warden is more than 30 feet away, so it cannot be reached this turn." tone="bad" />
            <${Banner} title="Plain notice with no tone" text="Nothing is wrong." />
            <${DismissibleBanner} />
            <${Banner} id="gallery-spoken-banner" title="Un mot de son choix" text="The dismiss word is the caller's." tone="good" onDismiss=${() => {}} dismissLabel="Fermer" />
            <${Banner} id="gallery-quiet-banner" tone="bad" urgency="polite" icon=${html`<i class="gallery-icon"></i>`} title="Bad to look at, polite to hear" text="A standing line: it takes a native control of the page's own, and no alert is spoken.">
              <button type="button" id="gallery-own-control" class="gallery-own-control">Go there</button>
            <//>
            <${Banner} id="gallery-classed-banner" tone="warn" title="Its buttons wear the page's classes, and make no sound" action=${{ label: 'Act', onClick: () => {} }} onDismiss=${() => {}} actionClass="gallery-act" dismissClass="gallery-dis" sound=${null} />
            <${Disclosure} id="gallery-disclosure" summary=${computed(() => (isDisclosureOpen.value ? 'Rolled 14: hide the working' : 'Rolled 14: show the working'))} open=${isDisclosureOpen}>The d20 showed 11 and the bonus added 3, against a target of 13.<//>
            <${Disclosure} summary="Open to begin with" open>Beneath the line, as long as it is wanted. A long line of summary text wraps within the width it is given, on a phone as on a desk.<//>
            <${Disclosure} summary="Disabled" disabled>Never seen.<//>
            <${Disclosure} id="gallery-plain-disclosure" variant="plain" summary="A folded line, plain">Only the arrow and the words, until it is opened.<//>
          <//>

          <${GallerySection} title="Two-way scroll pane" note="axis both: a map larger than its box pans by finger, wheel and arrow keys, fading each edge that has more beyond it.">
            <${Demo} caption="Drag, wheel or arrow keys">
              <${ScrollPane} id="gallery-map-pane" class="gallery-pane" axis="both" label="Demo map">
                <div class="gallery-map" style=${`width: ${DEMO_MAP_PX.width}px; height: ${DEMO_MAP_PX.height}px`}><b>Top left</b><b>Bottom right</b></div>
              <//>
            <//>
          <//>

          <${GallerySection} title="Confirm panel and amount stepper" note="What an act will do and cost before it happens. The stepper reads rows it is handed and passes over those that cannot be chosen; the reason is said in words.">
            <${Demo} caption=${computed(() => `Can be confirmed, the stepper mid-range. Last answer: ${planAnswer.value}`)}>
              <${ConfirmPanel} id="gallery-plan" plan=${galleryPlan} onConfirm=${() => (planAnswer.value = `confirmed at ${planAmount.value}`)} onCancel=${() => (planAnswer.value = 'cancelled')}>
                <${AmountStepper} label="Points" rows=${DEMO_POINT_ROWS} amount=${planAmount} onAmount=${(next) => (planAmount.value = next)} />
              <//>
            <//>
            <${Demo} caption="Blocked, with a stepper of one choosable row">
              <${ConfirmPanel} plan=${DEMO_BLOCKED_PLAN} onConfirm=${() => (planAnswer.value = 'confirmed a blocked plan')} onCancel=${() => (planAnswer.value = 'cancelled')}>
                <${AmountStepper} label="Level" rows=${DEMO_LEVEL_ROWS} amount=${DEMO_LEVEL_ROWS[0].amount} onAmount=${() => {}} />
              <//>
            <//>
            <${Demo} caption=${'A stepper kept to its lowest ' + DEMO_ROW_LIMITS.mostRows + ' rows of ' + DEMO_POINT_ROWS.length + ': the rest are counted, not drawn'}>
              <${AmountStepper} label="Points" rows=${DEMO_POINT_ROWS} amount=${DEMO_POINT_START} limits=${DEMO_ROW_LIMITS} onAmount=${() => {}} />
            <//>
            <${Demo} caption=${'Number, 1 to 20: the outer buttons, PageUp and PageDown leap ' + DEMO_LEAP_BY + '; its label is for screen readers, this caption names it'}>
              <${AmountStepper} id="gallery-stepper-leap" label="Number" hideLabel rows=${DEMO_LEAP_ROWS} amount=${leapAmount} leap=${DEMO_LEAP_BY} onAmount=${(next) => (leapAmount.value = next)} />
            <//>
          <//>

          <${GallerySection} title="Grid view" note="One drawing for any tiling: kinds told apart by a pattern as well as a colour, a tinted reach, a walk whose part past the budget is dashed, an area's cells tinted by how much each is covered, its outline, markers on cells and at points, a heavier line every five cells on squares, a tint and a piece in a player's own colour, and the keyboard cursor. Point at a cell with a mouse to ring it.">
            <${Demo} caption="Squares: two players, each reach and piece in the player's own colour; a walk past its budget; the cursor on a cell">
              <${GridView}
                label="A small yard"
                tiling=${Kit.tiling.of('square')}
                columns=${DEMO_YARD[0].length}
                rows=${DEMO_YARD.length}
                kindOf=${(cell) => DEMO_YARD_GROUND[DEMO_YARD[cell.y][cell.x]]}
                kinds=${DEMO_YARD_KINDS}
                gridMajorEvery=${DEMO_MAJOR_EVERY}
                tints=${[
                  { id: 'wren', cells: DEMO_WREN_REACH, fill: DEMO_PLAYER_COLOURS.wren, label: "Within Wren's reach" },
                  { id: 'bram', cells: DEMO_BRAM_REACH, fill: DEMO_PLAYER_COLOURS.bram, label: "Within Bram's reach" },
                ]}
                path=${{ cells: DEMO_WALK, labels: DEMO_WALK_LABELS }}
                markers=${[
                  { id: 'wren', x: 0, y: 4, label: 'Wren', fill: DEMO_PLAYER_COLOURS.wren },
                  { id: 'bram', x: DEMO_BRAM.x, y: DEMO_BRAM.y, label: 'Bram', fill: DEMO_PLAYER_COLOURS.bram },
                ]}
                cursor=${yardCursor}
                onCursorMoved=${(cell) => (yardCursor.value = cell)}
              />
            <//>
            <${Demo} caption="Hexagons: an area laid from a point, its cells tinted by share; the cursor marks a point">
              <${GridView}
                label="A small field of hexagons"
                tiling=${Kit.tiling.of('hex-pointy')}
                columns=${DEMO_HEX_SIZE.columns}
                rows=${DEMO_HEX_SIZE.rows}
                chooses="point"
                keysHint="Arrow keys move the cursor. Enter or Space starts the area at the cursor."
                tints=${[{ id: 'area', cells: DEMO_AREA_CELLS, tone: 'area', label: 'Cells the area counts' }]}
                outlines=${[{ id: 'edge', points: DEMO_AREA_EDGE, tone: 'area' }]}
                markers=${[{ id: 'origin', x: DEMO_AREA_ORIGIN.x, y: DEMO_AREA_ORIGIN.y, label: 'Where the area starts', tone: 'warn', at: 'point' }]}
                cursor=${hexCursor}
                onCursorMoved=${(cell) => (hexCursor.value = cell)}
              />
            <//>
          <//>

          <${GallerySection} title="Tile palette" note="Rows a person chooses one of, in groups: one Tab stop, then arrows, Home and End, passing over a row that cannot be chosen; that row says why. Standing beside a board, or lying in one sideways line along the bottom of a phone.">
            <${Demo} caption=${computed(() => 'Standing. Chosen: ' + standingChoice.value)}>
              <${TilePalette} label="Ground and tools" groups=${DEMO_PALETTE_GROUPS} value=${standingChoice} />
            <//>
            <${Demo} caption=${computed(() => 'Lying. Chosen: ' + lyingChoice.value)}>
              <${TilePalette} label="Ground and tools, lying" groups=${DEMO_PALETTE_GROUPS} value=${lyingChoice} lying />
            <//>
          <//>

          <${GallerySection} title="Layout and empty state" note="A stack becomes a row when its own container is wide enough (a container query); a cluster wraps.">
            <${Stack} rowAt="narrow"><${Stat} label="rowAt narrow" value="360px" /><${Stat} label="rowAt narrow" value="360px" /><//>
            <${Stack} rowAt="wide"><${Stat} label="rowAt wide" value="720px" /><${Stat} label="rowAt wide" value="720px" /><//>
            <${Empty} title="No fish yet" text="Cast from the pier to catch your first."><${Button} variant="primary">Go fishing<//><//>
          <//>

          <${GallerySection} title="Icon" note="A line drawing from a path or from the caller's own table, on a 24-unit square, hidden from screen readers beside a word.">
            <${Demo} caption="By path, by name from a caller's table, and inside a chip">
              <${Cluster}>
                <${Icon} id="gallery-icon-path" path=${DEMO_ICONS.search} />
                <${Icon} id="gallery-icon-name" name="check" icons=${DEMO_ICONS} />
                <${Icon} name="plus" icons=${DEMO_ICONS} />
                <${Chip} tone="good"><${Icon} name="check" icons=${DEMO_ICONS} /> Ready<//>
              <//>
            <//>
          <//>

          <${GallerySection} title="Key cap" note="The key that does the same as a control, in the control or alone.">
            <${Cluster}>
              <${Keycap} keys="Enter" />
              <${Keycap} keys="Esc" />
              <${Keycap} keys="Shift" />
              <${Keycap} keys="7" />
            <//>
          <//>

          <${GallerySection} title="Chip" note="A cost or a state as a small pill; its tone is optional.">
            <${Cluster}>
              <${Chip}>Neutral<//>
              <${Chip} tone="good">Ready<//>
              <${Chip} tone="warn">Tight<//>
              <${Chip} tone="bad">Blocked<//>
            <//>
          <//>

          <${GallerySection} title="Choice row" note="One row of exclusive choices: one Tab stop, arrow keys move and pass over a disabled choice, and a hint shows on hover.">
            <${ChoiceRow} id="gallery-choice" label="Sort order" options=${sortOptions} onChoose=${(id) => (sortChoice.value = id)} />
            <span class="gallery-note" id="gallery-choice-readout">${computed(() => `Chosen: ${sortChoice.value}`)}</span>
          <//>

          <${GallerySection} title="Action row" note="A row of actions at the foot of a surface: at most one primary button.">
            <${ActionRow} id="gallery-action-row">
              <${Button} variant="quiet">Cancel<//>
              <${Button} variant="primary">Save<//>
            <//>
            <${ActionRow} id="gallery-action-row-quiet">
              <${Button}>Back<//>
              <${Button} variant="danger">Delete<//>
            <//>
          <//>

          <${GallerySection} title="Section, heading and note" note="A group with an optional heading, a heading at any level, and one quiet note with a tone.">
            <${Section} id="gallery-section" heading="Loadout">
              <${Heading} level=${2}>A level-two heading<//>
              <${Note}>One quiet line under a control.<//>
              <${Note} tone="good">A good-tone note.<//>
              <${Note} tone="warn">A warning-tone note.<//>
              <${Note} tone="bad">A bad-tone note.<//>
            <//>
            <${Section} id="gallery-plain-section">
              <${Heading} level=${4}>A level-four heading<//>
              <${Note}>A group with no heading of its own; the heading above is one placed inside it.<//>
            <//>
          <//>

          <${GallerySection} title="Inline form" note="Fields and one button on a line. Enter in a field submits; the button waits until the form can be sent.">
            <${InlineForm} id="gallery-inline-form" submitLabel="Add" submitKeys="Enter" canSubmit=${computed(() => itemName.value.trim() !== '')} onSubmit=${addItem}>
              <${TextField} id="gallery-inline-name" label="Item" hideLabel placeholder="Item name" value=${itemName} />
              <${TextField} id="gallery-inline-count" class="gallery-count" label="Count" hideLabel type="number" min=${1} inputMode="numeric" value=${itemCount} />
            <//>
            <span class="gallery-note" id="gallery-inline-readout">${computed(() => (itemsAdded.value.length ? 'Added ' + itemsAdded.value.length + ': ' + itemsAdded.value.join(', ') : 'Nothing added yet'))}</span>
          <//>

          <${GallerySection} title="Rows and the one-line empty state" note="A row is a name, a value, at most one quiet note and its controls. A list with nothing in it says so in one quiet line.">
            <${Rows} id="gallery-rows" label="Demo rows">
              <${Row} label="Torch" value="3" note="Burns for one hour"><${Button} variant="quiet">Use<//><//>
              <${Row} label="Rope" value="50 ft"><${Chip}>Coiled<//><//>
              <${Row} label="Lantern" value="1"><${Chip} tone="good">Lit<//><${Button} variant="quiet">Put out<//><//>
              <${Row} id="gallery-row-long" label="Waxed canvas tarp" note="Keeps a camp dry through one night of rain, and folds to the size of a loaf."><${Button}>Pack<//><//>
            <//>
            <${Demo} caption="An empty list">
              <${Empty} id="gallery-empty-line" variant="line" title="Nothing in this bag yet." />
            <//>
          <//>

          <${GallerySection} title="Step rail and reading list" note="A job done in steps: the rail says what was chosen at each and opens any step that can be opened; a step that waits says why. A long list reads the row in focus beside it, with a search past twelve rows and a count when there is a most. Narrow, the rail lies along the top as one line.">
            <${GardenStepsDemo} />
          <//>

          ${Kit.creator && Kit.creator.LookEditor
            ? html`<${GallerySection} title="Look editor inside another screen" note="The character creator's stage and tabs as one part of a page: here a profile opens it in a window. It draws on a canvas of its own, and hands the page a recipe and a share code after every edit.">
                <${LookEditorDemo} />
              <//>`
            : null}

          <${GallerySection} title="Measured box" note="useMeasured reads a box's size and follows it as it changes, for drawing that has to fit its box.">
            <${MeasuredDemo} />
          <//>

          <${GallerySection} title="Over a board" note="A surface stood beside a thing, clear of the board's control and of other words: speech with a tail, and a short menu on a thing (press or right-click the crate). A press on a bubble takes it off. Words with no room clear of the pieces stand as a small pulsing ellipsis (try Crowd): a press says them whole in the line under the board, and lets that speaker speak first.">
            <${OverBoardDemo} />
          <//>

          <${GallerySection} title="Banner, four ways" note="A refusal, a line that stands while something waits, a quiet line, and one cut to a line for a small screen: tap its words to read them whole.">
            <${BannerKindsDemo} />
          <//>

          <${GallerySection} title="Windows" note="A window floats over the play and moves by its bar, or by the arrows on its grip. Escape or its cross closes it, and the focus goes back to what opened it.">
            <${WindowsDemo} />
          <//>

          <${GallerySection} title="Bottom sheet" note="A phone's panel that stays open beside the board. A tab opens it; its handle or Escape hides it down to its tabs; what was typed in a tab is kept.">
            <${BottomSheetDemo} />
          <//>
        </div>
      <//>
    </div>`;
    return { view, level, lives, isAnimated };
  };

  css(`
    .gallery { align-self: stretch; flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; pointer-events: auto; color: var(--ink); font-family: var(--body); }
    .gallery-inner { display: flex; flex-direction: column; gap: 14px; max-width: 880px; margin: 0 auto; padding-block: 4px 24px; }
    .gallery-head h2 { margin: 0; font: 700 26px var(--display); }
    .gallery-head p, .gallery-note { margin: 0; color: var(--dim); font-size: 13px; }
    .gallery-head { display: flex; flex-direction: column; gap: 8px; }
    .gallery-skins .ui-button { text-transform: capitalize; font-size: 13px; }
    .gallery-icon { width: 14px; height: 14px; border-radius: 50%; background: var(--accent); }
    .gallery-own-control { min-width: var(--ui-hit); min-height: var(--ui-hit); padding: 0 14px; color: var(--ink); background: transparent; border: 1px solid var(--line); border-radius: var(--radius); font: 700 14px var(--display); }
    .gallery-section { display: flex; flex-direction: column; gap: 10px; padding: var(--ui-pad); border-radius: var(--radius-lg); background: var(--panel); border: var(--border) solid var(--line); box-shadow: var(--shadow); }
    .gallery-section > h3 { margin: 0; font: 700 18px var(--display); }
    .gallery-demo { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .gallery-pane { max-height: 220px; }
    .gallery-map {
      position: relative; border-radius: var(--radius); border: var(--border) solid var(--line);
      background: repeating-linear-gradient(0deg, var(--line) 0 1px, transparent 1px 48px), repeating-linear-gradient(90deg, var(--line) 0 1px, transparent 1px 48px), var(--accent-soft);
    }
    .gallery-map b { position: absolute; padding: 4px 8px; font: 600 12px var(--body); color: var(--dim); }
    .gallery-map b:last-child { right: 0; bottom: 0; }
    .gallery-pages { display: flex; gap: var(--ui-gap); padding-inline: 12%; }
    .gallery-page { flex: 0 0 76%; }
    .gallery-count { flex: 0 0 calc(var(--ui-hit) * 2); }
    .gallery-measure-box { height: 48px; border-radius: var(--radius); background: var(--accent-soft); }
    .gallery-board {
      position: relative; height: 280px; container-type: inline-size; overflow: hidden; border-radius: var(--radius);
      background: radial-gradient(circle at 30% 70%, color-mix(in srgb, var(--ui-good) 14%, transparent), transparent 60%), var(--accent-soft);
    }
    .gallery-piece {
      position: absolute; width: 44px; height: 44px; border-radius: 50%; color: var(--ink); background: var(--panel);
      box-shadow: inset 0 0 0 2px var(--accent), var(--shadow); font: 700 16px var(--display);
    }
    .gallery-board-control { position: absolute; display: flex; }
    .gallery-narrow { max-width: 320px; }
    .gallery-garden { display: grid; grid-template-columns: minmax(150px, 13rem) minmax(0, 1fr); gap: var(--ui-gap); height: 460px; min-width: 0; }
    .gallery-garden[data-lying] { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); height: 560px; }
    .gallery-garden[data-lying] .gallery-garden-rail { position: relative; z-index: 1; }
    .gallery-garden-step { display: flex; flex-direction: column; gap: var(--ui-gap); min-width: 0; min-height: 0; }
    .gallery-garden-work { flex: 1 1 0; display: flex; flex-direction: column; min-height: 0; }
    .gallery-garden-work > .ui-reading-flow { flex: 1 1 0; }
    .gallery-desk.gallery-profile { height: 600px; }
    .gallery-window-look { position: absolute; left: 8px; top: 8px; right: 8px; --ui-window-width: 52rem; max-width: calc(100% - 16px); max-height: calc(100% - 16px); }
    .gallery-look-box { height: 500px; max-height: 70vh; }
    .gallery-desk, .gallery-phone {
      position: relative; overflow: hidden; border-radius: var(--radius);
      background: radial-gradient(circle at 30% 70%, color-mix(in srgb, var(--ui-good) 14%, transparent), transparent 60%), var(--accent-soft);
    }
    .gallery-desk { height: 400px; }
    .gallery-desk-piece { left: 8px; bottom: 8px; }
    .gallery-window-journal { position: absolute; left: 8px; top: 8px; --ui-window-width: 18rem; max-width: calc(100% - 16px); max-height: calc(100% - 16px); }
    .gallery-window-lantern { position: absolute; right: 8px; top: 56px; --ui-window-width: 15rem; max-width: calc(100% - 16px); }
    .gallery-figure { display: inline-flex; flex-direction: column; align-items: center; line-height: 1.1; }
    .gallery-figure small { color: var(--dim); font-size: var(--ui-note-size); }
    .gallery-figure b { font: 700 22px var(--display); font-variant-numeric: tabular-nums; }
    .gallery-figure-value { font-variant-numeric: tabular-nums; }
    .gallery-window-layer-1 { z-index: 1; }
    .gallery-window-layer-2 { z-index: 2; }
    .gallery-phone { height: 440px; width: 100%; max-width: 390px; }
    .gallery-phone-piece { left: calc(50% - 22px); top: 72px; }
    .gallery-sheet { position: absolute; left: 0; right: 0; bottom: 0; --ui-sheet-most: 60%; }
  `);

  Kit.register({
    id: 'gallery',
    kind: 'workbench',
    name: 'Components',
    tagline: 'Every clikit component in every state',
    hook: 'Switch skins; judge every state',
    color: '#9aa6cf',
    order: 999,
    theme: { skin: 'glass' },
    create(ctx) {
      ctx.scene.background = ctx.make.color(BACKDROP_COLOR);
      const gallery = createGallery(ctx);
      ctx.ui.mount(gallery.view);
      return {
        update(dt, time) {
          if (!gallery.isAnimated.value) return;
          // A slow swing, so the meters, the progress bar and the pips all visibly track one changing value.
          const swing = 0.5 + 0.5 * Math.sin(time * SWING_RATE);
          gallery.level.value = swing;
          gallery.lives.value = Math.round(swing * DEMO_LIVES);
        },
      };
    },
  });
})();
