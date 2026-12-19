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
/** WCAG AA contrast for body text (ratio to 1): an unavailable button still invites a press, so its words must stay readable. */
const MIN_TEXT_CONTRAST = 4.5;
/** Real milliseconds for a click's effects (a re-render, a dialog opening) to land on a loaded machine. */
const SETTLE_MS = 250;
/** A bubble's widest, from the over-board demo's rule: 16rem, or 70 in 100 of its board when that is less. */
const BUBBLE_MOST_REM = 16;
const BUBBLE_MOST_SHARE = 0.7;
/** The lines a bubble shows before it cuts its words (Kit.ui.Bubble's own). */
const BUBBLE_MOST_LINES = 3;
/** How many moves the sideways finger drag of the two-way pane is sent as: enough that the browser sees a drag, not a jump. */
const SIDEWAYS_DRAG_STEPS = 8;
/** The longest the look editor may take to draw its first frame, real milliseconds: a first sculpt under software GL on a loaded machine. */
const LOOK_READY_MS = 20000;
/** The width of the phone page the bottom sheet's five-tab row is checked on, CSS pixels (the kit's portrait phone). */
const PHONE_WIDTH_PX = 390;
/** A word mark is a small dot, no wider than this, CSS pixels. */
const DOT_MOST_PX = 10;
/** Subpixel layout rounds a box edge by up to this much, CSS pixels: marks may touch a tab's edge, not cross it. */
const BOX_TOLERANCE_PX = 0.5;
/** A desk's screen, CSS pixels: the popover and row checks run here as well as on the phone page. */
const DESK_VIEWPORT = { width: 1280, height: 800 };
/** The skins the readable-refusal check holds to its bar: the default dark glass and a light, opaque one. */
const CONTRAST_SKINS = ['glass', 'paper'];
/** The narrow row the row check squeezes a row to, CSS pixels: less than its label's 12rem and its button. */
const NARROW_ROW_PX = 220;
/** The minus sign a breakdown writes before a part below nought (U+2212), not a hyphen. */
const MINUS_SIGN = String.fromCharCode(0x2212);
/**
 * In the page: `window.__wordsContrast(element)`, the contrast of an element's words against what lies behind them as a
 * person sees it. Each translucent surface under the words is laid over the next, down to the gallery's own scene
 * colour (0x1b2440, its BACKDROP_COLOR), and the words are faded by every opacity on the way up the page.
 */
