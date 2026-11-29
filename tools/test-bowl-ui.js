#!/usr/bin/env node
/**
 * Lantern Lanes interface test: `bowl` in a real browser, played the way a person would (finger taps, a swipe,
 * the Space key), checking the wiring between the kit's input events and the game that no pure test can reach.
 *
 * Owns:  the checks on the page served as it is (no game HUD on the menu, text read as UTF-8), that the scorecard's frames read as words, that starting the gauge takes the hint down, that
 *        every cue fits one line of the hint on the narrowest phones and clears the keys
 *        readout, that reduced motion is read live, that a too-slow drag stops a running gauge, that the first
 *        bowler is said aloud, that a tap in place starts the pace gauge without a "swipe harder" cue, that a second tap
 *        rolls and the roll is known to be made with taps (so a cue names taps, not arrows), that a gauge left
 *        running when a swipe rolls does not carry into the next ball, and that Space rolls as keys.
 * Does not own: the rules and cue words (tools/test-kit.js, games/bowl-rules.js) or the smoke run (tools/smoke.js).
 *
 *   node tools/test-bowl-ui.js
 *
 * Exit code 1 when any check fails. One browser run: it waits for a machine-wide slot first. `check bowl` runs it.
 */
'use strict';

const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { openArcade, takeBrowserSlot, VENDOR_SWAPS, BROWSER_ARGS } = require('./dev/browser');

const ROOT = path.join(__dirname, '..');
/** Where the menu screenshots of the page served as it is go (not committed). */
const SHOTS_DIR = path.join(ROOT, 'shots', 'bowl');
/** A phone and a desktop window, CSS pixels: the menu is checked at both. */
const SERVED_SCREENS = Object.freeze([{ width: 390, height: 844 }, { width: 1440, height: 900 }]);
/** Real milliseconds for the served page, or a game on it, to settle before it is read. */
const SERVED_SETTLE_MS = 3000;
/** Connections python's server lets wait to be answered: more than the page's scripts. */
const SERVER_QUEUE = 256;
/** Real milliseconds for python's server to start answering. */
const SERVER_START_MS = 15000;
/** "Â": what the first byte of a UTF-8 "·" reads as when a page decodes it as Latin-1 (any garbled text shows "Â" or "â"). */
const MISREAD_CHAR_CODE = 0xc2;

/** Phones and a desktop window, CSS pixels: the how-to sheet is checked at each. */
const HOWTO_SCREENS = Object.freeze([{ width: 390, height: 844 }, { width: 360, height: 640 }, { width: 1440, height: 900 }]);
/** WCAG AA contrast ratio for body text (and, here, for the sheet's heading too, which is large text needing only 3). */
const MIN_TEXT_CONTRAST = 4.5;
/** Metres the carried ball may be from the bowling hand's bone: the ball is drawn at the bone, so any real gap is a defect. */
const BALL_AT_HAND_M = 0.05;
/** CSS pixels a label and its value must stay apart in a row of the how-to sheet. */
const MIN_LABEL_VALUE_GAP_PX = 4;

/** Real milliseconds for an input's effects to land on a loaded machine running software GL. */
const SETTLE_MS = 450;
/** How often a waited-for state is read, milliseconds. */
const POLL_MS = 100;
/** Real milliseconds for a roll to be played out and the next ball to be aimed: software GL runs slow. */
const NEXT_BALL_MS = 90000;
/** Real milliseconds for the game to leave the how-to, or to start a delivery once it has been asked to. */
const PHASE_MS = 30000;
/** Where on the screen the taps and the swipe are made, as shares of its width and height: on the lane, clear of the HUD. */
const TAP_AT = Object.freeze({ x: 0.5, y: 0.6 });
const SWIPE = Object.freeze({ startY: 0.9, endY: 0.3, moves: 6 });
/** A drag too slow to let go of the ball: shares of the screen's height, the moves made, and the real milliseconds between moves. */
const SLOW_DRAG = Object.freeze({ startY: 0.85, endY: 0.7, moves: 8, pauseMs: 200 });
/** Arrow presses that take the stance and the hook to a limit from anywhere: a press steps the stance 0.2 and the hook 0.25 (games/bowl.js KEYS), over ranges of -1 to 1. */
const PRESSES_TO_THE_EDGE = 12;
/** The narrowest phones the game is laid out for, upright and on its side, CSS pixels: every cue must fit one line of the hint on each. */
const NARROW_SCREENS = Object.freeze([{ width: 360, height: 640 }, { width: 640, height: 360 }]);

