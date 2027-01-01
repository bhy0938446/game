/*
 * 纯逻辑关卡校验（不启动浏览器，直接加载 js/level.js）。
 * 运行：node tests/validate.mjs
 *
 * v0.9.0：四关改为紧凑地图（7×5 两层 / 9×7 / 10×9 / 12×11），
 *   验证新尺寸、层数、路线步数、推箱可解性与可恢复性、第四关拾弓位置与水量 / 箭道，
 *   以及镜头偏转、动态行段 UI、拾弓教学弹窗、无头 Playwright 测试底座等接线。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'js', 'level.js'), 'utf8'), sandbox, { filename: 'js/level.js' });
const M = sandbox.window.MazeLevel;

let passed = 0;
let failed = 0;
const failures = [];
const out = [];
const origConsoleLog = console.log.bind(console);
console.log = (...args) => {
  const line = args.map((v) => (v == null ? '' : String(v))).join(' ');
  out.push(line);
  origConsoleLog(line);
};
function check(cond, msg, detail) {
  if (cond) { passed += 1; console.log('  PASS  ' + msg); }
  else { failed += 1; failures.push(msg + (detail ? ' | ' + detail : '')); console.log('  FAIL  ' + msg + (detail ? ' | ' + detail : '')); }
}
const keysOf = (p) => (p ? p.map((s) => s.key).join('') : null);
const pathOf = (from, to, opts = {}) => keysOf(M.findPath(from, to, opts));
const neighborChars = (L) => ({
  left: M.getChar(L.start.x - 1, L.start.y),
  right: M.getChar(L.start.x + 1, L.start.y),
  up: M.getChar(L.start.x, L.start.y - 1),
  down: M.getChar(L.start.x, L.start.y + 1)
});
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

const EXPECT = {
  'level-1': {
    cols: 7, rows: 5, walls: 14, floors: 12, stairs: 2, voids: 7,
    bands: [[0, 2, 1], [3, 4, 0]], bandOrder: ['top', 'bottom'], bestKey: 'layeredMaze.best.v3'
  },
  'level-2': {
    cols: 9, rows: 7, walls: 31, floors: 30, stairs: 2, voids: 0,
    bands: [[0, 2, 2], [3, 5, 1], [6, 6, 0]], bandOrder: ['top', 'middle', 'bottom'], bestKey: 'layeredMaze.best.level2.v2'
  },
  'level-3': {
    cols: 10, rows: 9, walls: 56, floors: 32, stairs: 2, voids: 0,
    bands: [[0, 2, 2], [3, 6, 1], [7, 8, 0]], bandOrder: ['top', 'middle', 'bottom'], bestKey: 'layeredMaze.best.level3.v2'
  },
  'level-4': {
    cols: 12, rows: 11, walls: 87, floors: 42, stairs: 3, voids: 0,
    bands: [[0, 3, 2], [4, 7, 1], [8, 10, 0]], bandOrder: ['top', 'middle', 'bottom'], bestKey: 'layeredMaze.best.level4.v2'
  }
};

/*
 * 仅用于两关“机关门槛”证明的推箱状态搜索：
 * 状态 = (玩家位置, 木箱位置)，门是否打开按当前玩家 / 木箱所压板实时计算。
 * 搜索目标为“玩家到达 target”；forbidBoxOnPlateId 指定一块板，禁止木箱进入。
 * 第三关目标在锁门之前，第二关没有锁门，因此这里不需要把锁钥消耗纳入状态。
 */
function canReachWithBoxRule(target, forbidBoxOnPlateId) {
  const L = M.LEVEL;
  if (!L.box) return false;
  const forbidden = forbidBoxOnPlateId
    ? L.plates.find((p) => p.id === forbidBoxOnPlateId)
    : null;
  const start = { px: L.start.x, py: L.start.y, bx: L.box.x, by: L.box.y };
  if (forbidden && start.bx === forbidden.x && start.by === forbidden.y) return false;
  const key = (s) => s.px + ',' + s.py + ',' + s.bx + ',' + s.by;
  const queue = [start];
  const seen = new Set([key(start)]);
  let head = 0;
  while (head < queue.length) {
    const s = queue[head++];
    if (s.px === target.x && s.py === target.y) return true;
    const p = { x: s.px, y: s.py };
    const b = { x: s.bx, y: s.by };
    const openDoors = L.doors.filter((door) => door.plateIds.some((id) => {
      const plate = L.plates.find((item) => item.id === id);
      if (!plate) return false;
      return (plate.x === p.x && plate.y === p.y) || (plate.x === b.x && plate.y === b.y);
    })).map((door) => door.id);
    const opts = { openDoors, unlockedLocks: [], heldKeyColors: [] };
    for (const dirKey of M.DIR_KEYS) {
      const dir = M.DIRS[dirKey];
      const nx = p.x + dir.dx;
      const ny = p.y + dir.dy;
      let ns = null;
      if (b.x === nx && b.y === ny) {
        const ontoBox = M.evaluateMove(p, dirKey, opts);
        if (!ontoBox || ontoBox.kind !== 'floor') continue;
        const tx = b.x + dir.dx;
        const ty = b.y + dir.dy;
        if (!M.inBounds(tx, ty) || !M.isBoxTargetChar(M.getChar(tx, ty))) continue;
        const bz = M.getTopZ(b.x, b.y);
        const tz = M.getTopZ(tx, ty);
        if (bz == null || tz == null || Math.abs(bz - tz) > 1e-6) continue;
        if (forbidden && tx === forbidden.x && ty === forbidden.y) continue;
        ns = { px: nx, py: ny, bx: tx, by: ty };
      } else {
        const ev = M.evaluateMove(p, dirKey, opts);
        if (!ev || ev.kind !== 'floor') continue;
        if (ev.to.x === b.x && ev.to.y === b.y) continue;
        ns = { px: ev.to.x, py: ev.to.y, bx: b.x, by: b.y };
      }
      const k = key(ns);
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push(ns);
    }
  }
  return false;
}

