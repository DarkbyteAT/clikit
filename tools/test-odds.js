#!/usr/bin/env node
/**
 * Tests for kit/odds.js (`Kit.odds`): how likely each total of a dice plan is.
 *
 * Run: node tools/test-odds.js
 *
 * Three independent witnesses are held against the exact distribution:
 *   1. values worked out by hand (2d6, advantage, 4d6kh3, fudge dice, d%);
 *   2. an enumeration of the real `Kit.dice.roll`: a scripted random source walks every sequence of faces the
 *      roller can ask for and weighs each by its probability, so the comparison is with the roller itself and
 *      not with a second description of its rules;
 *   3. 200,000 seeded rolls of `Kit.dice.roll` for one plan of each notation form.
 *
 * The kit is loaded as a selection (`odds` and what it declares it needs), so a missing `@needs` fails here.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');

const Kit = load(['odds']);
const { odds, dice } = Kit;

/** Largest difference allowed between two probabilities that should be equal: room for float rounding only. */
const EXACT_TOLERANCE = 1e-12;
/**
 * Largest relative difference allowed against the enumeration of the roller. Relative, because the chances that
 * prove the explosion cap is modelled are far below any absolute tolerance (2^-50 and smaller).
 */
const RELATIVE_TOLERANCE = 1e-9;
/** Seeded rolls per plan in the sampling test. */
const SAMPLE_ROLLS = 200000;
/**
 * Sampling tolerance, in standard errors of a proportion (or of the mean). A correct distribution lands outside
 * five standard errors about once in two million comparisons; the seeds are fixed, so the run never flickers.
 */
const SAMPLE_STANDARD_ERRORS = 5;
/** Added to the sampling tolerance so a total whose exact chance is 0 or 1 is not held to a zero-width band. */
const SAMPLE_FLOOR = 1e-9;
/** Seed of the first sampled plan; each later plan uses the next seed. */
const SAMPLE_SEED = 20261117;
/** Most roll sequences the enumeration may walk for one plan, so a mistaken plan cannot hang the run. */
const ENUMERATION_PATH_LIMIT = 400000;

/** One plan of each notation form in the header of kit/dice.js. */
const NOTATION_FORMS = ['2d6+3', 'd20', '4d6kh3', '2d20kl1', '4d6dl1', '4d6dh1', '3d6!', 'd20 adv', 'd20 dis', 'd%', '4dF'];

/** Plans small enough to enumerate through the real roller, covering every form and their combinations. */
const ENUMERABLE_PLANS = [
  '2d6', '2d6+3', 'd20', 'd20 adv', 'd20 dis+2', '2d20kl1-1', '4d6kh3', '4d6dl1', '4d6dh1', '3d4kl2', '3d4k2', '3d4d1',
  '4d6kh1', '4d6kh4', '4d6dl3', '4dF', '2dF-1dF', '3dFkh1', '3dFkl2', 'd%', '2d4+1d6-2', '1d6-1d4', '-2d4+10', '7', '-3+2',
  '1d2!', '2d3!', '3d2!', '1d6!+1d4', '-1d3!', '2d1!', '3d2!kh2', '2d3!kl1', '3d3!kh1', '2d2!kl2', '3d1!kh2',
];

const tests = [];
const test = (name, body) => tests.push({ name, body });

