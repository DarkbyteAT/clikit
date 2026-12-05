#!/usr/bin/env node
/**
 * Tests for kit/doors.js (Kit.doors), kit/light.js (Kit.light) and kit/map-make.js (Kit.mapMake): doors that open,
 * shut and lock; what lights light and what viewers see; maps as plain data, their rooms and their ground.
 *
 * Run: node tools/test-map.js
 *
 * The kit is loaded as a selection ("map-make" and what it declares it needs), so a missing @needs fails here.
 * Test maps are drawn as text rows ("#" wall, "." floor; see TEST_TILES) so a reader can see them, and what a
 * test expects of a whole map is drawn the same way, one character a cell.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');

const Kit = load(['map-make']);
const { doors, light, mapMake } = Kit;

/** The tile each character of a test map stands for. */
const TEST_TILES = { '.': 'floor', '#': 'wall', '~': 'rough', w: 'water', o: 'pit' };
/** A key the tests hand to doors and actors; any text works. */
const KEY = 'iron key';
/** A control character (the bell), which no label read from saved data may hold. */
const BELL_CODE = 7;

const tests = [];
const test = (name, body) => tests.push({ name, body });

/** Objects from the kit's own realm compare most simply as JSON. */
const same = (actual, expected, what) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), what);
const throwsNaming = (call, pattern, what) => assert.throws(call, (error) => pattern.test(error.message), what);

/** Freeze an object and everything inside it, so a test sees any change an edit makes to what it was handed. */
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** A map from text rows, one character a cell (see TEST_TILES), on squares unless a tiling is named. */
function mapFrom(rows, tiling) {
  const blank = tiling ? mapMake.blank({ w: rows[0].length, h: rows.length, tiling }) : mapMake.blank(rows[0].length, rows.length);
  const cells = rows.flatMap((row, y) => [...row].map((character, x) => ({ x, y, tile: TEST_TILES[character] })));
  return Object.values(TEST_TILES).reduce((map, tileId) => mapMake.painted(map, cells.filter((cell) => cell.tile === tileId), tileId), blank);
}

/** The map with a thin wall down the east side of one column, every row. */
const wallDown = (map, x, kind = 'wall') => Array.from({ length: map.h }, (_unused, y) => y).reduce((walled, y) => mapMake.wallSet(walled, { x, y, side: 'east' }, kind), map);

/** Every cell of a map that passes a test. */
const cellsWhere = (map, isWanted) => mapMake.blank(map.w, map.h).tiles.map((_tile, index) => ({ x: index % map.w, y: Math.floor(index / map.w) })).filter(isWanted);

/** A mask as text rows, one character a cell, for expectations and for messages a reader can follow. */
const maskRows = (mask, width) => Array.from({ length: mask.length / width }, (_unused, row) => Array.from(mask.slice(row * width, (row + 1) * width)).join(''));
const at = (mask, map, x, y) => mask[y * map.w + x];

const blocksSight = (terrain) => terrain.blocksSight;
const EYES = [light.SENSES.eyes];

/** The light levels and what some eyes see, on a map's ground. */
function sightOn(map, eyes, { ambient } = {}) {
  const board = mapMake.boardOf(map);
  const lit = light.levels(board, map.lights, { blocksSight, edges: board.edges, ambient });
  return { board, lit, seen: light.seen(board, eyes, lit, { blocksSight, edges: board.edges }) };
}

/** Where the doors of the door tests stand. */
const DOOR_PLACES = {
  cellar: { x: 3, y: 2, side: 'east' },
  south: { x: 5, y: 1, side: 'south' },
  hatch: { x: 7, y: 7, side: null },
};
const shutDoor = (overrides = {}) => ({ id: 'cellar', ...DOOR_PLACES.cellar, state: 'shut', key: KEY, label: 'the cellar door', ...overrides });

/**
 * A room split down the middle by a thin wall with a door in it. The torch and the eye stand on the left; the
 * door stands on the wall's boundary, named from the cell to its right.
 */
const HALVES = {
  rows: ['......', '......', '......'],
  wallX: 2,
  door: { id: 'gate', x: 3, y: 1, side: 'west', state: 'shut' },
  torch: { id: 'torch', x: 0, y: 1, bright: 8, dim: 0 },
  eye: { x: 0, y: 1 },
};
const halves = () => mapMake.doorAdded(wallDown(mapFrom(HALVES.rows), HALVES.wallX), HALVES.door);
const isBeyondTheWall = (cell) => cell.x > HALVES.wallX;

// ---- doors ---------------------------------------------------------------------------------------------------------

test('doors: the kit ships the states and acts of the contract', () => {
  same(doors.STATES.open, { label: 'Open', blocksMove: false, blocksSight: false }, 'open');
  assert.ok(doors.STATES.shut.blocksMove && doors.STATES.shut.blocksSight, 'shut blocks both');
  assert.ok(doors.STATES.locked.blocksMove && doors.STATES.locked.blocksSight, 'locked blocks both');
  same(doors.STATES.locked.looksLike, 'shut', 'locked looks shut to a viewer who does not own the door');
  same(Object.keys(doors.ACTS), ['open', 'shut', 'lock', 'unlock'], 'acts in order');
  same([doors.ACTS.lock.needsKey, doors.ACTS.unlock.needsKey, !!doors.ACTS.open.needsKey], [true, true, false], 'which acts need the key');
  assert.throws(() => {
    doors.STATES.shut.blocksSight = false;
  }, 'the kit rows are frozen, so no caller changes them for everyone');
});

test('doors: every act from every state, with the key', () => {
  const holder = { keys: [KEY] };
  Object.keys(doors.STATES).forEach((stateId) => {
    Object.entries(doors.ACTS).forEach(([actId, act]) => {
      const door = deepFreeze(shutDoor({ state: stateId }));
      const result = doors.acted(door, actId, holder);
      const canStart = act.from.includes(stateId);
      assert.strictEqual(result.ok, canStart, actId + ' from ' + stateId);
      if (canStart) assert.strictEqual(result.door.state, act.to, actId + ' from ' + stateId + ' leaves the door ' + act.to);
      else {
        assert.strictEqual(result.door, door, 'a refused ' + actId + ' returns the same door');
        assert.strictEqual(result.why, 'The door is ' + doors.STATES[stateId].label.toLowerCase(), 'and says why');
      }
    });
  });
});

test('doors: choices list the acts from the door\'s state, each saying if this actor may do it now', () => {
  same(doors.choices(shutDoor()), [
    { act: 'open', label: 'Open', canDo: true },
    { act: 'lock', label: 'Lock', canDo: false, why: 'Needs the key' },
  ], 'shut, no actor: someone with no keys');
  same(doors.choices(shutDoor(), { keys: [KEY] }).map((choice) => choice.canDo), [true, true], 'with the key both can be done');
  same(doors.choices(shutDoor({ state: 'open' })).map((choice) => choice.act), ['shut'], 'open: only shut');
  same(doors.choices(shutDoor({ state: 'locked' })), [{ act: 'unlock', label: 'Unlock', canDo: false, why: 'Needs the key' }], 'locked, no key');
});

test('doors: a locked door does not open without the key', () => {
  const locked = deepFreeze(shutDoor({ state: 'locked' }));
  const refusals = [undefined, {}, { keys: [] }, { keys: ['brass key'] }].map((actor) => doors.acted(locked, 'unlock', actor));
  refusals.forEach((result) => {
    assert.strictEqual(result.ok, false, 'unlock refused');
    assert.strictEqual(result.door.state, 'locked', 'the door stays locked');
    assert.strictEqual(result.why, 'Needs the key', 'and says why');
  });
  assert.strictEqual(doors.acted(locked, 'open', { keys: [KEY] }).ok, false, 'open is not an act from locked, key or not');
  const unlocked = doors.acted(locked, 'unlock', { keys: ['brass key', KEY] });
  assert.ok(unlocked.ok && unlocked.door.state === 'shut', 'the right key among others unlocks it');
  assert.notStrictEqual(unlocked.door, locked, 'a new row');
  assert.strictEqual(locked.state, 'locked', 'the row handed in is unchanged');
});

test('doors: a door with no key cannot be locked by anyone', () => {
  [undefined, null].forEach((key) => {
    const result = doors.acted(shutDoor({ key }), 'lock', { keys: [KEY] });
    same([result.ok, result.why], [false, 'This door has no lock'], 'key ' + key);
  });
});

test('doors: a caller\'s own state, act and rule', () => {
  const allows = (actId, _door, actor) => (actId === 'unbar' && actor.isInside !== true ? 'The bar is on the other side' : true);
  const keep = doors.configured({
    states: { barred: { label: 'Barred', blocksMove: true, blocksSight: true }, 'gate-shut': { label: 'Gate shut', blocksMove: true, blocksSight: false } },
    acts: { bar: { label: 'Bar', from: ['shut'], to: 'barred' }, unbar: { label: 'Lift the bar', from: ['barred'], to: 'shut' } },
    allows,
  });
  same(keep.choices(shutDoor()).map((choice) => choice.act), ['open', 'lock', 'bar'], 'the kit\'s acts stay, the caller\'s are added');
  const barred = keep.acted(shutDoor(), 'bar');
  assert.ok(barred.ok && barred.door.state === 'barred', 'barred');
  same(keep.acted(barred.door, 'unbar', {}), { ok: false, door: barred.door, why: 'The bar is on the other side' }, 'the caller\'s rule refuses in its own words');
  assert.strictEqual(keep.acted(barred.door, 'unbar', { isInside: true }).door.state, 'shut', 'and allows when it says so');
  same(keep.choices(barred.door, {}), [{ act: 'unbar', label: 'Lift the bar', canDo: false, why: 'The bar is on the other side' }], 'choices ask the rule too');
  const gate = keep.edgeRows([shutDoor({ state: 'gate-shut' })])[0];
  same([gate.blocksMove, gate.blocksSight], [true, false], 'a see-through gate blocks movement only');
  throwsNaming(() => doors.acted(shutDoor({ state: 'barred' }), 'open'), /Kit\.doors\.acted: .*state "barred".*fix: .*configured/, 'the kit alone does not know the caller\'s state');
  const nameless = doors.configured({ allows: () => false });
  assert.strictEqual(nameless.acted(shutDoor(), 'open').why, doors.WORDS.notAllowed, 'a rule that gives no words gets the kit\'s');
  const layered = keep.configured({ acts: { kick: { label: 'Kick it in', from: ['barred', 'locked'], to: 'open' } } });
  assert.ok(layered.acted(barred.door, 'kick').ok, 'configured over configured keeps the earlier rows');
});

test('doors: configured refuses malformed rows and options, naming the fix', () => {
  throwsNaming(() => doors.configured({ stats: {} }), /Kit\.doors\.configured: unknown option "stats"; fix:/, 'a misspelt option');
  throwsNaming(() => doors.configured({ acts: { jam: { label: 'Jam', from: ['stuck'], to: 'shut' } } }), /act "jam" names state "stuck"; fix:/, 'an act naming an unknown state');
  throwsNaming(() => doors.configured({ states: { ajar: { label: 'Ajar', blocksMove: 'no' } } }), /state "ajar" .*fix:/, 'a state row without its flags');
  throwsNaming(() => doors.configured({ allows: 'yes' }), /allows .*fix: pass a function/, 'allows that is not a function');
});

test('doors: entry checks name the cause and the fix', () => {
  throwsNaming(() => doors.acted(shutDoor(), 'smash'), /Kit\.doors\.acted: unknown act "smash"; fix:/, 'an unknown act');
  throwsNaming(() => doors.choices(shutDoor({ side: 'up' })), /Kit\.doors\.choices: .*side "up".*fix:/, 'a bad side');
  throwsNaming(() => doors.choices(shutDoor({ x: -1 })), /fix: give its cell/, 'a cell off the grid');
  throwsNaming(() => doors.acted(shutDoor(), 'open', { keys: 'iron' }), /keys .*fix: give a list/, 'keys that are not a list');
});

test('doors: the same boundary named from either side finds the same door', () => {
  const { cellar, south, hatch } = DOOR_PLACES;
  const list = deepFreeze([shutDoor({ id: 'east-door' }), shutDoor({ id: 'south-door', ...south }), shutDoor({ id: 'hatch', ...hatch })]);
  assert.strictEqual(doors.at(list, cellar.x, cellar.y, 'east').id, 'east-door', 'named as written');
  assert.strictEqual(doors.at(list, cellar.x + 1, cellar.y, 'west').id, 'east-door', 'named from the cell across');
  assert.strictEqual(doors.at(list, south.x, south.y + 1, 'north').id, 'south-door', 'the south side of a cell is the north side of the cell below');
  assert.strictEqual(doors.at(list, hatch.x, hatch.y, null).id, 'hatch', 'a door that fills its cell');
  assert.strictEqual(doors.at(list, cellar.x, cellar.y, 'west'), null, 'the other side of the cell holds nothing');
  assert.strictEqual(doors.at(list, cellar.x + 1, cellar.y, null), null, 'no door fills the cell across');
  assert.strictEqual(doors.at([], 0, 0, 'north'), null, 'no doors at all');
});

test('doors: edgeRows and cellDoors', () => {
  const { cellar } = DOOR_PLACES;
  const list = [shutDoor(), shutDoor({ id: 'arch', state: 'open', side: 'north', label: undefined }), shutDoor({ id: 'hatch', side: null })];
  same(doors.edgeRows(list), [
    { ...DOOR_PLACES.cellar, blocksSight: true, blocksMove: true, isDoor: true, id: 'cellar', state: 'shut', label: 'the cellar door' },
    { ...DOOR_PLACES.cellar, side: 'north', blocksSight: false, blocksMove: false, isDoor: true, id: 'arch', state: 'open', label: 'Open' },
  ], 'one row a door with a side, flags from its state, its own label or its state\'s');
  same(doors.cellDoors(list).map((door) => door.id), ['hatch'], 'doors that fill a cell');
  const walls = Kit.edges(doors.edgeRows(list));
  assert.ok(walls.stopsSight(cellar.x, cellar.y, cellar.x + 1, cellar.y) && walls.stopsStep(cellar.x, cellar.y, cellar.x + 1, cellar.y), 'Kit.edges reads the rows: the shut door stops both');
  assert.ok(!walls.stopsSight(cellar.x, cellar.y, cellar.x, cellar.y - 1), 'and the open one neither');
});

test('doors: cleaned keeps a good door and refuses a bad one', () => {
  const good = shutDoor();
  same(doors.cleaned({ ...good, trap: 'needle' }), { ...good, trap: 'needle' }, 'a good door, with a field of the game\'s own kept as plain data');
  assert.strictEqual(doors.cleaned({ ...good, extra: '<script>' }), null, 'a field of its own that is not plain text is refused, not dropped');
  [
    ['markup in a label', { label: '<img src=x onerror=alert(1)>' }],
    ['a control character in a label', { label: 'the cellar' + String.fromCharCode(BELL_CODE) }],
    ['an id with a space', { id: 'cellar door' }],
    ['an id that is too long', { id: 'd'.repeat(doors.LIMITS.ID_LENGTH + 1) }],
    ['an unknown state', { state: 'ajar' }],
    ['a state from the object prototype', { state: 'constructor' }],
    ['a key that is not text', { key: BELL_CODE }],
    ['a fractional cell', { x: 1.5 }],
  ].forEach(([what, overrides]) => assert.strictEqual(doors.cleaned({ ...good, ...overrides }), null, what));
  assert.strictEqual(doors.cleaned(null), null, 'null');
  assert.strictEqual(doors.cleaned({ ...good, x: 40 }, { COORDINATE_MAX: 39 }), null, 'off a board of 40');
});

// ---- light ---------------------------------------------------------------------------------------------------------

/** A lamp at the west end of a row: bright out to 2 cells, dim for 3 more. */
const RING_LAMP = { id: 'lamp', x: 0, y: 0, bright: 2, dim: 3 };

test('light: the levels, and the rings of a light on open ground', () => {
  same(light.LEVELS, { dark: 0, dim: 1, bright: 2 }, 'levels');
  same(light.LEVEL_NAMES, ['dark', 'dim', 'bright'], 'names in order');
  const map = mapMake.lightAdded(mapFrom(['...........']), RING_LAMP);
  assert.strictEqual(Array.from(sightOn(map, []).lit).join(''), '22211100000', 'bright for 2 cells out, dim for 3 more, then dark');
  const off = mapMake.lightAdded(mapFrom(['....']), { ...RING_LAMP, isOn: false });
  assert.strictEqual(Array.from(sightOn(off, []).lit).join(''), '0000', 'a light that is off lights nothing');
});

test('light: a light behind a wall lights nothing beyond it', () => {
  const map = mapMake.lightAdded(mapFrom(['..#....', '..#....', '..#....']), { ...HALVES.torch, dim: HALVES.torch.bright });
  const { lit } = sightOn(map, []);
  const beyond = cellsWhere(map, (cell) => cell.x > HALVES.wallX).map((cell) => at(lit, map, cell.x, cell.y));
  assert.ok(beyond.length > 0 && beyond.every((level) => level === light.LEVELS.dark), 'dark beyond the wall:\n' + maskRows(lit, map.w).join('\n'));
  assert.strictEqual(at(lit, map, HALVES.wallX, HALVES.torch.y), light.LEVELS.bright, 'the wall face is lit');
});

test('light: a shut door stops light and an open one lets it through', () => {
  const map = mapMake.lightAdded(halves(), HALVES.torch);
  const onTheDoorRow = (lit) => cellsWhere(map, (cell) => isBeyondTheWall(cell) && cell.y === HALVES.door.y).map((cell) => at(lit, map, cell.x, cell.y));
  const shut = sightOn(map, []).lit;
  assert.ok(onTheDoorRow(shut).every((level) => level === light.LEVELS.dark), 'the shut door stops light:\n' + maskRows(shut, map.w).join('\n'));
  const opened = mapMake.doorActed(map, HALVES.door.id, 'open');
  assert.ok(opened.ok, 'the door opens');
  const open = sightOn(opened.map, []).lit;
  assert.ok(onTheDoorRow(open).every((level) => level === light.LEVELS.bright), 'the open door lets it through:\n' + maskRows(open, map.w).join('\n'));
  // The same through a door that fills its cell, in a row of wall.
  const hatchRows = ['......', '###.##', '......'];
  const hatch = { id: 'hatch', x: hatchRows[1].indexOf('.'), y: 1, side: null, state: 'shut' };
  const cellDoor = mapMake.lightAdded(mapMake.doorAdded(mapFrom(hatchRows), hatch), { ...HALVES.torch, x: hatch.x, y: 0 });
  assert.strictEqual(at(sightOn(cellDoor, []).lit, cellDoor, hatch.x, 2), light.LEVELS.dark, 'a shut door that fills its cell stops light');
  assert.strictEqual(at(sightOn(mapMake.doorActed(cellDoor, 'hatch', 'open').map, []).lit, cellDoor, hatch.x, 2), light.LEVELS.bright, 'and lets it through open');
});

test('light: ambient levels', () => {
  const map = mapFrom(['...', '...', '...']);
  const cellCount = map.w * map.h;
  const levelsAt = (ambient) => Array.from(sightOn(map, [], { ambient }).lit);
  same(levelsAt(undefined), new Array(cellCount).fill(light.LEVELS.dark), 'dark by default');
  same(levelsAt('dim'), new Array(cellCount).fill(light.LEVELS.dim), 'dim');
  same(levelsAt('bright'), new Array(cellCount).fill(light.LEVELS.bright), 'bright: daylight');
  const lamp = mapMake.lightAdded(map, { ...RING_LAMP, bright: 1, dim: 0 });
  assert.strictEqual(at(sightOn(lamp, [], { ambient: 'dim' }).lit, lamp, 0, 0), light.LEVELS.bright, 'a light raises cells above the ambient level');
  throwsNaming(() => light.levels(mapMake.boardOf(map), [], { blocksSight, ambient: 'dusk' }), /Kit\.light\.levels: ambient .*fix: use "dark", "dim" or "bright"/, 'an unknown ambient level');
});

/** A light that stands off a board three cells a side. */
const FAR_LIGHT = { id: 'far', x: 9, y: 0, bright: 1, dim: 1 };

test('light: entry checks name the cause and the fix', () => {
  const board = mapMake.boardOf(mapFrom(['...', '...', '...']));
  throwsNaming(() => light.levels(board, [FAR_LIGHT], { blocksSight }), /light "far" stands at \(9, 0\), off a board 3 by 3; fix:/, 'a light off the board');
  throwsNaming(() => light.levels(board, [{ ...FAR_LIGHT, x: 0, bright: -1 }], { blocksSight }), /fix: give each as cells/, 'a negative reach');
  throwsNaming(() => light.levels(board, [], {}), /needs options with blocksSight; fix:/, 'no blocksSight');
  throwsNaming(() => light.seen(board, [{ x: 0, y: 0, senses: [{ id: 'sonar', needs: 'loud' }] }], new Uint8Array(board.w * board.h), { blocksSight }), /a sense is .*fix:/, 'a sense that needs no level');
  throwsNaming(() => light.seen(board, [], new Uint8Array(board.w), { blocksSight }), /lightLevels has 3 entries; fix:/, 'light levels of the wrong size');
});

/** Eyes that see in the dark, out to three cells. */
const NIGHT_EYES = { id: 'night', label: 'Night eyes', needs: 'dark', range: 3 };

test('light: a sense with a range sees in the dark, ordinary eyes do not', () => {
  const map = mapFrom(['.........']);
  const eye = (senses) => [{ x: 0, y: 0, senses }];
  same(Array.from(sightOn(map, eye([NIGHT_EYES])).seen).join(''), '111100000', 'out to 3 cells, not 4');
  same(Array.from(sightOn(map, eye(EYES)).seen).join(''), '000000000', 'eyes that need dim light see nothing in the dark');
  const lit = mapMake.lightAdded(map, { ...RING_LAMP, x: map.w - 1, bright: 0, dim: 1 });
  same(Array.from(sightOn(lit, eye([NIGHT_EYES, light.SENSES.eyes])).seen).join(''), '111100011', 'each sense adds what it sees: near by night eyes, the far lit cells by eyes');
  const weakEyes = { id: 'weak', label: 'Weak eyes', needs: 'bright' };
  same(Array.from(sightOn(mapFrom(['....']), eye([weakEyes]), { ambient: 'dim' }).seen).join(''), '0000', 'a sense that needs bright light sees nothing in dim light');
});

