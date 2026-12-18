/**
 * Dev tools check: everything that must be green before a change is done, as one table.
 *
 * Owns:  running each check (unit tests, script tags, the kit module graph, the code-standard lint, Biome, the type ratchet, the
 *        smoke runs with their frame budgets, the browser tests of a screen), turning each tool's output into rows (pure parsers), scoping
 *        (`check miner` fails only on miner's own files; problems elsewhere are shown as warnings) and the table.
 * Does not own: the checks themselves (lint.js, typecheck.js, budgets.js, tools/smoke.js, tools/test-kit.js, tools/test-board.js, tools/test-ui.js).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, LOAD_ORDER_DOCUMENT, auditTags, readTagInputs, describeOrderFault, belongsToGame, listPageFiles, listScripts, readProjectFile } = require('./project');
const { RULES, lintSource } = require('./lint');
const { runTypecheck } = require('./typecheck');
const { checkBudgets } = require('./budgets');
const { readKit, checkKit } = require('./modules');

const BIOME = path.join(ROOT, 'node_modules', '.bin', 'biome');
/** Seconds each game is played in a check: long enough to leave the title state and exercise restart. */
const DEFAULT_SMOKE_SECONDS = 6;
/** Real-time allowance per smoked target before the run is abandoned (the machine is shared and slow). */
const SMOKE_TIMEOUT_MS_PER_TARGET = 150000;
/**
 * The browser tests of one screen each: a script that opens the screen in a headless browser, drives it as a
 * person would and reads what it drew. Each is a row beside the smoke rows (both need the browser), run when
 * everything is checked or when its screen is named. `timeoutMs`: real time before the run is abandoned; `args`: what
 * the script is handed, when it is run more than one way.
 * @type {Array<{script: string, screen: string, timeoutMs: number, args?: string[]}>}
 */
const PAGE_TESTS = [
  { script: 'test-board.js', screen: 'board', timeoutMs: 900000 },
  { script: 'test-ui.js', screen: 'gallery', timeoutMs: 900000 },
  // Desktop first: the components again on a wide screen, where a pane can run past the box that scrolls it.
  { script: 'test-ui.js', screen: 'gallery', timeoutMs: 900000, args: ['--landscape'] },
  // One browser for every screen that has a file in tools/pages/ (plan, viewers, walk, areas, mapmaker). To run one of them alone: node tools/test-pages.js --only <screen>.
  // Five screens at two sizes in one browser take 8 to 12 minutes on a loaded machine, so this row gets twice the others' time.
  { script: 'test-pages.js', screen: 'pages', timeoutMs: 1800000 },
];
const DETAIL_WIDTH = 100;
const MOST_FILES_NAMED = 3;

/**
 * The tools `check` needs that live outside the repository, each with where its absence is fixed. A check that
 * cannot run its tool has not passed, so a missing tool is a FAIL unless the caller names it in `--allow-missing`
 * (see DECISIONS.md, "A missing tool fails the check unless the caller accepts it by name").
 * @type {Object<string, string>}
 */
const EXTERNAL_TOOLS = {
  biome: 'run `npm install` in the project root',
  types: 'run `npm install` in the project root (TypeScript)',
  playwright: 'run `npm install` in the project root, or put a Playwright package on NODE_PATH (the browser rows need it)',
};

/**
 * Reads the `--allow-missing` value: the tools the caller accepts being absent, by name.
 * @param {string|undefined} text comma-separated tool names, e.g. "biome,types"
 * @returns {string[]} the names
 * @throws {Error} naming the valid tools when one is not an external tool of `check`
 * @example parseAllowMissing('biome,playwright') // ['biome', 'playwright']
 */
function parseAllowMissing(text) {
  const names = String(text || '').split(',').map((name) => name.trim()).filter(Boolean);
  const unknown = names.filter((name) => !(name in EXTERNAL_TOOLS));
  if (unknown.length) throw new Error(`--allow-missing names ${unknown.join(', ')}, which check does not use; fix: name any of ${Object.keys(EXTERNAL_TOOLS).join(', ')}`);
  return names;
}

/**
 * The row for a tool that is not installed: FAIL, so the check cannot print CHECK OK without it, unless the caller
 * accepted its absence by name, which shows as SKIP with that said.
 * @param {string} rowName the row's name in the table
 * @param {string} tool a key of EXTERNAL_TOOLS
 * @param {string[]} allowMissing the tools the caller accepts being absent
 * @returns {CheckRow}
 */
