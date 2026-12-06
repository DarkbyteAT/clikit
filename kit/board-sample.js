/**
 * Kit board sample: one small scene that uses everything a 2D board can show, and the page-side sums a board leaves to its page.
 *
 * Owns:  "The Sunken Chapel" as plain data (ground, thin walls and doors, pieces of every kind, lights, a map
 *        picture, drawings), what each of its people is shown and may do (a game master sees it all with the
 *        players' view marked; a player gets a board cut down to what the party has seen), the answers to
 *        what a person asks of it (move, door, mark, erase, fog) and whether that person may ask it, a walking
 *        reach worked out on the ground its viewer is shown, the regions a game master may switch on (what
 *        each hero sees now, and what the players are shown), and a board of any size
 *        for measuring the cost of drawing.
 * Does not own: drawing or input (kit/ui/board.js), or a real table: nothing here is sent anywhere. This is
 *        the part a product writes for itself; it is in the kit so the board has something honest to show and
 *        to be measured on.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer compositions
 * @needs core space sight tabletop board-geometry board-picture
 */
(() => {
  /** What a cell holds, by map character: the shape Kit.tabletop gives terrain, with rows for water, boards and grass. */
  const TERRAIN = {
    '.': { id: 'floor', label: 'Floor', blocksSight: false, blocksMove: false, moveCost: 1 },
    '#': { id: 'wall', label: 'Wall', blocksSight: true, blocksMove: true, moveCost: 1 },
    '~': { id: 'rough', label: 'Rubble', blocksSight: false, blocksMove: false, moveCost: 2 },
    '+': { id: 'door', label: 'Door', blocksSight: true, blocksMove: true, moveCost: 1, isDoor: true },
    o: { id: 'pillar', label: 'Pillar', blocksSight: true, blocksMove: true, moveCost: 1 },
    c: { id: 'crate', label: 'Crate', blocksSight: false, blocksMove: true, moveCost: 1 },
    '*': { id: 'brazier', label: 'Brazier', blocksSight: false, blocksMove: true, moveCost: 1 },
    w: { id: 'water', label: 'Water', blocksSight: false, blocksMove: false, moveCost: 2 },
    p: { id: 'wood', label: 'Dais', blocksSight: false, blocksMove: false, moveCost: 1 },
    g: { id: 'grass', label: 'Grass', blocksSight: false, blocksMove: false, moveCost: 1 },
    b: { id: 'barrel', label: 'Barrel', blocksSight: false, blocksMove: true, moveCost: 1 },
    t: { id: 'table', label: 'Table', blocksSight: false, blocksMove: true, moveCost: 1 },
    W: { id: 'well', label: 'Well', blocksSight: false, blocksMove: true, moveCost: 1 },
    s: { id: 'statue', label: 'Statue', blocksSight: true, blocksMove: true, moveCost: 1 },
  };
  /** A door standing open, in a cell or on a boundary. */
  const OPEN_DOOR = { id: 'door-open', label: 'Open door', blocksSight: false, blocksMove: false, moveCost: 1, isDoor: true };
  const SHUT_DOOR = { label: 'Door', isDoor: true, blocksSight: true, blocksMove: true };
  const THIN_WALL = { label: 'Wall', blocksSight: true, blocksMove: true };
  /** A rail stops a step and not a look; a curtain stops a look and not a step. */
  const RAIL = { label: 'Rail', blocksSight: false, blocksMove: true };
  const CURTAIN = { label: 'Curtain', blocksSight: true, blocksMove: false };

  /** The chapel, one text row a map row: a walled garden, the nave with its dais, a vestry, a store, a flooded crypt, and the way in from the south. */
  const MAP_ROWS = [
    '##########################',
    '#gggggg#........#........#',
    '#gggggg#.o....o.#..c...s.#',
    '#ggg~gg+........#.....cc.#',
    '#gggggg#...pp...+........#',
    '#g~gWgg#.o.pp.o.#.tt.~~..#',
    '#gggggg#...*....#...~~~..#',
    '####+###........####+#####',
    '#bb....#.o....o.#........#',
    '#bc....#........#..wwww..#',
    '#......+........#.wwwwww.#',
    '#..*...#.o....o.#.wwwwww.#',
    '#......#........#..wwww..#',
    '#~~....###.++.###........#',
    '#~~~.....#....#......*...#',
    '#~~......#....#..........#',
    '##########....############',
    '##########....############',
  ];
  /** Thin walls and doors on cell boundaries: the crypt's screen with its gate, a rail before the dais, a curtain in the vestry. */
  const EDGE_ROWS = [
    ...[17, 18, 19, 21, 22, 23, 24].map((x) => ({ x, y: 13, side: 'north', ...THIN_WALL })),
    { x: 20, y: 13, side: 'north', ...SHUT_DOOR },
    ...[10, 13].map((x) => ({ x, y: 6, side: 'north', ...RAIL })),
    ...[1, 2, 3].map((y) => ({ x: 21, y, side: 'west', ...CURTAIN })),
  ];
  /** @typedef {{id: string, name: string, colour: string, isGm?: boolean, isSpectator?: boolean}} Person  someone at the table */
  /** The people at the table. Colours are theirs everywhere: ring, ruler, ping, cursor. @type {Person[]} */
  const PEOPLE = [
    { id: 'gm', name: 'Game master', colour: '#e8b65a', isGm: true },
    { id: 'ann', name: 'Ann', colour: '#4fd1c5' },
    { id: 'bob', name: 'Bob', colour: '#f6ad55' },
    { id: 'cy', name: 'Cy', colour: '#b794f4' },
    { id: 'di', name: 'Di', colour: '#7ddc8a' },
  ];
  const FOE_COLOUR = '#f0606d';
  /** How far a hero sees, in cells, and how far one walks in a turn, in the scene's units. */
  const SIGHT_CELLS = 7;
  const WALK_UNITS = 30;
  /** The middle of a cell, in cells from its corner: where a light a piece carries burns. */
  const HALF_CELL = 0.5;
  /** The brightness a game master is shown ground at that no player sees. */
  const GM_UNSEEN = 0.62;
  /** Where the party stood on its way in: what it saw from there is remembered. */
  const EARLIER_EYES = [{ x: 12, y: 16 }, { x: 5, y: 14 }, { x: 4, y: 10 }];
  /** A veil the game master lays by hand over the fog: this cell is shown to players, or kept from them, whatever they see. */
  const VEIL = { none: 0, shown: 1, kept: 2 };

  /** A mosaic set in the nave floor: an original picture, as an SVG address, so the map picture layer has something to draw. */
  const MOSAIC =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">' +
        '<circle cx="100" cy="100" r="96" fill="#2c2620" stroke="#8a744c" stroke-width="5"/>' +
        '<circle cx="100" cy="100" r="74" fill="none" stroke="#5f7f86" stroke-width="10" stroke-dasharray="14 7"/>' +
        '<g fill="#b8894a">' +
        [0, 45, 90, 135, 180, 225, 270, 315].map((turn) => '<path transform="rotate(' + turn + ' 100 100)" d="M100 34 L110 82 L100 100 L90 82 Z"/>').join('') +
        '</g>' +
        '<circle cx="100" cy="100" r="20" fill="#7b3f34" stroke="#d9b872" stroke-width="4"/>' +
        '<circle cx="100" cy="100" r="7" fill="#e6cf95"/>' +
        '</svg>'
    );

  /** The pieces: four heroes, and foes that between them are large, share a cell, lie fallen, fly, and hide. Bram and Tamsin stand on neighbouring cells, one above the other, so the board's own screen shows two name plates stacking, one above and one below. */
  const PIECES = [
    { id: 'wren', owner: 'ann', side: 'hero', x: 10, y: 9, name: 'Wren', figure: 'blade', colour: '#4fd1c5', states: ['turn'], bar: 0.9, barLabel: '27/30', facing: -Math.PI / 2 },
    { id: 'bram', owner: 'bob', side: 'hero', x: 12, y: 10, name: 'Bram', figure: 'shield', colour: '#f6ad55', bar: 0.32, barLabel: '12/38', badges: [{ id: 'poison', icon: '☠', label: 'poisoned', colour: '#3f7d3a' }] },
    { id: 'isolde', owner: 'cy', side: 'hero', x: 9, y: 11, name: 'Isolde', figure: 'staff', colour: '#b794f4', bar: 1, barLabel: '22/22', aura: { radius: 10, colour: '#b794f4' } },
    { id: 'tamsin', owner: 'di', side: 'hero', x: 12, y: 11, name: 'Tamsin', figure: 'bow', colour: '#7ddc8a', bar: 0.7, barLabel: '19/27' },
    { id: 'warden', owner: 'gm', side: 'foe', x: 11, y: 4, size: 2, name: 'Bone Warden', figure: 'skull', colour: FOE_COLOUR, bar: 0.8, states: ['foe'] },
    { id: 'rat-a', owner: 'gm', side: 'foe', x: 13, y: 7, name: 'Gnawer', figure: 'beast', colour: FOE_COLOUR, bar: 1, states: ['foe'] },
    { id: 'rat-b', owner: 'gm', side: 'foe', x: 13, y: 7, name: 'Gnawer', figure: 'beast', colour: FOE_COLOUR, bar: 0.3, states: ['foe'] },
    { id: 'bat', owner: 'gm', side: 'foe', x: 8, y: 8, name: 'Gloom Bat', figure: 'wing', colour: FOE_COLOUR, bar: 1, elevation: '+15', states: ['foe'] },
    { id: 'acolyte', owner: 'gm', side: 'foe', x: 14, y: 9, name: 'Acolyte', figure: 'flame', colour: FOE_COLOUR, states: ['foe', 'down'] },
    // The party saw the wisp in the store room before it drifted off: a player is told where it was, not where it is.
    { id: 'wisp', owner: 'gm', side: 'foe', x: 19, y: 4, name: 'Cinder Wisp', figure: 'flame', colour: FOE_COLOUR, bar: 1, lastSeen: { x: 5, y: 10 }, states: ['foe'] },
    { id: 'lurker', owner: 'gm', side: 'foe', x: 3, y: 9, name: 'Lurker', figure: 'eye', colour: FOE_COLOUR, bar: 1, states: ['foe', 'hidden'] },
    { id: 'hulk', owner: 'gm', side: 'foe', x: 20, y: 10, size: 2, name: 'Drowned Hulk', figure: 'beast', colour: FOE_COLOUR, bar: 1, states: ['foe'] },
  ];
  /** How bright the chapel is where no light reaches: it is lit by its own fires, and dark between them. */
  const AMBIENT = 0.5;
  const MOONLIGHT = '#86a8e8';
  const WISP_LIGHT = '#ff7a3c';
  /** The lights the page hands in: the lantern Bram carries, Isolde's spell, the moon over the garden, the wisp. The braziers of the map light themselves (their terrain look has a glow). */
  const GLOWS = [
    { id: 'lantern', x: 12.5, y: 10.5, radius: 5, flicker: true },
    { id: 'isolde', x: 9.5, y: 11.5, radius: 3, colour: '#a98cf0' },
    { id: 'moon', x: 3.5, y: 3.5, radius: 5.5, colour: MOONLIGHT },
    { id: 'wisp', x: 19.5, y: 4.5, radius: 3.2, colour: WISP_LIGHT, flicker: true },
  ];
  const MARKS = [
    { id: 'm-ring', owner: 'gm', colour: '#e8b65a', kind: 'circle', points: [{ x: 22.5, y: 3 }, { x: 24.2, y: 3 }] },
    { id: 'm-note', owner: 'gm', colour: '#e8b65a', kind: 'text', text: 'It wakes at the rail', points: [{ x: 8.3, y: 1.3 }] },
    { id: 'm-arrow', owner: 'ann', colour: '#4fd1c5', kind: 'stroke', width: 0.1, points: [{ x: 9.2, y: 9.2 }, { x: 8.9, y: 8 }, { x: 9.4, y: 6.9 }, { x: 10.3, y: 6.3 }] },
    { id: 'm-secret', owner: 'gm', colour: '#e8b65a', kind: 'box', layer: 'private', points: [{ x: 1.2, y: 8.2 }, { x: 5.8, y: 12.8 }] },
  ];

  /**
   * @typedef {Object} SampleScene   the whole table as plain data; every change makes a new one
   * @property {string} name
   * @property {string[]} rows              the map, a character a cell (see TERRAIN)
   * @property {Array<Object>} edges        Kit.edges rows
   * @property {string[]} openDoors         doors standing open: 'x,y' for a door cell, 'x,y,side' for one on a boundary
   * @property {Array<Object>} pieces       Piece rows, each with `owner` and `side` ('hero' or 'foe') beside what the board reads
   * @property {Array<Object>} marks
   * @property {Array<Object>} glows
   * @property {number} ambient            how bright ground is that no glow reaches, 0..1
   * @property {Array<Object>} art
   * @property {{unitsPerCell: number, unitName: string, rule: string}} scale
   * @property {number[]} explored          1 for each cell the party has ever seen
   * @property {number[]} veil              VEIL value a cell
   */

  /** The key a door is listed under while it stands open. */
  const doorKey = (door) => (door.side ? door.x + ',' + door.y + ',' + door.side : door.x + ',' + door.y);

  /**
   * The ground of a scene: a grid of terrain with its edges, doors open where the scene says so.
   * @param {SampleScene} scene
   * @returns {Object} a Kit.grid of Terrain with `edges` (a Kit.edges set)
   * @complexity O(cells + edges)
   */
  const boardOf = (scene) => {
    const open = new Set(scene.openDoors);
    const board = Kit.grid(scene.rows[0].length, scene.rows.length, {
      fill: (x, y) => {
        const terrain = TERRAIN[scene.rows[y][x]] || TERRAIN['#'];
        return terrain.isDoor && open.has(x + ',' + y) ? OPEN_DOOR : terrain;
      },
    });
    board.edges = Kit.edges(scene.edges.map((row) => (row.isDoor && open.has(doorKey(row)) ? { ...row, ...OPEN_DOOR } : row)));
    return board;
  };

  /** The cells seen from some eyes, as a mask. */
  const seenFrom = (board, eyes) => eyes.reduce((mask, eye) => Kit.sight.fov(board, eye.x, eye.y, { radius: SIGHT_CELLS, blocks: (terrain) => terrain.blocksSight, into: mask, edges: board.edges }), new Uint8Array(board.w * board.h));

  /** The heroes of a scene: the party's eyes. */
  const heroesOf = (scene) => scene.pieces.filter((piece) => piece.side === 'hero');

  /**
   * A scene with the party's memory brought up to date: every cell seen now is remembered.
   * @param {SampleScene} scene
   * @returns {SampleScene}
   */
  const remembered = (scene) => {
    const seen = seenFrom(boardOf(scene), heroesOf(scene));
    return { ...scene, explored: scene.explored.map((was, index) => (was || seen[index] ? 1 : 0)) };
  };

  /**
   * The sample scene as it starts.
   * @returns {SampleScene}
   */
  const scene = () => {
    const start = {
      name: 'The Sunken Chapel', rows: MAP_ROWS, edges: EDGE_ROWS, openDoors: ['16,4', '11,13', '12,13'], pieces: PIECES, marks: MARKS, glows: GLOWS, ambient: AMBIENT,
      art: [{ id: 'mosaic', src: MOSAIC, x: 9.5, y: 8.5, w: 5, h: 5, opacity: 0.6 }],
      scale: { unitsPerCell: 5, unitName: 'ft', rule: 'alternating' },
      explored: Array.from({ length: MAP_ROWS.length * MAP_ROWS[0].length }, () => 0), veil: Array.from({ length: MAP_ROWS.length * MAP_ROWS[0].length }, () => VEIL.none),
    };
    const earlier = seenFrom(boardOf(start), EARLIER_EYES);
    return remembered({ ...start, explored: Array.from(earlier) });
  };

  /**
   * A person of the table by id; someone unknown is a spectator.
   * @param {string} viewerId
   * @returns {Person}
   * @complexity O(people)
   */
  const personOf = (viewerId) => PEOPLE.find((person) => person.id === viewerId) || { id: viewerId, name: 'Spectator', colour: '#9aa6cf', isSpectator: true };

  /**
   * How brightly each cell is drawn for a person: a player gets what the party sees, dimmed memory, and nothing
   * else; a game master gets everything, with what no player sees dimmed. The game master's veil overrides both
   * for players.
   * @param {SampleScene} scene
   * @param {string} viewerId
   * @returns {number[]} brightness 0..1 a cell, as Kit.tabletop.lightLevels gives it: 32-bit floats, so a
   *   remembered cell holds Math.fround(LIGHT.dimmed)
   * @complexity O(heroes x sight^2 + cells)
   */
  const lightFor = (scene, viewerId) => {
    const { LIGHT } = Kit.boardPicture;
    const seen = seenFrom(boardOf(scene), heroesOf(scene));
    // The veil is laid over what the party sees and remembers; the tabletop's own rule then says how bright each is.
    const isKept = (index) => scene.veil[index] === VEIL.kept;
    const inView = Uint8Array.from(scene.explored, (_wasSeen, index) => ((seen[index] === 1 || scene.veil[index] === VEIL.shown) && !isKept(index) ? 1 : 0));
    const explored = Uint8Array.from(scene.explored, (wasSeen, index) => (wasSeen && !isKept(index) ? 1 : 0));
    const levels = { inView: LIGHT.lit, remembered: LIGHT.dimmed, unseen: LIGHT.dark, gmUnseen: GM_UNSEEN };
    return Array.from(Kit.tabletop.lightLevels(inView, explored, personOf(viewerId).isGm === true, levels));
  };

  /**
   * What a person may do on this table. The board asks nothing more than this.
   * @param {SampleScene} scene
   * @param {string} viewerId
   * @returns {Object} Capabilities for Kit.ui.Board
   * @complexity O(pieces)
   */
  const capabilitiesFor = (scene, viewerId) => {
    const person = personOf(viewerId);
    if (person.isGm) return { movePieces: 'all', draw: true, erase: 'all', clearAll: true, ping: true, pingPullsView: true, toggleDoors: true, paintFog: true, placeTemplates: true };
    if (person.isSpectator) return {};
    return { movePieces: scene.pieces.filter((piece) => piece.owner === viewerId).map((piece) => piece.id), draw: true, erase: 'own', ping: true, toggleDoors: true, placeTemplates: true };
  };

  /**
   * Everything one person's board is handed. For a player it is cut (Kit.boardPicture.cut): no ground, wall,
   * door or piece of what the party has not seen is in it, a creature on ground that is only remembered is left
   * out, hidden pieces of others are left out, a foe's health is not told, and private marks of others are not
   * sent. A creature seen before and out of sight now is added where it was last seen, as `remembered`.
   * @param {SampleScene} scene
   * @param {string} viewerId
   * @returns {{board: Object, light: number[], pieces: Array<Object>, marks: Array<Object>, glows: Array<Object>, art: Array<Object>, scale: Object, can: Object, viewer: string}}
   * @complexity O(cells + pieces + marks x their points), on top of lightFor
   */
  const viewFor = (scene, viewerId) => {
    const board = boardOf(scene), light = lightFor(scene, viewerId), can = capabilitiesFor(scene, viewerId);
    const shared = { art: scene.art, scale: scene.scale, ambient: scene.ambient, can, viewer: viewerId };
    if (personOf(viewerId).isGm) return { board, light, pieces: scene.pieces, marks: scene.marks, glows: scene.glows, ...shared };
    const { LIGHT, cut, lightAt } = Kit.boardPicture;
    const isOwn = (piece) => piece.owner === viewerId;
    const isOnSeenGround = (point) => lightAt(board, light, Math.floor(point.x), Math.floor(point.y)) > LIGHT.dark;
    // A hidden piece is told only to its owner, and a foe's health to nobody; the cut then keeps what is in sight.
    const tellable = scene.pieces.filter((piece) => isOwn(piece) || !(piece.states || []).includes('hidden')).map((piece) => (piece.side === 'foe' ? { ...piece, bar: null } : piece));
    const seen = cut({ board, light, pieces: tellable }, { keeps: isOwn });
    const inSight = new Set(seen.pieces.map((piece) => piece.id));
    // A creature out of sight that was seen before is sent as it was then: where it stood, in the `remembered`
    // state, and nothing of where it is now. One that is hidden was never seen, so it is not sent at all.
    const isRecalled = (piece) => !inSight.has(piece.id) && !!piece.lastSeen && isOnSeenGround(piece.lastSeen);
    const recalled = tellable.filter(isRecalled).map((piece) => ({ id: piece.id, owner: piece.owner, side: piece.side, name: piece.name, figure: piece.figure, colour: piece.colour, size: piece.size, x: piece.lastSeen.x, y: piece.lastSeen.y, bar: null, states: [...(piece.states || []).filter((id) => id === 'foe'), 'remembered'] }));
    return {
      board: seen.board, light: seen.light, pieces: [...seen.pieces, ...recalled],
      // A drawing is sent when it is the viewer's own, or is not private and touches ground the viewer has seen.
      marks: scene.marks.filter((mark) => mark.owner === viewerId || (mark.layer !== 'private' && mark.points.some(isOnSeenGround))),
      glows: scene.glows.filter((glow) => lightAt(board, light, Math.floor(glow.x), Math.floor(glow.y)) > LIGHT.dark),
      ...shared,
    };
  };

  /** The switch for what the players are shown, among the switches for what each hero sees. */
  const PLAYERS_SWITCH = 'players';
  /** The look of each hero's region, in the order of the scene's heroes, and of the players' region: the last has no hatching, so each hero's shows over it. */
  const SIGHT_LOOKS = { heroes: ['first', 'second', 'third', 'fourth'], players: 'fifth' };

  /**
   * The switches a game master has for showing who sees what: one a hero, then one for what the players are
   * shown. Each names the look its region is drawn with, so a page can draw the switch to match.
   * @param {SampleScene} scene
   * @returns {Array<{id: string, label: string, look: string, says: string}>} `label` is the switch's word, `says` the label of its region on the board
   * @complexity O(pieces)
   */
  const sightSwitches = (scene) => [
    ...heroesOf(scene).map((hero, index) => ({ id: hero.id, label: hero.name, look: SIGHT_LOOKS.heroes[index % SIGHT_LOOKS.heroes.length], says: hero.name + ' sees' })),
    { id: PLAYERS_SWITCH, label: 'Players', look: SIGHT_LOOKS.players, says: 'Players see' },
  ];

  /**
   * The regions one person's board is handed. A game master gets one for each switch that is on: the cells a
   * hero sees now (from where it stands, whatever the veil says), or the cells the players are shown now (the
   * party's sight with the veil laid over it; not what they only remember). Anyone else gets none, whatever is
   * switched on: a board draws every region it is handed, on seen ground and unseen, so who may have one is
   * decided here.
   * @param {SampleScene} scene
   * @param {string} viewerId
   * @param {string[]} [shown]  ids of sightSwitches that are on
   * @returns {Array<{id: string, cells: Array<{x: number, y: number}>, look: string, label: string}>} the
   *   players' region first, so each hero's is drawn over it
   * @complexity O(switches on x sight^2 + cells)
   */
  const regionsFor = (scene, viewerId, shown = []) => {
    if (personOf(viewerId).isGm !== true) return [];
    const board = boardOf(scene), { LIGHT } = Kit.boardPicture;
    const cellsOf = (isIn) =>
      Array.from({ length: board.w * board.h }, (_unused, index) => index)
        .filter(isIn)
        .map((index) => ({ x: index % board.w, y: Math.floor(index / board.w) }));
    const masks = {
      hero: (id) => {
        const seen = seenFrom(board, heroesOf(scene).filter((hero) => hero.id === id));
        return (index) => seen[index] === 1;
      },
      players: () => {
        // Every player is shown the same ground: the first of them stands for all.
        const light = lightFor(scene, PEOPLE.find((person) => person.isGm !== true).id);
        return (index) => Math.fround(light[index]) >= Math.fround(LIGHT.lit);
      },
    };
    const on = sightSwitches(scene).filter((row) => shown.includes(row.id));
    const rows = on.map((row) => ({ id: 'sees-' + row.id, cells: cellsOf(row.id === PLAYERS_SWITCH ? masks.players() : masks.hero(row.id)), look: row.look, label: row.says }));
    return [...rows.filter((row) => row.id === 'sees-' + PLAYERS_SWITCH), ...rows.filter((row) => row.id !== 'sees-' + PLAYERS_SWITCH)];
  };

  /**
   * Where a piece can walk this turn and what each cell costs: the reach data a board draws and reads back
   * when the piece is dragged. The walk is Kit.measure.reach on the ground handed in, counted by the scale's
   * rule: rough ground and water cost double, and a step never cuts a corner or crosses a wall, a rail or a
   * shut door. Hand it the board its viewer is shown (`viewFor(...).board`, or use `reachOf`): a cell that
   * board does not hold cannot be walked, so nothing of unseen ground is in the answer.
   * @param {{w: number, h: number, get: function(number, number): *, edges?: Object|null}} board  from boardOf, or a cut board
   * @param {Object} piece            the piece that walks
   * @param {{unitsPerCell: number, rule?: string}} scale
   * @param {number} [budget=WALK_UNITS]  how far it may go, in the scale's units
   * @returns {{pieceId: string, budget: number, cells: Array<{x: number, y: number, cost: number}>}} cost in the
   *   scale's units, whole cells rounded down (5-10-5 counts one and a half cells as one)
   * @complexity O(cells of the board) to lay the ground out as a grid, then Kit.measure.reach: O(n log n) for n cells in reach
   */
  const reachFor = (board, piece, scale, budget = WALK_UNITS) => {
    const ground = Kit.grid(board.w, board.h, { fill: (x, y) => board.get(x, y) });
    const walked = Kit.measure.reach(ground, { x: piece.x, y: piece.y }, {
      passable: (terrain) => !!terrain && !terrain.blocksMove,
      costOf: (terrain) => terrain.moveCost,
      budget: budget / scale.unitsPerCell,
      rule: scale.rule,
      edges: board.edges || undefined,
    });
    return { pieceId: piece.id, budget, cells: walked.map((cell) => ({ x: cell.x, y: cell.y, cost: Math.floor(cell.cost) * scale.unitsPerCell })) };
  };

  /**
   * The reach of a piece as one person may be told it: worked out on the board that person is shown, so no
   * cell they have not seen is in it, and null when the piece is not theirs to move or is not on their board.
   * @param {SampleScene} scene
   * @param {string} viewerId
   * @param {string|null} pieceId
   * @param {number} [budget=WALK_UNITS]  in the scale's units
   * @returns {{pieceId: string, budget: number, cells: Array<{x: number, y: number, cost: number}>}|null}
   * @complexity viewFor, then reachFor
   */
  const reachOf = (scene, viewerId, pieceId, budget = WALK_UNITS) => {
    const shown = viewFor(scene, viewerId);
    const piece = shown.pieces.find((candidate) => candidate.id === pieceId);
    return piece && Kit.boardGeometry.mayMove(shown.can, piece.id) ? reachFor(shown.board, piece, shown.scale, budget) : null;
  };

  /** The most steps a sample walk is followed back for: more than any reach holds, so a walk that cannot be found ends. */
  const MOST_PATH_STEPS = 64;

  /**
   * A walk for one person's chosen piece, as a page hands it to the board: the way to the farthest cell a Dash reaches, one cell a step, each cell
   * saying whether it is past what a plain walk spends, and the words for the whole walk ("30 ft, 5 ft left", or how far past it runs). Found by going
   * back from that cell, a step at a time, to the cheapest neighbour in the reach that is no dearer, by a side before a corner, so it stays on ground the reach holds.
   * @param {SampleScene} scene
   * @param {string} viewerId
   * @param {string|null} pieceId
   * @returns {{piece: string, cells: Array<{x: number, y: number, isOverBudget: boolean}>, label: string}|null}  null for a piece that is not theirs to move
   * @complexity reachOf, then O(steps)
   */
  const pathFor = (scene, viewerId, pieceId) => {
    const far = reachOf(scene, viewerId, pieceId, WALK_UNITS * DASH_WALKS);
    if (!far || !far.cells.length) return null;
    const piece = viewFor(scene, viewerId).pieces.find((candidate) => candidate.id === pieceId);
    const costs = new Map(far.cells.map((cell) => [cell.x + ',' + cell.y, cell.cost]));
    const farthest = far.cells.reduce((best, cell) => (cell.cost > best.cost ? cell : best), far.cells[0]);
    const start = { x: piece.x, y: piece.y };
    const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]], corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const way = [{ x: farthest.x, y: farthest.y }];
    const seen = new Set([farthest.x + ',' + farthest.y]);
    while (way.length <= MOST_PATH_STEPS && (way[way.length - 1].x !== start.x || way[way.length - 1].y !== start.y)) {
      const here = way[way.length - 1], hereCost = costs.get(here.x + ',' + here.y);
      const next = [...sides, ...corners].map(([dx, dy]) => ({ x: here.x + dx, y: here.y + dy })).find((cell) => {
        const cost = costs.get(cell.x + ',' + cell.y);
        return cost !== undefined && cost <= hereCost && !seen.has(cell.x + ',' + cell.y) && (cost < hereCost || (cell.x === start.x && cell.y === start.y));
      });
      if (!next) break;
      seen.add(next.x + ',' + next.y);
      way.push(next);
    }
    if (way[way.length - 1].x !== start.x || way[way.length - 1].y !== start.y) way.push(start);
    const cells = way.reverse().map((cell) => ({ x: cell.x, y: cell.y, isOverBudget: (costs.get(cell.x + ',' + cell.y) || 0) > WALK_UNITS }));
    const over = farthest.cost - WALK_UNITS;
    return { piece: piece.id, cells, label: farthest.cost + ' ft, ' + (over > 0 ? over + ' ft too far' : -over + ' ft left') };
  };

  /** How far the sample's bow reaches: a plain shot and a long one, in cells. */
  const RANGE_CELLS = { plain: 4, long: 8 };
  /** How many walks a Dash gives: a Dash band is the ground a piece reaches by spending its action to walk as far again. */
  const DASH_WALKS = 2;

  /**
   * The ground one piece covers, as the areas a board draws, for one person: the band of ground a Dash
   * adds to the walk (kind move, a tier of could, round the walk, which a board already draws from the reach its overlays hold: `within: 'reach'`), and a bow's plain range (kind reach) with the long range round it (could).
   * Worked out on the board that person is shown, so no cell they have not seen is in any area. Nothing for a piece that is not theirs to move.
   * @param {SampleScene} scene
   * @param {string} viewerId
   * @param {string|null} pieceId
   * @returns {Array<{id: string, cells: Array<{x: number, y: number}>, kind: string, tier?: string, within?: string}>}
   * @complexity two reaches and one pass over the board: O(cells of the board)
   */
  const areasFor = (scene, viewerId, pieceId) => {
    const walk = reachOf(scene, viewerId, pieceId, WALK_UNITS);
    if (!walk) return [];
    const shown = viewFor(scene, viewerId);
    const piece = shown.pieces.find((candidate) => candidate.id === pieceId);
    const dash = reachOf(scene, viewerId, pieceId, WALK_UNITS * DASH_WALKS);
    const within = (radius) => {
      const cells = [];
      for (let y = 0; y < shown.board.h; y++) for (let x = 0; x < shown.board.w; x++) {
        const isNear = Math.hypot(x - piece.x, y - piece.y) <= radius;
        if (isNear && shown.board.get(x, y) && Kit.boardPicture.isSeen(shown.board, shown.light, x, y)) cells.push({ x, y });
      }
      return cells;
    };
    return [
      { id: 'dash', cells: dash.cells, kind: 'move', tier: 'could', within: 'reach' },
      { id: 'range', cells: within(RANGE_CELLS.plain), kind: 'reach' },
      { id: 'long-range', cells: within(RANGE_CELLS.long), kind: 'reach', tier: 'could', within: 'range' },
    ];
  };

  /**
   * The veils a person's board is handed: for a game master with the players' switch on, the ground the players are not shown, laid in the
   * game master's hue. Anyone else gets none: a board draws every cell of a veil it is handed, so who may have one is decided here.
   * @param {SampleScene} scene
   * @param {string} viewerId
   * @param {string[]} [shown]  ids of sightSwitches that are on
   * @returns {Array<{id: string, cells: Array<{x: number, y: number}>}>}
   * @complexity O(cells of the board)
   */
  const veilsFor = (scene, viewerId, shown = []) => {
    if (personOf(viewerId).isGm !== true || !shown.includes(PLAYERS_SWITCH)) return [];
    const board = boardOf(scene);
    const light = lightFor(scene, PEOPLE.find((person) => person.isGm !== true).id);
    const cells = [];
    for (let y = 0; y < board.h; y++) for (let x = 0; x < board.w; x++) if (Math.fround(light[y * board.w + x]) < Math.fround(Kit.boardPicture.LIGHT.lit)) cells.push({ x, y });
    return [{ id: 'players-dark', cells }];
  };

  /**
   * May this person ask this of the table? A board's word is a request: the page checks it against what the
   * person may do before it answers, whatever their board let them try. One row an intent type that changes
   * the table; a type with no row changes nothing shared (choosing a piece, moving the view) and is allowed.
   * @type {Object<string, function(Object, Object): boolean>}  (capabilities, intent) -> allowed?
   */
  const ASKS = {
    pieceMoved: (can, intent) => Kit.boardGeometry.mayMove(can, intent.id),
    doorToggled: (can) => can.toggleDoors === true,
    markAdded: (can) => can.draw === true,
    marksErased: (can) => can.erase === 'own' || can.erase === 'all',
    fogPainted: (can) => can.paintFog === true,
    pinged: (can) => can.ping === true,
    templatePlaced: (can) => can.placeTemplates === true,
  };

  /**
   * May this person ask this of the table? See ASKS.
   * @param {SampleScene} scene
   * @param {string} viewerId
   * @param {{type: string, id?: string}} intent   as the board reports it
   * @returns {boolean}
   * @complexity O(pieces): capabilitiesFor
   */
  const allows = (scene, viewerId, intent) => !Kit.boardGeometry.isRow(ASKS, intent.type) || ASKS[intent.type](capabilitiesFor(scene, viewerId), intent);

  /**
   * The scene after a piece is moved, with the party's memory brought up to date. The page checks again who
   * may move what: a board's word is a request, and a piece that is not this person's to move stays put.
   * @param {SampleScene} scene
   * @param {string} id
   * @param {{x: number, y: number}} to  the cell its top left corner goes to
   * @param {string} viewerId            who asks
   * @returns {SampleScene} the same scene when they may not
   * @complexity O(pieces + glows), then the party's sight again: O(heroes x sight^2 + cells)
   */
  const moved = (scene, id, to, viewerId) => {
    if (!allows(scene, viewerId, { type: 'pieceMoved', id })) return scene;
    const pieces = scene.pieces.map((piece) => (piece.id === id ? { ...piece, x: to.x, y: to.y } : piece));
    const glows = scene.glows.map((glow) => (glow.id === id ? { ...glow, x: to.x + HALF_CELL, y: to.y + HALF_CELL } : glow));
    return remembered({ ...scene, pieces, glows });
  };

  /**
   * The scene after a door is opened or shut.
   * @param {SampleScene} scene
   * @param {{x: number, y: number, side: string|null, isOpen: boolean}} door  as the board reports it; isOpen is how it stood
   * @returns {SampleScene}
   * @complexity O(open doors), then the party's sight again: O(heroes x sight^2 + cells)
   */
  const doorToggled = (scene, door) => {
    const key = doorKey(door);
    const openDoors = door.isOpen ? scene.openDoors.filter((open) => open !== key) : [...scene.openDoors, key];
    return remembered({ ...scene, openDoors });
  };

  /**
   * The scene with a mark added, given an id and its owner.
   * @param {SampleScene} scene
   * @param {Object} mark     as the board reports it
   * @param {string} owner
   * @returns {SampleScene}
   */
  const marked = (scene, mark, owner) => ({ ...scene, marks: [...scene.marks, { ...mark, id: 'm-' + owner + '-' + (scene.marks.length + 1) + '-' + Math.round(mark.points[0].x * 100), owner }] });

  /**
   * The scene without some marks. The page checks again who may erase what: a board's word is a request.
   * @param {SampleScene} scene
   * @param {string[]} ids
   * @param {string} viewerId
   * @returns {SampleScene}
   * @complexity O(marks x ids)
   */
  const erased = (scene, ids, viewerId) => {
    const allowed = Kit.boardGeometry.erasable(scene.marks, capabilitiesFor(scene, viewerId), viewerId).map((mark) => mark.id);
    return { ...scene, marks: scene.marks.filter((mark) => !(ids.includes(mark.id) && allowed.includes(mark.id))) };
  };

  /**
   * The scene after the game master paints the veil: cells shown to players, or kept from them.
   * @param {SampleScene} scene
   * @param {Array<{x: number, y: number}>} cells
   * @param {boolean} reveal  true shows them, false keeps them
   * @returns {SampleScene}
   * @complexity O(cells of the board + cells painted)
   */
  const veiled = (scene, cells, reveal) => {
    const width = scene.rows[0].length, painted = new Set(cells.map((cell) => cell.y * width + cell.x));
    return { ...scene, veil: scene.veil.map((value, index) => (painted.has(index) ? (reveal ? VEIL.shown : VEIL.kept) : value)) };
  };

  /** The large board: a pillar and a piece every so many cells, and rubble on one cell in eleven, scattered by a fixed rule so every run draws the same board. */
  const LARGE_SPACING = { pillar: 8, piece: 6, roughX: 7, roughY: 13, roughEvery: 11 };
  /** The bars of the largest board's pieces step through tenths, seven at a time, so neighbours differ. */
  const LARGE_BARS = { steps: 10, stride: 7 };
  /**
   * The light of the large board, by the sum of a cell's column and row: past `darkFromShare` of a side it is
   * never seen (a dark corner), and of every `bandEvery` diagonals the first `bandWidth` are only remembered.
   */
  const LARGE_LIGHT = { darkFromShare: 1.6, bandEvery: 40, bandWidth: 8 };
  /** The lights of the large board: one at every ninth piece, reaching four cells. */
  const LARGE_GLOWS = { everyPieces: 9, radius: 4 };
  /** Where the first piece of the large board stands, cells from its corner. */
  const LARGE_FIRST = 3;
  /**
   * The regions of the large board: three discs that lie over each other, each with its centre and its radius
   * as shares of the board's side. At 128 a side they hold about 4,400, 5,800 and 3,300 cells with stepped
   * edges all round: what drawing several large regions costs is measured on these.
   */
  const LARGE_REGIONS = [
    { id: 'north', label: 'North watch', centre: { x: 0.36, y: 0.34 }, radius: 0.29 },
    { id: 'east', label: 'East watch', centre: { x: 0.6, y: 0.5 }, radius: 0.34 },
    { id: 'south', label: 'South watch', centre: { x: 0.4, y: 0.68 }, radius: 0.25 },
  ];

  /**
   * A square board of any size, with rough ground, pillars and a piece every few cells, for measuring what
   * drawing costs. The largest a tabletop allows is 128 a side.
   * @param {number} [side=128]  cells a side
   * @returns {{board: Object, pieces: Array<Object>, light: number[], glows: Array<Object>, scale: Object, regions: Array<{id: string, cells: Array<{x: number, y: number}>, label: string}>}}
   *   `regions` is not something every board is handed: a page hands it in when it measures what regions cost
   * @complexity O(side^2)
   */
  const large = (side = 128) => {
    const isRim = (x, y) => x === 0 || y === 0 || x === side - 1 || y === side - 1;
    const terrainAt = (x, y) => {
      if (isRim(x, y)) return TERRAIN['#'];
      if (x % LARGE_SPACING.pillar === 0 && y % LARGE_SPACING.pillar === 0) return TERRAIN.o;
      return (x * LARGE_SPACING.roughX + y * LARGE_SPACING.roughY) % LARGE_SPACING.roughEvery === 0 ? TERRAIN['~'] : TERRAIN['.'];
    };
    const board = Kit.grid(side, side, { fill: terrainAt });
    board.edges = Kit.edges([]);
    const places = [];
    for (let y = LARGE_FIRST; y < side - 1; y += LARGE_SPACING.piece) for (let x = LARGE_FIRST; x < side - 1; x += LARGE_SPACING.piece) places.push({ x, y });
    const figures = Object.keys(Kit.boardPicture.FIGURES);
    const pieces = places.map((place, index) => ({ id: 'p' + index, x: place.x, y: place.y, name: 'Piece ' + (index + 1), figure: figures[index % figures.length], colour: PEOPLE[index % PEOPLE.length].colour, bar: ((index * LARGE_BARS.stride) % LARGE_BARS.steps) / LARGE_BARS.steps }));
    // A band of dimmed ground and a dark corner, so fog is part of what is measured.
    const { LIGHT } = Kit.boardPicture;
    const light = Array.from({ length: side * side }, (_unused, index) => {
      const diagonal = (index % side) + Math.floor(index / side);
      if (diagonal > side * LARGE_LIGHT.darkFromShare) return LIGHT.dark;
      return diagonal % LARGE_LIGHT.bandEvery < LARGE_LIGHT.bandWidth ? LIGHT.dimmed : LIGHT.lit;
    });
    const glows = places.filter((_place, index) => index % LARGE_GLOWS.everyPieces === 0).map((place, index) => ({ id: 'g' + index, x: place.x + HALF_CELL, y: place.y + HALF_CELL, radius: LARGE_GLOWS.radius, flicker: true }));
    const everyCell = Array.from({ length: side * side }, (_unused, index) => ({ x: index % side, y: Math.floor(index / side) }));
    const regions = LARGE_REGIONS.map((row) => ({
      id: row.id,
      label: row.label,
      cells: everyCell.filter((cell) => Math.hypot(cell.x + HALF_CELL - row.centre.x * side, cell.y + HALF_CELL - row.centre.y * side) <= row.radius * side),
    }));
    return { board, pieces, light, glows, scale: { unitsPerCell: 5, unitName: 'ft', rule: 'alternating' }, regions };
  };

  Kit.boardSample = { TERRAIN, PEOPLE, VEIL, WALK_UNITS, ASKS, scene, boardOf, lightFor, capabilitiesFor, viewFor, regionsFor, sightSwitches, reachFor, reachOf, pathFor, areasFor, veilsFor, RANGE_CELLS, allows, personOf, moved, doorToggled, marked, erased, veiled, large };
})();
