/**
 * Heartwood bots: play whole matches without a page, to check pacing and balance.
 *
 * Owns:  a thrower that looks one throw ahead with an unsteady hand (`chooseThrow`), a drafter, `playMatch`, and the
 *        `progression` handle tools/sim.js drives (what each finished match opens).
 * Does not own: the rules it plays by. It is never an opponent: the game is for two people.
 *
 * Pure (no DOM, no THREE).
 */
(() => {
  const { TUNING, TRAITS, STUMPS, rules } = window.HEARTWOOD;

  const BOT = {
    /** Throws imagined before one is made. */
    candidates: 14,
    /** The unsteadiness of its hand: spread of aim, radians, and of pull. */
    aimError: 0.05,
    pullError: 0.045,
    /** How much a beetle's distance to the heart matters when no drops change hands. */
    closeness: 0.12,
  };
  /** Seconds two people take, estimated: to aim and watch one throw, and to draft between rounds. */
  const PACE = { throwSeconds: 9, roundSeconds: 22 };

  /** How good a position is for a seat: drops it would score, less the other side's, and a little for being near. */
  const judge = (match, seat) => {
    const { seat: leader, points } = rules.standing(match.table.discs);
    const drops = leader === null ? 0 : leader === seat ? points : -points;
    const nearness = match.table.discs.reduce((sum, disc) => sum + (disc.seat === seat ? 1 : -1) * Math.max(0, TUNING.stumpRadius - Math.hypot(disc.x, disc.y)), 0);
    return drops + nearness * BOT.closeness;
  };

  /** The angle from a perch to a point, as the thrower sees it. */
  const angleTo = (seat, perch, target) => {
    const from = rules.perchPoint(seat, perch);
    const side = seat === 0 ? 1 : -1;
    return Math.atan2(side * (target.x - from.x), -side * (target.y - from.y));
  };

  /** A throw worth imagining: at the heart, or at a rival's beetle. */
  const imagine = (match, rng) => {
    const seat = match.turn;
    const perch = rng.range(-TUNING.perchReach, TUNING.perchReach);
    const rivals = match.table.discs.filter((disc) => disc.seat !== seat);
    const isStrike = rivals.length > 0 && rng.chance(0.4);
    const target = isStrike ? rng.pick(rivals) : { x: rng.range(-0.8, 0.8), y: rng.range(-0.8, 0.8) };
    return { beetle: rng.pick(match.left[seat]), perch, angle: angleTo(seat, perch, target), pull: isStrike ? rng.range(0.55, 1) : rng.range(0.32, 0.62) };
  };

  /**
   * Picks the best of a few imagined throws.
   * @param {Object} match not changed
   * @param {Object} rng a `Kit.rng`
   * @returns {{beetle: number, perch: number, angle: number, pull: number}}
   * @complexity O(candidates) simulated throws
   */
  const chooseThrow = (match, rng) => {
    const seat = match.turn;
    const rated = Array.from({ length: BOT.candidates }, () => {
      const aim = imagine(match, rng);
      const ahead = rules.copy(match);
      rules.launch(ahead, aim);
      return { aim, value: judge(rules.settle(ahead), seat) };
    });
    return rated.reduce((best, each) => (each.value > best.value ? each : best)).aim;
  };

  const wobble = (aim, rng) => ({ ...aim, angle: aim.angle + rng.range(-BOT.aimError, BOT.aimError), pull: aim.pull + rng.range(-BOT.pullError, BOT.pullError) });

  /** Drafts at random among what a team can grow. */
  const choosePick = (match, rng) => {
    const seat = Kit.draft.picker(match.draft);
    const options = match.draft.offer
      .flatMap((traitId) => match.teams[seat].map((_team, beetle) => ({ traitId, beetle })))
      .filter(({ traitId, beetle }) => rules.canGrow(match, seat, beetle, traitId));
    return rng.pick(options);
  };

  /** What a bot does in each phase that waits for a player. */
  const MOVES = {
    throw: (match, rng) => {
      rules.launch(match, wobble(chooseThrow(match, rng), rng));
      rules.settle(match);
    },
    scored: (match) => rules.collect(match),
    draft: (match, rng) => {
      const { traitId, beetle } = choosePick(match, rng);
      rules.pick(match, traitId, beetle);
    },
  };

  /**
   * Plays a match to its end.
   * @param {{seed: number, played?: number, prepare?: function(Object): void, onRound?: function(Object): void}} options
   *   `prepare` may change the new match (give one side a trait, to measure it); `onRound` sees each round as it is scored
   * @returns {{match: Object, winner: number, throws: number, seconds: number}} `seconds`: how long two people would take
   * @example HEARTWOOD.bots.playMatch({ seed: 3 }).winner
   */
  const playMatch = ({ seed, played = 0, prepare, onRound }) => {
    const rng = Kit.rng(seed);
    const match = rules.create({ seed, played });
    if (prepare) prepare(match);
    let throws = 0;
    while (match.phase !== 'over') {
      if (match.phase === 'throw') throws += 1;
      if (match.phase === 'scored' && onRound) onRound(match);
      MOVES[match.phase](match, rng);
    }
    return { match, winner: rules.winnerOf(match), throws, seconds: throws * PACE.throwSeconds + match.round * PACE.roundSeconds };
  };

  /** The long arc as tools/sim.js plays it: finishing matches opens traits and stumps. */
  const progression = {
    createState: () => ({ played: 0 }),
    actions: () => [{ id: 'match', kind: 'play', label: 'Play a match' }],
    apply({ played }, _action, random) {
      const { seconds } = playMatch({ seed: Math.floor(random() * 1e9), played });
      return { seconds, state: { played: played + 1 }, unlocked: rules.opensAfter(played).map((row) => row.id) };
    },
    summary: ({ played }) => {
      const rows = [...TRAITS, ...STUMPS];
      const owned = rules.openRows(rows, played).length;
      return { currency: played, owned, remaining: rows.length - owned };
    },
  };

  window.HEARTWOOD.bots = { chooseThrow, playMatch, progression };
})();
