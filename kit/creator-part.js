/**
 * Kit creator part: the character creator's stage and tabs as one part that sits inside another screen, for a page
 * that makes a character's look as one step of its own work (a profile, a sign-up, a builder).
 *
 * Owns:  `Kit.creator.LookEditor`: a box holding the moving character (drag to turn, pinch, wheel or + and - to
 *        zoom, undo and redo, hold to compare, the performance picker) and the tabs built from the catalogue's
 *        schema, side by side when its own container is wide enough and the stage above the tabs when it is not.
 *        It draws onto a canvas of its own, sized to its stage, so it needs no screen of the shell and scrolls,
 *        moves and hides with the page around it. Every edit is handed to the page as a recipe and a share code.
 * Does not own: the name, saving, sharing and the look settings (the page holding it keeps those; the creator
 *        screen, kit/creator.js, draws them for itself), the drawn character (kit/creator-engine.js), the stage's
 *        controls (kit/creator-stage.js), the tabs (kit/creator-controls.js) or the edits (kit/creator-session.js).
 *
 * The conventions are Baldur's Gate 3's and Solasta's character creation (the figure stays in view while the
 * choices change beside it, turned by a drag) and D&D Beyond's builder (the look is one step among the others,
 * not a screen of its own).
 *
 * One LookEditor at a time on a page: its controls carry the creator's element ids.
 *
 * @layer adapters
 * @needs core ui ui/core body-recipe body-edit body-wardrobe creator-session creator-camera creator-perform creator-controls creator-stage creator-panels creator-engine
 */