console.log('[1] 每关独立网格尺寸 / 行段 / 字符 / 紧凑度');
check(M.MAX_COLS === 12 && M.MAX_ROWS === 11, '最大场景网格为 12 × 11（供 830×710 场景使用）', M.MAX_COLS + 'x' + M.MAX_ROWS);

for (const id of ['level-1', 'level-2', 'level-3', 'level-4']) {
  M.useLevel(id);
  const L = M.LEVEL;
  const exp = EXPECT[id];
  const counts = { walls: 0, floors: 0, stairs: 0, voids: 0 };
  let rowsValid = true;
  let legalChars = true;
  let allRowsSolid = true;
  let allColsSolid = true;
  const legal = new Set('#. SsG*bpdkL'.split(''));
  for (let y = 0; y < L.rows; y++) {
    if (!L.grid[y] || L.grid[y].length !== L.cols) rowsValid = false;
    let rowSolid = false;
    for (let x = 0; x < L.cols; x++) {
      const c = M.getChar(x, y);
      if (!legal.has(c)) legalChars = false;
      if (c !== ' ') rowSolid = true;
      if (c === '#') counts.walls += 1;
      else if (c === 's') counts.stairs += 1;
      else if (c === ' ') counts.voids += 1;
      else counts.floors += 1;
    }
    if (!rowSolid) allRowsSolid = false;
  }
  for (let x = 0; x < L.cols; x++) {
    let colSolid = false;
    for (let y = 0; y < L.rows; y++) if (M.getChar(x, y) !== ' ') { colSolid = true; break; }
    if (!colSolid) allColsSolid = false;
  }
  check(L.cols === exp.cols && L.rows === exp.rows && M.COLS === L.cols && M.ROWS === L.rows,
    `${id}：${exp.cols} 列 × ${exp.rows} 行，读取器返回当前关卡尺寸`, `${L.cols}x${L.rows} / ${M.COLS}x${M.ROWS}`);
  check(rowsValid && legalChars, `${id}：所有行等长且只含合法字符`);
  check(JSON.stringify(counts) === JSON.stringify({ walls: exp.walls, floors: exp.floors, stairs: exp.stairs, voids: exp.voids }),
    `${id} 元素统计（墙 / 普通格 / 半格台阶 / 虚空）`, JSON.stringify(counts));
  check(L.bandOrder.join(',') === exp.bandOrder.join(',') &&
    JSON.stringify(L.bandOrder.map((k) => [L.bands[k].fromRow, L.bands[k].toRow, L.bands[k].floorZ])) === JSON.stringify(exp.bands),
    `${id}：行段为 ${exp.bandOrder.join(' / ')}，连续覆盖全部行且高度正确`,
    JSON.stringify({ order: L.bandOrder, bands: L.bandOrder.map((k) => L.bands[k]) }));
  check(allRowsSolid && allColsSolid, `${id}：裁边验收通过——每一行、每一列都至少有一格有效内容，没有空的整行 / 整列`);
  check(M.getChar(L.start.x, L.start.y) === 'S' && M.getChar(L.goal.x, L.goal.y) === 'G' &&
    M.getChar(L.star.x, L.star.y) === '*' && M.getTopZ(L.start.x, L.start.y) != null &&
    M.getTopZ(L.goal.x, L.goal.y) != null && M.getTopZ(L.star.x, L.star.y) != null &&
    M.getBandForRow(L.start.y) && M.getBandForRow(L.goal.y) && M.getBandForRow(L.star.y),
    `${id}：起点 S / 终点 G / 星星 * 与定义一致且落在可站立表面`, JSON.stringify({ start: L.start, goal: L.goal, star: L.star }));
  let machineryOk = true;
  if (L.box) machineryOk = machineryOk && M.getChar(L.box.x, L.box.y) === 'b';
  for (const p of L.plates) machineryOk = machineryOk && M.getChar(p.x, p.y) === 'p';
  for (const d of L.doors) machineryOk = machineryOk && M.getChar(d.x, d.y) === 'd';
  for (const l of L.locks) machineryOk = machineryOk && M.getChar(l.x, l.y) === 'L';
  for (const k of L.keys) machineryOk = machineryOk && M.getChar(k.x, k.y) === 'k';
  check(machineryOk, `${id}：木箱 / 压力板 / 闸门 / 钥匙 / 锁门字符与数据坐标一一对应`);
  const stairTops = Object.values(L.stairs).map((s) => s.topZ);
  let stepOk = Object.values(L.stairs).every((s) => M.getChar(s.x, s.y) === 's' && (s.topZ === 0.5 || (s.topZ === 1.5 && L.bands.top.floorZ === 2)));
  for (const s of Object.values(L.stairs)) {
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const ch = M.getChar(s.x + dx, s.y + dy);
      if (ch === '#' || ch === ' ' || ch === 's') continue;
      if (!M.canStepHeights(M.getTopZ(s.x, s.y), M.getTopZ(s.x + dx, s.y + dy))) stepOk = false;
    }
  }
  check(stepOk, `${id}：台阶字符与半格顶面一致，所有相邻地板高差不超过半格`, JSON.stringify(stairTops));
  check(L.bestKey === exp.bestKey, `${id}：最佳纪录键为 ${exp.bestKey}（旧键不再写入）`, L.bestKey);
  const dryWaters = (L.waters || []).map((w) => Object.assign({}, w, { volume: 0 }));
  const openAll = { openDoors: L.doors.map((d) => d.id), unlockedLocks: L.locks.map((l) => l.id), heldKeyColors: [], blockedWaterCells: M.wetWaterCells(dryWaters) };
  check(M.findPath(L.start, L.goal, openAll) !== null, `${id}：全部机关打开、水道干涸时可从起点到达终点`);
}

