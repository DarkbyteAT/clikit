/**
 * Kit paint: flat scenery painted by hand in the tones of a palette, as data. A book collects quads, each with
 * its own ramp and tone, and becomes one mesh of the look's stamp path (kit/look-toon.js `LookPart.stamps`):
 * a backdrop, a stand, a shop front or a pitch is then one draw call however many colours it uses, and a
 * recolour is a palette write. With it comes a small pixel face for lettering signs.
 *
 * Owns:  `Kit.paint.TONE` (the tones a painter picks from), `Kit.paint.book` (quads, floors, walls, discs,
 *        circles, sunbursts, lettering -> flat arrays), `Kit.paint.GLYPHS` and `Kit.paint.runs` (a word as runs of lit dots),
 *        `Kit.paint.STRIDE` (numbers per vertex in a book's arrays), and paint rules for a solid's surface
 *        (`band`, `spot`, `swirl`, combined by `first`: which ramp slot a point of a pin, a ball or a lantern takes).
 * Does not own: colour (kit/palette.js: a ramp is a row of an atlas, named here only by its slot), the look
 *        (kit/look-*.js), the mesh (`Kit.paint.geometry` in kit/paint-mesh.js turns a book's arrays into a
 *        geometry), lit or outlined forms (dress an ordinary mesh for those), or what is painted
 *        (kit/stadium.js lays out a sports ground with it; a game lays out its own scenery).
 *
 * Conventions: metres, +Y up. A quad is seen from both sides when its mesh's material is double sided.
 *
 * No DOM, no THREE: runs in node and is unit-tested by tools/test-kit.js.
 *
 * @layer models
 * @needs core
 */
