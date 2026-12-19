#!/usr/bin/env bun
/**
 * Unit tests for the pure parts of the dev tools (tools/dev/*.js, tools/bench.js). Run: node tools/test-dev.js
 *
 * Owns:  cases that would fail if the lint, the docs generator, the play step language, the script-tag
 *        editing, the page's load order and the README block that restates it, the scaffolder, the simulator,
 *        the check parsers or the metrics maths were wrong.
 * Does not own: anything that needs a browser (exercised by `node tools/dev.js check` and `play`).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { tokenize, readSource, kitExports, parseJsdoc, importsOf } = require('./dev/source');
const { RULES, lintSource, summarize } = require('./dev/lint');
const { describeModule, renderApi } = require('./dev/docs');
const { parseStep, parseScript, resolvePoint, editDistance } = require('./dev/play');
const { scriptSources, insertScriptTag, removeScriptTag, compareTags, belongsToGame, tagFor, orderFaults, describeOrderFault, reorderKitTags, renderLoadOrder, loadOrderBlockOf, withLoadOrderBlock, auditTags, repairTags, LOAD_ORDER_WIDTH } = require('./dev/project');
const scaffold = require('./dev/scaffold');
const { POLICIES, simulate, analyze, seededRandom, formatClock } = require('./dev/simulate');
const { parseSmokeOutput, parseBiomeOutput, renderTable, scopedRows, parseAllowMissing, missingToolRow, biomeRows, typeRows, smokeRows, pageTestRows, PAGE_TESTS, EXTERNAL_TOOLS } = require('./dev/check');
const { checkBudgets, checkSculptBudgets, BUDGETS, SCREEN_BUDGETS, SCULPT_BUDGETS } = require('./dev/budgets');
const { parseTscOutput, countByFile, compareWithBaseline } = require('./dev/typecheck');
const { reuseRatio, appendLedgerRow, tokensByTier } = require('./dev/metrics');
const { judge } = require('./bench');
const { parseArgs } = require('./dev');
const { COMMANDS } = require('./dev');
const { parseSize, parseDensity } = require('./dev/browser');
const { readTokens, auditTokens, tokensWithoutDefault, summarizeTokens } = require('./dev/tokens');
const { readKit } = require('./dev/modules');

// A test that fails is named, and the run ends with exit code 1: see tools/dev/test-run.js.
const { createRunner } = require('./dev/test-run');
const runner = createRunner();
const test = runner.test;
/** The rules a snippet breaks, as a sorted, comma-joined list. */
const rulesBroken = (file, text) => [...new Set(lintSource(file, text).map((finding) => finding.rule))].sort().join(',');
const HEADER = '/** Demo file: owns nothing much, and does not own the rest. */\n';

test('tokenize tells regex from division and keeps strings, templates and comments whole', () => {
  const types = (text) => tokenize(text).map((token) => token.type).join(' ');
  assert.strictEqual(types('a / b'), 'ident punct ident');
  assert.strictEqual(types('x = /a\\/[/]b/g;'), 'ident punct regex punct');
  assert.strictEqual(types('`a ${`b ${c}`} d` // done'), 'template comment');
  assert.strictEqual(tokenize('a\n\n  b')[1].line, 3, 'lines are counted across blank lines');
  assert.strictEqual(tokenize("'it\\'s' + 1").length, 3, 'an escaped quote does not end the string');
});

test('kitExports finds assignments, namespace members, shorthand resolved to declarations and factory members', () => {
  const source = readSource(`
    /** Adds. */
    const add = (first, second) => first + second;
    const hidden = 5;
    Kit.math = { add, hidden, /** Doubles. */ twice: (value) => value * 2 };
    /** Makes a counter. */
    Kit.counter = (start) => {
      function bump(step) { return start += step; }
      return { bump, read() { return start; } };
    };
  `);
  const names = kitExports(source).map((entry) => `${entry.name}(${entry.params})`);
  assert.deepStrictEqual(names, ['Kit.math.add(first, second)', 'Kit.math.twice(value)', 'Kit.counter(start)']);
  const counter = kitExports(source).find((entry) => entry.name === 'Kit.counter');
  assert.deepStrictEqual(counter.members.map((member) => member.name), ['.bump', '.read']);
  assert.ok(kitExports(source)[0].jsdoc.includes('Adds'), 'the JSDoc of the declaration is attached to the export');
});

test('kitExports reads members added to a name that already exists, by every spelling the kit uses', () => {
  const names = (text) => kitExports(readSource(text)).map((entry) => `${entry.name}(${entry.params})`);
  // A file that adds to another file's name, or creates it only when absent, exports those members all the same.
  assert.deepStrictEqual(names('/** Guards. */\nconst guarded = (transport) => transport;\nconst LIMIT = 5;\nObject.assign(Kit.net, { guarded, LIMIT, /** Stamps. */ withSender: (transport, stamp) => transport });'), ['Kit.net.guarded(transport)', 'Kit.net.withSender(transport, stamp)']);
  assert.deepStrictEqual(names('/** Plans. */\nfunction plan(spec) { return spec; }\nKit.body = Object.assign(Kit.body || {}, { plan });'), ['Kit.body.plan(spec)']);
  assert.deepStrictEqual(names('/** Lists. */\nconst listed = (games) => games;\nObject.assign(Kit, { listed });'), ['Kit.listed(games)']);
  assert.deepStrictEqual(names('/** Reads. */\nconst read = () => 1;\nKit.table = Object.freeze({ read });'), ['Kit.table.read()']);
  // What is copied from anything but an object literal is not in the text, and a call on something else is not the kit's.
  assert.deepStrictEqual(names('const extras = {};\nObject.assign(Kit.net, extras);\nObject.assign(other, { /** Not ours. */ stray: () => 1 });\nKit.wrapped = Object.assign(wrapper, original);'), []);
  assert.deepStrictEqual(names('Object.assign(Kit.net, isHosted ? { /** One. */ hosted: () => 1 } : {}, pick({ /** Two. */ inner: () => 2 }));'), [], 'a literal that is only part of an argument is not what is added');
});

test('importsOf reads every import of an ES module from its tokens, and lists the loads it cannot follow', () => {
  const seen = (text) => importsOf(text).imports.map((entry) => `${entry.kind} ${entry.specifier} @${entry.line}`);
  const forms = (text) => importsOf(text).opaque.map((entry) => `${entry.form} @${entry.line}`);
  // Every spelling of a static import and a re-export, however it is laid out.
  assert.deepStrictEqual(
    seen(
      [
        "import Kit from '../vendor/kit.js';",
        "import { a, b as c } from './one.js'; import './effect.js';",
        'import whole, * as everything from "./two.js";',
        'import {',
        '  spread,',
        '  over,',
        "} from './three.js';",
        "export { d } from './four.js';",
        "export * from './five.js';",
        "export * as six from './six.js';",
        "import data from './seven.json' with { type: 'json' };",
        "import { 'a name' as named, from } from './eight.js';",
        "  /* a comment first */ import late from './nine.js';",
      ].join('\n')
    ),
    [
      'static ../vendor/kit.js @1',
      'static ./one.js @2',
      'static ./effect.js @2',
      'static ./two.js @3',
      'static ./three.js @7',
      'reexport ./four.js @8',
      'reexport ./five.js @9',
      'reexport ./six.js @10',
      'static ./seven.json @11',
      'static ./eight.js @12',
      'static ./nine.js @13',
    ]
  );
  // A dynamic import with its path written out is followed, in code and in a docstring's type; the rest is not an import.
  assert.deepStrictEqual(
    seen(["const later = await import('./later.js');", "/** @typedef {import('./types.js').Shape} Shape */", 'const plain = import(`./plain.js`);', "import('./data.json', { with: { type: 'json' } });"].join('\n')),
    ['dynamic ./later.js @1', 'type ./types.js @2', 'dynamic ./plain.js @3', 'dynamic ./data.json @4']
  );
  assert.deepStrictEqual(
    seen(
      [
        "const text = \"import x from './in-a-string.js'\";",
        "// import y from './in-a-comment.js'",
        "const pattern = /import z from '.\\/in-a-regex.js'/;",
        "export const value = 'from';",
        'export { local };',
        "'./a-bare-string-after-an-export.js';",
        "tool.import('./a-method.js'); const from = './not-an-import.js';",
        "const template = `import t from './in-a-template.js'`;",
      ].join('\n')
    ),
    []
  );
  // Loads that leave no path to read are listed by form, so a caller decides which it allows.
  assert.deepStrictEqual(
    forms(
      [
        'const built = await import(folder + name);',
        'const templated = import(`./${name}.js`);',
        "const joined = import('./folder/' + name);",
        "const old = require('./old.js');",
        "import { createRequire } from 'node:module';",
        "eval('1 + 1');",
        "const made = new Function('return 1');",
        'const here = import.meta.url;',
        'import broken from;',
        'const from = 1;',
        'from',
        "'./a-string-after-the-statement-ended.js';",
      ].join('\n')
    ),
    ['computed-import @1', 'computed-import @2', 'computed-import @3', 'require @4', 'createRequire @5', 'eval @6', 'Function @7', 'import-meta @8', 'unread-import @9']
  );
  assert.deepStrictEqual(forms("object.require('x'); object.eval('y'); const text = 'require(\"z\")'; // eval('w')"), [], 'a method of that name, a string and a comment load nothing');
  assert.deepStrictEqual(seen("import broken from;\nconst from = 1;\nfrom\n'./a-string-after-the-statement-ended.js';"), [], 'an import statement ends at its semicolon');
  importsOf('const built = import(name);\nrequire(name);').opaque.forEach((entry) => assert.ok(entry.spelling && entry.fix, `${entry.form} says what was written and what to write instead`));
  assert.deepStrictEqual(importsOf(''), { imports: [], opaque: [] });
});

test('parseJsdoc reads summary, nested-brace types, optional params, returns, examples and complexity', () => {
  const parsed = parseJsdoc(`/**
   * Rolls an item.
   * second line.
   * @param {{level: number, tags: Object<string, number>}} [options={}] what to roll
   * @returns {Item} the item
   * @complexity O(n) time
   * @example
   * loot.roll({ level: 3 });
   */`);
  assert.strictEqual(parsed.summary, 'Rolls an item.\nsecond line.');
  assert.deepStrictEqual(parsed.params[0], { type: '{level: number, tags: Object<string, number>}', name: '[options={}]', description: 'what to roll' });
  assert.deepStrictEqual(parsed.returns, { type: 'Item', description: 'the item' });
  assert.strictEqual(parsed.complexity, 'O(n) time');
  assert.strictEqual(parsed.examples[0], 'loot.roll({ level: 3 });');
});

test('lint: each hard rule fires on its mistake and stays quiet on clean code', () => {
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'const speed = 4;'), '', 'control: clean code has no findings');
  assert.strictEqual(rulesBroken('games/demo.js', 'const speed = 4;'), 'header');
  assert.strictEqual(rulesBroken('kit/demo.js', HEADER + '// TODO tidy\nconst speed = 4;'), 'todo');
  assert.strictEqual(rulesBroken('kit/demo.js', HEADER + 'console.log(4);'), 'console-log');
  assert.strictEqual(rulesBroken('tools/demo.js', HEADER + 'console.log(4);'), '', 'tools print on purpose');
  assert.strictEqual(rulesBroken('kit/demo.js', HEADER + "const text = 'console.log(4) TODO';"), '', 'strings are not code');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'setTimeout(spawn, 100);'), 'raw-timer');
  assert.strictEqual(rulesBroken('kit/demo.js', HEADER + 'setTimeout(spawn, 100);'), '', 'the kit may use timers');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + "window.addEventListener('resize', fit);"), 'raw-listener');
});

