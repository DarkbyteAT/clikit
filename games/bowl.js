/**
 * Lantern Lanes (`bowl`): night bowling on a riverside lane where the pins are paper lanterns, for a team of three
 * who take the frames in turn. Swipe up to roll: how fast your thumb is moving when it lets go is the pace, where
 * it starts is where your bowler stands, the way it points is the line, and curling the end of the swipe puts
 * hook on the ball, which bites when it leaves the oil.
 *
 * Depth plan (games/README.md: deep at three timescales; `make sim GAME=bowl` checks the pacing over hours):
 *   Seconds (mastery):  one swipe carries four things (stance, line, pace, hook) and the oil decides when the hook
 *                       turns, so the same swipe that strikes on one lane leaves a split on another.
 *   Minutes (decisions): before each game, which oil pattern (more coins per point on harder oil) and which ball
 *                       (more hook carries more pins and is harder to steer); in the pro shop after a game, Grip
 *                       against Arm against Touch, each a trade (more hook, less control; more pace, less hook;
 *                       finer aim, shorter reach).
 *   Hours (the long arc): lifetime strikes and spares open short and long oil, which ask for a different line and a
 *                       different ball; balls are bought once and change how the lane plays.
 *
 * Owns:  the scene (lane, oil sheen, gutters, lanterns, ball, aim line, the ghost line that teaches), the team on
 *        the approach (wardrobe characters through Kit.figure, bowling with the kit's `bowl` performance and
 *        cheering with `cheer`), the camera's path down the lane, the HUD and its scorecard, the how-to-play
 *        sheet, feedback (sound, shake, floaters, coaching cues), keyboard play, the theme and the phase flow
 *        (howto -> choosing -> aiming -> delivering -> rolling -> showing -> over).
 * Does not own: any rule or tunable of play, the team's rows or the coaching cues (games/bowl-rules.js, which also
 *        runs headless), reading the swipe (Kit.fling), the knocks between ball and pins (Kit.discs), how a
 *        delivery moves and when the ball leaves the hand (Kit.act's `bowl` row, its `release` mark and its
 *        `holds`), where a hand is (Kit.figure.boneAt), costs and unlocks (Kit.upgrades, Kit.profile).
 */
