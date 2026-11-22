#!/usr/bin/env node
/**
 * Property tests for kit/solid.js, kit/rigid.js, kit/take.js, kit/cast.js and kit/solid-picture.js: rigid pieces from the shape of a solid
 * up to a throw that lands on the numbers asked for.
 *
 * Run: node tools/test-rigid.js [--only solid,rigid,take,cast,picture] [--throws N]
 *   --throws N  seeded casts in the cast section (default 600); the rigid section simulates a quarter as many worlds,
 *               and never fewer than six. The throws in a tray go on past that until 300 hits between dice were seen.
 *   Exit code 0 when every selected test passed, 1 when one failed, 2 for a bad flag.
 *
 * Owns:  the properties those four files promise, and the witnesses they are held against:
 *   supportPlanes        the faces of a convex solid, found from its vertices alone
 *   rayMoments           volume and inertia by integrating along a grid of rays through those planes
 *   exactMoments         volume and inertia by signed tetrahedra; checked against values worked by hand
 *   numberingOf          whether a numbering is the piece as made, from the order of labels round each vertex
 *   leastOverlap         overlap of two posed solids by separating axes
 *   straightPathsMeet    whether two solids that move straight and do not turn ever come within a margin: exact
 *   comesWithin          whether two solids in free flight, turning, come within a margin: at moments in the time given
 *   energyWitness        kinetic and potential energy of a world from those moments
 *   inexactUses          source lines that could give different bits in another JavaScript engine
 * Does not own: what the pieces look like, how contact is solved, the rules of any game, or whether dice are fair.
 *
 * None of the witnesses calls the kit. Each is first held to literal fixtures (the witness tests, which run in every
 * selection), so a broken witness is told apart from a broken kit. Each section loads its own selection of the kit,
 * so a missing file fails that section by name and hides no other.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { load, tokenize, DEFAULT_KIT_DIRECTORY } = require('./dev/modules');

// ---- run size and seeds --------------------------------------------------------------------------------------------

/** Seeded casts when --throws is not given: enough for every input combination four times over, in seconds. */
const DEFAULT_THROWS = 600;
/** The rigid section simulates one world for this many casts asked for: a world is stepped with every check on. */
const THROWS_PER_WORLD = 4;
/** Fewest rigid worlds, so every body count from one to six is thrown however small --throws is. */
const FEWEST_WORLDS = 6;
/** Seed of the first scenario of each kind. Fixed, so a run never flickers. */
const SEEDS = { SOLID: 20261122, RIGID: 31415926, CAST: 27182818 };
/** Added to the seed from one cast to the next: a large odd number, so neighbours share no low bits. */
const SEED_STRIDE = 2654435761;
/** One more than the largest seed: seeds are unsigned 32-bit (stated). */
const SEED_RANGE = 2 ** 32;

// ---- tolerances: the bounds the modules promise (marked "stated") ----------------------------------------------------

/** Deepest overlap with a plane at any step, as a fraction of the body's circumradius R (stated). */
const PLANE_OVERLAP_PER_RADIUS = 0.01;
/** Deepest overlap of two bodies at any step, as a fraction of R; the larger R of the two when they differ (stated). */
const BODY_OVERLAP_PER_RADIUS = 0.05;
/** Most total energy may rise in one step, as a fraction of mass x gravity x R summed over the bodies (stated). */
const ENERGY_RISE_FRACTION = 0.001;
/** Most a resting face's normal may lean from the vertical, in degrees (stated). */
const FLAT_DEGREES = 0.5;
/** Steps taken after everything rests, to see that nothing moves: half a second at the default step (stated). */
const STEPS_AFTER_REST = 120;
/** Most source lines of kit/solid.js that may use trigonometry on a caller's angle. */
const MOST_MARKED_LINES = 6;
/** The comment that marks such a line. */
const ANGLE_MARKER = 'angle from the caller';

// ---- tolerances: rounding and method -------------------------------------------------------------------------------

/** Room for double rounding in geometry of circumradius near 1, in solid units or as a ratio. */
const GEOMETRY_TOLERANCE = 1e-9;
/** Vertices this close to a candidate plane lie on it: above rounding, far below any edge length, in solid units. */
const COPLANAR_TOLERANCE = 1e-7;
/** Room for single-precision poses: a Float32 near 1 is 6e-8 apart, and a turned vertex adds a few of those. Tray units. */
const FLOAT32_TOLERANCE = 1e-6;
/** How far a stored quaternion's length may be from 1: seven-digit storage plus a step's rounding. */
const UNIT_TOLERANCE = 1e-5;
/** Rays along each side of the grid in rayMoments: the largest error on the test shapes is then under the two below. */
const RAYS_PER_SIDE = 280;
/** Largest relative error allowed between a reported volume or moment and the ray integration. */
const RAY_RELATIVE_TOLERANCE = 0.005;
/** Largest absolute error allowed on a product of inertia against the rays, per unit mass: these are zero or small. */
const RAY_PRODUCT_TOLERANCE = 0.002;
/** Largest difference between two energies that should be equal, as a fraction of their size: double rounding only. */
const ENERGY_AGREEMENT = 1e-6;

// ---- tolerances: physical witnesses --------------------------------------------------------------------------------

/** Gap, as a fraction of R, up to which a resting body counts as touching what holds it up: twice the plane overlap bound. */
const TOUCHING_PER_RADIUS = 0.02;
/** Relative error allowed against a closed-form free flight: a step of 1/240 s is 0.8 percent of the half second flown. */
const FLIGHT_TOLERANCE = 0.02;
/** Relative error allowed on momentum across a collision: impulses are equal and opposite, position repair is not exact. */
const MOMENTUM_TOLERANCE = 0.02;
/** Relative error allowed on angular momentum: position repair along the normal moves the lever a little. */
const ANGULAR_MOMENTUM_TOLERANCE = 0.05;
/** Relative error allowed on an impact's reported closing speed: one step of gravity plus contact found a little early. */
const IMPACT_TOLERANCE = 0.12;
/** Share of the analytic stopping distance v*v / (2 mu g) a slide may come to: a few contact points share the friction. */
const SLIDE_DISTANCE_RANGE = [0.7, 1.3];
/** Least share of bodies that must end alone on the floor, so the flatness check has bodies to look at. */
const LEAST_ALONE_SHARE = 0.25;
/**
 * The last recorded movement of a piece into its resting pose: at most this share of R, and this turn in degrees.
 * Rest follows slow motion, so a larger last movement is a piece snapped flat and not one that settled.
 */
const LAST_MOVE = { PER_RADIUS: 0.25, DEGREES: 15 };
/** Times a face is expected before its absence is a fault: a fair face is missed then with a chance of e^-20. */
const SAMPLES_PER_FACE = 20;
/** A hit between two dice with a wider gap than this all through its step, as a share of the larger R, is a false hit. */
const FALSE_HIT_GAP_PER_RADIUS = 0.02;
/**
 * Moments at which free flight is looked at in one step. A corner moving one R in a step, which is faster than these
 * tests throw a die in a tray, then moves 0.016 R between two moments: less than the gap that makes a hit false.
 */
const MOMENTS_PER_STEP = 64;
/** Room for rounding in a time, as a share of the time looked at. */
const TIME_TOLERANCE = 1e-12;
/** Room for rounding in a take's length, in milliseconds: frames x stepMs need not be exact in binary. */
const LENGTH_TOLERANCE_MS = 1e-6;

// ---- vectors and quaternions ---------------------------------------------------------------------------------------

const RADIANS_PER_DEGREE = Math.PI / 180;
const IDENTITY = Object.freeze([0, 0, 0, 1]);
const UP = Object.freeze([0, 1, 0]);
const DOWN = Object.freeze([0, -1, 0]);
/** Numbers per vertex in a flat point list. */
const POINT_STRIDE = 3;
/** Numbers per body in a take's frame: x, y, z and a quaternion. */
const POSE_STRIDE = 7;

const plus = (first, second) => [first[0] + second[0], first[1] + second[1], first[2] + second[2]];
const minus = (first, second) => [first[0] - second[0], first[1] - second[1], first[2] - second[2]];
const times = (vector, factor) => [vector[0] * factor, vector[1] * factor, vector[2] * factor];
const dot = (first, second) => first[0] * second[0] + first[1] * second[1] + first[2] * second[2];
const cross = (first, second) => [first[1] * second[2] - first[2] * second[1], first[2] * second[0] - first[0] * second[2], first[0] * second[1] - first[1] * second[0]];
const lengthOf = (vector) => Math.sqrt(dot(vector, vector));
const unit = (vector) => times(vector, 1 / lengthOf(vector));
const meanOf = (points) => times(points.reduce(plus, [0, 0, 0]), 1 / points.length);
const sumOf = (numbers) => numbers.reduce((sum, value) => sum + value, 0);
const indicesUpTo = (count) => Array.from({ length: count }, (_, index) => index);
const ascending = (values) => [...values].sort((first, second) => first - second);
const conjugate = ([x, y, z, w]) => [-x, -y, -z, w];
const normalised = (quaternion) => {
  const size = Math.hypot(...quaternion);
  return [...quaternion].map((value) => value / size);
};

/**
 * A vector turned by a unit quaternion, written out here so no check rests on Kit.solid.turn.
 * @param {ArrayLike<number>} quaternion  x, y, z, w
 * @param {number[]} vector
 * @returns {number[]}
 */
function turned(quaternion, vector) {
  const axisPart = [quaternion[0], quaternion[1], quaternion[2]];
  const twice = times(cross(axisPart, vector), 2);
  return plus(plus(vector, times(twice, quaternion[3])), cross(axisPart, twice));
}

/** The unit quaternion that turns by so many radians, counter-clockwise, about a unit axis. */
const aboutAxis = (axis, radians) => [...times(axis, Math.sin(radians / 2)), Math.cos(radians / 2)];

/** The angle between two vectors in degrees, accurate also near zero (unlike the arc cosine of a dot product). */
const degreesBetween = (first, second) => Math.atan2(lengthOf(cross(first, second)), dot(first, second)) / RADIANS_PER_DEGREE;

/** The angle in degrees of the turn from one quaternion to another; q and -q are the same turn. */
function degreesTurned(from, to) {
  const alignment = normalised(from).reduce((sum, value, index) => sum + value * normalised(to)[index], 0);
  return (2 * Math.acos(Math.min(1, Math.abs(alignment)))) / RADIANS_PER_DEGREE;
}

/**
 * A seeded turn, uniform over every turn: a point of the unit 4-ball, pushed out to the sphere.
 * @param {{range: function(number, number): number}} rng
 * @returns {number[]} a unit quaternion
 */
function randomTurn(rng) {
  for (;;) {
    const candidate = IDENTITY.map(() => rng.range(-1, 1));
    const size = Math.hypot(...candidate);
    if (size > COPLANAR_TOLERANCE && size <= 1) return candidate.map((value) => value / size);
  }
}

// ---- assertions ----------------------------------------------------------------------------------------------------

