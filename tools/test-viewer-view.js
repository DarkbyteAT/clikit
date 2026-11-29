#!/usr/bin/env node
/**
 * Tests for kit/viewer-view.js (Kit.viewerView): what one viewer is sent of a scene.
 *
 * Run: node tools/test-viewer-view.js [words]   (words: run only the tests whose names hold them)
 *
 * The test this file exists for is the bytes test. From a seed it builds a few hundred scenes (boards from 1 by 1
 * up, random tiles and light, pieces of size 1 and 2 with owners, doors, walls with no id, regions, marks, notes,
 * lights, a kind of the caller's own with a function rule, and a kind with no rule), and for each scene and each of two viewers, with
 * and without a memory, it makes every kind of change that touches only what that viewer may not see, one at a
 * time, and holds the viewer's bytes equal. Beside it, the accept arm makes changes the viewer may see and holds
 * the bytes different, so a function that sent nothing could not pass.
 *
 * Which things a viewer may see is worked out here by a witness of this file's own (oracleShown), read from the
 * same rule rows: the changes are made from the rows, so a kind is covered as soon as its row and its maker
 * (MAKERS) are added, and a row with no maker fails the run.
 *
 * Beside the bytes test: owner names come only from `owns`; a footprint is cut to the board; a malformed thing is
 * refused in the same words for every viewer; kinds named after built-in keys are kinds like any other; the viewer
 * is read once; a memory's whole shape is checked; a locked door looks shut; the recipe for a light map made
 * from the lights a viewer is shown (Kit.light.levels) keeps a hidden light's glow out of the bytes; walls are named
 * by their boundary; a region's cells are cut to the cells the viewer knows; art has no row; doorsRule sends a door
 * as the states in force say it looks; a scene with no board gives a view whose board is null; and a piece's size is
 * a square that a game on hexagons replaces.
 *
 * The kit is loaded as a selection (viewer-view, rng, light, space and what they declare they need), so a missing
 * @needs fails here.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');

const Kit = load(['viewer-view', 'rng', 'light', 'space']);
const { viewerView } = Kit;

/** How many scenes the bytes test builds. Each is tested for two viewers, with and without a memory. */
const SCENE_COUNT = 220;
/** The seed of the scenes: fixed, so a failure names a scene that can be built again. */
const SCENE_SEED = 20261129;
/** The most things of each kind a generated scene holds (from none). */
const MOST_OF_KIND = { pieces: 6, doors: 3, walls: 3, regions: 2, marks: 3, notes: 2, lights: 2, clues: 2, cards: 3 };
/** A share of a cell's width that, rounded to hundredths, stays below a whole cell. */
const INSIDE_A_CELL = 0.99;
/** The sides of a cell a wall may stand on. */
const WALL_SIDES = ['north', 'east', 'south', 'west'];
/** Light levels are written with this many decimal places. */
const LIGHT_DECIMALS = 3;
/** How many of the paths at which two views differ a failure names. */
const PATHS_SHOWN = 6;
/** The largest side of a generated board, in cells. Small boards make seen and unseen cells sit side by side. */
const MOST_SIDE = 9;
/** Tile ids the scenes are made of; null is a cell with nothing there. */
const TILE_IDS = ['.', '#', '~', 'c', null];
/** Owner names a generated thing may have: the two viewers' seats, a side one of them speaks for, a referee, nobody. */
const OWNERS = ['ann', 'bo', 'blue', 'ref', null];
/** The two viewers of every scene. Each owns its own seat, and Bo also speaks for the side 'blue'. */
const VIEWERS = [{ id: 'ann', owns: ['ann'] }, { id: 'bo', owns: ['bo', 'blue'] }];
/** How many tries a change gets to find a placement that keeps it out of the viewer's sight. */
const PLACEMENT_TRIES = 6;
/** How many unseen (or seen) cells of each scene a tile or light change is tried on. */
const CELLS_TRIED = 3;
/** The least number of times each named change must have been made over the whole run, so no test passes empty. */
const LEAST_CHANGES = 40;
/** A board this many cells a side, with THING_COUNT things, is timed for one viewer. */
const TIMED_SIDE = 128;
const TIMED_THING_COUNT = 600;
/** Milliseconds one view of the timed board may take on this loaded machine: far above what it takes, to catch a blow-up only. */
const TIMED_MOST_MS = 1500;
/** A size far past any board: before footprints were cut to the board, ten hidden pieces of it took 13 s. */
const HUGE_SIZE = 2000;
const HUGE_PIECE_COUNT = 10;
/** Milliseconds one view with HUGE_PIECE_COUNT pieces of HUGE_SIZE may take: far above what a cut footprint costs. */
const HUGE_MOST_MS = 500;
/** Values a field may hold that are odd but plain: none of them may tell a viewer anything about a hidden thing. */
/** The length of the long text among them, in characters. */
const ODD_TEXT_LENGTH = 200;
const ODD_VALUES = ['', -0, 1e308, 5e-324, 'é ü', { deep: [{}] }, [], null, true, 'x'.repeat(ODD_TEXT_LENGTH)];
/** Values that are not plain data: refused, for every viewer alike. */
const BAD_VALUES = [Number.NaN, Number.POSITIVE_INFINITY, () => 'x'];
/** Kind names that are keys of every plain object by way of Object.prototype. */
const BUILT_IN_KINDS = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'];
/** The kit's door states, and the next one a door is turned to. */
const NEXT_DOOR_STATE = { open: 'shut', shut: 'locked', locked: 'open' };

const tests = [];
const test = (name, body) => tests.push({ name, body });

// ---- the caller's own rows -----------------------------------------------------------------------------------------

/**
 * A kind of the caller's own, with a function rule: a clue lies across two cells and is shown only when both are
 * seen, or to the one holding it, who is also sent its back. It stands for any rule a game writes.
 */
const CALLER_RULES = {
  clues: {
    cellsOf: (clue) => [{ x: clue.x, y: clue.y }, { x: clue.x + 1, y: clue.y }],
    shown: (clue, viewer, isCellSeen) => (viewer.owns || []).includes(clue.holder) || (isCellSeen(clue.x, clue.y) && isCellSeen(clue.x + 1, clue.y)),
    fields: ['id', 'x', 'y', 'face'],
    ownedFields: ['back'],
    ownerOf: (clue) => (typeof clue.holder === 'string' ? clue.holder : null),
    remembers: true,
  },
  /**
   * Cards, whose fields are a function: a card face up, or held by one the viewer owns, sends its face; face down
   * it sends only its back. A card in the draw pile is not shown at all. It stands for a hidden-information card game.
   */
  cards: {
    cellsOf: () => [],
    shown: (card) => card.at !== 'pile',
    fields: (card, viewer) => (card.faceUp === true || (viewer.owns || []).includes(card.holder) ? ['id', 'at', 'faceUp', 'holder', 'face'] : ['id', 'at', 'faceUp', 'holder', 'back']),
  },
};
/** The kind the scenes hold that no row names: it must never reach a view. */
const UNRULED_KIND = 'secrets';
const RULES = viewerView.rulesFor(CALLER_RULES);

// ---- making things -------------------------------------------------------------------------------------------------

/** A copy of an object without the keys whose value is undefined or null where the maker meant "absent". */
const withoutAbsent = (thing) => Object.fromEntries(Object.entries(thing).filter((entry) => entry[1] !== undefined));
/** Numbers are written in tenths, hundredths and so on: rounding to a number of decimal places. */
const DECIMAL_BASE = 10;
const roundTo = (value, places) => Math.round(value * DECIMAL_BASE ** places) / DECIMAL_BASE ** places;
/** A cell and those just above and to its left that are on a board: cells of a small room. */
const cellsUpAndLeft = (cell) => [cell, { x: cell.x - 1, y: cell.y }, { x: cell.x, y: cell.y - 1 }].filter((near) => near.x >= 0 && near.y >= 0);
const ownerOrAbsent = (rng) => {
  const owner = rng.pick(OWNERS);
  return owner === null ? undefined : owner;
};

/**
 * How to make a thing of each kind, and how to put one on a cell. One row a kind that has a rule; `place` is null
 * for a kind with no place.
 * @type {Object<string, {make: function(Object, string, {x: number, y: number}): Object, place: (function(Object, {x: number, y: number}): Object)|null}>}
 */
const MAKERS = {
  pieces: {
    make: (rng, id, cell) => withoutAbsent({
      id, x: cell.x, y: cell.y, size: rng.chance(0.35) ? 2 : 1, name: 'Piece ' + id, figure: rng.pick(['person', 'beast', undefined]), colour: rng.pick(['red', 'blue']),
      states: rng.chance(0.3) ? ['down'] : [], owner: ownerOrAbsent(rng), bar: roundTo(rng.next(), 2), note: 'note ' + rng.int(0, 9), plan: { aim: rng.int(0, 9) }, secretLevel: rng.int(0, 99),
    }),
    place: (piece, cell) => ({ ...piece, x: cell.x, y: cell.y }),
  },
  doors: {
    make: (rng, id, cell) => withoutAbsent({ id, x: cell.x, y: cell.y, side: rng.pick(['north', 'south', 'east', 'west', undefined]), state: rng.pick(Object.keys(NEXT_DOOR_STATE)), label: 'Door', key: rng.chance(0.5) ? 'key ' + rng.int(0, 9) : undefined, owner: rng.chance(0.3) ? ownerOrAbsent(rng) : undefined }),
    place: (door, cell) => ({ ...door, x: cell.x, y: cell.y }),
  },
  walls: {
    // A wall has no id field, as a made map holds it: its row names it by its boundary. `crack` is never sent.
    make: (rng, _id, cell) => withoutAbsent({ x: cell.x, y: cell.y, side: rng.pick(WALL_SIDES), kind: rng.pick(['stone', 'wood']), crack: rng.int(0, 9) }),
    place: (wall, cell) => ({ ...wall, x: cell.x, y: cell.y }),
  },
  regions: {
    // A room of one to three cells, every one on the board. `lore` is never sent.
    make: (rng, id, cell) => withoutAbsent({ id, label: 'Room ' + id, look: rng.pick(['hall', 'cave', undefined]), cells: cellsUpAndLeft(cell), lore: rng.int(0, 99) }),
    place: (region, cell) => ({ ...region, cells: [cell] }),
  },
  marks: {
    make: (rng, id, cell) => withoutAbsent({
      id, owner: ownerOrAbsent(rng), colour: '#f0c', kind: 'line', layer: rng.pick(['shared', 'private']),
      // Points inside the cell (below 1 even when rounded), so a mark on the last column stays on the board.
      points: Array.from({ length: rng.int(1, 3) }, () => ({ x: cell.x + roundTo(rng.next() * INSIDE_A_CELL, 2), y: cell.y + roundTo(rng.next() * INSIDE_A_CELL, 2) })), width: 0.08, draftOf: rng.int(0, 9),
    }),
    place: (mark, cell) => ({ ...mark, points: mark.points.map(() => ({ x: cell.x + 0.5, y: cell.y + 0.5 })) }),
  },
  notes: {
    make: (rng, id) => withoutAbsent({ id, owner: ownerOrAbsent(rng), text: 'words ' + rng.int(0, 99), mood: rng.pick(['calm', 'cross']) }),
    place: null,
  },
  lights: {
    make: (rng, id, cell) => withoutAbsent({ id, x: cell.x, y: cell.y, bright: rng.int(0, 3), dim: rng.int(0, 2), gives: rng.chance(0.4) ? { bright: rng.pick(['bright', 'dim']), dim: rng.pick(['dim', 'dark']) } : undefined, colour: '#fa4', isOn: rng.chance(0.8), fuel: rng.int(0, 9) }),
    place: (light, cell) => ({ ...light, x: cell.x, y: cell.y }),
  },
  clues: {
    make: (rng, id, cell) => withoutAbsent({ id, x: cell.x, y: cell.y, holder: ownerOrAbsent(rng), face: 'face ' + rng.int(0, 9), back: 'back ' + rng.int(0, 9), answer: rng.int(0, 9) }),
    place: (clue, cell) => ({ ...clue, x: cell.x, y: cell.y }),
  },
  cards: {
    make: (rng, id) => withoutAbsent({ id, at: rng.pick(['pile', 'hand', 'table']), faceUp: rng.chance(0.5), holder: ownerOrAbsent(rng), face: 'face ' + rng.int(0, 9), back: rng.pick(['red', 'blue']), worth: rng.int(0, 9) }),
    place: null,
  },
};
const UNRULED_MAKER = { make: (rng, id) => ({ id, x: rng.int(0, 3), y: rng.int(0, 3), truth: rng.int(0, 99) }) };

// ---- the witness: who may see what, worked out here from the rows --------------------------------------------------

/** Is (x, y) a cell this viewer sees now, by this file's own reading of the contract? */
const seenTestOf = (viewer, width, height) => (x, y) => {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) return false;
  return viewer.seesAll === true || (viewer.sees !== undefined && viewer.sees[y * width + x] === 1);
};
/** Is (x, y) a cell this viewer knows: seen now, or a cell its memory holds a tile for (sent before)? */
/** The owner names a viewer speaks for: its `owns`, and never its id. */
const ownersOf = (viewer) => new Set(viewer.owns || []);
const isOwnedBy = (rule, thing, viewer) => {
  const owner = rule.ownerOf ? rule.ownerOf(thing) : null;
  return typeof owner === 'string' && ownersOf(viewer).has(owner);
};
/** The named shown rules as this file reads the contract. */
const WITNESS_SHOWN = {
  inSight: (asked) => asked.isInSight,
  owned: (asked) => asked.isOwned,
  ownedOrInSight: (asked) => asked.isOwned || asked.isInSight,
  always: () => true,
  never: () => false,
};
/** Does this viewer get this thing, by the witness? */
// What a viewer is sent of the present is decided by what it sees now: the memory never makes a thing shown. The
// memory is taken (and not read) so every call names the context it was asked for.
const oracleShown = (rule, thing, viewer, scene, _memory = null) => {
  if (viewer.seesAll === true) return true;
  const isCellSeen = seenTestOf(viewer, scene.board.w, scene.board.h);
  if (typeof rule.shown === 'function') return rule.shown(thing, viewer, isCellSeen) === true;
  const isInSight = rule.cellsOf(thing, scene.board).some((cell) => isCellSeen(cell.x, cell.y));
  return WITNESS_SHOWN[rule.shown]({ isOwned: isOwnedBy(rule, thing, viewer), isInSight });
};
/** A rule's field names for one thing and one viewer: its list, or what its function gives. */
const namesFrom = (given, thing, viewer) => (typeof given === 'function' ? given(thing, viewer) : given);
/** What a shown thing's fields are read from: the thing itself for its owner, the thing as it looks (seenAs) for anyone else. */
const sentSource = (rule, thing, viewer) => (isOwnedBy(rule, thing, viewer) || !rule.seenAs ? thing : rule.seenAs(thing));
/** The field names the witness says a shown thing is sent. */
const sentNames = (rule, thing, viewer) => {
  const source = sentSource(rule, thing, viewer);
  // A thing its row names with idOf has no id to send.
  return new Set([...(rule.idOf ? [] : ['id']), ...namesFrom(rule.fields, source, viewer), ...(isOwnedBy(rule, thing, viewer) && rule.ownedFields ? namesFrom(rule.ownedFields, source, viewer) : [])]);
};
/** Does the thing's row accept it? A thing its row refuses is refused for every viewer, so it is no hidden change. */
const isAccepted = (kind, thing, board) => {
  const isOnBoard = (cell) => Number.isInteger(cell.x) && Number.isInteger(cell.y) && cell.x >= 0 && cell.y >= 0 && cell.x < board.w && cell.y < board.h;
  const isRowGood = !RULES[kind].check || RULES[kind].check(thing, board) === null;
  if (!isRowGood) return false;
  // A thing with a place stands on at least one cell of the board, or it is refused.
  const cells = RULES[kind].cellsOf(thing, board);
  return cells.length === 0 || cells.some(isOnBoard);
};
/**
 * What the witness says a shown thing is sent: its sent names from its source, and the lists of cells its row names in
 * cutCells cut to the cells the viewer sees now, each once, by row then column.
 */