test('lint: heuristic rules', () => {
  assert.strictEqual(rulesBroken('kit/demo.js', HEADER + 'Kit.grow = (value) => value + 1;'), 'jsdoc');
  assert.strictEqual(rulesBroken('kit/demo.js', HEADER + '/** Grows. @param {number} value */\nKit.grow = (value) => value + 1;'), '');
  assert.strictEqual(rulesBroken('kit/demo.js', HEADER + '/** Grows. */\nKit.grow = (value) => value + 1;'), 'jsdoc-params');
  assert.strictEqual(rulesBroken('kit/demo.js', HEADER + '/** Sums. @param {number[]} values */\nKit.sum = (values) => values.reduce((total, value) => total + value, 0);'), 'complexity');
  assert.strictEqual(rulesBroken('kit/demo.js', HEADER + '/** Sums. @param {number[]} values @complexity O(n) */\nKit.sum = (values) => values.reduce((total, value) => total + value, 0);'), '');
  const factory = HEADER + '/** Makes a bag. @returns {Object} with `add` */\nKit.bag = () => { const items = []; return { add(item) { items.push(item); }, drop() { items.pop(); } }; };';
  assert.deepStrictEqual(lintSource('kit/demo.js', factory).map((finding) => finding.message.split(',')[0]), ['Kit.bag().drop()'], 'a member named in the factory JSDoc is covered; one that is not is flagged');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'const e = 4; let x = 1; for (let i = 0; i < 3; i++) run((v) => v + e + x);'), 'short-name', 'e is flagged');
  assert.strictEqual(lintSource('games/demo.js', HEADER + 'const e = 4; let x = 1; for (let i = 0; i < 3; i++) run((v) => v);').length, 1, 'x, the loop index and the arrow parameter are allowed');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'function hit(e, { a, size: s }) { try { e(); } catch (q) { return a + s; } }'), 'short-name');
  assert.strictEqual(lintSource('games/demo.js', HEADER + 'function hit(e, { a, size: s }) { try { e(); } catch (q) { return a + s; } }').length, 4, 'e, a, s and q; `size:` is a key, not a name');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'run();\n// const old = 5;\n// stop();\n'), 'commented-code');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'run();\n// Stop when the wave ends; the boss comes next.\n'), '', 'prose is not code');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'move(0.35); turn(0.35);'), 'magic-number');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'const SPEED = 0.35; const TABLE = [0.35, 0.35]; const row = { speed: 0.35, turn: 0.35 }; move(1); turn(1);'), '', 'named, tabled and ordinary numbers pass');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'const tint = new THREE.Color(0xff0000);'), 'raw-color');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'const scratch = new THREE.Color(); const good = new THREE.Color(0xff0000).convertSRGBToLinear();'), '');
  assert.strictEqual(rulesBroken('games/demo.js', HEADER + 'Kit.register({ id: "demo" });'), 'depth-plan');
  assert.strictEqual(rulesBroken('games/demo.js', '/** Demo. Seconds: timing. Minutes: builds. Hours: unlocks. Owns it all. */\nKit.register({ id: "demo" });'), '');
  assert.strictEqual(rulesBroken('games/demo-data.js', HEADER + 'const ROWS = [];'), '', 'only the file that registers needs the depth plan');
  const counts = summarize(lintSource('games/demo.js', 'console.log(1);'), ['games/demo.js', 'games/clean.js']);
  assert.deepStrictEqual(counts.map((row) => [row.file, row.total, row.errors]), [['games/demo.js', 2, 2], ['games/clean.js', 0, 0]]);
  assert.ok(Object.keys(RULES).every((rule) => RULES[rule].fix && RULES[rule].about), 'every rule explains itself and its fix');
});

test('the scaffolded game and module pass the lint with no findings', () => {
  const context = { files: [], indexHtml: '<script src="kit/core.js"></script>\n<script src="kit/shell.js"></script>\n', skins: ['glass', 'neon'] };
  const game = scaffold.planGame('sky-garden', { ...context, skin: 'neon' });
  assert.deepStrictEqual(lintSource('games/sky-garden.js', game.writes['games/sky-garden.js']), []);
  assert.ok(game.writes['games/sky-garden.js'].includes("skin: 'neon'") && game.writes['games/sky-garden.js'].includes("name: 'Sky Garden'"));
  assert.ok(!/__[A-Z]+__/.test(Object.values(game.writes).join('')), 'no placeholder is left unfilled');
  assert.ok(game.writes['index.html'].indexOf('games/sky-garden.js') < game.writes['index.html'].indexOf('kit/shell.js'), 'the game loads before the shell');
  assert.ok(game.writes['scratch/sky-garden/PLAN.md'].includes('Tier') && JSON.parse(game.writes['scratch/sky-garden/play.json']).steps.length > 3);
  assert.throws(() => scaffold.planGame('Sky Garden', context), /lowercase/);
  assert.throws(() => scaffold.planGame('sky', { ...context, skin: 'chrome' }), /unknown skin "chrome". Skins: glass, neon/);
  assert.throws(() => scaffold.planGame('sky', { ...context, files: ['games/sky-data.js'] }), /already exists/);
  const testKit = "const a = 1;\npending.then(() => console.log('done'));\n";
  const module = scaffold.planModule('wave-field', { ...context, testKit });
  assert.deepStrictEqual(lintSource('kit/wave-field.js', module.writes['kit/wave-field.js']), []);
  assert.ok(module.writes['kit/wave-field.js'].includes('Kit.waveField = { toWholeCount }'));
  assert.ok(module.writes['tools/test-kit.js'].indexOf('wave-field: toWholeCount') < module.writes['tools/test-kit.js'].indexOf('pending.then('), 'the stub goes above the footer');
  const undone = scaffold.planRemoveModule('wave-field', { moduleSource: module.writes['kit/wave-field.js'], indexHtml: module.writes['index.html'], testKit: module.writes['tools/test-kit.js'] });
  assert.strictEqual(undone.writes['tools/test-kit.js'], testKit, 'remove restores the test file exactly');
  assert.strictEqual(undone.writes['index.html'], context.indexHtml, 'and the page');
  assert.throws(() => scaffold.planRemoveModule('wave-field', { moduleSource: 'edited', indexHtml: '', testKit }), /edited since/);
  assert.throws(() => scaffold.planRemoveGame('real', { gameSource: '/** A real game. */', indexHtml: '' }), /no longer a scaffold/);
});

test('script tags: insert in the right place, remove cleanly, report mismatches', () => {
  const page = ['kit/core.js', 'kit/ui.js', 'games/a.js', 'kit/shell.js'].map((src) => `<script src="${src}"></script>`).join('\n') + '\n';
  assert.deepStrictEqual(scriptSources(insertScriptTag(page, 'games/b.js')), ['kit/core.js', 'kit/ui.js', 'games/a.js', 'games/b.js', 'kit/shell.js']);
  assert.deepStrictEqual(scriptSources(insertScriptTag(page, 'kit/waves.js')), ['kit/core.js', 'kit/ui.js', 'kit/waves.js', 'games/a.js', 'kit/shell.js']);
  assert.strictEqual(insertScriptTag(page, 'games/a.js'), page, 'an existing tag is not duplicated');
  assert.strictEqual(removeScriptTag(insertScriptTag(page, 'games/b.js'), 'games/b.js'), page);
  assert.throws(() => insertScriptTag('<script src="kit/core.js"></script>', 'games/b.js'), /no .*kit\/shell.js/);
  assert.deepStrictEqual(compareTags(page, ['kit/core.js', 'kit/ui.js', 'kit/shell.js', 'games/c.js']), { missingFiles: ['games/a.js'], untagged: ['games/c.js'] });
  assert.ok(belongsToGame('games/cozy-data.js', 'cozy') && belongsToGame('games/cozy.js', 'cozy') && !belongsToGame('games/cozyland.js', 'cozy'));
});

test('play: steps parse from text and objects, with errors that name the fix', () => {
  assert.deepStrictEqual(parseStep('tap center x3'), { verb: 'tap', label: 'tap center x3', at: 'center', times: 3, every: 0.15 });
  assert.deepStrictEqual(parseStep('tap 0.5 0.4').at, [0.5, 0.4]);
  assert.deepStrictEqual(parseStep({ tap: [10, 20], times: 2 }).at, [10, 20]);
  assert.deepStrictEqual(parseStep('drag left 0.5,0.9 right in 0.8'), { verb: 'drag', label: 'drag left 0.5,0.9 right in 0.8', points: ['left', [0.5, 0.9], 'right'], seconds: 0.8 });
  assert.deepStrictEqual(parseStep('until state.depth >= 3 timeout 20'), { verb: 'until', label: 'until state.depth >= 3 timeout 20', test: 'state.depth >= 3', timeout: 20 });
  assert.strictEqual(parseStep('choose 1').option, 1);
  assert.strictEqual(parseStep('choose Bigger boat').option, 'Bigger boat');
  assert.strictEqual(parseStep('press Buy Pick').label, 'Buy Pick');
  assert.deepStrictEqual(parseStep('down 0.5,0.7'), { verb: 'down', label: 'down 0.5,0.7', at: [0.5, 0.7] }, 'a held press: the drag stays down across later steps');
  assert.deepStrictEqual(parseStep('move 0.4,0.9 in 0.5'), { verb: 'move', label: 'move 0.4,0.9 in 0.5', at: [0.4, 0.9], seconds: 0.5 });
  assert.strictEqual(parseStep({ move: 'left' }).at, 'left');
  assert.strictEqual(parseStep('up').verb, 'up');
  assert.deepStrictEqual(parseStep('resize 844x390'), { verb: 'resize', label: 'resize 844x390', width: 844, height: 390 });
  assert.throws(() => parseStep('resize wide'), /resize needs <width>x<height>/);
  assert.deepStrictEqual(parseStep('flick 0.7,0.9'), { verb: 'flick', label: 'flick 0.7,0.9', at: [0.7, 0.9] });
  assert.throws(() => parseStep('flick'), /flick needs a point/);
  assert.throws(() => parseStep('down'), /down needs a point/);
  assert.throws(() => parseStep('move'), /move needs a point/);
  assert.strictEqual(parseStep({ assert: 'hud.Score > 0', message: 'scored' }).message, 'scored');
  const predicate = (state) => state.lives > 0;
  assert.strictEqual(parseStep({ until: predicate }).test, predicate, 'a JS module may pass a function');
  assert.throws(() => parseStep('tpa center'), /unknown step "tpa". Did you mean "tap"\?/);
  assert.throws(() => parseStep('swipe sideways'), /direction \(left, right, up, down\)/);
  assert.throws(() => parseStep('drag left'), /at least two points/);
  assert.throws(() => parseStep('wait soon'), /number of game seconds/);
  assert.throws(() => parseScript(['tap center', 'wiat 2']), /step 2: unknown step "wiat". Did you mean "wait"/);
  assert.throws(() => parseScript([]), /needs steps/);
  assert.strictEqual(parseScript('tap center; wait 2\nshot start').steps.length, 3, 'inline text splits on ; and new lines');
  assert.deepStrictEqual(parseScript({ skin: 'neon', landscape: true, steps: ['restart'] }), { steps: [{ verb: 'restart', label: 'restart' }], skin: 'neon', landscape: true, touch: false });
  assert.deepStrictEqual(resolvePoint('center', { width: 390, height: 780 }), { x: 195, y: 390 });
  assert.deepStrictEqual(resolvePoint([100, 300], { width: 390, height: 780 }), { x: 100, y: 300 }, 'numbers above 1 are pixels');
  assert.throws(() => resolvePoint('middle', { width: 1, height: 1 }), /not a point/);
  assert.strictEqual(editDistance('tpa', 'tap'), 2);
});

test('docs: a module renders signatures, params, returns, complexity, examples, members and gaps', () => {
  const module = describeModule('demo.js', `/**
 * Kit demo: a tiny module. More detail here.
 */
(() => {
  /**
   * @typedef {Object} Bag a bag of things
   * @property {number} size how many
   */
  /**
   * Makes a bag.
   * @param {number} [size=3] capacity
   * @returns {Bag} the bag
   * @complexity O(1)
   * @example Kit.bag(4)
   */
  Kit.bag = (size = 3) => ({ /** Empties it. */ clear() {} });
  Kit.loose = () => 1;
})();`);
  const markdown = renderApi([module]);
  ['# Kit API reference', '- [demo.js](#demojs) (2) - Kit demo: a tiny module.', '### `Kit.bag(size = 3)`', '- `[size=3]` *number* - capacity', '**Returns** *Bag* the bag', '**Complexity** O(1)', '```js\nKit.bag(4)\n```', '#### `Kit.bag().clear()`', 'Empties it.', '### `Kit.loose()`', '_Undocumented', '- **Bag** - a bag of things', '  - `size` *number* - how many'].forEach(
    (expected) => assert.ok(markdown.includes(expected), `the reference should contain: ${expected}`)
  );
});