/** Fails unless the two numbers are within the tolerance; NaN fails. */
const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: got ${actual}, expected ${expected} (tolerance ${tolerance})`);

/** Fails unless the two lists are equally long and each number within the tolerance. */
function nearList(actual, expected, tolerance, what) {
  assert.ok(actual && actual.length === expected.length, `${what}: expected ${expected.length} numbers, got ${actual && actual.length}`);
  expected.forEach((value, index) => near(actual[index], value, tolerance, `${what}[${index}]`));
}

/** Fails unless two quaternions are the same turn: equal, or each other's negative. */
function sameTurn(actual, expected, tolerance, what) {
  const sign = actual.reduce((sum, value, index) => sum + value * expected[index], 0) < 0 ? -1 : 1;
  nearList([...actual].map((value) => value * sign), expected, tolerance, what);
}

/**
 * Fails unless the call throws an Error whose message holds every part named: the function, then the cause.
 * @param {function(): *} body
 * @param {RegExp[]} parts
 * @param {string} what
 */
function assertRefused(body, parts, what) {
  let thrown = null;
  try {
    body();
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown, `${what}: was accepted`);
  parts.forEach((part) => assert.ok(part.test(thrown.message), `${what}: the error "${thrown.message}" does not match ${part}`));
}

/** Everything beneath a value is frozen. */
const isDeepFrozen = (value) => value === null || typeof value !== 'object' || (Object.isFrozen(value) && Object.values(value).every(isDeepFrozen));

/**
 * A tally of one sweep of many scenarios, read by one test per property, so each property fails under its own name.
 * @returns {{check: function(string, boolean, function(): string): void, expectClean: function(string): void}}
 */
function tally() {
  const rows = new Map();
  const rowOf = (property) => rows.get(property) || rows.set(property, { checked: 0, failed: 0, first: '' }).get(property);
  const check = (property, holds, describe) => {
    const row = rowOf(property);
    row.checked++;
    if (holds) return;
    if (!row.failed) row.first = describe();
    row.failed++;
  };
  const expectClean = (property) => {
    const ran = rowOf('ran');
    assert.ok(!ran.failed, `${ran.failed} of ${ran.checked} scenarios threw; the first: ${ran.first}`);
    const row = rowOf(property);
    assert.ok(row.checked > 0, `nothing was checked for "${property}", so it proves nothing`);
    assert.ok(!row.failed, `${row.failed} of ${row.checked} checks failed; the first: ${row.first}`);
  };
  return { check, expectClean };
}

/** The value of a sweep, worked out when the first test asks and shared by the rest. */
function once(build) {
  let built = null;
  return (...given) => built || (built = build(...given));
}

// ---- witness: the shape of a convex solid --------------------------------------------------------------------------

/**
 * Every supporting plane of a point set, from the points alone: a plane through three of them with none outside.
 * @param {number[][]} points
 * @returns {{normal: number[], offset: number, members: number[]}[]} one row per face, members ascending
 * @complexity O(points^4) time: for solids of a few dozen points
 */
function supportPlanes(points) {
  const planes = new Map();
  const consider = (first, second, third) => {
    const across = cross(minus(points[second], points[first]), minus(points[third], points[first]));
    if (lengthOf(across) <= COPLANAR_TOLERANCE) return;
    [unit(across), times(unit(across), -1)].forEach((normal) => {
      const offset = dot(normal, points[first]);
      if (points.some((point) => dot(normal, point) > offset + COPLANAR_TOLERANCE)) return;
      const members = indicesUpTo(points.length).filter((index) => dot(normal, points[index]) >= offset - COPLANAR_TOLERANCE);
      if (!planes.has(members.join())) planes.set(members.join(), { normal, offset, members });
    });
  };
  for (let first = 0; first < points.length; first++) {
    for (let second = first + 1; second < points.length; second++) {
      for (let third = second + 1; third < points.length; third++) consider(first, second, third);
    }
  }
  return [...planes.values()];
}

/** The inertia tensor about the centre, per unit mass, as [xx, yy, zz, xy, xz, yz], from second moments about it. */
const inertiaFrom = ([xx, yy, zz, xy, xz, yz]) => [yy + zz, xx + zz, xx + yy, -xy, -xz, -yz];
/** How many of the six are on the diagonal: moments about an axis. The rest are products. */
const DIAGONAL_MOMENTS = 3;
/** The divisors of the integrals of 1, an axis and two axes over a tetrahedron, against six times its volume. */
const TETRAHEDRON_INTEGRALS = { VOLUME: 6, FIRST: 24, SECOND: 120 };
/** The pairs of axes of the six second moments, in the order above. */
const MOMENT_AXES = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]];

/** Volume, centre and inertia from the integrals of 1, each axis and each pair of axes over a solid. */
function momentsFrom(volume, firsts, seconds) {
  const centre = times(firsts, 1 / volume);
  const aboutCentre = MOMENT_AXES.map(([row, column], index) => seconds[index] / volume - centre[row] * centre[column]);
  return { volume, centre, inertia: inertiaFrom(aboutCentre) };
}

/**
 * Exact volume, centre and inertia by signed tetrahedra from the origin over each face's fan.
 * @param {{vertices: number[][], faces: number[][]}} shape  faces counter-clockwise from outside
 * @returns {{volume: number, centre: number[], inertia: number[]}}
 */
function exactMoments({ vertices, faces }) {
  let volume = 0;
  let firsts = [0, 0, 0];
  const seconds = MOMENT_AXES.map(() => 0);
  faces.forEach((face) => {
    for (let corner = 2; corner < face.length; corner++) {
      const corners = [vertices[face[0]], vertices[face[corner - 1]], vertices[face[corner]]];
      const sixVolumes = dot(corners[0], cross(corners[1], corners[2]));
      const total = corners.reduce(plus);
      volume += sixVolumes / TETRAHEDRON_INTEGRALS.VOLUME;
      firsts = plus(firsts, times(total, sixVolumes / TETRAHEDRON_INTEGRALS.FIRST));
      // The integral of a product of two axes over a tetrahedron with one corner at the origin.
      MOMENT_AXES.forEach(([row, column], index) => {
        seconds[index] += (sixVolumes / TETRAHEDRON_INTEGRALS.SECOND) * (sumOf(corners.map((point) => point[row] * point[column])) + total[row] * total[column]);
      });
    }
  });
  return momentsFrom(volume, firsts, seconds);
}

/** Where a ray along z is inside every plane, as [low, high], or null when it misses. */
function rayThrough(planes, x, y) {
  let low = -Infinity;
  let high = Infinity;
  for (const { normal, offset } of planes) {
    const room = offset - normal[0] * x - normal[1] * y;
    if (normal[2] > COPLANAR_TOLERANCE) high = Math.min(high, room / normal[2]);
    else if (normal[2] < -COPLANAR_TOLERANCE) low = Math.max(low, room / normal[2]);
    else if (room < 0) return null;
  }
  return high > low ? [low, high] : null;
}

/**
 * Volume, centre and inertia by a midpoint grid of rays along z, each integrated exactly between the planes it
 * crosses. Reads the vertices alone, so it shares neither the method nor the faces of the code under test.
 * @param {number[][]} points
 * @returns {{volume: number, centre: number[], inertia: number[]}}
 * @complexity O(RAYS_PER_SIDE^2 x planes) time
 */
function rayMoments(points) {
  const planes = supportPlanes(points);
  // The grid spans exactly the solid's shadow, so a wall parallel to the rays falls between cells and not inside one.
  const [spanX, spanY] = [0, 1].map((axis) => [Math.min(...points.map((point) => point[axis])), Math.max(...points.map((point) => point[axis]))]);
  const cellX = (spanX[1] - spanX[0]) / RAYS_PER_SIDE;
  const cellY = (spanY[1] - spanY[0]) / RAYS_PER_SIDE;
  let volume = 0;
  const firsts = [0, 0, 0];
  const seconds = MOMENT_AXES.map(() => 0);
  // Hot path: one pass over every ray.
  for (let column = 0; column < RAYS_PER_SIDE; column++) {
    for (let row = 0; row < RAYS_PER_SIDE; row++) {
      const x = spanX[0] + (column + 0.5) * cellX;
      const y = spanY[0] + (row + 0.5) * cellY;
      const span = rayThrough(planes, x, y);
      if (!span) continue;
      const [low, high] = span;
      const length = (high - low) * cellX * cellY;
      const middle = (low + high) / 2;
      volume += length;
      firsts[0] += x * length;
      firsts[1] += y * length;
      firsts[2] += middle * length;
      seconds[0] += x * x * length;
      seconds[1] += y * y * length;
      seconds[2] += ((high * high + high * low + low * low) / 3) * length;
      seconds[3] += x * y * length;
      seconds[4] += x * middle * length;
      seconds[5] += y * middle * length;
    }
  }
  return momentsFrom(volume, firsts, seconds);
}

/** The unit normal of a polygon by Newell's sum, pointing at whoever sees it counter-clockwise. */
function polygonNormal(points) {
  return unit(points.map((point, index) => cross(point, points[(index + 1) % points.length])).reduce(plus));
}

/** Each face is flat and convex, wound counter-clockwise from outside, with its stated normal and offset. */
function assertFacesSound({ vertices, faces, normals, offsets }, what) {
  assert.strictEqual(normals.length, faces.length, `${what}: one normal per face`);
  assert.strictEqual(offsets.length, faces.length, `${what}: one offset per face`);
  faces.forEach((face, faceIndex) => {
    const where = `${what}, face ${faceIndex}`;
    const corners = face.map((index) => vertices[index]);
    const normal = normals[faceIndex];
    const offset = offsets[faceIndex];
    near(lengthOf(normal), 1, GEOMETRY_TOLERANCE, `${where}: length of the normal`);
    corners.forEach((point) => near(dot(normal, point), offset, GEOMETRY_TOLERANCE, `${where}: a corner off its plane`));
    assert.ok(offset > 0, `${where}: the centre is not inside (offset ${offset})`);
    assert.ok(vertices.every((point) => dot(normal, point) <= offset + GEOMETRY_TOLERANCE), `${where}: the normal points inward or a vertex is outside`);
    nearList(polygonNormal(corners), [...normal], COPLANAR_TOLERANCE, `${where}: winding`);
    corners.forEach((point, corner) => {
      const next = corners[(corner + 1) % corners.length];
      const after = corners[(corner + 2) % corners.length];
      assert.ok(dot(cross(minus(next, point), minus(after, next)), normal) > 0, `${where}: corners are out of order`);
    });
  });
}

/** The faces close up: each directed side once, its reverse once, and the edges are exactly those sides. */
function assertClosed({ vertices, faces, edges }, what) {
  const sides = faces.flatMap((face) => face.map((from, corner) => [from, face[(corner + 1) % face.length]]));
  const directed = new Set(sides.map(([from, to]) => `${from}>${to}`));
  assert.strictEqual(directed.size, sides.length, `${what}: a side is walked twice the same way`);
  sides.forEach(([from, to]) => assert.ok(directed.has(`${to}>${from}`), `${what}: side ${from}>${to} has no neighbour`));
  const expected = sides.filter(([from, to]) => from < to).map(([from, to]) => `${from}-${to}`).sort();
  assert.deepStrictEqual(edges.map(([low, high]) => `${low}-${high}`).sort(), expected, `${what}: edges are not the unique [low, high] sides of the faces`);
  assert.strictEqual(vertices.length - edges.length + faces.length, 2, `${what}: vertices - edges + faces`);
  assert.strictEqual(new Set(faces.flat()).size, vertices.length, `${what}: a vertex belongs to no face`);
}

/**
 * Fails unless a solid is what the typedef says: a closed convex hull of its own vertices, centred on its mass.
 * @param {Object} shape  a Solid
 * @param {string} what
 */
function assertWellFormed(shape, what) {
  assertFacesSound(shape, what);
  assertClosed(shape, what);
  const found = supportPlanes(shape.vertices).map((plane) => plane.members.join()).sort();
  assert.deepStrictEqual(shape.faces.map((face) => ascending(face).join()).sort(), found, `${what}: faces are not the faces of the hull of its vertices`);
  nearList(exactMoments(shape).centre, [0, 0, 0], GEOMETRY_TOLERANCE, `${what}: centre of mass`);
  near(shape.radius, Math.max(...shape.vertices.map(lengthOf)), GEOMETRY_TOLERANCE, `${what}: radius`);
}

// ---- witness: a legal numbering ------------------------------------------------------------------------------------

/** The faces round one vertex, counter-clockwise seen from outside. */
function facesRound({ vertices, faces }, vertexIndex) {
  const outward = unit(vertices[vertexIndex]);
  const touching = indicesUpTo(faces.length).filter((faceIndex) => faces[faceIndex].includes(vertexIndex));
  const towards = new Map(touching.map((faceIndex) => [faceIndex, minus(meanOf(faces[faceIndex].map((index) => vertices[index])), vertices[vertexIndex])]));
  const first = towards.get(touching[0]);
  const along = unit(minus(first, times(outward, dot(first, outward))));
  // Crossing outward with the first direction gives the one a quarter turn further on, counter-clockwise from outside.
  const aside = cross(outward, along);
  const angleOf = (faceIndex) => Math.atan2(dot(towards.get(faceIndex), aside), dot(towards.get(faceIndex), along));
  return touching.sort((one, other) => angleOf(one) - angleOf(other));
}

const cyclesByShape = new WeakMap();

/**
 * A numbering as the cycles of labels round each vertex. Two numberings of one solid give the same text exactly when
 * a turn (never a mirror) carries one onto the other, for solids whose vertices read differently.
 * @param {{vertices: number[][], faces: number[][]}} shape
 * @param {ArrayLike<number>} labels  face index -> label
 * @returns {string} every vertex's cycle, started at its least rotation, sorted
 */
function numberingOf(shape, labels) {
  if (!cyclesByShape.has(shape)) cyclesByShape.set(shape, indicesUpTo(shape.vertices.length).map((vertexIndex) => facesRound(shape, vertexIndex)));
  const readFromStart = (cycle) => {
    const read = cycle.map((faceIndex) => labels[faceIndex]);
    return read.map((_, start) => [...read.slice(start), ...read.slice(0, start)].join()).sort()[0];
  };
  return cyclesByShape.get(shape).map(readFromStart).sort().join(' ');
}

/** The face permutation of one mirror plane of the solid: permutation[i] is the mirror image of face i. */
function mirrorPermutation(normals) {
  for (let first = 0; first < normals.length; first++) {
    for (let second = first + 1; second < normals.length; second++) {
      const axis = unit(minus(normals[first], normals[second]));
      const images = normals.map((normal) => minus(normal, times(axis, 2 * dot(normal, axis))));
      const permutation = images.map((image) => normals.findIndex((normal) => lengthOf(minus(normal, image)) < COPLANAR_TOLERANCE));
      if (!permutation.includes(-1)) return permutation;
    }
  }
  throw new Error('the solid has no mirror plane between two faces');
}

/** Labels moved by a face permutation: result[permutation[i]] = labels[i]. */
function movedLabels(labels, permutation) {
  const result = [];
  permutation.forEach((to, from) => {
    result[to] = labels[from];
  });
  return result;
}

const swappedLabels = (labels, first, second) => [...labels].map((label, index) => (index === first ? labels[second] : index === second ? labels[first] : label));

// ---- witness: overlap of posed solids ------------------------------------------------------------------------------

/**
 * A solid placed in the world, with a point list that is reused from step to step.
 * @param {Object} shape   vertices, normals and edges
 * @param {number} size    world units per solid unit
 * @returns {Object} call placeAt before reading it
 */
function posedSolid(shape, size) {
  const edgeVectors = shape.edges.map(([low, high]) => minus(shape.vertices[high], shape.vertices[low]));
  const radius = size * Math.max(...shape.vertices.map(lengthOf));
  const points = new Float64Array(shape.vertices.length * POINT_STRIDE);
  return { shape, size, radius, edgeVectors, position: [0, 0, 0], quaternion: [...IDENTITY], points };
}

/**
 * Moves a posed solid. Hot path, once a body a step: index loops over a reused list.
 * @param {Object} posed
 * @param {ArrayLike<number>} position    3 numbers from positionAt
 * @param {ArrayLike<number>} quaternion  4 numbers from quaternionAt, normalised here
 * @param {number} [positionAt=0]
 * @param {number} [quaternionAt=0]
 */
function placeAt(posed, position, quaternion, positionAt = 0, quaternionAt = 0) {
  const { points, shape, size } = posed;
  let x = quaternion[quaternionAt];
  let y = quaternion[quaternionAt + 1];
  let z = quaternion[quaternionAt + 2];
  let scalar = quaternion[quaternionAt + 3];
  const length = Math.sqrt(x * x + y * y + z * z + scalar * scalar);
  x /= length;
  y /= length;
  z /= length;
  scalar /= length;
  for (let axis = 0; axis < POINT_STRIDE; axis++) posed.position[axis] = position[positionAt + axis];
  posed.quaternion[0] = x;
  posed.quaternion[1] = y;
  posed.quaternion[2] = z;
  posed.quaternion[3] = scalar;
  for (let index = 0; index < shape.vertices.length; index++) {
    const vertex = shape.vertices[index];
    const twiceX = 2 * (y * vertex[2] - z * vertex[1]);
    const twiceY = 2 * (z * vertex[0] - x * vertex[2]);
    const twiceZ = 2 * (x * vertex[1] - y * vertex[0]);
    const at = index * POINT_STRIDE;
    points[at] = posed.position[0] + size * (vertex[0] + scalar * twiceX + y * twiceZ - z * twiceY);
    points[at + 1] = posed.position[1] + size * (vertex[1] + scalar * twiceY + z * twiceX - x * twiceZ);
    points[at + 2] = posed.position[2] + size * (vertex[2] + scalar * twiceZ + x * twiceY - y * twiceX);
  }
}

/** The lowest reach of a posed solid along an axis, in world units. Hot path: an index loop. */
function lowestAlong({ points }, axis) {
  let lowest = Infinity;
  for (let at = 0; at < points.length; at += POINT_STRIDE) lowest = Math.min(lowest, points[at] * axis[0] + points[at + 1] * axis[1] + points[at + 2] * axis[2]);
  return lowest;
}

/** The highest reach of a posed solid along an axis, in world units. Hot path: an index loop. */
function highestAlong({ points }, axis) {
  let highest = -Infinity;
  for (let at = 0; at < points.length; at += POINT_STRIDE) highest = Math.max(highest, points[at] * axis[0] + points[at + 1] * axis[1] + points[at + 2] * axis[2]);
  return highest;
}

/** How far a posed solid is clear of a plane; negative is the depth inside it. */
const clearanceFrom = (posed, plane) => lowestAlong(posed, plane.normal) - plane.offset;

/** Axes that could part two solids, cheapest and likeliest first. */
function* partingAxes(first, second, hint) {
  if (hint && hint.axis) yield hint.axis;
  const between = minus(second.position, first.position);
  if (lengthOf(between) > COPLANAR_TOLERANCE) yield unit(between);
  for (const posed of [first, second]) {
    for (const normal of posed.shape.normals) yield turned(posed.quaternion, normal);
  }
  const secondEdges = second.edgeVectors.map((edge) => turned(second.quaternion, edge));
  for (const localEdge of first.edgeVectors) {
    const firstEdge = turned(first.quaternion, localEdge);
    for (const secondEdge of secondEdges) {
      const across = cross(firstEdge, secondEdge);
      if (lengthOf(across) > COPLANAR_TOLERANCE) yield unit(across);
    }
  }
}

/**
 * The overlap of two convex solids by separating axes: the least over every axis that could part them. Negative
 * means apart by at least that much. Any axis is an upper bound, so a caller that only needs "no more than enough"
 * stops at the first one, and the axis is kept for the next step.
 * @param {Object} first   posed
 * @param {Object} second  posed
 * @param {number} [enough=-Infinity]  stop once the overlap is known to be no more than this, world units
 * @param {{axis: ?number[]}} [hint]   carries the axis that answered last time
 * @returns {number} world units
 * @complexity O((faces + edges^2) x vertices) at worst; O(vertices) when the hint still parts them
 */
function leastOverlap(first, second, enough = -Infinity, hint = null) {
  let least = Infinity;
  for (const axis of partingAxes(first, second, hint)) {
    const overlap = Math.min(highestAlong(first, axis) - lowestAlong(second, axis), highestAlong(second, axis) - lowestAlong(first, axis));
    least = Math.min(least, overlap);
    if (least <= enough) {
      if (hint) hint.axis = axis;
      return least;
    }
  }
  return least;
}

/** Are two posed solids so far apart that their circumspheres are clear by more than the margin? */
function areFarApart(first, second, margin = 0) {
  const reach = first.radius + second.radius + margin;
  const x = first.position[0] - second.position[0];
  const y = first.position[1] - second.position[1];
  const z = first.position[2] - second.position[2];
  return x * x + y * y + z * z > reach * reach;
}

/** Every unordered pair of so many things, each with a place to keep a parting axis. */
const pairsOf = (count) => indicesUpTo(count).flatMap((first) => indicesUpTo(count).slice(first + 1).map((second) => ({ first, second, hint: { axis: null } })));

/**
 * The first pair of posed solids deeper in each other than the bound allows, or null.
 * Hot path: once a step, so a loop that allocates only for pairs that are close.
 */
function deepPair(posed, pairs) {
  for (const { first, second, hint } of pairs) {
    if (areFarApart(posed[first], posed[second])) continue;
    const bound = BODY_OVERLAP_PER_RADIUS * Math.max(posed[first].radius, posed[second].radius) + FLOAT32_TOLERANCE;
    const overlap = leastOverlap(posed[first], posed[second], bound, hint);
    if (!(overlap <= bound)) return { first, second, overlap, bound };
  }
  return null;
}

/** What one posed solid touches: the indices of the planes and of the other solids. */
function touchedBy(posed, index, planes) {
  const margin = TOUCHING_PER_RADIUS * posed[index].radius + FLOAT32_TOLERANCE;
  const others = indicesUpTo(posed.length).filter((other) => other !== index && !areFarApart(posed[index], posed[other], margin));
  return {
    planes: indicesUpTo(planes.length).filter((plane) => clearanceFrom(posed[index], planes[plane]) <= margin),
    bodies: others.filter((other) => leastOverlap(posed[index], posed[other]) >= -margin),
  };
}

/** The face whose turned normal points most along a direction; ties go to the lowest index. */
function faceMostAlong(shape, quaternion, direction) {
  const reaches = shape.normals.map((normal) => dot(turned(quaternion, normal), direction));
  return reaches.indexOf(Math.max(...reaches));
}

// ---- witness: do two solids meet as they fly -----------------------------------------------------------------------

/**
 * Do two posed solids that move straight and do not turn ever come within a margin? Exact: along each axis that
 * could part them the gap changes evenly, so the times at which they are that near are one interval on each axis.
 * @param {Object} first    posed where it starts
 * @param {Object} second   posed where it starts
 * @param {number[]} velocity  of the second as seen from the first, world units a second
 * @param {number} seconds
 * @param {number} [margin=0]  world units; below 0 it asks for that much overlap
 * @returns {boolean}
 * @complexity O((faces + edges^2) x vertices) time
 */
function straightPathsMeet(first, second, velocity, seconds, margin = 0) {
  let enters = 0;
  let leaves = seconds;
  for (const axis of partingAxes(first, second, null)) {
    const lowest = lowestAlong(first, axis) - highestAlong(second, axis) - margin;
    const highest = highestAlong(first, axis) - lowestAlong(second, axis) + margin;
    const speed = dot(axis, velocity);
    if (speed === 0) {
      if (lowest > 0 || highest < 0) return false;
      continue;
    }
    enters = Math.max(enters, Math.min(lowest / speed, highest / speed));
    leaves = Math.min(leaves, Math.max(lowest / speed, highest / speed));
    if (enters > leaves + TIME_TOLERANCE * seconds) return false;
  }
  return true;
}

/** One turn after another: the turn that has the same effect as the earlier and then the later. */
function composed(later, earlier) {
  const laterAxis = later.slice(0, 3);
  const earlierAxis = earlier.slice(0, 3);
  const weighted = plus(times(earlierAxis, later[3]), times(laterAxis, earlier[3]));
  return [...plus(weighted, cross(laterAxis, earlierAxis)), later[3] * earlier[3] - dot(laterAxis, earlierAxis)];
}

/** A body's shape and motion as they are now, copied, for flying on by itself. */
const flightOf = ({ solid, size = 1, position, quaternion = IDENTITY, velocity = [0, 0, 0], spin = [0, 0, 0] }) => ({
  posed: posedSolid(solid, size),
  position: [...position],
  quaternion: [...quaternion],
  velocity: [...velocity],
  spin: [...spin],
});

/** Poses a flight where it is after some seconds with nothing to touch: the parabola, and an even turn. */
function placeInFlight({ posed, position, quaternion, velocity, spin }, gravity, seconds) {
  const moved = plus(plus(position, times(velocity, seconds)), times(gravity, (seconds * seconds) / 2));
  const rate = lengthOf(spin);
  const nowTurned = rate > 0 ? composed(aboutAxis(times(spin, 1 / rate), rate * seconds), quaternion) : quaternion;
  placeAt(posed, moved, nowTurned);
}

/**
 * Do two free flights come within a margin at one of the moments looked at, both ends of the time included?
 * @param {Object} first    a flight
 * @param {Object} second   a flight
 * @param {number} margin   world units; below 0 it asks for that much overlap
 * @param {{seconds: number, gravity?: number[], moments?: number}} options
 * @returns {boolean}
 * @complexity O(moments x (faces + edges^2) x vertices) time at worst
 */
function comesWithin(first, second, margin, { seconds, gravity = [0, 0, 0], moments = MOMENTS_PER_STEP }) {
  const hint = { axis: null };
  for (let moment = 0; moment <= moments; moment++) {
    placeInFlight(first, gravity, (seconds * moment) / moments);
    placeInFlight(second, gravity, (seconds * moment) / moments);
    if (areFarApart(first.posed, second.posed, margin)) continue;
    const enough = -margin - GEOMETRY_TOLERANCE;
    if (leastOverlap(first.posed, second.posed, enough, hint) > enough) return true;
  }
  return false;
}

// ---- witness: energy and momentum ----------------------------------------------------------------------------------

const momentsBySolid = new WeakMap();

/** The witness's own moments of a solid, worked out once. */
function momentsOf(shape) {
  if (!momentsBySolid.has(shape)) momentsBySolid.set(shape, exactMoments(shape));
  return momentsBySolid.get(shape);
}

/** A body's spin and its angular momentum about its centre, both in the body's own frame. */
function ownSpinOf(body) {
  const spin = turned(conjugate(body.quaternion), body.spin);
  const [xx, yy, zz, xy, xz, yz] = momentsOf(body.solid).inertia;
  const turning = [xx * spin[0] + xy * spin[1] + xz * spin[2], xy * spin[0] + yy * spin[1] + yz * spin[2], xz * spin[0] + yz * spin[1] + zz * spin[2]];
  return { spin, momentum: times(turning, body.mass * body.size * body.size) };
}

/**
 * Kinetic plus potential energy, with the witness's own inertia.
 * @param {{bodies: Object[], gravity: number[]}} world
 * @returns {number}
 */
function energyWitness({ bodies, gravity }) {
  let total = 0;
  for (const body of bodies) {
    const { spin, momentum } = ownSpinOf(body);
    total += 0.5 * body.mass * dot(body.velocity, body.velocity) + 0.5 * dot(spin, momentum) - body.mass * dot(gravity, body.position);
  }
  return total;
}

const momentumWitness = ({ bodies }) => bodies.map((body) => times(body.velocity, body.mass)).reduce(plus);
/** Angular momentum about the world's origin. */
const angularMomentumWitness = ({ bodies }) => bodies.map((body) => plus(cross(body.position, times(body.velocity, body.mass)), turned(body.quaternion, ownSpinOf(body).momentum))).reduce(plus);

// ---- witness: bit-identical source and run -------------------------------------------------------------------------

/** What Math offers that gives the same bits in every engine: exact or correctly rounded operations, and constants. */
const EXACT_MATH = new Set(['sqrt', 'abs', 'min', 'max', 'floor', 'ceil', 'round', 'trunc', 'sign', 'imul', 'fround', 'PI', 'SQRT2', 'SQRT1_2']);
/** Names that a marker never excuses: chance and the clock. */
const NEVER_EXCUSED = new Set(['random', 'Date', 'performance', 'crypto']);
/** Token types whose text is code; the text of everything else is blanked. */
const CODE_TOKENS = new Set(['ident', 'punct', 'number', 'template']);

/**
 * The uses in a source of anything whose bits may differ between engines or runs.
 * @param {string} source
 * @param {{mayMark?: boolean}} [options]  whether a line with the marker comment may use trigonometry
 * @returns {{faults: string[], markedLines: number}}
 */
function inexactUses(source, { mayMark = false } = {}) {
  let end = 0;
  const code = tokenize(source)
    .map((token) => {
      const gap = source.slice(end, token.start);
      end = token.end;
      return gap + (CODE_TOKENS.has(token.type) ? token.value : token.value.replace(/[^\n]/g, ' '));
    })
    .join('');
  const sourceLines = source.split('\n');
  const faults = [];
  let markedLines = 0;
  code.split('\n').forEach((line, index) => {
    const names = [
      ...[...line.matchAll(/\bMath\s*\.\s*(\w+)/g)].map((match) => match[1]).filter((name) => !EXACT_MATH.has(name)),
      ...[...line.matchAll(/\b(Date|performance|crypto)\b/g)].map((match) => match[1]),
      ...(/\bMath\b(?!\s*\.)/.test(line) ? ['Math taken whole'] : []),
      ...(line.includes('**') ? ['** (pow)'] : []),
    ];
    if (!names.length) return;
    const isMarked = mayMark && sourceLines[index].includes(ANGLE_MARKER) && !line.includes(ANGLE_MARKER) && !names.some((name) => NEVER_EXCUSED.has(name));
    if (isMarked) markedLines++;
    else faults.push(`line ${index + 1}: ${names.join(', ')}`);
  });
  return { faults, markedLines };
}

/**
 * Runs the body with every inexact Math function and the clock replaced by one that throws, then restores them.
 * It catches what the source scan cannot: such a call reached through another kit file.
 * @param {function(): *} body
 */
function withInexactTrapped(body) {
  const mathNames = Object.getOwnPropertyNames(Math).filter((name) => typeof Math[name] === 'function' && !EXACT_MATH.has(name));
  const targets = [...mathNames.map((name) => [Math, name, `Math.${name}`]), [Date, 'now', 'Date.now'], [performance, 'now', 'performance.now']];
  const saved = targets.map(([owner, name]) => owner[name]);
  targets.forEach(([owner, name, label]) => {
    owner[name] = () => {
      throw new Error(`${label} was called on a simulation path`);
    };
  });
  try {
    return body();
  } finally {
    targets.forEach(([owner, name], index) => {
      owner[name] = saved[index];
    });
  }
}

/**
 * Counts the calls of one method while the body runs, then restores it.
 * @returns {number} the calls
 */
function countingCalls(owner, name, body) {
  const original = owner[name];
  let calls = 0;
  owner[name] = (...given) => {
    calls++;
    return original.apply(owner, given);
  };
  try {
    body();
  } finally {
    owner[name] = original;
  }
  return calls;
}

// ---- the registry of tests -----------------------------------------------------------------------------------------

/** What each section loads (the names its tests use) and which of those are the new files it holds to account. */
const SECTIONS = {
  solid: { selection: ['solid', 'rng'], files: ['solid'] },
  rigid: { selection: ['rigid', 'solid', 'rng'], files: ['solid', 'rigid'] },
  take: { selection: ['take'], files: ['take'] },
  cast: { selection: ['cast', 'rigid', 'solid', 'take'], files: ['solid', 'rigid', 'take', 'cast'] },
  picture: { selection: ['solid-picture', 'solid'], files: ['solid', 'solid-picture'] },
};
/** The name a kit file adds to Kit when it is not the file's own name (a file name is dashed, a Kit name is not). */
const KIT_NAME_OF = { 'solid-picture': 'solidPicture' };
/** The section of the witnesses' own tests, which need no kit and run in every selection. */
const WITNESS_SECTION = 'witness';

const tests = [];
/**
 * Adds one test. Its body is given the section's own Kit and the run's options.
 * @param {string} section
 * @param {string} name
 * @param {function(Object, {throws: number}): void} body
 */
const test = (section, name, body) => tests.push({ section, name, body });

/** The source check of one file, under that file's own section. */
function testSource(name) {
  test(name, `source: kit/${name}.js holds nothing whose bits differ between engines or runs`, () => {
    const { faults, markedLines } = inexactUses(fs.readFileSync(path.join(DEFAULT_KIT_DIRECTORY, `${name}.js`), 'utf8'), { mayMark: name === 'solid' });
    assert.deepStrictEqual(faults, [], `kit/${name}.js: ${faults.join('; ')}`);
    assert.ok(markedLines <= MOST_MARKED_LINES, `kit/${name}.js has ${markedLines} lines marked "${ANGLE_MARKER}", over ${MOST_MARKED_LINES}`);
  });
}

// ---- literal fixtures and values worked by hand --------------------------------------------------------------------

const ROOT_THREE = Math.sqrt(3);
const ROOT_FIVE = Math.sqrt(5);
const ROOT_HALF = Math.sqrt(0.5);
const QUARTER_ABOUT_X = [ROOT_HALF, 0, 0, ROOT_HALF];
const QUARTER_ABOUT_Y = [0, ROOT_HALF, 0, ROOT_HALF];
const QUARTER_ABOUT_Z = [0, 0, ROOT_HALF, ROOT_HALF];
/** Standard gravity of Kit.rigid.world, units per second squared (stated). */
const GRAVITY = 9.8;
/** The default step of Kit.rigid.world, in seconds (stated). */
const STEP_SECONDS = 1 / 240;
const stepsIn = (seconds) => Math.round(seconds / STEP_SECONDS);

/** A fixture from vertices and faces written out: normals, offsets, edges and radius follow from them. */
function literalSolid(vertices, faces) {
  const normals = faces.map((face) => polygonNormal(face.map((index) => vertices[index])));
  const offsets = faces.map((face, index) => dot(normals[index], vertices[face[0]]));
  const sides = faces.flatMap((face) => face.map((from, corner) => [from, face[(corner + 1) % face.length]]));
  return { vertices, faces, normals, offsets, edges: sides.filter(([from, to]) => from < to), radius: Math.max(...vertices.map(lengthOf)) };
}

/** Corners of the cube of half side 1; a corner's index has bit 0 for +x, bit 1 for +y and bit 2 for +z. */
const CUBE_CORNERS = [[-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1], [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]];
/** Its faces, in the order +x, -x, +y, -y, +z, -z, each counter-clockwise from outside. */
const CUBE_FACES = [[1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]];
/** An ordinary numbering of those faces: opposite faces sum to 7. */
const CUBE_LABELS = [1, 6, 2, 5, 3, 4];
/** Where a quarter turn about +z carries each of those faces: +x to +y, -x to -y, +y to -x, -y to +x. */
const CUBE_QUARTER_TURN_FACES = [2, 3, 1, 0, 4, 5];
const SIDE_TWO_CUBE = literalSolid(CUBE_CORNERS, CUBE_FACES);
const UNIT_CUBE = literalSolid(CUBE_CORNERS.map((point) => times(point, 1 / ROOT_THREE)), CUBE_FACES);
const UNIT_TETRAHEDRON = literalSolid([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((point) => times(point, 1 / ROOT_THREE)), [[1, 3, 2], [0, 2, 3], [0, 3, 1], [0, 1, 2]]);
const UNIT_OCTAHEDRON = literalSolid([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]]);
/** The corner tetrahedron with legs of 1, which has no symmetry about the axes. */
const CORNER_POINTS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
const CORNER_FACES = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
/** By hand for it: volume 1/6, centre 1/4 on each axis, each moment 3/40 and each tensor product +1/80. */
const CORNER_HAND = { volume: 1 / 6, centre: [1 / 4, 1 / 4, 1 / 4], inertia: [3 / 40, 3 / 40, 3 / 40, 1 / 80, 1 / 80, 1 / 80] };
const CORNER_TETRAHEDRON = literalSolid(CORNER_POINTS.map((point) => minus(point, CORNER_HAND.centre)), CORNER_FACES);

/** A box's moment about an axis is the sum of its other two sides squared, over this. */
const BOX_MOMENT_DIVISOR = 12;
/** Vertices, edges and faces of any box. */
const BOX_COUNTS = [8, 12, 6];
/**
 * Energies by hand, held to the witness and to Kit.rigid.energy alike. The cube of circumradius 1 at size 2 has a
 * moment of 3 x 4 x 2/9 about any axis; the corner tetrahedron spun about (1, 1, 0) has w I w of 0.175, and of
 * 0.125 once it has been turned a quarter about z.
 */
const HAND_ENERGY = {
  CUBE: { size: 2, mass: 3, position: [0, 5, 0] },
  VELOCITY: [1, 2, 2],
  KINETIC: (3 * 9) / 2,
  SPIN: [0, 0, 4],
  ROTATIONAL: 64 / 3,
  POTENTIAL: 3 * GRAVITY * 5,
  RAISED_BY: 2,
  LOPSIDED_SPIN: [1, 1, 0],
  LOPSIDED: 0.175 / 2,
  LOPSIDED_TURNED: 0.125 / 2,
};
/** Two cubes of side 2 by hand: one 1.8 along x from the other overlaps it by 0.2; one centred 0.9 up is 0.1 in the floor. */
const HAND_OVERLAP = { BESIDE: [1.8, 0.3, 0.4], BETWEEN: 0.2, CLEAR: [2.3, 0.3, 0.4], GAP: 0.3, TURNED_AT: 2.2, SUNK_HEIGHT: 0.9, SUNK: 0.1 };

/** A cube of side 1 typed by hand, for tests that may use no shape of the kit. Its inertia per unit mass is side squared over six. */
const HAND_CUBE = { ...literalSolid(CUBE_CORNERS.map((point) => times(point, 1 / 2)), CUBE_FACES), inertia: [1 / 6, 1 / 6, 1 / 6, 0, 0, 0] };
/** One such cube passes a still one along x, its path overlapping by OVERLAP or clear by GAP, and is well past after SECONDS. */
const HAND_PASS = { START: -2, VELOCITY: [4, 0, 0], OVERLAP: 0.1, GAP: 0.06, SECONDS: 1 };
/** Centres this far apart as one cube makes a quarter turn: 1.15 is under 1/2 + 1/root 2 = 1.207, and 1.25 is over it. */
const HAND_SWEEP = { REACHED: 1.15, CLEAR: 1.25 };

const GOLDEN = (1 + ROOT_FIVE) / 2;
const DODECAHEDRON_EDGE = 4 / (ROOT_THREE * (1 + ROOT_FIVE));
const ICOSAHEDRON_EDGE = 4 / Math.sqrt(10 + 2 * ROOT_FIVE);
/**
 * The standard shapes at circumradius 1. Volume and the moment about any axis (per unit mass) are the textbook
 * closed forms in the edge a, worked for that circumradius: tetrahedron a*a/20, cube a*a/6, octahedron a*a/10,
 * dodecahedron a*a(39 golden + 28)/150, icosahedron a*a golden*golden/10. The kite solid is left to the rays.
 */
const DODECAHEDRON_HAND = { volume: ((15 + 7 * ROOT_FIVE) / 4) * DODECAHEDRON_EDGE ** 3, moment: (DODECAHEDRON_EDGE ** 2 * (39 * GOLDEN + 28)) / 150 };
const ICOSAHEDRON_HAND = { volume: ((5 * (3 + ROOT_FIVE)) / 12) * ICOSAHEDRON_EDGE ** 3, moment: (ICOSAHEDRON_EDGE ** 2 * GOLDEN * GOLDEN) / 10 };
const SHAPE_FACTS = {
  tetrahedron: { vertices: 4, edges: 6, faces: 4, corners: 3, rotations: 12, regular: true, volume: (8 * ROOT_THREE) / 27, moment: 2 / 15 },
  cube: { vertices: 8, edges: 12, faces: 6, corners: 4, rotations: 24, regular: true, volume: 8 / (3 * ROOT_THREE), moment: 2 / 9 },
  octahedron: { vertices: 6, edges: 12, faces: 8, corners: 3, rotations: 24, regular: true, volume: 4 / 3, moment: 1 / 5 },
  trapezohedron: { vertices: 12, edges: 20, faces: 10, corners: 4, rotations: 10, regular: false },
  dodecahedron: { vertices: 20, edges: 30, faces: 12, corners: 5, rotations: 60, regular: true, ...DODECAHEDRON_HAND },
  icosahedron: { vertices: 12, edges: 30, faces: 20, corners: 3, rotations: 60, regular: true, ...ICOSAHEDRON_HAND },
};
const SHAPE_IDS = Object.keys(SHAPE_FACTS);

// ---- witness: can each say yes and no ------------------------------------------------------------------------------

test(WITNESS_SECTION, 'the shape check accepts a literal cube, tetrahedron and octahedron', () => {
  [UNIT_CUBE, UNIT_TETRAHEDRON, UNIT_OCTAHEDRON, CORNER_TETRAHEDRON].forEach((shape, index) => assertWellFormed(shape, `fixture ${index}`));
});

test(WITNESS_SECTION, 'the shape check rejects a reversed face, a bent face, a missing face and an inward normal', () => {
  const altered = (changes) => ({ ...UNIT_CUBE, ...changes });
  const broken = {
    reversed: altered({ faces: UNIT_CUBE.faces.map((face, index) => (index ? face : [...face].reverse())) }),
    bent: altered({ vertices: UNIT_CUBE.vertices.map((point, index) => (index ? point : times(point, 1.01))) }),
    missing: altered({ faces: UNIT_CUBE.faces.slice(1), normals: UNIT_CUBE.normals.slice(1), offsets: UNIT_CUBE.offsets.slice(1) }),
    inward: altered({ normals: UNIT_CUBE.normals.map((normal, index) => (index ? normal : times(normal, -1))) }),
    'inside out': altered({ faces: UNIT_CUBE.faces.map((face) => [...face].reverse()) }),
    unordered: altered({ faces: UNIT_CUBE.faces.map((face, index) => (index ? face : [face[0], face[2], face[1], face[3]])) }),
  };
  Object.entries(broken).forEach(([what, shape]) => assert.throws(() => assertWellFormed(shape, what), assert.AssertionError, `${what}: a broken cube was accepted`));
});

test(WITNESS_SECTION, 'supporting planes: 6, 4 and 8 faces, and an interior point adds none', () => {
  assert.strictEqual(supportPlanes(UNIT_CUBE.vertices).length, 6);
  assert.strictEqual(supportPlanes(UNIT_TETRAHEDRON.vertices).length, 4);
  assert.strictEqual(supportPlanes(UNIT_OCTAHEDRON.vertices).length, 8);
  const padded = supportPlanes([...CUBE_CORNERS, [0.25, -0.5, 0.125]]);
  assert.strictEqual(padded.length, 6, 'an interior point added a face');
  assert.ok(padded.every((plane) => !plane.members.includes(CUBE_CORNERS.length)), 'an interior point is on a face');
});

test(WITNESS_SECTION, 'exact moments and ray integration both give the values worked by hand', () => {
  const cases = [
    ...[['cube', UNIT_CUBE], ['tetrahedron', UNIT_TETRAHEDRON], ['octahedron', UNIT_OCTAHEDRON]].map(([id, shape]) => {
      const { volume, moment } = SHAPE_FACTS[id];
      return { id, shape, hand: { volume, centre: [0, 0, 0], inertia: [moment, moment, moment, 0, 0, 0] } };
    }),
    { id: 'corner tetrahedron', shape: { vertices: CORNER_POINTS, faces: CORNER_FACES }, hand: CORNER_HAND },
  ];
  cases.forEach(({ id, shape, hand }) => {
    const exact = exactMoments(shape);
    near(exact.volume, hand.volume, GEOMETRY_TOLERANCE, `${id}: exact volume`);
    nearList(exact.centre, hand.centre, GEOMETRY_TOLERANCE, `${id}: exact centre`);
    nearList(exact.inertia, hand.inertia, GEOMETRY_TOLERANCE, `${id}: exact inertia`);
    const rays = rayMoments(shape.vertices);
    near(rays.volume, hand.volume, hand.volume * RAY_RELATIVE_TOLERANCE, `${id}: ray volume`);
    rays.inertia.forEach((value, index) =>
      near(value, hand.inertia[index], index < DIAGONAL_MOMENTS ? hand.inertia[index] * RAY_RELATIVE_TOLERANCE : RAY_PRODUCT_TOLERANCE, `${id}: ray inertia ${index}`)
    );
  });
  const stretched = exactMoments({ vertices: UNIT_CUBE.vertices.map(([x, y, z]) => [x * 1.1, y, z]), faces: CUBE_FACES });
  assert.ok(Math.abs(stretched.volume - SHAPE_FACTS.cube.volume) > SHAPE_FACTS.cube.volume * RAY_RELATIVE_TOLERANCE, 'a stretched cube passes for a cube');
});

test(WITNESS_SECTION, 'the numbering check accepts every turn tried and rejects a mirror and every swap', () => {
  const asMade = numberingOf(UNIT_CUBE, CUBE_LABELS);
  let labels = CUBE_LABELS;
  for (let quarter = 0; quarter < 4; quarter++) {
    assert.strictEqual(numberingOf(UNIT_CUBE, labels), asMade, `quarter turn ${quarter} was refused`);
    labels = movedLabels(labels, CUBE_QUARTER_TURN_FACES);
  }
  assert.notStrictEqual(numberingOf(UNIT_CUBE, movedLabels(CUBE_LABELS, mirrorPermutation(UNIT_CUBE.normals))), asMade, 'a mirrored cube was accepted');
  pairsOf(CUBE_LABELS.length).forEach(({ first, second }) =>
    assert.notStrictEqual(numberingOf(UNIT_CUBE, swappedLabels(CUBE_LABELS, first, second)), asMade, `faces ${first} and ${second} swapped were accepted`)
  );
  // Four faces: one swap is a mirror, two separate swaps are a half turn.
  const fourLabels = [1, 2, 3, 4];
  const fourMade = numberingOf(UNIT_TETRAHEDRON, fourLabels);
  assert.notStrictEqual(numberingOf(UNIT_TETRAHEDRON, [2, 1, 3, 4]), fourMade, 'a mirrored tetrahedron was accepted');
  assert.strictEqual(numberingOf(UNIT_TETRAHEDRON, [2, 1, 4, 3]), fourMade, 'a half-turned tetrahedron was refused');
});

test(WITNESS_SECTION, 'overlap: depths and gaps worked by hand, square and turned', () => {
  const first = posedSolid(SIDE_TWO_CUBE, 1);
  const second = posedSolid(SIDE_TWO_CUBE, 1);
  placeAt(first, [0, 0, 0], IDENTITY);
  placeAt(second, HAND_OVERLAP.BESIDE, IDENTITY);
  near(leastOverlap(first, second), HAND_OVERLAP.BETWEEN, GEOMETRY_TOLERANCE, 'two cubes 1.8 apart overlap by 0.2');
  assert.strictEqual(deepPair([first, second], pairsOf(2)).first, 0, 'that overlap is over the bound and was not reported');
  placeAt(second, HAND_OVERLAP.CLEAR, IDENTITY);
  near(leastOverlap(first, second), -HAND_OVERLAP.GAP, GEOMETRY_TOLERANCE, 'two cubes 2.3 apart have a gap of 0.3');
  assert.strictEqual(deepPair([first, second], pairsOf(2)), null, 'two cubes apart were reported');
  placeAt(second, [HAND_OVERLAP.TURNED_AT, 0, 0], aboutAxis([0, 0, 1], Math.PI / 4));
  near(leastOverlap(first, second), 1 + Math.SQRT2 - HAND_OVERLAP.TURNED_AT, GEOMETRY_TOLERANCE, 'a cube turned 45 degrees reaches root two');
  // Two cubes crossed edge over edge: only the cross of those two edges is the axis straight through both.
  const crossed = (lift) => {
    placeAt(first, [0, 0, 0], aboutAxis([0, 0, 1], Math.PI / 4));
    placeAt(second, [HAND_OVERLAP.GAP, 2 * Math.SQRT2 + lift, HAND_OVERLAP.BETWEEN], aboutAxis([1, 0, 0], Math.PI / 4));
  };
  crossed(HAND_OVERLAP.BETWEEN);
  near(leastOverlap(first, second), -HAND_OVERLAP.BETWEEN, GEOMETRY_TOLERANCE, 'crossed edges held apart');
  crossed(-GEOMETRY_TOLERANCE);
  assert.strictEqual(deepPair([first, second], pairsOf(2)), null, 'two edges that only just cross were reported as deep');
  placeAt(first, [0, 0, 0], IDENTITY);
  near(clearanceFrom(first, { normal: UP, offset: -HAND_OVERLAP.SUNK_HEIGHT }), -HAND_OVERLAP.SUNK, GEOMETRY_TOLERANCE, 'depth in a plane');
});

test(WITNESS_SECTION, 'straight paths: touch for a pair known to overlap on the way, apart for one known to be clear', () => {
  const [still, mover] = [posedSolid(HAND_CUBE, 1), posedSolid(HAND_CUBE, 1)];
  const { START, VELOCITY, OVERLAP, GAP, SECONDS } = HAND_PASS;
  const verdict = (height, margin) => {
    placeAt(still, [0, 0, 0], IDENTITY);
    placeAt(mover, [START, height, 0], IDENTITY);
    return straightPathsMeet(still, mover, VELOCITY, SECONDS, margin) ? 'touch' : 'apart';
  };
  assert.strictEqual(verdict(1 - OVERLAP, 0), 'touch', 'paths that overlap by 0.1');
  assert.strictEqual(verdict(1 + GAP, 0), 'apart', 'paths with a gap of 0.06');
  assert.strictEqual(verdict(1 + GAP, 2 * GAP), 'touch', 'a gap of 0.06 is within a margin of 0.12');
  assert.strictEqual(verdict(1 - OVERLAP, -2 * OVERLAP), 'apart', 'an overlap of 0.1 is no overlap of 0.2');
  placeAt(mover, [START, 0, 0], IDENTITY);
  placeAt(still, [0, 0, 0], IDENTITY);
  assert.strictEqual(straightPathsMeet(still, mover, VELOCITY, SECONDS / 10), false, 'too little time to get there');
});

test(WITNESS_SECTION, 'free flight: touch for a pair that overlaps only between the ends, apart for one known to be clear', () => {
  const { START, VELOCITY, OVERLAP, GAP, SECONDS } = HAND_PASS;
  const still = flightOf({ solid: HAND_CUBE, position: [0, 0, 0] });
  const verdict = (row, options) => (comesWithin(still, flightOf({ solid: HAND_CUBE, ...row }), 0, options) ? 'touch' : 'apart');
  const passing = (height) => ({ position: [START, height, 0], velocity: VELOCITY });
  assert.strictEqual(verdict(passing(1 - OVERLAP), { seconds: SECONDS }), 'touch', 'straight, overlapping on the way');
  assert.strictEqual(verdict(passing(1 + GAP), { seconds: SECONDS }), 'apart', 'straight, with a gap of 0.06');
  assert.strictEqual(verdict(passing(1 - OVERLAP), { seconds: SECONDS, moments: 1 }), 'apart', 'both ends alone are clear');
  // Turned a quarter about z, the side 1 cube reaches half of root two at 45 degrees and one half at either end.
  const { REACHED, CLEAR } = HAND_SWEEP;
  const sweeping = (distance) => ({ position: [distance, 0, 0], spin: [0, 0, Math.PI / 2] });
  assert.strictEqual(verdict(sweeping(REACHED), { seconds: 1 }), 'touch', 'a corner swept into the neighbour');
  assert.strictEqual(verdict(sweeping(CLEAR), { seconds: 1 }), 'apart', 'a corner swept just short of the neighbour');
  assert.strictEqual(verdict(sweeping(REACHED), { seconds: 1, moments: 1 }), 'apart', 'the two ends of the quarter turn are clear');
  const falling = { seconds: 1, gravity: [0, -GRAVITY, 0] };
  assert.strictEqual(verdict({ position: [0, 1 + GAP, 0] }, falling), 'apart', 'two cubes falling together keep their gap');
  assert.strictEqual(verdict({ position: [0, 1 + GAP, 0], velocity: [0, -1, 0] }, falling), 'touch', 'one falling faster catches the other');
});

test(WITNESS_SECTION, 'contact: a cube on the floor touches it, one held above does not', () => {
  const floor = [{ normal: UP, offset: 0 }];
  const cube = posedSolid(SIDE_TWO_CUBE, 1);
  placeAt(cube, [0, 1, 0], IDENTITY);
  assert.deepStrictEqual(touchedBy([cube], 0, floor), { planes: [0], bodies: [] });
  placeAt(cube, [0, 1.1, 0], IDENTITY);
  assert.deepStrictEqual(touchedBy([cube], 0, floor), { planes: [], bodies: [] });
  const beside = posedSolid(SIDE_TWO_CUBE, 1);
  placeAt(cube, [0, 1, 0], IDENTITY);
  placeAt(beside, [2, 1, 0], IDENTITY);
  assert.deepStrictEqual(touchedBy([cube, beside], 0, floor), { planes: [0], bodies: [1] }, 'two cubes face to face');
  placeAt(beside, [2 + HAND_OVERLAP.SUNK, 1, 0], IDENTITY);
  assert.deepStrictEqual(touchedBy([cube, beside], 0, floor), { planes: [0], bodies: [] }, 'two cubes close and clear');
});

test(WITNESS_SECTION, 'energy: kinetic, rotational and potential worked by hand, and the sign of a product', () => {
  const gravity = [0, -GRAVITY, 0];
  const { CUBE, VELOCITY, SPIN, KINETIC, ROTATIONAL, POTENTIAL, LOPSIDED_SPIN, LOPSIDED, LOPSIDED_TURNED } = HAND_ENERGY;
  const cube = { ...CUBE, solid: UNIT_CUBE, quaternion: IDENTITY, velocity: VELOCITY, spin: SPIN };
  near(energyWitness({ bodies: [cube], gravity }), KINETIC + ROTATIONAL + POTENTIAL, GEOMETRY_TOLERANCE, 'the energy of a cube');
  const still = { solid: CORNER_TETRAHEDRON, size: 1, mass: 1, position: [0, 0, 0], quaternion: IDENTITY, velocity: [0, 0, 0], spin: LOPSIDED_SPIN };
  near(energyWitness({ bodies: [still], gravity }), LOPSIDED, GEOMETRY_TOLERANCE, 'spin along both legs');
  near(energyWitness({ bodies: [{ ...still, quaternion: QUARTER_ABOUT_Z }], gravity }), LOPSIDED_TURNED, GEOMETRY_TOLERANCE, 'the same spin on a turned body');
});

test(WITNESS_SECTION, 'turns and angles: the quarter turns worked by hand', () => {
  nearList(turned(QUARTER_ABOUT_X, [1, 2, 3]), [1, -3, 2], GEOMETRY_TOLERANCE, 'about x');
  nearList(turned(QUARTER_ABOUT_Y, [1, 2, 3]), [3, 2, -1], GEOMETRY_TOLERANCE, 'about y');
  nearList(turned(QUARTER_ABOUT_Z, [1, 2, 3]), [-2, 1, 3], GEOMETRY_TOLERANCE, 'about z');
  near(degreesBetween(UP, turned(aboutAxis([1, 0, 0], FLAT_DEGREES * RADIANS_PER_DEGREE), UP)), FLAT_DEGREES, GEOMETRY_TOLERANCE, 'half a degree');
  near(degreesTurned(IDENTITY, QUARTER_ABOUT_X), 90, COPLANAR_TOLERANCE, 'a quarter turn');
});

test(WITNESS_SECTION, 'the source check rejects chance, the clock and inexact maths, and accepts what is exact', () => {
  const refused = ['Math.sin(x)', 'Math . hypot(x, y)', 'Math.random()', 'Date.now()', 'performance.now()', 'x ** 3', 'const { pow } = Math;', `\`\${Math.exp(x)}\``, `Math.cos(x) // not the marker`];
  refused.forEach((line) => assert.strictEqual(inexactUses(line, { mayMark: true }).faults.length, 1, `"${line}" was accepted`));
  ['Math.sqrt(x * x + Math.abs(y))', '// Math.sin is banned here', "fail('no Math.sin here')"].forEach((line) =>
    assert.deepStrictEqual(inexactUses(line).faults, [], `"${line}" was refused`)
  );
  const marked = `const x = Math.cos(angle); // ${ANGLE_MARKER}`;
  assert.deepStrictEqual(inexactUses(marked, { mayMark: true }), { faults: [], markedLines: 1 });
  assert.strictEqual(inexactUses(marked).faults.length, 1, 'the marker excuses only kit/solid.js');
  assert.strictEqual(inexactUses(`Math.random(); // ${ANGLE_MARKER}`, { mayMark: true }).faults.length, 1, 'the marker excused chance');
});