const witnessSent = (rule, thing, viewer, scene) => {
  const source = sentSource(rule, thing, viewer);
  const isCellSeen = seenTestOf(viewer, scene.board.w, scene.board.h);
  const cut = (name) => {
    const known = source[name].filter((cell) => isCellSeen(cell.x, cell.y)).map((cell) => cell.y * scene.board.w + cell.x);
    return [...new Set(known)].sort((first, second) => first - second);
  };
  const names = [...sentNames(rule, thing, viewer)].filter((name) => name in source).sort();
  return JSON.stringify(names.map((name) => [name, (rule.cutCells || []).includes(name) && viewer.seesAll !== true ? cut(name) : source[name]]));
};
const sameNames = (first, second) => first.size === second.size && [...first].every((name) => second.has(name));

// ---- scenes --------------------------------------------------------------------------------------------------------

const cellOfIndex = (index, width) => ({ x: index % width, y: Math.floor(index / width) });
const anyCell = (rng, board) => ({ x: rng.int(0, board.w - 1), y: rng.int(0, board.h - 1) });
const cellsWhere = (board, test) => Array.from({ length: board.w * board.h }, (_unused, index) => cellOfIndex(index, board.w)).filter((cell) => test(cell.x, cell.y));

/** A random set of seen cells: some boards see nothing, some everything, most a share. */
const randomSees = (rng, cellCount) => {
  const share = rng.pick([0, 1, rng.next(), rng.next(), rng.next()]);
  return Array.from({ length: cellCount }, () => (rng.next() < share ? 1 : 0));
};

/**
 * One random scene.
 * @param {Object} rng
 * @param {number} index  the first scene is 1 by 1
 * @returns {Object} a Scene
 */
const randomScene = (rng, index) => {
  const columns = index === 0 ? 1 : rng.int(1, MOST_SIDE);
  const rows = index === 0 ? 1 : rng.int(1, MOST_SIDE);
  const board = { w: columns, h: rows, tiles: Array.from({ length: columns * rows }, () => rng.pick(TILE_IDS)) };
  if (rng.chance(0.5)) board.light = Array.from({ length: columns * rows }, () => roundTo(rng.next(), LIGHT_DECIMALS));
  const countOf = Object.fromEntries(Object.keys(MAKERS).map((kind) => [kind, rng.int(0, MOST_OF_KIND[kind])]));
  const things = Object.fromEntries(Object.keys(MAKERS).map((kind) => [kind, Array.from({ length: countOf[kind] }, (_unused, number) => MAKERS[kind].make(rng, kind[0] + number, anyCell(rng, board)))]));
  // Two walls on one boundary are one wall named twice, which the row refuses: keep the first.
  things.walls = things.walls.filter((wall, index, all) => all.findIndex((other) => RULES.walls.idOf(other) === RULES.walls.idOf(wall)) === index);
  things[UNRULED_KIND] = Array.from({ length: rng.int(0, 2) }, (_unused, number) => UNRULED_MAKER.make(rng, 's' + number));
  return { board, things };
};

/** Rebuild a value with every object's keys in reverse order; lists keep their order. */
const rebuiltReversed = (value) => {
  if (Array.isArray(value)) return value.map(rebuiltReversed);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).reverse().map((key) => [key, rebuiltReversed(value[key])]));
  return value;
};

/**
 * Everything a test needs about one scene and one viewer: the scene, the viewer with its sees, the options (with a
 * memory or not), and the bytes the viewer is sent.
 */
const contexts = (() => {
  const rng = Kit.rng(SCENE_SEED);
  const built = [];
  for (let index = 0; index < SCENE_COUNT; index++) {
    const scene = randomScene(rng, index);
    const cellCount = scene.board.w * scene.board.h;
    VIEWERS.forEach((base) => {
      // Now and then a viewer has no sight map at all: it sees nothing.
      const viewer = rng.chance(0.08) ? { ...base } : { ...base, sees: randomSees(rng, cellCount) };
      const earlierViewer = { ...base, sees: randomSees(rng, cellCount) };
      const earlier = { ...scene, things: { ...scene.things, pieces: scene.things.pieces.map((piece) => ({ ...piece, x: Math.max(0, piece.x - rng.int(0, 1)) })) } };
      const memory = viewerView.remembered(null, viewerView.of(earlier, earlierViewer, { rules: CALLER_RULES }));
      [null, memory].forEach((held) => {
        const options = { rules: CALLER_RULES, memory: held };
        built.push({ index, scene, viewer, options, rng: Kit.rng(SCENE_SEED + built.length), bytes: viewerView.bytes(viewerView.of(scene, viewer, options)) });
      });
    });
  }
  return built;
})();

const sameBytes = (first, second) => first.length === second.length && first.every((value, index) => value === second[index]);
const where = (context) => 'scene ' + context.index + ' (' + context.scene.board.w + ' by ' + context.scene.board.h + '), viewer ' + context.viewer.id + (context.options.memory ? ' with a memory' : '');
const viewOf = (context, scene) => viewerView.of(scene, context.viewer, context.options);

/**
 * Hold a changed scene's bytes equal to the context's.
 * @returns {void}
 */
const assertEqualBytes = (context, changed, what) => {
  const after = viewerView.bytes(viewOf(context, changed));
  if (sameBytes(context.bytes, after)) return;
  const paths = viewerView.differences(viewOf(context, context.scene), viewOf(context, changed));
  assert.fail(where(context) + ': ' + what + ' changed the bytes at ' + paths.slice(0, PATHS_SHOWN).join(', '));
};
const assertDifferentBytes = (context, changed, what) => {
  const after = viewerView.bytes(viewOf(context, changed));
  assert.ok(!sameBytes(context.bytes, after), where(context) + ': ' + what + ' left the bytes equal, though the viewer may see it');
};

/** A scene with one kind's list replaced. */
const withThings = (scene, kind, list) => ({ ...scene, things: { ...scene.things, [kind]: list } });
const replaced = (list, old, next) => list.map((thing) => (thing === old ? next : thing));

/** A value changed so it is no longer equal: every kind of value a thing's field holds. */
const changedValue = (value) => {
  if (typeof value === 'number') return value + 1;
  if (typeof value === 'string') return value + '*';
  if (typeof value === 'boolean') return !value;
  if (value === null) return 'now set';
  if (Array.isArray(value)) return [...value, 'more'];
  return { ...value, more: 1 };
};

/** The kinds that have a rule, and the things of each the witness says this viewer is or is not sent. */
const thingsBy = (context, isWanted) =>
  Object.keys(RULES).flatMap((kind) => (context.scene.things[kind] || []).filter((thing) => isWanted(oracleShown(RULES[kind], thing, context.viewer, context.scene, context.options.memory))).map((thing) => ({ kind, thing })));
const hiddenThings = (context) => thingsBy(context, (isShown) => !isShown);
const shownThings = (context) => thingsBy(context, (isShown) => isShown);
const unseenCells = (context) => cellsWhere(context.scene.board, (x, y) => !seenTestOf(context.viewer, context.scene.board.w, context.scene.board.h)(x, y));
const seenCells = (context) => cellsWhere(context.scene.board, seenTestOf(context.viewer, context.scene.board.w, context.scene.board.h));

/** The kinds whose things are named by their row's idOf, not by an id. */
const KINDS_NAMED_BY_ROW = Object.keys(RULES).filter((kind) => RULES[kind].idOf);
/** Does a scene name one thing of such a kind twice (two walls on one boundary)? */
const namesTwice = (scene) =>
  KINDS_NAMED_BY_ROW.some((kind) => {
    const names = (scene.things[kind] || []).map((thing) => RULES[kind].idOf(thing));
    return new Set(names).size !== names.length;
  });

/**
 * Run one kind of change over every context and count how often it was made.
 * @param {function(Object, function(Object, string): void): void} each  (context, made) -> calls made(changedScene, what) for each change
 * @param {function(Object, Object, string): void} judge  assertEqualBytes or assertDifferentBytes
 * @returns {Object<string, number>} changes made, by the label given
 */
const overEveryContext = (each, judge) => {
  const counts = {};
  contexts.forEach((context) => {
    each(context, (changed, label, what) => {
      // A change that names one wall twice is refused for every viewer (tested apart), so it is no change to judge.
      if (namesTwice(changed)) return;
      counts[label] = (counts[label] || 0) + 1;
      judge(context, changed, what);
    });
  });
  return counts;
};
const assertMade = (counts, labels) => labels.forEach((label) => assert.ok((counts[label] || 0) >= LEAST_CHANGES, 'the change was made only ' + (counts[label] || 0) + ' times for ' + label + ' (at least ' + LEAST_CHANGES + ' wanted)'));
const placedKinds = () => Object.keys(RULES).filter((kind) => MAKERS[kind] && MAKERS[kind].place);

// ---- the bytes test: changes the viewer may not see ----------------------------------------------------------------

test('every kind with a rule has a maker, so the bytes test covers it', () => {
  const missing = Object.keys(RULES).filter((kind) => !MAKERS[kind]);
  assert.deepStrictEqual(missing, [], 'kinds with a rule and no maker in MAKERS: ' + missing.join(', '));
});

test('hidden: moving a hidden thing between unseen cells leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    hiddenThings(context).filter(({ kind }) => MAKERS[kind].place).forEach(({ kind, thing }) => {
      const cells = unseenCells(context);
      for (let attempt = 0; attempt < PLACEMENT_TRIES && cells.length; attempt++) {
        const moved = MAKERS[kind].place(thing, context.rng.pick(cells));
        if (oracleShown(RULES[kind], moved, context.viewer, context.scene, context.options.memory)) continue;
        made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, moved)), kind, 'moving hidden ' + kind + ' "' + thing.id + '"');
        return;
      }
    });
  }, assertEqualBytes);
  assertMade(counts, placedKinds());
});

test('hidden: adding a hidden thing leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    Object.keys(RULES).forEach((kind) => {
      const cells = unseenCells(context);
      for (let attempt = 0; attempt < PLACEMENT_TRIES; attempt++) {
        const added = MAKERS[kind].make(context.rng, 'added-' + attempt, cells.length ? context.rng.pick(cells) : anyCell(context.rng, context.scene.board));
        if (oracleShown(RULES[kind], added, context.viewer, context.scene, context.options.memory)) continue;
        made(withThings(context.scene, kind, [...(context.scene.things[kind] || []), added]), kind, 'adding hidden ' + kind + ' "' + added.id + '"');
        return;
      }
    });
  }, assertEqualBytes);
  assertMade(counts, Object.keys(RULES));
});

test('hidden: removing a hidden thing leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    hiddenThings(context).forEach(({ kind, thing }) => made(withThings(context.scene, kind, context.scene.things[kind].filter((other) => other !== thing)), kind, 'removing hidden ' + kind + ' "' + thing.id + '"'));
  }, assertEqualBytes);
  assertMade(counts, Object.keys(RULES));
});

test('hidden: changing each field of a hidden thing leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    hiddenThings(context).forEach(({ kind, thing }) => {
      Object.keys(thing).filter((name) => name !== 'id').forEach((name) => {
        const changed = { ...thing, [name]: changedValue(thing[name]) };
        // A change that brings the thing into sight (an owner set to the viewer, a step onto a seen cell) is not hidden.
        if (!isAccepted(kind, changed, context.scene.board) || oracleShown(RULES[kind], changed, context.viewer, context.scene, context.options.memory)) return;
        made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, changed)), kind, 'changing ' + name + ' of hidden ' + kind + ' "' + thing.id + '"');
      });
    });
  }, assertEqualBytes);
  assertMade(counts, Object.keys(RULES));
});

test('hidden: changing a door with no seen cell beside it leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    const isCellSeen = seenTestOf(context.viewer, context.scene.board.w, context.scene.board.h);
    context.scene.things.doors.filter((door) => !RULES.doors.cellsOf(door, context.scene.board).some((cell) => isCellSeen(cell.x, cell.y))).forEach((door) => {
      made(withThings(context.scene, 'doors', replaced(context.scene.things.doors, door, { ...door, state: NEXT_DOOR_STATE[door.state] })), 'doors', 'turning door "' + door.id + '" from ' + door.state);
    });
  }, assertEqualBytes);
  assertMade(counts, ['doors']);
});

test('hidden: changing an unseen tile leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    context.rng.shuffle(unseenCells(context)).slice(0, CELLS_TRIED).forEach((cell) => {
      const tiles = context.scene.board.tiles.slice();
      const index = cell.y * context.scene.board.w + cell.x;
      tiles[index] = tiles[index] === 'changed' ? '.' : 'changed';
      made({ ...context.scene, board: { ...context.scene.board, tiles } }, 'tiles', 'changing the unseen tile at ' + cell.x + ', ' + cell.y);
    });
  }, assertEqualBytes);
  assertMade(counts, ['tiles']);
});

