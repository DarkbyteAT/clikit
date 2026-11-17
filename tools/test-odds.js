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

// ---- what a call would take, and a bound on it -----------------------------------------------------------------------

/** `COMBINATION_STEPS` of kit/odds.js: what one combination walked by `outcomes` counts as, in steps. */
const STEPS_PER_COMBINATION = 12;
/** `ROLL_STEPS` of kit/odds.js: what reading one roll counts as, in steps, beside the chances worked out. */
const STEPS_PER_ROLL = 100;
/** `COMPARISON_READS` of kit/odds.js: how many chances a comparison of two rolls reads at each total it steps through. */
const READS_PER_COMPARISON = 4;
/** Steps of working 2d6 out: the first die writes 6 totals and the second 11. */
const STEPS_OF_2D6 = 6 + 11;
/** Steps past which a call is a noticeable wait: a hundred million is from half a second to a second of work. */
const LONG_WAIT_STEPS = 1e8;
/** The average of a d20. */
const D20_MEAN = 10.5;
/** The check the gap was met with: a natural roll and eight bonus rolls, every one inside `Kit.dice.LIMITS`. */
const LARGE_CHECK = { natural: '20d100', bonuses: new Array(8).fill('20d100') };

/** How many totals wide a sum of dice numbered 1..faces is (a die of no faces adds nothing). */
const widthOfDice = (diceCount, faces) => diceCount * Math.max(faces - 1, 0) + 1;

/** Steps of a plain sum of dice, counted die by die: each die added writes every total the dice so far can give. */
const walkedPlainSteps = (diceCount, faces) => {
  let steps = 0;
  for (let die = 1; die <= diceCount; die++) steps += widthOfDice(die, faces);
  return steps;
};

/**
 * Steps of a keep rule, counted the way `sumOfHighest` loops: for every lowest kept face and every count of dice
 * above it, the terms of one weight, a plain sum of the dice above, and that sum added into the answer.
 */
const walkedKeepSteps = (diceCount, faces, keepCount) => {
  if (keepCount === 0) return 0;
  if (keepCount === diceCount) return walkedPlainSteps(diceCount, faces);
  let steps = 0;
  for (let threshold = 1; threshold <= faces; threshold++) {
    const facesAbove = faces - threshold;
    const mostAbove = facesAbove ? keepCount - 1 : 0;
    for (let aboveCount = 0; aboveCount <= mostAbove; aboveCount++) {
      steps += diceCount - keepCount + 1;
      steps += walkedPlainSteps(aboveCount, facesAbove);
      steps += widthOfDice(aboveCount, facesAbove);
    }
  }
  return steps;
};

/**
 * Steps of listing the make-ups of an exploding group, counted the way `explosions` loops: one chance for each
 * make-up, and for each make-up at the cap one way of reaching the cap for every number of lower faces that can
 * come before the cap is reached.
 */
const walkedListingSteps = (diceCount) => {
  const cap = dice.LIMITS.EXPLOSIONS;
  let steps = cap + diceCount + 1;
  for (let laterTops = 0; laterTops <= diceCount; laterTops++) {
    for (let othersFirst = 0; othersFirst < diceCount && diceCount - othersFirst >= laterTops; othersFirst++) steps += 1;
  }
  return steps;
};

/**
 * Steps of an exploding group, counted make-up by make-up: under the cap every die that began the roll ends on a
 * lower face; at the cap each die still unread may be a top face. Each distinct sum of lower dice is worked out
 * once, and every make-up adds its sum into the answer. Before any of that the make-ups are listed, which is
 * work of its own (`walkedListingSteps`).
 */
const walkedExplodingSteps = (term) => {
  const cap = dice.LIMITS.EXPLOSIONS;
  const lowerFaces = term.sides - 1;
  const worked = new Set();
  let steps = walkedListingSteps(term.count);
  const visit = (tops, others) => {
    const othersKept = !term.keep ? others : term.keep.highest ? term.keep.count - Math.min(tops, term.keep.count) : Math.min(others, term.keep.count);
    if (!worked.has(`${others}:${othersKept}`)) steps += term.keep ? walkedKeepSteps(others, lowerFaces, othersKept) : walkedPlainSteps(others, lowerFaces);
    worked.add(`${others}:${othersKept}`);
    steps += widthOfDice(othersKept, lowerFaces);
  };
  for (let tops = 0; tops < cap; tops++) visit(tops, term.count);
  for (let laterTops = 0; laterTops <= term.count; laterTops++) visit(cap + laterTops, term.count - laterTops);
  return steps;
};