test('light: two eyes see what either sees', () => {
  const map = mapFrom(['...#...', '...#...', '...#...']);
  const left = { x: 0, y: 1, senses: EYES }, right = { x: map.w - 1, y: 1, senses: EYES };
  const seenBy = (eyes) => sightOn(map, eyes, { ambient: 'bright' }).seen;
  const union = Array.from(seenBy([left]), (value, index) => (value || seenBy([right])[index] ? 1 : 0));
  same(Array.from(seenBy([left, right])), union, 'the union of each');
  assert.ok(at(seenBy([left]), map, map.w - 2, 1) === 0 && at(seenBy([left, right]), map, map.w - 2, 1) === 1, 'the right eye adds the far side');
});

/** A small maze of wall tiles, thin walls, a curtain and a shut door, for the symmetry test. */
const MAZE = {
  rows: ['.....#..', '.#......', '...#..#.', '........', '..#...#.', '........'],
  wall: { x: 4, y: 3, side: 'east' },
  curtain: { x: 2, y: 2, side: 'south' },
  door: { id: 'side', x: 6, y: 4, side: 'north', state: 'shut' },
};

test('light: sight is the same from either end on lit ground', () => {
  let map = mapMake.wallSet(mapFrom(MAZE.rows), MAZE.wall, 'wall');
  map = mapMake.doorAdded(mapMake.wallSet(map, MAZE.curtain, 'curtain'), MAZE.door);
  const board = mapMake.boardOf(map);
  const lit = light.levels(board, [], { blocksSight, edges: board.edges, ambient: 'bright' });
  const openCells = cellsWhere(map, (cell) => !board.get(cell.x, cell.y).blocksSight);
  const seenFrom = openCells.map((cell) => light.seen(board, [{ x: cell.x, y: cell.y, senses: EYES }], lit, { blocksSight, edges: board.edges }));
  let pairs = 0;
  openCells.forEach((first, firstIndex) => {
    openCells.forEach((second, secondIndex) => {
      const forth = at(seenFrom[firstIndex], map, second.x, second.y), back = at(seenFrom[secondIndex], map, first.x, first.y);
      assert.strictEqual(forth, back, '(' + first.x + ', ' + first.y + ') and (' + second.x + ', ' + second.y + ')');
      pairs += forth;
    });
  });
  assert.ok(pairs > openCells.length, 'the eyes see more than themselves, so the check could fail');
  assert.ok(pairs < openCells.length * openCells.length, 'and the walls hide something');
});

test('light: an eye with several senses sees what each sense sees alone', () => {
  let map = mapMake.wallSet(mapFrom(MAZE.rows), MAZE.wall, 'wall');
  map = mapMake.lightAdded(mapMake.doorAdded(mapMake.wallSet(map, MAZE.curtain, 'curtain'), MAZE.door), { ...RING_LAMP, x: map.w - 1 });
  const senses = [light.SENSES.eyes, NIGHT_EYES, light.SENSES.touch];
  const from = { x: 0, y: map.h - 1 };
  const together = sightOn(map, [{ ...from, senses }]).seen;
  const alone = senses.map((sense) => sightOn(map, [{ ...from, senses: [sense] }]).seen);
  const union = Array.from(together, (_value, index) => (alone.some((mask) => mask[index] === 1) ? 1 : 0));
  same(maskRows(together, map.w), maskRows(union, map.w), 'the same cells');
  assert.ok(alone.every((mask) => maskRows(mask, map.w).join('') !== maskRows(together, map.w).join('')), 'and each sense alone sees less, so the check could fail');
});

test('light: nothing beyond a shut door is seen, and it is once the door is opened', () => {
  const map = halves();
  const eye = { ...HALVES.eye, senses: EYES };
  const beyond = (seen) => cellsWhere(map, isBeyondTheWall).map((cell) => at(seen, map, cell.x, cell.y));
  const shut = sightOn(map, [eye], { ambient: 'bright' }).seen;
  assert.ok(beyond(shut).every((value) => value === 0), 'nothing beyond the shut door:\n' + maskRows(shut, map.w).join('\n'));
  assert.strictEqual(at(shut, map, HALVES.wallX, HALVES.eye.y), 1, 'the near side is seen');
  const opened = mapMake.doorActed(map, HALVES.door.id, 'open');
  const open = sightOn(opened.map, [eye], { ambient: 'bright' }).seen;
  assert.strictEqual(at(open, map, HALVES.door.x + 1, HALVES.door.y), 1, 'seen through the open door:\n' + maskRows(open, map.w).join('\n'));
  const shutAgain = sightOn(mapMake.doorActed(opened.map, HALVES.door.id, 'shut').map, [eye], { ambient: 'bright' }).seen;
  same(Array.from(shutAgain), Array.from(shut), 'shut again, the same as before');
});

/** A lamp in the corner of the upper of two rooms. */
const ROOM_LAMP = { id: 'lamp', x: 1, y: 1, bright: 4, dim: 0 };

test('light: walls that bound seen ground are seen; walls in the dark are not', () => {
  const map = mapMake.lightAdded(mapFrom(['#####', '#...#', '#####', '#...#', '#####']), ROOM_LAMP);
  const eye = [{ x: ROOM_LAMP.x + 1, y: ROOM_LAMP.y, senses: EYES }];
  same(maskRows(sightOn(map, eye).seen, map.w), ['11111', '11111', '11111', '00000', '00000'], 'the lit room and its walls; nothing of the room below');
  const dark = sightOn(mapMake.lightRemoved(map, 'lamp'), eye).seen;
  assert.ok(Array.from(dark).every((value) => value === 0), 'in the dark, ordinary eyes see not even the walls');
});

test('light: mostRange bounds a sense with no range', () => {
  const board = mapMake.boardOf(mapFrom(['..........']));
  const lit = light.levels(board, [], { blocksSight, ambient: 'bright' });
  same(Array.from(light.seen(board, [{ x: 0, y: 0, senses: EYES }], lit, { blocksSight, mostRange: 2 })).join(''), '1110000000', 'two cells');
  assert.ok(Array.from(light.seen(board, [{ x: 0, y: 0, senses: EYES }], lit, { blocksSight })).every((value) => value === 1), 'by default the board\'s longer side');
});

/** Brightness rows a caller lays over the kit's. */
const BRIGHTNESS_OVER = { remembered: 0.2, seenDark: 0.4 };

test('light: remembered, boardLight and glows', () => {
  same(Array.from(light.remembered(null, [0, 1, 0])), [0, 1, 0], 'nothing before');
  same(Array.from(light.remembered([1, 0, 0], [0, 1, 0])), [1, 1, 0], 'either');
  throwsNaming(() => light.remembered([1, 0], [0, 1, 0]), /before has 2 entries; fix:/, 'masks of two sizes');
  same(light.BRIGHTNESS, { seenBright: 1, seenDim: 0.7, seenDark: 0.5, remembered: 0.35, unseen: 0 }, 'the named table');
  const { bright, dim, dark } = light.LEVELS;
  const seenNow = [1, 1, 1, 0, 0], everSeen = [1, 1, 1, 1, 0], levels = [bright, dim, dark, bright, bright];
  const table = light.BRIGHTNESS;
  const fround = (values) => values.map(Math.fround);
  same(Array.from(light.boardLight(seenNow, everSeen, levels)), fround([table.seenBright, table.seenDim, table.seenDark, table.remembered, table.unseen]), 'seen bright, dim, dark; remembered; never seen');
  same(Array.from(light.boardLight(seenNow, null, levels, BRIGHTNESS_OVER)), fround([table.seenBright, table.seenDim, BRIGHTNESS_OVER.seenDark, table.unseen, table.unseen]), 'rows laid over the table; nothing remembered');
  throwsNaming(() => light.boardLight(seenNow, everSeen, levels, { glow: 1 }), /unknown brightness "glow"; fix:/, 'an unknown row');
  throwsNaming(() => light.boardLight(seenNow, everSeen, levels, { remembered: 2 }), /fix: give a number from 0 to 1/, 'a brightness over 1');
  const lamp = { ...RING_LAMP, colour: 'amber' };
  same(light.glows([lamp, { ...RING_LAMP, id: 'out', isOn: false }]), [{ id: 'lamp', x: lamp.x + 0.5, y: lamp.y + 0.5, radius: lamp.bright + lamp.dim, colour: 'amber' }], 'pools at cell centres for lights that are on');
});

// ---- map making ----------------------------------------------------------------------------------------------------

test('map: blank, painted, filled and boxed', () => {
  const map = deepFreeze(mapFrom(['....', '....', '....']));
  same(map, { w: map.w, h: map.h, tiles: new Array(map.w * map.h).fill('floor'), walls: [], doors: [], lights: [], regions: [], art: [] }, 'a blank map');
  const rough = mapMake.painted(map, [{ x: 1, y: 1 }, { x: 2, y: 1 }], 'rough');
  same(maskRows(rough.tiles.map((tile) => (tile === 'rough' ? 1 : 0)), map.w), ['0000', '0110', '0000'], 'two cells painted');
  same(map.tiles.every((tile) => tile === 'floor'), true, 'the map handed in is unchanged');
  const split = mapFrom(['.#..', '.#..', '.#..']);
  const filled = mapMake.filled(split, { x: split.w - 1, y: 0 }, 'water');
  same(maskRows(filled.tiles.map((tile) => (tile === 'water' ? 1 : 0)), split.w), ['0011', '0011', '0011'], 'the bucket fills the joined floor on its side of the wall, not the floor beyond');
  const room = mapMake.boxed(mapFrom(['.....', '.....', '.....', '.....']), { x: 4, y: 3 }, { x: 0, y: 0 }, 'wall', { hollow: true });
  same(maskRows(room.tiles.map((tile) => (tile === 'wall' ? 1 : 0)), room.w), ['11111', '10001', '10001', '11111'], 'a hollow box from corners in any order');
  const block = mapMake.boxed(mapFrom(['...', '...', '...']), { x: 0, y: 0 }, { x: 1, y: 1 }, 'pit');
  same(maskRows(block.tiles.map((tile) => (tile === 'pit' ? 1 : 0)), block.w), ['110', '110', '000'], 'a whole box');
});

/**
 * A room and a corridor side by side, split by a thin wall down the east side of column wallX with a door in it
 * where that wall is taken away, so nothing but the door stands between them; and a hall with a thin wall across
 * the south side of row wallY.
 */
const BUCKET = {
  rows: ['......', '......', '......'],
  wallX: 2,
  door: { id: 'way-out', x: 2, y: 1, side: 'east', state: 'open' },
  start: { x: 0, y: 0 },
  hallRows: ['.....', '.....', '.....', '.....'],
  wallY: 1,
};
/** The room and corridor of BUCKET. */
const roomAndCorridor = () => mapMake.doorAdded(mapMake.wallSet(wallDown(mapFrom(BUCKET.rows), BUCKET.wallX), BUCKET.door, null), BUCKET.door);
/** A hall with a thin wall of one kind across it. */
const hallAcross = (kind) => Array.from({ length: mapFrom(BUCKET.hallRows).w }, (_unused, x) => x).reduce((map, x) => mapMake.wallSet(map, { x, y: BUCKET.wallY, side: 'south' }, kind), mapFrom(BUCKET.hallRows));
const roughRows = (map) => maskRows(map.tiles.map((tile) => (tile === 'rough' ? 1 : 0)), map.w);

test('map: the paint bucket fills the room by default, and all joined ground with within "tile"', () => {
  const map = deepFreeze(roomAndCorridor());
  same(map.walls.length, map.h - 1, 'nothing but the door stands on its boundary');
  same(mapMake.FILL_REACHES.room.stopsWhereRoomsEnd && !mapMake.FILL_REACHES.tile.stopsWhereRoomsEnd, true, 'the two reaches are rows');
  same(roughRows(mapMake.filled(map, BUCKET.start, 'rough')), ['111000', '111000', '111000'], 'by default the room only, not the corridor beyond its open door');
  same(roughRows(mapMake.filled(map, BUCKET.start, 'rough', { within: 'room' })), ['111000', '111000', '111000'], 'within "room" is the default');
  same(roughRows(mapMake.filled(map, BUCKET.start, 'rough', { within: 'tile' })), ['111111', '111111', '111111'], 'within "tile" runs through the door and under the wall');
  const room = mapMake.rooms(map).find((found) => found.cells.some((cell) => cell.x === BUCKET.start.x && cell.y === BUCKET.start.y));
  same(cellsWhere(map, (cell) => mapMake.filled(map, BUCKET.start, 'rough').tiles[cell.y * map.w + cell.x] === 'rough'), room.cells, 'the bucket fills exactly the room rooms() finds');
  same(roughRows(mapMake.filled(hallAcross('wall'), BUCKET.start, 'rough')), ['11111', '11111', '00000', '00000'], 'a thin wall across a hall stops it');
  same(roughRows(mapMake.filled(hallAcross('wall'), BUCKET.start, 'rough', { within: 'tile' })), ['11111', '11111', '11111', '11111'], 'and within "tile" does not stop');
  same(roughRows(mapMake.filled(hallAcross('curtain'), BUCKET.start, 'rough')), ['11111', '11111', '11111', '11111'], 'a curtain ends no room, so it stops no fill');
  const hatched = mapMake.doorAdded(mapFrom(['.....']), { id: 'hatch', x: 2, y: 0, side: null, state: 'open' });
  same(roughRows(mapMake.filled(hatched, BUCKET.start, 'rough')), ['11000'], 'a cell a door fills stops it');
  same(roughRows(mapMake.filled(hatched, { x: 2, y: 0 }, 'rough')), ['00100'], 'and started on that cell, it paints that cell alone');
});

test('map: the paint bucket refuses an unknown reach, naming the fix', () => {
  const map = mapFrom(['...']);
  throwsNaming(() => mapMake.filled(map, BUCKET.start, 'rough', { within: 'house' }), /Kit\.mapMake\.filled: within is "house"; fix: use "room" .* or "tile"/, 'an unknown value');
  throwsNaming(() => mapMake.filled(map, BUCKET.start, 'rough', { inside: 'room' }), /Kit\.mapMake\.filled: unknown option "inside"; fix: the options are within/, 'a misspelt option');
  throwsNaming(() => mapMake.filled(map, BUCKET.start, 'rough', 'room'), /Kit\.mapMake\.filled: options are "room"; fix:/, 'options that are not an object');
});

test('map: edits refuse a bad cell, id or size, naming the fix', () => {
  const map = mapFrom(['....', '....', '....']);
  throwsNaming(() => mapMake.blank(0, 1), /Kit\.mapMake\.blank: .*fix: give whole numbers from 1 to 128/, 'a size of 0');
  throwsNaming(() => mapMake.blank(mapMake.LIMITS.SIDE_MAX + 1, 1), /fix: give whole numbers from 1 to 128/, 'a size over the limit');
  throwsNaming(() => mapMake.painted(map, [{ x: 4, y: 0 }], 'rough'), /Kit\.mapMake\.painted: cell 0 is \(4, 0\), off a map 4 by 3; fix: give x from 0 to 3/, 'a cell off the map');
  throwsNaming(() => mapMake.painted(map, [{ x: 0, y: 0 }], 'lava'), /unknown tile "lava"; fix: .*configured/, 'an unknown tile');
  throwsNaming(() => mapMake.doorAdded(map, { id: 'two words', x: 0, y: 0, side: null, state: 'shut' }), /Kit\.mapMake\.doorAdded: door id "two words" is not an id; fix:/, 'a bad door id');
  throwsNaming(() => mapMake.lightAdded(map, { ...RING_LAMP, colour: '<b>' }), /colour .*fix: give text .*no "<"/, 'markup in a colour');
  throwsNaming(() => mapMake.regionSet(map, { id: 'hall', label: 'Hall<script>', cells: [] }), /fix: give text/, 'markup in a region label');
  throwsNaming(() => mapMake.wallSet(map, { x: 0, y: 0, side: 'up' }, 'wall'), /side "up" is not a side; fix:/, 'a bad side');
  throwsNaming(() => mapMake.wallSet(map, { x: 0, y: 0, side: 'north' }, 'hedge'), /unknown wall kind "hedge"; fix:/, 'an unknown wall kind');
  throwsNaming(() => mapMake.doorRemoved(map, 'nowhere'), /no door has id "nowhere"; fix:/, 'removing a door that is not there');
  throwsNaming(() => mapMake.artPlaced(map, { id: 'pic', src: 'javascript:alert(1)', x: 0, y: 0, w: 1, h: 1 }), /src .*fix: a path, an https address/, 'a script address for a picture');
});

/** Where the walls, doors and lights of the editing test go. */
const EDITS = {
  rows: ['......', '......', '......', '......'],
  wall: { x: 2, y: 1, side: 'east' },
  door: { id: 'front', x: 1, y: 1, side: 'south', state: 'shut' },
  lampTo: { x: 4, y: 3 },
  picture: { id: 'floorplan', src: 'art/cellar.png', x: 0, y: 0, w: 6, h: 4, opacity: 0.5 },
};

test('map: walls, doors, lights, regions and pictures, without changing what was handed in', () => {
  const map = deepFreeze(mapFrom(EDITS.rows));
  const walled = mapMake.wallSet(map, EDITS.wall, 'wall');
  const acrossTheWall = { x: EDITS.wall.x + 1, y: EDITS.wall.y, side: 'west' };
  const window = mapMake.wallSet(walled, acrossTheWall, 'window');
  same(window.walls, [{ ...acrossTheWall, kind: 'window' }], 'the same boundary named from the other side replaces the wall');
  same(mapMake.wallSet(window, EDITS.wall, null).walls, [], 'null takes it away, from either side');
  const door = mapMake.doorAdded(map, EDITS.door);
  const belowTheDoor = { x: EDITS.door.x, y: EDITS.door.y + 1, side: 'north' };
  throwsNaming(() => mapMake.doorAdded(door, { ...EDITS.door, id: 'back', ...belowTheDoor }), /door "front" stands there already; fix:/, 'one door a boundary, named from either side');
  throwsNaming(() => mapMake.doorAdded(door, { ...EDITS.door, side: null }), /a door with id "front" is on the map already; fix:/, 'one door an id');
  assert.strictEqual(mapMake.doorRemoved(door, 'front').doors.length, 0, 'removed');
  const refused = mapMake.doorActed(door, 'front', 'lock');
  same([refused.ok, refused.why], [false, 'This door has no lock'], 'a refused act says why');
  assert.strictEqual(refused.map, door, 'and returns the same map');
  const lamp = mapMake.lightAdded(map, RING_LAMP);
  same(mapMake.lightMoved(lamp, 'lamp', EDITS.lampTo).lights[0], { ...RING_LAMP, ...EDITS.lampTo }, 'moved');
  same(mapMake.lightRemoved(lamp, 'lamp').lights, [], 'removed');
  const hall = mapMake.regionSet(map, { id: 'hall', label: 'The hall', cells: [{ x: 0, y: 0 }] });
  const hallAgain = mapMake.regionSet(hall, { id: 'hall', label: 'The great hall', cells: [{ x: 1, y: 0 }], look: 'second' });
  same(hallAgain.regions, [{ id: 'hall', label: 'The great hall', cells: [{ x: 1, y: 0 }], look: 'second' }], 'set again by id replaces it');
  same(mapMake.regionRemoved(hallAgain, 'hall').regions, [], 'removed');
  const picture = mapMake.artPlaced(map, EDITS.picture);
  same(picture.art, [EDITS.picture], 'placed');
  same(mapMake.artRemoved(picture, 'floorplan').art, [], 'removed');
  same(map, mapFrom(EDITS.rows), 'the first map is still blank');
});

test('map: undo is Kit.history over whole maps', () => {
  const history = Kit.history();
  const first = mapFrom(['...', '...', '...']);
  history.push(first);
  const second = mapMake.painted(first, [{ x: 1, y: 1 }], 'pit');
  history.push(second);
  const third = mapMake.doorAdded(second, { id: 'hatch', x: 0, y: 0, side: null, state: 'shut' });
  history.push(third);
  same(history.undo(), second, 'one step back');
  same(history.undo(), first, 'two steps back');
  same(history.redo(), second, 'and forward again');
});

// ---- rooms ---------------------------------------------------------------------------------------------------------

/** Two rooms side by side, a thin wall between them down the east side of column wallX. */
const TWO_ROOMS = { rows: ['.......', '.......', '.......'], wallX: 3 };
const twoRooms = () => wallDown(mapFrom(TWO_ROOMS.rows), TWO_ROOMS.wallX);
/** How many cells each of the two rooms holds. */
const twoRoomSizes = () => {
  const map = twoRooms();
  const left = (TWO_ROOMS.wallX + 1) * map.h;
  return [left, map.w * map.h - left];
};
const roomSizes = (map) => mapMake.rooms(map).map((room) => room.cells.length);

test('rooms: one room', () => {
  const map = mapFrom(['.....', '.....', '.....', '.....']);
  const found = mapMake.rooms(map);
  same(found.map((room) => [room.id, room.cells.length, room.doors]), [['room-1', map.w * map.h, []]], 'the whole map');
  same(found[0].cells.slice(0, 2), [{ x: 0, y: 0 }, { x: 1, y: 0 }], 'cells row by row');
});

test('rooms: two rooms joined by a door, open or shut', () => {
  const [left, right] = twoRoomSizes();
  const door = { id: 'between', x: TWO_ROOMS.wallX + 1, y: 1, side: 'west' };
  ['shut', 'open', 'locked'].forEach((state) => {
    const map = mapMake.doorAdded(twoRooms(), { ...door, state });
    same(mapMake.rooms(map).map((room) => [room.id, room.cells.length, room.doors]), [['room-1', left, ['between']], ['room-2', right, ['between']]], 'a ' + state + ' door ends both rooms');
  });
  const gapAt = { x: TWO_ROOMS.wallX, y: 1, side: 'east' };
  const gap = mapMake.wallSet(twoRooms(), gapAt, null);
  same(roomSizes(gap), [left + right], 'a gap in the wall with no door joins them');
  same(roomSizes(mapMake.wallSet(gap, gapAt, 'curtain')), [left + right], 'a curtain stops sight, not a walker: one room');
  same(roomSizes(mapMake.wallSet(gap, gapAt, 'window')), [left, right], 'a window stops a walker: two rooms');
  const openDoorway = mapMake.doorAdded(mapFrom(['.....']), { id: 'doorway', x: 1, y: 0, side: 'east', state: 'open' });
  same(mapMake.rooms(openDoorway).map((room) => [room.cells.length, room.doors]), [[2, ['doorway']], [openDoorway.w - 2, ['doorway']]], 'an open door with no wall round it still ends a room');
});