test('hidden: changing the light of an unseen cell leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    if (!context.scene.board.light) return;
    context.rng.shuffle(unseenCells(context)).slice(0, CELLS_TRIED).forEach((cell) => {
      const light = context.scene.board.light.slice();
      light[cell.y * context.scene.board.w + cell.x] += 1;
      made({ ...context.scene, board: { ...context.scene.board, light } }, 'light', 'changing the light at ' + cell.x + ', ' + cell.y);
    });
  }, assertEqualBytes);
  assertMade(counts, ['light']);
});

test('hidden: changing a field the viewer is not sent, on a thing it is sent, leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    shownThings(context).forEach(({ kind, thing }) => {
      const sent = sentNames(RULES[kind], thing, context.viewer);
      const unsent = [...Object.keys(thing).filter((name) => !sent.has(name)), 'addedField'];
      unsent.forEach((name) => {
        const changed = { ...thing, [name]: name in thing ? changedValue(thing[name]) : 'new' };
        if (!isAccepted(kind, changed, context.scene.board) || !oracleShown(RULES[kind], changed, context.viewer, context.scene, context.options.memory)) return;
        // A change that alters which fields are sent (a new holder, who is then sent the owner's fields) is one the viewer sees.
        if (!sameNames(sentNames(RULES[kind], changed, context.viewer), sent)) return;
        // So is a change of whether this viewer owns it: an owner is sent a door's real state, anyone else its look.
        if (isOwnedBy(RULES[kind], changed, context.viewer) !== isOwnedBy(RULES[kind], thing, context.viewer)) return;
        made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, changed)), kind, 'changing the unsent ' + name + ' of ' + kind + ' "' + thing.id + '"');
      });
    });
  }, assertEqualBytes);
  assertMade(counts, Object.keys(RULES));
});

test("hidden: changing another viewer's owned-only fields leaves the bytes equal", () => {
  const counts = overEveryContext((context, made) => {
    shownThings(context).filter(({ kind, thing }) => RULES[kind].ownedFields && RULES[kind].ownerOf && RULES[kind].ownerOf(thing) !== null && !isOwnedBy(RULES[kind], thing, context.viewer)).forEach(({ kind, thing }) => {
      namesFrom(RULES[kind].ownedFields, thing, context.viewer).filter((name) => name in thing).forEach((name) => {
        made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, { ...thing, [name]: changedValue(thing[name]) })), kind, 'changing ' + name + ' of ' + kind + ' "' + thing.id + '", owned by ' + RULES[kind].ownerOf(thing));
      });
    });
  }, assertEqualBytes);
  assertMade(counts, ['pieces']);
});

test('hidden: anything done to a kind with no rule leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    const list = context.scene.things[UNRULED_KIND];
    made(withThings(context.scene, UNRULED_KIND, [...list, UNRULED_MAKER.make(context.rng, 'new')]), 'added', 'adding to ' + UNRULED_KIND);
    list.forEach((thing) => {
      made(withThings(context.scene, UNRULED_KIND, replaced(list, thing, { ...thing, truth: thing.truth + 1 })), 'changed', 'changing ' + UNRULED_KIND + ' "' + thing.id + '"');
      made(withThings(context.scene, UNRULED_KIND, list.filter((other) => other !== thing)), 'removed', 'removing ' + UNRULED_KIND + ' "' + thing.id + '"');
    });
  }, assertEqualBytes);
  assertMade(counts, ['added', 'changed', 'removed']);
});

test('hidden: reordering every list and rebuilding every object with its keys in another order leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    const shuffledThings = Object.fromEntries(context.rng.shuffle(Object.keys(context.scene.things)).map((kind) => [kind, context.rng.shuffle(context.scene.things[kind])]));
    const rebuilt = rebuiltReversed({ things: shuffledThings, board: context.scene.board });
    made(rebuilt, 'reordered', 'reordering the lists and rebuilding the objects');
    // The memory, too, may have been built in another order.
    if (context.options.memory) made({ ...rebuilt }, 'reordered with memory', 'the same, with the memory rebuilt');
  }, (context, changed, what) => assertEqualBytes({ ...context, options: { ...context.options, memory: context.options.memory && rebuiltReversed(context.options.memory) } }, changed, what));
  assertMade(counts, ['reordered', 'reordered with memory']);
});

// ---- the accept arm: changes the viewer may see --------------------------------------------------------------------

test('seen: changing a seen tile changes the bytes', () => {
  const counts = overEveryContext((context, made) => {
    context.rng.shuffle(seenCells(context)).slice(0, CELLS_TRIED).forEach((cell) => {
      const tiles = context.scene.board.tiles.slice();
      const index = cell.y * context.scene.board.w + cell.x;
      tiles[index] = tiles[index] === 'changed' ? '.' : 'changed';
      made({ ...context.scene, board: { ...context.scene.board, tiles } }, 'tiles', 'changing the seen tile at ' + cell.x + ', ' + cell.y);
    });
  }, assertDifferentBytes);
  assertMade(counts, ['tiles']);
});

test('seen: changing the light of a seen cell changes the bytes', () => {
  const counts = overEveryContext((context, made) => {
    if (!context.scene.board.light) return;
    context.rng.shuffle(seenCells(context)).slice(0, CELLS_TRIED).forEach((cell) => {
      const light = context.scene.board.light.slice();
      light[cell.y * context.scene.board.w + cell.x] += 1;
      made({ ...context.scene, board: { ...context.scene.board, light } }, 'light', 'changing the light at ' + cell.x + ', ' + cell.y);
    });
  }, assertDifferentBytes);
  assertMade(counts, ['light']);
});

test('seen: moving a thing the viewer is sent changes the bytes', () => {
  const counts = overEveryContext((context, made) => {
    shownThings(context).filter(({ kind }) => MAKERS[kind].place).forEach(({ kind, thing }) => {
      const moved = MAKERS[kind].place(thing, anyCell(context.rng, context.scene.board));
      if (JSON.stringify(moved) === JSON.stringify(thing)) return;
      // A region moved onto cells it already showed (its unknown cells dropped) is sent as before.
      const isSentAsBefore = oracleShown(RULES[kind], moved, context.viewer, context.scene, context.options.memory) && witnessSent(RULES[kind], moved, context.viewer, context.scene) === witnessSent(RULES[kind], thing, context.viewer, context.scene);
      if (isSentAsBefore) return;
      made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, moved)), kind, 'moving ' + kind + ' "' + thing.id + '"');
    });
  }, assertDifferentBytes);
  assertMade(counts, placedKinds());
});

test('seen: changing each field the viewer is sent changes the bytes', () => {
  const counts = overEveryContext((context, made) => {
    shownThings(context).forEach(({ kind, thing }) => {
      [...sentNames(RULES[kind], thing, context.viewer)].filter((name) => name !== 'id' && name in thing).forEach((name) => {
        const changed = { ...thing, [name]: changedValue(thing[name]) };
        if (!isAccepted(kind, changed, context.scene.board)) return;
        // A change the thing's look hides (a locked door turned to a state that also looks shut) is not one the viewer may see.
        const lookOf = (candidate) => JSON.stringify(sentSource(RULES[kind], candidate, context.viewer)[name]);
        if (lookOf(changed) === lookOf(thing)) return;
        made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, changed)), kind, 'changing the sent ' + name + ' of ' + kind + ' "' + thing.id + '"');
      });
    });
  }, assertDifferentBytes);
  assertMade(counts, Object.keys(RULES));
});

test('seen: adding a thing the viewer may see changes the bytes', () => {
  const counts = overEveryContext((context, made) => {
    Object.keys(RULES).forEach((kind) => {
      const cells = seenCells(context);
      for (let attempt = 0; attempt < PLACEMENT_TRIES; attempt++) {
        const added = { ...MAKERS[kind].make(context.rng, 'seen-' + attempt, cells.length ? context.rng.pick(cells) : anyCell(context.rng, context.scene.board)) };
        if (!oracleShown(RULES[kind], added, context.viewer, context.scene, context.options.memory)) continue;
        made(withThings(context.scene, kind, [...(context.scene.things[kind] || []), added]), kind, 'adding ' + kind + ' "' + added.id + '"');
        return;
      }
    });
  }, assertDifferentBytes);
  assertMade(counts, Object.keys(RULES));
});

// ---- what the view holds -------------------------------------------------------------------------------------------

/** A small scene whose every answer is worked out by hand. Ann sees the left three cells of a 5 by 2 board. */
const handScene = () => ({
  board: { w: 5, h: 2, tiles: ['.', '.', '.', '#', '~', '.', '.', '.', '.', '.'], light: [1, 0.5, 1, 0.2, 0.9, 1, 1, 1, 1, 1] },
  things: {
    pieces: [
      { id: 'wolf', x: 4, y: 0, size: 1, name: 'Wolf', owner: 'ref', bar: 0.4 },
      { id: 'scout', x: 0, y: 0, name: 'Scout', owner: 'ann', bar: 0.8, secretLevel: 3 },
      { id: 'ogre', x: 2, y: 0, size: 2, name: 'Ogre', owner: 'ref', bar: 0.9 },
      { id: 'guard', x: 4, y: 1, name: 'Guard', owner: 'blue', bar: 0.5 },
    ],
    doors: [
      { id: 'd-left', x: 2, y: 0, side: 'east', state: 'shut' },
      { id: 'd-far', x: 4, y: 0, side: 'south', state: 'open' },
    ],
    marks: [
      { id: 'm-own', owner: 'ann', layer: 'private', kind: 'line', points: [{ x: 4.5, y: 1.5 }] },
      { id: 'm-other-private', owner: 'bo', layer: 'private', kind: 'line', points: [{ x: 0.5, y: 0.5 }] },
      { id: 'm-other-shared', owner: 'bo', layer: 'shared', kind: 'line', points: [{ x: 1.5, y: 0.5 }] },
    ],
    notes: [{ id: 'n-ann', owner: 'ann', text: 'mine' }, { id: 'n-bo', owner: 'bo', text: 'not hers' }],
    lights: [{ id: 'torch', x: 3, y: 0, bright: 2, dim: 1 }],
    secrets: [{ id: 'trap', x: 0, y: 0 }],
  },
});
const ANN = { id: 'ann', owns: ['ann'], sees: [1, 1, 1, 0, 0, 0, 0, 0, 0, 0] };
/** A sight map of the hand scene with no cell seen. */
const NOTHING_SEEN = () => new Array(handScene().board.tiles.length).fill(0);
const idsOf = (list) => list.map((thing) => thing.id);

test('the kit rows mean what they say, on a scene worked out by hand', () => {
  const view = viewerView.of(handScene(), ANN);
  // The ogre is two cells a side and one of its cells is seen: shown whole. The wolf and the guard are not.
  assert.deepStrictEqual(idsOf(view.things.pieces), ['ogre', 'scout']);
  // A door is shown when a cell beside it is seen: d-left stands between (2, 0) and (3, 0); d-far has neither seen.
  assert.deepStrictEqual(idsOf(view.things.doors), ['d-left']);
  // Her own private mark is sent wherever it is; another's private mark is not, even in sight; a shared one in sight is.
  assert.deepStrictEqual(idsOf(view.things.marks), ['m-other-shared', 'm-own']);
  assert.deepStrictEqual(idsOf(view.things.notes), ['n-ann']);
  // The torch stands on an unseen cell and lights seen ones: its row is not sent, the seen cells' light is.
  assert.deepStrictEqual(view.things.lights, []);
  assert.deepStrictEqual(view.board.light, [1, 0.5, 1, null, null, null, null, null, null, null]);
  assert.deepStrictEqual(view.board.tiles, ['.', '.', '.', null, null, null, null, null, null, null]);
  // Fields: her own piece carries its bar; the ogre does not; no piece carries a field outside the row.
  assert.deepStrictEqual(view.things.pieces.find((piece) => piece.id === 'scout'), { id: 'scout', x: 0, y: 0, name: 'Scout', owner: 'ann', bar: 0.8 });
  assert.deepStrictEqual(view.things.pieces.find((piece) => piece.id === 'ogre'), { id: 'ogre', x: 2, y: 0, size: 2, name: 'Ogre', owner: 'ref' });
  const text = new TextDecoder().decode(viewerView.bytes(view));
  ['wolf', 'guard', 'd-far', 'm-other-private', 'n-bo', 'torch', 'trap', 'secretLevel', 'not hers'].forEach((word) => assert.ok(!text.includes(word), 'the bytes hold "' + word + '"'));
});

test('owner names: a viewer that speaks for a side is sent what that side owns', () => {
  const view = viewerView.of(handScene(), { id: 'bo', owns: ['bo', 'blue'], sees: NOTHING_SEEN() });
  assert.deepStrictEqual(idsOf(view.things.pieces), ['guard']);
  assert.strictEqual(view.things.pieces[0].bar, 0.5);
  assert.deepStrictEqual(idsOf(view.things.notes), ['n-bo']);
});

test('a fields function: a card face down sends its back, face up its face, and its holder sees its face', () => {
  const rules = { cards: CALLER_RULES.cards };
  const sceneWith = (card) => ({ board: { w: 1, h: 1, tiles: ['.'] }, things: { cards: [card] } });
  const looker = { id: 'ann', sees: [1] };
  const cardsSent = (card, viewer = looker) => viewerView.of(sceneWith(card), viewer, { rules }).things.cards;
  const bytesOf = (card) => viewerView.bytes(viewerView.of(sceneWith(card), looker, { rules }));
  const down = { id: 'k1', at: 'table', faceUp: false, face: 'seven', back: 'blue', holder: 'bo' };
  assert.deepStrictEqual(cardsSent(down), [{ id: 'k1', at: 'table', faceUp: false, holder: 'bo', back: 'blue' }]);
  // A change to the face, which the function does not send, leaves the bytes equal; a change to the back, which it sends, does not.
  assert.ok(sameBytes(bytesOf(down), bytesOf({ ...down, face: 'two' })), 'the face of a card lying face down reached the bytes');
  assert.ok(!sameBytes(bytesOf(down), bytesOf({ ...down, back: 'red' })), 'the back of a card lying face down did not reach the bytes');
  // Turned over, it sends its face and no longer its back.
  assert.deepStrictEqual(cardsSent({ ...down, faceUp: true }), [{ id: 'k1', at: 'table', faceUp: true, holder: 'bo', face: 'seven' }]);
  // Its holder is sent its face while it lies face down; in the draw pile it is sent to nobody.
  assert.strictEqual(cardsSent(down, { id: 'bo', owns: ['bo'], sees: [0] })[0].face, 'seven');
  assert.deepStrictEqual(cardsSent({ ...down, at: 'pile' }), []);
  // A function that gives anything but a list of names is refused, naming the kind and the thing.
  const broken = { cards: { ...CALLER_RULES.cards, fields: () => 'face' } };
  assert.throws(() => viewerView.of(sceneWith(down), looker, { rules: broken }), /Kit\.viewerView\.of: fields for "cards" gave string for "k1"; fix: return a list of field names/);
});