const missingToolRow = (rowName, tool, allowMissing) =>
  allowMissing.includes(tool)
    ? { name: rowName, status: 'SKIP', detail: `${tool} not installed, accepted by --allow-missing: NOT VERIFIED` }
    : { name: rowName, status: 'FAIL', detail: `${tool} not installed: ${EXTERNAL_TOOLS[tool]}; or accept it by name with --allow-missing ${tool}` };

/** Whether the browser library the smoke rows drive can be loaded by this process (tools/smoke.js requires it the same way). */
const isPlaywrightInstalled = () => {
  try {
    require.resolve('playwright');
    return true;
  } catch (error) {
    return false;
  }
};

/**
 * @typedef {Object} CheckRow
 * @property {string} name what was checked
 * @property {'PASS'|'WARN'|'FAIL'|'SKIP'} status only FAIL makes `check` exit non-zero
 * @property {string} detail the reason, in one line
 */

/** Runs a project script with the runtime this process runs on (Bun or Node) and captures its output. */
const runTool = (script, args, timeout) => {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'tools', script), ...args], { cwd: ROOT, encoding: 'utf8', timeout });
  return { status: result.status, output: (result.stdout || '') + (result.stderr || '') };
};

/** The last non-empty line of some output: a tool's verdict. */
const lastLine = (output) => output.trim().split('\n').filter(Boolean).pop() || '(no output)';

/** Names a few files and counts the rest, so a detail stays one line. */
const nameSome = (files) => files.slice(0, MOST_FILES_NAMED).join(', ') + (files.length > MOST_FILES_NAMED ? ` and ${files.length - MOST_FILES_NAMED} more` : '');

/** Is this file inside what was asked to be checked? With no ids, everything is. */
const inScopeOf = (ids) => (file) => !ids.length || ids.some((id) => belongsToGame(file, id));

/**
 * Splits problems into the caller's own (a failure) and other people's (a warning), as rows.
 * @param {string} name
 * @param {Array<{file: string, text: string}>} problems
 * @param {function(string): boolean} inScope
 * @param {string} passDetail the detail when there is no problem at all
 * @returns {CheckRow[]}
 */
function scopedRows(name, problems, inScope, passDetail) {
  const own = problems.filter((problem) => inScope(problem.file));
  const others = problems.filter((problem) => !inScope(problem.file));
  const describe = (list) => `${list.length}: ${list[0].text}${list.length > 1 ? ` (+${list.length - 1} more)` : ''}`;
  return [
    own.length ? { name, status: 'FAIL', detail: describe(own) } : { name, status: 'PASS', detail: passDetail },
    ...(others.length ? [{ name: `${name} (other files)`, status: 'WARN', detail: describe(others) }] : []),
  ];
}

/** Unit tests: the kit's, the dev tools' own, importing part of the kit, the dice odds, and the tabletop and map models (each in a file of its own, run when the file is there). */
const unitTestRows = () =>
  [
    ['test-kit.js', []],
    ['test-dev.js', []],
    // The page half of the module tests needs a browser; the static checks here must not.
    ['test-modules.js', ['--no-page']],
    ['test-odds.js', []],
    ['test-tiling.js', []],
    ['test-board-tiling.js', []],
    ['test-viewer-view.js', []],
    ['test-map.js', []],
    ['test-map-view.js', []],
    ['test-plan.js', []],
    ['test-grid.js', []],
    ['test-palette.js', []],
  ]
    .filter(([script]) => fs.existsSync(path.join(ROOT, 'tools', script)))
    .map(([script, args]) => {
      const { status, output } = runTool(script, args);
      return { name: `unit tests (${script})`, status: status === 0 ? 'PASS' : 'FAIL', detail: status === 0 ? lastLine(output) : lastLine(output.split('\n').filter((line) => !/^\s+at /.test(line)).join('\n')) };
    });

/**
 * Script tags: a tag without a file, a kit file loaded before or without a file it needs, and a README block that
 * lists another order than the page are failures for whoever owns the file; a file without a tag never runs in the page.
 * @param {function(string): boolean} inScope
 * @param {Object} kit  from `readKit`
 * @returns {CheckRow[]}
 */