test(WITNESS_SECTION, 'the run trap and the call counter catch a call, then restore what they replaced', () => {
  const sine = Math.sin;
  assert.throws(() => withInexactTrapped(() => Math.sin(1)), /Math\.sin was called/);
  assert.throws(() => withInexactTrapped(() => Date.now()), /Date\.now was called/);
  assert.strictEqual(withInexactTrapped(() => Math.sqrt(4)), 2);
  assert.strictEqual(Math.sin, sine, 'Math.sin was not restored');
  const owner = { double: (value) => value * 2 };
  const double = owner.double;
  assert.strictEqual(countingCalls(owner, 'double', () => owner.double(2) + owner.double(3)), 2);
  assert.strictEqual(owner.double, double, 'the counted method was not restored');
});

test(WITNESS_SECTION, 'a tally reports a failure and refuses to pass when nothing was checked', () => {
  const report = tally();
  assert.throws(() => report.expectClean('flat'), /nothing was checked/);
  report.check('flat', true, () => '');
  report.expectClean('flat');
  // Every bound is written so that a number that is not one fails it.
  const notANumber = Math.sqrt(-1);
  report.check('flat', notANumber <= 1, () => 'not a number');
  assert.throws(() => report.expectClean('flat'), /not a number/);
});

// ---- solid ---------------------------------------------------------------------------------------------------------

/** Points a hull must refuse as too many: far over any limit that suits a piece of a few dozen corners. */
const TOO_MANY_POINTS = 5000;
/** Points added inside the shuffled box, so it has no more than a dodecahedron's 20, and the share of its half sides they keep within. */
const INTERIOR = { COUNT: 12, SHARE: 0.9 };
/** A box with three different sides, so no turn swaps two axes. */
const UNEVEN_BOX = [2, 4, 6];
const PRISM_FIXTURE = { SIDES: 6, RADIUS: 1.5, HEIGHT: 0.5 };
/** Where test labels start, so that no label equals the index of its face. */
const FIRST_TEST_LABEL = 100;
/** Seeded turns on which faceAlong is compared with the witness, per shape. */
const RANDOM_TURNS = 200;

/** The face of a solid whose normal is this direction, or -1. */
const faceFacing = (shape, direction) => shape.normals.findIndex((normal) => lengthOf(minus(normal, direction)) < COPLANAR_TOLERANCE);

/** Every test solid by a name to report: the six standard shapes, the uneven box and the prism. */
const testSolids = (Kit) => [
  ...SHAPE_IDS.map((id) => [id, Kit.solid.SHAPES[id]]),
  ['box', Kit.solid.box(UNEVEN_BOX)],
  ['prism', Kit.solid.prism(PRISM_FIXTURE.SIDES, PRISM_FIXTURE.RADIUS, PRISM_FIXTURE.HEIGHT)],
];

testSource('solid');

test('solid', 'the six standard shapes, frozen, each with the right faces, edges, vertices and corners', (Kit) => {
  assert.deepStrictEqual(Object.keys(Kit.solid.SHAPES).sort(), [...SHAPE_IDS].sort(), 'the names in SHAPES');
  assert.ok(Object.isFrozen(Kit.solid.SHAPES), 'SHAPES is not frozen');
  SHAPE_IDS.forEach((id) => {
    const shape = Kit.solid.SHAPES[id];
    const facts = SHAPE_FACTS[id];
    assert.strictEqual(typeof shape.id, 'string', `${id}: id`);
    assert.ok(isDeepFrozen(shape), `${id} can be written to`);
    assert.deepStrictEqual([shape.vertices.length, shape.edges.length, shape.faces.length], [facts.vertices, facts.edges, facts.faces], `${id}: vertices, edges, faces`);
    shape.faces.forEach((face) => assert.strictEqual(face.length, facts.corners, `${id}: corners of a face`));
    assert.strictEqual(shape.vertices.length - shape.edges.length + shape.faces.length, 2, `${id}: Euler`);
  });
});

test('solid', 'every solid is a closed convex hull: planar faces wound from outside, outward normals, offsets, centred', (Kit) => {
  testSolids(Kit).forEach(([id, shape]) => assertWellFormed(shape, id));
});

test('solid', 'circumradius 1: regular shapes on the unit sphere with equal edges, the ten faces true kites', (Kit) => {
  SHAPE_IDS.forEach((id) => {
    const shape = Kit.solid.SHAPES[id];
    near(Math.max(...shape.vertices.map(lengthOf)), 1, GEOMETRY_TOLERANCE, `${id}: circumradius`);
    near(shape.radius, 1, GEOMETRY_TOLERANCE, `${id}: radius`);
    const edgeLengths = shape.edges.map(([low, high]) => lengthOf(minus(shape.vertices[low], shape.vertices[high])));
    if (SHAPE_FACTS[id].regular) {
      shape.vertices.forEach((point) => near(lengthOf(point), 1, GEOMETRY_TOLERANCE, `${id}: a vertex off the sphere`));
      edgeLengths.forEach((length) => near(length, edgeLengths[0], GEOMETRY_TOLERANCE, `${id}: edges differ`));
      return;
    }
    shape.faces.forEach((face) => {
      const sides = ascending(face.map((from, corner) => lengthOf(minus(shape.vertices[from], shape.vertices[face[(corner + 1) % face.length]]))));
      near(sides[0], sides[1], GEOMETRY_TOLERANCE, `${id}: short sides of a kite`);
      near(sides[2], sides[3], GEOMETRY_TOLERANCE, `${id}: long sides of a kite`);
    });
  });
});

test('solid', 'volume and inertia as worked by hand', (Kit) => {
  SHAPE_IDS.filter((id) => SHAPE_FACTS[id].regular).forEach((id) => {
    const { volume, moment } = SHAPE_FACTS[id];
    near(Kit.solid.SHAPES[id].volume, volume, GEOMETRY_TOLERANCE, `${id}: volume`);
    nearList(Kit.solid.SHAPES[id].inertia, [moment, moment, moment, 0, 0, 0], GEOMETRY_TOLERANCE, `${id}: inertia`);
  });
  const [width, height, depth] = UNEVEN_BOX;
  const box = Kit.solid.box(UNEVEN_BOX);
  near(box.volume, width * height * depth, GEOMETRY_TOLERANCE * box.volume, 'box: volume');
  const squares = UNEVEN_BOX.map((side) => side * side);
  nearList(box.inertia, [...[squares[1] + squares[2], squares[0] + squares[2], squares[0] + squares[1]].map((sum) => sum / BOX_MOMENT_DIVISOR), 0, 0, 0], GEOMETRY_TOLERANCE, 'box: inertia');
});

test('solid', 'volume and inertia of every solid against ray integration through its own vertices', (Kit) => {
  testSolids(Kit).forEach(([id, shape]) => {
    const rays = rayMoments(shape.vertices);
    near(shape.volume, rays.volume, rays.volume * RAY_RELATIVE_TOLERANCE, `${id}: volume`);
    shape.inertia.forEach((value, index) =>
      near(value, rays.inertia[index], index < DIAGONAL_MOMENTS ? rays.inertia[index] * RAY_RELATIVE_TOLERANCE : RAY_PRODUCT_TOLERANCE, `${id}: inertia ${index}`)
    );
  });
});

test('solid', 'box and prism: the sides asked for, the prism along y', (Kit) => {
  const box = Kit.solid.box(UNEVEN_BOX);
  assert.deepStrictEqual([box.vertices.length, box.edges.length, box.faces.length], BOX_COUNTS, 'box: counts');
  box.vertices.forEach((point) => nearList(point.map(Math.abs), UNEVEN_BOX.map((side) => side / 2), GEOMETRY_TOLERANCE, 'a box corner'));
  const { SIDES, RADIUS, HEIGHT } = PRISM_FIXTURE;
  const prism = Kit.solid.prism(SIDES, RADIUS, HEIGHT);
  assert.deepStrictEqual([prism.vertices.length, prism.edges.length, prism.faces.length], [2 * SIDES, 3 * SIDES, SIDES + 2], 'prism: counts');
  prism.vertices.forEach(([x, y, z]) => {
    near(Math.abs(y), HEIGHT / 2, GEOMETRY_TOLERANCE, 'a prism corner along the axis');
    near(Math.hypot(x, z), RADIUS, GEOMETRY_TOLERANCE, 'a prism corner from the axis');
  });
});

test('solid', 'hull builds a box from eight shuffled corners with interior points added', (Kit) => {
  const rng = Kit.rng(SEEDS.SOLID);
  const halves = UNEVEN_BOX.map((side) => side / 2);
  const corners = CUBE_CORNERS.map((signs) => signs.map((sign, axis) => sign * halves[axis]));
  const inside = indicesUpTo(INTERIOR.COUNT).map(() => halves.map((half) => rng.range(-half, half) * INTERIOR.SHARE));
  const built = Kit.solid.hull(rng.shuffle([...corners, ...inside]), { id: 'shuffled' });
  assert.strictEqual(built.id, 'shuffled');
  assert.deepStrictEqual([built.vertices.length, built.edges.length, built.faces.length], BOX_COUNTS, 'interior points or split faces remain');
  assertWellFormed(built, 'the shuffled box');
  const expected = Kit.solid.box(UNEVEN_BOX);
  near(built.volume, expected.volume, GEOMETRY_TOLERANCE * expected.volume, 'volume');
  nearList(built.inertia, [...expected.inertia], GEOMETRY_TOLERANCE, 'inertia');
  corners.forEach((corner) => assert.ok(built.vertices.some((point) => lengthOf(minus(point, corner)) < GEOMETRY_TOLERANCE), `corner ${corner} is missing`));
});

test('solid', 'hull centres a lopsided solid on its centre of mass, with the inertia worked by hand', (Kit) => {
  const built = Kit.solid.hull(CORNER_POINTS.map((point) => plus(point, [5, -3, 2])), { id: 'corner' });
  assertWellFormed(built, 'the corner tetrahedron');
  CORNER_TETRAHEDRON.vertices.forEach((corner) => assert.ok(built.vertices.some((point) => lengthOf(minus(point, corner)) < GEOMETRY_TOLERANCE), 'it was moved by something other than its centre'));
  near(built.volume, CORNER_HAND.volume, GEOMETRY_TOLERANCE, 'volume');
  // Which sign a product is stored with is left to the kit; what it must do in motion is held by the energy test of rigid.
  nearList(built.inertia.map(Math.abs), CORNER_HAND.inertia, GEOMETRY_TOLERANCE, 'inertia');
  assert.strictEqual(new Set(built.inertia.slice(3).map(Math.sign)).size, 1, 'the three equal products differ in sign');
});

test('solid', 'hull refuses bad input by name, and takes the smallest good input', (Kit) => {
  const named = /Kit\.solid\.hull/;
  const rng = Kit.rng(SEEDS.SOLID);
  const crowd = indicesUpTo(TOO_MANY_POINTS).map(() => [rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)]);
  assertRefused(() => Kit.solid.hull(CORNER_POINTS.slice(1), { id: 'three' }), [named, /\b(4|four)\b/i], 'three points');
  assertRefused(() => Kit.solid.hull([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]], { id: 'flat' }), [named, /flat|plane|coplanar/i], 'four points in a plane');
  assertRefused(() => Kit.solid.hull(crowd, { id: 'crowd' }), [named, /most|many|limit/i], `${TOO_MANY_POINTS} points`);
  assertRefused(() => Kit.solid.hull([...CORNER_POINTS, [Number.NaN, 0, 0]], { id: 'broken' }), [named], 'a point that is not a number');
  assertRefused(() => Kit.solid.hull(CORNER_POINTS, { id: 'four', colour: 'red' }), [named, /colour/], 'an unknown option');
  assert.strictEqual(Kit.solid.hull(CORNER_POINTS, { id: 'four' }).faces.length, 4, 'four good points');
});

test('solid', 'rotations: the group sizes, identity first, every one distinct, closed, cached', (Kit) => {
  SHAPE_IDS.forEach((id) => {
    const shape = Kit.solid.SHAPES[id];
    const group = Kit.solid.rotations(shape);
    assert.strictEqual(group.length, SHAPE_FACTS[id].rotations, `${id}: the size of the group`);
    assert.strictEqual(Kit.solid.rotations(shape), group, `${id}: not cached`);
    sameTurn(group[0].quaternion, IDENTITY, GEOMETRY_TOLERANCE, `${id}: the first is the identity`);
    assert.deepStrictEqual([...group[0].faces], indicesUpTo(shape.faces.length), `${id}: the identity's faces`);
    const permutations = new Set(group.map((rotation) => [...rotation.faces].join()));
    assert.strictEqual(permutations.size, group.length, `${id}: a rotation is listed twice`);
    group.forEach((first) => group.forEach((second) => assert.ok(permutations.has([...first.faces].map((face) => second.faces[face]).join()), `${id}: two rotations make one that is not listed`)));
  });
});

test('solid', 'each rotation maps the vertices onto themselves and each face onto its image, never mirrored', (Kit) => {
  testSolids(Kit).forEach(([id, shape]) =>
    Kit.solid.rotations(shape).forEach(({ quaternion, faces }, index) => {
      const where = `${id}, rotation ${index}`;
      near(Math.hypot(...quaternion), 1, GEOMETRY_TOLERANCE, `${where}: quaternion length`);
      const images = shape.vertices.map((point) => shape.vertices.findIndex((other) => lengthOf(minus(turned(quaternion, point), other)) < COPLANAR_TOLERANCE));
      assert.deepStrictEqual(ascending(images), indicesUpTo(shape.vertices.length), `${where}: the vertices are not mapped onto themselves`);
      shape.faces.forEach((face, faceIndex) => {
        const target = shape.faces[faces[faceIndex]];
        const start = target.indexOf(images[face[0]]);
        assert.ok(start >= 0, `${where}: face ${faceIndex} is not carried to face ${faces[faceIndex]}`);
        // The same cycle in the same direction: a mirror would walk the target backwards.
        assert.deepStrictEqual(face.map((vertex) => images[vertex]), target.map((_, corner) => target[(start + corner) % target.length]), `${where}: face ${faceIndex} is mirrored`);
      });
    })
  );
});

test('solid', 'rotations carry any face of a standard shape to any other; a prism only cap to cap and rim to rim', (Kit) => {
  SHAPE_IDS.forEach((id) => {
    const shape = Kit.solid.SHAPES[id];
    const group = Kit.solid.rotations(shape);
    indicesUpTo(shape.faces.length).forEach((from) =>
      assert.strictEqual(new Set(group.map((rotation) => rotation.faces[from])).size, shape.faces.length, `${id}: face ${from} cannot reach every face`)
    );
  });
  const prism = Kit.solid.prism(PRISM_FIXTURE.SIDES, PRISM_FIXTURE.RADIUS, PRISM_FIXTURE.HEIGHT);
  const group = Kit.solid.rotations(prism);
  assert.strictEqual(group.length, 2 * PRISM_FIXTURE.SIDES, 'the size of a prism group');
  indicesUpTo(prism.faces.length).forEach((from) => {
    const isCap = Math.abs(prism.normals[from][1]) > ROOT_HALF;
    assert.strictEqual(new Set(group.map((rotation) => rotation.faces[from])).size, isCap ? 2 : PRISM_FIXTURE.SIDES, `prism face ${from}: its orbit`);
  });
});

test('solid', 'rotations follow the solid, not its id, and come in the same order for the same solid', (Kit) => {
  const lopsided = Kit.solid.hull(CORNER_POINTS, { id: 'same name' });
  const square = Kit.solid.hull(CUBE_CORNERS, { id: 'same name' });
  assert.strictEqual(Kit.solid.rotations(square).length, SHAPE_FACTS.cube.rotations, 'the cube');
  // The corner tetrahedron keeps the three turns about the diagonal through its right-angled corner.
  assert.strictEqual(Kit.solid.rotations(lopsided).length, 3, 'the corner tetrahedron');
  assert.strictEqual(Kit.solid.rotations(Kit.solid.box(UNEVEN_BOX)).length, 4, 'the uneven box: three half turns and the identity');
  const asRead = (shape) => JSON.stringify(Kit.solid.rotations(shape).map(({ quaternion, faces }) => [[...quaternion], [...faces]]));
  assert.strictEqual(asRead(Kit.solid.box(UNEVEN_BOX)), asRead(Kit.solid.box(UNEVEN_BOX)), 'the order is not fixed');
});

test('solid', 'turn agrees with quarter turns worked by hand and changes neither argument', (Kit) => {
  const vector = [1, 2, 3];
  nearList(Kit.solid.turn(QUARTER_ABOUT_X, vector), [1, -3, 2], GEOMETRY_TOLERANCE, 'about x');
  nearList(Kit.solid.turn(QUARTER_ABOUT_Y, vector), [3, 2, -1], GEOMETRY_TOLERANCE, 'about y');
  nearList(Kit.solid.turn(QUARTER_ABOUT_Z, vector), [-2, 1, 3], GEOMETRY_TOLERANCE, 'about z');
  nearList(Kit.solid.turn([...IDENTITY], vector), [1, 2, 3], 0, 'no turn');
  assert.deepStrictEqual(vector, [1, 2, 3], 'the vector was written to');
});

test('solid', 'faceAlong picks the right face for known turns, seeded turns and ties', (Kit) => {
  const box = Kit.solid.box(UNEVEN_BOX);
  const facing = (direction) => faceFacing(box, direction);
  assert.strictEqual(Kit.solid.faceAlong(box, [...IDENTITY], [...UP]), facing([0, 1, 0]), 'no turn, up');
  assert.strictEqual(Kit.solid.faceAlong(box, [...IDENTITY], [...DOWN]), facing([0, -1, 0]), 'no turn, down');
  assert.strictEqual(Kit.solid.faceAlong(box, QUARTER_ABOUT_Z, [...UP]), facing([1, 0, 0]), 'a quarter about z brings +x up');
  assert.strictEqual(Kit.solid.faceAlong(box, QUARTER_ABOUT_X, [...UP]), facing([0, 0, -1]), 'a quarter about x brings -z up');
  assert.strictEqual(Kit.solid.faceAlong(box, [...IDENTITY], [1, 1, 0]), Math.min(facing([1, 0, 0]), facing([0, 1, 0])), 'a tie goes to the lowest index');
  const rng = Kit.rng(SEEDS.SOLID);
  testSolids(Kit).forEach(([id, shape]) =>
    indicesUpTo(RANDOM_TURNS).forEach(() => {
      const quaternion = randomTurn(rng);
      assert.strictEqual(Kit.solid.faceAlong(shape, quaternion, [...UP]), faceMostAlong(shape, quaternion, UP), `${id}: a seeded turn`);
    })
  );
});

test('solid', 'relabel moves labels by the first rotation that carries one face to the other', (Kit) => {
  testSolids(Kit).forEach(([id, shape]) => {
    const labels = indicesUpTo(shape.faces.length).map((index) => index + FIRST_TEST_LABEL);
    const given = [...labels];
    const group = Kit.solid.rotations(shape);
    indicesUpTo(shape.faces.length).forEach((from) =>
      indicesUpTo(shape.faces.length).forEach((to) => {
        const rotation = group.find((candidate) => candidate.faces[from] === to);
        const result = Kit.solid.relabel(shape, labels, from, to);
        if (!rotation) assert.strictEqual(result, null, `${id}: ${from} to ${to} has no rotation`);
        else assert.deepStrictEqual([...result], movedLabels(labels, [...rotation.faces]), `${id}: ${from} to ${to}`);
      })
    );
    assert.deepStrictEqual(labels, given, `${id}: the labels given were written to`);
  });
});

test('solid', 'relabel by hand: a half turn of a box, and null from a rim to a cap', (Kit) => {
  const box = Kit.solid.box(UNEVEN_BOX);
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((direction) => faceFacing(box, direction));
  const [right, left, top, bottom, front, back] = axes;
  const labels = indicesUpTo(axes.length);
  const result = [...Kit.solid.relabel(box, labels, right, left)];
  // Two half turns take +x to -x: about y (swapping front and back) or about z (swapping top and bottom).
  const aboutY = swappedLabels(swappedLabels(labels, right, left), front, back);
  const aboutZ = swappedLabels(swappedLabels(labels, right, left), top, bottom);
  assert.ok([aboutY.join(), aboutZ.join()].includes(result.join()), `${result} is neither half turn`);
  assert.deepStrictEqual([...Kit.solid.relabel(box, labels, top, top)], labels, 'a face onto itself is the identity');
  assert.strictEqual(Kit.solid.relabel(box, labels, right, top), null, 'two different sides of the box');
  const prism = Kit.solid.prism(PRISM_FIXTURE.SIDES, PRISM_FIXTURE.RADIUS, PRISM_FIXTURE.HEIGHT);
  const cap = faceFacing(prism, UP);
  const otherCap = faceFacing(prism, DOWN);
  const rim = indicesUpTo(prism.faces.length).find((index) => index !== cap && index !== otherCap);
  const prismLabels = indicesUpTo(prism.faces.length);
  assert.strictEqual(Kit.solid.relabel(prism, prismLabels, rim, cap), null, 'a rim to a cap');
  assert.strictEqual(Kit.solid.relabel(prism, prismLabels, cap, otherCap)[otherCap], cap, 'a cap to the other cap');
});