(() => {
  const RULES = window.BOWL_RULES;
  const { LANE, BALL, PIN, PIN_LAYOUT, PIN_COUNT, ROLL, OIL_PATTERNS } = RULES;
  const { clamp } = Kit.math;

  // =====================================================================================================================
  // LOOK AND FEEL TABLES
  // =====================================================================================================================

  const COLORS = {
    skyTop: 0x0d1030,
    skyBottom: 0x2a1840,
    lane: 0x8a5a32,
    approach: 0x6e4526,
    oil: 0x9fd3ff,
    gutter: 0x1a1426,
    wall: 0x2c2140,
    lantern: 0xffb04a,
    lanternFallen: 0x6a3a22,
    ball: 0x3b7dd8,
    arrow: 0xffe2a8,
    aim: 0xfff1c9,
    ghost: 0xbfe6ff,
    spark: 0xffd27a,
    water: 0x101a3a,
  };

  /** Lane drawing, metres. The lane slab is a little longer than the playing length so the pin deck has a floor. */
  const SCENE = {
    laneThickness: 0.08,
    deckExtra: 1.6, // metres of lane drawn behind the head pin
    approachLength: 5, // metres drawn behind the foul line, where the team stands
    approachWidth: 4, // metres: the floor the team stands on, wider than the lane
    wallHeight: 0.35,
    arrowDistance: 4.6, // metres: the targeting arrows, as on a real lane
    arrowSpacing: 0.13, // metres between arrows across the lane
    arrowCount: 7,
    aimLength: 6, // metres of aim line drawn ahead of the ball while aiming
    lanternSegments: 12,
    lanternStrandCount: 26, // lanterns on the strings over the lane
    lanternStrandHeight: 2.6,
    sparkCount: 26,
    fog: [18, 48], // metres: where the night haze starts and where it hides everything
    water: { width: 40, length: 80, depth: 0.4, centreZ: -10 }, // metres: the river the lane is built over
    film: 0.004, // metres: thickness of flat overlays (the oil sheen, the aim line), just clear of the lane
    edgeInset: 0.02, // metres: the oil stops this short of each edge of the boards
    gutterDrop: 0.06, // metres the gutter floor sits below the lane
    gutterFloor: 0.02, // metres: thickness of the gutter floor
    wallThickness: 0.06,
    wallSink: 0.08, // metres the side wall sits below the lane surface
    arrowSize: { radius: 0.035, length: 0.12 },
    arrowStagger: 0.15, // metres each arrow out from the centre sits further down the lane, as on a real lane
    strandOffset: 1.1, // metres from the centre to each string of lanterns
    strandSag: 0.15, // metres the strings dip between their posts
    strandWaves: 4, // sags along the length of the lane
    strandBeyondPins: 2, // metres the strings run past the pins
    strandLantern: { radius: 0.09, widthSegments: 8, heightSegments: 6 },
    triangleSides: 3,
    aimWidth: 0.02,
  };

  /** Pin silhouette as (radius, height) points for a lathe, metres: base, belly, neck, head, crown. */
  const PIN_PROFILE = [
    [0.0, 0],
    [0.026, 0],
    [0.045, 0.04],
    [0.06, 0.11],
    [0.055, 0.17],
    [0.03, 0.24],
    [0.024, 0.27],
    [0.032, 0.32],
    [0.026, 0.36],
    [0.0, 0.38],
  ];

  /**
   * The team on the approach. A wardrobe person at `scale` stands about 1.75 m (as in Spot Kick). The bowler
   * starts `approachStart` metres behind the foul line (a four-step approach) and the delivery's travel carries
   * them to the line. `handOffset` is how far the bowling hand is from the body's centre at the release, so the
   * bowler stands that far inside the line the player chose. Teammates wait at the side, `bench` metres out.
   */
  const TEAM_LOOK = {
    scale: 1.6,
    preset: 'toon',
    approachStart: 2.3,
    lineShort: 0.15, // metres short of the foul line the slide ends
    handOffset: 0.2,
    bench: [
      { x: -1.45, z: 1.6, heading: 0.6 * Math.PI },
      { x: 1.5, z: 2.1, heading: -0.62 * Math.PI },
    ],
    sculptSliceMs: 4, // milliseconds per frame given to sculpting a character still being made
    facingPins: Math.PI, // heading that faces down the lane (0 faces +Z, the camera)
  };
  /** Recipe overrides for anyone on the lane: empty hands (the ball is the only thing carried), no coat or pack. */
  const EMPTY_HANDS = Object.freeze({ 'fill:outerwear': null, 'fill:back': null, 'fill:handLeft': null, 'fill:handRight': null });

  /**
   * The camera's path: behind and above the bowler while aiming, riding behind the ball down the lane, then
   * holding on the pins. Positions and look points in metres.
   */
  const CAMERA = {
    // High enough that the bowler (a big-headed toon person) stands below the arrows, not over the lane.
    aim: { position: [0, 5, 9], target: [0, 0, -12] },
    follow: { back: 3, up: 1.15, lookAhead: 4 },
    nearestToPins: 3.6, // metres in front of the head pin the camera stops riding with the ball
    smoothing: 5, // per second: how quickly the camera eases to where it wants to be
    fov: 52,
  };

  /** Fall of a knocked lantern: seconds to lie down, and how far it lies over (radians). */
  const FALL = { seconds: 0.3, lean: 1.45 };
  /** Where an unused instance is parked, out of sight under the river, metres. */
  const PARKED_Y = -50;
  /** Pause on the result before the next turn, seconds. */
  const SHOW_SECONDS = 1.4;
  /**
   * Feel. A hit counts as a clatter worth a sound above `clatterSpeed` m/s, and three at once is the loudest
   * clatter; each pin that falls gives a small shake; the roll's sound rises with its pace.
   */
  const FEEL = { clatterSpeed: 0.6, loudestClatter: 3, clatterPitch: 1.4, clatterPitchSpread: 0.3, gutterVolume: 0.4, pinShake: 0.06, strikeShake: 0.35, rollPitch: 0.7, rollPitchByPower: 0.5, releaseBuzzMs: 10 };
  /** Physics steps a slow frame may catch up on before the roll slows down instead (a hitch, not a spiral). */
  const MOST_STEPS_PER_FRAME = 8;

  /**
   * The ghost line that teaches: an example throw drawn on the lane as glowing dots, sampled every `every`
   * seconds of its roll. It breathes (unless the player asked for reduced motion) and fades with each good roll.
   */
  const GHOST = { thrown: { power: 0.75, angle: 0, curve: 0.6, stance: -0.3 }, every: 0.12, most: 24, radius: 0.03, opacity: 0.55, breathe: 0.25, breathsPerSecond: 0.8 };

  /**
   * Keyboard play (and two taps): ←/→ step where the bowler stands, ↑/↓ add or take away hook, Space or Enter
   * starts the pace gauge and a second press rolls at the pace it shows. The gauge sweeps up and down once per
   * `gaugeSeconds`.
   */
  const KEYS = { stanceStep: 0.2, hookStep: 0.25, gaugeSeconds: 1.6 };

  /** Strike and spare words, and what a good game is called on the results card. */
  const WORDS = { strike: 'STRIKE', spare: 'SPARE', miss: 'Miss', fine: 200, good: 120 };

  const HOW_TO_PLAY = [
    ['Swipe up', 'roll the ball'],
    ['Swipe speed', 'pace: faster hits harder'],
    ['Where the swipe starts', 'where your bowler stands'],
    ['Curl the end of the swipe', 'hook: it turns once off the oil'],
    ['Aim for', 'the gap just right of the front lantern'],
    ['Keys', '← → stand, ↑ ↓ hook, Space twice to roll'],
  ];

  const THEME = {
    skin: 'glass',
    fonts: ['Fraunces:wght@600;800', 'Nunito:wght@700;800'],
    tokens: {
      '--display': '"Fraunces", Georgia, serif',
      '--body': '"Nunito", system-ui, sans-serif',
      '--panel': 'rgba(24, 16, 44, 0.88)',
      '--ink': '#fff3dc',
      '--dim': '#e2c9a3',
      '--line': 'rgba(255, 176, 74, 0.55)',
      '--accent': '#ffb04a',
      '--accent-ink': '#2a1638',
      '--radius': '10px',
      '--stat-size': '20px',
      '--floater': '#ffe2a8',
    },
    layout: { stats: 'top-center', actions: 'bottom' },
    css: `
      & .bowl-card { position: absolute; left: 50%; top: calc(env(safe-area-inset-top, 0px) + 64px); transform: translateX(-50%); display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); width: min(96vw, 520px); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--panel); font: 700 13px var(--body); color: var(--ink); pointer-events: none; }
      & .bowl-frame { display: grid; grid-template-rows: auto auto; border-left: 1px solid var(--line); min-height: 36px; }
      & .bowl-frame:first-child { border-left: 0; }
      & .bowl-frame.is-now { background: rgba(255, 176, 74, 0.22); box-shadow: inset 0 -3px 0 var(--accent); }
      & .bowl-marks { display: flex; justify-content: flex-end; gap: 2px; padding: 1px 3px; min-height: 15px; color: var(--dim); }
      & .bowl-marks b { font-weight: 800; color: var(--ink); text-decoration: underline; }
      & .bowl-total { text-align: center; font: 800 14px var(--display); }
      & .bowl-where { position: absolute; left: 50%; top: calc(env(safe-area-inset-top, 0px) + 108px); transform: translateX(-50%); padding: 4px 10px; border-radius: 999px; background: var(--panel); font: 800 14px var(--body); color: var(--ink); pointer-events: none; white-space: nowrap; }
      & .bowl-keys { position: absolute; left: 50%; bottom: calc(env(safe-area-inset-bottom, 0px) + 84px); transform: translateX(-50%); padding: 6px 12px; border-radius: 8px; background: var(--panel); font: 700 14px var(--body); color: var(--ink); pointer-events: none; white-space: nowrap; }
      & .bowl-keys[hidden] { display: none; }
      & .hint { bottom: calc(env(safe-area-inset-bottom, 0px) + 140px); max-width: 82vw; padding: 8px 14px; border: 1px solid var(--line); background: var(--panel); color: var(--ink); font: 800 16px/1.25 var(--body); text-align: center; }
      & .action { min-height: 48px; min-width: 120px; }
      & .action b { font: 800 16px var(--body); }
      & .toast { font-family: var(--display); font-weight: 800; letter-spacing: 0.04em; }
      & .modal-card .rows span { color: var(--dim); }
      & .modal-card .rows b { text-align: right; }
      & .primary, & .choice { min-height: 48px; }
    `,
  };

  // =====================================================================================================================
  // DRAWING HELPERS
  // =====================================================================================================================

  /**
   * The camera's wish for a moment: where it sits and where it looks.
   * @param {?number} ballZ metres; null while nothing rolls (the aiming view)
   * @returns {{position: number[], target: number[]}}
   */
  const cameraWish = (ballZ) => {
    if (ballZ === null) return CAMERA.aim;
    const view = CAMERA.follow;
    const ridingZ = Math.max(ballZ, -LANE.length + CAMERA.nearestToPins);
    return { position: [0, view.up, ridingZ + view.back], target: [0, 0, ridingZ - view.lookAhead] };
  };

  /** The heading a fallen pin lies along, as the instanced mesh's turn about y (it tips towards its own -z). */
  const turnForHeading = (heading) => -heading;

  /** Marks for the card: X and / are bold and underlined, so a strike reads without its colour. */
  const markNode = (h, mark) => (mark === 'X' || mark === '/' ? h('b', null, mark) : h('span', null, mark));

  /** Does the player ask for less motion (no shake, no breathing ghost, no sparks, cuts instead of glides)? */
  const prefersReducedMotion = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  /**
   * The points of the example roll the ghost line draws: the rules' own roll, so the line is a true one.
   * @param {Object} ballRow
   * @param {Object} pattern
   * @param {Object} stats
   * @returns {Array<{x: number, z: number}>} metres
   */
  const ghostPath = (ballRow, pattern, stats) => {
    const roll = RULES.createRoll({ launch: RULES.launchOf(GHOST.thrown, ballRow, stats), pattern, standing: [] });
    const stepsPerDot = Math.round(GHOST.every / ROLL.step);
    return Array.from({ length: GHOST.most * stepsPerDot }).reduce((points, _unused, step) => {
      if (roll.ball.z > -LANE.length && !roll.isGutter) RULES.stepRoll(roll);
      if (step % stepsPerDot === 0 && roll.ball.z > -LANE.length) points.push({ x: roll.ball.x, z: roll.ball.z });
      return points;
    }, []);
  };

  // =====================================================================================================================
  // THE TEAM ON THE APPROACH
  // =====================================================================================================================

  /**
   * One member of the team: a wardrobe character built from its row, with its own performer.
   * @param {Object} view a Kit.look view
   * @param {Object} catalog the wardrobe catalogue
   * @param {Object} bakery
   * @param {Object} row a RULES.TEAM row
   * @returns {Object} `{ row, figure, motion, place, stand(x, z, heading), bowl(lineZ), cheer(), update(dt) }`
   */
  const teamMember = (view, catalog, bakery, row) => {
    const recipe = catalog.table([{ species: row.species, weight: 1 }]).roll(row.seed, 0);
    const dressed = { ...recipe, overrides: { ...recipe.overrides, ...EMPTY_HANDS, 'color:top': row.top } };
    const figure = Kit.figure.build(view, bakery.bakeRecipe(dressed), { level: 'auto', sculpt: 'steps' });
    figure.root.scale.setScalar(TEAM_LOOK.scale);
    const motion = Kit.act.cast(Kit.motion.state(figure.bake, Kit.act.character({ fidgets: [] })), row.seed);
    const place = { x: 0, z: 0, heading: 0 };
    const offset = [0, 0];
    const inFigure = (metres) => metres / TEAM_LOOK.scale;
    return {
      row,
      figure,
      motion,
      place,
      /** Stands them somewhere at rest, facing a way (radians, 0 faces the camera). */
      stand(x, z, heading) {
        Object.assign(place, { x, z, heading });
        Kit.act.base(motion, null);
        Kit.act.stop(motion, 0);
        Kit.act.takeRootMotion(motion, offset);
        Kit.act.lookAhead(motion);
        Kit.motion.place(motion, inFigure(x), 0, inFigure(z), heading);
      },
      /** The delivery: the approach to the line at `lineZ` with the bowling hand the row says. */
      bowl(lineZ) {
        Kit.act.play(motion, 'bowl', { line: [inFigure(place.x), 0, inFigure(lineZ)], side: row.hand, fade: 0.1 });
      },
      cheer: () => Kit.act.play(motion, 'cheer', { fade: 0.15 }),
      slump: () => Kit.act.play(motion, 'slump', { fade: 0.15 }),
      /** Advances the body and draws it. */
      update(dt) {
        Kit.motion.advance(motion, dt, inFigure(place.x), 0, inFigure(place.z), place.heading);
        Kit.rig.copy(motion.pose, figure.local);
        figure.root.position.set(place.x, 0, place.z);
        figure.root.rotation.set(0, place.heading, 0);
        figure.face(Kit.act.face(motion));
        figure.pose();
      },
    };
  };

  // =====================================================================================================================
  // GAME
  // =====================================================================================================================

  /**
   * Builds one session of play.
   * @param {Object} ctx the kit's game context
   * @returns {{update: function(number): void, render: function(): void, dispose: function(): void, debugState: function(): Object}}
   */
  const create = (ctx) => {
    const { make, input, fx, sfx, ui, save, camera, THREE, renderer } = ctx;
    const models = RULES.createModels(save);
    const isStill = prefersReducedMotion();

    // ---- scene ----
    make.stage({ sky: [COLORS.skyTop, COLORS.skyBottom], fog: SCENE.fog });
    camera.fov = CAMERA.fov;
    camera.updateProjectionMatrix();
    const laneLength = LANE.length + SCENE.deckExtra;
    make.box(LANE.halfWidth * 2, SCENE.laneThickness, laneLength, COLORS.lane, { at: [0, -SCENE.laneThickness / 2, -laneLength / 2] });
    make.box(SCENE.approachWidth, SCENE.laneThickness, SCENE.approachLength, COLORS.approach, { at: [0, -SCENE.laneThickness / 2, SCENE.approachLength / 2] });
    make.box(SCENE.water.width, SCENE.film, SCENE.water.length, COLORS.water, { at: [0, -SCENE.water.depth, SCENE.water.centreZ], shadow: false });
    // A unit-long sheet, stretched to the pattern's oil length by drawOil.
    const oilSheen = make.box(LANE.halfWidth * 2 - SCENE.edgeInset * 2, SCENE.film, 1, make.unlit(COLORS.oil, { transparent: true, opacity: 0.16 }), { at: [0, SCENE.film / 2, 0], shadow: false });
    [-1, 1].forEach((side) => {
      const gutterX = side * (LANE.halfWidth + LANE.gutterWidth / 2);
      make.box(LANE.gutterWidth, SCENE.gutterFloor, laneLength, COLORS.gutter, { at: [gutterX, -SCENE.gutterDrop, -laneLength / 2], shadow: false });
      const wallX = side * (LANE.halfWidth + LANE.gutterWidth + SCENE.wallThickness / 2);
      make.box(SCENE.wallThickness, SCENE.wallHeight, laneLength, COLORS.wall, { at: [wallX, SCENE.wallHeight / 2 - SCENE.wallSink, -laneLength / 2] });
    });
    // Targeting arrows: a bowler aims at these, not at the pins 18 metres away.
    const arrows = make.instanced(new THREE.ConeGeometry(SCENE.arrowSize.radius, SCENE.arrowSize.length, SCENE.triangleSides), make.unlit(COLORS.arrow), SCENE.arrowCount);
    Array.from({ length: SCENE.arrowCount }, (_, index) => index - (SCENE.arrowCount - 1) / 2).forEach((offset, index) => {
      // Laid flat (a quarter turn of lean) and pointing down the lane (a half turn of heading).
      arrows.placeTilted(index, offset * SCENE.arrowSpacing, SCENE.film, -SCENE.arrowDistance - Math.abs(offset) * SCENE.arrowStagger, 1, Math.PI, -Math.PI / 2);
    });
    arrows.commit();
    // Strings of lanterns over the lane, one draw call.
    const strand = make.instanced(new THREE.SphereGeometry(SCENE.strandLantern.radius, SCENE.strandLantern.widthSegments, SCENE.strandLantern.heightSegments), make.unlit(COLORS.lantern), SCENE.lanternStrandCount);
    Array.from({ length: SCENE.lanternStrandCount }, (_, index) => index).forEach((index) => {
      const side = index % 2 === 0 ? -1 : 1;
      const along = Math.floor(index / 2) / (SCENE.lanternStrandCount / 2);
      const sag = Math.abs(Math.sin(along * Math.PI * SCENE.strandWaves)) * SCENE.strandSag;
      strand.place(index, side * SCENE.strandOffset, SCENE.lanternStrandHeight - sag, -along * (LANE.length + SCENE.strandBeyondPins));
    });
    strand.commit();

    // The pins: lathe-turned paper lanterns, one instanced mesh; a knocked lantern dims and lies down.
    const pinGeometry = new THREE.LatheGeometry(PIN_PROFILE.map(([radius, height]) => new THREE.Vector2(radius, height)), SCENE.lanternSegments);
    const pins = make.instanced(pinGeometry, make.mat(0xffffff, { emissive: COLORS.lantern, emissiveIntensity: 0.55 }), PIN_COUNT, { shadow: true });
    const litColor = make.color(COLORS.lantern);
    const fallenColor = make.color(COLORS.lanternFallen);
    const ball = make.sphere(BALL.radius, make.mat(COLORS.ball, { roughness: 0.25, metalness: 0.2 }), { at: [0, BALL.radius, LANE.releaseZ] });
    const aimLine = make.box(SCENE.aimWidth, SCENE.film, SCENE.aimLength, make.unlit(COLORS.aim, { transparent: true, opacity: 0.55 }), { shadow: false });
    aimLine.visible = false;
    const ghostMaterial = make.unlit(COLORS.ghost, { transparent: true, opacity: GHOST.opacity });
    const ghost = make.instanced(new THREE.SphereGeometry(GHOST.radius, 6, 4), ghostMaterial, GHOST.most);

    // ---- the team: wardrobe characters in a look view drawn over the lane ----
    const view = Kit.look.view({ renderer, preset: TEAM_LOOK.preset });
    const catalog = Kit.body.catalog(Kit.body.wardrobe.CATALOG);
    const bakery = catalog.bakery({ capacity: RULES.TEAM.length });
    const team = RULES.TEAM.map((row) => teamMember(view, catalog, bakery, row));
    const handPoint = new THREE.Vector3();

    // ---- HUD ----
    const scoreStat = ui.stat('Score', 0);
    const coinStat = ui.stat('Coins', models.wallet.get());
    models.wallet.on(() => coinStat.set(models.wallet.get()));
    const card = ui.el('div', 'bowl-card');
    const where = ui.el('div', 'bowl-where');
    const keysReadout = ui.el('div', 'bowl-keys');
    keysReadout.hidden = true;
    const hint = ui.hint('');
    hint.hide();

    // ---- state ----
    let pattern = OIL_PATTERNS[0];
    let ballRow = RULES.ownedBalls(models)[0];
    let game = RULES.createGame();
    let coach = RULES.createCoach();
    /** @type {?Object} the roll in progress (BowlRoll) */
    let roll = null;
    /** The throw being delivered: kept from the swipe until the hand lets go of the ball. */
    let pendingThrow = null;
    let lastKnocked = [];
    let shownCue = null;
    /** Seconds since each fallen pin began to fall, for its fall animation. */
    let fallAges = {};
    let unsimulatedSeconds = 0;
    let isHowToOpen = false;
    /** The last swipe as Kit.fling read it, for playtests that check a gesture landed as meant. */
    let lastSwipe = null;
    /** Keyboard aim: where the bowler stands (-1..1), the hook (-1..1) and the pace gauge (null when not charging). */
    const keyAim = { stance: 0, curve: 0, gaugeSeconds: null };
    const cameraTarget = new THREE.Vector3(...CAMERA.aim.target);
    const cameraPosition = new THREE.Vector3();
    const throwing = Kit.fling.gesture();

    const bowler = () => team[RULES.TEAM.indexOf(RULES.bowlerFor(game.rolls))];
    /** The x the bowler stands at so their hand comes through on the stance the player chose. */
    const bowlerXFor = (member, stance) => stance * LANE.stanceHalfWidth - (member.row.hand === 'left' ? -1 : 1) * TEAM_LOOK.handOffset;

    /** Puts the team in place for a turn: the bowler on the approach, the others on the bench. */
    const lineUp = () => {
      const up = bowler();
      up.stand(bowlerXFor(up, keyAim.stance), TEAM_LOOK.approachStart, TEAM_LOOK.facingPins);
      team.filter((member) => member !== up).forEach((member, index) => member.stand(TEAM_LOOK.bench[index].x, TEAM_LOOK.bench[index].z, TEAM_LOOK.bench[index].heading));
    };

    /** Paints the oil sheen to the pattern's length and names where we are and who is up. */
    const drawOil = () => {
      oilSheen.scale.z = pattern.oilLength;
      oilSheen.position.z = -pattern.oilLength / 2;
    };
    const drawWhere = () => {
      const up = bowler().row;
      where.textContent = up.name + ' is up · ' + pattern.name + ' · ' + ballRow.name;
    };

    /** Draws the ghost line, as faint as the player's success has made it (gone once the coach goes quiet). */
    const drawGhost = (time) => {
      const fade = coach.isQuiet ? 0 : 1 - coach.goodInARow / RULES.COACH.quietAfterGood;
      const breath = isStill ? 1 : 1 - GHOST.breathe + GHOST.breathe * Math.sin(time * Math.PI * 2 * GHOST.breathsPerSecond);
      ghostMaterial.opacity = GHOST.opacity * fade * breath;
      ghost.visible = fade > 0 && (flow.state === 'aiming' || flow.state === 'howto');
    };
    const placeGhost = () => {
      const points = ghostPath(ballRow, pattern, RULES.readStats(models));
      Array.from({ length: GHOST.most }, (_, index) => index).forEach((index) => {
        const point = points[index];
        if (point) ghost.place(index, point.x, SCENE.film * 2, point.z);
        else ghost.place(index, 0, PARKED_Y, 0, 0);
      });
      ghost.commit();
    };

    /** Places every lantern: standing ones where they stand, rolled ones where the roll has them, fallen ones lying. */
    const drawPins = () => {
      const discsById = roll ? Object.fromEntries(roll.discs.map((disc) => [disc.id, disc])) : {};
      PIN_LAYOUT.forEach((slot, index) => {
        const isStanding = game.standing.includes(slot.id) || (roll && roll.standing.includes(slot.id));
        if (!isStanding) return pins.place(index, 0, PARKED_Y, 0, 0);
        const disc = discsById[slot.id];
        const spot = disc || (roll && roll.fallen[slot.id]) || RULES.pinSpot(slot);
        const fallen = roll && roll.fallen[slot.id];
        if (!fallen) {
          pins.setColorAt(index, litColor);
          return pins.place(index, spot.x, 0, spot.z);
        }
        const fall = clamp((fallAges[slot.id] || 0) / FALL.seconds);
        pins.setColorAt(index, fallenColor);
        pins.placeTilted(index, spot.x, fall * PIN.radius * 0.6, spot.z, 1, turnForHeading(fallen.heading), -fall * FALL.lean);
      });
      pins.commit();
      if (pins.instanceColor) pins.instanceColor.needsUpdate = true;
    };

    /** Draws the scorecard: marks per roll and running totals. */
    const drawCard = () => {
      const scored = RULES.scoreCard(game.rolls);
      const nowIndex = RULES.currentFrame(game.rolls);
      card.replaceChildren(
        ...Array.from({ length: RULES.GAME.frames }, (_, index) => {
          const frame = scored.frames[index];
          const box = ui.h('div', 'bowl-frame' + (index === nowIndex ? ' is-now' : ''));
          const marks = ui.h('div', 'bowl-marks');
          marks.append(...(frame ? frame.marks.map((mark) => markNode(ui.h, mark)) : []));
          box.append(marks, ui.h('div', 'bowl-total', frame && frame.total !== null ? String(frame.total) : ''));
          return box;
        })
      );
      scoreStat.set(scored.total);
      drawWhere();
    };

    /** Feedback for one physics step's events. */
    const react = (events) => {
      const clatter = events.filter((event) => event.kind === 'hit' && event.speed > FEEL.clatterSpeed);
      if (clatter.length) sfx.play('thud', { vol: clamp(clatter.length / FEEL.loudestClatter), pitch: FEEL.clatterPitch + Math.random() * FEEL.clatterPitchSpread });
      if (events.some((event) => event.kind === 'gutter')) sfx.play('lose', { vol: FEEL.gutterVolume });
      if (!isStill) events.filter((event) => event.kind === 'pin').forEach(() => fx.shake(FEEL.pinShake));
    };

    /** Floater sizes for the word over the pins, pixels: a strike shouts, a count is plain. */
    const WORD_SIZE = { strike: 34, spare: 28, count: 22 };
    /** The pins' heart, where the word and the sparks appear. */
    const pinsHeart = new THREE.Vector3(0, PIN.height, -LANE.length);

    /** A strike: the word, sparks and a shake (both left out under reduced motion), the win sound, the bench cheers. */
    const celebrateStrike = () => {
      fx.floater(WORDS.strike, pinsHeart, { size: WORD_SIZE.strike });
      sfx.play('win');
      if (isStill) return;
      fx.burst(pinsHeart, { color: COLORS.spark, count: SCENE.sparkCount });
      fx.shake(FEEL.strikeShake);
    };

    /** Shows what the roll did: STRIKE, SPARE or the count; the bench cheers a clear, the bowler slumps at nothing. */
    const announce = (count, standingBefore) => {
      const isClear = count === standingBefore;
      if (isClear) {
        if (standingBefore === PIN_COUNT) celebrateStrike();
        else {
          fx.floater(WORDS.spare, pinsHeart, { size: WORD_SIZE.spare });
          sfx.play('perfect');
        }
        team.filter((member) => member !== bowler()).forEach((member) => member.cheer());
        return;
      }
      fx.floater(count === 0 ? WORDS.miss : String(count), pinsHeart, { size: WORD_SIZE.count });
      if (count === 0) bowler().slump();
    };

    /** Shows a coaching cue for the roll just made, unless the player has shown they no longer need them. */
    const coachAfterRoll = (thrown, count, standingBefore) => {
      const wasGood = count / standingBefore >= RULES.COACH.goodShare;
      const cue = coach.isQuiet ? null : RULES.adviceFor({ thrown, isGutter: roll.isGutter, knocked: count, standingBefore, arrivalX: roll.arrivalX });
      coach = RULES.coachAfter(coach, wasGood);
      showCue(cue);
    };

    /** Shows a cue's words in the hint (or hides the hint for none). */
    const showCue = (cue) => {
      shownCue = cue ? RULES.cueText(cue) : null;
      if (!shownCue) return hint.hide();
      hint.set(shownCue);
      hint.show();
    };

    // ---- phases ----
    const flow = Kit.fsm(
      {
        howto: {},
        choosing: {
          enter: () => chooseSetup(),
        },
        aiming: {
          enter: () => {
            roll = null;
            pendingThrow = null;
            fallAges = {};
            ball.visible = true;
            aimLine.visible = false;
            lineUp();
            drawPins();
            drawCard();
          },
          update(dt) {
            if (keyAim.gaugeSeconds !== null) keyAim.gaugeSeconds += dt;
            drawKeys();
            holdBallAtHand();
          },
        },
        delivering: {
          enter: () => {
            hint.hide();
            keysReadout.hidden = true;
            bowler().bowl(LANE.releaseZ + TEAM_LOOK.lineShort);
          },
          update() {
            // The ball stays in the hand for as long as the performance's `holds` row says, then the roll begins.
            if (holdBallAtHand()) return;
            startRoll(pendingThrow);
          },
        },
        rolling: {
          update(dt) {
            // Physics runs on its own fixed step, never per rendered frame (AGENTS.md: movement is physical).
            unsimulatedSeconds = Math.min(unsimulatedSeconds + dt, ROLL.step * MOST_STEPS_PER_FRAME);
            while (unsimulatedSeconds >= ROLL.step && !RULES.isRollOver(roll)) {
              react(RULES.stepRoll(roll));
              unsimulatedSeconds -= ROLL.step;
            }
            ageFallen(dt);
            ball.position.set(roll.ball.x, BALL.radius, roll.ball.z);
            ball.rotation.x -= (Math.hypot(roll.ball.vx, roll.ball.vz) / BALL.radius) * dt;
            drawPins();
            if (RULES.isRollOver(roll)) flow.go('showing');
          },
        },
        showing: {
          enter: () => {
            const standingBefore = game.standing.length;
            lastKnocked = [...roll.down];
            const count = lastKnocked.filter((id) => game.standing.includes(id)).length;
            announce(count, standingBefore);
            coachAfterRoll(pendingThrow, count, standingBefore);
            game = RULES.recordRoll(game, lastKnocked);
            drawCard();
          },
          update(dt) {
            ageFallen(dt);
            drawPins();
            if (flow.time > SHOW_SECONDS) flow.go(RULES.isGameOver(game.rolls) ? 'over' : 'aiming');
          },
        },
        over: { enter: () => showResult() },
      },
      null
    );

    /** Lets the lanterns that are falling fall a little further. */
    const ageFallen = (dt) => Object.keys(roll.fallen).forEach((id) => (fallAges[id] = (fallAges[id] || 0) + dt));

    /**
     * Draws the ball in the bowler's hand while their performance holds it.
     * @returns {boolean} is the ball in a hand?
     */
    const holdBallAtHand = () => {
      const up = bowler();
      const held = Kit.act.holding(up.motion).find((hold) => hold.prop === 'ball');
      const limb = held ? held.limb : up.row.hand === 'left' ? 'handLeft' : 'handRight';
      Kit.figure.boneAt(up.figure, limb, handPoint);
      ball.position.copy(handPoint);
      return Boolean(held);
    };

    /** The pace gauge for keys and taps: up and down once per KEYS.gaugeSeconds. */
    const gaugePower = () => 1 - Math.abs(((keyAim.gaugeSeconds / KEYS.gaugeSeconds) % 1) * 2 - 1);
    const drawKeys = () => {
      if (keysReadout.hidden) return;
      const pace = keyAim.gaugeSeconds === null ? 'Space: start pace' : 'Pace ' + Math.round(gaugePower() * 100) + '% · Space: roll';
      keysReadout.textContent = 'Stand ' + Math.round(keyAim.stance * 100) + ' · Hook ' + Math.round(keyAim.curve * 100) + ' · ' + pace;
    };

    /** Picks the oil and the ball for a game: asked only when there is more than one of either to pick. */
    async function chooseSetup() {
      const patterns = RULES.openPatterns(models);
      const balls = RULES.ownedBalls(models);
      if (patterns.length > 1) pattern = patterns[await ui.choose({ title: 'Which lane?', options: patterns.map((row) => ({ title: row.name, desc: row.desc, tag: Math.round(row.payout * 100) + ' coins / 100 pins' })) })];
      if (balls.length > 1) ballRow = balls[await ui.choose({ title: 'Which ball?', options: balls.map((row) => ({ title: row.name, desc: row.desc })) })];
      drawOil();
      placeGhost();
      flow.go('aiming');
    }

    /** The how-to-play sheet: on the first visit, and whenever the player asks for it. */
    const showHowTo = () => {
      isHowToOpen = true;
      return ui.banner({ title: 'How to play', text: 'Bowl ten frames as a team of three. Knock the lanterns down.', stats: HOW_TO_PLAY, button: 'Play' }).then(() => {
        isHowToOpen = false;
        save.set('howtoSeen', true);
      });
    };
    ui.actions([{ id: 'howto', label: 'How to play', onClick: () => showHowTo() }]);

    /** The pro shop after a game: buy one thing at a time until the player chooses to bowl again. */
    async function openShop() {
      const rows = RULES.UPGRADES.filter((row) => !models.upgrades.maxed(row.id));
      const options = [
        { title: 'Bowl again', desc: models.wallet.get() + ' coins to spend' },
        ...rows.map((row) => ({ title: row.name, desc: row.desc, tag: models.upgrades.cost(row.id) + ' coins' + (models.upgrades.canBuy(row.id) ? '' : ' (short)') })),
      ];
      const picked = await ui.choose({ title: 'Pro shop', options });
      if (picked === 0) return ctx.restart();
      const row = rows[picked - 1];
      if (models.upgrades.buy(row.id)) sfx.play('coin');
      else sfx.play('lose', { vol: FEEL.gutterVolume });
      return openShop();
    }

    /** Banks the game and offers another. */
    function showResult() {
      const coins = RULES.settleGame(models, game, pattern);
      models.newUnlocks.splice(0).forEach((id) => ui.toast('New lane: ' + OIL_PATTERNS.find((row) => row.unlock === id).name));
      const total = RULES.scoreCard(game.rolls).total;
      sfx.play('up');
      const rows = [['Score', total], ['Strikes', game.strikes], ['Spares', game.spares], ['Coins', '+' + coins], ['Best', models.profile.stat('bestGame')]];
      const title = total >= WORDS.fine ? 'On fire' : total >= WORDS.good ? 'Well rolled' : 'Game over';
      ui.banner({ title, stats: rows, button: 'Pro shop' }).then(openShop);
    }

    /** Takes a throw: the bowler steps up and bowls; the roll begins when the ball leaves the hand. */
    const deliver = (thrown) => {
      pendingThrow = thrown;
      aimLine.visible = false;
      sfx.play('whoosh', { pitch: FEEL.rollPitch + thrown.power * FEEL.rollPitchByPower, vol: 0.5 });
      sfx.buzz(FEEL.releaseBuzzMs);
      flow.go('delivering');
    };

    /** Releases the ball along the throw. */
    const startRoll = (thrown) => {
      const launch = RULES.launchOf(thrown, ballRow, RULES.readStats(models));
      roll = RULES.createRoll({ launch, pattern, standing: game.standing });
      unsimulatedSeconds = 0;
      sfx.play('whoosh', { pitch: FEEL.rollPitch + thrown.power * FEEL.rollPitchByPower });
      flow.go('rolling');
    };

    /** Where the bowler stands for a finger at a screen x: the swipe's start, across the approach. */
    const stanceAt = (screenX) => clamp((screenX / ctx.size.w) * 2 - 1, -1, 1);

    /** Draws the aim line while the swipe is under way: from the stance along the line it would roll. */
    const drawAim = (stance) => {
      const preview = throwing.aim();
      const launch = RULES.launchOf({ ...preview, stance }, ballRow, RULES.readStats(models));
      const heading = Math.atan2(launch.vx, -launch.vz);
      aimLine.visible = preview.isThrown;
      aimLine.position.set(launch.x + Math.sin(heading) * (SCENE.aimLength / 2), SCENE.film, launch.z - Math.cos(heading) * (SCENE.aimLength / 2));
      aimLine.rotation.y = -heading;
    };

    /** Moves the bowler to a stance while aiming. */
    const stepTo = (stance) => {
      keyAim.stance = clamp(stance, -1, 1);
      const up = bowler();
      up.stand(bowlerXFor(up, keyAim.stance), TEAM_LOOK.approachStart, TEAM_LOOK.facingPins);
    };

    input.onDrag(({ phase, x, y, time }) => {
      if (flow.state !== 'aiming') return;
      if (phase === 'start') {
        keysReadout.hidden = true;
        throwing.begin(x, y, time);
        stepTo(stanceAt(x));
        return;
      }
      if (phase === 'move') {
        throwing.move(x, y, time);
        drawAim(keyAim.stance);
        return;
      }
      if (phase !== 'end') return;
      const thrown = throwing.release();
      lastSwipe = thrown;
      if (!thrown.isThrown) {
        aimLine.visible = false;
        showCue('swipeHarder');
        return;
      }
      deliver({ ...thrown, stance: keyAim.stance });
    });

    // Keys: arrows (or a swipe the kit reads from them) step and hook; Space or Enter (or a tap) runs the gauge.
    const SWIPE_ACTIONS = {
      left: () => stepTo(keyAim.stance - KEYS.stanceStep),
      right: () => stepTo(keyAim.stance + KEYS.stanceStep),
      up: () => (keyAim.curve = clamp(keyAim.curve + KEYS.hookStep, -1, 1)),
      down: () => (keyAim.curve = clamp(keyAim.curve - KEYS.hookStep, -1, 1)),
    };
    input.onSwipe((direction) => {
      // A finger's swipe is a throw (onDrag); only a key arrives here with no finger down.
      if (flow.state !== 'aiming' || input.pointer.down) return;
      keysReadout.hidden = false;
      SWIPE_ACTIONS[direction]();
    });
    input.onTap(() => {
      if (flow.state !== 'aiming') return;
      keysReadout.hidden = false;
      if (keyAim.gaugeSeconds === null) {
        keyAim.gaugeSeconds = 0;
        return;
      }
      const power = gaugePower();
      keyAim.gaugeSeconds = null;
      deliver({ power, angle: 0, curve: keyAim.curve, stance: keyAim.stance });
    });

    drawOil();
    drawCard();
    drawPins();
    lineUp();
    camera.position.set(...CAMERA.aim.position);
    camera.lookAt(cameraTarget);
    if (save.get('howtoSeen', false)) flow.go('choosing');
    else {
      flow.go('howto');
      showHowTo().then(() => flow.go('choosing'));
    }

    let clock = 0;
    return {
      update(dt) {
        clock += dt;
        flow.update(dt);
        team.forEach((member) => member.update(dt));
        const sculpting = team.find((member) => !member.figure.isSettled());
        if (sculpting) sculpting.figure.settle(TEAM_LOOK.sculptSliceMs);
        drawGhost(clock);
        const isRolling = flow.state === 'rolling' || flow.state === 'showing';
        const wish = cameraWish(isRolling && roll ? roll.ball.z : null);
        const ease = isStill ? 1 : 1 - Math.exp(-CAMERA.smoothing * dt);
        camera.position.lerp(cameraPosition.set(...wish.position), ease);
        cameraTarget.lerp(new THREE.Vector3(...wish.target), ease);
        camera.lookAt(cameraTarget);
      },
      /** The lane through the kit's post chain, then the team in their own look over it (kit/look-view.js). */
      render() {
        ctx.post.render(ctx.scene, camera);
        view.render(camera);
      },
      dispose() {
        team.forEach((member) => member.figure.dispose());
        view.dispose();
      },
      /** Facts about the run for the developer overlay and `node tools/dev.js play` ("assert state.rolls >= 1"). */
      debugState: () => ({
        phase: flow.state,
        howtoOpen: isHowToOpen,
        rolls: game.rolls.length,
        total: RULES.scoreCard(game.rolls).total,
        standing: game.standing.length,
        lastKnocked: lastKnocked.length,
        ballZ: roll ? roll.ball.z : LANE.releaseZ,
        pattern: pattern.id,
        ball: ballRow.id,
        bowler: bowler().row.id,
        hint: shownCue,
        isCoachQuiet: coach.isQuiet,
        teamSettled: team.every((member) => member.figure.isSettled()),
        lastSwipe,
      }),
    };
  };

  Kit.register({
    id: 'bowl',
    name: 'Lantern Lanes',
    tagline: 'Swipe up to roll, curl to hook',
    hook: 'Read the oil, pick the ball, knock the lanterns down',
    color: '#ffb04a',
    order: 99,
    theme: THEME,
    headless: { ...RULES, progression: RULES.PROGRESSION },
    create,
  });
})();
