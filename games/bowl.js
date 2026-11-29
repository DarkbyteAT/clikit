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
 * Owns:  the scene (lane, oil sheen, gutters, lamp posts, the pins, ball, aim line, the ghost line that teaches), the team on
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
  /** Numbers per bone position in a figure's world pose. */
  const BONE_STRIDE = Kit.rig.VECTOR_STRIDE;

  // =====================================================================================================================
  // LOOK AND FEEL TABLES
  // =====================================================================================================================

  const COLORS = {
    skyTop: 0x0d1030,
    skyBottom: 0x2a1840,
    lane: 0x6a4222,
    approach: 0x4a2f1a,
    oil: 0xffe8c8,
    gutter: 0x1a1426,
    wall: 0x2c2140,
    lantern: 0xffb04a,
    // A knocked lantern goes out: unlit paper, pale grey-brown, apart from the glowing ones and from the lane's wood.
    lanternFallen: 0xa89880,
    // The lamps on the posts: a paler, cooler light than the pins, so the eye goes to the amber pins.
    lamp: 0xfff1d6,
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
    approachLength: 9, // metres drawn behind the foul line, where the team stands, to the bottom of the aiming seat's picture
    approachWidth: 4, // metres: the floor the team stands on, wider than the lane
    wallHeight: 0.35,
    arrowDistance: 4.6, // metres: the targeting arrows, as on a real lane
    arrowSpacing: 0.13, // metres between arrows across the lane
    arrowCount: 7,
    aimLength: 6, // metres of aim line drawn ahead of the ball while aiming
    lanternSegments: 12,
    postsPerSide: 8, // lamp posts along each side of the lane
    postHeight: 0.8, // metres: low posts, so the lamps stay in the lane's band of the picture, never up by the HUD
    postRadius: 0.025,
    postClearance: 0.3, // metres from the side wall's outer face to the post
    postColor: 0x3a2a1c,
    boardSeams: 9, // dark lines between the boards, so the lane reads as wood
    seamWidth: 0.004, // metres
    seamColor: 0x4a2c14,
    sparkCount: 26,
    // Metres from the camera: where the night haze starts and where it hides everything. The aiming seat sits about
    // 24 m behind the foul line (more on a short screen), so the haze starts past the pins (about 42 m away) and never
    // dims them.
    fog: [54, 120],
    water: { width: 40, length: 80, depth: 0.4, centreZ: -10 }, // metres: the river the lane is built over
    film: 0.004, // metres: thickness of flat overlays (the oil sheen, the aim line), just clear of the lane
    edgeInset: 0.02, // metres: the oil stops this short of each edge of the boards
    gutterDrop: 0.06, // metres the gutter floor sits below the lane
    gutterFloor: 0.02, // metres: thickness of the gutter floor
    wallThickness: 0.06,
    wallSink: 0.08, // metres the side wall sits below the lane surface
    arrowSize: { radius: 0.035, length: 0.12 },
    arrowStagger: 0.15, // metres each arrow out from the centre sits further down the lane, as on a real lane
    postFirstZ: -1.5, // metres: the nearest post, past the foul line so the team and the bowler stay clear
    postLamp: { radius: 0.08, widthSegments: 10, heightSegments: 8 },
    // Night lighting: the kit's daylight defaults wash a wooden lane pale pink. Dim, warm and low, so the wood stays brown
    // and the glowing pins and lamps are the brightest things in the picture.
    light: { ambient: 0.55, skyLight: 0xb0a090, groundLight: 0x3a2a24, sunColor: 0xffd0a0, sunIntensity: 0.7 },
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
   * The team on the approach. A wardrobe person stands about 1.1 m before scaling; at `scale` they are about
   * 1.4 m to the shoulders and 1.75 m to the top of the hair, big-headed toons whose shoulders (about 0.55 m) take
   * half the lane's width, so they read as people beside a lane rather than over it. The bowler starts
   * `approachStart` metres behind the foul line (a four-step approach) and the delivery's travel carries them to
   * the line. `handOffset` is how far the bowling hand is from the body's centre at the release,
   * so the bowler stands that far inside the line the player chose. Teammates wait beside the lane near the foul
   * line, outside the side walls (the lane, gutter and wall end 0.85 m from the centre) and outside the widest
   * stance. They wait on the bowler's hand side, the side the aiming seat sits on, so from the seat they stand at
   * that edge of the picture, never over the lane or the bowler; `bench` is for a right-handed bowler and is
   * mirrored for a left-handed one.
   */
  const TEAM_LOOK = {
    scale: 1.25,
    preset: 'toon',
    // Metres behind the foul line: within the `bowl` row's longest travel (2 figure units, 2.5 m at this scale).
    approachStart: 2,
    lineShort: 0.15, // metres short of the foul line the slide ends
    handOffset: 0.16, // metres
    // x, z metres; heading radians, turned in, so each watches the bowler and the lane. The nearer one stands
    // further out, so the two never cover each other from the seat.
    bench: [
      { x: 1.3, z: 0.3, heading: -0.62 * Math.PI },
      { x: 1.75, z: 1.3, heading: -0.7 * Math.PI },
    ],
    sculptSliceMs: 4, // milliseconds per frame given to sculpting a character still being made
    facingPins: Math.PI, // heading that faces down the lane (0 faces +Z, the camera)
  };
  /** Recipe overrides for anyone on the lane: empty hands (the ball is the only thing carried), no coat or pack. */
  const EMPTY_HANDS = Object.freeze({ 'fill:outerwear': null, 'fill:back': null, 'fill:handLeft': null, 'fill:handRight': null });

  /**
   * How much of the screen the interface may cover, CSS pixels, which the aiming seat is solved against. Measured
   * with `ui.covered`: upright (390 x 844 and 360 x 640) the top bar, scorecard and who-is-up line end 139 px down
   * and the corner button with a one-line hint reach 111 px up; on a phone on its side (844 x 390, 640 x 360) the top
   * row ends 91 px down and the bottom reaches 105 px up. Each band keeps 5 to 11 px over that, and counts the hint
   * whether or not it is up, so the camera does not jump as a hint comes and goes; every cue fits the hint on one
   * line of a 360 px phone (tools/test-bowl-ui.js). `framing` checks the picture against the bands the page
   * actually covers, so a HUD that outgrows these numbers breaks a promise. The bottom band is never more than
   * `bottomShare` of the screen's height, so on a short screen the bowler keeps room to be drawn whole.
   */
  const HUD_BAND = Object.freeze({ portrait: { top: 150, bottom: 120, bottomShare: 0.31 }, landscape: { top: 100, bottom: 110, bottomShare: 0.3 } });
  /** CSS pixels between the bottom HUD band and the bowler's feet at the address: the shoes reach this far below the foot bones. */
  const FEET_CLEARANCE = 20;

  /**
   * The aiming seat (`Kit.seat.solve`): behind the approach, far and high enough that the bowler is seen whole from
   * the address to the slide, with the lane and the pins above their head and the teammates at the edges. `fit`:
   * the plane across the view that must be seen this wide, metres (the teammates beside the foul line); `anchor`:
   * the bowler's feet at the address, which sit just above the bottom HUD band on every screen; `under`: the top
   * of the back row of pins, which must clear the top band, so a short screen seats the camera further back;
   * `least`: the camera is never nearer the fit plane than this, metres, so on a wide screen the pins do not
   * shrink to dots and the bowler's follow-through stays under them; `fit.halfWidth` is measured about the seat's
   * own line. `shoulder`: the seat sits this far across from the ball's line, on the bowling hand's side and
   * looking straight down the lane (`Kit.seat`'s `side`), so the ball rolls out from behind the bowler's body
   * within a few metres of the release instead of being hidden by it until the cut to the ride, and the push-away,
   * swing and follow-through are seen from three quarters behind rather than edge-on. The lens is narrow (degrees)
   * and the seat far, so the pins, about 42 m away, read while the bowler, near the fit plane, keeps their size.
   */
  const AIM_SEAT = Object.freeze({
    toward: -1,
    fit: { z: 0.2, halfWidth: 1.75 },
    shoulder: 0.6, // metres
    anchor: { y: 0, z: TEAM_LOOK.approachStart },
    // Metres; 5 cm over the pin tops, so the seat's search, which stops within a hair of the band, leaves them clear.
    under: { y: PIN.height + 0.05, z: Math.min(...PIN_LAYOUT.map((slot) => RULES.pinSpot(slot).z)) },
    least: 14,
    // Metres: a tall phone rises towards the top of the range until the pins meet the HUD, filling the sky between
    // them; a short one stays low and backs off. Capped so the lane is never seen from overhead.
    portrait: { fov: 18, heightRange: [4.8, 7] },
    landscape: { fov: 24, heightRange: [3, 4.5] },
  });

  /**
   * The camera's two shots: the aiming seat while the bowler steps up and releases, then riding behind the ball
   * down the lane and holding on the pins. A change of shot is a cut; within a shot the camera eases. Seen from
   * behind, the bowler's body hides the ball for metres after the release (their big heads and the high seat put
   * the lane beyond them at their own height on screen), so the cut to the ride comes as the ball leaves the
   * hand's swing, `ballClearOfHand` metres past the release, and the seat promises the bowler never covers the
   * rolling ball after that (a later cut breaks the promise). The ride starts `back` metres behind the ball on
   * the seat's line, beside the bowler rather than through them, and drifts to the lane's centre over its first
   * `sideFade` metres of the ball's travel. The team is drawn only in the seat: on a phone held upright the ride's
   * narrow picture already leaves them out, and on a wide one they would stand in front of it. Distances in
   * metres, the lens in degrees.
   */
  const CAMERA = {
    follow: { back: 3, up: 1.15, lookAhead: 4, fov: 40, sideFade: 6 },
    ballClearOfHand: 0.6,
    nearestToPins: 3.6, // metres in front of the head pin the camera stops riding with the ball
    smoothing: 5, // per second: how quickly the camera eases to where it wants to be
  };
  /** Where the ball is (z, metres) when the camera cuts from the seat to the ride: just clear of the bowling hand. */
  const RIDE_FROM_Z = LANE.releaseZ - CAMERA.ballClearOfHand;

  /**
   * A character on screen, for `framing`: every bone is a disc of `limb` metres radius, and the head (big, on
   * these toon people) a disc of `head` metres radius centred `headLift` metres above its bone.
   */
  const FIGURE_BOUNDS = Object.freeze({ limb: 0.1, head: 0.3, headLift: 0.22 });

  /** Facets of the ball drawn in a hand: segments around and from pole to pole (it is drawn near and large). */
  const HELD_BALL_SEGMENTS = Object.freeze({ around: 16, down: 12 });
  /**
   * Fall of a knocked lantern: seconds to lie down, how far it lies over (radians), and how high its foot rises
   * as it lies, as a share of its radius (a pin on its side rests on its belly, not on its foot).
   */
  const FALL = { seconds: 0.3, lean: 1.45, restLift: 0.6 };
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
  const GHOST = { thrown: { power: 0.75, angle: 0, curve: 0.6, stance: -0.3 }, every: 0.12, most: 24, radius: 0.045, opacity: 0.85, breathe: 0.2, breathsPerSecond: 0.8 };

  /**
   * Keyboard play (and two taps): ←/→ step where the bowler stands, ↑/↓ add or take away hook, Space or Enter
   * starts the pace gauge and a second press rolls at the pace it shows. The gauge sweeps up and down once per
   * `gaugeSeconds`.
   */
  const KEYS = { stanceStep: 0.2, hookStep: 0.25, gaugeSeconds: 1.6 };
  /** Cells in the pace gauge's bar, and the filled and empty cell: ten cells, a tenth of full pace each. */
  const PACE_BAR_CELLS = 10;
  const PACE_BAR_FULL = '▮';
  const PACE_BAR_EMPTY = '▯';

  /**
   * What a screen reader hears for each kind of roll (`RULES.rollKindOf`), and each mark on the card in words.
   */
  const SPOKEN_RESULT = {
    strike: () => 'Strike!',
    spare: (knocked) => 'Spare, ' + knocked + ' to clear the rack.',
    miss: () => 'Missed: no pins.',
    open: (knocked) => knocked + (knocked === 1 ? ' pin.' : ' pins.'),
  };
  const SPOKEN_MARK = { X: 'strike', '/': 'spare', '-': 'miss' };

  /** Strike and spare words, and what a good game is called on the results card. */
  const WORDS = { strike: 'STRIKE', spare: 'SPARE', miss: 'Miss', fine: 200, good: 120 };

  const HOW_TO_PLAY = [
    ['Swipe up', 'roll the ball'],
    ['Swipe speed', 'pace: faster hits harder'],
    ['Where the swipe starts', 'where your bowler stands'],
    ['Curl the end of the swipe', 'hook: it turns once off the oil'],
    ['Aim for', 'the gap just right of the front pin'],
    ['Glowing dots', 'a good line: copy it until you have your own'],
    ['Tap twice', 'roll at the pace gauge, no swipe needed; you stand where you tap'],
    ['Keys', '← → stand, ↑ ↓ hook, Space twice to roll'],
  ];

  /** CSS pixels: a phone this narrow or narrower drops the words "is up" from the who-is-up line, so the line fits. */
  const NARROW_PHONE_PX = 380;

  /**
   * Where the game's own HUD pieces sit, CSS pixels. Upright, the scorecard, the who-is-up line, a toast and the
   * hint sit inside the HUD layer (which already starts under the top bar and ends over the action bar) and stack
   * in one column, each top the one above it plus its height and a gap. The keys readout, and on a phone on its
   * side the scorecard and the who-is-up line, are fixed to the screen instead: those offsets are from the
   * screen's edge inside the safe area (`keysBottom`, `sideRowTop`, `sideBelowRow`).
   */
  const HUD_PLACE = Object.freeze({
    cardTop: 4, // the scorecard, just under the top bar
    whereTop: 56, // the who-is-up line: under the scorecard (44 px frames, borders and a 6 px gap)
    toastTop: 96, // a toast: under the who-is-up line (about 30 px tall) with a 10 px gap
    hintBottom: 8, // the coaching hint, just above the action bar
    keysBottom: 20, // the keys readout, level with the How to play button in the action bar's row
    // Width kept clear beside the keys readout: the How to play corner button (about 107 px, 16 px from the edge),
    // the readout's own 16 px inset and up to 24 px of padding, and an 8 px gap.
    cornerRoom: 172,
    edgeGap: 8, // least gap between a centred line and the screen's edge; a longer line is cut short
    sideRowTop: 10, // on a phone on its side: the scorecard in the top bar's row, level with its buttons
    sideBelowRow: 64, // on a phone on its side: the who-is-up line under that row (44 px buttons, 10 px gap)
  });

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
    // The How to play button sits in the corner, so a swipe that starts low in the middle lands on the lane.
    layout: { stats: 'top-center', actions: 'bottom-right' },
    css: `
      /* Offsets are inside the HUD layer, which already sits within the safe area, under the top bar and over the action bar. */
      & .bowl-card { position: absolute; left: 50%; top: ${HUD_PLACE.cardTop}px; transform: translateX(-50%); display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)) minmax(0, 1.6fr); width: min(96vw, 520px); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--panel); font: 700 13px var(--body); color: var(--ink); pointer-events: none; }
      & .bowl-frame { display: grid; grid-template-rows: auto auto; border-left: 1px solid var(--line); min-height: 44px; }
      & .bowl-frame:first-child { border-left: 0; }
      & .bowl-frame.is-now { background: rgba(255, 176, 74, 0.22); box-shadow: inset 0 -3px 0 var(--accent); }
      & .bowl-marks { display: flex; justify-content: flex-end; gap: 3px; padding: 1px 3px; min-height: 22px; font: 800 17px/1.25 var(--body); color: var(--ink); }
      & .bowl-marks b { font-weight: 900; text-decoration: underline; text-underline-offset: 2px; text-decoration-thickness: 2px; }
      & .bowl-total { text-align: center; font: 800 16px var(--display); }
      /* Read by a screen reader, not drawn: the same hiding as the kit's spoken line. */
      & .bowl-frame-words { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      /* On a narrow phone three-digit totals in neighbouring frames would run together at 16 px. */
      @media (max-width: 400px) { & .bowl-total { font-size: 14px; } }
      & .bowl-where { position: absolute; left: 50%; top: ${HUD_PLACE.whereTop}px; transform: translateX(-50%); padding: 4px 10px; border-radius: 999px; background: var(--panel); font: 800 14px var(--body); color: var(--ink); pointer-events: none; white-space: nowrap; box-sizing: border-box; max-width: calc(100vw - ${HUD_PLACE.edgeGap * 2}px); overflow: hidden; text-overflow: ellipsis; }
      /* Beside the How to play button, in the action bar's row. At two lines (set close, at 1.2) it clears the
         coaching hint on a 360 px phone; the pace gauge adds a third, so the hint is taken down when the gauge
         starts (its words were said aloud). */
      & .bowl-keys { position: fixed; left: max(16px, env(safe-area-inset-left, 0px)); bottom: calc(env(safe-area-inset-bottom, 0px) + ${HUD_PLACE.keysBottom}px); max-width: calc(100vw - ${HUD_PLACE.cornerRoom}px); white-space: normal; padding: 6px 12px; border-radius: 8px; background: var(--panel); font: 700 14px/1.2 var(--body); color: var(--ink); pointer-events: none; }
      & .bowl-keys[hidden] { display: none; }
      & .bowl-keys-part { white-space: nowrap; }
      & .bowl-keys-line { display: block; }
      @media (max-width: ${NARROW_PHONE_PX}px) { & .bowl-where-verb { display: none; } }
      & .hint { bottom: ${HUD_PLACE.hintBottom}px; max-width: 82vw; padding: 8px 14px; border: 1px solid var(--line); background: var(--panel); color: var(--ink); font: 800 16px/1.25 var(--body); text-align: center; }
      & .action { min-height: 48px; min-width: 120px; }
      & .action b { font: 800 16px var(--body); }
      & .toast { top: ${HUD_PLACE.toastTop}px; font-family: var(--display); font-weight: 800; letter-spacing: 0.04em; }
      & .modal-card .rows span { color: var(--dim); }
      & .modal-card .rows b { text-align: right; }
      & .primary, & .choice { min-height: 48px; }
      /* A phone on its side: the scorecard moves up into the top bar's row, between the buttons and the stats, the
         keys readout narrows to stay beside the centred hint, and the hint keeps to one line, so the lane keeps the
         middle of the screen. */
      @media (orientation: landscape) and (max-height: 520px) {
        & #game-name { display: none; }
        & #hud-top #stats { margin-inline: auto 0; justify-content: flex-end; }
        & .bowl-card { position: fixed; top: calc(env(safe-area-inset-top, 0px) + ${HUD_PLACE.sideRowTop}px); width: min(46vw, 440px); }
        & .bowl-where { position: fixed; top: calc(env(safe-area-inset-top, 0px) + ${HUD_PLACE.sideBelowRow}px); }
        & .bowl-keys { max-width: 20vw; }
        & .hint { max-width: 54vw; font-size: 15px; }
      }
    `,
  };

  // =====================================================================================================================
  // DRAWING HELPERS
  // =====================================================================================================================

  /**
   * The HUD's bands on a screen.
   * @param {{h: number, portrait: boolean}} size the screen, CSS pixels
   * @returns {{top: number, bottom: number}} CSS pixels covered at the top and at the bottom
   */
  const hudBands = (size) => {
    const band = HUD_BAND[size.portrait ? 'portrait' : 'landscape'];
    return { top: band.top, bottom: Math.min(band.bottom, band.bottomShare * size.h) };
  };

  /**
   * The aiming seat solved for a screen: the bowler's feet at the address just above the bottom HUD band.
   * @param {{w: number, h: number, aspect: number, portrait: boolean}} size the screen, CSS pixels (`ctx.size`)
   * @param {number} side metres across the lane the seat sits (`seatSideFor`)
   * @returns {{at: number[], look: number[], fov: number}} metres and degrees (kit/seat.js `SolvedSeat`)
   */
  const aimSeat = (size, side) => {
    const bands = hudBands(size);
    return Kit.seat.solve({ ...AIM_SEAT, side, anchor: { ...AIM_SEAT.anchor, at: 1 - (bands.bottom + FEET_CLEARANCE) / size.h } }, size, bands.top);
  };

  /** +1 for a right-handed bowler, -1 for a left-handed one: the side of the body the ball is carried on. */
  const handSideOf = (row) => (row.hand === 'left' ? -1 : 1);

  /**
   * Where across the lane the aiming seat sits for a bowler and a stance: `AIM_SEAT.shoulder` out from the ball's
   * line on the bowling hand's side.
   * @param {Object} row a RULES.TEAM row
   * @param {number} stance -1..1
   * @returns {number} metres
   */
  const seatSideFor = (row, stance) => stance * LANE.stanceHalfWidth + handSideOf(row) * AIM_SEAT.shoulder;

  /**
   * The camera's wish for a moment: where it sits, where it looks and how wide.
   * @param {?number} ballZ metres; null while nothing rolls
   * @param {{w: number, h: number, aspect: number, portrait: boolean}} size the screen, CSS pixels
   * @param {number} side metres across the lane the aiming seat sits
   * @returns {{at: number[], look: number[], fov: number, isRiding: boolean}} metres and degrees; `isRiding`:
   *   the camera is riding with the ball, not in the aiming seat
   */
  const cameraWish = (ballZ, size, side) => {
    if (ballZ === null || ballZ > RIDE_FROM_Z) return { ...aimSeat(size, side), isRiding: false };
    const view = CAMERA.follow;
    const ridingZ = Math.max(ballZ, -LANE.length + CAMERA.nearestToPins);
    const across = side * clamp(1 - (RIDE_FROM_Z - ballZ) / view.sideFade);
    return { at: [across, view.up, ridingZ + view.back], look: [across, 0, ridingZ - view.lookAhead], fov: view.fov, isRiding: true };
  };

  /** The heading a fallen pin lies along, as the instanced mesh's turn about y (it tips towards its own -z). */
  const turnForHeading = (heading) => -heading;

  /** Marks for the card: X and / are bold and underlined, a miss is a long dash, so none reads by colour alone. */
  const markNode = (h, mark) => {
    if (mark === 'X' || mark === '/') return h('b', null, mark);
    return h('span', null, mark === '-' ? '\u{2013}' : mark);
  };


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
    /** Advances the body by `dt` seconds and poses it where it stands. */
    const draw = (dt) => {
      Kit.motion.advance(motion, dt, inFigure(place.x), 0, inFigure(place.z), place.heading);
      Kit.rig.copy(motion.pose, figure.local);
      figure.root.position.set(place.x, 0, place.z);
      figure.root.rotation.set(0, place.heading, 0);
      figure.face(Kit.act.face(motion));
      figure.pose();
    };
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
        // Posed at once, not at the next update: a cut to the seat in this same frame must find them as they now stand.
        draw(0);
      },
      /** The delivery: the approach to the line at `lineZ` with the bowling hand the row says. */
      bowl(lineZ) {
        Kit.act.play(motion, 'bowl', { line: [inFigure(place.x), 0, inFigure(lineZ)], side: row.hand, fade: 0.1 });
      },
      cheer: () => Kit.act.play(motion, 'cheer', { fade: 0.15 }),
      slump: () => Kit.act.play(motion, 'slump', { fade: 0.15 }),
      update: draw,
    };
  };

  // =====================================================================================================================
  // GAME
  // =====================================================================================================================

  /**
   * Builds one session of play.
   * @param {Object} ctx the kit's game context
   * @returns {{update: function(number): void, render: function(): void, dispose: function(): void, debugState: function(): Object, tools: {watchFraming: function(boolean=): void}}}
   */
  const create = (ctx) => {
    const { make, input, fx, sfx, ui, save, camera, THREE, renderer } = ctx;
    const models = RULES.createModels(save);
    // Does the player ask for less motion (no shake, no breathing ghost, no sparks, cuts instead of glides)? Read
    // live: a player who turns reduced motion on mid-game gets a still camera and no shake from then on.
    const stillQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    let isStill = Boolean(stillQuery && stillQuery.matches);
    const onStillChange = (/** @type {MediaQueryListEvent} */ event) => (isStill = event.matches);
    if (stillQuery) stillQuery.addEventListener('change', onStillChange);

    // ---- scene ----
    make.stage({ sky: [COLORS.skyTop, COLORS.skyBottom], fog: SCENE.fog, ...SCENE.light });
    const laneLength = LANE.length + SCENE.deckExtra;
    make.box(LANE.halfWidth * 2, SCENE.laneThickness, laneLength, COLORS.lane, { at: [0, -SCENE.laneThickness / 2, -laneLength / 2] });
    make.box(SCENE.approachWidth, SCENE.laneThickness, SCENE.approachLength, COLORS.approach, { at: [0, -SCENE.laneThickness / 2, SCENE.approachLength / 2] });
    make.box(SCENE.water.width, SCENE.film, SCENE.water.length, COLORS.water, { at: [0, -SCENE.water.depth, SCENE.water.centreZ], shadow: false });
    // A unit-long sheet, stretched to the pattern's oil length by drawOil.
    const oilSheen = make.box(LANE.halfWidth * 2 - SCENE.edgeInset * 2, SCENE.film, 1, make.unlit(COLORS.oil, { transparent: true, opacity: 0.07 }), { at: [0, SCENE.film / 2, 0], shadow: false });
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
    // Board seams: thin dark lines down the lane, so it reads as wood and gives the eye lines to follow to the pins.
    const seams = make.instanced(new THREE.BoxGeometry(SCENE.seamWidth, SCENE.film, laneLength), make.unlit(SCENE.seamColor), SCENE.boardSeams);
    Array.from({ length: SCENE.boardSeams }, (_, index) => index - (SCENE.boardSeams - 1) / 2).forEach((offset, index) => {
      seams.place(index, (offset * (LANE.halfWidth * 2)) / (SCENE.boardSeams + 1), SCENE.film * 1.5, -laneLength / 2);
    });
    seams.commit();
    // Lamps on posts beside the lane, outside the side walls: low, in the lane's band of the picture, never in the sky
    // where the HUD is. One instanced mesh for the posts and one for the lamps.
    const postCount = SCENE.postsPerSide * 2;
    const posts = make.instanced(new THREE.CylinderGeometry(SCENE.postRadius, SCENE.postRadius, SCENE.postHeight, SCENE.triangleSides + 3), make.unlit(SCENE.postColor), postCount);
    const lamps = make.instanced(new THREE.SphereGeometry(SCENE.postLamp.radius, SCENE.postLamp.widthSegments, SCENE.postLamp.heightSegments), make.unlit(COLORS.lamp), postCount);
    const postX = LANE.halfWidth + LANE.gutterWidth + SCENE.wallThickness + SCENE.postClearance;
    const postSpacing = (LANE.length + SCENE.deckExtra + SCENE.postFirstZ) / SCENE.postsPerSide;
    Array.from({ length: postCount }, (_, index) => index).forEach((index) => {
      const side = index % 2 === 0 ? -1 : 1;
      const z = SCENE.postFirstZ - Math.floor(index / 2) * postSpacing;
      posts.place(index, side * postX, SCENE.postHeight / 2, z);
      lamps.place(index, side * postX, SCENE.postHeight + SCENE.postLamp.radius, z);
    });
    posts.commit();
    lamps.commit();

    // The pins: lathe-turned paper lanterns. A lit one glows (its own light, `emissive`); a knocked one goes out and
    // lies down. The glow belongs to the material, not to an instance's colour, so the two states are two instanced
    // meshes over one geometry, and each slot is drawn by one of them and parked in the other.
    const pinGeometry = new THREE.LatheGeometry(PIN_PROFILE.map(([radius, height]) => new THREE.Vector2(radius, height)), SCENE.lanternSegments);
    const pins = make.instanced(pinGeometry, make.mat(COLORS.lantern, { emissive: COLORS.lantern, emissiveIntensity: 0.8 }), PIN_COUNT, { shadow: true });
    const fallenPins = make.instanced(pinGeometry, make.mat(COLORS.lanternFallen), PIN_COUNT, { shadow: true });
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
    // The ball in a hand is drawn in the team's own look view, because that view draws over the lane with a depth
    // buffer of its own: a ball in the lane's scene would be hidden by the whole body, even on the backswing when
    // it is nearer the camera. Released, the lane's ball (lit, rolling, among the pins) takes over.
    const propRows = view.atlas.load(Kit.palette.set('bowl-props', { ball: COLORS.ball })).rows;
    const heldBall = new THREE.Mesh(new THREE.SphereGeometry(BALL.radius, HELD_BALL_SEGMENTS.around, HELD_BALL_SEGMENTS.down));
    view.scene.add(heldBall);
    view.shading.dress(heldBall, { ramp: propRows.ball, shiny: true });

    // ---- HUD ----
    const scoreStat = ui.stat('Score', 0);
    const coinStat = ui.stat('Coins', models.wallet.get());
    models.wallet.on(() => coinStat.set(models.wallet.get()));
    const card = ui.el('div', 'bowl-card');
    // A list a screen reader can step through, one frame at a time, in words (the marks themselves are hidden from it).
    card.setAttribute('role', 'list');
    card.setAttribute('aria-label', 'Scorecard');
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
    /** How the throw in flight was made (a RULES RollInput: 'swipe', 'keys' or 'taps'), so its cue names those controls. */
    let throwMadeWith = 'swipe';
    /** What the keys readout last showed, so it is rebuilt only when that changes. */
    let keysShownAs = '';
    let lastKnocked = [];
    let shownCue = null;
    /** The team's reaction to the last roll, played once the camera is back on them: `{ move, members }` or null. */
    let pendingReaction = null;
    /** The bowler who was up for the last turn, so a change of bowler is announced. */
    let lastBowlerId = null;
    /** Seconds since each fallen pin began to fall, for its fall animation. */
    let fallAges = {};
    let unsimulatedSeconds = 0;
    let isHowToOpen = false;
    /** The last swipe as Kit.fling read it, for playtests that check a gesture landed as meant. */
    let lastSwipe = null;
    /** Keyboard aim: where the bowler stands (-1..1), the hook (-1..1) and the pace gauge (null when not charging). */
    const keyAim = { stance: 0, curve: 0, gaugeSeconds: null };
    const cameraTarget = new THREE.Vector3();
    const cameraPosition = new THREE.Vector3();
    const cameraLook = new THREE.Vector3();
    const throwing = Kit.fling.gesture();

    const bowler = () => team[RULES.TEAM.indexOf(RULES.bowlerFor(game.rolls))];
    /** The x the bowler stands at so their hand comes through on the stance the player chose. */
    const bowlerXFor = (member, stance) => stance * LANE.stanceHalfWidth - (member.row.hand === 'left' ? -1 : 1) * TEAM_LOOK.handOffset;

    /** Puts the team in place for a turn: the bowler on the approach, the others on the bench. */
    const lineUp = () => {
      const up = bowler();
      up.stand(bowlerXFor(up, keyAim.stance), TEAM_LOOK.approachStart, TEAM_LOOK.facingPins);
      // The bench is on the bowler's hand side, where the seat is: mirrored across the lane for a left hand.
      const mirror = handSideOf(up.row);
      team.filter((member) => member !== up).forEach((member, index) => member.stand(mirror * TEAM_LOOK.bench[index].x, TEAM_LOOK.bench[index].z, mirror * TEAM_LOOK.bench[index].heading));
    };

    /** Paints the oil sheen to the pattern's length and names where we are and who is up. */
    const drawOil = () => {
      oilSheen.scale.z = pattern.oilLength;
      oilSheen.position.z = -pattern.oilLength / 2;
    };
    /**
     * Names the bowler as they step up: the first one of a game in words only (the who-is-up line already shows
     * them), each later one, when the frame changes hands, with a toast as well.
     */
    const announceBowler = () => {
      const up = bowler().row;
      if (lastBowlerId === null) ui.say(up.name + ' is up.');
      else if (lastBowlerId !== up.id) {
        ui.toast(up.name + ' is up');
        ui.say(up.name + ' is up.');
      }
      lastBowlerId = up.id;
    };
    /**
     * Who is up, the oil and the ball, on one line. On a narrow phone the words "is up" go (the name comes first,
     * so it still reads as whose turn it is), so the ball's name, said nowhere else during play, is never cut off.
     */
    const drawWhere = () => {
      const up = bowler().row;
      where.replaceChildren(up.name, ui.h('span', 'bowl-where-verb', ' is up'), ' · ' + pattern.name + ' · ' + ballRow.name);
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
        const fallen = isStanding && roll && roll.fallen[slot.id];
        // Each slot is drawn lit or out, never both: the other mesh parks it.
        (fallen ? pins : fallenPins).place(index, 0, PARKED_Y, 0, 0);
        if (!isStanding) return pins.place(index, 0, PARKED_Y, 0, 0);
        if (!fallen) {
          const spot = discsById[slot.id] || RULES.pinSpot(slot);
          return pins.place(index, spot.x, 0, spot.z);
        }
        // A fallen pin still slides as a disc until it stops or leaves play; then it lies where it fell.
        const lying = discsById[slot.id] || fallen;
        const fall = clamp((fallAges[slot.id] || 0) / FALL.seconds);
        fallenPins.placeTilted(index, lying.x, fall * PIN.radius * FALL.restLift, lying.z, 1, turnForHeading(fallen.heading), -fall * FALL.lean);
      });
      pins.commit();
      fallenPins.commit();
    };

    /**
     * One frame of the card in words: "Frame 2: 7, spare. Total 27. Now bowling."
     * @param {number} index 0..9
     * @param {?{marks: string[], total: ?number}} frame the scored frame, or undefined before it begins
     * @param {boolean} isNow is this the frame being bowled?
     * @returns {string}
     */
    const spokenFrame = (index, frame, isNow) => {
      const marks = frame ? frame.marks.map((mark) => SPOKEN_MARK[mark] || mark).join(', ') : 'not bowled';
      const total = frame && frame.total !== null ? '. Total ' + frame.total : '';
      return 'Frame ' + (index + 1) + ': ' + marks + total + (isNow ? '. Now bowling.' : '.');
    };

    /** Draws the scorecard: marks per roll and running totals. */
    const drawCard = () => {
      const scored = RULES.scoreCard(game.rolls);
      // Once the game is over no frame is being bowled, so none is marked or said as now.
      const nowIndex = RULES.isGameOver(game.rolls) ? -1 : RULES.currentFrame(game.rolls);
      card.replaceChildren(
        ...Array.from({ length: RULES.GAME.frames }, (_, index) => {
          const frame = scored.frames[index];
          const box = ui.h('div', 'bowl-frame' + (index === nowIndex ? ' is-now' : ''));
          box.setAttribute('role', 'listitem');
          // The frame in words as the item's own text, not a label: some screen readers read a list item's
          // content and skip its label, and the marks below are hidden from them.
          const words = ui.h('span', 'bowl-frame-words', spokenFrame(index, frame, index === nowIndex));
          const marks = ui.h('div', 'bowl-marks');
          marks.setAttribute('aria-hidden', 'true');
          marks.append(...(frame ? frame.marks.map((mark) => markNode(ui.h, mark)) : []));
          const total = ui.h('div', 'bowl-total', frame && frame.total !== null ? String(frame.total) : '');
          total.setAttribute('aria-hidden', 'true');
          box.append(words, marks, total);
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

    /**
     * Shows what the roll did, as the rules name it (`RULES.rollKindOf`): STRIKE, SPARE, a miss or the count over
     * the pins. The team's reaction (the bench cheers a strike or a spare, the
     * bowler slumps at nothing) is kept for the cut back to the seat: while the result shows, the camera is down at
     * the pins and the team is out of the picture.
     * @param {{kind: string, knocked: number}} recorded the game's `lastRoll` as `RULES.recordRoll` set it
     */
    const announce = ({ kind, knocked }) => {
      if (kind === 'strike' || kind === 'spare') {
        if (kind === 'strike') celebrateStrike();
        else {
          fx.floater(WORDS.spare, pinsHeart, { size: WORD_SIZE.spare });
          sfx.play('perfect');
        }
        pendingReaction = { move: 'cheer', members: team.filter((member) => member !== bowler()) };
        return;
      }
      fx.floater(kind === 'miss' ? WORDS.miss : String(knocked), pinsHeart, { size: WORD_SIZE.count });
      if (kind === 'miss') pendingReaction = { move: 'slump', members: [bowler()] };
    };
    /** Plays the reaction kept from the last roll, now that the team is in the picture again. */
    const playReaction = () => {
      if (!pendingReaction) return;
      const { move, members } = pendingReaction;
      pendingReaction = null;
      members.forEach((member) => member[move]());
    };

    /**
     * Shows a coaching cue for the roll just made, unless the player has shown they no longer need them. Whether
     * the roll was good is the rules' call (`recordRoll`'s `wasGood`), the same one the cue is chosen by.
     * @param {Object} thrown the throw (BowlThrow)
     * @param {{knocked: number, wasGood: boolean}} recorded the game's `lastRoll` as `RULES.recordRoll` set it
     * @param {number} standingBefore pins standing before the roll
     */
    const coachAfterRoll = (thrown, recorded, standingBefore) => {
      const cue = coach.isQuiet ? null : RULES.adviceFor({ thrown, isGutter: roll.isGutter, knocked: recorded.knocked, standingBefore, arrivalX: roll.arrivalX });
      coach = RULES.coachAfter(coach, recorded.wasGood);
      showCue(cue);
    };

    /** Shows a cue's words in the hint (or hides the hint for none). */
    const showCue = (cue) => {
      shownCue = cue ? RULES.cueText(cue, { madeWith: throwMadeWith }) : null;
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
            aimLine.visible = false;
            showBallIn('hand');
            lineUp();
            playReaction();
            announceBowler();
            // A cut back to the seat: gliding back from the pins would fly the camera through the team.
            cutToSeat();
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
            // A coaching cue stays up through the approach (it is about how to roll) and goes at the release.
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
            // The rules count the pins and name the roll; the page only shows and says what they decided.
            game = RULES.recordRoll(game, lastKnocked);
            const { lastRoll } = game;
            announce(lastRoll);
            coachAfterRoll(pendingThrow, lastRoll, standingBefore);
            // One line for a screen reader, so the result and the cue are not said over each other.
            ui.say(SPOKEN_RESULT[lastRoll.kind](lastRoll.knocked) + (shownCue ? ' ' + shownCue : ''));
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

    // ---- the camera ----

    /** Sets the lens, degrees, rebuilding the projection only when it changed. */
    const setLens = (fov) => {
      if (camera.fov === fov) return;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    };
    /** Puts the camera on a wish at once (a cut). */
    const placeCamera = (wish) => {
      camera.position.set(...wish.at);
      cameraTarget.set(...wish.look);
      setLens(wish.fov);
      camera.lookAt(cameraTarget);
    };
    /** Is the camera riding with the ball (else it is in the aiming seat)? Changes only by a cut. */
    let isCameraRiding = false;
    /** Cuts to the shot a wish is for. */
    const cutTo = (wish) => {
      isCameraRiding = wish.isRiding;
      placeCamera(wish);
    };
    /** Where across the lane the aiming seat sits now: beside the bowler who is up, at their stance. */
    const seatSide = () => seatSideFor(bowler().row, keyAim.stance);
    const cutToSeat = () => cutTo(cameraWish(null, ctx.size, seatSide()));
    /**
     * Moves the camera for this moment: a cut when the wish is for the other shot, else an ease towards it.
     * @param {number} dt seconds
     */
    const moveCamera = (dt) => {
      const isRolling = flow.state === 'rolling' || flow.state === 'showing';
      const wish = cameraWish(isRolling && roll ? roll.ball.z : null, ctx.size, seatSide());
      if (wish.isRiding !== isCameraRiding) return cutTo(wish);
      const ease = isStill ? 1 : 1 - Math.exp(-CAMERA.smoothing * dt);
      camera.position.lerp(cameraPosition.set(...wish.at), ease);
      cameraTarget.lerp(cameraLook.set(...wish.look), ease);
      setLens(camera.fov + (wish.fov - camera.fov) * ease);
      camera.lookAt(cameraTarget);
    };

    // ---- what the picture promises (kit/seat.js `watch`): counted every frame while a playtest watches them ----

    const { overlaps } = Kit.seat.rect;
    const projected = new THREE.Vector3();
    const bonePoint = new THREE.Vector3();
    /** The screen rectangle of a ball of `radius` metres round a world point, CSS pixels; null when behind the camera. */
    const discRect = (x, y, z, radius) => Kit.seat.disc(projected.set(x, y, z).applyMatrix4(camera.matrixWorldInverse), radius, camera, ctx.size);
    /** How far in front of the camera a character's root is, metres along the view. */
    const depthOf = (figure) => -figure.root.getWorldPosition(projected).applyMatrix4(camera.matrixWorldInverse).z;
    /**
     * The screen rectangles of a character's parts: a disc per bone, the head's bigger and higher. A loop over the
     * bones, as it runs every frame while a playtest watches.
     */
    const figureParts = (figure) => {
      figure.root.updateMatrixWorld();
      const { translation } = figure.world;
      const headBone = figure.bake.plan.boneIndex('head');
      const parts = [];
      for (let bone = 0; bone < translation.length / BONE_STRIDE; bone++) {
        bonePoint.set(translation[bone * BONE_STRIDE], translation[bone * BONE_STRIDE + 1], translation[bone * BONE_STRIDE + 2]).applyMatrix4(figure.root.matrixWorld);
        const isHead = bone === headBone;
        parts.push(discRect(bonePoint.x, bonePoint.y + (isHead ? FIGURE_BOUNDS.headLift : 0), bonePoint.z, isHead ? FIGURE_BOUNDS.head : FIGURE_BOUNDS.limb));
      }
      return parts;
    };
    /** The screen rectangle of a character: the rectangle that holds all its parts. */
    const figureRect = (figure) => figureParts(figure).reduce(Kit.seat.rect.union, null);
    /** The pin deck's outer corners, metres: the whole rack, standing, from the head pin's front to the back row's tops. */
    const deck = {
      halfWidth: Math.max(...PIN_LAYOUT.map((slot) => Math.abs(RULES.pinSpot(slot).x))) + PIN.radius,
      front: Math.max(...PIN_LAYOUT.map((slot) => RULES.pinSpot(slot).z)) + PIN.radius,
      back: Math.min(...PIN_LAYOUT.map((slot) => RULES.pinSpot(slot).z)) - PIN.radius,
    };
    /**
     * Where the bowler, the teammates, the pins, the lane and the HUD bands are on screen now, CSS pixels (y down).
     * The bands are measured from the page (`ui.covered`), not read from HUD_BAND, so a promise breaks when the HUD
     * grows past what the seat was solved for, not only when the picture moves.
     */
    const seenNow = () => {
      const bands = ui.covered();
      const corners = (points) => points.map(([x, y, z]) => discRect(x, y, z, 0)).reduce(Kit.seat.rect.union);
      const up = bowler();
      const bowlerParts = figureParts(up.figure);
      return {
        bowler: bowlerParts.reduce(Kit.seat.rect.union, null),
        bowlerParts,
        // The lane's ball once it rolls (null while it is in a hand).
        ball: ball.visible ? discRect(ball.position.x, ball.position.y, ball.position.z, BALL.radius) : null,
        teammates: team.filter((member) => member !== up).map((member) => figureRect(member.figure)),
        pins: corners([[-deck.halfWidth, 0, deck.front], [deck.halfWidth, 0, deck.front], [-deck.halfWidth, PIN.height, deck.back], [deck.halfWidth, PIN.height, deck.back]]),
        lane: corners([[-LANE.halfWidth, 0, 0], [LANE.halfWidth, 0, 0], [-LANE.halfWidth, 0, -LANE.length], [LANE.halfWidth, 0, -LANE.length]]),
        topBand: { left: 0, top: 0, right: ctx.size.w, bottom: bands.top },
        bottomBand: { left: 0, top: ctx.size.h - bands.bottom, right: ctx.size.w, bottom: ctx.size.h },
        // View-space depth of each body's root, metres: which of two overlapping bodies is in front.
        bowlerDepth: depthOf(up.figure),
        teammateDepths: team.filter((member) => member !== up).map((member) => depthOf(member.figure)),
      };
    };
    /** Is the picture the aiming seat's (the bowler stepping up, or the ball not yet far enough to ride with)? */
    const isSeated = () => flow.state === 'aiming' || flow.state === 'delivering' || (flow.state === 'rolling' && roll && roll.ball.z > RIDE_FROM_Z);
    /** Is the ball rolling and past the bowling hand's swing? */
    const isBallClearOfHand = () => flow.state === 'rolling' && Boolean(roll) && roll.ball.z < LANE.releaseZ - CAMERA.ballClearOfHand;
    /** What the aiming seat promises: a check that returns false on a frame counts as broken on it. */
    const framing = Kit.seat.watch({
      'the bowler is seen whole between the HUD bands': ({ bowler: seen, topBand, bottomBand }) => !isSeated() || (Kit.seat.rect.isWhole(seen, ctx.size) && !overlaps(seen, topBand) && !overlaps(seen, bottomBand)),
      'the bowler never covers the pins': ({ bowler: seen, pins }) => !isSeated() || !overlaps(seen, pins),
      // Part by part, not the bowler's whole rectangle: the ball may pass beside an arm, inside the rectangle.
      'the bowler never covers the rolling ball': ({ bowlerParts, ball: seenBall }) => !isSeated() || !isBallClearOfHand() || bowlerParts.every((part) => !overlaps(part, seenBall)),
      'the pins are seen whole below the top HUD band': ({ pins, topBand }) => !isSeated() || (Kit.seat.rect.isWhole(pins, ctx.size) && !overlaps(pins, topBand)),
      'a teammate never covers the lane': ({ teammates, lane }) => !isSeated() || teammates.every((seen) => !overlaps(seen, lane)),
      // A teammate further away than the bowler is behind them, and the bowler is drawn over them.
      'a teammate never covers the bowler': ({ teammates, teammateDepths, bowler: seen, bowlerDepth }) => !isSeated() || teammates.every((other, index) => teammateDepths[index] > bowlerDepth || !overlaps(other, seen)),
    });
    /** Where a promise first broke, so a failed run says which moment to look at. */
    const momentNow = () => ({ phase: flow.state, bowler: bowler().row.id, stance: keyAim.stance, ballZ: roll ? roll.ball.z : null, seen: seenNow() });

    /** Lets the lanterns that are falling fall a little further. */
    const ageFallen = (dt) => Object.keys(roll.fallen).forEach((id) => (fallAges[id] = (fallAges[id] || 0) + dt));

    /**
     * Draws the ball in the bowler's hand (in the team's look view) while their performance holds it, and puts the
     * lane's ball there too, hidden, ready to roll from where the hand let go.
     * @returns {boolean} is the ball in a hand?
     */
    const holdBallAtHand = () => {
      const up = bowler();
      const held = Kit.act.holding(up.motion).find((hold) => hold.prop === 'ball');
      const limb = held ? held.limb : up.row.hand === 'left' ? 'handLeft' : 'handRight';
      Kit.figure.boneAt(up.figure, limb, handPoint);
      ball.position.copy(handPoint);
      heldBall.position.copy(handPoint);
      return Boolean(held);
    };
    /** Shows the ball in the hand (the look view's) or on the lane (the lit scene's), never both. */
    const showBallIn = (place) => {
      heldBall.visible = place === 'hand';
      ball.visible = place === 'lane';
    };

    /** The pace gauge for keys and taps: up and down once per KEYS.gaugeSeconds. */
    const gaugePower = () => 1 - Math.abs(((keyAim.gaugeSeconds / KEYS.gaugeSeconds) % 1) * 2 - 1);
    /**
     * The keys and taps readout, on two lines: where the bowler stands in words and the hook; then the pace gauge
     * as a bar and a number (while it runs) and what Space or a tap does. Each part is kept whole, so a line that
     * must wrap (only the second, while the gauge runs, when the hint is down) wraps between parts.
     */
    const drawKeys = () => {
      if (keysReadout.hidden) return;
      // Rebuilt only when what it says changes (the gauge moves a cell or a percent at a time), not every frame.
      const shownAs = [keyAim.stance, keyAim.curve, keyAim.gaugeSeconds === null ? null : Math.round(gaugePower() * 100)].join('|');
      if (shownAs === keysShownAs) return;
      keysShownAs = shownAs;
      const isCharging = keyAim.gaugeSeconds !== null;
      const positionParts = [standWords(keyAim.stance), 'Hook ' + signed(Math.round(keyAim.curve * 100))];
      const actionParts = [...(isCharging ? [pacePart(gaugePower())] : []), isCharging ? 'Space or tap: roll' : 'Space or tap: start pace'];
      keysReadout.replaceChildren(readoutLine(positionParts), readoutLine(actionParts));
    };
    /**
     * One line of the readout. A plain space between parts is where a narrow screen may wrap; inside a part it may
     * not. The separator ends the part before it, so a wrapped line never starts with one.
     * @param {Array<string|HTMLElement>} parts
     * @returns {HTMLElement}
     */
    const readoutLine = (parts) => {
      const line = ui.h('span', 'bowl-keys-line');
      const lastIndex = parts.length - 1;
      line.append(...parts.flatMap((part, index) => [readoutPart(part, index < lastIndex), ...(index < lastIndex ? [' '] : [])]));
      return line;
    };
    /** "Stand middle", or how far left or right of it (hundredths of the widest stance). */
    const standWords = (stance) => {
      const away = Math.round(Math.abs(stance) * 100);
      if (away === 0) return 'Stand middle';
      return 'Stand ' + away + (stance < 0 ? ' left' : ' right');
    };
    /** A number with its sign written out, so +25 and -25 read apart. */
    const signed = (value) => (value > 0 ? '+' + value : String(value));
    /**
     * The pace as a bar of PACE_BAR_CELLS cells and a percentage: the bar is a shape, so it reads without colour,
     * and a screen reader is given the number alone.
     * @param {number} power 0..1
     * @returns {HTMLElement}
     */
    const pacePart = (power) => {
      const filled = Math.round(power * PACE_BAR_CELLS);
      const bar = ui.h('span', 'bowl-pace-bar', PACE_BAR_FULL.repeat(filled) + PACE_BAR_EMPTY.repeat(PACE_BAR_CELLS - filled));
      bar.setAttribute('aria-hidden', 'true');
      const part = ui.h('span', null, 'Pace ');
      part.append(bar, ' ' + Math.round(power * 100) + '%');
      return part;
    };
    /**
     * One part of the readout, kept on one line, with a separator after it unless it is the last.
     * @param {string|HTMLElement} part words or an element
     * @param {boolean} hasNext
     * @returns {HTMLElement}
     */
    const readoutPart = (part, hasNext) => {
      const element = ui.h('span', 'bowl-keys-part');
      element.append(part, hasNext ? ' ·' : '');
      return element;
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
      // Escape closes it as Play does: it is a reference, not a question the player must answer.
      return ui.banner({ title: 'How to play', text: 'Bowl ten frames as a team of three. Knock the lanterns down.', stats: HOW_TO_PLAY, button: 'Play', escapeCloses: true }).then(() => {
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

    /**
     * Takes a throw: the bowler steps up and bowls; the roll begins when the ball leaves the hand.
     * @param {Object} thrown the throw (BowlThrow)
     * @param {{madeWith?: ('swipe'|'keys'|'taps')}} [made] how it was made (a RULES RollInput), so a cue names those controls
     */
    const deliver = (thrown, { madeWith = 'swipe' } = {}) => {
      pendingThrow = thrown;
      throwMadeWith = madeWith;
      // A gauge started by a tap and then left for a swipe must not carry into the next ball.
      keyAim.gaugeSeconds = null;
      aimLine.visible = false;
      sfx.play('whoosh', { pitch: FEEL.rollPitch + thrown.power * FEEL.rollPitchByPower, vol: 0.5 });
      sfx.buzz(FEEL.releaseBuzzMs);
      flow.go('delivering');
    };

    /** Releases the ball along the throw. */
    const startRoll = (thrown) => {
      const launch = RULES.launchOf(thrown, ballRow, RULES.readStats(models));
      roll = RULES.createRoll({ launch, pattern, standing: game.standing });
      showBallIn('lane');
      showCue(null);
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

    input.onDrag(({ phase, x, y, time, isTap }) => {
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
      // A press and lift in place is a tap, which runs the pace gauge (onTap), not a swipe that fell short.
      if (!thrown.isThrown && isTap) return;
      if (!thrown.isThrown) {
        aimLine.visible = false;
        // The drag hid the readout; a gauge it left running would roll on the next tap at a pace nobody saw.
        keyAim.gaugeSeconds = null;
        showCue('swipeHarder');
        ui.say(shownCue);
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
    input.onTap(({ isFromKey }) => {
      if (flow.state !== 'aiming') return;
      keysReadout.hidden = false;
      if (keyAim.gaugeSeconds === null) {
        keyAim.gaugeSeconds = 0;
        // The readout grows a line for the gauge, which would reach under the hint.
        showCue(null);
        return;
      }
      const power = gaugePower();
      deliver({ power, angle: 0, curve: keyAim.curve, stance: keyAim.stance }, { madeWith: isFromKey ? 'keys' : 'taps' });
    });

    drawOil();
    drawCard();
    drawPins();
    lineUp();
    showBallIn('hand');
    cutToSeat();
    if (save.get('howtoSeen', false)) flow.go('choosing');
    else {
      flow.go('howto');
      showHowTo().then(() => flow.go('choosing'));
    }

    let clock = 0;
    return {
      update(dt) {
        clock += dt;
        // The bodies first, so the ball the phases put in a hand is where that hand is in this frame's pose.
        team.forEach((member) => member.update(dt));
        flow.update(dt);
        const sculpting = team.find((member) => !member.figure.isSettled());
        if (sculpting) sculpting.figure.settle(TEAM_LOOK.sculptSliceMs);
        drawGhost(clock);
        moveCamera(dt);
        if (framing.isWatching()) {
          camera.updateMatrixWorld();
          framing.check(seenNow(), momentNow);
        }
      },
      /** The lane through the kit's post chain, then, from the seat, the team in their own look over it (kit/look-view.js). */
      render() {
        ctx.post.render(ctx.scene, camera);
        if (!isCameraRiding) view.render(camera);
      },
      dispose() {
        if (stillQuery) stillQuery.removeEventListener('change', onStillChange);
        team.forEach((member) => member.figure.dispose());
        heldBall.geometry.dispose();
        view.dispose();
      },
      /** Facts about the run for the developer overlay and `node tools/dev.js play` ("assert state.rolls >= 1"). */
      debugState: () => ({
        phase: flow.state,
        /** Seconds in the phase: a playtest photographs the bowler part way through the approach with it. */
        phaseSeconds: flow.time,
        howtoOpen: isHowToOpen,
        rolls: game.rolls.length,
        total: RULES.scoreCard(game.rolls).total,
        standing: game.standing.length,
        lastKnocked: lastKnocked.length,
        lastKind: game.lastRoll ? game.lastRoll.kind : null,
        ballZ: roll ? roll.ball.z : LANE.releaseZ,
        pattern: pattern.id,
        ball: ballRow.id,
        bowler: bowler().row.id,
        hint: shownCue,
        /** How the last roll was made (a RULES RollInput), and whether the pace gauge is running now. */
        madeWith: throwMadeWith,
        isGaugeRunning: keyAim.gaugeSeconds !== null,
        isStill,
        isCoachQuiet: coach.isQuiet,
        teamSettled: team.every((member) => member.figure.isSettled()),
        // The aiming seat's promises while watched: frames checked, frames each was broken in, where each first broke.
        framing: framing.report(),
        lastSwipe,
      }),
      /** Handles for scripted playtests (`Kit.debug.tools()`). */
      tools: {
        /** Starts (or stops) checking the aiming seat's promises every frame; `debugState().framing` reports the count. */
        watchFraming: (isWatched = true) => framing.start(isWatched),
      },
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
