/**
 * Lantern Lanes (`bowl`): bowling on an open-air garden lane at noon, paper lanterns strung beside it, for a team
 * of three who take the frames in turn. Swipe up to roll: how fast your thumb is moving when it lets go is the pace, where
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
 * Owns:  the scene, all in one look view (the venue painted through Kit.stadium and Kit.paint: backdrop, lawn,
 *        lanes, lane house; the props: pins and ball painted through Kit.paint.livery, gutters, rails, festoons,
 *        contact shadows; the aim line and the ghost line that teaches), the team on
 *        the approach (wardrobe characters through Kit.figure, bowling with the kit's `bowl` performance and
 *        cheering with `cheer`), the camera's path down the lane, the HUD and its scorecard, the how-to-play
 *        sheet, feedback (sound, shake, floaters, coaching cues), keyboard play, the theme and the phase flow
 *        (howto -> choosing -> aiming -> delivering -> rolling -> showing -> over).
 * Does not own: the look pipeline and its daylight preset (kit/look-*.js), the HUD skin (kit/theme.js `daylight`),
 *        any rule or tunable of play, the team's rows or the coaching cues (games/bowl-rules.js, which also
 *        runs headless), reading the swipe (Kit.fling), the knocks between ball and pins (Kit.discs), how a
 *        delivery moves and when the ball leaves the hand (Kit.act's `bowl` row, its `release` mark and its
 *        `holds`), where a hand is (Kit.figure.boneAt), costs and unlocks (Kit.upgrades, Kit.profile).
 */
