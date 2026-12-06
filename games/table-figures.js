// Lampwick Table - figures: the kit's rigged characters standing in for the table's pieces.
//
// Owns:  the table's look draft (which body, colour and held thing a piece gets, read from its token and sheet),
//        the fight moves the table plays (swing, shoot, cast, flinch), and one actor per piece: a Kit.figure with
//        its motion, walked, turned, posed and tipped over each frame.
// Does not own: where a piece stands or whether it is shown (games/table-board.js tokenViews moves the group the
//        actor follows), rules or shared state (kit/tabletop.js), or input (games/table.js).
//
// The look draft is a stand-in for a model reading a statblock: a table of rows matched against a piece's name and
// the names of its moves. A row is data; replacing the table replaces the draft. Every piece gets a body: a name no
// row matches gets the default for its kind, and the draft says which rows it used (`draft.reasons`).
(() => {
  const { TAU, damp } = Kit.math;

  // ---- tunables ----------------------------------------------------------------------------------------------------

  /** Figures are drawn larger than life against a 1-unit cell, as miniatures are, so a body reads from above. */
  const FIGURE_SCALE = 0.72;
  /** World units a figure stands tall at FIGURE_SCALE (a kit body is about 1.7 m). Labels sit above this. */
  const FIGURE_HEIGHT = 1.25;
  const MOTION = {
    WALK_CELLS_PER_SECOND: 2.6, // a walk, not a slide: the gait is read from the speed
    TURN_RATE: 9, // per second, how quickly a figure turns to face where it goes
    FALL_RATE: 2.4, // per second, how quickly a downed figure tips over
    FALL_ANGLE: Math.PI * 0.47, // how far it tips: lying down, not through the floor
  };
  /** Speeds of what flies from a shot or a spell, in cells per second, and how high its arc rises. */
  /** Glow of each kind of spell in flight. */
  const MISSILE_COLORS = { orb: 0x8fe0ff, mend: 0xf3d27a };
  const MISSILE = { ARROW_SPEED: 14, ORB_SPEED: 7, ARROW_ARC: 0.15, ORB_ARC: 0.35, LAUNCH_HEIGHT: 0.55 };
  /** Figure detail. 'medium' keeps a table of a dozen figures smooth on a phone. */
  const DETAIL_LEVEL = 'medium';
  const ATLAS_ROWS = 256;
  const AHEAD = Math.PI / 2; // an arm's "front" channel value that points it straight ahead (kit/act-moves.js)

  // ---- the look draft ----------------------------------------------------------------------------------------------

  /** Body rows: the first whose words match the piece's name wins. Species are nodes of the wardrobe catalogue. */
  const BODY_ROWS = [
    { words: /shade|wraith|ghost|warden|ghoul|lich/i, species: 'lanky', reason: 'a tall, thin body for something that haunts' },
    { words: /thorn|goblin|kobold|imp|gnome|dwarf|halfling/i, species: 'stout', reason: 'a short, sturdy body' },
    { words: /horn|tiefling|satyr|minotaur|demon/i, species: 'hornkin', reason: 'horns, from the name' },
  ];
  /** Bodies a player character is rolled from by its seed when no row names one. */
  const HERO_BODIES = ['person', 'person', 'stout', 'lanky', 'hornkin'];
  const CREATURE_BODY = 'lanky';

  /**
   * Gear rows: the first move whose name matches a row decides what the piece holds and the move it plays when it
   * acts. `part` is a part of the catalogue (null: an empty hand), `hand` the socket it fills.
   */
  const GEAR_ROWS = [
    { words: /bow|crossbow|sling|dart/i, part: 'bow', hand: 'handLeft', act: 'tableShoot', aim: 'foe', missile: 'arrow' },
    { words: /staff|club|mace|cudgel/i, part: 'staff', hand: 'handRight', act: 'tableSwing', aim: 'foe', missile: null },
    { words: /blade|sword|knife|dagger|axe|spear|chain|rapier|scimitar/i, part: 'shortBlade', hand: 'handRight', act: 'tableSwing', aim: 'foe', missile: null },
    { words: /claw|bite|lash|fist|slam|punch|tail/i, part: null, hand: null, act: 'tableSwing', aim: 'foe', missile: null },
    { words: /mend|heal|cure|bless|aid/i, part: null, hand: null, act: 'tableCast', aim: 'friend', missile: 'mend' },
    { words: /spark|bolt|fire|frost|ray|howl|spell|curse|hex|light|blast/i, part: null, hand: null, act: 'tableCast', aim: 'foe', missile: 'orb' },
  ];
  /** What a move no row names does: a swing at the nearest foe. */
  const DEFAULT_MOVE = { act: 'tableSwing', aim: 'foe', missile: null };

  /**
   * Cloth dyes of the wardrobe (kit/body-wardrobe.js PALETTES.dyes, by index) with the hue each sits at, so a
   * piece wears the colour its token is drawn in. Hue 0..1; null for the neutrals, picked by lightness instead.
   */
  const DYES = [
    { index: 0, hue: 0.62 }, // navy
    { index: 1, hue: 0.98 }, // crimson
    { index: 2, hue: 0.36 }, // forest
    { index: 3, hue: 0.13 }, // mustard
    { index: 4, hue: 0.8 }, // plum
    { index: 5, hue: 0.49 }, // teal
    { index: 6, hue: 0.06 }, // rust
    { index: 9, hue: 0.57 }, // sky
    { index: 10, hue: 0.21 }, // olive
  ];
  const DARK_DYE = 7; // charcoal, for colours with almost no hue
  const GREY_SATURATION = 0.15;

  /** The token colour "#rrggbb" as hue, saturation, lightness (0..1 each). */
  function hslOf(hex) {
    const color = new THREE.Color(hex);
    const hsl = {};
    color.getHSL(hsl);
    return { hue: hsl.h, saturation: hsl.s, lightness: hsl.l };
  }
  /** The dye nearest a token's colour, around the hue circle. */
  function dyeFor(hex) {
    const { hue, saturation } = hslOf(hex);
    if (saturation < GREY_SATURATION) return DARK_DYE;
    const around = (dye) => Math.min(Math.abs(dye.hue - hue), 1 - Math.abs(dye.hue - hue));
    return DYES.reduce((best, dye) => (around(dye) < around(best) ? dye : best)).index;
  }
  /** A whole-number seed from a piece's id, so a piece looks the same on every screen and every visit. */
  function seedOf(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
    return (hash >>> 0) % 100000;
  }

  /**
   * @typedef {Object} LookDraft
   * @property {Object} recipe     a Recipe of the table's catalogue
   * @property {Object<string, {act: string, aim: string, missile: string|null}>} moveOf  move name -> what it looks like played
   * @property {string[]} reasons  which rows were used, in words, for whoever reviews the draft
   */
  /**
   * Draft a look for a piece from what the table knows of it.
   * @param {string} id       the token id (seeds the body)
   * @param {Object} token    cleaned Token: name, color, kind
   * @param {Object} sheet    cleaned Sheet: moves
   * @returns {LookDraft}
   */
  function draftLook(id, token, sheet) {
    const seed = seedOf(id);
    const bodyRow = BODY_ROWS.find((row) => row.words.test(token.name));
    const species = bodyRow ? bodyRow.species : token.kind === 'pc' ? HERO_BODIES[seed % HERO_BODIES.length] : CREATURE_BODY;
    const moves = sheet.moves || [];
    const gearOf = (move) => GEAR_ROWS.find((row) => row.words.test(move.name)) || null;
    const moveOf = Object.fromEntries(moves.map((move) => [move.name, (({ act, aim, missile }) => ({ act, aim, missile }))(gearOf(move) || DEFAULT_MOVE)]));
    const held = moves.map(gearOf).find((row) => row && row.part) || null;
    const overrides = { 'fill:hat': null, 'fill:handLeft': null, 'fill:handRight': null, 'fill:back': null, 'color:top': dyeFor(token.color) };
    if (held) overrides['fill:' + held.hand] = held.part;
    const reasons = [bodyRow ? bodyRow.reason : `the ${token.kind === 'pc' ? 'hero' : 'creature'} default body`, held ? `holds a ${held.part} for "${moves.find((move) => gearOf(move) === held).name}"` : 'empty hands'];
    return { recipe: { species, seed, overrides }, moveOf, reasons };
  }

  // ---- the table's catalogue: the wardrobe plus a bow ---------------------------------------------------------------

  /** A bow, as a part of the same data every held thing in the wardrobe is. */
  const BOW = {
    fits: ['grip'],
    label: 'Bow',
    bones: [
      { name: 'grip', roles: ['root'], at: [0, 0, 0.02], tail: [0, 0.05, 0], girth: 0.03, shape: { kind: 'capsule', radius: 0.02 }, paint: 'gear' },
      { name: 'limbUp', parent: 'grip', at: [0, 0.05, 0], tail: [0, 0.32, -0.1], girth: 0.022, shape: { kind: 'capsule', radius: 0.014, taper: 0.5 }, paint: 'gear' },
      { name: 'limbDown', parent: 'grip', at: [0, 0, 0], tail: [0, -0.35, -0.1], girth: 0.022, shape: { kind: 'capsule', radius: 0.014, taper: 0.5 }, paint: 'gear' },
      { name: 'string', parent: 'grip', at: [0, 0.36, -0.11], tail: [0, -0.71, 0], girth: 0.006, shape: { kind: 'capsule', radius: 0.004 }, paint: 'accent' },
    ],
  };

  // ---- the fight moves ---------------------------------------------------------------------------------------------

  /** Moves the kit does not have yet, written as rows of the same data as its wave and bow. `contact` is the share of the move at which it lands. */
  const FIGHT_MOVES = [
    { id: 'tableSwing', label: 'Swing', seconds: 0.95, needs: { atLeast: { arms: 1 } }, side: 'right', contact: 0.45, keys: [
      { at: 0.28, ease: 'out', shift: [0, -0.03, -0.05], turn: [0, -0.3, 0], spine: [-0.05, -0.45, 0], head: [0, 0.4, 0], armRight: [2.5, 0.15, 0.85, 0.6] },
      { at: 0.42, ease: 'in', shift: [0, -0.06, 0.16], turn: [0.12, 0.3, 0], spine: [0.22, 0.45, 0], head: [0, -0.3, 0], armRight: [1.05, AHEAD + 0.7, 1, 0.1] },
      { at: 0.62, shift: [0, -0.06, 0.18], turn: [0.14, 0.35, 0], spine: [0.26, 0.5, 0], head: [0, -0.35, 0], armRight: [0.7, AHEAD + 0.95, 0.95, 0.1] },
      { at: 0.95, ease: 'settle' },
    ] },
    { id: 'tableShoot', label: 'Shoot', seconds: 1.25, needs: { atLeast: { arms: 2 } }, contact: 0.6, keys: [
      { at: 0.22, ease: 'out', turn: [0, -0.55, 0], head: [0, 0.55, 0], armLeft: [AHEAD, AHEAD + 0.55, 1, 0], armRight: [AHEAD - 0.1, AHEAD + 0.85, 0.75, 0.4] },
      { at: 0.55, turn: [0, -0.6, 0], spine: [-0.04, 0, 0], head: [0, 0.6, 0], armLeft: [AHEAD, AHEAD + 0.6, 1, 0], armRight: [AHEAD + 0.1, AHEAD + 1.25, 0.3, 1.3] },
      { at: 0.6, ease: 'out', turn: [0, -0.6, 0], head: [0, 0.6, 0], armLeft: [AHEAD, AHEAD + 0.6, 1, 0], armRight: [AHEAD + 0.2, AHEAD - 0.2, 0.85, 1.1] },
      { at: 0.82, turn: [0, -0.5, 0], head: [0, 0.5, 0], armLeft: [AHEAD - 0.15, AHEAD + 0.55, 1, 0], armRight: [AHEAD, AHEAD - 0.3, 0.85, 1] },
      { at: 1, ease: 'settle' },
    ] },
    { id: 'tableCast', label: 'Cast', seconds: 1.2, needs: { atLeast: { arms: 2 } }, contact: 0.5, keys: [
      { at: 0.3, ease: 'out', shift: [0, -0.07, -0.04], spine: [0.18, 0, 0], head: [0.15, 0, 0], arms: [0.7, AHEAD + 0.45, 0.45, 0.5], face: { talk: 'open' } },
      { at: 0.5, ease: 'in', shift: [0, 0.04, 0.12], spine: [-0.12, 0, 0], head: [-0.1, 0, 0], armLeft: [AHEAD + 0.05, AHEAD, 1, 0], armRight: [AHEAD + 0.05, AHEAD, 1, 0] },
      { at: 0.72, shift: [0, 0.02, 0.08], spine: [-0.08, 0, 0], armLeft: [AHEAD - 0.1, AHEAD, 0.95, 0], armRight: [AHEAD - 0.1, AHEAD, 0.95, 0], face: { talk: 'rest' } },
      { at: 1, ease: 'settle' },
    ] },
    { id: 'tableFlinch', label: 'Flinch', seconds: 0.55, needs: { needs: ['spine', 'head'] }, keys: [
      { at: 0.15, ease: 'out', shift: [0, -0.02, -0.12], turn: [-0.18, 0, 0], spine: [-0.25, 0, 0], head: [-0.25, 0, 0], face: { blink: 'closed' } },
      { at: 1, ease: 'settle', face: { blink: 'open' } },
    ] },
  ];
  const CONTACT = Object.fromEntries(FIGHT_MOVES.map((move) => [move.id, move.contact]));
  // The kit keeps one repertoire for the page (kit/act.js), and a second define of an id throws; define once.
  FIGHT_MOVES.filter((move) => !Kit.act.REPERTOIRE[move.id]).forEach(({ contact, ...spec }) => Kit.act.define(spec));

  // ---- the cast of one table ---------------------------------------------------------------------------------------

  /**
   * Everything figures need on one table: the inline look view in the game's scene, the catalogue, and actors.
   * @param {Object} ctx  the game context
   * @returns {{actor: function(string, Object, Object): Object, prepare: function(): void, dispose: function(): void}}
   */
  function figureCast(ctx) {
    const view = Kit.look.view({ renderer: ctx.renderer, preset: 'toon', atlasRows: ATLAS_ROWS, scene: ctx.scene });
    const wardrobe = Kit.body.wardrobe.CATALOG;
    const catalog = Kit.body.catalog({ ...wardrobe, parts: { ...wardrobe.parts, bow: BOW } });
    const bakery = catalog.bakery({ capacity: 32 });
    const actors = new Set();

    /**
     * One piece's figure. Follows a point given each frame; walks when that point moves.
     * @param {string} id
     * @param {Object} token
     * @param {Object} sheet
     */
    function actor(id, token, sheet) {
      const draft = draftLook(id, token, sheet);
      const bake = bakery.bakeRecipe(draft.recipe);
      const figure = Kit.figure.build(view, bake, { level: DETAIL_LEVEL });
      figure.root.scale.setScalar(FIGURE_SCALE);
      const motion = Kit.act.cast(Kit.motion.state(bake, Kit.act.character()), draft.recipe.seed);
      // How tall this body stands, in world units, measured once at rest: a label goes just above its head.
      figure.root.updateMatrixWorld(true);
      const restHeight = new THREE.Box3().setFromObject(figure.root).max.y;
      const standingHeight = Number.isFinite(restHeight) && restHeight > 0 ? restHeight : FIGURE_HEIGHT;
      // A new piece faces the camera's default side, so faces are what a table first sees.
      const state = { x: 0, z: 0, heading: 0, wantHeading: 0, fall: 0, isDown: false, isPlaced: false, isShown: true, lift: 0 };
      const self = {
        id,
        draft,
        figure,
        /** Stand at a world point this frame (x, z), lifted by `lift`; a change of place is walked. */
        follow(x, z, lift, dt) {
          if (!state.isPlaced) {
            Object.assign(state, { x, z, isPlaced: true });
            Kit.motion.place(motion, x / FIGURE_SCALE, 0, z / FIGURE_SCALE, state.heading);
          }
          const stepX = x - state.x, stepZ = z - state.z;
          if (Math.hypot(stepX, stepZ) > 1e-4) state.wantHeading = Math.atan2(stepX, stepZ);
          state.x = x;
          state.z = z;
          state.lift = lift;
          let turn = state.wantHeading - state.heading;
          turn = ((((turn + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
          state.heading += turn * (1 - Math.exp(-MOTION.TURN_RATE * dt));
          Kit.motion.advance(motion, dt, x / FIGURE_SCALE, 0, z / FIGURE_SCALE, state.heading);
          Kit.rig.copy(motion.pose, figure.local);
          state.fall = damp(state.fall, state.isDown ? 1 : 0, MOTION.FALL_RATE, dt);
          figure.root.position.set(x, lift, z);
          figure.root.rotation.set(0, state.heading, 0);
          figure.root.rotateZ(state.fall * MOTION.FALL_ANGLE);
          figure.face(Kit.act.face(motion));
          figure.pose();
        },
        /** Turn to face a world point. */
        face(x, z) {
          state.wantHeading = Math.atan2(x - state.x, z - state.z);
        },
        /**
         * Play an act at a world point; calls `onContact` when it lands. A body the act needs more of than it has
         * (a bow with no second arm) still lands, without the move, so the table never waits on a look.
         */
        act(actId, at, onContact) {
          if (at) {
            self.face(at.x, at.z);
            Kit.act.lookAt(motion, at.x / FIGURE_SCALE, 0.6, at.z / FIGURE_SCALE);
          }
          const isPlayable = !!Kit.act.REPERTOIRE[actId] && !Kit.act.refusal(actId, bake.plan);
          if (isPlayable) Kit.act.play(motion, actId);
          const delay = isPlayable ? (CONTACT[actId] || 0) * Kit.act.REPERTOIRE[actId].seconds : 0;
          if (onContact) ctx.after(delay, onContact);
        },
        flinch: () => !state.isDown && !Kit.act.refusal('tableFlinch', bake.plan) && Kit.act.play(motion, 'tableFlinch'),
        setDown(isDown) {
          state.isDown = isDown;
        },
        setShown(isShown) {
          figure.root.visible = isShown;
        },
        /** How tall it stands at rest, in world units. */
        height: () => standingHeight,
        /** Where it stands now, in the world. */
        position: () => ({ x: state.x, z: state.z }),
        dispose() {
          figure.dispose();
          actors.delete(self);
        },
      };
      actors.add(self);
      return self;
    }

    return {
      actor,
      /** Call once a frame before the scene is drawn. */
      prepare: () => view.prepare(ctx.camera),
      dispose() {
        [...actors].forEach((one) => one.dispose());
        view.dispose();
      },
    };
  }

  /**
   * What flies from a shot or a spell: an arrow or a glowing orb on a shallow arc, then a burst where it lands.
   * @param {Object} ctx
   * @returns {{launch: function(string, Object, Object, function(): void): void, update: function(number): void, clear: function(): void}}
   */
  function missiles(ctx) {
    const { make } = ctx;
    let flying = [];
    const remove = (missile) => {
      if (missile.mesh.parent) missile.mesh.parent.remove(missile.mesh);
      missile.mesh.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) child.material.dispose();
      });
    };
    return {
      /**
       * @param {string} kind     'arrow' or 'orb'
       * @param {{x: number, z: number}} from  world point
       * @param {{x: number, z: number}} to    world point
       * @param {function(): void} onLand
       */
      launch(kind, from, to, onLand) {
        const isArrow = kind === 'arrow';
        const glowColor = MISSILE_COLORS[kind] || MISSILE_COLORS.orb;
        const mesh = isArrow
          ? make.cyl(0.03, 0.03, 0.55, make.mat(0xd8c8a0, { fresh: true, rough: 0.6 }), { parent: null, seg: 6 })
          : make.sphere(0.12, make.mat(glowColor, { fresh: true, emissive: glowColor, emissiveIntensity: 2.2 }), { parent: null });
        if (!isArrow) make.glow(glowColor, 0.9, { parent: mesh, opacity: 0.6 });
        ctx.scene.add(mesh);
        const distance = Math.hypot(to.x - from.x, to.z - from.z);
        flying.push({ mesh, from, to, isArrow, color: glowColor, progress: 0, seconds: Math.max(0.15, distance / (isArrow ? MISSILE.ARROW_SPEED : MISSILE.ORB_SPEED)), arc: isArrow ? MISSILE.ARROW_ARC : MISSILE.ORB_ARC, onLand });
      },
      update(dt) {
        flying = flying.filter((missile) => {
          missile.progress = Math.min(1, missile.progress + dt / missile.seconds);
          const share = missile.progress;
          const x = missile.from.x + (missile.to.x - missile.from.x) * share, z = missile.from.z + (missile.to.z - missile.from.z) * share;
          const y = MISSILE.LAUNCH_HEIGHT + Math.sin(share * Math.PI) * missile.arc * Math.hypot(missile.to.x - missile.from.x, missile.to.z - missile.from.z);
          const before = missile.mesh.position.clone();
          missile.mesh.position.set(x, y, z);
          // An arrow points along its flight: the cylinder's long axis (y) is turned onto the direction of travel.
          if (missile.isArrow && share > 0) {
            const direction = missile.mesh.position.clone().sub(before);
            if (direction.lengthSq() > 1e-8) missile.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
          }
          if (share < 1) return true;
          remove(missile);
          ctx.fx.burst({ x, y, z }, { count: missile.isArrow ? 6 : 14, color: missile.isArrow ? 0xe8d9b0 : missile.color, speed: missile.isArrow ? 1.6 : 2.6, life: 0.4, size: 0.06 });
          missile.onLand();
          return false;
        });
      },
      clear() {
        flying.forEach(remove);
        flying = [];
      },
    };
  }

  Kit.tableParts = Object.assign(Kit.tableParts || {}, { figureCast, missiles, draftLook, FIGURE_HEIGHT, FIGURE_MOVES: FIGHT_MOVES.map((move) => move.id) });
})();