/** Steps and width of one term of a plan, counted by the walks above. */
const walkedTerm = (term) => {
  if (term.sides === undefined) return { steps: 0, width: 1 };
  const keptCount = term.keep ? term.keep.count : term.count;
  if (term.explodes) return { steps: walkedExplodingSteps(term), width: (term.keep ? term.keep.count : term.count + dice.LIMITS.EXPLOSIONS) * term.sides + 1 };
  return { steps: term.keep ? walkedKeepSteps(term.count, term.sides, term.keep.count) : walkedPlainSteps(term.count, term.sides), width: widthOfDice(keptCount, term.sides) };
};

/** Steps of summing rolls of these widths one after another: each sum costs the product of the two widths. */
const walkedSummingSteps = (widths) => {
  let steps = 0;
  let width = widths[0];
  widths.slice(1).forEach((next) => {
    steps += width * next;
    width += next - 1;
  });
  return steps;
};

/** Steps of reading a whole notation and working it out: every term, then the terms summed in order. */
const walkedPlanSteps = (notation) => {
  const terms = dice.parse(notation).terms.map(walkedTerm);
  return STEPS_PER_ROLL + sumOf(terms.map((term) => term.steps)) + walkedSummingSteps(terms.map((term) => term.width));
};

/**
 * Chances `highest` reads, counted from the rolls themselves: each comparison runs from the higher of the two
 * lowest totals to the higher of the two highest, and reads four chances at every total (each roll's, twice).
 */
const walkedComparingSteps = (rolls) => {
  let steps = 0;
  rolls.map((roll) => odds.of(roll)).reduce((best, next) => {
    steps += READS_PER_COMPARISON * (Math.max(best.max, next.max) - Math.max(best.min, next.min) + 1);
    return odds.highest(best, next);
  });
  return steps;
};

/**
 * Steps of the levels of a walk, counted from the combinations a rule was really handed: at each level, every
 * distinct run of values fixed so far, times how many values that run holds.
 */
const walkedLevelSteps = (combinations) => {
  let steps = 0;
  for (let held = 1; held <= combinations[0].length; held++) {
    steps += held * new Set(combinations.map((values) => values.slice(0, held).join(','))).size;
  }
  return steps;
};

/** Large plans the parser accepts: a keep rule, exploding dice with and without one, and the largest plain group. */
const LARGE_PLANS = ['100d1000', '100d1000kh28', '100d1000kl20', '100d1000!', '50d20!kh10', '50d20!kl10', '60d200+60d200-60d200', '20d100+20d100+20d100'];

