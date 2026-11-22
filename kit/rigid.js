/**
 * Kit rigid: convex solids that fall, bounce off planes and each other, spin, slide, roll and come to rest, on a fixed
 * step. A world is plain data; one step is the same arithmetic on every machine, so it runs in a page, a worker, a
 * server or a test and gives the same bytes.
 *
 * Owns:  Kit.rigid.world, body, step, settle, isResting, energy, deepest, copy: the motion of rigid bodies, their
 *        contacts, friction, bounce, rest and waking, and the hits that began in a step.
 * Does not own: the geometry of a solid (Kit.solid), how something is thrown or where (the caller), recorded motion
 *        (Kit.take), joints, concave shapes, spheres, or what any body means to a game.
 *
 * One step, in order, and why each stage is there:
 *   1. wake       what the caller moved, and whatever rested on it: frozen bodies may not hang in the air.
 *   2. detect     contacts, with every gap that could close this step: a body is stopped on the surface and never
 *                 has to be pushed out of it, which is what keeps energy from rising. An open gap between two bodies
 *                 counts only if they would touch at some moment of the step, so dice that pass are left alone. A body
 *                 that touches a resting one wakes it here, so that weight, pushes and drag act on both.
 *   3. accelerate gravity, and the turning of the spin axis of a solid whose inertia differs by axis.
 *   4. press      impulses along and across each contact, so that no gap closes past zero and friction opposes
 *                 sliding. They start from the last step's, so that piles settle in few passes.
 *   5. bounce     what closed fast gets its share of that speed back, in velocities that are used from the next step:
 *                 the body first lands on the surface, then leaves it.
 *   6. move       poses advance by the pressed velocities, so this step ends touching.
 *   7. separate   a corner can swing in on the spin an impact has just given, or a push can turn a body into a
 *                 neighbour it was going to miss: what a contact pushed is moved out of such overlap. What nothing
 *                 pushed went as forecast, and is never patched.
 *   8. limit      no group of touching bodies ends with more energy than it began the step with, rounding apart.
 *   9. rest       a group that has been slow for long enough, each body held up under its centre of mass, is frozen
 *                 once each is still or friction could stop it at once. What coasts or speeds up is left to move.
 *                 A slow body that is not held up is loosened, so that gravity topples what friction had jammed.
 *
 * Pure (no DOM, THREE or CANNON). Only + - * /, comparisons and Math.sqrt, abs, min and max run here, and lists
 * are walked in index order, so the bytes are the same in every engine. Right-handed, +Y up, seconds, radians.
 *
 * Hot path: everything under step uses index loops and vectors that are made once and written in place. In the steady
 * state a step makes no object and no list: only a hit, a new pair, a wider contact or a check for rest does. What is
 * left is the numbers an engine may box as they pass between functions, which die young.
 *
 * @layer models
 * @needs core solid
 */
