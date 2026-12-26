/**
 * Unit tests for the pieces of a two-player table game: Kit.pucks (sliding discs), Kit.facing (two people round one
 * screen) and Kit.draft (picking in turn from one offer). Loaded by tools/test-kit.js.
 *
 * Owns:  the cases. Physics is held to what can be worked out by hand: distance from v^2 / 2a, momentum, symmetry.
 * Does not own: the sandbox or the runner (tools/test-kit.js).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILES = ['pucks', 'facing', 'draft'];
const PHONE = { w: 390, h: 844 };

module.exports = ({ Kit, sandbox, test, assert }) => {
  FILES.forEach((name) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', `${name}.js`), 'utf8'), sandbox, { filename: `${name}.js` }));
  const { pucks, facing, draft } = Kit;
  const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} is not within ${tolerance} of ${expected}`);
  // Values from the sandbox have its own prototypes, so shapes are compared as JSON.
  const same = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);

  test('pucks: a disc runs v^2 / 2a and speedFor is the inverse', () => {
    const table = pucks.table({ radius: 50, friction: 5, discs: [{ id: 'one', vx: pucks.speedFor(4, 5) }] });
    pucks.settle(table);
    close(table.discs[0].x, 4, 0.05, 'distance');
    assert.ok(!pucks.isMoving(table.discs[0]));
  });

  test('pucks: grip and patches change how far a disc runs', () => {
    const runOf = (disc, patches = []) => {
      const table = pucks.table({ radius: 50, friction: 5, patches, discs: [{ id: 'one', vx: 6, ...disc }] });
      pucks.settle(table);
      return table.discs[0].x;
    };
    close(runOf({ grip: 0.5 }), runOf({}) * 2, 0.1, 'half the grip, twice the way');
    close(runOf({}, [{ x: 0, y: 0, radius: 40, grip: 2 }]), runOf({}) / 2, 0.05, 'a rough patch halves it');
  });

  test('pucks: a square hit between equals hands the speed over; a heavy disc keeps some', () => {
    const afterHit = (mass) => {
      const table = pucks.table({
        radius: 50,
        friction: 0.001,
        discs: [
          { id: 'thrown', x: -2, vx: 5, mass, bounce: 1 },
          { id: 'still', bounce: 1 },
        ],
      });
      const heard = [];
      while (!heard.length) pucks.step(table, { onEvent: (event) => heard.push(event) });
      return { thrown: table.discs[0].vx, still: table.discs[1].vx, event: heard[0] };
    };
    const equal = afterHit(1);
    close(equal.thrown, 0, 0.01, 'the thrown disc stops');
    close(equal.still, 5, 0.01, 'the other takes its speed');
    same([equal.event.type, equal.event.disc.id, equal.event.other.id], ['hit', 'thrown', 'still']);
    const heavy = afterHit(3);
    close(heavy.thrown * 3 + heavy.still, 15, 0.02, 'momentum is kept');
    assert.ok(heavy.thrown > 2, 'and the heavy one goes on');
  });

  test('pucks: pegs turn a disc back, holes and the edge take it', () => {
    const fateOf = (fields) => {
      const table = pucks.table({ radius: 5, friction: 1, discs: [{ id: 'one', vx: 6 }], ...fields });
      const events = [];
      pucks.settle(table, { onEvent: ({ type, cause }) => events.push(cause ? `${type}:${cause}` : type) });
      return { events, disc: table.discs[0] };
    };
    const pegged = fateOf({ pegs: [{ x: 3, y: 0, radius: 0.3, bounce: 0.5 }] });
    assert.strictEqual(pegged.events[0], 'peg');
    assert.ok(pegged.disc.x < 2.3);
    same(fateOf({}).events, ['lost:edge']);
    same(fateOf({ holes: [{ x: 2, y: 0, radius: 0.5 }] }).events, ['lost:hole']);
  });

  test('pucks: play does not depend on the frame rate, and a stall does not leap', () => {
    const playAt = (frame) => {
      const table = pucks.table({
        discs: [
          { id: 'one', x: -3, vx: 7 },
          { id: 'two', y: 0.2 },
        ],
      });
      Array.from({ length: Math.round(2 / frame) }).forEach(() => pucks.advance(table, frame));
      return table.discs.map(({ x, y }) => [x, y]);
    };
    same(playAt(1 / 60), playAt(1 / 30));
    const stalled = pucks.table({ discs: [{ id: 'one', vx: 7 }] });
    pucks.advance(stalled, 10);
    assert.ok(stalled.discs[0].x < 0.75, 'ten lost seconds move it a tenth of one');
  });

  test('pucks: hooks steer, let discs pass, and may add discs while events are told', () => {
    const table = pucks.table({ radius: 50, discs: [{ id: 'one', x: -2, vx: 7 }, { id: 'two' }] });
    pucks.settle(table, { meets: () => false });
    assert.ok(table.discs[0].x > 1, 'it passed through');
    same([table.discs[1].x, table.discs[1].y], [0, 0]);
    const steered = pucks.table({ radius: 50, discs: [{ id: 'one', vx: 5 }] });
    pucks.settle(steered, { force: () => ({ x: 0, y: 3 }) });
    assert.ok(steered.discs[0].y > 0.5);
    const growing = pucks.table({ radius: 50, discs: [{ id: 'one', vx: 1 }] });
    pucks.settle(growing, { onEvent: ({ type }) => type === 'rest' && growing.discs.push(pucks.disc({ id: 'young', x: 3 })) });
    assert.strictEqual(growing.discs.length, 2);
  });

  test('pucks: trace foretells the throw and leaves the table alone', () => {
    const table = pucks.table({ radius: 50, discs: [{ id: 'still', x: 3 }] });
    const before = JSON.stringify(table);
    const hit = pucks.trace(table, pucks.disc({ id: 'ghost', vx: 9 }));
    assert.strictEqual(hit.end, 'hit');
    close(hit.points[hit.points.length - 1].x, 2, 0.1, 'it ends touching');
    assert.strictEqual(pucks.trace(table, pucks.disc({ id: 'ghost', vx: 1 })).end, 'rest');
    assert.strictEqual(JSON.stringify(table), before);
  });

  test('pucks: the likely mistakes are named', () => {
    assert.throws(() => pucks.disc({ x: 1 }), /needs an id/);
    assert.throws(() => pucks.disc({ id: 'one', mass: 0 }), /mass 0; both must be above 0/);
  });

  test('facing: the ends and the stage share the screen exactly', () => {
    const tall = facing.layout(PHONE, { depth: 150 });
    same(
      tall.seats.map(({ edge, turn }) => [edge, turn]),
      [
        ['bottom', 0],
        ['top', 180],
      ]
    );
    assert.strictEqual(tall.stage.h + tall.seats[0].rect.h + tall.seats[1].rect.h, PHONE.h);
    const wide = facing.layout({ w: 1200, h: 700 }, { depth: 150, uprightDepth: 260, isFlat: false });
    same(
      wide.seats.map(({ edge, rect, textTurn }) => [edge, rect.w, textTurn]),
      [
        ['left', 260, 0],
        ['right', 260, 0],
      ]
    );
    same(
      facing.layout({ w: 844, h: 390 }).seats.map(({ textTurn, rect }) => [textTurn, rect.w]),
      [
        [90, 150],
        [-90, 150],
      ]
    );
    assert.throws(() => facing.layout(), /screen size in pixels/);
  });

  test('facing: pulling toward your own edge is the same pull from every seat', () => {
    const toOwnEdge = { bottom: [0, 80], top: [0, -80], left: [-80, 0], right: [80, 0] };
    [PHONE, { w: 844, h: 390 }]
      .flatMap((size) => [...facing.layout(size).seats])
      .forEach((seat) => {
        const pull = facing.toSeat(seat, ...toOwnEdge[seat.edge]);
        close(pull.x, 0, 1e-9, `${seat.edge} across`);
        close(pull.y, 80, 1e-9, `${seat.edge} back`);
      });
  });

  test('facing: a turned box covers its strip', () => {
    same(facing.box({ x: 0, y: 0, w: 150, h: 400 }, 90), { left: -125, top: 125, width: 400, height: 150, turn: 90 });
    same(facing.box({ x: 0, y: 10, w: 390, h: 150 }, 180), { left: 0, top: 10, width: 390, height: 150, turn: 180 });
  });

  test('draft: picks go in order, are gone for the next picker, and leave the old draft as it was', () => {
    const rows = ['one', 'two', 'three', 'four', 'five'].map((id) => ({ id }));
    const dealt = draft.deal(rows, { order: [1, 0], rng: Kit.rng(4) });
    assert.strictEqual(new Set(dealt.offer).size, 3, 'one more card than picks, none twice');
    same(dealt, draft.deal(rows, { order: [1, 0], rng: Kit.rng(4) }), 'the same seed deals the same');
    assert.strictEqual(draft.picker(dealt), 1);
    const [first, second] = dealt.offer;
    const once = draft.take(dealt, first);
    assert.strictEqual(draft.picker(once), 0);
    assert.throws(() => draft.take(once, first), /is not on offer/);
    assert.strictEqual(dealt.offer.length, 3);
    const done = draft.take(once, second);
    assert.ok(draft.isDone(done) && draft.picker(done) === null);
    assert.throws(() => draft.take(done, done.offer[0]), /every pick has been made/);
    assert.throws(() => draft.deal(rows.slice(0, 1), { order: [0, 1], rng: Kit.rng(1) }), /cannot serve 2 picks/);
  });
};