// ---- take ----------------------------------------------------------------------------------------------------------

/** Milliseconds between the fixture's frames: an exact binary number, so a frame's time lands exactly on it. */
const FRAME_MS = 16;
/** Frames of poses per body, with quaternions that single precision stores exactly. */
const FRAME_POSES = [
  [{ position: [0, 1, 2], quaternion: [0, 0, 0, 1] }, { position: [-4, 8, 0.5], quaternion: [0, 0, 0, 1] }],
  [{ position: [4, 3, -2], quaternion: [0.5, 0.5, 0.5, 0.5] }, { position: [-2, 4, 0.5], quaternion: [0, 0, 0, -1] }],
  [{ position: [8, 0, 1], quaternion: [0, 0, 1, 0] }, { position: [0, 0, 0.5], quaternion: [0.5, -0.5, 0.5, -0.5] }],
];
/** A time far outside any take, in milliseconds, for the clamp. */
const FAR_OUTSIDE_MS = 1e6;
/** A time inside the fixture's second gap, in milliseconds. */
const BETWEEN_FRAMES_MS = 20;
/** A hit at a time, its point told apart by that time. */
const hitAt = (timeMs, body = 0) => ({ timeMs, body, other: -1, at: [timeMs, 0, 1], strength: 2 });
const FIXTURE_HITS = [hitAt(0), hitAt(10), hitAt(16, 1), hitAt(32)];

/**
 * A take recorded from the fixture.
 * @param {Object} Kit
 * @param {{frames?: Object[][], hits?: Object[]}} [options]
 */
function recordedTake(Kit, { frames = FRAME_POSES, hits = FIXTURE_HITS } = {}) {
  const recorder = Kit.take.recorder({ bodies: frames[0].length, stepMs: FRAME_MS });
  frames.forEach((poses) => recorder.frame((body) => poses[body]));
  hits.forEach((row) => recorder.hit({ ...row, at: [...row.at] }));
  return recorder.finish();
}

/** The bytes of a take's poses. */
const poseBytes = (take) => Buffer.from(take.poses.buffer, take.poses.byteOffset, take.poses.byteLength);

testSource('take');

test('take', 'recorder and finish give the stated shape', (Kit) => {
  const take = recordedTake(Kit);
  assert.deepStrictEqual([take.stepMs, take.bodies, take.frames], [FRAME_MS, 2, FRAME_POSES.length], 'stepMs, bodies, frames');
  assert.ok(take.poses instanceof Float32Array, 'poses is not a Float32Array');
  assert.deepStrictEqual([...take.poses], FRAME_POSES.flat().flatMap(({ position, quaternion }) => [...position, ...quaternion]), 'poses: frames, then bodies, then x y z and the quaternion');
  assert.deepStrictEqual(take.hits.map((row) => ({ ...row, at: [...row.at] })), FIXTURE_HITS, 'hits');
  assert.strictEqual(Kit.take.lengthMs(take), (FRAME_POSES.length - 1) * FRAME_MS, 'lengthMs');
});

test('take', 'a recorded frame is a copy: a scratch pose the caller reuses does not change it', (Kit) => {
  const recorder = Kit.take.recorder({ bodies: 2, stepMs: FRAME_MS });
  const scratch = { position: [0, 0, 0], quaternion: [...IDENTITY] };
  FRAME_POSES.forEach((poses) =>
    recorder.frame((body) => {
      scratch.position.splice(0, POINT_STRIDE, ...poses[body].position);
      scratch.quaternion.splice(0, IDENTITY.length, ...poses[body].quaternion);
      return scratch;
    })
  );
  assert.ok(poseBytes(recorder.finish()).equals(poseBytes(recordedTake(Kit))), 'the reused pose leaked into an earlier frame');
});

test('take', 'hits come out in time order', (Kit) => {
  const take = recordedTake(Kit, { hits: [FIXTURE_HITS[2], FIXTURE_HITS[0], FIXTURE_HITS[3], FIXTURE_HITS[1]] });
  assert.deepStrictEqual(take.hits.map((row) => row.timeMs), FIXTURE_HITS.map((row) => row.timeMs));
});

test('take', 'pose at a frame time equals the stored frame', (Kit) => {
  const take = recordedTake(Kit);
  FRAME_POSES.forEach((poses, frame) =>
    poses.forEach((expected, body) => {
      const { position, quaternion } = Kit.take.pose(take, body, frame * FRAME_MS);
      nearList(position, expected.position, 0, `frame ${frame}, body ${body}: position`);
      sameTurn(quaternion, expected.quaternion, 0, `frame ${frame}, body ${body}: quaternion`);
    })
  );
});

test('take', 'between frames: a straight line and a normalised blend worked by hand', (Kit) => {
  const take = recordedTake(Kit);
  const middle = Kit.take.pose(take, 0, FRAME_MS / 2);
  nearList(middle.position, [2, 2, 0], FLOAT32_TOLERANCE, 'the midpoint');
  // Half of (0, 0, 0, 1) and half of (1, 1, 1, 1) / 2, made unit: (1, 1, 1, 3) / root 12.
  sameTurn(middle.quaternion, [1, 1, 1, 3].map((value) => value / Math.sqrt(12)), FLOAT32_TOLERANCE, 'the middle turn');
  const quarter = Kit.take.pose(take, 0, FRAME_MS / 4);
  nearList(quarter.position, [1, 1.5, 1], FLOAT32_TOLERANCE, 'a quarter of the way');
  // Three quarters of the first and one of the second: (1, 1, 1, 7) / root 52.
  sameTurn(quarter.quaternion, [1, 1, 1, 7].map((value) => value / Math.sqrt(52)), FLOAT32_TOLERANCE, 'a quarter of the turn');
});

test('take', 'the blend goes the short way: q and -q are the same turn', (Kit) => {
  const halfway = (first, second) => {
    const frames = [[{ position: [0, 0, 0], quaternion: first }], [{ position: [2, 4, 6], quaternion: second }]];
    return Kit.take.pose(recordedTake(Kit, { frames, hits: [] }), 0, FRAME_MS / 2);
  };
  const negated = (quaternion) => quaternion.map((value) => -value);
  const eighthAboutX = aboutAxis([1, 0, 0], Math.PI / 4);
  [QUARTER_ABOUT_X, negated(QUARTER_ABOUT_X)].forEach((second, sign) => {
    const middle = halfway([...IDENTITY], second);
    nearList(middle.position, [1, 2, 3], FLOAT32_TOLERANCE, 'the midpoint');
    near(Math.hypot(...middle.quaternion), 1, FLOAT32_TOLERANCE, 'the length of the blend');
    sameTurn(middle.quaternion, eighthAboutX, FLOAT32_TOLERANCE, sign ? 'towards -q' : 'towards q');
  });
  const same = halfway([...IDENTITY], negated(IDENTITY));
  near(Math.hypot(...same.quaternion), 1, FLOAT32_TOLERANCE, 'q to -q: the length');
  sameTurn(same.quaternion, IDENTITY, FLOAT32_TOLERANCE, 'q to -q: no turn');
});

test('take', 'time clamps at both ends', (Kit) => {
  const take = recordedTake(Kit);
  const end = Kit.take.lengthMs(take);
  [[-1, 0], [-FAR_OUTSIDE_MS, 0], [end + 1, FRAME_POSES.length - 1], [end + FAR_OUTSIDE_MS, FRAME_POSES.length - 1]].forEach(([timeMs, frame]) => {
    const { position, quaternion } = Kit.take.pose(take, 0, timeMs);
    nearList(position, FRAME_POSES[frame][0].position, 0, `at ${timeMs} ms`);
    sameTurn(quaternion, FRAME_POSES[frame][0].quaternion, 0, `at ${timeMs} ms`);
  });
});

test('take', 'last is the final frame', (Kit) => {
  const finalPoses = Kit.take.last(recordedTake(Kit));
  assert.strictEqual(finalPoses.length, 2, 'one pose per body');
  FRAME_POSES[FRAME_POSES.length - 1].forEach((expected, body) => {
    nearList(finalPoses[body].position, expected.position, 0, `body ${body}: position`);
    sameTurn(finalPoses[body].quaternion, expected.quaternion, 0, `body ${body}: quaternion`);
  });
});

test('take', 'hitsBetween takes its start and not its end', (Kit) => {
  const take = recordedTake(Kit);
  const timesOf = (from, to) => Kit.take.hitsBetween(take, from, to).map((row) => row.timeMs);
  assert.deepStrictEqual(timesOf(0, 16), [0, 10], '0 to 16');
  assert.deepStrictEqual(timesOf(16, 32), [16], '16 to 32');
  assert.deepStrictEqual(timesOf(32, 33), [32], '32 to 33');
  assert.deepStrictEqual(timesOf(10, 10), [], 'an empty span');
  assert.deepStrictEqual([...timesOf(0, 7), ...timesOf(7, 16), ...timesOf(16, 40)], [0, 10, 16, 32], 'drawn frames side by side miss none and repeat none');
});

test('take', 'padded holds the last pose for exactly that many frames and refuses fewer', (Kit) => {
  const take = recordedTake(Kit);
  const before = Buffer.from(poseBytes(take));
  const longer = Kit.take.padded(take, 5);
  assert.deepStrictEqual([longer.frames, longer.bodies, longer.stepMs], [5, 2, FRAME_MS], 'frames, bodies, stepMs');
  assert.strictEqual(longer.poses.length, 5 * 2 * POSE_STRIDE, 'the size of poses');
  assert.ok(poseBytes(longer).subarray(0, before.length).equals(before), 'the recorded frames changed');
  const lastFrame = [...take.poses.slice(-2 * POSE_STRIDE)];
  [3, 4].forEach((frame) => assert.deepStrictEqual([...longer.poses.slice(frame * 2 * POSE_STRIDE, (frame + 1) * 2 * POSE_STRIDE)], lastFrame, `frame ${frame} does not hold the last pose`));
  assert.deepStrictEqual(longer.hits, take.hits, 'hits');
  assert.strictEqual(Kit.take.lengthMs(longer), 4 * FRAME_MS, 'the padded length');
  assert.ok(poseBytes(Kit.take.padded(take, take.frames)).equals(before), 'the same length is accepted');
  assertRefused(() => Kit.take.padded(take, take.frames - 1), [/Kit\.take\.padded/], 'a shorter length');
  assert.ok(poseBytes(take).equals(before) && take.frames === FRAME_POSES.length, 'the source take was changed');
});

test('take', 'a take is plain data: a structured clone of it plays the same', (Kit) => {
  const take = recordedTake(Kit);
  const sent = structuredClone(take);
  assert.deepStrictEqual(Kit.take.pose(sent, 1, BETWEEN_FRAMES_MS), Kit.take.pose(take, 1, BETWEEN_FRAMES_MS), 'a pose of the clone');
  assert.deepStrictEqual(Kit.take.last(sent), Kit.take.last(take), 'the last frame of the clone');
});

test('take', 'recorder refuses an unknown option by name and takes the known ones', (Kit) => {
  assertRefused(() => Kit.take.recorder({ bodies: 1, stepMs: FRAME_MS, speed: 2 }), [/Kit\.take\.recorder/, /speed/], 'an unknown option');
  assert.strictEqual(typeof Kit.take.recorder({ bodies: 1, stepMs: FRAME_MS }).finish, 'function', 'the known options');
});

test(WITNESS_SECTION, 'the step checks pass a cube at rest and catch sinking, overlap, gained energy, drift and NaN', () => {
  const body = (changes = {}) => ({ solid: SIDE_TWO_CUBE, size: 1, mass: 1, position: [0, 1, 0], quaternion: IDENTITY, velocity: [0, 0, 0], spin: [0, 0, 0], resting: true, ...changes });
  const watched = (bodies, energyGained = 0) => {
    const world = { bodies, gravity: [0, -GRAVITY, 0], steps: 1 };
    const report = { ...tally(), stepOffset: null };
    const watch = { world, posed: posedBodies(world), pairs: pairsOf(bodies.length), report, energy: energyWitness(world) - energyGained, energyBound: ENERGY_RISE_FRACTION, where: 'fixture' };
    watchStep(watch, [], 0);
    return report;
  };
  const good = watched([body()]);
  ['planeOverlap', 'bodyOverlap', 'energy', 'restingIsStill', 'sound', 'counts'].forEach((property) => good.expectClean(property));
  const faults = {
    planeOverlap: watched([body({ position: [0, HAND_OVERLAP.SUNK_HEIGHT, 0] })]),
    bodyOverlap: watched([body(), body({ position: plus([0, 1, 0], HAND_OVERLAP.BESIDE) })]),
    energy: watched([body()], 1),
    restingIsStill: watched([body({ velocity: [1, 0, 0] })]),
    sound: watched([body({ position: [Number.NaN, 1, 0] })]),
  };
  Object.entries(faults).forEach(([property, report]) => assert.throws(() => report.expectClean(property), /checks failed/, `${property} did not go red`));
});

// ---- rigid ---------------------------------------------------------------------------------------------------------

/** The seeded throws: a walled floor roomy enough that most bodies end alone, so flatness has bodies to look at. */
const THROW_SCENE = {
  /** Walls this far from the middle, world units. */
  HALF_WIDTH: 3,
  /** Where bodies start across the floor, farther apart than two of the largest. */
  STARTS: [[-1.7, -1], [0, 1], [1.7, -1], [-1.7, 1], [0, -1], [1.7, 1]],
  /** Circumradius, world units. */
  SIZE: [0.35, 0.6],
  /** Start height, world units: the largest body still starts clear of the floor. */
  HEIGHT: [0.8, 2.2],
  MASS: [0.5, 2],
  /** Speed along each floor axis, units per second: a hard throw across the floor in about a second. */
  ACROSS: [-4, 4],
  /** Speed up or down, units per second. */
  RISE: [-3, 1],
  /** Spin about each axis, radians per second: up to two and a half turns a second in all. */
  SPIN: [-9, 9],
  /** Steps within which every body must rest: fifteen seconds, far longer than any of these throws needs. */
  MOST_STEPS: 3600,
};
/** A box and a prism at circumradius 1, so a body's size is its R as it is for the standard shapes. */
const UNIT_BOX_SIDES = times(unit([3, 2, 1.5]), 2);
const UNIT_PRISM = { SIDES: 8, RADIUS: 0.8, HEIGHT: 1.2 };
/** The most bodies in one seeded world. */
const MOST_THROWN = THROW_SCENE.STARTS.length;
/** Worlds that are stepped again to compare bytes: one of each body count. */
const REPEATED_WORLDS = MOST_THROWN;
/** Steps a repeated world is run for: a second, long enough for every contact of the throw to begin. */
const REPEAT_STEPS = stepsIn(1);
/** Steps before a world is copied: half a second, in the middle of its contacts. */
const MIDWAY_STEPS = stepsIn(0.5);
/** How far from its body's centre a hit's point may be, in circumradii: on the body, or a step of travel off it. */
const HIT_REACH_PER_RADIUS = 1.5;
/** Steps in the first part of a settle that is done in two parts: short of any rest. */
const FIRST_SLICE_STEPS = 37;

const FLOOR = Object.freeze({ normal: UP, offset: 0 });
const THROW_PLANES = [FLOOR, ...[[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map((normal) => ({ normal, offset: -THROW_SCENE.HALF_WIDTH }))];

/** A low slab: too flat to tip over as it slides or bounces. Its size is 1, so these are world units. */
const SLAB = { SIDES: [1.2, 0.4, 1.2], HALF_HEIGHT: 0.2 };
/**
 * A slab let fall flat. Restitution is set on world, plane and body alike; however a kit combines the two sides
 * (product, mean, least), the bounce is then between the product and the value itself.
 */
const BOUNCE = { DROP: 3, RESTITUTION: 0.7, SECONDS: 4, SMALLEST_APEX: 0.02, DEAD_APEX: 0.05, ROOM: 0.2 };
/** A slab sent sliding. Friction 1 on both sides is 1 however the kit combines the two. */
const SLIDE = { SPEED: 3, FRICTION: 1, SECONDS: 2, LEAST_KEPT: 0.95 };
/** A body in free flight with nothing to touch. */
const FLIGHT = { SECONDS: 0.5, VELOCITY: [2, 3, -1], SPIN: 3, START: [1, 5, 2] };
/** A slab let fall flat, for its first impact. */
const IMPACT = { GAP: 1.25, SECONDS: 1 };
/** A small cube thrown at a box floating still, through its middle or off centre by AIM. */
const OFF_CENTRE = { TARGET_SIDES: [1.2, 0.5, 1.2], TARGET_MASS: 1.5, SHOT_SIDE: 0.5, SHOT_MASS: 1, SPEED: 3, START: -1.15, AIM: 0.3, SECONDS: 0.3, LEAST_SPIN: 0.3, MOST_CENTRED_SPIN: 0.1 };
/** Two bodies thrown at each other, each step closing a quarter of R, which a test of overlap alone steps into. */
const HEAD_ON = { SPEED: 12, RADIUS: 0.4, APART: 0.9, SECONDS: 0.3, SEEDED_PAIRS: 24 };
/** A cube let go tilted about z: short of 45 degrees it falls back, past it it falls over. */
const TILTS = [{ degrees: 20, down: [0, -1, 0] }, { degrees: 70, down: [-1, 0, 0] }];
/** Friction for the tilted cube: enough that it rolls on its edge and does not skid from under itself. */
const TILT_FRICTION = 0.8;

/** A world of these planes and bodies; every array is the world's own, so one scenario can be built twice. */
function worldWith(Kit, options, rows) {
  const planes = (options.planes || []).map((plane) => ({ ...plane, normal: [...plane.normal] }));
  const world = Kit.rigid.world({ ...options, planes });
  rows.forEach((row) => Kit.rigid.body(world, Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]))));
  return world;
}

/** The solids the seeded worlds throw. */
const thrownSolids = (Kit) => [...SHAPE_IDS.map((id) => Kit.solid.SHAPES[id]), Kit.solid.box(UNIT_BOX_SIDES), Kit.solid.prism(UNIT_PRISM.SIDES, UNIT_PRISM.RADIUS, UNIT_PRISM.HEIGHT)];

/**
 * The bodies of one seeded throw.
 * @param {Object} Kit
 * @param {Object[]} solids
 * @param {number} index  which throw: its seed, and how many bodies it has
 * @returns {Object[]} rows for Kit.rigid.body
 */
function thrownRows(Kit, solids, index) {
  const rng = Kit.rng(SEEDS.RIGID + index);
  const { STARTS, SIZE, HEIGHT, MASS, ACROSS, RISE, SPIN } = THROW_SCENE;
  return STARTS.slice(0, 1 + (index % MOST_THROWN)).map(([x, z]) => ({
    solid: rng.pick(solids),
    size: rng.range(...SIZE),
    mass: rng.range(...MASS),
    position: [x, rng.range(...HEIGHT), z],
    quaternion: randomTurn(rng),
    velocity: [rng.range(...ACROSS), rng.range(...RISE), rng.range(...ACROSS)],
    spin: [rng.range(...SPIN), rng.range(...SPIN), rng.range(...SPIN)],
  }));
}

const thrownWorld = (Kit, solids, index) => worldWith(Kit, { planes: THROW_PLANES }, thrownRows(Kit, solids, index));

/** The state of a world's bodies as bytes. */
const worldBytes = ({ bodies }) => Buffer.from(Float64Array.from(bodies.flatMap((body) => [...body.position, ...body.quaternion, ...body.velocity, ...body.spin, body.resting ? 1 : 0])).buffer);
/** Hits as bytes, whichever of step or timeMs dates them. */
const hitBytes = (hits) => Buffer.from(Float64Array.from(hits.flatMap((row) => [row.step === undefined ? row.timeMs : row.step, row.body, row.other, ...row.at, row.strength])).buffer);

/**
 * Steps a world, copying out what each step reports.
 * @param {Object} Kit
 * @param {Object} world
 * @param {number} steps
 * @param {function(Object, number): void} [look]  called after each step
 * @returns {Object[]} every hit, in order
 */
function stepped(Kit, world, steps, look = () => undefined) {
  const hits = [];
  for (let step = 0; step < steps; step++) {
    Kit.rigid.step(world).forEach((row) => hits.push({ ...row, at: [...row.at] }));
    look(world, step);
  }
  return hits;
}

/** The posed solids of a world's bodies, to be moved with the world. */
const posedBodies = (world) => world.bodies.map((body) => posedSolid(body.solid, body.size));
const followBodies = (world, posed) => world.bodies.forEach((body, index) => placeAt(posed[index], body.position, body.quaternion));

/** Is every number of a body's motion finite, with a unit quaternion? Hot path: asked once a body a step. */
function isSound({ position, quaternion, velocity, spin }) {
  let sum = 0;
  for (let axis = 0; axis < POINT_STRIDE; axis++) sum += position[axis] + velocity[axis] + spin[axis];
  let squares = 0;
  for (let part = 0; part < IDENTITY.length; part++) squares += quaternion[part] * quaternion[part];
  return Number.isFinite(sum) && Math.abs(squares - 1) <= UNIT_TOLERANCE;
}

const hasStopped = ({ velocity, spin }) => [...velocity, ...spin].every((value) => value === 0);

/**
 * Everything that must hold of a world after one step of a seeded throw.
 * Hot path: every step of every throw, so loops and reused point lists.
 */
function watchStep(watch, hits, stepsBefore) {
  const { world, posed, pairs, report, where } = watch;
  const at = () => `${where}, step ${stepsBefore}`;
  followBodies(world, posed);
  for (let index = 0; index < world.bodies.length; index++) {
    const body = world.bodies[index];
    report.check('sound', isSound(body), () => `${at()}, body ${index}: not finite, or the quaternion is not unit`);
    if (body.resting) report.check('restingIsStill', hasStopped(body), () => `${at()}, body ${index}: resting at velocity ${body.velocity}, spin ${body.spin}`);
    const bound = PLANE_OVERLAP_PER_RADIUS * posed[index].radius;
    for (let plane = 0; plane < THROW_PLANES.length; plane++) {
      const clearance = clearanceFrom(posed[index], THROW_PLANES[plane]);
      report.check('planeOverlap', clearance >= -bound, () => `${at()}, body ${index}: ${-clearance} into plane ${plane}, bound ${bound}`);
    }
  }
  const deep = deepPair(posed, pairs);
  report.check('bodyOverlap', deep === null, () => `${at()}: bodies ${deep.first} and ${deep.second} overlap by ${deep.overlap}, bound ${deep.bound}`);
  const energy = energyWitness(world);
  report.check('energy', energy <= watch.energy + watch.energyBound, () => `${at()}: energy rose by ${energy - watch.energy}, bound ${watch.energyBound}`);
  watch.energy = energy;
  report.check('counts', world.steps === stepsBefore + 1, () => `${at()}: world.steps is ${world.steps}`);
  hits.forEach((row) => watchHit(watch, row, stepsBefore));
}

/** One Hit row: its fields, whom it names, and the step it is dated by (the same convention throughout). */
function watchHit({ world, posed, report, where }, row, stepsBefore) {
  if (report.stepOffset === null) report.stepOffset = row.step - stepsBefore;
  const isBody = Number.isInteger(row.body) && row.body >= 0 && row.body < world.bodies.length;
  const namesBody = Number.isInteger(row.other) && row.other >= 0 && row.other < world.bodies.length && row.other !== row.body;
  const namesPlane = Number.isInteger(row.other) && row.other < 0 && -1 - row.other < THROW_PLANES.length;
  const isDated = [0, 1].includes(report.stepOffset) && row.step === stepsBefore + report.stepOffset;
  const isMeasured = row.at.length === POINT_STRIDE && row.at.every(Number.isFinite) && Number.isFinite(row.strength) && row.strength >= 0;
  const isNear = isBody && lengthOf(minus(row.at, posed[row.body].position)) <= posed[row.body].radius * HIT_REACH_PER_RADIUS;
  report.check('hits', isBody && (namesBody || namesPlane) && isDated && isMeasured && isNear, () => `${where}, step ${stepsBefore}: a bad hit ${JSON.stringify(row)}`);
}

/** What must hold of a throw once it has had its time: rest, support, flatness on the floor, and no movement after. */
function watchRest(Kit, watch) {
  const { world, posed, report, where } = watch;
  report.check('rests', Kit.rigid.isResting(world) && world.bodies.every((body) => body.resting), () => `${where}: not all resting after ${world.steps} steps`);
  if (!world.bodies.every((body) => body.resting)) return;
  world.bodies.forEach((body, index) => {
    const touched = touchedBy(posed, index, THROW_PLANES);
    const isOnFloor = touched.planes.includes(0);
    report.check('supported', isOnFloor || touched.bodies.length > 0, () => `${where}, body ${index}: at rest in the air`);
    report.bodies++;
    if (!isOnFloor || touched.planes.length > 1 || touched.bodies.length) return;
    report.alone++;
    const lean = degreesBetween(turned(posed[index].quaternion, body.solid.normals[faceMostAlong(body.solid, posed[index].quaternion, DOWN)]), DOWN);
    report.check('flat', lean <= FLAT_DEGREES, () => `${where}, body ${index}: leans ${lean} degrees`);
  });
  const before = worldBytes(world);
  const hitsAfter = stepped(Kit, world, STEPS_AFTER_REST);
  report.check('staysPut', worldBytes(world).equals(before) && hitsAfter.length === 0, () => `${where}: ${STEPS_AFTER_REST} more steps moved it or reported a hit`);
}

/** One seeded throw, every check at every step. */
function watchThrow(Kit, solids, index, report) {
  const world = thrownWorld(Kit, solids, index);
  const posed = posedBodies(world);
  const energyBound = ENERGY_RISE_FRACTION * GRAVITY * sumOf(world.bodies.map((body, bodyIndex) => body.mass * posed[bodyIndex].radius));
  const energy = energyWitness(world);
  const kitEnergy = Kit.rigid.energy(world);
  const watch = { world, posed, pairs: pairsOf(world.bodies.length), report, energy, energyBound, where: `world ${index}` };
  report.check('startsMoving', !Kit.rigid.isResting(world), () => `${watch.where}: at rest before it was stepped`);
  while (world.steps < THROW_SCENE.MOST_STEPS && !Kit.rigid.isResting(world)) {
    const stepsBefore = world.steps;
    watchStep(watch, Kit.rigid.step(world), stepsBefore);
    // A world that does not count its steps would never end this loop.
    if (world.steps === stepsBefore) break;
  }
  const change = watch.energy - energy;
  const kitChange = Kit.rigid.energy(world) - kitEnergy;
  report.check('energyReported', Math.abs(kitChange - change) <= ENERGY_AGREEMENT * Math.abs(energy), () => `${watch.where}: Kit.rigid.energy changed by ${kitChange}, the witness by ${change}`);
  watchRest(Kit, watch);
}

const rigidSweep = once((Kit, throws) => {
  const report = { ...tally(), bodies: 0, alone: 0, stepOffset: null };
  const solids = thrownSolids(Kit);
  indicesUpTo(Math.max(FEWEST_WORLDS, Math.ceil(throws / THROWS_PER_WORLD))).forEach((index) => {
    try {
      watchThrow(Kit, solids, index, report);
      report.check('ran', true, () => '');
    } catch (error) {
      report.check('ran', false, () => `world ${index}: ${error.message}`);
    }
  });
  return report;
});

/** The properties read from the seeded throws, each a test under its own name. */
const THROW_PROPERTIES = {
  sound: 'seeded throws: every number stays finite and every quaternion unit',
  counts: 'seeded throws: each step counts once in world.steps',
  planeOverlap: `seeded throws: no step puts a body more than ${PLANE_OVERLAP_PER_RADIUS} R into a plane`,
  bodyOverlap: `seeded throws: no step puts two bodies more than ${BODY_OVERLAP_PER_RADIUS} R into each other`,
  energy: `seeded throws: energy never rises in a step by more than ${ENERGY_RISE_FRACTION} m g R`,
  energyReported: 'seeded throws: Kit.rigid.energy changes as the witness energy does',
  hits: 'seeded throws: every Hit row has the stated shape',
  startsMoving: 'seeded throws: nothing rests before it is stepped',
  rests: 'seeded throws: every body comes to rest',
  restingIsStill: 'seeded throws: a resting body has zero velocity and zero spin',
  supported: 'seeded throws: a resting body rests on something',
  flat: `seeded throws: alone on the floor, one face is within ${FLAT_DEGREES} degrees of flat`,
  staysPut: `seeded throws: ${STEPS_AFTER_REST} further steps move nothing and hit nothing`,
};

testSource('rigid');

Object.entries(THROW_PROPERTIES).forEach(([property, name]) => test('rigid', name, (Kit, { throws }) => rigidSweep(Kit, throws).expectClean(property)));

test('rigid', 'seeded throws: enough bodies end alone on the floor for flatness to be judged', (Kit, { throws }) => {
  const { bodies, alone } = rigidSweep(Kit, throws);
  assert.ok(bodies > 0 && alone >= bodies * LEAST_ALONE_SHARE, `${alone} of ${bodies} resting bodies were alone`);
});