test('rooms: a door that fills a cell', () => {
  const rows = ['...#...', '...#...', '...#...'];
  const arch = { id: 'arch', x: rows[0].indexOf('#'), y: 1, side: null, state: 'open' };
  const side = arch.x * rows.length;
  const found = mapMake.rooms(mapMake.doorAdded(mapFrom(rows), arch));
  same(found.map((room) => [room.id, room.cells.length, room.doors]), [['room-1', side, ['arch']], ['room-2', side, ['arch']]], 'an open door in a wall row still ends both rooms');
  assert.ok(found.every((room) => room.cells.every((cell) => !(cell.x === arch.x && cell.y === arch.y))), 'its cell is in no room');
  const corridor = mapMake.doorAdded(mapFrom(['.....']), { ...arch, x: 2, y: 0 });
  same(roomSizes(corridor), [2, 2], 'a door across an open corridor splits it');
});

test('rooms: a room with a hole', () => {
  const map = mapFrom(['.....', '.....', '..#..', '.....', '.....']);
  const found = mapMake.rooms(map);
  assert.strictEqual(found.length, 1, 'one room round the pillar');
  assert.strictEqual(found[0].cells.length, map.w * map.h - 1, 'every cell but the pillar');
  assert.ok(!found[0].cells.some((cell) => cell.x === 2 && cell.y === 2), 'the hole is not in it');
  const ring = ['.....', '.###.', '.#.#.', '.###.', '.....'];
  const floorCount = ring.join('').split('').filter((character) => character === '.').length;
  same(roomSizes(mapFrom(ring)), [floorCount - 1, 1], 'a cell walled in all round is a room of its own');
});

test('rooms: a map with no walkable cell', () => {
  same(mapMake.rooms(mapFrom(['###', '###'])), [], 'all wall');
  same(mapMake.rooms(mapFrom(['oo', 'oo'])), [], 'all pit: a pit blocks movement');
  same(mapMake.rooms(mapMake.doorAdded(mapFrom(['.']), { id: 'only', x: 0, y: 0, side: null, state: 'open' })), [], 'one cell, filled by a door');
});

test('rooms: ids stay the same when a room further on is repainted', () => {
  const map = mapFrom(['..#...', '..#...', '..#...']);
  const before = mapMake.rooms(map);
  const inTheSecond = [{ x: map.w - 2, y: 1 }, { x: map.w - 1, y: 2 }];
  same(mapMake.rooms(mapMake.painted(map, inTheSecond, 'rough')), before, 'the same rooms, ids and cells');
  same(mapMake.rooms(mapMake.painted(map, inTheSecond.slice(0, 1), 'wall'))[0], before[0], 'a pillar in the second room leaves the first as it was');
  same(mapMake.roomRegions(before), [{ id: 'room-1', label: 'Room 1', cells: before[0].cells }, { id: 'room-2', label: 'Room 2', cells: before[1].cells }], 'regions for the Board');
  same(mapMake.roomRegions(before, { 'room-2': 'the cellar' }).map((region) => region.label), ['Room 1', 'the cellar'], 'named');
});

// ---- the ground as a board -----------------------------------------------------------------------------------------

/** A small map with a window, a wall with an open door on it, and a hatch that fills a cell. */
const GROUND = {
  rows: ['..~..', '.....', '..#..'],
  window: { x: 0, y: 0, side: 'east' },
  wall: { x: 4, y: 0, side: 'west' },
  hatch: { id: 'hatch', x: 2, y: 1, side: null, state: 'shut', label: 'the hatch' },
};

test('boardOf: tiles, doors and walls as the Board, sight and routes take them', () => {
  let map = mapMake.wallSet(mapFrom(GROUND.rows), GROUND.window, 'window');
  map = mapMake.wallSet(map, GROUND.wall, 'wall');
  map = mapMake.doorAdded(map, GROUND.hatch);
  map = mapMake.doorAdded(map, { ...GROUND.wall, id: 'gap', state: 'open' });
  const board = mapMake.boardOf(map);
  const { hatch, wall } = GROUND;
  same(board.get(hatch.x, 0), { id: 'rough', label: 'Rough ground', blocksMove: false, blocksSight: false, moveCost: mapMake.TILES.rough.moveCost }, 'a tile\'s row');
  const hatchTerrain = board.get(hatch.x, hatch.y);
  same([hatchTerrain.id, hatchTerrain.label, hatchTerrain.blocksMove, hatchTerrain.isDoor], ['door', 'the hatch', true, true], 'a cell door is the terrain its state says');
  same([board.w, board.h, board.inside(map.w - 1, map.h - 1), board.inside(map.w, 0)], [map.w, map.h, true, false], 'size and inside');
  assert.ok(board.edges.stopsStep(0, 0, 1, 0) && !board.edges.stopsSight(0, 0, 1, 0), 'a window stops a step, not a look');
  assert.ok(!board.edges.stopsStep(wall.x - 1, wall.y, wall.x, wall.y), 'the open door on the wall\'s boundary wins over the wall');
  const passable = (terrain) => !terrain.blocksMove;
  const down = Kit.measure.route(board, { x: hatch.x, y: 0 }, { x: hatch.x, y: hatch.y }, { passable, edges: board.edges, rule: 'equal' });
  assert.strictEqual(down, null, 'no route onto the shut hatch');
  const opened = mapMake.boardOf(mapMake.doorActed(map, 'hatch', 'open').map);
  same(opened.get(hatch.x, hatch.y).id, 'door-open', 'open: drawn as an open door');
  assert.ok(Kit.measure.route(opened, { x: hatch.x, y: 0 }, { x: hatch.x, y: hatch.y }, { passable, edges: opened.edges }) !== null, 'and a route goes onto it');
});

// ---- cleaning saved maps -------------------------------------------------------------------------------------------

/** One of everything, as an editor would make it. */
const FULL = {
  rows: ['########', '#......#', '#......#', '#......#', '#......#', '########'],
  curtain: { x: 3, y: 2, side: 'east' },
  arch: { id: 'arch', x: 7, y: 2, side: null, state: 'open' },
  lamp: { id: 'lamp', x: 2, y: 2, bright: 2, dim: 3, colour: '#ffcc88', isOn: true },
  region: { id: 'store', label: 'The store', cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }], look: 'first' },
  picture: { id: 'plan', src: 'https://example.org/plan.png', x: 0, y: 0, w: 8, h: 6 },
};
function fullMap() {
  let map = mapMake.wallSet(mapFrom(FULL.rows), FULL.curtain, 'curtain');
  map = mapMake.doorAdded(mapMake.doorAdded(map, shutDoor()), FULL.arch);
  map = mapMake.regionSet(mapMake.lightAdded(map, FULL.lamp), FULL.region);
  return mapMake.artPlaced(map, FULL.picture);
}

test('cleaned: a map made by the edits comes back as it was, through JSON', () => {
  const map = fullMap();
  same(mapMake.cleaned(JSON.parse(JSON.stringify(map))), map, 'the same map');
  same(mapMake.cleaned({ ...map, secret: 'x' }), map, 'a field the map itself does not have is dropped');
  same(mapMake.cleaned({ ...map, doors: map.doors.map((door) => ({ ...door, onclick: 'x' })) }).doors.map((door) => door.onclick), ['x', 'x'], 'a door\'s own field is kept, as plain data');
});

test('cleaned: oversize, bad ids, markup and other hostile values give null', () => {
  const map = fullMap();
  const { LIMITS } = mapMake;
  const tooMany = (count, row) => Array.from({ length: count }, (_unused, index) => ({ ...row, id: 'row-' + index }));
  const tooWide = LIMITS.SIDE_MAX + 1;
  [
    ['a board over the largest side', { w: tooWide, h: 1, tiles: new Array(tooWide).fill('floor') }],
    ['tiles that do not fill the board', { tiles: map.tiles.slice(1) }],
    ['a huge tile list for a small board', { tiles: new Array(LIMITS.SIDE_MAX * LIMITS.SIDE_MAX).fill('floor') }],
    ['an unknown tile', { tiles: ['lava', ...map.tiles.slice(1)] }],
    ['a tile named like the object prototype', { tiles: ['__proto__', ...map.tiles.slice(1)] }],
    ['an unknown wall kind', { walls: [{ x: 1, y: 1, side: 'north', kind: 'hedge' }] }],
    ['a wall off the board', { walls: [{ x: map.w, y: 1, side: 'west', kind: 'wall' }] }],
    ['a door id with a space', { doors: [shutDoor({ id: 'two words' })] }],
    ['markup in a door label', { doors: [shutDoor({ label: '<b>open me</b>' })] }],
    ['a door off the board', { doors: [shutDoor({ x: map.w })] }],
    ['two doors with one id', { doors: [shutDoor(), shutDoor({ x: 1 })] }],
    ['more lights than the limit', { lights: tooMany(LIMITS.LIGHTS_MAX + 1, FULL.lamp) }],
    ['a light reaching too far', { lights: [{ ...FULL.lamp, bright: LIMITS.LIGHT_REACH_MAX + 1 }] }],
    ['markup in a region label', { regions: [{ ...FULL.region, label: 'The store<script>alert(1)</script>' }] }],
    ['a region label that is too long', { regions: [{ ...FULL.region, label: 'x'.repeat(LIMITS.LABEL_LENGTH + 1) }] }],
    ['a region cell off the board', { regions: [{ ...FULL.region, cells: [{ x: -1, y: 0 }] }] }],
    ['a script address for a picture', { art: [{ ...FULL.picture, src: 'javascript:alert(1)' }] }],
    ['a picture address with markup', { art: [{ ...FULL.picture, src: 'https://example.org/"><script>' }] }],
    ['a picture larger than the map', { art: [{ ...FULL.picture, w: map.w + 1 }] }],
    ['walls that are not a list', { walls: 'all of them' }],
    ['no lights list', { lights: undefined }],
  ].forEach(([what, overrides]) => assert.strictEqual(mapMake.cleaned({ ...map, ...overrides }), null, what));
  [null, 'map', BELL_CODE, [map]].forEach((value) => assert.strictEqual(mapMake.cleaned(value), null, typeof value));
  assert.strictEqual(mapMake.cleaned(map, { SIDE_MAX: map.w - 1 }), null, 'a caller\'s own smaller limit');
  throwsNaming(() => mapMake.cleaned(map, { SIDE_MAXIMUM: map.w }), /Kit\.mapMake\.cleaned: limit SIDE_MAXIMUM .*fix:/, 'a misspelt limit is the caller\'s mistake, so it throws');
});

// ---- configured ----------------------------------------------------------------------------------------------------

/** A game's own rows: lava, deep water that stops a walker, a hedge, and a gate that can be seen through. */
const GAME_ROWS = {
  tiles: { lava: { label: 'Lava', blocksMove: false, blocksSight: false, moveCost: 4 }, water: { label: 'Deep water', blocksMove: true, blocksSight: false, moveCost: 1 } },
  wallKinds: { hedge: { label: 'Hedge', blocksMove: true, blocksSight: true } },
  doors: { states: { gate: { label: 'Gate shut', blocksMove: true, blocksSight: false } } },
};

test('configured: a game\'s own tiles, wall kinds and doors, over the kit\'s', () => {
  const maker = mapMake.configured(GAME_ROWS);
  same(Object.keys(maker.TILES), ['floor', 'wall', 'rough', 'water', 'pit', 'lava'], 'the kit\'s tiles stay and the game\'s are added');
  same(maker.TILES.water.label, 'Deep water', 'a row of the same id replaces the kit\'s');
  assert.strictEqual(mapMake.TILES.water.label, 'Water', 'and the kit\'s own table is unchanged');
  const corridor = mapFrom(['.....']);
  let map = maker.painted(corridor, [{ x: 2, y: 0 }], 'water');
  same(maker.rooms(map).map((room) => room.cells.length), [2, 2], 'deep water that blocks a walker splits a room');
  const gate = { id: 'g', x: map.w - 2, y: 0, side: 'east', state: 'gate' };
  map = maker.doorAdded(maker.wallSet(map, { x: 0, y: 0, side: 'east' }, 'hedge'), gate);
  const board = maker.boardOf(map);
  assert.ok(board.edges.stopsStep(gate.x, 0, gate.x + 1, 0) && !board.edges.stopsSight(gate.x, 0, gate.x + 1, 0), 'a see-through gate');
  assert.ok(board.edges.stopsSight(0, 0, 1, 0), 'the hedge stops sight');
  assert.strictEqual(mapMake.cleaned(map), null, 'the kit alone refuses a map with the game\'s rows');
  same(maker.cleaned(JSON.parse(JSON.stringify(map))), map, 'the game\'s maker keeps it');
  throwsNaming(() => mapMake.configured({ tile: {} }), /Kit\.mapMake\.configured: unknown option "tile"; fix:/, 'a misspelt option');
  throwsNaming(() => mapMake.configured({ tiles: { ice: { label: 'Ice', blocksMove: false, blocksSight: false, moveCost: 0 } } }), /tile "ice" .*fix: .*moveCost: a number above 0/, 'a tile that costs nothing to cross');
});

// ---- light levels as rows -------------------------------------------------------------------------------------------

/** A game's own levels: moonlight between dark and dim, and a darkness below dark that night eyes do not see in. */
const GAME_LEVELS = {
  levels: {
    moonlight: { label: 'Moonlight', rank: 0.5, seen: 0.6 },
    deepDark: { label: 'Magical darkness', rank: -1, seen: 0.4 },
  },
};
/** That game's senses: eyes that see by moonlight, and a sense that sees in the magical darkness. */
const GAME_SENSES = {
  moonEyes: { id: 'moon-eyes', label: 'Eyes used to the moon', needs: 'moonlight', range: null },
  devilSight: { id: 'devil-sight', label: 'Sight through magical darkness', needs: 'deepDark', range: 12 },
};
/**
 * A corridor with a glowing stone at its west end: bright for its own cell and the next, then moonlight for three
 * more, and the last cell beyond its reach. The eye stands in that last cell.
 */
const MOON_HALL = {
  rows: ['......'],
  stone: { id: 'stone', x: 0, y: 0, bright: 1, dim: 3, gives: { dim: 'moonlight' } },
  eye: { x: 5, y: 0 },
};
/** One more level than a cell's byte holds, as rows laid over the kit's three. */
const LEVELS_PAST_A_BYTE = 254;

/** The levels and what some eyes see in the moonlit corridor, under the game's levels. */
function moonHallSight(eyeSenses, ambient) {
  const maker = mapMake.configured({ light: GAME_LEVELS });
  const map = maker.lightAdded(mapFrom(MOON_HALL.rows), MOON_HALL.stone);
  const board = maker.boardOf(map);
  const lit = maker.light.levels(board, map.lights, { blocksSight, edges: board.edges, ambient });
  const seen = maker.light.seen(board, [{ ...MOON_HALL.eye, senses: eyeSenses }], lit, { blocksSight, edges: board.edges });
  return { maker, map, lit: Array.from(lit).join(''), seen: Array.from(seen).join(''), rawLit: lit, rawSeen: seen };
}

test('light: the levels are rows, and a caller who configures nothing gets what it always got', () => {
  same(light.LEVEL_ROWS, { dark: { label: 'Dark', rank: 0, seen: 0.5 }, dim: { label: 'Dim light', rank: 1, seen: 0.7 }, bright: { label: 'Bright light', rank: 2, seen: 1 } }, 'the kit\'s three rows');
  same([light.BRIGHTNESS.seenDark, light.BRIGHTNESS.seenDim, light.BRIGHTNESS.seenBright], [light.LEVEL_ROWS.dark.seen, light.LEVEL_ROWS.dim.seen, light.LEVEL_ROWS.bright.seen], 'BRIGHTNESS has each row\'s value');
  const again = light.configured();
  same([again.LEVELS, again.LEVEL_NAMES, again.BRIGHTNESS], [light.LEVELS, light.LEVEL_NAMES, light.BRIGHTNESS], 'configured with nothing: the same tables');
  const map = mapMake.lightAdded(mapFrom(['..#....', '..#....', '..#....']), { ...HALVES.torch, dim: HALVES.torch.bright });
  const board = mapMake.boardOf(map);
  const options = { blocksSight, edges: board.edges };
  const kitLit = light.levels(board, map.lights, options);
  same(Array.from(again.levels(board, map.lights, options)), Array.from(kitLit), 'the same light');
  same(Array.from(light.levels(board, [{ ...map.lights[0], gives: { bright: 'bright', dim: 'dim' } }], options)), Array.from(kitLit), 'a light naming the levels it gives today gives the same light');
});

test('light: a game lays its own levels over the kit\'s: moonlight, and a darkness night eyes do not see through', () => {
  const { maker, lit, rawLit } = moonHallSight(EYES, 'deepDark');
  same(maker.light.LEVELS, { deepDark: 0, dark: 1, moonlight: 2, dim: 3, bright: 4 }, 'each level by its place in rank order');
  same(light.LEVELS, { dark: 0, dim: 1, bright: 2 }, 'and the kit\'s own table is unchanged');
  same(lit, '442220', 'bright near the stone, moonlight further, magical darkness beyond its reach');
  same(moonHallSight(EYES).lit, '442221', 'ambient dark by default');
  same(moonHallSight(EYES, 'deepDark').seen, '110000', 'eyes see only the bright cells, not by moonlight');
  same(moonHallSight([GAME_SENSES.moonEyes], 'deepDark').seen, '111110', 'eyes used to the moon see by moonlight');
  same(moonHallSight([light.SENSES.nightEyes], 'deepDark').seen, '111110', 'night eyes do not see the magical darkness they stand in');
  same(moonHallSight([GAME_SENSES.devilSight], 'deepDark').seen, '111111', 'a sense that needs that darkness sees it');
  const shown = Array.from(maker.light.boardLight(new Uint8Array(rawLit.length).fill(1), null, rawLit));
  const levels = GAME_LEVELS.levels;
  same(shown, Array.from(Float32Array.from([1, 1, levels.moonlight.seen, levels.moonlight.seen, levels.moonlight.seen, levels.deepDark.seen])), 'the Board draws each level by its own row');
  same(Object.keys(maker.light.BRIGHTNESS), ['seenBright', 'seenDim', 'seenMoonlight', 'seenDark', 'seenDeepDark', 'remembered', 'unseen'], 'BRIGHTNESS has a row a level');
});