(() => {
  const RULES = window.BOWL_RULES;
  const { LANE, BALL, PIN, PIN_LAYOUT, PIN_COUNT, ROLL, OIL_PATTERNS } = RULES;
  const { clamp, lerp } = Kit.math;
  /** Numbers per bone position in a figure's world pose. */
  const BONE_STRIDE = Kit.rig.VECTOR_STRIDE;

  // =====================================================================================================================
  // LOOK AND FEEL TABLES
  // =====================================================================================================================

  /**
   * The world's palette, ramp name -> base colour (the art direction "Garden Lanes at Noon", DECISIONS.md). Each
   * list is one block of atlas rows. `PAINTED_RAMPS` is every ramp the scenery's painted book uses, in one block
   * of at most 16 rows (the look reaches a painted quad's ramp as a slot from the block's first row, and has 16
   * slots: kit/look-toon.js); its first six are `Kit.stadium.RAMPS.backdrop` and the next three
   * `Kit.stadium.RAMPS.floor`. `PIN_RAMPS` are the slots of a pin's paint, `BALL_RAMPS` a ball's (recoloured per
   * ball, `BALL_LOOKS`), `LANTERN_RAMPS` the festoon lanterns, which take one each in turn.
   */
  const PAINTED_RAMPS = [...Kit.stadium.RAMPS.backdrop, ...Kit.stadium.RAMPS.floor, 'house', 'sun', 'white', 'rail', 'steel', 'shade', 'pit'];
  const PIN_RAMPS = ['pin', 'pinStripe'];
  const BALL_RAMPS = ['ball', 'ballSwirl', 'ballHole'];
  const LANTERN_RAMPS = ['lantern0', 'lantern1', 'lantern2', 'lantern3'];
  const WORLD_COLORS = Object.freeze({
    sky: '#5fb8ec', haze: '#cdeefb', cloud: '#ffffff', hill: '#7cc96a', tree: '#5aa955', trunk: '#9a7350',
    // Maple: the lane and the approach. `grain` is the board beside it, a shade deeper, so the boards read.
    wood: '#f2c58a', grain: '#e6b677', mark: '#1f3b5c',
    // The lane house is a lit mid blue, not navy: the wall behind the pins reads as a bright back wall, never a void.
    house: '#3d7cc4', sun: '#ffcf3f', white: '#fffdf7', rail: '#ff8a3d', steel: '#9fb3c8',
    // A contact shadow on maple is maple in shade, never grey.
    shade: '#c98f52',
    // The pit behind the pins: the one dark area in the picture, so the white pins stand out against it.
    pit: '#24497a',
    pin: '#fffdf7', pinStripe: '#e8394b',
    lantern0: '#ff6f59', lantern1: '#ffcf3f', lantern2: '#2bb3a3', lantern3: '#ff9fc0',
  });
  /** Each ownable ball's colours (RULES.BALLS ids): its base, its swirl and its finger holes. */
  const BALL_LOOKS = Object.freeze({
    plastic: { ball: '#6c4fe0', ballSwirl: '#b99bff', ballHole: '#2a1f5c' },
    urethane: { ball: '#2bb3a3', ballSwirl: '#a8f0e2', ballHole: '#0f4a44' },
    reactive: { ball: '#e8394b', ballSwirl: '#ffb4a8', ballHole: '#5c1420' },
  });
  /** Confetti from the pin deck on a strike: red, yellow and teal (0xRRGGBB, kit/fx.js `burst`). */
  const CONFETTI_COLORS = [0xe8394b, 0xffcf3f, 0x2bb3a3];
  /** Pieces of confetti in a strike's burst, all colours together. */
  const CONFETTI_COUNT = 30;

  /**
   * The venue, metres. The playing lane is lane 0, at x = 0; its neighbours stand `laneSpacing` apart (a lane,
   * its two gutters and a rail), their pins racked, so the lane sits in a row of lanes. Behind the pins stands
   * the lane house: a navy wall with a dark pit opening over each lane's deck and a fascia above painted with
   * sunbursts; beyond it the kit's backdrop (sky, hills, trees, lawn).
   */
  const VENUE = {
    laneSpacing: 1.75,
    neighbours: [-2, -1, 1, 2], // lane numbers beside the playing lane
    deckExtra: 1.6, // metres of lane drawn behind the head pin, to the pit
    approachLength: 9, // metres of approach behind the foul line, under the team and down to the aiming seat's picture
    planks: 13, // boards across a lane (a real lane has 39; 13 read at a phone's distance without shimmer)
    // Drawn larger than a real lane's and in the rail's orange, so they read from the seat on a phone as marks to aim at.
    arrows: { distance: 4.6, spacing: 0.13, count: 7, stagger: 0.15, width: 0.12, length: 0.62, ramp: 'rail' },
    // Guide dots: on the lane just past the foul line, and two rows on the approach where a bowler sets their feet.
    dots: { radius: 0.022, laneZ: -2.1, laneSpacing: 0.13, laneCount: 10, approachZ: [3.6, 4.6], approachSpacing: 0.2, approachCount: 5 },
    foulLine: 0.03, // metres wide, navy across the lane at z = 0
    deckTone: Kit.paint.TONE.light, // the pin deck is lighter maple, with white pin spots
    pinSpot: 0.03, // metres: radius of the white spot where each pin stands
    oilTone: Kit.paint.TONE.light, // the oiled boards: a lighter sheen streak down the middle, as long as the pattern
    oilShare: 0.62, // of the lane's width the sheen covers
    gutter: { segments: 12, sink: 0.035 }, // a gutter is an open half-pipe of the gutter's width, sunk `sink` metres so it reads as a channel below the boards
    rail: { width: 0.22, height: 0.04 }, // the flat steel capping between two lanes, wide enough to meet both gutters and low, so it reads as a divider, not a bumper
    // Gloss: pale streaks of the sky's haze down each lane, where the polished boards mirror the light; x from the lane's middle, metres.
    gloss: [{ x: -0.22, width: 0.09 }, { x: 0.16, width: 0.05 }],
    glossFrom: 0.6, // metres in front of the foul line the gloss starts, so the foul line reads clear
    pitLight: 0.07, // metres: the lit strip over each pit's opening, so the back wall reads as lit
    house: { halfWidth: 5.6, height: 3.1, pitHalfWidth: 0.82, pitHeight: 0.95, fascia: [1.25, 2.85], trim: 0.08, burst: { rays: 14, inner: 0.22, outer: 1.5, hub: 0.2 } },
    houseLanterns: 5, // lanterns along the top of the house's fascia
    // Festoons: posts outside the outer lanes, a cord sagging between each pair, lanterns hung along it.
    festoon: { x: 4.6, height: 2.8, posts: 5, firstZ: 1.2, lastZ: -19, sag: 0.45, perSpan: 4, cordJoints: 8, postRadius: 0.04, lantern: { radius: 0.13, tall: 1.3 }, cordWidth: 0.012 },
    film: 0.004, // metres: flat things drawn just over the lane (the aim line, the ghost dots)
    aimLength: 6, // metres of aim line drawn ahead of the ball while aiming
    aimWidth: 0.025,
    gutterSink: 0.07, // metres a ball in the gutter drops below a ball on the boards
    lawnLevel: -0.25, // metres: the lawn lies below the gutters' floors, so it never covers them
    // The seating area behind the approach on each side, where the team waits off the lanes: a blue rug and an
    // orange settee at its back. x and z of the rug's corners from the lane's centre line, metres (mirrored for the
    // other side); the settee's seat and back, metres.
    seating: { rug: [3.8, 5.5, 3.0, 5.2], settee: { width: 1.5, depth: 0.45, seatHeight: 0.42, backHeight: 0.8, backDepth: 0.14, z: 4.9 } },
  };

  /**
   * How things are drawn in the look view (kit/look-view.js, the kit's `daylight` preset). `pinDraw` scales the
   * pin's silhouette (a real pin reads as a sliver from the seat; the rules' size is untouched); `ballSegments`
   * and `pinSegments` are facets round; `stripes` are the pin's two red neck bands as shares of its height;
   * `holes` are the finger holes, angles from the top of the ball in radians, each `holeAngle` radians across
   * (9% of the radius); `swirl` the marbling's waves on a unit ball. The key light is a direction
   * (`shading.setLight`), from upper left and in front.
   */
  const LOOK = {
    preset: 'daylight',
    atlasRows: 256,
    keyLight: [-0.5, 0.75, 0.45],
    near: 0.3, // metres: the camera's near plane, as far out as the ride behind the ball allows, for depth precision down the lane
    pinDraw: { tall: 1.25, wide: 1.25 },
    pinSegments: 20,
    stripes: [[0.5, 0.575], [0.615, 0.69]], // wider than a real pin's, so the two bands read at a phone's distance
    ballSegments: { around: 32, down: 20 },
    holes: [[0.42, 0], [0.42, 0.62], [0.68, 0.31]], // [angle down from the top, turn about the top]: thumb and two fingers
    holeAngle: 0.09,
    swirl: { waves: [[3.1, 1.2, 0, 0], [0, 2.6, 2.2, 1.3], [1.7, 0, 3.3, 2.1]], width: 0.32 },
    shadows: { ball: [0.12, 0.1], pin: [0.08, 0.07], figure: [0.42, 0.3] }, // half extents across and deep, metres (a figure's before its scale)
    ghostDot: { size: 0.05, detail: 0 },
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
    // Metres behind the foul line: within the `bowl` row's longest travel (2 figure units, 2.5 m at this scale).
    approachStart: 2,
    lineShort: 0.15, // metres short of the foul line the slide ends
    handOffset: 0.16, // metres
    // x, z metres; heading radians, turned in, so each watches the bowler and the lane. The nearer one stands
    // further out, so the two never cover each other from the seat.
    // On the seating area's rug, behind the approach and off the lanes, turned towards the lane they watch.
    bench: [
      { x: 4.2, z: 3.7, heading: -0.8 * Math.PI },
      { x: 4.95, z: 4.3, heading: -0.82 * Math.PI },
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
    // Metres: upright, out to the side, so a phone sees the bowler in three quarters from behind and the swing
    // reads; on a wide screen nearer the ball's line, so the lane being played sits near the middle of the picture.
    shoulder: { portrait: 0.4, landscape: 0.7 },
    anchor: { y: 0, z: TEAM_LOOK.approachStart },
    // Metres; 5 cm over the pin tops, so the seat's search, which stops within a hair of the band, leaves them clear.
    // The top of the lane house, so the sunbursts and the lanterns over the pins are never under the scoreboard.
    under: { y: VENUE.house.height, z: -(LANE.length + VENUE.deckExtra) },
    least: { portrait: 10, landscape: 15 },
    // Metres: a tall phone rises towards the top of the range until the pins meet the HUD, filling the sky between
    // them; a short one stays low and backs off. Capped so the lane is never seen from overhead.
    portrait: { fov: 22, heightRange: [3.4, 5.2] },
    landscape: { fov: 17, heightRange: [3, 4.5] },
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
    // Over its last `over` metres the ride rises to `up` metres, still looking at the rack, so the camera looks down on the
    // triangle (about 19 degrees) and the scatter has depth.
    pins: { up: 2.4, over: 6 },
    // Metres past the release from which the seat promises the bowler's body no longer hides the ball: their big
    // head, seen from the high seat, covers the ball's line for its first six metres or so from the low centred seat (measured with the
    // promise's own discs at 390 x 844 and 1440 x 900).
    ballClearOfHand: 7,
    // Metres past the release the seat holds before gliding to the ride: the bowler is seen whole in the follow-through with the ball rolling out beside them.
    rideFrom: 7.4,
    nearestToPins: 3.6, // metres in front of the head pin the camera stops riding with the ball
    smoothing: 5, // per second: how quickly the camera eases to where it wants to be
  };
  /** Where the ball is (z, metres) when the camera leaves the seat for the ride: well clear of the bowler. */
  const RIDE_FROM_Z = LANE.releaseZ - CAMERA.rideFrom;

  /**
   * A character on screen, for `framing`: every bone is a disc of `limb` metres radius, and the head (big, on
   * these toon people) a disc of `head` metres radius centred `headLift` metres above its bone.
   */
  const FIGURE_BOUNDS = Object.freeze({ limb: 0.1, head: 0.3, headLift: 0.22 });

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
    ['White dots', 'a good line: copy it until you have your own'],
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
    stripeBand: 8, // the red stripes along the card's top: two 3 px stripes and the gap between
    frameHeight: 36, // a frame's marks and total
    whereTop: 62, // the who-is-up tag: under the scorecard (8 px stripes, 36 px frames, 6 px of border, its 4 px drop) and a 4 px gap
    toastTop: 100, // a toast: under the who-is-up tag (about 30 px tall) with an 8 px gap
    hintBottom: 8, // the coaching hint, just above the action bar
    keysBottom: 20, // the keys readout, level with the How to play button in the action bar's row
    // Width kept clear beside the keys readout: the How to play corner button (about 107 px, 16 px from the edge),
    // the readout's own 16 px inset and up to 24 px of padding, and an 8 px gap.
    cornerRoom: 172,
    edgeGap: 8, // least gap between a centred line and the screen's edge; a longer line is cut short
    sideRowTop: 10, // on a phone on its side: the scorecard in the top bar's row, level with its buttons
    sideBelowRow: 64, // on a phone on its side: the who-is-up line under that row (44 px buttons, 10 px gap)
  });

  /** The HUD's own colours that the skin's tokens do not carry: the pin's red stripe and the strike mark. */
  const HUD_COLORS = Object.freeze({ stripe: '#e8394b', strike: '#c8243a', haze: '#cdeefb', outline: '#ffffff' });

  /** The how-to sheet's rows: the label's share of a row (percent) and least width (em), and the gap to the value (CSS pixels). */
  const HOWTO_ROW = Object.freeze({ labelShare: 38, labelMinEm: 6, gapPx: 12 });

  const THEME = {
    // White panels, navy ink and borders, hard drop shadows, sun-yellow accents, Bowlby One and Baloo 2 (kit/theme.js).
    skin: 'daylight',
    tokens: {
      '--stat-size': '22px',
    },
    // The How to play button sits in the corner, so a swipe that starts low in the middle lands on the lane.
    layout: { stats: 'top-center', actions: 'bottom-right' },
    css: `
      /* Offsets are inside the HUD layer, which already sits within the safe area, under the top bar and over the action bar. */
      /* The scorecard is a score sheet in the pin's livery: white, a navy border and drop, two red stripes along the top. */
      & .bowl-card { position: absolute; left: 50%; top: ${HUD_PLACE.cardTop}px; transform: translateX(-50%); display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)) minmax(0, 1.6fr); width: min(96vw, 520px); box-sizing: border-box; padding-top: ${HUD_PLACE.stripeBand}px; border: 3px solid var(--line); border-radius: 14px; overflow: hidden; background-color: var(--panel); background-image: linear-gradient(${HUD_COLORS.stripe}, ${HUD_COLORS.stripe}), linear-gradient(${HUD_COLORS.stripe}, ${HUD_COLORS.stripe}); background-size: 100% 3px, 100% 3px; background-position: 0 0, 0 5px; background-repeat: no-repeat; box-shadow: 0 4px 0 var(--line); font: 700 13px var(--body); color: var(--ink); pointer-events: none; }
      & .bowl-frame { display: grid; grid-template-rows: auto auto; border-left: 2px solid var(--line); min-height: ${HUD_PLACE.frameHeight}px; }
      & .bowl-frame:first-child { border-left: 0; }
      /* The frame being bowled: yellow and underlined, so colour is not the only cue. */
      & .bowl-frame.is-now { background: var(--accent); box-shadow: inset 0 -4px 0 var(--ink); }
      & .bowl-marks { display: flex; justify-content: flex-end; gap: 3px; padding: 1px 3px; min-height: 19px; font: 400 16px/1.2 var(--display); color: var(--ink); }
      & .bowl-marks b { font-weight: 400; text-decoration: underline; text-underline-offset: 2px; text-decoration-thickness: 2px; }
      & .bowl-marks b.is-strike { color: ${HUD_COLORS.strike}; }
      & .bowl-total { text-align: center; font: 400 15px/1.1 var(--display); }
      /* Read by a screen reader, not drawn: the same hiding as the kit's spoken line. */
      & .bowl-frame-words { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      /* On a narrow phone three-digit totals in neighbouring frames would run together at 15 px. */
      @media (max-width: 400px) { & .bowl-total { font-size: 13px; } }
      /* Who is up: a white tag with the bowler's initial in a disc, their name, then the oil and the ball as chips. */
      & .bowl-where { position: absolute; left: 50%; top: ${HUD_PLACE.whereTop}px; transform: translateX(-50%); display: flex; align-items: center; gap: 6px; padding: 3px 10px 3px 4px; border: 3px solid var(--line); border-radius: 999px; background: var(--panel); font: 800 15px/1.2 var(--body); color: var(--ink); pointer-events: none; white-space: nowrap; box-sizing: border-box; max-width: calc(100vw - ${HUD_PLACE.edgeGap * 2}px); overflow: hidden; }
      & .bowl-initial { display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--ink); color: var(--panel); font: 400 11px var(--display); flex: none; }
      & .bowl-chip { padding: 0 7px; border-radius: 999px; background: ${HUD_COLORS.haze}; font: 700 12px/18px var(--body); overflow: hidden; text-overflow: ellipsis; min-width: 0; }
      /* Beside the How to play button, in the action bar's row. At two lines (set close, at 1.2) it clears the
         coaching hint on a 360 px phone; the pace gauge adds a third, so the hint is taken down when the gauge
         starts (its words were said aloud). */
      & .bowl-keys { position: fixed; left: max(16px, env(safe-area-inset-left, 0px)); bottom: calc(env(safe-area-inset-bottom, 0px) + ${HUD_PLACE.keysBottom}px); max-width: calc(100vw - ${HUD_PLACE.cornerRoom}px); white-space: normal; padding: 5px 11px; border: 3px solid var(--line); border-radius: 14px; background: var(--panel); font: 700 14px/1.2 var(--body); color: var(--ink); pointer-events: none; }
      & .bowl-keys[hidden] { display: none; }
      & .bowl-keys-part { white-space: nowrap; }
      & .bowl-keys-line { display: block; }
      @media (max-width: ${NARROW_PHONE_PX}px) { & .bowl-where-verb { display: none; } }
      /* The coaching hint: a speech bubble from the teammates, its tail towards the bench. */
      & .hint { bottom: ${HUD_PLACE.hintBottom}px; max-width: 82vw; padding: 7px 14px; border: 3px solid var(--line); border-radius: 18px; background: var(--panel); color: var(--ink); font: 800 16px/1.25 var(--body); text-align: center; box-shadow: 0 4px 0 var(--line); }
      & .hint::after { content: ''; position: absolute; right: 18%; bottom: -11px; width: 14px; height: 14px; background: var(--panel); border-right: 3px solid var(--line); border-bottom: 3px solid var(--line); transform: rotate(45deg) skew(8deg, 8deg); }
      & .hint.is-left::after { right: auto; left: 18%; }
      /* Score and Coins: lantern badges, a yellow capsule with a navy cap and two faint ribs. */
      & #stats .stat { position: relative; min-width: 64px; padding: 3px 10px 2px; border: 3px solid var(--line); border-radius: 22px; background: var(--accent) repeating-linear-gradient(90deg, transparent 0 30%, rgba(31, 59, 92, 0.1) 30% 33%, transparent 33% 67%, rgba(31, 59, 92, 0.1) 67% 70%, transparent 70% 100%); box-shadow: 0 4px 0 var(--line); text-align: center; }
      & #stats .stat::before { content: ''; position: absolute; top: -7px; left: 50%; width: 22px; height: 5px; margin-left: -11px; border-radius: 3px 3px 0 0; background: var(--line); }
      & #stats .stat span { font: 700 12px var(--body); color: var(--ink); }
      & #stats .stat b { font: 400 var(--stat-size) var(--display); color: var(--ink); }
      /* The back and restart buttons: white rounded squares with a hard drop that they lose when pressed. */
      & #hud-top .chip { width: 44px; height: 44px; border: 3px solid var(--line); border-radius: 14px; background: var(--panel); color: var(--ink); box-shadow: 0 4px 0 var(--line); }
      & #hud-top .chip:active { transform: translateY(4px); box-shadow: none; }
      & #game-name { padding: 2px 12px; border: 3px solid var(--line); border-radius: 999px; background: var(--panel); color: var(--ink); font: 400 14px var(--display); }
      & .action { min-height: 48px; min-width: 120px; border: 3px solid var(--line); border-radius: 999px; background: var(--accent); color: var(--ink); box-shadow: 0 4px 0 var(--line); }
      & .action:active { transform: translateY(4px); box-shadow: none; }
      & .action b { font: 800 16px var(--body); }
      & :focus-visible { outline: 3px solid var(--accent); outline-offset: 0; box-shadow: 0 0 0 5px var(--ink); }
      /* A toast sits on the picture, so it carries a white outline and a yellow drop to read on sky and maple. */
      & .toast { top: ${HUD_PLACE.toastTop}px; font: 400 22px var(--display); color: var(--ink); background: none; border: 0; box-shadow: none; text-shadow: -2px -2px 0 ${HUD_COLORS.outline}, 2px -2px 0 ${HUD_COLORS.outline}, -2px 2px 0 ${HUD_COLORS.outline}, 2px 2px 0 ${HUD_COLORS.outline}, 0 5px 0 var(--accent); }
      /* A sheet is a solid white card in the pin's livery, so its heading and intro read on white, never on the blurred game. */
      & .modal-card { box-sizing: border-box; padding: 14px; border: 3px solid var(--line); border-radius: 18px; background: var(--panel); box-shadow: 0 4px 0 var(--line); }
      & .modal-card h2, & .modal-card p { color: var(--ink); }
      /* A row keeps its label and value apart: the label takes a fixed share of the row (never narrower than a minimum) and wraps, the value takes the rest and wraps too. */
      & .modal-card .rows div { gap: ${HOWTO_ROW.gapPx}px; align-items: baseline; }
      & .modal-card .rows span { flex: 0 0 ${HOWTO_ROW.labelShare}%; min-width: ${HOWTO_ROW.labelMinEm}em; color: var(--ink); }
      & .modal-card .rows b { flex: 1 1 0; min-width: 0; text-align: right; overflow-wrap: anywhere; }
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
    return Kit.seat.solve({ ...AIM_SEAT, side, least: AIM_SEAT.least[size.portrait ? 'portrait' : 'landscape'], anchor: { ...AIM_SEAT.anchor, at: 1 - (bands.bottom + FEET_CLEARANCE) / size.h } }, size, bands.top);
  };

  /** +1 for a right-handed bowler, -1 for a left-handed one: the side of the body the ball is carried on. */
  const handSideOf = (row) => (row.hand === 'left' ? -1 : 1);

  /**
   * Where across the lane the aiming seat sits for a bowler and a stance: `AIM_SEAT.shoulder` out from the ball's
   * line on the bowling hand's side, by the screen's shape.
   * @param {Object} row a RULES.TEAM row
   * @param {number} stance -1..1
   * @param {{portrait: boolean}} size the screen (`ctx.size`)
   * @returns {number} metres
   */
  const seatSideFor = (row, stance, size) => stance * LANE.stanceHalfWidth + handSideOf(row) * AIM_SEAT.shoulder[size.portrait ? 'portrait' : 'landscape'];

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
    const { follow, pins } = CAMERA;
    const stopZ = -LANE.length + CAMERA.nearestToPins;
    const ridingZ = Math.max(ballZ, stopZ);
    const across = side * clamp(1 - (RIDE_FROM_Z - ballZ) / follow.sideFade);
    // 0 while the ball is far from the pins, 1 where the ride stops: the camera rises and tilts down onto the rack.
    const nearPins = clamp(1 - (ridingZ - stopZ) / pins.over);
    const up = lerp(follow.up, pins.up, nearPins);
    return { at: [across, up, ridingZ + follow.back], look: [across, 0, ridingZ - follow.lookAhead], fov: follow.fov, isRiding: true };
  };

  /** The heading a fallen pin lies along, as the instanced mesh's turn about y (it tips towards its own -z). */
  const turnForHeading = (heading) => -heading;

  /** Marks for the card: X and / are bold and underlined, a miss is a long dash, so none reads by colour alone. */
  const markNode = (h, mark) => {
    if (mark === 'X') return h('b', 'is-strike', mark);
    if (mark === '/') return h('b', null, mark);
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
  // THE VENUE AND THE PROPS (one look view; built once)
  // =====================================================================================================================

  /** Contact shadows (Kit.paint.shadows) by slot: the ball's, each standing pin's, each character's. */
  const SHADOW_SLOTS = Object.freeze({ ball: 0, firstPin: 1, firstFigure: 1 + PIN_COUNT, count: 1 + PIN_COUNT + RULES.TEAM.length });
  /** The lit sky behind everything, where no painted quad reaches (0xRRGGBB): the sky ramp's own colour. */
  const SKY_CLEAR = Number.parseInt(WORLD_COLORS.sky.slice(1), 16);
  const HALF_TURN = Math.PI;
  const QUARTER_TURN = Math.PI / 2;

  /** The x of a lane's centre, metres: lane 0 is the one played. */
  const laneX = (lane) => lane * VENUE.laneSpacing;
  /** The z of the lane house's face, metres: the end of the pin deck. */
  const HOUSE_Z = -(LANE.length + VENUE.deckExtra);

  /**
   * The marks painted on a lane: the foul line, the guide dots past it and the targeting arrows (a bowler aims at
   * these, not at pins 18 metres away), as `Kit.stadium.floor` marks about the lane's centre.
   * @returns {Object[]}
   */
  const laneMarks = () => {
    const { arrows, dots } = VENUE;
    const centred = (count, spacing) => Array.from({ length: count }, (_unused, index) => (index - (count - 1) / 2) * spacing);
    return [
      { rect: [-LANE.halfWidth, LANE.halfWidth, -VENUE.foulLine, 0] },
      ...centred(dots.laneCount, dots.laneSpacing).map((x) => ({ dot: { x, z: dots.laneZ, radius: dots.radius } })),
      // Each arrow out from the centre sits further down the lane, as on a real lane, so together they make a chevron.
      ...centred(arrows.count, arrows.spacing).map((x) => ({ arrow: { x, z: -arrows.distance - (Math.abs(x) / arrows.spacing) * arrows.stagger, width: arrows.width, length: arrows.length }, ramp: arrows.ramp })),
    ];
  };

  /**
   * Paints the venue: the backdrop and lawn, the approach, every lane's boards and marks, each pin deck with its
   * spots, and the lane house; then the oil sheen as its own painted mesh, a unit long, stretched to a pattern.
   * Painted quads are never lit and never outlined, so the floors and walls stay flat and calm behind the props.
   * @param {Object} view the look view
   * @param {Object<string, number>} world atlas rows of PAINTED_RAMPS
   * @param {function(string): number} slotOf a painted ramp -> its slot
   * @returns {{venue: THREE.Mesh, oilSheen: THREE.Mesh}}
   * @complexity O(painted quads): about 900 quads, two draw calls
   */
  const buildScenery = (view, world, slotOf) => {
    const { TONE } = Kit.paint;
    const blockRow = world[PAINTED_RAMPS[0]];
    const paintedMesh = (label, book) => {
      const mesh = new THREE.Mesh(Kit.paint.geometry(book));
      mesh.name = label;
      mesh.frustumCulled = false;
      view.scene.add(mesh);
      view.shading.dress(mesh, { ramp: blockRow, stamps: true, blockRow, inkGroup: 0 });
      mesh.material[0].side = THREE.DoubleSide;
      return mesh;
    };
    const book = Kit.paint.book(slotOf);
    const lanes = [0, ...VENUE.neighbours];
    const outerX = (Math.max(...lanes.map(Math.abs)) + 0.5) * VENUE.laneSpacing;
    // The lawn reaches from the horizon to behind the aiming seat, so no edge of it is ever seen.
    Kit.stadium.backdrop(book, { edge: HOUSE_Z, toward: 1 }, { ...Kit.stadium.BACKDROP, ground: { ...Kit.stadium.BACKDROP.ground, to: -HOUSE_Z + VENUE.approachLength * 4, layer: VENUE.lawnLevel } });
    const planks = { count: VENUE.planks, pattern: ['wood', 'grain', 'wood'], tone: TONE.base };
    Kit.stadium.floor(book, { ...Kit.stadium.FLOOR, halfWidth: outerX, from: 0, to: VENUE.approachLength, planks: { ...planks, count: VENUE.planks * lanes.length }, marks: lanes.flatMap((lane) => VENUE.dots.approachZ.flatMap((z) => Array.from({ length: VENUE.dots.approachCount }, (_unused, index) => ({ dot: { x: laneX(lane) + (index - (VENUE.dots.approachCount - 1) / 2) * VENUE.dots.approachSpacing, z, radius: VENUE.dots.radius } })))) });
    lanes.forEach((lane) => {
      const centre = laneX(lane);
      const gloss = VENUE.gloss.map((streak) => ({ ...streak, from: -LANE.length, to: -VENUE.glossFrom, ramp: 'haze', tone: TONE.light }));
      Kit.stadium.floor(book, { ...Kit.stadium.FLOOR, centre, halfWidth: LANE.halfWidth, from: -LANE.length, to: 0, planks, sheen: gloss, marks: laneMarks() });
      Kit.stadium.floor(book, { ...Kit.stadium.FLOOR, centre, halfWidth: LANE.halfWidth, from: HOUSE_Z, to: -LANE.length, planks: { ...planks, tone: VENUE.deckTone } });
      PIN_LAYOUT.forEach((slot) => {
        const spot = RULES.pinSpot(slot);
        book.disc({ x: centre + spot.x, y: Kit.stadium.FLOOR.layer.mark, z: spot.z, rings: [[VENUE.pinSpot, 'white', TONE.base]], sides: Kit.stadium.FLOOR.dotSides });
      });
    });
    // A steel floor under each sunk gutter, so the lawn below never shows through beside the boards.
    lanes.forEach((lane) => [-1, 1].forEach((side) => {
      const inner = laneX(lane) + side * LANE.halfWidth;
      const outer = inner + side * LANE.gutterWidth;
      book.floor(Math.min(inner, outer), Math.max(inner, outer), HOUSE_Z, 0, -LANE.gutterWidth / 2 - VENUE.gutter.sink, 'steel', TONE.shade);
    }));
    paintHouse(book, lanes);
    // The seating areas' rugs, one each side behind the approach, just over the boards.
    const [rugNear, rugFar, rugFront, rugBack] = VENUE.seating.rug;
    [-1, 1].forEach((side) => book.floor(Math.min(side * rugNear, side * rugFar), Math.max(side * rugNear, side * rugFar), rugFront, rugBack, Kit.stadium.FLOOR.layer.mark * 2, 'house', TONE.base));
    const venue = paintedMesh('venue', book);
    const oil = Kit.paint.book(slotOf).floor(-LANE.halfWidth * VENUE.oilShare, LANE.halfWidth * VENUE.oilShare, -1, 0, Kit.stadium.FLOOR.layer.sheen, 'wood', VENUE.oilTone);
    return { venue, oilSheen: paintedMesh('oil sheen', oil) };
  };

  /**
   * Paints the lane house on its wall: lit blue, a darker pit over each lane's deck (the played lane's framed in
   * yellow light), and a fascia above with white trim and a yellow and white sunburst rising over each pit.
   * @param {Object} book a painted book
   * @param {number[]} lanes lane numbers
   * @returns {void}
   */
  const paintHouse = (book, lanes) => {
    const { TONE } = Kit.paint;
    const { house } = VENUE;
    const proud = Kit.stadium.BACKDROP.proud;
    const [fasciaLow, fasciaHigh] = house.fascia;
    book.wall(-house.halfWidth, house.halfWidth, VENUE.lawnLevel, house.height, HOUSE_Z, 'house', TONE.base);
    book.wall(-house.halfWidth, house.halfWidth, fasciaLow, fasciaLow + house.trim, HOUSE_Z + proud, 'white', TONE.base);
    book.wall(-house.halfWidth, house.halfWidth, fasciaHigh - house.trim, fasciaHigh, HOUSE_Z + proud, 'white', TONE.base);
    book.wall(-house.halfWidth, house.halfWidth, house.height - house.trim, house.height, HOUSE_Z + proud, 'sun', TONE.base);
    lanes.forEach((lane) => {
      const centre = laneX(lane);
      book.wall(centre - house.pitHalfWidth, centre + house.pitHalfWidth, 0, house.pitHeight, HOUSE_Z + proud, 'pit', TONE.base);
      // A burst wider than half the lane spacing would overlap its neighbour's in one plane and flicker.
      const outer = Math.min(house.burst.outer, VENUE.laneSpacing / 2 - house.trim, fasciaHigh - fasciaLow - house.trim * 2);
      book.burst({ x: centre, y: fasciaLow + house.trim, z: HOUSE_Z + proud * 2, inner: house.burst.inner, outer, rays: house.burst.rays, paints: [['sun', TONE.base], ['white', TONE.base]] });
      book.circle({ x: centre, y: fasciaLow + house.trim, z: HOUSE_Z + proud * 3, radius: house.burst.hub, squash: 1, ramp: 'sun', tone: TONE.light });
    });
    // Only the lane being played has its pit lit and framed in yellow: its pins are the ones to read, and the
    // neighbours' decks stand empty.
    const light = VENUE.pitLight;
    const edge = house.pitHalfWidth;
    book.wall(-edge - light, edge + light, house.pitHeight, house.pitHeight + light, HOUSE_Z + proud * 2, 'sun', TONE.light);
    book.wall(-edge - light, -edge, 0, house.pitHeight, HOUSE_Z + proud * 2, 'sun', TONE.light);
    book.wall(edge, edge + light, 0, house.pitHeight, HOUSE_Z + proud * 2, 'sun', TONE.light);
  };

  /**
   * The props: the lit, outlined, shaded things of the scene (pins, the ball, gutters, rails, festoon posts,
   * lanterns and cords), the aim line and the ghost dots.
   * @param {Object} view the look view
   * @param {{world: Object, pinRows: Object, ballRows: Object, lanternRows: Object, make: Object}} parts atlas rows, and the
   *   kit's maker (its instanced meshes carry `place`, `placeTilted` and `commit`)
   * @returns {{pins: Object, ball: THREE.Mesh, aimLine: THREE.Mesh, ghost: Object}}
   * @complexity O(instances); about a dozen draw calls
   */
  const buildProps = (view, { world, pinRows, ballRows, lanternRows, make }) => {
    const dress = (mesh, part) => {
      mesh.frustumCulled = false;
      if (!mesh.parent) view.scene.add(mesh);
      view.shading.dress(mesh, part);
      return mesh;
    };
    const instances = (label, geometry, count, part) => {
      const mesh = make.instanced(geometry, 0xffffff, count, { parent: view.scene });
      mesh.name = label;
      return dress(mesh, part);
    };
    const pinPart = { ramp: pinRows.pin, blockRow: pinRows.pin, vertexPaint: true };

    // Pins: the rules' silhouette, drawn a little bigger, white with two red neck stripes, glossy.
    const pinSolid = new THREE.LatheGeometry(PIN_PROFILE.map(([radius, height]) => new THREE.Vector2(radius, height)), LOOK.pinSegments).scale(LOOK.pinDraw.wide, LOOK.pinDraw.tall, LOOK.pinDraw.wide);
    const drawnHeight = PIN.height * LOOK.pinDraw.tall;
    const stripes = LOOK.stripes.map(([from, to]) => Kit.paint.band({ from: from * drawnHeight, to: to * drawnHeight, slot: PIN_RAMPS.indexOf('pinStripe') }));
    const pinGeometry = Kit.paint.livery(pinSolid, Kit.paint.first(stripes, PIN_RAMPS.indexOf('pin')), { shiny: true });
    const pins = instances('pins', pinGeometry, PIN_COUNT, pinPart);

    // The ball: a unit sphere painted with a swirl and three finger holes, drawn at the ball's radius.
    const holes = LOOK.holes.map(([down, turn]) => Kit.paint.spot({ direction: [Math.sin(down) * Math.cos(turn), Math.cos(down), Math.sin(down) * Math.sin(turn)], angle: LOOK.holeAngle, slot: BALL_RAMPS.indexOf('ballHole') }));
    const swirl = Kit.paint.swirl({ ...LOOK.swirl, slot: BALL_RAMPS.indexOf('ballSwirl') });
    const ballGeometry = Kit.paint.livery(new THREE.SphereGeometry(1, LOOK.ballSegments.around, LOOK.ballSegments.down), Kit.paint.first([...holes, swirl], BALL_RAMPS.indexOf('ball')), { shiny: true });
    const ball = dress(new THREE.Mesh(ballGeometry), { ramp: ballRows.ball, blockRow: ballRows.ball, vertexPaint: true });
    ball.name = 'ball';
    ball.scale.setScalar(BALL.radius);

    // Gutters: open steel half-pipes, the inside seen (back faces, lit as the inside), no outline of their own.
    const laneLength = -HOUSE_Z;
    const lanes = [0, ...VENUE.neighbours];
    const gutterRadius = LANE.gutterWidth / 2;
    const gutterGeometry = new THREE.CylinderGeometry(gutterRadius, gutterRadius, laneLength, VENUE.gutter.segments, 1, true, -QUARTER_TURN, HALF_TURN).rotateX(QUARTER_TURN);
    const gutters = instances('gutters', gutterGeometry, lanes.length * 2, { ramp: world.steel, shiny: true, outlined: false });
    gutters.material[0].side = THREE.BackSide;
    lanes.forEach((lane, index) => [-1, 1].forEach((side, sideIndex) => gutters.place(index * 2 + sideIndex, laneX(lane) + side * (LANE.halfWidth + gutterRadius), -VENUE.gutter.sink, -laneLength / 2)));
    gutters.commit();

    // Cappings: flat low steel dividers between the lanes and at the outer edges.
    const railGeometry = new THREE.BoxGeometry(VENUE.rail.width, VENUE.rail.height, laneLength);
    const railXs = [...lanes, Math.max(...lanes) + 1].map((lane) => laneX(lane) - VENUE.laneSpacing / 2).sort((left, right) => left - right);
    const rails = instances('rails', railGeometry, railXs.length, { ramp: world.white, shiny: true });
    railXs.forEach((x, index) => rails.place(index, x, VENUE.rail.height / 2, -laneLength / 2));
    rails.commit();

    buildFestoons(instances, world, lanternRows);

    // The aim line (navy on maple) and the ghost line's dots (white), flat colour, never shaded.
    const aimLine = dress(new THREE.Mesh(new THREE.BoxGeometry(VENUE.aimWidth, VENUE.film, VENUE.aimLength)), { ramp: world.mark, emissive: true });
    aimLine.name = 'aim line';
    aimLine.visible = false;
    const ghost = instances('ghost line', new THREE.OctahedronGeometry(LOOK.ghostDot.size, LOOK.ghostDot.detail), GHOST.most, { ramp: world.white, emissive: true });
    buildSettees(instances, world);
    return { pins, ball, aimLine, ghost };
  };

  /**
   * The festoons: posts outside the outer lanes, a sagging cord between each pair (Kit.stadium.strung), paper
   * lanterns hung along it in turn of colour, and a short string along the top of the lane house.
   * @param {function(string, THREE.BufferGeometry, number, Object): Object} instances makes a dressed instanced mesh
   * @param {Object} world atlas rows of PAINTED_RAMPS
   * @param {Object} lanternRows atlas rows of LANTERN_RAMPS (consecutive: each lantern names an offset from the first)
   * @returns {void}
   */
  const buildFestoons = (instances, world, lanternRows) => {
    const { festoon, house } = VENUE;
    const spacing = (festoon.lastZ - festoon.firstZ) / (festoon.posts - 1);
    const postZs = Array.from({ length: festoon.posts }, (_unused, index) => festoon.firstZ + index * spacing);
    const posts = instances('festoon posts', new THREE.CylinderGeometry(festoon.postRadius, festoon.postRadius, festoon.height, VENUE.rail.segments), festoon.posts * 2, { ramp: world.white });
    const spans = [-1, 1].flatMap((side) => postZs.slice(1).map((z, index) => ({ from: [side * festoon.x, festoon.height, postZs[index]], to: [side * festoon.x, festoon.height, z] })));
    [-1, 1].forEach((side, sideIndex) => postZs.forEach((z, index) => posts.place(sideIndex * festoon.posts + index, side * festoon.x, festoon.height / 2, z)));
    posts.commit();
    const houseString = { from: [-house.halfWidth / 2, house.fascia[1] + house.trim * 2, HOUSE_Z + festoon.lantern.radius * 2], to: [house.halfWidth / 2, house.fascia[1] + house.trim * 2, HOUSE_Z + festoon.lantern.radius * 2] };
    const hung = [...spans.flatMap((span) => Kit.stadium.strung({ ...span, count: festoon.perSpan, sag: festoon.sag })), ...Kit.stadium.strung({ ...houseString, count: VENUE.houseLanterns, sag: 0 })];
    const lanternGeometry = new THREE.SphereGeometry(festoon.lantern.radius, 12, 8).scale(1, festoon.lantern.tall, 1);
    // Each lantern takes the next colour in turn: a row offset per instance from the first lantern ramp.
    lanternGeometry.setAttribute('instanceRamp', new THREE.InstancedBufferAttribute(Float32Array.from({ length: hung.length }, (_unused, index) => index % LANTERN_RAMPS.length), 1));
    const lanterns = instances('festoon lanterns', lanternGeometry, hung.length, { ramp: lanternRows.lantern0, instanceRamp: true, shiny: true });
    hung.forEach((point, index) => lanterns.place(index, point.x, point.y - festoon.lantern.radius * festoon.lantern.tall, point.z));
    lanterns.commit();
    const joints = spans.map((span) => Kit.stadium.strung({ ...span, count: festoon.cordJoints + 1, sag: festoon.sag, ends: true }));
    const cords = instances('festoon cords', new THREE.BoxGeometry(1, 1, 1), spans.length * festoon.cordJoints, { ramp: world.mark, emissive: true });
    const placing = new THREE.Object3D();
    joints.forEach((points, spanIndex) => points.slice(1).forEach((point, index) => {
      const start = points[index];
      placing.position.set((start.x + point.x) / 2, (start.y + point.y) / 2, (start.z + point.z) / 2);
      placing.lookAt(point.x, point.y, point.z);
      placing.scale.set(festoon.cordWidth, festoon.cordWidth, Math.hypot(point.x - start.x, point.y - start.y, point.z - start.z));
      placing.updateMatrix();
      cords.setMatrixAt(spanIndex * festoon.cordJoints + index, placing.matrix);
    }));
    cords.commit();
  };

  /**
   * The settees at the back of the two seating areas: a seat and a back each, lit orange solids.
   * @param {function(string, THREE.BufferGeometry, number, Object): Object} instances makes an instanced, dressed mesh
   * @param {Object} world atlas rows of PAINTED_RAMPS
   * @returns {void}
   */
  const buildSettees = (instances, world) => {
    const { rug, settee } = VENUE.seating;
    const middleX = (rug[0] + rug[1]) / 2;
    const seats = instances('settee seats', new THREE.BoxGeometry(settee.width, settee.seatHeight, settee.depth), 2, { ramp: world.rail, shiny: true });
    const backs = instances('settee backs', new THREE.BoxGeometry(settee.width, settee.backHeight, settee.backDepth), 2, { ramp: world.rail, shiny: true });
    [-1, 1].forEach((side, index) => {
      seats.place(index, side * middleX, settee.seatHeight / 2, settee.z);
      backs.place(index, side * middleX, settee.backHeight / 2, settee.z + (settee.depth - settee.backDepth) / 2);
    });
    seats.commit();
    backs.commit();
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
    const figure = Kit.figure.build(view, bakery.bakeRecipe(dressed), { level: 'auto', least: 'medium', sculpt: 'steps' });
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

    // ---- the scene: one look view holds the venue, the props and the team, so everything shares one shading ----
    const view = Kit.look.view({ renderer, preset: LOOK.preset, atlasRows: LOOK.atlasRows });
    view.shading.setLight(...LOOK.keyLight);
    camera.near = LOOK.near;
    camera.updateProjectionMatrix();
    const blockOf = (name, ramps, colors) => view.atlas.load(Kit.palette.set(name, Object.fromEntries(ramps.map((ramp) => [ramp, colors[ramp]]))));
    const world = blockOf('bowl-world', PAINTED_RAMPS, WORLD_COLORS).rows;
    const pinRows = blockOf('bowl-pin', PIN_RAMPS, WORLD_COLORS).rows;
    const ballBlock = blockOf('bowl-ball', BALL_RAMPS, BALL_LOOKS.plastic);
    const lanternRows = blockOf('bowl-lanterns', LANTERN_RAMPS, WORLD_COLORS).rows;
    const slotOf = (ramp) => world[ramp] - world[PAINTED_RAMPS[0]];
    const scenery = buildScenery(view, world, slotOf);
    const oilSheen = scenery.oilSheen;
    const props = buildProps(view, { world, pinRows, ballRows: ballBlock.rows, lanternRows, make });
    const { pins, ball, aimLine, ghost } = props;
    const shadows = Kit.paint.shadows(view, { slotOf, blockRow: world[PAINTED_RAMPS[0]], ramp: 'shade', count: SHADOW_SLOTS.count });

    // ---- the team: wardrobe characters in the same view ----
    const catalog = Kit.body.catalog(Kit.body.wardrobe.CATALOG);
    const bakery = catalog.bakery({ capacity: RULES.TEAM.length });
    const team = RULES.TEAM.map((row) => teamMember(view, catalog, bakery, row));
    const handPoint = new THREE.Vector3();
    // Drawn after the view: the kit's effects (confetti) in the game's own scene, depth-tested against the view's picture.
    ctx.scene.background = null;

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
    /** Where across the lane the ball in play was let go, metres. */
    let launchX = 0;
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

    /** Stretches the oil sheen (painted a metre long from the foul line) to the pattern's length, and colours the ball the player picked. */
    const drawOil = () => {
      oilSheen.scale.z = pattern.oilLength;
      view.atlas.write(ballBlock, Kit.palette.set('bowl-ball', BALL_LOOKS[ballRow.id]));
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
      const initial = ui.h('span', 'bowl-initial', up.name.charAt(0));
      initial.setAttribute('aria-hidden', 'true');
      const name = ui.h('span', null, up.name);
      name.append(ui.h('span', 'bowl-where-verb', ' is up'));
      where.replaceChildren(initial, name, ui.h('span', 'bowl-chip', pattern.name), ui.h('span', 'bowl-chip', ballRow.name));
    };

    /** Draws the ghost line, as faint as the player's success has made it (gone once the coach goes quiet). */
    const drawGhost = (time) => {
      const fade = coach.isQuiet ? 0 : 1 - coach.goodInARow / RULES.COACH.quietAfterGood;
      const breath = isStill ? 1 : 1 - GHOST.breathe + GHOST.breathe * Math.sin(time * Math.PI * 2 * GHOST.breathsPerSecond);
      // The dots are flat colour, so they fade by shrinking rather than by turning see-through.
      ghost.scale.setScalar(Math.max(fade * breath, 0));
      ghost.visible = fade > 0 && (flow.state === 'aiming' || flow.state === 'howto');
    };
    const placeGhost = () => {
      const points = ghostPath(ballRow, pattern, RULES.readStats(models));
      Array.from({ length: GHOST.most }, (_, index) => index).forEach((index) => {
        const point = points[index];
        if (point) ghost.place(index, point.x, VENUE.film + LOOK.ghostDot.size, point.z);
        else ghost.place(index, 0, PARKED_Y, 0, 0);
      });
      ghost.commit();
    };

    /** Places every pin: standing ones where they stand (with a shadow), rolled ones where the roll has them, fallen ones lying. */
    const drawPins = () => {
      const discsById = roll ? Object.fromEntries(roll.discs.map((disc) => [disc.id, disc])) : {};
      const [across, deep] = LOOK.shadows.pin;
      PIN_LAYOUT.forEach((slot, index) => {
        const isStanding = game.standing.includes(slot.id) || (roll && roll.standing.includes(slot.id));
        const fallen = isStanding && roll && roll.fallen[slot.id];
        const shadowSlot = SHADOW_SLOTS.firstPin + index;
        if (!isStanding) {
          shadows.hide(shadowSlot);
          return pins.place(index, 0, PARKED_Y, 0, 0);
        }
        if (!fallen) {
          const spot = discsById[slot.id] || RULES.pinSpot(slot);
          shadows.place(shadowSlot, spot.x, spot.z, across, deep);
          return pins.place(index, spot.x, 0, spot.z);
        }
        // A fallen pin still slides as a disc until it stops or leaves play; then it lies where it fell.
        shadows.hide(shadowSlot);
        const lying = discsById[slot.id] || fallen;
        const fall = clamp((fallAges[slot.id] || 0) / FALL.seconds);
        pins.placeTilted(index, lying.x, fall * PIN.radius * FALL.restLift, lying.z, 1, turnForHeading(fallen.heading), -fall * FALL.lean);
      });
      pins.commit();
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
      CONFETTI_COLORS.forEach((color) => fx.burst(pinsHeart, { color, count: Math.round(CONFETTI_COUNT / CONFETTI_COLORS.length) }));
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
      // The bubble's tail points at the bench, which stands on the bowling hand's side.
      hint.el.classList.toggle('is-left', handSideOf(bowler().row) < 0);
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
            // A ball in the gutter rides down in the half-pipe, below the boards.
            ball.position.set(roll.ball.x, BALL.radius - (roll.isGutter ? VENUE.gutterSink : 0), roll.ball.z);
            ball.rotation.x -= (Math.hypot(roll.ball.vx, roll.ball.vz) / BALL.radius) * dt;
            shadows.place(SHADOW_SLOTS.ball, ball.position.x, ball.position.z, ...LOOK.shadows.ball);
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
    const seatSide = () => seatSideFor(bowler().row, keyAim.stance, ctx.size);
    const cutToSeat = () => cutTo(cameraWish(null, ctx.size, seatSide()));
    /**
     * Moves the camera for this moment: a cut when the wish is for the other shot, else an ease towards it.
     * @param {number} dt seconds
     */
    const moveCamera = (dt) => {
      const isRolling = flow.state === 'rolling' || flow.state === 'showing';
      const wish = cameraWish(isRolling && roll ? roll.ball.z : null, ctx.size, seatSide());
      // Back to the seat is a cut (a new turn); from the seat to the ride is a glide, unless motion is reduced.
      if (wish.isRiding !== isCameraRiding && (!wish.isRiding || isStill)) return cutTo(wish);
      isCameraRiding = wish.isRiding;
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
        ball: ballPlace === 'lane' ? discRect(ball.position.x, ball.position.y, ball.position.z, BALL.radius) : null,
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
    /** Is the rolling ball on the bowling hand's side of where it was let go (the side the aiming seat sits on)? */
    const isBallOnSeatSide = () => Boolean(roll) && (roll.ball.x - launchX) * handSideOf(bowler().row) >= 0;
    /** What the aiming seat promises: a check that returns false on a frame counts as broken on it. */
    const framing = Kit.seat.watch({
      'the bowler is seen whole between the HUD bands': ({ bowler: seen, topBand, bottomBand }) => !isSeated() || (Kit.seat.rect.isWhole(seen, ctx.size) && !overlaps(seen, topBand) && !overlaps(seen, bottomBand)),
      'the bowler never covers the pins': ({ bowler: seen, pins }) => !isSeated() || !overlaps(seen, pins),
      // Part by part, not the bowler's whole rectangle: the ball may pass beside an arm, inside the rectangle.
      // Only for a ball that rolls out on the seat's side of its start: one pulled across to the far gutter passes
      // behind the bowler's body as seen from behind the bowling shoulder, and no seat on that side can show it.
      'the bowler never covers the rolling ball': ({ bowlerParts, ball: seenBall }) => !isSeated() || !isBallClearOfHand() || !isBallOnSeatSide() || bowlerParts.every((part) => !overlaps(part, seenBall)),
      'the pins are seen whole below the top HUD band': ({ pins, topBand }) => !isSeated() || (Kit.seat.rect.isWhole(pins, ctx.size) && !overlaps(pins, topBand)),
      'a teammate never covers the lane': ({ teammates, lane }) => !isSeated() || teammates.every((seen) => !overlaps(seen, lane)),
      // A teammate further away than the bowler is behind them, and the bowler is drawn over them.
      'a teammate never covers the bowler': ({ teammates, teammateDepths, bowler: seen, bowlerDepth }) => !isSeated() || teammates.every((other, index) => teammateDepths[index] > bowlerDepth || !overlaps(other, seen)),
    });
    /** Where a promise first broke, so a failed run says which moment to look at. */
    const momentNow = () => ({ phase: flow.state, bowler: bowler().row.id, stance: keyAim.stance, ballZ: roll ? roll.ball.z : null, seen: seenNow() });

    const footPoint = new THREE.Vector3();
    /** Lays each character's shadow under their pelvis, which the delivery carries down the approach. */
    const drawTeamShadows = () => {
      const [across, deep] = LOOK.shadows.figure.map((metres) => metres * TEAM_LOOK.scale);
      team.forEach((member, index) => {
        Kit.figure.boneAt(member.figure, 'pelvis', footPoint);
        shadows.place(SHADOW_SLOTS.firstFigure + index, footPoint.x, footPoint.z, across, deep);
      });
    };
    /** Lets the pins that are falling fall a little further. */
    const ageFallen = (dt) => Object.keys(roll.fallen).forEach((id) => (fallAges[id] = (fallAges[id] || 0) + dt));

    /** The limb that carries the ball at the address, before any performance names one. */
    const bowlingHandLimb = (up) => (up.row.hand === 'left' ? 'handLeft' : 'handRight');
    /** Metres between the ball and the bowling hand's bone: 0 while the ball is carried; null once it rolls on the lane. */
    const ballFromHand = () => {
      if (ballPlace !== 'hand') return null;
      const up = bowler();
      return ball.position.distanceTo(Kit.figure.boneAt(up.figure, bowlingHandLimb(up), new THREE.Vector3()));
    };
    /**
     * Puts the ball in the bowler's hand while their performance holds it, ready to roll from where the hand lets go.
     * @returns {boolean} is the ball in a hand?
     */
    const holdBallAtHand = () => {
      const up = bowler();
      const held = Kit.act.holding(up.motion).find((hold) => hold.prop === 'ball');
      Kit.figure.boneAt(up.figure, held ? held.limb : bowlingHandLimb(up), handPoint);
      ball.position.copy(handPoint);
      shadows.place(SHADOW_SLOTS.ball, handPoint.x, handPoint.z, ...LOOK.shadows.ball);
      return Boolean(held);
    };
    /** Where the ball is: in a hand or rolling on the lane. One mesh, in one view, for both. */
    let ballPlace = 'hand';
    const showBallIn = (place) => (ballPlace = place);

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
      return ui.banner({ title: 'How to play', text: 'Bowl ten frames as a team of three. Knock all ten pins down.', stats: HOW_TO_PLAY, button: 'Play', escapeCloses: true }).then(() => {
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
      launchX = launch.x;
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
      aimLine.position.set(launch.x + Math.sin(heading) * (VENUE.aimLength / 2), VENUE.film, launch.z - Math.cos(heading) * (VENUE.aimLength / 2));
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
        drawTeamShadows();
        const sculpting = team.find((member) => !member.figure.isSettled());
        if (sculpting) sculpting.figure.settle(TEAM_LOOK.sculptSliceMs);
        drawGhost(clock);
        moveCamera(dt);
        if (framing.isWatching()) {
          camera.updateMatrixWorld();
          framing.check(seenNow(), momentNow);
        }
      },
      /** The whole scene in the look view (kit/look-view.js), then the kit's effects in the game's scene over it, depth-tested. */
      render() {
        view.render(camera, { clearColor: SKY_CLEAR });
        const hadAutoClear = renderer.autoClear;
        renderer.autoClear = false;
        renderer.render(ctx.scene, camera);
        renderer.autoClear = hadAutoClear;
      },
      dispose() {
        if (stillQuery) stillQuery.removeEventListener('change', onStillChange);
        team.forEach((member) => member.figure.dispose());
        view.scene.traverse((object) => object.geometry && object.geometry.dispose());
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
        /** Metres from the ball to the bowling hand while it is carried (null once rolling): a playtest checks it sits in the hand. */
        ballFromHand: ballFromHand(),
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
    hook: 'Read the oil, pick the ball, knock all ten pins down',
    color: '#ffcf3f',
    order: 99,
    theme: THEME,
    headless: { ...RULES, progression: RULES.PROGRESSION },
    create,
  });
})();
