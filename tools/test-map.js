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