const failures = [];
let checkCount = 0;
/** Records one check, printing `ok` or `FAIL` and what was seen. */
const check = (name, passed, seen = '') => {
  checkCount += 1;
  if (!passed) failures.push(name);
  console.log(`  ${passed ? 'ok  ' : 'FAIL'} ${name}${passed || seen === '' ? '' : ' (saw: ' + JSON.stringify(seen) + ')'}`);
};

/**
 * The page as a person serves it (`python3 -m http.server`: no wrapper page, and no charset on any file), with the
 * CDN libraries answered from vendor/ and the web fonts left out, so the run needs no network. At each size: the
 * menu shows no game HUD, before Lantern Lanes is opened and after leaving it, and no text is mis-decoded.
 * Screenshots of the menu go to shots/bowl/.
 */
async function checkServedAsIs() {
  const port = await freePort();
  // python's own server and handler, as `python3 -m http.server` runs them (the same headers, no charset), with a
  // longer queue of waiting connections: the page asks for over a hundred scripts at once, and the default queue
  // of 5 dropped some of them on a busy machine.
  const serve = `import http.server as served; served.ThreadingHTTPServer.request_queue_size = ${SERVER_QUEUE}; served.test(HandlerClass=served.SimpleHTTPRequestHandler, ServerClass=served.ThreadingHTTPServer, port=${port}, bind='127.0.0.1')`;
  const server = spawn('python3', ['-c', serve], { cwd: ROOT, stdio: 'ignore' });
  const releaseSlot = await takeBrowserSlot();
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ args: BROWSER_ARGS });
  try {
    await waitForServer(port);
    for (const screen of SERVED_SCREENS) {
      const page = await browser.newPage({ viewport: screen });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('response', (response) => response.status() >= 400 && errors.push(response.status() + ' ' + response.url()));
      page.on('requestfailed', (request) => !/fonts\.googleapis/.test(request.url()) && errors.push('failed ' + request.url()));
      await page.route(/^https:\/\//, (route) => {
        const local = VENDOR_SWAPS.map(([pattern, replacement]) => route.request().url().replace(pattern, replacement)).find((url) => url.startsWith('vendor/'));
        return local ? route.fulfill({ path: path.join(ROOT, local), contentType: 'text/javascript' }) : route.abort();
      });
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
      await page.waitForTimeout(SERVED_SETTLE_MS);
      const name = `${screen.width}x${screen.height}`;
      const isShellUp = await page.evaluate(() => Boolean(window.Kit && typeof Kit.play === 'function'));
      check(`served as is, ${name}: every script loads and the shell starts`, isShellUp && errors.length === 0, errors.slice(0, 6));
      if (!isShellUp) {
        await page.close();
        continue;
      }
      await page.screenshot({ path: path.join(SHOTS_DIR, `menu-${name}.png`) });
      const onMenu = await page.evaluate(gameHudOnScreen);
      check(`served as is, ${name}: the menu shows no game HUD before Lantern Lanes is opened`, onMenu.hud === false && onMenu.bowl.length === 0, onMenu);
      await page.evaluate(() => Kit.play('bowl'));
      await page.waitForTimeout(SERVED_SETTLE_MS);
      const inGame = await page.evaluate(() => ({ where: (document.querySelector('.bowl-where') || {}).textContent || '', text: document.body.innerText }));
      const misread = String.fromCharCode(MISREAD_CHAR_CODE);
      // The how-to sheet opens on a first visit; its keys row is written with arrows, bytes a Latin-1 reading would garble.
      check(`served as is, ${name}: text is read as UTF-8 (the how-to keeps its arrows "←", no "${misread}" anywhere)`, inGame.text.includes('←') && !inGame.text.includes(misread), inGame.text.slice(0, 200));
      await page.evaluate(() => document.getElementById('back').click());
      await page.waitForTimeout(SERVED_SETTLE_MS);
      await page.screenshot({ path: path.join(SHOTS_DIR, `menu-after-bowl-${name}.png`) });
      const afterLeaving = await page.evaluate(gameHudOnScreen);
      check(`served as is, ${name}: after leaving Lantern Lanes the menu shows none of its HUD`, afterLeaving.hud === false && afterLeaving.bowl.length === 0 && !afterLeaving.text.includes(misread), afterLeaving);
      check(`served as is, ${name}: no page errors`, errors.length === 0, errors);
      await page.close();
    }
  } finally {
    await browser.close();
    releaseSlot();
    server.kill();
  }
}

/** In the page: is the HUD drawn, and which of Lantern Lanes' elements are on screen? */
function gameHudOnScreen() {
  const isDrawn = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden';
  };
  const hud = document.getElementById('hud');
  return { hud: isDrawn(hud), bowl: [...document.querySelectorAll('[class*="bowl-"]')].filter(isDrawn).map((element) => element.className), text: document.body.innerText };
}

