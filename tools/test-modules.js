#!/usr/bin/env bun
/**
 * Tests for tools/dev/modules.js: that part of the kit can be imported alone, in Node and in a page, and that the
 * graph check goes red for each rule it claims to hold.
 *
 * Run: bun tools/test-modules.js   (Node runs everything but the page test, and says so)
 *      node tools/test-modules.js --no-page   leaves the page test out (what `make test` and `check` run: no browser)
 *      CLIKIT_PLAYWRIGHT=<folder of a playwright package> node tools/test-modules.js   borrows another project's
 *      Playwright when this runtime has none, or has one whose browser is not downloaded
 *      CLIKIT_TYPESCRIPT=<folder of a typescript package> node tools/test-modules.js   borrows another project's
 *      TypeScript for the declaration tests when `npm install` has not been run here (they say so when skipped)
 *
 * The proof selection is dice, line of sight and shared state. Every rule of the check is broken on purpose in a
 * throwaway copy of kit/, never in the working tree, and the untouched copy is checked first so a red result
 * cannot come from the copy itself. The rules for a name several files add to, for browser-only names and for
 * optional files are proved on a fixture kit small enough to read at a glance (`FIXTURE_KIT`), so they do not
 * depend on what the real kit happens to contain. Every test runs even when an earlier one fails.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { readKit, loadOrder, needsOrder, checkKit, bundle, declarations, load, DEFAULT_KIT_DIRECTORY } = require('./dev/modules');
const { libraries } = require('./dev/modules');

/** The repository root: where package.json states what an importer needs. */
const PROJECT_ROOT = path.join(__dirname, '..');
/** What `require('clikit')` hands an importer: every call the README's "Importing part of the kit" names. */
const IMPORTER_CALLS = ['readKit', 'loadOrder', 'needsOrder', 'checkKit', 'bundle', 'declarations', 'load', 'declaredNames', 'tokenize', 'readSource', 'importsOf'];
/**
 * A file an importer might write against a bundle of dice and odds. Each line is one statement, so the line a
 * type error is reported on says which call it is; `WRONG_CALL_LINES` lists the lines that must be errors.
 */
const TYPED_CALLS = [
  "import Kit from './kit.js';",
  "const plan = Kit.dice.parse('d20+5');",
  'export const total = Kit.dice.roll(plan, Kit.rng(7)).total.toFixed(0);',
  "export const chance = Kit.odds.chance('d20+5', 'atLeast', 15) + 1;",
  "export const hit = Kit.odds.outcomes(Kit.dice.terms(plan), (face, bonus) => (face + bonus >= 15 ? 'hit' : 'miss')).hit.toFixed(2);",
  "/** @type {import('./kit.js').Types.dice.RollResult} */",
  "export const landed = Kit.dice.roll('d6');",
  'export const face = landed.terms[0].subtotal + (landed.natural || 0);',
  "export const names = Object.keys(Kit.odds.COMPARISONS).concat(String(Kit.dice.LIMITS.SIDES), String(Kit.games.length));",
  "Kit.odds.chance('d20+5', 'atLest', 15);",
  'Kit.dice.roll(5);',
  "Kit.odds.chnce('d20', 'atLeast', 3);",
  "Kit.dice.roll('d20').total.trim();",
  'Kit.loot;',
  "Kit.odds.holds('17', 'atLeast', 15);",
  'landed.terms[0].subtotl;',
  'const bounded = Kit.odds.configured({ mostSteps: 1000000 });',
  "export const steps = (Kit.odds.cost(['d20', 5]).add + 1).toFixed(0);",
  "export const within = bounded.chance(bounded.add('d20', 5), 'atLeast', 15).toFixed(2) + bounded.percent(0.5) + bounded.highest('d6', 2).max.toFixed(0);",
  // The names `configured` hands back are spelt out in a type of their own: held to Kit.odds in both directions.
  '/** @type {typeof Kit.odds} */',
  'export const boundedAsKitOdds = bounded;',
  "/** @type {import('./kit.js').Types.odds.Odds} */",
  'export const kitOddsAsBounded = Kit.odds;',
  'Kit.odds.configured({ mostStep: 5 });',
  "bounded.chance('d20', 'atLest', 3);",
  "Kit.odds.cost('d20');",
  "Kit.odds.highest('d6', 2).chnces;",
];
/**
 * The 1-based lines of `TYPED_CALLS` that misuse the kit: a misspelt comparison, a number for notation, a member that
 * is not there, text methods on a number, a file outside the selection, text for a number, a misspelt field; then a
 * misspelt option, a misspelt comparison on a bounded call, text where a list of rolls goes, a misspelt field of
 * what `highest` returns.
 */
const WRONG_CALL_LINES = [10, 11, 12, 13, 14, 15, 16, 24, 25, 26, 27];
/** What an importer had to put beside a bundle before the kit described itself: `Kit` with no type at all. */
const UNTYPED_STAND_IN = 'declare const Kit: any;\nexport { Kit };\nexport default Kit;\n';

/** What an importer asks for: dice, line of sight (and the board it looks across), shared state with its trust checks. */
const SELECTION = ['dice', 'sight', 'space', 'net-trust'];
/** Everything that selection rests on, and nothing else. */
const EXPECTED_ORDER = ['core', 'rng', 'dice', 'sight', 'space', 'net', 'net-trust'];
/** Kit names that belong to files outside the selection: any of them present means something leaked in. */
const NAMES_THAT_MUST_BE_ABSENT = ['loot', 'inventory', 'stats', 'table', 'tabletop', 'ui', 'theme', 'input', 'spatialHash'];
/** A component file: what an importer who draws a button selects. It rests on ui/core, which reads the libraries. */
const COMPONENT_SELECTION = ['ui/button'];
/** The third-party scripts a page loads before that selection, in order: what `libraries` must give for it. */
const COMPONENT_LIBRARIES = [
  { global: 'preact', file: 'vendor/ui/preact.umd.min.js' },
  { global: 'preactHooks', file: 'vendor/ui/hooks.umd.js' },
  { global: 'htm', file: 'vendor/ui/htm.umd.js' },
  { global: 'preactSignalsCore', file: 'vendor/ui/signals-core.min.js' },
  { global: 'preactSignals', file: 'vendor/ui/signals.min.js' },
];
/** The declaration ui/core makes of the libraries it reads, as its opening comment spells it. */
const UI_CORE_LIBRARIES_LINE = ' * @libraries preact preactHooks htm preactSignals\n';
/**
 * A library table small enough to read at a glance: `quill` writes with `inkwell`, so it loads after it;
 * `blotter` stands alone. Paths are from the folder that would hold the fixture's kit folder.
 */
const FIXTURE_LIBRARIES = [
  { global: 'inkwell', file: 'vendor/inkwell.js', needs: [], says: 'holds ink' },
  { global: 'quill', file: 'vendor/quill.js', needs: ['inkwell'], says: 'writes with ink' },
  { global: 'blotter', file: 'vendor/blotter.js', says: 'dries a page' },
];
/** Leaves the page test out, for runs that must not need a browser. */
const NO_PAGE_FLAG = '--no-page';
const SESSION_TICKS = 400;
const SESSION_TICK_SECONDS = 0.05;

let passed = 0;
/** The names of the tests that failed: every test runs, so one red rule does not hide the next. */
const failed = [];
/** Lines of a failure's message that are printed: enough to see the first difference without burying the other tests. */
const MOST_FAILURE_LINES = 12;
const test = async (name, run) => {
  try {
    await run();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed.push(name);
    console.log(`  FAIL ${name}\n       ${String(error.message).split('\n').slice(0, MOST_FAILURE_LINES).join('\n       ')}`);
  }
};

/**
 * Uses the three subsystems through nothing but the `Kit` it is handed and returns plain data, so the same
 * function runs in this process and inside a page and the two results can be compared.
 */
function exercise(Kit, ticks, tickSeconds) {
  const WALL = '#';
  const corridor = Kit.grid.parse(['..#..', '.....'], { '#': WALL, '.': '.' });
  const isWall = (cell) => cell === WALL;
  const hub = Kit.net.loopback();
  const gameMaster = Kit.net.session(Kit.net.guarded(hub.join('gm')));
  const player = Kit.net.session(Kit.net.guarded(hub.join('player')));
  gameMaster.set('token/1', { x: 3, y: 4 });
  for (let tick = 0; tick < ticks; tick++) [gameMaster, player].forEach((session) => session.tick(tickSeconds));
  return {
    names: Object.keys(Kit).sort(),
    roll: Kit.dice.describe(Kit.dice.roll('4d6kh3+2', Kit.rng(7))),
    sameSeedSameRoll: Kit.dice.roll('2d20', Kit.rng(11)).total === Kit.dice.roll('2d20', Kit.rng(11)).total,
    sightThroughWall: Kit.sight.los(corridor, { x: 0, y: 0 }, { x: 4, y: 0 }, isWall),
    sightAroundWall: Kit.sight.los(corridor, { x: 0, y: 1 }, { x: 4, y: 1 }, isWall),
    playerSees: player.get('token/1'),
  };
}

