/**
 * Heartwood scene: a stump on a forest floor seen from straight above, and the beetles on it.
 *
 * Owns:  the forest floor, the stump and its painted wood (redrawn for each stump), knots, puddles, the beetles as
 *        welded meshes kept in step with the match, the aim line, the rim marks and the camera.
 * Does not own: rules, input, sound or words.
 *
 * The camera looks straight down so both ends see the same thing. The plane's x and y are the world's x and z.
 */
(() => {
  const { TUNING, TRAITS, STUMPS, LOOK, rules } = window.HEARTWOOD;
  const { TAU } = Kit.math;

  /** World units that must fit across the stage: the stump, its bark and a little air. */
  const STAGE_SPAN = 11.7;
  const CAMERA_HEIGHT = 40;
  const FLOOR_Y = -2.4;
  const BARK_RADIUS = 5.5;
  const WOOD_PIXELS = 1024;
  /** Heights of flat things above the wood, so they never flicker against each other. */
  const LIFT = { puddle: 0.012, mark: 0.03, aim: 0.05, reach: 0.04 };
  /** Where an instance that is not shown waits. */
  const PARKED_Y = -99;
  const COLORS = {
    floor: ['#22301f', '#141d14'],
    leaves: ['#8a3d1c', '#b4642a', '#6b4a22', '#4d5a26', '#97541f'],
    moss: ['#5f7a2c', '#7c9a3a', '#48611f'],
    knot: 0x5a2f18,
    sap: 0xffab1f,
    syrup: 0xc9780f,
    rain: 0xbfe0ea,
    cream: 0xfff3dc,
  };
  const AIM = { dots: 14, spacing: 0.34, shortest: 0.7, longest: 4.6, size: 0.085 };
  const RIM_MARKS = 13;
  /** How far the waiting beetle is drawn back at full pull, units. */
  const DRAW_BACK = 0.42;
  const FALL_SECONDS = 0.6;

  // ---- painting --------------------------------------------------------------------------------------------------------

  /** A closed wobbly ring: wood never grows a true circle. */
  const traceRing = (context, centre, radius, wobble, phase) => {
    const STEPS = 90;
    context.beginPath();
    Array.from({ length: STEPS + 1 }, (_unused, step) => (step / STEPS) * TAU).forEach((angle, step) => {
      const reach = radius * (1 + wobble * (Math.sin(angle * 3 + phase) + 0.6 * Math.sin(angle * 5 - phase * 2) + 0.35 * Math.sin(angle * 9 + phase * 3)));
      context[step ? 'lineTo' : 'moveTo'](centre + Math.cos(angle) * reach, centre + Math.sin(angle) * reach);
    });
    context.closePath();
  };

  /** Paints a stump's cut face: pale wood, the dark heart, growth rings, cracks, moss and hollows. */
  const paintWood = (stump) => (context, width) => {
    const rng = Kit.rng(stump.id.length * 977 + stump.id.charCodeAt(0));
    const centre = width / 2;
    const unit = centre / TUNING.stumpRadius;
    const { sap, heart, ring } = stump.wood;
    context.fillStyle = sap;
    context.fillRect(0, 0, width, width);
    const edge = context.createRadialGradient(centre, centre, unit * 3.4, centre, centre, unit * TUNING.stumpRadius);
    edge.addColorStop(0, 'rgba(90,45,15,0)');
    edge.addColorStop(1, 'rgba(90,45,15,.34)');
    context.fillStyle = edge;
    context.fillRect(0, 0, width, width);
    // The heart's edge is the rule of the game, so it is a true circle and the strongest line on the wood.
    context.fillStyle = heart;
    context.beginPath();
    context.arc(centre, centre, TUNING.heartRadius * unit, 0, TAU);
    context.fill();
    const glow = context.createRadialGradient(centre, centre, 0, centre, centre, TUNING.heartRadius * unit);
    glow.addColorStop(0, 'rgba(255,190,90,.5)');
    glow.addColorStop(1, 'rgba(60,15,5,.22)');
    context.fillStyle = glow;
    context.fill();
    context.strokeStyle = ring;
    Array.from({ length: 34 }).reduce((radius) => {
      context.globalAlpha = rng.range(0.16, 0.5);
      context.lineWidth = rng.range(1, 3.6);
      traceRing(context, centre, radius * unit, 0.008, 1.3);
      context.stroke();
      return radius + rng.range(0.09, 0.21);
    }, 0.32);
    Array.from({ length: 16 }).forEach(() => {
      const angle = rng.range(0, TAU);
      const from = rng.range(0.4, 3.6);
      const to = Math.min(5, from + rng.range(0.5, 1.8));
      context.globalAlpha = 0.4;
      context.lineWidth = rng.range(1.5, 4);
      context.beginPath();
      context.moveTo(centre + Math.cos(angle) * from * unit, centre + Math.sin(angle) * from * unit);
      context.lineTo(centre + Math.cos(angle + rng.range(-0.04, 0.04)) * to * unit, centre + Math.sin(angle) * to * unit);
      context.stroke();
    });
    context.globalAlpha = 1;
    context.lineWidth = 7;
    context.beginPath();
    context.arc(centre, centre, TUNING.heartRadius * unit, 0, TAU);
    context.stroke();
    (stump.patches || [])
      .filter((patch) => patch.kind === 'moss')
      .forEach((patch) =>
        Array.from({ length: 420 }).forEach(() => {
          const angle = rng.range(0, TAU);
          const reach = Math.sqrt(rng.next()) * patch.radius;
          context.fillStyle = rng.pick(COLORS.moss);
          context.beginPath();
          context.arc(centre + (patch.x + Math.cos(angle) * reach) * unit, centre + (patch.y + Math.sin(angle) * reach) * unit, rng.range(3, 9), 0, TAU);
          context.fill();
        })
      );
    (stump.holes || []).forEach((hole) => {
      const [x, y, radius] = [centre + hole.x * unit, centre + hole.y * unit, hole.radius * unit];
      const depth = context.createRadialGradient(x + radius * 0.25, y + radius * 0.25, radius * 0.1, x, y, radius * 1.18);
      depth.addColorStop(0, '#0c0604');
      depth.addColorStop(0.78, '#1d0e08');
      depth.addColorStop(0.86, ring);
      depth.addColorStop(1, 'rgba(90,45,15,0)');
      context.fillStyle = depth;
      context.fillRect(x - radius * 1.3, y - radius * 1.3, radius * 2.6, radius * 2.6);
    });
  };

  /** The forest floor: dark earth under fallen leaves, lighter where light comes through. */
  const paintFloor = (context, width) => {
    const rng = Kit.rng(41);
    const light = context.createRadialGradient(width / 2, width / 2, width * 0.1, width / 2, width / 2, width * 0.6);
    COLORS.floor.forEach((color, index) => light.addColorStop(index, color));
    context.fillStyle = light;
    context.fillRect(0, 0, width, width);
    Array.from({ length: 900 }).forEach(() => {
      const size = rng.range(8, 22);
      context.save();
      context.translate(rng.range(0, width), rng.range(0, width));
      context.rotate(rng.range(0, TAU));
      context.globalAlpha = rng.range(0.25, 0.85);
      context.fillStyle = rng.pick(COLORS.leaves);
      context.beginPath();
      context.moveTo(-size, 0);
      context.quadraticCurveTo(0, -size * 0.75, size, 0);
      context.quadraticCurveTo(0, size * 0.75, -size, 0);
      context.fill();
      context.globalAlpha *= 0.6;
      context.strokeStyle = '#1a1409';
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(-size, 0);
      context.lineTo(size * 1.3, 0);
      context.stroke();
      context.restore();
    });
  };

  // ---- beetles: one welded mesh each, about 1 unit in radius, facing -z ----------------------------------------------------

  const ball = () => new THREE.SphereGeometry(1, 20, 12);
  const limb = (length, thickness) => new THREE.CylinderGeometry(thickness, thickness * 0.6, length, 6);
  /** Horns by team shape. */
  const HORN_PARTS = {
    stag: (color) =>
      [-1, 1].flatMap((side) => [
        { geometry: new THREE.TorusGeometry(0.34, 0.075, 7, 14, Math.PI * 1.05), color, at: [side * 0.24, 0.28, -1.02], turn: [Math.PI / 2, 0, side * -1.35 + Math.PI / 2] },
        { geometry: new THREE.ConeGeometry(0.06, 0.24, 6), color, at: [side * 0.44, 0.28, -1.06], turn: [0, 0, side * (Math.PI / 2)] },
      ]),
    rhino: (color) => [
      { geometry: new THREE.ConeGeometry(0.15, 0.95, 9), color, at: [0, 0.5, -1.1], turn: [-Math.PI / 2 + 0.35, 0, 0] },
      { geometry: new THREE.ConeGeometry(0.1, 0.42, 7), color, at: [0, 0.72, -0.55], turn: [-Math.PI / 2 + 0.8, 0, 0] },
    ],
  };
  const LEGS = [
    [-0.5, 0.55],
    [0.12, 0],
    [0.62, -0.5],
  ];

  /** The parts of a beetle of a team with some traits. */
  const beetleParts = (team, traits) => [
    { geometry: ball(), color: LOOK.TEAMS[team].dark, at: [0, 0.16, 0.16], scale: [0.86, 0.3, 0.9] },
    // Two wing cases that part toward the tail, so the seam reads from above.
    ...[-1, 1].map((side) => ({ geometry: ball(), color: LOOK.TEAMS[team].shell, at: [side * 0.33, 0.3, 0.2], turn: [0, side * 0.09, 0], scale: [0.45, 0.42, 0.78] })),
    { geometry: ball(), color: LOOK.TEAMS[team].dark, at: [0, 0.3, -0.52], scale: [0.62, 0.32, 0.32] },
    { geometry: ball(), color: LOOK.TEAMS[team].shell, at: [0, 0.36, -0.56], scale: [0.42, 0.3, 0.17] },
    ...HORN_PARTS[LOOK.TEAMS[team].shape](LOOK.TEAMS[team].dark),
    ...LEGS.flatMap(([z, turn]) => [-1, 1].map((side) => ({ geometry: limb(0.62, 0.06), color: LOOK.TEAMS[team].dark, at: [side * 0.86, 0.1, z], turn: [0, side * turn, Math.PI / 2] }))),
    ...traits.flatMap((id, index) => [-1, 1].map((side) => ({ geometry: ball(), color: TRAITS.byId(id).color, at: [side * 0.36, 0.66, -0.08 + index * 0.5], scale: [0.18, 0.08, 0.18] }))),
  ];

  // ---- the scene --------------------------------------------------------------------------------------------------------

  /**
   * Builds the scene.
   * @param {Object} ctx the shell context
   * @param {function(): Object} layoutOf the `Kit.facing.layout` of the screen as it is now
   * @returns {Object} `setLayout`, `setStump`, `sync`, `drop`, `showAim`, `hideAim`, `reach`, `toPlane`
   */
  const create = (ctx, layoutOf) => {
    const { make, tween } = ctx;
    const shellMaterial = Kit.weld.material({ rough: 0.24 });
    const flat = (radius, material, y, segments = 40) => {
      const disc = make.mesh(new THREE.CircleGeometry(radius, segments), material, { shadow: false });
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = y;
      return disc;
    };

    make.stage({ sky: [0x141d14, 0x141d14], sun: [-7, 16, -6], sunColor: 0xffecc8, sunIntensity: 1.25, skyLight: 0xfff4e0, groundLight: 0x6b5a3a, ambient: 0.72, shadow: 9 });
    const floor = make.ground(46, make.mat(0xffffff, { rough: 1, fresh: true }));
    floor.material.map = make.canvasTexture(1024, 1024, paintFloor, { repeat: [2, 2] });
    floor.position.y = FLOOR_Y;

    const barkMaterial = make.mat(0xffffff, { rough: 1, fresh: true, flat: true });
    const BARK_PROFILE = [
      [BARK_RADIUS + 1, FLOOR_Y],
      [BARK_RADIUS + 0.35, -1.3],
      [BARK_RADIUS, -0.35],
      [BARK_RADIUS - 0.1, 0.06],
      [TUNING.stumpRadius - 0.02, 0.06],
      [TUNING.stumpRadius - 0.02, -0.1],
    ];
    const bark = make.mesh(
      new THREE.LatheGeometry(
        BARK_PROFILE.map(([x, y]) => new THREE.Vector2(x, y)),
        84
      ),
      barkMaterial
    );
    // Ridges: push each column of the bark in or out, except the lip that holds the wood.
    const barkPositions = bark.geometry.attributes.position;
    Array.from({ length: barkPositions.count }).forEach((_unused, vertex) => {
      const [x, y, z] = [barkPositions.getX(vertex), barkPositions.getY(vertex), barkPositions.getZ(vertex)];
      const angle = Math.atan2(z, x);
      const ridge = y < 0.05 ? 1 + 0.025 * Math.sin(angle * 21) + 0.02 * Math.sin(angle * 34) + (y < -1 ? 0.09 * Math.max(0, Math.sin(angle * 5 + 0.6)) : 0) : 1;
      if (Math.hypot(x, z) > TUNING.stumpRadius) barkPositions.setXYZ(vertex, x * ridge, y, z * ridge);
    });
    bark.geometry.computeVertexNormals();
    barkMaterial.side = THREE.DoubleSide;

    const wood = flat(TUNING.stumpRadius, make.mat(0xffffff, { rough: 0.62, fresh: true }), 0, 90);
    wood.receiveShadow = true;
    const heart = make.sphere(0.2, make.mat(COLORS.sap, { rough: 0.1, emissive: COLORS.sap, emissiveIntensity: 0.35, fresh: true }), { at: [0, 0, 0] });
    heart.scale.y = 0.5;

    // Toadstools round the foot of the stump, so the floor is a place and not a pattern.
    const TOADSTOOLS = [
      [-6.3, 6.6, 0.5],
      [-5.4, 7.4, 0.34],
      [6.5, -6.4, 0.46],
      [6, 7.1, 0.3],
      [-7, -6.5, 0.4],
      [7.4, 0.5, 0.36],
      [-7.3, -0.9, 0.3],
      [5.2, -7.5, 0.3],
    ];
    make.mesh(
      Kit.weld(
        TOADSTOOLS.flatMap(([x, z, size]) => [
          { geometry: new THREE.CylinderGeometry(0.3, 0.4, 1.4, 8), color: 0xe8d8b8, at: [x, FLOOR_Y + size * 0.6, z], scale: size },
          { geometry: ball(), color: 0xd9822b, at: [x, FLOOR_Y + size * 1.4, z], scale: [size, size * 0.6, size] },
          ...[
            [0.4, 0.1],
            [-0.3, 0.4],
            [-0.1, -0.45],
          ].map(([across, along]) => ({ geometry: ball(), color: 0xfff3dc, at: [x + across * size, FLOOR_Y + size * 1.94, z + along * size], scale: [size * 0.15, size * 0.08, size * 0.15] })),
        ])
      ),
      Kit.weld.material({ rough: 0.7 })
    );

    // ---- things that change with the stump and the round
    const dressing = make.group();
    const puddleMaterials = {
      syrup: make.mat(COLORS.syrup, { rough: 0.08, opacity: 0.72, fresh: true }),
      rain: make.mat(COLORS.rain, { rough: 0.04, opacity: 0.45, fresh: true }),
    };
    let puddlesDrawn = 0;
    const addPuddle = (patch) => {
      const puddle = flat(patch.radius, puddleMaterials[patch.kind], LIFT.puddle + puddlesDrawn * 0.002);
      puddle.position.set(patch.x, puddle.position.y, patch.y);
      puddle.receiveShadow = true;
      dressing.add(puddle);
    };

    /** Shows a stump: its wood, bark, knots and puddles. */
    const setStump = (id) => {
      const stump = STUMPS.byId(id);
      if (wood.material.map) wood.material.map.dispose();
      wood.material.map = make.canvasTexture(WOOD_PIXELS, WOOD_PIXELS, paintWood(stump), { anisotropy: 4 });
      wood.material.needsUpdate = true;
      barkMaterial.color.copy(make.color(stump.wood.bark));
      dressing.children.slice().forEach((child) => {
        dressing.remove(child);
        child.geometry.dispose();
      });
      puddlesDrawn = 0;
      (stump.pegs || []).forEach((peg) => {
        const knot = make.mesh(
          Kit.weld([
            { geometry: ball(), color: COLORS.knot, scale: [peg.radius, 0.42, peg.radius] },
            { geometry: new THREE.TorusGeometry(peg.radius * 0.45, 0.035, 6, 20), color: 0x9a5a30, at: [0, 0.37, 0], turn: [Math.PI / 2, 0, 0] },
          ]),
          shellMaterial,
          { parent: dressing }
        );
        knot.position.set(peg.x, 0, peg.y);
      });
    };

    // ---- beetles
    const beetles = new Map();
    const geometries = new Map();
    const geometryFor = (seat, traits) => {
      const key = `${seat}:${traits.join()}`;
      if (!geometries.has(key)) geometries.set(key, Kit.weld(beetleParts(seat, traits)));
      return geometries.get(key);
    };
    const makeBeetle = (seat, traits, radius) => {
      const mesh = make.mesh(geometryFor(seat, traits), shellMaterial);
      mesh.scale.setScalar(radius);
      return mesh;
    };
    const place = (mesh, { x, y, heading }) => {
      mesh.position.set(x, 0, y);
      mesh.rotation.y = Math.atan2(-heading.x, -heading.y);
    };

    /**
     * Brings the scene in step with the table.
     * @param {Object} table
     * @param {number} time game seconds, for the scuttle of a moving beetle
     * @param {number} dt seconds since the last frame
     * @complexity O(beetles + patches) per frame
     */
    const sync = (table, time, dt) => {
      const present = new Set(table.discs.map((disc) => disc.id));
      [...beetles.keys()]
        .filter((id) => !present.has(id))
        .forEach((id) => {
          ctx.scene.remove(beetles.get(id));
          beetles.delete(id);
        });
      table.discs.forEach((disc) => {
        if (!beetles.has(disc.id)) beetles.set(disc.id, makeBeetle(disc.seat, disc.traits, disc.radius));
        const mesh = beetles.get(disc.id);
        place(mesh, disc);
        const speed = Math.hypot(disc.vx, disc.vy);
        mesh.rotation.y += Math.sin(time * 42) * Math.min(0.09, speed * 0.02);
        // A flyer crossing another beetle is in the air; everyone else is on the wood.
        const isFlying = disc.hop && disc.hop !== 'ready' && speed > 0;
        mesh.position.y = Kit.math.damp(mesh.userData.height || 0, isFlying ? 1.1 : 0, 14, dt);
        mesh.userData.height = mesh.position.y;
      });
      const puddles = table.patches.filter((patch) => patch.kind !== 'moss');
      puddles.slice(puddlesDrawn).forEach((patch) => {
        addPuddle(patch);
        puddlesDrawn += 1;
      });
    };

    /** A beetle that left the stump: it tumbles on a little way, down to the leaves or into the hollow. */
    const drop = (disc, cause) => {
      const mesh = makeBeetle(disc.seat, disc.traits, disc.radius);
      place(mesh, disc);
      const carry = cause === 'hole' ? 0.05 : 0.22;
      tween(mesh.position, { x: disc.x + disc.vx * carry + (cause === 'edge' ? disc.x * 0.16 : 0), z: disc.y + disc.vy * carry + (cause === 'edge' ? disc.y * 0.16 : 0) }, FALL_SECONDS, 'outCubic');
      tween(mesh.rotation, { y: mesh.rotation.y + 5, z: 2.4 }, FALL_SECONDS, 'linear');
      const size = cause === 'hole' ? 0.05 : disc.radius * 0.55;
      tween(mesh.scale, { x: size, y: size, z: size }, FALL_SECONDS, 'inCubic').then(() => ctx.scene.remove(mesh));
    };

    // ---- the thrower's marks: where the beetle may stand, the beetle that waits, the line it will take
    const rimMarks = make.instanced(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 10), make.unlit(COLORS.cream, { opacity: 0.6 }), RIM_MARKS);
    const aimDots = make.instanced(new THREE.CylinderGeometry(1, 1, 0.02, 14), make.unlit(COLORS.cream), AIM.dots);
    let waiting = null;
    let waitingKey = '';
    const hideInstances = (instances, count) => {
      Array.from({ length: count }, (_unused, index) => instances.place(index, 0, PARKED_Y, 0, 0));
      instances.commit();
    };

    /** Clears the thrower's marks. */
    const hideAim = () => {
      if (waiting) ctx.scene.remove(waiting);
      waiting = null;
      waitingKey = '';
      hideInstances(rimMarks, RIM_MARKS);
      hideInstances(aimDots, AIM.dots);
    };

    /**
     * Shows the beetle about to be thrown and, once pulled, the start of its path. The line grows with the pull and stops
     * short: how far a beetle runs is the skill, so it is felt and never drawn.
     * @param {Object} match
     * @param {{beetle: number, perch: number, angle: number, pull: number}} aim
     */
    const showAim = (match, aim) => {
      const { traits } = match.teams[match.turn][aim.beetle];
      const key = `${match.turn}:${aim.beetle}:${match.round}`;
      if (key !== waitingKey) {
        hideAim();
        waitingKey = key;
        waiting = makeBeetle(match.turn, traits, rules.statsOf(traits).radius);
        Array.from({ length: RIM_MARKS }, (_unused, index) => {
          const at = rules.perchPoint(match.turn, Kit.math.lerp(-TUNING.perchReach, TUNING.perchReach, index / (RIM_MARKS - 1)));
          rimMarks.place(index, at.x * 1.08, LIFT.mark, at.y * 1.08);
        });
        rimMarks.commit();
      }
      const at = rules.perchPoint(match.turn, aim.perch);
      const heading = rules.aimDirection(match.turn, aim.angle);
      place(waiting, { x: at.x - heading.x * aim.pull * DRAW_BACK, y: at.y - heading.y * aim.pull * DRAW_BACK, heading });
      const path = aim.pull > 0 ? Kit.line.measured(rules.trace(match, aim)) : null;
      const shown = path ? Math.min(path.total, Kit.math.lerp(AIM.shortest, AIM.longest, aim.pull)) : 0;
      Array.from({ length: AIM.dots }, (_unused, index) => {
        const along = (index + 2) * AIM.spacing;
        const point = along < shown ? path.at(along) : null;
        aimDots.place(index, point ? point.x : 0, point ? LIFT.aim : PARKED_Y, point ? point.y : 0, AIM.size * (1 - (0.5 * index) / AIM.dots));
      });
      aimDots.commit();
    };

    // ---- scoring: a ring that opens from the heart to the other side's best
    const reachRing = make.mesh(new THREE.RingGeometry(0.975, 1, 90).rotateX(-Math.PI / 2), make.unlit(COLORS.sap, { fresh: true }), { shadow: false });
    reachRing.visible = false;
    /** Opens the measuring ring to a radius, or hides it when given none. */
    const reach = (radius) => {
      reachRing.visible = radius !== undefined;
      if (!reachRing.visible) return;
      reachRing.position.y = LIFT.reach;
      reachRing.scale.setScalar(0.1);
      tween(reachRing.scale, { x: radius, z: radius }, 0.7, 'outCubic');
    };

    // ---- camera
    // The shell calls this again on every resize: as many units down the screen as make the span fit the stage.
    ctx.ortho((size) => {
      const { stage } = layoutOf();
      return (size.h * STAGE_SPAN) / Math.min(stage.w, stage.h);
    });
    ctx.camera.position.set(0, CAMERA_HEIGHT, 0);
    /** Turns the view so that seat 0 is at its own edge. */
    const setLayout = ({ isAcross }) => {
      // Up the screen is away from seat 0 on a tall screen; on a wide one seat 0 sits at the left, facing right.
      ctx.camera.up.set(isAcross ? 0 : -1, 0, isAcross ? -1 : 0);
      ctx.camera.lookAt(0, 0, 0);
    };

    /** The point of the wood under a point of the screen. @returns {{x: number, y: number}} */
    const toPlane = (nx, ny) => {
      const point = ctx.input.ground(0, nx, ny);
      return { x: point.x, y: point.z };
    };

    hideAim();
    return { setLayout, setStump, sync, drop, showAim, hideAim, reach, toPlane };
  };

  window.HEARTWOOD.view = { create };
})();
