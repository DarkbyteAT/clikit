#!/usr/bin/env bun
/**
 * Component tests: the behaviour of kit/ui/ in a real browser, driven the way a person would (finger drags,
 * key presses, clicks), on the menu and on the component gallery.
 *
 * Owns:  the checks a pure unit test cannot make: an element scrolls under a finger, focus stays inside a dialog
 *        and returns to its opener, arrow keys move between tabs and options, queues hold back a burst, every
 *        control is at least 44px, and the legacy `ctx.ui` modals still behave on top of the native dialog.
 * Does not own: the pure rules (tools/test-kit.js covers kit/ui/logic.js) or game smoke (tools/smoke.js).
 *
 *   bun tools/test-ui.js                 run every check (one browser; waits for a machine-wide slot)
 *   bun tools/test-ui.js --shots <dir>   also save screenshots of the states it passes through
 *
 * Exit code 1 when any check fails. A check prints `ok` or `FAIL` with what was seen.
 */
'use strict';

const path = require('path');
const { openArcade } = require('./dev/browser');
const { touchDrag, explainDrag, MENU_SCROLLER } = require('./touch-scroll');

/** Smallest acceptable size of anything a finger presses, CSS pixels (kit/ui token --ui-hit). */
const MIN_HIT_PX = 44;
/** Real milliseconds for a click's effects (a re-render, a dialog opening) to land on a loaded machine. */
const SETTLE_MS = 250;
/** How many moves the sideways finger drag of the two-way pane is sent as: enough that the browser sees a drag, not a jump. */
const SIDEWAYS_DRAG_STEPS = 8;

const args = process.argv.slice(2);
const shotsDir = args.includes('--shots') ? path.resolve(args[args.indexOf('--shots') + 1]) : null;

const failures = [];
let checkCount = 0;
/** Records one check. */
const check = (name, passed, seen = '') => {
  checkCount += 1;
  if (!passed) failures.push(name);
  console.log(`  ${passed ? 'ok  ' : 'FAIL'} ${name}${passed || seen === '' ? '' : ' (saw: ' + JSON.stringify(seen) + ')'}`);
};

