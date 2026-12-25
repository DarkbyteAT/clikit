/**
 * Lantern Drift: guide a paper lantern up a night river; tap or click either side to gust it left or right.
 *
 * Owns:  the tuning tables, the pure night-river rules (plain data, no THREE or DOM), the headless model and its
 *        progression interface, the scene and HUD views, the theme, and the ready -> playing -> over phase flow.
 * Does not own: anything generic. Costs and levels are Kit.upgrades, lifetime goals and unlocks are Kit.profile, the
 *        long arc is Kit.profile, timers are ctx.after / ctx.tween, input is ctx.input, drawing helpers are ctx.make,
 *        gestures are ctx.input and the HUD parts are ctx.ui.
 *
 * Depth plan (games/README.md: deep at three timescales; `make sim GAME=lantern-drift` checks the pacing over hours):
 *   Seconds (mastery): a gust is an impulse that fades, and the river current sways the lantern. Late reactions or
 *     held taps overshoot; grazing a branch just past its edge pays bonus embers and, once Moth Wing is unlocked,
 *     a little flame. Collecting fireflies keeps the flame alive, so good steering is also good timing.
 *   Minutes (decisions): embers buy four upgrades that pull against each other. Deep Wick adds starting flame, Resin
 *     Oil burns slower but makes gusts weaker, Silk Sail gusts harder but strengthens the cross-current, and Moon
 *     Lure makes fireflies worth more but burns the brighter flame faster. A greedy build needs a steadier hand.
 *   Hours (the long arc): lifetime fireflies, grazes, distance and a single long drift unlock rules that change how
 *     the river plays: Kindling (first hit costs half), Moth Wing (grazes add flame), Tide Reader (weaker current)
 *     and Deep Breath (the first firefly of each drift gives double flame). Two players build different drifts.
 */
