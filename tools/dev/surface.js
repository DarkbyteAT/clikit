/**
 * Dev tooling: the surface of a component that kit/README.md promises, read from the table and held against the code.
 *
 * Owns:  reading the "promised surface" table of kit/README.md (`readPromisedSurface`) and saying which promised
 *        names a component's file does not hold (`surfaceFaults`).
 * Does not own: drawing anything (tools/test-ui.js checks the classes in a real page) or the table itself (README.md).
 */
'use strict';

/** The column titles that mark the promised-surface table of kit/README.md. */
const TABLE_HEADER = /^\| Component \| File \| Classes \| Attributes \| Tokens \|$/;

/** The names in one cell: every `backticked` word. */
const namesIn = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]);

/**
 * @typedef {Object} PromisedSurface
 * @property {string} component the component's name, as `Kit.ui` has it
 * @property {string} file the kit file that draws it, as a path under kit/
 * @property {string[]} classes the root and part classes
 * @property {string[]} attributes the state attributes
 * @property {string[]} tokens the tokens it reads
 */

/**
 * Reads the promised-surface table out of the README's text.
 * @param {string} readme the text of kit/README.md
 * @returns {PromisedSurface[]} one row per component, in the table's order; empty when the table is not there
 * @complexity O(readme length) time and space
 */
function readPromisedSurface(readme) {
  const lines = readme.split('\n');
  const header = lines.findIndex((line) => TABLE_HEADER.test(line));
  if (header < 0) return [];
  const rows = [];
  // The table ends at the first line that is not a row; the line after the header is the divider.
  for (let index = header + 2; index < lines.length && lines[index].startsWith('|'); index += 1) {
    const [component, file, classes, attributes, tokens] = lines[index].split('|').slice(1, -1).map((cell) => cell.trim());
    rows.push({ component: namesIn(component)[0], file: namesIn(file)[0], classes: namesIn(classes), attributes: namesIn(attributes), tokens: namesIn(tokens) });
  }
  return rows;
}

/**
 * Which promised names a component's source does not hold. A class or an attribute must be written in it (as
 * text), a token must be read by it. Attributes that are not written by the component itself (`hidden`,
 * `aria-*`) are still named in its source, because the component sets them.
 * @param {PromisedSurface[]} surface from readPromisedSurface
 * @param {function(string): string} sourceOf the text of a kit file, by the path the table gives
 * @returns {{component: string, kind: string, name: string}[]} empty when the code holds everything promised
 * @complexity O(names x source length) time
 */
function surfaceFaults(surface, sourceOf) {
  return surface.flatMap((row) => {
    const source = sourceOf(row.file);
    // Whole names only: `ui-disclosure-mark` must not be found inside a renamed `ui-disclosure-marker`.
    const holds = (name) => new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(source);
    const missing = (kind, names) => names.filter((name) => !holds(name)).map((name) => ({ component: row.component, kind, name }));
    return [...missing('class', row.classes), ...missing('attribute', row.attributes), ...missing('token', row.tokens)];
  });
}

module.exports = { readPromisedSurface, surfaceFaults };