test('rigid', 'world and body: the stated defaults, and unknown options refused by name', (Kit) => {
  const world = Kit.rigid.world({});
  assert.deepStrictEqual([...world.gravity], [0, -GRAVITY, 0], 'gravity');
  assert.deepStrictEqual([world.stepSeconds, world.steps, world.bodies.length, world.planes.length], [STEP_SECONDS, 0, 0, 0], 'step, steps, bodies, planes');
  const solid = Kit.solid.SHAPES.cube;
  const body = Kit.rigid.body(world, { solid, position: [1, 2, 3] });
  assert.ok(world.bodies[0] === body && body.solid === solid, 'the body is added and returned');
  assert.deepStrictEqual([body.size, body.mass, body.resting], [1, 1, false], 'size, mass, resting');
  nearList(body.position, [1, 2, 3], 0, 'position');
  nearList(body.quaternion, IDENTITY, 0, 'quaternion');
  assert.ok(hasStopped(body), 'velocity and spin start at zero');
  assertRefused(() => Kit.rigid.world({ gravty: [0, -1, 0] }), [/Kit\.rigid\.world/, /gravty/], 'an unknown world option');
  assertRefused(() => Kit.rigid.body(world, { solid, position: [0, 0, 0], colour: 'red' }), [/Kit\.rigid\.body/, /colour/], 'an unknown body option');
  assertRefused(() => Kit.rigid.settle(world, { mostSteps: 1, quickly: true }), [/Kit\.rigid\.settle/, /quickly/], 'an unknown settle option');
  assert.strictEqual(Kit.rigid.settle(world, { mostSteps: 1 }).steps, 1, 'the known settle option');
});

test('rigid', 'energy: kinetic, rotational and potential by hand, and a lopsided solid spun both ways', (Kit) => {
  const energyOf = (row) => Kit.rigid.energy(worldWith(Kit, {}, [row]));
  const { CUBE, VELOCITY, SPIN, KINETIC, ROTATIONAL, POTENTIAL, RAISED_BY, LOPSIDED_SPIN, LOPSIDED, LOPSIDED_TURNED } = HAND_ENERGY;
  const cube = { ...CUBE, solid: Kit.solid.SHAPES.cube };
  const still = energyOf(cube);
  const tolerance = ENERGY_AGREEMENT * POTENTIAL;
  near(energyOf({ ...cube, velocity: VELOCITY }) - still, KINETIC, tolerance, 'half m v squared');
  near(energyOf({ ...cube, spin: SPIN }) - still, ROTATIONAL, tolerance, 'half spin I spin');
  near(energyOf({ ...cube, position: plus(cube.position, times(UP, RAISED_BY)) }) - still, cube.mass * GRAVITY * RAISED_BY, tolerance, 'raised');
  const lopsided = { solid: Kit.solid.hull(CORNER_POINTS, { id: 'corner' }), position: [0, 0, 0] };
  const lying = energyOf(lopsided);
  near(energyOf({ ...lopsided, spin: LOPSIDED_SPIN }) - lying, LOPSIDED, ENERGY_AGREEMENT, 'spin along both legs');
  near(energyOf({ ...lopsided, spin: LOPSIDED_SPIN, quaternion: QUARTER_ABOUT_Z }) - lying, LOPSIDED_TURNED, ENERGY_AGREEMENT, 'the same spin on the turned solid');
});

test('rigid', 'deepest: depths placed by hand, body-plane and body-body, and 0 when none', (Kit) => {
  const solid = Kit.solid.box([2, 2, 2]);
  const deepestOf = (planes, positions) => Kit.rigid.deepest(worldWith(Kit, { planes }, positions.map((position) => ({ solid, position }))));
  const { BESIDE, BETWEEN, SUNK_HEIGHT, SUNK } = HAND_OVERLAP;
  const sunk = [0, SUNK_HEIGHT, 0];
  near(deepestOf([FLOOR], [sunk]), SUNK, GEOMETRY_TOLERANCE, 'a cube into the floor');
  near(deepestOf([], [[0, 0, 0], BESIDE]), BETWEEN, GEOMETRY_TOLERANCE, 'two cubes into each other');
  near(deepestOf([FLOOR], [sunk, plus(sunk, BESIDE)]), BETWEEN, GEOMETRY_TOLERANCE, 'the deeper of both kinds');
  near(deepestOf([FLOOR], [[0, 1.5, 0], [4, 1.5, 0]]), 0, 0, 'nothing overlaps');
});

test('rigid', 'free flight follows the parabola and keeps its spin', (Kit) => {
  const { SECONDS, VELOCITY, SPIN, START } = FLIGHT;
  const world = worldWith(Kit, {}, [{ solid: Kit.solid.SHAPES.cube, position: START, velocity: VELOCITY, spin: [0, SPIN, 0] }]);
  const steps = stepsIn(SECONDS);
  stepped(Kit, world, steps);
  const seconds = steps * STEP_SECONDS;
  const [body] = world.bodies;
  const fall = (GRAVITY * seconds * seconds) / 2;
  nearList(body.position, plus(plus(START, times(VELOCITY, seconds)), times(DOWN, fall)), FLIGHT_TOLERANCE * fall, 'position');
  nearList(body.velocity, plus(VELOCITY, times(DOWN, GRAVITY * seconds)), FLIGHT_TOLERANCE * GRAVITY * seconds, 'velocity');
  nearList(body.spin, [0, SPIN, 0], FLIGHT_TOLERANCE * SPIN, 'spin');
  const leftOver = degreesTurned(body.quaternion, aboutAxis(UP, SPIN * seconds));
  assert.ok(leftOver <= (FLIGHT_TOLERANCE * SPIN * seconds) / RADIANS_PER_DEGREE, `the turn is ${leftOver} degrees from spin x time`);
});

/** The height of each bounce of a slab let fall flat. */
function bounceApexes(Kit, restitution) {
  const row = { solid: Kit.solid.box(SLAB.SIDES), position: [0, SLAB.HALF_HEIGHT + BOUNCE.DROP, 0], restitution };
  const world = worldWith(Kit, { restitution, planes: [{ ...FLOOR, restitution }] }, [row]);
  const heights = [];
  stepped(Kit, world, stepsIn(BOUNCE.SECONDS), ({ bodies }) => heights.push(bodies[0].position[1] - SLAB.HALF_HEIGHT));
  return heights.filter((height, at) => at > 0 && at < heights.length - 1 && height > heights[at - 1] && height >= heights[at + 1] && height > BOUNCE.SMALLEST_APEX);
}

test('rigid', 'a body dropped flat bounces lower each time, and without restitution does not bounce', (Kit) => {
  const { DROP, RESTITUTION, ROOM, DEAD_APEX } = BOUNCE;
  const apexes = bounceApexes(Kit, RESTITUTION);
  assert.ok(apexes.length >= 2, `expected two bounces or more, saw ${apexes}`);
  apexes.forEach((height, bounce) => assert.ok(height < (bounce ? apexes[bounce - 1] : DROP), `bounce ${bounce} is not lower: ${apexes}`));
  // A bounce returns restitution squared of the height.
  const lowest = DROP * RESTITUTION ** 4 * (1 - ROOM);
  const highest = DROP * RESTITUTION ** 2 * (1 + ROOM);
  assert.ok(apexes[0] >= lowest && apexes[0] <= highest, `first bounce ${apexes[0]}, expected ${lowest} to ${highest}`);
  bounceApexes(Kit, 0).forEach((height) => assert.ok(height <= DEAD_APEX, `without restitution it rose ${height}`));
});

/** A slab lying on the floor and moving along x at the slide's speed. */
const slidingSlab = (Kit, friction) => ({ solid: Kit.solid.box(SLAB.SIDES), position: [0, SLAB.HALF_HEIGHT, 0], velocity: [SLIDE.SPEED, 0, 0], friction });

/** A slab after sliding for a while at one friction on world, plane and body. */
function slidSlab(Kit, friction) {
  const world = worldWith(Kit, { friction, planes: [{ ...FLOOR, friction }] }, [slidingSlab(Kit, friction)]);
  stepped(Kit, world, stepsIn(SLIDE.SECONDS));
  return world.bodies[0];
}

test('rigid', 'a sliding body stops with friction, where the work of friction says, and without it does not', (Kit) => {
  const { SPEED, FRICTION, SECONDS, LEAST_KEPT } = SLIDE;
  const rough = slidSlab(Kit, FRICTION);
  assert.ok(rough.resting && hasStopped(rough), 'it did not stop');
  const expected = (SPEED * SPEED) / (2 * FRICTION * GRAVITY);
  const [least, most] = SLIDE_DISTANCE_RANGE.map((share) => share * expected);
  assert.ok(rough.position[0] >= least && rough.position[0] <= most, `it stopped after ${rough.position[0]}, expected ${least} to ${most}`);
  const smooth = slidSlab(Kit, 0);
  assert.ok(!smooth.resting && smooth.velocity[0] >= LEAST_KEPT * SPEED, `without friction its speed fell to ${smooth.velocity[0]}`);
  assert.ok(smooth.position[0] >= LEAST_KEPT * SPEED * SECONDS, `without friction it went only ${smooth.position[0]}`);
});

test('rigid', 'a cube let go tilted falls back short of 45 degrees and over past it', (Kit) => {
  const solid = Kit.solid.box([1, 1, 1]);
  TILTS.forEach(({ degrees, down }) => {
    const radians = degrees * RADIANS_PER_DEGREE;
    const row = { solid, position: [0, (Math.sin(radians) + Math.cos(radians)) / 2, 0], quaternion: aboutAxis([0, 0, 1], radians), friction: TILT_FRICTION };
    const world = worldWith(Kit, { friction: TILT_FRICTION, planes: [FLOOR] }, [row]);
    assert.ok(Kit.rigid.settle(world, { mostSteps: THROW_SCENE.MOST_STEPS }).rested, `${degrees} degrees: never rested`);
    const { quaternion } = world.bodies[0];
    const face = faceMostAlong(solid, quaternion, DOWN);
    nearList(solid.normals[face], down, COPLANAR_TOLERANCE, `${degrees} degrees: the face it lies on`);
    assert.ok(degreesBetween(turned(quaternion, solid.normals[face]), DOWN) <= FLAT_DEGREES, `${degrees} degrees: not flat`);
  });
});

/** A cube thrown at a floating box, so far off its middle: what the momentum was, and is. */
function shotAtBox(Kit, aim) {
  const { TARGET_SIDES, TARGET_MASS, SHOT_SIDE, SHOT_MASS, SPEED, START, SECONDS } = OFF_CENTRE;
  const world = worldWith(Kit, { gravity: [0, 0, 0], friction: 0 }, [
    { solid: Kit.solid.box(TARGET_SIDES), mass: TARGET_MASS, position: [0, 0, 0], friction: 0 },
    { solid: Kit.solid.box([SHOT_SIDE, SHOT_SIDE, SHOT_SIDE]), mass: SHOT_MASS, position: [START, 0, aim], velocity: [SPEED, 0, 0], friction: 0 },
  ]);
  const momentum = momentumWitness(world);
  const turning = angularMomentumWitness(world);
  const hits = stepped(Kit, world, stepsIn(SECONDS));
  return { world, hits, momentum, turning };
}

test('rigid', 'an off-centre hit gives spin the right way round; a centred one gives none', (Kit) => {
  const { AIM, LEAST_SPIN, MOST_CENTRED_SPIN } = OFF_CENTRE;
  const struck = shotAtBox(Kit, AIM).world.bodies[0];
  assert.ok(struck.velocity[0] > 0, 'the box was not pushed');
  assert.ok(struck.spin[1] >= LEAST_SPIN, `spin about y is ${struck.spin[1]}`);
  const centred = shotAtBox(Kit, 0).world.bodies[0];
  assert.ok(centred.velocity[0] > 0, 'the centred box was not pushed');
  assert.ok(lengthOf(centred.spin) <= MOST_CENTRED_SPIN, `a centred hit gave spin ${centred.spin}`);
});

test('rigid', 'a collision keeps momentum and angular momentum, unequal masses included', (Kit) => {
  const { world, hits, momentum, turning } = shotAtBox(Kit, OFF_CENTRE.AIM);
  nearList(momentumWitness(world), momentum, MOMENTUM_TOLERANCE * lengthOf(momentum), 'momentum');
  nearList(angularMomentumWitness(world), turning, ANGULAR_MOMENTUM_TOLERANCE * lengthOf(turning), 'angular momentum');
  assert.ok(hits.some((row) => ascending([row.body, row.other]).join() === '0,1'), 'no hit names the two bodies');
});

/** Two bodies of one radius thrown at each other along x; overlap is held at every step. */
function thrownTogether(Kit, solids, turns) {
  const { SPEED, RADIUS, APART, SECONDS } = HEAD_ON;
  const rows = [-1, 1].map((side, index) => ({ solid: solids[index], size: RADIUS, position: [side * APART, 0, 0], quaternion: turns[index], velocity: [-side * SPEED, 0, 0] }));
  const world = worldWith(Kit, { gravity: [0, 0, 0] }, rows);
  const posed = posedBodies(world);
  const pairs = pairsOf(world.bodies.length);
  let closest = Infinity;
  const hits = stepped(Kit, world, stepsIn(SECONDS), (moving, step) => {
    followBodies(moving, posed);
    const deep = deepPair(posed, pairs);
    assert.ok(deep === null, `step ${step}: overlap ${deep && deep.overlap}, bound ${deep && deep.bound}`);
    closest = Math.min(closest, moving.bodies[1].position[0] - moving.bodies[0].position[0]);
  });
  const [first, second] = world.bodies;
  const parting = dot(minus(second.velocity, first.velocity), minus(second.position, first.position));
  return { hits, closest, parting };
}

test('rigid', 'two bodies thrown at each other separate and never tunnel', (Kit) => {
  // A box of the standard cube's size, whose faces are known to lie along the axes.
  const cubeSide = 2 / ROOT_THREE;
  const cube = Kit.solid.box([cubeSide, cubeSide, cubeSide]);
  const square = thrownTogether(Kit, [cube, cube], [[...IDENTITY], [...IDENTITY]]);
  // Face to face, the centres can never come nearer than one side, less the overlap allowed.
  const nearest = (cubeSide - BODY_OVERLAP_PER_RADIUS) * HEAD_ON.RADIUS;
  assert.ok(square.closest >= nearest - GEOMETRY_TOLERANCE, `face to face the centres came to ${square.closest}, under ${nearest}`);
  assert.ok(square.parting > 0, 'face to face they did not part');
  const rng = Kit.rng(SEEDS.RIGID);
  const shapes = SHAPE_IDS.map((id) => Kit.solid.SHAPES[id]);
  indicesUpTo(HEAD_ON.SEEDED_PAIRS).forEach((pair) => {
    const result = thrownTogether(Kit, [rng.pick(shapes), rng.pick(shapes)], [randomTurn(rng), randomTurn(rng)]);
    assert.ok(result.hits.length > 0, `seeded pair ${pair}: passed through with no hit`);
    assert.ok(result.parting >= 0, `seeded pair ${pair}: still closing`);
  });
});

test('rigid', 'a body thrown hard at the floor never sinks past the bound', (Kit) => {
  const rng = Kit.rng(SEEDS.RIGID);
  const turns = [[...IDENTITY], randomTurn(rng), randomTurn(rng)];
  SHAPE_IDS.forEach((id) =>
    turns.forEach((quaternion, turn) => {
      const { SPEED, RADIUS, SECONDS } = HEAD_ON;
      const world = worldWith(Kit, { planes: [FLOOR] }, [{ solid: Kit.solid.SHAPES[id], size: RADIUS, position: [0, 1, 0], quaternion, velocity: [0, -SPEED, 0] }]);
      const posed = posedBodies(world);
      stepped(Kit, world, stepsIn(SECONDS), (moving, step) => {
        followBodies(moving, posed);
        const clearance = clearanceFrom(posed[0], FLOOR);
        assert.ok(clearance >= -PLANE_OVERLAP_PER_RADIUS * RADIUS, `${id}, turn ${turn}, step ${step}: ${-clearance} into the floor`);
      });
    })
  );
});

test('rigid', 'a first floor impact reports about the closing speed, and names the plane', (Kit) => {
  const ceiling = { normal: DOWN, offset: -1000 };
  const row = { solid: Kit.solid.box(SLAB.SIDES), position: [0, SLAB.HALF_HEIGHT + IMPACT.GAP, 0] };
  const hits = stepped(Kit, worldWith(Kit, { planes: [ceiling, FLOOR] }, [row]), stepsIn(IMPACT.SECONDS));
  assert.ok(hits.length > 0, 'no hit was reported');
  const first = hits.filter((hit) => hit.step === hits[0].step);
  first.forEach((hit) => {
    assert.deepStrictEqual([hit.body, hit.other], [0, -2], 'body 0 against plane 1, which is -1 - 1');
    // A contact may be found a step early, so its point may be up to two steps of travel above the floor.
    near(hit.at[1], 0, 2 * STEP_SECONDS * Math.sqrt(2 * GRAVITY * IMPACT.GAP), 'the point is not on the floor');
  });
  const closing = Math.sqrt(2 * GRAVITY * IMPACT.GAP);
  near(Math.max(...first.map((hit) => hit.strength)), closing, IMPACT_TOLERANCE * closing, 'strength');
  near(hits[0].step * STEP_SECONDS, closing / GRAVITY, IMPACT_TOLERANCE * (closing / GRAVITY), 'the moment of impact, in seconds');
});

test('rigid', 'a contact that persists is not reported again', (Kit) => {
  const world = worldWith(Kit, { friction: 0, planes: [{ ...FLOOR, friction: 0 }] }, [slidingSlab(Kit, 0)]);
  stepped(Kit, world, FIRST_SLICE_STEPS);
  assert.deepStrictEqual(stepped(Kit, world, STEPS_AFTER_REST), [], 'a slab sliding flat keeps reporting the same contact');
});

test('rigid', 'the same world stepped twice gives identical bytes', (Kit) => {
  const solids = thrownSolids(Kit);
  indicesUpTo(REPEATED_WORLDS).forEach((index) => {
    const [first, second] = [thrownWorld(Kit, solids, index), thrownWorld(Kit, solids, index)];
    const firstHits = stepped(Kit, first, REPEAT_STEPS);
    const secondHits = stepped(Kit, second, REPEAT_STEPS);
    assert.ok(worldBytes(first).equals(worldBytes(second)), `world ${index}: poses differ`);
    assert.ok(hitBytes(firstHits).equals(hitBytes(secondHits)), `world ${index}: hits differ`);
  });
});

test('rigid', 'settle in one call equals step called one at a time, and settle in two parts', (Kit) => {
  const solids = thrownSolids(Kit);
  const mostSteps = THROW_SCENE.MOST_STEPS;
  indicesUpTo(REPEATED_WORLDS).forEach((index) => {
    const [whole, single, parted] = [0, 1, 2].map(() => thrownWorld(Kit, solids, index));
    const settled = Kit.rigid.settle(whole, { mostSteps });
    assert.ok(settled.rested && settled.steps > FIRST_SLICE_STEPS, `world ${index}: rested ${settled.rested} after ${settled.steps}`);
    assert.strictEqual(whole.steps, settled.steps, `world ${index}: steps`);
    const beforeLast = stepped(Kit, single, settled.steps - 1);
    assert.ok(!Kit.rigid.isResting(single), `world ${index}: settle stepped on after rest`);
    const singleHits = [...beforeLast, ...stepped(Kit, single, 1)];
    assert.ok(Kit.rigid.isResting(single) && worldBytes(single).equals(worldBytes(whole)), `world ${index}: stepping differs from settle`);
    assert.ok(hitBytes(singleHits).equals(hitBytes(settled.hits)), `world ${index}: hits differ`);
    const start = Kit.rigid.settle(parted, { mostSteps: FIRST_SLICE_STEPS });
    const startHits = start.hits.map((row) => ({ ...row, at: [...row.at] }));
    assert.deepStrictEqual([start.steps, start.rested], [FIRST_SLICE_STEPS, false], `world ${index}: a short settle`);
    const rest = Kit.rigid.settle(parted, { mostSteps });
    assert.strictEqual(start.steps + rest.steps, settled.steps, `world ${index}: steps of the two parts`);
    assert.ok(worldBytes(parted).equals(worldBytes(whole)) && hitBytes([...startHits, ...rest.hits]).equals(hitBytes(settled.hits)), `world ${index}: two parts differ from one`);
  });
});

test('rigid', 'copy is independent of its source and carries all of its state', (Kit) => {
  const world = thrownWorld(Kit, thrownSolids(Kit), MOST_THROWN - 1);
  // Copied in the middle of its contacts, where hidden solver state matters.
  stepped(Kit, world, MIDWAY_STEPS);
  const atCopy = worldBytes(world);
  const ahead = Kit.rigid.copy(world);
  const edited = Kit.rigid.copy(world);
  assert.ok(worldBytes(ahead).equals(atCopy) && ahead.steps === world.steps, 'the copy starts in another state');
  const aheadHits = stepped(Kit, ahead, STEPS_AFTER_REST);
  assert.ok(worldBytes(world).equals(atCopy), 'stepping the copy moved its source');
  // What a kit froze cannot be shared by mistake, so a write it refuses is as good as a copy.
  Reflect.set(edited.gravity, 1, 0);
  Reflect.set(edited.planes[0], 'offset', -1);
  Reflect.set(edited.planes[0].normal, 0, 1);
  edited.bodies[0].position[1] += 1;
  edited.bodies[0].velocity[1] += 1;
  assert.ok(worldBytes(world).equals(atCopy), 'editing a copy moved its source');
  assert.deepStrictEqual([world.gravity[1], world.planes[0].offset, world.planes[0].normal[0]], [-GRAVITY, 0, 0], 'editing a copy changed the source world');
  const sourceHits = stepped(Kit, world, STEPS_AFTER_REST);
  assert.ok(worldBytes(world).equals(worldBytes(ahead)) && hitBytes(sourceHits).equals(hitBytes(aheadHits)), 'the source and its copy went different ways');
});

test('rigid', 'stepping calls no inexact Math, no chance and no clock, by any route', (Kit) => {
  const standard = [...SHAPE_IDS.map((id) => Kit.solid.SHAPES[id]), Kit.solid.box(UNIT_BOX_SIDES)];
  const rows = thrownRows(Kit, standard, MOST_THROWN - 1);
  withInexactTrapped(() => stepped(Kit, worldWith(Kit, { planes: THROW_PLANES }, rows), REPEAT_STEPS));
});

// ---- rigid: no hit between bodies that never touch -----------------------------------------------------------------

/**
 * A cube passes a still one along x in empty space, from evenly spaced places within one step's travel: whether a
 * false hit happens depends on where a step begins. GAP is the clear gap between the paths, OVERLAP that of the control.
 */
const PASS = { RATES: [120, 240], SPEED: 60, GAP: 0.06, OVERLAP: 0.1, PLACES: 32, RUN_UP: 2, RUN_OUT: 4 };
/**
 * Seeded straight paths of cubes at random turns, in world units and seconds. AIM is how far the paths' centres pass,
 * as a share of two radii: the witness keeps those that miss by 0.02 to 0.6, or overlap by MEET_DEPTH or more.
 */
const PATHS = {
  MISSES: 300,
  MEETINGS: 150,
  MISS: [0.02, 0.6],
  MEET_DEPTH: 0.05,
  SPEED: [10, 80],
  START: 3,
  RUN: 6,
  MISS_AIM: [0.55, 1.3],
  MEET_AIM: [0, 0.45],
  MEET_SEED: 100000,
  MOST_TRIES: 20000,
};
/**
 * Pairs that touch only inside one step. DEPTH is the least overlap as a share of R and CLEAR the gap of the control,
 * in world units. The speeds carry a cube 0.4 to 1.2 of its side in a step, and the spins turn it 14 to 57 degrees.
 */
const BETWEEN = {
  PAIRS: 100,
  DEPTH: 0.1,
  CLEAR: 0.06,
  SPEED: [100, 300],
  CORNER_DEPTH: [0.1, 0.5],
  SPIN: [60, 240],
  DISTANCE: [1.2, 1.8],
  APART_STRIDE: 0.02,
  MOST_TRIES: 100000,
};
/**
 * Six dice thrown from one side of a tray, in metres and seconds, as by a hand: a die 22 mm across, let go 5 to 9 cm
 * up at 1.2 to 2.8 m/s, turning up to eleven times a second, in a tray 28 cm wide.
 */
const HAND_THROW = {
  RADIUS: 0.011,
  HALF_WIDTH: 0.14,
  START: { ACROSS: [-0.11, -0.08], ALONG: [-0.03, 0, 0.03] },
  HEIGHT: [0.05, 0.09],
  FORWARD: [1.2, 2.8],
  SIDEWAYS: [-0.5, 0.5],
  RISE: [-1, 0.5],
  SPIN: [-40, 40],
  SECONDS: 2,
  LEAST_HITS: 300,
  MOST_WORLDS: 20000,
};
const TRAY_PLANES = [FLOOR, ...THROW_PLANES.slice(1).map(({ normal }) => ({ normal, offset: -HAND_THROW.HALF_WIDTH }))];

const isPairHit = (row) => row.other >= 0;

/** Do two lists differ by more than rounding? */
const hasChanged = (now, before) => lengthOf(minus(now, before)) > GEOMETRY_TOLERANCE;

/** Two posed cubes where two rows start, for the witness of straight paths. */
function posedRows(rows) {
  return rows.map(({ position, quaternion = IDENTITY }) => {
    const posed = posedSolid(HAND_CUBE, 1);
    placeAt(posed, position, quaternion);
    return posed;
  });
}

/**
 * Two hand-typed cubes stepped in empty space.
 * @param {Object} Kit
 * @param {Object[]} rows   two rows for Kit.rigid.body
 * @param {{steps: number, stepSeconds?: number}} options
 * @returns {{hit: boolean, knocked: boolean, deep: ?Object, momentumError: number}} knocked is any change of velocity or spin
 */
function flownPair(Kit, rows, { steps, stepSeconds = STEP_SECONDS }) {
  const world = worldWith(Kit, { gravity: [0, 0, 0], stepSeconds }, rows.map((row) => ({ solid: HAND_CUBE, ...row })));
  const started = world.bodies.map(({ velocity, spin }) => ({ velocity: [...velocity], spin: [...spin] }));
  const momentum = momentumWitness(world);
  const posed = posedBodies(world);
  const pairs = pairsOf(world.bodies.length);
  let deep = null;
  const hits = stepped(Kit, world, steps, (moving) => {
    followBodies(moving, posed);
    deep = deep || deepPair(posed, pairs);
  });
  const knocked = world.bodies.some(({ velocity, spin }, index) => hasChanged(velocity, started[index].velocity) || hasChanged(spin, started[index].spin));
  return { hit: hits.some(isPairHit), knocked, deep, momentumError: lengthOf(minus(momentumWitness(world), momentum)) };
}

/**
 * The passes at one step rate from every starting place, judged first by the witness and then flown.
 * @param {Object} Kit
 * @param {number} rate       steps a second
 * @param {number} clearance  between the paths, below 0 for paths that overlap
 * @returns {{touch: number, hit: number, knocked: number}} each a count of the starting places
 */
function cubePasses(Kit, rate, clearance) {
  const { SPEED, PLACES, RUN_UP, RUN_OUT } = PASS;
  const velocity = [SPEED, 0, 0];
  const steps = Math.ceil(((RUN_UP + RUN_OUT) * rate) / SPEED) + 2;
  const runs = indicesUpTo(PLACES).map((place) => {
    const startX = -(1 + RUN_UP + ((place / PLACES) * SPEED) / rate);
    const rows = [{ position: [0, 0, 0] }, { position: [startX, 1 + clearance, 0], velocity }];
    return { touch: straightPathsMeet(...posedRows(rows), velocity, steps / rate), ...flownPair(Kit, rows, { steps, stepSeconds: 1 / rate }) };
  });
  return { touch: runs.filter((run) => run.touch).length, hit: runs.filter((run) => run.hit).length, knocked: runs.filter((run) => run.knocked).length };
}

test('rigid', `a cube passing another ${PASS.GAP} clear is never hit or turned aside, wherever its steps fall`, (Kit) => {
  const results = PASS.RATES.map((rate) => ({ rate, ...cubePasses(Kit, rate, PASS.GAP) }));
  results.forEach(({ touch }) => assert.strictEqual(touch, 0, 'the witness says these paths touch, so the test is wrong'));
  const told = results.map(({ rate, hit, knocked }) => `at ${rate} steps a second ${hit} of ${PASS.PLACES} report a hit and ${knocked} change velocity`);
  assert.ok(results.every(({ hit, knocked }) => hit === 0 && knocked === 0), told.join('; '));
});

test('rigid', `the same pass with paths that overlap by ${PASS.OVERLAP} is a hit from every start`, (Kit) => {
  PASS.RATES.forEach((rate) => {
    const { touch, hit } = cubePasses(Kit, rate, -PASS.OVERLAP);
    assert.strictEqual(touch, PASS.PLACES, 'the witness says these paths are clear, so the test is wrong');
    assert.strictEqual(hit, PASS.PLACES, `at ${rate} steps a second ${hit} of ${PASS.PLACES} report a hit`);
  });
});

/**
 * One cube flies straight past or into a still one.
 * @param {Object} rng
 * @param {number[]} aim   how far its centre's path passes, as a share of two radii
 * @returns {{rows: Object[], posed: Object[], velocity: number[], seconds: number}}
 */