test('simulate: policies differ, time advances, and the analysis flags dead stretches, exhaustion and runaway growth', () => {
  // A toy economy: each play earns `income`; two things to buy, the dear one doubles income.
  const toy = (prices) => ({
    createState: () => ({ coins: 0, income: 1, owned: [] }),
    actions: (state) => [{ id: 'play', kind: 'play' }, ...Object.keys(prices).filter((id) => !state.owned.includes(id)).map((id) => ({ id, kind: 'buy', cost: prices[id], affordable: state.coins >= prices[id] }))],
    apply(state, action) {
      if (action.kind === 'play') return { seconds: 60, state: { ...state, coins: state.coins + state.income } };
      return { seconds: 0, state: { coins: state.coins - prices[action.id], income: action.id === 'engine' ? state.income * 2 : state.income, owned: [...state.owned, action.id] } };
    },
    summary: (state) => ({ currency: state.coins, owned: state.owned.length, remaining: Object.keys(prices).length - state.owned.length }),
  });
  const prices = { hat: 5, engine: 20 };
  const greedy = simulate(toy(prices), POLICIES.greedy, { seconds: 3600 });
  const saver = simulate(toy(prices), POLICIES.saver, { seconds: 3600 });
  assert.deepStrictEqual(greedy.acquisitions.map((bought) => [bought.id, bought.time]), [['hat', 300], ['engine', 1500]], 'greedy buys the hat as soon as it can');
  assert.deepStrictEqual(saver.acquisitions.map((bought) => [bought.id, bought.time]), [['engine', 1200], ['hat', 1380]], 'the saver waits for the engine first');
  assert.strictEqual(greedy.seconds, 3600);
  assert.ok(greedy.samples.length > 10 && greedy.samples[0].currency === 0);
  const analysis = analyze(greedy, { deadMinutes: 10 });
  assert.strictEqual(analysis.exhaustedAt, 1500);
  assert.ok(analysis.warnings.some((warning) => warning.startsWith('dead stretch: nothing new from 0:05:00 to 0:25:00')), analysis.warnings.join(' | '));
  assert.ok(analysis.warnings.some((warning) => warning.startsWith('out of new things at 0:25:00')));
  assert.ok(analysis.warnings.some((warning) => warning.startsWith('currency keeps growing')));
  assert.deepStrictEqual(analyze(simulate(toy({ hat: 5, engine: 20, moon: 80 }), POLICIES.greedy, { seconds: 3600 }), { deadMinutes: 45 }).warnings, [], 'control: a paced economy raises nothing');
  const runaway = analyze(simulate(toy({ hat: 1, moon: 1e9 }), POLICIES.greedy, { seconds: 36000 }), { deadMinutes: 1e6, runawayFactor: 0.0000001 });
  assert.ok(runaway.warnings.some((warning) => warning.startsWith('runaway growth')));
  assert.throws(() => simulate(toy(prices), () => ({ id: 'engine', kind: 'buy', affordable: false }), { seconds: 60 }), /not affordable/);
  assert.throws(() => simulate({ ...toy(prices), apply: () => ({}) }, POLICIES.greedy, { seconds: 60 }), /must return \{ seconds \}/);
  const first = seededRandom(5), second = seededRandom(5);
  assert.strictEqual(first(), second(), 'the same seed gives the same run');
  assert.strictEqual(formatClock(3725), '1:02:05');
});

test('check: the browser tests of a screen are a row that their exit code decides', () => {
  const tests = [{ script: 'test-thing.js', screen: 'thing', timeoutMs: 1000 }];
  const installed = () => true;
  const ran = [];
  const passing = (script, args, timeout) => {
    ran.push([script, args, timeout]);
    return { status: 0, output: '  ok   it opens\n  ok   it draws\nthing tests passed\n' };
  };
  const failing = () => ({ status: 1, output: '  ok   it opens\n  FAIL it draws (saw: 3)\n  FAIL it closes\nTHING TESTS FAILED: 2\n' });
  const crashing = () => ({ status: null, output: 'Error: browser gone\n' });
  // Given a test that passes, its row passes and says how many checks ran.
  assert.deepStrictEqual(pageTestRows([], { isInstalled: installed, run: passing, tests }), [{ name: 'page tests (test-thing.js)', status: 'PASS', detail: '2 checks: thing tests passed' }]);
  assert.deepStrictEqual(ran, [['test-thing.js', [], 1000]], 'it is run once, with its own time allowance');
  // Given one that fails, the row fails and names the first check that failed; a crash with no verdict fails too.
  assert.deepStrictEqual(pageTestRows([], { isInstalled: installed, run: failing, tests }), [{ name: 'page tests (test-thing.js)', status: 'FAIL', detail: 'FAIL it draws (saw: 3)' }]);
  assert.deepStrictEqual(pageTestRows([], { isInstalled: installed, run: crashing, tests })[0], { name: 'page tests (test-thing.js)', status: 'FAIL', detail: 'no verdict (exit null): Error: browser gone' });
  // A check scoped to other screens leaves it out; one that names its screen runs it.
  assert.deepStrictEqual(pageTestRows(['miner'], { isInstalled: installed, run: passing, tests }), []);
  assert.strictEqual(pageTestRows(['thing'], { isInstalled: installed, run: passing, tests }).length, 1);
  // Without the browser it has not passed: a failure, or a SKIP that says NOT VERIFIED when accepted by name.
  assert.strictEqual(pageTestRows([], { isInstalled: () => false, run: passing, tests })[0].status, 'FAIL');
  assert.match(pageTestRows([], { allowMissing: ['playwright'], isInstalled: () => false, run: passing, tests })[0].detail, /NOT VERIFIED/);
  assert.ok(PAGE_TESTS.some((row) => row.script === 'test-board.js' && row.screen === 'board'), 'the board is held by the gate');
  // The components' browser tests are a row of their own: a broken component fails the check (exit 1), and the gallery names its screen.
  // Desktop first: the components are checked at the phone's size and again at the wide one, each a row of its own.
  const uiRows = pageTestRows(['gallery'], { isInstalled: installed, run: failing });
  assert.deepStrictEqual(uiRows.map((row) => [row.name, row.status]), [['page tests (test-ui.js)', 'FAIL'], ['page tests (test-ui.js --landscape)', 'FAIL']], 'test-ui.js exiting 1 fails its row, at either size');
  assert.strictEqual(uiRows[0].detail, 'FAIL it draws (saw: 3)', 'the row names the first failed check');
  ran.length = 0;
  assert.deepStrictEqual(pageTestRows(['gallery'], { isInstalled: installed, run: passing }).map((row) => row.status), ['PASS', 'PASS']);
  assert.deepStrictEqual(ran.map(([script, args]) => [script, args]), [['test-ui.js', []], ['test-ui.js', ['--landscape']]], 'the wide row hands the script its flag');
  assert.strictEqual(pageTestRows(['gallery'], { isInstalled: () => false, run: passing })[0].status, 'FAIL', 'without the browser the components are not verified');
});

test('check: a tool that is not installed fails its row unless the caller accepted it by name', () => {
  const nothingAccepted = [];
  const noBiome = '/nonexistent/biome';
  const noTypes = () => ({ isInstalled: false, errors: [], counts: {}, worse: [], better: [] });
  const noPlaywright = () => false;
  const rowsWithEverythingMissing = (allowMissing) => [
    ...biomeRows(() => true, { allowMissing, biomePath: noBiome }),
    ...typeRows(() => true, { allowMissing, typecheck: noTypes }),
    ...smokeRows([], 1, { allowMissing, isInstalled: noPlaywright }),
  ];
  // Given no tool at all and nothing accepted, every row fails, so the check cannot print CHECK OK.
  const unaccepted = rowsWithEverythingMissing(nothingAccepted);
  assert.deepStrictEqual(unaccepted.map((row) => row.status), ['FAIL', 'FAIL', 'FAIL']);
  assert.ok(unaccepted.every((row) => /--allow-missing/.test(row.detail)), 'the failure names the flag that accepts it');
  // Accepting a tool by name turns only that tool's row into a SKIP that says it is not verified.
  const biomeAccepted = rowsWithEverythingMissing(['biome']);
  assert.deepStrictEqual(biomeAccepted.map((row) => row.status), ['SKIP', 'FAIL', 'FAIL']);
  assert.match(biomeAccepted[0].detail, /NOT VERIFIED/);
  assert.deepStrictEqual(rowsWithEverythingMissing(Object.keys(EXTERNAL_TOOLS)).map((row) => row.status), ['SKIP', 'SKIP', 'SKIP']);
  assert.strictEqual(missingToolRow('types', 'types', []).status, 'FAIL');
  // A misspelt name is refused with the valid ones, instead of silently accepting nothing or everything.
  assert.deepStrictEqual(parseAllowMissing('biome, playwright'), ['biome', 'playwright']);
  assert.deepStrictEqual(parseAllowMissing(undefined), []);
  assert.throws(() => parseAllowMissing('biom'), /biom.*fix: name any of biome, types, playwright/);
});

test('check: tool outputs parse into rows; scope separates my failures from other files', () => {
  const smoke = parseSmokeOutput(['menu: games registered = [miner, runner]', 'menu: finger drag moved the list 80px', 'miner: ~22 fps (software GL) | hud: DEPTH 3', '  PROBE [miner] {"frames":30,"frameMs":[40,60,90],"calls":120,"triangles":5000,"meshes":80}', '  WARN [miner] miner: 4 stats in the top row', '  ERROR [runner] pageerror: boom', 'FAILED with 1 error(s)'].join('\n'));
  assert.strictEqual(smoke.miner.probe.calls, 120);
  assert.deepStrictEqual(smoke.miner.warnings, ['miner: 4 stats in the top row']);
  assert.deepStrictEqual(smoke.runner.errors, ['pageerror: boom']);
  assert.strictEqual(smoke.menu.summary, 'games registered = [miner, runner] | finger drag moved the list 80px', 'a second menu line does not hide the registered list');
  assert.deepStrictEqual(checkBudgets({ calls: 10, triangles: 10, meshes: 10 }), []);
  assert.ok(checkBudgets({ calls: BUDGETS.calls.limit + 1, triangles: 10, meshes: 10 })[0].startsWith(`${BUDGETS.calls.limit + 1} draw calls (budget ${BUDGETS.calls.limit})`));
  // A screen with limits of its own is held to them; the same probe passes for any other screen.
  const maker = { calls: 19, triangles: 147920, meshes: 1 };
  assert.deepStrictEqual(checkBudgets(maker, 'miner'), []);
  assert.strictEqual(checkBudgets(maker, 'creator').length, 2);
  assert.ok(checkBudgets(maker, 'creator')[0].includes(`(budget ${SCREEN_BUDGETS.creator.calls})`));
  assert.deepStrictEqual(checkBudgets({ calls: 3, triangles: 39638, meshes: 1 }, 'creator'), []);
  assert.deepStrictEqual(checkSculptBudgets('low', { triangles: SCULPT_BUDGETS.low.triangles, meshes: 1, bytes: 1 }), []);
  assert.deepStrictEqual(checkSculptBudgets('low', { triangles: 9710, meshes: 8, bytes: 337570 }).map((message) => message.split(' ').slice(0, 3).join(' ')), ['low: 9710 triangles', 'low: 8 skinned', 'low: 337570 bytes']);
  const rows = scopedRows('lint', [{ file: 'games/miner.js', text: 'mine' }, { file: 'kit/ui.js', text: 'theirs' }], (file) => file.startsWith('games/miner'), 'clean');
  assert.deepStrictEqual(rows.map((row) => [row.name, row.status]), [['lint', 'FAIL'], ['lint (other files)', 'WARN']]);
  assert.deepStrictEqual(scopedRows('lint', [], () => true, 'clean'), [{ name: 'lint', status: 'PASS', detail: 'clean' }]);
  assert.ok(renderTable(rows).split('\n').length === 4 && renderTable(rows).includes('FAIL'));
  const tsc = parseTscOutput("kit/core.js(198,55): error TS2339: Property 'weight' does not exist.\nnoise\ngames/a.js(1,1): error TS1003: Identifier expected.\nkit/core.js(2,1): error TS1: x");
  assert.deepStrictEqual(countByFile(tsc), { 'kit/core.js': 2, 'games/a.js': 1 });
  assert.deepStrictEqual(compareWithBaseline({ 'kit/core.js': 2, 'games/new.js': 1, 'kit/ui.js': 1 }, { 'kit/core.js': 2, 'kit/ui.js': 4 }), { worse: [{ file: 'games/new.js', now: 1, allowed: 0 }], better: [{ file: 'kit/ui.js', now: 1, allowed: 4 }] });
  const biome = parseBiomeOutput(`::error title=lint/correctness/noUndeclaredVariables,file=${process.cwd()}/kit/model.js,line=474,endLine=474,col=53,endColumn=58::The slots variable is undeclared.`);
  assert.strictEqual(biome[0].rule, 'lint/correctness/noUndeclaredVariables');
  assert.strictEqual(biome[0].line, 474);
});

