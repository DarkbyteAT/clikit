/**
 * Kit seat: fixed camera seats as rules, and the promises a seat makes about its picture. A seat does not say
 * where the camera is; it says what must fit from edge to edge and what must sit just under the interface (or
 * where a near subject stands on screen, and which far thing must still clear the interface), and `solve` finds
 * the place and the lens for whatever screen it is given. A promise is a named check over screen
 * rectangles ("the goal is whole", "the hero never covers the ball"); a watch counts the frames that break one
 * and remembers the first, so a playtest can assert that none did on every screen shape.
 *
 * Owns:  `Kit.seat.solve` (rule + screen -> place, look-at point and field of view), `Kit.seat.span` (how
 *        tall a subject stands on screen from a solved seat), `Kit.seat.disc` and `Kit.seat.rect` (screen
 *        rectangles of things and what to ask of them), and `Kit.seat.watch` (promises counted per frame).
 * Does not own: the camera object (the caller copies `at`, `look` and `fov` onto its own), moving cameras
 *        (kit/camera-rigs.js), what is drawn, or the interface whose band a seat keeps clear (the caller states
 *        its height).
 *
 * Conventions: metres, +Y up; a seated camera looks along the z axis (`toward` -1 or 1) at x = 0, pitched
 * down or up. Screen rectangles are CSS pixels, y down: `{ left, top, right, bottom }`.
 *
 * Pure (no DOM, no THREE): runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core
 */