(() => {
  const POSITION = 3;
  /** Numbers per vertex of a stamp's paint (ramp slot, tone, size rule, order) and of its centre (x, y, z, half extent). */
  const PAINT = 4;
  /**
   * Numbers per vertex in each array of `PaintBook.arrays()`: what a reader needs to walk them or hand them to a
   * renderer (kit/paint-mesh.js builds its vertex attributes with these).
   * @type {{position: number, paint: number}} `position`: x, y, z; `paint`: ramp slot, tone, size rule, order
   */
  const STRIDE = Object.freeze({ position: POSITION, paint: PAINT });
  /** Corners of a quad as two triangles. */
  const QUAD_CORNERS = [0, 1, 2, 0, 2, 3];
  const TURN = Math.PI * 2;
  const QUARTER_TURN = TURN / 4;
  /** Sides of an upright circle unless the caller asks for others: round at a backdrop's distance, 16 quads. */
  const CIRCLE_SIDES = 16;

  /**
   * Where a painted surface sits along its ramp, 0 (its darkest tone) .. 1 (lightest). Paint is never lit: these
   * are the tones a pixel artist picks by hand. `base` is the ramp's own colour at every tone count.
   */
  const TONE = Object.freeze({ darkest: 0, dark: 0.18, shade: 0.34, base: 0.5, light: 0.8 });

  /**
   * A 3 x 5 pixel face, capitals and digits: five rows of three, row by row from the top, '1' is paint.
   * Enough for a sign, a scoreboard or a shirt number; not for prose.
   */
  const GLYPHS = Object.freeze({
    A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111', F: '111100110100100', G: '011100101101011', H: '101101111101101',
    I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '111101101101111', P: '110101110100100',
    Q: '010101101011001', R: '110101110101101', S: '011100010001110', T: '111010010010010', U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101',
    Y: '101101010010010', Z: '111001010100111', 0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110', 4: '101101111001001', 5: '111100110001110',
    6: '011100110101010', 7: '111001010010010', 8: '010101010101010', 9: '010101011001110', ' ': '000000000000000',
  });
  /** The face's cell: dots across and down a glyph, and the dots from one glyph's left edge to the next. */
  const FACE = Object.freeze({ columns: 3, rows: 5, advance: 4 });

  const fail = (where, message) => {
    throw new Error(`Kit.paint.${where}: ${message}`);
  };

  /**
   * The lit runs of a word in the pixel face: each run is a row and the first and last column of a stretch of
   * paint, so a word costs a quad per run, not per dot.
   * @param {string} word characters of `GLYPHS`
   * @returns {{runs: Array<{row: number, from: number, to: number}>, columns: number, rows: number}} `columns`: the word's width in dots
   * @throws {Error} naming a character the face does not have
   * @complexity O(characters)
   * @example Kit.paint.runs('TEA').columns // 11
   */
  const runs = (word) => {
    const letters = [...String(word)];
    const missing = letters.find((letter) => !GLYPHS[letter]);
    if (missing !== undefined) fail('runs', `the pixel face has no "${missing}" (in "${word}"). It has: ${Object.keys(GLYPHS).join('')}`);
    const columns = Math.max(0, letters.length * FACE.advance - 1);
    const isLit = (row, column) => column % FACE.advance < FACE.columns && GLYPHS[letters[Math.floor(column / FACE.advance)]][row * FACE.columns + (column % FACE.advance)] === '1';
    const found = [];
    for (let row = 0; row < FACE.rows; row++) {
      for (let column = 0; column < columns; column++) {
        if (!isLit(row, column)) continue;
        const from = column;
        while (column + 1 < columns && isLit(row, column + 1)) column++;
        found.push({ row, from, to: column });
      }
    }
    return { runs: found, columns, rows: FACE.rows };
  };

  /**
   * @typedef {Object} PaintBook
   * @property {function(number[][], string, number): PaintBook} quad four corners [x, y, z] in order round it, a ramp, a tone
   * @property {function(number, number, number, number, number, string, number): PaintBook} floor a level
   *   rectangle: fromX, toX, fromZ, toZ, y, ramp, tone
   * @property {function(number, number, number, number, number, string, number): PaintBook} wall an upright
   *   rectangle across x: fromX, toX, fromY, toY, z, ramp, tone
   * @property {function(Object): PaintBook} disc a level disc of rings: `{ x, y, z, rings: [[radius, ramp, tone]...], sides, squash? }`
   * @property {function(Object): PaintBook} circle an upright disc on a wall across x: `{ x, y, z, radius, ramp, tone, sides?, squash? }`
   *   (a tree's crown, a lamp, a sun); `squash` scales its height against its width
   * @property {function(Object): PaintBook} burst rays fanning out from a point on a wall across x, the paints taken in turn:
   *   `{ x, y, z, inner, outer, rays, paints: [[ramp, tone], ...], from?, to? }` (a sunburst); angles in radians, 0 is
   *   straight up and they run clockwise as seen from +z; by default the rays fill the half above the point
   * @property {function(Object): PaintBook} word lettering on a wall: `{ text, x, y, z, dot, ramp, tone, reads? }`,
   *   centred on (x, y); `reads` is 1 when a viewer looking along -z reads it (the default) and -1 when the viewer looks along +z
   * @property {function(): number} quads how many quads the book holds
   * @property {function(): {positions: number[], paints: number[]}} arrays 3 numbers per vertex, and 4 (slot, tone, 0, 0)
   */

  /**
   * Opens a book of painted quads.
   * @param {function(string): number} slotOf a ramp's name -> its row past the block's first row (`LookPart.blockRow`)
   * @returns {PaintBook}
   * @complexity O(1) per quad; a word is O(runs), a disc O(rings x sides)
   * @example
   * const book = Kit.paint.book((ramp) => rows[ramp] - rows.grass);
   * book.floor(-5, 5, -5, 5, 0, 'grass', Kit.paint.TONE.base).word({ text: 'TEA', x: 0, y: 1, z: -5, dot: 0.1, ramp: 'sign', tone: Kit.paint.TONE.light });
   * const mesh = new THREE.Mesh(Kit.paint.geometry(book));
   * view.shading.dress(mesh, { ramp: rows.grass, stamps: true, blockRow: rows.grass, inkGroup: 0 });
   */
  const book = (slotOf) => {
    const positions = [], paints = [];
    const self = {
      quad(corners, ramp, tone) {
        const slot = slotOf(ramp);
        if (!Number.isFinite(slot)) fail('book.quad', `no slot for the ramp "${ramp}".`);
        QUAD_CORNERS.forEach((corner) => {
          positions.push(corners[corner][0], corners[corner][1], corners[corner][2]);
          paints.push(slot, tone, 0, 0);
        });
        return self;
      },
      floor: (fromX, toX, fromZ, toZ, y, ramp, tone) => self.quad([[fromX, y, toZ], [toX, y, toZ], [toX, y, fromZ], [fromX, y, fromZ]], ramp, tone),
      wall: (fromX, toX, fromY, toY, z, ramp, tone) => self.quad([[fromX, fromY, z], [toX, fromY, z], [toX, toY, z], [fromX, toY, z]], ramp, tone),
      disc({ x = 0, y = 0, z = 0, rings, sides, squash = 1 }) {
        const at = (angle, radius) => [x + Math.cos(angle) * radius, y, z + Math.sin(angle) * radius * squash];
        rings.forEach(([radius, ramp, tone], ring) => {
          const inner = ring === 0 ? 0 : rings[ring - 1][0];
          for (let side = 0; side < sides; side++) {
            const [from, to] = [side, side + 1].map((step) => (step / sides) * TURN);
            self.quad([at(from, inner), at(to, inner), at(to, radius), at(from, radius)], ramp, tone);
          }
        });
        return self;
      },
      /**
       * An upright disc on a wall across x, centred on (x, y): `PaintBook.circle`.
       * @param {{x: number, y: number, z: number, radius: number, ramp: string, tone: number, sides?: number, squash?: number}} circle
       *   centre and radius in metres, a ramp and a tone, sides round (default 16), height against width (default 1)
       * @returns {PaintBook}
       */
      circle({ x, y, z, radius, ramp, tone, sides = CIRCLE_SIDES, squash = 1 }) {
        // A fan of quads from the centre: each pair of rim points and the centre twice, so the book holds quads only.
        const rim = (step) => [x + Math.cos((step / sides) * TURN) * radius, y + Math.sin((step / sides) * TURN) * radius * squash, z];
        for (let side = 0; side < sides; side++) self.quad([[x, y, z], rim(side), rim(side + 1), [x, y, z]], ramp, tone);
        return self;
      },
      /**
       * Rays fanning out from (x, y) on a wall across x, the paints taken in turn: `PaintBook.burst`.
       * @param {{x: number, y: number, z: number, inner: number, outer: number, rays: number, paints: Array<[string, number]>, from?: number, to?: number}} burst
       *   the hub in metres, the rays' inner and outer radii in metres, how many, the [ramp, tone] of each in turn, and the
       *   angles they span in radians (0 up, clockwise seen from +z; default the upper half)
       * @returns {PaintBook}
       */
      burst({ x, y, z, inner, outer, rays, paints, from = -QUARTER_TURN, to = QUARTER_TURN }) {
        if (!paints || !paints.length) fail('book.burst', 'give at least one [ramp, tone] in paints.');
        // Angle 0 points up; a ray is a quad between two radii, so an inner radius above 0 leaves a hub clear.
        const at = (angle, radius) => [x + Math.sin(angle) * radius, y + Math.cos(angle) * radius, z];
        for (let ray = 0; ray < rays; ray++) {
          const [start, stop] = [ray, ray + 1].map((step) => from + ((to - from) * step) / rays);
          const [ramp, tone] = paints[ray % paints.length];
          self.quad([at(start, inner), at(start, outer), at(stop, outer), at(stop, inner)], ramp, tone);
        }
        return self;
      },
      word({ text, x, y, z, dot, ramp, tone, reads = 1 }) {
        const lettering = runs(text);
        const [width, top] = [lettering.columns * dot, y + (lettering.rows / 2) * dot];
        lettering.runs.forEach(({ row, from, to }) => {
          const [fromX, toX] = [from, to + 1].map((column) => x + reads * (column * dot - width / 2));
          self.wall(fromX, toX, top - (row + 1) * dot, top - row * dot, z, ramp, tone);
        });
        return self;
      },
      quads: () => positions.length / (POSITION * QUAD_CORNERS.length),
      arrays: () => ({ positions, paints }),
    };
    return self;
  };

  // ---- paint rules for a solid's surface (kit/paint-mesh.js `livery` applies them) ----

  /**
   * @typedef {function({x: number, y: number, z: number}): ?number} PaintRule
   * A point of a solid's surface (in its own space) -> the ramp slot painted there, or null where the rule
   * paints nothing and the next rule decides.
   */

  /**
   * A band across a solid: every point whose coordinate on `axis` lies in [from, to) takes `slot` (a stripe
   * round a pin's neck, a belt, a cuff).
   * @param {{axis?: ('x'|'y'|'z'), from: number, to: number, slot: number}} band metres in the solid's own space
   * @returns {PaintRule}
   * @complexity O(1) per point
   * @example Kit.paint.band({ from: 0.2, to: 0.22, slot: 1 })
   */
  const band = ({ axis = 'y', from, to, slot }) => (point) => (point[axis] >= from && point[axis] < to ? slot : null);

  /**
   * A round spot on a solid about its own centre: every point within `angle` radians of `direction` (seen from
   * the centre) takes `slot` (a finger hole, an eye, a rivet).
   * @param {{direction: number[], angle: number, slot: number}} spot `direction`: [x, y, z], need not be unit length
   * @returns {PaintRule}
   * @complexity O(1) per point
   */
  const spot = ({ direction, angle, slot }) => {
    const length = Math.hypot(direction[0], direction[1], direction[2]);
    const [ax, ay, az] = direction.map((value) => value / length);
    const leastCosine = Math.cos(angle);
    return (point) => {
      const reach = Math.hypot(point.x, point.y, point.z);
      return reach > 0 && (point.x * ax + point.y * ay + point.z * az) / reach >= leastCosine ? slot : null;
    };
  };

  /**
   * A swirl: a wandering ribbon over a solid, where a sum of waves through it crosses zero (the marbling of a
   * bowling ball, a planet's cloud band). `waves` are [x, y, z, phase]: each a direction (its length is how
   * many ripples per metre) and an offset in radians; the ribbon is where the sum is within `width` of zero.
   * @param {{waves: number[][], width: number, slot: number}} swirl
   * @returns {PaintRule}
   * @complexity O(waves) per point
   */
  const swirl = ({ waves, width, slot }) => (point) => {
    const sum = waves.reduce((total, [wx, wy, wz, phase]) => total + Math.sin(point.x * wx + point.y * wy + point.z * wz + phase), 0);
    return Math.abs(sum) < width ? slot : null;
  };

  /**
   * Rules in order: the first that paints a point decides it; where none does, `base` is painted.
   * @param {PaintRule[]} rules
   * @param {number} base the slot of the rest of the surface
   * @returns {function({x: number, y: number, z: number}): number}
   * @complexity O(rules) per point
   * @example const pin = Kit.paint.first([Kit.paint.band({ from: 0.2, to: 0.22, slot: 1 })], 0);
   */
  const first = (rules, base) => (point) => {
    for (let index = 0; index < rules.length; index++) {
      const slot = rules[index](point);
      if (slot !== null) return slot;
    }
    return base;
  };

  Kit.paint = { TONE, GLYPHS, FACE, STRIDE, runs, book, band, spot, swirl, first };
})();