test('metrics: reuse ratio, ledger rows and token totals per tier', () => {
  const ratio = reuseRatio("// comment only\nKit.fsm({});\nmake.box(1, 1, 1);\nconst wide = ctx.size.w;\nlocal.make.box();\n");
  assert.deepStrictEqual(ratio, { lines: 4, kitCalls: 2, per100Lines: 50 }, 'a property read and a method on another object are not kit calls');
  const ledger = '# Metrics\n\n## Ledger\n\n| # | Work | Kind | Model | Tokens |\n|---|---|---|---|---|\n| 1 | A | draft | sonnet | 120k |\n| 2 | B | rework | fable | 1.5M |\n\n## Next\n';
  const added = appendLedgerRow(ledger, { work: 'C | D', kind: 'piece', model: 'sonnet', tokens: '30k', minutes: '5', load: 'idle', bar: 'standard', rework: '0', notes: 'n' });
  assert.ok(added.includes('| 2 | B | rework | fable | 1.5M |\n| 3 | C / D | piece | sonnet | 30k | 5 | idle | standard | 0 | n |\n\n## Next'), 'the row is numbered and lands at the end of the table');
  assert.deepStrictEqual(tokensByTier(added), [{ model: 'fable', rows: 1, tokens: 1500000 }, { model: 'sonnet', rows: 2, tokens: 150000 }]);
  assert.strictEqual(tokensByTier(ledger.replace('| fable |', '| Fable (no leaves) |'))[0].model, 'fable', 'a note after the tier does not make a new tier');
  assert.throws(() => appendLedgerRow('# nothing', {}), /no "## Ledger"/);
});

test('safe replace: installs when unchanged, carries a plain append over, refuses anything else', () => {
  const { mergeTail, planReplace } = require('./dev/safewrite');
  const snapshot = '(() => {\n  const a = 1;\n})();\n';
  const rewrite = '(() => {\n  const alpha = 1;\n})();\n';
  const appended = '(() => {\n  const a = 1;\n  Kit.extra = 2;\n})();\n';
  assert.deepStrictEqual(planReplace({ snapshot, current: snapshot, replacement: rewrite }), { action: 'install', text: rewrite });
  assert.deepStrictEqual(planReplace({ snapshot, current: appended, replacement: rewrite }), { action: 'merge', text: '(() => {\n  const alpha = 1;\n  Kit.extra = 2;\n})();\n' });
  assert.strictEqual(mergeTail(snapshot, '(() => {\n  const a = 2;\n})();\n', rewrite), null, 'an edit inside the file is not a plain append');
  assert.match(planReplace({ snapshot, current: '(() => {\n  const a = 2;\n})();\n', replacement: rewrite }).reason, /merge by hand/);
  assert.match(planReplace({ snapshot, current: snapshot, replacement: '(() => {' }).reason, /does not parse/);
  assert.match(planReplace({ snapshot: null, current: snapshot, replacement: rewrite }).reason, /no snapshot/);
});

test('bench verdicts and argument parsing', () => {
  assert.strictEqual(judge(1, undefined).verdict, 'new');
  assert.strictEqual(judge(0.9, 1).verdict, 'ok');
  assert.strictEqual(judge(0.4, 1).verdict, 'SLOWER');
  assert.strictEqual(judge(3, 1).verdict, 'faster');
  assert.deepStrictEqual(parseArgs(['miner', '--secs', '4', '--landscape', 'x']), { positionals: ['miner', 'x'], flags: { secs: '4', landscape: true } });
});

test('play --dpr reads a device pixel ratio and names what it rejects', () => {
  assert.strictEqual(parseDensity('2'), 2);
  assert.strictEqual(parseDensity(3), 3);
  assert.throws(() => parseDensity('1.5'), /not a device pixel ratio/);
  assert.throws(() => parseDensity('8'), /one of 1, 2, 3/);
});
test('play --size reads <width>x<height> and names what it rejects', () => {
  assert.deepStrictEqual(parseSize('1200x900'), { width: 1200, height: 900 });
  assert.deepStrictEqual(parseSize(' 390x780 '), { width: 390, height: 780 });
  assert.throws(() => parseSize('1200'), /not a viewport size/);
  assert.throws(() => parseSize('1200x'), /not a viewport size/);
  assert.throws(() => parseSize('50x900'), /from 100 to 2400/, 'too small to hold the page');
  assert.throws(() => parseSize('1200x9000'), /from 100 to 2400/, 'software GL would take seconds per frame');
});

/** A kit small enough to read at a glance: `coin` and `purse` each rest on `core`, and neither uses the other. */
const FIXTURE_KIT = {
  'layers.json': JSON.stringify([
    { id: 'primitives', says: 'the kit object', needsBrowser: false },
    { id: 'models', says: 'plain data', needsBrowser: false },
  ]),
  'core.js': '// The kit object.\n// @layer primitives\n(() => {\n  const Kit = (window.Kit = { games: [] });\n  Kit.flip = () => 1;\n})();\n',
  'coin.js': '// A coin.\n// @layer models\n// @needs core\n(() => {\n  Kit.coin = { toss: () => Kit.flip() };\n})();\n',
  'purse.js': '// A purse.\n// @layer models\n// @needs core\n(() => {\n  Kit.purse = { holds: () => Kit.flip() };\n})();\n',
};
const DEV_TOOL = path.join(__dirname, 'dev.js');

/**
 * Runs one of the kit-graph commands against a kit written to a throwaway folder, never the working tree (which
 * other work may have left red).
 * @param {string} command  `modules`, `order` or `bundle`
 * @param {string[]} args   what would follow the command on the command line
 * @param {Object<string, string>} [files]  the kit folder's files by name
 * @returns {{code: number, printed: string[]}} what the command returned (its exit code) and each line it printed
 */
const runOnFixtureKit = (command, args, files = FIXTURE_KIT) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-dev-'));
  Object.entries(files).forEach(([name, text]) => fs.writeFileSync(path.join(directory, name), text));
  const modules = require('./dev/modules');
  const readWorkingTree = modules.readKit;
  const print = console.log;
  const printed = [];
  // The commands read the kit through `modules.readKit()` and print with console.log: both are borrowed for one call.
  modules.readKit = () => readWorkingTree(directory);
  console.log = (line) => printed.push(line);
  try {
    return { code: COMMANDS[command].run(parseArgs(args)), printed };
  } finally {
    console.log = print;
    modules.readKit = readWorkingTree;
    fs.rmSync(directory, { recursive: true, force: true });
  }
};
/** The fixture with one statement added to the coin file. */
const fixtureWithCoinRunning = (statement) => ({ ...FIXTURE_KIT, 'coin.js': FIXTURE_KIT['coin.js'].replace('  Kit.coin =', `  ${statement}\n  Kit.coin =`) });

test('dev modules: exit code 0 for a clean graph, 1 with each finding printed, an undeclared file among them', () => {
  assert.deepStrictEqual(runOnFixtureKit('modules', []), { code: 0, printed: ['modules: OK (3 of 3 files declared)'] });
  const undeclared = runOnFixtureKit('modules', [], fixtureWithCoinRunning('const spends = () => Kit.purse.holds();'));
  assert.strictEqual(undeclared.code, 1);
  assert.match(undeclared.printed[0], /^ {2}UNDECLARED-USE {2}kit\/coin\.js refers to Kit\.purse\.holds, defined in kit\/purse\.js, without declaring it: add "purse" to @needs/);
  assert.strictEqual(undeclared.printed[1], 'modules: 1 finding(s) (3 of 3 files declared)');
  // A file the check knows nothing about fails the command: the file is named, and so is the fix.
  const stray = runOnFixtureKit('modules', [], { ...FIXTURE_KIT, 'stray.js': '// A stray file.\n(() => {\n  Kit.stray = {};\n})();\n' });
  assert.strictEqual(stray.code, 1);
  assert.match(stray.printed[0], /^ {2}UNDECLARED {6}kit\/stray\.js has no declaration, so the check knows nothing about it: add "@layer <layer>" \(one of primitives, models\) and "@needs <the kit files it uses>" to its opening comment$/);
  assert.strictEqual(stray.printed[1], 'modules: 1 finding(s) (3 of 4 files declared)');
  const indirect = runOnFixtureKit('modules', [], fixtureWithCoinRunning("const spends = () => Kit['purse'].holds();"));
  assert.strictEqual(indirect.code, 1);
  assert.match(indirect.printed[0], /^ {2}INDIRECT-USE {4}kit\/coin\.js reaches the kit at kit\/coin\.js:5 by computed access \(Kit\[\.\.\.\]\), which the check cannot follow to a name: write Kit\.name$/);
});

test('dev order: prints a selection lowest first; exit code 0; says how to name a selection', () => {
  assert.deepStrictEqual(runOnFixtureKit('order', ['coin']), { code: 0, printed: ['core', 'coin'] });
  assert.deepStrictEqual(runOnFixtureKit('order', ['purse', 'coin']).printed, ['core', 'purse', 'coin'], 'what is shared is listed once');
  assert.throws(() => runOnFixtureKit('order', []), /name at least one kit file \(a path under kit\/ without "\.js"\), e\.g\. node tools\/dev\.js order dice sight/);
  assert.throws(() => runOnFixtureKit('order', ['wallet']), /there is no kit file "wallet"/);
});