test('light: configured and the light rows refuse a level that is not in force, naming the fix', () => {
  throwsNaming(() => light.configured({ level: {} }), /Kit\.light\.configured: unknown option "level"; fix: the options are levels/, 'a misspelt option');
  throwsNaming(() => light.configured({ levels: 'all' }), /Kit\.light\.configured: levels is "all"; fix: pass a table of rows by id/, 'levels that are not a table');
  throwsNaming(() => light.configured({ levels: { dusk: { label: 'Dusk', rank: 1, seen: 0.6 } } }), /level "dim" has rank 1, as another level does; fix: give each level its own rank/, 'two levels of one rank');
  throwsNaming(() => light.configured({ levels: { murk: { label: 'Murk', rank: -1, seen: 0.2 } } }), /level "murk" is .*fix: .*seen: a number above 0\.35/, 'a level drawn fainter than memory');
  throwsNaming(() => light.configured({ levels: { 'two words': GAME_LEVELS.levels.moonlight } }), /level "two words" is .*fix: .*under an id/, 'a level whose id is not an id');
  throwsNaming(() => light.configured({ levels: { moonlight: { ...GAME_LEVELS.levels.moonlight, label: '<b>Moon</b>' } } }), /level "moonlight" is .*label a text of/, 'markup in a label');
  const tooMany = Object.fromEntries(Array.from({ length: LEVELS_PAST_A_BYTE }, (_unused, index) => ['level-' + index, { label: 'Level', rank: index + light.LEVEL_NAMES.length, seen: 1 }]));
  throwsNaming(() => light.configured({ levels: tooMany }), /there are 257 levels; fix: at most 256, as a cell's level is one byte/, 'more levels than a byte holds');
  const board = mapMake.boardOf(mapFrom(MOON_HALL.rows));
  throwsNaming(() => light.levels(board, [MOON_HALL.stone], { blocksSight }), /Kit\.light\.levels: light "stone" gives level "moonlight" in its dim range; fix: use one of dark, dim, bright, or add the level with Kit\.light\.configured/, 'a level the kit does not know');
  throwsNaming(() => light.levels(board, [{ ...MOON_HALL.stone, gives: { glow: 'bright' } }], { blocksSight }), /gives a level to "glow", which is not one of its ranges; fix:/, 'a range a light does not have');
  throwsNaming(() => light.glows([{ ...MOON_HALL.stone, gives: 'moonlight' }]), /light "stone" gives "moonlight"; fix: give \{ bright\?: a level id, dim\?: a level id \}/, 'gives that is not a table');
  throwsNaming(() => light.seen(board, [{ ...MOON_HALL.eye, senses: [GAME_SENSES.moonEyes] }], new Uint8Array(board.w), { blocksSight }), /a sense is .*needs "moonlight".*fix: give \{ id, label, needs: "dark"\|"dim"\|"bright"/, 'a sense needing a level the kit does not know');
  throwsNaming(() => light.configured(GAME_LEVELS).levels(board, [], { blocksSight, ambient: 'dusk' }), /ambient is "dusk"; fix: use "deepDark", "dark", "moonlight", "dim" or "bright"/, 'an ambient level not in force');
});

test('configured: a game\'s own light levels reach the map maker, and the kit alone says why it refuses them', () => {
  const { maker, map } = moonHallSight(EYES);
  same(map.lights, [MOON_HALL.stone], 'the maker keeps the level the light gives');
  throwsNaming(() => mapMake.lightAdded(mapFrom(MOON_HALL.rows), MOON_HALL.stone), /Kit\.mapMake\.lightAdded: light "stone" gives level "moonlight" in its dim range; fix:/, 'the kit alone refuses it');
  same(maker.cleaned(JSON.parse(JSON.stringify(map))), map, 'the game\'s maker reads it back');
  const read = mapMake.cleanedOrWhy(JSON.parse(JSON.stringify(map)));
  same([read.ok, read.map], [false, null], 'the kit alone refuses it');
  assert.match(read.why, /^lights\[0\]: light "stone" gives level "moonlight" in its dim range; fix: use one of dark, dim, bright/, 'and says why');
  throwsNaming(() => mapMake.configured({ light: { levels: 'none' } }), /Kit\.light\.configured: levels is "none"/, 'the light options are checked as Kit.light checks them');
});

// ---- switching a light ------------------------------------------------------------------------------------------------

/** Three lamps down a corridor, the middle one coloured. */
const LAMPS = {
  rows: ['.....'],
  list: [
    { id: 'hall', x: 0, y: 0, bright: 0, dim: 0 },
    { id: 'store', x: 2, y: 0, bright: 1, dim: 0, colour: 'amber' },
    { id: 'yard', x: 4, y: 0, bright: 0, dim: 0 },
  ],
};

test('map: lightSwitched puts a light out and lights it again, keeping its place', () => {
  const map = deepFreeze(LAMPS.list.reduce((lit, lamp) => mapMake.lightAdded(lit, lamp), mapFrom(LAMPS.rows)));
  const out = mapMake.lightSwitched(map, 'store', false);
  same(out.lights.map((lamp) => lamp.id), ['hall', 'store', 'yard'], 'the same order');
  same(out.lights[1], { ...LAMPS.list[1], isOn: false }, 'put out, and nothing else changed');
  assert.ok(out.lights[0] === map.lights[0] && out.lights[2] === map.lights[2], 'the other lights are the same rows');
  assert.strictEqual(map.lights[1].isOn, undefined, 'the map handed in is unchanged');
  const lampCell = LAMPS.list[1].x;
  same([at(sightOn(map, []).lit, map, lampCell, 0), at(sightOn(out, []).lit, out, lampCell, 0)], [light.LEVELS.bright, light.LEVELS.dark], 'its cell goes dark');
  const back = mapMake.lightSwitched(out, 'store', true);
  same([back.lights.map((lamp) => lamp.id), back.lights[1].isOn], [['hall', 'store', 'yard'], true], 'lit again, still in its place');
  same(mapMake.lightAdded(mapMake.lightRemoved(map, 'store'), { ...LAMPS.list[1], isOn: false }).lights.map((lamp) => lamp.id), ['hall', 'yard', 'store'], 'where removing and adding it would have moved it to the end');
  throwsNaming(() => mapMake.lightSwitched(map, 'cellar', false), /Kit\.mapMake\.lightSwitched: no light has id "cellar"; fix: use one of hall, store, yard/, 'an unknown light');
  throwsNaming(() => mapMake.lightSwitched(map, 'store', 'off'), /Kit\.mapMake\.lightSwitched: isOn is "off"; fix: true to light it, false to put it out/, 'isOn that is not true or false');
});

// ---- plain text, ids and quoted values --------------------------------------------------------------------------------

/** Unusual characters a saved or pasted text could hold, each made from its code point. */
const ODD = {
  NUL: String.fromCodePoint(0x0),
  TAB: String.fromCodePoint(0x9),
  NEW_LINE: String.fromCodePoint(0xa),
  DELETE: String.fromCodePoint(0x7f),
  /** A C1 control character: the old "next line". */
  NEXT_LINE: String.fromCodePoint(0x85),
  NO_BREAK_SPACE: String.fromCodePoint(0xa0),
  E_ACUTE: String.fromCodePoint(0xe9),
  CYRILLIC_A: String.fromCodePoint(0x430),
  ZERO_WIDTH_SPACE: String.fromCodePoint(0x200b),
  RIGHT_TO_LEFT_MARK: String.fromCodePoint(0x200f),
  LINE_SEPARATOR: String.fromCodePoint(0x2028),
  PARAGRAPH_SEPARATOR: String.fromCodePoint(0x2029),
  /** Turns the text after it to run right to left, so "cellar" can read as another word. */
  RIGHT_TO_LEFT_OVERRIDE: String.fromCodePoint(0x202e),
  FIRST_STRONG_ISOLATE: String.fromCodePoint(0x2068),
  /** Half of a surrogate pair, alone: not a character. */
  LONE_HIGH_SURROGATE: String.fromCodePoint(0xd800),
  FULLWIDTH_A: String.fromCodePoint(0xff21),
  /** "Cellar" in Chinese, three characters. */
  CJK_CELLAR: String.fromCodePoint(0x5730, 0x4e0b, 0x5ba4),
  /** A family emoji: three people joined by zero-width joiners, one picture drawn from five code points. */
  FAMILY: String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
};
/** The longest label the tests hand in: the kit's LABEL_LENGTH. */
const TEXT_MOST = doors.LIMITS.LABEL_LENGTH;
/** The most characters a reason for refusing a map may run to, whatever the file holds. */
const REASON_MOST = 400;
/** A text far longer than any limit. */
const HUGE = 'x'.repeat(1000000);

test('doors: isPlainText lets through text safe to draw and refuses what is not', () => {
  const plain = ['', 'The cellar', 'Caf' + ODD.E_ACUTE, ODD.CJK_CELLAR, ODD.FAMILY, 'Tom & Jerry', 'say "hi" = \'hi\'', 'x'.repeat(TEXT_MOST), 'a' + ODD.NO_BREAK_SPACE + 'b', ODD.CYRILLIC_A + 'b', 'a' + ODD.ZERO_WIDTH_SPACE + 'b'];
  plain.forEach((text, index) => assert.strictEqual(doors.isPlainText(text, TEXT_MOST), true, 'plain text ' + index));
  const notPlain = {
    nul: 'a' + ODD.NUL, tab: 'a' + ODD.TAB + 'b', newLine: 'a' + ODD.NEW_LINE + 'b', delete: 'a' + ODD.DELETE, nextLine: 'a' + ODD.NEXT_LINE,
    lineSeparator: 'a' + ODD.LINE_SEPARATOR + 'b', paragraphSeparator: 'a' + ODD.PARAGRAPH_SEPARATOR, override: ODD.RIGHT_TO_LEFT_OVERRIDE + 'rallec',
    mark: 'a' + ODD.RIGHT_TO_LEFT_MARK, isolate: ODD.FIRST_STRONG_ISOLATE + 'a', loneSurrogate: 'a' + ODD.LONE_HIGH_SURROGATE + 'b',
    markupOpen: '<b>bold', markupClose: 'a > b', tooLong: 'x'.repeat(TEXT_MOST + 1),
  };
  Object.entries(notPlain).forEach(([what, text]) => assert.strictEqual(doors.isPlainText(text, TEXT_MOST), false, what));
  [null, undefined, BELL_CODE, Object('text'), ['text'], { text: 'text' }].forEach((value, index) => assert.strictEqual(doors.isPlainText(value, TEXT_MOST), false, 'not a string ' + index));
  assert.strictEqual(doors.isPlainText('text', Number.NaN), false, 'a length that is not a number lets nothing through');
  assert.strictEqual(doors.isPlainText('text', undefined), false, 'nor does no length');
});

test('doors: isId lets through ASCII ids only, and words like "constructor" too', () => {
  const ids = ['a', 'A-b_9', '9lives', 'constructor', 'toString', 'x'.repeat(doors.LIMITS.ID_LENGTH)];
  ids.forEach((id) => assert.strictEqual(doors.isId(id), true, id));
  const notIds = ['', '-a', '_a', '__proto__', 'two words', 'a.b', 'a/b', 'a:b', 'caf' + ODD.E_ACUTE, ODD.CYRILLIC_A, ODD.FULLWIDTH_A, 'a' + ODD.NEW_LINE, 'a' + ODD.ZERO_WIDTH_SPACE, 'x'.repeat(doors.LIMITS.ID_LENGTH + 1)];
  notIds.forEach((id, index) => assert.strictEqual(doors.isId(id), false, 'not an id ' + index));
  [null, undefined, BELL_CODE, Object('a'), ['a']].forEach((value, index) => assert.strictEqual(doors.isId(value), false, 'not a string ' + index));
  assert.strictEqual(doors.isId('abc', 2), false, 'longer than the length asked for');
  assert.strictEqual(doors.isId('a', Number.NaN), false, 'a length that is not a number lets nothing through');
});

test('doors: quoted shows short plain text and describes anything else', () => {
  same(doors.quoted('cellar'), '"cellar"', 'short plain text, quoted');
  same(doors.quoted('x'.repeat(TEXT_MOST)), 'a text of ' + TEXT_MOST + ' characters', 'long text, described');
  same(doors.quoted(ODD.RIGHT_TO_LEFT_OVERRIDE + 'a'), 'a text of 2 characters that is not plain text', 'odd text, described');
  same([doors.quoted(-0), doors.quoted(Number.NaN), doors.quoted(true), doors.quoted(null), doors.quoted(undefined)], ['0', 'NaN', 'true', 'null', 'undefined'], 'numbers and the rest as themselves');
  same([doors.quoted([1, 2]), doors.quoted({ a: 1 }), doors.quoted(() => 1)], ['a list of 2', 'an object', 'a function'], 'lists, objects and functions described');
});

// ---- saved maps: reasons and unusual input ----------------------------------------------------------------------------

/** The map FULL builds, through JSON, as a saved file gives it. */
const savedFull = () => JSON.parse(JSON.stringify(fullMap()));

test('cleanedOrWhy: a map it keeps comes back with ok, and cleaned is its map', () => {
  const saved = savedFull();
  const read = mapMake.cleanedOrWhy(saved);
  same([read.ok, read.why], [true, null], 'kept');
  same(read.map, fullMap(), 'the same map');
  same(mapMake.cleaned(saved), read.map, 'cleaned gives the same map');
  const refusedRead = mapMake.cleanedOrWhy({ ...saved, tiles: saved.tiles.slice(1) });
  same([refusedRead.ok, refusedRead.map], [false, null], 'refused');
  assert.strictEqual(mapMake.cleaned({ ...saved, tiles: saved.tiles.slice(1) }), null, 'and cleaned gives null, as it always has');
});

test('cleanedOrWhy: each refusal names the part, the row, the bound and the fix', () => {
  const saved = savedFull();
  const { LIMITS } = mapMake;
  const lamp = saved.lights[0];
  const tooMany = (count, row) => Array.from({ length: count }, (_unused, index) => ({ ...row, id: 'row-' + index }));
  const withLava = saved.tiles.map((tile, index) => (index === saved.w + 1 ? 'lava' : tile));
  [
    ['a board over the largest side', { w: LIMITS.SIDE_MAX + 1 }, /^the map is 129 by 6 cells; fix: whole numbers from 1 to 128 \(SIDE_MAX\)$/],
    ['tiles that do not fill the board', { tiles: saved.tiles.slice(1) }, /^tiles holds 47 rows; fix: exactly 48 \(one a cell of a map 8 by 6\)$/],
    ['an unknown tile', { tiles: withLava }, /^tiles\[9\]: cell \(1, 1\) holds "lava", which is not a tile in force; fix: use one of floor, wall, rough, water, pit/],
    ['an unknown wall kind', { walls: [{ x: 1, y: 1, side: 'north', kind: 'hedge' }] }, /^walls\[0\]: the wall at \(1, 1\) is of kind "hedge", which is not a wall kind in force; fix: use one of wall, window, curtain, rail$/],
    ['a wall off the board', { walls: [{ x: saved.w, y: 1, side: 'west', kind: 'wall' }] }, /^walls\[0\]: the wall is at \(8, 1\), off a map 8 by 6; fix: x from 0 to 7 and y from 0 to 5$/],
    ['a door id with a space', { doors: [shutDoor({ id: 'two words' })] }, /^doors\[0\]: door id "two words" is not an id; fix:/],
    ['markup in a door label', { doors: [shutDoor({ label: '<b>open me</b>' })] }, /^doors\[0\]: door "cellar" has label a text of 14 characters that is not plain text; fix: plain text of at most 60 characters \(LABEL_LENGTH\)/],
    ['more lights than the limit', { lights: tooMany(LIMITS.LIGHTS_MAX + 1, lamp) }, /^lights holds 257 rows; fix: at most 256 \(LIGHTS_MAX\)$/],
    ['a light reaching too far', { lights: [{ ...lamp, bright: LIMITS.LIGHT_REACH_MAX + 1 }] }, /^lights\[0\]: light "lamp" reaches 65 and 3 cells; fix: at most 64 each \(LIGHT_REACH_MAX\)$/],
    ['a region label that is too long', { regions: [{ ...saved.regions[0], label: 'x'.repeat(LIMITS.LABEL_LENGTH + 1) }] }, /^regions\[0\]: region "store" has label a text of 61 characters; fix: .*\(LABEL_LENGTH\)/],
    ['a region cell off the board', { regions: [{ ...saved.regions[0], cells: [{ x: -1, y: 0 }] }] }, /^regions\[0\]: region "store", cells\[0\]: the cell is at \(-1, 0\), off a map 8 by 6/],
    ['a script address for a picture', { art: [{ ...saved.art[0], src: 'javascript:alert(1)' }] }, /^art\[0\]: picture "plan" has src "javascript:alert\(1\)"; fix: a path, an https address or a data:image address/],
    ['two doors with one id', { doors: [shutDoor(), shutDoor({ x: 1 })] }, /^doors\[1\]: id "cellar" is the id of doors\[0\] too; fix: give each door its own id$/],
    ['no lights list', { lights: undefined }, /^lights is undefined; fix: a list of rows, empty for none$/],
  ].forEach(([what, overrides, reason]) => {
    const read = mapMake.cleanedOrWhy({ ...saved, ...overrides });
    assert.strictEqual(read.ok, false, what);
    assert.match(read.why, reason, what);
  });
  assert.match(mapMake.cleanedOrWhy(saved, { SIDE_MAX: saved.w - 1 }).why, /^the map is 8 by 6 cells; fix: whole numbers from 1 to 7 \(SIDE_MAX\)$/, 'a caller\'s own smaller limit is named with its value');
});

test('cleanedOrWhy: a reason is short plain text, whatever the file holds', () => {
  const saved = savedFull();
  const lamp = saved.lights[0];
  const hostile = [
    HUGE,
    [saved],
    { ...saved, w: HUGE },
    { ...saved, tiles: [HUGE, ...saved.tiles.slice(1)] },
    { ...saved, lights: [{ ...lamp, id: HUGE }] },
    { ...saved, lights: [{ ...lamp, x: HUGE }] },
    { ...saved, lights: [{ ...lamp, isOn: HUGE }] },
    { ...saved, lights: [{ ...lamp, colour: ODD.RIGHT_TO_LEFT_OVERRIDE + HUGE }] },
    { ...saved, lights: [{ ...lamp, gives: { dim: HUGE } }] },
    { ...saved, doors: [shutDoor({ id: HUGE })] },
    { ...saved, doors: [shutDoor({ x: HUGE })] },
    { ...saved, doors: [shutDoor({ state: ODD.NEW_LINE + HUGE })] },
    { ...saved, regions: [{ ...saved.regions[0], label: ODD.LINE_SEPARATOR + '<script>' }] },
    { ...saved, art: [{ ...saved.art[0], src: 'https://' + HUGE }] },
    { ...saved, art: [{ ...saved.art[0], x: HUGE }] },
    { ...saved, walls: [{ x: 0, y: 0, side: HUGE, kind: 'wall' }] },
  ];
  hostile.forEach((value, index) => {
    const read = mapMake.cleanedOrWhy(value);
    assert.strictEqual(read.ok, false, 'refused ' + index);
    assert.ok(doors.isPlainText(read.why, REASON_MOST), 'reason ' + index + ' is plain text of at most ' + REASON_MOST + ' characters: ' + read.why.slice(0, REASON_MOST));
  });
});

/** A saved map's lists with one row changed, for the unusual-input table. */
const withRow = (saved, part, changes) => ({ ...saved, [part]: [{ ...saved[part][0], ...changes }, ...saved[part].slice(1)] });
/** Picture addresses: those a saved map may hold, and those it may not. */
const PICTURE_ADDRESSES = {
  kept: ['art/cellar.png', 'art/./cellar.png', 'art/..png', 'https://example.org/plan.png?size=2#top', 'https://example.org:8443/plan.png', 'data:image/png;base64,iVBORw0KGgo='],
  refused: [
    '../secret.png', 'art/../../secret.png', '..', '/etc/plan.png', 'https://good.example@other.example/plan.png', 'HTTPS://example.org/plan.png',
    'http://example.org/plan.png', '//example.org/plan.png', 'https:///plan.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+',
    'art/plan .png', 'art/plan.png' + ODD.NEW_LINE, 'x'.repeat(mapMake.LIMITS.SOURCE_LENGTH + 1),
  ],
};
/** Light colours: those a saved map may hold, and those it may not. */
const LIGHT_COLOURS = {
  kept: ['#abc', '#abcd', '#a1b2c3', '#a1b2c3d4', 'amber', 'seat-blue', '--board-accent'],
  refused: ['', 'red;background:url(x)', 'rgb(1, 2, 3)', '#12345', '#ggg', '-amber', 'amber' + ODD.ZERO_WIDTH_SPACE],
};
/** Where the picture of FULL may lie: wholly on the map, in cells, fractions and all. */
const PICTURE_PLACES = { inside: { x: 0.5, y: 0.25, w: 7.5, h: 5.75 }, overhanging: { x: 1, w: 8 }, beyond: { x: 8, w: 0.5 } };

test('cleaned: unusual input of every kind a saved or pasted map could hold', () => {
  const saved = savedFull();
  const lamp = saved.lights[0];
  const holes = new Array(saved.tiles.length);
  holes[0] = 'floor';
  const prototypeKey = JSON.parse(JSON.stringify(saved).replace('{', '{"__proto__":{"isPolluted":true},'));
  const refusals = [
    // odd numbers
    ['w as text', { ...saved, w: '8' }, /^the map is "8" by 6 cells/],
    ['no size at all', {}, /^the map has no w and no h; fix: give w and h, whole numbers from 1 to 128 \(SIDE_MAX\)$/],
    ['no height', { ...saved, h: undefined }, /^the map has no h; fix: give w and h/],
    ['w with a fraction', { ...saved, w: 8.5 }, /^the map is 8\.5 by 6 cells/],
    ['w that is not a number', { ...saved, w: Number.NaN }, /^the map is NaN by 6/],
    ['h of infinity', { ...saved, h: Number.POSITIVE_INFINITY }, /^the map is 8 by Infinity/],
    ['a light reach that is not a number', withRow(saved, 'lights', { bright: Number.NaN }), /^lights\[0\]: light "lamp" has bright NaN and dim 3; fix: give each as cells, 0 or more$/],
    ['a light at a fraction of a cell', withRow(saved, 'lights', { x: 1.5 }), /^lights\[0\]: light "lamp" is at \(1\.5, 2\); fix: give the cell it stands on as whole numbers$/],
    ['a light far off the map', withRow(saved, 'lights', { x: 1e21 }), /^lights\[0\]: light "lamp" is at \(1e\+21, 2\), off a map 8 by 6/],
    ['a door column as text', { ...saved, doors: [shutDoor({ x: '3' })] }, /^doors\[0\]: door "cellar" is at \("3", /],
    ['a door past any column of the map', { ...saved, doors: [shutDoor({ x: 100 })] }, /^doors\[0\]: door "cellar" is at \(100, \d+\), past column or row 7; fix: put it on the map$/],
    ['a picture more than opaque', withRow(saved, 'art', { opacity: 1.5 }), /^art\[0\]: picture "plan" has opacity 1\.5; fix: a number from 0 to 1/],
    // odd shapes
    ['the map as a list', [saved], /^the map is a list of 1; fix: a saved map is an object/],
    ['the map as its own JSON text', JSON.stringify(saved), /^the map is a text of \d+ characters/],
    ['tiles as an object with a length', { ...saved, tiles: { length: saved.tiles.length, 0: 'floor' } }, /^tiles is an object; fix: a list of rows/],
    ['tiles with holes', { ...saved, tiles: holes }, /^tiles\[1\]: cell \(1, 0\) holds undefined, which is not a tile in force/],
    ['a tile named like a member of every object', { ...saved, tiles: ['constructor', ...saved.tiles.slice(1)] }, /^tiles\[0\]: cell \(0, 0\) holds "constructor", which is not a tile in force/],
    ['a door that is a list', { ...saved, doors: [['cellar']] }, /^doors\[0\]: the door is a list of 1; fix: pass \{ id, x, y, side, state \}/],
    ['region cells that are not a list', withRow(saved, 'regions', { cells: 'all' }), /^regions\[0\]: region "store" has cells "all"; fix: a list of \{ x, y \}/],
    ['a region cell that is null', withRow(saved, 'regions', { cells: [null] }), /^regions\[0\]: region "store", cells\[0\]: is null; fix: give \{ x, y \}/],
    ['the levels a light gives as a list', withRow(saved, 'lights', { gives: ['bright'] }), /^lights\[0\]: light "lamp" gives a list of 1; fix:/],
    // repeats
    ['one boundary with two walls, named from either side', { ...saved, walls: [{ x: 3, y: 2, side: 'east', kind: 'curtain' }, { x: 4, y: 2, side: 'west', kind: 'wall' }] }, /^walls\[1\]: stands on the boundary walls\[0\] stands on; fix: one wall a boundary/],
    ['two doors in one place', { ...saved, doors: [shutDoor(), shutDoor({ id: 'cellar-2' })] }, /^doors\[1\]: stands where doors\[0\] stands; fix: one door a boundary or cell/],
    ['two lights with one id', { ...saved, lights: [lamp, { ...lamp, x: 1 }] }, /^lights\[1\]: id "lamp" is the id of lights\[0\] too; fix: give each light its own id$/],
    ['two pictures with one id', { ...saved, art: [saved.art[0], saved.art[0]] }, /^art\[1\]: id "plan" is the id of art\[0\] too; fix: give each picture its own id$/],
    // off the map
    ['a wall above the map', { ...saved, walls: [{ x: 1, y: -1, side: 'south', kind: 'wall' }] }, /^walls\[0\]: the wall is at \(1, -1\), off a map 8 by 6/],
    ['a door below the map', { ...saved, doors: [shutDoor({ y: saved.h })] }, /^doors\[0\]: door "cellar" is at \(\d+, 6\), off a map 8 by 6/],
    ['a light left of the map', withRow(saved, 'lights', { x: -1 }), /^lights\[0\]: light "lamp" is at \(-1, 2\), off a map 8 by 6/],
    ['a picture hanging over the edge', withRow(saved, 'art', PICTURE_PLACES.overhanging), /^art\[0\]: picture "plan" lies at \(1, 0\) and is 8 by 6; fix: place it wholly on the map 8 by 6, in cells$/],
    ['a picture beyond the edge', withRow(saved, 'art', PICTURE_PLACES.beyond), /^art\[0\]: picture "plan" lies at \(8, 0\)/],
    // odd text and ids
    ['a label that turns its text round', withRow(saved, 'regions', { label: ODD.RIGHT_TO_LEFT_OVERRIDE + 'erots' }), /^regions\[0\]: region "store" has label a text of 6 characters that is not plain text/],
    ['a label with a line separator', withRow(saved, 'regions', { label: 'The' + ODD.LINE_SEPARATOR + 'store' }), /that is not plain text/],
    ['a label with half a character', withRow(saved, 'regions', { label: 'The store' + ODD.LONE_HIGH_SURROGATE }), /that is not plain text/],
    ['a label with a C1 control', withRow(saved, 'regions', { label: 'The store' + ODD.NEXT_LINE }), /that is not plain text/],
    ['a door key with a new line', { ...saved, doors: [shutDoor({ key: 'iron' + ODD.NEW_LINE + 'key' })] }, /^doors\[0\]: door "cellar" has key a text of 8 characters that is not plain text; fix: plain text of at most 40 characters \(KEY_LENGTH\)/],
    ['a light id with an accent', withRow(saved, 'lights', { id: 'caf' + ODD.E_ACUTE }), /^lights\[0\]: the light id ".+" is not an id; fix: up to 40 letters, digits/],
    ['a light id in another script that looks the same', withRow(saved, 'lights', { id: ODD.CYRILLIC_A + 'mber' }), /^lights\[0\]: the light id ".+" is not an id/],
    ['a door id named like the object prototype', { ...saved, doors: [shutDoor({ id: '__proto__' })] }, /^doors\[0\]: door id "__proto__" is not an id/],
  ];
  refusals.forEach(([what, value, reason]) => {
    const read = mapMake.cleanedOrWhy(value);
    assert.strictEqual(read.ok, false, what);
    assert.match(read.why, reason, what);
    assert.strictEqual(mapMake.cleaned(value), null, what + ': cleaned gives null');
  });
  PICTURE_ADDRESSES.refused.forEach((src) => assert.match(mapMake.cleanedOrWhy(withRow(saved, 'art', { src })).why || '', /^art\[0\]: picture "plan" has src .*; fix: a path, an https address/, 'refused picture address ' + src.slice(0, TEXT_MOST)));
  PICTURE_ADDRESSES.kept.forEach((src) => same(mapMake.cleaned(withRow(saved, 'art', { src })).art[0].src, src, 'kept picture address ' + src));
  LIGHT_COLOURS.refused.forEach((colour) => assert.match(mapMake.cleanedOrWhy(withRow(saved, 'lights', { colour })).why || '', /^lights\[0\]: light "lamp" has colour .*; fix: a colour as "#"/, 'refused colour ' + colour));
  LIGHT_COLOURS.kept.forEach((colour) => same(mapMake.cleaned(withRow(saved, 'lights', { colour })).lights[0].colour, colour, 'kept colour ' + colour));
  // What is kept, and how.
  same(mapMake.cleaned(withRow(saved, 'lights', { x: -0 })).lights[0].x, 0, 'minus nought is the column 0');
  same(mapMake.cleaned(withRow(saved, 'art', PICTURE_PLACES.inside)).art[0], { ...saved.art[0], ...PICTURE_PLACES.inside }, 'a picture at fractions of a cell, wholly on the map');
  const repeatedCells = [saved.regions[0].cells[0], saved.regions[0].cells[0]];
  same(mapMake.cleaned(withRow(saved, 'regions', { cells: repeatedCells })).regions[0].cells, repeatedCells, 'a region cell named twice is kept as regionSet keeps it');
  same(mapMake.cleaned(withRow(saved, 'regions', { cells: [{ ...repeatedCells[0], z: 1, onclick: 'x' }] })).regions[0].cells, [repeatedCells[0]], 'fields a cell does not have are dropped');
  ['The store ' + ODD.FAMILY, ODD.CJK_CELLAR, 'Tom & Jerry', 'Caf' + ODD.E_ACUTE].forEach((label) => same(mapMake.cleaned(withRow(saved, 'regions', { label })).regions[0].label, label, 'a label in any script: ' + label));
  const keptPrototype = mapMake.cleaned(prototypeKey);
  same(keptPrototype, saved, 'a "__proto__" key in the file is dropped like any unknown field');
  assert.ok(Object.getOwnPropertyDescriptor(keptPrototype, '__proto__') === undefined && keptPrototype.isPolluted === undefined && ({}).isPolluted === undefined, 'and changes no prototype');
  same(mapMake.cleaned(withRow(saved, 'lights', { gives: { bright: 'dim' } })).lights[0].gives, { bright: 'dim' }, 'the levels a light gives are kept');
});

// ---- a map as a scene, and a view as a map (the contract with Kit.viewerView) --------------------------------------

/**
 * A view written by hand in the shape Kit.viewerView.of gives (round1 contract): a board 3 by 2 whose unknown cells
 * are null, walls and doors shown now and last seen, a light, a region, and a kind the map does not hold (pieces).
 */
const HAND_VIEW = {
  viewer: 'ana',
  board: { w: 3, h: 2, tiles: ['floor', 'floor', null, 'wall', null, null], seen: [1, 1, 0, 1, 0, 0], light: [1, 1, 0, 1, 0, 0] },
  things: {
    walls: [{ x: 0, y: 0, side: 'east', kind: 'wall' }],
    doors: [{ id: 'gate', x: 1, y: 0, side: 'south', state: 'shut', label: 'The gate' }],
    lights: [{ id: 'lamp', x: 0, y: 0, bright: 1, dim: 2, colour: '#ffcc88', isOn: true }],
    regions: [{ id: 'hall', label: 'The hall', look: 'first', cells: [{ x: 0, y: 0 }] }],
    pieces: [{ id: 'hero', x: 0, y: 0 }],
  },
  lastSeen: {
    walls: [{ x: 0, y: 1, side: 'north', kind: 'curtain' }],
    doors: [{ id: 'hatch', x: 2, y: 1, side: null, state: 'shut' }],
  },
};
const handView = (changes = {}) => deepFreeze({ ...JSON.parse(JSON.stringify(HAND_VIEW)), ...changes });
const handThings = (changes) => ({ ...JSON.parse(JSON.stringify(HAND_VIEW.things)), ...changes });

test('sceneOf: a made map as board and things, plain copies with nothing added', () => {
  const map = deepFreeze(fullMap());
  const scene = mapMake.sceneOf(map);
  same(scene.board, { w: map.w, h: map.h, tiles: map.tiles }, 'the board: the size and the tiles');
  same(Object.keys(scene.things), ['walls', 'doors', 'lights', 'regions', 'art'], 'each of the map\'s lists is a kind of thing');
  ['walls', 'doors', 'lights', 'regions', 'art'].forEach((part) => same(scene.things[part], map[part], part + ': the rows as they are'));
  scene.things.regions[0].cells.push({ x: 5, y: 5 });
  scene.board.tiles[0] = 'pit';
  assert.ok(!Object.isFrozen(scene.things.doors[0]), 'the copies are the caller\'s to change');
  same(map.regions[0].cells, FULL.region.cells, 'and changing them changes nothing in the map');
  throwsNaming(() => mapMake.sceneOf({ w: 1, h: 1 }), /^Kit\.mapMake\.sceneOf: /, 'a value that is not a map is refused, naming sceneOf');
});

test('mapOfView: a view written in the contract\'s shape comes back as a map holding only what the view holds', () => {
  const map = mapMake.mapOfView(handView());
  same([map.w, map.h, map.tiles], [HAND_VIEW.board.w, HAND_VIEW.board.h, HAND_VIEW.board.tiles], 'the board, null where the viewer knows nothing');
  same(map.walls, [...HAND_VIEW.things.walls, ...HAND_VIEW.lastSeen.walls], 'walls shown now, then those last seen');
  same(map.doors.map((door) => [door.id, door.x, door.y, door.side, door.state]), [['gate', 1, 0, 'south', 'shut'], ['hatch', 2, 1, null, 'shut']], 'doors the same way');
  same(map.doors[0].label, 'The gate', 'a door keeps its label');
  same(map.lights, HAND_VIEW.things.lights, 'the lights');
  same(map.regions, [{ id: 'hall', label: 'The hall', cells: [{ x: 0, y: 0 }], look: 'first' }], 'the regions');
  same([map.art, map.pieces], [[], undefined], 'no art in the view gives none; a kind the map does not hold is left out');
  const made = fullMap();
  const scene = mapMake.sceneOf(made);
  same(mapMake.mapOfView({ viewer: 'gm', board: scene.board, things: scene.things, lastSeen: {} }), made, 'a view of a whole map is that map again');
});

test('mapOfView: a view of the wrong shape or with hostile rows is refused, naming the part and the fix', () => {
  const tooLong = 'x'.repeat(mapMake.LIMITS.LABEL_LENGTH + 1);
  [
    ['no view', null, /the view is null; fix: pass what Kit\.viewerView\.of returned/],
    ['a view with no board', { viewer: 'ana', things: {} }, /the view is an object with viewer, things/],
    ['a board made by a class', { ...HAND_VIEW, board: new (class Board {})() }, /the view is an object/],
    ['walls that are not a list', handView({ things: handThings({ walls: 'all' }) }), /the view's walls is not a list/],
    ['a lastSeen that is a list', handView({ lastSeen: [] }), /the view's lastSeen is /],
    ['an unknown tile', handView({ board: { ...HAND_VIEW.board, tiles: ['lava', ...HAND_VIEW.board.tiles.slice(1)] } }), /in the view, tiles\[0\]: cell \(0, 0\) holds "lava", which is not a tile in force/],
    ['too few tiles', handView({ board: { ...HAND_VIEW.board, tiles: HAND_VIEW.board.tiles.slice(1) } }), /in the view, /],
    ['markup in a door label', handView({ things: handThings({ doors: [{ ...HAND_VIEW.things.doors[0], label: '<b>open</b>' }] }) }), /in the view, doors\[0\]: /],
    ['a region label too long', handView({ things: handThings({ regions: [{ ...HAND_VIEW.things.regions[0], label: tooLong }] }) }), /in the view, regions\[0\]: /],
    ['a door shown now and last seen under one id', handView({ lastSeen: { ...HAND_VIEW.lastSeen, doors: [{ ...HAND_VIEW.lastSeen.doors[0], id: 'gate' }] } }), /in the view, /],
  ].forEach(([what, view, pattern]) => throwsNaming(() => mapMake.mapOfView(view), new RegExp('^Kit\\.mapMake\\.mapOfView: ' + pattern.source), what));
  assert.doesNotThrow(() => mapMake.mapOfView(handView()), 'the view they were made from is kept');
  assert.doesNotThrow(() => mapMake.mapOfView(handView({ lastSeen: undefined })), 'a view with nothing last seen is kept');
  same(mapMake.cleanedOrWhy({ ...fullMap(), tiles: [null, ...fullMap().tiles.slice(1)] }).ok, false, 'a saved map may not hold a null tile: only a view knows nothing of a cell');
});

test('boardOf: a null tile is a cell with no ground, and a door there costs what blank ground costs', () => {
  const map = mapMake.mapOfView(handView());
  const board = mapMake.boardOf(map);
  assert.ok(board.get(2, 0) === null && board.get(1, 1) === null, 'a cell the viewer knows nothing of holds null, so the Board draws nothing');
  same(board.get(0, 0), mapMake.TILES.floor, 'a known cell holds its tile\'s row');
  const hatch = board.get(2, 1);
  same([hatch.isDoor, hatch.doorId, hatch.moveCost], [true, 'hatch', mapMake.TILES[mapMake.blank(1, 1).tiles[0]].moveCost], 'a door on a cell with no ground still stands, as a door');
  same(board.edges.rows.map((row) => row.kind || row.id).sort(), ['curtain', 'gate', 'wall'], 'the walls and the sided door are edges');
  same(mapMake.rooms(map).length > 0, true, 'rooms read the map: no ground is not floor');
  throwsNaming(() => mapMake.boardOf({ ...map, tiles: ['lava', ...map.tiles.slice(1)] }), /^Kit\.mapMake\.boardOf: cell \(0, 0\) holds unknown tile "lava"/, 'an unknown tile is still refused');
});

// ---- door looks, a game's words and a game's own fields ----------------------------------------------------------

test('doors: a state may look like another; lookOf says what a viewer who does not own the door is told', () => {
  same([doors.STATES.locked.looksLike, doors.lookOf('locked'), doors.lookOf('shut'), doors.lookOf('open')], ['shut', 'shut', 'shut', 'open'], 'a locked door looks shut; the others look as they are');
  const barred = { label: 'Barred', blocksMove: true, blocksSight: true, looksLike: 'shut' };
  const game = doors.configured({ states: { barred, ajar: { label: 'Ajar', blocksMove: false, blocksSight: false, looksLike: 'ajar' } } });
  same([game.lookOf('barred'), game.lookOf('ajar'), game.lookOf('locked')], ['shut', 'ajar', 'shut'], 'a game\'s state looks like what it says, or itself');
  same(mapMake.configured({ doors: { states: { barred } } }).doors.lookOf('barred'), 'shut', 'the same through a configured map maker');
  throwsNaming(() => doors.lookOf('barred'), /^Kit\.doors\.lookOf: unknown state "barred"; fix: /, 'a state not in force is refused');
  throwsNaming(() => doors.configured({ states: { veiled: { ...barred, looksLike: 'ghost' } } }), /state "veiled" looks like "ghost", which is not a state in force; fix: /, 'a look that names no state is refused');
  throwsNaming(() => doors.configured({ states: { veiled: { ...barred, looksLike: 'locked' } } }), /state "veiled" looks like "locked", which looks like "shut" in turn; fix: name the state it is shown as, "shut"/, 'a look that is itself a look is refused, so lookOf is one step');
  throwsNaming(() => doors.configured({ states: { veiled: { ...barred, looksLike: 'two words' } } }), /state "veiled" is .*looksLike\?: a state id/, 'a look that is not an id is refused');
  throwsNaming(() => doors.configured({ states: { shut: { label: 'Shut', blocksMove: true, blocksSight: true, looksLike: 'locked' } } }), /state "shut" looks like "locked", which looks like "shut" in turn/, 'replacing a state the kit\'s locked row looks like is checked too');
});

test('doors: a game gives its own words for a refusal; the kit\'s are the default', () => {
  same(doors.WORDS, { needsKey: 'Needs the key', noLock: 'This door has no lock', notAllowed: 'Not allowed now', wrongState: 'The door is {state}' }, 'the kit\'s words');
  same(doors.acted(shutDoor({ state: 'locked' }), 'open').why, 'The door is locked', 'the kit\'s sentence for a door in the wrong state');
  const words = { needsKey: 'You lack the key', noLock: 'Nothing to lock', notAllowed: 'Not on your turn', wrongState: 'It is {state}, so that cannot be done' };
  const game = doors.configured({ words, allows: () => false });
  same(game.choices(shutDoor()).map((choice) => choice.why), ['Not on your turn', 'You lack the key'], 'a refusal in the game\'s words');
  same(game.choices(shutDoor({ key: null })).map((choice) => choice.why), ['Not on your turn', 'Nothing to lock'], 'no lock in the game\'s words');
  same(game.acted(shutDoor({ state: 'open' }), 'open').why, 'It is open, so that cannot be done', 'the wrong state in the game\'s words, the state named where it says');
  same(doors.configured({ words: { needsKey: 'Locked fast' } }).WORDS, { ...doors.WORDS, needsKey: 'Locked fast' }, 'words not given stay the kit\'s');
  same(mapMake.configured({ doors: { words } }).doors.WORDS, words, 'the same through a configured map maker');
  [
    ['not a table', 'Locked', /words is "Locked"; fix: /],
    ['an unknown word', { locked: 'x' }, /unknown word "locked"; fix: the words are needsKey, noLock, notAllowed, wrongState/],
    ['markup', { needsKey: '<b>no</b>' }, /word needsKey is .*; fix: plain text of 1 to 120 characters/],
    ['empty', { noLock: '' }, /word noLock is ""; fix: /],
    ['too long', { notAllowed: 'x'.repeat(121) }, /word notAllowed is /],
    ['not text', { wrongState: 7 }, /word wrongState is 7; fix: /],
    ['a control character', { needsKey: 'No' + String.fromCharCode(BELL_CODE) }, /word needsKey is /],
  ].forEach(([what, given, pattern]) => throwsNaming(() => doors.configured({ words: given }), new RegExp('^Kit\\.doors\\.configured: ' + pattern.source), what));
});

/** A game's own fields on a wall kind and a door state (difficulty numbers of some rule system). */
const GAME_FIELDS = { climbDifficulty: 12, breakDifficulty: 20 };
/** The size of the strip the own-field test paints: forest, a barred door on a boundary, a barred trap door. */
const STRIP = { w: 3, h: 1 };
/** Nesting well under the kit's bound on a game's own fields, and well over it. */
const SHALLOW_NESTING = 3;
const DEEP_NESTING = 40;
/** The room of the wall-face test: four columns, three rows. */
const FACE_ROOM = { w: 4, h: 3 };
/** A tile a game adds with fields of its own. */
const FOREST = { label: 'Forest', blocksMove: false, blocksSight: false, moveCost: 2, cover: 'half', movePoints: { foot: 2, horse: 3 }, tags: ['wood', null, true] };

test('configured: a game\'s own fields on a tile, a wall kind and a door state ride on the rows, the cells and the edges', () => {
  const given = JSON.parse(JSON.stringify(FOREST));
  const maker = mapMake.configured({
    tiles: { forest: given },
    wallKinds: { hedge: { label: 'Hedge', blocksMove: true, blocksSight: true, climbDifficulty: GAME_FIELDS.climbDifficulty } },
    doors: { states: { barred: { label: 'Barred', blocksMove: true, blocksSight: true, breakDifficulty: GAME_FIELDS.breakDifficulty } } },
  });
  given.movePoints.foot = 99;
  same(maker.TILES.forest, { id: 'forest', ...FOREST }, 'the tile row keeps the game\'s fields, copied when configured');
  assert.ok(Object.isFrozen(maker.TILES.forest.movePoints) && Object.isFrozen(maker.TILES.forest.tags), 'and frozen all the way down');
  let map = maker.painted(maker.blank(STRIP.w, STRIP.h), [{ x: 0, y: 0 }], 'forest');
  map = maker.wallSet(map, { x: 0, y: 0, side: 'east' }, 'hedge');
  map = maker.doorAdded(maker.doorAdded(map, { id: 'bar', x: 1, y: 0, side: 'east', state: 'barred' }), { id: 'trap', x: 2, y: 0, side: null, state: 'barred' });
  const board = maker.boardOf(map);
  same([board.get(0, 0).cover, board.get(0, 0).movePoints], ['half', { foot: 2, horse: 3 }], 'the board\'s cell carries them');
  const edgeOf = (id) => board.edges.rows.find((row) => row.id === id);
  same([edgeOf('hedge').climbDifficulty, edgeOf('bar').breakDifficulty], [GAME_FIELDS.climbDifficulty, GAME_FIELDS.breakDifficulty], 'a wall\'s edge carries its kind\'s fields, a door\'s edge its state\'s');
  same([board.get(2, 0).breakDifficulty, board.get(2, 0).isDoor], [GAME_FIELDS.breakDifficulty, true], 'a door that fills a cell carries its state\'s fields');
  same(maker.doors.STATES.barred.breakDifficulty, GAME_FIELDS.breakDifficulty, 'the state row keeps them');
  same(maker.doors.edgeRows(map.doors)[0].breakDifficulty, GAME_FIELDS.breakDifficulty, 'and so does Kit.doors.edgeRows');
  same(mapMake.TILES.floor, { id: 'floor', label: 'Floor', blocksMove: false, blocksSight: false, moveCost: 1 }, 'the kit\'s own rows are as they were');
});

test('configured: a game\'s own field must be plain data under a name the kit does not use', () => {
  const nested = (depth) => (depth === 0 ? 1 : { deeper: nested(depth - 1) });
  const refusedFields = [
    ['a function', { onEnter: () => 1 }, /an own field that is not plain data: onEnter is a function; fix: a game's own fields are plain data/],
    ['not a number', { cover: Number.NaN }, /an own field that is not plain data: cover is NaN/],
    ['no end', { cover: Number.POSITIVE_INFINITY }, /an own field that is not plain data: cover is Infinity/],
    ['a date', { since: new Date(0) }, /an own field that is not plain data: since is an object/],
    ['a map in a list', { tags: [new Map()] }, /an own field that is not plain data: tags\[0\] is an object/],
    ['undefined deep down', { movePoints: { foot: undefined } }, /an own field that is not plain data: movePoints\.foot is undefined/],
    ['nested past the bound', { deep: nested(DEEP_NESTING) }, /an own field that is not plain data: deep(\.deeper)+ is nested more than 16 deep/],
  ];
  refusedFields.forEach(([what, fields, pattern]) => {
    throwsNaming(() => mapMake.configured({ tiles: { forest: { ...FOREST, ...fields } } }), new RegExp('^Kit\\.mapMake\\.configured: tile "forest" has ' + pattern.source), 'tile: ' + what);
    throwsNaming(() => mapMake.configured({ wallKinds: { hedge: { label: 'Hedge', blocksMove: true, blocksSight: true, ...fields } } }), new RegExp('wall kind "hedge" has ' + pattern.source), 'wall kind: ' + what);
    throwsNaming(() => doors.configured({ states: { barred: { label: 'Barred', blocksMove: true, blocksSight: true, ...fields } } }), new RegExp('state "barred" has ' + pattern.source), 'door state: ' + what);
  });
  throwsNaming(() => mapMake.configured({ tiles: { forest: { ...FOREST, isDoor: false } } }), /tile "forest" has its own field "isDoor", a name the kit uses; fix: /, 'a tile may not take a name the kit puts on a door\'s cell');
  throwsNaming(() => mapMake.configured({ wallKinds: { hedge: { label: 'Hedge', blocksMove: true, blocksSight: true, side: 'east' } } }), /wall kind "hedge" has its own field "side"/, 'a wall kind may not take a name of its edge row');
  throwsNaming(() => doors.configured({ states: { barred: { label: 'Barred', blocksMove: true, blocksSight: true, doorId: 'x' } } }), /state "barred" has its own field "doorId"/, 'a state may not take a name of a door\'s cell');
  assert.doesNotThrow(() => mapMake.configured({ tiles: { forest: { ...FOREST, deep: nested(SHALLOW_NESTING), none: null, list: [[1, 'a'], { b: false }] } } }), 'plain data nested a few deep is kept');
  assert.doesNotThrow(() => mapMake.configured({ tiles: { forest: { ...FOREST, extra: Object.assign(Object.create(null), { a: 1 }) } } }), 'an object with no prototype is plain data');
});

test('the kit\'s plain objects are made as {} or Object.create(null): a class instance is refused', () => {
  class Options {}
  throwsNaming(() => doors.configured(new Options()), /^Kit\.doors\.configured: options are /, 'doors');
  throwsNaming(() => mapMake.configured(new Options()), /^Kit\.mapMake\.configured: options are /, 'map make');
  throwsNaming(() => light.configured(new Options()), /^Kit\.light\.configured: options are /, 'light');
  throwsNaming(() => doors.choices(Object.assign(new Options(), shutDoor())), /^Kit\.doors\.choices: the door is /, 'a door row');
  same(mapMake.cleanedOrWhy(Object.assign(new Options(), savedFull())).ok, false, 'a saved map');
  [doors, mapMake, light].forEach((module) => assert.doesNotThrow(() => module.configured(Object.create(null)), 'an object with no prototype is kept'));
  same(doors.choices(Object.assign(Object.create(null), shutDoor())).length, 2, 'a door row with no prototype is read');
  same(mapMake.cleanedOrWhy(JSON.parse(JSON.stringify(savedFull()))).ok, true, 'a saved map parsed from JSON is kept');
});

// ---- light: the faces of walls ------------------------------------------------------------------------------------

test('light: a wall lit only past a thin wall is not seen, though its centre is in view', () => {
  // A 4 by 3 room in the dark. A lamp at (3, 1) gives dim light one cell round. The wall cell at (2, 2) has two
  // fronts toward the eye at (0, 0): (1, 2), which is dark, and (2, 1), which is lit but has a thin wall on its
  // south side between it and the wall cell. So the lit front is behind an edge and the wall's face is not seen.
  const room = () => mapMake.lightAdded(mapMake.painted(mapMake.blank(FACE_ROOM.w, FACE_ROOM.h), [{ x: 2, y: 2 }], 'wall'), { id: 'lamp', x: 3, y: 1, bright: 0, dim: 1 });
  const thinWall = { x: 2, y: 1, side: 'south' };
  const eye = [{ x: 0, y: 0, senses: EYES }];
  const behind = sightOn(mapMake.wallSet(room(), thinWall, 'wall'), eye, { ambient: 'dark' });
  same(maskRows(behind.lit, FACE_ROOM.w), ['0011', '0011', '0011'], 'the lamp lights the two right columns');
  same(maskRows(behind.seen, FACE_ROOM.w), ['0011', '0011', '0000'], 'the wall at (2, 2) is not seen: its lit front is behind the thin wall');
  const open = sightOn(room(), eye, { ambient: 'dark' });
  same(at(open.seen, room(), 2, 2), 1, 'with no thin wall the same wall is seen, from its lit front');
});

// ---- a viewer's own board: rules over it, and drawing it ------------------------------------------------------

const fs = require('fs');
const path = require('path');

/** The kit folder whose files' examples the tests run as written. */
const KIT_DIR = path.join(__dirname, '..', 'kit');

/**
 * The text of the one @example in a kit file that holds a marker, the " * " of each line taken off, so a test can
 * run it as written.
 * @param {string} fileName   such as 'map-make.js'
 * @param {string} marker     text only that example holds
 * @returns {string}
 */
function exampleOf(fileName, marker) {
  const lines = fs.readFileSync(path.join(KIT_DIR, fileName), 'utf8').split('\n');
  const isExampleLine = (line) => /^\s*\*/.test(line) && !/^\s*\*\s*(@|\/)/.test(line);
  const blocks = [];
  lines.forEach((line, index) => {
    const opened = /^\s*\*\s*@example\s?(.*)$/.exec(line);
    if (opened === null) return;
    const block = opened[1] === '' ? [] : [opened[1]];
    for (let next = index + 1; next < lines.length && isExampleLine(lines[next]); next++) block.push(lines[next].replace(/^\s*\* ?/, ''));
    blocks.push(block.join('\n'));
  });
  const found = blocks.filter((block) => block.includes(marker));
  assert.strictEqual(found.length, 1, fileName + ' has one example holding ' + marker);
  return found[0];
}

/** Run an example's text with the names it reads, and give back what returnText names when it is done. */
const runExample = (code, given, returnText) => new Function(...Object.keys(given), code + '\nreturn ' + returnText + ';')(...Object.values(given));

/**
 * Two rooms split by a wall of cells; a lamp, a rough cell and a shut door in the west room. The viewer sees the
 * west room only (the columns before seenWide), so the east room is cells it knows nothing of.
 */
const SPLIT = { rows: ['.~.#...', '...#...', '...#...', '...#...'], seenWide: 3 };
const splitMap = () => {
  const map = mapMake.lightAdded(mapFrom(SPLIT.rows), { id: 'lamp', x: 0, y: 0, bright: 2, dim: 2 });
  return mapMake.doorAdded(map, { id: 'gate', x: 0, y: 1, side: 'south', state: 'shut' });
};
const splitSees = (map) => Uint8Array.from({ length: map.w * map.h }, (_unused, index) => (index % map.w < SPLIT.seenWide ? 1 : 0));
const splitView = () => {
  const map = splitMap();
  return Kit.viewerView.of(mapMake.sceneOf(map), { id: 'ana', sees: splitSees(map) }, { rules: mapMake.viewRules() });
};

/** The example the manager's kit/walk.js is to carry for Kit.walk.through, run here as written on a viewer's board. */
const WALK_THROUGH_EXAMPLE_LINES = [
  'const board = Kit.mapMake.boardOf(map, { unknown: Kit.mapMake.UNKNOWN_GROUND });',
  'const cost = Kit.walk.through(Kit.walk.oneThenTwo(5), {',
  '  enters: (cell) => board.inside(cell.x, cell.y) && !board.get(cell.x, cell.y).blocksMove,',
  '  multiplierOf: (cell) => board.get(cell.x, cell.y).moveCost,',
  '  blocksStep: (from, to) => board.edges.stopsStep(from.x, from.y, to.x, to.y),',
  '});',
  '// the same as Kit.mapMake.walkCost(board, { cost: Kit.walk.oneThenTwo(5) })',
];
const WALK_THROUGH_EXAMPLE = WALK_THROUGH_EXAMPLE_LINES.join('\n');

test('examples: every example that reads a board runs as written on a viewer\'s own board', () => {
  const view = splitView();
  const map = mapMake.mapOfView(view);
  const unknownCell = { x: SPLIT.seenWide + 1, y: 0 };
  assert.strictEqual(map.tiles[unknownCell.x], null, 'the viewer knows nothing of the east room');
  const from = { x: 0, y: 0 };
  const to = { x: 2, y: 3 };
  const routeBoard = runExample(exampleOf('map-make.js', 'Kit.measure.route(board'), { Kit, map, from, to }, 'board');
  same(routeBoard.get(unknownCell.x, unknownCell.y), mapMake.UNKNOWN_GROUND, 'boardOf\'s example: the unknown cell holds the kit\'s row');
  const lightCode = exampleOf('light.js', 'Kit.light.levels(board') + '\n' + exampleOf('light.js', 'Kit.light.seen(board');
  const lit = runExample(lightCode, { Kit, map, blocksSight }, '{ lit, now }');
  same([at(lit.lit, map, 0, 0) > 0, at(lit.now, map, unknownCell.x, unknownCell.y)], [true, 0], 'light\'s examples: the lamp lights its cell, and nothing unknown is seen');
  const plan = runExample(exampleOf('map-make.js', 'Kit.mapMake.walkCost(board'), { Kit, map, from, to }, 'plan');
  assert.ok(plan !== null && plan.steps.every((step) => step.x < SPLIT.seenWide), 'walkCost\'s example: a walk inside what the viewer knows');
  const grid = mapMake.boardOf(map, { unknown: mapMake.UNKNOWN_GROUND });
  const fov = runExample('', { Kit, grid, blocks: blocksSight, walls: [], doors: map.doors }, exampleOf('doors.js', 'Kit.doors.edgeRows(doors)'));
  same(at(fov, map, unknownCell.x, unknownCell.y), 0, 'edgeRows\'s example: sight stops at the unknown');
  const viewBoard = runExample(exampleOf('map-make.js', 'Kit.mapMake.boardOf(Kit.mapMake.mapOfView(view)'), { Kit, view }, 'board');
  same(viewBoard.get(unknownCell.x, unknownCell.y), mapMake.UNKNOWN_GROUND, 'mapOfView\'s example');
  const whole = splitMap();
  const sceneView = runExample(exampleOf('map-make.js', 'Kit.mapMake.sceneOf(map)'), { Kit, map: whole, light: Array.from(Kit.light.levels(mapMake.boardOf(whole), whole.lights, { blocksSight })), pieces: [], viewer: { id: 'ana', sees: splitSees(whole) } }, 'view');
  same(sceneView.board.tiles[unknownCell.x], null, 'sceneOf\'s example: a view of part of the map');
  const drawnWith = [];
  const drawKit = { ...Kit, ui: { Board: 'Board' } };
  runExample(exampleOf('map-make.js', 'maker.boardViewOf(view)'), { Kit: drawKit, maker: mapMake, view, h: (_component, props) => drawnWith.push(props) }, 'drawn');
  same(drawnWith.length, 1, 'boardViewOf\'s example draws once');
  const rulesView = runExample(exampleOf('map-make.js', 'maker.viewRules({ doorOwnerOf'), { Kit, maker: mapMake, map: whole, viewer: { id: 'ana', sees: splitSees(whole) } }, 'view');
  same(rulesView.things.doors.map((door) => door.id), ['gate'], 'viewRules\'s example');
  const walkCodePlan = runExample(WALK_THROUGH_EXAMPLE, { Kit, map }, 'Kit.walk.plan(Kit.tiling.square(), from, to, { cost, inside: (cell) => board.inside(cell.x, cell.y) })'.replace('from, to', '{ x: 0, y: 0 }, { x: 2, y: 3 }'));
  const walkCostPlan = Kit.walk.plan(Kit.tiling.square(), from, to, { cost: mapMake.walkCost(grid, { cost: Kit.walk.oneThenTwo(FEET_A_SQUARE) }), inside: (cell) => grid.inside(cell.x, cell.y) });
  same(walkCodePlan, walkCostPlan, 'the example for Kit.walk.through gives what walkCost gives');
});

test('boardOf: with unknown, a cell no one knows holds that row; without it, null', () => {
  const map = mapMake.mapOfView(splitView());
  const far = { x: SPLIT.seenWide + 1, y: 0 };
  same(mapMake.boardOf(map).get(far.x, far.y), null, 'without unknown: null, for drawing');
  same(mapMake.boardOf(map, { unknown: mapMake.UNKNOWN_GROUND }).get(far.x, far.y), mapMake.UNKNOWN_GROUND, 'with it: that row');
  same([mapMake.UNKNOWN_GROUND.blocksMove, mapMake.UNKNOWN_GROUND.blocksSight], [true, true], 'the kit\'s row stops a step and a line of sight');
  assert.ok(Object.isFrozen(mapMake.UNKNOWN_GROUND), 'and cannot be changed');
  const fog = { id: 'fog', label: 'Fog', blocksMove: false, blocksSight: true, moveCost: 3, dread: 2 };
  same(mapMake.boardOf(map, { unknown: fog }).get(far.x, far.y), fog, 'a caller\'s own row, its own fields kept');
  same(mapMake.boardOf(map, { unknown: fog }).get(0, 0), mapMake.TILES.floor, 'a known cell is as it was');
  same(mapMake.boardOf(map, { unknown: null }).get(far.x, far.y), null, 'unknown: null is the same as leaving it out');
  [
    ['an unknown option', { fog }, /unknown option "fog"; fix: the options are unknown/],
    ['a row with no id', { unknown: { ...fog, id: undefined } }, /unknown is .*; fix: give a tile row/],
    ['a row that costs nothing', { unknown: { ...fog, moveCost: 0 } }, /unknown is /],
    ['a row taking a name the kit uses', { unknown: { ...fog, isDoor: true } }, /unknown has its own field "isDoor", a name the kit uses/],
    ['options that are not an object', 'fog', /options are "fog"/],
  ].forEach(([what, options, pattern]) => throwsNaming(() => mapMake.boardOf(map, options), new RegExp('^Kit\\.mapMake\\.boardOf: ' + pattern.source), what));
});

/** Feet a square: the open-ground cost of a step in the walk examples. */
const FEET_A_SQUARE = 5;
/** The ground of the walk test: rough at (1, 0), a pit at (1, 1), a thin wall east of (1, 2), and column 3 unknown below row 0. */
const WALK_GROUND = { rows: ['.~..', '.o..', '....'], unknownX: 3, wall: { x: 1, y: 2, side: 'east' } };

test('walkCost: unknown cells, ground that stops or costs more, edges and corners, so no caller writes through(...) by hand', () => {
  const made = mapMake.wallSet(mapFrom(WALK_GROUND.rows), WALK_GROUND.wall, 'wall');
  const tiles = made.tiles.map((tile, index) => (index % made.w === WALK_GROUND.unknownX && index >= made.w ? null : tile));
  const board = mapMake.boardOf({ ...made, tiles });
  const square = Kit.tiling.square();
  const priced = (cells, options) => Kit.walk.priced(square, cells, { cost: mapMake.walkCost(board, options) });
  const across = priced([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 1 }]);
  same(across.steps.map((step) => step.cost), [0, 2, 1, 1], 'rough ground costs its moveCost times the open cost');
  same(across.refusedAt, across.steps.length, 'a step onto a cell no one knows is refused');
  same(priced([{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]).refusedAt, 2, 'a step onto a pit is refused');
  same(priced([{ x: 1, y: 2 }, { x: 2, y: 2 }]).refusedAt, 1, 'a step across a thin wall is refused');
  same(priced([{ x: 0, y: 2 }, { x: 1, y: 2 }]).refusedAt, null, 'and a step along it is not');
  same(priced([{ x: 0, y: 1 }, { x: 1, y: 2 }]).refusedAt, 1, 'a diagonal past the pit\'s corner is refused');
  same(priced([{ x: 0, y: 1 }, { x: 1, y: 2 }], { cutsCorners: true }).refusedAt, null, 'unless cutsCorners');
  same(priced([{ x: 0, y: 0 }, { x: 1, y: 0 }], { cost: Kit.walk.flat(FEET_A_SQUARE) }).steps[1].cost, 2 * FEET_A_SQUARE, 'the open cost is the caller\'s');
  [
    ['a board that is not one', () => mapMake.walkCost(made), /^Kit\.mapMake\.walkCost: the board is an object; fix: pass Kit\.mapMake\.boardOf\(map\)/],
    ['an unknown option', () => mapMake.walkCost(board, { budget: 3 }), /unknown option "budget"; fix: the options are cost, cutsCorners/],
    ['cutsCorners not true or false', () => mapMake.walkCost(board, { cutsCorners: 'yes' }), /cutsCorners is "yes"/],
  ].forEach(([what, call, pattern]) => throwsNaming(call, pattern, what));
});

test('boardViewOf: board, light, pieces and regions for the Board, from a view alone', () => {
  const shade = light.BRIGHTNESS;
  const view = handView({
    board: { ...HAND_VIEW.board, tiles: ['floor', 'floor', 'floor', 'wall', null, null] },
    things: handThings({ pieces: [{ id: 'hero', x: 0, y: 0 }] }),
    lastSeen: { ...HAND_VIEW.lastSeen, pieces: [{ id: 'ghost', x: 2, y: 0, states: ['hidden'] }, { id: 'old', x: 1, y: 0, states: ['remembered'] }], regions: [{ id: 'hall', label: 'Old words', cells: [{ x: 1, y: 0 }, { x: 0, y: 0 }] }] },
  });
  const drawn = mapMake.boardViewOf(view);
  same(Object.keys(drawn), ['board', 'light', 'pieces', 'regions'], 'the four parts');
  same([drawn.board.get(0, 0).id, drawn.board.get(1, 1)], ['floor', null], 'the board: null where the viewer knows nothing');
  same(Array.from(drawn.light), [shade.seenDim, shade.seenDim, shade.remembered, shade.seenDim, shade.unseen, shade.unseen].map(Math.fround), 'light: seen by its level, known by memory, unknown 0');
  same(drawn.pieces.map((piece) => [piece.id, piece.states]), [['hero', undefined], ['ghost', ['hidden', 'remembered']], ['old', ['remembered']]], 'pieces: shown now as sent, then last seen carrying "remembered" once');
  same(drawn.regions, [{ id: 'hall', label: 'The hall', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }], look: 'first' }], 'regions: joined, keeping their look');
  const unlit = mapMake.boardViewOf(handView({ board: { ...HAND_VIEW.board, light: null } }));
  same(Array.from(unlit.light).slice(0, 2), [shade.seenBright, shade.seenBright], 'with no light map, a seen cell is fully lit');
  const chosen = mapMake.boardViewOf(view, { brightness: { remembered: 0.2 }, rememberedState: 'faded' });
  same([chosen.light[2], chosen.pieces[2].states], [Math.fround(0.2), ['remembered', 'faded']], 'the brightness and the state are the caller\'s to choose');
  const live = mapMake.boardViewOf(splitView());
  same([live.board.get(0, 0).id, live.board.get(SPLIT.seenWide + 1, 0), live.light[0]], ['floor', null, shade.seenBright], 'a view Kit.viewerView.of made');
  [
    ['an unknown option', () => mapMake.boardViewOf(view, { fog: true }), /unknown option "fog"; fix: the options are brightness, rememberedState, limits/],
    ['a state that is not an id', () => mapMake.boardViewOf(view, { rememberedState: 'two words' }), /rememberedState is "two words"/],
    ['a level that is not one', () => mapMake.boardViewOf(handView({ board: { ...HAND_VIEW.board, light: [9, 1, 0, 1, 0, 0] } })), /board\.light at cell 0 is 9; fix: a light level from 0 to 2/],
    ['a seen mask too short', () => mapMake.boardViewOf(handView({ board: { ...HAND_VIEW.board, seen: [1] } })), /board\.seen is not one 0 or 1 a cell \(6\)/],
    ['pieces that are not a list', () => mapMake.boardViewOf(handView({ things: handThings({ pieces: 'all' }) })), /things\.pieces is not a list of pieces/],
    ['a brightness past 1', () => mapMake.boardViewOf(view, { brightness: { remembered: 2 } }), /brightness remembered is 2/],
  ].forEach(([what, call, pattern]) => throwsNaming(call, pattern, what));
});

test('mapOfView: a region\'s part shown now and its part last seen are one region', () => {
  const view = handView({ lastSeen: { ...HAND_VIEW.lastSeen, regions: [{ id: 'hall', label: 'Old words', look: 'second', cells: [{ x: 1, y: 0 }, { x: 0, y: 0 }] }, { id: 'yard', label: 'The yard', cells: [{ x: 2, y: 0 }] }] } });
  same(mapMake.mapOfView(view).regions, [
    { id: 'hall', label: 'The hall', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }], look: 'first' },
    { id: 'yard', label: 'The yard', cells: [{ x: 2, y: 0 }] },
  ], 'cells of both parts, each once; label and look from the part shown now; a region only last seen as it was');
  const tooMany = Array.from({ length: mapMake.LIMITS.REGION_CELLS_MAX + 1 }, () => ({ x: 0, y: 0 }));
  throwsNaming(() => mapMake.mapOfView(handView({ lastSeen: { regions: [{ id: 'hall', label: 'H', cells: tooMany }] } })), /in the view, regions hold \d+ cells in all; fix: at most \d+ \(REGION_CELLS_MAX\)/, 'the parts together are held to the bound on region cells');
  throwsNaming(() => mapMake.mapOfView(handView({ lastSeen: { regions: [{ id: 'yard', label: '<b>yard</b>', cells: [] }] } })), /in the view, regions\[1\]: /, 'a part only last seen is read by the rules of cleaned');
  throwsNaming(() => mapMake.mapOfView(handView({ lastSeen: { regions: 'all' } })), /lastSeen regions is not a list/, 'a lastSeen regions that is not a list');
});

// ---- a game's own fields on every row of a map ----------------------------------------------------------------------

/** A game's own fields on each kind of row a map holds. */
const OWN = { wall: { rune: 'ward', crack: 2 }, door: { keeper: 'ana' }, light: { flicker: { every: 3, by: 1 } }, region: { danger: 'high', sounds: ['drip'] }, art: { credit: 'ana' } };

/** A map whose every row carries fields of its own, made by the edits. */
function ownMap() {
  let map = mapMake.wallSet(mapMake.blank(FACE_ROOM.w, FACE_ROOM.h), { x: 0, y: 0, side: 'east' }, 'wall', OWN.wall);
  map = mapMake.doorAdded(map, { id: 'gate', x: 1, y: 1, side: 'east', state: 'shut', ...OWN.door });
  map = mapMake.lightAdded(map, { id: 'lamp', x: 0, y: 0, bright: 1, dim: 1, ...OWN.light });
  map = mapMake.regionSet(map, { id: 'hall', label: 'The hall', cells: [{ x: 0, y: 0 }], ...OWN.region });
  return mapMake.artPlaced(map, { id: 'rug', src: 'rug.png', x: 0, y: 0, w: 1, h: 1, ...OWN.art });
}
const ownFieldsOfMap = (map) => [map.walls[0].rune, map.walls[0].crack, map.doors[0].keeper, map.lights[0].flicker, map.regions[0].danger, map.regions[0].sounds, map.art[0].credit];
const OWN_EXPECTED = [OWN.wall.rune, OWN.wall.crack, OWN.door.keeper, OWN.light.flicker, OWN.region.danger, OWN.region.sounds, OWN.art.credit];

test('own fields: every edit keeps a game\'s own fields on walls, doors, lights, regions and pictures', () => {
  const map = ownMap();
  same(ownFieldsOfMap(map), OWN_EXPECTED, 'each edit that adds a row keeps them');
  const moved = mapMake.lightSwitched(mapMake.lightMoved(map, 'lamp', { x: 1, y: 0 }), 'lamp', false);
  const acted = mapMake.doorActed(moved, 'gate', 'open', {}).map;
  same(ownFieldsOfMap(acted), OWN_EXPECTED, 'moving and switching a light, and opening a door, keep them');
  same(mapMake.regionSet(map, { id: 'hall', label: 'The hall', cells: [] }).regions[0].danger, undefined, 'a region set again holds what it is given');
  const wallEdge = mapMake.boardOf(map).edges.rows.find((row) => row.kind === 'wall');
  same([wallEdge.rune, wallEdge.crack], [OWN.wall.rune, OWN.wall.crack], 'a wall\'s own fields ride on its edge');
  [
    ['a wall field the kit uses', () => mapMake.wallSet(map, { x: 1, y: 0, side: 'east' }, 'wall', { blocksMove: false }), /^Kit\.mapMake\.wallSet: the wall has its own field "blocksMove", a name the kit uses/],
    ['wall fields that are not an object', () => mapMake.wallSet(map, { x: 1, y: 0, side: 'east' }, 'wall', 'ward'), /^Kit\.mapMake\.wallSet: own is "ward"/],
    ['markup on a door', () => mapMake.doorAdded(map, { id: 'hatch', x: 2, y: 2, side: null, state: 'shut', keeper: '<b>' }), /^Kit\.mapMake\.doorAdded: door "hatch" has an own field that is not plain data: keeper is /],
    ['a function on a light', () => mapMake.lightAdded(map, { id: 'torch', x: 1, y: 1, bright: 1, dim: 1, flicker: () => 1 }), /^Kit\.mapMake\.lightAdded: light "torch" has an own field that is not plain data: flicker is a function/],
    ['markup on a region', () => mapMake.regionSet(map, { id: 'yard', label: 'Yard', cells: [], danger: '<b>x</b>' }), /^Kit\.mapMake\.regionSet: region "yard" has an own field that is not plain data: danger is /],
    ['a date on a picture', () => mapMake.artPlaced(map, { id: 'map', src: 'map.png', x: 0, y: 0, w: 1, h: 1, since: new Date(0) }), /^Kit\.mapMake\.artPlaced: picture "map" has an own field that is not plain data: since is an object/],
  ].forEach(([what, call, pattern]) => throwsNaming(call, pattern, what));
});

test('own fields: cleaned, sceneOf and mapOfView carry them, and cleaned refuses a bad one naming it', () => {
  const map = ownMap();
  const saved = JSON.parse(JSON.stringify(map));
  same(mapMake.cleaned(saved), map, 'cleaned keeps every row\'s own fields');
  const scene = mapMake.sceneOf(map);
  same(ownFieldsOfMap(scene.things), OWN_EXPECTED, 'sceneOf carries them');
  same(mapMake.mapOfView({ viewer: 'gm', board: scene.board, things: scene.things, lastSeen: {} }), map, 'mapOfView carries what the view holds');
  [
    ['walls', { rune: '<b>' }, /^walls\[0\]: the wall at \(0, 0\) has an own field that is not plain data: rune is /],
    ['walls', { kind: 'wall', state: 'open' }, /^walls\[0\]: the wall at \(0, 0\) has its own field "state", a name the kit uses/],
    ['doors', { keeper: { first: { second: [] } }, 'bad name': 1 }, /^doors\[0\]: door "gate" has an own field named /],
    ['lights', { flicker: 'x'.repeat(mapMake.LIMITS.OWN_TEXT_LENGTH + 1) }, /^lights\[0\]: light "lamp" has an own field that is not plain data: flicker is /],
    ['regions', { sounds: Array.from({ length: mapMake.LIMITS.OWN_ITEMS_MAX + 1 }, () => 1) }, /^regions\[0\]: region "hall" has an own field that is not plain data: sounds /],
    ['art', { credit: null, onload: true, href: '<a>' }, /^art\[0\]: picture "rug" has an own field that is not plain data: href is /],
  ].forEach(([part, changes, pattern]) => {
    const result = mapMake.cleanedOrWhy(withRow(saved, part, changes));
    assert.ok(result.ok === false && pattern.test(result.why), part + ': ' + result.why);
  });
  same(mapMake.cleanedOrWhy(withRow(saved, 'art', { credit: null, onload: true })).ok, true, 'plain own fields of every kind are kept');
});

// ---- bounds on the work a pasted map can make -----------------------------------------------------------------------

/** The largest board, and lights that each reach all of it from its middle. */
const BIGGEST = mapMake.LIMITS.SIDE_MAX;
const MIDDLE = BIGGEST / 2;
const REACH_MOST = mapMake.LIMITS.LIGHT_REACH_MAX;
/** A light that reaches 100 cells (50 bright, 50 dim): its square of reach is 101 cells a side in a corner, the whole board in the middle. */
const HALF_REACH = 50;
/** A light that reaches 10 cells (5 and 5). */
const SMALL_REACH = 5;

/** How many regions may each hold every cell of the largest board, and how many lights each reach all of it. */
const REGIONS_OVER_EVERY_CELL = 2;
const LIGHTS_OVER_EVERY_CELL = 4;
const allCells = (side) => Array.from({ length: side * side }, (_unused, index) => ({ x: index % side, y: Math.floor(index / side) }));
const bigLight = (id) => ({ id, x: MIDDLE, y: MIDDLE, bright: REACH_MOST, dim: REACH_MOST });

test('bounds: all region cells together, and the work of all lights, are held by cleanedOrWhy and by the edits', () => {
  assert.ok(mapMake.LIMITS.REGION_CELLS_MAX === REGIONS_OVER_EVERY_CELL * BIGGEST * BIGGEST && mapMake.LIMITS.LIGHT_WORK_MAX === LIGHTS_OVER_EVERY_CELL * BIGGEST * BIGGEST, 'the bounds are in LIMITS');
  const everyCell = allCells(BIGGEST);
  const twoZones = ['room', 'zone'].reduce((map, id) => mapMake.regionSet(map, { id, label: id, cells: everyCell }), mapMake.blank(BIGGEST, BIGGEST));
  same(mapMake.cleanedOrWhy(JSON.parse(JSON.stringify(twoZones))).ok, true, 'every cell in two regions is kept');
  throwsNaming(() => mapMake.regionSet(twoZones, { id: 'third', label: 'third', cells: everyCell }), /^Kit\.mapMake\.regionSet: regions hold 49152 cells in all; fix: at most 32768 \(REGION_CELLS_MAX\)/, 'regionSet holds the bound');
  const threeZones = { ...JSON.parse(JSON.stringify(twoZones)), regions: [...twoZones.regions, { id: 'third', label: 'third', cells: everyCell }] };
  same(mapMake.cleanedOrWhy(threeZones).why, 'regions hold 49152 cells in all; fix: at most 32768 (REGION_CELLS_MAX)', 'cleanedOrWhy refuses a third, with the reason');
  same(mapMake.regionSet(twoZones, { id: 'zone', label: 'zone', cells: [] }).regions.length, 2, 'a region set again is counted once');

  const fourLights = ['a', 'b', 'c', 'd'].reduce((map, id) => mapMake.lightAdded(map, bigLight(id)), mapMake.blank(BIGGEST, BIGGEST));
  same(mapMake.cleanedOrWhy(JSON.parse(JSON.stringify(fourLights))).ok, true, 'four lights that each reach the whole board are kept');
  throwsNaming(() => mapMake.lightAdded(fourLights, { id: 'e', x: 0, y: 0, bright: 0, dim: 1 }), /^Kit\.mapMake\.lightAdded: the lights reach 65540 cells in all .*; fix: at most 65536 \(LIGHT_WORK_MAX\)/, 'lightAdded holds the bound, a lamp in a corner counting its four cells');
  const fiveLights = { ...JSON.parse(JSON.stringify(fourLights)), lights: [...fourLights.lights, bigLight('e')] };
  assert.ok(/^the lights reach 81920 cells in all .*\(LIGHT_WORK_MAX\)/.test(mapMake.cleanedOrWhy(fiveLights).why), 'cleanedOrWhy refuses a fifth, with the reason');
  const cornered = [{ id: 'half', x: 0, y: 0, bright: HALF_REACH, dim: HALF_REACH }, { id: 'small', x: 0, y: 0, bright: SMALL_REACH, dim: SMALL_REACH }]
    .reduce((map, row) => mapMake.lightAdded(map, row), ['a', 'b', 'c'].reduce((map, id) => mapMake.lightAdded(map, bigLight(id)), mapMake.blank(BIGGEST, BIGGEST)));
  throwsNaming(() => mapMake.lightMoved(cornered, 'half', { x: MIDDLE, y: MIDDLE }), /^Kit\.mapMake\.lightMoved: the lights reach 65657 cells in all/, 'lightMoved holds it: a light reaches more cells in the middle than in a corner');
  same(mapMake.lightMoved(cornered, 'half', { x: 1, y: 1 }).lights.find((row) => row.id === 'half').x, 1, 'a move that stays within it is made');

  const twoValues = withRow(savedFull(), 'regions', { danger: ['high'] });
  same(mapMake.cleanedOrWhy(twoValues, { OWN_ITEMS_TOTAL_MAX: 1 }).why, 'the rows\' own fields hold 2 values in all; fix: at most 1 (OWN_ITEMS_TOTAL_MAX)', 'the own fields of all rows together are bounded too');
  same(mapMake.cleanedOrWhy(withRow(savedFull(), 'regions', { danger: 'high' }), { OWN_ITEMS_TOTAL_MAX: 1 }).ok, true, 'and kept within it');
});

// ---- the maker's rows for Kit.viewerView, and removing rows ---------------------------------------------------------

test('viewRules: a configured maker\'s scene goes through Kit.viewerView.of as it is', () => {
  const barred = { label: 'Barred', blocksMove: true, blocksSight: true, looksLike: 'shut' };
  const maker = mapMake.configured({ doors: { states: { barred } } });
  const map = maker.doorAdded(maker.blank(2, 1), { id: 'gate', x: 0, y: 0, side: 'east', state: 'barred', keeper: 'ana' });
  const scene = maker.sceneOf(map);
  const sees = [1, 1];
  throwsNaming(() => Kit.viewerView.of(scene, { id: 'bo', sees }), /"barred"/, 'with the kit\'s rows a barred door is refused');
  const doorStates = (viewer, rules) => Kit.viewerView.of(scene, viewer, { rules }).things.doors.map((door) => door.state);
  same(doorStates({ id: 'bo', sees }, maker.viewRules()), ['shut'], 'with the maker\'s rows it is sent, as it looks');
  const rules = maker.viewRules({ doorOwnerOf: (door) => door.keeper });
  same(doorStates({ id: 'seat-1', owns: ['ana'], sees }, rules), ['barred'], 'its keeper, named by doorOwnerOf, is sent its real state');
  same(doorStates({ id: 'bo', sees }, rules), ['shut'], 'anyone else is sent how it looks');
  throwsNaming(() => maker.viewRules({ ownerOf: () => null }), /^Kit\.mapMake\.viewRules: unknown option "ownerOf"; fix: the options are doorOwnerOf/, 'an unknown option');
  throwsNaming(() => maker.viewRules({ doorOwnerOf: 'keeper' }), /^Kit\.mapMake\.viewRules: doorOwnerOf is "keeper"; fix: /, 'an owner that is not a function');
});

test('configured: null removes a row of the kit\'s, refused with the fix while something still names it', () => {
  const shut = shutDoor();
  const noLocks = doors.configured({ states: { locked: null }, acts: { lock: null, unlock: null } });
  same([Object.keys(noLocks.STATES), Object.keys(noLocks.ACTS)], [['open', 'shut'], ['open', 'shut']], 'a game with no locks');
  same(doors.configured({ acts: { lock: null } }).choices(shut).map((choice) => choice.act), ['open'], 'a shut door offers no lock act');
  same(mapMake.configured({ doors: { acts: { lock: null } } }).doors.choices(shut).map((choice) => choice.act), ['open'], 'the same through a configured map maker');
  throwsNaming(() => doors.configured({ states: { locked: null } }), /^Kit\.doors\.configured: act "lock" names state "locked"; fix: .*remove the act with acts: \{ lock: null \}/, 'a state an act still names');
  const looks = doors.configured({ states: { ajar: { label: 'Ajar', blocksMove: false, blocksSight: false }, sealed: { label: 'Sealed', blocksMove: true, blocksSight: true, looksLike: 'ajar' } } });
  throwsNaming(() => looks.configured({ states: { ajar: null } }), /state "sealed" looks like "ajar", which is not a state in force; fix: .*remove this state too/, 'a state another looks like');
  same(Object.keys(looks.configured({ states: { ajar: null, sealed: null } }).STATES), ['open', 'shut', 'locked'], 'removed with the state that looks like it');
  throwsNaming(() => doors.configured({ acts: { fly: null } }), /act "fly" is given as null, but there is no such act to remove; fix: the acts are open, shut, lock, unlock/, 'an act not in force');
  const moonlit = light.configured(GAME_LEVELS);
  same(moonlit.configured({ levels: { moonlight: null } }).LEVEL_NAMES, ['deepDark', 'dark', 'dim', 'bright'], 'a game\'s level removed');
  throwsNaming(() => light.configured({ levels: { dim: null } }), /^Kit\.light\.configured: level "dim" is given as null, but the kit falls back to it/, 'a level the kit names');
  throwsNaming(() => light.configured({ levels: { moonlight: null } }), /level "moonlight" is given as null, but there is no such level to remove/, 'a level not in force');
  const noPits = mapMake.configured({ tiles: { pit: null }, wallKinds: { rail: null } });
  same([Object.keys(noPits.TILES), Object.keys(noPits.WALL_KINDS)], [['floor', 'wall', 'rough', 'water'], ['wall', 'window', 'curtain']], 'tiles and wall kinds removed');
  throwsNaming(() => noPits.painted(noPits.blank(1, 1), [{ x: 0, y: 0 }], 'pit'), /unknown tile "pit"/, 'a removed tile cannot be painted');
  same(noPits.cleaned(JSON.parse(JSON.stringify(mapMake.painted(mapMake.blank(1, 1), [{ x: 0, y: 0 }], 'pit')))), null, 'nor read from saved data');
  throwsNaming(() => mapMake.configured({ tiles: { floor: null } }), /tile "floor" is given as null, but a blank map is laid with it/, 'the blank tile');
  throwsNaming(() => mapMake.configured({ tiles: { lava: null } }), /tile "lava" is given as null, but there is no such tile to remove/, 'a tile not in force');
  throwsNaming(() => mapMake.configured({ wallKinds: { hedge: null } }), /wall kind "hedge" is given as null, but there is no such wall kind to remove/, 'a wall kind not in force');
});

// ---- text that hides, and the last door ------------------------------------------------------------------------------

/** Character codes, as numbers: a byte order mark, the first and last tag characters, and a combining acute accent. */
const HIDDEN = { BYTE_ORDER_MARK: 65279, TAG_FIRST: 917504, TAG_LAST: 917631, COMBINING_ACUTE: 769, COMBINING_GRAVE: 768 };
/** The longest run of combining marks on one letter isPlainText lets through. */
const COMBINING_RUN_MOST = 8;
/** Letters in a row, each carrying the most marks, which pass: the bound is on one letter's run, not on the text. */
const LETTERS_WITH_MARKS = 3;
const marksOn = (letter, count) => letter + String.fromCodePoint(HIDDEN.COMBINING_ACUTE).repeat(count);

test('doors: isPlainText refuses a byte order mark, tag characters and a long stack of combining marks', () => {
  [
    ['a byte order mark', String.fromCodePoint(HIDDEN.BYTE_ORDER_MARK) + 'Ana'],
    ['the first tag character', 'Ana' + String.fromCodePoint(HIDDEN.TAG_FIRST)],
    ['the last tag character', 'A' + String.fromCodePoint(HIDDEN.TAG_LAST) + 'na'],
    ['one mark past the most', marksOn('a', COMBINING_RUN_MOST + 1)],
  ].forEach(([what, text]) => assert.strictEqual(doors.isPlainText(text, TEXT_MOST), false, what));
  [
    ['a name', 'Ana'],
    ['the most marks on one letter', marksOn('a', COMBINING_RUN_MOST)],
    ['two marks on one letter, as Vietnamese writes', 'Vi' + String.fromCodePoint(HIDDEN.COMBINING_GRAVE, HIDDEN.COMBINING_ACUTE) + 't'],
    ['many letters each with marks', marksOn('e', COMBINING_RUN_MOST).repeat(LETTERS_WITH_MARKS)],
    ['the character before the byte order mark', 'A' + String.fromCodePoint(HIDDEN.BYTE_ORDER_MARK - 1)],
  ].forEach(([what, text]) => assert.strictEqual(doors.isPlainText(text, TEXT_MOST), true, what));
});

test('doors: at gives the last of two doors in one place, as Kit.edges keeps the later row', () => {
  const twice = [
    { id: 'first', ...DOOR_PLACES.cellar, side: 'east', state: 'shut' },
    { id: 'second', x: DOOR_PLACES.cellar.x + 1, y: DOOR_PLACES.cellar.y, side: 'west', state: 'open' },
    { id: 'firstHatch', x: 1, y: 1, side: null, state: 'shut' },
    { id: 'secondHatch', x: 1, y: 1, side: null, state: 'open' },
  ];
  const { x, y } = DOOR_PLACES.cellar;
  same([doors.at(twice, x, y, 'east').id, doors.at(twice, x + 1, y, 'west').id], ['second', 'second'], 'one boundary named from either side: the later door');
  same(doors.at(twice, 1, 1, null).id, 'secondHatch', 'one cell: the later door');
  same(doors.at(twice.slice(0, 1), x, y, 'east').id, 'first', 'a door alone is found');
});

// ---- hexagon maps, picture sources and bounds, and grid calibration --------------------------------------------------
//
// A hexagon map is held against a plain search whose neighbours are the cells one cube-coordinate step away (the textbook
// count for offset hex grids, which never asks the kit for a neighbour). A calibration is held against a grid made first
// and then drawn on an image: the numbers that go in must come out.

/** The two hexagon layouts a map may name. */
const HEX_LAYOUTS = ['hex-pointy', 'hex-flat'];
/** A hex map's size in cells, and the column of wall that cuts it into a left room and a right room. */
const HEX_SIZE = { w: 7, h: 5 };
const HEX_WALL_COLUMN = 3;
/** The light the hex map test places: bright for this many cells, and dim for this many cells more. */
const HEX_LIGHT_BRIGHT = 1;
const HEX_LIGHT_DIM = 1;
/** Cube coordinates of an offset cell: pointy layouts shift odd rows right, flat layouts shift odd columns down. */
const cubeOf = (layout, cell) => (layout === 'hex-pointy' ? { q: cell.x - (cell.y - (cell.y & 1)) / 2, r: cell.y } : { q: cell.x, r: cell.y - (cell.x - (cell.x & 1)) / 2 });
const cubeDistance = (layout, from, to) => {
  const first = cubeOf(layout, from), second = cubeOf(layout, to);
  return Math.max(Math.abs(first.q - second.q), Math.abs(first.r - second.r), Math.abs(first.q + first.r - second.q - second.r));
};
const cellKey = (cell) => cell.x + ',' + cell.y;
/** A hex map from text rows (see TEST_TILES). */
const hexMapFrom = (layout, rows) => mapFrom(rows, layout);
/** The groups of cells a map's open ground falls into, by a plain search over cells one cube step apart. */
function openGroupsOf(layout, rows) {
  const open = rows.flatMap((row, y) => [...row].map((character, x) => ({ x, y, character }))).filter((cell) => cell.character === '.');
  const unvisited = new Map(open.map((cell) => [cellKey(cell), cell]));
  const groups = [];
  while (unvisited.size) {
    const [firstKey, first] = unvisited.entries().next().value;
    unvisited.delete(firstKey);
    const group = [first];
    for (let head = 0; head < group.length; head++) {
      [...unvisited.values()].filter((cell) => cubeDistance(layout, group[head], cell) === 1).forEach((cell) => {
        unvisited.delete(cellKey(cell));
        group.push(cell);
      });
    }
    groups.push(group.map(cellKey).sort());
  }
  return groups.sort((first, second) => first[0].localeCompare(second[0]));
}
const roomKeys = (rooms) => rooms.map((room) => room.cells.map(cellKey).sort()).sort((first, second) => first[0].localeCompare(second[0]));
/** Rows of text for a map HEX_SIZE with a wall in HEX_WALL_COLUMN of every row. */
const WALLED_ROWS = Array.from({ length: HEX_SIZE.h }, () => '.'.repeat(HEX_WALL_COLUMN) + '#' + '.'.repeat(HEX_SIZE.w - HEX_WALL_COLUMN - 1));
/** The side of a cell that faces another cell. */
const sideFacing = (layout, from, to) => Kit.edges.sidesFor(layout).find((side) => cellKey(Kit.edges.cellAcross(from, side, layout)) === cellKey(to));

test('hexagon maps: rooms and filled follow the cells one hexagon step apart, and a door ends a room as it does on squares', () => {
  HEX_LAYOUTS.forEach((layout) => {
    const map = hexMapFrom(layout, WALLED_ROWS);
    assert.strictEqual(map.tiling, layout, layout + ': the map names its tiling');
    const expected = openGroupsOf(layout, WALLED_ROWS);
    assert.strictEqual(expected.length, 2, layout + ': the witness finds a left room and a right room');
    same(roomKeys(mapMake.rooms(map)), expected, layout + ': the rooms are the groups the plain search finds');
    const filled = mapMake.filled(map, { x: 0, y: 0 }, 'rough');
    same(cellsWhere(filled, (cell) => filled.tiles[cell.y * filled.w + cell.x] === 'rough').map(cellKey).sort(), expected[0], layout + ': filled paints the room the cell is in, and no more');
    const arch = { id: 'arch', x: HEX_WALL_COLUMN, y: 2, side: null, state: 'open' };
    const withArch = mapMake.rooms(mapMake.doorAdded(map, arch));
    same(withArch.map((room) => room.doors), [['arch'], ['arch']], layout + ': an open door in the wall ends both rooms');
    assert.ok(withArch.every((room) => room.cells.every((cell) => !(cell.x === arch.x && cell.y === arch.y))), layout + ': its cell is in no room');
    const corridor = hexMapFrom(layout, ['.....']);
    const doorSide = sideFacing(layout, { x: 1, y: 0 }, { x: 2, y: 0 });
    assert.ok(doorSide, layout + ': cells 1,0 and 2,0 of a row share a side');
    const split = mapMake.rooms(mapMake.doorAdded(corridor, { id: 'gate', x: 1, y: 0, side: doorSide, state: 'shut' }));
    same(split.map((room) => room.cells.length).sort(), [2, 3], layout + ': a door on one boundary of a corridor ends the room there');
    assert.strictEqual(mapMake.rooms(corridor).length, 1, layout + ': control, with no door it is one room');
  });
});

test('hexagon maps: boxed paints the cells whose centres lie in the rectangle between two cells', () => {
  const fromCorner = { x: 1, y: 1 }, toCorner = { x: 3, y: 3 };
  const byLayout = {
    'hex-pointy': ['1,1', '2,1', '3,1', '2,2', '3,2', '1,3', '2,3', '3,3'],
    'hex-flat': ['1,1', '3,1', '1,2', '2,2', '3,2', '1,3', '2,3', '3,3'],
  };
  HEX_LAYOUTS.forEach((layout) => {
    const map = mapMake.blank({ w: HEX_SIZE.w, h: HEX_SIZE.h, tiling: layout });
    const painted = mapMake.boxed(map, fromCorner, toCorner, 'water');
    same(cellsWhere(painted, (cell) => painted.tiles[cell.y * painted.w + cell.x] === 'water').map(cellKey), byLayout[layout], layout + ': the cells inside, worked out by hand from the centres');
    const backwards = mapMake.boxed(map, toCorner, fromCorner, 'water');
    same(backwards.tiles, painted.tiles, layout + ': the corners may be given either way round');
    // A hollow box keeps the cells that touch the outside of the box: any cell with fewer than six neighbours inside it.
    const large = mapMake.boxed(map, { x: 0, y: 0 }, { x: HEX_SIZE.w - 1, y: HEX_SIZE.h - 1 }, 'water');
    const inside = new Set(cellsWhere(large, (cell) => large.tiles[cell.y * large.w + cell.x] === 'water').map(cellKey));
    const hollow = mapMake.boxed(map, { x: 0, y: 0 }, { x: HEX_SIZE.w - 1, y: HEX_SIZE.h - 1 }, 'water', { hollow: true });
    const rim = cellsWhere(hollow, (cell) => hollow.tiles[cell.y * hollow.w + cell.x] === 'water').map(cellKey);
    const expectedRim = [...inside].filter((key) => {
      const [x, y] = key.split(',').map(Number);
      return [...inside].filter((other) => cubeDistance(layout, { x, y }, { x: Number(other.split(',')[0]), y: Number(other.split(',')[1]) }) === 1).length < 6;
    });
    same(rim.sort(), expectedRim.sort(), layout + ': a hollow box is the cells with a side on the outside');
    assert.ok(rim.length < inside.size && rim.length > 0, layout + ': and some cells of the full box are not on it');
  });
});

test('hexagon maps: ground, walls, doors, lights and pictures go through JSON and sceneOf and come back, and boardOf takes the tiling', () => {
  HEX_LAYOUTS.forEach((layout) => {
    const sides = Kit.edges.sidesFor(layout);
    const middle = { x: 3, y: 2 };
    let map = hexMapFrom(layout, ['..~..~.', '.......', '..o.w..', '.......', '....~..']);
    map = sides.reduce((walled, side, index) => mapMake.wallSet(walled, { x: middle.x, y: middle.y, side }, index % 2 ? 'window' : 'wall'), map);
    map = mapMake.doorAdded(map, { id: 'gate', x: 1, y: 1, side: sides[2], state: 'shut' });
    map = mapMake.doorAdded(map, { id: 'arch', x: 5, y: 3, side: null, state: 'open' });
    map = mapMake.lightAdded(map, { id: 'torch', x: middle.x, y: middle.y, bright: HEX_LIGHT_BRIGHT, dim: HEX_LIGHT_DIM });
    map = mapMake.regionSet(map, { id: 'nook', label: 'Nook', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }] });
    map = mapMake.artPlaced(map, { id: 'rug', src: 'art/rug.png', x: 1, y: 1, w: 2, h: 2 });
    const named = layout + ': ';
    const canonical = (value) => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([first], [second]) => first.localeCompare(second))));
    assert.strictEqual(canonical(mapMake.cleaned(JSON.parse(JSON.stringify(map)))), canonical(map), named + 'a map made by the edits comes back as it was, through JSON');
    const scene = mapMake.sceneOf(map);
    assert.strictEqual(scene.board.tiling, layout, named + 'the scene board names the tiling');
    assert.strictEqual(canonical(mapMake.mapOfView({ viewer: 'gm', board: scene.board, things: scene.things, lastSeen: {} })), canonical(map), named + 'a view of the whole map is that map again');
    const board = mapMake.boardOf(map);
    assert.strictEqual(board.tiling, layout, named + 'the board names the tiling');
    assert.strictEqual(board.get(2, 2).id, 'pit', named + 'the ground is on the board');
    sides.forEach((side, index) => {
      const across = Kit.edges.cellAcross(middle, side, layout);
      const here = board.edges.at(middle.x, middle.y, side), there = board.edges.at(across.x, across.y, Kit.edges.oppositeSide(side, layout));
      assert.ok(here && there && here.id === there.id, named + 'the ' + side + ' wall is one boundary from both cells');
      assert.strictEqual(board.edges.stopsSight(middle.x, middle.y, across.x, across.y), index % 2 === 0, named + 'the ' + side + ' wall stops sight, a window does not');
      assert.strictEqual(board.edges.stopsStep(middle.x, middle.y, across.x, across.y), true, named + 'and both stop a step');
    });
    assert.ok(board.edges.at(1, 1, sides[2]).isDoor, named + 'the door is on its boundary');
    assert.ok(board.get(5, 3).isDoor, named + 'a door that fills a cell is that cell');
    // The map's own light reaches what Kit.light finds on the board's tiling: the cell and its six neighbours bright, the next ring dim.
    const levels = light.levels(board, map.lights, { blocksSight: (terrain) => terrain.blocksSight, edges: board.edges });
    const brightCells = cellsWhere(map, (cell) => levels[cell.y * map.w + cell.x] === light.LEVELS.bright);
    assert.ok(brightCells.every((cell) => cubeDistance(layout, middle, cell) <= HEX_LIGHT_BRIGHT), named + 'bright only within one hexagon step');
    assert.ok(brightCells.length > 1, named + 'and on more than the cell itself');
  });
  const squareMap = mapMake.blank(HEX_SIZE.w, HEX_SIZE.h);
  assert.ok(!('tiling' in squareMap) && !('tiling' in mapMake.cleaned(JSON.parse(JSON.stringify(squareMap)))), 'control: a map with no tiling stays as it was, with none named');
  assert.strictEqual(mapMake.sceneOf(squareMap).board.tiling, undefined, 'and its scene names none');
});