function straightScene(rng, aim) {
  const speed = rng.range(...PATHS.SPEED);
  const heading = turned(randomTurn(rng), [1, 0, 0]);
  const aside = turned(aboutAxis(heading, rng.range(0, 2 * Math.PI)), unit(cross(heading, Math.abs(heading[1]) < 1 / ROOT_THREE ? UP : [1, 0, 0])));
  const start = plus(times(heading, -(PATHS.START + rng.range(0, speed * STEP_SECONDS))), times(aside, rng.range(...aim) * 2 * HAND_CUBE.radius));
  const velocity = times(heading, speed);
  const rows = [{ position: [0, 0, 0], quaternion: randomTurn(rng) }, { position: start, quaternion: randomTurn(rng), velocity }];
  return { rows, posed: posedRows(rows), velocity, seconds: PATHS.RUN / speed };
}

/**
 * So many seeded scenes that the witness says are of the kind wanted.
 * @param {number} count
 * @param {number} mostTries
 * @param {function(number): ?Object} sceneAt   a scene for a try, or null when that try is not of the kind
 * @returns {Object[]}
 */
function searched(count, mostTries, sceneAt) {
  const found = [];
  for (let attempt = 0; attempt < mostTries && found.length < count; attempt++) {
    const scene = sceneAt(attempt);
    if (scene) found.push(scene);
  }
  assert.strictEqual(found.length, count, `the seeded search found ${found.length} of the ${count} pairs wanted`);
  return found;
}

function nearMissAt(Kit, attempt) {
  const scene = straightScene(Kit.rng(SEEDS.RIGID + attempt), PATHS.MISS_AIM);
  const { posed, velocity, seconds } = scene;
  const [least, most] = PATHS.MISS;
  const misses = !straightPathsMeet(...posed, velocity, seconds, least) && straightPathsMeet(...posed, velocity, seconds, most);
  return misses ? scene : null;
}

function meetingAt(Kit, attempt) {
  const scene = straightScene(Kit.rng(SEEDS.RIGID + PATHS.MEET_SEED + attempt), PATHS.MEET_AIM);
  const { posed, velocity, seconds } = scene;
  return straightPathsMeet(...posed, velocity, seconds, -PATHS.MEET_DEPTH) ? scene : null;
}

test('rigid', `${PATHS.MISSES} near misses of ${PATHS.MISS.join(' to ')} give no hit and change no velocity`, (Kit) => {
  const scenes = searched(PATHS.MISSES, PATHS.MOST_TRIES, (attempt) => nearMissAt(Kit, attempt));
  const runs = scenes.map(({ rows, seconds }) => flownPair(Kit, rows, { steps: Math.ceil(seconds / STEP_SECONDS) }));
  const hit = runs.filter((run) => run.hit).length;
  const knocked = runs.filter((run) => run.knocked).length;
  assert.ok(hit === 0 && knocked === 0, `${hit} of ${runs.length} report a hit and ${knocked} change velocity`);
});

test('rigid', `${PATHS.MEETINGS} paths that cross all give a hit, within the overlap bound, keeping momentum`, (Kit) => {
  const scenes = searched(PATHS.MEETINGS, PATHS.MOST_TRIES, (attempt) => meetingAt(Kit, attempt));
  const runs = scenes.map(({ rows, seconds }) => flownPair(Kit, rows, { steps: Math.ceil(seconds / STEP_SECONDS) }));
  const unreported = runs.filter((run) => !run.hit).length;
  assert.strictEqual(unreported, 0, `${unreported} of ${runs.length} report no hit`);
  runs.forEach(({ deep, momentumError }, index) => {
    assert.ok(deep === null, `pair ${index}: overlap ${deep && deep.overlap}, bound ${deep && deep.bound}`);
    assert.ok(momentumError <= MOMENTUM_TOLERANCE * lengthOf(scenes[index].velocity), `pair ${index}: momentum changed by ${momentumError}`);
  });
});

/** Is a pair apart at both ends of a step and overlapped by the least depth between? Both rows are flown freely. */
function touchesOnlyBetween(rows) {
  const flights = rows.map((row) => flightOf({ solid: HAND_CUBE, ...row }));
  if (comesWithin(...flights, 0, { seconds: STEP_SECONDS, moments: 1 })) return false;
  return comesWithin(...flights, -BETWEEN.DEPTH * HAND_CUBE.radius, { seconds: STEP_SECONDS });
}

/** The corner of a turned hand cube that is farthest along a direction, from the cube's centre. */
function cornerAlong(quaternion, direction) {
  const corners = HAND_CUBE.vertices.map((vertex) => turned(quaternion, vertex));
  const reaches = corners.map((corner) => dot(corner, direction));
  return corners[reaches.indexOf(Math.max(...reaches))];
}

/**
 * A corner that goes through a corner within a step, and the same motion with a clear gap. The direction the two
 * corners point along is square to the motion, so in the control the gap along it stays what it is.
 */
function cornerClipAt(Kit, attempt) {
  const rng = Kit.rng(SEEDS.RIGID + attempt);
  const [stillTurn, moverTurn] = [randomTurn(rng), randomTurn(rng)];
  const frame = randomTurn(rng);
  const heading = turned(frame, [1, 0, 0]);
  const pointing = turned(frame, UP);
  const velocity = times(heading, rng.range(...BETWEEN.SPEED));
  const cornersMeet = minus(cornerAlong(stillTurn, pointing), cornerAlong(moverTurn, times(pointing, -1)));
  const halfwayThere = minus(cornersMeet, times(velocity, STEP_SECONDS / 2));
  const placed = (along) => [{ position: [0, 0, 0], quaternion: stillTurn }, { position: plus(halfwayThere, times(pointing, along)), quaternion: moverTurn, velocity }];
  const rows = placed(-rng.range(...BETWEEN.CORNER_DEPTH));
  return touchesOnlyBetween(rows) ? { touching: rows, clear: placed(BETWEEN.CLEAR) } : null;
}

/** A corner swept by spin into a still neighbour, and the same spin moved out along the centres until it is clear. */
function cornerSweepAt(Kit, attempt) {
  const rng = Kit.rng(SEEDS.RIGID + attempt);
  const [stillTurn, spinnerTurn] = [randomTurn(rng), randomTurn(rng)];
  const frame = randomTurn(rng);
  const outward = turned(frame, [1, 0, 0]);
  const spin = times(turned(frame, UP), rng.range(...BETWEEN.SPIN));
  const placed = (distance) => [{ position: [0, 0, 0], quaternion: stillTurn }, { position: times(outward, distance), quaternion: spinnerTurn, spin }];
  let distance = rng.range(...BETWEEN.DISTANCE) * HAND_CUBE.radius;
  const rows = placed(distance);
  if (!touchesOnlyBetween(rows)) return null;
  const isClear = (pair) => !comesWithin(...pair.map((row) => flightOf({ solid: HAND_CUBE, ...row })), BETWEEN.CLEAR, { seconds: STEP_SECONDS });
  while (!isClear(placed(distance))) distance += BETWEEN.APART_STRIDE;
  return { touching: rows, clear: placed(distance) };
}

Object.entries({ 'fast straight motion, a corner through a corner': cornerClipAt, 'fast spin, a corner swept into a still neighbour': cornerSweepAt }).forEach(([motion, sceneAt]) =>
  test('rigid', `a touch between two moments by ${motion}: a hit, and none with a clear gap`, (Kit) => {
    const scenes = searched(BETWEEN.PAIRS, BETWEEN.MOST_TRIES, (attempt) => sceneAt(Kit, attempt));
    scenes.forEach(({ clear }) => {
      const flights = clear.map((row) => flightOf({ solid: HAND_CUBE, ...row }));
      const margin = FALSE_HIT_GAP_PER_RADIUS * HAND_CUBE.radius;
      assert.ok(!comesWithin(...flights, margin, { seconds: STEP_SECONDS }), 'the witness says a clear pair is not clear, so the test is wrong');
    });
    const missed = scenes.filter(({ touching }) => !flownPair(Kit, touching, { steps: 1 }).hit).length;
    const falseHits = scenes.map(({ clear }) => flownPair(Kit, clear, { steps: 1 })).filter(({ hit, knocked }) => hit || knocked).length;
    const told = `${missed} of ${scenes.length} touches report no hit, ${falseHits} of ${scenes.length} clear ones are hit or knocked`;
    assert.ok(missed === 0 && falseHits === 0, told);
  })
);

/** The six dice solids, let go as by a hand at one side of the tray. */
function handThrownRows(Kit, index) {
  const rng = Kit.rng(SEEDS.RIGID + index);
  const { RADIUS, START, HEIGHT, FORWARD, SIDEWAYS, RISE, SPIN } = HAND_THROW;
  const places = START.ACROSS.flatMap((across) => START.ALONG.map((along) => [across, along]));
  return rng.shuffle(SHAPE_IDS).map((id, place) => ({
    solid: Kit.solid.SHAPES[id],
    size: RADIUS,
    position: [places[place][0], rng.range(...HEIGHT), places[place][1]],
    quaternion: randomTurn(rng),
    velocity: [rng.range(...FORWARD), rng.range(...RISE), rng.range(...SIDEWAYS)],
    spin: [rng.range(...SPIN), rng.range(...SPIN), rng.range(...SPIN)],
  }));
}

/**
 * Throws the dice once and judges each hit between two of them by flying both on from the start of its step.
 * @param {Object} Kit
 * @param {number} index   which throw
 * @param {Object} report  hits, falseHits and the first false hit, added to
 * @complexity O(steps x a step + hits x moments x a search of axes) time
 */
function watchHandThrow(Kit, index, report) {
  const world = worldWith(Kit, { planes: TRAY_PLANES }, handThrownRows(Kit, index));
  const steps = stepsIn(HAND_THROW.SECONDS);
  while (world.steps < steps && !Kit.rigid.isResting(world)) {
    // Only plain copies are made for each step: a posed solid is built for the few steps that have a hit.
    const before = world.bodies.map(({ solid, size, position, quaternion, velocity, spin }) => ({ solid, size, position: [...position], quaternion: [...quaternion], velocity: [...velocity], spin: [...spin] }));
    const stepsBefore = world.steps;
    const hits = Kit.rigid.step(world).filter(isPairHit);
    assert.strictEqual(world.steps, stepsBefore + 1, 'the world does not count its steps');
    hits.forEach(({ body, other }) => {
      const [first, second] = [flightOf(before[body]), flightOf(before[other])];
      const margin = FALSE_HIT_GAP_PER_RADIUS * Math.max(first.posed.radius, second.posed.radius);
      report.hits++;
      if (comesWithin(first, second, margin, { seconds: world.stepSeconds, gravity: world.gravity })) return;
      report.falseHits++;
      report.first = report.first || `throw ${index}, step ${stepsBefore}, bodies ${body} and ${other}`;
    });
  }
}

test('rigid', `dice thrown in a tray: no hit between two that stay over ${FALSE_HIT_GAP_PER_RADIUS} R apart for the whole step`, (Kit, { throws }) => {
  const worlds = Math.ceil(throws / THROWS_PER_WORLD);
  const report = { hits: 0, falseHits: 0, first: '' };
  for (let index = 0; index < HAND_THROW.MOST_WORLDS && (index < worlds || report.hits < HAND_THROW.LEAST_HITS); index++) watchHandThrow(Kit, index, report);
  assert.ok(report.hits >= HAND_THROW.LEAST_HITS, `only ${report.hits} hits between dice were seen, so it proves too little`);
  assert.strictEqual(report.falseHits, 0, `${report.falseHits} of ${report.hits} hits between dice had a gap over the whole step; the first: ${report.first}`);
});

// ---- rigid: a resting body still obeys pushes, weight and slopes ----------------------------------------------------

/** A hand-typed cube of side 1 lies on the floor with its centre this high. */
const CUBE_HALF = 1 / 2;
/** Steps in which any of these scenes must come to rest when it can: fifteen seconds. */
const REST_STEPS = stepsIn(15);
/** Furthest that something which must stay may move, in world units: the sag a tower of sixteen is allowed, five times. */
const STAY_DISTANCE = 0.01;
/** A caller's edit of a resting cube. MOVED_TO is clear of where it lay. */
const EDIT = { SPEED: 4, MOVED_TO: 3, NUDGE: 0.001, TURN: 0.001, LEAST_TRAVEL: 0.25 };
/**
 * A heavy cube slides at a light resting one over ice, so no outside force acts along x and momentum is exact. The
 * gap of 0.3 takes 1.2 seconds. LEAST_SHARE is how much of the distance of two cubes moving on together is enough.
 */
const SLOW_PUSH = { MASS: 1000, SPEED: 0.25, GAP: 0.3, SECONDS: 8, MOMENTUM: 0.02, LEAST_SHARE: 0.9 };
/**
 * A long plank on a post one wide, and a weight set on it. The post is as heavy as the weight, so only the plank can
 * give. OVERHANG is past the post's side, at 0.5. The weight has fallen once it is under FALLEN, the top of the post.
 */
const OVERHANG = { PLANK_SIDES: [4, 0.2, 1], WEIGHT_SIZE: 0.5, MASS: 1000, OVERHANG: 1.5, GAPS: [0, 0.001], FALLEN: 1, SECONDS: 4 };
/** Blocks set down one at a time. With this shift the centre of the top two is past the side of the third. */
const STAIRS = { BLOCKS: 8, SHIFT: 0.4, LEAST_DROP: 0.5 };
/**
 * A heavy slider on a board on a floor with little friction. The board's and slider's friction is 0.8 and the floor's
 * 0.05, so the board meets the floor with the root of their product, 0.2. The board is too long to slide off.
 */
const DRAG = { BOARD_SIDES: [8, 0.2, 1], SLIDER_SIDES: [0.8, 0.2, 0.8], START: -1, MASS: 20, SPEED: 3, FRICTION: 0.8, FLOOR_FRICTION: 0.05, SECONDS: 4, WITHIN: 0.15 };
/**
 * Gravity tilted by these angles in degrees, which is the same as a slope. SOME_FRICTION is too little to hold the
 * cube at SOME_FRICTION_TILT. STAY is the most the cube may move when friction holds it, in world units.
 */
const SLOPE = { TILTS: [1, 2, 2.2], SECONDS: 4, WITHIN: 0.02, FRICTION: 0.4, SOME_FRICTION: 0.02, SOME_FRICTION_TILT: 2, STAY: 0.001 };
/** Cubes sent slowly over ice: the size and the speed of each. Both speeds are slow for a cube of that size. */
const COAST = { RUNS: [{ size: 1, speed: 0.1 }, { size: 4, speed: 0.12 }], SECONDS: 4, WITHIN: 0.02, FRICTION: 0.4 };
/** A fast hit on a resting cube, and a cube that passes it CLEAR away, which must not wake it. */
const WAKING = { SPEED: 5, GAP: 0.3, SECONDS: 1, LEAST_TRAVEL: 0.05, TOWER: 4, CLEAR: 0.1, FAR: 10 };

const handCube = (position, options = {}) => ({ solid: HAND_CUBE, position, ...options });
const distanceMoved = (body, from) => lengthOf(minus(body.position, from));

/**
 * A world on a floor that was stepped until it rested.
 * @param {Object} Kit
 * @param {Object[]} rows     rows for Kit.rigid.body
 * @param {Object} [options]  for Kit.rigid.world, with floor for the floor's own friction
 * @returns {Object} the world
 */
function restedWorld(Kit, rows, { floor = {}, ...options } = {}) {
  const world = worldWith(Kit, { planes: [{ ...FLOOR, ...floor }], ...options }, rows);
  assert.ok(Kit.rigid.settle(world, { mostSteps: REST_STEPS }).rested, 'the scene did not rest before the test began');
  return world;
}

/** Cubes one on top of the other, from the floor up. */
const towerRows = (count) => indicesUpTo(count).map((level) => handCube([0, CUBE_HALF + level, 0]));

const EDITS = {
  'a velocity of 4': {
    rows: () => towerRows(1),
    change: ({ bodies }) => bodies[0].velocity.splice(0, 1, EDIT.SPEED),
    check: ({ bodies }) => assert.ok(bodies[0].position[0] >= EDIT.LEAST_TRAVEL, `it moved only ${bodies[0].position[0]}`),
  },
  'its support moved away': {
    rows: () => towerRows(2),
    change: ({ bodies }) => bodies[0].position.splice(0, 1, EDIT.MOVED_TO),
    check: () => undefined,
  },
  'its support taken out of world.bodies': {
    rows: () => towerRows(2),
    change: ({ bodies }) => bodies.splice(0, 1),
    check: () => undefined,
  },
};

Object.entries(EDITS).forEach(([edit, { rows, change, check }]) =>
  test('rigid', `settle after an edit (${edit}) steps, and the body ends on the floor`, (Kit) => {
    const world = restedWorld(Kit, rows());
    const previewed = Kit.rigid.copy(world);
    [world, previewed].forEach((edited, which) => {
      const name = which ? 'a copy' : 'the world';
      change(edited);
      const { steps, rested } = Kit.rigid.settle(edited, { mostSteps: REST_STEPS });
      assert.ok(steps > 0, `${name}: settle took 0 steps and said rested ${rested}`);
      assert.ok(rested, `${name}: it never rested`);
      const top = edited.bodies[edited.bodies.length - 1];
      near(top.position[1], CUBE_HALF, STAY_DISTANCE, `${name}: the height it ended at`);
      check(edited);
    });
  })
);

test('rigid', 'settle of an untouched resting world, or of its copy, takes 0 steps', (Kit) => {
  const world = restedWorld(Kit, towerRows(2));
  [world, Kit.rigid.copy(world)].forEach((untouched) => {
    const before = worldBytes(untouched);
    assert.deepStrictEqual(Kit.rigid.settle(untouched, { mostSteps: REST_STEPS }), { steps: 0, rested: true, hits: [] }, 'settle');
    assert.ok(Kit.rigid.isResting(untouched) && worldBytes(untouched).equals(before), 'it changed');
  });
});

test('rigid', 'a slow heavy push moves a resting light cube and keeps the momentum', (Kit) => {
  const { MASS, SPEED, GAP, SECONDS, MOMENTUM, LEAST_SHARE } = SLOW_PUSH;
  const world = restedWorld(Kit, [handCube([0, CUBE_HALF, 0])], { friction: 0 });
  const [light] = world.bodies;
  const heavy = Kit.rigid.body(world, handCube([-1 - GAP, CUBE_HALF, 0], { mass: MASS, velocity: [SPEED, 0, 0] }));
  stepped(Kit, world, stepsIn(SECONDS));
  const before = MASS * SPEED;
  near(heavy.mass * heavy.velocity[0] + light.velocity[0], before, MOMENTUM * before, 'momentum along x');
  const together = (before / (MASS + 1)) * (SECONDS - GAP / SPEED);
  assert.ok(light.position[0] >= LEAST_SHARE * together, `the light cube moved ${light.position[0]}, expected about ${together}`);
});

test('rigid', 'a heavy cube set down still beside a resting light one moves nothing, and both rest', (Kit) => {
  const world = restedWorld(Kit, [handCube([0, CUBE_HALF, 0])]);
  const heavy = Kit.rigid.body(world, handCube([-1, CUBE_HALF, 0], { mass: SLOW_PUSH.MASS }));
  assert.ok(Kit.rigid.settle(world, { mostSteps: REST_STEPS }).rested, 'they never rested');
  assert.ok(distanceMoved(world.bodies[0], [0, CUBE_HALF, 0]) <= STAY_DISTANCE, 'the light cube moved');
  assert.ok(distanceMoved(heavy, [-1, CUBE_HALF, 0]) <= STAY_DISTANCE, 'the heavy cube moved');
});

/** A weight set on a plank that rests on a post. @returns {{world: Object, weight: Object, start: number[]}} */
function weightOnPlank(Kit, across, gap) {
  const { PLANK_SIDES, WEIGHT_SIZE, MASS } = OVERHANG;
  const plankHeight = 1 + PLANK_SIDES[1] / 2;
  const plank = { solid: Kit.solid.box(PLANK_SIDES), position: [0, plankHeight, 0] };
  const world = restedWorld(Kit, [handCube([0, CUBE_HALF, 0], { mass: MASS }), plank]);
  const start = [across, 1 + PLANK_SIDES[1] + WEIGHT_SIZE / 2 + gap, 0];
  const weight = Kit.rigid.body(world, handCube(start, { size: WEIGHT_SIZE, mass: MASS }));
  return { world, weight, start };
}

OVERHANG.GAPS.forEach((gap) => {
  test('rigid', `a weight set ${gap} above a resting plank's overhang tips it`, (Kit) => {
    const { world, weight } = weightOnPlank(Kit, OVERHANG.OVERHANG, gap);
    stepped(Kit, world, stepsIn(OVERHANG.SECONDS));
    assert.ok(weight.position[1] < OVERHANG.FALLEN, `the weight stays up at ${weight.position[1]}, resting ${weight.resting}`);
  });
  test('rigid', `a weight set ${gap} above a resting plank, over its post, stays up and rests`, (Kit) => {
    const { world, weight, start } = weightOnPlank(Kit, 0, gap);
    assert.ok(Kit.rigid.settle(world, { mostSteps: REST_STEPS }).rested, 'it never rested');
    const moved = distanceMoved(weight, start);
    assert.ok(moved <= STAY_DISTANCE + gap, `the weight moved ${moved}`);
  });
});

/** Blocks set down one at a time, each after the last has had time to rest. @returns {Object} the world */
function stackedSingly(Kit, shift) {
  const world = worldWith(Kit, { planes: [FLOOR] }, []);
  indicesUpTo(STAIRS.BLOCKS).forEach((level) => {
    Kit.rigid.body(world, handCube([shift * level, CUBE_HALF + level, 0]));
    Kit.rigid.settle(world, { mostSteps: REST_STEPS });
  });
  return world;
}

test('rigid', 'a staircase of eight blocks, each 0.4 further out, falls', (Kit) => {
  const { bodies } = stackedSingly(Kit, STAIRS.SHIFT);
  const drops = bodies.map(({ position }, level) => CUBE_HALF + level - position[1]);
  const fallen = drops.filter((drop) => drop >= STAIRS.LEAST_DROP).length;
  assert.ok(fallen > 0 && drops[drops.length - 1] >= STAIRS.LEAST_DROP, `${fallen} of ${drops.length} fell, the top dropped ${drops[drops.length - 1]}`);
});

test('rigid', 'a straight tower of eight, set down one at a time, stands and rests', (Kit) => {
  const world = stackedSingly(Kit, 0);
  assert.ok(Kit.rigid.isResting(world), 'it never rested');
  world.bodies.forEach((body, level) => {
    const moved = distanceMoved(body, [0, CUBE_HALF + level, 0]);
    assert.ok(moved <= STAY_DISTANCE, `block ${level} moved ${moved}`);
  });
});

/**
 * How far the board is dragged, by Newton's laws: friction speeds it up until the two move as one, then the floor's
 * friction stops them.
 */
function dragDistance() {
  const { MASS, SPEED, FRICTION, FLOOR_FRICTION } = DRAG;
  const underBoard = Math.sqrt(FRICTION * FLOOR_FRICTION);
  const sliderSlowing = FRICTION * GRAVITY;
  const boardGaining = (FRICTION * MASS - underBoard * (MASS + 1)) * GRAVITY;
  const untilTogether = SPEED / (sliderSlowing + boardGaining);
  const speedTogether = boardGaining * untilTogether;
  const whileSlipping = (boardGaining * untilTogether * untilTogether) / 2;
  const whileTogether = (speedTogether * speedTogether) / (2 * underBoard * GRAVITY);
  return whileSlipping + whileTogether;
}

/** A board, and the slider put on it once it rests or at the same moment. @returns {number} how far the board went */
function draggedBoard(Kit, speed, { restsFirst }) {
  const { BOARD_SIDES, SLIDER_SIDES, START, MASS, FRICTION, FLOOR_FRICTION, SECONDS } = DRAG;
  const options = { friction: FRICTION, floor: { friction: FLOOR_FRICTION } };
  const board = { solid: Kit.solid.box(BOARD_SIDES), position: [0, BOARD_SIDES[1] / 2, 0] };
  const world = restsFirst ? restedWorld(Kit, [board], options) : worldWith(Kit, { friction: FRICTION, planes: [{ ...FLOOR, ...options.floor }] }, [board]);
  const height = BOARD_SIDES[1] + SLIDER_SIDES[1] / 2;
  Kit.rigid.body(world, { solid: Kit.solid.box(SLIDER_SIDES), mass: MASS, position: [START, height, 0], velocity: [speed, 0, 0] });
  stepped(Kit, world, stepsIn(SECONDS));
  return world.bodies[0].position[0];
}

test('rigid', 'a mass sliding over a resting board drags it as far as over one that never rested', (Kit) => {
  const { SPEED, WITHIN } = DRAG;
  // This run needs no change to the kit to be free of the rest rule: a group rests all at once, so a board that starts
  // unrested under a moving slider cannot rest until both have stopped. It is also held to the worked-out distance.
  const neverRested = draggedBoard(Kit, SPEED, { restsFirst: false });
  const expected = dragDistance();
  near(neverRested, expected, WITHIN * expected, 'the board that never rested');
  near(draggedBoard(Kit, SPEED, { restsFirst: true }), neverRested, WITHIN * neverRested, 'the board that rested first');
});

test('rigid', 'the same mass set still on a resting board drags nothing', (Kit) => {
  const moved = Math.abs(draggedBoard(Kit, 0, { restsFirst: true }));
  assert.ok(moved <= STAY_DISTANCE, `the board moved ${moved}`);
});

/** A cube on a floor under tilted gravity. @returns {Object} the cube after the slope's seconds */
function cubeOnSlope(Kit, degrees, friction) {
  const radians = degrees * RADIANS_PER_DEGREE;
  const gravity = [GRAVITY * Math.sin(radians), -GRAVITY * Math.cos(radians), 0];
  const world = worldWith(Kit, { gravity, friction, planes: [FLOOR] }, [handCube([0, CUBE_HALF, 0])]);
  stepped(Kit, world, stepsIn(SLOPE.SECONDS));
  return world.bodies[0];
}

/** How far a body let go on a slope goes in the slope's seconds, by Newton's laws. */
function slopeDistance(degrees, friction) {
  const radians = degrees * RADIANS_PER_DEGREE;
  const gaining = GRAVITY * (Math.sin(radians) - friction * Math.cos(radians));
  return (gaining * SLOPE.SECONDS * SLOPE.SECONDS) / 2;
}

const SLIDING_SLOPES = [...SLOPE.TILTS.map((degrees) => ({ degrees, friction: 0 })), { degrees: SLOPE.SOME_FRICTION_TILT, friction: SLOPE.SOME_FRICTION }];

SLIDING_SLOPES.forEach(({ degrees, friction }) =>
  test('rigid', `a cube on a slope of ${degrees} degrees with friction ${friction} keeps speeding up`, (Kit) => {
    const expected = slopeDistance(degrees, friction);
    near(cubeOnSlope(Kit, degrees, friction).position[0], expected, SLOPE.WITHIN * expected, 'distance in 4 seconds');
  })
);

test('rigid', 'the same slopes with friction 0.4 hold the cube, and it rests', (Kit) => {
  SLOPE.TILTS.forEach((degrees) => {
    const cube = cubeOnSlope(Kit, degrees, SLOPE.FRICTION);
    assert.ok(cube.resting, `${degrees} degrees: it never rested`);
    assert.ok(Math.abs(cube.position[0]) <= SLOPE.STAY, `${degrees} degrees: it moved ${cube.position[0]}`);
  });
});

/** A cube sent along the floor. @returns {Object} the cube after the coast's seconds */
function sentAlong(Kit, { size, speed }, friction) {
  const world = worldWith(Kit, { friction, planes: [FLOOR] }, [handCube([0, size * CUBE_HALF, 0], { size, velocity: [speed, 0, 0] })]);
  stepped(Kit, world, stepsIn(COAST.SECONDS));
  return world.bodies[0];
}

COAST.RUNS.forEach((run) =>
  test('rigid', `on flat ice a cube of size ${run.size} at ${run.speed} a second coasts on`, (Kit) => {
    const expected = run.speed * COAST.SECONDS;
    near(sentAlong(Kit, run, 0).position[0], expected, COAST.WITHIN * expected, 'distance in 4 seconds');
  })
);

test('rigid', 'the same slow cubes with friction stop and rest, and a still cube on ice rests', (Kit) => {
  COAST.RUNS.forEach((run) => {
    const rough = sentAlong(Kit, run, COAST.FRICTION);
    assert.ok(rough.resting && rough.position[0] <= STAY_DISTANCE, `size ${run.size}: it went ${rough.position[0]}, resting ${rough.resting}`);
    assert.ok(sentAlong(Kit, { ...run, speed: 0 }, 0).resting, `size ${run.size}: still on ice it never rested`);
  });
});

test('rigid', 'waking: a fast hit wakes a resting body', (Kit) => {
  const { SPEED, GAP, SECONDS, LEAST_TRAVEL } = WAKING;
  const world = restedWorld(Kit, [handCube([0, CUBE_HALF, 0])]);
  const [struck] = world.bodies;
  Kit.rigid.body(world, handCube([-1 - GAP, CUBE_HALF, 0], { velocity: [SPEED, 0, 0] }));
  let hasWoken = false;
  stepped(Kit, world, stepsIn(SECONDS), () => {
    hasWoken = hasWoken || !struck.resting;
  });
  assert.ok(hasWoken && struck.position[0] >= LEAST_TRAVEL, `woken ${hasWoken}, moved ${struck.position[0]}`);
});

test('rigid', 'waking: a body passed by, clear of it, sleeps on and does not move', (Kit) => {
  const { SPEED, CLEAR, SECONDS } = WAKING;
  const world = restedWorld(Kit, [handCube([0, CUBE_HALF, 0])]);
  const before = [...world.bodies[0].position];
  Kit.rigid.body(world, handCube([-2, CUBE_HALF, 1 + CLEAR], { velocity: [SPEED, 0, 0] }));
  stepped(Kit, world, stepsIn(SECONDS), ({ bodies }) => assert.ok(bodies[0].resting, 'it woke'));
  assert.deepStrictEqual([...world.bodies[0].position], before, 'it moved');
});