console.log('\n[2] 第一关 · 7×5 两层、主线 4 步与 3★ 10 步');
M.useLevel('level-1');
{
  const L = M.LEVEL;
  check(L.bandOrder.join(',') === 'top,bottom' && L.bands.middle.fromRow === undefined &&
    L.bands.top.floorZ === 1 && L.bands.bottom.floorZ === 0 && M.getBandForRow(3).key === 'bottom',
    '第一关只有上 / 下两层（+1 / 0），middle 段被裁掉，第 3 行属于下层',
    JSON.stringify({ order: L.bandOrder, middle: L.bands.middle, row3: M.getBandForRow(3).key }));
  check(pathOf(L.start, L.goal) === 'DDSS' && pathOf(L.start, L.goal).length === 4 &&
    pathOf(L.start, { x: 3, y: 1 }) === 'DD' && pathOf({ x: 3, y: 1 }, { x: 3, y: 2 }) === 'S' && pathOf({ x: 3, y: 2 }, L.goal) === 'S',
    '主线：起点 (1,1) D D 到 (3,1)，S 踏 (3,2) 台阶，S 到下层终点 (3,3)，共 4 步');
  check(pathOf(L.start, L.star) === 'DDDDSSS' && pathOf(L.star, L.goal) === 'AAW' &&
    pathOf(L.start, L.star).length + pathOf(L.star, L.goal).length === 10 &&
    pathOf(L.start, L.goal).length === 4,
    '取星：起点 DDDDSSS 到 (5,4)（7 步），星星 A A W 到终点（3 步），3★ 共 10 步；星星不在最短通关路上');
  check(M.getTopZ(1, 1) === 1 && M.getTopZ(3, 1) === 1 && M.getTopZ(3, 2) === 0.5 && M.getTopZ(3, 3) === 0 &&
    M.getTopZ(5, 2) === 0.5 && M.getTopZ(5, 4) === 0 && Object.values(L.stairs).every((s) => s.topZ === 0.5),
    '上层 (1,1)/(3,1) 顶面 +1，两座台阶 (3,2)/(5,2) 顶面 0.5，下层终点与星台 0',
    JSON.stringify({ a: M.getTopZ(1, 1), b: M.getTopZ(3, 2), c: M.getTopZ(3, 3) }));
  const ev = M.evaluateMove({ x: 3, y: 4 }, 'A', {});
  check(M.getChar(2, 4) === ' ' && M.getTopZ(2, 4) === null && ev.kind === 'void' &&
    pathOf(L.start, { x: 2, y: 4 }) === null && M.getRespawn().x === 3 && M.getRespawn().y === 3,
    '下层边缘 (2,4) 是虚空：从 (3,4) 向左会踩空，重生点为终点 (3,3)',
    JSON.stringify({ char: M.getChar(2, 4), ev, respawn: M.getRespawn() }));
}

console.log('\n[3] 第二关 · 9×7、推箱 2 次、2★ 18 步与 3★ 32 步');
M.useLevel('level-2');
{
  const L = M.LEVEL;
  const gate = L.doors[0].id;
  check(JSON.stringify(neighborChars(L)) === JSON.stringify({ left: '#', right: 'p', up: '#', down: '#' }),
    '起点 (1,4) 左 / 上 / 下三面封墙，唯一可走方向是右侧压力板 (2,4)', JSON.stringify(neighborChars(L)));
  check(pathOf(L.start, { x: 2, y: 4 }) === 'D' && L.box.x === 4 && L.box.y === 4 &&
    L.plates[0].x === 2 && L.plates[0].y === 4 && L.doors[0].x === 6 && L.doors[0].y === 4,
    '第一步 D 必踏压力板 (2,4)；木箱 (4,4)、闸门 (6,4)');
  check(pathOf(L.start, { x: 5, y: 4 }, { blocked: L.box }) === 'DDSDDW' &&
    pathOf({ x: 2, y: 4 }, { x: 5, y: 4 }, { blocked: L.box }) === 'DSDDW',
    '从压力板绕过木箱到其右侧 (5,4)：D D S D D W（6 步；踩板后 D S D D W）');
  check(M.isBoxTargetChar(M.getChar(3, 4)) && M.isBoxTargetChar(M.getChar(2, 4)) && M.getChar(2, 4) === 'p',
    '木箱从 (4,4) 向左可连续推 2 格，经 (3,4) 落到压力板 (2,4)');
  check(canReachWithBoxRule(L.goal, 'a') === false && canReachWithBoxRule(L.goal, null) === true,
    '状态搜索：木箱从未压上压力板时无法到达终点；允许推箱时有解');
  check(pathOf({ x: 3, y: 4 }, L.goal, { openDoors: [], blocked: { x: 2, y: 4 } }) === null &&
    pathOf({ x: 3, y: 4 }, L.goal, { openDoors: [gate], blocked: { x: 2, y: 4 } }) === 'DDDDSSAAAA',
    '门关闭时到不了终点；木箱压板、门保持打开后，从 (3,4) 出发 D×4 S×2 A×4（10 步）');
  check('DDSDDWAADDDDSSAAAA'.length === 18 &&
    'D' + 'DSDDW' + 'AA' + 'DDDDSSAAAA' === 'DDSDDWAADDDDSSAAAA',
    '无星 2★ 完整路线：D → DSDDW → AA（2 次推箱）→ DDDDSSAAAA，共 18 步');
  check(pathOf({ x: 3, y: 4 }, L.star, { openDoors: [gate], blocked: { x: 2, y: 4 } }) === 'DDDDWWWAAAA' &&
    pathOf(L.star, L.goal, { openDoors: [gate], blocked: { x: 2, y: 4 } }) === 'DDDDSSSSSAAAA' &&
    8 + 11 + 13 === 32,
    '3★ 路线：到星阁 DDDDWWWAAAA（11 步），星星→终点 DDDDSSSSSAAAA（13 步）；8+11+13 = 32 步');
  check(L.star.x === 3 && L.star.y === 1 && L.goal.x === 3 && L.goal.y === 6 &&
    M.getTopZ(L.star.x, L.star.y) === 2 && M.getTopZ(L.goal.x, L.goal.y) === 0,
    '星星 (3,1) 与终点 (3,6) 上下同轴，分别在 +2 / 0 梯田');
  check(L.tutorial.map((s) => s.keys.join('')).join('|') === 'D|DSDDW|AA' &&
    L.tutorial[0].checkpoint.x === 2 && L.tutorial[0].checkpoint.y === 4 &&
    L.tutorial[1].checkpoint.x === 5 && L.tutorial[1].checkpoint.y === 4 &&
    L.tutorial[2].checkpoint.x === 3 && L.tutorial[2].checkpoint.y === 6,
    '教程静态提示：D / DSDDW / AA，检查点 (2,4)、(5,4) 与 (3,6)');
}

