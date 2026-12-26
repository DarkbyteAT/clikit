/**
 * Kit pucks: flat discs that slide, rub to a stop and shove each other, seen from above: curling stones, shuffleboard
 * weights, crokinole buttons, air-hockey pucks, coins on a table.
 *
 * Owns:  `Kit.pucks.table` (discs on a surface, as plain data), the fixed step (`step`, `advance`, `settle`): sliding
 *        friction, patches that change it, disc-to-disc and disc-to-peg collisions, holes and the edge; the events
 *        those raise; `trace` (where a flick would go), `speedFor` (how hard to flick to travel a distance).
 * Does not own: whose turn it is, scoring, the aim gesture (`Kit.slingshot`), special powers (a game adds them through
 *        the `force` and `meets` hooks and by answering events) or drawing.
 *
 * Friction is sliding friction: a constant deceleration, whatever the speed, so a disc glides and then stops dead,
 * and the distance it covers grows with the square of its speed. That square is what makes weight a skill.
 *
 * Conventions: world units and seconds on a flat plane, origin at the centre of the surface. A table is plain data
 * that the step changes in place: `JSON.parse(JSON.stringify(table))` is a copy, a save and a replay.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 */
(() => {
  /** Seconds per step. At 120 Hz a disc moving at 11 units / s covers 0.09 units a step, far less than its radius. */
  const STEP_SECONDS = 1 / 120;
  /** The most steps one `advance` runs, so a stalled page slows down instead of leaping. */
  const MOST_STEPS_PER_ADVANCE = 12;
  /** `settle` gives up after this many simulated seconds: a hook that never lets a disc rest must not hang the page. */
  const MOST_SETTLE_SECONDS = 30;
  /** Share of an overlap removed per step: all of it at once makes a packed group jitter. */
  const OVERLAP_CORRECTION = 0.6;
  /** Contacts closing slower than this, units / s, raise no event: a resting group touches every step. */
  const QUIET_CONTACT_SPEED = 0.15;
  /** Points closer than this in a traced path add nothing a player can see, units. */
  const TRACE_SPACING = 0.12;

  /**
   * @typedef {Object} Disc
   * @property {string|number} id unique on its table
   * @property {number} x
   * @property {number} y
   * @property {number} vx units / s
   * @property {number} vy units / s
   * @property {number} radius units
   * @property {number} mass relative weight (only ratios matter)
   * @property {number} grip multiplies the surface's friction: below 1 glides, above 1 drags
   * @property {number} bounce 0 (thuds) .. 1 (springs); above 1 a contact adds energy
   */

  /**
   * @typedef {Object} Spot a round feature of the surface
   * @property {number} x
   * @property {number} y
   * @property {number} radius
   * @property {number} [grip] patches: multiplies friction while a disc's centre is on it
   * @property {number} [bounce] pegs: 0..1
   */

  /**
   * @typedef {Object} PuckTable
   * @property {number} radius the surface is round; a disc whose centre passes this distance from the middle is lost
   * @property {number} friction deceleration of a disc of grip 1, units / s^2
   * @property {Spot[]} patches rough or slick ground
   * @property {Spot[]} pegs fixed round posts
   * @property {Spot[]} holes a disc whose centre enters one is lost
   * @property {Disc[]} discs everything still on the surface
   * @property {number} owed seconds not yet simulated (less than a step)
   */

  /**
   * @typedef {Object} PuckEvent
   * @property {'hit'|'peg'|'lost'|'rest'} type two discs met; a disc met a peg; a disc left the surface; a moving disc stopped
   * @property {Disc} disc the disc it happened to (of a `hit`, the faster one)
   * @property {Disc} [other] the other disc of a `hit`
   * @property {number} [speed] closing speed of a contact, units / s
   * @property {number} [x] where a contact happened
   * @property {number} [y]
   * @property {'edge'|'hole'} [cause] how a disc was lost
   */

  /**
   * @typedef {Object} PuckHooks
   * @property {function(PuckEvent): void} [onEvent] told of every event, in order, after the step's motion
   * @property {function(Disc, PuckTable): (?{x: number, y: number})} [force] an extra acceleration on a moving disc
   * @property {function(Disc, Disc): boolean} [meets] false lets two discs pass through each other
   */

  const DISC_DEFAULTS = Object.freeze({ x: 0, y: 0, vx: 0, vy: 0, radius: 0.5, mass: 1, grip: 1, bounce: 0.8 });
  const TABLE_DEFAULTS = Object.freeze({ radius: 5, friction: 5 });

  const speedOf = (disc) => Math.hypot(disc.vx, disc.vy);
  /**
   * Is a disc moving?
   * @param {Disc} disc
   * @returns {boolean}
   */
  const isMoving = (disc) => disc.vx !== 0 || disc.vy !== 0;
  const isWithin = (spot, disc) => Math.hypot(disc.x - spot.x, disc.y - spot.y) < spot.radius;

  /**
   * A disc with every field filled in.
   * @param {Partial<Disc> & {id: (string|number)}} fields any extra fields are kept, so a game can hang its own data on a disc
   * @returns {Disc}
   * @throws {Error} when the id is missing, or radius or mass is not above 0
   * @example Kit.pucks.disc({ id: 'red-1', x: 0, y: 4, mass: 1.5 })
   */
  const disc = (fields) => {
    const made = { ...DISC_DEFAULTS, ...fields };
    if (made.id === undefined) throw new Error("Kit.pucks.disc: a disc needs an id, e.g. Kit.pucks.disc({ id: 'red-1', x: 0, y: 4 }).");
    if (!(made.radius > 0) || !(made.mass > 0)) throw new Error(`Kit.pucks.disc: disc "${made.id}" has radius ${made.radius} and mass ${made.mass}; both must be above 0.`);
    return made;
  };

  /**
   * A surface with nothing moving on it.
   * @param {Partial<PuckTable>} [fields]
   * @returns {PuckTable}
   * @complexity O(discs) time and space
   * @example const table = Kit.pucks.table({ radius: 5, pegs: [{ x: 2, y: 0, radius: 0.3 }] });
   */
  const table = ({ discs = [], patches = [], pegs = [], holes = [], ...fields } = {}) => ({ ...TABLE_DEFAULTS, ...fields, patches, pegs, holes, discs: discs.map(disc), owed: 0 });

  /** What friction is multiplied by where a disc stands: every patch under its centre counts. */
  const gripAt = (surface, moving) => surface.patches.reduce((grip, patch) => (isWithin(patch, moving) ? grip * patch.grip : grip), moving.grip);

  /** Moves one disc by a step: extra force, then friction (which can stop it but never turn it round), then travel. */
  const slide = (surface, moving, force) => {
    const push = force ? force(moving, surface) : null;
    if (push) {
      moving.vx += push.x * STEP_SECONDS;
      moving.vy += push.y * STEP_SECONDS;
    }
    const speed = speedOf(moving);
    const slowed = Math.max(0, speed - surface.friction * gripAt(surface, moving) * STEP_SECONDS);
    const keep = speed > 0 ? slowed / speed : 0;
    moving.vx *= keep;
    moving.vy *= keep;
    moving.x += moving.vx * STEP_SECONDS;
    moving.y += moving.vy * STEP_SECONDS;
  };

  /**
   * Resolves one contact between a disc and another body (a disc, or a peg of infinite mass): pushes them apart and
   * exchanges momentum along the line between their centres.
   * @returns {number} the closing speed, 0 when they do not touch or are already parting
   */
  const collide = (first, second, bounce, secondInverseMass) => {
    const gapX = second.x - first.x;
    const gapY = second.y - first.y;
    const distance = Math.hypot(gapX, gapY);
    const overlap = first.radius + second.radius - distance;
    if (overlap <= 0) return 0;
    // Two centres in exactly the same place have no line between them; any direction parts them.
    const normalX = distance > 0 ? gapX / distance : 1;
    const normalY = distance > 0 ? gapY / distance : 0;
    const firstInverseMass = 1 / first.mass;
    const totalInverseMass = firstInverseMass + secondInverseMass;
    const correction = (overlap * OVERLAP_CORRECTION) / totalInverseMass;
    first.x -= normalX * correction * firstInverseMass;
    first.y -= normalY * correction * firstInverseMass;
    if (secondInverseMass > 0) {
      second.x += normalX * correction * secondInverseMass;
      second.y += normalY * correction * secondInverseMass;
    }
    const closing = (first.vx - (second.vx || 0)) * normalX + (first.vy - (second.vy || 0)) * normalY;
    if (closing <= 0) return 0;
    const impulse = ((1 + bounce) * closing) / totalInverseMass;
    first.vx -= normalX * impulse * firstInverseMass;
    first.vy -= normalY * impulse * firstInverseMass;
    if (secondInverseMass > 0) {
      second.vx += normalX * impulse * secondInverseMass;
      second.vy += normalY * impulse * secondInverseMass;
    }
    return closing;
  };

  /** The point where two touching bodies meet, on the first one's rim. */
  const contactPoint = (first, second) => {
    const distance = Math.hypot(second.x - first.x, second.y - first.y) || 1;
    return { x: first.x + ((second.x - first.x) / distance) * first.radius, y: first.y + ((second.y - first.y) / distance) * first.radius };
  };

  /** All contacts of one step. Two still discs are skipped unless they overlap: a spawned disc must still be pushed out. */
  const resolveContacts = (surface, meets, raise) => {
    const { discs, pegs } = surface;
    // Index loops: every pair once, 120 times a second, with nothing allocated for the pairs that do not touch.
    for (let firstIndex = 0; firstIndex < discs.length; firstIndex++) {
      const first = discs[firstIndex];
      for (let secondIndex = firstIndex + 1; secondIndex < discs.length; secondIndex++) {
        const second = discs[secondIndex];
        const reach = first.radius + second.radius;
        if (Math.abs(second.x - first.x) >= reach || Math.abs(second.y - first.y) >= reach) continue;
        if (meets && !meets(first, second)) continue;
        const isFirstFaster = speedOf(first) >= speedOf(second);
        // The springier of the two decides, so one springy disc feels springy whatever it meets.
        const speed = collide(first, second, Math.max(first.bounce, second.bounce), 1 / second.mass);
        if (speed > QUIET_CONTACT_SPEED) raise({ type: 'hit', disc: isFirstFaster ? first : second, other: isFirstFaster ? second : first, speed, ...contactPoint(first, second) });
      }
      for (let pegIndex = 0; pegIndex < pegs.length; pegIndex++) {
        const peg = pegs[pegIndex];
        const speed = collide(first, peg, peg.bounce === undefined ? first.bounce : peg.bounce, 0);
        if (speed > QUIET_CONTACT_SPEED) raise({ type: 'peg', disc: first, speed, ...contactPoint(first, peg) });
      }
    }
  };

  /** How a disc has left the surface, or null while it is still on it. */
  const lossOf = (surface, candidate) => {
    if (Math.hypot(candidate.x, candidate.y) > surface.radius) return 'edge';
    return surface.holes.some((hole) => isWithin(hole, candidate)) ? 'hole' : null;
  };

  /**
   * Runs one fixed step of 1/120 s, changing the table in place.
   * @param {PuckTable} surface
   * @param {PuckHooks} [hooks]
   * @returns {boolean} is anything still moving?
   * @complexity O(discs^2 + discs x (pegs + patches + holes)) time; made for a few dozen discs at most
   */
  const step = (surface, { onEvent, force, meets } = {}) => {
    const events = [];
    const raise = (event) => events.push(event);
    const wasMoving = surface.discs.filter(isMoving);
    wasMoving.forEach((moving) => slide(surface, moving, force));
    resolveContacts(surface, meets, raise);
    surface.discs = surface.discs.filter((candidate) => {
      const cause = lossOf(surface, candidate);
      if (cause) raise({ type: 'lost', disc: candidate, cause });
      return !cause;
    });
    wasMoving.filter((moved) => !isMoving(moved) && surface.discs.includes(moved)).forEach((stopped) => raise({ type: 'rest', disc: stopped }));
    // Told last, so a listener may add, remove or push discs without disturbing the step it hears about.
    if (onEvent) events.forEach(onEvent);
    return surface.discs.some(isMoving);
  };

  /**
   * Runs as many fixed steps as fit in a frame, carrying the remainder over, so play is the same at any frame rate.
   * @param {PuckTable} surface
   * @param {number} seconds of game time since the last call
   * @param {PuckHooks} [hooks]
   * @returns {boolean} is anything still moving?
   * @complexity one `step` per 1/120 s, at most 12
   * @example update(dt) { isSliding = Kit.pucks.advance(table, dt, { onEvent: playSound }); }
   */
  const advance = (surface, seconds, hooks) => {
    surface.owed += seconds;
    const steps = Math.min(MOST_STEPS_PER_ADVANCE, Math.floor(surface.owed / STEP_SECONDS));
    surface.owed = steps === MOST_STEPS_PER_ADVANCE ? 0 : surface.owed - steps * STEP_SECONDS;
    Array.from({ length: steps }).forEach(() => step(surface, hooks));
    return surface.discs.some(isMoving);
  };

  /**
   * Runs until everything is still: what a bot, a test or a replay needs.
   * @param {PuckTable} surface changed in place; pass a `copy` to look ahead
   * @param {PuckHooks} [hooks]
   * @returns {number} simulated seconds it took (30 when it never settled)
   * @complexity one `step` per 1/120 s simulated
   */
  const settle = (surface, hooks) => {
    const mostSteps = MOST_SETTLE_SECONDS / STEP_SECONDS;
    let steps = 0;
    while (steps < mostSteps && surface.discs.some(isMoving)) {
      step(surface, hooks);
      steps += 1;
    }
    return steps * STEP_SECONDS;
  };

  /**
   * An independent copy of a table, to look ahead on.
   * @param {PuckTable} surface
   * @returns {PuckTable} its discs and patches are copies too; pegs and holes, which never change, are shared
   * @complexity O(discs + patches) time and space
   */
  const copy = (surface) => ({ ...surface, patches: surface.patches.map((patch) => ({ ...patch })), discs: surface.discs.map((each) => ({ ...each })) });

  /**
   * The speed that carries a disc a distance over plain ground before it stops.
   * @param {number} distance units
   * @param {number} [friction=5] the table's friction times the disc's grip
   * @returns {number} units / s
   * @example Kit.pucks.speedFor(4, table.friction) // 6.32
   */
  const speedFor = (distance, friction = TABLE_DEFAULTS.friction) => Math.sqrt(2 * friction * Math.max(0, distance));

  /**
   * Where a disc would travel, up to the first thing it meets: for an aim line or a bot.
   * @param {PuckTable} surface not changed
   * @param {Disc} moving the disc with the velocity it would be given; it need not be on the table
   * @param {PuckHooks} [hooks] `force` and `meets` as in play
   * @returns {{points: Array<{x: number, y: number}>, end: 'rest'|'hit'|'peg'|'lost'}} the path and what ended it
   * @complexity one `step` per 1/120 s of travel
   */
  const trace = (surface, moving, { force, meets } = {}) => {
    const ghost = { ...moving };
    const ahead = copy(surface);
    ahead.discs = [...ahead.discs.filter((each) => each.id !== ghost.id), ghost];
    const points = [{ x: ghost.x, y: ghost.y }];
    let end = null;
    const onEvent = (event) => {
      if (!end && (event.disc === ghost || event.other === ghost)) end = event.type;
    };
    const mostSteps = MOST_SETTLE_SECONDS / STEP_SECONDS;
    for (let steps = 0; !end && steps < mostSteps && isMoving(ghost); steps++) {
      step(ahead, { onEvent, force, meets });
      const last = points[points.length - 1];
      if (Math.hypot(ghost.x - last.x, ghost.y - last.y) >= TRACE_SPACING) points.push({ x: ghost.x, y: ghost.y });
    }
    return { points: [...points, { x: ghost.x, y: ghost.y }], end: end || 'rest' };
  };

  Kit.pucks = { STEP_SECONDS, disc, table, copy, step, advance, settle, trace, speedFor, isMoving };
})();
