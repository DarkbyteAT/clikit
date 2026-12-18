/**
 * modules: the kit as a graph of files that say what they need, so any part of it can be imported alone.
 *
 * A kit file declares itself in its opening comment:
 *
 *     @layer models          one of the layers in kit/layers.json
 *     @needs core rng        the kit files it uses directly (names are paths under kit/ without ".js")
 *     @optional theme        files it uses only when the page happens to have loaded them, and works without;
 *                            they are never loaded on its behalf and may sit in any layer
 *     @page <what it reads>  the file cannot load without a page (it reads the page as it loads, and throws or
 *                            defines nothing where there is none), so a script made from a selection runs it, and
 *                            every file that needs it, only where a page loaded that script
 *     @libraries preact htm  the third-party libraries it reads off the page, each by the global name its script
 *                            defines; kit/libraries.json says which script that is and what it needs first
 *
 * A name many files add to (`Kit.body`, `Kit.ui`, `Kit.figure`) belongs to no one file, so a use is resolved by
 * what it names:
 *   a member (`Kit.ui.Meter`)        resolves to the file that adds that member, whoever else defines the name
 *   the name itself (`!Kit.ui`,      is satisfied by a declared need that defines any part of it: such a file
 *   `Kit.ui(ctx)`, adding to it)     creates the name or itself rests on one that does. When no need does, the
 *                                    check reports `undeclared-use` and names every file that defines part of it
 * A member no file adds by name (it is made inside a value the check cannot read) counts as a use of the name itself.
 *
 * Owns:  reading those declarations (`readKit`), the load order of any selection (`loadOrder`), the repair of an
 *        order that already exists (`needsOrder`), the rules that keep the graph honest (`checkKit`), one
 *        self-contained script for a selection, for a page and for a process without one (`bundle`), the type
 *        declarations that go beside it (`declarations`), running that script in this process (`load`) and the
 *        third-party scripts a page loads before a selection (`libraries`).
 * Does not own: what a layer means (kit/layers.json and kit/README.md), the demo page's script tags
 *        (tools/dev/project.js) or the kit's own unit tests, which load files into a shared sandbox.
 *
 * This file is what `require('clikit')` returns, so it is the whole of what a project that imports the kit calls.
 * It also hands on the source reader's `tokenize`, `readSource` and `importsOf` (tools/dev/source.js), with which
 * such a project reads its own ES modules. The files an importer needs are the `files` list of package.json.
 *
 * Runs on Node or Bun and needs no browser. Tested by tools/test-modules.js.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { tokenize, readSource, valueAt, objectMembers, functionAt, bodyEndIndex, kitExports, importsOf } = require('./source');

/** The kit folder of this checkout: the default for every function that takes `kitDirectory`. */
const DEFAULT_KIT_DIRECTORY = path.join(__dirname, '..', '..', 'kit');
/** The ordered layer table, lowest first, relative to the kit folder. */
const LAYERS_FILE = 'layers.json';
/** The table of third-party libraries the kit ships, relative to the kit folder. A kit folder without one ships none. */
const LIBRARIES_FILE = 'libraries.json';
/** How a row of that table is written: quoted by the error for a row that is not one. */
const LIBRARY_ROW_SHAPE = '{ "global": "<the name the script defines on the page>", "file": "<its path from the folder that holds kit/>", "needs": ["<the globals it reads as it loads>"] }';
/** The module a finding about the library table is filed under: it is about no one kit file. */
const LIBRARY_TABLE = '(libraries)';
/** The file that creates the `Kit` object every other file adds to. */
const ROOT_MODULE = 'core';
/** The interface name of the `Kit` object itself: what a file uses merely by adding to the kit. */
const ROOT_INTERFACE = 'Kit';