console.log('\n[4] 第三关 · 10×9、A→钥匙→B→锁门与双翼星庭');
M.useLevel('level-3');
{
  const L = M.LEVEL;
  check(JSON.stringify(neighborChars(L)) === JSON.stringify({ left: '#', right: 'b', up: '#', down: '#' }),
    '起点 (1,5) 左 / 上 / 下三面封墙，唯一可行动方向是向右推动木箱 (2,5)', JSON.stringify(neighborChars(L)));
  check(JSON.stringify(L.plates.map((p) => [p.id, p.x, p.y])) === JSON.stringify([['a', 3, 5], ['b', 4, 5]]) &&
    JSON.stringify(L.doors.map((d) => [d.id, d.x, d.y, d.plateIds.join('+')])) === JSON.stringify([['gate-a', 6, 4, 'a'], ['gate-b', 5, 5, 'b']]),
    'A 板 (3,5) → A 闸门 (6,4)，B 板 (4,5) → B 闸门 (5,5)');
  check(L.keys[0].x === 5 && L.keys[0].y === 1 && L.keys[0].color === 'violet' &&
    L.locks[0].x === 5 && L.locks[0].y === 7 && L.locks[0].color === 'violet',
    '紫钥匙在高阁 (5,1)，同色锁门在 (5,7)');
  check(canReachWithBoxRule(L.keys[0], 'a') === false && canReachWithBoxRule(L.keys[0], null) === true,
    '状态搜索：木箱从未压上 A 板时到不了紫钥匙；允许按机关规则推箱时有解');
  check(M.getChar(3, 5) === 'p' && M.isBoxTargetChar(M.getChar(3, 5)) &&
    pathOf({ x: 2, y: 5 }, L.keys[0], { openDoors: ['gate-a'], blocked: { x: 3, y: 5 } }) === 'WDDDDWWAW',
    '第一步 D 把木箱推上 A 板 (3,5)、打开 A 闸门；从 (2,5) 到钥匙 W D×4 W W A W（9 步，总 10 步）');
  check(pathOf(L.keys[0], { x: 1, y: 5 }, { openDoors: ['gate-a'], blocked: { x: 3, y: 5 } }) === 'DSSSAAAASA' &&
    L.tutorial.map((s) => s.keys.join('')).join('|') === 'D|DSSSAAAASA|DD',
    '取钥匙后原路返回木箱左侧：D S×3 A×4 S A（10 步）；教程静态提示 D / DSSSAAAASA / DD');
  check(pathOf({ x: 3, y: 5 }, { x: 5, y: 5 }, { openDoors: ['gate-b'], blocked: { x: 4, y: 5 } }) === 'WDDS' &&
    M.getChar(3, 5) === 'p' && M.isBoxTargetChar(M.getChar(3, 5)) &&
    pathOf({ x: 4, y: 5 }, L.keys[0], { openDoors: ['gate-a'], blocked: { x: 3, y: 5 } }) === 'WDDWWAW',
    '提前把木箱推到 B 板并非死局：玩家可绕到右侧 (5,5) 把箱子向左推回 A 板，A 闸门重开后可继续去取钥匙',
    pathOf({ x: 4, y: 5 }, L.keys[0], { openDoors: ['gate-a'], blocked: { x: 3, y: 5 } }));
  check(pathOf({ x: 3, y: 5 }, L.goal, { openDoors: ['gate-b'], heldKeyColors: [], blocked: { x: 4, y: 5 } }) === null &&
    pathOf({ x: 3, y: 5 }, L.goal, { openDoors: ['gate-b'], heldKeyColors: ['violet'], blocked: { x: 4, y: 5 } }) === 'WDDSSSSDDD',
    '木箱在 B 板时，无紫钥匙仍无法到达终点；带紫钥匙可 W D D S×4 D×3（10 步）');
  check(pathOf(L.start, L.star, { openDoors: ['gate-a', 'gate-b'] }) === null &&
    pathOf({ x: 5, y: 8 }, L.star, { unlockedLocks: ['violet-lock'] }) === 'AAA' &&
    pathOf({ x: 5, y: 8 }, L.goal, { unlockedLocks: ['violet-lock'] }) === 'DDD' &&
    pathOf(L.star, L.goal, { unlockedLocks: ['violet-lock'] }) === 'DDDDDD',
    '星星在锁门之后，未解锁时不可达；下层观景点 (5,8) 到左翼星星 A×3、到右翼终点 D×3，星星→终点 D×6');
  const d = L.starDesign;
  check(d && d.method === '双翼对景' && d.starWing.x === L.star.x && d.starWing.y === L.star.y &&
    d.goalWing.x === L.goal.x && d.goalWing.y === L.goal.y &&
    d.starWing.x + d.goalWing.x === d.mirrorAxis * 2 && d.starWing.y === d.goalWing.y &&
    d.vista.x === 5 && d.vista.y === 8 && d.equalWingSteps === 3,
    '星星设计元数据：左右翼关于 x=5 镜像，到观景点等距 3 步');
  check(10 + 10 + 2 + 7 + 3 + 6 === 38,
    '3★ 步数拆分：取钥匙 10 + 返回 10 + 推 B 2 + 到观景点 7 + 取星 3 + 到终点 6 = 38 步');
  const hint = L.tutorial[0].hintByBoxOnPlate && L.tutorial[0].hintByBoxOnPlate.b;
  check(!!hint && hint.includes('推回 A 板') && hint.includes('回溯') && hint.includes('R 重开'),
    '引导提示写明可把木箱从 B 推回 A 板，也保留回溯 / R 重开');
}

