/**
 * Heartwood: two people, one screen between them, eight beetles and a tree stump. Flick your beetles toward the dark
 * heart of the wood and shove the other side's away from it. Curling, with horns.
 *
 * Seconds (mastery): direction, weight and where on the rim to start from are all in one pull, the distance is never
 *   drawn, and a finger held down after the throw makes the beetle scurry the last stretch, for less than a second.
 * Minutes (decisions): which beetle to spend when (the last throw is worth the most), guard or strike, and a trait to
 *   grow between rounds from an offer both share, so each pick is also denied to the other side. Traits meet: a Bomber
 *   that is Winged lands behind a guard, a Firefly that is a Clawfoot must be dealt with, Syrup saves a Waxed throw.
 * Hours (the long arc): every finished match opens a new trait or a stump that plays differently, for nine matches, and
 *   the pair's record is kept.
 *
 * Owns:  the flow of a match on the screen: gestures and keys to throws, phases to words, sounds and pauses, saving.
 * Does not own: rules (heartwood-rules.js), numbers (heartwood-data.js), the scene (heartwood-view.js), markup
 *        (heartwood-hud.js), look (heartwood-theme.js). It has a page of its own: heartwood.html.
 */
(() => {
  const { TUNING, STUMPS, rules, bots, theme } = window.HEARTWOOD;
  const { clamp } = Kit.math;

  /**
   * How deep each player's strip is, pixels: on a tablet, a tall phone and a short one (by the screen's longer and shorter sides), and
   * as a column at a monitor.
   */
  const STRIP = { deep: 210, tabletSide: 700, depth: 150, shallow: 128, shortScreen: 700, uprightShare: 0.24, uprightLeast: 168, uprightMost: 250 };
  /** Pixels of pull for a full throw. A thumb's comfortable reach; it may run on over the player's own strip. */
  const PULL = { maxDrag: 150, minPull: 0.1, maxAngle: TUNING.widestAim };
  /** How fast held keys walk, aim (radians / s) and pull (share / s). */
  const KEYS = { walk: 0.8, aim: 0.8, pull: 0.55 };
  /** Seconds to read the wood after a round: before the count, between drops, and after it. */
  const COUNT = { before: 0.9, between: 0.42, after: 1.9 };
  /** Bump when the shape of a saved match changes: an older save is then dropped, not misread. */
  const SAVE_VERSION = 1;
  /** Contact speed that sounds and feels like the hardest hit, units / s. */
  const HARD_HIT = 9;
  /** When a beetle that left the wood lands, seconds. */
  const FALL_SECONDS = 0.5;
  /** A tap farther than this from the rim marks, units, is not meant for the rim. */
  const RIM_REACH = 1.5;

  const newSeed = () => Math.floor(Math.random() * 1e9);

  /** What each side reads while a throw is awaited: [the thrower, the other]. */
  const throwWords = (match, hasThrown) => {
    const isFirstRound = match.round === 1 && match.table.discs.length < 2;
    if (!hasThrown || isFirstRound) return ['Pull back, let go', 'Nearest the heart scores'];
    const isLast = match.left[0].length + match.left[1].length === 1;
    return [isLast ? 'The last throw' : 'Your throw', `${STUMPS.byId(match.stumpId).name}. ${STUMPS.byId(match.stumpId).text}`];
  };

  const stripDepthFor = ({ w, h }) => {
    if (Math.min(w, h) >= STRIP.tabletSide) return STRIP.deep;
    return Math.max(w, h) < STRIP.shortScreen ? STRIP.shallow : STRIP.depth;
  };

  /** The two ends and the stage between them, for a screen size. */
  const layoutOf = (size) =>
    Kit.facing.layout(size, {
      depth: stripDepthFor(size),
      uprightDepth: clamp(size.w * STRIP.uprightShare, STRIP.uprightLeast, STRIP.uprightMost),
      isFlat: window.matchMedia('(pointer: coarse)').matches,
    });

  const createGame = (ctx) => {
    const { input, sfx, fx, save } = ctx;
    const { signal } = Kit.ui;
    const view = window.HEARTWOOD.view.create(ctx, () => layoutOf(ctx.size));

    const record = save.get('record', { played: 0, wins: [0, 0] });
    const saved = save.get('match', null);
    let match = saved && saved.version === SAVE_VERSION ? saved.match : rules.create({ seed: newSeed(), played: record.played });

    /** The throw being prepared. */
    let aim = { beetle: 0, perch: 0, angle: 0, pull: 0 };
    let isAiming = false;
    let chosenTrait = null;
    let counted = null;
    let opened = [];
    let isBusy = false;
    let isFresh = match.round === 1 && match.table.discs.length === 0;
    let fresh = [0, 0];

    // ---- the picture the interface draws from

    const WORDS = {
      throw: () => throwWords(match, !isFresh),
      slide: () => ['Hold to scurry', ''],
      scored: () =>
        match.result.seat === null ? ['Nobody on the heart', 'Nobody on the heart'] : counted ? [`${counted} drop${counted === 1 ? '' : 's'}`, 'Not this time'] : ['Counting', 'Counting'],
      draft: () => [chosenTrait ? 'Now tap a beetle' : 'Pick a trait', 'You choose next'],
      over: () => ['You win', 'Well fought'],
    };
    const LIVE_SEAT = { throw: () => match.turn, slide: () => match.turn, scored: () => match.result.seat, draft: () => Kit.draft.picker(match.draft), over: () => rules.winnerOf(match) };

    /** Everything the two ends and the middle show, as one value. */
    const pictureOf = () => {
      const liveSeat = LIVE_SEAT[match.phase]();
      const [forLive, forOther] = WORDS[match.phase]();
      const isSecondPick = match.phase === 'draft' && match.draft.picks.length > 0;
      const other = isSecondPick ? 'Chosen' : forOther;
      return {
        phase: match.phase,
        teams: match.teams.map((team) => team.map(({ traits }) => ({ traits: [...traits] }))),
        left: match.left.map((beetles) => [...beetles]),
        // While drops are being counted the score still shows the old total plus what has been counted.
        scores: match.scores.map((score, seat) => (match.phase === 'scored' && seat === match.result.seat ? score - match.result.points + (counted || 0) : score)),
        words: [0, 1].map((seat) => (seat === liveSeat || liveSeat === null ? forLive : other)),
        liveSeat,
        selected: aim.beetle,
        chosenTrait,
        fresh,
        isFresh,
        opened,
        record,
        offer: match.draft ? match.draft.offer : [],
        winner: rules.winnerOf(match),
        isScurryShown: match.phase === 'slide',
      };
    };
    const picture = signal(pictureOf());
    const stamina = signal(1);
    const layout = signal(null);
    const redraw = () => (picture.value = pictureOf());
    const keep = () => save.set('match', { version: SAVE_VERSION, match });

    /** Sets the interface and the view out for the screen as it is now. */
    const measure = () => {
      layout.value = layoutOf(ctx.size);
      view.setLayout(layout.value);
    };

    // ---- phases

    /** Straight at the heart from where the beetle stands: a sensible aim before the player has one. */
    const angleHome = (perch) => -perch;

    /** Waits for a throw from the match's turn. */
    const awaitThrow = () => {
      const [beetle] = match.left[match.turn];
      aim = { beetle, perch: 0, angle: 0, pull: 0 };
      isAiming = false;
      view.showAim(match, aim);
      keep();
      redraw();
    };

    const throwBeetle = () => {
      const { pull } = aim;
      isFresh = false;
      isAiming = false;
      view.hideAim();
      rules.launch(match, aim);
      stamina.value = 1;
      sfx.play('whoosh', { pitch: 0.7 + pull * 0.6 });
      sfx.buzz(12);
      redraw();
    };

    /** Counts a round's drops one beetle at a time, then moves on. */
    const countRound = async () => {
      isBusy = true;
      counted = 0;
      fresh = [0, 0];
      redraw();
      view.reach(match.result.reach);
      await ctx.wait(COUNT.before);
      const scorers = match.result.counted.map((id) => match.table.discs.find((disc) => disc.id === id));
      // One after another, nearest first: each waits for the one before it.
      await scorers.reduce(
        (before, disc, index) =>
          before.then(() => {
            counted += disc.worth;
            fresh = [0, 1].map((seat) => (seat === disc.seat ? disc.worth : 0));
            fx.ring({ x: disc.x, y: 0.1, z: disc.y }, { color: 0xffc85a, size: 1.3, life: 0.5 });
            fx.burst({ x: disc.x, y: 0.5, z: disc.y }, { count: 10, colors: [0xffb52e, 0xffe2a0], speed: 3, life: 0.6, size: 0.12 });
            sfx.play('coin', { pitch: 0.8 + index * 0.12 });
            redraw();
            return ctx.wait(COUNT.between);
          }),
        Promise.resolve()
      );
      await ctx.wait(COUNT.after);
      view.reach();
      counted = null;
      fresh = [0, 0];
      rules.collect(match);
      isBusy = false;
      enter();
    };

    /** Books a finished match: the pair's record, and what it opened. */
    const finishMatch = () => {
      opened = rules.opensAfter(record.played);
      record.played += 1;
      record.wins[rules.winnerOf(match)] += 1;
      save.set('record', record);
      save.set('match', null);
      sfx.play('win');
      redraw();
    };

    const ENTER = {
      throw: awaitThrow,
      scored: countRound,
      draft: () => {
        keep();
        redraw();
      },
      over: finishMatch,
    };
    /** Does what the match's new phase begins with. */
    const enter = () => ENTER[match.phase]();

    /** Shows the round's stump and hands the turn over. */
    const beginRound = () => {
      view.setStump(match.stumpId);
      enter();
    };

    // ---- what the players do

    const actions = {
      select(beetle) {
        aim = { ...aim, beetle };
        view.showAim(match, aim);
        redraw();
      },
      choose(id) {
        chosenTrait = id;
        redraw();
      },
      canGrow: (seat, beetle, id) => rules.canGrow(match, seat, beetle, id),
      grow(beetle) {
        const { round } = match;
        rules.pick(match, chosenTrait, beetle);
        chosenTrait = null;
        sfx.play('perfect');
        if (match.round === round) enter();
        else beginRound();
      },
      again() {
        save.set('match', null);
        ctx.restart();
      },
    };

    const seatToThrow = () => layout.value.seats[match.turn];
    const canThrow = () => match.phase === 'throw' && !isBusy;

    /** A finger is down to aim: the title gives way to the wood. */
    const beginAim = () => {
      isAiming = true;
      isFresh = false;
      redraw();
    };

    /** Sets the aim from a pull and ticks under the finger as the power grows. */
    const setAim = (patch) => {
      const notchBefore = Math.floor(aim.pull * 10);
      aim = { ...aim, ...patch };
      if (Math.floor(aim.pull * 10) > notchBefore) sfx.buzz(4);
      view.showAim(match, aim);
    };

    input.onDrag(({ phase, tx, ty }) => {
      if (!canThrow()) return;
      if (phase === 'start') beginAim();
      if (!isAiming) return;
      const { x, y } = Kit.facing.toSeat(seatToThrow(), tx, ty);
      const { pull, angle, isArmed } = Kit.slingshot.read(x, y, PULL);
      if (phase === 'move') setAim({ pull: isArmed ? pull : 0, angle: isArmed ? angle : angleHome(aim.perch) });
      if (phase !== 'end') return;
      isAiming = false;
      if (isArmed) throwBeetle();
      else setAim({ pull: 0, angle: angleHome(aim.perch) });
    });

    /** Where on the rim a tap lands, as a perch, or null when it is not on the thrower's rim. */
    const perchAt = (nx, ny) => {
      const point = view.toPlane(nx, ny);
      const side = match.turn === 0 ? 1 : -1;
      const perch = Math.atan2(side * point.x, side * point.y);
      const isOnRim = Math.abs(Math.hypot(point.x, point.y) - TUNING.perchRadius) < RIM_REACH && Math.abs(perch) < TUNING.perchReach * 1.3;
      return isOnRim ? clamp(perch, -TUNING.perchReach, TUNING.perchReach) : null;
    };

    input.onTap(({ nx, ny, time }) => {
      if (!canThrow()) return;
      // A tap without a time came from the space bar: it lets go of a pull made with the arrows.
      if (time === undefined) {
        if (aim.pull >= PULL.minPull) throwBeetle();
        return;
      }
      const perch = perchAt(nx, ny);
      if (perch === null) return;
      sfx.play('tap');
      setAim({ perch, angle: angleHome(perch), pull: 0 });
    });

    /** Arrow keys: along the rim until a pull begins, then the aim. */
    const steerByKeys = (dt) => {
      const { stick, pointer } = input;
      if (pointer.down || !stick.active) return;
      const pull = clamp(aim.pull - stick.y * KEYS.pull * dt);
      if (aim.pull > 0 || pull > 0) setAim({ pull, angle: clamp(aim.angle + stick.x * KEYS.aim * dt, -TUNING.widestAim, TUNING.widestAim) });
      else {
        const perch = clamp(aim.perch + stick.x * KEYS.walk * dt, -TUNING.perchReach, TUNING.perchReach);
        setAim({ perch, angle: angleHome(perch) });
      }
    };

    // ---- what the table says

    const HEARD = {
      hit: ({ speed, x, y }) => {
        const force = clamp(speed / HARD_HIT);
        sfx.tone({ freq: 620 - force * 300, to: 170, dur: 0.05 + force * 0.05, type: 'triangle', vol: 0.12 + force * 0.4 });
        sfx.play('thud', { pitch: 1.5 - force * 0.5, vol: 0.25 + force * 0.75 });
        fx.burst({ x, y: 0.5, z: y }, { count: 4 + Math.round(force * 14), colors: [0xffe9c2, 0xd9a066], speed: 2 + force * 5, life: 0.4, size: 0.09 });
        fx.shake(force * 0.42);
        if (force > 0.55) fx.hitstop(force * 60);
        sfx.buzz(8 + force * 24);
      },
      peg: ({ speed, x, y }) => {
        sfx.tone({ freq: 420, to: 260, dur: 0.07, type: 'square', vol: 0.08 + clamp(speed / HARD_HIT) * 0.12 });
        fx.burst({ x, y: 0.4, z: y }, { count: 5, color: 0x9a5a30, speed: 2.5, life: 0.35, size: 0.08 });
      },
      lost: ({ disc, cause }) => {
        view.drop(disc, cause);
        sfx.play('whoosh', { pitch: 0.6 });
        ctx.wait(FALL_SECONDS).then(() => {
          sfx.play('thud', { pitch: 0.6, vol: 0.5 });
          if (cause === 'edge') fx.burst({ x: disc.x * 1.25, y: -1.5, z: disc.y * 1.25 }, { count: 14, colors: [0x8a3d1c, 0xb4642a, 0x6b4a22], speed: 2.6, life: 0.8, size: 0.2 });
        });
      },
      rest: ({ disc }) => {
        if (!disc.traits.includes('bomber') || disc.id !== match.thrown) return;
        sfx.play('boom', { vol: 0.6 });
        fx.ring({ x: disc.x, y: 0.1, z: disc.y }, { color: 0xff8a2a, size: 2.4, life: 0.4 });
        fx.shake(0.45);
      },
    };

    const isUrging = () => input.pointer.down || input.stick.active;

    ctx.on('resize', measure);
    measure();
    window.HEARTWOOD.hud.mount(ctx.ui, { layout, picture, stamina, actions });
    beginRound();

    return {
      update(dt, time) {
        if (canThrow()) steerByKeys(dt);
        if (match.phase === 'slide') {
          const isScurrying = isUrging() && match.stamina > 0;
          rules.advance(match, dt, { isScurrying, onEvent: (event) => HEARD[event.type](event) });
          stamina.value = match.stamina / TUNING.scurrySeconds;
          const runner = isScurrying && match.table.discs.find((disc) => disc.id === match.thrown && !disc.isDone);
          if (runner) {
            fx.burst({ x: runner.x, y: 0.1, z: runner.y }, { count: 1, color: 0xffe9c2, speed: 1, life: 0.3, size: 0.09 });
            sfx.play('click', { pitch: 2.4, vol: 0.5, gap: 0.05 });
          }
          if (match.phase !== 'slide') enter();
        }
        view.sync(match.table, time, dt);
      },
      debugState: () => ({
        phase: match.phase,
        turn: match.turn,
        round: match.round,
        scores: [...match.scores],
        stump: match.stumpId,
        isBusy,
        discs: match.table.discs.length,
        left: match.left.map((beetles) => beetles.length),
        aim: { ...aim },
        stamina: match.stamina,
        played: record.played,
      }),
      tools: {
        /** Throws for whoever's turn it is, as a finger would. */
        throwAt: (patch) => {
          aim = { ...aim, ...patch };
          throwBeetle();
        },
        /** Takes up a match given as data: a playtest can start anywhere. */
        take: (next) => {
          match = next;
          isFresh = false;
          beginRound();
        },
        match: () => match,
        actions,
      },
    };
  };

  Kit.register({
    id: 'heartwood',
    name: 'Heartwood',
    tagline: 'Two players, one stump, eight beetles',
    hook: 'Every finished match opens a trait or a stump',
    color: '#ffb52e',
    order: 1,
    theme,
    headless: { TUNING, rules, bots, progression: bots.progression },
    create: createGame,
  });
})();
