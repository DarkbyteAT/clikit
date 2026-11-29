#!/usr/bin/env node
/**
 * Page tests for the tabletop and map screens: each screen is opened in one headless browser at a desk's size and
 * at a phone's, pressed the way a person would press it, and read back.
 *
 * Owns:  the browser, the two window sizes, opening a screen by its address (`?play=<id>`), counting checks,
 *        saving pictures, and failing when a page reports an error. The checks of one screen live in one file
 *        of tools/pages/, which exports `{ screen, checks }`.
 * Does not own: what each screen must do (tools/pages/<screen>.js) or the pure rules (the unit tests).
 *
 *   node tools/test-pages.js                       every screen of tools/pages/, at both sizes
 *   node tools/test-pages.js --only walk,areas     only these screens
 *   node tools/test-pages.js --shots <dir>         also save a picture at each `shot` a screen's checks take
 *
 * Exit code 0 when every check passed, 1 when any failed, 2 when the command line names a screen no file tests.
 * A check prints `ok` or `FAIL` with what was seen.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { openArcade } = require('./dev/browser');

/** Where the checks of each screen live: one file a screen. */
const PAGES_DIRECTORY = path.join(__dirname, 'pages');
/** The window sizes every screen is tested at, CSS pixels: a desk, and a phone held upright. */
const SIZES = [
  { name: 'desk', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
];
/** Real milliseconds for a press's effects (a new render, a panel opening) to land on a loaded machine. */
const SETTLE_MS = 300;
/** Real milliseconds for a screen to build after its address is opened. */
const OPEN_MS = 900;
const EXIT = { passed: 0, failed: 1, unknownScreen: 2 };

/**
 * Reads the command line.
 * @param {string[]} args  the arguments after the script's name
 * @returns {{only: string[], shotsDirectory: (string|null)}} the screens asked for (none: all) and where pictures go
 */
function readArguments(args) {
  const valueAfter = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
  const only = valueAfter('--only');
  const shots = valueAfter('--shots');
  return { only: only ? only.split(',').filter(Boolean) : [], shotsDirectory: shots ? path.resolve(shots) : null };
}

/**
 * Loads the checks of every screen that has a file in tools/pages/.
 * @returns {Array<{screen: string, checks: function(Object): Promise<void>}>} in file-name order
 */
function loadScreenTests() {
  if (!fs.existsSync(PAGES_DIRECTORY)) return [];
  return fs
    .readdirSync(PAGES_DIRECTORY)
    .filter((name) => name.endsWith('.js'))
    .sort()
    .map((name) => require(path.join(PAGES_DIRECTORY, name)));
}

/**
 * Runs one screen's checks at one window size.
 * @param {Object} session       from openArcade
 * @param {{screen: string, checks: function(Object): Promise<void>}} screenTest
 * @param {{name: string, width: number, height: number}} size
 * @param {{record: function(string, boolean, *=): void, shotsDirectory: (string|null)}} report
 * @returns {Promise<void>}
 */
async function runScreenAtSize(session, screenTest, size, report) {
  const { page } = session;
  const prefix = screenTest.screen + ' at ' + size.name + ': ';
  const check = (name, passed, seen = '') => report.record(prefix + name, Boolean(passed), seen);
  const settle = (milliseconds = SETTLE_MS) => page.waitForTimeout(milliseconds);
  /** Saves a picture of the screen as it stands, named for the screen, the size and the moment. */
  const shot = async (name) => {
    if (!report.shotsDirectory) return;
    fs.mkdirSync(report.shotsDirectory, { recursive: true });
    await page.screenshot({ path: path.join(report.shotsDirectory, screenTest.screen + '-' + size.name + '-' + name + '.png') });
  };
  const errorsBefore = session.errors.length;
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.goto(new URL('/?play=' + screenTest.screen, page.url()).href, { waitUntil: 'load' });
  await settle(OPEN_MS);
  const openedId = await page.evaluate(() => (Kit.current && Kit.current.def ? Kit.current.def.id : null)).catch(() => null);
  check('the screen opens from its address', openedId === screenTest.screen, openedId);
  try {
    await screenTest.checks({ page, check, shot, settle, size, read: (expression) => page.evaluate(expression) });
  } catch (error) {
    check('the checks ran to their end', false, String(error && error.message ? error.message : error));
  }
  const newErrors = session.errors.slice(errorsBefore);
  check('the page reported no error', newErrors.length === 0, newErrors.slice(0, 3));
}

async function main() {
  const { only, shotsDirectory } = readArguments(process.argv.slice(2));
  const known = loadScreenTests();
  const unknown = only.filter((screen) => !known.some((screenTest) => screenTest.screen === screen));
  if (unknown.length) {
    console.log('FAIL no file in tools/pages/ tests the screen(s) ' + unknown.join(', ') + ' (known: ' + (known.map((screenTest) => screenTest.screen).join(', ') || 'none') + ')');
    process.exit(EXIT.unknownScreen);
  }
  const chosen = known.filter((screenTest) => !only.length || only.includes(screenTest.screen));
  const failures = [];
  let checkCount = 0;
  /** Records one check and prints its line. */
  const record = (name, passed, seen = '') => {
    checkCount += 1;
    if (!passed) failures.push(name);
    console.log((passed ? 'ok   ' : 'FAIL ') + name + (passed || seen === '' ? '' : ' (saw: ' + JSON.stringify(seen) + ')'));
  };
  const session = await openArcade({ size: SIZES[0] });
  try {
    for (const size of SIZES) {
      for (const screenTest of chosen) await runScreenAtSize(session, screenTest, size, { record, shotsDirectory });
    }
  } finally {
    await session.close();
  }
  console.log(failures.length ? failures.length + ' of ' + checkCount + ' checks FAILED: ' + failures.join('; ') : checkCount + ' checks passed on ' + chosen.length + ' screen(s) at ' + SIZES.length + ' sizes');
  process.exit(failures.length ? EXIT.failed : EXIT.passed);
}

main().catch((error) => {
  console.log('FAIL the page tests could not run: ' + (error && error.stack ? error.stack : error));
  process.exit(EXIT.failed);
});