test('fail closed: a kind with no rule is in no view, and is refused by name when asked', () => {
  contexts.forEach((context) => assert.ok(!(UNRULED_KIND in viewOf(context, context.scene).things), where(context) + ': the kind with no rule was sent'));
  const referee = viewerView.of(handScene(), { id: 'ref', seesAll: true });
  assert.ok(!(UNRULED_KIND in referee.things), 'a referee was sent the kind with no rule');
  assert.throws(() => viewerView.of(handScene(), ANN, { kindWithoutRule: 'throw' }), /Kit\.viewerView\.of: the scene holds the kind\(s\) secrets with no rule/);
  // Accept arm: with a row of its own the kind is sent.
  const ruled = viewerView.of(handScene(), ANN, { rules: { secrets: { cellsOf: (thing) => [{ x: thing.x, y: thing.y }], shown: 'inSight', fields: ['id'] } }, kindWithoutRule: 'throw' });
  assert.deepStrictEqual(idsOf(ruled.things.secrets), ['trap']);
});

test('fail closed: a thing with no id, or an id twice, is refused', () => {
  const scene = handScene();
  assert.throws(() => viewerView.of(withThings(scene, 'pieces', [...scene.things.pieces, { x: 0, y: 0 }]), ANN), /Kit\.viewerView\.of: things\.pieces\[4\] has no id; fix:/);
  assert.throws(() => viewerView.of(withThings(scene, 'notes', [{ id: '', owner: 'ann' }]), ANN), /has no id/);
  assert.throws(() => viewerView.of(withThings(scene, 'doors', [{ id: 'a', x: 0, y: 0, state: 'shut' }, { id: 'a', x: 1, y: 0, state: 'shut' }]), ANN), /holds the id "a" twice/);
  assert.throws(() => viewerView.of(withThings(scene, UNRULED_KIND, [{ truth: 1 }]), ANN), /things\.secrets\[0\] has no id/);
});

test('fail closed: a viewer with no sees sees nothing, and is still sent what it owns', () => {
  const view = viewerView.of(handScene(), { id: 'ann', owns: ['ann'] });
  assert.ok(view.board.tiles.every((tile) => tile === null), 'a tile was sent');
  assert.ok(view.board.light.every((level) => level === null), 'a light level was sent');
  assert.deepStrictEqual(idsOf(view.things.pieces), ['scout']);
  assert.deepStrictEqual(idsOf(view.things.doors), []);
  assert.deepStrictEqual(idsOf(view.things.marks), ['m-own']);
});

test('entry checks name the fault and the fix', () => {
  const scene = handScene();
  assert.throws(() => viewerView.of(scene, { id: 'ann', sees: [1, 0] }), /sees has 2 entries for 10 cells; fix:/);
  assert.throws(() => viewerView.of(scene, { id: 'ann', sees: scene.board.light }), /sees\[1\] is 0\.5; fix: 1 for a cell seen now/);
  assert.throws(() => viewerView.of(scene, { sees: ANN.sees }), /the viewer has no id/);
  assert.throws(() => viewerView.of(scene, ANN, { memmory: null }), /unknown option "memmory"; fix: the options are rules, memory, kindWithoutRule/);
  assert.throws(() => viewerView.of({ board: { w: 2, h: 2, tiles: ['.'] }, things: {} }, ANN), /the board has 1 tiles for 4 cells/);
  assert.throws(() => viewerView.of({ board: { w: 0, h: 2, tiles: [] }, things: {} }, ANN), /the board is 0 by 2; fix: give w and h as whole numbers from 1/);
  assert.throws(() => viewerView.of(withThings(scene, 'pieces', [{ id: 'p', x: 0, y: 0, owner: 'ann', name: Number.NaN }]), ANN), /things\.pieces\["p"\]\.name is NaN; fix: send finite numbers only/);
  assert.throws(() => viewerView.of(withThings(scene, 'pieces', [{ id: 'p', x: 0, y: 0, owner: 'ann', name: () => 'x' }]), ANN), /\.name is a function/);
  assert.throws(() => viewerView.rulesFor({ cards: { cellsOf: () => [], shown: 'sometimes', fields: ['id'] } }), /the rule for "cards" has shown "sometimes"; fix: use inSight, owned, ownedOrInSight, always, never or a function/);
  assert.throws(() => viewerView.rulesFor({ cards: { shown: 'owned', fields: ['id'] } }), /the rule for "cards" has no cellsOf function/);
  // Accept arm: the same scene and viewer, well formed, make a view.
  assert.ok(viewerView.of(scene, ANN).things.pieces.length > 0);
});

test('rulesFor: a caller row replaces the kit row of its kind whole, null removes it, others stay', () => {
  const rules = viewerView.rulesFor({ notes: { cellsOf: () => [], shown: 'always', fields: ['id', 'text'] }, lights: null });
  assert.strictEqual(rules.notes.shown, 'always');
  assert.ok(!('lights' in rules));
  assert.strictEqual(rules.pieces, viewerView.RULES.pieces);
  const view = viewerView.of(handScene(), ANN, { rules: { notes: rules.notes, lights: null } });
  assert.deepStrictEqual(view.things.notes, [{ id: 'n-ann', text: 'mine' }, { id: 'n-bo', text: 'not hers' }]);
  assert.ok(!('lights' in view.things));
});

test('a referee (seesAll) is sent every field of everything, and hiddenFrom is empty for it', () => {
  const scene = handScene();
  const ruledOnly = { ...scene, things: Object.fromEntries(Object.entries(scene.things).filter((entry) => entry[0] !== UNRULED_KIND)) };
  const referee = { id: 'ref', seesAll: true };
  const view = viewerView.of(ruledOnly, referee);
  Object.keys(ruledOnly.things).forEach((kind) => assert.deepStrictEqual(view.things[kind], [...ruledOnly.things[kind]].sort((first, second) => (first.id < second.id ? -1 : 1)), kind + ' was not sent whole'));
  assert.deepStrictEqual(view.board.tiles, scene.board.tiles);
  assert.deepStrictEqual(viewerView.hiddenFrom(ruledOnly, referee), { things: {}, cells: [] });
  // A kind with no rule is not sent even to a referee, so hiddenFrom names it.
  assert.deepStrictEqual(viewerView.hiddenFrom(scene, referee).things, { secrets: ['trap'] });
  // Over the generated scenes too.
  contexts.forEach((context) => {
    const hidden = viewerView.hiddenFrom({ ...context.scene, things: { ...context.scene.things, [UNRULED_KIND]: [] } }, referee, { rules: CALLER_RULES });
    assert.deepStrictEqual(hidden, { things: {}, cells: [] }, where(context));
  });
});

test('hiddenFrom names what a player is not sent, and none of it is in the view', () => {
  const scene = handScene();
  const hidden = viewerView.hiddenFrom(scene, ANN);
  assert.deepStrictEqual(hidden.things, { doors: ['d-far'], lights: ['torch'], marks: ['m-other-private'], notes: ['n-bo'], pieces: ['guard', 'wolf'], secrets: ['trap'] });
  assert.deepStrictEqual(hidden.cells.length, 7);
  contexts.forEach((context) => {
    const text = new TextDecoder().decode(context.bytes);
    const found = viewerView.hiddenFrom(context.scene, context.viewer, context.options);
    const view = viewOf(context, context.scene);
    Object.entries(found.things).forEach(([kind, ids]) => ids.forEach((id) => assert.ok(!(view.things[kind] || []).some((thing) => thing.id === id), where(context) + ': hidden ' + kind + ' "' + id + '" is in the view')));
    found.cells.forEach((cell) => assert.strictEqual(view.board.seen[cell.y * view.board.w + cell.x], 0, where(context)));
    assert.ok(!text.includes('secretLevel') && !text.includes('"truth"'), where(context) + ': a field outside every row is in the bytes');
  });
});

// ---- memory --------------------------------------------------------------------------------------------------------

/**
 * A corridor one row high. The scout watches from the left; the cells it sees are handed in. The wolf's cells, and
 * the last cell the scout sees, are named for the steps of the memory test.
 */
const CORRIDOR = { length: 6, wolfFirst: 2, wolfGone: 5, wolfOn: 4, wolfBack: 3, seesFar: 3, seesNear: 1 };
const corridor = (wolfAt) => ({ board: { w: CORRIDOR.length, h: 1, tiles: new Array(CORRIDOR.length).fill('.') }, things: { pieces: [{ id: 'scout', x: 0, y: 0, owner: 'ann' }, { id: 'wolf', x: wolfAt, y: 0, owner: 'ref', name: 'Wolf' }] } });
const seesUpTo = (last) => ({ id: 'ann', owns: ['ann'], sees: Array.from({ length: CORRIDOR.length }, (_unused, x) => (x <= last ? 1 : 0)) });

test('memory: a piece seen, then out of sight, is sent where it was last seen and does not follow the real piece', () => {
  const first = viewerView.of(corridor(CORRIDOR.wolfFirst), seesUpTo(CORRIDOR.seesFar));
  let memory = viewerView.remembered(null, first);
  // The wolf walks to the far end; the scout now sees only cells 0 and 1.
  const second = viewerView.of(corridor(CORRIDOR.wolfGone), seesUpTo(CORRIDOR.seesNear), { memory });
  assert.deepStrictEqual(idsOf(second.things.pieces), ['scout']);
  assert.deepStrictEqual(second.lastSeen.pieces, [{ id: 'wolf', x: CORRIDOR.wolfFirst, y: 0, owner: 'ref', name: 'Wolf' }]);
  assert.deepStrictEqual(second.board.tiles, ['.', '.', '.', '.', null, null]);
  memory = viewerView.remembered(memory, second);
  // It walks on: what is remembered does not follow it, so the bytes are equal.
  const third = viewerView.of(corridor(CORRIDOR.wolfOn), seesUpTo(CORRIDOR.seesNear), { memory });
  assert.ok(sameBytes(viewerView.bytes(second), viewerView.bytes(third)), 'the remembered wolf followed the real one: ' + viewerView.differences(second, third).join(', '));
  // The scout looks at the wolf's first cell again and the wolf is not there: it is no longer remembered.
  const fourth = viewerView.of(corridor(CORRIDOR.wolfOn), seesUpTo(CORRIDOR.wolfFirst), { memory: viewerView.remembered(memory, third) });
  assert.deepStrictEqual(fourth.lastSeen.pieces, []);
  // Accept arm: the wolf in sight again is sent where it is now.
  const fifth = viewerView.of(corridor(CORRIDOR.wolfBack), seesUpTo(CORRIDOR.seesFar), { memory: viewerView.remembered(memory, fourth) });
  assert.deepStrictEqual(fifth.things.pieces.find((piece) => piece.id === 'wolf').x, CORRIDOR.wolfBack);
});

test('memory: it holds only what views held, belongs to one viewer, and a kind that does not remember is not recalled', () => {
  const memory = viewerView.remembered(null, viewerView.of(handScene(), ANN));
  const text = JSON.stringify(memory);
  ['wolf', 'guard', 'd-far', 'n-bo', 'trap', 'secretLevel'].forEach((word) => assert.ok(!text.includes(word), 'the memory holds "' + word + '"'));
  assert.throws(() => viewerView.of(handScene(), { id: 'bo', sees: ANN.sees }, { memory }), /the memory is "ann"'s and the viewer is "bo"/);
  assert.throws(() => viewerView.of(corridor(CORRIDOR.wolfFirst), seesUpTo(CORRIDOR.seesNear), { memory }), /start a new memory/);
  // Marks do not remember: a shared mark out of sight now is not recalled. Pieces do: the ogre is.
  const later = viewerView.of(handScene(), { id: 'ann', owns: ['ann'], sees: NOTHING_SEEN() }, { memory });
  assert.deepStrictEqual(later.lastSeen.marks, undefined);
  assert.deepStrictEqual(idsOf(later.lastSeen.pieces), ['ogre']);
  assert.deepStrictEqual(later.board.tiles, ['.', '.', '.', null, null, null, null, null, null, null]);
  assert.ok(later.board.light.every((level) => level === null), 'light was sent for a cell only remembered');
});

// ---- bytes, digest, differences ------------------------------------------------------------------------------------

test('bytes: canonical JSON with keys sorted, numbers one way, and undefined refused', () => {
  const text = (value) => new TextDecoder().decode(viewerView.bytes(value));
  assert.strictEqual(text({ b: [2, 1], a: { d: -0, c: 'é' } }), '{"a":{"c":"é","d":0},"b":[2,1]}');
  assert.strictEqual(text({ kept: 1, gone: undefined }), '{"kept":1}');
  assert.throws(() => viewerView.bytes({ list: [1, undefined] }), /view\.list\[1\] is undefined/);
  assert.throws(() => viewerView.bytes({ level: Number.POSITIVE_INFINITY }), /view\.level is Infinity/);
  assert.throws(() => viewerView.bytes({ when: new Date(0) }), /view\.when is not plain data/);
  // Two equal views from scenes built in different orders have equal bytes, and so equal lengths.
  const scene = handScene();
  const reversed = rebuiltReversed({ things: Object.fromEntries(Object.entries(scene.things).reverse().map((entry) => [entry[0], [...entry[1]].reverse()])), board: scene.board });
  assert.ok(sameBytes(viewerView.bytes(viewerView.of(scene, ANN)), viewerView.bytes(viewerView.of(reversed, ANN))));
});

test('digest: equal bytes give equal digests, and a changed byte or length a different one', () => {
  const data = viewerView.bytes(viewerView.of(handScene(), ANN));
  const digest = viewerView.digest(data);
  assert.match(digest, /^[0-9a-f]{14}$/);
  assert.strictEqual(viewerView.digest(data.slice()), digest);
  const changed = data.slice();
  changed[changed.length - 2] ^= 1;
  assert.notStrictEqual(viewerView.digest(changed), digest);
  const longer = new Uint8Array(data.length + 1);
  longer.set(data);
  assert.notStrictEqual(viewerView.digest(longer), digest);
  assert.throws(() => viewerView.digest('text'), /needs a Uint8Array/);
});

test('differences: paths name things by id and cells by place', () => {
  const before = viewerView.of(handScene(), ANN);
  const scene = handScene();
  const after = viewerView.of({ ...scene, board: { ...scene.board, tiles: ['.', '#', '.', '#', '~', '.', '.', '.', '.', '.'] }, things: { ...scene.things, pieces: scene.things.pieces.map((piece) => (piece.id === 'ogre' ? { ...piece, x: 1 } : piece)) } }, ANN);
  assert.deepStrictEqual(viewerView.differences(before, after), ['board.tiles[1]', 'things.pieces[id=ogre].x']);
  assert.deepStrictEqual(viewerView.differences(before, viewerView.of(handScene(), ANN)), []);
});

test('speed: one view of a 128 by 128 board with 600 things', () => {
  const rng = Kit.rng(SCENE_SEED);
  const side = TIMED_SIDE;
  const board = { w: side, h: side, tiles: new Array(side * side).fill('.'), light: new Array(side * side).fill(1) };
  const pieces = Array.from({ length: TIMED_THING_COUNT }, (_unused, index) => MAKERS.pieces.make(rng, 'p' + index, anyCell(rng, board)));
  const viewer = { id: 'ann', sees: randomSees(rng, side * side) };
  const started = Date.now();
  const view = viewerView.of({ board, things: { pieces } }, viewer);
  const bytesLength = viewerView.bytes(view).length;
  const milliseconds = Date.now() - started;
  console.log('      one view and its bytes: ' + milliseconds + ' ms, ' + bytesLength + ' bytes');
  assert.ok(milliseconds < TIMED_MOST_MS, 'took ' + milliseconds + ' ms');
});

// ---- the bytes test: more changes the viewer may not see ----------------------------------------------------------

test('hidden: renaming a hidden thing leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    hiddenThings(context).forEach(({ kind, thing }) => {
      const renamed = { ...thing, id: 'renamed-' + thing.id };
      if (oracleShown(RULES[kind], renamed, context.viewer, context.scene, context.options.memory)) return;
      made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, renamed)), kind, 'renaming hidden ' + kind + ' "' + thing.id + '"');
    });
  }, assertEqualBytes);
  assertMade(counts, Object.keys(RULES));
});

