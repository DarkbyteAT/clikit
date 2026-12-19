/**
 * Kit creator: the `creator` screen (`Kit.play('creator')`, "Character Maker" in the menu). A character editor for
 * the wardrobe catalogue, generated from data: the 3D character on a stage (drag to turn, pinch or buttons to
 * zoom, the camera moves to the body area being edited), and a panel of tabs whose controls are built from
 * `editor.schema` (sliders for dials, swatches for colours, option cards for parts).
 *
 * Owns:  the screen: which pieces are composed and how (session, control host, camera director, stage engine,
 *        saves), the per-frame loop (which recipe is drawn, into which box of the page), the layout stylesheet, the
 *        draft that survives leaving the screen, and the measurements a tool can read (`debugState`).
 * Does not own: any piece it composes: edits and history (kit/creator-session.js), the rows and controls
 *        (kit/creator-rows.js, creator-controls.js), the stage's controls (kit/creator-stage.js), the drawn
 *        character (kit/creator-engine.js), dialogs and the Setup tab (kit/creator-panels.js), saves
 *        (kit/creator-slots.js), the camera maths (kit/creator-camera.js), the look (kit/look-*.js), the figure
 *        (kit/figure*.js) and what a character is (kit/body-*.js). The same pieces sit inside another screen as
 *        `Kit.creator.LookEditor` (kit/creator-part.js).
 *
 * Layout: portrait puts the stage above the panel; landscape puts the stage left and the panel right. Both are
 * one CSS grid, so the screen has no layout code. The 3D canvas fills the page and the camera is fitted to the
 * stage element's box, so it follows the layout.
 *
 * Registered like a game, so the shell gives it a HUD, a back button and clean-up. It draws its own frame (`render`).
 *
 * @layer screens
 * @needs core ui ui/core ui/layout ui/dialog ui/notice body-recipe body-edit body-wardrobe look-settings creator-session creator-slots creator-camera creator-perform creator-controls creator-stage creator-panels creator-theme creator-engine
 */
