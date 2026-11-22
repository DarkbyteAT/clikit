/**
 * Kit cast: a seeded throw of rigid pieces into a tray, recorded as motion of a fixed length, and the labels a page
 * draws so that what the pieces show is what was decided elsewhere. The motion never knows that decision: a cast
 * is thrown from a seed alone, and Kit.cast.landed afterwards only turns the labels of pieces that have already come
 * to rest, by a rotation of each piece as made.
 *
 * Owns:  Kit.cast.PIECES (the dice shapes and how they are numbered), GROUPS (a d100 is two pieces), LENGTHS (how
 *        long a cast lasts and how it is thrown), QUALITIES (steps and frames a second), LIMITS, and cost, begin,
 *        advance, result, run and landed.
 * Does not own: the dice rules of any game (keep the highest, totals, advantage: Kit.dice), the shapes (Kit.solid),
 *        contact and rest (Kit.rigid), recorded motion (Kit.take), drawing, sound, a page or a frame loop.
 *
 * Pure (no DOM, THREE or CANNON): runs in node, a worker or a page. Code on the simulation path uses only + - * / and
 * Math.sqrt, abs, min, max, floor and imul, so the same input gives the same bytes in every engine, however the
 * work is sliced between calls of advance. Positions are in tray units (see CastInput), times in milliseconds.
 *
 * Who may know what: the motion is made from seed, pieces, tray, length and quality, and every other key is refused
 * by name. A retry is decided by whether every piece is flat, still and inside the tray, never by which face shows.
 *
 * @layer compositions
 * @needs core rng solid rigid take
 */