test('dev bundle: writes the selection and nothing else; exit code 0; refuses without --out', () => {
  const outFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-dev-out-'));
  const outFile = path.join(outFolder, 'nested', 'kit.js');
  try {
    const { code, printed } = runOnFixtureKit('bundle', ['coin', '--out', outFile]);
    const script = fs.readFileSync(outFile, 'utf8');
    assert.strictEqual(code, 0);
    assert.match(printed[0], /^bundle: .*kit\.js \(\d+\.\d kB\) holds core, coin$/);
    assert.ok(script.includes('// ---- kit/coin.js') && script.includes('export default Kit;'), 'the selection, as an ES module');
    assert.ok(!script.includes('kit/purse.js'), 'a file outside the selection is left out');
    assert.throws(() => runOnFixtureKit('bundle', ['coin']), /say where to write the script: add --out <file>, e\.g\. node tools\/dev\.js bundle coin --out web\/kit\.js/);
    assert.throws(() => runOnFixtureKit('bundle', ['coin', '--out']), /add --out <file>/, '--out with no file is still missing');
    assert.throws(() => runOnFixtureKit('bundle', ['--out', outFile]), /name at least one kit file/);
    // --types writes the declarations beside the script. TypeScript is development tooling: borrowed with
    // CLIKIT_TYPESCRIPT when it is not installed here, and when there is none the refusal names the fix.
    const typesFile = path.join(outFolder, 'nested', 'kit.d.ts');
    let hasTypescript = true;
    try {
      require(process.env.CLIKIT_TYPESCRIPT || 'typescript');
    } catch {
      hasTypescript = false;
    }
    if (hasTypescript) {
      const typed = runOnFixtureKit('bundle', ['coin', '--out', outFile, '--types']);
      assert.strictEqual(typed.code, 0);
      assert.match(typed.printed[1], /^bundle: .*kit\.d\.ts \(\d+\.\d kB\) declares core, coin$/);
      assert.match(fs.readFileSync(typesFile, 'utf8'), /export declare const Kit: \{[\s\S]*"coin"/, 'the declarations name what the selection holds');
    } else {
      assert.throws(() => runOnFixtureKit('bundle', ['coin', '--out', outFile, '--types']), /--types needs the typescript package: run `npm install` in the project root, or set CLIKIT_TYPESCRIPT/);
      assert.ok(!fs.existsSync(typesFile), 'nothing is written when the declarations cannot be made');
    }
    assert.throws(() => runOnFixtureKit('bundle', ['coin', '--out', path.join(outFolder, 'kit.mjs'), '--types']), /--types writes <name>\.d\.ts beside <name>\.js: give --out a file ending in \.js/);
  } finally {
    fs.rmSync(outFolder, { recursive: true, force: true });
  }
});

test('dev on the command line: a refusal is exit code 1 with the fix on stderr; a result is exit code 0', () => {
  const runDev = (...args) => spawnSync(process.execPath, [DEV_TOOL, ...args], { encoding: 'utf8' });
  // These two are refused before the kit is read, and the third reads only core, so the state of the working tree does not decide them.
  const withoutOut = runDev('bundle', 'dice');
  assert.strictEqual(withoutOut.status, 1);
  assert.match(withoutOut.stderr, /^dev bundle: say where to write the script: add --out <file>/);
  const withoutNames = runDev('order');
  assert.strictEqual(withoutNames.status, 1);
  assert.match(withoutNames.stderr, /^dev order: name at least one kit file/);
  const rootAlone = runDev('order', 'core');
  assert.deepStrictEqual([rootAlone.status, rootAlone.stdout], [0, 'core\n']);
});

/**
 * The fixture with a table of two libraries (`mint` loads after `press`) and a `coin` that reads `mint` off the
 * page and says so in its opening comment.
 */
const FIXTURE_WITH_LIBRARIES = {
  ...FIXTURE_KIT,
  'libraries.json': JSON.stringify([
    { global: 'mint', file: 'vendor/mint.js', needs: ['press'] },
    { global: 'press', file: 'vendor/press.js' },
  ]),
  'coin.js': '// A coin.\n// @layer models\n// @needs core\n// @libraries mint\n(() => {\n  Kit.coin = { toss: () => Kit.flip(), strike: () => window.mint.strike() };\n})();\n',
};

test('dev libraries: prints the scripts a page loads before a selection, lowest first; exit code 0; says how to name a selection', () => {
  assert.deepStrictEqual(runOnFixtureKit('libraries', ['coin'], FIXTURE_WITH_LIBRARIES), { code: 0, printed: ['vendor/press.js', 'vendor/mint.js'] });
  assert.deepStrictEqual(runOnFixtureKit('libraries', ['purse', 'coin'], FIXTURE_WITH_LIBRARIES).printed, ['vendor/press.js', 'vendor/mint.js'], 'a file that reads none adds none');
  // A selection that reads none prints no path, so a pipe gets nothing; the reason goes to stderr, borrowed here for one call.
  const warn = console.error;
  const notes = [];
  console.error = (line) => notes.push(line);
  try {
    assert.deepStrictEqual(runOnFixtureKit('libraries', ['purse'], FIXTURE_WITH_LIBRARIES), { code: 0, printed: [] });
  } finally {
    console.error = warn;
  }
  assert.deepStrictEqual(notes, ['libraries: purse reads no third-party library off the page, so a page loads none before it']);
  assert.throws(() => runOnFixtureKit('libraries', [], FIXTURE_WITH_LIBRARIES), /name at least one kit file \(a path under kit\/ without "\.js"\), e\.g\. node tools\/dev\.js libraries dice sight/);
  assert.throws(() => runOnFixtureKit('libraries', ['wallet'], FIXTURE_WITH_LIBRARIES), /there is no kit file "wallet"/);
});

test('dev modules: a library read and not declared, and a table that names no script, are findings; exit code 1', () => {
  assert.deepStrictEqual(runOnFixtureKit('modules', [], FIXTURE_WITH_LIBRARIES), { code: 0, printed: ['modules: OK (3 of 3 files declared)'] }, 'accept arm: declared as read');
  const undeclared = runOnFixtureKit('modules', [], { ...FIXTURE_WITH_LIBRARIES, 'coin.js': FIXTURE_WITH_LIBRARIES['coin.js'].replace('// @libraries mint\n', '') });
  assert.strictEqual(undeclared.code, 1);
  assert.deepStrictEqual(undeclared.printed, [
    '  UNDECLARED-USE  kit/coin.js reads the library "mint" off the page at kit/coin.js:5 without declaring it: add "mint" to @libraries in its opening comment (or stop reading it)',
    'modules: 1 finding(s) (3 of 3 files declared)',
  ]);
  const unlisted = runOnFixtureKit('modules', [], { ...FIXTURE_WITH_LIBRARIES, 'libraries.json': JSON.stringify([{ global: 'mint', file: 'vendor/mint.js', needs: ['press'] }]) });
  assert.strictEqual(unlisted.code, 1);
  assert.strictEqual(unlisted.printed[0], '  UNKNOWN-NEED    (libraries) kit/libraries.json: "mint" needs "press", and no row defines that global: correct the name, or add the row');
});

test('dev libraries on the command line: a refusal is exit code 1 with the fix on stderr; a selection that reads none is exit code 0 with nothing on stdout', () => {
  const runDev = (...args) => spawnSync(process.execPath, [DEV_TOOL, ...args], { encoding: 'utf8' });
  const withoutNames = runDev('libraries');
  assert.strictEqual(withoutNames.status, 1);
  assert.match(withoutNames.stderr, /^dev libraries: name at least one kit file/);
  // Reads only core, so the state of the working tree does not decide it.
  const rootAlone = runDev('libraries', 'core');
  assert.deepStrictEqual([rootAlone.status, rootAlone.stdout], [0, '']);
  assert.match(rootAlone.stderr, /^libraries: core reads no third-party library off the page/);
});

/** The fixture kit with one need between its files (`coin` rests on `purse`) and a shell, so a page of it has an order that matters. */
const PAGE_KIT = {
  ...FIXTURE_KIT,
  'coin.js': FIXTURE_KIT['coin.js'].replace('@needs core', '@needs core purse'),
  'shell.js': '// The shell.\n// @layer models\n// @needs core\n(() => {\n  Kit.menu = () => Kit.games.length;\n})();\n',
};
/** What `readKit` would say of PAGE_KIT, as far as the page checks read it: each file's needs. */
const PAGE_KIT_NEEDS = { core: { needs: [] }, purse: { needs: ['core'] }, coin: { needs: ['core', 'purse'] }, shell: { needs: ['core'] } };
/** A sound page of PAGE_KIT: every file after what it needs, the game before the shell. */
const SOUND_SOURCES = ['kit/core.js', 'kit/purse.js', 'kit/coin.js', 'games/toss.js', 'kit/shell.js'];
/** The same files with `coin` ahead of the `purse` it needs. */
const COIN_FIRST_SOURCES = ['kit/core.js', 'kit/coin.js', 'kit/purse.js', 'games/toss.js', 'kit/shell.js'];
/** The page with no tag at all for `purse`. */
const PURSE_UNLOADED_SOURCES = ['kit/core.js', 'kit/coin.js', 'games/toss.js', 'kit/shell.js'];
/** `purse` on the far side of a game from the `coin` that needs it: no reorder among neighbouring kit tags can mend it. */
const PURSE_PAST_GAME_SOURCES = ['kit/core.js', 'kit/coin.js', 'games/toss.js', 'kit/purse.js', 'kit/shell.js'];
/** The load-order block that restates SOUND_SOURCES. */
const SOUND_BLOCK = 'core  purse  coin\ngames/*.js\nshell\n';

/** A page that loads the given scripts in order, between a library tag and markup that the `tags` command must leave alone. */
const pageLoading = (sources) => ['<!doctype html>', '<body>', '<main id="stage"></main>', '<script src="https://cdn.example/three.min.js"></script>', ...sources.map(tagFor), '</body>', ''].join('\n');
/** A kit README whose load-order block holds the given lines, with prose and another fenced block around it. */
const readmeListing = (block) => `# The kit\n\nA map.\n\n## Script load order\n\nThe page loads:\n\n\`\`\`\n${block}\`\`\`\n\nMore prose.\n\n## What a game gets\n\n\`\`\`js\nKit.coin.toss();\n\`\`\`\n`;

test('page order: a sound page has no faults; a file ahead of, or without, a file it needs is named with that file', () => {
  assert.deepStrictEqual(orderFaults(SOUND_SOURCES, PAGE_KIT_NEEDS), [], 'accept arm: every need is loaded first');
  const ahead = orderFaults(COIN_FIRST_SOURCES, PAGE_KIT_NEEDS);
  assert.deepStrictEqual(ahead, [{ file: 'kit/coin.js', need: 'kit/purse.js', isLoaded: true }]);
  assert.strictEqual(describeOrderFault(ahead[0]), 'index.html loads kit/coin.js before kit/purse.js, which it needs');
  const without = orderFaults(PURSE_UNLOADED_SOURCES, PAGE_KIT_NEEDS);
  assert.deepStrictEqual(without, [{ file: 'kit/coin.js', need: 'kit/purse.js', isLoaded: false }]);
  assert.strictEqual(describeOrderFault(without[0]), 'index.html loads kit/coin.js without kit/purse.js, which it needs');
  assert.deepStrictEqual(orderFaults(['kit/ghost.js', ...SOUND_SOURCES], PAGE_KIT_NEEDS), [], 'a tag the kit has no file for is the missing-file check, not an order fault');
});

test('page order: kit tags are refilled where they stand, the rest of the page byte for byte; a move past a game is refused', () => {
  const repaired = ['kit/core.js', 'kit/purse.js', 'kit/coin.js', 'kit/shell.js'];
  assert.strictEqual(reorderKitTags(pageLoading(COIN_FIRST_SOURCES), repaired), pageLoading(SOUND_SOURCES), 'only the two tags change places');
  assert.strictEqual(reorderKitTags(pageLoading(SOUND_SOURCES), repaired), pageLoading(SOUND_SOURCES), 'accept arm: a sound page comes back unchanged');
  assert.throws(() => reorderKitTags(pageLoading(PURSE_PAST_GAME_SOURCES), repaired), /kit\/purse\.js would move past a games\/ tag.*Move a tag by hand so that every file loads after what it needs/);
  assert.throws(() => reorderKitTags(pageLoading(['kit/core.js', ...SOUND_SOURCES]), repaired), /index\.html loads kit\/core\.js twice: remove one of its tags/);
  assert.throws(() => reorderKitTags(pageLoading(PURSE_UNLOADED_SOURCES), repaired), /kit\/purse\.js has no tag in index\.html/);
});

test('load-order block: rendered from the page, wrapped, read from and written to its section and nowhere else', () => {
  assert.strictEqual(renderLoadOrder(pageLoading(SOUND_SOURCES)), SOUND_BLOCK, 'neighbouring kit tags share a line; each run of game tags is one games/*.js');
  assert.strictEqual(renderLoadOrder(pageLoading(['kit/ui/logic.js', 'games/a.js', 'games/b.js', 'kit/ui/menu.js'])), 'ui/logic\ngames/*.js\nui/menu\n', 'names are paths under kit/ without .js');
  const manyNames = Array.from({ length: 40 }, (_unused, index) => `module-number-${index}`);
  const wrapped = renderLoadOrder(pageLoading(manyNames.map((name) => `kit/${name}.js`))).trimEnd().split('\n');
  assert.ok(wrapped.length > 1 && wrapped.every((line) => line.length <= LOAD_ORDER_WIDTH), 'a long run wraps at the width');
  assert.deepStrictEqual(wrapped.join('  ').split('  '), manyNames, 'wrapping keeps every name, in order');
  assert.strictEqual(loadOrderBlockOf(readmeListing(SOUND_BLOCK)), SOUND_BLOCK);
  assert.strictEqual(loadOrderBlockOf(readmeListing('')), '', 'an empty block is still the block');
  assert.strictEqual(loadOrderBlockOf('# The kit\n\n## What a game gets\n\n```js\nKit.coin.toss();\n```\n'), null, 'a fenced block under another heading is not it');
  assert.strictEqual(withLoadOrderBlock(readmeListing('core  coin\n'), SOUND_BLOCK), readmeListing(SOUND_BLOCK), 'only the block changes');
  assert.strictEqual(withLoadOrderBlock(readmeListing(SOUND_BLOCK), SOUND_BLOCK), readmeListing(SOUND_BLOCK));
});

test('tags audit and repair: what is wrong with a page and its README block, and the two files put right', () => {
  const files = [...SOUND_SOURCES];
  const sound = { html: pageLoading(SOUND_SOURCES), readme: readmeListing(SOUND_BLOCK), files, kitModules: PAGE_KIT_NEEDS };
  assert.deepStrictEqual(auditTags(sound), { missingFiles: [], untagged: [], orderFaults: [], blockProblem: null }, 'accept arm: a sound page with a fresh block');
  assert.match(auditTags({ ...sound, readme: readmeListing('core  coin\n') }).blockProblem, /block under "## Script load order" in kit\/README\.md lists a different order from index\.html/);
  assert.match(auditTags({ ...sound, readme: '# The kit\n' }).blockProblem, /kit\/README\.md has no fenced block under "## Script load order"/);
  const broken = { ...sound, html: pageLoading(PURSE_UNLOADED_SOURCES), readme: readmeListing('core  coin\ngames/*.js\nshell\n') };
  assert.deepStrictEqual(auditTags(broken), { missingFiles: [], untagged: ['kit/purse.js'], orderFaults: [{ file: 'kit/coin.js', need: 'kit/purse.js', isLoaded: false }], blockProblem: null });
  const asked = [];
  const orderByNeeds = (names) => {
    asked.push(names);
    return ['core', 'purse', 'coin', 'shell'];
  };
  assert.deepStrictEqual(repairTags(broken, orderByNeeds), { html: pageLoading(SOUND_SOURCES), readme: readmeListing(SOUND_BLOCK) }, 'the tag is added, moved ahead of its user, and the block follows the page');
  assert.deepStrictEqual(asked, [['core', 'coin', 'purse', 'shell']], 'the order to repair is the kit files of the page, as the page has them once every file is tagged');
  assert.deepStrictEqual(repairTags(sound, orderByNeeds), { html: sound.html, readme: sound.readme }, 'accept arm: nothing to repair, nothing changed');
});

/** The dev tool's own code, copied into each fixture project so that the real command line runs against the fixture. */
const DEV_TOOL_PARTS = ['dev.js', 'dev'];

/**
 * Runs `node tools/dev.js <args>` in a throwaway project: a copy of the dev tool beside the files given, never the
 * working tree. `tools/dev.js` takes its project root from where it sits, so the copy sees only the fixture.
 * @param {Object<string, string>} files  the project's files by root-relative path
 * @param {string[][]} runs               the argument list of each command to run, in order
 * @returns {{results: Array<{code: number, printed: string[], errors: string}>, read: function(string): string}}
 *   what each run returned and printed, and a reader of the project's files as the last run left them
 */
const runInFixtureProject = (files, runs) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-project-'));
  try {
    DEV_TOOL_PARTS.forEach((part) => fs.cpSync(path.join(__dirname, part), path.join(directory, 'tools', part), { recursive: true }));
    Object.entries(files).forEach(([file, text]) => {
      fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
      fs.writeFileSync(path.join(directory, file), text);
    });
    const results = runs.map((args) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(directory, 'tools', 'dev.js'), ...args], { encoding: 'utf8' });
      return { code: status, printed: stdout.split('\n').filter(Boolean), errors: stderr };
    });
    const contents = Object.fromEntries(Object.keys(files).map((file) => [file, fs.readFileSync(path.join(directory, file), 'utf8')]));
    return { results, read: (file) => contents[file] };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};

