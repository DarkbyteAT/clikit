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

/** A map from text rows, one character a cell (see TEST_TILES). */
function mapFrom(rows) {
  const blank = mapMake.blank(rows[0].length, rows.length);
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
  same(doors.cleaned({ ...good, extra: '<script>' }), good, 'a good door, with fields it does not know dropped');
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
  same(mapMake.cleaned({ ...map, secret: 'x', doors: map.doors.map((door) => ({ ...door, onclick: 'x' })) }), map, 'fields it does not know are dropped');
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
