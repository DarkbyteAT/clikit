// Kit odds: how likely each total of a dice roll is, as plain data. Pure: no DOM, no THREE, no randomness.
//
// Owns:  the exact distribution of anything Kit.dice.parse accepts, distributions as values that combine (add, negate,
//        highest, lowest, branch), the chance of a total meeting a comparison (and the comparisons themselves, as a
//        table and as `holds` for a landed total), the chance of each outcome of a rule that reads several independent
//        rolls at once (`outcomes`), the numbers a view needs to show odds to a person (mean, summary rows, a
//        percentage as text), and what a call would take before it is made (`cost`), with the same calls held to a
//        bound for a product that answers rolls it did not write (`configured`).
// Does not own: rolling (Kit.dice), drawing a chart, or any game system's meaning of a result. A check is
//        `chance(Kit.dice.check(5), 'atLeast', 15)`. A rule the kit does not know is the caller's function: of the
//        total, with `branch`; of one group's face beside the rest ("a natural 20 always hits"), with
//        `outcomes(Kit.dice.terms('d20+5'), (face, bonus) => ...)`, where the same function also reads a landed roll.
//
// A Distribution is { min, max, chances }: chances[i] is the probability of the total min + i, and they sum to 1.
// Every call takes a "source" wherever it takes a distribution: a Distribution, dice notation, a parsed plan, or a whole
// number (a roll that always gives that number). So pieces not written for each other combine:
//   Kit.odds.chance(Kit.odds.add('d20 adv', 5, 'd4'), 'atLeast', 15)   an attack roll plus a bonus die against a target
//   Kit.odds.chance('d20+3', 'above', 'd20+1')                         one roll against another
//
// Certainty. A chance of exactly 1 means certain and exactly 0 means impossible, in `chance`, `outcomes` and the
// rows of `summary`: anything that can fail is held under 1 and anything that can happen over 0, however small
// what is left, so a view can tell "never" from "almost never" (`percent` then prints ">99.99%" or "<0.01%").
//
// Exactness. The distribution is that of Kit.dice.roll itself, not of an idealised die. Exploding dice have no upper
// bound in principle; the roller stops after Kit.dice.LIMITS.EXPLOSIONS extra dice per group, and that stop is part of
// what is computed, so the bound leaves no error against the roller: the highest total of NdS! is (N + EXPLOSIONS) x S,
// the same number Kit.dice.range gives.
// Against an uncapped exploding die the difference is the chance the cap is reached, at most
// C(N + EXPLOSIONS - 1, EXPLOSIONS) x S^-EXPLOSIONS (about 1.6e-36 for 3d6!). What remains is float rounding, around 1e-15.
//
// @layer models
// @needs core dice
(() => {
  /** The roller's own caps: a plan made by hand is held to the same sizes Kit.dice.parse enforces. */
  const DICE_LIMITS = Kit.dice.LIMITS;

  /** Upper bounds on what one call may cost. Notation arrives from other players, so an answer must stay cheap. */
  const LIMITS = {
    /**
     * Most elementary steps (one multiply-and-add) a single stage of a call may take: about a second on a laptop.
     * Every plain group the parser allows fits (100d1000 is about 1e7); what does not fit is a large keep rule on
     * large dice, or the sum of two very wide distributions.
     */
    WORK: 2e8,
  };

  /** How far the chances of a distribution passed in from outside may be from summing to 1 (float rounding only). */
  const SUM_TOLERANCE = 1e-9;
  /** The lowest face of a fudge die. Kit.dice numbers the faces of every die 1..sides and fudge dice -1..1. */
  const FUDGE_LOWEST_FACE = -1;
  /** Decimal places `percent` shows unless told otherwise: "79.75%". */
  const PERCENT_DECIMALS = 2;
  /** Most decimal places `percent` accepts; past this a number prints in exponent form. */
  const PERCENT_DECIMALS_LIMIT = 6;
  const PERCENT = 100;
  /** The cumulative chance at which a total is the median. */
  const HALF = 0.5;
  /** The largest number below 1: the most an uncertain chance may be, so float rounding never makes it read as certain. */
  const ALMOST_CERTAIN = 1 - Number.EPSILON / 2;
  /** The smallest number above 0: the least a possible chance may be, so an underflowing product never reads as impossible. */
  const BARELY_POSSIBLE = Number.MIN_VALUE;

  /**
   * The ways a total can be held against a target, by name: the comparisons `chance` and `holds` accept. Frozen
   * plain data, so a caller can list the names (`Object.keys`) or check one it was handed.
   * @type {Readonly<Record<'atLeast'|'atMost'|'exactly'|'above'|'below', function(number, number): boolean>>}
   */
  const COMPARISONS = Object.freeze({
    atLeast: (total, target) => total >= target,
    atMost: (total, target) => total <= target,
    exactly: (total, target) => total === target,
    above: (total, target) => total > target,
    below: (total, target) => total < target,
  });

  /**
   * @typedef {Object} Distribution  every total a roll can give and how likely each is; frozen plain data
   * @property {number} min          the lowest possible total
   * @property {number} max          the highest possible total
   * @property {ReadonlyArray<number>} chances    chances[i] is the probability (0..1) of the total min + i; they sum to 1
   */
  /**
   * @typedef {Distribution|string|number|Object} Source  anything that stands for a roll: a Distribution, dice
   *   notation ("4d6kh3"), a plan from Kit.dice.parse, or a whole number (always that number)
   */
  /**
   * @typedef {Object} SummaryRow
   * @property {number} total
   * @property {number} chance   probability (0..1) of exactly this total
   * @property {number} atLeast  probability (0..1) of this total or more
   * @property {number} atMost   probability (0..1) of this total or less
   */
  /**
   * @typedef {Object} Summary
   * @property {number} min          the lowest possible total
   * @property {number} max          the highest possible total
   * @property {number} mean         the average total
   * @property {number} median       the lowest total with at least half the chance at or below it
   * @property {number} mostLikely   the total with the highest chance (the lowest such total on a tie)
   * @property {SummaryRow[]} rows   one row per total from min to max
   */
  /**
   * @typedef {Object} Raw  a distribution being built: not yet trimmed or frozen
   * @property {number} min
   * @property {ReadonlyArray<number>} chances
   */
  /**
   * @typedef {Object} Context  what an error should name
   * @property {string} caller   the Kit.odds function the caller used
   * @property {string} subject  what was being worked out ('"4d6kh3"')
   */
  /**
   * @typedef {Object} Cost  the steps calls on a list of rolls would take, as `cost` counts them
   * @property {number} of        working each roll out on its own: what `of` takes for each in turn, and with it
   *                              `negate`, `mean`, `summary` and `chance` against a number
   * @property {number} add       that, then summing the rolls pairwise: what `add(...rolls)` takes, and `chance` of
   *                              one roll against another
   * @property {number} highest   that, then holding each roll against the best so far: what `highest(...rolls)`
   *                              and `lowest(...rolls)` take
   * @property {number} outcomes  that, then every combination of one value per roll, level by level: what
   *                              `outcomes(rolls, rule)` takes with a rule that does little
   */
  /**
   * @typedef {Object} OverMostSteps  what the Error of a call refused by its bound carries, as `overMostSteps`
   * @property {string} call       the name of the Kit.odds call that was refused ('add')
   * @property {number} steps      what the call would have taken, as `cost` counts it
   * @property {number} mostSteps  the bound the call was held to
   */
  /**
   * @typedef {Object} Measure  what working one roll out would take
   * @property {number} steps  to turn it into a distribution: 0 for one Kit.odds already made
   * @property {number} width  how many totals wide that distribution is, at most
   */
  /**
   * @typedef {Object} Odds  every name of Kit.odds, as `configured` hands them back. The two calls with an argument
   *   that may be left out are written as arrows, the one spelling that says so to a type checker
   * @property {function(Source): Distribution} of
   * @property {function(number, number): Distribution} uniform
   * @property {function(...Source): Distribution} add
   * @property {function(Source): Distribution} negate
   * @property {function(...Source): Distribution} highest
   * @property {function(...Source): Distribution} lowest
   * @property {function(Source, function(number): Source): Distribution} branch
   * @property {function(Source, ('atLeast'|'atMost'|'exactly'|'above'|'below'), (number|Source)): number} chance
   * @property {function(number, ('atLeast'|'atMost'|'exactly'|'above'|'below'), number): boolean} holds
   * @property {function(Source[], function(...number): (string|number|boolean)): Object<string, number>} outcomes
   * @property {function(Source): number} mean
   * @property {function(Source): Summary} summary
   * @property {(probability: number, decimals?: number) => string} percent
   * @property {function(Source[]): Cost} cost
   * @property {(options?: {mostSteps?: number}) => Odds} configured
   * @property {Readonly<Record<'atLeast'|'atMost'|'exactly'|'above'|'below', function(number, number): boolean>>} COMPARISONS
   * @property {{WORK: number}} LIMITS
   */

  /** @param {string} caller @param {string} message @returns {Error} an error that names the call it came from */
  const failure = (caller, message) => new Error(`Kit.odds.${caller}: ${message}`);

  /** @param {string} caller @param {string} message @returns {never} */
  const fail = (caller, message) => {
    throw failure(caller, message);
  };

  /** What to do about a stage over the work limit, unless the stage has a better answer of its own. */
  const SMALLER_DICE_FIX = 'use fewer or smaller dice, or keep fewer of them';

  /** Stops a stage that would cost too much before it starts, naming its size, the limit and the fix. */
  const requireWork = (work, context, stage, fix = SMALLER_DICE_FIX) => {
    if (work <= LIMITS.WORK) return;
    fail(context.caller, `${stage} for ${context.subject} would take about ${work.toExponential(1)} steps, over Kit.odds.LIMITS.WORK (${LIMITS.WORK.toExponential(1)}); fix: ${fix}`);
  };

  /**
   * The function behind a comparison's name. Only the table's own names count: "toString" is not a comparison.
   * @param {string} comparison
   * @param {string} caller  the public function being served, for the error
   * @returns {function(number, number): boolean}
   */
  function comparisonNamed(comparison, caller) {
    if (Object.prototype.hasOwnProperty.call(COMPARISONS, comparison)) return COMPARISONS[comparison];
    return fail(caller, `there is no comparison "${comparison}"; fix: use one of ${Object.keys(COMPARISONS).join(', ')}`);
  }

  /**
   * A summed chance, held to what is known about it apart from the sum: exactly 1 when nothing that can happen
   * falls outside it, exactly 0 when nothing that can happen falls inside it, and strictly between otherwise.
   * @param {number} summed          the chances added up (float rounding and underflow included)
   * @param {number} possibleInside  how many of the possible cases were added
   * @param {number} possibleInAll   how many possible cases there are
   * @returns {number} probability, 0..1
   */
  function settledChance(summed, possibleInside, possibleInAll) {
    if (possibleInside === possibleInAll) return 1;
    if (possibleInside === 0) return 0;
    return Math.min(ALMOST_CERTAIN, Math.max(BARELY_POSSIBLE, summed));
  }

  const isWholeNumber = (value) => Number.isInteger(value);
  const zeros = (length) => new Array(length).fill(0);
  /** @returns {Raw} a roll that always gives `value` */
  const point = (value) => ({ min: value, chances: [1] });
  const highestTotal = (raw) => raw.min + raw.chances.length - 1;

  /**
   * Pascal's triangle up to the most dice one group can hold: BINOMIALS[n][r] is "n choose r".
   * Built once, because the weights below ask for a coefficient for every (face, dice above, dice equal).
   */
  const BINOMIALS = (() => {
    const rows = [[1]];
    for (let size = 1; size <= DICE_LIMITS.DICE_PER_TERM + DICE_LIMITS.EXPLOSIONS; size++) {
      const previous = rows[size - 1];
      rows.push(Array.from({ length: size + 1 }, (_, picked) => (previous[picked - 1] || 0) + (previous[picked] || 0)));
    }
    return rows;
  })();
  const choose = (size, picked) => (picked < 0 || picked > size ? 0 : BINOMIALS[size][picked]);

  /** Distributions this file made, so one handed back in is not checked again entry by entry. */
  const madeHere = new WeakSet();

  /**
   * Finish a raw distribution: drop impossible totals from both ends, freeze it, and add `max`.
   * @param {Raw} raw
   * @returns {Distribution}
   */
  function finish(raw) {
    const first = raw.chances.findIndex((chance) => chance > 0);
    const last = raw.chances.length - 1 - [...raw.chances].reverse().findIndex((chance) => chance > 0);
    const chances = Object.freeze(raw.chances.slice(first, last + 1));
    const distribution = Object.freeze({ min: raw.min + first, max: raw.min + last, chances });
    madeHere.add(distribution);
    return distribution;
  }

  // ---- the arithmetic of distributions. These are the inner loops of every call, so they are index loops. -----------

  /**
   * Add `weight` times a distribution into an array of chances whose first entry is the total `targetMin`.
   * @param {number[]} target  changed in place (it belongs to the function building it)
   */
  function accumulate(target, targetMin, raw, weight) {
    const offset = raw.min - targetMin;
    for (let index = 0; index < raw.chances.length; index++) target[offset + index] += weight * raw.chances[index];
  }

  /**
   * The sum of two independent rolls.
   * @param {Raw} first
   * @param {Raw} second
   * @param {Context} context
   * @returns {Raw}
   * @complexity O(a x b) time, O(a + b) space, for distributions a and b totals wide.
   */
  function convolve(first, second, context) {
    requireWork(first.chances.length * second.chances.length, context, 'adding two rolls');
    const chances = zeros(first.chances.length + second.chances.length - 1);
    for (let index = 0; index < first.chances.length; index++) {
      const weight = first.chances[index];
      if (weight === 0) continue;
      for (let other = 0; other < second.chances.length; other++) chances[index + other] += weight * second.chances[other];
    }
    return { min: first.min + second.min, chances };
  }

  /** @returns {Raw} the roll with every total's sign flipped */
  const mirror = (raw) => ({ min: -highestTotal(raw), chances: [...raw.chances].reverse() });
  /** @returns {Raw} the roll with `amount` added to every total */
  const shifted = (raw, amount) => ({ min: raw.min + amount, chances: raw.chances });

  /**
   * The sum of `diceCount` dice, each showing 1..faces with equal chance.
   *
   * Adding one die replaces each chance with the average of the `faces` chances ending at it, which is a difference
   * of two running sums, so a die costs O(width) however many faces it has. The sum of fair dice is symmetric, and
   * running sums are only accurate where they are small, so the lower half is computed and the upper half copied
   * from it: both tails keep their full relative precision (the chance of 100d1000 totalling 100000 is 1e-300, not 0).
   * @returns {Raw}
   * @complexity O(diceCount^2 x faces) time, O(diceCount x faces) space.
   */
  function sumOfDice(diceCount, faces) {
    let chances = [1];
    for (let dieIndex = 0; dieIndex < diceCount; dieIndex++) {
      const runningSums = [0];
      chances.forEach((chance, index) => runningSums.push(runningSums[index] + chance));
      const width = chances.length + faces - 1;
      const next = zeros(width);
      for (let index = 0; index < Math.ceil(width / 2); index++) {
        const windowEnd = Math.min(index, chances.length - 1) + 1;
        const windowStart = Math.max(0, index - faces + 1);
        next[index] = (runningSums[windowEnd] - runningSums[windowStart]) / faces;
        next[width - 1 - index] = next[index];
      }
      chances = next;
    }
    return { min: diceCount, chances };
  }

  /**
   * Rough step count of `sumOfHighest`, for the work limit. It leaves out a factor of about keepCount / 3 (the
   * full count is `keepSteps`: 100d1000kh28 passes here and measured 19.8 s). Kept as it is, because tightening it
   * would refuse plans that are answered today; a caller who needs the bound asks `cost` or `configured`.
   */
  const keepWork = (diceCount, faces, keepCount) => (faces * faces * keepCount * keepCount) / 4 + faces * keepCount * diceCount;

  /**
   * The chance that, of `diceCount` dice, exactly `aboveCount` show more than a face and enough of the rest show that
   * face for it to be the last one kept.
   * @param {number} equalAtLeast  fewest dice that must show the face itself
   * @param {number} chanceAbove   one die's chance (0..1) of showing more than the face
   * @param {number} chanceEqual   one die's chance of showing the face
   * @param {number} chanceBelow   one die's chance of showing less
   */
  function thresholdWeight(diceCount, aboveCount, equalAtLeast, chanceAbove, chanceEqual, chanceBelow) {
    const restCount = diceCount - aboveCount;
    let equalOrMore = 0;
    for (let equalCount = equalAtLeast; equalCount <= restCount; equalCount++) {
      equalOrMore += choose(restCount, equalCount) * chanceEqual ** equalCount * chanceBelow ** (restCount - equalCount);
    }
    return choose(diceCount, aboveCount) * chanceAbove ** aboveCount * equalOrMore;
  }

  /**
   * The sum of the highest `keepCount` of `diceCount` dice, each showing 1..faces with equal chance.
   *
   * Split by the lowest kept face, the threshold. If `aboveCount` dice show more than it (fewer than are kept) and
   * enough show exactly it, the kept sum is the dice above (a plain sum of dice over the faces above the threshold)
   * plus the threshold once for each remaining kept place. Every roll has exactly one threshold and one count above,
   * so the cases neither overlap nor miss anything.
   * @returns {Raw}
   * @complexity O(faces^2 x keepCount^3 + faces x keepCount x diceCount) time (the dice above each threshold are
   *   summed afresh for every count of them; `keepSteps` is the count), O(faces x keepCount) space.
   */
  function sumOfHighest(diceCount, faces, keepCount, context) {
    if (keepCount === 0) return point(0);
    if (keepCount === diceCount) return sumOfDice(diceCount, faces);
    requireWork(keepWork(diceCount, faces, keepCount), context, 'a keep or drop rule');
    const chances = zeros(keepCount * (faces - 1) + 1);
    for (let threshold = 1; threshold <= faces; threshold++) {
      const facesAbove = faces - threshold;
      // With no face above the threshold, no die can be above it.
      const mostAbove = facesAbove ? keepCount - 1 : 0;
      for (let aboveCount = 0; aboveCount <= mostAbove; aboveCount++) {
        const weight = thresholdWeight(diceCount, aboveCount, keepCount - aboveCount, facesAbove / faces, 1 / faces, (threshold - 1) / faces);
        if (weight === 0) continue;
        // Dice above the threshold show threshold + 1..faces: a sum of dice on 1..facesAbove, raised by the threshold each.
        const above = sumOfDice(aboveCount, facesAbove);
        accumulate(chances, keepCount, shifted(above, keepCount * threshold), weight);
      }
    }
    return { min: keepCount, chances };
  }

  /**
   * The sum of the lowest `keepCount` dice: the highest-kept answer seen in a mirror (face f becomes faces + 1 - f).
   * @returns {Raw}
   */
  const sumOfLowest = (diceCount, faces, keepCount, context) => shifted(mirror(sumOfHighest(diceCount, faces, keepCount, context)), keepCount * (faces + 1));

  /**
   * The kept sum of a group of dice numbered 1..faces that does not explode.
   * @param {{highest: boolean, count: number}|null} keep
   * @returns {Raw}
   */
  function sumOfGroup(diceCount, faces, keep, context) {
    if (!keep) return sumOfDice(diceCount, faces);
    return (keep.highest ? sumOfHighest : sumOfLowest)(diceCount, faces, keep.count, context);
  }

  /**
   * @typedef {Object} Explosion  one way an exploding group can end up
   * @property {number} tops      dice showing the top face (each added a die, until the cap)
   * @property {number} others    dice showing any lower face, each equally likely
   * @property {number} weight    the chance (0..1) of this many of each
   */

  /**
   * Every make-up of an exploding group as Kit.dice rolls it: dice are read in order, each top face adds a die, and
   * after `cap` added dice top faces stop adding. Which faces the other dice show is still uniform once the counts
   * are known, so the counts and their chances are all the rest of the file needs.
   *
   * Cap not reached: the roll ends on its `diceCount`-th lower face, with any number of top faces before it (a
   * negative binomial). Cap reached after some lower faces: the dice still unread are ordinary dice, and each of
   * them may or may not be a top face; the sum over where the cap fell is `waysToReachCap`.
   * @param {number} diceCount  dice before any explosion
   * @param {number} sides
   * @returns {Explosion[]}
   * @complexity O(diceCount^2 + cap) time, O(diceCount + cap) space.
   */
  function explosions(diceCount, sides) {
    const cap = DICE_LIMITS.EXPLOSIONS;
    const chanceTop = 1 / sides;
    const chanceOther = 1 - chanceTop;
    const underCap = Array.from({ length: cap }, (_, tops) => ({
      tops,
      others: diceCount,
      weight: choose(diceCount + tops - 1, tops) * chanceTop ** tops * chanceOther ** diceCount,
    }));
    const atCap = Array.from({ length: diceCount + 1 }, (_, laterTops) => {
      let waysToReachCap = 0;
      // `othersFirst` lower faces came before the cap-th top face; the dice left unread hold the later top faces.
      for (let othersFirst = 0; othersFirst < diceCount && diceCount - othersFirst >= laterTops; othersFirst++) {
        waysToReachCap += choose(cap - 1 + othersFirst, othersFirst) * choose(diceCount - othersFirst, laterTops);
      }
      return { tops: cap + laterTops, others: diceCount - laterTops, weight: waysToReachCap * chanceTop ** (cap + laterTops) * chanceOther ** (diceCount - laterTops) };
    });
    return [...underCap, ...atCap].filter((explosion) => explosion.weight > 0);
  }

  /**
   * How many top faces and how many of the other dice count toward the total, for one make-up of an exploding group.
   * Top faces are the highest dice, so a keep-highest rule takes them first and a keep-lowest rule takes them last.
   * @returns {{topsKept: number, othersKept: number}}
   */
  function keptOfExplosion(explosion, keep) {
    if (!keep) return { topsKept: explosion.tops, othersKept: explosion.others };
    if (keep.highest) {
      const topsKept = Math.min(explosion.tops, keep.count);
      return { topsKept, othersKept: keep.count - topsKept };
    }
    const othersKept = Math.min(explosion.others, keep.count);
    return { topsKept: keep.count - othersKept, othersKept };
  }

  /**
   * The kept sum of an exploding group, exactly as Kit.dice rolls it (cap included).
   * @param {Object} term  a dice term of a plan, with `explodes` true and ordinary faces
   * @returns {Raw}
   * @complexity O(diceCount^3 x sides) time (a plain sum of the lower dice for each count of them; 100d1000!, the
   *   largest the parser allows, measured 1.6 s) and O((diceCount + cap) x sides) space without a keep rule; with
   *   one, up to keep + 1 runs of `sumOfHighest`.
   */
  function sumOfExplodingGroup(term, context) {
    const { count: diceCount, sides, keep } = term;
    const lowerFaces = sides - 1;
    if (keep && keep.count < diceCount) requireWork((keep.count + 1) * keepWork(diceCount, lowerFaces, keep.count), context, 'a keep or drop rule on exploding dice');
    const mostKept = keep ? keep.count : diceCount + DICE_LIMITS.EXPLOSIONS;
    const chances = zeros(mostKept * sides + 1);
    // Many make-ups share the same lower dice (the same number rolled, the same number kept): work each out once.
    const lowerSums = new Map();
    explosions(diceCount, sides).forEach((explosion) => {
      const { topsKept, othersKept } = keptOfExplosion(explosion, keep);
      const key = `${explosion.others}:${othersKept}`;
      if (!lowerSums.has(key)) lowerSums.set(key, sumOfGroup(explosion.others, lowerFaces, keep && { highest: keep.highest, count: othersKept }, context));
      accumulate(chances, 0, shifted(lowerSums.get(key), topsKept * sides), explosion.weight);
    });
    return { min: 0, chances };
  }

  // ---- plans ---------------------------------------------------------------------------------------------------------

  const isDiceTerm = (term) => term.sides !== undefined;

  /** Refuses a plan term the roller's own parser would not have produced, naming the term and the limit. */
  function requireTerm(term, position, context) {
    const where = `term ${position + 1} of ${context.subject}`;
    const refuse = (problem) => fail(context.caller, `${where} ${problem}; fix: build the plan with Kit.dice.parse`);
    if (!term || (term.sign !== 1 && term.sign !== -1)) refuse('has no sign of 1 or -1');
    if (!isDiceTerm(term)) return isWholeNumber(term.value) ? term : refuse(`has the modifier ${term.value}, which is not a whole number`);
    if (!isWholeNumber(term.count) || term.count < 1) refuse(`has a dice count of ${term.count}, which is not a whole number of 1 or more`);
    if (term.count > DICE_LIMITS.DICE_PER_TERM) refuse(`has ${term.count} dice, over Kit.dice.LIMITS.DICE_PER_TERM (${DICE_LIMITS.DICE_PER_TERM})`);
    if (!isWholeNumber(term.sides) || term.sides < 1) refuse(`has dice of ${term.sides} sides, which is not a whole number of 1 or more`);
    if (term.sides > DICE_LIMITS.SIDES) refuse(`has dice of ${term.sides} sides, over Kit.dice.LIMITS.SIDES (${DICE_LIMITS.SIDES})`);
    // The parser refuses a group that keeps nothing and fudge dice that explode; so does a plan made by hand.
    if (term.keep && (!isWholeNumber(term.keep.count) || term.keep.count < 1 || term.keep.count > term.count)) refuse(`keeps ${term.keep.count} of ${term.count} dice`);
    if (term.isFudge && term.explodes) refuse('asks fudge dice to explode, which they cannot');
    return term;
  }

  /**
   * The signed contribution of one term of a plan.
   * @returns {Raw}
   */
  function termDistribution(term, context) {
    if (!isDiceTerm(term)) return point(term.sign * term.value);
    const numbered = term.explodes ? sumOfExplodingGroup(term, context) : sumOfGroup(term.count, term.sides, term.keep || null, context);
    const keptCount = term.keep ? term.keep.count : term.count;
    // Fudge faces are the numbered faces 1..3 moved down to -1..1, once for each kept die.
    const unsigned = term.isFudge ? shifted(numbered, keptCount * (FUDGE_LOWEST_FACE - 1)) : numbered;
    return term.sign < 0 ? mirror(unsigned) : unsigned;
  }

  /**
   * What an error about a plan should name. A plan with no terms is refused here, before anything is worked out.
   * @returns {Context}
   */
  function planContext(plan, caller) {
    const context = { caller, subject: typeof plan.text === 'string' ? `"${plan.text}"` : 'the plan' };
    if (!plan.terms.length) fail(caller, `${context.subject} has no terms; fix: build the plan with Kit.dice.parse`);
    return context;
  }

  /**
   * The distribution of a plan's total: its terms are independent, so their distributions are summed.
   * @returns {Raw}
   */
  function planDistribution(plan, caller) {
    const context = planContext(plan, caller);
    return plan.terms
      .map((term, position) => termDistribution(requireTerm(term, position, context), context))
      .reduce((total, term) => convolve(total, term, context));
  }

  /** Checks a distribution that did not come from this file (saved data, another screen) and makes it one of ours. */
  function adopt(candidate, caller) {
    const { min, chances } = candidate;
    const refuse = (problem) => fail(caller, `a distribution ${problem}; fix: pass what Kit.odds.of returned, or { min, chances } with chances that sum to 1`);
    if (!isWholeNumber(min)) refuse(`has min ${min}, which is not a whole number`);
    if (!chances.length || !chances.every((chance) => typeof chance === 'number' && chance >= 0 && chance <= 1)) refuse('needs chances: a non-empty list of numbers from 0 to 1');
    const sum = chances.reduce((total, chance) => total + chance, 0);
    if (Math.abs(sum - 1) > SUM_TOLERANCE) refuse(`has chances that sum to ${sum}; they must sum to 1`);
    return finish({ min, chances });
  }

  /**
   * Turn any source into a Distribution.
   * @param {Source} source
   * @param {string} caller  the public function being served, for error messages
   * @returns {Distribution}
   */
  function toDistribution(source, caller) {
    if (madeHere.has(source)) return source;
    if (typeof source === 'string') return finish(planDistribution(Kit.dice.parse(source), caller));
    if (typeof source === 'number') return isWholeNumber(source) ? finish(point(source)) : fail(caller, `${source} is not a whole number; fix: dice totals are whole, so round the number first`);
    if (source && Array.isArray(source.terms)) return finish(planDistribution(source, caller));
    if (source && Array.isArray(source.chances)) return adopt(source, caller);
    return fail(caller, `cannot read ${source === null ? 'null' : typeof source} as a roll; fix: pass dice notation, a Kit.dice.parse plan, a whole number or a distribution`);
  }

  /**
   * Turn several sources into distributions, typed as the Raw rolls the arithmetic below takes (a Distribution is a Raw
   * with its `max` worked out).
   * @param {Source[]} sources
   * @param {string} caller  the public function being served, for error messages
   * @returns {Raw[]}
   * @complexity O(sources) conversions, each as toDistribution states.
   */
  const rolls = (sources, caller) => sources.map((source) => toDistribution(source, caller));

  // ---- what a call would take ----------------------------------------------------------------------------------------
  //
  // A step is one chance worked out (a multiply-and-add, the unit of LIMITS.WORK). Each count here follows the loops
  // of the function it is named for and is found from sizes alone, so asking costs about what reading the notation
  // does. Change a function's loops and its count together.

  /**
   * What one combination walked by `outcomes` counts as, in steps. Fixing a value per roll, calling the rule and
   * tallying its answer measured 56 to 87 ns with a rule that only compares, against 4 to 7 ns for a step of adding
   * two rolls.
   * A rule that does more costs more: that part is the caller's own.
   */
  const COMBINATION_STEPS = 12;

  /**
   * What reading one roll counts as, in steps, beside the chances worked out: notation is parsed, a plan is
   * checked, a number or a list of chances is made into a roll, and the roll is trimmed and frozen. Measured
   * 0.4 to 0.8 microseconds for a number, 0.6 for three chances passed in, 1.5 for "d20" and 2.6 for "d20 adv+5":
   * a hundred steps of 4 to 13 ns covers a number and leaves notation within a few times its count. A roll
   * Kit.odds already made is not read again and counts as nothing. Without this a call of many small rolls
   * counted as next to nothing: ten thousand numbers to add were 20,000 steps and took 4 ms.
   */
  const ROLL_STEPS = 100;

  /**
   * How many chances a comparison of two rolls reads at each total it steps through: one of each roll for the
   * chance of the answer, and one of each for the running chance that the roll falls under it (`higherOfTwo`).
   */
  const COMPARISON_READS = 4;

  const totalOf = (numbers) => numbers.reduce((sum, value) => sum + value, 0);

  /** How many totals wide a sum of dice numbered 1..faces is (a die of no faces adds nothing). */
  const plainWidth = (diceCount, faces) => diceCount * Math.max(faces - 1, 0) + 1;

  /** Steps of `sumOfDice`: each die added writes every total the dice so far can give, 1 + die x (faces - 1) of them. */
  const plainSteps = (diceCount, faces) => (Math.max(faces - 1, 0) * diceCount * (diceCount + 1)) / 2 + diceCount;

  /**
   * Steps of `sumOfHighest` (and of `sumOfLowest`, its mirror): for every threshold and every count of dice above
   * it, the terms of one weight, a plain sum of the dice above, and that sum added into the answer.
   * @param {number} diceCount
   * @param {number} faces
   * @param {number} keepCount
   * @returns {number}
   * @complexity O(keepCount) time: the thresholds are summed in closed form.
   */
  function keepSteps(diceCount, faces, keepCount) {
    if (keepCount === 0) return 0;
    if (keepCount === diceCount) return plainSteps(diceCount, faces);
    // Dice of no faces have no threshold to split by.
    if (faces < 1) return 0;
    const weightTerms = diceCount - keepCount + 1;
    // Every threshold but the top face leaves 1..faces-1 faces above it. Over those thresholds, a plain sum of
    // `aboveCount` dice is 1 + aboveCount x (faces above - 1) totals wide; `widening` is the sum of (faces above - 1).
    const lowerThresholds = faces - 1;
    const widening = (lowerThresholds * (lowerThresholds - 1)) / 2;
    const stepsWithAbove = (aboveCount) => {
      const summing = (widening * aboveCount * (aboveCount + 1)) / 2 + lowerThresholds * aboveCount;
      const addingIn = widening * aboveCount + lowerThresholds;
      return lowerThresholds * weightTerms + summing + addingIn;
    };
    // The top face as threshold has no die above it: one weight and one total.
    const topThreshold = weightTerms + 1;
    return topThreshold + totalOf(Array.from({ length: keepCount }, (_, aboveCount) => stepsWithAbove(aboveCount)));
  }

  /** Steps of `sumOfGroup`. @param {{count: number}|null} keep */
  const groupSteps = (diceCount, faces, keep) => (keep ? keepSteps(diceCount, faces, keep.count) : plainSteps(diceCount, faces));

  /**
   * Steps of `sumOfExplodingGroup`: each distinct sum of lower dice once, and one adding-in for every make-up of the
   * group. The make-ups are the ones `explosions` lists: under the cap every die that began the roll ends on a
   * lower face; at the cap each die still unread may be a top face instead.
   * @param {Object} term  a dice term of a plan, with `explodes` true
   * @returns {number}
   * @complexity O(diceCount + cap) time without a keep rule; that times keepCount with one.
   */
  function explodingSteps(term) {
    const { count: diceCount, sides, keep } = term;
    const lowerFaces = sides - 1;
    const underCap = Array.from({ length: DICE_LIMITS.EXPLOSIONS }, (_, tops) => ({ tops, others: diceCount }));
    const atCap = Array.from({ length: diceCount + 1 }, (_, laterTops) => ({ tops: DICE_LIMITS.EXPLOSIONS + laterTops, others: diceCount - laterTops }));
    const makeUps = [...underCap, ...atCap].map((makeUp) => ({ others: makeUp.others, othersKept: keptOfExplosion(makeUp, keep).othersKept }));
    // Many make-ups share the same lower dice (the same number rolled, the same number kept): each is summed once.
    const lowerSums = new Map(makeUps.map((makeUp) => [`${makeUp.others}:${makeUp.othersKept}`, makeUp]));
    const summing = totalOf([...lowerSums.values()].map((makeUp) => groupSteps(makeUp.others, lowerFaces, keep && { count: makeUp.othersKept })));
    const addingIn = totalOf(makeUps.map((makeUp) => plainWidth(makeUp.othersKept, lowerFaces)));
    return summing + addingIn;
  }

  /**
   * What the signed contribution of one term of a plan would take: the count beside `termDistribution`.
   * @returns {Measure}
   */
  function termMeasure(term) {
    if (!isDiceTerm(term)) return { steps: 0, width: 1 };
    const keep = term.keep || null;
    if (term.explodes) return { steps: explodingSteps(term), width: (keep ? keep.count : term.count + DICE_LIMITS.EXPLOSIONS) * term.sides + 1 };
    return { steps: groupSteps(term.count, term.sides, keep), width: plainWidth(keep ? keep.count : term.count, term.sides) };
  }

  /**
   * Steps of summing rolls one after another, as `add` and the terms of a plan are summed: each sum costs the
   * product of the two widths (`convolve`), and leaves a roll one total narrower than the two widths together.
   * @param {number[]} widths  how many totals wide each roll is, in order
   * @returns {number}
   */
  function summingSteps(widths) {
    const summed = widths.slice(1).reduce(
      (sum, nextWidth) => ({ steps: sum.steps + sum.width * nextWidth, width: sum.width + nextWidth - 1 }),
      { steps: 0, width: widths[0] }
    );
    return summed.steps;
  }

  /**
   * Steps of holding rolls against each other one after another, as `highest` and `lowest` do. One comparison
   * (`higherOfTwo`) steps through no more totals than the best so far and the next roll have between them,
   * reading `COMPARISON_READS` chances at each, and leaves a roll no wider than the wider of the two; so many
   * narrow rolls beside one wide roll cost that width each.
   * @param {number[]} widths  how many totals wide each roll is, in order
   * @returns {number}
   * @complexity O(rolls) time, O(1) space.
   */
  function comparingSteps(widths) {
    const compared = widths.slice(1).reduce(
      (best, nextWidth) => ({ steps: best.steps + COMPARISON_READS * (best.width + nextWidth), width: Math.max(best.width, nextWidth) }),
      { steps: 0, width: widths[0] }
    );
    return compared.steps;
  }

  /**
   * Steps of walking every combination of one value per roll, as `outcomes` does. The walk has one level per
   * roll: at each level every value the roll can show is fixed in turn beside a copy of the values fixed before
   * it, so a level costs the ways the rolls so far can land times how many values each of them now holds. Each
   * whole combination is then named by the rule and tallied. The order of the rolls matters: a wide roll before
   * many narrow ones is carried through every level after it.
   * @param {number[]} widths  how many totals wide each roll is, in order
   * @returns {number}
   * @complexity O(rolls) time, O(1) space.
   */
  function walkingSteps(widths) {
    const walked = widths.reduce(
      (walk, width, position) => {
        const waysSoFar = walk.waysSoFar * width;
        return { steps: walk.steps + waysSoFar * (position + 1), waysSoFar };
      },
      { steps: 0, waysSoFar: 1 }
    );
    return walked.steps + COMBINATION_STEPS * walked.waysSoFar;
  }

  /**
   * What working a plan out would take: each term, then the terms summed in order. Every term is first held to
   * what the parser makes, as it is when the plan is worked out, so a count is never made from a size that is not one.
   * @returns {Measure}
   */
  function planMeasure(plan, caller) {
    const context = planContext(plan, caller);
    const terms = plan.terms.map((term, position) => termMeasure(requireTerm(term, position, context)));
    const widths = terms.map((term) => term.width);
    return { steps: totalOf(terms.map((term) => term.steps)) + summingSteps(widths), width: totalOf(widths) - widths.length + 1 };
  }

  /**
   * What working a roll out would take, found without working it out. A plan (or notation) is counted from its
   * sizes. Anything else is already a number or a list of chances, and reading it is all it costs: nothing for a
   * distribution made here, one step per chance otherwise.
   * @param {Source} source
   * @param {string} caller  the public function being served, for error messages
   * @returns {Measure}
   * @complexity O(terms x (dice + cap) x keep) time for a plan; O(width) for chances passed in; O(1) otherwise.
   */
  function measured(source, caller) {
    const plan = typeof source === 'string' ? Kit.dice.parse(source) : source;
    if (plan && !madeHere.has(plan) && Array.isArray(plan.terms)) {
      const worked = planMeasure(plan, caller);
      return { steps: ROLL_STEPS + worked.steps, width: worked.width };
    }
    const width = toDistribution(plan, caller).chances.length;
    if (madeHere.has(plan)) return { steps: 0, width };
    // A number is one chance to read. Chances passed in are checked one by one, impossible ends included.
    return { steps: ROLL_STEPS + (typeof plan === 'number' ? 1 : plan.chances.length), width };
  }

  /**
   * The steps calls on a list of rolls would take: the count behind `cost`, and what `configured` holds each call to.
   * @param {Source[]} rolls
   * @param {string} caller  the public function being served, for error messages
   * @returns {Cost} frozen
   */
  function costOf(rolls, caller) {
    const measures = rolls.map((roll) => measured(roll, caller));
    const widths = measures.map((measure) => measure.width);
    const working = totalOf(measures.map((measure) => measure.steps));
    return Object.freeze({ of: working, add: working + summingSteps(widths), highest: working + comparingSteps(widths), outcomes: working + walkingSteps(widths) });
  }

  // ---- the interface -------------------------------------------------------------------------------------------------

  /**
   * The exact distribution of a roll: every total it can give and the chance of each.
   * @param {Source} source  dice notation, a plan from Kit.dice.parse, a whole number, or a distribution (returned as is)
   * @returns {Distribution}
   * @example Kit.odds.of('2d6')  // { min: 2, max: 12, chances: [1/36, 2/36, ... 1/36] }
   * @complexity Time, with n dice of s sides in a group: O(n^2 s) for a plain group; O(s^2 k^3 + s k n) keeping k;
   *   O(n^3 s) exploding. Terms are then summed pairwise at O(width x width). Space is O(width of the
   *   result), at most TERMS x (DICE_PER_TERM + EXPLOSIONS) x SIDES totals. A stage over LIMITS.WORK steps throws;
   *   `cost([source]).of` is the whole count, before any of it is done.
   */
  const of = (source) => toDistribution(source, 'of');

  /**
   * A roll where every whole number from `low` to `high` is equally likely.
   * @param {number} low   lowest total, a whole number
   * @param {number} high  highest total, a whole number of at least `low`
   * @returns {Distribution}
   * @example Kit.odds.uniform(2, 19)  // a d20 that showed neither a 1 nor a 20
   * @complexity O(high - low) time and space.
   */
  function uniform(low, high) {
    if (!isWholeNumber(low) || !isWholeNumber(high) || high < low) fail('uniform', `cannot spread a roll from ${low} to ${high}; fix: pass two whole numbers, lowest first`);
    const width = high - low + 1;
    requireWork(width, { caller: 'uniform', subject: `${low} to ${high}` }, 'listing every total');
    return finish({ min: low, chances: new Array(width).fill(1 / width) });
  }

  /**
   * The sum of independent rolls. A whole number shifts the roll.
   * @param {...Source} sources  one or more
   * @returns {Distribution}
   * @example Kit.odds.add('d20 adv', 5, 'd4')  // an attack roll, its bonus and a bonus die
   * @complexity O(width x width) time per pair of rolls, O(width of the result) space.
   */
  function add(...sources) {
    if (!sources.length) fail('add', 'nothing to add; fix: pass at least one roll');
    const context = { caller: 'add', subject: 'these rolls' };
    return finish(rolls(sources, 'add').reduce((total, next) => convolve(total, next, context)));
  }

  /**
   * The roll with the sign of every total flipped, so `add(first, negate(second))` is first minus second.
   * @param {Source} source
   * @returns {Distribution}
   * @complexity O(width) time and space.
   */
  const negate = (source) => finish(mirror(toDistribution(source, 'negate')));

  /**
   * The higher of two independent rolls: it is `total` when one roll is `total` and the other is no higher.
   * Split by which roll reaches the total first, so a tie is counted once.
   * @param {Raw} first
   * @param {Raw} second
   * @returns {Raw}
   * @complexity O(width of the wider roll) time and space, however far apart the two rolls are.
   */
  function higherOfTwo(first, second) {
    const min = Math.max(first.min, second.min);
    const max = Math.max(highestTotal(first), highestTotal(second));
    const chanceAt = (raw, total) => (total < raw.min || total > highestTotal(raw) ? 0 : raw.chances[total - raw.min]);
    // Totals under `min` are never the answer and only one roll can show them, so its chances there are summed from
    // its own list. Walking total by total from the lower roll's start would cost the whole gap between two rolls
    // far apart (a d6 and the number 1e9). Summed lowest first, as that walk did, so the answer is the same to the bit.
    const chanceUnder = (raw) => raw.chances.slice(0, Math.max(min - raw.min, 0)).reduce((sum, chance) => sum + chance, 0);
    let firstBelow = chanceUnder(first);
    let secondAtMost = chanceUnder(second);
    const chances = [];
    for (let total = min; total <= max; total++) {
      secondAtMost += chanceAt(second, total);
      chances.push(chanceAt(first, total) * secondAtMost + chanceAt(second, total) * firstBelow);
      firstBelow += chanceAt(first, total);
    }
    return { min, chances };
  }

  /**
   * The highest of several independent rolls: advantage, for any rolls at all.
   * @param {...Source} sources  one or more
   * @returns {Distribution}
   * @example Kit.odds.highest('d20', 'd20')  // the same as Kit.odds.of('d20 adv')
   * @complexity O(sources x width) time, O(width) space.
   */
  function highest(...sources) {
    if (!sources.length) fail('highest', 'nothing to compare; fix: pass at least one roll');
    return finish(rolls(sources, 'highest').reduce((best, next) => higherOfTwo(best, next)));
  }

  /**
   * The lowest of several independent rolls: disadvantage, for any rolls at all.
   * @param {...Source} sources  one or more
   * @returns {Distribution}
   * @complexity O(sources x width) time, O(width) space.
   */
  function lowest(...sources) {
    if (!sources.length) fail('lowest', 'nothing to compare; fix: pass at least one roll');
    // The lowest roll is the highest of the mirrored rolls, mirrored back.
    const mirrored = sources.map((source) => finish(mirror(toDistribution(source, 'lowest'))));
    return finish(mirror(rolls(mirrored, 'lowest').reduce((best, next) => higherOfTwo(best, next))));
  }

  /**
   * What happens next, for each total: every total is replaced by the roll `outcomeOf` gives for it, weighted by the
   * total's chance. This is how a rule the kit does not know is written: a number for a fixed outcome, a roll for a
   * further roll.
   * @param {Source} source
   * @param {function(number): Source} outcomeOf  total -> what follows it
   * @returns {Distribution}
   * @example
   * // Damage that only lands on 11 or more:
   * Kit.odds.branch('d20', (face) => (face >= 11 ? '2d6' : 0))
   * @complexity O(sum of the widths of the outcomes) time, O(width of the result) space, plus the cost of each outcome.
   */
  function branch(source, outcomeOf) {
    if (typeof outcomeOf !== 'function') fail('branch', 'the second argument must be a function from a total to what follows it; fix: pass (total) => roll or number');
    const distribution = toDistribution(source, 'branch');
    const outcomes = distribution.chances
      .map((weight, index) => ({ weight, total: distribution.min + index }))
      .filter((entry) => entry.weight > 0)
      .map(({ weight, total }) => {
        const outcome = outcomeOf(total);
        if (outcome === undefined || outcome === null) fail('branch', `the function gave nothing for total ${total}; fix: return a roll or a number for every total`);
        return { weight, outcome: toDistribution(outcome, 'branch') };
      });
    const min = Math.min(...outcomes.map((entry) => entry.outcome.min));
    const max = Math.max(...outcomes.map((entry) => entry.outcome.max));
    requireWork(max - min + 1, { caller: 'branch', subject: 'these outcomes' }, 'listing every total');
    const chances = zeros(max - min + 1);
    outcomes.forEach(({ weight, outcome }) => accumulate(chances, min, outcome, weight));
    return finish({ min, chances });
  }

  /**
   * The chance that a roll meets a comparison against a target. The target may itself be a roll.
   * An impossible comparison is exactly 0 and a certain one exactly 1, and nothing else is: a comparison that can
   * fail is under 1 and one that can hold is over 0, so a view can tell "never" from "almost never".
   * @param {Source} source
   * @param {'atLeast'|'atMost'|'exactly'|'above'|'below'} comparison  one of the names in `COMPARISONS`
   * @param {number|Source} target  a number (it need not be whole), or an independent roll to compare with
   * @returns {number} probability, 0..1
   * @example Kit.odds.chance('d20 adv+5', 'atLeast', 15)  // 0.7975
   * @example Kit.odds.chance('d20+3', 'above', 'd20+1')   // one roll beating another
   * @complexity O(width) time against a number; O(width x width) against a roll.
   */
  function chance(source, comparison, target) {
    const isMet = comparisonNamed(comparison, 'chance');
    if (target === undefined || target === null || Number.isNaN(target)) fail('chance', `the target is ${target}; fix: pass a number or a roll to compare with`);
    let distribution = toDistribution(source, 'chance');
    let threshold = target;
    if (typeof target !== 'number') {
      // Roll against roll: compare their difference with zero.
      const difference = convolve(distribution, mirror(toDistribution(target, 'chance')), { caller: 'chance', subject: 'these rolls' });
      distribution = finish(difference);
      threshold = 0;
    }
    let met = 0;
    let possibleMet = 0;
    let possible = 0;
    // A total inside the range may have no chance at all (1d6! never totals 6), so only totals that can happen are counted.
    distribution.chances.forEach((weight, index) => {
      if (weight === 0) return;
      possible += 1;
      if (!isMet(distribution.min + index, threshold)) return;
      met += weight;
      possibleMet += 1;
    });
    return settledChance(met, possibleMet, possible);
  }

  /**
   * Whether one landed number meets a comparison against a target: the question `chance` asks of every total, asked
   * of a total that has already been rolled.
   * @param {number} value   a landed total, or one die's face
   * @param {'atLeast'|'atMost'|'exactly'|'above'|'below'} comparison  one of the names in `COMPARISONS`
   * @param {number} target  it need not be whole
   * @returns {boolean}
   * @example Kit.odds.holds(17, 'atLeast', 15)  // true
   */
  function holds(value, comparison, target) {
    const isMet = comparisonNamed(comparison, 'holds');
    const isNumber = (candidate) => typeof candidate === 'number' && !Number.isNaN(candidate);
    if (!isNumber(value) || !isNumber(target)) fail('holds', `cannot hold ${value} against ${target}; fix: pass two numbers (for a roll that has not landed, ask Kit.odds.chance)`);
    return isMet(value, target);
  }

  /**
   * The chance of each outcome of a rule that reads several independent rolls at once. `outcomeOf` is handed one
   * value from each roll and names the outcome; every combination is walked and its chance added to that name.
   * This is how a rule that a total alone cannot express is asked about: one group's face beside the rest (a
   * natural 20 hits whatever the total), doubles, an opposed roll with its ties. With `Kit.dice.terms(plan)` as the
   * rolls, the values are what `Kit.dice.roll(plan).terms` came to, so the same function names the outcome of a landed roll.
   * @param {Source[]} sources  one or more independent rolls, such as `Kit.dice.terms('d20 adv+5+d4')`
   * @param {function(...number): (string|number|boolean)} outcomeOf  one value per roll, in order -> the outcome's name
   * @returns {Object<string, number>} outcome name -> probability (0..1); frozen. The chances sum to 1; an outcome no
   *   combination gives is absent; exactly 1 only when every combination gives it
   * @example
   * // A natural 20 hits and a natural 1 misses; otherwise the total is held against armour 15:
   * const attack = (face, ...rest) => (face === 20 ? 'hit' : face === 1 ? 'miss' : face + rest.reduce((sum, value) => sum + value, 0) >= 15 ? 'hit' : 'miss');
   * Kit.odds.outcomes(Kit.dice.terms('d20+5'), attack)                               // { miss: 0.45, hit: 0.55 }
   * attack(...Kit.dice.roll('d20+5', rng).terms.map((term) => term.subtotal))        // the same rule on a landed roll
   * @complexity O(product of the rolls' widths) calls of `outcomeOf`, O(rolls + outcomes) space. Time is that
   *   product times the number of rolls at most: each level of the walk copies the values fixed so far, so a
   *   wide roll placed before many narrow ones is carried through every level after it (`cost(rolls).outcomes`
   *   is the count). The product grows with every roll the rule is handed, so rolls it does not tell apart are
   *   added into one first (`[face, Kit.odds.add(...rest)]`); a product over LIMITS.WORK throws.
   */
  function outcomes(sources, outcomeOf) {
    if (!Array.isArray(sources) || !sources.length) fail('outcomes', `the first argument is ${Array.isArray(sources) ? 'an empty list' : typeof sources}; fix: pass a list of rolls, such as Kit.dice.terms('d20+5') or ['d20', 5]`);
    if (typeof outcomeOf !== 'function') fail('outcomes', 'the second argument must be a function from one value per roll to the name of the outcome; fix: pass (...values) => name');
    const distributions = sources.map((source) => toDistribution(source, 'outcomes'));
    const combinations = distributions.reduce((product, distribution) => product * distribution.chances.length, 1);
    requireWork(combinations, { caller: 'outcomes', subject: 'these rolls' }, 'walking every combination', 'add the rolls the rule does not tell apart into one with Kit.odds.add, or use fewer or smaller dice');

    /** @type {Map<string, {summed: number, possible: number}>} outcome name -> its chance so far and how many combinations gave it */
    const tally = new Map();
    let possibleInAll = 0;
    const record = (values, weight) => {
      const outcome = outcomeOf(...values);
      if (!['string', 'number', 'boolean'].includes(typeof outcome)) fail('outcomes', `the function gave ${outcome === null ? 'null' : typeof outcome} for ${values.join(', ')}; fix: return a name (text, a number or true / false) for every combination`);
      const entry = tally.get(String(outcome)) || { summed: 0, possible: 0 };
      tally.set(String(outcome), { summed: entry.summed + weight, possible: entry.possible + 1 });
      possibleInAll += 1;
    };
    // One level per roll: each value that can happen is fixed in turn, and the last level names the outcome.
    const walk = (position, values, weight) => {
      if (position === distributions.length) return record(values, weight);
      const { min, chances } = distributions[position];
      return chances.forEach((chanceOfValue, index) => chanceOfValue > 0 && walk(position + 1, [...values, min + index], weight * chanceOfValue));
    };
    walk(0, [], 1);
    return Object.freeze(Object.fromEntries([...tally].map(([name, { summed, possible }]) => [name, settledChance(summed, possible, possibleInAll)])));
  }

  /**
   * The average total of a roll.
   * @param {Source} source
   * @returns {number}
   * @example Kit.odds.mean('4d6kh3')  // 12.2446...
   * @complexity O(width) time, O(1) space.
   */
  function mean(source) {
    const distribution = toDistribution(source, 'mean');
    return distribution.chances.reduce((sum, weight, index) => sum + weight * (distribution.min + index), 0);
  }

  /**
   * Everything a view needs to print the odds of a roll, without knowing dice: the range, the centre, and one row per
   * total with its chance and the chance of that total or more, or or less. A cumulative chance is exactly 1 only
   * in the two rows where it is certain (the lowest total or more, the highest or less).
   * @param {Source} source
   * @returns {Summary}
   * @example Kit.odds.summary('2d6').rows[5]  // { total: 7, chance: 0.1667, atLeast: 0.5833, atMost: 0.5833 }
   * @complexity O(width) time and space.
   */
  function summary(source) {
    const distribution = toDistribution(source, 'summary');
    const { min, max, chances } = distribution;
    // Summed from the far end inward, so the small chances in each tail are not lost beside a number near 1.
    const atLeast = zeros(chances.length);
    const atMost = zeros(chances.length);
    // Both ends of a distribution are totals that can happen, so only the two whole-range rows are certain: every
    // other cumulative chance leaves an end out and is held under 1, as `chance` holds it.
    chances.forEach((weight, index) => {
      atMost[index] = Math.min(ALMOST_CERTAIN, (atMost[index - 1] || 0) + weight);
    });
    chances.reduceRight((upper, weight, index) => {
      atLeast[index] = Math.min(ALMOST_CERTAIN, upper + weight);
      return atLeast[index];
    }, 0);
    atLeast[0] = 1;
    atMost[chances.length - 1] = 1;
    return {
      min,
      max,
      mean: mean(distribution),
      median: min + atMost.findIndex((cumulative) => cumulative >= HALF - SUM_TOLERANCE),
      mostLikely: min + chances.indexOf(Math.max(...chances)),
      rows: chances.map((weight, index) => ({ total: min + index, chance: weight, atLeast: atLeast[index], atMost: atMost[index] })),
    };
  }

  /**
   * A chance as text for a person. Something possible never reads as "0%" and something uncertain never as "100%":
   * a chance that would round to either is shown as below or above the nearest value that can be shown.
   * @param {number} probability  0..1
   * @param {number} [decimals=2] decimal places kept, 0 to 6; trailing zeros are dropped
   * @returns {string}
   * @example Kit.odds.percent(0.7975)   // "79.75%"
   * @example Kit.odds.percent(6 ** -8)  // "<0.01%"
   */
  function percent(probability, decimals = PERCENT_DECIMALS) {
    if (typeof probability !== 'number' || !(probability >= 0 && probability <= 1)) fail('percent', `${probability} is not a chance; fix: pass a number from 0 to 1, such as Kit.odds.chance returns`);
    if (!isWholeNumber(decimals) || decimals < 0 || decimals > PERCENT_DECIMALS_LIMIT) fail('percent', `cannot show ${decimals} decimal places; fix: pass a whole number from 0 to ${PERCENT_DECIMALS_LIMIT}`);
    const rounded = Number((probability * PERCENT).toFixed(decimals));
    const smallestStep = 10 ** -decimals;
    if (rounded === 0 && probability > 0) return `<${smallestStep.toFixed(decimals)}%`;
    if (rounded === PERCENT && probability < 1) return `>${(PERCENT - smallestStep).toFixed(decimals)}%`;
    return `${rounded}%`;
  }

  /**
   * How many steps calls on these rolls would take, found from their sizes without working any of them out: what a
   * product asks before it answers a roll someone else wrote. A step is one chance worked out, the unit of
   * LIMITS.WORK: 4 to 13 ns measured on a laptop, so a hundred million steps is about a second. A check inside
   * Kit.dice.LIMITS can take seconds (nine rolls of 20d100: 0.9 s to add, 2.7 s more to walk with `outcomes`;
   * 100d1000kh28: 19.8 s), and the stage limit LIMITS.WORK does not stop those. The count is never under what the
   * calls do: a roll still to be worked out is counted at its full range, which a total that cannot happen (1d6!
   * never totals 6) makes a little wide. It covers what a call does besides working chances out: reading each
   * roll (`ROLL_STEPS` apiece, so a long list of small rolls is not free), holding every roll against the best
   * so far in `highest` and `lowest`, and each level of the walk `outcomes` makes, where the order of the rolls
   * matters. A roll Kit.odds already made counts as nothing to read, though a call that reads its chances takes
   * time in proportion to its width: that width was counted when the roll was made. A step is a fair measure of
   * time for large rolls and a low one for small ones, which spend their time setting up: up to 82 ns a counted
   * step measured (100d2!: 5,301 steps, 0.43 ms). Two things that never come from notation count one step apiece
   * and take 0.1 to 0.2 microseconds: each chance passed in from outside, and each term of a plan made by hand
   * (the parser stops at Kit.dice.LIMITS.TERMS). A product that takes either from a player holds its length itself.
   * @param {Source[]} rolls  one or more, as `outcomes` takes them
   * @returns {Cost} frozen
   * @example
   * Kit.odds.cost(['d20 adv', 5, 'd4']).add            // 465: nothing to refuse
   * Kit.odds.cost(new Array(9).fill('20d100')).add     // 141,409,718: most of a second, so refuse it or roll samples instead
   * Kit.odds.cost(['100d1000kh28']).of                 // 2,012,403,756, where LIMITS.WORK lets the plan through
   * Kit.odds.cost(['d1000', ...manyNumbers]).highest   // 4,105 more for each number: every one is held against the whole roll
   * @complexity O(rolls + terms x (dice + EXPLOSIONS) x keep) time, O(rolls) space: a few microseconds for a
   *   roll a table writes, and 2.1 ms measured for the slowest notation found that the parser accepts (eight terms
   *   of 99d9!k98). Chances passed in from outside are read once, O(width).
   */
  function cost(rolls) {
    if (!Array.isArray(rolls) || !rolls.length) fail('cost', `the argument is ${Array.isArray(rolls) ? 'an empty list' : typeof rolls}; fix: pass a list of rolls, such as Kit.dice.terms('d20+5') or ['d20', 5]`);
    return costOf(rolls, 'cost');
  }

  /** The options `configured` takes. */
  const ODDS_OPTIONS = ['mostSteps'];

  /**
   * Refuses a call that would take more steps than its bound, before any of them is taken. The Error carries
   * what was refused as plain data (`overMostSteps`), so a caller tells this refusal from every other error
   * without reading its words, and can say it in words of its own.
   * @param {number} steps      what the call would take
   * @param {number} mostSteps  the bound
   * @param {string} caller     the call being held, for the error
   * @throws {Error & {overMostSteps: OverMostSteps}} when `steps` is over `mostSteps`
   */
  function requireSteps(steps, mostSteps, caller) {
    // Asked this way round so a count that is not a number is refused, never let through.
    if (steps <= mostSteps) return;
    const refusal = failure(caller, `this call would take ${steps} steps, over mostSteps (${mostSteps}); fix: use fewer or smaller dice, or configure a larger mostSteps`);
    throw Object.assign(refusal, { overMostSteps: Object.freeze({ call: caller, steps, mostSteps }) });
  }

  /** The steps a call on one roll would take: working that roll out. */
  const stepsOfOneRoll = (caller) => (source) => costOf([source], caller).of;

  /**
   * What each call that works rolls out would take, from the arguments it is handed: the count `configured` holds
   * the call to. An argument the call itself refuses (a list that is not one, a missing target) counts as nothing,
   * so the call's own error is the one the caller sees.
   * @type {Object<string, function(...*): number>}
   */
  const STEPS_OF = {
    of: stepsOfOneRoll('of'),
    negate: stepsOfOneRoll('negate'),
    mean: stepsOfOneRoll('mean'),
    summary: stepsOfOneRoll('summary'),
    add: (...sources) => costOf(sources, 'add').add,
    highest: (...sources) => costOf(sources, 'highest').highest,
    lowest: (...sources) => costOf(sources, 'lowest').highest,
    // Against a number the totals are only read; against a roll the two are summed (one of them mirrored).
    chance: (source, comparison, target) => (typeof target === 'number' || target === undefined || target === null ? costOf([source], 'chance').of : costOf([source, target], 'chance').add),
    outcomes: (sources) => (Array.isArray(sources) && sources.length ? costOf(sources, 'outcomes').outcomes : 0),
    uniform: (low, high) => (isWholeNumber(low) && isWholeNumber(high) ? Math.max(high - low + 1, 0) : 0),
  };

  /**
   * `branch` under a bound. What each total leads to is known only as the caller's function names it, so the count
   * grows outcome by outcome and the call stops at the first outcome that takes it over: working the roll out,
   * then each outcome worked out and added in, then the answer laid out from the lowest outcome to the highest.
   * @param {Source} source
   * @param {function(number): Source} outcomeOf
   * @param {number} mostSteps
   * @returns {Distribution}
   */
  function boundedBranch(source, outcomeOf, mostSteps) {
    // Not a function: `branch` says so in its own words.
    if (typeof outcomeOf !== 'function') return branch(source, outcomeOf);
    let steps = costOf([source], 'branch').of;
    requireSteps(steps, mostSteps, 'branch');
    let lowestOutcome = Infinity;
    let highestOutcome = -Infinity;
    return branch(source, (total) => {
      const outcome = outcomeOf(total);
      // Nothing to count: `branch` names the total the function gave nothing for.
      if (outcome === undefined || outcome === null) return outcome;
      const measure = measured(outcome, 'branch');
      steps += measure.steps + measure.width;
      requireSteps(steps, mostSteps, 'branch');
      const distribution = toDistribution(outcome, 'branch');
      lowestOutcome = Math.min(lowestOutcome, distribution.min);
      highestOutcome = Math.max(highestOutcome, distribution.max);
      // The answer holds every total between the lowest outcome and the highest, whatever lies between them.
      requireSteps(steps + highestOutcome - lowestOutcome + 1, mostSteps, 'branch');
      return distribution;
    });
  }

  /**
   * Kit.odds with a bound of its own: every name of Kit.odds, with each call that works rolls out (`of`, `add`,
   * `negate`, `highest`, `lowest`, `branch`, `chance`, `outcomes`, `mean`, `summary`, `uniform`) refused by name
   * before it starts when it would take more than `mostSteps`. The count is the one `cost` gives, so a call is
   * answered exactly as Kit.odds answers it or not begun at all. This is for a product that shows the odds of a
   * roll a player sent: one small message can otherwise hold it for seconds. Each call is held on its own, so a
   * rule that makes five calls can take five times the bound. A refused call throws an Error that carries
   * `overMostSteps` ({ call, steps, mostSteps }, frozen): that field is how a product tells this refusal from
   * every other error, and no other error has it. Kit.odds itself is `configured()` with no options, and is not
   * changed by a call.
   * @param {Object} [options]
   * @param {number} [options.mostSteps]  the most steps one call may take: a whole number from 1 to
   *   Number.MAX_SAFE_INTEGER. A million is about a hundredth of a second (5 to 23 ms measured for the largest
   *   roll of each kind of notation within it, and up to 0.1 s for a list of hundreds of tiny rolls), and the
   *   rolls a table writes by hand take far less (20d20kh10 is 39,157; `cost` says what a step is). Left out,
   *   calls are bounded only stage by stage, by LIMITS.WORK
   * @returns {Odds} the same names as Kit.odds
   * @throws when an option is unknown or out of range
   * @example
   * const odds = Kit.odds.configured({ mostSteps: 1e6 });
   * odds.chance('d20 adv+5', 'atLeast', 15)          // 0.7975, as Kit.odds gives
   * odds.add(...new Array(9).fill('20d100'))         // throws "Kit.odds.add: this call would take 141409718 steps, over mostSteps (1000000); fix: ..."
   * // and the Error's overMostSteps is { call: 'add', steps: 141409718, mostSteps: 1000000 }
   * @complexity O(1): a fixed number of names, bound once. Each bounded call then costs one `cost` more than it did.
   */
  function configured(options = {}) {
    const refuse = (message) => fail('configured', message);
    if (options === null || typeof options !== 'object' || Array.isArray(options)) refuse(`options are ${options === null ? 'null' : Array.isArray(options) ? 'a list' : typeof options}; fix: pass an object such as { mostSteps: 1000000 }, or nothing for no bound`);
    const unknownOption = Object.keys(options).find((name) => !ODDS_OPTIONS.includes(name));
    if (unknownOption !== undefined) refuse(`unknown option "${unknownOption}"; fix: the options are: ${ODDS_OPTIONS.join(', ')}`);
    if (!('mostSteps' in options)) return { ...Kit.odds };
    // An option that is named but empty is a mistake, not "no bound": a bound nobody set must not read as one that was.
    const { mostSteps } = options;
    if (!Number.isSafeInteger(mostSteps) || mostSteps < 1) refuse(`mostSteps is ${mostSteps}; fix: give a whole number of steps from 1 to ${Number.MAX_SAFE_INTEGER}, or leave it out for no bound (Kit.odds.cost says what a call would take)`);
    const held = Object.entries(STEPS_OF).map(([name, stepsOf]) => [
      name,
      (...given) => {
        requireSteps(stepsOf(...given), mostSteps, name);
        return Kit.odds[name](...given);
      },
    ]);
    return {
      ...Kit.odds,
      ...Object.fromEntries(held),
      /** Kit.odds.branch under this bound. @param {Source} source @param {function(number): Source} outcomeOf @returns {Distribution} */
      branch: (source, outcomeOf) => boundedBranch(source, outcomeOf, mostSteps),
    };
  }

  Kit.odds = { of, uniform, add, negate, highest, lowest, branch, chance, holds, outcomes, mean, summary, percent, cost, configured, COMPARISONS, LIMITS };
})();
