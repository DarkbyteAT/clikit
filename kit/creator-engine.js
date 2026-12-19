/**
 * Kit creator stage engine: the moving 3D character of the creator, drawn onto any renderer into any box. It bakes
 * the recipe it is handed, updates the figure with the fewest changes, sculpts its surfaces in slices of a frame,
 * plays the stage's idle and chosen performances, and fits an orthographic camera so the character stands in the
 * box it is told, wherever that box is on the canvas.
 *
 * Owns:  `Kit.creator.stageEngine`: the look view, the figure and its geometry cache, the camera and its fit, the
 *        performance player, the sculpt slicing and the measurements a tool reads.
 * Does not own: the edits (kit/creator-session.js, through the control host it flushes), where the camera looks
 *        (kit/creator-camera.js's director, which the caller steers), the renderer or the canvas (the caller's: the
 *        shell's page-wide one for the creator screen, a canvas of its own for Kit.creator.LookEditor), or any
 *        element.
 *
 * @layer adapters
 * @needs core rig look-settings look-view look-panel figure act creator-camera creator-perform
 */
(() => {
  if (!Kit.look || !Kit.look.view || !Kit.look.panel || !Kit.figure || !Kit.figure.build || !Kit.creator || !Kit.creator.camera) return;
  const { lookControls } = Kit.look.panel;

  /** The stage's backdrop: a calm mid slate that the toon tones read well against. */
  const BACKDROP_COLOR = 0x353c4b;
  /** The camera looks slightly down, orthographic, from this far (metres) in front of the figure. */
  const CAMERA = Object.freeze({ pitchDegrees: 8, distance: 12, near: 0.1, far: 40 });
  /** The look a stage starts in when the caller names none. */
  const OPENING_PRESET = 'toon';
  /** Seconds without an edit before the body's sculpted surfaces are made again (during a drag the skeleton bends them). */
  const SCULPT_DELAY_SECONDS = 0.18;
  /**
   * Sculpting takes this share of a frame's time, within [least, most] milliseconds: 6 ms of a 16 ms frame, and
   * more of a frame that is slow anyway (a software renderer), so the work ends in about the same wall time.
   */
  const SCULPT_SLICE = Object.freeze({ share: 0.4, least: 6, most: 60 });
  const MS_PER_SECOND = 1000;
  /** The longest frame the performance player is advanced by, seconds: a stalled frame is not played as a leap. */
  const LONGEST_FRAME_SECONDS = 0.1;
  /** Slider-to-figure latencies kept for the report (the newest this many). */
  const LATENCY_SAMPLES = 60;

  /**
   * @typedef {Object} StageEngine
   * @property {Object} look the look's controls (`Kit.look.panel.lookControls`): preset and knobs, as signals
   * @property {function(): void} noteInput a person touched a control: the next drawn change is timed from now
   * @property {function(): void} noteEdit an edit landed: sculpting waits for quiet again
   * @property {function(): Object[]} choices the performance picker's rows for the body drawn now
   * @property {function(number): void} update advance by `dt` seconds: the camera's easing and a slice of sculpting
   * @property {function({recipe: Object, area: {left: number, top: number, width: number, height: number}, size: {w: number, h: number}}): void} render
   *   apply queued control values, draw `recipe` with the fewest changes, and draw one frame with the character
   *   framed in `area` of a canvas of `size` (both CSS pixels)
   * @property {function(Object): boolean} isDrawn whether this recipe is the one on screen
   * @property {function(): Object} debugState what was measured: the apply, flush and sculpt times, the latencies, the view's and the figure's counters
   * @property {function(): void} dispose free the figure, the view and the cache
   */

  /**
   * Builds a stage engine.
   * @param {Object} options
   * @param {THREE.WebGLRenderer} options.renderer where it draws
   * @param {Object} options.catalog `Kit.body.catalog(...)`
   * @param {Object} options.editor `Kit.body.editor(catalog)`
   * @param {Object} options.session `Kit.creator.session(...)`: the recipe drawn is the caller's choice each frame
   * @param {Object} options.host `Kit.creator.controlHost(...)`: flushed before each frame
   * @param {Object} options.director `Kit.creator.camera.director()`
   * @param {string} [options.preset='toon'] the look it starts in
   * @param {?Object} [options.performing] a signal of the chosen performance's id, or null for a still character
   * @returns {StageEngine}
   * @complexity a frame is O(changed parts of the figure) to apply an edit plus one draw; sculpting is sliced to
   *   SCULPT_SLICE of a frame
   * @example
   * const engine = Kit.creator.stageEngine({ renderer, catalog, editor, session, host, director });
   * engine.render({ recipe: session.recipe(), area: { left: 0, top: 0, width: 400, height: 600 }, size: { w: 400, h: 600 } });
   */
  const stageEngine = ({ renderer, catalog, editor, session, host, director, preset = OPENING_PRESET, performing = null }) => {
    const bakery = catalog.bakery();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const view = Kit.look.view({ renderer, preset });
    const look = lookControls(view, preset);
    const cache = Kit.figure.geometryCache();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, CAMERA.near, CAMERA.far);
    let drawnRecipe = session.recipe();
    let bake = bakery.bakeRecipe(drawnRecipe);
    // Faces and clothes come through the figure's default hooks (`Kit.body.FIGURE_HOOKS`), which read the bake being drawn.
    const figure = Kit.figure.build(view, bake, { cache, sculpt: 'steps' });
    const latencies = [];
    const measurement = { applyMs: 0, flushMs: 0, inputToApplyMs: 0, applied: 0, sculptMs: 0, sculpted: 0, longestSliceMs: 0 };
    let lastInputAt = 0;
    let quietSeconds = SCULPT_DELAY_SECONDS;
    /** Time spent so far in the slices of the sculpt under way. */
    let sculptingMs = 0;
    /** The character is never still: the stage's player idles, and plays whatever the picker has chosen. */
    const player = performing && Kit.creator.stagePlayer ? Kit.creator.stagePlayer() : null;
    let lastFrameAt = performance.now();

    /** Draws a recipe with the fewest changes, and records what it cost. */
    const showRecipe = (recipe) => {
      const startedAt = performance.now();
      const next = bakery.bakeRecipe(recipe);
      // `settle: false`: a dial drag bends the sculpted surfaces at once; `update` sculpts them when the drag rests.
      figure.setBake(next, editor.changes(bake, next), { settle: false });
      bake = next;
      drawnRecipe = recipe;
      const finishedAt = performance.now();
      measurement.applyMs = finishedAt - startedAt;
      measurement.applied += 1;
      if (lastInputAt) {
        measurement.inputToApplyMs = finishedAt - lastInputAt;
        latencies.push(measurement.inputToApplyMs);
        if (latencies.length > LATENCY_SAMPLES) latencies.shift();
        lastInputAt = 0;
      }
    };

    const perform = (dt) => {
      performing.value = player.advance(dt, bake, performing.value);
      const motion = player.motion();
      Kit.rig.copy(motion.pose, figure.local);
      // A kick steps and a dive flies: the stage stays on the character.
      Kit.act.keepInPlace(motion, figure.local);
      figure.face(Kit.act.face(motion));
      figure.pose();
    };

    const fitCamera = (area, size) => {
      const window3d = director.windowFor(figure.measured, area.width / area.height);
      Object.assign(camera, Kit.creator.camera.boundsFor(window3d, area, size));
      camera.updateProjectionMatrix();
      const pitch = (CAMERA.pitchDegrees * Math.PI) / 180;
      camera.position.set(window3d.centerX, window3d.centerY + Math.sin(pitch) * CAMERA.distance, Math.cos(pitch) * CAMERA.distance);
      camera.lookAt(window3d.centerX, window3d.centerY, 0);
    };

    /** Notes a person's input: the time from it to the next drawn frame is measured. */
    const noteInput = () => {
      lastInputAt = lastInputAt || performance.now();
    };

    return {
      look,
      noteInput,
      /** Notes an edit: the sculpt waits until edits stop, and the time to the next frame is measured. */
      noteEdit() {
        quietSeconds = 0;
        noteInput();
      },
      /** What the character on stage can be set to do. @returns {Object[]} the performance choices */
      choices: () => Kit.creator.performanceChoices(bake),
      /** Moves the camera and sculpts a slice of the figure once edits have stopped. @param {number} dt seconds since the last update */
      update(dt) {
        director.step(dt, reducedMotion.matches);
        quietSeconds += dt;
        if (quietSeconds < SCULPT_DELAY_SECONDS || figure.isSettled()) return;
        // A slice a frame: the first sculpt of a page (cold code, about a second in all) never holds input.
        const startedAt = performance.now();
        const isDone = figure.settle(Math.min(SCULPT_SLICE.most, Math.max(SCULPT_SLICE.least, dt * MS_PER_SECOND * SCULPT_SLICE.share)));
        const sliceMs = performance.now() - startedAt;
        measurement.longestSliceMs = Math.max(measurement.longestSliceMs, sliceMs);
        sculptingMs += sliceMs;
        if (isDone) {
          measurement.sculptMs = sculptingMs;
          measurement.sculpted += 1;
          sculptingMs = 0;
        }
      },
      /**
       * Draws one frame: queued slider values become edits, the figure follows the recipe, the camera fits the box.
       * @param {{recipe: Object, area: {x: number, y: number, width: number, height: number}, size: {width: number, height: number}}} frame
       *   the recipe to show, the stage box and the canvas size, in CSS pixels
       */
      render({ recipe, area, size }) {
        // Slider values queued since the last frame become one edit each, then the figure follows: input to pixels in one frame.
        const flushStartedAt = performance.now();
        if (host.flush()) measurement.flushMs = performance.now() - flushStartedAt;
        if (recipe !== drawnRecipe) showRecipe(recipe);
        const now = performance.now();
        const dt = Math.min((now - lastFrameAt) / MS_PER_SECOND, LONGEST_FRAME_SECONDS);
        lastFrameAt = now;
        if (player) perform(dt);
        figure.root.rotation.y = Kit.look.stepYaw(director.state().yaw, view.settings().yawSteps);
        fitCamera(area, size);
        view.render(camera, { clearColor: BACKDROP_COLOR });
      },
      /** Whether this recipe is the one on stage. @param {Object} recipe @returns {boolean} */
      isDrawn: (recipe) => recipe === drawnRecipe,
      /** Timings, draw counts and the figure's counters, for tests and the bench. @returns {Object} */
      debugState: () => ({ measurement: { ...measurement, recentInputToApplyMs: latencies.slice() }, stats: view.stats(), figure: figure.counters() }),
      /** Frees the view, the figure and the look's listeners. */
      dispose() {
        look.stop();
        figure.dispose();
        view.dispose();
        cache.dispose();
      },
    };
  };

  Kit.creator = Object.assign(Kit.creator || {}, { stageEngine, STAGE_BACKDROP: BACKDROP_COLOR });
})();
