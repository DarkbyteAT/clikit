/**
 * Lantern Lanes rules (the `bowl` game): the lane, the pins, the oil, the balls, a roll from swipe to settled
 * pins, ten-frame scoring, the build and the long arc, as plain data and pure functions. Exposed as the global
 * BOWL_RULES; games/bowl.js draws it and tools/test-kit.js and `make sim GAME=bowl` run it without a browser.
 *
 * Owns:  every tunable of play (LANE, OIL_PATTERNS, BALLS, PIN, ROLL, AIM, UPGRADES, ACHIEVEMENTS, BOT), the team
 *        and its frame-by-frame turns (TEAM, currentFrame, bowlerFor), the coaching cues (COACH, COACH_CUES), turning
 *        a throw into a launch (`launchOf`), one roll on the lane (`createRoll`, `stepRoll`, `playRoll`), the rack
 *        and the scorecard (`recordRoll`, `scoreCard`), the persistent models and the headless model.
 * Does not own: how round things knock each other (Kit.discs), reading the swipe (Kit.fling), costs and levels
 *        (Kit.upgrades), the long arc's bookkeeping (Kit.profile), or anything seen or heard (games/bowl.js).
 *
 * Conventions: metres, seconds, kilograms. The bowler stands at z = 0 and the pins are towards -Z; +X is the
 * bowler's right. Seen from above, so a pin or the ball is a disc on the lane (Kit.discs); height is drawing.
 */