const tagRows = (inScope, kit) => {
  const { missingFiles, untagged, orderFaults, blockProblem } = auditTags(readTagInputs(kit.modules));
  const problems = [
    ...missingFiles.map((file) => ({ file, text: `index.html loads ${file}, which does not exist (remove the tag or add the file)` })),
    ...orderFaults.map((fault) => ({ file: fault.file, text: `${describeOrderFault(fault)} (node tools/dev.js tags --fix)` })),
    ...(blockProblem ? [{ file: LOAD_ORDER_DOCUMENT, text: blockProblem }] : []),
  ];
  return [
    ...scopedRows('script tags', problems, inScope, 'every tag has its file, every kit file loads after what it needs, the README lists the same order'),
    // An untagged file may be deliberate (a node-only module or a headless model), so it is shown, not failed.
    ...(untagged.length ? [{ name: 'script tags (untagged)', status: 'WARN', detail: `never loaded by the page: ${nameSome(untagged)} (node tools/dev.js tags)` }] : []),
  ];
};

/** The kit graph: what each file declares it needs against what its code uses, and no file needing a higher layer. */
const moduleRows = (kit) => {
  const { findings, declared, total } = checkKit(kit);
  const first = findings[0];
  return [
    first
      ? { name: 'kit modules', status: 'FAIL', detail: `${findings.length}: ${first.rule} kit/${first.module}.js ${first.message} (node tools/dev.js modules)` }
      : { name: 'kit modules', status: 'PASS', detail: `${declared} of ${total} files declared, no findings` },
  ];
};

/** The code-standard lint: exact rules fail, heuristic rules warn. */
const lintRows = (inScope) => {
  const findings = [...listPageFiles(), ...listScripts('tools/dev')].flatMap((file) => lintSource(file, readProjectFile(file)));
  const asProblem = (finding) => ({ file: finding.file, text: `${finding.file}:${finding.line} ${finding.rule}: ${finding.message}` });
  const errors = findings.filter((finding) => RULES[finding.rule].tier === 'error').map(asProblem);
  const ownWarnings = findings.filter((finding) => RULES[finding.rule].tier === 'warn' && inScope(finding.file));
  const files = [...new Set(ownWarnings.map((finding) => finding.file))];
  return [
    ...scopedRows('lint: hard rules', errors, inScope, 'header, no TODO, no console.log, no raw timers or listeners'),
    ownWarnings.length
      ? { name: 'lint: code standard', status: 'WARN', detail: `${ownWarnings.length} findings in ${files.length} files (node tools/dev.js lint --summary)` }
      : { name: 'lint: code standard', status: 'PASS', detail: 'no findings' },
  ];
};

/**
 * Parses Biome's `--reporter=github` output.
 * @param {string} output
 * @returns {Array<{severity: string, rule: string, file: string, line: number, message: string}>} files are root-relative
 * @complexity O(lines) time and space
 */
const parseBiomeOutput = (output) =>
  output
    .split('\n')
    .map((line) => /^::(error|warning|notice) title=([^,]+),file=([^,]+),line=(\d+)[^:]*::(.*)$/.exec(line))
    .filter(Boolean)
    .map((match) => ({ severity: match[1], rule: match[2], file: path.relative(ROOT, match[3]).replace(/\\/g, '/'), line: Number(match[4]), message: match[5] }));

/** Biome: generic correctness lint (unused and undeclared names, use before declaration, accidental O(n^2) spreads). */
const biomeRows = (inScope, { allowMissing = [], biomePath = BIOME } = {}) => {
  if (!fs.existsSync(biomePath)) return [missingToolRow('biome', 'biome', allowMissing)];
  const result = spawnSync(biomePath, ['lint', '--max-diagnostics=none', '--reporter=github', 'kit', 'games', 'tools'], { cwd: ROOT, encoding: 'utf8' });
  const diagnostics = parseBiomeOutput((result.stdout || '') + (result.stderr || ''));
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error').map((diagnostic) => ({ file: diagnostic.file, text: `${diagnostic.file}:${diagnostic.line} ${diagnostic.rule}: ${diagnostic.message}` }));
  const warnings = diagnostics.filter((diagnostic) => diagnostic.severity !== 'error' && inScope(diagnostic.file));
  return [...scopedRows('biome: errors', errors, inScope, 'no errors'), ...(warnings.length ? [{ name: 'biome: warnings', status: 'WARN', detail: `${warnings.length} (npx biome lint <file> shows them)` }] : [])];
};