test('hidden: odd but plain values on a hidden thing leave the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    // The first hidden thing of each kind, and one of its fields picked by the seed: every odd value is tried on it.
    const firstOfKind = hiddenThings(context).filter((entry, index, all) => all.findIndex((other) => other.kind === entry.kind) === index);
    firstOfKind.forEach(({ kind, thing }) => {
      [context.rng.pick(Object.keys(thing).filter((name) => name !== 'id'))].forEach((name) => {
        ODD_VALUES.forEach((value) => {
          const changed = { ...thing, [name]: value };
          if (!isAccepted(kind, changed, context.scene.board) || oracleShown(RULES[kind], changed, context.viewer, context.scene, context.options.memory)) return;
          made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, changed)), kind, 'setting ' + name + ' of hidden ' + kind + ' "' + thing.id + '" to ' + JSON.stringify(value));
        });
      });
    });
  }, assertEqualBytes);
  assertMade(counts, Object.keys(RULES));
});

/** The words a call throws, or null when it does not throw. */
const errorOf = (call) => {
  try {
    call();
    return null;
  } catch (error) {
    return error.message;
  }
};

test('hidden: a value that is not plain data on a hidden thing is refused in the same words for every viewer', () => {
  let refused = 0;
  contexts.filter((context) => !context.options.memory).forEach((context) => {
    hiddenThings(context).slice(0, 1).forEach(({ kind, thing }) => {
      BAD_VALUES.forEach((value) => {
        const changed = withThings(context.scene, kind, replaced(context.scene.things[kind], thing, { ...thing, odd: value }));
        const words = [context.viewer, ...VIEWERS, { id: 'ref', seesAll: true }].map((viewer) => errorOf(() => viewerView.of(changed, viewer, { rules: CALLER_RULES })));
        assert.ok(words[0] !== null, where(context) + ': a hidden ' + kind + ' holding ' + String(value) + ' was not refused');
        assert.ok(words.every((text) => text === words[0]), where(context) + ': the refusal differs by viewer: ' + words.join(' | '));
        refused++;
      });
    });
  });
  assert.ok(refused >= LEAST_CHANGES, 'only ' + refused + ' refusals were tried');
});

test('hidden: a huge size on a hidden piece leaves the bytes equal, and costs no more than the board', () => {
  const counts = overEveryContext((context, made) => {
    hiddenThings(context).filter(({ kind }) => kind === 'pieces').forEach(({ thing }) => {
      const huge = { ...thing, size: HUGE_SIZE };
      if (oracleShown(RULES.pieces, huge, context.viewer, context.scene, context.options.memory)) return;
      made(withThings(context.scene, 'pieces', replaced(context.scene.things.pieces, thing, huge)), 'pieces', 'giving hidden piece "' + thing.id + '" size ' + HUGE_SIZE);
    });
  }, assertEqualBytes);
  assertMade(counts, ['pieces']);
});

test('hidden: kinds named after built-in keys, with no rule, leave the bytes equal; with a row they are sent', () => {
  const alwaysRow = { cellsOf: () => [], shown: 'always', fields: ['id'] };
  const builtInRows = Object.fromEntries(BUILT_IN_KINDS.map((kind) => [kind, alwaysRow]));
  const counts = overEveryContext((context, made) => {
    const things = { ...context.scene.things };
    BUILT_IN_KINDS.forEach((kind) => {
      Object.defineProperty(things, kind, { value: [{ id: kind + '-1', truth: 1 }], enumerable: true, writable: true, configurable: true });
    });
    made({ ...context.scene, things }, 'built-in kinds', 'adding kinds named ' + BUILT_IN_KINDS.join(', '));
  }, (context, changed, what) => {
    assertEqualBytes(context, changed, what);
    // Accept arm: with a row for each, the same things are sent.
    const withRows = { ...context.options, rules: { ...CALLER_RULES, ...builtInRows } };
    const before = viewerView.bytes(viewerView.of(context.scene, context.viewer, withRows));
    const after = viewerView.of(changed, context.viewer, withRows);
    assert.ok(!sameBytes(before, viewerView.bytes(after)), where(context) + ': kinds named after built-in keys were not sent though they have a row');
    BUILT_IN_KINDS.forEach((kind) => assert.deepStrictEqual(Object.getOwnPropertyDescriptor(after.things, kind).value, [{ id: kind + '-1' }], where(context) + ': ' + kind));
  });
  assertMade(counts, ['built-in kinds']);
});

test('hidden: turning a seen door between shut and locked leaves the bytes equal: both look shut', () => {
  const counts = overEveryContext((context, made) => {
    // A door the viewer owns is sent its real state, so only the doors it does not own look shut either way.
    shownThings(context).filter(({ kind, thing }) => kind === 'doors' && thing.state !== 'open' && !isOwnedBy(RULES.doors, thing, context.viewer)).forEach(({ thing }) => {
      const turned = { ...thing, state: thing.state === 'shut' ? 'locked' : 'shut' };
      made(withThings(context.scene, 'doors', replaced(context.scene.things.doors, thing, turned)), 'doors', 'turning seen door "' + thing.id + '" from ' + thing.state);
    });
  }, assertEqualBytes);
  assertMade(counts, ['doors']);
});

test('hidden: a region added, removed or changed only on cells the viewer does not see now leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    const isSeen = seenTestOf(context.viewer, context.scene.board.w, context.scene.board.h);
    const unseen = unseenCells(context);
    if (!unseen.length) return;
    const regions = context.scene.things.regions;
    regions.forEach((region) => {
      const extra = context.rng.pick(unseen);
      const isThere = region.cells.some((cell) => cell.x === extra.x && cell.y === extra.y);
      if (!isThere) made(withThings(context.scene, 'regions', replaced(regions, region, { ...region, cells: [...region.cells, extra] })), 'unseen cell added', 'adding an unseen cell to region "' + region.id + '"');
      const kept = region.cells.filter((cell) => isSeen(cell.x, cell.y));
      if (kept.length !== region.cells.length) made(withThings(context.scene, 'regions', replaced(regions, region, { ...region, cells: kept })), 'unseen cells removed', 'removing the unseen cells of region "' + region.id + '"');
      if (!kept.length) made(withThings(context.scene, 'regions', regions.filter((other) => other !== region)), 'unseen region removed', 'removing region "' + region.id + '", which has no cell seen now');
    });
    const added = { id: 'unseen-room', label: 'Unseen room', look: 'cave', cells: context.rng.shuffle(unseen).slice(0, 2) };
    made(withThings(context.scene, 'regions', [...regions, added]), 'unseen region added', 'adding a region on unseen cells only');
  }, assertEqualBytes);
  assertMade(counts, ['unseen cell added', 'unseen cells removed', 'unseen region removed', 'unseen region added']);
});

// ---- owner names, sizes, one check for all, built-in names, the viewer read once -----------------------------------

test('owner names come only from owns: an id equal to an owner name gains nothing', () => {
  const scene = handScene();
  // "ref" owns the wolf and the ogre. A viewer who picks "ref" as its id is sent what any viewer with the same sight and owns is.
  const sameButId = (id) => viewerView.of(scene, { id, owns: ['ann'], sees: ANN.sees });
  const plain = sameButId('ann');
  const claimed = sameButId('ref');
  assert.deepStrictEqual(claimed.things, plain.things);
  assert.deepStrictEqual(claimed.lastSeen, plain.lastSeen);
  assert.deepStrictEqual(claimed.board, plain.board);
  assert.ok(!claimed.things.pieces.some((piece) => 'bar' in piece && piece.owner === 'ref'), 'an id gained the owner-only fields of what "ref" owns');
  // Accept arm: owns naming "ref" is sent what "ref" owns, its bar too.
  const owning = viewerView.of(scene, { id: 'ann', owns: ['ann', 'ref'], sees: ANN.sees });
  assert.strictEqual(owning.things.pieces.find((piece) => piece.id === 'wolf').bar, 0.4);
  // Over the generated scenes: the same viewer under every owner name as its id is sent equal things.
  contexts.filter((context) => !context.options.memory).forEach((context) => {
    const things = (id) => viewerView.of(context.scene, { ...context.viewer, id }, context.options).things;
    const first = things(context.viewer.id);
    OWNERS.filter((name) => name !== null).forEach((name) => assert.deepStrictEqual(things(name), first, where(context) + ': the id "' + name + '" changed what was sent'));
  });
});

test("size: a piece's footprint is cut to the board before any cell is listed, and a huge size is quick", () => {
  const board = { w: 5, h: 2 };
  const corner = { id: 'p', x: 3, y: 1, size: HUGE_SIZE };
  const cells = viewerView.RULES.pieces.cellsOf(corner, board);
  // Counted first, so a footprint that is not cut fails here at once, not inside a comparison of millions of cells.
  assert.ok(cells.length <= board.w * board.h, 'a footprint of ' + cells.length + ' cells was listed on a board of ' + board.w * board.h);
  assert.ok(cells.every((cell) => cell.x < board.w && cell.y < board.h), 'a cell off the board was listed');
  assert.deepStrictEqual(cells, [{ x: 3, y: 1 }, { x: 4, y: 1 }]);
  // Accept arm: a piece that fits is listed whole.
  assert.deepStrictEqual(viewerView.RULES.pieces.cellsOf({ id: 'q', x: 0, y: 0, size: 2 }, board), [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]);
  const side = TIMED_SIDE;
  const half = side / 2;
  const scene = { board: { w: side, h: side, tiles: new Array(side * side).fill('.') }, things: { pieces: Array.from({ length: HUGE_PIECE_COUNT }, (_unused, index) => ({ id: 'huge-' + index, x: half, y: half, size: HUGE_SIZE, owner: 'ref' })) } };
  const sees = new Array(side * side).fill(0);
  sees[0] = 1;
  const started = Date.now();
  const view = viewerView.of(scene, { id: 'ann', owns: ['ann'], sees });
  const milliseconds = Date.now() - started;
  console.log('      ' + HUGE_PIECE_COUNT + ' hidden pieces of size ' + HUGE_SIZE + ': ' + milliseconds + ' ms');
  assert.deepStrictEqual(view.things.pieces, []);
  assert.ok(milliseconds < HUGE_MOST_MS, 'took ' + milliseconds + ' ms');
});

test('one check for every viewer: a malformed thing is refused in the same words for everyone, before the viewer is read', () => {
  const scene = handScene();
  const viewers = [ANN, { id: 'bo', owns: ['bo'], sees: NOTHING_SEEN() }, { id: 'ref', seesAll: true }];
  const refusals = (changed) => viewers.map((viewer) => errorOf(() => viewerView.of(changed, viewer)));
  const badMark = withThings(scene, 'marks', [...scene.things.marks, { id: 'm-bad', owner: 'bo', layer: 'private', kind: 'line', points: [null] }]);
  const words = refusals(badMark);
  assert.match(words[0], /things\.marks\["m-bad"\] has points that are not a list of \{ x, y \}/);
  assert.ok(words.every((text) => text === words[0]), 'the refusal differs by viewer: ' + words.join(' | '));
  const cases = [
    withThings(scene, 'doors', [{ id: 'd-odd', x: 0, y: 0, side: 'up', state: 'shut' }]),
    withThings(scene, 'doors', [{ id: 'd-odd', x: 0, y: 0, state: 'shut', side: 'constructor' }]),
    withThings(scene, 'pieces', [{ id: 'p-off', x: 9, y: 0, owner: 'bo' }]),
    withThings(scene, 'pieces', [{ id: 'p-half', x: 0, y: 0, size: 1.5, owner: 'bo' }]),
    withThings(scene, 'lights', [{ id: 'l-odd', x: 0, y: 0, bright: -1, dim: 1 }]),
    withThings(scene, 'notes', [{ id: 'n-odd', owner: 7 }]),
  ];
  cases.forEach((changed) => {
    const found = refusals(changed);
    assert.ok(found[0] !== null && found.every((text) => text === found[0]), 'not refused alike: ' + found.join(' | '));
  });
  // A viewer that is itself malformed is named only after the scene is found good: a bad scene is refused first.
  assert.strictEqual(errorOf(() => viewerView.of(badMark, { sees: 'nonsense' })), words[0]);
  // Accept arm: the same scene, well formed, makes a view for each.
  viewers.forEach((viewer) => assert.strictEqual(errorOf(() => viewerView.of(scene, viewer)), null));
});