/** A JavaScript identifier, as regular expression source. */
const IDENTIFIER = '[A-Za-z_$][\\w$]*';
/** A string literal that spells exactly the kit's name: the one string kept readable in a file's code (see `codeOnly`). */
const KIT_NAME_STRING = /^(['"`])Kit\1$/;
/** The tag by which a file's opening comment says it cannot load without a page; what follows it on the line is for the reader. */
const PAGE_TAG = /@page(?![\w-])/;
/** The name a generated script gives the page that loaded it. A kit file is a closed script and never reads this name. */
const PAGE_NAME = 'page';
/** Everything before the first line of code: the comment a file opens with, where declarations live. */
const OPENING_COMMENT = /^(?:\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/))*/;
/** Every mention of the kit object in code: `Kit` alone, `Kit.name` or `Kit.name.member` (a chain may break across lines at a dot). */
const KIT_MENTION = new RegExp(`\\bKit\\b(?:\\s*\\.\\s*(${IDENTIFIER})(?:\\s*\\.\\s*(${IDENTIFIER}))?)?`, 'g');
/** An assignment that follows a mention (`= value`), never a comparison or an arrow. */
const ASSIGNMENT_AFTER = /^\s*=(?![=>])/;
/** A property name given as a plain string literal, at the start of the text. */
const QUOTED_IDENTIFIER = new RegExp(`^(['"])(${IDENTIFIER})\\1`);
/** A whole string token that spells an identifier: the name in `Object.defineProperty(Kit, 'name', ...)`. */
const QUOTED_IDENTIFIER_TOKEN = new RegExp(`^(['"])(${IDENTIFIER})\\1$`);
/**
 * One entry of a destructuring pattern the check can read: `name`, `name: local` or either with a simple default.
 * Captures the name taken and the local name it is held under, when that differs.
 */
const PATTERN_ENTRY = new RegExp(`^(${IDENTIFIER})(?:\\s*:\\s*(${IDENTIFIER}))?(?:\\s*=[^{}()\\[\\]]*)?$`);
/** The tokens that spell a call of a method of `Object`, before its `(`: `Object.assign`, `Object.freeze`. */
const OBJECT_METHOD_TOKENS = 3;
/** The tokens of `Kit.name`: the word, the dot and the name. */
const NAME_CHAIN_TOKENS = 3;
/**
 * How many characters either side of a mention are read to tell what form it is. Longer than the longest prefix
 * a form has (`Object.defineProperty(` and the spacing around it); bounded so that reading a file stays linear.
 */
const CONTEXT_CHARACTERS = 80;
/** The rule that refuses a spelling the check cannot follow. */
const INDIRECT_USE = 'indirect-use';
/** The rule that refuses a kit file with no declaration: the check cannot pass on a file it knows nothing about. */
const UNDECLARED = 'undeclared';

/**
 * @typedef {Object} KitModule
 * @property {string} name        path under kit/ without ".js" (`dice`, `ui/logic`)
 * @property {string} file        absolute path
 * @property {string} source      the file's text
 * @property {?string} layer      the declared layer, or null when the file has not declared itself
 * @property {string[]} needs     the kit files it declares it uses directly
 * @property {string[]} optional  the kit files it uses only when they happen to be loaded
 * @property {boolean} readsPage  whether it declares `@page`: it cannot load without a page
 * @property {string[]} libraries the third-party libraries it declares it reads off the page, each by the global
 *                                name its script defines (`preact`, `htm`)
 * @property {string[]} provides  the interface names it defines: `Kit.dice` when it assigns the name, `Kit.net.guarded`
 *                                when it adds that member to a name (its own or another file's)
 * @property {string[]} creates   the names it assigns outright and does not take hold of first: the file a bare use
 *                                rests on. `Kit.x = Object.assign(Kit.x || {}, ...)` creates only when absent, and a
 *                                wrapper replaces what another file created, so neither is listed
 * @property {string[]} uses      the interface names its code refers to: `Kit.name.member` for a member read,
 *                                `Kit.name` for the name itself (asked about, called, added to or taken whole)
 * @property {string} code        the source, same length, with comments and the text of strings blanked (see `codeOnly`)
 * @property {Unfollowed[]} unfollowed  the places it reaches the kit by a spelling the check cannot follow
 * @property {TakenWhole[]} takenWhole  the places it takes hold of a whole `Kit.name`
 */

/**
 * @typedef {Object} TakenWhole
 * @property {number} line        1-based line in the file
 * @property {string} namespace   the name taken, as `Kit.name`
 * @property {?string} heldAs     the local name it is held under when it was destructured from Kit
 *                                (`const { ui: plainUi } = Kit`); null when it is stored or passed along
 */

/**
 * @typedef {Object} Unfollowed
 * @property {number} line      1-based line in the file
 * @property {string} spelling  what was written, in words a reader can search the line for
 * @property {string} fix       what to write instead
 * @property {string} [refusedBecause]  why the spelling is refused, when the check could follow it to a name
 */

/**
 * @typedef {Object} Layer
 * @property {string} id            the name files declare
 * @property {string} says          what the layer's vocabulary is, in one line
 * @property {boolean} needsBrowser false when every file in the layer must run without a browser
 */

/**
 * @typedef {Object} Library  one row of kit/libraries.json: a third-party script a page loads before the kit files that read it
 * @property {string} global   the name the script defines on the page's global object (`preactHooks`), which is
 *                             also the word a kit file declares it by under `@libraries`
 * @property {string} file     the script, as a path from the folder that holds the kit folder (the package root)
 * @property {string[]} needs  the libraries, by global, that must have loaded before it; none when the row names none
 * @property {string} [says]   what the library is, in one line
 */

/**
 * @typedef {Object} Kit
 * @property {string} directory
 * @property {Layer[]} layers                    lowest first
 * @property {Object<string, KitModule>} modules  by name
 * @property {Library[]} libraries               the third-party libraries the kit ships, in the table's order
 */

/** Lists every script under a folder, as paths relative to it without ".js", sorted. */
function listModuleNames(directory, prefix = '') {
  return fs
    .readdirSync(path.join(directory, prefix), { withFileTypes: true })
    .flatMap((entry) => {
      if (entry.isDirectory()) return listModuleNames(directory, `${prefix}${entry.name}/`);
      return entry.name.endsWith('.js') ? [`${prefix}${entry.name.slice(0, -'.js'.length)}`] : [];
    })
    .sort();
}

/** Reads one tag's words from a file's opening comment: `declared(comment, 'needs')` -> ['core', 'rng']. */
function declared(openingComment, tag) {
  const match = new RegExp(`@${tag}[ \\t]+([^\\n*]*)`).exec(openingComment);
  return match ? match[1].trim().split(/[\s,]+/).filter(Boolean) : [];
}

/** Replaces every character but line breaks with a space, so offsets and line numbers survive the blanking. */
const blank = (text) => text.replace(/[^\n]/g, ' ');

/** Offset of the `}` that closes a template expression whose code starts at `from` (the text's end when it never closes). */
function endOfTemplateExpression(text, from) {
  let depth = 1;
  // The tokenizer keeps strings, comments and nested templates whole, so only real braces are counted.
  const closing = tokenize(text.slice(from)).find((token) => {
    if (token.type === 'punct' && token.value === '{') depth += 1;
    if (token.type === 'punct' && token.value === '}') depth -= 1;
    return depth === 0;
  });
  return closing ? from + closing.start : text.length;
}

/** A template literal with its text blanked and the code inside each `${ ... }` kept, however deeply templates nest. */
function templateCode(template) {
  const pieces = [];
  let index = 0;
  while (index < template.length) {
    const expression = template.indexOf('${', index);
    const backslash = template.indexOf('\\', index);
    if (backslash !== -1 && (expression === -1 || backslash < expression)) {
      // An escaped character is text, even when it is `\$` in front of a brace.
      pieces.push(blank(template.slice(index, backslash + 2)));
      index = backslash + 2;
    } else if (expression === -1) {
      pieces.push(blank(template.slice(index)));
      index = template.length;
    } else {
      const end = endOfTemplateExpression(template, expression + 2);
      pieces.push(blank(template.slice(index, expression + 2)), codeOnly(template.slice(expression + 2, end)));
      index = end;
    }
  }
  return pieces.join('');
}

/**
 * A file's code and nothing else, at the same offsets: comments, regular expressions and the text of strings are
 * blanked, so a name mentioned in prose or in an error message is not counted as a use. Two things stay readable
 * because they reach the kit: the code inside a template literal's `${ ... }`, and a string that spells exactly
 * `Kit` (as in `window['Kit']`), which `kitMentions` then refuses.
 * @param {string} source
 * @returns {string} the same length as `source`, line breaks kept
 * @complexity O(length), plus the length of a template once more for each expression in it
 */
function codeOnly(source) {
  const KEPT = { ident: (text) => text, punct: (text) => text, number: (text) => text, template: (text) => (KIT_NAME_STRING.test(text) ? text : templateCode(text)), string: (text) => (KIT_NAME_STRING.test(text) ? text : blank(text)) };
  let end = 0;
  const pieces = tokenize(source).flatMap((token) => {
    const gap = source.slice(end, token.start);
    end = token.end;
    return [gap, (KEPT[token.type] || blank)(token.value)];
  });
  return [...pieces, source.slice(end)].join('');
}

/**
 * The forms of a mention that are not a plain `Kit.name` read, first match wins. `before` and `after` are the code
 * either side of the mention; `isRoot` says the file is the one that creates Kit.
 *   sound: the form needs no finding (`definitionsIn` or the mention itself already accounts for it)
 *   else:  the spelling cannot be followed, with what to write instead
 */
const BARE_KIT_FORMS = [
  { is: (before, after) => /['"`]$/.test(before) && /^['"`]/.test(after), spelling: "the string 'Kit' (as in window['Kit'])", fix: 'write Kit.name' },
  { is: (before, after, isRoot) => isRoot && /^\s*=(?![=>])/.test(after), sound: true },
  { is: (before, after) => /^\s*=(?![=>])/.test(after), spelling: 'an assignment to Kit itself (a second kit object)', fix: 'only kit/core.js creates Kit; add to it with Kit.name = ...' },
  { is: (before, after) => /Object\.assign\(\s*$/.test(before) && /^\s*,\s*\{/.test(after), sound: true },
  { is: (before) => /Object\.assign\(\s*$/.test(before), spelling: 'Object.assign(Kit, ...) with something other than an object literal', fix: 'write Object.assign(Kit, { name, ... }) or Kit.name = ...' },
  { is: (before, after, isRoot, sourceAfter) => /Object\.defineProperty\(\s*$/.test(before) && QUOTED_IDENTIFIER.test(sourceAfter.replace(/^\s*,\s*/, '')), sound: true },
  { is: (before) => /Object\.defineProperty\(\s*$/.test(before), spelling: 'Object.defineProperty(Kit, ...) with a name that is not a plain string', fix: "give the name as a string literal, as in Object.defineProperty(Kit, 'name', ...)" },
  { is: (before, after) => /^\s*\[/.test(after), spelling: 'computed access (Kit[...])', fix: 'write Kit.name' },
  { is: (before, after) => /^\s*\?\./.test(after), spelling: 'optional access (Kit?.name)', fix: 'write Kit.name; Kit always exists once core has loaded' },
  { is: (before) => /\}\s*=\s*$/.test(before), spelling: 'a destructuring pattern the check cannot read ({ ... } = Kit)', fix: 'list plain names, as in const { name } = Kit, or write Kit.name' },
  { is: () => true, spelling: 'bare Kit (stored under another name, or passed along)', fix: 'write Kit.name at each use, or const { name } = Kit' },
];

/**
 * Code that can reach the kit without the word `Kit` appearing where the check can read it: the text is built or
 * run at run time. No kit file needs either, so they are refused outright instead of guessed at.
 */
const OPAQUE_FORMS = [
  { pattern: /\beval\b|\bFunction\s*\(/g, spelling: 'code run from a string (eval or Function)', fix: 'write the code as code, so the check can read what it uses' },
  { pattern: /\b(?:window|globalThis|self)\s*\[/g, spelling: 'computed access to the global object (window[...])', fix: 'write window.name, so the check can see the name is not Kit' },
];

/** Where a file's code uses one of the `OPAQUE_FORMS`. @returns {Unfollowed[]} */
const opaqueUses = (code) => OPAQUE_FORMS.flatMap(({ pattern, spelling, fix }) => [...code.matchAll(pattern)].map((match) => ({ line: code.slice(0, match.index).split('\n').length, spelling, fix })));

/** Is a whole `Kit.name` only being asked about (is it there, what is it), called, defined or added to, and not taken away? */
const isNamespaceLeftInPlace = (before, after) =>
  /^\s*\(/.test(after) || // called
  /^\s*=(?![=>])/.test(after) || // defined
  /Object\.(?:assign|defineProperty)\(\s*$/.test(before) || // added to
  /(?:!|\btypeof\s)\s*$/.test(before) || // `!Kit.name`, `typeof Kit.name`
  /^\s*(?:&&|\?(?!\.)|[!=]==?)/.test(after) || // `Kit.name && ...`, `Kit.name ? ...`, `Kit.name === ...`
  (/\b(?:if|while)\s*\(\s*$/.test(before) && /^\s*\)/.test(after)); // `if (Kit.name)`

/**
 * The entries of a destructuring pattern, when the mention at `index` is the value of one (`{ a, b: c } = Kit`).
 * @returns {?{name: string, local: string}[]} what is taken and the local name each is held under; null when the
 *   mention is not destructured or the pattern is one the check cannot read
 */
function destructuredEntries(code, index) {
  const assignment = /\}\s*=\s*$/.exec(code.slice(Math.max(0, index - CONTEXT_CHARACTERS), index));
  if (!assignment) return null;
  const close = Math.max(0, index - CONTEXT_CHARACTERS) + assignment.index;
  // The nearest `{` opens the pattern unless patterns nest, and then a `}` is left inside and no entry reads.
  const texts = code.slice(code.lastIndexOf('{', close) + 1, close).split(',').map((entry) => entry.trim()).filter(Boolean);
  const entries = texts.map((entry) => PATTERN_ENTRY.exec(entry)).map((match) => match && { name: match[1], local: match[2] || match[1] });
  return texts.length && entries.every(Boolean) ? entries : null;
}

/** Escapes a name for use inside a regular expression (a JavaScript identifier may hold `$`). */
const escapeForPattern = (name) => name.replace(/[$]/g, '\\$&');

/**
 * Is this mention the read inside `Kit.name = Kit.name || {}` or `Kit.name = Object.assign(Kit.name || {}, ...)`?
 * That read asks for nothing: the statement makes the name when it is absent, so it is a definition, not a use.
 */
const isCreatedWhenAbsent = (name, before, after) => /^\s*\|\|/.test(after) && new RegExp(`\\bKit\\.${escapeForPattern(name)}\\s*=\\s*(?:Object\\.assign\\(\\s*)?$`).test(before);

/** Members copied onto a name from something other than an object literal: what they are is not in the text. */
const UNREAD_ADDITION = {
  is: (before, after) => /Object\.assign\(\s*$/.test(before) && !/^\s*,\s*\{/.test(after),
  spelling: 'Object.assign(Kit.name, ...) with something other than an object literal',
  fix: 'write Object.assign(Kit.name, { member, ... }) or Kit.name.member = ...',
};

/**
 * A name read off the global object (`window.Kit.name`). The name is plain to read, so the use is counted, but
 * only a page's own script tags leave `Kit` on the global object: a generated script keeps it to itself (see
 * `bundle`), and a file that looked for it there would find nothing, or another kit.
 */
const OFF_THE_GLOBAL_OBJECT = {
  is: (before) => /\b(?:window|globalThis|self)\s*\.\s*$/.test(before),
  spelling: 'the global object (window.Kit.name)',
  refusedBecause: 'where a bundle does not put Kit',
  fix: 'write Kit.name',
};

/**
 * Reads every mention of the kit in a file's code: which interface names it uses, and where it reaches the kit
 * by a spelling that cannot be followed to a name. A definition is not a use: `Kit.name = ...` is read by
 * `definitionsIn`, and `Kit.name.member = ...` uses only the name it adds to, which has to exist.
 * @param {string} code    from `codeOnly`
 * @param {string} source  the file's text, for the one thing read from a string: a defined property's name
 * @param {boolean} isRoot is this the file that creates Kit?
 * @returns {{uses: string[], unfollowed: Unfollowed[], takenWhole: TakenWhole[]}}
 * @complexity O(mentions x CONTEXT_CHARACTERS)
 */
function kitMentions(code, source, isRoot) {
  const uses = [];
  const unfollowed = [];
  const takenWhole = [];
  [...code.matchAll(KIT_MENTION)].forEach((mention) => {
    const [text, name, member] = mention;
    const end = mention.index + text.length;
    const before = code.slice(Math.max(0, mention.index - CONTEXT_CHARACTERS), mention.index);
    const after = code.slice(end, end + CONTEXT_CHARACTERS);
    // Counted only for the few mentions that are reported: counting for every mention would re-read the file each time.
    const lineOfMention = () => code.slice(0, mention.index).split('\n').length;
    const whole = name ? `Kit.${name}` : ROOT_INTERFACE;
    const isAssigned = ASSIGNMENT_AFTER.test(after);
    // A bare `window.Kit` outside the root file is refused further down, as a second kit object or as Kit passed along.
    if (name && !isRoot && OFF_THE_GLOBAL_OBJECT.is(before)) unfollowed.push({ line: lineOfMention(), spelling: OFF_THE_GLOBAL_OBJECT.spelling, fix: OFF_THE_GLOBAL_OBJECT.fix, refusedBecause: OFF_THE_GLOBAL_OBJECT.refusedBecause });
    if (member) return uses.push(isAssigned ? whole : `${whole}.${member}`);
    if (name && (isAssigned || isCreatedWhenAbsent(name, before, after))) return null;
    // Destructuring names what it takes, so each name is a use of its own and the whole is not.
    const entries = name && isNamespaceLeftInPlace(before, after) ? null : destructuredEntries(code, mention.index);
    if (entries && name) return uses.push(...entries.map((entry) => `${whole}.${entry.name}`));
    if (entries) {
      // A name destructured from Kit is that whole name, held under a local name from here on.
      uses.push(...entries.map((entry) => `Kit.${entry.name}`));
      return takenWhole.push(...entries.map((entry) => ({ line: lineOfMention(), namespace: `Kit.${entry.name}`, heldAs: entry.local })));
    }
    if (name) {
      uses.push(whole);
      if (UNREAD_ADDITION.is(before, after)) unfollowed.push({ line: lineOfMention(), spelling: UNREAD_ADDITION.spelling, fix: UNREAD_ADDITION.fix });
      return isNamespaceLeftInPlace(before, after) || takenWhole.push({ line: lineOfMention(), namespace: whole, heldAs: null });
    }
    const form = BARE_KIT_FORMS.find((candidate) => candidate.is(before, after, isRoot, source.slice(end, end + CONTEXT_CHARACTERS)));
    return form.sound || unfollowed.push({ line: lineOfMention(), spelling: form.spelling, fix: form.fix });
  });
  return { uses, unfollowed, takenWhole };
}

/**
 * Reads the kit name that starts at a code token: `Kit`, `Kit.name` or `Kit.name.member`.
 * @param {Object[]} tokens  the file's code tokens, from `readSource`
 * @param {number} index
 * @returns {?{name: ?string, member: ?string, next: number}} `next` is the index of the token after the chain;
 *   null when the token is not the word `Kit`
 */
function kitChainAt(tokens, index) {
  const token = tokens[index];
  if (!token || token.type !== 'ident' || token.value !== ROOT_INTERFACE) return null;
  const partAfter = (at) => (valueAt(tokens, at) === '.' && tokens[at + 1] && tokens[at + 1].type === 'ident' ? tokens[at + 1].value : null);
  const name = partAfter(index + 1);
  const member = name ? partAfter(index + NAME_CHAIN_TOKENS) : null;
  return { name, member, next: index + 1 + (name ? 2 : 0) + (member ? 2 : 0) };
}

/**
 * The arguments of the call whose `(` is at `openIndex`.
 * @returns {number[][]} one `[first token, one past the last token]` pair per argument; none when the call never closes
 */
function callArguments(tokens, openIndex) {
  const closeIndex = tokens[openIndex].mate;
  if (closeIndex === undefined) return [];
  const inside = Array.from({ length: closeIndex - openIndex - 1 }, (unused, offset) => openIndex + 1 + offset);
  // Only commas directly inside this call separate its arguments; one inside a nested bracket belongs to that bracket.
  const edges = [openIndex, ...inside.filter((index) => tokens[index].value === ',' && tokens[index].parent === openIndex), closeIndex];
  return edges.slice(0, -1).map((edge, position) => [edge + 1, edges[position + 1]]).filter(([start, finish]) => start < finish);
}

/** The top-level keys of every object literal among some call arguments: what `Object.assign(target, { a, b })` adds. */
const literalKeys = (tokens, callArgumentList) =>
  callArgumentList.filter(([start]) => tokens[start].value === '{' && tokens[start].mate !== undefined).flatMap(([start]) => objectMembers(tokens, start).map((member) => member.name));

/** Is the token at `index` the `(` of a call of `Object.<method>`? */
const isObjectMethodCall = (tokens, index, method) => valueAt(tokens, index) === '(' && valueAt(tokens, index - 1) === method && valueAt(tokens, index - 2) === '.' && valueAt(tokens, index - OBJECT_METHOD_TOKENS) === 'Object';

/**
 * Reads the value assigned to `Kit.name`: the members it brings, and whether it makes the name outright.
 * @param {Object[]} tokens
 * @param {number} valueIndex  index of the value's first token
 * @param {string} name        the name being assigned
 * @returns {{isOutright: boolean, keys: string[]}} `isOutright` is false for `Kit.name || {}` and
 *   `Object.assign(Kit.name || {}, ...)`, which keep what is already there
 */
function assignedValue(tokens, valueIndex, name) {
  const keepsWhatIsThere = (at) => {
    const chain = kitChainAt(tokens, at);
    return Boolean(chain) && chain.name === name && !chain.member && valueAt(tokens, chain.next) === '||';
  };
  if (keepsWhatIsThere(valueIndex)) return { isOutright: false, keys: [] };
  if (valueAt(tokens, valueIndex) === '{') return { isOutright: true, keys: literalKeys(tokens, [[valueIndex]]) };
  const callOpen = valueIndex + OBJECT_METHOD_TOKENS;
  if (isObjectMethodCall(tokens, callOpen, 'freeze')) return { isOutright: true, keys: literalKeys(tokens, callArguments(tokens, callOpen).slice(0, 1)) };
  if (!isObjectMethodCall(tokens, callOpen, 'assign')) return { isOutright: true, keys: [] };
  const [target, ...sources] = callArguments(tokens, callOpen);
  return { isOutright: !(target && keepsWhatIsThere(target[0])), keys: literalKeys(tokens, sources) };
}

/**
 * The interface names a file defines, read from its tokens so that an object literal is followed to its own
 * closing brace however many lines and nested literals it holds:
 *
 *     Kit.name = { a, b }                              Kit.name (outright), Kit.name.a, Kit.name.b
 *     Kit.name = Object.assign(Kit.name || {}, { a })  Kit.name (only when absent), Kit.name.a
 *     Kit.name = Object.assign(wrapper, original)      Kit.name (outright)
 *     Kit.name.a = ...                                 Kit.name.a
 *     Object.assign(Kit.name, { a })                   Kit.name.a
 *     Object.assign(Kit, { name })                     Kit.name (outright)
 *     Object.defineProperty(Kit, 'name', ...)          Kit.name (outright); on `Kit.name`, Kit.name.<property>
 *
 * @param {string} source  the file's text
 * @returns {{provides: string[], outright: string[]}} every name defined, in source order, and those of them
 *   (`Kit.name` only) the file makes outright
 * @complexity O(tokens), plus the tokens of each defining call once more
 */
function definitionsIn(source) {
  const tokens = readSource(source).code;
  const provides = new Set();
  const outright = new Set();
  const define = (name, isOutright) => {
    provides.add(name);
    if (isOutright) outright.add(name);
  };
  tokens.forEach((token, index) => {
    const chain = kitChainAt(tokens, index);
    if (!chain) return;
    const whole = chain.name ? `Kit.${chain.name}` : ROOT_INTERFACE;
    // A member of Kit itself is a name of its own; a member of `Kit.name` is one more level down.
    const memberOf = (key) => `${whole}.${key}`;
    if (valueAt(tokens, chain.next) === '=' && chain.member) return define(memberOf(chain.member), false);
    if (valueAt(tokens, chain.next) === '=' && chain.name) {
      const value = assignedValue(tokens, chain.next + 1, chain.name);
      define(whole, value.isOutright);
      return value.keys.forEach((key) => define(memberOf(key), false));
    }
    // From here on the mention is the first argument of a call that adds to it, or it defines nothing.
    if (chain.member || valueAt(tokens, chain.next) !== ',') return null;
    if (isObjectMethodCall(tokens, index - 1, 'assign')) return literalKeys(tokens, callArguments(tokens, index - 1).slice(1)).forEach((key) => define(memberOf(key), !chain.name));
    const property = isObjectMethodCall(tokens, index - 1, 'defineProperty') && tokens[chain.next + 1] && tokens[chain.next + 1].type === 'string' && QUOTED_IDENTIFIER_TOKEN.exec(tokens[chain.next + 1].value);
    return property ? define(memberOf(property[2]), !chain.name) : null;
  });
  return { provides: [...provides], outright: [...outright] };
}

/**
 * Describes one kit file: what it declares, what it defines and what it refers to.
 * @param {string} name       path under the kit folder without ".js"
 * @param {string} directory  the kit folder
 * @returns {KitModule}
 */
function describeModule(name, directory) {
  const file = path.join(directory, `${name}.js`);
  const source = fs.readFileSync(file, 'utf8');
  const openingComment = OPENING_COMMENT.exec(source)[0];
  const code = codeOnly(source);
  const isRoot = name === ROOT_MODULE;
  const definitions = definitionsIn(source);
  const mentions = kitMentions(code, source, isRoot);
  const { uses: referenced, takenWhole } = mentions;
  const unfollowed = [...mentions.unfollowed, ...opaqueUses(code)];
  const provides = isRoot ? [...definitions.provides, ROOT_INTERFACE] : definitions.provides;
  // A file that takes hold of a name and then assigns it is replacing what another file made, not making it.
  const taken = new Set(takenWhole.map((take) => take.namespace));
  const creates = [...definitions.outright.filter((defined) => !taken.has(defined)), ...(isRoot ? [ROOT_INTERFACE] : [])];
  // Any file that touches the kit at all uses the object itself, which the root file creates.
  const uses = [...new Set(/\bKit\b/.test(code) ? [ROOT_INTERFACE, ...referenced] : referenced)];
  return { name, file, source, layer: declared(openingComment, 'layer')[0] || null, needs: declared(openingComment, 'needs'), optional: declared(openingComment, 'optional'), readsPage: PAGE_TAG.test(openingComment), libraries: declared(openingComment, 'libraries'), provides, creates, uses, code, unfollowed, takenWhole };
}

/**
 * Reads a kit folder's table of third-party libraries.
 * @param {string} kitDirectory
 * @returns {Library[]} in the table's order, each with its `needs` as a list; none when the folder has no table
 * @throws when the table is not a list, a row is not a library or two rows define one global, naming the row and the fix
 * @complexity O(rows squared): each row is looked for among those before it, in a table of a handful
 */
function readLibraryTable(kitDirectory) {
  const file = path.join(kitDirectory, LIBRARIES_FILE);
  if (!fs.existsSync(file)) return [];
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rows)) throw new Error(`modules: kit/${LIBRARIES_FILE} is not a list; fix: write it as [${LIBRARY_ROW_SHAPE}]`);
  const isLibrary = (row) => Boolean(row) && typeof row.global === 'string' && typeof row.file === 'string' && (row.needs === undefined || Array.isArray(row.needs));
  rows.forEach((row, index) => {
    if (!isLibrary(row)) throw new Error(`modules: row ${index + 1} of kit/${LIBRARIES_FILE} is not a library; fix: write it as ${LIBRARY_ROW_SHAPE}`);
    const firstIndex = rows.findIndex((other) => isLibrary(other) && other.global === row.global);
    // Two scripts that define one global cannot both be meant: which one a page loads would depend on the row order.
    if (firstIndex < index) throw new Error(`modules: row ${index + 1} of kit/${LIBRARIES_FILE} defines "${row.global}", which row ${firstIndex + 1} already defines; fix: keep one row for each global`);
  });
  return rows.map((row) => ({ ...row, needs: row.needs || [] }));
}

/**
 * Reads a kit folder: its layer table, its table of third-party libraries and every file's declarations.
 * @param {string} [kitDirectory]
 * @returns {Kit}
 * @complexity O(total source length)
 */
function readKit(kitDirectory = DEFAULT_KIT_DIRECTORY) {
  const layers = JSON.parse(fs.readFileSync(path.join(kitDirectory, LAYERS_FILE), 'utf8'));
  const modules = Object.fromEntries(listModuleNames(kitDirectory).map((name) => [name, describeModule(name, kitDirectory)]));
  return { directory: kitDirectory, layers, modules, libraries: readLibraryTable(kitDirectory) };
}

/**
 * Walks files depth first so that each is listed after everything it needs, and after whatever else `placedFirst`
 * asks to have ahead of it.
 * @param {Kit} kit
 * @param {string[]} names  the files to start from, in the order they are walked
 * @param {function(KitModule, function(string): boolean): string[]} placedFirst  the files, beyond its needs, to
 *   list ahead of a file; it is handed a test for "is this file being walked right now"
 * @returns {string[]} lowest first
 * @throws when a name is unknown, a file has not declared its layer, or files need each other in a circle
 * @complexity O(files + needs) walked, plus what `placedFirst` costs per file
 */
function restingOrder(kit, names, placedFirst) {
  const ordered = [];
  const state = new Map(); // name -> 'visiting' | 'done'
  const isBeingWalked = (name) => state.get(name) === 'visiting';
  const visit = (name, trail) => {
    const module = kit.modules[name];
    if (!module) throw new Error(`modules: there is no kit file "${name}"${trail.length ? ` (needed by ${trail[trail.length - 1]})` : ''}. Names are paths under kit/ without ".js".`);
    if (state.get(name) === 'done') return;
    if (isBeingWalked(name)) throw new Error(`modules: files need each other in a circle: ${[...trail.slice(trail.indexOf(name)), name].join(' -> ')}. Move what both use into a file beneath them.`);
    if (!module.layer) throw new Error(`modules: kit/${name}.js has not declared itself${trail.length ? ` (needed by ${trail[trail.length - 1]})` : ''}. Add "@layer <layer>" and "@needs <files>" to its opening comment.`);
    state.set(name, 'visiting');
    module.needs.forEach((need) => visit(need, [...trail, name]));
    placedFirst(module, isBeingWalked).forEach((first) => visit(first, [...trail, name]));
    state.set(name, 'done');
    ordered.push(name);
  };
  names.forEach((name) => visit(name, []));
  return ordered;
}

/**
 * An order that already exists (a page's script tags), repaired by needs alone: the same files, plus any file
 * they need that the order left out, each moved only as far as it must to come after everything it needs. An
 * order that is already sound comes back unchanged. Optional files stay where the order put them: a page has
 * reasons of its own for its order (the shell lists the games loaded before it) that no declaration states.
 * @param {Kit} kit
 * @param {string[]} names  the files in their present order
 * @returns {string[]}
 * @throws when a name is unknown, a file has not declared its layer, or files need each other in a circle
 * @complexity O(files + needs) in the result
 * @example needsOrder(kit, ['core', 'dice', 'rng']) // ['core', 'rng', 'dice']
 */
const needsOrder = (kit, names) => restingOrder(kit, names, () => []);

/**
 * The files a selection needs, in an order where each comes after everything it needs. A file's `@optional`
 * files are never added, but one the selection holds anyway is placed before the file that optionally uses it,
 * so that file finds it however early it looks; needs win where the two disagree (an optional file that itself
 * rests on its user loads after it). Beyond that the files come in the order asked for.
 * @param {Kit} kit
 * @param {string[]} names  the files asked for
 * @returns {string[]}      those files and everything beneath them, lowest first
 * @throws when a name is unknown, a file in the selection has not declared its layer, or files need each other in a circle
 * @complexity O(files x needs) in the selection: each optional file's own needs are walked once
 * @example loadOrder(kit, ['dice']) // ['core', 'rng', 'dice']
 */
function loadOrder(kit, names) {
  const selected = new Set(needsOrder(kit, names));
  const beneath = new Map(); // name -> the file and everything it needs
  const restsOn = (name) => beneath.get(name) || beneath.set(name, needsOrder(kit, [name])).get(name);
  // Walking an optional file walks its needs. If one of them is still being walked, the optional file rests on
  // a file that has to finish first, so it cannot go ahead of it and keeps the place its own needs give it.
  const canGoFirst = (optional, isBeingWalked) => selected.has(optional) && !restsOn(optional).some(isBeingWalked);
  return restingOrder(kit, names, (module, isBeingWalked) => module.optional.filter((optional) => canGoFirst(optional, isBeingWalked)));
}

/** The names of every file that has declared its layer. */
const declaredNames = (kit) => Object.keys(kit.modules).filter((name) => kit.modules[name].layer);

/** The name a use belongs to: `Kit.net.guarded` -> `Kit.net`; `Kit.net` and `Kit` are their own. */
const wholeOf = (interfaceName) => interfaceName.split('.').slice(0, 2).join('.');

/**
 * @typedef {Object} DefinerIndex
 * @property {function(string): string[]} adding    interface name -> the files that define exactly that name
 *                                                  (`Kit.ui.Meter` -> ui/meter; `Kit.ui` -> ui, dev), sorted
 * @property {function(string): string[]} partOf    `Kit.name` -> the files that define the name or any member of it, sorted
 * @property {function(string): string[]} creating  `Kit.name` -> the files that make it outright, sorted
 */

/**
 * Who defines what, across the kit.
 * @param {Kit} kit
 * @returns {DefinerIndex}
 * @complexity O(interface names defined) to build; each lookup O(1)
 */
function definerIndex(kit) {
  const collect = (entriesOf) => {
    const filesByName = new Map();
    Object.values(kit.modules).forEach((module) => entriesOf(module).forEach((defined) => filesByName.set(defined, (filesByName.get(defined) || new Set()).add(module.name))));
    return (interfaceName) => [...(filesByName.get(interfaceName) || [])].sort();
  };
  return { adding: collect((module) => module.provides), partOf: collect((module) => module.provides.map(wholeOf)), creating: collect((module) => module.creates) };
}

/**
 * @typedef {Object} MissingNeed
 * @property {string} used          the interface name the code refers to
 * @property {string[]} candidates  the files that could satisfy it, none of which is declared
 * @property {boolean} isMember     true when `used` is a member some file adds by name
 */

/**
 * Resolves what one file's code refers to against what it declares.
 *
 * A member some file adds by name resolves to the files that add it. Anything else is a use of the name itself
 * (asked about, called, added to, taken whole, or a member made where the check cannot read): the file's own
 * definition satisfies it unless the file took hold of the name first, and otherwise a declared need or optional
 * file that defines any part of the name does. Such a use is counted to the declared file that creates the name;
 * when none does, to the declared files that define part of it, unless a member use already counts one of them.
 *
 * @param {KitModule} module
 * @param {DefinerIndex} definers
 * @returns {{credited: Map<string, string>, missing: MissingNeed[]}} `credited`: each declared file the code
 *   uses, with the first interface name that led to it; `missing`: uses no declared file satisfies, one per set of candidates
 * @complexity O(interface names the file uses x files that define each)
 */
function resolveUses(module, definers) {
  const isDeclared = (file) => module.needs.includes(file) || module.optional.includes(file);
  const held = new Set(module.takenWhole.map((take) => take.namespace));
  const credited = new Map();
  const credit = (files, used) => files.forEach((file) => credited.has(file) || credited.set(file, used));
  const missingByCandidates = new Map();
  const reportMissing = (used, candidates, isMember) => missingByCandidates.has(candidates.join(' ')) || missingByCandidates.set(candidates.join(' '), { used, candidates, isMember });
  const usesOfTheName = [];

  module.uses.forEach((used) => {
    const whole = wholeOf(used);
    const adders = used === whole ? [] : definers.adding(used);
    if (adders.includes(module.name)) return;
    if (adders.length) {
      const declaredAdders = adders.filter(isDeclared);
      if (declaredAdders.length) credit(declaredAdders, used);
      else reportMissing(used, adders, true);
      return;
    }
    if (definers.adding(whole).includes(module.name) && !held.has(whole)) return;
    const others = definers.partOf(whole).filter((file) => file !== module.name);
    const declaredOthers = others.filter(isDeclared);
    if (declaredOthers.length) usesOfTheName.push({ used, whole, files: declaredOthers });
    else if (others.length) reportMissing(used, others, false);
  });

  // After every member use is counted, so that a guard beside a member use adds nothing of its own.
  usesOfTheName.forEach(({ used, whole, files }) => {
    const creators = files.filter((file) => definers.creating(whole).includes(file));
    if (creators.length) credit(creators, used);
    else if (!files.some((file) => credited.has(file))) credit(files, used);
  });
  return { credited, missing: [...missingByCandidates.values()] };
}

/** The message of an `undeclared-use` finding: what is used, who defines it, and what to add. */
function describeMissing({ used, candidates, isMember }, definers) {
  if (candidates.length === 1) return `refers to ${used}, defined in kit/${candidates[0]}.js, without declaring it: add "${candidates[0]}" to @needs (or stop using it)`;
  if (isMember) return `refers to ${used}, which ${candidates.join(', ')} each define, and declares none of them: add the one it uses to @needs`;
  const creators = definers.creating(wholeOf(used));
  const hint = creators.length ? ` (${creators.map((creator) => `kit/${creator}.js`).join(' and ')} create${creators.length === 1 ? 's' : ''} it)` : '';
  return `refers to ${wholeOf(used)}, which ${candidates.join(', ')} each define part of, and declares none of them: add the one it rests on to @needs${hint}`;
}

/** Does a file's code read a member through a local name (`local.member`, `local[...]`, `{ ... } = local`)? */
const readsMemberThrough = (code, local) => new RegExp(`(?<![\\w$.])${escapeForPattern(local)}\\s*(?:\\?\\.|\\.|\\[)|\\}\\s*=\\s*${escapeForPattern(local)}(?![\\w$])`).test(code);

/**
 * The places a file takes hold of a whole name that several other files define parts of, in a way that hides
 * which of them it uses: stored or passed along, or held under a local name that a member is then read through.
 * A name held under a local name and only called or handed on is a use of the name itself (`resolveUses`).
 * @returns {{line: number, message: string}[]}
 */
function hiddenTakes(module, definers) {
  return module.takenWhole.flatMap(({ line, namespace, heldAs }) => {
    const others = definers.partOf(namespace).filter((definer) => definer !== module.name);
    if (others.length <= 1) return [];
    const where = `kit/${module.name}.js:${line}`;
    const why = `${others.join(', ')} each define part of it, so the check cannot tell which it uses: write ${namespace}.member at each use, or const { member } = ${namespace}`;
    if (!heldAs) return [{ line, message: `takes ${namespace} whole at ${where} (stores it under another name, or passes it along), and ${why}` }];
    return readsMemberThrough(module.code, heldAs) ? [{ line, message: `holds ${namespace} under the name "${heldAs}" at ${where} and reads a member through it, and ${why}` }] : [];
  });
}

/** Identifiers that only exist in a browser page (or come from the page's 3D and physics libraries). */
const BROWSER_ONLY = new Set(['document', 'navigator', 'requestAnimationFrame', 'THREE', 'CANNON']);
/** The names of the global object: a browser-only name reached through one of them is still the page's. */
const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self']);
/** The tokens a name being bound sits between, in a parameter list: `(a, { b, c: d }, [e], ...f) =>`. */
const BEFORE_A_BINDING = new Set(['(', ',', '{', '[', ':', '...']);
const AFTER_A_BINDING = new Set([')', ',', '}', ']', '=']);

/** Words that take a bracketed head and then a block without being a method: `if (document) {` binds nothing. */
const BLOCK_HEAD_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'with', 'catch']);

/**
 * Describes the method written in shorthand whose name is the token at `index`: `name(a, b) { ... }` in an object
 * literal or a class, getters and setters included. `functionAt` reads function expressions, declarations and
 * arrows; a shorthand method has no keyword or arrow to find it by, only a name, a parameter list and a block.
 * @param {Object[]} tokens
 * @param {number} index
 * @returns {?{paramsOpen: number, paramsClose: number, bodyOpen: number, bodyStart: number, isArrow: boolean}}
 *   the same shape `functionAt` gives, or null when the token does not name such a method
 */
function shorthandMethodAt(tokens, index) {
  const name = tokens[index];
  const paramsOpen = index + 1;
  if (name.type !== 'ident' || BLOCK_HEAD_KEYWORDS.has(name.value) || valueAt(tokens, paramsOpen) !== '(') return null;
  const paramsClose = tokens[paramsOpen].mate;
  // A call is never followed by a block; a parameter list always is.
  if (paramsClose === undefined || valueAt(tokens, paramsClose + 1) !== '{' || tokens[paramsClose + 1].mate === undefined) return null;
  return { paramsOpen, paramsClose, bodyOpen: paramsClose + 1, bodyStart: paramsClose + 1, isArrow: false };
}

/**
 * The names a function's parameters bind, read from its tokens.
 * @param {Object[]} tokens
 * @param {Object} shape  from `functionAt`
 * @returns {string[]}
 */
function parameterNames(tokens, shape) {
  if (shape.paramsOpen === shape.paramsClose) return [tokens[shape.paramsOpen].value]; // `name => ...`
  return callArguments(tokens, shape.paramsOpen).flatMap(([start, finish]) => {
    const indexes = Array.from({ length: finish - start }, (unused, offset) => start + offset);
    // A default value (`title = document.title`) reads names, it binds none: stop at the parameter's own `=`.
    const defaultAt = indexes.find((index) => tokens[index].value === '=' && tokens[index].parent === shape.paramsOpen);
    return indexes
      .filter((index) => defaultAt === undefined || index < defaultAt)
      .filter((index) => tokens[index].type === 'ident' && BEFORE_A_BINDING.has(valueAt(tokens, index - 1)) && AFTER_A_BINDING.has(valueAt(tokens, index + 1)))
      .map((index) => tokens[index].value);
  });
}

/**
 * Where a file's code mentions one of some global names as the page's own. A parameter that happens to carry such
 * a name (a database row called `document`) is the function's own, for as far as that function reaches, whether
 * the function is an arrow, a declaration, an expression or a method written in shorthand, and a property of
 * something else (`entry.document`) is not the page's.
 * @param {Object[]} tokens   the file's code tokens, from `readSource`
 * @param {Set<string>} names the global names looked for
 * @returns {number[]} the index of each such token, in source order
 * @complexity O(tokens x functions whose parameters carry one of the names)
 */
function globalNameIndexes(tokens, names) {
  const isNamed = (token) => token.type === 'ident' && names.has(token.value);
  if (!tokens.some(isNamed)) return [];
  const shadows = tokens.flatMap((token, index) => {
    const shape = functionAt(tokens, index) || shorthandMethodAt(tokens, index);
    if (!shape) return [];
    const reach = { from: shape.paramsOpen, to: bodyEndIndex(tokens, shape) };
    return parameterNames(tokens, shape).filter((name) => names.has(name)).map((name) => ({ name, ...reach }));
  });
  return tokens.flatMap((token, index) => {
    if (!isNamed(token)) return [];
    const isPropertyOfSomethingElse = valueAt(tokens, index - 1) === '.' && !GLOBAL_OBJECTS.has(valueAt(tokens, index - 2));
    const isParameter = shadows.some((shadow) => shadow.name === token.value && index >= shadow.from && index < shadow.to);
    return isPropertyOfSomethingElse || isParameter ? [] : [index];
  });
}

/**
 * Where a file's code reads a browser-only global (see `globalNameIndexes` for what is not one).
 * @param {string} source  the file's text
 * @returns {{name: string, line: number}[]} in source order
 * @complexity O(tokens x functions whose parameters carry a browser-only name)
 */
function browserGlobalsRead(source) {
  const tokens = readSource(source).code;
  return globalNameIndexes(tokens, BROWSER_ONLY).map((index) => ({ name: tokens[index].value, line: tokens[index].line }));
}

/** The words that make the name after them the file's own: `const name`, `function name`. */
const BINDING_KEYWORDS = new Set(['const', 'let', 'var', 'function', 'class']);

/**
 * How a file comes by a name that is also a library's global, at one of the tokens `globalNameIndexes` found:
 *
 *     page   read off the page: `window.name`, or taken from the global object by a pattern (`const { name } = window`)
 *     own    bound by the file itself: declared (`const name`), or taken from anything else by a pattern
 *     none   a key, which names a property and reads nothing: `{ name: value }`
 *     bare   the name alone: the page's global, unless the file binds that name itself somewhere
 *
 * @param {Object[]} tokens  the file's code tokens
 * @param {number} index
 * @returns {('page'|'own'|'none'|'bare')}
 */
function libraryNameKind(tokens, index) {
  const before = valueAt(tokens, index - 1);
  // A property of anything but the global object has already been left out, so a dot here is `window.name`.
  if (before === '.') return 'page';
  if (BINDING_KEYWORDS.has(before)) return 'own';
  const startsAnEntry = before === '{' || before === ',';
  const isKey = startsAnEntry && valueAt(tokens, index + 1) === ':';
  const braceOpen = tokens[index].parent;
  const braceClose = braceOpen >= 0 && tokens[braceOpen].value === '{' ? tokens[braceOpen].mate : undefined;
  // `{ ... } = source` is a pattern: its entries take names from the source, and bind them in the file.
  const isInPattern = braceClose !== undefined && valueAt(tokens, braceClose + 1) === '=';
  if (isInPattern && startsAnEntry && GLOBAL_OBJECTS.has(valueAt(tokens, braceClose + 2))) return 'page';
  if (isInPattern && ((startsAnEntry && !isKey) || before === ':')) return 'own';
  return isKey ? 'none' : 'bare';
}

/**
 * Where a file's code reads a library off the page: `window.name` (also `globalThis` and `self`), a pattern
 * that takes the name from the global object, or the name alone when the file does not bind it itself. Read from
 * the file's code with strings and comments blanked, so a library named in prose is no read and one read inside a
 * template literal's `${ ... }` is.
 * @param {KitModule} module
 * @param {Library[]} table
 * @returns {{global: string, line: number}[]} one entry for each library read, at its first read, in source order
 * @complexity O(tokens x functions whose parameters carry a library's name); a file whose code spells no
 *   library's name is not read at all
 */
function libraryReads(module, table) {
  const globals = new Set(table.map((library) => library.global));
  // Most files spell no library's name as a word of its own (`html` is not `htm`): told apart without being tokenised.
  const spelled = new RegExp(`(?<![\\w$])(?:${[...globals].map(escapeForPattern).join('|')})(?![\\w$])`);
  if (!globals.size || !spelled.test(module.code)) return [];
  const tokens = readSource(module.code).code;
  const mentions = globalNameIndexes(tokens, globals).map((index) => ({ global: tokens[index].value, line: tokens[index].line, kind: libraryNameKind(tokens, index) }));
  const ownNames = new Set(mentions.filter((mention) => mention.kind === 'own').map((mention) => mention.global));
  const firstReadLine = new Map();
  mentions
    .filter((mention) => mention.kind === 'page' || (mention.kind === 'bare' && !ownNames.has(mention.global)))
    .forEach((read) => firstReadLine.has(read.global) || firstReadLine.set(read.global, read.line));
  return [...firstReadLine].map(([global, line]) => ({ global, line }));
}

/**
 * Holds what a file declares under `@libraries` to the table and to what its code reads off the page, by the
 * same three rules that hold `@needs`: a library the table does not list (`unknown-need`), one declared and
 * never read (`unused-need`), one read and not declared (`undeclared-use`).
 * @param {KitModule} module
 * @param {Library[]} table
 * @returns {{rule: string, message: string}[]}
 * @complexity O(libraries declared and read x rows), plus what `libraryReads` costs
 */
function libraryFindings(module, table) {
  const listed = table.map((library) => library.global);
  const reads = libraryReads(module, table);
  const isRead = (global) => reads.some((read) => read.global === global);
  return [
    ...module.libraries.filter((global) => !listed.includes(global)).map((global) => ({ rule: 'unknown-need', message: `declares the library "${global}", and kit/${LIBRARIES_FILE} lists no script that defines it (it lists ${listed.join(', ') || 'no library'}): correct the name, or add the row` })),
    ...module.libraries.filter((global) => listed.includes(global) && !isRead(global)).map((global) => ({ rule: 'unused-need', message: `declares the library "${global}" and never reads it off the page: remove it from @libraries` })),
    ...reads.filter((read) => !module.libraries.includes(read.global)).map((read) => ({ rule: 'undeclared-use', message: `reads the library "${read.global}" off the page at kit/${module.name}.js:${read.line} without declaring it: add "${read.global}" to @libraries in its opening comment (or stop reading it)` })),
  ];
}

/**
 * Lists libraries so that each comes after every library it needs. What cannot be ordered is reported, not
 * thrown, so the check can list every fault of a table and `libraries` can refuse with the first.
 * @param {Library[]} table
 * @param {string[]} globals  the libraries to start from, each a global the table lists, in the order they are walked
 * @returns {{ordered: Library[], faults: {rule: string, message: string}[]}} `ordered`: those rows and
 *   everything they need, each once, lowest first; `faults`: a need no row defines (`unknown-need`, left out
 *   of the order) and libraries that need each other in a circle (`circle`)
 * @complexity O(rows reached + their needs)
 */
function libraryOrder(table, globals) {
  const byGlobal = new Map(table.map((library) => [library.global, library]));
  const ordered = [];
  const faults = [];
  const state = new Map(); // global -> 'visiting' | 'done'
  const visit = (library, trail) => {
    if (state.get(library.global) === 'done') return;
    if (state.get(library.global) === 'visiting') {
      faults.push({ rule: 'circle', message: `kit/${LIBRARIES_FILE}: libraries need each other in a circle: ${[...trail.slice(trail.indexOf(library.global)), library.global].join(' -> ')}. One of them must load without the other: remove that need` });
      return;
    }
    state.set(library.global, 'visiting');
    library.needs.forEach((need) => {
      if (byGlobal.has(need)) visit(byGlobal.get(need), [...trail, library.global]);
      else faults.push({ rule: 'unknown-need', message: `kit/${LIBRARIES_FILE}: "${library.global}" needs "${need}", and no row defines that global: correct the name, or add the row` });
    });
    state.set(library.global, 'done');
    ordered.push(library);
  };
  globals.forEach((global) => visit(byGlobal.get(global), []));
  return { ordered, faults };
}

/**
 * Checks every file against the rules of the graph. A file that has not declared itself breaks the first rule
 * and is checked no further; every other rule is held against the declared files.
 *
 *   undeclared       the file's opening comment has no `@layer`, so nothing is known about it
 *   unknown-layer    the layer is not in kit/layers.json
 *   unknown-need     a need names no file, or a file that has not declared itself; a library declared under
 *                    `@libraries`, or needed by a row of kit/libraries.json, is one no row of that table defines
 *   reaches-upward   a need lives in a higher layer than the file
 *   undeclared-use   the code refers to an interface that no declared file defines. A member resolves to the file
 *                    that adds it; the name itself (`!Kit.ui`, `Kit.ui(ctx)`, `Object.assign(Kit.ui, ...)`) is
 *                    satisfied by a declared file that defines any part of it, or by the file's own definition.
 *                    Also: the code reads a library of kit/libraries.json off the page (`window.preact`) that
 *                    `@libraries` does not name (see `libraryReads`)
 *   unused-need      a need (or an optional file) that the code never uses: it adds no member the code reads, and
 *                    no use of a name itself is counted to it (see `resolveUses`). Also: a library declared
 *                    under `@libraries` that the code never reads off the page
 *   needs-browser    a file in a layer that must run without a browser reads a browser-only global, or declares
 *                    `@page`
 *   indirect-use     the code reaches the kit by a spelling that cannot be followed to a name: `Kit[...]`, `Kit`
 *                    stored or passed along, `'Kit'` as a string, `window[...]`, code run from a string, members
 *                    added from a variable, or a whole `Kit.name` that several files define parts of stored,
 *                    passed along, or read through a local name; or by one a bundle cannot serve: a name read off
 *                    the global object (`window.Kit.name`). Uses are counted from `Kit.name`,
 *                    `Kit.name.member`, `const { name } = Kit` and `const { member } = Kit.name`, in code and
 *                    inside `${ ... }`
 *   circle           files need each other in a circle, or the rows of kit/libraries.json do
 *
 * A finding about the library table itself is filed under the module `(libraries)`.
 *
 * @param {Kit} kit
 * @returns {{findings: {rule: string, module: string, message: string}[], declared: number, total: number}}
 * @complexity O(files x interface names used per file)
 */
function checkKit(kit) {
  const rank = new Map(kit.layers.map((layer, index) => [layer.id, index]));
  const layerOf = new Map(kit.layers.map((layer) => [layer.id, layer]));
  const definers = definerIndex(kit);
  const names = declaredNames(kit);
  const finding = (rule, module, message) => ({ rule, module, message });

  const layerIds = kit.layers.map((layer) => layer.id).join(', ');
  // Listed first: an undeclared file is the cause of any "has not declared its layer yet" finding further down.
  const undeclared = Object.keys(kit.modules)
    .filter((name) => !kit.modules[name].layer)
    .map((name) => finding(UNDECLARED, name, `has no declaration, so the check knows nothing about it: add "@layer <layer>" (one of ${layerIds}) and "@needs <the kit files it uses>" to its opening comment`));

  const perModule = names.flatMap((name) => {
    const module = kit.modules[name];
    if (!rank.has(module.layer)) return [finding('unknown-layer', name, `declares layer "${module.layer}"; kit/${LAYERS_FILE} has: ${layerIds}`)];
    const { credited, missing } = resolveUses(module, definers);
    const where = (line) => `kit/${name}.js:${line}`;
    const runsWithoutABrowser = layerOf.get(module.layer).needsBrowser === false;
    const pageGlobals = runsWithoutABrowser ? browserGlobalsRead(module.source) : [];
    return [
      ...module.needs.flatMap((need) => {
        const needed = kit.modules[need];
        if (!needed) return [finding('unknown-need', name, `needs "${need}", and there is no kit/${need}.js`)];
        if (!needed.layer) return [finding('unknown-need', name, `needs "${need}", which has not declared its layer yet`)];
        if (rank.get(needed.layer) > rank.get(module.layer)) return [finding('reaches-upward', name, `is in layer "${module.layer}" and needs "${need}" from the higher layer "${needed.layer}": move what it uses down a layer, or have the caller pass it in`)];
        return credited.has(need) ? [] : [finding('unused-need', name, `declares it needs "${need}" and never refers to anything that file defines: remove it from @needs`)];
      }),
      ...module.optional.filter((optional) => !credited.has(optional)).map((optional) => finding('unused-need', name, `declares "${optional}" optional and never refers to anything that file defines: remove it from @optional`)),
      ...missing.map((need) => finding('undeclared-use', name, describeMissing(need, definers))),
      ...pageGlobals.slice(0, 1).map((read) => finding('needs-browser', name, `is in layer "${module.layer}", which runs without a browser, and refers to "${read.name}" at ${where(read.line)}`)),
      ...(runsWithoutABrowser && module.readsPage ? [finding('needs-browser', name, `is in layer "${module.layer}", which runs without a browser, and declares @page: take the declaration out, or move the file to a layer that needs a browser`)] : []),
      ...module.unfollowed.map(({ line, spelling, fix, refusedBecause }) => finding(INDIRECT_USE, name, `reaches the kit at ${where(line)} by ${spelling}, ${refusedBecause || 'which the check cannot follow to a name'}: ${fix}`)),
      ...hiddenTakes(module, definers).map((take) => finding(INDIRECT_USE, name, take.message)),
      ...libraryFindings(module, kit.libraries).map(({ rule, message }) => finding(rule, name, message)),
    ];
  });

  // Circles are looked for among declared files only: a need that is missing or undeclared is already a finding above.
  const circles = [];
  const state = new Map(); // name -> 'visiting' | 'done'
  const visit = (name, trail) => {
    if (state.get(name) === 'done' || circles.length) return;
    if (state.get(name) === 'visiting') {
      circles.push(finding('circle', '(graph)', `files need each other in a circle: ${[...trail.slice(trail.indexOf(name)), name].join(' -> ')}. Move what both use into a file beneath them.`));
      return;
    }
    state.set(name, 'visiting');
    kit.modules[name].needs.filter((need) => kit.modules[need] && kit.modules[need].layer).forEach((need) => visit(need, [...trail, name]));
    state.set(name, 'done');
  };
  names.forEach((name) => visit(name, []));
  // The table is walked whole, so a fault in a row no file declares yet is found before a file comes to rest on it.
  const tableFaults = libraryOrder(kit.libraries, kit.libraries.map((library) => library.global)).faults.map(({ rule, message }) => finding(rule, LIBRARY_TABLE, message));
  return { findings: [...undeclared, ...perModule, ...circles, ...tableFaults], declared: names.length, total: Object.keys(kit.modules).length };
}

/**
 * The files of a load order that wait for a page: each declares `@page`, or needs a file that waits.
 * @param {Kit} kit
 * @param {string[]} order  from `loadOrder`: every file after everything it needs
 * @returns {Set<string>}
 * @complexity O(files + needs) in the order
 */
function filesThatWaitForAPage(kit, order) {
  return order.reduce((waiting, name) => {
    const module = kit.modules[name];
    // The order lists a file's needs before it, so whether each of them waits is already known.
    return module.readsPage || module.needs.some((need) => waiting.has(need)) ? waiting.add(name) : waiting;
  }, new Set());
}

/**
 * One self-contained script holding a selection of the kit and everything beneath it, and nothing else.
 *
 * The kit's files are classic scripts that add to a global `Kit` through `window`. The script stands in for
 * the page's script tags, with two differences that keep it to itself:
 *   `Kit`     is a variable of the script. The root file creates it on a `window` of that file's own, so nothing
 *             is written to the real global object, not even while the script loads, and two selections on one
 *             page do not see each other.
 *   `window`  for every other file is the page's own where a page loaded the script (its global object has a
 *             `document`): listeners, libraries and sizes are read from the real page. Where there is no page
 *             (Node, a worker) it is an object holding only the component libraries the selection reads, taken
 *             from this process's global object (where a test puts them), and nothing else. The files that
 *             cannot load without a page (`@page`, and every file that needs one) are not run: the names they
 *             define are absent from `Kit` there.
 *
 * @param {Kit} kit
 * @param {string[]} names
 * @param {{format?: ('module'|'function')}} [options]  `module`: an ES module whose default export is `Kit`
 *        (for a page or an `import`); `function`: a function body that returns `Kit` (what `load` runs)
 * @returns {string}
 * @complexity O(source length of the selection)
 * @example fs.writeFileSync('web/kit.js', bundle(kit, ['dice', 'sight', 'net-trust']));
 */
function bundle(kit, names, options = {}) {
  const format = options.format || 'module';
  const order = loadOrder(kit, names);
  if (order[0] !== ROOT_MODULE) throw new Error(`modules: a selection must rest on "${ROOT_MODULE}", which creates Kit; "${order[0]}" does not declare that it needs it.`);
  const waiting = filesThatWaitForAPage(kit, order);
  const libraryGlobals = libraries(kit, names).map(({ global }) => global);
  const libraryWindow = libraryGlobals.length ? `{ ${libraryGlobals.map((global) => `${JSON.stringify(global)}: globalThis[${JSON.stringify(global)}]`).join(', ')} }` : '{}';
  const scriptOf = (name) => {
    const { source } = kit.modules[name];
    // The root file's block has a `window` of its own: where it creates Kit, and all that is ever written to.
    if (name === ROOT_MODULE) return `{\nconst window = {};\n${source}\nKit = window.Kit;\n}`;
    return waiting.has(name) ? `if (${PAGE_NAME}) {\n${source}\n}` : source;
  };
  return [
    `// Generated by clikit from: ${names.join(', ')}. Holds: ${order.join(', ')}. Do not edit.`,
    ...(waiting.size ? [`// Run only where a page loaded this script: ${[...waiting].join(', ')}.`] : []),
    '// The page that loaded this script (its global object), or null where there is none: Node, a worker.',
    `const ${PAGE_NAME} = typeof document === 'undefined' ? null : globalThis;`,
    `// Where there is no page, the window holds the selection\'s component libraries from this process, and nothing else.`,
    `const window = ${PAGE_NAME} || ${libraryWindow};`,
    'let Kit;',
    ...order.map((name) => `// ---- kit/${name}.js\n${scriptOf(name)}`),
    format === 'module' ? 'export { Kit };\nexport default Kit;' : 'return Kit;',
    '',
  ].join('\n');
}

/** The folder the stub files of a declaration run pretend to live in. Nothing is written there: they exist in memory. */
const STUB_DIRECTORY = '/clikit-declarations';
/** The namespace of a generated declaration file that holds each kit file's own types and signatures. */
const TYPES_NAMESPACE = 'Types';
/** The prefix every name the kit defines starts with: `Kit.dice.parse`. */
const KIT_PREFIX = `${ROOT_INTERFACE}.`;
/** A comment that declares a type by name, which a stub carries over whole. */
const TYPE_COMMENT = /^\/\*\*[\s\S]*@(?:typedef|callback)\b/;
/** A character that cannot be part of an identifier: replaced when a kit path becomes one name. */
const NOT_IDENTIFIER_CHARACTER = /[^\w$]/g;
/** The value a stub gives every constant: its type comes from the `@type` in its docstring, or is `any`. */
const UNTYPED_VALUE = '/** @type {any} */ (undefined)';

/**
 * @typedef {Object} DeclarationStub  one kit file reduced to what its docstrings promise
 * @property {string} name       the kit file's name (`net-trust`)
 * @property {string} namespace  that name as an identifier (`net_trust`)
 * @property {string} fileName   where the stub pretends to live
 * @property {string} text       a JavaScript module: the file's typedefs, then one empty exported function or
 *                               untyped constant per documented kit name, each under its own docstring
 * @property {{path: string[], local: ?string}[]} members  every kit name the file defines (`['dice', 'parse']`),
 *                               with the stub's name for it, or null when the file documents no signature for it
 */

/**
 * The names the root file gives `Kit` at birth: the keys of the object literal it assigns to `window.Kit`
 * (`{ games: [] }`), which no later `Kit.name = ...` states.
 * @param {Object[]} tokens  the root file's code tokens
 * @returns {string[]} as `Kit.name`
 */
function namesKitIsBornWith(tokens) {
  const birth = tokens.findIndex((token, index) => token.value === ROOT_INTERFACE && valueAt(tokens, index - 1) === '.' && valueAt(tokens, index + 1) === '=' && valueAt(tokens, index + 2) === '{');
  return birth < 0 ? [] : objectMembers(tokens, birth + 2).map((member) => `${KIT_PREFIX}${member.name}`);
}

/**
 * Reduces one kit file to a stub a type checker can read: the docstrings, without the code. The kit's files are
 * classic scripts whose functions live inside a closure, so no type checker can see them from outside; their
 * docstrings say everything a caller is promised, and those are copied out word for word.
 * @param {KitModule} module
 * @returns {DeclarationStub}
 * @complexity O(source length)
 */
function declarationStub(module) {
  const source = readSource(module.source);
  const typeComments = source.tokens.filter((token) => token.type === 'comment' && TYPE_COMMENT.test(token.value)).map((token) => token.value);
  const documented = new Map();
  kitExports(source)
    .filter((entry) => entry.name.startsWith(KIT_PREFIX) && !documented.has(entry.name))
    .forEach((entry) => documented.set(entry.name, entry));
  const localOf = (name) => name.slice(KIT_PREFIX.length).replace(NOT_IDENTIFIER_CHARACTER, '$');
  const stubLines = [...documented.values()].map((entry) => {
    // A docstring that declares a type is already carried over above; attached here too, it would declare it twice.
    const docstring = entry.jsdoc && !TYPE_COMMENT.test(entry.jsdoc) ? `${entry.jsdoc}\n` : '';
    return entry.kind === 'function' ? `${docstring}export function ${localOf(entry.name)}(${entry.params}) {}` : `${docstring}export const ${localOf(entry.name)} = ${UNTYPED_VALUE};`;
  });
  // Names the file defines by a spelling the docs reader does not follow are still members: listed, and typed `any`.
  const provided = module.name === ROOT_MODULE ? [...namesKitIsBornWith(source.code), ...module.provides] : module.provides;
  const defined = [...new Set(provided)].filter((name) => name.startsWith(KIT_PREFIX) && !documented.has(name));
  const namespace = module.name.replace(NOT_IDENTIFIER_CHARACTER, '_');
  return {
    name: module.name,
    namespace,
    fileName: `${STUB_DIRECTORY}/${namespace}.js`,
    text: [...typeComments, ...stubLines, ''].join('\n'),
    members: [...[...documented.keys()].map((name) => ({ name, local: localOf(name) })), ...defined.map((name) => ({ name, local: null }))].map(({ name, local }) => ({ path: name.slice(KIT_PREFIX.length).split('.'), local })),
  };
}

/**
 * Has the type checker turn stubs into declarations, in memory: it reads the docstring types of a JavaScript file
 * (`function(number): boolean`, `Object<string, Row>`, `?Row`) and writes them as TypeScript.
 * @param {Object} typescript        the `typescript` package
 * @param {DeclarationStub[]} stubs
 * @returns {Map<string, string>} stub file name -> the text of its declaration file
 * @complexity what the type checker costs for the stubs, plus its own library files once
 */
function emitStubDeclarations(typescript, stubs) {
  const options = { allowJs: true, checkJs: false, declaration: true, emitDeclarationOnly: true, skipLibCheck: true, target: typescript.ScriptTarget.ES2022, module: typescript.ModuleKind.ESNext };
  const stubTexts = new Map(stubs.map((stub) => [stub.fileName, stub.text]));
  const host = typescript.createCompilerHost(options);
  const fromDisk = { getSourceFile: host.getSourceFile, fileExists: host.fileExists, readFile: host.readFile };
  // The stubs are served from memory; everything else (the checker's own library files) comes from disk as usual.
  host.getSourceFile = (fileName, ...rest) => (stubTexts.has(fileName) ? typescript.createSourceFile(fileName, stubTexts.get(fileName), typescript.ScriptTarget.ES2022, true, typescript.ScriptKind.JS) : fromDisk.getSourceFile.call(host, fileName, ...rest));
  host.fileExists = (fileName) => stubTexts.has(fileName) || fromDisk.fileExists.call(host, fileName);
  host.readFile = (fileName) => (stubTexts.has(fileName) ? stubTexts.get(fileName) : fromDisk.readFile.call(host, fileName));
  const written = new Map();
  host.writeFile = (fileName, text) => written.set(fileName.replace(/\.d\.ts$/, '.js'), text);
  typescript.createProgram([...stubTexts.keys()], options, host).emit();
  return written;
}

/**
 * The type of `Kit`, or of one name under it, as TypeScript: the signature the docs give it, the members beneath
 * it, or `any` where the kit defines the name and documents no signature.
 * @param {{reference: ?string, children: Map<string, Object>}} node
 * @param {string} indent
 * @returns {string}
 */
function memberType(node, indent) {
  const own = node.reference ? `typeof ${node.reference}` : null;
  if (!node.children.size) return own || 'any';
  const lines = [...node.children].map(([key, child]) => `${indent}  ${JSON.stringify(key)}: ${memberType(child, `${indent}  `)};`);
  return `${own ? `${own} & ` : ''}{\n${lines.join('\n')}\n${indent}}`;
}

/**
 * The type declarations of a selection: the text of a `.d.ts` file to put beside the script `bundle` writes
 * (`kit.js` and `kit.d.ts`), so a project's type checker holds its calls to the kit to the kit's docstrings.
 *
 * `Kit` is declared with exactly the names the selection defines. A name with a docstring has that docstring's
 * signature; a name the kit defines without one, or by a spelling the docs reader does not follow, is `any`; a
 * name outside the selection is an error. Every type a file names with `@typedef` is exported as
 * `Types.<file>.<Name>` (`Types.dice.RollResult`), for a caller's own docstrings.
 *
 * Generated, never written by hand: the docstrings are the one home of each signature, and the `typescript`
 * package (passed in, so the kit needs no dependency to run) does the translation.
 * @param {Kit} kit
 * @param {string[]} names       the same selection handed to `bundle`
 * @param {Object} typescript    the `typescript` package: `require('typescript')`
 * @returns {string}
 * @throws when `typescript` is not the package, naming the fix
 * @complexity O(source length of the selection), plus one run of the type checker over the stubs
 * @example fs.writeFileSync('web/kit.d.ts', declarations(kit, ['dice', 'odds'], require('typescript')));
 */
function declarations(kit, names, typescript) {
  if (!typescript || typeof typescript.createProgram !== 'function') throw new Error("modules: declarations needs the typescript package to translate docstrings; fix: pass require('typescript') as the third argument (npm install --save-dev typescript)");
  const order = loadOrder(kit, names);
  const stubs = order.map((name) => declarationStub(kit.modules[name]));
  const emitted = emitStubDeclarations(typescript, stubs);
  const root = { reference: null, children: new Map() };
  stubs.forEach((stub) =>
    stub.members.forEach(({ path: memberPath, local }) => {
      const node = memberPath.reduce((parent, key) => parent.children.get(key) || parent.children.set(key, { reference: null, children: new Map() }).get(key), root);
      // The first file to document a name gives its signature; a later file that only adds members leaves it be.
      if (local && !node.reference) node.reference = `${TYPES_NAMESPACE}.${stub.namespace}.${local}`;
    })
  );
  const namespaces = stubs.map((stub) => {
    // A stub is nothing but exported functions, constants and types, which is what a namespace may hold as written.
    // The type checker writes a declaration for every stub, an empty one for a file that documents no kit name.
    const body = emitted.get(stub.fileName).trimEnd();
    return `  // ---- kit/${stub.name}.js\n  namespace ${stub.namespace} {\n${body.replace(/^(?=.)/gm, '    ')}\n  }`;
  });
  return [
    `// Generated by clikit from the docstrings of: ${order.join(', ')}. Goes beside the script made from the same selection. Do not edit.`,
    `export declare namespace ${TYPES_NAMESPACE} {`,
    ...namespaces,
    '}',
    `export declare const ${ROOT_INTERFACE}: ${memberType(root, '')};`,
    `export default ${ROOT_INTERFACE};`,
    '',
  ].join('\n');
}

/**
 * The third-party scripts a page loads before a selection of the kit, in an order where each comes after the
 * libraries it needs: what the selection's files declare under `@libraries`, and what kit/libraries.json says
 * each of those needs. Libraries come in the order the selection's files load, each once. Nothing is read from
 * disk: the paths are the table's, and the scripts they name are among the `files` of package.json.
 * @param {Kit} kit
 * @param {string[]} names  the same selection handed to `bundle`
 * @returns {{global: string, file: string}[]} lowest first. `global`: the name the script defines on the page's
 *   global object; `file`: the script, as a path from the folder that holds the kit folder
 *   (`path.join(kit.directory, '..', file)`), the package root for an importer. Empty when the selection reads no
 *   library. The rows are the caller's own
 * @throws when a name is unknown, a file in the selection has not declared its layer or files need each other in
 *   a circle (as `loadOrder` does), and when a file declares a library, or a library needs one, that no row of
 *   the table defines, naming the file or the row and the fix
 * @complexity O(files x needs) in the selection for its load order, plus O(libraries reached + their needs)
 * @example libraries(kit, ['ui/button']).map((library) => library.file)
 *   // ['vendor/ui/preact.umd.min.js', 'vendor/ui/hooks.umd.js', 'vendor/ui/htm.umd.js', 'vendor/ui/signals-core.min.js', 'vendor/ui/signals.min.js']
 */
function libraries(kit, names) {
  const listed = new Set(kit.libraries.map((library) => library.global));
  const declaredGlobals = loadOrder(kit, names).flatMap((name) => {
    const unlisted = kit.modules[name].libraries.find((global) => !listed.has(global));
    if (unlisted !== undefined) throw new Error(`modules: libraries: kit/${name}.js declares the library "${unlisted}", and kit/${LIBRARIES_FILE} lists no script that defines it; fix: correct the name after @libraries, or add the row`);
    return kit.modules[name].libraries;
  });
  const { ordered, faults } = libraryOrder(kit.libraries, declaredGlobals);
  if (faults.length) throw new Error(`modules: libraries: ${faults[0].message}`);
  return ordered.map(({ global, file }) => ({ global, file }));
}

/**
 * Loads a selection of the kit into this process and returns its own `Kit`. Nothing is added to the global object.
 * It runs the script `bundle` writes, so the same holds here: where there is no page, the files that cannot load
 * without one are not run and their names are absent.
 * @param {string[]} names
 * @param {string} [kitDirectory]
 * @returns {Object} the `Kit` object holding exactly the selection and what it needs
 * @example const Kit = load(['dice']); Kit.dice.roll('2d6+3', Kit.rng(7)).total
 */
function load(names, kitDirectory = DEFAULT_KIT_DIRECTORY) {
  return new Function(bundle(readKit(kitDirectory), names, { format: 'function' }))();
}

module.exports = { readKit, loadOrder, needsOrder, checkKit, bundle, declarations, libraries, load, declaredNames, tokenize, readSource, importsOf, DEFAULT_KIT_DIRECTORY };
