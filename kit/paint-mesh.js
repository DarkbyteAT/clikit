/**
 * Kit paint-mesh: a painted book as something a renderer can draw.
 *
 * Owns:  Kit.paint.geometry (a book's arrays as a THREE.BufferGeometry ready to dress with `{ stamps: true }`),
 *        Kit.paint.livery (a lit solid painted by paint rules, for `{ vertexPaint: true }`) and Kit.paint.shadows
 *        (instanced painted contact shadows in a look view).
 * Does not own: the book, its tones or its lettering (Kit.paint in paint.js), the layout of its arrays
 *        (`Kit.paint.STRIDE`, read here), or the look that draws the mesh (kit/look-toon.js `LookPart.stamps`).
 *
 * Needs THREE when called, so it is kept apart from paint.js, which runs without a browser.
 *
 * @layer presentation
 * @needs core paint
 */
(() => {
  // The book's own layout, so the attributes built here cannot disagree with the arrays they are built from.
  const { position: POSITION, paint: PAINT } = Kit.paint.STRIDE;
  /** A contact shadow's defaults: sides of its disc, its core's share of the radius, and its height above the ground (metres, over painted lines). */
  const SHADOW = Object.freeze({ sides: 12, core: 0.62, layer: 0.024 });

  /**
   * A book as a geometry for the look's stamp path: positions, a normal (paint is never lit, but the look wants
   * one), `stampPaint` and `stampCentre`.
   * @param {ReturnType<typeof Kit.paint.book>} painted
   * @returns {THREE.BufferGeometry} dress its mesh with `{ stamps: true, blockRow, inkGroup: 0 }`
   * @complexity O(vertices)
   */
  const geometry = (painted) => {
    const { positions, paints } = painted.arrays();
    const count = positions.length / POSITION;
    const made = new THREE.BufferGeometry();
    made.setAttribute('position', new THREE.Float32BufferAttribute(positions, POSITION));
    made.setAttribute('normal', new THREE.Float32BufferAttribute(Float32Array.from({ length: count * POSITION }, (_zero, index) => (index % POSITION === 1 ? 1 : 0)), POSITION));
    made.setAttribute('stampPaint', new THREE.Float32BufferAttribute(paints, PAINT));
    // A stamp may be grown about its centre; paint never is, so each vertex is its own centre.
    made.setAttribute('stampCentre', new THREE.Float32BufferAttribute(Float32Array.from({ length: count * PAINT }, (_zero, index) => (index % PAINT === POSITION ? 1 : positions[Math.floor(index / PAINT) * POSITION + (index % PAINT)])), PAINT));
    return made;
  };

  /** Numbers per vertex of a solid's `vertexPaint`: its ramp slot, its ink group, its flags (kit/look-toon.js `LookPart.vertexPaint`). */
  const SOLID_PAINT = 3;
  /** The vertexPaint flags, added up: the vertex glints like a shiny part (1); it has no outline of its own (2). */
  const PAINT_FLAG = Object.freeze({ shiny: 1, unlined: 2 });
  const CORNERS = 3;

  /**
   * A lit solid painted in several ramps, as one mesh: each triangle takes the slot its centre is painted
   * (`Kit.paint.first` of `band`, `spot` and `swirl` rules), so a pin's red neck stripes, a ball's swirl and
   * finger holes or a lantern's ribs are one draw call and are shaded with the solid. The look needs no vertex
   * shared between two paints, so the result has no index (three vertices a triangle) and keeps the solid's
   * smooth normals.
   * @param {THREE.BufferGeometry} solid any geometry with positions and normals; an indexed one is disposed
   * @param {function({x: number, y: number, z: number}): number} paintAt the slot at a point of the solid's own
   *   space (slots are rows from the part's `blockRow`, 0..15)
   * @param {{inkGroup?: number, shiny?: boolean, outlined?: boolean}} [options] for every vertex: the ink group
   *   (default 1), whether it glints (default false), whether it has a hull outline (default true)
   * @returns {THREE.BufferGeometry} dress its mesh with `{ ramp: blockRow, blockRow, vertexPaint: true }`
   * @complexity O(triangles x rules)
   * @example
   * const pin = Kit.paint.livery(new THREE.LatheGeometry(points, 20), Kit.paint.first([Kit.paint.band({ from: 0.2, to: 0.22, slot: 1 })], 0), { shiny: true });
   * view.shading.dress(new THREE.Mesh(pin), { ramp: rows.pin, blockRow: rows.pin, vertexPaint: true });
   */
  const livery = (solid, paintAt, { inkGroup = 1, shiny = false, outlined = true } = {}) => {
    const painted = solid.index ? solid.toNonIndexed() : solid;
    if (painted !== solid) solid.dispose();
    const positions = painted.attributes.position;
    const flags = (shiny ? PAINT_FLAG.shiny : 0) + (outlined ? 0 : PAINT_FLAG.unlined);
    const paint = new Uint8Array(positions.count * SOLID_PAINT);
    const centre = { x: 0, y: 0, z: 0 };
    for (let triangle = 0; triangle < positions.count / CORNERS; triangle++) {
      const firstCorner = triangle * CORNERS;
      centre.x = (positions.getX(firstCorner) + positions.getX(firstCorner + 1) + positions.getX(firstCorner + 2)) / CORNERS;
      centre.y = (positions.getY(firstCorner) + positions.getY(firstCorner + 1) + positions.getY(firstCorner + 2)) / CORNERS;
      centre.z = (positions.getZ(firstCorner) + positions.getZ(firstCorner + 1) + positions.getZ(firstCorner + 2)) / CORNERS;
      const slot = paintAt(centre);
      for (let corner = firstCorner; corner < firstCorner + CORNERS; corner++) paint.set([slot, inkGroup, flags], corner * SOLID_PAINT);
    }
    painted.setAttribute('vertexPaint', new THREE.BufferAttribute(paint, SOLID_PAINT));
    return painted;
  };

  /**
   * Contact shadows: one instanced, painted disc (a dark core in a softer rim) per thing that stands on a
   * ground, squashed to its footprint. Never lit, never outlined, one draw call for all of them.
   * @param {Object} view a `Kit.look.view` (the shadows join its scene)
   * @param {{slotOf: function(string): number, blockRow: number, ramp: string, count: number, sides?: number, core?: number, layer?: number}} options
   *   `slotOf` and `blockRow` as for a painted book; `ramp` the shadow's colour (its dark tone in the core,
   *   its base round it); `count` the most shadows at once; `core` the core's share of the radius; `layer` the
   *   height above the ground, metres
   * @returns {{mesh: THREE.InstancedMesh, place: function(number, number, number, number, number): void, hide: function(number): void}}
   *   `place(index, x, z, across, deep)`: a shadow's centre and its half extents, metres
   * @complexity build O(sides); place O(1)
   * @example
   * const shadows = Kit.paint.shadows(view, { slotOf, blockRow: rows.grass, ramp: 'shade', count: 5 });
   * shadows.place(0, ball.x, ball.z, 0.12, 0.1);
   */
  const shadows = (view, { slotOf, blockRow, ramp, count, sides = SHADOW.sides, core = SHADOW.core, layer = SHADOW.layer }) => {
    const disc = Kit.paint.book(slotOf).disc({ rings: [[core, ramp, Kit.paint.TONE.dark], [1, ramp, Kit.paint.TONE.base]], sides });
    const mesh = new THREE.InstancedMesh(geometry(disc), undefined, count);
    mesh.name = 'shadows';
    // Instances are spread over the ground, so the mesh's own bounds say nothing about what is seen.
    mesh.frustumCulled = false;
    view.scene.add(mesh);
    view.shading.dress(mesh, { ramp: blockRow + slotOf(ramp), stamps: true, blockRow, inkGroup: 0 });
    mesh.material[0].side = THREE.DoubleSide;
    const matrix = new THREE.Matrix4();
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    /**
     * Lays one shadow on the ground.
     * @param {number} index which shadow, 0..count - 1
     * @param {number} x @param {number} z its centre, metres
     * @param {number} across @param {number} deep its half extents, metres; 0 across hides it
     * @returns {void}
     */
    const place = (index, x, z, across, deep) => {
      mesh.setMatrixAt(index, across > 0 ? matrix.makeScale(across, 1, deep).setPosition(x, layer, z) : hidden);
      mesh.instanceMatrix.needsUpdate = true;
    };
    /**
     * Hides one shadow (a zero-scale matrix: the instance stays, nothing is drawn).
     * @param {number} index which shadow
     * @returns {void}
     */
    const hide = (index) => place(index, 0, 0, 0, 0);
    Array.from({ length: count }, (_unused, index) => hide(index));
    return { mesh, place, hide };
  };

  Object.assign(Kit.paint, { geometry, livery, shadows });
})();
