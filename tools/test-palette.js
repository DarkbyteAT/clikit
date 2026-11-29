#!/usr/bin/env node
/**
 * Tests for kit/ui/palette-logic.js: the checks and the keyboard moves of a palette of rows (Kit.uiLogic's
 * paletteChecked, paletteMoved and paletteRowOf).
 *
 * Owns:  the cases that hold the palette's sums: a well-made palette is handed back as it is; a palette with an id
 *        used twice, a row with no label, or a shape that is not a palette is refused with an error that names the
 *        group, the row and the fix; arrow keys, Home and End move across groups in order, pass over disabled rows
 *        and wrap round; and a row is found with its group.
 * Does not own: the component that draws a palette (kit/ui/tile-palette.js, held by tools/pages/mapmaker.js).
 *
 * Run: node tools/test-palette.js
 *
 * The kit is loaded as a selection (the file and what it declares it needs), so a missing @needs fails here.
 */
'use strict';

const assert = require('assert');
const { load } = require('./dev/modules');

const Kit = load(['ui/palette-logic']);
const { paletteChecked, paletteMoved, paletteRowOf } = Kit.uiLogic;

const tests = [];
const test = (name, body) => tests.push({ name, body });
const throwsNaming = (call, pattern, what) => assert.throws(call, (error) => pattern.test(error.message), what);

/**
 * A palette of two groups: three kinds of ground, the middle one disabled, then two things to place. Every move a
 * test expects can be read off this list in order: floor, (rough, disabled), water, door, light.
 * @returns {Array<Object>} fresh rows, so no test sees another's
 */
const palette = () => [
  {
    id: 'ground',
    label: 'Ground',
    rows: [
      { id: 'floor', label: 'Floor', swatch: { fill: '#75634f', glyph: '.' } },
      { id: 'rough', label: 'Rough ground', isDisabled: true, why: 'Not on this map' },
      { id: 'water', label: 'Water', hint: 'Slow to wade' },
    ],
  },
  {
    id: 'things',
    label: 'Things',
    rows: [
      { id: 'door', label: 'Door' },
      { id: 'light', label: 'Light' },
    ],
  },
];

/** Freeze an object and everything inside it, so a test sees any change a function makes to what it was handed. */
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

// ---- paletteChecked ---------------------------------------------------------------------------------------------

test('paletteChecked: a well-made palette comes back as the same groups', () => {
  const groups = deepFreeze(palette());
  assert.strictEqual(paletteChecked(groups), groups, 'the very list handed in');
  assert.deepStrictEqual(paletteChecked([]), [], 'an empty palette is a palette');
});

test('paletteChecked: an id used twice is refused, naming both groups, the row and the fix', () => {
  const twice = palette();
  twice[1].rows.push({ id: 'water', label: 'Deep water' });
  throwsNaming(() => paletteChecked(twice), /paletteChecked: .*group "things".*row 3.*id "water" is used twice.*group "ground".*fix:/, 'a row id used in two groups');
  const sameGroup = palette();
  sameGroup[0].rows.push({ id: 'floor', label: 'Floor again' });
  throwsNaming(() => paletteChecked(sameGroup), /group "ground".*row 4.*id "floor" is used twice/, 'a row id used twice in one group');
  const groupTwice = palette();
  groupTwice[1].id = 'ground';
  throwsNaming(() => paletteChecked(groupTwice), /group 2.*id "ground" is used twice.*fix:/, 'a group id used twice');
});

test('paletteChecked: a row with no label is refused, naming the group, the row and the fix', () => {
  const unlabelled = palette();
  unlabelled[1].rows[0] = { id: 'door' };
  throwsNaming(() => paletteChecked(unlabelled), /group "things".*row 1 \("door"\).*no label.*fix:/, 'a row with no label');
  const blank = palette();
  blank[0].rows[2] = { id: 'water', label: '   ' };
  throwsNaming(() => paletteChecked(blank), /group "ground".*row 3 \("water"\).*no label/, 'a label of spaces only');
});

test('paletteChecked: shapes that are not a palette are refused with their fix', () => {
  throwsNaming(() => paletteChecked(null), /paletteChecked: the groups are null.*fix:/, 'no groups');
  throwsNaming(() => paletteChecked([{ id: 'ground', label: 'Ground' }]), /group "ground".*rows.*fix:/, 'a group with no rows');
  throwsNaming(() => paletteChecked([{ label: 'Ground', rows: [] }]), /group 1.*id.*fix:/, 'a group with no id');
  throwsNaming(() => paletteChecked([{ id: 'ground', rows: [] }]), /group "ground".*no label/, 'a group with no label');
  throwsNaming(() => paletteChecked([{ id: 'ground', label: 'Ground', rows: [{ label: 'Floor' }] }]), /group "ground".*row 1.*id.*fix:/, 'a row with no id');
  throwsNaming(() => paletteChecked([{ id: 'ground', label: 'Ground', rows: [{ id: 'floor', label: 'Floor', swatch: { fill: 3 } }] }]), /row 1 \("floor"\).*swatch.*fix:/, 'a swatch fill that is not text');
  throwsNaming(() => paletteChecked([{ id: 'ground', label: 'Ground', rows: [{ id: 'floor', label: 'Floor', isDisabled: 'yes' }] }]), /row 1 \("floor"\).*isDisabled.*fix:/, 'isDisabled that is not true or false');
  throwsNaming(() => paletteChecked([{ id: 'ground', label: 'Ground', rows: [{ id: 'floor', label: 'Floor', hint: 7 }] }]), /row 1 \("floor"\).*hint.*fix:/, 'a hint that is not text');
});

