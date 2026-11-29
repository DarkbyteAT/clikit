#!/usr/bin/env node
/**
 * Tests for kit/viewer-view.js (Kit.viewerView): what one viewer is sent of a scene.
 *
 * Run: node tools/test-viewer-view.js
 *
 * The test this file exists for is the bytes test. From a seed it builds a few hundred scenes (boards from 1 by 1
 * up, random tiles and light, pieces of size 1 and 2 with owners, doors, marks, notes, lights, a kind of the
 * caller's own with a function rule, and a kind with no rule), and for each scene and each of two viewers, with
 * and without a memory, it makes every kind of change that touches only what that viewer may not see, one at a
 * time, and holds the viewer's bytes equal. Beside it, the accept arm makes changes the viewer may see and holds
 * the bytes different, so a function that sent nothing could not pass.
 *
 * Which things a viewer may see is worked out here by a witness of this file's own (oracleShown), read from the
 * same rule rows: the changes are made from the rows, so a kind is covered as soon as its row and its maker
 * (MAKERS) are added, and a row with no maker fails the run.
 *
 * The kit is loaded as a selection (viewer-view, rng and what they declare they need), so a missing @needs fails here.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');

const Kit = load(['viewer-view', 'rng']);
const { viewerView } = Kit;

/** How many scenes the bytes test builds. Each is tested for two viewers, with and without a memory. */
const SCENE_COUNT = 220;
/** The seed of the scenes: fixed, so a failure names a scene that can be built again. */
const SCENE_SEED = 20261129;
/** The most things of each kind a generated scene holds (from none). */
const MOST_OF_KIND = { pieces: 6, doors: 3, marks: 3, notes: 2, lights: 2, clues: 2, cards: 3 };
/** Light levels are written with this many decimal places. */
const LIGHT_DECIMALS = 3;
/** How many of the paths at which two views differ a failure names. */
const PATHS_SHOWN = 6;
/** The largest side of a generated board, in cells. Small boards make seen and unseen cells sit side by side. */
const MOST_SIDE = 9;
/** Tile ids the scenes are made of; null is a cell with nothing there. */
const TILE_IDS = ['.', '#', '~', 'c', null];
/** Owner names a generated thing may have: the two viewers, a side one of them speaks for, a referee, nobody. */
const OWNERS = ['ann', 'bo', 'blue', 'ref', null];
/** The two viewers of every scene. Bo also speaks for the side 'blue'. */
const VIEWERS = [{ id: 'ann' }, { id: 'bo', owns: ['blue'] }];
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
    shown: (clue, viewer, isCellSeen) => clue.holder === viewer.id || (isCellSeen(clue.x, clue.y) && isCellSeen(clue.x + 1, clue.y)),
    fields: ['id', 'x', 'y', 'face'],
    ownedFields: ['back'],
    ownerOf: (clue) => (typeof clue.holder === 'string' ? clue.holder : null),
    remembers: true,
  },
  /**
   * Cards, whose fields are a function: a card face up, or in the hand of the one looking, sends its face; face down
   * it sends only its back. A card in the draw pile is not shown at all. It stands for a hidden-information card game.
   */
  cards: {
    cellsOf: () => [],
    shown: (card) => card.at !== 'pile',
    fields: (card, viewer) => (card.faceUp === true || card.holder === viewer.id ? ['id', 'at', 'faceUp', 'holder', 'face'] : ['id', 'at', 'faceUp', 'holder', 'back']),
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
    make: (rng, id, cell) => withoutAbsent({ id, x: cell.x, y: cell.y, side: rng.pick(['north', 'south', 'east', 'west', undefined]), isOpen: rng.chance(0.5), label: 'Door', lockedWith: rng.chance(0.5) ? 'key ' + rng.int(0, 9) : null }),
    place: (door, cell) => ({ ...door, x: cell.x, y: cell.y }),
  },
  marks: {
    make: (rng, id, cell) => withoutAbsent({
      id, owner: ownerOrAbsent(rng), colour: '#f0c', kind: 'line', layer: rng.pick(['shared', 'private']),
      points: Array.from({ length: rng.int(1, 3) }, () => ({ x: cell.x + roundTo(rng.next(), 2), y: cell.y + roundTo(rng.next(), 2) })), width: 0.08, draftOf: rng.int(0, 9),
    }),
    place: (mark, cell) => ({ ...mark, points: mark.points.map(() => ({ x: cell.x + 0.5, y: cell.y + 0.5 })) }),
  },
  notes: {
    make: (rng, id) => withoutAbsent({ id, owner: ownerOrAbsent(rng), text: 'words ' + rng.int(0, 99), mood: rng.pick(['calm', 'cross']) }),
    place: null,
  },
  lights: {
    make: (rng, id, cell) => ({ id, x: cell.x, y: cell.y, radius: rng.int(1, 4), colour: '#fa4', flicker: rng.chance(0.5), fuel: rng.int(0, 9) }),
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
const ownersOf = (viewer) => new Set([viewer.id, ...(viewer.owns || [])]);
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
const oracleShown = (rule, thing, viewer, scene) => {
  if (viewer.seesAll === true) return true;
  const isCellSeen = seenTestOf(viewer, scene.board.w, scene.board.h);
  if (typeof rule.shown === 'function') return rule.shown(thing, viewer, isCellSeen) === true;
  const isInSight = rule.cellsOf(thing).some((cell) => isCellSeen(cell.x, cell.y));
  return WITNESS_SHOWN[rule.shown]({ isOwned: isOwnedBy(rule, thing, viewer), isInSight });
};
/** A rule's field names for one thing and one viewer: its list, or what its function gives. */
const namesFrom = (given, thing, viewer) => (typeof given === 'function' ? given(thing, viewer) : given);
/** The field names the witness says a shown thing is sent. */
const sentNames = (rule, thing, viewer) => new Set(['id', ...namesFrom(rule.fields, thing, viewer), ...(isOwnedBy(rule, thing, viewer) && rule.ownedFields ? namesFrom(rule.ownedFields, thing, viewer) : [])]);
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
  Object.keys(RULES).flatMap((kind) => (context.scene.things[kind] || []).filter((thing) => isWanted(oracleShown(RULES[kind], thing, context.viewer, context.scene))).map((thing) => ({ kind, thing })));
const hiddenThings = (context) => thingsBy(context, (isShown) => !isShown);
const shownThings = (context) => thingsBy(context, (isShown) => isShown);
const unseenCells = (context) => cellsWhere(context.scene.board, (x, y) => !seenTestOf(context.viewer, context.scene.board.w, context.scene.board.h)(x, y));
const seenCells = (context) => cellsWhere(context.scene.board, seenTestOf(context.viewer, context.scene.board.w, context.scene.board.h));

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
        if (oracleShown(RULES[kind], moved, context.viewer, context.scene)) continue;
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
        if (oracleShown(RULES[kind], added, context.viewer, context.scene)) continue;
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
        if (oracleShown(RULES[kind], changed, context.viewer, context.scene)) return;
        made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, changed)), kind, 'changing ' + name + ' of hidden ' + kind + ' "' + thing.id + '"');
      });
    });
  }, assertEqualBytes);
  assertMade(counts, Object.keys(RULES));
});

