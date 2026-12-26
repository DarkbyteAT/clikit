/**
 * Kit weld: many simple shapes baked into one geometry with a colour per part, so a detailed little thing (a beetle, a
 * mushroom, a lamp post) is one mesh and one draw call.
 *
 * Owns:  `Kit.weld` (parts -> one BufferGeometry with position, normal and colour) and `Kit.weld.material` (the lit
 *        material that shows those colours).
 * Does not own: moving parts (a welded thing is rigid; pose a character with `Kit.figure`), many copies of one thing
 *        (`make.instanced` takes a welded geometry) or adding it to the scene (`make.mesh`).
 *
 * Needs THREE.
 */
(() => {
  const DEFAULT_ROUGHNESS = 0.5;
  const AXES = 3;

  /**
   * @typedef {Object} WeldPart
   * @property {THREE.BufferGeometry} geometry any THREE geometry; it is copied, then the copy is thrown away
   * @property {number} color 0xRRGGBB
   * @property {[number, number, number]} [at] position
   * @property {[number, number, number]} [turn] rotation about x, y, z, radians
   * @property {number|[number, number, number]} [scale] one factor, or one per axis
   */

  /** One part as loose triangles in the welded thing's space. @param {WeldPart} part @returns {THREE.BufferGeometry} */
  const bakePart = ({ geometry, at = [0, 0, 0], turn = [0, 0, 0], scale = 1 }) => {
    const factors = Array.isArray(scale) ? scale : [scale, scale, scale];
    const placement = new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)), new THREE.Vector3(...factors));
    const loose = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    loose.applyMatrix4(placement);
    return loose;
  };

  /**
   * Bakes parts into one geometry.
   * @param {WeldPart[]} parts at least one
   * @returns {THREE.BufferGeometry} non-indexed, with `position`, `normal` and `color`
   * @throws {Error} when there are no parts
   * @complexity O(vertices of all parts) time and space, once; one draw call however many parts
   * @example
   * const cap = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), stalk = new THREE.CylinderGeometry(0.3, 0.4, 1);
   * make.mesh(Kit.weld([{ geometry: stalk, color: 0xf3e6cf }, { geometry: cap, color: 0xc8402a, at: [0, 0.5, 0] }]), Kit.weld.material());
   */
  const weld = (parts) => {
    if (!Array.isArray(parts) || !parts.length) throw new Error('Kit.weld: give at least one part, e.g. Kit.weld([{ geometry: new THREE.SphereGeometry(1), color: 0xff5533 }]).');
    const baked = parts.map(bakePart);
    const vertexCount = baked.reduce((sum, geometry) => sum + geometry.attributes.position.count, 0);
    const positions = new Float32Array(vertexCount * AXES);
    const normals = new Float32Array(vertexCount * AXES);
    const colors = new Float32Array(vertexCount * AXES);
    let start = 0;
    baked.forEach((geometry, index) => {
      const { position, normal } = geometry.attributes;
      const tint = new THREE.Color(parts[index].color).convertSRGBToLinear();
      positions.set(position.array, start);
      normals.set(normal.array, start);
      Array.from({ length: position.count }).forEach((_unused, vertex) => tint.toArray(colors, start + vertex * AXES));
      start += position.count * AXES;
      geometry.dispose();
    });
    const welded = new THREE.BufferGeometry();
    welded.setAttribute('position', new THREE.BufferAttribute(positions, AXES));
    welded.setAttribute('normal', new THREE.BufferAttribute(normals, AXES));
    welded.setAttribute('color', new THREE.BufferAttribute(colors, AXES));
    return welded;
  };

  /**
   * The lit material for welded geometry: each part keeps its own colour.
   * @param {{rough?: number, metal?: number}} [options] rough 0 (mirror) .. 1 (matt), default 0.5
   * @returns {THREE.Material}
   */
  weld.material = ({ rough = DEFAULT_ROUGHNESS, metal = 0 } = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: metal });

  Kit.weld = weld;
})();
