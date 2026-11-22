/**
 * Kit take: recorded motion as plain data. Any simulation notes where its bodies were at each fixed step and what they
 * hit; a page then plays that at any speed, scrubs it, sends it, or skips to its end without running the simulation again.
 *
 * Owns:  `Kit.take.recorder` (frames and hits in, a Take out), `lengthMs`, `pose` (a body between frames), `last`,
 *        `hitsBetween` and `padded`.
 * Does not own: the simulation that makes the poses, drawing them, a clock or frame loop, or what the bodies are.
 *        A take holds numbers only, so it survives structuredClone, postMessage and JSON of its parts.
 *
 * Pure (no DOM, no THREE, no CANNON): runs in node, a worker or a page. Uses only exact arithmetic and Math.sqrt, so a
 * take plays to the same bits in every engine. Milliseconds in, milliseconds out.
 *
 * @layer models
 * @needs core
 */
(() => {
  /** Numbers stored per body per frame: position x, y, z then quaternion x, y, z, w. */
  const POSE_STRIDE = 7;
  /** Numbers in a position, which come first in a pose. */
  const POSITION_LENGTH = 3;
  /** Numbers in a quaternion. */
  const QUATERNION_LENGTH = 4;
  /** Frames the pose buffer holds before its first growth: a typical throw is a few hundred, so most never regrow. */
  const FIRST_CAPACITY_FRAMES = 256;
  /** Factor the buffer grows by when full: doubling keeps the copying total linear in the frames recorded. */
  const GROWTH_FACTOR = 2;
  /** The options the recorder takes; any other key is refused by name. */
  const RECORDER_OPTIONS = ['bodies', 'stepMs'];

  /**
   * @typedef {Object} Hit  a contact that began at a time
   * @property {number} timeMs  milliseconds from frame 0
   * @property {number} body  index of the body
   * @property {number} other  index of the other body, or minus one minus the index of a plane
   * @property {number[]} at  world point
   * @property {number} strength  closing speed along the normal, world units per second
   */

  /**
   * @typedef {Object} Take  recorded motion as plain data. Frozen at the top level.
   * @property {number} stepMs  milliseconds between frames
   * @property {number} bodies  bodies each frame holds
   * @property {number} frames  frames recorded; frame 0 is the start
   * @property {Float32Array} poses  frames x bodies x 7: x, y, z, then quaternion x, y, z, w
   * @property {Hit[]} hits  in time order
   */

  /**
   * @typedef {Object} Pose
   * @property {number[]} position  [x, y, z]
   * @property {number[]} quaternion  [x, y, z, w], unit length
   */

  /**
   * Refuses a value with an error that names the function, the cause and the fix.
   * @param {string} name  the function asked, such as 'Kit.take.pose'
   * @param {string} cause
   * @param {string} fix
   */
  function refuse(name, cause, fix) {
    throw new Error(`${name}: ${cause}; fix: ${fix}`);
  }

  /**
   * @param {*} value
   * @returns {boolean} whether it is a positive whole number
   */
  const isCount = (value) => Number.isInteger(value) && value > 0;

  /**
   * Checks that a value is a take.
   * @param {string} name  the function asked
   * @param {*} take
   */
  function requireTake(name, take) {
    const isTake =
      take && isCount(take.frames) && isCount(take.bodies) && take.poses instanceof Float32Array && take.poses.length === take.frames * take.bodies * POSE_STRIDE && Array.isArray(take.hits);
    if (!isTake) refuse(name, 'this is not a take', 'pass the Take that Kit.take.recorder(...).finish() returned');
  }

  /**
   * Copies one pose's seven numbers into the buffer at an offset, at once, so the caller may reuse its arrays.
   * @param {Float32Array} buffer
   * @param {number} offset  index of the pose's first number
   * @param {Pose} pose
   * @param {number} body  index of the body, for the error
   */
  function storePose(buffer, offset, pose, body) {
    const position = pose && pose.position;
    const quaternion = pose && pose.quaternion;
    const isWhole = position && position.length === POSITION_LENGTH && quaternion && quaternion.length === QUATERNION_LENGTH;
    if (!isWhole) refuse('Kit.take.recorder.frame', `poseOf(${body}) did not give { position: [x, y, z], quaternion: [x, y, z, w] }`, 'return both arrays for every body');
    for (let part = 0; part < POSITION_LENGTH; part++) buffer[offset + part] = position[part];
    for (let part = 0; part < QUATERNION_LENGTH; part++) buffer[offset + POSITION_LENGTH + part] = quaternion[part];
  }

  /**
   * Orders hits by time, keeping the given order among hits of one time (the sort is not relied on to be stable).
   * @param {Hit[]} hits
   * @returns {Hit[]} a new list
   */
  function inTimeOrder(hits) {
    return hits
      .map((row, given) => ({ row, given }))
      .sort((first, second) => first.row.timeMs - second.row.timeMs || first.given - second.given)
      .map(({ row }) => row);
  }

  /**
   * Makes a recorder: call `frame` once per fixed step, `hit` for each contact, then `finish`.
   * @param {{bodies: number, stepMs: number}} options  bodies per frame; milliseconds between frames
   * @returns {{frame: function(function(number): Pose): void, hit: function(Hit): void, finish: function(): Take}}
   *   `frame(poseOf)` calls poseOf(bodyIndex) for each body and copies the numbers at once
   * @throws {Error} for an unknown option, a bad count or step, a pose of the wrong shape, or a finish with no frame
   * @complexity O(bodies) per frame, amortised; one Float32Array, no per-frame objects kept
   * @example const rec = Kit.take.recorder({ bodies: 2, stepMs: 1000 / 240 }); rec.frame((i) => poseOf(i)); const take = rec.finish();
   */
  function recorder(options = {}) {
    const unknown = Object.keys(options).filter((key) => !RECORDER_OPTIONS.includes(key));
    if (unknown.length) refuse('Kit.take.recorder', `unknown option ${unknown.join(', ')}`, `use only ${RECORDER_OPTIONS.join(' and ')}`);
    const { bodies, stepMs } = options;
    if (!isCount(bodies)) refuse('Kit.take.recorder', `bodies is ${bodies}`, 'give a whole number of bodies, one or more');
    if (!(stepMs > 0 && Number.isFinite(stepMs))) refuse('Kit.take.recorder', `stepMs is ${stepMs}`, 'give the milliseconds between frames, above 0');

    const frameLength = bodies * POSE_STRIDE;
    let buffer = new Float32Array(FIRST_CAPACITY_FRAMES * frameLength);
    let frames = 0;
    const hits = [];

    return {
      frame(poseOf) {
        if (typeof poseOf !== 'function') refuse('Kit.take.recorder.frame', 'poseOf is not a function', 'pass a function from a body index to its pose');
        if ((frames + 1) * frameLength > buffer.length) {
          const grown = new Float32Array(buffer.length * GROWTH_FACTOR);
          grown.set(buffer);
          buffer = grown;
        }
        // Per-step hot path: index loops, and the pose is read and copied here so a reused scratch pose is safe.
        for (let body = 0; body < bodies; body++) storePose(buffer, frames * frameLength + body * POSE_STRIDE, poseOf(body), body);
        frames++;
      },
      hit(row) {
        if (!row || !Number.isFinite(row.timeMs) || !Array.isArray(row.at)) refuse('Kit.take.recorder.hit', 'the hit has no timeMs or no at', 'give { timeMs, body, other, at, strength }');
        hits.push({ timeMs: row.timeMs, body: row.body, other: row.other, at: [...row.at], strength: row.strength });
      },
      finish() {
        if (frames === 0) refuse('Kit.take.recorder.finish', 'no frame was recorded', 'call frame at least once, for the start');
        return Object.freeze({ stepMs, bodies, frames, poses: buffer.slice(0, frames * frameLength), hits: inTimeOrder(hits) });
      },
    };
  }

  /**
   * @param {Take} take
   * @returns {number} milliseconds from the first frame to the last: (frames - 1) x stepMs
   * @complexity O(1)
   * @example Kit.take.lengthMs(take) // 1500
   */
  function lengthMs(take) {
    requireTake('Kit.take.lengthMs', take);
    return (take.frames - 1) * take.stepMs;
  }

  /**
   * Reads one stored pose as plain arrays.
   * @param {Take} take
   * @param {number} frame
   * @param {number} body
   * @returns {Pose}
   */
  function storedPose(take, frame, body) {
    const start = (frame * take.bodies + body) * POSE_STRIDE;
    const numbers = take.poses.subarray(start, start + POSE_STRIDE);
    return { position: [...numbers.subarray(0, POSITION_LENGTH)], quaternion: [...numbers.subarray(POSITION_LENGTH)] };
  }

  /**
   * Blends two unit quaternions by a straight blend made unit again, the short way. A quaternion and its negative are
   * the same turn, so the second is flipped when the two point apart. No trig, so it is exact on every engine.
   * @param {number[]} from
   * @param {number[]} to
   * @param {number} fraction  0 to 1
   * @returns {number[]} unit quaternion
   */
  function blendQuaternions(from, to, fraction) {
    let dot = 0;
    for (let part = 0; part < QUATERNION_LENGTH; part++) dot += from[part] * to[part];
    const sign = dot < 0 ? -1 : 1;
    const blended = [];
    let squares = 0;
    for (let part = 0; part < QUATERNION_LENGTH; part++) {
      const value = from[part] + (sign * to[part] - from[part]) * fraction;
      blended.push(value);
      squares += value * value;
    }
    const length = Math.sqrt(squares);
    return blended.map((value) => value / length);
  }

  /**
   * Where a body is at a time: a straight line for the position, a normalised blend along the short way for the turn.
   * @param {Take} take
   * @param {number} body  index
   * @param {number} timeMs  milliseconds from frame 0; clamped to 0 and the take's length
   * @returns {Pose}
   * @throws {Error} for a body the take does not hold or a time that is not a number
   * @complexity O(1)
   * @example const { position, quaternion } = Kit.take.pose(take, 0, now - startedAt);
   */
  function pose(take, body, timeMs) {
    requireTake('Kit.take.pose', take);
    if (!Number.isInteger(body) || body < 0 || body >= take.bodies) refuse('Kit.take.pose', `body ${body} is not in a take of ${take.bodies} bodies`, `ask for 0 to ${take.bodies - 1}`);
    if (!Number.isFinite(timeMs)) refuse('Kit.take.pose', `timeMs is ${timeMs}`, 'give a number of milliseconds');
    const lastFrame = take.frames - 1;
    if (!(timeMs > 0)) return storedPose(take, 0, body);
    if (timeMs >= lastFrame * take.stepMs) return storedPose(take, lastFrame, body);
    const frameAt = timeMs / take.stepMs;
    const before = Math.floor(frameAt);
    const fraction = frameAt - before;
    const first = storedPose(take, before, body);
    if (fraction === 0) return first;
    const second = storedPose(take, before + 1, body);
    const position = first.position.map((value, part) => value + (second.position[part] - value) * fraction);
    return { position, quaternion: blendQuaternions(first.quaternion, second.quaternion, fraction) };
  }

  /**
   * The final frame: the answer for a reader who asked for reduced motion.
   * @param {Take} take
   * @returns {Pose[]} one per body
   * @complexity O(bodies)
   * @example Kit.take.last(take).forEach((pose, body) => place(body, pose));
   */
  function last(take) {
    requireTake('Kit.take.last', take);
    return Array.from({ length: take.bodies }, (unused, body) => storedPose(take, take.frames - 1, body));
  }

  /**
   * The hits in one span of time, so one drawn frame can play the sounds it covers and no frame repeats or misses one.
   * @param {Take} take
   * @param {number} fromMs  included
   * @param {number} toMs  not included
   * @returns {Hit[]} in time order
   * @complexity O(hits)
   * @example Kit.take.hitsBetween(take, previousMs, nowMs).forEach(playSound);
   */
  function hitsBetween(take, fromMs, toMs) {
    requireTake('Kit.take.hitsBetween', take);
    return take.hits.filter((row) => row.timeMs >= fromMs && row.timeMs < toMs);
  }

  /**
   * A take of exactly that many frames, holding the last pose, so takes of one length can be shown together.
   * @param {Take} take  left unchanged
   * @param {number} frames  at least take.frames
   * @returns {Take}
   * @throws {Error} when frames is fewer than the take has
   * @complexity O(frames x bodies)
   * @example const same = Kit.take.padded(take, longestTake.frames);
   */
  function padded(take, frames) {
    requireTake('Kit.take.padded', take);
    if (!Number.isInteger(frames) || frames < take.frames)
      refuse('Kit.take.padded', `${frames} frames is fewer than the ${take.frames} the take has`, 'ask for at least as many frames as the take holds');
    const frameLength = take.bodies * POSE_STRIDE;
    const poses = new Float32Array(frames * frameLength);
    poses.set(take.poses);
    const lastFrame = take.poses.subarray(take.poses.length - frameLength);
    for (let frame = take.frames; frame < frames; frame++) poses.set(lastFrame, frame * frameLength);
    return Object.freeze({ stepMs: take.stepMs, bodies: take.bodies, frames, poses, hits: take.hits.slice() });
  }

  Kit.take = { recorder, lengthMs, pose, last, hitsBetween, padded };
})();