const CONTRAST_IN_PAGE = `(() => {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (colour) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = '#000'; paint.fillStyle = colour; paint.fillRect(0, 0, 1, 1); const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data; return { r, g, b, a: a / 255 }; };
  const over = (top, under, share) => ({ r: top.r * share + under.r * (1 - share), g: top.g * share + under.g * (1 - share), b: top.b * share + under.b * (1 - share) });
  const luminance = ({ r, g, b }) => [r, g, b].map((channel) => channel / 255).map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const SCENE = { r: 0x1b, g: 0x24, b: 0x40 };
  const surfaceUnder = (element) => {
    const layers = [];
    for (let each = element; each; each = each.parentElement) {
      const colour = rgba(getComputedStyle(each).backgroundColor);
      if (colour.a > 0) layers.push(colour);
      if (colour.a >= 1) break;
    }
    return layers.reverse().reduce((under, layer) => over(layer, under, layer.a), SCENE);
  };
  const fadeOf = (element) => { let share = 1; for (let each = element; each; each = each.parentElement) share *= Number(getComputedStyle(each).opacity); return share; };
  window.__wordsContrast = (element) => {
    const under = surfaceUnder(element);
    const ink = rgba(getComputedStyle(element).color);
    const words = over(over(ink, under, ink.a), under, fadeOf(element));
    const [light, dark] = [luminance(words), luminance(under)].sort((one, two) => two - one);
    return Math.round(((light + 0.05) / (dark + 0.05)) * 10) / 10;
  };
  return true;
})()`;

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
  // What a screen reader says of an element: its computed name and description, from Chromium's accessibility tree.
  const devtoolsForParts = await page.context().newCDPSession(page);
  const saidOf = async (selector) => {
    const { root } = await devtoolsForParts.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await devtoolsForParts.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    if (!nodeId) return { missing: selector };
    const { nodes } = await devtoolsForParts.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const own = nodes[0];
    const property = (name) => ((own.properties || []).find((each) => each.name === name) || { value: {} }).value.value;
    return { name: own.name && own.name.value, role: own.role && own.role.value, description: own.description && own.description.value, disabled: property('disabled'), expanded: property('expanded'), selected: property('selected') };
  };
  await read(CONTRAST_IN_PAGE);
  /** Opens the gallery's popover with `selector` as its trigger by a finger tap at its middle, then settles. */
  const tapOn = async (selector) => {
    const middle = await read(`(() => { const element = document.querySelector('${selector}'); element.scrollIntoView({ block: 'center' }); const box = element.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; })()`);
    await page.touchscreen.tap(middle.x, middle.y);
    await settle();
  };
  const openPanels = `[...document.querySelectorAll('.ui-popover:popover-open')].length`;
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
  const busyBoxes = await read(`(() => {
    const button = document.getElementById('gallery-busy');
    const spinner = button.querySelector('.ui-button-spinner');
    const text = button.querySelector('.ui-button-text');
    if (!spinner || !text) return { spinner: Boolean(spinner), text: Boolean(text) };
    const one = spinner.getBoundingClientRect();
    const two = text.getBoundingClientRect();
    const overlap = Math.max(0, Math.min(one.right, two.right) - Math.max(one.left, two.left)) * Math.max(0, Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top));
    return { spinner: true, text: true, overlap, textOpacity: getComputedStyle(text).opacity, inside: one.left >= button.getBoundingClientRect().left && one.right <= button.getBoundingClientRect().right };
  })()`);
  check('button: the busy spinner sits beside the words, not over them, and the words stay legible', busyBoxes.spinner && busyBoxes.overlap === 0 && busyBoxes.textOpacity === '1' && busyBoxes.inside, busyBoxes);

  // button: pointer and focus pass-through, unavailable, expanded, keyShortcuts, key cap space
  const buttonReadout = `document.getElementById('gallery-button-readout').textContent`;
  // Text contrast as seen: the words and the button's face are each blended over what lies behind the button by its opacity.
  const unavailableFacts = await read(`(() => {
    const button = document.getElementById('gallery-unavailable');
    const enabled = document.getElementById('gallery-expanded');
    const native = [...document.querySelectorAll('.gallery .ui-button')].find((each) => each.disabled && each.textContent.trim() === 'Disabled');
    const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = (colour) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = '#000'; paint.fillStyle = colour; paint.fillRect(0, 0, 1, 1); const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data; return { r, g, b, a: a / 255 }; };
    const over = (top, under, share) => ({ r: top.r * share + under.r * (1 - share), g: top.g * share + under.g * (1 - share), b: top.b * share + under.b * (1 - share) });
    const behind = (element) => { for (let each = element.parentElement; each; each = each.parentElement) { const colour = rgba(getComputedStyle(each).backgroundColor); if (colour.a > 0) return colour; } return { r: 255, g: 255, b: 255 }; };
    const luminance = ({ r, g, b }) => [r, g, b].map((channel) => channel / 255).map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const contrastOf = (element) => {
      const style = getComputedStyle(element);
      const opacity = Number(style.opacity);
      const page = behind(element);
      const faceColour = rgba(style.backgroundColor);
      const face = over(faceColour, page, faceColour.a);
      const ink = rgba(style.color);
      const words = over(ink, face, ink.a);
      const [light, dark] = [luminance(over(words, page, opacity)), luminance(over(face, page, opacity))].sort((one, two) => two - one);
      return Math.round(((light + 0.05) / (dark + 0.05)) * 10) / 10;
    };
    const styleOf = (element) => ({ opacity: Number(getComputedStyle(element).opacity), cursor: getComputedStyle(element).cursor, edge: getComputedStyle(element).borderTopStyle, contrast: contrastOf(element) });
    return { ariaDisabled: button.getAttribute('aria-disabled'), nativeDisabled: button.disabled, tabIndex: button.tabIndex, enabled: styleOf(enabled), unavailable: styleOf(button), disabled: native ? styleOf(native) : null };
  })()`);
  console.log(`  button text contrast (default skin): enabled ${unavailableFacts.enabled.contrast}, unavailable ${unavailableFacts.unavailable.contrast}, disabled ${unavailableFacts.disabled && unavailableFacts.disabled.contrast}`);
  check('button: unavailable is dimmed, focusable and says aria-disabled without being a native disabled button', unavailableFacts.ariaDisabled === 'true' && unavailableFacts.nativeDisabled === false && unavailableFacts.tabIndex === 0 && unavailableFacts.unavailable.opacity < 1 && unavailableFacts.disabled !== null && unavailableFacts.unavailable.opacity !== unavailableFacts.disabled.opacity && unavailableFacts.unavailable.cursor !== unavailableFacts.disabled.cursor, unavailableFacts);
  check('button: unavailable keeps the enabled solid edge; no state is dashed', unavailableFacts.unavailable.edge === unavailableFacts.enabled.edge && unavailableFacts.disabled !== null && unavailableFacts.disabled.edge === unavailableFacts.enabled.edge && unavailableFacts.enabled.edge !== 'dashed', unavailableFacts);
  check(`button: unavailable words keep readable contrast (at least ${MIN_TEXT_CONTRAST}:1), below enabled and above disabled`, unavailableFacts.disabled !== null && unavailableFacts.unavailable.contrast >= MIN_TEXT_CONTRAST && unavailableFacts.enabled.contrast > unavailableFacts.unavailable.contrast && unavailableFacts.unavailable.contrast > unavailableFacts.disabled.contrast, unavailableFacts);
  await read(`document.getElementById('gallery-unavailable').scrollIntoView({ block: 'center' })`);
  await read(`document.getElementById('gallery-unavailable').focus()`);
  await page.keyboard.press('Enter');
  await settle();
  const unavailablePressed = await read(`({ focused: document.activeElement.id, readout: ${buttonReadout} })`);
  check('button: unavailable takes focus and its press still calls onClick', unavailablePressed.focused === 'gallery-unavailable' && unavailablePressed.readout.includes('Pressed: unavailable'), unavailablePressed);
  const expandedBefore = await read(`document.getElementById('gallery-expanded').getAttribute('aria-expanded')`);
  await press('#gallery-expanded');
  const expandedAfter = await read(`document.getElementById('gallery-expanded').getAttribute('aria-expanded')`);
  check('button: expanded reports aria-expanded and follows a press', expandedBefore === 'false' && expandedAfter === 'true', { expandedBefore, expandedAfter });
  check('button: keyShortcuts is announced separately from the drawn key cap', (await read(`document.getElementById('gallery-shortcut').getAttribute('aria-keyshortcuts')`)) === 'Alt+K' && (await read(`Boolean(document.querySelector('#gallery-shortcut .ui-button-key'))`)) === false, await read(`document.getElementById('gallery-shortcut').getAttribute('aria-keyshortcuts')`));
  // What a screen reader says: the computed accessible name and shortcut, from the browser's accessibility tree.
  const devtoolsForNames = await page.context().newCDPSession(page);
  const accessibleFacts = async (selector) => {
    const { root } = await devtoolsForNames.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await devtoolsForNames.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { nodes } = await devtoolsForNames.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const own = nodes[0];
    const shortcut = (own.properties || []).find((property) => property.name === 'keyshortcuts');
    return { name: own.name && own.name.value, role: own.role && own.role.value, keyShortcuts: shortcut ? shortcut.value.value : undefined };
  };
  const confirmSaid = await accessibleFacts('#gallery-key-button');
  check('button: a drawn key cap is not read as part of the name, and its key is announced as a shortcut', confirmSaid.role === 'button' && confirmSaid.name === 'Confirm' && confirmSaid.keyShortcuts === 'Enter', confirmSaid);
  const capSaid = await accessibleFacts('#gallery-lose-keycap');
  check('button: a single-letter key cap is left out of the name too', capSaid.name === 'Lose key width' && capSaid.keyShortcuts === 'K', capSaid);
  const shortcutSaid = await accessibleFacts('#gallery-shortcut');
  check('button: keyShortcuts with no cap is the announced shortcut and the name is the label', shortcutSaid.name === 'Shortcut' && shortcutSaid.keyShortcuts === 'Alt+K', shortcutSaid);
  await read(`document.getElementById('gallery-events-button').scrollIntoView({ block: 'center' })`);
  await settle();
  await page.hover('#gallery-events-button');
  await settle();
  const pointedReadout = await read(buttonReadout);
  await page.mouse.move(0, 0);
  await settle();
  const leftReadout = await read(buttonReadout);
  await read(`document.getElementById('gallery-events-button').focus()`);
  await settle();
  const focusedReadout = await read(buttonReadout);
  await read(`document.getElementById('gallery-events-button').blur()`);
  await settle();
  const blurredReadout = await read(buttonReadout);
  check('button: pointer enter and leave reach the caller', pointedReadout.includes('pointed: events') && leftReadout.includes('pointed: none'), { pointedReadout, leftReadout });
  check('button: focus and blur reach the caller', focusedReadout.includes('focused: events') && blurredReadout.includes('focused: none'), { focusedReadout, blurredReadout });
  const keycapWidths = async () => read(`(() => {
    const width = (id) => document.getElementById(id).getBoundingClientRect().width;
    const cap = (id) => {
      const element = document.querySelector('#' + id + ' .ui-button-key');
      return element ? { visibility: getComputedStyle(element).visibility, width: element.getBoundingClientRect().width } : null;
    };
    return { keep: width('gallery-keep-keycap'), lose: width('gallery-lose-keycap'), keepCap: cap('gallery-keep-keycap'), loseCap: cap('gallery-lose-keycap'), hidden: document.getElementById('gallery-keep-keycap').getAttribute('data-keycap-hidden') };
  })()`);
  const keycapShown = await keycapWidths();
  await press('#gallery-keycap-toggle');
  const keycapHidden = await keycapWidths();
  await press('#gallery-keep-keycap');
  const keptPress = await read(buttonReadout);
  await press('#gallery-keycap-toggle');
  const keycapBack = await keycapWidths();
  check('button: keepKeycapSpace keeps one width while the key cap is hidden, and shows it again', Math.abs(keycapHidden.keep - keycapShown.keep) <= 0.5 && Math.abs(keycapBack.keep - keycapShown.keep) <= 0.5 && keycapHidden.keepCap !== null && keycapHidden.keepCap.visibility === 'hidden' && Math.abs(keycapHidden.keepCap.width - keycapShown.keepCap.width) <= 0.5 && keycapHidden.hidden === 'true' && keycapBack.hidden === null && keycapBack.keepCap.visibility === 'visible' && keptPress.includes('Pressed: keep'), { keycapShown, keycapHidden, keycapBack, keptPress });
  check('control: without keepKeycapSpace the key cap leaves the layout and the button narrows', keycapShown.loseCap !== null && keycapHidden.loseCap === null && keycapHidden.lose < keycapShown.lose - 1, { shown: keycapShown.lose, hidden: keycapHidden.lose });

  // small parts: icon, key cap, chip, choice row, action row, section/heading/note, and the button's three extra slots
  const iconFacts = await read(`(() => {
    const byPath = document.getElementById('gallery-icon-path');
    const byName = document.getElementById('gallery-icon-name');
    return { tag: byPath?.tagName.toLowerCase(), cls: byPath?.classList.contains('ui-icon'), viewBox: byPath?.getAttribute('viewBox'), hidden: byPath?.getAttribute('aria-hidden'), focusable: byPath?.getAttribute('focusable'), pathD: byPath?.querySelector('path')?.getAttribute('d'), namedD: byName?.querySelector('path')?.getAttribute('d') };
  })()`);
  check('icon: draws a path or a name from the caller\'s table on the 24-unit square, hidden from screen readers', iconFacts.tag === 'svg' && iconFacts.cls && iconFacts.viewBox === '0 0 24 24' && iconFacts.hidden === 'true' && iconFacts.focusable === 'false' && iconFacts.pathD === 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM16 16l4 4' && iconFacts.namedD === 'M5 12l5 5L20 7', iconFacts);
  const keycapFacts = await read(`(() => {
    const caps = [...document.querySelectorAll('.gallery .ui-keycap')];
    return { count: caps.length, tags: [...new Set(caps.map((cap) => cap.tagName.toLowerCase()))], texts: caps.map((cap) => cap.textContent), nowrap: caps.every((cap) => getComputedStyle(cap).whiteSpace === 'nowrap'), inButton: Boolean(document.querySelector('#gallery-key-button .ui-keycap')) };
  })()`);
  check('key cap: a no-wrap kbd with its own class, inside a button too', ['Enter', 'Esc', 'Shift'].every((key) => keycapFacts.texts.includes(key)) && keycapFacts.tags.join() === 'kbd' && keycapFacts.nowrap && keycapFacts.inButton, keycapFacts);
  const chipFacts = await read(`[...document.querySelectorAll('.gallery .ui-chip')].map((chip) => ({ text: chip.textContent.trim(), tone: chip.getAttribute('data-tone') }))`);
  check('chip: each tone is drawn and the neutral one has no tone attribute', chipFacts.some((chip) => chip.tone === null) && chipFacts.some((chip) => chip.text === 'Ready' && chip.tone === 'good') && chipFacts.some((chip) => chip.tone === 'warn') && chipFacts.some((chip) => chip.text === 'Blocked' && chip.tone === 'bad'), chipFacts);

  const choiceState = await read(`(() => {
    const row = document.getElementById('gallery-choice');
    const options = [...row.querySelectorAll('.ui-choice-option')];
    return { group: row.querySelector('[role="radiogroup"]') !== null, checked: options.map((option) => option.getAttribute('aria-checked')), tab: options.map((option) => option.getAttribute('tabindex')), disabled: options.map((option) => option.getAttribute('aria-disabled') === 'true'), titles: options.map((option) => option.getAttribute('title')), readout: document.getElementById('gallery-choice-readout').textContent };
  })()`);
  check('choice row: a radio group with one tab stop, a hint title and a disabled choice said', choiceState.group && choiceState.checked.join() === 'true,false,false,false' && choiceState.tab.join() === '0,-1,-1,-1' && choiceState.disabled.join() === 'false,false,false,true' && choiceState.titles[0] === 'Alphabetical' && choiceState.readout.includes('name'), choiceState);
  await read(`document.querySelectorAll('#gallery-choice .ui-choice-option')[1].click()`);
  await settle();
  const chosenByClick = await read(`(() => { const options = [...document.querySelectorAll('#gallery-choice .ui-choice-option')]; return { checked: options.map((option) => option.getAttribute('aria-checked')), readout: document.getElementById('gallery-choice-readout').textContent }; })()`);
  check('choice row: a click chooses one option', chosenByClick.checked.join() === 'false,true,false,false' && chosenByClick.readout.includes('size'), chosenByClick);
  await read(`document.querySelectorAll('#gallery-choice .ui-choice-option')[3].click()`);
  await settle();
  check('choice row: a disabled option cannot be chosen', (await read(`document.getElementById('gallery-choice-readout').textContent`)).includes('size'));
  await read(`document.querySelectorAll('#gallery-choice .ui-choice-option')[1].focus()`);
  await page.keyboard.press('ArrowRight');
  await settle();
  const afterArrow = await read(`(() => { const options = [...document.querySelectorAll('#gallery-choice .ui-choice-option')]; return { checked: options.map((option) => option.getAttribute('aria-checked')), focused: document.activeElement.textContent, readout: document.getElementById('gallery-choice-readout').textContent }; })()`);
  check('choice row: an arrow moves the choice and the focus', afterArrow.checked.join() === 'false,false,true,false' && afterArrow.focused === 'Recent' && afterArrow.readout.includes('recent'), afterArrow);
  await page.keyboard.press('ArrowRight');
  await settle();
  const afterWrap = await read(`(() => { const options = [...document.querySelectorAll('#gallery-choice .ui-choice-option')]; return { checked: options.map((option) => option.getAttribute('aria-checked')), focused: document.activeElement.textContent }; })()`);
  check('choice row: an arrow wraps past the disabled option to the first', afterWrap.checked.join() === 'true,false,false,false' && afterWrap.focused === 'Name', afterWrap);

  const actionFacts = await read(`(() => {
    const row = document.getElementById('gallery-action-row');
    const primaries = (id) => document.querySelectorAll('#' + id + ' .ui-button[data-variant="primary"]').length;
    return { primary: primaries('gallery-action-row'), quietPrimary: primaries('gallery-action-row-quiet'), display: getComputedStyle(row).display, children: row.querySelectorAll('.ui-button').length };
  })()`);
  check('action row: lays buttons in a row and holds at most one primary', actionFacts.primary === 1 && actionFacts.quietPrimary === 0 && actionFacts.display === 'flex' && actionFacts.children >= 2, actionFacts);

  const textFacts = await read(`(() => {
    const section = document.getElementById('gallery-section');
    const headings = [...section.querySelectorAll('.ui-heading')];
    const notes = [...section.querySelectorAll('.ui-note')];
    return { tag: section.tagName.toLowerCase(), sectionHeading: section.querySelector('.ui-heading')?.tagName.toLowerCase(), headingLevels: headings.map((heading) => heading.tagName.toLowerCase()), headingText: section.querySelector('.ui-heading')?.textContent, noteTones: notes.map((note) => note.getAttribute('data-tone')) };
  })()`);
  check('section, heading and note: a group with a heading, heading levels and notes with tones', textFacts.tag === 'section' && textFacts.sectionHeading === 'h3' && textFacts.headingLevels.includes('h2') && textFacts.headingText === 'Loadout' && textFacts.noteTones.includes('good') && textFacts.noteTones.includes('warn') && textFacts.noteTones.includes('bad') && textFacts.noteTones.includes(null), textFacts);

  const hintFacts = await read(`(() => {
    const button = document.getElementById('gallery-hint-button');
    const id = button.getAttribute('aria-describedby');
    const tip = id ? document.getElementById(id) : null;
    return { id, text: tip?.textContent, role: tip?.getAttribute('role'), visibility: tip ? getComputedStyle(tip).visibility : null };
  })()`);
  check('button: a hint describes the button through a tooltip, hidden until shown', hintFacts.text === 'Saves the current draft' && hintFacts.role === 'tooltip' && hintFacts.visibility === 'hidden', hintFacts);
  const hintShown = `(() => {
    const button = document.getElementById('gallery-hint-button');
    const id = button?.getAttribute('aria-describedby');
    const tip = id ? document.getElementById(id) : null;
    return { focused: document.activeElement && document.activeElement.id, focusVisible: Boolean(button?.matches(':focus-visible')), visibility: tip ? getComputedStyle(tip).visibility : null, opacity: tip ? getComputedStyle(tip).opacity : null };
  })()`;
  const hintIsShown = (facts) => facts.visibility === 'visible' && Number(facts.opacity) > 0.5;
  await page.hover('#gallery-hint-button');
  await settle();
  const hoveredHint = await read(hintShown);
  check('tooltip: hover shows its hint', hintIsShown(hoveredHint), hoveredHint);
  await page.mouse.move(0, 0);
  await settle();
  const leftHint = await read(hintShown);
  check('tooltip: moving the pointer off hides its hint', !hintIsShown(leftHint), leftHint);
  await page.click('#gallery-hint-button');
  await settle();
  await page.mouse.move(0, 0);
  await settle();
  const pressedHint = await read(hintShown);
  check('tooltip: a mouse press does not keep the hint shown after the pointer leaves, though the button keeps focus', pressedHint.focused === 'gallery-hint-button' && !hintIsShown(pressedHint), pressedHint);
  await read(`document.getElementById('gallery-key-button').focus()`);
  await page.keyboard.press('Tab');
  await settle();
  const keyboardHint = await read(hintShown);
  check('tooltip: keyboard focus shows its hint', keyboardHint.focused === 'gallery-hint-button' && keyboardHint.focusVisible && hintIsShown(keyboardHint), keyboardHint);
  await page.keyboard.press('Tab');
  await settle();
  const unfocusedHint = await read(hintShown);
  check('tooltip: moving keyboard focus on hides its hint', !hintIsShown(unfocusedHint), unfocusedHint);
  const tooltipChildFacts = await read(`(() => {
    const { html, mount, Tooltip } = Kit.ui;
    const held = { current: null };
    const view = mount(html\`<\${Tooltip} text="A tip"><button type="button" ref=\${held}>Go</button><//>\`, document.body);
    const button = view.el.querySelector('button');
    const facts = { kept: held.current === button && button !== null, describedBy: button?.getAttribute('aria-describedby'), tipId: view.el.querySelector('.ui-tip')?.id, wrapperDescribed: view.el.querySelector('.ui-tooltip')?.hasAttribute('aria-describedby') };
    view.dispose();
    return facts;
  })()`);
  check('tooltip: a single native child keeps its ref and carries the description itself', tooltipChildFacts.kept && Boolean(tooltipChildFacts.tipId) && tooltipChildFacts.describedBy === tooltipChildFacts.tipId && tooltipChildFacts.wrapperDescribed === false, tooltipChildFacts);
  const keyButtonFacts = await read(`(() => {
    const button = document.getElementById('gallery-key-button');
    const body = button.querySelector('.ui-button-body');
    return { hasBody: Boolean(body), first: body?.firstElementChild?.className, iconHidden: button.querySelector('.ui-button-icon')?.getAttribute('aria-hidden'), key: button.querySelector('.ui-keycap')?.textContent, keyClass: button.querySelector('.ui-keycap')?.classList.contains('ui-button-key'), text: button.querySelector('.ui-button-text')?.textContent };
  })()`);
  check('button: an icon leads the words and a key cap follows them', keyButtonFacts.hasBody && keyButtonFacts.first === 'ui-button-icon' && keyButtonFacts.iconHidden === 'true' && keyButtonFacts.key === 'Enter' && keyButtonFacts.keyClass && keyButtonFacts.text === 'Confirm', keyButtonFacts);

  // forms and lists: fields, inline form, rows, one-line empty, card head and foot, stepper leap, measured box
  const numberFacts = await read(`(() => {
    const input = document.getElementById('gallery-number');
    return { type: input.type, min: input.getAttribute('min'), max: input.getAttribute('max'), step: input.getAttribute('step'), inputMode: input.getAttribute('inputmode'), required: input.required };
  })()`);
  check('text field: a number field takes min, max, step, an input mode and required', numberFacts.type === 'number' && numberFacts.min === '1' && numberFacts.max === '9' && numberFacts.step === '1' && numberFacts.inputMode === 'numeric' && numberFacts.required === true, numberFacts);
  await page.fill('#gallery-number', '6');
  await page.locator('#gallery-number').blur();
  await settle();
  check('text field: a change notifies onChange with the text', (await read(`document.getElementById('gallery-number-changed').textContent`)) === '6', await read(`document.getElementById('gallery-number-changed').textContent`));

  const optionalFacts = await read(`(() => { const input = document.getElementById('gallery-name'); const locked = document.getElementById('gallery-number-locked'); return { required: input.required, inputMode: input.getAttribute('inputmode'), disabled: input.disabled, lockedDisabled: locked.disabled }; })()`);
  check('text field: required, an input mode and disabled are left out unless asked for, and disabled is drawn when asked', optionalFacts.required === false && optionalFacts.inputMode === null && optionalFacts.disabled === false && optionalFacts.lockedDisabled === true, optionalFacts);

  // text field: a ref reaches the input, and focus and blur report back
  await read(`document.getElementById('gallery-ref-field').scrollIntoView({ block: 'center' })`);
  await settle();
  check('text field: focus and blur are reported to the caller at first', (await read(`document.getElementById('gallery-ref-readout').textContent`)) === 'not focused');
  await page.click('#gallery-ref-focus');
  await page.keyboard.type('!');
  await settle();
  const refFieldFacts = await read(`(() => { const field = document.getElementById('gallery-ref-field'); return { focused: document.activeElement.id, value: field.value, start: field.selectionStart, end: field.selectionEnd, readout: document.getElementById('gallery-ref-readout').textContent }; })()`);
  check('text field: inputRef moves the focus into its input with the cursor at the end of its text, and onFocus reaches the caller', refFieldFacts.focused === 'gallery-ref-field' && refFieldFacts.value === 'Rook!' && refFieldFacts.start === 'Rook!'.length && refFieldFacts.end === 'Rook!'.length && refFieldFacts.readout === 'focused', refFieldFacts);
  await read(`document.getElementById('gallery-ref-field').blur()`);
  await settle();
  check('text field: onBlur reaches the caller', (await read(`document.getElementById('gallery-ref-readout').textContent`)) === 'blurred');

  const inlineReadout = `document.getElementById('gallery-inline-readout').textContent`;
  const inlineInitial = await read(inlineReadout);
  const submitKeycap = await read(`(() => { const button = document.querySelector('#gallery-inline-form button[type=submit]'); const cap = button?.querySelector('.ui-button-key'); return { text: cap?.textContent, after: cap ? button.querySelector('.ui-button-text')?.nextElementSibling === cap : false }; })()`);
  check('inline form: the send button carries the key cap it names, after its words', submitKeycap.text === 'Enter' && submitKeycap.after, submitKeycap);
  const emptyFacts = await read(`(() => ({ disabled: document.querySelector('#gallery-inline-form button[type=submit]').disabled, tag: document.getElementById('gallery-inline-form').tagName.toLowerCase() }))()`);
  await page.locator('#gallery-inline-name').focus();
  await page.keyboard.press('Enter');
  await settle();
  check('inline form: with canSubmit false the submit button is disabled and Enter in a field sends nothing', emptyFacts.tag === 'form' && emptyFacts.disabled === true && (await read(inlineReadout)) === inlineInitial, emptyFacts);
  await page.fill('#gallery-inline-name', 'Torch');
  await settle();
  await page.locator('#gallery-inline-name').focus();
  await page.keyboard.press('Enter');
  await settle();
  const inlineAfter = await read(`(() => ({ readout: document.getElementById('gallery-inline-readout').textContent, name: document.getElementById('gallery-inline-name').value, focused: document.activeElement.id }))()`);
  check('inline form: Enter in a field submits the form once, and the caller clears the field', inlineAfter.readout === 'Added 1: Torch' && inlineAfter.name === '' && inlineAfter.focused === 'gallery-inline-name', inlineAfter);
  await page.fill('#gallery-inline-name', 'Rope');
  await settle();
  await press('#gallery-inline-form button[type=submit]');
  check('inline form: a press of its button submits too', (await read(inlineReadout)) === 'Added 2: Torch, Rope', await read(inlineReadout));

  const rowFacts = await read(`(() => {
    const rows = document.getElementById('gallery-rows');
    const first = rows.querySelector('.ui-row');
    return { count: rows.querySelectorAll('.ui-row').length, list: rows.tagName.toLowerCase(), label: rows.getAttribute('aria-label'), hasNote: Boolean(first.querySelector('.ui-row-note')), hasControls: Boolean(first.querySelector('.ui-row-controls')) };
  })()`);
  check('rows: a list of rows with a label, a value, a note and controls', rowFacts.count >= 2 && rowFacts.list === 'ul' && rowFacts.label === 'Demo rows' && rowFacts.hasNote && rowFacts.hasControls, rowFacts);

  const emptyLine = await read(`(() => { const line = document.getElementById('gallery-empty-line'); const style = getComputedStyle(line); return { tag: line.tagName.toLowerCase(), variant: line.getAttribute('data-variant'), border: style.borderTopWidth, text: line.textContent.trim() }; })()`);
  check('empty: the one-line form is one quiet paragraph with no box', emptyLine.tag === 'p' && emptyLine.variant === 'line' && emptyLine.border === '0px' && emptyLine.text.length > 0, emptyLine);

  const cardFacts = await read(`(() => {
    const card = document.getElementById('gallery-card-head-foot');
    return { tag: card.tagName.toLowerCase(), head: Boolean(card.querySelector('.ui-card-head')), foot: Boolean(card.querySelector('.ui-card-foot')), nestedButton: Boolean(card.querySelector('button button')) };
  })()`);
  check('card: a plain card holds a head with tools and a foot for buttons', cardFacts.tag === 'article' && cardFacts.head && cardFacts.foot && !cardFacts.nestedButton, cardFacts);

  const stepperStart = await read(`document.querySelector('#gallery-stepper-leap .ui-stepper-value').getAttribute('aria-valuenow')`);
  await read(`document.querySelector('#gallery-stepper-leap .ui-stepper-value').focus()`);
  await page.keyboard.press('PageUp');
  await settle();
  const stepperLeaped = await read(`document.querySelector('#gallery-stepper-leap .ui-stepper-value').getAttribute('aria-valuenow')`);
  check('stepper: PageUp leaps by the leap amount', Number(stepperLeaped) === Number(stepperStart) + 5, { start: stepperStart, after: stepperLeaped });
  await page.keyboard.press('PageDown');
  await settle();
  check('stepper: PageDown leaps back', (await read(`document.querySelector('#gallery-stepper-leap .ui-stepper-value').getAttribute('aria-valuenow')`)) === stepperStart);
  await read(`document.querySelector('#gallery-stepper-leap .ui-stepper-leap-up').focus()`);
  await page.keyboard.press('Enter');
  await settle();
  check('stepper: a leap button moves by its leap', Number(await read(`document.querySelector('#gallery-stepper-leap .ui-stepper-value').getAttribute('aria-valuenow')`)) === Number(stepperStart) + 5);
  const stepperLabel = await read(`(() => { const label = document.querySelector('#gallery-stepper-leap .ui-label'); return { hidden: getComputedStyle(label).position === 'absolute' && label.getBoundingClientRect().width <= 1, text: label.textContent }; })()`);
  check('stepper: hideLabel keeps its label for screen readers only', stepperLabel.hidden && stepperLabel.text === 'Number', stepperLabel);
  await read(`document.querySelector('#gallery-stepper-leap .ui-stepper-value').focus()`);
  await page.keyboard.press('End');
  await settle();
  await page.keyboard.press('PageUp');
  await settle();
  const stepperTop = await read(`(() => { const root = document.getElementById('gallery-stepper-leap'); return { value: root.querySelector('.ui-stepper-value').getAttribute('aria-valuenow'), up: root.querySelector('.ui-stepper-leap-up').disabled, focusedInside: root.contains(document.activeElement) }; })()`);
  check('stepper: at the top PageUp leaves the amount, the leap button is disabled and the focus stays in the stepper', stepperTop.value === '20' && stepperTop.up === true && stepperTop.focusedInside, stepperTop);

  const measureBefore = await read(`document.getElementById('gallery-measure-readout').textContent`);
  await press('#gallery-measure-toggle');
  await page.waitForTimeout(350);
  const measureAfter = await read(`document.getElementById('gallery-measure-readout').textContent`);
  check('measured box: the hook reports the box size and follows a resize', /^120 × /.test(measureBefore) && /^240 × /.test(measureAfter), { before: measureBefore, after: measureAfter });

  // over a board: bubbles beside their speakers, clear of each other and of the board's control; a menu on a piece; a cut banner
  await read(`document.getElementById('gallery-board').scrollIntoView({ block: 'center' })`);
  await settle();
  const boardLayout = `(() => {
    const board = document.getElementById('gallery-board').getBoundingClientRect();
    const boxOf = (element) => { const box = element.getBoundingClientRect(); return { left: box.left - board.left, top: box.top - board.top, width: box.width, height: box.height }; };
    const said = (id) => {
      const surface = document.getElementById('gallery-said-' + id);
      if (!surface) return null;
      const bubble = surface.querySelector('.ui-bubble');
      const words = bubble.querySelector('.ui-bubble-words');
      const dots = bubble.querySelector('.ui-bubble-dots i');
      return { placed: surface.dataset.placed, small: surface.dataset.smaller === 'true' && bubble.dataset.small === 'true', seen: getComputedStyle(surface).visibility === 'visible', side: surface.dataset.side, box: boxOf(bubble), token: boxOf(document.getElementById('gallery-piece-' + id)),
        cut: Boolean(words) && words.scrollHeight > words.clientHeight + 1, lines: words ? Math.round(words.clientHeight / parseFloat(getComputedStyle(words).lineHeight)) : 0, said: bubble.textContent.trim(), pulse: dots ? getComputedStyle(dots).animationName : null, dotStrength: dots ? getComputedStyle(dots).opacity : null };
    };
    const speakers = ['archer', 'knight', 'scout', 'warden'];
    return { board: { width: board.width, height: board.height }, control: boxOf(document.getElementById('gallery-board-control')), ...Object.fromEntries(speakers.map((id) => [id, said(id)])), tokens: [...document.querySelectorAll('#gallery-board .gallery-piece')].map((piece) => boxOf(piece)), rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
  })()`;
  const overlaps = (one, other) => Math.min(one.left + one.width, other.left + other.width) > Math.max(one.left, other.left) && Math.min(one.top + one.height, other.top + other.height) > Math.max(one.top, other.top);
  const withinBoard = (box, board) => box.left >= 0 && box.top >= 0 && box.left + box.width <= board.width && box.top + box.height <= board.height;
  // A bubble with no free place for its words stands small, and with none for that either is not drawn: every drawn one
  // stands inside the board, clear of every piece, of the board's control and of every other bubble.
  const SPEAKERS = ['archer', 'knight', 'scout', 'warden'];
  const drawnOf = (layout) => SPEAKERS.filter((id) => layout[id] && layout[id].placed === 'true');
  const clearOfAll = (layout) =>
    SPEAKERS.every((id) => !layout[id] || layout[id].placed === 'true' || !layout[id].seen) &&
    drawnOf(layout).every((id) => layout[id].seen && withinBoard(layout[id].box, layout.board) && layout.tokens.every((token) => !overlaps(layout[id].box, token)) && !overlaps(layout[id].box, layout.control)) &&
    drawnOf(layout).every((id, index, drawn) => drawn.slice(index + 1).every((other) => !overlaps(layout[id].box, layout[other].box)));
  const shortSaid = await read(boardLayout);
  check('bubble: each stands inside the board, clear of its own speaker, of the other bubble and of the board\'s control', drawnOf(shortSaid).length === 2 && clearOfAll(shortSaid), shortSaid);
  await press('#gallery-said-next');
  await press('#gallery-said-next');
  const longSaid = await read(boardLayout);
  const mostWidth = Math.min(BUBBLE_MOST_REM * longSaid.rem, BUBBLE_MOST_SHARE * longSaid.board.width);
  const wholeLong = ['archer', 'knight'].filter((id) => !longSaid[id].small);
  check('bubble: long words are cut to three lines, and a bubble is no wider than 16rem or 70% of the board', wholeLong.length >= 1 && wholeLong.every((id) => longSaid[id].box.width <= mostWidth + 1) && (longSaid.archer.small || (longSaid.archer.cut && longSaid.archer.lines === BUBBLE_MOST_LINES)), { longSaid, mostWidth });
  check('bubble: long words still stand clear of everything, and one with no room for its words stands small instead of vanishing', drawnOf(longSaid).length === 2 && clearOfAll(longSaid), longSaid);
  await press('#gallery-said-walk');
  const walkedSaid = await read(boardLayout);
  check('bubble: when its speaker walks it moves with it and keeps its side', walkedSaid.archer.side === longSaid.archer.side && walkedSaid.archer.box.left > longSaid.archer.box.left, { before: longSaid.archer, after: walkedSaid.archer });
  // A listener on the board hears every press that reaches it; a press on a bubble must reach nothing under it.
  await read(`(window.__boardHeard = 0, ['pointerdown', 'pointerup', 'click', 'contextmenu'].forEach((type) => document.getElementById('gallery-board').addEventListener(type, () => (window.__boardHeard += 1))), true)`);
  // A press on a whole bubble takes it off (a small one is pressed to be read, below).
  const pressedOff = ['archer', 'knight'].find((id) => !walkedSaid[id].small);
  await page.click(`#gallery-said-${pressedOff} .ui-bubble`);
  await settle();
  check('bubble: a press takes it off and reaches nothing under it', (await read(`!document.getElementById('gallery-said-${pressedOff}') && window.__boardHeard === 0`)), await read(`window.__boardHeard`));
  await shot('over-a-board');

  const menuState = `(() => {
    const menu = document.getElementById('gallery-crate-menu');
    if (!menu) return { open: false, focus: document.activeElement && document.activeElement.id };
    const board = document.getElementById('gallery-board').getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const control = document.getElementById('gallery-board-control').getBoundingClientRect();
    const rows = [...menu.querySelectorAll('[role=menuitem]')];
    return { open: menu.dataset.placed === 'true', focusIndex: rows.indexOf(document.activeElement), focused: document.activeElement && document.activeElement.textContent.trim(), rowHeights: rows.map((row) => row.getBoundingClientRect().height), hit: parseFloat(getComputedStyle(rows[0]).getPropertyValue('min-height')), inside: box.left >= board.left && box.top >= board.top && box.right <= board.right && box.bottom <= board.bottom, clearOfControl: box.right <= control.left || box.left >= control.right || box.bottom <= control.top || box.top >= control.bottom, readout: document.getElementById('gallery-board-readout').textContent };
  })()`;
  await page.click('#gallery-piece-crate');
  await settle();
  const menuOpened = await read(menuState);
  check('context menu: a press on the piece opens it inside the board, clear of the control, with the first row focused', menuOpened.open && menuOpened.inside && menuOpened.clearOfControl && menuOpened.focused.startsWith('Open'), menuOpened);
  const openRowSaid = await accessibleFacts('#gallery-crate-menu [role="menuitem"]');
  check('menu row: its key cap is not read into its accessible name, and its key is announced as a shortcut', openRowSaid.role === 'menuitem' && openRowSaid.name === 'Open' && openRowSaid.keyShortcuts === 'O', openRowSaid);
  await read(`(() => { const host = document.createElement('div'); host.id = 'gallery-menu-row-probe'; document.body.appendChild(host); window.__menuRowProbe = Kit.ui.mount(Kit.ui.html\`<\${Kit.ui.MenuRow} label="Dismiss" keycap="Esc" onPress=\${() => {}} />\`, host); return true; })()`);
  const escRowSaid = await accessibleFacts('#gallery-menu-row-probe [role="menuitem"]');
  check('menu row: a short cap label is announced as its key name, and left out of the name', escRowSaid.role === 'menuitem' && escRowSaid.name === 'Dismiss' && escRowSaid.keyShortcuts === 'Escape', escRowSaid);
  await read(`(window.__menuRowProbe.dispose(), document.getElementById('gallery-menu-row-probe').remove(), true)`);
  check('context menu: every row is at least a finger high (44px)', menuOpened.rowHeights.every((height) => height >= 44), menuOpened.rowHeights);
  const focusedAfter = async (key) => { await page.keyboard.press(key); return (await read(menuState)).focusIndex; };
  const walkedRows = [await focusedAfter('ArrowDown'), await focusedAfter('ArrowDown'), await focusedAfter('End'), await focusedAfter('Home'), await focusedAfter('ArrowUp')];
  check('context menu: the arrows reach every row, a disabled one too, and wrap; Home and End jump', walkedRows.join(',') === '1,2,3,0,3', walkedRows);
  await focusedAfter('Home');
  await focusedAfter('ArrowDown');
  await focusedAfter('ArrowDown');
  await page.keyboard.press('Enter');
  await settle();
  const disabledPressed = await read(menuState);
  check('context menu: a disabled row takes focus but Enter does not press it', disabledPressed.open && disabledPressed.readout === 'Nothing chosen yet', disabledPressed);
  await page.keyboard.press('p');
  await settle();
  const keyPressed = await read(`({ readout: document.getElementById('gallery-board-readout').textContent, open: Boolean(document.getElementById('gallery-crate-menu')) })`);
  check('context menu: a row\'s key presses it (and this caller closes the menu on a choice)', keyPressed.readout === 'Chose: Push' && !keyPressed.open, keyPressed);
  await page.click('#gallery-piece-crate', { button: 'right' });
  await settle();
  check('context menu: a right click on the piece opens it too', (await read(menuState)).open, await read(menuState));
  await page.keyboard.press('Escape');
  await settle();
  check('context menu: Escape closes it and focus goes back to the piece', (await read(`!document.getElementById('gallery-crate-menu') && document.activeElement.id === 'gallery-piece-crate'`)), await read(`document.activeElement.id`));
  await page.click('#gallery-piece-crate');
  await settle();
  const boardCorner = await read(`(() => { const box = document.getElementById('gallery-board').getBoundingClientRect(); return { x: box.right - 20, y: box.bottom - 20 }; })()`);
  await page.mouse.click(boardCorner.x, boardCorner.y);
  await settle();
  check('context menu: a press outside it closes it', !(await read(menuState)).open, await read(menuState));

  // a crowd: words with no room stand as a small pulsing ellipsis beside their speaker; a press says them whole and lets
  // that speaker go first, so its words stand whole wherever they then fit
  await press('#gallery-said-next');
  await press('#gallery-said-next');
  await press('#gallery-said-next');
  await press('#gallery-said-crowd');
  const crowded = await read(boardLayout);
  const smallOnes = drawnOf(crowded).filter((id) => crowded[id].small);
  check('bubble: in a crowd, words with no room stand as a small bubble beside their speaker, clear of every piece, of the control and of the other bubbles', smallOnes.length >= 1 && drawnOf(crowded).length === SPEAKERS.length && clearOfAll(crowded), crowded);
  const firstSmall = smallOnes[0];
  check('bubble: a small one is a finger-sized ellipsis whose dots pulse, its words kept whole for a screen reader', Boolean(firstSmall) && crowded[firstSmall].pulse === 'ui-bubble-dot' && crowded[firstSmall].said.length > 0 && crowded[firstSmall].box.width >= MIN_HIT_PX && crowded[firstSmall].box.height >= MIN_HIT_PX, firstSmall && crowded[firstSmall]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stillDots = await read(boardLayout);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  check('reduced motion: a small bubble\'s ellipsis stands still, at full strength', Boolean(firstSmall) && stillDots[firstSmall].pulse === 'none' && stillDots[firstSmall].dotStrength === '1', firstSmall && stillDots[firstSmall]);
  await shot('bubble-crowd');
  const boardReadout = `document.getElementById('gallery-board-readout').textContent`;
  // A pointer's click scrolls whatever holds its target until the target shows, the board too, though it hides its
  // overflow: put the board back so boxes are read from its own corner.
  const unscrollBoard = () => read(`(() => { const board = document.getElementById('gallery-board'); board.scrollLeft = 0; board.scrollTop = 0; return true; })()`);
  await read(`(window.__boardHeard = 0, true)`);
  if (firstSmall) await page.click(`#gallery-said-${firstSmall} .ui-bubble`);
  await unscrollBoard();
  await settle();
  const heard = await read(boardReadout);
  const afterPress = await read(boardLayout);
  check('bubble: a press on a small one says its whole line where the page reads it whole, and reaches nothing under it', Boolean(firstSmall) && heard.endsWith(': ' + crowded[firstSmall].said) && (await read('window.__boardHeard')) === 0 && clearOfAll(afterPress), { heard, said: firstSmall && crowded[firstSmall].said, afterPress });
  await press('#gallery-said-crowd');
  await unscrollBoard();
  // Without the crowd, the speaker with no room for its words (a narrow board has one) is pressed: going first, its words stand whole.
  await press('#gallery-said-next');
  await press('#gallery-said-next');
  await press('#gallery-said-next');
  const pair = await read(boardLayout);
  const shortOfRoom = ['archer', 'knight'].find((id) => pair[id] && pair[id].small);
  if (shortOfRoom) {
    await page.click(`#gallery-said-${shortOfRoom} .ui-bubble`);
    await unscrollBoard();
    await settle();
    const promoted = await read(boardLayout);
    check('bubble: pressed, a small one\'s speaker goes first, and its words stand whole beside it, still clear of everything', !promoted[shortOfRoom].small && promoted[shortOfRoom].placed === 'true' && clearOfAll(promoted), { before: pair[shortOfRoom], after: promoted[shortOfRoom], promoted });
    await shot('bubble-promoted');
  } else {
    check('bubble: on a board wide enough for both long lines, neither is drawn small', ['archer', 'knight'].every((id) => pair[id] && pair[id].placed === 'true' && !pair[id].small) && clearOfAll(pair), pair);
  }

  const cutBanner = `(() => { const words = document.querySelector('#gallery-banner-cut .ui-banner-text'); return { cut: words.scrollHeight > words.clientHeight + 1, whole: words.getAttribute('title') }; })()`;
  await read(`document.getElementById('gallery-banner-cut').scrollIntoView({ block: 'center' })`);
  const bannerBefore = await read(cutBanner);
  await read(`document.querySelector('#gallery-banner-cut .ui-banner-text').focus()`);
  await settle();
  const bannerFocused = await read(cutBanner);
  check('banner: with mostLines its words are cut, carry the whole words, and read whole once focused', bannerBefore.cut && /folder you chose/.test(bannerBefore.whole) && !bannerFocused.cut, { bannerBefore, bannerFocused });
  // The focus leaves the banner here, so its words are cut again now and not under the next press: in the gallery's flow a
  // banner shrinking on a press elsewhere moves what was pressed between the pointer's down and up.
  await read(`(document.activeElement.blur(), true)`);

  // windows: a floating window over a pretend desk, opened, kept, moved and closed by mouse and keys
  await read(`document.getElementById('gallery-desk').scrollIntoView({ block: 'center' })`);
  await settle();
  const windowState = `(() => {
    const desk = document.getElementById('gallery-desk').getBoundingClientRect();
    const facts = (id) => {
      const node = document.getElementById('gallery-window-' + id);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      const bar = node.querySelector('.ui-window-bar').getBoundingClientRect();
      return { left: box.left - desk.left, top: box.top - desk.top, right: desk.right - box.right, barBottom: desk.bottom - bar.bottom, minimized: node.dataset.minimized === 'true', bodyShown: node.querySelector('.ui-window-body').getClientRects().length > 0, z: Number(getComputedStyle(node).zIndex) || 0, buttons: [...node.querySelectorAll('.ui-window-bar button')].map((button) => Math.round(Math.min(button.getBoundingClientRect().width, button.getBoundingClientRect().height))) };
    };
    const focused = document.activeElement;
    const holder = focused && focused.closest('.ui-window');
    return { journal: facts('journal'), lantern: facts('lantern'), focusId: focused && focused.id, focusIn: holder ? holder.id : null, readout: document.getElementById('gallery-windows-readout').textContent };
  })()`;
  await page.click('#gallery-open-journal');
  await settle();
  const windowOpened = await read(windowState);
  check('window: opening it puts the focus in it, and every button on its bar is a finger wide (44px)', windowOpened.focusIn === 'gallery-window-journal' && windowOpened.journal.buttons.length === 3 && windowOpened.journal.buttons.every((size) => size >= MIN_HIT_PX), windowOpened);
  const focusSaid = `(() => { const focused = document.activeElement; return focused.closest('#gallery-window-journal') ? (focused.getAttribute('aria-label') || focused.id || focused.tagName) : 'outside: ' + (focused.id || focused.tagName); })()`;
  const stopsAfter = async (key, count) => {
    const stops = [];
    for (let step = 0; step < count; step += 1) {
      await page.keyboard.press(key);
      stops.push(await read(focusSaid));
    }
    return stops;
  };
  const forwardStops = await stopsAfter('Tab', 6);
  check('window: Tab stays inside it and comes back round to its first control', forwardStops.every((stop) => !stop.startsWith('outside')) && forwardStops[0] === 'Move Journal' && forwardStops.indexOf('Move Journal', 1) > 0, forwardStops);
  const backwardStops = await stopsAfter('Shift+Tab', 6);
  check('window: Shift+Tab stays inside it too, round the other way', backwardStops.every((stop) => !stop.startsWith('outside')) && new Set(backwardStops).size < backwardStops.length, backwardStops);
  // A field keeps what is typed from the game under it, and lets Escape and Tab go on to the window around it.
  await read(`(window.__keysHeard = [], window.addEventListener('keydown', (event) => window.__keysHeard.push(event.key)), document.getElementById('gallery-journal-note').focus(), true)`);
  await page.keyboard.type('wx');
  const typedHeard = await read(`window.__keysHeard.join()`);
  check('text field: what is typed in it does not reach the page under it', typedHeard === '', typedHeard);
  await page.keyboard.press('Escape');
  await settle();
  const windowEscaped = await read(windowState);
  check('window: Escape closes it and the focus goes back to what opened it', windowEscaped.journal === null && windowEscaped.focusId === 'gallery-open-journal' && /escape/.test(windowEscaped.readout), windowEscaped);
  await page.click('#gallery-open-journal');
  await settle();
  await page.click('#gallery-window-journal .ui-window-close');
  await settle();
  const windowClosed = await read(windowState);
  check('window: its close button closes it, and the focus goes back to what opened it', windowClosed.journal === null && windowClosed.focusId === 'gallery-open-journal' && /close/.test(windowClosed.readout), windowClosed);
  await page.click('#gallery-open-journal');
  await page.click('#gallery-open-lantern');
  await settle();
  const lanternOnTop = await read(windowState);
  await page.click('#gallery-window-journal .ui-window-title');
  await settle();
  const journalOnTop = await read(windowState);
  check('window: the one opened last is on top, and a press on another puts that one on top', lanternOnTop.lantern.z > lanternOnTop.journal.z && journalOnTop.journal.z > journalOnTop.lantern.z, { lanternOnTop, journalOnTop });
  await page.click('#gallery-desk-piece');
  await settle();
  const windowLeft = await read(windowState);
  check('window: a pointer still reaches what is outside it, and the window stays', windowLeft.focusId === 'gallery-desk-piece' && windowLeft.journal !== null && /Piece pressed/.test(windowLeft.readout), windowLeft);
  await page.click('#gallery-window-lantern .ui-window-close');
  await settle();
  const dragFrom = await read(`(() => { const title = document.querySelector('#gallery-window-journal .ui-window-title').getBoundingClientRect(); return { x: title.left + 20, y: title.top + title.height / 2 }; })()`);
  const dragBy = async (dx, dy) => {
    // A short screen may have scrolled the bar out of sight: a pointer can only take what it can reach.
    const from = await read(`(() => { document.querySelector('#gallery-window-journal .ui-window-title').scrollIntoView({ block: 'nearest' }); const title = document.querySelector('#gallery-window-journal .ui-window-title').getBoundingClientRect(); return { x: title.left + 20, y: title.top + title.height / 2 }; })()`);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
    await page.mouse.up();
    await settle();
  };
  const beforeDrag = (await read(windowState)).journal;
  await dragBy(24, 30);
  const afterDrag = (await read(windowState)).journal;
  check('window: dragged by its bar, it follows the pointer', Math.round(afterDrag.left - beforeDrag.left) === 24 && Math.round(afterDrag.top - beforeDrag.top) === 30, { dragFrom, beforeDrag, afterDrag });
  await dragBy(3000, 3000);
  const pushed = (await read(windowState)).journal;
  check('window: dragged far past the edge, it stops with its right edge and its bar inside the desk', Math.abs(pushed.right) <= 1 && Math.abs(pushed.barBottom) <= 1, pushed);
  await dragBy(-3000, -3000);
  const pulled = (await read(windowState)).journal;
  check('window: dragged far the other way, it stops at the left and top edges', Math.abs(pulled.left) <= 1 && Math.abs(pulled.top) <= 1, pulled);
  await read(`document.querySelector('#gallery-window-journal .ui-window-grip').focus()`);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await settle();
  const nudged = (await read(windowState)).journal;
  check('window: an arrow on its grip moves it 16px that way', Math.round(nudged.left - pulled.left) === 16 && Math.round(nudged.top - pulled.top) === 16, { pulled, nudged });
  await page.click('#gallery-window-journal [aria-label="Minimize"]');
  await settle();
  const minimizedWindow = (await read(windowState)).journal;
  await page.click('#gallery-window-journal [aria-label="Restore"]');
  await settle();
  const restoredWindow = (await read(windowState)).journal;
  check('window: minimize leaves only its bar, and restore brings its body back', minimizedWindow.minimized && !minimizedWindow.bodyShown && !restoredWindow.minimized && restoredWindow.bodyShown, { minimizedWindow, restoredWindow });
  // Opened by the keyboard, the window rings its title, not its whole frame.
  await read(`document.getElementById('gallery-window-journal').focus()`);
  await page.keyboard.press('Escape');
  await settle();
  await read(`document.getElementById('gallery-open-journal').focus()`);
  await page.keyboard.press('Enter');
  await settle();
  const ringFacts = await read(`(() => {
    const node = document.getElementById('gallery-window-journal');
    if (!node) return null;
    const title = node.querySelector('.ui-window-title');
    return { focusVisible: node.matches(':focus-visible'), windowRing: getComputedStyle(node).outlineStyle, titleRing: getComputedStyle(title).outlineStyle, titleRingWidth: getComputedStyle(title).outlineWidth };
  })()`);
  check('window: opened by the keyboard, its focus ring is on its title, not round the whole window', Boolean(ringFacts) && ringFacts.focusVisible && ringFacts.windowRing === 'none' && ringFacts.titleRing === 'solid' && ringFacts.titleRingWidth !== '0px', ringFacts);
  // A figure in the window opens its breakdown by the keyboard, drawn whole past the window's scrolling body.
  const pace = '#gallery-window-journal .gallery-journal-pace .ui-popover-trigger';
  await read(`document.querySelector('${pace}').focus()`);
  await page.keyboard.press('Enter');
  await settle();
  const paceFacts = await read(`(() => {
    const panel = document.querySelector('#gallery-window-journal .gallery-journal-pace .ui-popover');
    const body = document.querySelector('#gallery-window-journal .ui-window-body').getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    // A corner of the panel outside the window's scrolling body: were the body cutting the panel off, that point would
    // show whatever lies under the window instead of the panel.
    const corners = [[box.left + 4, box.bottom - 4], [box.right - 4, box.bottom - 4], [box.right - 4, box.top + 4], [box.left + 4, box.top + 4]];
    const isOutsideBody = ([x, y]) => y > body.bottom || y < body.top || x > body.right || x < body.left;
    const isOnScreen = ([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
    const outside = corners.find((corner) => isOutsideBody(corner) && isOnScreen(corner)) || null;
    const hit = outside ? document.elementFromPoint(outside[0], outside[1]) : null;
    return { open: panel.matches(':popover-open'), outside, hitInPanel: Boolean(hit && panel.contains(hit)), panel: [box.left, box.top, box.right, box.bottom].map(Math.round), body: [body.left, body.top, body.right, body.bottom].map(Math.round) };
  })()`);
  check('popover: in a window, Enter on a figure opens its breakdown, drawn whole where it runs past the window\'s scrolling body', paceFacts.open && Boolean(paceFacts.outside) && paceFacts.hitInPanel, paceFacts);
  const paceSaid = await saidOf(pace);
  check('popover: a figure trigger is a button with the name the page gave, said to be expanded while open', paceSaid.role === 'button' && paceSaid.name === 'Pace 25, how it is worked out' && paceSaid.expanded === true, paceSaid);
  await shot('council-phone-window-popover');
  await page.keyboard.press('Escape');
  await settle();
  const paceEscaped = await read(`({ open: ${openPanels}, journal: Boolean(document.getElementById('gallery-window-journal')), focused: document.activeElement === document.querySelector('${pace}') })`);
  check('popover: Escape closes only the popover, not the window it sits in, and the focus goes back to the figure', paceEscaped.open === 0 && paceEscaped.journal && paceEscaped.focused, paceEscaped);
  const paceClosedSaid = await saidOf(pace);
  check('popover: closed again, the figure is said to be collapsed', paceClosedSaid.expanded === false, paceClosedSaid);
  await shot('windows');

  // the bottom sheet: a phone's panel that stays open beside the board, hidden down to its tabs by its handle
  await read(`document.getElementById('gallery-phone').scrollIntoView({ block: 'center' })`);
  await settle();
  const sheetState = `(() => {
    const sheet = document.getElementById('gallery-sheet');
    const phone = document.getElementById('gallery-phone').getBoundingClientRect();
    const box = sheet.getBoundingClientRect();
    const focused = document.activeElement;
    return {
      open: sheet.dataset.open,
      shown: [...sheet.querySelectorAll('[role=tabpanel]')].filter((panel) => !panel.hidden).map((panel) => panel.id.split('-panel-')[1]),
      height: Math.round(box.height), phoneHeight: Math.round(phone.height), bottomGap: Math.round(phone.bottom - box.bottom),
      focused: focused && focused.getAttribute('role') === 'tab' ? 'tab ' + focused.id.split('-tab-')[1] : focused && focused.id,
      tabHeights: [...sheet.querySelectorAll('[role=tab]')].map((tab) => Math.round(tab.getBoundingClientRect().height)),
      handle: sheet.querySelector('.ui-bottom-sheet-handle').getAttribute('aria-label'),
      most: parseFloat(getComputedStyle(sheet).maxHeight),
      fit: (() => { const fit = document.getElementById('gallery-sheet-fit').getBoundingClientRect(); return { left: fit.left, top: fit.top, right: fit.right, bottom: fit.bottom }; })(),
      sheetBox: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
      phoneBox: { left: phone.left, top: phone.top, right: phone.right, bottom: phone.bottom },
    };
  })()`;
  // The page's control on the sheet stands above its top edge: the two never overlap, and the control stays inside the phone.
  const fitClear = (state) => (state.fit.bottom <= state.sheetBox.top || state.fit.top >= state.sheetBox.bottom || state.fit.right <= state.sheetBox.left || state.fit.left >= state.sheetBox.right) && state.fit.bottom <= state.sheetBox.top && state.fit.top >= state.phoneBox.top && state.fit.left >= state.phoneBox.left;
  const sheetDown = await read(sheetState);
  check('bottom sheet: hidden, the page\'s control stands just above its top edge, clear of it', fitClear(sheetDown), sheetDown);
  check('bottom sheet: hidden, it is its handle and its tabs on the bottom edge, each tab a finger high', sheetDown.open === 'false' && sheetDown.shown.length === 0 && sheetDown.bottomGap === 0 && sheetDown.height <= MIN_HIT_PX * 3 && sheetDown.tabHeights.every((height) => height >= MIN_HIT_PX), sheetDown);
  await page.click('#gallery-sheet [role=tab][aria-controls$="-panel-chat"]');
  await settle();
  const sheetChat = await read(sheetState);
  const chatTabSaid = await accessibleFacts('#gallery-sheet [role="tab"][aria-controls$="-panel-chat"]');
  check('bottom sheet: a tab is named by its own accessible name, not by its mark read into its label', chatTabSaid.role === 'tab' && chatTabSaid.name === 'Chat, two new messages', chatTabSaid);
  const bagTabSaid = await accessibleFacts('#gallery-sheet [role="tab"][aria-controls$="-panel-bag"]');
  check('bottom sheet: a tab with no mark is named by its label', bagTabSaid.role === 'tab' && bagTabSaid.name === 'Bag', bagTabSaid);
  check('bottom sheet: open, the page\'s control rises with it and still stands clear of it', fitClear(sheetChat) && sheetChat.fit.bottom < sheetDown.fit.bottom, { sheetDown: sheetDown.fit, sheetChat });
  check('bottom sheet: a tab opens the panel on that tab, and the board above keeps two fifths of its height', sheetChat.open === 'true' && sheetChat.shown.join() === 'chat' && sheetChat.height <= sheetChat.phoneHeight * 0.6 + 1 && sheetChat.most <= sheetChat.phoneHeight * 0.6 + 1, sheetChat);
  await page.click('#gallery-sheet [role=tab][aria-controls$="-panel-notes"]');
  await page.fill('#gallery-sheet-note', 'Rope by the well');
  await page.click('#gallery-sheet [role=tab][aria-controls$="-panel-bag"]');
  await page.click('#gallery-sheet [role=tab][aria-controls$="-panel-notes"]');
  await settle();
  const keptNote = await read(`document.getElementById('gallery-sheet-note').value`);
  check('bottom sheet: what was typed in a tab is still there when that tab is chosen again', keptNote === 'Rope by the well', keptNote);
  const tabFocusAfter = async (key) => {
    await page.keyboard.press(key);
    return (await read(sheetState)).focused;
  };
  const tabWalk = [await tabFocusAfter('ArrowRight'), await tabFocusAfter('End'), await tabFocusAfter('Home'), await tabFocusAfter('ArrowLeft')];
  check('bottom sheet: the arrows, Home and End move along the tabs and wrap', tabWalk.join() === 'tab chat,tab prep,tab bag,tab prep', tabWalk);
  await read(`document.getElementById('gallery-sheet-note').focus()`);
  await page.keyboard.press('Escape');
  await settle();
  const sheetEscaped = await read(sheetState);
  check('bottom sheet: Escape hides it, and the focus goes to the tab it showed', sheetEscaped.open === 'false' && sheetEscaped.focused === 'tab notes' && sheetEscaped.handle === 'Show panel', sheetEscaped);
  await page.click('#gallery-sheet .ui-bottom-sheet-handle');
  await settle();
  const sheetAgain = await read(sheetState);
  await shot('bottom-sheet');
  await page.click('#gallery-sheet .ui-bottom-sheet-handle');
  await settle();
  const sheetHidden = await read(sheetState);
  check('bottom sheet: its handle shows the same tab again, and hides it', sheetAgain.open === 'true' && sheetAgain.shown.join() === 'notes' && sheetHidden.open === 'false' && sheetHidden.shown.length === 0, { sheetAgain, sheetHidden });
  // A 390px phone page with five tabs: a word mark draws a dot beside a 99+ count and never runs into that neighbour.
  await read(`(() => {
    const host = document.createElement('div');
    host.id = 'gallery-sheet-390';
    host.style.cssText = 'position: absolute; left: 0; top: 0; width: ${PHONE_WIDTH_PX}px; z-index: 99;';
    document.body.appendChild(host);
    const icon = (path) => Kit.ui.createElement(Kit.ui.Icon, { path });
    const tabs = [
      { id: 'bag', label: 'Bag', icon: icon('M6 8h12l-1 12H7zM9 8V6a3 3 0 0 1 6 0v2'), content: 'Bag' },
      { id: 'notes', label: 'Notes', icon: icon('M6 4h12v16H6zM9 9h6M9 13h6M9 17h3'), content: 'Notes' },
      { id: 'chat', label: 'Chat', icon: icon('M4 5h16v11H9l-5 4z'), mark: 2, name: 'Chat, two new messages', content: 'Chat' },
      { id: 'requests', label: 'Requests', icon: icon('M4 5h16v11H9l-5 4z'), mark: 'needs answer', markTone: 'good', content: 'Requests' },
      { id: 'prep', label: 'Prep', icon: icon('M9 11a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M17 14a6 6 0 0 1 4 6'), mark: '99+', markTone: 'bad', content: 'Prep' },
    ];
    window.__sheet390 = Kit.ui.mount(Kit.ui.createElement(Kit.ui.BottomSheet, { label: 'Panels', tabs, open: false, onOpen: () => {} }), host);
    return true;
  })()`);
  const sheet390 = await read(`(() => {
    const sheet = document.querySelector('#gallery-sheet-390 .ui-bottom-sheet');
    const sheetBox = sheet.getBoundingClientRect();
    const tabs = [...sheet.querySelectorAll('[role="tab"]')];
    const probe = (token) => {
      const element = document.createElement('span');
      element.style.background = 'var(' + token + ')';
      sheet.appendChild(element);
      const colour = getComputedStyle(element).backgroundColor;
      element.remove();
      return colour;
    };
    const marks = tabs.flatMap((tab) => {
      const tabBox = tab.getBoundingClientRect();
      const mark = tab.querySelector('.ui-bottom-sheet-mark');
      if (!mark) return [];
      const markBox = mark.getBoundingClientRect();
      const style = getComputedStyle(mark);
      return [{
        id: tab.getAttribute('aria-label') || tab.textContent.trim(),
        kind: mark.dataset.kind, tone: mark.dataset.tone, text: mark.textContent,
        width: Math.round(markBox.width * 10) / 10, height: Math.round(markBox.height * 10) / 10,
        radius: style.borderRadius, background: style.backgroundColor,
        inside: markBox.left >= tabBox.left - ${BOX_TOLERANCE_PX} && markBox.right <= tabBox.right + ${BOX_TOLERANCE_PX} && markBox.top >= tabBox.top - ${BOX_TOLERANCE_PX} && markBox.bottom <= tabBox.bottom + ${BOX_TOLERANCE_PX},
        gaps: { left: Math.round((markBox.left - tabBox.left) * 10) / 10, right: Math.round((tabBox.right - markBox.right) * 10) / 10, top: Math.round((markBox.top - tabBox.top) * 10) / 10, bottom: Math.round((tabBox.bottom - markBox.bottom) * 10) / 10 },
      }];
    });
    return { width: Math.round(sheetBox.width * 10) / 10, tabs: tabs.length, marks, good: probe('--ui-good'), bad: probe('--hot') };
  })()`);
  const wordMark = sheet390.marks.find((mark) => mark.kind === 'word');
  const countMark = sheet390.marks.find((mark) => mark.text === '99+');
  check('bottom sheet: on a 390px page with five tabs no mark crosses its tab\'s edge', sheet390.width === PHONE_WIDTH_PX && sheet390.tabs === 5 && sheet390.marks.length === 3 && sheet390.marks.every((mark) => mark.inside), sheet390);
  check('bottom sheet: a word mark draws a small tone-kept dot and a count draws its badge', wordMark && wordMark.text === '' && wordMark.width === wordMark.height && wordMark.width <= DOT_MOST_PX && wordMark.radius === '50%' && wordMark.tone === 'good' && wordMark.background === sheet390.good && countMark && countMark.text === '99+' && countMark.tone === 'bad' && countMark.background === sheet390.bad, { wordMark, countMark, good: sheet390.good, bad: sheet390.bad });
  const requestsTabSaid = await accessibleFacts('#gallery-sheet-390 [role="tab"][aria-controls$="-panel-requests"]');
  const requestsHint = await read(`document.querySelector('#gallery-sheet-390 [role="tab"][aria-controls$="-panel-requests"]').getAttribute('title')`);
  check('bottom sheet: a word mark is in the tab\'s computed name and its hover hint', requestsTabSaid.role === 'tab' && requestsTabSaid.name === 'Requests, needs answer' && requestsHint === 'needs answer', { requestsTabSaid, requestsHint });
  const chatTab390Said = await accessibleFacts('#gallery-sheet-390 [role="tab"][aria-controls$="-panel-chat"]');
  check('bottom sheet: a tab keeps its own accessible name over its mark on a 390px page', chatTab390Said.role === 'tab' && chatTab390Said.name === 'Chat, two new messages', chatTab390Said);
  await read(`(() => { window.__sheet390.dispose(); document.getElementById('gallery-sheet-390').remove(); return true; })()`);
  await devtoolsForNames.detach();
  await press('#gallery-said-next');
  await press('#gallery-measure-toggle');
  await page.waitForTimeout(350);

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
  await press('#gallery-burst');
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
  await read(`document.querySelector('.gallery-drop-rates [popovertarget]').scrollIntoView({ block: 'center' })`);
  await page.click('.gallery-drop-rates [popovertarget]');
  await settle();
  const popoverBox = await read(`(() => { const panel = document.querySelector('.ui-popover:popover-open'); if (!panel) return null; const box = panel.getBoundingClientRect(); const button = document.querySelector('.gallery-drop-rates [popovertarget]').getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: innerWidth, height: innerHeight, buttonTop: button.top, buttonBottom: button.bottom }; })()`);
  check('popover: opens on screen next to its button', Boolean(popoverBox) && popoverBox.left >= 0 && popoverBox.right <= popoverBox.width && popoverBox.top >= 0 && popoverBox.bottom <= popoverBox.height, popoverBox);
  const roomUnder = popoverBox && popoverBox.height - popoverBox.buttonBottom >= popoverBox.bottom - popoverBox.top;
  check('popover: under its button when there is room under it, else over it', Boolean(popoverBox) && (roomUnder ? popoverBox.top >= popoverBox.buttonBottom : popoverBox.bottom <= popoverBox.buttonTop), { popoverBox, roomUnder });
  await shot('popover');
  await page.keyboard.press('Escape');
  await settle();
  check('popover: Escape closes it', !(await read(`Boolean(document.querySelector('.ui-popover:popover-open'))`)));

  // a figure and a whole row as the trigger: by the keyboard, by a screen reader, by touch on the phone page and on a desk
  const guard = '.gallery-guard-figure .ui-popover-trigger';
  const hideRow = '#gallery-skill-rows li:first-child .ui-popover-trigger';
  const guardPanel = `document.querySelector('.gallery-guard-figure .ui-popover')`;
  const hidePanel = `document.querySelector('#gallery-skill-rows li:first-child .ui-popover')`;
  await read(`document.querySelector('${guard}').scrollIntoView({ block: 'center' })`);
  await read(`document.querySelector('${guard}').focus()`);
  await page.keyboard.press(' ');
  await settle();
  const guardOpen = await read(`(() => { const panel = ${guardPanel}; return { open: panel.matches(':popover-open'), lines: [...panel.querySelectorAll('.ui-breakdown-line')].map((line) => line.querySelector('dt').textContent + ' ' + line.querySelector('dd').textContent) }; })()`);
  check('popover: Space on a focused figure opens what the number is made of, line by line, the total last', guardOpen.open && guardOpen.lines.join('|') === ['Base 10', 'Quickness +2', 'Buckler +2', 'Tired ' + MINUS_SIGN + '1', 'Guard 13'].join('|'), guardOpen);
  await page.keyboard.press('Escape');
  await settle();
  check('popover: Escape closes it and gives the focus back to the figure', (await read(openPanels)) === 0 && (await read(`document.activeElement === document.querySelector('${guard}')`)), await read(`document.activeElement.className`));
  await read(`document.querySelector('${hideRow}').focus()`);
  await page.keyboard.press('Enter');
  await settle();
  check('popover: Enter on a focused row opens its breakdown', await read(`${hidePanel}.matches(':popover-open')`));
  await page.keyboard.press('Escape');
  await settle();
  const guardSaid = await saidOf(guard);
  const rowSaid = await saidOf(hideRow);
  check('popover: a figure and a row are buttons named in full for a screen reader, said to be collapsed while shut', guardSaid.role === 'button' && guardSaid.name === 'Guard 13, how it is worked out' && guardSaid.expanded === false && rowSaid.role === 'button' && rowSaid.name === 'Hide +5, how it is worked out', { guardSaid, rowSaid });
  const rowFill = await read(`(() => {
    const trigger = document.querySelector('${hideRow}');
    const item = trigger.closest('li').getBoundingClientRect();
    const box = trigger.getBoundingClientRect();
    const parts = [...trigger.querySelectorAll('.ui-popover-trigger-body > span')].map((part) => part.getBoundingClientRect());
    return { itemWidth: Math.round(item.width), triggerWidth: Math.round(box.width), nameFromStart: Math.round(parts[0].left - box.left), valueFromEnd: Math.round(box.right - parts[1].right), height: Math.round(box.height) };
  })()`);
  check('popover: a row trigger spans its row, its name at the start and its value at the end, a finger tall', Math.abs(rowFill.itemWidth - rowFill.triggerWidth) <= 1 && rowFill.nameFromStart <= 12 && rowFill.valueFromEnd <= 12 && rowFill.height >= MIN_HIT_PX, rowFill);
  /** Where nothing can be pressed: the middle of the popover section's own heading. */
  const tapAside = async () => {
    const spot = await read(`(() => { const heading = [...document.querySelectorAll('.gallery h2, .gallery h3')].find((each) => each.textContent.includes('Popover and tooltip')); heading.scrollIntoView({ block: 'center' }); const box = heading.getBoundingClientRect(); return { x: box.left + 4, y: box.top + box.height / 2 }; })()`);
    await page.touchscreen.tap(spot.x, spot.y);
    await settle();
  };
  const panelFacts = (panel) => `(() => { const panel = ${panel}; const box = panel.getBoundingClientRect(); return { open: panel.matches(':popover-open'), onScreen: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, others: ${openPanels} }; })()`;
  const longRowFacts = `(() => {
    const row = document.getElementById('gallery-row-long');
    row.scrollIntoView({ block: 'center' });
    const box = row.getBoundingClientRect();
    const main = row.querySelector('.ui-row-main').getBoundingClientRect();
    const button = row.querySelector('.ui-row-controls .ui-button').getBoundingClientRect();
    return { rowWidth: Math.round(box.width), fromEnd: Math.round(box.right - button.right), sameLine: button.top < main.bottom - 1, under: button.top >= main.bottom - 1 };
  })()`;
  const viewportBefore = page.viewportSize();
  for (const [where, size] of [['phone', viewportBefore], ['desk', DESK_VIEWPORT]]) {
    await page.setViewportSize(size);
    await settle();
    await tapOn(guard);
    const tapped = await read(panelFacts(guardPanel));
    check(`popover (${where}): a tap on a figure opens its breakdown, whole on the screen`, tapped.open && tapped.onScreen && tapped.others === 1, tapped);
    await shot(`council-${where}-popover-figure`);
    await tapOn(hideRow);
    const rowTapped = await read(panelFacts(hidePanel));
    check(`popover (${where}): a tap on a row opens its breakdown, whole on the screen, and the open one closes`, rowTapped.open && rowTapped.onScreen && rowTapped.others === 1, rowTapped);
    await shot(`council-${where}-popover-row`);
    await tapAside();
    check(`popover (${where}): a tap elsewhere closes it`, (await read(openPanels)) === 0, await read(openPanels));
    const rowAtEnd = await read(longRowFacts);
    check(`row (${where}): with room, a long row keeps its controls on its line, at its end`, rowAtEnd.sameLine && Math.abs(rowAtEnd.fromEnd) <= 1, rowAtEnd);
    await shot(`council-${where}-rows`);
  }
  await page.setViewportSize(viewportBefore);
  await settle();
  await read(`(document.getElementById('gallery-row-long').style.maxWidth = '${NARROW_ROW_PX}px', true)`);
  await settle();
  const rowNarrow = await read(longRowFacts);
  await read(`(document.getElementById('gallery-row-long').style.maxWidth = '', true)`);
  check(`row: squeezed to ${NARROW_ROW_PX}px, its controls go under its label and stay at its end`, rowNarrow.under && Math.abs(rowNarrow.fromEnd) <= 1, rowNarrow);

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
  // A parent handing Select new plain choices and a new plain value together in one redraw.
  const selectSwapErrorsBefore = session.errors.length;
  await read(`(() => {
    const host = document.createElement('div');
    host.id = 'gallery-select-swap-probe';
    document.body.appendChild(host);
    const firstChoices = [{ id: 'p-1', label: 'One' }, { id: 'p-2', label: 'Two' }];
    const nextChoices = [{ id: 'p-3', label: 'Three' }, { id: 'p-4', label: 'Four' }];
    const snapshot = Kit.ui.signal({ choices: firstChoices, value: 'p-2' });
    const Swap = () => {
      const shown = snapshot.value;
      return Kit.ui.createElement(Kit.ui.Select, { id: 'gallery-select-swap', label: 'Creature', options: shown.choices, value: shown.value });
    };
    window.__selectSwapProbe = { mount: Kit.ui.mount(Kit.ui.createElement(Swap, null), host), snapshot, nextChoices };
    return true;
  })()`);
  await settle();
  const selectSwapBefore = await read(`document.getElementById('gallery-select-swap').value`);
  await read(`(window.__selectSwapProbe.snapshot.value = { choices: window.__selectSwapProbe.nextChoices, value: 'p-4' }, true)`);
  await settle();
  const selectSwapAfter = await read(`(() => { const select = document.getElementById('gallery-select-swap'); return select ? { value: select.value, labels: [...select.options].map((option) => option.label) } : null; })()`);
  check('select: new choices and a new plain value together in one redraw are taken at once, with no page error', selectSwapBefore === 'p-2' && Boolean(selectSwapAfter) && selectSwapAfter.value === 'p-4' && selectSwapAfter.labels.join() === 'Three,Four' && session.errors.length === selectSwapErrorsBefore, { selectSwapBefore, selectSwapAfter, errors: session.errors.slice(selectSwapErrorsBefore) });
  await read(`(window.__selectSwapProbe.mount.dispose(), document.getElementById('gallery-select-swap-probe').remove(), true)`);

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
  check('banner: drawn in the page where it is put, within the screen width, announced as a status (an alert when bad)', bannerFacts.count === 12 && bannerFacts.positions.join() === 'static' && bannerFacts.roles === 'status,status,alert,status,status,status,status,status,alert,status,status,status' && bannerFacts.insidePage && bannerFacts.wide, bannerFacts);
  await press('#gallery-inline-banner button');
  const toneFacts = await read(`(() => {
    const banners = [...document.querySelectorAll('.gallery-section .ui-banner')];
    const neutral = banners.find((banner) => !banner.dataset.tone);
    const ofTone = (tone) => banners.find((banner) => banner.dataset.tone === tone && !banner.querySelector('.gallery-icon'));
    const factsOf = (banner) => ({ edge: getComputedStyle(banner).borderTopColor, wash: getComputedStyle(banner).backgroundImage, sign: banner.querySelector('.ui-banner-icon path') ? banner.querySelector('.ui-banner-icon path').getAttribute('d') : null, signHidden: banner.querySelector('.ui-banner-icon') ? banner.querySelector('.ui-banner-icon').getAttribute('aria-hidden') : null });
    return { neutral: factsOf(neutral), bad: factsOf(ofTone('bad')), warn: factsOf(ofTone('warn')), good: factsOf(ofTone('good')) };
  })()`);
  const TONES = ['bad', 'warn', 'good'];
  check('banner: a tone tints the surface and keeps the quiet edge every banner has (no bright border)', TONES.every((tone) => toneFacts[tone].edge === toneFacts.neutral.edge && toneFacts[tone].wash.includes('gradient')) && new Set(TONES.map((tone) => toneFacts[tone].wash)).size === 3 && toneFacts.neutral.wash === 'none', toneFacts);
  check('banner: each tone leads with a sign of its own shape, hidden from a screen reader, so colour is not all that tells them apart', new Set(TONES.map((tone) => toneFacts[tone].sign)).size === 3 && TONES.every((tone) => toneFacts[tone].sign && toneFacts[tone].signHidden === 'true') && toneFacts.neutral.sign === null, toneFacts);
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
    const before = { tint: getComputedStyle(banner).backgroundColor, wash: getComputedStyle(banner).backgroundImage, title: getComputedStyle(banner.querySelector('b')).fontSize };
    const style = document.createElement('style');
    style.id = 'test-restyle';
    style.textContent = '.page-said { background: rgb(1, 2, 3); } .page-said b { font-size: 31px; } .page-sized { --ui-title-size: 27px; }';
    document.head.append(style);
    banner.classList.add('page-said');
    const said = { tint: getComputedStyle(banner).backgroundColor, wash: getComputedStyle(banner).backgroundImage, title: getComputedStyle(banner.querySelector('b')).fontSize };
    banner.classList.remove('page-said');
    banner.classList.add('page-sized');
    const sized = getComputedStyle(banner.querySelector('b')).fontSize;
    banner.classList.remove('page-sized');
    style.remove();
    return { before, said, sized, after: getComputedStyle(banner.querySelector('b')).fontSize };
  })()`);
  check('restyle: a page\'s one class beats the warn tint and the title size of a banner', restyled.said.tint === 'rgb(1, 2, 3)' && restyled.said.wash === 'none' && restyled.said.title === '31px' && restyled.before.tint !== 'rgb(1, 2, 3)', restyled);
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
  // ---- step rail and reading list: a garden planned in steps ----
  const stepButton = (index) => `#gallery-steps .ui-step-rail-step:nth-child(${index}) .ui-step-rail-button`;
  const railState = `(() => { const rail = document.getElementById('gallery-steps'); const current = rail.querySelector('[aria-current="step"]'); return { lying: rail.hasAttribute('data-lying'), open: rail.hasAttribute('data-open'), listed: rail.querySelectorAll('.ui-step-rail-step').length, current: current ? current.textContent.trim() : null, place: (rail.querySelector('.ui-step-rail-place') || {}).textContent }; })()`;
  /** On a narrow screen the rail lies along the top: its one line opens the list. */
  const openRail = async () => {
    if ((await read(railState)).lying && !(await read(railState)).open) await press('#gallery-steps .ui-step-rail-place');
  };
  await read(`document.getElementById('gallery-garden').scrollIntoView({ block: 'start' })`);
  await settle();
  const railStart = await read(railState);
  const railSaid = await saidOf('#gallery-steps');
  check('step rail: a navigation list named by the page', railSaid.role === 'navigation' && railSaid.name === 'Steps of the garden', railSaid);
  if (railStart.lying) {
    const placeSaid = await saidOf('#gallery-steps .ui-step-rail-place');
    check('step rail: lying, it is one line saying where the open step stands, shut, with the list not drawn', placeSaid.name === '1 of 5: Bed' && placeSaid.expanded === false && railStart.listed === 0, { placeSaid, railStart });
    await openRail();
    check('step rail: lying, its line opens the list under it', (await read(railState)).listed === 5 && (await saidOf('#gallery-steps .ui-step-rail-place')).expanded === true, await read(railState));
  } else {
    check('step rail: standing, every step is listed', railStart.listed === 5, railStart);
  }
  await shot('step-rail');
  const bedSaid = await saidOf(stepButton(1));
  const waterSaid = await saidOf(stepButton(3));
  check('step rail: a step is named by its name alone and says after it whether it is done', bedSaid.name === 'Bed' && bedSaid.description === 'Not done yet', bedSaid);
  check('step rail: the open step is marked as the current step', (await read(`document.querySelector('${stepButton(1)}').getAttribute('aria-current')`)) === 'step');
  check('step rail: a step that waits is said to be unavailable, with why, and shows why under its name', waterSaid.name === 'Watering' && waterSaid.description === 'Unavailable: Choose seeds first' && (await read(`document.querySelector('${stepButton(3)}').getAttribute('aria-disabled')`)) === 'true' && (await read(`document.querySelector('${stepButton(3)} .ui-step-rail-answer').textContent`)) === 'Choose seeds first', waterSaid);
  const errorsBeforeWaitingPress = session.errors.length;
  await press(stepButton(3));
  const afterWaitingPress = await read(`({ rail: ${railState}, bedsShown: Boolean(document.querySelector('#gallery-beds [role="listbox"]')), wateringShown: Boolean(document.getElementById('gallery-watering')) })`);
  check('step rail: a press on a step that waits opens nothing', afterWaitingPress.rail.current !== null && afterWaitingPress.rail.current.startsWith('1') && afterWaitingPress.bedsShown && !afterWaitingPress.wateringShown && session.errors.length === errorsBeforeWaitingPress, { afterWaitingPress, errors: session.errors.slice(errorsBeforeWaitingPress) });
  const railSizes = await read(`[...document.querySelectorAll('#gallery-steps button, #gallery-garden [role="option"]')].map((element) => Math.round(Math.min(element.getBoundingClientRect().height, element.getBoundingClientRect().width)))`);
  check('step rail and reading list: every step and every row is at least 44px', railSizes.length > 0 && railSizes.every((side) => side >= MIN_HIT_PX), railSizes);

  // the beds: four rows, so no search; the pane follows the focus before anything is chosen
  check('reading list: four rows offer no search', !(await read(`Boolean(document.querySelector('#gallery-beds input[type="search"]'))`)));
  const bedsSaid = await saidOf('#gallery-beds [role="listbox"]');
  const firstBedSaid = await saidOf('#gallery-beds [role="option"]');
  check('reading list: a listbox named by the page, each row named by its name and its line', bedsSaid.role === 'listbox' && bedsSaid.name === 'Beds' && firstBedSaid.name.includes('Raised bed') && firstBedSaid.name.includes('2 by 1 metres'), { bedsSaid, firstBedSaid });
  await read(`document.querySelector('#gallery-beds [role="option"]').focus()`);
  await page.keyboard.press('ArrowDown');
  await settle();
  const paneTitle = `(document.querySelector('#gallery-beds .ui-reading-title') || {}).textContent`;
  check('reading list: the arrow keys move the focus and the pane reads the row in focus before it is chosen', (await read(paneTitle)) === 'Border' && (await read(`document.querySelectorAll('#gallery-beds [aria-selected="true"]').length`)) === 0, await read(paneTitle));
  await page.keyboard.press('Enter');
  await settle();
  await openRail();
  const bedDone = await saidOf(stepButton(1));
  check('reading list: Enter chooses the row in focus, and the rail says the step is done with the answer', (await read(`document.querySelector('#gallery-beds [aria-selected="true"]').textContent`)).includes('Border') && bedDone.description === 'Done: Border', bedDone);
  await shot('reading-list-beds');

  // A long answer in a narrow rail wraps to a second line before it is cut, and is cut after two.
  const STEP_ANSWER_PROBE = Object.freeze({ widthPx: 200, twoLines: 'Pea, Runner bean, Carrot, Beetroot', manyLines: 'Pea, Runner bean, Carrot, Beetroot, Lettuce, Chard, Radish, Garlic, Onion, Leek' });
  await read(`(() => {
    const host = document.createElement('div');
    host.id = 'gallery-step-answer-probe';
    host.style.width = '${STEP_ANSWER_PROBE.widthPx}px';
    document.body.appendChild(host);
    const steps = [{ id: 'one', label: 'Seeds', answer: '${STEP_ANSWER_PROBE.twoLines}', done: true }, { id: 'two', label: 'More', answer: '${STEP_ANSWER_PROBE.manyLines}', done: true }, { id: 'three', label: 'Review' }];
    window.__stepAnswerProbe = Kit.ui.mount(Kit.ui.html\`<\${Kit.ui.StepRail} label="Probe" steps=\${steps} current="three" />\`, host);
    return true;
  })()`);
  await settle();
  const answerLines = await read(`(() => {
    const answers = [...document.querySelectorAll('#gallery-step-answer-probe .ui-step-rail-answer')];
    return answers.map((answer) => { const lineHeight = parseFloat(getComputedStyle(answer).lineHeight); return { lines: Math.round(answer.getBoundingClientRect().height / lineHeight), cutSideways: answer.scrollWidth > answer.clientWidth + 1, cutDown: answer.scrollHeight > answer.clientHeight + 1 }; });
  })()`);
  await read(`(window.__stepAnswerProbe.dispose(), document.getElementById('gallery-step-answer-probe').remove(), true)`);
  check(`step rail: in a ${STEP_ANSWER_PROBE.widthPx}px rail an answer wraps to a second line whole, and a longer one is cut after two lines`, answerLines.length === 2 && answerLines[0].lines === 2 && !answerLines[0].cutSideways && !answerLines[0].cutDown && answerLines[1].lines === 2 && answerLines[1].cutDown && !answerLines[1].cutSideways, answerLines);

  // the seeds: sixteen rows, so a search; up to three may be chosen
  await press('#gallery-garden-next');
  check('step rail: Next opens the next step', (await read(railState)).current === null ? (await read(railState)).place.startsWith('2 of 5') : (await read(railState)).current.includes('Seeds'), await read(railState));
  check('reading list: sixteen rows offer a search', await read(`Boolean(document.querySelector('#gallery-seeds input[type="search"]'))`));
  const optionNames = `[...document.querySelectorAll('#gallery-seeds [role="option"] .ui-reading-row-name')].map((name) => name.textContent)`;
  await read(`document.querySelector('#gallery-seeds [role="option"]').focus()`);
  await settle();
  const seedsPaneTitle = `(document.querySelector('#gallery-seeds .ui-reading-title') || {}).textContent || null`;
  const readBeforeSearch = await read(seedsPaneTitle);
  await page.fill('#gallery-seeds input[type="search"]', 'root');
  await settle();
  check('reading list: a search keeps the rows whose name or line holds every word', (await read(optionNames)).join() === 'Carrot,Beetroot,Radish', await read(optionNames));
  const readAfterSearch = await read(seedsPaneTitle);
  check('reading list: the pane stops reading a row the search has hidden', readBeforeSearch === 'Pea' && readAfterSearch === null, { readBeforeSearch, readAfterSearch });
  await page.fill('#gallery-seeds input[type="search"]', 'zzz');
  await settle();
  check('reading list: a search that finds nothing says so in one line', (await read(`document.querySelector('#gallery-seeds .ui-empty').textContent.trim()`)) === 'Nothing matches "zzz".', await read(`(document.querySelector('#gallery-seeds .ui-empty') || {}).textContent`));
  await page.fill('#gallery-seeds input[type="search"]', '');
  await settle();
  const garlic = `[...document.querySelectorAll('#gallery-seeds [role="option"]')].find((option) => option.textContent.includes('Garlic'))`;
  await read(`(${garlic}).click()`);
  await settle();
  check('reading list: a row that cannot be chosen is said to be disabled, is not chosen by a press, and the pane says why', (await read(`(${garlic}).getAttribute('aria-disabled')`)) === 'true' && (await read(`(${garlic}).getAttribute('aria-selected')`)) === 'false' && (await read(`document.querySelector('#gallery-seeds .ui-reading-pane').textContent`)).includes('Sown in autumn only'));
  const seedOption = (index) => `document.querySelectorAll('#gallery-seeds [role="option"]')[${index}]`;
  for (const index of [0, 1, 2]) await read(`(${seedOption(index)}.click(), true)`);
  await settle();
  const fourth = await read(`(() => { const option = ${seedOption(3)}; return { disabled: option.getAttribute('aria-disabled'), text: option.textContent, count: document.querySelector('#gallery-seeds .ui-reading-count').textContent }; })()`);
  await read(`(${seedOption(3)}.click(), true)`);
  await settle();
  check('reading list: at the most, the count says so and a row not chosen refuses with the reason', fourth.disabled === 'true' && fourth.text.includes('Already 3 chosen') && fourth.count === '3 of 3 chosen' && (await read(`document.querySelectorAll('#gallery-seeds [aria-selected="true"]').length`)) === 3, fourth);
  // A row that cannot be chosen is read as easily as one that can: its name and its reason at body-text contrast,
  // upright, with no fading; it says it is unavailable by a mark before the reason and by refusing the press.
  await read(CONTRAST_IN_PAGE);
  const refusedFacts = `(() => {
    const refused = [...document.querySelectorAll('#gallery-seeds [role="option"][aria-disabled="true"]')];
    const ore = document.querySelector('.gallery [role="listbox"][aria-label="Ore"] [aria-disabled="true"]');
    const words = (element) => [...element.querySelectorAll('b, small')];
    return {
      skin: document.body.dataset.skin,
      rows: refused.length,
      leastName: Math.min(...refused.map((row) => window.__wordsContrast(row.querySelector('.ui-reading-row-name')))),
      leastReason: Math.min(...refused.map((row) => window.__wordsContrast(row.querySelector('.ui-reading-row-why')))),
      reasonSlant: [...new Set(refused.map((row) => getComputedStyle(row.querySelector('.ui-reading-row-why')).fontStyle))].join(),
      opacity: Math.min(...refused.map((row) => Number(getComputedStyle(row).opacity))),
      marked: refused.every((row) => getComputedStyle(row.querySelector('.ui-reading-row-why'), '::before').content !== 'none'),
      cursor: [...new Set(refused.map((row) => getComputedStyle(row).cursor))].join(),
      leastOre: ore ? Math.min(...words(ore).map((element) => window.__wordsContrast(element))) : null,
      oreOpacity: ore ? Number(getComputedStyle(ore).opacity) : null,
      oreMarked: ore ? getComputedStyle(ore, '::after').content !== 'none' && getComputedStyle(ore).cursor === 'not-allowed' : false,
    };
  })()`;
  for (const skinName of CONTRAST_SKINS) {
    await press('#skin-' + skinName);
    const refused = await read(refusedFacts);
    console.log(`  refused row contrast (${skinName}): name ${refused.leastName}, reason ${refused.leastReason}, a list option ${refused.leastOre}`);
    check(`reading list (${skinName}): a row that cannot be chosen keeps its name and reason at ${MIN_TEXT_CONTRAST}:1 or more, upright and unfaded`, refused.skin === skinName && refused.rows >= 2 && refused.leastName >= MIN_TEXT_CONTRAST && refused.leastReason >= MIN_TEXT_CONTRAST && refused.reasonSlant === 'normal' && refused.opacity === 1, refused);
    check(`reading list (${skinName}): such a row is marked by a sign before its reason and a not-allowed pointer, not by fading`, refused.marked && refused.cursor === 'not-allowed', refused);
    check(`list (${skinName}): an option that cannot be picked keeps its words at ${MIN_TEXT_CONTRAST}:1 or more, unfaded, and is marked by a sign and a not-allowed pointer`, refused.leastOre !== null && refused.leastOre >= MIN_TEXT_CONTRAST && refused.oreOpacity === 1 && refused.oreMarked, refused);
  }
  await press('#skin-glass');
  // The focus ring of a row is drawn inside the row, so the scrolling box the rows sit in does not cut it off.
  await read(`(() => { const pane = document.querySelector('#gallery-seeds .ui-reading-rows'); pane.scrollTop = 0; document.querySelector('#gallery-seeds [role="option"]').focus(); return true; })()`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await settle();
  const ringInside = await read(`(() => {
    const option = document.activeElement;
    const pane = option.closest('.ui-reading-rows');
    const style = getComputedStyle(option);
    const reach = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    const box = option.getBoundingClientRect();
    const clip = pane.getBoundingClientRect();
    const ring = { left: box.left - reach, top: box.top - reach, right: box.right + reach, bottom: box.bottom + reach };
    return { focusVisible: option.matches(':focus-visible'), first: option === pane.querySelector('[role="option"]'), ringWidth: style.outlineWidth, inside: ring.left >= clip.left && ring.top >= clip.top && ring.right <= clip.right && ring.bottom <= clip.bottom, ring, clip: [clip.left, clip.top, clip.right, clip.bottom] };
  })()`);
  check('reading list: the focus ring of the first row sits inside its scrolling box, so none of it is cut off', ringInside.focusVisible && ringInside.first && ringInside.ringWidth !== '0px' && ringInside.inside, ringInside);
  // The phone picture shows refused rows: the lying rail is shut for it and the list scrolled to the first of them.
  const railWasOpen = (await read(railState)).open;
  if (railWasOpen) await press('#gallery-steps .ui-step-rail-place');
  await read(`(() => { document.querySelector('#gallery-seeds [role="option"][aria-disabled="true"]').scrollIntoView({ block: 'nearest' }); document.getElementById('gallery-seeds').scrollIntoView({ block: 'center' }); return true; })()`);
  await settle();
  await shot('council-phone-refused-rows');
  if (railWasOpen) await press('#gallery-steps .ui-step-rail-place');
  const viewportForRows = page.viewportSize();
  await page.setViewportSize(DESK_VIEWPORT);
  await settle();
  await read(`document.getElementById('gallery-garden').scrollIntoView({ block: 'start' })`);
  await settle();
  await shot('council-desk-refused-rows');
  await page.setViewportSize(viewportForRows);
  await settle();
  await read(`document.getElementById('gallery-garden').scrollIntoView({ block: 'start' })`);
  await settle();
  await shot('reading-list-seeds');
  await openRail();
  const waterNow = await saidOf(stepButton(3));
  check('step rail: a step that waited opens once what it waited for is chosen', waterNow.description === 'Not done yet' && (await read(`document.querySelector('${stepButton(3)}').getAttribute('aria-disabled')`)) === null, waterNow);
  await press('#gallery-garden-fill');
  await openRail();
  const filled = await read(`[...document.querySelectorAll('#gallery-steps .ui-step-rail-step')].map((step) => step.dataset.state)`);
  check('step rail: Fill in the rest answers every open step and opens the review', filled.join() === 'done,done,done,done,current' && (await read(`Boolean(document.getElementById('gallery-garden-review'))`)), filled);
  await press('#gallery-garden-back');
  await openRail();
  await press(stepButton(5));
  check('step rail: a press on a step opens it, and a lying rail shuts its list again', (await read(`Boolean(document.getElementById('gallery-garden-review'))`)) && !(await read(railState)).open, await read(railState));
  // The surface check below reads the reading list's classes, drawn on the first step, and the rail's step classes,
  // which a lying rail draws only while open.
  await openRail();
  await press(stepButton(1));
  await openRail();

  // the look editor: the character creator inside another screen
  await read(`document.getElementById('gallery-profile').scrollIntoView({ block: 'start' })`);
  await press('#gallery-open-look');
  const lookReady = async () => read(`Boolean(document.querySelector('#gallery-look .cr-part[data-ready]'))`);
  for (let waited = 0; waited < LOOK_READY_MS && !(await lookReady()); waited += SETTLE_MS) await settle();
  const lookFacts = await read(`(() => {
    const part = document.getElementById('gallery-look');
    const canvas = part.querySelector('canvas');
    const stage = part.querySelector('.cr-part-stage').getBoundingClientRect();
    return { canvas: canvas ? [canvas.width, canvas.height] : null, stage: [Math.round(stage.width), Math.round(stage.height)], name: Boolean(part.querySelector('#cr-name')), saves: Boolean(part.querySelector('#cr-open-saves')), look: Boolean(part.querySelector('#cr-look-details')), tabs: part.querySelectorAll('[role="tab"]').length };
  })()`);
  check('look editor: opens inside the page and draws its first frame on a canvas of its own, sized to its stage', (await lookReady()) && lookFacts.canvas && lookFacts.canvas[0] >= lookFacts.stage[0] && lookFacts.stage[1] > 100, lookFacts);
  check('look editor: the tabs of the creator are there, and the name, saving and look settings are left to the page', lookFacts.tabs > 3 && !lookFacts.name && !lookFacts.saves && !lookFacts.look, lookFacts);
  const lookSaid = await saidOf('#gallery-look .cr-part');
  const stageSaid = await saidOf('#gallery-look .cr-view');
  check('look editor: a group named by the page, holding the stage a screen reader can turn and zoom', lookSaid.role === 'group' && lookSaid.name === 'Look' && stageSaid.name === 'Character preview', { lookSaid, stageSaid });
  await shot('look-editor');
  await press('#gallery-look #cr-randomize-all');
  await settle();
  const lookReadout = `document.getElementById('gallery-look-readout').textContent`;
  check('look editor: an edit reaches the page as a share code', /^Edits: 1\. Look code: [1-9]\d* characters$/.test(await read(lookReadout)), await read(lookReadout));
  check('look editor: its undo is offered after an edit', (await read(`document.querySelector('#gallery-look #cr-undo').disabled`)) === false);
  await press('#gallery-look .cr-card[role="radio"]:nth-child(2)');
  await settle();
  const chosenBody = `(document.querySelector('#gallery-look .cr-card[aria-checked="true"]') || {}).textContent`;
  const bodyBefore = await read(chosenBody);
  await press('#gallery-open-look');
  check('look editor: closing its window takes the part and its canvas away', !(await read(`Boolean(document.getElementById('gallery-look'))`)));
  await press('#gallery-open-look');
  for (let waited = 0; waited < LOOK_READY_MS && !(await lookReady()); waited += SETTLE_MS) await settle();
  check('look editor: opened again from the page\'s code, it starts from the look the page kept', bodyBefore && (await read(chosenBody)) === bodyBefore && (await read(`document.querySelector('#gallery-look #cr-undo').disabled`)) === true, { bodyBefore, after: await read(chosenBody) });
  await press('#gallery-open-look');
  await devtoolsForParts.detach();

  // The board and its rail are drawn on the board screen: tools/test-board.js holds their classes there.
  const ON_THE_BOARD_SCREEN = ['Board', 'BoardTools'];
  const promised = require('./dev/surface').readPromisedSurface(require('fs').readFileSync(path.join(__dirname, '..', 'kit', 'README.md'), 'utf8')).filter((row) => !ON_THE_BOARD_SCREEN.includes(row.component));
  // A grid's ring round the pointed cell is drawn only while a mouse is over one of its cells, so one is pointed at first.
  // The board itself takes the pointer (its cells do not), so the point is given from the board's top left, in CSS pixels: inside its first cell.
  const GRID_POINT = { x: 12, y: 12 };
  await page.hover('.gallery .ui-grid-board', { position: GRID_POINT });
  // A context menu's classes are drawn only while it is open: the crate's is opened by a press that is not a pointer's, so nothing closes it before it is read.
  await press('#gallery-piece-crate');
  // A window's classes are drawn only while it is open.
  await press('#gallery-open-journal');
  // A small bubble's are drawn only while words have no room: the crowd leaves some without.
  await press('#gallery-said-crowd');
  // Every surface that floats over the page stands on an opaque floor under its panel, so nothing behind it can be read.
  const floors = await read(`(() => {
    const alphaOf = (color) => { const parts = color.match(/[\\d.]+/g).map(Number); return parts.length > 3 ? parts[3] : 1; };
    return ['#gallery-crate-menu .ui-context-menu', '#gallery-window-journal', '#gallery-sheet'].map((selector) => {
      const surface = document.querySelector(selector);
      if (!surface) return { selector, missing: true };
      return { selector, floor: getComputedStyle(surface).backgroundColor, floorAlpha: alphaOf(getComputedStyle(surface).backgroundColor), panel: getComputedStyle(surface, '::before').backgroundColor, under: getComputedStyle(surface, '::before').zIndex };
    });
  })()`);
  check('floating surfaces: a context menu, a window and a bottom sheet each stand on an opaque floor, their panel laid between it and their words', floors.every((surface) => !surface.missing && surface.floorAlpha === 1 && surface.panel !== 'rgba(0, 0, 0, 0)' && surface.under === '-1'), floors);
  const absentClasses = await page.evaluate((rows) => rows.flatMap((row) => row.classes.filter((name) => !document.querySelector('.gallery .' + name)).map((name) => row.component + ' ' + name)), promised);
  await page.mouse.move(0, 0);
  await read(`(document.querySelector('#gallery-crate-menu .ui-menu-close').click(), true)`);
  await press('#gallery-said-crowd');
  check('promised surface: every class kit/README.md promises for every component that installs rules through ui.css is drawn by the gallery', promised.length === 43 && absentClasses.length === 0, absentClasses);
  check('banner: the dismiss word is the caller\'s when given and Dismiss when not', await read(`(() => { const label = (id) => document.querySelector('#' + id + ' .ui-button').textContent.trim(); return label('gallery-inline-banner') === 'Dismiss' && label('gallery-spoken-banner') === 'Fermer'; })()`));

  // skins and reduced motion
  await press('#skin-paper');
  check('skins: the switcher re-themes the page', (await read(`document.body.dataset.skin`)) === 'paper' && (await read(`document.getElementById('skin-paper').getAttribute('aria-pressed')`)) === 'true');
  await shot('gallery-paper');
  await press('#skin-neon');
  await shot('gallery-neon');
  const bubbleMotion = `getComputedStyle(document.querySelector('.gallery .ui-bubble')).animationName`;
  const bubbleMoves = await read(bubbleMotion);
  const windowMotion = `[getComputedStyle(document.querySelector('.gallery .ui-window')).animationName, getComputedStyle(document.querySelector('.gallery .ui-bottom-sheet-body')).animationName].join()`;
  const windowMoves = await read(windowMotion);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  check('reduced motion: transitions are switched off', (await read(`getComputedStyle(document.documentElement).getPropertyValue('--ui-speed').trim()`)) === '0s');
  const bubbleStill = await read(bubbleMotion);
  check('reduced motion: a bubble appears without moving', bubbleMoves !== 'none' && bubbleStill === 'none', { bubbleMoves, bubbleStill });
  const windowStill = await read(windowMotion);
  check('reduced motion: a window and a bottom sheet\'s panel appear without moving', windowMoves === 'ui-window-in,ui-bottom-sheet-in' && windowStill === 'none,none', { windowMoves, windowStill });
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // ---- legacy ctx.ui on the native dialog ----
  await read(`(window.__panelResult = 'open', Kit.current.ui.panel({ title: 'Legacy sheet', build: (body) => { for (let row = 0; row < 40; row++) body.append(Kit.ui.h('div', 'rows', 'Row ' + row)); } }).then((value) => (window.__panelResult = value === undefined ? 'closed' : value)), true)`);
  await settle();
  check('ui.panel: opens in the native modal, pauses the game, focus on the card', await read(`(() => { const modal = document.getElementById('modal'); return modal.matches(':modal') && !modal.hidden && Kit.current.paused && document.activeElement.classList.contains('modal-card'); })()`));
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

  // ---- leaving ----
  await read(`Kit.ui.notify('left behind'); Kit.current.ui.dialog({ title: 'Left open' }); true`);
  await settle();
  await press('#back');
  await page.waitForTimeout(500);
  check('leaving a game closes its dialogs and notices and returns to the menu', await read(`!document.getElementById('menu').hidden && !document.querySelector('dialog[open]') && !document.querySelector('.ui-toast')`));

  // ---- saved data ----
  await read(`(Kit.store('storage-test').set('best', 42), true)`);
  const savedToStorage = await read(`JSON.parse(localStorage.getItem('five-loop-lab') || '{}')['storage-test']`);
  check('saved data: Kit.store saves through to localStorage', savedToStorage && savedToStorage.best === 42, savedToStorage);
  await page.reload({ waitUntil: 'load' });
  await settle();
  const reloadedValue = await read(`Kit.store('storage-test').get('best')`);
  check('saved data: a reload loads the saved values again', reloadedValue === 42, reloadedValue);

  check('no page errors', session.errors.length === 0, session.errors);
  await session.close();
  console.log(failures.length ? `FAILED: ${failures.length} of ${checkCount} checks` : `${checkCount} checks passed`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
