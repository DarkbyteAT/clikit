/**
 * Kit paint-mesh: a painted book as something a renderer can draw.
 *
 * Owns:  Kit.paint.geometry (a book's arrays as a THREE.BufferGeometry ready to dress with `{ stamps: true }`).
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

  Object.assign(Kit.paint, { geometry });
})();