(() => {
  const RADIANS = Math.PI / 180;
  const { clamp } = Kit.math;
  /**
   * The search for the distance that keeps a seat's `under` point out of the band: at most this many doublings of
   * the fitted distance (64 times as far), then this many halvings of the last step (a step of 1/1024 of it), and
   * the band may be missed by this many CSS pixels (well under one).
   */
  const UNDER_SEARCH = Object.freeze({ doublings: 6, halvings: 10, slackPixels: 0.01 });

  /**
   * @typedef {Object} SeatLens
   * @property {number} [fov] vertical field of view, degrees (a seat that fits by distance)
   * @property {number} [height] the camera's height, metres (a seat that fits by distance)
   * @property {number[]} [heightRange] [least, most] the camera's height, metres, in place of `height`, for a seat
   *   with an `under` point: it rises within the range as far as keeps that point out of the band. From higher up
   *   the far end of the view rises on screen, so a tall screen with room above the far point fills it, and a short
   *   one stays low and backs off instead. Without an `under` point the seat sits at the least height
   * @property {number[]} [fovRange] [least, most] vertical field of view, degrees (a seat with a fixed place)
   */

  /**
   * @typedef {Object} SeatRule
   * @property {number} toward -1 when the camera looks towards -z, 1 towards +z
   * @property {{z: number, halfWidth: number}} fit the plane across the view that must be seen this wide
   * @property {{y: number, z: number, at?: number}} anchor the point the tilt is set by: it sits just below the
   *   band the interface covers (the highest thing that matters), or, with `at`, that share of the screen's
   *   height down from the top
   * @property {number} [least] least distance from the fit plane, metres (fit by distance)
   * @property {{y: number, z: number}} [under] a far point that must not rise into the band the interface covers,
   *   when the anchor is placed by `at` (a near subject at a share of the screen): a seat that fits by distance backs
   *   off until the point is at or below the band, as a camera further back closes the angle between near and far.
   *   A seat with a fixed place ignores it
   * @property {number[]} [at] the camera's fixed place [x, y, z] (fit by opening the lens)
   * @property {number} [side=0] metres across (x) that a seat which fits by distance sits and looks, still along the
   *   z axis: a three-quarter view from behind a subject's shoulder, so a thing travelling away from it down the
   *   axis comes out from behind it on screen. `fit.halfWidth` is measured about this line. A seat with a fixed
   *   place ignores it (its `at` already says where it is)
   * @property {SeatLens} portrait the lens on a screen taller than wide
   * @property {SeatLens} landscape the lens on a screen wider than tall
   */

  /**
   * @typedef {Object} SolvedSeat
   * @property {number[]} at the camera's place [x, y, z]
   * @property {number[]} look the point it looks at [x, y, z]
   * @property {number} fov vertical field of view, degrees
   * @property {number} [underMiss] present only when the seat could not keep its `under` point out of the band (an
   *   anchor placed at a share of the screen that is itself inside the band, say): CSS pixels the point still sits
   *   inside the band from the farthest seat tried. The seat is still usable; the caller decides what to give up
   */

  /**
   * Solves a seat for a screen.
   * @param {SeatRule} seat
   * @param {{w: number, h: number, aspect: number, portrait: boolean}} size the screen, CSS pixels (a game's `ctx.size`)
   * @param {number} [band=0] CSS pixels at the top of the screen that the interface covers (the anchor sits just
   *   under it, or, for an anchor placed by `at`, the `under` point keeps out of it)
   * @returns {SolvedSeat}
   * @complexity O(1)
   * @example
   * const seat = Kit.seat.solve({ toward: -1, fit: { z: -11, halfWidth: 3 }, anchor: { y: 2.6, z: -11 }, least: 15,
   *   portrait: { fov: 50, height: 4 }, landscape: { fov: 42, height: 4 } }, ctx.size, 200);
   * camera.position.set(...seat.at); camera.fov = seat.fov; camera.updateProjectionMatrix(); camera.lookAt(...seat.look);
   */
  const solve = (seat, size, band = 0) => {
    const lens = seat[size.portrait ? 'portrait' : 'landscape'];
    if (seat.at) {
      // A fixed place: the lens opens until the fit plane is in from edge to edge.
      const depth = Math.abs(seat.fit.z - seat.at[2]);
      const halfAngle = Math.atan(seat.fit.halfWidth / depth) + Math.atan(Math.abs(seat.at[0]) / depth);
      return tilted(seat, seat.at, clamp((2 * Math.atan(Math.tan(halfAngle) / size.aspect)) / RADIANS, lens.fovRange[0], lens.fovRange[1]), size, band);
    }
    // A fixed lens: the camera backs off until the fit plane is in from edge to edge.
    const fov = lens.fov;
    const fitted = Math.max(seat.least || 0, seat.fit.halfWidth / (Math.tan((fov / 2) * RADIANS) * size.aspect));
    const placedAt = (height) => (distance) => tilted(seat, [seat.side || 0, height, seat.fit.z - seat.toward * distance], fov, size, band);
    const placed = placedAt(heightFor(seat, lens, (height) => placedAt(height)(fitted), size, band));
    const seated = placed(fitted);
    if (!seat.under || seat.anchor.at === undefined || isUnder(seated, seat.under, size, band)) return seated;
    // Further back, near and far close up on screen, so the far point drops: double the distance until it is
    // under the band, then halve the step to the nearest distance that keeps it there.
    let [near, far] = [fitted, fitted * 2];
    for (let doubling = 0; doubling < UNDER_SEARCH.doublings && !isUnder(placed(far), seat.under, size, band); doubling++) [near, far] = [far, far * 2];
    // No distance tried keeps it out: say so, by how much, rather than return a seat that quietly breaks the rule.
    if (!isUnder(placed(far), seat.under, size, band)) return { ...placed(far), underMiss: -clearanceUnder(placed(far), seat.under, size, band) };
    for (let step = 0; step < UNDER_SEARCH.halvings; step++) {
      const middle = (near + far) / 2;
      if (isUnder(placed(middle), seat.under, size, band)) far = middle;
      else near = middle;
    }
    return placed(far);
  };

  /**
   * The camera's height for a seat that fits by distance: the lens's `height`, or, with a `heightRange` and an
   * `under` point, the highest height in the range that keeps the point out of the band at the fitted distance
   * (the least when even that does not, so the distance search backs off from there).
   * @param {SeatRule} seat
   * @param {SeatLens} lens
   * @param {function(number): SolvedSeat} seatAtHeight the seat at the fitted distance from a height, metres
   * @param {{h: number}} size the screen, CSS pixels
   * @param {number} band CSS pixels at the top of the screen that the interface covers
   * @returns {number} metres
   * @complexity O(UNDER_SEARCH.halvings)
   */
  const heightFor = (seat, lens, seatAtHeight, size, band) => {
    if (!lens.heightRange) return lens.height;
    const [least, most] = lens.heightRange;
    const keepsUnder = (height) => isUnder(seatAtHeight(height), seat.under, size, band);
    if (!seat.under || seat.anchor.at === undefined || !keepsUnder(least)) return least;
    if (keepsUnder(most)) return most;
    // The point is out of the band at `low` and in it at `high`: halve the gap, keeping that so.
    let [low, high] = [least, most];
    for (let step = 0; step < UNDER_SEARCH.halvings; step++) {
      const middle = (low + high) / 2;
      if (keepsUnder(middle)) low = middle;
      else high = middle;
    }
    return low;
  };

  /**
   * A seat at a place and a lens, tilted so that the anchor sits just under the interface's band, or at its own
   * share of the way down the screen.
   * @param {SeatRule} seat
   * @param {number[]} at the camera's place [x, y, z], metres
   * @param {number} fov vertical field of view, degrees
   * @param {{h: number}} size the screen, CSS pixels
   * @param {number} band CSS pixels at the top of the screen that the interface covers
   * @returns {SolvedSeat}
   */
  const tilted = (seat, at, fov, size, band) => {
    const halfFov = (fov / 2) * RADIANS;
    const anchorAngle = Math.atan((at[1] - seat.anchor.y) / Math.abs(seat.anchor.z - at[2]));
    const down = seat.anchor.at === undefined ? band / size.h : seat.anchor.at;
    const pitch = anchorAngle + Math.atan((1 - 2 * down) * Math.tan(halfFov));
    const lookDepth = Math.abs(seat.fit.z - at[2]);
    // A seat that fits by distance looks straight along the axis from its own side; a fixed place looks at x = 0.
    return { at, look: [seat.at ? 0 : at[0], at[1] - lookDepth * Math.tan(pitch), seat.fit.z], fov };
  };

  /**
   * Is a point of the centre line at or below the band from a solved seat?
   * @param {SolvedSeat} solved
   * @param {{y: number, z: number}} point metres
   * @param {{h: number}} size the screen, CSS pixels
   * @param {number} band CSS pixels at the top of the screen
   * @returns {boolean}
   */
  const isUnder = (solved, point, size, band) => clearanceUnder(solved, point, size, band) >= -UNDER_SEARCH.slackPixels;

  /**
   * How far a point of the centre line sits below the band's lower edge from a solved seat.
   * @param {SolvedSeat} solved
   * @param {{y: number, z: number}} point metres
   * @param {{h: number}} size the screen, CSS pixels
   * @param {number} band CSS pixels at the top of the screen
   * @returns {number} CSS pixels; negative when the point is inside the band
   */
  const clearanceUnder = (solved, point, size, band) => {
    // The height at the point's depth that is seen at the screen's centre: on the line from the camera to the look point.
    const alongAxis = (solved.at[2] - point.z) / (solved.at[2] - solved.look[2]);
    const centreHeight = solved.at[1] + (solved.look[1] - solved.at[1]) * alongAxis;
    return size.h / 2 - span(solved, { z: point.z, from: centreHeight, to: point.y }, size.h) - band;
  };

  /**
   * How tall something upright stands on screen from a solved seat: the pixels between two heights above a
   * point of the centre line. This is what a pixel grid is fitted to (`Kit.pixelGrid.fit`).
   * @param {SolvedSeat} solved
   * @param {{z: number, from?: number, to: number}} subject where it stands, and the heights of its foot (0) and its top
   * @param {number} screenHeight pixels (CSS, or device pixels for a drawing buffer)
   * @returns {number} pixels; negative when the subject is behind the camera
   * @complexity O(1)
   * @example Kit.seat.span(seat, { z: 1.4, to: 1.75 }, renderer.domElement.height)
   */
  const span = (solved, { z, from = 0, to }, screenHeight) => {
    const [ahead, below] = [Math.abs(solved.at[2] - solved.look[2]), solved.at[1] - solved.look[1]];
    const reach = Math.hypot(ahead, below);
    const [sinPitch, cosPitch] = [below / reach, ahead / reach];
    const away = Math.abs(solved.at[2] - z);
    /** A height's share of the half screen above the centre. */
    const share = (height) => {
      const rise = height - solved.at[1];
      return (rise * cosPitch + away * sinPitch) / ((away * cosPitch - rise * sinPitch) * Math.tan((solved.fov / 2) * RADIANS));
    };
    return ((share(to) - share(from)) * screenHeight) / 2;
  };

  /**
   * The screen rectangle of a ball of a radius round a point given in the camera's space.
   * @param {{x: number, y: number, z: number}} viewPoint the point in the camera's space (-z is ahead)
   * @param {number} radius world units
   * @param {{fov: number, near: number}} camera vertical field of view in degrees, and the near plane
   * @param {{w: number, h: number}} size the screen, CSS pixels
   * @returns {?{left: number, top: number, right: number, bottom: number}} null when the point is behind the near plane
   * @complexity O(1)
   */
  const disc = (viewPoint, radius, camera, size) => {
    const depth = -viewPoint.z;
    if (depth <= camera.near) return null;
    const pixelsPerUnit = size.h / (2 * Math.tan((camera.fov / 2) * RADIANS) * depth);
    const [centreX, centreY] = [size.w / 2 + viewPoint.x * pixelsPerUnit, size.h / 2 - viewPoint.y * pixelsPerUnit];
    return { left: centreX - radius * pixelsPerUnit, top: centreY - radius * pixelsPerUnit, right: centreX + radius * pixelsPerUnit, bottom: centreY + radius * pixelsPerUnit };
  };

  /** Questions asked of screen rectangles; every one takes null (a thing that is not on screen) and answers false or null. */
  const rect = {
    /** The rectangle that holds two others, or the one that exists. */
    union: (first, second) => (!first ? second : !second ? first : { left: Math.min(first.left, second.left), top: Math.min(first.top, second.top), right: Math.max(first.right, second.right), bottom: Math.max(first.bottom, second.bottom) }),
    /** Do two rectangles share any area? */
    overlaps: (first, second) => Boolean(first && second) && first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom,
    /** Is the rectangle wholly inside the screen? */
    isWhole: (given, size) => Boolean(given) && given.left > 0 && given.top > 0 && given.right < size.w && given.bottom < size.h,
    /** The part of a rectangle that is on the screen; null when none of it is. */
    cut(given, size) {
      if (!given) return null;
      const kept = { left: Math.max(0, given.left), top: Math.max(0, given.top), right: Math.min(size.w, given.right), bottom: Math.min(size.h, given.bottom) };
      return kept.left < kept.right && kept.top < kept.bottom ? kept : null;
    },
  };

  /**
   * @typedef {Object} SeatWatch
   * @property {function(boolean=): void} start begin (or, with false, stop) checking, from a clean count
   * @property {function(): boolean} isWatching
   * @property {function(*, function(): Object=): void} check run every promise against what is seen now;
   *   the second argument is called only for a promise's first break, and what it returns is kept as the note
   * @property {function(): {frames: number, broken: Object<string, number>, first: Object<string, Object>}} report
   *   frames checked, frames each promise was broken in, and the note of each first break
   */

  /**
   * Watches a table of promises.
   * @param {Object<string, function(*): boolean>} promises name -> a check that returns false when the promise is broken
   * @returns {SeatWatch}
   * @complexity check: O(promises)
   * @example
   * const watch = Kit.seat.watch({ 'the door is whole': (seen) => Kit.seat.rect.isWhole(seen.door, ctx.size) });
   * watch.start(); // then each frame: watch.check({ door: doorRect }, () => ({ room: room.id }));
   */
  const watch = (promises) => {
    const names = Object.keys(promises);
    let isOn = false;
    let frames = 0;
    let broken = {};
    let first = {};
    return {
      start(isWanted = true) {
        isOn = isWanted;
        frames = 0;
        broken = {};
        first = {};
      },
      isWatching: () => isOn,
      check(seen, note) {
        frames += 1;
        for (let index = 0; index < names.length; index++) {
          const name = names[index];
          if (promises[name](seen)) continue;
          broken[name] = (broken[name] || 0) + 1;
          if (!first[name]) first[name] = note ? note() : {};
        }
      },
      report: () => ({ frames, broken: { ...broken }, first: { ...first } }),
    };
  };

  Kit.seat = { solve, span, disc, rect, watch };
})();
