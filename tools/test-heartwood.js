/**
 * Unit tests for the rules of Heartwood (games/heartwood-rules.js), loaded by tools/test-kit.js after
 * tools/test-pucks.js.
 *
 * Owns:  scoring, turns, what each trait does beside a plain beetle that does not do it, the draft, and that a match is
 *        plain data that plays the same after being saved.
 * Does not own: the physics (tools/test-pucks.js) or the balance of the traits (tools/sim.js heartwood).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILES = ['heartwood-data', 'heartwood-rules', 'heartwood-bots'];
const STRAIGHT = { beetle: 0, perch: 0, angle: 0, pull: 0.4 };

module.exports = ({ Kit, sandbox, test, assert }) => {
  FILES.forEach((name) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'games', `${name}.js`), 'utf8'), sandbox, { filename: `${name}.js` }));
  const { rules, bots, TRAITS, STUMPS, TUNING } = sandbox.window.HEARTWOOD;
  const same = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);
  const beetleAt = (seat, distance, fields = {}) => Kit.pucks.disc({ id: `${seat}@${distance}`, seat, beetle: 0, traits: [], worth: 1, x: distance, y: 0, radius: 0.5, ...fields });
  /** Plays one throw by seat 0 at a table where the given discs already lie. */
  const throwWith = (traits, aim = {}, discs = [], options = {}) => {
    const match = rules.create({ seed: 2 });
    match.teams[0][0].traits = traits;
    match.table.discs = discs;
    rules.launch(match, { ...STRAIGHT, ...aim });
    rules.settle(match, options);
    return { match, thrown: match.table.discs.find((disc) => disc.id === '0-0') };
  };

  test('heartwood: only the nearest side scores, one drop for each beetle inside the rival best', () => {
    const { seat, points, counted } = rules.standing([beetleAt(1, 1.5), beetleAt(0, 0.4), beetleAt(0, 1.2), beetleAt(0, 2)]);
    same([seat, points, [...counted]], [0, 2, ['0@0.4', '0@1.2']]);
    assert.strictEqual(rules.standing([beetleAt(1, 0.4, { worth: 2 }), beetleAt(0, 1)]).points, 2, 'a Firefly counts twice');
    assert.strictEqual(rules.standing([beetleAt(0, TUNING.heartRadius + 0.6)]).seat, null, 'off the heart is nothing');
    assert.strictEqual(rules.standing([beetleAt(0, TUNING.heartRadius + 0.4)]).seat, 0, 'touching it is enough');
  });

  test('heartwood: sides take turns, eight throws end the round, the side behind picks first', () => {
    const match = rules.create({ seed: 2 });
    const order = Array.from({ length: 8 }, (_unused, index) => {
      const { turn } = match;
      // Seat 0 lands on the heart; seat 1 barely leaves the rim.
      rules.launch(match, { beetle: match.left[turn][0], perch: (index % 4) * 0.2 - 0.3, angle: 0, pull: turn === 0 ? 0.42 : 0 });
      rules.settle(match);
      return turn;
    });
    same(order, [0, 1, 0, 1, 0, 1, 0, 1]);
    assert.strictEqual(match.phase, 'scored');
    assert.ok(match.scores[0] > 0 && match.scores[1] === 0);
    match.scores = [1, 0];
    rules.collect(match);
    assert.strictEqual(Kit.draft.picker(match.draft), 1);
    rules.pick(match, match.draft.offer[0], 2);
    assert.strictEqual(match.teams[1][2].traits.length, 1);
    rules.pick(match, match.draft.offer[0], 0);
    same([match.phase, match.round, match.turn, match.table.discs.length], ['throw', 2, 0, 0]);
  });

  test('heartwood: a throw out of turn is refused with the reason', () => {
    const match = rules.create({ seed: 2 });
    rules.launch(match, STRAIGHT);
    assert.throws(() => rules.launch(match, STRAIGHT), /phase "slide"/);
    rules.settle(match);
    match.turn = 0;
    assert.throws(() => rules.launch(match, STRAIGHT), /already thrown/);
    assert.throws(() => rules.collect(match), /not "scored"/);
  });

  test('heartwood: scurrying carries a beetle farther, and only for so long', () => {
    const still = throwWith([]).thrown.y;
    const urged = throwWith([], {}, [], { isScurrying: true });
    assert.ok(urged.thrown.y < still - 0.4, `${urged.thrown.y} against ${still}`);
    assert.ok(urged.match.stamina < TUNING.scurrySeconds);
  });

  test('heartwood: each trait does its one thing', () => {
    const plain = throwWith([]);
    assert.ok(throwWith(['waxed']).thrown.y < plain.thrown.y - 1, 'Waxed glides on');
    assert.ok(throwWith(['clawfoot']).thrown.mass > plain.thrown.mass, 'Clawfoot digs in');
    assert.ok(Math.abs(throwWith(['sapnose'], { angle: 0.4 }).thrown.x) < Math.abs(throwWith([], { angle: 0.4 }).thrown.x), 'Sapnose bends home');
    assert.strictEqual(throwWith(['syrupy']).match.table.patches.length, 1, 'Syrupy leaves a puddle');
    assert.strictEqual(throwWith(['brood']).match.table.discs.length, 2, 'Brood leaves a young one');
    assert.strictEqual(throwWith(['roller']).thrown.mass, plain.thrown.mass, 'Roller sheds what it gathered');

    const guard = () => [beetleAt(1, 0, { id: 'guard', x: 0, y: 2.6 })];
    const guardAfter = (traits, aim) => throwWith(traits, aim, guard()).match.table.discs.find((disc) => disc.id === 'guard');
    same([guardAfter(['winged'], { pull: 0.5 }).y, guardAfter([], { pull: 0.5 }).y < 2.6], [2.6, true], 'Winged leaves a guard where it was');
    assert.ok(throwWith(['hornlock'], { pull: 0.6 }, guard()).thrown.y > 3, 'Hornlock stops where it hits');

    const rival = () => [beetleAt(1, 1.2, { id: 'rival', y: plain.thrown.y })];
    const rivalX = (traits) => throwWith(traits, {}, rival()).match.table.discs.find((disc) => disc.id === 'rival');
    assert.strictEqual(rivalX([]).x, 1.2);
    assert.ok(!rivalX(['bomber']) || rivalX(['bomber']).x > 1.5, 'Bomber pushes what is near');
    const friend = [beetleAt(0, 3, { id: 'friend' })];
    assert.ok(throwWith(['shepherd'], {}, friend).match.table.discs.find((disc) => disc.id === 'friend').x < 2.5, 'Shepherd calls friends in');
  });

  test('heartwood: a beetle holds two traits, each once', () => {
    const match = rules.create({ seed: 1 });
    match.teams[0][0].traits = ['waxed'];
    assert.ok(!rules.canGrow(match, 0, 0, 'waxed') && rules.canGrow(match, 0, 0, 'broad'));
    match.teams[0][0].traits = ['waxed', 'broad'];
    assert.ok(!rules.canGrow(match, 0, 0, 'winged'));
  });

  test('heartwood: a saved match plays on exactly as the one it was saved from', () => {
    const match = rules.create({ seed: 9 });
    rules.launch(match, { ...STRAIGHT, angle: 0.1 });
    rules.settle(match);
    const loaded = JSON.parse(JSON.stringify(match));
    [match, loaded].forEach((each) => {
      rules.launch(each, { ...STRAIGHT, pull: 0.7 });
      rules.settle(each);
    });
    assert.strictEqual(JSON.stringify(loaded), JSON.stringify(match));
  });

  test('heartwood: a match cannot end level, and always ends', () => {
    assert.strictEqual(rules.winnerOf({ scores: [5, 5], round: 12 }), null);
    assert.strictEqual(rules.winnerOf({ scores: [3, 4], round: TUNING.mostRounds }), 1);
    assert.strictEqual(rules.winnerOf({ scores: [5, 0], round: 2 }), 0);
    assert.strictEqual(rules.winnerOf({ scores: [4, 0], round: 2 }), null);
  });

  test('heartwood: every row is opened by some match, and the first match can deal and choose a stump', () => {
    const last = Math.max(...[...TRAITS, ...STUMPS].map((row) => row.since));
    const opened = Array.from({ length: last }, (_unused, played) => rules.opensAfter(played).length);
    assert.ok(
      opened.every((count) => count > 0),
      `matches that open nothing: ${opened}`
    );
    assert.ok(rules.openRows(TRAITS, 0).length >= 3 && rules.openRows(STUMPS, 0).length >= 2);
  });

  test('heartwood: stumps are fair to both ends (the same after half a turn)', () => {
    [...STUMPS].forEach((stump) =>
      ['pegs', 'patches', 'holes'].forEach((kind) => {
        const spots = (stump[kind] || []).map(({ x, y, radius }) => [x, y, radius]);
        spots.forEach(([x, y, radius]) =>
          assert.ok(
            spots.some((other) => Math.hypot(other[0] + x, other[1] + y) < 1e-9 && other[2] === radius),
            `${stump.id} ${kind} at ${x},${y} has no partner`
          )
        );
      })
    );
  });

  test('heartwood: two bots play a match through', () => {
    const { match } = bots.playMatch({ seed: 5, played: 9 });
    assert.ok(rules.winnerOf(match) !== null, `ended in ${match.phase} at ${match.scores}`);
  });
};