test('cost: the steps of working rolls out, adding them, comparing them and walking their combinations, by hand', () => {
  // 2d6 is read once, worked out, and is 11 totals wide. Alone it is summed and compared with nothing; a walk of
  // it has one level, where each of its 11 values is fixed and is a whole combination.
  const of2d6 = STEPS_PER_ROLL + STEPS_OF_2D6;
  assert.deepStrictEqual({ ...odds.cost(['2d6']) }, { of: of2d6, add: of2d6, highest: of2d6, outcomes: of2d6 + 11 + STEPS_PER_COMBINATION * 11 });
  // A whole number is read once and is one chance.
  const ofNumber = STEPS_PER_ROLL + 1;
  assert.deepStrictEqual({ ...odds.cost([5]) }, { of: ofNumber, add: ofNumber, highest: ofNumber, outcomes: ofNumber + 1 + STEPS_PER_COMBINATION });
  // d20+5 as one roll: 20 totals, then the d20 summed with the modifier (20 x 1).
  assert.strictEqual(odds.cost(['d20+5']).of, STEPS_PER_ROLL + 40);
  // As two rolls: the same sum is counted under `add`; a comparison steps through no more totals than the two
  // rolls have between them (20 + 1), reading four chances at each; a
  // walk fixes 20 values at its first level and 20 pairs of values at its second, and names 20 combinations.
  const ofBoth = 2 * STEPS_PER_ROLL + 21;
  assert.deepStrictEqual({ ...odds.cost(['d20', 5]) }, { of: ofBoth, add: ofBoth + 20, highest: ofBoth + READS_PER_COMPARISON * (20 + 1), outcomes: ofBoth + 20 + 20 * 2 + STEPS_PER_COMBINATION * 20 });
  // A roll of several terms is as wide as their sum, not as their widths laid end to end: d20+5 is 20 totals wide.
  const ofCheck = 2 * STEPS_PER_ROLL + 44;
  assert.deepStrictEqual({ ...odds.cost(['d20+5', 'd4']) }, { of: ofCheck, add: ofCheck + 20 * 4, highest: ofCheck + READS_PER_COMPARISON * (20 + 4), outcomes: ofCheck + 20 + 80 * 2 + STEPS_PER_COMBINATION * 80 });
  // Three rolls compared: the best of the first two is as wide as the wider, and is read again beside the third.
  assert.strictEqual(odds.cost(['d20', '2d6', 9]).highest - odds.cost(['d20', '2d6', 9]).of, READS_PER_COMPARISON * (20 + 11 + (20 + 1)));
  // And as wide as a wider roll that comes later: after the d100, each number is held against 100 totals.
  assert.strictEqual(odds.cost(['d6', 'd100', 0, 0]).highest - odds.cost(['d6', 'd100', 0, 0]).of, READS_PER_COMPARISON * (6 + 100 + 2 * (100 + 1)));
  // A distribution already made is not read or worked out again: only the sums, the comparisons and the walk remain.
  const made = [odds.of('2d6'), odds.of('d20'), odds.of('3d4')];
  assert.deepStrictEqual({ ...odds.cost(made) }, { of: 0, add: 11 * 20 + 30 * 10, highest: READS_PER_COMPARISON * (11 + 20 + (20 + 10)), outcomes: 11 + 220 * 2 + 2200 * 3 + STEPS_PER_COMBINATION * 2200 });
  // Chances passed in from outside are read entry by entry.
  assert.strictEqual(odds.cost([{ min: 0, chances: [0.25, 0.5, 0.25] }]).of, STEPS_PER_ROLL + 3);
  // The order of the rolls is part of what a walk costs: a wide roll first is carried through every level after it.
  assert.strictEqual(odds.cost(['d20', 1, 2, 3]).outcomes - odds.cost(['d20', 1, 2, 3]).of, 20 * (1 + 2 + 3 + 4) + STEPS_PER_COMBINATION * 20);
  assert.strictEqual(odds.cost([1, 2, 3, 'd20']).outcomes - odds.cost([1, 2, 3, 'd20']).of, 1 + 2 + 3 + 20 * 4 + STEPS_PER_COMBINATION * 20);
  // One exploding d2 has 52 make-ups (none to 49 extra dice, then the cap with the die a lower or a top face).
  // Listing them is a chance each and two ways of reaching the cap; the one lower die is summed once (a step),
  // and each make-up adds a sum one total wide into the answer.
  assert.strictEqual(odds.cost(['1d2!']).of, STEPS_PER_ROLL + 52 + 2 + 1 + 52);
  assert.ok(Object.isFrozen(odds.cost(['d6'])), 'the answer cannot be written to');
});

test('cost: equals a count made by walking the same loops, for every notation form and for large plans', () => {
  [...NOTATION_FORMS, ...ENUMERABLE_PLANS, ...LARGE_PLANS].forEach((notation) => {
    const walked = walkedPlanSteps(notation);
    assert.strictEqual(odds.cost([notation]).of, walked, `${notation}: steps to work it out`);
    assert.strictEqual(odds.cost([dice.parse(notation)]).of, walked, `${notation}: the same for its parsed plan`);
  });
  // The walk can disagree: a keep rule is not a plain sum, and exploding dice are not plain dice.
  assert.notStrictEqual(odds.cost(['4d6kh3']).of, walkedPlanSteps('4d6'));
  assert.notStrictEqual(odds.cost(['3d6!']).of, walkedPlanSteps('3d6'));
});

