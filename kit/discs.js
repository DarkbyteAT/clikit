/**
 * Kit discs: round bodies sliding on one flat plane and knocking each other. A pin, a puck, a curling stone and
 * a billiard ball are the same thing here: a centre (x, z), a velocity, a radius and a mass, seen from above.
 *
 * Owns:  `Kit.discs.body` (a disc's state), `Kit.discs.step` (advance a set, reporting the hits between them),
 *        `Kit.discs.settle` (run until every disc stops), `Kit.discs.isResting`, `Kit.discs.copy` (a preview or
 *        a headless "what if") and the default surface (`SURFACE`).
 * Does not own: what a hit means in a game, toppling, drawing, flight through the air (`Kit.flight`) or
 *        stacked rigid bodies (`Kit.physics`).
 *
 * Conventions: metres, seconds; +Y up, so the plane is seen from above. Curl is a sideways acceleration while a
 * disc moves: positive bends to the RIGHT of travel, so a disc moving along -Z drifts towards +X.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core
 */
(() => {
  /**
   * @typedef {Object} Disc
   * @property {string} id
   * @property {number} x centre, metres
   * @property {number} z centre, metres
   * @property {number} vx velocity, metres per second
   * @property {number} vz velocity, metres per second
   * @property {number} radius metres, greater than 0
   * @property {number} mass kg, greater than 0
   * @property {number} friction multiplier on the surface's sliding deceleration (default 1)
   * @property {number} curl sideways acceleration in m/s^2 while moving, at right angles to its velocity:
   *   positive bends to the RIGHT of travel, so a disc moving along -Z with positive curl drifts towards +X.
   *   The perpendicular unit vector is (-dirZ, dirX) (default 0)
   */

  /**
   * @typedef {Object} DiscSurface
   * @property {number} friction sliding deceleration in m/s^2 at body.friction 1
   * @property {number} grip 0..1 share of a body's curl that acts here (an oiled lane is low, a dry one high)
   */

  /** @typedef {{a: string, b: string, speed: number, x: number, z: number}} DiscHit `speed`: closing speed along the normal, m/s */

  /** The felt used when no surface is given: a curling stone slows at 0.3 m/s^2 and the ice takes its full curl. */
  const SURFACE = Object.freeze({ friction: 0.3, grip: 1 });
  /** A disc slower than this (m/s) has stopped; smaller drift than a game should show. */
  const REST_SPEED = 0.01;
  /** A sub-step moves a disc at most this share of the smallest radius, so it cannot skip over the smallest disc. */
  const MOST_TRAVEL_PER_STEP = 0.5;
  /** Settle's default step (seconds): 120 Hz, the same rate as the kit's other simulations. */
  const SETTLE_STEP = 1 / 120;
  /** Settle's default limit (seconds): long enough for a curling stone to come to rest. */
  const SETTLE_MAX_SECONDS = 12;
  /** Default share of the closing speed kept by a hit: lively, but not perfectly elastic. */
  const DEFAULT_RESTITUTION = 0.9;

  const fail = (where, message) => {
    throw new Error(`Kit.discs.${where}: ${message}`);
  };

  /**
   * Makes a disc.
   * @param {{id: string, x?: number, z?: number, vx?: number, vz?: number, radius: number, mass?: number, friction?: number, curl?: number}} given
   * @returns {Disc}
   * @throws {Error} when the id is empty, or the radius or mass is not a positive finite number
   * @complexity O(1) time and space
   * @example const stone = Kit.discs.body({ id: 'stone', radius: 0.145, mass: 19 });
   */
  const body = ({ id, x = 0, z = 0, vx = 0, vz = 0, radius, mass = 1, friction = 1, curl = 0 }) => {
    if (typeof id !== 'string' || id.length === 0) {
      fail('body', `id must be a non-empty string, got ${JSON.stringify(id)}. Give the disc an id such as "stone-1".`);
    }
    if (!(Number.isFinite(radius) && radius > 0)) {
      fail('body', `radius must be a positive finite number of metres, got ${radius}. Give the disc a radius greater than 0, such as 0.11.`);
    }
    if (!(Number.isFinite(mass) && mass > 0)) {
      fail('body', `mass must be a positive finite number of kilograms, got ${mass}. Give the disc a mass greater than 0, such as 1.`);
    }
    return { id, x, z, vx, vz, radius, mass, friction, curl };
  };

  /**
   * Reads the surface under a disc, filling in fields the caller left out from `SURFACE`.
   * @param {function(number, number): DiscSurface} surfaceAt
   * @param {Disc} disc
   * @returns {DiscSurface}
   */
  const surfaceOf = (surfaceAt, disc) => {
    const given = surfaceAt(disc.x, disc.z) || SURFACE;
    return {
      friction: given.friction === undefined ? SURFACE.friction : given.friction,
      grip: given.grip === undefined ? SURFACE.grip : given.grip,
    };
  };

  /**
   * The smallest radius and the farthest travel any disc could make in `dt`, for choosing equal sub-steps.
   * The travel bound allows for acceleration the whole time, so a strong curl cannot outrun the sub-steps.
   * @param {Disc[]} discs
   * @param {number} dt seconds, greater than 0
   * @param {function(number, number): DiscSurface} surfaceAt
   * @returns {{smallestRadius: number, farthestTravel: number}} metres
   */
  const stepExtent = (discs, dt, surfaceAt) => {
    let smallestRadius = Infinity;
    let farthestTravel = 0;
    // Hot path: an index loop, and no object is kept beyond the surface lookup.
    for (let index = 0; index < discs.length; index++) {
      const disc = discs[index];
      if (disc.radius < smallestRadius) smallestRadius = disc.radius;
      const surface = surfaceOf(surfaceAt, disc);
      const acceleration = Math.abs(disc.curl) * surface.grip + Math.abs(disc.friction) * surface.friction;
      const travel = Math.hypot(disc.vx, disc.vz) * dt + acceleration * dt * dt * 0.5;
      if (travel > farthestTravel) farthestTravel = travel;
    }
    return { smallestRadius, farthestTravel };
  };

  /**
   * Curls then slides one disc through one sub-step, and moves it.
   * @param {Disc} disc
   * @param {number} slice seconds in this sub-step
   * @param {function(number, number): DiscSurface} surfaceAt
   * @returns {void}
   */
  const moveDisc = (disc, slice, surfaceAt) => {
    const speed = Math.hypot(disc.vx, disc.vz);
    if (speed < REST_SPEED) {
      disc.vx = 0;
      disc.vz = 0;
      return;
    }
    const surface = surfaceOf(surfaceAt, disc);
    const directionX = disc.vx / speed;
    const directionZ = disc.vz / speed;
    const curlAcceleration = disc.curl * surface.grip;
    // Perpendicular (-dirZ, dirX): positive curl bends to the right of travel.
    disc.vx += -directionZ * curlAcceleration * slice;
    disc.vz += directionX * curlAcceleration * slice;
    const curledSpeed = Math.hypot(disc.vx, disc.vz);
    const keptSpeed = Math.max(0, curledSpeed - surface.friction * disc.friction * slice);
    if (keptSpeed < REST_SPEED) {
      disc.vx = 0;
      disc.vz = 0;
      return;
    }
    // Scale both components by the same share, so sliding slows the disc without turning it.
    const keptShare = keptSpeed / curledSpeed;
    disc.vx *= keptShare;
    disc.vz *= keptShare;
    disc.x += disc.vx * slice;
    disc.z += disc.vz * slice;
  };

  /**
   * Separates and, when they are closing, bounces one overlapping pair. Returns the hit, else null.
   * @param {Disc} first
   * @param {Disc} second
   * @param {number} restitution 0..1 share of the closing speed that comes back out
   * @returns {?DiscHit}
   */
  const collide = (first, second, restitution) => {
    const offsetX = second.x - first.x;
    const offsetZ = second.z - first.z;
    const distance = Math.hypot(offsetX, offsetZ);
    const reach = first.radius + second.radius;
    if (distance >= reach) return null;
    // Two centres in exactly the same place have no normal of their own: push along +X deterministically.
    const normalX = distance > 0 ? offsetX / distance : 1;
    const normalZ = distance > 0 ? offsetZ / distance : 0;
    // The contact point is halfway between the two surfaces on the line of centres, before they are separated.
    const contactX = first.x + (normalX * (distance + first.radius - second.radius)) / 2;
    const contactZ = first.z + (normalZ * (distance + first.radius - second.radius)) / 2;
    const approach = (first.vx - second.vx) * normalX + (first.vz - second.vz) * normalZ;
    const inverseFirst = 1 / first.mass;
    const inverseSecond = 1 / second.mass;
    const inverseTotal = inverseFirst + inverseSecond;
    const penetration = reach - distance;
    first.x -= normalX * penetration * (inverseFirst / inverseTotal);
    first.z -= normalZ * penetration * (inverseFirst / inverseTotal);
    second.x += normalX * penetration * (inverseSecond / inverseTotal);
    second.z += normalZ * penetration * (inverseSecond / inverseTotal);
    // A pair already moving apart has been separated: it touched, but did not hit.
    if (approach <= 0) return null;
    const impulse = ((1 + restitution) * approach) / inverseTotal;
    first.vx -= normalX * impulse * inverseFirst;
    first.vz -= normalZ * impulse * inverseFirst;
    second.vx += normalX * impulse * inverseSecond;
    second.vz += normalZ * impulse * inverseSecond;
    return { a: first.id, b: second.id, speed: approach, x: contactX, z: contactZ };
  };

  /**
   * Resolves every overlapping pair once, in index order, pushing each hit onto `hits`.
   * @param {Disc[]} discs changed in place
   * @param {number} restitution 0..1
   * @param {DiscHit[]} hits receives the hits
   * @complexity O(n^2) pairs; a hot path, so index loops and no allocation unless a pair hits
   */
  const collideAll = (discs, restitution, hits) => {
    for (let first = 0; first < discs.length; first++) {
      for (let second = first + 1; second < discs.length; second++) {
        const hit = collide(discs[first], discs[second], restitution);
        if (hit) hits.push(hit);
      }
    }
  };

  /**
   * Advances every disc by `dt` seconds, in as many equal sub-steps as keep the fastest disc from skipping over
   * the smallest one. The discs are changed in place.
   * @param {Disc[]} discs changed in place
   * @param {number} dt seconds, greater than 0
   * @param {{surfaceAt?: function(number, number): DiscSurface, restitution?: number}} [options]
   *   `surfaceAt(x, z)` may return some of a `DiscSurface`; missing fields come from `SURFACE`.
   *   `restitution` is the share of the closing speed kept by a hit, 0..1 (default 0.9).
   * @returns {DiscHit[]} every hit during the step, in the order it happened
   * @complexity O(substeps x n^2) time, O(1) space beyond the hits; substeps keep travel under half the smallest
   *   radius, and the pair loop is fine for the <= 32 discs a game has on one sheet.
   * @example
   * const hits = Kit.discs.step(discs, 1 / 60, { surfaceAt: (x, z) => lane.at(x, z), restitution: 0.8 });
   * if (hits.length) playClack(hits[0]);
   */
  const step = (discs, dt, { surfaceAt = () => SURFACE, restitution = DEFAULT_RESTITUTION } = {}) => {
    /** @type {DiscHit[]} */
    const hits = [];
    if (!(Number.isFinite(dt) && dt > 0)) {
      fail('step', `dt must be a positive finite number of seconds, got ${dt}. Pass a frame time such as 1 / 60.`);
    }
    if (!(Number.isFinite(restitution) && restitution >= 0 && restitution <= 1)) {
      fail('step', `restitution must be between 0 and 1, got ${restitution}. Pass 0 for a dead hit or 1 for a bouncy one.`);
    }
    if (discs.length === 0) return hits;
    const { smallestRadius, farthestTravel } = stepExtent(discs, dt, surfaceAt);
    if (!(smallestRadius > 0 && Number.isFinite(smallestRadius))) {
      fail('step', `every disc needs a positive finite radius, got ${smallestRadius}. Make discs with Kit.discs.body, which checks this.`);
    }
    const substeps = Math.max(1, Math.ceil(farthestTravel / (smallestRadius * MOST_TRAVEL_PER_STEP)));
    const slice = dt / substeps;
    // Hot path: index loops, no allocation unless a pair actually hits.
    for (let substep = 0; substep < substeps; substep++) {
      for (let index = 0; index < discs.length; index++) moveDisc(discs[index], slice, surfaceAt);
      collideAll(discs, restitution, hits);
    }
    return hits;
  };

  /**
   * Tells whether every disc has stopped.
   * @param {Disc[]} discs
   * @returns {boolean} true when every disc has exactly zero velocity
   * @complexity O(n) time and O(1) space
   * @example if (Kit.discs.isResting(discs)) awardPoints();
   */
  const isResting = (discs) => discs.every((disc) => disc.vx === 0 && disc.vz === 0);

  /**
   * Copies a set of discs, so a preview or a "what if" can be stepped without changing the original.
   * @param {Disc[]} discs
   * @returns {Disc[]} new objects, one for each disc
   * @complexity O(n) time and space
   * @example const preview = Kit.discs.copy(discs); Kit.discs.settle(preview, { surfaceAt });
   */
  const copy = (discs) => discs.map((disc) => ({ ...disc }));

  /**
   * Runs `step` until every disc is resting or `maxSeconds` pass. The discs are changed in place.
   * @param {Disc[]} discs changed in place
   * @param {{step?: number, maxSeconds?: number, surfaceAt?: function(number, number): DiscSurface,
   *   restitution?: number, onStep?: function(Disc[], DiscHit[], number): void}} [options]
   *   `step` is the slice in seconds (default 1/120); `maxSeconds` the limit (default 12);
   *   `onStep(discs, hitsThisStep, seconds)` runs after every slice and is useful for a replay.
   * @returns {{hits: DiscHit[], seconds: number}} every hit in order, and the seconds simulated
   * @complexity O(steps x the cost of `step`) time, O(hits) space
   * @example const { hits, seconds } = Kit.discs.settle(discs, { surfaceAt, onStep: recordFrame });
   */
  const settle = (discs, { step: stepSeconds = SETTLE_STEP, maxSeconds = SETTLE_MAX_SECONDS, surfaceAt, restitution, onStep } = {}) => {
    if (!(Number.isFinite(stepSeconds) && stepSeconds > 0)) {
      fail('settle', `step must be a positive finite number of seconds, got ${stepSeconds}. Pass a slice such as 1 / 120.`);
    }
    if (!(Number.isFinite(maxSeconds) && maxSeconds >= 0)) {
      fail('settle', `maxSeconds must be a non-negative finite number of seconds, got ${maxSeconds}. Pass a limit such as 12.`);
    }
    /** @type {DiscHit[]} */
    const hits = [];
    let seconds = 0;
    const slices = Math.ceil(maxSeconds / stepSeconds);
    for (let index = 0; index < slices && !isResting(discs); index++) {
      const slice = Math.min(stepSeconds, maxSeconds - seconds);
      if (!(slice > 0)) break;
      const stepHits = step(discs, slice, { surfaceAt, restitution });
      hits.push(...stepHits);
      seconds += slice;
      if (onStep) onStep(discs, stepHits, seconds);
    }
    return { hits, seconds };
  };

  Kit.discs = { SURFACE, REST_SPEED, body, step, isResting, copy, settle };
})();