/** Copies kit/ somewhere disposable, applies text edits to named files, and returns the folder. Every edit must apply. */
function mutatedKit(edits) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-modules-'));
  fs.cpSync(DEFAULT_KIT_DIRECTORY, directory, { recursive: true });
  edits.forEach(([name, from, to]) => {
    const file = path.join(directory, `${name}.js`);
    const before = fs.readFileSync(file, 'utf8');
    assert.ok(before.includes(from), `the mutation of ${name}.js found nothing to change ("${from}")`);
    fs.writeFileSync(file, before.replace(from, to));
  });
  return directory;
}

/** A mutated copy of the kit, read and then deleted: the kit object holds every file's text, so nothing is read later. */
const readMutatedKit = (edits) => {
  const directory = mutatedKit(edits);
  try {
    return readKit(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};

/** The rules a mutated copy of the kit breaks, for one module. */
const rulesBroken = (edits, moduleName) =>
  checkKit(readMutatedKit(edits))
    .findings.filter((finding) => finding.module === moduleName || finding.module === '(graph)')
    .map((finding) => finding.rule);

/** Takes the declaration out of kit/loot.js in a copy: a file that has not declared itself, whatever the real kit holds. */
const UNDECLARE_LOOT = ['loot', ' * @layer compositions\n', ''];

/** Wraps a statement list as a kit file: its opening comment (the declaration) and its code. */
const kitFile = (declaration, body) => `// A fixture file.\n${declaration.map((line) => `// ${line}\n`).join('')}(() => {\n  ${body}\n})();\n`;

/**
 * A kit small enough to read at a glance, with one of each way a name comes to be shared:
 *   Kit.till    `till` creates it (a factory), `till-drawer` and `till-notes` add members to it, and `audit`
 *               (a later layer, first by name) replaces it with a wrapper, as kit/dev.js does to Kit.ui
 *   Kit.ledger  `ledger-in` and `ledger-out` each add members with `Kit.x = Object.assign(Kit.x || {}, { ... })`
 *   Kit.skin    one file; `core` and `receipt` use it only when it is there (`@optional`)
 * `clerk` is the file under test: each case rewrites its declaration and its code.
 */
const FIXTURE_KIT = {
  'layers.json': JSON.stringify([
    { id: 'primitives', says: 'the kit object', needsBrowser: false },
    { id: 'models', says: 'plain data', needsBrowser: false },
    { id: 'presentation', says: 'what a page shows', needsBrowser: true },
    { id: 'shell', says: 'what runs the page', needsBrowser: true },
  ]),
  'core.js': kitFile(['@layer primitives', '@optional skin'], "const Kit = (window.Kit = { games: [] });\n  Kit.flip = () => 1;\n  Kit.inkOf = () => (Kit.skin ? Kit.skin.ink : 'plain');"),
  'till.js': kitFile(['@layer models', '@needs core'], 'Kit.till = (ctx) => ({ total: Kit.flip(), ctx });\n  Kit.till.open = () => Kit.till({});'),
  'till-drawer.js': kitFile(
    ['@layer models', '@needs core till'],
    'if (!Kit.till) return;\n  Object.assign(Kit.till, {\n    Drawer: () => ({ slots: [] }), // a brace } in a comment is not the end\n    sizes: { small: 1, large: 2 },\n  });',
  ),
  'till-notes.js': kitFile(['@layer models', '@needs core till'], 'Kit.till.Notes = () => [];'),
  'audit.js': kitFile(['@layer shell', '@needs core till'], 'const { till: plainTill } = Kit;\n  Kit.till = Object.assign((ctx) => plainTill(ctx), plainTill);'),
  'ledger-in.js': kitFile(['@layer models', '@needs core'], 'Kit.ledger = Object.assign(Kit.ledger || {}, { credit: () => Kit.flip(), rules: { strict: true } });'),
  'ledger-out.js': kitFile(['@layer models', '@needs core'], 'Kit.ledger = Object.assign(Kit.ledger || {}, {\n    debit: () => -Kit.flip(),\n  });'),
  'skin.js': kitFile(['@layer presentation', '@needs core'], "Kit.skin = { ink: 'blue' };"),
  'receipt.js': kitFile(['@layer presentation', '@needs core till', '@optional skin'], "Kit.receipt = { print: () => (Kit.skin ? Kit.skin.ink : 'plain') + Kit.till.open().total };"),
  'clerk.js': kitFile(['@layer models', '@needs core till-drawer'], 'Kit.clerk = { serve: () => Kit.till.Drawer() };'),
};

/**
 * Reads the fixture kit from a throwaway folder, with some of its files replaced.
 * @param {Object<string, string>} [replaced]  file name -> new text
 * @returns {Object} the kit, as `readKit` gives it
 */
const fixtureKit = (replaced = {}) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-fixture-'));
  try {
    Object.entries({ ...FIXTURE_KIT, ...replaced }).forEach(([name, text]) => fs.writeFileSync(path.join(directory, name), text));
    return readKit(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};

/** The findings the check makes about one fixture file once it is rewritten, as `rule: message` lines. */
const fixtureFindings = (name, declaration, body) =>
  checkKit(fixtureKit({ [`${name}.js`]: kitFile(declaration, body) }))
    .findings.filter((finding) => finding.module === name)
    .map((finding) => `${finding.rule}: ${finding.message}`);

/** The rules the fixture's `clerk` breaks when it declares these needs and runs this code. */
const clerkBreaks = (needs, body) => fixtureFindings('clerk', ['@layer models', `@needs ${needs}`], body).map((finding) => finding.split(':')[0]);

/** Serves a folder on a free local port; resolves with the origin, a log of requested paths and a close function. */
function serveFolder(directory) {
  const requested = [];
  const server = http.createServer((request, response) => {
    requested.push(request.url);
    const file = path.join(directory, request.url === '/' ? 'index.html' : request.url);
    if (!fs.existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : 'text/html' });
    return response.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, requested, close: () => server.close() })));
}

