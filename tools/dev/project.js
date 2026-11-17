/**
 * Dev tools project map: where things live, and the script tags that load them.
 *
 * Owns:  the project root, listing kit and game files, and reading / inserting / removing / validating the
 *        `<script src="kit/...">` and `<script src="games/...">` tags of index.html: which files are tagged, whether
 *        each kit file loads after the files it needs, moving kit tags into a given order, and the block of
 *        kit/README.md that restates the page's order (pure string functions, plus `readTagInputs`).
 * Does not own: what the files contain (lint.js, docs.js), what a kit file needs or the order that satisfies those
 *        needs (modules.js: callers pass both in), or running anything (check.js, browser.js).
 */
'use strict';

const fs = require('fs');
const path = require('path');

/** Absolute path of the project root (the folder that holds index.html). */
const ROOT = path.resolve(__dirname, '..', '..');
/** The kit file that must load last: it builds the menu from every registered game. */
const SHELL_SRC = 'kit/shell.js';
const LOCAL_TAG_PATTERN = /<script src="((?:kit|games)\/[^"]+)"><\/script>/g;
/** Where kit files and game files live, as the prefix of a tag's `src`. */
const KIT_FOLDER = 'kit/';
const GAMES_FOLDER = 'games/';
const SCRIPT_EXTENSION = '.js';
/** The document that restates the page's load order for a reader, and the heading its block sits under. */
const LOAD_ORDER_DOCUMENT = 'kit/README.md';
const LOAD_ORDER_HEADING = '## Script load order';
/** What stands in the block for a run of game tags: games are listed by the page, not by the kit's map. */
const GAMES_PLACEHOLDER = 'games/*.js';
/** Longest line of the block, in characters: about the width the README's prose is wrapped to. */
const LOAD_ORDER_WIDTH = 110;
/** Two spaces between names, so a name with a dash or a slash still reads as one word. */
const NAME_SEPARATOR = '  ';
/** The line that opens and closes a fenced block in Markdown. */
const FENCE = '```';
/**
 * The block in its document: the heading, the prose under it and the opening fence (group 1), then the block's
 * own lines (group 2), up to the closing fence. The prose may not hold a heading of the same level or a fence,
 * so a fenced block under a later heading is never taken for this one.
 */
const LOAD_ORDER_BLOCK = new RegExp(`^(${LOAD_ORDER_HEADING}\\n(?:(?!## |${FENCE}).*\\n)*${FENCE}.*\\n)((?:(?!${FENCE}).*\\n)*)(?=${FENCE})`, 'm');

/** The script tag that loads a local file. */
const tagFor = (src) => `<script src="${src}"></script>`;

/**
 * Lists the local scripts a page loads, in load order.
 * @param {string} html contents of index.html
 * @returns {string[]} e.g. ['kit/core.js', ..., 'games/miner.js', 'kit/shell.js']
 */
const scriptSources = (html) => [...html.matchAll(LOCAL_TAG_PATTERN)].map((match) => match[1]);

/**
 * Adds the script tag for a kit or game file in the right place: a kit module goes after the last kit module
 * (so everything it builds on is already loaded) and a game goes last before the shell.
 * @param {string} html contents of index.html
 * @param {string} src e.g. 'games/orbit.js' or 'kit/waves.js'
 * @returns {string} the new contents; unchanged when the tag is already there
 * @throws {Error} when the page has no kit/shell.js tag to anchor on
 */
function insertScriptTag(html, src) {
  const sources = scriptSources(html);
  if (sources.includes(src)) return html;
  if (!sources.includes(SHELL_SRC)) throw new Error(`index.html has no ${tagFor(SHELL_SRC)} tag to insert before; restore it first.`);
  const lastKitModule = sources.filter((source) => source.startsWith('kit/') && source !== SHELL_SRC).pop();
  const firstGame = sources.find((source) => source.startsWith('games/'));
  if (src.startsWith('kit/') && lastKitModule && (!firstGame || sources.indexOf(lastKitModule) < sources.indexOf(firstGame))) {
    return html.replace(tagFor(lastKitModule), `${tagFor(lastKitModule)}\n${tagFor(src)}`);
  }
  const anchor = src.startsWith('kit/') && firstGame ? firstGame : SHELL_SRC;
  return html.replace(tagFor(anchor), `${tagFor(src)}\n${tagFor(anchor)}`);
}

/**
 * Removes the script tag for a file (and its line).
 * @param {string} html
 * @param {string} src
 * @returns {string}
 */