/** A whole fixture project: PAGE_KIT, one game, a page that loads the given scripts and a README with the given block. */
const pageProject = (sources, block) => ({
  ...Object.fromEntries(Object.entries(PAGE_KIT).map(([name, text]) => [`kit/${name}`, text])),
  'games/toss.js': '// A game.\nKit.games.push({ id: "toss" });\n',
  'index.html': pageLoading(sources),
  'kit/README.md': readmeListing(block),
});
/** The lines a command printed that start with a label, e.g. `UNMET NEED`. */
const labelled = (printed, label) => printed.filter((line) => line.trimStart().startsWith(label));

test('dev tags: exit 0 on a sound page; exit 1 naming the file and the need it is loaded before, or without', () => {
  const sound = runInFixtureProject(pageProject(SOUND_SOURCES, SOUND_BLOCK), [['tags']]);
  assert.deepStrictEqual(sound.results[0], { code: 0, printed: ['tags: OK'], errors: '' }, 'accept arm');
  const ahead = runInFixtureProject(pageProject(COIN_FIRST_SOURCES, 'core  coin  purse\ngames/*.js\nshell\n'), [['tags']]).results[0];
  assert.strictEqual(ahead.code, 1);
  assert.deepStrictEqual(labelled(ahead.printed, 'UNMET NEED'), ['  UNMET NEED    index.html loads kit/coin.js before kit/purse.js, which it needs: load kit/purse.js first (or run with --fix)']);
  assert.strictEqual(ahead.printed[ahead.printed.length - 1], 'tags: 0 missing file(s), 0 untagged file(s), 1 unmet need(s)');
  const without = runInFixtureProject(pageProject(PURSE_UNLOADED_SOURCES, 'core  coin\ngames/*.js\nshell\n'), [['tags']]).results[0];
  assert.strictEqual(without.code, 1);
  assert.deepStrictEqual(labelled(without.printed, 'UNMET NEED'), ['  UNMET NEED    index.html loads kit/coin.js without kit/purse.js, which it needs: load kit/purse.js first (or run with --fix)']);
  assert.strictEqual(labelled(without.printed, 'NO TAG').length, 1, 'and the file with no tag is still listed');
});

test('dev tags --fix: the kit tags are reordered and nothing else in the page changes; afterwards tags is green', () => {
  const ahead = runInFixtureProject(pageProject(COIN_FIRST_SOURCES, 'core  coin  purse\ngames/*.js\nshell\n'), [['tags', '--fix'], ['tags']]);
  assert.deepStrictEqual(ahead.results.map((result) => result.code), [0, 0], 'the fix succeeds, and the check that failed before now passes');
  assert.strictEqual(ahead.read('index.html'), pageLoading(SOUND_SOURCES), 'byte-identical to the sound page: the two tags changed places and nothing else moved');
  assert.strictEqual(ahead.read('kit/README.md'), readmeListing(SOUND_BLOCK), 'the block follows the page');
  assert.ok(ahead.results[0].printed.includes('  REORDERED     kit/coin.js now loads after kit/purse.js'), ahead.results[0].printed.join(' | '));
  assert.deepStrictEqual(ahead.results[1].printed, ['tags: OK']);
  const without = runInFixtureProject(pageProject(PURSE_UNLOADED_SOURCES, 'core  coin\ngames/*.js\nshell\n'), [['tags', '--fix'], ['tags']]);
  assert.deepStrictEqual(without.results.map((result) => result.code), [0, 0]);
  assert.strictEqual(without.read('index.html'), pageLoading(SOUND_SOURCES), 'the missing tag is added ahead of the file that needs it');
  const sound = runInFixtureProject(pageProject(SOUND_SOURCES, SOUND_BLOCK), [['tags', '--fix']]);
  assert.deepStrictEqual(sound.results[0], { code: 0, printed: ['tags: OK'], errors: '' }, 'accept arm: nothing to fix');
  assert.deepStrictEqual([sound.read('index.html'), sound.read('kit/README.md')], [pageLoading(SOUND_SOURCES), readmeListing(SOUND_BLOCK)], 'and nothing rewritten');
  const pastGame = runInFixtureProject(pageProject(PURSE_PAST_GAME_SOURCES, 'core  coin\ngames/*.js\npurse  shell\n'), [['tags', '--fix']]);
  assert.strictEqual(pastGame.results[0].code, 1);
  assert.match(pastGame.results[0].errors, /^dev tags: cannot reorder index\.html: kit\/purse\.js would move past a games\/ tag/);
  assert.strictEqual(pastGame.read('index.html'), pageLoading(PURSE_PAST_GAME_SOURCES), 'a refused fix writes nothing');
});

test('dev tags: the README load-order block is red when stale, green when fresh, and --fix rewrites only the block', () => {
  const stale = runInFixtureProject(pageProject(SOUND_SOURCES, 'core  coin  purse\ngames/*.js\nshell\n'), [['tags'], ['tags', '--fix'], ['tags']]);
  assert.deepStrictEqual(stale.results.map((result) => result.code), [1, 0, 0], 'red on the stale block, fixed, then green');
  assert.deepStrictEqual(labelled(stale.results[0].printed, 'README BLOCK'), ['  README BLOCK  the block under "## Script load order" in kit/README.md lists a different order from index.html: `node tools/dev.js tags --fix` rewrites it']);
  assert.strictEqual(stale.results[0].printed[stale.results[0].printed.length - 1], 'tags: 0 missing file(s), 0 untagged file(s), 0 unmet need(s), load-order block out of step');
  assert.strictEqual(stale.read('kit/README.md'), readmeListing(SOUND_BLOCK), 'the prose and the other fenced block are untouched');
  assert.strictEqual(stale.read('index.html'), pageLoading(SOUND_SOURCES), 'the page was sound and is not rewritten');
  assert.deepStrictEqual(stale.results[2].printed, ['tags: OK']);
});

test('dev tags: a tag without a file still fails, and a file without a tag is still listed and added by --fix', () => {
  const ghost = runInFixtureProject(pageProject(['kit/ghost.js', ...SOUND_SOURCES], `ghost  ${SOUND_BLOCK}`), [['tags']]).results[0];
  assert.strictEqual(ghost.code, 1);
  assert.deepStrictEqual(labelled(ghost.printed, 'MISSING FILE'), ['  MISSING FILE  index.html loads kit/ghost.js, which does not exist: remove the tag or add the file']);
  const untagged = runInFixtureProject({ ...pageProject(SOUND_SOURCES, SOUND_BLOCK), 'games/flip.js': '// Another game.\n' }, [['tags'], ['tags', '--fix'], ['tags']]);
  assert.deepStrictEqual(untagged.results.map((result) => result.code), [0, 0, 0], 'a file nothing loads may be deliberate, so it is listed and not failed');
  assert.match(labelled(untagged.results[0].printed, 'NO TAG')[0], /games\/flip\.js is never loaded: add <script src="games\/flip\.js"><\/script> \(or run with --fix\)/);
  assert.deepStrictEqual(scriptSources(untagged.read('index.html')), ['kit/core.js', 'kit/purse.js', 'kit/coin.js', 'games/toss.js', 'games/flip.js', 'kit/shell.js'], 'a game goes last before the shell');
  assert.deepStrictEqual(untagged.results[2].printed, ['tags: OK']);
});

/** The row of a `check` table with this name: its status and detail. */
const checkRow = (printed, name) => {
  const row = printed.find((line) => line.startsWith(`${name} `));
  const [, status, detail] = /^.*? {2}(PASS|WARN|FAIL|SKIP) +(.*)$/.exec(row || '') || [];
  return { status, detail };
};

test('dev check: the script-tags row fails on a page-order fault and passes on a sound page', () => {
  const sound = runInFixtureProject(pageProject(SOUND_SOURCES, SOUND_BLOCK), [['check', '--fast']]).results[0];
  assert.strictEqual(checkRow(sound.printed, 'script tags').status, 'PASS', sound.printed.join('\n') + sound.errors);
  const ahead = runInFixtureProject(pageProject(COIN_FIRST_SOURCES, 'core  coin  purse\ngames/*.js\nshell\n'), [['check', '--fast']]).results[0];
  assert.deepStrictEqual(checkRow(ahead.printed, 'script tags'), { status: 'FAIL', detail: '1: index.html loads kit/coin.js before kit/purse.js, which it needs (node tools/dev.js tags --fix)' });
  assert.strictEqual(ahead.code, 1);
  assert.ok(ahead.printed[ahead.printed.length - 1].startsWith('CHECK FAILED:') && ahead.printed[ahead.printed.length - 1].includes('script tags'), 'the fault is among the reasons the check failed');
  const stale = runInFixtureProject(pageProject(SOUND_SOURCES, 'core  coin\n'), [['check', '--fast']]).results[0];
  assert.strictEqual(checkRow(stale.printed, 'script tags').status, 'FAIL', 'a README block out of step with the page fails the same row');
});

