/**
 * Kit solid: convex solids as plain data. A piece (a die, a tile, a coin, a block) is a list of vertices, the faces
 * through them, and what follows from those: normals, edges, volume, inertia, and every way the solid can be turned
 * onto itself. Collision, throwing, drawing and relabelling all read this one geometry.
 *
 * Owns:  `Kit.solid.hull` (a solid from points), `box`, `prism`, `SHAPES` (the six standard dice shapes),
 *        `rotations` (the proper turns that map a solid onto itself), `faceAlong`, `relabel`, `turn`.
 * Does not own: motion or contact (rigid bodies), drawing, what is written on a face, or the rules of any game.
 *
 * Pure (no DOM, THREE or CANNON): runs in node, a worker or a page. The standard shapes and everything computed from
 * them use only + - * / and Math.sqrt, so their bytes are the same in every JavaScript engine. Only `prism` takes an
 * angle from the caller and so uses trigonometry.
 *
 * Conventions: right-handed, +Y up; vectors are [x, y, z]; quaternions are [x, y, z, w] and unit length.
 *
 * @layer models
 * @needs core
 */
(() => {
  /**
   * Most points `hull` takes. It tries every triple of points against every point (four nested loops), so cost grows
   * with the fourth power: 64 points is 2.7 million tests, a few milliseconds, and far more than any piece needs
   * (a dodecahedron has 20 corners).
   */
  const MOST_HULL_POINTS = 64;
  /** Fewest points that can bound a solid: the corners of a tetrahedron. */
  const FEWEST_HULL_POINTS = 4;
  /**
   * Points this close (as a share of the solid's size) are one point, and a point this close to a plane lies on it.
   * Above double rounding (about 1e-16) and trig noise in a prism, far below any edge a person would draw.
   */
  const COINCIDENT_SHARE = 1e-9;
  /**
   * How far a turned vertex may land from a vertex (as a share of the solid's radius) and still count as that vertex.
   * Looser than COINCIDENT_SHARE because a turn is built from three reference vertices and carries their rounding.
   */
  const SYMMETRY_SHARE = 1e-7;
  /** A quaternion part smaller than this is zero when choosing which sign names a turn (a half turn has w = 0). */
  const QUATERNION_SIGN_TOLERANCE = 1e-9;
  /** Fan triangles from the origin: a tetrahedron's volume is a sixth of the triple product of its edges. */
  const VOLUME_DIVISOR = 6;
  /** The integral of an axis over a tetrahedron with a corner at the origin is volume x (sum of corners) / 4: 6 x 4. */
  const FIRST_MOMENT_DIVISOR = 24;
  /** The integral of a product of two axes over such a tetrahedron is volume x (sum of products) / 20: 6 x 20. */
  const SECOND_MOMENT_DIVISOR = 120;
  /** The pairs of axes of the six second moments, in the order of an inertia list: xx, yy, zz, xy, xz, yz. */
  const AXIS_PAIRS = Object.freeze([
    [0, 0],
    [1, 1],
    [2, 2],
    [0, 1],
    [0, 2],
    [1, 2],
  ]);
  /** How many of those six are on the diagonal. */
  const DIAGONAL_COUNT = 3;
  /** The sandwich product of a turn doubles the cross product of the axis with the vector. */
  const TWICE = 2;
  /** Numbers in a point or a vector: x, y, z. */
  const AXIS_COUNT = 3;
  /** Fewest corners of a prism's cap: a triangle. */
  const FEWEST_PRISM_SIDES = 3;
  /** Where w, x, y and z sit in a quaternion, in the order that names its sign: w first, then x, y, z. */
  const SIGN_ORDER = Object.freeze([3, 0, 1, 2]);
  /** The corner of a cube, or of the box around any piece, along one axis. */
  const SIGNS = Object.freeze([-1, 1]);

  const add = (first, second) => [first[0] + second[0], first[1] + second[1], first[2] + second[2]];
  const subtract = (first, second) => [first[0] - second[0], first[1] - second[1], first[2] - second[2]];
  const scaled = (vector, factor) => vector.map((part) => part * factor);
  const dot = (first, second) => first[0] * second[0] + first[1] * second[1] + first[2] * second[2];
  const cross = (first, second) => [first[1] * second[2] - first[2] * second[1], first[2] * second[0] - first[0] * second[2], first[0] * second[1] - first[1] * second[0]];
  const lengthOf = (vector) => Math.sqrt(dot(vector, vector));
  const unitOf = (vector) => scaled(vector, 1 / lengthOf(vector));
  const meanOf = (points) => scaled(points.reduce(add, [0, 0, 0]), 1 / points.length);
  const indicesUpTo = (count) => Array.from({ length: count }, (_, index) => index);

  /** An Error that names the function, the cause and the fix, as every kit entry does. */
  const refusal = (where, cause, fix) => new Error('Kit.solid.' + where + ': ' + cause + '; ' + fix);

  /** Freezes lists and plain rows all the way down, so a shared solid cannot be changed by whoever holds it. */
  const deepFreeze = (value) => {
    if (Array.isArray(value)) return Object.freeze(value.map(deepFreeze));
    if (value && typeof value === 'object') return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, part]) => [key, deepFreeze(part)])));
    return value;
  };

  // ---- hull: the faces of a convex point set ----------------------------------------------------------------------

  /** Checks the points and returns copies of them; the cap is checked before any point is read. */
  function readPoints(points) {
    if (!Array.isArray(points)) throw refusal('hull', 'points must be a list, got ' + typeof points, 'pass [[x, y, z], ...]');
    if (points.length < FEWEST_HULL_POINTS) {
      throw refusal('hull', 'needs at least ' + FEWEST_HULL_POINTS + ' points, got ' + points.length, 'pass the corners of a solid, four or more');
    }
    if (points.length > MOST_HULL_POINTS) {
      throw refusal('hull', 'got ' + points.length + ' points, more than the most it takes (' + MOST_HULL_POINTS + ')', 'pass the corners only, not a mesh');
    }
    points.forEach((point, index) => {
      if (!Array.isArray(point) || point.length !== AXIS_COUNT || !point.every(Number.isFinite)) {
        throw refusal('hull', 'point ' + index + ' is not three finite numbers', 'write each point as [x, y, z]');
      }
    });
    return points.map((point) => [...point]);
  }

  /** Reads the options of `hull`: only `id`. An unknown key is refused by name. */
  function readHullOptions(options) {
    const unknown = Object.keys(options || {}).filter((key) => key !== 'id');
    if (unknown.length) throw refusal('hull', 'unknown option "' + unknown[0] + '"', 'the only option is id');
    return options && options.id !== undefined ? String(options.id) : 'hull';
  }

  /** The points with later repeats of an earlier point (within tolerance) dropped, in their given order. */
  function withoutRepeats(points, tolerance) {
    return points.filter((point, index) => !points.slice(0, index).some((earlier) => lengthOf(subtract(point, earlier)) <= tolerance));
  }

  /**
   * The plane through a triple's normal and offset, turned so that nothing lies outside it, with the points on it.
   * Null when points lie on both sides (not a face) or on neither (everything is flat).
   */
  function outwardPlane(points, normal, offset, tolerance) {
    const heights = points.map((point) => dot(normal, point) - offset);
    const isAbove = heights.some((height) => height > tolerance);
    const isBelow = heights.some((height) => height < -tolerance);
    if (isAbove === isBelow) return null;
    const sign = isAbove ? -1 : 1;
    const members = indicesUpTo(points.length).filter((index) => Math.abs(heights[index]) <= tolerance);
    return { normal: scaled(normal, sign), offset: offset * sign, members };
  }

  /**
   * Every supporting plane of the points, once each, in the order their first triple is met.
   * @complexity O(points^4) time: every triple against every point. Index loops: the triples are combinations.
   */
  function supportingPlanes(points, tolerance, size) {
    const found = new Map();
    for (let first = 0; first < points.length; first++) {
      for (let second = first + 1; second < points.length; second++) {
        for (let third = second + 1; third < points.length; third++) {
          const across = cross(subtract(points[second], points[first]), subtract(points[third], points[first]));
          const span = lengthOf(across);
          // A triple on one line has no plane; the area it spans is tested against the size so the check is scale free.
          if (span <= tolerance * size) continue;
          const normal = scaled(across, 1 / span);
          const plane = outwardPlane(points, normal, dot(normal, points[first]), tolerance);
          if (plane && !found.has(plane.members.join())) found.set(plane.members.join(), plane);
        }
      }
    }
    return [...found.values()];
  }

  /** The next corner counter-clockwise (seen from outside) round a face: every other member lies to its left. */
  function nextCorner(points, members, normal, current, tolerance) {
    const distanceFrom = (index) => lengthOf(subtract(points[index], points[current]));
    return members
      .filter((index) => index !== current)
      .reduce((best, candidate) => {
        const along = subtract(points[best], points[current]);
        const side = dot(normal, cross(along, subtract(points[candidate], points[current]))) / lengthOf(along);
        // To the right: this candidate wraps the face tighter. On the line: keep the farthest, so a point
        // part way along an edge is skipped and is not a corner.
        if (side < -tolerance) return candidate;
        return Math.abs(side) <= tolerance && distanceFrom(candidate) > distanceFrom(best) ? candidate : best;
      });
  }

  /**
   * The corners of one face in order, counter-clockwise seen from outside, starting at the lowest index so that
   * rounding never picks the start.
   */
  function cornersOf(points, { normal, members }, tolerance) {
    const middle = meanOf(members.map((index) => points[index]));
    const reachOf = (index) => lengthOf(subtract(points[index], middle));
    // The member farthest from the middle of a face is always a corner, so the walk starts on the boundary.
    const start = members.reduce((best, index) => (reachOf(index) > reachOf(best) ? index : best));
    const corners = [start];
    for (let step = 0; step < members.length; step++) {
      const next = nextCorner(points, members, normal, corners[corners.length - 1], tolerance);
      if (next === start) break;
      corners.push(next);
    }
    const lowest = corners.indexOf(Math.min(...corners));
    return [...corners.slice(lowest), ...corners.slice(0, lowest)];
  }

  // ---- mass: volume, centre and inertia ---------------------------------------------------------------------------

  /** The triangles of every face, fanned from its first corner and wound like the face. */
  const fanTriangles = (faces) => faces.flatMap((face) => face.slice(2).map((corner, offset) => [face[0], face[offset + 1], corner]));

  /**
   * Volume, centre and the second moments about the origin, summed over signed tetrahedra from the origin to each
   * triangle. Faces are wound outward, so a tetrahedron on the far side of the origin counts negative and the sum is exact.
   */
  function momentsAboutOrigin(vertices, faces) {
    let volume = 0;
    let firsts = [0, 0, 0];
    const seconds = AXIS_PAIRS.map(() => 0);
    fanTriangles(faces).forEach((triangle) => {
      const corners = triangle.map((index) => vertices[index]);
      const sixVolumes = dot(corners[0], cross(corners[1], corners[2]));
      const total = corners.reduce(add);
      volume += sixVolumes / VOLUME_DIVISOR;
      firsts = add(firsts, scaled(total, sixVolumes / FIRST_MOMENT_DIVISOR));
      AXIS_PAIRS.forEach(([row, column], index) => {
        const products = corners.reduce((sum, corner) => sum + corner[row] * corner[column], 0);
        seconds[index] += (sixVolumes / SECOND_MOMENT_DIVISOR) * (products + total[row] * total[column]);
      });
    });
    return { volume, centre: scaled(firsts, 1 / volume), seconds };
  }

  /**
   * The inertia tensor about the centre per unit mass, [xx, yy, zz, xy, xz, yz], from the second moments about the origin.
   * A product of inertia is minus the integral of the two axes, hence the signs.
   */
  function inertiaAboutCentre({ volume, centre, seconds }) {
    const [xx, yy, zz, xy, xz, yz] = AXIS_PAIRS.map(([row, column], index) => seconds[index] / volume - centre[row] * centre[column]);
    return [yy + zz, xx + zz, xx + yy, -xy, -xz, -yz];
  }

  /** The unit normal of a polygon by Newell's sum: pointing at whoever sees its corners counter-clockwise. */
  const polygonNormal = (corners) => unitOf(corners.map((corner, index) => cross(corner, corners[(index + 1) % corners.length])).reduce(add));

  /** The unique [low, high] pairs of vertices that are neighbours round some face, in ascending order. */
  function edgesOf(faces) {
    const sides = faces.flatMap((face) => face.map((from, corner) => [from, face[(corner + 1) % face.length]]));
    return sides.filter(([from, to]) => from < to).sort((first, second) => first[0] - second[0] || first[1] - second[1]);
  }

  /**
   * @typedef {Object} Solid  A convex solid, centred on its centre of mass, uniform density. Deeply frozen.
   * @property {string} id
   * @property {number[][]} vertices  [x, y, z] each. Standard shapes have circumradius 1.
   * @property {number[][]} faces     vertex indices of each face, counter-clockwise seen from outside
   * @property {number[][]} normals   outward unit normal of each face
   * @property {number[]} offsets     distance of each face plane from the centre (normal . any vertex of the face)
   * @property {number[][]} edges     unique [low, high] vertex index pairs
   * @property {number} radius        farthest vertex from the centre
   * @property {number} volume
   * @property {number[]} inertia     [xx, yy, zz, xy, xz, yz] about the centre, per unit mass (xy is minus the integral of x times y)
   */

  /** Builds a Solid from corners and the faces through them: moves it onto its centre of mass and works out the rest. */
  function assemble(id, cornerPoints, cornerFaces) {
    // Measure about the mean of the corners, which is inside the solid, so the fan tetrahedra are all positive
    // and nothing cancels badly for a solid far from the origin.
    const inside = meanOf(cornerPoints);
    const moments = momentsAboutOrigin(
      cornerPoints.map((point) => subtract(point, inside)),
      cornerFaces
    );
    const centre = add(inside, moments.centre);
    const vertices = cornerPoints.map((point) => subtract(point, centre));
    const normals = cornerFaces.map((face) => polygonNormal(face.map((index) => vertices[index])));
    return deepFreeze({
      id,
      vertices,
      faces: cornerFaces,
      normals,
      offsets: cornerFaces.map((face, index) => dot(normals[index], vertices[face[0]])),
      edges: edgesOf(cornerFaces),
      radius: Math.max(...vertices.map(lengthOf)),
      volume: moments.volume,
      inertia: inertiaAboutCentre(moments),
    });
  }

  /**
   * The convex solid with these points as its hull. Points inside it, or on a face but not at a corner, are dropped,
   * and faces that lie in one plane are one face.
   * @param {number[][]} points  [x, y, z] each; 4 to 64 of them, not all in one plane
   * @param {{id?: string}} [options]  id names the solid (default "hull")
   * @returns {Solid}
   * @throws {Error} for fewer than 4 points, more than 64, a point that is not three numbers, flat input, an unknown option
   * @complexity O(points^4) time, brute force over triples of points; O(points) space
   * @example Kit.solid.hull([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], { id: 'corner' })
   */
  function hull(points, options) {
    const id = readHullOptions(options);
    const given = readPoints(points);
    const size = Math.max(...given.map((point) => lengthOf(subtract(point, meanOf(given)))));
    const tolerance = COINCIDENT_SHARE * size;
    const distinct = withoutRepeats(given, tolerance);
    const planes = supportingPlanes(distinct, tolerance, size);
    if (!planes.length) throw refusal('hull', 'the ' + given.length + ' points are flat (all in one plane or on a line)', 'add a point off that plane');
    const faces = planes.map((plane) => cornersOf(distinct, plane, tolerance));
    const used = [...new Set(faces.flat())].sort((first, second) => first - second);
    const newIndex = new Map(used.map((index, position) => [index, position]));
    return assemble(
      id,
      used.map((index) => distinct[index]),
      faces.map((face) => face.map((index) => newIndex.get(index)))
    );
  }

  // ---- the shapes --------------------------------------------------------------------------------------------------

  const ROOT_FIVE = Math.sqrt(5);
  /** The golden ratio: the proportion of the icosahedron and dodecahedron. */
  const GOLDEN = (1 + ROOT_FIVE) / 2;
  /** Cosines and sines of 36 and 72 degrees, from their closed forms so that no trigonometry runs. */
  const COS_36 = (1 + ROOT_FIVE) / 4;
  const COS_72 = (ROOT_FIVE - 1) / 4;
  const SIN_36 = Math.sqrt(1 - COS_36 * COS_36);
  const SIN_72 = Math.sqrt(1 - COS_72 * COS_72);

  const signTriples = () => SIGNS.flatMap((x) => SIGNS.flatMap((y) => SIGNS.map((z) => [x, y, z])));
  /** The three points that carry a point's numbers round the axes: (x, y, z), (y, z, x), (z, x, y). */
  const cyclicShifts = ([x, y, z]) => [
    [x, y, z],
    [y, z, x],
    [z, x, y],
  ];
  /** (0, +-low, +-high) and its cyclic shifts: the corner family of the icosahedron and dodecahedron. */
  const pairedCorners = (low, high) => SIGNS.flatMap((first) => SIGNS.flatMap((second) => cyclicShifts([0, first * low, second * high])));
  const onUnitSphere = (points) => points.map((point) => unitOf(point));

  /**
   * The ten-faced kite solid: poles at +-1 and two rings of five corners, one above the equator and one below, a
   * tenth of a turn apart. Every vertex is on the unit sphere. The ring height z makes each kite flat: the plane
   * through a pole and two neighbours in the upper ring meets the lower ring at height -z when
   * pole = z (1 + cos 36) / (1 - cos 36), and the pole is 1.
   */
  function trapezohedronPoints() {
    const ringHeight = (1 - COS_36) / (1 + COS_36);
    const ringRadius = Math.sqrt(1 - ringHeight * ringHeight);
    // Upper ring at 0, 72, 144, 216, 288 degrees; lower ring at 36, 108, 180, 252, 324 degrees.
    const upperRing = [
      [1, 0],
      [COS_72, SIN_72],
      [-COS_36, SIN_36],
      [-COS_36, -SIN_36],
      [COS_72, -SIN_72],
    ];
    const lowerRing = [
      [COS_36, SIN_36],
      [-COS_72, SIN_72],
      [-1, 0],
      [-COS_72, -SIN_72],
      [COS_36, -SIN_36],
    ];
    const ringPoint =
      (height) =>
      ([across, depth]) => [ringRadius * across, height, ringRadius * depth];
    return [[0, 1, 0], [0, -1, 0], ...upperRing.map(ringPoint(ringHeight)), ...lowerRing.map(ringPoint(-ringHeight))];
  }

  /** Corners of each standard shape at circumradius 1, from + - * / and sqrt only. */
  const SHAPE_POINTS = {
    tetrahedron: () =>
      onUnitSphere([
        [1, 1, 1],
        [1, -1, -1],
        [-1, 1, -1],
        [-1, -1, 1],
      ]),
    cube: () => onUnitSphere(signTriples()),
    octahedron: () => [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ],
    trapezohedron: trapezohedronPoints,
    dodecahedron: () => onUnitSphere([...signTriples(), ...pairedCorners(1 / GOLDEN, GOLDEN)]),
    icosahedron: () => onUnitSphere(pairedCorners(1, GOLDEN)),
  };

  /** The six standard shapes by name, frozen: tetrahedron, cube, octahedron, trapezohedron (10 kite faces), dodecahedron, icosahedron. */
  const SHAPES = Object.freeze(Object.fromEntries(Object.entries(SHAPE_POINTS).map(([id, points]) => [id, hull(points(), { id })])));

  /**
   * A box centred on the origin.
   * @param {number[]} sizes  [width, height, depth] along x, y, z; each above 0
   * @returns {Solid}
   * @complexity O(1): eight corners
   * @example Kit.solid.box([2, 4, 6])
   */
  function box(sizes) {
    if (!Array.isArray(sizes) || sizes.length !== AXIS_COUNT || !sizes.every((side) => Number.isFinite(side) && side > 0)) {
      throw refusal('box', 'sizes must be three numbers above 0, got ' + JSON.stringify(sizes), 'pass [width, height, depth]');
    }
    return hull(
      signTriples().map((signs) => signs.map((sign, axis) => (sign * sizes[axis]) / 2)),
      { id: 'box ' + sizes.join('x') }
    );
  }

  /** One point of a ring round the y axis. */
  const ringPoint = (radius, height, angle) => [
    radius * Math.cos(angle), // angle from the caller
    height,
    radius * Math.sin(angle), // angle from the caller
  ];

  /**
   * A regular prism with its axis along y: a coin, a token, a pin. Its output is not bit-identical across engines,
   * because the corners come from trigonometry on an angle made from `sides`.
   * @param {number} sides  corners of each cap, 3 to 32
   * @param {number} radius  distance of a corner from the axis; above 0
   * @param {number} height  length along y; above 0
   * @returns {Solid}
   * @complexity O(sides^4) time, the cost of hull over 2 x sides points
   * @example Kit.solid.prism(6, 1.5, 0.5)
   */
  function prism(sides, radius, height) {
    const mostSides = MOST_HULL_POINTS / 2;
    if (!Number.isInteger(sides) || sides < FEWEST_PRISM_SIDES || sides > mostSides) {
      throw refusal('prism', 'sides must be a whole number from ' + FEWEST_PRISM_SIDES + ' to ' + mostSides + ', got ' + sides, 'pass the corners of one cap');
    }
    if (!(radius > 0) || !(height > 0) || !Number.isFinite(radius + height)) {
      throw refusal('prism', 'radius and height must be above 0, got ' + radius + ' and ' + height, 'pass sizes in the unit your world uses');
    }
    const corners = indicesUpTo(sides).map((corner) => (Kit.math.TAU * corner) / sides);
    const caps = [height / 2, -height / 2].flatMap((cap) => corners.map((angle) => ringPoint(radius, cap, angle)));
    return hull(caps, { id: 'prism ' + sides });
  }

  // ---- turns -------------------------------------------------------------------------------------------------------

  /**
   * A vector turned by a unit quaternion. Neither argument is changed.
   * @param {number[]} quaternion  [x, y, z, w], unit length
   * @param {number[]} vector  [x, y, z]
   * @returns {number[]} the turned vector
   * @complexity O(1), no trigonometry
   * @example Kit.solid.turn([0, Math.SQRT1_2, 0, Math.SQRT1_2], [1, 0, 0])   // a quarter turn about y: about [0, 0, -1]
   */
  function turn(quaternion, vector) {
    const [axisX, axisY, axisZ, scalar] = quaternion;
    const axis = [axisX, axisY, axisZ];
    const twice = scaled(cross(axis, vector), TWICE);
    // v + w t + axis x t, with t = 2 (axis x v): the quaternion sandwich without building a matrix.
    return add(add(vector, scaled(twice, scalar)), cross(axis, twice));
  }

  /**
   * The index of the face whose turned normal points most along a direction; ties go to the lowest index.
   * @param {Solid} solid
   * @param {number[]} quaternion  the solid's turn, [x, y, z, w]
   * @param {number[]} direction  [x, y, z], need not be unit
   * @returns {number}
   * @complexity O(faces), no allocation beyond the turned normals. An index loop: it runs once per piece at rest.
   * @example Kit.solid.faceAlong(Kit.solid.SHAPES.cube, pose.quaternion, [0, 1, 0])   // the face that is up
   */
  function faceAlong(solid, quaternion, direction) {
    let bestFace = 0;
    let bestReach = -Infinity;
    for (let face = 0; face < solid.normals.length; face++) {
      const reach = dot(turn(quaternion, solid.normals[face]), direction);
      if (reach > bestReach) {
        bestReach = reach;
        bestFace = face;
      }
    }
    return bestFace;
  }

  /** The turn a 3x3 matrix, given as the images of the x, y and z axes (its columns), makes: [x, y, z, w], w not negative. */
  function quaternionFromColumns([xAxis, yAxis, zAxis]) {
    const [m00, m10, m20] = xAxis;
    const [m01, m11, m21] = yAxis;
    const [m02, m12, m22] = zAxis;
    const trace = m00 + m11 + m22;
    // Each list is the quaternion times 2 x root, with root taken from the largest of w, x, y, z so that the divisor is
    // never near zero; the length is made 1 below.
    const raw = (() => {
      if (trace > 0) {
        const root = Math.sqrt(1 + trace);
        return [(m21 - m12) / root, (m02 - m20) / root, (m10 - m01) / root, root];
      }
      if (m00 >= m11 && m00 >= m22) {
        const root = Math.sqrt(1 + m00 - m11 - m22);
        return [root, (m01 + m10) / root, (m02 + m20) / root, (m21 - m12) / root];
      }
      if (m11 >= m22) {
        const root = Math.sqrt(1 + m11 - m00 - m22);
        return [(m01 + m10) / root, root, (m12 + m21) / root, (m02 - m20) / root];
      }
      const root = Math.sqrt(1 + m22 - m00 - m11);
      return [(m02 + m20) / root, (m12 + m21) / root, root, (m10 - m01) / root];
    })();
    const unit = scaled(raw, 1 / Math.sqrt(raw.reduce((sum, part) => sum + part * part, 0)));
    // q and -q are one turn: name it by the first of w, x, y, z that is not zero, made positive.
    const lead = SIGN_ORDER.map((index) => unit[index]).find((part) => Math.abs(part) > QUATERNION_SIGN_TOLERANCE);
    return lead < 0 ? scaled(unit, -1) : unit;
  }

  /** The face set of each face as text, so a turned face is found by its corners and not by rounding. */
  const faceKey = (corners) => [...corners].sort((first, second) => first - second).join();

  /**
   * Turns every vector the way the reference frame's corners map to `images`: write a vector in the frame, then read
   * the same numbers in the images. A frame of three vectors that span space and images with the same lengths,
   * angles and handedness make this a proper rotation.
   */
  function frameTurn(frame, images) {
    const volume = dot(frame[0], cross(frame[1], frame[2]));
    const dual = [cross(frame[1], frame[2]), cross(frame[2], frame[0]), cross(frame[0], frame[1])].map((row) => scaled(row, 1 / volume));
    return (vector) => images.reduce((sum, image, index) => add(sum, scaled(image, dot(dual[index], vector))), [0, 0, 0]);
  }

  /** The index with the largest score, the lowest index winning a tie. */
  const indexOfLargest = (scores) => scores.reduce((best, score, index) => (score > scores[best] ? index : best), 0);

  /**
   * Three vertices that span space, as indices: the first, the one farthest from its line and the one farthest from
   * their plane. The widest choice keeps the turn built from them well conditioned.
   */
  function referenceFrame(vertices) {
    const first = 0;
    const second = indexOfLargest(vertices.map((vertex) => lengthOf(cross(vertices[first], vertex))));
    const normal = cross(vertices[first], vertices[second]);
    const third = indexOfLargest(vertices.map((vertex) => Math.abs(dot(normal, vertex))));
    return [first, second, third];
  }

  /**
   * One rotation if the turn that sends the frame to these vertices maps the solid onto itself, else null.
   * @returns {{quaternion: number[], faces: number[], isIdentity: boolean}|null}
   */
  function rotationFor(solid, frame, imageIndices, slack) {
    const turnVector = frameTurn(
      frame,
      imageIndices.map((index) => solid.vertices[index])
    );
    const vertexImages = solid.vertices.map((vertex) => {
      const image = turnVector(vertex);
      return solid.vertices.findIndex((other) => lengthOf(subtract(image, other)) <= slack);
    });
    if (new Set(vertexImages).size !== solid.vertices.length || vertexImages.includes(-1)) return null;
    const faceByKey = new Map(solid.faces.map((face, index) => [faceKey(face), index]));
    const faces = solid.faces.map((face) => faceByKey.get(faceKey(face.map((vertex) => vertexImages[vertex]))));
    if (faces.includes(undefined)) return null;
    const quaternion = quaternionFromColumns(
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ].map(turnVector)
    );
    return { quaternion, faces, isIdentity: vertexImages.every((image, index) => image === index) };
  }

  /** The vertices a reference vertex may be sent to: same distance from the centre, same angle to each earlier one. */
  function imageCandidates(vertices, reference, earlier, slack) {
    const radiusSquared = dot(reference, reference);
    const isClose = (first, second) => Math.abs(first - second) <= slack * lengthOf(reference);
    return indicesUpTo(vertices.length).filter(
      (index) => isClose(dot(vertices[index], vertices[index]), radiusSquared) && earlier.every(([original, image]) => isClose(dot(vertices[index], image), dot(reference, original)))
    );
  }

  /**
   * Every proper rotation that maps the solid onto itself, found by trying each way the first three spanning
   * vertices could land on vertices of equal distances and angles, in vertex order.
   */
  function findRotations(solid) {
    const slack = SYMMETRY_SHARE * solid.radius;
    const frame = referenceFrame(solid.vertices).map((index) => solid.vertices[index]);
    const handedness = dot(frame[0], cross(frame[1], frame[2]));
    const placed = (original, image) => [original, solid.vertices[image]];
    const landings = imageCandidates(solid.vertices, frame[0], [], slack).flatMap((first) =>
      imageCandidates(solid.vertices, frame[1], [placed(frame[0], first)], slack).flatMap((second) =>
        imageCandidates(solid.vertices, frame[2], [placed(frame[0], first), placed(frame[1], second)], slack).map((third) => [first, second, third])
      )
    );
    // The same triple product means the turn is proper: a mirror would flip its sign.
    const proper = landings.filter(
      (images) => Math.abs(dot(solid.vertices[images[0]], cross(solid.vertices[images[1]], solid.vertices[images[2]])) - handedness) <= slack * solid.radius * solid.radius
    );
    const rotations = proper.map((images) => rotationFor(solid, frame, images, slack)).filter(Boolean);
    return [...rotations.filter((rotation) => rotation.isIdentity), ...rotations.filter((rotation) => !rotation.isIdentity)].map(({ quaternion, faces }) => ({ quaternion, faces }));
  }

  const rotationCache = new WeakMap();

  /**
   * @typedef {Object} Rotation  one proper turn of a solid onto itself
   * @property {number[]} quaternion  [x, y, z, w], unit length, w not negative
   * @property {number[]} faces  faces[i] is the face that face i is carried onto
   */

  /**
   * Every proper rotation (never a mirror) that maps the solid onto itself, identity first, in an order fixed by
   * its vertices. Cached for each solid object.
   * @param {Solid} solid
   * @returns {Rotation[]} frozen; 12, 24, 24, 10, 60 and 60 long for the standard shapes in SHAPES' order
   * @complexity O(candidates x vertices^2) time, once for each solid: a candidate is a triple of vertices with the same distances and angles as the reference triple (the group size, for a regular shape); O(rotations x faces) space
   * @example Kit.solid.rotations(Kit.solid.SHAPES.cube).length   // 24
   */
  function rotations(solid) {
    if (!rotationCache.has(solid)) rotationCache.set(solid, deepFreeze(findRotations(solid)));
    return rotationCache.get(solid);
  }

  /**
   * Labels as they would be after the first rotation that carries one face onto another: a piece relabelled so that
   * what was on fromFace is on toFace, and still a real piece of that kind.
   * @param {Solid} solid
   * @param {Array} labels  one label for each face
   * @param {number} fromFace
   * @param {number} toFace
   * @returns {Array|null} a new list with result[rotation.faces[i]] = labels[i], or null when no rotation does it
   * @complexity O(faces x rotations) time on the first call for a solid, O(faces + rotations) after; O(faces) space
   * @example Kit.solid.relabel(Kit.solid.SHAPES.cube, [1, 6, 2, 5, 3, 4], 0, 2)
   */
  function relabel(solid, labels, fromFace, toFace) {
    if (!Array.isArray(labels) || labels.length !== solid.faces.length) {
      throw refusal('relabel', 'labels must be a list with one entry for each of the ' + solid.faces.length + ' faces', 'pass the labels you draw, in face order');
    }
    [fromFace, toFace].forEach((face) => {
      if (!Number.isInteger(face) || face < 0 || face >= solid.faces.length)
        throw refusal('relabel', 'face ' + face + ' is not between 0 and ' + (solid.faces.length - 1), 'pass a face index of this solid');
    });
    const found = rotations(solid).find((rotation) => rotation.faces[fromFace] === toFace);
    if (!found) return null;
    const result = [];
    found.faces.forEach((target, face) => {
      result[target] = labels[face];
    });
    return result;
  }

  Kit.solid = { SHAPES, hull, box, prism, rotations, faceAlong, relabel, turn };
})();