const removeScriptTag = (html, src) => html.replace(new RegExp(`[ \\t]*${tagFor(src).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\r?\\n?`), '');

/**
 * Compares the page's script tags with the files on disk.
 * @param {string} html contents of index.html
 * @param {string[]} files every kit and game file that exists, e.g. ['kit/core.js', 'games/miner.js']
 * @returns {{missingFiles: string[], untagged: string[]}} tags whose file does not exist (the page gets a 404
 *   and the game never registers), and files no tag loads (the code never runs in the page)
 */
function compareTags(html, files) {
  const sources = scriptSources(html);
  return {
    missingFiles: sources.filter((source) => !files.includes(source)),
    untagged: files.filter((file) => !sources.includes(file)),
  };
}

/** 'kit/ui/logic.js' -> 'ui/logic': the name a kit file declares itself and its needs by. */
const kitNameOf = (src) => src.slice(KIT_FOLDER.length, -SCRIPT_EXTENSION.length);

/** 'ui/logic' -> 'kit/ui/logic.js'. */
const kitSourceOf = (name) => `${KIT_FOLDER}${name}${SCRIPT_EXTENSION}`;

/**
 * @typedef {Object<string, {needs: string[]}>} KitNeeds what each kit file declares it needs, by kit name
 *   (`require('./modules').readKit().modules` has this shape)
 */

/** Is this tag a kit file the kit knows? A tag whose file is missing is left to `compareTags`. */
const isKnownKitSource = (kitModules) => (src) => src.startsWith(KIT_FOLDER) && Boolean(kitModules[kitNameOf(src)]);

/**
 * @typedef {Object} OrderFault one need the page does not meet
 * @property {string} file       the kit file that loads too early, e.g. 'kit/look-view.js'
 * @property {string} need       a file it declares it needs, e.g. 'kit/figure-detail.js'
 * @property {boolean} isLoaded  true when the page loads the need, but later; false when no tag loads it
 */

/**
 * Finds every kit file the page loads before, or without, a file it declares it needs.
 * @param {string[]} sources    the page's local scripts in load order (`scriptSources`)
 * @param {KitNeeds} kitModules
 * @returns {OrderFault[]} in page order; empty when every kit file loads after everything it needs. A need that
 *   names no kit file is left out: `node tools/dev.js modules` reports it
 * @complexity O(tags + needs) time
 */
function orderFaults(sources, kitModules) {
  const placeOf = new Map(sources.map((src, index) => [src, index]));
  return sources.filter(isKnownKitSource(kitModules)).flatMap((file) =>
    kitModules[kitNameOf(file)].needs
      .filter((name) => kitModules[name])
      .map(kitSourceOf)
      .filter((need) => !placeOf.has(need) || placeOf.get(need) > placeOf.get(file))
      .map((need) => ({ file, need, isLoaded: placeOf.has(need) })),
  );
}

/** One order fault as a clause: which file is loaded before, or without, which file it needs. */
const describeOrderFault = (fault) => `index.html loads ${fault.file} ${fault.isLoaded ? 'before' : 'without'} ${fault.need}, which it needs`;

/**
 * @typedef {Object} TagRun neighbouring tags of one kind
 * @property {boolean} isGame   true for game tags, false for kit tags
 * @property {string[]} sources the tags' files, in load order
 */

/**
 * Splits the page's local scripts into runs: kit tags with no game tag between them, and the games between.
 * @param {string[]} sources the page's local scripts in load order
 * @returns {TagRun[]} in load order; kit runs and game runs alternate
 * @complexity O(tags) time
 */
function runsOf(sources) {
  const runs = [];
  sources.forEach((src) => {
    const isGame = src.startsWith(GAMES_FOLDER);
    const last = runs[runs.length - 1];
    if (last && last.isGame === isGame) last.sources.push(src);
    else runs.push({ isGame, sources: [src] });
  });
  return runs;
}

/** Which run each kit file sits in, by position among the page's runs: kit src -> run number. */
const runOfEach = (sources) => new Map(runsOf(sources).flatMap((run, runNumber) => (run.isGame ? [] : run.sources.map((src) => [src, runNumber]))));