test('paletteChecked: a disabled row must say why, in words', () => {
  const silent = palette();
  delete silent[0].rows[1].why;
  throwsNaming(() => paletteChecked(silent), /group "ground".*row 2 \("rough"\).*disabled.*why.*fix:/, 'a disabled row with no why');
});

// ---- paletteMoved -----------------------------------------------------------------------------------------------

test('paletteMoved: arrows step across groups in order and pass over a disabled row', () => {
  const groups = deepFreeze(palette());
  assert.strictEqual(paletteMoved(groups, 'floor', 'ArrowDown'), 'water', 'down from floor passes over the disabled rough ground');
  assert.strictEqual(paletteMoved(groups, 'floor', 'ArrowRight'), 'water', 'right is the same step as down');
  assert.strictEqual(paletteMoved(groups, 'water', 'ArrowDown'), 'door', 'down from the last row of a group is the first of the next');
  assert.strictEqual(paletteMoved(groups, 'door', 'ArrowUp'), 'water', 'up from the first row of a group is the last enabled row of the one before');
  assert.strictEqual(paletteMoved(groups, 'water', 'ArrowLeft'), 'floor', 'left passes back over the disabled row');
});

test('paletteMoved: arrows wrap round the ends; Home and End go to the first and last enabled rows', () => {
  const groups = palette();
  assert.strictEqual(paletteMoved(groups, 'light', 'ArrowDown'), 'floor', 'down from the last row wraps to the first');
  assert.strictEqual(paletteMoved(groups, 'floor', 'ArrowUp'), 'light', 'up from the first row wraps to the last');
  assert.strictEqual(paletteMoved(groups, 'door', 'Home'), 'floor', 'Home');
  assert.strictEqual(paletteMoved(groups, 'water', 'End'), 'light', 'End');
  groups[0].rows[0] = { id: 'floor', label: 'Floor', isDisabled: true, why: 'Used up' };
  assert.strictEqual(paletteMoved(groups, 'light', 'Home'), 'water', 'Home passes over a disabled first row');
});

test('paletteMoved: a key that moves nothing gives null; an id not in the palette starts from an end', () => {
  const groups = palette();
  assert.strictEqual(paletteMoved(groups, 'floor', 'Enter'), null, 'Enter is not a move');
  assert.strictEqual(paletteMoved(groups, 'floor', 'a'), null, 'a letter is not a move');
  assert.strictEqual(paletteMoved(groups, null, 'ArrowDown'), 'floor', 'nothing chosen yet: down goes to the first enabled row');
  assert.strictEqual(paletteMoved(groups, 'gone', 'ArrowUp'), 'light', 'an unknown id: up goes to the last enabled row');
  assert.strictEqual(paletteMoved([], 'floor', 'ArrowDown'), null, 'an empty palette has nowhere to go');
});

test('paletteMoved: with one enabled row every move stays on it; with none there is nowhere to go', () => {
  const lonely = [{ id: 'only', label: 'Only', rows: [{ id: 'a-row', label: 'A row' }, { id: 'off', label: 'Off', isDisabled: true, why: 'Off' }] }];
  assert.strictEqual(paletteMoved(lonely, 'a-row', 'ArrowDown'), 'a-row', 'down stays');
  assert.strictEqual(paletteMoved(lonely, 'a-row', 'End'), 'a-row', 'End stays');
  const none = [{ id: 'only', label: 'Only', rows: [{ id: 'off', label: 'Off', isDisabled: true, why: 'Off' }] }];
  assert.strictEqual(paletteMoved(none, 'off', 'ArrowDown'), null, 'every row disabled');
});

test('paletteMoved: a malformed palette or key is refused', () => {
  throwsNaming(() => paletteMoved(null, 'floor', 'ArrowDown'), /paletteChecked: the groups are null/, 'the palette is checked first');
  throwsNaming(() => paletteMoved(palette(), 'floor', 40), /paletteMoved: the key is 40.*fix:/, 'a key code instead of a key name');
});

// ---- paletteRowOf -----------------------------------------------------------------------------------------------

test('paletteRowOf: a row is found with its group; an unknown id is null', () => {
  const groups = deepFreeze(palette());
  const found = paletteRowOf(groups, 'door');
  assert.strictEqual(found.row, groups[1].rows[0], 'the row itself');
  assert.strictEqual(found.group, groups[1], 'and its group');
  assert.strictEqual(paletteRowOf(groups, 'rough').row.isDisabled, true, 'a disabled row is still a row of the palette');
  assert.strictEqual(paletteRowOf(groups, 'lava'), null, 'not in the palette');
  assert.strictEqual(paletteRowOf(groups, undefined), null, 'no id');
});