(() => {
  // ---- defaults and limits -----------------------------------------------------------------------------------------

  /**
   * What a world has when it is not told: gravity in units/s^2 as on Earth in metres, 240 steps a second so that a
   * fast die moves a small part of itself in a step, and friction and bounce near those of resin on felt-covered wood.
   * iterations is the most passes of the contact solver in a step: enough for a small stack, and it stops early once solved.
   */
  const WORLD_DEFAULTS = Object.freeze({ gravity: Object.freeze([0, -9.8, 0]), stepSeconds: 1 / 240, friction: 0.4, restitution: 0.35, iterations: 16 });
  /** Every key each entry takes; anything else is refused by name. */
  const KNOWN_KEYS = Object.freeze({
    world: Object.freeze(['gravity', 'stepSeconds', 'planes', 'friction', 'restitution', 'iterations']),
    plane: Object.freeze(['normal', 'offset', 'friction', 'restitution']),
    body: Object.freeze(['solid', 'size', 'mass', 'position', 'quaternion', 'velocity', 'spin', 'friction', 'restitution']),
    settle: Object.freeze(['mostSteps']),
  });
  /** Most solver passes a world may ask for: beyond this a step costs more and solves nothing more. */
  const MOST_ITERATIONS = 100;
  /** How far from 1 the length of a normal or a quaternion given to the kit may be: seven-digit numbers are accepted. */
  const UNIT_TOLERANCE = 1e-6;

  // ---- tuning ------------------------------------------------------------------------------------------------------
  // A SHARE of length is of a body's circumradius R. A SHARE of speed is of sqrt(gravity x R), the speed that falling
  // half of R gives, so that a die a hand wide and the same die a twentieth of a screen wide behave alike.

  /** Gaps up to this share of R always get contacts, beside the distance the bodies could close in the step. */
  const CONTACT_MARGIN_SHARE = 0.02;
  /** A contact this near, as a share of R, is touching when it begins. */
  const TOUCH_SHARE = 0.002;
  /** A contact that has begun lasts until its gap is over this share of R, so that jitter is not reported as hits. */
  const HOLD_SHARE = 0.01;
  /** Closing faster than this share of the speed scale is a hit, which bounces. */
  const HIT_SPEED_SHARE = 0.1;
  /** Closing that gravity alone gives in this many steps is never a hit: otherwise lying still would be bouncing. */
  const HIT_LEAST_STEPS = 2;
  /** The solver stops when a pass changes no speed by more than this share of the hit speed. */
  const SOLVED_SHARE = 5e-4;
  /** Impulses of the last step start the next one for a contact found again within this share of R of where it was. */
  const SAME_CONTACT_SHARE = 0.05;
  /**
   * Most looks forward through a step to find whether an open gap really closes. Each look covers at least the gap
   * then left, so 128 of them see any pass that stays 0.02 R clear, up to a travel of 2.56 R in the step. If they run
   * out, the contact is kept: that can give a false hit, and cannot lose a real one.
   */
  const MEET_SEARCH_PASSES = 128;
  /** A face is kept as the axis of contact unless another axis is better by this share of R, so contacts do not flicker. */
  const PREFER_FACE_SHARE = 0.002;
  /** Edges with a squared sine of their angle below this are parallel: their cross product is rounding, not an axis. */
  const PARALLEL_EDGES = 1e-6;
  /** A corner this close to a side of a face, as a share of R, is inside it: perfectly aligned faces meet exactly there. */
  const CLIP_SHARE = 1e-9;
  /** Overlap left to lie with a plane, as a share of R: half a thousandth of R cannot be seen or tilt a thin face. */
  const PLANE_SLOP_SHARE = 0.0005;
  /** Overlap left to lie between two bodies, as a share of the larger R: the axis of a pair turns during a step. */
  const PAIR_SLOP_SHARE = 0.004;
  /** Passes of the separation: each carries a push one body further through a pile. */
  const SEPARATION_PASSES = 4;
  /** Energy a group may gain in a step for rounding, as a share of mass x gravity x R summed over it. */
  const ENERGY_SLACK_SHARE = 0.0002;
  /** Passes of the implicit midpoint rule for the spin axis: each divides the error by about a tenth. */
  const MIDPOINT_PASSES = 4;
  /** Moments this equal, as a share of the first, are one moment: such a solid spins without wobble. */
  const ISOTROPIC_SHARE = 1e-9;
  /** Speed (of the centre, plus spin x R) under this share of the speed scale is slow. */
  const SLOW_SPEED_SHARE = 0.04;
  /** How long a body is slow before it may rest, as a share of sqrt(R / gravity): the time it needs to start toppling. */
  const REST_TIME_SHARE = 1;
  /**
   * A body that is slow but not still may rest if friction could stop it in this share of that time. At the default
   * friction on the flat that is any slow body, with the creep the solver leaves in a pile. On ice it is none, so a
   * slide goes on.
   */
  const STOP_TIME_SHARE = 0.1;
  /** A point this near, as a share of R, holds a body up. */
  const SUPPORT_SHARE = 0.005;
  /** A support must push up at least this much (the upward part of its normal) somewhere under a body. */
  const LEAST_LIFT = 0.3;
  /**
   * A body is still, and not merely slow, under this share of the speed scale: freezing it cannot be seen, whatever
   * the friction. A body that has started to topple from balance passes it within a few steps, long before it stops
   * being slow.
   */
  const STILL_SPEED_SHARE = 1e-3;
  /** How far inside its contact patch a centre of mass must be, as a share of R, or the body is balanced. */
  const BALANCE_SHARE = 0.002;
  /** Sine of the most a face may lean and still lie flat on a plane: 0.4 degrees, inside the half degree promised. */
  const FLAT_SINE = 0.007;

  // ---- layouts -----------------------------------------------------------------------------------------------------

  /** Numbers in a point or a vector. */
  const VECTOR_LENGTH = 3;
  /** Numbers in a quaternion, and where its scalar part is. */
  const QUATERNION_LENGTH = 4;
  const SCALAR = 3;
  /** Numbers in a symmetric tensor as a Solid gives it: xx, yy, zz, xy, xz, yz. */
  const TENSOR_LENGTH = 6;
  /** A row of a shape's edge list: its two corners, and the faces to its left and right. */
  const EDGE = Object.freeze({ FROM: 0, TO: 1, LEFT: 2, RIGHT: 3, STRIDE: 4 });
  /** A row of the contacts kept from the last step: the point in the body's own frame, the push, the friction in the world's. */
  const KEPT = Object.freeze({ POINT: 0, PUSH: 3, DRAG: 4, STRIDE: 7 });
  /** Which kind of axis parts two bodies least: a face of either, or an edge of each. */
  const AXIS = /** @type {Readonly<Object<string, number>>} */ (Object.freeze({ NONE: 0, FIRST_FACE: 1, SECOND_FACE: 2, EDGES: 3 }));
  /** The other index of the first plane: planes count down from here. */
  const FIRST_PLANE = -1;
  /** A component of a unit vector under this is far from that axis, which is then safe to cross with: 1 over root 3. */
  const FAR_FROM_AXIS = 1 / Math.sqrt(VECTOR_LENGTH);
  /** The time until two bodies touch, when they would not in this step. */
  const NEVER = Infinity;
  /** What a step with no hits returns: one list, so that a quiet step makes none. */
  const NO_HITS = /** @type {any} */ (Object.freeze([]));

  // ---- vectors: written in place, as this is the hot path ----------------------------------------------------------

  const makeVector = () => new Float64Array(VECTOR_LENGTH);
  const makeMatrix = () => ({ x: makeVector(), y: makeVector(), z: makeVector() });
  const dot = (first, second) => first[0] * second[0] + first[1] * second[1] + first[2] * second[2];

  function setVector(out, from) {
    out[0] = from[0];
    out[1] = from[1];
    out[2] = from[2];
  }

  function setScaled(out, from, factor) {
    out[0] = from[0] * factor;
    out[1] = from[1] * factor;
    out[2] = from[2] * factor;
  }

  function addScaled(out, from, factor) {
    out[0] += from[0] * factor;
    out[1] += from[1] * factor;
    out[2] += from[2] * factor;
  }

  function setDifference(out, first, second) {
    out[0] = first[0] - second[0];
    out[1] = first[1] - second[1];
    out[2] = first[2] - second[2];
  }

  function crossInto(out, first, second) {
    const x = first[1] * second[2] - first[2] * second[1];
    const y = first[2] * second[0] - first[0] * second[2];
    const z = first[0] * second[1] - first[1] * second[0];
    out[0] = x;
    out[1] = y;
    out[2] = z;
  }

  function setQuaternion(out, from) {
    setVector(out, from);
    out[SCALAR] = from[SCALAR];
  }

  /**
   * The lowest reach along an axis of a flat list of points.
   * @complexity O(points) time
   */
  function lowestAlong(points, axis) {
    let lowest = Infinity;
    for (let at = 0; at < points.length; at += VECTOR_LENGTH) lowest = Math.min(lowest, axis[0] * points[at] + axis[1] * points[at + 1] + axis[2] * points[at + 2]);
    return lowest;
  }

  /**
   * The highest reach along an axis of a flat list of points.
   * @complexity O(points) time
   */
  function highestAlong(points, axis) {
    let highest = -Infinity;
    for (let at = 0; at < points.length; at += VECTOR_LENGTH) highest = Math.max(highest, axis[0] * points[at] + axis[1] * points[at + 1] + axis[2] * points[at + 2]);
    return highest;
  }

  /** The matrix, given by the images of the three axes, times a vector. out may be the vector itself. */
  function turnInto(out, matrix, vector) {
    const x = vector[0];
    const y = vector[1];
    const z = vector[2];
    out[0] = matrix.x[0] * x + matrix.y[0] * y + matrix.z[0] * z;
    out[1] = matrix.x[1] * x + matrix.y[1] * y + matrix.z[1] * z;
    out[2] = matrix.x[2] * x + matrix.y[2] * y + matrix.z[2] * z;
  }

  /** The transposed matrix times a vector: for a rotation, the vector seen in the body's own frame. */
  function turnBackInto(out, matrix, vector) {
    const x = dot(matrix.x, vector);
    const y = dot(matrix.y, vector);
    const z = dot(matrix.z, vector);
    out[0] = x;
    out[1] = y;
    out[2] = z;
  }

  /** The rotation matrix of a unit quaternion. */
  function rotationInto(matrix, quaternion) {
    const x = quaternion[0];
    const y = quaternion[1];
    const z = quaternion[2];
    const scalar = quaternion[SCALAR];
    matrix.x[0] = 1 - 2 * (y * y + z * z);
    matrix.x[1] = 2 * (x * y + scalar * z);
    matrix.x[2] = 2 * (x * z - scalar * y);
    matrix.y[0] = 2 * (x * y - scalar * z);
    matrix.y[1] = 1 - 2 * (x * x + z * z);
    matrix.y[2] = 2 * (y * z + scalar * x);
    matrix.z[0] = 2 * (x * z + scalar * y);
    matrix.z[1] = 2 * (y * z - scalar * x);
    matrix.z[2] = 1 - 2 * (x * x + y * y);
  }

  /** Two unit vectors across a unit normal, fixed by the normal alone so that they are the same on every machine. */
  function acrossInto(along, across, normal) {
    const isFarFromX = Math.abs(normal[0]) < FAR_FROM_AXIS;
    along[0] = isFarFromX ? 0 : normal[1];
    along[1] = isFarFromX ? normal[2] : -normal[0];
    along[2] = isFarFromX ? -normal[1] : 0;
    setScaled(along, along, 1 / Math.sqrt(dot(along, along)));
    crossInto(across, normal, along);
  }

  // Scratch that never carries anything from one call to the next.
  const localVector = makeVector();
  const otherVector = makeVector();
  const momentum = makeVector();
  const middle = makeVector();
  const spinGuess = makeVector();
  const pointScratch = makeVector();

  // ---- shapes: what a Solid means to the solver --------------------------------------------------------------------

  const shapeCache = new WeakMap();

  /**
   * Each edge with the face on either side of it: the one that runs along it from low to high is on its left.
   * @complexity O(edges x faces x corners) time
   */
  function edgeTable(solid) {
    const runsAlong = (from, to) => (face) => face.some((corner, at) => corner === from && (at + 1 < face.length ? face[at + 1] : face[0]) === to);
    return Int32Array.from(solid.edges.flatMap(([from, to]) => [from, to, solid.faces.findIndex(runsAlong(from, to)), solid.faces.findIndex(runsAlong(to, from))]));
  }

  /**
   * A Solid as flat lists, with the inverse of its inertia. Cached for each solid object.
   * @complexity O(edges x faces x corners) time, once for each solid
   */
  function shapeOf(solid) {
    if (shapeCache.has(solid)) return shapeCache.get(solid);
    const [xx, yy, zz, xy, xz, yz] = solid.inertia;
    const inertia = { x: Float64Array.of(xx, xy, xz), y: Float64Array.of(xy, yy, yz), z: Float64Array.of(xz, yz, zz) };
    const inverse = makeMatrix();
    crossInto(inverse.x, inertia.y, inertia.z);
    crossInto(inverse.y, inertia.z, inertia.x);
    crossInto(inverse.z, inertia.x, inertia.y);
    const perDeterminant = 1 / dot(inertia.x, inverse.x);
    [inverse.x, inverse.y, inverse.z].forEach((column) => setScaled(column, column, perDeterminant));
    const shape = {
      corners: Float64Array.from(solid.vertices.flatMap((vertex) => [...vertex])),
      normals: Float64Array.from(solid.normals.flatMap((normal) => [...normal])),
      offsets: Float64Array.from(solid.offsets),
      faces: solid.faces.map((face) => Int32Array.from(face)),
      edges: edgeTable(solid),
      radius: solid.radius,
      inertia,
      inverse,
      isIsotropic: [xx - yy, xx - zz, xy, xz, yz].every((part) => Math.abs(part) <= ISOTROPIC_SHARE * xx),
    };
    shapeCache.set(solid, shape);
    return shape;
  }

  // ---- the solver's record of each body ----------------------------------------------------------------------------

  /**
   * @typedef {Object} BodyRecord  what the solver knows of a body; only isAsleep, isLoose, slowSeconds, supports, the
   *   pose it rests in and the manifolds outlive a step, and Kit.rigid.copy carries those
   * @property {Float64Array} velocity  as being solved; travel and turning are what the pose advances by
   * @property {Float64Array} shift     moved this step by the separation
   * @property {BodyRecord} ahead       scratch record of where it would be later in the step, of which only the pose is
   *   read. It is a whole record because the search for an axis slows by a sixth when given two kinds of object
   * @property {Array} walls            manifold for each plane, made when first near it
   * @property {Array} others           manifold for each later body, made when first near it
   * @property {number[]} supports      bodies it rested against
   * @complexity O(corners + faces) space
   */
  function makeRecord(body, shape, index) {
    return {
      body,
      solid: body ? body.solid : null,
      shape,
      index,
      position: makeVector(),
      quaternion: new Float64Array(QUATERNION_LENGTH),
      velocity: makeVector(),
      spin: makeVector(),
      ahead: body ? makeRecord(null, shape, index) : null,
      travel: makeVector(),
      turning: makeVector(),
      shift: makeVector(),
      matrix: makeMatrix(),
      inverseInertia: makeMatrix(),
      points: new Float64Array(shape ? shape.corners.length : 0),
      normals: new Float64Array(shape ? shape.normals.length : 0),
      size: 0,
      radius: 0,
      mass: 0,
      inertiaScale: 0,
      inverseMass: 0,
      hitSpeed: Infinity,
      slowSpeed: 0,
      stillSpeed: 0,
      isStill: false,
      isLoose: false,
      restSeconds: Infinity,
      slowSeconds: 0,
      startEnergy: 0,
      group: index,
      // The totals of a group are kept on its first body.
      hasContact: false,
      bounces: false,
      canRest: true,
      budget: 0,
      pressedEnergy: 0,
      bounceCross: 0,
      bounceEnergy: 0,
      moves: false,
      isAsleep: false,
      walls: [],
      others: [],
      supports: [],
    };
  }

  function makeSolver() {
    return {
      records: [],
      immovable: makeRecord(null, null, FIRST_PLANE),
      active: [],
      activeCount: 0,
      up: makeVector(),
      horizontal: makeVector(),
      sideways: makeVector(),
      fall: makeVector(),
      gravityStrength: 0,
      seconds: 0,
    };
  }

  /**
   * Where the body is: its turn, its corners and its face normals in the world.
   * @complexity O(corners + faces) time
   */
  function placeRecord(record) {
    const shape = record.shape;
    rotationInto(record.matrix, record.quaternion);
    placeCorners(record);
    const matrix = record.matrix;
    for (let at = 0; at < shape.normals.length; at += VECTOR_LENGTH) {
      const x = shape.normals[at];
      const y = shape.normals[at + 1];
      const z = shape.normals[at + 2];
      record.normals[at] = matrix.x[0] * x + matrix.y[0] * y + matrix.z[0] * z;
      record.normals[at + 1] = matrix.x[1] * x + matrix.y[1] * y + matrix.z[1] * z;
      record.normals[at + 2] = matrix.x[2] * x + matrix.y[2] * y + matrix.z[2] * z;
    }
  }

  /** @complexity O(corners) time */
  function placeCorners(record) {
    const { matrix, position, points, size } = record;
    const corners = record.shape.corners;
    for (let at = 0; at < corners.length; at += VECTOR_LENGTH) {
      const x = corners[at];
      const y = corners[at + 1];
      const z = corners[at + 2];
      points[at] = position[0] + size * (matrix.x[0] * x + matrix.y[0] * y + matrix.z[0] * z);
      points[at + 1] = position[1] + size * (matrix.x[1] * x + matrix.y[1] * y + matrix.z[1] * z);
      points[at + 2] = position[2] + size * (matrix.x[2] * x + matrix.y[2] * y + matrix.z[2] * z);
    }
  }

  /**
   * Copies a body's pose, size and motion into its record.
   * @complexity O(corners + faces) time
   */
  function readBody(record) {
    const body = record.body;
    setVector(record.position, body.position);
    setQuaternion(record.quaternion, body.quaternion);
    setVector(record.velocity, body.velocity);
    setVector(record.spin, body.spin);
    record.size = body.size;
    record.radius = body.size * record.shape.radius;
    record.mass = body.mass;
    record.inertiaScale = body.mass * body.size * body.size;
    placeRecord(record);
  }

  /** The inverse inertia in the world: turn, the solid's own inverse, turn back. */
  function inverseInertiaInto(record, column, axis) {
    localVector[0] = record.matrix.x[axis];
    localVector[1] = record.matrix.y[axis];
    localVector[2] = record.matrix.z[axis];
    turnInto(localVector, record.shape.inverse, localVector);
    turnInto(column, record.matrix, localVector);
    setScaled(column, column, 1 / record.inertiaScale);
  }

  /** Makes a body one that moves in this step. */
  function setMoving(record, solver) {
    record.moves = true;
    record.inverseMass = 1 / record.mass;
    inverseInertiaInto(record, record.inverseInertia.x, 0);
    inverseInertiaInto(record, record.inverseInertia.y, 1);
    inverseInertiaInto(record, record.inverseInertia.z, 2);
    const speedScale = Math.sqrt(solver.gravityStrength * record.radius);
    record.hitSpeed = Math.max(HIT_SPEED_SHARE * speedScale, HIT_LEAST_STEPS * solver.gravityStrength * solver.seconds);
    record.slowSpeed = SLOW_SPEED_SHARE * speedScale;
    record.stillSpeed = STILL_SPEED_SHARE * speedScale;
    record.restSeconds = speedScale > 0 ? (REST_TIME_SHARE * record.radius) / speedScale : Infinity;
  }

  /** Makes a resting body immovable for this step, whatever leans on it. */
  function setStill(record) {
    record.moves = false;
    record.inverseMass = 0;
    record.inverseInertia.x.fill(0);
    record.inverseInertia.y.fill(0);
    record.inverseInertia.z.fill(0);
    record.velocity.fill(0);
    record.spin.fill(0);
    record.travel.fill(0);
    record.shift.fill(0);
  }

  // ---- waking ------------------------------------------------------------------------------------------------------

  /** Has the caller moved, pushed or woken a resting body since it was frozen? */
  function isDisturbed(record) {
    const body = record.body;
    if (!body.resting) return true;
    for (let axis = 0; axis < VECTOR_LENGTH; axis++) {
      if (body.velocity[axis] !== 0 || body.spin[axis] !== 0 || body.position[axis] !== record.position[axis]) return true;
    }
    for (let part = 0; part < QUATERNION_LENGTH; part++) {
      if (body.quaternion[part] !== record.quaternion[part]) return true;
    }
    return body.size !== record.size || body.mass !== record.mass;
  }

  /**
   * Wakes a body and, in turn, every body that rested against it.
   * @complexity O(bodies) time for each body woken
   */
  function wake(solver, record) {
    record.isAsleep = false;
    record.body.resting = false;
    record.slowSeconds = 0;
    record.isLoose = false;
    record.supports.length = 0;
    setMoving(record, solver);
    for (let index = 0; index < solver.records.length; index++) {
      const above = solver.records[index];
      if (above.isAsleep && above.supports.includes(record.index)) wake(solver, above);
    }
  }

  /**
   * Are the solver's records still those of the world's bodies, in their order and with their solids?
   * @complexity O(bodies) time
   */
  function hasRecordsOf(world, solver) {
    const { bodies } = world;
    if (bodies.length !== solver.records.length) return false;
    for (let index = 0; index < bodies.length; index++) {
      if (solver.records[index].body !== bodies[index] || solver.records[index].solid !== bodies[index].solid) return false;
    }
    return true;
  }

  /**
   * A world whose list of bodies was edited by hand starts afresh, with everything awake.
   * @complexity O(bodies) time, more only when the list was edited
   */
  function matchRecords(world, solver) {
    if (hasRecordsOf(world, solver)) return;
    const { bodies } = world;
    solver.records = bodies.map((body, index) => makeRecord(body, shapeOf(body.solid), index));
    for (let index = 0; index < bodies.length; index++) bodies[index].resting = false;
  }

  /**
   * Reads the world into the solver and wakes what must wake. @returns {boolean} whether anything moves
   * @complexity O(bodies x (corners + faces)) time for what moves, a comparison for each that rests
   */
  function readWorld(world, solver) {
    matchRecords(world, solver);
    solver.seconds = world.stepSeconds;
    solver.gravityStrength = Math.sqrt(dot(world.gravity, world.gravity));
    setScaled(solver.fall, world.gravity, world.stepSeconds);
    solver.up.fill(0);
    // Without gravity nothing is held up, so there is no up and nothing rests.
    if (solver.gravityStrength > 0) {
      setScaled(solver.up, world.gravity, -1 / solver.gravityStrength);
      acrossInto(solver.horizontal, solver.sideways, solver.up);
    }
    const records = solver.records;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (record.isAsleep && !isDisturbed(record)) continue;
      readBody(record);
      if (record.isAsleep || record.body.resting) wake(solver, record);
    }
    let anyMoves = false;
    for (let index = 0; index < records.length; index++) {
      if (records[index].isAsleep) setStill(records[index]);
      else setMoving(records[index], solver);
      anyMoves = anyMoves || !records[index].isAsleep;
    }
    return anyMoves;
  }

  // ---- manifolds: the contacts of one body with one plane or one other body ----------------------------------------

  /**
   * @typedef {Object} Manifold
   * @property {BodyRecord} first       the body the normal points at
   * @property {BodyRecord} second      the other body, or the immovable record for a plane
   * @property {number} other           as in a Hit: the other body, or -1 - planeIndex
   * @property {boolean} isTouching     whether it was touching at the end of the last step it was looked at
   * @property {number[]} kept          last step's contacts, KEPT rows, to start the next solve from
   */
  function makeManifold(first, second, other) {
    return {
      first,
      second,
      other,
      normal: makeVector(),
      along: makeVector(),
      across: makeVector(),
      partingAxis: makeVector(),
      scale: 0,
      friction: 0,
      restitution: 0,
      hitSpeed: 0,
      contacts: [],
      count: 0,
      kept: [],
      keptCount: 0,
      isTouching: false,
      isSolving: false,
      // world.steps when a pair was last found close, so that looking again after a wake does not list it twice.
      lastLooked: -1,
    };
  }

  /** One direction of one contact: how an impulse along it turns each body. */
  function makeRow(direction) {
    return { direction, turnFirst: makeVector(), turnSecond: makeVector(), pushFirst: makeVector(), pushSecond: makeVector(), stiffness: 0, impulse: 0 };
  }

  function makeContact(manifold) {
    return {
      at: makeVector(),
      armFirst: makeVector(),
      armSecond: makeVector(),
      gap: 0,
      closing: 0,
      target: 0,
      pressed: 0,
      isImpact: false,
      coupling: 0,
      normal: makeRow(manifold.normal),
      along: makeRow(manifold.along),
      across: makeRow(manifold.across),
    };
  }

  function addContact(manifold, x, y, z, gap) {
    if (manifold.count === manifold.contacts.length) manifold.contacts.push(makeContact(manifold));
    const contact = manifold.contacts[manifold.count++];
    contact.at[0] = x;
    contact.at[1] = y;
    contact.at[2] = z;
    contact.gap = gap;
    setDifference(contact.armFirst, contact.at, manifold.first.position);
    setDifference(contact.armSecond, contact.at, manifold.second.position);
  }

  function activate(solver, manifold) {
    solver.active[solver.activeCount++] = manifold;
  }

  function forgetTouch(manifold) {
    manifold.count = 0;
    manifold.keptCount = 0;
    manifold.isTouching = false;
  }

  // ---- bodies against planes ---------------------------------------------------------------------------------------

  /**
   * Contacts for every corner that is near a plane or could reach it in this step.
   * @complexity O(corners) time when near, O(1) when far
   */
  function touchPlane(solver, record, plane, planeIndex) {
    const normal = plane.normal;
    const approach = Math.max(0, -dot(normal, record.velocity) - dot(normal, solver.fall)) + Math.sqrt(dot(record.spin, record.spin)) * record.radius;
    const margin = CONTACT_MARGIN_SHARE * record.radius + approach * solver.seconds;
    let manifold = record.walls[planeIndex];
    if (dot(normal, record.position) - plane.offset - record.radius > margin) {
      if (manifold) forgetTouch(manifold);
      return;
    }
    if (!manifold) {
      while (record.walls.length <= planeIndex) record.walls.push(null);
      manifold = makeManifold(record, solver.immovable, FIRST_PLANE - planeIndex);
      record.walls[planeIndex] = manifold;
    }
    setVector(manifold.normal, normal);
    manifold.scale = record.radius;
    manifold.count = 0;
    const points = record.points;
    for (let at = 0; at < points.length; at += VECTOR_LENGTH) {
      const x = points[at];
      const y = points[at + 1];
      const z = points[at + 2];
      const gap = normal[0] * x + normal[1] * y + normal[2] * z - plane.offset;
      if (gap <= margin) addContact(manifold, x, y, z, gap);
    }
    if (manifold.count) activate(solver, manifold);
    else forgetTouch(manifold);
  }

  // ---- the axis that parts two bodies most -------------------------------------------------------------------------

  /** What the search found. Scratch: read before the next search. */
  const parting = { kind: AXIS.NONE, gap: 0, face: 0, firstEdge: 0, secondEdge: 0, axis: makeVector() };
  const faceFound = { gap: 0, face: 0 };
  const firstEdge = makeVector();
  const secondEdge = makeVector();
  const edgeAxis = makeVector();

  function cornerInto(out, record, corner) {
    const at = corner * VECTOR_LENGTH;
    out[0] = record.points[at];
    out[1] = record.points[at + 1];
    out[2] = record.points[at + 2];
  }

  function faceNormalInto(out, record, face) {
    const at = face * VECTOR_LENGTH;
    out[0] = record.normals[at];
    out[1] = record.normals[at + 1];
    out[2] = record.normals[at + 2];
  }

  /** How far a face normal of a record points along a vector, without copying it out. */
  function normalAlong(record, face, vector) {
    const at = face * VECTOR_LENGTH;
    return record.normals[at] * vector[0] + record.normals[at + 1] * vector[1] + record.normals[at + 2] * vector[2];
  }

  /** An edge of a body as a vector, from its first corner to its second. */
  function edgeInto(out, record, edgeAt) {
    const { points } = record;
    const from = record.shape.edges[edgeAt + EDGE.FROM] * VECTOR_LENGTH;
    const to = record.shape.edges[edgeAt + EDGE.TO] * VECTOR_LENGTH;
    out[0] = points[to] - points[from];
    out[1] = points[to + 1] - points[from + 1];
    out[2] = points[to + 2] - points[from + 2];
  }

  /**
   * The face of one body that the other is farthest outside of (or least far inside).
   * @complexity O(faces x corners) time at worst; a face stops at the first corner that rules it out
   */
  function searchFaces(owner, other) {
    const { normals, position, size } = owner;
    const offsets = owner.shape.offsets;
    const points = other.points;
    faceFound.gap = -Infinity;
    for (let face = 0; face < offsets.length; face++) {
      const at = face * VECTOR_LENGTH;
      const x = normals[at];
      const y = normals[at + 1];
      const z = normals[at + 2];
      const surface = x * position[0] + y * position[1] + z * position[2] + size * offsets[face];
      const toBeat = faceFound.gap + surface;
      let nearest = Infinity;
      for (let point = 0; point < points.length && nearest > toBeat; point += VECTOR_LENGTH) {
        nearest = Math.min(nearest, x * points[point] + y * points[point + 1] + z * points[point + 2]);
      }
      if (nearest <= toBeat) continue;
      faceFound.gap = nearest - surface;
      faceFound.face = face;
    }
  }

  /**
   * Do two edges make a face of the difference of the two solids? Only those can be the parting axis, and then the
   * gap along it is that between the two edges. The test is whether their arcs of normals cross on the unit sphere.
   * Reads firstEdge, and reads secondEdge into place only for a pair that passes half the test: most fail before.
   */
  function makesFace(first, firstAt, second, secondAt) {
    const firstEdges = first.shape.edges;
    const secondEdges = second.shape.edges;
    const leftSide = normalAlong(second, secondEdges[secondAt + EDGE.LEFT], firstEdge);
    const rightSide = normalAlong(second, secondEdges[secondAt + EDGE.RIGHT], firstEdge);
    if (leftSide * rightSide >= 0) return false;
    edgeInto(secondEdge, second, secondAt);
    const firstLeft = normalAlong(first, firstEdges[firstAt + EDGE.LEFT], secondEdge);
    const firstRight = normalAlong(first, firstEdges[firstAt + EDGE.RIGHT], secondEdge);
    return firstLeft * firstRight < 0 && leftSide * firstRight < 0;
  }

  /**
   * Improves parting with an axis across two edges.
   * @complexity O(edges^2) time, a few products for each pair that cannot be an axis
   */
  function searchEdges(first, second, toBeat) {
    const firstEdges = first.shape.edges;
    const secondEdges = second.shape.edges;
    let best = toBeat;
    for (let firstAt = 0; firstAt < firstEdges.length; firstAt += EDGE.STRIDE) {
      edgeInto(firstEdge, first, firstAt);
      for (let secondAt = 0; secondAt < secondEdges.length; secondAt += EDGE.STRIDE) {
        if (!makesFace(first, firstAt, second, secondAt)) continue;
        crossInto(edgeAxis, firstEdge, secondEdge);
        const squared = dot(edgeAxis, edgeAxis);
        if (squared <= PARALLEL_EDGES * dot(firstEdge, firstEdge) * dot(secondEdge, secondEdge)) continue;
        cornerInto(pointScratch, first, firstEdges[firstAt + EDGE.FROM]);
        const outward = dot(edgeAxis, pointScratch) - dot(edgeAxis, first.position);
        const factor = (outward < 0 ? -1 : 1) / Math.sqrt(squared);
        cornerInto(otherVector, second, secondEdges[secondAt + EDGE.FROM]);
        const gap = factor * (dot(edgeAxis, otherVector) - dot(edgeAxis, pointScratch));
        if (gap <= best) continue;
        best = gap;
        parting.kind = AXIS.EDGES;
        parting.gap = gap;
        parting.firstEdge = firstAt;
        parting.secondEdge = secondAt;
        setScaled(parting.axis, edgeAxis, factor);
      }
    }
  }

  /**
   * The axis along which two convex bodies are farthest apart, or least overlapped, written into parting, pointing
   * from the first to the second. Stops as soon as they are known to be farther apart than margin.
   * @complexity O(faces x corners + edges^2) time, makes no object
   */
  function findParting(first, second, margin, preference) {
    searchFaces(first, second);
    parting.kind = AXIS.FIRST_FACE;
    parting.gap = faceFound.gap;
    parting.face = faceFound.face;
    if (parting.gap <= margin) {
      searchFaces(second, first);
      if (faceFound.gap > parting.gap + preference || faceFound.gap > margin) {
        parting.kind = AXIS.SECOND_FACE;
        parting.gap = faceFound.gap;
        parting.face = faceFound.face;
      }
    }
    if (parting.kind === AXIS.FIRST_FACE) faceNormalInto(parting.axis, first, parting.face);
    else {
      faceNormalInto(parting.axis, second, parting.face);
      setScaled(parting.axis, parting.axis, -1);
    }
    if (parting.gap <= margin) searchEdges(first, second, parting.gap + preference);
  }

  /**
   * How far apart two bodies are along an axis from the first to the second: an axis can only understate the gap.
   * @complexity O(corners of both) time
   */
  const gapAlong = (first, second, axis) => lowestAlong(second.points, axis) - highestAlong(first.points, axis);

  // ---- the points of contact between two bodies --------------------------------------------------------------------

  // Two polygons, one being cut into the other. They grow to the largest faces seen and are then reused.
  let polygon = [];
  let cutPolygon = [];
  let polygonSize = 0;
  const faceNormal = makeVector();
  const sideFrom = makeVector();
  const sideTo = makeVector();
  const sideOut = makeVector();

  /**
   * The face of a body that points most against a direction.
   * @complexity O(faces) time
   */
  function opposingFace(record, direction) {
    let best = 0;
    let least = Infinity;
    for (let face = 0; face < record.shape.offsets.length; face++) {
      const reach = normalAlong(record, face, direction);
      if (reach < least) {
        least = reach;
        best = face;
      }
    }
    return best;
  }

  /** @complexity O(corners of one face) time */
  function readPolygon(record, face) {
    const corners = record.shape.faces[face];
    polygonSize = corners.length * VECTOR_LENGTH;
    for (let corner = 0; corner < corners.length; corner++) {
      const from = corners[corner] * VECTOR_LENGTH;
      for (let axis = 0; axis < VECTOR_LENGTH; axis++) polygon[corner * VECTOR_LENGTH + axis] = record.points[from + axis];
    }
  }

  /** One side of the reference face: its first corner, and the direction out of the face across it, not unit. */
  function readSide(record, corners, side) {
    cornerInto(sideFrom, record, corners[side]);
    cornerInto(sideTo, record, corners[side + 1 < corners.length ? side + 1 : 0]);
    setDifference(sideOut, sideTo, sideFrom);
    crossInto(sideOut, sideOut, faceNormal);
  }

  /**
   * Cuts the polygon by the side just read, keeping what is inside it.
   * @complexity O(corners of the polygon) time
   */
  function cutBySide(tolerance) {
    const surface = dot(sideOut, sideFrom) + tolerance * Math.sqrt(dot(sideOut, sideOut));
    let cutSize = 0;
    let before = polygonSize - VECTOR_LENGTH;
    let depthBefore = sideOut[0] * polygon[before] + sideOut[1] * polygon[before + 1] + sideOut[2] * polygon[before + 2] - surface;
    for (let at = 0; at < polygonSize; at += VECTOR_LENGTH) {
      const depth = sideOut[0] * polygon[at] + sideOut[1] * polygon[at + 1] + sideOut[2] * polygon[at + 2] - surface;
      if (depth <= 0 !== depthBefore <= 0) {
        const share = depthBefore / (depthBefore - depth);
        for (let axis = 0; axis < VECTOR_LENGTH; axis++) cutPolygon[cutSize++] = polygon[before + axis] + share * (polygon[at + axis] - polygon[before + axis]);
      }
      if (depth <= 0) {
        for (let axis = 0; axis < VECTOR_LENGTH; axis++) cutPolygon[cutSize++] = polygon[at + axis];
      }
      before = at;
      depthBefore = depth;
    }
    const uncut = polygon;
    polygon = cutPolygon;
    cutPolygon = uncut;
    polygonSize = cutSize;
  }

  /**
   * Where no part of the facing faces overlaps, the corner that will cross first, drawn onto the reference face:
   * the bodies are corner to corner or corner to edge, and still must not pass through each other.
   * @complexity O(corners of one body + corners of one face) time
   */
  function addNearestCorner(manifold, reference, incident, corners, surface) {
    let nearest = Infinity;
    for (let at = 0; at < incident.points.length; at += VECTOR_LENGTH) {
      const height = faceNormal[0] * incident.points[at] + faceNormal[1] * incident.points[at + 1] + faceNormal[2] * incident.points[at + 2];
      if (height >= nearest) continue;
      nearest = height;
      for (let axis = 0; axis < VECTOR_LENGTH; axis++) pointScratch[axis] = incident.points[at + axis];
    }
    const gap = nearest - surface;
    addScaled(pointScratch, faceNormal, -gap / 2);
    for (let side = 0; side < corners.length; side++) {
      readSide(reference, corners, side);
      const outside = dot(sideOut, pointScratch) - dot(sideOut, sideFrom);
      if (outside > 0) addScaled(pointScratch, sideOut, -outside / dot(sideOut, sideOut));
    }
    addContact(manifold, pointScratch[0], pointScratch[1], pointScratch[2], gap);
  }

  /**
   * Contacts of a face with the face of the other body that faces it, cut to lie within it.
   * @complexity O(corners of one face x corners of the other) time
   */
  function addFaceContacts(manifold, reference, incident, face, margin) {
    faceNormalInto(faceNormal, reference, face);
    readPolygon(incident, opposingFace(incident, faceNormal));
    const corners = reference.shape.faces[face];
    for (let side = 0; side < corners.length && polygonSize; side++) {
      readSide(reference, corners, side);
      cutBySide(CLIP_SHARE * manifold.scale);
    }
    cornerInto(sideFrom, reference, corners[0]);
    const surface = dot(faceNormal, sideFrom);
    for (let at = 0; at < polygonSize; at += VECTOR_LENGTH) {
      const x = polygon[at];
      const y = polygon[at + 1];
      const z = polygon[at + 2];
      const gap = faceNormal[0] * x + faceNormal[1] * y + faceNormal[2] * z - surface;
      if (gap > margin) continue;
      // Half way between the surfaces, so the two bodies get impulses on one line and angular momentum is kept.
      addContact(manifold, x - (faceNormal[0] * gap) / 2, y - (faceNormal[1] * gap) / 2, z - (faceNormal[2] * gap) / 2, gap);
    }
    if (!manifold.count) addNearestCorner(manifold, reference, incident, corners, surface);
  }

  const clampToEdge = (share) => Math.min(1, Math.max(0, share));

  /** The contact of two edges: half way between their closest points. */
  function addEdgeContact(manifold, first, second) {
    edgeInto(firstEdge, first, parting.firstEdge);
    edgeInto(secondEdge, second, parting.secondEdge);
    cornerInto(sideFrom, first, first.shape.edges[parting.firstEdge + EDGE.FROM]);
    cornerInto(sideTo, second, second.shape.edges[parting.secondEdge + EDGE.FROM]);
    setDifference(pointScratch, sideFrom, sideTo);
    const firstSquared = dot(firstEdge, firstEdge);
    const secondSquared = dot(secondEdge, secondEdge);
    const between = dot(firstEdge, secondEdge);
    const startAlongFirst = dot(firstEdge, pointScratch);
    const startAlongSecond = dot(secondEdge, pointScratch);
    let firstShare = clampToEdge((between * startAlongSecond - secondSquared * startAlongFirst) / (firstSquared * secondSquared - between * between));
    const secondShare = clampToEdge((between * firstShare + startAlongSecond) / secondSquared);
    firstShare = clampToEdge((between * secondShare - startAlongFirst) / firstSquared);
    addScaled(sideFrom, firstEdge, firstShare);
    addScaled(sideTo, secondEdge, secondShare);
    addContact(manifold, (sideFrom[0] + sideTo[0]) / 2, (sideFrom[1] + sideTo[1]) / 2, (sideFrom[2] + sideTo[2]) / 2, parting.gap);
  }

  function pairManifold(first, second) {
    const slot = second.index - first.index - 1;
    while (first.others.length <= slot) first.others.push(null);
    if (!first.others[slot]) first.others[slot] = makeManifold(first, second, second.index);
    return first.others[slot];
  }

  const centreOffset = makeVector();
  const relativeVelocity = makeVector();

  /** How far apart two bodies can be now and still meet before this step ends, in world units. */
  function lookAheadDistance(solver, first, second) {
    setDifference(relativeVelocity, second.velocity, first.velocity);
    const relativeSpeed = Math.sqrt(dot(relativeVelocity, relativeVelocity));
    const firstRimSpeed = Math.sqrt(dot(first.spin, first.spin)) * first.radius;
    const secondRimSpeed = Math.sqrt(dot(second.spin, second.spin)) * second.radius;
    const bothRimSpeeds = firstRimSpeed + secondRimSpeed;
    // A body that is held still does not fall with the other one, so the other gains speed towards it.
    const oneIsHeldStill = !(first.moves && second.moves);
    const speedGainedFalling = oneIsHeldStill ? solver.gravityStrength * solver.seconds : 0;
    const fastestApproach = relativeSpeed + bothRimSpeeds + speedGainedFalling;
    const travelThisStep = fastestApproach * solver.seconds;
    const smallFixedMargin = CONTACT_MARGIN_SHARE * Math.max(first.radius, second.radius);
    return smallFixedMargin + travelThisStep;
  }

  /** A cheap first test: are the centres farther apart than both radii and the look-ahead? */
  function centresAreTooFarApart(first, second, lookAhead) {
    setDifference(centreOffset, second.position, first.position);
    const distanceSquared = dot(centreOffset, centreOffset);
    const reach = first.radius + second.radius + lookAhead;
    return distanceSquared > reach * reach;
  }

  function forgetManifold(manifold) {
    forgetTouch(manifold);
    return null;
  }

  /** Forgets what two bodies had, without making a manifold for a pair that has never been near. */
  function forgetPair(first, second) {
    const known = first.others[second.index - first.index - 1];
    return known ? forgetManifold(known) : null;
  }

  /**
   * The contacts of a pair along the axis just found, from the bodies or from their poses ahead. Reads parting.
   * @complexity O(corners of one face x corners of the other) time
   */
  function fillContacts(manifold, first, second, largerRadius, margin) {
    setScaled(manifold.normal, parting.axis, -1);
    manifold.scale = largerRadius;
    manifold.count = 0;
    if (parting.kind === AXIS.EDGES) addEdgeContact(manifold, first, second);
    else if (parting.kind === AXIS.FIRST_FACE) addFaceContacts(manifold, first, second, parting.face, margin);
    else addFaceContacts(manifold, second, first, parting.face, margin);
  }

  const closingVelocity = makeVector();
  const rimDirection = makeVector();
  const searchAxis = makeVector();

  /**
   * Poses a body where it would be some seconds into this step with nothing to touch. It turns at the spin the step
   * began with: turnSpinAxis changes that only slightly in one step.
   * @complexity O(corners + faces) time
   */
  function placeAhead(solver, record, seconds) {
    const pose = record.ahead;
    pose.size = record.size;
    setVector(pose.position, record.position);
    addScaled(pose.position, record.velocity, seconds);
    if (record.moves) addScaled(pose.position, solver.fall, seconds);
    setQuaternion(pose.quaternion, record.quaternion);
    turnOn(pose.quaternion, record.spin, seconds);
    placeRecord(pose);
  }

  /** The most that a spin can move any point of a body along an axis, in world units a second, however far it has turned. */
  function fastestRimAlong(record, axis) {
    crossInto(rimDirection, record.spin, axis);
    return Math.sqrt(dot(rimDirection, rimDirection)) * record.radius;
  }

  /** The fastest that the gap along an axis can shrink at any moment of this step, in world units a second. */
  function fastestClosing(solver, first, second, axis) {
    setDifference(closingVelocity, first.velocity, second.velocity);
    if (first.moves) addScaled(closingVelocity, solver.fall, 1);
    if (second.moves) addScaled(closingVelocity, solver.fall, -1);
    const centresClosing = dot(closingVelocity, axis);
    return centresClosing + fastestRimAlong(first, axis) + fastestRimAlong(second, axis);
  }

  /**
   * How far into this step two bodies that are apart now would touch, if nothing pushed them. It goes forward through
   * the step, each time only as far as the gap cannot have closed yet, so it cannot jump over a short touch. There it
   * measures the gap again and goes on. Leaves parting and the poses ahead at that moment.
   * @param {Object} manifold    its partingAxis holds the axis of gapNow
   * @param {number} gapNow      world units, above touchingGap
   * @param {number} touchingGap a gap this small counts as touching, world units
   * @returns {number} seconds into the step, or NEVER. When MEET_SEARCH_PASSES cannot tell, the last moment looked at
   * @complexity O(passes x (faces x corners + edges^2)) time, O(1) when the gap cannot close, makes no object
   */
  function secondsUntilTouch(solver, manifold, gapNow, touchingGap) {
    const { first, second } = manifold;
    setVector(searchAxis, manifold.partingAxis);
    let gap = gapNow;
    let secondsIn = 0;
    for (let pass = 0; pass < MEET_SEARCH_PASSES; pass++) {
      const closing = fastestClosing(solver, first, second, searchAxis);
      const secondsLeft = solver.seconds - secondsIn;
      if (gap > closing * secondsLeft) return NEVER;
      secondsIn += gap / closing;
      placeAhead(solver, first, secondsIn);
      placeAhead(solver, second, secondsIn);
      findParting(first.ahead, second.ahead, Infinity, 0);
      if (parting.gap <= touchingGap) return secondsIn;
      gap = parting.gap;
      setVector(searchAxis, parting.axis);
    }
    return secondsIn;
  }

  /**
   * Does a contact found at the start of the step close by the moment the bodies touch? When they come straight at
   * each other it does. When a spin brings them together it may not: the parts that are nearest now can be moving
   * apart, or closing too slowly, while another corner swings in.
   * @complexity O(contacts of the pair) time
   */
  function anyContactClosesByThen(solver, manifold, secondsIn, touchingGap) {
    const fall = fallAlongNormal(solver, manifold);
    for (let index = 0; index < manifold.count; index++) {
      const contact = manifold.contacts[index];
      const closing = -speedAt(manifold, contact) - fall;
      const closesByThen = closing * secondsIn;
      if (contact.gap <= closesByThen + touchingGap) return true;
    }
    return false;
  }

  /**
   * Puts the contacts where the bodies will touch, with the arms they will have then. Each gap is what closes at
   * that speed by that moment, so the pair is stopped there. Reads parting and the poses ahead as secondsUntilTouch left them.
   * @complexity O(corners of one face x corners of the other) time
   */
  function moveContactsToTouch(solver, manifold, secondsIn, touchingGap) {
    const { first, second } = manifold;
    fillContacts(manifold, first.ahead, second.ahead, manifold.scale, touchingGap);
    const fall = fallAlongNormal(solver, manifold);
    for (let index = 0; index < manifold.count; index++) {
      const contact = manifold.contacts[index];
      setDifference(contact.armFirst, contact.at, first.ahead.position);
      setDifference(contact.armSecond, contact.at, second.ahead.position);
      const closing = -speedAt(manifold, contact) - fall;
      contact.gap = Math.max(0, closing) * secondsIn;
    }
  }

  /**
   * Contacts between two bodies that touch now or could meet during this step.
   * @returns {Object|null} their manifold, or null when they cannot meet in this step
   * @complexity O(1) when far, O(corners) when last step's axis still parts them, else O(faces x corners + edges^2),
   *   and as secondsUntilTouch when a gap is open
   */
  function touchBodies(solver, first, second) {
    const lookAhead = lookAheadDistance(solver, first, second);
    if (centresAreTooFarApart(first, second, lookAhead)) return forgetPair(first, second);

    const manifold = pairManifold(first, second);
    // An axis that has not been found yet is all zero, and along it nothing is apart.
    const gapAlongLastAxis = gapAlong(first, second, manifold.partingAxis);
    if (gapAlongLastAxis > lookAhead) return forgetManifold(manifold);

    const largerRadius = Math.max(first.radius, second.radius);
    findParting(first, second, lookAhead, PREFER_FACE_SHARE * largerRadius);
    setVector(manifold.partingAxis, parting.axis);
    if (parting.gap > lookAhead) return forgetManifold(manifold);

    const gapNow = parting.gap;
    const touchingGap = (manifold.isTouching ? HOLD_SHARE : TOUCH_SHARE) * largerRadius;
    // The contacts are filled first, as the look ahead searches again and so overwrites what parting holds.
    fillContacts(manifold, first, second, largerRadius, lookAhead);
    const gapIsOpen = gapNow > touchingGap;
    if (gapIsOpen) {
      // A gap that is still open only counts if the two bodies really meet.
      const secondsIn = secondsUntilTouch(solver, manifold, gapNow, touchingGap);
      if (secondsIn === NEVER) return forgetManifold(manifold);
      if (!anyContactClosesByThen(solver, manifold, secondsIn, touchingGap)) moveContactsToTouch(solver, manifold, secondsIn, touchingGap);
    }
    activate(solver, manifold);
    return manifold;
  }

  /** The speed of the first body relative to the second along a direction, at a contact, positive when parting. */
  function speedAt(manifold, contact) {
    const { first, second, normal } = manifold;
    crossInto(localVector, first.spin, contact.armFirst);
    crossInto(otherVector, second.spin, contact.armSecond);
    return dot(normal, first.velocity) + dot(normal, localVector) - dot(normal, second.velocity) - dot(normal, otherVector);
  }

  /** What falling for this step adds to the speed at which a pair parts: nothing when both fall. */
  function fallAlongNormal(solver, manifold) {
    const { first, second, normal } = manifold;
    if (first.moves && second.moves) return 0;
    return (first.moves ? 1 : -1) * dot(normal, solver.fall);
  }

  /**
   * Does a moving body touch a resting one by the end of this step? However slowly it does, it changes the weight, the
   * push or the drag on that body. A resting body cannot give way, so it has to be woken and solved with the other.
   * @complexity O(contacts of the pair) time
   */
  function touchesSleeper(solver, manifold) {
    const touchingGap = TOUCH_SHARE * manifold.scale;
    const fall = fallAlongNormal(solver, manifold);
    for (let index = 0; index < manifold.count; index++) {
      const contact = manifold.contacts[index];
      const closing = -speedAt(manifold, contact) - fall;
      const closesByThen = Math.max(0, closing) * solver.seconds;
      if (contact.gap <= touchingGap + closesByThen) return true;
    }
    return false;
  }

  /**
   * Contacts of one pair, unless it was found already. @returns {boolean} whether that woke a resting body
   * @complexity as touchBodies, and as wake for a touch
   */
  function lookAtPair(world, solver, first, second) {
    if (!first.moves && !second.moves) return false;
    const known = first.others[second.index - first.index - 1];
    if (known && known.lastLooked === world.steps) return false;
    const manifold = touchBodies(solver, first, second);
    if (!manifold) return false;
    manifold.lastLooked = world.steps;
    if ((first.moves && second.moves) || !touchesSleeper(solver, manifold)) return false;
    wake(solver, first.moves ? second : first);
    return true;
  }

  /**
   * @returns {boolean} whether a resting body was woken, whose pairs with other sleepers have then to be looked at
   * @complexity O(bodies^2) time, and a search for close pairs
   */
  function lookAtPairs(world, solver) {
    const records = solver.records;
    let hasWoken = false;
    for (let first = 0; first < records.length; first++) {
      for (let second = first + 1; second < records.length; second++) {
        if (lookAtPair(world, solver, records[first], records[second])) hasWoken = true;
      }
    }
    return hasWoken;
  }

  /**
   * Every contact of the step. A body woken by a touch is then looked at against the other sleepers too.
   * @complexity O(bodies^2 + bodies x planes x corners) time: every pair gets a sphere check, close pairs a search
   */
  function findContacts(world, solver) {
    solver.activeCount = 0;
    let mustLookAgain = true;
    while (mustLookAgain) mustLookAgain = lookAtPairs(world, solver);
    for (let index = 0; index < solver.records.length; index++) {
      const record = solver.records[index];
      if (!record.moves) continue;
      for (let planeIndex = 0; planeIndex < world.planes.length; planeIndex++) touchPlane(solver, record, world.planes[planeIndex], planeIndex);
    }
  }

  // ---- groups of touching bodies -----------------------------------------------------------------------------------

  /** @complexity O(depth of the join tree) time */
  function groupOf(records, index) {
    let root = index;
    while (records[root].group !== root) root = records[root].group;
    records[index].group = root;
    return root;
  }

  /**
   * Bodies joined by contacts are one group for bounce, energy and rest. A resting body or a plane joins nothing.
   * @complexity O(bodies + manifolds x depth of the join tree) time
   */
  function gatherGroups(solver) {
    const records = solver.records;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      record.group = index;
      record.hasContact = false;
      record.bounces = false;
      record.canRest = true;
      record.budget = 0;
      record.pressedEnergy = 0;
      record.bounceCross = 0;
      record.bounceEnergy = 0;
    }
    for (let index = 0; index < solver.activeCount; index++) {
      const { first, second } = solver.active[index];
      if (!first.moves || !second.moves) continue;
      const one = groupOf(records, first.index);
      const two = groupOf(records, second.index);
      records[Math.max(one, two)].group = Math.min(one, two);
    }
    for (let index = 0; index < records.length; index++) groupOf(records, index);
    for (let index = 0; index < solver.activeCount; index++) {
      const { first, second } = solver.active[index];
      records[(first.moves ? first : second).group].hasContact = true;
    }
  }

  // ---- forces ------------------------------------------------------------------------------------------------------

  /** Twice the kinetic energy that two motions share: with one motion twice, twice its own kinetic energy. */
  function motionProduct(record, velocity, spin, otherVelocity, otherSpin) {
    turnBackInto(localVector, record.matrix, spin);
    turnInto(localVector, record.shape.inertia, localVector);
    turnBackInto(otherVector, record.matrix, otherSpin);
    return record.mass * dot(velocity, otherVelocity) + record.inertiaScale * dot(localVector, otherVector);
  }

  /**
   * A body with unequal moments turns its spin axis as it spins. The implicit midpoint rule on Euler's equations
   * neither feeds nor drains it; the last scaling removes what is left of the passes' error.
   */
  function turnSpinAxis(record, seconds) {
    const { inertia, inverse, isIsotropic } = record.shape;
    if (isIsotropic) return;
    turnBackInto(localVector, record.matrix, record.spin);
    turnInto(momentum, inertia, localVector);
    const energyBefore = dot(momentum, localVector);
    if (!(energyBefore > 0)) return;
    setVector(spinGuess, localVector);
    for (let pass = 0; pass < MIDPOINT_PASSES; pass++) {
      setScaled(middle, localVector, 1 / 2);
      addScaled(middle, spinGuess, 1 / 2);
      turnInto(momentum, inertia, middle);
      crossInto(momentum, momentum, middle);
      turnInto(momentum, inverse, momentum);
      setVector(spinGuess, localVector);
      addScaled(spinGuess, momentum, seconds);
    }
    turnInto(momentum, inertia, spinGuess);
    setScaled(spinGuess, spinGuess, Math.sqrt(energyBefore / dot(momentum, spinGuess)));
    turnInto(record.spin, record.matrix, spinGuess);
  }

  /** @complexity O(bodies) time */
  function accelerate(solver) {
    for (let index = 0; index < solver.records.length; index++) {
      const record = solver.records[index];
      if (!record.moves) continue;
      record.startEnergy = motionProduct(record, record.velocity, record.spin, record.velocity, record.spin) / 2;
      turnSpinAxis(record, solver.seconds);
      addScaled(record.velocity, solver.fall, 1);
    }
  }

  // ---- impulses ----------------------------------------------------------------------------------------------------

  function prepareRow(manifold, contact, row) {
    const { first, second } = manifold;
    crossInto(row.turnFirst, contact.armFirst, row.direction);
    crossInto(row.turnSecond, contact.armSecond, row.direction);
    turnInto(row.pushFirst, first.inverseInertia, row.turnFirst);
    turnInto(row.pushSecond, second.inverseInertia, row.turnSecond);
    row.stiffness = first.inverseMass + second.inverseMass + dot(row.turnFirst, row.pushFirst) + dot(row.turnSecond, row.pushSecond);
    row.impulse = 0;
  }

  function rowSpeed(first, second, row) {
    return dot(row.direction, first.velocity) + dot(row.turnFirst, first.spin) - dot(row.direction, second.velocity) - dot(row.turnSecond, second.spin);
  }

  function push(first, second, row, impulse) {
    addScaled(first.velocity, row.direction, impulse * first.inverseMass);
    addScaled(first.spin, row.pushFirst, impulse);
    addScaled(second.velocity, row.direction, -impulse * second.inverseMass);
    addScaled(second.spin, row.pushSecond, -impulse);
  }

  /**
   * A body that went slow where nothing holds it up is loose until it is held up or falling: it keeps friction only
   * with what lifts it, and it is solved from nothing each step. Sequential impulses can jam such a body between a
   * floor edge and a neighbour's side, held by friction that only its own last step justifies; with that gone gravity
   * alone topples it, and nothing has to be nudged.
   */
  function isGripless(solver, manifold) {
    const lift = dot(manifold.normal, solver.up);
    return (manifold.first.isLoose && lift < LEAST_LIFT) || (manifold.second.isLoose && -lift < LEAST_LIFT);
  }

  /**
   * The constants of a manifold's contacts for this step, and how fast each closes before anything pushes.
   * @complexity O(contacts of the manifold) time
   */
  function prepareManifold(world, solver, manifold) {
    const { first, second } = manifold;
    const surface = second === solver.immovable ? world.planes[FIRST_PLANE - manifold.other] : second.body;
    manifold.friction = isGripless(solver, manifold) ? 0 : Math.sqrt(first.body.friction * surface.friction);
    manifold.restitution = Math.sqrt(first.body.restitution * surface.restitution);
    manifold.hitSpeed = Math.min(first.moves ? first.hitSpeed : Infinity, second.moves ? second.hitSpeed : Infinity);
    manifold.isSolving = true;
    acrossInto(manifold.along, manifold.across, manifold.normal);
    for (let index = 0; index < manifold.count; index++) {
      const contact = manifold.contacts[index];
      prepareRow(manifold, contact, contact.normal);
      prepareRow(manifold, contact, contact.along);
      prepareRow(manifold, contact, contact.across);
      contact.coupling = dot(contact.along.turnFirst, contact.across.pushFirst) + dot(contact.along.turnSecond, contact.across.pushSecond);
      contact.closing = -rowSpeed(first, second, contact.normal);
      contact.isImpact = contact.closing > manifold.hitSpeed && contact.gap <= contact.closing * solver.seconds;
      // A gap may close in this step and no further; overlap is never pushed out through velocity.
      contact.target = -Math.max(0, contact.gap) / solver.seconds;
    }
  }

  /**
   * Starts each contact that was here last step from the impulses it ended with, so that piles settle in few passes.
   * @complexity O(contacts x kept contacts of the manifold) time
   */
  function startFromKept(manifold) {
    // A loose body starts from nothing: kept impulses are how a jam outlives the push that made it.
    if (!manifold.keptCount || manifold.first.isLoose || manifold.second.isLoose) return;
    const { first, second, kept } = manifold;
    const near = SAME_CONTACT_SHARE * manifold.scale;
    for (let index = 0; index < manifold.count; index++) {
      const contact = manifold.contacts[index];
      turnBackInto(localVector, first.matrix, contact.armFirst);
      let nearest = near * near;
      let found = -1;
      for (let at = 0; at < manifold.keptCount * KEPT.STRIDE; at += KEPT.STRIDE) {
        const x = localVector[0] - kept[at + KEPT.POINT];
        const y = localVector[1] - kept[at + KEPT.POINT + 1];
        const z = localVector[2] - kept[at + KEPT.POINT + 2];
        const squared = x * x + y * y + z * z;
        if (squared >= nearest) continue;
        nearest = squared;
        found = at;
      }
      if (found < 0) continue;
      for (let axis = 0; axis < VECTOR_LENGTH; axis++) otherVector[axis] = kept[found + KEPT.DRAG + axis];
      contact.normal.impulse = kept[found + KEPT.PUSH];
      // Without grip nothing solves the friction rows, so none of last step's friction may be started from.
      if (manifold.friction === 0) otherVector.fill(0);
      contact.along.impulse = dot(otherVector, manifold.along);
      contact.across.impulse = dot(otherVector, manifold.across);
      push(first, second, contact.normal, contact.normal.impulse);
      push(first, second, contact.along, contact.along.impulse);
      push(first, second, contact.across, contact.across.impulse);
    }
  }

  /** Friction across a contact, both directions at once, held inside the cone. @returns {number} the speed it changed */
  function solveFriction(manifold, contact) {
    const { along, across, coupling } = contact;
    const { first, second } = manifold;
    const most = manifold.friction * contact.normal.impulse;
    if (most === 0 && along.impulse === 0 && across.impulse === 0) return 0;
    const alongSpeed = rowSpeed(first, second, along);
    const acrossSpeed = rowSpeed(first, second, across);
    const determinant = along.stiffness * across.stiffness - coupling * coupling;
    let alongWanted = along.impulse - (across.stiffness * alongSpeed - coupling * acrossSpeed) / determinant;
    let acrossWanted = across.impulse - (along.stiffness * acrossSpeed - coupling * alongSpeed) / determinant;
    const squared = alongWanted * alongWanted + acrossWanted * acrossWanted;
    if (squared > most * most) {
      const held = most / Math.sqrt(squared);
      alongWanted *= held;
      acrossWanted *= held;
    }
    const alongChange = alongWanted - along.impulse;
    const acrossChange = acrossWanted - across.impulse;
    along.impulse = alongWanted;
    across.impulse = acrossWanted;
    push(first, second, along, alongChange);
    push(first, second, across, acrossChange);
    return Math.max(Math.abs(alongChange) * along.stiffness, Math.abs(acrossChange) * across.stiffness);
  }

  /** The normal impulse of a contact, which can only push. @returns {number} the speed it changed */
  function solveNormal(manifold, contact) {
    const row = contact.normal;
    const { first, second } = manifold;
    const wanted = Math.max(0, row.impulse - (rowSpeed(first, second, row) - contact.target) / row.stiffness);
    const change = wanted - row.impulse;
    if (change === 0) return 0;
    row.impulse = wanted;
    push(first, second, row, change);
    return Math.abs(change) * row.stiffness;
  }

  /**
   * One pass over the contacts of a manifold. @returns {number} the most it changed a speed
   * @complexity O(contacts of the manifold) time
   */
  function solveManifold(manifold) {
    let change = 0;
    // Friction first, so that the last word in every pass is that bodies do not pass into each other.
    if (manifold.friction > 0) {
      for (let at = 0; at < manifold.count; at++) change = Math.max(change, solveFriction(manifold, manifold.contacts[at]));
    }
    for (let at = 0; at < manifold.count; at++) change = Math.max(change, solveNormal(manifold, manifold.contacts[at]));
    return change;
  }

  /**
   * Sequential impulses over the manifolds being solved.
   * @complexity O(iterations x contacts) time, makes no object
   */
  function solve(solver, iterations) {
    for (let pass = 0; pass < iterations; pass++) {
      let isSolved = true;
      for (let index = 0; index < solver.activeCount; index++) {
        const manifold = solver.active[index];
        if (manifold.isSolving && solveManifold(manifold) > SOLVED_SHARE * manifold.hitSpeed) isSolved = false;
      }
      if (isSolved) return;
    }
  }

  /** @complexity O(iterations x contacts) time */
  function press(world, solver) {
    for (let index = 0; index < solver.activeCount; index++) prepareManifold(world, solver, solver.active[index]);
    for (let index = 0; index < solver.activeCount; index++) startFromKept(solver.active[index]);
    solve(solver, world.iterations);
  }

  // ---- what touched, and what hit ----------------------------------------------------------------------------------

  /**
   * The contact that best says where and how hard a touch began.
   * @complexity O(contacts of the manifold) time
   */
  function firstTouch(manifold) {
    let best = null;
    let bestPushes = false;
    for (let index = 0; index < manifold.count; index++) {
      const contact = manifold.contacts[index];
      const pushes = contact.pressed > 0;
      const isBetter = !best || (pushes && !bestPushes) || (pushes === bestPushes && contact.closing > best.closing);
      if (!isBetter) continue;
      best = contact;
      bestPushes = pushes;
    }
    return best;
  }

  /** @complexity O(contacts of the manifold) time */
  function keepImpulses(manifold, hold) {
    const { first, kept, along, across } = manifold;
    let count = 0;
    for (let index = 0; index < manifold.count; index++) {
      const contact = manifold.contacts[index];
      // An impact's impulse is many times what holds a body up: the next step is better started from nothing.
      if (contact.isImpact || contact.gap > hold || contact.pressed === 0) continue;
      const at = count++ * KEPT.STRIDE;
      turnBackInto(localVector, first.matrix, contact.armFirst);
      for (let axis = 0; axis < VECTOR_LENGTH; axis++) kept[at + KEPT.POINT + axis] = localVector[axis];
      kept[at + KEPT.PUSH] = contact.pressed;
      for (let axis = 0; axis < VECTOR_LENGTH; axis++) kept[at + KEPT.DRAG + axis] = contact.along.impulse * along[axis] + contact.across.impulse * across[axis];
    }
    manifold.keptCount = count;
  }

  /**
   * Marks what touches now and what bounces, and lists the touches that began. @returns {Object[]} Hit rows
   * @complexity O(contacts) time, O(hits) space
   */
  function recordTouches(world, solver) {
    let hits = null;
    for (let index = 0; index < solver.activeCount; index++) {
      const manifold = solver.active[index];
      const { first, second } = manifold;
      const hold = HOLD_SHARE * manifold.scale;
      const near = manifold.isTouching ? hold : TOUCH_SHARE * manifold.scale;
      let touches = false;
      for (let at = 0; at < manifold.count; at++) {
        const contact = manifold.contacts[at];
        contact.pressed = contact.normal.impulse;
        contact.isImpact = contact.isImpact && contact.pressed > 0;
        touches = touches || contact.pressed > 0 || contact.gap <= near;
        if (contact.isImpact) solver.records[(first.moves ? first : second).group].bounces = true;
      }
      if (touches && !manifold.isTouching) {
        const began = firstTouch(manifold);
        hits = hits || [];
        hits.push({ step: world.steps, body: first.index, other: manifold.other, at: [began.at[0], began.at[1], began.at[2]], strength: Math.max(0, began.closing) });
      }
      manifold.isTouching = touches;
      keepImpulses(manifold, hold);
    }
    return hits || NO_HITS;
  }

  // ---- bounce ------------------------------------------------------------------------------------------------------

  /**
   * The pressed velocities are the ones that move the bodies; what follows changes only how they leave.
   * @complexity O(bodies) time
   */
  function keepTravel(solver) {
    for (let index = 0; index < solver.records.length; index++) {
      const record = solver.records[index];
      if (!record.moves) continue;
      setVector(record.travel, record.velocity);
      setVector(record.turning, record.spin);
    }
  }

  /**
   * Returns a share of each impact's closing speed, with friction inside the cone of that second push.
   * @complexity O(iterations x contacts) time
   */
  function bounce(world, solver) {
    let anyBounce = false;
    for (let index = 0; index < solver.activeCount; index++) {
      const manifold = solver.active[index];
      const { first, second } = manifold;
      manifold.isSolving = solver.records[(first.moves ? first : second).group].bounces;
      if (!manifold.isSolving) continue;
      anyBounce = true;
      for (let at = 0; at < manifold.count; at++) {
        const contact = manifold.contacts[at];
        if (contact.isImpact) contact.target = manifold.restitution * contact.closing;
        else if (contact.pressed > 0) contact.target = 0;
        else contact.target = -Math.max(0, contact.gap + rowSpeed(first, second, contact.normal) * solver.seconds) / solver.seconds;
        contact.normal.impulse = 0;
        contact.along.impulse = 0;
        contact.across.impulse = 0;
      }
    }
    if (anyBounce) solve(solver, world.iterations);
  }

  // ---- moving ------------------------------------------------------------------------------------------------------

  /**
   * Advances a pose. The turn (turnOn) is the exact rotation about the spin axis whose half-angle tangent is
   * spin x time / 2: it needs no trigonometry and, as it is about that axis, leaves the spin's kinetic energy exactly as it was.
   * @complexity O(corners + faces) time
   */
  function moveBody(record, seconds) {
    addScaled(record.position, record.travel, seconds);
    record.shift.fill(0);
    turnOn(record.quaternion, record.turning, seconds);
    placeRecord(record);
  }

  /** Turns a quaternion on at a spin for some seconds, in place. */
  function turnOn(quaternion, spin, seconds) {
    setScaled(localVector, spin, seconds / 2);
    const half = localVector;
    const x = quaternion[0] + half[0] * quaternion[SCALAR] + half[1] * quaternion[2] - half[2] * quaternion[1];
    const y = quaternion[1] + half[1] * quaternion[SCALAR] + half[2] * quaternion[0] - half[0] * quaternion[2];
    const z = quaternion[2] + half[2] * quaternion[SCALAR] + half[0] * quaternion[1] - half[1] * quaternion[0];
    const scalar = quaternion[SCALAR] - dot(half, quaternion);
    const perLength = 1 / Math.sqrt(x * x + y * y + z * z + scalar * scalar);
    quaternion[0] = x * perLength;
    quaternion[1] = y * perLength;
    quaternion[2] = z * perLength;
    quaternion[SCALAR] = scalar * perLength;
  }

  /** @complexity O(bodies x (corners + faces)) time */
  function moveBodies(solver) {
    for (let index = 0; index < solver.records.length; index++) {
      if (solver.records[index].moves) moveBody(solver.records[index], solver.seconds);
    }
  }

  // ---- separation --------------------------------------------------------------------------------------------------

  /**
   * Moves a body, corners and all, without turning it.
   * @complexity O(corners) time
   */
  function shiftBody(record, direction, distance) {
    addScaled(record.position, direction, distance);
    addScaled(record.shift, direction, distance);
    const points = record.points;
    for (let at = 0; at < points.length; at += VECTOR_LENGTH) {
      points[at] += direction[0] * distance;
      points[at + 1] += direction[1] * distance;
      points[at + 2] += direction[2] * distance;
    }
  }

  /**
   * Moves two bodies apart along their axis of least overlap, the lighter the further, which leaves exactly the slop.
   * The axis of this step's contact is tried first: bodies are no deeper in each other than along any one axis.
   * @returns {boolean} whether it moved them
   * @complexity O(corners) time, and a search of axes when they overlap
   */
  function separatePair(first, second) {
    setDifference(localVector, second.position, first.position);
    const reach = first.radius + second.radius;
    if (dot(localVector, localVector) >= reach * reach) return false;
    const larger = Math.max(first.radius, second.radius);
    const deepestLeft = -PAIR_SLOP_SHARE * larger;
    const known = first.others[second.index - first.index - 1];
    if (known && gapAlong(first, second, known.partingAxis) >= deepestLeft) return false;
    findParting(first, second, 0, 0);
    if (parting.gap >= deepestLeft) return false;
    const perInverseMass = (deepestLeft - parting.gap) / (first.inverseMass + second.inverseMass);
    shiftBody(first, parting.axis, -perInverseMass * first.inverseMass);
    shiftBody(second, parting.axis, perInverseMass * second.inverseMass);
    return true;
  }

  /**
   * Lifts a body's deepest corner out of a plane, to the slop. @returns {boolean} whether it moved it
   * @complexity O(corners) time
   */
  function separateFromPlane(record, plane) {
    const { normal, offset } = plane;
    if (dot(normal, record.position) - offset >= record.radius) return false;
    const depth = offset - lowestAlong(record.points, normal) - PLANE_SLOP_SHARE * record.radius;
    if (depth <= 0) return false;
    shiftBody(record, normal, depth);
    return true;
  }

  /**
   * Only a body that a contact pushed can have left the path it was forecast along. One with no contact moved exactly
   * as forecast, so it cannot overlap, and no separation may cover for a forecast that missed it.
   */
  const leftForecast = (records, record) => record.moves && records[record.group].hasContact;

  /**
   * @returns {boolean} whether any pair was moved
   * @complexity O(bodies^2) time, and separatePair for close pairs
   */
  function separateAllPairs(records) {
    let moved = false;
    for (let firstIndex = 0; firstIndex < records.length; firstIndex++) {
      const first = records[firstIndex];
      for (let secondIndex = firstIndex + 1; secondIndex < records.length; secondIndex++) {
        const second = records[secondIndex];
        if ((leftForecast(records, first) || leftForecast(records, second)) && separatePair(first, second)) moved = true;
      }
    }
    return moved;
  }

  /**
   * Takes out the overlap a straight-line forecast cannot see: a corner that swings in on the spin an impact has just
   * given. Positions alone move, so nothing is thrown by it, and what it lifts is paid for in the next stage. It looks
   * at the true poses, so the bounds on overlap hold whatever the solver left. Planes come last in each pass: theirs
   * is the tighter bound.
   * @complexity O(passes x (bodies^2 + bodies x planes x corners)) time, and a search of axes for a pair that overlaps
   */
  function separate(world, solver) {
    const records = solver.records;
    for (let pass = 0; pass < SEPARATION_PASSES; pass++) {
      let moved = separateAllPairs(records);
      for (let index = 0; index < records.length; index++) {
        const record = records[index];
        // A body pushed onto a plane by the pair pass has left its forecast as surely as one a contact pushed.
        if (!record.moves || (!leftForecast(records, record) && dot(record.shift, record.shift) === 0)) continue;
        for (let plane = 0; plane < world.planes.length; plane++) {
          if (separateFromPlane(record, world.planes[plane])) moved = true;
        }
      }
      if (!moved) return;
    }
  }

  // ---- energy ------------------------------------------------------------------------------------------------------

  const bounceVelocity = makeVector();
  const bounceSpin = makeVector();

  /** @complexity O(bodies) time */
  function totalGroupEnergy(world, solver) {
    for (let index = 0; index < solver.records.length; index++) {
      const record = solver.records[index];
      if (!record.moves) continue;
      const group = solver.records[record.group];
      if (!group.hasContact) continue;
      const fell = dot(world.gravity, record.travel) * solver.seconds + dot(world.gravity, record.shift);
      group.budget += record.startEnergy + record.mass * (fell + ENERGY_SLACK_SHARE * solver.gravityStrength * record.radius);
      group.pressedEnergy += motionProduct(record, record.travel, record.turning, record.travel, record.turning) / 2;
      if (!group.bounces) continue;
      setDifference(bounceVelocity, record.velocity, record.travel);
      setDifference(bounceSpin, record.spin, record.turning);
      group.bounceCross += motionProduct(record, record.travel, record.turning, bounceVelocity, bounceSpin);
      group.bounceEnergy += motionProduct(record, bounceVelocity, bounceSpin, bounceVelocity, bounceSpin) / 2;
    }
  }

  /**
   * The largest share of a group's bounce its energy allows: the larger root of the kinetic energy as a quadratic
   * in that share, held to 0 to 1.
   */
  function bounceShare(group) {
    const { pressedEnergy, bounceCross, bounceEnergy, budget } = group;
    if (!group.bounces || bounceEnergy === 0) return 1;
    if (pressedEnergy + bounceCross + bounceEnergy <= budget) return 1;
    const twiceEnergy = 2 * bounceEnergy;
    const discriminant = bounceCross * bounceCross - 2 * twiceEnergy * (pressedEnergy - budget);
    if (discriminant < 0) return 0;
    return Math.min(1, Math.max(0, (Math.sqrt(discriminant) - bounceCross) / twiceEnergy));
  }

  /**
   * A body the separation moved answers for its energy, as one that was struck by a body it had no contact with.
   * @complexity O(bodies) time
   */
  function countShifted(solver) {
    for (let index = 0; index < solver.records.length; index++) {
      const record = solver.records[index];
      if (record.moves && dot(record.shift, record.shift) > 0) solver.records[record.group].hasContact = true;
    }
  }

  /**
   * Bounce shared among several contacts with friction can return more energy than the impact had, and separation
   * lifts bodies. Neither may feed the world: a group gets less bounce, or less speed, before it gets more energy.
   * @complexity O(bodies) time
   */
  function limitEnergy(world, solver) {
    countShifted(solver);
    totalGroupEnergy(world, solver);
    for (let index = 0; index < solver.records.length; index++) {
      const record = solver.records[index];
      if (!record.moves) continue;
      const group = solver.records[record.group];
      if (!group.hasContact) continue;
      const share = bounceShare(group);
      if (share < 1) {
        setDifference(bounceVelocity, record.velocity, record.travel);
        setDifference(bounceSpin, record.spin, record.turning);
        setVector(record.velocity, record.travel);
        setVector(record.spin, record.turning);
        addScaled(record.velocity, bounceVelocity, share);
        addScaled(record.spin, bounceSpin, share);
      }
      const energyNow = group.pressedEnergy + share * (group.bounceCross + share * group.bounceEnergy);
      if (energyNow <= group.budget) continue;
      const slowing = Math.sqrt(Math.max(0, group.budget) / energyNow);
      setScaled(record.velocity, record.velocity, slowing);
      setScaled(record.spin, record.spin, slowing);
    }
  }

  // ---- rest --------------------------------------------------------------------------------------------------------

  // Where a body's supports lie, as seen looking along gravity from its centre of mass. Reused.
  const patch = [];
  const footing = { count: 0, planes: 0, plane: null, bodies: 0, lift: 0, grip: 0 };

  /**
   * Is the centre of mass above the convex patch of the support points, at least this far inside it (or, below 0, at
   * most that far outside)? A point or a line of points is no patch, however near it the centre is.
   * @complexity O(points^3) time, for a body that is slow enough to rest
   */
  function isOverPatch(count, leastInside, margin, tolerance) {
    let hasWidth = false;
    for (let from = 0; from < count; from += 2) {
      for (let to = 0; to < count; to += 2) {
        const runX = patch[to] - patch[from];
        const runY = patch[to + 1] - patch[from + 1];
        const run = Math.sqrt(runX * runX + runY * runY);
        if (run <= margin) continue;
        let isSide = true;
        let widest = 0;
        for (let point = 0; point < count && isSide; point += 2) {
          const inward = runX * (patch[point + 1] - patch[from + 1]) - runY * (patch[point] - patch[from]);
          isSide = inward >= -tolerance * run;
          widest = Math.max(widest, inward);
        }
        if (!isSide) continue;
        if (runY * patch[from] - runX * patch[from + 1] < leastInside * run) return false;
        hasWidth = hasWidth || widest > margin * run;
      }
    }
    return hasWidth;
  }

  /**
   * Adds to the patch and the footing the contacts of one manifold that are near enough to hold a body up.
   * @complexity O(contacts of the manifold) time
   */
  function addFooting(solver, record, manifold, near) {
    const { first, second, normal } = manifold;
    const isFirst = first === record;
    let touches = false;
    for (let at = 0; at < manifold.count; at++) {
      const contact = manifold.contacts[at];
      if (contact.gap > near) continue;
      touches = true;
      const arm = isFirst ? contact.armFirst : contact.armSecond;
      patch[footing.count++] = dot(arm, solver.horizontal);
      patch[footing.count++] = dot(arm, solver.sideways);
    }
    if (!touches) return;
    const lift = (isFirst ? 1 : -1) * dot(normal, solver.up);
    footing.lift = Math.max(footing.lift, lift);
    // The most that friction here can slow the body, less what the slope speeds it up by, as a share of gravity.
    const slope = Math.sqrt(Math.max(0, 1 - lift * lift));
    footing.grip = Math.max(footing.grip, manifold.friction * lift - slope);
    if (second === solver.immovable) {
      footing.planes++;
      footing.plane = normal;
    } else footing.bodies++;
  }

  /**
   * Gathers what touches a body into patch and the footing scratch.
   * @complexity O(manifolds + contacts of the body) time
   */
  function gatherFooting(solver, record) {
    footing.count = 0;
    footing.planes = 0;
    footing.bodies = 0;
    footing.lift = 0;
    footing.grip = 0;
    const near = SUPPORT_SHARE * record.radius;
    for (let index = 0; index < solver.activeCount; index++) {
      const manifold = solver.active[index];
      if (manifold.first === record || manifold.second === record) addFooting(solver, record, manifold, near);
    }
  }

  /**
   * Held up from below with the centre of mass over the patch of what touches it, which takes in a neighbour that
   * leans on it, as that pins it. On one surface the centre must be clearly inside, or the body is balanced. Propped
   * between two surfaces it may be on the border of the patch, once it is truly still: the centre then often lies just
   * on the line from a floor corner to the opposite corner on a wall. Alone on one plane a face must be flat on it,
   * which is asked of the pose itself: the gaps of a very narrow face could all be small while it still leans.
   * @complexity O(points^3 + manifolds + faces) time
   */
  function isStable(solver, record) {
    gatherFooting(solver, record);
    if (footing.lift < LEAST_LIFT) return false;
    const margin = BALANCE_SHARE * record.radius;
    const isPropped = footing.planes + footing.bodies > 1 && record.isStill;
    if (!isOverPatch(footing.count, isPropped ? -margin : margin, margin, CLIP_SHARE * record.radius)) return false;
    if (footing.planes !== 1 || footing.bodies) return true;
    const face = Kit.solid.faceAlong(record.solid, record.quaternion, [-footing.plane[0], -footing.plane[1], -footing.plane[2]]);
    const at = face * VECTOR_LENGTH;
    for (let axis = 0; axis < VECTOR_LENGTH; axis++) localVector[axis] = record.shape.normals[at + axis];
    turnInto(localVector, record.matrix, localVector);
    crossInto(otherVector, localVector, footing.plane);
    return dot(otherVector, otherVector) <= FLAT_SINE * FLAT_SINE;
  }

  /**
   * May a body be frozen at this speed without a jump that can be seen? It may when it is still, or when friction with
   * what holds it up would stop it at once. Not when it coasts, or gains speed on a slope too slippery to hold it. Reads
   * footing as isStable left it.
   */
  function canStop(solver, record, speed) {
    if (record.isStill) return true;
    const stoppingTime = STOP_TIME_SHARE * record.restSeconds;
    return speed <= footing.grip * solver.gravityStrength * stoppingTime;
  }

  function freeze(record) {
    record.isAsleep = true;
    record.body.resting = true;
    record.slowSeconds = 0;
    record.velocity.fill(0);
    record.spin.fill(0);
  }

  /** The other body of a manifold, for one of its two; null when that is a plane or the body is in neither place. */
  function neighbourIn(solver, manifold, record) {
    if (manifold.second === solver.immovable) return null;
    if (manifold.first === record) return manifold.second;
    return manifold.second === record ? manifold.first : null;
  }

  /** @complexity O(manifolds) time */
  function rememberSupports(solver, record) {
    record.supports.length = 0;
    for (let index = 0; index < solver.activeCount; index++) {
      const manifold = solver.active[index];
      const neighbour = neighbourIn(solver, manifold, record);
      if (neighbour && manifold.isTouching) record.supports.push(neighbour.index);
    }
  }

  /**
   * A group rests all at once, or a body would freeze on a neighbour that then moves away. Each body in it must have
   * been slow for long enough, and be held up, and be able to stop without a visible jump (canStop).
   * @complexity O(bodies) time, plus the check of support for bodies that have been slow long enough
   */
  function restWhatSettled(solver) {
    const records = solver.records;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (!record.moves) continue;
      const group = records[record.group];
      const speed = Math.sqrt(dot(record.velocity, record.velocity)) + Math.sqrt(dot(record.spin, record.spin)) * record.radius;
      record.isStill = speed < record.stillSpeed;
      record.slowSeconds = speed < record.slowSpeed ? record.slowSeconds + solver.seconds : 0;
      if (speed > record.hitSpeed) record.isLoose = false;
      if (record.slowSeconds < record.restSeconds) group.canRest = false;
      else {
        record.isLoose = !isStable(solver, record);
        // Slow is not enough to freeze: what still slides, or gains speed on a slope, is slow at first too.
        if (record.isLoose || !canStop(solver, record, speed)) group.canRest = false;
      }
    }
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (!record.moves || !records[record.group].canRest) continue;
      rememberSupports(solver, record);
      freeze(record);
    }
  }

  /** @complexity O(bodies) time */
  function writeBodies(solver) {
    for (let index = 0; index < solver.records.length; index++) {
      const record = solver.records[index];
      if (!record.moves) continue;
      const body = record.body;
      setVector(body.position, record.position);
      setQuaternion(body.quaternion, record.quaternion);
      setVector(body.velocity, record.velocity);
      setVector(body.spin, record.spin);
    }
  }

  // ---- checking what callers give ----------------------------------------------------------------------------------

  const refusal = (where, cause, fix) => new Error('Kit.rigid.' + where + ': ' + cause + '; ' + fix);
  const isPositive = (value) => Number.isFinite(value) && value > 0;
  const isList = (value, length) => !!value && value.length === length && Array.from(value).every(Number.isFinite);
  const isUnit = (list) => Math.abs(Math.sqrt(list.reduce((sum, part) => sum + part * part, 0)) - 1) <= UNIT_TOLERANCE;

  /** @complexity O(keys given x keys known) time */
  function checkKeys(where, given, kind) {
    if (!given || typeof given !== 'object') throw refusal(where, 'the ' + kind + ' options are not an object', 'pass { ' + KNOWN_KEYS[kind].join(', ') + ' }');
    const unknown = Object.keys(given).filter((key) => !KNOWN_KEYS[kind].includes(key));
    if (unknown.length) throw refusal(where, 'unknown ' + kind + ' option "' + unknown[0] + '"', 'the options are ' + KNOWN_KEYS[kind].join(', '));
  }

  function readVector(where, name, value) {
    if (!isList(value, VECTOR_LENGTH)) throw refusal(where, name + ' is not three finite numbers', 'write ' + name + ' as [x, y, z]');
    return Array.from(value);
  }

  function readPositive(where, name, value) {
    if (!isPositive(value)) throw refusal(where, name + ' must be a number above 0, got ' + value, 'pass a positive ' + name);
    return value;
  }

  function readSurface(where, { friction, restitution }) {
    if (!(Number.isFinite(friction) && friction >= 0)) throw refusal(where, 'friction must be 0 or more, got ' + friction, 'pass 0 for ice, about 0.4 for resin on felt');
    if (!(Number.isFinite(restitution) && restitution >= 0 && restitution <= 1)) throw refusal(where, 'restitution must be from 0 to 1, got ' + restitution, 'pass 0 for no bounce, 1 for all of it');
    return { friction, restitution };
  }

  function readPlane(given, index, fallback) {
    checkKeys('world', given, 'plane');
    const normal = readVector('world', 'normal of plane ' + index, given.normal);
    if (!isUnit(normal)) throw refusal('world', 'the normal of plane ' + index + ' is not unit length', 'divide it by its length, as [0, 1, 0] is for a floor');
    if (!Number.isFinite(given.offset)) throw refusal('world', 'the offset of plane ' + index + ' is not a finite number', 'pass normal . (any point on the plane), 0 for a floor at y = 0');
    const { friction = fallback.friction, restitution = fallback.restitution } = given;
    return { normal, offset: given.offset, ...readSurface('world', { friction, restitution }) };
  }

  function isSolid(solid) {
    const lists = solid ? ['vertices', 'faces', 'normals', 'offsets', 'edges'] : [];
    return lists.length > 0 && lists.every((key) => Array.isArray(solid[key])) && isList(solid.inertia, TENSOR_LENGTH) && isPositive(solid.radius);
  }

  function solverOf(world, where) {
    if (!world || !world.solver || !Array.isArray(world.bodies)) throw refusal(where, 'that is not a world', 'make one with Kit.rigid.world({ planes })');
    return world.solver;
  }

  // ---- the interface -----------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} Plane  an immovable half-space: points with normal . p < offset are inside the wall
   * @property {number[]} normal  unit, pointing into the open space
   * @property {number} offset
   * @property {number} [friction]     defaults to the world's
   * @property {number} [restitution]  defaults to the world's
   */

  /**
   * @typedef {Object} World  Plain data you may read and edit. Editing gravity, a plane or a body's friction wakes
   *   nothing: set resting = false on what should feel it.
   * @property {number[]} gravity  units/s^2
   * @property {number} stepSeconds
   * @property {Plane[]} planes
   * @property {Body[]} bodies
   * @property {number} steps  taken so far
   * @property {number} iterations  most solver passes in a step
   * @property {number} friction  what planes and bodies get unless told
   * @property {number} restitution  likewise
   * @property {Object} solver  the kit's own: read nothing from it, and change nothing in it
   */

  /**
   * @typedef {Object} Body  Change velocity, spin or pose as you like; that wakes a resting body, as resting = false does.
   *   Only a step puts a body to rest.
   * @property {Object} solid  a Kit.solid Solid
   * @property {number} size  world units per solid unit
   * @property {number} mass
   * @property {number[]} position
   * @property {number[]} quaternion  [x, y, z, w]
   * @property {number[]} velocity  units/s
   * @property {number[]} spin  rad/s, in the world's frame
   * @property {number} friction  with the other surface's: the square root of the product
   * @property {number} restitution  with the other surface's: the square root of the product
   * @property {boolean} resting
   */

  /**
   * @typedef {Object} Hit  a contact that began in a step, not one that persists
   * @property {number} step  world.steps when the step that found it began
   * @property {number} body  index in world.bodies
   * @property {number} other  index of the other body, or -1 - planeIndex
   * @property {number[]} at  world point
   * @property {number} strength  closing speed along the normal, units/s
   */

  /**
   * An empty world.
   * @param {{gravity?: number[], stepSeconds?: number, planes?: Plane[], friction?: number, restitution?: number, iterations?: number}} [options]
   *   gravity defaults to [0, -9.8, 0], stepSeconds to 1/240, friction to 0.4, restitution to 0.35, iterations to 16
   * @returns {World}
   * @throws {Error} for an unknown option, a plane whose normal is not unit, or a number out of range
   * @complexity O(planes) time and space
   * @example const world = Kit.rigid.world({ planes: [{ normal: [0, 1, 0], offset: 0 }] });
   */
  function world(options = {}) {
    checkKeys('world', options, 'world');
    const { gravity = WORLD_DEFAULTS.gravity, stepSeconds = WORLD_DEFAULTS.stepSeconds, planes = [] } = options;
    const { friction = WORLD_DEFAULTS.friction, restitution = WORLD_DEFAULTS.restitution, iterations = WORLD_DEFAULTS.iterations } = options;
    if (!Array.isArray(planes)) throw refusal('world', 'planes must be a list', 'pass [{ normal, offset }, ...]');
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > MOST_ITERATIONS) {
      throw refusal('world', 'iterations must be a whole number from 1 to ' + MOST_ITERATIONS + ', got ' + iterations, 'leave it out unless tall piles sag');
    }
    const surface = readSurface('world', { friction, restitution });
    return {
      gravity: readVector('world', 'gravity', gravity),
      stepSeconds: readPositive('world', 'stepSeconds', stepSeconds),
      planes: planes.map((plane, index) => readPlane(plane, index, surface)),
      ...surface,
      iterations,
      bodies: [],
      steps: 0,
      solver: makeSolver(),
    };
  }

  /**
   * Adds a body to a world, moving as given.
   * @param {World} inWorld
   * @param {{solid: Object, position: number[], size?: number, mass?: number, quaternion?: number[], velocity?: number[], spin?: number[], friction?: number, restitution?: number}} options
   *   size and mass default to 1, quaternion to no turn, velocity and spin to none, friction and restitution to the world's
   * @returns {Body} the body now in world.bodies
   * @throws {Error} for an unknown option, no solid, no position, a size or mass not above 0, or a quaternion not unit
   * @complexity O(edges x faces x corners) time the first time a solid is used, O(corners + faces) after
   * @example Kit.rigid.body(world, { solid: Kit.solid.SHAPES.cube, size: 0.5, position: [0, 2, 0], spin: [4, 1, 0] });
   */
  function addBody(inWorld, options) {
    const solver = solverOf(inWorld, 'body');
    checkKeys('body', options, 'body');
    const { solid, size = 1, mass = 1, position, quaternion = [0, 0, 0, 1], velocity = [0, 0, 0], spin = [0, 0, 0] } = options;
    const { friction = inWorld.friction, restitution = inWorld.restitution } = options;
    if (!isSolid(solid)) throw refusal('body', 'solid is missing or is not a Solid', 'pass one from Kit.solid, such as Kit.solid.SHAPES.cube or Kit.solid.box([1, 1, 1])');
    if (!isList(quaternion, QUATERNION_LENGTH) || !isUnit(Array.from(quaternion))) {
      throw refusal('body', 'quaternion is not four numbers of unit length', 'pass [x, y, z, w], [0, 0, 0, 1] for no turn');
    }
    const added = {
      solid,
      size: readPositive('body', 'size', size),
      mass: readPositive('body', 'mass', mass),
      position: readVector('body', 'position', position),
      quaternion: Array.from(quaternion),
      velocity: readVector('body', 'velocity', velocity),
      spin: readVector('body', 'spin', spin),
      ...readSurface('body', { friction, restitution }),
      resting: false,
    };
    solver.records.push(makeRecord(added, shapeOf(solid), inWorld.bodies.length));
    inWorld.bodies.push(added);
    return added;
  }

  /**
   * Advances a world exactly one fixed step, in place. The measured hot path: no object or list is made in the steady state.
   * @param {World} inWorld
   * @returns {Hit[]} contacts that began in this step; a frozen empty list when none did
   * @complexity O(bodies^2 + close pairs x looks x (faces x corners + edges^2) + iterations x contacts) time, looks
   *   being 1 or, for a pair with an open gap, up to MEET_SEARCH_PASSES more; resting bodies cost a comparison each, and
   *   their pairs a sphere check against what moves
   * @example for (const hit of Kit.rigid.step(world)) playKnock(hit.at, hit.strength);
   */
  function step(inWorld) {
    const solver = solverOf(inWorld, 'step');
    let hits = NO_HITS;
    if (readWorld(inWorld, solver)) {
      findContacts(inWorld, solver);
      gatherGroups(solver);
      accelerate(solver);
      press(inWorld, solver);
      hits = recordTouches(inWorld, solver);
      keepTravel(solver);
      bounce(inWorld, solver);
      moveBodies(solver);
      separate(inWorld, solver);
      limitEnergy(inWorld, solver);
      restWhatSettled(solver);
      writeBodies(solver);
    }
    inWorld.steps++;
    return hits;
  }

  /**
   * Whether every body is resting and the caller has changed none since. It makes the check that the next step makes,
   * so it is false at once after an edit, while the resting flags still wait for that step.
   * @param {World} inWorld
   * @returns {boolean}
   * @complexity O(bodies) time
   */
  function isResting(inWorld) {
    const solver = solverOf(inWorld, 'isResting');
    if (!hasRecordsOf(inWorld, solver)) return false;
    for (let index = 0; index < solver.records.length; index++) {
      const record = solver.records[index];
      if (!record.isAsleep || isDisturbed(record)) return false;
    }
    return true;
  }

  /**
   * Steps until every body rests, or for mostSteps. Called again it carries on, to the same bytes as one call.
   * @param {World} inWorld
   * @param {{mostSteps: number}} options
   * @returns {{steps: number, rested: boolean, hits: Hit[]}} steps being those this call took
   * @complexity O(steps taken x a step) time, O(hits) space
   * @example const { rested, hits } = Kit.rigid.settle(world, { mostSteps: 3600 });
   */
  function settle(inWorld, options) {
    solverOf(inWorld, 'settle');
    checkKeys('settle', options, 'settle');
    const { mostSteps } = options;
    if (!Number.isInteger(mostSteps) || mostSteps < 0) throw refusal('settle', 'mostSteps must be a whole number, 0 or more, got ' + mostSteps, 'pass { mostSteps: 3600 } for up to 15 seconds');
    const hits = [];
    let steps = 0;
    while (steps < mostSteps && !isResting(inWorld)) {
      const began = step(inWorld);
      for (let index = 0; index < began.length; index++) hits.push(began[index]);
      steps++;
    }
    return { steps, rested: isResting(inWorld), hits };
  }

  /**
   * A record of a body as it is now, apart from any solver.
   * @complexity O(corners + faces) time and space
   */
  function recordNow(body, index) {
    const record = makeRecord(body, shapeOf(body.solid), index);
    readBody(record);
    return record;
  }

  /**
   * Kinetic energy plus potential energy against gravity, zero potential at the origin. For tests and tuning.
   * @param {World} inWorld
   * @returns {number} mass x units^2 / s^2
   * @complexity O(bodies x (corners + faces)) time
   */
  function energy(inWorld) {
    solverOf(inWorld, 'energy');
    return inWorld.bodies.map(recordNow).reduce((total, record) => {
      const kinetic = motionProduct(record, record.velocity, record.spin, record.velocity, record.spin) / 2;
      return total + kinetic - record.mass * dot(inWorld.gravity, record.position);
    }, 0);
  }

  /**
   * The deepest overlap now, body with plane or body with body, measured afresh from the poses.
   * @param {World} inWorld
   * @returns {number} world units, 0 when nothing overlaps
   * @complexity O(bodies x planes x corners + bodies^2 x (faces x corners + edges^2)) time
   */
  function deepest(inWorld) {
    solverOf(inWorld, 'deepest');
    const records = inWorld.bodies.map(recordNow);
    let depth = 0;
    records.forEach((record, index) => {
      inWorld.planes.forEach(({ normal, offset }) => {
        depth = Math.max(depth, offset - lowestAlong(record.points, normal));
      });
      records.slice(index + 1).forEach((other) => {
        findParting(record, other, 0, 0);
        depth = Math.max(depth, -parting.gap);
      });
    });
    return depth;
  }

  /**
   * What a manifold carries from step to step, in a manifold of the copy.
   * @complexity O(kept contacts) time and space
   */
  function copyManifold(from, first, second) {
    if (!from) return null;
    const into = makeManifold(first, second, from.other);
    into.isTouching = from.isTouching;
    into.keptCount = from.keptCount;
    into.kept = from.kept.slice();
    into.lastLooked = from.lastLooked;
    into.partingAxis.set(from.partingAxis);
    return into;
  }

  /**
   * What a record carries from step to step, in a record of the copy.
   * @complexity O(manifolds + corners + faces) time and space
   */
  function copyMemory(from, into, solver) {
    into.isAsleep = from.isAsleep;
    into.slowSeconds = from.slowSeconds;
    into.isLoose = from.isLoose;
    into.supports = from.supports.slice();
    into.walls = from.walls.map((manifold) => copyManifold(manifold, into, solver.immovable));
    into.others = from.others.map((manifold, slot) => copyManifold(manifold, into, solver.records[into.index + slot + 1]));
    if (!from.isAsleep) return;
    into.position.set(from.position);
    into.quaternion.set(from.quaternion);
    into.size = from.size;
    into.radius = from.radius;
    into.mass = from.mass;
    into.inertiaScale = from.inertiaScale;
    placeRecord(into);
  }

  /**
   * An independent world in the same state: a preview, a what-if. The two step to the same bytes.
   * @param {World} inWorld
   * @returns {World}
   * @complexity O(bodies x (bodies + planes + corners)) time and space
   * @example const preview = Kit.rigid.copy(world); Kit.rigid.settle(preview, { mostSteps: 3600 });
   */
  function copy(inWorld) {
    const source = solverOf(inWorld, 'copy');
    const solver = makeSolver();
    const bodies = inWorld.bodies.map((body) => ({ ...body, position: [...body.position], quaternion: [...body.quaternion], velocity: [...body.velocity], spin: [...body.spin] }));
    solver.records = bodies.map((body, index) => makeRecord(body, shapeOf(body.solid), index));
    // A list of bodies edited by hand has no memory to carry: the first step of either world wakes all of it.
    if (hasRecordsOf(inWorld, source)) source.records.forEach((record, index) => copyMemory(record, solver.records[index], solver));
    return { ...inWorld, gravity: [...inWorld.gravity], planes: inWorld.planes.map((plane) => ({ ...plane, normal: [...plane.normal] })), bodies, solver };
  }

  Kit.rigid = { world, body: addBody, step, settle, isResting, energy, deepest, copy };
})();