(() => {
  const { clamp, lerp } = Kit.math;

  // =====================================================================================================================
  // DATA TABLES
  // =====================================================================================================================

  /**
   * The lane, to the regulation sizes so a real bowler's sense of angle carries over: 18.29 m from the foul line
   * to the head pin, 1.05 m wide, pins 0.305 m apart in a triangle, gutters 0.24 m wide either side.
   */
  const LANE = Object.freeze({
    length: 18.29, // metres, foul line to the head pin
    halfWidth: 0.525, // metres, centre to the edge of the boards
    gutterWidth: 0.24, // metres; a pin beyond the gutter has hit the side wall and is out of play
    pinSpacing: 0.305, // metres between neighbouring pin centres
    pitDepth: 0.75, // metres behind the last row where the pit starts: anything past it is gone
    releaseZ: -0.4, // metres: where the ball leaves the hand, just past the foul line
    stanceHalfWidth: 0.42, // metres: the widest the bowler can stand from the centre
  });

  /** The ball: a 15 lb ball is 6.8 kg and 0.109 m in radius. */
  const BALL = Object.freeze({ radius: 0.109, mass: 6.8 });

  /**
   * A pin seen from above is its belly, 0.06 m in radius. It weighs 1.5 kg. `toppleSpeed` is how hard a hit has
   * to be to knock it over (a brush under 0.45 m/s only rocks it); a fallen pin tumbles and drags, so it slides
   * with `fallenFriction` times a standing pin's deceleration.
   */
  const PIN = Object.freeze({ radius: 0.06, mass: 1.5, toppleSpeed: 0.45, standingFriction: 3, fallenFriction: 5, height: 0.38 });

  /** Pins by number: row 0 is the head pin, each row is one pin wider and one row-depth further from the bowler. */
  const PIN_LAYOUT = Object.freeze([
    { id: 'p1', row: 0, column: 0 },
    { id: 'p2', row: 1, column: 0 },
    { id: 'p3', row: 1, column: 1 },
    { id: 'p4', row: 2, column: 0 },
    { id: 'p5', row: 2, column: 1 },
    { id: 'p6', row: 2, column: 2 },
    { id: 'p7', row: 3, column: 0 },
    { id: 'p8', row: 3, column: 1 },
    { id: 'p9', row: 3, column: 2 },
    { id: 'p10', row: 3, column: 3 },
  ]);
  const PIN_COUNT = PIN_LAYOUT.length;
  /** Depth between pin rows: the rows of an equilateral triangle with `pinSpacing` sides. */
  const ROW_DEPTH = (LANE.pinSpacing * Math.sqrt(3)) / 2;

  /**
   * Oil patterns as zones along the lane (the minutes-scale choice of where to play). On oil the ball skids:
   * low friction and little grip, so its hook waits; on the dry back end it grips and turns. A short pattern
   * makes the hook early and big, a long one late and small. `payout` is coins per point scored there.
   */
  const OIL_PATTERNS = Object.freeze([
    { id: 'house', name: 'House shot', oilLength: 12, oil: { friction: 0.12, grip: 0.12 }, dry: { friction: 0.3, grip: 1 }, payout: 0.1, unlock: null, desc: 'Forgiving: oil down the middle 12 m' },
    { id: 'short', name: 'Short oil', oilLength: 8.5, oil: { friction: 0.12, grip: 0.15 }, dry: { friction: 0.34, grip: 1 }, payout: 0.15, unlock: 'short', desc: 'The ball bites early and hooks hard' },
    { id: 'long', name: 'Long oil', oilLength: 15.5, oil: { friction: 0.1, grip: 0.08 }, dry: { friction: 0.3, grip: 1 }, payout: 0.2, unlock: 'long', desc: 'Skids nearly to the pins: only a big hook turns' },
  ]);

  /** The pin deck behind the head pin: bare wood, the same for every pattern. */
  const PIN_DECK_SURFACE = Object.freeze({ friction: 0.3, grip: 1 });

  /**
   * Balls (bought once, picked before a game). `hook` is the sideways acceleration, m/s^2, at a full curl on dry
   * wood; `speed` scales the throw. A strong hook carries more pins from the pocket but is harder to steer.
   */
  const BALLS = Object.freeze([
    { id: 'plastic', name: 'Plastic spare ball', hook: 0.35, speed: 1, cost: 0, desc: 'Goes where you point it' },
    { id: 'urethane', name: 'Urethane', hook: 1.0, speed: 0.98, cost: 45, desc: 'A steady arc, easy on short oil' },
    { id: 'reactive', name: 'Reactive', hook: 1.5, speed: 0.96, cost: 90, desc: 'Big back-end turn; wants long oil' },
  ]);

  /**
   * How a throw on the screen becomes a roll. Ball speeds run from a soft 4.5 m/s to a hard 9 m/s (league
   * bowlers roll about 7.5). The screen aim is scaled down because a lane is long: the widest swipe, 0.5 rad,
   * turns the ball 0.04 rad, which moves it 0.73 m at the pins: from the centre, the edge of the deck.
   */
  const AIM = Object.freeze({ slowest: 4.5, fastest: 9, laneRadiansPerScreenRadian: 0.08 });

  /** A roll ends when everything rests, or at the latest after this many seconds (a pin spinning in a corner). */
  const ROLL = Object.freeze({ step: 1 / 120, longestSeconds: 9 });

  /**
   * How lively a ball-pin hit is. `restitution` is the share of the hit's closing speed (0..1) the two discs
   * bounce apart with, dimensionless. A lively 0.95 passes more of each hit into the pin, so the pin it strikes
   * carries the hit into the back row; a dull 0.72 let soft and hard throws fell the same seven pins on a
   * straight line, and the how-to's "faster hits harder" was false.
   */
  const PIN_HIT = Object.freeze({ restitution: 0.95 });

  /** Ten frames of ten pins; the tenth frame holds up to three rolls, and a strike or spare counts the next rolls up to three in all. */
  const GAME = Object.freeze({ frames: 10, pins: PIN_COUNT, mostRollsCounted: 3 });

  /** What upgrades modify (multipliers). */
  const BASE_STATS = { hookPower: 1, armPower: 1, aimFinesse: 1 };

  /**
   * The build: each row pulls against another. Grip makes every ball hook more (more carry, less control); Arm
   * throws faster (less hook, harder hits); Touch narrows the aim so small swipes are finer (less reach for spares).
   * The rows run deep and grow at 8% a level because a lively hit raises a game's score: coins arrive faster, so
   * shallower rows ran out of things to buy, while steeper rows left ten-minute waits before the next level.
   */
  const UPGRADES = [
    { id: 'grip', name: 'Grip', max: 15, cost: { base: 25, growth: 1.08 }, mods: { hookPower: { add: 0.12 } }, desc: 'Every ball hooks more' },
    { id: 'arm', name: 'Arm', max: 15, cost: { base: 30, growth: 1.08 }, mods: { armPower: { add: 0.04 } }, desc: 'Faster balls hit harder and hook less' },
    { id: 'touch', name: 'Touch', max: 13, cost: { base: 20, growth: 1.08 }, mods: { aimFinesse: { mul: 0.9 } }, desc: 'Finer aim, shorter reach' },
    ...BALLS.filter((ball) => ball.cost > 0).map((ball) => ({ id: ball.id, name: ball.name, max: 1, cost: ball.cost, desc: ball.desc })),
  ];

  /** The long arc: lifetime counts open new oil patterns, which change how you have to throw. */
  const ACHIEVEMENTS = [
    { id: 'first-strikes', text: 'Roll 8 strikes', stat: 'strikes', target: 8, unlocks: 'short' },
    { id: 'spare-maker', text: 'Make 15 spares', stat: 'spares', target: 15, unlocks: 'long' },
  ];

  /**
   * The stand-in player for `make sim`: aims at the pocket it found for its build with this much scatter (a
   * share of the full range of each control), and takes this long per roll and between games.
   */
  const BOT = { scatter: { angle: 0.05, power: 0.08, curve: 0.12 }, secondsPerRoll: 7, betweenGamesSeconds: 10, shopSeconds: 3, pocketPower: 0.75, pocketCurve: 0.8 };

  /**
   * @typedef {Object} TeamBowler one bowler on the shared lane
   * @property {string} id stable row id
   * @property {string} name display name, original to this game
   * @property {'person'|'stout'|'lanky'} species wardrobe body type
   * @property {number} seed positive integer that keeps the look repeatable
   * @property {number} top dye index, 0..18
   * @property {'right'|'left'} hand the hand the bowler throws with
   */

  /**
   * The three bowlers who share the lane, taking turns frame by frame. Their body types and dye indexes sit far
   * apart so the three read as different people from the approach.
   * @type {ReadonlyArray<TeamBowler>}
   */
  const TEAM = Object.freeze([
    { id: 'marlowe', name: 'Marlowe Finn', species: 'person', seed: 11, top: 4, hand: 'right' },
    { id: 'otto', name: 'Otto Bramble', species: 'stout', seed: 37, top: 10, hand: 'left' },
    { id: 'sable', name: 'Sable Wren', species: 'lanky', seed: 59, top: 16, hand: 'right' },
  ]);

  /**
   * What the coaching hints measure: `weakPower` is the throw power (0..1) below which a roll is too soft;
   * `goodShare` is the share of the pins standing before the roll (0..1) that counts as good; `wideLeftX` and
   * `wideRightX` are arrival x in metres outside which the ball crossed wide; `quietAfterGood` is the number of
   * good rolls in a row after which the hints stop.
   */
  const COACH = Object.freeze({
    weakPower: 0.3, // 0..1: a throw below this power gets the pace hint
    goodShare: 0.7, // 0..1: share of the pins standing before the roll that counts as good
    wideLeftX: -0.15, // metres: arrival x left of this crossed wide of the head pin
    wideRightX: 0.25, // metres: arrival x right of this crossed wide of the head pin
    quietAfterGood: 3, // consecutive good rolls after which the hints stop for good
  });

  /**
   * Did a roll knock down enough of the pins that stood before it to count as good? An empty rack is never good,
   * so a finished rack cannot divide by zero. Both the roll record and the coach read this one rule.
   * @param {number} knocked pins knocked by this roll
   * @param {number} standingBefore pins standing before the roll
   * @returns {boolean}
   * @complexity O(1)
   */
  const isGoodRoll = (knocked, standingBefore) => standingBefore > 0 && knocked / standingBefore >= COACH.goodShare;

  /** @typedef {'swipe'|'keys'|'taps'} RollInput how a roll was made: a swipe, or the pace gauge run by keys or by taps */
  /** Every RollInput, so a misspelt one is an error rather than quietly the swipe's words. */
  const ROLL_INPUTS = Object.freeze(['swipe', 'keys', 'taps']);
  /**
   * One short line the coach can say. `byInput` holds other words for a roll made another way, keyed by RollInput;
   * `text` is the swipe's words and the fallback. A tap player sets hook only by swiping, so a hook cue for taps
   * tells them to swipe; too much hook on a tap roll came from the arrows, so it gets the keys' words.
   * @typedef {{id: string, text: string, byInput?: Partial<Record<RollInput, string>>}} CoachCue
   */

  /**
   * How far a control must move to earn one unit of blame for a gutter: angle in screen radians, stance and
   * curve as a share of their -1..1 range. The control with the most units is blamed, so a full swipe and a
   * full hook compare fairly. The values sit just past an ordinary aim correction, so a small wobble is not
   * blamed on the wrong control.
   */
  const GUTTER_LIMITS = Object.freeze({
    angle: 0.05, // screen radians, a tenth of the widest swipe
    stance: 0.1, // share of the widest stance from the centre
    curve: 0.05, // share of a full curl
  });

  /**
   * Why a throw reached the gutter: one row per control that can steer the ball off the boards, each with the
   * value that earns one unit of blame for that control and its own cue text. The cue names the control with
   * the most units, so a full left swipe from the centre is an aim problem, not a stance or a hook problem.
   * @type {ReadonlyArray<CoachCue & {control: 'angle'|'stance'|'curve', limit: number}>}
   */
  const GUTTER_CAUSES = Object.freeze([
    { id: 'gutterAngle', control: 'angle', limit: GUTTER_LIMITS.angle, text: 'Swipe straighter up the lane' },
    { id: 'gutterStance', control: 'stance', limit: GUTTER_LIMITS.stance, text: 'Start nearer the middle of the lane', byInput: { keys: 'Stand nearer the middle with the left or right arrow', taps: 'Tap nearer the middle of the lane' } },
    { id: 'gutterCurve', control: 'curve', limit: GUTTER_LIMITS.curve, text: 'Curl less at the end of your swipe', byInput: { keys: 'Less hook: bring Hook back towards 0', taps: 'Less hook: bring Hook back towards 0' } },
  ]);

  /**
   * What the coach says after a poor roll: one short imperative line per cause. The lines avoid colour words, so
   * a player who cannot tell the colours apart still reads them, and stay under 60 characters for a phone. A cue
   * about a control a gauge roll sets differently (pace from the gauge; with keys, the stance and hook from the
   * arrows; with taps, the stance from where the finger lands) has `byInput` words for that roll.
   * @type {ReadonlyArray<CoachCue>}
   */
  const COACH_CUES = Object.freeze([
    ...GUTTER_CAUSES.map(({ control: _control, limit: _limit, ...cue }) => cue),
    { id: 'weak', text: 'Swipe faster for more pace', byInput: { keys: 'Roll when the pace gauge is higher', taps: 'Roll when the pace gauge is higher' } },
    { id: 'wideLeft', text: 'Crossed left of the head pin: start further right', byInput: { keys: 'Crossed left: press the right arrow to stand further right', taps: 'Crossed left of the head pin: tap further right' } },
    { id: 'wideRight', text: 'Crossed right of the head pin: start further left', byInput: { keys: 'Crossed right: press the left arrow to stand further left', taps: 'Crossed right of the head pin: tap further left' } },
    { id: 'tryHook', text: 'Curl the end of your swipe to hook into the pocket', byInput: { keys: 'Add hook with the up or down arrow', taps: 'Swipe, and curl its end, to hook into the pocket' } },
    // Not about a roll: a swipe too short or slow to let go of the ball, so a first try is never met with silence.
    { id: 'swipeHarder', text: 'Swipe up a little faster to let go' },
  ]);

  // =====================================================================================================================
  // THE LANE AND A ROLL
  // =====================================================================================================================

  /** @typedef {{power: number, angle: number, curve: number, stance: number}} BowlThrow Kit.fling's throw plus where the bowler stood, -1 (left) .. 1 (right) */
  /** @typedef {{x: number, z: number, vx: number, vz: number, curl: number}} BowlLaunch the ball as it leaves the hand */
  /** @typedef {{hookPower: number, armPower: number, aimFinesse: number}} BowlStats */

  /**
   * Where a pin stands in a fresh rack.
   * @param {{row: number, column: number}} slot
   * @returns {{x: number, z: number}} metres
   */
  const pinSpot = ({ row, column }) => ({ x: (column - row / 2) * LANE.pinSpacing, z: -LANE.length - row * ROW_DEPTH });

  /** z beyond which the ball and pins have fallen into the pit, metres. */
  const PIT_Z = -LANE.length - 3 * ROW_DEPTH - LANE.pitDepth;

  /**
   * The surface under a point of the lane: oil, dry wood or the pin deck.
   * @param {typeof OIL_PATTERNS[number]} pattern
   * @returns {function(number, number): {friction: number, grip: number}} Kit.discs' `surfaceAt`
   */
  const surfaceOf = (pattern) => (_x, z) => (-z >= LANE.length ? PIN_DECK_SURFACE : -z < pattern.oilLength ? pattern.oil : pattern.dry);

  /**
   * Turns a throw into the ball's launch: power is speed, the swipe's angle is the line (scaled for a long lane
   * and by Touch), its curve is the hook (scaled by the ball and by Grip, and lessened by a faster arm).
   * @param {BowlThrow} thrown
   * @param {typeof BALLS[number]} ball
   * @param {BowlStats} stats
   * @returns {BowlLaunch}
   * @example launchOf({ power: 0.7, angle: 0, curve: 0, stance: 0 }, BALLS[0], BASE_STATS) // straight down the middle at 7.65 m/s
   */
  const launchOf = (thrown, ball, stats) => {
    const speed = lerp(AIM.slowest, AIM.fastest, clamp(thrown.power, 0, 1)) * ball.speed * stats.armPower;
    const heading = thrown.angle * AIM.laneRadiansPerScreenRadian * stats.aimFinesse;
    // A faster ball spends less time on the dry back end, so the same hand turns it less: hook falls with arm.
    const curl = clamp(thrown.curve, -1, 1) * ball.hook * (stats.hookPower / stats.armPower);
    return { x: clamp(thrown.stance, -1, 1) * LANE.stanceHalfWidth, z: LANE.releaseZ, vx: Math.sin(heading) * speed, vz: -Math.cos(heading) * speed, curl };
  };

  /**
   * @typedef {Object} BowlRoll one roll in progress; `stepRoll` changes it in place (it runs per physics step)
   * @property {Object[]} discs the ball (while on the lane) and every pin still in play, as Kit.discs bodies
   * @property {Object} ball the ball's disc, kept after it leaves play so it can still be drawn
   * @property {string[]} standing ids of the pins that were standing when the roll began
   * @property {Set<string>} down ids of the pins knocked over so far
   * @property {Object<string, {x: number, z: number, heading: number}>} fallen where each fallen pin lies and which way
   * @property {boolean} isGutter did the ball drop into a gutter before the pins?
   * @property {boolean} isBallGone has the ball left play (pit or gutter)?
   * @property {?number} arrivalX metres: the ball's x where it first crossed the head pin's row, null until then
   * @property {number} seconds since release
   * @property {function(number, number): {friction: number, grip: number}} surfaceAt
   */

  /**
   * Starts a roll at the moment of release.
   * @param {{launch: BowlLaunch, pattern: typeof OIL_PATTERNS[number], standing?: string[]}} options standing pins
   *   default to a full rack
   * @returns {BowlRoll}
   */
  const createRoll = ({ launch, pattern, standing = PIN_LAYOUT.map((slot) => slot.id) }) => {
    const ball = Kit.discs.body({ id: 'ball', x: launch.x, z: launch.z, vx: launch.vx, vz: launch.vz, radius: BALL.radius, mass: BALL.mass, friction: 1, curl: launch.curl });
    const pins = PIN_LAYOUT.filter((slot) => standing.includes(slot.id)).map((slot) => Kit.discs.body({ id: slot.id, ...pinSpot(slot), radius: PIN.radius, mass: PIN.mass, friction: PIN.standingFriction }));
    return { discs: [ball, ...pins], ball, standing: [...standing], down: new Set(), fallen: {}, isGutter: false, isBallGone: false, arrivalX: null, seconds: 0, surfaceAt: surfaceOf(pattern) };
  };

  /** Is a point beyond the boards (in a gutter or past it)? */
  const isOffLane = (x, radius) => Math.abs(x) > LANE.halfWidth + radius * 0.5;

  /** Knocks a pin over (once): it drags as a fallen pin and lies along the way it was moving. */
  const knockOver = (roll, pin, events) => {
    if (roll.down.has(pin.id)) return;
    roll.down.add(pin.id);
    pin.friction = PIN.fallenFriction;
    roll.fallen[pin.id] = { x: pin.x, z: pin.z, heading: Math.atan2(pin.vx, -pin.vz) };
    events.push({ kind: 'pin', id: pin.id });
  };

  /** Takes a disc out of play (the ball into a gutter or the pit, a pin over the side wall or into the pit). */
  const removeDisc = (roll, disc) => {
    roll.discs = roll.discs.filter((each) => each !== disc);
  };

  /** @typedef {{kind: ('pin'|'gutter'|'hit'|'pit'), id?: string, speed?: number}} BowlEvent one thing that happened in a physics step */

  /**
   * Advances a roll by one physics step: the discs move and knock, a hard enough hit fells a pin, the ball can
   * drop into a gutter, and anything past the pit or the side walls leaves play.
   * The roll is changed in place.
   * @param {BowlRoll} roll
   * @param {number} [dt] seconds; ROLL.step by default
   * @returns {BowlEvent[]} what happened in this step
   * @complexity O(substeps x discs^2), at most 11 discs
   */
  const stepRoll = (roll, dt = ROLL.step) => {
    /** @type {BowlEvent[]} */
    const events = [];
    if (roll.isGutter) {
      // In the gutter the ball runs on in its channel, touching nothing.
      roll.ball.z += roll.ball.vz * dt;
      roll.isBallGone = roll.isBallGone || roll.ball.z < PIT_Z;
    }
    const hits = Kit.discs.step(roll.discs, dt, { surfaceAt: roll.surfaceAt, restitution: PIN_HIT.restitution });
    hits.forEach((hit) => {
      events.push({ kind: 'hit', id: hit.a === 'ball' || hit.b === 'ball' ? 'ball' : 'pin', speed: hit.speed });
      if (hit.speed < PIN.toppleSpeed) return;
      roll.discs.filter((disc) => disc.id !== 'ball' && (disc.id === hit.a || disc.id === hit.b)).forEach((pin) => knockOver(roll, pin, events));
    });
    const ball = roll.ball;
    // The first crossing of the head pin's row is the line the coach reads. A gutter ball never crosses on the lane.
    if (roll.arrivalX === null && !roll.isGutter && !roll.isBallGone && roll.discs.includes(ball) && ball.z <= -LANE.length) {
      roll.arrivalX = ball.x;
    }
    if (!roll.isBallGone && !roll.isGutter && roll.discs.includes(ball)) {
      if (ball.z > -LANE.length + LANE.pinSpacing && isOffLane(ball.x, ball.radius)) {
        // Off the boards before the pins: a gutter ball. It keeps rolling down its channel for the picture.
        roll.isGutter = true;
        ball.x = Math.sign(ball.x) * (LANE.halfWidth + LANE.gutterWidth / 2);
        ball.vx = 0;
        removeDisc(roll, ball);
        events.push({ kind: 'gutter' });
      } else if (ball.z < PIT_Z || Math.abs(ball.x) > LANE.halfWidth + LANE.gutterWidth || (ball.vx === 0 && ball.vz === 0)) {
        // Into the pit, over the side wall among the pins, or stopped dead: the ball is out of play.
        roll.isBallGone = true;
        removeDisc(roll, ball);
        events.push({ kind: 'pit' });
      }
    }
    // Pins past the pit or the side walls are out of play: down if they were standing.
    roll.discs
      .filter((disc) => disc !== ball && (disc.z < PIT_Z || Math.abs(disc.x) > LANE.halfWidth + LANE.gutterWidth))
      .forEach((pin) => {
        knockOver(roll, pin, events);
        removeDisc(roll, pin);
      });
    roll.seconds += dt;
    return events;
  };

  /**
   * Is the roll over: the ball has gone and every pin rests, or it has run its longest?
   * @param {BowlRoll} roll
   * @returns {boolean}
   */
  const isRollOver = (roll) => roll.seconds >= ROLL.longestSeconds || ((roll.isBallGone || roll.isGutter) && Kit.discs.isResting(roll.discs) && (roll.isBallGone || roll.ball.z < PIT_Z));

  /**
   * Plays a roll to the end at the fixed step.
   * @param {BowlRoll} roll changed in place
   * @returns {string[]} ids of the pins knocked down, in the order they fell
   * @complexity O(steps x discs^2); steps at most ROLL.longestSeconds / ROLL.step = 1080
   */
  const playRoll = (roll) => {
    while (!isRollOver(roll)) stepRoll(roll);
    return [...roll.down];
  };

  // =====================================================================================================================
  // THE RACK AND THE SCORECARD
  // =====================================================================================================================

  /**
   * Splits a game's rolls (pins per roll, in order) into frames: a strike fills frames 1 to 9 alone, the tenth
   * holds up to three rolls.
   * @param {number[]} rolls
   * @param {number} [frameIndex=0] the frame the first of `rolls` belongs to
   * @returns {number[][]} one array of pin counts per frame begun
   */
  const framesOf = (rolls, frameIndex = 0) => {
    if (rolls.length === 0) return [];
    if (frameIndex === GAME.frames - 1) return [rolls.slice(0, GAME.mostRollsCounted)];
    const size = rolls[0] === GAME.pins ? 1 : 2;
    return [rolls.slice(0, size), ...framesOf(rolls.slice(size), frameIndex + 1)];
  };

  /**
   * Is the tenth frame finished? Three rolls after a strike or a spare in it, two otherwise.
   * @param {number[]} tenth its rolls
   * @returns {boolean}
   */
  const isTenthDone = (tenth) => tenth.length === GAME.mostRollsCounted || (tenth.length === 2 && tenth[0] + tenth[1] < GAME.pins);

  /**
   * Is the game over?
   * @param {number[]} rolls
   * @returns {boolean}
   */
  const isGameOver = (rolls) => {
    const frames = framesOf(rolls);
    return frames.length === GAME.frames && isTenthDone(frames[GAME.frames - 1]);
  };

  /**
   * Does the tenth frame's next roll start a fresh rack? A rack lasts until a ball clears it; a strike clears it
   * on its own, a spare clears it with the second ball, and a gutter ball leaves the same rack for the next ball.
   * @param {number[]} tenth the tenth frame's rolls
   * @returns {boolean}
   */
  const isFreshRackAfterTenth = (tenth) =>
    tenth.reduce(
      (rack, count) => {
        const pinsLeft = rack.pinsLeft - count;
        return pinsLeft === 0 ? { pinsLeft: GAME.pins, ballsOnRack: 0 } : { pinsLeft, ballsOnRack: rack.ballsOnRack + 1 };
      },
      { pinsLeft: GAME.pins, ballsOnRack: 0 }
    ).ballsOnRack === 0;

  /**
   * Does the next roll get a fresh rack of ten? After a strike, at the end of a frame, and in the tenth after a
   * strike or a spare.
   * @param {number[]} rolls the game so far
   * @returns {boolean}
   */
  const needsFreshRack = (rolls) => {
    const frames = framesOf(rolls);
    const last = frames[frames.length - 1];
    if (!last) return true;
    if (frames.length < GAME.frames) return last[0] === GAME.pins || last.length === 2;
    return isFreshRackAfterTenth(last);
  };

  /**
   * What a roll did to the rack. A 'miss' knocked nothing, whether it left the boards or rolled through a gap;
   * whether the ball left the boards is the roll's own `isGutter`, a separate fact the coach reads.
   * @typedef {'strike'|'spare'|'open'|'miss'} RollKind
   */

  /**
   * What a roll is, given every roll in the game before it: a strike only when it is the first ball on a fresh
   * rack, a spare when it clears the rack an earlier ball left, a miss when it knocks nothing, else open. The
   * fresh-rack question comes from `needsFreshRack`, so a gutter first ball then ten is a spare, and the tenth
   * frame's X, 0, 10 is a strike, a miss and a spare, never two strikes.
   * @param {number[]} rolls pins per roll, in order, including this roll
   * @param {number} index this roll's index in `rolls`
   * @returns {RollKind}
   * @complexity O(rolls^2) because `framesOf` copies the history; at most 21 rolls, so the cost is bounded
   * @example rollKindOf([0, 10], 1) // 'spare'
   */
  const rollKindOf = (rolls, index) => {
    const count = rolls[index];
    if (count === 0) return 'miss';
    if (needsFreshRack(rolls.slice(0, index))) return count === GAME.pins ? 'strike' : 'open';
    // The fresh-rack branch above covers index 0, so the previous roll is the other ball of this frame.
    const previousCount = rolls[index - 1];
    return previousCount + count === GAME.pins ? 'spare' : 'open';
  };

  /**
   * The mark a roll gets on the card: X a strike, / a spare, - nothing, else the count.
   * @param {number[]} rolls the game's rolls, in order
   * @param {number} index which roll of the game
   * @returns {string}
   */
  const markOf = (rolls, index) => {
    const kind = rollKindOf(rolls, index);
    if (kind === 'strike') return 'X';
    if (kind === 'spare') return '/';
    return kind === 'miss' ? '-' : String(rolls[index]);
  };

  /**
   * @typedef {Object} BowlFrame
   * @property {number[]} rolls pins per roll
   * @property {string[]} marks what the card shows per roll
   * @property {?number} total running total at the end of this frame, null until its bonus rolls are known
   */

  /**
   * The scorecard: ten-pin scoring, a strike scores ten plus the next two rolls, a spare ten plus the next one.
   * @param {number[]} rolls pins per roll, in order
   * @returns {{frames: BowlFrame[], total: number}} `total` counts every frame whose score is known
   * @complexity O(rolls)
   * @example scoreCard(Array(12).fill(10)).total // 300
   */
  const scoreCard = (rolls) => {
    const frames = framesOf(rolls);
    let rollIndex = 0;
    let runningTotal = 0;
    const scored = frames.map((frame, frameIndex) => {
      const start = rollIndex;
      rollIndex += frame.length;
      const isTenth = frameIndex === GAME.frames - 1;
      // Frames 1 to 9 take their bonus from the rolls that follow; the tenth's own extra rolls are its bonus.
      const rollsCounted = isTenth || frame[0] + (frame[1] || 0) < GAME.pins ? frame.length : GAME.mostRollsCounted;
      const isComplete = isTenth ? isTenthDone(frame) : frame.length === 2 || frame[0] === GAME.pins;
      const counted = rolls.slice(start, start + rollsCounted);
      const isKnown = isComplete && counted.length === rollsCounted;
      if (isKnown) runningTotal += counted.reduce((sum, count) => sum + count, 0);
      return { rolls: frame, marks: frame.map((_count, index) => markOf(rolls, start + index)), total: isKnown ? runningTotal : null };
    });
    return { frames: scored, total: runningTotal };
  };

  /**
   * What the last roll did, as the page announces and coaches it.
   * @typedef {Object} RecordedRoll
   * @property {number} knocked pins this roll felled from those standing
   * @property {RollKind} kind from `rollKindOf`
   * @property {boolean} wasGood against COACH.goodShare (`isGoodRoll`)
   */

  /**
   * @typedef {Object} BowlGame
   * @property {number[]} rolls pins per roll
   * @property {string[]} standing ids of the pins standing for the next roll
   * @property {number} strikes
   * @property {number} spares
   * @property {?RecordedRoll} lastRoll the roll just recorded, null before the first
   */

  /** @returns {BowlGame} a new game with a full rack */
  const createGame = () => ({ rolls: [], standing: PIN_LAYOUT.map((slot) => slot.id), strikes: 0, spares: 0, lastRoll: null });

  /**
   * Records a roll: its count on the card, a strike or spare tallied, and the rack for the next roll. The new
   * game's `lastRoll` carries what the page needs to announce and coach the roll, so the rules own those facts.
   * @param {BowlGame} game
   * @param {string[]} knocked ids of the pins this roll knocked over
   * @returns {BowlGame} a new game; the input is not changed
   */
  const recordRoll = (game, knocked) => {
    const standingBefore = game.standing;
    const count = knocked.filter((id) => standingBefore.includes(id)).length;
    const rolls = [...game.rolls, count];
    const kind = rollKindOf(rolls, rolls.length - 1);
    const standing = needsFreshRack(rolls) ? PIN_LAYOUT.map((slot) => slot.id) : standingBefore.filter((id) => !knocked.includes(id));
    return {
      rolls,
      standing,
      strikes: game.strikes + (kind === 'strike' ? 1 : 0),
      spares: game.spares + (kind === 'spare' ? 1 : 0),
      lastRoll: { knocked: count, kind, wasGood: isGoodRoll(count, standingBefore.length) },
    };
  };

  // =====================================================================================================================
  // TEAM AND COACHING
  // =====================================================================================================================

  /**
   * The frame the next roll belongs to. A fresh rack starts a new frame; otherwise the roll is the second ball of
   * the frame already begun. The tenth frame keeps every extra roll, so the answer stops there.
   * @param {number[]} rolls pins per roll so far
   * @returns {number} frame index, 0..9
   * @complexity O(rolls)
   * @example currentFrame([]) // 0, the first frame is about to begin
   */
  const currentFrame = (rolls) => {
    const framesBegun = framesOf(rolls).length;
    const frame = needsFreshRack(rolls) ? framesBegun : framesBegun - 1;
    return Math.min(frame, GAME.frames - 1);
  };

  /**
   * The bowler whose turn the next roll is. The team takes one frame each, in roster order, round and round.
   * @param {number[]} rolls pins per roll so far
   * @returns {TeamBowler} the bowler row
   * @complexity O(rolls)
   * @example bowlerFor([]) // TEAM[0], the first frame is theirs
   */
  const bowlerFor = (rolls) => TEAM[currentFrame(rolls) % TEAM.length];

  /**
   * A coach with no good rolls behind it and its hints still on.
   * @returns {{goodInARow: number, isQuiet: boolean}} a fresh coach
   * @complexity O(1)
   */
  const createCoach = () => ({ goodInARow: 0, isQuiet: false });

  /**
   * The coach after one roll. A good roll extends the run; a miss resets the run, but quiet, once earned, stays:
   * the player has already shown they can do it, so the hints do not come back.
   * @param {{goodInARow: number, isQuiet: boolean}} coach the coach before the roll
   * @param {boolean} wasGood did the roll count as good
   * @returns {{goodInARow: number, isQuiet: boolean}} a new coach; the input is not changed
   * @complexity O(1)
   * @example coachAfter(createCoach(), true) // { goodInARow: 1, isQuiet: false }
   */
  const coachAfter = (coach, wasGood) => {
    const goodInARow = wasGood ? coach.goodInARow + 1 : 0;
    return { goodInARow, isQuiet: coach.isQuiet || goodInARow >= COACH.quietAfterGood };
  };

  /**
   * Which control sent a gutter ball off the boards: the one with the most units of blame, where a control's
   * units are its throw value as a share of the value that earns one unit, so a full swipe and a full hook
   * compare fairly.
   * @param {BowlThrow} thrown
   * @returns {string} a gutter cue id from GUTTER_CAUSES
   * @complexity O(GUTTER_CAUSES)
   */
  const gutterCueOf = (thrown) =>
    GUTTER_CAUSES.reduce(
      (worst, cause) => {
        const share = Math.abs(thrown[cause.control]) / cause.limit;
        return share > worst.share ? { id: cause.id, share } : worst;
      },
      { id: GUTTER_CAUSES[0].id, share: -Infinity }
    ).id;

  /**
   * Picks one coaching cue for a roll, cheapest cause first: a gutter (split by whether the line, the stance or
   * the hook caused it), then too little power, then a roll good enough that nothing needs saying, then where
   * the ball crossed the head pin, then a straight ball on a full rack. The order is the point: the first cause
   * that applies is the one the player can act on.
   * @param {{thrown: BowlThrow, isGutter: boolean, knocked: number, standingBefore: number, arrivalX: ?number}} roll
   *   `thrown` is the throw, `knocked` and `standingBefore` are pin counts, `arrivalX` is metres or null
   * @returns {?string} a COACH_CUES id, or null for no hint
   * @complexity O(1)
   * @example adviceFor({ thrown: { power: 0.2, angle: 0, curve: 0, stance: 0 }, isGutter: false, knocked: 3, standingBefore: 10, arrivalX: 0 }) // 'weak'
   */
  const adviceFor = ({ thrown, isGutter, knocked, standingBefore, arrivalX }) => {
    if (isGutter) return gutterCueOf(thrown);
    // A cleared rack (a strike or a spare) is never told to do better: praise and advice would say opposite things.
    if (knocked === standingBefore) return null;
    if (thrown.power < COACH.weakPower) return 'weak';
    if (isGoodRoll(knocked, standingBefore)) return null;
    if (arrivalX !== null && arrivalX < COACH.wideLeftX) return 'wideLeft';
    if (arrivalX !== null && arrivalX > COACH.wideRightX) return 'wideRight';
    if (thrown.curve === 0 && standingBefore === GAME.pins) return 'tryHook';
    return null;
  };

  /**
   * The words for a cue id, for the way the roll was made.
   * @param {string} id a COACH_CUES id
   * @param {{madeWith?: RollInput}} [made] how the roll was made (default a swipe)
   * @returns {string} the cue's text
   * @throws {Error} when the id or `madeWith` is unknown, naming it and listing the known ones
   * @complexity O(COACH_CUES)
   * @example cueText('weak') // 'Swipe faster for more pace'
   */
  const cueText = (id, { madeWith = 'swipe' } = {}) => {
    if (!ROLL_INPUTS.includes(madeWith)) throw new Error(`Unknown way to make a roll "${madeWith}". Known: ${ROLL_INPUTS.join(', ')}.`);
    const cue = COACH_CUES.find((row) => row.id === id);
    if (!cue) throw new Error(`Unknown coaching cue "${id}". Known cues: ${COACH_CUES.map((row) => row.id).join(', ')}.`);
    return (cue.byInput && cue.byInput[madeWith]) || cue.text;
  };

  // =====================================================================================================================
  // PERSISTENT MODELS (shared by the page and the headless model)
  // =====================================================================================================================

  /**
   * Builds the player's persistent state.
   * @param {Object} [save] ctx.save in the page; omit for an in-memory player (tests and simulation)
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
   * The build as a roll reads it.
   * @param {ReturnType<typeof createModels>} models
   * @returns {BowlStats}
   */
  const readStats = ({ stats }) => ({ hookPower: stats.get('hookPower'), armPower: stats.get('armPower'), aimFinesse: stats.get('aimFinesse') });

  /**
   * The balls the player owns.
   * @param {ReturnType<typeof createModels>} models
   * @returns {typeof BALLS}
   */
  const ownedBalls = ({ upgrades }) => BALLS.filter((ball) => ball.cost === 0 || upgrades.level(ball.id) > 0);

  /**
   * The oil patterns the player has opened.
   * @param {ReturnType<typeof createModels>} models
   * @returns {typeof OIL_PATTERNS}
   */
  const openPatterns = ({ profile }) => OIL_PATTERNS.filter((pattern) => !pattern.unlock || profile.isUnlocked(pattern.unlock));

  /**
   * Coins for a finished game on a pattern.
   * @param {number} total the game's score
   * @param {typeof OIL_PATTERNS[number]} pattern
   * @returns {number} whole coins
   */
  const payoutOf = (total, pattern) => Math.round(total * pattern.payout);

  /**
   * Banks a finished game: coins to the wallet, strikes and spares to the lifetime record.
   * @param {ReturnType<typeof createModels>} models
   * @param {BowlGame} game
   * @param {typeof OIL_PATTERNS[number]} pattern
   * @returns {number} the coins paid
   */
  const settleGame = ({ wallet, profile }, game, pattern) => {
    const total = scoreCard(game.rolls).total;
    const coins = payoutOf(total, pattern);
    wallet.add(coins);
    profile.count('strikes', game.strikes);
    profile.count('spares', game.spares);
    profile.count('games', 1);
    profile.best('bestGame', total);
    profile.endRun({ score: total, pattern: pattern.id });
    return coins;
  };

  // =====================================================================================================================
  // HEADLESS MODEL (what `make sim GAME=bowl` plays for hours; no THREE, no DOM)
  // =====================================================================================================================

  /** Stances and lines the stand-in player tries when it looks for its strike line: a coarse search, cached. */
  const POCKET_SEARCH = Object.freeze({ stances: [-1, -0.75, -0.5, -0.25, 0, 0.25], angles: [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3] });
  const pocketCache = new Map();

  /**
   * The stand-in player's strike line for a ball, a pattern and a build: of a coarse grid of stances and lines
   * with a fixed power and curl, the one that knocks the most pins of a full rack (ties: the first found).
   * @param {typeof BALLS[number]} ball
   * @param {typeof OIL_PATTERNS[number]} pattern
   * @param {BowlStats} stats
   * @returns {BowlThrow}
   * @complexity O(stances x angles) rolls the first time for a key, O(1) after
   */
  const pocketThrow = (ball, pattern, stats) => {
    const key = [ball.id, pattern.id, stats.hookPower, stats.armPower, stats.aimFinesse].join('|');
    if (pocketCache.has(key)) return pocketCache.get(key);
    const candidates = POCKET_SEARCH.stances.flatMap((stance) => POCKET_SEARCH.angles.map((angle) => ({ power: BOT.pocketPower, angle, curve: BOT.pocketCurve, stance })));
    const scoreOf = (thrown) => playRoll(createRoll({ launch: launchOf(thrown, ball, stats), pattern })).length;
    const best = candidates.reduce((winner, thrown) => {
      const pins = scoreOf(thrown);
      return pins > winner.pins ? { thrown, pins } : winner;
    }, { thrown: candidates[0], pins: -1 }).thrown;
    pocketCache.set(key, best);
    return best;
  };

  /**
   * The stand-in player's spare throw: straight (no curl) at the middle of the pins still standing, from the
   * centre, at the pocket power. Aim is solved backwards through `launchOf`'s scaling.
   * @param {string[]} standing
   * @param {BowlStats} stats
   * @returns {BowlThrow}
   */
  const spareThrow = (standing, stats) => {
    const spots = PIN_LAYOUT.filter((slot) => standing.includes(slot.id)).map(pinSpot);
    const targetX = spots.reduce((sum, spot) => sum + spot.x, 0) / Math.max(1, spots.length);
    const laneAngle = Math.atan2(targetX, LANE.length);
    return { power: BOT.pocketPower, angle: laneAngle / (AIM.laneRadiansPerScreenRadian * stats.aimFinesse), curve: 0, stance: 0 };
  };

  /** A throw with the stand-in player's scatter added. */
  const scattered = (thrown, random) => {
    const spread = (amount) => (random() * 2 - 1) * amount;
    return { power: clamp(thrown.power + spread(BOT.scatter.power), 0, 1), angle: thrown.angle + spread(BOT.scatter.angle), curve: clamp(thrown.curve + spread(BOT.scatter.curve), -1, 1), stance: thrown.stance };
  };

  /**
   * Plays a whole game as the stand-in player.
   * @param {{ball: typeof BALLS[number], pattern: typeof OIL_PATTERNS[number], stats: BowlStats}} build
   * @param {function(): number} random returns a number in [0, 1)
   * @returns {BowlGame} the finished game
   * @complexity O(rolls x steps x discs^2), at most 21 rolls
   */
  const simulateGame = ({ ball, pattern, stats }, random) => {
    const pocket = pocketThrow(ball, pattern, stats);
    let game = createGame();
    while (!isGameOver(game.rolls)) {
      const intended = game.standing.length === PIN_COUNT ? pocket : spareThrow(game.standing, stats);
      const roll = createRoll({ launch: launchOf(scattered(intended, random), ball, stats), pattern, standing: game.standing });
      game = recordRoll(game, playRoll(roll));
    }
    return game;
  };

  /**
   * The open pattern that pays the most coins per point; ties keep the earlier row.
   * @param {typeof OIL_PATTERNS} patterns at least one open pattern
   * @returns {typeof OIL_PATTERNS[number]}
   */
  const bestPayingPattern = (patterns) => patterns.reduce((best, pattern) => (pattern.payout > best.payout ? pattern : best));

  /**
   * The owned ball with the most hook (m/s^2 of sideways acceleration); ties keep the earlier row.
   * @param {typeof BALLS} balls at least one owned ball
   * @returns {typeof BALLS[number]}
   */
  const hookiestBall = (balls) => balls.reduce((best, ball) => (ball.hook > best.hook ? ball : best));

  /** The standard progression interface that tools/sim.js drives (see games/README.md "Headless model"). */
  const PROGRESSION = {
    createState: () => createModels(),
    actions: ({ upgrades }) => [
      { id: 'game', kind: 'play', label: 'Bowl a game' },
      ...UPGRADES.filter((row) => !upgrades.maxed(row.id)).map((row) => ({ id: row.id, kind: 'buy', label: row.name, cost: upgrades.cost(row.id), affordable: upgrades.canBuy(row.id) })),
    ],
    apply(models, action, random) {
      if (action.kind === 'buy') {
        models.upgrades.buy(action.id);
        return { seconds: BOT.shopSeconds };
      }
      // The stand-in plays its best-paying open pattern with its hookiest owned ball.
      const pattern = bestPayingPattern(openPatterns(models));
      const ball = hookiestBall(ownedBalls(models));
      const game = simulateGame({ ball, pattern, stats: readStats(models) }, random);
      settleGame(models, game, pattern);
      return { seconds: game.rolls.length * BOT.secondsPerRoll + BOT.betweenGamesSeconds, unlocked: models.newUnlocks.splice(0) };
    },
    summary: ({ wallet, upgrades, profile }) => ({
      currency: wallet.get(),
      owned: UPGRADES.reduce((sum, row) => sum + upgrades.level(row.id), 0) + profile.unlocked().length,
      remaining: UPGRADES.reduce((sum, row) => sum + (row.max - upgrades.level(row.id)), 0) + ACHIEVEMENTS.filter((row) => !profile.isUnlocked(row.unlocks)).length,
    }),
  };

  window.BOWL_RULES = {
    LANE,
    BALL,
    PIN,
    PIN_LAYOUT,
    PIN_COUNT,
    OIL_PATTERNS,
    BALLS,
    AIM,
    ROLL,
    GAME,
    BASE_STATS,
    UPGRADES,
    ACHIEVEMENTS,
    BOT,
    TEAM,
    COACH,
    COACH_CUES,
    ROLL_INPUTS,
    currentFrame,
    bowlerFor,
    adviceFor,
    createCoach,
    coachAfter,
    cueText,
    PIT_Z,
    pinSpot,
    surfaceOf,
    launchOf,
    createRoll,
    stepRoll,
    isRollOver,
    playRoll,
    framesOf,
    isGameOver,
    needsFreshRack,
    rollKindOf,
    scoreCard,
    createGame,
    recordRoll,
    createModels,
    readStats,
    ownedBalls,
    openPatterns,
    payoutOf,
    settleGame,
    pocketThrow,
    spareThrow,
    simulateGame,
    bestPayingPattern,
    hookiestBall,
    PROGRESSION,
  };
})();
