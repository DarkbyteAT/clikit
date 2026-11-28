/**
 * Kit fling: the forward throw gesture as numbers. A finger goes down, swipes towards the target (up the screen)
 * and lets go: how fast it was moving when it let go is the power, the way the swipe points is the aim, and a
 * swipe that bends on its way (its late part heads off at an angle to its early part) is a curve. A curved swipe
 * aims where it set off, so curling the end of a swipe adds hook without also turning the line.
 *
 * Owns:  `Kit.fling.read` (the samples of one swipe -> power, angle, curve), `Kit.fling.gesture` (one swipe over
 *        time: begin, move, release) and `DEFAULTS`.
 * Does not own: pointer events (`ctx.input.onDrag` feeds it), what power, angle and curve mean in a game (a roll
 *        speed, a line, a hook), the pull-back-and-release gesture (`Kit.slingshot`) or drawing the aim.
 *
 * Conventions: screen pixels, x to the right, y DOWN (as pointer events give them); times in milliseconds.
 * Angle 0 aims straight up the screen and grows to the right; curve is positive when the swipe bends right.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core
 */
(() => {
  /**
   * @typedef {Object} FlingOptions
   * @property {number} fullSpeed release speed that is full power, pixels per millisecond
   * @property {number} minSpeed a release slower than this is a placed finger, not a throw, pixels per millisecond
   * @property {number} minTravel a swipe shorter than this (up the screen) is not a throw, pixels
   * @property {number} maxAngle the widest aim either side, radians
   * @property {number} speedWindowMs the release speed is measured over the last this-many milliseconds
   * @property {number} curveFull bend between the early and late halves of the swipe that is full curve, radians
   * @property {number} curveDeadzone a bend below this share of `curveFull` is a straight swipe, so a wobbly thumb is not a curve
   */

  /**
   * Sized for a thumb on a phone: a relaxed swipe moves about 0.6 px/ms and a hard flick 2 to 3 px/ms; 80 ms holds
   * the last five or so pointer events at 60 Hz, enough to average out one late event; a bend of 0.6 rad (about
   * 35 degrees) between the halves of a swipe is a clearly deliberate curl.
   */
  const DEFAULTS = Object.freeze({ fullSpeed: 2.4, minSpeed: 0.3, minTravel: 40, maxAngle: 0.5, speedWindowMs: 80, curveFull: 0.6, curveDeadzone: 0.15 });
  /** Samples a gesture keeps: at 120 events a second this is half a second of swipe, longer than a throw takes. */
  const MOST_SAMPLES = 64;
  /** Below this many milliseconds a speed is not measurable (two events in the same frame). */
  const SHORTEST_SPAN_MS = 1;

  const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

  /**
   * @typedef {Object} FlingSample
   * @property {number} x pixels
   * @property {number} y pixels, down the screen
   * @property {number} ms when the finger was there, milliseconds
   */

  /**
   * @typedef {Object} FlingThrow
   * @property {number} power 0 (at `minSpeed`) .. 1 (at `fullSpeed` or faster)
   * @property {number} angle radians; 0 straight up the screen, positive to the right, at most `maxAngle` either side
   * @property {number} curve -1 (bends fully left) .. 1 (fully right); 0 for a straight swipe
   * @property {number} speed the release speed, pixels per millisecond
   * @property {boolean} isThrown far enough up the screen and fast enough to count
   */

  /** No throw: what a cancelled or empty gesture reads as. */
  const NO_THROW = Object.freeze({ power: 0, angle: 0, curve: 0, speed: 0, isThrown: false });

  /** Heading of the travel from one sample to another, radians from straight up the screen, positive to the right. */
  const headingBetween = (from, to) => Math.atan2(to.x - from.x, from.y - to.y);

  /** Wraps an angle difference into -PI..PI, so a bend across straight down is not read as a full turn. */
  const wrapAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

  /**
   * Release speed: the distance travelled over the last `speedWindowMs`, divided by the time it took.
   * @param {FlingSample[]} samples oldest first, at least one
   * @param {number} windowMs
   * @returns {number} pixels per millisecond
   */
  const releaseSpeed = (samples, windowMs) => {
    const last = samples[samples.length - 1];
    const inWindow = samples.find((sample) => sample.ms >= last.ms - windowMs) || samples[0];
    // A busy page hands over the events of a whole frame at once with one time, so a window can hold no measurable
    // time at all; then the speed is measured back to the last sample from an earlier moment.
    const earlier = samples.filter((sample) => sample.ms <= last.ms - SHORTEST_SPAN_MS).pop();
    const windowStart = last.ms - inWindow.ms >= SHORTEST_SPAN_MS ? inWindow : earlier;
    if (!windowStart) return 0;
    return Math.hypot(last.x - windowStart.x, last.y - windowStart.y) / (last.ms - windowStart.ms);
  };

  /**
   * The sample at the middle moment of a swipe (by time, so a swipe that slows at its end is still split fairly).
   * @param {FlingSample[]} samples oldest first, at least one
   * @returns {FlingSample}
   */
  const middleOf = (samples) => {
    const first = samples[0];
    const last = samples[samples.length - 1];
    const middleMs = (first.ms + last.ms) / 2;
    return samples.find((sample) => sample.ms >= middleMs) || last;
  };

  /**
   * The bend of a swipe: the heading of its late half minus the heading of its early half, split at its middle
   * moment (`middleOf`).
   * @param {FlingSample[]} samples oldest first
   * @returns {number} radians, positive when it bends right
   */
  const bendOf = (samples) => {
    const first = samples[0];
    const last = samples[samples.length - 1];
    const middle = middleOf(samples);
    if (middle === first || middle === last) return 0;
    return wrapAngle(headingBetween(middle, last) - headingBetween(first, middle));
  };

  /**
   * Reads one finished swipe as a throw. Only travel up the screen counts: a swipe down or sideways is no throw.
   * @param {FlingSample[]} samples the swipe, oldest first
   * @param {Partial<FlingOptions>} [options]
   * @returns {FlingThrow}
   * @complexity O(samples) time, O(1) space
   * @example
   * Kit.fling.read([{ x: 0, y: 300, ms: 0 }, { x: 0, y: 200, ms: 60 }, { x: 10, y: 60, ms: 120 }])
   * // { power: about 0.97, angle: about 0.04, curve: 0, speed: about 2.3, isThrown: true }
   */
  const read = (samples, options) => {
    const settings = { ...DEFAULTS, ...options };
    if (!samples || samples.length < 2) return NO_THROW;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const travelUp = first.y - last.y;
    const speed = releaseSpeed(samples, settings.speedWindowMs);
    const isThrown = travelUp >= settings.minTravel && speed >= settings.minSpeed;
    if (!isThrown) return { ...NO_THROW, speed };
    const power = clamp((speed - settings.minSpeed) / (settings.fullSpeed - settings.minSpeed), 0, 1);
    const bend = bendOf(samples) / settings.curveFull;
    const curve = Math.abs(bend) < settings.curveDeadzone ? 0 : clamp(bend, -1, 1);
    // A curved swipe aims along its early half: its late half is the curl, and read whole it would also turn the
    // line towards the curl. A straight swipe aims along all of itself, which averages out a wobble.
    const aimedAt = curve === 0 ? last : middleOf(samples);
    const angle = clamp(headingBetween(first, aimedAt), -settings.maxAngle, settings.maxAngle);
    return { power, angle, curve, speed, isThrown };
  };

  /**
   * @typedef {Object} FlingGesture
   * @property {function(number, number, number): void} begin (x, y, ms): the finger went down
   * @property {function(number, number, number): void} move (x, y, ms): it moved
   * @property {function(): FlingThrow} aim the throw if the finger let go now, for a live preview
   * @property {function(): FlingThrow} release it let go: the throw, and the gesture is over
   * @property {function(): boolean} isActive between `begin` and `release`
   */

  /**
   * Follows one throw gesture at a time.
   * @param {Partial<FlingOptions>} [options]
   * @returns {FlingGesture}
   * @complexity move: O(1) amortised; aim and release: O(samples kept), at most 64
   * @example
   * const throwing = Kit.fling.gesture();
   * input.onDrag(({ phase, x, y, time }) => {
   *   if (phase === 'start') throwing.begin(x, y, time);
   *   if (phase === 'move') throwing.move(x, y, time);
   *   if (phase === 'end') roll(throwing.release());   // { power, angle, curve, isThrown }
   * });
   */
  const gesture = (options) => {
    /** @type {FlingSample[]} oldest first */
    let samples = [];
    let isDown = false;
    return {
      begin(x, y, ms) {
        isDown = true;
        samples = [{ x, y, ms }];
      },
      move(x, y, ms) {
        if (!isDown) return;
        samples.push({ x, y, ms });
        // The oldest sample is dropped only after the cap, so a long swipe keeps its start for the aim.
        if (samples.length > MOST_SAMPLES) samples.splice(1, 1);
      },
      aim: () => (isDown ? read(samples, options) : NO_THROW),
      release() {
        const result = isDown ? read(samples, options) : NO_THROW;
        isDown = false;
        samples = [];
        return result;
      },
      isActive: () => isDown,
    };
  };

  Kit.fling = { DEFAULTS, read, gesture };
})();
