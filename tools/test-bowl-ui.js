#!/usr/bin/env node
/**
 * Lantern Lanes interface test: `bowl` in a real browser, played the way a person would (finger taps, a swipe,
 * the Space key), checking the wiring between the kit's input events and the game that no pure test can reach.
 *
 * Owns:  the checks that the first bowler is said aloud, that a tap in place starts the pace gauge without a "swipe harder" cue, that a second tap
 *        rolls and the roll is known to be made with taps (so a cue names taps, not arrows), that a gauge left
 *        running when a swipe rolls does not carry into the next ball, and that Space rolls as keys.
 * Does not own: the rules and cue words (tools/test-kit.js, games/bowl-rules.js) or the smoke run (tools/smoke.js).
 *
 *   node tools/test-bowl-ui.js
 *
 * Exit code 1 when any check fails. One browser run: it waits for a machine-wide slot first. `check bowl` runs it.
 */
'use strict';

const { openArcade } = require('./dev/browser');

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

const failures = [];
let checkCount = 0;
/** Records one check, printing `ok` or `FAIL` and what was seen. */
const check = (name, passed, seen = '') => {
  checkCount += 1;
  if (!passed) failures.push(name);
  console.log(`  ${passed ? 'ok  ' : 'FAIL'} ${name}${passed || seen === '' ? '' : ' (saw: ' + JSON.stringify(seen) + ')'}`);
};

async function main() {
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
  // Through the DOM, as a person's tap on the how-to's button would close it; layout cannot block a test.
  await page.evaluate(() => [...document.querySelectorAll('#modal button')].find((button) => button.textContent.trim() === 'Play').click());
  const aiming = await until((now) => now.phase === 'aiming', PHASE_MS);
  check('bowl: after the how-to, the bowler is aiming', aiming.phase === 'aiming', aiming.phase);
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

  check('bowl: no page errors during the whole run', session.errors.length === 0, session.errors);
  await session.close();
  console.log(`${checkCount - failures.length}/${checkCount} checks passed`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
