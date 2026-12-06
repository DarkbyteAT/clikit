// Lampwick Table - the camera: where it looks, from how far, from which side and how steeply.
//
// Owns:  the camera's focus, distance, turn and tilt, easing between them, and the gestures that change turn,
//        tilt and zoom: a wheel, two fingers (pinch to zoom, twist to turn, slide up or down to tilt), a right-button
//        drag to turn, a shift- or middle-button drag to tilt, and keys (Q and E turn, R and F tilt, + and - zoom).
// Does not own: panning and every one-finger gesture (games/table.js through Kit.input), what is looked at
//        (games/table.js frames scenes and follows pieces), or any shared state: the camera is each viewer's own.
//
// Turning goes in steps of an eighth of a turn, so the grid always lies square or diagonal on screen and a player
// never loses which way is north. The compass key turns back to north. Tilt runs from a low, close view of the
// figures to straight down, where the table reads as a map.
(() => {
  const { damp, clamp } = Kit.math;
  const DEGREES = Math.PI / 180;

  /** Camera limits and feel. Angles in degrees, distances in world units (one cell is one unit). */
  const RIG = {
    TURN_STEP_DEGREES: 45,
    TILT_MIN: 32, // a low view along the table, for the figures
    TILT_MAX: 90, // straight down: the map
    TILT_STRAIGHT_DOWN_LIMIT: 89.5, // never exactly vertical, so "up" on screen stays the direction the camera faces
    TILT_STOPS: [58, 38, 72, 90], // the tilt key steps through these
    EASE_RATE: 8, // per second, smoothing of turn, tilt and zoom
    ZOOM_STEP: 1.3,
    WHEEL_ZOOM_PER_PIXEL: 0.0015, // a wheel notch (about 100 pixels) zooms by about 16 per cent
  };
  const GESTURE = {
    TWIST_RADIANS: 0.38, // two fingers turning this far turn the camera one step
    TILT_DEGREES_PER_PIXEL: 0.25,
    TURN_PIXELS: 90, // a right-button drag this far sideways turns one step
  };

  /**
   * A camera rig for one table.
   * @param {{tilt: number, minDistance: number, maxDistance: number}} options  the opening tilt and the zoom bounds
   * @returns {Object} the rig: state, place, turn, tilt, zoom, attach, setFree
   */
  function cameraRig({ tilt, minDistance, maxDistance }) {
    const state = { focus: { x: 0, z: 0 }, distance: 20, distanceGoal: 20, step: 0, yaw: 0, pitch: tilt, pitchGoal: tilt, isFree: true };
    const clampGoals = () => {
      state.distanceGoal = clamp(state.distanceGoal, minDistance, maxDistance);
      state.pitchGoal = clamp(state.pitchGoal, RIG.TILT_MIN, RIG.TILT_MAX);
    };
    const yawGoal = () => (state.isFree ? state.step * RIG.TURN_STEP_DEGREES * DEGREES : 0);

    /** Put the camera where the rig says, at once. */
    function place(camera) {
      const pitch = Math.min(state.pitch, RIG.TILT_STRAIGHT_DOWN_LIMIT) * DEGREES;
      const across = Math.cos(pitch) * state.distance;
      camera.position.set(state.focus.x + Math.sin(state.yaw) * across, Math.sin(pitch) * state.distance, state.focus.z + Math.cos(state.yaw) * across);
      camera.lookAt(state.focus.x, 0, state.focus.z);
      camera.updateMatrixWorld();
    }

    /** Ease turn, tilt and zoom toward their goals. */
    function ease(dt) {
      state.yaw = damp(state.yaw, yawGoal(), RIG.EASE_RATE, dt);
      state.pitch = damp(state.pitch, state.isFree ? state.pitchGoal : tilt, RIG.EASE_RATE, dt);
      state.distance = damp(state.distance, state.distanceGoal, RIG.EASE_RATE, dt);
    }

    const turn = (steps) => state.isFree && (state.step += steps);
    const tiltBy = (degrees) => {
      if (!state.isFree) return;
      state.pitchGoal += degrees;
      clampGoals();
    };
    /** Step to the next tilt stop after the current goal. */
    function nextTilt() {
      if (!state.isFree) return;
      const index = RIG.TILT_STOPS.findIndex((stop) => Math.abs(stop - state.pitchGoal) < 1);
      state.pitchGoal = RIG.TILT_STOPS[(index + 1) % RIG.TILT_STOPS.length];
    }
    /** Zoom by a factor of the distance: above 1 moves away. */
    function zoomBy(factor) {
      state.distanceGoal *= factor;
      clampGoals();
    }

    /**
     * Listen to the canvas for the gestures this rig owns.
     * @param {HTMLCanvasElement} canvas
     * @returns {{detach: function(): void, isBusy: function(): boolean}} isBusy: a gesture of the rig's is under way,
     *   so the table's own one-finger gesture must not also act on it
     */
    function attach(canvas) {
      const pointers = new Map();
      let gesture = null;
      const twoFingers = () => {
        const [first, second] = [...pointers.values()];
        return { spread: Math.hypot(first.x - second.x, first.y - second.y), angle: Math.atan2(second.y - first.y, second.x - first.x), middleY: (first.y + second.y) / 2 };
      };
      const onDown = (event) => {
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 2) gesture = { kind: 'two', twist: 0, ...twoFingers() };
        else if (event.button === 2) gesture = { kind: 'turn', x: event.clientX, travel: 0 };
        else if (event.button === 1 || (event.button === 0 && event.shiftKey)) gesture = { kind: 'tilt', y: event.clientY };
      };
      const onMove = (event) => {
        const pointer = pointers.get(event.pointerId);
        if (!pointer || !gesture) return;
        pointer.x = event.clientX;
        pointer.y = event.clientY;
        if (gesture.kind === 'two' && pointers.size === 2) {
          const now = twoFingers();
          zoomBy(gesture.spread / Math.max(now.spread, 1));
          let twist = now.angle - gesture.angle;
          if (twist > Math.PI) twist -= 2 * Math.PI;
          if (twist < -Math.PI) twist += 2 * Math.PI;
          gesture.twist += twist;
          if (Math.abs(gesture.twist) > GESTURE.TWIST_RADIANS) {
            turn(gesture.twist > 0 ? -1 : 1);
            gesture.twist = 0;
          }
          tiltBy((now.middleY - gesture.middleY) * GESTURE.TILT_DEGREES_PER_PIXEL);
          Object.assign(gesture, now);
        } else if (gesture.kind === 'turn') {
          gesture.travel += event.clientX - gesture.x;
          gesture.x = event.clientX;
          if (Math.abs(gesture.travel) > GESTURE.TURN_PIXELS) {
            turn(gesture.travel > 0 ? -1 : 1);
            gesture.travel = 0;
          }
        } else if (gesture.kind === 'tilt') {
          tiltBy((event.clientY - gesture.y) * GESTURE.TILT_DEGREES_PER_PIXEL);
          gesture.y = event.clientY;
        }
      };
      const onUp = (event) => {
        pointers.delete(event.pointerId);
        // Lifting one of two fingers ends the pinch; the finger left behind does nothing until it is lifted too.
        if (!pointers.size) gesture = null;
        else if (gesture && gesture.kind === 'two') gesture = { kind: 'after-two' };
      };
      const onWheel = (event) => {
        event.preventDefault();
        zoomBy(Math.exp(event.deltaY * RIG.WHEEL_ZOOM_PER_PIXEL));
      };
      const onKey = (event) => {
        if (event.target && /INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) return;
        const KEYS = { q: () => turn(1), e: () => turn(-1), r: () => tiltBy(8), f: () => tiltBy(-8), '+': () => zoomBy(1 / RIG.ZOOM_STEP), '=': () => zoomBy(1 / RIG.ZOOM_STEP), '-': () => zoomBy(RIG.ZOOM_STEP) };
        const action = KEYS[event.key.toLowerCase()];
        if (action) action();
      };
      const noMenu = (event) => event.preventDefault();
      /** @type {Array<[EventTarget, string, any, (Object|undefined)?]>} */
      const listeners = [[canvas, 'pointerdown', onDown], [canvas, 'pointermove', onMove], [canvas, 'pointerup', onUp], [canvas, 'pointercancel', onUp], [canvas, 'wheel', onWheel, { passive: false }], [canvas, 'contextmenu', noMenu], [window, 'keydown', onKey]];
      listeners.forEach(([target, type, handler, options]) => target.addEventListener(type, handler, options));
      return {
        detach: () => listeners.forEach(([target, type, handler]) => target.removeEventListener(type, handler)),
        isBusy: () => !!gesture,
      };
    }

    return {
      state,
      place,
      ease,
      turn,
      tiltBy,
      nextTilt,
      zoomBy,
      attach,
      /** Turn back to north. */
      north() {
        state.step = Math.round(state.step / 8) * 8;
      },
      /** Free: turn and tilt as the viewer likes. Fixed: the classic view, north up at the opening tilt. */
      setFree(isFree) {
        state.isFree = isFree;
      },
      /** The camera's turn in degrees (0 is north up), for a compass. */
      headingDegrees: () => state.yaw / DEGREES,
    };
  }

  Kit.tableParts = Object.assign(Kit.tableParts || {}, { cameraRig, CAMERA_RIG: RIG });
})();