(() => {
  // ---- the input -----------------------------------------------------------------------------------------------

  /** The keys of a cast input. Nothing else is accepted: a result is never an input. */
  const INPUT_KEYS = Object.freeze(['seed', 'pieces', 'tray', 'length', 'quality']);
  /** The keys of the tray in an input. */
  const TRAY_KEYS = Object.freeze(['depth', 'pieceSize']);
  /** Largest seed: seeds are unsigned 32-bit, the size of the generator's state. */
  const MOST_SEED = 4294967295;
  /** The length and the quality an input gets when it names none. */
  const DEFAULT_LENGTH = 'full';
  const DEFAULT_QUALITY = 'full';
  /**
   * Circumradius of the standard piece in tray units when the tray does not say: a d20 about a tenth of the tray's
   * width across, so six pieces fit a phone-sized tray with room to tumble and a numeral on a face is legible.
   */
  const DEFAULT_PIECE_SIZE = 0.05;
  /** Width of the tray in tray units, by definition: depth is given as a multiple of it. */
  const TRAY_WIDTH = 1;

  // ---- the world ---------------------------------------------------------------------------------------------

  /** Gravity in metres a second squared. */
  const GRAVITY_METRES = 9.8;
  /**
   * The width in metres that one tray width stands for: a table tray a hand can reach across. Pieces then fall and
   * bounce at the pace a person has seen dice move, whatever the size of the screen.
   */
  const TRAY_WIDTH_METRES = 0.3;
  /** Gravity in tray units a second squared. */
  const GRAVITY = GRAVITY_METRES / TRAY_WIDTH_METRES;
  /** Resin dice: the share of its speed a piece keeps in a bounce (0 to 1) and how hard it grips (0 for ice), before the surface's own. */
  const PIECE_SURFACE = Object.freeze({ restitution: 0.6, friction: 0.5 });
  /**
   * A smooth lacquered floor: a lively bounce so a throw tumbles several times, and little grip, so a piece pushed against
   * a wall slips down to lie flat instead of resting cocked against it (a grippier floor measured 1.2 attempts a cast
   * for six pieces against 1.02 here). Kit.rigid combines two surfaces by the square root of their product.
   */
  const FLOOR_SURFACE = Object.freeze({ restitution: 0.6, friction: 0.1 });
  /** A hard rim without grip: it sends a piece back across the tray, so a throw keeps moving after it hits a wall, and lets it slide down. */
  const WALL_SURFACE = Object.freeze({ restitution: 0.6, friction: 0 });
  /** The lid, a safeguard only a stray throw reaches: it takes a piece's speed away rather than sending it back down. */
  const LID_SURFACE = Object.freeze({ restitution: 0.1, friction: 0.1 });
  /** How far above the highest start the lid is, in tray widths: clear of any bounce a piece can make from there. */
  const LID_CLEARANCE = 0.3;
  /** Mass of every piece, in the units Kit.rigid uses: the dice of a set weigh about the same, however many faces they have, and equal masses keep a hit between a d4 and a d20 mild. */
  const PIECE_MASS = 1;

  /** The directions a face is read along at rest. */
  const READ_DIRECTION = Object.freeze({ up: Object.freeze([0, 1, 0]), down: Object.freeze([0, -1, 0]) });
  /** The quaternion of no turn. */
  const NO_TURN = Object.freeze([0, 0, 0, 1]);

  // ---- the launch ---------------------------------------------------------------------------------------------

  /** Room kept between a piece's bounding sphere and a wall at the start, as a share of its radius. */
  const WALL_CLEARANCE_SHARE = 0.05;
  /**
   * Distance between start slots, in radii of the largest piece: past 2 so that no two pieces overlap at the start
   * whatever their turn, with room over for a jitter that keeps the throw from looking like a grid.
   */
  const SLOT_SPACING_RADII = 3;
  /** How much of that room a piece may use to start off the middle of its slot (0 to 1). */
  const SLOT_JITTER_SHARE = 0.9;
  /** Most of the tray's length along the throw that the start slots may take: the rest is where the pieces go. */
  const HAND_MOST_SHARE = 0.4;
  /** A point drawn in a cube is used as a direction only when it is farther than this from the centre, squared: nearer is mostly rounding. */
  const LEAST_DIRECTION_SQUARED = 1e-4;
  /** Numbers in a direction in space. */
  const DIRECTION_DIMENSIONS = 3;
  /** Numbers in a quaternion. A turn drawn evenly is as likely to be any other, so the start favours no face. */
  const TURN_DIMENSIONS = 4;

  /**
   * @typedef {Object} Launch  how one length of throw is started; each range is [low, high], drawn evenly
   * @property {number[]} height  start height of a piece's centre above its lowest possible, in standard piece sizes
   * @property {number[]} forwardSpeed  speed along the throw, in tray widths a second for a square tray, more for a longer one (see Plan.speedScale)
   * @property {number} sideShare  largest speed across the throw, as a share of the forward speed
   * @property {number[]} liftSpeed  upward speed, in tray widths a second
   * @property {number[]} spinRate  turning speed about a random axis, in radians a second
   */
  /**
   * @typedef {Object} Length  one row of Kit.cast.LENGTHS
   * @property {number} ms  how long the take is, in milliseconds, fixed by the input alone
   * @property {Launch} launch
   */
  /**
   * How long a cast lasts and how it is thrown. A throw that has not come to rest flat by ms is thrown again from the
   * next attempt, so ms is set past the time most throws take to rest. Measured over 2000 seeded casts of one to
   * twelve pieces in trays 0.6, 1 and 2.16 deep: full rested by 0.77 s (half of them), 1.17 s (99 in 100) and 1.35 s
   * (the longest), and took 1.02 attempts a cast; quick rested by 0.63 s, 0.95 s and 1.18 s, in 1.04 attempts.
   *
   * The launch is a hand throw at the end of the tray where x or z is 0: fast, high and spinning for full, which
   * makes pieces cross the tray, hit a wall, and turn four times on average; slower and lower for quick, two to three
   * turns. Speeds are those of a hand over a tray 0.3 m wide (full 0.9 to 2.1 m/s, quick 0.6 to 1.5), spins 6 to 14
   * turns a second for full, and the ranges are wide enough that pieces of one throw stop at different distances
   * and do not pile in one place. They are not wider because the faster two pieces meet, the deeper they overlap in
   * the step of the hit: a launch from 2.5 to 8 widths a second with sideways speed of 0.7 of that, and masses by
   * volume, overlapped two pieces by up to 0.07 of a radius in 4 of 10000 casts, past the 0.05 Kit.rigid promises.
   * @type {Readonly<Object<string, Length>>}
   */
  const LENGTHS = Object.freeze({
    full: Object.freeze({
      ms: 1800,
      launch: Object.freeze({
        height: Object.freeze([3, 8]),
        forwardSpeed: Object.freeze([3, 7]),
        sideShare: 0.5,
        liftSpeed: Object.freeze([0, 2]),
        spinRate: Object.freeze([40, 90]),
      }),
    }),
    quick: Object.freeze({
      ms: 1200,
      launch: Object.freeze({
        height: Object.freeze([2, 5]),
        forwardSpeed: Object.freeze([2, 5]),
        sideShare: 0.5,
        liftSpeed: Object.freeze([0, 1]),
        spinRate: Object.freeze([25, 55]),
      }),
    }),
  });

  /**
   * @typedef {Object} Quality  one row of Kit.cast.QUALITIES
   * @property {number} stepsPerSecond  simulation steps in a second of the cast
   * @property {number} framesPerSecond  poses recorded in a second of the cast
   */
  /**
   * What a cast costs against how smooth it plays. Frames divide the steps evenly, so every frame is a state the
   * simulation reached and never one between two steps.
   * @type {Readonly<Object<string, Quality>>}
   */
  const QUALITIES = Object.freeze({
    full: Object.freeze({ stepsPerSecond: 240, framesPerSecond: 60 }),
    low: Object.freeze({ stepsPerSecond: 120, framesPerSecond: 30 }),
  });

  /**
   * Limits of a cast. MOST_PIECES is what begin accepts. At the standard piece size, 16 pieces took 1.2 to 1.4 attempts
   * a cast in a square tray and 1.2 to 2.4 in a strip 0.6 deep (full and quick); 24 pieces took 1.35 in a square tray at
   * full length, and 16 of 60 quick casts in the strip never came to rest; 40 took 2.3 at full length in a square tray,
   * and 45 of 60 quick casts there never came to rest. Pieces pile on each other, and a piece cocked on another is not
   * flat. BUDGET_PIECES is what a phone throws inside a frame budget (cost says which side of it a call is on): 12 pieces
   * took about 11 ms for a first attempt on a laptop. MOST_ATTEMPTS ends a throw that never comes to rest, loudly.
   */
  const LIMITS = Object.freeze({ MOST_PIECES: 16, BUDGET_PIECES: 12, MOST_ATTEMPTS: 20 });

  // ---- the retry rule -----------------------------------------------------------------------------------------

  /**
   * The cosine of the largest lean from the vertical, 0.4 degrees, at which a face read at rest is flat: inside the
   * 0.5 degrees a page can tell from flat, so a cast that passes is flat to the eye.
   */
  const FLAT_COSINE = 0.99997563;
  /** Added to the attempt number to make that attempt's seed: odd and far from 1, so the attempts of one seed do not repeat another's. */
  const ATTEMPT_SEED_STRIDE = 2246822507;
  /** More steps than any call can ask for: what run asks of advance. */
  const NO_LIMIT = Number.MAX_SAFE_INTEGER;
  /** Milliseconds in a second. */
  const MS_PER_SECOND = 1000;

  // ---- the pieces ---------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} Recipe  how a piece is made, before its faces are numbered
   * @property {string} solid  a key of Kit.solid.SHAPES
   * @property {number} first  the least number on a face
   * @property {number} step  the gap between numbers
   * @property {boolean} paired  whether opposite faces add up to the least number plus the greatest
   * @property {'up'|'down'} reads  which face is read at rest
   * @property {number} size  circumradius as a fraction of the standard piece size
   */
  /**
   * The dice as recipes. Sizes give the pieces about the same look as each other, a little more room for numerals
   * where there are more faces. A d4 is read from the face it rests on, and has no opposite pair to number.
   * @type {Readonly<Object<string, Recipe>>}
   */
  const RECIPES = Object.freeze({
    d4: { solid: 'tetrahedron', first: 1, step: 1, paired: false, reads: 'down', size: 1 },
    d6: { solid: 'cube', first: 1, step: 1, paired: true, reads: 'up', size: 0.9 },
    d8: { solid: 'octahedron', first: 1, step: 1, paired: true, reads: 'up', size: 0.95 },
    d10: { solid: 'trapezohedron', first: 0, step: 1, paired: true, reads: 'up', size: 0.95 },
    d10tens: { solid: 'trapezohedron', first: 0, step: 10, paired: true, reads: 'up', size: 0.95 },
    d12: { solid: 'dodecahedron', first: 1, step: 1, paired: true, reads: 'up', size: 1 },
    d20: { solid: 'icosahedron', first: 1, step: 1, paired: true, reads: 'up', size: 1.05 },
  });

  /**
   * The face opposite another: the one whose normal points most against it.
   * @param {Object} solid  a Kit.solid Solid
   * @param {number} face
   * @returns {number} a face index
   */
  function oppositeFace(solid, face) {
    const against = solid.normals[face].map((part) => -part);
    return Kit.solid.faceAlong(solid, NO_TURN, against);
  }

  /**
   * Numbers the faces of a solid by a rule, so that no layout is typed by hand. Going through the faces in order,
   * each face not yet numbered takes the least number left and, when the numbers are paired, its opposite takes the
   * greatest left. Opposite faces then add up to the least number plus the greatest (7 on a d6, 21 on a d20).
   * @param {Object} solid  a Kit.solid Solid, centrally symmetric when paired
   * @param {Recipe} recipe
   * @returns {number[]} face index -> the number on that face, frozen
   * @throws {Error} when paired and a face has no single opposite
   */
  function numberFaces(solid, recipe) {
    const faceCount = solid.faces.length;
    const numbers = Array.from({ length: faceCount }, (unused, index) => recipe.first + index * recipe.step);
    const labels = new Array(faceCount).fill(null);
    let leastTaken = 0;
    for (let face = 0; face < faceCount; face++) {
      if (labels[face] !== null) continue;
      labels[face] = numbers[leastTaken];
      if (recipe.paired) {
        const opposite = oppositeFace(solid, face);
        if (opposite === face || labels[opposite] !== null) throw new Error('Kit.cast: face ' + face + ' of ' + recipe.solid + ' has no single opposite; fix: pair only centrally symmetric solids');
        labels[opposite] = numbers[faceCount - 1 - leastTaken];
      }
      leastTaken++;
    }
    return Object.freeze(labels);
  }

  /**
   * @typedef {Object} Piece  one row of Kit.cast.PIECES
   * @property {string} solid  a key of Kit.solid.SHAPES
   * @property {number[]} labels  face index -> the number on that face, as made
   * @property {'up'|'down'} reads  which face is read at rest: the one pointing up, or (d4) the one it rests on
   * @property {number} size  circumradius as a fraction of the standard piece size
   */
  /**
   * The pieces a throw is made of: d4, d6, d8, d10 (0 to 9), d10tens (0, 10 to 90), d12 and d20, opposite faces
   * adding up to the usual total. Frozen: landing makes new lists and never changes a row.
   * @type {Readonly<Object<string, Piece>>}
   */
  const PIECES = Object.freeze(
    Object.fromEntries(
      Object.entries(RECIPES).map(([id, recipe]) => [id, Object.freeze({ solid: recipe.solid, labels: numberFaces(Kit.solid.SHAPES[recipe.solid], recipe), reads: recipe.reads, size: recipe.size })])
    )
  );

  /** The percentile roll that is read as 0 and 0. */
  const PERCENTILE_TOP = 100;
  /** The d10tens shows 0, 10, 20 to 90. */
  const TENS_STEP = 10;

  /**
   * @typedef {Object} Group  pieces thrown together to make one value
   * @property {string[]} pieces  keys of PIECES, in the order thrown
   * @property {function(number): number[]} split  a value to the number each piece must show
   */
  /**
   * Groups of pieces. d100 is a tens piece and a units piece, and 100 is shown as 0 and 0.
   * @type {Readonly<Object<string, Group>>}
   */
  const GROUPS = Object.freeze({
    d100: Object.freeze({
      pieces: Object.freeze(['d10tens', 'd10']),
      /**
       * @param {number} value  1 to 100
       * @returns {number[]} [tens, units]
       * @throws {Error} for anything else
       * @example Kit.cast.GROUPS.d100.split(42)   // [40, 2]
       */
      split(value) {
        if (!Number.isInteger(value) || value < 1 || value > PERCENTILE_TOP) {
          throw new Error('Kit.cast.GROUPS.d100.split: ' + value + ' is not a whole number from 1 to ' + PERCENTILE_TOP + '; fix: pass the percentile roll');
        }
        const digits = value % PERCENTILE_TOP;
        const tens = Math.floor(digits / TENS_STEP) * TENS_STEP;
        return [tens, digits - tens];
      },
    }),
  });

  // ---- plan and validation ------------------------------------------------------------------------------------

  /**
   * @param {string} where  the function asked, such as 'Kit.cast.begin'
   * @param {string} cause
   * @param {string} fix
   * @returns {Error} naming all three, as every refusal of this file does
   */
  const refusal = (where, cause, fix) => new Error(where + ': ' + cause + '; fix: ' + fix);

  /** @param {*} value @returns {boolean} whether it is a finite number above 0 */
  const isPositive = (value) => Number.isFinite(value) && value > 0;

  /**
   * The pieces a list of keys stands for, with groups opened, in the order thrown.
   * @param {string} where
   * @param {*} keys
   * @returns {string[]} keys of PIECES
   * @throws {Error} for something that is not a list, an empty list, an unknown key, or more than LIMITS.MOST_PIECES once opened
   */
  function expandPieces(where, keys) {
    if (!Array.isArray(keys) || keys.length === 0) throw refusal(where, 'pieces is not a list of at least one key', 'pass keys of Kit.cast.PIECES or GROUPS, such as ["d20", "d100"]');
    const ids = keys.flatMap((key) => {
      if (typeof key === 'string' && Object.hasOwn(PIECES, key)) return [key];
      if (typeof key === 'string' && Object.hasOwn(GROUPS, key)) return GROUPS[key].pieces;
      throw refusal(where, 'there is no piece "' + key + '"', 'use one of ' + [...Object.keys(PIECES), ...Object.keys(GROUPS)].join(', '));
    });
    if (ids.length > LIMITS.MOST_PIECES) throw refusal(where, ids.length + ' pieces is over the most a cast throws, ' + LIMITS.MOST_PIECES, 'throw fewer pieces, or throw twice');
    return ids;
  }

  /**
   * Refuses a key that is not allowed, naming it.
   * @param {string} where
   * @param {Object} given
   * @param {string[]} allowed
   * @param {string} place  what the object is, for the error
   * @throws {Error}
   */
  function refuseUnknownKeys(where, given, allowed, place) {
    const unknown = Object.keys(given).find((key) => !allowed.includes(key));
    if (unknown === undefined) return;
    const why =
      place === 'the input' ? 'a result is never an input: the motion is made from the seed alone, and Kit.cast.landed turns labels afterwards' : 'only ' + allowed.join(' and ') + ' belong there';
    throw refusal(where, 'unknown key "' + unknown + '" in ' + place + ' (' + why + ')', 'use only ' + allowed.join(', '));
  }

  /**
   * @param {string} where
   * @param {*} tray
   * @returns {{depth: number, pieceSize: number}}
   * @throws {Error} for a tray that is not an object, has another key, or a depth or piece size that is not above 0
   */
  function readTray(where, tray) {
    if (!tray || typeof tray !== 'object') throw refusal(where, 'tray is not an object', "pass { depth, pieceSize? }, depth being the tray's depth over its width");
    refuseUnknownKeys(where, tray, TRAY_KEYS, 'the tray');
    const { depth, pieceSize = DEFAULT_PIECE_SIZE } = tray;
    if (!isPositive(depth)) throw refusal(where, 'tray depth ' + depth + ' is not a number above 0', 'pass depth over width: 1 for a square tray, 2 for one twice as deep as wide');
    if (!isPositive(pieceSize)) throw refusal(where, 'tray pieceSize ' + pieceSize + ' is not a number above 0', "pass the standard piece's circumradius in tray units, such as " + DEFAULT_PIECE_SIZE);
    return { depth, pieceSize };
  }

  /**
   * @param {string} where
   * @param {string} name  'length' or 'quality'
   * @param {*} given  what the input says, or undefined
   * @param {Object} table  LENGTHS or QUALITIES
   * @param {string} fallback  the key used when none is given
   * @returns {string} a key of the table
   * @throws {Error} for a key the table does not have
   */
  function readRowKey(where, name, given, table, fallback) {
    const key = given === undefined ? fallback : given;
    if (typeof key !== 'string' || !Object.hasOwn(table, key)) throw refusal(where, name + ' "' + key + '" is not known', 'use one of ' + Object.keys(table).join(', '));
    return key;
  }

  /**
   * @typedef {Object} Layout  the slots pieces start in: a grid at the end of the tray where the throw starts, rows
   *   along the throw and columns across it, and a further layer above when one layer cannot hold them all
   * @property {number} spacing  distance between slot centres, tray units
   * @property {number} margin  distance of the first slot's centre from the walls, tray units
   * @property {number} jitter  farthest a piece starts from the middle of its slot, tray units
   * @property {number} columns  slots across the throw
   * @property {number} rows  slots along it
   * @property {number} layers  layers of slots
   * @property {number} layerStride  height between layers, tray units
   */

  /**
   * How many groups of a size hold a count: the division rounded up, by floor, which is exact on every engine.
   * @param {number} count
   * @param {number} groupSize  1 or more
   * @returns {number}
   */
  const groupsNeeded = (count, groupSize) => Math.floor((count + groupSize - 1) / groupSize);

  /**
   * Works out where the pieces start. A tray too small to hold one slot is refused here, so that cost, begin and run refuse it alike.
   * @param {string} where
   * @param {number} pieceCount
   * @param {number} largestRadius  tray units
   * @param {number} pieceSize  the standard piece's circumradius, tray units
   * @param {Launch} launch
   * @param {number} alongLength  the tray's length along the throw
   * @param {number} acrossLength  and across it
   * @returns {Layout}
   * @throws {Error} when not one slot fits
   */
  function layoutOf(where, pieceCount, largestRadius, pieceSize, launch, alongLength, acrossLength) {
    const spacing = largestRadius * SLOT_SPACING_RADII;
    const jitter = (SLOT_JITTER_SHARE * (spacing - 2 * largestRadius)) / 2;
    const margin = largestRadius * (1 + WALL_CLEARANCE_SHARE) + jitter;
    const columns = Math.floor((acrossLength - 2 * margin) / spacing) + 1;
    const mostRows = Math.floor((HAND_MOST_SHARE * alongLength - margin) / spacing) + 1;
    if (columns < 1 || mostRows < 1)
      throw refusal(where, 'a tray this size holds no piece of this size at the start', 'make pieceSize smaller or the tray larger (depth over width, and pieceSize in tray units)');
    const rows = Math.min(mostRows, groupsNeeded(pieceCount, columns));
    const layers = groupsNeeded(pieceCount, columns * rows);
    // A layer sits a spacing above the one under it plus the whole spread of start heights, so no piece of one
    // layer can start inside a piece of the next whatever heights they draw.
    const layerStride = spacing + pieceSize * (launch.height[1] - launch.height[0]);
    return { spacing, margin, jitter, columns, rows, layers, layerStride };
  }

  /**
   * @typedef {Object} Plan  everything that fixes a cast, read once from an input that has been checked
   * @property {number} seed
   * @property {{id: string, solid: string, shape: Object, size: number, mass: number, reads: string}[]} pieces  groups opened
   * @property {number} pieceSize  the standard piece's circumradius, tray units
   * @property {number} largestRadius  of the pieces, tray units
   * @property {number} depth  of the tray over its width
   * @property {number} alongLength  the tray's length along the throw
   * @property {boolean} alongZ  whether the throw runs along z (a tray deeper than wide) and not along x
   * @property {number} speedScale  what the launch speeds are multiplied by for the length of tray to cross
   * @property {Launch} launch
   * @property {Layout} layout
   * @property {number} lidHeight  tray units
   * @property {number} steps  in one attempt
   * @property {number} stepsPerFrame
   * @property {number} stepSeconds
   * @property {number} stepMs  milliseconds between simulation steps
   * @property {number} frameMs  milliseconds between recorded frames
   */

  /**
   * @param {Length} lengthRow
   * @param {Quality} quality
   * @returns {{steps: number, stepsPerFrame: number}} the schedule of one attempt
   * @throws {Error} when the rows do not make whole frames of whole steps: a fault of the tables, found as the file loads
   */
  function scheduleOf(lengthRow, quality) {
    const steps = (lengthRow.ms * quality.stepsPerSecond) / MS_PER_SECOND;
    const frames = (lengthRow.ms * quality.framesPerSecond) / MS_PER_SECOND;
    const stepsPerFrame = quality.stepsPerSecond / quality.framesPerSecond;
    if (!Number.isInteger(steps) || !Number.isInteger(frames) || !Number.isInteger(stepsPerFrame)) {
      throw new Error(
        `Kit.cast: ${lengthRow.ms} ms at ${quality.stepsPerSecond} steps and ${quality.framesPerSecond} frames a second is not whole frames of whole steps; fix: change ms or the rates in LENGTHS and QUALITIES`
      );
    }
    return { steps, stepsPerFrame };
  }

  // Every pairing of a length with a quality is checked as the file loads, so no input can meet a fractional frame.
  Object.values(LENGTHS).forEach((lengthRow) => Object.values(QUALITIES).forEach((quality) => scheduleOf(lengthRow, quality)));

  /**
   * One piece of the throw, with what the simulation needs of it.
   * @param {string} id  a key of PIECES
   * @param {number} pieceSize  the standard piece's circumradius, tray units
   * @returns {{id: string, solid: string, shape: Object, size: number, mass: number, reads: string}}
   */
  function planPiece(id, pieceSize) {
    const row = PIECES[id];
    const shape = Kit.solid.SHAPES[row.solid];
    return { id, solid: row.solid, shape, size: pieceSize * row.size, mass: PIECE_MASS, reads: row.reads };
  }

  /**
   * Reads and checks an input, and works out everything that fixes the cast.
   * @param {string} where  the function asked, for errors
   * @param {*} input
   * @returns {Plan}
   * @throws {Error} naming the function, the cause and the fix
   * @complexity O(pieces) time and space
   */
  function planOf(where, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw refusal(where, 'the input is not an object', 'pass { seed, pieces, tray, length?, quality? }');
    refuseUnknownKeys(where, input, INPUT_KEYS, 'the input');
    const { seed } = input;
    if (!Number.isInteger(seed) || seed < 0 || seed > MOST_SEED) throw refusal(where, 'seed ' + seed + ' is not an unsigned 32-bit whole number', 'pass 0 to ' + MOST_SEED);
    const ids = expandPieces(where, input.pieces);
    const { depth, pieceSize } = readTray(where, input.tray);
    const lengthRow = LENGTHS[readRowKey(where, 'length', input.length, LENGTHS, DEFAULT_LENGTH)];
    const quality = QUALITIES[readRowKey(where, 'quality', input.quality, QUALITIES, DEFAULT_QUALITY)];
    const pieces = ids.map((id) => planPiece(id, pieceSize));
    const alongZ = depth >= TRAY_WIDTH;
    const alongLength = alongZ ? depth : TRAY_WIDTH;
    const acrossLength = alongZ ? TRAY_WIDTH : depth;
    const largestRadius = Math.max(...pieces.map((piece) => piece.size));
    const layout = layoutOf(where, pieces.length, largestRadius, pieceSize, lengthRow.launch, alongLength, acrossLength);
    const highestStart = 2 * largestRadius + (layout.layers - 1) * layout.layerStride + pieceSize * lengthRow.launch.height[1];
    const { steps, stepsPerFrame } = scheduleOf(lengthRow, quality);
    return {
      seed,
      pieces,
      pieceSize,
      largestRadius,
      depth,
      alongLength,
      alongZ,
      speedScale: Math.sqrt(alongLength / TRAY_WIDTH),
      launch: lengthRow.launch,
      layout,
      lidHeight: highestStart + LID_CLEARANCE,
      steps,
      stepsPerFrame,
      stepSeconds: 1 / quality.stepsPerSecond,
      stepMs: MS_PER_SECOND / quality.stepsPerSecond,
      frameMs: MS_PER_SECOND / quality.framesPerSecond,
    };
  }

  /**
   * @typedef {Object} CastInput  exactly these keys; anything else is refused by name
   * @property {number} seed  unsigned 32-bit
   * @property {string[]} pieces  keys of PIECES or GROUPS, in the order thrown
   * @property {{depth: number, pieceSize?: number}} tray  depth over width (1 is square); pieceSize is the standard
   *   piece's circumradius in tray units. Positions in a take are in tray units: one unit is the tray's width, x from 0
   *   to 1, z from 0 to depth, y up from the floor at 0
   * @property {'full'|'quick'} [length='full']
   * @property {'full'|'low'} [quality='full']
   */

  /**
   * What a cast would take, found from its input before any step is made.
   * @param {CastInput} input
   * @returns {{pieces: number, steps: number, withinBudget: boolean}} pieces after groups are opened; the simulation
   *   steps a first attempt takes (every attempt takes as many, the fixed length at the quality's rate); whether
   *   the count is within LIMITS.BUDGET_PIECES
   * @throws {Error} as begin does for the same input
   * @complexity O(pieces) time and space
   * @example Kit.cast.cost({ seed: 7, pieces: ['d20', 'd100'], tray: { depth: 1 } })   // { pieces: 3, steps: 432, withinBudget: true }
   */
  function cost(input) {
    const plan = planOf('Kit.cast.cost', input);
    return { pieces: plan.pieces.length, steps: plan.steps, withinBudget: plan.pieces.length <= LIMITS.BUDGET_PIECES };
  }

  // ---- the launch ---------------------------------------------------------------------------------------------

  /**
   * A unit vector drawn evenly from the sphere of any dimension, by taking points in a cube until one lands inside the
   * ball and making it unit length. No trigonometry, so the same bits come out on every engine.
   * @param {Rng} rng
   * @param {number} dimensions  3 for a direction, 4 for a turn
   * @returns {number[]} unit length
   */
  function randomUnit(rng, dimensions) {
    let parts;
    let squared;
    do {
      parts = Array.from({ length: dimensions }, () => rng.range(-1, 1));
      squared = parts.reduce((sum, part) => sum + part * part, 0);
    } while (squared > 1 || squared < LEAST_DIRECTION_SQUARED);
    const length = Math.sqrt(squared);
    return parts.map((part) => part / length);
  }

  /** @param {Rng} rng @param {number[]} range  [low, high] @returns {number} a number from the range, evenly */
  const drawFrom = (rng, range) => rng.range(range[0], range[1]);

  /**
   * A point or a velocity given along the throw, up and across it, as x, y and z of the tray.
   * @param {Plan} plan
   * @param {number} along
   * @param {number} up
   * @param {number} across
   * @returns {number[]} [x, y, z]
   */
  function inTray(plan, along, up, across) {
    return plan.alongZ ? [across, up, along] : [along, up, across];
  }

  /**
   * The start slots in the order this attempt uses them: all of them, shuffled, so that a few pieces do not always
   * start in the same corner.
   * @param {Plan} plan
   * @param {Rng} rng
   * @returns {{row: number, column: number, layer: number}[]}
   */
  function shuffledSlots(plan, rng) {
    const { columns, rows, layers } = plan.layout;
    const perLayer = columns * rows;
    const slots = Array.from({ length: perLayer * layers }, (unused, index) => {
      const inLayer = index % perLayer;
      return { row: Math.floor(inLayer / columns), column: inLayer % columns, layer: Math.floor(index / perLayer) };
    });
    return rng.shuffle(slots);
  }

  /**
   * Where and how one piece starts: in its slot, off the middle by a jitter; at a height; thrown along the tray with
   * some sideways speed and lift; spinning about a random axis, from a random turn.
   * @param {Plan} plan
   * @param {Rng} rng
   * @param {{row: number, column: number, layer: number}} slot
   * @returns {{position: number[], velocity: number[], spin: number[], quaternion: number[]}}
   */
  function startOf(plan, rng, slot) {
    const { spacing, margin, jitter, layerStride } = plan.layout;
    const { launch } = plan;
    const along = margin + slot.row * spacing + rng.range(-jitter, jitter);
    const across = margin + slot.column * spacing + rng.range(-jitter, jitter);
    // The base is the largest radius, so no piece of any turn starts through the floor.
    const up = plan.largestRadius + slot.layer * layerStride + plan.pieceSize * drawFrom(rng, launch.height);
    const forward = drawFrom(rng, launch.forwardSpeed) * plan.speedScale;
    const sideways = rng.range(-1, 1) * launch.sideShare * forward;
    const lift = drawFrom(rng, launch.liftSpeed) * TRAY_WIDTH;
    const spinRate = drawFrom(rng, launch.spinRate);
    const spinAxis = randomUnit(rng, DIRECTION_DIMENSIONS);
    return {
      position: inTray(plan, along, up, across),
      velocity: inTray(plan, forward, lift, sideways),
      spin: spinAxis.map((part) => part * spinRate),
      quaternion: randomUnit(rng, TURN_DIMENSIONS),
    };
  }

  /**
   * The seed of an attempt: the input seed for the first, then steps of a large odd number. An attempt depends on
   * nothing but the seed and its number.
   * @param {number} seed
   * @param {number} attemptNumber  1 for the first
   * @returns {number} unsigned 32-bit
   */
  const attemptSeed = (seed, attemptNumber) => (seed + Math.imul(attemptNumber - 1, ATTEMPT_SEED_STRIDE)) >>> 0;

  // ---- one attempt --------------------------------------------------------------------------------------------

  /**
   * The planes of the tray, in this order: the floor, the walls at x = 0, x = 1, z = 0 and z = depth, and the lid.
   * A hit's other is minus one minus the index of the plane it met.
   * @param {Plan} plan
   * @returns {Object[]} Kit.rigid planes
   */
  function planesOf(plan) {
    return [
      { normal: [0, 1, 0], offset: 0, ...FLOOR_SURFACE },
      { normal: [1, 0, 0], offset: 0, ...WALL_SURFACE },
      { normal: [-1, 0, 0], offset: -TRAY_WIDTH, ...WALL_SURFACE },
      { normal: [0, 0, 1], offset: 0, ...WALL_SURFACE },
      { normal: [0, 0, -1], offset: -plan.depth, ...WALL_SURFACE },
      { normal: [0, -1, 0], offset: -plan.lidHeight, ...LID_SURFACE },
    ];
  }

  /**
   * @typedef {Object} Attempt  one throw in progress
   * @property {Object} world  a Kit.rigid World
   * @property {Object} recorder  a Kit.take recorder
   * @property {number} stepsTaken
   * @property {number} restedAtStep  steps taken when every piece last came to rest and stayed so, or -1 while one moves
   */

  /**
   * Throws the pieces: a world with the tray's planes, a body for each piece started from the attempt's own seed, and
   * the first frame recorded.
   * @param {Plan} plan
   * @param {number} attemptNumber  1 for the first
   * @returns {Attempt}
   */
  function startAttempt(plan, attemptNumber) {
    const rng = Kit.rng(attemptSeed(plan.seed, attemptNumber));
    const world = Kit.rigid.world({ gravity: [0, -GRAVITY, 0], stepSeconds: plan.stepSeconds, planes: planesOf(plan), ...PIECE_SURFACE });
    const slots = shuffledSlots(plan, rng);
    plan.pieces.forEach((piece, index) => Kit.rigid.body(world, { solid: piece.shape, size: piece.size, mass: piece.mass, ...startOf(plan, rng, slots[index]) }));
    const recorder = Kit.take.recorder({ bodies: plan.pieces.length, stepMs: plan.frameMs });
    // A body already has the position and quaternion a take stores, so it is its own pose.
    recorder.frame((index) => world.bodies[index]);
    return { world, recorder, stepsTaken: 0, restedAtStep: -1 };
  }

  /**
   * Takes one simulation step of an attempt, records its hits, and a frame when the step ends one.
   * Hot path: runs once a step, so it makes no object beyond the hit rows a take keeps.
   * @param {Plan} plan
   * @param {Attempt} attempt
   */
  function stepAttempt(plan, attempt) {
    const { world, recorder } = attempt;
    const hits = Kit.rigid.step(world);
    for (let index = 0; index < hits.length; index++) {
      const hit = hits[index];
      // A hit is found by the step that begins at hit.step and happens before it ends.
      recorder.hit({ timeMs: (hit.step + 1) * plan.stepMs, body: hit.body, other: hit.other, at: hit.at, strength: hit.strength });
    }
    attempt.stepsTaken++;
    // A piece that rests stays at rest while nothing moves, so the last change from moving to resting is when all rest.
    if (!Kit.rigid.isResting(world)) attempt.restedAtStep = -1;
    else if (attempt.restedAtStep < 0) attempt.restedAtStep = attempt.stepsTaken;
    if (attempt.stepsTaken % plan.stepsPerFrame === 0) recorder.frame((index) => world.bodies[index]);
  }

  /**
   * How well the best face of a solid lies along a direction: the cosine of its lean. Reads the shape of the piece
   * and never the number on any face.
   * @param {Object} shape  a Kit.solid Solid
   * @param {number[]} quaternion
   * @param {number[]} direction  unit
   * @returns {number} 1 when a face is exactly along the direction
   */
  function bestAlignment(shape, quaternion, direction) {
    let best = -1;
    for (let face = 0; face < shape.normals.length; face++) {
      const normal = Kit.solid.turn(quaternion, shape.normals[face]);
      const alignment = normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2];
      if (alignment > best) best = alignment;
    }
    return best;
  }

  /**
   * Whether a piece is flat on the face it is read by and has its centre inside the tray.
   * @param {Plan} plan
   * @param {{shape: Object, reads: string}} piece
   * @param {{position: number[], quaternion: number[]}} body
   * @returns {boolean}
   */
  function isFlatInside(plan, piece, body) {
    const [x, y, z] = body.position;
    const isInside = x > 0 && x < TRAY_WIDTH && z > 0 && z < plan.depth && y > 0 && y < plan.lidHeight;
    return isInside && bestAlignment(piece.shape, body.quaternion, READ_DIRECTION[piece.reads]) >= FLAT_COSINE;
  }

  /**
   * Whether an attempt that has taken all its steps is a throw to show: every piece at rest from at least a frame
   * before the end (so the last two frames are the same), flat on a face, and inside the tray. It reads nothing
   * about which face shows.
   * @param {Plan} plan
   * @param {Attempt} attempt
   * @returns {boolean}
   */
  function isShowable(plan, attempt) {
    const restedInTime = attempt.restedAtStep >= 0 && attempt.restedAtStep <= plan.steps - plan.stepsPerFrame;
    return restedInTime && plan.pieces.every((piece, index) => isFlatInside(plan, piece, attempt.world.bodies[index]));
  }

  // ---- the job ------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} Job  a cast in progress, as plain data; call advance until it answers true, then result
   * @property {Plan} plan
   * @property {Attempt} attempt  the throw being simulated
   * @property {number} attempts  thrown so far, this one included
   * @property {number} steps  simulation steps taken in all, across attempts
   * @property {Object|null} cast  the Cast once ready
   */

  /**
   * Starts a cast: checks the input and throws the first attempt. No simulation step is taken.
   * @param {CastInput} input
   * @returns {Job}
   * @throws {Error} naming the function, the cause and the fix, for any input that is not exactly the five keys of CastInput
   * @complexity O(pieces) time and space
   * @example const job = Kit.cast.begin({ seed: 7, pieces: ['d20'], tray: { depth: 1 } }); while (!Kit.cast.advance(job, 120)) await nextFrame();
   */
  function begin(input) {
    return startJob('Kit.cast.begin', input);
  }

  /**
   * @param {string} where  the function asked, for errors
   * @param {CastInput} input
   * @returns {Job}
   */
  function startJob(where, input) {
    const plan = planOf(where, input);
    return { plan, attempt: startAttempt(plan, 1), attempts: 1, steps: 0, cast: null };
  }

  /**
   * Makes the Cast of an attempt that is to be shown: what each piece reads, and the take.
   * @param {Job} job
   * @returns {Object} a frozen Cast
   */
  function castOf(job) {
    const { plan, attempt } = job;
    const pieces = plan.pieces.map((piece, index) => {
      const shows = Kit.solid.faceAlong(piece.shape, attempt.world.bodies[index].quaternion, READ_DIRECTION[piece.reads]);
      return Object.freeze({ id: piece.id, solid: piece.solid, size: piece.size, shows });
    });
    return Object.freeze({ take: attempt.recorder.finish(), pieces: Object.freeze(pieces), attempts: job.attempts, steps: job.steps });
  }

  /**
   * Ends an attempt that has taken all its steps: the cast is ready if the throw is to be shown, and the next
   * attempt is thrown if not.
   * @param {Job} job
   * @throws {Error} when LIMITS.MOST_ATTEMPTS throws have not come to rest
   */
  function endAttempt(job) {
    if (isShowable(job.plan, job.attempt)) {
      job.cast = castOf(job);
      return;
    }
    if (job.attempts >= LIMITS.MOST_ATTEMPTS) {
      throw refusal(
        'Kit.cast.advance',
        LIMITS.MOST_ATTEMPTS + ' throws in a row did not come to rest flat inside the tray within ' + job.plan.steps + ' steps',
        'throw fewer pieces, in a larger tray, or choose length "full"'
      );
    }
    job.attempts++;
    job.attempt = startAttempt(job.plan, job.attempts);
  }

  /**
   * Does at most mostSteps simulation steps of the cast, so that a page can spend a few milliseconds a frame on it.
   * The bytes of the cast do not depend on how the steps were shared out between calls.
   * @param {Job} job  from begin
   * @param {number} mostSteps  a whole number, 1 or more
   * @returns {boolean} true when the cast is ready (and then it does nothing)
   * @throws {Error} for a job that is not one from begin, a bad mostSteps, or LIMITS.MOST_ATTEMPTS throws that did not come to rest
   * @complexity O(steps taken x a Kit.rigid step) time
   */
  function advance(job, mostSteps) {
    if (!job || !job.plan || !job.attempt) throw refusal('Kit.cast.advance', 'the job is not one that Kit.cast.begin returned', 'pass the value of Kit.cast.begin(input)');
    if (!Number.isInteger(mostSteps) || mostSteps < 1)
      throw refusal('Kit.cast.advance', 'mostSteps ' + mostSteps + ' is not a whole number of 1 or more', 'pass the steps to take in this call, such as 120');
    let budget = mostSteps;
    while (job.cast === null && budget > 0) {
      const taking = Math.min(budget, job.plan.steps - job.attempt.stepsTaken);
      for (let taken = 0; taken < taking; taken++) stepAttempt(job.plan, job.attempt);
      job.steps += taking;
      budget -= taking;
      if (job.attempt.stepsTaken === job.plan.steps) endAttempt(job);
    }
    return job.cast !== null;
  }

  /**
   * The cast of a job that is ready.
   * @param {Job} job
   * @returns {Cast} the same object each time it is asked
   * @throws {Error} when advance has not yet answered true
   */
  function result(job) {
    if (!job || job.cast === undefined) throw refusal('Kit.cast.result', 'the job is not one that Kit.cast.begin returned', 'pass the value of Kit.cast.begin(input)');
    if (job.cast === null) throw refusal('Kit.cast.result', 'the cast is not ready: ' + job.steps + ' steps taken so far', 'call Kit.cast.advance(job, mostSteps) until it returns true');
    return job.cast;
  }

  /**
   * @typedef {Object} Cast
   * @property {Object} take  Kit.take Take; its length is fixed by the input alone (LENGTHS[length].ms); positions in tray units
   * @property {{id: string, solid: string, size: number, shows: number}[]} pieces  after groups are opened; size is the
   *   circumradius in tray units; shows is the index of the face read at rest
   * @property {number} attempts  throws simulated before one came to rest flat within the length
   * @property {number} steps  simulation steps taken in all: the work done
   */

  /**
   * Throws a cast all at once: the same as begin, advance until ready and result.
   * @param {CastInput} input
   * @returns {Cast}
   * @throws {Error} as begin and advance do
   * @complexity O(attempts x steps x a Kit.rigid step) time; a first attempt takes about 1 ms for one d20, 5 ms for six mixed pieces and 11 ms for twelve (laptop, full length and quality)
   * @example Kit.cast.run({ seed: 7, pieces: ['d6', 'd6'], tray: { depth: 1 } }).pieces.map((piece) => piece.shows)
   */
  function run(input) {
    const job = startJob('Kit.cast.run', input);
    advance(job, NO_LIMIT);
    return result(job);
  }

  // ---- landing ------------------------------------------------------------------------------------------------

  /**
   * The labels that make one piece, as it came to rest, show a number: the labels of the piece as made, turned by a
   * rotation of the piece (never a mirror), so the labelling is a real die of that kind.
   * @param {{id: string, solid: string, shows: number}} piece
   * @param {number} index  of the piece in the cast, for the error
   * @param {number} wanted
   * @returns {number[]} face index -> number, with labels[piece.shows] === wanted
   * @throws {Error} when the number is not on the piece
   */
  function labelsShowing(piece, index, wanted) {
    if (!Object.hasOwn(PIECES, piece.id)) throw refusal('Kit.cast.landed', 'piece ' + index + ' is "' + piece.id + '", which is not a piece', 'pass the Cast that Kit.cast.run returned, unchanged');
    const { labels } = PIECES[piece.id];
    const faceWithWanted = labels.indexOf(wanted);
    if (faceWithWanted < 0)
      throw refusal('Kit.cast.landed', 'piece ' + index + ' (' + piece.id + ') has no face numbered ' + wanted, 'ask for one of ' + [...labels].sort((first, second) => first - second).join(', '));
    return Kit.solid.relabel(Kit.solid.SHAPES[piece.solid], labels, faceWithWanted, piece.shows);
  }

  /**
   * The labels to draw so that each piece shows the number wanted of it. Reads only cast.pieces and the wanted list:
   * it never reads or changes the take and takes no step, so what is shown is what was decided and the motion never knew.
   * @param {Cast} cast  from run or result
   * @param {(number|null)[]} wanted  one for each piece; null to leave a piece hidden
   * @returns {(number[]|null)[]} for each piece a list of labels by face index (null for a null wanted), with
   *   labels[piece.shows] === wanted
   * @throws {Error} when wanted is not one entry for each piece, or a number is not on its piece
   * @complexity O(pieces x faces x rotations) time on the first call for a solid, O(pieces x faces) after
   * @example const labels = Kit.cast.landed(cast, [17, 4]);   // draw piece 0 with labels[0], whose face cast.pieces[0].shows reads 17
   */
  function landed(cast, wanted) {
    if (!cast || !Array.isArray(cast.pieces)) throw refusal('Kit.cast.landed', 'the cast has no pieces', 'pass the Cast that Kit.cast.run or Kit.cast.result returned');
    if (!Array.isArray(wanted) || wanted.length !== cast.pieces.length)
      throw refusal('Kit.cast.landed', 'wanted is not a list with one entry for each of the ' + cast.pieces.length + ' pieces', 'pass one number or null for each piece, in the order thrown');
    return cast.pieces.map((piece, index) => (wanted[index] === null ? null : labelsShowing(piece, index, wanted[index])));
  }

  Kit.cast = { PIECES, GROUPS, LENGTHS, QUALITIES, LIMITS, cost, begin, advance, result, run, landed };
})();
