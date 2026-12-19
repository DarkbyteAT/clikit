#!/usr/bin/env node
// Unit tests for the pure kit modules (core, model, flow). Run: node tools/test-kit.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { spawnSync } = require('child_process');
const { readKit, loadOrder } = require('./dev/modules');
const { createRunner } = require('./dev/test-run');
const store = {};
const sandbox = { setInterval, clearInterval, localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => (store[k] = v) }, console, performance };
sandbox.window = sandbox; // in a browser the global object is window
vm.createContext(sandbox);
/**
 * The kit files the opening sections exercise that no other file in this first group needs. What they declare
 * they need (core, rng, model) is loaded with them, each after what it needs, so a file that gains a need
 * cannot be forgotten here. Later sections add their own files to the same sandbox.
 */
const FIRST_KIT_FILES = ['flow', 'space', 'hash', 'loot', 'net'];
for (const kitFileName of loadOrder(readKit(), FIRST_KIT_FILES)) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', `${kitFileName}.js`), 'utf8'), sandbox, { filename: `${kitFileName}.js` });
}
const Kit = sandbox.Kit;
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} != ${b}`);
const mem = () => { const d = {}; return { get: (k, def) => (k in d ? d[k] : def), set: (k, v) => (d[k] = JSON.parse(JSON.stringify(v))), d }; };
// A test that fails is named, and the run ends with exit code 1: see tools/dev/test-run.js.
const runner = createRunner();
const test = runner.test;

test('curve.points interpolates and clamps', () => {
  const c = Kit.curve.of([[0, 2], [10, 4], [20, 10]]);
  near(c(-5), 2, 'below'); near(c(5), 3, 'mid'); near(c(15), 7, 'mid2'); near(c(99), 10, 'above');
});
test('curve.of covers every spec form', () => {
  near(Kit.curve.of(7)(3), 7, 'const');
  near(Kit.curve.of({ base: 10, growth: 2 })(3), 80, 'geometric');
  near(Kit.curve.of({ base: 10, step: 5 })(3), 25, 'linear');
  near(Kit.curve.of({ steps: [[0, 1], [3, 1.5], [6, 2]] })(5), 1.5, 'steps');
  assert.throws(() => Kit.curve.of({ nope: 1 }));
});
test('table rejects duplicate and unknown ids', () => {
  assert.throws(() => Kit.table([{ id: 'a' }, { id: 'a' }]));
  const t = Kit.table([{ id: 'a', v: 1 }]);
  assert.strictEqual(t.byId('a').v, 1);
  assert.throws(() => t.byId('zz'));
});
test('stats: adds then muls, sources replace', () => {
  const s = Kit.stats({ dmg: 10 });
  s.mod('a', { dmg: { add: 5 } }); s.mod('b', { dmg: { mul: 2 } });
  near(s.get('dmg'), 30, 'add then mul');
  s.mod('a', { dmg: { add: 0 } }); near(s.get('dmg'), 20, 'replace');
  s.mod('b', null); near(s.get('dmg'), 10, 'remove');
  near(Kit.stats.scale({ x: { mul: 1.1, add: 2 } }, 3).x.mul, 1.1 ** 3, 'scale mul');
});
test('wallet spends only what it has and persists', () => {
  const save = mem(); const w = Kit.wallet({ coins: 10 }, save);
  assert.strictEqual(w.spend(11), false); assert.strictEqual(w.get(), 10);
  assert.strictEqual(w.spend(4), true); assert.strictEqual(w.get(), 6);
  assert.strictEqual(Kit.wallet({ coins: 0 }, save).get(), 6, 'reload');
});
test('upgrades compose table, curve, stats and wallet', () => {
  const save = mem(); const stats = Kit.stats({ dmg: 1, speed: 4 }); const wallet = Kit.wallet({ coins: 100 }, save);
  const hits = [];
  const rows = [
    { id: 'pick', name: 'Pick', max: 2, cost: { base: 10, growth: 2 }, mods: { dmg: { add: 1 } }, onLevel: (lv) => hits.push(lv) },
    { id: 'boots', name: 'Boots', cost: 1000, mods: { speed: { mul: 1.5 } } },
    { id: 'gem', name: 'Gem', requires: 'boots', cost: 1 },
  ];
  const u = Kit.upgrades(rows, { stats, wallet, save });
  assert.strictEqual(u.cost('pick'), 10); assert.ok(u.buy('pick')); assert.strictEqual(u.cost('pick'), 20);
  near(stats.get('dmg'), 2, 'mods applied'); assert.strictEqual(wallet.get(), 90);
  assert.ok(u.buy('pick')); assert.strictEqual(u.maxed('pick'), true); assert.strictEqual(u.buy('pick'), false, 'maxed');
  assert.strictEqual(u.buy('boots'), false, 'unaffordable'); assert.strictEqual(wallet.get(), 70, 'no charge on refusal');
  assert.strictEqual(u.canBuy('gem'), false, 'locked by requires');
  assert.deepStrictEqual(hits, [1, 2]);
  assert.deepStrictEqual(u.offer(3).map((r) => r.id), ['boots'], 'offer skips maxed and locked');
  const stats2 = Kit.stats({ dmg: 1 });
  Kit.upgrades(rows, { stats: stats2, wallet, save }); near(stats2.get('dmg'), 3, 'levels restored from save');
});
test('goals track events with filters and fire onDone once', () => {
  const done = [];
  const g = Kit.goals([{ id: 'three', text: 'Catch 3', event: 'catch', target: 3 }, { id: 'gold', text: 'Gold star', event: 'catch', when: (p) => p.stars === 3 }], { onDone: (r) => done.push(r.id) });
  g.track('catch', 1, { stars: 1 }); g.track('catch', 1, { stars: 3 }); g.track('catch', 1, { stars: 3 }); g.track('catch', 1, { stars: 3 });
  assert.deepStrictEqual(done, ['gold', 'three']); assert.ok(g.allDone()); assert.strictEqual(g.progress('three'), 3);
});
test('fsm runs enter/update/exit in order', () => {
  const log = [];
  const f = Kit.fsm({ a: { enter: () => log.push('a+'), update: (dt, t) => log.push('a' + t), exit: () => log.push('a-') }, b: { enter: (d) => log.push('b+' + d) } }, 'a');
  f.update(0.5); f.go('b', 7);
  assert.deepStrictEqual(log, ['a+', 'a0.5', 'a-', 'b+7']); assert.throws(() => f.go('zz'));
});
test('spawnTable respects from/until windows', () => {
  const t = Kit.spawnTable([{ id: 'grunt' }, { id: 'brute', from: 30 }, { id: 'intro', until: 5 }]);
  assert.deepStrictEqual(t.active(10).map((r) => r.id), ['grunt']);
  assert.deepStrictEqual(t.active(40).map((r) => r.id), ['grunt', 'brute']);
  assert.ok(['grunt', 'intro'].includes(t.pick(1).id));
  const taught = Kit.spawnTable([{ id: 'x' }], { intro: [{ id: 'first' }, { id: 'second' }] });
  assert.strictEqual([taught.next(0).id, taught.next(0).id, taught.next(0).id].join(), 'first,second,x', 'intro rows come first, in order');
});
test('paths stay bounded and compose', () => {
  const { path } = Kit;
  for (const p of [path.lissajous(1, 2), path.zigzag(), path.weave(), path.darts([[0, 0], [1, 1], [-1, 0.5]])]) {
    for (let t = 0; t < 30; t += 0.37) { const v = p(t); assert.ok(Math.abs(v.x) <= 1.0001 && Math.abs(v.y) <= 1.0001, 'bounded'); }
  }
  const p = path.offset(path.scale(path.circle(1), 2, 3), 10, 0)(0);
  near(p.x, 12, 'scale+offset x'); near(p.y, 0, 'y');
  const seq = path.sequence([[path.point(1, 1), 2], [path.point(-1, -1), 1]]);
  near(seq(0.5).x, 1, 'seq first'); near(seq(2.5).x, -1, 'seq second'); near(seq(3.5).x, 1, 'seq loops');
  near(path.blend(path.point(0, 0), path.point(2, 2), 0.25)(0).x, 0.5, 'blend');
});
test('grid: parse, neighbours, ray, flood, path, world mapping', () => {
  const g = Kit.grid.parse(['S.#.', '..#.', '...E'], { '#': { wall: true }, S: 'start', E: 'end' });
  assert.strictEqual(g.w, 4); assert.strictEqual(g.get(0, 0), 'start'); assert.strictEqual(g.get(9, 9), undefined);
  assert.strictEqual(g.neighbors(0, 0).length, 2);
  const open = (v) => !(v && v.wall);
  assert.strictEqual(g.path({ x: 0, y: 0 }, { x: 3, y: 2 }, open).length, 6, 'shortest path routes round the wall');
  assert.strictEqual(g.path({ x: 0, y: 0 }, { x: 3, y: 0 }, (v, x, y) => open(v) && y < 2), null, 'blocked');
  assert.strictEqual(g.flood(0, 0, (v, x, y) => open(v) && y < 2).length, 4);
  const hit = g.ray(0, 0, 1, 0, (v) => open(v)); assert.strictEqual(hit.x, 2, 'ray stops at wall');
  const w = g.toWorld(3, 2); assert.strictEqual(JSON.stringify(g.fromWorld(w.x, w.z)), '{"x":3,"y":2}'); // objects come from another vm realm
  const snap = g.snapshot(); g.set(0, 0, 'x'); g.restore(snap); assert.strictEqual(g.get(0, 0), 'start');
});
test('line: length, at, resample, simplify, nearest, lasso', () => {
  const L = Kit.line, pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
  near(L.length(pts), 20, 'length');
  const p = L.at(pts, 15); near(p.x, 10, 'at x'); near(p.y, 5, 'at y'); near(p.ty, 1, 'tangent');
  near(L.at(pts, 25, true).x, 5, 'loop wraps');
  assert.strictEqual(L.resample(pts, 5).length, 5);
  assert.strictEqual(L.simplify([{ x: 0, y: 0 }, { x: 5, y: 0.01 }, { x: 10, y: 0 }], 0.1).length, 2);
  const q = L.nearest(pts, { x: 12, y: 4 }); near(q.d, 2, 'nearest d'); near(q.along, 14, 'nearest along');
  const sq = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }, { x: 0, y: 0.2 }];
  assert.ok(L.closed(sq, 0.5)); assert.ok(L.contains(sq, { x: 2, y: 2 })); assert.ok(!L.contains(sq, { x: 5, y: 2 }));
});
test('history: undo, redo, branch', () => {
  const hst = Kit.history(); hst.push({ n: 0 }); hst.push({ n: 1 }); hst.push({ n: 2 });
  assert.strictEqual(hst.undo().n, 1); assert.strictEqual(hst.undo().n, 0); assert.strictEqual(hst.undo(), null);
  assert.strictEqual(hst.redo().n, 1); hst.push({ n: 9 }); assert.strictEqual(hst.canRedo(), false); assert.strictEqual(hst.undo().n, 1);
});
test('rng is deterministic per seed and forks independently', () => {
  const a = Kit.rng(42), b = Kit.rng(42), c = Kit.rng(43);
  const seq = (r) => [r.next(), r.int(1, 6), r.pick(['x', 'y', 'z'])].join();
  assert.strictEqual(seq(a), seq(b)); assert.notStrictEqual(seq(Kit.rng(42)), seq(c));
  for (let i = 0; i < 200; i++) { const v = a.int(1, 6); assert.ok(v >= 1 && v <= 6); }
  assert.strictEqual(a.weighted([{ id: 'never', weight: 0 }, { id: 'always', weight: 1 }]).id, 'always');
});
test('loot rolls structured, level-gated, reproducible items', () => {
  const def = {
    rarities: [{ id: 'common', name: 'Common', weight: 70, affixes: 0, mult: 1 }, { id: 'rare', name: 'Rare', weight: 25, affixes: 1, mult: 1.5 }, { id: 'epic', name: 'Epic', weight: 5, affixes: 2, mult: 2 }],
    bases: [{ id: 'cleaver', name: 'Cleaver', slot: 'weapon', mods: { damage: { add: 4 } } }, { id: 'charm', name: 'Charm', slot: 'charm', mods: { speed: { mul: 1.1 } } }, { id: 'late', name: 'Late', slot: 'weapon', from: 10, mods: {} }],
    affixes: [{ id: 'vamp', prefix: 'Vampiric', mods: { leech: { add: 1 } }, slots: ['weapon'] }, { id: 'ember', suffix: 'of Embers', mods: { damage: { mul: 1.2 } } }],
  };
  const a = Kit.loot({ ...def, rng: Kit.rng(7) }), b = Kit.loot({ ...def, rng: Kit.rng(7) });
  const strip = (it) => JSON.stringify({ ...it, uid: 0 });
  for (let i = 0; i < 20; i++) assert.strictEqual(strip(a.roll({ level: 3 })), strip(b.roll({ level: 3 })), 'same seed, same loot');
  for (let i = 0; i < 100; i++) assert.notStrictEqual(a.roll({ level: 1 }).base, 'late', 'level gate');
  const epic = a.roll({ level: 1, slot: 'weapon', rarity: 'epic' });
  assert.strictEqual(epic.name, 'Vampiric Cleaver of Embers'); assert.strictEqual(epic.affixes.length, 2);
  near(epic.mods.damage.add, 4 * 1.15 * 2, 'base scaled by level power and rarity'); near(epic.mods.damage.mul, 1 + 0.2 * 1.15 * 2, 'affix mul scaled');
  assert.strictEqual(a.roll({ slot: 'charm', rarity: 'epic' }).affixes.includes('vamp'), false, 'slot-limited affix');
  const lucky = Kit.loot({ ...def, rng: Kit.rng(1) }); let epics = 0, plain = 0;
  for (let i = 0; i < 400; i++) { if (lucky.roll({ luck: 5 }).rarity === 'epic') epics++; if (lucky.roll({ luck: 0 }).rarity === 'epic') plain++; }
  assert.ok(epics > plain * 2, 'luck favours better rarities');
  assert.ok(a.describe(epic, { damage: 'Damage' }).some((l) => /Damage/.test(l)));
});
test('inventory equips into stats, swaps, compares and persists', () => {
  const save = mem(); const stats = Kit.stats({ damage: 10 });
  const inv = Kit.inventory({ slots: ['weapon'], stats, save, size: 2 });
  const sword = { uid: 'a', slot: 'weapon', mods: { damage: { add: 5 } } }, axe = { uid: 'b', slot: 'weapon', mods: { damage: { add: 8 } } };
  inv.add(sword); inv.add(axe); assert.strictEqual(inv.add({ uid: 'c', slot: 'weapon', mods: {} }), false, 'bag full');
  inv.equip('a'); near(stats.get('damage'), 15, 'equipped');
  near(inv.compare(axe, ['damage']).damage, 3, 'compare'); near(stats.get('damage'), 15, 'compare leaves stats alone');
  inv.equip('b'); near(stats.get('damage'), 18, 'swap'); assert.strictEqual(inv.bag.length, 1); assert.strictEqual(inv.bag[0].uid, 'a');
  const stats2 = Kit.stats({ damage: 10 }); Kit.inventory({ slots: ['weapon'], stats: stats2, save }); near(stats2.get('damage'), 18, 'restored');
});
test('math.sampleWeighted draws distinct rows, skips zero weights and follows the weights', () => {
  const rows = [{ id: 'a', weight: 1 }, { id: 'b', weight: 0 }, { id: 'c', weight: 50 }, { id: 'd' }];
  const all = Kit.math.sampleWeighted(rows, 10);
  assert.strictEqual(all.map((r) => r.id).sort().join(), 'a,c,d', 'each row at most once, weight 0 never, missing weight counts');
  assert.strictEqual(rows.length, 4, 'input untouched'); assert.strictEqual(Kit.math.sampleWeighted(rows, 0).length, 0);
  assert.strictEqual(Kit.math.sampleWeighted([], 3).length, 0);
  let heavyFirst = 0;
  for (let i = 0; i < 400; i++) if (Kit.math.sampleWeighted(rows, 1)[0].id === 'c') heavyFirst++;
  assert.ok(heavyFirst > 340, 'weight 50 of 52 wins most single draws: ' + heavyFirst); // expected 385, 340 is 10 sigma below
  assert.strictEqual(Kit.math.sampleWeighted(rows, 1, (r) => (r.id === 'b' ? 1 : 0))[0].id, 'b', 'custom weightOf wins over row.weight');
});
test('math.rateLimiter passes a key once per gap, per key', () => {
  let now = 10; const ready = Kit.math.rateLimiter(() => now);
  assert.strictEqual(ready('hit', 0.5), true, 'first call passes'); assert.strictEqual(ready('hit', 0.5), false, 'same instant blocked');
  assert.strictEqual(ready('coin', 0.5), true, 'other keys are independent');
  now = 10.49; assert.strictEqual(ready('hit', 0.5), false, 'just inside the gap');
  now = 10.5; assert.strictEqual(ready('hit', 0.5), true, 'exactly the gap passes');
  now = 10.9; assert.strictEqual(ready('hit', 0.5), false, 'the gap restarts from the last pass, not the last attempt');
  assert.strictEqual(ready('hit', 0), true, 'no gap always passes');
});
// Seeded draws: the outcome is a fixed function of the seed, so this test decides the same way on every run.
// Seeds 1..OFFER_SEEDS are one fixed sample; with weights 1000 : 1 the light row would lead about one seed in 1001.
const OFFER_SEEDS = 200;
const offerSeeds = Array.from({ length: OFFER_SEEDS }, (_, index) => index + 1);
const offeredIds = (upgrades, count, filter) => upgrades.offer(count, filter).map((row) => row.id).join();
test('upgrades.offer honours row weights and stays uniform without them', () => {
  const heavyNew = [{ id: 'new', weight: (level) => (level ? 0 : 1000) }, { id: 'plain' }, { id: 'never', weight: 0 }, { id: 'done', max: 1, weight: 9 }];
  const offerFor = (seed) => { const upgrades = Kit.upgrades(heavyNew, { rng: Kit.rng(seed) }); upgrades.grant('done'); return upgrades; };
  const heavyFirst = offerSeeds.filter((seed) => offerFor(seed).offer(1)[0].id === 'new').length;
  assert.ok(heavyFirst >= OFFER_SEEDS - 5, 'a 1000 : 1 row leads nearly every seeded draw: ' + heavyFirst + ' of ' + OFFER_SEEDS);
  for (const seed of offerSeeds) assert.strictEqual(offeredIds(offerFor(seed), 5).split(',').sort().join(), 'new,plain', 'no zero-weight, no maxed, no repeats');
  const owned = offerFor(1); owned.grant('new');
  assert.strictEqual(offeredIds(owned, 5), 'plain', 'a weight function sees the current level');
  assert.strictEqual(owned.offer(5, (row) => row.id !== 'plain').length, 0, 'filter still applies');
  const flat = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const firstOfFlat = new Set(offerSeeds.map((seed) => Kit.upgrades(flat, { rng: Kit.rng(seed) }).offer(1)[0].id));
  assert.strictEqual([...firstOfFlat].sort().join(), 'a,b,c', 'without weights every row can come first');
  assert.strictEqual(Kit.upgrades(flat).offer(3).map((row) => row.id).sort().join(), 'a,b,c', 'no rng option: unweighted tables behave as before');
});
test('upgrades.offer with a seeded rng repeats for the same seed and follows the weights', () => {
  const weighted = [{ id: 'light' }, { id: 'heavy', weight: 1000 }];
  const flat = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }];
  for (const rows of [weighted, flat]) {
    const first = offeredIds(Kit.upgrades(rows, { rng: Kit.rng(7) }), 5), second = offeredIds(Kit.upgrades(rows, { rng: Kit.rng(7) }), 5);
    assert.strictEqual(first, second, 'the same seed offers the same rows in the same order');
  }
  const orders = new Set(offerSeeds.map((seed) => offeredIds(Kit.upgrades(flat, { rng: Kit.rng(seed) }), 5)));
  assert.ok(orders.size > 1, 'different seeds can offer different orders: ' + orders.size);
  const swapped = [{ id: 'light', weight: 1000 }, { id: 'heavy' }];
  const leaders = (rows) => offerSeeds.filter((seed) => Kit.upgrades(rows, { rng: Kit.rng(seed) }).offer(1)[0].id === 'heavy').length;
  assert.ok(leaders(weighted) >= OFFER_SEEDS - 5, 'heavy leads when it holds the weight');
  assert.ok(leaders(swapped) <= 5, 'with the weights swapped the other row leads');
});
test('upgrades: slots, excludes and requiresMax gate what can be bought and offered', () => {
  const rows = [
    { id: 'fan', slot: 'weapon', max: 2 }, { id: 'lance', slot: 'weapon' }, { id: 'blade', slot: 'weapon' },
    { id: 'rate', max: 1 }, { id: 'glass', excludes: 'plate' }, { id: 'plate' },
    { id: 'storm', requiresMax: ['fan', 'rate'] },
  ];
  const u = Kit.upgrades(rows, { slots: { weapon: 2 } });
  const offered = () => u.offer(9).map((r) => r.id).sort().join();
  assert.strictEqual(offered(), 'blade,fan,glass,lance,plate,rate', 'evolution hidden until both parents are maxed');
  assert.ok(u.buy('fan')); assert.ok(u.buy('lance')); assert.strictEqual(u.slotUse('weapon'), 2);
  assert.strictEqual(u.canBuy('blade'), false, 'a full slot refuses a new row'); assert.strictEqual(u.canBuy('fan'), true, 'but an owned row still levels');
  assert.ok(u.buy('glass')); assert.strictEqual(u.canBuy('plate'), false, 'excluded by an owned row'); assert.strictEqual(u.canBuy('glass'), true, 'the owner itself is unaffected');
  const other = Kit.upgrades(rows); other.buy('plate'); assert.strictEqual(other.canBuy('glass'), false, 'exclusion holds from the unlisted side too');
  assert.ok(other.buy('blade') && other.buy('fan') && other.buy('lance'), 'no slots option means no slot limit');
  u.buy('fan'); assert.strictEqual(u.canBuy('storm'), false, 'one maxed parent is not enough');
  u.buy('rate'); assert.strictEqual(u.canBuy('storm'), true, 'both maxed unlocks the evolution');
  assert.strictEqual(offered(), 'glass,lance,storm', 'offer applies every gate (maxed fan and rate, excluded plate, blocked blade are gone)');
});
test('spatialHash: query visits everything in the touched cells, clear empties, bad cell size is refused', () => {
  const hash = Kit.spatialHash(2);
  const points = [['a', 0.5, 0.5], ['b', 1.9, 1.9], ['c', 2.1, 0.5], ['d', -0.1, -0.1], ['e', 9, 9], ['f', -7.5, 3]];
  points.forEach(([id, x, y]) => hash.insert(id, x, y));
  const near = (x, y, radius) => { const found = []; hash.query(x, y, radius, (id) => found.push(id)); return found.sort().join(); };
  assert.strictEqual(hash.size(), 6);
  assert.strictEqual(near(1, 1, 0.5), 'a,b', 'one cell');
  assert.strictEqual(near(1.5, 0.5, 1), 'a,b,c', 'a query crossing a cell edge sees the neighbour cell');
  assert.strictEqual(near(0, 0, 0.2), 'a,b,d', 'negative coordinates land in their own cells');
  assert.strictEqual(near(-7, 3, 0.4), 'f'); assert.strictEqual(near(30, 30, 1), '', 'empty space');
  // Every point truly within the radius must be among the candidates, whatever the cell layout (brute-force comparison).
  for (let i = 0; i < 200; i++) {
    const x = Math.random() * 14 - 4, y = Math.random() * 14 - 4, radius = Math.random() * 4;
    const truly = points.filter(([, px, py]) => Math.hypot(px - x, py - y) <= radius).map(([id]) => id);
    const candidates = near(x, y, radius).split(',');
    assert.ok(truly.every((id) => candidates.includes(id)), `missed a point within ${radius} of ${x},${y}`);
  }
  hash.clear(); assert.strictEqual(hash.size(), 0); assert.strictEqual(near(1, 1, 5), '', 'cleared');
  hash.insert('g', 1, 1); assert.strictEqual(near(1, 1, 0.1), 'g', 'buckets are reusable after clear');
  assert.throws(() => Kit.spatialHash(0), /cellSize must be a positive/); assert.throws(() => Kit.spatialHash(), /cellSize/);
});
test('upgrades: requires may be a list (skill tree rows)', () => {
  const u = Kit.upgrades([{ id: 'a' }, { id: 'b' }, { id: 'c', requires: ['a', 'b'] }]);
  u.grant('a'); assert.strictEqual(u.unlocked('c'), false); u.grant('b'); assert.strictEqual(u.unlocked('c'), true);
});
test('curve.periodic multiplies every n-th whole step only, honours the offset and reads from a spec', () => {
  const everyFifth = Kit.curve.of({ of: { base: 10, growth: 2 }, every: 5, times: 3, offset: 1 });
  near(everyFifth(3), 80, 'the step before is untouched'); near(everyFifth(4), 480, 'fifth step (n = 4) is tripled'); near(everyFifth(5), 320, 'the step after is untouched');
  near(everyFifth(9), 10 * 2 ** 9 * 3, 'tenth step'); near(everyFifth(3.999), 10 * 2 ** 3.999, 'a fractional step is never periodic');
  const noOffset = Kit.curve.periodic((n) => n + 1, 3, 10);
  near(noOffset(0), 10, 'without an offset step 0 counts'); near(noOffset(1), 2, 'step 1 does not'); near(noOffset(3), 40, 'step 3 does');
  near(Kit.curve.of({ of: 7, every: 2, times: 0 })(2), 0, 'wraps any inner spec, here a constant');
  assert.throws(() => Kit.curve.periodic((n) => n, 0, 2), /positive whole number/); assert.throws(() => Kit.curve.of({ of: 1, every: 2.5, times: 2 }), /positive whole number/);
});
test('stats: limits clamp what get returns, and only for the stats that have one', () => {
  const s = Kit.stats({ crit: 0.9, cooldown: 1, damage: 5 }, { limits: { crit: [0, 1], cooldown: [0.2, Infinity] } });
  s.mod('luck', { crit: { add: 0.5 }, cooldown: { mul: 0.1 }, damage: { mul: 100 } });
  near(s.get('crit'), 1, 'upper limit'); near(s.get('cooldown'), 0.2, 'lower limit'); near(s.get('damage'), 500, 'no limit, no clamp');
  s.mod('curse', { crit: { add: -5 } }); near(s.get('crit'), 0, 'lower limit of the same stat');
  s.mod('curse', null); s.mod('luck', { crit: { add: 0.05 } }); near(s.get('crit'), 0.95, 'inside the limits the value is untouched');
});
test('stats.preview answers "what if this source gave that" without changing or notifying anything', () => {
  const s = Kit.stats({ dmg: 10 }, { limits: { dmg: [0, 100] } });
  s.mod('sword', { dmg: { add: 5 } }); s.mod('rage', { dmg: { mul: 2 } });
  let notified = 0; s.on(() => notified++);
  near(s.preview('dmg', 'sword', { dmg: { add: 15 } }), 50, 'replaces the source, keeps the others');
  near(s.preview('dmg', 'sword', null), 20, 'null previews the source removed');
  near(s.preview('dmg', 'ring', { dmg: { add: 1 } }), 32, 'a source that is not there yet is added');
  near(s.preview('dmg', 'rage', { dmg: { mul: 50 } }), 100, 'previews are clamped like get');
  near(s.get('dmg'), 30, 'the real value is unchanged'); assert.strictEqual(notified, 0, 'no change event');
});
test('upgrades.preview gives the stat at the next (or any) level and leaves level, wallet and stats alone', () => {
  const stats = Kit.stats({ dmg: 1, crit: 0.5 }, { limits: { crit: [0, 1] } }); const wallet = Kit.wallet({ coins: 100 });
  const u = Kit.upgrades([
    { id: 'pick', cost: 10, mods: { dmg: { add: 1, mul: 2 } } },
    { id: 'luck', cost: 10, mods: (lv) => ({ crit: { add: 0.2 * lv } }) },
    { id: 'lamp', cost: 10 },
  ], { stats, wallet });
  near(u.preview('pick', 'dmg'), 4, 'level 1 from level 0: (1 + 1) * 2'); near(stats.get('dmg'), 1, 'nothing applied'); assert.strictEqual(u.level('pick'), 0); assert.strictEqual(wallet.get(), 100);
  u.buy('pick'); near(u.preview('pick', 'dmg'), stats.get('dmg') / 4 * 12, 'level 2: (1 + 2) * 4'); near(u.preview('pick', 'dmg', 1), stats.get('dmg'), 'previewing the current level is the current value');
  near(u.preview('pick', 'dmg', 0), 1, 'level 0 previews the row removed');
  near(u.preview('luck', 'crit', 4), 1, 'function mods work and the stat limit applies'); near(u.preview('pick', 'crit'), 0.5, 'a stat the row does not touch is unchanged');
  near(u.preview('lamp', 'dmg'), stats.get('dmg'), 'a row without mods changes nothing');
  assert.throws(() => Kit.upgrades([{ id: 'a', mods: { x: { add: 1 } } }]).preview('a', 'x'), /needs the `stats` option/);
});
const settle = () => new Promise((r) => setTimeout(r, 5));
const drain = (...ss) => { for (let i = 0; i < 400; i++) ss.forEach((x) => x.tick(0.05)); };
// ---- slices (Kit.slices in kit/flow.js) ----
test('slices: jobs share a frame\'s milliseconds in order, an unfinished job ends the run, a dropped job never runs', () => {
  let clock = 0;
  const slices = Kit.slices({ now: () => clock });
  const done = [];
  /** A job that needs `total` milliseconds and uses up to 2 a call (or all it is given, if less). */
  const jobOf = (name, total) => {
    let left = total;
    return (milliseconds) => {
      const used = Math.min(left, milliseconds, 2);
      clock += used;
      left -= used;
      if (left <= 0) done.push(name);
      return left <= 0;
    };
  };
  assert.strictEqual(slices.run(4), true, 'an empty queue is done');
  slices.add(jobOf('a', 1));
  slices.add(jobOf('b', 5));
  const dropped = slices.add(jobOf('c', 1));
  slices.add(jobOf('d', 1));
  assert.strictEqual(slices.run(4), false);
  assert.deepStrictEqual(done, ['a'], 'a finished inside the slice; b had a turn, did not finish and ended the run');
  assert.ok(clock <= 4, `the frame spent ${clock} ms of a 4 ms slice`);
  assert.strictEqual(slices.drop(dropped), true);
  assert.strictEqual(slices.drop(dropped), false, 'a job is dropped once');
  assert.strictEqual(slices.run(0), false, 'a slice with no time left gives nobody a turn');
  assert.deepStrictEqual(done, ['a']);
  for (let frame = 0; frame < 10 && !slices.run(4); frame++);
  assert.deepStrictEqual(done, ['a', 'b', 'd'], 'the rest finish in order over later frames; the dropped job never runs');
  assert.strictEqual(slices.size(), 0);
  // Control: a job that never finishes is still given one turn a frame, and never more.
  let turns = 0;
  slices.add(() => (turns += 1) < 0);
  slices.run(4);
  slices.run(4);
  assert.strictEqual(turns, 2);
  assert.throws(() => slices.add('later'), /a job is a function/);
});

// ---- ballistics + envelope (kit/ballistics.js, Kit.envelope in kit/flow.js) ----
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', 'ballistics.js'), 'utf8'), sandbox, { filename: 'ballistics.js' });
test('ballistics.direction is a unit vector: yaw 0 looks down -z, positive yaw turns to +x, loft raises it', () => {
  const ahead = Kit.ballistics.direction(0, 0);
  near(ahead.x, 0, 'x'); near(ahead.y, 0, 'y'); near(ahead.z, -1, 'z');
  const aim = Kit.ballistics.direction(0.4, 0.7);
  near(Math.hypot(aim.x, aim.y, aim.z), 1, 'unit length');
  assert.ok(aim.x > 0 && aim.y > 0 && aim.z < 0, 'right, up and away');
  near(Kit.ballistics.direction(1, Math.PI / 2).y, 1, 'straight up');
});
test('ballistics.trace matches the semi-implicit integrator in closed form and stops at the first blocked point', () => {
  const step = 1 / 60, gravity = -20, launch = { origin: { x: 1, y: 2, z: 3 }, velocity: { x: 3, y: 8, z: -12 }, acceleration: { x: 0.5, y: gravity, z: 0 }, step };
  const free = Kit.ballistics.trace({ ...launch, maxSteps: 30 });
  assert.strictEqual(free.points.length, 30); assert.strictEqual(free.isBlocked, false); assert.strictEqual(free.end, free.points[29]);
  // After n velocity-first steps: position = origin + v*n*h + a*h*h*n(n+1)/2 (explicit Euler would give n(n-1)/2).
  const n = 30, drop = (step * step * n * (n + 1)) / 2;
  near(free.end.y, 2 + 8 * n * step + gravity * drop, 'height'); near(free.end.x, 1 + 3 * n * step + 0.5 * drop, 'wind drift'); near(free.end.z, 3 - 12 * n * step, 'range');
  const landed = Kit.ballistics.trace({ ...launch, maxSteps: 600, stopWhen: (point) => point.y < 0 });
  assert.ok(landed.isBlocked && landed.end.y < 0, 'ends on the blocked point');
  assert.ok(landed.points.every((point) => point.y >= 0), 'no free point is inside the obstacle');
  assert.ok(landed.points.length < 600, 'stopped early');
  const walled = Kit.ballistics.trace({ ...launch, stopWhen: () => true });
  assert.strictEqual(walled.points.length, 0); assert.ok(walled.isBlocked);
  near(Kit.ballistics.trace({ origin: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, maxSteps: 1, step: 1 }).end.y, -20, 'default gravity is -20');
});
test('ballistics.sphereTouchesBox grows the box by the radius on every side', () => {
  const box = { min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 2, z: 1 } }, touches = Kit.ballistics.sphereTouchesBox;
  assert.ok(touches({ x: 0, y: 1, z: 0 }, 0.1, box), 'centre inside');
  assert.ok(touches({ x: 1.4, y: 1, z: 0 }, 0.5, box), 'overlaps a face');
  assert.ok(!touches({ x: 1.6, y: 1, z: 0 }, 0.5, box), 'clear of the face');
  assert.ok(!touches({ x: 0, y: -0.6, z: 0 }, 0.5, box), 'clear below');
  assert.ok(!touches({ x: 0, y: 1, z: 1.5 }, 0.5, box), 'exactly touching is not overlapping');
});
test('ballistics.blastKick pushes away with linear falloff, lifts, and ignores anything out of reach', () => {
  const centre = { x: 1, y: 1, z: 1 }, blast = { radius: 4, kick: 10 };
  assert.strictEqual(Kit.ballistics.blastKick(centre, { x: 5, y: 1, z: 1 }, blast), null, 'at the edge');
  assert.strictEqual(Kit.ballistics.blastKick(centre, { x: 1, y: 9, z: 1 }, blast), null, 'beyond');
  const half = Kit.ballistics.blastKick(centre, { x: 1, y: 1, z: -1 }, blast);
  near(half.z, -5, 'half strength, away from the centre'); near(half.x, 0, 'no sideways'); near(half.y, 0, 'no lift by default');
  const lifted = Kit.ballistics.blastKick(centre, { x: 3, y: 1, z: 1 }, { ...blast, lift: 0.3 });
  near(lifted.x, 5, 'push'); near(lifted.y, 1.5, 'lift is a share of the falloff-scaled kick');
  const dead = Kit.ballistics.blastKick(centre, centre, blast);
  near(dead.y, 10, 'dead centre goes straight up at full kick'); near(dead.x, 0, 'finite');
});
test('envelope rises while held, relaxes afterwards, and snaps with an infinite rise', () => {
  const push = Kit.envelope({ rise: 7, fall: 7 });
  near(push.update(0.1), 0, 'rests at zero until fired');
  push.fire(1, 0.5);
  const early = push.update(0.1), later = push.update(0.3);
  assert.ok(early > 0 && later > early && later < 1, 'approaches the peak during the hold');
  push.update(0.2); // hold runs out during this step
  const peakValue = push.value, released = push.update(0.1);
  assert.ok(released < peakValue && push.update(0.1) < released, 'falls once the hold is over');
  for (let i = 0; i < 100; i++) push.update(0.1);
  assert.ok(push.value >= 0 && push.value < 1e-6, 'settles at zero without overshooting');
  const kick = Kit.envelope({ rise: Infinity, fall: 6 });
  kick.fire(5);
  near(kick.value, 5, 'snaps to the peak on fire');
  near(kick.update(0), 5, 'a zero-length frame changes nothing (and is not NaN)');
  assert.ok(kick.update(0.1) < 5 && kick.value > 0, 'then decays');
});

// ---- span + blend (kit/span.js, kit/blend.js) ----
for (const f of ['span', 'blend']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', f + '.js'), 'utf8'), sandbox, { filename: f + '.js' });
test('span.overlap returns the shared part and null when spans only touch or miss', () => {
  const shared = Kit.span.overlap({ center: 0, size: 4 }, { center: 3, size: 4 });
  near(shared.center, 1.5, 'centre'); near(shared.size, 1, 'size');
  near(Kit.span.overlap({ center: 0, size: 10 }, { center: 1, size: 2 }).size, 2, 'a contained span is returned whole');
  assert.strictEqual(Kit.span.overlap({ center: 0, size: 2 }, { center: 2, size: 2 }), null, 'touching ends');
  assert.strictEqual(Kit.span.overlap({ center: 0, size: 2 }, { center: 9, size: 2 }), null, 'apart');
});
test('span.slice cuts the overhang on the side the piece came from', () => {
  const base = { center: 10, size: 4 };
  const high = Kit.span.slice({ center: 11, size: 4 }, base);
  near(high.kept.center, 10.5, 'kept centre'); near(high.kept.size, 3, 'kept size'); near(high.keptFraction, 0.75, 'fraction');
  assert.strictEqual(high.cuts.length, 1); assert.strictEqual(high.cuts[0].side, 1);
  near(high.cuts[0].center, 12.5, 'cut centre'); near(high.cuts[0].size, 1, 'cut size');
  const low = Kit.span.slice({ center: 9.5, size: 4 }, base);
  assert.strictEqual(low.cuts[0].side, -1); near(low.cuts[0].center, 7.75, 'low cut centre'); near(low.kept.size + low.cuts[0].size, 4, 'nothing is lost');
  assert.strictEqual(high.isPerfect || high.isMiss || low.isPerfect || low.isMiss, false);
});
test('span.slice forgives within the tolerance, trims both ends of a wider piece outside it, and reports misses', () => {
  const base = { center: 0, size: 4 };
  const snapped = Kit.span.slice({ center: 0.2, size: 5 }, base, { tolerance: 0.2 });
  assert.strictEqual(snapped.isPerfect, true); near(snapped.kept.center, 0, 'snaps to the base centre'); near(snapped.kept.size, 5, 'keeps its own width');
  assert.strictEqual(snapped.cuts.length, 0);
  const wide = Kit.span.slice({ center: 0.21, size: 5 }, base, { tolerance: 0.2 });
  assert.strictEqual(wide.isPerfect, false); near(wide.kept.size, 4, 'trimmed to the base');
  assert.strictEqual(wide.cuts.map((cut) => cut.side).join(), '-1,1', 'low side first'); near(wide.cuts[0].size, 0.29, 'low overhang'); near(wide.cuts[1].size, 0.71, 'high overhang');
  const miss = Kit.span.slice({ center: -4.5, size: 4 }, base);
  assert.strictEqual(miss.isMiss, true); assert.strictEqual(miss.kept, null); assert.strictEqual(miss.cuts[0].side, -1); near(miss.cuts[0].size, 4, 'the whole piece falls');
  assert.strictEqual(Kit.span.slice({ center: 3.97, size: 4 }, base, { minKeep: 0.05 }).isMiss, true, 'a sliver is a miss');
  assert.strictEqual(Kit.span.slice({ center: 3.9, size: 4 }, base, { minKeep: 0.05 }).isMiss, false, 'just over the sliver size lands');
});
test('span.wrap folds negatives into the period', () => {
  near(Kit.span.wrap(50, 48), 2, 'above'); near(Kit.span.wrap(-2, 48), 46, 'below'); near(Kit.span.wrap(48, 48), 0, 'exact period');
});
test('blend.hex mixes each channel on its own and clamps the amount', () => {
  assert.strictEqual(Kit.blend.hex(0x000000, 0xffffff, 0.5), 0x808080);
  assert.strictEqual(Kit.blend.hex(0xff0000, 0x0000ff, 0.5), 0x800080, 'red does not leak into green');
  assert.strictEqual(Kit.blend.hex(0x123456, 0xabcdef, 0), 0x123456); assert.strictEqual(Kit.blend.hex(0x123456, 0xabcdef, 1), 0xabcdef);
  assert.strictEqual(Kit.blend.hex(0x123456, 0xabcdef, 7), 0xabcdef, 'clamped above'); assert.strictEqual(Kit.blend.hex(0x123456, 0xabcdef, -1), 0x123456, 'clamped below');
});
test('blend.hsl hits the primaries, greys and wraps the hue', () => {
  assert.strictEqual(Kit.blend.hsl(0, 1, 0.5), 0xff0000); assert.strictEqual(Kit.blend.hsl(1 / 3, 1, 0.5), 0x00ff00); assert.strictEqual(Kit.blend.hsl(2 / 3, 1, 0.5), 0x0000ff);
  assert.strictEqual(Kit.blend.hsl(0.4, 0, 0.5), 0x808080, 'no saturation is grey'); assert.strictEqual(Kit.blend.hsl(1, 1, 0.5), 0xff0000, 'a full turn is red again');
  assert.strictEqual(Kit.blend.hsl(-1 / 3, 1, 0.5), 0x0000ff, 'negative hues wrap'); assert.strictEqual(Kit.blend.hsl(0.2, 1, 1), 0xffffff, 'full lightness is white');
});
test('blend.rows interpolates numbers, mixes named colours and keeps the nearer label', () => {
  const dusk = { id: 'dusk', sky: 0x000000, stars: 0, from: 0 }, night = { id: 'night', sky: 0xffffff, stars: 1, from: 10 };
  const early = Kit.blend.rows(dusk, night, 0.25, { colors: ['sky'] });
  assert.strictEqual(early.sky, 0x404040, 'colour field is mixed per channel, not as one number'); near(early.stars, 0.25, 'number'); assert.strictEqual(early.id, 'dusk');
  assert.strictEqual(Kit.blend.rows(dusk, night, 0.75).id, 'night'); near(Kit.blend.rows(dusk, night, 0.5).sky, 0x7fffff + 0.5, 'an unnamed colour is just a number');
});
test('blend.position is flat inside a row and ramps over the span; blend.along composes it with rows', () => {
  const zones = [{ id: 'a', from: 0, light: 1 }, { id: 'b', from: 10, light: 3 }, { id: 'c', from: 20, light: 7 }];
  const at = Kit.blend.position(zones, { span: 4 });
  near(at(-3), 0, 'before the table'); near(at(9.9), 0, 'flat inside the first row'); near(at(12), 0.5, 'half way through the change');
  near(at(14), 1, 'change complete'); near(at(19), 1, 'flat again'); near(at(99), 2, 'clamped to the last row');
  const linear = Kit.blend.along(zones, { span: 4, ease: (amount) => amount });
  near(linear(11).light, 1.5, 'quarter of the way from 1 to 3'); near(linear(99).light, 7, 'last row'); assert.strictEqual(linear(5).id, 'a');
  near(Kit.blend.along(zones, { span: 4 })(11).light, 1 + 2 * Kit.blend.smooth(0.25), 'default ease is smoothstep');
});

const atest = runner.later;
atest('net: peers converge, last writer wins, deletes propagate', async () => {
  const hub = Kit.net.loopback(); const a = Kit.net.session(hub.join('a')), b = Kit.net.session(hub.join('b'));
  const heard = []; b.on('token/', (k, v, from) => heard.push(k + '=' + JSON.stringify(v) + '@' + from.peer));
  a.set('token/1', { x: 1 }); b.set('token/1', { x: 2 }); a.set('scene', 'cave'); drain(a, b);
  assert.strictEqual(JSON.stringify(a.get('token/1')), JSON.stringify(b.get('token/1')), 'same value on both');
  assert.strictEqual(b.get('scene'), 'cave'); assert.ok(heard.includes('token/1={"x":1}@a'));
  a.delete('scene'); drain(a, b); assert.strictEqual(b.has('scene'), false); assert.strictEqual(b.keys('token/').length, 1);
});
atest('net: late joiner gets a snapshot without a store', async () => {
  const hub = Kit.net.loopback(); const a = Kit.net.session(hub.join('a'));
  for (let i = 0; i < 30; i++) a.set('k' + i, i); drain(a);
  const c = Kit.net.session(hub.join('c')); await c.ready; drain(a, c);
  assert.strictEqual(c.keys().length, 30); assert.strictEqual(c.get('k29'), 29);
});
atest('net: durable store heals a lossy fast path and survives everyone leaving', async () => {
  let seed = 3; const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hub = Kit.net.loopback({ drop: 0.6, store: true, rng });
  const a = Kit.net.session(hub.join('a')), b = Kit.net.session(hub.join('b')); await a.ready; await b.ready;
  for (let i = 0; i < 40; i++) (i % 2 ? a : b).set('k' + (i % 10), i); drain(a, b); await settle();
  for (let i = 0; i < 10; i++) assert.strictEqual(a.get('k' + i), b.get('k' + i), 'k' + i);
  a.close(); b.close();
  const late = Kit.net.session(hub.join('late')); await late.ready; assert.strictEqual(late.get('k9'), 39);
});
atest('net: validate is enforced by every receiver, sender identity comes from the transport', async () => {
  const hub = Kit.net.loopback();
  const rule = (key, value, from) => !key.startsWith('map/') || from.by === 'gm';
  const gm = Kit.net.session(hub.join('p1', { by: 'gm' }), { validate: rule }), player = Kit.net.session(hub.join('p2', { by: 'sam' }), { validate: rule });
  player.set('map/wall', 'gone'); gm.set('map/door', 'open'); drain(gm, player);
  assert.strictEqual(gm.get('map/wall'), undefined, 'GM ignores a player map edit'); assert.strictEqual(player.get('map/door'), 'open');
});
atest('net: events, presence and the size guard', async () => {
  const hub = Kit.net.loopback(); const a = Kit.net.session(hub.join('a')), b = Kit.net.session(hub.join('b'));
  const got = []; b.onEvent('roll', (d, from) => got.push(d.total + from.peer)); a.onEvent('roll', (d, from) => got.push('self' + from.isMe));
  a.emit('roll', { total: 17 }); drain(a, b); assert.strictEqual(got.sort().join(), '17a,selftrue');
  let seen = []; b.onPeers((ps) => (seen = ps)); a.presence({ cursor: [1, 2] });
  assert.strictEqual(JSON.stringify(seen.find((p) => p.peer === 'a').presence.cursor), '[1,2]');
  assert.throws(() => a.set('big', 'x'.repeat(5000)), /too large/);
});
// ---- puzzle: beam tracer, shortest-solution search, level progress (kit/puzzle.js) ----
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', 'puzzle.js'), 'utf8'), sandbox, { filename: 'puzzle.js' });
{
  // Shared fixtures: one emitter character per heading, both mirror slants, both splitter slants, a filter, a wall and two targets.
  const LEGEND = {
    '/': { kind: 'mirror', slant: 0 }, '\\': { kind: 'mirror', slant: 1 }, '%': { kind: 'splitter', slant: 0 }, '&': { kind: 'splitter', slant: 1 },
    r: { kind: 'filter', color: 'red' }, '#': { kind: 'wall' }, '*': { kind: 'target', needs: null }, R: { kind: 'target', needs: 'red' },
    '>': { kind: 'lamp', dir: 0 }, v: { kind: 'lamp', dir: 1 }, '<': { kind: 'lamp', dir: 2 }, '^': { kind: 'lamp', dir: 3 },
  };
  const OPTICS = { mirror: Kit.beam.optics.mirror, splitter: Kit.beam.optics.splitter, filter: Kit.beam.optics.filter, wall: Kit.beam.optics.block, lamp: Kit.beam.optics.block };
  const lights = (cell, color) => !!cell && cell.kind === 'target' && (cell.needs === null || cell.needs === color);
  const shine = (rows) => {
    const grid = Kit.grid.parse(rows, LEGEND);
    const lamps = grid.find((cell) => !!cell && cell.kind === 'lamp').map(({ x, y, v }) => ({ x, y, dir: v.dir, color: 'white' }));
    return Kit.beam.trace(grid, lamps, { optics: OPTICS, lights });
  };
  const litCells = (result) => result.lit.map((cell) => `${cell.x},${cell.y}`).sort().join(' ');
  // Values built inside the vm sandbox have another realm's prototypes, so compare them by their JSON form.
  const same = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);
  const run = (segment) => `${segment.from.x},${segment.from.y}>${segment.to.x},${segment.to.y}`;

  test('beam.reflect: both slants turn all four headings, and reflecting twice restores the heading', () => {
    same([0, 1, 2, 3].map((dir) => Kit.beam.reflect(dir, 0)), [3, 2, 1, 0], '"/": east<->north, south<->west');
    same([0, 1, 2, 3].map((dir) => Kit.beam.reflect(dir, 1)), [1, 0, 3, 2], '"\\": east<->south, west<->north');
    [0, 1].forEach((slant) => [0, 1, 2, 3].forEach((dir) => assert.strictEqual(Kit.beam.reflect(Kit.beam.reflect(dir, slant), slant), dir)));
  });
  test('beam.trace: mirrors bend the beam, targets are transparent, runs report start, length and leaving', () => {
    const result = shine(['>.*\\', '....', '*../']);
    same(result.segments.map(run), ['0,0>3,0', '3,0>3,2', '3,2>0,2'], 'east, down the "\\" mirror, west off the "/" mirror');
    same(result.segments.map((segment) => [segment.start, segment.length, segment.leaves]), [[0, 3, false], [3, 2, false], [5, 3, true]]);
    assert.strictEqual(litCells(result), '0,2 2,0', 'the target in mid-run and the one on the last cell both light');
    same(result.lit.map((cell) => cell.distance).sort(), [2, 8], 'distance counts cells from the lamp');
    assert.strictEqual(shine(['>.*/']).segments[1].length, 0, 'a mirror on the top row sends the beam straight off: a zero-length run');
  });
  test('beam.trace: walls absorb, and nothing behind them lights', () => {
    const result = shine(['>.#*']);
    same(result.segments.map(run), ['0,0>2,0']); assert.strictEqual(result.segments[0].leaves, false); assert.strictEqual(result.lit.length, 0);
  });
  test('beam.trace: a splitter passes the beam on and reflects a copy', () => {
    const result = shine(['..*.', '>.%*', '..*.']);
    same(result.segments.map(run).sort(), ['0,1>2,1', '2,1>2,0', '2,1>3,1'], 'straight on east plus a branch north');
    assert.strictEqual(litCells(result), '2,0 3,1', 'the south target stays dark: a "/" splitter does not send eastbound light south');
    assert.strictEqual(litCells(shine(['..*.', '>.&*', '..*.'])), '2,2 3,1', 'the other slant lights the south one instead');
  });
  test('beam.trace: filters tint what passes; a coloured target needs its colour, a plain one takes any', () => {
    const result = shine(['>R*rR*']);
    assert.strictEqual(litCells(result), '2,0 4,0 5,0', 'the red target before the filter stays dark; the one after it and both plain ones light');
    same(result.segments.map((segment) => segment.color), ['white', 'red']);
    assert.strictEqual(result.lit.find((cell) => cell.x === 2).color, 'white', 'a cell is reported with the first light that lit it');
  });
  test('beam.trace: a closed loop of mirrors terminates and every run is reported once', () => {
    // The splitter feeds a ring of four mirrors; light circling the ring returns to the splitter forever.
    const result = shine(['./.\\', '>&.*', '.\\./']);
    assert.ok(result.segments.length <= 12, `finite: ${result.segments.length} runs`);
    assert.strictEqual(new Set(result.segments.map((segment) => run(segment) + segment.dir)).size, result.segments.length, 'no run is traced twice');
    assert.strictEqual(litCells(result), '3,1');
    const twoLamps = shine(['>.<']);
    same(twoLamps.segments.map(run), ['0,0>2,0', '2,0>0,0'], 'two lamps facing each other absorb each other');
  });
  test('search.shortest: fewest moves, already solved, unreachable and the explored limit', () => {
    const problem = { start: 1, keyOf: String, isGoal: (value) => value === 10, movesOf: (value) => (value > 40 ? [] : [{ move: '+1', state: value + 1 }, { move: 'x2', state: value * 2 }]) };
    same(Kit.search.shortest(problem).moves, ['+1', 'x2', '+1', 'x2'], '1 -> 2 -> 4 -> 5 -> 10');
    same(Kit.search.shortest({ ...problem, start: 10 }).moves, [], 'no moves when the start is the goal');
    assert.strictEqual(Kit.search.shortest({ ...problem, isGoal: (value) => value === -1 }), null, 'unreachable goal');
    assert.strictEqual(Kit.search.shortest({ ...problem, limit: 3 }), null, 'gives up at the limit instead of hanging');
  });
  test('levels: stars against par, unlock order, best score only improves, persistence', () => {
    same([3, 4, 5, 6, 7, 20].map((moves) => Kit.levels.rate(moves, 4)), [3, 3, 2, 2, 1, 1], 'par or better, within two, anything else');
    assert.strictEqual(Kit.levels.rate(5, 4, [0, 1, 3]), 3, 'custom slack gives four tiers');
    assert.strictEqual(Kit.levels.starText(2), '★★☆'); assert.strictEqual(Kit.levels.starText(0, 2), '☆☆');
    const save = mem(); const rows = [{ id: 'a', name: 'A', par: 2 }, { id: 'b', name: 'B', par: 5 }, { id: 'c', name: 'C', par: 1 }];
    const progress = Kit.levels(rows, { save }); let changes = 0; progress.on(() => changes++);
    same(rows.map((row) => progress.isUnlocked(row.id)), [true, false, false], 'only the first level starts open');
    assert.strictEqual(progress.firstOpen(), 'a'); assert.strictEqual(progress.stars('a'), 0); assert.strictEqual(progress.best('a'), null);
    same(progress.complete('a', 4), { stars: 2, isBest: true, newMedals: [] }); assert.strictEqual(progress.isUnlocked('b'), true); assert.strictEqual(progress.isUnlocked('c'), false);
    same(progress.complete('a', 9), { stars: 1, isBest: false, newMedals: [] }, 'a worse replay reports its own stars');
    assert.strictEqual(progress.best('a'), 4, 'but does not overwrite the record'); assert.strictEqual(progress.stars('a'), 2);
    progress.complete('a', 2); assert.strictEqual(progress.stars('a'), 3); assert.strictEqual(changes, 2, 'listeners hear records only');
    const reloaded = Kit.levels(rows, { save }); assert.strictEqual(reloaded.best('a'), 2, 'reload'); assert.strictEqual(reloaded.firstOpen(), 'b');
    reloaded.complete('b', 5); reloaded.complete('c', 1); assert.strictEqual(reloaded.totalStars(), 9); assert.strictEqual(reloaded.firstOpen(), 'c', 'all done: stay on the last');
    assert.throws(() => progress.complete('zz', 1), /no row/);
  });
  test('beam.trace: passes report every colour through a target; one-way glass passes one heading only', () => {
    // Two lamps cross at the target: white along the row, red (through the filter) down the column.
    const crossing = Kit.grid.parse(['.v.', '.r.', '>*.'], LEGEND);
    const result = Kit.beam.trace(crossing, [{ x: 0, y: 2, dir: 0, color: 'white' }, { x: 1, y: 0, dir: 1, color: 'white' }], { optics: OPTICS, lights: (cell) => !!cell && cell.kind === 'target' });
    same([...result.passes].map((pass) => pass.color).sort(), ['red', 'white'], 'both colours are reported for the one cell');
    assert.strictEqual(result.lit.length, 1, 'while lit still lists the cell once');
    const gate = { optics: { glass: Kit.beam.optics.oneWay }, lights: (cell) => cell === 'goal' };
    const row = Kit.grid.parse(['.g.T'], { g: { kind: 'glass', dir: 0 }, T: 'goal' }, {});
    assert.strictEqual(Kit.beam.trace(row, [{ x: 0, y: 0, dir: 0, color: 1 }], { ...gate, kindOf: (cell) => cell && cell.kind }).lit.length, 1, 'eastbound light passes east-facing glass');
    const blocked = Kit.beam.trace(row, [{ x: 2, y: 0, dir: 2, color: 1 }], gate);
    same([...blocked.segments].map(run), ['2,0>1,0'], 'westbound light stops at it');
  });
  test('search.difficulty and search.generate: first accepted candidate, hardest fallback, nothing unsolvable', () => {
    assert.strictEqual(Kit.search.difficulty({ moves: ['a', 'b', 'c'], explored: 64 }), 9);
    // Candidates are target numbers for the +1 / x2 puzzle; attempt n proposes n, and -1 is unreachable.
    const solveFor = (target) => Kit.search.shortest({ start: 1, keyOf: String, isGoal: (value) => value === target, movesOf: (value) => (value > 40 ? [] : [{ move: '+1', state: value + 1 }, { move: 'x2', state: value * 2 }]) });
    const proposed = [];
    const found = Kit.search.generate({ propose: (attempt) => (proposed.push(attempt), attempt === 2 ? null : attempt), solve: solveFor, accept: (solution) => solution.moves.length >= 3 });
    assert.strictEqual(found.puzzle, 5, '5 is the first target needing three moves (1 -> 2 -> 4 -> 5)'); assert.strictEqual(found.isAccepted, true);
    same(proposed, [0, 1, 2, 3, 4, 5], 'stops proposing once one is accepted; a null proposal is skipped');
    const fallback = Kit.search.generate({ propose: (attempt) => attempt + 1, solve: solveFor, accept: () => false, attempts: 7 });
    assert.strictEqual(fallback.isAccepted, false); assert.strictEqual(fallback.puzzle, 7, 'the hardest solvable candidate seen (1 -> 2 -> 3 -> 6 -> 7)');
    assert.strictEqual(Kit.search.generate({ propose: () => -1, solve: solveFor, attempts: 3 }), null, 'never returns an unsolved puzzle');
    assert.strictEqual(Kit.search.generate({ propose: () => 1, solve: solveFor, accept: () => true, attempts: 2 }), null, 'an already-solved candidate is never a puzzle, even as a fallback');
    assert.strictEqual(Kit.search.generate({ propose: () => 2, solve: solveFor }).isAccepted, true, 'by default any candidate that needs a move is accepted');
  });
  test('levels: medals accumulate across attempts and persist; dayNumber is a UTC day count', () => {
    const save = mem(); const progress = Kit.levels([{ id: 'a', name: 'A', par: 2 }], { save });
    same(progress.complete('a', 5, ['tidy']).newMedals, ['tidy']); same(progress.complete('a', 6, ['tidy', 'spare']).newMedals, ['spare'], 'only medals not held before are new');
    same(progress.medals('a'), ['tidy', 'spare']); assert.strictEqual(progress.best('a'), 5, 'a worse score can still earn a medal without touching the record');
    same(Kit.levels([{ id: 'a', name: 'A', par: 2 }], { save }).medals('a'), ['tidy', 'spare'], 'reload');
    same(progress.complete('a', 9).newMedals, [], 'medals are optional');
    assert.strictEqual(Kit.levels.dayNumber(0), 0); assert.strictEqual(Kit.levels.dayNumber(86400000 - 1), 0); assert.strictEqual(Kit.levels.dayNumber(86400000 * 3 + 5), 3);
  });
}
// ---- music, placement, bodies (kit/music.js, kit/place.js, kit/bodies.js; bodies run against the real cannon.js) ----
const loadKitFile = (relativePath) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8'), sandbox, { filename: path.basename(relativePath) });
['kit/music.js', 'kit/place.js', 'vendor/cannon.min.js', 'kit/physics.js', 'kit/bodies.js'].forEach(loadKitFile);
// ---- loadout (kit/loadout.js) and physics surfaces (kit/physics.js, against the real cannon.js) ----
loadKitFile('kit/loadout.js');
test('loadout: swaps are charged against the budget, a refused swap changes nothing, cycle skips what does not fit', () => {
  const cost = { heavy: 1, splitter: 2, bomb: 3 };
  const loadout = Kit.loadout({ slots: 3, budget: 5, costOf: (id) => cost[id], initial: ['heavy', 'heavy', 'heavy'] });
  assert.strictEqual(loadout.spent(), 3); assert.strictEqual(loadout.left(), 2);
  assert.strictEqual(loadout.place(0, 'bomb'), true, '3 + 1 + 1 fits exactly');
  assert.strictEqual(loadout.place(1, 'splitter'), false, '3 + 2 + 1 is over budget');
  assert.strictEqual(loadout.picks().join(), 'bomb,heavy,heavy', 'a refused swap leaves the slot alone');
  assert.strictEqual(loadout.cycle(1, ['heavy', 'splitter', 'bomb']), 'heavy', 'nothing dearer fits, so the pick stays');
  assert.strictEqual(loadout.place(0, 'splitter'), true, 'a cheaper swap always fits');
  assert.strictEqual(loadout.cycle(1, ['heavy', 'splitter', 'bomb']), 'splitter', 'cycle takes the next id that fits');
  assert.strictEqual(loadout.cycle(1, ['heavy', 'splitter', 'bomb']), 'heavy', 'and wraps past the bomb it cannot afford');
  assert.strictEqual(loadout.place(2, null), true); assert.strictEqual(loadout.filled().join(), 'splitter,heavy', 'empty slots are skipped');
  assert.strictEqual(loadout.place(3, 'heavy'), false, 'no such slot'); assert.strictEqual(loadout.cycle(-1, ['heavy']), null);
});
test('loadout: reports changes and refuses impossible setups with the cause', () => {
  const seen = [];
  const loadout = Kit.loadout({ slots: 2, budget: 2, costOf: () => 1 });
  loadout.on((change) => seen.push(change.slot + ':' + change.id));
  loadout.place(1, 'a'); loadout.place(1, 'a'); loadout.place(5, 'a');
  assert.strictEqual(seen.join(), '1:a,1:a', 'only placements that happened are announced');
  assert.throws(() => Kit.loadout({ slots: 2, budget: 1, costOf: () => 1, initial: ['a', 'a'] }), /cost 2 but the budget is 1/);
  assert.throws(() => Kit.loadout({ slots: 0, budget: 1, costOf: () => 1 }), /positive whole number/);
  assert.throws(() => Kit.loadout({ slots: 1, budget: 1 }), /costOf/);
});
test('physics surfaces: a declared pair bounces, an undeclared pair keeps the world default', () => {
  const reboundHeight = (floorSurface) => {
    const phys = Kit.physics({ gravity: -10, restitution: 0 });
    const floorBody = phys.floor(0), ball = phys.sphere(null, 0.5, { mass: 1, at: [0, 3, 0] });
    phys.surface(ball, 'ball'); phys.surface(floorBody, floorSurface);
    phys.contact('ball', 'bumper', { restitution: 0.8 });
    let hasLanded = false, peak = 0;
    for (let frame = 0; frame < 240; frame++) {
      phys.step(1 / 60);
      if (ball.velocity.y > 0) hasLanded = true;
      if (hasLanded) peak = Math.max(peak, ball.position.y);
    }
    return peak;
  };
  assert.ok(reboundHeight('bumper') > 1.5, 'springs back most of the way from a 2.5 unit drop');
  assert.ok(reboundHeight('plain') < 0.7, 'no declared pair: the ball stays down (resting height is 0.5)');
});

test('music: note names, tuning and labels', () => {
  assert.strictEqual(Kit.music.noteToMidi('A4'), 69); assert.strictEqual(Kit.music.noteToMidi('C4'), 60);
  assert.strictEqual(Kit.music.noteToMidi('C#5'), 73); assert.strictEqual(Kit.music.noteToMidi('Bb3'), 58, 'flat');
  assert.strictEqual(Kit.music.noteToMidi('c-1'), 0, 'lower case and negative octave');
  near(Kit.music.noteToFreq('A4'), 440, 'concert pitch'); near(Kit.music.noteToFreq('A5'), 880, 'octave doubles');
  assert.ok(Math.abs(Kit.music.noteToFreq('C4') - 261.6256) < 1e-3, 'middle C');
  assert.strictEqual(Kit.music.midiToNote(61), 'C#4'); assert.strictEqual(Kit.music.midiToNote(0), 'C-1');
  assert.throws(() => Kit.music.noteToMidi('H2'), /not a note name/); assert.throws(() => Kit.music.noteToMidi('A'), /not a note name/);
});
test('music: scale degrees wrap into higher and lower octaves', () => {
  const chime = Kit.music.scale('C4', 'pentatonic');
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6].map(chime.noteName), ['C4', 'D4', 'E4', 'G4', 'A4', 'C5', 'D5']);
  assert.strictEqual(chime.noteName(-1), 'A3', 'negative degree descends'); assert.strictEqual(chime.midi(-5), 48, 'a full octave down');
  near(chime(5), 2 * chime(0), 'degree one octave up doubles the frequency');
  assert.strictEqual(Kit.music.scale(57, [0, 7]).noteName(3), 'E5', 'custom intervals and a MIDI root');
  assert.throws(() => Kit.music.scale('C4', 'nope'), /unknown scale/);
});
test('placement: a drag resolves to place, move, remove, tap or cancel', () => {
  // A 3x2 board in point space (cells are unit squares from the origin); the tray is the strip y >= 5.
  const board = new Map([['1,0', { kind: 'ramp' }]]);
  const keyOf = (cell) => cell.x + ',' + cell.y;
  const drag = Kit.placement({
    cellAt: (point) => (point.x >= 0 && point.x < 3 && point.y >= 0 && point.y < 2 ? { x: Math.floor(point.x), y: Math.floor(point.y) } : null),
    trayKindAt: (point) => (point.y >= 5 ? 'bell' : null),
    pieceAt: (cell) => board.get(keyOf(cell)),
    canPlace: (kind, cell) => !(kind === 'bell' && cell.y === 1), // bells are barred from the bottom row
    tapSlop: 0.2,
  });
  const gesture = (from, to) => (drag.begin(from), drag.move(to), drag.end(to));
  assert.strictEqual(drag.begin({ x: 9, y: 0.5 }), null, 'press on nothing holds nothing'); assert.strictEqual(drag.end({ x: 0.5, y: 0.5 }), null);
  const placed = gesture({ x: 0.5, y: 5.5 }, { x: 2.5, y: 0.5 });
  assert.strictEqual(placed.type, 'place'); assert.deepStrictEqual(placed.cell, { x: 2, y: 0 }); assert.strictEqual(placed.held.kind, 'bell');
  assert.strictEqual(gesture({ x: 0.5, y: 5.5 }, { x: 1.5, y: 0.5 }).type, 'cancel', 'occupied cell refuses a tray piece');
  assert.strictEqual(gesture({ x: 0.5, y: 5.5 }, { x: 0.5, y: 1.5 }).type, 'cancel', 'canPlace rule refuses');
  assert.strictEqual(gesture({ x: 0.5, y: 5.5 }, { x: 7, y: 3 }).type, 'cancel', 'tray piece dropped off the board');
  const tapped = gesture({ x: 1.5, y: 0.5 }, { x: 1.55, y: 0.5 });
  assert.strictEqual(tapped.type, 'tap'); assert.deepStrictEqual(tapped.cell, { x: 1, y: 0 });
  const moved = gesture({ x: 1.5, y: 0.5 }, { x: 0.5, y: 1.5 });
  assert.strictEqual(moved.type, 'move'); assert.deepStrictEqual(moved.held.from, { x: 1, y: 0 }); assert.deepStrictEqual(moved.cell, { x: 0, y: 1 });
  assert.strictEqual(gesture({ x: 1.5, y: 0.5 }, { x: 1.5, y: -3 }).type, 'remove', 'board piece dragged off the board');
  drag.begin({ x: 1.5, y: 0.5 }); drag.move({ x: 2.5, y: 1.5 });
  assert.strictEqual(drag.end({ x: 1.5, y: 0.5 }).type, 'cancel', 'dragged away and back is not a tap');
  assert.strictEqual(drag.begin({ x: 1.5, y: 0.5 }).source, 'board'); assert.strictEqual(drag.move({ x: 2.4, y: 0.5 }).isValid, true);
  drag.cancel(); assert.strictEqual(drag.held, null); assert.strictEqual(drag.move({ x: 0, y: 0 }), null);
});
test('placement: canLift pins level pieces in place while their cell stays occupied', () => {
  const pinned = { kind: 'wall', fixed: true }, loose = { kind: 'ramp' };
  const cells = new Map([['0,0', pinned], ['1,0', loose]]);
  const drag = Kit.placement({
    cellAt: (point) => (point.y < 1 && point.x >= 0 && point.x < 3 ? { x: Math.floor(point.x), y: 0 } : null),
    trayKindAt: (point) => (point.y >= 5 ? 'bell' : null),
    pieceAt: (cell) => cells.get(cell.x + ',' + cell.y),
    canLift: (piece) => !piece.fixed,
  });
  assert.strictEqual(drag.begin({ x: 0.5, y: 0.5 }), null, 'a pinned piece cannot be picked up'); assert.strictEqual(drag.end({ x: 2.5, y: 0.5 }), null);
  assert.strictEqual(drag.begin({ x: 1.5, y: 0.5 }).piece, loose, 'a loose piece still can');
  assert.strictEqual(drag.end({ x: 0.5, y: 0.5 }).type, 'cancel', 'and cannot be dropped onto the pinned one');
  drag.begin({ x: 0.5, y: 5.5 }); assert.strictEqual(drag.end({ x: 0.5, y: 0.5 }).type, 'cancel', 'nor can a tray piece');
});
const simulate = (phys, seconds) => { for (let step = 0; step < seconds * 60; step++) phys.step(1 / 60); };
test('bodies: a ball rolls down a tilted compound ramp, stays in its plane and never tunnels', () => {
  const phys = Kit.physics({ gravity: -20 });
  // The plank is thinner than the ball's fall per step would be without the speed cap: 30 units of drop reaches ~35 u/s.
  const ramp = Kit.physics.compound(phys, null, [{ box: [6, 0.3, 1] }], { at: [0, 0, 0], angle: -0.3 });
  const ball = phys.sphere(null, 0.25, { at: [-1, 30, 0.4] });
  const rules = Kit.physics.stepRules(phys, [Kit.physics.keepInPlane('z'), Kit.physics.limitSpeed(14)]);
  rules.add(ball); ball.allowSleep = false; ball.velocity.z = 3;
  let fastest = 0, lowestOverRamp = Infinity;
  for (let step = 0; step < 240; step++) {
    phys.step(1 / 60);
    fastest = Math.max(fastest, ball.velocity.norm());
    if (Math.abs(ball.position.x) < 2) lowestOverRamp = Math.min(lowestOverRamp, ball.position.y - Math.tan(-0.3) * ball.position.x);
  }
  assert.strictEqual(ramp.type, sandbox.CANNON.Body.STATIC); near(ball.position.z, 0.4, 'held in its starting plane'); near(ball.velocity.z, 0, 'no drift speed');
  assert.ok(fastest <= 14 + 1e-6, 'speed capped, saw ' + fastest); assert.ok(lowestOverRamp > 0, 'ball stayed above the plank, lowest ' + lowestOverRamp);
  assert.ok(ball.position.x > 1, 'rolled downhill to +x, at ' + ball.position.x);
});
test('bodies: surfaces give each kind of ball its own bounce off the scenery', () => {
  const phys = Kit.physics({ gravity: -20, restitution: 0.3 });
  const surfaces = Kit.physics.surfaces(phys, { rubber: { friction: 0.5, restitution: 0.85 }, steel: { friction: 0.2, restitution: 0.05 } });
  surfaces.scenery(Kit.physics.compound(phys, null, [{ box: [20, 1, 2] }], { at: [0, -0.5, 0] }));
  const drop = (name, x) => { const ball = phys.sphere(null, 0.25, { at: [x, 3, 0] }); ball.allowSleep = false; return name ? surfaces.assign(ball, name) : ball; };
  const rubber = drop('rubber', -3), steel = drop('steel', 0), plain = drop(null, 3);
  const peaks = new Map([[rubber, 0], [steel, 0], [plain, 0]]);
  for (let step = 0; step < 150; step++) {
    phys.step(1 / 60);
    // Rebound height: the highest point reached after the first bounce (all three land on step 31 or 32).
    if (step > 40) peaks.forEach((peak, ball) => peaks.set(ball, Math.max(peak, ball.position.y)));
  }
  assert.ok(peaks.get(rubber) > 1.5, 'rubber rebounds high: ' + peaks.get(rubber)); assert.ok(peaks.get(steel) < 0.35, 'steel barely leaves the floor: ' + peaks.get(steel));
  assert.ok(peaks.get(plain) > peaks.get(steel) && peaks.get(plain) < peaks.get(rubber), 'a body with no surface keeps the world default');
  assert.throws(() => surfaces.assign(plain, 'felt'), /no surface "felt"/);
});
test('bodies: spin makes a kinematic paddle that turns and shoves', () => {
  const phys = Kit.physics({ gravity: 0 });
  const paddle = Kit.physics.compound(phys, null, [{ box: [2, 0.2, 1] }, { box: [0.2, 2, 1] }], { spin: Math.PI });
  const ball = phys.sphere(null, 0.25, { at: [0.8, 0.5, 0] }); ball.allowSleep = false;
  simulate(phys, 0.5);
  assert.strictEqual(paddle.type, sandbox.CANNON.Body.KINEMATIC); near(paddle.position.x, 0, 'turns in place');
  assert.ok(Math.abs(Math.abs(paddle.quaternion.z) - Math.SQRT1_2) < 0.02, 'a quarter turn in half a second, z = ' + paddle.quaternion.z);
  assert.ok(ball.velocity.norm() > 0.5, 'the arm pushed the resting ball');
  assert.throws(() => Kit.physics.compound(phys, null, [{ cone: 1 }]), /needs `box/);
});
atest('bodies: layers filter contacts, sensors report without pushing, retire is safe inside a callback', async () => {
  const layers = Kit.physics.layers(['marble', 'part', 'ghost']);
  assert.strictEqual(layers.bit('part'), 2); assert.strictEqual(layers.mask(['marble', 'ghost']), 5); assert.throws(() => layers.bit('wall'), /no layer/);
  const phys = Kit.physics({ gravity: -20 });
  const shelf = layers.assign(Kit.physics.compound(phys, null, [{ box: [20, 0.4, 1] }], { at: [0, 0, 0] }), 'part', ['marble']);
  const marble = layers.assign(phys.sphere(null, 0.25, { at: [-2, 1, 0] }), 'marble', ['part']);
  const ghost = layers.assign(phys.sphere(null, 0.25, { at: [2, 1, 0] }), 'ghost', []);
  const gate = Kit.physics.sensor(layers.assign(Kit.physics.compound(phys, null, [{ disc: 0.4 }], { at: [-2, 3, 0] }), 'part', ['marble']));
  const faller = layers.assign(phys.sphere(null, 0.25, { at: [-2, 4.2, 0] }), 'marble', ['part']);
  let gateHits = 0, shelfHits = 0;
  phys.onHit(gate, () => gateHits++);
  phys.onHit(shelf, (speed, other) => { shelfHits++; if (other === faller) Kit.physics.retire(phys, faller); });
  [marble, ghost, faller].forEach((body) => (body.allowSleep = false));
  simulate(phys, 2); await Promise.resolve();
  assert.ok(marble.position.y > 0.3, 'marble rests on the shelf'); assert.ok(ghost.position.y < -5, 'unmasked body falls through');
  assert.strictEqual(gateHits, 1, 'sensor saw the faller once'); assert.ok(shelfHits >= 2, 'faller passed through the sensor and reached the shelf');
  assert.strictEqual(faller.world, null, 'retired body left the world'); assert.ok(!phys.world.bodies.includes(faller));
  const rules = Kit.physics.stepRules(phys, [Kit.physics.limitSpeed(1)]); rules.add(faller); rules.add(marble);
  simulate(phys, 0.1); assert.strictEqual(rules.size(), 1, 'rules forget bodies that left the world');
});
// ---- dice, sight, measure, net trust and the hosted-platform transport (kit/dice.js, sight.js, net-trust.js, net-claude.js) ----
Object.assign(sandbox, { setTimeout, clearTimeout }); // the platform transport debounces with timers
for (const file of ['tiling', 'dice', 'sight', 'net-trust', 'net-claude']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', file + '.js'), 'utf8'), sandbox, { filename: file + '.js' });
const { createFakePlatform } = require('./fake-claude.js');
/** A random source that replays fixed fractions, so a test can dictate every die face. */
const scriptedRandom = (fractions) => { let index = 0; return () => fractions[index++ % fractions.length]; };
const TOP_FACE = 0.999, BOTTOM_FACE = 0;
/** Shared by later test blocks too. Deep equality for values made inside the kit's sandbox, whose arrays have a different Array prototype than the test's. */
const same = (actual, expected, message) => assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected, message);

test('dice.parse normalises notation and names what is wrong with bad input', () => {
  assert.strictEqual(Kit.dice.parse('2d6+3').text, '2d6+3');
  assert.strictEqual(Kit.dice.parse(' D20 Advantage + 2 ').text, '2d20kh1+2');
  assert.strictEqual(Kit.dice.parse('d20 disadvantage').text, '2d20kl1', '"disadvantage" must not be read as "dis" + "advantage"');
  assert.strictEqual(Kit.dice.parse('4d6dl1').text, '4d6kh3', 'dropping the lowest is keeping the rest from the top');
  assert.strictEqual(Kit.dice.parse('4d6dh1-d%').text, '4d6kl3-1d100');
  assert.throws(() => Kit.dice.parse('2d6 3'), /cannot read/, 'a term without a sign must not be glued to the one before');
  assert.throws(() => Kit.dice.parse(''), /empty/);
  assert.throws(() => Kit.dice.parse('101d6'), /over the limit/);
  assert.throws(() => Kit.dice.parse('d0'), /at least one side/);
  assert.throws(() => Kit.dice.parse('4d6kh5'), /cannot keep/);
  assert.throws(() => Kit.dice.parse('d20 adv dis'), /only one/);
  assert.throws(() => Kit.dice.parse('2d6 adv'), /single die/);
  assert.throws(() => Kit.dice.parse('x'.repeat(200)), /longer than/);
  assert.throws(() => Kit.dice.parse(42), /must be text/);
});
test('dice.parse refuses notation that could not mean what it shows, naming the notation and the fix', () => {
  // Fudge dice have no top face to roll again on, so "!" on them was never rolled.
  assert.throws(() => Kit.dice.parse('4dF!'), /^Error: Kit\.dice: fudge dice cannot explode, so "4dF!" would roll as plain fudge dice; fix: write "4dF"$/);
  assert.throws(() => Kit.dice.parse('2d6+dF!kh1'), /"1dF!kh1".*fix: write "1dFkh1"/, 'the group at fault is named, in the spelling the kit shows');
  assert.strictEqual(Kit.dice.parse('4dF').text, '4dF', 'accept arm: fudge dice');
  assert.strictEqual(Kit.dice.parse('3d6!').text, '3d6!', 'accept arm: exploding numbered dice');
  // A group that keeps no dice always totals 0, however it is spelt.
  assert.throws(() => Kit.dice.parse('4d6kh0'), /^Error: Kit\.dice: "4d6kh0" keeps none of its 4 dice, so it would always total 0; fix: keep at least 1, or drop at most 3$/);
  for (const keepsNothing of ['4d6k0', '4d6kl0', '4d6dl4', '4d6d4', '4d6dh4', '2d6+4d6!kl0']) assert.throws(() => Kit.dice.parse(keepsNothing), /keeps none of its \d+ dice.*fix: keep at least 1/, keepsNothing);
  assert.throws(() => Kit.dice.parse('d20dl1'), /"1d20dl1" keeps none of its 1 die, so it would always total 0; fix: keep the die \(write "1d20"\)$/, 'a single die has nothing to drop');
  assert.throws(() => Kit.dice.parse('d6!kh0'), /fix: keep the die \(write "1d6!"\)$/);
  for (const [keepsSome, text] of [['4d6kh1', '4d6kh1'], ['4d6dl3', '4d6kh1'], ['4d6kl4', '4d6kl4'], ['4d6dh0', '4d6kl4'], ['d20kh1', '1d20kh1']]) assert.strictEqual(Kit.dice.parse(keepsSome).text, text, `accept arm: ${keepsSome}`);
});
test('dice.parse makes a plan that rolling leaves unchanged, advantage included', () => {
  for (const notation of ['d20 adv+2', 'd20 dis', '2d6+d8 adv', '4d6kh3-d4!']) {
    const plan = Kit.dice.parse(notation), before = JSON.stringify(plan);
    const first = Kit.dice.roll(plan, Kit.rng(5));
    Kit.dice.range(plan); Kit.dice.describe(first);
    assert.strictEqual(JSON.stringify(plan), before, `${notation}: the plan is the same after rolling`);
    same(Kit.dice.roll(plan, Kit.rng(5)), JSON.parse(JSON.stringify(first)), `${notation}: and rolls the same again`);
  }
  // Advantage lands on the first single die and leaves every other group as written.
  same(Kit.dice.parse('2d6+d8 adv').terms.map((term) => [term.count, term.sides, term.keep]), [[2, 6, null], [2, 8, { highest: true, count: 1 }]]);
  assert.strictEqual(Kit.dice.parse('d20 adv').text, '2d20kh1'); assert.strictEqual(Kit.dice.parse('d20 dis+d4').text, '2d20kl1+1d4');
});
test('dice.roll lists every die, keeps the right ones and is repeatable from a seed', () => {
  const first = Kit.dice.roll('4d6kh3+2', Kit.rng(11)), second = Kit.dice.roll('4d6kh3+2', Kit.rng(11));
  same(first, JSON.parse(JSON.stringify(second)), 'same seed, same roll');
  const values = first.dice.map((die) => die.value), dropped = first.dice.filter((die) => !die.isKept);
  assert.strictEqual(first.dice.length, 4); assert.strictEqual(dropped.length, 1);
  assert.strictEqual(dropped[0].value, Math.min(...values), 'the dropped die is the lowest');
  assert.strictEqual(first.total, values.reduce((sum, value) => sum + value, 0) - dropped[0].value + 2);
  const worst = Kit.dice.roll('d20 dis - 2', scriptedRandom([TOP_FACE, BOTTOM_FACE]));
  same(worst.dice.map((die) => [die.value, die.isKept]), [[20, false], [1, true]]);
  assert.strictEqual(worst.total, -1); assert.strictEqual(worst.natural, 1, 'the kept face of a check is reported');
  assert.strictEqual(Kit.dice.roll('2d20', Kit.rng(1)).natural, null, 'two kept d20s are not a check');
  const tie = Kit.dice.roll('2d6kh1', scriptedRandom([0.5, 0.5]));
  same(tie.dice.map((die) => die.isKept), [true, false], 'a tie keeps the earlier die');
});
test('dice: explosions add flagged bonus dice and are capped; fudge dice and ranges', () => {
  const burst = Kit.dice.roll('2d6!', scriptedRandom([TOP_FACE, BOTTOM_FACE, 0.5]));
  same(burst.dice.map((die) => [die.value, die.isBonus]), [[6, false], [1, false], [4, true]]);
  assert.strictEqual(burst.total, 11);
  const endless = Kit.dice.roll('d1!', Kit.rng(3));
  assert.strictEqual(endless.dice.length, 1 + Kit.dice.LIMITS.EXPLOSIONS, 'a die that always explodes stops at the cap');
  assert.strictEqual(Kit.dice.roll('4dF', scriptedRandom([BOTTOM_FACE])).total, -4);
  same({ ...Kit.dice.range('2d6+3') }, { min: 5, max: 15 });
  same({ ...Kit.dice.range('4d6kh3-d4') }, { min: -1, max: 17 }, 'a subtracted die lowers the minimum by its top face');
  same({ ...Kit.dice.range('4dF') }, { min: -4, max: 4 });
  // No roll falls outside the range: an exploding group reaches its top face on every die, bonus dice included.
  const mostBonusDice = Kit.dice.LIMITS.EXPLOSIONS;
  same({ ...Kit.dice.range('3d6!') }, { min: 3, max: (3 + mostBonusDice) * 6 }, 'every die of an exploding group can show its top face');
  assert.strictEqual(Kit.dice.roll('3d6!', scriptedRandom([TOP_FACE])).total, Kit.dice.range('3d6!').max, 'and the roller reaches exactly that');
  same({ ...Kit.dice.range('10-2d4!') }, { min: 10 - (2 + mostBonusDice) * 4, max: 8 }, 'subtracted, the explosions lower the minimum');
  same({ ...Kit.dice.range('3d6!kh2') }, { min: 2, max: 12 }, 'a keep rule bounds the dice that count, however many are rolled');
  same({ ...Kit.dice.range('2d1!') }, { min: 2 + mostBonusDice, max: 2 + mostBonusDice }, 'a one-sided die always explodes');
  same({ ...Kit.dice.range('3d6') }, { min: 3, max: 18 }, 'accept arm: without "!" the range is the dice as written');
  assert.strictEqual(Kit.dice.describe(Kit.dice.roll('2d6kh1-1', scriptedRandom([BOTTOM_FACE, TOP_FACE]))), '2d6kh1-1: [(1), 6] - 1 = 5');
  assert.strictEqual(Kit.dice.check(3, 'adv'), '2d20kh1+3'); assert.strictEqual(Kit.dice.check(-1), '1d20-1'); assert.strictEqual(Kit.dice.check(0, 'dis'), '2d20kl1');
});

test('dice.roll refuses a face the die does not have, naming the source and the fix', () => {
  // A source that answers outside what it was asked for would land a 99 on a d20, or no face at all on a fudge die.
  assert.throws(() => Kit.dice.roll('d20', { int: () => 99 }), /^Error: Kit\.dice\.roll: the random source gave 99 where a whole number from 1 to 20 was asked for.*fix: pass a Kit\.rng/);
  assert.throws(() => Kit.dice.roll('d20', { int: () => 0 }), /gave 0 where a whole number from 1 to 20/);
  assert.throws(() => Kit.dice.roll('d20', { int: () => 7.5 }), /gave 7\.5 where/);
  assert.throws(() => Kit.dice.roll('2d6', () => 1), /gave 7 where a whole number from 1 to 6/, 'a function must stay below 1');
  assert.throws(() => Kit.dice.roll('2d6', () => Number.NaN), /gave NaN where/);
  assert.throws(() => Kit.dice.roll('4dF', { int: () => 5 }), /Kit\.dice\.roll: the random source gave 5/, 'a fudge die has three faces');
  // Accept arm: the ends of the die are faces, from an object, a function and a source that reads its own state.
  assert.strictEqual(Kit.dice.roll('d20', { int: (low, high) => high }).total, 20);
  assert.strictEqual(Kit.dice.roll('d20', { int: (low) => low }).total, 1);
  assert.strictEqual(Kit.dice.roll('d20', scriptedRandom([TOP_FACE])).total, 20);
  const stateful = { bias: 2, int(low) { return low + this.bias; } };
  assert.strictEqual(Kit.dice.roll('d20', stateful).total, 3, 'a source whose int reads its own fields');
});
test('dice.integersFrom reads any random source as whole numbers from low to high, and is what dice.roll draws from', () => {
  const { integersFrom } = Kit.dice;
  // Accept arms: a function of fractions reaches both ends, an object source is asked directly, a seeded generator repeats.
  assert.strictEqual(integersFrom(scriptedRandom([TOP_FACE]))(1, 20), 20); assert.strictEqual(integersFrom(scriptedRandom([BOTTOM_FACE]))(3, 9), 3);
  assert.strictEqual(integersFrom({ int: (low, high) => high })(1, 6), 6);
  const facesOf = (result) => result.dice.map((die) => die.value).join();
  const drawSeeded = integersFrom(Kit.rng(5));
  assert.strictEqual([drawSeeded(1, 20), drawSeeded(1, 20), drawSeeded(1, 20), drawSeeded(1, 20)].join(), facesOf(Kit.dice.roll('4d20', Kit.rng(5))), 'the roller draws exactly these numbers');
  assert.ok(new Set(facesOf(Kit.dice.roll('4d20', Kit.rng(5))).split(',')).size > 1, 'and the comparison is of faces that differ');
  // What it is for: a source built on it that hears each face, handed back to the roller as an ordinary source.
  const heard = [], drawHonest = integersFrom(Kit.rng(4));
  const hearing = { int: (low, high) => { const value = drawHonest(low, high); heard.push(value); return value; } };
  assert.strictEqual(facesOf(Kit.dice.roll('2d8', hearing)), heard.join(), 'a wrapped source rolls what it heard');
  assert.strictEqual(heard.join(), facesOf(Kit.dice.roll('2d8', Kit.rng(4))), 'and hears what the bare generator would have rolled');
  // Refusals name the call to blame, the cause and the fix; the name is the caller's when it gives one.
  assert.throws(() => integersFrom(() => 1)(1, 6), /^Error: Kit\.dice\.integersFrom: the random source gave 7 where a whole number from 1 to 6 was asked for.*fix: pass a Kit\.rng/);
  assert.throws(() => integersFrom({ int: () => 2.5 }, 'Play.bentRoll')(1, 6), /^Error: Play\.bentRoll: the random source gave 2\.5 where/);
  for (const notASource of [null, undefined, {}, { int: 6 }, 'seed', 7]) assert.throws(() => integersFrom(notASource), /^Error: Kit\.dice\.integersFrom: there is no random source to draw from.*fix: pass a Kit\.rng/, String(notASource));
  assert.throws(() => Kit.dice.roll('d20', null), /^Error: Kit\.dice\.roll: there is no random source to draw from/, 'the roller names itself');
  assert.strictEqual(Kit.dice.roll('d20').dice.length, 1, 'accept arm: leaving the source out still rolls from a fresh generator');
});

const WALL = '#';
const isWall = (cell) => cell === WALL;
const gridOf = (rows) => Kit.grid.parse(rows, { '#': WALL, '.': '.', '~': '~' });
const litCount = (mask) => mask.reduce((sum, lit) => sum + lit, 0);
test('sight.fov lights a disc in the open, stops at walls and shows the wall itself', () => {
  const open = gridOf(Array(9).fill('.........'));
  assert.strictEqual(litCount(Kit.sight.fov(open, 4, 4, { radius: 2, blocks: isWall })), 21, 'cells whose centre is within 2.5 of the eye');
  const room = gridOf(['.....', '..#..', '.....']);
  const mask = Kit.sight.fov(room, 2, 2, { radius: 9, blocks: isWall });
  assert.strictEqual(mask[1 * 5 + 2], 1, 'the wall is seen'); assert.strictEqual(mask[0 * 5 + 2], 0, 'the cell behind it is not');
  assert.strictEqual(mask[0 * 5 + 0], 1, 'cells off to the side are');
  assert.strictEqual(litCount(Kit.sight.fov(room, 9, 9, { radius: 3, blocks: isWall })), 0, 'an eye off the board sees nothing');
  const shared = Kit.sight.fov(open, 0, 0, { radius: 1, blocks: isWall });
  Kit.sight.fov(open, 8, 8, { radius: 1, blocks: isWall, into: shared });
  assert.ok(shared[0] && shared[8 * 9 + 8] && !shared[4 * 9 + 4], '`into` unions several eyes in one mask');
});
test('sight.fov is symmetric between floor cells on a random cave; sight.los agrees about walls between', () => {
  const rng = Kit.rng(5), size = 14;
  const cave = Kit.grid(size, size, { fill: () => (rng.chance(0.22) ? WALL : '.') });
  const floors = cave.find((cell) => cell !== WALL);
  const masks = new Map(floors.map((cell) => [cell.y * size + cell.x, Kit.sight.fov(cave, cell.x, cell.y, { radius: 6, blocks: isWall })]));
  const sees = (from, to) => masks.get(from.y * size + from.x)[to.y * size + to.x] === 1;
  floors.forEach((from) => floors.forEach((to) => assert.strictEqual(sees(from, to), sees(to, from), `(${from.x},${from.y}) <-> (${to.x},${to.y})`)));
  const corridor = gridOf(['..#..']);
  assert.strictEqual(Kit.sight.los(corridor, { x: 0, y: 0 }, { x: 4, y: 0 }, isWall), false);
  assert.strictEqual(Kit.sight.los(corridor, { x: 0, y: 0 }, { x: 2, y: 0 }, isWall), true, 'the end cells never block');
});
test('measure: every distance rule, 5-10-5 carried along a path, terrain cost and labels', () => {
  const from = { x: 0, y: 0 }, to = { x: 3, y: 4 };
  assert.strictEqual(Kit.measure.between(from, to, 'alternating'), 5); assert.strictEqual(Kit.measure.between(from, to, 'equal'), 4);
  assert.strictEqual(Kit.measure.between(from, to, 'manhattan'), 7); near(Kit.measure.between(from, to, 'euclidean'), 5, 'euclid');
  assert.throws(() => Kit.measure.between(from, to, 'hexes'), /unknown distance rule/);
  const dogleg = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 2 }];
  assert.strictEqual(Kit.measure.along(dogleg), 4, 'the second diagonal costs two even after a straight step');
  assert.strictEqual(Kit.measure.along(dogleg, 'alternating', (x) => (x === 2 ? 2 : 1)), 5, 'entering rough ground doubles that step');
  assert.strictEqual(Kit.measure.along([{ x: 0, y: 0 }]), 0);
  assert.strictEqual(Kit.measure.label(7), '35 ft'); assert.strictEqual(Kit.measure.label(2, { unitsPerCell: 1.5, unitName: 'm' }), '3 m');
});
test('measure.route walks around walls, never cuts corners, weighs terrain and gives up when sealed in', () => {
  const passable = (cell) => cell !== WALL, costOf = (cell) => (cell === '~' ? 2 : 1);
  const bend = gridOf(['.#.', '...']);
  const path = Kit.measure.route(bend, { x: 0, y: 0 }, { x: 2, y: 0 }, { passable });
  same(path.map((cell) => `${cell.x},${cell.y}`), ['0,0', '0,1', '1,1', '2,1', '2,0'], 'diagonals past the wall corner are refused');
  const marsh = gridOf(['.~.', '...']);
  assert.strictEqual(Kit.measure.route(marsh, { x: 0, y: 0 }, { x: 2, y: 0 }, { passable, costOf }).length, 3, 'two rough-ground cells... straight through is one costly step');
  const wideMarsh = gridOf(['.~~~.', '.....']);
  assert.ok(Kit.measure.route(wideMarsh, { x: 0, y: 0 }, { x: 4, y: 0 }, { passable, costOf }).every((cell) => wideMarsh.get(cell.x, cell.y) !== '~'), 'a long marsh is walked around');
  assert.strictEqual(Kit.measure.route(gridOf(['.#.']), { x: 0, y: 0 }, { x: 2, y: 0 }, { passable }), null);
  assert.strictEqual(Kit.measure.route(bend, { x: 0, y: 0 }, { x: 1, y: 0 }, { passable }), null, 'a wall is never a destination');
  assert.strictEqual(Kit.measure.route(bend, { x: 0, y: 0 }, { x: 2, y: 0 }, { passable, maxCost: 2 }), null, 'maxCost bounds the search');
  assert.strictEqual(Kit.measure.route(bend, { x: 0, y: 0 }, { x: 0, y: 0 }, { passable }).length, 1);
});
test('measure.route weighs each step by the distance rule named, and by the long-run 5-10-5 average when none is', () => {
  const passable = (cell) => cell !== WALL, costOf = (cell) => (cell === '~' ? 2.5 : 1);
  // Straight through the bog costs 2.5 + 1 = 3.5 under every rule; round it is two diagonal steps, whose cost is the rule's.
  const bog = gridOf(['.~.', '...']), from = { x: 0, y: 0 }, to = { x: 2, y: 0 };
  const walked = (options) => Kit.measure.route(bog, from, to, { passable, costOf, ...options }).map((cell) => `${cell.x},${cell.y}`).join(' ');
  const ROUND = '0,0 1,1 2,0', THROUGH = '0,0 1,0 2,0';
  assert.strictEqual(walked({ rule: 'equal' }), ROUND, 'two diagonals count 2'); assert.strictEqual(walked({ rule: 'euclidean' }), ROUND, 'two diagonals count 2.83');
  assert.strictEqual(walked({ rule: 'alternating' }), ROUND, 'two diagonals count 3');
  assert.strictEqual(walked({ rule: 'manhattan' }), THROUGH, 'when a diagonal counts as two steps, round costs 4 and the bog is cheaper');
  assert.strictEqual(walked({}), walked({ rule: 'alternating' }), 'no rule named: 5-10-5, as before');
  // `maxCost` is in the cells of the rule in use: one diagonal step is 1, 1.41, 1.5 or 2 cells.
  const yard = gridOf(['..', '..']), corner = { x: 1, y: 1 };
  const reaches = (options) => Kit.measure.route(yard, from, corner, { passable, ...options }) !== null;
  same([reaches({ rule: 'equal', maxCost: 1 }), reaches({ rule: 'euclidean', maxCost: 1.42 }), reaches({ maxCost: 1.5 }), reaches({ rule: 'manhattan', maxCost: 2 })], [true, true, true, true]);
  same([reaches({ rule: 'equal', maxCost: 0.9 }), reaches({ rule: 'euclidean', maxCost: 1.41 }), reaches({ maxCost: 1.4 }), reaches({ rule: 'alternating', maxCost: 1.4 }), reaches({ rule: 'manhattan', maxCost: 1.9 })], [false, false, false, false, false]);
  assert.throws(() => Kit.measure.route(yard, from, corner, { passable, rule: 'hexes' }), /^Error: Kit\.measure: unknown distance rule "hexes"/);
  // What the search minimised is what `along` then measures.
  near(Kit.measure.along(Kit.measure.route(bog, from, to, { passable, costOf, rule: 'euclidean' }), 'euclidean'), Math.hypot(2, 2), 'euclid');
  assert.strictEqual(Kit.measure.along(Kit.measure.route(bog, from, to, { passable, costOf, rule: 'manhattan' }), 'manhattan', (x, y) => costOf(bog.get(x, y))), 3.5);
});
/** An edge row: a thin blocker on one side of a cell. A wall unless told otherwise. */
const edge = (x, y, side, blocks = { blocksSight: true, blocksMove: true }) => ({ x, y, side, ...blocks });
const WINDOW = { blocksSight: false, blocksMove: true }, OPEN_DOORWAY = { blocksSight: false, blocksMove: false };
const pairsOf = (cells) => cells.flatMap((first) => cells.map((second) => [first, second]));
test('edges: a boundary is one edge whichever side names it, a later row replaces an earlier one, and bad rows are refused', () => {
  const walls = Kit.edges([edge(3, 2, 'east'), edge(1, 1, 'south', WINDOW)]);
  same(walls.at(4, 2, 'west'), { x: 4, y: 2, side: 'west', blocksSight: true, blocksMove: true }, 'stored as the west side of the cell to its east');
  assert.strictEqual(walls.at(3, 2, 'east'), walls.at(4, 2, 'west'), 'named from the other side: the same row'); same(walls.at(1, 2, 'north'), { x: 1, y: 2, side: 'north', ...WINDOW });
  assert.strictEqual(walls.at(0, 0, 'north'), undefined); assert.strictEqual(walls.rows.length, 2);
  same([walls.stopsStep(3, 2, 4, 2), walls.stopsStep(4, 2, 3, 2), walls.stopsSight(3, 2, 4, 2), walls.stopsSight(4, 2, 3, 2)], [true, true, true, true], 'a wall stops both, both ways');
  same([walls.stopsStep(1, 1, 1, 2), walls.stopsSight(1, 1, 1, 2)], [true, false], 'a window stops a step and not a look');
  same([walls.stopsStep(3, 2, 3, 3), walls.stopsSight(3, 2, 3, 3), walls.stopsStep(3, 2, 3, 2)], [false, false, false], 'accept arm: an open boundary, and standing still');
  // An empty set, and one whose rows block nothing, stop nothing.
  const none = Kit.edges([]), ajar = Kit.edges([edge(0, 0, 'east', OPEN_DOORWAY)]);
  same([none.stopsSight(0, 0, 5, 3), none.stopsStep(0, 0, 1, 0), none.rows.length, ajar.stopsSight(0, 0, 1, 0), ajar.stopsStep(0, 0, 1, 0)], [false, false, 0, false, false]);
  // The same boundary named twice: the later row is the one that stands (a door opened after the wall was listed).
  const reopened = Kit.edges([edge(0, 0, 'east'), edge(1, 0, 'west', OPEN_DOORWAY)]);
  same([reopened.stopsStep(0, 0, 1, 0), reopened.rows.length], [false, 1]);
  // The board's rim is a boundary like any other.
  assert.strictEqual(Kit.edges([edge(0, 0, 'north'), edge(0, 0, 'west')]).rows.length, 2);
  assert.throws(() => Kit.edges([edge(0, 0, 'north'), edge(1, 1, 'left')]), /^Error: Kit\.edges: row 1 has side "left"; fix: use "north", "east", "south" or "west"$/);
  assert.throws(() => Kit.edges([edge(1.5, 0, 'north')]), /^Error: Kit\.edges: row 0 is at \(1\.5, 0\); fix: give the column and row of a cell as whole numbers from 0 to \d+$/);
  assert.throws(() => Kit.edges([edge(0, -1, 'north')]), /row 0 is at \(0, -1\)/); assert.throws(() => Kit.edges([edge(-1, 0, 'east')]), /row 0 is at \(-1, 0\)/);
  assert.throws(() => Kit.edges({ x: 0 }), /^Error: Kit\.edges: needs a list of edge rows/); assert.throws(() => Kit.edges([null]), /row 0 is not an edge row/);
});
test('edges stop a line of sight that crosses them: a line grazing a wall end passes, one through a joint or out of a room corner does not', () => {
  // A wall two cells long between columns 1 and 2, down rows 0 and 1; its joint is the grid corner (2, 1), its free end (2, 2).
  const wall = Kit.edges([edge(1, 0, 'east'), edge(1, 1, 'east')]);
  assert.strictEqual(wall.stopsSight(0, 0, 3, 0), true, 'straight across');
  assert.strictEqual(wall.stopsSight(0, 0, 3, 1), true, 'exactly through the joint of its two pieces: a wall has no pinhole');
  assert.strictEqual(wall.stopsSight(0, 2, 3, 2), false, 'accept arm: past its end');
  same([wall.stopsSight(1, 1, 2, 2), wall.stopsSight(1, 2, 2, 1)], [false, false], 'either diagonal through its free end grazes it and passes');
  same([wall.stopsSight(0, 2, 3, 0), wall.stopsSight(0, 3, 3, 0)], [true, false], 'a slanted line across its lower piece is stopped; the long diagonal that only touches its free end is not');
  // A line from off the board is judged by the cells it really runs through: from (0, -2) to (3, 0) it crosses the
  // line between columns 1 and 2 half a cell above row 0, so the wall's upper piece, in row 0, is not in its way.
  same([wall.stopsSight(0, -2, 3, 0), wall.stopsSight(3, 0, 0, -2), wall.stopsSight(0, -1, 3, 1)], [false, false, true], 'a crossing above the board is not rounded down onto it; a line from off the board that does run through row 0 there is stopped');
  // A room corner: walls on the east and south of cell (0, 0) meet at the grid corner (1, 1).
  const room = Kit.edges([edge(0, 0, 'east'), edge(0, 0, 'south')]);
  assert.strictEqual(room.stopsSight(0, 0, 1, 1), true, 'nobody sees diagonally out of the corner of a room');
  assert.strictEqual(room.stopsSight(1, 0, 0, 1), false, 'accept arm: the two cells outside it see each other past the corner');
  // A straight wall along a row stops every line across it, whatever the slope, and none along it.
  const fence = Kit.edges(Array.from({ length: 6 }, (unused, x) => edge(x, 2, 'north')));
  const columns = Array.from({ length: 6 }, (unused, x) => x);
  assert.ok(pairsOf(columns).every(([above, below]) => fence.stopsSight(above, 0, below, 4) && fence.stopsSight(above, 1, below, 2)), 'no slope finds a way through');
  assert.ok(pairsOf(columns).every(([first, second]) => !fence.stopsSight(first, 1, second, 1) && !fence.stopsSight(first, 2, second, 3)), 'accept arm: lines that stay on one side');
  // Whatever a set holds, a line is stopped the same in both directions.
  const cells = pairsOf([0, 1, 2, 3]).map(([x, y]) => ({ x, y }));
  [wall, room, fence].forEach((set) => pairsOf(cells).forEach(([from, to]) => assert.strictEqual(set.stopsSight(from.x, from.y, to.x, to.y), set.stopsSight(to.x, to.y, from.x, from.y), `(${from.x},${from.y}) <-> (${to.x},${to.y})`)));
});
test('sight.fov and sight.los honour edges: a thin wall hides what is behind it, a rim wall or an empty set changes nothing, a wall is seen with the ground in front of it', () => {
  const open = gridOf(Array(7).fill('.......')), eye = { radius: 6, blocks: isWall };
  const plain = Kit.sight.fov(open, 3, 3, eye);
  same(Kit.sight.fov(open, 3, 3, { ...eye, edges: Kit.edges([]) }), JSON.parse(JSON.stringify(plain)), 'no edges: the same cells');
  const rim = Kit.edges([edge(0, 0, 'north'), edge(0, 0, 'west'), edge(6, 6, 'east'), edge(6, 6, 'south'), edge(3, 0, 'north')]);
  same(Kit.sight.fov(open, 3, 3, { ...eye, edges: rim }), JSON.parse(JSON.stringify(plain)), 'walls on the rim hide nothing on the board');
  same(Kit.sight.fov(open, 3, 3, { ...eye, edges: Kit.edges([edge(4, 3, 'east', WINDOW)]) }), JSON.parse(JSON.stringify(plain)), 'a window hides nothing');
  // A wall three cells long just east of column 4, down rows 2 to 4, seen from (3, 3).
  const wall = Kit.edges([edge(4, 2, 'east'), edge(4, 3, 'east'), edge(4, 4, 'east')]);
  const mask = Kit.sight.fov(open, 3, 3, { ...eye, edges: wall }), isLit = (x, y) => mask[y * 7 + x] === 1;
  assert.ok(isLit(3, 3) && isLit(4, 3) && isLit(4, 2), 'this side of it is seen'); assert.ok(!isLit(5, 3) && !isLit(6, 3) && !isLit(6, 2) && !isLit(5, 4), 'behind it is not');
  assert.ok(isLit(5, 0) && isLit(6, 6) && isLit(5, 6), 'past its ends is: (6, 6) lies on the line that grazes its lower end');
  assert.ok(litCount(mask) < litCount(plain) && mask.every((lit, cell) => lit <= plain[cell]), 'edges only ever hide');
  const shared = Kit.sight.fov(open, 6, 3, { ...eye, edges: wall, into: Kit.sight.fov(open, 3, 3, { ...eye, edges: wall }) });
  assert.ok(shared[3 * 7 + 5] === 1 && shared[3 * 7 + 3] === 1, '`into` still unions eyes on both sides of the wall');
  assert.strictEqual(litCount(Kit.sight.fov(open, 9, 9, { ...eye, edges: wall })), 0, 'an eye off the board sees nothing');
  same([Kit.sight.los(open, { x: 3, y: 3 }, { x: 6, y: 3 }, isWall), Kit.sight.los(open, { x: 3, y: 3 }, { x: 6, y: 3 }, isWall, wall), Kit.sight.los(open, { x: 6, y: 3 }, { x: 3, y: 3 }, isWall, wall)], [true, false, false], 'los: clear without the wall, stopped by it both ways');
  assert.strictEqual(Kit.sight.los(open, { x: 3, y: 3 }, { x: 4, y: 1 }, isWall, wall), true, 'accept arm: a line that stays on this side');
  // Solid cells. Row 0 is rock; one thin wall lies on the north side of (1, 2); the eye is at (0, 2).
  const cave = gridOf(['#####', '.....', '.....']), ledge = Kit.edges([edge(1, 2, 'north')]);
  const seen = Kit.sight.fov(cave, 0, 2, { radius: 9, blocks: isWall, edges: ledge }), isSeen = (x, y) => seen[y * 5 + x] === 1;
  assert.strictEqual(ledge.stopsSight(0, 2, 3, 0), true, 'the line to the middle of the rock at (3, 0) crosses the thin wall');
  assert.ok(isSeen(3, 1) && isSeen(3, 0), 'but the ground in front of that rock is seen, so the rock is shown: no lit floor ends in darkness');
  const cell = gridOf(['..#']), shut = Kit.sight.fov(cell, 0, 0, { radius: 9, blocks: isWall, edges: Kit.edges([edge(0, 0, 'east')]) });
  same(Array.from(shut), [1, 0, 0], 'rock behind a thin wall, with unseen ground in front of it, is not shown');
  same(Array.from(Kit.sight.fov(cell, 0, 0, { radius: 9, blocks: isWall, edges: Kit.edges([edge(1, 0, 'east')]) })), [1, 1, 0], 'nor is rock with a thin wall across its face');
});
test('sight.fov with edges is symmetric between floor cells on a random cave with random thin walls', () => {
  const rng = Kit.rng(8), size = 12;
  const cave = Kit.grid(size, size, { fill: () => (rng.chance(0.15) ? WALL : '.') });
  const scattered = cave.find(() => true).flatMap(({ x, y }) => ['north', 'west'].filter(() => rng.chance(0.12)).map((side) => edge(x, y, side)));
  const edges = Kit.edges(scattered), floors = cave.find((cell) => cell !== WALL);
  const masksWith = (options) => new Map(floors.map((cell) => [cell.y * size + cell.x, Kit.sight.fov(cave, cell.x, cell.y, { radius: 7, blocks: isWall, ...options })]));
  const masks = masksWith({ edges }), plainMasks = masksWith({});
  const sees = (from, to) => masks.get(from.y * size + from.x)[to.y * size + to.x] === 1;
  floors.forEach((from) => floors.forEach((to) => assert.strictEqual(sees(from, to), sees(to, from), `(${from.x},${from.y}) <-> (${to.x},${to.y})`)));
  const seenIn = (found) => [...found.values()].reduce((sum, mask) => sum + litCount(mask), 0);
  assert.ok(scattered.length > 20 && seenIn(masks) < 0.8 * seenIn(plainMasks), 'and the thin walls really did hide a good part of the cave');
});
test('measure.reach lists every cell a walk can end on within a budget, priced by the rule, as route would find them', () => {
  const passable = (cell) => cell !== WALL, costOf = (cell) => (cell === '~' ? 2 : 1);
  const yard = gridOf(['.....', '.....', '.....', '.....', '.....']), middle = { x: 2, y: 2 };
  const count = (options) => Kit.measure.reach(yard, middle, { passable, ...options }).length;
  same([count({ budget: 1, rule: 'equal' }), count({ budget: 1, rule: 'manhattan' }), count({ budget: 1 }), count({ budget: 1.5 }), count({ budget: 1, rule: 'euclidean' })], [8, 4, 4, 8, 4], 'one cell of walking: a diagonal is in reach when the rule prices it at one, and under 5-10-5 only from a cell and a half');
  same([count({ budget: 2, rule: 'equal' }), count({ budget: 2, rule: 'manhattan' })], [24, 12], 'two cells: the whole yard when diagonals count one, a diamond when they count two');
  const near = Kit.measure.reach(yard, middle, { passable, budget: 1.5 });
  same([near[0].cost, near[near.length - 1].cost, near.some((cell) => cell.x === 2 && cell.y === 2)], [1, 1.5, false], 'nearest first, a diagonal at one and a half, and not the cell it starts on');
  // A wall, rough ground and a thin wall each shape the reach as they shape a route.
  const hall = gridOf(['.#.', '.~.', '...']), from = { x: 0, y: 0 };
  const costAt = (cells, x, y) => (cells.find((cell) => cell.x === x && cell.y === y) || { cost: 'none' }).cost;
  const walked = Kit.measure.reach(hall, from, { passable, costOf, budget: 4, rule: 'equal' });
  same([costAt(walked, 1, 0), costAt(walked, 1, 1), costAt(walked, 0, 1), costAt(walked, 1, 2), costAt(walked, 2, 1), costAt(walked, 2, 0)], ['none', 3, 1, 2, 3, 4], 'never onto the wall; rubble costs two to enter and is not cut into diagonally past the wall\'s corner; beyond the wall the walk goes round');
  const fenced = Kit.measure.reach(yard, middle, { passable, budget: 1, rule: 'equal', edges: Kit.edges([{ x: 2, y: 2, side: 'east', blocksMove: true }]) });
  same([costAt(fenced, 3, 2), fenced.length], ['none', 5], 'a thin wall stops the step across it and the diagonals past its ends');
  // The same walk as route: a cell is listed exactly when route finds a way to it within the budget.
  const everyCell = Array.from({ length: 9 }, (unused, index) => ({ x: index % 3, y: Math.floor(index / 3) })).filter((cell) => !(cell.x === from.x && cell.y === from.y));
  for (const budget of [1, 2, 3, 4]) {
    const listed = Kit.measure.reach(hall, from, { passable, costOf, budget, rule: 'equal' }).map((cell) => cell.x + ',' + cell.y).sort();
    const routed = everyCell.filter((cell) => Kit.measure.route(hall, from, cell, { passable, costOf, maxCost: budget, rule: 'equal' }) !== null).map((cell) => cell.x + ',' + cell.y).sort();
    same(listed, routed, 'budget ' + budget);
  }
  same(Kit.measure.reach(yard, middle, { passable, budget: 0 }), [], 'no budget, no reach');
  assert.throws(() => Kit.measure.reach(yard, middle, { passable, budget: 2, rule: 'hexes' }), /^Error: Kit\.measure: unknown distance rule "hexes"/);
});
test('measure.route honours edges: round a thin wall, never squeezing diagonally past a wall end, through a window never and an open door always', () => {
  const yard = gridOf(['...', '...', '...']), passable = (cell) => cell !== WALL, from = { x: 0, y: 0 }, to = { x: 1, y: 0 };
  const walked = (edges) => { const route = Kit.measure.route(yard, from, to, { passable, edges }); return route && route.map((cell) => `${cell.x},${cell.y}`).join(' '); };
  // A wall two cells long between columns 0 and 1, down rows 0 and 1; its free end is the grid corner (1, 2).
  const wall = [edge(0, 0, 'east'), edge(0, 1, 'east')];
  assert.strictEqual(walked(Kit.edges(wall)), '0,0 0,1 0,2 1,2 1,1 1,0', 'all the way round its end, with no diagonal step across the corner it ends on');
  assert.strictEqual(walked(undefined), '0,0 1,0'); assert.strictEqual(walked(Kit.edges([])), '0,0 1,0', 'accept arm: no edges, one step');
  assert.strictEqual(walked(Kit.edges(wall.map((row) => ({ ...row, ...WINDOW })))), '0,0 0,1 0,2 1,2 1,1 1,0', 'a window stops a piece as a wall does');
  assert.strictEqual(walked(Kit.edges(wall.map((row) => ({ ...row, blocksSight: true, blocksMove: false })))), '0,0 1,0', 'a curtain does not');
  assert.strictEqual(walked(Kit.edges([...wall, edge(0, 0, 'east', OPEN_DOORWAY)])), '0,0 1,0', 'an open door in the wall is walked through');
  assert.strictEqual(walked(Kit.edges([edge(0, 0, 'east'), edge(0, 0, 'south')])), null, 'walled into a corner: no way');
  assert.strictEqual(walked(Kit.edges([edge(1, 0, 'north'), edge(2, 2, 'east'), edge(0, 0, 'west')])), '0,0 1,0', 'walls on the rim are not in the way');
  const diagonal = (edges) => Kit.measure.route(yard, { x: 0, y: 0 }, { x: 1, y: 1 }, { passable, edges }).length;
  same([diagonal(undefined), diagonal(Kit.edges([edge(1, 0, 'south')])), diagonal(Kit.edges([edge(2, 2, 'north')]))], [2, 3, 2], 'a diagonal step is refused when any wall touches the corner it crosses, and only then');
});
test('grid.flood and grid.path tell the test which cell a step comes from, so a search can refuse a step across an edge', () => {
  const row = Kit.grid(3, 1, { fill: '.' }), wall = Kit.edges([edge(0, 0, 'east')]);
  const stepIsOpen = (value, x, y, fromX, fromY) => !wall.stopsStep(fromX, fromY, x, y);
  same(row.flood(0, 0, stepIsOpen), [{ x: 0, y: 0 }], 'the wall holds the flood in'); same(row.flood(2, 0, stepIsOpen), [{ x: 2, y: 0 }, { x: 1, y: 0 }]);
  assert.strictEqual(row.path({ x: 0, y: 0 }, { x: 2, y: 0 }, stepIsOpen), null); same(row.path({ x: 2, y: 0 }, { x: 1, y: 0 }, stepIsOpen), [{ x: 2, y: 0 }, { x: 1, y: 0 }]);
  const cameFrom = [];
  row.flood(1, 0, (value, x, y, fromX, fromY) => cameFrom.push([x, y, fromX, fromY]) > 0);
  same(cameFrom, [[2, 0, 1, 0], [0, 0, 1, 0]], 'each neighbour is offered with the cell it is reached from');
});
test('net trust: impossible versions are refused, guarded() drops them, withSender() stamps locally', () => {
  const now = 1_000_000;
  assert.strictEqual(Kit.net.isSaneEntry({ v: 1, ver: [5, 'a'] }, now), true);
  assert.strictEqual(Kit.net.isSaneEntry({ v: 1, ver: [now + Kit.net.CLOCK_SKEW_MS + 1, 'a'] }, now), false, 'a counter from the future');
  [{ ver: [1e308, 'a'] }, { ver: [1.5, 'a'] }, { ver: [-1, 'a'] }, { ver: [1, 7] }, { ver: [1] }, { ver: 'x' }, null, 'text'].forEach((entry) => assert.strictEqual(Kit.net.isSaneEntry(entry, now), false, JSON.stringify(entry)));
  const hub = Kit.net.loopback();
  const attacker = hub.join('attacker', { by: 'sam' });
  const victim = Kit.net.session(Kit.net.withSender(Kit.net.guarded(hub.join('victim')), (sender) => ({ admin: sender.by === 'gm' })), { validate: (key, value, from) => from.admin === false });
  attacker.send({ t: 'set', k: 'hp', e: { v: 999, ver: [Number.MAX_SAFE_INTEGER, 'attacker'] } });
  attacker.send({ t: 'set', k: 7, e: { v: 1, ver: [1, 'attacker'] } });
  assert.strictEqual(victim.keys().length, 0, 'neither the far-future write nor the non-text key got in');
  attacker.send({ t: 'set', k: 'hp', e: { v: 3, ver: [1, 'attacker'] } });
  assert.strictEqual(victim.get('hp'), 3, 'an honest version passes, and validate saw the locally stamped sender');
});

/** Short timers so the transport's debounces settle within a test. */
const FAST_TIMING = { saveDelayMs: 1, presenceDelayMs: 1, loadTimeoutMs: 300, rejoinDelayMs: 1, retryWriteDelayMs: 1 };
const soon = (milliseconds = 25) => new Promise((resolve) => setTimeout(resolve, milliseconds));
/** Only game masters (senders the platform vouches for as admin) may write under map/; token/<id> belongs to user <id>. */
const tableRules = (key, value, from) => (key.startsWith('map/') ? from.admin === true : key.startsWith('token/') ? from.admin === true || key === 'token/' + from.by : true);
/** Open a page on the fake platform and run a session on the transport it gets. */
async function seat(platform, viewOptions, connectOptions = {}) {
  const page = platform.view(viewOptions);
  const transport = await Kit.net.claude({ claude: page.claude, table: 'Friday Game', ...FAST_TIMING, ...connectOptions });
  const session = Kit.net.session(transport, { validate: tableRules, rate: transport.rate });
  await session.ready;
  return { page, transport, session };
}
const flush = async (...seats) => { drain(...seats.map((each) => each.session)); await soon(); };

atest('net-claude: resolves null off the platform or with neither capability; helpers are exact', async () => {
  assert.strictEqual(await Kit.net.claude({}), null, 'no window.claude');
  assert.strictEqual(await Kit.net.claude({ claude: { use: () => { throw new Error('host is broken'); } } }), null, 'a throwing host is absence, not a crash');
  const platform = createFakePlatform(Kit.net.claude.capabilities);
  assert.strictEqual(await Kit.net.claude({ claude: platform.view({ id: 'u1', level: 'admin', serves: ['user'] }).claude }), null);
  const ids = ['token/t1', 'token:t1', 'a b', 'a~0020b', 'é/…'].map(Kit.net.claude.documentIdOf);
  assert.strictEqual(new Set(ids).size, ids.length, 'different keys never share a document');
  ids.forEach((id) => assert.ok(/^[A-Za-z0-9_\-.~:@+]+$/.test(id), id));
  assert.strictEqual(Kit.net.claude.documentIdOf('token/t1'), 'ktoken:t1'); assert.strictEqual(Kit.net.claude.documentIdOf('k'.repeat(300)), null);
  assert.strictEqual(Kit.net.claude.tableNameOf('  Friday Game! '), 'friday-game'); assert.strictEqual(Kit.net.claude.tableNameOf('///'), 'main');
  ['plain', 'né', '€uro', 'a😀b'].forEach((text) => assert.strictEqual(Kit.net.claude.utf8Length(text), Buffer.byteLength(text, 'utf8'), text));
});
atest('net-claude: GM and players converge live; identity and authority come from the platform, never the message', async () => {
  const platform = createFakePlatform(Kit.net.claude.capabilities);
  const gm = await seat(platform, { id: 'u_gm', level: 'admin' }), ana = await seat(platform, { id: 'u_ana', level: 'interact' }), ben = await seat(platform, { id: 'u_ben', level: 'interact' });
  assert.strictEqual(gm.transport.state().role, 'gm'); assert.strictEqual(ana.transport.state().role, 'player');
  const heardByAna = []; ana.session.on('', (key, value, from) => heardByAna.push({ key, by: from.by, admin: from.admin, stored: !!from.stored }));
  gm.session.set('map/0', '#..#'); ana.session.set('token/u_ana', { x: 2 });
  ana.session.set('map/1', 'forged'); ana.session.set('token/u_ben', { x: 9 }); // both outside what a player may write
  await flush(gm, ana, ben);
  assert.strictEqual(ben.session.get('map/0'), '#..#'); assert.strictEqual(gm.session.get('token/u_ana').x, 2);
  assert.strictEqual(gm.session.get('map/1'), undefined, 'the GM ignores a player writing the map');
  assert.strictEqual(ben.session.get('token/u_ben'), undefined, "a player cannot move someone else's token");
  assert.ok(heardByAna.some((heard) => heard.key === 'map/0' && heard.by === 'u_gm' && heard.admin === true), 'GM writes arrive stamped admin');
  assert.ok(gm.page.emits.every((emit) => emit.topic === 'kn.a') && ana.page.emits.every((emit) => emit.topic === 'kn.p'), 'each role sends on its own topic');
  assert.ok(gm.page.writes.every((written) => written.startsWith('kn-gm/friday-game/')) && ana.page.writes.every((written) => written.startsWith('kn-own/u_ana')), 'and stores in its own space');
});
atest('net-claude: the store alone carries the table, vouches for authors, and serves late joiners', async () => {
  const platform = createFakePlatform(Kit.net.claude.capabilities);
  platform.dropRate = 1; // every live message is lost
  const gm = await seat(platform, { id: 'u_gm', level: 'admin' }), ana = await seat(platform, { id: 'u_ana', level: 'interact' });
  gm.session.set('map/0', '#..#'); ana.session.set('token/u_ana', { x: 4 }); ana.session.set('map/9', 'forged');
  await flush(gm, ana); await soon();
  assert.strictEqual(ana.session.get('map/0'), '#..#', 'healed by the store'); assert.strictEqual(gm.session.get('token/u_ana').x, 4);
  assert.strictEqual(gm.session.get('map/9'), undefined, 'a forged map row stored in a player subtree is still judged as that player');
  // A cheat bypassing the page: writes straight into the store with a perfectly sane version.
  const cheat = platform.view({ id: 'u_ana', level: 'interact' });
  const cheatDb = await cheat.claude.use('db');
  await assert.rejects(cheatDb.doc('kn-gm/friday-game/k/kmap:0').set({ k: 'map/0', e: { v: 'open', ver: [Date.now(), 'x'] } }), 'the platform refuses a player in the GM space');
  await cheatDb.doc('kn-own/u_ana/friday-game/kmap:0').set({ k: 'map/0', e: { v: 'open', ver: [Date.now(), 'x'] } });
  await soon();
  assert.strictEqual(gm.session.get('map/0'), '#..#', 'and what they store in their own space fails validation everywhere');
  gm.session.close(); ana.session.close();
  const late = await seat(platform, { id: 'u_late', level: 'interact' });
  assert.strictEqual(late.session.get('map/0'), '#..#'); assert.strictEqual(late.session.get('token/u_ana').x, 4, 'a late joiner reads every player subtree listed in the roster');
  assert.strictEqual(late.session.get('map/9'), undefined);
});
atest('net-claude: a Viewer watches but cannot change anything; a mistaken GM is demoted and still plays', async () => {
  const platform = createFakePlatform(Kit.net.claude.capabilities);
  const gm = await seat(platform, { id: 'u_gm', level: 'admin' }), watcher = await seat(platform, { id: 'u_v', level: 'view' });
  assert.strictEqual(watcher.transport.state().role, 'viewer');
  gm.session.set('map/0', 'row'); watcher.session.set('token/u_v', { x: 1 });
  await flush(gm, watcher);
  assert.strictEqual(watcher.session.get('map/0'), 'row', 'viewers receive'); assert.strictEqual(gm.session.get('token/u_v'), undefined, 'and cannot send');
  assert.strictEqual(watcher.page.emits.length + watcher.page.writes.length, 0, 'the transport does not even try');
  // A page told "canEdit" by a host that then refuses: the first refusal lowers the role and the message is re-sent as a player.
  const page = platform.view({ id: 'u_x', level: 'interact' });
  const realUser = await page.claude.use('user');
  const lyingClaude = { use: async (name) => (name === 'user' ? { ...realUser, me: async () => ({ ...(await realUser.me()), canEdit: true }) } : page.claude.use(name)) };
  const transport = await Kit.net.claude({ claude: lyingClaude, table: 'friday game', ...FAST_TIMING });
  const mistaken = Kit.net.session(transport, { validate: tableRules }); await mistaken.ready;
  assert.strictEqual(transport.state().role, 'gm');
  mistaken.set('token/u_x', { x: 7 }); drain(mistaken, gm.session); await soon(); drain(mistaken, gm.session); await soon(60);
  assert.strictEqual(transport.state().role, 'player'); assert.strictEqual(gm.session.get('token/u_x').x, 7, 'the write still arrived, as a player');
  assert.ok(page.writes.some((written) => written.startsWith('kn-own/u_x/friday-game/')), 'and was stored in their own space after the refusal');
});
atest('net-claude: works with only a room, only a store, or only the lobby, and tables on the lobby stay apart', async () => {
  const roomOnly = createFakePlatform(Kit.net.claude.capabilities);
  const first = await seat(roomOnly, { id: 'u_gm', level: 'admin', serves: ['room', 'user'] });
  assert.strictEqual(first.transport.store, undefined); assert.strictEqual(first.transport.state().isDurable, false);
  first.session.set('map/0', 'row'); await flush(first);
  const second = await seat(roomOnly, { id: 'u_b', level: 'interact', serves: ['room', 'user'] });
  await flush(first, second); await flush(first, second);
  assert.strictEqual(second.session.get('map/0'), 'row', 'without a store, whoever is present answers the newcomer');

  const storeOnly = createFakePlatform(Kit.net.claude.capabilities);
  const quietGm = await seat(storeOnly, { id: 'u_gm', level: 'admin', serves: ['db', 'user'] }), quietPlayer = await seat(storeOnly, { id: 'u_p', level: 'interact', serves: ['db', 'user'] });
  assert.strictEqual(quietGm.transport.state().isLive, false);
  quietGm.session.set('map/0', 'row'); await flush(quietGm, quietPlayer);
  assert.strictEqual(quietPlayer.session.get('map/0'), 'row', 'snapshots alone keep everyone in step');
  let roster = []; quietPlayer.session.onPeers((peers) => (roster = peers));
  assert.ok(roster.length === 1 && roster[0].isMe, 'with no room the roster is just you');

  const lobbyOnly = createFakePlatform(Kit.net.claude.capabilities);
  const noRooms = { level: 'admin', serves: ['room', 'user'], allowsNamedRooms: false };
  const red = await seat(lobbyOnly, { id: 'u_r', ...noRooms }, { table: 'red' }), redToo = await seat(lobbyOnly, { id: 'u_r2', ...noRooms }, { table: 'red' }), blue = await seat(lobbyOnly, { id: 'u_b', ...noRooms }, { table: 'blue' });
  red.session.set('map/0', 'red row'); await flush(red, redToo, blue);
  assert.strictEqual(redToo.session.get('map/0'), 'red row'); assert.strictEqual(blue.session.get('map/0'), undefined, 'another table on the same lobby hears nothing');
});
atest('net-claude: presence is coalesced, oversize messages skip the room but not the store, lost rooms are re-joined', async () => {
  const platform = createFakePlatform(Kit.net.claude.capabilities);
  const gm = await seat(platform, { id: 'u_gm', level: 'admin' }), ana = await seat(platform, { id: 'u_ana', level: 'interact' });
  let roster = []; gm.session.onPeers((peers) => (roster = peers));
  Array.from({ length: 30 }, (unused, step) => ana.session.presence({ cursor: [step, step], name: 'Ana' }));
  await soon();
  assert.strictEqual(ana.page.presenceCalls(), 1, 'thirty pointer moves, one platform call');
  const anaRow = roster.find((peer) => peer.by === 'u_ana');
  same([...anaRow.presence.cursor], [29, 29]); assert.strictEqual(anaRow.isMe, false); assert.strictEqual(roster.find((peer) => peer.by === 'u_gm').isMe, true);
  // 1400 three-byte characters: under the session's character-based estimate, over the platform's 4096-byte limit.
  const emitsBefore = gm.page.emits.length;
  gm.session.set('map/wide', '€'.repeat(1400)); await flush(gm, ana); await soon();
  assert.strictEqual(gm.page.emits.length, emitsBefore, 'not emitted'); assert.strictEqual(gm.transport.state().droppedOversize, 1);
  assert.strictEqual(ana.session.get('map/wide').length, 1400, 'but delivered through the store');
  const states = []; ana.transport.onState((state) => states.push(state.isLive));
  ana.page.failRoom('upstream_error'); assert.strictEqual(ana.transport.state().isLive, false);
  await soon(40);
  assert.strictEqual(ana.transport.state().isLive, true, 're-joined after a transient loss'); assert.ok(states.includes(false) && states.includes(true), 'and said so');
  gm.session.set('map/after', 'ok'); await flush(gm, ana); assert.strictEqual(ana.session.get('map/after'), 'ok');
  ana.page.failRoom('revoked'); await soon(40);
  assert.strictEqual(ana.transport.state().isLive, false, 'a terminal loss is not retried'); assert.strictEqual(ana.transport.state().errorCode, 'revoked');
});
atest('net-claude: the writer sends the latest body once per burst and never overlaps writes to one document', async () => {
  const written = []; let inFlight = 0, worstOverlap = 0;
  const writer = Kit.net.claude.coalescingWriter({
    delayMs: 2, onError: (error) => written.push('error:' + error.message),
    write: async (id, body) => { worstOverlap = Math.max(worstOverlap, ++inFlight); await soon(10); written.push(id + '=' + body.value); inFlight--; if (body.value === 'bad') throw new Error('refused'); },
  });
  ['a1', 'a2', 'a3'].forEach((value) => writer.put('a', { value })); writer.put('b', { value: 'b1' });
  await soon(6); writer.put('a', { value: 'a4' }); writer.put('a', { value: 'bad' }); // arrives while a3 is being written
  await soon(60);
  same(written.filter((line) => line.startsWith('a')), ['a=a3', 'a=bad'], 'intermediate bodies are skipped, the last one always lands');
  assert.ok(written.includes('b=b1') && written.includes('error:refused')); assert.strictEqual(worstOverlap, 2, 'at most one write per document (a and b overlap, a and a never)');
});
atest('net.open: one call gives a working table anywhere; a solo table is kept in storage; hosted tables converge', async () => {
  const solo = await Kit.net.open({ validate: (key, value, from) => from.admin === true });
  assert.strictEqual(solo.isHosted, false); assert.strictEqual(solo.me.isAdmin(), true); assert.strictEqual(solo.state().role, 'gm');
  solo.net.set('score', 3); assert.strictEqual(solo.net.get('score'), 3); solo.close();
  const storage = mem();
  const first = await Kit.net.open({ table: 'Camp', storage }); first.net.set('scene', 'cave'); first.net.set('gone', 1); first.net.delete('gone'); first.close();
  const second = await Kit.net.open({ table: 'Camp', storage });
  assert.strictEqual(second.net.get('scene'), 'cave', 'reloaded from storage'); assert.strictEqual(second.net.has('gone'), false, 'a deletion is remembered too');
  const other = await Kit.net.open({ table: 'Other', storage });
  assert.strictEqual(other.net.get('scene'), undefined, 'tables are kept apart by name'); second.close(); other.close();
  storage.set('net:camp', [['ok', { v: 1, ver: [5, 'you'] }], ['bad', { v: 1, ver: [1e308, 'x'] }], 'junk', ['worse']]);
  const repaired = await Kit.net.open({ table: 'Camp', storage });
  assert.deepStrictEqual([repaired.net.get('ok'), repaired.net.get('bad')], [1, undefined], 'damaged or impossible stored entries are skipped, the rest load'); repaired.close();
  const platform = createFakePlatform(Kit.net.claude.capabilities);
  const rule = (key, value, from) => from.admin === true || key === 'hand/' + from.by;
  const gm = await Kit.net.open({ claude: platform.view({ id: 'u_gm', level: 'admin' }).claude, validate: rule, ...FAST_TIMING });
  const ana = await Kit.net.open({ claude: platform.view({ id: 'u_ana', level: 'interact' }).claude, validate: rule, ...FAST_TIMING });
  assert.ok(gm.isHosted && gm.me.isAdmin() && !ana.me.isAdmin() && ana.me.by === 'u_ana');
  gm.net.set('deck', 52); ana.net.set('hand/u_ana', ['7C']);
  assert.strictEqual(ana.net.set('deck', 0), false, 'a write the rule refuses is not even made locally'); assert.strictEqual(ana.net.patch('hand/u_ana', { 1: 'QH' }), true);
  await soon(120); // both sessions tick themselves
  assert.strictEqual(ana.net.get('deck'), 52); assert.strictEqual(gm.net.get('hand/u_ana')[0], '7C'); assert.strictEqual(gm.net.get('deck'), 52, 'the rule holds on the hosted table');
  gm.close(); ana.close();
});
// ---- tabletop rules (kit/tabletop.js): shared value shapes, who may change what, fog, turn order, ink ----
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', 'tabletop.js'), 'utf8'), sandbox, { filename: 'tabletop.js' });
/** A table on a loopback hub: a game master and players, each a session running the tabletop rules, already seeded. */
function tableWith(playerIds, owners = {}) {
  const hub = Kit.net.loopback();
  const sit = (id) => {
    let rules = () => false;
    const session = Kit.net.session(Kit.net.withSender(hub.join(id), (sender) => ({ admin: sender.by === 'gm' })), { validate: (...change) => rules(...change) });
    rules = Kit.tabletop.rulesFor(session);
    return session;
  };
  const gm = sit('gm'), players = playerIds.map(sit), all = [gm, ...players];
  Kit.tabletop.starterEntries(owners).forEach(([key, value]) => gm.set(key, value));
  drain(...all);
  return { gm, players, sync: () => drain(...all) };
}
const tokenAt = (session, id) => session.get(Kit.tabletop.KEYS.token(id));

test('tabletop: the starter scene is well formed and every value in it passes its own cleaning', () => {
  const { STARTER, TERRAIN, cleanScene, cleanToken, cleanSheet, starterEntries, KEYS, boardOf, isWalkable } = Kit.tabletop;
  const entries = new Map(starterEntries({ wren: 'you' })), read = (key) => entries.get(key);
  assert.strictEqual(Kit.tabletop.activeSceneId(read), STARTER.stage, 'the table opens on a scene that exists');
  STARTER.scenes.forEach((row) => {
    assert.ok(row.map.every((line) => line.length === row.map[0].length), `${row.id}: every map row has the same width`);
    assert.ok(row.map.every((line) => [...line].every((character) => TERRAIN[character])), `${row.id}: every map character is known terrain`);
    const scene = cleanScene(read(KEYS.scene(row.id))), board = boardOf(read, row.id);
    assert.ok(scene && isWalkable(board.get(scene.entry.x, scene.entry.y)), `${row.id}: the party can stand on the entry`);
    const joinsTwoOpenCells = (door) => [[1, 0], [0, 1]].some(([stepX, stepY]) => isWalkable(board.get(door.x + stepX, door.y + stepY)) && isWalkable(board.get(door.x - stepX, door.y - stepY)));
    assert.ok(board.find((terrain) => terrain.isDoor).every(joinsTwoOpenCells), `${row.id}: no door opens onto a wall`);
  });
  STARTER.tokens.forEach((row) => {
    const token = cleanToken(read(KEYS.token(row.id)));
    assert.ok(token && cleanSheet(read(KEYS.sheet(row.id))), row.id);
    assert.ok(isWalkable(boardOf(read, token.scene).get(token.x, token.y)), `${row.id} starts on open ground`);
  });
  assert.strictEqual(read(KEYS.token('wren')).owner, 'you'); assert.strictEqual(read(KEYS.token('ash')).owner, null);
  assert.strictEqual(boardOf(read, 'nowhere'), null); assert.strictEqual(boardOf(read, null), null, 'no scene, no board');
});
test('tabletop: cleaning rejects out-of-range, mistyped and oversized values instead of repairing them', () => {
  const { cleanToken, cleanSheet, cleanScene, cleanTurn, cleanInk, cleanRoll, cleanPing, blankSheet } = Kit.tabletop;
  const good = { scene: 'cellars', name: 'Wren', color: '#d9902f', x: 1, y: 2, hp: 5, hpMax: 9, conditions: ['down'], owner: null, kind: 'pc', hidden: false, sight: 8 };
  assert.ok(cleanToken(good)); assert.strictEqual(Object.keys(cleanToken({ ...good, junk: 'x'.repeat(999) })).includes('junk'), false, 'unknown fields are not carried');
  [{ hp: 10 }, { hp: -1 }, { x: 1.5 }, { x: 40 }, { color: 'red' }, { color: '#12345' }, { name: 'n'.repeat(25) }, { name: 7 }, { conditions: ['down', 'down'] }, { conditions: ['cursed'] }, { owner: '' }, { kind: 'boss' }, { hidden: 0 }, { sight: 31 }, { scene: 'Bad Id' }, { scene: undefined }]
    .forEach((flaw) => assert.strictEqual(cleanToken({ ...good, ...flaw }), null, JSON.stringify(flaw)));
  [null, 'token', [good]].forEach((notAToken) => assert.strictEqual(cleanToken(notAToken), null));
  assert.ok(cleanSheet(blankSheet())); assert.strictEqual(cleanSheet({ ...blankSheet(), stats: { might: 0, agility: 0, wits: 0 } }), null, 'a missing stat');
  assert.strictEqual(cleanSheet({ ...blankSheet(), notes: 'n'.repeat(601) }), null); assert.strictEqual(cleanSheet({ ...blankSheet(), stats: { ...blankSheet().stats, might: 11 } }), null);
  assert.ok(cleanSheet({ ...blankSheet(), moves: [{ name: 'Blade', notation: '1d8+3' }] }));
  [[{ name: 'Blade', notation: 'lots' }], [{ name: '', notation: 'd6' }], [{ name: 'Blade', notation: 'd6', extra: 1 }], Array(5).fill({ name: 'Blade', notation: 'd6' })].forEach((moves) => assert.strictEqual(cleanSheet({ ...blankSheet(), moves }), null, JSON.stringify(moves).slice(0, 60)));
  assert.strictEqual(cleanSheet({ ...blankSheet(), guard: 41 }), null); assert.strictEqual(cleanSheet({ ...blankSheet(), speed: -1 }), null);
  const scene = { name: 'S', width: 10, height: 10, fog: true, rule: 'alternating', unitsPerCell: 5, unitName: 'ft', entry: { x: 1, y: 1 } };
  assert.ok(cleanScene(scene)); assert.strictEqual(cleanScene({ ...scene, rule: 'toString' }), null, 'an inherited property name is not a rule'); assert.strictEqual(cleanScene({ ...scene, width: 400 }), null);
  assert.strictEqual(cleanScene({ ...scene, entry: { x: 10, y: 1 } }), null, 'an entry off the board');
  assert.ok(Kit.tabletop.cleanStage({ scene: 'yard' })); assert.strictEqual(Kit.tabletop.cleanStage({ scene: '../x' }), null);
  assert.ok(cleanTurn({ order: ['a', 'b'], scores: { a: 3, b: 1 }, index: 1, round: 2 }));
  assert.strictEqual(cleanTurn({ order: ['a', 'a'], scores: { a: 3 }, index: 0, round: 1 }), null, 'a token cannot be in the order twice');
  assert.strictEqual(cleanTurn({ order: ['a'], scores: { a: 3 }, index: 1, round: 1 }), null, 'index past the end');
  assert.ok(cleanInk({ color: '#000000', points: [0, 0, 20, 20] })); assert.strictEqual(cleanInk({ color: '#000000', points: [0, 0, 20] }), null, 'odd coordinate count');
  assert.strictEqual(cleanInk({ color: '#000000', points: Array(2 * Kit.tabletop.LIMITS.INK_POINTS_PER_CHUNK + 2).fill(0) }), null, 'too many points for one message');
  assert.strictEqual(cleanRoll({ notation: '2d6+1', seed: 7, label: 'Might' }).plan.text, '2d6+1');
  [{ notation: '999d6', seed: 7, label: '' }, { notation: 'd20', seed: -1, label: '' }, { notation: 'd20', seed: 7, label: 'l'.repeat(41) }, { notation: '<b>', seed: 7, label: '' }, null].forEach((bad) => assert.strictEqual(cleanRoll(bad), null, JSON.stringify(bad)));
  assert.ok(cleanPing({ x: 3.5, y: 2 })); assert.strictEqual(cleanPing({ x: Infinity, y: 0 }), null); assert.strictEqual(cleanPing({ x: 'a', y: 0 }), null);
});
test('tabletop rules: a player moves and edits only their own token, never through walls, and may claim a free seat', () => {
  const { gm, players: [ana, ben], sync } = tableWith(['ana', 'ben'], { wren: 'ana' });
  const move = (session, id, fields) => { session.set(Kit.tabletop.KEYS.token(id), { ...tokenAt(session, id), ...fields }); sync(); };
  move(ana, 'wren', { x: 3, y: 16, hp: 10, conditions: ['shaken'] });
  same([tokenAt(gm, 'wren').x, tokenAt(ben, 'wren').hp, tokenAt(gm, 'wren').conditions[0]], [3, 10, 'shaken'], 'own token: accepted everywhere');
  move(ben, 'wren', { x: 5 }); assert.strictEqual(tokenAt(gm, 'wren').x, 3, "someone else's token: ignored");
  move(ana, 'wren', { x: 0, y: 16 }); assert.strictEqual(tokenAt(gm, 'wren').x, 3, 'into a wall: ignored');
  move(ana, 'wren', { x: 3, y: 15 }); assert.strictEqual(tokenAt(gm, 'wren').y, 16, 'onto a crate: ignored');
  move(ana, 'wren', { hpMax: 99, hp: 99 }); assert.strictEqual(tokenAt(gm, 'wren').hpMax, 22, 'raising your own maximum: ignored');
  move(ana, 'wren', { hidden: true }); assert.strictEqual(tokenAt(ben, 'wren').hidden, false, 'hiding yourself: ignored');
  move(ana, 'wren', { junk: 1 }); assert.strictEqual(tokenAt(gm, 'wren').junk, undefined, 'extra fields: ignored');
  move(ben, 'ash', { owner: 'ben' }); assert.strictEqual(tokenAt(gm, 'ash').owner, 'ben', 'a free player character can be claimed');
  move(ana, 'ash', { owner: 'ana' }); assert.strictEqual(tokenAt(gm, 'ash').owner, 'ben', 'but not taken from its owner');
  move(ben, 'shade1', { owner: 'ben' }); assert.strictEqual(tokenAt(gm, 'shade1').owner, null, 'and the GM\'s creatures cannot be claimed');
  move(ben, 'ivy', { owner: 'ben', x: 1 }); assert.strictEqual(tokenAt(gm, 'ivy').owner, null, 'claiming may not change anything else');
  ana.delete(Kit.tabletop.KEYS.token('wren')); ana.set(Kit.tabletop.KEYS.token('extra'), tokenAt(gm, 'ash')); sync();
  assert.ok(tokenAt(gm, 'wren') && !tokenAt(gm, 'extra'), 'players neither remove nor add tokens');
  gm.delete(Kit.tabletop.KEYS.token('tam')); sync(); assert.strictEqual(tokenAt(ana, 'tam'), undefined, 'the GM may do all of that');
});
test('tabletop rules: sheets, doors, ink and the map follow ownership, adjacency and authorship', () => {
  const { KEYS, blankSheet, boardOf, isWalkable } = Kit.tabletop;
  const { gm, players: [ana, ben], sync } = tableWith(['ana', 'ben'], { wren: 'ana', ash: 'ben' });
  const sheet = { ...blankSheet(), notes: 'Carries the lamp.' };
  ana.set(KEYS.sheet('wren'), sheet); ben.set(KEYS.sheet('wren'), { ...sheet, notes: 'defaced' }); sync();
  assert.strictEqual(gm.get(KEYS.sheet('wren')).notes, 'Carries the lamp.');
  ana.set(KEYS.mapRow('cellars', 1), '................'); ana.set(KEYS.stage, { scene: 'yard' }); sync();
  assert.strictEqual(gm.get(KEYS.mapRow('cellars', 1))[0], '#', 'players never edit the map'); assert.strictEqual(gm.get(KEYS.stage).scene, 'cellars', 'or change the scene');
  ana.set(KEYS.token('wren'), { ...tokenAt(ana, 'wren'), scene: 'yard' }); sync(); assert.strictEqual(tokenAt(gm, 'wren').scene, 'cellars', 'or walk their piece into another scene');
  // Wren stands at (2,16); the nearest door is at (3,12), four cells away.
  ana.set(KEYS.door('cellars', 3, 12), 1); sync(); assert.strictEqual(gm.get(KEYS.door('cellars', 3, 12)), undefined, 'a door out of reach stays shut');
  gm.set(KEYS.token('wren'), { ...tokenAt(gm, 'wren'), x: 3, y: 13 }); sync();
  ana.set(KEYS.door('cellars', 3, 12), 1); ben.set(KEYS.door('cellars', 3, 5), 1); ana.set(KEYS.door('cellars', 2, 13), 1); sync();
  assert.strictEqual(gm.get(KEYS.door('cellars', 3, 12)), 1, 'beside it, it opens'); assert.strictEqual(gm.get(KEYS.door('cellars', 3, 5)), undefined); assert.strictEqual(gm.get(KEYS.door('cellars', 2, 13)), undefined, 'a floor cell is not a door');
  assert.ok(isWalkable(boardOf((key) => ben.get(key), 'cellars').get(3, 12)), 'and the board everyone computes now lets tokens through');
  ana.set(KEYS.door('cellars', 3, 12), 2); sync(); assert.strictEqual(gm.get(KEYS.door('cellars', 3, 12)), 1, 'only "open" or absent are door states');
  const stroke = { color: '#8c1c13', points: [0, 0, 40, 40] };
  ana.set(KEYS.ink('ana', 'cellars', 's1', 0), stroke); ben.set(KEYS.ink('ana', 'cellars', 's2', 0), stroke); ben.set(KEYS.ink('ben', 'cellars', 's1', 0), { ...stroke, points: [1] }); sync();
  assert.strictEqual(gm.keys('ink/').join(), 'ink/ana/cellars/s1.0', "ink is accepted only under its author's id and only when well formed");
  ben.delete(KEYS.ink('ana', 'cellars', 's1', 0)); sync(); assert.ok(gm.has(KEYS.ink('ana', 'cellars', 's1', 0)), "you cannot erase another player's ink");
  ana.delete(KEYS.ink('ana', 'cellars', 's1', 0)); sync(); assert.strictEqual(gm.keys('ink/').length, 0, 'but you can erase your own');
  const nobody = Kit.tabletop.rulesFor(gm);
  assert.strictEqual(nobody(KEYS.token('wren'), tokenAt(gm, 'wren'), { peer: 'x', by: null }, { v: tokenAt(gm, 'wren') }), false, 'a sender without an identity changes nothing');
});
test('tabletop: turn order sorts by roll, skips tokens that left, and only the acting player may end a turn', () => {
  const { KEYS, rollTurnOrder, nextTurn, blankSheet, tokensOf } = Kit.tabletop;
  const { gm, players: [ana, ben], sync } = tableWith(['ana', 'ben'], { wren: 'ana', ash: 'ben' });
  const sheetOf = (id) => gm.get(KEYS.sheet(id)) || blankSheet();
  const turn = rollTurnOrder(tokensOf(gm), sheetOf, Kit.rng(4));
  assert.strictEqual(turn.order.length, Kit.tabletop.STARTER.tokens.length); assert.ok(turn.order.every((id, index) => index === 0 || turn.scores[turn.order[index - 1]] >= turn.scores[id]), 'highest first');
  same(rollTurnOrder(tokensOf(gm), sheetOf, Kit.rng(4)), JSON.parse(JSON.stringify(turn)), 'same seed, same order');
  assert.strictEqual(rollTurnOrder([], sheetOf, Kit.rng(1)), null);
  const three = { order: ['a', 'b', 'c'], scores: { a: 9, b: 5, c: 1 }, index: 2, round: 1 };
  same([nextTurn(three).index, nextTurn(three).round], [0, 2], 'passing the end starts a round');
  same([nextTurn({ ...three, index: 0 }, (id) => id !== 'b').index, nextTurn({ ...three, index: 1 }, (id) => id === 'b').round], [2, 2], 'absent tokens are skipped, even all the way round');
  assert.strictEqual(nextTurn(three, () => false).index, 0, 'with nobody left the turn still advances');
  gm.set(KEYS.turn, { order: ['wren', 'ash'], scores: { wren: 15, ash: 9 }, index: 0, round: 1 }); sync();
  ben.set(KEYS.turn, nextTurn(ben.get(KEYS.turn))); sync(); assert.strictEqual(gm.get(KEYS.turn).index, 0, "ending someone else's turn: ignored");
  ana.set(KEYS.turn, { ...ana.get(KEYS.turn), index: 0, round: 5 }); sync(); assert.strictEqual(gm.get(KEYS.turn).round, 1, 'rewriting the round: ignored');
  ana.set(KEYS.turn, nextTurn(ana.get(KEYS.turn))); sync(); assert.strictEqual(ben.get(KEYS.turn).index, 1, 'ending your own turn: accepted');
});
test('tabletop: fog shows a player what their tokens see, spectators the party view, and hides what is unlit or hidden', () => {
  const { boardOf, tokensOf, eyesOf, visibleCells, isTokenShown, KEYS } = Kit.tabletop;
  const { gm, sync } = tableWith([], { wren: 'ana' });
  const board = boardOf((key) => gm.get(key), 'cellars'), tokens = tokensOf(gm, 'cellars'), byId = new Map(tokens);
  assert.strictEqual(tokensOf(gm).length - tokens.length, 2, 'tokens of other scenes are left out when a scene is named');
  const ana = { by: 'ana', isGm: false }, spectator = { by: 'zed', isGm: false }, master = { by: 'gm', isGm: true };
  same(eyesOf(tokens, ana).map((token) => token.name), ['Wren']);
  assert.strictEqual(eyesOf(tokens, spectator).length, 4, 'no token of your own: every player character');
  const lit = visibleCells(board, eyesOf(tokens, ana));
  const isLit = (x, y) => lit[y * board.w + x] === 1;
  assert.ok(isLit(2, 16) && isLit(0, 16) && isLit(7, 15), 'own cell, the wall beside it and the closed door are seen');
  assert.ok(!isLit(9, 15) && !isLit(3, 8), 'nothing beyond the closed door or in another room');
  assert.strictEqual(isTokenShown(byId.get('shade1'), ana, lit, board.w), false); assert.strictEqual(isTokenShown(byId.get('ash'), ana, lit, board.w), true);
  assert.strictEqual(isTokenShown(byId.get('warden'), master, lit, board.w), true, 'the GM sees hidden tokens');
  gm.set(KEYS.door('cellars', 7, 15), 1); sync();
  const litAfter = visibleCells(boardOf((key) => gm.get(key), 'cellars'), eyesOf(tokens, ana));
  assert.strictEqual(litAfter[15 * board.w + 9], 1, 'opening the door lets sight through');
  const everywhere = new Uint8Array(board.w * board.h).fill(1);
  assert.strictEqual(isTokenShown(byId.get('warden'), ana, everywhere, board.w), false, 'a hidden token stays hidden even on a lit cell');
  assert.strictEqual(isTokenShown({ ...byId.get('wren'), hidden: true }, ana, new Uint8Array(board.w * board.h), board.w), true, 'you always see your own');
});
test('tabletop: ink strokes are simplified, chunked under the message limit and survive the round trip', () => {
  const { packStroke, unpackInk, cleanInk, LIMITS, INK_STEPS_PER_CELL } = Kit.tabletop;
  assert.strictEqual(packStroke([{ x: 1, y: 1 }], '#000000').length, 0, 'a dot is not a stroke');
  const straight = packStroke(Array.from({ length: 50 }, (unused, step) => ({ x: step / 10, y: 2 })), '#000000');
  same(straight.map((chunk) => [...chunk.points]), [[0, 40, 98, 40]], 'a straight drag collapses to its two ends');
  const rng = Kit.rng(9);
  const scribble = Array.from({ length: 700 }, (unused, step) => ({ x: 8 + rng.range(-8, 8), y: 9 + rng.range(-9, 9) }));
  const chunks = packStroke(scribble, '#8c1c13');
  assert.ok(chunks.length > 1 && chunks.every((chunk) => cleanInk(chunk)), 'a long scribble needs several chunks, all valid');
  assert.ok(chunks.every((chunk) => Buffer.byteLength(JSON.stringify({ t: 'set', k: 'ink/' + 'u'.repeat(80) + '/' + 's'.repeat(24) + '/123456.99', e: { v: chunk, ver: [Date.now(), 'c0123456789'] } })) < 4096), 'each fits one 4 KiB message with the longest key');
  chunks.slice(1).forEach((chunk, index) => same(chunk.points.slice(0, 2), chunks[index].points.slice(-2), 'chunks share their joining point'));
  const unpacked = chunks.flatMap((chunk, index) => unpackInk(chunk).slice(index ? 1 : 0));
  assert.strictEqual(unpacked.length, 700, 'no point lost'); near(unpacked[699].x, Math.round(scribble[699].x * INK_STEPS_PER_CELL) / INK_STEPS_PER_CELL, 'snapped to the ink grid');
  assert.strictEqual(chunks[0].points.length, 2 * LIMITS.INK_POINTS_PER_CHUNK);
});
test('tabletop: the event gate lets a burst through and then holds the flood, per peer, until the window passes', () => {
  const allow = Kit.tabletop.eventGate(), { EVENTS_PER_WINDOW, EVENT_WINDOW_SECONDS } = Kit.tabletop.LIMITS;
  const accepted = Array.from({ length: EVENTS_PER_WINDOW + 5 }, () => allow('spammer', 10)).filter(Boolean).length;
  assert.strictEqual(accepted, EVENTS_PER_WINDOW); assert.strictEqual(allow('someone-else', 10), true, 'another peer is unaffected');
  assert.strictEqual(allow('spammer', 10 + EVENT_WINDOW_SECONDS + 0.01), true, 'and the gate reopens');
});
test('tabletop.seat refuses a participant\'s own forbidden writes before they are sent; presence is cleaned field by field', () => {
  const { KEYS, seat, starterEntries, cleanPresence } = Kit.tabletop;
  const hub = Kit.net.loopback();
  const stamped = (id) => Kit.net.withSender(hub.join(id), (sender) => ({ admin: sender.by === 'gm' }));
  const gm = seat(stamped('gm'), { by: 'gm', isGm: () => true }), ana = seat(stamped('ana'), { by: 'ana', isGm: () => false }), ghost = seat(stamped('ghost'), { by: null, isGm: () => false });
  starterEntries({ wren: 'ana' }).forEach(([key, value]) => assert.strictEqual(gm.put(key, value), true)); drain(gm.net, ana.net, ghost.net);
  const wren = ana.read(KEYS.token('wren'));
  assert.strictEqual(ana.put(KEYS.token('wren'), { ...wren, x: 3 }), true); assert.strictEqual(ana.read(KEYS.token('wren')).x, 3);
  assert.strictEqual(ana.put(KEYS.mapRow('cellars', 0), '....'), false, 'refused'); assert.strictEqual(ana.read(KEYS.mapRow('cellars', 0))[0], '#', 'and not applied locally either');
  assert.strictEqual(ana.mayPut(KEYS.token('ash'), { ...ana.read(KEYS.token('ash')), owner: 'ana' }), true, 'mayPut asks without writing'); assert.strictEqual(ana.read(KEYS.token('ash')).owner, null);
  assert.strictEqual(ana.put(KEYS.token('wren'), undefined), false, 'undefined means delete, and players do not delete tokens');
  assert.strictEqual(ghost.put(KEYS.token('ash'), { ...ghost.read(KEYS.token('ash')), owner: 'ghost' }), false, 'no identity, no writes');
  assert.strictEqual(gm.put(KEYS.token('tam'), undefined), true); assert.strictEqual(gm.read(KEYS.token('tam')), undefined);
  same(cleanPresence({ name: 'Ana', color: '#AABBCC', scene: 'yard', cursor: [1.5, 2], drag: ['wren', 3, 4], ruler: [0, 0, 5, 5], area: ['circle', 4, 4, 3] }), { name: 'Ana', color: '#AABBCC', scene: 'yard', cursor: { x: 1.5, y: 2 }, drag: { id: 'wren', x: 3, y: 4 }, ruler: [{ x: 0, y: 0 }, { x: 5, y: 5 }], area: { shape: 'circle', x: 4, y: 4, radius: 3 } });
  const nothing = { name: '', color: null, scene: null, cursor: null, drag: null, ruler: null, area: null };
  same(cleanPresence({ name: '<img onerror=x>'.repeat(3), color: 'javascript:1', scene: 'a/b', cursor: [1, NaN], drag: [7, 1, 1], ruler: [0, 0, 1e9, 0], area: ['constructor', 1, 1, 2] }), nothing, 'each bad field is dropped on its own');
  same(cleanPresence({ area: ['circle', 1, 1, 99] }), nothing, 'an area larger than the limit'); same(cleanPresence(undefined), nothing);
});
test('tabletop: light levels for players and game masters; a scripted stroll stays on open, free, reachable ground', () => {
  const { lightLevels, strollRoute, boardOf, tokensOf, isWalkable, starterEntries, seat } = Kit.tabletop;
  const levels = { inView: 1, remembered: 0.3, unseen: 0, gmUnseen: 0.5 };
  const visible = Uint8Array.from([1, 0, 0]), explored = Uint8Array.from([1, 1, 0]);
  same(Array.from(lightLevels(visible, explored, false, levels)).map((level) => Math.round(level * 10)), [10, 3, 0], 'player: in view, remembered, never seen');
  same(Array.from(lightLevels(visible, explored, true, levels)).map((level) => Math.round(level * 10)), [10, 5, 5], 'game master: nothing is black');
  const table = seat(Kit.net.loopback().join('gm'), { by: 'gm', isGm: () => true });
  starterEntries().forEach(([key, value]) => table.net.set(key, value));
  const board = boardOf(table.read, 'cellars'), tokens = tokensOf(table.net, 'cellars'), wren = new Map(tokens).get('wren');
  Array.from({ length: 25 }, (unused, seed) => strollRoute(board, tokens, wren, Kit.rng(seed), 4)).forEach((route) => {
    const end = route[route.length - 1];
    assert.ok(route.length > 1 && route[0].x === wren.x && route[0].y === wren.y, 'starts at the token and goes somewhere');
    assert.ok(route.every((cell) => isWalkable(board.get(cell.x, cell.y))), 'never through a wall or a crate');
    assert.ok(!tokens.some(([, other]) => other.x === end.x && other.y === end.y) && Math.abs(end.x - wren.x) <= 4 && Math.abs(end.y - wren.y) <= 4, 'ends on a free cell within reach');
  });
  const boxedIn = Kit.grid.parse(['###', '#.#', '###'], { '#': Kit.tabletop.TERRAIN['#'], '.': Kit.tabletop.TERRAIN['.'] });
  assert.strictEqual(strollRoute(boxedIn, [], { x: 1, y: 1 }, Kit.rng(1), 4), null, 'nowhere to go');
});
test('measure.area: bursts follow the distance rule, blocks are square, sizes are exact', () => {
  const centre = { x: 5, y: 5 }, cellsOf = (shape, radius, rule) => Kit.measure.area(shape, centre, radius, rule);
  assert.strictEqual(cellsOf('circle', 2, 'alternating').length, 21, '5-10-5: the corners two diagonals away cost three and are left out');
  assert.strictEqual(cellsOf('circle', 2, 'equal').length, 25, 'when diagonals cost one a burst is a square');
  assert.strictEqual(cellsOf('circle', 2, 'manhattan').length, 13, 'a diamond'); assert.strictEqual(cellsOf('square', 1).length, 9);
  assert.strictEqual(cellsOf('circle', 0).length, 1, 'radius zero is the centre cell'); same(cellsOf('circle', 0)[0], { x: 5, y: 5 });
  assert.ok(cellsOf('circle', 3).every((cell) => Kit.measure.between(centre, cell) <= 3) && cellsOf('circle', 3).some((cell) => cell.x === 8 && cell.y === 5));
  assert.throws(() => cellsOf('ring', 2), /unknown area shape/);
});
test('tabletop automations: harm clamps and marks "down", areas pick who is caught, the party travels to free cells by the entry', () => {
  const { harmed, tokensOn, partyTravel, arrivalCells, boardOf, tokensOf, cleanScene, cleanToken, starterEntries, blankSceneEntries, seat, KEYS, isWalkable } = Kit.tabletop;
  const table = seat(Kit.net.loopback().join('gm'), { by: 'gm', isGm: () => true });
  starterEntries().forEach(([key, value]) => table.net.set(key, value));
  const wren = cleanToken(table.read(KEYS.token('wren')));
  same([harmed(wren, 5).hp, harmed(wren, 500).hp, harmed(wren, -500).hp, harmed(wren, 2.6).hp], [13, 0, 22, 15], 'clamped to 0..max, rounded');
  assert.ok(harmed(wren, 500).conditions.includes('down') && cleanToken(harmed(wren, 500)), 'dropping to zero marks the token down, and it is still a valid token');
  same(harmed({ ...harmed(wren, 500), conditions: ['down', 'shaken'] }, -1).conditions, ['shaken'], 'healing above zero stands it up and keeps other conditions');
  same(harmed(harmed(wren, 500), 3).conditions, ['down'], 'harm on a downed token does not mark it twice');
  const inCellars = tokensOf(table.net, 'cellars');
  same(tokensOn(inCellars, Kit.measure.area('circle', { x: 3, y: 15 }, 1)).sort(), ['ash', 'ivy', 'wren'], 'a 5 ft burst centred between them catches three of the party');
  same(tokensOn(inCellars, []), []);
  const yard = boardOf(table.read, 'yard'), yardScene = cleanScene(table.read(KEYS.scene('yard')));
  const moves = partyTravel(tokensOf(table.net), yard, yardScene, 'yard');
  same(moves.map(([id]) => id).sort(), ['ash', 'ivy', 'tam', 'wren'], 'only player characters travel');
  assert.ok(moves.every(([, token]) => token.scene === 'yard' && isWalkable(yard.get(token.x, token.y)) && cleanToken(token)), 'onto open ground of the new scene');
  assert.strictEqual(new Set(moves.map(([, token]) => `${token.x},${token.y}`)).size, 4, 'each on a cell of their own');
  same([moves[0][1].x, moves[0][1].y], [yardScene.entry.x, yardScene.entry.y], 'the first arrives on the entry itself');
  moves.forEach(([id, token]) => table.put(KEYS.token(id), token));
  assert.strictEqual(partyTravel(tokensOf(table.net), yard, yardScene, 'yard').length, 0, 'travelling twice moves nobody');
  const crowded = arrivalCells(yard, yardScene.entry, tokensOf(table.net, 'yard'), 3);
  assert.ok(crowded.every((cell) => !moves.some(([, token]) => token.x === cell.x && token.y === cell.y)), 'occupied cells are not offered again');
  const blank = new Map(blankSceneEntries('vault', 'The Vault')), blankBoard = boardOf((key) => blank.get(key), 'vault');
  assert.ok(cleanScene(blank.get(KEYS.scene('vault'))) && isWalkable(blankBoard.get(1, 1)) && !isWalkable(blankBoard.get(0, 0)), 'a new scene is open floor inside a wall');
  const tiny = Kit.grid.parse(['#.#'], { '#': Kit.tabletop.TERRAIN['#'], '.': Kit.tabletop.TERRAIN['.'] });
  assert.strictEqual(partyTravel(tokensOf(table.net).map(([id, token]) => [id, { ...token, scene: 'cellars' }]), tiny, { entry: { x: 1, y: 0 } }, 'tiny').length, 1, 'a scene with one free cell takes one traveller; the rest stay put');
});
/** A plain copy of a value made inside the kit's sandbox, so two of them can be compared. */
const plain = (value) => JSON.parse(JSON.stringify(value));
const sceneOfSide = (side) => ({ name: 'S', width: side, height: side, fog: true, rule: 'alternating', unitsPerCell: 5, unitName: 'ft', entry: { x: 1, y: 1 } });
test('tabletop.configured: the largest board is an option, 40 a side unless a table says otherwise, and everything measured in cells follows it', () => {
  const { configured, LIMITS, cleanScene, cleanToken, cleanInk, cleanPing, cleanPresence } = Kit.tabletop;
  assert.strictEqual(LIMITS.BOARD_MAX, 40); assert.ok(cleanScene(sceneOfSide(40))); assert.strictEqual(cleanScene(sceneOfSide(41)), null, 'the default is as it was');
  const large = configured({ boardMax: 100 });
  assert.ok(large.cleanScene(sceneOfSide(100))); assert.strictEqual(large.cleanScene(sceneOfSide(101)), null); assert.strictEqual(large.LIMITS.BOARD_MAX, 100);
  assert.strictEqual(Kit.tabletop.LIMITS.BOARD_MAX, 40, 'configuring one table leaves the default table alone'); assert.strictEqual(cleanScene(sceneOfSide(41)), null);
  const farToken = { scene: 'keep', name: 'Wren', color: '#d9902f', x: 99, y: 99, hp: 5, hpMax: 9, conditions: [], owner: null, kind: 'pc', hidden: false, sight: 8 };
  const farInk = { color: '#000000', points: [0, 0, 99 * Kit.tabletop.INK_STEPS_PER_CELL, 99 * Kit.tabletop.INK_STEPS_PER_CELL] };
  assert.ok(large.cleanToken(farToken) && large.cleanInk(farInk) && large.cleanPing({ x: 99.5, y: 3 }) && large.cleanPresence({ cursor: [99, 3] }).cursor, 'a piece, a stroke, a ping and a pointer may be anywhere on the larger board');
  assert.ok(!cleanToken(farToken) && !cleanInk(farInk) && !cleanPing({ x: 99.5, y: 3 }) && !cleanPresence({ cursor: [99, 3] }).cursor, 'and nowhere off the default one');
  assert.strictEqual(large.cleanToken({ ...farToken, x: 100 }), null, 'the larger board has an edge too');
  same([{ ...farToken, x: 39, y: 3 }, { ...farToken, x: 40, y: 3 }].map(cleanToken).map(Boolean), [true, false], 'a cleaner handed straight to Array.map, which passes an index where a table\'s limits go, is the default table');
  const small = configured({ boardMax: 20 });
  assert.ok(small.cleanScene(sceneOfSide(20))); assert.strictEqual(small.cleanScene(sceneOfSide(21)), null, 'a table may also ask for less');
  assert.strictEqual(configured().LIMITS.BOARD_MAX, 40); assert.strictEqual(configured({}).cleanScene(sceneOfSide(41)), null, 'no option: the default');
  assert.ok(configured({ boardMax: LIMITS.BOARD_CEILING }).cleanScene(sceneOfSide(LIMITS.BOARD_CEILING)), 'accept arm: the ceiling itself');
  assert.strictEqual(large.configured({ boardMax: 50 }).LIMITS.BOARD_MAX, 50, 'a configured table configures another from the same defaults');
  assert.throws(() => configured({ boardMax: LIMITS.BOARD_CEILING + 1 }), new RegExp(`^Error: Kit\\.tabletop\\.configured: boardMax is ${LIMITS.BOARD_CEILING + 1}; fix: give a whole number of cells from ${LIMITS.BOARD_MIN} to ${LIMITS.BOARD_CEILING} \\(the default is 40\\)$`));
  for (const notASide of [LIMITS.BOARD_MIN - 1, 50.5, '100', null, Number.NaN]) assert.throws(() => configured({ boardMax: notASide }), /Kit\.tabletop\.configured: boardMax is .*fix: give a whole number of cells/, String(notASide));
  assert.throws(() => configured({ boardmax: 100 }), /^Error: Kit\.tabletop\.configured: unknown option "boardmax"; fix: the options are: boardMax$/);
});
test('tabletop: at the ceiling a map row, an edge row, a legend row and an ink chunk each still fit one message of the tightest transport', () => {
  const { LIMITS, KEYS } = Kit.tabletop, side = LIMITS.BOARD_CEILING, table = Kit.tabletop.configured({ boardMax: side });
  // A session refuses a value too large for its transport, so writing through one held to the hosted room's budget is the check.
  const tight = { ...Kit.net.loopback().join('gm'), maxBytes: Kit.net.claude.LIMITS.SESSION_MAX_BYTES };
  const session = Kit.net.session(tight, { validate: () => true }), longestSceneId = 's'.repeat(24), lastRow = side - 1;
  assert.throws(() => session.set(KEYS.mapRow(longestSceneId, lastRow), '#'.repeat(4000)), /too large for this transport/, 'the check can fail: an over-long row is refused');
  session.set(KEYS.mapRow(longestSceneId, lastRow), '#'.repeat(side));
  const fullEdgeRow = { north: '#'.repeat(side), west: '#'.repeat(side + 1) };
  assert.ok(table.cleanEdgeRow(fullEdgeRow)); session.set(KEYS.edgeRow(longestSceneId, side), fullEdgeRow);
  const wordiestTerrain = { id: 'i'.repeat(LIMITS.TERRAIN_NAME_LENGTH), label: 'l'.repeat(LIMITS.TERRAIN_NAME_LENGTH), blocksSight: false, blocksMove: false, moveCost: 0.123456789012345, isDoor: true };
  assert.ok(Kit.tabletop.cleanTerrain({ ...wordiestTerrain, moveCost: LIMITS.MOVE_COST_MIN })); session.set(KEYS.terrain(longestSceneId, '￿'), wordiestTerrain);
  const farthestInk = { color: '#000000', points: Array(2 * LIMITS.INK_POINTS_PER_CHUNK).fill(-side * Kit.tabletop.INK_STEPS_PER_CELL) };
  assert.ok(table.cleanInk(farthestInk)); session.set(KEYS.ink('u'.repeat(LIMITS.OWNER_ID_LENGTH), longestSceneId, '123456', 99), farthestInk);
  session.set(KEYS.edgeDoor(longestSceneId, side, side, 'north'), 1);
  assert.strictEqual(session.keys('').length, 5, 'all five were taken');
});
test('tabletop terrain is data: the seven built-in kinds by default, and any kind a scene supplies', () => {
  const { KEYS, TERRAIN, OPEN_DOOR, boardOf, cleanTerrain, moveCostOf, isWalkable, blocksSight, blankSceneEntries, LIMITS } = Kit.tabletop;
  const entries = new Map(blankSceneEntries('vault', 'The Vault')), read = (key) => entries.get(key);
  assert.ok(boardOf(read, 'vault').get(0, 0) === TERRAIN['#'] && boardOf(read, 'vault').get(1, 1) === TERRAIN['.'], 'with no legend a cell is the built-in row itself');
  const mud = { id: 'mud', label: 'Deep mud', blocksSight: false, blocksMove: false, moveCost: 3 };
  entries.set(KEYS.terrain('vault', 'm'), mud); entries.set(KEYS.mapRow('vault', 1), '#m' + '.'.repeat(13) + '#');
  same(boardOf(read, 'vault').get(1, 1), mud, "the scene's own kind"); assert.strictEqual(moveCostOf(boardOf(read, 'vault').get(1, 1)), 3);
  entries.set(KEYS.mapRow('vault', 2), '#?' + '.'.repeat(13) + '#');
  assert.strictEqual(boardOf(read, 'vault').get(1, 2), TERRAIN['#'], 'a character neither the scene nor the kit knows is still solid');
  // A scene may give a built-in character another meaning, for itself alone.
  entries.set(KEYS.terrain('vault', '~'), { id: 'ice', label: 'Ice', blocksSight: false, blocksMove: false, moveCost: 1.5 }); entries.set(KEYS.mapRow('vault', 3), '#~' + '.'.repeat(13) + '#');
  assert.strictEqual(boardOf(read, 'vault').get(1, 3).id, 'ice');
  blankSceneEntries('hall', 'The Hall').forEach(([key, value]) => entries.set(key, value)); entries.set(KEYS.mapRow('hall', 3), '#~m' + '.'.repeat(12) + '#');
  same([boardOf(read, 'hall').get(1, 3).id, boardOf(read, 'hall').get(2, 3).id], ['rough', 'wall'], "another scene keeps the kit's rough ground, and does not know the vault's mud");
  // Doors: a kind of the scene's own opens like the built-in one, and keeps its own cost underfoot.
  entries.set(KEYS.terrain('vault', 'G'), { id: 'gate', label: 'Gate', blocksSight: false, blocksMove: true, moveCost: 2, isDoor: true });
  entries.set(KEYS.mapRow('vault', 4), '#G+' + '.'.repeat(12) + '#');
  same([isWalkable(boardOf(read, 'vault').get(1, 4)), boardOf(read, 'vault').get(1, 4).isDoor, boardOf(read, 'vault').get(2, 4) === TERRAIN['+']], [false, true, true], 'shut');
  entries.set(KEYS.door('vault', 1, 4), 1); entries.set(KEYS.door('vault', 2, 4), 1);
  same(boardOf(read, 'vault').get(1, 4), { ...plain(OPEN_DOOR), moveCost: 2 }, 'open: it stops nothing and still costs 2 to step through');
  assert.strictEqual(boardOf(read, 'vault').get(2, 4), OPEN_DOOR, 'the built-in door opens to the same row as before');
  // A legend row that fails cleaning is not used.
  entries.set(KEYS.terrain('vault', '.'), { id: 'lava' }); assert.strictEqual(boardOf(read, 'vault').get(5, 5), TERRAIN['.']);
  assert.ok(Object.values(TERRAIN).every((terrain) => cleanTerrain(terrain)), 'accept arm: every built-in row is a valid row'); same(cleanTerrain({ ...mud, isDoor: false, colour: 'brown' }), mud, 'only the known fields are carried');
  const flaws = [{ id: '' }, { id: 7 }, { id: 'i'.repeat(LIMITS.TERRAIN_NAME_LENGTH + 1) }, { label: 'l'.repeat(LIMITS.TERRAIN_NAME_LENGTH + 1) }, { label: undefined }, { blocksSight: 1 }, { blocksMove: 'no' }, { moveCost: 0 }, { moveCost: -1 }, { moveCost: LIMITS.MOVE_COST_MIN / 2 }, { moveCost: LIMITS.MOVE_COST_MAX + 1 }, { moveCost: Infinity }, { moveCost: '2' }, { isDoor: 'yes' }];
  flaws.forEach((flaw) => assert.strictEqual(cleanTerrain({ ...mud, ...flaw }), null, JSON.stringify(flaw)));
  [null, 'mud', [mud]].forEach((notTerrain) => assert.strictEqual(cleanTerrain(notTerrain), null));
  same([cleanTerrain({ ...mud, moveCost: LIMITS.MOVE_COST_MIN }).moveCost, cleanTerrain({ ...mud, moveCost: LIMITS.MOVE_COST_MAX }).moveCost], [LIMITS.MOVE_COST_MIN, LIMITS.MOVE_COST_MAX], 'accept arm: both ends of the cost range');
  // Only the game master writes a legend, and every screen then builds the same board.
  const { gm, players: [ana], sync } = tableWith(['ana']);
  ana.set(KEYS.terrain('cellars', '#'), { ...mud }); sync(); assert.strictEqual(gm.get(KEYS.terrain('cellars', '#')), undefined, 'a player cannot turn the walls to mud');
  gm.set(KEYS.terrain('cellars', '~'), mud); sync(); assert.strictEqual(boardOf((key) => ana.get(key), 'cellars').get(2, 7).id, 'mud', 'the game master can change what a character means');
});
test('tabletop: walls and doors on cell boundaries travel as edge rows, and fog, routes and arrivals honour them', () => {
  const { KEYS, TERRAIN, boardOf, visibleCells, walkRoute, arrivalCells, cleanEdgeRow, blankSceneEntries, LIMITS } = Kit.tabletop;
  const entries = new Map(blankSceneEntries('vault', 'The Vault')), read = (key) => entries.get(key), SIDE = 16;
  assert.strictEqual(boardOf(read, 'vault').edges, null, 'a scene with no edge rows has no edges');
  // A thin wall down the west side of column 5, the whole height of the room (rows 1 to 14), with a door in it at row 7.
  for (let row = 1; row <= 14; row++) entries.set(KEYS.edgeRow('vault', row), { north: '', west: '     ' + (row === 7 ? '+' : '#') });
  const eye = { x: 2, y: 7, sight: 12 }, beyond = { x: 9, y: 7, sight: 12 };
  const seesAcross = (board) => [visibleCells(board, [eye])[beyond.y * SIDE + beyond.x], visibleCells(board, [beyond])[eye.y * SIDE + eye.x]];
  const shut = boardOf(read, 'vault');
  assert.strictEqual(shut.edges.rows.length, 14); same(shut.edges.at(5, 7, 'west'), { x: 5, y: 7, side: 'west', ...plain(TERRAIN['+']) }, 'an edge is its place and the terrain that stands on it');
  const litShut = visibleCells(shut, [eye]);
  assert.ok(litShut[7 * SIDE + 4] === 1 && litShut[7 * SIDE + 5] === 0 && litShut[3 * SIDE + 8] === 0, 'this side of the wall is seen, the far side is not');
  same(seesAcross(shut), [0, 0], 'neither side sees the other through the shut door');
  assert.strictEqual(walkRoute(shut, { x: 4, y: 7 }, { x: 5, y: 7 }), null, 'and there is no way round a wall that spans the room');
  same(arrivalCells(shut, { x: 1, y: 1 }, [], 500).filter((cell) => cell.x >= 5).length, 0, 'a party arriving on one side is not stood on the other');
  // Open the door: the key names the edge as board.edges.rows does.
  entries.set(KEYS.edgeDoor('vault', 5, 7, 'west'), 1);
  const open = boardOf(read, 'vault');
  same([open.edges.at(5, 7, 'west').id, open.edges.at(5, 6, 'west').id], ['door-open', 'wall']); same(seesAcross(open), [1, 1], 'through the open door each sees the other');
  same(walkRoute(open, { x: 4, y: 7 }, { x: 5, y: 7 }), [{ x: 4, y: 7 }, { x: 5, y: 7 }]);
  same(walkRoute(open, { x: 4, y: 6 }, { x: 5, y: 6 }), [{ x: 4, y: 6 }, { x: 4, y: 7 }, { x: 5, y: 7 }, { x: 5, y: 6 }], 'a piece beside the wall goes round through the door, with no diagonal past the door posts');
  assert.ok(arrivalCells(open, { x: 1, y: 1 }, [], 500).some((cell) => cell.x >= 5), 'and arrivals spill through it');
  // walkRoute takes the scene's distance rule and a cost cap, as Kit.measure.route does.
  same([walkRoute(open, { x: 1, y: 1 }, { x: 2, y: 2 }, { rule: 'equal', maxCost: 1 }) !== null, walkRoute(open, { x: 1, y: 1 }, { x: 2, y: 2 }, { maxCost: 1 }) !== null], [true, false]);
  // Walls on the rim of the board, and characters past the end of it, change nothing.
  const before = plain(visibleCells(open, [eye])), cellsBefore = arrivalCells(open, { x: 1, y: 1 }, [], 500).length;
  entries.set(KEYS.edgeRow('vault', 0), { north: '#'.repeat(SIDE) + '####', west: '#' }); entries.set(KEYS.edgeRow('vault', SIDE), { north: '#'.repeat(SIDE), west: '####' });
  entries.set(KEYS.edgeRow('vault', 3), { north: '', west: '     #' + ' '.repeat(10) + '#' + '#' });
  const rimmed = boardOf(read, 'vault');
  assert.strictEqual(rimmed.edges.rows.length, 14 + 1 + 2 * SIDE + 1, 'the rim rows are edges: one on the west rim, the north and south rims, one on the east rim; what lies past the board is dropped');
  same(visibleCells(rimmed, [eye]), before); assert.strictEqual(arrivalCells(rimmed, { x: 1, y: 1 }, [], 500).length, cellsBefore);
  // A space is nothing; a character the legend does not know is solid; a kind of the scene's own stands on an edge like any other.
  entries.set(KEYS.terrain('vault', 'W'), { id: 'window', label: 'Window', blocksSight: false, blocksMove: true, moveCost: 1 });
  entries.set(KEYS.edgeRow('vault', 10), { north: ' ?W', west: '' });
  const glazed = boardOf(read, 'vault');
  same([glazed.edges.at(0, 10, 'north'), glazed.edges.at(1, 10, 'north').id, glazed.edges.at(2, 10, 'north').id], [null, 'wall', 'window']);
  same([glazed.edges.stopsSight(2, 9, 2, 10), glazed.edges.stopsStep(2, 9, 2, 10), glazed.edges.stopsSight(1, 9, 1, 10)], [false, true, true], 'the window is seen through and not walked through');
  // What an edge row may be.
  same(cleanEdgeRow({ north: ' #', west: '', junk: 1 }), { north: ' #', west: '' }); assert.ok(cleanEdgeRow({ north: '', west: '' }), 'accept arm: an empty row');
  assert.ok(cleanEdgeRow({ north: '#'.repeat(LIMITS.BOARD_MAX), west: '#'.repeat(LIMITS.BOARD_MAX + 1) }), 'accept arm: a full row, rim included');
  [{ north: '#' }, { west: '#' }, { north: 1, west: '' }, { north: '', west: ['#'] }, { north: '#'.repeat(LIMITS.BOARD_MAX + 2), west: '' }, { north: '', west: '#'.repeat(LIMITS.BOARD_MAX + 2) }, null, '##', ['', '']].forEach((flaw) => assert.strictEqual(cleanEdgeRow(flaw), null, JSON.stringify(flaw)));
  entries.set(KEYS.edgeRow('vault', 10), { north: '####' }); assert.strictEqual(boardOf(read, 'vault').edges.at(1, 10, 'north'), undefined, 'a row that fails cleaning adds no edges');
});
test('tabletop rules: a player opens an edge door from either cell it separates, and never writes edge rows or a legend', () => {
  const { KEYS, boardOf } = Kit.tabletop;
  const { gm, players: [ana, ben], sync } = tableWith(['ana', 'ben'], { wren: 'ana', ash: 'ben' });
  // Wren stands at (2, 16) and Ash at (4, 15). A door on the north side of Wren's cell, a wall on its west side.
  gm.set(KEYS.edgeRow('cellars', 16), { north: '  +', west: '  #' }); sync();
  const doorKey = KEYS.edgeDoor('cellars', 2, 16, 'north');
  ben.set(doorKey, 1); sync(); assert.strictEqual(gm.get(doorKey), undefined, 'a player whose piece is on neither side cannot open it');
  ana.set(doorKey, 2); sync(); assert.strictEqual(gm.get(doorKey), undefined, 'only "open" or absent are door states');
  ana.set(doorKey, 1); sync(); assert.strictEqual(gm.get(doorKey), 1, 'standing on one of its two cells, she opens it');
  assert.strictEqual(boardOf((key) => ben.get(key), 'cellars').edges.stopsStep(2, 16, 2, 15), false, 'and the board everyone builds lets pieces through');
  ben.delete(doorKey); sync(); assert.strictEqual(gm.get(doorKey), 1, 'nor can he shut it from where he stands');
  gm.set(KEYS.token('ash'), { ...tokenAt(gm, 'ash'), x: 2, y: 15 }); sync();
  ben.delete(doorKey); sync(); assert.strictEqual(gm.get(doorKey), undefined, 'from the cell on its other side, he can');
  ana.set(KEYS.edgeDoor('cellars', 2, 16, 'west'), 1); sync(); assert.strictEqual(gm.get(KEYS.edgeDoor('cellars', 2, 16, 'west')), undefined, 'a wall is not a door, even for the piece beside it');
  ana.set(KEYS.edgeDoor('cellars', 3, 16, 'north'), 1); sync(); assert.strictEqual(gm.get(KEYS.edgeDoor('cellars', 3, 16, 'north')), undefined, 'nor is a boundary with nothing on it');
  ana.set(KEYS.edgeRow('cellars', 16), { north: '', west: '' }); ana.set(KEYS.edgeRow('cellars', 3), { north: '####', west: '' }); sync();
  same([gm.get(KEYS.edgeRow('cellars', 16)), gm.get(KEYS.edgeRow('cellars', 3))], [{ north: '  +', west: '  #' }, null], 'players neither remove nor add walls');
  assert.throws(() => KEYS.edgeDoor('cellars', 2, 16, 'south'), /^Error: Kit\.tabletop\.KEYS\.edgeDoor: side is "south"; fix: name the edge as board\.edges\.rows does, by its "north" or "west" side$/);
  // Accept arm for the cell doors that were there before: nothing about them has changed.
  gm.set(KEYS.token('wren'), { ...tokenAt(gm, 'wren'), x: 3, y: 13 }); sync(); ana.set(KEYS.door('cellars', 3, 12), 1); sync(); assert.strictEqual(gm.get(KEYS.door('cellars', 3, 12)), 1);
});
test('tabletop.boardEntries: a board made elsewhere goes onto the table through scene, legend, map and edge keys, and comes back the same', () => {
  const { KEYS, TERRAIN, boardOf, boardEntries, cleanScene, cleanTerrain, cleanEdgeRow, configured, splitKey, seat, LIMITS } = Kit.tabletop;
  // Cells as a map reader hands them over: the kit's terrain fields, `isDoor` on every one, names of its own.
  const cellOf = (id, label, facts) => ({ id, label, blocksSight: false, blocksMove: false, moveCost: 1, isDoor: false, ...facts });
  const OPEN = cellOf('open', 'Open ground'), WALL_CELL = cellOf('wall', 'Wall', { blocksSight: true, blocksMove: true }), DOOR_CELL = cellOf('door', 'Door', { blocksSight: true, blocksMove: true, isDoor: true });
  const CURTAIN = cellOf('curtain', 'Curtain', { blocksSight: true }), SCREE = cellOf('rough', 'Rough ground', { moveCost: 2 });
  const WIDTH = 60, HEIGHT = 50;
  const cellAt = (x, y) => (x === 0 || y === 0 || x === WIDTH - 1 || y === HEIGHT - 1 ? WALL_CELL : x === 20 ? (y === 25 ? DOOR_CELL : WALL_CELL) : x === 30 && y % 5 === 0 ? CURTAIN : (x + y) % 11 === 0 ? SCREE : OPEN);
  const made = Kit.grid(WIDTH, HEIGHT, { fill: cellAt });
  const madeEdges = [...Array.from({ length: 12 }, (unused, index) => ({ x: 40, y: 10 + index, side: 'east', ...(index === 6 ? DOOR_CELL : WALL_CELL) })), { x: 45, y: HEIGHT - 1, side: 'south', ...WALL_CELL }, { x: WIDTH - 1, y: 7, side: 'east', ...CURTAIN }];
  const settings = { name: 'The Keep', fog: true, rule: 'equal', unitsPerCell: 5, unitName: 'ft', entry: { x: 2, y: 2 } };
  assert.throws(() => boardEntries('keep', settings, made, madeEdges), /^Error: Kit\.tabletop\.boardEntries: the board is 60 by 50 cells and this table takes boards from 4 to 40 a side; fix: build the table with Kit\.tabletop\.configured\(\{ boardMax: 60 \}\) \(at most 128\)$/, 'the default table says how to take a board this size');
  const table = configured({ boardMax: 64 }), entries = table.boardEntries('keep', settings, made, madeEdges), stored = new Map(entries), read = (key) => stored.get(key);
  // What travels: one scene, a legend row for each kind the kit does not already have, one key per board row, one per row that holds an edge.
  const countOf = (kind) => entries.filter(([key]) => splitKey(key).kind === kind).length;
  same([countOf('scene'), countOf('terrain'), countOf('map'), countOf('edge'), entries.length], [1, 3, HEIGHT, 12 + 1 + 1, 1 + 3 + HEIGHT + 14], 'walls and doors use the built-in characters; open ground, curtain and scree need a legend row each');
  assert.ok(table.cleanScene(read(KEYS.scene('keep'))) && entries.every(([key, value]) => splitKey(key).kind !== 'terrain' || cleanTerrain(value)) && entries.every(([key, value]) => splitKey(key).kind !== 'edge' || table.cleanEdgeRow(value)), 'every value passes its own cleaning');
  assert.ok(entries.every(([key, value]) => splitKey(key).kind !== 'map' || (typeof value === 'string' && value.length === WIDTH && JSON.stringify(value).length === WIDTH + 2)), 'a map row is one character a cell, and none that costs two on the wire');
  const back = table.boardOf(read, 'keep');
  same([back.w, back.h], [WIDTH, HEIGHT]);
  made.each((cell, x, y) => assert.deepStrictEqual(plain(back.get(x, y)), plain(cleanTerrain(cell)), `cell (${x}, ${y})`));
  assert.ok(back.get(0, 0) === TERRAIN['#'] && back.get(20, 25) === TERRAIN['+'], 'a cell that says what a built-in kind says is that kind');
  same(back.edges.rows.map((row) => [row.x, row.y, row.side, row.id]).sort(), plain(Kit.edges(madeEdges).rows.map((row) => [row.x, row.y, row.side, row.id]).sort()), 'the same edges, on the same boundaries, rim included');
  same([back.edges.at(40, 16, 'east').isDoor, back.edges.at(40, 15, 'east').blocksMove, back.edges.at(WIDTH - 1, 7, 'east').blocksSight, back.edges.at(WIDTH - 1, 7, 'east').blocksMove], [true, true, true, false]);
  // Over a real table: the game master writes every entry, a player's screen builds the same board from what it hears.
  const hub = Kit.net.loopback(), stamped = (id) => Kit.net.withSender(hub.join(id), (sender) => ({ admin: sender.by === 'gm' }));
  const gm = table.seat(stamped('gm'), { by: 'gm', isGm: () => true }), ana = table.seat(stamped('ana'), { by: 'ana', isGm: () => false });
  entries.forEach(([key, value]) => assert.strictEqual(gm.put(key, value), true, key)); drain(gm.net, ana.net);
  const heard = table.boardOf(ana.read, 'keep');
  same(heard.snapshot(), plain(back.snapshot()), 'every cell arrives'); same(heard.edges.rows, plain(back.edges.rows), 'and every edge');
  assert.strictEqual(boardOf(ana.read, 'keep'), null, 'a screen on the default table does not take a scene this large');
  // The rules of the configured table let a player move a piece where the default table has no board.
  const farPiece = { scene: 'keep', name: 'Wren', color: '#d9902f', x: 45, y: 30, hp: 5, hpMax: 9, conditions: [], owner: 'ana', kind: 'pc', hidden: false, sight: 8 };
  gm.put(KEYS.token('wren'), farPiece); drain(gm.net, ana.net);
  same([ana.put(KEYS.token('wren'), { ...farPiece, x: 46 }), ana.put(KEYS.token('wren'), { ...farPiece, x: 20, y: 24 })], [true, false], 'onto open ground 46 cells along, and not into a wall');
  drain(gm.net, ana.net); assert.strictEqual(gm.read(KEYS.token('wren')).x, 46, 'and the game master\'s screen, on the same table, takes the move');
  // Replacing a scene: what it had is cleared first, or the old walls would stand on the new board.
  const writeWithoutEdges = () => table.boardEntries('keep', settings, made).forEach(([key, value]) => gm.put(key, value));
  writeWithoutEdges(); drain(gm.net, ana.net);
  assert.strictEqual(table.boardOf(ana.read, 'keep').edges.rows.length, 14, 'written over the old scene, the new board keeps the old edge rows');
  const boardKeysOf = (net) => KEYS.boardPrefixes('keep').flatMap((prefix) => net.keys(prefix));
  gm.put(KEYS.door('keep', 20, 25), 1); assert.strictEqual(boardKeysOf(gm.net).length, 3 + HEIGHT + 14 + 1, 'the prefixes list the legend, map rows, edge rows and doors of the scene');
  boardKeysOf(gm.net).forEach((key) => gm.put(key, undefined)); writeWithoutEdges(); drain(gm.net, ana.net);
  same([table.boardOf(ana.read, 'keep').edges, boardKeysOf(ana.net).length], [null, 3 + HEIGHT], 'cleared and written again: only the new board');
  // The largest board a table can be configured for goes the same way.
  const ceiling = LIMITS.BOARD_CEILING, widest = configured({ boardMax: ceiling });
  const vast = widest.boardEntries('vast', settings, Kit.grid(ceiling, ceiling, { fill: (x, y) => ((x * 7 + y * 3) % 5 === 0 ? SCREE : OPEN) }), [{ x: ceiling - 1, y: ceiling - 1, side: 'south', ...WALL_CELL }]);
  const vastStored = new Map(vast), vastBoard = widest.boardOf((key) => vastStored.get(key), 'vast');
  same([vast.length, vastBoard.w, vastBoard.h, vastBoard.get(ceiling - 1, ceiling - 1).id, vastBoard.edges.rows.length], [1 + 2 + ceiling + 1, ceiling, ceiling, 'rough', 1]);
  // Refusals, each naming the cause and the fix.
  const tiny = (cell) => Kit.grid(4, 4, { fill: cell });
  assert.throws(() => boardEntries('keep', settings, Kit.grid(4, 4, { fill: (x, y) => (x === 2 && y === 1 ? { id: 'fog' } : OPEN) })), /^Error: Kit\.tabletop\.boardEntries: the cell at \(2, 1\) is not terrain.*fix: give every cell \{ id, label, blocksSight, blocksMove, moveCost \}/);
  assert.throws(() => boardEntries('Bad Id', settings, tiny(OPEN)), /Kit\.tabletop\.boardEntries: "Bad Id" is not a scene id; fix: use 1 to 24 lower case letters, digits or "-"/);
  assert.throws(() => boardEntries('keep', { ...settings, rule: 'hexes' }, tiny(OPEN)), /Kit\.tabletop\.boardEntries: the scene's settings are not valid.*fix: give name, fog, rule .* unitsPerCell, unitName and an entry cell on the board/);
  assert.throws(() => boardEntries('keep', settings, tiny(OPEN), [{ x: 4, y: 0, side: 'east', ...WALL_CELL }]), /Kit\.tabletop\.boardEntries: the edge on the west side of \(5, 0\) is off the 4 by 4 board; fix: name a side of a cell on the board/);
  assert.throws(() => boardEntries('keep', settings, tiny(OPEN), [{ x: 1, y: 1, side: 'east', id: 'haze' }]), /Kit\.tabletop\.boardEntries: the edge on the west side of \(2, 1\) is not terrain/);
  const tooManyKinds = Kit.grid(10, 10, { fill: (x, y) => cellOf('kind-' + (y * 10 + x), 'Kind') });
  assert.throws(() => boardEntries('keep', settings, tooManyKinds), /Kit\.tabletop\.boardEntries: the board has 100 kinds of terrain that are not built in, and a scene's legend holds at most \d+; fix: give cells that play the same the same id and label/);
  assert.ok(boardEntries('keep', settings, tiny(OPEN), [{ x: 3, y: 0, side: 'east', ...WALL_CELL }, { x: 0, y: 3, side: 'south', ...WALL_CELL }]).length > 0, 'accept arm: a small board, and edges on its rim');
});
// ---- tabletop on hexagons: a scene's tiling, hex edge rows, routes, fog and arrival ----
{
  const { KEYS, boardOf, cleanScene, cleanEdgeRow, configured, visibleCells, arrivalCells, walkRoute } = Kit.tabletop;
  const HEX_LAYOUTS = ['hex-pointy', 'hex-flat'];
  const BOARD_WIDTH = 10, BOARD_HEIGHT = 9;
  /** A cell with an even column and row, well inside the board, so each of its six neighbours is on it. */
  const MIDDLE_CELL = { x: 4, y: 4 };
  const SCENE_ID = 'hive';
  /** A sight reaches out to the rim of the last cell it covers: half a cell past its number. */
  const RIM_PAST_SIGHT = 0.5;
  /** A cell off the board's far corner, past any cell a board of this size holds. */
  const FAR_OFF_BOARD = { x: BOARD_WIDTH + 3, y: BOARD_HEIGHT + 3 };
  const cellOf = (id, label, facts) => ({ id, label, blocksSight: false, blocksMove: false, moveCost: 1, isDoor: false, ...facts });
  const OPEN = cellOf('open', 'Open ground'), WALL_CELL = cellOf('wall', 'Wall', { blocksSight: true, blocksMove: true }), DOOR_CELL = cellOf('door', 'Door', { blocksSight: true, blocksMove: true, isDoor: true });
  const settingsFor = (layout) => ({ name: 'The Hive', fog: true, rule: 'equal', unitsPerCell: 5, unitName: 'ft', entry: { x: 1, y: 1 }, ...(layout ? { tiling: layout } : {}) });
  const openBoard = () => Kit.grid(BOARD_WIDTH, BOARD_HEIGHT, { fill: () => OPEN });
  const table = configured({});
  /** The entries a board is written as, and the board a screen builds back from them. */
  const roundTrip = (settings, edges, board = openBoard()) => {
    const entries = table.boardEntries(SCENE_ID, settings, board, edges);
    const stored = new Map(entries);
    return { entries, stored, board: table.boardOf((key) => stored.get(key), SCENE_ID) };
  };
  const boardCells = Array.from({ length: BOARD_WIDTH * BOARD_HEIGHT }, (_unused, index) => ({ x: index % BOARD_WIDTH, y: Math.floor(index / BOARD_WIDTH) }));
  const isOnBoard = (cell) => cell.x >= 0 && cell.y >= 0 && cell.x < BOARD_WIDTH && cell.y < BOARD_HEIGHT;
  /** A wall on every side of every cell whose neighbour across it is off the board: the rim, as a map with a thin wall round it has. */
  const rimEdges = (layout) =>
    boardCells.flatMap((cell) =>
      Kit.edges.sidesFor(layout).filter((side) => !isOnBoard(Kit.edges.cellAcross(cell, side, layout))).map((side) => ({ x: cell.x, y: cell.y, side, ...WALL_CELL }))
    );
  /** Every side of the middle cell, as a wall, the first as a door. */
  const aroundMiddle = (layout) => Kit.edges.sidesFor(layout).map((side, index) => ({ x: MIDDLE_CELL.x, y: MIDDLE_CELL.y, side, ...(index === 0 ? DOOR_CELL : WALL_CELL) }));
  /** Cube coordinates of an offset cell: pointy layouts shift odd rows right, flat layouts shift odd columns down. */
  const cubeOf = (layout, cell) => (layout === 'hex-pointy' ? { q: cell.x - (cell.y - (cell.y & 1)) / 2, r: cell.y } : { q: cell.x, r: cell.y - (cell.x - (cell.x & 1)) / 2 });
  const cubeDistance = (layout, from, to) => {
    const first = cubeOf(layout, from), second = cubeOf(layout, to);
    return Math.max(Math.abs(first.q - second.q), Math.abs(first.r - second.r), Math.abs(first.q + first.r - second.q - second.r));
  };

  test('tabletop on hexagons: a board goes onto the table with its tiling and every hex side name, rim included, and comes back the same', () => {
    HEX_LAYOUTS.forEach((layout) => {
      const edges = [...rimEdges(layout), ...aroundMiddle(layout)];
      const { entries, stored, board } = roundTrip(settingsFor(layout), edges);
      assert.strictEqual(cleanScene(stored.get(KEYS.scene(SCENE_ID))).tiling, layout, layout + ': the scene carries its tiling');
      assert.strictEqual(board.tiling, layout, layout + ': and so does the board a screen builds');
      const given = Kit.edges(edges, layout).rows.map((row) => [row.x, row.y, row.side, row.id]).sort();
      same(board.edges.rows.map((row) => [row.x, row.y, row.side, row.id]).sort(), plain(given), layout + ': the same edges on the same boundaries');
      assert.ok(given.length > aroundMiddle(layout).length, layout + ': the rim added edges to those round the middle cell');
      edges.forEach((edge) => {
        const across = Kit.edges.cellAcross(edge, edge.side, layout);
        assert.strictEqual(board.edges.at(edge.x, edge.y, edge.side).id, edge.id, layout + ': ' + edge.side + ' of ' + edge.x + ',' + edge.y + ' from its own cell');
        assert.strictEqual(board.edges.at(across.x, across.y, Kit.edges.oppositeSide(edge.side, layout)).id, edge.id, layout + ': and from the cell across');
      });
      assert.strictEqual(board.edges.at(MIDDLE_CELL.x, MIDDLE_CELL.y, Kit.edges.sidesFor(layout)[0]).isDoor, true, layout + ': a door stays a door');
      assert.ok(entries.some(([key]) => key === KEYS.edgeRow(SCENE_ID, BOARD_HEIGHT)), layout + ': the rim past the last row has a row of its own');
      boardCells.forEach((cell) => assert.strictEqual(board.get(cell.x, cell.y).id, 'open', layout + ': the ground'));
    });
  });

  test('tabletop on hexagons: a board that says its tiling is written with it, a scene with none is squares, and a tiling that is not one is refused', () => {
    const tagged = openBoard();
    tagged.tiling = 'hex-flat';
    assert.strictEqual(roundTrip(settingsFor(null), [], tagged).board.tiling, 'hex-flat', 'the scene takes the tiling its board names');
    const squares = roundTrip(settingsFor(null), []);
    assert.strictEqual(squares.board.tiling, undefined, 'control: with no tiling anywhere the board is squares and names none');
    assert.ok(!('tiling' in cleanScene(squares.stored.get(KEYS.scene(SCENE_ID)))), 'and its scene names none');
    assert.strictEqual(cleanScene({ ...settingsFor('octagon'), width: BOARD_WIDTH, height: BOARD_HEIGHT }), null, 'a tiling the kit has no row for is not a scene');
    assert.ok(cleanScene({ ...settingsFor('hex-pointy'), width: BOARD_WIDTH, height: BOARD_HEIGHT }), 'accept arm: a pointy scene is');
    assert.throws(() => roundTrip(settingsFor('octagon'), []), /Kit\.tabletop\.boardEntries: the scene's settings are not valid/, 'boardEntries refuses it, naming the settings');
  });

  test('tabletop on hexagons: an edge row holds only the sides its tiling has, and an edge off the board, or on a side the tiling lacks, is refused', () => {
    assert.ok(table.cleanEdgeRow({ east: '  #' }, 'hex-pointy'), 'a pointy row may name east');
    assert.strictEqual(table.cleanEdgeRow({ east: '  #' }, 'hex-flat'), null, 'a flat row has no east side, so nothing in it is a side');
    same(table.cleanEdgeRow({ east: '#', north: '#' }, 'hex-pointy'), { east: '#' }, 'a side the layout lacks is dropped from a row that has a good one');
    assert.strictEqual(table.cleanEdgeRow({ east: '  #' }), null, 'control: squares want north and west');
    assert.ok(table.cleanEdgeRow({ north: '#', west: '#' }), 'accept arm: and take them');
    assert.throws(() => roundTrip(settingsFor('hex-pointy'), [{ x: 2, y: 2, side: 'north', ...WALL_CELL }]), /side "north"/, 'a square side name on a pointy board names the sides it has');
    assert.throws(() => roundTrip(settingsFor('hex-flat'), [{ ...FAR_OFF_BOARD, side: 'north', ...WALL_CELL }]), /is off the 10 by 9 board; fix: name a side of a cell on the board/, 'an edge with both its cells off the board');
    assert.throws(() => roundTrip(settingsFor('hex-pointy'), [{ x: BOARD_WIDTH, y: 2, side: 'east', ...WALL_CELL }]), /is off the 10 by 9 board/, 'and one that starts beyond the rim, though a neighbour of it is not');
    assert.ok(roundTrip(settingsFor('hex-pointy'), [{ x: BOARD_WIDTH - 1, y: 2, side: 'east', ...WALL_CELL }]).board.edges.rows.length === 1, 'accept arm: the wall on the board\'s own east rim');
  });

  test('tabletop.walkRoute on hexagons: a step goes to any of six neighbours, and round an edge that stops it, never across', () => {
    HEX_LAYOUTS.forEach((layout) => {
      const open = roundTrip(settingsFor(layout), []).board;
      boardCells.filter((cell) => cubeDistance(layout, MIDDLE_CELL, cell) <= 3).forEach((cell) => {
        const walk = walkRoute(open, MIDDLE_CELL, cell, { rule: 'equal' });
        assert.strictEqual(walk.length - 1, cubeDistance(layout, MIDDLE_CELL, cell), layout + ' to ' + cell.x + ',' + cell.y + ': as many steps as cells apart');
      });
      Kit.edges.sidesFor(layout).forEach((side) => {
        const next = Kit.edges.cellAcross(MIDDLE_CELL, side, layout);
        const walled = roundTrip(settingsFor(layout), [{ x: MIDDLE_CELL.x, y: MIDDLE_CELL.y, side, ...WALL_CELL }]).board;
        const around = walkRoute(walled, MIDDLE_CELL, next, { rule: 'equal' });
        assert.strictEqual(around.length, 3, layout + ' wall on the ' + side + ': two steps round it');
        assert.ok(!(around[1].x === next.x && around[1].y === next.y), layout + ' wall on the ' + side + ': not straight across');
        assert.strictEqual(walkRoute(open, MIDDLE_CELL, next, { rule: 'equal' }).length, 2, layout + ' ' + side + ': control, one step with no wall');
      });
    });
  });

  test('tabletop on hexagons: fog follows the edges between hexagons, and a party arrives on the nearest free cells it could walk to', () => {
    HEX_LAYOUTS.forEach((layout) => {
      const sides = Kit.edges.sidesFor(layout);
      const eye = { x: MIDDLE_CELL.x, y: MIDDLE_CELL.y, sight: 3 };
      const next = Kit.edges.cellAcross(MIDDLE_CELL, sides[2], layout);
      const open = roundTrip(settingsFor(layout), []).board;
      const walled = roundTrip(settingsFor(layout), [{ x: MIDDLE_CELL.x, y: MIDDLE_CELL.y, side: sides[2], ...WALL_CELL }]).board;
      const hexagons = Kit.tiling.of(layout), eyeCentre = hexagons.centre(MIDDLE_CELL);
      const withinSight = boardCells.filter((cell) => Math.hypot(hexagons.centre(cell).x - eyeCentre.x, hexagons.centre(cell).y - eyeCentre.y) <= eye.sight + RIM_PAST_SIGHT).map((cell) => cell.x + ',' + cell.y);
      const mask = visibleCells(open, [eye]);
      same(boardCells.filter((cell) => mask[cell.y * BOARD_WIDTH + cell.x] === 1).map((cell) => cell.x + ',' + cell.y), withinSight, layout + ': over open ground the eye sees the cells whose centres lie within its sight and half a cell, as hexagons lie');
      assert.strictEqual(mask[next.y * BOARD_WIDTH + next.x], 1, layout + ': control, the neighbour is seen over open ground');
      assert.strictEqual(visibleCells(walled, [eye])[next.y * BOARD_WIDTH + next.x], 0, layout + ': a wall on the boundary hides it');
      assert.strictEqual(visibleCells(walled, [eye])[Kit.edges.cellAcross(MIDDLE_CELL, sides[3], layout).y * BOARD_WIDTH + Kit.edges.cellAcross(MIDDLE_CELL, sides[3], layout).x], 1, layout + ': and not the neighbour on another side');
      const nearest = arrivalCells(open, MIDDLE_CELL, [], 7).map((cell) => cell.x + ',' + cell.y).sort();
      const expected = boardCells.filter((cell) => cubeDistance(layout, MIDDLE_CELL, cell) <= 1).map((cell) => cell.x + ',' + cell.y).sort();
      same(nearest, expected, layout + ': seven cells: the entry and its six neighbours');
      assert.strictEqual(arrivalCells(open, MIDDLE_CELL, [], 7)[0].x, MIDDLE_CELL.x, layout + ': the entry first');
      const occupied = arrivalCells(open, MIDDLE_CELL, [['wren', { x: MIDDLE_CELL.x, y: MIDDLE_CELL.y }]], 3);
      assert.ok(occupied.length === 3 && occupied.every((cell) => !(cell.x === MIDDLE_CELL.x && cell.y === MIDDLE_CELL.y)), layout + ': a cell with a piece on it is passed over');
      const ringed = roundTrip(settingsFor(layout), sides.map((side) => ({ x: MIDDLE_CELL.x, y: MIDDLE_CELL.y, side, ...WALL_CELL }))).board;
      same(arrivalCells(ringed, MIDDLE_CELL, [], 7).map((cell) => [cell.x, cell.y]), [[MIDDLE_CELL.x, MIDDLE_CELL.y]], layout + ': walled in on six sides, the party has only the entry');
    });
  });
}
// ---- end of tabletop kit tests ----
// ---- crowd + craft (kit/crowd.js, kit/craft.js): crowd pathing, grid collision, view sync, build-crafting decisions ----
// ---- the 2D board: camera, geometry, picture, gestures (kit/board-*.js) ----
// board-picture asks Kit.tiling which grid lines are heavier and Kit.walk where a path passes its budget, so they load before it.
for (const file of ['board-camera', 'board-geometry', 'walk', 'board-picture', 'board-gestures']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', file + '.js'), 'utf8'), sandbox, { filename: file + '.js' });
{
  const { boardCamera, boardGeometry, boardPicture, boardGestures } = Kit;
  /** Objects made in the sandbox are from another realm, so shapes are compared as JSON. */
  const same = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);
  const TERRAIN = Kit.tabletop.TERRAIN;
  /** A board from text rows, with edges. */
  const boardFrom = (rows, edges = []) => {
    const board = Kit.grid(rows[0].length, rows.length, { fill: (x, y) => TERRAIN[rows[y][x]] });
    board.edges = edges.length ? Kit.edges(edges) : null;
    return board;
  };
  const WALL = { blocksSight: true, blocksMove: true }, DOOR = { isDoor: true, blocksSight: true, blocksMove: true };
  const VIEW = { width: 800, height: 600 };

  test('board camera: a board point and its pixel convert both ways, about the centre of what no panel covers', () => {
    const camera = { x: 5, y: 5, zoom: 40 };
    same(boardCamera.toScreen(camera, VIEW, { x: 6, y: 5 }), { x: 440, y: 300 });
    const covered = { ...VIEW, insets: { left: 200, top: 100 } };
    same(boardCamera.focusOf(covered), { x: 500, y: 350 }, 'the focus is the centre of the uncovered part');
    same(boardCamera.toScreen(camera, covered, { x: 5, y: 5 }), { x: 500, y: 350 }, 'the camera point is drawn there, never under a panel');
    const pixel = { x: 123, y: 456 }, back = boardCamera.toScreen(camera, covered, boardCamera.toBoard(camera, covered, pixel));
    near(back.x, pixel.x, 'round trip x'); near(back.y, pixel.y, 'round trip y');
  });
  test('board camera: zooming keeps the board point under the pointer, and stops at the limits', () => {
    const camera = { x: 5, y: 5, zoom: 40 }, pixel = { x: 650, y: 120 };
    const under = boardCamera.toBoard(camera, VIEW, pixel);
    const zoomed = boardCamera.zoomedAt(camera, VIEW, pixel, 2);
    assert.strictEqual(zoomed.zoom, 80);
    const still = boardCamera.toBoard(zoomed, VIEW, pixel);
    near(still.x, under.x, 'anchor x'); near(still.y, under.y, 'anchor y');
    assert.strictEqual(boardCamera.zoomedAt(camera, VIEW, pixel, 1000).zoom, boardCamera.ZOOM_LIMITS.max);
    assert.strictEqual(boardCamera.zoomedAt(camera, VIEW, pixel, 0.0001).zoom, boardCamera.ZOOM_LIMITS.min);
    assert.strictEqual(boardCamera.zoomedAt(camera, VIEW, pixel, 1000, { min: 10, max: 60 }).zoom, 60, 'a caller may give its own limits');
  });
  test('board camera: two fingers spreading zoom about their middle, and moving together pan', () => {
    const camera = { x: 5, y: 5, zoom: 40 };
    const spread = boardCamera.pinched(camera, VIEW, [{ x: 350, y: 300 }, { x: 450, y: 300 }], [{ x: 300, y: 300 }, { x: 500, y: 300 }]);
    assert.strictEqual(spread.zoom, 80); near(spread.x, 5, 'the middle stays put');
    const slid = boardCamera.pinched(camera, VIEW, [{ x: 350, y: 300 }, { x: 450, y: 300 }], [{ x: 390, y: 300 }, { x: 490, y: 300 }]);
    assert.strictEqual(slid.zoom, 40); near(slid.x, 4, 'the board follows the fingers one cell right, so the camera looks one cell left');
    assert.strictEqual(boardCamera.pinched(camera, VIEW, [{ x: 1, y: 1 }, { x: 1, y: 1 }], [{ x: 1, y: 1 }, { x: 9, y: 1 }]).zoom, 40, 'fingers that start on one pixel have no spread to scale by');
  });
  test('board camera: fit shows the whole board in the uncovered part; held keeps the camera on the board', () => {
    const fitted = boardCamera.fit({ w: 20, h: 10 }, VIEW);
    same({ x: fitted.x, y: fitted.y }, { x: 10, y: 5 });
    assert.ok(20 * fitted.zoom <= 800 && 20 * fitted.zoom > 700, 'the board is as wide as the box allows, with a margin');
    const covered = boardCamera.fit({ w: 20, h: 10 }, { ...VIEW, insets: { left: 400 } });
    assert.ok(20 * covered.zoom <= 400, 'a panel over half the box halves the room');
    same(boardCamera.held({ x: -3, y: 99, zoom: 1000 }, { w: 20, h: 10 }), { x: 0, y: 10, zoom: boardCamera.ZOOM_LIMITS.max });
    same(boardCamera.panned({ x: 5, y: 5, zoom: 40 }, 80, -40), { x: 3, y: 6, zoom: 40 }, 'the board follows the hand, so the camera moves the other way');
  });
  test('board camera: the cells in view are clipped to the board; a point is brought into view by the least move', () => {
    same(boardCamera.cellsInView({ x: 5, y: 5, zoom: 40 }, VIEW, { w: 12, h: 8 }), { x0: 0, y0: 0, x1: 12, y1: 8 });
    same(boardCamera.cellsInView({ x: 50, y: 50, zoom: 100 }, VIEW, { w: 128, h: 128 }), { x0: 46, y0: 47, x1: 54, y1: 53 });
    const camera = { x: 5, y: 5, zoom: 40 };
    same(boardCamera.revealed(camera, VIEW, { x: 6, y: 6 }), camera, 'a point already inside moves nothing');
    same(boardCamera.revealed(camera, VIEW, { x: 20.5, y: 5 }), { x: 11.5, y: 5, zoom: 40 }, 'ten cells are half the box; one is kept as margin');
    assert.ok(boardCamera.isSame(camera, { x: 5, y: 5, zoom: 40 }) && !boardCamera.isSame(camera, { x: 5, y: 5, zoom: 41 }));
    near(boardCamera.between({ x: 0, y: 0, zoom: 10 }, { x: 10, y: 0, zoom: 40 }, 0.5).zoom, 20, 'zoom glides by equal ratios');
  });

  test('board geometry: snapping, footprints and who may be moved', () => {
    same(boardGeometry.cellAt({ x: 3.9, y: 2.01 }), { x: 3, y: 2 });
    same(boardGeometry.snap({ x: 3.9, y: 2.01 }), { x: 3.5, y: 2.5 });
    same(boardGeometry.snap({ x: 3.9, y: 2.01 }, 'corner'), { x: 4, y: 2 });
    same(boardGeometry.snap({ x: 3.9, y: 2.01 }, 'none'), { x: 3.9, y: 2.01 });
    assert.throws(() => boardGeometry.snap({ x: 0, y: 0 }, 'hex'), /unknown snap "hex"/);
    same(boardGeometry.footprint({ id: 'big', x: 3, y: 2, size: 2 }), [{ x: 3, y: 2 }, { x: 4, y: 2 }, { x: 3, y: 3 }, { x: 4, y: 3 }]);
    assert.strictEqual(boardGeometry.mayMove({ movePieces: ['a'] }, 'a'), true);
    assert.strictEqual(boardGeometry.mayMove({ movePieces: ['a'] }, 'b'), false);
    assert.strictEqual(boardGeometry.mayMove({ movePieces: 'all' }, 'b'), true);
    assert.strictEqual(boardGeometry.mayMove(undefined, 'a'), false, 'a spectator moves nothing');
  });
  test('board geometry: pieces on one cell share it, a large piece is never shrunk, and the fallen lie beneath', () => {
    const pieces = [{ id: 'a', x: 1, y: 1 }, { id: 'b', x: 1, y: 1 }, { id: 'ogre', x: 3, y: 0, size: 2 }, { id: 'fallen', x: 0, y: 5, states: ['down'] }];
    const placed = boardGeometry.placedPieces(pieces, (piece) => (piece.states || []).includes('down'));
    same(placed.map((row) => row.piece.id), ['fallen', 'ogre', 'a', 'b'], 'the fallen first, then by row');
    const byId = Object.fromEntries(placed.map((row) => [row.piece.id, row]));
    assert.ok(byId.a.span < 1 && byId.a.span === byId.b.span && byId.a.x < byId.b.x, 'two share a cell side by side, each smaller');
    same({ x: byId.ogre.x, y: byId.ogre.y, span: byId.ogre.span }, { x: 4, y: 1, span: 2 }, 'a size 2 piece is centred on its four cells');
    assert.strictEqual(boardGeometry.stackSlots(7).length, 7, 'every piece on a crowded cell has a slot');
    assert.strictEqual(boardGeometry.pieceAt(pieces, { x: 1.7, y: 1.7 }).id, 'b');
    assert.strictEqual(boardGeometry.pieceAt(pieces, { x: 1.3, y: 1.3 }).id, 'a');
    assert.strictEqual(boardGeometry.pieceAt(pieces, { x: 4.6, y: 1.5 }).id, 'ogre', 'a large piece is hit anywhere on its disc');
    assert.strictEqual(boardGeometry.pieceAt(pieces, { x: 3.05, y: 0.05 }), null, 'the corner of its cells is outside its disc');
    assert.strictEqual(boardGeometry.pieceAt([{ id: 'under', x: 2, y: 2, states: ['down'] }, { id: 'over', x: 2, y: 2 }], { x: 2.5, y: 2.5 }, () => false), null, 'between two sharers is ground');
  });
  test('board geometry: a press off every disc is the piece whose centre is nearest within reach; on a disc, the disc\'s piece; a tie has one answer', () => {
    // Two pieces two cells apart along a row: a at (1, 1) and c at (3, 1), centres (1.5, 1.5) and (3.5, 1.5), discs of radius 0.42.
    const row = [{ id: 'a', x: 1, y: 1 }, { id: 'c', x: 3, y: 1 }];
    const WIDE_REACH = 1.2;
    const SHORT_REACH = 0.9;
    const middle = { x: 2.5, y: 1.5 };
    const nearerA = { x: 2.3, y: 1.5 };
    const nearerC = { x: 2.7, y: 1.5 };
    const onDiscA = { x: 1.8, y: 1.5 };
    assert.strictEqual(boardGeometry.pieceNear(row, nearerA, undefined, WIDE_REACH).id, 'a', 'the nearest centre wins: 0.8 cells from a, 1.2 from c');
    assert.strictEqual(boardGeometry.pieceNear(row, nearerC, undefined, WIDE_REACH).id, 'c', 'and the other way: 0.8 from c');
    assert.strictEqual(boardGeometry.pieceNear(row, middle, undefined, WIDE_REACH).id, 'c', 'a tie (1 cell from each) goes to the piece drawn last, on top');
    assert.strictEqual(boardGeometry.pieceNear([row[1], row[0]], middle, undefined, WIDE_REACH).id, 'a', 'drawn last means last in drawing order: the caller\'s order on one row');
    assert.strictEqual(boardGeometry.pieceNear(row, middle, undefined, SHORT_REACH), null, 'outside the reach of every centre: nothing');
    assert.strictEqual(boardGeometry.pieceNear(row, nearerA), null, 'no reach: discs only, as pieceAt');
    assert.strictEqual(boardGeometry.pieceNear(row, onDiscA, undefined, 0).id, 'a', 'on a disc with no reach: its piece');
    // A large piece's disc holds the press although a small piece's centre is nearer: the disc wins.
    const overlapping = [{ id: 'big', x: 0, y: 0, size: 3 }, { id: 'small', x: 2, y: 2 }];
    const onBigNearSmall = { x: 2.2, y: 2 };
    assert.strictEqual(boardGeometry.pieceNear(overlapping, onBigNearSmall, undefined, 1).id, 'big', 'on the big disc (0.86 from its centre) though 0.58 from the small one');
    assert.strictEqual(boardGeometry.pieceAt(overlapping, onBigNearSmall).id, 'big', 'control: pieceAt agrees it is on the big disc');
  });
  test('board geometry: a ruler counts as the table\'s rule counts, run by run, in the table\'s units', () => {
    same(boardGeometry.rulerDistance([{ x: 0.5, y: 0.5 }, { x: 3.5, y: 4.5 }]), { cells: 5, distance: 25, label: '25 ft' });
    assert.strictEqual(boardGeometry.rulerDistance([{ x: 0.5, y: 0.5 }, { x: 3.5, y: 4.5 }], { rule: 'equal' }).distance, 20);
    assert.strictEqual(boardGeometry.rulerDistance([{ x: 0.5, y: 0.5 }, { x: 3.5, y: 4.5 }], { rule: 'manhattan' }).distance, 35);
    assert.strictEqual(boardGeometry.rulerDistance([{ x: 0.5, y: 0.5 }, { x: 3.5, y: 4.5 }], { rule: 'euclidean' }).distance, 25);
    assert.strictEqual(boardGeometry.rulerDistance([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }]).distance, 35, 'waypoints add their runs');
    same(boardGeometry.rulerDistance([{ x: 0.5, y: 0.5 }, { x: 2.5, y: 0.5 }], { unitsPerCell: 1.5, unitName: 'm' }), { cells: 2, distance: 3, label: '3 m' });
    assert.strictEqual(boardGeometry.rulerDistance([{ x: 0.5, y: 0.5 }, { x: 6.5, y: 0.5 }], { rule: (from, to) => 2 * Math.abs(to.x - from.x) }).cells, 12, 'a rule may be a function of the two cells');
    assert.strictEqual(boardGeometry.rulerDistance([{ x: 1, y: 1 }]).distance, 0);
    assert.throws(() => boardGeometry.rulerDistance([], { rule: 'hexes' }), /unknown distance rule "hexes"/);
  });
  test('board geometry: a walked path keeps the 5-10-5 rhythm round corners, and a hand that retraces shortens it', () => {
    const zigzag = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }, { x: 3, y: 1 }, { x: 4, y: 0 }];
    assert.strictEqual(boardGeometry.pathDistance(zigzag).distance, 30, 'four diagonals are 5, 10, 5, 10');
    assert.strictEqual(boardGeometry.pathDistance([{ x: 0, y: 0 }]).distance, 0);
    const out = boardGeometry.pathExtended([{ x: 0, y: 0 }], { x: 3, y: 0 });
    same(out, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }], 'a jump is filled with the cells between');
    same(boardGeometry.pathExtended(out, { x: 2, y: 0 }), out.slice(0, 3), 'stepping back takes the last step off');
    assert.strictEqual(boardGeometry.pathExtended(out, { x: 3, y: 0 }), out, 'staying put changes nothing');
  });
  test('board geometry: template cells are those whose centre is inside the shape', () => {
    const keys = (cells) => cells.map((cell) => cell.x + ',' + cell.y).join(' ');
    assert.strictEqual(keys(boardGeometry.templateCells({ shape: 'square', origin: { x: 5, y: 5 }, size: 10 })), '4,4 5,4 4,5 5,5');
    assert.strictEqual(boardGeometry.templateCells({ shape: 'circle', origin: { x: 5, y: 5 }, size: 10 }).length, 12, 'the corners of the 4 x 4 block are outside a 2 cell radius');
    assert.strictEqual(keys(boardGeometry.templateCells({ shape: 'line', origin: { x: 5, y: 5.5 }, size: 15, direction: 0 })), '5,5 6,5 7,5');
    assert.strictEqual(keys(boardGeometry.templateCells({ shape: 'line', origin: { x: 5.5, y: 5 }, size: 10, direction: Math.PI / 2 })), '5,5 5,6', 'a quarter turn clockwise points down the rows');
    assert.strictEqual(boardGeometry.templateCells({ shape: 'line', origin: { x: 5, y: 5 }, size: 10, width: 10, direction: 0 }).length, 4, 'a line two cells wide');
    const east = boardGeometry.templateCells({ shape: 'cone', origin: { x: 5, y: 5 }, size: 15, direction: 0 });
    assert.ok(east.length > 0 && east.every((cell) => cell.x >= 5), 'a cone to the east covers nothing to the west');
    const west = boardGeometry.templateCells({ shape: 'cone', origin: { x: 5, y: 5 }, size: 15, direction: Math.PI });
    assert.ok(west.length === east.length && west.every((cell) => cell.x < 5), 'turned round, it mirrors');
    assert.strictEqual(boardGeometry.templateCells({ shape: 'circle', origin: { x: 5, y: 5 }, size: 3 }, { unitsPerCell: 1.5, unitName: 'm' }).length, 12, 'sizes are in the table\'s units');
    assert.throws(() => boardGeometry.templateCells({ shape: 'star', origin: { x: 0, y: 0 }, size: 5 }), /unknown template shape "star"/);
  });
  test('board geometry: an eraser takes the marks whose ink it touches, and only those the person may erase', () => {
    const marks = [
      { id: 'stroke', owner: 'ann', kind: 'stroke', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }] },
      { id: 'box', owner: 'bob', kind: 'box', points: [{ x: 0, y: 2 }, { x: 4, y: 6 }] },
      { id: 'ring', owner: 'ann', kind: 'circle', points: [{ x: 10, y: 10 }, { x: 12, y: 10 }] },
      { id: 'note', owner: 'bob', kind: 'text', text: 'Trap', points: [{ x: 6, y: 0 }] },
      { id: 'broken', owner: 'bob', kind: 'line', points: [{ x: 1, y: 1 }] },
    ];
    const ids = (list) => list.map((mark) => mark.id).join(' ');
    assert.strictEqual(ids(boardGeometry.marksAt(marks, { x: 2, y: 0.1 }, 0.2)), 'stroke');
    assert.strictEqual(ids(boardGeometry.marksAt(marks, { x: 2, y: 4 }, 0.2)), '', 'the inside of a box is not its ink');
    assert.strictEqual(ids(boardGeometry.marksAt(marks, { x: 4.1, y: 4 }, 0.2)), 'box');
    assert.strictEqual(ids(boardGeometry.marksAt(marks, { x: 10, y: 12.1 }, 0.2)), 'ring', 'a circle is hit on its rim');
    assert.strictEqual(ids(boardGeometry.marksAt(marks, { x: 10, y: 10 }, 0.2)), '', 'and not at its centre');
    assert.strictEqual(ids(boardGeometry.marksAt(marks, { x: 6.5, y: 0.3 }, 0.1)), 'note', 'a note is hit on its words');
    assert.strictEqual(boardGeometry.markDistance(marks[4], { x: 1, y: 1 }), Infinity, 'a mark too short to draw is never hit');
    assert.strictEqual(ids(boardGeometry.erasable(marks, { erase: 'all' }, 'ann')), 'stroke box ring note broken');
    assert.strictEqual(ids(boardGeometry.erasable(marks, { erase: 'own' }, 'ann')), 'stroke ring');
    assert.strictEqual(ids(boardGeometry.erasable(marks, { erase: 'own' }, null)), '', 'nobody owns marks without an id');
    assert.strictEqual(ids(boardGeometry.erasable(marks, { erase: 'none' }, 'ann')), '');
    assert.strictEqual(ids(boardGeometry.erasable(marks, undefined, 'ann')), '');
  });
  test('board geometry: the door under a point is the one filling its cell, or the nearest on its rim within reach', () => {
    const board = boardFrom(['..+', '...'], [{ x: 0, y: 0, side: 'east', ...DOOR }, { x: 0, y: 1, side: 'north', isDoor: true, blocksSight: false, blocksMove: false }, { x: 1, y: 1, side: 'east', ...WALL }]);
    same(boardGeometry.doorAt(board, { x: 2.5, y: 0.5 }, 0.2), { x: 2, y: 0, side: null, isOpen: false });
    same(boardGeometry.doorAt(board, { x: 0.9, y: 0.4 }, 0.2), { x: 1, y: 0, side: 'west', isOpen: false }, 'pressed from the west of it');
    same(boardGeometry.doorAt(board, { x: 1.1, y: 0.4 }, 0.2), { x: 1, y: 0, side: 'west', isOpen: false }, 'and from the east: the same door');
    same(boardGeometry.doorAt(board, { x: 0.5, y: 1.1 }, 0.2), { x: 0, y: 1, side: 'north', isOpen: true }, 'an open door says so');
    assert.strictEqual(boardGeometry.doorAt(board, { x: 0.5, y: 0.5 }, 0.2), null, 'the middle of a cell is no door');
    assert.strictEqual(boardGeometry.doorAt(board, { x: 1.9, y: 1.5 }, 0.2), null, 'a wall is not a door');
    same(boardGeometry.brushCells({ x: 0.5, y: 0.5 }, 1, { w: 3, h: 2 }), [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }], 'a brush is clipped to the board');
  });

  test('board picture: nothing of an unseen cell is in the ground, and a terrain with no look is drawn by what it does', () => {
    const board = boardFrom(['.#~', '...']);
    const light = [1, 0.45, 0, 1, 0, 1];
    const runs = boardPicture.ground(board, light);
    same(runs.map((run) => [run.lookId, run.cells]), [['floor', [0, 0, 0, 1, 2, 1]], ['wall', [1, 0]]], 'the rough cell at (2, 0) and the floor at (1, 1) have no light, so they are in no run');
    same(boardPicture.ground(board, null).map((run) => run.cells.length / 2), [4, 1, 1], 'with no light map every cell is lit');
    const cutBoard = { w: 2, h: 1, get: (x) => (x === 0 ? TERRAIN['.'] : null) };
    same(boardPicture.ground(cutBoard, [1, 1]).map((run) => run.cells), [[0, 0]], 'a cell the board holds nothing for is not drawn, whatever its light');
    assert.strictEqual(boardPicture.lookOf({ id: 'lava', blocksSight: false, blocksMove: false, moveCost: 3 }).id, 'rough');
    assert.strictEqual(boardPicture.lookOf({ id: 'cliff', blocksSight: true, blocksMove: true }).id, 'wall');
    assert.strictEqual(boardPicture.lookOf({ id: 'lava' }, { ...boardPicture.TERRAIN_LOOKS, lava: { fill: '#f40' } }).look.fill, '#f40', 'a product adds a row');
    same(boardPicture.ground(board, null, { x0: 0, y0: 1, x1: 2, y1: 2 }).map((run) => run.cells), [[0, 1, 1, 1]], 'only the range asked for is walked');
    same([4, 12, 40].map(boardPicture.detailFor), ['flat', 'plain', 'full']);
  });
  test('board picture: a wall or door is drawn only beside a seen cell, as what it is', () => {
    const board = boardFrom(['....', '....'], [
      { x: 0, y: 0, side: 'east', ...WALL }, { x: 2, y: 0, side: 'east', ...WALL }, { x: 0, y: 1, side: 'north', ...DOOR },
      { x: 1, y: 1, side: 'north', isDoor: true, blocksSight: false, blocksMove: false }, { x: 0, y: 1, side: 'west', blocksMove: true }, { x: 1, y: 0, side: 'north', blocksSight: true },
    ]);
    const light = [1, 1, 0, 0, 1, 1, 0, 0];
    const drawn = boardPicture.walls(board, light);
    same(drawn.map((segment) => segment.kind).sort(), ['door', 'door-open', 'low', 'veil', 'wall'], 'the wall between the two dark cells at (2, 0) and (3, 0) is not in the list');
    same(drawn.find((segment) => segment.kind === 'wall'), { x0: 1, y0: 0, x1: 1, y1: 1, kind: 'wall' }, 'the east side of (0, 0) runs down the line x = 1');
    same(drawn.find((segment) => segment.kind === 'door'), { x0: 0, y0: 1, x1: 1, y1: 1, kind: 'door' });
    assert.strictEqual(boardPicture.walls(board, [0, 0, 0, 0, 0, 0, 0, 0]).length, 0);
    assert.strictEqual(boardPicture.walls(boardFrom(['..']), null).length, 0, 'a board without edges has none');
  });
  test('board picture: the fog is one byte of darkness a cell, with a dark rim, and unseen ground is black', () => {
    const board = { w: 2, h: 1, get: (x) => (x === 0 ? TERRAIN['.'] : null) };
    const fog = boardPicture.fog(board, [0.45, 1]);
    same({ x0: fog.x0, y0: fog.y0, columns: fog.columns, rows: fog.rows }, { x0: -1, y0: -1, columns: 4, rows: 3 });
    same(Array.from(fog.darkness), [255, 255, 255, 255, 255, 140, 255, 255, 255, 255, 255, 255], 'dimmed ground is part dark; a cell with no terrain is black though its light says 1');
    assert.strictEqual(fog.isClear, false);
    const open = boardPicture.fog(boardFrom(['..']), null, { x0: 0, y0: 0, x1: 1, y1: 1 });
    same(Array.from(open.darkness), [255, 255, 255, 255, 0, 0, 255, 255, 255], 'the rim of a range holds the real neighbours: (1, 0) is lit, off the board is dark');
    same([boardPicture.lightAt(board, [0.45, 1], 0, 0), boardPicture.lightAt(board, [0.45, 7], 1, 0), boardPicture.lightAt(board, [0.45, 1], 2, 0), boardPicture.lightAt(board, null, 0, 0), boardPicture.lightAt(board, [-1, 1], 0, 0)], [0.45, 1, 0, 1, 0]);
  });

  /**
   * The darkness (0 to 255) a softened fog is drawn with at a board point: the texel grid is laid over the board scaled up with smoothing,
   * so a point between texel middles reads the blend of the four round it, as the canvas draws it.
   */
  const drawnDarknessAt = (texels, point) => {
    const across = ((point.x - texels.x0) / texels.width) * texels.columns - 0.5, down = ((point.y - texels.y0) / texels.height) * texels.rows - 0.5;
    const column = Math.floor(across), row = Math.floor(down), alongShare = across - column, downShare = down - row;
    const at = (atColumn, atRow) => texels.darkness[Math.min(texels.rows - 1, Math.max(0, atRow)) * texels.columns + Math.min(texels.columns - 1, Math.max(0, atColumn))];
    const top = at(column, row) * (1 - alongShare) + at(column + 1, row) * alongShare;
    const bottom = at(column, row + 1) * (1 - alongShare) + at(column + 1, row + 1) * alongShare;
    return Math.round(top * (1 - downShare) + bottom * downShare);
  };
  /** Two rooms split by the line x = 4: the west one seen, the east one not. A wall runs down the line with a door in it at row 2; a second wall at x = 6 stands between two cells nobody sees. */
  const WALLED = {
    board: () => boardFrom(['........', '........', '........', '........', '........'], [
      ...[0, 1, 3, 4].map((y) => ({ x: 3, y, side: 'east', ...WALL })), { x: 3, y: 2, side: 'east', ...DOOR },
      ...[0, 1, 2, 3, 4].map((y) => ({ x: 5, y, side: 'east', ...WALL })),
    ]),
    light: (level) => Array.from({ length: 8 * 5 }, (_unused, index) => (index % 8 < 4 ? level : 0)),
    /** The clearest the line of a seen wall may be drawn (a quarter dark at most), and the least dark a wall line is without the walls handed in (the negative control). */
    mostAtWall: 64, leastWithoutWalls: 200,
  };
  /** The softened fog of the two rooms, with the walls a viewer is shown handed in (or none, or the ones given). */
  const walledFog = ({ shade, walls } = {}) => {
    const board = WALLED.board(), light = WALLED.light(1);
    const texels = boardPicture.shadeTexels(boardPicture.fog(board, light, undefined, shade), Kit.boardCamera.tilingOf(board), 4, 1e6);
    return boardPicture.softShade(texels, { walls: walls === undefined ? boardPicture.walls(board, light) : walls });
  };
  test('board picture: the fog ends behind a seen wall, so the wall and its near face read clear and the ground beyond stays fully dark', () => {
    const fogged = walledFog();
    const atWall = drawnDarknessAt(fogged, { x: 4, y: 1.5 }), atDoor = drawnDarknessAt(fogged, { x: 4, y: 2.5 }), nearFace = drawnDarknessAt(fogged, { x: 3.9, y: 1.5 });
    assert.ok(atWall <= WALLED.mostAtWall, 'the line of a seen wall is clear (darkness ' + atWall + ')');
    assert.ok(atDoor <= WALLED.mostAtWall, 'and of a seen door (darkness ' + atDoor + ')');
    assert.ok(nearFace <= WALLED.mostAtWall, 'and the ground at its near face (darkness ' + nearFace + ')');
    same([0.5, 1, 1.5].map((beyond) => drawnDarknessAt(fogged, { x: 4 + beyond, y: 1.5 })), [255, 255, 255], 'half a cell, a cell and a cell and a half beyond the wall is fully dark');
    const unseenTexelsLit = [];
    for (let row = 0; row < fogged.rows; row++) {
      for (let column = 0; column < fogged.columns; column++) {
        const x = fogged.x0 + ((column + 0.5) * fogged.width) / fogged.columns;
        if (x > 4.3 && fogged.darkness[row * fogged.columns + column] < 255) unseenTexelsLit.push([column, row]);
      }
    }
    same(unseenTexelsLit, [], 'no texel past the foot of the wall is lit, along its whole length');
    const without = drawnDarknessAt(walledFog({ walls: [] }), { x: 4, y: 1.5 });
    assert.ok(without >= WALLED.leastWithoutWalls, 'with no walls handed in, the wall line is under the fog as before (darkness ' + without + '): the measure can go red');
  });
  test('board picture: a wall nobody sees, and a seen wall in the dark, stay under the fog', () => {
    const fogged = walledFog();
    same(drawnDarknessAt(fogged, { x: 6, y: 1.5 }), 255, 'the wall between two unseen cells is in no list, and dark');
    const handedIn = walledFog({ walls: [{ x0: 6, y0: 0, x1: 6, y1: 5, kind: 'wall' }] });
    same(drawnDarknessAt(handedIn, { x: 6, y: 1.5 }), 255, 'handed one anyway, the fog does not light it: neither side of it is seen ground');
    const unlit = walledFog({ shade: { ambient: 0 } });
    same([drawnDarknessAt(unlit, { x: 4, y: 1.5 }), drawnDarknessAt(unlit, { x: 3.5, y: 1.5 })], [255, 255], 'seen but with no light on it, the room and its wall stay dark');
    assert.throws(() => boardPicture.softShade(fogged, { wallFootCells: -1 }), /wallFootCells/);
  });
  test('board picture: overlays become cells with their rim, a path through centres, and templates as cells', () => {
    same(boardPicture.rimOf([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]).length, 8, 'a 2 x 2 block has eight sides facing out');
    const shapes = boardPicture.overlayShapes({
      reach: { budget: 30, cells: [{ x: 1, y: 1, cost: 5 }] }, path: { cells: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }, targets: [{ x: 4, y: 4, kind: 'ally' }, { x: 5, y: 5 }],
      templates: [{ id: 'burst', shape: 'square', origin: { x: 5, y: 5 }, size: 10, colour: '#f00' }],
    });
    assert.strictEqual(shapes.reach.rim.length, 4);
    same(shapes.path.points, [{ x: 1.5, y: 1.5 }, { x: 2.5, y: 2.5 }]);
    same(shapes.targets.map((target) => target.colour), ['--board-good', '--board-danger'], 'a kind picks its look; none is a target');
    same([shapes.templates[0].cells.length, shapes.templates[0].rim.length, shapes.templates[0].length], [4, 8, 2]);
    same(boardPicture.overlayShapes(), { reach: null, path: null, targets: [], templates: [] });
    // A path may carry a label for each step (what Kit.walk.labels gives): each is drawn at its cell's centre, and the path knows where it passes its budget.
    same([shapes.path.labels, shapes.path.pastFrom], [[], null], 'a path with no labels has none, and no part past a budget');
    const stepped = boardPicture.overlayShapes({ path: { cells: [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }], labels: [{ x: 2, y: 2, text: '5' }, { x: 3, y: 2, text: '15', isOverBudget: true }, { x: 4, y: 2, text: '20 ft', isOverBudget: true }, { x: 9, y: 9, text: 'stray' }] } }).path;
    same(stepped.labels, [{ x: 2.5, y: 2.5, text: '5', isOverBudget: false }, { x: 3.5, y: 2.5, text: '15', isOverBudget: true }, { x: 4.5, y: 2.5, text: '20 ft', isOverBudget: true }], 'each label sits on its own cell of the path; one on a cell that is not in the path is left out');
    same([stepped.pastFrom, stepped.points.length], [2, 4], 'the path is past its budget from its third cell');
    // A plan's steps say for themselves where they pass the budget, so a path handed with no labels is still drawn past it from there.
    const steps = [{ x: 1, y: 1, isOverBudget: false }, { x: 2, y: 2, isOverBudget: false }, { x: 3, y: 2, isOverBudget: true }, { x: 4, y: 2, isOverBudget: true }];
    same(boardPicture.overlayShapes({ path: { cells: steps } }).path.pastFrom, 2, 'a path of a plan\'s steps with no labels is past its budget where its steps say');
    same(boardPicture.overlayShapes({ path: { cells: steps.map((step) => ({ x: step.x, y: step.y })) } }).path.pastFrom, null, 'control: bare cells say nothing about a budget');
    // Given the ground, no cell its light does not show is in any list: a page that hands them in is not obeyed.
    const ground = { board: boardFrom(['....', '....']), light: [1, 1, 0, 0, 1, 0.45, 0, 1] };
    const handed = {
      reach: { pieceId: 'wren', budget: 30, cells: [{ x: 1, y: 0, cost: 5 }, { x: 2, y: 0, cost: 10 }, { x: 1, y: 1, cost: 5 }, { x: 2, y: 1, cost: 10 }, { x: 9, y: 9, cost: 5 }] },
      path: { cells: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }], colour: 'red' },
      targets: [{ x: 1, y: 0 }, { x: 3, y: 0, label: 'there' }],
      templates: [{ id: 'burst', shape: 'square', origin: { x: 2, y: 1 }, size: 10 }],
    };
    const shown = boardPicture.seenOverlays(handed, ground.board, ground.light);
    same(shown.reach, { pieceId: 'wren', budget: 30, cells: [{ x: 1, y: 0, cost: 5 }, { x: 1, y: 1, cost: 5 }] }, 'reach keeps its seen cells (remembered ground is seen) and loses those in the dark and off the board');
    same([shown.path.cells, shown.path.colour], [[{ x: 0, y: 0 }, { x: 1, y: 1 }], 'red'], 'a path stops at the first cell not seen: it is not drawn across the dark to a seen cell beyond');
    same(shown.targets, [{ x: 1, y: 0 }], 'a target in the dark is dropped');
    const labelled = { path: { ...handed.path, labels: [{ x: 1, y: 1, text: '5' }, { x: 2, y: 1, text: '10' }, { x: 3, y: 1, text: '15' }] } };
    same(boardPicture.seenOverlays(labelled, ground.board, ground.light).path.labels, [{ x: 1, y: 1, text: '5' }], 'a step label is kept only on a cell of the path that is still drawn: none words a step into the dark, nor one beyond it');
    same(boardPicture.seenOverlays(labelled, ground.board, null).path.labels.length, 3, 'control: with every cell seen, every label is kept');
    // A label belongs to a place in the path, not to a cell. This path goes into the dark and comes back over a seen cell:
    // the label of the second visit counts the steps taken in the dark, so it is not kept, and nothing past the budget is drawn.
    const there = { x: 0, y: 0 };
    const back = { path: { cells: [there, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0 }], labels: [{ x: 1, y: 0, text: '5' }, { x: 2, y: 0, text: '10' }, { x: 3, y: 0, text: '15' }, { x: 2, y: 0, text: '20', isOverBudget: true }, { x: 1, y: 0, text: '25', isOverBudget: true }] } };
    const backSeen = boardPicture.seenOverlays(back, ground.board, ground.light).path;
    same([backSeen.cells, backSeen.labels], [[there, { x: 1, y: 0 }], [{ x: 1, y: 0, text: '5' }]], 'a walk into the dark and back keeps only the labels of the steps before the dark');
    same(boardPicture.overlayShapes(back, undefined, ground).path.pastFrom, null, 'and no seen part of it is drawn as past its budget');
    const backLit = boardPicture.overlayShapes(back).path;
    same([backLit.labels.map((label) => label.text), backLit.pastFrom], [['5', '10', '15', '20', '25'], 4], 'control: with no ground to cut by, every label is drawn on its own step, the second visit too');
    const odd = boardPicture.overlayShapes({ path: { cells: [there, { x: 1, y: 0 }], labels: [{ x: '1', y: 0, text: 'text for a column' }, { x: 0.5, y: 0, text: 'half a cell' }, { x: 1, y: 0, text: '5' }] } }).path;
    same(odd.labels, [{ x: 1.5, y: 0.5, text: '5', isOverBudget: false }], 'a label whose place is a text or a fraction names no cell and is left out');
    // The grid's heavier line every so many cells, counted from the board's first column and row.
    same(boardPicture.gridLines({ x0: 0, y0: 0, x1: 10, y1: 4 }, 5, { w: 10, h: 4 }), { minor: { xs: [0, 1, 2, 3, 4, 6, 7, 8, 9, 10], ys: [0, 1, 2, 3, 4] }, major: { xs: [5], ys: [] } }, 'every fifth boundary inside the board is a heavier line; the board\'s edges stay ordinary lines');
    same(boardPicture.gridLines({ x0: 3, y0: 7, x1: 9, y1: 11 }, 4, { w: 12, h: 12 }).major, { xs: [4, 8], ys: [8] }, 'heavier lines stay on the same boundaries when the view starts elsewhere');
    same(boardPicture.gridLines({ x0: 0, y0: 0, x1: 12, y1: 9 }, 5, { w: 12, h: 9 }).major, { xs: Kit.tiling.heavierLines(12, 5), ys: Kit.tiling.heavierLines(9, 5) }, 'over the whole board they are the lines Kit.tiling.heavierLines names, as in every other view of a grid');
    assert.throws(() => boardPicture.gridLines({ x0: 0, y0: 0, x1: 3, y1: 2 }, 2), /with no board size; fix: pass \{ w, h \}/);
    same(boardPicture.gridLines({ x0: 0, y0: 0, x1: 3, y1: 2 }), { minor: { xs: [0, 1, 2, 3], ys: [0, 1, 2] }, major: { xs: [], ys: [] } }, 'control: with none asked for, every line is an ordinary one');
    assert.throws(() => boardPicture.gridLines({ x0: 0, y0: 0, x1: 3, y1: 2 }, 2.5), /majorEvery is 2.5; fix: pass a whole number/);
    same([handed.reach.cells.length, handed.path.cells.length, shown.templates], [5, 4, handed.templates], 'what was handed in is not changed, and a template is left to overlayShapes');
    const cutShapes = boardPicture.overlayShapes(handed, undefined, ground);
    same([cutShapes.reach.cells.length, cutShapes.reach.rim.length, cutShapes.path.points.length, cutShapes.targets.length], [2, 6, 2, 1]);
    same(cutShapes.templates[0].cells, [{ x: 1, y: 0 }, { x: 1, y: 1 }], 'a template keeps only its seen cells, and its rim is theirs');
    same(boardPicture.overlayShapes(handed).templates[0].cells.length, 4, 'control: with no ground given nothing is cut');
    same(boardPicture.seenOverlays(handed, ground.board, null).reach.cells.length, 4, 'with no light every cell of the board is seen; off the board never is');
    same([boardPicture.seenOverlays(handed, null, null), boardPicture.seenOverlays(undefined, ground.board, ground.light)], [handed, { targets: [] }]);
    // What the overlay layer is clipped to: the seen cells, as runs along each row.
    same(boardPicture.seenRuns(ground.board, ground.light), [0, 0, 2, 1, 0, 2, 1, 3, 4], 'row 0 is seen from column 0 up to 2; row 1 from 0 up to 2 and again at 3');
    same(boardPicture.seenRuns(ground.board, null), [0, 0, 4, 1, 0, 4], 'with no fog, one run a row');
    same(boardPicture.seenRuns(ground.board, ground.light, { x0: 1, y0: 1, x1: 4, y1: 2 }), [1, 1, 2, 1, 3, 4], 'only the cells of the range asked for');
    same(boardPicture.seenRuns(ground.board, [0, 0, 0, 0, 0, 0, 0, 0]), [], 'nothing seen, nothing to clip to: nothing is painted');
    const ruler = boardPicture.rulerShape([{ x: 0.5, y: 0.5 }, { x: 4.5, y: 0.5 }, { x: 4.5, y: 3.5 }]);
    same([ruler.label, ruler.runs.map((run) => run.label), ruler.runs[0].at], ['35 ft', ['20 ft', '15 ft'], { x: 2.5, y: 0.5 }]);
    assert.strictEqual(boardPicture.rulerShape([{ x: 0.5, y: 0.5 }, { x: 4.5, y: 0.5 }]).runs.length, 0, 'one run needs no run labels');
  });
  test('board picture: a ping lives by its own time, sends rings, fades, and stands still under reduced motion', () => {
    const { PING } = boardPicture, pings = [{ id: 'here', x: 3, y: 4, at: 1000, colour: '#0f0', name: 'Mara' }];
    assert.strictEqual(boardPicture.pingRings(pings, 999).length, 0, 'not yet');
    assert.strictEqual(boardPicture.pingRings(pings, 1000 + PING.lifeMs).length, 0, 'over');
    const young = boardPicture.pingRings(pings, 1000 + PING.ringEveryMs + 1)[0];
    assert.strictEqual(young.rings.length, 2, 'the second ring has just left');
    assert.ok(young.rings[0].radius > young.rings[1].radius && young.rings[0].alpha < young.rings[1].alpha, 'the older ring is wider and fainter');
    assert.strictEqual(young.alpha, 1);
    const old = boardPicture.pingRings(pings, 1000 + PING.lifeMs * 0.9)[0];
    assert.ok(old.alpha > 0 && old.alpha < 0.5, 'the whole ping fades out at the end of its life');
    same(boardPicture.pingRings(pings, 1200, true)[0].rings, [{ radius: PING.radius / 2, alpha: 1 }], 'still: one ring that does not move');
    assert.ok(boardPicture.pingRings([{ ...pings[0], pullsView: true }], 1200, true)[0].rings[0].radius > PING.radius / 2, 'a ping that pulls the view is larger');
  });
  test('board picture: piece rows carry what each state looks like and what a screen reader is told', () => {
    const pieces = [
      { id: 'wren', x: 2, y: 3, name: 'Wren', states: ['turn', 'made-up'], badges: [{ id: 'p', icon: '!', label: 'Poisoned' }], elevation: '+10', aura: 10 },
      { id: 'gnawer', x: 2, y: 1, name: 'Gnawer', states: ['down'] },
      { id: 'hulk', x: 5, y: 5, size: 2, name: 'Hulk', aura: { radius: 5, colour: '#f00' } },
    ];
    const rows = boardPicture.pieceRows(pieces, { selected: 'wren' });
    same(rows.map((row) => row.id), ['gnawer', 'wren', 'hulk'], 'the fallen is drawn first');
    const wren = rows[1];
    assert.strictEqual(wren.label, 'Wren, their turn, Poisoned, height +10');
    same(wren.stateIds, ['turn'], 'a state with no row is left out');
    same([wren.vars['--piece-turn'], wren.vars['--piece-turn-colour']], ['block', 'var(--board-turn, #fffaf0)'], 'the turn state shows the marker in the turn colour');
    same([wren.isSelected, wren.isUnder, wren.auraCells], [true, false, 2.5], 'a 10 ft aura reaches two cells from the edge of a one-cell piece');
    same([rows[0].isUnder, rows[0].marks.length, rows[0].label], [true, 1, 'Gnawer, down']);
    same([rows[2].auraCells, rows[2].auraColour], [2, '#f00'], 'a size 2 piece adds its own half');
    const custom = boardPicture.pieceRows(pieces, { states: { ...boardPicture.PIECE_STATES, 'made-up': { label: 'on fire', vars: { '--piece-turn-colour': 'orange' } } } })[1];
    assert.strictEqual(custom.label, 'Wren, their turn, on fire, Poisoned, height +10', 'a product adds a row');
    assert.strictEqual(custom.vars['--piece-turn-colour'], 'orange', 'a later state wins a shared property');
    assert.strictEqual(boardPicture.pieceRows(pieces, { scale: { unitsPerCell: 10 } })[1].auraCells, 1.5);
  });
  test('board picture: the words for a cell say where, what and who, and nothing of a cell not seen', () => {
    const board = boardFrom(['.#', '..']);
    const pieces = [{ id: 'wren', x: 0, y: 0, name: 'Wren', states: ['turn'] }, { id: 'hulk', x: 0, y: 0, size: 2, name: 'Hulk' }];
    assert.strictEqual(boardPicture.cellLabel(board, null, pieces, { x: 0, y: 0 }), 'Column 1, row 1. Floor. Wren, their turn. Hulk.');
    assert.strictEqual(boardPicture.cellLabel(board, null, pieces, { x: 1, y: 1 }), 'Column 2, row 2. Floor. Hulk.', 'a large piece stands on each of its cells');
    assert.strictEqual(boardPicture.cellLabel(board, [0, 1, 1, 1], pieces, { x: 0, y: 0 }), 'Column 1, row 1. Not seen.', 'not even who stands there');
    assert.strictEqual(boardPicture.cellLabel(board, null, [], { x: 1, y: 0 }), 'Column 2, row 1. Wall.');
  });
  test('board picture: a cut scene holds nothing of the dark: no ground, no wall, no piece, no word of them', () => {
    const board = boardFrom(['..#~', '..#c'], [{ x: 0, y: 0, side: 'east', ...WALL }, { x: 3, y: 1, side: 'north', ...DOOR }, { x: 2, y: 0, side: 'west', ...WALL }]);
    const light = [1, 1, 0, 0, 1, 0.45, 0, 0];
    const pieces = [{ id: 'wren', x: 0, y: 0, name: 'Wren' }, { id: 'lurker', x: 3, y: 0, name: 'Lurker' }, { id: 'mine', x: 3, y: 1, name: 'Scout' }, { id: 'hulk', x: 1, y: 0, size: 2, name: 'Hulk' }, { id: 'ghoul', x: 1, y: 1, name: 'Ghoul' }];
    const keeps = (piece) => piece.id === 'mine';
    const seen = boardPicture.cut({ board, light, pieces }, { keeps });
    same([seen.board.w, seen.board.h], [4, 2]);
    same(seen.light, [1, 1, 0, 0, 1, 0.45, 0, 0]);
    assert.strictEqual(seen.board.get(0, 0).id, 'floor');
    same([seen.board.get(2, 0), seen.board.get(3, 1), seen.board.get(9, 9)], [null, null, null], 'dark cells and cells off the board hold nothing');
    same(seen.board.edges.rows.map((row) => [row.x, row.y, row.side]), [[1, 0, 'west'], [2, 0, 'west']], 'the door between two dark cells is gone; the wall the lit cell (1, 0) touches stays');
    same(seen.pieces.map((piece) => piece.id), ['wren', 'mine', 'hulk'], 'the lurker in the dark is gone; the viewer\'s own and one with a foot in the light stay; the ghoul on ground that is only remembered is out of sight, though nothing says it hides');
    assert.ok(!/Ghoul/.test(JSON.stringify(seen.pieces)), 'and no word of it is in what would be sent');
    same(boardPicture.cut({ board, light, pieces }, { keeps, pieceLight: boardPicture.LIGHT.dimmed }).pieces.map((piece) => piece.id), ['wren', 'mine', 'hulk', 'ghoul'], 'a page that asks for pieces on remembered ground is given them');
    same(boardPicture.cut({ board, light: Float32Array.from(light), pieces }, { pieceLight: boardPicture.LIGHT.dimmed }).pieces.map((piece) => piece.id), ['wren', 'hulk', 'ghoul'], 'a light map held as 32-bit floats meets the level it was written from');
    same(boardPicture.cut({ board, light, pieces }).pieces.map((piece) => piece.id), ['wren', 'hulk'], 'with nothing said, only what stands in full light');
    assert.throws(() => boardPicture.cut({ board, light, pieces }, keeps), /Kit\.boardPicture\.cut: .*\{ keeps \}/, 'a function where the options go is refused, not ignored');
    const cells = Array.from({ length: 8 }, (unused, index) => seen.board.get(index % 4, Math.floor(index / 4)));
    const sent = JSON.stringify({ cells, edges: seen.board.edges.rows, pieces: seen.pieces, light: seen.light });
    assert.ok(!/rough|crate|Lurker|"isDoor":true/.test(sent), 'what would be sent names no dark terrain, no dark door and no hidden piece');
    assert.ok(/floor/.test(sent), 'control: it does name what is lit');
    assert.strictEqual(boardPicture.cut({ board: boardFrom(['..']), light: [0, 0] }).board.edges, null);
    assert.strictEqual(boardPicture.walls(seen.board, seen.light).length, 2, 'a cut board draws as any board does');
  });

  /** A board 10 by 8 seen at 40 pixels a cell in a 400 by 320 box, so cell (x, y) starts at pixel (40x, 40y). */
  const table = (extra = {}) => ({
    camera: { x: 5, y: 4, zoom: 40 }, viewport: { width: 400, height: 320 }, board: boardFrom(Array.from({ length: 8 }, () => '..........'), [{ x: 6, y: 6, side: 'north', ...DOOR }]),
    pieces: [{ id: 'wren', x: 2, y: 2, name: 'Wren' }, { id: 'gnawer', x: 7, y: 2, name: 'Gnawer' }],
    marks: [{ id: 'mine', owner: 'me', kind: 'line', points: [{ x: 6, y: 1 }, { x: 8, y: 1 }] }, { id: 'theirs', owner: 'you', kind: 'line', points: [{ x: 6, y: 1.2 }, { x: 8, y: 1.2 }] }],
    can: { movePieces: ['wren'], ping: true, pingPullsView: true, draw: true, erase: 'own', toggleDoors: true, placeTemplates: true, paintFog: true }, viewer: 'me', ...extra,
  });
  const at = (x, y) => ({ x: x * 40, y: y * 40 });
  /** Feed rows to a fresh machine; returns the last state and every intent in order. */
  const play = (rows, context = table()) => rows.reduce((so, row) => { const next = boardGestures.step(so.state, row, context); return { state: next.state, intents: so.intents.concat(next.intents) }; }, { state: boardGestures.initial(), intents: [] });
  const press = (x, y, extra = {}) => ({ type: 'down', pointerId: 1, button: 0, pointerType: 'mouse', time: 0, ...at(x, y), ...extra });
  const drag = (x, y, time = 100) => ({ type: 'move', pointerId: 1, time, ...at(x, y) });
  const lift = (x, y, time = 200) => ({ type: 'up', pointerId: 1, time, ...at(x, y) });
  const types = (intents) => intents.map((intent) => intent.type).join(' ');

  test('board gestures: dragging a piece the person may move asks to move it along the cells crossed', () => {
    const { intents, state } = play([press(2.5, 2.5), drag(3.5, 2.5), drag(5.5, 3.5), lift(5.5, 3.5)]);
    same(intents, [{ type: 'pieceMoved', id: 'wren', from: { x: 2, y: 2 }, to: { x: 5, y: 3 }, path: [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }, { x: 5, y: 3 }], distance: 15 }]);
    assert.strictEqual(state.gesture, null);
    same(play([press(2.5, 2.5), drag(4.5, 2.5), drag(2.6, 2.5), lift(2.6, 2.5)]).intents, [{ type: 'pieceChosen', id: 'wren' }], 'carried back to where it stood, it was only chosen');
    assert.strictEqual(play([press(2.5, 2.5), drag(-9, 2.5), lift(-9, 2.5)]).intents[0].to.x, 0, 'a piece cannot be dropped off the board');
    const held = play([press(2.5, 2.5), drag(4.5, 2.5)]);
    const preview = boardGestures.preview(held.state, table());
    same([preview.drag.id, preview.drag.to, preview.drag.label, preview.drag.x], ['wren', { x: 4, y: 2 }, '10 ft', 4], 'the preview follows the hand and says the distance');
  });
  test('board gestures: a piece the person may not move is not dragged: the board pans instead', () => {
    const { intents } = play([press(7.5, 2.5), drag(8.5, 2.5), lift(8.5, 2.5)]);
    assert.strictEqual(types(intents), 'cameraChanged');
    same([intents[0].x, intents[0].reason], [4, 'pan']);
    assert.strictEqual(types(play([press(2.5, 2.5), drag(4.5, 2.5), lift(4.5, 2.5)], table({ can: undefined })).intents), 'cameraChanged', 'a spectator moves nothing');
    same(play([press(7.5, 2.5), lift(7.5, 2.5)]).intents, [{ type: 'pieceChosen', id: 'gnawer' }], 'but any piece can be chosen');
  });
  test('board gestures: a tap chooses a cell, or opens a door for someone who may; a wander within the slop is still a tap', () => {
    same(play([press(4.5, 5.5), lift(4.5, 5.5)]).intents, [{ type: 'cellChosen', x: 4, y: 5 }]);
    // A name label is ground, unless the tool says the page is asking for a creature: then a tap on a label picks its piece.
    const names = [{ id: 'wren', x0: 4.1, y0: 5.2, x1: 4.9, y1: 5.6 }, { id: 'gnawer', x0: 4.4, y0: 5.3, x1: 5.5, y1: 5.7 }];
    same(play([press(4.5, 5.5), lift(4.5, 5.5)], table({ names })).intents, [{ type: 'cellChosen', x: 4, y: 5 }], 'with labels listed and no word from the tool, the press goes to the ground');
    same(play([press(4.5, 5.5), lift(4.5, 5.5)], table({ names, tool: { id: 'select', picksNames: true } })).intents, [{ type: 'pieceChosen', id: 'gnawer' }], 'while names are picked, the label drawn last under the press picks its piece');
    same(play([press(4.2, 5.25), lift(4.2, 5.25)], table({ names, tool: { id: 'select', picksNames: true } })).intents, [{ type: 'pieceChosen', id: 'wren' }]);
    same(play([press(6.5, 5.5), lift(6.5, 5.5)], table({ names, tool: { id: 'select', picksNames: true } })).intents, [{ type: 'cellChosen', x: 6, y: 5 }], 'off every label it is ground as before');
    same([boardGeometry.nameAt(names, { x: 4.5, y: 5.5 }), boardGeometry.nameAt(names, { x: 4.2, y: 5.25 }), boardGeometry.nameAt(names, { x: 1, y: 1 }), boardGeometry.nameAt([], { x: 1, y: 1 })], ['gnawer', 'wren', null, null]);
    same(play([press(4.5, 5.5), { type: 'move', pointerId: 1, x: 183, y: 222, time: 50 }, lift(4.5, 5.5)]).intents, [{ type: 'cellChosen', x: 4, y: 5 }], 'three pixels of slip');
    assert.strictEqual(types(play([press(4.5, 5.5, { pointerType: 'touch' }), { type: 'move', pointerId: 1, x: 188, y: 220, time: 50 }, lift(4.7, 5.5)]).intents), 'cellChosen', 'a finger rolls further than a mouse slips');
    same(play([press(4.5, 5.5), lift(4.5, 5.5)], table({ selected: 'wren' })).intents, [{ type: 'cellChosen', x: 4, y: 5 }, { type: 'pieceChosen', id: null }], 'choosing ground lets go of the chosen piece');
    same(play([press(6.5, 6.1), lift(6.5, 6.1)]).intents, [{ type: 'doorToggled', x: 6, y: 6, side: 'north', isOpen: false }]);
    same(play([press(6.5, 6.1), lift(6.5, 6.1)], table({ can: {} })).intents, [{ type: 'cellChosen', x: 6, y: 6 }], 'without the capability the door is ground');
    assert.strictEqual(play([press(-2, -2), lift(-2, -2)]).intents.length, 0, 'off the board is nothing');
  });
  test('board gestures: a light a page marks pressable is pressed by a tap or a context press, and a piece over it wins', () => {
    const lights = [{ id: 'brazier', x: 4.5, y: 5.5 }, { id: 'under-wren', x: 2.5, y: 2.5 }];
    const lit = table({ lights });
    const contextIntent = (target, point, how = 'mouse') => ({ type: 'contextPressed', target, point, screen: at(point.x, point.y), how });
    same(play([press(4.5, 5.5), lift(4.5, 5.5)], lit).intents, [{ type: 'lightPressed', id: 'brazier' }], 'a tap on the light: it is pressed, and the cell is not chosen');
    same(play([press(4.5, 5.5), lift(4.5, 5.5)], table({ lights, can: undefined })).intents, [{ type: 'lightPressed', id: 'brazier' }], 'it needs no capability: the page decides who may switch it');
    same(play([press(4.5, 5.5), lift(4.5, 5.5)]).intents, [{ type: 'cellChosen', x: 4, y: 5 }], 'control: a board handed no lights taps the cell as before');
    same(play([press(4.8, 5.5), lift(4.8, 5.5)], lit).intents.map((intent) => intent.type), ['lightPressed'], 'a mouse within the light\'s reach of its middle presses it');
    same(play([press(5.9, 5.5), lift(5.9, 5.5)], lit).intents.map((intent) => intent.type), ['cellChosen'], 'a mouse farther than that is on the ground');
    same(play([press(5.0, 5.5, { pointerType: 'touch' }), lift(5.0, 5.5)], lit).intents.map((intent) => intent.type), ['lightPressed'], 'a fingertip is wider: it presses from as near as half the least press size');
    same(play([press(2.5, 2.5), lift(2.5, 2.5)], lit).intents, [{ type: 'pieceChosen', id: 'wren' }], 'a light under a piece leaves the piece winning');
    same(play([press(4.5, 5.5), lift(4.5, 5.5)], table({ lights, can: { ping: true }, tool: { id: 'ping' } })).intents.map((intent) => intent.type), ['pinged'], 'a tool that does not choose leaves the light alone, as it does a door');
    same(play([press(4.5, 5.5, { button: 2 }), lift(4.5, 5.5)], lit).intents, [contextIntent({ kind: 'light', id: 'brazier' }, { x: 4.5, y: 5.5 })], 'a right click on a light is a context press on it');
    same(play([press(2.5, 2.5, { button: 2 }), lift(2.5, 2.5)], lit).intents.map((intent) => intent.target), [{ kind: 'piece', id: 'wren' }], 'a piece over a light is the menu target');
    same(play([press(4.5, 5.5, { pointerType: 'touch' }), { type: 'tick', time: 600 }, lift(4.5, 5.5, 700)], lit).intents, [contextIntent({ kind: 'light', id: 'brazier' }, { x: 4.5, y: 5.5 }, 'touch')], 'a finger held on a light asks for its menu, as on a piece, and does not ping');
    same(play([press(4.5, 5.5, { button: 2 }), lift(4.5, 5.5)]).intents.map((intent) => intent.target), [{ kind: 'cell', x: 4, y: 5 }], 'control: with no lights the right click is the cell\'s');
  });
  test('board gestures: a tap beside a piece drawn smaller than the least press size chooses it, until a piece is chosen', () => {
    // At 40 pixels a cell a disc is 33.6 pixels across, under the 44 a fingertip needs: a tap within 22 pixels
    // (0.55 cells) of wren's centre (2.5, 2.5) is wren's; its disc ends at 0.42 cells.
    const besideX = 3;
    const outsideX = 3.1;
    const onDiscX = 2.8;
    const centreRow = 2.5;
    const WIDE_LEAST_PRESS = 100;
    const tapAt = (x, y, context) => play([press(x, y), lift(x, y)], context).intents;
    same(tapAt(besideX, centreRow), [{ type: 'pieceChosen', id: 'wren' }], 'half a cell (20 px) from its centre, off its disc, chooses it');
    same(tapAt(outsideX, centreRow), [{ type: 'cellChosen', x: 3, y: 2 }], '24 px from its centre, outside the wider area, is the cell, as before');
    same(tapAt(besideX, centreRow, table({ pieceLeastPress: 0 })), [{ type: 'cellChosen', x: 3, y: 2 }], 'a board with the wider area off: the cell');
    same(tapAt(besideX, centreRow, table({ selected: 'wren' })), [{ type: 'cellChosen', x: 3, y: 2 }, { type: 'pieceChosen', id: null }], 'with wren chosen, the cell beside it is the cell, so wren can be moved there');
    same(tapAt(besideX, centreRow, table({ selected: 'gnawer' })), [{ type: 'cellChosen', x: 3, y: 2 }, { type: 'pieceChosen', id: null }], 'with another piece chosen, a cell beside wren is the cell too');
    same(tapAt(onDiscX, centreRow, table({ selected: 'gnawer' })), [{ type: 'pieceChosen', id: 'wren' }], 'and a press on wren\'s disc still chooses wren');
    // Drags, hover and the keyboard read discs only, as before.
    assert.strictEqual(types(play([press(besideX, centreRow), drag(5, centreRow), lift(5, centreRow)]).intents), 'cameraChanged', 'a drag that starts beside a disc pans');
    assert.ok(!types(play([{ type: 'move', pointerId: 1, time: 0, ...at(besideX, centreRow) }]).intents).includes('pieceHovered'), 'a pointer beside a disc hovers no piece');
    const nearCursor = table({ pieces: [{ id: 'wren', x: 4, y: 4, name: 'Wren' }], pieceLeastPress: WIDE_LEAST_PRESS });
    same(play([{ type: 'key', key: 'Enter' }], nearCursor).intents, [{ type: 'cellChosen', x: 5, y: 4 }], 'Enter at the cell cursor (5, 4), a cell from wren and within 50 px of it, is the cell');
    same(tapAt(5.5, 4.5, nearCursor), [{ type: 'pieceChosen', id: 'wren' }], 'control: a pointer\'s tap at the same place is wren\'s');
    assert.throws(() => tapAt(besideX, centreRow, table({ pieceLeastPress: -1 })), /pieceLeastPress is -1; fix: CSS pixels, 0 or more/, 'a size below 0 is refused');
    assert.throws(() => tapAt(besideX, centreRow, table({ pieceLeastPress: '44' })), /pieceLeastPress is "44"; fix/, 'and a text');
  });
  test('board gestures: a long press pings for someone who may ping, and stays a press for someone who may not', () => {
    const held = [press(4.5, 5.5), { type: 'tick', time: 600 }, lift(4.5, 5.5, 700)];
    same(play(held).intents, [{ type: 'pinged', x: 4.5, y: 5.5, pullsView: false }], 'the lift after a ping chooses nothing');
    same(play(held, table({ can: {} })).intents, [{ type: 'cellChosen', x: 4, y: 5 }]);
    assert.strictEqual(play([press(4.5, 5.5), { type: 'tick', time: 300 }]).intents.length, 0, 'not held long enough');
    same(play([press(4.5, 5.5, { alt: true, shift: true }), lift(4.5, 5.5)]).intents, [{ type: 'pinged', x: 4.5, y: 5.5, pullsView: true }], 'alt and a click pings; shift asks views to follow');
    same(play([press(4.5, 5.5), lift(4.5, 5.5)], table({ tool: { id: 'ping', pullsView: true }, can: { ping: true } })).intents, [{ type: 'pinged', x: 4.5, y: 5.5, pullsView: false }], 'pulling views needs its own capability');
    same(play([press(4.5, 5.5), lift(4.5, 5.5)], table({ tool: { id: 'ping' }, can: {} })).intents, [{ type: 'cellChosen', x: 4, y: 5 }], 'a tool the person may not use behaves as select');
  });
  test('board gestures: a right click that does not move is a context press on what is under it; a right drag still pans', () => {
    const rightPress = (x, y, extra = {}) => press(x, y, { button: 2, ...extra });
    const contextIntent = (target, point, how = 'mouse') => ({ type: 'contextPressed', target, point, screen: at(point.x, point.y), how });
    same(play([rightPress(4.5, 5.5), lift(4.5, 5.5)]).intents, [contextIntent({ kind: 'cell', x: 4, y: 5 }, { x: 4.5, y: 5.5 })], 'ground: the cell, the point pressed, the pixel and the pointer');
    same(play([rightPress(2.5, 2.5), lift(2.5, 2.5)]).intents, [contextIntent({ kind: 'piece', id: 'wren' }, { x: 2.5, y: 2.5 })], 'a piece, whether or not the person may move it');
    same(play([rightPress(7.5, 2.5), lift(7.5, 2.5)]).intents, [contextIntent({ kind: 'piece', id: 'gnawer' }, { x: 7.5, y: 2.5 })]);
    same(play([rightPress(6.5, 6.1), lift(6.5, 6.1)], table({ can: {} })).intents, [contextIntent({ kind: 'door', x: 6, y: 6, side: 'north', isOpen: false }, { x: 6.5, y: 6.1 })], 'a door, with no capability to work it: a menu is not the door\'s tap');
    same(play([rightPress(2.5, 2.5), lift(2.5, 2.5)], table({ can: undefined })).intents.map((intent) => intent.target), [{ kind: 'piece', id: 'wren' }], 'a spectator may open a menu too: what it holds is the page\'s to decide');
    same(play([rightPress(2.5, 2.5, { pointerType: 'pen' }), lift(2.5, 2.5)]).intents.map((intent) => intent.how), ['pen']);
    assert.strictEqual(play([rightPress(-2, -2), lift(-2, -2)]).intents.length, 0, 'off the board is nothing, as for a tap');
    assert.strictEqual(types(play([rightPress(4.5, 5.5), { type: 'move', pointerId: 1, x: 183, y: 222, time: 50 }, lift(4.5, 5.5)]).intents), 'contextPressed', 'three pixels of slip is still a click (the mouse slop is 4)');
    const panned = play([rightPress(4.5, 5.5), { type: 'move', pointerId: 1, x: 186, y: 220, time: 50 }, lift(4.5, 5.5)]);
    assert.strictEqual(types(panned.intents), 'cameraChanged', 'six pixels is a drag: the board pans, and the lift asks for no menu');
    same([panned.intents[0].reason, panned.intents[0].x < table().camera.x], ['pan', true], 'it pans from where the press was made, in the hand\'s sense, with no jump');
    assert.strictEqual(types(play([rightPress(2.5, 2.5), drag(4, 4), lift(4, 4)]).intents), 'cameraChanged', 'a right drag that starts on a piece pans and asks for no menu');
    assert.strictEqual(play([rightPress(4.5, 5.5), { type: 'key', key: 'Escape' }, lift(4.5, 5.5)]).intents.length, 0, 'Escape puts the press away');
    same([boardGestures.holds(play([rightPress(4.5, 5.5)]).state, table()), boardGestures.preview(play([rightPress(4.5, 5.5)]).state, table()).isPanning], [true, false], 'a right press under way is in hand, and is not yet a pan');
    assert.strictEqual(types(play([press(4.5, 5.5, { button: 1 }), drag(5.5, 5.5), lift(5.5, 5.5)]).intents), 'cameraChanged', 'the middle button pans at once');
    assert.strictEqual(play([press(4.5, 5.5, { button: 1 }), lift(4.5, 5.5)]).intents.length, 0, 'and a middle click asks for nothing');
    same(play([press(3, 2.5, { button: 2 }), lift(3, 2.5)]).intents.map((intent) => intent.target), [{ kind: 'piece', id: 'wren' }], 'a press off a piece\'s disc but within half the least press size of its centre is the piece\'s, as for a tap');
  });
  test('board gestures: a long press on a piece, a door or a thing is a context press; on open ground it pings', () => {
    const heldAt = (x, y, extra = {}, context = table()) => play([press(x, y, extra), { type: 'tick', time: 600 }, lift(x, y, 700)], context).intents;
    const contextIntent = (target, point, how) => ({ type: 'contextPressed', target, point, screen: at(point.x, point.y), how });
    same(heldAt(2.5, 2.5, { pointerType: 'touch' }), [contextIntent({ kind: 'piece', id: 'wren' }, { x: 2.5, y: 2.5 }, 'touch')], 'a finger held on a piece: its menu, and the lift after it chooses nothing');
    same(heldAt(7.5, 2.5, {}, table({ can: undefined })).map((intent) => intent.target), [{ kind: 'piece', id: 'gnawer' }], 'it needs no capability, and no ping one');
    same(heldAt(6.5, 6.1, { pointerType: 'touch' }, table({ can: {} })).map((intent) => intent.target), [{ kind: 'door', x: 6, y: 6, side: 'north', isOpen: false }], 'a door');
    same(heldAt(4.5, 5.5), [{ type: 'pinged', x: 4.5, y: 5.5, pullsView: false }], 'control: open ground still pings');
    // A thing is ground the page says is one: a terrain with isThing. Without the word the same cell is open ground.
    const brazier = { id: 'brazier', label: 'Brazier', isThing: true };
    const base = table().board;
    const withThing = Object.assign(Object.create(base), { get: (x, y) => (x === 8 && y === 7 ? brazier : base.get(x, y)) });
    same(heldAt(8.5, 7.5, {}, table({ board: withThing })).map((intent) => intent.target), [{ kind: 'cell', x: 8, y: 7 }], 'a cell whose terrain says it is a thing');
    same(heldAt(8.5, 7.5, {}, table({ board: Object.assign(Object.create(base), { get: (x, y) => (x === 8 && y === 7 ? { ...brazier, isThing: false } : base.get(x, y)) }) })).map((intent) => intent.type), ['pinged'], 'control: a terrain that is not a thing pings');
    assert.strictEqual(play([press(2.5, 2.5), { type: 'tick', time: 300 }]).intents.length, 0, 'not held long enough');
    assert.strictEqual(types(play([press(2.5, 2.5), { type: 'tick', time: 600 }, { type: 'move', pointerId: 1, time: 650, ...at(5, 2.5) }, lift(5, 2.5, 700)]).intents), 'contextPressed', 'once the menu is asked for, the hand moving on pans nothing and moves nothing');
    assert.strictEqual(types(play([press(2.5, 2.5), drag(4.5, 2.5, 100), { type: 'tick', time: 600 }, lift(4.5, 2.5, 700)]).intents), 'pieceMoved', 'a drag begun before the time is up is a drag, not a long press');
  });
  test('board gestures: longPressOnGround "menu" makes a finger held on open ground a context press, not a ping; a mouse still pings', () => {
    const heldAt = (x, y, extra = {}, context = table()) => play([press(x, y, extra), { type: 'tick', time: 600 }, lift(x, y, 700)], context).intents;
    const contextIntent = (target, point, how) => ({ type: 'contextPressed', target, point, screen: at(point.x, point.y), how });
    const menuTable = table({ longPressOnGround: 'menu' });
    same(heldAt(4.5, 5.5, { pointerType: 'touch' }, menuTable), [contextIntent({ kind: 'cell', x: 4, y: 5 }, { x: 4.5, y: 5.5 }, 'touch')], 'a finger held on open ground: the menu of its cell, no ping, and the lift chooses nothing');
    same(heldAt(4.5, 5.5, { pointerType: 'pen' }, menuTable).map((intent) => intent.type), ['contextPressed'], 'a pen is held as a finger is');
    same(heldAt(4.5, 5.5, { pointerType: 'touch' }, table({ longPressOnGround: 'menu', can: undefined })).map((intent) => intent.type), ['contextPressed'], 'it needs no capability, not even to ping');
    same(heldAt(4.5, 5.5, {}, menuTable).map((intent) => intent.type), ['pinged'], 'a mouse held on open ground still pings: it has a right button for the menu');
    same(heldAt(4.5, 5.5, { pointerType: 'touch' }).map((intent) => intent.type), ['pinged'], 'control: left out, the option is "point" and a finger pings as before');
    same(heldAt(4.5, 5.5, { pointerType: 'touch' }, table({ longPressOnGround: 'point' })).map((intent) => intent.type), ['pinged'], 'and "point" says so');
    same(heldAt(2.5, 2.5, { pointerType: 'touch' }, menuTable).map((intent) => intent.target), [{ kind: 'piece', id: 'wren' }], 'a piece still gets its menu');
    assert.strictEqual(play([press(4.5, 5.5, { pointerType: 'touch' }), { type: 'tick', time: 300 }], menuTable).intents.length, 0, 'not held long enough');
    assert.strictEqual(types(play([press(4.5, 5.5, { pointerType: 'touch' }), drag(8, 5.5, 100), { type: 'tick', time: 600 }, lift(8, 5.5, 700)], menuTable).intents), 'cameraChanged', 'a drag begun before the time is up is still a pan');
    assert.throws(() => boardGestures.checkedLongPressOnGround('tap'), /longPressOnGround.*"point".*"menu"/, 'a word that is neither is refused, naming the two');
    same([undefined, 'point', 'menu'].map((word) => boardGestures.checkedLongPressOnGround(word)), ['point', 'point', 'menu'], 'absent is "point"');
  });
  test('board gestures: a control click (a primary press the browser follows with a contextmenu event) is a context press, with no select and no ping', () => {
    const control = (x, y, extra = {}) => press(x, y, { control: true, ...extra });
    const contextmenu = (x, y) => ({ type: 'contextmenu', pointerType: 'mouse', ...at(x, y) });
    const contextIntent = (target, point) => ({ type: 'contextPressed', target, point, screen: at(point.x, point.y), how: 'mouse' });
    same(play([control(4.5, 5.5), contextmenu(4.5, 5.5), lift(4.5, 5.5)]).intents, [contextIntent({ kind: 'cell', x: 4, y: 5 }, { x: 4.5, y: 5.5 })], 'on ground: the cell, and the lift after it chooses nothing');
    same(play([control(2.5, 2.5), contextmenu(2.5, 2.5), lift(2.5, 2.5)]).intents, [contextIntent({ kind: 'piece', id: 'wren' }, { x: 2.5, y: 2.5 })], 'on a piece: its menu, and it is not chosen');
    same(play([control(4.5, 5.5), contextmenu(4.5, 5.5), { type: 'tick', time: 600 }, lift(4.5, 5.5, 700)]).intents.map((intent) => intent.type), ['contextPressed'], 'held on afterwards, it does not ping');
    same(play([control(4.5, 5.5), { type: 'move', pointerId: 1, time: 50, ...at(4.5, 5.5), x: 183, y: 222 }, contextmenu(4.5, 5.5), lift(4.5, 5.5)]).intents.map((intent) => intent.type), ['contextPressed'], 'three pixels of slip is still a click, as for the right button');
    assert.strictEqual(play([control(4.5, 5.5), drag(8, 5.5), contextmenu(8, 5.5), lift(8, 5.5)]).intents.some((intent) => intent.type === 'contextPressed'), false, 'a control press that has moved past the slop is a pan, and asks for no menu');
    same(play([control(4.5, 5.5), lift(4.5, 5.5)]).intents.map((intent) => intent.type), ['cellChosen'], 'control: with no contextmenu event (a browser where control click is only a click) it is a tap');
    same(play([press(4.5, 5.5), contextmenu(4.5, 5.5), lift(4.5, 5.5)]).intents.map((intent) => intent.type), ['cellChosen'], 'control: a contextmenu event with no control press (a keyboard, a phone\'s long press) is not a context press here');
    same(play([control(4.5, 5.5, { pointerType: 'touch' }), contextmenu(4.5, 5.5), lift(4.5, 5.5)]).intents.map((intent) => intent.type), ['cellChosen'], 'control: only a mouse can control click');
    same(play([press(4.5, 5.5, { button: 2 }), contextmenu(4.5, 5.5), lift(4.5, 5.5)]).intents.map((intent) => intent.type), ['contextPressed'], 'control: a right click is still one menu, not two');
  });
  test('board gestures: the menu key, and Shift and F10, press the context on the focused piece, else on the cell cursor', () => {
    const contextIntent = (target, point, screen) => ({ type: 'contextPressed', target, point, screen, how: 'key' });
    same(play([{ type: 'key', key: 'ContextMenu', pieceId: 'wren' }]).intents, [contextIntent({ kind: 'piece', id: 'wren' }, { x: 2.5, y: 2.5 }, { x: 100, y: 100 })], 'the piece with keyboard focus, at where it is drawn');
    same(play([{ type: 'key', key: 'F10', shift: true, pieceId: 'wren' }]).intents.map((intent) => intent.target), [{ kind: 'piece', id: 'wren' }], 'Shift and F10 are the same key');
    assert.strictEqual(play([{ type: 'key', key: 'F10', pieceId: 'wren' }]).intents.length, 0, 'control: F10 alone is not a context press (the page keeps it)');
    same(play([{ type: 'key', key: 'ContextMenu' }]).intents, [contextIntent({ kind: 'cell', x: 5, y: 4 }, { x: 5.5, y: 4.5 }, { x: 220, y: 180 })], 'with no piece focused: the cell the cursor starts on');
    const walked = play([{ type: 'key', key: 'ArrowRight' }, { type: 'key', key: 'ContextMenu' }]);
    same(walked.intents.slice(1), [contextIntent({ kind: 'cell', x: 6, y: 4 }, { x: 6.5, y: 4.5 }, { x: 260, y: 180 })], 'on the cell the cursor was walked to');
    same(boardGestures.preview(walked.state, table()).cursor, { x: 6, y: 4 }, 'and the cursor stays there');
    same(play([{ type: 'key', key: 'ContextMenu', pieceId: 'gnawer' }], table({ can: undefined })).intents.map((intent) => intent.target), [{ kind: 'piece', id: 'gnawer' }], 'no capability needed');
    same(play([{ type: 'key', key: 'ContextMenu', pieceId: 'gone' }]).intents.map((intent) => intent.target), [{ kind: 'cell', x: 5, y: 4 }], 'a focus on a piece the board does not hold falls back to the cell');
    same(['ContextMenu', 'F10'].map((key) => [boardGestures.KEYS[key].act, boardGestures.KEYS[key].needsShift === true]), [['contextPress', false], ['contextPress', true]], 'the keys are rows of the table the view reads');
  });
  test('board gestures: the ruler measures a drag, reports it no more than twenty times a second, and is left on show', () => {
    const ruler = table({ tool: { id: 'ruler' } });
    const { intents, state } = play([press(0.5, 0.5), drag(1.5, 1.5, 100), drag(2.5, 2.5, 110), drag(3.5, 4.5, 200), lift(3.5, 4.5, 300)], ruler);
    assert.strictEqual(types(intents), 'rulerChanged rulerChanged rulerEnded', 'the move 10 ms after the first is not reported');
    same(intents[2], { type: 'rulerEnded', points: [{ x: 0.5, y: 0.5 }, { x: 3.5, y: 4.5 }], distance: 25, cells: 5 });
    same(boardGestures.preview(state, ruler).ruler, { points: [{ x: 0.5, y: 0.5 }, { x: 3.5, y: 4.5 }], isOpen: false });
    const next = boardGestures.step(state, press(8.5, 6.5), ruler);
    assert.strictEqual(boardGestures.preview(next.state, ruler).ruler, null, 'the next press puts it away');
    const corner = play([press(0.4, 0.4), drag(3.1, 0.4), lift(3.1, 0.4)], table({ tool: { id: 'ruler', snap: 'corner' } })).intents.pop();
    same(corner.points, [{ x: 0, y: 0 }, { x: 3, y: 0 }], 'ends snap as the tool says');
    assert.strictEqual(types(play([press(0.5, 0.5), drag(3.5, 0.5), lift(3.5, 0.5)], table({ tool: { id: 'ruler' }, can: { measure: false } })).intents), 'cameraChanged', 'someone who may not measure pans');
  });
  test('board gestures: taps with the ruler lay waypoints, a tap on the last ends it, and Escape puts it away', () => {
    const ruler = table({ tool: { id: 'ruler' } });
    const tap = (x, y) => [press(x, y), lift(x, y)];
    const laid = play([...tap(0.5, 0.5), ...tap(4.5, 0.5), ...tap(4.5, 3.5)], ruler);
    assert.strictEqual(types(laid.intents), 'rulerChanged rulerChanged rulerChanged');
    assert.strictEqual(laid.intents[2].distance, 35);
    const hovering = boardGestures.step(laid.state, { type: 'move', pointerId: 9, time: 900, ...at(4.5, 5.5) }, ruler);
    assert.strictEqual(boardGestures.preview(hovering.state, ruler).ruler.points.length, 4, 'the end follows a hovering pointer');
    const ended = play([...tap(0.5, 0.5), ...tap(4.5, 0.5), ...tap(4.6, 0.6)], ruler);
    same(ended.intents.pop(), { type: 'rulerEnded', points: [{ x: 0.5, y: 0.5 }, { x: 4.5, y: 0.5 }], distance: 20, cells: 4 });
    const away = boardGestures.step(laid.state, { type: 'key', key: 'Escape' }, ruler);
    same(away.intents, [{ type: 'rulerEnded', points: [], distance: 0, cells: 0 }]);
    assert.strictEqual(boardGestures.preview(away.state, ruler).ruler, null);
    assert.strictEqual(boardGestures.step(boardGestures.initial(), { type: 'key', key: 'Escape' }, ruler).intents.length, 0, 'nothing in hand, nothing to put away');
    // What the put-away key would put away: the view asks before it takes the key from the page.
    const idle = boardGestures.initial();
    same([boardGestures.holds(idle, table()), boardGestures.holds(laid.state, ruler), boardGestures.holds(idle, table({ selected: 'wren' })), boardGestures.holds(play([press(2.5, 2.5)]).state, table()), boardGestures.holds(away.state, ruler)], [false, true, true, true, false], 'nothing; a ruler; a chosen piece; a press under way; and nothing again once put away');
    const chosen = boardGestures.step(play([{ type: 'key', key: 'ArrowRight' }], table({ selected: 'wren' })).state, { type: 'key', key: 'Escape' }, table({ selected: 'wren' }));
    same([chosen.intents, chosen.state.cursor], [[{ type: 'pieceChosen', id: null }], null], 'Escape lets go of the chosen piece and takes the cell cursor away');
    const dragging = play([press(2.5, 2.5), drag(4.5, 2.5)]);
    const dropped = boardGestures.step(dragging.state, { type: 'key', key: 'Escape' }, table());
    same([boardGestures.holds(dragging.state, table()), dropped.intents, boardGestures.holds(dropped.state, table()), boardGestures.step(dropped.state, lift(4.5, 2.5), table()).intents], [true, [], false, []], 'a drag under way is put away without a word, and lifting the hand afterwards moves nothing');
  });
  test('board gestures: drawing asks to add a mark in the tool\'s colour, simplified; a still hand adds none', () => {
    const pen = table({ tool: { id: 'draw', colour: '#ff0000', width: 0.1 } });
    const stroke = play([press(1, 1), drag(2, 1), drag(3, 1), drag(3, 3), lift(3, 3)], pen).intents;
    same(stroke, [{ type: 'markAdded', mark: { kind: 'stroke', colour: '#ff0000', width: 0.1, layer: 'shared', points: [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }] } }], 'the point on the straight run is dropped');
    assert.strictEqual(play([press(1, 1), lift(1, 1)], pen).intents.length, 0);
    const box = play([press(1, 1), drag(2, 2), drag(4, 5), lift(4, 5)], table({ tool: { id: 'draw', shape: 'box', layer: 'private' } })).intents[0].mark;
    same([box.kind, box.points, box.layer, box.colour], ['box', [{ x: 1, y: 1 }, { x: 4, y: 5 }], 'private', '#ffc145'], 'a shape is its two corners; the colour has a default');
    same(play([press(5, 5), lift(5, 5)], table({ tool: { id: 'draw', shape: 'text', text: 'Trap' } })).intents[0].mark, { kind: 'text', colour: '#ffc145', layer: 'shared', text: 'Trap', points: [{ x: 5, y: 5 }] });
    assert.strictEqual(types(play([press(1, 1), drag(3, 1), lift(3, 1)], table({ tool: { id: 'draw' }, can: {} })).intents), 'cameraChanged', 'someone who may not draw pans');
    const drawing = play([press(1, 1), drag(2, 1)], pen);
    assert.strictEqual(boardGestures.preview(drawing.state, pen).stroke.points.length, 2, 'the stroke is previewed while it is drawn');
  });
  test('board gestures: the eraser takes only marks the person may erase', () => {
    const rub = [press(7, 0.9), drag(7, 1.3), lift(7, 1.3)];
    same(play(rub, table({ tool: { id: 'erase' } })).intents, [{ type: 'marksErased', ids: ['mine'] }], 'a player takes their own and leaves the other');
    same(play(rub, table({ tool: { id: 'erase' }, can: { erase: 'all' } })).intents, [{ type: 'marksErased', ids: ['mine', 'theirs'] }], 'a game master takes both');
    assert.strictEqual(types(play(rub, table({ tool: { id: 'erase' }, can: { erase: 'none' } })).intents), 'cameraChanged', 'someone who may erase nothing pans');
    assert.strictEqual(play([press(1, 5), drag(2, 5), lift(2, 5)], table({ tool: { id: 'erase' } })).intents.length, 0, 'rubbing bare ground asks for nothing');
    same(boardGestures.preview(play(rub.slice(0, 2), table({ tool: { id: 'erase' } })).state, table({ tool: { id: 'erase' } })).erasedIds, ['mine'], 'what is taken is hidden at once');
  });
  test('board gestures: a template starts at the press and turns to the hand; a burst follows the hand', () => {
    const cone = play([press(5.1, 4.1), drag(5, 7), lift(5, 7)], table({ tool: { id: 'template', shape: 'cone', size: 15 } })).intents[0];
    same([cone.type, cone.shape, cone.origin, cone.size], ['templatePlaced', 'cone', { x: 5, y: 4 }, 15], 'the origin snaps to a corner');
    near(cone.direction, Math.PI / 2, 'dragged down the rows, it points down');
    assert.ok(cone.cells.length > 0 && cone.cells.every((cell) => cell.y >= 4));
    const burst = play([press(1, 1), drag(6.2, 5.9), lift(6.2, 5.9)], table({ tool: { id: 'template', shape: 'circle', size: 10 } })).intents[0];
    same([burst.origin, burst.cells.length], [{ x: 6, y: 6 }, 12]);
    assert.strictEqual(play([press(5, 4), lift(5, 4)], table({ tool: { id: 'template' } })).intents[0].size, 15, 'a template with no size is three cells long');
    assert.strictEqual(types(play([press(5, 4), drag(5, 7), lift(5, 7)], table({ tool: { id: 'template' }, can: {} })).intents), 'cameraChanged');
  });
  test('board gestures: the fog brush gathers each cell once and says whether it lifts or lays', () => {
    const brush = table({ tool: { id: 'fog', size: 0, reveal: false } });
    const painted = play([press(1.5, 1.5), drag(2.5, 1.5), drag(2.6, 1.5), drag(3.5, 1.5), lift(3.5, 1.5)], brush).intents;
    same(painted, [{ type: 'fogPainted', cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }], reveal: false }]);
    assert.strictEqual(play([press(1.5, 1.5), lift(1.5, 1.5)], table({ tool: { id: 'fog' } })).intents[0].reveal, true, 'lifting fog is the default');
    assert.strictEqual(types(play([press(1.5, 1.5), drag(3.5, 1.5), lift(3.5, 1.5)], table({ tool: { id: 'fog' }, can: {} })).intents), 'cameraChanged');
  });
  test('board gestures: two fingers pinch, the finger left goes on panning, the wheel zooms about the pointer', () => {
    const second = (x, y, type = 'down') => ({ type, pointerId: 2, button: 0, pointerType: 'touch', time: 0, ...at(x, y) });
    const pinch = play([press(4, 4, { pointerType: 'touch' }), second(6, 4), second(7, 4, 'move')]);
    assert.strictEqual(types(pinch.intents), 'cameraChanged');
    same([pinch.intents[0].reason, pinch.intents[0].zoom], ['zoom', 60], 'the fingers are half as far apart again');
    const context = table({ camera: pinch.intents[0] });
    const left = boardGestures.step(pinch.state, { type: 'up', pointerId: 2, time: 300, ...at(7, 4) }, context);
    assert.strictEqual(left.intents.length, 0, 'lifting one finger of a pinch chooses nothing');
    assert.strictEqual(types(boardGestures.step(left.state, drag(4.5, 4), context).intents), 'cameraChanged', 'the other finger pans on');
    const wheel = play([{ type: 'wheel', deltaY: -200, ...at(8, 2) }]).intents[0];
    assert.ok(wheel.zoom > 40 && wheel.reason === 'zoom');
    const under = boardCamera.toBoard(table().camera, table().viewport, at(8, 2)), still = boardCamera.toBoard(wheel, table().viewport, at(8, 2));
    near(still.x, under.x, 'the cell under the pointer stays under it');
    assert.ok(play([{ type: 'wheel', deltaY: -20, ctrl: true, ...at(8, 2) }]).intents[0].zoom > play([{ type: 'wheel', deltaY: -20, ...at(8, 2) }]).intents[0].zoom, 'a trackpad pinch zooms faster per pixel');
    assert.strictEqual(types(play([press(2.5, 2.5, { button: 2 }), drag(4, 4), lift(4, 4)]).intents), 'cameraChanged', 'the secondary button pans even on a piece');
  });
  test('board gestures: arrows walk a cell cursor and pull the view after it; Enter is the tool\'s tap there', () => {
    const walked = play([{ type: 'key', key: 'ArrowRight' }, { type: 'key', key: 'ArrowDown' }, { type: 'key', key: 'Enter' }]);
    same(walked.intents, [{ type: 'cellFocused', x: 6, y: 4 }, { type: 'cellFocused', x: 6, y: 5 }, { type: 'cellChosen', x: 6, y: 5 }], 'the cursor starts on the cell the camera looks at');
    same(boardGestures.preview(walked.state, table()).cursor, { x: 6, y: 5 });
    const rim = play(Array.from({ length: 12 }, () => ({ type: 'key', key: 'ArrowLeft' })));
    same(rim.state.cursor, { x: 0, y: 4 }, 'it stops at the rim');
    const small = table({ viewport: { width: 160, height: 120 } });
    const followed = play([{ type: 'key', key: 'ArrowRight' }], small).intents;
    same([types(followed), followed[1].x, followed[1].reason], ['cellFocused cameraChanged', 5.5, 'key'], 'in a box four cells wide the cursor is at the margin at once, and the camera follows by the least it must');
    same(play([{ type: 'key', key: 'ArrowUp', pieceId: 'gnawer' }]).intents, [{ type: 'cellFocused', x: 7, y: 1 }], 'from a focused piece that may not be moved, the cursor walks from where it stands');
    same(play([{ type: 'key', key: 'Enter' }], table({ tool: { id: 'ping' } })).intents, [{ type: 'pinged', x: 5.5, y: 4.5, pullsView: false }]);
    assert.strictEqual(play([{ type: 'key', key: 'q' }, { type: 'key', key: 'constructor' }]).intents.length, 0, 'other keys are not the board\'s');
  });
  test('board gestures: arrows move a focused piece that may be moved, one cell, never off the board; other keys work the camera', () => {
    same(play([{ type: 'key', key: 'ArrowRight', pieceId: 'wren' }]).intents, [{ type: 'pieceMoved', id: 'wren', from: { x: 2, y: 2 }, to: { x: 3, y: 2 }, path: [{ x: 2, y: 2 }, { x: 3, y: 2 }], distance: 5 }]);
    assert.strictEqual(play([{ type: 'key', key: 'ArrowUp', pieceId: 'wren' }], table({ pieces: [{ id: 'wren', x: 2, y: 0, name: 'Wren' }] })).intents.length, 0);
    same(play([{ type: 'key', key: 'Enter', pieceId: 'gnawer' }]).intents, [{ type: 'pieceChosen', id: 'gnawer' }]);
    const panned = play([{ type: 'key', key: 'ArrowRight', shift: true }]).intents[0];
    same([panned.type, panned.x, panned.reason], ['cameraChanged', 7, 'key'], 'shift and right looks a fifth of the box to the right');
    assert.strictEqual(play([{ type: 'key', key: '+' }]).intents[0].zoom, 50);
    assert.strictEqual(play([{ type: 'key', key: '-' }]).intents[0].zoom, 32);
    same(play([{ type: 'key', key: '0' }], table({ camera: { x: 1, y: 1, zoom: 90 } })).intents[0], { type: 'cameraChanged', ...boardCamera.fit({ w: 10, h: 8 }, { width: 400, height: 320 }), reason: 'fit' });
  });
  test('board gestures: a hovering mouse says which piece it is over and where it points, and a drag says what reach is left', () => {
    const hover = (x, y, time) => ({ type: 'move', pointerId: 5, time, ...at(x, y) });
    const moved = play([hover(2.5, 2.5, 0), hover(2.6, 2.5, 10), hover(5, 5, 100), { type: 'leave' }]);
    same(moved.intents, [{ type: 'pieceHovered', id: 'wren' }, { type: 'pointerMoved', point: { x: 2.5, y: 2.5 } }, { type: 'pieceHovered', id: null }, { type: 'pointerMoved', point: { x: 5, y: 5 } }, { type: 'pointerMoved', point: null }]);
    const reach = { budget: 30, cells: [{ x: 3, y: 2, cost: 5 }, { x: 4, y: 2, cost: 15 }] };
    const within = table({ overlays: { reach } });
    const held = play([press(2.5, 2.5), drag(4.5, 2.5)], within);
    same([boardGestures.preview(held.state, within).drag.label, boardGestures.preview(held.state, within).drag.isOutOfReach], ['15 ft, 15 ft left', false], 'the cost is the page\'s (rough ground counted), not the straight distance');
    const beyond = play([press(2.5, 2.5), drag(6.5, 2.5)], within);
    same([boardGestures.preview(beyond.state, within).drag.label, boardGestures.preview(beyond.state, within).drag.isOutOfReach], ['20 ft', true]);
    assert.strictEqual(boardGestures.preview(held.state, table({ overlays: { reach: { ...reach, pieceId: 'gnawer' } } })).drag.label, '10 ft', 'reach handed for another piece is not this one\'s');
    // The board hands the hand its overlays less what the viewer has not seen: a reach cell in the fog is then out of reach, not "15 ft".
    const fogged = table({ overlays: Kit.boardPicture.seenOverlays({ reach }, { w: 10, h: 8, get: () => ({ id: 'floor' }) }, Array.from({ length: 80 }, (unused, index) => (index % 10 === 4 ? 0 : 1))) });
    same([boardGestures.preview(held.state, fogged).drag.label, boardGestures.preview(held.state, fogged).drag.isOutOfReach], ['10 ft', true], 'dragged onto a cell of the reach that lies in the fog');
    const nearer = play([press(2.5, 2.5), drag(3.5, 2.5)], fogged);
    same([boardGestures.preview(nearer.state, fogged).drag.label, boardGestures.preview(nearer.state, fogged).drag.isOutOfReach], ['5 ft, 25 ft left', false], 'control: the seen cell of the same reach is still in reach');
    assert.throws(() => boardGestures.step(boardGestures.initial(), { type: 'shake' }, table()), /unknown input type "shake"/);
    assert.strictEqual(boardGestures.isPressing(play([press(4.5, 5.5)]).state), true);
    const cancelled = play([press(2.5, 2.5), drag(4.5, 2.5), { type: 'cancel', pointerId: 1 }]);
    same([cancelled.intents.length, cancelled.state.gesture], [0, null], 'a cancelled drag asks for nothing');
  });
  test('board geometry: the names of pieces sharing a cell are placed so that none lies on another', () => {
    const named = (count) => boardGeometry.placedPieces(Array.from({ length: count }, (_unused, index) => ({ id: 'p' + index, x: 2, y: 2 }))).map((row) => row.name);
    same(named(1), ['below'], 'alone, a name hangs under its piece');
    same(named(2), ['above', 'below'], 'two: one name over its piece and one under');
    same(named(4), ['held', 'held', 'held', 'held'], 'four: each name waits until its piece is pointed at');
    same(boardPicture.pieceRows([{ id: 'a', x: 0, y: 0, name: 'A' }, { id: 'b', x: 0, y: 0, name: 'B' }, { id: 'c', x: 3, y: 0, size: 2, name: 'C' }]).map((row) => row.id + ' ' + row.namePlace), ['a above', 'b below', 'c below']);
  });
  test('board picture: a scene lit by its own lights is dark away from them, and the veil is black only where nothing is seen', () => {
    const board = boardFrom(['.........']), light = [1, 1, 1, 1, 1, 1, 1, 0.45, 0];
    /** The byte over cell (x, 0): the map has a rim of one cell, so its second row starts one byte in. */
    const over = (map, x) => map.darkness[map.columns + x + 1];
    const day = boardPicture.fog(board, light);
    same([over(day, 0), over(day, 7), over(day, 8)], [0, 140, 255], 'with no shade given, darkness is only what the light map says');
    const torch = { ambient: 0.5, glows: [{ x: 0.5, y: 0.5, radius: 4 }] };
    const night = boardPicture.fog(board, light, undefined, torch);
    same([over(night, 0), over(night, 2), over(night, 6), over(night, 7), over(night, 8)], [0, 64, 128, 198, 255], 'clear at the flame, half way dark half way out, ambient beyond its reach, darker still where dimmed, black where unseen');
    assert.ok(over(night, 1) < over(night, 2) && over(night, 2) < over(night, 3), 'the dark deepens steadily away from the flame');
    same(Array.from(boardPicture.fog(board, light, undefined, { ambient: 1, glows: torch.glows }).darkness), Array.from(day.darkness), 'full ambient light is daylight, whatever burns');
    same(over(boardPicture.fog(board, light, undefined, { ambient: 0.5 }), 0), 128, 'no lights: the ambient darkness everywhere seen');
    same(over(boardPicture.fog(board, light, undefined, { ambient: -3 }), 0), 255, 'an ambient below nothing is nothing');
    const veil = boardPicture.veil(board, light);
    same([over(veil, 0), over(veil, 7), over(veil, 8), veil.darkness[0], veil.isClear], [0, 0, 255, 255, false], 'dimmed ground is not veiled; unseen ground and what lies off the board is');
    same([veil.x0, veil.y0, veil.columns, veil.rows], [day.x0, day.y0, day.columns, day.rows], 'both maps cover the same cells');
    const order = (name) => boardPicture.LAYERS.indexOf(name);
    assert.ok(order('ground') < order('fog') && order('fog') < order('marks') && order('marks') < order('light') && order('light') < order('pieces') && order('pieces') < order('effects'), 'fog under the drawings, light over them, pieces above both');
  });
  test('board camera: "fit" stops at a comfortable cell, and limits a page leaves out are the defaults', () => {
    const small = boardFrom(['...', '...']);
    same(boardCamera.fit(small, VIEW).zoom, 72, 'a map of six cells is not blown up to fill the screen');
    same(boardCamera.fit(small, VIEW, { fitMax: 100 }).zoom, 100, 'a page may set the cap');
    same(boardCamera.fit(small, VIEW, { fitMax: 500 }).zoom, 160, 'never past the most a cell may be');
    same(boardCamera.fit(small, VIEW, { max: 40 }).zoom, 40);
    same(boardCamera.fit(boardFrom(Array.from({ length: 128 }, () => '.'.repeat(128))), VIEW).zoom, 6, 'nor below the least');
    same(boardCamera.limitsOf({ min: 10 }), { min: 10, max: 160, fitMax: 72 });
    same(boardCamera.limitsOf(undefined), boardCamera.ZOOM_LIMITS);
    same(boardCamera.zoomedAt({ x: 1, y: 1, zoom: 72 }, VIEW, { x: 400, y: 300 }, 2, { min: 10 }).zoom, 144, 'the hand zooms past what fit chose, with limits only partly given');
  });
  test('board picture: ground that gives light is found only where it is seen, and a product adds its own', () => {
    const board = Kit.grid(3, 1, { fill: (x) => [{ id: 'floor' }, { id: 'brazier' }, { id: 'torch' }][x] });
    same(boardPicture.lookGlows(board, null), [{ id: 'ground-1-0', x: 1.5, y: 0.5, radius: 5, flicker: true }, { id: 'ground-2-0', x: 2.5, y: 0.5, radius: 4, flicker: true }]);
    same(boardPicture.lookGlows(board, [1, 0.45, 0]).map((glow) => glow.id), ['ground-1-0'], 'a remembered brazier glows; one never seen does not exist');
    const looks = { ...boardPicture.TERRAIN_LOOKS, floor: { fill: '#000', glow: { radius: 2, colour: 'gold' } }, brazier: { fill: '#000' } };
    same(boardPicture.lookGlows(board, null, looks)[0], { id: 'ground-0-0', x: 0.5, y: 0.5, radius: 2, colour: 'gold', flicker: false }, "a product's row may glow in its own colour");
    same(boardPicture.lookGlows(board, null, looks).length, 2, 'and a row a product replaced no longer does');
    ['barrel', 'chest', 'table', 'cart', 'well', 'statue', 'crate'].forEach((id) => assert.strictEqual(boardPicture.lookOf({ id }).look.prop, id, id + ' is drawn as what the map calls it'));
    assert.ok(Object.values(boardPicture.FIGURES).every((row) => typeof row === 'string' && row.startsWith('M')), 'every figure the kit ships is a drawn outline');
  });
  test('board gestures: an event carries back exactly the colour the tool carried, a palette key included', () => {
    const drawn = play([press(4.2, 5.2), drag(5.6, 5.9), lift(5.6, 5.9)], table({ tool: { id: 'draw', shape: 'line', colour: 'seat-2', layer: 'private' } })).intents[0];
    same([drawn.type, drawn.mark.colour, drawn.mark.layer], ['markAdded', 'seat-2', 'private'], 'the board never turns a key into a colour on the way out');
    const laid = play([press(5, 4), drag(7, 4), lift(7, 4)], table({ tool: { id: 'template', shape: 'cone', size: 15, colour: 'seat-2' } })).intents[0];
    same([laid.type, laid.colour], ['templatePlaced', 'seat-2']);
  });
  test('board picture and camera: "fit" means what the viewer has seen, with a cell of margin', () => {
    const board = boardFrom(Array.from({ length: 8 }, () => '..........'));
    const light = Array.from({ length: 80 }, (_unused, index) => (index % 10 >= 3 && index % 10 <= 5 && Math.floor(index / 10) >= 2 && Math.floor(index / 10) <= 3 ? 1 : 0));
    same(boardPicture.seenRange(board, light), { x0: 2, y0: 1, x1: 7, y1: 5 }, 'the seen cells and one more all round');
    same(boardPicture.seenRange(board, light, 0), { x0: 3, y0: 2, x1: 6, y1: 4 });
    same(boardPicture.seenRange(board, null), { x0: 0, y0: 0, x1: 10, y1: 8 }, 'no light map: everything is seen');
    same(boardPicture.seenRange(board, light.map(() => 0)), { x0: 0, y0: 0, x1: 10, y1: 8 }, 'nothing seen: the whole board, so the view is never empty');
    light[0] = 1;
    same(boardPicture.seenRange(board, light), { x0: 0, y0: 0, x1: 7, y1: 5 }, 'the margin stops at the edge of the board');
    const whole = boardCamera.fit(board, VIEW), part = boardCamera.fit(board, VIEW, undefined, { x0: 2, y0: 1, x1: 7, y1: 5 });
    same([part.x, part.y], [4.5, 3], 'the camera looks at the middle of the range');
    assert.ok(part.zoom > whole.zoom, 'a part of the board is drawn larger than the whole of it');
    same(boardCamera.fit(board, VIEW, undefined, { x0: 4, y0: 4, x1: 4, y1: 9 }), whole, 'an empty range is no range');
    const fitted = boardGestures.step(boardGestures.initial(), { type: 'key', key: '0' }, table({ seen: { x0: 2, y0: 1, x1: 7, y1: 5 } })).intents[0];
    same([fitted.type, fitted.x, fitted.y, fitted.reason], ['cameraChanged', 4.5, 3, 'fit'], 'the fit key shows what has been seen');
  });
  test('board camera: on a phone the whole board is fitted into the band the panels leave, and never drawn smaller than the least', () => {
    const PHONE = { width: 390, height: 844, insets: { top: 170, bottom: 120 } }, board = { w: 26, h: 18 };
    const fitted = boardCamera.fit(board, PHONE);
    const corner = boardCamera.toScreen(fitted, PHONE, { x: 0, y: 0 }), far = boardCamera.toScreen(fitted, PHONE, { x: 26, y: 18 });
    assert.ok(corner.x >= 0 && far.x <= 390 && corner.y >= 170 && far.y <= 844 - 120, 'every cell lies between the panels');
    near((corner.y + far.y) / 2, 170 + (844 - 170 - 120) / 2, 'and the board is in the middle of that band');
    const floored = boardCamera.fit(board, PHONE, { min: 24 });
    same([floored.zoom, floored.x, floored.y], [24, 13, 9], 'a floor on the zoom wins over fitting: the board is then larger than the band and centred in it');
    assert.ok(fitted.zoom < 24);
  });
  test('board camera: a label is kept inside the part no panel covers', () => {
    const view = { width: 800, height: 600, insets: { right: 300, top: 40 } }, size = { width: 80, height: 20 };
    same(boardCamera.keptInOpening(view, { x: 200, y: 300 }, size), { x: 160, y: 290 }, 'with room it is centred where asked');
    same(boardCamera.keptInOpening(view, { x: 700, y: 50 }, size), { x: 420, y: 40 }, 'under the right panel it is pushed in to the edge of the opening; near the top panel, below it');
    same(boardCamera.keptInOpening(view, { x: -50, y: 900 }, size, 4), { x: 4, y: 576 }, 'a margin is kept from the edge');
    same(boardCamera.keptInOpening({ width: 800, height: 600 }, { x: 790, y: 595 }, size), { x: 720, y: 580 }, 'no panels: the viewport is the opening');
    same(boardCamera.keptInOpening({ width: 100, height: 600, insets: { left: 60 } }, { x: 80, y: 300 }, size), { x: 60, y: 290 }, 'a box wider than the opening starts at its left');
  });
  test('board camera: insets measured from panels leave the board the most room clear of all of them', () => {
    const insets = boardCamera.insetsClearOf;
    same(insets({ width: 800, height: 600 }, [{ x0: 0, y0: 0, x1: 300, y1: 100 }]), { top: 100, right: 0, bottom: 0, left: 0 }, 'a panel in a corner is cleared by the side that loses less');
    same(insets({ width: 800, height: 600 }, [], { least: { top: 56 } }), { top: 56, right: 0, bottom: 0, left: 0 }, 'no panels: the least insets, and nothing more');
    same(insets({ width: 800, height: 600 }, [{ x0: 900, y0: 0, x1: 1000, y1: 600 }, { x0: 10, y0: 10, x1: 10, y1: 90 }]), { top: 0, right: 0, bottom: 0, left: 0 }, 'a panel outside the box, or with no area, covers nothing');
    same(insets({ width: 800, height: 600 }, [{ x0: 0, y0: 0, x1: 800, y1: 600 }], { least: { left: 4 } }), { top: 0, right: 0, bottom: 0, left: 4 }, 'panels that cover everything leave the least insets');
    // The kit's board screen at a desk: the title over the top left, the rail below it, the report and the sight switches on the right, the hint along the bottom.
    const desk = [{ x0: 16, y0: 58, x1: 372, y1: 214 }, { x0: 16, y0: 216, x1: 72, y1: 656 }, { x0: 1140, y0: 58, x1: 1424, y1: 359 }, { x0: 493, y0: 853, x1: 947, y1: 884 }];
    same(insets({ width: 1440, height: 900 }, desk, { least: { top: 56 }, gap: 8 }), { top: 222, right: 308, bottom: 55, left: 80 }, 'a desk: clear of the title by the top, of the rail by the left, a gap from each');
    // On a phone: the title and the sight switches at the top, the report line over the rail at the bottom.
    const phone = [{ x0: 10, y0: 58, x1: 380, y1: 170 }, { x0: 10, y0: 176, x1: 380, y1: 250 }, { x0: 10, y0: 690, x1: 380, y1: 721 }, { x0: 73, y0: 729, x1: 317, y1: 832 }];
    same(insets({ width: 390, height: 844 }, phone, { least: { top: 56 }, gap: 8 }), { top: 258, right: 0, bottom: 162, left: 0 }, 'a phone: the band between the sight switches and the report line');
    same(insets({ width: 390, height: 844 }, phone.filter((_, index) => index !== 2), { least: { top: 56 }, gap: 8 }).bottom, 844 - 729 + 8, 'without the report line the band would reach down to the rail (the measure can see it)');
  });
  test('board geometry: a name sits where it covers no other piece, no object and no other name', () => {
    const at = (id, x, y, name = 'Wren', more = {}) => ({ id, x, y, name, ...more });
    const places = (pieces, options) => Object.fromEntries(boardGeometry.namePlaces(boardGeometry.placedPieces(pieces), options));
    same(places([at('a', 5, 5)]), { a: 'below' }, 'alone, below');
    same(places([at('a', 5, 5), at('s', 5, 6)]).a, 'above', 'someone stands below');
    same(places([at('a', 5, 5), at('s', 5, 6), at('n', 5, 4)]).a, 'right', 'and above');
    same(places([at('a', 5, 5), at('s', 5, 6), at('n', 5, 4), at('e', 6, 5)]).a, 'left');
    same(places([at('a', 5, 5), at('s', 5, 6), at('n', 5, 4), at('e', 6, 5), at('w', 4, 5)]).a, 'below', 'hemmed in on every side, it stays where it would have been');
    same(places([at('a', 5, 5)], { isBlocked: (x, y) => x === 5 && y === 6 }).a, 'above', 'an object stands on the cell below');
    same(places([at('a', 5, 5)], { isBlocked: (x, y) => x === 7 && y === 6 }).a, 'below', 'an object further off is not covered');
    same(places([at('a', 5, 5, 'Bone Warden'), at('b', 6, 5, 'Bone Warden')]), { a: 'below', b: 'above' }, 'two long names side by side: the second gives way to the first');
    same(places([at('a', 5, 5), at('d', 6, 6)], { cellPixels: 48 }).a, 'below', 'at an ordinary size a neighbour on the diagonal is clear of the label');
    same(places([at('a', 5, 5), at('d', 6, 6)], { cellPixels: 24 }).a, 'above', 'on a small board the label is larger against the cells, and reaches it');
    same(places([at('a', 2, 2), at('b', 2, 2), at('c', 2, 2)]), { a: 'above', b: 'held', c: 'held' }, 'three on a cell: the names held back stay held');
    same(places([at('a', 5, 5), at('s', 5, 6)], { places: [{ id: 'right', x: 1, y: 0 }] }).a, 'right', 'a product may hand in its own places');
  });
  test('board geometry: what a label says besides the name is never cut: only the name is cut short, and a label is never cut narrower than its figures and a few letters', () => {
    const at = (id, x, y, name) => ({ id, x, y, name });
    const NAME = 'Isolde the Unwavering', FIGURES_LETTERS = ' Snared 12/22'.length, CELL_PIXELS = 40;
    const typeCells = Math.min(Math.max(CELL_PIXELS * boardGeometry.NAME_BOX.font.share, boardGeometry.NAME_BOX.font.least), boardGeometry.NAME_BOX.font.most) / CELL_PIXELS;
    const figuresCells = FIGURES_LETTERS * boardGeometry.NAME_BOX.letter * typeCells;
    const box = (name, fixedLetters) => boardGeometry.nameBox({ x: 5.5, y: 5.5, span: 1 }, boardGeometry.NAME_PLACES[0], name.length + fixedLetters, CELL_PIXELS, undefined, fixedLetters);
    const whole = box(NAME, FIGURES_LETTERS), nameOnly = box(NAME, 0);
    assert.ok(whole.x1 - whole.x0 >= figuresCells + (nameOnly.x1 - nameOnly.x0) - 0.01, 'the cap on a label is on its name: the figures and words come on top of it (' + (whole.x1 - whole.x0).toFixed(2) + ' cells)');
    const wide = box('Wren', 30);
    assert.ok(wide.x1 - wide.x0 > boardGeometry.NAME_BOX.mostCells, 'a label whose words are long is wider than the cap on a name, not cut to it (' + (wide.x1 - wide.x0).toFixed(2) + ' cells)');
    // A piece whose label, set centred under or over it, is wider than the room the panels leave: the label is cut short to the room.
    const narrow = { x0: 3.25, y0: 0, x1: 7.75, y1: 20 };
    const crowded = boardGeometry.placedPieces([at('a', 5, 5, NAME)]);
    const cutOf = (options) => boardGeometry.nameLayout(crowded, { cellPixels: CELL_PIXELS, opening: narrow, ...options }).get('a');
    const withFigures = cutOf({ lettersOf: (piece) => piece.name.length + FIGURES_LETTERS, fixedLettersOf: () => FIGURES_LETTERS });
    assert.ok(withFigures.cells !== null && withFigures.cells <= narrow.x1 - narrow.x0, 'the label is cut to the room there is (' + withFigures.cells + ' cells in 4.5), or this check proves nothing');
    assert.ok(withFigures.cells >= figuresCells + boardGeometry.NAME_BOX.leastPixels / CELL_PIXELS - 0.01, 'a cut label keeps room for its figures and the least of its name: ' + withFigures.cells.toFixed(2) + ' cells');
    // Where the room is less than the figures and the least of the name, no cut is made: the label stays whole, and the place with room in the opening, if any, is taken.
    const tooNarrow = boardGeometry.nameLayout(crowded, { cellPixels: CELL_PIXELS, opening: { x0: 4.5, y0: 0, x1: 6.5, y1: 20 }, lettersOf: (piece) => piece.name.length + FIGURES_LETTERS, fixedLettersOf: () => FIGURES_LETTERS }).get('a');
    assert.strictEqual(tooNarrow.cells, null, 'a room too small for the figures and a few letters is not cut into: the figures are never cut');
    // The rows of the piece layer pass the words and figures on as what is never cut.
    const row = boardPicture.pieceRows([{ id: 'a', x: 5, y: 5, name: NAME, note: 'Snared', barLabel: '12/22' }], { names: { cellPixels: CELL_PIXELS, withFigures: true, opening: narrow } })[0];
    assert.ok(row.nameCells !== null && row.nameCells >= figuresCells + boardGeometry.NAME_BOX.leastPixels / CELL_PIXELS - 0.01, 'a piece row cuts its label to no less than its words, its figures and a few letters of its name: ' + row.nameCells);
    const nameOnlyCut = boardGeometry.nameLayout(crowded, { cellPixels: CELL_PIXELS, opening: { x0: 4, y0: 0, x1: 7, y1: 20 }, lettersOf: (piece) => piece.name.length }).get('a');
    assert.ok(nameOnlyCut.cells !== null && nameOnlyCut.cells <= 3 && nameOnlyCut.cells >= boardGeometry.NAME_BOX.leastPixels / CELL_PIXELS - 0.01, 'a label with no figures is cut as it always was, to the room, and to no less than the least of the name: ' + nameOnlyCut.cells);
  });
  test('board geometry: a name whose piece stands in the opening is kept inside it, and one whose piece does not is placed as before', () => {
    const at = (id, x, y, name = 'Wren') => ({ id, x, y, name });
    const places = (pieces, options) => Object.fromEntries(boardGeometry.namePlaces(boardGeometry.placedPieces(pieces), options));
    const open = { x0: 0, y0: 0, x1: 20, y1: 20 };
    same(places([at('a', 5, 5)], { opening: open }).a, 'below', 'room on every side: below, as with no opening');
    same(places([at('a', 5, 19)], { opening: open }).a, 'above', 'a panel or the screen edge just below: above');
    same(places([at('a', 5, 19)]).a, 'below', 'control: with no opening the same piece keeps below');
    same(places([at('a', 19, 5, 'Bone Warden')], { opening: open }).a, 'left', 'at the right edge a long name centred under or over would run out: left');
    same(places([at('a', 5, 19), at('n', 5, 18)], { opening: open }).a, 'right', 'below runs out and above is taken by a neighbour: the first place inside that is free');
    same(places([at('a', 5, 19), at('n', 5, 18), at('e', 6, 19), at('w', 4, 19)], { opening: open }).a, 'above', 'every place inside covers someone: the first inside, not the first of all (below, under the panel)');
    same(places([at('a', 5, 21)], { opening: open }).a, 'below', 'a piece whose middle is out of the opening is placed as if there were none');
    const box = boardGeometry.nameBox({ x: 5.5, y: 5.5, span: 1 }, boardGeometry.NAME_PLACES[0], 4, 48);
    near(box.y0, 5.5 + boardGeometry.NAME_BOX.reach, 'the label begins at the reach of its piece');
    near((box.x0 + box.x1) / 2, 5.5, 'and is centred under it');
    const rows = boardPicture.pieceRows([at('a', 5, 5), at('s', 5, 6)], { names: {} });
    // Each row says where its label lies, so a press on a name can be told (Kit.boardGeometry.nameAt).
    const boxed = boardPicture.pieceRows([at('a', 5, 5), at('s', 5, 6)], { names: { cellPixels: 60 } });
    const placedAbove = boardGeometry.nameBox({ x: 5.5, y: 5.5, span: 1 }, boardGeometry.NAME_PLACES.find((place) => place.id === 'above'), boxed[0].piece.name.length, 60);
    same([boxed[0].namePlace, boxed[0].nameBox], ['above', placedAbove], 'the box of the place its name was given, at the size the board is drawn');
    assert.ok(boxed[0].nameBox.y1 <= 5.5 - boardGeometry.PIECE_FILL / 2 && boardGeometry.nameAt([{ id: 'a', ...boxed[0].nameBox }], { x: 5.5, y: (boxed[0].nameBox.y0 + boxed[0].nameBox.y1) / 2 }) === 'a', 'it lies clear of the disc, and a point in it is on that name');
    same(boardPicture.pieceRows([at('a', 5, 5)]).map((row) => row.nameBox), [null], 'with names not placed, no box is claimed');
    same(rows.map((row) => row.id + ' ' + row.namePlace), ['a above', 's below'], 'the rows of the piece layer carry the places when asked to place names');
  });
  test('board picture: a creature last seen is a state with words, and a note on a piece is set beside its name', () => {
    const rows = boardPicture.pieceRows([{ id: 'w', x: 1, y: 1, name: 'Cinder Wisp', states: ['remembered'] }, { id: 'n', x: 3, y: 1, name: 'Wisp', states: ['remembered'], note: 'two rounds ago' }, { id: 'p', x: 5, y: 1, name: 'Wren' }]);
    same(rows.map((row) => row.words), [['last seen'], ['two rounds ago'], []], "the state's words, or the piece's own note in their place");
    same(rows[0].label, 'Cinder Wisp, last seen here, not in sight now');
    same(rows[1].label, 'Wisp, last seen here, not in sight now, two rounds ago', 'a screen reader hears the note too');
    same([rows[0].vars['--piece-ring-style'], Number(rows[0].vars['--piece-opacity']) < 1], [undefined, true], 'faded and said in words, with no dashed rim');
    const renamed = boardPicture.pieceRows([{ id: 'w', x: 1, y: 1, name: 'Wisp', states: ['remembered'] }], { states: { ...boardPicture.PIECE_STATES, remembered: { ...boardPicture.PIECE_STATES.remembered, words: 'was here' } } });
    same(renamed[0].words, ['was here'], 'a product changes the words by replacing the row');
  });
  test('board picture: a passing effect rises from its piece, fades, and tells nothing of a piece the board was not handed', () => {
    const rows = boardPicture.pieceRows([{ id: 'wren', x: 4, y: 4, name: 'Wren' }, { id: 'ogre', x: 8, y: 2, size: 2, name: 'Ogre' }]);
    const { lifeMs } = boardPicture.PIECE_EFFECT, START = 1000;
    const effects = [
      { id: 'e1', pieceId: 'wren', kind: 'hit', text: '-7', at: START },
      { id: 'e2', pieceId: 'ogre', kind: 'miss', at: START },
      { id: 'e3', pieceId: 'unseen', kind: 'hit', text: '-3', at: START },
      { id: 'e4', pieceId: 'wren', kind: 'made-up', text: 'Stunned', colour: 'seat-2', at: START + 100 },
    ];
    const early = boardPicture.effectRows(effects, rows, START + 200), late = boardPicture.effectRows(effects, rows, START + lifeMs - 100);
    same(early.map((row) => row.id), ['e1', 'e2', 'e4'], 'an effect on a piece that was not handed in is not drawn');
    same(early.map((row) => [row.text, row.colour]), [['-7', '--board-danger'], ['Miss', '--board-ink'], ['Stunned', 'seat-2']], "its own words and colour, else its kind's; an unknown kind is drawn as a note");
    same([early[0].x, early[1].x], [4.5, 9], 'over the middle of its piece');
    assert.ok(early[0].y < 4.5 && early[0].y > 4.5 - boardGeometry.PIECE_FILL / 2, 'it begins over the face of its piece, above the middle');
    assert.ok(late[0].y < 4.5 - boardGeometry.PIECE_FILL / 2, 'and climbs clear of its rim');
    assert.ok(early[2].y < early[0].y, 'a second effect on the same piece is set above the first');
    same([early[0].alpha, late[0].alpha < 0.5, !!early[0].ring, late[0].ring, early[1].ring], [1, true, true, null, null], 'whole at first and fading at the end; a hit sends out a ring, briefly; a miss none');
    same(boardPicture.effectRows(effects, rows, START + lifeMs).map((row) => row.id), ['e4'], 'gone when its life is over: only the one that began later still shows');
    same(boardPicture.effectRows(effects, rows, START + lifeMs + 100), []);
    same(boardPicture.effectRows(effects, rows, START - 1), [], 'and not begun before its time');
    const still = boardPicture.effectRows(effects, rows, START + 200, { isStill: true }), stillLate = boardPicture.effectRows(effects, rows, START + lifeMs - 100, { isStill: true });
    same([still[0].y, still[0].ring, stillLate[0].alpha], [stillLate[0].y, null, 1], 'asked for stillness: the words stand where they are, whole, and no ring moves');
    const custom = boardPicture.effectRows([{ id: 'c', pieceId: 'wren', kind: 'burn', at: START }], rows, START + 1, { looks: { ...boardPicture.PIECE_EFFECTS, burn: { colour: 'orange', text: 'Burning' } } });
    same([custom[0].text, custom[0].colour], ['Burning', 'orange'], 'a product adds a row');
  });
}

// ---- the board's sample page (kit/board-sample.js): what each seat is handed, and the answer to each thing the board reports ----
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', 'board-sample.js'), 'utf8'), sandbox, { filename: 'board-sample.js' });
{
  const { boardSample, boardPicture } = Kit;
  const same = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);
  const scene = boardSample.scene(), WIDTH = scene.rows[0].length;
  const sum = (numbers) => Array.from(numbers).reduce((total, value) => total + value, 0);
  const ids = (rows) => rows.map((row) => row.id);

  test('board sample: a player is handed only what the party has seen, the game master everything', () => {
    const gm = boardSample.viewFor(scene, 'gm'), ann = boardSample.viewFor(scene, 'ann');
    same([gm.pieces.length, gm.marks.length, gm.glows.length], [scene.pieces.length, scene.marks.length, scene.glows.length]);
    same(ids(ann.pieces), ['wren', 'bram', 'isolde', 'tamsin', 'warden', 'rat-a', 'rat-b', 'bat', 'acolyte', 'wisp'], 'the hidden Lurker and the Hulk out of sight are not in what she is sent');
    const wisp = ann.pieces.find((piece) => piece.id === 'wisp'), truly = scene.pieces.find((piece) => piece.id === 'wisp');
    same([wisp.x, wisp.y, wisp.states, wisp.bar, wisp.lastSeen], [truly.lastSeen.x, truly.lastSeen.y, ['foe', 'remembered'], null, undefined], 'a foe seen before and out of sight now is sent where it was last seen, as remembered, and still as a foe');
    assert.ok(wisp.x !== truly.x && wisp.y !== truly.y && wisp.x !== truly.x + 0.5, 'and nothing of where it is now');
    let unseenGround = 0, seen = 0;
    for (let y = 0; y < ann.board.h; y++) for (let x = 0; x < ann.board.w; x++) {
      if (boardPicture.lightAt(ann.board, ann.light, x, y) > 0) seen += 1;
      else if (ann.board.get(x, y)) unseenGround += 1;
    }
    assert.strictEqual(unseenGround, 0, 'a cell she has not seen holds no terrain at all');
    assert.ok(seen > 0 && seen < ann.board.w * ann.board.h, 'she has seen some of the chapel and not all of it');
    assert.ok(ann.pieces.filter((piece) => piece.side === 'foe').every((piece) => piece.bar === null), "a foe's health is not hers to see");
    assert.strictEqual(gm.pieces.find((piece) => piece.id === 'warden').bar, 0.8);
    same(ids(ann.marks), ['m-arrow'], 'her own drawing; not the private one, nor those on ground she has not seen');
    const mine = boardSample.viewFor(boardSample.marked(scene, { kind: 'line', layer: 'private', points: [{ x: 22, y: 3 }, { x: 23, y: 3 }] }, 'ann'), 'ann');
    assert.strictEqual(mine.marks.length, 2, 'her own drawing is hers wherever it lies');
    assert.ok(ann.glows.length < gm.glows.length && ann.glows.every((glow) => boardPicture.lightAt(ann.board, ann.light, Math.floor(glow.x), Math.floor(glow.y)) > 0), 'no light burns for her where she has not been');
    same([ann.ambient, ann.viewer, ann.scale.unitsPerCell], [scene.ambient, 'ann', 5]);
    same(boardSample.viewFor(scene, 'someone').can, {}, 'a spectator is handed the same cut board and may do nothing');
  });
  test('board sample: a creature on ground the party only remembers is not sent, whether or not it hides', () => {
    // The Gloom Bat flies into the store room, which Ann remembers and does not see: nothing marks it hidden.
    const STORE = { x: 4, y: 11 };
    const flown = { ...scene, pieces: scene.pieces.map((piece) => (piece.id === 'bat' ? { ...piece, ...STORE } : piece)) };
    const ann = boardSample.viewFor(flown, 'ann'), gm = boardSample.viewFor(flown, 'gm');
    assert.strictEqual(boardPicture.lightAt(ann.board, ann.light, STORE.x, STORE.y), Math.fround(boardPicture.LIGHT.dimmed), 'the cell is remembered, not seen now, as the tabletop\'s own light levels give it');
    assert.ok(ann.board.get(STORE.x, STORE.y), 'and its ground is hers to see');
    same([ids(ann.pieces).includes('bat'), ids(gm.pieces).includes('bat'), ids(boardSample.viewFor(scene, 'ann').pieces).includes('bat')], [false, true, true], 'out of sight for her, there for the game master, and sent while it was in sight');
    assert.ok(!/Gloom Bat/.test(JSON.stringify(ann.pieces)), 'no word of it is in her pieces');
    const hiding = { ...scene, pieces: scene.pieces.map((piece) => (piece.id === 'wren' ? { ...piece, states: ['hidden'] } : piece)) };
    same([ids(boardSample.viewFor(hiding, 'ann').pieces).includes('wren'), ids(boardSample.viewFor(hiding, 'bob').pieces).includes('wren')], [true, false], 'a piece that hides is told to its owner and to no other player');
  });
  test('board sample: a reach is worked out on the board its viewer is shown, so no unseen cell is in it', () => {
    // Wren by the vestry door: a walk from there, worked out on the whole map, runs into ground Ann has not seen.
    const there = boardSample.moved(scene, 'wren', { x: 19, y: 3 }, 'ann');
    const ann = boardSample.viewFor(there, 'ann'), wren = ann.pieces.find((piece) => piece.id === 'wren');
    const isHers = (cell) => boardPicture.isSeen(ann.board, ann.light, cell.x, cell.y);
    const onTheWholeMap = boardSample.reachFor(boardSample.boardOf(there), wren, there.scale);
    assert.ok(onTheWholeMap.cells.some((cell) => !isHers(cell)), 'control: the whole map\'s reach does hold cells she has not seen');
    const hers = boardSample.reachOf(there, 'ann', 'wren');
    assert.ok(hers.cells.length > 0 && hers.cells.every(isHers), 'hers holds none');
    assert.ok(hers.cells.length < onTheWholeMap.cells.length, 'and is the smaller for it');
    same([hers.pieceId, hers.budget], ['wren', boardSample.WALK_UNITS]);
    same(boardSample.reachFor(ann.board, wren, there.scale), hers, 'reachFor takes a cut board as it takes a whole one');
    same([boardSample.reachOf(scene, 'ann', 'warden'), boardSample.reachOf(scene, 'zed', 'wren'), boardSample.reachOf(scene, 'ann', 'lurker'), boardSample.reachOf(scene, 'ann', null)], [null, null, null, null], 'no reach for a piece that is not hers to move, for a spectator, or for a piece she is not shown');
    assert.ok(boardSample.reachOf(scene, 'gm', 'warden').cells.length > 0, 'the game master is told the reach of any piece');
  });
  test('board sample areas: a Dash band lies round the walk, a long range round the plain one, and none holds a cell the viewer has not seen', () => {
    const there = boardSample.moved(scene, 'wren', { x: 19, y: 3 }, 'ann');
    const ann = boardSample.viewFor(there, 'ann');
    const isHers = (cell) => boardPicture.isSeen(ann.board, ann.light, cell.x, cell.y);
    const areas = boardSample.areasFor(there, 'ann', 'wren');
    same(areas.map((area) => area.id), ['dash', 'range', 'long-range'], 'the Dash band, the plain range, the long range');
    same(areas.map((area) => area.within || null), ['reach', null, 'range'], 'the bands name what they lie round');
    areas.forEach((area) => assert.ok(area.cells.length > 0 && area.cells.every(isHers), area.id + ' holds cells, and none she has not seen'));
    const own = new Set(areas[0].cells.map((cell) => cell.x + ',' + cell.y)), walk = boardSample.reachOf(there, 'ann', 'wren');
    assert.ok(walk.cells.every((cell) => own.has(cell.x + ',' + cell.y)) && areas[0].cells.length > walk.cells.length, 'the Dash band\'s set holds the walk and more');
    same([boardSample.areasFor(scene, 'zed', 'wren'), boardSample.areasFor(scene, 'ann', 'warden'), boardSample.areasFor(scene, 'ann', null)], [[], [], []], 'none for a piece that is not hers to move');
  });
  test('board sample veils: a game master with the players\' switch on is handed the ground the players are not shown, and nobody else is handed any', () => {
    const light = boardSample.lightFor(scene, boardSample.PEOPLE.find((person) => person.isGm !== true).id), lit = boardPicture.LIGHT.lit;
    const veils = boardSample.veilsFor(scene, 'gm', ['players']);
    const veiled = new Set(veils[0].cells.map((cell) => cell.x + ',' + cell.y)), board = boardSample.boardOf(scene);
    let unlitCells = 0;
    for (let y = 0; y < board.h; y++) for (let x = 0; x < board.w; x++) if (Math.fround(light[y * board.w + x]) < Math.fround(lit)) { unlitCells++; assert.ok(veiled.has(x + ',' + y), 'the cell ' + x + ',' + y + ' the players are not shown is veiled'); }
    same([veils.length, veiled.size], [1, unlitCells], 'one veil, of exactly those cells');
    same([boardSample.veilsFor(scene, 'ann', ['players']), boardSample.veilsFor(scene, 'watcher', ['players']), boardSample.veilsFor(scene, 'gm', []), boardSample.veilsFor(scene, 'gm', ['wren'])], [[], [], [], []], 'a player and a spectator get none, and a game master none until the players\' switch is on');
  });
  test('board sample: the page asks who may ask before it answers, whatever a board reports', () => {
    const asks = (viewerId) => ['pieceMoved', 'doorToggled', 'markAdded', 'marksErased', 'fogPainted', 'pinged', 'templatePlaced', 'pieceChosen', 'constructor'].filter((type) => boardSample.allows(scene, viewerId, { type, id: 'wren' }));
    same(asks('gm'), ['pieceMoved', 'doorToggled', 'markAdded', 'marksErased', 'fogPainted', 'pinged', 'templatePlaced', 'pieceChosen', 'constructor']);
    same(asks('ann'), ['pieceMoved', 'doorToggled', 'markAdded', 'marksErased', 'pinged', 'templatePlaced', 'pieceChosen', 'constructor'], 'a player does not paint the fog');
    same(asks('bob'), ['doorToggled', 'markAdded', 'marksErased', 'pinged', 'templatePlaced', 'pieceChosen', 'constructor'], 'nor move another player\'s piece');
    same(asks('zed'), ['pieceChosen', 'constructor'], 'a spectator changes nothing; what changes nothing shared is anyone\'s to ask');
    same(Object.keys(boardSample.ASKS), ['pieceMoved', 'doorToggled', 'markAdded', 'marksErased', 'fogPainted', 'pinged', 'templatePlaced'], 'every report that changes the table has a row');
    const place = (table, id) => { const piece = table.pieces.find((candidate) => candidate.id === id); return [piece.x, piece.y]; };
    assert.strictEqual(boardSample.moved(scene, 'warden', { x: 2, y: 2 }, 'ann'), scene, 'a player\'s board asking to move the game master\'s piece is refused: the scene is the same one');
    assert.strictEqual(boardSample.moved(scene, 'wren', { x: 2, y: 2 }, 'zed'), scene, 'so is a spectator\'s');
    assert.strictEqual(boardSample.moved(scene, 'wren', { x: 2, y: 2 }, undefined), scene, 'and a move nobody is named for');
    same([place(boardSample.moved(scene, 'warden', { x: 2, y: 2 }, 'gm'), 'warden'), place(boardSample.moved(scene, 'wren', { x: 11, y: 9 }, 'ann'), 'wren')], [[2, 2], [11, 9]], 'control: who may move a piece does');
  });
  test('board sample: each seat may do what its place at the table allows', () => {
    const gm = boardSample.capabilitiesFor(scene, 'gm'), ann = boardSample.capabilitiesFor(scene, 'ann');
    same([gm.movePieces, gm.erase, gm.paintFog, gm.clearAll, gm.pingPullsView], ['all', 'all', true, true, true]);
    same([ann.movePieces, ann.erase, ann.paintFog, ann.clearAll, ann.pingPullsView, ann.draw], [['wren'], 'own', undefined, undefined, undefined, true]);
    same([boardSample.personOf('ann').name, boardSample.personOf('zed').isSpectator], ['Ann', true]);
  });
  test('board sample: a walk is counted by the table\'s rule, costs double over rubble, and stops at walls, rails and shut doors', () => {
    const board = boardSample.boardOf(scene), wren = scene.pieces.find((piece) => piece.id === 'wren');
    const reach = boardSample.reachFor(board, wren, scene.scale);
    const costAt = (x, y) => (reach.cells.find((cell) => cell.x === x && cell.y === y) || {}).cost;
    same([reach.pieceId, reach.budget, Math.max(...reach.cells.map((cell) => cell.cost))], ['wren', 30, 30], 'nothing in reach costs more than the walk allows');
    same([costAt(11, 9), costAt(8, 9), costAt(11, 10), costAt(12, 11), costAt(10, 6)], [5, 10, 5, 15, 15], 'a step is 5 ft; diagonals alternate 5 and 10');
    same([costAt(10, 9), costAt(10, 5), costAt(7, 10), costAt(9, 8)], [undefined, undefined, undefined, undefined], 'not where she stands, not past the rail, not through the shut door, not onto a pillar');
    assert.ok(reach.cells.every((cell) => !board.get(cell.x, cell.y).blocksMove), 'no cell of the reach is one that stops a step');
    const short = boardSample.reachFor(board, wren, scene.scale, 10);
    assert.ok(short.cells.length < reach.cells.length && short.cells.every((cell) => cell.cost <= 10), 'a shorter walk reaches less');
    const byRule = (rule) => boardSample.reachFor(board, wren, { ...scene.scale, rule });
    const costUnder = (rule, x, y) => (byRule(rule).cells.find((cell) => cell.x === x && cell.y === y) || {}).cost;
    same([costUnder('equal', 12, 11), costUnder('alternating', 12, 11), costUnder('manhattan', 12, 11)], [10, 15, 20], 'two diagonal steps cost what the table\'s rule says: 10 ft when a diagonal is one, 15 under 5-10-5, 20 with no diagonals');
    assert.ok(byRule('equal').cells.length > byRule('alternating').cells.length && byRule('alternating').cells.length > byRule('manhattan').cells.length, 'and the reach is the larger the cheaper a diagonal is');
    const mud = boardSample.reachFor(board, { id: 'x', x: 3, y: 13 }, scene.scale);
    same([(mud.cells.find((cell) => cell.x === 2 && cell.y === 13) || {}).cost, (mud.cells.find((cell) => cell.x === 4 && cell.y === 13) || {}).cost], [10, 5], 'a step onto rubble costs two');
  });
  test('board sample: moving a piece and opening a door change what the party sees and remembers', () => {
    const lit = (table) => boardSample.lightFor(table, 'ann').filter((value) => value === boardPicture.LIGHT.lit).length;
    const through = boardSample.moved(scene, 'wren', { x: 18, y: 4 }, 'ann');
    same([through.pieces[0].x, through.pieces[0].y, scene.pieces[0].x], [18, 4, 10], 'the piece is where it was put, in a new scene');
    assert.ok(sum(through.explored) > sum(scene.explored), 'what she sees from the vestry is remembered');
    const carried = boardSample.moved(scene, 'isolde', { x: 2, y: 2 }, 'cy').glows.find((glow) => glow.id === 'isolde');
    same([carried.x, carried.y], [2.5, 2.5], 'a light a piece carries goes with it');
    const door = { x: 7, y: 10, side: null, isOpen: false };
    const opened = boardSample.doorToggled(scene, door);
    same([boardSample.boardOf(scene).get(7, 10).id, boardSample.boardOf(opened).get(7, 10).id], ['door', 'door-open']);
    assert.ok(lit(opened) > lit(scene), 'through the open door the store room is seen again, not only remembered');
    same(boardSample.doorToggled(opened, { ...door, isOpen: true }).openDoors, scene.openDoors, 'shut again, the scene is as it was');
    const gate = { x: 20, y: 13, side: 'north', isOpen: false };
    assert.strictEqual(boardSample.boardOf(boardSample.doorToggled(scene, gate)).edges.at(20, 13, 'north').blocksMove, false, 'a door on a boundary opens too');
  });
  test('board sample: a drawing is kept with its owner, and is erased only by who may erase it', () => {
    const drawn = boardSample.marked(scene, { kind: 'line', points: [{ x: 1, y: 1 }, { x: 2, y: 2 }], colour: '#fff' }, 'ann');
    const added = drawn.marks[drawn.marks.length - 1];
    same([drawn.marks.length, added.owner, added.kind, typeof added.id], [scene.marks.length + 1, 'ann', 'line', 'string']);
    assert.ok(!ids(scene.marks).includes(added.id), 'its id is new');
    same(ids(boardSample.erased(scene, ['m-ring', 'm-arrow'], 'ann').marks), ['m-ring', 'm-note', 'm-secret'], "a player's eraser takes her own and leaves the game master's, whatever the board asked");
    same(ids(boardSample.erased(scene, ['m-ring', 'm-arrow'], 'gm').marks), ['m-note', 'm-secret'], "a game master's takes anyone's");
    assert.strictEqual(boardSample.erased(scene, ['m-arrow'], 'zed').marks.length, scene.marks.length, 'a spectator erases nothing');
  });
  test('board sample: the game master\'s veil shows and keeps cells whatever the party sees', () => {
    const at = (table, who, x, y) => boardSample.lightFor(table, who)[y * WIDTH + x];
    same([at(scene, 'ann', 20, 10), at(boardSample.veiled(scene, [{ x: 20, y: 10 }], true), 'ann', 20, 10)], [0, 1], 'a cell shown by hand is lit for a player who never saw it');
    const kept = boardSample.veiled(scene, [{ x: 10, y: 9 }], false);
    same([at(scene, 'ann', 10, 9), at(kept, 'ann', 10, 9)], [1, 0], 'a cell kept by hand is dark for a player standing on it');
    assert.ok(at(kept, 'gm', 10, 9) > 0 && at(kept, 'gm', 10, 9) < 1, 'and the game master sees it dimmed: no player does');
    assert.strictEqual(sum(scene.veil), 0, 'the scene it was made from is unchanged');
  });
  test('board sample: the largest board is as large as a tabletop allows, with pieces, lights and fog to draw', () => {
    const big = boardSample.large(128);
    same([big.board.w, big.board.h, big.light.length, new Set(ids(big.pieces)).size], [128, 128, 128 * 128, big.pieces.length]);
    assert.ok(big.pieces.length > 400 && big.glows.length > 40, 'hundreds of pieces and dozens of lights');
    assert.ok(big.light.includes(0) && big.light.includes(1) && big.light.some((value) => value > 0 && value < 1), 'seen, dimmed and unseen ground are all on it');
    assert.ok(big.pieces.every((piece) => piece.x > 0 && piece.y > 0 && piece.x < 127 && piece.y < 127), 'no piece stands in the outer wall');
    assert.strictEqual(boardSample.large(16).board.w, 16, 'the side is the caller\'s to choose');
  });
}

for (const f of ['crowd', 'craft']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', f + '.js'), 'utf8'), sandbox, { filename: f + '.js' });
test('crowd.flow: distances route around walls, cut-off cells are unreachable, goals are open', () => {
  const grid = Kit.grid.parse(['.....', '.###.', '..G#.', '.###.', '....#'], { '#': 'wall' });
  const isOpen = (cell) => cell !== 'wall';
  const field = Kit.crowd.flow(grid, [{ x: 2, y: 2 }, { x: 99, y: 99 }], isOpen, { diagonal: false });
  assert.strictEqual(field.distanceAt(2, 2), 0, 'goal');
  assert.strictEqual(field.distanceAt(1, 2), 1, 'beside goal');
  assert.strictEqual(field.distanceAt(4, 2), 10, 'the far side of the wall is a long walk, not 2 steps');
  assert.strictEqual(field.distanceAt(2, 1), Infinity, 'walls are never entered');
  assert.strictEqual(field.distanceAt(-1, 0), Infinity, 'outside the grid');
  assert.strictEqual(field.next(2, 2), null, 'no step at the goal');
  same({ ...field.next(0, 2) }, { x: 1, y: 2 }, 'steps toward the goal');
  let cell = { x: 4, y: 2 }, steps = 0;
  while (field.next(cell.x, cell.y)) { cell = field.next(cell.x, cell.y); assert.ok(isOpen(grid.get(cell.x, cell.y)), 'never steps into a wall'); steps++; }
  assert.strictEqual(steps, 10, 'following next() reaches the goal in distanceAt steps');
  const sealed = Kit.grid.parse(['G#.'], { '#': 'wall' });
  const sealedField = Kit.crowd.flow(sealed, [{ x: 0, y: 0 }], isOpen);
  assert.strictEqual(sealedField.distanceAt(2, 0), Infinity); assert.strictEqual(sealedField.next(2, 0), null, 'cut off');
  const onWall = Kit.crowd.flow(sealed, [{ x: 1, y: 0 }], isOpen);
  assert.strictEqual(onWall.distanceAt(2, 0), 1, 'a goal standing on a blocked cell still attracts its neighbours');
});
test('crowd.flow: diagonal steps never cut a wall corner', () => {
  const grid = Kit.grid.parse(['G#', '..'], { '#': 'wall' });
  const field = Kit.crowd.flow(grid, [{ x: 0, y: 0 }], (cell) => cell !== 'wall');
  assert.strictEqual(field.distanceAt(1, 1), 2, 'around the corner, not through it');
  same({ ...field.next(1, 1) }, { x: 0, y: 1 });
  const open = Kit.grid(2, 2);
  assert.strictEqual(Kit.crowd.flow(open, [{ x: 0, y: 0 }], () => true).distanceAt(1, 1), 1, 'an open diagonal is one step');
});
test('crowd.slide: stops at walls, slides along them, treats the outside as blocked', () => {
  const grid = Kit.grid.parse(['...', '.#.', '...'], { '#': 'wall' }, { cell: 2 }); // wall cell spans x,z in [-1, 1]
  const isBlocked = (cell) => cell === 'wall';
  const start = { x: -2, z: 0 };
  near(Kit.crowd.slide(grid, isBlocked, start, { x: 0.3, z: 0 }, 0.4).x, -1.7, 'free move');
  const blocked = Kit.crowd.slide(grid, isBlocked, { x: -1.5, z: 0 }, { x: 0.3, z: 0.2 }, 0.4);
  near(blocked.x, -1.5, 'x refused: the circle edge would enter the wall'); near(blocked.z, 0.2, 'z still moves: sliding');
  near(Kit.crowd.slide(grid, isBlocked, { x: -2.5, z: 0 }, { x: -0.3, z: 0 }, 0.4).x, -2.5, 'cannot leave the grid');
  same(start, { x: -2, z: 0 }, 'input position untouched');
  assert.strictEqual(Kit.crowd.isCircleBlocked(grid, isBlocked, 1.3, 0, 0.4), true, 'overlap by radius alone counts');
  assert.strictEqual(Kit.crowd.isCircleBlocked(grid, isBlocked, 1.5, 0, 0.4), false);
});
test('crowd.buckets: finds every neighbour in range, skips far ones, handles negatives and bucket edges', () => {
  const hash = Kit.crowd.buckets(2);
  const points = [{ id: 'origin', x: 0, z: 0 }, { id: 'close', x: 1.9, z: 0 }, { id: 'acrossEdge', x: 2.1, z: 0 }, { id: 'negative', x: -0.1, z: -0.1 }, { id: 'far', x: 30, z: 30 }];
  hash.fill(points);
  const idsNear = (x, z, radius) => hash.near(x, z, radius).map((point) => point.id).sort().join();
  assert.strictEqual(idsNear(0, 0, 0.5), 'close,negative,origin', 'a query on a bucket corner reads the buckets on both sides');
  assert.strictEqual(idsNear(2, 0, 0.2), 'acrossEdge,close,origin', 'neighbours across a bucket edge are found');
  assert.strictEqual(idsNear(30, 30, 1), 'far');
  assert.strictEqual(idsNear(-20, -20, 1), '', 'empty space');
  const exact = (centre, radius) => points.filter((point) => Math.hypot(point.x - centre.x, point.z - centre.z) <= radius).map((point) => point.id).sort().join();
  const filtered = (centre, radius) => hash.near(centre.x, centre.z, radius).filter((point) => Math.hypot(point.x - centre.x, point.z - centre.z) <= radius).map((point) => point.id).sort().join();
  [[{ x: 0, z: 0 }, 2.05], [{ x: 1, z: 1 }, 3], [{ x: -3, z: -3 }, 5], [{ x: 29, z: 31 }, 2]].forEach(([centre, radius]) => assert.strictEqual(filtered(centre, radius), exact(centre, radius), 'never misses a point inside the circle'));
  hash.fill([points[4]]);
  assert.strictEqual(idsNear(0, 0, 3), '', 'fill forgets what was filed before');
  assert.throws(() => Kit.crowd.buckets(0), /bucketSize must be a positive number/);
});
test('crowd.views: acquires once per entity, releases the gone, places the living', () => {
  const log = [];
  const sync = Kit.crowd.views((entity) => (log.push('get ' + entity.id), { for: entity.id }), (view) => log.push('release ' + view.for));
  const placed = [];
  sync([{ id: 1 }, { id: 2 }], (view, entity) => placed.push(view.for === entity.id));
  sync([{ id: 2 }, { id: 3 }], (view, entity) => placed.push(view.for === entity.id));
  same(log, ['get 1', 'get 2', 'release 1', 'get 3']);
  same(placed, [true, true, true, true]);
  sync([], () => assert.fail('nothing to place')); same(log.slice(4), ['release 2', 'release 3']);
});
test('craft.nodeStatus / treeLayout: statuses follow prerequisites, wallet and caps; edges light up', () => {
  const rows = [
    { id: 'edge', row: 0, col: 0, max: 2, cost: 2 }, { id: 'reap', row: 1, col: 0, max: 1, cost: 5, requires: ['edge'] },
    { id: 'vigor', row: 0, col: 2, max: 1, cost: 50 }, { id: 'both', row: 2, col: 1, cost: 1, requires: ['edge', 'vigor'] },
  ];
  const wallet = Kit.wallet({ souls: 4 }); // rows name no currency, so they spend the wallet's default one
  const tree = Kit.upgrades(rows.map((row) => ({ ...row, currency: 'souls' })), { wallet });
  const statuses = () => Kit.craft.treeLayout(tree).nodes.map((node) => node.status);
  same(statuses(), ['available', 'locked', 'short', 'locked']);
  tree.buy('edge'); // 2 left, next level costs 2
  same(statuses(), ['available', 'short', 'short', 'locked'], 'reap unlocked but 5 > 2');
  tree.buy('edge'); // 0 left
  assert.strictEqual(Kit.craft.nodeStatus(tree, 'edge'), 'maxed');
  wallet.add(5, 'souls'); tree.buy('reap'); wallet.add(1, 'souls');
  assert.strictEqual(Kit.craft.nodeStatus(tree, 'reap'), 'maxed');
  assert.strictEqual(Kit.craft.nodeStatus(tree, 'both'), 'locked', 'needs every prerequisite, not just one');
  const layout = Kit.craft.treeLayout(tree);
  assert.strictEqual(layout.columns, 3); assert.strictEqual(layout.tiers, 3);
  same(layout.edges.map((edge) => `${edge.from}>${edge.to}:${edge.isActive}`), ['edge>reap:true', 'edge>both:true', 'vigor>both:false']);
  assert.strictEqual(layout.nodes[0].level, 2); assert.strictEqual(layout.nodes[2].cost, 50);
  assert.throws(() => Kit.craft.treeLayout(Kit.upgrades([{ id: 'lost', col: 0 }])), /"lost" needs integer row and col/);
});
test('craft.reel lands on the winner and fills only from weighted entries', () => {
  const entries = [{ id: 'a', weight: 1 }, { id: 'b', weight: 3 }, { id: 'never', weight: 0 }];
  const { strip, landIndex } = Kit.craft.reel(entries, entries[0], { length: 30, rng: Kit.rng(5) });
  assert.strictEqual(strip[landIndex], entries[0]); assert.strictEqual(landIndex, 30);
  assert.ok(strip.length > landIndex + 1, 'rows follow the winner so the window is never empty below it');
  assert.ok(!strip.some((entry) => entry.id === 'never'), 'zero-weight rows never flash by');
  assert.ok(strip.filter((entry) => entry.id === 'b').length > strip.filter((entry) => entry.id === 'a').length, 'filler follows the weights');
  const seededIds = () => Kit.craft.reel(entries, entries[1], { length: 6, rng: Kit.rng(9) }).strip.map((entry) => entry.id).join();
  assert.strictEqual(seededIds(), seededIds(), 'the same seed gives the same strip');
  assert.throws(() => Kit.craft.reel(entries, { id: 'stranger' }), /winner must be one of the entries/);
});
test('craft.pity caps a losing streak and resets on a hit', () => {
  const pity = Kit.craft.pity(3), rng = Kit.rng(1);
  const rolls = Array.from({ length: 8 }, () => pity.roll(0, rng));
  same(rolls, [false, false, false, true, false, false, false, true], 'the 4th roll after 3 misses always hits');
  assert.strictEqual(Kit.craft.pity(3).roll(1, rng), true); assert.strictEqual(Kit.craft.pity(0).roll(0, rng), true, 'limit 0: always');
  const streak = Kit.craft.pity(5); streak.roll(0, rng); streak.roll(0, rng); assert.strictEqual(streak.misses(), 2);
  streak.roll(1, rng); assert.strictEqual(streak.misses(), 0, 'a hit resets the streak');
});
test('craft.compareLines: sign, percent, direction and noise', () => {
  const lines = Kit.craft.compareLines({ damage: 2.54, cooldown: -0.4, speed: -1, luck: 0.12, noise: 0.001 },
    { labels: { damage: 'Damage' }, percent: ['luck'], lowerIsBetter: ['cooldown'] });
  same(lines.map((line) => line.text), ['+2.5 Damage', '-0.4 cooldown', '-1 speed', '+12% luck']);
  same(lines.map((line) => line.isBetter), [true, true, false, true]);
  same(Kit.craft.compareLines({}), []);
});
test('loot.augment: merges a curse into a rolled item without touching the original', () => {
  const loot = Kit.loot({ rng: Kit.rng(3), rarities: [{ id: 'worn', name: 'Worn', weight: 1, affixes: 0, mult: 1 }],
    bases: [{ id: 'knife', name: 'Knife', slot: 'weapon', mods: { damage: { add: 2 } } }] });
  const item = loot.roll({ level: 0 });
  const curse = { id: 'hollow', prefix: 'Hollow', flags: { isCursed: true }, mods: { damage: { mul: 1.5 }, maxHp: { add: -30 } } };
  const cursed = Kit.loot.augment(item, curse, 2);
  assert.strictEqual(cursed.name, 'Hollow Knife'); assert.strictEqual(cursed.isCursed, true); assert.strictEqual(cursed.uid, item.uid);
  same([...cursed.affixes], ['hollow']);
  near(cursed.mods.damage.add, item.mods.damage.add, 'base add kept'); near(cursed.mods.damage.mul, 2, 'mul bonus doubled by strength');
  near(cursed.mods.maxHp.add, -60, 'drawback scales too');
  assert.strictEqual(item.name, 'Knife'); assert.strictEqual(item.mods.maxHp, undefined, 'original untouched');
  const stats = Kit.stats({ damage: 10, maxHp: 100 }); stats.mod('eq', cursed.mods);
  near(stats.get('damage'), (10 + item.mods.damage.add) * 2, 'plugs into Kit.stats'); near(stats.get('maxHp'), 40, 'drawback applies');
});
// ---- regions on the board: the outline of a set of cells, where its label rides, the six looks, and who is handed one ----
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', 'board-draw.js'), 'utf8'), sandbox, { filename: 'board-draw.js' });
{
  const { boardGeometry, boardPicture, boardSample, boardDraw } = Kit;
  const same = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);
  const cellsOf = (rows) => rows.flatMap((row, y) => [...row].map((character, x) => (character === '#' ? { x, y } : null)).filter(Boolean));
  const written = (loops) => loops.map((loop) => loop.map((corner) => corner.x + ',' + corner.y).join(' '));

  test('region outline: one cell, an L and a set given in any order trace their outer edge, clockwise from the top left', () => {
    same(written(boardGeometry.outline([{ x: 2, y: 3 }])), ['2,3 3,3 3,4 2,4'], 'one cell is its four corners');
    const corner = cellsOf(['#.', '##']);
    same(written(boardGeometry.outline(corner)), ['0,0 1,0 1,1 2,1 2,2 0,2'], 'an L has six corners: no corner where the edge runs straight on, no line between its cells');
    same(written(boardGeometry.outline([...corner].reverse())), ['0,0 1,0 1,1 2,1 2,2 0,2'], 'the order the cells come in changes nothing');
    same(written(boardGeometry.outline([...corner, corner[0]])), ['0,0 1,0 1,1 2,1 2,2 0,2'], 'a cell given twice is one cell');
    same(written(boardGeometry.outline([{ x: -2, y: -1 }, { x: -1, y: -1 }])), ['-2,-1 0,-1 0,0 -2,0'], 'cells left of and above the corner are outlined like any other');
    same(boardGeometry.outline([]), [], 'no cells, no loop');
  });
  test('region outline: a hole is a loop of its own running the other way, islands are a loop each, and a corner touch joins nothing', () => {
    same(written(boardGeometry.outline(cellsOf(['###', '#.#', '###']))), ['0,0 3,0 3,3 0,3', '1,1 1,2 2,2 2,1'], 'the ring: its outside clockwise, its hole anticlockwise');
    same(written(boardGeometry.outline(cellsOf(['#.#']))), ['0,0 1,0 1,1 0,1', '2,0 3,0 3,1 2,1'], 'two islands');
    same(written(boardGeometry.outline(cellsOf(['#.', '.#']))), ['0,0 1,0 1,1 0,1', '1,1 2,1 2,2 1,2'], 'two cells that touch at a corner are two loops: the outline never crosses the corner');
    same(written(boardGeometry.outline(cellsOf(['####', '#.##', '##.#', '####']))), ['0,0 4,0 4,4 0,4', '1,1 1,2 2,2 2,3 3,3 3,2 2,2 2,1'], 'two holes that touch at a corner are walked as one loop through it twice');
    // Every edge of the outline has the set on one side only: counted for a blob with a hole and a spur.
    const blob = cellsOf(['.###.', '##.##', '.####', '..#..']);
    const held = new Set(blob.map((cell) => cell.x + ',' + cell.y));
    const open = blob.reduce((count, cell) => count + [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => !held.has(cell.x + dx + ',' + (cell.y + dy))).length, 0);
    const walked = boardGeometry.outline(blob).reduce((total, loop) => total + loop.reduce((length, at, index) => length + Math.abs(loop[(index + 1) % loop.length].x - at.x) + Math.abs(loop[(index + 1) % loop.length].y - at.y), 0), 0);
    assert.strictEqual(walked, open, 'the loops are exactly as long as the edges between a cell of the set and a cell outside it');
  });
  test('region outline: a loop moved inwards stays inside its set, hole and all', () => {
    const [outer, hole] = boardGeometry.outline(cellsOf(['###', '#.#', '###']));
    same(written([boardGeometry.inset(outer, 0.25), boardGeometry.inset(hole, 0.25)]), ['0.25,0.25 2.75,0.25 2.75,2.75 0.25,2.75', '0.75,0.75 0.75,2.25 2.25,2.25 2.25,0.75'], 'the outside shrinks and the hole grows: both lines lie on cells of the set');
    same(written([boardGeometry.inset(boardGeometry.outline(cellsOf(['#.', '##']))[0], 0.5)]), ['0.5,0.5 0.5,0.5 0.5,1.5 1.5,1.5 1.5,1.5 0.5,1.5'], 'an inner corner moves into the set as an outer one does: half a cell in, an arm one cell wide closes to a line down its middle');
  });
  test('region labels: a chip takes the first place on its edge that covers no piece and no other chip, and stays in the opening', () => {
    const chip = (id, anchors) => ({ id, anchors, width: 40, height: 10 });
    same(boardGeometry.chipPlaces([chip('a', [{ x: 50, y: 20 }])]), [{ id: 'a', x: 30, y: 15, isClear: true }], 'centred on its first anchor when nothing is in the way');
    same(boardGeometry.chipPlaces([chip('a', [{ x: 50, y: 20 }, { x: 150, y: 20 }])], { blocked: [{ x0: 45, y0: 10, x1: 60, y1: 30 }] }), [{ id: 'a', x: 130, y: 15, isClear: true }], 'a piece on the first place sends it to the next');
    same(boardGeometry.chipPlaces([chip('a', [{ x: 50, y: 20 }]), chip('b', [{ x: 60, y: 22 }, { x: 60, y: 80 }])]), [{ id: 'a', x: 30, y: 15, isClear: true }, { id: 'b', x: 40, y: 75, isClear: true }], 'a later chip keeps clear of an earlier one');
    same(boardGeometry.chipPlaces([chip('a', [{ x: 50, y: 20 }]), chip('b', [{ x: 60, y: 22 }])]), [{ id: 'a', x: 30, y: 15, isClear: true }, { id: 'b', x: 40, y: 17, isClear: false }], 'with nowhere free the first place is taken all the same, and it says so');
    same(boardGeometry.chipPlaces([chip('a', [{ x: 50, y: 20 }]), chip('b', [{ x: 60, y: 22 }, { x: 150, y: 20 }])], { blocked: [{ x0: 145, y0: 10, x1: 160, y1: 30 }] }), [{ id: 'a', x: 30, y: 15, isClear: true }, { id: 'b', x: 130, y: 15, isClear: false }], 'with nowhere free a chip covers a piece rather than another chip');
    const opening = { x0: 0, y0: 0, x1: 100, y1: 60 };
    same(boardGeometry.chipPlaces([chip('a', [{ x: 2, y: 59 }])], { opening, margin: 4 }), [{ id: 'a', x: 4, y: 46, isClear: true }], 'a chip at the rim is pushed inside the opening, a margin from its edge');
    same(boardGeometry.chipPlaces([chip('a', [{ x: 300, y: 20 }]), chip('b', [{ x: 300, y: 20 }, { x: 50, y: 20 }])], { opening }), [{ id: 'b', x: 30, y: 15, isClear: true }], 'an edge out of view carries no chip; one partly in view uses the part that is');
  });
  test('region rows: where several regions lie on a cell each is drawn thinner, so three cover the ground as one does', () => {
    const looks = boardPicture.REGION_LOOKS;
    const row = (from, to) => Array.from({ length: to - from + 1 }, (_cell, index) => ({ x: from + index, y: 0 }));
    const parts = (list) => list.map((part) => part.shared + ': ' + written(part.loops).join(' | '));
    // Three hatched regions along one row of cells: a covers 0 to 5, b 2 to 7, c 4 to 9.
    const three = boardPicture.regionRows([{ id: 'a', cells: row(0, 5), look: 'first' }, { id: 'b', cells: row(2, 7), look: 'second' }, { id: 'c', cells: row(4, 9), look: 'third' }]);
    same(parts(three[0].hatchParts), ['1: 0,0 2,0 2,1 0,1', '2: 2,0 4,0 4,1 2,1', '3: 4,0 6,0 6,1 4,1'], 'the first region: alone on two cells, with one other on two, with two others on two');
    same(parts(three[1].hatchParts), ['2: 2,0 4,0 4,1 2,1 | 6,0 8,0 8,1 6,1', '3: 4,0 6,0 6,1 4,1'], 'the second is nowhere alone: its cells shared with one other are two islands');
    same(parts(three[2].tintParts), ['1: 8,0 10,0 10,1 8,1', '2: 6,0 8,0 8,1 6,1', '3: 4,0 6,0 6,1 4,1'], 'the tints are sorted the same way');
    same(written(three[0].loops), ['0,0 6,0 6,1 0,1'], 'the outline is still the whole region\'s');
    // A region with no hatching (one that holds the others) thins nobody's lines, but its tint is counted.
    const held = boardPicture.regionRows([{ id: 'all', cells: row(0, 9), look: 'fifth' }, { id: 'a', cells: row(0, 5), look: 'first' }]);
    same([held[0].hatchParts, parts(held[1].hatchParts)], [[], ['1: 0,0 6,0 6,1 0,1']], 'under a region with no hatching a hatched one keeps every line');
    same([parts(held[0].tintParts), parts(held[1].tintParts)], [['1: 6,0 10,0 10,1 6,1', '2: 0,0 6,0 6,1 0,1'], ['2: 0,0 6,0 6,1 0,1']], 'both are tinted, so each tint is halved where both lie');
    const untinted = boardPicture.regionRows([{ id: 'a', cells: row(0, 1), look: 'bare' }, { id: 'b', cells: row(0, 1), look: 'first' }], { looks: { bare: { ...looks.first, fillOpacity: 0, hatch: 'none' } } });
    same([untinted[0].tintParts, untinted[0].hatchParts, parts(untinted[1].tintParts)], [[], [], ['1: 0,0 2,0 2,1 0,1']], 'a look with no tint and no hatching has no parts and thins nothing');
    // A cell named twice by one region is one cell of it; six regions on a cell are drawn as thinly as four.
    const twice = boardPicture.regionRows([{ id: 'a', cells: [...row(0, 1), { x: 0, y: 0 }], look: 'first' }, { id: 'b', cells: row(1, 2), look: 'second' }]);
    same(parts(twice[0].hatchParts), ['1: 0,0 1,0 1,1 0,1', '2: 1,0 2,0 2,1 1,1'], 'a cell a region names twice is counted once');
    const six = boardPicture.regionRows(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, cells: row(0, 0), look: 'first' })));
    same(six.map((entry) => entry.hatchParts[0].shared), [4, 4, 4, 4, 4, 4], 'past four regions on a cell the lines grow no thinner');
    // A region nobody shares a cell with is one part, and its outline is not worked out twice.
    let asked = 0;
    const alone = boardPicture.regionRows([{ id: 'a', cells: row(0, 3), look: 'first' }], { outlineOf: (cells) => { asked += 1; return boardGeometry.outline(cells); } });
    same([parts(alone[0].hatchParts), parts(alone[0].tintParts), asked], [['1: 0,0 4,0 4,1 0,1'], ['1: 0,0 4,0 4,1 0,1'], 1], 'alone: one part, the region\'s own outline used again');
  });

  test('region rows: the look is the named row, a page\'s row laid over the kit\'s, or the kit\'s row for the region\'s place', () => {
    const cells = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
    const looks = boardPicture.REGION_LOOKS, names = Object.keys(looks);
    const rows = boardPicture.regionRows([{ id: 'a', cells }, { id: 'b', cells, look: 'fourth' }, { id: 'c', cells, look: 'nowhere' }, { id: 'd', cells, look: 'hazard', label: 'Fire' }, { id: 'e', cells: [] }, { id: 'f', cells, look: 'second', colour: 'tomato' }], { looks: { hazard: { ...looks.sixth, hatch: 'upright' } } });
    same(rows.map((row) => row.id), ['a', 'b', 'c', 'd', 'f'], 'a region with no cells has no row');
    same([rows[0].look, rows[1].look, rows[2].look], [looks.first, looks.fourth, looks.third], 'no look: the kit\'s row for its place in the list; a name with no row: the same');
    same([rows[3].look.hatch, rows[3].look.line, rows[3].label], ['upright', looks.sixth.line, 'Fire'], 'a page\'s row is found beside the kit\'s');
    same([rows[4].look.stroke, rows[4].look.fill, rows[4].look.line, rows[4].look.hatch, rows[4].order], ['tomato', 'tomato', looks.second.line, looks.second.hatch, 5], 'a colour of its own replaces the look\'s colours and keeps its pattern; the order is its place in the list handed in');
    same(boardPicture.regionRows([{ id: 'x', cells, look: 'first' }], { looks: { first: { ...looks.first, line: 'dotted' } } })[0].look.line, 'dotted', 'a page\'s row replaces the kit\'s of the same name');
    same(boardPicture.regionRows(names.concat('more').map((name) => ({ id: name, cells })))[6].look, looks.first, 'a seventh region starts the looks again');
    same(boardPicture.regionRows(null), [], 'no regions, no rows');
    same(written(rows[0].loops), ['0,0 2,0 2,1 0,1'], 'each row carries its outline');
    same(rows[0].anchors, [{ x: 1, y: 0 }, { x: 0, y: 0.5 }, { x: 2, y: 0.5 }, { x: 1, y: 1 }], 'and the middles of its edge\'s runs, topmost first: where its label may ride');
    const box = [[{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 0, y: 2 }]];
    same(boardPicture.edgePlaces(box, { x0: 3, y0: -1, x1: 9, y1: 9 }), [{ x: 3.5, y: 0 }, { x: 4, y: 1 }, { x: 3.5, y: 2 }], 'with a view, a run half out of it offers the middle of the part in view, and a run outside it nothing');
    same(boardPicture.edgePlaces(box, { x0: 5, y0: 0, x1: 9, y1: 9 }), [], 'an outline wholly out of view offers no place');
    const hall = [[{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }, { x: 0, y: 9 }]];
    same(boardPicture.labelPlaces(hall, { x0: 2, y0: 3, x1: 4, y1: 5 }), [{ x: 2, y: 4.5 }, { x: 4, y: 3 }, { x: 4, y: 5 }, { x: 4, y: 4.5 }], 'a region that holds the whole view offers the points of the view nearest its edge, nearest first');
    same(boardPicture.labelPlaces(box, { x0: 3, y0: -1, x1: 9, y1: 9 }), boardPicture.edgePlaces(box, { x0: 3, y0: -1, x1: 9, y1: 9 }), 'with some of its edge in view, the places on that part of the edge');
    same(boardPicture.labelPlaces(box, { x0: 5, y0: 0, x1: 9, y1: 9 }), [], 'a region wholly out of view offers none');
    const ring = boardGeometry.outline(cellsOf(['###', '#.#', '###']));
    same([boardPicture.isInside(ring, { x: 0.5, y: 0.5 }), boardPicture.isInside(ring, { x: 1.5, y: 1.5 }), boardPicture.isInside(ring, { x: 5, y: 1.5 })], [true, false, false], 'a point in a hole is outside, as is one beyond the outline');
    same(boardPicture.labelPlaces(ring, { x0: 1.2, y0: 1.2, x1: 1.8, y1: 1.8 }), [], 'a view inside a hole offers no place');
    let asked = 0;
    boardPicture.regionRows([{ id: 'a', cells }], { outlineOf: (given) => { asked += given === cells ? 1 : 0; return [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]]; } });
    assert.strictEqual(asked, 1, 'a caller that remembers outlines is asked with the very array it handed in');
    assert.ok(boardPicture.LAYERS.indexOf('regions') > boardPicture.LAYERS.indexOf('light') && boardPicture.LAYERS.indexOf('regions') < boardPicture.LAYERS.indexOf('pieces'), 'the regions layer lies over the light and the dark and under the pieces');
    assert.ok(boardPicture.LAYERS.indexOf('regionLabels') > boardPicture.LAYERS.indexOf('pieces') && boardPicture.LAYERS.indexOf('regionLabels') < boardPicture.LAYERS.indexOf('effects'), "the regions' label chips lie above the pieces, so no piece covers their words, and under the passing effects");
    assert.strictEqual(typeof Kit.boardDraw.PAINTERS.regionLabels, 'function', 'the chips have a painter of their own');
  });
  test('region words: a cell says which labelled regions hold it', () => {
    const regions = [{ id: 'a', label: 'Wren sees', cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }] }, { id: 'b', label: 'Players see', cells: [{ x: 2, y: 1 }] }, { id: 'c', cells: [{ x: 2, y: 1 }] }];
    same([boardPicture.regionWords(regions, { x: 2, y: 1 }), boardPicture.regionWords(regions, { x: 1, y: 1 }), boardPicture.regionWords(regions, { x: 0, y: 0 }), boardPicture.regionWords(undefined, { x: 0, y: 0 })], [' In: Wren sees, Players see.', ' In: Wren sees.', '', '']);
  });
  // Colours as seen with full protanopia, deuteranopia and tritanopia (Machado, Oliveira and Fernandes 2009,
  // severity 1, on linear RGB), compared in CIELAB by the plain distance (delta E 1976).
  const SEEN = {
    normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
    tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
  };
  const linear = (channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const channels = (colour) => [1, 3, 5].map((at) => linear(parseInt(colour.slice(at, at + 2), 16) / 255));
  const through = (matrix, [red, green, blue]) => matrix.map((row) => Kit.math.clamp(row[0] * red + row[1] * green + row[2] * blue, 0, 1));
  const lab = ([red, green, blue]) => {
    const x = (0.4124564 * red + 0.3575761 * green + 0.1804375 * blue) / 0.95047, y = 0.2126729 * red + 0.7151522 * green + 0.072175 * blue, z = (0.0193339 * red + 0.119192 * green + 0.9503041 * blue) / 1.08883;
    const curve = (value) => (value > 216 / 24389 ? Math.cbrt(value) : ((24389 / 27) * value + 16) / 116);
    return [116 * curve(y) - 16, 500 * (curve(x) - curve(y)), 200 * (curve(y) - curve(z))];
  };
  const apart = (first, second, kind) => { const a = lab(through(SEEN[kind], channels(first))), b = lab(through(SEEN[kind], channels(second))); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
  /** Any two default colours are at least this far apart for every kind of sight: about seven times a just noticeable difference. */
  const LEAST_APART = 15;
  /** Two looks whose colours come closer than this for some kind of sight must differ in line and in hatching both. */
  const NEEDS_PATTERN = 25;
  test('region looks: six that differ in colour and in pattern, and stay apart for the common kinds of colour blindness', () => {
    const looks = Object.values(boardPicture.REGION_LOOKS);
    same(new Set(looks.map((look) => look.line + ' ' + look.hatch)).size, 6, 'no two looks share a line and a hatching');
    same(new Set(looks.slice(0, 4).map((look) => look.line)).size + new Set(looks.slice(0, 4).map((look) => look.hatch)).size, 8, 'the first four differ from each other in line and in hatching both');
    assert.ok(looks.every((look) => look.stroke === look.fill && /^--board-region-[1-6]$/.test(look.stroke) && typeof boardDraw.BOARD_TOKEN_DEFAULTS[look.stroke] === 'string'), 'each is coloured by a token of its own that has a default');
    assert.ok(looks.every((look) => Object.keys(boardDraw.REGION.dashes).includes(look.line) && (look.hatch === 'none' || Object.keys(boardDraw.HATCHES).includes(look.hatch))), 'every line and hatching named is one the painter draws');
    assert.ok(Math.abs(apart('#ffffff', '#000000', 'normal') - 100) < 0.01 && apart('#ff0000', '#00ff00', 'normal') > 80 && apart('#ff0000', '#00a000', 'deutan') < 0.4 * apart('#ff0000', '#00a000', 'normal'), 'control: the measure reads white from black as 100, and red from green as far closer for a deuteranope');
    const colours = looks.map((look) => boardDraw.BOARD_TOKEN_DEFAULTS[look.stroke]);
    const pairs = looks.flatMap((look, index) => looks.slice(index + 1).map((other, offset) => ({ look, other, worst: Math.min(...Object.keys(SEEN).map((kind) => apart(colours[index], colours[index + 1 + offset], kind))) })));
    same(pairs.filter((pair) => pair.worst < LEAST_APART).map((pair) => [pair.look.stroke, pair.other.stroke, Math.round(pair.worst)]), [], 'no two default colours come close for any kind of sight');
    same(pairs.filter((pair) => pair.worst < NEEDS_PATTERN && (pair.look.line === pair.other.line || pair.look.hatch === pair.other.hatch)).map((pair) => [pair.look.stroke, pair.other.stroke]), [], 'where two colours come nearer, line and hatching both tell the looks apart');
    assert.ok(pairs.some((pair) => pair.worst < NEEDS_PATTERN), 'control: some pairs do come that near, so the rule above is held by something');
  });
  test('board turn marker: its colour stays apart from torchlight and from the chosen ring for every kind of sight', () => {
    /** The least distance (delta E 1976) between the turn marker's default colour and torchlight's, or the chosen ring's, for any kind of sight: about three times a just noticeable difference, so the marker is not taken for a lamp's pool or for the ring of the chosen. */
    const LEAST_TURN_APART = 30;
    const turn = boardDraw.BOARD_TOKEN_DEFAULTS['--board-turn'];
    const hexOf = (token) => boardDraw.BOARD_TOKEN_DEFAULTS[token].match(/#[0-9a-f]{6}/i)[0];
    const worst = (other) => Math.min(...Object.keys(SEEN).map((kind) => apart(turn, other, kind)));
    const glow = worst(hexOf('--board-glow'));
    const accent = worst(hexOf('--board-accent'));
    assert.ok(glow >= LEAST_TURN_APART, 'the turn marker and torchlight are ' + glow.toFixed(1) + ' apart at the nearest sight; at least ' + LEAST_TURN_APART);
    assert.ok(accent >= LEAST_TURN_APART, 'the turn marker and the chosen ring are ' + accent.toFixed(1) + ' apart at the nearest sight; at least ' + LEAST_TURN_APART);
    const normalGlow = apart(turn, hexOf('--board-glow'), 'normal');
    assert.ok(normalGlow >= LEAST_TURN_APART, 'with normal sight too: ' + normalGlow.toFixed(1));
    assert.ok(apart('#ffd596', hexOf('--board-glow'), 'protan') < LEAST_TURN_APART, 'control: the old gold of the turn halo was too near torchlight for a protanope, so this check can fail');
  });
  test('board foe ring: a foe is told from every friend of the sample by shape wherever colour comes near for some kind of sight', () => {
    const scene = boardSample.scene();
    const foeColour = scene.pieces.find((piece) => piece.side === 'foe').colour;
    const heroColours = [...new Set(scene.pieces.filter((piece) => piece.side === 'hero').map((piece) => piece.colour))];
    const nearest = heroColours.map((colour) => ({ colour, worst: Math.min(...Object.keys(SEEN).map((kind) => apart(colour, foeColour, kind))) }));
    assert.ok(nearest.some((entry) => entry.worst < NEEDS_PATTERN), 'control: some hero colour comes near the foe colour for some kind of sight, so colour alone does not tell them apart: ' + JSON.stringify(nearest));
    const states = boardPicture.PIECE_STATES;
    assert.strictEqual(states.foe.vars['--piece-teeth'], 'block', 'the foe state turns on the notched ring');
    assert.deepStrictEqual(Object.keys(states).filter((id) => states[id].vars && states[id].vars['--piece-teeth'] !== undefined), ['foe'], 'no other state carries the notched ring');
    assert.strictEqual(states.foe.vars['--piece-barbs'], undefined, 'the barbs are gone');
    const rows = boardPicture.pieceRows(scene.pieces.filter((piece) => piece.side === 'hero' || piece.side === 'foe'), { states });
    assert.ok(rows.filter((row) => row.piece.side === 'foe' && (row.piece.states || []).includes('foe')).every((row) => row.vars['--piece-teeth'] === 'block'), 'every foe of the sample wears it');
    assert.ok(rows.filter((row) => row.piece.side === 'hero').every((row) => row.vars['--piece-teeth'] === undefined), 'no hero does');
  });
  test('board piece states: no state draws a dashed rim, and a faded one says why in words', () => {
    const states = boardPicture.PIECE_STATES;
    assert.deepStrictEqual(Object.entries(states).filter(([, state]) => Object.keys(state.vars || {}).includes('--piece-ring-style')).map(([id]) => id), [], 'no state sets the ring style');
    assert.strictEqual(states.hidden.words, 'hidden', 'a hidden creature says so in words, as a remembered one says "last seen"');
    assert.ok(Object.values(states).every((state) => !('--piece-halo' in (state.vars || {})) && !('--piece-halo-beat' in (state.vars || {}))), 'nothing beats: no state hands the board a halo');
    assert.strictEqual(states.turn.vars['--piece-turn'], 'block', 'the turn state shows the turn marker');
  });
  test('board tables: a product\'s rows are laid over the kit\'s, table by table, so handing a few loses none', () => {
    const own = { pieceStates: { blessed: { label: 'blessed' } }, terrainLooks: { mud: { fill: '--board-rough' } }, figures: { owl: 'M0 0' }, effectLooks: { burn: { colour: 'orange' } }, regionLooks: { hazard: { ...boardPicture.REGION_LOOKS.sixth } }, areaLooks: { calm: { colour: '--board-good' } } };
    const merged = boardPicture.tablesFor(own);
    same(Object.keys(merged), ['pieceStates', 'terrainLooks', 'figures', 'effectLooks', 'regionLooks', 'areaLooks'], 'one table for each prop that carries rows');
    Object.keys(boardPicture.TABLES).forEach((name) => {
      const added = Object.keys(own[name])[0];
      assert.deepStrictEqual(Object.keys(merged[name]), [...Object.keys(boardPicture.TABLES[name]), added], name + ': every row of the kit\'s, then the product\'s');
      assert.strictEqual(merged[name][added], own[name][added], name + ': the product\'s row is the one handed in');
    });
    same([merged.pieceStates.turn.label, merged.pieceStates.hidden.label, merged.terrainLooks.crate.prop, typeof merged.figures.skull, merged.effectLooks.hit.ring], ['their turn', 'hidden from players', 'crate', typeof boardPicture.FIGURES.skull, true], 'the rows the page team lost are there: a turn, a hidden creature');
    same(boardPicture.tablesFor({ pieceStates: { turn: { label: 'acting' } } }).pieceStates.turn, { label: 'acting' }, 'a row of the same name replaces the kit\'s whole');
    same([boardPicture.tablesFor().pieceStates, boardPicture.tablesFor({ pieceStates: null }).figures], [boardPicture.PIECE_STATES, boardPicture.FIGURES], 'nothing handed: the kit\'s tables');
    assert.ok(boardPicture.tablesFor().pieceStates !== boardPicture.PIECE_STATES, 'a merged table is a new one: the kit\'s is never written to');
    const painter = () => {};
    same(Object.keys(boardPicture.tablesFor({ objectPainters: { anvil: painter } }, { objectPainters: boardDraw.PROPS }).objectPainters), [...Object.keys(boardDraw.PROPS), 'anvil'], 'a caller adds a table of its own layer: the painter\'s objects');
    const rows = boardPicture.pieceRows([{ id: 'a', x: 1, y: 1, name: 'Wren', states: ['turn', 'blessed'] }], { states: merged.pieceStates });
    same([rows[0].label, rows[0].vars['--piece-turn']], ['Wren, their turn, blessed', 'block'], 'a piece in a kit state and a product state is drawn and spoken in both');
  });
  test('board pieces: a foe is told by shape, hit points are spoken, and the objects include hay and a trough', () => {
    const rows = boardPicture.pieceRows([{ id: 'f', x: 1, y: 1, name: 'Gnawer', states: ['foe'], barLabel: '4/9' }, { id: 'h', x: 3, y: 1, name: 'Wren', barLabel: '27/30', states: ['turn'], elevation: '+10' }, { id: 'n', x: 5, y: 1, name: 'Bram' }]);
    same(rows.map((row) => row.label), ['Gnawer, 4/9, foe', 'Wren, 27/30, their turn, height +10', 'Bram'], 'the bar\'s figures follow the name when the piece carries them, and nothing is said of a bar it does not');
    same([rows[0].vars['--piece-teeth'], rows[1].vars['--piece-teeth']], ['block', undefined], 'the foe state turns on the notched ring round a disc; no other state does');
    ['hay', 'trough'].forEach((id) => assert.ok(boardPicture.TERRAIN_LOOKS[id].prop === id && typeof boardDraw.PROPS[id] === 'function', id + ' has a look and a painter'));
    assert.ok(Object.values(boardPicture.TERRAIN_LOOKS).every((look) => !look.prop || typeof boardDraw.PROPS[look.prop] === 'function'), 'every object a kit look names is one the painter draws');
  });
  test('board objects: nothing that stands on the ground is painted lighter than the lit top of a wall, so no object glows in the dark; fire and brass aside', () => {
    // Each painter is run on a context that only notes the colours it is given, with a palette that answers a
    // token with the token's own name: what is noted is every token the painter's objects are painted in.
    const used = new Set();
    const noting = new Proxy(function context() {}, {
      get: () => noting,
      apply: () => noting,
      set: (_target, name, value) => {
        if (/Style$/.test(String(name)) && String(value).startsWith('--board-')) used.add(value);
        return true;
      },
    });
    // A door's leaf asks which way the way through it runs: a board of one row, seen, answers.
    const ground = Kit.grid(3, 1, { fill: () => ({ id: 'floor', blocksMove: false }) });
    const frame = { palette: new Proxy({}, { get: (_target, token) => token }), board: ground, light: [1, 1, 1] };
    Object.values(boardDraw.PROPS).forEach((painter) => painter(noting, frame, 1, 0));
    // What gives light or catches it is meant to stand out of the dark: a flame, and the brass of a chest's clasp.
    const LIGHTS = ['--board-glow', '--board-accent'];
    const linear = (channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    // Relative luminance (WCAG) of a colour written as six hex digits, alone or as the fallback of a var().
    const brightness = (colour) => {
      const hex = /#([0-9a-f]{6})/i.exec(colour)[1];
      const [red, green, blue] = [0, 2, 4].map((at) => linear(parseInt(hex.slice(at, at + 2), 16) / 255));
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const most = brightness(boardDraw.BOARD_TOKEN_DEFAULTS['--board-edge']);
    const bodies = [...used].filter((token) => !LIGHTS.includes(token));
    ['--board-straw', '--board-wood', '--board-wall', '--board-water', '--board-door-leaf'].forEach((token) => assert.ok(bodies.includes(token), 'the painters were seen to take ' + token));
    assert.ok(LIGHTS.every((token) => used.has(token)), 'and the fire and the brass, which are left out of the rule');
    bodies.forEach((token) => assert.ok(brightness(boardDraw.BOARD_TOKEN_DEFAULTS[token]) <= most, token + ' (' + boardDraw.BOARD_TOKEN_DEFAULTS[token] + ') is no lighter than --board-edge'));
    assert.ok(brightness('#b3943f') > most, 'control: the straw a bale had before, which stood out at night, is lighter than that');
  });
  test('board reach: a page may say how strongly its reach is drawn', () => {
    const cells = [{ x: 1, y: 1, cost: 5 }];
    same([boardPicture.overlayShapes({ reach: { cells } }).reach.strength, boardPicture.overlayShapes({ reach: { cells, strength: 0.5 } }).reach.strength], [1, 0.5]);
    const board = { w: 3, h: 3, get: () => ({ id: 'floor' }) };
    same(boardPicture.overlayShapes({ reach: { cells, strength: 2 } }, undefined, { board, light: null }).reach.strength, 2, 'and it is kept when the overlays are cut to what is seen');
  });
  test('board sample regions: only a game master is handed any, a hero\'s is what it sees now and the players\' is what they are shown', () => {
    const scene = boardSample.scene(), every = boardSample.sightSwitches(scene).map((row) => row.id);
    same(every, ['wren', 'bram', 'isolde', 'tamsin', 'players'], 'a switch a hero, then the players');
    same([boardSample.regionsFor(scene, 'ann', every), boardSample.regionsFor(scene, 'watcher', every), boardSample.regionsFor(scene, 'gm'), boardSample.regionsFor(scene, 'gm', [])], [[], [], [], []], 'a player and a spectator are handed none whatever is switched on; a game master none until she switches one on');
    const handed = boardSample.regionsFor(scene, 'gm', every);
    same(handed.map((region) => [region.id, region.look, region.label]), [['sees-players', 'fifth', 'Players see'], ['sees-wren', 'first', 'Wren sees'], ['sees-bram', 'second', 'Bram sees'], ['sees-isolde', 'third', 'Isolde sees'], ['sees-tamsin', 'fourth', 'Tamsin sees']], 'the players\' first, so each hero\'s is drawn over it');
    const keys = (region) => new Set(region.cells.map((cell) => cell.x + ',' + cell.y));
    const at = (id) => { const piece = scene.pieces.find((candidate) => candidate.id === id); return piece.x + ',' + piece.y; };
    const [players, wren] = handed.map(keys);
    assert.ok(wren.has(at('wren')) && !wren.has(at('lurker')) && wren.size > 20 && wren.size < 15 * 15, 'Wren sees her own cell and not the Lurker behind its wall');
    const light = boardSample.lightFor(scene, 'ann'), width = scene.rows[0].length;
    same([...players].sort(), light.map((value, index) => (Math.fround(value) >= Math.fround(boardPicture.LIGHT.lit) ? (index % width) + ',' + Math.floor(index / width) : null)).filter(Boolean).sort(), 'the players\' region is every cell lit on a player\'s board now');
    assert.ok([...players].every((key) => handed.slice(1).some((region) => keys(region).has(key))), 'every cell the players are shown is seen by some hero');
    const [x, y] = at('wren').split(',').map(Number);
    const kept = boardSample.regionsFor(boardSample.veiled(scene, [{ x, y }], false), 'gm', ['wren', 'players']).map(keys);
    same([kept[0].has(at('wren')), kept[1].has(at('wren'))], [false, true], 'a cell she keeps from the players leaves their region and stays in the region of the hero who sees it');
    same(boardSample.regionsFor(scene, 'gm', ['bram']).map((region) => region.id), ['sees-bram'], 'one switch, one region');
  });
  test('board sample regions: the largest board carries three overlapping regions of thousands of cells, and their outlines cost a few milliseconds', () => {
    const { regions } = boardSample.large(128);
    assert.ok(regions.length === 3 && regions.every((region) => region.cells.length > 3000 && region.cells.length < 6500), 'three regions of thousands of cells: ' + regions.map((region) => region.cells.length));
    const shared = (first, second) => { const held = new Set(first.cells.map((cell) => cell.x + ',' + cell.y)); return second.cells.filter((cell) => held.has(cell.x + ',' + cell.y)).length; };
    assert.ok(shared(regions[0], regions[1]) > 500 && shared(regions[1], regions[2]) > 500 && shared(regions[0], regions[2]) > 100, 'each lies over the others');
    const started = performance.now();
    const loops = regions.map((region) => boardGeometry.outline(region.cells));
    const spent = performance.now() - started;
    assert.ok(loops.every((found) => found.length === 1 && found[0].length > 100), 'a disc is one loop of many steps');
    assert.ok(spent < 250, 'about 13,500 cells outlined in ' + spent.toFixed(1) + ' ms: far inside a frame budget of work done once per change (measured in DECISIONS.md)');
  });
}

// ---- lanes + scrub (kit/lanes.js, kit/scrub.js) ----
for (const f of ['lanes', 'scrub']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', f + '.js'), 'utf8'), sandbox, { filename: f + '.js' });
atest('lanes: open lists unblocked lanes; reachable needs one continuous route, not just compatible neighbours', async () => {
  const same = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);
  same(Kit.lanes.open(['block', null, 'barrier'], (cell) => cell === 'block'), [1, 2], 'only blocks close a lane');
  same(Kit.lanes.open(['a', 'b', 'c'], (cell, lane) => lane !== 1), [1], 'the predicate also receives the lane index');
  same(Kit.lanes.reachable([[1], [0, 1, 2], [0, 2]]), [0, 2], 'one lane per row reaches both sides');
  same(Kit.lanes.reachable([[0], [2]]), [], 'two lanes away is out of reach by default');
  // Every neighbouring pair shares a compatible lane (0 then 0, 2 then 2) but no single route exists: 0 -> 0 -> 2 is a two-lane jump.
  assert.strictEqual(Kit.lanes.isPassable([[0], [0, 2], [2]]), false, 'pairwise-compatible rows without a route are blocked');
  assert.strictEqual(Kit.lanes.isPassable([[0], [0, 2], [2]], { reach: 2 }), true, 'a longer reach opens the same rows');
  assert.strictEqual(Kit.lanes.isPassable([[0, 1], [], [0, 1, 2]]), false, 'a full wall blocks');
  assert.strictEqual(Kit.lanes.isPassable([]), true, 'no rows is trivially passable');
  same(Kit.lanes.reachable([]), [], 'no rows and no start reaches nothing');
  assert.throws(() => Kit.lanes.isPassable([{ lanes: [0] }]), /row 0 must be an array/, 'raw rows are refused with the fix named');
  assert.strictEqual(Kit.lanes.isPassable([[2]], { from: [0] }), false, 'a starting lane constrains the first row');
  assert.strictEqual(Kit.lanes.isPassable([[1]], { from: [0] }), true, 'the first row is within reach of the start');
  // reach as a function of the row being entered: only the hop into row 2 is allowed to be wide.
  const wideIntoRow = (wideRow) => ({ reach: (rowIndex) => (rowIndex === wideRow ? 2 : 1) });
  assert.strictEqual(Kit.lanes.isPassable([[0], [0], [2]], wideIntoRow(2)), true, 'wide hop where it is needed');
  assert.strictEqual(Kit.lanes.isPassable([[0], [0], [2]], wideIntoRow(1)), false, 'wide hop in the wrong place does not help');
});
atest('scrub: a CSS animation follows the game clock, holds while it is not advanced and resolves at the end', async () => {
  const clock = Kit.clock(), element = { style: {} };
  let finished = false;
  Kit.scrub(clock.tween, element, 2).then(() => (finished = true));
  assert.strictEqual(element.style.animationPlayState, 'paused'); assert.strictEqual(element.style.animationDuration, '2s');
  near(parseFloat(element.style.animationDelay), 0, 'starts at the first frame');
  clock.update(0.5); near(parseFloat(element.style.animationDelay), -0.5, 'playhead after half a game second');
  // A paused game simply stops calling update: the playhead must stay where it is however much real time passes.
  await new Promise((resolve) => setTimeout(resolve, 20));
  near(parseFloat(element.style.animationDelay), -0.5, 'holds while the clock is not advanced');
  clock.update(0.25); near(parseFloat(element.style.animationDelay), -0.75, 'slow motion is just smaller steps');
  await Promise.resolve(); assert.strictEqual(finished, false, 'not finished early');
  clock.update(5); await Promise.resolve();
  near(parseFloat(element.style.animationDelay), -2, 'clamped to the last frame'); assert.strictEqual(finished, true, 'resolves once the end is reached');
  assert.throws(() => Kit.scrub(clock.tween, element, 0), /positive number of game seconds/); assert.throws(() => Kit.scrub(null, element, 1), /game-time tween/);
});
// ---- routes, followers, timers (kit/route.js, kit/timer.js) and the Ferry Lines simulation (games/ferry-sim.js) ----
{
  const load = (relativePath) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8'), sandbox, { filename: path.basename(relativePath) });
  ['kit/route.js', 'kit/timer.js', 'kit/meta.js', 'games/ferry-sim.js'].forEach(load);
  const { route, follow, timer, line } = Kit;
  // Values built inside the vm sandbox have another realm's prototypes, so compare them by their JSON.
  const same = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);
  const anchors = [{ id: 'west', x: 0, y: 0 }, { id: 'mid', x: 5, y: 0.3 }, { id: 'east', x: 10, y: 0 }];

  test('route.snap picks the nearest anchor within reach only', () => {
    assert.strictEqual(route.snap({ x: 4.2, y: 0 }, anchors, 1).id, 'mid');
    assert.strictEqual(route.snap({ x: 2.5, y: 0 }, anchors, 1), null, 'out of reach');
    assert.strictEqual(route.snap({ x: 2.4, y: 0 }, anchors, 9).id, 'west', 'nearest wins when several are in reach');
  });
  test('route.smooth keeps the ends and rounds the corner', () => {
    const corner = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }];
    const rounded = route.smooth(corner, 2);
    near(rounded[0].x, 0, 'start x'); near(rounded[rounded.length - 1].y, 4, 'end y');
    assert.ok(rounded.every((point) => line.dist(point, corner[1]) > 0.2), 'no point left on the sharp corner');
    assert.ok(line.length(rounded) < line.length(corner), 'cutting a corner shortens the line');
    assert.strictEqual(route.smooth(corner, 0).length, 3, 'zero passes is a copy');
  });
  test('route.capture snaps both ends, cleans the middle and lists stops in order', () => {
    const shaky = Array.from({ length: 41 }, (_, index) => ({ x: 0.3 + index * 0.235, y: 0.4 + Math.sin(index * 1.7) * 0.08 }));
    const captured = route.capture(shaky, { anchors, snapRadius: 1, stopRadius: 0.6, minLength: 1, tolerance: 0.25, step: 0.5 });
    assert.strictEqual(captured.ok, true); assert.strictEqual(captured.isLoop, false);
    near(captured.points[0].x, 0, 'starts on the west anchor'); near(captured.points[captured.points.length - 1].x, 10, 'ends on the east anchor');
    same(captured.stops.map((stop) => stop.id), ['west', 'mid', 'east'], 'passes the middle dock');
    near(captured.stops[0].along, 0, 'first stop at the start'); assert.ok(Math.abs(captured.stops[2].along - captured.length) < 1e-6, 'last stop at the end');
    assert.ok(captured.length < 10.5, 'jitter removed: ' + captured.length);
  });
  test('route.capture refuses with the reason', () => {
    const straight = [{ x: 0, y: 0 }, { x: 5, y: 2 }, { x: 10, y: 0 }];
    const options = { anchors, snapRadius: 1, minLength: 1 };
    assert.strictEqual(route.capture([{ x: 3, y: 3 }, { x: 10, y: 0 }], options).reason, 'no-start');
    assert.strictEqual(route.capture([{ x: 0, y: 0 }, { x: 7, y: 4 }], options).reason, 'no-end');
    assert.strictEqual(route.capture([{ x: 0, y: 0 }], options).reason, 'too-short');
    assert.strictEqual(route.capture([{ x: 0.2, y: 0 }, { x: 0.3, y: 0.1 }, { x: 0, y: 0.2 }], { ...options, minLoopLength: 4 }).reason, 'too-short', 'a wiggle on one dock is not a circuit');
    assert.strictEqual(route.capture(straight, { ...options, isBlocked: (point) => line.dist(point, { x: 5, y: 2 }) < 1 }).reason, 'blocked');
    assert.strictEqual(route.capture(straight, { ...options, isBlocked: (point) => line.dist(point, { x: 5, y: 6 }) < 1 }).ok, true, 'an obstacle off the route does not block');
  });
  test('route.capture keeps a closed stroke as a loop', () => {
    const circuit = Array.from({ length: 33 }, (_, index) => ({ x: 3 - 3 * Math.cos((index / 32) * Math.PI * 2), y: 3 * Math.sin((index / 32) * Math.PI * 2) }));
    const captured = route.capture(circuit, { anchors, snapRadius: 1, stopRadius: 0.5, minLoopLength: 4, tolerance: 0.1 });
    assert.strictEqual(captured.ok, true); assert.strictEqual(captured.isLoop, true);
    assert.ok(captured.length > 15 && captured.length < 19.5, 'the loop survives simplification: ' + captured.length);
    assert.strictEqual(captured.stops[0].id, 'west'); near(captured.stops[0].along, 0, 'home stop is at the start');
  });
  test('route.capture pins the route to a dock drawn through, even on a sharp corner that smoothing would round off', () => {
    const corner = [{ x: 0, y: 0 }, { x: 0.2, y: 3 }, { x: 0.1, y: 6 }, { x: 3, y: 6.2 }, { x: 6, y: 6 }];
    const docks = [{ id: 'start', x: 0, y: 0 }, { id: 'corner', x: 0, y: 6 }, { id: 'end', x: 6, y: 6 }];
    const captured = route.capture(corner, { anchors: docks, snapRadius: 1, stopRadius: 0.6, step: 0.5 });
    same(captured.stops.map((stop) => stop.id), ['start', 'corner', 'end']);
    const atCorner = line.at(captured.points, captured.stops[1].along);
    near(atCorner.x, 0, 'the route passes exactly through the corner dock (x)'); near(atCorner.y, 6, 'and (y)');
    near(captured.stops[2].along, captured.length, 'the last stop is the end of the route');
    assert.ok(line.nearest(route.clean(corner, { step: 0.5 }), docks[1]).d > 0.3, 'control: cleaning the whole stroke at once does drift off the dock');
  });
  test('route.ribbon offsets both edges half the width', () => {
    const edges = route.ribbon([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }], 1);
    assert.strictEqual(edges.length, 3);
    edges.forEach(({ left, right }) => { near(line.dist(left, right), 1, 'width'); near(left.x, right.x, 'edges are square to the line'); });
    assert.ok(edges[1].left.y > 0 && edges[1].right.y < 0, 'left and right are on opposite sides');
  });
  test('follow.advance: pingpong turns round, stops on marks and never re-hits the mark it rests on', () => {
    const track = { length: 10, mode: 'pingpong', marks: [0, 6, 10] };
    const leaving = follow.advance(follow.start(), 4, track);
    near(leaving.along, 4, 'moves'); assert.strictEqual(leaving.hit, -1, 'the mark under it at the start is not hit');
    const arriving = follow.advance(leaving, 5, track);
    near(arriving.along, 6, 'stops on the mark'); assert.strictEqual(arriving.hit, 1); near(arriving.left, 3, 'unused distance reported');
    const atEnd = follow.advance(arriving, 99, track);
    near(atEnd.along, 10, 'end mark'); assert.strictEqual(atEnd.hit, 2); assert.strictEqual(atEnd.direction, 1);
    const back = follow.advance(atEnd, 3, track);
    near(back.along, 7, 'turned round'); assert.strictEqual(back.direction, -1); assert.strictEqual(back.hit, -1);
    const bounced = follow.advance({ along: 8, direction: 1 }, 5, { length: 10 });
    near(bounced.along, 7, 'reflects off the end'); assert.strictEqual(bounced.direction, -1);
    const laps = follow.advance({ along: 2, direction: 1 }, 20 * 1000 + 3, { length: 10 });
    near(laps.along, 5, 'whole laps cancel'); assert.strictEqual(laps.direction, 1);
    assert.strictEqual(follow.advance(follow.start(), 5, { length: 0 }).along, 0, 'a zero-length track goes nowhere');
  });
  test('follow.advance: loop wraps and meets its home mark once per lap', () => {
    const track = { length: 10, mode: 'loop', marks: [0, 4] };
    const first = follow.advance(follow.start(), 6, track);
    near(first.along, 4, 'first mark'); assert.strictEqual(first.hit, 1);
    const home = follow.advance(first, 7, track);
    assert.strictEqual(home.hit, 0, 'wraps to the home mark'); near(home.left, 1, 'left over');
    const again = follow.advance(home, 3, track);
    near(again.along, 3, 'keeps going the same way'); assert.strictEqual(again.direction, 1);
    near(follow.advance({ along: 9, direction: 1 }, 2.5, { length: 10, mode: 'loop' }).along, 1.5, 'plain wrap');
  });
  test('follow.pose reverses the heading on the way back', () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
    near(follow.pose(points, { along: 3, direction: 1 }).tx, 1, 'out'); near(follow.pose(points, { along: 3, direction: -1 }).tx, -1, 'back');
    near(follow.pose(points, { along: 3, direction: -1 }).x, 3, 'same place either way');
  });
  test('timer: tick, fraction, expiry and tickAll', () => {
    const fresh = timer.start(10);
    near(timer.fraction(fresh), 1, 'fresh'); near(timer.fraction(timer.tick(fresh, 4)), 0.6, 'ticked'); near(fresh.left, 10, 'input untouched');
    assert.strictEqual(timer.isExpired(timer.tick(fresh, 10)), true, 'exactly zero is expired'); near(timer.tick(fresh, 99).left, 0, 'never negative');
    near(timer.fraction(timer.start(0)), 0, 'zero duration');
    const { running, expired } = timer.tickAll([{ id: 'a', timer: timer.start(1) }, { id: 'b', timer: timer.start(5) }], 2);
    same(expired.map((item) => item.id), ['a']); same(running.map((item) => item.id), ['b']); near(running[0].timer.left, 3, 'ticked copy');
  });
  test('timer.cycle fires once per period and carries the remainder', () => {
    const half = timer.cycle(timer.start(2), 1.5);
    assert.strictEqual(half.fired, 0); near(half.timer.left, 0.5, 'counting down');
    const once = timer.cycle(half.timer, 1);
    assert.strictEqual(once.fired, 1); near(once.timer.left, 1.5, 'overshoot carried');
    const many = timer.cycle(timer.start(2), 7);
    assert.strictEqual(many.fired, 3, '2, 4 and 6 seconds'); near(many.timer.left, 1, 'next at 8');
    assert.strictEqual(timer.cycle(timer.start(2), 2).fired, 1, 'exactly on the period');
    assert.strictEqual(timer.cycle(timer.start(0), 5).fired, 0, 'a zero period never fires');
  });

  const sim = sandbox.FERRY_SIM;
  const context = (dt, overrides = {}) => ({ dt, speed: 2, holdBonus: 0, dwellScale: 1, random: () => 0, pickKind: () => sim.ORDER_KINDS.byId('single'), ...overrides });
  const straightRoute = (world, islandIds, classId) => {
    const chart = sim.chartOf(world), points = islandIds.map((islandId) => ({ x: chart.docks.byId(islandId).x, y: chart.docks.byId(islandId).y }));
    const alongs = points.map((_, index) => line.length(points.slice(0, index + 1)));
    return sim.addRoute(world, { points, length: line.length(points), isLoop: false, stops: islandIds.map((id, index) => ({ id, along: alongs[index] })) }, context(0), classId);
  };
  const run = (world, seconds, overrides) => {
    const events = [];
    for (let elapsed = 0; elapsed < seconds; elapsed += 0.05) { const stepped = sim.step(world, context(0.05, overrides)); world = stepped.world; events.push(...stepped.events); }
    return { world, events };
  };
  const order = (id, islandId, goods, left = 20, kindId = 'single') => ({ id, islandId, kindId, goods, needs: goods, timer: { duration: 40, left } });
  const island = (chartId, islandId) => sim.CHARTS.byId(chartId).islands.byId(islandId);

  test('ferry: the first order is placed at once and the opening islands are out of the fog', () => {
    const { world, events } = run(sim.createWorld(), 1);
    assert.strictEqual(world.docks.pinewick.isRevealed, true); assert.strictEqual(world.docks.saffron.isRevealed, false);
    assert.strictEqual(world.orders.length, 1); same(world.orders[0].goods, ['timber'], 'only timber is being made');
    assert.strictEqual(world.orders[0].islandId, 'harrow'); assert.ok(events.some((event) => event.type === 'ordered'));
  });
  test('ferry: a new boat loads at its first stop, sails, delivers and is paid with a speed bonus', () => {
    const launched = straightRoute(run(sim.createWorld(), 1).world, ['pinewick', 'harrow']);
    same(launched.world.boats[0].cargo, ['timber', 'timber'], 'a Packet loads two crates on launch');
    assert.strictEqual(launched.world.docks.pinewick.stock, 0); assert.ok(launched.events.some((event) => event.type === 'loaded'));
    const { world, events } = run(launched.world, 3);
    const delivered = events.find((event) => event.type === 'delivered');
    assert.ok(delivered, 'the order is filled'); assert.ok(delivered.coins > sim.GOODS.byId('timber').price, 'speed bonus on top of the price: ' + delivered.coins);
    assert.ok(events.some((event) => event.type === 'sold' && event.coins === sim.RULES.marketPrice), 'the spare crate goes to market');
    assert.strictEqual(world.orders.filter((open) => open.id === delivered.order.id).length, 0); assert.strictEqual(world.hearts, 3);
  });
  test('ferry: unloadCargo fills orders oldest first, sells accepted spares and keeps the rest aboard', () => {
    const orders = [order(1, 'harrow', ['timber'], 10), order(2, 'harrow', ['timber'], 30), order(3, 'gullrock', ['timber'])];
    const result = sim.unloadCargo(['timber', 'citrus'], orders, island('sound', 'harrow'));
    same(result.delivered.map((entry) => entry.order.id), [1], 'the older order wins the only timber');
    assert.strictEqual(result.sold, 1, 'citrus nobody ordered is sold'); same(result.cargo, []);
    same(result.orders.map((open) => open.id), [2, 3], 'other orders untouched');
    same(sim.unloadCargo(['timber'], orders, island('sound', 'pinewick')).cargo, ['timber'], 'a producer buys nothing');
  });
  test('ferry: festival orders fill crate by crate and pay their multiplier; a lapsed rush costs no lifebuoy', () => {
    const half = sim.unloadCargo(['timber'], [order(7, 'harrow', ['timber', 'citrus'], 0, 'festival')], island('sound', 'harrow'));
    assert.strictEqual(half.delivered.length, 0); same(half.orders[0].needs, ['citrus'], 'half filled and still open');
    const full = sim.unloadCargo(['citrus'], half.orders, island('sound', 'harrow'));
    assert.strictEqual(full.delivered[0].coins, (6 + 8) * 3, 'no patience left: triple the summed prices, no bonus');
    assert.strictEqual(sim.orderReward(order(8, 'harrow', ['timber'], 40)), 9, 'full patience: price x 1.5');
    const lapsed = run({ ...sim.createWorld(), orders: [order(1, 'harrow', ['timber'], 0.2, 'rush'), order(2, 'harrow', ['timber'], 0.2)] }, 0.5);
    assert.strictEqual(lapsed.events.filter((event) => event.type === 'expired').length, 2, 'both lapse');
    assert.strictEqual(lapsed.world.hearts, 2, 'only the ordinary order costs a lifebuoy');
  });
  test('ferry: loadCargo respects capacity, stock and what the route can sell or supply', () => {
    const sound = sim.CHARTS.byId('sound'), narrows = sim.CHARTS.byId('narrows');
    const toTown = { stops: [{ id: 'pinewick' }, { id: 'harrow' }] }, toProducer = { stops: [{ id: 'pinewick' }, { id: 'saffron' }] };
    same(sim.loadCargo(sound, ['citrus'], 4, island('sound', 'pinewick'), toTown, 3), { cargo: ['citrus', 'timber', 'timber'], stock: 2, loaded: 2 });
    assert.strictEqual(sim.loadCargo(sound, [], 1, island('sound', 'pinewick'), toTown, 3).loaded, 1, 'limited by stock');
    assert.strictEqual(sim.loadCargo(sound, ['a', 'b', 'c'], 4, island('sound', 'pinewick'), toTown, 3).loaded, 0, 'a full hold loads nothing');
    assert.strictEqual(sim.loadCargo(sound, [], 4, island('sound', 'pinewick'), toProducer, 3).loaded, 0, 'nobody on the route takes timber');
    assert.strictEqual(sim.loadCargo(narrows, [], 4, island('narrows', 'alderholm'), { stops: [{ id: 'alderholm' }, { id: 'kettle' }] }, 3).loaded, 3, 'a mill on the route takes timber');
    assert.strictEqual(sim.loadCargo(narrows, [], 4, island('narrows', 'alderholm'), { stops: [{ id: 'alderholm' }, { id: 'marrow' }] }, 3).loaded, 0, 'Narrows towns do not buy logs');
  });
  test('ferry: a mill makes planks only from timber delivered to it, and holds a limited pile', () => {
    const idle = run(sim.createWorld('narrows'), 12);
    assert.strictEqual(idle.world.docks.kettle.stock, 0, 'a starved mill makes nothing');
    assert.ok(idle.world.orders.length > 0 && idle.world.orders.every((open) => open.goods[0] === 'planks'), 'only planks can be shipped: ' + JSON.stringify(idle.world.orders.map((open) => open.goods)));
    const supplied = sim.unloadCargo(['timber', 'timber', 'timber'], [], island('narrows', 'kettle'), sim.RULES.inputCap - 2);
    assert.strictEqual(supplied.supplied, 2, 'the pile is capped'); same(supplied.cargo, ['timber'], 'the crate that did not fit stays aboard');
    const fed = run(straightRoute(sim.createWorld('narrows'), ['alderholm', 'kettle']).world, 14, { pickKind: () => null });
    assert.ok(fed.world.docks.kettle.stock >= 2, 'planks appear once timber arrives: ' + fed.world.docks.kettle.stock);
    assert.ok(fed.events.some((event) => event.type === 'sold' && event.islandId === 'kettle'), 'supplying the mill pays the supply price');
    const chain = run(straightRoute(fed.world, ['kettle', 'marrow']).world, 12);
    assert.ok(chain.events.some((event) => event.type === 'delivered' && event.order.goods[0] === 'planks'), 'the second leg delivers the planks');
  });
  test('ferry: currents push with the flow, drag against it, ignore crossings, and tides turn on schedule', () => {
    const narrows = sim.CHARTS.byId('narrows'), race = narrows.currents[0];
    const heading = (tx, ty, x = 0) => ({ x, y: 0, tx, ty });
    near(sim.currentFactor(narrows, heading(0, -1), 0), 1 + race.strength, 'with the flow');
    near(sim.currentFactor(narrows, heading(0, 1), 0), 1 - race.strength, 'against it');
    near(sim.currentFactor(narrows, heading(1, 0), 0), 1, 'across it');
    near(sim.currentFactor(narrows, heading(0, -1, 4), 0), 1, 'outside the race');
    near(sim.currentFactor(narrows, heading(0, -1), race.period + 1), 1 - race.strength, 'after the tide has turned the same heading is slow');
    assert.strictEqual(sim.tideSign(sim.CHARTS.byId('reach').currents[0], 1e6), 1, 'a gyre never turns');
    assert.ok(sim.currentFactor({ currents: [{ ...race, strength: 5 }] }, heading(0, 1), 0) >= sim.RULES.currentFloor, 'a boat always makes headway');
    assert.strictEqual(run(sim.createWorld('narrows'), race.period + 1).events.filter((event) => event.type === 'tide').length, 1, 'one turn announced');
    assert.strictEqual(run(sim.createWorld('sound'), 30).events.filter((event) => event.type === 'tide').length, 0, 'still water has no tide');
  });
  test('ferry: one berth per dock - a second boat queues, then trades when the first leaves', () => {
    const first = straightRoute(sim.createWorld(), ['pinewick', 'harrow']).world;
    const second = straightRoute(first, ['pinewick', 'harrow']).world;
    assert.strictEqual(second.boats[0].mooredAt, 'pinewick'); assert.strictEqual(second.boats[1].queuedAt, 'pinewick', 'the berth is taken');
    same(second.boats[1].cargo, [], 'a queued boat has not traded');
    assert.strictEqual(sim.isBerthFree(second, 'pinewick', second.boats[1].id), false); assert.strictEqual(sim.isBerthFree(second, 'harrow', second.boats[1].id), true);
    const later = run(second, sim.RULES.dwellSeconds + 0.2, { pickKind: () => null }).world;
    assert.strictEqual(later.boats[1].queuedAt, null, 'it took the berth'); assert.strictEqual(later.boats[1].mooredAt, 'pinewick');
  });
  test('ferry: boat classes trade speed against hold, and refitting changes the boat on a route', () => {
    const fresh = sim.createWorld();
    const world = { ...fresh, docks: { ...fresh.docks, pinewick: { ...fresh.docks.pinewick, stock: 4 } } };
    const cutter = straightRoute(world, ['pinewick', 'harrow'], 'cutter').world, barge = straightRoute(world, ['pinewick', 'harrow'], 'barge').world;
    assert.strictEqual(cutter.boats[0].cargo.length, 1); assert.strictEqual(barge.boats[0].cargo.length, 4, 'a Barge takes the whole pier');
    assert.ok(cutter.boats[0].dwell < barge.boats[0].dwell, 'a Cutter is quicker at the berth');
    const alongAfter = (start) => run(start, 1.6, { pickKind: () => null }).world.boats[0].follower.along;
    assert.ok(alongAfter(cutter) > alongAfter(barge) + 1, 'and much quicker under way');
    assert.strictEqual(sim.refitBoat(cutter, cutter.routes[0].id, 'barge').boats[0].classId, 'barge');
    const unlocked = new Set(['barge']);
    assert.strictEqual(sim.nextClass('packet', (id) => unlocked.has(id)).id, 'barge', 'skips the locked Cutter');
    assert.strictEqual(sim.nextClass('barge', (id) => unlocked.has(id)).id, 'packet', 'wraps round');
    assert.strictEqual(sim.nextClass('packet', () => false).id, 'packet', 'nothing else to refit to');
  });
  test('ferry: an unmet order costs a lifebuoy, production stops at the cap, queues grow with the watch', () => {
    const { world, events } = run({ ...sim.createWorld(), orders: [order(1, 'harrow', ['timber'], 0.5)] }, 1);
    assert.strictEqual(world.hearts, 2); assert.strictEqual(events.filter((event) => event.type === 'expired').length, 1);
    const later = run(sim.createWorld(), 30).world;
    assert.strictEqual(later.docks.pinewick.stock, sim.RULES.stockCap); assert.strictEqual(later.docks.ironholt.stock, sim.RULES.startingStock, 'fog-bound islands do not produce');
    assert.strictEqual(sim.createWorld('reach').hearts, 2, 'Storm Reach has two lifebuoys');
    const full = { ...later, time: 10, orders: [order(1, 'harrow', ['timber']), order(2, 'harrow', ['timber'])] };
    assert.strictEqual(sim.planOrder(full, context(0)), null, 'early on a town queues two orders');
    assert.strictEqual(sim.planOrder({ ...full, time: 200 }, context(0)).islandId, 'harrow', 'later it queues a third');
  });
  test('ferry: islands appear on schedule or by chart, and festivals wait for two shippable goods', () => {
    const { world, events } = run(sim.createWorld(), 17);
    assert.strictEqual(world.docks.saffron.isRevealed, true); assert.strictEqual(events.filter((event) => event.type === 'revealed').length, 1, 'revealed once');
    assert.strictEqual(sim.nextUnchartedIsland(world).id, 'ironholt'); assert.strictEqual(sim.nextUnchartedIsland(sim.revealIsland(world, 'ironholt')), undefined);
    const wantFestival = context(0, { pickKind: () => sim.ORDER_KINDS.byId('festival') });
    assert.strictEqual(sim.planOrder(sim.createWorld(), wantFestival).kindId, 'single', 'one good in production: no festival yet');
    const festival = sim.planOrder({ ...world, orders: [] }, wantFestival);
    assert.strictEqual(festival.kindId, 'festival'); assert.strictEqual(new Set(festival.goods).size, 2, 'two different goods');
  });
  test('ferry: right of way, launch limit, land and route removal', () => {
    const pose = { x: 0, y: 0, tx: 1, ty: 0 };
    const traffic = (id, x, isUnderWay = true) => [{ id, isUnderWay, pose: { x, y: 0, tx: -1, ty: 0 } }];
    assert.strictEqual(sim.giveWayFactor({ id: 5 }, pose, traffic(2, 0.8)), sim.RULES.giveWaySlowdown, 'older boat ahead: slow');
    assert.strictEqual(sim.giveWayFactor({ id: 5 }, pose, traffic(9, 0.8)), 1, 'younger boat yields instead');
    assert.strictEqual(sim.giveWayFactor({ id: 5 }, pose, traffic(2, -0.8)), 1, 'behind the stern');
    assert.strictEqual(sim.giveWayFactor({ id: 5 }, pose, traffic(2, 3)), 1, 'far away');
    assert.strictEqual(sim.giveWayFactor({ id: 5 }, pose, traffic(2, 0.8, false)), 1, 'boats at a berth do not block');
    const launched = straightRoute(sim.createWorld(), ['pinewick', 'harrow']).world;
    assert.strictEqual(sim.canLaunch(launched, 1), false); assert.strictEqual(sim.canLaunch(launched, 2), true);
    const cleared = sim.removeRoute(launched, launched.routes[0].id);
    assert.strictEqual(cleared.routes.length + cleared.boats.length, 0);
    const sound = sim.CHARTS.byId('sound');
    assert.strictEqual(sim.isLand(sound, { x: -3.2, y: 5.2 }), true); assert.strictEqual(sim.isLand(sound, sound.docks.byId('pinewick')), false, 'docks are in open water');
    assert.strictEqual(sim.isLand(sound, { x: -2.9, y: -7 }), true, 'fog-bound islands are still shoals');
    same(sim.captureOptions(launched).anchors.map((anchor) => anchor.id), ['pinewick', 'harrow'], 'only charted docks can be drawn to');
    sim.CHARTS.forEach((chart) => chart.islands.forEach((row) => assert.strictEqual(sim.isLand(chart, chart.docks.byId(row.id)), false, `${chart.id}/${row.id}: dock must be in open water`)));
  });
  test('ferry: the long arc - events write the record, commissions unlock classes, cards and charts', () => {
    const unlocked = [], profile = sim.createProfile({ onUnlock: (id) => unlocked.push(id) });
    same(sim.availableCharts(profile.isUnlocked).map((chart) => chart.id), ['sound']); same(sim.availableClasses(profile.isUnlocked).map((row) => row.id), ['packet']);
    assert.strictEqual(sim.createYard('narrows', profile.isUnlocked).shipyard.table.has('crane'), false, 'the Crane card is locked');
    sim.recordEvents(profile, 'sound', [{ type: 'delivered', coins: 30, order: order(1, 'harrow', ['timber', 'citrus'], 5, 'festival') }, { type: 'sold', coins: 2 }, { type: 'loaded' }]);
    assert.strictEqual(profile.stat('takings'), 32); assert.strictEqual(profile.stat('deliveries:sound'), 1); assert.strictEqual(profile.stat('crates:citrus'), 1);
    same(unlocked, ['cutter'], 'the first festival unlocks the Cutter');
    for (let filled = 0; filled < 60; filled++) sim.recordEvents(profile, 'sound', [{ type: 'delivered', coins: 1, order: order(2, 'harrow', ['timber']) }]);
    assert.ok(unlocked.includes('narrows'), 'sixty deliveries on the Sound open The Narrows'); assert.strictEqual(profile.isUnlocked('reach'), false);
    for (let filled = 0; filled < 60; filled++) sim.recordEvents(profile, 'narrows', [{ type: 'delivered', coins: 1, order: order(3, 'marrow', ['planks']) }]);
    assert.strictEqual(sim.createYard('narrows', profile.isUnlocked).shipyard.table.has('crane'), true, 'sixty crates of planks unlock the Crane card');
    const finished = sim.finishWatch(profile, { chartId: 'sound', deliveries: 12, earned: 600, time: 150 });
    assert.strictEqual(finished.best, 12); assert.strictEqual(finished.ranksGained, 1); assert.strictEqual(sim.rankOf(profile.level), 'Boatswain');
    assert.strictEqual(sim.finishWatch(profile, { chartId: 'sound', deliveries: 5, earned: 0, time: 60 }).best, 12, 'a worse watch does not lower the best');
    assert.strictEqual(sim.rankOf(99), 'Harbour Master', 'rank is capped at the last title');
    assert.strictEqual(sim.createYard('sound', () => false).shipyard.table.byId('chart').max, 1, 'one fog-bound island to chart on the Sound');
    const yard = sim.createYard('sound', () => true); yard.wallet.add(1000); yard.shipyard.buy('crane'); yard.shipyard.buy('hold');
    const yardContext = sim.contextOf(yard.stats, { dt: 0.1 });
    near(yardContext.dwellScale, 0.65, 'crane'); assert.strictEqual(yardContext.holdBonus, 1);
  });
}
// ---- Kit.touch (kit/touch.js) and the pure half of Kit.pixel (kit/pixel.js) ---------------------------------------------
for (const file of ['touch', 'pixel']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', file + '.js'), 'utf8'), sandbox, { filename: file + '.js' });
test('touch.trace: fills on target, drains and strains off it, loose strain when not touching', () => {
  const trace = Kit.touch.trace({ target: Kit.path.point(0, 0), tolerance: 0.5, fillSeconds: 2, drainRate: 0.5, strainRate: 0.4, looseRate: 0.6, recoverRate: 0.2 });
  const on = trace.step(trace.start(), 1, { x: 0.5, y: 0 });
  assert.ok(on.isOnTarget, 'a pointer exactly at the tolerance counts'); near(on.progress, 0.5, 'half filled after half the fill time');
  near(trace.accuracy(on), 1, 'accuracy'); near(on.streak, 1, 'streak');
  const off = trace.step(on, 1, { x: 0.51, y: 0 });
  assert.ok(!off.isOnTarget); near(off.progress, 0.25, 'drains at drainRate x fill rate'); near(off.tension, 0.4, 'strain'); near(off.streak, 0, 'streak resets');
  near(trace.accuracy(off), 0.5, 'half the scored time was on target');
  near(trace.step(off, 1, null).tension, 1, 'not touching strains at looseRate'); near(trace.step(off, 0.5, { x: 0, y: 0 }).tension, 0.3, 'recovers on target');
  near(trace.step(trace.start(), 5, null).progress, 0, 'the meter never goes below empty');
  near(trace.accuracy(trace.start()), 0, 'no accuracy before anything is scored');
});
test('touch.trace: outcomes are final, a win beats a snap, drift scores nothing, boost and pace and smoothing apply', () => {
  const trace = Kit.touch.trace({ target: Kit.path.point(0, 0), tolerance: 1, fillSeconds: 1, strainRate: 1 });
  const won = trace.step(trace.start(), 1, { x: 0, y: 0 });
  assert.strictEqual(won.outcome, 'won'); assert.strictEqual(trace.step(won, 9, null), won, 'a finished fight is returned unchanged');
  assert.strictEqual(trace.step(trace.start(), 1, { x: 5, y: 0 }).outcome, 'lost');
  assert.strictEqual(trace.step({ ...trace.start(), progress: 0.99, tension: 0.99 }, 1, { x: 0, y: 0 }).outcome, 'won', 'filling the meter wins even at the brink');
  const moving = Kit.touch.trace({ target: (time) => ({ x: time, y: 0 }), tolerance: 0.1, fillSeconds: 4, pace: () => 2, boost: (streak) => (streak >= 1 ? 3 : 1) });
  const drifted = moving.drift(moving.start(), 1.5);
  near(drifted.target.x, 3, 'pace warps path time'); near(drifted.elapsed, 0, 'drift scores nothing'); near(drifted.progress, 0, 'drift fills nothing');
  const first = moving.step(moving.start(), 0.5, { x: 1, y: 0 }), second = moving.step(first, 0.5, { x: 2, y: 0 });
  near(first.progress, 0.125, 'boost 1 before the streak threshold'); near(second.progress, 0.125 + 0.375, 'boost 3 once the streak reaches it');
  const lagging = Kit.touch.trace({ target: (time) => ({ x: time < 1 ? 0 : 10, y: 0 }), tolerance: 1, fillSeconds: 1, smoothing: 2 });
  const chased = lagging.drift(lagging.start(), 1);
  assert.ok(chased.target.x > 5 && chased.target.x < 10, 'a smoothed target chases a jump instead of teleporting: ' + chased.target.x);
});
test('touch.stroke: minimum step, length budget, remaining share, reset', () => {
  const rope = Kit.touch.stroke({ minStep: 1, maxLength: 5 });
  assert.ok(rope.add({ x: 0, y: 0 })); assert.ok(!rope.add({ x: 0.5, y: 0 }), 'too close to the last point'); assert.ok(rope.add({ x: 3, y: 0 }));
  near(rope.length, 3, 'length'); near(rope.remaining(), 0.4, 'remaining'); assert.ok(!rope.isSpent());
  assert.ok(rope.add({ x: 3, y: 4 }), 'the point that crosses the budget is kept'); assert.ok(rope.isSpent()); near(rope.remaining(), 0, 'clamped');
  assert.ok(!rope.add({ x: 9, y: 9 }), 'a spent rope takes no more points'); assert.strictEqual(rope.points.length, 3);
  rope.reset(); assert.strictEqual(rope.points.length, 0); near(rope.length, 0, 'reset'); near(Kit.touch.stroke().remaining(), 1, 'no budget = always full');
});
test('touch.lasso: encloses by joining the ends, refuses a gap wider than the tolerance, reads positions through `at`', () => {
  const loop = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }, { x: 0, y: 1 }];
  const fish = [{ name: 'in', at: { x: 2, y: 2 } }, { name: 'out', at: { x: 6, y: 2 } }];
  const haul = Kit.touch.lasso(loop, fish, { at: (target) => target.at });
  assert.ok(haul.isClosed); assert.strictEqual(haul.inside.map((target) => target.name).join(), 'in'); near(haul.centre.x, 1.6, 'centre x');
  assert.strictEqual(Kit.touch.lasso(loop, fish, { closeTolerance: 1, at: (target) => target.at }).inside.length, 1, 'gap of exactly the tolerance closes');
  const open = Kit.touch.lasso(loop, fish, { closeTolerance: 0.5, at: (target) => target.at });
  assert.ok(!open.isClosed); assert.strictEqual(open.inside.length, 0, 'an open line catches nothing');
  assert.strictEqual(Kit.touch.lasso(loop, [{ x: 1, y: 1 }]).inside.length, 1, 'targets are their own position by default');
  assert.strictEqual(Kit.touch.lasso([{ x: 0, y: 0 }, { x: 4, y: 0 }], [{ x: 2, y: 0 }]).inside.length, 0, 'a stroke of two points is not a loop');
});
test('touch.zone grades bands best-first; touch.sweep swings 0..1', () => {
  const sweet = Kit.touch.zone(0.6, [0.05, 0.2]);
  assert.strictEqual(sweet.grade(0.6), 3); assert.strictEqual(sweet.grade(0.65), 3, 'band edges are inclusive'); assert.strictEqual(sweet.grade(0.7), 2);
  assert.strictEqual(sweet.grade(0.41), 2); assert.strictEqual(sweet.grade(0.39), 1); assert.strictEqual(sweet.grade(1), 1);
  near(sweet.bands[1].from, 0.4, 'outer band start'); assert.strictEqual(Kit.touch.zone(0.5, [0.1]).grade(0.5), 2, 'one band = two grades');
  const needle = Kit.touch.sweep(0.5);
  near(needle(0), 0.5, 'starts mid-gauge'); near(needle(0.5), 1, 'top at a quarter cycle'); near(needle(1.5), 0, 'bottom at three quarters'); near(needle(2), 0.5, 'one full cycle');
  near(Kit.touch.sweep(1, 0.25)(0), 1, 'phase is in cycles');
  for (let seconds = 0; seconds < 5; seconds += 0.13) assert.ok(needle(seconds) >= 0 && needle(seconds) <= 1, 'stays on the gauge');
});
test('touch.walker: walks at its speed, arrives once, faces its heading, gives up against a wall', () => {
  const walker = Kit.touch.walker({ at: { x: 0, y: 0 }, speed: 2 });
  assert.strictEqual(walker.step(1).isMoving, false, 'idle until told to go');
  walker.goTo({ x: -3, y: 0 });
  const first = walker.step(1);
  assert.ok(first.isMoving && !first.hasArrived); assert.strictEqual(first.heading, -1); near(walker.position.x, -2, 'one second at speed 2');
  assert.ok(walker.step(1).hasArrived, 'arrives without overshooting'); near(walker.position.x, -3, 'at the target');
  assert.strictEqual(walker.step(1).isMoving, false, 'and stays there');
  const fenced = Kit.touch.walker({ at: { x: 0, y: 0 }, speed: 1, stuckSeconds: 0.3, constrain: (point) => ({ x: Math.min(point.x, 1), y: point.y }) });
  fenced.goTo({ x: 5, y: 0 }); near(fenced.target.x, 1, 'the target itself is constrained');
  const walled = Kit.touch.walker({ at: { x: 0, y: 0 }, speed: 1, stuckSeconds: 0.3, constrain: (point) => ({ x: Math.min(point.x, 1), y: point.y }) });
  walled.target.x = 5; // a target behind the wall (as when the wall is curved and the straight line to the target crosses it)
  let arrived = false;
  for (let i = 0; i < 40; i++) arrived = walled.step(0.1).hasArrived || arrived;
  near(walled.position.x, 1, 'stopped at the wall'); assert.ok(!arrived, 'giving up is not arriving'); assert.strictEqual(walled.step(0.1).isMoving, false, 'it stopped trying');
});
test('pixel: cells add a paper border with a darker edge under the art; sheet, recolor, tile, label stay data', () => {
  const P = Kit.pixel, dot = { rows: ['r'], pal: { r: 0xff0000 } };
  const cells = P.cells(dot);
  assert.strictEqual(cells.length, 9, 'one pixel of art + eight of paper');
  assert.strictEqual(cells.find((cell) => cell.x === 0 && cell.y === 0).color, 0xff0000);
  assert.strictEqual(cells.find((cell) => cell.x === 0 && cell.y === 1).color, 0xd9c8a5, 'the pixel below the art is the cut edge');
  assert.strictEqual(cells.find((cell) => cell.x === 0 && cell.y === -1).color, P.PAPER);
  assert.strictEqual(P.cells({ ...dot, wrap: true }).length, 1, 'wrap tiles have no border');
  assert.strictEqual(P.cells({ ...dot, border: 2 }).length, 25, 'border width is per definition');
  assert.strictEqual(P.cells({ rows: ['r.', '.. '], pal: dot.pal }).filter((cell) => cell.color === 0xff0000).length, 1, 'dots and spaces are transparent');
  assert.strictEqual(P.cells({ rows: ['ab'], pal: { a: 1, b: 2 }, mirror: true, border: 0 }).map((cell) => cell.color).join(''), '1221', 'mirror appends the reversed row');
  const tall = { frames: [['a', 'a'], ['a']], pal: { a: 1 }, border: 0 };
  assert.strictEqual(P.cells(tall, 1)[0].y, 1, 'a shorter frame stands on the same baseline');
  const sheet = P.sheet({ g: 5 }, { leaf: ['g'], bird: { frames: [['g'], ['g']] } });
  assert.strictEqual(sheet.leaf.name, 'leaf'); assert.strictEqual(sheet.leaf.rows[0], 'g'); assert.strictEqual(sheet.bird.frames.length, 2); assert.strictEqual(sheet.bird.pal.g, 5);
  const pink = P.recolor(sheet.leaf, { g: 9 });
  assert.strictEqual(pink.pal.g, 9); assert.strictEqual(sheet.leaf.pal.g, 5, 'recolor does not touch the original');
  assert.strictEqual(P.tile({ rows: ['ab'], pal: {}, mirror: true }, 2).rows[0], 'abbaabba', 'tile repeats the mirrored row and drops the mirror flag');
  const tag = P.label('Hi!');
  assert.strictEqual(tag.rows.length, 7, 'five glyph rows plus a blank row above and below');
  assert.ok(tag.rows.every((row) => row.length === tag.rows[0].length), 'label rows are all the same width');
  assert.strictEqual(tag.rows[1].slice(2, 5), '#_#', 'top row of H');
  assert.strictEqual(P.label('~').rows[3].includes('#'), false, 'unknown characters become spaces');
});
// ---- kit/meta.js: cross-run profile and synergies --------------------------------------------------------------
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', 'meta.js'), 'utf8'), sandbox, { filename: 'meta.js' });
test('profile: counters and bests feed achievements, which unlock content exactly once', () => {
  const unlocked = [], earned = [];
  const profile = Kit.profile({
    achievements: [{ id: 'hunter', text: 'Defeat 3', stat: 'kills', target: 3, unlocks: 'crossbow' }, { id: 'far', text: 'Reach 100m', stat: 'distance', target: 100 }],
    onUnlock: (id) => unlocked.push(id), onAchievement: (row) => earned.push(row.id),
  });
  profile.count('kills'); profile.count('kills');
  assert.strictEqual(profile.isUnlocked('crossbow'), false, 'not before the target');
  profile.count('kills', 5); profile.count('kills');
  assert.strictEqual(earned.join(), 'hunter', 'fires once even when the counter keeps rising');
  assert.strictEqual(unlocked.join(), 'crossbow');
  assert.strictEqual(profile.best('distance', 60), 60); assert.strictEqual(profile.best('distance', 40), 60, 'a worse result never lowers a best');
  profile.best('distance', 140); assert.strictEqual(earned.join(), 'hunter,far');
  const far = profile.achievements().find((entry) => entry.row.id === 'far');
  assert.strictEqual(far.progress, 100, 'progress is capped at the target'); assert.strictEqual(far.done, true);
  assert.strictEqual(profile.stat('never-recorded'), 0);
});
test('profile: experience can cross several levels at once and everything persists', () => {
  const save = mem(); const levels = [];
  const profile = Kit.profile({ save, levelCurve: { base: 10, step: 10 }, onLevel: (level) => levels.push(level) });
  assert.strictEqual(profile.gainExperience(5), 0); near(profile.levelProgress(), 0.5, 'half way through level 1');
  assert.strictEqual(profile.gainExperience(40), 2, 'needs 10 then 20: 45 total leaves 15 into level 3');
  assert.strictEqual(levels.join(), '2,3'); near(profile.levelProgress(), 0.5, '15 of 30');
  for (let run = 0; run < 25; run++) profile.endRun({ score: run });
  assert.strictEqual(profile.runCount, 25); assert.strictEqual(profile.runs().length, 20, 'history is capped'); assert.strictEqual(profile.runs()[0].score, 24, 'newest first');
  const reloaded = Kit.profile({ save, levelCurve: { base: 10, step: 10 } });
  assert.strictEqual(reloaded.level, 3); assert.strictEqual(reloaded.runCount, 25);
});
test('synergy: switches on at the threshold, off when the build loses a tag, and drives stats', () => {
  const stats = Kit.stats({ damage: 10 }); const flips = [];
  const synergies = Kit.synergy(
    [{ id: 'pyro', name: 'Pyromancer', needs: { fire: 2 }, mods: { damage: { mul: 2 } } }, { id: 'duelist', name: 'Duelist', needs: { fire: 1, blade: 1 } }],
    { stats, onChange: (row, active) => flips.push(row.id + (active ? '+' : '-')) }
  );
  assert.strictEqual(synergies.update([]).length, 0, 'an empty build activates nothing');
  synergies.update([{ tags: ['fire'] }]); near(stats.get('damage'), 10, 'one fire item is not enough');
  assert.strictEqual(synergies.progress().find((entry) => entry.row.id === 'pyro').have.fire, 1, 'reports how close the build is');
  synergies.update([{ tags: ['fire'] }, { tags: ['fire', 'blade'] }]); near(stats.get('damage'), 20, 'set bonus applied');
  assert.strictEqual(synergies.active().length, 2);
  synergies.update([{ tags: ['blade'] }]); near(stats.get('damage'), 10, 'bonus removed when the set breaks');
  assert.strictEqual(flips.join(), 'pyro+,duelist+,pyro-,duelist-', 'callbacks fire only on a change of state');
  assert.strictEqual(synergies.update([{ id: 'no-tags' }]).length, 0, 'items without tags are fine');
});
// ---- kit steward: edge cases for core, model, flow, space, loot and net (empty inputs, limits, caches, hot-path rewrites) ----
{
  /** Compares through JSON, because kit objects come from the vm sandbox's realm and fail deepStrictEqual on prototype. */
  const sameJson = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);
  /** Runs a body with Math.random replaced by a fixed sequence (inside the sandbox, where the kit reads it). */
  const withRandom = (values, body) => {
    const sandboxMath = vm.runInContext('Math', sandbox);
    const realRandom = sandboxMath.random;
    let index = 0;
    sandboxMath.random = () => values[index++ % values.length];
    try {
      return body();
    } finally {
      sandboxMath.random = realRandom;
    }
  };
  /** A transport that records what is sent and delivers nothing back. */
  const recordingTransport = (id = 'me') => {
    const sent = [];
    return { id, sent, send: (message) => sent.push(message), onMessage: () => {} };
  };
  const describeSent = (message) => (message.t === 'set' ? `${message.k}=${message.e.v}` : message.t === 'ev' ? `ev:${message.data}` : message.t);

  test('steward core: formatting edges', () => {
    assert.strictEqual(Kit.fmt(0), '0'); assert.strictEqual(Kit.fmt(12.5), '12.5'); assert.strictEqual(Kit.fmt(999), '999');
    assert.strictEqual(Kit.fmt(1234), '1.23K'); assert.strictEqual(Kit.fmt(-1500), '-1.5K'); assert.strictEqual(Kit.fmt(2e6), '2M');
    assert.strictEqual(Kit.fmt(Infinity), '∞'); assert.strictEqual(Kit.fmt(NaN), '∞', 'non-finite values never print as "NaN"');
    assert.strictEqual(Kit.fmtTime(75), '1:15'); assert.strictEqual(Kit.fmtTime(5), '0:05'); assert.strictEqual(Kit.fmtTime(0), '0:00');
  });
  test('steward core: math edges (wrap, remap, easing end points)', () => {
    const { wrap, remap, clamp, ease, damp } = Kit.math;
    assert.strictEqual(wrap(-1, 4), 3); assert.strictEqual(wrap(4, 4), 0); assert.strictEqual(wrap(9, 4), 1);
    assert.strictEqual(remap(-5, 0, 10, 100, 200), 100, 'clamped below'); assert.strictEqual(remap(50, 0, 10, 100, 200), 200, 'clamped above');
    assert.strictEqual(clamp(5), 1); assert.strictEqual(clamp(-5), 0);
    Object.keys(ease).forEach((name) => { near(ease[name](0), 0, name + ' starts at 0'); near(ease[name](1), 1, name + ' ends at 1'); });
    near(ease.outBounce(0.5), 0.765625, 'second bounce arc'); assert.ok(Number.isNaN(ease.outBounce(NaN)), 'NaN passes through instead of throwing');
    near(damp(0, 10, 5, 0), 0, 'no time, no movement'); assert.ok(damp(0, 10, 5, 100) > 9.999, 'a long step lands on the target');
  });
  test('steward core: random helpers on empty, single and zero-weight inputs', () => {
    const { pick, pickWeighted, shuffle, randomTools } = Kit.math;
    assert.strictEqual(pick([]), undefined); assert.strictEqual(pickWeighted([]), undefined); sameJson(shuffle([]), []);
    assert.strictEqual(pickWeighted([{ id: 'only' }]).id, 'only');
    const rows = [{ id: 'a', weight: 1 }, { id: 'b', weight: 3 }];
    assert.strictEqual(withRandom([0.2], () => pickWeighted(rows)).id, 'a', 'roll 0.8 of 4 lands in the first row');
    assert.strictEqual(withRandom([0.3], () => pickWeighted(rows)).id, 'b', 'roll 1.2 of 4 lands in the second row');
    assert.strictEqual(withRandom([0.999999], () => pickWeighted(rows)).id, 'b', 'the top of the range is the last row');
    const input = [1, 2, 3, 4, 5]; const shuffled = shuffle(input);
    sameJson(input, [1, 2, 3, 4, 5], 'input untouched'); sameJson(shuffled.slice().sort(), [1, 2, 3, 4, 5], 'same items');
    const fixed = randomTools(() => 0); sameJson(fixed.shuffle([1, 2, 3]), [2, 3, 1], 'driven only by the given source'); assert.strictEqual(fixed.pick([7, 8]), 7);
  });
  test('steward core: bus and pool survive changes during delivery and double release', () => {
    const bus = Kit.bus(); const heard = [];
    const offFirst = bus.on('hit', () => { heard.push('first'); offFirst(); bus.on('hit', () => heard.push('late')); });
    bus.on('hit', () => heard.push('second'));
    bus.emit('hit'); assert.strictEqual(heard.join(), 'first,second', 'a listener added during delivery waits for the next emit');
    bus.emit('hit'); assert.strictEqual(heard.join(), 'first,second,second,late'); bus.emit('nobody-listens');
    bus.clear(); bus.emit('hit'); assert.strictEqual(heard.length, 4);
    let made = 0; const released = [];
    const pool = Kit.pool(() => ({ id: ++made }), null, (item) => released.push(item.id));
    const first = pool.get(); pool.release(first); pool.release(first); pool.release({ id: 'stranger' });
    assert.strictEqual(released.join(), '1', 'released once'); assert.strictEqual(pool.get(), first, 'reused'); assert.strictEqual(made, 1);
    pool.get(); pool.each((item) => pool.release(item)); assert.strictEqual(pool.live.size, 0, 'releasing inside each is safe');
  });
  test('steward core: clock timers keep their rate, cancel, and tweens land exactly', () => {
    const clock = Kit.clock(); const log = [];
    clock.after(1, () => log.push('once')); const stop = clock.every(0.5, () => log.push('tick')); const cancelled = clock.after(0.1, () => log.push('never'));
    cancelled(); clock.update(0.6); assert.strictEqual(log.join(), 'tick');
    clock.update(0.5); assert.strictEqual(log.join(), 'tick,once,tick', 'the 0.1s overshoot is carried, so the second tick is on time');
    stop(); clock.update(5); assert.strictEqual(log.length, 3);
    clock.after(0.1, () => clock.after(0, () => log.push('chained'))); clock.update(0.1); assert.strictEqual(log[3], 'chained', 'a job scheduled by a callback runs in the same pass');
    const target = { x: 0, y: 5 };
    clock.tween(target, { x: 10 }, 1, 'linear'); clock.tween(target, { y: 0 }, 1, 'no-such-easing');
    clock.update(0.5); near(target.x, 5, 'half way'); clock.update(2); assert.strictEqual(target.x, 10); assert.strictEqual(target.y, 0, 'unknown easing falls back');
    clock.after(1, () => log.push('cleared')); clock.clear(); clock.update(2); assert.ok(!log.includes('cleared'));
  });
  atest('steward core: a tween resolves its promise when it finishes, not before', async () => {
    const clock = Kit.clock(); let resolved = false;
    clock.tween({ x: 0 }, { x: 1 }, 1).then(() => (resolved = true));
    clock.update(0.9); await settle(); assert.strictEqual(resolved, false, 'still running');
    clock.update(0.2); await settle(); assert.strictEqual(resolved, true);
  });
  test('steward core: store defaults, round trip and namespaces', () => {
    const save = Kit.store('steward-test');
    assert.strictEqual(save.get('missing', 7), 7); assert.strictEqual(save.set('best', 0), 0); assert.strictEqual(save.get('best', 99), 0, 'a saved 0 is not replaced by the default');
    assert.strictEqual(Kit.store('other-game').get('best', 'none'), 'none', 'namespaces are separate');
    assert.strictEqual(JSON.parse(store['five-loop-lab'])['steward-test'].best, 0, 'written through to storage');
  });
  test('steward core: storage never invokes a localStorage or sessionStorage getter without a page', () => {
    const invoked = [];
    const standIn = { console, performance, setInterval, clearInterval };
    ['localStorage', 'sessionStorage'].forEach((name) => {
      Object.defineProperty(standIn, name, {
        configurable: true,
        get() {
          invoked.push(name);
          throw new Error(`${name} getter invoked`);
        },
      });
    });
    standIn.window = standIn;
    vm.createContext(standIn);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', 'core.js'), 'utf8'), standIn, { filename: 'core.js' });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', 'sfx.js'), 'utf8'), standIn, { filename: 'sfx.js' });
    const pageKit = standIn.Kit;
    pageKit.store('getter-test').set('best', 3);
    assert.strictEqual(pageKit.store('getter-test').get('best'), 3, 'the store still works in memory without page storage');
    pageKit.sfx.setMuted(true);
    assert.strictEqual(pageKit.sfx.muted, true, 'the mute switch still works for the session');
    assert.deepStrictEqual(invoked, [], 'no storage getter was invoked');
    assert.strictEqual(pageKit.storage('localStorage'), null, 'no page: localStorage is unavailable without reading its getter');
    assert.strictEqual(pageKit.storage('sessionStorage'), null, 'no page: sessionStorage is unavailable without reading its getter');
  });
  test('steward core: loading the kit in Node prints nothing to stderr', () => {
    const nodeMajor = Number(process.versions.node.split('.')[0]);
    if (nodeMajor < 26) {
      console.log(`  skip: Node ${process.versions.node} has no localStorage getter warning to avoid (needs Node 26 or later)`);
      return;
    }
    const modulesPath = path.join(__dirname, 'dev', 'modules.js');
    const loaded = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(modulesPath)}).load(['dice', 'sfx']);`], { encoding: 'utf8' });
    assert.strictEqual(loaded.status, 0, `loading the kit exited ${loaded.status}: ${loaded.stderr}`);
    assert.strictEqual(loaded.stderr, '', 'loading the kit writes nothing to stderr');
  });
  test('steward core: slotRing visits only the live window and recycles the oldest slot', () => {
    assert.throws(() => Kit.slotRing(0), /positive whole number/); assert.throws(() => Kit.slotRing(2.5), /positive whole number/);
    const ring = Kit.slotRing(4); const visited = () => { const slots = []; ring.forEach((slot) => slots.push(slot)); return slots.join(); };
    assert.strictEqual(visited(), '', 'empty ring visits nothing'); assert.strictEqual(ring.span, 0);
    assert.strictEqual([ring.claim(), ring.claim(), ring.claim()].join(), '0,1,2'); assert.strictEqual(visited(), '0,1,2', 'oldest first');
    const dead = new Set([0, 2]); ring.trim((slot) => dead.has(slot));
    assert.strictEqual(visited(), '1,2', 'only the oldest end shrinks: dead slot 2 sits behind live slot 1');
    dead.add(1); ring.trim((slot) => dead.has(slot)); assert.strictEqual(ring.span, 0, 'everything finished');
    for (let claims = 0; claims < 6; claims++) ring.claim();
    assert.strictEqual(ring.span, 4, 'never more than the capacity'); assert.strictEqual(visited(), '1,2,3,0', 'wrapped: the window ends at the newest slot');
    const single = Kit.slotRing(1); assert.strictEqual(single.claim(), 0); assert.strictEqual(single.claim(), 0); assert.strictEqual(single.span, 1);
  });

  test('steward model: curves and tables on empty, single and unsorted data', () => {
    assert.throws(() => Kit.curve.points([]), /at least one/); assert.throws(() => Kit.curve.of({ steps: [] }), /at least one/);
    const flat = Kit.curve.points([[3, 9]]); near(flat(-100), 9, 'single point below'); near(flat(100), 9, 'single point above');
    const unsorted = Kit.curve.points([[10, 4], [0, 2]]); near(unsorted(5), 3, 'points are sorted first'); near(unsorted(0), 2, 'exactly on a point'); near(unsorted(10), 4, 'exactly on the last point');
    const stairs = Kit.curve.steps([[2, 5], [4, 8]]); near(stairs(0), 5, 'before the first step'); near(stairs(4), 8, 'a step starts on its x'); near(stairs(3.99), 5, 'not before');
    near(Kit.curve.of((n) => n * 2)(4), 8, 'functions pass through'); assert.throws(() => Kit.curve.of(null), /unrecognised spec/);
    const empty = Kit.table([]); assert.strictEqual(empty.length, 0); assert.strictEqual(empty.has('x'), false); assert.throws(() => empty.byId('x'), /no row "x"/);
    assert.throws(() => Kit.table([{ name: 'no id' }]), /row without id/);
    const rows = [{ id: 'a' }]; const table = Kit.table(rows); rows.push({ id: 'b' }); assert.strictEqual(table.length, 1, 'the table is a copy');
  });
  test('steward model: stats cache is O(1) per read and is dropped on every change', () => {
    let specReads = 0;
    const countedSpec = {}; Object.defineProperty(countedSpec, 'damage', { enumerable: true, get() { specReads++; return { add: 5 }; } });
    const base = { damage: 10 }; const stats = Kit.stats(base, { limits: { armour: [0, 3] } });
    stats.mod('sword', countedSpec); near(stats.get('damage'), 15, 'first read');
    const readsAfterFirst = specReads; for (let read = 0; read < 50; read++) stats.get('damage');
    assert.strictEqual(specReads, readsAfterFirst, 'repeated reads do not walk the modifiers again');
    base.damage = 20; near(stats.get('damage'), 25, 'a direct write to base still shows: only modifier totals are cached');
    stats.mod('ring', { damage: { mul: 2 } }); near(stats.get('damage'), 50, 'mod() invalidates');
    stats.mod('ring', null); near(stats.get('damage'), 25, 'removal invalidates');
    stats.clear(); near(stats.get('damage'), 20, 'clear() invalidates'); near(stats.get('never-set'), 0, 'unknown stat is 0');
    stats.mod('plate', { armour: { add: 9 } }); near(stats.get('armour'), 3, 'limits still clamp cached totals');
    near(stats.preview('armour', 'plate', null), 0, 'preview is unaffected by the cache'); near(stats.get('armour'), 3);
    let notified = 0; stats.on(() => notified++); stats.mod('x', {}); stats.clear(); assert.strictEqual(notified, 2);
    sameJson(Kit.stats.scale({}, 3), {}); near(Kit.stats.scale({ speed: { mul: 2 } }, 0).speed.mul, 1, 'level 0 is neutral');
  });
  test('steward model: wallet and upgrades at their limits', () => {
    const wallet = Kit.wallet(); assert.strictEqual(wallet.get(), 0); assert.strictEqual(wallet.get('gems'), 0, 'unknown currency');
    assert.strictEqual(wallet.spend(0), true, 'spending nothing always works'); wallet.add(5); assert.strictEqual(wallet.spend(5), true, 'exact balance'); assert.strictEqual(wallet.spend(1), false);
    assert.strictEqual(wallet.can(1, 'gems'), false); assert.strictEqual(wallet.add(2, 'gems'), 2);
    const hits = []; const stats = Kit.stats({ power: 1 });
    const upgrades = Kit.upgrades([
      { id: 'sealed', max: 0, cost: 1 },
      { id: 'free', max: 1, mods: { power: { add: 1 } }, onLevel: (level) => hits.push(level), desc: (level) => `level ${level}` },
      { id: 'plain', desc: 'static text' },
    ], { stats, wallet });
    assert.strictEqual(upgrades.maxed('sealed'), true, 'max 0 starts maxed'); assert.strictEqual(upgrades.buy('sealed'), false); assert.strictEqual(upgrades.grant('sealed'), false);
    assert.strictEqual(upgrades.cost('free'), 0, 'no cost means free'); assert.strictEqual(upgrades.buy('free'), true); assert.strictEqual(wallet.get(), 0, 'nothing charged');
    assert.strictEqual(upgrades.buy('free'), false, 'max level reached'); assert.strictEqual(upgrades.grant('free'), false); near(stats.get('power'), 2, 'one level applied');
    assert.strictEqual(upgrades.desc('free'), 'level 1'); assert.strictEqual(upgrades.desc('plain'), 'static text'); assert.strictEqual(upgrades.desc('sealed'), '');
    sameJson(upgrades.offer(5).map((row) => row.id), ['plain'], 'maxed rows are never offered'); sameJson(upgrades.offer(0), []);
    sameJson(upgrades.owned().map((row) => row.id), ['free']); assert.throws(() => upgrades.level && upgrades.cost('nope'), /no row "nope"/);
    upgrades.restore(); assert.strictEqual(hits.join(), '1,1', 'restore re-fires onLevel for owned rows only');
    upgrades.reset(); near(stats.get('power'), 1, 'reset removes the mods'); assert.strictEqual(hits.length, 2, 'reset is silent'); assert.strictEqual(upgrades.owned().length, 0);
    assert.strictEqual(Kit.upgrades([]).offer(3).length, 0, 'an empty table offers nothing');
  });
  test('steward model: goals cap progress, persist and ignore finished rows', () => {
    const save = mem(); const done = [];
    const rows = [{ id: 'one', text: 'Do it', event: 'act' }, { id: 'ten', text: 'Do ten', event: 'act', target: 10 }];
    const goals = Kit.goals(rows, { save, onDone: (row) => done.push(row.id) });
    goals.track('other'); assert.strictEqual(goals.progress('one'), 0, 'unrelated events do nothing');
    goals.track('act', 25); assert.strictEqual(goals.progress('ten'), 10, 'overshoot is capped at the target'); assert.strictEqual(goals.progress('one'), 1);
    goals.track('act', 5); assert.strictEqual(done.join(), 'one,ten', 'onDone fires once per goal'); assert.ok(goals.allDone());
    sameJson(goals.list().map((entry) => [entry.progress, entry.target, entry.done]), [[1, 1, true], [10, 10, true]]);
    assert.ok(Kit.goals(rows, { save }).done('ten'), 'progress is restored from the save'); assert.ok(Kit.goals([]).allDone(), 'no goals: nothing left to do');
  });

  test('steward flow: fsm without an initial state, and re-entering a state', () => {
    const log = [];
    const flow = Kit.fsm({ idle: { enter: (data, previous) => log.push(`enter:${previous}`), exit: (next) => log.push(`exit:${next}`) }, bare: {} });
    assert.strictEqual(flow.state, null); flow.update(1); assert.strictEqual(flow.is('idle'), false);
    flow.go('idle'); flow.update(0.5); flow.go('idle'); assert.strictEqual(log.join(), 'enter:null,exit:idle,enter:idle', 're-entering runs exit then enter');
    assert.strictEqual(flow.time, 0, 'the timer restarts'); flow.go('bare'); flow.update(2); assert.strictEqual(flow.time, 2, 'states without hooks are fine');
    const changes = []; flow.on((change) => changes.push(`${change.prev}>${change.state}`)); flow.go('idle'); assert.strictEqual(changes.join(), 'bare>idle');
  });
  test('steward flow: spawn tables with no rows, zero weights and window edges', () => {
    assert.strictEqual(Kit.spawnTable([]).pick(0), null); assert.strictEqual(Kit.spawnTable([]).next(0), null);
    const table = Kit.spawnTable([{ id: 'never', weight: 0 }, { id: 'always' }, { id: 'window', from: 5, until: 10, weight: 0 }]);
    for (let roll = 0; roll < 50; roll++) assert.strictEqual(table.pick(7).id, 'always', 'weight 0 never spawns');
    const edges = Kit.spawnTable([{ id: 'w', from: 5, until: 10 }]);
    assert.strictEqual(edges.active(4.99).length, 0); assert.strictEqual(edges.active(5).length, 1, 'from is inclusive'); assert.strictEqual(edges.active(10).length, 0, 'until is exclusive');
    const taught = Kit.spawnTable([], { intro: [{ id: 'lesson' }] }); assert.strictEqual(taught.next(0).id, 'lesson'); assert.strictEqual(taught.served, 1); assert.strictEqual(taught.next(0), null);
  });
  test('steward flow: darts loops through negative time (was a crash), sequence needs parts', () => {
    const { path } = Kit; const darts = path.darts([[0, 0], [1, 0], [1, 1]], 0.8, 0.2);
    const period = 3 * (0.8 + 0.2);
    [-0.1, -1.05, -2.5, -7.3].forEach((t) => { const now = darts(t), later = darts(t + 2 * period); near(now.x, later.x, `x periodic at ${t}`); near(now.y, later.y, `y periodic at ${t}`); });
    sameJson(darts(0.5), { x: 0, y: 0 }, 'holding at the first waypoint'); near(darts(0.9).x, 0.875, 'half way through the dash, eased out');
    sameJson(path.darts([[2, 3]])(4.2), { x: 2, y: 3 }, 'a single waypoint stays put');
    assert.throws(() => path.sequence([]), /at least one/);
    sameJson(path.sequence([[path.point(4, 2), 0]])(1), { x: 4, y: 2 }, 'a zero-length loop falls back to its first part');
    sameJson(path.add()(1), { x: 0, y: 0 }, 'adding nothing is the origin');
  });
  test('steward flow: paths write into an out point without changing their values', () => {
    const { path } = Kit;
    const handWritten = (t) => ({ x: t, y: -t }); // a valid path that ignores the out argument
    const inner = path.add(path.lissajous(1, 2, 0.3), path.wobble(0.2, 5), handWritten);
    const paths = {
      point: path.point(1, 2), circle: path.circle(2, 3), lissajous: path.lissajous(), weave: path.weave(), zigzag: path.zigzag(),
      darts: path.darts([[0, 0], [1, 1]]), wobble: path.wobble(), add: inner, nestedAdd: path.add(inner, inner),
      scale: path.scale(inner, 2, 3), offset: path.offset(inner, 5, -5), warp: path.warp(inner, (t) => t * 2),
      sequence: path.sequence([[inner, 1], [path.circle(), 2]]), blend: path.blend(inner, path.circle(), (t) => t / 4),
      scaledHandWritten: path.scale(handWritten, 2),
    };
    Object.keys(paths).forEach((name) => {
      const out = { x: 99, y: 99 };
      [0, 0.37, 1.9, 3.3].forEach((t) => {
        const fresh = paths[name](t); const reused = paths[name](t, out);
        assert.strictEqual(reused, out, `${name} returns the out point`);
        near(reused.x, fresh.x, `${name} x at ${t}`); near(reused.y, fresh.y, `${name} y at ${t}`);
      });
      assert.notStrictEqual(paths[name](1), paths[name](1), `${name} without out still returns a fresh point`);
    });
  });

  test('steward space: single-cell and empty grids', () => {
    const cell = Kit.grid(1, 1, { fill: 'only' });
    sameJson(cell.neighbors(0, 0, true), []); sameJson(cell.path({ x: 0, y: 0 }, { x: 0, y: 0 }, () => true), [{ x: 0, y: 0 }], 'a path to itself is one cell');
    sameJson(cell.flood(0, 0, () => false), [{ x: 0, y: 0 }], 'the start is included even when nothing is passable');
    sameJson(cell.ray(0, 0, 1, 0, () => true), { x: 1, y: 0, steps: 1 }, 'a ray leaves at once'); sameJson(cell.toWorld(0, 0), { x: 0, z: 0 });
    assert.strictEqual(cell.fromWorld(5, 5), null); assert.strictEqual(cell.get(-1, 0), undefined); assert.strictEqual(cell.set(9, 9, 'x'), cell, 'off-board set is ignored');
    sameJson(cell.find((value) => value === 'only'), [{ x: 0, y: 0, v: 'only' }]);
    const none = Kit.grid(0, 0); let visits = 0; none.each(() => visits++); assert.strictEqual(visits, 0); sameJson(none.snapshot(), []);
    assert.throws(() => Kit.grid.parse([]), /at least one row/);
    const ragged = Kit.grid.parse(['ab', 'a'], { a: 1 }); assert.strictEqual(ragged.w, 2); assert.strictEqual(ragged.get(1, 0), null, 'not in the legend'); assert.strictEqual(ragged.get(1, 1), null, 'short row padded');
    const shared = { tag: 1 }; const copies = Kit.grid.parse(['xx'], { x: shared }); assert.notStrictEqual(copies.get(0, 0), copies.get(1, 0), 'legend objects are copied per cell');
  });
  test('steward space: shortest paths are contiguous, minimal and fill-order stable', () => {
    const open = () => true; const board = Kit.grid(5, 4);
    const route = board.path({ x: 0, y: 0 }, { x: 4, y: 3 }, open);
    assert.strictEqual(route.length, 8, '7 orthogonal steps'); sameJson(route[0], { x: 0, y: 0 }); sameJson(route[7], { x: 4, y: 3 });
    route.slice(1).forEach((step, index) => assert.strictEqual(Math.abs(step.x - route[index].x) + Math.abs(step.y - route[index].y), 1, 'each step moves one cell'));
    assert.strictEqual(board.path({ x: 0, y: 0 }, { x: 4, y: 3 }, open, true).length, 5, 'diagonals shorten it to 4 steps');
    assert.strictEqual(board.path({ x: 0, y: 0 }, { x: 4, y: 3 }, (value, x) => x < 4), null, 'goal not passable');
    sameJson(board.flood(0, 0, (value, x, y) => x + y < 2), [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], 'nearest first, east before south');
    assert.strictEqual(board.flood(2, 2, open).length, 20, 'an open board floods completely'); sameJson(board.neighbors(0, 0).map((n) => [n.x, n.y]), [[1, 0], [0, 1]]);
    assert.strictEqual(board.neighbors(2, 2, true).length, 8);
  });
  test('steward space: zero-length, single-point and empty lines', () => {
    const L = Kit.line; const dot = [{ x: 3, y: 4 }]; const stacked = [{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }];
    assert.strictEqual(L.length([]), 0); assert.strictEqual(L.length(dot), 0); assert.strictEqual(L.length(stacked), 0);
    sameJson(L.at(dot, 5), { x: 3, y: 4, tx: 1, ty: 0 }, 'a single point has the default tangent'); sameJson(L.at(stacked, 2, true), { x: 1, y: 1, tx: 1, ty: 0 }, 'zero length never divides by zero');
    sameJson(L.resample(stacked, 0.5), [{ x: 1, y: 1 }, { x: 1, y: 1 }], 'both ends, even with no length'); sameJson(L.simplify(dot, 1), dot);
    sameJson(L.nearest(dot, { x: 0, y: 0 }), { x: 3, y: 4, d: 5, along: 0 }); near(L.nearest(stacked, { x: 1, y: 3 }).d, 2, 'zero-length segments');
    assert.throws(() => L.at([], 0), /at least one point/); assert.throws(() => L.nearest([], { x: 0, y: 0 }), /at least one point/); assert.throws(() => L.measured([]), /at least one point/);
    assert.strictEqual(L.closed([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }], 1), false, 'three points are not a loop'); assert.strictEqual(L.contains([], { x: 0, y: 0 }), false);
    const withRepeat = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 2, y: 0 }]; sameJson(L.at(withRepeat, 1), { x: 1, y: 0, tx: 1, ty: 0 }, 'a repeated point is skipped over');
    sameJson(L.simplify([{ x: 0, y: 0 }, { x: 1, y: 5 }, { x: 2, y: 0 }], 1).map((p) => p.y), [0, 5, 0], 'a far point is kept');
  });
  test('steward space: a measured line answers exactly like line.at', () => {
    const L = Kit.line; const zigzag = [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 4 }, { x: 10, y: 4 }, { x: 10, y: -2 }, { x: 0, y: 0 }];
    const rail = L.measured(zigzag); near(rail.total, L.length(zigzag), 'total'); assert.strictEqual(rail.points, zigzag);
    for (let along = -5; along <= rail.total + 5; along += 0.37) {
      [false, true].forEach((loop) => {
        const expected = L.at(zigzag, along, loop), actual = rail.at(along, loop);
        ['x', 'y', 'tx', 'ty'].forEach((field) => near(actual[field], expected[field], `${field} at ${along.toFixed(2)} loop=${loop}`));
      });
    }
    sameJson(rail.at(5), { x: 3, y: 4, tx: 0.6, ty: 0.8 }, 'exactly on a corner belongs to the segment that ends there');
    sameJson(L.measured([{ x: 2, y: 2 }]).at(9), { x: 2, y: 2, tx: 1, ty: 0 });
  });
  test('steward space: history caps its length and resets', () => {
    const history = Kit.history({ max: 3 }); assert.strictEqual(history.undo(), null); assert.strictEqual(history.redo(), null); assert.strictEqual(history.canUndo(), false);
    [1, 2, 3, 4, 5].forEach((value) => history.push({ value }));
    assert.strictEqual(history.undo().value, 4); assert.strictEqual(history.undo().value, 3); assert.strictEqual(history.undo(), null, 'only the newest three states are kept');
    const state = { deep: { value: 1 } }; history.reset(state); state.deep.value = 2; history.push(state);
    assert.strictEqual(history.undo().deep.value, 1, 'snapshots are copies'); history.reset(); assert.strictEqual(history.canRedo(), false); assert.strictEqual(history.length, -1);
  });

  test('steward loot: rng and spec algebra edges', () => {
    const rng = Kit.rng(5); assert.strictEqual(rng.seed, 5); assert.strictEqual(rng.int(3, 3), 3); assert.strictEqual(rng.pick([]), undefined); assert.strictEqual(rng.weighted([]), undefined);
    assert.strictEqual(rng.chance(0), false); assert.strictEqual(rng.chance(1), true); sameJson(Kit.rng(9).shuffle([1, 2, 3, 4, 5, 6]), Kit.rng(9).shuffle([1, 2, 3, 4, 5, 6]), 'same seed, same shuffle');
    for (let draw = 0; draw < 200; draw++) { const value = rng.range(2, 3); assert.ok(value >= 2 && value < 3); }
    assert.notStrictEqual(Kit.rng(1).fork().next(), Kit.rng(1).next(), 'a fork is its own stream'); assert.strictEqual(Kit.rng(1).fork().next(), Kit.rng(1).fork().next(), 'but a reproducible one');
    sameJson(Kit.stats.merge([]), {}); sameJson(Kit.stats.merge([{ a: { add: 1 } }, {}, { a: { mul: 3 }, b: { add: 2 } }]), { a: { add: 1, mul: 3 }, b: { add: 2, mul: 1 } });
    sameJson(Kit.stats.power({ a: { add: 4, mul: 1.5 } }, 0), { a: { add: 0, mul: 1 } }, 'strength 0 is neutral'); near(Kit.stats.power({ a: { mul: 0.5 } }, 2).a.mul, 0, 'penalties scale too');
  });
  test('steward loot: rolls with no affixes to give, no base to roll, and descriptions', () => {
    const rarities = [{ id: 'epic', weight: 1, affixes: 3, mult: 2 }]; const bases = [{ id: 'cap', name: 'Cap', slot: 'head' }];
    const plain = Kit.loot({ rarities, bases, rng: Kit.rng(1) }).roll();
    assert.strictEqual(plain.affixes.length, 0, 'an empty affix table gives none'); assert.strictEqual(plain.name, 'Cap'); sameJson(plain.mods, {}, 'a base without mods'); assert.strictEqual(plain.value, Math.round(10 * 1.15 * 2 * 2));
    const one = Kit.loot({ rarities, bases, affixes: [{ id: 'swift', prefix: 'Swift', mods: { speed: { mul: 1.1 } } }], rng: Kit.rng(1) }).roll();
    sameJson(one.affixes, ['swift'], 'affixes never repeat, so three wanted and one available is one'); assert.strictEqual(one.name, 'Swift Cap');
    const loot = Kit.loot({ rarities, bases, rng: Kit.rng(1) });
    assert.throws(() => loot.roll({ slot: 'feet' }), /no base item for slot "feet"/); assert.throws(() => loot.roll({ rarity: 'mythic' }), /no row "mythic"/);
    assert.throws(() => Kit.loot({ rarities, bases: [{ id: 'late', name: 'Late', slot: 'head', from: 50 }] }).roll({ level: 1 }), /no base item/);
    sameJson(loot.describe({ mods: { hp: { add: -2.26, mul: 1 }, speed: { add: 0, mul: 0.9 }, luck: { add: 0, mul: 1 } } }, { hp: 'Health' }), ['-2.3 Health', '-10% speed'], 'signs, rounding and neutral mods');
    sameJson(loot.describe({ mods: {} }), []);
  });
  test('steward loot: inventory when full, empty or misused', () => {
    assert.throws(() => Kit.inventory(), /slots/);
    const stats = Kit.stats({ power: 1 }); const none = Kit.inventory({ slots: ['hand'], size: 0 });
    assert.strictEqual(none.full(), true); assert.strictEqual(none.add({ uid: 'a', slot: 'hand', mods: {} }), false, 'a bag of size 0 takes nothing'); sameJson(none.compare({ slot: 'hand', mods: {} }, ['power']), {}, 'no stats, nothing to compare');
    const inventory = Kit.inventory({ slots: ['hand'], stats, size: 1 }); let changes = 0; inventory.on(() => changes++);
    const sword = { uid: 's', slot: 'hand', mods: { power: { add: 2 } } }, club = { uid: 'c', slot: 'hand', mods: { power: { add: 1 } } };
    assert.strictEqual(inventory.remove('ghost'), null); assert.strictEqual(inventory.equip('ghost'), false); assert.strictEqual(inventory.unequip('hand'), false, 'nothing worn'); assert.strictEqual(changes, 0, 'failed actions notify nobody');
    inventory.add(sword); inventory.equip('s'); inventory.add(club); assert.strictEqual(inventory.full(), true);
    assert.strictEqual(inventory.unequip('hand'), false, 'no room in the bag'); near(stats.get('power'), 3, 'still equipped');
    assert.strictEqual(inventory.equip('c'), true, 'a swap works with a full bag'); assert.strictEqual(inventory.bag[0].uid, 's'); near(stats.get('power'), 2);
    sameJson(inventory.compare(club, ['power']), {}, 'comparing with the worn item changes nothing'); assert.strictEqual(inventory.remove('s'), sword);
    inventory.clear(); assert.strictEqual(inventory.equipped('hand'), null); near(stats.get('power'), 1, 'clear removes the mods'); assert.strictEqual(inventory.bag.length, 0);
  });

  test('steward net: the version rule orders by counter, then by peer id', () => {
    const { newer } = Kit.net;
    assert.strictEqual(newer([1, 'a'], undefined), true, 'anything beats nothing'); assert.strictEqual(newer([2, 'a'], [1, 'z']), true, 'higher counter wins whatever the peer');
    assert.strictEqual(newer([1, 'z'], [2, 'a']), false); assert.strictEqual(newer([3, 'b'], [3, 'a']), true, 'equal counters: higher peer id wins');
    assert.strictEqual(newer([3, 'a'], [3, 'b']), false); assert.strictEqual(newer([3, 'a'], [3, 'a']), false, 'the same version is not newer (no echo loops)');
  });
  test('steward net: the outbox coalesces sets by key in O(1), keeps events, and sends oldest first', () => {
    const transport = recordingTransport(); const net = Kit.net.session(transport, { rate: 1 });
    // The hello sent on opening used the whole budget of 1, so everything below queues until tick() refills it.
    net.set('a', 1); net.set('b', 1); net.emit('roll', 'x'); net.set('a', 2); net.emit('roll', 'y'); net.set('a', 3);
    for (let ticks = 0; ticks < 10; ticks++) net.tick(1);
    assert.strictEqual(transport.sent.map(describeSent).join(), 'hello,b=1,ev:x,ev:y,a=3', 'stale sets of "a" are dropped and the newest takes the back of the queue');
    assert.strictEqual(net.get('a'), 3, 'local state was never behind');
    for (let write = 0; write < 500; write++) net.set('k' + (write % 5), write);
    for (let ticks = 0; ticks < 10; ticks++) net.tick(1);
    assert.strictEqual(describeSent(transport.sent[5]), 'k0=0', 'the idle ticks refilled the budget, so the first write went straight out');
    assert.strictEqual(transport.sent.length, 11, 'the other 499 writes to 5 keys cost 5 sends'); assert.strictEqual(describeSent(transport.sent[10]), 'k4=499');
    net.tick(1); net.set('now', 1); assert.strictEqual(describeSent(transport.sent[11]), 'now=1', 'with budget in hand an urgent message goes straight out');
    net.close(); net.set('late', 1); net.tick(5); assert.strictEqual(transport.sent.length, 12, 'a closed session sends nothing');
  });
  test('steward net: deletes leave a tombstone that beats an older set', () => {
    const hub = Kit.net.loopback(); const a = Kit.net.session(hub.join('a')), b = Kit.net.session(hub.join('b'));
    const heard = []; b.on('', (key, value) => heard.push(`${key}:${value}`));
    a.set('door', 'open'); drain(a, b); a.delete('door'); drain(a, b);
    assert.strictEqual(b.get('door'), undefined); assert.strictEqual(b.has('door'), false); sameJson(b.keys(), []); sameJson(b.all(), []); assert.strictEqual(heard.join(), 'door:open,door:undefined');
    b.patch('stats', { hp: 3 }); b.patch('stats', { mp: 1 }); drain(a, b); sameJson(a.get('stats'), { hp: 3, mp: 1 }, 'patch merges into the current value');
    assert.strictEqual(a.get('never'), undefined); assert.strictEqual(typeof a.onPeers(() => {}), 'function', 'onPeers always returns an unsubscribe');
  });
}
// ---- core: registration checks, development warnings, headless handles (kit/core.js) ----
test('register: checkGame names the cause and the fix; register throws on errors and warns on a missing theme', () => {
  const create = () => ({ update() {} });
  const known = { games: [{ id: 'taken', name: 'Taken' }], skins: ['glass', 'neon'] };
  // Compared as JSON: the result's arrays come from the sandbox's realm, which deepStrictEqual treats as a different type.
  assert.strictEqual(JSON.stringify(Kit.checkGame({ id: 'fresh', name: 'Fresh', theme: { skin: 'neon' }, create }, known)), '{"errors":[],"warnings":[]}', 'control: a good definition is clean');
  const problemsOf = (definition) => Kit.checkGame(definition, known).errors.join(' ');
  assert.match(problemsOf({ name: 'No id', theme: {}, create }), /`id` is missing/);
  assert.match(problemsOf({ id: 'Sky Stack', theme: {}, create }), /id "Sky Stack" must be lowercase/);
  assert.match(problemsOf({ id: 'taken', theme: {}, create }), /id "taken" is already registered by "Taken"/);
  assert.match(problemsOf({ id: 'fresh', theme: {}, create: 5 }), /`create` must be a function .* but got number/);
  assert.match(problemsOf({ id: 'fresh', theme: { skin: 'chrome' }, create }), /theme.skin "chrome" is not a skin. Use one of: glass, neon/);
  assert.match(problemsOf(null), /expected a definition object .* but got null/);
  assert.strictEqual(Kit.checkGame({ id: 'fresh', name: 'Fresh', theme: { skin: 'chrome' }, create }, { games: [], skins: null }).errors.length, 0, 'without kit/theme.js the skin is not checked');
  assert.match(Kit.checkGame({ id: 'fresh', name: 'Fresh', create }, known).warnings.join(' '), /game "fresh" has no `theme`/);
  const countBefore = Kit.games.length;
  assert.throws(() => Kit.register({ id: 'no-create' }), /Kit.register: `create` must be a function/);
  assert.strictEqual(Kit.games.length, countBefore, 'a rejected game is not added');
  assert.strictEqual(Kit.register({ id: 'checked-game', name: 'Checked', theme: {}, create }), countBefore + 1);
  assert.throws(() => Kit.register({ id: 'checked-game', name: 'Again', theme: {}, create }), /already registered by "Checked"/);
});
test('register: a workbench screen is registered and reachable by id but never listed for players', () => {
  const create = () => ({ update() {} });
  assert.match(Kit.checkGame({ id: 'odd', name: 'Odd', theme: {}, kind: 'demo', create }, { games: [], skins: null }).errors.join(' '), /kind "demo" is not a kind of screen. Use one of: game, maker, workbench/);
  Kit.register({ id: 'kind-bench', name: 'Bench', theme: {}, kind: 'workbench', order: 5, create });
  Kit.register({ id: 'kind-maker', name: 'Maker', theme: {}, kind: 'maker', order: 4, create });
  Kit.register({ id: 'kind-game', name: 'Game', theme: {}, order: 3, create });
  const idsOf = (screens) => screens.map((screen) => screen.id).filter((id) => id.startsWith('kind-')).join();
  assert.strictEqual(idsOf(Kit.listed({ workbench: false })), 'kind-game,kind-maker', 'games and makers, in menu order');
  assert.strictEqual(idsOf(Kit.listed({ workbench: true })), 'kind-game,kind-maker,kind-bench', 'asked for, workbenches are listed too');
  assert.ok(Kit.games.some((screen) => screen.id === 'kind-bench'), 'control: the workbench is still registered, so tools can open it by id');
});
test('development aids: warnings only in development, once each; expectType names the call and an example', () => {
  const printed = [];
  const realConsole = sandbox.console;
  sandbox.console = { warn: (line) => printed.push(line) };
  try {
    sandbox.KIT_DEV = false;
    assert.strictEqual(Kit.isDevelopment(), false);
    assert.strictEqual(Kit.warn('quiet in the published page'), false);
    assert.strictEqual(printed.length, 0, 'nothing is printed for players');
    sandbox.KIT_DEV = true;
    assert.strictEqual(Kit.warn('said once'), true);
    assert.strictEqual(Kit.warn('said once'), false, 'a repeat is dropped');
    assert.deepStrictEqual(printed, ['[kit] said once']);
    assert.strictEqual(Kit.expectType('ui.stat(label)', 'Coins', 'string', "ui.stat('Coins', 0)"), true);
    assert.strictEqual(Kit.expectType('ui.progress(label)', undefined, 'string|undefined', "ui.progress('XP')"), true, 'optional arguments may be undefined');
    assert.strictEqual(Kit.expectType('ui.stat(label)', 5, 'string', "ui.stat('Coins', 0)"), false);
    assert.strictEqual(printed[1], "[kit] ui.stat(label) expects string but got number (5). Example: ui.stat('Coins', 0)");
    Kit.expectType('ui.actions(list)', null, 'array', 'ui.actions([])'); Kit.expectType('ctx.after(seconds)', NaN, 'number', 'ctx.after(2, run)');
    assert.match(printed[2], /expects array but got null/); assert.match(printed[3], /expects number but got NaN/);
    delete sandbox.KIT_DEV;
    assert.strictEqual(Kit.isDevelopment(), false, 'with no location (node) and no override, it is not development');
    sandbox.location = { hostname: '127.0.0.1' };
    assert.strictEqual(Kit.isDevelopment(), true, 'the local test server counts as development');
    sandbox.location = { hostname: 'published.example' };
    assert.strictEqual(Kit.isDevelopment(), false);
  } finally {
    sandbox.console = realConsole;
    delete sandbox.location; delete sandbox.KIT_DEV;
    Kit.warnings.length = 0;
  }
});
test('headlessOf: `headless` is the standard name; the older `model` and `lab` still work', () => {
  const rules = { createRound: () => ({}) };
  assert.strictEqual(Kit.headlessOf({ id: 'a', headless: rules }), rules);
  assert.strictEqual(Kit.headlessOf({ id: 'b', model: rules }), rules);
  assert.strictEqual(Kit.headlessOf({ id: 'c', lab: rules }), rules);
  assert.strictEqual(Kit.headlessOf({ id: 'd', headless: rules, model: { other: true } }), rules, 'headless wins when both are present');
  assert.strictEqual(Kit.headlessOf({ id: 'e' }), null);
  assert.strictEqual(Kit.headlessOf('no-such-game'), null);
});
// ---- Kit.wallet multi-currency prices and the Core Miner rules (games/miner-rules.js) ------------------------------------
test('wallet.spendAll pays a multi-currency price all or nothing', () => {
  const wallet = Kit.wallet({ copper: 6, silver: 1 });
  assert.strictEqual(wallet.canAll({ copper: 6, silver: 2 }), false); assert.strictEqual(wallet.spendAll({ copper: 6, silver: 2 }), false, 'one part short refuses the whole price');
  assert.strictEqual(wallet.get('copper'), 6, 'nothing was taken on refusal'); assert.strictEqual(wallet.spendAll({ gold: 1 }), false, 'a currency never held counts as 0');
  assert.strictEqual(wallet.spendAll({ copper: 6, silver: 1 }), true, 'exact balances are enough'); assert.strictEqual(wallet.get('copper') + wallet.get('silver'), 0);
  assert.strictEqual(wallet.spendAll({}), true, 'an empty price is free');
});
{
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'games', 'miner-rules.js'), 'utf8'), sandbox, { filename: 'miner-rules.js' });
  const RULES = sandbox.CORE_MINER_RULES;
  const shaft = (id) => RULES.SHAFTS.byId(id);
  test('miner: ore tiers rotate through what has been found; cores and debut depths are the newest tier', () => {
    assert.deepStrictEqual([1, 2, 3].map((depth) => RULES.tierAt(depth).id), ['copper', 'copper', 'copper']);
    assert.strictEqual(RULES.tierAt(4).id, 'silver', 'debut depth'); assert.strictEqual(RULES.tierAt(5).id, 'silver', 'core is the newest tier');
    assert.strictEqual(RULES.tierAt(7).id, 'gold', 'debut wins over the rotation'); assert.strictEqual(RULES.tierAt(8).id, 'silver', 'rotation: (8 - 1) % 3 = 1');
    const deep = Array.from({ length: 30 }, (unused, index) => RULES.tierAt(40 + index).id);
    RULES.ORE_TIERS.forEach((tier) => assert.ok(deep.includes(tier.id), tier.id + ' still turns up at depth 40-69, so the forge never runs dry'));
    assert.strictEqual(RULES.oreSpecAt(1).isNewTier, false, 'the first ore is not announced'); assert.strictEqual(RULES.oreSpecAt(4).isNewTier, true); assert.strictEqual(RULES.oreSpecAt(8).isNewTier, false);
  });
  test('miner: ore HP and value follow depth, cores, the shaft and the core-HP stat', () => {
    const plain = RULES.oreSpecAt(4), core = RULES.oreSpecAt(5);
    assert.strictEqual(RULES.oreSpecAt(1).hp, 10); assert.strictEqual(plain.hp, Math.ceil(10 * 1.6 ** 3)); assert.strictEqual(core.hp, Math.ceil(10 * 1.6 ** 4 * RULES.CORE.hpTimes)); assert.strictEqual(core.isCore, true);
    assert.strictEqual(RULES.oreSpecAt(4, { shaft: shaft('rich') }).hp, Math.ceil(plain.hp * 1.6 - 1e-9), 'shaft HP multiplier');
    assert.strictEqual(RULES.oreSpecAt(4, { coreHp: 0.5 }).hp, plain.hp, 'core HP stat leaves ordinary ores alone'); assert.strictEqual(RULES.oreSpecAt(5, { coreHp: 0.5 }).hp, Math.ceil(10 * 1.6 ** 4 * RULES.CORE.hpTimes * 0.5));
    const paid = RULES.payoutFor(core, shaft('ironstone'), { value: 2, chunks: 1 });
    assert.strictEqual(paid.coins, core.value * 2); assert.strictEqual(paid.chunks, RULES.CORE.chunks * 2, 'ironstone doubles chunks');
    assert.strictEqual(RULES.crackPayout(95), 10, 'a crack pays a tenth, rounded up');
  });
  test('miner: crack stages open at quarters, never close and never on the killing blow', () => {
    assert.deepStrictEqual([1, 0.76, 0.75, 0.5, 0.26, 0.25, 0.01].map(RULES.crackStageAt), [0, 0, 1, 2, 2, 3, 3]);
    let ore = RULES.newOre(RULES.oreSpecAt(6));
    ore = RULES.damageOre(ore, ore.maxHp * 0.6); assert.strictEqual(ore.crackStage, 2);
    ore = RULES.regrowOre(ore, 1000, RULES.biomeAt(25)); assert.strictEqual(ore.hp, ore.maxHp, 'regrowth stops at full'); assert.strictEqual(ore.crackStage, 2, 'regrowth does not close a fissure');
    assert.strictEqual(RULES.regrowOre(ore, 5, RULES.biomeAt(1)), ore, 'no regrowth in the first biome');
    assert.strictEqual(RULES.damageOre(ore, ore.maxHp * 2).crackStage, 2, 'the killing blow opens no stage');
  });
  test('miner: heat builds on quick taps, overheats at the top, vents, and obeys the shaft and biome', () => {
    const rule = RULES.heatRuleFor(shaft('main'), RULES.biomeAt(1));
    let streak = RULES.restingStreak(rule);
    streak = RULES.extendStreak(streak, 99, rule, 2); assert.strictEqual(streak.heat, 0, 'a late tap adds no heat'); assert.strictEqual(streak.combo, 0);
    streak = RULES.extendStreak(streak, 0.1, rule, 2); near(streak.heat, RULES.HEAT.perTap, 'a quick tap adds heat'); assert.strictEqual(streak.combo, 1);
    const hot = RULES.extendStreak({ combo: 9, heat: 1 - RULES.HEAT.perTap / 2, ventLeft: 0 }, 0.1, rule, 2);
    assert.strictEqual(hot.didOverheat, true); assert.strictEqual(hot.heat, 0); assert.strictEqual(hot.ventLeft, 2); assert.strictEqual(hot.combo, 0);
    const cooled = RULES.coolStreak(hot, 0.5, rule); near(cooled.ventLeft, 1.5, 'vent runs down'); assert.strictEqual(RULES.coolStreak(hot, 9, rule).ventLeft, 0);
    const magma = RULES.heatRuleFor(shaft('main'), RULES.biomeAt(45)); assert.strictEqual(RULES.coolStreak({ combo: 0, heat: 0.9, ventLeft: 0 }, 99, magma).heat, magma.floor, 'magma never cools below its floor'); assert.ok(magma.floor > 0);
    assert.strictEqual(RULES.heatRuleFor(shaft('gas'), RULES.biomeAt(1)).perTap, rule.perTap * 2, 'gas pocket doubles heat');
    const flooded = RULES.heatRuleFor(shaft('flooded'), RULES.biomeAt(45)); assert.strictEqual(flooded.perTap, 0); assert.strictEqual(flooded.floor, 0, 'a flooded drift drowns even magma warmth');
  });
  test('miner: strike damage multiplies heat, crit, weak point and shaft; a venting pick ignores heat', () => {
    const power = { damage: 10, critMult: 4, weakMult: 2.5, heatBonus: 0.6 };
    const strike = (patch) => ({ heat: 0, isVenting: false, isCrit: false, isWeak: false, ...patch });
    near(RULES.strikeDamage(power, strike({}), shaft('main')), 10, 'plain'); near(RULES.strikeDamage(power, strike({ heat: 1 }), shaft('main')), 16, 'full heat');
    near(RULES.strikeDamage(power, strike({ isCrit: true, isWeak: true }), shaft('main')), 100, 'crit x weak'); near(RULES.strikeDamage(power, strike({ isWeak: true }), shaft('gallery')), 50, 'gallery doubles weak hits');
    near(RULES.strikeDamage(power, strike({ heat: 1, isVenting: true }), shaft('main')), 10 * RULES.HEAT.ventDamage, 'venting: feeble and no heat bonus'); near(RULES.strikeDamage(power, strike({}), shaft('ironstone')), 6, 'ironstone blunts taps');
    near(RULES.drillDps(10, shaft('ironstone'), RULES.biomeAt(45)), 10 * 1.5 * 0.75, 'drills: shaft x biome');
  });
  test('miner: shards, head-start coins, biomes and shaft offers', () => {
    assert.strictEqual(RULES.shardsFor(RULES.PRESTIGE.minDepth - 1, 1), 0); assert.strictEqual(RULES.shardsFor(RULES.PRESTIGE.minDepth, 1), 1); assert.strictEqual(RULES.shardsFor(24, 1), 5); assert.strictEqual(RULES.shardsFor(24, 2), 10);
    assert.strictEqual(RULES.headStartCoins(1), 0); assert.strictEqual(RULES.headStartCoins(3), Math.floor(0.6 * (12 + 12 * 1.42)));
    assert.deepStrictEqual([1, 20, 21, 40, 41, 99].map((depth) => RULES.biomeAt(depth).id), ['timber', 'timber', 'hollows', 'hollows', 'magma', 'magma']);
    const offers = RULES.offerShafts(3, Kit.rng(5).next); assert.strictEqual(offers.length, 3); assert.strictEqual(new Set(offers.map((row) => row.id)).size, 3, 'offers are distinct');
  });
  test('miner model: a core forks the shaft, gear forms sets, a collapse resets the run and keeps the long arc', () => {
    const save = mem(); const model = RULES.createModel({ save, random: Kit.rng(3).next });
    for (let depth = 1; depth < 5; depth++) assert.strictEqual(model.breakOre(model.spec()).fork, null, 'no fork after an ordinary ore');
    const core = model.spec(); const result = model.breakOre(core);
    assert.strictEqual(result.fork.length, 2); assert.strictEqual(model.run.depth, 6); assert.throws(() => model.chooseShaft('nope'), /not on offer/);
    model.chooseShaft(result.fork[0].id); assert.strictEqual(model.shaft().id, result.fork[0].id); assert.throws(() => model.chooseShaft(result.fork[0].id), /no fork/);
    assert.ok(model.wallet.get('copper') >= 3 && model.wallet.get('silver') >= 3, 'ores dropped chunks of their tier');
    model.wallet.add(20, 'copper'); model.wallet.add(20, 'silver');
    assert.strictEqual(model.gear.craft('bronze-head'), true); assert.strictEqual(model.gear.craft('bronze-head'), false, 'a piece is forged once'); near(model.stats.get('damage'), 1.4, 'worn gear feeds stats');
    assert.strictEqual(model.gear.craft('rivet'), true); assert.strictEqual(model.synergies.active().map((row) => row.id).join(), 'sparks', 'two spark tags form the set'); near(model.stats.get('critMult'), 6, 'set bonus');
    assert.strictEqual(model.collapse(), 0, 'too shallow to collapse'); assert.strictEqual(model.run.depth, 6);
    model.upgrades.grant('pick'); model.wallet.add(500);
    while (model.run.depth < 14) { const outcome = model.breakOre(model.spec()); if (outcome.fork) model.chooseShaft(outcome.fork[0].id); }
    const shards = model.shardsOnCollapse(); assert.strictEqual(shards, 1); assert.strictEqual(model.collapse(), shards);
    assert.strictEqual(model.run.depth, 1); assert.strictEqual(model.shaft().id, 'main'); assert.strictEqual(model.wallet.get(), 0, 'coins reset'); assert.strictEqual(model.upgrades.level('pick'), 0, 'coin upgrades reset');
    assert.strictEqual(model.wallet.get('shards'), 1); assert.ok(model.gear.isOwned('bronze-head'), 'gear is kept'); near(model.stats.get('critMult'), 6, 'the set is still worn');
    assert.ok(model.relics().some((relic) => relic.id === 'map'), 'the first collapse unlocks its relic'); assert.strictEqual(Math.round(model.stats.get('shaftOffers')), 3, 'and the relic changes a rule');
    const reloaded = RULES.createModel({ save }); assert.strictEqual(reloaded.run.depth, 1); assert.ok(reloaded.gear.isOwned('rivet')); near(reloaded.stats.get('critMult'), 6, 'sets and relics are restored from the save'); assert.strictEqual(Math.round(reloaded.stats.get('shaftOffers')), 3);
  });
}
// ---- Tower Smash rules and simulation (games/sling-data.js, games/sling-sim.js; the simulation runs on the real cannon.js) ----
if (!Kit.profile) loadKitFile('kit/meta.js');
['games/sling-data.js', 'games/sling-sim.js'].forEach(loadKitFile);
test('sling: levels are repeatable, playable with the cheapest loadout, and stay on the platform', () => {
  const data = sandbox.TOWER_SMASH_DATA;
  const campaign = data.WORLDS.filter((world) => !world.isEndless).flatMap((world) => Array.from({ length: world.levels }, (_, index) => data.levelAt(world.id, index)));
  assert.strictEqual(campaign.length, 18);
  campaign.concat([data.levelAt('skyline', 0), data.levelAt('skyline', 40), data.dailyChallenge(20000).level]).forEach((level) => {
    if (level.worldId !== 'daily') assert.strictEqual(JSON.stringify(data.levelAt(level.worldId, level.index).blocks), JSON.stringify(level.blocks), level.key + ' regenerates identically');
    assert.ok(level.blocks.some((block) => data.MATERIALS.byId(block.materialId).isTarget), level.key + ' has a target');
    assert.ok(level.shots >= 2 && level.shots <= 5 && level.budget >= level.shots, level.key + ' affords one heavy ball per shot');
    assert.ok(level.blocks.every((block) => Math.abs(block.x) + block.size[0] / 2 <= data.WORLD.platform.halfWidth + 1e-9), level.key + ' fits the platform');
  });
  assert.strictEqual(JSON.stringify(data.dailyChallenge(20000)), JSON.stringify(data.dailyChallenge(20000)), 'the daily tower is the same for everyone');
  assert.notStrictEqual(JSON.stringify(data.dailyChallenge(20000).level.blocks), JSON.stringify(data.dailyChallenge(20001).level.blocks), 'and changes with the day');
});
test('sling: rating rises with height, crystal, stone and wind, falls with kegs, and never drops below one', () => {
  const { rateLevel } = sandbox.TOWER_SMASH_DATA;
  const block = (materialId, y = 0.4) => ({ x: 0, y, z: 0, size: [0.8, 0.8, 0.8], materialId });
  const base = rateLevel({ blocks: [block('gem')] });
  assert.ok(rateLevel({ blocks: [block('gem', 4)] }) > base, 'higher target');
  assert.ok(rateLevel({ blocks: [block('crystal')] }) > base, 'crystal');
  assert.ok(rateLevel({ blocks: [block('gem'), block('stone')] }) > base, 'stone');
  assert.ok(rateLevel({ blocks: [block('gem')], windX: -5 }) > base, 'wind in either direction');
  assert.ok(rateLevel({ blocks: [block('gem', 4), block('keg')] }) < rateLevel({ blocks: [block('gem', 4)] }), 'a keg is help');
  near(rateLevel({ blocks: [block('gem'), block('keg'), block('keg'), block('keg')] }), 1, 'floor of one');
});
test('sling: stars need a clear; the spare-shot and chain stars sit exactly on their thresholds', () => {
  const { rateResult } = sandbox.TOWER_SMASH_DATA, level = { chainPar: 3 };
  assert.strictEqual(rateResult({ cleared: false, shotsLeft: 2, bestChain: 9, score: 0 }, level).stars, 0, 'no clear, no stars');
  assert.strictEqual(rateResult({ cleared: true, shotsLeft: 0, bestChain: 2, score: 0 }, level).stars, 1);
  assert.strictEqual(rateResult({ cleared: true, shotsLeft: 1, bestChain: 2, score: 0 }, level).stars, 2);
  assert.strictEqual(rateResult({ cleared: true, shotsLeft: 0, bestChain: 3, score: 0 }, level).stars, 2, 'chain star without the spare star');
  assert.strictEqual(rateResult({ cleared: true, shotsLeft: 1, bestChain: 3, score: 0 }, level).rules.map((rule) => rule.isMet).join(), 'true,true,true');
});
test('sling: progress keeps best stars, unlocks on thresholds, ignores the daily tower and always has a next level', () => {
  const data = sandbox.TOWER_SMASH_DATA, progress = data.createProgress({ save: mem() });
  const win = (stars) => ({ cleared: true, shotsLeft: stars >= 2 ? 1 : 0, bestChain: stars >= 3 ? 99 : 0, score: 1000 });
  assert.strictEqual(progress.ownedBalls().map((ball) => ball.id).join(), 'heavy');
  assert.strictEqual(progress.isLevelOpen('toybox', 1), false, 'level 2 is closed until level 1 is cleared');
  const first = progress.recordResult(data.levelAt('toybox', 0), win(2));
  assert.strictEqual(first.newStars, 2); assert.strictEqual(first.shards, 10 + 2 * 6); assert.ok(first.unlocked.includes('New ball: Splitter'));
  assert.strictEqual(progress.recordResult(data.levelAt('toybox', 0), win(1)).newStars, 0); assert.strictEqual(progress.totalStars(), 2, 'a worse replay keeps the best');
  assert.strictEqual(progress.recordResult(data.levelAt('toybox', 0), { cleared: false, shotsLeft: 0, bestChain: 0, score: 0 }).shards, 0, 'a failure pays nothing');
  assert.strictEqual(JSON.stringify(progress.nextLevel()), JSON.stringify({ worldId: 'toybox', index: 1 }));
  progress.recordResult(data.dailyChallenge(1).level, win(3));
  assert.strictEqual(progress.totalStars(), 2, 'daily stars do not count');
  for (let index = 1; index < 6; index++) progress.recordResult(data.levelAt('toybox', index), win(1));
  assert.strictEqual(progress.totalStars(), 7); assert.strictEqual(progress.isWorldOpen(data.WORLDS.byId('quarry')), false, 'needs 9');
  assert.strictEqual(JSON.stringify(progress.nextLevel()), JSON.stringify({ worldId: 'toybox', index: 1 }), 'stuck behind a gate: replay the weakest level');
  progress.recordResult(data.levelAt('toybox', 1), win(3));
  assert.strictEqual(progress.isWorldOpen(data.WORLDS.byId('quarry')), true); assert.strictEqual(progress.nextLevel().worldId, 'quarry');
  assert.strictEqual(progress.budgetFor({ budget: 5 }), 5); progress.wallet.add(500, 'shards'); progress.upgrades.buy('pouch');
  assert.strictEqual(progress.budgetFor({ budget: 5 }), 6, 'the pouch upgrade adds a loadout point');
});
test('sling sim: same seed and aim give the same rubble; the preview ends where the ball first hits, wind included', () => {
  const data = sandbox.TOWER_SMASH_DATA, sim = sandbox.TOWER_SMASH_SIM, heavy = data.BALLS.byId('heavy');
  const run = (level, aim) => {
    const world = sim.createSim({ level, rng: Kit.rng(5) });
    let firstImpact = null;
    world.on('firstImpact', ({ point }) => (firstImpact = firstImpact || point));
    const predicted = world.predict(heavy, aim).end;
    world.launch(heavy, aim);
    for (let frame = 0; frame < 600 && (world.isShotLive() || !world.isCalm()); frame++) world.step(1 / 60);
    return { rubble: JSON.stringify(world.snapshot()), firstImpact, predicted, targets: world.targetsLeft() };
  };
  const wall = data.levelAt('toybox', 0), aim = data.aimFromPull(0.62, -0.25);
  assert.strictEqual(run(wall, aim).rubble, run(wall, aim).rubble, 'repeatable');
  [[wall, aim], [data.levelAt('ridge', 0), data.aimFromPull(0.7, -0.3)], [{ ...wall, windX: -6 }, data.aimFromPull(0.55, 0.2)]].forEach(([level, shot]) => {
    const { firstImpact, predicted } = run(level, shot);
    assert.ok(firstImpact, 'the shot hit something');
    const miss = Math.hypot(firstImpact.x - predicted.x, firstImpact.y - predicted.y, firstImpact.z - predicted.z);
    assert.ok(miss < 0.2, `preview within a fifth of a metre of the first contact (wind ${level.windX}): ${miss.toFixed(3)}`);
  });
});
test('sling sim: blasts chain through kegs, stone feels a third of the push, crystal cannot be blasted, taps need their upgrade', () => {
  const data = sandbox.TOWER_SMASH_DATA, sim = sandbox.TOWER_SMASH_SIM;
  const cube = (x, y, materialId) => ({ x, y, z: 0, size: [0.8, 0.8, 0.8], materialId });
  const level = { ...data.levelAt('toybox', 0), windX: 0, blocks: [cube(0, 1.2, 'gem'), cube(0, 0.4, 'brick'), cube(-1.3, 0.4, 'brick'), cube(1.3, 0.4, 'stone'), cube(-1.3, 1.201, 'crystal'), cube(1.3, 1.201, 'keg')] };
  const world = sim.createSim({ level, rng: Kit.rng(3) });
  const speeds = {}, broken = [];
  world.on('blast', () => world.state.blocks.forEach((block) => (speeds[block.index] = speeds[block.index] === undefined ? block.body.velocity.length() : speeds[block.index])));
  world.on('break', ({ block, chain }) => broken.push(block.material.id + chain));
  const bomb = data.BALLS.byId('bomb');
  // Find an aim whose preview ends on the gem, the way a player would.
  const aim = Array.from({ length: 80 }, (_, step) => data.aimFromPull(0.2 + step * 0.01, 0)).find((candidate) => Math.abs(world.predict(bomb, candidate).end.y - 2.0) < 0.25);
  assert.ok(aim, 'an aim reaches the gem');
  world.launch(bomb, aim);
  for (let frame = 0; frame < 240; frame++) world.step(1 / 60);
  assert.strictEqual(broken.slice(0, 2).join(), 'gem1,keg2', 'the gem breaks at once, the keg a fuse later, each extending the chain');
  assert.ok(!broken.some((entry) => entry.startsWith('crystal1')) && !broken.slice(0, 2).some((entry) => entry.startsWith('crystal')), 'the blast itself never breaks crystal');
  assert.ok(speeds[2] > 0 && speeds[3] > 0 && speeds[3] < speeds[2] * 0.5, `stone (${speeds[3].toFixed(2)}) is pushed far less than brick (${speeds[2].toFixed(2)}) at the same distance`);
  const tapWith = (stats) => {
    const flight = sim.createSim({ level, stat: (name) => ({ ...data.STATS_BASE, ...stats })[name] });
    flight.launch(data.BALLS.byId('heavy'), data.aimFromPull(0.9, 0));
    for (let frame = 0; frame < 10; frame++) flight.step(1 / 60);
    return { didTap: flight.tap(), speedY: flight.state.balls[0].body.velocity.y, tappedTwice: flight.tap() };
  };
  assert.strictEqual(tapWith({}).didTap, false, 'no slam without the upgrade');
  const slammed = tapWith({ slam: 1 });
  assert.strictEqual(slammed.didTap, true); near(slammed.speedY, -data.BALLS.byId('heavy').slam.speed, 'dives straight down'); assert.strictEqual(slammed.tappedTwice, false, 'once per shot');
  const splitter = sim.createSim({ level: data.levelAt('toybox', 0), stat: (name) => ({ ...data.STATS_BASE, splitCount: 5 })[name] });
  splitter.launch(data.BALLS.byId('splitter'), data.aimFromPull(0.8, 0));
  for (let frame = 0; frame < 8; frame++) splitter.step(1 / 60);
  assert.strictEqual(splitter.tap(), true); assert.strictEqual(splitter.state.balls.length, 5, 'the cluster upgrade fans into five');
});

// ---- games/arena-*.js: Swarm Arena's pure rules (data, simulation, profile, bots) ---------------------------------
for (const file of ['games/arena-data.js', 'games/arena-sim.js', 'games/arena-bots.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), sandbox, { filename: file });
{
  const { data: arenaData, sim: arenaSim, meta: arenaMeta, bots: arenaBots } = sandbox.Arena;
  const still = { x: 0, y: 0, dash: false };
  const FRAME = 1 / 60;
  /** A run with the opening swarm removed, so a test places exactly the enemies it is about. */
  const emptyRun = (options) => { const run = arenaSim.createRun(options); run.world.enemies.length = 0; return run; };
  const enemyAt = (run, typeId, x, z, options) => arenaSim.spawnEnemy(run, arenaData.ENEMIES.byId(typeId), x, z, options);
  test('arena: experience crosses several levels at each level\'s own price', () => {
    const price = arenaData.XP_TO_NEXT_LEVEL;
    const result = arenaSim.addExperience(1, 0, price(1) + price(2) + 1);
    assert.strictEqual(result.level, 3); assert.strictEqual(result.levelsGained, 2); near(result.xp, 1, 'remainder is banked');
    assert.strictEqual(arenaSim.addExperience(4, 0, price(4) - 0.01).levelsGained, 0, 'just short of the price is no level');
  });
  test('arena: the first hand holds a weapon, slots close doors, an evolution needs both parents maxed', () => {
    for (let i = 0; i < 30; i++) assert.ok(arenaSim.rollHand(arenaSim.createRun()).some((row) => row.kind === 'weapon'), 'first hand always has a weapon');
    const run = emptyRun();
    ['multi', 'pierce', 'blade'].forEach((id) => arenaSim.takeUpgrade(run, id));
    assert.strictEqual(run.upgrades.slotUse('weapon'), 3);
    const anvil = emptyRun({ shipId: 'anvil', unlocked: ['anvil', 'pulse'] });
    arenaSim.takeUpgrade(anvil, 'multi');
    for (let i = 0; i < 40; i++) assert.ok(!arenaSim.rollHand(anvil).some((row) => row.kind === 'weapon' && anvil.upgrades.level(row.id) === 0), 'a ship with two weapon slots is never offered a third weapon');
    const offersStorm = () => { for (let i = 0; i < 40; i++) if (arenaSim.rollHand(run).some((row) => row.id === 'storm')) return true; return false; };
    arenaSim.takeUpgrade(run, 'multi'); arenaSim.takeUpgrade(run, 'multi');
    ['rate', 'rate'].forEach((id) => arenaSim.takeUpgrade(run, id));
    assert.strictEqual(offersStorm(), false, 'one parent short of max: no evolution');
    arenaSim.takeUpgrade(run, 'rate');
    assert.strictEqual(offersStorm(), true, 'both parents maxed: the evolution is offered');
    arenaSim.takeUpgrade(run, 'storm'); assert.strictEqual(run.world.build.rearFan, 1); assert.strictEqual(run.world.evolutions, 1);
  });
  test('arena: synergies switch on at their tag counts and feed the build; excluded rows are never offered', () => {
    const run = emptyRun({ unlocked: ['reactor', 'mines'] });
    const baseRate = run.world.build.fireRate;
    arenaSim.takeUpgrade(run, 'multi'); arenaSim.takeUpgrade(run, 'mines');
    assert.strictEqual(run.synergies.active().length, 0, 'two kinetic rows are not three');
    const { gained } = arenaSim.takeUpgrade(run, 'dmg');
    assert.strictEqual(gained.map((synergy) => synergy.id).join(), 'battery');
    near(run.world.build.fireRate, baseRate * 0.92 * 1.2, 'battery multiplies the fire rate that Heavy Rounds lowered');
    arenaSim.takeUpgrade(run, 'plating');
    for (let i = 0; i < 40; i++) assert.ok(!arenaSim.rollHand(run).some((row) => row.id === 'reactor'), 'Glass Reactor is excluded by Plating');
  });
  test('arena: frontal armour blunts plain shots but not piercing ones; an armour cap limits one hit', () => {
    const shootOnce = (pierce) => {
      const run = emptyRun();
      if (pierce) arenaSim.takeUpgrade(run, 'pierce');
      const bulwark = enemyAt(run, 'bulwark', 0, 4);
      const before = bulwark.hp;
      for (let i = 0; i < 40 && bulwark.hp === before; i++) arenaSim.step(run, FRAME, still);
      return { lost: before - bulwark.hp, damage: run.world.build.damage };
    };
    const plain = shootOnce(false), lance = shootOnce(true);
    near(plain.lost, plain.damage * arenaData.ENEMIES.byId('bulwark').frontArmor, 'a plain shot does a quarter');
    near(lance.lost, lance.damage, 'a piercing shot does full damage');
    const run = emptyRun();
    const armored = enemyAt(run, 'brute', 9, 9, { isElite: true, affixes: [arenaData.AFFIXES.byId('armored')] });
    const before = armored.hp;
    arenaSim.damageEnemy(run, armored, 50, 0, 0, {});
    near(before - armored.hp, arenaData.AFFIXES.byId('armored').armorCap, 'a 50 damage hit is capped');
  });
  test('arena: a dash is invulnerable, goes on cooldown, and a graze refunds it only when nothing hit', () => {
    const run = emptyRun();
    const { world } = run;
    enemyAt(run, 'grunt', 0, 0.5).age = 1; // on top of the hero and past its spawn grace
    arenaSim.step(run, FRAME, { x: 1, y: 0, dash: true });
    assert.strictEqual(world.hp, world.build.maxHp, 'no damage while dashing through');
    assert.ok(world.hero.dashCooldown > 2, 'cooldown started'); assert.ok(world.hero.x > 0.3, 'moved at dash speed');
    arenaSim.step(run, FRAME, { x: 1, y: 0, dash: true });
    assert.strictEqual(world.hero.dashId, 1, 'a second dash during the cooldown is refused');
    // Graze: an enemy held just outside touching range, then taken away, with the hero vulnerable throughout.
    const grazeRun = emptyRun();
    const passer = enemyAt(grazeRun, 'brute', 0, 0); passer.age = 1; passer.speed = 0;
    const reach = passer.size * arenaData.ENEMY.touchReachScale + arenaData.ENEMY.touchReachPadding;
    grazeRun.world.hero.dashCooldown = 2;
    passer.z = reach + 0.3; arenaSim.step(grazeRun, FRAME, still);
    passer.z = reach + 5; arenaSim.step(grazeRun, FRAME, still);
    assert.strictEqual(grazeRun.world.grazes, 1); assert.ok(grazeRun.world.hero.dashCooldown < 2 - 0.4, 'Dart refunds half a second');
    assert.strictEqual(grazeRun.world.hp, grazeRun.world.build.maxHp, 'a graze is not a hit');
    passer.z = reach + 5.1; arenaSim.step(grazeRun, FRAME, still);
    assert.strictEqual(grazeRun.world.grazes, 1, 'an enemy that stays away does not graze again');
  });
  test('arena: a blast hurts only inside its circle after its fuse; splitters split; killing every warden clears the run', () => {
    const run = emptyRun({ tierId: 'tier2' });
    const { world } = run;
    const volatile = enemyAt(run, 'grunt', 12, 0, { isElite: true, affixes: [arenaData.AFFIXES.byId('volatile')] });
    arenaSim.damageEnemy(run, volatile, 9999, 0, 0, {});
    assert.strictEqual(world.blasts.length, 1); assert.strictEqual(world.elites, 1); assert.strictEqual(world.rerolls, 1, 'an elite drops a reroll');
    world.blasts[0].x = 0; world.blasts[0].z = 30; // far from the hero
    for (let i = 0; i < 60; i++) arenaSim.step(run, FRAME, still);
    assert.strictEqual(world.blasts.length, 0, 'burst after its fuse'); assert.strictEqual(world.hp, world.build.maxHp, 'outside the circle: unhurt');
    world.enemies.length = 0;
    const splitter = enemyAt(run, 'splitter', 12, 12);
    arenaSim.damageEnemy(run, splitter, 9999, 0, 0, {});
    assert.strictEqual(world.enemies.filter((enemy) => enemy.type.id === 'mote').length, 2);
    const warden = enemyAt(run, 'warden', 14, 0); world.bossesAlive = 1;
    assert.strictEqual(warden.hp, arenaData.ENEMIES.byId('warden').hp * arenaData.TIERS.byId('tier2').hpScale, 'bosses scale with the tier, not with time');
    arenaSim.damageEnemy(run, warden, 99999, 0, 0, {});
    assert.strictEqual(world.outcome, 'cleared'); assert.strictEqual(arenaSim.summarize(run).isCleared, true);
  });
  test('arena: the profile unlocks mechanics from what runs did, gates tiers, and repairs a stale loadout', () => {
    const profile = arenaMeta.createProfile();
    assert.strictEqual(arenaMeta.validLoadout(profile, { shipId: 'anvil', arenaId: 'nowhere', tierId: 'tier3' }).shipId, 'dart', 'locked ship falls back');
    assert.strictEqual(arenaMeta.validLoadout(profile, { tierId: 'tier2' }).tierId, 'tier1', 'tier II is closed until tier I is cleared');
    const summary = { seconds: 80, kills: 99, elites: 0, bosses: 0, gems: 50, grazes: 0, evolutions: 0, level: 6, isCleared: false, tierRank: 1 };
    assert.strictEqual(arenaMeta.recordRun(profile, summary).unlocked.length, 0, '99 kills: nothing yet');
    assert.strictEqual(arenaMeta.recordRun(profile, { ...summary, kills: 1 }).unlocked.join(), 'pulse', 'the hundredth kill unlocks the Pulse Coil');
    const cleared = arenaMeta.recordRun(profile, { ...summary, bosses: 1, isCleared: true });
    assert.strictEqual(cleared.unlocked.join(), 'prism'); assert.strictEqual(arenaMeta.isTierOpen(profile, arenaData.TIERS.byId('tier2')), true);
    assert.strictEqual(arenaMeta.isTierOpen(profile, arenaData.TIERS.byId('tier3')), false);
    const run = arenaMeta.createRunFor(profile, { shipId: 'prism', tierId: 'tier2' });
    assert.strictEqual(run.ship.id, 'prism'); assert.strictEqual(run.upgrades.level('pierce'), 1, 'the Prism starts with Lance Rounds');
    assert.ok(run.upgrades.table.has('pulse') && !run.upgrades.table.has('mines'), 'the pool holds what is unlocked and only that');
    assert.strictEqual(run.upgrades.table.has('nova'), true, 'an evolution whose parents are both in the pool is in it too');
    assert.strictEqual(run.upgrades.table.has('cluster'), false, 'an evolution with a locked parent stays out of the pool');
  });
  test('arena: a bot run ends, and standing still does worse than evading', () => {
    const sandboxMath = vm.runInContext('Math', sandbox); // the kit reads the sandbox's own Math.random at call time
    const realRandom = sandboxMath.random;
    let seed = 7; sandboxMath.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const seconds = (mover) => arenaBots.playRun(arenaSim.createRun(), { mover: arenaBots.MOVERS[mover], mostSeconds: 70 }).seconds;
    const idle = (seconds('idle') + seconds('idle')) / 2, evade = (seconds('evade') + seconds('evade')) / 2;
    sandboxMath.random = realRandom;
    assert.ok(evade >= idle, `evading pilot (${evade}s) should outlast the idle one (${idle}s)`);
  });
}
// ---- kit/ui/logic.js: the pure decisions behind the component library ----
{
  loadKitFile('kit/ui/logic.js');
  const { createQueue, enqueue, dismiss, rovingIndex, toggleSelection, isSelected, searchRows, clampFraction } = Kit.uiLogic;
  const idsOf = (notices) => notices.map((notice) => notice.id).join();
  test('uiLogic notice queue: shows up to the limit, holds the rest, promotes in arrival order', () => {
    const full = [1, 2, 3, 4, 5].reduce((queue, id) => enqueue(queue, { id }), createQueue(3));
    assert.strictEqual(idsOf(full.showing), '1,2,3'); assert.strictEqual(idsOf(full.waiting), '4,5');
    const afterOne = dismiss(full, 2);
    assert.strictEqual(idsOf(afterOne.showing), '1,3,4', 'the longest-waiting notice takes the freed slot'); assert.strictEqual(idsOf(afterOne.waiting), '5');
    assert.strictEqual(idsOf(dismiss(full, 5).waiting), '4', 'a waiting notice can be withdrawn'); assert.strictEqual(idsOf(dismiss(full, 5).showing), '1,2,3');
    assert.strictEqual(idsOf(dismiss(full, 99).showing), '1,2,3', 'an unknown id changes nothing'); assert.strictEqual(idsOf(full.showing), '1,2,3', 'the input queue is not mutated');
    const one = enqueue(enqueue(createQueue(), { id: 'a' }), { id: 'b' });
    assert.strictEqual(idsOf(one.showing), 'a', 'the default limit is one'); assert.strictEqual(idsOf(dismiss(one, 'a').showing), 'b');
  });
  test('uiLogic rovingIndex: arrows step and wrap, Home and End jump, disabled items are skipped', () => {
    assert.strictEqual(rovingIndex('ArrowRight', 0, 3), 1); assert.strictEqual(rovingIndex('ArrowDown', 2, 3), 0, 'wraps forward');
    assert.strictEqual(rovingIndex('ArrowLeft', 0, 3), 2, 'wraps backward'); assert.strictEqual(rovingIndex('ArrowUp', 2, 3), 1);
    assert.strictEqual(rovingIndex('Home', 2, 4), 0); assert.strictEqual(rovingIndex('End', 0, 4), 3);
    const secondDisabled = (index) => index === 1;
    assert.strictEqual(rovingIndex('ArrowRight', 0, 3, secondDisabled), 2, 'steps over a disabled item');
    assert.strictEqual(rovingIndex('Home', 2, 3, (index) => index === 0), 1, 'Home lands on the first enabled item');
    assert.strictEqual(rovingIndex('End', 0, 3, (index) => index === 2), 1, 'End lands on the last enabled item');
    assert.strictEqual(rovingIndex('ArrowRight', 0, 3, (index) => index !== 0), -1, 'nowhere to go when every other item is disabled');
    assert.strictEqual(rovingIndex('a', 0, 3), -1, 'other keys are not focus keys'); assert.strictEqual(rovingIndex('ArrowRight', 0, 0), -1);
  });
  test('uiLogic selection: single replaces, multiple toggles', () => {
    assert.strictEqual(toggleSelection('a', 'b'), 'b'); same(toggleSelection(['a'], 'b', true), ['a', 'b']); same(toggleSelection(['a', 'b'], 'a', true), ['b']);
    same(toggleSelection(undefined, 'a', true), ['a'], 'no selection yet');
    assert.strictEqual(isSelected('a', 'a'), true); assert.strictEqual(isSelected(['a', 'b'], 'b'), true); assert.strictEqual(isSelected(['a'], 'b'), false); assert.strictEqual(isSelected(null, 'a'), false);
  });
  test('uiLogic followedValueOf: a changed plain prop replaces the kept copy at once; an unchanged prop keeps it', () => {
    const followedValueOf = Kit.uiLogic.followedValueOf;
    // Given a control's own copy that last followed a plain prop
    const kept = { value: 'chosen', followed: 'first' };
    // When the prop is the same, the person's choice stands
    same(followedValueOf(kept, 'first'), { value: 'chosen', followed: 'first' });
    // When a different prop arrives, the copy takes it at once, through normalise
    same(followedValueOf(kept, 'second', (text) => text.trim()), { value: 'second', followed: 'second' });
    same(followedValueOf({ value: 'old', followed: undefined }, ' old\r\n', (text) => text.trim()), { value: 'old', followed: ' old\r\n' });
    // A NaN prop is the same prop, so a local edit is not lost on an unrelated redraw
    const nanKept = followedValueOf({ value: 'local', followed: NaN }, NaN);
    assert.strictEqual(nanKept.value, 'local');
    assert.ok(Object.is(nanKept.followed, NaN));
    // An array of ids is compared by its contents: a fresh array of the same ids is the same prop
    same(followedValueOf({ value: ['a', 'b'], followed: ['a'] }, ['a']), { value: ['a', 'b'], followed: ['a'] });
    same(followedValueOf({ value: ['a', 'b'], followed: ['a'] }, ['c']), { value: ['c'], followed: ['c'] });
    same(followedValueOf({ value: ['a', 'b'], followed: ['a'] }, ['a', 'c']), { value: ['a', 'c'], followed: ['a', 'c'] });
    same(followedValueOf({ value: 'b', followed: ['a'] }, 'a'), { value: 'a', followed: 'a' });
  });
  test('uiLogic searchRows: every word must appear in some field, any case; empty keeps all', () => {
    const rows = [{ id: 1, name: 'Neon Run', tagline: 'Swipe to dodge' }, { id: 2, name: 'Core Miner', tagline: 'Tap the ore' }, { id: 3, name: 'Run Aground' }];
    const found = (query) => searchRows(rows, query, ['name', 'tagline']).map((row) => row.id).join();
    assert.strictEqual(found('run'), '1,3'); assert.strictEqual(found('RUN swipe'), '1', 'words may match different fields'); assert.strictEqual(found('ore'), '2', 'matches inside a word');
    assert.strictEqual(found('run ore'), '', 'all words are required'); assert.strictEqual(found('   '), '1,2,3'); assert.strictEqual(found(undefined), '1,2,3');
  });
  test('uiLogic clampFraction', () => {
    assert.strictEqual(clampFraction(1.4), 1); assert.strictEqual(clampFraction(-2), 0); assert.strictEqual(clampFraction(0.25), 0.25); assert.strictEqual(clampFraction(NaN), 0); assert.strictEqual(clampFraction('x'), 0);
  });
}
// ---- Kit.body and the generic subsystems it is composed of ----
require('./test-body.js')({ Kit, sandbox, test, assert });
// ---- the look: Kit.palette's tones and atlas (kit/palette.js, loaded by test-body.js above) and kit/look-settings.js ----
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', 'look-settings.js'), 'utf8'), sandbox, { filename: 'look-settings.js' });
{
  const look = Kit.look;
  const palette = Kit.palette;
  const lightnessOf = (rgb) => palette.toOklch(Array.from(rgb)).lightness;
  const isRising = (values, isStrict) => values.every((value, index) => index === 0 || (isStrict ? value > values[index - 1] : value >= values[index - 1]));
  const rowBytes = (atlas, row) => Array.from(atlas.data.subarray(row * atlas.width * 4, (row + 1) * atlas.width * 4)).join();

  test('palette: OKLCH round-trips sRGB bytes and pulls an unshowable colour into gamut without changing its lightness', () => {
    for (const hex of ['#000000', '#ffffff', '#c8453a', '#2f8f9d', '#e9b48c', '#7ff5e1', '#0000ff']) {
      const rgb = palette.rgbOf(hex);
      const back = palette.fromOklch(palette.toOklch(rgb));
      rgb.forEach((channel, index) => assert.ok(Math.abs(channel - back[index]) <= 1, `${hex} channel ${index}: ${channel} -> ${back[index]}`));
    }
    assert.strictEqual(palette.hexOf(palette.rgbOf(0xff8000)), '#ff8000');
    const vivid = palette.fromOklch({ lightness: 0.6, chroma: 0.5, hue: 150 }); // far outside sRGB
    assert.ok(Math.abs(lightnessOf(vivid) - 0.6) < 0.02, `lightness kept: ${lightnessOf(vivid)}`);
    assert.ok(palette.toOklch(vivid).chroma < 0.5, 'chroma was given up');
    assert.throws(() => palette.rgbOf('not a colour'), /not a colour/);
  });

  test('palette.tones: every generated ramp rises in lightness at every tone count, and keeps its base byte-exact', () => {
    for (const paletteSet of Object.values(palette.SETS)) {
      for (const id of paletteSet.rampIds) {
        const isAuthored = typeof paletteSet.ramps[id] === 'object';
        for (let toneCount = 2; toneCount <= 6; toneCount++) {
          const ramp = palette.tones(paletteSet.ramps[id], toneCount);
          assert.strictEqual(ramp.tones.length, toneCount);
          assert.ok(isRising(ramp.tones.map(lightnessOf), !isAuthored), `${paletteSet.name}.${id} at ${toneCount} tones: ${ramp.tones.map((tone) => lightnessOf(tone).toFixed(3))}`);
          assert.ok(lightnessOf(ramp.ink) <= lightnessOf(ramp.tones[0]), `${paletteSet.name}.${id}: ink is no lighter than the darkest tone`);
          if (!isAuthored) assert.strictEqual(palette.hexOf(ramp.tones[Math.max(1, toneCount - 2)]), paletteSet.ramps[id], 'the base sits second from the top');
        }
      }
    }
    // Control: the rising check does fail for a ramp authored the wrong way round.
    assert.strictEqual(isRising(palette.tones({ tones: ['#ffffff', '#000000'] }, 4).tones.map(lightnessOf), false), false);
    assert.throws(() => palette.tones('#c8453a', 7), /toneCount/);
    assert.throws(() => palette.tones({}, 4), /base colour/);
  });

  test('palette.tones: shadows turn toward the cool hue and highlights pale, unlike a plain darkening', () => {
    const { tones } = palette.tones('#c8453a', 5); // a red: hue about 28 degrees
    const [darkest, base, highlight] = [tones[0], tones[3], tones[4]].map((tone) => palette.toOklch(tone));
    const awayFromShadowHue = (hue) => Math.abs(((hue - palette.TONE_SHAPE.shadowHue + 540) % 360) - 180);
    assert.ok(awayFromShadowHue(darkest.hue) < awayFromShadowHue(base.hue) - 10, `shadow hue ${darkest.hue.toFixed(1)} vs base ${base.hue.toFixed(1)}`);
    assert.ok(highlight.chroma < base.chroma, 'the highlight is paler');
    // A grey has no hue of its own, yet its shadow still leans cool: blue above red.
    const greyShadow = palette.tones('#808080', 4).tones[0];
    assert.ok(greyShadow[2] > greyShadow[0], `grey shadow ${greyShadow}`);
    // Authored tones are used as given and resampled by nearest index.
    assert.deepStrictEqual(Array.from(palette.tones({ tones: ['#000000', '#808080', '#ffffff'] }, 5).tones, palette.hexOf), ['#000000', '#808080', '#808080', '#ffffff', '#ffffff']);
  });

  test('palette.atlas: a palette swap rewrites only the rows of its own block', () => {
    const atlas = palette.atlas({ rows: 32, toneCount: 4 });
    const hero = atlas.load(palette.SETS.ember);
    const rival = atlas.load(palette.SETS.tide);
    assert.strictEqual(rival.offset, hero.rampIds.length, 'blocks do not overlap');
    assert.strictEqual(hero.rows.cloth, 2);
    assert.strictEqual(palette.hexOf(atlas.colorAt(hero.rows.cloth, 2)), '#c8453a', 'the base colour is in the second-lightest column');
    const before = Array.from({ length: atlas.height }, (_, row) => rowBytes(atlas, row));
    const versionBefore = atlas.version;
    atlas.write(hero, palette.SETS.moss);
    const changed = before.map((bytes, row) => bytes !== rowBytes(atlas, row));
    // "ground" is the same colour in both palettes, so that one row legitimately stays as it was.
    hero.rampIds.forEach((id) => assert.strictEqual(changed[hero.rows[id]], id !== 'ground', `hero row ${id}`));
    assert.ok(changed.slice(hero.rampIds.length).every((isChanged) => !isChanged), 'no row outside the block changed');
    assert.ok(atlas.version > versionBefore, 'the texture is told to upload');

    const beforeRamp = Array.from({ length: atlas.height }, (_, row) => rowBytes(atlas, row));
    atlas.writeRamp(rival, 'hair', '#ff00ff');
    const changedRows = beforeRamp.map((bytes, row) => bytes !== rowBytes(atlas, row)).flatMap((isChanged, row) => (isChanged ? [row] : []));
    assert.deepStrictEqual(changedRows, [rival.rows.hair], 'writeRamp touches one row');
    assert.strictEqual(palette.SETS.tide.ramps.hair, '#2f3e63', 'the shared named palette was not edited');

    assert.throws(() => atlas.write(hero, palette.set('odd', { skin: '#ffffff' })), /same ramps/);
    assert.throws(() => atlas.writeRamp(hero, 'tail', '#ffffff'), /no ramp "tail"/);
    assert.throws(() => palette.atlas({ rows: 8 }).load(palette.SETS.ember), /no room/);
    assert.throws(() => palette.set('empty', {}), /at least one ramp/);
  });

  test('palette.atlas.retone rebuilds every block at the new tone count and keeps ink in the last column', () => {
    const atlas = palette.atlas({ toneCount: 3 });
    const hero = atlas.load(palette.SETS.ember);
    const inkBefore = atlas.colorAt(hero.rows.skin, palette.INK_COLUMN).join();
    const shadowAtThree = lightnessOf(atlas.colorAt(hero.rows.skin, 0));
    assert.strictEqual(palette.hexOf(atlas.colorAt(hero.rows.skin, 1)), '#e9b48c', 'three tones: base in column 1');
    atlas.retone(6);
    assert.strictEqual(atlas.toneCount, 6);
    assert.ok(lightnessOf(atlas.colorAt(hero.rows.skin, 0)) < shadowAtThree - 0.05, 'more shadow tones reach deeper than one gentle step');
    assert.strictEqual(palette.hexOf(atlas.colorAt(hero.rows.skin, 4)), '#e9b48c', 'six tones: base in column 4');
    assert.ok(lightnessOf(atlas.colorAt(hero.rows.skin, palette.INK_COLUMN)) < lightnessOf(atlas.colorAt(hero.rows.skin, 0)), 'ink is darker than the darkest tone');
    assert.strictEqual(atlas.colorAt(hero.rows.skin, palette.INK_COLUMN).join(), inkBefore, 'the outline colour does not change with the band count');
  });

  test('look.bandOf: a light value on an edge belongs to the lighter band; edgesFor pads with unreachable edges', () => {
    const edges = look.BAND_EDGES[4];
    assert.ok(edges[0] < edges[1] && edges[1] < edges[2], 'the edges under test rise');
    assert.strictEqual(look.bandOf(-1, edges), 0);
    assert.strictEqual(look.bandOf(edges[0] - 1e-9, edges), 0, 'just below the first edge');
    assert.strictEqual(look.bandOf(edges[0], edges), 1, 'exactly on the first edge');
    assert.strictEqual(look.bandOf(edges[2], edges), 3, 'exactly on the last edge');
    assert.strictEqual(look.bandOf(1, edges), 3);
    for (let toneCount = 2; toneCount <= 6; toneCount++) {
      const padded = look.edgesFor(toneCount);
      assert.strictEqual(padded.length, look.MAX_EDGES);
      assert.ok(isRising(Array.from(padded), false), `edges for ${toneCount} tones never fall`);
      // However bright the light (dither can push it past 1), padding never adds a tone.
      assert.strictEqual(look.bandOf(1.5, padded), toneCount - 1, `${toneCount} tones top out at tone ${toneCount - 1}`);
    }
    assert.throws(() => look.edgesFor(7), /no band edges/);
  });

  test('look.bayerAt: sixteen distinct thresholds, periodic, and equal to the closed form the shader uses', () => {
    const fract = (value) => value - Math.floor(value);
    const bayer2 = (column, row) => fract(Math.floor(column) / 2 + Math.floor(row) * Math.floor(row) * 0.75);
    const shaderBayer = (column, row) => bayer2(column / 2, row / 2) * 0.25 + bayer2(column, row);
    const seen = new Set();
    for (let row = 0; row < 4; row++) {
      for (let column = 0; column < 4; column++) {
        seen.add(look.bayerAt(column, row));
        near(look.bayerAt(column, row), shaderBayer(column, row), `cell ${column},${row}`);
        assert.strictEqual(look.bayerAt(column + 4, row - 8), look.bayerAt(column, row), 'repeats every 4, also for negative cells');
      }
    }
    assert.strictEqual(seen.size, 16);
    near(Array.from(seen).reduce((sum, value) => sum + value, 0) / 16, 0.46875, 'the mean the shader subtracts');
  });

  test('look grid helpers: texel snapping, yaw steps and whole-number scale', () => {
    near(look.snapToTexel(1.26, 0.5), 1.5, 'nearest texel');
    near(look.snapToTexel(-0.26, 0.5), -0.5, 'negative side');
    near(look.snapToTexel(1.26, 0), 1.26, 'no grid, no snap');
    near(look.stepYaw(0.3, 0), 0.3, 'continuous');
    near(look.stepYaw(0.3, 8), 0, 'below half a step rounds down');
    near(look.stepYaw(0.5, 8), Math.PI / 4, 'above half a step rounds up');
    assert.strictEqual(look.texelScale(780, 195), 4);
    assert.strictEqual(look.texelScale(1560, 195), 8, 'a 2x screen keeps the same texel count');
    assert.strictEqual(look.texelScale(780, 0), 1, 'native');
    assert.strictEqual(look.texelScale(100, 900), 1, 'never below one pixel per texel');
  });

  test('look.weldNormals: coincident vertices share one averaged normal; lone and cancelling ones keep their own', () => {
    // Three copies of a cube corner (one per face), one vertex elsewhere, and a back-to-back pair.
    const positions = [1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 5, 5, 5, 5, 5, 5];
    const normals = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, -1];
    const welded = Array.from(look.weldNormals(positions, normals));
    const third = 1 / Math.sqrt(3);
    for (let index = 0; index < 9; index++) assert.ok(Math.abs(welded[index] - third) < 1e-6, `corner component ${index}: ${welded[index]}`);
    assert.deepStrictEqual(welded.slice(9, 12), [0, 1, 0], 'a lone vertex is unchanged');
    assert.deepStrictEqual(welded.slice(12), [0, 0, 1, 0, 0, -1], 'opposite normals do not collapse to zero');
  });

  test('look.settings: presets resolve, overrides apply, and the indexed path is chosen only when needed', () => {
    assert.strictEqual(look.settings('toon').isIndexed, false);
    assert.strictEqual(look.settings('soft').isIndexed, false);
    assert.strictEqual(look.settings('pixel').isIndexed, true);
    assert.strictEqual(look.settings('toon', { outline: 'ink' }).isIndexed, true, 'screen-space ink needs the index target');
    assert.strictEqual(look.settings('pixel', { outline: 'hull' }).isIndexed, true, 'low resolution needs it too');
    assert.strictEqual(look.settings('pixel', { outline: 'hull', pixelRows: 0 }).isIndexed, false);
    assert.strictEqual(look.settings('toon', { toneCount: 5 }).toneCount, 5);
    assert.strictEqual(look.settings('toon').label, undefined, 'editor text is not a setting');
    assert.throws(() => look.settings('sepia'), /no preset "sepia"/);
    assert.throws(() => look.settings('toon', { toneCount: 9 }), /toneCount/);
    // Every knob edits a field every preset defines, and a choice knob offers each preset's value.
    for (const knob of look.KNOBS) {
      for (const [id, preset] of Object.entries(look.PRESETS)) {
        assert.ok(knob.id in preset, `preset ${id} lacks ${knob.id}`);
        if (knob.type === 'choice') assert.ok(knob.options.some((option) => option.value === preset[knob.id]), `${knob.id} cannot show ${id}'s value ${preset[knob.id]}`);
        if (knob.type === 'range') assert.ok(preset[knob.id] >= knob.min && preset[knob.id] <= knob.max, `${knob.id} range excludes ${id}'s value`);
      }
    }
  });
  test('palette.atlas takes what a body bake holds: its ramps by index, a row per bone through boneRamp', () => {
    const bake = Kit.body.catalog(Kit.body.samples.CATALOG).bakery().bakeRecipe({ species: 'human', seed: 1, overrides: { 'fill:handRight': 'sword' } });
    const atlas = palette.atlas({ toneCount: 5 });
    atlas.load(palette.SETS.ember);
    const worn = atlas.load(bake.ramps);
    const blade = bake.boneRamp[bake.plan.boneIndex('handRight/blade')];
    assert.strictEqual(worn.rows[blade], worn.offset + blade, 'a ramp index is a row offset inside the block');
    // A ramp of shades is graded: its tones are read at TONE_POSITIONS, the deep column is its darkest shade, and
    // the second-lightest tone is its middle shade, byte for byte, at every tone count (a character keeps its colours).
    const { shades } = bake.ramps[blade];
    assert.deepStrictEqual(
      Array.from({ length: 5 }, (_unused, column) => palette.hexOf(atlas.colorAt(worn.rows[blade], column))),
      Array.from(palette.TONE_POSITIONS[5], (position) => palette.hexOf(palette.sampleRamp(shades, position)))
    );
    assert.strictEqual(palette.hexOf(atlas.colorAt(worn.rows[blade], palette.DEEP_COLUMN)), shades[0], 'the deep column holds the darkest shade');
    for (let toneCount = palette.MIN_TONES; toneCount <= palette.MAX_TONES; toneCount++) {
      const built = palette.tones(Kit.palette.ramp('moss', 0.3), toneCount);
      // Two tones have no highlight: there the lit tone is the ramp's own colour.
      assert.strictEqual(palette.hexOf(built.tones[Math.max(1, toneCount - 2)]), Kit.palette.ramp('moss', 0.3).shades[2], `the ramp's own colour among ${toneCount} tones is its middle shade`);
      assert.strictEqual(palette.hexOf(built.deep), Kit.palette.ramp('moss', 0.3).shades[0], 'the deep colour does not depend on the tone count');
      for (let tone = 1; tone < toneCount; tone++) assert.ok(palette.toOklch(built.tones[tone]).lightness > palette.toOklch(built.tones[tone - 1]).lightness, 'tones rise in lightness');
    }
    // With one shadow tone the shadow is gentle: nearer the middle shade than the ramp's darkest.
    const three = palette.tones(Kit.palette.ramp('moss', 0.3), 3);
    const lightnessOf = (rgb) => palette.toOklch(rgb).lightness;
    assert.ok(lightnessOf(three.tones[1]) - lightnessOf(three.tones[0]) < lightnessOf(three.tones[0]) - lightnessOf(three.deep), 'a three-tone shadow is a gentle step');
    assert.strictEqual(palette.hexOf(palette.sampleRamp(['#000000', '#646464', '#c8c8c8'], 0.25)), '#323232', 'sampleRamp blends neighbouring shades');
    // Fixed paints: the nearest tone, or the deep column well below the darkest one.
    assert.strictEqual([0, 0.25, 0.5, 0.75, 1].map((position) => palette.columnAt(position, 3)).join(), [palette.DEEP_COLUMN, 0, 1, 2, 2].join());
    assert.strictEqual([0, 0.25, 0.5, 1].map((position) => palette.columnAt(position, 5)).join(), '0,1,3,4', 'five tones reach the darkest shade, so nothing needs the deep column');
    // Authored tones are still used as given, and their deep colour is their first.
    assert.strictEqual(palette.hexOf(palette.tones({ tones: ['#101010', '#808080', '#f0f0f0'] }, 3).deep), '#101010');
    assert.strictEqual(Kit.palette.shade(Kit.palette.ramp('moss', 0.3), 0), Kit.palette.ramp('moss', 0.3).shades[0], 'the existing shade() still works');
  });
}
// ---- Kit.figure: shapes, layout, update planning, grounding and framing (pure half) ----
require('./test-figure.js')({ Kit, sandbox, test, assert });
require('./test-gait.js')({ Kit, sandbox, test, assert });
require('./test-act.js')({ Kit, sandbox, test, assert });
require('./test-proof.js')({ Kit, sandbox, test, assert });
// ---- Kit.sculpt and Kit.figure.sculptLayers: a body as blended, skinned layers ----
require('./test-sculpt.js')({ Kit, sandbox, test, assert });
// ---- Kit.drape: cloth laid on bodies in a declared order, thin shells, and what carries it ----
require('./test-drape.js')({ Kit, sandbox, test, assert });
// ---- faces and hair as data: relief, anchors, the face and hair vocabularies, their dials ----
require('./test-faces.js')({ Kit, sandbox, test, assert });
// ---- how characters are lit and rolled: the light model and the roll rules (harmony, followers, contrast, rooms, locks) ----
require('./test-looks.js')({ Kit, sandbox, test, assert });
// ---- the character creator's pure pieces (rows, session, slots, camera) over the wardrobe catalogue ----
require('./test-creator.js')({ Kit, sandbox, test, assert });
// ---- flight (kit/flight.js): a spinning ball against air, ground and bars ----
loadKitFile('kit/flight.js');
test('flight: a dropped ball falls at g, bounces lower each time and comes to rest on the ground', () => {
  const still = { ...Kit.flight.AIR, drag: 0 };
  const dropped = Kit.flight.ball({ position: { x: 0, y: 5.11, z: 0 } });
  for (let index = 0; index < 60; index++) Kit.flight.step(dropped, 1 / 120, { air: still });
  assert.ok(Math.abs(dropped.position.y - (5.11 - 0.5 * 9.81 * 0.25)) < 0.03, 'half a second of free fall is 1.23 m');
  const { hits, end } = Kit.flight.trace(dropped, { air: still, maxSteps: 2400 });
  const bounces = hits.filter((hit) => hit.kind === 'ground').map((hit) => hit.speed);
  assert.ok(bounces.length >= 3 && bounces.every((speed, index) => index === 0 || speed < bounces[index - 1]), 'each bounce is slower than the last');
  assert.ok(end.isResting && Math.abs(end.position.y - 0.11) < 1e-6, 'it ends lying on the grass');
  assert.throws(() => Kit.flight.ball({ radius: 0 }), /radius must be a positive number/);
});
test('flight: drag slows a shot, spin about +Y bends a ball flying along -Z towards -X, and wind carries it', () => {
  const shot = (spinY, air = Kit.flight.AIR) => Kit.flight.trace(Kit.flight.ball({ position: { x: 0, y: 1, z: 0 }, velocity: { x: 0, y: 3, z: -25 }, spin: { x: 0, y: spinY, z: 0 } }), { air, ground: null, maxSteps: 60 }).end;
  const straight = shot(0);
  assert.ok(Math.abs(straight.position.x) < 1e-9, 'no spin, no bend');
  assert.ok(Math.hypot(straight.velocity.x, straight.velocity.z) < 24 && straight.position.z > -12.5, 'drag has taken speed off');
  const curled = shot(60);
  assert.ok(curled.position.x < -0.3 && curled.position.x > -2.5, `a hard spin bends it of the order of a metre, got ${curled.position.x}`);
  assert.ok(Math.abs(shot(-60).position.x + curled.position.x) < 1e-6, 'the opposite spin bends it the same amount the other way');
  assert.ok(shot(0, { ...Kit.flight.AIR, wind: { x: 12, y: 0, z: 0 } }).position.x > 0.05, 'a crosswind carries the ball with it');
});
test('flight: a fast ball cannot skip a thin post; a square hit comes straight back, a glancing one is turned aside', () => {
  const post = Kit.flight.bar('post', { x: 0, y: 0, z: -5 }, { x: 0, y: 2.44, z: -5 }, 0.06);
  const fire = (x) => Kit.flight.trace(Kit.flight.ball({ position: { x, y: 1, z: 0 }, velocity: { x: 0, y: 0, z: -40 } }), { air: { ...Kit.flight.AIR, gravity: 0, drag: 0 }, ground: null, bars: [post], step: 1 / 30, maxSteps: 8 });
  const square = fire(0);
  assert.strictEqual(square.hits.length, 1, 'one hit, even at 1.3 m per step');
  assert.strictEqual(square.hits[0].id, 'post');
  assert.ok(Math.abs(square.hits[0].speed - 40) < 1e-6 && square.end.velocity.z > 20, 'it comes back at the bar\'s bounce share of its speed');
  const glancing = fire(0.12);
  assert.ok(glancing.hits.length === 1 && glancing.end.velocity.x > 5 && glancing.end.velocity.z < 0, 'a glancing hit is turned aside and carries on');
  assert.strictEqual(fire(0.2).hits.length, 0, 'a ball that passes clear of the post touches nothing');
});
test('flight: crossing finds where a step crossed a plane, and trace leaves the ball it was given alone', () => {
  assert.deepStrictEqual({ ...Kit.flight.crossing({ x: 0, y: 1, z: 1 }, { x: 2, y: 3, z: -1 }, 'z', 0) }, { x: 1, y: 2, z: 0 });
  assert.strictEqual(Kit.flight.crossing({ x: 0, y: 1, z: 2 }, { x: 0, y: 1, z: 1 }, 'z', 0), null, 'both ends in front of the plane');
  const kicked = Kit.flight.ball({ velocity: { x: 0, y: 5, z: -10 } });
  const path = Kit.flight.trace(kicked, { stopWhen: (now) => now.position.z < -3 });
  assert.ok(path.points.length > 10 && path.end.position.z < -3 && path.end.position.z > -3.2, 'the trace stops at the step that satisfies stopWhen');
  assert.deepStrictEqual({ ...kicked.position }, { x: 0, y: 0, z: 0 }, 'the original ball has not moved');
});
// ---- slingshot (kit/slingshot.js): pull back, aim mirrored, flick to curve ----
loadKitFile('kit/slingshot.js');
test('slingshot: pull is the drag length, the aim mirrors the pull, and a drag up the screen is no pull', () => {
  const straight = Kit.slingshot.read(0, 85);
  assert.ok(Math.abs(straight.pull - 0.5) < 1e-9 && straight.angle === 0 && straight.isArmed);
  assert.ok(Kit.slingshot.read(-50, 100).angle > 0.4, 'pulled down-left aims right');
  assert.ok(Kit.slingshot.read(50, 100).angle < -0.4, 'pulled down-right aims left');
  assert.strictEqual(Kit.slingshot.read(0, 999).pull, 1, 'pull is capped at full');
  assert.strictEqual(Kit.slingshot.read(-300, 10).angle, Kit.slingshot.DEFAULTS.maxAngle, 'the aim is capped at maxAngle');
  assert.deepStrictEqual({ ...Kit.slingshot.read(30, -80) }, { pull: 0, angle: 0, isArmed: false });
  assert.strictEqual(Kit.slingshot.read(0, 10).isArmed, false, 'a tiny pull is a cancelled shot');
});
test('slingshot: a gesture released at rest has no curve; a late sideways flick curves and keeps the aim held before it', () => {
  const sling = Kit.slingshot.gesture();
  assert.strictEqual(sling.release(0).isArmed, false, 'a release with no gesture is not a shot');
  sling.begin(200, 400, 0);
  sling.move(200, 520, 300);
  sling.move(180, 540, 600);
  assert.ok(sling.isActive() && sling.aim().angle > 0);
  const calm = sling.release(900);
  assert.strictEqual(calm.curve, 0);
  assert.ok(Math.abs(calm.pull - Math.hypot(20, 140) / 170) < 1e-9 && !sling.isActive());
  const flicked = (sideways) => {
    sling.begin(200, 400, 0);
    sling.move(200, 540, 400);
    sling.move(200 + sideways, 545, 560);
    return sling.release(570);
  };
  const right = flicked(60);
  assert.ok(right.curve > 0.7 && right.angle === 0 && Math.abs(right.pull - 140 / 170) < 1e-9, 'flick right: curve right, aim as held 110 ms earlier');
  assert.ok(Math.abs(flicked(-60).curve + right.curve) < 0.1, 'flick left mirrors it');
  assert.strictEqual(flicked(8).curve, 0, 'a wobble inside the deadzone is not a flick');
  sling.begin(200, 400, 0);
  sling.move(260, 520, 40);
  assert.strictEqual(sling.release(50).curve, 0, 'a whole gesture shorter than the flick window has nothing to flick from');
});
// ---- netting (kit/netting.js): knots and cords ----
loadKitFile('kit/netting.js');
test('netting: a sheet pins its rim, links neighbours, bulges where a ball pushes it and settles back', () => {
  const net = Kit.netting.sheet({ origin: { x: -2, y: 2, z: 0 }, across: { x: 4, y: 0, z: 0 }, down: { x: 0, y: -2, z: 0 }, columns: 9, rows: 5 });
  assert.strictEqual(net.positions.length, 9 * 5 * 3);
  assert.strictEqual(net.links.length / 2, 8 * 5 + 9 * 4, 'one cord to the right and one down from every knot that has such a neighbour');
  assert.ok(Math.abs(net.lengths[0] - 0.5) < 1e-6);
  assert.strictEqual(net.pinned.reduce((sum, value) => sum + value, 0), 2 * 9 + 2 * 3, 'the rim is pinned by default');
  const middle = (2 * 9 + 4) * 3;
  assert.strictEqual(Kit.netting.push(net, 0, 1, 5, 0.3), 0, 'a ball far from the net touches nothing');
  assert.ok(Kit.netting.push(net, 0, 1, 0.2, 0.6) >= 1, 'a ball at the net touches knots');
  assert.ok(net.positions[middle + 2] < -0.3, 'the middle knot is pushed out to the ball\'s far side');
  const corner = net.positions.slice(0, 3);
  let farthest = 1;
  for (let index = 0; index < 240; index++) farthest = Kit.netting.step(net, 1 / 60);
  assert.ok(farthest < 0.08, `four seconds later the net hangs near rest again, ${farthest}`);
  assert.deepStrictEqual([...net.positions.slice(0, 3)], [...corner], 'a pinned knot never moves');
  const stretched = net.lengths.some((length, cord) => {
    const [first, second] = [net.links[cord * 2] * 3, net.links[cord * 2 + 1] * 3];
    return Math.hypot(net.positions[first] - net.positions[second], net.positions[first + 1] - net.positions[second + 1], net.positions[first + 2] - net.positions[second + 2]) > length * 1.15;
  });
  assert.ok(!stretched, 'no cord is left stretched');
  assert.throws(() => Kit.netting.sheet({ origin: {}, across: {}, down: {}, columns: 1, rows: 4 }), /at least 2 columns/);
});
// ---- Spot Kick Showdown rules (games/penalty-data.js, penalty-sim.js, penalty-bots.js) ----
['games/penalty-data.js', 'games/penalty-sim.js', 'games/penalty-bots.js'].forEach(loadKitFile);
{
  const { SPOT_KICK_DATA: SPOT_DATA, SPOT_KICK_SIM: SPOT, SPOT_KICK_BOTS: SPOT_BOTS } = sandbox;
  const classic = SPOT_DATA.BALLS[0];
  const gloves = { reach: 0.46, holdSpeed: 17 };
  const kicked = (aim, dive = null, keeper = gloves) => {
    const kick = SPOT.createKick({ launch: SPOT.launchOf(aim, classic), ballRow: classic, keeper, dive });
    SPOT.playKick(kick);
    return kick;
  };
  test('spot kick launch: a longer pull is faster and higher, the angle picks the side, a flick is spin', () => {
    const soft = SPOT.launchOf({ pull: 0.4, angle: 0, curve: 0 }, classic);
    const hard = SPOT.launchOf({ pull: 0.9, angle: 0, curve: 0 }, classic);
    assert.ok(Math.hypot(hard.velocity.y, hard.velocity.z) > Math.hypot(soft.velocity.y, soft.velocity.z) && hard.velocity.y > soft.velocity.y);
    assert.ok(soft.velocity.z < 0, 'the goal is towards -Z');
    assert.ok(SPOT.launchOf({ pull: 0.6, angle: 0.3, curve: 0 }, classic).velocity.x > 0 && SPOT.launchOf({ pull: 0.6, angle: -0.3, curve: 0 }, classic).velocity.x < 0);
    assert.ok(soft.spin.y === 0, "no flick, no spin");
    assert.ok(SPOT.launchOf({ pull: 0.6, angle: 0, curve: 1 }, classic).spin.y !== 0);
    assert.ok(SPOT.launchOf({ pull: 0.9, angle: 0, curve: 0 }, classic, { power: 1.2 }).velocity.z < hard.velocity.z, 'a stronger boot is faster');
  });
  test('spot kick outcomes: goal, post, miss, parry and save all come from the one simulation', () => {
    const outcomesAcross = [0.2, 0.3, 0.36, 0.4, 0.44, 0.5].map((angle) => kicked({ pull: 0.6, angle, curve: 0 }).outcome);
    assert.deepStrictEqual(outcomesAcross, ['goal', 'goal', 'goal', 'post', 'miss', 'miss'], 'sweeping the aim outwards: in, onto the post, wide');
    const outcomesUp = [0.3, 0.88, 0.93, 1].map((pull) => kicked({ pull, angle: 0.2, curve: 0 }).outcome);
    assert.deepStrictEqual(outcomesUp, ['goal', 'goal', 'post', 'miss'], 'pulling harder: in, onto the bar, over');
    const goal = kicked({ pull: 0.6, angle: 0.3, curve: 0 });
    assert.ok(goal.touched.net && !goal.touched.keeper && goal.isOver && Math.abs(goal.crossed.x - 1.79) < 0.05);
    assert.strictEqual(kicked({ pull: 0.6, angle: 0, curve: 0 }).outcome, 'parry', 'straight at a keeper who never moved: off the body');
    const aim = { pull: 0.5, angle: 0.2, curve: 0 };
    const crossing = SPOT.crossingOf(SPOT.launchOf(aim, classic), classic);
    const dive = SPOT.diveOf({ x: crossing.x, y: crossing.y }, 0, { diveSpeed: 6 });
    const stopped = kicked(aim, dive);
    assert.ok(stopped.touched.keeper && stopped.outcome !== 'goal', 'hands at the crossing point in time stop it');
    const outcomes = new Set();
    // A grid of shots against a keeper sent to each: every outcome the game names must be reachable.
    [0.35, 0.5, 0.65, 0.8, 0.93, 1].forEach((pull) => [-0.4, -0.3, -0.15, 0, 0.2, 0.38].forEach((angle) => [null, 'there'].forEach((mode) => {
      const shot = { pull, angle, curve: 0 };
      const at = SPOT.crossingOf(SPOT.launchOf(shot, classic), classic);
      outcomes.add(kicked(shot, mode ? SPOT.diveOf({ x: at.x, y: at.y }, 0, { diveSpeed: 7 }) : null, { reach: 0.46, holdSpeed: 30 }).outcome);
    })));
    assert.deepStrictEqual([...outcomes].sort(), ['goal', 'miss', 'parry', 'post', 'save']);
    const late = kicked(aim, SPOT.diveOf({ x: crossing.x, y: crossing.y }, crossing.seconds - 0.05, { diveSpeed: 6 }));
    assert.strictEqual(late.outcome, 'goal', 'the same dive begun as the ball arrives is too late');
  });
  test('spot kick is deterministic and a bent shot crosses away from where it first pointed', () => {
    const first = kicked({ pull: 0.7, angle: 0.1, curve: 0.8 });
    const second = kicked({ pull: 0.7, angle: 0.1, curve: 0.8 });
    assert.deepStrictEqual({ ...first.ball.position }, { ...second.ball.position });
    assert.strictEqual(first.time, second.time);
    const straight = SPOT.crossingOf(SPOT.launchOf({ pull: 0.7, angle: 0.1, curve: 0 }, classic), classic);
    const bent = SPOT.crossingOf(SPOT.launchOf({ pull: 0.7, angle: 0.1, curve: 0.8 }, classic), classic);
    assert.ok(Math.abs(bent.x - straight.x) > 0.25, `curve moves the crossing, ${bent.x} vs ${straight.x}`);
    const solved = SPOT.solveAim(1.8, { pull: 0.7, curve: 0.8 }, classic);
    assert.ok(Math.abs(SPOT.crossingOf(SPOT.launchOf(solved, classic), classic).x - 1.8) < 0.08, 'solveAim finds the angle for a bent shot');
  });
  test('spot kick shootout: best of five ends early when it is beyond reach, else sudden death in pairs', () => {
    const play = (kicks) => kicks.reduce((shootout, didScore) => SPOT.recordKick(shootout, didScore), SPOT.createShootout());
    assert.strictEqual(SPOT.kickerOf(SPOT.createShootout()), 'you');
    assert.strictEqual(SPOT.kickerOf(play([true])), 'them');
    assert.strictEqual(SPOT.statusOf(play([true, false, true, false, true])).winner, null, '3-0 with three of theirs left');
    assert.strictEqual(SPOT.statusOf(play([true, false, true, false, true, false])).winner, 'you', '3-0 with two left');
    const level = play([true, true, true, true, true, true, true, true, true, true]);
    assert.ok(SPOT.statusOf(level).isSuddenDeath && SPOT.statusOf(level).winner === null);
    assert.strictEqual(SPOT.statusOf(SPOT.recordKick(level, true)).winner, null, 'they still have their kick of the pair');
    assert.strictEqual(SPOT.statusOf(SPOT.recordKick(SPOT.recordKick(level, true), false)).winner, 'you');
    assert.strictEqual(SPOT.statusOf(SPOT.recordKick(SPOT.recordKick(level, false), true)).winner, 'them');
    assert.strictEqual(SPOT.statusOf(SPOT.recordKick(SPOT.recordKick(level, true), true)).winner, null);
    assert.strictEqual(SPOT.pressureOf(SPOT.createShootout()), 0);
    const toWin = play([true, false, true, false, true, true, true, false]); // 4-1, your fifth wins it... already won
    assert.ok(SPOT.statusOf(toWin).winner === 'you');
    const mustScore = play([false, true, false, true, true, true, true, false, true]); // 3-3 after their... you 3 of 5, they 3 of 4
    assert.ok(SPOT.pressureOf(mustScore) > 0, 'their kick to win weighs on them');
    assert.ok(SPOT.pressureOf(level) > SPOT.pressureOf(SPOT.createShootout(), 0.1), 'sudden death weighs more than a loud ground alone');
    assert.strictEqual(SPOT.swayAt(1.3, 0), 0, 'no pressure, no sway');
    assert.ok(SPOT.swayAt(1.3, 1) !== 0);
  });
  test('spot kick rivals: a gambler goes at the strike, a reader after its reaction; a seen dive is answered', () => {
    const rng = Kit.rng(5);
    const launch = SPOT.launchOf({ pull: 0.7, angle: 0.3, curve: 0 }, classic);
    const base = SPOT_DATA.LADDER[0].rival.keeper;
    const gamble = SPOT.rivalDive({ ...base, guess: 1 }, { launch, ballRow: classic }, rng);
    assert.ok(gamble.kind === 'gamble' && gamble.start === 0);
    const read = SPOT.rivalDive({ ...base, guess: 0, readNoise: 0 }, { launch, ballRow: classic }, rng);
    assert.ok(read.kind === 'read' && read.start === base.reaction && read.target.x > 1, 'a read goes to the side the ball is going');
    const sides = Array.from({ length: 200 }, () => SPOT.rivalDive({ ...base, guess: 1, bias: 0, adapt: 1 }, { launch, ballRow: classic, history: [2, 2, 2] }, rng).target.x > 0);
    assert.ok(sides.filter(Boolean).length > 140, 'a keeper who remembers goes where you keep shooting');
    const taker = { ...SPOT_DATA.LADDER[0].rival.taker, eyesUp: 1, switchWindow: 0.2 };
    const intent = { targetX: 1.8, pull: 0.7, curve: 0.3, tell: 1 };
    const early = { start: -0.5, target: { x: 1.5, y: 1 } };
    assert.strictEqual(SPOT.takerAnswer(intent, taker, early, rng).targetX, -1.8, 'an early dive to the right side is punished');
    assert.strictEqual(SPOT.takerAnswer(intent, taker, { ...early, start: -0.1 }, rng).targetX, 1.8, 'a dive inside the window is not seen');
    assert.strictEqual(SPOT.takerAnswer(intent, taker, { ...early, target: { x: -1.5, y: 1 } }, rng).targetX, 1.8, 'a dive the wrong way needs no answer');
    assert.strictEqual(SPOT.takerAnswer(intent, taker, null, rng), intent);
    const struck = SPOT.takerAim(intent, { ...taker, spray: 0 }, classic, 0, rng);
    assert.ok(Math.abs(SPOT.crossingOf(SPOT.launchOf(struck, classic), classic).x - 1.8) < 0.1, 'a taker without spray hits the spot meant');
  });
  test('spot kick rewards: goals and saves pay, streaks multiply, a top corner pays more', () => {
    const corner = kicked({ pull: 0.88, angle: 0.34, curve: 0 });
    assert.strictEqual(corner.outcome, 'goal');
    const plain = SPOT.rewardOf(kicked({ pull: 0.5, angle: 0.2, curve: 0 }), 'taker', 0);
    assert.ok(plain.isSuccess && !plain.isCorner && plain.coins === SPOT_DATA.REWARDS.goal);
    assert.ok(SPOT.rewardOf(corner, 'taker', 0).isCorner && SPOT.rewardOf(corner, 'taker', 0).coins === SPOT_DATA.REWARDS.goal + SPOT_DATA.REWARDS.corner);
    assert.ok(SPOT.rewardOf(corner, 'taker', 2).coins > SPOT.rewardOf(corner, 'taker', 0).coins);
    assert.deepStrictEqual({ ...SPOT.rewardOf(corner, 'keeper', 3) }, { coins: 0, isSuccess: false, isCorner: false });
  });
  test('spot kick progress: the ladder climbs by wins, cups open in order, the shop buys and equips', () => {
    const progress = SPOT_DATA.createProgress({});
    assert.strictEqual(progress.next().rival.id, SPOT_DATA.LADDER[0].rival.id);
    assert.ok(!progress.isRoadOpen() && progress.isCupOpen(SPOT_DATA.CUPS[0]) && !progress.isCupOpen(SPOT_DATA.CUPS[1]));
    assert.strictEqual(progress.buy('ball', 'feather'), false, 'no coins, no ball');
    assert.strictEqual(progress.recordMatch({ won: false, coins: 30, goals: 2, saves: 1, index: 0 }).climbed, false);
    assert.strictEqual(progress.rungsWon(), 0);
    SPOT_DATA.LADDER.slice(0, 4).forEach((entry) => progress.recordMatch({ won: true, coins: 100, goals: 4, saves: 2, index: entry.index }));
    assert.strictEqual(progress.rungsWon(), 4);
    assert.ok(progress.isCupOpen(SPOT_DATA.CUPS[1]), 'winning the first cup opens the second');
    assert.strictEqual(progress.recordMatch({ won: true, coins: 0, goals: 3, saves: 3, index: 0 }).climbed, false, 'a rematch lower down does not climb');
    assert.ok(progress.wallet.get() >= 430 + SPOT_DATA.CUPS[0].prize);
    assert.ok(progress.buy('ball', 'feather') && progress.equip('ball', 'feather'));
    assert.strictEqual(progress.ball().id, 'feather');
    const taker = SPOT_DATA.PERKS.find((perk) => perk.role === 'taker');
    const before = { ...SPOT_DATA.PLAYER_STATS };
    assert.ok(progress.buy('perk', taker.id) && progress.equip('perk', taker.id));
    assert.strictEqual(progress.equipped().taker, taker.id);
    assert.ok(Object.keys(before).some((stat) => progress.stats.get(stat) !== before[stat]), 'a perk changes a stat');
    progress.noteShot('marsh', { x: 1.2, y: 0.4 });
    assert.strictEqual(progress.shotsSeen('marsh').length, 1);
    const beyond = progress.matchAt(SPOT_DATA.LADDER.length + 3);
    assert.ok(beyond.rival.keeper.reaction <= SPOT_DATA.LADDER[SPOT_DATA.LADDER.length - 1].rival.keeper.reaction, 'the road keeps getting harder');
    const notes = SPOT_DATA.scoutOf(SPOT_DATA.LADDER[0].rival);
    assert.ok(notes.keeper.length >= 1 && notes.taker.length >= 1 && notes.keeper.every((line) => typeof line === 'string'));
  });
  test('spot kick bots: a stand-in match is seeded, finishes with a winner, and the long arc can be driven', () => {
    const stats = SPOT_DATA.createProgress({}).stats;
    const played = () => SPOT_BOTS.playMatch(SPOT_DATA.LADDER[0], { stats, ballRow: classic, matches: 5 }, Kit.rng(11));
    const first = played();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(first)), JSON.parse(JSON.stringify(played())));
    assert.strictEqual(typeof first.won, 'boolean');
    assert.ok(SPOT_BOTS.practiceOf(40) > SPOT_BOTS.practiceOf(2) && SPOT_BOTS.matchPrize(true, 3) > SPOT_BOTS.matchPrize(true, 0) && SPOT_BOTS.matchPrize(true, 0) > SPOT_BOTS.matchPrize(false, 0));
    const state = SPOT_BOTS.PROGRESSION.createState(3);
    const actions = SPOT_BOTS.PROGRESSION.actions(state);
    assert.ok(actions.length >= 1 && actions.every((action) => typeof action.id === 'string'));
    assert.ok(SPOT_BOTS.PROGRESSION.apply(state, actions[0], () => 0.5).seconds > 0);
    assert.ok(SPOT_BOTS.PROGRESSION.summary(state).remaining > 0);
  });
  test('spot kick first rival teaches: most shots are on target, and slower than any later rival', () => {
    const KICKS = 400;
    const ON_TARGET_AT_LEAST = 0.85; // share of shots that would go in past a keeper who is not there
    const out = { reach: gloves.reach, holdSpeed: gloves.holdSpeed };
    const read = (taker) => {
      const rng = sandbox.Kit.rng(7);
      let onTarget = 0;
      let seconds = 0;
      for (let shot = 0; shot < KICKS; shot++) {
        const aim = SPOT.takerAim(SPOT.takerIntent(taker, rng), taker, classic, 0, rng);
        const launch = SPOT.launchOf(aim, classic);
        const kick = SPOT.createKick({ launch, ballRow: classic, keeper: out, dive: SPOT.diveOf({ x: 9, y: 1 }, 0, { diveSpeed: 6 }) });
        SPOT.playKick(kick);
        onTarget += kick.outcome === 'goal' ? 1 : 0;
        seconds += SPOT.crossingOf(launch, classic).seconds;
      }
      return { onTarget: onTarget / KICKS, seconds: seconds / KICKS };
    };
    const [first, ...later] = SPOT_DATA.LADDER.map((entry) => read(entry.rival.taker));
    assert.ok(first.onTarget >= ON_TARGET_AT_LEAST, `the first rival puts ${first.onTarget} on target`);
    assert.ok(later.every((each) => each.seconds < first.seconds), 'every later rival strikes it faster');
  });
}
// ---- seat, pixel-grid, paint, stadium (kit/seat.js, pixel-grid.js, paint.js, stadium.js) ----
['seat', 'pixel-grid', 'paint', 'stadium'].forEach((name) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', `${name}.js`), 'utf8'), sandbox, { filename: `${name}.js` }));
{
  const RADIANS = Math.PI / 180;
  /** A value made in the sandbox as a plain value of this realm, so deepStrictEqual compares what it holds. */
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const screenOf = (w, h) => ({ w, h, aspect: w / h, portrait: h >= w });
  const SCREENS = [screenOf(390, 844), screenOf(360, 640), screenOf(844, 390)];
  const rule = { toward: -1, fit: { z: -11, halfWidth: 3 }, anchor: { y: 2.6, z: -11 }, least: 15, portrait: { fov: 50, height: 4 }, landscape: { fov: 42, height: 4 } };
  test('seat: a solved seat shows its fit plane from edge to edge on every screen, and keeps the anchor under the band', () => {
    SCREENS.forEach((size) => {
      const band = size.portrait ? 200 : 60;
      const seat = Kit.seat.solve(rule, size, band);
      const halfWidthSeen = Math.abs(seat.at[2] - rule.fit.z) * Math.tan((seat.fov / 2) * RADIANS) * size.aspect;
      assert.ok(halfWidthSeen >= rule.fit.halfWidth - 1e-9, `${size.w}x${size.h}: the fit plane is ${halfWidthSeen} wide`);
      assert.ok(seat.at[2] > rule.fit.z, 'a seat that looks towards -z sits on the +z side');
      // The anchor's height on screen, measured from the centre with span (foot at the look point's height).
      const anchorAbove = Kit.seat.span(seat, { z: rule.anchor.z, from: seat.look[1], to: rule.anchor.y }, size.h);
      assert.ok(Math.abs(size.h / 2 - anchorAbove - band) < 0.5, `${size.w}x${size.h}: the anchor sits ${size.h / 2 - anchorAbove} px down, the band is ${band}`);
    });
  });
  test('seat: a fixed place opens its lens within the range, and span grows as a subject nears', () => {
    const fixed = { toward: -1, fit: { z: -11, halfWidth: 2.9 }, anchor: { y: 2.7, z: -11 }, at: [0.6, 1.5, 0], portrait: { fovRange: [40, 76] }, landscape: { fovRange: [40, 76] } };
    const [tall, wide] = [Kit.seat.solve(fixed, SCREENS[0]), Kit.seat.solve(fixed, SCREENS[2])];
    assert.deepStrictEqual(plain(tall.at), fixed.at);
    assert.ok(tall.fov > wide.fov && wide.fov === 40, 'a narrow screen needs the wider lens; a wide one stops at the least');
    const seat = Kit.seat.solve(rule, SCREENS[0], 200);
    assert.ok(Kit.seat.span(seat, { z: 1, to: 1.75 }, 844) > Kit.seat.span(seat, { z: -8, to: 1.75 }, 844));
  });
  test('seat: rectangles, discs and a watch that counts broken promises and keeps the first', () => {
    const size = { w: 400, h: 800 };
    const camera = { fov: 60, near: 0.5 };
    const ahead = Kit.seat.disc({ x: 0, y: 0, z: -10 }, 1, camera, size);
    assert.ok(Math.abs((ahead.left + ahead.right) / 2 - 200) < 1e-9 && Math.abs((ahead.top + ahead.bottom) / 2 - 400) < 1e-9, 'a point straight ahead is at the centre');
    assert.strictEqual(Kit.seat.disc({ x: 0, y: 0, z: 1 }, 1, camera, size), null, 'behind the camera');
    const { rect } = Kit.seat;
    assert.ok(rect.isWhole(ahead, size) && !rect.isWhole({ left: -5, top: 10, right: 50, bottom: 60 }, size) && !rect.isWhole(null, size));
    assert.ok(rect.overlaps(ahead, { left: 190, top: 390, right: 500, bottom: 900 }) && !rect.overlaps(ahead, null));
    assert.deepStrictEqual(plain(rect.cut({ left: -5, top: 10, right: 50, bottom: 900 }, size)), { left: 0, top: 10, right: 50, bottom: 800 });
    assert.strictEqual(rect.cut({ left: 500, top: 10, right: 600, bottom: 60 }, size), null);
    assert.deepStrictEqual(plain(rect.union(null, ahead)), plain(ahead));
    const watch = Kit.seat.watch({ 'the door is whole': (seen) => rect.isWhole(seen.door, size) });
    assert.strictEqual(watch.isWatching(), false);
    watch.start();
    watch.check({ door: ahead }, () => ({ moment: 'fine' }));
    watch.check({ door: null }, () => ({ moment: 'first' }));
    watch.check({ door: null }, () => ({ moment: 'second' }));
    assert.deepStrictEqual(plain(watch.report()), { frames: 3, broken: { 'the door is whole': 2 }, first: { 'the door is whole': { moment: 'first' } } });
    watch.start();
    assert.deepStrictEqual(plain(watch.report()), { frames: 0, broken: {}, first: {} });
  });
  test('pixel-grid: texels are whole device pixels, finer grains give more rows, and the subject keeps near its rows', () => {
    [[480, 1688], [210, 780], [440, 1280], [240, 844]].forEach(([subjectPixels, bufferHeight]) => {
      const grids = ['chunky', 'standard', 'fine'].map((grain) => Kit.pixelGrid.fit(grain, { subjectPixels, subjectHeight: 1.75, bufferHeight }));
      grids.forEach((grid) => {
        assert.ok(Number.isInteger(grid.texelPixels) && grid.texelPixels >= 1);
        assert.ok(Math.abs(grid.rows * grid.texelPixels - bufferHeight) < 1e-9 && Math.abs(grid.texelWorld * grid.subjectRows - 1.75) < 1e-9);
      });
      assert.ok(grids[0].rows <= grids[1].rows && grids[1].rows <= grids[2].rows);
    });
    assert.strictEqual(Kit.pixelGrid.fit('standard', { subjectPixels: 480, subjectHeight: 1.75, bufferHeight: 1688 }).texelPixels, 4);
    assert.throws(() => Kit.pixelGrid.fit('gritty', { subjectPixels: 480, subjectHeight: 1.75, bufferHeight: 1688 }), /no grain "gritty"/);
    const fine = Kit.pixelGrid.settings(Kit.pixelGrid.fit('fine', { subjectPixels: 480, subjectHeight: 1.75, bufferHeight: 1688 }));
    const chunky = Kit.pixelGrid.settings(Kit.pixelGrid.fit('chunky', { subjectPixels: 480, subjectHeight: 1.75, bufferHeight: 1688 }));
    assert.ok(fine.pixelRows > chunky.pixelRows && fine.toneCount > chunky.toneCount && fine.dither > chunky.dither, 'a finer grid carries more tones and more dither');
  });
  test('pixel-grid: a snapped point lands on a whole texel of its own depth', () => {
    const [fov, rows] = [50, 422];
    const point = { x: 0.337, y: -1.218, z: -6.5 };
    const [right, up] = Kit.pixelGrid.snapShift(point, fov, rows);
    const texel = Kit.pixelGrid.texelAt(fov, 6.5, rows);
    [(point.x + right) / texel, (point.y + up) / texel].forEach((texels) => assert.ok(Math.abs(texels - Math.round(texels)) < 1e-9));
    assert.ok(Math.abs(right) <= texel / 2 && Math.abs(up) <= texel / 2, 'never more than half a texel');
    assert.deepStrictEqual(plain(Kit.pixelGrid.snapShift({ x: 1, y: 1, z: 2 }, fov, rows)), [0, 0], 'behind the camera');
  });
  test('paint: a book holds quads with a slot and a tone each; a word is a quad per run; a disc is rings', () => {
    const slots = { grass: 0, sign: 3 };
    const book = Kit.paint.book((ramp) => slots[ramp]);
    book.floor(-1, 1, -2, 2, 0, 'grass', Kit.paint.TONE.base).wall(0, 1, 0, 1, -5, 'sign', Kit.paint.TONE.light);
    assert.strictEqual(book.quads(), 2);
    const { positions, paints } = book.arrays();
    assert.strictEqual(positions.length, 2 * 6 * 3);
    assert.deepStrictEqual(plain(paints.slice(0, 4)), [0, 0.5, 0, 0]);
    assert.deepStrictEqual(plain(paints.slice(24, 28)), [3, 0.8, 0, 0]);
    assert.throws(() => book.quad([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], 'mauve', 0.5), /no slot for the ramp "mauve"/);
    const tea = Kit.paint.runs('TEA');
    assert.strictEqual(tea.columns, 11);
    assert.deepStrictEqual(plain(tea.runs[0]), { row: 0, from: 0, to: 2 }, 'the bar of the T');
    assert.ok(tea.runs.length < 'TEA'.length * 15, 'runs, not dots');
    assert.throws(() => Kit.paint.runs('T@A'), /no "@"/);
    const before = book.quads();
    book.word({ text: 'TEA', x: 0, y: 1, z: 0, dot: 0.1, ramp: 'sign', tone: 0.5 });
    assert.strictEqual(book.quads() - before, tea.runs.length);
    const xs = book.arrays().positions.filter((_value, index) => index % 3 === 0).slice(before * 6);
    assert.ok(Math.abs(Math.min(...xs) + 0.55) < 1e-9 && Math.abs(Math.max(...xs) - 0.55) < 1e-9, 'centred on x');
    const mirrored = Kit.paint.book(() => 0).word({ text: 'T', x: 0, y: 0, z: 0, dot: 1, ramp: 'sign', tone: 0.5, reads: -1 }).arrays().positions;
    assert.ok(Math.max(...mirrored.filter((_value, index) => index % 3 === 0)) > 1.49, 'lettering for a viewer looking the other way runs the other way');
    assert.strictEqual(Kit.paint.book(() => 0).disc({ rings: [[0.5, 'a', 0.2], [1, 'a', 0.5]], sides: 12 }).quads(), 24);
  });
  test('stadium: an end and a surface are painted from data in ramps the module names, and the same every time', () => {
    const named = new Set([...Kit.stadium.RAMPS.surface, ...Kit.stadium.RAMPS.end]);
    const used = new Set();
    const bookOf = () => Kit.paint.book((ramp) => (used.add(ramp), 0));
    const book = bookOf();
    const seats = Kit.stadium.end(book, { edge: -11, toward: 1 });
    assert.ok([...used].every((ramp) => named.has(ramp)), `unnamed ramps: ${[...used].filter((ramp) => !named.has(ramp))}`);
    assert.ok(book.quads() > 300 && book.quads() < 900, `${book.quads()} quads`);
    const zs = book.arrays().positions.filter((_value, index) => index % 3 === 2);
    assert.ok(Math.max(...zs) < -11, 'everything of an end stands behind its edge');
    assert.ok(seats.length > 250 && seats.every((seat) => seat.z < -11 && seat.y > 0 && seat.chance >= 0 && seat.chance < 1));
    const again = Kit.stadium.end(bookOf(), { edge: -11, toward: 1 });
    assert.deepStrictEqual(plain(again.map((seat) => seat.chance)), plain(seats.map((seat) => seat.chance)), 'no random');
    const other = Kit.stadium.end(bookOf(), { edge: 6, toward: -1, turn: 1 });
    assert.ok(other.every((seat) => seat.z > 6) && other[0].chance !== seats[0].chance, 'the other end faces the other way and seats other people');
    const taken = seats.filter((seat) => seat.chance < 0.45).length / seats.length;
    assert.ok(taken > 0.35 && taken < 0.55, `attendance 0.45 seats ${taken}`);
    seats.forEach((seat) => {
      const cards = Kit.stadium.cards(seat);
      assert.ok(cards.length >= 2 && cards.length <= Kit.stadium.CROWD.mostCards && cards.every(({ run, index }) => index < Kit.stadium.CROWD.colors[run]));
    });
    const lively = seats.find((seat) => seat.isLively);
    const lifts = new Set(Array.from({ length: 40 }, (_unused, step) => Kit.stadium.lift(lively, step * 0.1)));
    assert.deepStrictEqual(plain([...lifts].sort()), [0, Kit.stadium.CROWD.bob], 'a lively spectator bobs in two steps, never between');
    assert.strictEqual(Kit.stadium.lift(seats.find((seat) => !seat.isLively), 3.3), 0);
    const pitch = Kit.stadium.surface(bookOf(), { ...Kit.stadium.SURFACE, worn: [{ x: 0, z: 0, across: 0.5, deep: 0.3 }], lines: [{ rect: [-1, 1, 0, 0.1] }, { arc: { x: 0, z: 0, radius: 3, from: -0.5, to: 0.5, steps: 8 } }] });
    assert.strictEqual(pitch.quads(), 25 + 300 + 7 + 1 + 8, 'stripes, dashes, a worn patch, a line and an arc');
  });
  test('spot kick stage: the grid is whole pixels on every screen and the default grain is a step finer than chunky', () => {
    ['games/penalty-stage.js'].forEach(loadKitFile);
    const STAGE = sandbox.SPOT_KICK_STAGE;
    assert.strictEqual(STAGE.LOOK.grain, 'standard');
    SCREENS.forEach((size) => {
      [1, 2].forEach((ratio) => {
        const [chunky, standard, fine] = ['chunky', 'standard', 'fine'].map((grain) => STAGE.gridOf(grain, size, size.h * ratio));
        [chunky, standard, fine].forEach((grid) => assert.ok(Number.isInteger(grid.texelPixels)));
        assert.ok(chunky.rows <= standard.rows && standard.rows <= fine.rows);
        if (ratio === 2) assert.ok(standard.subjectRows >= 90 && standard.subjectRows <= 150, `${size.w}x${size.h}: a character stands ${standard.subjectRows} rows tall`);
      });
    });
    assert.ok(new Set(STAGE.WORLD_RAMPS).size === STAGE.WORLD_RAMPS.length, 'no ramp named twice');
  });
}
// ---- kit/theme.js: the token defaults and the button reset that a stylesheet of the kit puts on the page ----
{
  loadKitFile('kit/theme.js');
  const { TOKEN_DEFAULTS, SKINS, defaultsCss, installDefaults, buttonResetCss, baseTextCss, resolve } = Kit.theme;
  /** The declarations of a one-rule stylesheet, as `{ name: value }`. */
  const declarationsOf = (rule) => Object.fromEntries([...rule.slice(rule.indexOf('{') + 1, rule.lastIndexOf('}')).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
  /** A page with a head that remembers what was appended: enough for `installDefaults`. */
  const pageWithHead = () => {
    const appended = [];
    return { appended, getElementById: (id) => appended.find((element) => element.id === id) || null, createElement: (tagName) => ({ tagName, id: '', textContent: '' }), head: { appendChild: (element) => appended.push(element) } };
  };

  test('theme: the defaults rule gives every token of the table a value, in a selector with no specificity', () => {
    const rule = defaultsCss();
    assert.ok(rule.startsWith(':where(:root) {'), 'a value the page sets on :root, html or body has to win, whichever stylesheet comes first');
    assert.deepStrictEqual(declarationsOf(rule), { ...TOKEN_DEFAULTS }, 'every default is in the rule, unchanged');
    assert.strictEqual(TOKEN_DEFAULTS['--hot'], '#ff5d73', 'the danger colour the components read has a default');
    assert.match(TOKEN_DEFAULTS['--accent-soft'], /var\(--accent\)/, 'the soft accent follows whatever the accent is');
    assert.strictEqual(TOKEN_DEFAULTS['--accent'], '#ffc145', 'an existing default keeps its value');
    assert.strictEqual(defaultsCss({ '--shop-gap': '6px' }), ':where(:root) { --shop-gap: 6px; }', 'any table of defaults is written the same way');
  });

  test('theme: installDefaults puts the defaults on the page once, however often it is called', () => {
    const page = pageWithHead();
    sandbox.document = page;
    try {
      const first = installDefaults();
      const second = installDefaults();
      assert.strictEqual(page.appended.length, 1, 'one <style>, not one per caller');
      assert.strictEqual(first, second, 'the second call hands back the element the first made');
      assert.strictEqual(first.tagName, 'style');
      assert.strictEqual(first.textContent, defaultsCss());
    } finally {
      delete sandbox.document;
    }
  });

  test('theme: buttonResetCss resets only the buttons it is given, at no specificity, and refuses to be given none', () => {
    const css = buttonResetCss(['button.shop-buy', '.shop-tabs button']);
    const [reset, ring] = css.split('\n');
    assert.strictEqual(reset, ':where(button.shop-buy, .shop-tabs button) { font: inherit; color: inherit; border: 0; background: none; cursor: pointer; touch-action: manipulation; }');
    assert.strictEqual(ring, ':where(button.shop-buy:focus-visible, .shop-tabs button:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }');
    assert.doesNotMatch(css.replace(/:where\([^)]*\)/g, ''), /button/, 'no selector stands outside :where(), so the page\'s own rule for a button always wins');
    [undefined, [], [''], ['button.ok', 5], 'button'].forEach((bad) => assert.throws(() => buttonResetCss(bad), /^Error: Kit\.theme\.buttonResetCss: expected a list of CSS selectors but got .*Fix: name the buttons to reset/, `refuses ${JSON.stringify(bad)}`));
  });

  test('theme: baseTextCss gives the theme\'s ink and body face to the elements it is given, at no specificity, and refuses to be given none', () => {
    assert.strictEqual(baseTextCss(['.shop-root', '.shop-sheet']), ':where(.shop-root, .shop-sheet) { color: var(--ink); font-family: var(--body); }');
    assert.doesNotMatch(baseTextCss(['.shop-root']), /font-size|font:/, 'the size of text stays the page\'s');
    [undefined, [], [''], ['.ok', 5], '.shop-root'].forEach((bad) => assert.throws(() => baseTextCss(bad), /^Error: Kit\.theme\.baseTextCss: expected a list of CSS selectors but got .*Fix: name the elements your own trees start at/, `refuses ${JSON.stringify(bad)}`));
  });

  test('theme: a resolved theme still lays the game over the skin over the defaults, the new tokens included', () => {
    const plain = resolve();
    assert.deepStrictEqual({ ...plain.tokens }, { ...TOKEN_DEFAULTS }, 'the default skin is the defaults');
    const worn = resolve({ skin: 'paper', tokens: { '--hot': '#123456' } });
    assert.strictEqual(worn.tokens['--accent'], SKINS.paper.tokens['--accent'], 'the skin beats the default');
    assert.strictEqual(worn.tokens['--hot'], '#123456', 'the game beats both');
    assert.strictEqual(worn.tokens['--accent-soft'], TOKEN_DEFAULTS['--accent-soft'], 'a token the skin leaves alone keeps its default');
  });

  test('components: loading them as classic scripts puts the token defaults and the button reset on the page, and no rule for a bare button', () => {
    // A page of its own: a head that records what is appended, and stand-ins for the libraries kit/ui/core.js reads.
    const appended = [];
    const styleElementStub = () => ({ id: '', textContent: '', append(text) { this.textContent += text; } });
    const inert = () => () => null;
    const page = { console, document: { getElementById: (id) => appended.find((element) => element.id === id) || null, createElement: styleElementStub, head: { appendChild: (element) => appended.push(element) } } };
    Object.assign(page, { preact: { h: inert(), render: inert() }, preactHooks: { useRef: inert(), useEffect: inert() }, htm: { bind: inert }, preactSignals: { signal: inert(), computed: inert(), effect: inert(), batch: inert(), useSignal: inert(), useComputed: inert() } });
    page.window = page;
    vm.createContext(page);
    vm.runInContext('var Kit = { ui: {} };', page);
    ['theme', 'ui/logic', 'ui/core', 'ui/parts-logic', 'ui/anchor-logic', 'ui/popover', 'ui/button', 'ui/tabs'].forEach((name) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', `${name}.js`), 'utf8'), page, { filename: `${name}.js` }));
    assert.deepStrictEqual(appended.map((element) => element.id), ['kit-theme-defaults', 'kit-ui-css'], 'the theme defaults go on the page first, then the library stylesheet');
    const [defaults, library] = appended.map((element) => element.textContent);
    assert.strictEqual(defaults, defaultsCss(), 'every theme token the components read has its default on the page');
    assert.ok(library.startsWith(defaultsCss({ ...page.Kit.ui.UI_TOKEN_DEFAULTS })), 'the --ui-* defaults yield to the page the same way');
    assert.ok(library.includes(buttonResetCss(['button[class^="ui-"]', 'button[class*=" ui-"]', '[class^="ui-"] button', '[class*=" ui-"] button'])), 'the reset reaches a button that is a component and a button inside one');
    assert.ok(library.includes(baseTextCss(['.ui-host'])), 'what mount renders into has the theme\'s ink and body face, so text a component leaves inherited is not the page\'s black serif');
    assert.match(library, /:where\(\.ui-button\) \{/, 'control: the Button rules are in the same stylesheet');
    assert.match(library, /:where\(\.ui-tablist \[role="tab"\]\) \{/, 'control: so are the Tabs rules');
    const tooltipRule = library.split('\n').find((line) => line.includes('.ui-tooltip:hover .ui-tip'));
    assert.ok(tooltipRule, 'control: the Tooltip rules are in the same stylesheet');
    assert.match(tooltipRule, /\.ui-tooltip:focus-visible \.ui-tip/, 'a keyboard-focused tooltip itself shows its tip');
    assert.match(tooltipRule, /\.ui-tooltip:has\(:focus-visible\) \.ui-tip/, 'a keyboard-focused child of a tooltip shows its tip');
    assert.doesNotMatch(tooltipRule, /:focus-within|:active/, 'a mouse press or a focus that is not keyboard focus does not keep the tip shown');
    // Every selector of every rule, one per comma; a bare button is `button` alone, with or without a pseudo-class.
    const selectors = library.match(/[^{}]+(?=\{)/g).flatMap((list) => list.split(',')).map((selector) => selector.trim().replace(/^html body :where\((.*)\)$/, '$1'));
    assert.ok(selectors.includes('.ui-button') && selectors.length > 20, 'control: the rules were read');
    assert.deepStrictEqual(selectors.filter((selector) => /^button(:[^\s]*)?$/.test(selector)), [], 'no rule selects a bare button, so a page\'s own buttons are never restyled');
  });

  test('views: the first view drawn puts the token defaults, the reset of the views\' buttons and their base text on the page', () => {
    // A page of its own again: the views build plain elements, so an element needs only what an empty list touches.
    const appended = [];
    const elementStub = () => ({ id: '', className: '', textContent: '', append() {} });
    const page = { console, document: { getElementById: (id) => appended.find((element) => element.id === id) || null, createElement: elementStub, head: { appendChild: (element) => appended.push(element) } } };
    page.window = page;
    vm.createContext(page);
    vm.runInContext('var Kit = {};', page);
    ['theme', 'views'].forEach((name) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', `${name}.js`), 'utf8'), page, { filename: `${name}.js` }));
    assert.deepStrictEqual(appended, [], 'loading the file puts nothing on the page');
    page.Kit.views.progressList(() => [], []);
    page.Kit.views.progressList(() => [], []);
    assert.deepStrictEqual(appended.map((element) => element.id), ['kit-theme-defaults', 'kit-views-css'], 'the theme defaults first, then the views\' stylesheet, once each');
    const [defaults, views] = appended.map((element) => element.textContent);
    assert.strictEqual(defaults, defaultsCss());
    assert.ok(views.includes(defaultsCss({ '--view-good': '#7ddc8a', '--view-bad': '#ff7a85', '--view-node-height': '104px', '--view-reel-row': '52px', '--view-reel-ease': 'cubic-bezier(0.12, 0.72, 0.12, 1)' })), 'the --view-* defaults keep their values and yield to the page');
    assert.ok(views.includes(buttonResetCss(['button[class^="kv-"]', 'button[class*=" kv-"]'])), 'the reset reaches the buttons the views draw, and only those');
    const outermost = (start) => `${start}:not([class^="kv-"] *, [class*=" kv-"] *)`;
    assert.ok(views.includes(baseTextCss([outermost('[class^="kv-"]'), outermost('[class*=" kv-"]')])), 'the outermost element of a view has the theme\'s ink and body face');
    assert.match(views, /\.kv-entry \{/, 'control: the views\' own rules are in the same stylesheet');
  });

  test('demo page: every theme token index.html sets for its first paint has the kit\'s default value', () => {
    const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const rootRule = /:root\s*\{[^}]*\}/.exec(page)[0];
    const onPage = declarationsOf(rootRule.replace(/\/\*[\s\S]*?\*\//g, ''));
    const shared = Object.keys(onPage).filter((name) => name in TOKEN_DEFAULTS);
    assert.ok(shared.length >= 19 && shared.includes('--hot'), `the reader found the page's tokens (${shared.length} shared with the kit)`);
    shared.forEach((name) => assert.strictEqual(onPage[name], TOKEN_DEFAULTS[name], `index.html sets ${name} to a value of its own; the kit's default (kit/theme.js TOKEN_DEFAULTS) is the one home of it`));
  });
}
// ---- kit/ui/core.js and kit/sfx.js: views without a page ----
{
  const readFile = (relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');
  /** A context holding the kit and the component libraries a page would have loaded, with no document: a Node test. */
  const componentContext = (componentFiles = ['ui/parts-logic', 'ui/button']) => {
    const context = { console, performance, localStorage: { getItem: () => null, setItem: () => {} } };
    context.window = context;
    vm.createContext(context);
    ['preact.umd.min.js', 'hooks.umd.js', 'htm.umd.js', 'signals-core.min.js', 'signals.min.js'].forEach((file) => vm.runInContext(readFile(`vendor/ui/${file}`), context, { filename: file }));
    vm.runInContext(readFile('kit/core.js'), context, { filename: 'core.js' });
    vm.runInContext('Kit.ui = {};', context);
    ['theme', 'ui/logic', 'ui/core', 'sfx'].forEach((name) => vm.runInContext(readFile(`kit/${name}.js`), context, { filename: `${name}.js` }));
    componentFiles.forEach((name) => vm.runInContext(readFile(`kit/${name}.js`), context, { filename: `${name}.js` }));
    return context;
  };

  test('components in Node: the kit hands out its element maker, fragment and hooks, and a component draws without a page', () => {
    const context = componentContext();
    const { ui } = context.Kit;
    assert.strictEqual(ui.createElement, context.preact.h, 'the element maker is Preact\'s h');
    assert.strictEqual(ui.Fragment, context.preact.Fragment, 'the fragment is Preact\'s Fragment');
    ['useState', 'useReducer', 'useEffect', 'useLayoutEffect', 'useRef', 'useImperativeHandle', 'useMemo', 'useCallback', 'useContext', 'useDebugValue', 'useId', 'useErrorBoundary', 'useSignal', 'useComputed'].forEach((name) => assert.strictEqual(typeof ui[name], 'function', `Kit.ui.${name} is a hook`));
    assert.strictEqual(typeof ui.Button, 'function', 'a component loaded where there is no document');
    const drawn = ui.Button({ variant: 'primary', children: 'Save' });
    assert.strictEqual(drawn.type, 'button');
    assert.strictEqual(drawn.props['data-variant'], 'primary');
    assert.match(JSON.stringify(drawn, (key, value) => (typeof value === 'function' ? '[fn]' : value)), /Save/);
    assert.strictEqual(context.document, undefined, 'no page was needed');
  });

  test('readView: all the words, the props a component was given, and the values under an attribute', () => {
    const context = componentContext();
    const { createElement, Fragment, html, readView } = context.Kit.ui;
    let calls = 0;
    const Stop = (props) => { calls += 1; return createElement('em', null, props.children); };
    const view = createElement('div', { class: 'row', 'data-role': 'list' },
      createElement(Stop, { 'data-tone': 'warn', disabled: undefined, onClick: () => {} }, 'Save'),
      ' and ', 3, null, false,
      createElement(Fragment, null, createElement('span', { 'aria-pressed': false }, 'Picked')),
      [createElement('b', { title: 'Note' }, 'now')],
    );
    const drawn = readView(view);
    assert.strictEqual(calls, 0, 'a component in the tree is not called');
    assert.strictEqual(drawn.text, 'rowlistwarnSave and 3PickedNotenow', 'strings and numbers in props and children, in order; what draws nothing adds nothing');
    assert.deepStrictEqual(Array.from(drawn.propsOf(Stop), (props) => ({ 'data-tone': props['data-tone'], disabled: props.disabled, children: props.children })), [{ 'data-tone': 'warn', disabled: undefined, children: 'Save' }]);
    assert.deepStrictEqual(Array.from(drawn.attributesOf('data-tone')), ['warn']);
    assert.deepStrictEqual(Array.from(drawn.attributesOf('disabled')), [undefined], 'an attribute put there with nothing under it is still a value');
    assert.deepStrictEqual(Array.from(drawn.attributesOf('data-role')), ['list']);
    assert.deepStrictEqual(Array.from(drawn.attributesOf('aria-pressed')), [false]);
    assert.deepStrictEqual(Array.from(drawn.attributesOf('missing')), [], 'an attribute left out has no value');
    assert.deepStrictEqual(Array.from(drawn.propsOf(() => null)), []);
    assert.throws(() => drawn.propsOf('Stop'), /propsOf needs a component function/);
    assert.throws(() => drawn.attributesOf(''), /attributesOf needs/);
    const template = html`<p class="note">Hello ${'Wren'}</p>`;
    assert.match(readView(template).text, /Hello Wren/);
    assert.deepStrictEqual(Array.from(readView(template).attributesOf('class')), ['note']);
    const keyed = createElement('li', { key: 'row-7', class: 'item' }, 'One');
    assert.strictEqual(readView(keyed).text, 'row-7itemOne', 'a key is a value of the node, as it was in a template');
    assert.deepStrictEqual(Array.from(readView(keyed).attributesOf('key')), ['row-7']);
    const Keyed = () => null;
    assert.strictEqual(readView(createElement(Keyed, { key: 'item-3', label: 'Three' })).propsOf(Keyed)[0].key, 'item-3');
  });

  test('sfx: loads where there is no page, and adds its two unlock listeners only where window has listeners', () => {
    assert.strictEqual(typeof componentContext().Kit.sfx.play, 'function', 'sound loads with no page and no listeners');
    const listeners = [];
    const page = { console, performance, addEventListener: (type) => listeners.push(type) };
    page.window = page;
    vm.createContext(page);
    vm.runInContext(readFile('kit/core.js'), page, { filename: 'core.js' });
    vm.runInContext(readFile('kit/sfx.js'), page, { filename: 'sfx.js' });
    assert.deepStrictEqual(listeners, ['pointerdown', 'keydown']);
    assert.strictEqual(typeof page.Kit.sfx.play, 'function');
  });

  // ---- kit/ui small parts: the same tests with no browser, through readView ----
  /** The small parts, with every file they load. */
  const smallPartsContext = () => componentContext(['ui/parts-logic', 'ui/popover', 'ui/keycap', 'ui/icon', 'ui/chip', 'ui/button', 'ui/choice-row', 'ui/action-row', 'ui/section']);
  /** The error a call throws, as text ('' when it does not throw). */
  const refusalOf = (call) => {
    try {
      call();
      return '';
    } catch (error) {
      return error.message;
    }
  };

  test('Icon: draws a path or a name from the caller\'s table, hidden from screen readers', () => {
    const { ui } = smallPartsContext().Kit;
    const icons = { check: 'M5 12.5l4.5 4.5L19 7' };
    const direct = ui.readView(ui.Icon({ path: icons.check }));
    assert.deepStrictEqual(Array.from(direct.attributesOf('viewBox')), ['0 0 24 24'], 'the 24-unit square is the icon\'s box');
    assert.deepStrictEqual(Array.from(direct.attributesOf('d')), [icons.check], 'the path is drawn as given');
    assert.deepStrictEqual(Array.from(direct.attributesOf('aria-hidden')), ['true'], 'an icon is decoration; its control is named in words');
    const named = ui.readView(ui.Icon({ name: 'check', icons }));
    assert.deepStrictEqual(Array.from(named.attributesOf('d')), [icons.check], 'a name looks up the caller\'s table');
    assert.match(refusalOf(() => ui.Icon({ name: 'nope', icons })), /there is no icon "nope".*check/, 'a missing name lists the names the table has');
    assert.match(refusalOf(() => ui.Icon({ name: 'check' })), /icons/, 'a name without a table is refused with the fix');
    assert.match(refusalOf(() => ui.Icon({ name: 'toString', icons })), /there is no icon "toString"/, 'only the table\'s own names count, not what every object inherits');
    assert.match(refusalOf(() => ui.Icon({})), /path/, 'an icon with neither path nor name is refused');
    assert.match(refusalOf(() => ui.Icon({ path: icons.check, name: 'check', icons })), /either path or name/, 'giving both is refused rather than silently picking one');
  });

  test('breakdownRowsOf: a base shown plain, each part signed, the total plain unless asked to be signed', () => {
    const { uiLogic } = smallPartsContext().Kit;
    const armour = uiLogic.breakdownRowsOf({ base: { label: 'Base', amount: 10 }, terms: [{ label: 'Dexterity', amount: 2 }, { label: 'Heavy pack', amount: -1 }, { label: 'Shield', amount: 0 }], total: { label: 'Armour', amount: 11 } });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(armour)), {
      lines: [{ label: 'Base', shown: '10' }, { label: 'Dexterity', shown: '+2' }, { label: 'Heavy pack', shown: '\u{2212}1' }, { label: 'Shield', shown: '+0' }],
      total: { label: 'Armour', shown: '11' },
    }, 'a part is signed with a true minus sign; the base and the total are plain numbers');
    const toHit = uiLogic.breakdownRowsOf({ terms: [{ label: 'Strength', amount: 3 }, { label: 'Proficiency', amount: 2 }], total: { label: 'To hit', amount: 5, signed: true } });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(toHit.total)), { label: 'To hit', shown: '+5' }, 'a bonus made of bonuses asks for a signed total');
    assert.strictEqual(toHit.lines[0].shown, '+3', 'with no base, the first part is a part and is signed');
    const written = uiLogic.breakdownRowsOf({ terms: [{ label: 'Weapon', amount: '1d8' }], total: { label: 'Damage', amount: '1d8 + 3' } });
    assert.deepStrictEqual([written.lines[0].shown, written.total.shown], ['1d8', '1d8 + 3'], 'an amount written as text is shown as written');
    assert.strictEqual(uiLogic.breakdownRowsOf({ terms: [], base: { label: 'Speed', amount: 30 }, total: { amount: 30 } }).total.label, 'Total', 'a total without a label is called Total');
  });

  test('breakdownRowsOf: refuses what it cannot show, naming the line and the fix', () => {
    const { uiLogic } = smallPartsContext().Kit;
    assert.match(refusalOf(() => uiLogic.breakdownRowsOf({ terms: [{ label: 'Dexterity', amount: 2 }] })), /total.*fix/, 'a breakdown without a total');
    assert.match(refusalOf(() => uiLogic.breakdownRowsOf({ terms: [], total: { amount: 1 } })), /nothing to add up.*fix/, 'a total made of nothing');
    assert.match(refusalOf(() => uiLogic.breakdownRowsOf({ terms: [{ label: ' ', amount: 2 }], total: { amount: 2 } })), /terms\[0\]\.label/, 'a part without a name');
    assert.match(refusalOf(() => uiLogic.breakdownRowsOf({ terms: [{ label: 'Luck', amount: Number.NaN }], total: { amount: 2 } })), /terms\[0\]\.amount/, 'an amount that is not a number');
    assert.match(refusalOf(() => uiLogic.breakdownRowsOf({ terms: 'Dexterity', total: { amount: 2 } })), /terms.*list/, 'terms that are not a list');
    assert.strictEqual(refusalOf(() => uiLogic.breakdownRowsOf({ terms: [{ label: 'Luck', amount: 1 }], total: { amount: 1 } })), '', 'the accept arm: a well-formed breakdown is not refused');
  });

  test('Breakdown: one named line per part and a total line, the amounts apart from the names', () => {
    const { ui } = smallPartsContext().Kit;
    const drawn = ui.readView(ui.Breakdown({ title: 'Armour', base: { label: 'Base', amount: 10 }, terms: [{ label: 'Dexterity', amount: 2 }], total: { label: 'Armour', amount: 12 } }));
    assert.deepStrictEqual(Array.from(drawn.attributesOf('class')), ['ui-breakdown', 'ui-breakdown-title', 'ui-breakdown-lines', 'ui-breakdown-line', 'ui-breakdown-line', 'ui-breakdown-line ui-breakdown-total'], 'a title, the list, two parts and the total');
    assert.strictEqual(drawn.text.replace(/ui-breakdown(-title|-lines|-line|-total)?|\s/g, ''), 'ArmourBase10Dexterity+2Armour12', 'the words in reading order');
    assert.ok(Array.from(drawn.attributesOf('data-total')).length === 1, 'the total line is marked as the total');
  });

  test('Popover: a figure or a row as the trigger needs a spoken name, and a trigger and a label are not both given', () => {
    const { ui } = smallPartsContext().Kit;
    assert.match(refusalOf(() => ui.Popover({ trigger: '14', children: 'Base 10' })), /name.*fix/, 'a bare figure would be read as "14"; the refusal asks for a name such as "Armour 14, how it is worked out"');
    assert.match(refusalOf(() => ui.Popover({ trigger: '14', name: 'Armour 14', label: 'Armour', children: 'Base 10' })), /either.*label.*trigger/, 'both a label and a trigger');
  });

  test('Keycap: draws the key as a kbd with its own class', () => {
    const { ui } = smallPartsContext().Kit;
    const drawn = ui.readView(ui.Keycap({ keys: 'Enter' }));
    assert.deepStrictEqual(Array.from(drawn.attributesOf('class')), ['ui-keycap']);
    assert.ok(drawn.text.includes('Enter'));
    assert.deepStrictEqual(Array.from(ui.readView(ui.Keycap({ keys: 'Esc', class: 'mine' })).attributesOf('class')), ['ui-keycap mine']);
    assert.match(refusalOf(() => ui.Keycap({ keys: '  ' })), /keys/, 'blank key text is refused');
    assert.match(refusalOf(() => ui.Keycap({})), /keys/);
  });

  test('Chip: a pill with an optional semantic tone', () => {
    const { ui } = smallPartsContext().Kit;
    const plain = ui.readView(ui.Chip({ children: 'Steady' }));
    assert.deepStrictEqual(Array.from(plain.attributesOf('class')), ['ui-chip']);
    assert.ok(Array.from(plain.attributesOf('data-tone')).every((tone) => tone === undefined), 'no tone leaves the attribute out');
    assert.ok(plain.text.includes('Steady'));
    const good = ui.Chip({ tone: 'good', children: 'Ready' });
    assert.strictEqual(good.props['data-tone'], 'good');
    const signalTone = ui.Chip({ tone: ui.signal('bad'), children: 'Blocked' });
    assert.strictEqual(signalTone.props['data-tone'], 'bad', 'a signal tone is read');
    assert.match(refusalOf(() => ui.Chip({ tone: 'loud', children: 'X' })), /good.*warn.*bad/, 'an unknown tone is refused naming the tones');
  });

  test('uiLogic choiceRowChecked: takes a labelled row, refuses duplicate ids, two chosen choices and malformed rows', () => {
    const { uiLogic } = smallPartsContext().Kit;
    const options = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
    assert.deepStrictEqual(JSON.parse(JSON.stringify(uiLogic.choiceRowChecked({ label: 'Pick', options }))), { label: 'Pick', options });
    assert.match(refusalOf(() => uiLogic.choiceRowChecked({ label: '', options })), /label/, 'an unnamed row is refused');
    assert.match(refusalOf(() => uiLogic.choiceRowChecked({ label: 'Pick', options: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }] })), /id "a".*used twice/, 'an id used twice is named');
    assert.match(refusalOf(() => uiLogic.choiceRowChecked({ label: 'Pick', options: [{ id: 'a', label: 'A', selected: true }, { id: 'b', label: 'B', selected: true }] })), /one option|at most one|selected/, 'two chosen choices are refused');
    assert.match(refusalOf(() => uiLogic.choiceRowChecked({ label: 'Pick', options: [{ id: 'a', label: 'A', hint: 7 }] })), /hint/, 'a hint that is not text is refused');
    assert.match(refusalOf(() => uiLogic.choiceRowChecked({ label: 'Pick', options: 'nope' })), /options/, 'options that are not a list are refused');
  });

  test('uiLogic choiceRowMoved: arrows step and wrap, skip disabled choices, Home and End jump', () => {
    const { uiLogic } = smallPartsContext().Kit;
    const options = [{ id: 'a', label: 'A', selected: true }, { id: 'b', label: 'B' }, { id: 'c', label: 'C', disabled: true }, { id: 'd', label: 'D' }];
    assert.strictEqual(uiLogic.choiceRowMoved(options, 'a', 'ArrowRight'), 'b');
    assert.strictEqual(uiLogic.choiceRowMoved(options, 'b', 'ArrowRight'), 'd', 'skips the disabled choice');
    assert.strictEqual(uiLogic.choiceRowMoved(options, 'd', 'ArrowRight'), 'a', 'wraps to the first enabled choice');
    assert.strictEqual(uiLogic.choiceRowMoved(options, 'a', 'ArrowLeft'), 'd', 'wraps backwards past the disabled choice');
    assert.strictEqual(uiLogic.choiceRowMoved(options, 'a', 'End'), 'd', 'End lands on the last choice that can be chosen');
    assert.strictEqual(uiLogic.choiceRowMoved(options, 'd', 'Home'), 'a');
    assert.strictEqual(uiLogic.choiceRowMoved(options, 'a', 'x'), null, 'other keys do not move');
    assert.strictEqual(uiLogic.choiceRowMoved(options, undefined, 'ArrowLeft'), 'd', 'from no choice a backward arrow starts at the last enabled choice');
  });

  test('ChoiceRow: one radio group, one tab stop, hints and disabled options', () => {
    const { ui } = smallPartsContext().Kit;
    const options = [{ id: 'name', label: 'Name', hint: 'A to Z', selected: true }, { id: 'size', label: 'Size' }, { id: 'locked', label: 'Manual', disabled: true }];
    const drawn = ui.readView(ui.ChoiceRow({ label: 'Sort order', options, onChoose: () => {} }));
    assert.deepStrictEqual(Array.from(drawn.attributesOf('role')), ['radiogroup', 'radio', 'radio', 'radio'], 'the row is a radio group of radio choices');
    assert.strictEqual(Array.from(drawn.attributesOf('aria-labelledby')).length, 1, 'the group is named by its label');
    assert.ok(drawn.text.includes('Sort order'));
    assert.deepStrictEqual(Array.from(drawn.attributesOf('aria-checked')), ['true', 'false', 'false']);
    assert.deepStrictEqual(Array.from(drawn.attributesOf('aria-disabled')).filter((value) => value !== undefined), ['true'], 'disabled is said, not hidden from focus moves');
    assert.deepStrictEqual(Array.from(drawn.attributesOf('tabindex')), [0, -1, -1], 'only the chosen choice is in the Tab order');
    const secondChosen = options.map((option) => ({ ...option, selected: option.id === 'size' }));
    assert.deepStrictEqual(Array.from(ui.readView(ui.ChoiceRow({ label: 'Sort order', options: secondChosen })).attributesOf('tabindex')), [-1, 0, -1], 'the Tab stop follows the chosen choice, not the first');
    const noneChosen = options.map((option) => ({ ...option, selected: false }));
    assert.deepStrictEqual(Array.from(ui.readView(ui.ChoiceRow({ label: 'Sort order', options: noneChosen })).attributesOf('tabindex')), [0, -1, -1], 'with nothing chosen the first enabled choice is the Tab stop');
    assert.deepStrictEqual(Array.from(drawn.attributesOf('title')).filter((value) => value !== undefined), ['A to Z'], 'an option hint is its hover title');
    assert.throws(() => ui.ChoiceRow({ label: 'Sort', options: [{ id: 'a', label: 'A', selected: true }, { id: 'b', label: 'B', selected: true }], onChoose: () => {} }), /one option|at most one|selected/, 'two chosen options are refused');
  });

  test('ChoiceRow: a press plays the click unless the caller silences it, and a disabled choice is not chosen', () => {
    const page = smallPartsContext();
    const { ui } = page.Kit;
    const played = [];
    page.Kit.sfx.play = (name) => played.push(name);
    const options = [{ id: 'name', label: 'Name', selected: true }, { id: 'size', label: 'Size' }, { id: 'locked', label: 'Manual', disabled: true }];
    const pressOption = (props, index) => {
      const chosen = [];
      const radios = ui.readView(ui.ChoiceRow({ ...props, options, onChoose: (id) => chosen.push(id) })).attributesOf('onClick');
      radios[index]({ stopPropagation: () => {} });
      return chosen;
    };
    assert.deepStrictEqual(pressOption({ label: 'Sort' }, 1), ['size'], 'a press hands back the id');
    assert.deepStrictEqual(played, ['click'], 'the click is played by default');
    played.length = 0;
    assert.deepStrictEqual(pressOption({ label: 'Sort', sound: null }, 1), ['size']);
    assert.deepStrictEqual(played, [], 'sound null keeps the press silent');
    assert.deepStrictEqual(pressOption({ label: 'Sort', sound: 'tick' }, 2), [], 'a disabled choice is not chosen');
    assert.deepStrictEqual(pressOption({ label: 'Sort', sound: 'tick' }, 0), ['name']);
    assert.deepStrictEqual(played, ['tick'], 'a named sound is the one played');
  });

  test('ActionRow: lays buttons in a row and refuses two primary buttons', () => {
    const { ui } = smallPartsContext().Kit;
    const html = ui.html;
    const row = ui.ActionRow({ children: [html`<${ui.Button}>Cancel<//>`, html`<${ui.Button} variant="primary">Save<//>`] });
    const drawn = ui.readView(row);
    assert.deepStrictEqual(Array.from(drawn.attributesOf('class')), ['ui-action-row']);
    assert.strictEqual(drawn.propsOf(ui.Button).length, 2, 'the row keeps its buttons as given');
    assert.match(refusalOf(() => ui.ActionRow({ children: [html`<${ui.Button} variant="primary">A<//>`, html`<${ui.Button} variant="primary">B<//>`] })), /primary/, 'two primary buttons are refused');
    assert.doesNotThrow(() => ui.ActionRow({ children: html`<${ui.Fragment}><${ui.Button} variant="quiet">A<//><${ui.Button} variant="primary">B<//><//>` }), 'a primary inside a fragment counts once');
    assert.match(refusalOf(() => ui.ActionRow({ children: html`<${ui.Fragment}><${ui.Button} variant="primary">A<//><${ui.Button} variant="primary">B<//><//>` })), /primary/, 'two inside a fragment are refused too');
  });

  test('Section, Heading and Note: a group, its heading level and one quiet note', () => {
    const { ui } = smallPartsContext().Kit;
    const section = ui.readView(ui.Section({ heading: 'Loadout', children: ui.Note({ children: 'One quiet line.' }) }));
    assert.ok(Array.from(section.attributesOf('class')).includes('ui-section'), 'the group is a section with its own class');
    assert.ok(section.text.includes('Loadout'));
    assert.strictEqual(ui.Heading({ level: 4, children: 'Gear' }).type, 'h4', 'level picks the heading tag');
    assert.deepStrictEqual(Array.from(ui.readView(ui.Heading({ children: 'Default' })).attributesOf('class')), ['ui-heading']);
    assert.strictEqual(ui.Heading({ children: 'Default' }).type, 'h3', 'a group heading defaults to level three');
    assert.strictEqual(ui.readView(ui.Section({ heading: 'Level', level: 4 })).propsOf(ui.Heading)[0].level, 4, 'a section hands its level to its heading');
    assert.match(refusalOf(() => ui.Heading({ level: 7, children: 'Too deep' })), /1 to 6/, 'a level outside 1 to 6 is refused');
    assert.match(refusalOf(() => ui.Heading({ level: 2.5, children: 'Half' })), /whole number|1 to 6/, 'a level that is not whole is refused');
    const note = ui.Note({ tone: 'warn', children: 'Check this.' });
    assert.deepStrictEqual(Array.from(ui.readView(note).attributesOf('data-tone')), ['warn']);
    assert.match(refusalOf(() => ui.Note({ tone: 'loud', children: 'X' })), /good.*warn.*bad/, 'an unknown tone is refused');
  });

  test('Button: an icon before the words, a key cap after them, and a hint drawn with Tooltip', () => {
    const { ui } = smallPartsContext().Kit;
    const icon = ui.createElement(ui.Icon, { path: 'M5 12l5 5l9-10' });
    const withExtras = ui.Button({ keys: 'Enter', icon, children: 'Save' });
    const drawn = ui.readView(withExtras);
    assert.ok(Array.from(drawn.attributesOf('class')).includes('ui-button'));
    assert.ok(Array.from(drawn.attributesOf('class')).includes('ui-button-body'));
    assert.ok(Array.from(drawn.attributesOf('class')).includes('ui-button-icon'));
    assert.strictEqual(drawn.propsOf(ui.Keycap).length, 1, 'a key cap is drawn after the words');
    assert.strictEqual(drawn.propsOf(ui.Keycap)[0].keys, 'Enter');
    assert.strictEqual(drawn.propsOf(ui.Icon).length, 1, 'the icon slot is drawn');
    assert.ok(drawn.text.includes('Save'));
    const hinted = ui.Button({ hint: 'Saves the current draft', children: 'Save' });
    assert.strictEqual(hinted.type, ui.Tooltip, 'a hint is drawn with the kit\'s Tooltip');
    const tip = ui.readView(hinted);
    assert.strictEqual(tip.propsOf(ui.Tooltip)[0].text, 'Saves the current draft');
    assert.ok(tip.text.includes('Saves the current draft'));
    assert.strictEqual(ui.Button({ children: 'Plain' }).type, 'button', 'a button with none of the three is still the native button');
    assert.deepStrictEqual(Array.from(ui.readView(ui.Button({ children: 'Plain' })).attributesOf('type')), ['button'], 'a button is type button by default');
    assert.deepStrictEqual(Array.from(ui.readView(ui.Button({ type: 'submit', children: 'Send' })).attributesOf('type')), ['submit'], 'a form can ask for a submit button');
  });

  test('Button: pointer and focus handlers pass through; unavailable, expanded and keyShortcuts reach the native button', () => {
    const { ui } = smallPartsContext().Kit;
    const handler = () => {};
    const drawn = ui.readView(ui.Button({ children: 'Explain', onPointerEnter: handler, onPointerLeave: handler, onFocus: handler, onBlur: handler }));
    ['onPointerEnter', 'onPointerLeave', 'onFocus', 'onBlur'].forEach((name) => {
      assert.strictEqual(drawn.attributesOf(name)[0], handler, `the button passes ${name} through`);
    });
    const pressed = [];
    const unavailable = ui.readView(ui.Button({ unavailable: true, onClick: () => pressed.push('press'), children: 'Unavailable' }));
    assert.deepStrictEqual(Array.from(unavailable.attributesOf('aria-disabled')).filter((value) => value !== undefined), ['true'], 'unavailable says aria-disabled');
    assert.deepStrictEqual(Array.from(unavailable.attributesOf('disabled')).filter(Boolean), [], 'unavailable is not a native disabled button');
    unavailable.attributesOf('onClick')[0]({ stopPropagation: () => {} });
    assert.deepStrictEqual(pressed, ['press'], 'a press of an unavailable button still reaches onClick');
    const disabled = ui.readView(ui.Button({ disabled: true, children: 'Disabled' }));
    assert.deepStrictEqual(Array.from(disabled.attributesOf('disabled')).filter(Boolean), [true], 'disabled is a native disabled button');
    assert.deepStrictEqual(Array.from(disabled.attributesOf('aria-disabled')).filter((value) => value !== undefined), [], 'disabled is not marked unavailable');
    assert.deepStrictEqual(Array.from(ui.readView(ui.Button({ expanded: true, children: 'Open' })).attributesOf('aria-expanded')), ['true']);
    assert.deepStrictEqual(Array.from(ui.readView(ui.Button({ expanded: false, children: 'Shut' })).attributesOf('aria-expanded')), ['false']);
    assert.deepStrictEqual(Array.from(ui.readView(ui.Button({ children: 'Plain' })).attributesOf('aria-expanded')).filter((value) => value !== undefined), [], 'expanded is left out when not given');
    assert.deepStrictEqual(Array.from(ui.readView(ui.Button({ keyShortcuts: 'Alt+K', children: 'Shortcut' })).attributesOf('aria-keyshortcuts')), ['Alt+K'], 'keyShortcuts is announced as aria-keyshortcuts');
  });

  test('Button: a drawn key cap is hidden from the accessible name and its key is announced as aria-keyshortcuts', () => {
    const { ui } = smallPartsContext().Kit;
    const shortcutOf = (props) => Array.from(ui.readView(ui.Button(props)).attributesOf('aria-keyshortcuts'));
    const capped = ui.readView(ui.Button({ keys: 'Enter', children: 'Yes, end it' }));
    assert.strictEqual(capped.propsOf(ui.Keycap)[0].decorative, true, 'the button draws its key cap as decoration');
    assert.deepStrictEqual(Array.from(ui.readView(ui.Keycap({ keys: 'Enter', decorative: true })).attributesOf('aria-hidden')), ['true'], 'a decorative cap is aria-hidden');
    assert.deepStrictEqual(Array.from(ui.readView(ui.Keycap({ keys: 'Enter' })).attributesOf('aria-hidden')).filter((value) => value !== undefined), [], 'a cap on its own is still read');
    assert.deepStrictEqual(shortcutOf({ keys: 'Enter', children: 'Yes, end it' }), ['Enter'], 'the cap\'s key is announced as the shortcut');
    assert.deepStrictEqual(shortcutOf({ keys: 'Esc', children: 'Close' }), ['Escape'], 'a short cap label is announced by its key name');
    assert.deepStrictEqual(shortcutOf({ keys: 'K', hideKeycap: true, children: 'Hold' }), ['K'], 'a hidden cap\'s key still works, so it is still announced');
    assert.deepStrictEqual(shortcutOf({ keys: 'K', keyShortcuts: 'Alt+K', children: 'Both' }), ['Alt+K'], 'keyShortcuts wins over the cap\'s key');
    assert.deepStrictEqual(shortcutOf({ children: 'Plain' }).filter((value) => value !== undefined), [], 'no cap and no keyShortcuts: no shortcut is announced');
  });

  test('Button: a hidden key cap can keep its space so the button does not change width', () => {
    const { ui } = smallPartsContext().Kit;
    const shown = ui.readView(ui.Button({ keys: 'K', children: 'Hold' }));
    assert.strictEqual(shown.propsOf(ui.Keycap).length, 1, 'a key cap is drawn by default');
    assert.deepStrictEqual(Array.from(shown.attributesOf('data-keycap-hidden')).filter((value) => value !== undefined), [], 'a shown key cap is not marked hidden');
    const idle = ui.readView(ui.Button({ keys: 'K', hideKeycap: true, keepKeycapSpace: true, children: 'Hold' }));
    assert.strictEqual(idle.propsOf(ui.Keycap).length, 1, 'an idle key cap stays drawn to keep its space');
    assert.deepStrictEqual(Array.from(idle.attributesOf('data-keycap-hidden')), ['true'], 'the button marks the key cap hidden');
    const gone = ui.readView(ui.Button({ keys: 'K', hideKeycap: true, children: 'Hold' }));
    assert.strictEqual(gone.propsOf(ui.Keycap).length, 0, 'without keepKeycapSpace a hidden key cap is not drawn');
    assert.strictEqual(ui.readView(ui.Button({ keys: 'K', hideKeycap: ui.signal(true), keepKeycapSpace: true, children: 'Hold' })).propsOf(ui.Keycap).length, 1, 'hideKeycap may be a signal');
  });

  // ---- kit/ui forms and lists: InlineForm, Rows, Row, Empty line, Card head and foot, TextField ----
  /** The forms and lists parts, with every file they load. */
  const formsContext = () => componentContext(['ui/parts-logic', 'ui/popover', 'ui/keycap', 'ui/icon', 'ui/chip', 'ui/button', 'ui/action-row', 'ui/section', 'ui/layout', 'ui/collection', 'ui/form-logic', 'ui/field', 'ui/inline-form', 'ui/rows', 'ui/measure']);
  const formsRefusalOf = (call) => {
    try {
      call();
      return '';
    } catch (error) {
      return error.message;
    }
  };
  /** Calls a component that uses hooks the way a renderer does, so its view reads through readView without a page. */
  const componentWithHooks = (context, call) => {
    const component = { __H: { __: [], __h: [] }, __h: [] };
    context.preact.options.__r({ __c: component });
    try {
      return call();
    } finally {
      context.preact.options.__b({});
    }
  };
  /**
   * Draws one component again with the same hook state, the way a parent's redraw does in a page, with no page.
   * @param {Object} context from componentContext
   * @returns {function(function(): *): *} draws the component body
   */
  const componentRenderer = (context) => {
    const component = { __H: { __: [], __h: [] }, __h: [], setState() {}, shouldComponentUpdate() { return true; } };
    return (call) => {
      context.preact.options.__r({ __c: component });
      try {
        return call();
      } finally {
        context.preact.options.__b({});
      }
    };
  };

  test('InlineForm: one line of fields and a submit button; Enter or a press submits unless canSubmit is false', () => {
    const { ui } = formsContext().Kit;
    const sent = [];
    const form = ui.InlineForm({ onSubmit: () => sent.push('sent'), submitLabel: 'Add item', children: ui.createElement('input', { id: 'item-name' }) });
    assert.strictEqual(form.type, 'form', 'the form is a native form, so Enter in a field submits it');
    const drawn = ui.readView(form);
    assert.deepStrictEqual(Array.from(drawn.attributesOf('class')), ['ui-inline-form']);
    assert.ok(drawn.text.includes('Add item'));
    assert.strictEqual(drawn.propsOf(ui.Button).length, 1, 'the submit button is the kit\'s Button');
    assert.strictEqual(drawn.propsOf(ui.Button)[0].type, 'submit', 'the button submits the form');
    assert.strictEqual(drawn.propsOf(ui.Button)[0].disabled, false, 'a form can submit by default');
    assert.strictEqual(drawn.propsOf(ui.Button)[0].keys, undefined, 'no key cap is drawn unless the form names one');
    const keyed = ui.InlineForm({ onSubmit: () => sent.push('keyed'), submitLabel: 'Add item', submitKeys: 'Enter', children: ui.createElement('input', { id: 'keyed-item' }) });
    assert.strictEqual(ui.readView(keyed).propsOf(ui.Button)[0].keys, 'Enter', 'the submit button carries the form\'s key cap');
    let prevented = 0;
    const handler = drawn.attributesOf('onSubmit')[0];
    handler({ preventDefault: () => (prevented += 1), stopPropagation: () => {} });
    assert.strictEqual(prevented, 1, 'the browser\'s own submit is stopped');
    assert.deepStrictEqual(sent, ['sent'], 'the caller\'s onSubmit is called');
    const blocked = ui.InlineForm({ onSubmit: () => sent.push('blocked'), submitLabel: 'Save', canSubmit: false, children: ui.createElement('input', { id: 'locked' }) });
    const blockedDrawn = ui.readView(blocked);
    assert.strictEqual(blockedDrawn.propsOf(ui.Button)[0].disabled, true, 'canSubmit false disables the button');
    blockedDrawn.attributesOf('onSubmit')[0]({ preventDefault: () => {}, stopPropagation: () => {} });
    assert.deepStrictEqual(sent, ['sent'], 'and a submit that still fires calls nothing');
    assert.match(formsRefusalOf(() => ui.InlineForm({ submitLabel: 'Go' })), /onSubmit/, 'onSubmit is required');
    assert.match(formsRefusalOf(() => ui.InlineForm({ onSubmit: () => {} })), /submitLabel/, 'submitLabel is required');
    assert.match(formsRefusalOf(() => ui.InlineForm({ onSubmit: () => {}, submitLabel: '  ' })), /submitLabel/, 'blank submit words are refused');
  });

  test('TextField: inputRef reaches the input, and onFocus and onBlur pass through', () => {
    const context = formsContext();
    const { ui } = context.Kit;
    const field = { current: null };
    const onFocus = () => {};
    const onBlur = () => {};
    const drawn = ui.readView(componentWithHooks(context, () => ui.TextField({ label: 'Name', value: 'Rook', inputRef: field, onFocus, onBlur })));
    assert.strictEqual(drawn.attributesOf('ref')[0], field, 'the ref is given to the input itself');
    assert.strictEqual(drawn.attributesOf('onFocus')[0], onFocus, 'onFocus reaches the input');
    assert.strictEqual(drawn.attributesOf('onBlur')[0], onBlur, 'onBlur reaches the input');
    const plain = ui.readView(componentWithHooks(context, () => ui.TextField({ label: 'Plain' })));
    assert.deepStrictEqual(Array.from(plain.attributesOf('ref')).filter((value) => value !== undefined), [], 'no ref is invented');
    assert.deepStrictEqual(Array.from(plain.attributesOf('onFocus')).filter((value) => value !== undefined), [], 'no focus handler is invented');
    assert.deepStrictEqual(Array.from(plain.attributesOf('onBlur')).filter((value) => value !== undefined), [], 'no blur handler is invented');
  });

  test('Select: new options and a new plain value in one redraw are taken together; an unknown value is refused loudly', () => {
    // Given one Select drawn with a plain value among its options
    const context = formsContext();
    const { ui } = context.Kit;
    const render = componentRenderer(context);
    const firstOptions = [{ id: 'p-1', label: 'One' }, { id: 'p-2', label: 'Two' }];
    const nextOptions = [{ id: 'p-3', label: 'Three' }, { id: 'p-4', label: 'Four' }];
    const before = ui.readView(render(() => ui.Select({ label: 'Creature', options: firstOptions, value: 'p-2' })));
    assert.strictEqual(before.attributesOf('value')[0], 'p-2', 'control: the first choice is shown');
    // When its options and its plain value change in the same redraw
    const after = ui.readView(render(() => ui.Select({ label: 'Creature', options: nextOptions, value: 'p-4' })));
    // Then the new value is chosen at once, never checked as the old one against the new options
    assert.strictEqual(after.attributesOf('value')[0], 'p-4');
    assert.ok(after.text.includes('Four'));
    // And when the value is not among the options it is given, it is still refused by name
    assert.throws(
      () => render(() => ui.Select({ label: 'Creature', options: [{ id: 'p-5', label: 'Five' }], value: 'p-4' })),
      /^Error: Kit\.ui\.Select: `value` is "p-4", which is not the id of any option \(p-5\)\. Pass one of those ids/,
    );
  });

  test('Select: a redraw with the same plain value keeps what the person chose; a new plain value replaces it', () => {
    // Given a Select with no value yet; when the person chooses an option
    const context = formsContext();
    const { ui } = context.Kit;
    const render = componentRenderer(context);
    const options = [{ id: 'p-1', label: 'One' }, { id: 'p-2', label: 'Two' }];
    const drawn = render(() => ui.Select({ label: 'Creature', options, onChange: () => {} }));
    ui.readView(drawn).attributesOf('onChange')[0]({ target: { value: 'p-2' } });
    // Then the choice stands while the plain prop stays the same, and a new plain prop is taken
    const kept = ui.readView(render(() => ui.Select({ label: 'Creature', options })));
    assert.strictEqual(kept.attributesOf('value')[0], 'p-2');
    const replaced = ui.readView(render(() => ui.Select({ label: 'Creature', options, value: 'p-1' })));
    assert.strictEqual(replaced.attributesOf('value')[0], 'p-1');
  });

  test('Tabs: new tabs and a new plain selected in one redraw show the new selected tab at once', () => {
    // Given Tabs drawn with a plain selected tab
    const context = componentContext(['ui/tabs']);
    const { ui } = context.Kit;
    const render = componentRenderer(context);
    const firstTabs = [{ id: 'one', label: 'One', content: 'First panel' }, { id: 'two', label: 'Two', content: 'Second panel' }];
    const nextTabs = [{ id: 'three', label: 'Three', content: 'Third panel' }, { id: 'four', label: 'Four', content: 'Fourth panel' }];
    const before = ui.readView(render(() => ui.Tabs({ label: 'Views', tabs: firstTabs, selected: 'one' })));
    assert.ok(before.text.includes('First panel'), 'control: the first tab panel is shown');
    // When its tabs and its plain selected id change in the same redraw
    const after = ui.readView(render(() => ui.Tabs({ label: 'Views', tabs: nextTabs, selected: 'four' })));
    // Then the new tab is selected and its panel is shown
    assert.deepStrictEqual(Array.from(after.attributesOf('aria-selected')), ['false', 'true']);
    assert.ok(after.text.includes('Fourth panel'));
  });

  test('List: new items and a new plain selected in one redraw mark the new row selected at once', () => {
    // Given a List drawn with a plain selected id
    const context = formsContext();
    const { ui } = context.Kit;
    const firstItems = [{ id: 'p-1', label: 'One' }, { id: 'p-2', label: 'Two' }];
    const nextItems = [{ id: 'p-3', label: 'Three' }, { id: 'p-4', label: 'Four' }];
    const firstProps = ui.List({ label: 'Things', items: firstItems, selected: 'p-2' }).props;
    const Collection = ui.List(firstProps).type;
    const render = componentRenderer(context);
    render(() => Collection(firstProps));
    // When its items and its plain selected id change in the same redraw
    const after = ui.readView(render(() => Collection({ ...firstProps, items: nextItems, selected: 'p-4' })));
    // Then the new row is marked selected
    assert.deepStrictEqual(Array.from(after.attributesOf('aria-selected')), ['false', 'true']);
  });

  test('List: a parent that rebuilds the same items and the same plain selection on every redraw keeps the person\'s pick', () => {
    // Given a multiple List whose parent builds a fresh items array and a fresh selected array, same contents, every redraw
    const context = formsContext();
    const { ui } = context.Kit;
    const itemsNow = () => [{ id: 'p-1', label: 'One' }, { id: 'p-2', label: 'Two' }, { id: 'p-3', label: 'Three' }];
    const propsNow = () => ({ label: 'Things', items: itemsNow(), selected: ['p-1'], multiple: true });
    const Collection = ui.List(propsNow()).type;
    const render = componentRenderer(context);
    const picked = (drawn) => Array.from(ui.readView(drawn).attributesOf('aria-selected'));
    const first = render(() => Collection(propsNow()));
    assert.deepStrictEqual(picked(first), ['true', 'false', 'false'], 'control: the plain selection is drawn');
    // When the person picks a second row, and the parent then redraws twice with fresh arrays of the same contents
    ui.readView(first).attributesOf('onClick')[1]({ stopPropagation() {} });
    render(() => Collection(propsNow()));
    const after = render(() => Collection(propsNow()));
    // Then the pick stands
    assert.deepStrictEqual(picked(after), ['true', 'true', 'false']);
  });

  test('List: a parent that rebuilds its items with no selection prop keeps the person\'s pick; a changed plain selection still replaces it', () => {
    // Given a single-choice List with no selected prop, its items rebuilt every redraw
    const context = formsContext();
    const { ui } = context.Kit;
    const itemsNow = () => [{ id: 'p-1', label: 'One' }, { id: 'p-2', label: 'Two' }];
    const Collection = ui.List({ label: 'Things', items: itemsNow() }).type;
    const render = componentRenderer(context);
    const picked = (drawn) => Array.from(ui.readView(drawn).attributesOf('aria-selected'));
    const first = render(() => Collection({ label: 'Things', items: itemsNow() }));
    // When the person picks the second row and the parent redraws with fresh items
    ui.readView(first).attributesOf('onClick')[1]({ stopPropagation() {} });
    const kept = render(() => Collection({ label: 'Things', items: itemsNow() }));
    // Then the pick stands
    assert.deepStrictEqual(picked(kept), ['false', 'true']);
    // And when the parent then hands a selection with different contents, that selection is taken at once
    const replaced = render(() => Collection({ label: 'Things', items: itemsNow(), selected: ['p-1'], multiple: true }));
    assert.deepStrictEqual(picked(replaced), ['true', 'false']);
  });

  test('ReadingList: new rows and a new plain selected in one redraw are taken together; an unknown selection is refused', () => {
    // Given a ReadingList drawn with a plain selected id
    const context = componentContext([
      'ui/parts-logic', 'ui/pick-logic', 'ui/popover', 'ui/keycap', 'ui/icon', 'ui/chip', 'ui/button',
      'ui/action-row', 'ui/section', 'ui/layout', 'ui/scroll', 'ui/collection', 'ui/form-logic', 'ui/field', 'ui/reading-list',
    ]);
    const { ui } = context.Kit;
    const render = componentRenderer(context);
    const reading = (row) => row.label;
    const firstRows = [{ id: 'p-1', label: 'One' }, { id: 'p-2', label: 'Two' }];
    const nextRows = [{ id: 'p-3', label: 'Three' }, { id: 'p-4', label: 'Four' }];
    const before = ui.readView(render(() => ui.ReadingList({ label: 'Rows', rows: firstRows, selected: 'p-2', reading })));
    assert.strictEqual(before.propsOf(ui.List)[0].selected, 'p-2', 'control: the first choice is handed to the list');
    // When its rows and its plain selected id change in the same redraw
    const after = ui.readView(render(() => ui.ReadingList({ label: 'Rows', rows: nextRows, selected: 'p-4', reading })));
    // Then the new choice is taken at once, never checked as the old one against the new rows
    assert.strictEqual(after.propsOf(ui.List)[0].selected, 'p-4');
    assert.ok(after.text.includes('Four'));
    // And a selection that names no row of the list it is given is still refused by name
    assert.throws(
      () => render(() => ui.ReadingList({ label: 'Rows', rows: [{ id: 'p-5', label: 'Five' }], selected: 'p-4', reading })),
      /readingListChecked: selected names "p-4", which is not a row/,
    );
  });

  test('Disclosure: a new plain open in one redraw opens or shuts the panel at once', () => {
    // Given a closed Disclosure whose plain open prop is false
    const context = componentContext(['ui/disclosure']);
    const { ui } = context.Kit;
    const render = componentRenderer(context);
    const isOpen = (drawn) => Array.from(drawn.attributesOf('data-open')).some((value) => value === '');
    const before = ui.readView(render(() => ui.Disclosure({ summary: 'More', open: false, children: 'Body' })));
    assert.strictEqual(isOpen(before), false, 'control: it starts shut');
    // When the plain prop becomes true in the same redraw
    const after = ui.readView(render(() => ui.Disclosure({ summary: 'More', open: true, children: 'Body' })));
    // Then the panel is open at once
    assert.strictEqual(isOpen(after), true);
  });

  test('TextArea: a new plain value in one redraw replaces the text at once', () => {
    // Given a TextArea drawn with a plain value
    const context = formsContext();
    const { ui } = context.Kit;
    const render = componentRenderer(context);
    const before = ui.readView(render(() => ui.TextArea({ label: 'Note', value: 'old' })));
    assert.deepStrictEqual(Array.from(before.attributesOf('value')), ['old'], 'control: the old text is drawn');
    // When a new plain value arrives in the same redraw
    const after = ui.readView(render(() => ui.TextArea({ label: 'Note', value: 'new\r\nline' })));
    // Then the field shows the new text, line ends normalised, at once
    assert.deepStrictEqual(Array.from(after.attributesOf('value')), ['new\nline']);
  });

  test('Slider: a new plain value in one redraw moves the thumb at once', () => {
    // Given a Slider drawn with a plain value
    const context = formsContext();
    const { ui } = context.Kit;
    const render = componentRenderer(context);
    const before = ui.readView(render(() => ui.Slider({ label: 'Music', value: 0.2 })));
    assert.deepStrictEqual(Array.from(before.attributesOf('value')), [0.2], 'control: the old value is drawn');
    // When a new plain value arrives in the same redraw
    const after = ui.readView(render(() => ui.Slider({ label: 'Music', value: 0.8 })));
    // Then the slider and its readout show the new value at once
    assert.deepStrictEqual(Array.from(after.attributesOf('value')), [0.8]);
    assert.ok(after.text.includes('80%'));
  });

  test('Rows and Row: a list of rows with a label, a value, a note and its controls', () => {
    const { ui } = formsContext().Kit;
    const rows = ui.Rows({ label: 'Gear', children: ui.Row({ label: 'Torch', value: '3', note: 'Burns for one hour', children: ui.createElement(ui.Button, null, 'Use') }) });
    assert.strictEqual(rows.type, 'ul', 'the rows are a native list');
    const drawn = ui.readView(rows);
    const rowClasses = Array.from(drawn.attributesOf('class'));
    assert.strictEqual(rowClasses[0], 'ui-rows', 'the list has the root class');
    assert.strictEqual(drawn.attributesOf('aria-label')[0], 'Gear', 'the list is named by its label');
    assert.ok(drawn.text.includes('Torch') && drawn.text.includes('3') && drawn.text.includes('Burns for one hour') && drawn.text.includes('Use'));
    ['ui-row', 'ui-row-main', 'ui-row-line', 'ui-row-label', 'ui-row-value', 'ui-row-note', 'ui-row-controls'].forEach((name) => assert.ok(rowClasses.includes(name), 'draws ' + name));
    assert.strictEqual(drawn.propsOf(ui.Button).length, 1, 'its controls are kept as given');
    assert.strictEqual(ui.readView(ui.Row({ label: 'Rope' })).text.includes('Rope'), true, 'a row may hold just its label');
    const bare = ui.readView(ui.Row({ label: 'Rope', value: '50 ft' }));
    assert.ok(!bare.attributesOf('class').includes('ui-row-note'), 'no note is drawn when none is given');
    assert.ok(!bare.attributesOf('class').includes('ui-row-controls'), 'no controls container is drawn when none are given');
    assert.ok(bare.text.includes('50 ft'));
  });

  test('Empty: boxed state or one quiet line, and an unknown variant is refused', () => {
    const { ui } = formsContext().Kit;
    const boxed = ui.Empty({ title: 'No fish yet', text: 'Cast from the pier.', children: ui.createElement(ui.Button, null, 'Go fishing') });
    assert.strictEqual(boxed.type, 'div');
    assert.deepStrictEqual(Array.from(ui.readView(boxed).attributesOf('class')), ['ui-empty']);
    assert.ok(ui.readView(boxed).text.includes('No fish yet'));
    const line = ui.Empty({ variant: 'line', title: 'Nothing here yet' });
    assert.strictEqual(line.type, 'p', 'the line form is one paragraph, not a box');
    const lineDrawn = ui.readView(line);
    assert.deepStrictEqual(Array.from(lineDrawn.attributesOf('class')), ['ui-empty']);
    assert.deepStrictEqual(Array.from(lineDrawn.attributesOf('data-variant')), ['line']);
    assert.deepStrictEqual(Array.from(lineDrawn.attributesOf('role')), ['status']);
    assert.ok(lineDrawn.text.includes('Nothing here yet'));
    assert.ok(!lineDrawn.text.includes('Cast from'), 'the line form draws only its title');
    assert.match(formsRefusalOf(() => ui.Empty({ variant: 'flat', title: 'X' })), /variant.*boxed.*line/, 'an unknown variant names the choices');
  });

  test('Card: a head for its tools and a foot for its buttons', () => {
    const { ui } = formsContext().Kit;
    const html = ui.html;
    const card = ui.Card({
      head: html`<${ui.Chip} tone="warn">Draft<//>`,
      title: 'Request',
      text: 'Wait for the GM',
      foot: html`<${ui.Button}>Dismiss<//><${ui.Button} variant="primary">Send<//>`,
      children: html`<span>Details</span>`,
    });
    const drawn = ui.readView(card);
    assert.strictEqual(card.type, 'article');
    assert.deepStrictEqual(Array.from(drawn.attributesOf('data-framed')), [''], 'a card with a head or a foot is marked, so only it lets its parts wrap');
    assert.deepStrictEqual(Array.from(ui.readView(ui.Card({ title: 'Plain' })).attributesOf('data-framed')), [undefined], 'a card with neither keeps mark and body on one line');
    ['ui-card', 'ui-card-head', 'ui-card-body', 'ui-card-foot'].forEach((name) => assert.ok(Array.from(drawn.attributesOf('class')).includes(name), 'draws ' + name));
    assert.ok(drawn.text.includes('Draft') && drawn.text.includes('Request') && drawn.text.includes('Details') && drawn.text.includes('Send'));
    assert.strictEqual(drawn.propsOf(ui.Button).length, 2, 'the foot keeps its buttons');
    assert.match(formsRefusalOf(() => ui.Card({ title: 'Pressable', onClick: () => {}, foot: ui.Button({ children: 'Save' }) })), /head.*foot|pressable/i, 'a pressable card refuses a head or foot with controls inside a button');
    assert.strictEqual(ui.Card({ title: 'Plain', onClick: () => {} }).type, 'button', 'a pressable card with no head or foot is still a button');
  });

  test('Button: busy draws a spinner before the words in place of the icon, so it never covers the label', () => {
    const { ui } = formsContext().Kit;
    const icon = ui.Icon({ path: 'M5 12h14' });
    const idle = ui.readView(ui.Button({ icon, children: 'Save' }));
    assert.ok(idle.attributesOf('class').includes('ui-button-icon'), 'an idle button draws its icon');
    assert.ok(!idle.attributesOf('class').includes('ui-button-spinner'), 'and no spinner');
    const busy = ui.readView(ui.Button({ icon, busy: true, children: 'Save' }));
    const busyClasses = Array.from(busy.attributesOf('class'));
    assert.ok(busyClasses.indexOf('ui-button-spinner') > busyClasses.indexOf('ui-button-body'), 'the spinner is inside the body, in the flow beside the words');
    assert.ok(busyClasses.indexOf('ui-button-spinner') < busyClasses.indexOf('ui-button-text'), 'and before the words');
    assert.ok(!busyClasses.includes('ui-button-icon'), 'the spinner stands in the icon\'s place');
    assert.deepStrictEqual(Array.from(busy.attributesOf('aria-busy')), ['true']);
    assert.ok(busy.text.includes('Save'), 'the words stay');
  });

  test('creator icons: the creator draws its own table through Kit.ui.Icon, a name it lacks as a dot', () => {
    const context = componentContext(['ui/parts-logic', 'ui/icon', 'creator-icons']);
    const { ui, creator } = context.Kit;
    assert.strictEqual(creator.Icon, undefined, 'the creator keeps no icon part of its own');
    assert.strictEqual(creator.drawingOf('dice'), creator.ICONS.dice, 'a name in the table is its drawing');
    assert.strictEqual(creator.drawingOf('no-such-icon'), creator.ICONS.dot, 'a name the table lacks draws a dot');
    assert.strictEqual(creator.drawingOf(undefined), creator.ICONS.dot, 'and so does no name');
    assert.strictEqual(creator.drawingOf('toString'), creator.ICONS.dot, 'a name inherited by every object is not in the table');
    const drawn = ui.readView(ui.Icon({ class: creator.ICON_SIZES.tab.className, path: creator.drawingOf('head') }));
    assert.deepStrictEqual(Array.from(drawn.attributesOf('class')), ['ui-icon cr-icon cr-icon-tab']);
    assert.deepStrictEqual(Array.from(drawn.attributesOf('d')), [creator.ICONS.head]);
    assert.deepStrictEqual(Object.values(creator.ICON_SIZES).map((size) => size.sizePx), [22, 20, 24], 'the sizes the creator drew before');
  });

  // ---- kit/ui over a board: Anchored, ContextMenu, MenuRow, Bubble and a Banner cut to lines, read with no browser ----
  {
    const overBoardContext = () => componentContext(['ui/parts-logic', 'ui/anchor-logic', 'ui/popover', 'ui/keycap', 'ui/icon', 'ui/chip', 'ui/button', 'ui/anchored', 'ui/context-menu', 'ui/bubble', 'ui/notice']);
    const refusalOf = (call) => {
      try {
        call();
        return '';
      } catch (error) {
        return error.message;
      }
    };
    const plain = (value) => JSON.parse(JSON.stringify(value));

    test('mostLinesChecked: a whole number of lines from 1, refused otherwise with the fix', () => {
      const { mostLinesChecked } = overBoardContext().Kit.uiLogic;
      assert.strictEqual(mostLinesChecked(3, 'Bubble'), 3);
      assert.strictEqual(mostLinesChecked(1, 'Bubble'), 1);
      ['0', 0, 2.5, -1, NaN, null].forEach((bad) => assert.match(refusalOf(() => mostLinesChecked(bad, 'Bubble')), /Bubble: mostLines is .*; fix: give a whole number of lines from 1/, 'refused: ' + String(bad)));
    });

    test('menuKeyAction: arrows wrap over every row, disabled ones too; Home and End; a row\'s key presses it; Escape and Tab close', () => {
      const { menuKeyAction } = overBoardContext().Kit.uiLogic;
      const rows = [{ keys: 'M' }, { keys: 'A', disabled: true }, {}, { keys: 'Delete' }];
      assert.deepStrictEqual(plain(menuKeyAction('ArrowDown', 0, rows)), { focus: 1 }, 'a disabled row is still reached, as menus do, and says why it cannot be pressed');
      assert.deepStrictEqual(plain(menuKeyAction('ArrowDown', 3, rows)), { focus: 0 }, 'wraps from the last to the first');
      assert.deepStrictEqual(plain(menuKeyAction('ArrowUp', 0, rows)), { focus: 3 });
      assert.deepStrictEqual(plain(menuKeyAction('Home', 2, rows)), { focus: 0 });
      assert.deepStrictEqual(plain(menuKeyAction('End', 0, rows)), { focus: 3 });
      assert.deepStrictEqual(plain(menuKeyAction('ArrowDown', -1, rows)), { focus: 0 }, 'with no row focused, down starts at the first');
      assert.deepStrictEqual(plain(menuKeyAction('m', 2, rows)), { press: 0 }, 'a row\'s key, in either case, presses it');
      assert.deepStrictEqual(plain(menuKeyAction('Delete', 0, rows)), { press: 3 }, 'a named key too');
      assert.deepStrictEqual(plain(menuKeyAction('a', 0, rows)), { focus: 1 }, 'the key of a disabled row only shows it');
      assert.deepStrictEqual(plain(menuKeyAction('Escape', 1, rows)), { close: 'escape' });
      assert.deepStrictEqual(plain(menuKeyAction('Tab', 1, rows)), { close: 'tab' });
      assert.strictEqual(menuKeyAction('ArrowRight', 0, rows), null, 'a menu runs down: left and right are not its keys');
      assert.strictEqual(menuKeyAction('x', 0, rows), null, 'a key no row has does nothing');
      assert.strictEqual(menuKeyAction('ArrowDown', 0, []), null, 'an empty menu moves nowhere');
    });

    test('ContextMenu: a title, a quiet line, a close button and its rows as one named menu', () => {
      const { ui } = overBoardContext().Kit;
      const openRow = ui.createElement(ui.MenuRow, { label: 'Open', onPress: () => {} });
      const drawn = ui.readView(ui.ContextMenu({ title: 'Crate', about: 'Wooden, nailed shut', onClose: () => {}, children: openRow }));
      assert.ok(drawn.text.includes('Crate') && drawn.text.includes('Wooden, nailed shut'), 'the title and the quiet line are drawn');
      const roles = Array.from(drawn.attributesOf('role')).filter(Boolean);
      assert.deepStrictEqual(roles, ['menu'], 'one menu; its rows are MenuRow parts');
      const ids = Array.from(drawn.attributesOf('id')).filter(Boolean);
      assert.deepStrictEqual(Array.from(drawn.attributesOf('aria-labelledby')).filter(Boolean), ids.slice(0, 1), 'the menu is named by its title');
      assert.deepStrictEqual(Array.from(drawn.attributesOf('aria-label')).filter(Boolean), ['Close'], 'the close button says Close until the caller gives its own word');
      const own = ui.readView(ui.ContextMenu({ title: 'Caisse', closeLabel: 'Fermer', onClose: () => {}, children: null }));
      assert.deepStrictEqual(Array.from(own.attributesOf('aria-label')).filter(Boolean), ['Fermer']);
      assert.ok(!own.text.includes('undefined'), 'no quiet line is drawn when none is given');
      assert.match(refusalOf(() => ui.ContextMenu({ title: '', onClose: () => {} })), /title/, 'a menu with no title is refused');
      assert.match(refusalOf(() => ui.ContextMenu({ title: 'Crate' })), /onClose/, 'a menu that cannot be closed is refused');
    });

    test('MenuRow: a verb, a quiet note and a key; a disabled row is said, kept in reach and not pressed', () => {
      const page = overBoardContext();
      const { ui } = page.Kit;
      const played = [];
      page.Kit.sfx.play = (name) => played.push(name);
      const pressed = [];
      const row = ui.readView(ui.MenuRow({ label: 'Move', note: '30 ft left', keycap: 'M', onPress: () => pressed.push('move') }));
      assert.deepStrictEqual(Array.from(row.attributesOf('role')), ['menuitem']);
      assert.deepStrictEqual(Array.from(row.attributesOf('tabindex')), [-1], 'focus is moved by the menu, not by Tab');
      assert.deepStrictEqual(Array.from(row.attributesOf('aria-keyshortcuts')), ['M'], 'the key is said as a shortcut');
      assert.ok(row.text.includes('Move') && row.text.includes('30 ft left'));
      assert.deepStrictEqual(Array.from(row.propsOf(ui.Keycap), (props) => props.keys), ['M'], 'the key is drawn as a key cap');
      assert.strictEqual(row.propsOf(ui.Keycap)[0].decorative, true, 'the row draws its key cap as decoration, so it is not read into the name');
      const shortLabel = ui.readView(ui.MenuRow({ label: 'Dismiss', keycap: 'Esc', onPress: () => {} }));
      assert.deepStrictEqual(Array.from(shortLabel.attributesOf('aria-keyshortcuts')), ['Escape'], 'a short cap label is announced by its key name');
      assert.deepStrictEqual(Array.from(shortLabel.attributesOf('data-keys')), ['Esc'], 'the key that presses the row stays as the cap shows it');
      const uncapped = ui.readView(ui.MenuRow({ label: 'Move', onPress: () => {} }));
      assert.deepStrictEqual(Array.from(uncapped.attributesOf('aria-keyshortcuts')).filter((value) => value !== undefined), [], 'no cap: no shortcut is announced');
      row.attributesOf('onClick')[0]({ stopPropagation: () => {} });
      assert.deepStrictEqual([pressed, played], [['move'], ['click']], 'a press calls back and plays the click');
      const quiet = ui.readView(ui.MenuRow({ label: 'Move', sound: null, onPress: () => pressed.push('quiet') }));
      played.length = 0;
      quiet.attributesOf('onClick')[0]({ stopPropagation: () => {} });
      assert.deepStrictEqual(played, [], 'sound null keeps it silent');
      const locked = ui.readView(ui.MenuRow({ label: 'Pick the lock', note: 'Needs a pick', disabled: true, onPress: () => pressed.push('locked') }));
      assert.deepStrictEqual(Array.from(locked.attributesOf('aria-disabled')), ['true'], 'disabled is said, not hidden from the arrows');
      locked.attributesOf('onClick')[0]({ stopPropagation: () => {} });
      assert.ok(!pressed.includes('locked'), 'a disabled row is not pressed');
      assert.match(refusalOf(() => ui.MenuRow({ label: ' ', onPress: () => {} })), /label/, 'a row with no words is refused');
    });

    test('Bubble: words on a surface with a tail toward an edge, cut to a number of lines', () => {
      const { ui } = overBoardContext().Kit;
      const said = ui.readView(ui.Bubble({ children: 'Hold the bridge!', tailToward: { edge: 'bottom', at: 37 } }));
      assert.ok(said.text.includes('Hold the bridge!'));
      assert.deepStrictEqual(Array.from(said.attributesOf('data-edge')), ['bottom']);
      const styles = Array.from(said.attributesOf('style')).filter(Boolean).join(';');
      assert.match(styles, /--ui-most-lines: 3/, 'three lines unless the caller says');
      assert.match(styles, /--ui-bubble-tail-at: 37px/, 'the tail stands where the place says');
      const lines = Array.from(ui.readView(ui.Bubble({ children: 'Hm.', tailToward: 'left', mostLines: 2 })).attributesOf('style')).filter(Boolean).join(';');
      assert.match(lines, /--ui-most-lines: 2/);
      assert.doesNotMatch(lines, /tail-at/, 'an edge alone puts the tail in its middle');
      assert.match(refusalOf(() => ui.Bubble({ children: 'Hm.', tailToward: 'down' })), /edge is "down"/, 'a tail toward no edge is refused');
      assert.match(refusalOf(() => ui.Bubble({ children: 'Hm.', mostLines: 0 })), /mostLines is 0/, 'no lines is refused');
    });

    test('Bubble: a bubble with no press lets every press through; a pressable one takes the press and keeps it from what is under it', () => {
      const { ui } = overBoardContext().Kit;
      const still = ui.readView(ui.Bubble({ children: 'Hm.' }));
      assert.deepStrictEqual(Array.from(still.attributesOf('data-pressable')).filter(Boolean), [], 'not pressable');
      assert.deepStrictEqual(Array.from(still.attributesOf('onClick')).filter(Boolean), [], 'no press handler at all');
      const taken = [];
      const pressable = ui.readView(ui.Bubble({ children: 'Hm.', onPress: () => taken.push('off') }));
      assert.deepStrictEqual(Array.from(pressable.attributesOf('data-pressable')).filter(Boolean), ['true']);
      const stopped = [];
      const event = { stopPropagation: () => stopped.push('stopped') };
      ['onPointerDown', 'onPointerUp', 'onClick', 'onContextMenu'].forEach((name) => pressable.attributesOf(name)[0](event));
      assert.deepStrictEqual(taken, ['off'], 'the press calls back once, on the click');
      assert.strictEqual(stopped.length, 4, 'down, up, click and the context menu all stop at the bubble');
    });

    test('AnchoredAt: stands its child at a place, hands it the place, and hides it with no place', () => {
      const { ui } = overBoardContext().Kit;
      const place = { side: 'above', left: 80, top: 60, width: 80, height: 30, tail: { edge: 'bottom', at: 40 }, along: 0 };
      const seen = [];
      const drawn = ui.readView(ui.AnchoredAt({ place, children: (at) => {
        seen.push(at);
        return ui.Bubble({ children: 'Hm.', tailToward: at.tail });
      } }));
      assert.match(Array.from(drawn.attributesOf('style')).filter(Boolean)[0], /left: 80px; top: 60px/);
      assert.deepStrictEqual(Array.from(drawn.attributesOf('data-side')).filter(Boolean), ['above']);
      assert.deepStrictEqual(Array.from(drawn.attributesOf('data-edge')), ['bottom'], 'the child drew its tail from the place');
      assert.strictEqual(seen[0], place);
      const none = ui.readView(ui.AnchoredAt({ place: null, children: 'Hm.' }));
      assert.deepStrictEqual(Array.from(none.attributesOf('data-placed')), ['false'], 'no place: not shown');
      assert.deepStrictEqual(Array.from(none.attributesOf('aria-hidden')), ['true'], 'and not read out');
    });

    test('Banner mostLines: words cut to that many lines, whole in the title, a finger can focus them to read them whole', () => {
      const { ui } = overBoardContext().Kit;
      const cut = ui.readView(ui.Banner({ title: 'That move was refused', text: 'The door is locked.', mostLines: 1 }));
      assert.deepStrictEqual(Array.from(cut.attributesOf('data-cut')).filter(Boolean), ['true']);
      assert.deepStrictEqual(Array.from(cut.attributesOf('title')).filter(Boolean), ['That move was refused The door is locked.'], 'the whole words, for a pointer');
      assert.deepStrictEqual(Array.from(cut.attributesOf('tabindex')).filter((value) => value !== undefined), [0], 'a tap focuses them, which shows them whole');
      assert.match(Array.from(cut.attributesOf('style')).filter(Boolean).join(';'), /--ui-most-lines: 1/);
      const whole = ui.readView(ui.Banner({ title: 'That move was refused', text: 'The door is locked.' }));
      assert.deepStrictEqual([Array.from(whole.attributesOf('data-cut')).filter(Boolean), Array.from(whole.attributesOf('tabindex')).filter((value) => value !== undefined)], [[], []], 'control: uncut, nothing is added');
      assert.match(refusalOf(() => ui.Banner({ title: 'x', mostLines: 0 })), /mostLines is 0/);
    });

    test('Bubble small: a pulsing ellipsis in place of the words, the words kept whole for a reader and a pointer', () => {
      // Given a line with no room for its words; when it is drawn small; then three dots stand for it and the words stay.
      const { ui } = overBoardContext().Kit;
      const small = ui.readView(ui.Bubble({ children: 'Hold the stairs until the river rises.', small: true, onPress: () => {} }));
      assert.deepStrictEqual(Array.from(small.attributesOf('data-small')).filter(Boolean), ['true']);
      assert.deepStrictEqual(Array.from(small.attributesOf('class')).filter((name) => /ui-bubble-dots|ui-visually-hidden|ui-bubble-words/.test(name || '')), ['ui-bubble-dots', 'ui-visually-hidden'], 'dots for the eye, the words for a screen reader, no cut words');
      assert.ok(Array.from(small.attributesOf('aria-hidden')).includes('true'), 'the dots are not read out');
      assert.ok(small.text.includes('Hold the stairs until the river rises.'), 'the whole line is still in it');
      assert.deepStrictEqual(Array.from(small.attributesOf('title')).filter(Boolean), ['Hold the stairs until the river rises.'], 'and is its title for a pointer');
      const whole = ui.readView(ui.Bubble({ children: 'Hold the stairs.' }));
      assert.deepStrictEqual([Array.from(whole.attributesOf('data-small')).filter(Boolean), Array.from(whole.attributesOf('title')).filter(Boolean)], [[], []], 'control: a bubble is whole unless asked');
      assert.match(refusalOf(() => ui.Bubble({ children: 'Hm.', small: 'yes' })), /small is "yes"; fix: true or false/);
    });

    test('Banner tone: a tinted surface and a sign of its own for each tone, so colour is not all that tells them apart', () => {
      // Given the three tones and none; when each is drawn with no icon of the caller's; then each has its own sign.
      const { ui } = overBoardContext().Kit;
      const signOf = (tone) => {
        const drawn = ui.readView(ui.Banner({ title: 'Said', tone }));
        return Array.from(drawn.propsOf(ui.Icon), (props) => props.path);
      };
      const signs = ['bad', 'warn', 'good'].map(signOf);
      assert.ok(signs.every((paths) => paths.length === 1), 'one sign each');
      assert.strictEqual(new Set(signs.flat()).size, 3, 'three different signs');
      assert.deepStrictEqual(signOf(undefined), [], 'a neutral banner has none');
      const own = ui.readView(ui.Banner({ title: 'Paused', tone: 'warn', icon: 'hourglass' }));
      assert.deepStrictEqual([Array.from(own.propsOf(ui.Icon)).length, own.text.includes('hourglass')], [0, true], 'the caller\'s icon replaces the sign');
      assert.deepStrictEqual(Array.from(ui.readView(ui.Banner({ title: 'Said', tone: 'bad' })).attributesOf('aria-hidden')).filter(Boolean), ['true'], 'the sign is decoration: the words carry the meaning');
    });
  // ---- kit/ui windows: Window and BottomSheet, and the pure rules under them, read with no browser ----
  {
    const windowsContext = () => componentContext(['ui/parts-logic', 'ui/icon', 'ui/scroll', 'ui/window-logic', 'ui/window', 'ui/bottom-sheet']);
    const refusalOf = (call) => {
      try {
        call();
        return '';
      } catch (error) {
        return error.message;
      }
    };
    const plain = (value) => JSON.parse(JSON.stringify(value));
    const given = (drawn, name) => Array.from(drawn.attributesOf(name)).filter((value) => value !== undefined);
    /** The mark spans in a drawn BottomSheet, with the text each actually draws. */
    const markSpansOf = (drawn) => {
      const marks = [];
      const textOf = (value) => {
        if (Array.isArray(value)) return value.map(textOf).join('');
        return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
      };
      const visit = (value) => {
        if (Array.isArray(value)) return value.forEach(visit);
        if (!value || typeof value !== 'object' || !value.props) return;
        if (typeof value.props.class === 'string' && value.props.class.includes('ui-bottom-sheet-mark')) {
          marks.push({ kind: value.props['data-kind'], tone: value.props['data-tone'], text: textOf(value.props.children) });
        }
        visit(value.props.children);
      };
      visit(drawn);
      return marks;
    };
    const noop = () => {};

    test('windowRoomOf: how far a window may go each way inside its area, its bar kept in at the bottom', () => {
      const { windowRoomOf } = windowsContext().Kit.uiLogic;
      const area = { left: 0, top: 0, right: 800, bottom: 600 };
      const box = { left: 100, top: 50, right: 400, bottom: 450 };
      assert.deepStrictEqual(plain(windowRoomOf(box, area, 44)), { left: 100, right: 400, up: 50, down: 506 }, 'down is measured to the bar, so the body may go below the area but the bar never does');
      assert.deepStrictEqual(plain(windowRoomOf({ left: -30, top: 10, right: 270, bottom: 300 }, area, 44)), { left: -30, right: 530, up: 10, down: 546 }, 'a window already past an edge has negative room that way');
      assert.match(refusalOf(() => windowRoomOf(box, area, -1)), /barHeight is -1; fix/, 'a negative bar is refused');
      assert.match(refusalOf(() => windowRoomOf({ left: 'a' }, area, 44)), /windowBox/, 'a box that is not numbers is refused');
    });

    test('windowMoved: a move is kept inside the room; where it cannot be, the left edge and the bar win', () => {
      const { windowMoved } = windowsContext().Kit.uiLogic;
      const room = { left: 100, right: 400, up: 50, down: 506 };
      assert.deepStrictEqual(plain(windowMoved({ dx: 0, dy: 0 }, { dx: 30, dy: -20 }, room)), { dx: 30, dy: -20 }, 'a move inside the room is taken whole');
      assert.deepStrictEqual(plain(windowMoved({ dx: 10, dy: 5 }, { dx: 900, dy: 900 }, room)), { dx: 410, dy: 511 }, 'stopped at the right edge and with the bar at the bottom');
      assert.deepStrictEqual(plain(windowMoved({ dx: 0, dy: 0 }, { dx: -900, dy: -900 }, room)), { dx: -100, dy: -50 }, 'stopped at the left and top edges');
      assert.deepStrictEqual(plain(windowMoved({ dx: 0, dy: 0 }, { dx: 0, dy: 0 }, { left: -30, right: 530, up: -12, down: 546 })), { dx: 30, dy: 12 }, 'a window past an edge is brought back in by a move of nothing');
      assert.deepStrictEqual(plain(windowMoved({ dx: 0, dy: 0 }, { dx: 0, dy: 0 }, { left: 20, right: -60, up: 0, down: 0 })), { dx: -20, dy: 0 }, 'wider than its area: its left edge is kept in, so its bar and title are seen');
      assert.match(refusalOf(() => windowMoved({ dx: 0 }, { dx: 1, dy: 1 }, room)), /start/, 'an offset that is not two numbers is refused');
    });

    test('windowNudgeOf: an arrow moves a window by a line of text; any other key, nothing', () => {
      const { windowNudgeOf, WINDOW_NUDGE_PX } = windowsContext().Kit.uiLogic;
      assert.strictEqual(WINDOW_NUDGE_PX, 16);
      assert.deepStrictEqual(plain(windowNudgeOf('ArrowLeft')), { dx: -16, dy: 0 });
      assert.deepStrictEqual(plain(windowNudgeOf('ArrowRight')), { dx: 16, dy: 0 });
      assert.deepStrictEqual(plain(windowNudgeOf('ArrowUp')), { dx: 0, dy: -16 });
      assert.deepStrictEqual(plain(windowNudgeOf('ArrowDown')), { dx: 0, dy: 16 });
      assert.strictEqual(windowNudgeOf('Enter'), null);
    });

    test('focusWrapped: Tab past the last control comes back to the first, Shift+Tab past the first to the last', () => {
      const { focusWrapped } = windowsContext().Kit.uiLogic;
      assert.strictEqual(focusWrapped(3, 4, false), 0, 'forward from the last wraps');
      assert.strictEqual(focusWrapped(0, 4, true), 3, 'back from the first wraps');
      assert.strictEqual(focusWrapped(1, 4, false), -1, 'inside the list the browser moves it');
      assert.strictEqual(focusWrapped(2, 4, true), -1);
      assert.strictEqual(focusWrapped(-1, 4, false), 0, 'from the window itself, forward is the first control');
      assert.strictEqual(focusWrapped(-1, 4, true), 3, 'and back is the last');
      assert.strictEqual(focusWrapped(0, 1, false), 0, 'a window with one control keeps the focus on it');
      assert.strictEqual(focusWrapped(-1, 0, false), -1, 'nothing to wrap to');
    });

    test('bottomSheetChecked: tabs with ids, words, one selected at most and five at most; a mark is a count or a short word', () => {
      const { bottomSheetChecked, BOTTOM_SHEET_MOST_TABS, TAB_MARK_MOST_CHARACTERS, TAB_WORD_MARK_MOST_CHARACTERS } = windowsContext().Kit.uiLogic;
      const tabs = [{ id: 'bag', label: 'Bag', selected: true }, { id: 'chat', label: 'Chat', mark: 2, markTone: 'warn' }];
      assert.strictEqual(bottomSheetChecked(tabs), tabs, 'well-formed tabs are handed back');
      assert.strictEqual(BOTTOM_SHEET_MOST_TABS, 5);
      assert.strictEqual(TAB_MARK_MOST_CHARACTERS, 3, 'drawn count text is limited to three characters, room for 99+');
      assert.strictEqual(TAB_WORD_MARK_MOST_CHARACTERS, 12, 'a word mark spoken and hinted may be a short phrase');
      assert.match(refusalOf(() => bottomSheetChecked([])), /no tabs; fix/);
      assert.match(refusalOf(() => bottomSheetChecked('bag')), /tabs is "bag"; fix/);
      const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, label: id.toUpperCase() }));
      assert.match(refusalOf(() => bottomSheetChecked(six)), /6 tabs; fix: .*five/, 'six tabs are refused: a row of tabs is cut or crowded past five');
      assert.ok(bottomSheetChecked(six.slice(0, 5)), 'five pass');
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }])), /"a" is used twice/);
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', label: ' ' }])), /label/);
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', label: 'A', selected: true }, { id: 'b', label: 'B', selected: true }])), /2 tabs are selected/);
      assert.ok(bottomSheetChecked([{ id: 'a', label: 'A', mark: 'paused' }]), 'a short word passes');
      assert.ok(bottomSheetChecked([{ id: 'a', label: 'A', mark: 'needs answer' }]), 'a word mark of twelve characters passes');
      assert.ok(bottomSheetChecked([{ id: 'a', label: 'A', mark: 3 }]), 'a count number passes');
      assert.ok(bottomSheetChecked([{ id: 'a', label: 'A', mark: 100 }]), 'a count past 99 passes, drawn as 99+');
      assert.ok(bottomSheetChecked([{ id: 'a', label: 'A', mark: '99+' }]), 'a count text of three characters passes');
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', label: 'A', mark: 'x'.repeat(TAB_WORD_MARK_MOST_CHARACTERS + 1) }])), new RegExp('has mark .*; fix: .*' + TAB_WORD_MARK_MOST_CHARACTERS + ' characters'));
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', label: 'A', mark: '1000' }])), new RegExp('has mark .*; fix: .*' + TAB_MARK_MOST_CHARACTERS + ' characters'), 'count text drawn as a badge is limited to three characters');
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', label: 'A', mark: -1 }])), /has mark -1; fix/, 'a negative count is refused');
      assert.ok(bottomSheetChecked([{ id: 'a', icon: 'x', name: 'Star' }]), 'a tab with an icon and an accessible name needs no visible label');
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', icon: 'x' }])), /name/, 'an icon-only tab carries an accessible name');
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', name: 'Star' }])), /icon|label/, 'a tab with neither an icon nor a label is refused');
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', label: 'A', name: ' ' }])), /name/, 'a blank accessible name is refused');
      assert.match(refusalOf(() => bottomSheetChecked([{ id: 'a', label: 'A', mark: 1, markTone: 'loud' }])), /tone is "loud"/);
    });

    test('bottomSheetMarkOf: a number is a count badge up to "99+"; a word is spoken, not drawn as text', () => {
      const { bottomSheetMarkOf } = windowsContext().Kit.uiLogic;
      assert.strictEqual(bottomSheetMarkOf(undefined), null, 'no mark');
      assert.strictEqual(bottomSheetMarkOf(null), null, 'no mark');
      assert.deepStrictEqual(plain(bottomSheetMarkOf(3)), { kind: 'count', text: '3' });
      assert.deepStrictEqual(plain(bottomSheetMarkOf(99)), { kind: 'count', text: '99' });
      assert.deepStrictEqual(plain(bottomSheetMarkOf(100)), { kind: 'count', text: '99+' }, 'a count past 99 reads 99+');
      assert.deepStrictEqual(plain(bottomSheetMarkOf('99+')), { kind: 'count', text: '99+' });
      assert.deepStrictEqual(plain(bottomSheetMarkOf('3')), { kind: 'count', text: '3' });
      assert.deepStrictEqual(plain(bottomSheetMarkOf('needs answer')), { kind: 'word', text: 'needs answer' });
      assert.match(refusalOf(() => bottomSheetMarkOf('1000')), /mark "1000"; fix: .*3 characters/, 'count text is limited to three drawn characters');
      assert.match(refusalOf(() => bottomSheetMarkOf('x'.repeat(13))), /mark .*; fix: .*12 characters/, 'a word mark is a short phrase');
      assert.match(refusalOf(() => bottomSheetMarkOf(1.5)), /mark 1.5; fix/, 'a count is a whole number');
    });

    test('bottomSheetTabOf and bottomSheetToggled: the tab shown is the selected one, else the first; the handle hides or shows it', () => {
      const { bottomSheetTabOf, bottomSheetToggled } = windowsContext().Kit.uiLogic;
      const tabs = [{ id: 'bag', label: 'Bag' }, { id: 'chat', label: 'Chat', selected: true }];
      assert.strictEqual(bottomSheetTabOf(tabs), 'chat');
      assert.strictEqual(bottomSheetTabOf([{ id: 'bag', label: 'Bag' }, { id: 'chat', label: 'Chat' }]), 'bag', 'none selected: the first');
      assert.strictEqual(bottomSheetToggled(true, tabs), null, 'open: the handle hides the panel down to its tabs');
      assert.strictEqual(bottomSheetToggled(false, tabs), 'chat', 'hidden: the handle shows the selected tab again');
    });

    test('Window: a named window with a bar of a grip, its title, minimize and a close that Escape also presses', () => {
      const { ui } = windowsContext().Kit;
      const drawn = ui.readView(ui.Window({ title: 'Journal', icon: 'J', onClose: noop, onMinimize: noop, offset: { dx: 12, dy: -4 }, onMove: noop, children: 'Day one.' }));
      assert.ok(drawn.text.includes('Journal') && drawn.text.includes('Day one.'), 'the title and the body are drawn');
      assert.deepStrictEqual(given(drawn, 'role'), ['dialog'], 'one window, said as a dialog');
      const titleIds = given(drawn, 'id').filter((id) => /^window/.test(id));
      assert.deepStrictEqual(given(drawn, 'aria-labelledby'), titleIds, 'named by its title');
      assert.deepStrictEqual(given(drawn, 'aria-label'), ['Move Journal', 'Minimize', 'Close'], 'grip, minimize and close, each named');
      assert.deepStrictEqual(given(drawn, 'aria-keyshortcuts'), ['Escape'], 'the close says Escape presses it');
      assert.deepStrictEqual(given(drawn, 'aria-expanded'), ['true'], 'minimize says the body is showing');
      assert.match(given(drawn, 'style').join(';'), /translate: 12px -4px/, 'it stands at its offset');
      assert.deepStrictEqual(given(drawn, 'hidden'), [false], 'the body shows');
      const small = ui.readView(ui.Window({ title: 'Journal', onClose: noop, onMinimize: noop, minimized: true, children: 'Day one.' }));
      assert.deepStrictEqual(given(small, 'hidden'), [true], 'minimized: the body is hidden, the bar stays');
      assert.deepStrictEqual(given(small, 'aria-label'), ['Restore', 'Close'], 'minimize becomes restore, and with no onMove there is no grip');
      assert.deepStrictEqual(given(small, 'data-minimized'), ['true']);
      const still = ui.readView(ui.Window({ title: 'Journal', onClose: noop, children: 'x' }));
      assert.deepStrictEqual(given(still, 'aria-label'), ['Close'], 'no onMinimize: no minimize button; the close is always there');
      assert.match(given(still, 'style').join(';'), /translate: 0px 0px/, 'no offset: at its home');
      const own = ui.readView(ui.Window({ title: 'Journal', onClose: noop, onMinimize: noop, onMove: noop, words: { close: 'Fermer', minimize: 'Réduire', move: 'Déplacer' }, children: 'x' }));
      assert.deepStrictEqual(given(own, 'aria-label'), ['Déplacer Journal', 'Réduire', 'Fermer'], 'the caller\'s words over the kit\'s');
    });

    test('Window: refused without a title, without a way to close it, or with words that are not words', () => {
      const { ui } = windowsContext().Kit;
      assert.match(refusalOf(() => ui.Window({ title: '', onClose: noop })), /Kit\.ui\.Window: title is ""; fix/);
      assert.match(refusalOf(() => ui.Window({ title: 'Journal' })), /onClose is undefined; fix: .*always be closed/);
      assert.match(refusalOf(() => ui.Window({ title: 'Journal', onClose: noop, words: { close: '' } })), /words\.close is ""; fix/);
      assert.match(refusalOf(() => ui.Window({ title: 'Journal', onClose: noop, words: { shut: 'x' } })), /words has no "shut"; fix: .*close, minimize, restore, move/);
      assert.match(refusalOf(() => ui.Window({ title: 'Journal', onClose: noop, offset: { dx: 'far', dy: 0 } })), /offset/);
    });

    test('Window: the close button and Escape call onClose with why', () => {
      const { ui } = windowsContext().Kit;
      const closed = [];
      const drawn = ui.readView(ui.Window({ title: 'Journal', onClose: (why) => closed.push(why), children: 'x' }));
      given(drawn, 'onClick').forEach((press) => press({ stopPropagation: noop }));
      assert.deepStrictEqual(closed, ['close'], 'the close button says close');
      const holds = given(drawn, 'onClose');
      assert.strictEqual(holds.length, 1, 'the window\'s keys, focus and drag are held in one place, which is handed onClose');
      holds[0]('escape');
      assert.deepStrictEqual(closed, ['close', 'escape']);
    });

    test('BottomSheet: a handle, every tab\'s panel drawn and all but the shown one hidden, and the tabs as one tab list', () => {
      const { ui } = windowsContext().Kit;
      const tabs = [
        { id: 'bag', label: 'Bag', content: 'Rope' },
        { id: 'notes', label: 'Notes', content: 'Day one', selected: true },
        { id: 'chat', label: 'Chat', content: 'Hello', mark: 2 },
      ];
      const drawn = ui.readView(ui.BottomSheet({ label: 'Panels', tabs, open: true, onOpen: noop }));
      assert.ok(['Rope', 'Day one', 'Hello'].every((words) => drawn.text.includes(words)), 'every panel is drawn, so what was typed in one stays');
      assert.deepStrictEqual(given(drawn, 'role').filter((role) => role !== 'tab'), ['tabpanel', 'tabpanel', 'tabpanel', 'tablist']);
      assert.deepStrictEqual(given(drawn, 'hidden'), [true, false, true], 'only the selected tab\'s panel shows');
      assert.deepStrictEqual(given(drawn, 'aria-selected'), ['false', 'true', 'false']);
      assert.deepStrictEqual(given(drawn, 'tabindex'), [-1, 0, -1], 'one Tab stop: the selected tab');
      assert.deepStrictEqual(given(drawn, 'aria-expanded'), ['true'], 'the handle says the panel is open');
      assert.ok(given(drawn, 'aria-label').includes('Hide panel'), 'and that a press hides it');
      assert.ok(given(drawn, 'aria-label').includes('Chat, 2'), 'a tab\'s mark is said with its name');
      const namedView = ui.BottomSheet({ label: 'Panels', tabs: [{ id: 'budget', label: 'Budget', icon: '$', mark: 'paused', markTone: 'warn', name: 'Budget (paused)', content: 'Spent' }, { id: 'star', icon: '*', name: 'Star', content: 'Marked' }], open: true, onOpen: noop });
      const named = ui.readView(namedView);
      assert.ok(given(named, 'aria-label').includes('Budget (paused)'), 'a tab has an accessible name separate from its mark');
      assert.ok(!given(named, 'aria-label').includes('Budget, paused'), 'its mark is not appended to the name it was given');
      assert.ok(given(named, 'aria-label').includes('Star'), 'an icon-only tab is named by its accessible name');
      assert.ok(named.text.includes('$') && named.text.includes('*'), 'its icon is drawn');
      assert.deepStrictEqual(given(named, 'data-kind'), ['word'], 'a word mark is drawn as a dot');
      assert.deepStrictEqual(given(named, 'data-tone'), ['warn'], 'the dot keeps the mark\'s tone');
      assert.deepStrictEqual(given(named, 'title'), ['paused'], 'the word mark is the tab\'s hover hint');
      assert.deepStrictEqual(markSpansOf(namedView), [{ kind: 'word', tone: 'warn', text: '' }], 'a word mark draws no text');
      const markedView = ui.BottomSheet({ label: 'Panels', tabs: [{ id: 'requests', label: 'Requests', icon: 'R', mark: 'needs answer', markTone: 'good', content: 'Ask' }, { id: 'prep', label: 'Prep', icon: 'P', mark: 100, markTone: 'bad', content: 'Pack' }, { id: 'plain', label: 'Plain', content: 'Quiet' }], open: false, onOpen: noop });
      const marked = ui.readView(markedView);
      assert.ok(given(marked, 'aria-label').includes('Requests, needs answer'), 'a word mark is said after its label');
      assert.ok(given(marked, 'aria-label').includes('Prep, 99+'), 'a count past 99 is said as 99+');
      assert.ok(marked.text.includes('99+') && !marked.text.includes('100'), 'a count mark draws its badge, cut to 99+');
      assert.deepStrictEqual(given(marked, 'data-kind'), ['word', 'count'], 'word marks draw dots and counts draw badges');
      assert.deepStrictEqual(given(marked, 'data-tone'), ['good', 'bad'], 'each mark keeps its tone');
      assert.deepStrictEqual(given(marked, 'title'), ['needs answer'], 'only a word mark adds a hover hint');
      assert.deepStrictEqual(markSpansOf(markedView), [{ kind: 'word', tone: 'good', text: '' }, { kind: 'count', tone: 'bad', text: '99+' }], 'a word mark draws a dot with no text; a count draws its text');
      const down = ui.readView(ui.BottomSheet({ label: 'Panels', tabs, open: false, onOpen: noop }));
      assert.deepStrictEqual(given(down, 'hidden'), [true, true, true], 'hidden down to its tabs: no panel shows');
      assert.deepStrictEqual(given(down, 'aria-selected'), ['false', 'false', 'false'], 'and no tab is said to be showing');
      assert.deepStrictEqual(given(down, 'tabindex'), [-1, 0, -1], 'the selected tab keeps the Tab stop');
      assert.ok(given(down, 'aria-label').includes('Show panel'));
      assert.deepStrictEqual(given(down, 'data-open'), ['false']);
    });

    test('BottomSheet: a tab press shows that tab, the handle hides or shows the panel, Escape hides it', () => {
      const { ui } = windowsContext().Kit;
      const asked = [];
      const tabs = [{ id: 'bag', label: 'Bag', content: 'Rope' }, { id: 'chat', label: 'Chat', content: 'Hello', selected: true }];
      const open = ui.readView(ui.BottomSheet({ label: 'Panels', tabs, open: true, onOpen: (id) => asked.push(id) }));
      const presses = given(open, 'onClick');
      presses.forEach((press) => press({ stopPropagation: noop }));
      assert.deepStrictEqual(asked, [null, 'bag', 'chat'], 'the handle hides the open panel; each tab shows itself');
      const focused = [];
      const escapePress = { key: 'Escape', preventDefault: noop, stopPropagation: noop, currentTarget: { querySelector: () => ({ focus: () => focused.push('tab') }) } };
      given(open, 'onKeyDown')[0](escapePress);
      assert.deepStrictEqual([asked.at(-1), focused], [null, ['tab']], 'Escape hides it and the focus goes to the tab it showed');
      asked.length = 0;
      const down = ui.readView(ui.BottomSheet({ label: 'Panels', tabs, open: false, onOpen: (id) => asked.push(id) }));
      given(down, 'onClick')[0]({ stopPropagation: noop });
      assert.deepStrictEqual(asked, ['chat'], 'hidden: the handle shows the selected tab again');
      given(down, 'onKeyDown')[0]({ ...escapePress });
      assert.deepStrictEqual(asked, ['chat'], 'Escape on a hidden panel does nothing and the key goes on');
    });

    test('BottomSheet: the head rides beside the handle; refused without a label, a way to open, or good tabs', () => {
      const { ui } = windowsContext().Kit;
      const tabs = [{ id: 'bag', label: 'Bag', content: 'Rope' }];
      const drawn = ui.readView(ui.BottomSheet({ label: 'Panels', tabs, open: false, onOpen: noop, head: 'Fit' }));
      assert.ok(drawn.text.includes('Fit'), 'the head is drawn');
      const parts = given(drawn, 'class').filter((name) => /^ui-bottom-sheet-(above|head)$/.test(name));
      assert.deepStrictEqual(parts, ['ui-bottom-sheet-above', 'ui-bottom-sheet-head'], 'the head stands above the panel\'s top edge, apart from the handle\'s row');
      assert.deepStrictEqual(given(ui.readView(ui.BottomSheet({ label: 'Panels', tabs, open: false, onOpen: noop })), 'class').filter((name) => name === 'ui-bottom-sheet-above'), [], 'control: no head, nothing above');
      const own = ui.readView(ui.BottomSheet({ label: 'Panels', tabs, open: false, onOpen: noop, words: { show: 'Montrer' } }));
      assert.ok(given(own, 'aria-label').includes('Montrer'));
      assert.match(refusalOf(() => ui.BottomSheet({ tabs, open: false, onOpen: noop })), /Kit\.ui\.BottomSheet: label is undefined; fix/);
      assert.match(refusalOf(() => ui.BottomSheet({ label: 'Panels', tabs, open: false })), /onOpen is undefined; fix/);
      assert.match(refusalOf(() => ui.BottomSheet({ label: 'Panels', tabs, open: 'yes', onOpen: noop })), /open is "yes"; fix/);
      assert.match(refusalOf(() => ui.BottomSheet({ label: 'Panels', tabs: [], open: false, onOpen: noop })), /no tabs/);
    });
  }
  }
}
// ---- kit/ui/form-logic.js: the pure decisions behind the form controls (TextArea, Select, FileField) ----
{
  loadKitFile('kit/ui/form-logic.js');
  const { TEXT_AREA_LIMITS, lineEndsAsNewlines, textAreaRules, limitText, lengthNotes, selectRules, optionOfText } = Kit.uiLogic;
  const { FILE_LIMITS, fileRules, acceptsFile, bytesInWords, fileRefusal, takeFile } = Kit.uiLogic;
  /** The error a call throws, as text ('' when it does not throw). */
  const refusalOf = (call) => { try { call(); return ''; } catch (error) { return error.message; } };

  test('uiLogic text area: every line end becomes one newline, none is dropped or added', () => {
    assert.strictEqual(lineEndsAsNewlines('one\ntwo\r\nthree\rfour'), 'one\ntwo\nthree\nfour', 'a Windows and an old Mac line end each become one newline');
    assert.strictEqual(lineEndsAsNewlines('a\n\nb\r\n\r\nc\n'), 'a\n\nb\n\nc\n', 'blank lines and a last line end are kept');
    assert.strictEqual(lineEndsAsNewlines('plain'), 'plain', 'control: text without line ends is untouched');
    assert.strictEqual(lineEndsAsNewlines(undefined), '', 'no text is empty text');
    assert.strictEqual(lineEndsAsNewlines(null), '');
  });
  test('uiLogic text area: rows and maxLength are range-checked, with defaults', () => {
    assert.deepStrictEqual({ ...textAreaRules({}) }, { rows: TEXT_AREA_LIMITS.defaultRows, maxLength: undefined }, 'defaults: a few rows, no limit');
    assert.deepStrictEqual({ ...textAreaRules({ rows: 1, maxLength: 1 }) }, { rows: 1, maxLength: 1 }, 'the least of each is taken');
    assert.strictEqual(textAreaRules({ rows: TEXT_AREA_LIMITS.mostRows }).rows, TEXT_AREA_LIMITS.mostRows, 'the most rows is taken');
    [0, TEXT_AREA_LIMITS.mostRows + 1, 2.5, '3', NaN].forEach((rows) =>
      assert.match(refusalOf(() => textAreaRules({ rows })), /^Kit\.ui\.TextArea: `rows` must be a whole number from 1 to 40 .*but got .*Pass e\.g\. rows=/, `rows ${rows} is refused by name with the fix`));
    [0, -1, 1.5, '10', Infinity].forEach((maxLength) =>
      assert.match(refusalOf(() => textAreaRules({ maxLength })), /^Kit\.ui\.TextArea: `maxLength` must be a whole number of characters, 1 or more, but got .*leave it out/, `maxLength ${maxLength} is refused by name with the fix`));
  });
  test('uiLogic text area: text over the limit is cut, and a character made of two units is never split', () => {
    assert.deepStrictEqual({ ...limitText('hello', 5) }, { text: 'hello', dropped: 0 }, 'at the limit nothing is cut');
    assert.deepStrictEqual({ ...limitText('hello!', 5) }, { text: 'hello', dropped: 1 }, 'one over drops one');
    assert.deepStrictEqual({ ...limitText('a\nb\nc', 3) }, { text: 'a\nb', dropped: 2 }, 'a line end counts as one character');
    assert.deepStrictEqual({ ...limitText('long text', undefined) }, { text: 'long text', dropped: 0 }, 'no limit keeps everything');
    const dragon = '\u{1F409}';
    assert.strictEqual(dragon.length, 2, 'control: the test character is two units long');
    assert.deepStrictEqual({ ...limitText('ab' + dragon, 3) }, { text: 'ab', dropped: 2 }, 'a cut that would halve a character drops the whole character');
    assert.deepStrictEqual({ ...limitText('ab' + dragon, 4) }, { text: 'ab' + dragon, dropped: 0 }, 'the whole character fits at its full length');
  });
  test('uiLogic text area: the count and what is said about the limit', () => {
    assert.deepStrictEqual({ ...lengthNotes({ length: 12, maxLength: 200, dropped: 0 }) }, { count: '12 of 200 characters', notice: '', isFull: false });
    assert.deepStrictEqual({ ...lengthNotes({ length: 200, maxLength: 200, dropped: 0 }) }, { count: '200 of 200 characters', notice: 'The limit of 200 characters is reached.', isFull: true });
    assert.deepStrictEqual({ ...lengthNotes({ length: 200, maxLength: 200, dropped: 37 }) }, { count: '200 of 200 characters', notice: '37 characters did not fit and were left out. The limit is 200 characters.', isFull: true });
    assert.strictEqual(lengthNotes({ length: 1, maxLength: 1, dropped: 1 }).notice, '1 character did not fit and was left out. The limit is 1 character.', 'one is said in the singular');
    assert.deepStrictEqual({ ...lengthNotes({ length: 5, maxLength: undefined, dropped: 0 }) }, { count: '', notice: '', isFull: false }, 'no limit: nothing to count or say');
  });

  const SIZES = [{ id: 'small', label: 'Small' }, { id: 'large', label: 'Large', disabled: true }, { id: 3, label: 'Three' }];
  test('uiLogic select: the chosen option is found by id; nothing chosen is allowed', () => {
    assert.strictEqual(selectRules(SIZES, 'large').chosen.label, 'Large', 'a known id is taken, a disabled one too (it can be shown, not picked)');
    assert.strictEqual(selectRules(SIZES, 3).chosen.label, 'Three', 'an id may be a number');
    assert.strictEqual(selectRules(SIZES, undefined).chosen, null, 'no value: nothing is chosen');
    assert.strictEqual(selectRules(SIZES, null).chosen, null);
    assert.strictEqual(optionOfText(SIZES, '3').id, 3, 'the text a native select holds leads back to the id as it was given: a number stays a number');
    assert.strictEqual(optionOfText(SIZES, 'small').id, 'small');
    assert.strictEqual(optionOfText(SIZES, 'nope'), undefined, 'text that names no option finds none');
  });
  test('uiLogic select: an unknown value, an empty list, a malformed option and a shared id are each refused by name with the fix', () => {
    assert.match(refusalOf(() => selectRules(SIZES, 'huge')), /^Kit\.ui\.Select: `value` is "huge", which is not the id of any option \(small, large, 3\)\. Pass one of those ids, or leave `value` out/);
    assert.match(refusalOf(() => selectRules([], undefined)), /^Kit\.ui\.Select: `options` must be a list of at least one \{ id, label \} but got an empty list\. Pass e\.g\. options=/);
    assert.match(refusalOf(() => selectRules(undefined, undefined)), /^Kit\.ui\.Select: `options` must be a list of at least one \{ id, label \} but got undefined\./);
    assert.match(refusalOf(() => selectRules([{ id: 'a', label: 'A' }, { label: 'B' }], 'a')), /^Kit\.ui\.Select: option 2 of `options` has no `id`.*Give it one/);
    assert.match(refusalOf(() => selectRules([{ id: 'a' }], 'a')), /^Kit\.ui\.Select: option 1 of `options` \(id "a"\) has no `label`.*Give it one/);
    assert.match(refusalOf(() => selectRules([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'a', label: 'Again' }], 'a')), /^Kit\.ui\.Select: options 1 and 3 share the id "a"\. Give every option an id of its own/);
    assert.match(refusalOf(() => selectRules([{ id: 1, label: 'One' }, { id: '1', label: 'Also one' }], 1)), /^Kit\.ui\.Select: options 1 and 2 share the id "1"/, 'ids are told apart as text, which is what a native select holds');
    assert.strictEqual(refusalOf(() => selectRules([{ id: 'a', label: 'A' }], 'a')), '', 'control: one sound option and its id are accepted');
  });

  test('uiLogic file: accept, maxBytes and read are checked and given defaults', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(fileRules({}))), { accept: [], maxBytes: FILE_LIMITS.defaultMaxBytes, read: 'text' }, 'defaults: any kind, 5 MB, as text');
    assert.deepStrictEqual([...fileRules({ accept: ' .TXT, application/json ,image/*' }).accept], ['.txt', 'application/json', 'image/*'], 'kinds are trimmed and lower-cased');
    assert.strictEqual(fileRules({ maxBytes: 1 }).maxBytes, 1, 'the least size is taken');
    assert.strictEqual(fileRules({ maxBytes: FILE_LIMITS.mostMaxBytes }).maxBytes, FILE_LIMITS.mostMaxBytes, 'the most size is taken');
    assert.strictEqual(fileRules({ read: 'bytes' }).read, 'bytes');
    ['txt', '.', 'image/', '/json', 'a b', '.t xt'].forEach((kind) =>
      assert.match(refusalOf(() => fileRules({ accept: `.md, ${kind}` })), /^Kit\.ui\.FileField: `accept` holds ".*", which is not a kind of file\. Write an extension with its dot/, `the kind "${kind}" is refused by name with the fix`));
    assert.match(refusalOf(() => fileRules({ accept: 5 })), /^Kit\.ui\.FileField: `accept` must be text/);
    [0, -5, 1.5, '100', FILE_LIMITS.mostMaxBytes + 1].forEach((maxBytes) =>
      assert.match(refusalOf(() => fileRules({ maxBytes })), /^Kit\.ui\.FileField: `maxBytes` must be a whole number of bytes from 1 to 268435456 \(256 MB\) but got .*leave it out for 5 MB/, `maxBytes ${maxBytes} is refused by name with the fix`));
    assert.match(refusalOf(() => fileRules({ read: 'json' })), /^Kit\.ui\.FileField: `read` must be "text" or "bytes" but got "json"/);
  });
  test('uiLogic file: a file matches a kind by its extension, its media type or its family', () => {
    const kinds = fileRules({ accept: '.txt,application/json,image/*' }).accept;
    assert.ok(acceptsFile(kinds, { name: 'Notes.TXT', type: '' }), 'an extension, whatever its case, with no media type known');
    assert.ok(acceptsFile(kinds, { name: 'map', type: 'application/json' }), 'a media type, whatever the name');
    assert.ok(acceptsFile(kinds, { name: 'face.png', type: 'image/png' }), 'a family of media types');
    assert.ok(!acceptsFile(kinds, { name: 'notes.txt.exe', type: 'application/octet-stream' }), 'the extension is the end of the name');
    assert.ok(!acceptsFile(kinds, { name: 'clip.mp4', type: 'video/mp4' }), 'another family is not taken');
    assert.ok(!acceptsFile(kinds, { name: 'imagery', type: 'imagex/png' }), 'a family is matched to its slash');
    assert.ok(acceptsFile([], { name: 'anything.bin', type: '' }), 'no kinds named: every file is taken');
  });
  test('uiLogic file: sizes in words, and the two refusals decided before a byte is read', () => {
    assert.deepStrictEqual([0, 1, 1023, 1024, 1536, 5 * 1024 * 1024, 3 * 1024 ** 3].map(bytesInWords), ['0 bytes', '1 byte', '1023 bytes', '1 KB', '1.5 KB', '5 MB', '3 GB']);
    const rules = fileRules({ accept: '.txt', maxBytes: 100 });
    assert.strictEqual(fileRefusal({ name: 'a.txt', size: 100, type: 'text/plain' }, rules), null, 'at the limit, of a kind taken: accepted');
    const tooLarge = fileRefusal({ name: 'a.txt', size: 101, type: 'text/plain' }, rules);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(tooLarge)), { reason: 'size', name: 'a.txt', message: '"a.txt" is 101 bytes, and this field takes files up to 100 bytes. Choose a smaller file.' });
    const wrongKind = fileRefusal({ name: 'a.png', size: 5, type: 'image/png' }, rules);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(wrongKind)), { reason: 'kind', name: 'a.png', message: '"a.png" is not a kind of file this field takes (.txt). Choose a file of one of those kinds.' });
    assert.strictEqual(fileRefusal({ name: 'a.png', size: 101, type: 'image/png' }, rules).reason, 'kind', 'the kind is judged first: a smaller file of the wrong kind would still be refused');
    const roundedAlike = fileRefusal({ name: 'b.txt', size: 20481, type: '' }, fileRules({ maxBytes: 20480 }));
    assert.strictEqual(roundedAlike.message, '"b.txt" is 20481 bytes, and this field takes files up to 20480 bytes. Choose a smaller file.', 'sizes that round to the same words are both given in bytes');
    assert.match(fileRefusal({ name: 'c.txt', size: 3000 }, fileRules({ maxBytes: 2048 })).message, /^"c\.txt" is 2\.9 KB, and this field takes files up to 2 KB\./, 'sizes that read differently stay in words');
  });

  const decodeUtf8 = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  /** A stand-in for a file a person chose: what `takeFile` reads of one, counting how often its bytes are asked for. */
  const chosen = (name, bytes, type = '') => {
    const source = { name, type, size: bytes.length, reads: 0, arrayBuffer: () => { source.reads += 1; return Promise.resolve(Uint8Array.from(bytes).buffer); } };
    return source;
  };
  const utf8 = (text) => [...new TextEncoder().encode(text)];
  atest('uiLogic file: a file is handed over once, as plain data, with its line ends as they were', async () => {
    const source = chosen('notes.txt', utf8('one\r\ntwo\nthrée'), 'text/plain');
    const { file, refusal } = await takeFile(source, fileRules({ accept: '.txt' }), decodeUtf8);
    assert.strictEqual(refusal, null);
    assert.deepStrictEqual({ name: file.name, type: file.type, size: file.size, text: file.text }, { name: 'notes.txt', type: 'text/plain', size: 15, text: 'one\r\ntwo\nthrée' }, 'the text is the file\'s, line ends untouched');
    assert.deepStrictEqual([...file.bytes], utf8('one\r\ntwo\nthrée'), 'and its bytes come with it');
    assert.strictEqual(source.reads, 1, 'the file is read once');
    const asBytes = await takeFile(chosen('face.png', [137, 80, 78, 71, 255]), fileRules({ read: 'bytes' }), decodeUtf8);
    assert.deepStrictEqual({ refusal: asBytes.refusal, text: asBytes.file.text, bytes: [...asBytes.file.bytes] }, { refusal: null, text: null, bytes: [137, 80, 78, 71, 255] }, 'asked for bytes, a file that is not text is taken and no text is made');
    const empty = await takeFile(chosen('empty.txt', []), fileRules({}), decodeUtf8);
    assert.deepStrictEqual({ refusal: empty.refusal, text: empty.file.text, size: empty.file.size }, { refusal: null, text: '', size: 0 }, 'an empty file is a file');
  });
  atest('uiLogic file: each refusal names the file, the cause and the fix, and hands no file over', async () => {
    const notText = await takeFile(chosen('face.png', [137, 80, 78, 71, 255]), fileRules({}), decodeUtf8);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(notText)), { file: null, refusal: { reason: 'not-text', name: 'face.png', message: '"face.png" is not plain text (it does not read as UTF-8). Choose a text file.' } });
    const large = chosen('big.txt', utf8('x'.repeat(11)));
    const tooLarge = await takeFile(large, fileRules({ maxBytes: 10 }), decodeUtf8);
    assert.deepStrictEqual({ file: tooLarge.file, reason: tooLarge.refusal.reason, reads: large.reads }, { file: null, reason: 'size', reads: 0 }, 'a file over the limit is refused before a byte is read');
    assert.strictEqual((await takeFile(chosen('fits.txt', utf8('x'.repeat(10))), fileRules({ maxBytes: 10 }), decodeUtf8)).file.text, 'xxxxxxxxxx', 'control: a file at the limit is taken');
    const understated = { ...chosen('liar.txt', utf8('x'.repeat(11))), size: 3 };
    assert.strictEqual((await takeFile(understated, fileRules({ maxBytes: 10 }), decodeUtf8)).refusal.reason, 'size', 'the size a file states is a claim: the bytes read are counted too');
    const wrongKind = await takeFile(chosen('notes.md', utf8('hi')), fileRules({ accept: '.txt' }), decodeUtf8);
    assert.deepStrictEqual({ file: wrongKind.file, reason: wrongKind.refusal.reason }, { file: null, reason: 'kind' });
    const gone = { name: 'gone.txt', type: '', size: 4, arrayBuffer: () => Promise.reject(new Error('NotFoundError')) };
    assert.deepStrictEqual(JSON.parse(JSON.stringify(await takeFile(gone, fileRules({}), decodeUtf8))), { file: null, refusal: { reason: 'unreadable', name: 'gone.txt', message: '"gone.txt" could not be read. Check the file is still where it was, then choose it again.' } });
    const broken = { name: 'broken.txt', type: '', size: 4, arrayBuffer: () => { throw new Error('no such method here'); } };
    assert.strictEqual((await takeFile(broken, fileRules({}), decodeUtf8)).refusal.reason, 'unreadable', 'a read that throws at once is a refusal too, never an exception');
  });
}
// ---- kit/ui/logic.js: which ends of a scroll pane have more beyond them ----
{
  const { edgesBeyond } = Kit.uiLogic;
  const TOLERANCE_PX = 2;
  const edgesAt = (offset, extent = 500, viewport = 200) => JSON.parse(JSON.stringify(edgesBeyond({ offset, extent, viewport }, TOLERANCE_PX)));
  test('uiLogic edgesBeyond: more lies after at the start, before at the end, both in the middle', () => {
    assert.deepStrictEqual(edgesAt(0), { canScroll: true, before: false, after: true }, 'at the start only the far end has more');
    assert.deepStrictEqual(edgesAt(150), { canScroll: true, before: true, after: true }, 'in the middle both ends have more');
    assert.deepStrictEqual(edgesAt(300), { canScroll: true, before: true, after: false }, 'scrolled to the end only the near end has more (500 - 200)');
    assert.deepStrictEqual(edgesAt(0, 200, 200), { canScroll: false, before: false, after: false }, 'control: content that fits has nothing beyond');
  });
  test('uiLogic edgesBeyond: a sub-pixel miss of an end still counts as at the end, and one pixel more does not', () => {
    assert.strictEqual(edgesAt(TOLERANCE_PX).before, false, 'within the tolerance of the start');
    assert.strictEqual(edgesAt(TOLERANCE_PX + 1).before, true, 'just past the tolerance');
    assert.strictEqual(edgesAt(300 - TOLERANCE_PX).after, false, 'within the tolerance of the end');
    assert.strictEqual(edgesAt(300 - TOLERANCE_PX - 1).after, true, 'just short of the tolerance');
    assert.strictEqual(edgesAt(0, 200 + TOLERANCE_PX, 200).canScroll, false, 'overflow within the tolerance is not scrollable');
    assert.strictEqual(edgesAt(0, 200 + TOLERANCE_PX + 1, 200).canScroll, true, 'one pixel more is');
  });
}
// ---- kit/ui/logic.js: a stylesheet with no specificity ----
{
  const { lowSpecificityCss, bannerRole } = Kit.uiLogic;
  test('uiLogic bannerRole: urgency decides when given, the tone decides when not', () => {
    assert.strictEqual(bannerRole('bad'), 'alert', 'a bad banner is read out at once, as it always was');
    assert.strictEqual(bannerRole('warn'), 'status');
    assert.strictEqual(bannerRole(undefined), 'status');
    assert.strictEqual(bannerRole('bad', 'polite'), 'status', 'a bad line that stands for minutes is not an alert');
    assert.strictEqual(bannerRole('good', 'assertive'), 'alert', 'a good one can still be urgent');
    assert.strictEqual(bannerRole(undefined, 'assertive'), 'alert');
  });
  test('uiLogic lowSpecificityCss: every selector goes inside :where() behind html body, keeping lists, bodies and order', () => {
    assert.strictEqual(lowSpecificityCss('.a { color: red; }'), 'html body :where(.a) { color: red; }');
    assert.strictEqual(lowSpecificityCss('.a, .b:hover { color: red; }'), 'html body :where(.a), html body :where(.b:hover) { color: red; }', 'each selector of a list is wrapped on its own');
    assert.strictEqual(lowSpecificityCss('[data-tone="warn"].ui-banner { x: 1; }\n.ui-banner-text b { y: 2; }'), 'html body :where([data-tone="warn"].ui-banner) { x: 1; }\nhtml body :where(.ui-banner-text b) { y: 2; }', 'order and descendant selectors are kept');
    assert.strictEqual(lowSpecificityCss('.a[data-x="1,2"], .b:is(.c, .d) { z: 3; }'), 'html body :where(.a[data-x="1,2"]), html body :where(.b:is(.c, .d)) { z: 3; }', 'a comma inside brackets or parentheses does not split a selector');
  });
  test('uiLogic lowSpecificityCss: a pseudo-element stays outside :where(), at-rules and content strings are left alone', () => {
    assert.strictEqual(lowSpecificityCss('.ui-file::file-selector-button { a: 1; }'), 'html body :where(.ui-file)::file-selector-button { a: 1; }', 'a pseudo-element is not allowed inside :where()');
    assert.strictEqual(lowSpecificityCss('.a::after { content: "{x}"; }'), 'html body :where(.a)::after { content: "{x}"; }', 'braces in a string do not end a rule');
    assert.strictEqual(lowSpecificityCss('@keyframes spin { from { opacity: 0; } }\n.a { b: 1; }'), '@keyframes spin { from { opacity: 0; } }\nhtml body :where(.a) { b: 1; }', 'a keyframes block is copied as it is');
    assert.strictEqual(lowSpecificityCss('@media (width < 10px) { .a { b: 1; } .c, .d { e: 2; } }'), '@media (width < 10px) { html body :where(.a) { b: 1; } html body :where(.c), html body :where(.d) { e: 2; } }', 'the rules inside a media or container query get the same weight, or they would beat a page class when the query matches');
    assert.strictEqual(lowSpecificityCss('@container (min-width: 5px) { .a > .b { c: 1; } }'), '@container (min-width: 5px) { html body :where(.a > .b) { c: 1; } }');
  });
  test('uiLogic select: an option whose id is the empty text is refused with the reason and the fix', () => {
    const refusal = (() => { try { Kit.uiLogic.selectRules([{ id: '', label: 'None' }], undefined); return ''; } catch (error) { return error.message; } })();
    assert.match(refusal, /^Kit\.ui\.Select: option 1 of `options` has the empty text as its `id`, which a native select uses for "nothing chosen"\. Give it another id such as "none", and leave `value` out when nothing is chosen\./);
    assert.doesNotThrow(() => Kit.uiLogic.selectRules([{ id: 'none', label: 'None' }], 'none'), 'control: the suggested id is accepted');
  });
}

// ---- kit/ui/logic.js: the size of a box, for useMeasured ----
{
  const { boxSizeOf } = Kit.uiLogic;
  test('uiLogic boxSizeOf: the inner size of a box in CSS pixels, zeroes without one', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(boxSizeOf({ clientWidth: 240, clientHeight: 96 }))), { width: 240, height: 96 });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(boxSizeOf(null))), { width: 0, height: 0 }, 'no box has no size');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(boxSizeOf(undefined))), { width: 0, height: 0 });
  });
}

// ---- kit/ui/anchor-logic.js: where a surface stands beside a box ----
{
  loadKitFile('kit/ui/anchor-logic.js');
  const { placeBeside, spaceBeside, sharedArea, tailChecked, ANCHOR_SIDES, ANCHOR_GAP_PX } = Kit.uiLogic;
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const ROOM = { left: 0, top: 0, width: 400, height: 300 };
  const TOKEN = { left: 100, top: 100, width: 40, height: 40 };
  const WORDS = { width: 80, height: 30 };
  const touches = (place, box) => sharedArea(place, box) > 0;
  const inside = (place, room) => place.left >= room.left && place.top >= room.top && place.left + place.width <= room.left + room.width && place.top + place.height <= room.top + room.height;

  test('placeBeside: with nothing in the way, over the box, centred, its tail at the box\'s middle', () => {
    // Given a token in open room; when a surface is placed beside it; then it stands above, centred, a gap clear of it.
    assert.deepStrictEqual(plain(placeBeside({ box: TOKEN, size: WORDS, room: ROOM })), { side: 'above', left: 80, top: 60, width: 80, height: 30, tail: { edge: 'bottom', at: 40 }, along: 0 });
    assert.deepStrictEqual(plain(ANCHOR_SIDES), ['above', 'below', 'right', 'left'], 'the order sides are tried in');
  });

  test('placeBeside: a side the room cannot hold is passed over; a side named first is tried first', () => {
    const nearTop = { ...TOKEN, top: 20 };
    const below = placeBeside({ box: nearTop, size: WORDS, room: ROOM });
    assert.strictEqual(below.side, 'below', 'no room above a token at the top');
    assert.strictEqual(below.top, nearTop.top + nearTop.height + ANCHOR_GAP_PX, 'below it by the gap');
    assert.deepStrictEqual(plain(below.tail), { edge: 'top', at: 40 });
    const right = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, side: 'right' });
    assert.deepStrictEqual(plain(right), { side: 'right', left: 150, top: 105, width: 80, height: 30, tail: { edge: 'left', at: 15 }, along: 0 });
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, side: 'left' }).left, 10, 'on the left the gap is kept from its own edge');
  });

  test('placeBeside: kept inside the room by sliding along its side, the tail still on the box', () => {
    const atEdge = { left: 0, top: 100, width: 40, height: 40 };
    const place = placeBeside({ box: atEdge, size: WORDS, room: ROOM });
    assert.strictEqual(place.left, 0, 'slid in from the room\'s left edge');
    assert.strictEqual(place.tail.at, 20, 'the tail still meets the box\'s middle');
    assert.ok(inside(place, ROOM));
  });

  test('placeBeside: never touches a taken box or its own, sliding along a side before changing side', () => {
    // Given a control over the left half of the place above; when placed; then it slides right, still above.
    const control = { left: 60, top: 40, width: 50, height: 40 };
    const slid = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: [control] });
    assert.strictEqual(slid.side, 'above');
    assert.strictEqual(slid.left, 112, 'the first step along that clears it');
    assert.strictEqual(slid.tail.at, 12, 'the tail stays on the straight part of the edge, over the box');
    assert.ok(!touches(slid, control) && !touches(slid, TOKEN));
    // Given a bar across the whole of the place above; then it goes below.
    const bar = { left: 0, top: 50, width: 400, height: 40 };
    const below = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: [bar] });
    assert.strictEqual(below.side, 'below');
    assert.ok(!touches(below, bar));
    assert.strictEqual(plain(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: [] })).side, 'above', 'control: without the bar it stands above');
  });

  test('placeBeside: with whenFull cover, the place covering least when none is free, marked, inside the room', () => {
    // Given the same four bands round the token, which leave no place free beside it.
    const bands = [{ left: 0, top: 55, width: 400, height: 40 }, { left: 0, top: 145, width: 400, height: 40 }, { left: 55, top: 95, width: 40, height: 50 }, { left: 145, top: 95, width: 40, height: 50 }];
    const crowded = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: bands, whenFull: 'cover' });
    assert.strictEqual(crowded.covers, true, 'marked as covering');
    assert.ok(crowded.left >= ROOM.left && crowded.top >= ROOM.top && crowded.left + crowded.width <= ROOM.left + ROOM.width && crowded.top + crowded.height <= ROOM.top + ROOM.height, 'inside the room');
    assert.strictEqual(sharedArea(crowded, TOKEN), 0, 'it covers a band, never its own token, while a place beside the token exists');
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: bands }), null, 'control: hide, the default, gives nothing');
    // A room smaller than the surface: pushed inside from the room's start, covering the token, which is all there is.
    const tight = { left: 90, top: 90, width: 60, height: 60 };
    const squeezed = placeBeside({ box: TOKEN, size: WORDS, room: tight, whenFull: 'cover' });
    assert.deepStrictEqual([squeezed.left, squeezed.top, squeezed.covers], [90, 90, true], 'held at the room\'s start');
    const free = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, whenFull: 'cover' });
    assert.deepStrictEqual(plain(free), plain(placeBeside({ box: TOKEN, size: WORDS, room: ROOM })), 'with a place free, cover changes nothing');
    assert.strictEqual(free.covers, undefined, 'and a free place is not marked');
    assert.throws(() => placeBeside({ box: TOKEN, size: WORDS, room: ROOM, whenFull: 'always' }), /whenFull is "always"; fix: give "hide" or "cover"/);
  });

  test('placeBeside: covering, it would rather stand over its own box than over something taken', () => {
    // Given a room only a little wider than the surface and as tall: every place covers the box but the one on the right,
    // which covers a control.
    const room = { left: 50, top: 0, width: 150, height: 100 };
    const box = { left: 90, top: 40, width: 20, height: 20 };
    const size = { width: 90, height: 100 };
    const control = { left: 150, top: 40, width: 20, height: 20 };
    const crowded = placeBeside({ box, size, room, taken: [control], whenFull: 'cover' });
    assert.strictEqual(sharedArea(crowded, control), 0, 'the control stays clear');
    assert.ok(sharedArea(crowded, box) > 0, 'its own box is covered instead');
    const freeOfControl = placeBeside({ box, size, room, whenFull: 'cover' });
    assert.ok(sharedArea(freeOfControl, box) === 0 && freeOfControl.covers, 'control: with nothing taken the place on the right, over nothing, is chosen');
    const onlyRight = placeBeside({ box, size, room: { ...room, left: 100, width: 100 }, taken: [control], whenFull: 'cover' });
    assert.ok(sharedArea(onlyRight, control) > 0, 'control: where every place covers the control, one is still given');
  });

  test('placeBeside: a place whose tail cannot reach the box is no place', () => {
    // Given the other three sides taken, and a box taken over the token's place above that leaves free only the places slid
    // so far left that a tail could not reach the token from them.
    const sidesTaken = [{ left: 0, top: 145, width: 400, height: 40 }, { left: 55, top: 95, width: 40, height: 50 }, { left: 145, top: 95, width: 40, height: 50 }];
    const overRight = { left: 104, top: 55, width: 120, height: 40 };
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: [...sidesTaken, overRight] }), null);
    const control = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: sidesTaken });
    assert.strictEqual(control.side, 'above', 'control: without the box over its place it stands above');
  });

  test('placeBeside: what it covers is weighed in quarters, so a sliver less covered does not change the side', () => {
    // Given ground along the top of the place above (9 of its 30 pixels) and along the top of the place below (7.8 of 30),
    // both in the second quarter, and both sides beside the token taken.
    const sidesTaken = [{ left: 55, top: 95, width: 40, height: 50 }, { left: 145, top: 95, width: 40, height: 50 }];
    const groundAbove = { left: 0, top: 60, width: 400, height: 9 };
    const groundBelow = { left: 0, top: 150, width: 400, height: 7.8 };
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: sidesTaken, avoid: [[groundAbove, groundBelow]] }).side, 'above', 'the same quarter: the first side wins');
    const thinBelow = { ...groundBelow, height: 4 };
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: sidesTaken, avoid: [[groundAbove, thinBelow]] }).side, 'below', 'control: a quarter less below moves it there');
  });

  test('placeBeside: null when no place is free, or when a length is not a number', () => {
    const tight = { left: 90, top: 90, width: 60, height: 60 };
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: tight }), null, 'a room only a little larger than the box holds nothing beside it');
    // A band over the token, one under it, and one beside it on each side, level with it.
    const [over, under, besideLeft, besideRight] = [{ left: 0, top: 55, width: 400, height: 40 }, { left: 0, top: 145, width: 400, height: 40 }, { left: 55, top: 95, width: 40, height: 50 }, { left: 145, top: 95, width: 40, height: 50 }];
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: [over, under, besideLeft, besideRight] }), null, 'taken on every side');
    assert.strictEqual(placeBeside({ box: { ...TOKEN, left: NaN }, size: WORDS, room: ROOM }), null, 'a box not laid out yet');
    assert.strictEqual(placeBeside({ box: TOKEN, size: { width: 80, height: undefined }, room: ROOM }), null, 'a surface not measured yet');
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: [under, besideLeft, besideRight] }).side, 'above', 'control: one side open is enough');
  });

  test('placeBeside: of free places, the one covering least of the first tier, then of the next', () => {
    // Given a row of doors all along the words' place above and a row of creatures all along it below, with both sides taken.
    const sidesTaken = [{ left: 55, top: 95, width: 40, height: 50 }, { left: 145, top: 95, width: 40, height: 50 }];
    const doors = { left: 0, top: 55, width: 400, height: 40 };
    const creatures = { left: 0, top: 145, width: 400, height: 40 };
    const doorsFirst = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: sidesTaken, avoid: [[doors], [creatures]] });
    assert.strictEqual(doorsFirst.side, 'below', 'the doors, in the first tier, are kept clear, at the cost of the creatures');
    const creaturesFirst = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: sidesTaken, avoid: [[creatures], [doors]] });
    assert.strictEqual(creaturesFirst.side, 'above', 'pinned the other way: the creatures first, so they are the ones kept clear');
    const door = { left: 130, top: 70, width: 10, height: 20 };
    const slid = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, avoid: [[door]] });
    assert.deepStrictEqual([slid.side, touches(slid, door)], ['above', false], 'a place slid along its side clear of a door wins over one centred on it');
    // Covering a sliver of a creature beats covering it whole.
    const sliver = { left: 150, top: 62, width: 40, height: 40 };
    const whole = { left: 60, top: 55, width: 26, height: 26 };
    const lighter = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, avoid: [[sliver, whole]] });
    assert.ok(sharedArea(lighter, whole) === 0 && sharedArea(lighter, sliver) < sliver.width * sliver.height, 'it takes the place that hides least of a creature');
  });

  test('placeBeside: ground larger than the surface is weighed by how much of the surface lies over it', () => {
    const ground = { left: 0, top: 100, width: 400, height: 200 };
    const off = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, side: 'below', avoid: [[ground]] });
    assert.strictEqual(off.side, 'above', 'above stands off the ground; below lies wholly on it');
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, side: 'below' }).side, 'below', 'control: without the ground below is taken as asked');
  });

  test('placeBeside: a held place keeps its side and its slide while free, whatever walks under it', () => {
    const shown = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, side: 'below' });
    const crowd = [[{ left: 100, top: 145, width: 40, height: 40 }]];
    const kept = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, avoid: crowd, held: shown });
    assert.strictEqual(kept.side, 'below', 'held below though above is preferred and a creature now stands below');
    assert.strictEqual(kept.along, shown.along);
    const walked = placeBeside({ box: { ...TOKEN, left: 200 }, size: WORDS, room: ROOM, held: shown });
    assert.deepStrictEqual([walked.side, walked.left - 200], ['below', shown.left - 100], 'it follows its box when the box moves');
    assert.strictEqual(placeBeside({ box: TOKEN, size: WORDS, room: ROOM, avoid: crowd }).side, 'above', 'control: not held, it is chosen anew');
    const blocked = placeBeside({ box: TOKEN, size: WORDS, room: ROOM, taken: [{ left: 0, top: 140, width: 400, height: 160 }], held: shown });
    assert.strictEqual(blocked.side, 'above', 'a held side with nothing free left is chosen anew');
  });

  test('placeBeside: a side that is not one of the four is refused with the fix', () => {
    assert.throws(() => placeBeside({ box: TOKEN, size: WORDS, room: ROOM, side: 'over' }), /side is "over"; fix: give one of above, below, right, left/);
    assert.throws(() => placeBeside({ box: TOKEN, size: WORDS, room: ROOM, held: { side: 'top', along: 0 } }), /side is "top"/);
  });

  test('placeBeside: a panel under its button on a screen, as a popover places it', () => {
    // The popover's room is the window less its 8 px edge, with a gap of 8 px to its button.
    const viewport = { left: 8, top: 8, width: 374, height: 764 };
    const panel = { width: 200, height: 100 };
    const under = (button) => placeBeside({ box: button, size: panel, room: viewport, side: 'below', gap: 8 });
    const button = { left: 150, top: 100, width: 90, height: 44 };
    const centred = under(button);
    assert.deepStrictEqual([centred.left, centred.top], [button.left + button.width / 2 - panel.width / 2, button.top + button.height + 8], 'centred under its anchor, the gap below it');
    assert.strictEqual(under({ left: 0, top: 100, width: 50, height: 44 }).left, 8, 'kept on screen at the left edge');
    assert.strictEqual(under({ left: 340, top: 100, width: 50, height: 44 }).left, 182, 'kept on screen at the right edge');
    assert.deepStrictEqual([under({ left: 150, top: 700, width: 90, height: 44 }).side, under({ left: 150, top: 700, width: 90, height: 44 }).top], ['above', 592], 'flips above when there is no room below');
  });

  test('placeBesideOrSmaller: the whole surface where it fits, else its smaller stand-in, else nothing', () => {
    const { placeBesideOrSmaller } = Kit.uiLogic;
    const DOTS = { width: 44, height: 30 };
    // Given room over the token for the dots but not the words (a band taken from the token's top down past its other sides).
    const tightAbove = { left: 0, top: 0, width: 400, height: 175 };
    const roomy = placeBesideOrSmaller({ box: TOKEN, size: WORDS, room: ROOM, smaller: DOTS });
    assert.deepStrictEqual([roomy.isSmaller, plain(roomy.place)], [false, plain(placeBeside({ box: TOKEN, size: WORDS, room: ROOM }))], 'room for the words: the words');
    const sidesTaken = [{ left: 0, top: 140, width: 400, height: 35 }, { left: 0, top: 0, width: 95, height: 175 }, { left: 145, top: 0, width: 255, height: 175 }];
    const squeezed = placeBesideOrSmaller({ box: TOKEN, size: { width: 80, height: 60 }, room: tightAbove, taken: sidesTaken, smaller: { width: 30, height: 30 } });
    assert.strictEqual(squeezed.isSmaller, true, 'no room for the words: the stand-in');
    assert.ok(squeezed.place && squeezed.place.width === 30 && sidesTaken.every((kept) => !touches(squeezed.place, kept)) && !touches(squeezed.place, TOKEN), 'placed through placeBeside, clear of what is taken and of its box');
    assert.strictEqual(placeBeside({ box: TOKEN, size: { width: 80, height: 60 }, room: tightAbove, taken: sidesTaken }), null, 'control: the words alone have no place there');
    const unmeasured = placeBesideOrSmaller({ box: TOKEN, size: { width: 80, height: 60 }, room: tightAbove, taken: sidesTaken, smaller: null });
    assert.deepStrictEqual([unmeasured.isSmaller, unmeasured.place], [true, null], 'a stand-in not measured yet is drawn unplaced, so it can be measured');
    const nowhere = placeBesideOrSmaller({ box: TOKEN, size: WORDS, room: { left: 90, top: 90, width: 60, height: 60 }, smaller: DOTS });
    assert.deepStrictEqual([nowhere.isSmaller, nowhere.place], [true, null], 'no room even for the stand-in: nothing is drawn');
    const none = placeBesideOrSmaller({ box: TOKEN, size: { width: 80, height: 60 }, room: tightAbove, taken: sidesTaken });
    assert.deepStrictEqual([none.isSmaller, none.place], [false, null], 'without a stand-in: what placeBeside says, nothing');
    const asked = placeBesideOrSmaller({ box: TOKEN, size: { width: 80, height: 60 }, room: tightAbove, taken: sidesTaken, smaller: DOTS, whenFull: 'cover' });
    assert.deepStrictEqual([asked.isSmaller, asked.place && asked.place.covers], [false, true], 'whenFull cover (the person asked to read it): the whole words, where they cover least');
  });

  test('spaceBeside and sharedArea: the room on each side of a box, and the overlap of two', () => {
    assert.deepStrictEqual(plain(spaceBeside(TOKEN, ROOM, 10)), { above: 90, below: 150, right: 250, left: 90 });
    assert.deepStrictEqual(plain(spaceBeside({ left: 0, top: 0, width: 400, height: 300 }, ROOM, 10)), { above: 0, below: 0, right: 0, left: 0 }, 'never below 0');
    assert.strictEqual(sharedArea({ left: 0, top: 0, width: 10, height: 10 }, { left: 5, top: 5, width: 10, height: 10 }), 25);
    assert.strictEqual(sharedArea({ left: 0, top: 0, width: 10, height: 10 }, { left: 10, top: 0, width: 10, height: 10 }), 0, 'touching edges share nothing');
  });

  test('tailChecked: an edge name or an edge and an offset; anything else is refused with the fix', () => {
    assert.deepStrictEqual(plain(tailChecked('bottom')), { edge: 'bottom', at: null });
    assert.deepStrictEqual(plain(tailChecked({ edge: 'left', at: 15 })), { edge: 'left', at: 15 });
    assert.throws(() => tailChecked('down'), /edge is "down"; fix: give one of top, bottom, left, right/);
    assert.throws(() => tailChecked({ edge: 'top', at: 'middle' }), /at` is "middle"/);
  });
}

// ---- kit/ui/pick-logic.js: the step rail's and the reading list's rules ----
{
  const pickContext = { console, performance };
  pickContext.window = pickContext;
  vm.createContext(pickContext);
  ['core', 'ui/logic', 'ui/pick-logic'].forEach((name) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'kit', `${name}.js`), 'utf8'), pickContext, { filename: `${name}.js` }));
  const pick = pickContext.Kit.uiLogic;
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const refusalOf = (call) => {
    try {
      call();
      return '';
    } catch (error) {
      return error.message;
    }
  };
  /** A made-up garden plan: five steps, the fourth waiting on the third. */
  const GARDEN = [
    { id: 'bed', label: 'Bed', answer: 'Raised, 2 m', done: true },
    { id: 'soil', label: 'Soil', answer: 'Loam', done: true },
    { id: 'seeds', label: 'Seeds' },
    { id: 'water', label: 'Watering', disabled: true, why: 'Choose seeds first' },
    { id: 'label', label: 'Label' },
  ];

  test('stepRailChecked: takes a named rail whose open step can be opened; refuses each malformed part by name', () => {
    assert.deepStrictEqual(plain(pick.stepRailChecked({ label: 'Garden', steps: GARDEN, current: 'seeds' })), { label: 'Garden', steps: GARDEN, current: 'seeds' });
    assert.match(refusalOf(() => pick.stepRailChecked({ label: ' ', steps: GARDEN, current: 'bed' })), /stepRailChecked: label/, 'an unnamed rail');
    assert.match(refusalOf(() => pick.stepRailChecked({ label: 'G', steps: [], current: 'bed' })), /steps is \[\]/, 'no steps');
    assert.match(refusalOf(() => pick.stepRailChecked({ label: 'G', steps: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }], current: 'a' })), /id "a" is used twice/, 'an id used twice');
    assert.match(refusalOf(() => pick.stepRailChecked({ label: 'G', steps: [{ id: 'a', label: '' }], current: 'a' })), /step 1 \("a"\) has label/, 'a step with no label');
    assert.match(refusalOf(() => pick.stepRailChecked({ label: 'G', steps: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', disabled: true }], current: 'a' })), /step 2 \("b"\) is disabled and does not say why/, 'a disabled step that does not say why');
    assert.match(refusalOf(() => pick.stepRailChecked({ label: 'G', steps: [{ id: 'a', label: 'A', answer: 3 }], current: 'a' })), /has answer 3/, 'an answer that is not text');
    assert.match(refusalOf(() => pick.stepRailChecked({ label: 'G', steps: GARDEN, current: 'nope' })), /current is "nope", which is not a step; fix: give the id of one of bed, soil/, 'an open step that is not there');
    assert.match(refusalOf(() => pick.stepRailChecked({ label: 'G', steps: GARDEN, current: 'water' })), /current is "water", which is disabled/, 'an open step that cannot be opened');
  });

  test('stepRailPlace: the open step counted from one, and the one line a narrow rail shows, in the page\'s words when given', () => {
    assert.deepStrictEqual(plain(pick.stepRailPlace(GARDEN, 'seeds')), { at: 3, count: 5, line: '3 of 5: Seeds' });
    assert.strictEqual(pick.stepRailPlace(GARDEN, 'bed').line, '1 of 5: Bed', 'the first step is 1, not 0');
    assert.strictEqual(pick.stepRailPlace(GARDEN, 'label', { place: 'Étape {at} sur {count} : {label}' }).line, 'Étape 5 sur 5 : Label');
    assert.match(refusalOf(() => pick.stepRailPlace(GARDEN, 'bed', { plcae: 'x' })), /there is no word "plcae"; fix: give one of place, done, notDone, unavailable/, 'a misspelt word is refused, not ignored');
    assert.match(refusalOf(() => pick.stepRailPlace(GARDEN, 'bed', { place: ' ' })), /word "place" is " "/, 'a blank word is refused');
  });

  test('stepRailSaid: done and the answer, not done yet, or why a step cannot be opened', () => {
    assert.strictEqual(pick.stepRailSaid(GARDEN[0]), 'Done: Raised, 2 m');
    assert.strictEqual(pick.stepRailSaid(GARDEN[2]), 'Not done yet');
    assert.strictEqual(pick.stepRailSaid({ id: 'x', label: 'X', answer: 'Half chosen' }), 'Not done yet: Half chosen', 'an answer given before the step is done is still said');
    assert.strictEqual(pick.stepRailSaid(GARDEN[3]), 'Unavailable: Choose seeds first');
    assert.strictEqual(pick.stepRailSaid(GARDEN[0], { done: 'Fait' }), 'Fait: Raised, 2 m');
  });

  test('stepRailNeighbours: Back and Next go to the nearest step that can be opened, and to none past either end', () => {
    assert.deepStrictEqual(plain(pick.stepRailNeighbours(GARDEN, 'seeds')), { back: 'soil', next: 'label' }, 'Next passes over the disabled step');
    assert.deepStrictEqual(plain(pick.stepRailNeighbours(GARDEN, 'bed')), { back: null, next: 'soil' });
    assert.deepStrictEqual(plain(pick.stepRailNeighbours(GARDEN, 'label')), { back: 'seeds', next: null }, 'Back passes over the disabled step too');
  });

  /** Twenty made-up herbs: more than the search threshold, with one that cannot be chosen. */
  const HERBS = ['Basil', 'Chervil', 'Chives', 'Coriander', 'Dill', 'Fennel', 'Lovage', 'Marjoram', 'Mint', 'Oregano', 'Parsley', 'Rosemary', 'Sage', 'Savory', 'Sorrel', 'Tarragon', 'Thyme', 'Lemon balm', 'Hyssop', 'Bay'].map((name) => ({ id: name.toLowerCase().replace(' ', '-'), label: name, line: name.length > 5 ? 'Tall' : 'Low' }));
  HERBS[5] = { ...HERBS[5], disabled: true, why: 'Out of season', keywords: 'anise aniseed' };

  test('readingListChecked: one choice or several up to a most; refuses each malformed part by name', () => {
    assert.deepStrictEqual(plain(pick.readingListChecked({ label: 'Herbs', rows: HERBS, selected: 'mint' })), { label: 'Herbs', rows: plain(HERBS), selected: 'mint', multiple: false, most: null });
    assert.strictEqual(pick.readingListChecked({ label: 'Herbs', rows: HERBS }).selected, null, 'nothing chosen yet is null');
    assert.deepStrictEqual(plain(pick.readingListChecked({ label: 'Herbs', rows: HERBS, multiple: true, most: 3 }).selected), [], 'several, nothing chosen yet, is an empty list');
    assert.deepStrictEqual(plain(pick.readingListChecked({ label: 'Herbs', rows: [] }).rows), [], 'an empty list is allowed: the part says so in a line');
    assert.match(refusalOf(() => pick.readingListChecked({ label: '', rows: HERBS })), /readingListChecked: label/);
    assert.match(refusalOf(() => pick.readingListChecked({ label: 'H', rows: 'mint' })), /rows is "mint"/);
    assert.match(refusalOf(() => pick.readingListChecked({ label: 'H', rows: [{ id: 'a', label: 'A', disabled: true }] })), /row 1 \("a"\) is disabled and does not say why/);
    assert.match(refusalOf(() => pick.readingListChecked({ label: 'H', rows: [{ id: 'a', label: 'A', line: 4 }] })), /has line 4/);
    assert.match(refusalOf(() => pick.readingListChecked({ label: 'H', rows: HERBS, selected: 'oak' })), /selected names "oak", which is not a row/);
    assert.match(refusalOf(() => pick.readingListChecked({ label: 'H', rows: HERBS, selected: ['mint'] })), /selected is a list but multiple is not true/);
    assert.match(refusalOf(() => pick.readingListChecked({ label: 'H', rows: HERBS, multiple: true, selected: 'mint' })), /selected is "mint" but multiple is true/);
    assert.match(refusalOf(() => pick.readingListChecked({ label: 'H', rows: HERBS, multiple: true, most: 0 })), /most is 0; fix: a whole number from 1/);
    assert.match(refusalOf(() => pick.readingListChecked({ label: 'H', rows: HERBS, most: 2 })), /most is given but multiple is not/);
    assert.match(refusalOf(() => pick.readingListChecked({ label: 'H', rows: HERBS, multiple: true, most: 1, selected: ['mint', 'sage'] })), /2 rows are selected and most is 1/);
  });

  test('readingListShown: no search for twelve rows or fewer; past twelve, every typed word must match the label, the line or the keywords', () => {
    const twelve = HERBS.slice(0, pick.READING_LIST_SEARCH_FROM);
    assert.strictEqual(pick.READING_LIST_SEARCH_FROM, 12);
    assert.deepStrictEqual(plain(pick.readingListShown(twelve, 'mint')), { rows: plain(twelve), isSearchShown: false, isFiltered: false }, 'twelve rows: no search, and a query left over does not hide rows');
    const thirteen = HERBS.slice(0, pick.READING_LIST_SEARCH_FROM + 1);
    assert.strictEqual(pick.readingListShown(thirteen, '').isSearchShown, true, 'thirteen rows: a search');
    assert.deepStrictEqual(pick.readingListShown(HERBS, 'MINT').rows.map((row) => row.id), ['mint'], 'any case');
    assert.deepStrictEqual(pick.readingListShown(HERBS, 'tall s').rows.map((row) => row.id), ['chives', 'fennel', 'parsley', 'rosemary', 'savory', 'sorrel', 'hyssop'], 'every word, across the label, the line and the keywords');
    assert.deepStrictEqual(pick.readingListShown(HERBS, 'aniseed').rows.map((row) => row.id), ['fennel'], 'keywords are searched though never drawn');
    assert.deepStrictEqual(plain(pick.readingListShown(HERBS, 'zzz')), { rows: [], isSearchShown: true, isFiltered: true });
    assert.strictEqual(pick.readingListShown(HERBS, '').isFiltered, false, 'an empty query filters nothing');
    assert.strictEqual(pick.readingListShown(twelve, '', { searchFrom: 3 }).isSearchShown, true, 'the threshold is the page\'s to lower');
  });

  test('readingListLimited: at the most, every row not chosen is disabled and says why; below it, rows are untouched', () => {
    const rows = HERBS.slice(0, 4);
    assert.strictEqual(pick.readingListLimited(rows, ['basil'], 2), rows, 'below the most: the same rows');
    assert.strictEqual(pick.readingListLimited(rows, ['basil', 'dill'], null), rows, 'no most: the same rows');
    const full = pick.readingListLimited(rows, ['basil', 'chives'], 2);
    assert.deepStrictEqual(full.map((row) => [row.id, row.disabled === true, row.why || '']), [['basil', false, ''], ['chervil', true, 'Already 2 chosen'], ['chives', false, ''], ['coriander', true, 'Already 2 chosen']]);
    assert.strictEqual(pick.readingListLimited([HERBS[5], HERBS[0]], ['basil'], 1)[0].why, 'Out of season', 'a row already disabled keeps its own reason');
    assert.strictEqual(pick.readingListLimited(rows, ['basil'], 1, { full: 'Plein ({most})' })[1].why, 'Plein (1)');
  });
}

runner.done();
