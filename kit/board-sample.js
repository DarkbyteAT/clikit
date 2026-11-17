/**
 * Kit board sample: one small scene that uses everything a 2D board can show, and the page-side sums a board leaves to its page.
 *
 * Owns:  "The Sunken Chapel" as plain data (ground, thin walls and doors, pieces of every kind, lights, a map
 *        picture, drawings), what each of its people is shown and may do (a game master sees it all with the
 *        players' view marked; a player gets a board cut down to what the party has seen), the answers to
 *        what a person asks of it (move, door, mark, erase, fog), a walking reach, and a board of any size
 *        for measuring the cost of drawing.
 * Does not own: drawing or input (kit/ui/board.js), or a real table: nothing here is sent anywhere. This is
 *        the part a product writes for itself; it is in the kit so the board has something honest to show and
 *        to be measured on.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer compositions
 * @needs core space sight board-geometry board-picture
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

  /** The pieces: four heroes, and foes that between them are large, share a cell, lie fallen, fly, and hide. */
  const PIECES = [
    { id: 'wren', owner: 'ann', side: 'hero', x: 10, y: 9, name: 'Wren', figure: 'blade', colour: '#4fd1c5', states: ['turn'], bar: 0.9, barLabel: '27/30', facing: -Math.PI / 2 },
    { id: 'bram', owner: 'bob', side: 'hero', x: 12, y: 10, name: 'Bram', figure: 'shield', colour: '#f6ad55', bar: 0.32, barLabel: '12/38', badges: [{ id: 'poison', icon: '☠', label: 'poisoned', colour: '#3f7d3a' }] },
    { id: 'isolde', owner: 'cy', side: 'hero', x: 9, y: 11, name: 'Isolde', figure: 'staff', colour: '#b794f4', bar: 1, barLabel: '22/22', aura: { radius: 10, colour: '#b794f4' } },
    { id: 'tamsin', owner: 'di', side: 'hero', x: 13, y: 12, name: 'Tamsin', figure: 'bow', colour: '#7ddc8a', bar: 0.7, barLabel: '19/27' },
    { id: 'warden', owner: 'gm', side: 'foe', x: 11, y: 4, size: 2, name: 'Bone Warden', figure: 'skull', colour: FOE_COLOUR, bar: 0.8, states: ['targeted'] },
    { id: 'rat-a', owner: 'gm', side: 'foe', x: 13, y: 7, name: 'Gnawer', figure: 'beast', colour: FOE_COLOUR, bar: 1 },
    { id: 'rat-b', owner: 'gm', side: 'foe', x: 13, y: 7, name: 'Gnawer', figure: 'beast', colour: FOE_COLOUR, bar: 0.3 },
    { id: 'bat', owner: 'gm', side: 'foe', x: 8, y: 8, name: 'Gloom Bat', figure: 'wing', colour: FOE_COLOUR, bar: 1, elevation: '+15' },
    { id: 'acolyte', owner: 'gm', side: 'foe', x: 14, y: 9, name: 'Acolyte', figure: 'flame', colour: FOE_COLOUR, states: ['down'] },
    // The party saw the wisp in the store room before it drifted off: a player is told where it was, not where it is.
    { id: 'wisp', owner: 'gm', side: 'foe', x: 19, y: 4, name: 'Cinder Wisp', figure: 'flame', colour: FOE_COLOUR, bar: 1, lastSeen: { x: 5, y: 10 } },
    { id: 'lurker', owner: 'gm', side: 'foe', x: 3, y: 9, name: 'Lurker', figure: 'eye', colour: FOE_COLOUR, bar: 1, states: ['hidden'] },
    { id: 'hulk', owner: 'gm', side: 'foe', x: 20, y: 10, size: 2, name: 'Drowned Hulk', figure: 'beast', colour: FOE_COLOUR, bar: 1 },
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
   * @returns {number[]} brightness 0..1 a cell
   * @complexity O(heroes x sight^2 + cells)
   */
  const lightFor = (scene, viewerId) => {
    const { LIGHT } = Kit.boardPicture;
    const seen = seenFrom(boardOf(scene), heroesOf(scene));
    const isGm = personOf(viewerId).isGm === true;
    return scene.explored.map((wasSeen, index) => {
      const isShown = (seen[index] === 1 || scene.veil[index] === VEIL.shown) && scene.veil[index] !== VEIL.kept;
      if (isShown) return LIGHT.lit;
      if (isGm) return GM_UNSEEN;
      return wasSeen && scene.veil[index] !== VEIL.kept ? LIGHT.dimmed : LIGHT.dark;
    });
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
   * Everything one person's board is handed. For a player it is cut: no ground, wall, door or piece of what
   * the party has not seen is in it, foes in remembered ground are left out, hidden pieces are left out, a
   * foe's health is not told, and private marks of others are not sent.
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
    const isLitNow = (piece) => Kit.boardGeometry.footprint(piece).some((cell) => lightAt(board, light, cell.x, cell.y) >= LIGHT.lit);
    const isOnSeenGround = (point) => lightAt(board, light, Math.floor(point.x), Math.floor(point.y)) > LIGHT.dark;
    const isTold = (piece) => !(piece.states || []).includes('hidden') && (piece.side === 'hero' || isLitNow(piece));
    const told = scene.pieces.filter(isTold).map((piece) => (piece.side === 'foe' ? { ...piece, bar: null } : piece));
    // A creature out of sight that was seen before is sent as it was then: where it stood, in the `remembered`
    // state, and nothing of where it is now. One that is hidden was never seen, so it is not sent at all.
    const isRecalled = (piece) => !isTold(piece) && !(piece.states || []).includes('hidden') && !!piece.lastSeen && isOnSeenGround(piece.lastSeen);
    const recalled = scene.pieces.filter(isRecalled).map((piece) => ({ id: piece.id, owner: piece.owner, side: piece.side, name: piece.name, figure: piece.figure, colour: piece.colour, size: piece.size, x: piece.lastSeen.x, y: piece.lastSeen.y, bar: null, states: ['remembered'] }));
    const seen = cut({ board, light, pieces: [...told, ...recalled] }, (piece) => piece.owner === viewerId);
    return {
      board: seen.board, light: seen.light, pieces: seen.pieces,
      // A drawing is sent when it is the viewer's own, or is not private and touches ground the viewer has seen.
      marks: scene.marks.filter((mark) => mark.owner === viewerId || (mark.layer !== 'private' && mark.points.some(isOnSeenGround))),
      glows: scene.glows.filter((glow) => lightAt(board, light, Math.floor(glow.x), Math.floor(glow.y)) > LIGHT.dark),
      ...shared,
    };
  };

  /** The eight neighbours of a cell, each with whether the step is diagonal. */
  const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, y]) => ({ x, y, isDiagonal: x !== 0 && y !== 0 }));
  /** Walking is counted in half cells, so a diagonal can cost one and a half. */
  const HALVES = { straight: 2, diagonal: 3 };

  /**
   * Where a piece can walk this turn and what each cell costs: the reach data a board draws and reads back
   * when the piece is dragged. Rough ground and water cost double, a diagonal one and a half cells, and a
   * step never cuts a corner or crosses a wall, a rail or a shut door.
   * @param {Object} board            from boardOf
   * @param {Object} piece            the piece that walks
   * @param {{unitsPerCell: number}} scale
   * @param {number} [budget=WALK_UNITS]  how far it may go, in the scale's units
   * @returns {{pieceId: string, budget: number, cells: Array<{x: number, y: number, cost: number}>}}
   * @complexity O(n^2) for n cells in reach (a plain scan for the nearest open cell): under 200 cells for a turn's walk
   */
  const reachFor = (board, piece, scale, budget = WALK_UNITS) => {
    const limit = (budget / scale.unitsPerCell) * HALVES.straight;
    const isOpen = (x, y) => board.inside(x, y) && !board.get(x, y).blocksMove;
    const best = new Map([[piece.x + ',' + piece.y, { x: piece.x, y: piece.y, halves: 0, isDone: false }]]);
    for (;;) {
      const open = [...best.values()].filter((entry) => !entry.isDone).sort((first, second) => first.halves - second.halves)[0];
      if (!open) break;
      open.isDone = true;
      STEPS.forEach((step) => {
        const x = open.x + step.x, y = open.y + step.y;
        if (!isOpen(x, y) || board.edges.stopsStep(open.x, open.y, x, y)) return;
        // A diagonal never squeezes between two blocked corners or through a thin wall beside it.
        if (step.isDiagonal && (!isOpen(open.x + step.x, open.y) || !isOpen(open.x, open.y + step.y) || board.edges.stopsStep(open.x, open.y, x, open.y) || board.edges.stopsStep(open.x, open.y, open.x, y))) return;
        const halves = open.halves + (step.isDiagonal ? HALVES.diagonal : HALVES.straight) * board.get(x, y).moveCost;
        const known = best.get(x + ',' + y);
        if (halves <= limit && (!known || halves < known.halves)) best.set(x + ',' + y, { x, y, halves, isDone: false });
      });
    }
    const cells = [...best.values()].filter((entry) => entry.halves > 0).map((entry) => ({ x: entry.x, y: entry.y, cost: Math.floor(entry.halves / HALVES.straight) * scale.unitsPerCell }));
    return { pieceId: piece.id, budget, cells };
  };

  /**
   * The scene after a piece is moved, with the party's memory brought up to date.
   * @param {SampleScene} scene
   * @param {string} id
   * @param {{x: number, y: number}} to  the cell its top left corner goes to
   * @returns {SampleScene}
   * @complexity O(pieces + glows), then the party's sight again: O(heroes x sight^2 + cells)
   */
  const moved = (scene, id, to) => {
    const pieces = scene.pieces.map((piece) => (piece.id === id ? { ...piece, x: to.x, y: to.y } : piece));
    const glows = scene.glows.map((glow) => (glow.id === id ? { ...glow, x: to.x + 0.5, y: to.y + 0.5 } : glow));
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
   * A square board of any size, with rough ground, pillars and a piece every few cells, for measuring what
   * drawing costs. The largest a tabletop allows is 128 a side.
   * @param {number} [side=128]  cells a side
   * @returns {{board: Object, pieces: Array<Object>, light: number[], glows: Array<Object>, scale: Object}}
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
    for (let y = 3; y < side - 1; y += LARGE_SPACING.piece) for (let x = 3; x < side - 1; x += LARGE_SPACING.piece) places.push({ x, y });
    const figures = Object.keys(Kit.boardPicture.FIGURES);
    const pieces = places.map((place, index) => ({ id: 'p' + index, x: place.x, y: place.y, name: 'Piece ' + (index + 1), figure: figures[index % figures.length], colour: PEOPLE[index % PEOPLE.length].colour, bar: ((index * LARGE_BARS.stride) % LARGE_BARS.steps) / LARGE_BARS.steps }));
    // A band of dimmed ground and a dark corner, so fog is part of what is measured.
    const light = Array.from({ length: side * side }, (_unused, index) => {
      const x = index % side, y = Math.floor(index / side);
      return x + y > side * 1.6 ? 0 : (x + y) % 40 < 8 ? 0.45 : 1;
    });
    const glows = places.filter((_place, index) => index % 9 === 0).map((place, index) => ({ id: 'g' + index, x: place.x + 0.5, y: place.y + 0.5, radius: 4, flicker: true }));
    return { board, pieces, light, glows, scale: { unitsPerCell: 5, unitName: 'ft', rule: 'alternating' } };
  };

  Kit.boardSample = { TERRAIN, PEOPLE, VEIL, WALK_UNITS, scene, boardOf, lightFor, capabilitiesFor, viewFor, reachFor, personOf, moved, doorToggled, marked, erased, veiled, large };
})();
