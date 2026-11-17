/**
 * Dev tools token check: which CSS custom properties ("tokens", `--ink`, `--ui-gap`) each kit file reads in the
 * CSS it writes, and where the value of each comes from on a page that sets none of its own.
 *
 * Owns:  reading token reads (`var(--name)`), token values a file gives itself (a declaration `--name: value` in
 *        its CSS or an inline style, a quoted key `'--name': value`, `setProperty('--name', value)`) and default
 *        tables (`const <NAME>_TOKEN_DEFAULTS = { '--name': value }`) out of a file's strings and template
 *        literals; and the one rule over them: every token a file reads has a value wherever that file is loaded.
 *        Pure: a kit graph in, plain rows out (unit-tested by tools/test-dev.js).
 * Does not own: which file needs which (tools/dev/modules.js, whose graph this takes), the tokenizer
 *        (tools/dev/source.js) or any CSS (the kit files).
 *
 * The rule, for a read of `--name` in a file:
 *   - `var(--name, fallback)` is held where it is read;
 *   - else the file gives `--name` a value itself (a component's private property, set on its own elements);
 *   - else a default table in a file this one needs, directly or through its needs, lists `--name`: that file is
 *     loaded whenever this one is, and it puts its table on the page;
 *   - else nothing gives it a value: on a page that sets none, the declaration that reads it is dropped.
 * A table in a file that is not needed does not count, because a selection may leave that file out.
 *
 * Limit: "gives it a value itself" is read per file, not per element, so a file that sets a private property on
 * one element and reads it on an unrelated one is not caught.
 */
'use strict';

const { readSource, valueAt } = require('./source');
const { needsOrder } = require('./modules');

/** A token read: `var(--name` and what follows the name (`,` opens a fallback, `)` ends a read with none). */
const READ_PATTERN = /var\(\s*(--[A-Za-z][\w-]*)\s*([,)])/g;
/** A token given a value in CSS text: `--name:` that is not the tail of a longer word (`.block--modifier:hover`). */
const DECLARATION_PATTERN = /(?<![\w-])(--[A-Za-z][\w-]*)\s*:/g;
/** A whole string that is one token name, as a table key or a `setProperty` argument is written. */
const TOKEN_NAME_PATTERN = /^--[A-Za-z][\w-]*$/;
/** A default table is a `const` whose name ends like this; its quoted `--name` keys are the defaults. */
const DEFAULT_TABLE_SUFFIX = 'TOKEN_DEFAULTS';
/** The call that sets a custom property from script. */
const SET_PROPERTY_CALL = 'setProperty';
/** Token types that can hold CSS text. */
const TEXT_TOKEN_TYPES = new Set(['string', 'template']);

/**
 * @typedef {Object} TokenRead
 * @property {string} token        the custom property, e.g. '--hot'
 * @property {number} line         1-based line of the read
 * @property {boolean} hasFallback the read names its own fallback: `var(--name, value)`
 */

/**
 * @typedef {Object} TokenFacts
 * @property {TokenRead[]} reads                  every `var(--name)` in the file's strings and templates
 * @property {string[]} given                     tokens the file gives a value itself, default tables included
 * @property {Record<string, string>} defaults    token -> name of the default table of this file that lists it
 */

/**
 * @typedef {Object} TokenRow
 * @property {string} token
 * @property {string} module  the kit file that reads it (a path under kit/ without ".js")
 * @property {number} line
 * @property {'fallback'|'own'|'default'|null} heldBy  what gives the read a value; null when nothing does
 * @property {?string} home   for 'default': the kit file whose table lists the token
 * @property {?string} table  for 'default': that table's name
 */

/** The text inside a quoted string token (its quotes removed); escapes are left as written. */
const unquoted = (token) => token.value.slice(1, -1);

/** The 1-based line of the character at `offset` of a token's text. */
const lineWithin = (token, offset) => token.line + token.value.slice(0, offset).split('\n').length - 1;

/**
 * The name of the default table whose object literal directly holds the code token at `index`, or null.
 * @param {import('./source').Token[]} code
 * @param {number} index
 * @returns {?string}
 */
const defaultTableAround = (code, index) => {
  const open = code[index].parent;
  // `const NAME = {`: the brace, the equals sign before it and the name before that.
  const name = valueAt(code, open - 2);
  const isTable = valueAt(code, open) === '{' && valueAt(code, open - 1) === '=' && valueAt(code, open - 3) === 'const' && name.endsWith(DEFAULT_TABLE_SUFFIX);
  return isTable ? name : null;
};

