// Lays "The Hollow Keep" (tools/table3d-keep.tmj, an original Tiled map) on the kit's table through Hearthside's own
// maps layer, and writes the result as games/table-keep.js. Nothing is translated here: the entries are exactly
// what Hearthside would put on its table. Usage: node tools/table3d-keep.mjs <hearthside checkout>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const hearthside = process.argv[2];
const { readTiledMap, laidOnTable } = await import(pathToFileURL(hearthside + '/src/maps/index.js').href);
const here = new URL('..', import.meta.url).pathname;
const read = readTiledMap(readFileSync(here + 'tools/table3d-keep.tmj', 'utf8'));
const spawn = read.places.find((place) => place.kind === 'spawn' || (place.properties && place.properties.place === 'spawn')) || null;
const laid = laidOnTable(read.board, { rule: 'alternating', unitsPerCell: 5, unitName: 'ft', scene: 'keep', name: 'The Hollow Keep', fog: true, entry: { x: 2, y: 6 } });
const header = '// The Hollow Keep: an original map, laid on the kit\'s table by Hearthside\'s maps layer (src/maps: readTiledMap, laidOnTable)\n' +
  '// from tools/table3d-keep.tmj by tools/table3d-keep.mjs. Generated: change the map and run the tool again, never this file.\n';
const body = '(() => {\n  Kit.tableParts = Object.assign(Kit.tableParts || {}, { HEARTHSIDE_KEEP: ' + JSON.stringify({ scene: laid.scene, entries: laid.entries }) + ' });\n})();\n';
writeFileSync(here + 'games/table-keep.js', header + body);
console.log(JSON.stringify({ size: [laid.width, laid.height], entries: laid.entries.length, edges: read.board.edges.length, doors: read.doors.length, places: read.places.length, spawn, notUnderstood: read.notUnderstood.map((note) => note.kind + ': ' + note.where + ': ' + note.why) }, null, 1));