test('cost: never under what the calls really do, counted from the calls themselves', () => {
  const lists = [
    ['d20', 5], ['d20 adv', 5, 'd4'], ['2d6', '2d6', '2d6'], ['4d6kh3', 'd8'], ['1d6!', 'd4'], ['3d2!kh2', '2d3!kl1', 3], ['4dF', '2dF'],
    // Many narrow rolls beside a wide one, in either order, and rolls that do not overlap.
    ['d100', 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 'd100'], ['d6', 'd100', 0, 0, 0], ['3d6', 40, 'd4', -7, '2d20kh1'], ['d6', 1000, 'd8'],
  ];
  /** Every combination a rule is handed for these rolls, in the order the walk reaches them. */
  const combinationsOf = (rolls) => {
    const combinations = [];
    odds.outcomes(rolls, (...values) => {
      combinations.push(values);
      return 'any';
    });
    return combinations;
  };
  lists.forEach((rolls) => {
    const estimate = odds.cost(rolls);
    // `add` sums distributions that have been trimmed to the totals that can happen: the product of their real widths.
    const realWidths = rolls.map((roll) => odds.of(roll).chances.length);
    assert.ok(estimate.add - estimate.of >= walkedSummingSteps(realWidths), `${rolls}: the sums add counts are at least the sums add makes`);
    // `highest` and `lowest` step through the totals of each answer along the way.
    assert.ok(estimate.highest - estimate.of >= walkedComparingSteps(rolls), `${rolls}: the comparisons counted are at least the ${walkedComparingSteps(rolls)} chances highest reads`);
    // `outcomes` fixes a value at every level for every combination that can happen, and calls the rule once for each.
    const combinations = combinationsOf(rolls);
    const walked = walkedLevelSteps(combinations) + STEPS_PER_COMBINATION * combinations.length;
    assert.ok(estimate.outcomes - estimate.of >= walked, `${rolls}: the walk counted is at least the ${walked} steps of the ${combinations.length} combinations walked`);
  });
  // Where every total in a roll's range can happen the count is exact, not only a ceiling.
  const exact = ['d20 adv', 5, 'd4'];
  const combinations = combinationsOf(exact);
  assert.strictEqual(odds.cost(exact).outcomes - odds.cost(exact).of, walkedLevelSteps(combinations) + STEPS_PER_COMBINATION * combinations.length);
  assert.strictEqual(odds.cost(['2d6', 'd20', '3d4']).add - odds.cost(['2d6', 'd20', '3d4']).of, 11 * 20 + 30 * 10);
});

test('cost: found from the sizes alone, so a plan that takes seconds to work out is priced at once', () => {
  let estimate;
  const took = elapsedMs(() => {
    estimate = { keep: odds.cost(['100d1000kh28']), exploding: odds.cost(['100d1000!']), check: odds.cost([LARGE_CHECK.natural, ...LARGE_CHECK.bonuses]) };
  });
  assert.ok(took < QUICK_MS, `pricing took ${took.toFixed(0)} ms, over ${QUICK_MS}: the rolls are being worked out`);
  // Measured before the count existed: 19.8 s, 2.1 s, and 0.9 s to add the check's rolls.
  assert.ok(estimate.keep.of > 10 * LONG_WAIT_STEPS, `a large keep rule is many long waits: ${estimate.keep.of}`);
  assert.ok(estimate.exploding.of > LONG_WAIT_STEPS && estimate.exploding.of < estimate.keep.of, `100 exploding d1000 are a long wait, and less than the keep rule: ${estimate.exploding.of}`);
  assert.ok(estimate.check.add > LONG_WAIT_STEPS && estimate.check.add < estimate.keep.of, `the check's sums are a long wait: ${estimate.check.add}`);
  // What the check's rolls cost grows with each one added: nine of them are not nine times one.
  assert.ok(estimate.check.add > 30 * odds.cost([LARGE_CHECK.natural, LARGE_CHECK.bonuses[0]]).add);
  // An ordinary check costs next to nothing.
  assert.ok(odds.cost(['d20 adv', 5, 'd4']).outcomes < 5000);
});

test('cost: a long list of the slowest notation to price is priced in a moment', () => {
  // Eight groups of exploding dice under a keep rule are the slowest notation found to price, and a message can
  // carry many of them: these are 28,400 characters. Priced with the keep rule summed place by place and the
  // make-ups laid out one by one, the list took 0.5 to 0.8 s here.
  const slowest = new Array(8).fill('99d9!k98').join('+');
  const rolls = new Array(400).fill(slowest);
  let estimate;
  const took = elapsedMs(() => {
    estimate = odds.cost(rolls);
  });
  assert.ok(took < QUICK_MS, `pricing ${rolls.length} rolls took ${took.toFixed(0)} ms, over ${QUICK_MS}: the count is being walked, not found from sizes`);
  // Accept arm: the price is the one a single roll has, once for each roll.
  assert.strictEqual(estimate.of, rolls.length * odds.cost([slowest]).of);
  assert.strictEqual(odds.cost([slowest]).of, walkedPlanSteps(slowest));
});