test('hexagon maps: a side the tiling lacks, an unknown tiling, and a hex side on a square map are each refused, naming the fix', () => {
  const pointy = mapMake.blank({ w: HEX_SIZE.w, h: HEX_SIZE.h, tiling: 'hex-pointy' });
  throwsNaming(() => mapMake.wallSet(pointy, { x: 1, y: 1, side: 'north' }, 'wall'), /^Kit\.mapMake\.wallSet: side "north" is not a side; fix: use "northeast", "east", "southeast", "southwest", "west", "northwest"/, 'a pointy map has no north side');
  assert.strictEqual(mapMake.wallSet(pointy, { x: 1, y: 1, side: 'east' }, 'wall').walls.length, 1, 'accept arm: it has east');
  throwsNaming(() => mapMake.wallSet(mapMake.blank(HEX_SIZE.w, HEX_SIZE.h), { x: 1, y: 1, side: 'northeast' }, 'wall'), /^Kit\.mapMake\.wallSet: side "northeast"/, 'a square map has no northeast side');
  throwsNaming(() => mapMake.blank({ w: HEX_SIZE.w, h: HEX_SIZE.h, tiling: 'octagon' }), /no such tiling; fix: use one of square, square-sides, hex-pointy, hex-flat/, 'a tiling the kit has no row for');
  const withDoor = mapMake.doorAdded(pointy, { id: 'gate', x: 1, y: 1, side: 'east', state: 'shut' });
  const saved = JSON.parse(JSON.stringify(withDoor));
  const squareDoor = mapMake.cleanedOrWhy({ ...saved, doors: [{ ...saved.doors[0], side: 'north' }] });
  assert.strictEqual(squareDoor.ok, false, 'a saved pointy map with a door on a north side is refused');
  assert.match(squareDoor.why, /door "gate" has side "north"; fix: use "northeast", "east", "southeast", "southwest", "west", "northwest", or null/, 'naming the sides it has');
  const unknown = mapMake.cleanedOrWhy({ ...saved, tiling: 'octagon' });
  assert.strictEqual(unknown.ok, false, 'a saved map naming a tiling the kit lacks is refused');
  assert.match(unknown.why, /tiling "octagon"; fix: use .*hex-pointy.*or leave it out/, 'naming the tilings');
  assert.strictEqual(mapMake.cleanedOrWhy(saved).ok, true, 'accept arm: the same map, unchanged, is kept');
});