const near = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: got ${actual}, expected ${expected} (tolerance ${tolerance})`);

/** The chance of exactly one total, 0 outside the distribution. */
const chanceOf = (distribution, total) => {
  const index = total - distribution.min;
  return index >= 0 && index < distribution.chances.length ? distribution.chances[index] : 0;
};
const sumOf = (numbers) => numbers.reduce((sum, value) => sum + value, 0);

/**
 * Every result `Kit.dice.roll` can give for a plan, with its probability, by walking the roller itself.
 * The random source is scripted: `script[i]` is the choice at the i-th request. A request past the end of the
 * script takes the first choice and records how many there were, and the next script is the odometer successor.
 * @param {string} notation
 * @param {function(Object): (number|string)} [keyOf]  what to tell results apart by; the total unless given
 * @returns {Map<number|string, number>} total (or key) -> probability
 */
function enumerateRolls(notation, keyOf = (result) => result.total) {
  const plan = dice.parse(notation);
  const totals = new Map();
  let script = [];
  for (let pathCount = 0; script; pathCount++) {
    assert.ok(pathCount < ENUMERATION_PATH_LIMIT, `${notation} has more than ${ENUMERATION_PATH_LIMIT} roll sequences`);
    const choiceCounts = [];
    let probability = 1;
    const scripted = {
      int: (low, high) => {
        const position = choiceCounts.length;
        const count = high - low + 1;
        choiceCounts.push(count);
        probability /= count;
        return low + (position < script.length ? script[position] : 0);
      },
    };
    const key = keyOf(dice.roll(plan, scripted));
    totals.set(key, (totals.get(key) || 0) + probability);
    script = nextScript(script, choiceCounts);
  }
  return totals;
}

/** The script after this one in odometer order, or null when every sequence has been walked. */
function nextScript(script, choiceCounts) {
  const choices = choiceCounts.map((count, position) => (position < script.length ? script[position] : 0));
  for (let position = choices.length - 1; position >= 0; position--) {
    if (choices[position] + 1 < choiceCounts[position]) return [...choices.slice(0, position), choices[position] + 1];
  }
  return null;
}

/** Asserts a distribution equals a total -> probability map: same totals, each chance equal to nine significant figures. */
function assertMatchesMap(distribution, expectedTotals, what) {
  const expectedMin = Math.min(...expectedTotals.keys());
  const expectedMax = Math.max(...expectedTotals.keys());
  assert.strictEqual(distribution.min, expectedMin, `${what}: lowest total`);
  assert.strictEqual(distribution.max, expectedMax, `${what}: highest total`);
  for (let total = expectedMin; total <= expectedMax; total++) {
    const expected = expectedTotals.get(total) || 0;
    near(chanceOf(distribution, total), expected, expected * RELATIVE_TOLERANCE, `${what}: chance of ${total}`);
  }
}

const assertSameDistribution = (actual, expected, what) => {
  assert.strictEqual(actual.min, expected.min, `${what}: lowest total`);
  assert.strictEqual(actual.max, expected.max, `${what}: highest total`);
  expected.chances.forEach((chance, index) => near(actual.chances[index], chance, EXACT_TOLERANCE, `${what}: chance of ${expected.min + index}`));
};

const assertThrowsNaming = (body, pattern, what) => assert.throws(body, (error) => pattern.test(error.message), `${what}: expected an error matching ${pattern}`);

// ---- known exact values --------------------------------------------------------------------------------------------

test('2d6: the triangle, by hand', () => {
  const distribution = odds.of('2d6');
  assert.strictEqual(distribution.min, 2);
  assert.strictEqual(distribution.max, 12);
  [1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1].forEach((ways, index) => near(distribution.chances[index], ways / 36, EXACT_TOLERANCE, `chance of ${2 + index}`));
  near(odds.mean('2d6'), 7, EXACT_TOLERANCE, 'mean');
});

test('d20 with advantage and disadvantage, by hand', () => {
  const advantage = odds.of('d20 adv');
  const disadvantage = odds.of('d20 dis');
  // The highest of two dice is at most f in f*f of 400 cases, so it is exactly f in f*f - (f-1)*(f-1) = 2f - 1.
  for (let face = 1; face <= 20; face++) {
    near(chanceOf(advantage, face), (2 * face - 1) / 400, EXACT_TOLERANCE, `advantage shows ${face}`);
    near(chanceOf(disadvantage, face), (2 * (21 - face) - 1) / 400, EXACT_TOLERANCE, `disadvantage shows ${face}`);
  }
  near(odds.chance('d20 adv', 'atLeast', 11), 0.75, EXACT_TOLERANCE, 'advantage, 11 or more');
  near(odds.chance('d20 dis', 'atLeast', 11), 0.25, EXACT_TOLERANCE, 'disadvantage, 11 or more');
  near(odds.mean('d20 adv'), 13.825, EXACT_TOLERANCE, 'advantage mean');
  near(odds.mean('d20 dis'), 7.175, EXACT_TOLERANCE, 'disadvantage mean');
});

test('4d6kh3: ends, mean and a middle value, by hand', () => {
  const distribution = odds.of('4d6kh3');
  assert.strictEqual(distribution.min, 3);
  assert.strictEqual(distribution.max, 18);
  near(chanceOf(distribution, 3), 1 / 1296, EXACT_TOLERANCE, 'all ones');
  // 18 needs at least three sixes: four sixes (1 way) or exactly three (4 places x 5 other faces).
  near(chanceOf(distribution, 18), 21 / 1296, EXACT_TOLERANCE, 'three sixes');
  near(chanceOf(distribution, 13), 172 / 1296, EXACT_TOLERANCE, 'the most likely total');
  near(odds.mean(distribution), 15869 / 1296, EXACT_TOLERANCE, 'mean');
});

test('4dF: fudge dice, by hand', () => {
  const distribution = odds.of('4dF');
  assert.strictEqual(distribution.min, -4);
  assert.strictEqual(distribution.max, 4);
  [1, 4, 10, 16, 19, 16, 10, 4, 1].forEach((ways, index) => near(distribution.chances[index], ways / 81, EXACT_TOLERANCE, `chance of ${index - 4}`));
  near(odds.mean(distribution), 0, EXACT_TOLERANCE, 'mean');
});

test('d%: a hundred equal chances', () => {
  const distribution = odds.of('d%');
  assert.strictEqual(distribution.min, 1);
  assert.strictEqual(distribution.max, 100);
  distribution.chances.forEach((chance, index) => near(chance, 0.01, EXACT_TOLERANCE, `chance of ${index + 1}`));
  near(odds.chance('d%', 'atMost', 35), 0.35, EXACT_TOLERANCE, '35 or under');
});

test('exploding dice: by hand, and the bound from Kit.dice.LIMITS.EXPLOSIONS', () => {
  const distribution = odds.of('1d6!');
  near(chanceOf(distribution, 1), 1 / 6, EXACT_TOLERANCE, 'a one');
  assert.strictEqual(chanceOf(distribution, 6), 0, 'a six always adds a die, so the total is never 6');
  near(chanceOf(distribution, 7), 1 / 36, EXACT_TOLERANCE, 'six then one');
  near(chanceOf(distribution, 13), 1 / 216, EXACT_TOLERANCE, 'six, six, one');
  // The roller stops adding dice after LIMITS.EXPLOSIONS, so the highest total is every die on its top face.
  assert.strictEqual(distribution.max, (1 + dice.LIMITS.EXPLOSIONS) * 6);
  // Without the cap the mean would be 3.5 * 6 / 5; the cap changes it by less than 6^-50.
  near(odds.mean(distribution), 4.2, EXACT_TOLERANCE, 'mean of 1d6!');
  near(odds.mean('3d6!'), 12.6, EXACT_TOLERANCE, 'mean of 3d6!');
  // A one-sided die is always on its top face: two dice plus exactly LIMITS.EXPLOSIONS more, each showing 1.
  assert.deepStrictEqual([...odds.of('2d1!').chances], [1]);
  assert.strictEqual(odds.of('2d1!').min, 2 + dice.LIMITS.EXPLOSIONS);
});

// ---- every form, three ways ----------------------------------------------------------------------------------------

test('every notation form in the dice header: a distribution over the right range that sums to 1', () => {
  NOTATION_FORMS.forEach((notation) => {
    const plan = dice.parse(notation);
    const distribution = odds.of(notation);
    const range = dice.range(plan);
    assert.strictEqual(distribution.min, range.min, `${notation}: lowest total`);
    assert.strictEqual(distribution.max, range.max, `${notation}: highest total`);
    assert.strictEqual(distribution.chances.length, distribution.max - distribution.min + 1, `${notation}: one chance per total`);
    assert.ok(distribution.chances.every((chance) => chance >= 0 && chance <= 1), `${notation}: every chance is a probability`);
    assert.ok(distribution.chances[0] > 0 && distribution.chances[distribution.chances.length - 1] > 0, `${notation}: the ends are possible totals`);
    near(sumOf(distribution.chances), 1, EXACT_TOLERANCE, `${notation}: sum of chances`);
    assertSameDistribution(odds.of(plan), distribution, `${notation}: a parsed plan gives the same answer as its text`);
  });
});

test('the exact distribution equals an enumeration of the real roller, plan by plan', () => {
  ENUMERABLE_PLANS.forEach((notation) => {
    const enumerated = enumerateRolls(notation);
    near(sumOf([...enumerated.values()]), 1, EXACT_TOLERANCE, `${notation}: the enumeration itself sums to 1`);
    assertMatchesMap(odds.of(notation), enumerated, notation);
  });
});

test('Kit.dice.range gives the lowest and highest total the roller reaches, explosions included', () => {
  ENUMERABLE_PLANS.forEach((notation) => {
    const totals = [...enumerateRolls(notation).keys()];
    assert.deepStrictEqual({ ...dice.range(notation) }, { min: Math.min(...totals), max: Math.max(...totals) }, notation);
  });
  // The comparison can fail: the same roller, held to the range of the plan without its explosions.
  assert.notDeepStrictEqual({ ...dice.range('2d3') }, { ...dice.range('2d3!') });
});

test('the enumeration can tell two plans apart (it is not agreeing with everything)', () => {
  assert.throws(() => assertMatchesMap(odds.of('4d6kh3'), enumerateRolls('4d6kl3'), 'mismatched plans'));
  assert.throws(() => assertMatchesMap(odds.of('2d3!'), enumerateRolls('2d3'), 'mismatched plans'));
});

test(`${SAMPLE_ROLLS} seeded rolls of each form agree within ${SAMPLE_STANDARD_ERRORS} standard errors`, () => {
  NOTATION_FORMS.forEach((notation, formIndex) => {
    const plan = dice.parse(notation);
    const distribution = odds.of(plan);
    const rng = Kit.rng(SAMPLE_SEED + formIndex);
    const counts = new Map();
    let totalSum = 0;
    for (let rollIndex = 0; rollIndex < SAMPLE_ROLLS; rollIndex++) {
      const { total } = dice.roll(plan, rng);
      counts.set(total, (counts.get(total) || 0) + 1);
      totalSum += total;
    }
    counts.forEach((count, total) => assert.ok(chanceOf(distribution, total) > 0, `${notation}: rolled ${total}, which the distribution calls impossible`));
    let variance = 0;
    const mean = odds.mean(distribution);
    distribution.chances.forEach((chance, index) => {
      const total = distribution.min + index;
      const standardError = Math.sqrt((chance * (1 - chance)) / SAMPLE_ROLLS);
      near((counts.get(total) || 0) / SAMPLE_ROLLS, chance, SAMPLE_STANDARD_ERRORS * standardError + SAMPLE_FLOOR, `${notation}: share of rolls totalling ${total}`);
      variance += chance * (total - mean) ** 2;
    });
    near(totalSum / SAMPLE_ROLLS, mean, SAMPLE_STANDARD_ERRORS * Math.sqrt(variance / SAMPLE_ROLLS) + SAMPLE_FLOOR, `${notation}: mean of the rolls`);
  });
});

test('the sampling check can fail: the same rolls do not fit a neighbouring plan', () => {
  const rng = Kit.rng(SAMPLE_SEED);
  const wrong = odds.of('2d6+4');
  let hits = 0;
  for (let rollIndex = 0; rollIndex < SAMPLE_ROLLS; rollIndex++) hits += dice.roll('2d6+3', rng).total === 10 ? 1 : 0;
  const chance = chanceOf(wrong, 10);
  const standardError = Math.sqrt((chance * (1 - chance)) / SAMPLE_ROLLS);
  assert.ok(Math.abs(hits / SAMPLE_ROLLS - chance) > SAMPLE_STANDARD_ERRORS * standardError + SAMPLE_FLOOR, 'a one-point shift is detected');
});

// ---- comparisons ---------------------------------------------------------------------------------------------------

test('chance: at least, at most, exactly, above, below', () => {
  near(odds.chance('2d6', 'atLeast', 10), 6 / 36, EXACT_TOLERANCE, 'atLeast');
  near(odds.chance('2d6', 'atMost', 4), 6 / 36, EXACT_TOLERANCE, 'atMost');
  near(odds.chance('2d6', 'exactly', 7), 6 / 36, EXACT_TOLERANCE, 'exactly');
  near(odds.chance('2d6', 'above', 10), 3 / 36, EXACT_TOLERANCE, 'above');
  near(odds.chance('2d6', 'below', 4), 3 / 36, EXACT_TOLERANCE, 'below');
  near(odds.chance('2d6', 'atLeast', 6.5), 21 / 36, EXACT_TOLERANCE, 'a target between two totals');
});

test('chance of a Kit.dice.check: 15 or more on d20+5 with advantage is 79.75%', () => {
  const notation = dice.check(5, 'adv');
  near(odds.chance(notation, 'atLeast', 15), 0.7975, EXACT_TOLERANCE, 'advantage');
  near(odds.chance(dice.check(5), 'atLeast', 15), 0.55, EXACT_TOLERANCE, 'plain');
  near(odds.chance(dice.check(5, 'dis'), 'atLeast', 15), 0.3025, EXACT_TOLERANCE, 'disadvantage');
  near(odds.chance(dice.check(-2), 'atLeast', 15), 0.2, EXACT_TOLERANCE, 'a penalty');
  assert.strictEqual(odds.percent(odds.chance(notation, 'atLeast', 15)), '79.75%');
});

test('edges: an impossible target is exactly 0 and a certain one exactly 1', () => {
  assert.strictEqual(odds.chance('d20+5', 'atLeast', 26), 0);
  assert.strictEqual(odds.chance('d20+5', 'atLeast', 6), 1);
  assert.strictEqual(odds.chance('d20+5', 'atMost', 5), 0);
  assert.strictEqual(odds.chance('d20+5', 'atMost', 25), 1);
  assert.strictEqual(odds.chance('d20+5', 'exactly', 5.5), 0);
  assert.strictEqual(odds.chance('3d6!', 'atLeast', 3), 1);
  assert.strictEqual(odds.chance('3d6!', 'above', 100000), 0);
  // Summing floats rarely lands on 1 exactly; certainty must not depend on it, for any plan.
  [...NOTATION_FORMS, ...ENUMERABLE_PLANS].forEach((notation) => {
    const { min, max } = odds.of(notation);
    assert.strictEqual(odds.chance(notation, 'atLeast', min), 1, `${notation}: its lowest total or more`);
    assert.strictEqual(odds.chance(notation, 'atMost', max), 1, `${notation}: its highest total or less`);
    assert.strictEqual(odds.chance(notation, 'below', min), 0, `${notation}: below its lowest total`);
  });
});

test('edges: a modifier only, a number, and the fewest dice a group may keep', () => {
  assert.deepStrictEqual([...odds.of('5').chances], [1]);
  assert.strictEqual(odds.of('5').min, 5);
  assert.strictEqual(odds.of('-3+2').min, -1);
  assert.strictEqual(odds.of(-4).max, -4);
  assert.strictEqual(odds.chance('5', 'exactly', 5), 1);
  assert.strictEqual(odds.mean('5'), 5);
  assertSameDistribution(odds.of('4d6dl3+2'), odds.add(odds.highest('d6', 'd6', 'd6', 'd6'), 2), 'dropping all but one die keeps the highest');
});

test('what the parser refuses is refused here too, as text and as a plan made by hand', () => {
  assertThrowsNaming(() => odds.of('4d6kh0'), /Kit\.dice: "4d6kh0" keeps none of its 4 dice/, 'a group that keeps nothing, as text');
  assertThrowsNaming(() => odds.of('2dF!'), /Kit\.dice: fudge dice cannot explode/, 'exploding fudge dice, as text');
  const handMade = (term) => ({ text: 'by hand', terms: [{ sign: 1, count: 4, sides: 6, isFudge: false, explodes: false, keep: null, ...term }] });
  assertThrowsNaming(() => odds.of(handMade({ keep: { highest: true, count: 0 } })), /Kit\.odds\.of: term 1 of "by hand" keeps 0 of 4 dice.*fix: build the plan with Kit\.dice\.parse/, 'a group that keeps nothing, by hand');
  assertThrowsNaming(() => odds.of(handMade({ sides: 3, isFudge: true, explodes: true })), /Kit\.odds\.of: term 1 of "by hand" asks fudge dice to explode.*fix: build the plan with Kit\.dice\.parse/, 'exploding fudge dice, by hand');
  // Accept arm: the same hand-made shapes, within what the parser makes, are answered.
  assertSameDistribution(odds.of(handMade({ keep: { highest: true, count: 1 } })), odds.of('4d6kh1'), 'a hand-made keep rule');
  assertSameDistribution(odds.of(handMade({ sides: 3, isFudge: true })), odds.of('4dF'), 'hand-made fudge dice');
  assertSameDistribution(odds.of(handMade({ explodes: true, count: 1, sides: 2 })), odds.of('1d2!'), 'a hand-made exploding group');
});

test('edges: zero dice is refused by the parser, and the refusal reaches the caller', () => {
  assertThrowsNaming(() => odds.of('0d6'), /at least one die/, 'zero dice');
});

// ---- composing -----------------------------------------------------------------------------------------------------

test('add: independent rolls sum; a number shifts; order does not matter', () => {
  assertSameDistribution(odds.add('d6', 'd6'), odds.of('2d6'), 'd6 + d6');
  assertSameDistribution(odds.add('2d6', 3), odds.of('2d6+3'), '2d6 shifted by 3');
  assertSameDistribution(odds.add('d20 adv', 5, 'd4'), odds.of('2d20kh1+1d4+5'), 'attack roll plus a bonus die');
  assertSameDistribution(odds.add('d4', odds.of('d8')), odds.add(odds.of('d8'), 'd4'), 'commutes');
  assertSameDistribution(odds.add('d6'), odds.of('d6'), 'one argument');
});

test('negate and comparing two rolls: an opposed check', () => {
  assertSameDistribution(odds.negate('d6'), odds.of('-1d6'), 'negate');
  // Two equal dice: 6 ties in 36, and the rest split evenly.
  near(odds.chance('d6', 'above', 'd6'), 15 / 36, EXACT_TOLERANCE, 'beats');
  near(odds.chance('d6', 'atLeast', 'd6'), 21 / 36, EXACT_TOLERANCE, 'beats or ties');
  near(odds.chance('d6', 'exactly', odds.of('d6')), 6 / 36, EXACT_TOLERANCE, 'ties');
  near(odds.chance(odds.add('d20 adv', 5, 'd4'), 'atLeast', 15), 1 - sumOf([1, 2, 3, 4].map((bonus) => ((9 - bonus) / 20) ** 2 / 4)), EXACT_TOLERANCE, 'attack plus a bonus die against a target');
});

test('highest and lowest: advantage on any roll, composed by the caller', () => {
  assertSameDistribution(odds.highest('d20', 'd20'), odds.of('d20 adv'), 'highest of two d20');
  assertSameDistribution(odds.lowest('d20', 'd20'), odds.of('d20 dis'), 'lowest of two d20');
  assertSameDistribution(odds.highest('d6', 'd6', 'd6'), odds.of('3d6kh1'), 'highest of three');
  assertSameDistribution(odds.highest('d4', 9), odds.of(9), 'a number above the whole roll');
  near(odds.chance(odds.highest('d4', 'd8'), 'atMost', 3), (3 / 4) * (3 / 8), EXACT_TOLERANCE, 'different dice');
});

test('uniform and branch: a rule the kit does not know (a natural 1 misses, a natural 20 hits)', () => {
  assertSameDistribution(odds.uniform(1, 20), odds.of('d20'), 'uniform');
  const ARMOUR = 30;
  const hit = odds.branch('d20', (face) => (face === 1 ? 0 : face === 20 ? 1 : odds.chance(odds.add(face, 5, 'd4'), 'atLeast', ARMOUR) === 1 ? 1 : 0));
  near(odds.chance(hit, 'exactly', 1), 1 / 20, EXACT_TOLERANCE, 'only a natural 20 hits armour 30');
  // Each outcome may itself be a roll: damage only on a hit (11 or more), nothing on a miss.
  const damage = odds.branch('d20', (face) => (face >= 11 ? '2d6' : 0));
  near(chanceOf(damage, 0), 0.5, EXACT_TOLERANCE, 'a miss deals nothing');
  near(chanceOf(damage, 7), 0.5 * (6 / 36), EXACT_TOLERANCE, 'seven damage');
  near(odds.mean(damage), 3.5, EXACT_TOLERANCE, 'expected damage');
  near(sumOf(damage.chances), 1, EXACT_TOLERANCE, 'sums to 1');
});

test('distributions are values: nothing a call is given is changed, and a result cannot be written to', () => {
  const first = odds.of('2d6');
  const snapshot = JSON.stringify(first);
  odds.add(first, 'd4');
  odds.negate(first);
  odds.highest(first, 3);
  odds.summary(first);
  assert.strictEqual(JSON.stringify(first), snapshot);
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.chances));
  assert.deepStrictEqual(Object.keys(JSON.parse(snapshot)).sort(), ['chances', 'max', 'min'], 'plain data: it survives JSON');
  assertSameDistribution(odds.of(JSON.parse(snapshot)), first, 'a distribution that went through JSON is accepted back');
});

// ---- showing odds to a person --------------------------------------------------------------------------------------

test('summary: plain rows a view can print', () => {
  const summary = odds.summary('2d6');
  assert.strictEqual(summary.min, 2);
  assert.strictEqual(summary.max, 12);
  near(summary.mean, 7, EXACT_TOLERANCE, 'mean');
  assert.strictEqual(summary.median, 7);
  assert.strictEqual(summary.mostLikely, 7);
  assert.strictEqual(summary.rows.length, 11);
  assert.deepStrictEqual(Object.keys(summary.rows[0]), ['total', 'chance', 'atLeast', 'atMost']);
  assert.strictEqual(summary.rows[0].total, 2);
  assert.strictEqual(summary.rows[0].atLeast, 1);
  assert.strictEqual(summary.rows[10].atMost, 1);
  near(summary.rows[5].chance, 6 / 36, EXACT_TOLERANCE, 'chance of 7');
  near(summary.rows[5].atLeast, 21 / 36, EXACT_TOLERANCE, '7 or more');
  near(summary.rows[5].atMost, 21 / 36, EXACT_TOLERANCE, '7 or less');
  summary.rows.forEach((row) => near(row.atLeast, odds.chance('2d6', 'atLeast', row.total), EXACT_TOLERANCE, `row ${row.total} agrees with chance`));
  assert.strictEqual(odds.summary('d20 dis').median, 6, 'the median is the lowest total with at least half the chance at or below it');
  // Exactly half the chance at or below a total makes it the median, however the running sum rounded.
  [2, 4, 6, 10, 12, 20, 100].forEach((sides) => assert.strictEqual(odds.summary(`d${sides}`).median, sides / 2, `median of d${sides}`));
  assert.strictEqual(JSON.parse(JSON.stringify(summary)).rows.length, 11, 'plain data');
});

test('percent: readable, and never calls a possible thing impossible or an uncertain thing certain', () => {
  assert.strictEqual(odds.percent(0.7975), '79.75%');
  assert.strictEqual(odds.percent(0.5), '50%');
  assert.strictEqual(odds.percent(1 / 36), '2.78%');
  assert.strictEqual(odds.percent(1 / 3, 0), '33%');
  assert.strictEqual(odds.percent(0), '0%');
  assert.strictEqual(odds.percent(1), '100%');
  assert.strictEqual(odds.percent(6 ** -8), '<0.01%');
  assert.strictEqual(odds.percent(1 - 6 ** -8), '>99.99%');
  assert.strictEqual(odds.percent(0.001, 0), '<1%');
});

// ---- errors --------------------------------------------------------------------------------------------------------

test('errors name the function, the cause and the fix', () => {
  assertThrowsNaming(() => odds.of(null), /Kit\.odds\.of: .*null/, 'null');
  assertThrowsNaming(() => odds.of(2.5), /Kit\.odds\.of: .*2\.5.*whole number/, 'a fractional number');
  assertThrowsNaming(() => odds.of('2d6 3'), /Kit\.dice: cannot read/, 'bad notation keeps the parser\'s message');
  assertThrowsNaming(() => odds.of({ min: 0, chances: [] }), /Kit\.odds\.of: .*chances/, 'an empty distribution');
  assertThrowsNaming(() => odds.of({ min: 0, chances: [0.5, 0.2] }), /Kit\.odds\.of: .*sum to 1/, 'chances that do not sum to 1');
  assertThrowsNaming(() => odds.of({ text: 'x', terms: [{ sign: 1, count: 500, sides: 6, isFudge: false, explodes: false, keep: null }] }), /Kit\.odds\.of: .*500.*DICE_PER_TERM/, 'a hand-made plan over the dice limit');
  assertThrowsNaming(() => odds.of({ text: 'x', terms: [{ sign: 1, value: 1.5 }] }), /Kit\.odds\.of: .*1\.5/, 'a hand-made plan with a fractional modifier');
  assertThrowsNaming(() => odds.chance('2d6', 'atleast', 7), /Kit\.odds\.chance: .*"atleast".*atLeast, atMost, exactly, above, below/, 'an unknown comparison lists the real ones');
  assertThrowsNaming(() => odds.chance('2d6', 'atLeast'), /Kit\.odds\.chance: .*target/, 'a missing target');
  assertThrowsNaming(() => odds.chance('2d6', 'atLeast', NaN), /Kit\.odds\.chance: .*target/, 'a target that is not a number');
  assertThrowsNaming(() => odds.uniform(3, 1), /Kit\.odds\.uniform: .*3.*1/, 'a range the wrong way round');
  assertThrowsNaming(() => odds.branch('d6', () => undefined), /Kit\.odds\.branch: .*total 1/, 'a branch that returns nothing');
  assertThrowsNaming(() => odds.percent(1.2), /Kit\.odds\.percent: .*1\.2/, 'a chance above 1');
  assertThrowsNaming(() => odds.add(), /Kit\.odds\.add: /, 'nothing to add');
});

test('a plan too large to work out exactly is refused with the size and the limit, not left to run', () => {
  assertThrowsNaming(() => odds.of('100d1000kh50'), /Kit\.odds\.of: .*100d1000kh50.*LIMITS\.WORK/, 'a huge keep rule');
  assertThrowsNaming(() => odds.add('100d1000', '100d1000!'), /Kit\.odds\.add: .*LIMITS\.WORK/, 'a huge sum');
  // The largest plain group the parser allows is still answered.
  const largest = odds.of('100d1000');
  assert.strictEqual(largest.min, 100);
  assert.strictEqual(largest.max, 100000);
  near(sumOf(largest.chances), 1, 1e-9, 'sum of chances at the parser limit');
  near(odds.mean(largest), 50050, 1e-6, 'mean at the parser limit');
});

// ---- one group's face beside the total ---------------------------------------------------------------------------------

/** What each term of a landed roll came to, in notation order: what a rule that reads one group is handed. */
const subtotalsOf = (result) => result.terms.map((term) => term.subtotal);
/** Plans whose first term is one group and whose rule reads that group's face beside the total: several die sizes, signs and keep rules. */
const FACE_RULE_PLANS = ['d20+5', 'd20 adv+2+d4', '2d20kl1-1', '2d6+3', 'd12-d4', '3d4kh1+1d2!', 'd6', '2d3!+1', '-1d6+4'];
/**
 * A rule no total can express: the first group's highest and lowest value decide alone, and otherwise the total
 * is held against the middle of the plan's range. Written once, it classifies a landed roll and gives the odds.
 */
const faceRuleFor = (notation) => {
  const [group] = dice.terms(notation);
  const { min, max } = dice.range(group);
  const { min: lowest, max: highest } = dice.range(notation);
  const target = Math.ceil((lowest + highest) / 2);
  return (face, ...rest) => (face === max ? 'top' : face === min ? 'bottom' : face + sumOf(rest) >= target ? 'meets' : 'misses');
};

test('dice.terms: a plan is the sum of its terms, each a plan of its own that rolls and reads alone', () => {
  assert.deepStrictEqual(dice.terms('d20 adv+5-d4').map((plan) => plan.text), ['2d20kh1', '5', '-1d4']);
  assert.deepStrictEqual(dice.terms(dice.parse('4d6kh3')).map((plan) => plan.text), ['4d6kh3']);
  [...NOTATION_FORMS, ...ENUMERABLE_PLANS].forEach((notation) => {
    const plan = dice.parse(notation);
    const before = JSON.stringify(plan);
    const terms = dice.terms(plan);
    assert.strictEqual(JSON.stringify(plan), before, `${notation}: the plan is left as it was`);
    assert.strictEqual(terms.length, plan.terms.length, `${notation}: one plan per term`);
    terms.forEach((term) => assert.strictEqual(dice.parse(term.text).text, term.text, `${notation}: "${term.text}" parses back to itself`));
    assertSameDistribution(odds.add(...terms), odds.of(plan), `${notation}: its terms sum to it`);
    // What one term of a landed roll came to is a roll of that term alone: the same faces, the same subtotal.
    const landed = dice.roll(plan, Kit.rng(SAMPLE_SEED));
    const again = Kit.rng(SAMPLE_SEED);
    assert.deepStrictEqual(terms.map((term) => dice.roll(term, again).total), subtotalsOf(landed), `${notation}: each term rolled alone, in order`);
  });
  assertThrowsNaming(() => dice.terms(7), /Kit\.dice\.terms: .*fix: pass dice notation or a plan from Kit\.dice\.parse/, 'not a plan');
});

test('dice.roll: natural is the d20 case of what a group showed, which every group of any size has', () => {
  const check = dice.roll('d20 adv+5', Kit.rng(3));
  assert.strictEqual(check.natural, check.terms[0].subtotal, 'a d20 check: natural is the first term');
  const twoDice = dice.roll('2d6+3', Kit.rng(3));
  assert.strictEqual(twoDice.natural, null, 'unchanged: no d20, no natural');
  assert.strictEqual(twoDice.terms[0].subtotal, twoDice.total - 3, 'and the group still says what it showed');
});

test('outcomes: a rule on one group and the total equals an enumeration of the real roller, for any die size', () => {
  FACE_RULE_PLANS.forEach((notation) => {
    const rule = faceRuleFor(notation);
    const enumerated = enumerateRolls(notation, (result) => rule(...subtotalsOf(result)));
    const exact = odds.outcomes(dice.terms(notation), rule);
    assert.deepStrictEqual(Object.keys(exact).sort(), [...enumerated.keys()].sort(), `${notation}: the same classes`);
    enumerated.forEach((expected, name) => near(exact[name], expected, expected * RELATIVE_TOLERANCE, `${notation}: chance of "${name}"`));
    near(sumOf(Object.values(exact)), 1, EXACT_TOLERANCE, `${notation}: the classes share out the whole roll`);
  });
  // The comparison can fail: the same rule, held to a plan with a different group.
  const rule = faceRuleFor('d20+5');
  const other = enumerateRolls('d12+5', (result) => rule(...subtotalsOf(result)));
  assert.ok(Math.abs(odds.outcomes(dice.terms('d20+5'), rule).meets - other.get('meets')) > 0.01, 'a different die gives different odds');
});

test('outcomes: a natural 20 hits and a natural 1 misses, by hand, and agrees with seeded rolls', () => {
  const ARMOUR = 15;
  const attack = (face, ...rest) => (face === 20 ? 'hit' : face === 1 ? 'miss' : face + sumOf(rest) >= ARMOUR ? 'hit' : 'miss');
  // d20+5 against 15: faces 10..19 meet it and 20 hits by rule: 11 of 20. Against 30 only the natural 20 hits.
  near(odds.outcomes(['d20', 5], attack).hit, 11 / 20, EXACT_TOLERANCE, 'plain attack');
  near(odds.outcomes(['d20', 5], (face, bonus) => (face === 20 ? 'hit' : face + bonus >= 30 ? 'hit' : 'miss')).hit, 1 / 20, EXACT_TOLERANCE, 'only a natural 20 hits armour 30');
  // The rolls the rule does not tell apart may be added into one first: the answer is the same.
  const terms = dice.terms('d20 adv+5+d4');
  const split = odds.outcomes(terms, attack);
  const joined = odds.outcomes([terms[0], odds.add(...terms.slice(1))], attack);
  near(joined.hit, split.hit, EXACT_TOLERANCE, 'adding the rest first');
  const rng = Kit.rng(SAMPLE_SEED);
  let hits = 0;
  for (let rollIndex = 0; rollIndex < SAMPLE_ROLLS; rollIndex++) hits += attack(...subtotalsOf(dice.roll('d20 adv+5+d4', rng))) === 'hit' ? 1 : 0;
  const standardError = Math.sqrt((split.hit * (1 - split.hit)) / SAMPLE_ROLLS);
  near(hits / SAMPLE_ROLLS, split.hit, SAMPLE_STANDARD_ERRORS * standardError, 'seeded attack rolls');
  // Any independent rolls combine, not only the terms of one plan: doubles on two dice, an opposed roll with its ties.
  near(odds.outcomes(['d6', 'd6'], (first, second) => (first === second ? 'doubles' : 'plain')).doubles, 1 / 6, EXACT_TOLERANCE, 'doubles');
  const opposed = odds.outcomes(['d20+3', 'd20+1'], (mine, theirs) => (mine > theirs ? 'win' : mine === theirs ? 'tie' : 'lose'));
  near(opposed.win, odds.chance('d20+3', 'above', 'd20+1'), EXACT_TOLERANCE, 'agrees with chance against a roll');
  near(opposed.tie, odds.chance('d20+3', 'exactly', 'd20+1'), EXACT_TOLERANCE, 'ties');
});

test('outcomes: certain is exactly 1, an uncertain class never reads as 0 or 1, and mistakes are named', () => {
  assert.deepStrictEqual({ ...odds.outcomes(['d20', 5], () => 'always') }, { always: 1 });
  assert.strictEqual(odds.outcomes(['d20'], (face) => face > 0).true, 1, 'a class may be a boolean or a number');
  // 100d1000 shows its highest total once in 1e300: what is left is too close to 1 for a float.
  const extreme = odds.outcomes(['100d1000'], (total) => (total === 100000 ? 'top' : 'rest'));
  assert.ok(extreme.top > 0 && extreme.top < 1e-290, `top is possible and tiny: ${extreme.top}`);
  assert.ok(extreme.rest < 1 && extreme.rest > 0.999, `rest is uncertain, so under 1: ${extreme.rest}`);
  // Two chances of 1e-200 multiply to less than a float can hold: the outcome is still possible, so it is not 0.
  const rare = { min: 0, chances: [1, 1e-200] };
  const bothRare = odds.outcomes([rare, rare], (first, second) => (first === 1 && second === 1 ? 'both' : 'not both'));
  assert.ok(bothRare.both > 0, 'a product that underflows is over 0');
  assert.ok(bothRare['not both'] < 1, 'and what is left is under 1');
  // Only values that can happen are walked: 1d6! never totals 6, though 6 is inside its range.
  assert.deepStrictEqual({ ...odds.outcomes(['1d6!'], (total) => (total === 6 ? 'six' : 'other')) }, { other: 1 });
  assert.ok(Object.isFrozen(odds.outcomes(['d6'], () => 'any')), 'the answer cannot be written to');
  assertThrowsNaming(() => odds.outcomes('d20', () => 'x'), /Kit\.odds\.outcomes: .*fix: pass a list of rolls/, 'not a list');
  assertThrowsNaming(() => odds.outcomes([], () => 'x'), /Kit\.odds\.outcomes: .*fix: pass a list of rolls/, 'an empty list');
  assertThrowsNaming(() => odds.outcomes(['d20'], 'hit'), /Kit\.odds\.outcomes: .*fix: pass \(\.\.\.values\) => name/, 'no rule');
  assertThrowsNaming(() => odds.outcomes(['d20', 5], (face) => (face > 10 ? 'high' : undefined)), /Kit\.odds\.outcomes: the function gave undefined for 1, 5; fix: return a name/, 'a rule with a gap');
  assertThrowsNaming(() => odds.outcomes(['100d1000', '100d1000'], () => 'x'), /Kit\.odds\.outcomes: .*LIMITS\.WORK.*fix: add the rolls the rule does not tell apart into one with Kit\.odds\.add/, 'too many combinations');
});

// ---- comparisons as data ---------------------------------------------------------------------------------------------

test('holds and COMPARISONS: the comparisons chance uses, listed and usable on a landed total', () => {
  assert.deepStrictEqual(Object.keys(odds.COMPARISONS), ['atLeast', 'atMost', 'exactly', 'above', 'below']);
  assert.ok(Object.isFrozen(odds.COMPARISONS), 'the table cannot be written to');
  const CASES = { atLeast: [true, true, false], atMost: [false, true, true], exactly: [false, true, false], above: [true, false, false], below: [false, false, true] };
  Object.keys(odds.COMPARISONS).forEach((comparison) => {
    assert.deepStrictEqual([17, 15, 13].map((value) => odds.holds(value, comparison, 15)), CASES[comparison], comparison);
    // A landed total is a roll that always gives that number, so the two calls must agree.
    [13, 15, 17].forEach((value) => assert.strictEqual(odds.holds(value, comparison, 15), odds.chance(value, comparison, 15) === 1, `${comparison} ${value}: agrees with chance`));
  });
  assertThrowsNaming(() => odds.holds(17, 'atLest', 15), /Kit\.odds\.holds: there is no comparison "atLest"; fix: use one of atLeast, atMost, exactly, above, below/, 'a misspelt comparison');
  assertThrowsNaming(() => odds.holds(17, 'toString', 15), /Kit\.odds\.holds: there is no comparison "toString"/, 'an inherited name is not a comparison');
  assertThrowsNaming(() => odds.holds('17', 'atLeast', 15), /Kit\.odds\.holds: .*fix: pass two numbers/, 'text is not a number');
  assertThrowsNaming(() => odds.holds(17, 'atLeast', Number.NaN), /Kit\.odds\.holds: .*fix: pass two numbers/, 'not a number');
});

// ---- an uncertain chance is never exactly 1 --------------------------------------------------------------------------

/**
 * Plans whose lowest total is so unlikely (4^-30 and smaller) that summing every other total reaches 1 in a float.
 * Measured at the commit before the fix: `chance(plan, 'above', min)` was exactly 1 for each of them.
 */
const NEARLY_CERTAIN_PLANS = ['30d4', '55d2', '54d2', '10d100'];

test('chance and summary: a comparison that can fail is under 1 and one that can hold is over 0, however small what is left', () => {
  NEARLY_CERTAIN_PLANS.forEach((notation) => {
    const { min, max } = odds.of(notation);
    const almost = odds.chance(notation, 'above', min);
    assert.ok(almost < 1, `${notation}: above its lowest total can fail, so it is under 1: got ${almost}`);
    assert.ok(almost > 0.999999, `${notation}: and still next to 1`);
    assert.strictEqual(odds.percent(almost), '>99.99%', `${notation}: so the text says it is not certain`);
    assert.ok(odds.chance(notation, 'below', max) < 1, `${notation}: below its highest total`);
    assert.ok(odds.chance(notation, 'above', String(min)) < 1, `${notation}: against a roll that always gives its lowest total`);
    assert.ok(odds.chance(notation, 'atMost', min) > 0, `${notation}: its lowest total is possible`);
    const rows = odds.summary(notation).rows;
    assert.strictEqual(rows[0].atLeast, 1, `${notation}: the lowest total or more is certain`);
    assert.strictEqual(rows[rows.length - 1].atMost, 1, `${notation}: the highest total or less is certain`);
    rows.slice(1).forEach((row) => assert.ok(row.atLeast < 1 && row.atLeast > 0, `${notation} row ${row.total}: atLeast is strictly between 0 and 1, got ${row.atLeast}`));
    rows.slice(0, -1).forEach((row) => assert.ok(row.atMost < 1 && row.atMost > 0, `${notation} row ${row.total}: atMost is strictly between 0 and 1, got ${row.atMost}`));
  });
  // Certainty is counted over the totals that can happen: 1d6! never totals 6, though 6 is inside its range.
  assert.strictEqual(odds.chance('1d6!', 'exactly', 6), 0, 'a total inside the range that never happens');
  assert.strictEqual(odds.chance(odds.branch('d2', (face) => (face === 1 ? 1 : 3)), 'exactly', 2), 0, 'a gap in a distribution made by branch');
  assert.ok(odds.chance('100d1000', 'atLeast', 100000) > 0, 'once in 1e300 is still possible');
});

// ---- rolls far apart ---------------------------------------------------------------------------------------------------

/**
 * Longest a call that does no real work may take here, in milliseconds. Each call held to it took from 1.5 s to
 * 20 s before it was bounded and takes well under a millisecond now, so a busy machine cannot blur the two.
 */
const QUICK_MS = 250;

/** Milliseconds a body took. */
const elapsedMs = (body) => {
  const start = process.hrtime.bigint();
  body();
  return Number(process.hrtime.bigint() - start) / 1e6;
};

test('highest and lowest: rolls far apart are answered at once, and the answer is the one it was', () => {
  // Far enough that walking the gap takes seconds (measured: 2.5 s a call), near enough that doing so ends in a failure and not a hang.
  const FAR = 1e9;
  const took = elapsedMs(() => {
    assertSameDistribution(odds.highest('d6', FAR), odds.of(FAR), 'a number far above the roll');
    assertSameDistribution(odds.highest(FAR, 'd6'), odds.of(FAR), 'in either order');
    assertSameDistribution(odds.highest('d6', -FAR), odds.of('d6'), 'a number far below the roll');
    assertSameDistribution(odds.lowest('d6', FAR), odds.of('d6'), 'the lowest of the two');
    assertSameDistribution(odds.lowest('d6', -FAR), odds.of(-FAR), 'a number far below, lowest');
    assertSameDistribution(odds.highest('d6', odds.add('d6', FAR)), odds.add('d6', FAR), 'two rolls with a gap between them');
  });
  assert.ok(took < QUICK_MS, `far-apart rolls took ${took.toFixed(0)} ms, over ${QUICK_MS}: the gap between them is being walked`);
  // Rolls that overlap, meet or sit side by side, against every pair of faces counted by hand.
  [[4, 0], [4, 2], [4, 3], [4, 4], [4, 9], [6, -2], [3, -7]].forEach(([faces, shift]) => {
    const expected = new Map();
    for (let first = 1; first <= faces; first++) {
      for (let second = 1 + shift; second <= 6 + shift; second++) {
        const total = Math.max(first, second);
        expected.set(total, (expected.get(total) || 0) + 1 / (faces * 6));
      }
    }
    assertMatchesMap(odds.highest(`d${faces}`, odds.add('d6', shift)), expected, `highest of d${faces} and d6 shifted by ${shift}`);
    assertMatchesMap(odds.highest(odds.add('d6', shift), `d${faces}`), expected, `highest of d6 shifted by ${shift} and d${faces}`);
  });
});

// ---- runner --------------------------------------------------------------------------------------------------------

let failed = 0;
tests.forEach(({ name, body }) => {
  try {
    body();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n      ${error.message}`);
  }
});
console.log(`test-odds: ${tests.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
