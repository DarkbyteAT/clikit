/**
 * Page test of the viewers screen (kit/viewer-show.js): what each viewer is sent, pressed and read back the way a
 * person would.
 *
 * Owns:  the checks of the `viewers` screen: the referee's board holds the hidden piece and the viewer's part of the
 *        page holds nothing of it (its words, its piece buttons, its markup); moving the hidden piece moves it on the
 *        referee's board, leaves the viewer's digest as it was and says "Equal"; moving a seen piece changes the
 *        digest and says so; switching viewer shows the other viewer's view (its own piece's bar figures, and not
 *        the first viewer's); opening the door lets the viewer see more cells, and shutting it again leaves what
 *        it saw there remembered, and the lantern behind the store room's curtain is not sent to her (sight stops at a
 *        thin wall) while the hall lamp is; the referee locking the vault door leaves the viewer's bytes as they were, the
 *        viewer is sent that door as shut while the referee's part says locked, and unlocking it leaves the bytes
 *        as they were too; every button is a finger wide; nothing is wider than the window.
 * Does not own: the browser, the window sizes or the counting (tools/test-pages.js), or the model's promise
 *        (tools/test-viewer-view.js).
 *
 * Run: node tools/test-pages.js --only viewers [--shots <dir>]
 */
'use strict';

/** Smallest size of anything a finger presses, CSS pixels (the kit's --ui-hit). */
const MIN_HIT_PX = 44;
/** Room for a browser's rounding when a box is measured against the window, CSS pixels. */
const ROUNDING_PX = 0.5;
/** Real milliseconds for a board to draw again after the page hands it new data, on a loaded machine. */
const REDRAW_MS = 600;
/** The hidden piece of the screen's made-up cellar, by name and by id: neither may reach a viewer's part of the page. */
const HIDDEN_PIECE = { name: 'Sentry', id: 'sentry' };
/** Each viewer's switch button, its own piece, and the bar figures only its owner is sent. */
const VIEWERS = {
  ann: { name: 'Ann', button: 'Ann (Scout)', pieceId: 'scout', barLabel: '8/10' },
  bo: { name: 'Bo', button: 'Bo (Guard)', pieceId: 'guard', barLabel: '5/10' },
};
/** The lights of the cellar as the page names them: the hall lamp in Ann's sight, the lantern behind the curtain in no player's. */
const LIGHTS = { seen: 'Hall lamp', behindCurtain: 'Store lantern' };
/** The door only the referee locks, as both parts of the page name it with its state. */
const VAULT = { label: 'Vault door', lock: 'Lock the vault door', unlock: 'Unlock the vault door', looksTo: 'Vault door: shut', is: 'Vault door: locked' };
/** The two parts of the page: the referee's board and the chosen viewer's. */
const PARTS = { viewer: '.viewers-show [data-part="viewer"]', referee: '.viewers-show [data-part="referee"]' };

/**
 * Everything the checks read from the screen, as plain data.
 * @param {Object} page  a Playwright page
 * @returns {Promise<Object>}
 */