test('cost: mistakes are named, with the same words the calls use', () => {
  assertThrowsNaming(() => odds.cost('d20'), /Kit\.odds\.cost: the argument is string; fix: pass a list of rolls/, 'not a list');
  assertThrowsNaming(() => odds.cost([]), /Kit\.odds\.cost: the argument is an empty list; fix: pass a list of rolls/, 'an empty list');
  assertThrowsNaming(() => odds.cost(['d20', null]), /Kit\.odds\.cost: cannot read null as a roll/, 'something that is not a roll');
  assertThrowsNaming(() => odds.cost([2.5]), /Kit\.odds\.cost: 2\.5 is not a whole number/, 'a fractional number');
  assertThrowsNaming(() => odds.cost(['2d6 3']), /Kit\.dice: cannot read/, 'bad notation keeps the parser\'s message');
  assertThrowsNaming(() => odds.cost([{ text: 'x', terms: [] }]), /Kit\.odds\.cost: "x" has no terms/, 'a plan with no terms');
  assertThrowsNaming(() => odds.cost([{ text: 'x', terms: [{ sign: 1, count: 500, sides: 6, isFudge: false, explodes: false, keep: null }] }]), /Kit\.odds\.cost: .*500.*DICE_PER_TERM/, 'a hand-made plan over the dice limit');
  assertThrowsNaming(() => odds.cost([{ min: 0, chances: [0.5, 0.2] }]), /Kit\.odds\.cost: .*sum to 1/, 'chances that do not sum to 1');
  // Accept arm: each of those shapes, sound, is priced.
  assert.ok(odds.cost(['d20', 5]).add > 0 && odds.cost([2]).of > 0 && odds.cost([{ text: 'x', terms: dice.parse('2d6').terms }]).of === STEPS_PER_ROLL + STEPS_OF_2D6 && odds.cost([{ min: 0, chances: [0.5, 0.5] }]).of === STEPS_PER_ROLL + 2);
});

/** Every call that works rolls out, as the arguments it takes and what `cost` says it takes: `configured` holds each to exactly that. */
const BOUNDED_CALLS = [
  { name: 'of', given: ['4d6kh3+2'], steps: () => odds.cost(['4d6kh3+2']).of },
  { name: 'negate', given: ['2d6+1d4'], steps: () => odds.cost(['2d6+1d4']).of },
  { name: 'mean', given: ['3d6!'], steps: () => odds.cost(['3d6!']).of },
  { name: 'summary', given: ['2d20kl1'], steps: () => odds.cost(['2d20kl1']).of },
  { name: 'add', given: ['d20 adv', 5, 'd4'], steps: () => odds.cost(['d20 adv', 5, 'd4']).add },
  { name: 'highest', given: ['d20', '2d6', 9], steps: () => odds.cost(['d20', '2d6', 9]).highest },
  { name: 'lowest', given: ['d20', '2d6', 9], steps: () => odds.cost(['d20', '2d6', 9]).highest },
  { name: 'chance', given: ['d20+5', 'atLeast', 15], steps: () => odds.cost(['d20+5']).of },
  { name: 'chance', given: ['d20+3', 'above', 'd20+1'], steps: () => odds.cost(['d20+3', 'd20+1']).add },
  { name: 'outcomes', given: [['d20', 5, 'd4'], (face, bonus, extra) => (face === 20 || face + bonus + extra >= 15 ? 'hit' : 'miss')], steps: () => odds.cost(['d20', 5, 'd4']).outcomes },
  { name: 'uniform', given: [3, 40], steps: () => 38 },
  // d20 is read and costs 20. Ten faces lead to 0 (read, one chance, one total wide) and ten to 2d6 (read, worked
  // out, then 11 totals added in). The answer then holds every total from 0 to 12: 13 more.
  { name: 'branch', given: ['d20', (face) => (face >= 11 ? '2d6' : 0)], steps: () => STEPS_PER_ROLL + 20 + 10 * (STEPS_PER_ROLL + 1 + 1) + 10 * (STEPS_PER_ROLL + STEPS_OF_2D6 + 11) + 13 },
];