/**
 * Rewrites the page so its kit tags load in a given order. Each kit tag keeps its place in the text and takes the
 * next file of the new order, so everything else (markup, library tags, game tags, spacing) is byte for byte
 * what it was.
 *
 * A file may only change places with kit tags of its own run (`runsOf`). The page has order rules nobody declares
 * (a game loads before the shell, a screen among the games), so a file is never carried past a game tag.
 * @param {string} html              contents of index.html
 * @param {string[]} orderedSources  the kit files to reorder, in the order they should load; tags outside this
 *   list stay where they are
 * @returns {string} the new contents; unchanged when the tags are already in that order
 * @throws {Error} naming the file and the fix when the page tags a file twice, the order holds a file the page
 *   does not tag, or a file would have to move past a game tag
 * @complexity O(tags squared) time: the page has a few hundred tags
 */
function reorderKitTags(html, orderedSources) {
  const sources = scriptSources(html);
  const reordered = new Set(orderedSources);
  const slots = sources.filter((src) => reordered.has(src));
  const repeated = slots.find((src, index) => slots.indexOf(src) !== index);
  if (repeated) throw new Error(`index.html loads ${repeated} twice: remove one of its tags.`);
  const untagged = orderedSources.find((src) => !slots.includes(src));
  if (untagged) throw new Error(`${untagged} has no tag in index.html, so it cannot be put in order: add ${tagFor(untagged)} first.`);
  const runOf = runOfEach(sources);
  // Slot by slot: the file that will stand here must come from the same run as the file that stands here now.
  const carried = orderedSources.find((src, index) => runOf.get(src) !== runOf.get(slots[index]));
  if (carried) {
    throw new Error(`cannot reorder index.html: ${carried} would move past a games/ tag, and whether it belongs before or after those games is not declared anywhere. Move a tag by hand so that every file loads after what it needs (\`node tools/dev.js tags\` names each pair).`);
  }
  let nextSlot = 0;
  return html.replace(LOCAL_TAG_PATTERN, (tag, src) => (reordered.has(src) ? tagFor(orderedSources[nextSlot++]) : tag));
}

/**
 * Wraps names into lines no longer than LOAD_ORDER_WIDTH: a name joins the last line while it fits.
 * @param {string[]} names
 * @returns {string[]} the lines, names in the same order
 */
function wrapNames(names) {
  const lines = [];
  names.forEach((name) => {
    const last = lines[lines.length - 1];
    const fits = last !== undefined && last.length + NAME_SEPARATOR.length + name.length <= LOAD_ORDER_WIDTH;
    if (fits) lines[lines.length - 1] = `${last}${NAME_SEPARATOR}${name}`;
    else lines.push(name);
  });
  return lines;
}

/**
 * The page's load order as the lines of the README block: kit files by name, each run of kit tags wrapped onto
 * lines of its own, and each run of game tags as one `games/*.js` line.
 * @param {string} html contents of index.html
 * @returns {string} the block's lines, each ending in a line break
 * @example renderLoadOrder(page) // 'core  rng  model\ngames/*.js\nshell  ui/menu\n'
 */
const renderLoadOrder = (html) =>
  runsOf(scriptSources(html))
    .flatMap((run) => (run.isGame ? [GAMES_PLACEHOLDER] : wrapNames(run.sources.map(kitNameOf))))
    .map((line) => `${line}\n`)
    .join('');

/**
 * Reads the load-order block of the kit README.
 * @param {string} readme contents of kit/README.md
 * @returns {?string} the block's lines; null when there is no fenced block under the load-order heading
 */
const loadOrderBlockOf = (readme) => {
  const match = LOAD_ORDER_BLOCK.exec(readme);
  return match ? match[2] : null;
};

/**
 * Replaces the lines of the load-order block and nothing else.
 * @param {string} readme contents of kit/README.md
 * @param {string} block  the new lines (`renderLoadOrder`)
 * @returns {string} the new contents; unchanged when the document has no such block
 */
const withLoadOrderBlock = (readme, block) => readme.replace(LOAD_ORDER_BLOCK, (_whole, upToOpeningFence) => `${upToOpeningFence}${block}`);

/**
 * @typedef {Object} TagInputs everything the page's tags are held against
 * @property {string} html            contents of index.html
 * @property {string} readme          contents of kit/README.md
 * @property {string[]} files         every kit and game file on disk (`listPageFiles`)
 * @property {KitNeeds} kitModules    what each kit file declares it needs
 */

/**
 * @typedef {Object} TagAudit
 * @property {string[]} missingFiles     tags whose file does not exist
 * @property {string[]} untagged         files no tag loads
 * @property {OrderFault[]} orderFaults  kit files loaded before, or without, a file they need
 * @property {?string} blockProblem      how the README block disagrees with the page and what to do; null when in step
 */

