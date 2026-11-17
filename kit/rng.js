/**
 * Kit rng: a seedable random source. The same seed always gives the same sequence, so a roll, a level or a
 * shuffle can be shown, saved and replayed.
 *
 * Owns:  Kit.rng (next / range / int / chance / pick / weighted / shuffle / fork).
 * Does not own: unseeded helpers (Kit.math in core.js), values derived from a seed and a field name rather than
 *        a stream (Kit.seeded in seeded.js), or anything that is rolled with it (dice.js, loot.js).
 *
 * No DOM, no THREE: runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer primitives
 * @needs core
 */
(() => {
  /** 2^32: the size of the 32-bit state space, used to turn an integer state into a 0..1 fraction and back. */
  const UINT32_RANGE = 2 ** 32;
  // Constants of the mulberry32 generator (a published 32-bit mixer; do not tune).
  const MULBERRY_INCREMENT = 0x6d2b79f5;
  const MULBERRY_SHIFT_A = 15;
  const MULBERRY_SHIFT_B = 7;
  const MULBERRY_SHIFT_C = 14;
  const MULBERRY_OR_B = 61;

  const randomSeed = () => (Math.random() * UINT32_RANGE) >>> 0;
  // Unlike Kit.math.pickWeighted's default, a weight of 0 means "never" here.
  const weightOrOne = (row) => (row.weight === undefined ? 1 : row.weight);

  /**
   * @typedef {Object} Rng
   * @property {number} seed the seed in use (show it, save it, replay it)
   * @property {function(): number} next uniform number in [0, 1)
   * @property {function(number, number): number} range uniform number in [low, high)
   * @property {function(number, number): number} int uniform integer in [low, high], both included
   * @property {function(number): boolean} chance true with the given probability (0..1)
   * @property {function(Array): *} pick uniform random element
   * @property {function(Array, function(*): number=): *} weighted random row by weight (default `row.weight`, 1 when missing)
   * @property {function(Array): Array} shuffle shuffled copy
   * @property {function(): Rng} fork an independent stream derived from this one, so (say) loot rolls
   *   do not disturb level generation
   */

  /**
   * Creates a seedable random source (mulberry32): the same seed always gives the same sequence.
   * @param {number} [seed] 32-bit integer; omitted = a random one, readable back from `rng.seed`
   * @returns {Rng}
   * @complexity `next`, `range`, `int`, `chance` and `pick` are O(1); `weighted` is O(rows); `shuffle` is O(n) time and space
   * @example
   * const rng = Kit.rng(42);
   * const lootRng = rng.fork();
   * rng.int(1, 6); rng.pick(['red', 'green']); rng.weighted(ENEMIES);
   */
  Kit.rng = (seed = randomSeed()) => {
    let state = seed >>> 0;
    const next = () => {
      // mulberry32: step the state by a fixed odd increment, then scramble it with xor-shifts and
      // multiplies so consecutive states give unrelated outputs. `>>> 0` keeps values unsigned 32-bit.
      state = (state + MULBERRY_INCREMENT) >>> 0;
      let mixed = state;
      mixed = Math.imul(mixed ^ (mixed >>> MULBERRY_SHIFT_A), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> MULBERRY_SHIFT_B), mixed | MULBERRY_OR_B);
      return ((mixed ^ (mixed >>> MULBERRY_SHIFT_C)) >>> 0) / UINT32_RANGE;
    };
    const tools = Kit.math.randomTools(next);
    return {
      seed,
      next,
      range: (low, high) => low + next() * (high - low),
      int: (low, high) => Math.floor(low + next() * (high - low + 1)),
      chance: (probability) => next() < probability,
      pick: tools.pick,
      weighted: (rows, weightOf = weightOrOne) => tools.pickWeighted(rows, weightOf),
      shuffle: tools.shuffle,
      fork: () => Kit.rng((next() * UINT32_RANGE) >>> 0),
    };
  };
})();