(() => {
  if (!Kit.ui || !Kit.ui.html || !Kit.body || !Kit.body.wardrobe || !Kit.creator || !Kit.creator.stageEngine || !Kit.creator.ControlTabs || !Kit.creator.SetupView) return;
  const { html, css, classes, signal, useRef, useEffect, useSignal } = Kit.ui;

  /** The most device pixels a CSS pixel of the stage is drawn with: sharper than this costs fill rate for little gain (the shell's own cap). */
  const MOST_PIXEL_RATIO = 2;
  /** Room kept clear inside the stage above and below the character, CSS pixels: the rails start at the top. */
  const STAGE_INSET = Object.freeze({ top: 8, bottom: 8 });
  const MS_PER_SECOND = 1000;
  /** The longest step one frame advances the stage, seconds: a tab that was hidden does not leap on its return. */
  const LONGEST_FRAME_SECONDS = 0.1;
  /** The session's clock is the part's own and moves by at most this much a frame, milliseconds (as the screen's). */
  const CLOCK_STEP_MS = 100;

  /**
   * The character a part opens on when the page hands none: the catalogue's default person with every dial at its
   * default, or the first body type.
   * @param {Object} catalog
   * @param {Object} editor
   * @returns {Object} a recipe
   */
  const firstRecipe = (catalog, editor) => {
    const base = Kit.body.wardrobe.DEFAULT_PERSON;
    if (!base) return { species: catalog.speciesIds()[0], seed: 1 };
    return editor.schema(base).dials.reduce((recipe, dial) => editor.setDial(recipe, dial.id, dial.default), base);
  };

  /**
   * The recipe a part starts from: the page's recipe, or its share code read back, or the first recipe.
   * @param {Object} catalog
   * @param {Object} editor
   * @param {{recipe?: Object, code?: string}} given the page's props
   * @returns {Object} a recipe
   * @throws when a code is given that does not read back, saying why in the creator's own words
   */
  const startingRecipe = (catalog, editor, { recipe, code }) => {
    if (recipe) return recipe;
    if (typeof code === 'string' && code !== '') {
      const parsed = Kit.creator.parseShareCode(catalog, code);
      if (!parsed.ok) throw new Error('Kit.creator.LookEditor: the code does not read back: ' + parsed.message + '; fix: hand a code made by session.code(), or a recipe');
      return parsed.recipe;
    }
    return firstRecipe(catalog, editor);
  };

  /**
   * Everything a part holds that needs no canvas: made once, on its first drawing.
   * @param {{recipe?: Object, code?: string, onChange?: function(Object, string): void}} props
   * @returns {Object} the part's own pieces and signals
   */
  const makeParts = (props) => {
    const catalog = Kit.body.catalog(Kit.body.wardrobe.CATALOG);
    const editor = Kit.body.editor(catalog);
    const parts = { catalog, editor, clockMs: 0, engine: null, onChange: props.onChange };
    const session = Kit.creator.session({ catalog, editor, recipe: startingRecipe(catalog, editor, props), now: () => parts.clockMs });
    const director = Kit.creator.camera.director();
    const tab = signal(Kit.creator.SETUP_TAB);
    const held = signal(false);
    const speciesSignal = signal(session.recipe().species);
    const performing = Kit.creator.stagePlayer ? signal(Kit.creator.IDLE_PERFORMANCE) : null;
    const statusNow = () => {
      const { canUndo, canRedo, isChanged } = session.summary();
      return { canUndo, canRedo, isChanged };
    };
    const status = signal(statusNow());
    const afterEdit = () => {
      status.value = statusNow();
      speciesSignal.value = session.recipe().species;
      if (parts.engine) parts.engine.noteEdit();
      if (parts.onChange) parts.onChange(session.recipe(), session.code());
    };
    const host = Kit.creator.controlHost({ session, onEdit: afterEdit, onInput: () => parts.engine && parts.engine.noteInput() });
    return Object.assign(parts, { session, director, tab, held, speciesSignal, performing, status, host, actions: Kit.creator.editActions({ session, host, tab, director }) });
  };

  /**
   * Builds the renderer on the part's own canvas, the engine on it, and the frame loop; hands back the clean-up.
   * @param {Object} parts from makeParts
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLElement} stage the box the canvas fills
   * @param {Object} ready a signal set true once the first frame is drawn
   * @returns {function(): void} stops the loop and frees the renderer
   */
  const startDrawing = (parts, canvas, stage, ready) => {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MOST_PIXEL_RATIO));
    // The shell's colour handling, so the part's character looks as it does on the creator screen.
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const { catalog, editor, session, host, director, performing } = parts;
    const engine = Kit.creator.stageEngine({ renderer, catalog, editor, session, host, director, performing });
    parts.engine = engine;
    const size = { w: 1, h: 1 };
    const fit = () => {
      size.w = Math.max(1, stage.clientWidth);
      size.h = Math.max(1, stage.clientHeight);
      renderer.setSize(size.w, size.h, false);
    };
    const watcher = new ResizeObserver(fit);
    watcher.observe(stage);
    fit();
    let lastAt = performance.now();
    let frame = 0;
    const draw = (now) => {
      const dt = Math.min((now - lastAt) / MS_PER_SECOND, LONGEST_FRAME_SECONDS);
      lastAt = now;
      parts.clockMs += Math.min(dt * MS_PER_SECOND, CLOCK_STEP_MS);
      engine.update(dt);
      const area = { left: 0, top: STAGE_INSET.top, width: size.w, height: Math.max(1, size.h - STAGE_INSET.top - STAGE_INSET.bottom) };
      engine.render({ recipe: parts.held.value ? session.baseline() : session.recipe(), area, size });
      if (!ready.value) ready.value = true;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      engine.dispose();
      parts.engine = null;
      renderer.dispose();
      // A page may open and close the part many times: give its drawing context back at once, not when it is collected.
      renderer.forceContextLoss();
    };
  };

  /**
   * The look editor as a part of another screen. It fills the box its page gives it (give it a height).
   * @param {Object} props
   * @param {Object} [props.recipe] the character to start from
   * @param {string} [props.code] or its share code (`session.code()`, `Kit.creator.parseShareCode`); a code that does not read back throws, saying why
   * @param {function(Object, string): void} [props.onChange] called after every edit with the recipe and its share code
   * @param {string} [props.label='Look'] the part's name, said by a screen reader
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @returns {Object} a vnode
   * @complexity one drawing context and one figure while mounted; a frame is one draw plus the changed parts of the figure
   * @example
   * html`<div style="height: 560px"><${Kit.creator.LookEditor} code=${saved} onChange=${(recipe, code) => (look.value = code)} /></div>`
   */
  const LookEditor = (props) => {
    const { label = 'Look', id, class: className } = props;
    const partsRef = useRef(null);
    if (!partsRef.current) partsRef.current = makeParts(props);
    const parts = partsRef.current;
    // The page's latest callback, so a page that hands a new function each drawing is still the one told.
    parts.onChange = props.onChange;
    const canvas = useRef(null);
    const stage = useRef(null);
    const ready = useSignal(false);
    useEffect(() => startDrawing(parts, canvas.current, stage.current, ready), []);
    const app = { session: parts.session, catalog: parts.catalog, speciesSignal: parts.speciesSignal, actions: parts.actions };
    return html`<div id=${id} class=${classes('cr-part-flow', className)}>
      <section class="cr-part" role="group" aria-label=${label} data-ready=${ready.value ? '' : undefined}>
        <div class="cr-stage cr-part-stage" ref=${stage}>
          <canvas class="cr-part-canvas" ref=${canvas} aria-hidden="true"></canvas>
          <${Kit.creator.StageGestures} director=${parts.director} label="Character preview" />
          <${Kit.creator.StageRails}
            director=${parts.director}
            status=${parts.status}
            held=${parts.held}
            performance=${parts.performing}
            choices=${() => (parts.engine ? parts.engine.choices() : [])}
            onUndo=${parts.actions.undo}
            onRedo=${parts.actions.redo}
          />
        </div>
        <div class="cr-part-panel">
          <${Kit.creator.ControlTabs}
            host=${parts.host}
            selected=${parts.tab}
            onSelect=${parts.actions.selectTab}
            onRandomize=${parts.actions.randomizeGroup}
            setupView=${() => html`<${Kit.creator.SetupView} app=${app} />`}
          />
        </div>
      </section>
    </div>`;
  };

  css(`
    .cr-part-flow { container-type: inline-size; display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; }
    .cr-part {
      flex: 1 1 auto; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(200px, 1fr) minmax(0, 1.15fr);
      min-height: 0; overflow: hidden; border-radius: var(--radius-lg); color: var(--ink); font-family: var(--body); pointer-events: auto;
    }
    @container (min-width: 640px) { .cr-part { grid-template-columns: minmax(0, 1fr) minmax(300px, 44%); grid-template-rows: minmax(0, 1fr); } }
    .cr-part-stage { overflow: hidden; background: var(--panel); }
    .cr-part-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .cr-part .cr-rail { top: 8px; }
    .cr-part-panel { display: flex; flex-direction: column; min-height: 0; min-width: 0; background: color-mix(in srgb, var(--panel) 88%, transparent); }
    .cr-part-panel .cr-tabs .ui-tablist { border-radius: 0; }
  `);

  Kit.creator = Object.assign(Kit.creator || {}, { LookEditor });
})();
