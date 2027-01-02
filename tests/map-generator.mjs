import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generateMap } from '../tools/map-generator.mjs';

const spec = JSON.parse(fs.readFileSync('maps/specs/demo-room-graph.json', 'utf8'));
const first = generateMap(spec);
const second = generateMap(spec);

assert.deepEqual(first, second, '同一个 seed 必须生成完全相同的地图');
assert.equal(first.validation.goalReachable, true, '终点必须从起点可达');
assert.equal(first.grid.length, first.rows, '行数必须与 rows 一致');
assert.ok(first.grid.every((row) => row.length === first.cols), '每行长度必须与 cols 一致');
assert.equal(first.grid.filter((row) => row.includes('S')).length, 1, '必须有一个起点');
assert.equal(first.grid.filter((row) => row.includes('G')).length, 1, '必须有一个终点');
assert.equal(first.grid.filter((row) => row.includes('*')).length, 1, '必须有一个星星');
console.log(`MAP TEST PASS: ${first.id} ${first.cols}×${first.rows}, ${first.rooms.length} rooms`);