async function main() {
  const kit = readKit();
  let fromNode;

  await test('the working tree passes the graph check', () => {
    const { findings, declared } = checkKit(kit);
    assert.deepStrictEqual(findings, []);
    assert.ok(declared >= EXPECTED_ORDER.length, 'the proof files have declared themselves');
  });

  await test('the load order is generated from what each file declares', () => {
    assert.deepStrictEqual(loadOrder(kit, SELECTION), EXPECTED_ORDER);
    assert.deepStrictEqual(loadOrder(kit, ['dice']), ['core', 'rng', 'dice'], 'dice alone no longer brings the loot and inventory code');
    assert.throws(() => loadOrder(kit, ['no-such-file']), /there is no kit file "no-such-file"/);
    const lootUndeclared = readMutatedKit([UNDECLARE_LOOT]);
    assert.throws(() => loadOrder(lootUndeclared, ['loot']), /kit\/loot\.js has not declared itself/, 'an undeclared file cannot be imported by accident');
    assert.throws(() => loadOrder(lootUndeclared, ['craft']), /kit\/loot\.js has not declared itself \(needed by craft\)/, 'nor as something another file needs');
    assert.deepStrictEqual(loadOrder(kit, ['loot']), ['core', 'rng', 'model', 'loot'], 'accept arm: declared, the same file loads');
  });

  await test('node: the selection loads alone, works, and adds nothing to the global object', () => {
    const globalsBefore = Object.getOwnPropertyNames(globalThis).sort().join();
    const Kit = load(SELECTION);
    fromNode = exercise(Kit, SESSION_TICKS, SESSION_TICK_SECONDS);
    assert.strictEqual(Object.getOwnPropertyNames(globalThis).sort().join(), globalsBefore, 'no new globals');
    NAMES_THAT_MUST_BE_ABSENT.forEach((name) => assert.ok(!(name in Kit), `Kit.${name} leaked in`));
    const expectedNames = [...new Set(EXPECTED_ORDER.flatMap((name) => kit.modules[name].provides).filter((provided) => provided !== 'Kit').map((provided) => provided.split('.')[1]))];
    // `games` is the one name core creates inside the Kit object literal rather than by assignment.
    assert.deepStrictEqual(fromNode.names, [...expectedNames, 'games'].sort(), 'Kit holds exactly what the selected files define');
    assert.strictEqual(fromNode.sameSeedSameRoll, true);
    assert.strictEqual(fromNode.sightThroughWall, false);
    assert.strictEqual(fromNode.sightAroundWall, true);
    assert.deepStrictEqual(fromNode.playerSees, { x: 3, y: 4 }, 'a write by one session reaches the other');
  });

  await test('two loads are separate kits', () => {
    const first = load(['dice']);
    const second = load(['dice']);
    first.dice.marker = true;
    assert.strictEqual(second.dice.marker, undefined);
  });

  await test('the check goes red for each rule, and only in a copy', () => {
    assert.deepStrictEqual(rulesBroken([], 'sight'), [], 'an unmutated copy is clean');
    const useTabletop = ['sight', 'Kit.sight = {', 'const reachesUp = () => Kit.tabletop;\n  Kit.sight = { reachesUp,'];
    assert.deepStrictEqual(rulesBroken([useTabletop], 'sight'), ['undeclared-use'], 'uses a file it did not declare');
    assert.deepStrictEqual(rulesBroken([useTabletop, ['sight', '// @needs core\n', '// @needs core tabletop\n']], 'sight'), ['reaches-upward', 'circle'], 'a model needs a composition, which itself needs the model');
    assert.deepStrictEqual(rulesBroken([['dice', '// @needs core rng\n', '// @needs core rng space\n']], 'dice'), ['unused-need']);
    assert.deepStrictEqual(rulesBroken([['dice', 'Kit.dice = {', 'const page = () => document.title;\n  Kit.dice = { page,']], 'dice'), ['needs-browser']);
    assert.deepStrictEqual(rulesBroken([['dice', '// @layer models\n', '// @layer wizardry\n']], 'dice'), ['unknown-layer']);
    const needLoot = ['dice', '// @needs core rng\n', '// @needs core rng loot\n'];
    assert.deepStrictEqual(rulesBroken([needLoot, UNDECLARE_LOOT], 'dice'), ['unknown-need'], 'needs a file that has not declared itself');
    assert.deepStrictEqual(rulesBroken([needLoot], 'dice'), ['reaches-upward'], 'the same need of a declared file is judged by its layer instead');
    assert.deepStrictEqual(rulesBroken([['dice', '// @needs core rng\n', '// @needs core rng no-such-file\n']], 'dice'), ['unknown-need'], 'needs a file that does not exist');
    const circle = [
      ['space', ' * @needs core\n', ' * @needs core sight\n'],
      ['space', 'Kit.history = ', 'const lookUp = () => Kit.sight;\n  Kit.history = '],
      ['sight', '// @needs core\n', '// @needs core space\n'],
      ['sight', 'Kit.sight = {', 'const board = () => Kit.grid;\n  Kit.sight = { board,'],
    ];
    assert.ok(rulesBroken(circle, 'space').includes('circle'));
  });

  await test('a kit file with no declaration is a finding that names the file and the fix, and only in a copy', () => {
    const directory = mutatedKit([]);
    try {
      const untouched = checkKit(readKit(directory));
      assert.deepStrictEqual(untouched.findings, [], 'accept arm: the unmutated copy is clean');
      assert.strictEqual(untouched.declared, untouched.total, 'accept arm: every file of the real kit is declared');
      fs.writeFileSync(path.join(directory, 'stray.js'), '// A new file that says nothing about itself.\n(() => {\n  Kit.stray = { lost: true };\n})();\n');
      const { findings, declared, total } = checkKit(readKit(directory));
      assert.strictEqual(total - declared, 1, 'one file of the copy is undeclared');
      assert.deepStrictEqual(findings.map((finding) => [finding.rule, finding.module]), [['undeclared', 'stray']]);
      assert.match(findings[0].message, /^has no declaration, so the check knows nothing about it: add "@layer <layer>" \(one of primitives, .*\) and "@needs <the kit files it uses>" to its opening comment$/);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
    // A file that loses its declaration is reported the same way, beside the files that still need it.
    assert.deepStrictEqual(rulesBroken([UNDECLARE_LOOT], 'loot'), ['undeclared']);
    assert.deepStrictEqual(rulesBroken([UNDECLARE_LOOT], 'craft'), ['unknown-need']);
  });

  await test('the real kit: dropping the need behind a use of a name many files add to goes red, and only in a copy', () => {
    /** Rewrites one file's `@needs` line; the mutation fails loudly when the real declaration has moved on. */
    const redeclare = (name, from, to) => [[name, ` * @needs ${from}\n`, ` * @needs ${to}\n`]];
    const DROPPED_NEEDS = [
      { file: 'gait', uses: 'Kit.body.requirement', from: 'core blend rig reach dynamics body-plan motion', to: 'core blend rig reach dynamics motion' },
      { file: 'ui/meter', uses: 'Kit.ui.html', from: 'core ui ui/logic ui/core', to: 'core ui ui/logic' },
      { file: 'look-view', uses: 'Kit.figure.pixelsTall', from: 'core palette look-settings look-toon look-ink figure-detail', to: 'core palette look-settings look-toon look-ink' },
    ];
    DROPPED_NEEDS.forEach(({ file, uses, from, to }) => {
      assert.deepStrictEqual(rulesBroken([], file), [], `${file} is clean as declared`);
      assert.deepStrictEqual(rulesBroken(redeclare(file, from, to), file), ['undeclared-use'], `${file} uses ${uses} and no longer declares the file that adds it`);
    });
    // Another file that adds to the same name does not stand in for the one that adds the member used.
    assert.deepStrictEqual(rulesBroken(redeclare('sculpt', 'core figure-shapes', 'core figure-layout'), 'sculpt'), ['reaches-upward', 'undeclared-use'], 'sculpt uses Kit.figure.smoothProfile, which figure-layout does not add');
    // A wrapper rests on what it wraps, and its own definition of the name does not satisfy that.
    assert.deepStrictEqual(rulesBroken(redeclare('dev', 'core make theme ui', 'core make theme'), 'dev'), ['undeclared-use'], 'dev wraps Kit.ui');
    // A file that adds to a name the code never reads a member of is not used, however many files share the name.
    const needBodyFace = [['body-sheet', 'body-wardrobe look-view figure', 'body-wardrobe body-face look-view figure']];
    assert.deepStrictEqual(rulesBroken(needBodyFace, 'body-sheet'), ['unused-need'], 'body-face adds to Kit.body and body-sheet reads none of what it adds');
    const pageRead = [['net-claude', 'forEach((document) => watchPlayer(document.id))', 'forEach((document) => watchPlayer(document.id, navigator.onLine))']];
    assert.deepStrictEqual(rulesBroken(pageRead, 'net-claude'), ['needs-browser'], 'a parameter named document is not the page, and navigator beside it is');
  });

  await test('the check follows every spelling that reaches the kit, or refuses it, and only in a copy', () => {
    /** Makes the model file `sight` (which declares only core) run one extra statement that defines `reachesUp`. */
    const sightRunning = (statement) => [['sight', 'Kit.sight = {', `${statement}\n  Kit.sight = { reachesUp,`]];

    // Spellings the check resolves: the use is counted exactly as `Kit.tabletop` would be.
    const FOLLOWED = {
      'destructured from Kit': 'const { tabletop } = Kit;\n  const reachesUp = () => tabletop;',
      'destructured and renamed': 'const { tabletop: board, nobodyDefinesThis = null } = Kit;\n  const reachesUp = () => board || nobodyDefinesThis;',
      'inside a template literal': 'const reachesUp = () => `${Kit.tabletop}`;',
      'inside a template nested in a template': 'const reachesUp = () => `a ${[1].map(() => `b ${Kit.tabletop}`)}`;',
      'through window': 'const reachesUp = () => window.Kit.tabletop;',
      'through globalThis': 'const reachesUp = () => globalThis.Kit.tabletop;',
    };
    Object.entries(FOLLOWED).forEach(([spelling, statement]) => assert.deepStrictEqual(rulesBroken(sightRunning(statement), 'sight'), ['undeclared-use'], `${spelling} is counted as a use of tabletop`));

    // Spellings no reading of the text can resolve: the name is computed, or the kit travels under another name.
    const REFUSED = {
      'computed access': "const reachesUp = () => Kit['tabletop'];",
      'an alias of Kit': 'const kit = Kit;\n  const reachesUp = () => kit.tabletop;',
      'bare Kit passed to a function': 'const reachesUp = () => Object.values(Kit);',
      'optional access': 'const reachesUp = () => Kit?.tabletop;',
      'a rest pattern': 'const { ...everything } = Kit;\n  const reachesUp = () => everything.tabletop;',
      'the name as a string': "const reachesUp = () => Reflect.get(window, 'Kit').tabletop;",
      'a property defined under a computed name': "const propertyName = 'tab' + 'letop';\n  const reachesUp = () => Object.defineProperty(Kit, propertyName, { value: 1 });",
      'members copied on from a variable': 'const extras = {};\n  const reachesUp = () => Object.assign(Kit, extras);',
      'a second kit object': 'const reachesUp = () => (window.Kit = { games: [] });',
      'a global name built at run time': "const reachesUp = () => globalThis['K' + 'it'].tabletop;",
      'code run from a string': "const reachesUp = () => eval('K' + 'it.tabletop');",
      'a function made from a string': "const reachesUp = () => new Function('return K' + 'it.tabletop')();",
    };
    Object.entries(REFUSED).forEach(([spelling, statement]) => assert.deepStrictEqual(rulesBroken(sightRunning(statement), 'sight'), ['indirect-use'], `${spelling} is refused`));

    // A namespace several files add to (Kit.net: net, net-trust, net-claude) hides which of them is used once it is
    // taken whole; destructuring it names the members, so it is followed to the file that defines each.
    assert.deepStrictEqual(rulesBroken(sightRunning('const shared = Kit.net;\n  const reachesUp = () => shared.guarded;'), 'sight'), ['undeclared-use', 'indirect-use'], 'a shared namespace taken whole');
    assert.deepStrictEqual(rulesBroken([...sightRunning('const { guarded } = Kit.net;\n  const reachesUp = () => guarded;'), ['sight', '// @needs core\n', '// @needs core net\n']], 'sight'), ['unused-need', 'undeclared-use'], 'destructuring net-trust\'s member uses net-trust, not net');
    assert.deepStrictEqual(rulesBroken(sightRunning('const reachesUp = () => !Kit.net || typeof Kit.net;'), 'sight'), ['undeclared-use'], 'asking whether a namespace is there is not taking it');

    // A definition made with Object.defineProperty is a definition: its user must declare the file that makes it.
    const definedByProperty = [
      ['sight', 'Kit.sight = {', "Object.defineProperty(Kit, 'viaProperty', { get: () => 1 });\n  Object.defineProperty(Kit.sight || {}, 'unread', {});\n  Kit.sight = {"],
      ['dice', 'Kit.dice = {', 'const readsIt = () => Kit.viaProperty;\n  Kit.dice = { readsIt,'],
    ];
    assert.deepStrictEqual(rulesBroken(definedByProperty, 'dice'), ['undeclared-use'], 'dice uses a name sight defines by property');

    // Accept arm: the same forms, where today's kit uses them soundly, raise nothing.
    assert.deepStrictEqual(rulesBroken(sightRunning("Object.defineProperty(Kit, 'sightIsLazy', { get: () => true });\n  Object.assign(Kit, { sightExtra: 1 });\n  const reachesUp = () => `${Kit.sightExtra}`;"), 'sight'), [], 'a file may define names on Kit either way and use its own');
    assert.deepStrictEqual(kit.modules.core.unfollowed, [], 'core creates Kit (`const Kit = (window.Kit = ...)`) and adds to it with Object.assign(Kit, { ... })');
    assert.ok(kit.modules.core.provides.includes('Kit.SCREEN_KINDS'), 'what core adds with Object.assign is counted as defined');
    assert.deepStrictEqual(kit.modules.shell.unfollowed, [], 'shell defines Kit.current and Kit.currentGame with Object.defineProperty');
    ['Kit.current', 'Kit.currentGame'].forEach((name) => assert.ok(kit.modules.shell.provides.includes(name), `${name} is counted as defined by shell`));
  });

  await test('fixture: a kit whose names are shared by several files passes, and each definition is read as written', () => {
    const fixture = fixtureKit();
    assert.deepStrictEqual(checkKit(fixture).findings, [], 'accept arm for every refusal below: the untouched fixture is clean');
    const provided = (name) => fixture.modules[name].provides;
    assert.deepStrictEqual(provided('till'), ['Kit.till', 'Kit.till.open'], 'a name and a member assigned to it');
    assert.deepStrictEqual(provided('till-drawer'), ['Kit.till.Drawer', 'Kit.till.sizes'], 'Object.assign(Kit.till, { ... }) over several lines: the top-level keys, not what is nested in them');
    assert.deepStrictEqual(provided('till-notes'), ['Kit.till.Notes']);
    assert.deepStrictEqual(provided('ledger-in'), ['Kit.ledger', 'Kit.ledger.credit', 'Kit.ledger.rules'], 'Kit.x = Object.assign(Kit.x || {}, { ... }) adds its keys');
    assert.deepStrictEqual(provided('ledger-out'), ['Kit.ledger', 'Kit.ledger.debit']);
    assert.deepStrictEqual(provided('audit'), ['Kit.till'], 'a wrapper defines the name and none of its members');
  });

  await test('fixture: a member resolves to the file that adds it, whoever else defines the name', () => {
    const serveFromDrawer = 'Kit.clerk = { serve: () => Kit.till.Drawer() };';
    assert.deepStrictEqual(clerkBreaks('core till-drawer', serveFromDrawer), []);
    assert.deepStrictEqual(clerkBreaks('core till', serveFromDrawer), ['unused-need', 'undeclared-use'], 'declaring the file that creates the name does not cover a member another file adds');
    assert.match(fixtureFindings('clerk', ['@layer models', '@needs core till'], serveFromDrawer)[1], /refers to Kit\.till\.Drawer, defined in kit\/till-drawer\.js, without declaring it: add "till-drawer" to @needs/);
    assert.deepStrictEqual(clerkBreaks('core till till-drawer', serveFromDrawer), ['unused-need'], 'and the creator is then a need the code never uses');

    // Kit.ledger is added to by ledger-in (first by name) and ledger-out: the member decides, not the name.
    const debitLedger = 'Kit.clerk = { post: () => Kit.ledger.debit() };';
    assert.deepStrictEqual(clerkBreaks('core ledger-out', debitLedger), [], 'a member added with Kit.x = Object.assign(Kit.x || {}, { ... })');
    assert.deepStrictEqual(clerkBreaks('core ledger-in', debitLedger), ['unused-need', 'undeclared-use'], 'the other file that adds to Kit.ledger is not the one used');
    assert.deepStrictEqual(clerkBreaks('core ledger-out', 'const { debit: post } = Kit.ledger;\n  Kit.clerk = { post };'), [], 'destructuring names the member too');
    assert.deepStrictEqual(clerkBreaks('core ledger-in', 'const { debit: post } = Kit.ledger;\n  Kit.clerk = { post };'), ['unused-need', 'undeclared-use']);
  });

  await test('fixture: a bare use or guard of a shared name is satisfied by a declared need that defines any part of it', () => {
    const guarded = 'if (!Kit.till) return;\n  Kit.clerk = { ready: true };';
    assert.deepStrictEqual(clerkBreaks('core till', guarded), [], 'the file that creates it');
    assert.deepStrictEqual(clerkBreaks('core till-notes', guarded), [], 'or one that adds to it (which itself rests on the creator)');
    assert.deepStrictEqual(clerkBreaks('core', guarded), ['undeclared-use'], 'no need defines any part of it');
    const [unsatisfied] = fixtureFindings('clerk', ['@layer models', '@needs core'], guarded);
    assert.match(unsatisfied, /refers to Kit\.till, which audit, till, till-drawer, till-notes each define part of, and declares none of them: add the one it rests on to @needs \(kit\/till\.js creates it\)/);
    assert.deepStrictEqual(clerkBreaks('core till till-notes', guarded), ['unused-need'], 'with the creator declared, a file that only adds to the name is not what a bare use rests on');
    assert.match(fixtureFindings('clerk', ['@layer models', '@needs core till till-notes'], guarded)[0], /needs "till-notes"/);

    const calls = 'Kit.clerk = { open: () => Kit.till({}).total };';
    assert.deepStrictEqual(clerkBreaks('core till', calls), [], 'a call, and a member no file defines by name, are uses of the name itself');
    assert.deepStrictEqual(clerkBreaks('core', calls), ['undeclared-use']);
    assert.deepStrictEqual(clerkBreaks('core till-drawer', 'Kit.clerk = { serve: () => (Kit.till ? Kit.till.Drawer() : null) };'), [], 'a guard beside a member use needs nothing more than the member does');
  });

  await test('fixture: adding to a name, wrapping it and holding it under a local name are each followed or refused', () => {
    const tillNotes = (needs, body) => fixtureFindings('till-notes', ['@layer models', `@needs ${needs}`], body).map((finding) => finding.split(':')[0]);
    assert.deepStrictEqual(tillNotes('core', 'Kit.till.Notes = () => [];'), ['undeclared-use'], 'a member can only be added to a name that exists');
    assert.deepStrictEqual(tillNotes('core', 'Object.assign(Kit.till, { Notes: () => [] });'), ['undeclared-use']);
    assert.deepStrictEqual(tillNotes('core till', 'const extras = { Notes: () => [] };\n  Object.assign(Kit.till, extras);'), ['indirect-use'], 'members added from a variable cannot be read');
    assert.deepStrictEqual(tillNotes('core', 'Kit.till = Object.assign(Kit.till || {}, { Notes: () => [] });'), [], 'accept arm: creating the name when it is absent needs nothing');

    const audit = (needs, body) => fixtureFindings('audit', ['@layer shell', `@needs ${needs}`], body).map((finding) => finding.split(':')[0]);
    const wrap = 'const { till: plainTill } = Kit;\n  Kit.till = Object.assign((ctx) => plainTill(ctx), plainTill);';
    assert.deepStrictEqual(audit('core till', wrap), [], 'accept arm: a wrapper that declares what it wraps');
    assert.deepStrictEqual(audit('core', wrap), ['undeclared-use'], "a wrapper's own definition does not satisfy the name it took hold of");
    assert.deepStrictEqual(audit('core till', 'const { till: plainTill } = Kit;\n  Kit.till = Object.assign((ctx) => plainTill.Drawer(ctx), plainTill);'), ['indirect-use'], 'a member read through the local name hides which file is used');
    assert.deepStrictEqual(audit('core till', 'const plainTill = Kit.till;\n  Kit.till = Object.assign((ctx) => plainTill(ctx), plainTill);'), ['indirect-use'], 'a shared name stored whole is refused as before');
  });

  await test('fixture: a browser-only name is one the code reads from the page, not a parameter or a property of that name', () => {
    assert.deepStrictEqual(clerkBreaks('core', 'Kit.clerk = { page: () => document.title };'), ['needs-browser']);
    assert.deepStrictEqual(clerkBreaks('core', 'Kit.clerk = { page: () => window.document.title };'), ['needs-browser'], 'reached through window');
    assert.deepStrictEqual(clerkBreaks('core', 'Kit.clerk = { ids: (rows) => rows.filter((document) => document.id).map((document) => document.id) };'), [], 'accept arm: a callback parameter');
    assert.deepStrictEqual(clerkBreaks('core', 'function idOf(document) {\n    return document.id;\n  }\n  Kit.clerk = { idOf, nameOf: (navigator) => navigator.name };'), [], 'accept arm: a parameter of a function declaration or a lone arrow parameter');
    assert.deepStrictEqual(clerkBreaks('core', 'Kit.clerk = { kind: (entry) => entry.document };'), [], 'accept arm: a property of something else');
    assert.deepStrictEqual(clerkBreaks('core', 'Kit.clerk = { ids: (rows) => rows.map((document) => document.id), page: () => document.title };'), ['needs-browser'], 'a parameter in one function does not excuse the page global in another');
    assert.deepStrictEqual(clerkBreaks('core', 'Kit.clerk = { page: (title = document.title) => title };'), ['needs-browser'], 'a default value reads the page');
    assert.match(fixtureFindings('clerk', ['@layer models', '@needs core'], 'Kit.clerk = { page: () => document.title };')[0], /refers to "document" at kit\/clerk\.js:5$/);
    const shorthandMethod = 'Kit.clerk = {\n    idOf(document) {\n      return document.id;\n    },\n  };';
    assert.deepStrictEqual(clerkBreaks('core', shorthandMethod), [], 'accept arm: a parameter of a method written in shorthand');
    assert.deepStrictEqual(clerkBreaks('core', 'class Clerk {\n    set row(document) {\n      this.id = document.id;\n    }\n  }\n  Kit.clerk = { Clerk };'), [], 'accept arm: a parameter of a class method or setter');
    assert.deepStrictEqual(clerkBreaks('core', shorthandMethod.replace('},\n  };', '},\n    page() {\n      return document.title;\n    },\n  };')), ['needs-browser'], 'a shorthand parameter does not excuse the page global in the next method');
    assert.deepStrictEqual(clerkBreaks('core', 'Kit.clerk = {\n    page() {\n      if (document) {\n        return document.title;\n      }\n      return null;\n    },\n  };'), ['needs-browser'], '`if (document) {` tests the page, it binds nothing');
  });

  await test('fixture: a selected optional file loads before the file that optionally uses it, unless it rests on that file', () => {
    const fixture = fixtureKit();
    assert.deepStrictEqual(loadOrder(fixture, ['receipt', 'skin']), ['core', 'till', 'skin', 'receipt'], 'receipt uses skin when it is there, so skin goes first');
    assert.deepStrictEqual(loadOrder(fixture, ['skin', 'receipt']), ['core', 'skin', 'till', 'receipt'], 'the order asked for, where nothing forbids it');
    assert.deepStrictEqual(loadOrder(fixture, ['receipt']), ['core', 'till', 'receipt'], 'an optional file is never loaded on a file\'s behalf');
    assert.deepStrictEqual(loadOrder(fixture, ['core', 'skin']), ['core', 'skin'], 'core uses skin optionally, but skin needs core: needs win');
    const skinNeedsReceipt = fixtureKit({ 'skin.js': kitFile(['@layer presentation', '@needs core receipt'], "Kit.skin = { ink: Kit.receipt ? 'blue' : 'grey' };") });
    assert.deepStrictEqual(loadOrder(skinNeedsReceipt, ['receipt', 'skin']), ['core', 'till', 'receipt', 'skin'], 'an optional file that needs its user loads after it');
    const eachOptionalToTheOther = fixtureKit({ 'skin.js': kitFile(['@layer presentation', '@needs core', '@optional receipt'], "Kit.skin = { ink: 'blue', print: () => Kit.receipt && Kit.receipt.print() };") });
    assert.deepStrictEqual(loadOrder(eachOptionalToTheOther, ['receipt', 'skin']), ['core', 'till', 'skin', 'receipt'], 'two files optional to each other load, the first asked for last');
    assert.deepStrictEqual(checkKit(eachOptionalToTheOther).findings, [], 'and are no circle');
  });

  await test('fixture: an existing order is repaired by needs alone', () => {
    const fixture = fixtureKit();
    assert.deepStrictEqual(needsOrder(fixture, ['core', 'till', 'receipt', 'skin']), ['core', 'till', 'receipt', 'skin'], 'a sound order comes back unchanged: an optional file stays where the page put it');
    assert.deepStrictEqual(needsOrder(fixture, ['core', 'receipt', 'till', 'skin']), ['core', 'till', 'receipt', 'skin'], 'a file ahead of its need is moved behind it');
    assert.deepStrictEqual(needsOrder(fixture, ['receipt']), ['core', 'till', 'receipt'], 'a need the order left out is added');
    assert.throws(() => needsOrder(fixture, ['no-such-file']), /there is no kit file "no-such-file"/);
  });

  await test('importing: the files package.json lists are enough to load a selection, and the README names them', () => {
    const { files, main } = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    assert.ok(Array.isArray(files) && files.length, 'package.json has a "files" list: the paths an importer needs');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-import-'));
    try {
      // An importer's copy: exactly the listed paths, and package.json itself, at one commit.
      [...files, 'package.json'].forEach((listed) => fs.cpSync(path.join(PROJECT_ROOT, listed), path.join(directory, listed), { recursive: true }));
      const script = `const clikit = require(${JSON.stringify(directory)}); const Kit = clikit.load(['odds']); console.log(JSON.stringify({ calls: Object.keys(clikit), total: Kit.dice.roll('2d6+3', Kit.rng(7)).total, order: clikit.loadOrder(clikit.readKit(), ['odds']) }));`;
      const run = spawnSync(process.execPath, ['-e', script], { cwd: os.tmpdir(), encoding: 'utf8' });
      assert.strictEqual(run.status, 0, `the copy must load on its own: ${run.stderr}`);
      const seen = JSON.parse(run.stdout);
      assert.strictEqual(seen.total, load(['odds']).dice.roll('2d6+3', load(['odds']).rng(7)).total, 'the copy rolls what this checkout rolls');
      assert.deepStrictEqual(seen.order, ['core', 'rng', 'dice', 'odds']);
      IMPORTER_CALLS.forEach((call) => assert.ok(seen.calls.includes(call), `require('clikit') hands over ${call}`));
      // The comparison can fail: without the file `main` requires, the same copy does not load.
      fs.rmSync(path.join(directory, 'tools', 'dev', 'source.js'));
      assert.notStrictEqual(spawnSync(process.execPath, ['-e', script], { cwd: os.tmpdir(), encoding: 'utf8' }).status, 0, 'a copy missing a listed file fails');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
    assert.ok(files.includes(main), '"main" is one of the listed files');
    const readme = fs.readFileSync(path.join(DEFAULT_KIT_DIRECTORY, 'README.md'), 'utf8');
    const importing = readme.slice(readme.indexOf('## Importing part of the kit'), readme.indexOf('## Declaring a file'));
    files.forEach((listed) => assert.ok(importing.includes(`\`${listed}\``) || importing.includes(`\`${listed}/\``), `kit/README.md "Importing part of the kit" names ${listed}`));
    IMPORTER_CALLS.forEach((call) => assert.ok(importing.includes(`\`${call}\``) || importing.includes(`${call}(`), `kit/README.md "Importing part of the kit" names ${call}`));
  });

  /** A page file that prints with the quill: the code every library case below starts from. */
  const WRITES_WITH_QUILL = 'Kit.printer = { print: (text) => window.quill.write(text) };';
  /**
   * The fixture kit with a library table and `printer`, a page file that declares these libraries and runs this code.
   * @param {?string} declaredLibraries  the words after `@libraries`, or null for a file that has no such line
   * @param {string} body                the file's code
   * @param {Object[]} [table]           the rows of its kit/libraries.json
   */
  const printerKit = (declaredLibraries, body, table = FIXTURE_LIBRARIES) =>
    fixtureKit({
      'libraries.json': JSON.stringify(table),
      'printer.js': kitFile(['@layer presentation', '@needs core', ...(declaredLibraries === null ? [] : [`@libraries ${declaredLibraries}`])], body),
    });
  /** What the check says of `printer`, as `rule: message` lines. */
  const printerFindings = (declaredLibraries, body) =>
    checkKit(printerKit(declaredLibraries, body))
      .findings.filter((finding) => finding.module === 'printer')
      .map((finding) => `${finding.rule}: ${finding.message}`);
  /** The rules `printer` breaks. */
  const printerBreaks = (declaredLibraries, body) => printerFindings(declaredLibraries, body).map((finding) => finding.split(':')[0]);

  await test('fixture: a file declares the libraries it reads off the page, and the check holds the declaration to the code', () => {
    assert.deepStrictEqual(printerFindings('quill', WRITES_WITH_QUILL), [], 'accept arm for every refusal below: the library read is the library declared');
    assert.deepStrictEqual(printerKit('quill', WRITES_WITH_QUILL).modules.printer.libraries, ['quill'], 'the declaration is read from the opening comment');
    assert.deepStrictEqual(fixtureKit().modules.receipt.libraries, [], 'a file with no such line declares none');
    assert.deepStrictEqual(printerFindings(null, WRITES_WITH_QUILL), ['undeclared-use: reads the library "quill" off the page at kit/printer.js:5 without declaring it: add "quill" to @libraries in its opening comment (or stop reading it)']);
    assert.deepStrictEqual(printerFindings('quill blotter', WRITES_WITH_QUILL), ['unused-need: declares the library "blotter" and never reads it off the page: remove it from @libraries']);
    assert.deepStrictEqual(printerFindings('quill parchment', WRITES_WITH_QUILL), ['unknown-need: declares the library "parchment", and kit/libraries.json lists no script that defines it (it lists inkwell, quill, blotter): correct the name, or add the row']);
    // What a library needs is the table's to say: a file declares only what its own code reads.
    assert.deepStrictEqual(printerBreaks('quill inkwell', WRITES_WITH_QUILL), ['unused-need'], 'quill needs inkwell, and printer does not read it');

    // Every spelling that reads a global off the page is a read.
    const READS = {
      'the bare name': 'Kit.printer = { print: (text) => quill.write(text) };',
      'through globalThis': 'Kit.printer = { print: (text) => globalThis.quill.write(text) };',
      'through self': 'Kit.printer = { print: (text) => self.quill.write(text) };',
      'destructured from window': 'const { quill } = window;\n  Kit.printer = { print: (text) => quill.write(text) };',
      'destructured from window and renamed': 'const { quill: pen } = window;\n  Kit.printer = { print: (text) => pen.write(text) };',
      'as a default value': 'Kit.printer = { print: (text, pen = quill) => pen.write(text) };',
      'inside a template literal': 'Kit.printer = { print: (text) => `${window.quill.write(text)}` };',
    };
    Object.entries(READS).forEach(([spelling, body]) => {
      assert.deepStrictEqual(printerBreaks(null, body), ['undeclared-use'], `${spelling} is a read of the library`);
      assert.deepStrictEqual(printerBreaks('quill', body), [], `accept arm: ${spelling}, declared`);
    });

    // A name the file owns, or a property of something else, is not the page's: declared, it is a library never read.
    const NOT_READS = {
      'a key of an object literal': "Kit.printer = { quill: 'a feather' };",
      'a property of something else': 'Kit.printer = { penOf: (desk) => desk.quill };',
      'a parameter': 'Kit.printer = { lengthOf: (quill) => quill.length };',
      'a name the file binds itself': 'const quill = { write: (text) => text };\n  Kit.printer = { print: (text) => quill.write(text) };',
      'a function the file declares': 'function quill(text) {\n    return text;\n  }\n  Kit.printer = { print: (text) => quill(text) };',
      'destructured from something else': 'const desk = { quill: 1 };\n  const { quill } = desk;\n  Kit.printer = { has: () => quill };',
      'the local name of a renamed entry': 'const desk = { pen: 1 };\n  const { pen: quill } = desk;\n  Kit.printer = { has: () => quill };',
      'a word in a comment or a string': "// The quill is on the desk.\n  Kit.printer = { name: 'quill' };",
    };
    Object.entries(NOT_READS).forEach(([spelling, body]) => {
      assert.deepStrictEqual(printerBreaks(null, body), [], `${spelling} is not a read of the library`);
      assert.deepStrictEqual(printerBreaks('quill', body), ['unused-need'], `${spelling}, declared, is a library never read`);
    });
    // A name the file owns does not excuse the page's global of the same name read through window.
    assert.deepStrictEqual(printerBreaks(null, 'const quill = window.quill;\n  Kit.printer = { print: (text) => quill.write(text) };'), ['undeclared-use']);

    // A kit folder with no table ships no library, so none can be declared.
    assert.deepStrictEqual(fixtureKit().libraries, [], 'no kit/libraries.json: an empty table');
    const noTable = fixtureKit({ 'printer.js': kitFile(['@layer presentation', '@needs core', '@libraries quill'], WRITES_WITH_QUILL) });
    assert.deepStrictEqual(checkKit(noTable).findings.map((finding) => `${finding.module} ${finding.rule}`), ['printer unknown-need']);
  });

  await test('fixture: the libraries of a selection come each once, after what they need, in the order the selection loads', () => {
    const writingDesk = fixtureKit({
      'libraries.json': JSON.stringify(FIXTURE_LIBRARIES),
      'printer.js': kitFile(['@layer presentation', '@needs core', '@libraries quill'], WRITES_WITH_QUILL),
      'desk.js': kitFile(['@layer presentation', '@needs core printer', '@libraries blotter inkwell'], 'Kit.desk = { dry: () => window.blotter.press(window.inkwell.level(Kit.printer.print)) };'),
    });
    assert.deepStrictEqual(checkKit(writingDesk).findings, [], 'accept arm: the fixture is clean');
    const inkwell = { global: 'inkwell', file: 'vendor/inkwell.js' };
    const quill = { global: 'quill', file: 'vendor/quill.js' };
    const blotter = { global: 'blotter', file: 'vendor/blotter.js' };
    assert.deepStrictEqual(libraries(writingDesk, ['printer']), [inkwell, quill], 'what a declared library needs comes first, and a library nobody reads is left out');
    assert.deepStrictEqual(libraries(writingDesk, ['desk']), [inkwell, quill, blotter], 'printer loads before desk, so its libraries come first; inkwell is listed once');
    assert.deepStrictEqual(libraries(writingDesk, ['desk', 'printer']), [inkwell, quill, blotter], 'the order is the load order, however the selection is named');
    assert.deepStrictEqual(libraries(writingDesk, ['till', 'ledger-in']), [], 'a selection that reads no library needs none');
    assert.deepStrictEqual(libraries(fixtureKit(), ['receipt']), [], 'nor does any selection of a kit with no table');
    assert.throws(() => libraries(writingDesk, ['no-such-file']), /modules: there is no kit file "no-such-file"/, 'an unknown name fails as loadOrder does');
    assert.deepStrictEqual(libraries(writingDesk, []), [], 'an empty selection loads nothing, as loadOrder says, so it needs nothing');
    // A row handed back is the caller's own: changing it changes nothing in the kit.
    libraries(writingDesk, ['printer'])[0].file = 'elsewhere.js';
    assert.deepStrictEqual(libraries(writingDesk, ['printer']), [inkwell, quill]);
    // A file that declares a library the table does not list cannot be answered for: the call says which file and what to do.
    assert.throws(() => libraries(printerKit('quill parchment', WRITES_WITH_QUILL), ['printer']), /modules: libraries: kit\/printer\.js declares the library "parchment", and kit\/libraries\.json lists no script that defines it.*fix: correct the name/);
  });

  await test('fixture: a library table that cannot be ordered is a finding, and a row that is not a library is refused as the kit is read', () => {
    /** The findings about the table itself, for a fixture whose printer is sound. */
    const tableFindings = (table) => checkKit(printerKit('quill', WRITES_WITH_QUILL, table)).findings.filter((finding) => finding.module === '(libraries)');
    assert.deepStrictEqual(tableFindings(FIXTURE_LIBRARIES), [], 'accept arm: the fixture table is sound');

    const needsUnlisted = [{ global: 'quill', file: 'vendor/quill.js', needs: ['inkwel'] }];
    assert.deepStrictEqual(tableFindings(needsUnlisted), [{ rule: 'unknown-need', module: '(libraries)', message: 'kit/libraries.json: "quill" needs "inkwel", and no row defines that global: correct the name, or add the row' }]);
    assert.throws(() => libraries(printerKit('quill', WRITES_WITH_QUILL, needsUnlisted), ['printer']), /modules: libraries: kit\/libraries\.json: "quill" needs "inkwel", and no row defines that global/);

    const inACircle = [
      { global: 'quill', file: 'vendor/quill.js', needs: ['inkwell'] },
      { global: 'inkwell', file: 'vendor/inkwell.js', needs: ['quill'] },
    ];
    assert.deepStrictEqual(tableFindings(inACircle), [{ rule: 'circle', module: '(libraries)', message: 'kit/libraries.json: libraries need each other in a circle: quill -> inkwell -> quill. One of them must load without the other: remove that need' }]);
    assert.throws(() => libraries(printerKit('quill', WRITES_WITH_QUILL, inACircle), ['printer']), /modules: libraries: kit\/libraries\.json: libraries need each other in a circle: quill -> inkwell -> quill/);

    const NOT_A_LIBRARY = {
      'a row with no file': [{ global: 'quill' }],
      'a row with no global': [{ file: 'vendor/quill.js' }],
      'needs that are not a list': [{ global: 'quill', file: 'vendor/quill.js', needs: 'inkwell' }],
      'a row that is not an object': ['quill'],
    };
    Object.entries(NOT_A_LIBRARY).forEach(([fault, table]) => assert.throws(() => printerKit('quill', WRITES_WITH_QUILL, table), /modules: row 1 of kit\/libraries\.json is not a library.*fix: write it as \{ "global": /, fault));
    const definedTwice = [FIXTURE_LIBRARIES[1], FIXTURE_LIBRARIES[0], { global: 'quill', file: 'vendor/second-quill.js' }];
    assert.throws(() => printerKit('quill', WRITES_WITH_QUILL, definedTwice), /modules: row 3 of kit\/libraries\.json defines "quill", which row 1 already defines.*fix: keep one row for each global/);
    assert.throws(() => printerKit('quill', WRITES_WITH_QUILL, { quill: 'vendor/quill.js' }), /modules: kit\/libraries\.json is not a list.*fix: write it as \[\{ "global": /);
  });

  await test('the real kit: ui/core declares the libraries it reads, and the check goes red when declaration and code part, only in a copy', () => {
    assert.deepStrictEqual(kit.modules['ui/core'].libraries, ['preact', 'preactHooks', 'htm', 'preactSignals']);
    assert.deepStrictEqual(Object.keys(kit.modules).filter((name) => kit.modules[name].libraries.length), ['ui/core'], 'no other file reads a library the kit ships');
    assert.deepStrictEqual(rulesBroken([], 'ui/core'), [], 'accept arm: an unmutated copy is clean');
    const redeclared = (line) => [['ui/core', UI_CORE_LIBRARIES_LINE, line]];
    assert.deepStrictEqual(rulesBroken(redeclared(' * @libraries preact preactHooks htm\n'), 'ui/core'), ['undeclared-use'], 'ui/core reads window.preactSignals');
    assert.deepStrictEqual(rulesBroken(redeclared(''), 'ui/core'), ['undeclared-use', 'undeclared-use', 'undeclared-use', 'undeclared-use'], 'with no declaration, each library it reads is named');
    assert.deepStrictEqual(rulesBroken(redeclared(' * @libraries preact preactHooks htm preactSignals preactSignalsCore\n'), 'ui/core'), ['unused-need'], 'the signals script reads signals-core; ui/core does not');
    assert.deepStrictEqual(rulesBroken(redeclared(' * @libraries preact preactHooks htm preactSignals react\n'), 'ui/core'), ['unknown-need'], 'a library the kit does not ship');
    assert.deepStrictEqual(rulesBroken([['sight', 'Kit.sight = {', 'const template = () => window.htm;\n  Kit.sight = { template,']], 'sight'), ['undeclared-use'], 'any file that reads one must say so');
  });

  await test("the real kit: each row of kit/libraries.json says what its script's own wrapper says", () => {
    /**
     * What a library script does when it finds no module loader, read from the wrapper it opens with: the global
     * it defines and the globals it hands its own code. Two shapes: `make((root||self).name={},root.a,root.b)`
     * and `root.name=make()`.
     */
    const UMD_PAGE_BRANCH = /:\w+\(\(\w+\|\|self\)\.(\w+)=\{\}((?:,\w+\.\w+)*)\)\}\(this,|:\w+\.(\w+)=\w+\(\)\}\(this,/;
    const wrapperOf = (file) => {
      const match = UMD_PAGE_BRANCH.exec(fs.readFileSync(path.join(PROJECT_ROOT, file), 'utf8'));
      assert.ok(match, `${file} opens with a wrapper this test can read`);
      return { global: match[1] || match[3], needs: (match[2] || '').split(',').filter(Boolean).map((read) => read.split('.')[1]).sort() };
    };
    assert.deepStrictEqual(kit.libraries.map((library) => library.global), COMPONENT_LIBRARIES.map((library) => library.global), 'the table lists the libraries of the components, and no other');
    kit.libraries.forEach((library) => assert.deepStrictEqual({ global: library.global, needs: [...library.needs].sort() }, wrapperOf(library.file), `the row of ${library.file}`));
    // The comparison can fail: a row that leaves out a need differs from its script.
    const signals = kit.libraries.find((library) => library.global === 'preactSignals');
    assert.notDeepStrictEqual({ global: signals.global, needs: signals.needs.filter((need) => need !== 'preactHooks').sort() }, wrapperOf(signals.file));
  });

  await test('libraries: the scripts a page loads before a selection of the real kit, in order; none for a selection that reads none', () => {
    assert.deepStrictEqual(libraries(kit, COMPONENT_SELECTION), COMPONENT_LIBRARIES, 'a component rests on ui/core, which reads them');
    assert.deepStrictEqual(libraries(kit, [...SELECTION, ...COMPONENT_SELECTION]), COMPONENT_LIBRARIES, 'files that read none add none');
    assert.deepStrictEqual(libraries(kit, SELECTION), [], 'dice, sight and shared state read no library');
    assert.throws(() => libraries(kit, ['no-such-file']), /modules: there is no kit file "no-such-file"/);
  });

  await test('importing: the libraries of a selection are among the files package.json lists, and load in the order given', () => {
    const { files } = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    COMPONENT_LIBRARIES.forEach(({ file }) => assert.ok(files.some((listed) => file === listed || file.startsWith(`${listed}/`)), `package.json "files" covers ${file}`));
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-import-libraries-'));
    try {
      // An importer's copy, as in the test above: exactly the listed paths, and package.json itself.
      [...files, 'package.json'].forEach((listed) => fs.cpSync(path.join(PROJECT_ROOT, listed), path.join(directory, listed), { recursive: true }));
      // Run in a process of its own, from another folder: asks the copy which scripts the selection needs, loads
      // each from the copy into one bare global object (in the order given, or reversed when asked), and reports
      // whether each script left the global its row names.
      const script = `
        const fs = require('fs'); const path = require('path'); const vm = require('vm');
        const root = ${JSON.stringify(directory)};
        const clikit = require(root);
        const rows = clikit.libraries(clikit.readKit(), ${JSON.stringify(COMPONENT_SELECTION)});
        const page = vm.createContext({});
        const loaded = (process.argv[1] === 'reversed' ? [...rows].reverse() : rows).map((row) => {
          vm.runInContext(fs.readFileSync(path.join(root, row.file), 'utf8'), page, { filename: row.file });
          return { global: row.global, isDefined: vm.runInContext('typeof ' + row.global, page) !== 'undefined' };
        });
        console.log(JSON.stringify({ rows, loaded }));`;
      const run = (order) => spawnSync(process.execPath, ['-e', script, order], { cwd: os.tmpdir(), encoding: 'utf8' });
      const asGiven = run('given');
      assert.strictEqual(asGiven.status, 0, `the copy must hold and load every script it names: ${asGiven.stderr}`);
      const seen = JSON.parse(asGiven.stdout);
      assert.deepStrictEqual(seen.rows, COMPONENT_LIBRARIES, 'the copy names what this checkout names');
      assert.deepStrictEqual(seen.loaded, COMPONENT_LIBRARIES.map(({ global }) => ({ global, isDefined: true })), 'each script loads after what it reads, and defines the global its row names');
      // The comparison can fail twice over: the same scripts in the opposite order do not load, and a copy
      // missing one of them cannot load it.
      assert.notStrictEqual(run('reversed').status, 0, 'the order given is one the scripts need');
      fs.rmSync(path.join(directory, COMPONENT_LIBRARIES[2].file));
      assert.notStrictEqual(run('given').status, 0, 'a copy missing a listed script fails');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
    const readme = fs.readFileSync(path.join(DEFAULT_KIT_DIRECTORY, 'README.md'), 'utf8');
    const importing = readme.slice(readme.indexOf('## Importing part of the kit'), readme.indexOf('## Declaring a file'));
    assert.ok(importing.includes('libraries(kit, names)'), 'kit/README.md "Importing part of the kit" names libraries(kit, names)');
    assert.ok(readme.slice(readme.indexOf('## Declaring a file')).includes('`@libraries '), 'kit/README.md "Declaring a file" names the tag');
  });

  let typescript = null;
  try {
    typescript = require(process.env.CLIKIT_TYPESCRIPT || 'typescript');
  } catch {
    console.log('  SKIP declaration tests: TypeScript is not installed here (run `npm install`, or set CLIKIT_TYPESCRIPT). NOT VERIFIED here.');
  }
  await test('declarations: refuses anything that is not the typescript package, naming the fix', () => {
    assert.throws(() => declarations(kit, ['dice']), /modules: declarations needs the typescript package.*fix: pass require\('typescript'\)/);
    assert.throws(() => declarations(kit, ['dice'], {}), /fix: pass require\('typescript'\)/);
  });
  if (typescript) {
    /** The 1-based lines of a file an importer's type checker faults, when it sits beside a bundle and these declarations. */
    const faultedLines = (declarationText, calls) => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-types-'));
      try {
        fs.writeFileSync(path.join(directory, 'kit.js'), bundle(kit, ['dice', 'odds']));
        fs.writeFileSync(path.join(directory, 'kit.d.ts'), declarationText);
        fs.writeFileSync(path.join(directory, 'calls.js'), calls.join('\n'));
        // An importer's own settings: strict, no library check, the kit reached only through the import.
        const options = { allowJs: true, checkJs: true, noEmit: true, strict: true, skipLibCheck: true, types: [], target: typescript.ScriptTarget.ES2022, module: typescript.ModuleKind.NodeNext, moduleResolution: typescript.ModuleResolutionKind.NodeNext };
        fs.writeFileSync(path.join(directory, 'package.json'), '{ "type": "module" }');
        const program = typescript.createProgram([path.join(directory, 'calls.js')], options);
        const faults = typescript.getPreEmitDiagnostics(program).filter((fault) => fault.file && fault.file.fileName.endsWith('calls.js'));
        return [...new Set(faults.map((fault) => fault.file.getLineAndCharacterOfPosition(fault.start).line + 1))].sort((first, second) => first - second);
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    };

    await test('declarations: beside a bundle, a wrong call to the kit is a type error and a right one is not', () => {
      const text = declarations(kit, ['dice', 'odds'], typescript);
      assert.deepStrictEqual(faultedLines(text, TYPED_CALLS), WRONG_CALL_LINES, 'exactly the misuses are faulted');
      // The comparison can fail: beside the same bundle, an untyped `Kit` lets every misuse through.
      const faultedUntyped = faultedLines(UNTYPED_STAND_IN, TYPED_CALLS);
      assert.deepStrictEqual(WRONG_CALL_LINES.filter((line) => faultedUntyped.includes(line)), [], 'without the declarations no misuse is caught');
      assert.match(text, /^\/\/ Generated by clikit from the docstrings of: core, rng, dice, odds\./, 'the file says what it describes');
      // A local variable that shares a call's name once hid the call's docstring, and the call read as `any`.
      const oddsNames = text.slice(text.indexOf('"odds": {'));
      assert.doesNotMatch(oddsNames.slice(0, oddsNames.indexOf('}')), /: any;/, 'every name of Kit.odds has the signature its docstring gives');
    });

    await test('declarations: the file is sound on its own for the proof selection and for the whole kit', () => {
      const soundness = (names) => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-types-'));
        try {
          const file = path.join(directory, 'kit.d.ts');
          fs.writeFileSync(file, declarations(kit, names, typescript));
          const program = typescript.createProgram([file], { noEmit: true, strict: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
          return { syntax: program.getSyntacticDiagnostics().length, meaning: program.getSemanticDiagnostics().map((fault) => typescript.flattenDiagnosticMessageText(fault.messageText, ' ')) };
        } finally {
          fs.rmSync(directory, { recursive: true, force: true });
        }
      };
      assert.deepStrictEqual(soundness(['odds']), { syntax: 0, meaning: [] }, 'dice and odds: well formed, and every type the docstrings name resolves');
      // Any selection must be a well-formed file. Whether each type resolves is as good as that file's docstrings:
      // one that names a type no typedef declares reads as `any` to an importer, and is a fault of the docstring.
      assert.strictEqual(soundness(SELECTION).syntax, 0, 'the proof selection gives a well-formed declaration');
      assert.strictEqual(soundness(Object.keys(kit.modules)).syntax, 0, 'every kit file gives a well-formed declaration');
      // The check can fail: a broken file is seen as one.
      assert.throws(() => assert.deepStrictEqual(soundness(['odds']), { syntax: 1, meaning: [] }));
    });

    await test('declarations: a name several files add to, a name with no docstring and a factory are each typed as far as the docs go', () => {
      const text = declarations(kit, SELECTION, typescript);
      assert.match(text, /"session": typeof Types\.net\./, 'Kit.net.session comes from net');
      assert.match(text, /"guarded": typeof Types\.net_trust\./, 'and Kit.net.guarded from net-trust, under the same name');
      assert.match(text, /"rng": typeof Types\.rng\.rng;/, 'a factory has the signature its docstring gives');
      assert.match(text, /export type Rng = \{/, 'and the type it returns is carried over');
      assert.match(text, /"games": any;/, 'a name the kit defines without a docstring is listed, and untyped');
      assert.doesNotMatch(text, /"loot"/, 'a file outside the selection is not declared');
    });
  }

  let chromium = null;
  if (process.argv.includes(NO_PAGE_FLAG)) {
    console.log(`  SKIP page test (${NO_PAGE_FLAG}). NOT VERIFIED here.`);
  } else {
    try {
      ({ chromium } = require(process.env.CLIKIT_PLAYWRIGHT || 'playwright'));
    } catch {
      console.log('  SKIP page test: Playwright is not installed for this runtime (run with bun, or set CLIKIT_PLAYWRIGHT). NOT VERIFIED here.');
    }
  }
  if (chromium) {
    await test('page: the same selection as one ES module, same results, nothing on window, two requests', async () => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-page-'));
      fs.writeFileSync(path.join(directory, 'kit.js'), bundle(kit, SELECTION));
      fs.writeFileSync(
        path.join(directory, 'index.html'),
        `<!doctype html><meta charset="utf-8"><script type="module">
          import Kit from './kit.js';
          const exercise = ${exercise.toString()};
          document.title = JSON.stringify({ result: exercise(Kit, ${SESSION_TICKS}, ${SESSION_TICK_SECONDS}), kitOnWindow: 'Kit' in window });
        </script>`,
      );
      const site = await serveFolder(directory);
      let browser = null;
      try {
        // Launched inside the try so that a missing browser still closes the server and the run ends.
        browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
        await page.goto(site.origin);
        await page.waitForFunction(() => document.title.startsWith('{'));
        const fromPage = JSON.parse(await page.title());
        assert.deepStrictEqual(errors, []);
        assert.strictEqual(fromPage.kitOnWindow, false, 'the module keeps Kit to itself');
        assert.deepStrictEqual(fromPage.result, fromNode, 'the page and Node agree on every result, the roll included');
        assert.deepStrictEqual(site.requested.filter((url) => url !== '/favicon.ico'), ['/', '/kit.js'], 'the page fetched the page and one script');
      } finally {
        if (browser) await browser.close();
        site.close();
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });

    await test('page: the libraries of a selection load as script tags in the order given, and each defines its global', async () => {
      const rows = libraries(kit, COMPONENT_SELECTION);
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-page-libraries-'));
      rows.forEach(({ file }) => {
        fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
        fs.copyFileSync(path.join(PROJECT_ROOT, file), path.join(directory, file));
      });
      /** A page that loads the scripts in this order, then says which of the globals the rows name are there. */
      const pageLoading = (ordered) =>
        `<!doctype html><meta charset="utf-8">${ordered.map(({ file }) => `<script src="${file}"></script>`).join('')}<script>
          document.title = JSON.stringify(${JSON.stringify(rows.map(({ global }) => global))}.map((name) => typeof window[name] !== 'undefined'));
        </script>`;
      fs.writeFileSync(path.join(directory, 'index.html'), pageLoading(rows));
      fs.writeFileSync(path.join(directory, 'reversed.html'), pageLoading([...rows].reverse()));
      const site = await serveFolder(directory);
      let browser = null;
      try {
        browser = await chromium.launch({ headless: true });
        /** Opens one of the two pages; gives the errors it raised and whether each global was defined, in row order. */
        const visit = async (address) => {
          const page = await browser.newPage();
          const errors = [];
          page.on('pageerror', (error) => errors.push(error.message));
          await page.goto(`${site.origin}${address}`);
          await page.waitForFunction(() => document.title.startsWith('['));
          return { errors, defined: JSON.parse(await page.title()) };
        };
        assert.deepStrictEqual(await visit('/'), { errors: [], defined: rows.map(() => true) }, 'in the order given every script loads and defines its global');
        // A browser may ask for scripts ahead of running them, so what was fetched is compared as a set.
        assert.deepStrictEqual(site.requested.filter((url) => url !== '/favicon.ico').sort(), ['/', ...rows.map(({ file }) => `/${file}`)].sort(), 'the page fetched the page and exactly the scripts named');
        // The comparison can fail: the same scripts in the opposite order raise errors in the same browser.
        assert.notDeepStrictEqual((await visit('/reversed.html')).errors, [], 'the order given is one the scripts need');
      } finally {
        if (browser) await browser.close();
        site.close();
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });
  }
  console.log(failed.length ? `${failed.length} module test(s) FAILED: ${failed.join('; ')}` : `${passed} module tests passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