/** A picture address of exactly this many characters: an https address padded in its path. */
const addressOfLength = (length) => {
  const stem = 'https://example.org/', tail = '.png';
  return stem + 'a'.repeat(length - stem.length - tail.length) + tail;
};
/** The most a table that takes longer addresses is configured for, and an address beyond the default but inside it. */
const LONGER_SOURCE_LENGTH = 8192;
const LONG_ADDRESS_LENGTH = 3000;
const PICTURE_SIZE_ON_MAP = { w: 2, h: 2 };

test('picture sources: SOURCE_LENGTH is the configured limit in artPlaced, cleaned and cleanedOrWhy, and 2048 where none is set', () => {
  const map = mapMake.blank(HEX_SIZE.w, HEX_SIZE.h);
  const pictureAt = (length) => ({ id: 'plan', src: addressOfLength(length), x: 0, y: 0, ...PICTURE_SIZE_ON_MAP });
  const longer = mapMake.configured({ limits: { SOURCE_LENGTH: LONGER_SOURCE_LENGTH } });
  assert.strictEqual(mapMake.LIMITS.SOURCE_LENGTH, 2048, 'the default is 2048');
  assert.strictEqual(mapMake.artPlaced(map, pictureAt(mapMake.LIMITS.SOURCE_LENGTH)).art.length, 1, 'accept arm: an address of exactly the default length');
  throwsNaming(() => mapMake.artPlaced(map, pictureAt(mapMake.LIMITS.SOURCE_LENGTH + 1)), /^Kit\.mapMake\.artPlaced: picture "plan" has src a text of 2049 characters; fix: .* at most 2048 characters \(SOURCE_LENGTH\)/, 'one more than the default is refused');
  throwsNaming(() => mapMake.artPlaced(map, pictureAt(LONG_ADDRESS_LENGTH)), /at most 2048 characters/, 'the default table refuses a long address');
  assert.strictEqual(longer.artPlaced(map, pictureAt(LONG_ADDRESS_LENGTH)).art[0].src.length, LONG_ADDRESS_LENGTH, 'a table configured for 8192 takes it');
  assert.strictEqual(longer.artPlaced(map, pictureAt(LONGER_SOURCE_LENGTH)).art.length, 1, 'and one of exactly 8192');
  throwsNaming(() => longer.artPlaced(map, pictureAt(LONGER_SOURCE_LENGTH + 1)), /^Kit\.mapMake\.artPlaced: picture "plan" has src a text of 8193 characters; fix: .* at most 8192 characters \(SOURCE_LENGTH\)/, 'and refuses one more');
  assert.strictEqual(mapMake.artPlaced(map, pictureAt(LONG_ADDRESS_LENGTH), { SOURCE_LENGTH: LONGER_SOURCE_LENGTH }).art.length, 1, 'a limit handed to the call itself works the same');
  throwsNaming(() => mapMake.artPlaced(map, pictureAt(LONGER_SOURCE_LENGTH + 1), { SOURCE_LENGTH: LONGER_SOURCE_LENGTH }), /at most 8192 characters/, 'and refuses past it');
  throwsNaming(() => mapMake.artPlaced(map, pictureAt(LONG_ADDRESS_LENGTH), { SOURCE_LENGTH: 0 }), /^Kit\.mapMake\.artPlaced: limit SOURCE_LENGTH = 0; fix: the limits are/, 'a limit that is not a whole number above 0 is the caller\'s mistake');
  const placed = longer.artPlaced(map, pictureAt(LONG_ADDRESS_LENGTH));
  const saved = JSON.parse(JSON.stringify(placed));
  assert.strictEqual(longer.cleaned(saved) !== null, true, 'a saved map with a long address is kept by the configured table');
  assert.strictEqual(mapMake.cleaned(saved), null, 'and refused by the default one');
  assert.strictEqual(mapMake.cleanedOrWhy(saved, { SOURCE_LENGTH: LONGER_SOURCE_LENGTH }).ok, true, 'cleanedOrWhy takes the limit as its second argument');
  assert.match(mapMake.cleanedOrWhy(saved).why, /at most 2048 characters \(SOURCE_LENGTH\)/, 'and says which limit it was');
  assert.strictEqual(mapMake.LIMITS.SOURCE_LENGTH, 2048, 'no call changed the default');
});