(() => {
  const { clamp, lerp, damp } = Kit.math;

  // =====================================================================================================================
  // DATA TABLES
  // =====================================================================================================================

  /** Playfield dimensions and flow. Lengths in metres, times in seconds. */
  const RIVER = {
    playHalfWidth: 2.2, // furthest the lantern's centre may drift left or right
    visualHalfWidth: 2.85, // river bank edge on screen
    lanternRadius: 0.28,
    branchHalfDepth: 0.25, // half the thickness of a floating branch along the river
    spawnAhead: 11, // a new hazard or firefly starts this far ahead
    despawnBehind: 3.5,
    gustCenterDeadzone: 0.18, // taps this close to the centre (including Space) toggle the gust side
    gustLockSeconds: 0.1, // prevents a double-trigger from one intent
    maxEntities: 48,
    forkGapHalf: 0.72, // half the clear centre gap between the two branches of a fork
    minCorridor: 0.72, // minimum room for the lantern on the open side of a drifting log
  };

  /** Lantern steering, flame economy and scoring. Units: seconds, metres, m/s, m/s^2, m/s^2 unless noted. */
  const BASE_STATS = {
    startFlame: 10, // seconds of flame at the start of a drift
    maxFlame: 14, // fireflies top up to this many seconds
    drainPerSecond: 1,
    fireflyFlame: 2.1, // seconds of flame a firefly adds
    fireflyEmbers: 2,
    grazeEmbers: 3,
    grazeMargin: 0.22, // metres beyond the collision edge that still counts as a graze
    branchPenalty: 3, // seconds lost when a branch is hit
    gustPower: 3.3, // impulse added to lateral speed by one gust (m/s)
    lateralDrag: 2.7, // damping rate of lateral speed (per second)
    maxLateralSpeed: 3.4,
    currentPush: 1.15, // peak lateral acceleration from the river current (m/s^2)
    currentRate: 1.05, // angular rate of the current sway (rad/s)
    pickupRadius: 0.62, // a firefly within this distance of the lantern is collected
    hitGraceSeconds: 0.9, // invulnerability after a branch hit
    hitKnockback: 1.2, // lateral speed pushed away from a branch on impact (m/s)
    distancePerEmber: 3.2, // metres drifted for one ember
  };

  /** Boons unlocked by achievements (Kit.profile): each changes how a drift plays, not just a number. */
  const BOONS = {
    kindlingFactor: 0.5, // first branch hit of a drift costs this share of BASE_STATS.branchPenalty
    deepBreathFactor: 2, // first firefly of a drift gives this multiple of its flame
    mothWingFlame: 0.18, // extra flame seconds gained from a graze
    tideReaderScale: 0.72, // river current multiplier once Tide Reader is unlocked
  };

  /** Forward speed by distance drifted (m -> m/s). */
  const SCROLL_SPEED_AT = Kit.curve.of([[0, 4], [900, 5.8]]);
  /** Metres between branch spawns by distance drifted (m -> m). */
  const BRANCH_GAP_AT = Kit.curve.of([[0, 7.6], [900, 4.6]]);
  /** Metres between firefly spawns by distance drifted (m -> m). */
  const FIREFLY_GAP_AT = Kit.curve.of([[0, 12.5], [900, 15.5]]);

  /** Opening spawn schedule and random placement jitter. Lengths in metres. */
  const SPAWN = {
    firstBranchAt: 6.5,
    firstFireflyAt: 1.5,
    firstFireflyX: 0.35, // the first firefly waits near the middle
    gapJitter: 0.18, // +/- share of each spawn gap
    fireflyGridStep: 0.25,
    fireflyEdgeInset: 0.25,
    fireflyBranchClearance: 1.4, // a firefly stays this far from a branch along the river
    fireflyBranchMargin: 0.35, // and this far outside a branch's horizontal reach
  };

  /**
   * Floating branch shapes. Each row is one weighted kind of hazard; `placement` keys PLACEMENTS.
   * @type {Array<{id: string, from: number, weight: number, placement: string, halfWidth: [number, number]}>}
   */
  const BRANCH_KINDS = [
    { id: 'driftwood', from: 0, weight: 2.6, placement: 'drift', halfWidth: [0.85, 1.15] },
    { id: 'leftBough', from: 0, weight: 1.5, placement: 'left', halfWidth: [1, 1.35] },
    { id: 'rightBough', from: 0, weight: 1.5, placement: 'right', halfWidth: [1, 1.35] },
    { id: 'wideLog', from: 120, weight: 1.6, placement: 'drift', halfWidth: [1.15, 1.38] },
    { id: 'fork', from: 320, weight: 1.8, placement: 'fork', halfWidth: [0, 0] }, // halfWidth is derived from RIVER.forkGapHalf
  ];

  /**
   * Where a branch sits across the river, as branches centred at x with halfWidth.
   * @type {Object<string, function(Object, function(): number): Array<{x: number, halfWidth: number}>>}
   */
  const PLACEMENTS = {
    drift(kind, random) {
      const halfWidth = lerp(kind.halfWidth[0], kind.halfWidth[1], random());
      const room = Math.max(0, RIVER.playHalfWidth - halfWidth - RIVER.lanternRadius - RIVER.minCorridor);
      return [{ x: (random() * 2 - 1) * room, halfWidth }];
    },
    left(kind, random) {
      const halfWidth = lerp(kind.halfWidth[0], kind.halfWidth[1], random());
      return [{ x: -RIVER.visualHalfWidth + halfWidth, halfWidth }];
    },
    right(kind, random) {
      const halfWidth = lerp(kind.halfWidth[0], kind.halfWidth[1], random());
      return [{ x: RIVER.visualHalfWidth - halfWidth, halfWidth }];
    },
    fork() {
      const halfWidth = (RIVER.visualHalfWidth - RIVER.forkGapHalf) / 2;
      const centerX = RIVER.forkGapHalf + halfWidth;
      return [
        { x: -centerX, halfWidth },
        { x: centerX, halfWidth },
      ];
    },
  };

  /**
   * Upgrades bought with embers between drifts (Kit.upgrades rows). Each has a cost and a side effect.
   * @type {Array<Object>}
   */
  const UPGRADES = [
    {
      id: 'wick',
      name: 'Deep Wick',
      max: 11,
      cost: [[0, 18], [1, 38], [2, 68], [3, 110], [4, 170], [5, 250], [6, 360], [7, 500], [8, 680], [9, 900], [10, 1050]],
      mods: { startFlame: { add: 2 } },
      desc: '+2 s starting flame',
    },
    {
      id: 'oil',
      name: 'Resin Oil',
      max: 10,
      cost: [[0, 22], [1, 45], [2, 80], [3, 130], [4, 200], [5, 290], [6, 415], [7, 570], [8, 760], [9, 1000]],
      mods: { drainPerSecond: { mul: 0.92 }, gustPower: { mul: 0.95 } },
      desc: '-8% burn, -5% gust',
    },
    {
      id: 'sail',
      name: 'Silk Sail',
      max: 10,
      cost: [[0, 22], [1, 45], [2, 80], [3, 130], [4, 200], [5, 290], [6, 415], [7, 570], [8, 760], [9, 1000]],
      mods: { gustPower: { mul: 1.16 }, currentPush: { mul: 1.14 } },
      desc: '+16% gust, +14% current',
    },
    {
      id: 'lure',
      name: 'Moon Lure',
      max: 10,
      cost: [[0, 25], [1, 52], [2, 92], [3, 150], [4, 230], [5, 335], [6, 475], [7, 650], [8, 870], [9, 1000]],
      mods: { fireflyFlame: { add: 0.6 }, drainPerSecond: { mul: 1.04 }, pickupRadius: { mul: 1.12 } },
      desc: '+0.6 s per firefly, +4% burn',
    },
  ];

  /** Lifetime goals that unlock new rules (Kit.profile achievement rows). */
  const ACHIEVEMENTS = [
    { id: 'gatherer', text: 'Gather 20 fireflies', stat: 'fireflies', target: 20, unlocks: 'kindling' },
    { id: 'grazers', text: 'Graze 20 branches', stat: 'grazes', target: 20, unlocks: 'mothWing' },
    { id: 'wanderer', text: 'Drift 900 m in total', stat: 'distance', target: 900, unlocks: 'tideReader' },
    { id: 'farDrift', text: 'Drift 250 m in one run', stat: 'bestDistance', target: 250, unlocks: 'deepBreath' },
  ];

  /** Player-facing names for unlocked boons. */
  const UNLOCK_NAMES = {
    kindling: 'Kindling: the first branch hit costs half',
    mothWing: 'Moth Wing: grazing a branch adds 0.18 s of flame',
    tideReader: 'Tide Reader: the river current pulls 28% less',
    deepBreath: 'Deep Breath: the first firefly gives double flame',
  };

  /** The stand-in player used by the headless progression model. */
  const BOT = {
    stepSeconds: 1 / 30,
    branchLookahead: 5.5, // metres ahead a branch changes the target x
    branchReachBehind: 0.8,
    fireflyLookahead: 9,
    fireflyReachBehind: 0.6,
    branchMargin: 0.16, // metres clear of a branch the bot aims for
    targetSteps: 40, // grid resolution across the playable width
    fireflyPull: 0.72,
    fireflyNearBranch: 0.14,
    clearanceReward: 0.04,
    gustTolerance: 0.32, // metres of predicted stopping error that trigger a gust
    shopSeconds: 2,
    betweenRunsSeconds: 4.5,
    maxRunSeconds: 240, // safety cap for simulated runs only
  };

  /** Camera and river geometry. Lengths in metres. */
  const VIEW = {
    heightPortrait: 12.8, // visible world height in portrait
    heightLandscape: 9.6,
    cameraX: 0,
    cameraY: 17,
    cameraZ: 4.6,
    lookX: 0,
    lookY: 0,
    lookZPortrait: -1.5,
    lookZLandscape: -2.2,
    riverLength: 38,
    riverCenterZ: -10,
    waterRepeatAcross: 2,
    waterRepeatAlong: 10,
    bankWidth: 16,
    bankRepeatAcross: 2,
    bankRepeatAlong: 10,
    bankY: 0.015,
    branchY: 0.02,
    lanternY: 0.04,
    bankEdgeWidth: 0.12,
    bankEdgeHeight: 0.06,
    bankEdgeX: 0.04,
    bankEdgeY: 0.03,
    waterRoughness: 0.35,
    bankRoughness: 0.9,
    decorWrapStart: -23,
    decorWrapEnd: 7,
  };

  /** Scene lighting (make.stage options) and post-processing values (ctx.post). */
  const STAGE_SETTINGS = {
    sky: [0x0a1630, 0x040a16],
    ambient: 0.95,
    sun: [4, 12, 5],
    sunIntensity: 0.55,
    shadow: 8,
    bloomStrength: 0.3,
    bloomRadius: 0.45,
    bloomThreshold: 0.9,
    vignette: 0.34,
    exposure: 1.04,
    white: 0xffffff,
  };

  /** Scene colours (sRGB hex) and canvas paint colours (CSS strings). */
  const PALETTE = {
    water: '#0a1a33',
    waterDeep: '#061122',
    waterGlint: 'rgba(150, 200, 255, 0.2)',
    waterShadow: 'rgba(2, 7, 18, 0.35)',
    bank: '#10231f',
    bankMoss: '#19362d',
    bankDark: '#0a1616',
    bankEdge: 0x09120f,
    bankRock: 0x32384a,
    bankReed: 0x2b5c48,
    lanternPaper: 0xffc978,
    lanternCap: 0x3b271d,
    lanternRib: 0x5a3827,
    flame: 0xfff0b4,
    flamePool: 0xffb45c,
    halo: 0xffc46b,
    branchWood: 0x4a3223,
    branchWoodDark: 0x2c1d15,
    branchLeaf: 0x356344,
    branchLeafLight: 0x4a7c55,
    firefly: 0xe8ff9a,
    fireflyGlow: 0xcaff6e,
    ripple: 0x5f93b5,
  };

  /** Procedural water tile painter settings (pixels on a 256 canvas). */
  const WATER_ART = {
    tile: 256,
    glintCount: 42,
    swirlCount: 14,
    margin: 12,
    glintLength: [14, 42],
    swirlRadius: [8, 22],
    swirlAlpha: 0.22,
    glintAlpha: 0.5,
    swirlSquash: 0.55,
    swirlTilt: 0.3,
    lineWidthBase: 1.2,
    lineWidthCycle: 3,
    glintAlphaFloor: 0.55,
    glintAlphaSpread: 45,
    glintCurveLift: 4,
    glintJog: 3,
  };

  /** Procedural bank tile painter settings (pixels on a 256 canvas). */
  const BANK_ART = {
    tile: 256,
    patchCount: 22,
    grassCount: 38,
    margin: 10,
    patchRadius: [14, 46],
    grassLength: [10, 24],
    darkAlpha: 0.35,
    grassAlpha: 0.5,
    patchSquash: 0.62,
    rotationCycle: 3,
    grassLineWidth: 1.5,
    grassReach: 5,
    grassLift: 3,
  };

  /** Bank decoration rows generated from a deterministic layout. */
  const DECOR = {
    perSide: 9,
    edgeOffset: 0.4,
    acrossSpread: 1.9,
    rockEvery: 3,
    rockRadius: 0.28,
    rockY: 0.16,
    reedHeight: 0.72,
    reedHeightFloor: 0.8,
    reedRadius: 0.025,
    reedSpacing: 0.12,
    reedCount: 3,
    reedHeightJitter: 0.25,
    reedForwardZ: 0.05,
    reedBackZ: -0.04,
    reedTilt: 0.12,
    reedSegments: 4,
    reedTaper: 1.4,
    sideSeed: 3,
    rockScale: 2,
    sizeBase: 0.65,
    sizeSpread: 0.5,
    zStep: 5.3,
    offsetStep: 1.7,
    sizeStep: 0.37,
  };

  /** Paper lantern model and its motion. */
  const LANTERN_ART = {
    paperTopRadius: 0.22,
    paperBottomRadius: 0.27,
    paperHeight: 0.34,
    paperY: 0.46,
    paperSegments: 10,
    capRadius: 0.18,
    capHeight: 0.035,
    capTopY: 0.65,
    capBottomY: 0.27,
    ribRadius: 0.245,
    ribTube: 0.011,
    ribYs: [0.39, 0.54],
    flameRadius: 0.085,
    flameHeight: 0.2,
    flameY: 0.75,
    flameWobble: 0.02,
    haloSize: 2.2,
    haloOpacity: 0.32,
    poolSize: 3.6,
    poolOpacity: 0.1,
    poolY: 0.05,
    haloOffsetY: 0.1,
    poolZ: 0.15,
    paperGlow: 0.55,
    flameBright: 1.2,
    bobAmplitude: 0.035,
    bobRate: 2.1,
    leanPerSpeed: 0.11,
    maxLean: 0.22,
    swayReach: 0.06,
    flickerRate: 12,
    lowFlickerRate: 18,
    flickerAmount: 0.1,
    flickerHarmonicRate: 1.7,
    flickerHarmonicShare: 0.5,
    lowFlameFraction: 0.28,
    pulseBoost: 0.35,
    haloPulse: 0.3,
    idleSwayRate: 1.3,
    hitSwayRate: 32,
    hitSwayReach: 0.18,
    pitchSwayRate: 1.7,
    pitchSwayPhase: 0.6,
    pitchSwayScale: 0.6,
    flameScaleBase: 0.58,
    flameScaleRange: 0.52,
    flameHeightBase: 0.9,
    flameHeightFlicker: 0.1,
    haloOpacityBase: 0.55,
    haloOpacityRange: 0.45,
    haloPulseOpacity: 0.14,
    haloScaleBase: 0.7,
    haloScaleRange: 0.35,
    poolOpacityBase: 0.5,
    poolOpacityRange: 0.5,
    poolPulseOpacity: 0.05,
    paperGlowBase: 0.55,
    paperGlowRange: 0.45,
    coneSegments: 6,
    ribRadialSegments: 5,
    ribTubularSegments: 14,
    capSegments: 10,
  };

  /** Firefly model and bobbing. */
  const FIREFLY_ART = {
    bodyRadius: 0.115,
    bodyY: 0.5,
    glowSize: 1.3,
    glowOpacity: 0.78,
    glowOffsetY: 0.02,
    bobAmplitude: 0.06,
    bobRate: 3.4,
    flickerRate: 6,
    flickerFloor: 0.72,
    flickerAmp: 0.28,
    groupY: 0.18,
    xPhaseRate: 4,
    zPhaseRate: 5,
    bright: 1.5,
  };

  /** Floating branch model. Local x runs from -1 to 1 and is scaled by the branch halfWidth. */
  const BRANCH_ART = {
    logLength: 2,
    logRadius: 0.21,
    logTaper: 0.86,
    logY: 0.2,
    logSegments: 7,
    twigRadius: 0.075,
    twigLength: 0.65,
    twigOffset: 0.42,
    twigTaper: 0.6,
    twigTaperShort: 0.55,
    twigScaleShort: 0.8,
    twigSegments: 5,
    twigAY: 0.06,
    twigBY: 0.05,
    twigAZ: 0.1,
    twigBZ: -0.08,
    twigARotation: [0.35, 0.45, 1.02],
    twigBRotation: [-0.3, -0.5, -1.08],
    leafSize: 0.19,
    leaves: [
      { x: 0.16, y: 0.16, z: 0.14, scale: 1, light: false },
      { x: -0.3, y: 0.14, z: -0.12, scale: 0.82, light: true },
      { x: 0.46, y: 0.12, z: -0.13, scale: 0.72, light: false },
    ],
    depthScale: 1.2,
    swayRate: 0.8,
    swayReach: 0.035,
    rollRate: 1.1,
    rollReach: 0.04,
    swayXRate: 2,
  };

  /** Ripple rings behind the lantern. */
  const RIPPLE = {
    interval: 0.85,
    height: 0.06,
    zBehind: 0.25,
    size: 0.72,
    life: 1,
    width: 0.07,
    bright: 0.28,
    color: PALETTE.ripple,
  };

  /** Feedback effects and their colours, sizes and durations. */
  const FEEDBACK = {
    gustBurst: { count: 7, speed: 1.2, life: 0.32, size: 0.07, color: 0xbfe4ff, flat: true, dir: [1, 0, 0], spread: 0.6 },
    fireflyBurst: { count: 14, speed: 2.1, life: 0.55, size: 0.09, colors: [0xe8ff9a, 0xffe6a0], gravity: 2.2, up: 0.35 },
    hitBurst: { count: 18, speed: 2.8, life: 0.65, size: 0.11, colors: [0x4a3223, 0xd6853f], gravity: 5, up: 0.3 },
    grazeBurst: { count: 6, speed: 1.5, life: 0.4, size: 0.07, color: 0xbfe4ff, flat: true },
    shakeHit: 0.42,
    hitFlashColor: '#ff9d5c',
    hitFlashMs: 220,
    hitFlashStrength: 0.22,
    hitFlashSeconds: 0.3,
    flamePulseSeconds: 0.35,
    gustBurstPush: 1.4,
    gustOffsetY: 0.35,
    gustPitchRight: 1.15,
    gustVolume: 0.32,
    gustGap: 0.05,
    fireflyBurstY: 0.55,
    fireflyRingY: 0.1,
    fireflyFloaterY: 0.95,
    grazeBurstY: 0.35,
    grazeFloaterY: 0.9,
    grazeFlameY: 1.15,
    hitBurstY: 0.4,
    hitFloaterY: 0.95,
    kindleY: 1.25,
    boonY: 1.3,
    fireflyRingSize: 1.1,
    fireflyRingLife: 0.35,
    grazeFloater: 15,
    fireflyFloater: 18,
    hitFloater: 20,
    boonFloater: 14,
    coinCap: 8,
    coinPitchStep: 0.05,
    coinGap: 0.04,
    hitPitch: 0.8,
    grazePitch: 1.6,
    grazeVolume: 0.35,
    grazeGap: 0.06,
  };

  /** HUD copy, threshold and colours. */
  const HUD = {
    hint: 'Tap left or right to gust · Space toggles side',
    flameDanger: 0.25,
    flameWarn: 0.5,
    flameDangerColor: '#ff8a5c',
    flameWarnColor: '#ffc66e',
    flameSafeColor: '#ffe6a6',
    flameLabelPrefix: 'Flame ',
    floaterFlame: '#ffe9a8',
    floaterHit: '#ff9d6b',
    floaterGraze: '#bfe4ff',
    floaterBoon: '#ffe0a0',
  };

  /** Decimal places kept in the scripted-playtest debug state. */
  const DEBUG_PRECISION = { position: 3, time: 2, distance: 1 };

  /** HUD theme: warm paper-and-ink tokens over the glass skin, with a scoreboard of small numbers and a flame bar. */
  const THEME = {
    skin: 'glass',
    fonts: ['Cormorant Garamond:wght@600;700', 'Nunito Sans:wght@400;600;700'],
    tokens: {
      '--display': '"Cormorant Garamond", Georgia, serif',
      '--body': '"Nunito Sans", system-ui, -apple-system, sans-serif',
      '--ink': '#f8f0dd',
      '--dim': '#b9b4c7',
      '--panel': 'rgba(9, 17, 32, 0.74)',
      '--line': 'rgba(255, 224, 168, 0.22)',
      '--accent': '#ffcf7a',
      '--accent-ink': '#231708',
      '--accent-edge': '#b4863a',
      '--hot': '#ff7a6b',
      '--scrim': 'rgba(3, 8, 20, 0.7)',
      '--radius': '10px',
      '--radius-lg': '16px',
      '--floater': '#ffe1a1',
      '--label-case': 'uppercase',
      '--label-spacing': '0.14em',
      '--stat-size': '19px',
    },
    layout: { stats: 'top-center', actions: 'bottom' },
    css: `
      & #stats { gap: 5px; }
      & .stat { background: rgba(8, 15, 29, 0.7); border-color: rgba(255, 214, 150, 0.17); padding: 3px 8px; min-width: 46px; }
      & .stat span { color: #c9b9a6; font-size: 9px; letter-spacing: 0.14em; }
      & .stat b { font: 700 19px var(--display); color: #fff2d2; }
      & #hud-layer { padding-top: 5px; gap: 5px; }
      & .progress { width: min(286px, 72vw); height: 12px; background: rgba(7, 13, 26, 0.74); border-color: rgba(255, 214, 150, 0.26); }
      & .progress i { transition: width 0.1s linear, background 0.25s ease; box-shadow: 0 0 12px currentColor; }
      & .progress span { font: 700 9px var(--body); letter-spacing: 0.14em; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75); }
      & .ld-goal { font: 600 11px var(--body); color: #cbbca7; background: rgba(7, 13, 25, 0.55); border: 1px solid rgba(255, 214, 150, 0.13);
        border-radius: 999px; padding: 3px 11px; white-space: nowrap; }
      & .hint { bottom: 15%; font: 600 12px var(--body); letter-spacing: 0.02em; background: rgba(8, 15, 28, 0.8); border-color: rgba(255, 214, 150, 0.25);
        color: #fff0cf; padding: 7px 14px; }
      & .toast { top: 24%; font: 700 26px var(--display); letter-spacing: 0.04em; color: #ffecb8; }
      & .floater { font: 700 16px var(--display); text-shadow: 0 1px 8px rgba(3, 8, 18, 0.8); }
      & #actions { gap: 5px; }
      & .action { padding: 5px 4px 4px; gap: 1px; border-radius: 12px; background: rgba(8, 15, 28, 0.8); border-color: rgba(255, 214, 150, 0.16); }
      & .action b { font: 700 11px/1.15 var(--body); letter-spacing: 0.01em; text-align: center; color: #fff0d2; }
      & .action span { font: 600 9px/1.15 var(--body); letter-spacing: 0; text-align: center; color: #b8ae9f; white-space: normal; }
      & .action:not(:disabled) { border-color: rgba(255, 207, 122, 0.55); }
      & .action:not(:disabled) span { color: #ffcf7a; }
      & .modal-card { background: rgba(10, 18, 34, 0.9); border: 1px solid rgba(255, 214, 150, 0.24); border-radius: 18px; padding: 22px 18px;
        box-shadow: 0 18px 50px rgba(0, 0, 0, 0.55); }
      & .modal-card h2 { font: 700 32px/1.05 var(--display); color: #ffecb8; letter-spacing: 0.02em; }
      & .modal-card p { color: #c9bca8; font-size: 14px; }
      & .rows { background: rgba(6, 12, 24, 0.55); border-color: rgba(255, 214, 150, 0.16); }
      & .rows span { color: #b9ad9a; }
      & .rows b { color: #fff0d2; }
      & .primary { background: linear-gradient(180deg, #ffd88e, #f2b55c); border-bottom-color: #b68036; font: 700 18px var(--display); letter-spacing: 0.02em; }
    `,
  };

  // =====================================================================================================================
  // RULES (pure: plain data in, plain data out; no THREE, no DOM)
  // =====================================================================================================================

  /**
   * @typedef {Object} Loadout the player's build as the drift rules read it
   * @property {number} startFlame seconds of flame at the start of a drift
   * @property {number} maxFlame seconds the flame can reach
   * @property {number} drainPerSecond seconds of flame lost per second
   * @property {number} fireflyFlame seconds a firefly adds
   * @property {number} fireflyEmbers embers a firefly pays
   * @property {number} grazeEmbers embers a graze pays
   * @property {number} grazeMargin metres beyond a branch's edge that count as a graze
   * @property {number} branchPenalty seconds lost on a branch hit
   * @property {number} gustPower lateral impulse of one gust (m/s)
   * @property {number} lateralDrag damping rate of lateral speed (per second)
   * @property {number} maxLateralSpeed maximum lateral speed (m/s)
   * @property {number} currentPush peak lateral current acceleration (m/s^2)
   * @property {number} currentRate angular rate of the current sway (rad/s)
   * @property {number} pickupRadius metres within which a firefly is collected
   * @property {number} hitGraceSeconds invulnerability after a hit
   * @property {number} hitKnockback lateral knockback speed (m/s)
   * @property {number} distancePerEmber metres drifted per ember
   * @property {boolean} hasKindling is the Kindling boon unlocked?
   * @property {boolean} hasMothWing is the Moth Wing boon unlocked?
   * @property {boolean} hasDeepBreath is the Deep Breath boon unlocked?
   */

  /**
   * @typedef {Object} Entity a branch or firefly moving toward the lantern along the river
   * @property {'branch'|'firefly'} kind
   * @property {number} x lateral position across the river (metres)
   * @property {number} z position along the river relative to the lantern: negative ahead, positive behind (metres)
   * @property {string} [variant] branch kind id
   * @property {number} [halfWidth] branch collision half width (metres)
   * @property {number} [closestGap] smallest horizontal clearance recorded while passing
   * @property {boolean} [isTouched] did the lantern overlap its vertical band?
   * @property {boolean} [isResolved] has its pass been scored?
   */

  /**
   * @typedef {Object} Run everything that defines one drift
   * @property {number} time seconds played
   * @property {number} distance metres drifted
   * @property {number} x lantern centre across the river (metres)
   * @property {number} vx lantern lateral speed (m/s)
   * @property {number} flame seconds of flame left
   * @property {number} embers embers earned this drift
   * @property {number} fireflies fireflies collected
   * @property {number} grazes branches grazed
   * @property {number} hits branches hit
   * @property {number} graceSeconds invulnerability left
   * @property {number} gustLockSeconds time before another gust may fire
   * @property {Entity[]} entities live branches and fireflies
   * @property {number} nextBranchAt distance at which the next branch spawns
   * @property {number} nextFireflyAt distance at which the next firefly spawns
   * @property {number} branchSpawnCount branches spawned so far
   * @property {number} fireflySpawnCount fireflies spawned so far
   * @property {boolean} isOver has the flame gone out?
   */

  /**
   * @typedef {Object} DriftEvent something that happened during one step, for the view or tests to react to
   * @property {string} type firefly | hit | graze | burnout
   * @property {number} [x] world lateral position
   * @property {number} [z] world river position relative to the lantern
   * @property {number} [flameGained] seconds of flame gained
   * @property {number} [damage] seconds of flame lost
   * @property {boolean} [isKindled] hit: was this the first hit with Kindling?
   * @property {boolean} [isDoubled] firefly: was this the first firefly with Deep Breath?
   * @property {number} [embers] graze: embers paid
   */

  /**
   * Builds the player's persistent state.
   * @param {{get: Function, set: Function}} [save] ctx.save in the page; omit for an in-memory player
   * @returns {{stats: Object, wallet: Object, upgrades: Object, profile: Object, newUnlocks: string[]}}
   */
  const createModels = (save) => {
    const newUnlocks = [];
    const stats = Kit.stats(BASE_STATS);
    const wallet = Kit.wallet({ coins: 0 }, save);
    const upgrades = Kit.upgrades(UPGRADES, { stats, wallet, save });
    const profile = Kit.profile({ save, achievements: ACHIEVEMENTS, onUnlock: (id) => newUnlocks.push(id) });
    return { stats, wallet, upgrades, profile, newUnlocks };
  };

  /**
   * Reads the build as the drift rules see it.
   * @param {{stats: Object, profile: Object}} models
   * @returns {Loadout}
   */
  const readLoadout = ({ stats, profile }) => ({
    startFlame: stats.get('startFlame'),
    maxFlame: stats.get('maxFlame'),
    drainPerSecond: stats.get('drainPerSecond'),
    fireflyFlame: stats.get('fireflyFlame'),
    fireflyEmbers: stats.get('fireflyEmbers'),
    grazeEmbers: stats.get('grazeEmbers'),
    grazeMargin: stats.get('grazeMargin'),
    branchPenalty: stats.get('branchPenalty'),
    gustPower: stats.get('gustPower'),
    lateralDrag: stats.get('lateralDrag'),
    maxLateralSpeed: stats.get('maxLateralSpeed'),
    currentPush: stats.get('currentPush') * (profile.isUnlocked('tideReader') ? BOONS.tideReaderScale : 1),
    currentRate: stats.get('currentRate'),
    pickupRadius: stats.get('pickupRadius'),
    hitGraceSeconds: stats.get('hitGraceSeconds'),
    hitKnockback: stats.get('hitKnockback'),
    distancePerEmber: stats.get('distancePerEmber'),
    hasKindling: profile.isUnlocked('kindling'),
    hasMothWing: profile.isUnlocked('mothWing'),
    hasDeepBreath: profile.isUnlocked('deepBreath'),
  });

  /**
   * Starts a drift with a full flame and no entities yet.
   * @param {Loadout} loadout
   * @returns {Run}
   */
  const createRun = (loadout) => ({
    time: 0,
    distance: 0,
    x: 0,
    vx: 0,
    flame: loadout.startFlame,
    embers: 0,
    fireflies: 0,
    grazes: 0,
    hits: 0,
    graceSeconds: 0,
    gustLockSeconds: 0,
    entities: [],
    nextBranchAt: SPAWN.firstBranchAt,
    nextFireflyAt: SPAWN.firstFireflyAt,
    branchSpawnCount: 0,
    fireflySpawnCount: 0,
    isOver: false,
  });

  /**
   * Picks one row by weight with the supplied random source.
   * @param {Object[]} rows
   * @param {function(Object): number} weightOf
   * @param {function(): number} random returns a number in [0, 1)
   * @returns {?Object}
   */
  function chooseWeighted(rows, weightOf, random) {
    const totalWeight = rows.reduce((sum, row) => sum + weightOf(row), 0);
    if (totalWeight <= 0) return rows[0] || null;
    let ticket = random() * totalWeight;
    for (let index = 0; index < rows.length; index++) {
      ticket -= weightOf(rows[index]);
      if (ticket < 0) return rows[index];
    }
    return rows[rows.length - 1];
  }

  /**
   * Applies one left or right gust as an impulse.
   * @param {Run} run
   * @param {number} direction -1 for left, 1 for right
   * @param {Loadout} loadout
   * @returns {boolean} true when the gust fired
   */
  function applyGust(run, direction, loadout) {
    if (run.isOver || run.gustLockSeconds > 0 || direction === 0) return false;
    run.vx = clamp(run.vx + direction * loadout.gustPower, -loadout.maxLateralSpeed, loadout.maxLateralSpeed);
    run.gustLockSeconds = RIVER.gustLockSeconds;
    return true;
  }

  /**
   * Moves the lantern one step: river current, damping, then position inside the playable band.
   * @param {Run} run
   * @param {number} dt seconds
   * @param {Loadout} loadout
   */
  function advanceLantern(run, dt, loadout) {
    const currentAcceleration = Math.sin(run.time * loadout.currentRate) * loadout.currentPush;
    run.vx = damp(run.vx + currentAcceleration * dt, 0, loadout.lateralDrag, dt);
    run.x = clamp(run.x + run.vx * dt, -RIVER.playHalfWidth, RIVER.playHalfWidth);
    if (Math.abs(run.x) >= RIVER.playHalfWidth) run.vx = 0;
  }

  /**
   * Adds one branch encounter at the spawn line.
   * @param {Run} run
   * @param {function(): number} random
   */
  function spawnBranch(run, random) {
    const kind = chooseWeighted(
      BRANCH_KINDS,
      (row) => (row.from <= run.distance ? row.weight : 0),
      random
    );
    if (!kind) return;
    PLACEMENTS[kind.placement](kind, random).forEach((placement) => {
      run.entities.push({
        kind: 'branch',
        variant: kind.id,
        x: placement.x,
        halfWidth: placement.halfWidth,
        z: -RIVER.spawnAhead,
        closestGap: Infinity,
        isTouched: false,
        isResolved: false,
      });
    });
    run.branchSpawnCount += 1;
  }

  /**
   * Chooses a lateral position for a firefly that is clear of branches at the same place along the river.
   * @param {Run} run
   * @param {number} z spawn position along the river
   * @param {function(): number} random
   * @returns {number} metres across the river
   */
  function chooseFireflyX(run, z, random) {
    const candidates = [];
    const first = -RIVER.playHalfWidth + SPAWN.fireflyEdgeInset;
    const last = RIVER.playHalfWidth - SPAWN.fireflyEdgeInset;
    let candidate = first;
    while (candidate <= last) {
      const isClear = run.entities.every((entity) => {
        if (entity.kind !== 'branch') return true;
        if (Math.abs(entity.z - z) > SPAWN.fireflyBranchClearance) return true;
        return Math.abs(entity.x - candidate) > entity.halfWidth + RIVER.lanternRadius + SPAWN.fireflyBranchMargin;
      });
      if (isClear) candidates.push(candidate);
      candidate += SPAWN.fireflyGridStep;
    }
    if (!candidates.length) return 0;
    return candidates[Math.floor(random() * candidates.length)];
  }

  /**
   * Adds one firefly at the spawn line.
   * @param {Run} run
   * @param {function(): number} random
   */
  function spawnFirefly(run, random) {
    const z = -RIVER.spawnAhead;
    const x = run.fireflySpawnCount === 0 && !run.entities.length ? SPAWN.firstFireflyX : chooseFireflyX(run, z, random);
    run.entities.push({ kind: 'firefly', x, z });
    run.fireflySpawnCount += 1;
  }

  /**
   * Spawns every branch and firefly whose distance has arrived.
   * @param {Run} run
   * @param {function(): number} random
   */
  function spawnDueEntities(run, random) {
    const jitter = () => 1 + SPAWN.gapJitter * (random() * 2 - 1);
    let guard = 0;
    while (run.distance >= run.nextBranchAt && run.entities.length < RIVER.maxEntities && guard < RIVER.maxEntities) {
      spawnBranch(run, random);
      run.nextBranchAt += BRANCH_GAP_AT(run.distance) * jitter();
      guard += 1;
    }
    guard = 0;
    while (run.distance >= run.nextFireflyAt && run.entities.length < RIVER.maxEntities && guard < RIVER.maxEntities) {
      spawnFirefly(run, random);
      run.nextFireflyAt += FIREFLY_GAP_AT(run.distance) * jitter();
      guard += 1;
    }
  }

  /**
   * Records a branch hit: flame loss, grace period, knockback and the hit event.
   * @param {Run} run
   * @param {Loadout} loadout
   * @param {Entity} branch
   * @param {DriftEvent[]} events
   */
  function applyBranchHit(run, loadout, branch, events) {
    const isKindled = loadout.hasKindling && run.hits === 0;
    const damage = loadout.branchPenalty * (isKindled ? BOONS.kindlingFactor : 1);
    run.flame = Math.max(0, run.flame - damage);
    run.hits += 1;
    run.graceSeconds = loadout.hitGraceSeconds;
    const pushDirection = Math.sign(run.x - branch.x) || 1;
    run.vx = clamp(run.vx + pushDirection * loadout.hitKnockback, -loadout.maxLateralSpeed, loadout.maxLateralSpeed);
    events.push({ type: 'hit', x: branch.x, z: branch.z, damage, isKindled });
  }

  /**
   * Scores a branch that passed just outside the collision edge without touching the lantern.
   * @param {Run} run
   * @param {Loadout} loadout
   * @param {Entity} branch
   * @param {DriftEvent[]} events
   */
  function scoreGraze(run, loadout, branch, events) {
    run.grazes += 1;
    run.embers += loadout.grazeEmbers;
    let flameGained = 0;
    if (loadout.hasMothWing) {
      const before = run.flame;
      run.flame = Math.min(loadout.maxFlame, run.flame + BOONS.mothWingFlame);
      flameGained = run.flame - before;
    }
    events.push({ type: 'graze', x: branch.x, z: branch.z, embers: loadout.grazeEmbers, flameGained });
  }

  /**
   * Checks one branch against the lantern: collision while they overlap, graze once it has passed behind.
   * @param {Run} run
   * @param {Loadout} loadout
   * @param {Entity} branch
   * @param {DriftEvent[]} events
   */
  function resolveBranch(run, loadout, branch, events) {
    const horizontalReach = branch.halfWidth + RIVER.lanternRadius;
    const verticalReach = RIVER.branchHalfDepth + RIVER.lanternRadius;
    if (Math.abs(branch.z) <= verticalReach) {
      const gap = Math.abs(branch.x - run.x) - horizontalReach;
      branch.closestGap = Math.min(branch.closestGap, gap);
      if (gap < 0 && !branch.isTouched) {
        branch.isTouched = true;
        if (run.graceSeconds <= 0) applyBranchHit(run, loadout, branch, events);
      }
    }
    if (!branch.isResolved && branch.z > verticalReach) {
      branch.isResolved = true;
      if (!branch.isTouched && branch.closestGap > 0 && branch.closestGap <= loadout.grazeMargin) {
        scoreGraze(run, loadout, branch, events);
      }
    }
  }

  /**
   * Collects a firefly: flame (doubled on the first one with Deep Breath), embers and the event.
   * @param {Run} run
   * @param {Loadout} loadout
   * @param {Entity} firefly
   * @param {DriftEvent[]} events
   */
  function collectFirefly(run, loadout, firefly, events) {
    const isDoubled = loadout.hasDeepBreath && run.fireflies === 0;
    const requestedGain = loadout.fireflyFlame * (isDoubled ? BOONS.deepBreathFactor : 1);
    const before = run.flame;
    run.flame = Math.min(loadout.maxFlame, run.flame + requestedGain);
    run.fireflies += 1;
    run.embers += loadout.fireflyEmbers;
    events.push({ type: 'firefly', x: firefly.x, z: firefly.z, flameGained: run.flame - before, isDoubled });
  }

  /**
   * Advances every entity, resolves pickups and collisions, and drops what is behind the lantern.
   * @param {Run} run
   * @param {number} dt seconds
   * @param {Loadout} loadout
   * @param {number} speed metres per second
   * @param {DriftEvent[]} events
   */
  function advanceEntities(run, dt, loadout, speed, events) {
    const kept = [];
    run.entities.forEach((entity) => {
      entity.z += speed * dt;
      if (entity.kind === 'firefly') {
        if (Math.hypot(entity.x - run.x, entity.z) <= loadout.pickupRadius) {
          collectFirefly(run, loadout, entity, events);
          return;
        }
      } else {
        resolveBranch(run, loadout, entity, events);
      }
      if (entity.z <= RIVER.despawnBehind) kept.push(entity);
    });
    run.entities = kept;
  }

  /**
   * Advances one drift by dt seconds: flame burn, lantern motion, approaching entities and their outcomes.
   * Mutates `run` and returns the events that happened this step.
   * @param {Run} run
   * @param {number} dt seconds
   * @param {Loadout} loadout
   * @param {function(): number} random returns a number in [0, 1)
   * @returns {DriftEvent[]}
   */
  function stepRun(run, dt, loadout, random) {
    const events = [];
    if (run.isOver) return events;
    run.time += dt;
    run.gustLockSeconds = Math.max(0, run.gustLockSeconds - dt);
    run.graceSeconds = Math.max(0, run.graceSeconds - dt);
    run.flame -= loadout.drainPerSecond * dt;
    if (run.flame <= 0) {
      run.flame = 0;
      run.isOver = true;
      events.push({ type: 'burnout' });
      return events;
    }
    advanceLantern(run, dt, loadout);
    const speed = SCROLL_SPEED_AT(run.distance);
    run.distance += speed * dt;
    run.embers += (speed * dt) / loadout.distancePerEmber;
    spawnDueEntities(run, random);
    advanceEntities(run, dt, loadout, speed, events);
    if (run.flame <= 0) {
      run.flame = 0;
      run.isOver = true;
      events.push({ type: 'burnout' });
    }
    return events;
  }

  /**
   * The nearest firefly close enough ahead to steer toward, or null.
   * @param {Run} run
   * @returns {?Entity}
   */
  function nearestFireflyAhead(run) {
    let nearest = null;
    run.entities.forEach((entity) => {
      if (entity.kind !== 'firefly') return;
      if (entity.z < -BOT.fireflyLookahead || entity.z > BOT.fireflyReachBehind) return;
      if (!nearest || entity.z > nearest.z) nearest = entity;
    });
    return nearest;
  }

  /**
   * Branches close enough ahead to steer away from.
   * @param {Run} run
   * @returns {Entity[]}
   */
  function branchesAhead(run) {
    return run.entities.filter((entity) => entity.kind === 'branch' && entity.z > -BOT.branchLookahead && entity.z <= BOT.branchReachBehind);
  }

  /**
   * Chooses the lateral target the headless bot steers toward: clear of branches, near a firefly when safe.
   * @param {Run} run
   * @returns {number} target x in metres
   */
  function chooseBotTarget(run) {
    const branches = branchesAhead(run);
    const firefly = nearestFireflyAhead(run);
    const targetSlots = BOT.targetSteps;
    const halfWidth = RIVER.playHalfWidth;
    let bestX = run.x;
    let bestScore = Infinity;
    for (let slot = 0; slot <= targetSlots; slot++) {
      const candidate = -halfWidth + (slot * halfWidth * 2) / targetSlots;
      let isSafe = true;
      let worstClearance = Infinity;
      for (let index = 0; index < branches.length; index++) {
        const branch = branches[index];
        const clearance = Math.abs(candidate - branch.x) - branch.halfWidth - RIVER.lanternRadius;
        worstClearance = Math.min(worstClearance, clearance);
        if (clearance < BOT.branchMargin) {
          isSafe = false;
          break;
        }
      }
      if (!isSafe) continue;
      let score = Math.abs(candidate - run.x);
      if (firefly) score += Math.abs(candidate - firefly.x) * (branches.length ? BOT.fireflyNearBranch : BOT.fireflyPull);
      if (branches.length) score -= worstClearance * BOT.clearanceReward;
      if (score < bestScore) {
        bestScore = score;
        bestX = candidate;
      }
    }
    return clamp(bestX, -RIVER.playHalfWidth, RIVER.playHalfWidth);
  }

  /**
   * Chooses a bot gust by comparing the predicted resting x with its target.
   * @param {Run} run
   * @param {Loadout} loadout
   * @param {number} targetX metres
   * @returns {number} -1 left, 0 none, 1 right
   */
  function chooseBotGust(run, loadout, targetX) {
    if (run.isOver || run.gustLockSeconds > 0) return 0;
    const predictedX = clamp(run.x + run.vx / loadout.lateralDrag, -RIVER.playHalfWidth, RIVER.playHalfWidth);
    const error = targetX - predictedX;
    if (error > BOT.gustTolerance) return 1;
    if (error < -BOT.gustTolerance) return -1;
    return 0;
  }

  /**
   * Plays a whole drift as the stand-in bot. Used by the progression simulation.
   * @param {Loadout} loadout
   * @param {function(): number} random returns a number in [0, 1)
   * @returns {Run} the finished run
   * @complexity O(run seconds / BOT.stepSeconds x BOT.targetSteps x branches) time; O(entities) space
   */
  function simulateRun(loadout, random) {
    const run = createRun(loadout);
    while (!run.isOver && run.time < BOT.maxRunSeconds) {
      const targetX = chooseBotTarget(run);
      const direction = chooseBotGust(run, loadout, targetX);
      if (direction !== 0) applyGust(run, direction, loadout);
      stepRun(run, BOT.stepSeconds, loadout, random);
    }
    return run;
  }

  /**
   * Banks a finished drift: embers to the wallet, lifetime statistics to the profile.
   * @param {{wallet: Object, profile: Object}} models
   * @param {Run} run
   * @returns {number} whole embers earned
   */
  function settleRun({ wallet, profile }, run) {
    const embersEarned = Math.floor(run.embers);
    const metres = Math.round(run.distance);
    wallet.add(embersEarned);
    profile.count('distance', metres);
    profile.count('fireflies', run.fireflies);
    profile.count('grazes', run.grazes);
    profile.best('bestDistance', metres);
    profile.best('bestEmbers', embersEarned);
    profile.endRun({ embers: embersEarned, distance: metres, fireflies: run.fireflies, grazes: run.grazes });
    return embersEarned;
  }

  /** The standard progression interface that tools/sim.js drives (see games/README.md "Headless model"). */
  const PROGRESSION = {
    createState: () => createModels(),
    actions: ({ upgrades }) => [
      { id: 'drift', kind: 'play', label: 'Drift' },
      ...UPGRADES.filter((row) => !upgrades.maxed(row.id)).map((row) => ({
        id: row.id,
        kind: 'buy',
        label: row.name,
        cost: upgrades.cost(row.id),
        affordable: upgrades.canBuy(row.id),
      })),
    ],
    apply(models, action, random) {
      if (action.kind === 'buy') {
        models.upgrades.buy(action.id);
        return { seconds: BOT.shopSeconds };
      }
      const run = simulateRun(readLoadout(models), random);
      settleRun(models, run);
      return { seconds: run.time + BOT.betweenRunsSeconds, unlocked: models.newUnlocks.splice(0) };
    },
    summary: ({ wallet, upgrades, profile }) => ({
      currency: wallet.get(),
      owned: UPGRADES.reduce((sum, row) => sum + upgrades.level(row.id), 0) + ACHIEVEMENTS.filter((row) => profile.isUnlocked(row.unlocks)).length,
      remaining:
        UPGRADES.reduce((sum, row) => sum + (row.max - upgrades.level(row.id)), 0) +
        ACHIEVEMENTS.filter((row) => row.unlocks && !profile.isUnlocked(row.unlocks)).length,
    }),
  };

  // =====================================================================================================================
  // CANVAS PAINTERS (procedural tiles for the river and banks)
  // =====================================================================================================================

  /**
   * Paints one tile of dark flowing river water with short moonlit glints.
   * @param {CanvasRenderingContext2D} context
   * @param {number} width pixels
   * @param {number} height pixels
   */
  function paintWater(context, width, height) {
    const gradient = context.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, PALETTE.waterDeep);
    gradient.addColorStop(0.5, PALETTE.water);
    gradient.addColorStop(1, PALETTE.waterDeep);
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    for (let index = 0; index < WATER_ART.swirlCount; index++) {
      const x = WATER_ART.margin + ((index * 89) % (width - WATER_ART.margin * 2));
      const y = WATER_ART.margin + ((index * 41) % (height - WATER_ART.margin * 2));
      const radius = lerp(WATER_ART.swirlRadius[0], WATER_ART.swirlRadius[1], ((index * 17) % 100) / 100);
      context.fillStyle = PALETTE.waterShadow;
      context.globalAlpha = WATER_ART.swirlAlpha;
      context.beginPath();
      context.ellipse(x, y, radius * WATER_ART.swirlSquash, radius, WATER_ART.swirlTilt, 0, Math.PI * 2);
      context.fill();
    }
    context.lineCap = 'round';
    for (let index = 0; index < WATER_ART.glintCount; index++) {
      const x = WATER_ART.margin + ((index * 53) % (width - WATER_ART.margin * 2));
      const y = WATER_ART.margin + ((index * 97) % (height - WATER_ART.margin * 2));
      const length = lerp(WATER_ART.glintLength[0], WATER_ART.glintLength[1], ((index * 29) % 100) / 100);
      context.strokeStyle = PALETTE.waterGlint;
      context.globalAlpha = WATER_ART.glintAlpha * (WATER_ART.glintAlphaFloor + ((index * 13) % WATER_ART.glintAlphaSpread) / 100);
      context.lineWidth = WATER_ART.lineWidthBase + (index % WATER_ART.lineWidthCycle);
      context.beginPath();
      context.moveTo(x, y);
      context.quadraticCurveTo(x + WATER_ART.glintCurveLift, y + length * 0.5, x + (index % 2 ? WATER_ART.glintJog : -WATER_ART.glintJog), y + length);
      context.stroke();
    }
    context.globalAlpha = 1;
  }

  /**
   * Paints one tile of dark mossy riverbank with patches and reed strokes.
   * @param {CanvasRenderingContext2D} context
   * @param {number} width pixels
   * @param {number} height pixels
   */
  function paintBank(context, width, height) {
    context.fillStyle = PALETTE.bank;
    context.fillRect(0, 0, width, height);
    for (let index = 0; index < BANK_ART.patchCount; index++) {
      const x = BANK_ART.margin + ((index * 61) % (width - BANK_ART.margin * 2));
      const y = BANK_ART.margin + ((index * 37) % (height - BANK_ART.margin * 2));
      const radius = lerp(BANK_ART.patchRadius[0], BANK_ART.patchRadius[1], ((index * 23) % 100) / 100);
      context.fillStyle = index % 2 ? PALETTE.bankMoss : PALETTE.bankDark;
      context.globalAlpha = BANK_ART.darkAlpha;
      context.beginPath();
      context.ellipse(x, y, radius, radius * BANK_ART.patchSquash, (index * 31) % BANK_ART.rotationCycle, 0, Math.PI * 2);
      context.fill();
    }
    context.strokeStyle = PALETTE.bankMoss;
    context.lineCap = 'round';
    for (let index = 0; index < BANK_ART.grassCount; index++) {
      const x = BANK_ART.margin + ((index * 43) % (width - BANK_ART.margin * 2));
      const y = BANK_ART.margin + ((index * 79) % (height - BANK_ART.margin * 2));
      const length = lerp(BANK_ART.grassLength[0], BANK_ART.grassLength[1], ((index * 19) % 100) / 100);
      context.globalAlpha = BANK_ART.grassAlpha;
      context.lineWidth = BANK_ART.grassLineWidth;
      context.beginPath();
      context.moveTo(x, y);
      context.quadraticCurveTo(x + BANK_ART.grassLift, y + length * 0.5, x + (index % 2 ? BANK_ART.grassReach : -BANK_ART.grassReach), y + length);
      context.stroke();
    }
    context.globalAlpha = 1;
  }

  // =====================================================================================================================
  // GAME
  // =====================================================================================================================

  Kit.register({
    id: 'lantern-drift',
    name: 'Lantern Drift',
    tagline: 'Guide a paper lantern up a night river',
    hook: 'Spend embers on a steadier wick or a faster sail',
    color: '#ffcf7a',
    order: 99,
    theme: THEME,
    headless: {
      RIVER,
      BASE_STATS,
      BOONS,
      BRANCH_KINDS,
      UPGRADES,
      ACHIEVEMENTS,
      createModels,
      readLoadout,
      createRun,
      applyGust,
      stepRun,
      simulateRun,
      settleRun,
      progression: PROGRESSION,
    },
    create(ctx) {
      const { THREE, make, input, fx, sfx, ui, save } = ctx;

      // ---- camera and atmosphere --------------------------------------------------------------------------------------
      const camera = ctx.ortho((viewSize) => (viewSize.portrait ? VIEW.heightPortrait : VIEW.heightLandscape), 'height');
      const placeCamera = () => {
        camera.position.set(VIEW.cameraX, VIEW.cameraY, VIEW.cameraZ);
        camera.lookAt(VIEW.lookX, VIEW.lookY, ctx.size.portrait ? VIEW.lookZPortrait : VIEW.lookZLandscape);
        camera.updateMatrixWorld(true);
      };
      placeCamera();
      ctx.on('resize', placeCamera);
      make.stage({ sky: STAGE_SETTINGS.sky, ambient: STAGE_SETTINGS.ambient, sun: STAGE_SETTINGS.sun, sunIntensity: STAGE_SETTINGS.sunIntensity, shadow: STAGE_SETTINGS.shadow });
      ctx.post.bloom(STAGE_SETTINGS.bloomStrength, STAGE_SETTINGS.bloomRadius, STAGE_SETTINGS.bloomThreshold);
      ctx.post.vignette(STAGE_SETTINGS.vignette);
      ctx.post.exposure(STAGE_SETTINGS.exposure);

      // ---- river, banks and moving decoration -------------------------------------------------------------------------
      const waterTexture = make.canvasTexture(WATER_ART.tile, WATER_ART.tile, paintWater, {
        repeat: [VIEW.waterRepeatAcross, VIEW.waterRepeatAlong],
      });
      const waterMaterial = make.mat(STAGE_SETTINGS.white, { fresh: true, rough: VIEW.waterRoughness });
      waterMaterial.map = waterTexture;
      const water = make.mesh(new THREE.PlaneGeometry(RIVER.visualHalfWidth * 2, VIEW.riverLength), waterMaterial, {
        shadow: false,
        at: [0, 0, VIEW.riverCenterZ],
      });
      water.rotation.x = -Math.PI / 2;

      const bankTexture = make.canvasTexture(BANK_ART.tile, BANK_ART.tile, paintBank, {
        repeat: [VIEW.bankRepeatAcross, VIEW.bankRepeatAlong],
      });
      [-1, 1].forEach((side) => {
        const bankMaterial = make.mat(STAGE_SETTINGS.white, { fresh: true, rough: VIEW.bankRoughness });
        bankMaterial.map = bankTexture;
        const bank = make.mesh(new THREE.PlaneGeometry(VIEW.bankWidth, VIEW.riverLength), bankMaterial, {
          shadow: false,
          at: [side * (RIVER.visualHalfWidth + VIEW.bankWidth / 2), VIEW.bankY, VIEW.riverCenterZ],
        });
        bank.rotation.x = -Math.PI / 2;
        make.box(VIEW.bankEdgeWidth, VIEW.bankEdgeHeight, VIEW.riverLength, PALETTE.bankEdge, {
          shadow: false,
          at: [side * (RIVER.visualHalfWidth + VIEW.bankEdgeX), VIEW.bankEdgeY, VIEW.riverCenterZ],
        });
      });

      const rockMaterial = make.unlit(PALETTE.bankRock, { fresh: true });
      const reedMaterial = make.unlit(PALETTE.bankReed, { fresh: true });
      const decorItems = [];
      for (let index = 0; index < DECOR.perSide; index++) {
        [-1, 1].forEach((side) => {
          const seed = index * 7 + (side > 0 ? DECOR.sideSeed : 0);
          const z = VIEW.decorWrapStart + ((seed * DECOR.zStep) % (VIEW.decorWrapEnd - VIEW.decorWrapStart));
          const offset = RIVER.visualHalfWidth + DECOR.edgeOffset + ((seed * DECOR.offsetStep) % DECOR.acrossSpread);
          const size = DECOR.sizeBase + ((seed * DECOR.sizeStep) % DECOR.sizeSpread);
          const node = make.group({ at: [side * offset, 0, z] });
          if (seed % DECOR.rockEvery === 0) {
            make.ico(DECOR.rockRadius * size * DECOR.rockScale, 0, rockMaterial, { parent: node, at: [0, DECOR.rockY * size, 0], shadow: false });
          } else {
            for (let reed = 0; reed < DECOR.reedCount; reed++) {
              const reedX = (reed - 1) * DECOR.reedSpacing;
              const height = DECOR.reedHeight * size * (DECOR.reedHeightFloor + (reed % 2) * DECOR.reedHeightJitter);
              const blade = make.cyl(DECOR.reedRadius, DECOR.reedRadius * DECOR.reedTaper, height, reedMaterial, {
                parent: node,
                at: [reedX, height / 2, reed % 2 ? DECOR.reedForwardZ : DECOR.reedBackZ],
                seg: DECOR.reedSegments,
                shadow: false,
              });
              blade.rotation.z = (reed - 1) * DECOR.reedTilt;
            }
          }
          decorItems.push({ node, z });
        });
      }

      // ---- lantern view -----------------------------------------------------------------------------------------------
      const lanternGroup = make.group();
      const paperMaterial = make.mat(PALETTE.lanternPaper, {
        fresh: true,
        rough: 0.7,
        emissive: PALETTE.lanternPaper,
        emissiveIntensity: LANTERN_ART.paperGlow,
      });
      const capMaterial = make.mat(PALETTE.lanternCap, { rough: 0.8 });
      const ribMaterial = make.mat(PALETTE.lanternRib, { rough: 0.85 });
      make.cyl(LANTERN_ART.paperTopRadius, LANTERN_ART.paperBottomRadius, LANTERN_ART.paperHeight, paperMaterial, {
        parent: lanternGroup,
        at: [0, LANTERN_ART.paperY, 0],
        seg: LANTERN_ART.paperSegments,
        shadow: false,
      });
      make.cyl(LANTERN_ART.capRadius, LANTERN_ART.capRadius, LANTERN_ART.capHeight, capMaterial, {
        parent: lanternGroup,
        at: [0, LANTERN_ART.capTopY, 0],
        seg: LANTERN_ART.capSegments,
        shadow: false,
      });
      make.cyl(LANTERN_ART.capRadius, LANTERN_ART.capRadius, LANTERN_ART.capHeight, capMaterial, {
        parent: lanternGroup,
        at: [0, LANTERN_ART.capBottomY, 0],
        seg: LANTERN_ART.capSegments,
        shadow: false,
      });
      LANTERN_ART.ribYs.forEach((ribY) => {
        const rib = make.mesh(new THREE.TorusGeometry(LANTERN_ART.ribRadius, LANTERN_ART.ribTube, LANTERN_ART.ribRadialSegments, LANTERN_ART.ribTubularSegments), ribMaterial, {
          parent: lanternGroup,
          at: [0, ribY, 0],
          shadow: false,
        });
        rib.rotation.x = Math.PI / 2;
      });
      const flameMesh = make.cone(LANTERN_ART.flameRadius, LANTERN_ART.flameHeight, make.unlit(PALETTE.flame, { fresh: true, bright: LANTERN_ART.flameBright }), {
        parent: lanternGroup,
        at: [0, LANTERN_ART.flameY, 0],
        seg: LANTERN_ART.coneSegments,
        shadow: false,
      });
      const halo = make.glow(PALETTE.halo, LANTERN_ART.haloSize, {
        parent: lanternGroup,
        at: [0, LANTERN_ART.paperY + LANTERN_ART.haloOffsetY, 0],
        opacity: LANTERN_ART.haloOpacity,
      });
      const poolGlow = make.glow(PALETTE.flamePool, LANTERN_ART.poolSize, {
        at: [0, LANTERN_ART.poolY, 0],
        opacity: LANTERN_ART.poolOpacity,
        depthTest: false,
      });

      // ---- entity pools and views -------------------------------------------------------------------------------------
      const buildBranchMesh = () => {
        const group = make.group();
        const log = make.cyl(BRANCH_ART.logRadius, BRANCH_ART.logRadius * BRANCH_ART.logTaper, BRANCH_ART.logLength, PALETTE.branchWood, {
          parent: group,
          at: [0, BRANCH_ART.logY, 0],
          seg: BRANCH_ART.logSegments,
          shadow: false,
        });
        log.rotation.z = Math.PI / 2;
        const twigA = make.cyl(BRANCH_ART.twigRadius, BRANCH_ART.twigRadius * BRANCH_ART.twigTaper, BRANCH_ART.twigLength, PALETTE.branchWoodDark, {
          parent: group,
          at: [BRANCH_ART.twigOffset, BRANCH_ART.logY + BRANCH_ART.twigAY, BRANCH_ART.twigAZ],
          seg: BRANCH_ART.twigSegments,
          shadow: false,
        });
        twigA.rotation.set(...BRANCH_ART.twigARotation);
        const twigB = make.cyl(BRANCH_ART.twigRadius, BRANCH_ART.twigRadius * BRANCH_ART.twigTaperShort, BRANCH_ART.twigLength * BRANCH_ART.twigScaleShort, PALETTE.branchWoodDark, {
          parent: group,
          at: [-BRANCH_ART.twigOffset, BRANCH_ART.logY + BRANCH_ART.twigBY, BRANCH_ART.twigBZ],
          seg: BRANCH_ART.twigSegments,
          shadow: false,
        });
        twigB.rotation.set(...BRANCH_ART.twigBRotation);
        BRANCH_ART.leaves.forEach((leaf) => {
          make.ico(BRANCH_ART.leafSize * leaf.scale, 0, leaf.light ? PALETTE.branchLeafLight : PALETTE.branchLeaf, {
            parent: group,
            at: [leaf.x, BRANCH_ART.logY + leaf.y, leaf.z],
            shadow: false,
          });
        });
        return group;
      };
      const buildFireflyMesh = () => {
        const group = make.group();
        const glow = make.glow(PALETTE.fireflyGlow, FIREFLY_ART.glowSize, {
          parent: group,
          at: [0, FIREFLY_ART.bodyY + FIREFLY_ART.glowOffsetY, 0],
          opacity: FIREFLY_ART.glowOpacity,
        });
        make.sphere(FIREFLY_ART.bodyRadius, make.unlit(PALETTE.firefly, { fresh: true, bright: FIREFLY_ART.bright }), {
          parent: group,
          at: [0, FIREFLY_ART.bodyY, 0],
          shadow: false,
        });
        group.userData.glow = glow;
        return group;
      };
      const branchPool = ctx.pool(buildBranchMesh);
      const fireflyPool = ctx.pool(buildFireflyMesh);
      const entityViews = new Map();

      /** Removes every entity mesh from the scene and returns it to its pool. */
      const clearEntityViews = () => {
        entityViews.forEach((mesh, entity) => {
          if (entity.kind === 'branch') branchPool.release(mesh);
          else fireflyPool.release(mesh);
        });
        entityViews.clear();
      };

      /**
       * Brings entity meshes in line with the rules' live entities and animates them.
       * @param {number} time game seconds
       */
      const syncEntityViews = (time) => {
        const live = new Set();
        run.entities.forEach((entity) => {
          live.add(entity);
          let mesh = entityViews.get(entity);
          if (!mesh) {
            if (entity.kind === 'branch') {
              mesh = branchPool.get();
              mesh.scale.set(entity.halfWidth, 1, BRANCH_ART.depthScale);
            } else {
              mesh = fireflyPool.get();
            }
            entityViews.set(entity, mesh);
          }
          if (entity.kind === 'branch') {
            mesh.position.set(entity.x, VIEW.branchY, entity.z);
            mesh.rotation.y = Math.sin(time * BRANCH_ART.swayRate + entity.x * BRANCH_ART.swayXRate) * BRANCH_ART.swayReach;
            mesh.rotation.z = Math.sin(time * BRANCH_ART.rollRate + entity.z) * BRANCH_ART.rollReach;
          } else {
            const bob = Math.sin(time * FIREFLY_ART.bobRate + entity.x * FIREFLY_ART.xPhaseRate + entity.z) * FIREFLY_ART.bobAmplitude;
            mesh.position.set(entity.x, FIREFLY_ART.groupY + bob, entity.z);
            mesh.userData.glow.material.opacity =
              FIREFLY_ART.glowOpacity * (FIREFLY_ART.flickerFloor + FIREFLY_ART.flickerAmp * Math.sin(time * FIREFLY_ART.flickerRate + entity.x * FIREFLY_ART.zPhaseRate));
          }
        });
        entityViews.forEach((mesh, entity) => {
          if (live.has(entity)) return;
          if (entity.kind === 'branch') branchPool.release(mesh);
          else fireflyPool.release(mesh);
          entityViews.delete(entity);
        });
      };

      // ---- HUD and models ---------------------------------------------------------------------------------------------
      const models = createModels(save);
      const loadoutNow = () => readLoadout(models);
      const distanceStat = ui.stat('Distance', 0);
      const fireflyStat = ui.stat('Fireflies', 0);
      const emberStat = ui.stat('Embers', models.wallet.get());
      const flameBar = ui.progress('Flame', HUD.flameSafeColor);
      const goalLine = ui.el('div', 'ld-goal', '');
      const hint = ui.hint(HUD.hint);
      ui.shop(models.upgrades, { wallet: models.wallet, describe: true });

      /** The next lifetime goal to show under the flame bar. */
      const nextGoalText = () => {
        const next = models.profile.achievements().find((entry) => !entry.done);
        if (!next) return 'Every river goal gathered';
        return `${next.row.text}: ${Math.min(next.progress, next.row.target)}/${next.row.target}`;
      };

      /** Draws every HUD readout from the current run. */
      const drawHud = () => {
        const loadout = loadoutNow();
        const maxFlame = Math.max(loadout.maxFlame, 1);
        const flameFraction = clamp(run.flame / maxFlame, 0, 1);
        distanceStat.set(Math.floor(run.distance));
        fireflyStat.set(run.fireflies);
        emberStat.set(models.wallet.get() + Math.floor(run.embers));
        flameBar.set(flameFraction);
        flameBar.label(`${HUD.flameLabelPrefix}${Math.max(0, run.flame).toFixed(1)}s`);
        const flameColor = flameFraction <= HUD.flameDanger ? HUD.flameDangerColor : flameFraction <= HUD.flameWarn ? HUD.flameWarnColor : HUD.flameSafeColor;
        if (flameColor !== shownFlameColor) {
          shownFlameColor = flameColor;
          flameBar.color(flameColor);
          flameBar.el.style.color = flameColor;
        }
      };

      // ---- state ------------------------------------------------------------------------------------------------------
      let run = createRun(loadoutNow());
      let centerGustDirection = -1;
      let shownFlameColor = '';
      let rippleClock = 0;
      let hitFlashSeconds = 0;
      let flamePulseSeconds = 0;

      /**
       * Maps a tap position to a left or right gust. Taps near the centre (including Space) toggle side.
       * @param {number} nx normalised screen x, -1 left .. 1 right
       * @returns {number} -1 left, 1 right
       */
      const directionFromTap = (nx) => {
        if (nx < -RIVER.gustCenterDeadzone) return -1;
        if (nx > RIVER.gustCenterDeadzone) return 1;
        centerGustDirection = -centerGustDirection;
        return centerGustDirection;
      };

      /** Starts or continues a drift with a gust and its visual and sound feedback. */
      const gust = (direction) => {
        if (flow.state === 'over') return;
        const loadout = loadoutNow();
        if (!applyGust(run, direction, loadout)) return;
        const directionVector = direction > 0 ? 1 : -1;
        fx.burst(
          { x: run.x, y: VIEW.lanternY + FEEDBACK.gustOffsetY, z: 0 },
          { ...FEEDBACK.gustBurst, dir: [directionVector * FEEDBACK.gustBurstPush, 0, 0] }
        );
        sfx.play('whoosh', { pitch: direction > 0 ? FEEDBACK.gustPitchRight : 1, vol: FEEDBACK.gustVolume, gap: FEEDBACK.gustGap });
      };

      /**
       * Handles a tap or swipe as a gust, starting the drift if it was waiting.
       * @param {number} direction -1 left, 1 right
       */
      const gustFromInput = (direction) => {
        if (flow.state === 'ready') {
          flow.go('playing');
          hint.hide();
        }
        gust(direction);
      };

      /**
       * The view's response to a collected firefly.
       * @param {DriftEvent} event
       */
      const showFireflyEvent = (event) => {
        fx.burst({ x: event.x, y: FEEDBACK.fireflyBurstY, z: event.z }, FEEDBACK.fireflyBurst);
        fx.ring({ x: event.x, y: FEEDBACK.fireflyRingY, z: event.z }, { color: PALETTE.firefly, size: FEEDBACK.fireflyRingSize, life: FEEDBACK.fireflyRingLife });
        fx.floater(
          `+${event.flameGained.toFixed(1)}s`,
          { x: event.x, y: FEEDBACK.fireflyFloaterY, z: event.z },
          { color: HUD.floaterFlame, size: FEEDBACK.fireflyFloater, gameTime: true }
        );
        if (event.isDoubled) {
          fx.floater('Deep Breath', { x: event.x, y: FEEDBACK.boonY, z: event.z }, { color: HUD.floaterBoon, size: FEEDBACK.boonFloater, gameTime: true });
        }
        sfx.play('coin', { pitch: 1 + Math.min(run.fireflies, FEEDBACK.coinCap) * FEEDBACK.coinPitchStep, gap: FEEDBACK.coinGap });
        fireflyStat.pulse();
        flamePulseSeconds = FEEDBACK.flamePulseSeconds;
      };

      /**
       * The view's response to a branch hit.
       * @param {DriftEvent} event
       */
      const showHitEvent = (event) => {
        hitFlashSeconds = FEEDBACK.hitFlashSeconds;
        fx.burst({ x: event.x, y: FEEDBACK.hitBurstY, z: event.z }, FEEDBACK.hitBurst);
        fx.shake(FEEDBACK.shakeHit);
        fx.flash(FEEDBACK.hitFlashColor, FEEDBACK.hitFlashMs, FEEDBACK.hitFlashStrength);
        fx.floater(
          `-${event.damage.toFixed(1)}s`,
          { x: run.x, y: FEEDBACK.hitFloaterY, z: 0 },
          { color: HUD.floaterHit, size: FEEDBACK.hitFloater, gameTime: true }
        );
        if (event.isKindled) {
          fx.floater('Kindling', { x: run.x, y: FEEDBACK.kindleY, z: 0 }, { color: HUD.floaterBoon, size: FEEDBACK.boonFloater, gameTime: true });
        }
        sfx.play('thud', { pitch: FEEDBACK.hitPitch });
      };

      /**
       * The view's response to a branch graze.
       * @param {DriftEvent} event
       */
      const showGrazeEvent = (event) => {
        fx.burst({ x: event.x, y: FEEDBACK.grazeBurstY, z: event.z }, FEEDBACK.grazeBurst);
        fx.floater(
          `Graze +${event.embers}`,
          { x: run.x, y: FEEDBACK.grazeFloaterY, z: 0 },
          { color: HUD.floaterGraze, size: FEEDBACK.grazeFloater, gameTime: true }
        );
        if (event.flameGained > 0) {
          fx.floater(
            `+${event.flameGained.toFixed(1)}s`,
            { x: run.x, y: FEEDBACK.grazeFlameY, z: 0 },
            { color: HUD.floaterFlame, size: FEEDBACK.boonFloater, gameTime: true }
          );
        }
        sfx.play('tap', { pitch: FEEDBACK.grazePitch, vol: FEEDBACK.grazeVolume, gap: FEEDBACK.grazeGap });
      };

      /** The view handler for each rule event type. */
      const EVENT_VIEWS = { firefly: showFireflyEvent, hit: showHitEvent, graze: showGrazeEvent };

      /**
       * The view's response to the rule events of one step.
       * @param {DriftEvent[]} events
       */
      const handleEvents = (events) => {
        events.forEach((event) => {
          const view = EVENT_VIEWS[event.type];
          if (view) view(event);
        });
      };

      /** Draws the lantern, its flame, its glow pool and its bloom pulse. */
      const drawLantern = (dt, time) => {
        const loadout = loadoutNow();
        const flameFraction = clamp(run.flame / Math.max(loadout.maxFlame, 1), 0, 1);
        const isLow = flameFraction < LANTERN_ART.lowFlameFraction;
        const flickerRate = isLow ? LANTERN_ART.lowFlickerRate : LANTERN_ART.flickerRate;
        const flicker =
          1 +
          Math.sin(time * flickerRate) * LANTERN_ART.flickerAmount +
          Math.sin(time * flickerRate * LANTERN_ART.flickerHarmonicRate) * LANTERN_ART.flickerAmount * LANTERN_ART.flickerHarmonicShare;
        const bob = Math.sin(time * LANTERN_ART.bobRate) * LANTERN_ART.bobAmplitude;
        hitFlashSeconds = Math.max(0, hitFlashSeconds - dt);
        flamePulseSeconds = Math.max(0, flamePulseSeconds - dt);
        const pulse = FEEDBACK.flamePulseSeconds > 0 ? flamePulseSeconds / FEEDBACK.flamePulseSeconds : 0;
        const lean = clamp(-run.vx * LANTERN_ART.leanPerSpeed, -LANTERN_ART.maxLean, LANTERN_ART.maxLean);
        lanternGroup.position.set(run.x, VIEW.lanternY + bob, 0);
        lanternGroup.rotation.z =
          lean + Math.sin(time * LANTERN_ART.idleSwayRate) * LANTERN_ART.swayReach + Math.sin(time * LANTERN_ART.hitSwayRate) * hitFlashSeconds * LANTERN_ART.hitSwayReach;
        lanternGroup.rotation.x = Math.sin(time * LANTERN_ART.pitchSwayRate + LANTERN_ART.pitchSwayPhase) * LANTERN_ART.swayReach * LANTERN_ART.pitchSwayScale;
        const flameScale = (LANTERN_ART.flameScaleBase + flameFraction * LANTERN_ART.flameScaleRange) * flicker + pulse * LANTERN_ART.pulseBoost;
        flameMesh.scale.set(flameScale, flameScale * (LANTERN_ART.flameHeightBase + flicker * LANTERN_ART.flameHeightFlicker), flameScale);
        flameMesh.position.y = LANTERN_ART.flameY + Math.sin(time * flickerRate) * LANTERN_ART.flameWobble;
        halo.material.opacity =
          LANTERN_ART.haloOpacity * (LANTERN_ART.haloOpacityBase + flameFraction * LANTERN_ART.haloOpacityRange) * flicker + pulse * LANTERN_ART.haloPulseOpacity;
        halo.scale.setScalar(LANTERN_ART.haloSize * (LANTERN_ART.haloScaleBase + flameFraction * LANTERN_ART.haloScaleRange) + pulse * LANTERN_ART.haloPulse);
        poolGlow.position.set(run.x, LANTERN_ART.poolY, LANTERN_ART.poolZ);
        poolGlow.material.opacity =
          LANTERN_ART.poolOpacity * (LANTERN_ART.poolOpacityBase + flameFraction * LANTERN_ART.poolOpacityRange) * flicker + pulse * LANTERN_ART.poolPulseOpacity;
        paperMaterial.emissiveIntensity = LANTERN_ART.paperGlow * (LANTERN_ART.paperGlowBase + flameFraction * LANTERN_ART.paperGlowRange) * flicker;
      };

      /** Advances the river scroll, bank decor, ripples and lantern view for one frame. */
      const advanceRiver = (dt, time) => {
        const speed = flow.state === 'playing' ? SCROLL_SPEED_AT(run.distance) : SCROLL_SPEED_AT(0);
        waterTexture.offset.y = (waterTexture.offset.y - (speed * dt) / (VIEW.riverLength / VIEW.waterRepeatAlong)) % 1;
        bankTexture.offset.y = (bankTexture.offset.y - (speed * dt) / (VIEW.riverLength / VIEW.bankRepeatAlong)) % 1;
        decorItems.forEach((item) => {
          item.z += speed * dt;
          if (item.z > VIEW.decorWrapEnd) item.z = VIEW.decorWrapStart;
          item.node.position.z = item.z;
        });
        rippleClock += dt;
        if (rippleClock >= RIPPLE.interval) {
          rippleClock -= RIPPLE.interval;
          fx.ring({ x: run.x, y: RIPPLE.height, z: RIPPLE.zBehind }, { color: RIPPLE.color, size: RIPPLE.size, life: RIPPLE.life, width: RIPPLE.width, bright: RIPPLE.bright });
        }
        drawLantern(dt, time);
        syncEntityViews(time);
        drawHud();
      };

      /** Banks the finished drift, announces any new boon and offers another go. */
      const showResult = () => {
        const earned = settleRun(models, run);
        const unlockedIds = models.newUnlocks.splice(0);
        goalLine.textContent = nextGoalText();
        const rows = [
          ['Distance', `${Math.round(run.distance)} m`],
          ['Fireflies', run.fireflies],
          ['Grazes', run.grazes],
          ['Embers earned', earned],
          ['Best drift', `${models.profile.stat('bestDistance')} m`],
        ];
        unlockedIds.forEach((id) => rows.push(['Boon', UNLOCK_NAMES[id] || id]));
        sfx.play('lose');
        const text = unlockedIds.length ? 'The flame guttered out. The river teaches something new.' : 'The flame guttered out.';
        ui.banner({ title: 'Lantern out', text, stats: rows, button: 'Drift again' }).then(() => ctx.restart());
      };

      /** Rebuilds the starting run when an upgrade is bought before a drift begins. */
      const refreshReadyRun = () => {
        if (flow.state !== 'ready') return;
        run = createRun(loadoutNow());
        clearEntityViews();
        goalLine.textContent = nextGoalText();
        drawHud();
      };

      // ---- phases: each state owns its own update ----------------------------------------------------------------
      const flow = Kit.fsm(
        {
          ready: {},
          playing: {
            enter: () => hint.hide(),
            update(dt) {
              const events = stepRun(run, dt, loadoutNow(), Math.random);
              handleEvents(events);
              if (run.isOver) flow.go('over');
            },
          },
          over: { enter: showResult },
        },
        'ready'
      );

      input.onTap(({ nx }) => gustFromInput(directionFromTap(nx)));
      input.onSwipe((direction) => {
        if (direction === 'left') gustFromInput(-1);
        else if (direction === 'right') gustFromInput(1);
      });
      models.upgrades.on(refreshReadyRun);

      goalLine.textContent = nextGoalText();
      drawHud();

      return {
        update(dt, time) {
          flow.update(dt, time);
          advanceRiver(dt, time);
        },
        /** Facts about the drift for scripted playtests and the developer overlay. */
        debugState: () => ({
          phase: flow.state,
          x: Number(run.x.toFixed(DEBUG_PRECISION.position)),
          vx: Number(run.vx.toFixed(DEBUG_PRECISION.position)),
          flame: Number(run.flame.toFixed(DEBUG_PRECISION.time)),
          distance: Number(run.distance.toFixed(DEBUG_PRECISION.distance)),
          fireflies: run.fireflies,
          grazes: run.grazes,
          hits: run.hits,
          entities: run.entities.length,
          grace: Number(run.graceSeconds.toFixed(DEBUG_PRECISION.time)),
          wallet: models.wallet.get(),
        }),
      };
    },
  });
})();