async function main() {
  const session = await openArcade({ landscape: args.includes('--landscape') });
  const { page } = session;
  const settle = () => page.waitForTimeout(SETTLE_MS);
  const shot = async (name) => shotsDir && page.screenshot({ path: path.join(shotsDir, name + '.png') });
  /** Presses an element through the DOM (works for anything not hidden, wherever layout put it), then settles. */
  const press = async (selector) => {
    const found = await page.evaluate((query) => {
      const element = document.querySelector(query);
      if (element) element.click();
      return Boolean(element);
    }, selector);
    await settle();
    return found;
  };
  const read = (expression) => page.evaluate(expression);
  /** Checks a finger drag scrolls (or, with `expected` false, does not scroll) an element. */
  const checkDrag = async (name, selector, expected = true) => {
    const report = await touchDrag(page, selector);
    const failure = explainDrag(selector, report);
    check(name, (failure === null) === expected, failure || report);
    return report;
  };

  // ---- menu ----
  await shot('menu');
  await checkDrag('menu: the list of games scrolls under a finger', MENU_SCROLLER);
  const menuFacts = await read(`(() => {
    const cards = [...document.querySelectorAll('#cards .ui-card')];
    const tagline = cards[0] && cards[0].querySelector('.ui-card-body span');
    return { count: cards.length, listed: Kit.listed().length, workbenchCards: Kit.games.filter((screen) => screen.kind === 'workbench' && document.getElementById('card-' + screen.id)).length, shortest: Math.min(...cards.map((card) => card.getBoundingClientRect().height)),
      taglineShown: Boolean(tagline && tagline.getBoundingClientRect().height > 0),  pageScroll: document.scrollingElement.scrollHeight - innerHeight };
  })()`);
  check('menu: one card per game or maker, and no workbench screen is listed', menuFacts.count === menuFacts.listed && menuFacts.workbenchCards === 0, menuFacts);
  check('menu: every card shows its tagline and is at least 44px tall', menuFacts.taglineShown && menuFacts.shortest >= MIN_HIT_PX, menuFacts);
  check('menu: the page itself does not scroll (one screen)', menuFacts.pageScroll <= 0, menuFacts.pageScroll);
  await page.fill('#menu-search', 'zzzz-no-such-game');
  await settle();
  check('menu: a search with no match shows the empty state', await read(`Boolean(document.querySelector('#menu-list .ui-empty')) && !document.querySelector('#cards')`));
  await press('#menu-list .ui-empty button');
  await page.fill('#menu-search', (await read(`Kit.listed()[0].name`)).slice(0, 4));
  await settle();
  const filtered = await read(`document.querySelectorAll('#cards .ui-card').length`);
  check('menu: search narrows the list', filtered >= 1 && filtered < menuFacts.count, filtered);
  await page.fill('#menu-search', '');
  await settle();

  // ---- gallery ----
  check('menu: the workbench link is hidden from players', await read(`document.getElementById('open-gallery').hidden`));
  await read(`(Kit.play('gallery'), 1)`);
  await page.waitForTimeout(700);
  check('gallery: opens by id, as tools open any workbench screen', await read(`Kit.current && Kit.current.def.id === 'gallery' && Boolean(document.getElementById('gallery-scroll'))`));
  await shot('gallery-top');

  // scroll pane
  const paneStart = await read(`(() => { const pane = document.getElementById('gallery-pane'); return { after: pane.hasAttribute('data-more-after'), before: pane.hasAttribute('data-more-before'), tab: pane.tabIndex }; })()`);
  check('scroll pane: fades its far edge and takes keyboard focus when it overflows', paneStart.after && !paneStart.before && paneStart.tab === 0, paneStart);
  const outerBefore = await read(`document.getElementById('gallery-scroll').scrollTop`);
  await checkDrag('scroll pane: scrolls under a finger', '#gallery-pane');
  check('scroll pane: a drag inside does not move the pane around it', (await read(`document.getElementById('gallery-scroll').scrollTop`)) === outerBefore);
  check('scroll pane: the live readout followed the scroll', /Scrolled [1-9]/.test(await read(`document.querySelector('.gallery-demo .ui-label').textContent`)));
  await read(`(() => { const pane = document.getElementById('gallery-pane'); pane.scrollTop = pane.scrollHeight; })()`);
  await settle();
  const paneEnd = await read(`(() => { const pane = document.getElementById('gallery-pane'); return { after: pane.hasAttribute('data-more-after'), before: pane.hasAttribute('data-more-before') }; })()`);
  check('scroll pane: at the end the fade moves to the near edge', paneEnd.before && !paneEnd.after, paneEnd);
  await read(`(() => { const pane = document.getElementById('gallery-pane'); pane.scrollTop = 0; pane.focus(); })()`);
  await page.keyboard.press('PageDown');
  await settle();
  check('scroll pane: the keyboard scrolls it', (await read(`document.getElementById('gallery-pane').scrollTop`)) > 0);
  await checkDrag('scroll pane: the gallery page scrolls under a finger', '#gallery-scroll');
  await read(`document.getElementById('gallery-scroll').scrollTop = 0`);

  // hit targets (controls inside a closed dialog have no box and are skipped)
  const small = await read(`[...document.querySelectorAll('.gallery button, .gallery [role="tab"], .gallery [role="option"], .gallery .ui-input, .gallery .ui-toggle, .gallery input[type="range"]')]
    .map((element) => ({ what: (element.id || element.textContent.trim().slice(0, 20) || element.className), height: Math.round(element.getBoundingClientRect().height), width: Math.round(element.getBoundingClientRect().width) }))
    .filter((box) => box.height + box.width > 0 && (box.height < ${MIN_HIT_PX} || box.width < ${MIN_HIT_PX}))`);
  check('every control in the gallery is at least 44px in both directions', small.length === 0, small);

  // buttons
  await press('#gallery-toggle');
  check('button: a toggle reports pressed', (await read(`document.getElementById('gallery-toggle').getAttribute('aria-pressed')`)) === 'true');
  await press('#gallery-busy');
  check('button: busy is announced and shown', (await read(`document.getElementById('gallery-busy').getAttribute('aria-busy')`)) === 'true');

  // meters bound to signals
  const meterNow = `document.querySelector('.gallery [role="meter"]').getAttribute('aria-valuenow')`;
  const firstLevel = await read(meterNow);
  await page.waitForTimeout(900);
  check('meter: follows its signal while the game runs', (await read(meterNow)) !== firstLevel, firstLevel);
  await press('#gallery-animate');
  const heldLevel = await read(meterNow);
  await page.waitForTimeout(500);
  check('toggle: switching the animation off holds the meter still', (await read(meterNow)) === heldLevel);

  // dialog: focus trap, Escape, return focus
  await read(`document.getElementById('open-dialog').focus()`);
  await press('#open-dialog');
  check('dialog: opens as a modal with focus inside', await read(`(() => { const dialog = document.querySelector('.ui-dialog[open]'); return Boolean(dialog) && dialog.matches(':modal') && dialog.contains(document.activeElement); })()`));
  await shot('dialog');
  for (let presses = 0; presses < 6; presses++) await page.keyboard.press('Tab');
  check('dialog: Tab cannot leave it', await read(`document.querySelector('.ui-dialog[open]').contains(document.activeElement)`));
  await page.keyboard.press('Escape');
  await settle();
  check('dialog: Escape closes it and focus returns to the opener', await read(`!document.querySelector('.ui-dialog[open]') && document.activeElement.id === 'open-dialog'`), await read(`document.activeElement.id`));
  check('dialog: a dismissal is reported', (await read(`document.getElementById('gallery-answer').textContent`)).includes('dismissed'));
  await press('#open-required');
  await page.keyboard.press('Escape');
  await settle();
  check('dialog: one that needs an answer ignores Escape', await read(`Boolean(document.querySelector('.ui-dialog[open]'))`));
  await press('.ui-dialog[open] footer button');
  check('dialog: the answer reaches the caller', (await read(`document.getElementById('gallery-answer').textContent`)).includes('left') && !(await read(`Boolean(document.querySelector('.ui-dialog[open]'))`)));
  await press('#open-sheet');
  await page.waitForTimeout(400);
  const sheetBox = await read(`(() => { const card = document.querySelector('.ui-dialog[open] .ui-dialog-card').getBoundingClientRect(); return { bottom: Math.round(card.bottom), viewport: innerHeight, top: Math.round(card.top) }; })()`);
  check('sheet: sits on the bottom edge and leaves the top of the screen free', sheetBox.bottom === sheetBox.viewport && sheetBox.top > 0, sheetBox);
  await checkDrag('sheet: its body scrolls under a finger', '.ui-dialog[open] .ui-dialog-body');
  await shot('sheet');
  await page.keyboard.press('Escape');
  await settle();

  // tabs
  await read(`document.querySelector('.gallery [role="tab"][aria-selected="true"]').focus()`);
  await page.keyboard.press('ArrowRight');
  await settle();
  const secondTab = await read(`document.querySelector('.gallery [role="tab"][aria-selected="true"]').textContent.trim()`);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await settle();
  const wrappedTab = await read(`document.querySelector('.gallery [role="tab"][aria-selected="true"]').textContent.trim()`);
  check('tabs: arrow keys move, skip the disabled tab and wrap', secondTab === 'Gear' && wrappedTab === 'Bag', [secondTab, wrappedTab]);
  check('tabs: the panel shows the selected tab', await read(`Boolean(document.querySelector('.gallery [role="tabpanel"] .ui-empty'))`));

  // list and grid
  const options = `[...document.querySelectorAll('.gallery [aria-label="Ore"] [role="option"]')]`;
  await read(`${options}[1].click()`);
  await settle();
  await read(`${options}[2].click()`);
  await settle();
  check('list: a click selects; a disabled item cannot be selected', (await read(`${options}.map((option) => option.getAttribute('aria-selected')).join()`)) === 'false,true,false,false');
  await read(`${options}[1].focus()`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await settle();
  check('list: arrows skip the disabled item and Enter selects', (await read(`${options}.map((option) => option.getAttribute('aria-selected')).join()`)) === 'false,false,false,true');
  await read(`document.querySelectorAll('.gallery [aria-label="Seeds"] [role="option"]')[1].click()`);
  await settle();
  check('grid: multiple selection adds to the selection', (await read(`document.querySelectorAll('.gallery [aria-label="Seeds"] [aria-selected="true"]').length`)) === 3);

  // toasts and banners
  await press('.gallery-section:nth-of-type(7) .ui-cluster button:nth-child(2)');
  check('toasts: a burst of five shows three and queues the rest', (await read(`document.querySelectorAll('.ui-toast').length`)) === 3, await read(`document.querySelectorAll('.ui-toast').length`));
  await shot('toasts');
  // The queue draws into .ui-banners; the gallery's Banner demos are drawn in the page and are not counted here.
  const queuedBanners = `document.querySelectorAll('.ui-banners .ui-banner').length`;
  await press('#gallery-banner');
  await press('#gallery-banner');
  check('banners: one at a time', (await read(queuedBanners)) === 1);
  await press('.ui-banners .ui-banner button:last-child');
  check('banners: dismissing one shows the next', (await read(queuedBanners)) === 1);
  await press('.ui-banners .ui-banner button:last-child');
  check('banners: the queue empties', (await read(queuedBanners)) === 0);

  // popover
  await read(`document.querySelector('.gallery [popovertarget]').scrollIntoView({ block: 'center' })`);
  await page.click('.gallery [popovertarget]');
  await settle();
  const popoverBox = await read(`(() => { const panel = document.querySelector('.ui-popover:popover-open'); if (!panel) return null; const box = panel.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: innerWidth, height: innerHeight }; })()`);
  check('popover: opens on screen next to its button', Boolean(popoverBox) && popoverBox.left >= 0 && popoverBox.right <= popoverBox.width && popoverBox.top >= 0 && popoverBox.bottom <= popoverBox.height, popoverBox);
  await shot('popover');
  await page.keyboard.press('Escape');
  await settle();
  check('popover: Escape closes it', !(await read(`Boolean(document.querySelector('.ui-popover:popover-open'))`)));

  // fields
  await page.fill('#gallery-name', '');
  await settle();
  check('text field: an error marks the field and is described', await read(`(() => { const input = document.getElementById('gallery-name'); const note = document.getElementById(input.getAttribute('aria-describedby')); return input.getAttribute('aria-invalid') === 'true' && Boolean(note) && note.textContent.includes('name'); })()`));
  await page.fill('#gallery-name', 'Wren');
  const volumeBefore = await read(`document.querySelector('output[for="gallery-volume"]').textContent`);
  await read(`document.getElementById('gallery-volume').focus()`);
  await page.keyboard.press('ArrowRight');
  await settle();
  check('slider: the keyboard moves it and the readout follows', (await read(`document.querySelector('output[for="gallery-volume"]').textContent`)) !== volumeBefore, volumeBefore);

  // many-line text field
  const statblockValue = `document.getElementById('gallery-statblock').value`;
  const pastedBlock = 'Ogre\nArmor Class 11\r\nHit Points 59\n\nClub. +6 to hit.';
  await page.fill('#gallery-statblock', pastedBlock);
  await settle();
  check('text area: a pasted block keeps its line ends, blank lines included', (await read(statblockValue)) === 'Ogre\nArmor Class 11\nHit Points 59\n\nClub. +6 to hit.', await read(statblockValue));
  const limitedField = '#gallery-note';
  await page.fill(limitedField, 'x'.repeat(100));
  await settle();
  const limited = await read(`(() => { const field = document.getElementById('gallery-note'); const parent = field.closest('.ui-field'); return { length: field.value.length, count: parent.querySelector('.ui-field-count').textContent, announced: parent.querySelector('[role="status"]').textContent, described: field.getAttribute('aria-describedby') }; })()`);
  check('text area: text past the limit is cut and the notice says how much did not fit', limited.length === 60 && limited.count === '60 of 60 characters' && limited.announced.startsWith('40 characters did not fit'), limited);
  check('text area: the count is part of its description', Boolean(limited.described) && limited.described.includes('count'), limited.described);
  await page.fill(limitedField, 'short');
  await settle();
  check('text area: editing under the limit clears the notice', (await read(`document.getElementById('gallery-note').closest('.ui-field').querySelector('[role="status"]').textContent`)) === '');

  // select
  await page.selectOption('#gallery-roll', 'attack');
  await settle();
  check('select: choosing an option reports its id to the caller', (await read(`document.getElementById('gallery-roll-readout').textContent`)) === 'Chosen: attack');
  check('select: a disabled option is shown and cannot be picked', await read(`(() => { const option = document.querySelector('#gallery-roll option[value="secret"]'); return Boolean(option) && option.disabled; })()`));
  check('select: with nothing chosen the placeholder shows and is not an option to pick', await read(`(() => { const select = [...document.querySelectorAll('.gallery select')].find((each) => each.closest('.ui-field').querySelector('label').textContent === 'Nothing chosen yet'); return select.selectedOptions[0].textContent === 'Choose a roll' && select.selectedOptions[0].disabled; })()`));

  // file field
  const fileReadout = `document.getElementById('gallery-file-readout').textContent`;
  await page.setInputFiles('#gallery-file', { name: 'map.txt', mimeType: 'text/plain', buffer: Buffer.from('line one\r\nline two') });
  await page.waitForFunction(() => document.getElementById('gallery-file-readout').textContent.startsWith('Read'), null, { timeout: 5000 });
  check('file field: a chosen file is read and handed over with its name and text', (await read(fileReadout)) === 'Read "map.txt": 18 bytes, 2 lines', await read(fileReadout));
  await page.setInputFiles('#gallery-file', { name: 'face.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) });
  await page.waitForFunction(() => document.getElementById('gallery-file-readout').textContent.startsWith('Refused'), null, { timeout: 5000 });
  const refusedKind = await read(`(() => { const note = document.getElementById(document.getElementById('gallery-file').getAttribute('aria-describedby')); return { said: note.textContent, role: note.getAttribute('role'), invalid: document.getElementById('gallery-file').getAttribute('aria-invalid'), readout: document.getElementById('gallery-file-readout').textContent }; })()`);
  check('file field: a file of the wrong kind is refused in words, as an alert, and not handed over', refusedKind.readout === 'Refused: kind' && refusedKind.role === 'alert' && refusedKind.invalid === 'true' && refusedKind.said.includes('"face.png" is not a kind of file this field takes (.txt, .json, text/plain)'), refusedKind);
  await page.setInputFiles('#gallery-file', { name: 'huge.txt', mimeType: 'text/plain', buffer: Buffer.alloc(20481, 97) });
  await page.waitForFunction(() => document.getElementById('gallery-file-readout').textContent === 'Refused: size', null, { timeout: 5000 });
  check('file field: a file over the limit is refused and says its size and the limit', (await read(`document.getElementById(document.getElementById('gallery-file').getAttribute('aria-describedby')).textContent`)).includes('"huge.txt" is 20481 bytes, and this field takes files up to 20480 bytes'));
  await page.setInputFiles('#gallery-file', { name: 'again.txt', mimeType: 'text/plain', buffer: Buffer.from('ok') });
  await page.waitForFunction(() => document.getElementById('gallery-file-readout').textContent.startsWith('Read'), null, { timeout: 5000 });
  check('file field: choosing a good file after a refusal clears the refusal', (await read(`document.getElementById(document.getElementById('gallery-file').getAttribute('aria-describedby')).getAttribute('role')`)) === null);

  // banner (in the page's flow)
  const bannerFacts = await read(`(() => { const banners = [...document.querySelectorAll('.gallery-section .ui-banner')]; return { count: banners.length, positions: [...new Set(banners.map((banner) => getComputedStyle(banner).position))], roles: banners.map((banner) => banner.getAttribute('role')).join(), insidePage: banners.every((banner) => banner.closest('.gallery-inner')), wide: banners.every((banner) => banner.getBoundingClientRect().right <= innerWidth + 1) }; })()`);
  check('banner: drawn in the page where it is put, within the screen width, announced as a status (an alert when bad)', bannerFacts.count === 8 && bannerFacts.positions.join() === 'static' && bannerFacts.roles === 'status,status,alert,status,status,status,status,status' && bannerFacts.insidePage && bannerFacts.wide, bannerFacts);
  await press('#gallery-inline-banner button');
  check('banner: dismissing removes it and the page offers it again', !(await read(`Boolean(document.getElementById('gallery-inline-banner'))`)) && (await read(`Boolean(document.getElementById('gallery-banner-again'))`)));
  await press('#gallery-banner-again');

  const bannerOptions = await read(`(() => {
    const quiet = document.getElementById('gallery-quiet-banner');
    const classed = document.getElementById('gallery-classed-banner');
    const played = [];
    const play = Kit.sfx.play;
    Kit.sfx.play = (name) => played.push(name);
    classed.querySelectorAll('button').forEach((button) => button.click());
    quiet.querySelector('button').click();
    document.getElementById('gallery-spoken-banner').querySelector('button').click();
    Kit.sfx.play = play;
    return {
      toneStaysBad: quiet.dataset.tone === 'bad',
      role: quiet.getAttribute('role'),
      iconHidden: quiet.querySelector('.ui-banner-icon')?.getAttribute('aria-hidden') === 'true',
      iconBeforeText: quiet.firstElementChild.classList.contains('ui-banner-icon'),
      ownControlKept: quiet.querySelectorAll('.ui-button').length === 0 && quiet.querySelectorAll('#gallery-own-control').length === 1,
      classes: [...classed.querySelectorAll('.ui-button')].map((button) => button.className).join('|'),
      silent: played.filter((name) => name === 'click').length,
    };
  })()`);
  check('banner: urgency is said apart from tone (bad and polite is a status), an icon leads, the page\'s own control replaces the kit\'s', bannerOptions.toneStaysBad && bannerOptions.role === 'status' && bannerOptions.iconHidden && bannerOptions.iconBeforeText && bannerOptions.ownControlKept, bannerOptions);
  check('banner: the page\'s classes reach the kit\'s two buttons, and a null sound silences them', bannerOptions.classes === 'ui-button gallery-act|ui-button gallery-dis' && bannerOptions.silent === 1, bannerOptions);
  // disclosure
  const disclosureState = `(() => { const summary = document.getElementById('gallery-disclosure-summary'); const panel = document.getElementById(summary.getAttribute('aria-controls')); return { expanded: summary.getAttribute('aria-expanded'), hidden: panel.hidden, label: panel.getAttribute('aria-labelledby') === summary.id, text: summary.textContent.trim() }; })()`;
  const closedDisclosure = await read(disclosureState);
  check('disclosure: starts collapsed, its panel hidden and named by its summary', closedDisclosure.expanded === 'false' && closedDisclosure.hidden && closedDisclosure.label, closedDisclosure);
  await press('#gallery-disclosure-summary');
  const openedDisclosure = await read(disclosureState);
  check('disclosure: a press opens it and announces expanded; the caller\'s signal followed', openedDisclosure.expanded === 'true' && !openedDisclosure.hidden && openedDisclosure.text.includes('hide the working'), openedDisclosure);
  await read(`document.getElementById('gallery-disclosure-summary').focus()`);
  await page.keyboard.press('Enter');
  await settle();
  check('disclosure: Enter shuts it', (await read(disclosureState)).expanded === 'false');
  await page.keyboard.press('Space');
  await settle();
  check('disclosure: Space opens it', (await read(disclosureState)).expanded === 'true');
  const plainFold = await read(`(() => {
    const root = document.getElementById('gallery-plain-disclosure-summary').closest('.ui-disclosure');
    const summary = root.querySelector('.ui-disclosure-summary');
    const boxed = document.querySelector('.ui-disclosure[data-variant="boxed"] .ui-disclosure-summary');
    const look = (element) => ({ border: getComputedStyle(element).borderTopColor, fill: getComputedStyle(element).backgroundColor, left: getComputedStyle(element).paddingLeft });
    const style = document.createElement('style');
    style.textContent = '.page-fold .ui-disclosure-summary { border-width: 5px; }';
    document.head.append(style);
    boxed.closest('.ui-disclosure').classList.add('page-fold');
    const restyled = getComputedStyle(boxed).borderTopWidth;
    boxed.closest('.ui-disclosure').classList.remove('page-fold');
    style.remove();
    return { plain: look(summary), boxed: look(boxed), restyled, variant: root.dataset.variant };
  })()`);
  check('disclosure: the plain variant draws the summary with no border colour, no fill and no side padding; the boxed one keeps them', plainFold.variant === 'plain' && plainFold.plain.border === 'rgba(0, 0, 0, 0)' && plainFold.plain.fill === 'rgba(0, 0, 0, 0)' && plainFold.plain.left === '0px' && plainFold.boxed.border !== 'rgba(0, 0, 0, 0)' && plainFold.boxed.left !== '0px', plainFold);
  check('disclosure: one class of the page on the root restyles the summary (a descendant rule beats the component\'s weight)', plainFold.restyled === '5px', plainFold);
  check('disclosure: a disabled one cannot be pressed', await read(`[...document.querySelectorAll('.ui-disclosure-summary')].find((summary) => summary.textContent.trim() === 'Disabled').disabled`));

  // two-way scroll pane
  const mapPane = '#gallery-map-pane';
  const mapEdges = `(() => { const pane = document.querySelector('${mapPane}'); return { left: pane.hasAttribute('data-more-before-x'), right: pane.hasAttribute('data-more-after-x'), up: pane.hasAttribute('data-more-before'), down: pane.hasAttribute('data-more-after'), tab: pane.tabIndex, scrollsBoth: pane.scrollWidth > pane.clientWidth && pane.scrollHeight > pane.clientHeight }; })()`;
  await read(`document.querySelector('${mapPane}').scrollIntoView({ block: 'center' })`);
  const mapStart = await read(mapEdges);
  check('two-way pane: at the corner only the far edges fade, and it takes keyboard focus', mapStart.scrollsBoth && !mapStart.left && !mapStart.up && mapStart.right && mapStart.down && mapStart.tab === 0, mapStart);
  await checkDrag('two-way pane: scrolls up and down under a finger', mapPane);
  await read(`(() => { const pane = document.querySelector('${mapPane}'); pane.scrollTop = 0; pane.scrollLeft = 0; pane.focus(); })()`);
  await page.keyboard.press('ArrowRight');
  await settle();
  check('two-way pane: the arrow keys scroll it sideways', (await read(`document.querySelector('${mapPane}').scrollLeft`)) > 0);
  const sideways = await read(`(() => { const pane = document.querySelector('${mapPane}'); const box = pane.getBoundingClientRect(); return { x: box.left + box.width * 0.8, y: box.top + box.height / 2, travel: box.width * 0.5, before: pane.scrollLeft }; })()`);
  const finger = await page.context().newCDPSession(page);
  const touchAt = (type, x) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: sideways.y }] });
  await touchAt('touchStart', sideways.x);
  for (let step = 1; step <= SIDEWAYS_DRAG_STEPS; step++) {
    await touchAt('touchMove', sideways.x - (sideways.travel * step) / SIDEWAYS_DRAG_STEPS);
    await page.waitForTimeout(16);
  }
  await touchAt('touchEnd', 0);
  await finger.detach();
  await settle();
  check('two-way pane: scrolls sideways under a finger', (await read(`document.querySelector('${mapPane}').scrollLeft`)) > sideways.before + sideways.travel * 0.5, await read(`document.querySelector('${mapPane}').scrollLeft`));
  await read(`(() => { const pane = document.querySelector('${mapPane}'); pane.scrollLeft = pane.scrollWidth; pane.scrollTop = pane.scrollHeight; })()`);
  await settle();
  const mapEnd = await read(mapEdges);
  check('two-way pane: at the far corner only the near edges fade', mapEnd.left && mapEnd.up && !mapEnd.right && !mapEnd.down, mapEnd);

  // restyling: one class of the page beats a component's tone and part rules; tokens change sizes; the promised classes are drawn
  const restyled = await read(`(() => {
    const banner = document.querySelector('.gallery-section .ui-banner[data-tone="warn"]');
    const before = { edge: getComputedStyle(banner).borderTopColor, title: getComputedStyle(banner.querySelector('b')).fontSize };
    const style = document.createElement('style');
    style.id = 'test-restyle';
    style.textContent = '.page-said { border-color: rgb(1, 2, 3); } .page-said b { font-size: 31px; } .page-sized { --ui-title-size: 27px; }';
    document.head.append(style);
    banner.classList.add('page-said');
    const said = { edge: getComputedStyle(banner).borderTopColor, title: getComputedStyle(banner.querySelector('b')).fontSize };
    banner.classList.remove('page-said');
    banner.classList.add('page-sized');
    const sized = getComputedStyle(banner.querySelector('b')).fontSize;
    banner.classList.remove('page-sized');
    style.remove();
    return { before, said, sized, after: getComputedStyle(banner.querySelector('b')).fontSize };
  })()`);
  check('restyle: a page\'s one class beats the warn edge and the title size of a banner', restyled.said.edge === 'rgb(1, 2, 3)' && restyled.said.title === '31px' && restyled.before.edge !== 'rgb(1, 2, 3)', restyled);
  const underReset = await read(`(() => {
    const style = document.createElement('style');
    style.textContent = 'button { border: 0; background: none; } input, select, textarea { border: 0; }';
    // After the kit's sheet, where a page's later stylesheet sits (the demo page's is): weight, not order, decides.
    document.head.append(style);
    const summary = document.querySelector('.ui-disclosure-summary');
    const field = document.querySelector('.gallery .ui-textarea');
    const seen = { summaryBorder: getComputedStyle(summary).borderTopWidth, summaryBackground: getComputedStyle(summary).backgroundColor, fieldBorder: getComputedStyle(field).borderTopWidth };
    style.remove();
    return seen;
  })()`);
  check('restyle: a page that resets bare button, input and textarea does not strip the pieces', underReset.summaryBorder === '1px' && underReset.summaryBackground !== 'rgba(0, 0, 0, 0)' && underReset.fieldBorder === '1px', underReset);
  check('restyle: a token set on the component changes the title size, and removing it brings the default back', restyled.sized === '27px' && restyled.after === restyled.before.title, restyled);
  // The board and its rail are drawn on the board screen: tools/test-board.js holds their classes there.
  const ON_THE_BOARD_SCREEN = ['Board', 'BoardTools'];
  const promised = require('./dev/surface').readPromisedSurface(require('fs').readFileSync(path.join(__dirname, '..', 'kit', 'README.md'), 'utf8')).filter((row) => !ON_THE_BOARD_SCREEN.includes(row.component));
  const absentClasses = await page.evaluate((rows) => rows.flatMap((row) => row.classes.filter((name) => !document.querySelector('.gallery .' + name)).map((name) => row.component + ' ' + name)), promised);
  check('promised surface: every class kit/README.md promises for every component that installs rules through ui.css is drawn by the gallery', promised.length === 19 && absentClasses.length === 0, absentClasses);
  check('banner: the dismiss word is the caller\'s when given and Dismiss when not', await read(`(() => { const label = (id) => document.querySelector('#' + id + ' .ui-button').textContent.trim(); return label('gallery-inline-banner') === 'Dismiss' && label('gallery-spoken-banner') === 'Fermer'; })()`));

  // skins and reduced motion
  await press('#skin-paper');
  check('skins: the switcher re-themes the page', (await read(`document.body.dataset.skin`)) === 'paper' && (await read(`document.getElementById('skin-paper').getAttribute('aria-pressed')`)) === 'true');
  await shot('gallery-paper');
  await press('#skin-neon');
  await shot('gallery-neon');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  check('reduced motion: transitions are switched off', (await read(`getComputedStyle(document.documentElement).getPropertyValue('--ui-speed').trim()`)) === '0s');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // ---- legacy ctx.ui on the native dialog ----
  await read(`(window.__panelResult = 'open', Kit.current.ui.panel({ title: 'Legacy sheet', build: (body) => { for (let row = 0; row < 40; row++) body.append(Kit.ui.h('div', 'rows', 'Row ' + row)); } }).then((value) => (window.__panelResult = value === undefined ? 'closed' : value)), true)`);
  await settle();
  check('ui.panel: opens in the native modal, pauses the game, focus on the card', await read(`(() => { const modal = document.getElementById('modal'); return modal.matches(':modal') && !modal.hidden && Kit.current.paused && document.activeElement.classList.contains('modal-card'); })()`));
  check('ui modal: the dialog is named by its title', await read(`(() => { const modal = document.getElementById('modal'); const title = document.getElementById(modal.getAttribute('aria-labelledby')); return Boolean(title) && modal.contains(title) && title.textContent === 'Legacy sheet'; })()`));
  await checkDrag('ui.panel: the sheet body scrolls under a finger', '#modal .sheet-body');
  await shot('legacy-panel');
  await page.keyboard.press('Escape');
  await settle();
  check('ui.panel: Escape closes it and the game resumes', await read(`window.__panelResult === 'closed' && document.getElementById('modal').hidden && !Kit.current.paused`), await read(`window.__panelResult`));
  await read(`(window.__choice = 'open', Kit.current.ui.choose({ title: 'Legacy choice', options: [{ title: 'First' }, { title: 'Second' }] }).then((index) => (window.__choice = index)), true)`);
  await settle();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await settle();
  check('ui.choose: Escape and a held game key do not answer it', (await read(`window.__choice`)) === 'open');
  await press('#modal .choice:nth-of-type(2)');
  check('ui.choose: a pick resolves with its index', (await read(`window.__choice`)) === 1);
  // A result banner waits for its button; a reference banner given escapeCloses also closes on Escape.
  await read(`(window.__banner = 'open', Kit.current.ui.banner({ title: 'Result' }).then(() => (window.__banner = 'closed')), true)`);
  await settle();
  await page.keyboard.press('Escape');
  await settle();
  const resultAfterEscape = await read(`window.__banner`);
  await press('#modal .primary');
  await read(`(window.__sheet = 'open', Kit.current.ui.banner({ title: 'Reference', escapeCloses: true }).then(() => (window.__sheet = 'closed')), true)`);
  await settle();
  await page.keyboard.press('Escape');
  await settle();
  check('ui.banner: Escape leaves a result banner open and closes one given escapeCloses', resultAfterEscape === 'open' && (await read(`window.__banner`)) === 'closed' && (await read(`window.__sheet`)) === 'closed', { resultAfterEscape });

  // A HUD button that opened a pausing modal does not keep focus after it, or the game's Space would press it again.
  const handedBackFrom = (barId) => read(`(() => {
    const opener = Kit.ui.h('button', 'test-opener', 'Open');
    document.getElementById('${barId}').append(opener);
    opener.focus();
    const wasOnOpener = document.activeElement === opener;
    let closeIt = null;
    Kit.current.ui.panel({ title: 'Opened from the HUD', build: (_body, close) => (closeIt = close) });
    return new Promise((resolve) => requestAnimationFrame(() => {
      closeIt();
      const after = document.activeElement;
      opener.remove();
      resolve({ wasOnOpener, focusAfter: after ? after.tagName + '.' + after.className : null, isOpenerFocused: after === opener });
    }));
  })()`);
  for (const barId of ['actions', 'hud-top']) {
    const handedBack = await handedBackFrom(barId);
    check(`ui modal: closing it takes focus off the ${barId} button that opened it, so game keys reach the game`, handedBack.wasOnOpener && !handedBack.isOpenerFocused, handedBack);
  }
  // The tab order keeps its place: after the restart chip opened and closed a modal, Tab goes on past it.
  await read(`(() => { document.getElementById('restart').focus(); Kit.current.ui.banner({ title: 'From restart', escapeCloses: true }); return true; })()`);
  await settle();
  await page.keyboard.press('Escape');
  await settle();
  const focusOnClose = await read(`document.activeElement === document.body`);
  await page.keyboard.press('Tab');
  check('ui modal: after it closes, Tab goes on from the button that opened it', focusOnClose && (await read(`(() => { const restart = document.getElementById('restart'); const now = document.activeElement; return now !== restart && now !== document.body && Boolean(restart.compareDocumentPosition(now) & Node.DOCUMENT_POSITION_FOLLOWING); })()`)), await read(`document.activeElement.id || document.activeElement.className`));

  // ---- ui.say and ui.covered ----
  const said = await read(`(() => {
    const regions = () => document.querySelectorAll('#hud-layer .ui-said');
    Kit.current.ui.say('First line');
    const atOnce = regions()[0].textContent;
    return new Promise((resolve) => setTimeout(() => {
      Kit.current.ui.say('First line');
      const emptiedForRepeat = regions()[0].textContent;
      setTimeout(() => {
        const region = regions()[0];
        const repeated = region.textContent;
        // Two lines in one moment: the later one is said, the earlier one never reaches the reader.
        const shown = [];
        const watcher = new MutationObserver(() => shown.push(region.textContent));
        watcher.observe(region, { childList: true, characterData: true, subtree: true });
        Kit.current.ui.say('Overtaken');
        Kit.current.ui.say('Second line');
        setTimeout(() => {
          watcher.disconnect();
          resolve({ count: regions().length, role: region.getAttribute('role'), live: region.getAttribute('aria-live'), atOnce, emptiedForRepeat, repeated, wasOvertakenShown: shown.includes('Overtaken'), text: region.textContent, width: region.getBoundingClientRect().width });
        }, 300);
      }, 300);
    }, 300));
  })()`);
  const saidAfterDispose = await read(`(() => {
    const extra = Kit.ui(Kit.current);
    const region = [...document.querySelectorAll('#hud-layer .ui-said')].pop();
    extra.say('Late line');
    extra.dispose();
    return new Promise((resolve) => setTimeout(() => resolve({ isRemoved: !region.isConnected, text: region.textContent }), 300));
  })()`);
  const hintReading = await read(`(() => {
    const hint = Kit.current.ui.hint('Test hint');
    hint.hide();
    const whenHidden = hint.el.getAttribute('aria-hidden');
    hint.show();
    const whenShown = hint.el.getAttribute('aria-hidden');
    hint.el.remove();
    return { whenHidden, whenShown };
  })()`);
  check('ui.hint: a hidden hint is hidden from a screen reader too, and read again once shown', hintReading.whenHidden === 'true' && hintReading.whenShown === null, hintReading);
  check('ui.say: a line still waiting when the HUD is disposed is never written', saidAfterDispose.isRemoved && saidAfterDispose.text === '', saidAfterDispose);
  check('ui.say: one polite status region, made with the HUD, visually hidden, emptied and then filled so a repeat is a change, the later of two lines said', said.count === 1 && said.role === 'status' && said.live === 'polite' && said.atOnce === '' && said.emptiedForRepeat === '' && said.repeated === 'First line' && said.text === 'Second line' && !said.wasOvertakenShown && said.width <= 1, said);
  const bands = await read(`(() => {
    const ui = Kit.current.ui;
    const before = ui.covered();
    const hudTop = document.getElementById('hud-top').getBoundingClientRect().bottom;
    const hidden = ui.el('div', 'test-hidden-widget', 'hidden');
    hidden.style.cssText = 'position:absolute;left:0;bottom:0;height:300px;width:50px;display:none';
    const withHidden = ui.covered();
    // The spoken line takes no room on screen, wherever it sits: moved low, it still adds nothing.
    const spokenLine = document.querySelector('#hud-layer .ui-said');
    spokenLine.style.top = '60vh';
    const withSpokenLow = ui.covered();
    spokenLine.style.top = '';
    const low = ui.el('div', 'test-low-widget', 'low');
    low.style.cssText = 'position:fixed;left:0;bottom:0;height:200px;width:50px';
    const withLow = ui.covered();
    hidden.remove();
    low.remove();
    return { before, hudTop, withHidden, withSpokenLow, withLow };
  })()`);
  check('ui.covered: counts the top bar, ignores a hidden widget and the spoken line, and grows with a widget low on the screen', bands.before.top >= bands.hudTop && bands.withHidden.bottom === bands.before.bottom && bands.withHidden.top === bands.before.top && bands.withSpokenLow.bottom === bands.before.bottom && bands.withLow.bottom >= 200 && bands.withLow.bottom > bands.before.bottom, bands);

  // ---- leaving ----
  await read(`Kit.ui.notify('left behind'); Kit.current.ui.dialog({ title: 'Left open' }); true`);
  await settle();
  await press('#back');
  await page.waitForTimeout(500);
  check('leaving a game closes its dialogs and notices and returns to the menu', await read(`!document.getElementById('menu').hidden && !document.querySelector('dialog[open]') && !document.querySelector('.ui-toast')`));

  check('no page errors', session.errors.length === 0, session.errors);
  await session.close();
  console.log(failures.length ? `FAILED: ${failures.length} of ${checkCount} checks` : `${checkCount} checks passed`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