test('configured: a call that takes exactly mostSteps is answered as it is without a bound, and one step more is refused', () => {
  BOUNDED_CALLS.forEach(({ name, given, steps }) => {
    const exact = steps();
    const unbounded = odds[name](...given);
    assert.deepStrictEqual(odds.configured({ mostSteps: exact })[name](...given), unbounded, `${name}(${given}): answered at mostSteps ${exact}`);
    assertThrowsNaming(() => odds.configured({ mostSteps: exact - 1 })[name](...given), new RegExp(`^Kit\\.odds\\.${name}: this call would take ${exact} steps, over mostSteps \\(${exact - 1}\\); fix: `), `${name}(${given}): refused at mostSteps ${exact - 1}`);
  });
});

test('configured: a refused call does no work, and the check the gap was met with is refused in no time', () => {
  const bounded = odds.configured({ mostSteps: 1e6 });
  // As wide as the eight bonuses added together (8 x 1981 - 7 totals), made without the 0.7 s that adding them takes.
  const bonusesAdded = odds.uniform(160, 16000);
  let ruleCalls = 0;
  const countingRule = () => {
    ruleCalls += 1;
    return 'any';
  };
  const took = elapsedMs(() => {
    // Unbounded, these took 0.7 s, 0.2 s, 2.7 s, 19.8 s and 18.6 s.
    assertThrowsNaming(() => bounded.add(0, ...LARGE_CHECK.bonuses), /Kit\.odds\.add: .*over mostSteps \(1000000\)/, 'adding the bonuses');
    assertThrowsNaming(() => bounded.add(LARGE_CHECK.natural, bonusesAdded), /Kit\.odds\.add: .*over mostSteps/, 'adding the natural roll to a sum already made');
    assertThrowsNaming(() => bounded.outcomes([LARGE_CHECK.natural, bonusesAdded], countingRule), /Kit\.odds\.outcomes: .*over mostSteps/, 'walking the check');
    assertThrowsNaming(() => bounded.of('100d1000kh28'), /Kit\.odds\.of: .*over mostSteps/, 'a keep rule the stage limit lets through');
    assertThrowsNaming(() => bounded.chance(new Array(8).fill('100d1000!').join('+'), 'atLeast', 400000), /Kit\.odds\.chance: .*over mostSteps/, 'a plan that was worked on for seconds and then refused');
  });
  assert.strictEqual(ruleCalls, 0, 'the rule of a refused call is never called');
  assert.ok(took < QUICK_MS, `the refusals took ${took.toFixed(0)} ms, over ${QUICK_MS}: work was done before refusing`);
  // Accept arm: the same table answers an ordinary check, with the answers Kit.odds gives.
  assert.deepStrictEqual(bounded.add('d20 adv', 5, 'd4'), odds.add('d20 adv', 5, 'd4'));
  assert.deepStrictEqual(bounded.outcomes(['d20', 5], (face, bonus) => (face + bonus >= 15 ? 'hit' : 'miss')), odds.outcomes(['d20', 5], (face, bonus) => (face + bonus >= 15 ? 'hit' : 'miss')));
});

test('configured: many small rolls, a wide roll beside many narrow ones and a long list to walk are refused in no time', () => {
  const bounded = odds.configured({ mostSteps: 1e6 });
  // 20d1000 is 19,981 totals wide and within the bound to work out. Counted by the chances worked out alone, each
  // call below was a few thousand steps to a quarter of a million, and was answered.
  const wide = '20d1000';
  const manyNumbers = new Array(5000).fill(0);
  let ruleCalls = 0;
  const countingRule = () => {
    ruleCalls += 1;
    return 'any';
  };
  const took = elapsedMs(() => {
    assertThrowsNaming(() => bounded.highest(wide, ...manyNumbers), /^Kit\.odds\.highest: .*over mostSteps \(1000000\)/, 'a wide roll held against five thousand numbers');
    assertThrowsNaming(() => bounded.lowest(wide, ...manyNumbers), /^Kit\.odds\.lowest: .*over mostSteps/, 'the same, for the lowest');
    assertThrowsNaming(() => bounded.outcomes(['d100', ...new Array(2000).fill(1)], countingRule), /^Kit\.odds\.outcomes: .*over mostSteps/, 'a roll carried through two thousand levels of a walk');
    assertThrowsNaming(() => bounded.add(...new Array(12000).fill(1)), /^Kit\.odds\.add: .*over mostSteps/, 'twelve thousand numbers to add');
  });
  assert.strictEqual(ruleCalls, 0, 'the rule of a refused walk is never called');
  assert.ok(took < QUICK_MS, `the refusals took ${took.toFixed(0)} ms, over ${QUICK_MS}: work was done before refusing`);
  // Accept arm: the same shapes at a size a table writes by hand are answered as Kit.odds answers them.
  const sumRule = (...values) => sumOf(values) >= 12;
  assert.deepStrictEqual(bounded.highest('2d6', 0, 0, 0), odds.highest('2d6', 0, 0, 0));
  assert.deepStrictEqual(bounded.lowest('2d6', 9, 9, 9), odds.lowest('2d6', 9, 9, 9));
  assert.deepStrictEqual(bounded.outcomes(['d20', 1, 1, 1], sumRule), odds.outcomes(['d20', 1, 1, 1], sumRule));
  assert.deepStrictEqual(bounded.add(...new Array(50).fill(1)), odds.add(...new Array(50).fill(1)));
});

