/**
 * Heartwood rules: a whole match as plain data, and the few calls that move it on.
 *
 * Owns:  the match (`create`), a throw (`launch`), time (`advance`, `settle`), what traits do (`EFFECTS`), scoring a
 *        round, the draft between rounds (`collect`, `pick`) and which rows a number of finished matches has opened.
 * Does not own: sliding and collisions (`Kit.pucks`), the shared offer (`Kit.draft`), numbers and rows
 *        (heartwood-data.js), input, drawing or sound.
 *
 * A round, as in curling: each side throws four beetles, one at a time, turn about. Then only the side with the beetle
 * nearest the heart scores, one drop for each of its beetles nearer than the other side's best. Whoever scores throws
 * first next round, which leaves the other side the last word.
 *
 * Phases: throw -> slide -> throw ... -> scored -> draft -> throw ... -> over
 *
 * Seats: 0 plays from the bottom of the plane (+y), 1 from the top (-y). Angles are as `Kit.slingshot` gives them: 0 is
 * straight ahead of whoever throws, positive to their right.
 *
 * Pure (no DOM, no THREE): tested by tools/test-heartwood.js, played by heartwood-bots.js.
 */
(() => {
  const { TUNING, BEETLE, TRAITS, STUMPS } = window.HEARTWOOD;
  const { pucks, draft } = Kit;
  const SEATS = [0, 1];
  const otherSeat = (seat) => 1 - seat;
  /** Keeps the seeds of neighbouring rounds far apart. */
  const ROUND_SEED_STEP = 7919;
  /** A beetle left lying on another is nudged clear at this speed, units / s. */
  const NUDGE_SPEED = 0.9;
  /** Fast enough to count as moving for one more step, so a beetle stopped by a rule still raises its `rest`. */
  const BARELY_MOVING = 0.01;
  /** The most a Roller's weight can grow. */
  const HEAVIEST_ROLL = 3;
  /** The small beetle a Brood leaves. */
  const YOUNG = { radius: 0.3, mass: 0.35 };

  /** The rows open after a number of finished matches. @param {Object[]} rows @param {number} played @returns {Object[]} */
  const openRows = (rows, played) => rows.filter((row) => row.since <= played);

  /**
   * What finishing one more match opens.
   * @param {number} played matches finished before it
   * @returns {Object[]} trait and stump rows
   */
  const opensAfter = (played) => [...TRAITS, ...STUMPS].filter((row) => row.since === played + 1);

  const traitsWith = (disc, effect) => disc.traits.map((id) => TRAITS.byId(id)).find((row) => row.effect === effect);

  /**
   * A beetle's numbers with its traits applied.
   * @param {string[]} traits
   * @returns {{radius: number, mass: number, grip: number, bounce: number, power: number, worth: number}}
   */
  const statsOf = (traits) => {
    const mods = Kit.stats.merge(traits.map((id) => TRAITS.byId(id).mods || {}));
    const withTraits = (name) => (mods[name] ? (BEETLE[name] + mods[name].add) * mods[name].mul : BEETLE[name]);
    return { radius: withTraits('radius'), mass: withTraits('mass'), grip: withTraits('grip'), bounce: withTraits('bounce'), power: withTraits('power'), worth: withTraits('worth') };
  };

  /**
   * Where a beetle waits before its throw.
   * @param {number} seat
   * @param {number} perch how far round the rim it has walked, radians, positive to its own right
   * @returns {{x: number, y: number}}
   */
  const perchPoint = (seat, perch) => {
    const side = seat === 0 ? 1 : -1;
    return { x: side * Math.sin(perch) * TUNING.perchRadius, y: side * Math.cos(perch) * TUNING.perchRadius };
  };

  /** The unit direction of an aim. @returns {{x: number, y: number}} */
  const aimDirection = (seat, angle) => {
    const side = seat === 0 ? 1 : -1;
    return { x: side * Math.sin(angle), y: -side * Math.cos(angle) };
  };

  const tableFor = (stump) =>
    pucks.table({ radius: TUNING.stumpRadius, friction: TUNING.friction, patches: (stump.patches || []).map((patch) => ({ ...patch })), pegs: stump.pegs || [], holes: stump.holes || [] });
  const allBeetles = () => Array.from({ length: TUNING.beetlesEach }, (_unused, index) => index);

  /**
   * @typedef {Object} Match
   * @property {number} seed
   * @property {number} played matches this pair had finished before it (decides which rows are open)
   * @property {number} round from 1
   * @property {'throw'|'slide'|'scored'|'draft'|'over'} phase
   * @property {[number, number]} scores
   * @property {Array<Array<{traits: string[]}>>} teams by seat, then beetle
   * @property {number[][]} left beetles not yet thrown this round, by seat
   * @property {number} turn the seat to throw
   * @property {string} stumpId
   * @property {Object} table a `PuckTable`; each disc also carries `seat`, `beetle`, `traits`, `worth`
   * @property {?string} thrown id of the disc on its way
   * @property {number} stamina seconds of scurrying left to it
   * @property {?{seat: ?number, points: number, counted: string[], reach: number}} result the round just scored
   * @property {?Object} draft a `Kit.draft` between rounds
   */

  /**
   * Starts a match.
   * @param {{seed: number, played?: number}} options
   * @returns {Match} plain data: it can be saved as JSON and taken up again
   * @example const match = HEARTWOOD.rules.create({ seed: 7, played: 3 });
   */
  const create = ({ seed, played = 0 }) => {
    const first = seed % SEATS.length;
    const stump = STUMPS[0];
    return {
      seed,
      played,
      round: 1,
      phase: 'throw',
      scores: [0, 0],
      teams: SEATS.map(() => allBeetles().map(() => ({ traits: [] }))),
      left: SEATS.map(allBeetles),
      turn: first,
      stumpId: stump.id,
      table: tableFor(stump),
      thrown: null,
      stamina: 0,
      result: null,
      draft: null,
    };
  };

  /**
   * The disc a throw would set moving. The aim line uses it too, so what is drawn is what will happen.
   * @param {Match} match
   * @param {{beetle: number, perch: number, angle: number, pull: number}} aim `pull` 0..1
   * @returns {Object} a `Disc`
   */
  const discFor = (match, { beetle, perch, angle, pull }) => {
    const seat = match.turn;
    const { traits } = match.teams[seat][beetle];
    const { power, ...body } = statsOf(traits);
    const speed = Kit.math.lerp(TUNING.slowest, TUNING.fastest, Kit.math.clamp(pull)) * power;
    const heading = aimDirection(seat, Kit.math.clamp(angle, -TUNING.widestAim, TUNING.widestAim));
    const at = perchPoint(seat, Kit.math.clamp(perch, -TUNING.perchReach, TUNING.perchReach));
    return pucks.disc({
      ...body,
      ...at,
      id: `${seat}-${beetle}`,
      seat,
      beetle,
      traits: [...traits],
      vx: heading.x * speed,
      vy: heading.y * speed,
      heading,
      hop: traits.includes('winged') ? 'ready' : null,
      baseMass: body.mass,
      rolled: 0,
    });
  };

  /**
   * Throws a beetle.
   * @param {Match} match changed in place
   * @param {{beetle: number, perch: number, angle: number, pull: number}} aim
   * @returns {Object} the disc now moving
   * @throws {Error} when it is not time to throw, or that beetle is spent
   */
  const launch = (match, aim) => {
    if (match.phase !== 'throw') throw new Error(`heartwood launch: the match is in phase "${match.phase}", not "throw".`);
    if (!match.left[match.turn].includes(aim.beetle)) throw new Error(`heartwood launch: beetle ${aim.beetle} was already thrown this round.`);
    const disc = discFor(match, aim);
    match.table.discs.push(disc);
    match.left[match.turn] = match.left[match.turn].filter((beetle) => beetle !== aim.beetle);
    Object.assign(match, { phase: 'slide', thrown: disc.id, stamina: TUNING.scurrySeconds });
    return disc;
  };

  /** Adds a push away from (or, when negative, toward) a point. */
  const pushFrom = (disc, from, speed) => {
    const gap = Math.hypot(disc.x - from.x, disc.y - from.y) || 1;
    disc.vx += ((disc.x - from.x) / gap) * speed;
    disc.vy += ((disc.y - from.y) / gap) * speed;
  };

  /**
   * What traits do, by the event of the thrown beetle that sets them off. Each gets (match, disc, trait row).
   * `rest` effects happen once, where the throw ends; they may set other beetles moving.
   */
  const EFFECTS = {
    hit: {
      plant: (_match, disc) => Object.assign(disc, { vx: disc.heading.x * BARELY_MOVING, vy: disc.heading.y * BARELY_MOVING }),
    },
    rest: {
      digIn: (_match, disc, { amount }) => (disc.mass *= amount),
      gather: (_match, disc) => (disc.mass = disc.baseMass),
      burst: ({ table }, disc, { amount, reach }) =>
        table.discs.filter((other) => other !== disc && Math.hypot(other.x - disc.x, other.y - disc.y) < reach).forEach((other) => pushFrom(other, disc, amount / Math.sqrt(other.mass))),
      puddle: ({ table }, disc, { amount, reach }) => table.patches.push({ x: disc.x, y: disc.y, radius: reach, grip: amount, kind: 'syrup' }),
      hatch: ({ table }, disc) => {
        const behind = disc.radius + YOUNG.radius;
        table.discs.push(
          pucks.disc({
            ...BEETLE,
            ...YOUNG,
            id: `${disc.id}-young`,
            seat: disc.seat,
            beetle: disc.beetle,
            traits: [],
            heading: disc.heading,
            baseMass: YOUNG.mass,
            x: disc.x - disc.heading.x * behind,
            y: disc.y - disc.heading.y * behind,
          })
        );
      },
      call: ({ table }, disc, { amount }) =>
        table.discs
          .filter((other) => other !== disc && other.seat === disc.seat)
          // Never past the heart: a beetle already on it stays.
          .forEach((other) => pushFrom(other, { x: 0, y: 0 }, -pucks.speedFor(Math.min(amount, Math.hypot(other.x, other.y)), TUNING.friction * other.grip))),
    },
  };

  /** Runs the thrown beetle's effects for an event. */
  const triggerEffects = (match, type, disc) =>
    disc.traits
      .map((id) => TRAITS.byId(id))
      .filter((row) => EFFECTS[type][row.effect])
      .forEach((row) => EFFECTS[type][row.effect](match, disc, row));

  /**
   * The physics hooks that make beetles more than discs. Everything here runs per physics step, never per frame.
   * @param {Match} match
   * @param {{isScurrying?: boolean, onEvent?: function(Object): void}} [options]
   */
  const hooksFor = (match, { isScurrying = false, onEvent } = {}) => ({
    force(disc) {
      const speed = Math.hypot(disc.vx, disc.vy) || 1;
      disc.heading = { x: disc.vx / speed, y: disc.vy / speed };
      if (disc.id !== match.thrown || disc.isDone) return null;
      const gather = traitsWith(disc, 'gather');
      if (gather) {
        disc.rolled += speed * pucks.STEP_SECONDS;
        disc.mass = disc.baseMass * Math.min(HEAVIEST_ROLL, 1 + disc.rolled * gather.amount);
      }
      const push = { x: 0, y: 0 };
      if (isScurrying && match.stamina > 0) {
        match.stamina = Math.max(0, match.stamina - pucks.STEP_SECONDS);
        push.x += disc.heading.x * TUNING.friction * TUNING.scurryEase * disc.grip;
        push.y += disc.heading.y * TUNING.friction * TUNING.scurryEase * disc.grip;
      }
      const home = traitsWith(disc, 'home');
      if (home) {
        const gap = Math.hypot(disc.x, disc.y) || 1;
        push.x -= (disc.x / gap) * home.amount;
        push.y -= (disc.y / gap) * home.amount;
      }
      return push;
    },
    meets(first, second) {
      const flyer = [first, second].find((disc) => disc.hop);
      if (!flyer) return true;
      const under = flyer === first ? second : first;
      if (flyer.hop === 'ready') flyer.hop = under.id;
      return flyer.hop !== under.id;
    },
    onEvent(event) {
      const { type, disc, other } = event;
      const thrown = [disc, other].find((each) => each && each.id === match.thrown && !each.isDone);
      if (thrown && type === 'hit') triggerEffects(match, 'hit', thrown);
      if (thrown && type === 'rest') {
        thrown.isDone = true;
        const lyingOn = thrown.hop && match.table.discs.find((each) => each !== thrown && Math.hypot(each.x - thrown.x, each.y - thrown.y) < each.radius + thrown.radius);
        thrown.hop = null;
        if (lyingOn) pushFrom(lyingOn, thrown, NUDGE_SPEED);
        triggerEffects(match, 'rest', thrown);
      }
      if (onEvent) onEvent(event);
    },
  });

  const distanceToHeart = (disc) => Math.hypot(disc.x, disc.y);

  /**
   * Who would score if the round ended now.
   * @param {Object[]} discs
   * @returns {{seat: ?number, points: number, counted: string[], reach: number}} `counted`: ids of the scoring beetles,
   *   nearest first; `reach`: how far out they could count (the other side's best, or the heart's edge); `seat` null when
   *   nobody touches the heart
   * @complexity O(n log n) time, O(n) space, n beetles on the stump
   */
  const standing = (discs) => {
    const touching = discs.filter((disc) => distanceToHeart(disc) < TUNING.heartRadius + disc.radius).sort((first, second) => distanceToHeart(first) - distanceToHeart(second));
    if (!touching.length) return { seat: null, points: 0, counted: [], reach: TUNING.heartRadius };
    const { seat } = touching[0];
    const rivalIndex = touching.findIndex((disc) => disc.seat !== seat);
    const counted = rivalIndex === -1 ? touching : touching.slice(0, rivalIndex);
    return {
      seat,
      points: counted.reduce((sum, disc) => sum + disc.worth, 0),
      counted: counted.map((disc) => disc.id),
      reach: rivalIndex === -1 ? TUNING.heartRadius : distanceToHeart(touching[rivalIndex]),
    };
  };

  /** Ends a throw once everything is still: the other side throws, or the round is scored. */
  const finishThrow = (match) => {
    match.thrown = null;
    const next = otherSeat(match.turn);
    if (match.left[next].length) return Object.assign(match, { phase: 'throw', turn: next });
    const result = standing(match.table.discs);
    if (result.seat !== null) match.scores[result.seat] += result.points;
    return Object.assign(match, { phase: 'scored', result });
  };

  /**
   * Moves a match on by a frame. Only the slide takes time; other phases wait for a call.
   * @param {Match} match changed in place
   * @param {number} seconds
   * @param {{isScurrying?: boolean, onEvent?: function(Object): void}} [options] `isScurrying`: is the thrower urging the
   *   beetle on? `onEvent` hears every `Kit.pucks` event
   * @returns {Match}
   */
  const advance = (match, seconds, options) => {
    if (match.phase !== 'slide') return match;
    return pucks.advance(match.table, seconds, hooksFor(match, options)) ? match : finishThrow(match);
  };

  /** Plays a throw out at once: for bots and tests. @param {Match} match @param {Object} [options] as for `advance` @returns {Match} */
  const settle = (match, options) => {
    pucks.settle(match.table, hooksFor(match, options));
    return finishThrow(match);
  };

  /** The path a throw would take up to its first contact, for the aim line. @returns {Array<{x: number, y: number}>} */
  const trace = (match, aim) => {
    const ghost = discFor(match, aim);
    return pucks.trace(match.table, ghost, hooksFor({ ...match, thrown: ghost.id, stamina: 0 })).points;
  };

  /** Seat of the winner, or null while the match goes on. */
  const winnerOf = ({ scores, round }) => {
    const leader = scores[0] === scores[1] ? null : Number(scores[1] > scores[0]);
    return leader !== null && (scores[leader] >= TUNING.targetScore || round >= TUNING.mostRounds) ? leader : null;
  };

  /** Can this beetle grow this trait? */
  const canGrow = (match, seat, beetle, traitId) => {
    const { traits } = match.teams[seat][beetle];
    return traits.length < TUNING.traitsEach && !traits.includes(traitId);
  };
  const hasRoom = (match, seat) => match.teams[seat].some(({ traits }) => traits.length < TUNING.traitsEach);
  const rngFor = (match) => Kit.rng(match.seed + match.round * ROUND_SEED_STEP);

  /** Sets up the next round on another stump. */
  const nextRound = (match) => {
    const stumps = openRows(STUMPS, match.played).filter((row) => row.id !== match.stumpId);
    const stump = rngFor(match).fork().pick(stumps);
    // The scorer throws first, so whoever fell behind has the last throw; after a blank round the order swaps.
    const first = match.result.seat === null ? match.turn : match.result.seat;
    return Object.assign(match, { round: match.round + 1, phase: 'throw', turn: first, left: SEATS.map(allBeetles), stumpId: stump.id, table: tableFor(stump), result: null, draft: null });
  };

  /**
   * Moves on from a scored round: to the end of the match, the draft, or the next round when both teams are full grown.
   * @param {Match} match changed in place
   * @returns {Match}
   */
  const collect = (match) => {
    if (match.phase !== 'scored') throw new Error(`heartwood collect: the match is in phase "${match.phase}", not "scored".`);
    if (winnerOf(match) !== null) return Object.assign(match, { phase: 'over' });
    const behind = match.result.seat === null ? match.turn : otherSeat(match.result.seat);
    const order = [behind, otherSeat(behind)].filter((seat) => hasRoom(match, seat));
    if (!order.length) return nextRound(match);
    return Object.assign(match, { phase: 'draft', draft: draft.deal(openRows(TRAITS, match.played), { order, rng: rngFor(match) }) });
  };

  /**
   * The current picker takes a trait and grows it on a beetle. The last pick starts the next round.
   * @param {Match} match changed in place
   * @param {string} traitId
   * @param {number} beetle
   * @returns {Match}
   * @throws {Error} when that beetle cannot grow it
   */
  const pick = (match, traitId, beetle) => {
    const seat = draft.picker(match.draft);
    if (!canGrow(match, seat, beetle, traitId)) throw new Error(`heartwood pick: beetle ${beetle} cannot grow "${traitId}" (two traits at most, each once).`);
    match.draft = draft.take(match.draft, traitId);
    match.teams[seat][beetle].traits.push(traitId);
    return draft.isDone(match.draft) ? nextRound(match) : match;
  };

  window.HEARTWOOD.rules = {
    create,
    statsOf,
    perchPoint,
    aimDirection,
    launch,
    advance,
    settle,
    trace,
    standing,
    collect,
    pick,
    canGrow,
    winnerOf,
    openRows,
    opensAfter,
    copy: (match) => JSON.parse(JSON.stringify(match)),
  };
})();
