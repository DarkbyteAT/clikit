/**
 * Heartwood data: every number and every row of the game. Tuning happens here.
 *
 * Owns:  the measures of the stump, beetles and throws (`TUNING`), the traits a beetle can grow (`TRAITS`) and the
 *        stumps a round is played on (`STUMPS`), each with how many finished matches open it.
 * Does not own: what a trait's effect does (heartwood-rules.js `EFFECTS`), how anything looks or sounds.
 *
 * Units: a stump is 5 units in radius and a plain beetle about half a unit; speeds are units / s.
 */
(() => {
  const TUNING = Object.freeze({
    stumpRadius: 5,
    /** The dark middle: a beetle must touch it to score. */
    heartRadius: 2.7,
    /** Deceleration of a plain beetle on plain wood: a throw to the heart takes about a second and a half. */
    friction: 5,
    beetlesEach: 4,
    traitsEach: 2,
    /** Drops of sap that win the match: five or six rounds, under ten minutes. */
    targetScore: 5,
    /** After this many rounds the leader wins; a tie plays on. */
    mostRounds: 10,
    /** Where a beetle waits to be thrown: its distance from the heart, and how far round the rim it may walk, radians. */
    perchRadius: 4.35,
    perchReach: 0.85,
    /** Throw speed at the lightest armed pull and at a full one. Full crosses the stump and falls off the far side. */
    slowest: 2.2,
    fastest: 11.2,
    /** The widest aim either side of straight ahead, radians. */
    widestAim: 1.25,
    /** Scurrying: the share of friction a running beetle cancels, and how many seconds of it one throw has. */
    scurryEase: 0.55,
    scurrySeconds: 0.9,
  });

  /** A beetle before any trait. `worth` is how many drops it scores. */
  const BEETLE = Object.freeze({ radius: 0.52, mass: 1, grip: 1, bounce: 0.55, power: 1, worth: 1 });

  /**
   * @typedef {Object} TraitRow
   * @property {string} id
   * @property {string} name at most ten letters: it must fit under a beetle on a phone
   * @property {string} text what it does, in one short sentence
   * @property {number} color 0xRRGGBB, its mark on the beetle and on its card
   * @property {Object} [mods] a `Kit.stats` modifier spec over `BEETLE`
   * @property {string} [effect] a key of `EFFECTS` in heartwood-rules.js
   * @property {number} [amount] the effect's strength, in the unit its effect names
   * @property {number} [reach] how far the effect reaches, units
   * @property {number} since finished matches before it can be offered
   */

  /** @type {TraitRow[]} */
  const TRAITS = [
    { id: 'ironback', name: 'Ironback', text: 'Heavy. Shoves hard, tires sooner.', color: 0x8f9bb0, mods: { mass: { mul: 1.28 }, power: { mul: 0.88 } }, since: 0 },
    { id: 'waxed', name: 'Waxed', text: 'Glides a long way on a light flick.', color: 0xfff1a8, mods: { grip: { mul: 0.66 } }, since: 0 },
    { id: 'clawfoot', name: 'Clawfoot', text: 'Digs in when it stops. Hard to move.', color: 0x9a6bff, effect: 'digIn', amount: 1.5, since: 0 },
    { id: 'broad', name: 'Broad', text: 'A wide shell that blocks the way.', color: 0x5fd3a4, mods: { radius: { mul: 1.26 }, mass: { mul: 1.08 } }, since: 0 },
    { id: 'winged', name: 'Winged', text: 'Flies over the first beetle it meets.', color: 0xbfe9ff, effect: 'hop', since: 0 },
    { id: 'bomber', name: 'Bomber', text: 'Bursts where it stops. Pushes all away.', color: 0xff8a2a, effect: 'burst', amount: 4.6, reach: 2.4, since: 0 },
    { id: 'sapnose', name: 'Sapnose', text: 'Bends toward the heart as it slides.', color: 0xffc83d, effect: 'home', amount: 2, since: 0 },
    { id: 'hornlock', name: 'Hornlock', text: 'Stops dead where it hits.', color: 0xe6e0d0, mods: { bounce: { add: 0.3 } }, effect: 'plant', since: 0 },
    { id: 'springer', name: 'Springer', text: 'Kicks. Whatever it hits flies off.', color: 0xff5fa2, mods: { bounce: { add: 0.85 } }, since: 1 },
    { id: 'syrupy', name: 'Syrupy', text: 'Leaves a sticky puddle where it stops.', color: 0xd9861a, effect: 'puddle', amount: 2.3, reach: 1.2, since: 2 },
    { id: 'firefly', name: 'Firefly', text: 'Scores two drops, not one.', color: 0xd8ff5a, mods: { worth: { add: 1 }, mass: { mul: 0.95 } }, since: 4 },
    { id: 'roller', name: 'Roller', text: 'Gains weight as it goes, then sheds it.', color: 0x6b4a2f, effect: 'gather', amount: 0.11, since: 5 },
    { id: 'brood', name: 'Brood', text: 'Leaves a small one behind it.', color: 0xffb3c7, effect: 'hatch', since: 7 },
    { id: 'shepherd', name: 'Shepherd', text: 'Calls your others nearer the heart.', color: 0x7be0e0, effect: 'call', amount: 0.75, since: 8 },
  ];

  /**
   * @typedef {Object} StumpRow
   * @property {string} id
   * @property {string} name
   * @property {string} text what is different about it
   * @property {{sap: string, heart: string, ring: string, bark: number}} wood colours of the pale wood, the dark heart,
   *   the ring lines, and the bark
   * @property {Array<{x: number, y: number, radius: number, grip: number, kind: string}>} [patches]
   * @property {Array<{x: number, y: number, radius: number}>} [pegs]
   * @property {Array<{x: number, y: number, radius: number}>} [holes]
   * @property {number} since finished matches before it can come up
   */

  /** A feature and its mirror through the heart, so neither side has the better end. */
  const bothSides = (feature) => [feature, { ...feature, x: -feature.x, y: -feature.y }];

  /** @type {StumpRow[]} */
  const STUMPS = [
    { id: 'oak', name: 'Old oak', text: 'Bare and even.', wood: { sap: '#efcf96', heart: '#b8622c', ring: '#8a4a22', bark: 0x5b3a26 }, since: 0 },
    {
      id: 'pine',
      name: 'Knotty pine',
      text: 'Two hard knots to bank off.',
      wood: { sap: '#f4dca4', heart: '#cf7d35', ring: '#a65f2a', bark: 0x7a4526 },
      pegs: bothSides({ x: 2.1, y: 1.2, radius: 0.42, bounce: 0.9 }),
      since: 0,
    },
    {
      id: 'birch',
      name: 'Mossy birch',
      text: 'Moss slows whoever crosses it.',
      wood: { sap: '#f1e2c4', heart: '#bd7a4c', ring: '#96603c', bark: 0xcfc6b4 },
      patches: bothSides({ x: 1.7, y: 2.7, radius: 1.05, grip: 2, kind: 'moss' }),
      since: 0,
    },
    {
      id: 'ash',
      name: 'Rainy ash',
      text: 'Puddles. Slick as glass.',
      wood: { sap: '#e6cfa0', heart: '#a86a3d', ring: '#7f4d2c', bark: 0x6d6a5c },
      patches: bothSides({ x: -1.9, y: 1.9, radius: 1.2, grip: 0.35, kind: 'rain' }),
      since: 3,
    },
    {
      id: 'elm',
      name: 'Hollow elm',
      text: 'Two holes. Do not fall in.',
      wood: { sap: '#e9c58c', heart: '#a04f2b', ring: '#74371f', bark: 0x4c3a30 },
      holes: bothSides({ x: 2.7, y: 0, radius: 0.62 }),
      since: 6,
    },
    {
      id: 'yew',
      name: 'Witch yew',
      text: 'Knots, moss, and a tight way through.',
      wood: { sap: '#f0c39a', heart: '#a93f2c', ring: '#7c2a20', bark: 0x6a3228 },
      pegs: bothSides({ x: 1.05, y: 2.5, radius: 0.36, bounce: 0.9 }),
      patches: bothSides({ x: -1.6, y: 2.2, radius: 0.95, grip: 2, kind: 'moss' }),
      since: 9,
    },
  ];

  window.HEARTWOOD = { TUNING, BEETLE, TRAITS: Kit.table(TRAITS), STUMPS: Kit.table(STUMPS) };
})();