test('configured: a refusal carries what was refused as plain data, and no other error does', () => {
  /** What a body throws, or null when it throws nothing. */
  const thrownBy = (body) => {
    try {
      body();
      return null;
    } catch (error) {
      return error;
    }
  };
  BOUNDED_CALLS.forEach(({ name, given, steps }) => {
    const exact = steps();
    const refusal = thrownBy(() => odds.configured({ mostSteps: exact - 1 })[name](...given));
    assert.ok(refusal instanceof Error, `${name}(${given}): a refusal is an Error`);
    assert.deepStrictEqual({ ...refusal.overMostSteps }, { call: name, steps: exact, mostSteps: exact - 1 }, `${name}(${given}): the refusal says which call, its count and its bound`);
    assert.ok(Object.isFrozen(refusal.overMostSteps), `${name}: what a refusal carries cannot be written to`);
    // Accept arm: at its count the call throws nothing, so there is nothing to carry.
    assert.strictEqual(thrownBy(() => odds.configured({ mostSteps: exact })[name](...given)), null, `${name}(${given}): answered at its count`);
  });
  // Every other error is left as it was: a caller that looks for the mark never takes one of these for a refusal.
  const bounded = odds.configured({ mostSteps: 1000 });
  const otherErrors = [
    ['bad notation', () => bounded.of('2d6 3')],
    ['nothing to add', () => bounded.add()],
    ['a missing target', () => bounded.chance('2d6', 'atLeast')],
    ['a branch that gives nothing', () => bounded.branch('d6', () => undefined)],
    ['an option out of range', () => odds.configured({ mostSteps: 0 })],
    ['an unknown option', () => odds.configured({ mostStep: 5 })],
    ['a stage over LIMITS.WORK, with no bound set', () => odds.of('100d1000kh99')],
    ['a list of rolls that is not one', () => odds.cost('d20')],
  ];
  otherErrors.forEach(([what, body]) => {
    const thrown = thrownBy(body);
    assert.ok(thrown instanceof Error, `${what}: throws`);
    assert.strictEqual(thrown.overMostSteps, undefined, `${what}: not marked as a refusal by the bound`);
  });
});

test('configured: branch counts what each total leads to as its function names it, and stops at the first outcome too many', () => {
  const bounded = odds.configured({ mostSteps: 5000 });
  let asked = 0;
  const damage = (face) => {
    asked += 1;
    return face >= 11 ? '100d1000!' : 0;
  };
  // Worked out, the large outcome takes 1.7 s and the large roll 59 ms: neither is.
  const took = elapsedMs(() => {
    assertThrowsNaming(() => bounded.branch('d20', damage), /Kit\.odds\.branch: .*over mostSteps \(5000\)/, 'an outcome that is itself a large roll');
    assert.strictEqual(asked, 11, 'ten cheap outcomes are taken and the eleventh, the first large one, stops the call');
    assertThrowsNaming(() => bounded.branch('100d1000', damage), /Kit\.odds\.branch: .*over mostSteps \(5000\)/, 'a roll that is itself too large');
    assert.strictEqual(asked, 11, 'the function is not asked about a roll that was never worked out');
  });
  assert.ok(took < QUICK_MS, `the refusals took ${took.toFixed(0)} ms, over ${QUICK_MS}: a roll was worked out before the call was refused`);
  // An answer that would hold a huge range of totals is refused before it is laid out.
  assertThrowsNaming(() => bounded.branch('d2', (face) => (face === 1 ? 0 : 100000000)), /Kit\.odds\.branch: .*over mostSteps/, 'two outcomes very far apart');
  // The call's own mistakes keep their own words.
  assertThrowsNaming(() => bounded.branch('d6', () => undefined), /Kit\.odds\.branch: .*total 1/, 'a branch that returns nothing');
  assertThrowsNaming(() => bounded.branch('d6', 'hit'), /Kit\.odds\.branch: the second argument must be a function/, 'no function');
  // Accept arm: a branch within the bound gives what Kit.odds.branch gives.
  assert.deepStrictEqual(bounded.branch('d20', (face) => (face >= 11 ? '2d6' : 0)), odds.branch('d20', (face) => (face >= 11 ? '2d6' : 0)));
});