/**
 * Says how the README block disagrees with the page, and what to do about it.
 * @param {string} readme contents of kit/README.md
 * @param {string} html   contents of index.html
 * @returns {?string} null when the block restates the page exactly
 */
function loadOrderBlockProblem(readme, html) {
  const block = loadOrderBlockOf(readme);
  if (block === null) return `${LOAD_ORDER_DOCUMENT} has no fenced block under "${LOAD_ORDER_HEADING}": put the heading back with an empty ${FENCE} block beneath it, then run \`node tools/dev.js tags --fix\``;
  if (block === renderLoadOrder(html)) return null;
  return `the block under "${LOAD_ORDER_HEADING}" in ${LOAD_ORDER_DOCUMENT} lists a different order from index.html: \`node tools/dev.js tags --fix\` rewrites it`;
}

/**
 * Holds the page's script tags against the files on disk, the kit's declared needs and the README block.
 * @param {TagInputs} inputs
 * @returns {TagAudit}
 */
function auditTags({ html, readme, files, kitModules }) {
  return { ...compareTags(html, files), orderFaults: orderFaults(scriptSources(html), kitModules), blockProblem: loadOrderBlockProblem(readme, html) };
}

/**
 * Puts right what can be put right without a person: every untagged file gets its tag, the kit tags are moved
 * until each loads after what it needs, and the README block is rewritten from the result.
 * @param {TagInputs} inputs
 * @param {function(string[]): string[]} orderByNeeds  kit names in page order -> the same names, each moved only
 *   as far as it must to follow what it needs (`needsOrder` of modules.js, bound to the kit)
 * @returns {{html: string, readme: string}} the new contents of index.html and kit/README.md
 * @throws {Error} as `insertScriptTag`, `orderByNeeds` and `reorderKitTags` do; nothing is returned half-repaired
 */
function repairTags({ html, readme, files, kitModules }, orderByNeeds) {
  const tagged = compareTags(html, files).untagged.reduce((page, file) => insertScriptTag(page, file), html);
  const kitNames = scriptSources(tagged).filter(isKnownKitSource(kitModules)).map(kitNameOf);
  const repaired = reorderKitTags(tagged, orderByNeeds(kitNames).map(kitSourceOf));
  return { html: repaired, readme: withLoadOrderBlock(readme, renderLoadOrder(repaired)) };
}

/** Does this file belong to the game with this id? Games are `games/<id>.js` plus optional `games/<id>-<part>.js`. */
const belongsToGame = (file, id) => file === `games/${id}.js` || file.startsWith(`games/${id}-`);

/** Every .js file directly inside a project folder, as root-relative paths, sorted. */
const listScripts = (folder) =>
  fs
    .readdirSync(path.join(ROOT, folder))
    .filter((name) => name.endsWith('.js'))
    .sort()
    .map((name) => `${folder}/${name}`);

/** Every .js file inside a project folder and its subfolders (kit/ui/ holds the component library). */
const listScriptsDeep = (folder) => [
  ...listScripts(folder),
  ...fs
    .readdirSync(path.join(ROOT, folder), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => listScriptsDeep(`${folder}/${entry.name}`)),
];

/** Every kit and game file on disk, subfolders included. */
const listPageFiles = () => [...listScriptsDeep('kit'), ...listScriptsDeep('games')];

/** Reads a project file as text. */
const readProjectFile = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

/** Writes a project file, creating its folder if needed. */
const writeProjectFile = (relativePath, text) => {
  fs.mkdirSync(path.dirname(path.join(ROOT, relativePath)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, relativePath), text);
};

/**
 * Reads what `auditTags` and `repairTags` work from.
 * @param {KitNeeds} kitModules the kit's declarations (`require('./modules').readKit().modules`)
 * @returns {TagInputs}
 */
const readTagInputs = (kitModules) => ({ html: readProjectFile('index.html'), readme: readProjectFile(LOAD_ORDER_DOCUMENT), files: listPageFiles(), kitModules });

module.exports = {
  ROOT,
  SHELL_SRC,
  LOAD_ORDER_DOCUMENT,
  LOAD_ORDER_WIDTH,
  tagFor,
  scriptSources,
  insertScriptTag,
  removeScriptTag,
  compareTags,
  orderFaults,
  describeOrderFault,
  reorderKitTags,
  renderLoadOrder,
  loadOrderBlockOf,
  withLoadOrderBlock,
  auditTags,
  repairTags,
  readTagInputs,
  belongsToGame,
  listScripts,
  listScriptsDeep,
  listPageFiles,
  readProjectFile,
  writeProjectFile,
};