const readScreen = (page) =>
  page.evaluate(
    ({ parts, hiddenId }) => {
      const viewer = document.querySelector(parts.viewer);
      const referee = document.querySelector(parts.referee);
      const words = (element) => (element ? element.textContent.replace(/\s+/g, ' ').trim() : null);
      const piecesOf = (element) => [...element.querySelectorAll('[data-piece]')].map((piece) => ({ id: piece.getAttribute('data-piece'), label: piece.getAttribute('aria-label') || '' }));
      // Where the hidden piece is drawn, from the corner of the referee's board, so a scroll of the page does not count.
      const hiddenButton = referee.querySelector('[data-piece="' + hiddenId + '"]');
      const refereeBoard = referee.querySelector('.ui-board').getBoundingClientRect();
      const hiddenBox = hiddenButton ? hiddenButton.getBoundingClientRect() : null;
      return {
        heading: words(viewer.querySelector('h3')),
        digest: words(viewer.querySelector('.viewers-digest')),
        size: words(viewer.querySelector('.viewers-size')),
        seen: Number(words(viewer.querySelector('.viewers-seen'))),
        verdict: words(viewer.querySelector('.viewers-verdict')),
        viewerText: viewer.textContent,
        viewerMarkup: viewer.innerHTML,
        viewerPieces: piecesOf(viewer),
        refereePieces: piecesOf(referee),
        refereeChange: words(referee.querySelector('.viewers-change')),
        viewerDoors: words(viewer.querySelector('.viewers-doors')),
        refereeDoors: words(referee.querySelector('.viewers-doors')),
        viewerLights: words(viewer.querySelector('.viewers-lights')),
        refereeLights: words(referee.querySelector('.viewers-lights')),
        hiddenAt: hiddenBox ? { x: Math.round(hiddenBox.left - refereeBoard.left), y: Math.round(hiddenBox.top - refereeBoard.top) } : null,
      };
    },
    { parts: PARTS, hiddenId: HIDDEN_PIECE.id },
  );

/**
 * What of the hidden piece is in the viewer's part of the page: its button, its name in the words or a piece's
 * spoken label, its id anywhere in the markup.
 * @param {Object} facts  from readScreen
 * @returns {string[]} what was found; empty when nothing was
 */
const hiddenTraces = (facts) => {
  const traces = [];
  if (facts.viewerPieces.some((piece) => piece.id === HIDDEN_PIECE.id)) traces.push('a piece button');
  if (facts.viewerText.includes(HIDDEN_PIECE.name)) traces.push('its name in the words');
  if (facts.viewerPieces.some((piece) => piece.label.includes(HIDDEN_PIECE.name))) traces.push('its name in a spoken label');
  if (facts.viewerMarkup.toLowerCase().includes(HIDDEN_PIECE.id)) traces.push('its id in the markup');
  return traces;
};

/** The spoken label of a piece of the viewer's board, or null when the board has no such piece. */
const labelOf = (facts, pieceId) => {
  const piece = facts.viewerPieces.find((candidate) => candidate.id === pieceId);
  return piece ? piece.label : null;
};

/**
 * Buttons of the screen smaller than a finger, and anything outside a board that reaches past the window's sides.
 * A board clips what it draws, so its own box is measured and not the names inside it.
 * @param {Object} page
 * @returns {Promise<{small: string[], outside: string[], pageWidth: number, windowWidth: number}>}
 */
