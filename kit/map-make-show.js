/**
 * Kit map make show: the screen where a person makes a map and then plays on it.
 *
 * Owns:  the `mapmaker` screen (open the page with `?play=mapmaker`). In Make, a palette of the kinds of ground
 *        (read from the maker's TILES) and the things to place (a room, a wall on a cell's side, a door, a light, a
 *        name for a room, an eraser), painting by a tap or a drag on the board, undo and redo, and the map as text
 *        to copy out and paste back in. In Play, a switch of who is looking (the maker, who sees everything, and
 *        two made-up viewers with unlike senses), each handed only what they see and remember by the lights and
 *        through the doors; doors pressed on the board offer what may be done to them, with why not; lights put
 *        out, lit and moved. It starts on a small made-up map, and one line of words says what the last action
 *        did. It plays the part of a product's page: it answers what the board reports by handing in new data.
 *        In Play each one looking is sent a view of the scene (Kit.viewerView.of over maker.sceneOf of the map, its
 *        light map and the viewers' pieces, with a memory kept here for each viewer), and everything the screen shows
 *        or allows that one comes from that view alone: the board (maker.boardOf of maker.mapOfView), the door panel
 *        and the acts it offers, the lights listed, and which pieces may be dragged. The maker is the one who sees
 *        all, and only the maker's view is made from the made map itself; the made map is read for a viewer only to
 *        carry out what they try (a door, a step), and only the result is said. How many bytes the one looking was
 *        sent is shown under the board.
 *        Light is one sum for sight and for drawing: a viewer is sent the real brightness of each cell it sees now,
 *        and nothing about light on a cell it does not see now; a lamp's own row only while the viewer sees the
 *        lamp's cell. So the glow of a lamp the viewer cannot see, on ground the viewer does see, is told: that is
 *        sight, not a leak (a lamp round a corner lights the corridor, and the viewer sees that). A lamp that lights
 *        no cell the viewer sees can be added, moved or switched without one byte of that viewer's view changing.
 *        Owner names never mix kinds: a seat is 'seat:' and the viewer's id, a key is 'key:' and the key's text. A
 *        door is owned by its key, so its holder is sent a locked door as locked; anyone else is sent it as shut, and
 *        finds out it is locked by trying it. A door only remembered offers no act: what was last seen is said.
 *        Viewers start where the made-up map puts them, or, where that is not ground a piece can stand on (a pasted
 *        map), on the first such ground free for them; a map with none is refused for Play in words.
 *        Make also holds the grid's shape (squares, or hexagons with a point or a flat side up: the walls and doors a map
 *        has on cell sides are taken away when the shape changes, since a side means another boundary on another grid,
 *        and one Undo brings them back) and a background picture: placed from an address or a small sample, then
 *        aligned to the grid by three pairs of taps (a point of the picture, then the cell it belongs on), which
 *        Kit.mapMake.calibrateGrid turns into the picture's place and size. The maker sees the picture in Play; a
 *        viewer is sent none (the kit's view has no row for pictures, so they are not sent).
 * Does not own: the map and its edits (kit/map-make.js), doors (kit/doors.js), light and sight (kit/light.js), what a
 *        viewer is sent (kit/viewer-view.js), the
 *        board (kit/ui/board.js) or the palette (kit/ui/tile-palette.js). Play changes nothing that was made:
 *        going back to Make shows the map as it was left.
 *
 * @layer screens
 * @needs core space sight tiling map-make viewer-view ui/core ui/board ui/tile-palette ui/button ui/field ui/disclosure ui/scroll
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, signal, computed, css, ScrollPane, Button, TextArea, TextField, Disclosure, Board, TilePalette } = Kit.ui;

  /**
   * The map maker this screen works with: its tiles, wall kinds, doors and light are read from it and nowhere else.
   * A game puts its own configured maker here (Kit.mapMake.configured({ tiles, wallKinds, doors, light })), and the
   * palette, the edits, the doors and the light all follow it.
   */
  const maker = Kit.mapMake;

  const BACKDROP_COLOR = 0x0b0d12;
  /** Below this window width, CSS pixels, the screen is laid out for a phone: the board on top, the palette lying under it. */
  const PHONE_WIDTH = 760;

  // ---- the made-up map it starts on ----------------------------------------------------------------------------

  /**
   * The map as it starts, one text row a map row: a hall on the west, a corridor, and a store room on the east.
   * "#" wall, "." floor, "~" rough ground, "w" water, "o" a pit.
   */
  const START_ROWS = [
    '#################',
    '#......###......#',
    '#......###......#',
    '#...............#',
    '#......###...w..#',
    '#o.....###~~....#',
    '#################',
  ];
  /** The tile id each character of START_ROWS stands for. */
  const TILE_OF_CHARACTER = { '#': 'wall', '.': 'floor', '~': 'rough', w: 'water', o: 'pit' };
  /** The key that opens the store room door. Any text works: it only has to match what a viewer holds. */
  const STORE_KEY = 'brass key';
  /** The doors: an open one between the hall and the corridor, and a locked one into the store room. */
  const START_DOORS = [
    { id: 'hall-door', x: 6, y: 3, side: 'east', state: 'open', label: 'the hall door' },
    { id: 'store-door', x: 9, y: 3, side: 'east', state: 'locked', key: STORE_KEY, label: 'the store room door' },
  ];
  /** The lights, reaches in cells: the hall lamp lights the hall and, dimly, the corridor up to the store room door. */
  const START_LIGHTS = [
    { id: 'hall-lamp', x: 4, y: 2, bright: 3, dim: 3, colour: '#ffb060' },
    { id: 'store-lantern', x: 13, y: 2, bright: 2, dim: 3, colour: '#ffd27a' },
  ];
  /** The rooms named at the start, each by a cell inside it. */
  const START_NAMES = [
    { cell: { x: 2, y: 2 }, label: 'the hall' },
    { cell: { x: 8, y: 3 }, label: 'the corridor' },
    { cell: { x: 12, y: 2 }, label: 'the store room' },
  ];

  // ---- who looks in Play ---------------------------------------------------------------------------------------

  /**
   * The senses of the made-up viewers, as rows Kit.light reads. Eyes need at least dim light; the second sense
   * sees in the dark, but only a short way.
   */
  const SENSES = {
    eyes: { id: 'eyes', label: 'Eyes', needs: 'dim', range: null },
    darkSight: { id: 'dark-sight', label: 'Sees a short way in the dark', needs: 'dark', range: 3 },
  };
  /**
   * The viewers standing on the map, and the maker, who sees everything. A viewer's keys are what Kit.doors
   * compares with a door's key.
   */
  const VIEWERS = [
    { id: 'scout', name: 'Scout', glyph: 'S', colour: '#7cc4f5', at: { x: 2, y: 3 }, senses: [SENSES.eyes], keys: [STORE_KEY], about: 'Needs light to see. Holds the brass key.' },
    { id: 'guard', name: 'Guard', glyph: 'G', colour: '#f1a65b', at: { x: 11, y: 3 }, senses: [SENSES.eyes, SENSES.darkSight], keys: [], about: 'Sees 3 cells in the dark. Holds no key.' },
  ];
  const MAKER = { id: 'maker', name: 'The maker', glyph: 'M', colour: '#c9b8ff', about: 'Sees everything, holds every key.' };
  /** The start of a seat's owner name: a viewer owns their own piece by 'seat:' and their id. */
  const SEAT_OWNER = 'seat:';
  /** The start of a key's owner name: whoever holds a key owns, by 'key:' and its text, the doors it opens. */
  const KEY_OWNER = 'key:';

  // ---- what the palette offers ---------------------------------------------------------------------------------

  /** What each kind of ground looks like in the palette and, where the board has no look of its own, on the board. */
  const GROUND_LOOKS = {
    floor: { fill: '--board-floor', glyph: '·' },
    wall: { fill: '--board-wall', glyph: '▦' },
    rough: { fill: '--board-rough', glyph: '⁂' },
    water: { fill: '--board-water', glyph: '≈' },
    pit: { fill: '#1b1411', glyph: '○' },
  };
  /** A kind of ground the screen has no look for (a product's own row): its swatch's fill, and its glyph is its first letter. */
  const UNKNOWN_GROUND_FILL = '#5a5a5a';
  /** The board draws water already; a pit it would draw as plain ground, so the screen hands a look for it. */
  const TERRAIN_LOOKS = { pit: { fill: GROUND_LOOKS.pit.fill, detail: 'none' } };
  /** The prefix of a ground row's palette id: the rest is the tile id. */
  const GROUND_PREFIX = 'ground-';

  /**
   * The things to place, by palette id: what each row says, how the board is handed taps for it (a brush that
   * reports every cell dragged over, or a plain tap), and what it does.
   */
  const THING_ROWS = [
    { id: 'room', label: 'Room', glyph: '⬚', fill: '--board-floor', hint: 'Drag corner to corner, or tap two corners', usesBrush: true },
    { id: 'wall', label: 'Wall on a side', glyph: '▕', fill: '--board-edge', hint: 'Tap a cell; tap again to take it away', usesBrush: false },
    { id: 'door', label: 'Door', glyph: '⌸', fill: '--board-door-leaf', hint: 'Tap a cell; tap again to take it away', usesBrush: false },
    { id: 'light', label: 'Light', glyph: '✦', fill: '#ffb060', hint: 'Tap to place or take away; drag one to move it', usesBrush: false },
    { id: 'name', label: 'Name a room', glyph: '❝', fill: '#5d6f8a', hint: 'Tap the floor of a room', usesBrush: false },
    { id: 'eraser', label: 'Eraser', glyph: '⌫', fill: '#6b3b3b', hint: 'Takes away lights, doors, walls and names', usesBrush: false },
  ];
  /** The sides a wall or a door can stand on, as Kit.doors.SIDES names them, with an arrow each. */
  const SIDE_ROWS = [
    { id: 'north', label: 'North', glyph: '↑' },
    { id: 'east', label: 'East', glyph: '→' },
    { id: 'south', label: 'South', glyph: '↓' },
    { id: 'west', label: 'West', glyph: '←' },
  ];
  /** The arrow of each side a cell can have, on squares and on hexagons. */
  const SIDE_GLYPHS = { north: '↑', northeast: '↗', east: '→', southeast: '↘', south: '↓', southwest: '↙', west: '←', northwest: '↖' };
  /** The grids a map can lie on, by Kit.tiling id: the choice Make offers. */
  const GRID_ROWS = [
    { id: 'square', label: 'Squares', glyph: '▦', hint: 'Cells in rows and columns' },
    { id: 'hex-pointy', label: 'Hexagons, point up', glyph: '⬢', hint: 'A point at the top of each cell' },
    { id: 'hex-flat', label: 'Hexagons, flat side up', glyph: '⬣', hint: 'A flat side at the top of each cell' },
  ];
  /** The grid a map lies on: squares unless it names another. */
  const tilingIdOf = (map) => map.tiling || 'square';
  /** The sides a wall or a door can stand on, as rows of the palette, on the grid a map lies on. */
  const sideRowsOf = (map) => {
    const tilingId = tilingIdOf(map);
    if (tilingId === 'square') return SIDE_ROWS;
    return Kit.edges.sidesFor(tilingId).map((side) => ({ id: side, label: capitalisedSide(side), glyph: SIDE_GLYPHS[side] }));
  };
  const capitalisedSide = (side) => side.charAt(0).toUpperCase() + side.slice(1);
  /** The side names of a map's grid, in words: "north, east, south or west". */
  const sideWords = (map) => {
    const names = sideRowsOf(map).map((row) => row.id);
    return names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1];
  };
  /** The extra place a door can take: filling its cell. */
  const DOOR_FILLS_CELL = { id: 'cell', label: 'Fills the cell', glyph: '■' };
  /** How a kind of ground is laid cell by cell under the brush. */
  const BRUSH_ROW = { id: 'brush', label: 'Brush', glyph: '✎', hint: 'Tap or drag' };
  /** The start of a fill row's id; the rest is a row of Kit.mapMake.FILL_REACHES, such as "room". */
  const FILL_PREFIX = 'fill-';
  /** Each reach of the paint bucket as a person reads it; a reach not named here is shown by its own label. */
  const FILL_LOOKS = {
    room: { label: 'Fill a room', glyph: '◧', hint: 'Stops at walls and doors' },
    tile: { label: 'Fill all joined', glyph: '▩', hint: 'Runs under walls and through doors' },
  };

  /**
   * The rows of the "Lay it by" palette: the brush, then one fill row for each reach of the paint bucket.
   * @param {Object<string, {label: string}>} reaches   Kit.mapMake.FILL_REACHES
   * @returns {Array<{id: string, label: string, glyph: string, hint: string}>}
   */
  const layRows = (reaches) => [
    BRUSH_ROW,
    ...Object.keys(reaches).map((reach) => {
      const look = FILL_LOOKS[reach] || { label: 'Fill: ' + reaches[reach].label, glyph: '◧', hint: reaches[reach].label };
      return { id: FILL_PREFIX + reach, ...look };
    }),
  ];

  /** The reach of a fill row, such as "room", or null for the brush. @returns {string|null} */
  const fillReachOf = (layBy) => (layBy.startsWith(FILL_PREFIX) ? layBy.slice(FILL_PREFIX.length) : null);

  /** A light placed by a tap, in cells: lit brightly 2 cells out and dimly 3 more, about one room of the start map. */
  const NEW_LIGHT = { bright: 2, dim: 3, colour: '#ffb060' };
  /** The smallest room the room tool lays, cells a side: one cell of floor inside walls. */
  const SMALLEST_ROOM_SIDE = 3;
  /** The name the name tool gives until the person types another. */
  const FIRST_ROOM_NAME = 'the cellar';
  /** The board's looks for a light that is out: drawn faint. */
  const PIECE_STATES = { unlit: { label: 'out', vars: { '--piece-opacity': '0.5' } } };
  /** The colour of a light's piece on the board. */
  const LIGHT_PIECE_COLOUR = '#ffc145';
  /** The prefix of a light's piece id on the board, so a light and a viewer never share an id. */
  const LIGHT_PIECE_PREFIX = 'light:';

  css(`
    .mapmaker-show { align-self: stretch; flex: 1 1 0; min-height: 0; min-width: 0; box-sizing: border-box; display: grid; gap: 10px; padding: 0 12px 12px; pointer-events: auto;
      grid-template-columns: minmax(380px, 440px) minmax(0, 1fr); grid-template-rows: auto auto minmax(0, 1fr); grid-template-areas: "bar stage" "said stage" "controls stage";
      color: var(--ink); font-family: var(--body); }
    .mapmaker-bar { grid-area: bar; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
    .mapmaker-group { display: flex; flex-wrap: wrap; gap: 6px; }
    .mapmaker-said { grid-area: said; margin: 0; min-height: 2.6em; padding: 6px 10px; border-left: 3px solid var(--accent); background: var(--panel); border-radius: var(--radius); font-size: 13px; line-height: 1.35; overflow-wrap: anywhere; }
    .mapmaker-stage-column { grid-area: stage; display: flex; flex-direction: column; gap: 6px; min-height: 0; min-width: 0; }
    .mapmaker-stage { position: relative; flex: 1 1 0; min-height: 0; min-width: 0; border-radius: var(--radius-lg); overflow: hidden; border: var(--border) solid var(--line); }
    .mapmaker-controls { grid-area: controls; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
    .mapmaker-inner { display: flex; flex-direction: column; gap: 12px; padding: 2px 2px 8px; min-width: 0; }
    .mapmaker-heading { margin: 0; font: 700 11px var(--body); letter-spacing: var(--label-spacing); text-transform: var(--label-case); color: var(--dim); }
    .mapmaker-note { margin: 0; font-size: 12.5px; line-height: 1.4; color: var(--dim); }
    .mapmaker-facts { margin: 0; font-size: 13px; line-height: 1.4; }
    .mapmaker-panel { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: var(--radius-lg); background: var(--panel); border: var(--border) solid var(--line); }
    .mapmaker-panel h3 { margin: 0; font: 700 15px var(--display); }
    .mapmaker-choice { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    /* A refused act says why inside its own button, so the reason is read with it. */
    .mapmaker-door .ui-button small { color: var(--hot); }
    .mapmaker-light { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
    .mapmaker-text textarea { font: 12px/1.35 ui-monospace, Menlo, Consolas, monospace; }
    .mapmaker-show[data-phone] { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto minmax(240px, 1fr) auto; grid-template-areas: "bar" "said" "stage" "controls"; gap: 8px; padding: 0 8px 8px; }
    .mapmaker-show[data-phone] .mapmaker-scroll { max-height: 44vh; }
    /* On a desk the palette's two groups stand side by side, so the whole of Make fits beside the board. */
    .mapmaker-show:not([data-phone]) .mapmaker-palette { flex-direction: row; align-items: flex-start; }
    .mapmaker-show:not([data-phone]) .mapmaker-palette > .ui-palette-group { flex: 1 1 0; }
    .mapmaker-show[data-phone] .mapmaker-said { min-height: 0; }
    /* On a phone the palette's groups lie one above the other, each a sideways line: the heading and first rows of
       every group show without a scroll, and the faded right edge says more rows lie beyond. */
    .mapmaker-show[data-phone] .mapmaker-palette .ui-palette-line { flex-direction: column; gap: 6px; }
  `);

  // ---- plain sums over a map ---------------------------------------------------------------------------------

  /** A cell as a person says it. */
  const cellWords = (cell) => 'column ' + (cell.x + 1) + ', row ' + (cell.y + 1);
  /** The first letter of a sentence made large. */
  const capitalised = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  /** How many cells of a mask are marked. */
  const countMarked = (mask) => mask.reduce((total, isMarked) => total + (isMarked ? 1 : 0), 0);
  /** The index of a cell in a map's lists of cells. */
  const indexOf = (map, cell) => cell.y * map.w + cell.x;
  /** The words for one or many: "1 cell", "3 cells". */
  const countWords = (amount, noun) => amount + ' ' + noun + (amount === 1 ? '' : 's');

  /**
   * A map from text rows, one character a cell.
   * @param {string[]} rows
   * @param {Object<string, string>} tileOf   the tile id of each character
   * @returns {Object} a MapData
   * @complexity O(cells)
   */
  const mapFromRows = (rows, tileOf) => {
    const blank = maker.blank(rows[0].length, rows.length);
    const cells = rows.flatMap((row, y) => [...row].map((character, x) => ({ x, y, tileId: tileOf[character] })));
    const tileIds = [...new Set(cells.map((cell) => cell.tileId))];
    return tileIds.reduce((map, tileId) => maker.painted(map, cells.filter((cell) => cell.tileId === tileId), tileId), blank);
  };

  /** The room a cell lies in, or null for a cell in none (a wall, a door that fills its cell). @complexity O(cells) */
  const roomAt = (map, cell) => maker.rooms(map).find((room) => room.cells.some((inside) => inside.x === cell.x && inside.y === cell.y)) || null;

  /** The id the name of a room is kept under: from the room's first cell, so naming it again replaces the name. */
  const nameIdOf = (room) => 'name-' + room.cells[0].x + '-' + room.cells[0].y;

  /**
   * The map with one room named.
   * @param {Object} map
   * @param {{x: number, y: number}} cell   a cell inside the room
   * @param {string} label
   * @returns {Object|null} the new map, or null when the cell is in no room
   * @complexity O(cells)
   */
  const roomNamed = (map, cell, label) => {
    const room = roomAt(map, cell);
    return room ? maker.regionSet(map, { id: nameIdOf(room), label, cells: room.cells }) : null;
  };

  /** The made-up map the screen starts on: its ground, its doors, its lights and the names of its rooms. @complexity O(cells) */
  const startMap = () => {
    const ground = mapFromRows(START_ROWS, TILE_OF_CHARACTER);
    const withDoors = START_DOORS.reduce(maker.doorAdded, ground);
    const withLights = START_LIGHTS.reduce(maker.lightAdded, withDoors);
    return START_NAMES.reduce((map, name) => roomNamed(map, name.cell, name.label), withLights);
  };

  /** The first id of the form prefix-1, prefix-2, ... that no row of a list holds. */
  const freeId = (rows, prefix) => {
    const taken = new Set(rows.map((row) => row.id));
    const number = Array.from({ length: rows.length + 1 }, (_unused, index) => index + 1).find((candidate) => !taken.has(prefix + '-' + candidate));
    return prefix + '-' + number;
  };

  /** What a door is called: its own label, or where it stands. */
  const doorName = (door) => (typeof door.label === 'string' ? door.label : 'the door at ' + cellWords(door));
  /** What a light is called: its id in words ("hall-lamp" is "the hall lamp"). */
  const lightName = (light) => 'the ' + light.id.replace(/[-_]+/g, ' ');
  const isLightOn = (light) => light.isOn !== false;

  // ---- the palette's rows -------------------------------------------------------------------------------------

  /** A kind of ground in words: what it stops and what it costs to cross, read from its row. */
  const tileHint = (tile) => {
    const stops = [tile.blocksMove ? 'walking' : null, tile.blocksSight ? 'sight' : null].filter(Boolean);
    const stopWords = stops.length ? 'Stops ' + stops.join(' and ') : 'Open';
    return tile.moveCost === 1 || tile.blocksMove ? stopWords : stopWords + ', costs ' + tile.moveCost + ' to cross';
  };

  /**
   * The palette's groups for Make: every kind of ground in the table, then the things to place.
   * @param {Object<string, Object>} tiles   Kit.mapMake.TILES, or a product's tables laid over it
   * @returns {Object[]} PaletteGroup rows
   * @complexity O(tiles + things)
   */
  const makeGroups = (tiles) => {
    const groundRow = (tile) => {
      const look = GROUND_LOOKS[tile.id] || { fill: UNKNOWN_GROUND_FILL, glyph: tile.label.charAt(0) };
      return { id: GROUND_PREFIX + tile.id, label: tile.label, swatch: look, hint: tileHint(tile) };
    };
    const thingRow = (thing) => ({ id: thing.id, label: thing.label, swatch: { fill: thing.fill, glyph: thing.glyph }, hint: thing.hint });
    return [
      { id: 'ground', label: 'Ground', rows: Object.values(tiles).map(groundRow) },
      { id: 'things', label: 'Place', rows: THING_ROWS.map(thingRow) },
    ];
  };

  /** Rows of a small palette from plain rows of { id, label, glyph, hint? }. */
  const optionGroup = (id, label, rows) => [{ id, label, rows: rows.map((row) => ({ id: row.id, label: row.label, swatch: { glyph: row.glyph }, hint: row.hint })) }];

  /** The wall kinds in force as option rows, read from the table. */
  const wallKindRows = (wallKinds) => Object.entries(wallKinds).map(([id, kind]) => ({ id, label: kind.label, glyph: kind.blocksSight ? '▮' : '▯', hint: kind.blocksMove ? 'Stops walking' : 'Lets walkers through' }));

  /** The palette rows of who may look in Play. */
  const lookerGroups = () => [{
    id: 'lookers',
    label: 'Who is looking',
    rows: [MAKER, ...VIEWERS].map((looker) => ({ id: looker.id, label: looker.name, swatch: { fill: looker.colour, glyph: looker.glyph }, hint: looker.about })),
  }];

  /** The tile id of a ground row's palette id, or null for a row that is not ground. */
  const tileOfRow = (rowId) => (rowId.startsWith(GROUND_PREFIX) ? rowId.slice(GROUND_PREFIX.length) : null);
  /** Does this palette row paint with the board's brush (tap or drag), rather than take plain taps? */
  const usesBrush = (rowId) => tileOfRow(rowId) !== null || THING_ROWS.some((thing) => thing.id === rowId && thing.usesBrush);

  // ---- what a tap or a stroke does in Make --------------------------------------------------------------------

  /**
   * @typedef {Object} MakeOptions   what the controls beside the palette say
   * @property {string} side         'north', 'east', 'south', 'west', or 'cell' (a door that fills its cell)
   * @property {string} wallKind     a key of Kit.mapMake.WALL_KINDS
   * @property {string} layBy        'brush' or 'fill'
   * @property {string} name         what the name tool calls a room
   * @property {{x: number, y: number}|null} corner   the room tool's first corner, when one is waiting
   */
  /**
   * @typedef {Object} MakeResult   what one stroke did
   * @property {Object} map                 the map after it (the same map when nothing changed)
   * @property {string} words               what it did, or why it did nothing, in words
   * @property {{x: number, y: number}|null} [corner]   the room tool's corner left waiting
   */

  /** Nothing done, with the reason. @returns {MakeResult} */
  const refused = (map, words) => ({ map, words });

  /** Lay ground under the brush, or pour it into the room of the first cell. @returns {MakeResult} */
  const laidGround = (map, cells, tileId, options) => {
    const label = maker.TILES[tileId].label;
    const reach = fillReachOf(options.layBy);
    if (reach !== null) {
      const filled = maker.filled(map, cells[0], tileId, { within: reach });
      const changed = filled.tiles.filter((tile, index) => tile !== map.tiles[index]).length;
      return { map: filled, words: changed ? 'Filled ' + countWords(changed, 'cell') + ' from ' + cellWords(cells[0]) + ' with ' + label : 'That ground is ' + label + ' already' };
    }
    return { map: maker.painted(map, cells, tileId), words: 'Painted ' + countWords(cells.length, 'cell') + ' with ' + label + ', from ' + cellWords(cells[0]) };
  };

  /**
   * A room laid as a box of floor with walls round it, from two opposite corners: a dragged stroke gives both,
   * a tap gives one and waits for the next.
   * @returns {MakeResult}
   */
  const laidRoom = (map, cells, options) => {
    const isOneTap = cells.length === 1;
    if (isOneTap && !options.corner) return { map, words: 'Room: the first corner is at ' + cellWords(cells[0]) + '. Tap the opposite corner.', corner: cells[0] };
    const from = isOneTap ? options.corner : cells[0];
    const to = cells[cells.length - 1];
    const width = Math.abs(to.x - from.x) + 1, height = Math.abs(to.y - from.y) + 1;
    if (width < SMALLEST_ROOM_SIDE || height < SMALLEST_ROOM_SIDE) return { map, words: 'A room needs at least ' + SMALLEST_ROOM_SIDE + ' cells a side, so there is floor inside its walls. Nothing was laid.', corner: null };
    const floored = maker.boxed(map, from, to, 'floor');
    const walled = maker.boxed(floored, from, to, 'wall', { hollow: true });
    return { map: walled, words: 'Laid a room ' + width + ' by ' + height + ' cells, walls round floor, from ' + cellWords(from) + ' to ' + cellWords(to), corner: null };
  };

  /** A wall set on one side of a cell, or taken away when one stands there. @returns {MakeResult} */
  const placedWall = (map, cell, options) => {
    if (options.side === DOOR_FILLS_CELL.id) return refused(map, 'A wall stands on a side of a cell: choose ' + sideWords(map));
    // A side chosen on another grid (the shape was changed since) is not a side of this one: the first side of this grid is used.
    const side = sideRowsOf(map).some((row) => row.id === options.side) ? options.side : sideRowsOf(map)[0].id;
    const boundary = { x: cell.x, y: cell.y, side };
    const isThere = Kit.edges(map.walls, tilingIdOf(map)).at(cell.x, cell.y, side) !== undefined;
    const where = ' on the ' + side + ' side of ' + cellWords(cell);
    if (isThere) return { map: maker.wallSet(map, boundary, null), words: 'Took the wall away' + where };
    return { map: maker.wallSet(map, boundary, options.wallKind), words: 'Put a ' + maker.WALL_KINDS[options.wallKind].label.toLowerCase() + where };
  };

  /** A shut door put on a side of a cell (or filling it), or taken away when one stands there. @returns {MakeResult} */
  const placedDoor = (map, cell, options) => {
    const side = options.side === DOOR_FILLS_CELL.id ? null : sideRowsOf(map).some((row) => row.id === options.side) ? options.side : sideRowsOf(map)[0].id;
    const standing = maker.doors.at(map.doors, cell.x, cell.y, side);
    if (standing) return { map: maker.doorRemoved(map, standing.id), words: 'Took away ' + doorName(standing) };
    const id = freeId(map.doors, 'door');
    const door = { id, x: cell.x, y: cell.y, side, state: 'shut', label: id.replace('-', ' ') };
    const place = side === null ? ' filling ' + cellWords(cell) : ' on the ' + side + ' side of ' + cellWords(cell);
    return { map: maker.doorAdded(map, door), words: 'Put ' + door.label + place + ', shut' };
  };

  /** The lights standing on a cell. */
  const lightsAt = (map, cell) => map.lights.filter((light) => light.x === cell.x && light.y === cell.y);
  /** Can a light stand on this cell? Not inside ground that stops sight, where it would light nothing. */
  const isLightable = (map, cell) => !maker.TILES[map.tiles[indexOf(map, cell)]].blocksSight;

  /** A light placed on a cell, or the lights there taken away. @returns {MakeResult} */
  const placedLight = (map, cell) => {
    const standing = lightsAt(map, cell);
    if (standing.length) return { map: standing.reduce((after, light) => maker.lightRemoved(after, light.id), map), words: 'Took away ' + standing.map(lightName).join(' and ') };
    if (!isLightable(map, cell)) return refused(map, 'A light cannot stand inside ' + maker.TILES[map.tiles[indexOf(map, cell)]].label.toLowerCase());
    const light = { id: freeId(map.lights, 'lamp'), x: cell.x, y: cell.y, ...NEW_LIGHT };
    return { map: maker.lightAdded(map, light), words: 'Placed ' + lightName(light) + ' at ' + cellWords(cell) + ': bright ' + light.bright + ' cells out, dim ' + light.dim + ' more' };
  };

  /** The room of a cell named. @returns {MakeResult} */
  const namedRoom = (map, cell, options) => {
    const name = options.name.trim();
    if (!name || !maker.doors.isPlainText(name, maker.LIMITS.LABEL_LENGTH)) return refused(map, 'A name is 1 to ' + maker.LIMITS.LABEL_LENGTH + ' letters long, with no < or >. Nothing was named.');
    const named = roomNamed(map, cell, name);
    if (!named) return refused(map, cellWords(cell) + ' is in no room: tap the floor inside one');
    return { map: named, words: 'Named the room at ' + cellWords(cell) + ' "' + name + '"' };
  };

  /** Everything placed on a cell taken away: its lights, its doors, the walls on its sides and the names over it. @returns {MakeResult} */
  const erased = (map, cell) => {
    const sides = sideRowsOf(map).map((row) => row.id);
    const doorsHere = [null, ...sides].map((side) => maker.doors.at(map.doors, cell.x, cell.y, side)).filter(Boolean);
    const namesHere = map.regions.filter((region) => region.cells.some((inside) => inside.x === cell.x && inside.y === cell.y));
    const lightsHere = lightsAt(map, cell);
    const withoutLights = lightsHere.reduce((after, light) => maker.lightRemoved(after, light.id), map);
    const withoutDoors = [...new Set(doorsHere)].reduce((after, door) => maker.doorRemoved(after, door.id), withoutLights);
    const withoutWalls = sides.reduce((after, side) => maker.wallSet(after, { x: cell.x, y: cell.y, side }, null), withoutDoors);
    const after = namesHere.reduce((rest, region) => maker.regionRemoved(rest, region.id), withoutWalls);
    const wallCount = map.walls.length - withoutWalls.walls.length;
    const parts = [lightsHere.length ? countWords(lightsHere.length, 'light') : null, doorsHere.length ? countWords(new Set(doorsHere).size, 'door') : null, wallCount ? countWords(wallCount, 'wall') : null, namesHere.length ? countWords(namesHere.length, 'name') : null].filter(Boolean);
    return parts.length ? { map: after, words: 'Took away ' + parts.join(', ') + ' at ' + cellWords(cell) } : refused(map, 'Nothing is placed at ' + cellWords(cell) + ' to take away');
  };

  /**
   * The map on another grid. The walls and the doors on cell sides are taken away, for a side names another boundary
   * on another grid (the east side of a square is not the east side of a hexagon); ground, rooms' names, lights, doors
   * that fill a cell and the picture stay. One Undo brings the sides back.
   * @param {Object} map
   * @param {string} shapeId   a row of GRID_ROWS
   * @returns {MakeResult}
   * @complexity O(cells + walls + doors)
   */
  const gridSwitched = (map, shapeId) => {
    const row = GRID_ROWS.find((candidate) => candidate.id === shapeId);
    if (!row) return refused(map, 'There is no grid called ' + shapeId);
    if (tilingIdOf(map) === shapeId) return refused(map, 'The grid is ' + row.label.toLowerCase() + ' already');
    const { tiling: _previous, ...withoutTiling } = map;
    const isOnSide = (door) => door.side !== null && door.side !== undefined;
    const lost = map.walls.length + map.doors.filter(isOnSide).length;
    const next = { ...withoutTiling, ...(shapeId === 'square' ? {} : { tiling: shapeId }), walls: [], doors: map.doors.filter((door) => !isOnSide(door)) };
    const lostWords = lost === 0 ? '' : lost === 1 ? ' A wall or door on a cell side was taken away: Undo brings it back.' : ' ' + lost + ' walls and doors on cell sides were taken away: Undo brings them back.';
    return { map: next, words: 'The grid is now ' + row.label.toLowerCase() + '.' + lostWords };
  };

  // ---- the background picture and its alignment ----------------------------------------------------------------

  /** The id of the one picture Make lays. */
  const PICTURE_ID = 'picture';
  /** The residual of an alignment is told to one decimal place: rounded to a tenth of a pixel. */
  const RESIDUAL_ROUNDING = 10;
  /** How many pairs of taps align a picture: the least Kit.mapMake.calibrateGrid takes, three that are not in a line. */
  const CALIBRATION_PAIRS = 3;
  /** The sizes, in pixels, a sample picture is tried at, largest first: the first whose address fits Kit.mapMake.LIMITS.SOURCE_LENGTH is used. */
  const SAMPLE_SIZES = [{ width: 64, height: 48 }, { width: 48, height: 36 }, { width: 32, height: 24 }];
  /** The flagstones of a sample picture: how many across and down, the two tones, and the colour of the three landmarks. */
  const SAMPLE_LOOK = { stonesAcross: 8, stonesDown: 6, tones: ['#6f6a5e', '#7d776a'], grout: '#2c2924', landmark: '#d9a441' };
  /** The picture's pixel offsets, in stones, of its three landmarks: far apart and not in a line, so they align it. */
  const SAMPLE_LANDMARKS = [{ x: 1, y: 1 }, { x: 6, y: 1 }, { x: 1, y: 4 }];

  /**
   * A small picture of flagstones with three bright landmarks, as a data address: a way to try a picture without having
   * one. It is kept small, since a map holds a picture's address in its own text (Kit.mapMake.LIMITS.SOURCE_LENGTH).
   * @returns {string|null} an address Kit.mapMake accepts, or null when no size fits
   * @complexity O(pixels of the largest size)
   */
  const samplePictureAddress = () => {
    for (const size of SAMPLE_SIZES) {
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d');
      const stoneWidth = size.width / SAMPLE_LOOK.stonesAcross, stoneHeight = size.height / SAMPLE_LOOK.stonesDown;
      context.fillStyle = SAMPLE_LOOK.grout;
      context.fillRect(0, 0, size.width, size.height);
      for (let down = 0; down < SAMPLE_LOOK.stonesDown; down++) {
        for (let across = 0; across < SAMPLE_LOOK.stonesAcross; across++) {
          context.fillStyle = SAMPLE_LOOK.tones[(across + down) % SAMPLE_LOOK.tones.length];
          context.fillRect(across * stoneWidth + 1, down * stoneHeight + 1, stoneWidth - 1, stoneHeight - 1);
        }
      }
      context.fillStyle = SAMPLE_LOOK.landmark;
      SAMPLE_LANDMARKS.forEach((stone) => context.fillRect(stone.x * stoneWidth + 1, stone.y * stoneHeight + 1, stoneWidth - 1, stoneHeight - 1));
      const address = canvas.toDataURL('image/png');
      if (address.length <= maker.LIMITS.SOURCE_LENGTH) return address;
    }
    return null;
  };

  /**
   * Where a picture goes before it is aligned: as wide as the grid and as tall as its own shape makes it, from the top left.
   * It overhangs the board where it is taller or wider than the grid, which a picture row says with allowOverflow.
   * @param {Object} map
   * @param {{width: number, height: number}} imageSize   pixels
   * @returns {{x: number, y: number, w: number, h: number, allowOverflow?: boolean}} in the board's units
   */
  const pictureFit = (map, imageSize) => {
    const extent = Kit.tiling.of(tilingIdOf(map)).extent(map.w, map.h);
    const width = extent.width, height = (extent.width * imageSize.height) / imageSize.width;
    const isOverhanging = width > map.w || height > map.h;
    return { x: 0, y: 0, w: width, h: height, ...(isOverhanging ? { allowOverflow: true } : {}) };
  };

  /** A picture's natural size in pixels, read from its address. @returns {Promise<{width: number, height: number}>} */
  const imageSizeOf = (src) =>
    new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => reject(new Error('the picture could not be read'));
      image.src = src;
    });

  /**
   * The pixel of a picture that lies under a point of the board, for a picture at its present place.
   * @param {{x: number, y: number, w: number, h: number}} art
   * @param {{width: number, height: number}} imageSize
   * @param {{x: number, y: number}} point   in the board's units
   * @returns {{imageX: number, imageY: number}}
   */
  const imagePointUnder = (art, imageSize, point) => ({ imageX: ((point.x - art.x) / art.w) * imageSize.width, imageY: ((point.y - art.y) / art.h) * imageSize.height });

  /**
   * The map with its picture moved and sized so each tapped spot of the picture lies on the middle of the cell it was
   * paired with. A pair is a pixel of the picture and the middle of a cell; Kit.mapMake.calibrateGrid fits the place and size.
   * @param {Object} map
   * @param {{width: number, height: number}} imageSize
   * @param {Array<{imageX: number, imageY: number, gridX: number, gridY: number}>} pairs
   * @returns {{map: Object, words: string}|{map: null, words: string}} map null, and why in words, when the pairs do not fit
   */
  const pictureAligned = (map, imageSize, pairs) => {
    const extent = Kit.tiling.of(tilingIdOf(map)).extent(map.w, map.h);
    const fit = maker.calibrateGrid(pairs, { imageWidth: imageSize.width, imageHeight: imageSize.height, mapWidth: extent.width, mapHeight: extent.height });
    if (!fit.ok) return { map: null, words: 'The picture could not be aligned: ' + fit.why + '. ' + fit.fix + '.' };
    const art = map.art.find((row) => row.id === PICTURE_ID);
    const aligned = maker.artPlaced(map, { ...art, x: fit.artRect.x, y: fit.artRect.y, w: fit.artRect.w, h: fit.artRect.h, allowOverflow: true });
    const off = Math.round(fit.maxResidualPx * RESIDUAL_ROUNDING) / RESIDUAL_ROUNDING;
    return { map: aligned, words: 'The picture is aligned to the grid. Its three spots lie within ' + off + ' pixels of the cells they were paired with.' };
  };

  /** The colour of the pieces that mark the spots of an alignment. */
  const MARKER_COLOUR = '#e8b04a';
  /**
   * The pieces that show an alignment under way: a numbered piece on the cell of each pair taken, and a ring on the cell
   * of the spot of the picture waiting for its cell.
   * @param {{pairs: Array<{cell: {x: number, y: number}}>, pending: ({cell: {x: number, y: number}}|null)}} state
   * @returns {Object[]}
   */
  const calibrationMarkers = (state) => [
    ...state.pairs.map((pair, index) => ({ id: 'anchor:' + (index + 1), x: pair.cell.x, y: pair.cell.y, name: 'Spot ' + (index + 1), glyph: String(index + 1), colour: MARKER_COLOUR })),
    ...(state.pending ? [{ id: 'anchor:pending', x: state.pending.cell.x, y: state.pending.cell.y, name: 'The spot you tapped', glyph: '◎', colour: MARKER_COLOUR }] : []),
  ];
  /** What to do next in an alignment, in words. @param {{pairs: Array, pending: (Object|null)}} state @returns {string} */
  const calibrationWords = (state) => {
    const point = 'Point ' + (state.pairs.length + 1) + ' of ' + CALIBRATION_PAIRS + ': ';
    if (state.pending) return point + 'now tap the cell that spot belongs on. The spot is moved to the middle of that cell.';
    return point + 'tap a spot you can recognise on the picture, such as the corner of a room or a door.';
  };

  /** What each thing to place does with the cells of a stroke, by palette id. */
  const THING_ACTS = {
    room: (map, cells, options) => laidRoom(map, cells, options),
    wall: (map, cells, options) => placedWall(map, cells[0], options),
    door: (map, cells, options) => placedDoor(map, cells[0], options),
    light: (map, cells) => placedLight(map, cells[0]),
    name: (map, cells, options) => namedRoom(map, cells[0], options),
    eraser: (map, cells) => erased(map, cells[0]),
  };

  /**
   * What one stroke of the palette's chosen row does to the map: a tap is a stroke of one cell.
   * @param {Object} map
   * @param {string} rowId          the chosen palette row
   * @param {Array<{x: number, y: number}>} cells   in the order the hand crossed them; at least one
   * @param {MakeOptions} options
   * @returns {MakeResult}
   * @complexity O(cells of the map) for most rows; a fill or a name floods the map once
   */
  const strokeResult = (map, rowId, cells, options) => {
    const tileId = tileOfRow(rowId);
    if (tileId !== null) return laidGround(map, cells, tileId, options);
    return THING_ACTS[rowId](map, cells, options);
  };

  // ---- what each viewer sees in Play --------------------------------------------------------------------------

  /** A cell stops sight when its terrain says so; a cell a door fills says what its state stops. */
  const blocksSight = (terrain) => terrain.blocksSight;

  /**
   * The ground of a map and the light on every cell. Walls and shut doors on boundaries are the board's edges,
   * so they stop light and sight alike.
   * @param {Object} map
   * @returns {{board: Object, lit: Uint8Array}} lit: a Kit.light level a cell
   * @complexity O(cells + lights x reach^2), as Kit.light.levels
   */
  const sightOf = (map) => {
    const board = maker.boardOf(map);
    const lit = maker.light.levels(board, map.lights, { blocksSight, edges: board.edges });
    return { board, lit };
  };

  /**
   * The cells one viewer sees now from where they stand, through their senses.
   * @param {{board: Object, lit: Uint8Array}} sight   from sightOf
   * @param {Object} viewer   a row of VIEWERS
   * @param {{x: number, y: number}} at
   * @returns {Uint8Array} 1 a cell seen
   * @complexity as Kit.light.seen for one eye
   */
  const seenBy = (sight, viewer, at) => maker.light.seen(sight.board, [{ x: at.x, y: at.y, senses: viewer.senses }], sight.lit, { blocksSight, edges: sight.board.edges });

  /**
   * @typedef {Object} Sent   what one looker was sent of the scene as it is now
   * @property {Object} view          from Kit.viewerView.of
   * @property {Uint8Array} bytes     the view as it would go down the wire (Kit.viewerView.bytes)
   * @property {Object|null} memory   what this viewer has been sent so far (Kit.viewerView.remembered); null for the maker
   */
  /**
   * @typedef {Object} PlayState   the map being played on, where each viewer stands, what each sees now, and what
   *   each one looking (the maker too) was sent
   * @property {Object} map
   * @property {Object<string, {x: number, y: number}>} at        by viewer id
   * @property {Object<string, Uint8Array>} seen                  by viewer id: seen now
   * @property {Object<string, Sent>} sent                        by looker id, the maker's included
   */

  /** Who owns a door in what a viewer is sent: its key, so whoever holds the key is told a locked door is locked. */
  const keyOfDoor = (door) => (typeof door.key === 'string' ? KEY_OWNER + door.key : null);
  /**
   * The rows the viewer view is made by: the kit's, with the doors row over the maker's own doors and each door owned
   * by its key. Everyone else is sent a locked door as it looks: shut.
   */
  const VIEW_RULES = { doors: Kit.viewerView.doorsRule(maker.doors, { ownerOf: keyOfDoor }) };
  /** Every owner name a viewer speaks for: their seat, and each key they hold. Never their bare id or a bare key. */
  const ownerNamesOf = (viewer) => [SEAT_OWNER + viewer.id, ...viewer.keys.map((key) => KEY_OWNER + key)];

  /**
   * The scene of the map being played on, as Kit.viewerView reads it: the map's own lists (maker.sceneOf), its light
   * map (the same sum every viewer's sight is worked out with), and the viewers' pieces, each owned by its viewer's seat.
   * @param {Object} map
   * @param {Object<string, {x: number, y: number}>} at
   * @param {ArrayLike<number>} lit   a light level a cell, from sightOf
   * @returns {Object} a Kit.viewerView Scene
   * @complexity O(cells + rows)
   */
  const sceneOfPlay = (map, at, lit) => {
    const scene = maker.sceneOf(map);
    return { board: { ...scene.board, light: Array.from(lit) }, things: { ...scene.things, pieces: viewerPieces(at) } };
  };

  /**
   * What one viewer is sent of a scene, using what they were sent before. The scene's light map is the one their
   * sight was worked out with; the viewer view sends it only on the cells they see now.
   * @param {Object} scene
   * @param {Object} viewer     a row of VIEWERS: it owns its own piece and the keys it holds
   * @param {Uint8Array} sees   the cells it sees now
   * @param {Sent|null} earlier
   * @returns {Sent}
   */
  const sentTo = (scene, viewer, sees, earlier) => {
    const memory = earlier ? earlier.memory : null;
    const view = Kit.viewerView.of(scene, { id: viewer.id, owns: ownerNamesOf(viewer), sees }, { rules: VIEW_RULES, memory });
    return { view, bytes: Kit.viewerView.bytes(view), memory: Kit.viewerView.remembered(memory, view) };
  };

  /** What the maker is sent: everything, as a referee is. @returns {Sent} */
  const sentToMaker = (scene) => {
    const view = Kit.viewerView.of(scene, { id: MAKER.id, seesAll: true }, { rules: VIEW_RULES });
    return { view, bytes: Kit.viewerView.bytes(view), memory: null };
  };

  /**
   * The play state after the map or a viewer's place changed: what each viewer sees now, and what each one looking
   * is sent, each viewer's memory carried on from what they were sent before.
   * @param {Object} map
   * @param {Object<string, {x: number, y: number}>} at
   * @param {PlayState|null} before   null when play starts
   * @returns {PlayState}
   * @complexity O(cells + lights x reach^2 + viewers x (their sight + the scene)), once a change
   */
  const playAfter = (map, at, before) => {
    const sight = sightOf(map);
    const seen = Object.fromEntries(VIEWERS.map((viewer) => [viewer.id, seenBy(sight, viewer, at[viewer.id])]));
    const scene = sceneOfPlay(map, at, sight.lit);
    const viewersSent = VIEWERS.map((viewer) => [viewer.id, sentTo(scene, viewer, seen[viewer.id], before ? before.sent[viewer.id] : null)]);
    return { map, at, seen, sent: { [MAKER.id]: sentToMaker(scene), ...Object.fromEntries(viewersSent) } };
  };

  /** Can a piece stand on this cell of a board: ground there that does not stop a step. */
  const isStandable = (board, cell) => {
    const terrain = board.get(cell.x, cell.y);
    return Boolean(terrain) && !terrain.blocksMove;
  };
  const isSameCell = (first, second) => first.x === second.x && first.y === second.y;

  /**
   * Where each viewer stands when play starts on a map: their own start cell when it is on the map and ground a piece
   * can stand on, else the first such cell, in reading order, that no viewer before them took (on a map with fewer
   * such cells than viewers, the first one).
   * @param {Object} map
   * @returns {Object<string, {x: number, y: number}>|null} by viewer id; null when no cell of the map can be stood on
   * @complexity O(cells + viewers^2)
   */
  const startPlaces = (map) => {
    const board = maker.boardOf(map);
    const isOnMap = (cell) => cell.x >= 0 && cell.y >= 0 && cell.x < map.w && cell.y < map.h;
    const everyCell = Array.from({ length: map.w * map.h }, (_unused, index) => ({ x: index % map.w, y: Math.floor(index / map.w) }));
    const standable = everyCell.filter((cell) => isStandable(board, cell));
    if (!standable.length) return null;
    const placed = (places, viewer) => {
      const isFree = (cell) => !Object.values(places).some((taken) => isSameCell(taken, cell));
      const ownStart = isOnMap(viewer.at) && isStandable(board, viewer.at) && isFree(viewer.at) ? viewer.at : null;
      return { ...places, [viewer.id]: ownStart || standable.find(isFree) || standable[0] };
    };
    return VIEWERS.reduce(placed, {});
  };

  /** Play from a made map: every viewer where they start, sent nothing yet. Null for a map no viewer can stand on. */
  const playStarted = (map) => {
    const at = startPlaces(map);
    return at ? playAfter(map, at, null) : null;
  };

  /**
   * What a viewer may try on a door as they were sent it: every act its state allows, an act that needs a key only
   * when they hold one. It is read from the door as sent and what the viewer holds, nothing else, so it says nothing
   * of whether the door has a lock or which key fits: they find that out by trying.
   * @param {Object} door     the door as the viewer was sent it
   * @param {Object} viewer   a row of VIEWERS
   * @returns {Array<{act: string, label: string, canDo: boolean, why?: string}>} in the order of the acts table
   */
  const viewerDoorChoices = (door, viewer) =>
    Object.entries(maker.doors.ACTS)
      .filter(([, act]) => act.from.includes(door.state))
      .map(([actId, act]) => (act.needsKey === true && viewer.keys.length === 0 ? { act: actId, label: act.label, canDo: false, why: 'holds no key' } : { act: actId, label: act.label, canDo: true }));

  /** May the one looking drag this piece in Play? The maker moves anything; a viewer only their own piece. */
  const mayMove = (lookerId, pieceId) => lookerId === MAKER.id || pieceId === lookerId;

  /** 1 for each cell a view holds ground for (seen now or remembered), 0 for the rest. */
  const knownOf = (view) => view.board.tiles.map((tile) => (tile === null ? 0 : 1));

  /** The pieces the board draws for lights: a light that is out is drawn faint. */
  const lightPieces = (lights) => lights.map((light) => ({ id: LIGHT_PIECE_PREFIX + light.id, x: light.x, y: light.y, name: capitalised(lightName(light).replace(/^the /, '')), glyph: '✦', colour: LIGHT_PIECE_COLOUR, states: isLightOn(light) ? [] : ['unlit'] }));
  /** The pieces the board draws for the viewers, where they stand. */
  const viewerPieces = (at) => VIEWERS.map((viewer) => ({ id: viewer.id, x: at[viewer.id].x, y: at[viewer.id].y, name: viewer.name, glyph: viewer.glyph, colour: viewer.colour, owner: SEAT_OWNER + viewer.id }));
  /** The map's names of rooms as the board's regions. */
  const regionsOf = (map) => map.regions.map((region) => ({ id: region.id, label: region.label, cells: region.cells }));

  /**
   * @typedef {Object} BoardView   what the board is handed
   * @property {Object} board          the ground (Kit.mapMake.boardOf, or a cut of it)
   * @property {ArrayLike<number>|null} light   one brightness a cell; null: every cell lit
   * @property {Object[]} pieces
   * @property {Object[]} glows
   * @property {Object[]} regions
   * @property {Object} can
   */

  /**
   * What the board is handed in Make: the whole map, every cell lit, with the lights as pieces to drag.
   * @param {Object} map
   * @param {boolean} isBrush   the chosen row paints with the board's brush
   * @param {Array<Object>|null} [markers]   pieces that mark the spots of an alignment under way (see calibrationMarkers); null when none is under way
   * @returns {BoardView}
   * @complexity O(cells + lights + regions)
   */
  const makeView = (map, isBrush, markers = null) => {
    const pieces = [...lightPieces(map.lights), ...(markers || [])];
    // While an alignment is under way the board is handed taps as pings, which carry the exact point tapped.
    const can = { paintFog: isBrush, movePieces: lightPieces(map.lights).map((piece) => piece.id), ...(markers === null ? {} : { ping: true }) };
    return { board: maker.boardOf(map), light: null, pieces, glows: maker.light.glows(map.lights), regions: regionsOf(map), can };
  };

  /**
   * What the board is handed in Play, made from what the one looking was sent and nothing else: the ground
   * (maker.boardOf of maker.mapOfView), lit where it is seen now and dimmed where it is only remembered, the lights
   * and viewers it was sent, the pools of the lights it was sent, and the named rooms cut as they were sent. The maker
   * was sent everything, so the same path hands the maker the whole map. Only the pieces the one looking may move
   * can be dragged.
   * @param {Object} view       from Kit.viewerView.of
   * @param {string} lookerId   'maker', or a viewer's id
   * @returns {BoardView}
   * @complexity O(cells + things)
   */
  const playView = (view, lookerId) => {
    const map = maker.mapOfView(view);
    const levels = view.board.light === null ? view.board.seen.map(() => 0) : view.board.light.map((level) => (level === null ? 0 : level));
    const light = maker.light.boardLight(view.board.seen, knownOf(view), levels);
    const pieces = [...lightPieces(view.things.lights), ...view.things.pieces];
    const can = { toggleDoors: true, movePieces: pieces.filter((piece) => mayMove(lookerId, piece.id)).map((piece) => piece.id) };
    return { board: maker.boardOf(map), light, pieces, glows: maker.light.glows(view.things.lights), regions: regionsOf(map), can };
  };

  /** The keys someone holds when they act on a door: a viewer's own, or every key of the map for the maker. */
  const keysOf = (lookerId, map) => {
    const viewer = VIEWERS.find((row) => row.id === lookerId);
    return viewer ? viewer.keys : map.doors.map((door) => door.key).filter((key) => typeof key === 'string');
  };

  /**
   * What changed in one viewer's sight, in words: the named rooms that came into or went out of it, else how many
   * cells more or fewer they see.
   * @param {Object} viewer
   * @param {Object} map               the map after the change, for its names of rooms
   * @param {Uint8Array} before
   * @param {Uint8Array} after
   * @returns {string|null} null when nothing changed for them
   * @complexity O(cells + regions' cells)
   */
  const sightChangeWords = (viewer, map, before, after) => {
    const seesAny = (mask, region) => region.cells.some((cell) => mask[indexOf(map, cell)] === 1);
    const lost = map.regions.filter((region) => seesAny(before, region) && !seesAny(after, region)).map((region) => region.label);
    const gained = map.regions.filter((region) => !seesAny(before, region) && seesAny(after, region)).map((region) => region.label);
    const phrases = [...lost.map((label) => label + ' is out of ' + viewer.name + "'s sight"), ...gained.map((label) => viewer.name + ' now sees ' + label)];
    if (phrases.length) return phrases.join('; ');
    const difference = countMarked(after) - countMarked(before);
    if (difference === 0) return null;
    return viewer.name + ' sees ' + countWords(Math.abs(difference), 'cell') + (difference > 0 ? ' more' : ' fewer');
  };

  /**
   * What a change in play did to sight, in words, for whoever is looking: a viewer is told only what they learn,
   * the maker what it did to everyone.
   * @param {PlayState} before
   * @param {PlayState} after
   * @param {string} lookerId   a row of VIEWERS, or the maker
   * @returns {string}
   * @complexity O(viewers x cells)
   */
  const playChangeWords = (before, after, lookerId) => {
    const viewer = VIEWERS.find((row) => row.id === lookerId);
    const told = viewer ? [viewer] : VIEWERS;
    const words = told.map((row) => sightChangeWords(row, after.map, before.seen[row.id], after.seen[row.id])).filter(Boolean);
    if (words.length) return words.join('; ');
    return viewer ? viewer.name + "'s sight does not change" : "nobody's sight changes";
  };

  // ---- the screen ---------------------------------------------------------------------------------------------

  /**
   * The state of the screen and everything that changes it. Signals in, a view out; the board is handed plain
   * values made from them.
   * @returns {{view: *, tick: function(): void, handle: Object}}
   */
  const createShow = () => {
    const first = startMap();
    const mode = signal('make');
    const made = signal(first);
    const history = Kit.history();
    history.push(first);
    /** Bumped after each step of the history, so Undo and Redo show whether they can be pressed. */
    const historyStep = signal(0);
    const canUndo = computed(() => historyStep.value >= 0 && history.canUndo());
    const canRedo = computed(() => historyStep.value >= 0 && history.canRedo());
    const chosen = signal(GROUND_PREFIX + 'wall');
    const options = signal({ side: 'east', wallKind: 'wall', layBy: 'brush', name: FIRST_ROOM_NAME, corner: null });
    const said = signal('A made-up map: a hall, a corridor and a store room behind a locked door. Choose a kind of ground and paint, or press Play.');
    const mapText = signal(JSON.stringify(first));
    const play = signal(playStarted(first));
    const looker = signal(MAKER.id);
    const doorId = signal(null);
    const isPhone = signal(window.innerWidth < PHONE_WIDTH);
    /** Is the panel of the grid and the picture open? */
    const gridPanelOpen = signal(false);
    const pictureAddress = signal('');
    /**
     * The alignment of the picture under way, or null: the pairs taken so far, the spot of the picture tapped and
     * waiting for its cell, and the picture's size in pixels.
     * @type {Object} */
    const calibration = signal(null);
    /** @type {{current: Object|null}} */ const boardHandle = { current: null };

    const say = (words) => {
      said.value = words;
    };
    const setOptions = (changes) => {
      options.value = { ...options.value, ...changes };
    };

    // ---- Make ----------------------------------------------------------------------------------------------

    /** Keep a new made map: the board, the history and the text all follow it. */
    const keepMade = (map) => {
      made.value = map;
      mapText.value = JSON.stringify(map);
    };

    /** Do what the chosen row does with the cells of one stroke, and say what it did. */
    const strokeMade = (cells) => {
      if (!cells.length) return;
      const result = strokeResult(made.value, chosen.value, cells, options.value);
      if (result.corner !== undefined) setOptions({ corner: result.corner });
      if (result.map !== made.value) {
        history.push(result.map);
        historyStep.value += 1;
        keepMade(result.map);
      }
      say(result.words);
    };

    const stepHistory = (step, words) => {
      const map = step();
      if (!map) return;
      historyStep.value += 1;
      keepMade(map);
      say(words);
    };
    const undo = () => stepHistory(() => history.undo(), 'Undid the last change');
    const redo = () => stepHistory(() => history.redo(), 'Did the change again');

    /** The text in the box, read as a map: through Kit.mapMake.cleanedOrWhy, and refused with its reason when it is not one. */
    const usePastedText = () => {
      let parsed;
      try {
        parsed = JSON.parse(mapText.value);
      } catch (error) {
        say('That text is not a map: it is not written the way Copy writes a map (' + error.message + '). Nothing was changed.');
        return;
      }
      const read = maker.cleanedOrWhy(parsed);
      if (!read.ok) {
        // The reason is plain text of a few hundred characters at most, drawn as text.
        say('That map was refused: ' + read.why.replace(/\.$/, '') + '. Nothing was changed.');
        return;
      }
      const clean = read.map;
      history.push(clean);
      historyStep.value += 1;
      keepMade(clean);
      say('Loaded a map ' + clean.w + ' by ' + clean.h + ' cells from the text');
    };

    const copyText = () =>
      navigator.clipboard
        .writeText(mapText.value)
        .then(() => say('Copied the map as text: paste it anywhere to keep it'))
        .catch(() => say('This page may not copy for you: select the text in the box and copy it yourself'));

    // ---- Play ----------------------------------------------------------------------------------------------

    const lookerRow = () => VIEWERS.find((viewer) => viewer.id === looker.value) || MAKER;
    /** Who is looking, as a sentence names them in its middle. */
    const lookerWords = () => (lookerRow() === MAKER ? 'the maker' : lookerRow().name);

    /** A change to the map being played on, said with what it did to everyone's sight. */
    const playChanged = (map, at, doneWords) => {
      const before = play.value;
      const after = playAfter(map, at, before);
      play.value = after;
      say(doneWords + ': ' + playChangeWords(before, after, looker.value));
      fitWhenMoreIsRemembered(before, after);
    };

    /**
     * Ask the board to fit again when the one looking now remembers more ground (a door opened, a lamp lit):
     * the board keeps its first fit until asked, and the new ground can lie outside it.
     */
    const fitWhenMoreIsRemembered = (before, after) => {
      const viewer = VIEWERS.find((row) => row.id === looker.value);
      if (!viewer || countMarked(knownOf(after.sent[viewer.id].view)) <= countMarked(knownOf(before.sent[viewer.id].view))) return;
      // After the next paint, so the board has been handed the new ground before it measures it.
      requestAnimationFrame(() => boardHandle.current && boardHandle.current.fit());
    };

    /** What the one looking was sent, as it is now. */
    const viewNow = () => play.value.sent[looker.value].view;
    /** The doors the one looking was sent now: a locked door is shut to anyone who does not hold its key. */
    const doorsSentNow = () => viewNow().things.doors;
    /** The doors the one looking only remembers, as they were last seen. */
    const doorsRemembered = () => viewNow().lastSeen.doors || [];

    /**
     * Do an act to the open door as whoever is looking: only to a door they are sent now, and tried on the door as it
     * is, which may not be as it looks. A refusal is said in the door's words.
     */
    const actOnDoor = (actId) => {
      const door = doorsSentNow().find((row) => row.id === doorId.value);
      const act = maker.doors.ACTS[actId];
      if (!door) {
        say(lookerRow().name + ' does not see that door now, so cannot ' + act.label.toLowerCase() + ' it from here');
        return;
      }
      const map = play.value.map;
      const result = maker.doorActed(map, door.id, actId, { keys: keysOf(looker.value, map) });
      if (!result.ok) {
        say(lookerRow().name + ' cannot ' + act.label.toLowerCase() + ' ' + doorName(door) + ': ' + result.why);
        return;
      }
      playChanged(result.map, play.value.at, act.label + ' ' + doorName(door));
    };

    /** Put a light out, or light it again, in its place in the list. */
    const switchLight = (lightId) => {
      if (!viewNow().things.lights.some((row) => row.id === lightId)) return;
      const map = play.value.map;
      const light = map.lights.find((row) => row.id === lightId);
      const switched = maker.lightSwitched(map, lightId, !isLightOn(light));
      playChanged(switched, play.value.at, (isLightOn(light) ? 'Put out ' : 'Lit ') + lightName(light));
    };

    /** A light dragged to another cell. */
    const lightMoved = (map, lightId, to) => {
      const light = map.lights.find((row) => row.id === lightId);
      if (!isLightable(map, to)) return { map, words: 'A light cannot stand inside ' + maker.TILES[map.tiles[indexOf(map, to)]].label.toLowerCase() };
      return { map: maker.lightMoved(map, lightId, to), words: 'Moved ' + lightName(light) + ' to ' + cellWords(to) };
    };

    /** A viewer walked: only onto ground they see now, and that a piece can stand on. */
    const viewerMoved = (viewer, to) => {
      const now = play.value;
      const terrain = maker.boardOf(now.map).get(to.x, to.y);
      if (now.seen[viewer.id][indexOf(now.map, to)] !== 1) return say(viewer.name + ' walks only onto ground they see. They stay where they are.');
      if (terrain.blocksMove) return say(viewer.name + ' cannot stand on ' + terrain.label.toLowerCase() + '. They stay where they are.');
      playChanged(now.map, { ...now.at, [viewer.id]: { x: to.x, y: to.y } }, viewer.name + ' walked to ' + cellWords(to));
    };

    // ---- what the board reports ------------------------------------------------------------------------------

    /** The light a piece of the board stands for, or null. */
    const lightOfPiece = (map, pieceId) => (pieceId.startsWith(LIGHT_PIECE_PREFIX) ? map.lights.find((light) => LIGHT_PIECE_PREFIX + light.id === pieceId) || null : null);

    /** The page's answer to each thing the board reports in Make, by intent type. */
    const MAKE_ANSWERS = {
      fogPainted: (intent) => strokeMade(intent.cells),
      cellChosen: (intent) => strokeMade([{ x: intent.x, y: intent.y }]),
      // While a picture is being aligned the board is handed pings: the exact point tapped.
      pinged: (intent) => calibrationTapped({ x: intent.x, y: intent.y }),
      // A tap on a light is a tap on its cell: the light and eraser rows take it away, the others work on the cell.
      pieceChosen: (intent) => {
        const light = intent.id ? lightOfPiece(made.value, intent.id) : null;
        if (light) strokeMade([{ x: light.x, y: light.y }]);
      },
      pieceMoved: (intent) => {
        const light = lightOfPiece(made.value, intent.id);
        if (!light) return;
        const result = lightMoved(made.value, light.id, intent.to);
        if (result.map !== made.value) {
          history.push(result.map);
          historyStep.value += 1;
          keepMade(result.map);
        }
        say(result.words);
      },
    };

    /** The page's answer to each thing the board reports in Play, by intent type. */
    const PLAY_ANSWERS = {
      doorToggled: (intent) => {
        const door = maker.doors.at([...doorsSentNow(), ...doorsRemembered()], intent.x, intent.y, intent.side);
        doorId.value = door ? door.id : null;
        if (!door) return;
        const isSentNow = doorsSentNow().some((row) => row.id === door.id);
        if (isSentNow) say(lookerRow().name + ' is at ' + doorName(door) + ': choose what to do with it');
        else say(lookerRow().name + ' remembers ' + doorName(door) + ', last seen ' + maker.doors.STATES[door.state].label.toLowerCase() + ', and does not see it now');
      },
      pieceMoved: (intent) => {
        if (!mayMove(looker.value, intent.id)) return say(lookerRow().name + ' moves only their own piece.');
        const light = lightOfPiece(play.value.map, intent.id);
        const viewer = VIEWERS.find((row) => row.id === intent.id);
        if (viewer) return viewerMoved(viewer, intent.to);
        if (!light) return;
        const result = lightMoved(play.value.map, light.id, intent.to);
        if (result.map === play.value.map) return say(result.words);
        playChanged(result.map, play.value.at, result.words);
      },
    };

    const onIntent = (intent) => {
      const answers = mode.value === 'make' ? MAKE_ANSWERS : PLAY_ANSWERS;
      if (answers[intent.type]) answers[intent.type](intent);
    };

    // ---- switches ------------------------------------------------------------------------------------------

    /**
     * Play from the made map, or why not in words for the maker: a map no viewer can stand on, or one the viewer view
     * refuses (its words are for whoever holds the scene, and the maker does).
     * @returns {{play: PlayState|null, why: string}} play null when it cannot start, and why in words
     */
    const playOrWhy = (map) => {
      try {
        const started = playStarted(map);
        if (started) return { play: started, why: '' };
        return { play: null, why: 'This map has no ground a viewer can stand on, so it cannot be played: lay some floor first. Still in Make.' };
      } catch (error) {
        return { play: null, why: 'Play could not start on this map (' + error.message + '). Still in Make.' };
      }
    };

    /** The words for viewers who do not stand on their own start cells on this map. */
    const movedStartWords = (at) => {
      const moved = VIEWERS.filter((viewer) => !isSameCell(at[viewer.id], viewer.at)).map((viewer) => viewer.name);
      return moved.length ? ' ' + moved.join(' and ') + ' start on the first ground free for them: their own places are not ground on this map.' : '';
    };

    /** Make or Play. The mode changes last, once what it shows is ready, so a refusal leaves the screen as it was. */
    const setMode = (next) => {
      if (next === mode.value) return;
      if (next === 'play') {
        const started = playOrWhy(made.value);
        if (!started.play) {
          say(started.why);
          return;
        }
        play.value = started.play;
      }
      doorId.value = null;
      calibration.value = null;
      setOptions({ corner: null });
      mode.value = next;
      if (next === 'play') say('Play: what you made, seen by ' + lookerWords() + '. Press a door to work it; put out or move a light. Nothing here changes what you made.' + movedStartWords(play.value.at));
      else say('Make: the map as you left it');
    };
    const chooseLooker = (id) => {
      const hadDoorPanel = doorId.value !== null;
      looker.value = id;
      doorId.value = null;
      say('Now looking as ' + lookerRow().name + ': ' + lookerRow().about + (hadDoorPanel ? ' The door panel was closed: press a door to open it again.' : ''));
    };
    const chooseRow = (id) => {
      chosen.value = id;
      setOptions({ corner: null });
    };

    // ---- the grid and the picture ----------------------------------------------------------------------------

    /** Keep a change that is one step of the history, and say what it did. */
    const stepMade = (result) => {
      if (result.map !== made.value) {
        history.push(result.map);
        historyStep.value += 1;
        keepMade(result.map);
      }
      say(result.words);
    };
    /** Change the grid's shape, leaving any alignment under way. */
    const chooseGrid = (shapeId) => {
      calibration.value = null;
      stepMade(gridSwitched(made.value, shapeId));
    };
    /** Lay a picture from an address, fitted to the grid; it can be aligned after. */
    const placePicture = async (src) => {
      try {
        const size = await imageSizeOf(src);
        const placed = maker.artPlaced(made.value, { id: PICTURE_ID, src, ...pictureFit(made.value, size) });
        calibration.value = null;
        stepMade({ map: placed, words: 'Laid the picture across the map. Press "Align it to the grid" to fit it to the cells.' });
      } catch (error) {
        say('The picture was not placed: ' + error.message + '. Give a path or an https address of a picture, or use the sample.');
      }
    };
    const placeSample = () => {
      const src = samplePictureAddress();
      if (src === null) return say('No sample picture fits in a map\'s text here: give a path or an https address instead.');
      placePicture(src);
    };
    const removePicture = () => {
      calibration.value = null;
      stepMade({ map: maker.artRemoved(made.value, PICTURE_ID), words: 'Took the picture away' });
    };
    /** Begin aligning the picture: three spots of it, each paired with the cell it belongs on. */
    const startCalibration = async () => {
      const art = made.value.art.find((row) => row.id === PICTURE_ID);
      if (!art) return say('Lay a picture first, then align it.');
      try {
        const size = await imageSizeOf(art.src);
        calibration.value = { pairs: [], pending: null, size };
        say(calibrationWords(calibration.value));
      } catch (error) {
        say('The picture was not aligned: ' + error.message);
      }
    };
    const cancelCalibration = () => {
      calibration.value = null;
      say('Left the alignment: the picture stays where it was');
    };
    /** One tap of the alignment: first a spot of the picture, then the cell it belongs on. */
    const calibrationTapped = (point) => {
      const state = calibration.value;
      const tiling = Kit.tiling.of(tilingIdOf(made.value));
      const cell = tiling.cellAt(point);
      const art = made.value.art.find((row) => row.id === PICTURE_ID);
      if (!state || !art) return;
      if (cell.x < 0 || cell.y < 0 || cell.x >= made.value.w || cell.y >= made.value.h) return say('Tap on the board, inside the cells. ' + calibrationWords(state));
      if (!state.pending) {
        calibration.value = { ...state, pending: { ...imagePointUnder(art, state.size, point), cell } };
        return say(calibrationWords(calibration.value));
      }
      const middle = tiling.centre(cell);
      const pairs = [...state.pairs, { cell, imageX: state.pending.imageX, imageY: state.pending.imageY, gridX: middle.x, gridY: middle.y }];
      if (pairs.length < CALIBRATION_PAIRS) {
        calibration.value = { ...state, pairs, pending: null };
        return say(calibrationWords(calibration.value));
      }
      const result = pictureAligned(made.value, state.size, pairs.map(({ imageX, imageY, gridX, gridY }) => ({ imageX, imageY, gridX, gridY })));
      calibration.value = result.map ? null : { ...state, pairs: [], pending: null };
      if (result.map) stepMade(result);
      else say(result.words + ' Start again with point 1.');
    };

    /** What the board is handed now. */
    const boardView = computed(() => {
      if (mode.value === 'make') return makeView(made.value, usesBrush(chosen.value) && calibration.value === null, calibration.value ? calibrationMarkers(calibration.value) : null);
      return playView(viewNow(), looker.value);
    });
    /** The tool in the board's hand: the brush for ground and rooms, else plain taps. */
    const tool = computed(() => {
      if (mode.value === 'make' && calibration.value !== null) return { id: 'ping' };
      return mode.value === 'make' && usesBrush(chosen.value) ? { id: 'fog', size: 0, reveal: true } : { id: 'select' };
    });

    // ---- the parts of the page -------------------------------------------------------------------------------

    /** The board, handed plain values. Drawn anew for each mode and looker, so it fits what that one sees. */
    const Stage = () => {
      const shown = boardView.value;
      const name = mode.value === 'make' ? 'The map being made' : lookerRow().name + "'s view of the map";
      return html`<div class="mapmaker-stage-column"><div class="mapmaker-stage">
        <${Board} key=${mode.value + '-' + looker.value + '-' + tilingIdOf(made.value)} label=${name} board=${shown.board} light=${shown.light} pieces=${shown.pieces} glows=${shown.glows} regions=${shown.regions} art=${mode.value === 'make' || looker.value === MAKER.id ? made.value.art : []}
          terrainLooks=${TERRAIN_LOOKS} pieceStates=${PIECE_STATES} tool=${tool.value} can=${shown.can} fitTo=${mode.value === 'make' || looker.value === MAKER.id ? 'board' : 'seen'}
          onIntent=${onIntent} onReady=${(ready) => (boardHandle.current = ready)} />
      </div>${mode.value === 'play' ? html`<${Facts} />` : null}</div>`;
    };

    const Bar = () => {
      const isMaking = mode.value === 'make';
      return html`<header class="mapmaker-bar">
        <div class="mapmaker-group" role="group" aria-label="Make or play">
          <${Button} pressed=${isMaking} onClick=${() => setMode('make')}>Make<//>
          <${Button} pressed=${!isMaking} onClick=${() => setMode('play')}>Play<//>
        </div>
        ${isMaking
          ? html`<div class="mapmaker-group" role="group" aria-label="Undo and redo">
              <${Button} variant="quiet" disabled=${!canUndo.value} onClick=${undo}>Undo<//>
              <${Button} variant="quiet" disabled=${!canRedo.value} onClick=${redo}>Redo<//>
            </div>`
          : null}
      </header>`;
    };

    /** The small palettes beside the main one: what the chosen row needs said before a tap. */
    const MakeOptions = () => {
      // The options are a few rows each: lying, they take one line on a desk too.
      const now = options.value, rowId = chosen.value, lying = true;
      if (tileOfRow(rowId) !== null)
        return html`<${TilePalette} label="Lay it by" groups=${optionGroup('lay', 'Lay it by', layRows(maker.FILL_REACHES))} value=${now.layBy} onChoose=${(id) => setOptions({ layBy: id })} lying=${lying} />`;
      const sideRows = sideRowsOf(made.value);
      const sideNow = sideRows.some((row) => row.id === now.side) ? now.side : sideRows[0].id;
      if (rowId === 'wall')
        return html`<${TilePalette} label="Which side" groups=${optionGroup('side', 'Which side', sideRows)} value=${sideNow} onChoose=${(id) => setOptions({ side: id })} lying=${lying} />
          <${TilePalette} label="What kind" groups=${optionGroup('kind', 'What kind', wallKindRows(maker.WALL_KINDS))} value=${now.wallKind} onChoose=${(id) => setOptions({ wallKind: id })} lying=${lying} />`;
      if (rowId === 'door')
        return html`<${TilePalette} label="Where the door stands" groups=${optionGroup('side', 'Side', [...sideRows, DOOR_FILLS_CELL])} value=${now.side === DOOR_FILLS_CELL.id ? now.side : sideNow} onChoose=${(id) => setOptions({ side: id })} lying=${lying} />`;
      if (rowId === 'name')
        return html`<${TextField} label="The room's name" value=${now.name} maxLength=${maker.LIMITS.LABEL_LENGTH} onInput=${(text) => setOptions({ name: text })} hint="Then tap the floor of a room" />`;
      const thing = THING_ROWS.find((row) => row.id === rowId);
      return html`<p class="mapmaker-note">${thing.hint}.</p>`;
    };

    /** What an alignment under way asks for, and a way out of it. */
    const CalibrationPanel = () => html`<section class="mapmaker-panel" aria-label="Aligning the picture">
      <h3>Align the picture</h3>
      <p class="mapmaker-note">${calibrationWords(calibration.value)}</p>
      <div class="mapmaker-group"><${Button} onClick=${cancelCalibration}>Leave the alignment<//></div>
    </section>`;

    /** The grid's shape and the background picture, in one panel that is shut until wanted so the palette keeps the room. */
    const GridAndPicture = () => {
      const art = made.value.art.find((row) => row.id === PICTURE_ID);
      return html`<${Disclosure} summary="Grid shape and background picture" open=${gridPanelOpen}>
        <div class="mapmaker-inner">
          <${TilePalette} label="Grid shape" groups=${optionGroup('grid', 'Grid shape', GRID_ROWS)} value=${tilingIdOf(made.value)} onChoose=${chooseGrid} lying=${true} />
          <${TextField} label="Picture address" value=${pictureAddress} onInput=${(text) => (pictureAddress.value = text)} hint="A path or an https address of a picture" />
          <div class="mapmaker-group">
            <${Button} disabled=${pictureAddress.value.trim() === ''} onClick=${() => placePicture(pictureAddress.value.trim())}>Lay the picture<//>
            <${Button} onClick=${placeSample}>Lay a sample picture<//>
          </div>
          ${art
            ? html`<div class="mapmaker-group">
                <${Button} variant="primary" onClick=${startCalibration}>Align it to the grid<//>
                <${Button} variant="quiet" onClick=${removePicture}>Take the picture away<//>
              </div>`
            : null}
          <p class="mapmaker-note">Aligning takes three pairs of taps: a spot you can recognise on the picture, then the cell it belongs on. The viewers in Play are sent no picture.</p>
        </div>
      <//>`;
    };

    const MapText = () => html`<${Disclosure} summary="The map as text">
      <div class="mapmaker-inner mapmaker-text">
        <p class="mapmaker-note">Copy this to keep the map. Paste a map here and use it to load one: it is checked first.</p>
        <${TextArea} label="The map as text" hideLabel rows=${6} value=${mapText} onInput=${(text) => (mapText.value = text)} />
        <div class="mapmaker-group">
          <${Button} onClick=${copyText}>Copy<//>
          <${Button} onClick=${usePastedText}>Use this text<//>
        </div>
      </div>
    <//>`;

    /** The palette of Make: lying along the bottom on a phone, its two groups side by side on a desk. */
    const Palette = () => html`<${TilePalette} class="mapmaker-palette" label="Paint with" groups=${makeGroups(maker.TILES)} value=${chosen.value} onChoose=${chooseRow} lying=${isPhone.value} />`;

    /** Make's controls. On a phone the palette comes first under the board, so both of its groups show without a scroll. */
    const MakeControls = () => html`<div class="mapmaker-inner">
      ${calibration.value ? html`<${CalibrationPanel} />` : null}
      <${Palette} /><${MakeOptions} /><${GridAndPicture} /><${MapText} />
    </div>`;

    /**
     * The acts the open door offers whoever is looking. The maker is offered them on the door as it is, holding every
     * key; a viewer on the door as they were sent it, from what they hold (viewerDoorChoices).
     */
    const doorChoices = (door) => {
      const map = play.value.map;
      if (looker.value === MAKER.id) return maker.doors.choices(map.doors.find((row) => row.id === door.id), { keys: keysOf(MAKER.id, map) });
      return viewerDoorChoices(door, lookerRow());
    };

    /**
     * What the open door offers whoever is looking, as they were sent it: each act, and inside a refused act's button
     * why not. A door only remembered offers nothing: the panel says how it was last seen.
     */
    const DoorPanel = () => {
      const door = doorsSentNow().find((row) => row.id === doorId.value);
      const remembered = door ? null : doorsRemembered().find((row) => row.id === doorId.value);
      const done = html`<div class="mapmaker-choice"><${Button} variant="quiet" onClick=${() => (doorId.value = null)}>Done<//></div>`;
      if (remembered) {
        const lastTitle = capitalised(doorName(remembered)) + ': last seen ' + maker.doors.STATES[remembered.state].label.toLowerCase();
        return html`<section class="mapmaker-panel mapmaker-door" aria-label=${lastTitle}>
          <h3>${lastTitle}</h3>
          <p class="mapmaker-note">${lookerRow().name} does not see this door now, so can do nothing to it from here.</p>
          ${done}
        </section>`;
      }
      if (!door) return html`<p class="mapmaker-note">Press a door on the board to open, shut, lock or unlock it.</p>`;
      const title = capitalised(doorName(door)) + ': ' + maker.doors.STATES[door.state].label;
      const whyWords = (choice) => (choice.canDo ? undefined : lookerRow().name + ' cannot ' + choice.label.toLowerCase() + ': ' + choice.why);
      return html`<section class="mapmaker-panel mapmaker-door" aria-label=${title}>
        <h3>${title}</h3>
        ${doorChoices(door).map((choice) => html`<div class="mapmaker-choice" key=${choice.act}>
          <${Button} variant=${choice.canDo ? 'primary' : 'default'} disabled=${!choice.canDo} sub=${whyWords(choice)} onClick=${() => actOnDoor(choice.act)}>${choice.label}<//>
        </div>`)}
        ${done}
      </section>`;
    };

    /** The lights the one looking is sent now, each with the maker's switch: the maker is sent every light. */
    const Lights = () => {
      const lights = viewNow().things.lights, viewer = VIEWERS.find((row) => row.id === looker.value);
      const heading = viewer ? 'The lights ' + viewer.name + ' sees' : "The maker's lights";
      const none = viewer ? viewer.name + ' sees no light now.' : 'This map has no lights: place some in Make.';
      const note = viewer
        ? 'Only the lights ' + viewer.name + ' sees now are listed; the maker may put them out or light them. Drag ' + viewer.name + ' to walk onto ground they see.'
        : 'Drag a light on the board to move it; drag a viewer to walk them onto ground they see.';
      return html`<section class="mapmaker-panel" aria-label=${heading}>
        <h3>${heading}</h3>
        ${lights.length === 0 ? html`<p class="mapmaker-note">${none}</p>` : null}
        ${lights.map((light) => html`<div class="mapmaker-light" key=${light.id}>
          <span>${capitalised(lightName(light))}: ${isLightOn(light) ? 'on' : 'out'}</span>
          <${Button} onClick=${() => switchLight(light.id)}>${(isLightOn(light) ? 'Put out ' : 'Light ') + lightName(light)}<//>
        </div>`)}
        <p class="mapmaker-note">${note}</p>
      </section>`;
    };

    /** How much the one looking sees, and how many bytes they were sent, in words: under the board, never scrolled away. */
    const Facts = () => {
      const now = play.value, viewer = VIEWERS.find((row) => row.id === looker.value);
      const byteCount = now.sent[looker.value].bytes.length;
      const sentWords = ' Sent ' + byteCount.toLocaleString('en') + ' bytes.';
      if (!viewer) return html`<p class="mapmaker-facts" data-seen=${now.map.w * now.map.h} data-bytes=${byteCount}>The maker sees all ${now.map.w * now.map.h} cells.${sentWords}</p>`;
      const seenCount = countMarked(now.seen[viewer.id]), rememberedCount = countMarked(knownOf(now.sent[viewer.id].view));
      return html`<p class="mapmaker-facts" data-seen=${seenCount} data-remembered=${rememberedCount} data-bytes=${byteCount}>${viewer.name} sees ${countWords(seenCount, 'cell')} now and remembers ${rememberedCount}.${sentWords}</p>`;
    };

    const Lookers = () => html`<${TilePalette} label="Who is looking" groups=${lookerGroups()} value=${looker.value} onChoose=${chooseLooker} lying=${isPhone.value} />`;

    /** Play's controls. On a phone what a press on the board brings (the door's acts) comes first, under the board. */
    const PlayControls = () => html`<div class="mapmaker-inner">
      ${isPhone.value
        ? html`<${DoorPanel} /><${Lookers} /><${Lights} />`
        : html`<${Lookers} /><${DoorPanel} /><${Lights} />`}
    </div>`;

    const Controls = () => html`<section class="mapmaker-controls" aria-label=${mode.value === 'make' ? 'Make the map' : 'Play on the map'}>
      <${ScrollPane} fill=${!isPhone.value} class="mapmaker-scroll" label=${mode.value === 'make' ? 'Make the map' : 'Play on the map'}>${mode.value === 'make' ? html`<${MakeControls} />` : html`<${PlayControls} />`}<//>
    </section>`;

    const Said = () => html`<p class="mapmaker-said" role="status" aria-live="polite">${said.value}</p>`;

    const view = html`<div class="mapmaker-show" data-phone=${computed(() => (isPhone.value ? 'true' : undefined))}>
      <${Bar} />
      <${Said} />
      <${Stage} />
      <${Controls} />
    </div>`;

    /** The window may have been narrowed to a phone's width, or widened from one: called once a frame. */
    const tick = () => {
      isPhone.value = window.innerWidth < PHONE_WIDTH;
    };

    /** A small handle for a script that checks the screen: what is shown, and where a cell is in the window. */
    const handle = {
      state: () => ({
        mode: mode.value,
        looker: looker.value,
        chosen: chosen.value,
        said: said.value,
        made: made.value,
        played: play.value.map,
        at: Object.fromEntries(VIEWERS.map((viewer) => [viewer.id, { ...play.value.at[viewer.id] }])),
        seen: Object.fromEntries(VIEWERS.map((viewer) => [viewer.id, Array.from(play.value.seen[viewer.id])])),
        remembered: Object.fromEntries(VIEWERS.map((viewer) => [viewer.id, knownOf(play.value.sent[viewer.id].view)])),
        bytes: Object.fromEntries(Object.keys(play.value.sent).map((id) => [id, play.value.sent[id].bytes.length])),
        door: doorId.value,
        grid: tilingIdOf(made.value),
        calibration: calibration.value ? { pairs: calibration.value.pairs.length, hasPending: calibration.value.pending !== null } : null,
      }),
      handed: () => {
        const shown = boardView.value;
        const cells = Array.from({ length: shown.board.w * shown.board.h }, (_unused, index) => {
          const terrain = shown.board.get(index % shown.board.w, Math.floor(index / shown.board.w));
          return terrain ? terrain.id : null;
        });
        const edges = shown.board.edges ? shown.board.edges.rows.map((row) => ({ x: row.x, y: row.y, side: row.side, blocksMove: row.blocksMove === true, blocksSight: row.blocksSight === true })) : [];
        return { w: shown.board.w, h: shown.board.h, tiling: shown.board.tiling || 'square', cells, edges, light: shown.light ? Array.from(shown.light) : null, pieces: shown.pieces.map((piece) => piece.id), glows: shown.glows.map((glow) => glow.id), regions: shown.regions.map((region) => ({ id: region.id, cells: region.cells.length })) };
      },
      clientOf: (point) => (boardHandle.current ? boardHandle.current.toClient(point) : null),
      sentBytes: (lookerId) => (play.value.sent[lookerId] ? Array.from(play.value.sent[lookerId].bytes) : null),
    };

    return { view, tick, handle };
  };

  /**
   * The screen that is open, for a page test or a console. Until the screen is opened each call answers null.
   * @example Kit.mapMakeShow.state().made.tiles[0] // 'wall'
   */
  Kit.mapMakeShow = {
    /**
     * What the screen shows now.
     * @returns {Object|null} { mode, looker, chosen, said, made, played, at, seen, remembered, bytes, door }: the made map, the
     *   map played on, by viewer id where each stands and what each sees now and remembers (one 0 or 1 a cell), and by looker
     *   id how many bytes each was sent
     */
    state: () => null,
    /**
     * What the board is handed now, as plain data: the terrain id of each cell (null where nothing is handed), the edges
     * on cell boundaries with what each stops, the light, and the ids of the pieces, pools of light and regions.
     * @returns {Object|null}
     */
    handed: () => null,
    /**
     * Where a point of the board is in the window, CSS pixels.
     * @param {{x: number, y: number}} _point   in cells; (3.5, 2.5) is the middle of cell (3, 2)
     * @returns {{x: number, y: number}|null}
     */
    clientOf: (_point) => null,
    /**
     * The bytes one looker was sent in Play, as numbers, so a check can compare two of them byte for byte.
     * @param {string} _lookerId   'maker', or a viewer's id
     * @returns {number[]|null}
     */
    sentBytes: (_lookerId) => null,
  };

  Kit.register({
    id: 'mapmaker',
    kind: 'workbench',
    name: 'Map maker',
    tagline: 'Paint ground, lay rooms, doors and lights, then play: each viewer sees only what their light and the doors let them',
    hook: 'Make, then play as two viewers',
    color: 0xc9b8ff,
    order: 994,
    theme: { tokens: { '--accent': '#c9b8ff', '--accent-ink': '#150f24', '--panel': 'rgba(18, 16, 26, 0.9)', '--line': 'rgba(201, 184, 255, 0.24)', '--ink': '#ece8f5', '--dim': '#a39cb6', '--radius': '9px', '--radius-lg': '13px' } },
    create(ctx) {
      ctx.scene.background = ctx.make.color(BACKDROP_COLOR);
      const show = createShow();
      ctx.ui.mount(show.view);
      Object.assign(Kit.mapMakeShow, { state: show.handle.state, handed: show.handle.handed, clientOf: show.handle.clientOf, sentBytes: show.handle.sentBytes });
      return { update: show.tick };
    },
  });
})();