// ---- fills handed in from outside ---------------------------------------------------------------------------------

/** Characters a style must never be handed, written as their code numbers so this file holds no escapes. */
const QUOTE = String.fromCharCode(34);
const APOSTROPHE = String.fromCharCode(39);
const BACKSLASH = String.fromCharCode(92);
const NEW_LINE = String.fromCharCode(10);
/** A colour far longer than any plain one: rgb() with forty numbers. */
const LONG_COLOUR = 'rgb(' + '1, '.repeat(40) + '1)';
/**
 * Fills a page might be handed (a colour a player chose, say), each refused, beside the nearest fill that is accepted.
 * [what, refused, accepted, the CSS the accepted one is set as]
 */
const FILL_PAIRS = [
  ['a second declaration after a colour', 'red; transform: scale(9)', 'red', 'red'],
  ['a token name that closes its var( and adds a transform and an address', '--x); transform: scale(9); fill: url(https://example.com/a.svg#p', '--x', 'var(--x)'],
  ['an address', 'url(https://example.com/a.svg#p)', '#7fc8a9', '#7fc8a9'],
  ['a var( of its own', 'var(--panel)', '--panel', 'var(--panel)'],
  ['a brace that ends the rule', '#7fc8a9 } svg { display: none', '#7fc8a9', '#7fc8a9'],
  ['a semicolon inside rgb()', 'rgb(1, 2, 3; opacity: 0)', 'rgb(1, 2, 3)', 'rgb(1, 2, 3)'],
  ['two slashes in rgb()', 'rgb(1 2 3 / 50% / 1)', 'rgb(1 2 3 / 50%)', 'rgb(1 2 3 / 50%)'],
  ['a word inside hsl()', 'hsl(120deg 50% 50%)', 'hsl(120, 50%, 50%)', 'hsl(120, 50%, 50%)'],
  ['a double quote', 'red' + QUOTE, 'red', 'red'],
  ['an apostrophe', 'red' + APOSTROPHE, 'red', 'red'],
  ['a backslash in a token name', '--a' + BACKSLASH + '3b', '--a3b', 'var(--a3b)'],
  ['a new line after a colour name', 'red' + NEW_LINE, 'red', 'red'],
  ['five hex digits', '#12345', '#12345678', '#12345678'],
  ['a token name that starts with a digit', '--1x', '--x1', 'var(--x1)'],
  ['a function that is not a colour', 'expression(alert(1))', 'teal', 'teal'],
  ['a colour longer than any plain one', LONG_COLOUR, 'rgba(255, 255, 255, 0.5)', 'rgba(255, 255, 255, 0.5)'],
  ['a number', 5, '--panel', 'var(--panel)'],
];

test('paletteChecked: a swatch fill is held to the plain forms: each hostile fill refused, the one beside it accepted', () => {
  const withFill = (fill) => [{ id: 'ground', label: 'Ground', rows: [{ id: 'floor', label: 'Floor', swatch: { fill, glyph: '.' } }] }];
  FILL_PAIRS.forEach(([what, refused, accepted, css]) => {
    throwsNaming(() => paletteChecked(withFill(refused)), /row 1 \("floor"\) has swatch .*; fix: give \{ fill\?: a token name/, what + ': refused');
    const groups = withFill(accepted);
    assert.strictEqual(paletteChecked(groups), groups, what + ': the fill beside it is accepted');
    assert.strictEqual(Kit.uiLogic.plainColourOf(accepted), css, what + ': and is set as that CSS');
  });
});


test('paletteChecked: a swatch glyph that is not text is refused, and one that is text is accepted', () => {
  const withGlyph = (glyph) => [{ id: 'ground', label: 'Ground', rows: [{ id: 'floor', label: 'Floor', swatch: { fill: '#75634f', glyph } }] }];
  throwsNaming(() => paletteChecked(withGlyph(3)), /row 1 \("floor"\) has swatch .*; fix: give \{ fill\?: .*glyph\?: one or two characters/, 'a number');
  throwsNaming(() => paletteChecked(withGlyph({ text: '.' })), /row 1 \("floor"\) has swatch .*; fix:/, 'an object');
  const groups = withGlyph('.');
  assert.strictEqual(paletteChecked(groups), groups, 'a glyph as text is accepted');
  const noGlyph = withGlyph(undefined);
  assert.strictEqual(paletteChecked(noGlyph), noGlyph, 'and a swatch with no glyph');
});

// ---- runner -----------------------------------------------------------------------------------------------------

let failed = 0;
tests.forEach(({ name, body }) => {
  try {
    body();
    console.log('ok    ' + name);
  } catch (error) {
    failed++;
    console.log('FAIL  ' + name + '\n      ' + error.message);
  }
});
console.log('test-palette: ' + (tests.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