test('picture bounds: calibrated art may overhang the map while it overlaps it, and a plain picture still lies wholly on it', () => {
  const map = mapMake.blank(HEX_SIZE.w, HEX_SIZE.h);
  const calibrated = { id: 'scan', src: 'art/scan.png', x: -2.5, y: -1, w: 14, h: 9, allowOverflow: true };
  const placed = mapMake.artPlaced(map, calibrated);
  same(placed.art, [calibrated], 'a picture that starts before cell 0,0 and ends past the far corner is kept, with the flag that says so');
  assert.strictEqual(mapMake.cleaned(JSON.parse(JSON.stringify(placed))) !== null, true, 'and so is a saved map holding it');
  const { allowOverflow, ...plain } = calibrated;
  throwsNaming(() => mapMake.artPlaced(map, plain), /^Kit\.mapMake\.artPlaced: picture "scan" lies at \(-2\.5, -1\) and is 14 by 9; fix: place it wholly on the map 7 by 5, in cells/, 'without the flag the picture must lie wholly on the map, as before');
  [
    ['wholly left of the map', { ...calibrated, x: -20, w: 5 }],
    ['wholly below it', { ...calibrated, y: HEX_SIZE.h + 1 }],
    ['only touching its corner', { ...calibrated, x: -3, w: 3, y: -3, h: 3 }],
    ['of no width', { ...calibrated, w: 0 }],
    ['a size that is not a number', { ...calibrated, w: Number.NaN }],
    ['past any bounded overhang', { ...calibrated, x: -1000, w: 1004 }],
    ['a flag that is not a boolean', { ...calibrated, allowOverflow: 'yes' }],
  ].forEach(([what, picture]) => throwsNaming(() => mapMake.artPlaced(map, picture), /^Kit\.mapMake\.artPlaced: picture "scan"/, what));
  throwsNaming(() => mapMake.artPlaced(map, calibrated, { strictBounds: true }), /picture "scan" lies at/, 'a table that asks for strict bounds refuses the overhang even with the flag');
  assert.strictEqual(mapMake.artPlaced(map, { id: 'scan', src: 'art/scan.png', x: 0, y: 0, ...PICTURE_SIZE_ON_MAP }, { strictBounds: true }).art.length, 1, 'accept arm: and takes a picture that lies on the map');
  assert.strictEqual(mapMake.cleanedOrWhy(JSON.parse(JSON.stringify({ ...placed, art: [{ ...calibrated, x: -1000, w: 1004 }] }))).ok, false, 'a saved map whose flagged picture has no bounded overlap is refused');
});