test('configured: the same names as Kit.odds, which is left as it was; calls it does not bound are the same functions', () => {
  const names = Object.keys(odds);
  const before = names.map((name) => odds[name]);
  const bounded = odds.configured({ mostSteps: 1000 });
  assert.deepStrictEqual(Object.keys(bounded), names, 'every name, in the same order');
  assert.deepStrictEqual(names.map((name) => odds[name]), before, 'Kit.odds itself is not changed by the call');
  ['holds', 'percent', 'cost', 'configured', 'COMPARISONS', 'LIMITS'].forEach((name) => assert.strictEqual(bounded[name], odds[name], `${name} is passed through`));
  // With no options nothing is bounded: every name is the function Kit.odds has.
  const plain = odds.configured();
  names.forEach((name) => assert.strictEqual(plain[name], odds[name], `${name} without a bound`));
  assert.deepStrictEqual(Object.keys(odds.configured({})), names);
  // What it hands back is the caller's own: writing to it leaves Kit.odds alone.
  plain.of = null;
  assert.strictEqual(odds.of, before[names.indexOf('of')], 'Kit.odds.of after the copy was written to');
  // The call's own mistakes keep their own words under a bound.
  assertThrowsNaming(() => bounded.outcomes('d20', () => 'x'), /Kit\.odds\.outcomes: .*fix: pass a list of rolls/, 'not a list');
  assertThrowsNaming(() => bounded.add(), /Kit\.odds\.add: nothing to add/, 'nothing to add');
  assertThrowsNaming(() => odds.configured({ mostSteps: 1 }).outcomes([], () => 'x'), /Kit\.odds\.outcomes: the first argument is an empty list/, 'an empty list, under a bound of one step');
  assertThrowsNaming(() => bounded.chance('2d6', 'atLeast'), /Kit\.odds\.chance: .*target/, 'a missing target');
  assertThrowsNaming(() => bounded.uniform(3, 1), /Kit\.odds\.uniform: .*3.*1/, 'a range the wrong way round');
  assertThrowsNaming(() => bounded.of('2d6 3'), /Kit\.dice: cannot read/, 'bad notation');
});

test('configured: mostSteps is a whole number of 1 or more, and a mistake in the options is named', () => {
  const REFUSED = [0, -1, 2.5, '5', Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, undefined];
  REFUSED.forEach((mostSteps) => assertThrowsNaming(() => odds.configured({ mostSteps }), /^Kit\.odds\.configured: mostSteps is .*; fix: give a whole number of steps from 1 to 9007199254740991, or leave it out for no bound/, `mostSteps ${mostSteps}`));
  assertThrowsNaming(() => odds.configured({ mostStep: 1000 }), /Kit\.odds\.configured: unknown option "mostStep"; fix: the options are: mostSteps/, 'a misspelt option');
  [null, 5, 'fast', [1000]].forEach((options) => assertThrowsNaming(() => odds.configured(options), /Kit\.odds\.configured: options are .*; fix: pass an object such as \{ mostSteps: 1000000 \}/, `options ${JSON.stringify(options)}`));
  // Accept arm: both ends of the range. One step admits a roll already made and refuses any roll still to work out.
  const made = odds.of('d20');
  near(odds.configured({ mostSteps: 1 }).mean(made), D20_MEAN, EXACT_TOLERANCE, 'the mean of a roll already made, at one step');
  assertThrowsNaming(() => odds.configured({ mostSteps: 1 }).mean('d20'), /Kit\.odds\.mean: .*over mostSteps \(1\)/, 'one step is not enough for a d20');
  near(odds.configured({ mostSteps: Number.MAX_SAFE_INTEGER }).mean('d20'), D20_MEAN, EXACT_TOLERANCE, 'the mean of a d20, at the most steps there are');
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