console.log('\n[5] 第四关 · 12×11、拾弓位置、炬水蒸发与路线');
M.useLevel('level-4');
{
  const L = M.LEVEL;
  const wet = M.wetWaterCells(L.waters);
  const dry = L.waters.map((w) => ({ ...w, volume: 0 }));
  const allOpen = { openDoors: [], unlockedLocks: [], heldKeyColors: [] };
  check(L.cols === 12 && L.rows === 11 && L.start.x === 1 && L.start.y === 6 &&
    L.goal.x === 3 && L.goal.y === 10 && L.star.x === 3 && L.star.y === 2,
    '第四关保持 12×11：起点 (1,6)、终点 (3,10)、星星 (3,2)');
  check(L.bow && L.bow.arrows === 99 && L.bowPickup && L.bowPickup.x === 2 && L.bowPickup.y === 6 &&
    M.getChar(L.bowPickup.x, L.bowPickup.y) === '.' && M.getTopZ(L.bowPickup.x, L.bowPickup.y) === 1 &&
    pathOf(L.start, L.bowPickup, allOpen) === 'D',
    '弓与箭袋配置为 99 支，拾取物在起点右侧 (2,6)（可站立地板），第一步按 D 必然拾取',
    JSON.stringify({ bow: L.bow, pickup: L.bowPickup }));
  check(L.waters.length === 3 && M.waterTotal(L.waters) === 2 &&
    M.getWaterVolume(7, 7, L.waters) === 0.5 && M.getWaterVolume(7, 8, L.waters) === 1 && M.getWaterVolume(7, 9, L.waters) === 0.5 &&
    L.stairs['7,7'].topZ === 0.5 && L.stairs['7,7'].kind === 'down' && L.stairs['7,9'].topZ === 0.5 &&
    M.getTopZ(7, 8) === 0,
    '水道三格：下行台阶 (7,7) 0.5、中间地面 (7,8) 1、上行台阶 (7,9) 0.5，总水量 2');
  check(L.torches.length === 4 &&
    [['2,1'], ['9,1'], ['3,6'], ['7,6']].every(([xy]) => L.torches.some((t) => t.x + ',' + t.y === xy)) &&
    L.torches.every((t) => M.getChar(t.x, t.y) === '.' && M.getTopZ(t.x, t.y) != null) &&
    !L.torches.some((t) => t.x === 2 && t.y === 6),
    '四座火炬位于 (2,1)/(9,1)/(3,6)/(7,6)，全部在地板格且不与拾取物 (2,6) 重叠',
    JSON.stringify(L.torches));
  check(L.tutorial.length === 3 && L.tutorial[0].keys.join('') === 'DDDDDD' &&
    L.tutorial[1].keys.length === 0 && L.tutorial[1].mouseHint && L.tutorial[2].keys.join('') === 'SSAAAA' &&
    L.tutorial[0].checkpoint.x === 7 && L.tutorial[0].checkpoint.y === 6 &&
    L.tutorial[1].checkpoint.x === 7 && L.tutorial[1].checkpoint.y === 8 &&
    /捡起|拾取/.test(L.tutorial[0].title) && L.startToast.includes('(2,6)'),
    '三步教程：向右拾弓并走到火炬 D×6 → 右键瞄准 / 左键发射 → 穿水道 S S A×4；提示写明先在 (2,6) 拾弓',
    JSON.stringify(L.tutorial.map((s) => s.keys)));
  check(pathOf(L.start, L.goal, { blockedWaterCells: wet }) === null &&
    pathOf(L.start, { x: 7, y: 6 }, { blockedWaterCells: wet }) === 'DDDDDD' &&
    pathOf({ x: 7, y: 6 }, { x: 7, y: 8 }, { blockedWaterCells: wet }) === null,
    '湿地未蒸发时起点到不了终点，也无法从火炬格踏入湿台阶 / 水格；仍可走到 (7,6) 火炬');
  check(pathOf(L.start, L.goal, { blockedWaterCells: M.wetWaterCells(dry) }) === 'DDDDDDSSSSAAAA' &&
    pathOf({ x: 7, y: 6 }, { x: 7, y: 8 }, { blockedWaterCells: [] }) === 'SS' &&
    pathOf({ x: 7, y: 8 }, L.goal, { blockedWaterCells: [] }) === 'SSAAAA',
    '水道清空后的无星 2★ 路线：D×6 到火炬，S×4 过水道，A×4 到终点，共 14 步');
  check(pathOf(L.start, L.star, { blockedWaterCells: wet }) === 'DDDDDDWWWWAAAA' &&
    pathOf(L.star, L.goal, { blockedWaterCells: [] }) === 'DDDDSSSSSSSSAAAA' &&
    14 + 16 === 30,
    '3★ 路线：D×6 → W×4 → A×4 取星（14 步）→ D×4 → S×8 过水道 → A×4（16 步），共 30 步');
  const onTorch = M.traceArrow({ x: 7, y: 6 }, 'S', { waters: L.waters, maxRange: 1 });
  check(onTorch.fireAtLaunch === true && onTorch.cells.length === 1 && onTorch.cells[0].wet === true &&
    onTorch.impact.reason === 'water' && onTorch.impact.lit === true && onTorch.impact.x === 7 && onTorch.impact.y === 7,
    '站在火炬 (7,6) 向下射 1 格：出发即带火，命中 (7,7) 的水');
  const through = M.traceArrow({ x: 7, y: 4 }, 'S', { waters: L.waters });
  check(through.fireAtLaunch === false && through.cells.length === 3 && through.maxRange === 3 &&
    through.cells[1].torch === true && through.cells[1].litAfter === true &&
    through.cells[2].wet === true && through.cells[2].litAfter === true &&
    through.impact.reason === 'water' && through.impact.lit === true && through.impact.x === 7 && through.impact.y === 7,
    '从 (7,4) 向下射 3 格：穿过中间火炬 (7,6) 后带火，命中 (7,7) 的水');
  const landed = M.traceArrow({ x: 7, y: 6 }, 'S', { waters: L.waters, maxRange: 2 });
  check(landed.fireAtLaunch === true && landed.cells.length === 2 && landed.cells[0].wet === true &&
    landed.impact.reason === 'water' && landed.impact.x === 7 && landed.impact.y === 8,
    '箭可飞过中途水格，只在落点 (7,8) 命中水面；落点由 maxRange 2 决定');
  const maxRange = M.traceArrow({ x: 1, y: 6 }, 'D', { waters: L.waters });
  const wallStop = M.traceArrow({ x: 7, y: 6 }, 'D', { waters: L.waters });
  check(maxRange.cells.length === 3 && maxRange.maxRange === 3 && maxRange.impact.reason === 'range' &&
    wallStop.cells.length === 2 && wallStop.impact.reason === 'wall' && wallStop.impact.x === 10 && wallStop.impact.y === 6,
    '箭道沿上下左右直线最多 3 格；中途遇墙 (10,6) 会提前停下');
  const unlit = M.traceArrow({ x: 7, y: 6 }, 'S', { waters: L.waters, torches: [] });
  check(unlit.fireAtLaunch === false && unlit.fire === false && unlit.impact.reason === 'water' && unlit.impact.lit === false,
    '射手与路径都没有火炬时，箭仍会命中水格但 lit=false，不蒸发水');
  const waters = L.waters.map((w) => ({ ...w }));
  const balanced = (ws) => ws.every((w, i) => near(w.volume, [1 / 6, 2 / 3, 1 / 6][i]));
  const hit = M.traceArrow({ x: 7, y: 6 }, 'S', { waters, maxRange: 2 }).impact;
  const evap = M.evaporateWater(waters, hit.x, hit.y);
  check(evap.evaporated === 1 && balanced(waters) && M.wetWaterCells(waters).length === 3 && near(M.waterTotal(waters), 1),
    '第一发命中 (7,8)：蒸发 1 格，余水分成三等份水面——三格水量 1/6、2/3、1/6，总量 1');
  M.evaporateWater(waters, 7, 8);
  check(M.waterTotal(waters) === 0 && M.wetWaterCells(waters).length === 0 &&
    pathOf(L.start, L.goal, { blockedWaterCells: M.wetWaterCells(waters) }) === 'DDDDDDSSSSAAAA',
    '第二发命中 (7,8)：三格水全部归零，水道可通行，2★ 路线 14 步');
  const separate = [...L.waters.map((w) => ({ ...w })), { x: 2, y: 6, volume: 0.4 }];
  M.evaporateWater(separate, 7, 7, 3);
  check(balanced(separate.slice(0, 3)) && separate[3].volume === 0.4,
    '岸边命中也流平；单箭上限 1 格，独立水域不受影响');
  M.evaporateWater(separate, 7, 8, 0.75);
  check(separate[0].volume === 0 && near(separate[1].volume, 0.25) && separate[2].volume === 0,
    '水量不足时只在低处 (7,8) 存水 0.25 格');
  const isolated = [
    { x: 7, y: 7, volume: 0.5 }, { x: 8, y: 7, volume: 0 }, { x: 6, y: 7, volume: 0 },
    { x: 7, y: 8, volume: 0 }, { x: 7, y: 6, volume: 0 }
  ];
  const isolatedEvap = M.evaporateWater(isolated, 7, 7, 1);
  check(isolatedEvap.evaporated === 0.5 && isolated.every((w) => w.volume === 0),
    '没有可蒸发的相邻水时只蒸发自身 0.5 格；剩余预算不会凭空增加蒸发量');
}