/** The type ratchet: a file may not have more type errors than its baseline. */
const typeRows = (inScope, { allowMissing = [], typecheck = runTypecheck } = {}) => {
  const result = typecheck();
  if (!result.isInstalled) return [missingToolRow('types', 'types', allowMissing)];
  const problems = result.worse.map((row) => ({ file: row.file, text: `${row.file} has ${row.now} type errors, ${row.allowed} allowed (node tools/dev.js types ${row.file})` }));
  const improved = result.better.length ? `; ${result.better.length} files beat their baseline (node tools/dev.js types --update)` : '';
  return scopedRows('types (tsc --checkJs ratchet)', problems, inScope, `${result.errors.length} known errors, none new${improved}`);
};

/**
 * @typedef {Object} SmokeResult
 * @property {string[]} errors the `ERROR [id]` lines
 * @property {string[]} warnings the `WARN [id]` lines (kit development warnings)
 * @property {?string} summary the `id: ~N fps | hud: ...` line (or the menu's line), without the id
 * @property {?Object} probe the frame probe printed as `PROBE [id] {...}`
 */

/**
 * Parses the output of tools/smoke.js.
 * @param {string} output
 * @returns {Object<string, SmokeResult>} keyed by target id ('menu' included)
 * @complexity O(lines) time and space
 */
function parseSmokeOutput(output) {
  const results = {};
  const resultOf = (id) => (results[id] = results[id] || { errors: [], warnings: [], summary: null, probe: null });
  output.split('\n').forEach((line) => {
    const tagged = /^\s+(ERROR|WARN|PROBE) \[([^\]]+)\] (.*)$/.exec(line);
    const summary = /^([a-z][a-z0-9-]*): (.*)$/.exec(line);
    if (tagged && tagged[1] === 'ERROR') resultOf(tagged[2]).errors.push(tagged[3]);
    if (tagged && tagged[1] === 'WARN') resultOf(tagged[2]).warnings.push(tagged[3]);
    if (tagged && tagged[1] === 'PROBE') resultOf(tagged[2]).probe = JSON.parse(tagged[3]);
    // The first line a target prints is its summary; later lines (the menu's scroll report) are appended to it.
    if (summary) resultOf(summary[1]).summary = resultOf(summary[1]).summary ? `${resultOf(summary[1]).summary} | ${summary[2]}` : summary[2];
  });
  return results;
}

/** One row per smoked target: page errors, crashes and frame budgets fail; kit warnings are noted. */
const smokeRows = (ids, seconds, { allowMissing = [], isInstalled = isPlaywrightInstalled } = {}) => {
  if (!isInstalled()) return [missingToolRow('smoke', 'playwright', allowMissing)];
  const targets = ids.length ? ['menu', ...ids] : ['all'];
  const expectedCount = ids.length ? targets.length : listScripts('games').length + 1;
  const { status, output } = runTool('smoke.js', [targets.join(','), '--secs', String(seconds)], expectedCount * SMOKE_TIMEOUT_MS_PER_TARGET);
  const results = parseSmokeOutput(output);
  // With `all`, the games to expect are the ones the menu said it registered, so a run that died half-way
  // shows the games it never reached as failures instead of leaving them out.
  const registered = ((results.menu && /games registered = \[(.*)\]/.exec(results.menu.summary || '')) || [null, ''])[1].split(',').map((id) => id.trim()).filter(Boolean);
  const names = ids.length ? targets : results.menu ? ['menu', ...registered] : [];
  if (!names.length) return [{ name: 'smoke', status: 'FAIL', detail: `no result (exit ${status}): ${lastLine(output)}` }];
  const rows = names.map((id) => {
    const result = results[id];
    if (!result) return { name: `smoke ${id}`, status: 'FAIL', detail: `no result (exit ${status}): ${lastLine(output)}` };
    const breaches = result.probe ? checkBudgets(result.probe, id) : [];
    const problems = [...result.errors, ...breaches.map((breach) => `over budget: ${breach}`)];
    const notes = result.warnings.length ? ` | ${result.warnings.length} kit warning(s): ${result.warnings[0]}` : '';
    const cost = result.probe ? ` | ${result.probe.calls} calls, ${result.probe.triangles} tris, ${result.probe.meshes} meshes` : '';
    if (problems.length) return { name: `smoke ${id}`, status: 'FAIL', detail: problems.join(' | ') };
    return { name: `smoke ${id}`, status: result.warnings.length ? 'WARN' : 'PASS', detail: `${result.summary || 'ok'}${cost}${notes}` };
  });
  // A crash of the smoke tool itself (not a game) must not pass silently.
  return status === 0 || rows.some((row) => row.status === 'FAIL') ? rows : [...rows, { name: 'smoke', status: 'FAIL', detail: `exit ${status}: ${lastLine(output)}` }];
};