const readSizes = (page) =>
  page.evaluate(
    ({ least, rounding }) => {
      const isShown = (element) => element.getClientRects().length > 0;
      const nameOf = (element, box) => (element.className || element.tagName) + ' ' + Math.round(box.left) + '..' + Math.round(box.right) + ' ' + Math.round(box.width) + 'x' + Math.round(box.height);
      const small = [...document.querySelectorAll('.viewers-show .ui-button')]
        .filter(isShown)
        .map((element) => ({ element, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width < least || box.height < least)
        .map(({ element, box }) => nameOf(element, box));
      const outside = [...document.querySelectorAll('.viewers-show *')]
        .filter((element) => isShown(element) && !(element.parentElement && element.parentElement.closest('.ui-board')))
        .map((element) => ({ element, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.left < -rounding || box.right > innerWidth + rounding))
        .map(({ element, box }) => nameOf(element, box));
      return { small, outside, pageWidth: document.scrollingElement.scrollWidth, windowWidth: innerWidth };
    },
    { least: MIN_HIT_PX, rounding: ROUNDING_PX },
  );

/** Press a button of the screen by its name, as a person would, and wait for the boards to draw again. */
const pressButton = async (page, settle, name) => {
  await page.getByRole('button', { name, exact: true }).click();
  await settle(REDRAW_MS);
};

/** On a phone the viewer's part is below the fold: bring it into view before a picture of it is taken. */
const showViewerPart = async (page, size) => {
  if (size.width < size.height) await page.locator(PARTS.viewer).scrollIntoViewIfNeeded();
};

/**
 * The checks of the doors and the lights, from Ann's view after the pieces moved: the cellar door opened and shut,
 * the curtain stopping sight, and the vault door locked and unlocked by the referee.
 * @param {Object} run          what test-pages hands the checks: page, check, shot, settle, size
 * @param {Object} seenMoved    the screen as read after the seen piece moved
 * @returns {Promise<void>}
 */
const doorChecks = async ({ page, check, shot, settle, size }, seenMoved) => {
    await pressButton(page, settle, VIEWERS.ann.button);
    const backToAnn = await readScreen(page);
    await pressButton(page, settle, 'Open the door');
    const doorOpen = await readScreen(page);
    await showViewerPart(page, size);
    await shot('door-open');
    check('switching back shows the same bytes Ann was sent', backToAnn.digest === seenMoved.digest, [seenMoved.digest, backToAnn.digest]);
    check('opening the door lets Ann see more cells, and changes her digest', doorOpen.seen > backToAnn.seen && doorOpen.digest !== backToAnn.digest, [backToAnn.seen, doorOpen.seen]);
    check("with the door open, still nothing of the hidden piece is in Ann's part", hiddenTraces(doorOpen).length === 0, hiddenTraces(doorOpen));
    // The curtain is a thin wall on cell boundaries: sight stops at it, so the lantern behind it is not sent, while the lamp she sees is.
    check('with the door open, Ann is sent the hall lamp and not the lantern behind the curtain', (doorOpen.viewerLights || '').includes(LIGHTS.seen) && !(doorOpen.viewerLights || '').includes(LIGHTS.behindCurtain), doorOpen.viewerLights);
    check("the referee's part names the lantern behind the curtain", (doorOpen.refereeLights || '').includes(LIGHTS.behindCurtain), doorOpen.refereeLights);

    // Shut again, Ann sees what she saw before the door opened, and is sent the store room as she remembers it.
    await pressButton(page, settle, 'Shut the door');
    const doorShut = await readScreen(page);
    await showViewerPart(page, size);
    await shot('door-shut');
    check('shutting the door takes Ann back to the cells she saw before', doorShut.seen === backToAnn.seen, [backToAnn.seen, doorShut.seen]);
    check('what Ann remembers of the store room is still sent once the door is shut', doorShut.digest !== backToAnn.digest && doorShut.digest !== doorOpen.digest, [backToAnn.digest, doorOpen.digest, doorShut.digest]);

    // The referee locks the vault door: a player is sent it as shut, so Ann's bytes do not change; the referee is sent locked.
    await pressButton(page, settle, VAULT.lock);
    const locked = await readScreen(page);
    await showViewerPart(page, size);
    await shot('vault-locked');
    check("locking the vault door leaves Ann's digest and size as they were", locked.digest === doorShut.digest && locked.size === doorShut.size && (locked.verdict || '').startsWith('Equal'), [doorShut.digest, locked.digest, locked.verdict]);
    check('Ann is sent the vault door as shut while it is locked', (locked.viewerDoors || '').includes(VAULT.looksTo), locked.viewerDoors);
    check("the referee's part says the vault door is locked", (locked.refereeDoors || '').includes(VAULT.is), locked.refereeDoors);
    await pressButton(page, settle, VAULT.unlock);
    const unlocked = await readScreen(page);
    check("unlocking the vault door leaves Ann's digest as it was, and the referee's part says shut", unlocked.digest === doorShut.digest && (unlocked.refereeDoors || '').includes(VAULT.looksTo), [unlocked.digest, unlocked.refereeDoors]);

};

module.exports = {
  screen: 'viewers',
  checks: async ({ page, check, shot, settle, size }) => {
    await settle(REDRAW_MS);
    const start = await readScreen(page);
    await shot('start');
    check('the referee is drawn the hidden piece', start.refereePieces.some((piece) => piece.id === HIDDEN_PIECE.id), start.refereePieces);
    check("nothing of the hidden piece is in Ann's part of the page", hiddenTraces(start).length === 0, hiddenTraces(start));
    check("Ann's board holds her own piece with its bar figures", (labelOf(start, VIEWERS.ann.pieceId) || '').includes(VIEWERS.ann.barLabel), labelOf(start, VIEWERS.ann.pieceId));
    check("Ann's board holds Bo's piece without its bar figures", !(labelOf(start, VIEWERS.bo.pieceId) || VIEWERS.bo.barLabel).includes(VIEWERS.bo.barLabel), labelOf(start, VIEWERS.bo.pieceId));
    check('a digest is shown', /^[0-9a-f]{14}$/.test(start.digest || ''), start.digest);

    await pressButton(page, settle, 'Move the hidden piece');
    const hiddenMoved = await readScreen(page);
    await showViewerPart(page, size);
    await shot('hidden-moved');
    check("moving the hidden piece moves it on the referee's board", JSON.stringify(hiddenMoved.hiddenAt) !== JSON.stringify(start.hiddenAt) && hiddenMoved.hiddenAt !== null, [start.hiddenAt, hiddenMoved.hiddenAt]);
    check("moving the hidden piece says so on the referee's part", hiddenMoved.refereeChange !== start.refereeChange, hiddenMoved.refereeChange);
    check("moving the hidden piece leaves Ann's digest and size as they were", hiddenMoved.digest === start.digest && hiddenMoved.size === start.size, [start.digest, hiddenMoved.digest]);
    check('the screen says "Equal" in words', (hiddenMoved.verdict || '').startsWith('Equal'), hiddenMoved.verdict);
    check("still nothing of the hidden piece is in Ann's part", hiddenTraces(hiddenMoved).length === 0, hiddenTraces(hiddenMoved));

    await pressButton(page, settle, 'Move a seen piece');
    const seenMoved = await readScreen(page);
    await showViewerPart(page, size);
    await shot('seen-moved');
    check("moving a seen piece changes Ann's digest", seenMoved.digest !== hiddenMoved.digest, [hiddenMoved.digest, seenMoved.digest]);
    check('the screen says it changed, and where', (seenMoved.verdict || '').startsWith('Changed') && seenMoved.verdict.includes('pieces'), seenMoved.verdict);

    await pressButton(page, settle, VIEWERS.bo.button);
    const asBo = await readScreen(page);
    await showViewerPart(page, size);
    await shot('bo');
    check("switching viewer shows Bo's board", (asBo.heading || '').startsWith(VIEWERS.bo.name) && asBo.digest !== seenMoved.digest, [asBo.heading, asBo.digest]);
    check("Bo's board holds his own piece's bar figures and not Ann's", (labelOf(asBo, VIEWERS.bo.pieceId) || '').includes(VIEWERS.bo.barLabel) && !(labelOf(asBo, VIEWERS.ann.pieceId) || VIEWERS.ann.barLabel).includes(VIEWERS.ann.barLabel), [labelOf(asBo, VIEWERS.bo.pieceId), labelOf(asBo, VIEWERS.ann.pieceId)]);
    check("nothing of the hidden piece is in Bo's part", hiddenTraces(asBo).length === 0, hiddenTraces(asBo));

    await doorChecks({ page, check, shot, settle, size }, seenMoved);

    const sizes = await readSizes(page);
    check('every button is a finger wide', sizes.small.length === 0, sizes.small);
    check('nothing is wider than the window', sizes.outside.length === 0 && sizes.pageWidth <= sizes.windowWidth, { outside: sizes.outside.slice(0, 4), pageWidth: sizes.pageWidth, windowWidth: sizes.windowWidth });
  },
};
