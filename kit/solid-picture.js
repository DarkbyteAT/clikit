/**
 * Kit solid picture: posed convex solids (dice, tiles, coins, blocks) as a plain list of filled polygons to paint, back
 * to front, so any page can draw them on a canvas, an SVG or styled elements with no 3D library at all.
 *
 * Owns:  `Kit.solidPicture.camera` (a pinhole camera), `point` (one world point in the picture), `faces` (the visible
 *        faces of posed solids, far to near, each with its shade and where its label goes) and `shadow` (the outline
 *        of a piece's shadow straight down on a floor).
 * Does not own: painting, colour, fonts or text, the canvas or the DOM, motion (Kit.rigid, Kit.take), what is written
 *        on a face (labels are passed through untouched), or any rule of a game. Order is by piece, not by face:
 *        solids that overlap in the picture can be painted wrongly, as with any painter's algorithm.
 *
 * Pure (no DOM, THREE or CANNON): runs in node, a worker or a page. Uses only + - * / and Math.sqrt, so its bytes are
 * the same in every JavaScript engine.
 *
 * Conventions: right-handed, +Y up; vectors are [x, y, z]; quaternions are [x, y, z, w] and unit length. Picture
 * y grows downward.
 *
 * @layer models
 * @needs core solid
 */
(() => {
  /** Numbers in a world vector [x, y, z]. */
  const VECTOR_SIZE = 3;
  /** Where a camera's up points when the caller gives none: world +y. */
  const DEFAULT_UP = Object.freeze([0, 1, 0]);
  /** The light when none is given: straight down on the pieces from above (a unit direction towards the light). */
  const DEFAULT_LIGHT = Object.freeze([0, 1, 0]);
  /** The floor's height when none is given: world y = 0, the usual floor of a tray. */
  const DEFAULT_FLOOR_Y = 0;
  /** How far from length 1 a light direction may be: double rounding in a vector written by hand, not a different size. */
  const UNIT_TOLERANCE = 1e-6;
  /** Least sine of the angle between a camera's up and its view direction: below this the sideways axis is noise. */
  const LEAST_UP_SINE = 1e-9;
  /** Cross products of this size (as a share of the piece's size squared) are collinear for the shadow hull: above rounding noise. */
  const COLLINEAR_SHARE = 1e-9;
  /** Picture-plane fallback for a face edge of no length, which has no direction: along the picture's x axis. */
  const FALLBACK_ALONG = Object.freeze([1, 0]);
  const CAMERA_KEYS = Object.freeze(['eye', 'target', 'up', 'focal', 'centre']);
  const FACES_KEYS = Object.freeze(['light']);
  const SHADOW_KEYS = Object.freeze(['floorY']);

  /** Cameras made by `camera`, so a lookalike object with no worked-out basis is refused by name. */
  const madeCameras = new WeakSet();
  const { turn } = Kit.solid;

  const subtract = (first, second) => [first[0] - second[0], first[1] - second[1], first[2] - second[2]];
  const dot = (first, second) => first[0] * second[0] + first[1] * second[1] + first[2] * second[2];
  const cross = (first, second) => [first[1] * second[2] - first[2] * second[1], first[2] * second[0] - first[0] * second[2], first[0] * second[1] - first[1] * second[0]];
  const lengthOf = (vector) => Math.sqrt(dot(vector, vector));
  const scaled = (vector, factor) => [vector[0] * factor, vector[1] * factor, vector[2] * factor];
  /** Length of a 2D vector: sqrt only, as Math.hypot's last bits differ between engines. */
  const lengthOf2 = (x, y) => Math.sqrt(x * x + y * y);
  const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
  const isNumberList = (value, count) => Array.isArray(value) && value.length === count && value.every(isNumber);

  /** Throws unless `value` is a list of `count` finite numbers. */
  function requireNumbers(where, what, value, count) {
    if (!isNumberList(value, count)) throw new Error(`${where}: ${what} must be ${count} finite numbers, got ${JSON.stringify(value)}; give it as an array such as [${Array(count).fill(0)}]`);
  }

  /** Throws for any key of `options` that is not in `allowed`, naming it. */
  function refuseUnknownKeys(where, options, allowed) {
    const unknown = Object.keys(options).find((key) => !allowed.includes(key));
    if (unknown !== undefined) throw new Error(`${where}: unknown option "${unknown}"; the options are ${allowed.join(', ')}`);
  }

  /** Throws unless `value` came from `camera`. */
  function requireCamera(where, value) {
    if (!madeCameras.has(value)) throw new Error(`${where}: the camera was not made by Kit.solidPicture.camera; make one with Kit.solidPicture.camera({ eye, target, focal, centre })`);
  }

  /** Throws unless `piece` has a solid with vertices, faces and normals and a finite size, position and quaternion. */
  function requirePiece(where, piece, at) {
    const solid = piece && piece.solid;
    if (!solid || !Array.isArray(solid.vertices) || !Array.isArray(solid.faces) || !Array.isArray(solid.normals)) {
      throw new Error(`${where}: piece ${at} has no solid; give { solid: Kit.solid.SHAPES.cube, size, position, quaternion }`);
    }
    if (!isNumber(piece.size) || piece.size <= 0) throw new Error(`${where}: piece ${at} has size ${piece.size}; give a number above 0`);
    requireNumbers(where, `piece ${at} position`, piece.position, VECTOR_SIZE);
    requireNumbers(where, `piece ${at} quaternion`, piece.quaternion, 4);
  }

  /**
   * @typedef {Object} Camera  a pinhole camera, frozen, with its basis worked out once
   * @property {number[]} eye [x, y, z]
   * @property {number[]} target [x, y, z]
   * @property {number[]} up the up given, [0, 1, 0] when none
   * @property {number} focal  picture units per unit of sideways offset at distance 1 (larger is a longer lens)
   * @property {number[]} centre [x, y] where the target lands in the picture (picture y grows downward)
   * @property {number[]} forward  unit vector from the eye towards the target
   * @property {number[]} right  unit vector to the right in the picture
   * @property {number[]} upward  unit vector up in the picture
   */

  /**
   * A validated, frozen pinhole camera.
   * @param {{eye: number[], target: number[], up?: number[], focal: number, centre: number[]}} options
   * @returns {Camera}
   * @throws naming this function, the cause and the fix: eye at the target, up along the view, focal not above 0
   * @complexity O(1)
   * @example Kit.solidPicture.camera({ eye: [0, 8, 6], target: [0, 0, 0], focal: 900, centre: [400, 300] })
   */
  function camera(options) {
    const where = 'Kit.solidPicture.camera';
    if (!options || typeof options !== 'object') throw new Error(`${where}: needs an options object; give { eye, target, focal, centre }`);
    refuseUnknownKeys(where, options, CAMERA_KEYS);
    const { eye, target, up = DEFAULT_UP, focal, centre } = options;
    requireNumbers(where, 'eye', eye, VECTOR_SIZE);
    requireNumbers(where, 'target', target, VECTOR_SIZE);
    requireNumbers(where, 'up', up, VECTOR_SIZE);
    requireNumbers(where, 'centre', centre, 2);
    if (!isNumber(focal) || focal <= 0) throw new Error(`${where}: focal is ${focal}; give a number above 0 (900 is a normal lens for a picture 800 wide)`);
    const distance = lengthOf(subtract(target, eye));
    if (!(distance > 0)) throw new Error(`${where}: the eye is at the target, so there is no view direction; move the eye away from the target`);
    const forward = scaled(subtract(target, eye), 1 / distance);
    const sideways = cross(forward, up);
    if (!(lengthOf(sideways) > LEAST_UP_SINE * lengthOf(up)))
      throw new Error(`${where}: up ${JSON.stringify(up)} is zero or along the view direction, so sideways is undefined; give an up that points across the view, such as [0, 1, 0]`);
    const right = scaled(sideways, 1 / lengthOf(sideways));
    const upward = cross(right, forward);
    const made = { eye: [...eye], target: [...target], up: [...up], focal, centre: [...centre], forward, right, upward };
    Object.values(made).forEach((value) => Array.isArray(value) && Object.freeze(value));
    madeCameras.add(made);
    return Object.freeze(made);
  }

  /** The picture point and depth of a world point already known to be in front of the eye, or null behind it. */
  function project(view, world) {
    const offset = subtract(world, view.eye);
    const depth = dot(offset, view.forward);
    if (!(depth > 0)) return null;
    const scale = view.focal / depth;
    return [view.centre[0] + dot(offset, view.right) * scale, view.centre[1] - dot(offset, view.upward) * scale, depth];
  }

  /**
   * One world point in the picture, for floors, walls and shadows drawn by the caller.
   * @param {Camera} view from `camera`
   * @param {number[]} world [x, y, z]
   * @returns {?number[]} [x, y, depth], depth being the distance along the view direction; null when the point is not in front of the eye
   * @complexity O(1)
   */
  function point(view, world) {
    requireCamera('Kit.solidPicture.point', view);
    requireNumbers('Kit.solidPicture.point', 'the point', world, VECTOR_SIZE);
    return project(view, world);
  }

  /** The solid's vertices turned, scaled and moved into the world. */
  function worldVertices(piece) {
    const { solid, size, position, quaternion } = piece;
    return solid.vertices.map((vertex) => {
      const turned = turn(quaternion, vertex);
      return [position[0] + turned[0] * size, position[1] + turned[1] * size, position[2] + turned[2] * size];
    });
  }

  /** Mean of some world points: the centre of a face, which is level with its plane because the face is flat. */
  function meanOf(points) {
    const sum = points.reduce((total, next) => [total[0] + next[0], total[1] + next[1], total[2] + next[2]], [0, 0, 0]);
    return scaled(sum, 1 / points.length);
  }

  /** Length of the shortest line from a picture point to any side of a closed picture polygon. */
  function distanceToSides(at, points) {
    let nearest = Infinity;
    for (let index = 0; index < points.length; index++) {
      const start = points[index];
      const end = points[(index + 1) % points.length];
      const side = [end[0] - start[0], end[1] - start[1]];
      const sideLengthSquared = side[0] * side[0] + side[1] * side[1];
      const along = sideLengthSquared > 0 ? ((at[0] - start[0]) * side[0] + (at[1] - start[1]) * side[1]) / sideLengthSquared : 0;
      const share = Math.min(1, Math.max(0, along));
      nearest = Math.min(nearest, lengthOf2(at[0] - start[0] - side[0] * share, at[1] - start[1] - side[1] * share));
    }
    return nearest;
  }

  /** Unit picture direction from the first point of a face to its second. */
  function firstEdgeDirection(points) {
    const edge = [points[1][0] - points[0][0], points[1][1] - points[0][1]];
    const edgeLength = lengthOf2(edge[0], edge[1]);
    return edgeLength > 0 ? [edge[0] / edgeLength, edge[1] / edgeLength] : [...FALLBACK_ALONG];
  }

  /** Appends the faces of one piece that turn towards the eye and lie wholly in front of it, in the solid's face order. */
  function addFacesOf(view, piece, pieceIndex, light, drawn) {
    const { solid, quaternion, labels } = piece;
    const world = worldVertices(piece);
    const projected = world.map((vertex) => project(view, vertex));
    solid.faces.forEach((vertexIndices, face) => {
      if (vertexIndices.some((vertex) => projected[vertex] === null)) return;
      const centre = meanOf(vertexIndices.map((vertex) => world[vertex]));
      const normal = turn(quaternion, solid.normals[face]);
      const towardsEye = subtract(view.eye, centre);
      if (dot(normal, towardsEye) <= 0) return;
      const points = vertexIndices.map((vertex) => [projected[vertex][0], projected[vertex][1]]);
      const labelAt = project(view, centre);
      drawn.push({
        piece: pieceIndex,
        face,
        points,
        shade: Math.max(0, dot(normal, light)),
        label: labels && labels[face] !== undefined ? labels[face] : null,
        labelAt: [labelAt[0], labelAt[1]],
        labelAlong: firstEdgeDirection(points),
        labelSize: distanceToSides(labelAt, points),
        depth: lengthOf(towardsEye),
      });
    });
  }

  /**
   * @typedef {Object} FacePicture  one visible face, ready to paint
   * @property {number} piece  index into the pieces given
   * @property {number} face  face index of its solid
   * @property {number[][]} points  [x, y] picture points, in the face's vertex order (all drawn faces run the same way round)
   * @property {number} shade  0 (facing away from the light) to 1 (facing it)
   * @property {*} label  the caller's label for that face, or null
   * @property {number[]} labelAt  [x, y] the face centre in the picture
   * @property {number[]} labelAlong  [x, y] unit picture direction of the face's first edge, to turn text with the face
   * @property {number} labelSize  picture length of the shortest line from the face centre to an edge (how big text may be)
   * @property {number} depth  distance of the face centre from the eye
   */

  /**
   * The faces to paint: only those turned towards the eye and wholly in front of it, pieces far to near.
   * @param {Camera} view from `camera`
   * @param {{solid: Object, size: number, position: number[], quaternion: number[], labels?: Array}[]} pieces
   *        posed convex solids (Kit.solid data); size is world units per solid unit; labels run by face index
   * @param {{light?: number[]}} [options] light: a unit direction towards the light, [0, 1, 0] when none
   * @returns {FacePicture[]} piece by piece, farthest piece (by its centre's distance from the eye) first, a tie in the given order
   * @throws naming this function, the cause and the fix: a piece with no solid, a bad pose, a light that is not unit length
   * @complexity O(F) in the faces drawn (their vertices projected once each) plus O(P log P) to sort the P pieces
   * @example Kit.solidPicture.faces(view, [{ solid: Kit.solid.SHAPES.cube, size: 1, position: [0, 1, 0], quaternion: [0, 0, 0, 1] }], { light: [0, 1, 0] })
   */
  function faces(view, pieces, options = {}) {
    const where = 'Kit.solidPicture.faces';
    requireCamera(where, view);
    if (!Array.isArray(pieces)) throw new Error(`${where}: pieces must be an array of posed solids, got ${typeof pieces}`);
    refuseUnknownKeys(where, options, FACES_KEYS);
    const { light = DEFAULT_LIGHT } = options;
    requireNumbers(where, 'light', light, VECTOR_SIZE);
    if (Math.abs(lengthOf(light) - 1) > UNIT_TOLERANCE) throw new Error(`${where}: light ${JSON.stringify(light)} is not a unit direction; divide it by its length`);
    pieces.forEach((piece, at) => requirePiece(where, piece, at));
    const distances = pieces.map((piece) => lengthOf(subtract(piece.position, view.eye)));
    const farToNear = pieces.map((_, at) => at).sort((first, second) => distances[second] - distances[first] || first - second);
    const drawn = [];
    farToNear.forEach((at) => addFacesOf(view, pieces[at], at, light, drawn));
    return drawn;
  }

  /** Twice the signed area of the triangle a, b, c in the floor plane: positive when c is left of a to b. */
  const turnOf = (first, second, third) => (second[0] - first[0]) * (third[1] - first[1]) - (second[1] - first[1]) * (third[0] - first[0]);

  /** Convex hull of 2D points (monotone chain), anticlockwise, dropping points on its sides. */
  function hullOf(points, collinearLimit) {
    const sorted = [...points].sort((first, second) => first[0] - second[0] || first[1] - second[1]);
    const chain = (ordered) => {
      const kept = [];
      ordered.forEach((next) => {
        while (kept.length >= 2 && turnOf(kept[kept.length - 2], kept[kept.length - 1], next) <= collinearLimit) kept.pop();
        kept.push(next);
      });
      kept.pop();
      return kept;
    };
    return [...chain(sorted), ...chain([...sorted].reverse())];
  }

  /**
   * The outline of a piece's shadow straight down onto a flat floor: the hull of its dropped vertices.
   * @param {Camera} view from `camera`
   * @param {{solid: Object, size: number, position: number[], quaternion: number[]}} piece a posed solid
   * @param {{floorY?: number}} [options] floorY: world height of the floor, 0 when none
   * @returns {number[][]} [x, y] picture points round the outline; corners behind the eye are left out
   * @throws naming this function, the cause and the fix
   * @complexity O(V log V) in the solid's vertices
   * @example Kit.solidPicture.shadow(view, piece, { floorY: 0 })
   */
  function shadow(view, piece, options = {}) {
    const where = 'Kit.solidPicture.shadow';
    requireCamera(where, view);
    refuseUnknownKeys(where, options, SHADOW_KEYS);
    const { floorY = DEFAULT_FLOOR_Y } = options;
    if (!isNumber(floorY)) throw new Error(`${where}: floorY is ${JSON.stringify(floorY)}; give the floor's world height as a number`);
    requirePiece(where, piece, 0);
    const dropped = worldVertices(piece).map((vertex) => [vertex[0], vertex[2]]);
    const outline = hullOf(dropped, COLLINEAR_SHARE * piece.size * piece.size);
    return outline
      .map(([x, z]) => project(view, [x, floorY, z]))
      .filter((projected) => projected !== null)
      .map((projected) => [projected[0], projected[1]]);
  }

  Kit.solidPicture = { camera, point, faces, shadow };
})();