test('built-in names: kinds and rows called constructor, toString or __proto__ are kinds like any other', () => {
  const scene = handScene();
  const things = JSON.parse(JSON.stringify(scene.things));
  const extra = JSON.parse('{"__proto__": [{"id": "p1", "truth": 1}], "constructor": [{"id": "c1"}], "toString": [{"id": "t1"}]}');
  Object.keys(extra).forEach((kind) => Object.defineProperty(things, kind, { value: extra[kind], enumerable: true, writable: true, configurable: true }));
  const odd = { ...scene, things };
  assert.throws(() => viewerView.of(odd, ANN, { kindWithoutRule: 'throw' }), /the scene holds the kind\(s\) __proto__, constructor, secrets, toString with no rule/);
  assert.ok(sameBytes(viewerView.bytes(viewerView.of(odd, ANN)), viewerView.bytes(viewerView.of(scene, ANN))), 'kinds with no rule reached the bytes');
  assert.deepStrictEqual(viewerView.hiddenFrom(odd, ANN).things.constructor, ['c1']);
  // Rows read from JSON, one named "__proto__": a row like any other.
  const jsonRows = JSON.parse('{"__proto__": {"shown": "always", "fields": ["id"]}, "toString": {"shown": "always", "fields": ["id"]}}');
  Object.keys(jsonRows).forEach((kind) => {
    const row = { ...Object.getOwnPropertyDescriptor(jsonRows, kind).value, cellsOf: () => [] };
    Object.defineProperty(jsonRows, kind, { value: row, enumerable: true, writable: true, configurable: true });
  });
  const view = viewerView.of(odd, ANN, { rules: jsonRows });
  assert.deepStrictEqual(Object.getOwnPropertyDescriptor(view.things, '__proto__').value, [{ id: 'p1' }]);
  assert.deepStrictEqual(view.things.toString, [{ id: 't1' }]);
  assert.ok(!Object.keys(view.things).includes('constructor'), 'the kind "constructor" with no row was sent');
});

test('the viewer is read once: a getter that turns seesAll true after the check gets no referee view', () => {
  const reads = { seesAll: 0, owns: 0, sees: 0, id: 0 };
  const shifty = {};
  Object.defineProperty(shifty, 'id', { enumerable: true, get: () => (reads.id++ === 0 ? 'ann' : 'ref') });
  Object.defineProperty(shifty, 'seesAll', { enumerable: true, get: () => reads.seesAll++ > 0 });
  Object.defineProperty(shifty, 'owns', { enumerable: true, get: () => (reads.owns++ === 0 ? ['ann'] : ['ann', 'ref', 'bo', 'blue']) });
  Object.defineProperty(shifty, 'sees', { enumerable: true, get: () => (reads.sees++ === 0 ? ANN.sees : NOTHING_SEEN().fill(1)) });
  const seenBy = [];
  const rules = { secrets: { cellsOf: () => [], shown: (_thing, viewer) => seenBy.push(viewer) > 0, fields: ['id'] } };
  const view = viewerView.of(handScene(), shifty, { rules });
  assert.ok(sameBytes(viewerView.bytes(view), viewerView.bytes(viewerView.of(handScene(), ANN, { rules }))), 'what was sent differs from the plain viewer\'s: ' + viewerView.differences(view, viewerView.of(handScene(), ANN, { rules })).join(', '));
  Object.entries(reads).forEach(([name, count]) => assert.strictEqual(count, 1, name + ' was read ' + count + ' times'));
  // A rule's function is handed a frozen copy, never the object passed in.
  assert.ok(seenBy.length > 0 && seenBy.every((viewer) => viewer !== shifty && Object.isFrozen(viewer) && Object.isFrozen(viewer.owns)), 'a rule function was handed the viewer itself');
});

test('board.light is always sent: null when the scene has no light map', () => {
  const scene = handScene();
  const dark = { ...scene, board: { w: scene.board.w, h: scene.board.h, tiles: scene.board.tiles } };
  const view = viewerView.of(dark, ANN);
  assert.ok('light' in view.board, 'board.light is missing');
  assert.strictEqual(view.board.light, null);
  // Accept arm: with a map, the seen cells' levels.
  assert.deepStrictEqual(viewerView.of(scene, ANN).board.light.slice(0, 3), [1, 0.5, 1]);
});

// ---- doors and lights: the kit's rows fit Kit.doors and Kit.light ---------------------------------------------------

test('doors: a locked door looks shut to everyone but its owner and a referee; its key is never sent', () => {
  const scene = handScene();
  const withLeftDoor = (state, more = {}) => withThings(scene, 'doors', scene.things.doors.map((door) => (door.id === 'd-left' ? { ...door, state, key: 'brass', ...more } : door)));
  const bytesOf = (changed, viewer = ANN, options = {}) => viewerView.bytes(viewerView.of(changed, viewer, options));
  assert.ok(sameBytes(bytesOf(withLeftDoor('shut')), bytesOf(withLeftDoor('locked'))), 'a viewer told a locked door from a shut one');
  assert.deepStrictEqual(viewerView.of(withLeftDoor('locked'), ANN).things.doors, [{ id: 'd-left', x: 2, y: 0, side: 'east', state: 'shut' }]);
  // A state that is not one of the kit's is refused by the kit's row, not sent as shut (doorsRule for a game's own).
  assert.throws(() => viewerView.of(withLeftDoor('trapped'), ANN), /things\.doors\["d-left"\] has state "trapped", which is not a door state in force/);
  // Accept arms: open and shut differ; a referee is sent the real state and the key; an owner the real state.
  assert.ok(!sameBytes(bytesOf(withLeftDoor('shut')), bytesOf(withLeftDoor('open'))), 'opening a seen door did not reach the bytes');
  assert.deepStrictEqual(viewerView.of(withLeftDoor('locked'), { id: 'ref', seesAll: true }).things.doors.find((door) => door.id === 'd-left').state, 'locked');
  const ownedDoors = { doors: { ...viewerView.RULES.doors, ownerOf: (door) => (typeof door.keeper === 'string' ? door.keeper : null) } };
  const kept = withLeftDoor('locked', { keeper: 'ann' });
  assert.strictEqual(viewerView.of(kept, ANN, { rules: ownedDoors }).things.doors[0].state, 'locked');
  assert.strictEqual(viewerView.of(kept, { id: 'bo', owns: ['bo'], sees: ANN.sees }, { rules: ownedDoors }).things.doors[0].state, 'shut');
  assert.ok(!new TextDecoder().decode(bytesOf(kept, ANN, { rules: ownedDoors })).includes('brass'), 'the key was sent');
});