/** A port nothing is listening on, from the system. */
function freePort() {
  return new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Waits until the server answers, up to SERVER_START_MS; throws naming the command when it never does. */
async function waitForServer(port) {
  for (let waited = 0; waited < SERVER_START_MS; waited += POLL_MS) {
    const isUp = await new Promise((resolve) => http.get(`http://127.0.0.1:${port}/`, (response) => resolve(response.resume() && true)).on('error', () => resolve(false)));
    if (isUp) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error(`python3 -m http.server did not answer on port ${port} within ${SERVER_START_MS} ms: is python3 installed?`);
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  await checkServedAsIs();
  const session = await openArcade({ touch: true });
  const { page, pointer, size } = session;
  const settle = (ms = SETTLE_MS) => page.waitForTimeout(ms);
  const state = () => page.evaluate(() => Kit.currentGame.debugState());
  /** Waits until `isTrue(state)` holds, reading it every POLL_MS; the last state read either way. */
  const until = async (isTrue, deadlineMs) => {
    for (let waited = 0; waited < deadlineMs; waited += POLL_MS) {
      const now = await state();
      if (isTrue(now)) return now;
      await settle(POLL_MS);
    }
    return state();
  };
  // A mouse click: touch events reach a software-GL page aligned to its slow frames, so a touch tap there can
  // outlast the kit's tap time and read as a held press. The swipe is a real touch, stamped with its own times.
  const tapLane = () => page.mouse.click(size.width * TAP_AT.x, size.height * TAP_AT.y);
  /** Waits for the next ball: the rolls counted rise above `rollsBefore` and the bowler is aiming again. */
  const nextBall = (rollsBefore) => until((now) => now.rolls > rollsBefore && now.phase === 'aiming', NEXT_BALL_MS);

  await session.launchGame('bowl');
  await until((now) => now.phase === 'howto' || now.howtoOpen, PHASE_MS);
  // ---- the how-to sheet: readable, and no label touching its value ----
  for (const screen of HOWTO_SCREENS) {
    await page.setViewportSize(screen);
    await settle();
    const sheet = await page.evaluate((minGap) => {
      const toRgba = (color) => {
        const context = document.createElement('canvas').getContext('2d');
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
        return { red, green, blue, alpha: alpha / 255 };
      };
      const over = (top, under) => ({
        red: top.red * top.alpha + under.red * (1 - top.alpha),
        green: top.green * top.alpha + under.green * (1 - top.alpha),
        blue: top.blue * top.alpha + under.blue * (1 - top.alpha),
        alpha: 1,
      });
      const luminance = ({ red, green, blue }) => {
        const [r, g, b] = [red, green, blue].map((channel) => {
          const share = channel / 255;
          return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      /** The ratio of an element's text colour to what is really behind it: null when the backdrop is not solid (the blurred game shows through). */
      const contrastOf = (element) => {
        const layers = [];
        for (let node = element; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.backgroundImage !== 'none') return null;
          const colour = toRgba(style.backgroundColor);
          if (colour.alpha > 0) layers.push(colour);
          if (colour.alpha === 1) break;
        }
        if (!layers.length || layers[layers.length - 1].alpha < 1) return null;
        const backdrop = layers.reduceRight((under, top) => over(top, under));
        const ink = toRgba(getComputedStyle(element).color);
        const [light, dark] = [luminance(over(ink, backdrop)), luminance(backdrop)].sort((a, b) => b - a);
        return (light + 0.05) / (dark + 0.05);
      };
      const card = document.querySelector('#modal .modal-card');
      const heading = card.querySelector('h2'), intro = card.querySelector('p');
      const rows = [...card.querySelectorAll('.rows > div')].map((row) => {
        const [label, value] = [row.children[0].getBoundingClientRect(), row.children[1].getBoundingClientRect()];
        const isApart = label.right + minGap <= value.left || value.right + minGap <= label.left || label.bottom <= value.top || value.bottom <= label.top;
        return { label: row.children[0].textContent, isApart };
      });
      return { headingContrast: contrastOf(heading), introContrast: contrastOf(intro), rows };
    }, MIN_LABEL_VALUE_GAP_PX);
    const at = `at ${screen.width} x ${screen.height}`;
    check(`bowl: ${at} the how-to heading has a solid backdrop and AA contrast (>= ${MIN_TEXT_CONTRAST})`, sheet.headingContrast !== null && sheet.headingContrast >= MIN_TEXT_CONTRAST, sheet.headingContrast);
    check(`bowl: ${at} the how-to intro line has a solid backdrop and AA contrast (>= ${MIN_TEXT_CONTRAST})`, sheet.introContrast !== null && sheet.introContrast >= MIN_TEXT_CONTRAST, sheet.introContrast);
    check(`bowl: ${at} no label of the how-to touches its value`, sheet.rows.length > 0 && sheet.rows.every((row) => row.isApart), sheet.rows.filter((row) => !row.isApart).map((row) => row.label));
  }
  await page.setViewportSize(size);
  await settle();
  // Through the DOM, as a person's tap on the how-to's button would close it; layout cannot block a test.
  await page.evaluate(() => [...document.querySelectorAll('#modal button')].find((button) => button.textContent.trim() === 'Play').click());
  const aiming = await until((now) => now.phase === 'aiming', PHASE_MS);
  check('bowl: after the how-to, the bowler is aiming', aiming.phase === 'aiming', aiming.phase);
  const carried = await state();
  check('bowl: at the address the ball is in the bowling hand, not above the bowler', carried.ballFromHand !== null && carried.ballFromHand <= BALL_AT_HAND_M, carried.ballFromHand);
  await settle();
  const firstSaid = await page.evaluate(() => document.querySelector('#hud-layer .ui-said').textContent);
  check('bowl: the first bowler of the game is said aloud as they step up', / is up\.$/.test(firstSaid), firstSaid);

  // ---- two taps ----
  await tapLane();
  await settle();
  const afterOneTap = await state();
  check(
    'bowl: one tap in place starts the pace gauge, says nothing about swiping harder, and does not roll',
    afterOneTap.phase === 'aiming' && afterOneTap.isGaugeRunning && afterOneTap.hint === null,
    { phase: afterOneTap.phase, isGaugeRunning: afterOneTap.isGaugeRunning, hint: afterOneTap.hint }
  );
  await tapLane();
  const afterTwoTaps = await until((now) => now.phase !== 'aiming', PHASE_MS);
  check('bowl: a second tap rolls at the gauge, and the roll is known to be made with taps', afterTwoTaps.phase !== 'aiming' && afterTwoTaps.madeWith === 'taps', { phase: afterTwoTaps.phase, madeWith: afterTwoTaps.madeWith });

  // ---- a gauge left running, then a swipe ----
  const afterTapRoll = await nextBall(afterTwoTaps.rolls);
  await tapLane();
  await settle();
  const startY = size.height * SWIPE.startY, endY = size.height * SWIPE.endY, x = size.width * TAP_AT.x;
  check('bowl: the tap before the swipe started the gauge', (await state()).isGaugeRunning);
  await pointer.down(x, startY);
  await pointer.flick(Array.from({ length: SWIPE.moves }, (_unused, index) => ({ x, y: startY + ((endY - startY) * (index + 1)) / SWIPE.moves })));
  const afterSwipe = await until((now) => now.phase !== 'aiming', PHASE_MS);
  check('bowl: a swipe while the gauge runs rolls as a swipe', afterSwipe.phase !== 'aiming' && afterSwipe.madeWith === 'swipe', { phase: afterSwipe.phase, madeWith: afterSwipe.madeWith });
  await nextBall(afterTapRoll.rolls);
  await page.keyboard.press('Space');
  await settle();
  const afterOneSpace = await state();
  check(
    'bowl: the gauge a swipe left running does not carry into the next ball: one Space starts a new gauge, it does not roll',
    afterOneSpace.phase === 'aiming' && afterOneSpace.isGaugeRunning,
    { phase: afterOneSpace.phase, isGaugeRunning: afterOneSpace.isGaugeRunning }
  );
  await page.keyboard.press('Space');
  const afterTwoSpaces = await until((now) => now.phase !== 'aiming', PHASE_MS);
  check('bowl: a second Space rolls, and the roll is known to be made with keys', afterTwoSpaces.phase !== 'aiming' && afterTwoSpaces.madeWith === 'keys', { phase: afterTwoSpaces.phase, madeWith: afterTwoSpaces.madeWith });

  // ---- a drag too slow to throw, with the gauge running ----
  const afterKeysRoll = await nextBall(afterTwoSpaces.rolls);
  await tapLane();
  await settle();
  const gaugeBeforeDrag = (await state()).isGaugeRunning;
  const slowStartY = size.height * SLOW_DRAG.startY, slowEndY = size.height * SLOW_DRAG.endY;
  await page.mouse.move(x, slowStartY);
  await page.mouse.down();
  for (let move = 1; move <= SLOW_DRAG.moves; move += 1) {
    await page.mouse.move(x, slowStartY + ((slowEndY - slowStartY) * move) / SLOW_DRAG.moves);
    await settle(SLOW_DRAG.pauseMs);
  }
  await page.mouse.up();
  await settle();
  const afterSlowDrag = await state();
  check(
    'bowl: a drag too slow to throw stops the gauge it found running, so the next tap does not roll at a pace nobody saw',
    gaugeBeforeDrag && afterSlowDrag.phase === 'aiming' && !afterSlowDrag.isGaugeRunning && afterSlowDrag.hint !== null && afterSlowDrag.rolls === afterKeysRoll.rolls,
    { gaugeBeforeDrag, phase: afterSlowDrag.phase, isGaugeRunning: afterSlowDrag.isGaugeRunning, hint: afterSlowDrag.hint }
  );

  // ---- the scorecard read as words ----
  const frameWords = await page.evaluate(() => [...document.querySelectorAll('[role=listitem]')].filter((item) => item.classList.contains('bowl-frame')).map((item) => ({ text: item.textContent, label: item.getAttribute('aria-label') })));
  check('bowl: each frame of the card is its own words to a screen reader (as text, not only a label)', frameWords.length === 10 && frameWords.every((frame, index) => frame.text.startsWith('Frame ' + (index + 1) + ':') && frame.label === null), frameWords.slice(0, 2));

  // ---- reduced motion, turned on and off mid-game ----
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settle();
  const stillWhenAsked = (await state()).isStill;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await settle();
  check('bowl: reduced motion is read live: turned on mid-game the game goes still, turned off it moves again', stillWhenAsked === true && (await state()).isStill === false, { stillWhenAsked });

  // ---- every cue on one line, clear of the keys readout ----
  // The readout at its longest: the bowler at the right edge with the most hook to the left ("Stand 100 right · Hook -100").
  for (let press = 0; press < PRESSES_TO_THE_EDGE; press += 1) {
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
  }
  const cueWords = await page.evaluate(() => {
    const rules = Kit.games.find((game) => game.id === 'bowl').headless;
    return rules.COACH_CUES.flatMap((row) => rules.ROLL_INPUTS.map((input) => rules.cueText(row.id, { madeWith: input })));
  });
  for (const screen of NARROW_SCREENS) {
    await page.setViewportSize(screen);
    await settle();
    // The hint is measured with each cue's words put in it directly: what is checked is the layout, not the coach.
    const misfits = await page.evaluate((allWords) => {
      const hint = [...document.querySelectorAll('#hud-layer .hint')].pop();
      const readout = document.querySelector('.bowl-keys');
      const shownText = hint.textContent;
      const wasHidden = hint.classList.contains('gone');
      hint.classList.remove('gone');
      hint.textContent = 'X';
      const oneLineHeight = hint.getBoundingClientRect().height;
      const found = [...new Set(allWords)].filter((words) => {
        hint.textContent = words;
        const hintBox = hint.getBoundingClientRect(), readoutBox = readout.getBoundingClientRect();
        const isOverReadout = !readout.hidden && hintBox.left < readoutBox.right && readoutBox.left < hintBox.right && hintBox.top < readoutBox.bottom && readoutBox.top < hintBox.bottom;
        return hintBox.height > oneLineHeight + 1 || isOverReadout;
      });
      hint.textContent = shownText;
      if (wasHidden) hint.classList.add('gone');
      return found;
    }, cueWords);
    const readoutLines = await page.evaluate(() => {
      const readout = document.querySelector('.bowl-keys');
      return { text: readout.textContent, lines: [...readout.querySelectorAll('.bowl-keys-line')].map((line) => line.getClientRects().length) };
    });
    check(`bowl: at ${screen.width} x ${screen.height} the keys readout at its longest is two lines, one each`, readoutLines.lines.length === 2 && readoutLines.lines.every((rects) => rects === 1), readoutLines);
    check(`bowl: at ${screen.width} x ${screen.height} every cue fits one line of the hint and clears the keys readout`, misfits.length === 0, misfits);
  }

  // Back to the phone the test began on, with the drag's hint still up and the gauge stopped.
  await page.setViewportSize(size);
  await settle();
  await tapLane();
  await settle();
  const afterGaugeOverHint = await state();
  check('bowl: starting the gauge takes the hint down, as the readout grows a line that would reach under it', afterSlowDrag.hint !== null && afterGaugeOverHint.isGaugeRunning && afterGaugeOverHint.hint === null, { hint: afterGaugeOverHint.hint, isGaugeRunning: afterGaugeOverHint.isGaugeRunning });

  check('bowl: no page errors during the whole run', session.errors.length === 0, session.errors);
  await session.close();
  console.log(`${checkCount - failures.length}/${checkCount} checks passed`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