(() => {
  if (!Kit.ui || !Kit.ui.html || !Kit.body || !Kit.body.wardrobe || !Kit.creator || !Kit.creator.ControlTabs || !Kit.creator.SetupView || !Kit.creator.THEME || !Kit.creator.stageEngine)
    return;
  const { html, signal, css } = Kit.ui;

  /**
   * The character a first visit opens on: the catalogue's default person with every dial at its default (a
   * dressed, friendly character rather than a random roll), or the first body type when there is none.
   * @param {Object} catalog
   * @param {Object} editor from `Kit.body.editor(catalog)`
   * @returns {Object} a recipe
   * @complexity O(dials)
   */
  const openingRecipe = (catalog, editor) => {
    const base = Kit.body.wardrobe.DEFAULT_PERSON;
    if (!base) return { species: catalog.speciesIds()[0], ...OPENING_RECIPE };
    return editor.schema(base).dials.reduce((recipe, dial) => editor.setDial(recipe, dial.id, dial.default), base);
  };

  // ---- tunables -------------------------------------------------------------------------------------------------------

  /** Height of the shell's top bar the character must stay clear of, and the room the look chips take under it, CSS pixels. */
  const STAGE_INSET = Object.freeze({ top: 52, bottom: 56 });
  /** The preset a first visit starts in. */
  const OPENING_PRESET = 'toon';
  /** The character a first visit starts with when the catalogue names no default person: the first body type, seed 1. */
  const OPENING_RECIPE = Object.freeze({ seed: 1 });
  /** The key the screen's own save holds the draft under (the character, its name and its look), so leaving does not lose it. */
  const DRAFT_KEY = 'draft';
  /** A change is written to the draft after this many seconds of quiet. */
  const DRAFT_DELAY_SECONDS = 1.5;
  /** Share of the screen the panel takes: the height in portrait, the width in landscape (CSS clamp bounds). */
  const PANEL_SIZE = Object.freeze({ portraitHeight: 'clamp(300px, 50dvh, 520px)', landscapeWidth: 'clamp(320px, 44vw, 460px)' });
  const MS_PER_SECOND = 1000;
  /** The most one frame advances the session's clock, milliseconds: a stalled frame is not a pause by the person. */
  const CLOCK_STEP_MS = 100;

  css(`
    .cr-root { position: fixed; inset: 0; display: grid; grid-template-rows: minmax(0, 1fr) ${PANEL_SIZE.portraitHeight}; grid-template-columns: minmax(0, 1fr); pointer-events: none; color: var(--ink); font-family: var(--body); }
    .cr-failed { place-items: center; padding: 72px 24px 24px; pointer-events: auto; }
    .cr-panel { pointer-events: auto; display: flex; flex-direction: column; min-height: 0; min-width: 0; background: var(--panel); border-top: var(--border) solid var(--line); padding-bottom: env(safe-area-inset-bottom, 0px); }
    @media (orientation: landscape) {
      .cr-root { grid-template-rows: minmax(0, 1fr); grid-template-columns: minmax(0, 1fr) ${PANEL_SIZE.landscapeWidth}; }
      .cr-panel { border-top: 0; border-left: var(--border) solid var(--line); padding-top: 8px; }
    }
  `);

  /**
   * Reads the draft a visit left behind: a character code, a name and a look preset. Anything damaged is ignored.
   * @param {Object} save `ctx.save`
   * @param {Object} catalog
   * @returns {{recipe: ?Object, name: ?string, preset: string}}
   */
  const restoreDraft = (save, catalog) => {
    const draft = save.get(DRAFT_KEY, null);
    const parsed = draft && typeof draft.code === 'string' ? Kit.creator.parseShareCode(catalog, draft.code) : { ok: false };
    const preset = draft && Kit.look.PRESETS[draft.preset] ? draft.preset : OPENING_PRESET;
    return { recipe: parsed.ok ? parsed.recipe : null, name: draft && typeof draft.name === 'string' ? draft.name : null, preset };
  };

  /** The root of the screen: the stage on one side, the panel on the other. */
  const CreatorRoot = ({ app }) =>
    html`<div class="cr-root" id="cr-root">
      <section class="cr-stage" aria-label="Character stage" ref=${(element) => (app.stageElement = element)}>
        <${Kit.creator.StageGestures} director=${app.director} label="Character preview" />
        <${Kit.creator.StageTitle} status=${app.status} held=${app.held} />
        <${Kit.creator.StageRails} director=${app.director} status=${app.status} held=${app.held} performance=${app.performing} choices=${app.choices} onUndo=${app.actions.undo} onRedo=${app.actions.redo} />
        <${Kit.creator.LookChips} controls=${app.look} />
      </section>
      <section class="cr-panel" id="cr-panel" aria-label="Character controls">
        <${Kit.creator.ControlTabs}
          host=${app.host}
          selected=${app.tab}
          onSelect=${app.actions.selectTab}
          onRandomize=${app.actions.randomizeGroup}
          setupView=${() => html`<${Kit.creator.SetupView} app=${app} />`}
        />
      </section>
    </div>`;

  /**
   * Builds the screen, or a message saying why it could not start.
   * @param {Object} ctx the shell context
   * @returns {Object} `{ update, render, dispose, debugState, session, host, director }` (only `update` and `dispose` when it could not start)
   */
  const createCreator = (ctx) => {
    try {
      return buildCreator(ctx);
    } catch (error) {
      // A broken catalogue or a missing piece must not leave a blank screen: say what happened and let the person go back.
      ctx.ui.mount(html`<div class="cr-root cr-failed"><${Kit.ui.Empty} title="Character Maker could not start" text=${error.message} /></div>`);
      return { update() {}, dispose() {} };
    }
  };

  /** Builds the working screen; `createCreator` wraps it so a failure shows as a message. */
  const buildCreator = (ctx) => {
    const { renderer, size } = ctx;
    const catalog = Kit.body.catalog(Kit.body.wardrobe.CATALOG);
    const editor = Kit.body.editor(catalog);
    const draft = restoreDraft(ctx.save, catalog);
    // The session's clock is the screen's own: it advances with drawn frames, never by more than `CLOCK_STEP_MS` a
    // frame, so a renderer that stalls is not mistaken for the person pausing between two nudges of a control.
    let screenMs = 0;
    const session = Kit.creator.session({ catalog, editor, recipe: draft.recipe || openingRecipe(catalog, editor), name: draft.name || undefined, now: () => screenMs });
    const slots = Kit.creator.slots(ctx.save);
    const director = Kit.creator.camera.director();

    // ---- state the interface reads ----
    const held = signal(false);
    const tab = signal(Kit.creator.SETUP_TAB);
    const speciesSignal = signal(session.recipe().species);
    const nameSignal = signal(session.name());
    const performing = Kit.creator.stagePlayer ? signal(Kit.creator.IDLE_PERFORMANCE) : null;
    const titleCase = (id) => id.charAt(0).toUpperCase() + id.slice(1);
    const statusNow = () => {
      const { canUndo, canRedo, isChanged } = session.summary();
      return { canUndo, canRedo, isChanged, name: session.name(), speciesLabel: titleCase(session.recipe().species) };
    };
    const status = signal(statusNow());
    let isDraftDirty = false;
    let quietSeconds = 0;
    /** Set once the engine is built, below: the host only calls back after a person has touched a control. */
    let engine = null;

    const afterEdit = () => {
      status.value = statusNow();
      speciesSignal.value = session.recipe().species;
      isDraftDirty = true;
      quietSeconds = 0;
      engine.noteEdit();
    };
    const host = Kit.creator.controlHost({ session, onEdit: afterEdit, onInput: () => engine.noteInput() });

    // ---- the 3D view ----
    engine = Kit.creator.stageEngine({ renderer, catalog, editor, session, host, director, preset: draft.preset, performing });
    const look = engine.look;

    // ---- what the buttons do ----
    const describeSlot = (slot) => {
      const parsed = Kit.creator.parseShareCode(catalog, slot.code);
      return parsed.ok ? { chips: Kit.creator.chipColors(editor, parsed.recipe), speciesLabel: titleCase(parsed.recipe.species), problem: null } : { chips: [], speciesLabel: '', problem: parsed.message };
    };
    const openSlot = (slot) => {
      const parsed = Kit.creator.parseShareCode(catalog, slot.code);
      if (!parsed.ok) return Kit.ui.notify(parsed.message, { tone: 'bad' });
      host.act(() => session.load(parsed.recipe, slot.name));
      nameSignal.value = session.name();
      return Kit.ui.notify(`Opened ${session.name()}.`, { tone: 'good' });
    };
    const importCode = (text) => {
      let result = { ok: false, message: '' };
      host.act(() => (result = session.importCode(text)));
      if (result.ok) Kit.ui.notify('Character loaded from the code.', { tone: 'good' });
      return result;
    };
    const actions = {
      ...Kit.creator.editActions({ session, host, tab, director }),
      setName(text) {
        session.setName(text);
        status.value = statusNow();
        isDraftDirty = true;
        quietSeconds = 0;
      },
      openSaves: () =>
        Kit.ui.openDialog({
          title: 'Saved characters',
          variant: 'sheet',
          body: (close) => html`<${Kit.creator.SavesBody} slots=${slots} describe=${describeSlot} current=${() => ({ name: session.name(), code: session.code() })} onOpen=${openSlot} close=${close} />`,
        }),
      openShare: () => Kit.ui.openDialog({ title: 'Share code', body: (close) => html`<${Kit.creator.ShareBody} code=${() => session.code()} onImport=${importCode} close=${close} />` }),
    };
    const app = {
      session,
      catalog,
      host,
      director,
      status,
      held,
      performing,
      choices: engine.choices,
      tab,
      look,
      speciesSignal,
      nameSignal,
      actions,
      stageElement: null,
      watched: false,
    };
    ctx.ui.mount(html`<${CreatorRoot} app=${app} />`);

    // ---- the frame ----
    /** The part of the screen the character is framed in: the stage box less the top bar and the look chips. */
    let stageBox = { left: 0, top: 0, width: size.w, height: size.h };
    const measureStage = () => {
      if (!app.stageElement) return;
      const box = app.stageElement.getBoundingClientRect();
      stageBox = { left: box.left, top: box.top + STAGE_INSET.top, width: box.width, height: Math.max(1, box.height - STAGE_INSET.top - STAGE_INSET.bottom) };
    };
    const stageWatcher = new ResizeObserver(measureStage);
    const watchStage = () => {
      if (app.stageElement && !app.watched) {
        app.watched = true;
        stageWatcher.observe(app.stageElement);
        measureStage();
      }
    };

    const saveDraft = () => {
      ctx.save.set(DRAFT_KEY, { code: session.code(), name: session.name(), preset: look.preset.value });
      isDraftDirty = false;
    };
    const wantedRecipe = () => (held.value ? session.baseline() : session.recipe());

    return {
      update(dt) {
        screenMs += Math.min(dt * MS_PER_SECOND, CLOCK_STEP_MS);
        quietSeconds += dt;
        if (isDraftDirty && quietSeconds >= DRAFT_DELAY_SECONDS) saveDraft();
        engine.update(dt);
      },
      render() {
        watchStage();
        engine.render({ recipe: wantedRecipe(), area: stageBox, size });
      },
      dispose() {
        if (isDraftDirty) saveDraft();
        stageWatcher.disconnect();
        engine.dispose();
      },
      session,
      host,
      director,
      slots,
      debugState: () => ({
        recipe: session.recipe(),
        name: session.name(),
        species: session.recipe().species,
        tab: tab.value,
        preset: look.preset.value,
        isComparing: held.value,
        performance: performing ? performing.value : null,
        canUndo: session.canUndo(),
        canRedo: session.canRedo(),
        camera: director.state(),
        cameraTarget: director.target(),
        drawnIsCurrent: engine.isDrawn(wantedRecipe()),
        ...engine.debugState(),
      }),
    };
  };

  Kit.register({
    id: 'creator',
    kind: 'maker',
    name: 'Character Maker',
    tagline: 'Build a 3D character from head to hem, then share its code',
    hook: 'Sliders, swatches and parts generated from the catalogue; randomise, lock, save and share',
    color: '#86d9c3',
    order: 990,
    theme: Kit.creator.THEME,
    create: createCreator,
  });
})();
