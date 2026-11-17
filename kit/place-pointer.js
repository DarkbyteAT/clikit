/**
 * Kit place-pointer: the pointer as a point on a board that is not the floor, for games that drag pieces with
 * Kit.placement on an upright or tilted surface.
 *
 * Owns:  Kit.placement.pointerOnPlane (where the pointer ray meets any plane).
 * Does not own: the gesture itself (Kit.placement in place.js: what a press-drag-release means), the pointer's
 *        position (Kit.input in input.js), or horizontal floors (Kit.input.ground()).
 *
 * Needs THREE when called, so it is kept apart from place.js, which runs without a browser.
 *
 * @layer presentation
 * @needs core place
 */
(() => {
  /**
   * World point where the pointer ray meets a plane. Kit.input.ground() covers horizontal floors; this covers
   * upright boards and tilted tables, with perspective or orthographic cameras.
   * @param {THREE.Camera} camera the camera the scene is drawn with (ctx.camera).
   * @param {number} normalisedX pointer x in -1..1 (input.pointer.nx or a drag event's nx).
   * @param {number} normalisedY pointer y in -1..1, up positive (ny).
   * @param {InstanceType<typeof THREE.Plane>} plane the surface, e.g. new THREE.Plane(new THREE.Vector3(0, 0, 1), 0) for the z = 0 wall.
   * @returns {THREE.Vector3|null} the hit point, or null when the ray is parallel to or points away from the plane.
   */
  const pointerOnPlane = (camera, normalisedX, normalisedY, plane) => {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(normalisedX, normalisedY), camera);
    return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  };

  Object.assign(Kit.placement, { pointerOnPlane });
})();