test('lights: the row sends what Kit.light reads (bright, dim, gives, colour, isOn), and a hidden light\'s gives changes no byte', () => {
  const scene = handScene();
  const gives = { bright: 'dim', dim: 'dark' };
  const lamp = { id: 'lamp', x: 1, y: 0, bright: 2, dim: 3, gives, colour: '#fa4', isOn: true, fuel: 5 };
  const view = viewerView.of(withThings(scene, 'lights', [lamp]), ANN);
  assert.deepStrictEqual(view.things.lights, [{ id: 'lamp', x: 1, y: 0, bright: 2, dim: 3, gives, colour: '#fa4', isOn: true }]);
  assert.strictEqual(Kit.light.problemOf(view.things.lights[0]), null);
  // Accept arm: a shown light's gives reaches the bytes.
  const bytesWith = (lights) => viewerView.bytes(viewerView.of(withThings(scene, 'lights', lights), ANN));
  assert.ok(!sameBytes(bytesWith([lamp]), bytesWith([{ ...lamp, gives: { bright: 'bright' } }])), 'a shown light\'s gives did not reach the bytes');
  // The torch stands on an unseen cell: what its ranges give changes no byte.
  const torch = scene.things.lights[0];
  assert.ok(sameBytes(bytesWith([torch]), bytesWith([{ ...torch, gives }])), 'a hidden light\'s gives reached the bytes');
  assert.ok(sameBytes(bytesWith([torch]), bytesWith([{ ...torch, gives: { dim: 'bright' } }])), 'a hidden light\'s gives reached the bytes');
  // Which ranges a light has is Kit.light's to say: a range the view does not name is sent as it is, so a range
  // added to Kit.light needs no change here.
  assert.deepStrictEqual(viewerView.of(withThings(scene, 'lights', [{ ...lamp, gives: { faint: 'dim' } }]), ANN).things.lights[0].gives, { faint: 'dim' });
  // A gives that is not plain texts is refused for every viewer alike.
  const odd = withThings(scene, 'lights', [{ ...torch, gives: { bright: 3 } }]);
  const words = [ANN, { id: 'ref', seesAll: true }].map((viewer) => errorOf(() => viewerView.of(odd, viewer)));
  assert.match(words[0], /things\.lights\["torch"\] has gives \{"bright":3\}; fix: give \{ range: a level id/);
  assert.strictEqual(words[1], words[0]);
});

/**
 * A corridor eight cells long, seen from the left up to SEEN_UP_TO, with a lamp the viewer sees and a torch it does
 * not. Light reaches along it unblocked.
 */
const LIGHT_CORRIDOR = { length: 8, seenUpTo: 2, lampAt: 0, torchAt: 4, torchMovedTo: 5 };
const lightCorridor = (torchAt, lampAt = LIGHT_CORRIDOR.lampAt) => ({
  board: { w: LIGHT_CORRIDOR.length, h: 1, tiles: new Array(LIGHT_CORRIDOR.length).fill('.') },
  things: { lights: [{ id: 'lamp', x: lampAt, y: 0, bright: 1, dim: 0 }, { id: 'torch', x: torchAt, y: 0, bright: 2, dim: 1 }] },
});
const CORRIDOR_VIEWER = { id: 'ann', owns: ['ann'], sees: Array.from({ length: LIGHT_CORRIDOR.length }, (_unused, x) => (x <= LIGHT_CORRIDOR.seenUpTo ? 1 : 0)) };
const corridorGrid = () => Kit.grid(LIGHT_CORRIDOR.length, 1, { fill: () => null });
const NOTHING_BLOCKS = { blocksSight: () => false };
/** The view made with a light map from every light. */
const viewLitByAll = (scene) => viewerView.of({ ...scene, board: { ...scene.board, light: Array.from(Kit.light.levels(corridorGrid(), scene.things.lights, NOTHING_BLOCKS)) } }, CORRIDOR_VIEWER);
/** The header's recipe: the view made with a light map from the lights this viewer is shown. */
const viewLitByShown = (scene) => {
  const shown = viewerView.of({ ...scene, board: { ...scene.board, light: null } }, CORRIDOR_VIEWER).things.lights;
  const light = Array.from(Kit.light.levels(corridorGrid(), shown, NOTHING_BLOCKS));
  return viewerView.of({ ...scene, board: { ...scene.board, light } }, CORRIDOR_VIEWER);
};

test("light: a hidden light's glow on seen cells is told by a map of every light, and not by a map of the shown lights", () => {
  const before = lightCorridor(LIGHT_CORRIDOR.torchAt);
  const after = lightCorridor(LIGHT_CORRIDOR.torchMovedTo);
  // What the header says is told: with every light in the map, moving the hidden torch changes a seen cell's level.
  assert.ok(!sameBytes(viewerView.bytes(viewLitByAll(before)), viewerView.bytes(viewLitByAll(after))), 'the hidden torch cast no glow on a seen cell, so this test proves nothing');
  // The recipe: with the map built from the lights shown, the bytes are equal.
  const recipeBefore = viewLitByShown(before);
  assert.ok(sameBytes(viewerView.bytes(recipeBefore), viewerView.bytes(viewLitByShown(after))), 'the hidden torch reached the bytes: ' + viewerView.differences(recipeBefore, viewLitByShown(after)).join(', '));
  // Accept arm: moving the lamp the viewer is shown changes them.
  assert.ok(!sameBytes(viewerView.bytes(recipeBefore), viewerView.bytes(viewLitByShown(lightCorridor(LIGHT_CORRIDOR.torchAt, LIGHT_CORRIDOR.seenUpTo)))), 'moving the shown lamp did not reach the bytes');
});

// ---- the referee's promise, and memories that were not made by remembered -----------------------------------------

test('a referee is promised every thing of every kind with a rule, whole, every tile and every light level; a hidden change reaches it', () => {
  const referee = { id: 'ref', seesAll: true };
  contexts.filter((context) => !context.options.memory).forEach((context) => {
    const view = viewerView.of(context.scene, referee, { rules: CALLER_RULES });
    Object.keys(RULES).forEach((kind) => {
      // Sorted by name: an id, or what the row's idOf names a thing with none (a wall).
      const nameOf = (thing) => (RULES[kind].idOf ? RULES[kind].idOf(thing) : thing.id);
      const whole = (context.scene.things[kind] || []).map((thing) => JSON.parse(JSON.stringify(thing))).sort((first, second) => (nameOf(first) < nameOf(second) ? -1 : 1));
      assert.deepStrictEqual(view.things[kind], whole, where(context) + ': ' + kind + ' was not sent whole to the referee');
    });
    assert.deepStrictEqual(view.board.tiles, context.scene.board.tiles, where(context));
    assert.deepStrictEqual(view.board.light, context.scene.board.light ? context.scene.board.light.map((level) => (level === 0 ? 0 : level)) : null, where(context));
    assert.ok(!(UNRULED_KIND in view.things), where(context) + ': a kind with no rule reached the referee');
    // Accept arm: a change hidden from the player is not hidden from the referee.
    const hidden = hiddenThings(context).find(({ kind }) => MAKERS[kind].place);
    if (!hidden) return;
    const changed = withThings(context.scene, hidden.kind, replaced(context.scene.things[hidden.kind], hidden.thing, { ...hidden.thing, extra: 'seen by the referee' }));
    assert.ok(!sameBytes(viewerView.bytes(view), viewerView.bytes(viewerView.of(changed, referee, { rules: CALLER_RULES }))), where(context) + ': a hidden change did not reach the referee');
  });
});

test('memory: a forged or odd memory is refused, naming the fault; a real one is taken', () => {
  const real = viewerView.remembered(null, viewerView.of(handScene(), ANN));
  const take = (memory) => viewerView.of(handScene(), ANN, { memory });
  assert.doesNotThrow(() => take(real));
  assert.doesNotThrow(() => take(rebuiltReversed(real)));
  const forged = [
    [{ ...real, planted: true }, /the memory holds "planted", which a memory does not have/],
    [{ ...real, tiles: real.tiles.slice(1) }, /the memory has 9 tiles for 10 cells/],
    [{ ...real, tiles: real.tiles.map((tile, index) => (index === 4 ? true : tile)) }, /the memory's tile 4 is boolean/],
    [{ ...real, things: [] }, /the memory has no things by kind/],
    [{ ...real, things: { ...real.things, pieces: [{ x: 0, y: 0 }] } }, /memory\.things\.pieces\[0\] has no id/],
    [{ ...real, things: { ...real.things, pieces: [...real.things.pieces, real.things.pieces[0]] } }, /memory\.things\.pieces holds the id "ogre" twice/],
    [{ ...real, things: { ...real.things, pieces: [{ id: 'ghost', x: 99, y: 0, owner: 'ref' }] } }, /memory\.things\.pieces\["ghost"\] stands at \(99, 0\), off a board 5 by 2/],
    [{ ...real, things: { ...real.things, doors: [{ id: 'ghost-door', x: 0, y: 0, state: 'shut', side: 'up' }] } }, /memory\.things\.doors\["ghost-door"\] has side "up"/],
    [{ ...real, things: { ...real.things, clues: [{ id: 'far', x: 50, y: 50 }] } }, /memory\.things\.clues\["far"\] stands off the board/],
    [{ ...real, tiles: real.tiles.map(() => Number.NaN) }, /memory\.tiles\[0\] is NaN/],
  ];
  forged.forEach(([memory, pattern]) => assert.throws(() => viewerView.of(handScene(), ANN, { memory, rules: CALLER_RULES }), pattern));
  // Over the generated scenes: every real memory is taken, and the same memory with a ghost off the board is refused.
  contexts.filter((context) => context.options.memory).forEach((context) => {
    const memory = context.options.memory;
    const ghost = { ...memory, things: { ...memory.things, pieces: [...(memory.things.pieces || []), { id: 'ghost', x: context.scene.board.w, y: 0 }] } };
    assert.throws(() => viewerView.of(context.scene, context.viewer, { ...context.options, memory: ghost }), /memory\.things\.pieces\["ghost"\] stands at/, where(context));
  });
});

// ---- the map's rows: walls, regions, no art; door states; a game with no map; squares ------------------------------

/** A viewer called ann, who sees the cells marked 1. */
const annSeeing = (sees) => ({ id: 'ann', owns: ['ann'], sees });
const bytesOfView = (scene, viewer, options = {}) => viewerView.bytes(viewerView.of(scene, viewer, options));

test('walls: a wall with no id is named by its boundary, shown when a cell either side is seen, remembered, and sent with x, y, side and kind only', () => {
  const board = { w: 3, h: 1, tiles: ['.', '.', '.'] };
  // A wall may carry an id field of the game's own; it is not one of the row's fields, so it is not sent.
  const between = { x: 0, y: 0, side: 'east', kind: 'stone', crack: 3, id: 'secret-passage' };
  const rim = { x: 2, y: 0, side: 'east', kind: 'wood' };
  const scene = { board, things: { walls: [rim, between] } };
  // One boundary named from either side is one wall; the next boundary is another.
  assert.strictEqual(RULES.walls.idOf(between), RULES.walls.idOf({ x: 1, y: 0, side: 'west', kind: 'stone' }));
  assert.notStrictEqual(RULES.walls.idOf(between), RULES.walls.idOf({ x: 1, y: 0, side: 'east', kind: 'stone' }));
  assert.throws(() => viewerView.of({ board, things: { walls: [between, { x: 1, y: 0, side: 'west', kind: 'stone' }] } }, annSeeing([1, 0, 0])), /things\.walls holds "wall 1,0 west" twice/);
  // Seen from the cell across the boundary; sent with its four fields and no id.
  assert.deepStrictEqual(viewerView.of(scene, annSeeing([0, 1, 0])).things.walls, [{ x: 0, y: 0, side: 'east', kind: 'stone' }]);
  // A wall on the board's rim stands on its one cell.
  assert.deepStrictEqual(RULES.walls.cellsOf(rim, board), [{ x: 2, y: 0 }]);
  // Hidden: with neither cell seen, what the rim wall is changes no byte; its unsent crack changes none when seen.
  const rimKind = (kind) => ({ board, things: { walls: [{ ...rim, kind }, between] } });
  assert.ok(sameBytes(bytesOfView(rimKind('wood'), annSeeing([1, 0, 0])), bytesOfView(rimKind('iron'), annSeeing([1, 0, 0]))), 'an unseen wall reached the bytes');
  const cracked = { board, things: { walls: [rim, { ...between, crack: 9 }] } };
  assert.ok(sameBytes(bytesOfView(scene, annSeeing([1, 0, 0])), bytesOfView(cracked, annSeeing([1, 0, 0]))), 'a wall\'s unsent field reached the bytes');
  // Accept arm: the same change, seen, changes the bytes.
  assert.ok(!sameBytes(bytesOfView(rimKind('wood'), annSeeing([0, 0, 1])), bytesOfView(rimKind('iron'), annSeeing([0, 0, 1]))), 'a seen wall did not reach the bytes');
  // Remembered where it was last seen, by its name, and not sent twice when seen again.
  const memory = viewerView.remembered(null, viewerView.of(scene, annSeeing([1, 0, 0])));
  const later = viewerView.of(scene, annSeeing([0, 0, 1]), { memory });
  assert.deepStrictEqual(later.things.walls, [{ x: 2, y: 0, side: 'east', kind: 'wood' }]);
  assert.deepStrictEqual(later.lastSeen.walls, [{ x: 0, y: 0, side: 'east', kind: 'stone' }]);
  const again = viewerView.of(scene, annSeeing([1, 0, 0]), { memory: viewerView.remembered(memory, later) });
  assert.deepStrictEqual(again.lastSeen.walls, [{ x: 2, y: 0, side: 'east', kind: 'wood' }]);
  // A memory holding one wall twice, or a wall off the board, is refused.
  const twice = { ...memory, things: { ...memory.things, walls: [...memory.things.walls, ...memory.things.walls] } };
  assert.throws(() => viewerView.of(scene, annSeeing([0, 0, 1]), { memory: twice }), /memory\.things\.walls holds "wall 1,0 west" twice/);
  const ghost = { ...memory, things: { ...memory.things, walls: [{ x: 7, y: 0, side: 'east', kind: 'stone' }] } };
  assert.throws(() => viewerView.of(scene, annSeeing([0, 0, 1]), { memory: ghost }), /memory\.things\.walls\["wall 8,0 west"\] stands at \(7, 0\), off a board 3 by 1/);
  // A bad side is refused for every viewer in the same words.
  const badSide = { board, things: { walls: [{ ...rim, side: 'up' }] } };
  const words = [annSeeing([1, 0, 0]), annSeeing([0, 0, 1]), { id: 'ref', seesAll: true }].map((viewer) => errorOf(() => viewerView.of(badSide, viewer)));
  assert.match(words[0], /things\.walls\["wall 2,0 up"\] has side "up"; fix: a wall stands on a side of its cell/);
  assert.ok(words.every((text) => text === words[0]), words.join(' | '));
});

test('regions: in things only on cells seen now; the cells sent before and not seen now are in lastSeen as last sent; remembered joins the two', () => {
  const board = { w: 4, h: 1, tiles: ['.', '.', '.', '.'] };
  const hall = { id: 'hall', label: 'Hall', look: 'stone', cells: [{ x: 3, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }], lore: 'built by giants' };
  const sceneWith = (regions) => ({ board, things: { regions } });
  const scene = sceneWith([hall]);
  const sent = (atScene, sees, memory = null) => viewerView.of(atScene, annSeeing(sees), { memory });
  // Only the cells seen now are sent, once each, by row then column; lore never.
  assert.deepStrictEqual(sent(scene, [1, 1, 0, 0]).things.regions, [{ id: 'hall', label: 'Hall', look: 'stone', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }]);
  // The shape of the room past what is seen changes no byte, and a room with no cell seen now is not sent.
  assert.ok(sameBytes(bytesOfView(scene, annSeeing([1, 0, 0, 0])), bytesOfView(sceneWith([{ ...hall, cells: [{ x: 0, y: 0 }, { x: 2, y: 0 }] }]), annSeeing([1, 0, 0, 0]))), 'the unseen shape of a room reached the bytes');
  assert.deepStrictEqual(sent(scene, [0, 0, 1, 0]).things.regions, []);
  // Sent before: seen at (1, 0) earlier, now only (2, 0) is seen. It is not in things; lastSeen holds the cell last sent.
  const memory = viewerView.remembered(null, sent(scene, [0, 1, 0, 0]));
  const later = sent(scene, [0, 0, 1, 0], memory);
  assert.deepStrictEqual(later.things.regions, []);
  assert.deepStrictEqual(later.lastSeen.regions, [{ id: 'hall', label: 'Hall', look: 'stone', cells: [{ x: 1, y: 0 }] }]);
  // The present changes nothing the viewer is told about a cell it does not see now: the room relabelled, reshaped
  // on unseen cells, removed, or another room laid on the remembered cell.
  const presents = [
    sceneWith([{ ...hall, label: 'Great hall', look: 'gold' }]),
    sceneWith([{ ...hall, cells: [{ x: 1, y: 0 }] }]),
    sceneWith([]),
    sceneWith([hall, { id: 'den', label: 'Den', cells: [{ x: 1, y: 0 }] }]),
  ];
  presents.forEach((present, index) => assert.ok(sameBytes(viewerView.bytes(later), bytesOfView(present, annSeeing([0, 0, 1, 0]), { memory })), 'present ' + index + ' reached the bytes of a remembered cell'));
  // Accept arm: a cell seen now, added to the room, changes the bytes; and the room seen again is sent as it is now.
  const grown = sceneWith([{ ...hall, cells: [...hall.cells, { x: 2, y: 0 }] }]);
  assert.ok(!sameBytes(viewerView.bytes(later), bytesOfView(grown, annSeeing([0, 0, 1, 0]), { memory })), 'a seen cell added to a room did not reach the bytes');
  const relabelled = sceneWith([{ ...hall, label: 'Great hall' }]);
  const again = sent(relabelled, [0, 1, 0, 0], memory);
  assert.deepStrictEqual([again.things.regions, again.lastSeen.regions], [[{ id: 'hall', label: 'Great hall', look: 'stone', cells: [{ x: 1, y: 0 }] }], []]);
  // remembered joins the part sent now and the part last seen: the cells of both, the label as sent now.
  const joined = viewerView.remembered(memory, sent(relabelled, [1, 0, 0, 0], memory));
  assert.deepStrictEqual(joined.things.regions, [{ id: 'hall', label: 'Great hall', look: 'stone', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }]);
  assert.deepStrictEqual(sent(scene, [0, 0, 0, 1], joined).lastSeen.regions, [{ id: 'hall', label: 'Great hall', look: 'stone', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }]);
  // A referee is sent the room whole; cells off the board are refused for every viewer alike.
  assert.deepStrictEqual(viewerView.of(scene, { id: 'ref', seesAll: true }).things.regions, [hall]);
  const off = sceneWith([{ ...hall, cells: [{ x: 9, y: 0 }] }]);
  const words = [annSeeing([1, 0, 0, 0]), { id: 'ref', seesAll: true }].map((viewer) => errorOf(() => viewerView.of(off, viewer)));
  assert.match(words[0], /things\.regions\["hall"\] has cells that are not a list of \{ x, y \} on the board/);
  assert.strictEqual(words[1], words[0]);
});

test('art: the kit has no row for it, so a picture is not sent; a game that wants art lays its own row', () => {
  const board = { w: 2, h: 1, tiles: ['.', '.'] };
  const picture = { id: 'mural', src: 'mural.png', x: 0, y: 0, w: 2, h: 1 };
  const scene = { board, things: { art: [picture] } };
  assert.ok(!('art' in RULES), 'the kit has an art row');
  assert.ok(!('art' in viewerView.of(scene, annSeeing([1, 0])).things), 'art was sent without a row');
  assert.throws(() => viewerView.of(scene, annSeeing([1, 0]), { kindWithoutRule: 'throw' }), /the kind\(s\) art with no rule/);
  // Accept arm: a game's own row, sending a picture only when every cell it covers is seen.
  const rectangle = (art) => Array.from({ length: art.w * art.h }, (_unused, index) => ({ x: art.x + (index % art.w), y: art.y + Math.floor(index / art.w) }));
  const artRow = { cellsOf: rectangle, shown: (art, _viewer, isCellSeen) => rectangle(art).every((cell) => isCellSeen(cell.x, cell.y)), fields: ['id', 'src', 'x', 'y', 'w', 'h'] };
  assert.deepStrictEqual(viewerView.of(scene, annSeeing([1, 0]), { rules: { art: artRow } }).things.art, []);
  assert.deepStrictEqual(viewerView.of(scene, annSeeing([1, 1]), { rules: { art: artRow } }).things.art, [picture]);
});

test('doorsRule: a door is sent as the states in force say it looks, so a state that blocks nothing is sent as itself; a state not in force is refused alike', () => {
  const board = { w: 2, h: 1, tiles: ['.', '.'] };
  const doorIn = (state) => ({ board, things: { doors: [{ id: 'd', x: 0, y: 0, side: 'east', state }] } });
  const doors = Kit.doors.configured({ states: { ajar: { label: 'Ajar', blocksMove: false, blocksSight: false }, barred: { label: 'Barred', blocksMove: true, blocksSight: true, looksLike: 'shut' } } });
  const rules = { doors: viewerView.doorsRule(doors) };
  const stateSent = (state, options = { rules }) => viewerView.of(doorIn(state), annSeeing([1, 0]), options).things.doors[0].state;
  // A state of the game's own that blocks nothing is sent as itself, not as shut.
  assert.strictEqual(stateSent('ajar'), 'ajar');
  // One that looks shut is sent as shut, like the kit's locked door; the referee is sent the real state.
  assert.strictEqual(stateSent('barred'), 'shut');
  assert.strictEqual(stateSent('locked'), 'shut');
  assert.strictEqual(viewerView.of(doorIn('barred'), { id: 'ref', seesAll: true }, { rules }).things.doors[0].state, 'barred');
  // The kit's row is the row over Kit.doors.
  assert.strictEqual(stateSent('locked', {}), 'shut');
  assert.strictEqual(stateSent('open', {}), 'open');
  // Under the kit's row a state it does not have is refused, in the same words for every viewer.
  const words = [annSeeing([1, 0]), annSeeing([0, 0]), { id: 'ref', seesAll: true }].map((viewer) => errorOf(() => viewerView.of(doorIn('ajar'), viewer)));
  assert.match(words[0], /things\.doors\["d"\] has state "ajar", which is not a door state in force; fix: use one of open, shut, locked/);
  assert.ok(words.every((text) => text === words[0]), words.join(' | '));
  assert.throws(() => viewerView.doorsRule({}), /needs a set of doors with STATES/);
});

test('no board: a game with no map makes a view whose board is null, drops the kit\'s map rows, and keeps its promise', () => {
  // The one documented way: lay NO_MAP_RULES under the game's own rows.
  assert.deepStrictEqual(viewerView.NO_MAP_RULES, { pieces: null, doors: null, walls: null, regions: null, lights: null, marks: null });
  const rules = { ...viewerView.NO_MAP_RULES, cards: CALLER_RULES.cards };
  const notes = [{ id: 'n-ann', owner: 'ann', text: 'mine' }, { id: 'n-bo', owner: 'bo', text: 'his' }];
  const cards = [{ id: 'c1', at: 'hand', faceUp: false, holder: 'bo', face: 'ace', back: 'red' }, { id: 'c2', at: 'pile', faceUp: false, face: 'king', back: 'red' }];
  const scene = { things: { notes, cards } };
  const ann = { id: 'ann', owns: ['ann'] };
  const view = viewerView.of(scene, ann, { rules });
  assert.strictEqual(view.board, null);
  assert.deepStrictEqual(Object.keys(view.things).sort(), ['cards', 'notes']);
  assert.deepStrictEqual(view.things.notes, [{ id: 'n-ann', owner: 'ann', text: 'mine' }]);
  assert.deepStrictEqual(view.things.cards, [{ id: 'c1', at: 'hand', faceUp: false, holder: 'bo', back: 'red' }]);
  assert.deepStrictEqual(viewerView.of({ ...scene, board: null }, ann, { rules }), view);
  // Hidden: another's note and a face down card change no byte. Accept arm: her own note does.
  const withNotes = (list) => ({ ...scene, things: { ...scene.things, notes: list } });
  assert.ok(sameBytes(bytesOfView(scene, ann, { rules }), bytesOfView(withNotes([notes[0], { ...notes[1], text: 'changed' }]), ann, { rules })), 'another\'s note reached the bytes');
  assert.ok(sameBytes(bytesOfView(scene, ann, { rules }), bytesOfView({ ...scene, things: { ...scene.things, cards: [{ ...cards[0], face: 'two' }, cards[1]] } }, ann, { rules })), 'a face down card reached the bytes');
  assert.ok(!sameBytes(bytesOfView(scene, ann, { rules }), bytesOfView(withNotes([{ ...notes[0], text: 'changed' }, notes[1]]), ann, { rules })), 'her own note did not reach the bytes');
  // A memory, remembered and hiddenFrom work with no board.
  const memory = viewerView.remembered(null, view);
  assert.deepStrictEqual([memory.w, memory.h, memory.tiles], [0, 0, []]);
  assert.deepStrictEqual(viewerView.of(scene, ann, { rules, memory }), view);
  assert.deepStrictEqual(viewerView.hiddenFrom(scene, ann, { rules }), { things: { cards: ['c2'], notes: ['n-bo'] }, cells: [] });
  // With the kit's rows left in, a thing with a place stands on no board: refused for every viewer alike, naming the fix.
  const withPiece = { things: { ...scene.things, pieces: [{ id: 'p', x: 0, y: 0, owner: 'ann' }] } };
  const words = [ann, { id: 'ref', seesAll: true }].map((viewer) => errorOf(() => viewerView.of(withPiece, viewer, { rules: { cards: CALLER_RULES.cards } })));
  assert.match(words[0], /things\.pieces\["p"\] stands at \(0, 0\), and the scene has no board; fix: give the scene a board, or remove the kit's row for this kind/);
  assert.strictEqual(words[1], words[0]);
  // A board that is there but not a board is still refused.
  assert.throws(() => viewerView.of({ board: 'map', things: {} }, ann), /the scene's board is string; fix: give board: \{ w, h, tiles \}, or leave it out/);
});

test('pieces: a size is a square of cells; a game on hexagons replaces cellsOf and its row is used', () => {
  const board = { w: 3, h: 2, tiles: ['.', '.', '.', '.', '.', '.'] };
  const big = { id: 'big', x: 0, y: 0, size: 2, owner: 'ref' };
  assert.deepStrictEqual(RULES.pieces.cellsOf(big, board), [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]);
  const scene = { board, things: { pieces: [big] } };
  const seesBottomMiddle = annSeeing([0, 0, 0, 0, 1, 0]);
  // By the kit's square, the cell (1, 1) is under the piece, so it is shown.
  assert.deepStrictEqual(idsOf(viewerView.of(scene, seesBottomMiddle).things.pieces), ['big']);
  // A game whose piece of size 2 covers its cell and the one to its right (a stand-in for a hex footprint).
  const hexFootprint = (piece, size) => [{ x: piece.x, y: piece.y }, { x: piece.x + 1, y: piece.y }].filter((cell) => cell.x < size.w && cell.y < size.h);
  const rules = { pieces: { ...RULES.pieces, cellsOf: hexFootprint } };
  assert.deepStrictEqual(idsOf(viewerView.of(scene, seesBottomMiddle, { rules }).things.pieces), []);
  // Accept arm: a cell of its own footprint seen, it is shown.
  assert.deepStrictEqual(idsOf(viewerView.of(scene, annSeeing([0, 1, 0, 0, 0, 0]), { rules }).things.pieces), ['big']);
});

test('a thing whose cells are all off the board is refused for every viewer, as a memory would refuse it', () => {
  const board = { w: 2, h: 1, tiles: ['.', '.'] };
  const markAt = (x) => ({ id: 'm', owner: 'ann', kind: 'line', points: [{ x, y: 0.5 }] });
  const off = { board, things: { marks: [markAt(2.5)] } };
  const words = [annSeeing([1, 1]), { id: 'bo', owns: ['bo'] }, { id: 'ref', seesAll: true }].map((viewer) => errorOf(() => viewerView.of(off, viewer)));
  assert.match(words[0], /things\.marks\["m"\] stands on no cell of the board; fix:/);
  assert.ok(words.every((text) => text === words[0]), words.join(' | '));
  // Accept arm: the same mark on the last column is sent to its owner, and its memory is taken.
  const on = { board, things: { marks: [markAt(1.5)] } };
  const view = viewerView.of(on, annSeeing([0, 0]));
  assert.deepStrictEqual(idsOf(view.things.marks), ['m']);
  assert.doesNotThrow(() => viewerView.of(on, annSeeing([0, 0]), { memory: viewerView.remembered(null, view) }));
});

test("doorsRule: a door's owner is its owner field by default, or what ownerOf gives; the owner is sent the real state, anyone else its look", () => {
  const board = { w: 2, h: 1, tiles: ['.', '.'] };
  const door = { id: 'd', x: 0, y: 0, side: 'east', state: 'locked', owner: 'p1', key: 'brass' };
  const sceneOf = (doors) => ({ board, things: { doors } });
  const holder = { id: 'ann', owns: ['p1'], sees: [1, 0] };
  const other = { id: 'bo', owns: ['p2'], sees: [1, 0] };
  const stateFor = (scene, viewer, options = {}) => viewerView.of(scene, viewer, options).things.doors[0].state;
  // The kit's row: the owner field names the owner.
  assert.strictEqual(stateFor(sceneOf([door]), holder), 'locked');
  assert.strictEqual(stateFor(sceneOf([door]), other), 'shut');
  assert.strictEqual(stateFor(sceneOf([door]), { id: 'ref', seesAll: true }), 'locked');
  const { owner: _owner, ...unowned } = door;
  assert.strictEqual(stateFor(sceneOf([unowned]), holder), 'shut');
  // Hidden from anyone else: locking a shut door that is not theirs changes no byte. Accept arm: for its owner it does.
  const shut = { ...door, state: 'shut' };
  assert.ok(sameBytes(bytesOfView(sceneOf([door]), other), bytesOfView(sceneOf([shut]), other)), 'another\'s locked door was told from a shut one');
  assert.ok(!sameBytes(bytesOfView(sceneOf([door]), holder), bytesOfView(sceneOf([shut]), holder)), 'the owner was not told the door is locked');
  // A game's own ownerOf: a key's holder owns the door, and the owner field no longer counts.
  const byKey = { doors: viewerView.doorsRule(Kit.doors, { ownerOf: (row) => (typeof row.key === 'string' ? 'key:' + row.key : null) }) };
  assert.strictEqual(stateFor(sceneOf([door]), { id: 'cy', owns: ['key:brass'], sees: [1, 0] }, { rules: byKey }), 'locked');
  assert.strictEqual(stateFor(sceneOf([door]), holder, { rules: byKey }), 'shut');
  // The options are checked; the key is never sent to anyone but a referee.
  assert.throws(() => viewerView.doorsRule(Kit.doors, { owner: 'p1' }), /Kit\.viewerView\.doorsRule: unknown option "owner"; fix: the options are ownerOf/);
  assert.throws(() => viewerView.doorsRule(Kit.doors, { ownerOf: 'p1' }), /ownerOf is string; fix: give ownerOf\(door\)/);
  assert.ok(!new TextDecoder().decode(bytesOfView(sceneOf([door]), holder)).includes('brass'), 'the key was sent');
});

test('a hole in a scene list is refused, naming the list and the place, for every viewer alike', () => {
  const scene = handScene();
  const holed = scene.things.pieces.slice();
  // Setting the length past the end leaves a hole: map and forEach would skip it without a word.
  holed.length += 1;
  const words = [ANN, { id: 'bo', owns: ['bo'] }, { id: 'ref', seesAll: true }].map((viewer) => errorOf(() => viewerView.of(withThings(scene, 'pieces', holed), viewer)));
  assert.match(words[0], /Kit\.viewerView\.of: things\.pieces\[4\] is missing, a hole in the list; fix:/);
  assert.ok(words.every((text) => text === words[0]), words.join(' | '));
  // A kind with no rule is held to the same.
  const secrets = [{ id: 's1' }];
  secrets.length = 2;
  assert.throws(() => viewerView.of(withThings(scene, UNRULED_KIND, secrets), ANN), /things\.secrets\[1\] is missing, a hole in the list/);
  // A null in its place is refused too, as before.
  assert.throws(() => viewerView.of(withThings(scene, 'pieces', [null]), ANN), /things\.pieces\[0\] is null/);
  // Accept arm: the same list with no hole makes a view.
  assert.deepStrictEqual(idsOf(viewerView.of(withThings(scene, 'pieces', scene.things.pieces.slice()), ANN).things.pieces), idsOf(viewerView.of(scene, ANN).things.pieces));
});

test('marks: the kit row finds a point in its cell on squares; marksRule(Kit.tiling.hex()) finds it on hexagons', () => {
  const hexes = Kit.tiling.hex();
  const board = { w: 3, h: 3, tiles: Array.from({ length: 9 }, () => '.') };
  const target = { x: 1, y: 1 };
  const middle = hexes.centre(target);
  const mark = { id: 'm', kind: 'line', layer: 'shared', points: [middle] };
  const scene = { board, things: { marks: [mark] } };
  const seesTarget = annSeeing(Array.from({ length: 9 }, (_unused, index) => (index === target.y * board.w + target.x ? 1 : 0)));
  // On squares the middle of hexagon (1, 1) lies in another cell, so the kit's row does not send it to this viewer.
  const squareCell = Kit.tiling.square().cellAt(middle);
  assert.notDeepStrictEqual(squareCell, target, 'the test needs a point whose square cell differs');
  assert.deepStrictEqual(idsOf(viewerView.of(scene, seesTarget).things.marks), []);
  // Over hexagons, the mark is in the cell the viewer sees, and is sent.
  const rules = { marks: viewerView.marksRule(hexes) };
  assert.deepStrictEqual(idsOf(viewerView.of(scene, seesTarget, { rules }).things.marks), ['m']);
  // Accept arm on squares: a mark in the middle of square (1, 1) is sent by the kit's row.
  assert.deepStrictEqual(idsOf(viewerView.of({ board, things: { marks: [{ ...mark, points: [{ x: 1.5, y: 1.5 }] }] } }, seesTarget).things.marks), ['m']);
  assert.throws(() => viewerView.marksRule({}), /Kit\.viewerView\.marksRule: needs a tiling with cellAt/);
});

test('NO_MAP_RULES: without it a game with no map is sent an empty list of every map kind; with it, only its own kinds', () => {
  const scene = { things: { notes: [{ id: 'n', owner: 'ann', text: 'mine' }] } };
  const ann = { id: 'ann', owns: ['ann'] };
  assert.deepStrictEqual(Object.keys(viewerView.of(scene, ann).things).sort(), ['doors', 'lights', 'marks', 'notes', 'pieces', 'regions', 'walls']);
  assert.deepStrictEqual(Object.keys(viewerView.of(scene, ann, { rules: viewerView.NO_MAP_RULES }).things), ['notes']);
  assert.ok(Object.isFrozen(viewerView.NO_MAP_RULES), 'NO_MAP_RULES can be changed by a caller');
});

// ---- runner --------------------------------------------------------------------------------------------------------

/** Words given on the command line run only the tests whose names hold them (for a quick red check); none runs all. */
const only = process.argv.slice(2).join(' ');
const chosen = tests.filter((entry) => entry.name.includes(only));
let failed = 0;
const runStarted = Date.now();
chosen.forEach(({ name, body }) => {
  try {
    body();
    console.log('ok    ' + name);
  } catch (error) {
    failed++;
    console.log('FAIL  ' + name + '\n      ' + error.message);
  }
});
console.log('      ' + contexts.length + ' scene and viewer pairs, ' + (Date.now() - runStarted) + ' ms');
console.log('test-viewer-view: ' + (chosen.length - failed) + ' passed, ' + failed + ' failed' + (only ? ' (only tests naming "' + only + '")' : ''));
if (chosen.length === 0) {
  console.log('test-viewer-view: no test is named "' + only + '"');
  process.exit(1);
}
process.exit(failed ? 1 : 0);