/** A grid drawn on an image: the numbers calibrateGrid must give back. */
const DRAWN_GRID = { tileWidth: 48, tileHeight: 40, offsetX: 12.5, offsetY: -7.25 };
const DRAWN_IMAGE = { imageWidth: 960, imageHeight: 640, mapWidth: 20, mapHeight: 16 };
/** An anchor: a grid corner and where it falls on the image drawn by DRAWN_GRID. */
const anchorAt = (gridX, gridY, grid = DRAWN_GRID) => ({ gridX, gridY, imageX: grid.offsetX + grid.tileWidth * gridX, imageY: grid.offsetY + grid.tileHeight * gridY });
const RECOVERY_TOLERANCE = 1e-9;
const MOST_RESIDUAL_PX = 0.01;

test('calibrateGrid: three anchors on a grid drawn at a scale and an offset give that scale and offset back, and the picture rectangle', () => {
  const found = mapMake.calibrateGrid([anchorAt(1, 1), anchorAt(9, 1), anchorAt(1, 7)], DRAWN_IMAGE);
  assert.strictEqual(found.ok, true, 'three corners of a triangle are enough');
  ['tileWidth', 'tileHeight', 'offsetX', 'offsetY'].forEach((name) => assert.ok(Math.abs(found[name] - DRAWN_GRID[name]) < RECOVERY_TOLERANCE, name + ': ' + found[name] + ' is ' + DRAWN_GRID[name]));
  assert.ok(found.maxResidualPx < MOST_RESIDUAL_PX, 'every anchor lies on the fit: ' + found.maxResidualPx);
  const expectedRect = { x: -DRAWN_GRID.offsetX / DRAWN_GRID.tileWidth, y: -DRAWN_GRID.offsetY / DRAWN_GRID.tileHeight, w: DRAWN_IMAGE.imageWidth / DRAWN_GRID.tileWidth, h: DRAWN_IMAGE.imageHeight / DRAWN_GRID.tileHeight };
  Object.entries(expectedRect).forEach(([name, value]) => assert.ok(Math.abs(found.artRect[name] - value) < RECOVERY_TOLERANCE, 'artRect.' + name));
  assert.strictEqual(found.artRect.allowOverflow, true, 'the rectangle says it may overhang');
  const map = mapMake.blank(DRAWN_IMAGE.mapWidth, DRAWN_IMAGE.mapHeight);
  assert.strictEqual(mapMake.artPlaced(map, { id: 'scan', src: 'art/scan.png', ...found.artRect }).art.length, 1, 'and that rectangle is one artPlaced takes');
  const another = { tileWidth: 31.25, tileHeight: 31.25, offsetX: -40, offsetY: 5.5 };
  const square = mapMake.calibrateGrid([anchorAt(2, 3, another), anchorAt(12, 4, another), anchorAt(5, 14, another), anchorAt(0, 0, another)], { imageWidth: 640, imageHeight: 480 });
  assert.strictEqual(square.ok, true, 'four anchors on the same grid, and no map size given');
  Object.keys(another).forEach((name) => assert.ok(Math.abs(square[name] - another[name]) < RECOVERY_TOLERANCE, name + ' from four anchors'));
  assert.ok(square.maxResidualPx < MOST_RESIDUAL_PX, 'four anchors on one grid leave no residual');
  const crooked = mapMake.calibrateGrid([anchorAt(1, 1), anchorAt(9, 1), anchorAt(1, 7), { ...anchorAt(9, 7), imageX: anchorAt(9, 7).imageX + 2 }], DRAWN_IMAGE);
  assert.strictEqual(crooked.ok, true, 'a fourth anchor that is off by two pixels is still a fit');
  assert.ok(crooked.maxResidualPx > MOST_RESIDUAL_PX, 'and the residual says so: ' + crooked.maxResidualPx);
});

test('calibrateGrid: anchors that give no grid are refused, saying what is wrong and how to fix it', () => {
  const triangle = [anchorAt(1, 1), anchorAt(9, 1), anchorAt(1, 7)];
  const collinear = [anchorAt(0, 0), anchorAt(1, 1), anchorAt(2, 2)];
  const refused = (anchors, options, pattern, what) => {
    const result = mapMake.calibrateGrid(anchors, options);
    assert.strictEqual(result.ok, false, what + ': refused');
    assert.match(result.why, pattern, what + ': ' + result.why);
    assert.ok(typeof result.fix === 'string' && result.fix.length > 0, what + ': says the fix');
  };
  refused(collinear, DRAWN_IMAGE, /collinear/, 'three anchors on a line');
  refused([anchorAt(0, 0), anchorAt(4, 0), anchorAt(9, 0)], DRAWN_IMAGE, /collinear/, 'three anchors along one row of the grid');
  refused([anchorAt(1, 1), anchorAt(9, 1), { ...anchorAt(1, 7), imageX: anchorAt(1, 1).imageX + 2 * (anchorAt(9, 1).imageX - anchorAt(1, 1).imageX), imageY: anchorAt(1, 1).imageY }], DRAWN_IMAGE, /collinear/, 'a triangle on the grid that falls on one line of the image');
  refused(triangle.slice(0, 2), DRAWN_IMAGE, /at least 3 anchors/, 'two anchors');
  refused(undefined, DRAWN_IMAGE, /at least 3 anchors/, 'no list');
  refused([...triangle.slice(0, 2), { ...triangle[2], imageY: Number.NaN }], DRAWN_IMAGE, /anchor 2 has non-finite coordinates/, 'a coordinate that is not a number');
  refused([...triangle.slice(0, 2), { ...triangle[2], gridX: Number.POSITIVE_INFINITY }], DRAWN_IMAGE, /anchor 2 has non-finite coordinates/, 'a coordinate that is infinite');
  refused(triangle.map((anchor) => ({ ...anchor, imageX: -anchor.imageX })), DRAWN_IMAGE, /zero or negative tile scale/, 'an image that runs the other way from the grid');
  refused(triangle, { ...DRAWN_IMAGE, imageWidth: 0 }, /imageWidth and imageHeight must be positive/, 'an image of no width');
  refused(triangle, undefined, /imageWidth and imageHeight must be positive/, 'no image size');
  refused(triangle, { ...DRAWN_IMAGE, mapWidth: -1 }, /mapWidth must be a positive/, 'a map of negative width');
  const farAway = [anchorAt(1, 1, { ...DRAWN_GRID, offsetX: -5000 }), anchorAt(9, 1, { ...DRAWN_GRID, offsetX: -5000 }), anchorAt(1, 7, { ...DRAWN_GRID, offsetX: -5000 })];
  refused(farAway, DRAWN_IMAGE, /does not overlap the map/, 'a picture that falls wholly beside the map');
  assert.strictEqual(mapMake.calibrateGrid(farAway, { imageWidth: DRAWN_IMAGE.imageWidth, imageHeight: DRAWN_IMAGE.imageHeight }).ok, true, 'accept arm: with no map size there is nothing to overlap, so the same anchors fit');
  assert.strictEqual(mapMake.calibrateGrid(triangle, DRAWN_IMAGE).ok, true, 'accept arm: a triangle of anchors is a grid');
});

// ---- runner --------------------------------------------------------------------------------------------------------

let failed = 0;
tests.forEach(({ name, body }) => {
  try {
    body();
    console.log('ok    ' + name);
  } catch (error) {
    failed++;
    console.log('FAIL  ' + name + '\n      ' + error.message.split('\n').join('\n      '));
  }
});
console.log('test-map: ' + (tests.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