test('hidden: changing a door with no seen cell beside it leaves the bytes equal', () => {
  const counts = overEveryContext((context, made) => {
    const isCellSeen = seenTestOf(context.viewer, context.scene.board.w, context.scene.board.h);
    context.scene.things.doors.filter((door) => !RULES.doors.cellsOf(door).some((cell) => isCellSeen(cell.x, cell.y))).forEach((door) => {
      made(withThings(context.scene, 'doors', replaced(context.scene.things.doors, door, { ...door, isOpen: !door.isOpen })), 'doors', 'opening or shutting door "' + door.id + '"');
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
        if (!oracleShown(RULES[kind], changed, context.viewer, context.scene)) return;
        // A change that alters which fields are sent (a new holder, who is then sent the owner's fields) is one the viewer sees.
        if (!sameNames(sentNames(RULES[kind], changed, context.viewer), sent)) return;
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
      made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, moved)), kind, 'moving ' + kind + ' "' + thing.id + '"');
    });
  }, assertDifferentBytes);
  assertMade(counts, placedKinds());
});

test('seen: changing each field the viewer is sent changes the bytes', () => {
  const counts = overEveryContext((context, made) => {
    shownThings(context).forEach(({ kind, thing }) => {
      [...sentNames(RULES[kind], thing, context.viewer)].filter((name) => name !== 'id' && name in thing).forEach((name) => {
        made(withThings(context.scene, kind, replaced(context.scene.things[kind], thing, { ...thing, [name]: changedValue(thing[name]) })), kind, 'changing the sent ' + name + ' of ' + kind + ' "' + thing.id + '"');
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
        if (!oracleShown(RULES[kind], added, context.viewer, context.scene)) continue;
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
      { id: 'd-left', x: 2, y: 0, side: 'east', isOpen: false },
      { id: 'd-far', x: 4, y: 0, side: 'south', isOpen: true },
    ],
    marks: [
      { id: 'm-own', owner: 'ann', layer: 'private', kind: 'line', points: [{ x: 4.5, y: 1.5 }] },
      { id: 'm-other-private', owner: 'bo', layer: 'private', kind: 'line', points: [{ x: 0.5, y: 0.5 }] },
      { id: 'm-other-shared', owner: 'bo', layer: 'shared', kind: 'line', points: [{ x: 1.5, y: 0.5 }] },
    ],
    notes: [{ id: 'n-ann', owner: 'ann', text: 'mine' }, { id: 'n-bo', owner: 'bo', text: 'not hers' }],
    lights: [{ id: 'torch', x: 3, y: 0, radius: 3 }],
    secrets: [{ id: 'trap', x: 0, y: 0 }],
  },
});
const ANN = { id: 'ann', sees: [1, 1, 1, 0, 0, 0, 0, 0, 0, 0] };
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
  const view = viewerView.of(handScene(), { id: 'bo', owns: ['blue'], sees: NOTHING_SEEN() });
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
  assert.strictEqual(cardsSent(down, { id: 'bo', sees: [0] })[0].face, 'seven');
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
  assert.throws(() => viewerView.of(withThings(scene, 'doors', [{ id: 'a', x: 0, y: 0 }, { id: 'a', x: 1, y: 0 }]), ANN), /holds the id "a" twice/);
  assert.throws(() => viewerView.of(withThings(scene, UNRULED_KIND, [{ truth: 1 }]), ANN), /things\.secrets\[0\] has no id/);
});

test('fail closed: a viewer with no sees sees nothing, and is still sent what it owns', () => {
  const view = viewerView.of(handScene(), { id: 'ann' });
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
const seesUpTo = (last) => ({ id: 'ann', sees: Array.from({ length: CORRIDOR.length }, (_unused, x) => (x <= last ? 1 : 0)) });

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
  const later = viewerView.of(handScene(), { id: 'ann', sees: NOTHING_SEEN() }, { memory });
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

// ---- runner --------------------------------------------------------------------------------------------------------

let failed = 0;
const runStarted = Date.now();
tests.forEach(({ name, body }) => {
  try {
    body();
    console.log('ok    ' + name);
  } catch (error) {
    failed++;
    console.log('FAIL  ' + name + '\n      ' + error.message);
  }
});
console.log('      ' + contexts.length + ' scene and viewer pairs, ' + (Date.now() - runStarted) + ' ms');
console.log('test-viewer-view: ' + (tests.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