/**
 * What one file's text says about tokens.
 * @param {string} text  the file's source
 * @returns {TokenFacts}
 * @complexity O(text length)
 * @example readTokens("css(`.a { color: var(--ink); --mine: 1px; width: var(--mine); }`)").given // ['--mine']
 */
function readTokens(text) {
  const { code } = readSource(text);
  const reads = [];
  const given = new Set();
  const defaults = {};
  code.forEach((token, index) => {
    if (!TEXT_TOKEN_TYPES.has(token.type)) return;
    [...token.value.matchAll(READ_PATTERN)].forEach((match) => reads.push({ token: match[1], line: lineWithin(token, match.index), hasFallback: match[2] === ',' }));
    [...token.value.matchAll(DECLARATION_PATTERN)].forEach((match) => given.add(match[1]));
    if (token.type !== 'string' || !TOKEN_NAME_PATTERN.test(unquoted(token))) return;
    const name = unquoted(token);
    const isKey = valueAt(code, index + 1) === ':';
    const isSetFromScript = valueAt(code, index - 1) === '(' && valueAt(code, index - 2) === SET_PROPERTY_CALL;
    if (isKey || isSetFromScript) given.add(name);
    const table = isKey ? defaultTableAround(code, index) : null;
    if (table) defaults[name] = table;
  });
  return { reads, given: [...given], defaults };
}

/**
 * Every token read in a kit, each with what gives it a value on a page that sets none.
 * @param {import('./modules').Kit} kit  from `readKit`
 * @returns {TokenRow[]} in file order, then line order
 * @complexity O(total source length + files x needs)
 * @example auditTokens(readKit()).filter((row) => !row.heldBy) // the reads nothing gives a value
 */
function auditTokens(kit) {
  const facts = Object.fromEntries(Object.keys(kit.modules).map((name) => [name, readTokens(kit.modules[name].source)]));
  return Object.keys(kit.modules).flatMap((name) => {
    const { reads, given } = facts[name];
    if (!reads.length) return [];
    // The file itself and everything loaded beneath it: the only tables sure to be on the page with it.
    const loadedWith = needsOrder(kit, [name]);
    return reads.map(({ token, line, hasFallback }) => {
      const home = loadedWith.find((needed) => facts[needed].defaults[token]);
      if (home) return { token, module: name, line, heldBy: 'default', home, table: facts[home].defaults[token] };
      if (hasFallback) return { token, module: name, line, heldBy: 'fallback', home: null, table: null };
      return { token, module: name, line, heldBy: given.includes(token) ? 'own' : null, home: null, table: null };
    });
  });
}

/**
 * The reads nothing gives a value, each as a sentence that names the cause and the fix.
 * @param {import('./modules').Kit} kit
 * @returns {{module: string, line: number, token: string, message: string}[]}
 */
function tokensWithoutDefault(kit) {
  const tablesOf = (token) => Object.keys(kit.modules).filter((name) => readTokens(kit.modules[name].source).defaults[token]);
  return auditTokens(kit)
    .filter((row) => !row.heldBy)
    .map(({ module, line, token }) => {
      const elsewhere = tablesOf(token);
      const cause = elsewhere.length ? `its default is in kit/${elsewhere[0]}.js, which this file does not need, so a selection can load this file without it` : 'no default table lists it';
      const fix = elsewhere.length ? `add \`${elsewhere[0]}\` to this file's @needs (or to a file it needs)` : `add it to the ${DEFAULT_TABLE_SUFFIX} table of the layer that owns it, or read it as var(${token}, <fallback>)`;
      return { module, line, token, message: `reads ${token} with no value on a page that sets none: ${cause}. Fix: ${fix}.` };
    });
}

/**
 * The audit as one line per token: who reads it and where its value comes from.
 * @param {TokenRow[]} rows  from `auditTokens`
 * @returns {{token: string, readers: string[], source: string}[]} sorted by token
 */
function summarizeTokens(rows) {
  const describe = (row) => (row.heldBy === 'default' ? `${row.table} in kit/${row.home}.js` : row.heldBy === 'own' ? 'set by the file that reads it' : row.heldBy === 'fallback' ? 'fallback where it is read' : 'NOTHING');
  const byToken = new Map();
  rows.forEach((row) => {
    const entry = byToken.get(row.token) || { token: row.token, readers: new Set(), sources: new Set() };
    entry.readers.add(row.module);
    entry.sources.add(describe(row));
    byToken.set(row.token, entry);
  });
  return [...byToken.values()].sort((first, second) => first.token.localeCompare(second.token)).map(({ token, readers, sources }) => ({ token, readers: [...readers], source: [...sources].join('; ') }));
}

module.exports = { readTokens, auditTokens, tokensWithoutDefault, summarizeTokens, DEFAULT_TABLE_SUFFIX };
