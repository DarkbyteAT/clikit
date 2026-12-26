/**
 * Kit draft: taking turns to pick from one shared, face-up offer.
 *
 * Owns:  `Kit.draft.deal` (some rows and an order of pickers -> a draft), `picker` (whose turn), `take` (a pick) and
 *        `isDone`. A pick is gone for everyone after it, so choosing also means denying.
 * Does not own: what a row is or does, how many a build may hold, which rows are worth offering (`weightOf`) or drawing it.
 *
 * A draft is plain data and `take` returns a new one, so it can be saved, sent over `Kit.net` or searched by a bot.
 * For a private offer to one player use `Kit.upgrades.offer`.
 *
 * Pure (no DOM): runs in node and is unit-tested by tools/test-kit.js.
 */
(() => {
  /**
   * @typedef {Object} Draft
   * @property {string[]} offer ids still on the table, in the order they were dealt
   * @property {number[]} order who picks, first to last (a player may appear more than once)
   * @property {Array<{player: number, id: string}>} picks what has been taken, in order
   */

  /**
   * Deals a shared offer.
   * @param {Array<{id: string, weight?: number}>} rows what may be offered; each is dealt at most once
   * @param {Object} options
   * @param {number[]} options.order who picks, first to last. Letting whoever is behind go first is a gentle way back in
   * @param {number} [options.count] cards dealt (default one more than there are picks, so the last picker still chooses);
   *   fewer when there are not enough rows
   * @param {{weighted: function(Object[]): Object}} options.rng a `Kit.rng`, so a saved match deals the same again
   * @returns {Draft}
   * @throws {Error} when there are fewer rows than picks
   * @complexity O(rows x count) time
   * @example Kit.draft.deal(TRAITS, { order: [loser, winner], rng: Kit.rng(seed) })
   */
  const deal = (rows, { order, count = order.length + 1, rng }) => {
    if (rows.length < order.length) throw new Error(`Kit.draft.deal: ${rows.length} rows cannot serve ${order.length} picks. Offer more rows or shorten \`order\`.`);
    const offer = Array.from({ length: Math.min(count, rows.length) }).reduce((dealt) => [...dealt, rng.weighted(rows.filter((row) => !dealt.includes(row.id))).id], []);
    return { offer, order: [...order], picks: [] };
  };

  /** Has everyone picked? @param {Draft} draft @returns {boolean} */
  const isDone = (draft) => draft.picks.length >= draft.order.length;

  /** Whose pick it is, or null when the draft is done. @param {Draft} draft @returns {?number} */
  const picker = (draft) => (isDone(draft) ? null : draft.order[draft.picks.length]);

  /**
   * The current picker takes a card.
   * @param {Draft} draft not changed
   * @param {string} id
   * @returns {Draft} the draft after the pick
   * @throws {Error} when the draft is over or the card is not on offer
   */
  const take = (draft, id) => {
    if (isDone(draft)) throw new Error('Kit.draft.take: every pick has been made. Check Kit.draft.isDone(draft) first.');
    if (!draft.offer.includes(id)) throw new Error(`Kit.draft.take: "${id}" is not on offer (on offer: ${draft.offer.join(', ')}).`);
    return { ...draft, offer: draft.offer.filter((offered) => offered !== id), picks: [...draft.picks, { player: picker(draft), id }] };
  };

  Kit.draft = { deal, picker, take, isDone };
})();