/**
 * One row per browser test of a screen (PAGE_TESTS): its exit code decides, and a failure names the first check
 * that failed. Without the browser library each is a missing-tool row, as the smoke row is.
 * @param {string[]} ids  the screens asked for; none: all
 * @param {{allowMissing?: string[], isInstalled?: function(): boolean, run?: function(string, string[], number): {status: (number|null), output: string}, tests?: Array<{script: string, screen: string, timeoutMs: number, args?: string[]}>}} [options]
 *   `run` and `tests` are for this function's own test
 * @returns {CheckRow[]}
 */
const pageTestRows = (ids, { allowMissing = [], isInstalled = isPlaywrightInstalled, run = runTool, tests = PAGE_TESTS } = {}) =>
  tests
    .filter((row) => (!ids.length || ids.includes(row.screen)) && (run !== runTool || fs.existsSync(path.join(ROOT, 'tools', row.script))))
    .map((row) => {
      const args = row.args || [];
      const name = `page tests (${[row.script, ...args].join(' ')})`;
      if (!isInstalled()) return missingToolRow(name, 'playwright', allowMissing);
      const { status, output } = run(row.script, args, row.timeoutMs);
      const lines = output.split('\n').map((line) => line.trim());
      const passed = lines.filter((line) => line.startsWith('ok ')).length, firstFailure = lines.find((line) => line.startsWith('FAIL '));
      if (status === 0) return { name, status: 'PASS', detail: `${passed} checks: ${lastLine(output)}` };
      return { name, status: 'FAIL', detail: firstFailure || `no verdict (exit ${status}): ${lastLine(output)}` };
    });

/**
 * Renders rows as a compact table.
 * @param {CheckRow[]} rows
 * @returns {string}
 * @example renderTable([{ name: 'unit tests', status: 'PASS', detail: '120 tests passed' }])
 */
function renderTable(rows) {
  const nameWidth = Math.max(...rows.map((row) => row.name.length), 'check'.length);
  const line = (name, status, detail) => `${name.padEnd(nameWidth)}  ${status.padEnd(4)}  ${detail.length > DETAIL_WIDTH ? detail.slice(0, DETAIL_WIDTH - 3) + '...' : detail}`;
  return [line('check', 'what', 'detail'), line('-'.repeat(nameWidth), '----', '------'), ...rows.map((row) => line(row.name, row.status, row.detail))].join('\n');
}

/**
 * Runs every check.
 * @param {{ids?: string[], seconds?: number, withSmoke?: boolean, allowMissing?: string[]}} [options] `ids`: games to check
 *   (default all); `withSmoke: false` runs only the static checks (seconds instead of minutes); `allowMissing`: tools
 *   (keys of EXTERNAL_TOOLS) whose absence is accepted as SKIP instead of FAIL
 * @returns {{rows: CheckRow[], passed: boolean}}
 */
function runCheck({ ids = [], seconds = DEFAULT_SMOKE_SECONDS, withSmoke = true, allowMissing = [] } = {}) {
  const inScope = inScopeOf(ids);
  // Read once: the script-tag row and the module row both hold the page and the code against the same declarations.
  const kit = readKit();
  const rows = [...unitTestRows(), ...tagRows(inScope, kit), ...moduleRows(kit), ...lintRows(inScope), ...biomeRows(inScope, { allowMissing }), ...typeRows(inScope, { allowMissing }), ...(withSmoke ? [...smokeRows(ids, seconds, { allowMissing }), ...pageTestRows(ids, { allowMissing })] : [{ name: 'smoke', status: 'SKIP', detail: 'skipped (--fast)' }, { name: 'page tests', status: 'SKIP', detail: 'skipped (--fast)' }])];
  return { rows, passed: !rows.some((row) => row.status === 'FAIL') };
}

module.exports = { runCheck, renderTable, parseSmokeOutput, parseBiomeOutput, scopedRows, parseAllowMissing, missingToolRow, biomeRows, typeRows, smokeRows, pageTestRows, PAGE_TESTS, EXTERNAL_TOOLS };