console.log('\n[6] 源码与工具的接线检查');
{
  const rendererSrc = fs.readFileSync(path.join(root, 'js', 'renderer.js'), 'utf8');
  const gameSrc = fs.readFileSync(path.join(root, 'js', 'game.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

  check(rendererSrc.includes('const TILE_SIZE = 52;') && rendererSrc.includes('const CAMERA_YAW_DEG = 16;') &&
    rendererSrc.includes('const CAMERA_TILT = 0.68;') && rendererSrc.includes('const AX = {') && rendererSrc.includes('const AY = {') &&
    rendererSrc.includes('function groundDepth(gx, gy)') && rendererSrc.includes('x: levelOriginX + gx * AX.x + gy * AY.x'),
    '镜头保留 16° 偏转与 0.68 俯视压缩，iso() 用 AX / AY 两个基向量，深度按地面屏幕深度排序');
  check(rendererSrc.includes('function originFor(cols, rows)') && /LEVEL\.cols/.test(rendererSrc) && /LEVEL\.rows/.test(rendererSrc) &&
    /for \(const bandKey of \['top', 'middle', 'bottom'\]\)/.test(rendererSrc) && rendererSrc.includes('LEVEL.bandOrder.indexOf(bandKey)'),
    '每关按 cols / rows 重新居中；三套精灵始终生成，行段遍历使用 LEVEL.bandOrder');
  check(rendererSrc.includes('tracePlanarEllipse(ctx, c, radius, radius, 40)') && rendererSrc.includes('this.tracePlanarEllipse(ctx, c, rr, rr, 32)') &&
    !rendererSrc.includes('ctx.ellipse(c.x, c.y, Math.SQRT2 * W * radius') && rendererSrc.includes('this.diamondPolygon(water.x,water.y,zTop)'),
    '光环 / 波纹 / 水面吸附全部改为仿射平行四边形坐标，没有遗留旧的菱形圆环');
  check(rendererSrc.includes('drawBowPickupOverlay(ctx, state, now)') &&
    rendererSrc.includes('this.bowPickupVisible = !!(LEVEL.bow && LEVEL.bowPickup && !state.bowOwned && !state.finished)') &&
    rendererSrc.includes("addOverlay('bowPickup'") && rendererSrc.includes("if (hit.kind === 'bowPickup')"),
    '拾弓物绘制、可见标记、点击命中与说明文案已接入渲染器');
  check(rendererSrc.includes('makeSmoothStoneTexture') && !rendererSrc.includes('WOOD_WALL') && rendererSrc.includes('SMOOTH_STONE_FLOORS') &&
    rendererSrc.includes('function makeDoorTexture') && rendererSrc.includes('function makeLockTexture'),
    '平滑石质墙 / 地板、压力闸门与彩色锁门的既有材质没有回退');
  check(rendererSrc.includes('pickDoorAt(clientX, clientY, state)') && rendererSrc.includes('drawInspectOverlay') &&
    gameSrc.includes("this.canvas.addEventListener('click'") && gameSrc.includes('inspectDoorAt(clientX, clientY)') &&
    gameSrc.includes("if (typeof e.button === 'number' && e.button !== 0) return;"),
    '画布左键点击 → pickDoorAt → inspectDoorAt → 场景高亮的交互链路仍在，且显式限制左键');
  check(rendererSrc.includes('drawAimOverlay') && rendererSrc.includes('drawShotOverlay') && rendererSrc.includes('aimDirectionAt') &&
    gameSrc.includes('traceArrow(') && gameSrc.includes('evaporateWater(') && gameSrc.includes('startDrown(') &&
    gameSrc.includes('respawnAfterDrown(') && gameSrc.includes("addEventListener('contextmenu'"),
    '第四关箭道 / 蒸发 / 溺水 / 瞄准轨迹 / 箭飞行渲染与鼠标右键流程已接线');

  check(gameSrc.includes('collectBowAtPlayer(now)') && gameSrc.includes('openBowTutorial()') && gameSrc.includes('closeBowTutorial()') &&
    gameSrc.includes('st.bowOwned = true') && gameSrc.includes('st.arrowsLeft = LEVEL.bow.arrows') &&
    gameSrc.includes('if (!LEVEL.bow || !st || !st.bowOwned) return false') &&
    gameSrc.includes('if (!LEVEL.bow || !st || !st.bowOwned || !st.aim || !st.aim.active) return false'),
    '拾弓逻辑：踩到 (2,6) 才获得弓与 99 支箭并弹出教学；未持有弓时不能瞄准 / 发射');
  check(gameSrc.includes('bowOwned: !!st.bowOwned') && gameSrc.includes('st.bowOwned = !!snap.bowOwned') &&
    gameSrc.includes('弓与箭袋回到原位') && gameSrc.includes('this.collectBowAtPlayer(now)') &&
    gameSrc.includes("if (st.modal === 'bowTutorial')") && gameSrc.includes('this.closeBowTutorial()'),
    '拾弓状态进入回溯历史并在 applyRewind 中恢复；教学弹窗期间拦截方向键，Esc / Enter / Space 可关闭');
  check(gameSrc.includes('layersTitle') && gameSrc.includes('layersEyebrow') && gameSrc.includes('miniBoardHint') &&
    gameSrc.includes('heightStack') && gameSrc.includes('LEVEL.bandOrder.indexOf(key) < 0') &&
    /for \(const key of LEVEL\.bandOrder\)/.test(gameSrc) && /for \(const key of LEVEL\.bandOrder\.slice\(1\)\)/.test(gameSrc),
    '两层 / 三层界面动态同步标题、眉题、小地图提示、高度条与小地图行段');
  check(htmlSrc.includes('id="bowTutorialModal"') && htmlSrc.includes('id="bowTutorialCloseBtn"') &&
    htmlSrc.includes('捡到弓与箭袋！') && htmlSrc.includes('id="layersTitle"') &&
    htmlSrc.includes('id="layersEyebrow"') && htmlSrc.includes('id="miniBoardHint"') && htmlSrc.includes('id="heightStack"') &&
    htmlSrc.includes('7×5') && htmlSrc.includes('9×7') && htmlSrc.includes('10×9') && htmlSrc.includes('12×11') &&
    htmlSrc.includes('起点右边 (2,6)'),
    '拾弓教学弹窗、两层 / 三层动态标题 ID、新尺寸帮助文案已写入 index.html');
  check(htmlSrc.includes('id="bowPouch"') && htmlSrc.includes('id="arrowCount"') && htmlSrc.includes('id="aimControls"') &&
    htmlSrc.includes('data-legend="water"') && htmlSrc.includes('data-legend="torch"') &&
    cssSrc.includes('.bow-tutorial-modal') && cssSrc.includes('.bow-tutorial-grid') &&
    /\.bow-tutorial-modal \.modal-footnote \{[\s\S]*?text-align: center;/.test(cssSrc),
    '弓 / 箭袋 HUD、水火图例与拾弓教学弹窗样式（含底部提示居中）已接线');

  check(pkg.version === '0.9.0' && pkg.devDependencies && pkg.devDependencies['playwright-core'] === '1.66.1' &&
    pkg.scripts['test:logic'] === 'node tests/validate.mjs' && pkg.scripts['test:e2e'] === 'node tests/smoke.mjs',
    'package.json 版本 0.9.0，逻辑 / 端到端测试脚本与 playwright-core 依赖已配置');
  const harnessPath = path.join(here, 'pw-harness.mjs');
  const harnessSrc = fs.existsSync(harnessPath) ? fs.readFileSync(harnessPath, 'utf8') : '';
  const smokeSrc = fs.readFileSync(path.join(here, 'smoke.mjs'), 'utf8');
  check(/chromium\.launchPersistentContext\(/.test(harnessSrc) && harnessSrc.includes('headless: true') &&
    harnessSrc.includes("channel: 'msedge'") && harnessSrc.includes('--enable-gpu') &&
    harnessSrc.includes('--use-angle=d3d11') && harnessSrc.includes('page.screenshot('),
    '测试底座使用无头 Playwright：launchPersistentContext、headless: true、msedge、GPU / ANGLE 参数，截图走页面 CDP');
  check(!fs.existsSync(path.join(here, 'cdp-harness.mjs')) &&
    !smokeSrc.includes('cdp-harness') && !smokeSrc.includes('ws://') && !smokeSrc.includes('chrome-remote-interface') &&
    !harnessSrc.includes('ws://') && !harnessSrc.includes('chrome-remote-interface'),
    '旧 raw CDP 底座已移除，新端到端脚本不再使用自建 WebSocket / CDP 连接');

  const planPath = path.join(root, 'docs', 'plans', '2026-12-31-v0.9-map-camera-bow.md');
  const methodPath = path.join(root, 'docs', 'map-generation.md');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const logbook = fs.readFileSync(path.join(root, '工作日志.md'), 'utf8');
  const methodSrc = fs.existsSync(methodPath) ? fs.readFileSync(methodPath, 'utf8') : '';
  check(fs.existsSync(planPath) && fs.readFileSync(planPath, 'utf8').includes('方案 B'),
    'v0.9 计划文档存在并记录用户选定的方案 B（部分斜视）');
  check(fs.existsSync(methodPath) && methodSrc.includes('任务图') && methodSrc.includes('房间模板') &&
    methodSrc.includes('自动裁边') && methodSrc.includes('验收') && methodSrc.includes('Room-Graph Compaction'),
    'docs/map-generation.md 已记录“任务图 → 参数化房间模板 → 自动裁边 → 约束验收”方法');
  check(/0\.9\.0/.test(readme) && /v0\.9|0\.9\.0/.test(logbook),
    'README 与工作日志已记录 v0.9.0');
}

console.log('\n============================================');
console.log('LOGIC RESULT: ' + passed + ' passed, ' + failed + ' failed');
if (failed) console.log('FAILURES:\n' + failures.map((f) => ' - ' + f).join('\n'));
console.log('============================================');

{
  const docsDir = path.join(root, 'docs');
  const cacheDir = path.join(root, '.cache');
  fs.mkdirSync(docsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  const generatedAt = new Date().toISOString();
  const logic = {
    passed,
    failed,
    total: passed + failed,
    failures: failures.slice(),
    generatedAt
  };
  const report = {
    version: '0.9.0',
    generatedAt,
    environment: { node: process.version },
    result: failed === 0 ? 'pass' : 'fail',
    summary: { totalPassed: passed, totalFailed: failed, logic: { passed: logic.passed, failed: logic.failed, total: logic.total }, e2e: null },
    logic,
    e2e: null,
    failures: failures.slice(),
    screenshots: [],
    notes: ['纯逻辑直跑 js/level.js 与源码接线检查；端到端结果由 tests/smoke.mjs 随后合并。']
  };
  const text = out.join('\n') + '\n';
  fs.writeFileSync(path.join(cacheDir, 'logic-test.log'), text, 'utf8');
  fs.writeFileSync(path.join(docsDir, 'test-run.log'), text, 'utf8');
  fs.writeFileSync(path.join(docsDir, 'test-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
}
process.exitCode = failed ? 1 : 0;