test('the dice odds tests run as a unit-test row of dev check and in make test', () => {
  const withOddsTests = (script) => ({ ...pageProject(SOUND_SOURCES, SOUND_BLOCK), 'tools/test-odds.js': script });
  const green = runInFixtureProject(withOddsTests("console.log('test-odds: 2 passed, 0 failed');\n"), [['check', '--fast']]).results[0];
  assert.deepStrictEqual(checkRow(green.printed, 'unit tests (test-odds.js)'), { status: 'PASS', detail: 'test-odds: 2 passed, 0 failed' });
  const red = runInFixtureProject(withOddsTests("console.log('test-odds: 1 passed, 1 failed');\nprocess.exit(1);\n"), [['check', '--fast']]).results[0];
  assert.deepStrictEqual(checkRow(red.printed, 'unit tests (test-odds.js)'), { status: 'FAIL', detail: 'test-odds: 1 passed, 1 failed' });
  // `make -n` prints the commands a target would run without running them.
  const dryRun = spawnSync('make', ['-n', 'test'], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  assert.strictEqual(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /tools\/test-kit\.js && \S+ tools\/test-dev\.js && .*tools\/test-odds\.js/, 'make test runs the odds tests after the others');
});

/** A kit graph of made-up files, in the shape `readKit` returns: each is `[needs, source]`. */
const tokenKit = (files) => ({
  modules: Object.fromEntries(Object.entries(files).map(([name, [needs, source]]) => [name, { name, source, layer: 'presentation', needs, optional: [] }])),
});
const PALETTE_FILE = [[], "const PALETTE_TOKEN_DEFAULTS = { '--ink': '#fff', '--hot': 'red' };"];
/** The findings of a made-up kit as `file:line token`. */
const tokenFindings = (files) => tokensWithoutDefault(tokenKit(files)).map((finding) => `${finding.module}:${finding.line} ${finding.token}`);

test('tokens: reads, values a file gives itself and default tables are read from strings and templates, never comments', () => {
  const facts = readTokens(
    [
      '// a comment may say var(--ignored) freely',
      "const SHAPE_TOKEN_DEFAULTS = { '--gap': '8px', plain: 1 };",
      "const SKIN = { '--paper': 'white' };",
      'css(`',
      '  .a { color: var(--ink); gap: var(--gap); width: var( --cell , 96px); --mine: 1px; height: var(--mine); }',
      '  .block--modifier:hover { color: var(--paper); }',
      '`);',
      "node.style.setProperty('--from-script', 3);",
      'const inline = html`<i style=${`--inline: ${value}`}></i>`;',
    ].join('\n'),
  );
  assert.deepStrictEqual(facts.reads.map((read) => `${read.token}@${read.line}${read.hasFallback ? '?' : ''}`), ['--ink@5', '--gap@5', '--cell@5?', '--mine@5', '--paper@6']);
  assert.deepStrictEqual(facts.given.sort(), ['--from-script', '--gap', '--inline', '--mine', '--paper'], 'a class name that holds "--" gives nothing');
  assert.deepStrictEqual(facts.defaults, { '--gap': 'SHAPE_TOKEN_DEFAULTS' }, 'only a table named ..._TOKEN_DEFAULTS holds defaults, and only its --keys');
});

test('tokens: a read is held by a fallback, by the file itself or by a table in a file it needs; anything else is a finding', () => {
  const button = (needs, css) => [needs, `css(\`${css}\`);`];
  // Accept arms: each way a read can have a value.
  assert.deepStrictEqual(tokenFindings({ palette: PALETTE_FILE, button: button(['palette'], '.b { color: var(--hot); }') }), [], 'a table in a needed file');
  assert.deepStrictEqual(tokenFindings({ palette: PALETTE_FILE, core: [['palette'], ''], button: button(['core'], '.b { color: var(--hot); }') }), [], 'a table reached through a need of a need');
  assert.deepStrictEqual(tokenFindings({ button: button([], '.b { color: var(--hot, red); }') }), [], 'a fallback where it is read');
  assert.deepStrictEqual(tokenFindings({ button: button([], '.b { --hot: red; color: var(--hot); }') }), [], 'a value the file gives itself');
  // Refusals: the same read with nothing behind it.
  assert.deepStrictEqual(tokenFindings({ button: button([], '.b {\n color: var(--hot); }') }), ['button:2 --hot'], 'no table anywhere');
  assert.deepStrictEqual(tokenFindings({ palette: PALETTE_FILE, button: button([], '.b { color: var(--hot); }') }), ['button:1 --hot'], 'a table in a file that is not needed does not count');
  assert.deepStrictEqual(tokenFindings({ palette: [[], "const PALETTE_TOKEN_DEFAULTS = { '--ink': '#fff' };"], button: button(['palette'], '.b { color: var(--hot); border-color: var(--ink); }') }), ['button:1 --hot'], 'a needed table that lacks the token');
  const [unneeded] = tokensWithoutDefault(tokenKit({ palette: PALETTE_FILE, button: button([], '.b { color: var(--hot); }') }));
  assert.match(unneeded.message, /its default is in kit\/palette\.js, which this file does not need.*Fix: add `palette` to this file's @needs/, 'the finding names the cause and the fix');
  const [unlisted] = tokensWithoutDefault(tokenKit({ button: button([], '.b { color: var(--hot); }') }));
  assert.match(unlisted.message, /no default table lists it\. Fix: add it to the TOKEN_DEFAULTS table of the layer that owns it, or read it as var\(--hot, <fallback>\)/);
});

test('tokens: every token a kit file reads has a value on a page that sets none of its own', () => {
  const kit = readKit();
  const rows = auditTokens(kit);
  // The reader really read the kit: these are reads the kit is known to make, each held the way it should be.
  const heldBy = (module, token) => [...new Set(rows.filter((row) => row.module === module && row.token === token).map((row) => `${row.heldBy}:${row.home || ''}`))].join(',');
  assert.strictEqual(heldBy('ui/button', '--hot'), 'default:theme', 'the danger button reads --hot, which the theme table lists');
  assert.strictEqual(heldBy('ui/tabs', '--accent'), 'default:theme');
  assert.strictEqual(heldBy('ui/tabs', '--ui-hit'), 'default:ui/core');
  assert.strictEqual(heldBy('views', '--view-good'), 'default:views');
  assert.strictEqual(heldBy('views', '--display'), 'default:theme');
  assert.strictEqual(heldBy('ui/collection', '--ui-card-color'), 'own:');
  assert.strictEqual(heldBy('ui/collection', '--ui-cell'), 'fallback:');
  assert.ok(summarizeTokens(rows).length > 30, 'the kit reads dozens of tokens; a reader that found few is broken');
  const findings = tokensWithoutDefault(kit);
  assert.deepStrictEqual(findings.map((finding) => `kit/${finding.module}.js:${finding.line} ${finding.message}`), [], 'node tools/dev.js tokens lists every token and where its value comes from');
});

test('declarations of the component library: every component the kit documents reaches them with its props, none typed any', () => {
  let typescript = null;
  try {
    typescript = require(process.env.CLIKIT_TYPESCRIPT || 'typescript');
  } catch {
    console.log('  SKIP component declarations: TypeScript is not installed here (npm install, or set CLIKIT_TYPESCRIPT). NOT VERIFIED here.');
    return;
  }
  const { declarations } = require('./dev/modules');
  const COMPONENTS = ['Button', 'Tabs', 'TextField', 'TextArea', 'Select', 'FileField', 'Banner', 'Disclosure', 'ScrollPane'];
  const declared = declarations(readKit(), ['ui/button', 'ui/tabs', 'ui/field', 'ui/notice', 'ui/disclosure', 'ui/scroll'], typescript);
  COMPONENTS.forEach((name) => assert.match(declared, new RegExp(`"${name}": typeof Types\\.`), `Kit.ui.${name} is declared from its docstring, not as any (a member assigned from a local name is not followed: write Object.assign(Kit.ui, { ${name} }))`));
  assert.ok(!/"(Button|Tabs)": any/.test(declared), 'control: the two that were once any are not');
});

test('the board\'s contract: every export of the modules under the board is in kit/BOARD.md once, as one a page may rely on or as the kit\'s own', () => {
  const kitFile = (name) => fs.readFileSync(path.join(__dirname, '..', 'kit', name), 'utf8');
  const contract = kitFile('BOARD.md');
  const MODULES = { boardGeometry: 'board-geometry.js', boardCamera: 'board-camera.js', boardPicture: 'board-picture.js', boardGestures: 'board-gestures.js', boardDraw: 'board-draw.js' };
  const ticked = (cell) => [...cell.matchAll(/`(\w+)`/g)].map((match) => match[1]);
  /** The two lists the contract's table holds for a module: the names in the second and the third cell of its row. */
  const listed = (name, text = contract) => {
    const heading = '### Every export, promised or not';
    assert.ok(text.includes(heading), 'kit/BOARD.md has its table of exports');
    const row = text.slice(text.indexOf(heading)).split('\n').find((line) => line.startsWith('| `Kit.' + name + '` |'));
    assert.ok(row, 'the table of exports has a row for Kit.' + name);
    const cells = row.split('|');
    return { promised: ticked(cells[2]), own: ticked(cells[3]) };
  };
  /** The names a module puts on Kit: the object its file assigns. */
  const exported = (name, source) => {
    const assigned = new RegExp('Kit\\.' + name + ' = \\{([^}]*)\\}').exec(source);
    assert.ok(assigned, 'Kit.' + name + ' is assigned as one object');
    return assigned[1].split(',').map((part) => part.trim()).filter(Boolean);
  };
  /** What is wrong between a module's exports and the two lists: nothing, when each export is in exactly one. */
  const faults = (names, lists) => ({
    unlisted: names.filter((entry) => !lists.promised.includes(entry) && !lists.own.includes(entry)),
    twice: lists.promised.filter((entry) => lists.own.includes(entry)),
    gone: [...lists.promised, ...lists.own].filter((entry) => !names.includes(entry)),
  });
  const clean = { unlisted: [], twice: [], gone: [] };
  Object.entries(MODULES).forEach(([name, file]) => {
    const names = exported(name, kitFile(file));
    assert.ok(names.length >= 9, 'control: the exports of Kit.' + name + ' were read: ' + names.length);
    assert.deepStrictEqual(faults(names, listed(name)), clean, 'every export of Kit.' + name + ' is in the table once, and the table names nothing else');
    // What the contract writes out as Kit.<module>.<name> anywhere, it promises.
    const written = [...new Set([...contract.matchAll(new RegExp('Kit\\.' + name + '\\.(\\w+)', 'g'))].map((match) => match[1]))];
    assert.deepStrictEqual(written.filter((entry) => !listed(name).promised.includes(entry)), [], 'every Kit.' + name + ' name the contract writes out is in the column a page may rely on');
  });
  // What a page is known to read is promised.
  assert.ok(listed('boardGeometry').promised.includes('PIECE_FILL') && listed('boardCamera').promised.includes('limitsOf') && listed('boardDraw').promised.includes('PROPS'), 'PIECE_FILL, limitsOf and PROPS are promised');
  // Controls: an export the table lacks, one in both columns and a name that is not exported are each a fault.
  const geometry = exported('boardGeometry', kitFile(MODULES.boardGeometry)), lists = listed('boardGeometry');
  assert.deepStrictEqual(faults([...geometry, 'newcomer'], lists).unlisted, ['newcomer'], 'control: a new export is a fault until the table names it');
  assert.deepStrictEqual(faults(geometry, { promised: lists.promised, own: [...lists.own, 'PIECE_FILL'] }).twice, ['PIECE_FILL'], 'control: a name in both columns is a fault');
  assert.deepStrictEqual(faults(geometry.filter((entry) => entry !== 'rounded'), lists).gone, ['rounded'], 'control: a name the module no longer exports is a fault');
});

test('the board\'s contract: every prop, event and layer kit/BOARD.md names is one the board reads, and it names every one the board reads; the rail\'s props too', () => {
  const kitFile = (name) => fs.readFileSync(path.join(__dirname, '..', 'kit', name), 'utf8');
  const contract = kitFile('BOARD.md'), component = kitFile('ui/board.js'), picture = kitFile('board-picture.js');
  /** The body of a block of the contract or the code that opens with `opening` and ends at the first line that is only `closing`. */
  const blockOf = (text, opening, closing) => {
    const from = text.indexOf(opening);
    assert.ok(from >= 0, `${opening} is there to be read`);
    return text.slice(from + opening.length, text.indexOf(closing, from));
  };
  const quoted = (text) => [...text.matchAll(/'([\w-]+)'/g)].map((match) => match[1]);
  const sorted = (names) => [...new Set(names)].sort();
  // What the component reads: its data props, a callback for each intent, and the two that are neither.
  const dataProps = quoted(blockOf(component, 'const DATA_PROPS = [', '];'));
  const handlers = blockOf(component, 'const INTENT_HANDLERS = {', '};');
  const intents = [...handlers.matchAll(/(\w+): '(on\w+)'/g)].map((match) => ({ type: match[1], handler: match[2] }));
  assert.ok(dataProps.length > 30 && intents.length > 10, 'control: the code was read: ' + dataProps.length + ' data props, ' + intents.length + ' intents');
  // What the contract names: the members of its BoardProps and BoardEventHandlers types, the BoardIntent types, the LayerName union.
  const members = (block) => [...block.matchAll(/^ {2}(\w+)\??[:(]/gm)].map((match) => match[1]);
  const named = members(blockOf(contract, 'type BoardProps = {', '\n} & BoardEventHandlers;'));
  const namedHandlers = members(blockOf(contract, 'type BoardEventHandlers = {', '\n};'));
  assert.deepStrictEqual(sorted(named), sorted([...dataProps, 'onReady', 'onIntent']), 'BoardProps in kit/BOARD.md and DATA_PROPS in kit/ui/board.js name the same props');
  assert.deepStrictEqual(sorted(namedHandlers), sorted(intents.map((intent) => intent.handler)), 'BoardEventHandlers and INTENT_HANDLERS name the same callbacks');
  assert.deepStrictEqual(sorted(quoted(blockOf(contract, 'type BoardIntent = { type:', '}'))), sorted(intents.map((intent) => intent.type)), 'BoardIntent and INTENT_HANDLERS name the same events');
  assert.deepStrictEqual(quoted(blockOf(contract, 'type LayerName =', ';')), quoted(blockOf(picture, 'const LAYERS = [', '];')), 'LayerName and Kit.boardPicture.LAYERS name the same layers in the same order');
  assert.deepStrictEqual(sorted(quoted(blockOf(contract, "hatch: 'none'", ';'))), sorted(Object.keys({ rising: 1, falling: 1, level: 1, upright: 1 })), 'control: a union of the contract is read whole');
  // Each data prop is read where the component says it is: a name in the list that nothing reads would be a promise kept by nobody.
  const unread = dataProps.filter((name) => !new RegExp('props\\.' + name + '\\b|plain\\.' + name + '\\b|\\b' + name + ':').test(component.replace(/const DATA_PROPS = \[[^\]]*\];/, '')));
  assert.deepStrictEqual(unread, [], 'every data prop is read somewhere in kit/ui/board.js');
  // The rail: the props its contract names are the ones the component takes apart, `class` among them.
  const rail = kitFile('ui/board-tools.js');
  const railTakes = blockOf(rail, 'const BoardTools = ({', '})').split(',').map((part) => part.trim().split(/[ :=]/)[0]);
  assert.ok(railTakes.length > 6, 'control: the rail was read: ' + railTakes.join(' '));
  assert.deepStrictEqual(sorted(members(blockOf(contract, 'type BoardToolsProps = {', '\n};'))), sorted(railTakes), 'BoardToolsProps in kit/BOARD.md and the props of Kit.ui.BoardTools are the same');
  // A region look: the fields the contract types are the ones the code's own description of a look has. This
  // compares names. What a field's comment says (the hatching was once said to take the fill's colour) is prose,
  // and no comparison of names reads prose.
  const lookFields = [...blockOf(picture, '@typedef {Object} RegionLook', '*/').matchAll(/@property \{[^}]+\} \[?(\w+)\]?/g)].map((match) => match[1]);
  assert.ok(lookFields.length >= 5, 'control: the look was read: ' + lookFields.join(' '));
  assert.deepStrictEqual(sorted(members(blockOf(contract, 'type RegionLook = {', '\n};'))), sorted(lookFields), 'RegionLook in kit/BOARD.md and in kit/board-picture.js have the same fields');
  // What the contract says of the rail's room is what its rules read.
  assert.ok(contract.includes('`--board-tools-room`') && /max-width: var\(--board-tools-room, calc\(100vw - 16px\)\)/.test(rail), 'the room the contract names (the screen less 8 pixels a side) is the one the rail is limited to');
});

test('declarations of the component library: a ref made empty takes an element, and a ref said to hold an element may be emptied again', () => {
  let typescript = null;
  try {
    typescript = require(process.env.CLIKIT_TYPESCRIPT || 'typescript');
  } catch {
    console.log('  SKIP declarations of useRef: TypeScript is not installed here (npm install, or set CLIKIT_TYPESCRIPT). NOT VERIFIED here.');
    return;
  }
  const { declarations } = require('./dev/modules');
  const declared = declarations(readKit(), ['ui/core'], typescript);
  // What a page written in TypeScript does with a ref: the common case is a box made empty and filled with an element.
  const PAGE = [
    "import { Kit } from './kit';",
    'const pane = Kit.ui.useRef(null);',
    "pane.current = document.createElement('div');",
    'const count = Kit.ui.useRef(3);',
    'const held: number | null = count.current;',
    // A box said to hold an element starts empty and is emptied when the element goes: null is part of what it holds.
    'const row = Kit.ui.useRef<HTMLDivElement>(null);',
    'row.current = null;',
    'export { pane, held, row };',
  ].join('\n');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clikit-ref-'));
  const problemsWith = (kitTypes) => {
    fs.writeFileSync(path.join(directory, 'kit.d.ts'), kitTypes);
    fs.writeFileSync(path.join(directory, 'page.ts'), PAGE);
    const program = typescript.createProgram([path.join(directory, 'page.ts')], { strict: true, noEmit: true, skipLibCheck: true, types: [], lib: ['lib.es2019.d.ts', 'lib.dom.d.ts'] });
    return typescript.getPreEmitDiagnostics(program).filter((problem) => problem.file && problem.file.fileName.endsWith('page.ts')).map((problem) => typescript.flattenDiagnosticMessageText(problem.messageText, ' '));
  };
  try {
    assert.deepStrictEqual(problemsWith(declared), [], 'useRef(null).current takes an element');
    // The signature this replaced read the type off the null it was handed, so nothing could be put in the box.
    // The declaration is written over several lines: from its name to the end of the box it gives back.
    const NOW = /ui\$useRef: <T = any>\(initial\?: NoInfer<T> \| null\) => \{\s*current: T \| null;\s*\}/, ONCE = 'ui$useRef: <T = any>(initial?: T | null) => { current: T; }';
    assert.match(declared, NOW, 'control: the declarations carry the signature as kit/ui/core.js writes it');
    assert.deepStrictEqual(problemsWith(declared.replace(NOW, ONCE)), ["Type 'HTMLDivElement' is not assignable to type 'null'.", "Type 'null' is not assignable to type 'HTMLDivElement'."], 'control: with the signature it replaced, a box made empty holds only null, and a box said to hold an element cannot be emptied');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('declarations of the component library: no member of Kit.ui that a bundle declares is typed any', () => {
  let typescript = null;
  try {
    typescript = require(process.env.CLIKIT_TYPESCRIPT || 'typescript');
  } catch {
    console.log('  SKIP declarations of every Kit.ui member: TypeScript is not installed here (npm install, or set CLIKIT_TYPESCRIPT). NOT VERIFIED here.');
    return;
  }
  const { declarations } = require('./dev/modules');
  const kit = readKit();
  // Every component file; the gallery and the menu are screens that add no member.
  const componentFiles = Object.keys(kit.modules).filter((name) => name.startsWith('ui/') && !['ui/gallery', 'ui/menu'].includes(name));
  const declared = declarations(kit, componentFiles, typescript);
  const uiBlock = /\n {2}"ui": [\s\S]*?\n {2}\}/.exec(declared.slice(declared.indexOf('export declare const Kit')));
  assert.ok(uiBlock, 'the declarations hold a Kit.ui block (the reader of the declarations changed shape?)');
  const members = [...uiBlock[0].matchAll(/\n {4}"([^"]+)": ([^\n]+);/g)].map((match) => ({ name: match[1], type: match[2] }));
  assert.ok(members.length > 40, `the block lists dozens of members; found ${members.length}`);
  ['useRef', 'useEffect', 'useSignal', 'signal', 'Button'].forEach((name) => assert.ok(members.some((member) => member.name === name), `control: Kit.ui.${name} is read as a member`));
  const untyped = members.filter((member) => member.type === 'any').map((member) => member.name);
  assert.deepStrictEqual(untyped, [], 'each is added from a name with no docstring to follow: give the name a docstring (a @type for a constant), or write Object.assign(Kit.ui, { name }) beside a documented function');
});

test('promised surface: the README table is read, and every name it promises is held by the component\'s file', () => {
  const { readPromisedSurface, surfaceFaults } = require('./dev/surface');
  const sample = ['| Component | File | Classes | Attributes | Tokens |', '|---|---|---|---|---|', '| `Thing` | `ui/thing.js` | `ui-thing` `ui-thing-part` | `data-on` | `--ink` |', '', 'text after the table'].join('\n');
  assert.deepStrictEqual(readPromisedSurface(sample), [{ component: 'Thing', file: 'ui/thing.js', classes: ['ui-thing', 'ui-thing-part'], attributes: ['data-on'], tokens: ['--ink'] }]);
  assert.deepStrictEqual(readPromisedSurface('no table here'), [], 'no table is no rows, not a throw');
  const whole = 'class ui-thing ui-thing-part data-on var(--ink)';
  assert.deepStrictEqual(surfaceFaults(readPromisedSurface(sample), () => whole), [], 'everything promised is in the source');
  assert.deepStrictEqual(surfaceFaults(readPromisedSurface(sample), () => whole.replace('ui-thing-part', 'ui-thing-other')), [{ component: 'Thing', kind: 'class', name: 'ui-thing-part' }], 'a part renamed in the source is a fault, named');
  assert.deepStrictEqual(surfaceFaults(readPromisedSurface(sample), () => whole.replace('--ink', '--other')).map((fault) => fault.kind), ['token'], 'a token no longer read is a fault');
  assert.deepStrictEqual(surfaceFaults(readPromisedSurface(sample), () => whole.replace('ui-thing-part', 'ui-thing-parts')).map((fault) => fault.name), ['ui-thing-part'], 'a name found only inside a longer one is not held');
  const ROW_NAMES = ['Button', 'Tabs', 'StepRail', 'ReadingList', 'Dialog', 'Meter', 'Stat', 'Pips', 'Popover', 'Breakdown', 'Tooltip', 'Card', 'List', 'Stack', 'Cluster', 'Empty', 'InlineForm', 'Rows', 'Row', 'ConfirmPanel', 'AmountStepper', 'GridView', 'TilePalette', 'Icon', 'Keycap', 'Chip', 'ChoiceRow', 'ActionRow', 'Section', 'Heading', 'Note', 'Anchored', 'ContextMenu', 'MenuRow', 'Bubble', 'Window', 'BottomSheet', 'Board', 'BoardTools'];
  const real = readPromisedSurface(fs.readFileSync(path.join(__dirname, '..', 'kit', 'README.md'), 'utf8'));
  assert.deepStrictEqual(real.map((row) => row.component), ['TextArea', 'Select', 'FileField', 'Banner', 'Disclosure', 'ScrollPane', ...ROW_NAMES], 'every component that installs rules through ui.css is promised');
  const faults = surfaceFaults(real, (file) => fs.readFileSync(path.join(__dirname, '..', 'kit', file), 'utf8'));
  assert.deepStrictEqual(faults, [], 'kit/README.md promises only what the component files hold');
});

runner.later('test runner: a failed test is named on the last line, the tests after it are not run, and the exit code is set without exiting', async () => {
  const run = async (tests) => {
    const lines = [], codes = [], ran = [];
    const tried = createRunner({ log: (line) => lines.push(line), setExitCode: (code) => codes.push(code) });
    tests.forEach(([kind, name, body]) => tried[kind](name, () => { ran.push(name); return body(); }));
    const passedCount = await tried.done();
    return { lines, codes, ran, passedCount };
  };
  const boom = () => assert.strictEqual(1, 2, 'one is not two');
  // Given a test that fails between two that would pass, its name is the run's verdict and nothing after it runs.
  const red = await run([['test', 'adds', () => {}], ['test', 'the sum that is wrong', boom], ['test', 'never reached', () => {}], ['later', 'nor this', async () => {}]]);
  assert.deepStrictEqual(red.ran, ['adds', 'the sum that is wrong']);
  assert.deepStrictEqual(red.codes, [1], 'the exit code is set once, and the process is left to end by itself so no line is lost in a pipe');
  assert.strictEqual(red.lines[0], '  ok  adds');
  assert.match(red.lines[1], /AssertionError.*one is not two/, 'the error and its stack are printed');
  assert.deepStrictEqual(red.lines.slice(-2), ['  FAIL the sum that is wrong', 'FAILED: the sum that is wrong (after 1 passed)'], 'the last line names the test: it is what the check table shows for the row');
  // A test that returns a promise is waited for, in order, and fails by rejecting.
  const late = await run([['later', 'waits', () => new Promise((resolve) => setTimeout(resolve, 1))], ['later', 'rejects', () => Promise.reject(new Error('no answer'))], ['later', 'skipped', async () => {}]]);
  assert.deepStrictEqual([late.ran, late.codes, late.lines[late.lines.length - 1]], [['waits', 'rejects'], [1], 'FAILED: rejects (after 1 passed)']);
  // Control: with nothing failing, every test runs, no exit code is set and the count is the last line.
  const green = await run([['test', 'one', () => {}], ['later', 'two', async () => {}]]);
  assert.deepStrictEqual([green.ran, green.codes, green.lines, green.passedCount], [['one', 'two'], [], ['  ok  one', '  ok  two', '2 tests passed'], 2]);
});

runner.done();