test('rigid', 'waking: taking the bottom block from a tower wakes every block above it', (Kit) => {
  const { TOWER, FAR } = WAKING;
  // Moving the block keeps the list of bodies, so here the waking has to climb the tower by itself.
  const takenAway = [({ bodies }) => bodies[0].position.splice(0, 1, FAR), ({ bodies }) => bodies.splice(0, 1)];
  takenAway.forEach((take, which) => {
    const world = restedWorld(Kit, towerRows(TOWER));
    const above = world.bodies.slice(1);
    take(world);
    Kit.rigid.step(world);
    above.forEach((body, level) => assert.ok(!body.resting, `way ${which}: block ${level + 1} slept on`));
    stepped(Kit, world, stepsIn(WAKING.SECONDS * 2));
    above.forEach((body, level) => near(body.position[1], CUBE_HALF + level, STAY_DISTANCE, `way ${which}: block ${level + 1} after its fall`));
  });
});

test('rigid', 'waking: an edit of pose or velocity wakes the body on the next step, and no body far from it', (Kit) => {
  const edits = {
    position: (body) => body.position.splice(0, 1, EDIT.NUDGE),
    quaternion: (body) => body.quaternion.splice(0, IDENTITY.length, ...aboutAxis(UP, EDIT.TURN)),
    velocity: (body) => body.velocity.splice(0, 1, EDIT.NUDGE),
    spin: (body) => body.spin.splice(1, 1, EDIT.NUDGE),
  };
  Object.entries(edits).forEach(([edited, change]) => {
    const world = restedWorld(Kit, [handCube([0, CUBE_HALF, 0]), handCube([WAKING.FAR, CUBE_HALF, 0])]);
    change(world.bodies[0]);
    Kit.rigid.step(world);
    assert.deepStrictEqual(world.bodies.map((body) => body.resting), [false, true], edited);
  });
});

test('rigid', 'waking under a load gives the same bytes run to run and from a copy', (Kit) => {
  const [first, second] = [0, 1].map(() => weightOnPlank(Kit, OVERHANG.OVERHANG, 0).world);
  const copied = Kit.rigid.copy(first);
  const steps = stepsIn(WAKING.SECONDS);
  [first, second, copied].forEach((world) => stepped(Kit, world, steps));
  assert.ok(worldBytes(second).equals(worldBytes(first)) && worldBytes(copied).equals(worldBytes(first)), 'the three runs differ');
});

// ---- cast ----------------------------------------------------------------------------------------------------------

/**
 * The pieces, written out: the solid, the values in ascending order, the total of two opposite faces, the face read.
 * A d4 has no opposite faces, and is read by the face it rests on.
 */
const PIECE_FACTS = {
  d4: { solid: 'tetrahedron', values: [1, 2, 3, 4], opposite: null, reads: 'down' },
  d6: { solid: 'cube', values: [1, 2, 3, 4, 5, 6], opposite: 7, reads: 'up' },
  d8: { solid: 'octahedron', values: [1, 2, 3, 4, 5, 6, 7, 8], opposite: 9, reads: 'up' },
  d10: { solid: 'trapezohedron', values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], opposite: 9, reads: 'up' },
  d10tens: { solid: 'trapezohedron', values: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90], opposite: 90, reads: 'up' },
  d12: { solid: 'dodecahedron', values: indicesUpTo(12).map((index) => index + 1), opposite: 13, reads: 'up' },
  d20: { solid: 'icosahedron', values: indicesUpTo(20).map((index) => index + 1), opposite: 21, reads: 'up' },
};
const PIECE_IDS = Object.keys(PIECE_FACTS);
/** What the one group expands to, in the order it is thrown. */
const GROUP_PIECES = { d100: ['d10tens', 'd10'] };
const expanded = (ids) => ids.flatMap((id) => GROUP_PIECES[id] || [id]);
const MIXED_SIX = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20'];
const THREE_SIXES = ['d6', 'd6', 'd6'];
/** The lists thrown. The last depends on the kit's budget, so it is built from it. */
const FIXED_LISTS = [...PIECE_IDS.map((id) => [id]), ['d100'], THREE_SIXES, MIXED_SIX];
const LIST_COUNT = FIXED_LISTS.length + 1;
const budgetList = (Kit) => indicesUpTo(Kit.cast.LIMITS.BUDGET_PIECES).map((index) => PIECE_IDS[index % PIECE_IDS.length]);
const pieceLists = (Kit) => [...FIXED_LISTS, budgetList(Kit)];
/** Tray depths over width: square, a phone held upright, and a wide shallow strip. */
const TRAY_DEPTHS = [1, 2.16, 0.6];
const MODES = [{ length: 'full', quality: 'full' }, { length: 'full', quality: 'low' }, { length: 'quick', quality: 'full' }, { length: 'quick', quality: 'low' }];
/** The five keys a cast takes. */
const INPUT_KEYS = ['seed', 'pieces', 'tray', 'length', 'quality'];
/** A percentile result and its two dice by hand. */
const PERCENTILE = { VALUE: 42, DICE: [40, 2] };
/** Keys that would carry a result, or word of one, into the motion. */
const RESULT_KEYS = { wanted: [4], hidden: true, result: 17, changed: false };
/** A piece size unlike any likely default, in tray units: small enough that six fit every tray. */
const GIVEN_PIECE_SIZE = 0.037;
/** Steps in one slice of advance: single steps, a slice out of step with the frames, and more than most casts need. */
const SLICES = [1, 7, 1000];
/** Calls of advance after which a cast is taken never to finish: many attempts at one step a call still fit. */
const MOST_ADVANCE_CALLS = 1000000;
/** Casts that are repeated by slices besides the fixed ones: ones that needed more than one attempt. */
const RETRIES_REPEATED = 3;
/** Most planes a tray can have: a floor, four walls and a lid. */
const MOST_TRAY_PLANES = 6;
/** Seeds compared to see that the seed reaches the motion. */
const SEEDS_COMPARED = 6;
/** Casts of three d6 for the check that every face can be shown: 144 dice, over the samples six faces need. */
const COVERAGE_CASTS = 48;

/** Which list, depth and mode the index-th cast has. The three counts share no factor, so all combinations come round. */
const combinationAt = (index) => [index % LIST_COUNT, index % TRAY_DEPTHS.length, index % MODES.length];
const seedAt = (index) => (SEEDS.CAST + index * SEED_STRIDE) % SEED_RANGE;

test(WITNESS_SECTION, 'the cast sweep reaches every list, depth, length and quality together', () => {
  const combinations = LIST_COUNT * TRAY_DEPTHS.length * MODES.length;
  assert.ok(combinations <= DEFAULT_THROWS, 'the default run is too short to reach them all');
  assert.strictEqual(new Set(indicesUpTo(combinations).map((index) => combinationAt(index).join())).size, combinations, 'some combination is never thrown');
  assert.strictEqual(new Set(indicesUpTo(DEFAULT_THROWS).map(seedAt)).size, DEFAULT_THROWS, 'two casts share a seed');
});

/** The input of the index-th seeded cast. */
function inputAt(lists, index) {
  const [list, depth, mode] = combinationAt(index);
  return { seed: seedAt(index), pieces: [...lists[list]], tray: { depth: TRAY_DEPTHS[depth] }, ...MODES[mode] };
}

/** A small valid input with everything stated. */
const castInput = (changes = {}) => ({ seed: SEEDS.CAST, pieces: ['d6'], tray: { depth: 1 }, length: 'quick', quality: 'low', ...changes });

/**
 * The milliseconds a length's row states. What the row holds is promised and its key is not, so the key is
 * known by its unit: one numeric field called ms or milliseconds, or ending so.
 */
function statedMilliseconds(Kit, length) {
  const row = Kit.cast.LENGTHS[length];
  const keys = Object.keys(row).filter((key) => typeof row[key] === 'number' && /^(ms|milliseconds)$|Ms$|Milliseconds$/.test(key));
  assert.strictEqual(keys.length, 1, `LENGTHS.${length} must state its milliseconds in one field named for that unit, found [${keys}]`);
  return row[keys[0]];
}

const trayPlanes = (depth) => [FLOOR, { normal: [1, 0, 0], offset: 0 }, { normal: [-1, 0, 0], offset: -1 }, { normal: [0, 0, 1], offset: 0 }, { normal: [0, 0, -1], offset: -depth }];

/** One pose of a take as seven numbers. */
const storedPose = (take, frame, body) => [...take.poses.subarray((frame * take.bodies + body) * POSE_STRIDE, (frame * take.bodies + body + 1) * POSE_STRIDE)];

/** Every recorded frame: finite, unit, inside the tray, and no two pieces in each other. Hot path: index loops. */
function watchFrames(watch) {
  const { take, posed, planes, report, where } = watch;
  const pairs = pairsOf(take.bodies);
  for (let frame = 0; frame < take.frames; frame++) {
    for (let body = 0; body < take.bodies; body++) {
      const at = (frame * take.bodies + body) * POSE_STRIDE;
      let squares = 0;
      let sum = 0;
      for (let part = 0; part < POINT_STRIDE; part++) sum += take.poses[at + part];
      for (let part = POINT_STRIDE; part < POSE_STRIDE; part++) squares += take.poses[at + part] * take.poses[at + part];
      report.check('sound', Number.isFinite(sum) && Math.abs(squares - 1) <= UNIT_TOLERANCE, () => `${where}, frame ${frame}, piece ${body}: not finite, or the quaternion is not unit`);
      placeAt(posed[body], take.poses, take.poses, at, at + POINT_STRIDE);
      const bound = PLANE_OVERLAP_PER_RADIUS * posed[body].radius + FLOAT32_TOLERANCE;
      for (let plane = 0; plane < planes.length; plane++) {
        const clearance = clearanceFrom(posed[body], planes[plane]);
        report.check('inside', clearance >= -bound, () => `${where}, frame ${frame}, piece ${body}: ${-clearance} outside plane ${plane} of the tray, bound ${bound}`);
      }
    }
    const deep = deepPair(posed, pairs);
    report.check('apart', deep === null, () => `${where}, frame ${frame}: pieces ${deep.first} and ${deep.second} overlap by ${deep.overlap}, bound ${deep.bound}`);
  }
}

/** The end of one piece: the face shown, flat, held up by something, and reached by settling. posed is at the last frame. */
function watchLanding(watch, piece, body) {
  const { take, posed, planes, report, where } = watch;
  const at = `${where}, piece ${body} (${piece.id})`;
  const { shape, quaternion, radius } = posed[body];
  const direction = PIECE_FACTS[piece.id].reads === 'down' ? DOWN : UP;
  const shown = faceMostAlong(shape, quaternion, direction);
  report.check('shows', piece.shows === shown, () => `${at}: shows ${piece.shows}, the face read is ${shown}`);
  const lean = degreesBetween(turned(quaternion, shape.normals[piece.shows]), direction);
  report.check('flat', lean <= FLAT_DEGREES, () => `${at}: the shown face is ${lean} degrees from flat`);
  const touched = touchedBy(posed, body, planes);
  report.check('supported', touched.planes.includes(0) || touched.bodies.length > 0, () => `${at}: ends in the air`);
  const final = storedPose(take, take.frames - 1, body);
  let moving = take.frames - 2;
  while (moving >= 0 && storedPose(take, moving, body).every((value, part) => value === final[part])) moving--;
  report.check('moves', moving >= 0, () => `${at}: never moves`);
  if (moving < 0) return;
  const before = storedPose(take, moving, body);
  const shift = lengthOf(minus(final.slice(0, POINT_STRIDE), before.slice(0, POINT_STRIDE)));
  const turn = degreesTurned(before.slice(POINT_STRIDE), final.slice(POINT_STRIDE));
  report.check('settles', shift <= LAST_MOVE.PER_RADIUS * radius && turn <= LAST_MOVE.DEGREES, () => `${at}: its last movement is ${shift} and ${turn} degrees`);
}

/** A cast's hits: in time order, inside the length, naming pieces and planes of this tray. */
function watchHits({ take, report, where }) {
  const end = (take.frames - 1) * take.stepMs;
  report.check('hits', take.hits.length > 0, () => `${where}: a throw with no hit`);
  take.hits.forEach((row, index) => {
    const inOrder = row.timeMs >= (index ? take.hits[index - 1].timeMs : 0) && row.timeMs <= end + LENGTH_TOLERANCE_MS;
    const namesPiece = Number.isInteger(row.body) && row.body >= 0 && row.body < take.bodies;
    const namesOther = Number.isInteger(row.other) && row.other !== row.body && row.other < take.bodies && row.other >= -MOST_TRAY_PLANES;
    const isMeasured = row.at.length === POINT_STRIDE && row.at.every(Number.isFinite) && Number.isFinite(row.strength) && row.strength >= 0;
    report.check('hits', inOrder && namesPiece && namesOther && isMeasured, () => `${where}: a bad hit ${JSON.stringify(row)}`);
  });
}

/** One seeded cast, every check. */
function watchCast(Kit, input, report) {
  const cast = Kit.cast.run(input);
  const { take, pieces } = cast;
  const where = `seed ${input.seed}, [${input.pieces}], depth ${input.tray.depth}, ${input.length}, ${input.quality}`;
  const milliseconds = (take.frames - 1) * take.stepMs;
  report.check('length', Math.abs(milliseconds - report.lengths[input.length]) <= LENGTH_TOLERANCE_MS, () => `${where}: ${milliseconds} ms, stated ${report.lengths[input.length]}`);
  const isWhole = Number.isInteger(cast.attempts) && cast.attempts >= 1 && Number.isInteger(cast.steps) && cast.steps > 0;
  const isThrown = pieces.length === take.bodies && pieces.map((piece) => piece.id).join() === expanded(input.pieces).join();
  const isSized = take.poses.length === take.frames * take.bodies * POSE_STRIDE && take.frames >= 2;
  report.check('shape', isWhole && isThrown && isSized, () => `${where}: pieces [${pieces.map((piece) => piece.id)}], ${take.frames} frames, attempts ${cast.attempts}, steps ${cast.steps}`);
  if (!isThrown || !isSized) return;
  pieces.forEach((piece) => report.check('shape', piece.solid === PIECE_FACTS[piece.id].solid && piece.size > 0, () => `${where}: a bad piece ${JSON.stringify(piece)}`));
  const still = take.poses.slice(-take.bodies * POSE_STRIDE);
  report.check('still', still.every((value, part) => Object.is(value, take.poses[take.poses.length - 2 * still.length + part])), () => `${where}: the last two frames differ`);
  const watch = { take, report, where, planes: trayPlanes(input.tray.depth), posed: pieces.map((piece) => posedSolid(Kit.solid.SHAPES[piece.solid], piece.size)) };
  watchFrames(watch);
  pieces.forEach((piece, body) => watchLanding(watch, piece, body));
  watchHits(watch);
  if (cast.attempts === 1) {
    const cost = Kit.cast.cost(input);
    report.check('cost', cost.steps === cast.steps, () => `${where}: cost said ${cost.steps} steps, run took ${cast.steps}`);
  } else if (report.retried.length < RETRIES_REPEATED) report.retried.push(input);
  pieces.forEach((piece) => report.shown.get(piece.id).push(piece.shows));
}

const castSweep = once((Kit, throws) => {
  const lists = pieceLists(Kit);
  const lengths = { full: statedMilliseconds(Kit, 'full'), quick: statedMilliseconds(Kit, 'quick') };
  const report = { ...tally(), lengths, retried: [], shown: new Map(PIECE_IDS.map((id) => [id, []])) };
  indicesUpTo(throws).forEach((index) => {
    try {
      watchCast(Kit, inputAt(lists, index), report);
      report.check('ran', true, () => '');
    } catch (error) {
      report.check('ran', false, () => `cast ${index}: ${error.message}`);
    }
  });
  return report;
});

/** The properties read from the seeded casts, each a test under its own name. */
const CAST_PROPERTIES = {
  shape: 'seeded casts: the pieces thrown, groups expanded, and a take of the stated shape',
  length: "seeded casts: the take's length is exactly the stated length",
  sound: 'seeded casts: every pose is finite with a unit quaternion',
  inside: 'seeded casts: every piece is inside the tray in every frame',
  apart: 'seeded casts: no two pieces are in each other in any frame',
  moves: 'seeded casts: every piece moves',
  still: 'seeded casts: the last two frames are identical',
  settles: 'seeded casts: every piece settles into its rest and is not snapped there',
  supported: 'seeded casts: every piece ends resting on something',
  shows: 'seeded casts: shows is the face read, up, or down for a piece read down',
  flat: `seeded casts: every shown face is within ${FLAT_DEGREES} degrees of flat`,
  hits: 'seeded casts: hits are in time, in order and name pieces and planes',
  cost: 'seeded casts: cost gives the steps a first-attempt cast takes',
};

testSource('cast');

Object.entries(CAST_PROPERTIES).forEach(([property, name]) => test('cast', name, (Kit, { throws }) => castSweep(Kit, throws).expectClean(property)));

test('cast', 'seeded casts: every face of a die comes up', (Kit, { throws }) => {
  const sixes = indicesUpTo(COVERAGE_CASTS).flatMap((index) => Kit.cast.run(castInput({ seed: seedAt(index), pieces: [...THREE_SIXES] })).pieces.map((piece) => piece.shows));
  assert.strictEqual(new Set(sixes).size, PIECE_FACTS.d6.values.length, `${sixes.length} d6 showed only faces ${[...new Set(sixes)]}`);
  castSweep(Kit, throws).shown.forEach((shown, id) => {
    const faces = PIECE_FACTS[id].values.length;
    if (shown.length >= faces * SAMPLES_PER_FACE) assert.strictEqual(new Set(shown).size, faces, `${shown.length} of ${id} never showed some face`);
  });
});

/** Fails unless two casts are the same bytes: poses, hits, pieces and the work reported. */
function assertSameCast(actual, expected, what) {
  assert.deepStrictEqual([actual.take.stepMs, actual.take.frames, actual.take.bodies], [expected.take.stepMs, expected.take.frames, expected.take.bodies], `${what}: the shape of the take`);
  assert.ok(poseBytes(actual.take).equals(poseBytes(expected.take)), `${what}: poses differ`);
  assert.ok(hitBytes(actual.take.hits).equals(hitBytes(expected.take.hits)), `${what}: hits differ`);
  assert.deepStrictEqual(actual.pieces, expected.pieces, `${what}: pieces differ`);
  assert.deepStrictEqual([actual.attempts, actual.steps], [expected.attempts, expected.steps], `${what}: attempts or steps differ`);
}

/** One input per list, the depths and modes going round, then any of the sweep that needed another attempt. */
const repeatedInputs = (Kit, throws) => [...indicesUpTo(LIST_COUNT).map((index) => inputAt(pieceLists(Kit), index)), ...castSweep(Kit, throws).retried];

test('cast', 'the same input gives the same bytes, also in a freshly loaded kit and in another order', (Kit, { throws }) => {
  const inputs = repeatedInputs(Kit, throws);
  const firstRuns = inputs.map((input) => Kit.cast.run(input));
  const fresh = load(SECTIONS.cast.selection);
  [...inputs.keys()].reverse().forEach((index) => {
    const what = `[${inputs[index].pieces}]`;
    assertSameCast(Kit.cast.run(structuredClone(inputs[index])), firstRuns[index], `${what}, again`);
    assertSameCast(fresh.cast.run(inputs[index]), firstRuns[index], `${what}, fresh kit`);
  });
});

test('cast', 'advance in slices of 1, 7 and 1000 steps gives the same bytes as run, and no more work a call than asked', (Kit, { throws }) => {
  repeatedInputs(Kit, throws).forEach((input) => {
    const whole = Kit.cast.run(input);
    SLICES.forEach((slice) => {
      const what = `[${input.pieces}] by ${slice}`;
      const job = Kit.cast.begin(input);
      let calls = 1;
      let ready = Kit.cast.advance(job, slice);
      while (!ready && calls < MOST_ADVANCE_CALLS) {
        assert.strictEqual(ready, false, `${what}: advance must answer false until ready`);
        ready = Kit.cast.advance(job, slice);
        calls++;
      }
      assert.strictEqual(ready, true, `${what}: never ready`);
      assert.ok(calls >= Math.ceil(whole.steps / slice), `${what}: ${whole.steps} steps in ${calls} calls is over the slice`);
      assertSameCast(Kit.cast.result(job), whole, what);
    });
  });
});

test('cast', 'result throws until the cast is ready, then gives it', (Kit) => {
  const job = Kit.cast.begin(castInput());
  assertRefused(() => Kit.cast.result(job), [/Kit\.cast\.result/], 'a job just begun');
  assert.strictEqual(Kit.cast.advance(job, 1), false, 'one step cannot finish a throw');
  assertRefused(() => Kit.cast.result(job), [/Kit\.cast\.result/], 'a job one step in');
  for (let call = 0; call < MOST_ADVANCE_CALLS && !Kit.cast.advance(job, SLICES[SLICES.length - 1]); call++);
  assertSameCast(Kit.cast.result(job), Kit.cast.run(castInput()), 'a ready job');
});

test('cast', 'another seed gives another throw', (Kit) => {
  const bytes = indicesUpTo(SEEDS_COMPARED).map((index) => poseBytes(Kit.cast.run(castInput({ seed: seedAt(index) })).take).toString('base64'));
  assert.strictEqual(new Set(bytes).size, SEEDS_COMPARED, 'two seeds gave the same poses');
});

test('cast', 'length and quality default to full, and the input is not written to', (Kit) => {
  const bare = { seed: SEEDS.CAST, pieces: ['d100', 'd6'], tray: { depth: 1 } };
  const given = structuredClone(bare);
  assertSameCast(Kit.cast.run(bare), Kit.cast.run({ ...bare, length: 'full', quality: 'full' }), 'the defaults');
  assert.deepStrictEqual(bare, given, 'the input was written to');
});

test('cast', 'quick is shorter than full, and low quality is less work', (Kit) => {
  assert.ok(statedMilliseconds(Kit, 'quick') < statedMilliseconds(Kit, 'full'), 'quick is not shorter');
  ['full', 'quick'].forEach((length) => {
    const measured = ['full', 'low'].map((quality) => {
      const input = castInput({ length, quality });
      return { steps: Kit.cast.cost(input).steps, frames: Kit.cast.run(input).take.frames };
    });
    const [full, low] = measured;
    assert.ok(low.steps <= full.steps && low.frames <= full.frames && low.steps + low.frames < full.steps + full.frames, `${length}: low is not cheaper: ${JSON.stringify(measured)}`);
  });
});

test('cast', 'pieceSize sets the circumradius in tray units, times the piece row', (Kit) => {
  const cast = Kit.cast.run(castInput({ pieces: [...MIXED_SIX], tray: { depth: 1, pieceSize: GIVEN_PIECE_SIZE } }));
  cast.pieces.forEach((piece) => near(piece.size, GIVEN_PIECE_SIZE * Kit.cast.PIECES[piece.id].size, GEOMETRY_TOLERANCE, `${piece.id}: size`));
});

test('cast', 'unknown keys (wanted, hidden, result, changed) are refused by name, the five known ones accepted', (Kit) => {
  const known = castInput({ tray: { depth: 1, pieceSize: GIVEN_PIECE_SIZE } });
  assert.deepStrictEqual(Object.keys(known).sort(), [...INPUT_KEYS].sort(), 'the accept case must state all five keys');
  const doors = { run: (input) => Kit.cast.run(input), begin: (input) => Kit.cast.begin(input), cost: (input) => Kit.cast.cost(input) };
  Object.entries(doors).forEach(([door, call]) => {
    assert.ok(call(known), `${door}: the five known keys were refused`);
    Object.entries(RESULT_KEYS).forEach(([key, value]) => {
      [value, undefined].forEach((held) => assertRefused(() => call({ ...known, [key]: held }), [/Kit\.cast/, new RegExp(key)], `${door}: ${key} = ${held}`));
    });
  });
  assertRefused(() => Kit.cast.begin({ ...known, tray: { ...known.tray, wanted: 4 } }), [/Kit\.cast/, /wanted/], 'a result inside the tray');
});

test('cast', 'begin refuses bad input naming the cause, beside good input at the same edge', (Kit) => {
  const { MOST_PIECES } = Kit.cast.LIMITS;
  const sixes = (count) => indicesUpTo(count).map(() => 'd6');
  const cases = [
    { changes: { seed: -1 }, accepted: { seed: 0 }, cause: /seed/i },
    { changes: { seed: SEED_RANGE }, accepted: { seed: SEED_RANGE - 1 }, cause: /seed/i },
    { changes: { seed: 1.5 }, accepted: { seed: 1 }, cause: /seed/i },
    { changes: { pieces: ['d7'] }, accepted: { pieces: ['d8'] }, cause: /d7/ },
    { changes: { pieces: sixes(MOST_PIECES + 1) }, accepted: { pieces: sixes(MOST_PIECES) }, cause: /piece/i },
    { changes: { pieces: [...sixes(MOST_PIECES - 1), 'd100'] }, accepted: { pieces: [...sixes(MOST_PIECES - 2), 'd100'] }, cause: /piece/i },
    { changes: { tray: { depth: 0 } }, accepted: { tray: { depth: 1 } }, cause: /depth/i },
    { changes: { length: 'slow' }, accepted: { length: 'full' }, cause: /length|slow/i },
    { changes: { quality: 'high' }, accepted: { quality: 'full' }, cause: /quality|high/i },
  ];
  cases.forEach(({ changes, accepted, cause }) => {
    assertRefused(() => Kit.cast.begin(castInput(changes)), [/Kit\.cast/, cause], JSON.stringify(changes).slice(0, 80));
    assert.ok(Kit.cast.begin(castInput(accepted)), `${JSON.stringify(accepted).slice(0, 80)} was refused`);
  });
});

test('cast', 'cost answers before any work, and withinBudget flips at BUDGET_PIECES', (Kit) => {
  const budget = Kit.cast.LIMITS.BUDGET_PIECES;
  assert.ok(Number.isInteger(budget) && budget >= 2 && budget < Kit.cast.LIMITS.MOST_PIECES, `BUDGET_PIECES ${budget} leaves nothing to flip under MOST_PIECES`);
  const cases = [
    { pieces: indicesUpTo(budget).map(() => 'd6'), count: budget },
    { pieces: indicesUpTo(budget + 1).map(() => 'd6'), count: budget + 1 },
    { pieces: [...indicesUpTo(budget - 2).map(() => 'd6'), 'd100'], count: budget },
    { pieces: [...indicesUpTo(budget - 1).map(() => 'd6'), 'd100'], count: budget + 1 },
  ];
  cases.forEach(({ pieces, count }) => {
    const answers = [];
    const calls = countingCalls(Kit.rigid, 'step', () => answers.push(Kit.cast.cost(castInput({ pieces }))));
    const [cost] = answers;
    assert.strictEqual(calls, 0, 'cost simulated');
    assert.deepStrictEqual([cost.pieces, cost.withinBudget], [count, count <= budget], `${count} pieces: pieces and withinBudget`);
    assert.ok(Number.isInteger(cost.steps) && cost.steps > 0, `steps ${cost.steps}`);
  });
});

test('cast', 'a cast calls no inexact Math, no chance and no clock, by any route', (Kit) => {
  const lists = pieceLists(Kit);
  const inputs = indicesUpTo(LIST_COUNT).map((index) => inputAt(lists, index));
  withInexactTrapped(() => inputs.forEach((input) => Kit.cast.run(input)));
});

test('cast', 'PIECES: the solid, values, size and face read of each', (Kit) => {
  assert.deepStrictEqual(Object.keys(Kit.cast.PIECES).sort(), [...PIECE_IDS].sort(), 'the names in PIECES');
  PIECE_IDS.forEach((id) => {
    const row = Kit.cast.PIECES[id];
    const facts = PIECE_FACTS[id];
    assert.deepStrictEqual([row.solid, row.reads], [facts.solid, facts.reads], `${id}: solid and reads`);
    assert.strictEqual(row.labels.length, Kit.solid.SHAPES[row.solid].faces.length, `${id}: one label per face`);
    assert.deepStrictEqual(ascending(row.labels), facts.values, `${id}: values`);
    assert.ok(row.size > 0 && Number.isFinite(row.size), `${id}: size ${row.size}`);
  });
});

test('cast', 'opposite faces sum to 7, 9, 9, 13 and 21, and 90 for the tens', (Kit) => {
  PIECE_IDS.filter((id) => PIECE_FACTS[id].opposite !== null).forEach((id) => {
    const { labels, solid } = Kit.cast.PIECES[id];
    const shape = Kit.solid.SHAPES[solid];
    shape.normals.forEach((normal, face) => {
      const across = faceFacing(shape, times(normal, -1));
      assert.ok(across >= 0, `${id}: face ${face} has no opposite`);
      assert.strictEqual(labels[face] + labels[across], PIECE_FACTS[id].opposite, `${id}: faces ${face} and ${across}`);
    });
  });
});

test('cast', 'the d100 group splits every value, 100 as 0 and 0', (Kit) => {
  const { pieces, split } = Kit.cast.GROUPS.d100;
  assert.deepStrictEqual([...pieces], GROUP_PIECES.d100, 'its pieces');
  assert.deepStrictEqual([...split(PERCENTILE.VALUE)], PERCENTILE.DICE, 'tens and units');
  assert.deepStrictEqual([...split(7)], [0, 7], '7');
  assert.deepStrictEqual([...split(100)], [0, 0], '100');
  for (let value = 1; value <= 100; value++) {
    const [tens, units] = split(value);
    assert.ok(PIECE_FACTS.d10tens.values.includes(tens) && PIECE_FACTS.d10.values.includes(units) && tens + units === value % 100, `${value} split to ${tens} and ${units}`);
  }
});

test('cast', 'the numbering witness accepts each piece as made and rejects its mirror and every swap', (Kit) => {
  PIECE_IDS.forEach((id) => {
    const { labels, solid } = Kit.cast.PIECES[id];
    const shape = Kit.solid.SHAPES[solid];
    const asMade = numberingOf(shape, labels);
    assert.strictEqual(numberingOf(shape, [...labels]), asMade, `${id}: as made was refused`);
    assert.notStrictEqual(numberingOf(shape, movedLabels(labels, mirrorPermutation(shape.normals))), asMade, `${id}: a mirror was accepted`);
    pairsOf(labels.length).forEach(({ first, second }) =>
      assert.notStrictEqual(numberingOf(shape, swappedLabels(labels, first, second)), asMade, `${id}: faces ${first} and ${second} swapped were accepted`)
    );
  });
});

/** A cast of one piece as if each face in turn had landed shown. */
function castsShowingEachFace(Kit, id) {
  const cast = Kit.cast.run(castInput({ pieces: [id] }));
  return PIECE_FACTS[id].values.map((_, face) => ({ ...cast, pieces: [{ ...cast.pieces[0], shows: face }] }));
}

PIECE_IDS.forEach((id) =>
  test('cast', `landing ${id}: every value on every face, by a legal numbering`, (Kit) => {
    const { labels, solid } = Kit.cast.PIECES[id];
    const asMadeLabels = [...labels];
    const shape = Kit.solid.SHAPES[solid];
    const asMade = numberingOf(shape, labels);
    const { values } = PIECE_FACTS[id];
    castsShowingEachFace(Kit, id).forEach((cast, face) =>
      values.forEach((value) => {
        const what = `face ${face}, value ${value}`;
        const landed = Kit.cast.landed(cast, [value]);
        assert.strictEqual(landed.length, 1, `${what}: one list per piece`);
        assert.strictEqual(landed[0][face], value, `${what}: the shown label`);
        assert.deepStrictEqual(ascending(landed[0]), values, `${what}: not a rearrangement of its own labels`);
        assert.strictEqual(numberingOf(shape, landed[0]), asMade, `${what}: not a numbering of that piece`);
        assert.strictEqual(cast.pieces[0].shows, face, `${what}: shows was written to`);
      })
    );
    assert.deepStrictEqual([...Kit.cast.PIECES[id].labels], asMadeLabels, 'the row of PIECES was written to');
  })
);

test('cast', 'landing a mixed throw: each piece its own value, and null for a hidden one', (Kit) => {
  const cast = Kit.cast.run(castInput({ pieces: [...MIXED_SIX, 'd100'] }));
  const wanted = [3, null, 8, 0, null, 17, ...Kit.cast.GROUPS.d100.split(PERCENTILE.VALUE)];
  const landed = Kit.cast.landed(cast, wanted);
  assert.strictEqual(landed.length, wanted.length, 'one entry per piece');
  wanted.forEach((value, body) => {
    if (value === null) assert.strictEqual(landed[body], null, `hidden piece ${body} was given labels`);
    else assert.strictEqual(landed[body][cast.pieces[body].shows], value, `piece ${body}`);
  });
  assert.deepStrictEqual([...Kit.cast.landed(cast, wanted.map(() => null))], wanted.map(() => null), 'all hidden');
});

test('cast', 'a value that is not on the piece throws, beside one that is', (Kit) => {
  PIECE_IDS.forEach((id) => {
    const cast = Kit.cast.run(castInput({ pieces: [id] }));
    const { values } = PIECE_FACTS[id];
    [values[0] - 1, values[values.length - 1] + 1, values[0] + 0.5].forEach((value) =>
      assertRefused(() => Kit.cast.landed(cast, [value]), [/Kit\.cast\.landed/, new RegExp(String(value).replace('.', '\\.'))], `${id}: ${value}`)
    );
    [values[0], values[values.length - 1]].forEach((value) => assert.ok(Kit.cast.landed(cast, [value])[0], `${id}: ${value} was refused`));
  });
});

test('cast', 'landed cannot reach the motion: the take is the same bytes, is never read, and nothing is stepped', (Kit) => {
  const input = castInput({ pieces: [...PIECE_IDS] });
  const cast = Kit.cast.run(input);
  const before = { take: structuredClone(cast.take), pieces: structuredClone(cast.pieces), attempts: cast.attempts, steps: cast.steps };
  const sealed = Object.defineProperty({ ...cast }, 'take', {
    get: () => {
      throw new Error('landed read the take');
    },
  });
  const calls = countingCalls(Kit.rigid, 'step', () => {
    PIECE_IDS.forEach((id, body) =>
      [...PIECE_FACTS[id].values, null].forEach((value) => {
        const wanted = PIECE_IDS.map((_, index) => (index === body ? value : null));
        Kit.cast.landed(cast, wanted);
        Kit.cast.landed(sealed, wanted);
      })
    );
  });
  assert.strictEqual(calls, 0, `landed called Kit.rigid.step ${calls} times`);
  assertSameCast(cast, before, 'after landing');
  assertSameCast(Kit.cast.run(input), before, 'thrown again after landing');
});

test(WITNESS_SECTION, 'the landing checks pass a cube that settled and catch a tilt, a wrong face, a snap, a float and no motion', () => {
  // A cube of half side 0.05 in the middle of a square tray, lowered a hundredth onto the floor in two frames.
  const size = 0.05;
  const resting = { position: [0.5, size, 0.5], quaternion: IDENTITY };
  const above = { position: [0.5, size + 0.01, 0.5], quaternion: IDENTITY };
  const topFace = faceFacing(SIDE_TWO_CUBE, UP);
  const watched = ({ first = above, last = resting, shows = topFace } = {}) => {
    const poses = Float32Array.from([first, last].flatMap(({ position, quaternion }) => [...position, ...quaternion]));
    const watch = { take: { poses, frames: 2, bodies: 1 }, posed: [posedSolid(SIDE_TWO_CUBE, size)], planes: trayPlanes(1), report: tally(), where: 'fixture' };
    watchFrames(watch);
    watchLanding(watch, { id: 'd6', shows }, 0);
    return watch.report;
  };
  const good = watched();
  ['sound', 'inside', 'apart', 'shows', 'flat', 'supported', 'moves', 'settles'].forEach((property) => good.expectClean(property));
  const faults = {
    flat: watched({ last: { ...resting, quaternion: aboutAxis([1, 0, 0], 2 * FLAT_DEGREES * RADIANS_PER_DEGREE) } }),
    shows: watched({ shows: topFace + 1 }),
    settles: watched({ first: { ...above, quaternion: QUARTER_ABOUT_Y } }),
    supported: watched({ first: resting, last: above }),
    moves: watched({ first: resting }),
    inside: watched({ last: { ...resting, position: [size / 2, size, 0.5] } }),
  };
  Object.entries(faults).forEach(([property, report]) => assert.throws(() => report.expectClean(property), /checks failed/, `${property} did not go red`));
});

// ---- picture: kit/solid-picture.js ---------------------------------------------------------------------------------

/** Room for double rounding in a picture of numbers worked by hand, in picture units (a few hundred at most). */
const PICTURE_TOLERANCE = 1e-9;
/** Picture units per unit of sideways offset at distance 1: a round number, so every expected point is whole. */
const PICTURE_FOCAL = 900;
/** Where the target lands in the picture, in picture units: a round pair, away from the origin so a swapped axis shows. */
const PICTURE_CENTRE = Object.freeze([400, 300]);
/** Distance of the eye from the middle of the cube in the top views: 10, so a face at height 1 is 9 away and 900 / 9 = 100. */
const PICTURE_EYE_HEIGHT = 10;
/** Half a quarter turn about y as a unit quaternion: sin 45 degrees = cos 45 degrees = sqrt(1/2). */
const QUARTER_TURN_ABOUT_Y = Object.freeze([0, Math.sqrt(0.5), 0, Math.sqrt(0.5)]);
/** A half turn about y as a unit quaternion. */
const HALF_TURN_ABOUT_Y = Object.freeze([0, 1, 0, 0]);

/** A camera straight above the origin looking down, with picture up pointing along world -z (so +x is right and +z is down). */
const topCamera = (Kit, overrides = {}) =>
  Kit.solidPicture.camera({ eye: [0, PICTURE_EYE_HEIGHT, 0], target: [0, 0, 0], up: [0, 0, -1], focal: PICTURE_FOCAL, centre: PICTURE_CENTRE, ...overrides });
/** A camera looking along -z from z = 20 at the origin, with the default up. */
const frontCamera = (Kit, overrides = {}) =>
  Kit.solidPicture.camera({ eye: [0, 0, 20], target: [0, 0, 0], focal: PICTURE_FOCAL, centre: PICTURE_CENTRE, ...overrides });
/** A cube of side 2 (corners at plus and minus 1), so every corner is a whole number. */
const sideTwoBox = (Kit) => Kit.solid.box([2, 2, 2]);
const posedAt = (solid, position, extra = {}) => ({ solid, size: 1, position, quaternion: [...IDENTITY], ...extra });
/** Twice the signed area of a picture polygon (shoelace); negative for a polygon that runs anticlockwise on a screen whose y grows downward. */
const shoelace = (points) => sumOf(points.map(([x, y], at) => x * points[(at + 1) % points.length][1] - points[(at + 1) % points.length][0] * y));
const topFaceOf = (solid) => solid.normals.findIndex((normal) => normal[1] === 1);
const CORNER_EYE = Object.freeze([PICTURE_EYE_HEIGHT, PICTURE_EYE_HEIGHT, PICTURE_EYE_HEIGHT]);

test('picture', 'a cube seen from straight above shows exactly its top face, as a square centred where it is worked out to be', (Kit) => {
  const solid = sideTwoBox(Kit);
  const drawn = Kit.solidPicture.faces(topCamera(Kit), [posedAt(solid, [0, 0, 0])], { light: UP });
  assert.strictEqual(drawn.length, 1, `faces drawn: ${drawn.map((face) => face.face)}`);
  const [top] = drawn;
  assert.strictEqual(top.face, topFaceOf(solid), 'the face drawn is the top one');
  assert.strictEqual(top.piece, 0);
  // The face is at height 1, 9 below the eye: a corner one unit off the axis is 900 / 9 = 100 off the centre.
  const worked = [[300, 200], [300, 400], [500, 400], [500, 200]];
  top.points.forEach((point, at) => nearList(point, worked[at], PICTURE_TOLERANCE, `point ${at}`));
  nearList(top.labelAt, PICTURE_CENTRE, PICTURE_TOLERANCE, 'labelAt');
  near(top.labelSize, 100, PICTURE_TOLERANCE, 'labelSize: centre to the nearest side');
  near(top.depth, 9, PICTURE_TOLERANCE, 'depth');
});

test('picture', 'labelSize is the shortest way to an edge, not the longest: a face twice as long as it is wide', (Kit) => {
  const drawn = Kit.solidPicture.faces(topCamera(Kit), [posedAt(Kit.solid.box([4, 2, 2]), [0, 0, 0])], { light: UP });
  assert.strictEqual(drawn.length, 1);
  // Half the long side is 2 x 100 = 200 and half the short side is 100.
  near(drawn[0].labelSize, 100, PICTURE_TOLERANCE, 'labelSize');
});

test('picture', 'from a corner a cube shows its three faces turned to the eye and no other, each at the distance worked out', (Kit) => {
  const solid = sideTwoBox(Kit);
  const camera = Kit.solidPicture.camera({ eye: [...CORNER_EYE], target: [0, 0, 0], focal: PICTURE_FOCAL, centre: PICTURE_CENTRE });
  const drawn = Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 0])], { light: UP });
  const wanted = [0, 1, 2].map((axis) => solid.normals.findIndex((normal) => normal[axis] === 1));
  assert.deepStrictEqual(ascending(drawn.map((face) => face.face)), ascending(wanted), 'which faces');
  // A face centre is one unit out along one axis: its distance from the eye is sqrt(9 x 9 + 10 x 10 + 10 x 10) = sqrt(281).
  drawn.forEach((face) => near(face.depth, Math.sqrt(281), PICTURE_TOLERANCE, `depth of face ${face.face}`));
});

test('picture', 'every face keeps its vertex order and every drawn face runs the same way round', (Kit) => {
  const solid = sideTwoBox(Kit);
  const camera = Kit.solidPicture.camera({ eye: [...CORNER_EYE], target: [0, 0, 0], focal: PICTURE_FOCAL, centre: PICTURE_CENTRE });
  const drawn = Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 0])], { light: UP });
  drawn.forEach((face) => {
    const corners = solid.faces[face.face].map((vertex) => Kit.solidPicture.point(camera, solid.vertices[vertex]));
    face.points.forEach((point, at) => nearList(point, corners[at].slice(0, 2), PICTURE_TOLERANCE, `face ${face.face} point ${at}`));
    // Counter-clockwise from outside is clockwise-negative once y grows downward, whichever way the cube is seen.
    assert.ok(shoelace(face.points) < 0, `face ${face.face} runs the wrong way round: ${shoelace(face.points)}`);
  });
  const top = Kit.solidPicture.faces(topCamera(Kit), [posedAt(solid, [0, 0, 0])], { light: UP })[0];
  near(shoelace(top.points), -2 * 200 * 200, PICTURE_TOLERANCE, 'twice the area of the 200 x 200 square, negative');
});

test('picture', 'pieces come out far to near whatever order they were given in, and a tie keeps the given order', (Kit) => {
  const solid = sideTwoBox(Kit);
  const pieceOrder = (positions) => {
    const drawn = Kit.solidPicture.faces(frontCamera(Kit), positions.map((position) => posedAt(solid, position)), { light: UP });
    return drawn.map((face) => face.piece).filter((piece, at, all) => at === 0 || piece !== all[at - 1]);
  };
  // Distances from the eye at z = 20: 20, 12, 28 and sqrt(25 + 144) = 13. Given near to far in the first, far to near in the last.
  assert.deepStrictEqual(pieceOrder([[0, 0, 8], [5, 0, 8], [0, 0, 0], [0, 0, -8]]), [3, 2, 1, 0], 'given near to far');
  assert.deepStrictEqual(pieceOrder([[0, 0, 0], [0, 0, 8], [0, 0, -8], [5, 0, 8]]), [2, 0, 3, 1], 'given in a mixed order');
  assert.deepStrictEqual(pieceOrder([[3, 0, 0], [-3, 0, 0]]), [0, 1], 'a tie');
});

test('picture', 'a face with any point behind the eye is left out, and the same face drawn once it is in front', (Kit) => {
  const solid = sideTwoBox(Kit);
  const camera = Kit.solidPicture.camera({ eye: [0, 3, 0], target: [0, 3, -10], focal: PICTURE_FOCAL, centre: PICTURE_CENTRE });
  // The top face is turned to the eye in both; in the first it spans z from -1.5 to 0.5, so two corners are level with or behind the eye.
  const across = Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, -0.5])], { light: UP });
  assert.strictEqual(across.length, 0, `drawn: ${across.map((face) => face.face)}`);
  const ahead = Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, -5])], { light: UP });
  assert.ok(ahead.some((face) => face.face === topFaceOf(solid)), 'the top face is drawn when wholly ahead');
  const behind = Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 30])], { light: UP });
  assert.strictEqual(behind.length, 0, 'a piece wholly behind the eye draws nothing and does not throw');
  assert.strictEqual(Kit.solidPicture.point(camera, [0, 3, 5]), null, 'point behind the eye');
});

test('picture', 'shade is 1 facing the light, 0 facing away, and the cosine between', (Kit) => {
  const solid = sideTwoBox(Kit);
  const camera = Kit.solidPicture.camera({ eye: [...CORNER_EYE], target: [0, 0, 0], focal: PICTURE_FOCAL, centre: PICTURE_CENTRE });
  const shadeOf = (light) => Object.fromEntries(Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 0])], { light }).map((face) => [face.face, face.shade]));
  const [facingX, facingY, facingZ] = [0, 1, 2].map((axis) => solid.normals.findIndex((normal) => normal[axis] === 1));
  const slanted = shadeOf([0.6, 0.8, 0]);
  near(slanted[facingX], 0.6, PICTURE_TOLERANCE, 'x face');
  near(slanted[facingY], 0.8, PICTURE_TOLERANCE, 'y face');
  assert.strictEqual(slanted[facingZ], 0, 'a face edge-on to the light');
  assert.strictEqual(shadeOf(UP)[facingY], 1, 'facing the light');
  assert.strictEqual(shadeOf(DOWN)[facingY], 0, 'facing away from the light');
});

test('picture', 'labels pass through by face index, untouched, and a missing or null label is null', (Kit) => {
  const solid = sideTwoBox(Kit);
  const camera = Kit.solidPicture.camera({ eye: [...CORNER_EYE], target: [0, 0, 0], focal: PICTURE_FOCAL, centre: PICTURE_CENTRE });
  const marked = { text: 'six' };
  const labels = ['a', 'b', 'c', marked, 'e', null];
  const drawn = Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 0], { labels })], { light: UP });
  assert.strictEqual(drawn.length, 3);
  drawn.forEach((face) => assert.strictEqual(face.label, labels[face.face] === undefined ? null : labels[face.face], `face ${face.face}`));
  assert.ok(drawn.some((face) => face.label === marked), 'the object itself is passed, not a copy');
  Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 0])], { light: UP }).forEach((face) => assert.strictEqual(face.label, null, 'no labels given'));
  Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 0], { labels: [] })], { light: UP }).forEach((face) => assert.strictEqual(face.label, null, 'labels too short'));
});

test('picture', 'labelAlong is a unit direction that follows the first edge as the face turns in the picture', (Kit) => {
  const solid = sideTwoBox(Kit);
  const alongAfter = (quaternion) => {
    const [top] = Kit.solidPicture.faces(topCamera(Kit), [posedAt(solid, [0, 0, 0], { quaternion: [...quaternion] })], { light: UP });
    const [first, second] = top.points;
    const edge = [second[0] - first[0], second[1] - first[1]];
    const edgeLength = Math.sqrt(edge[0] * edge[0] + edge[1] * edge[1]);
    nearList(top.labelAlong, edge.map((part) => part / edgeLength), PICTURE_TOLERANCE, 'labelAlong against the first edge');
    near(Math.sqrt(top.labelAlong[0] ** 2 + top.labelAlong[1] ** 2), 1, PICTURE_TOLERANCE, 'unit length');
    return top.labelAlong;
  };
  nearList(alongAfter(IDENTITY), [0, 1], PICTURE_TOLERANCE, 'as made: the first edge runs down the picture');
  nearList(alongAfter(HALF_TURN_ABOUT_Y), [0, -1], PICTURE_TOLERANCE, 'a half turn reverses it');
  const quarter = alongAfter(QUARTER_TURN_ABOUT_Y);
  near(Math.abs(quarter[0]), 1, PICTURE_TOLERANCE, 'a quarter turn lays it along the picture x axis');
  near(quarter[1], 0, PICTURE_TOLERANCE, 'and not at all along y');
});

test('picture', 'the shadow of a cube resting on the floor is its base square, and one turned on its edge is a wider rectangle', (Kit) => {
  const solid = sideTwoBox(Kit);
  const camera = topCamera(Kit);
  const sortedOutline = (outline) => [...outline].sort((first, second) => first[0] - second[0] || first[1] - second[1]);
  const assertOutline = (outline, worked, what) => {
    assert.strictEqual(outline.length, worked.length, `${what}: ${outline.length} points, worked out ${worked.length}`);
    sortedOutline(outline).forEach((point, at) => nearList(point, worked[at], PICTURE_TOLERANCE, `${what} point ${at}`));
  };
  // The base is the square at the floor, 10 below the eye: a corner is 900 / 10 = 90 off the centre.
  const base = [[310, 210], [310, 390], [490, 210], [490, 390]];
  assertOutline(Kit.solidPicture.shadow(camera, posedAt(solid, [0, 1, 0]), { floorY: 0 }), base, 'resting');
  assertOutline(Kit.solidPicture.shadow(camera, posedAt(solid, [0, 6, 0]), { floorY: 0 }), base, 'held higher: the shadow falls straight down and is the same');
  // Turned 45 degrees about z, the corners fall at x = 0 or plus and minus sqrt(2) and z = plus and minus 1: a 2 sqrt(2) by 2 rectangle.
  const eighthTurnAboutZ = [0, 0, Math.sqrt((1 - Math.sqrt(0.5)) / 2), Math.sqrt((1 + Math.sqrt(0.5)) / 2)];
  const reach = 90 * Math.sqrt(2);
  const turned = Kit.solidPicture.shadow(camera, posedAt(solid, [0, 1, 0], { quaternion: eighthTurnAboutZ }), { floorY: 0 });
  assertOutline(turned, [[400 - reach, 210], [400 - reach, 390], [400 + reach, 210], [400 + reach, 390]], 'on its edge');
});

test('picture', 'point of the target is the picture centre at the distance of the target, and an offset moves it by focal over depth', (Kit) => {
  const camera = Kit.solidPicture.camera({ eye: [3, 4, 5], target: [0, 0, 0], focal: PICTURE_FOCAL, centre: PICTURE_CENTRE });
  nearList(Kit.solidPicture.point(camera, [0, 0, 0]), [...PICTURE_CENTRE, Math.sqrt(50)], PICTURE_TOLERANCE, 'the target');
  const level = frontCamera(Kit, { eye: [0, 0, 10] });
  nearList(Kit.solidPicture.point(level, [1, 0, 0]), [PICTURE_CENTRE[0] + PICTURE_FOCAL / 10, PICTURE_CENTRE[1], 10], PICTURE_TOLERANCE, 'one to the right');
  nearList(Kit.solidPicture.point(level, [0, 1, 0]), [PICTURE_CENTRE[0], PICTURE_CENTRE[1] - PICTURE_FOCAL / 10, 10], PICTURE_TOLERANCE, 'one up is a smaller picture y');
});

test('picture', 'the same input gives the same output, and neither the pieces nor the camera are written to', (Kit) => {
  const solid = sideTwoBox(Kit);
  const camera = Kit.solidPicture.camera({ eye: [...CORNER_EYE], target: [0, 0, 0], focal: PICTURE_FOCAL, centre: PICTURE_CENTRE });
  const pieces = [posedAt(solid, [0, 0, 0], { labels: [1, 2, 3, 4, 5, 6] }), posedAt(solid, [3, 0, -2], { quaternion: [...QUARTER_TURN_ABOUT_Y] })];
  const before = structuredClone({ pieces, camera });
  const first = Kit.solidPicture.faces(camera, pieces, { light: [0.6, 0.8, 0] });
  const second = Kit.solidPicture.faces(camera, pieces, { light: [0.6, 0.8, 0] });
  assert.deepStrictEqual(JSON.stringify(second), JSON.stringify(first), 'the same input');
  assert.deepStrictEqual(structuredClone({ pieces, camera }), before, 'the input was written to');
  assert.ok(isDeepFrozen(camera), 'the camera is frozen all the way down');
});

test('picture', 'bad cameras, pieces and options are refused by function, cause and fix, beside good ones that are accepted', (Kit) => {
  const good = { eye: [0, 0, 5], target: [0, 0, 0], focal: PICTURE_FOCAL, centre: [...PICTURE_CENTRE] };
  assert.ok(Kit.solidPicture.camera(good), 'a good camera was refused');
  const refusals = [
    ['eye at the target', { eye: [0, 0, 0] }, /eye.*target/],
    ['up along the view', { up: [0, 0, 1] }, /up/],
    ['a zero up', { up: [0, 0, 0] }, /up/],
    ['no focal length', { focal: undefined }, /focal/],
    ['a zero focal length', { focal: 0 }, /focal/],
    ['a negative focal length', { focal: -1 }, /focal/],
    ['a focal length that is not a number', { focal: NaN }, /focal/],
    ['an eye of two numbers', { eye: [0, 5] }, /eye/],
    ['a target with a string in it', { target: [0, 'x', 0] }, /target/],
    ['no centre', { centre: undefined }, /centre/],
    ['an option nobody knows', { zoom: 2 }, /zoom/],
  ];
  refusals.forEach(([what, change, cause]) => assertRefused(() => Kit.solidPicture.camera({ ...good, ...change }), [/Kit\.solidPicture\.camera/, cause], what));
  assertRefused(() => Kit.solidPicture.camera(null), [/Kit\.solidPicture\.camera/], 'no options at all');
  const camera = Kit.solidPicture.camera(good);
  const solid = sideTwoBox(Kit);
  assertRefused(() => Kit.solidPicture.faces(camera, [{ size: 1, position: [0, 0, 0], quaternion: [0, 0, 0, 1] }], { light: UP }), [/Kit\.solidPicture\.faces/, /solid/], 'a piece with no solid');
  assertRefused(() => Kit.solidPicture.faces({ ...good }, [posedAt(solid, [0, 0, 0])], { light: UP }), [/Kit\.solidPicture\.faces/, /camera/], 'a camera not made by camera()');
  assertRefused(() => Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 0])], { light: [0, 2, 0] }), [/Kit\.solidPicture\.faces/, /light/], 'a light that is not a unit direction');
  assertRefused(() => Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 0])], { lights: UP }), [/Kit\.solidPicture\.faces/, /lights/], 'an option nobody knows');
  assertRefused(() => Kit.solidPicture.shadow(camera, posedAt(solid, [0, 0, 0]), { floorY: 'low' }), [/Kit\.solidPicture\.shadow/, /floorY/], 'a floor that is not a number');
  assert.ok(Kit.solidPicture.faces(camera, [posedAt(solid, [0, 0, 0])], { light: UP }), 'a good call was refused');
});

// ---- runner --------------------------------------------------------------------------------------------------------

/** Exit code for a bad flag, distinct from a failing test. */
const EXIT_BAD_FLAG = 2;
/** Most characters of a failure's reason that are printed, so a test stays one line that can be read. */
const LONGEST_REASON = 600;
const USAGE = `usage: node tools/test-rigid.js [--only ${Object.keys(SECTIONS).join(',')}] [--throws N]`;

/**
 * Reads the flags.
 * @param {string[]} words
 * @returns {{only: string[], throws: number}}
 * @throws naming the flag and the fix
 */
function readFlags(words) {
  const options = { only: Object.keys(SECTIONS), throws: DEFAULT_THROWS };
  for (let at = 0; at < words.length; at += 2) {
    const flag = words[at];
    const value = words[at + 1];
    if (flag !== '--only' && flag !== '--throws') throw new Error(`unknown flag "${flag}"; ${USAGE}`);
    if (value === undefined) throw new Error(`${flag} needs a value; ${USAGE}`);
    if (flag === '--only') {
      options.only = value.split(',');
      const unknown = options.only.find((name) => !Object.hasOwn(SECTIONS, name));
      if (unknown !== undefined) throw new Error(`--only names no section "${unknown}"; ${USAGE}`);
    } else {
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) throw new Error(`--throws needs a whole number of 1 or more, got "${value}"; ${USAGE}`);
      options.throws = Number(value);
    }
  }
  return options;
}

/**
 * Loads one section's selection.
 * @returns {{Kit: ?Object, reason: ?string}} the reason names each missing Kit name
 */
function loadSection({ selection, files }) {
  const absent = files.filter((name) => !fs.existsSync(path.join(DEFAULT_KIT_DIRECTORY, `${name}.js`)));
  if (absent.length) return { Kit: null, reason: `missing ${absent.map((name) => `Kit.${KIT_NAME_OF[name] || name}`).join(', ')}: no ${absent.map((name) => `kit/${name}.js`).join(', ')}` };
  try {
    const Kit = load(selection);
    const undefinedNames = files.filter((name) => selection.includes(name) && !Kit[KIT_NAME_OF[name] || name]).map((name) => KIT_NAME_OF[name] || name);
    if (undefinedNames.length) return { Kit: null, reason: `missing ${undefinedNames.map((name) => `Kit.${name}`).join(', ')}: the file is there and does not define it` };
    return { Kit, reason: null };
  } catch (error) {
    return { Kit: null, reason: `cannot load ${files.map((name) => `Kit.${name}`).join(', ')}: ${error.message}` };
  }
}

/** Runs the selected tests, prints a line for each and the count, and returns how many failed. */
function runTests(options) {
  const selected = [WITNESS_SECTION, ...Object.keys(SECTIONS).filter((name) => options.only.includes(name))];
  let failed = 0;
  let run = 0;
  selected.forEach((section) => {
    const { Kit, reason } = section === WITNESS_SECTION ? { Kit: null, reason: null } : loadSection(SECTIONS[section]);
    tests
      .filter((entry) => entry.section === section)
      .forEach(({ name, body }) => {
        let failure = reason;
        try {
          if (!failure) body(Kit, options);
        } catch (error) {
          failure = String((error && error.message) || error).replace(/\s+/g, ' ').slice(0, LONGEST_REASON);
        }
        run++;
        if (failure) failed++;
        console.log(failure ? `FAIL  [${section}] ${name}: ${failure}` : `ok    [${section}] ${name}`);
      });
  });
  console.log(`${run - failed} passed, ${failed} failed`);
  return failed;
}

/** The whole command. @returns {number} the exit code */
function main() {
  let options;
  try {
    options = readFlags(process.argv.slice(2));
  } catch (error) {
    console.error(`test-rigid: ${error.message}`);
    return EXIT_BAD_FLAG;
  }
  return runTests(options) ? 1 : 0;
}

process.exitCode = main();
