/*
 * 无头 Playwright 端到端冒烟测试（v0.9.0）。
 * 运行：node tests/smoke.mjs（或 npm run test:e2e）
 *
 * 所有浏览器交互都通过 playwright-core 的 DOM 事件驱动，截图走 page.screenshot；
 * 不调用物理键鼠、有头浏览器或全屏截图。测试会写 docs/test-report.json 与 docs/test-run.log（UTF-8）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser, sleep, ROOT } from './pw-harness.mjs';

const docsDir = path.join(ROOT, 'docs');
const cacheDir = path.join(ROOT, '.cache');
const logPath = path.join(docsDir, 'test-run.log');
const reportPath = path.join(docsDir, 'test-report.json');
const logicLogPath = path.join(cacheDir, 'logic-test.log');

let passed = 0;
let failed = 0;
const failures = [];
const out = [];
const shots = [];
function log(...args) {
  const line = args.map((v) => (v == null ? '' : String(v))).join(' ');
  out.push(line);
  console.log(line);
}
function check(cond, msg, detail) {
  if (cond) {
    passed += 1;
    log('  PASS  ' + msg);
  } else {
    failed += 1;
    const text = msg + (detail !== undefined ? ' | ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '');
    failures.push(text);
    log('  FAIL  ' + text);
  }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

let prevReport = null;
try { prevReport = JSON.parse(fs.readFileSync(reportPath, 'utf8')); } catch (err) { /* no previous report */ }

let browser = null;
let fatal = null;
let pageErrors = [];

try {
  browser = await launchBrowser({ width: 1440, height: 900 });
  const b = browser;
  const page = b.page;

  const move = async (seq, ms = 235) => { await b.moveSequence(seq, ms); await sleep(110); };
  const dismissModal = async () => {
    let s = await b.snapshot();
    if (s && s.modal) {
      await b.press('Escape', 420);
      s = await b.snapshot();
      if (s.modal) await b.press('Escape', 420);
    }
  };
  const restart = async () => {
    await dismissModal();
    await b.press('r', 480);
    await sleep(140);
  };
  const switchLevel = async (id) => {
    await dismissModal();
    await b.click('.level-tab[data-level="' + id + '"]', 560);
    await sleep(240);
  };
  const cellPoint = async (x, y, extra = 0) => b.evalJs(
    'window.__mazeGame.renderer.clientPointForCell(' + x + ', ' + y + ', ' + extra + ')'
  );
  const waterPoint = async (x, y) => b.evalJs(
    '(() => { const g = window.__mazeGame; const w = g.state.waters.find(w => w.x === ' + x + ' && w.y === ' + y +
    '); return g.renderer.clientPointForCell(' + x + ', ' + y + ', w ? w.volume : 0); })()'
  );
  const holdAim = async (pt) => {
    await page.mouse.move(pt.x, pt.y);
    await sleep(90);
    await page.mouse.down({ button: 'right' });
    await sleep(170);
  };
  const releaseAim = async () => {
    await page.mouse.up({ button: 'right' });
    await sleep(170);
  };
  const fireWhileHeld = async (settleMs = 850) => {
    await page.mouse.down({ button: 'left' });
    await sleep(90);
    await page.mouse.up({ button: 'left' });
    await sleep(settleMs);
  };
  const shoot = async (name, fullPage = false) => {
    await b.screenshot(name, !!fullPage);
    shots.push(name);
    return name;
  };

  /* 每关的旧纪录键写入伪造值：新版本必须继续使用新键，不把旧键当作本局纪录。 */
  await b.evalJs(`(() => {
    localStorage.clear();
    const fake = JSON.stringify({ elapsedMs: 1, steps: 1, stars: 3, falls: 0, drowns: 0, rewinds: 0, starCollected: true });
    for (const key of ['layeredMaze.best.v2', 'layeredMaze.best.level2.v1', 'layeredMaze.best.level3.v1', 'layeredMaze.best.level4.v1']) {
      localStorage.setItem(key, fake);
    }
    return true;
  })()`);

  log('==================== E2E · headless Playwright / msedge · 1440×900 ====================');

  /* ------------------------------------------------------------------ */
  log('\n[1] 四关初始画面、层级 UI 与镜头角度');
  let s = await b.snapshot();
  check(s.levelId === 'level-1' && s.cols === 7 && s.rows === 5, '第一关为 7×5', [s.levelId, s.cols, s.rows]);
  check(s.bandOrder.join(',') === 'top,bottom' && s.bands.length === 2 &&
    s.bands[0].floorZ === 1 && s.bands[1].floorZ === 0,
    '第一关只有 top / bottom 两层（+1 / 0）', s.bands);
  check(s.x === 1 && s.y === 1 && s.goal.x === 3 && s.goal.y === 3 && s.star.x === 5 && s.star.y === 4 && s.steps === 0,
    '起点 (1,1)、终点 (3,3)、星星 (5,4)', [s.x, s.y, s.goal, s.star]);
  check(s.layersTitle === '两层地形' && s.layersEyebrow === 'TWO TERRACES' &&
    s.miniBoardHint.includes('上 / 下两层') && s.heightStackText.replace(/\s+/g, '') === '上层+1下层0',
    '第一关界面动态显示“两层地形 / TWO TERRACES / 上下两层 / 上层+1 下层0”',
    [s.layersTitle, s.layersEyebrow, s.miniBoardHint, s.heightStackText]);
  const rowTop = s.bandRows.find((r) => r.key === 'top');
  const rowMid = s.bandRows.find((r) => r.key === 'middle');
  const rowBot = s.bandRows.find((r) => r.key === 'bottom');
  check(s.bandRows.length === 3 && rowMid && rowMid.hidden === true && rowMid.display === 'none' &&
    rowTop && !rowTop.hidden && rowTop.display !== 'none' && rowBot && !rowBot.hidden && rowBot.display !== 'none',
    '第一关隐藏 DOM 中的中行，只显示上层与下层两项', s.bandRows);
  check(s.gridPillText === '7 × 5 网格' && s.miniMapAria.includes('7 列 5 行') &&
    s.guideTitle === '基本规则' && s.hintsEnabled === false && s.hintsUsed === false &&
    s.hintTogglePressed === 'false' && s.stepListHidden === true && s.bestKey === 'layeredMaze.best.v3',
    '网格徽标、小地图无障碍文本、默认基础规则与提示开关同步为新关',
    [s.gridPillText, s.miniMapAria, s.guideTitle, s.bestKey]);
  check(s.stored.l1v3 === null && s.stored.l1old && s.stored.l1old.steps === 1 && s.stored.l1old.elapsedMs === 1,
    '伪造的旧键 layeredMaze.best.v2 仍在原处，新键 v3 尚未被写入', s.stored);
  check(s.stepCards.length === 3 && s.guideProgress === '提示已关闭' && s.guideNote.includes('碰到终点就算过关'),
    '第一关默认只显示基本规则，自动教程路线已关闭', [s.stepCards.length, s.guideProgress, s.guideNote]);

  await b.click('#hintToggleBtn', 280);
  s = await b.snapshot();
  check(s.hintsEnabled === true && s.hintsUsed === true && s.hintTogglePressed === 'true' &&
    s.guideTitle === '新手引导' && s.guideProgress === '0 / 3' && !s.stepListHidden && s.guideKeys.length > 0,
    '打开提示后才显示教程卡、路线和下一步提示，并记录本局使用过提示',
    [s.hintsEnabled, s.hintsUsed, s.guideTitle, s.guideProgress, s.guideKeys]);
  await b.click('#hintToggleBtn', 220);
  await restart();

  const cam = s.renderer.constants;
  const rad = (deg) => (deg * Math.PI) / 180;
  const expAX = { x: 52 * Math.cos(rad(16)), y: 52 * 0.68 * Math.sin(rad(16)) };
  const expAY = { x: -52 * Math.sin(rad(16)), y: 52 * 0.68 * Math.cos(rad(16)) };
  const dAngle = (Math.atan2(cam.AX.y, cam.AX.x) * 180) / Math.PI;
  const sAngle = (Math.atan2(-cam.AY.x, cam.AY.y) * 180) / Math.PI;
  check(cam.CAMERA_YAW_DEG === 16 && cam.CAMERA_TILT === 0.68 && cam.TILE_SIZE === 52,
    '镜头参数：偏转 16°、俯视压缩 0.68、TILE_SIZE 52', [cam.CAMERA_YAW_DEG, cam.CAMERA_TILT, cam.TILE_SIZE]);
  check(near(cam.AX.x, expAX.x, 0.05) && near(cam.AX.y, expAX.y, 0.05) &&
    near(cam.AY.x, expAY.x, 0.05) && near(cam.AY.y, expAY.y, 0.05),
    'AX ≈ (49.99, 9.75)、AY ≈ (-14.33, 33.99)', { AX: cam.AX, AY: cam.AY });
  check(Math.abs(dAngle - 11.03) < 0.2 && Math.abs(sAngle - 22.87) < 0.2 &&
    near(cam.TOP_W, cam.AX.x - cam.AY.x, 0.02) && near(cam.TOP_H, cam.AX.y + cam.AY.y, 0.02),
    'D 轴朝右略下约 11.03°、S 轴朝下略左约 22.87°，顶面宽高与两轴一致',
    { dAngle, sAngle, TOP_W: cam.TOP_W, TOP_H: cam.TOP_H });
  await shoot('v09-01-level1-start.png');

  await b.click('#helpBtn', 300);
  s = await b.snapshot();
  check(s.helpOpen === true && s.modal === 'help', '点击帮助打开玩法说明', [s.helpOpen, s.modal]);
  const helpText = await b.evalJs("document.getElementById('helpModal').innerText");
  check(helpText.includes('7×5 两层地图') && helpText.includes('第二关 9×7') &&
    helpText.includes('第三关 10×9') && helpText.includes('第四关 12×11') &&
    helpText.includes('向左推 2 次') && helpText.includes('左翼星 (2,8)') &&
    helpText.includes('起点右边 (2,6)') && helpText.includes('每次最多蒸发 1 格水'),
    '帮助弹窗已同步四关尺寸、第二关推箱 2 次、第三关双翼与第四关拾弓位置');
  await b.click('#helpDoneBtn', 360);
  s = await b.snapshot();
  check(!s.helpOpen && s.modal === null, '帮助关闭后回到游戏');

  await switchLevel('level-2');
  s = await b.snapshot();
  check(s.levelId === 'level-2' && s.cols === 9 && s.rows === 7 && s.bandOrder.length === 3, '第二关 9×7、三段梯田', [s.cols, s.rows, s.bandOrder]);
  check(s.layersTitle === '三行梯田' && s.layersEyebrow === 'THREE TERRACES' &&
    s.miniBoardHint.includes('上 / 中 / 下三行') && s.heightStackText.replace(/\s+/g, '') === '上行+2中行+1下行0',
    '第二关界面切回“三行梯田 / THREE TERRACES / 上中下三行 / 上行+2 中行+1 下行0”',
    [s.layersTitle, s.layersEyebrow, s.miniBoardHint, s.heightStackText]);
  check(s.bandRows.length === 3 && s.bandRows.every((r) => !r.hidden && r.display !== 'none'),
    '第二关三行全部显示', s.bandRows);
  check(s.gridPillText === '9 × 7 网格' && s.guideTitle === '基本规则' &&
    s.box0 && s.box0.x === 4 && s.box0.y === 4 && s.plates[0].x === 2 && s.doors[0].x === 6,
    '第二关网格徽标、木箱 (4,4)、压力板 (2,4) 与门 (6,4) 正确', [s.gridPillText, s.guideTitle, s.box0, s.plates, s.doors]);
  check(s.stored.l2v2 === null && s.stored.l2old && s.stored.l2old.steps === 1 && s.stored.l2old.elapsedMs === 1,
    '第二关新键 level2.v2 尚未写入，旧键 level2.v1 保持伪造值', s.stored);
  await shoot('v09-02-level2-start.png');

  await switchLevel('level-3');
  s = await b.snapshot();
  check(s.levelId === 'level-3' && s.cols === 10 && s.rows === 9 && s.bandOrder.length === 3 &&
    s.start.x === 1 && s.start.y === 5 && s.goal.x === 8 && s.goal.y === 8 && s.star.x === 2 && s.star.y === 8,
    '第三关 10×9：起点 (1,5)、终点 (8,8)、星星 (2,8)', [s.cols, s.rows, s.start, s.goal, s.star]);
  check(s.layersTitle === '三行梯田' && s.bandRows.every((r) => !r.hidden) && s.gridPillText === '10 × 9 网格' &&
    s.guideTitle === '基本规则',
    '第三关三层 UI、网格徽标与默认基础规则正确', [s.layersTitle, s.gridPillText, s.guideTitle]);
  check(s.stored.l3v2 === null && s.stored.l3old && s.stored.l3old.steps === 1,
    '第三关新键 level3.v2 尚未写入，旧键 level3.v1 保持伪造值', s.stored);
  const p11 = await cellPoint(1, 1, 0);
  const p21 = await cellPoint(2, 1, 0);
  const p12 = await cellPoint(1, 2, 0);
  const viewScale = await b.evalJs('window.__mazeGame.renderer.viewTransform().scale');
  const actualDAng = (Math.atan2(p21.y - p11.y, p21.x - p11.x) * 180) / Math.PI;
  const actualSAng = (Math.atan2(-(p12.x - p11.x), p12.y - p11.y) * 180) / Math.PI;
  check(viewScale > 0.3 &&
    near((p21.x - p11.x) / viewScale, cam.AX.x, 0.08) && near((p21.y - p11.y) / viewScale, cam.AX.y, 0.08) &&
    Math.abs(actualDAng - 11.03) < 0.2,
    '画布实测：D 方向（向右一格）除以视图缩放后 = AX，屏幕角约 11.03°（向右略下）',
    { dx: p21.x - p11.x, dy: p21.y - p11.y, viewScale, actualDAng, AX: cam.AX });
  check(near((p12.x - p11.x) / viewScale, cam.AY.x, 0.08) && near((p12.y - p11.y) / viewScale, cam.AY.y, 0.08) &&
    Math.abs(actualSAng - 22.87) < 0.2,
    '画布实测：S 方向（向下一格）除以视图缩放后 = AY，屏幕角约 22.87°（向下略左）',
    { dx: p12.x - p11.x, dy: p12.y - p11.y, viewScale, actualSAng, AY: cam.AY });
  await shoot('v09-03-level3-start.png');

  await switchLevel('level-4');
  s = await b.snapshot();
  check(s.levelId === 'level-4' && s.cols === 12 && s.rows === 11 && s.start.x === 1 && s.start.y === 6 &&
    s.goal.x === 3 && s.goal.y === 10 && s.star.x === 3 && s.star.y === 2,
    '第四关保持 12×11：起点 (1,6)、终点 (3,10)、星星 (3,2)', [s.cols, s.rows, s.goal, s.star]);
  check(!s.bowOwned && s.arrowsLeft === 0 && s.bowPouchHidden === true && s.aimControlsHidden === true,
    '第四关开局不持有弓：箭袋 HUD 与瞄准提示隐藏', [s.bowOwned, s.arrowsLeft, s.bowPouchHidden, s.aimControlsHidden]);
  check(s.bowPickupVisible === true && s.bowPickup && s.bowPickup.x === 2 && s.bowPickup.y === 6 && s.guideKeys.length === 0,
    '拾弓物在 (2,6) 可见，默认不显示路线箭头', [s.bowPickup, s.bowPickupVisible, s.guideKeys]);
  check(s.waters.length === 3 && near(s.waters[0].volume, 0.5) && near(s.waters[1].volume, 1) &&
    near(s.waters[2].volume, 0.5) && s.torches.length === 4 &&
    s.torches.some((t) => t.x === 3 && t.y === 6) && !s.torches.some((t) => t.x === 2 && t.y === 6),
    '初始水量 0.5 / 1 / 0.5，四座火炬中 (3,6) 有火把且 (2,6) 留给拾取物', [s.waters, s.torches]);
  check(s.layersTitle === '三行梯田' && s.bandRows.every((r) => !r.hidden) && s.gridPillText === '12 × 11 网格' &&
    s.guideTitle === '基本规则' && s.stored.l4v2 === null && s.stored.l4old && s.stored.l4old.steps === 1,
    '第四关三层 UI、网格徽标、默认基础规则与新 / 旧纪录键状态正确',
    [s.layersTitle, s.gridPillText, s.guideTitle, s.stored]);
  await shoot('v09-04-level4-start.png');

  /* ------------------------------------------------------------------ */
  log('\n[2] 第一关：主线 4 步 / 3★ 10 步 / 虚空重生');
  await switchLevel('level-1');
  await move('ddss');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.finished && s.x === 3 && s.y === 3 && s.steps === 4 &&
    s.starsOn === 2 && s.starCollected === false && s.rewinds === 0,
    'DDSS 直线到终点：4 步、不取星、0 回溯、2★', [s.modal, s.x, s.y, s.steps, s.starsOn, s.starCollected]);
  check(s.stored.l1v3 && s.stored.l1v3.steps === 4 && s.stored.l1v3.stars === 2 &&
    s.stored.l1v3.starCollected === false && s.stored.l1old.steps === 1 && s.stored.l1old.elapsedMs === 1,
    '第一关新键 v3 记录 4 步 2★；旧键 v2 仍为伪造值，未被读取或覆盖', [s.stored.l1v3, s.stored.l1old]);

  await restart();
  await b.click('#hintToggleBtn', 220);
  await move('ddss');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.hintsUsed === true && s.starsOn === 1 &&
    s.resultGoals.map((g) => g.done).join(',') === 'true,false,false' && s.completeDesc.includes('不使用提示'),
    '打开提示后到达终点：第三颗星消失，通关说明改为不使用提示',
    [s.starsOn, s.hintsUsed, s.resultGoals, s.completeDesc]);

  await restart();
  s = await b.snapshot();
  check(s.x === 1 && s.y === 1 && s.steps === 0 && s.modal === null && s.layerKey === 'top' &&
    s.starCollected === false && s.hintsUsed === false, '第一关重新开始回到上层起点并重置提示记录', [s.x, s.y, s.steps, s.modal, s.layerKey, s.starCollected, s.hintsUsed]);
  await move('ddddsss');
  s = await b.snapshot();
  check(s.x === 5 && s.y === 4 && s.layerKey === 'bottom' && s.starCollected === true &&
    s.starVisible === false && s.steps === 7,
    'DDDDSSS 经台阶下到下层取星 (5,4)：7 步、星星不再悬浮', [s.x, s.y, s.layerKey, s.starCollected, s.starVisible, s.steps]);
  await shoot('v09-05-level1-star.png');
  await move('aaw');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.starsOn === 3 && s.steps === 10 && s.starCollected === true &&
    s.stored.l1v3 && s.stored.l1v3.steps === 10 && s.stored.l1v3.stars === 3 &&
    s.stored.l1old.steps === 1,
    'AAW 到达终点：3★ 10 步，新键 v3 记录 10 步 3★；旧键不变', [s.starsOn, s.steps, s.stored.l1v3, s.stored.l1old]);

  await restart();
  await move('ddddssasaa');
  await sleep(1500);
  s = await b.snapshot();
  check(s.falls === 1 && s.x === 3 && s.y === 3 && s.starCollected === false && s.steps === 9,
    '从下层 (3,4) 向左踏入虚空 (2,4)：坠落 1 次，重生在台阶底部终点 (3,3)，步数保留 9（坠落不计步）',
    [s.falls, s.x, s.y, s.steps, s.starCollected]);
  check(s.modal === 'complete' && s.finished && s.starsOn === 2 && s.stored.l1v3.stars === 3 &&
    s.stored.l1v3.steps === 10,
    '虚空重生触发终点结算 2★；3★ 最佳纪录仍保留', [s.modal, s.finished, s.starsOn, s.stored.l1v3]);

  /* ------------------------------------------------------------------ */
  log('\n[3] 第二关：门定位、推箱 2 次、2★ 18 步、3★ 32 步、回溯仍保留不使用提示星');
  await switchLevel('level-2');
  s = await b.snapshot();
  let pt = await cellPoint(6, 4, 0.5);
  await b.clickPoint(pt.x, pt.y, 'left', 320);
  s = await b.snapshot();
  check(s.renderer.inspect && s.renderer.inspect.kind === 'door' && s.renderer.inspect.id === s.doors[0].id &&
    s.renderer.inspect.open === false && s.renderer.inspect.targets.length === 1 &&
    s.renderer.inspect.targets[0].x === 2 && s.renderer.inspect.targets[0].y === 4,
    '左键点击关闭的闸门 (6,4)：高亮对应压力板 (2,4)', s.renderer.inspect);
  check(s.x === 1 && s.y === 4 && s.steps === 0 && s.historyLength === 0,
    '点击门只做定位提示，不计步、不移动', [s.x, s.y, s.steps, s.historyLength]);
  check(s.toastText.includes('压力板') && s.toastText.includes('(2,4)'), '门定位提示写明压力板 (2,4)', s.toastText);
  await shoot('v09-07-level2-door-inspect.png');

  await move('d');
  s = await b.snapshot();
  check(s.x === 2 && s.y === 4 && s.steps === 1 && s.pressedPlates.join(',') === 'a' &&
    s.openDoorIds.join(',') === s.doors[0].id && s.guideKeys.length === 0,
    'D 踏上压力板 (2,4)：门临时打开，地图不显示自动路线', [s.x, s.y, s.steps, s.pressedPlates, s.openDoorIds, s.guideKeys]);
  await move('dsddw');
  s = await b.snapshot();
  check(s.x === 5 && s.y === 4 && s.steps === 6 && s.box.x === 4 && s.box.y === 4 && s.stepIndex === 2 &&
    s.guideKeys.length === 0 && s.guideNote.includes('碰到终点就算过关'),
    'D S D D W 绕到木箱右侧 (5,4)：6 步；右侧仍只显示基本规则', [s.x, s.y, s.steps, s.box, s.stepIndex, s.guideKeys, s.guideNote]);
  await move('aa');
  s = await b.snapshot();
  check(s.x === 3 && s.y === 4 && s.box.x === 2 && s.box.y === 4 && s.boxPlates.join(',') === 'a' &&
    s.pressedPlates.join(',') === 'a' && s.openDoorIds.join(',') === s.doors[0].id && s.steps === 8 &&
    s.guideKeys.length === 0,
    'AA 向左推箱 2 次到 (2,4) 压力板：门保持打开，8 步，仍不显示自动路线',
    [s.x, s.y, s.box, s.boxPlates, s.pressedPlates, s.openDoorIds, s.steps, s.guideKeys]);
  await shoot('v09-06-level2-box-on-plate.png');

  pt = await cellPoint(6, 4, 0);
  await b.clickPoint(pt.x, pt.y, 'left', 300);
  s = await b.snapshot();
  check(s.renderer.inspect && s.renderer.inspect.kind === 'door' && s.renderer.inspect.open === true &&
    s.renderer.inspect.targets.some((t) => t.x === 2 && t.y === 4) && s.steps === 8,
    '门打开后点击门框仍定位到压力板 (2,4)，状态不变', s.renderer.inspect);

  await move('ddddssaaaa');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.x === 3 && s.y === 6 && s.steps === 18 && s.starsOn === 2 &&
    s.starCollected === false && s.rewinds === 0,
    '穿门到终点 (3,6)：2★ 18 步、不取星、0 回溯', [s.modal, s.x, s.y, s.steps, s.starsOn, s.rewinds]);
  check(s.stored.l2v2 && s.stored.l2v2.steps === 18 && s.stored.l2v2.stars === 2 &&
    s.stored.l2old.steps === 1 && s.stored.l2old.elapsedMs === 1,
    '第二关新键 level2.v2 记录 18 步 2★；旧键 level2.v1 保持伪造值', [s.stored.l2v2, s.stored.l2old]);

  await restart();
  await move('ddsddwaa');
  await move('ddddwwwaaaa');
  s = await b.snapshot();
  check(s.x === 3 && s.y === 1 && s.layerKey === 'top' && s.starCollected === true && s.steps === 19,
    '3★ 支线：8 步推箱压板 + DDDDWWWAAAA 上星阁取星 (3,1)，共 19 步、未回溯',
    [s.x, s.y, s.layerKey, s.starCollected, s.steps]);
  await move('ddddsssssaaaa');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.starsOn === 3 && s.steps === 32 && s.rewinds === 0 &&
    s.starCollected === true && s.stored.l2v2 && s.stored.l2v2.steps === 32 && s.stored.l2v2.stars === 3,
    '回到终点：3★ 32 步，新纪录 3★；旧键不变', [s.starsOn, s.steps, s.rewinds, s.stored.l2v2]);

  await restart();
  await move('d');
  await b.click('#undoBtn', 420);
  s = await b.snapshot();
  check(s.x === 1 && s.y === 4 && s.steps === 0 && s.rewinds === 1 && s.historyLength === 0 &&
    s.pressedPlates.length === 0 && s.openDoorIds.length === 0,
    '撤回踏上压力板的一步：回到起点、计 1 次回溯、门关闭', [s.x, s.y, s.steps, s.rewinds, s.pressedPlates, s.openDoorIds]);
  await move('ddsddwaaddddssaaaa');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.steps === 18 && s.rewinds === 1 && s.starCollected === false &&
    s.starsOn === 2 && s.resultGoals.map((g) => g.done).join(',') === 'true,false,true' &&
    s.finalRewinds === '1',
    '使用过回溯且未取星的强制通关：18 步、1 回溯、保留不使用提示星', [s.steps, s.rewinds, s.starsOn, s.resultGoals, s.finalRewinds]);
  check(s.stored.l2v2 && s.stored.l2v2.stars === 3 && s.stored.l2v2.steps === 32,
    '1★ 通关不会覆盖已有的 3★ 最佳纪录', s.stored.l2v2);

  /* ------------------------------------------------------------------ */
  log('\n[4] 第三关：锁门定位、A→钥匙→B→锁门、3★ 38 步、锁门回溯');
  await switchLevel('level-3');
  s = await b.snapshot();
  pt = await cellPoint(5, 7, 0.5);
  await b.clickPoint(pt.x, pt.y, 'left', 320);
  s = await b.snapshot();
  check(s.renderer.inspect && s.renderer.inspect.kind === 'lock' && s.renderer.inspect.id === 'violet-lock' &&
    s.renderer.inspect.open === false && s.renderer.inspect.targets.length === 1 &&
    s.renderer.inspect.targets[0].x === 5 && s.renderer.inspect.targets[0].y === 1 &&
    s.renderer.inspect.targets[0].showIcon === false && s.renderer.inspect.targets[0].ghost === false,
    '左键点击紫色锁门 (5,7)：高亮同色紫钥匙原位 (5,1)；钥匙仍在场上时直接圈住真实钥匙、不叠第二枚浮标',
    s.renderer.inspect);
  check(s.x === 1 && s.y === 5 && s.steps === 0 && s.historyLength === 0 &&
    s.toastText.includes('紫色锁门') && s.toastText.includes('紫钥匙') && s.toastText.includes('(5,1)'),
    '锁门定位提示写明紫钥匙与 (5,1)，状态不变', [s.steps, s.historyLength, s.toastText]);
  await shoot('v09-08-level3-lock-inspect.png');

  await move('dwddddwwaw');
  s = await b.snapshot();
  check(s.x === 5 && s.y === 1 && s.steps === 10 && s.keysTaken.join(',') === 'violet-key' &&
    s.keysHeld.join(',') === 'violet-key' && s.unlockedLocks.length === 0 &&
    s.openDoorIds.includes('gate-a') && !s.openDoorIds.includes('gate-b') &&
    s.stepIndex === 1 && s.keyPouchHidden === false && s.keyChips.some((c) => c.state === 'held'),
    'D 推箱上 A 板 → WDDDDWWAW 取紫钥匙 (5,1)：10 步，钥匙袋显示携带中',
    [s.x, s.y, s.steps, s.keysTaken, s.keysHeld, s.openDoorIds, s.keyChips]);
  pt = await cellPoint(5, 7, 0.5);
  await b.clickPoint(pt.x, pt.y, 'left', 300);
  s = await b.snapshot();
  check(s.renderer.inspect && s.renderer.inspect.kind === 'lock' &&
    s.renderer.inspect.targets.length === 1 && s.renderer.inspect.targets[0].showIcon === true &&
    s.toastText.includes('可由当前携带的紫钥匙解锁'),
    '携带钥匙时再次点击锁门：提示可由当前紫钥匙解锁', s.toastText);

  await move('dsssaaaasa');
  s = await b.snapshot();
  check(s.x === 1 && s.y === 5 && s.steps === 20 && s.stepIndex === 2 && s.box.x === 3 && s.box.y === 5 &&
    s.keysHeld.join(',') === 'violet-key' && s.guideKeys.length === 0 &&
    s.guideNote.includes('碰到终点就算过关'),
    '取钥匙后 DSSSAAAASA 原路返回木箱左侧 (1,5)：累计 20 步；右侧仍只显示基本规则',
    [s.x, s.y, s.steps, s.stepIndex, s.box, s.keysHeld, s.guideKeys, s.guideNote]);
  await move('dd');
  s = await b.snapshot();
  check(s.x === 3 && s.y === 5 && s.box.x === 4 && s.box.y === 5 && s.steps === 22 &&
    s.pressedPlates.includes('a') && s.boxPlates.includes('b') &&
    s.openDoorIds.includes('gate-a') && s.openDoorIds.includes('gate-b'),
    'DD：木箱从 A 板 (3,5) 推到 B 板 (4,5)，玩家站上 A 板，A / B 闸门同时打开',
    [s.x, s.y, s.box, s.steps, s.pressedPlates, s.boxPlates, s.openDoorIds]);
  await move('wddssss');
  s = await b.snapshot();
  check(s.x === 5 && s.y === 8 && s.steps === 29 && s.unlockedLocks.join(',') === 'violet-lock' &&
    s.keysHeld.length === 0 && s.keysTaken.join(',') === 'violet-key' &&
    s.keyChips.some((c) => c.state === 'used') && s.guideKeys.length === 0,
    'WDDSSSS 经 B 闸门下楼、进入锁门并消耗紫钥匙，抵达下层观景点 (5,8)：29 步，钥匙袋显示已用',
    [s.x, s.y, s.steps, s.unlockedLocks, s.keysHeld, s.keyChips, s.guideKeys]);
  await move('aaa');
  s = await b.snapshot();
  check(s.x === 2 && s.y === 8 && s.starCollected === true && s.steps === 32 && s.layerKey === 'bottom',
    '左翼 AAA 取星 (2,8)：32 步、未回溯', [s.x, s.y, s.starCollected, s.steps]);
  await shoot('v09-09-level3-star.png');
  await move('dddddd');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.x === 8 && s.y === 8 && s.steps === 38 && s.starsOn === 3 &&
    s.rewinds === 0 && s.starCollected === true && s.stored.l3v2 && s.stored.l3v2.steps === 38 && s.stored.l3v2.stars === 3,
    'D×6 到右翼终点 (8,8)：3★ 38 步，新键 level3.v2 记录 38 步 3★',
    [s.modal, s.x, s.y, s.steps, s.starsOn, s.rewinds, s.stored.l3v2]);
  check(s.stored.l3old && s.stored.l3old.steps === 1 && s.stored.l3old.elapsedMs === 1,
    '第三关旧键 level3.v1 保持伪造值，未被读取或覆盖', s.stored.l3old);

  log('\n[4b] 第三关：在锁门内回溯一步 → 锁门与钥匙复原 → 保留不使用提示星通关');
  await restart();
  await move('dwddddwwaw');
  await move('dsssaaaasa');
  await move('dd');
  await move('wddss');
  s = await b.snapshot();
  check(s.x === 5 && s.y === 6 && s.steps === 27 && s.unlockedLocks.length === 0 &&
    s.keysHeld.join(',') === 'violet-key',
    '抵达锁门上方台阶 (5,6)：27 步，锁门尚未解锁，紫钥匙仍在手', [s.x, s.y, s.steps, s.unlockedLocks, s.keysHeld]);
  await move('s');
  s = await b.snapshot();
  check(s.x === 5 && s.y === 7 && s.steps === 28 && s.unlockedLocks.join(',') === 'violet-lock' &&
    s.keysHeld.length === 0,
    'S 进入锁门 (5,7)：消耗紫钥匙并解锁', [s.x, s.y, s.steps, s.unlockedLocks, s.keysHeld]);
  await b.click('#undoBtn', 450);
  s = await b.snapshot();
  check(s.x === 5 && s.y === 6 && s.steps === 27 && s.rewinds === 1 && s.unlockedLocks.length === 0 &&
    s.keysHeld.join(',') === 'violet-key' && s.keysTaken.join(',') === 'violet-key' &&
    s.keyChips.some((c) => c.state === 'held'),
    '撤回进入锁门的一步：回到台阶 (5,6)、锁门重新锁住、紫钥匙回到手中', [s.x, s.y, s.steps, s.rewinds, s.unlockedLocks, s.keysHeld, s.keyChips]);
  check(s.toastText.includes('钥匙与锁门已复原') && s.toastText.includes('回溯不影响“不使用提示”星'),
    '回溯提示钥匙与锁门复原，并说明不影响不使用提示星', s.toastText);

  await move('ss');
  s = await b.snapshot();
  check(s.x === 5 && s.y === 8 && s.steps === 29 && s.unlockedLocks.join(',') === 'violet-lock' &&
    s.keysHeld.length === 0 && s.starCollected === false,
    '再次 S 进锁门、S 到观景点 (5,8)：29 步，未取星', [s.x, s.y, s.steps, s.unlockedLocks, s.keysHeld]);
  await move('ddd');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.x === 8 && s.y === 8 && s.steps === 32 && s.rewinds === 1 &&
    s.starCollected === false && s.starsOn === 2 &&
    s.resultGoals.map((g) => g.done).join(',') === 'true,false,true' && s.finalRewinds === '1',
    '不取星 + 1 次回溯的通关：32 步、2★，结算点亮到达终点与不使用提示', [s.x, s.y, s.steps, s.rewinds, s.starsOn, s.resultGoals]);
  check(s.stored.l3v2 && s.stored.l3v2.stars === 3 && s.stored.l3v2.steps === 38,
    '第三关 2★ 通关不覆盖已有 3★（38 步）最佳纪录', s.stored.l3v2);

  /* ------------------------------------------------------------------ */
  log('\n[5] 第四关：拾弓教学、鼠标瞄准、两发蒸水、2★ 14 步与 3★ 30 步');
  await switchLevel('level-4');
  s = await b.snapshot();
  pt = await cellPoint(3, 6, 0);
  await page.mouse.move(pt.x, pt.y);
  await sleep(90);
  await page.mouse.down({ button: 'right' });
  await sleep(180);
  s = await b.snapshot();
  check(s.aim.active === false && s.bowOwned === false && s.x === 1 && s.y === 6 && s.steps === 0,
    '未持有弓时右键不进入瞄准，角色仍在起点', [s.aim, s.bowOwned, s.x, s.y]);
  await page.mouse.up({ button: 'right' });
  await sleep(150);

  await b.press('d', 520);
  s = await b.snapshot();
  check(s.x === 2 && s.y === 6 && s.steps === 1 && s.bowOwned === true && s.arrowsLeft === 99 &&
    s.arrowHud === '99' && s.bowPouchHidden === false && s.aimControlsHidden === false &&
    s.bowPickupVisible === false && s.modal === 'bowTutorial' && s.bowTutorialOpen === true,
    '第一步 D 到 (2,6) 自动拾弓：99 支箭、HUD 出现、拾取物消失、弹出教学',
    [s.x, s.y, s.steps, s.bowOwned, s.arrowsLeft, s.arrowHud, s.bowPouchHidden, s.aimControlsHidden, s.bowPickupVisible, s.modal]);
  check(s.guideKeys.length === 0, '拾弓后默认仍不显示主线箭头', s.guideKeys);
  const bowTutText = await b.evalJs("document.getElementById('bowTutorialModal').innerText");
  check(bowTutText.includes('捡到弓与箭袋') && bowTutText.includes('按住右键瞄准') &&
    bowTutText.includes('射击不计步') && bowTutText.includes('每次最多蒸干 1 格水'),
    '拾弓教学弹窗写明右键瞄准、左键发射、射击不计步与每次最多蒸干 1 格水');
  await shoot('v09-10-level4-bow-tutorial.png');
  await b.press('d', 300);
  s = await b.snapshot();
  check(s.x === 2 && s.y === 6 && s.steps === 1 && s.modal === 'bowTutorial',
    '教学弹窗打开期间方向键被拦截，不移动', [s.x, s.y, s.steps, s.modal]);
  await b.click('#bowTutorialCloseBtn', 420);
  s = await b.snapshot();
  check(s.modal === null && !s.bowTutorialOpen && s.bowOwned === true && s.arrowsLeft === 99 &&
    s.toastText.includes('已装备弓与 99 支箭'),
    '点击“知道了，开始试箭”关闭教学，提示继续向右到火炬格', [s.modal, s.bowTutorialOpen, s.toastText]);

  await move('ddddd');
  s = await b.snapshot();
  check(s.x === 7 && s.y === 6 && s.steps === 6 && s.stepIndex === 1 &&
    s.guideKeys.length === 0 && s.guideNote.includes('碰到终点就算过关'),
    '沿中行走到火炬格 (7,6)：6 步；右侧仍只显示基本规则', [s.x, s.y, s.steps, s.stepIndex, s.guideKeys, s.guideNote]);

  pt = await waterPoint(7, 7); await holdAim(pt); s = await b.snapshot();
  check(s.aim.active && s.aim.dirKey === 'S' && s.aim.range === 1, '瞄准水格 (7,7)：方向 S、范围 1', s.aim);
  pt = await cellPoint(8, 6, 0); await page.mouse.move(pt.x, pt.y); await sleep(160); s = await b.snapshot();
  check(s.aim.active && s.aim.dirKey === 'D' && s.aim.range === 1, '按住右键移向右侧 (8,6)：方向 D、范围 1', s.aim);
  pt = await cellPoint(6, 6, 0); await page.mouse.move(pt.x, pt.y); await sleep(160); s = await b.snapshot();
  check(s.aim.active && s.aim.dirKey === 'A' && s.aim.range === 1, '移向左侧 (6,6)：方向 A、范围 1', s.aim);
  pt = await cellPoint(7, 5, 0); await page.mouse.move(pt.x, pt.y); await sleep(160); s = await b.snapshot();
  check(s.aim.active && s.aim.dirKey === 'W' && s.aim.range === 1, '移向上方 (7,5)：方向 W、范围 1', s.aim);
  pt = await waterPoint(7, 8); await page.mouse.move(pt.x, pt.y); await sleep(160); s = await b.snapshot();
  check(s.aim.active && s.aim.dirKey === 'S' && s.aim.range === 2, '瞄准水格 (7,8)：方向 S、范围 2（水面吸附）', s.aim);
  pt = await waterPoint(7, 9); await page.mouse.move(pt.x, pt.y); await sleep(160); s = await b.snapshot();
  check(s.aim.active && s.aim.dirKey === 'S' && s.aim.range === 3, '瞄准水格 (7,9)：方向 S、范围 3', s.aim);
  pt = await waterPoint(7, 8); await page.mouse.move(pt.x, pt.y); await sleep(160); s = await b.snapshot();
  check(s.aim.active && s.aim.dirKey === 'S' && s.aim.range === 2 && s.arrowsLeft === 99 && s.steps === 6,
    '回到水格 (7,8) 待发射：瞄准 S / 2 格，箭袋 99、步数 6', [s.aim, s.arrowsLeft, s.steps]);
  await shoot('v09-11-level4-aim.png');

  const trace = await b.evalJs(`(() => {
    const g = window.__mazeGame; const t = g.getArrowTrace(g.state);
    return { fire: t.fire, fireAtLaunch: t.fireAtLaunch, cells: t.cells.length,
      impact: t.impact && t.impact.reason, ix: t.impact && t.impact.x, iy: t.impact && t.impact.y };
  })()`);
  check(trace.fire === true && trace.fireAtLaunch === true && trace.cells === 2 &&
    trace.impact === 'water' && trace.ix === 7 && trace.iy === 8,
    '站在火炬上：箭道预览带火，2 格后落在 (7,8) 水面', trace);

  await fireWhileHeld(900);
  s = await b.snapshot();
  check(s.phase === 'idle' && s.arrowsLeft === 98 && s.steps === 6,
    '第一发：箭袋 99 → 98，射击不计步', [s.phase, s.arrowsLeft, s.steps]);
  const vols1 = s.waters.map((w) => w.volume);
  check(near(vols1[0], 1 / 6, 1e-4) && near(vols1[1], 2 / 3, 1e-4) && near(vols1[2], 1 / 6, 1e-4) &&
    near(s.watersTotal, 1, 1e-4),
    '第一发命中 (7,8)：蒸发 1 格，余水流平为 1/6、2/3、1/6，总量 1', { vols1, total: s.watersTotal });
  check(s.toastText.includes('蒸发 1 格水') && s.toastText.includes('余水已流平'),
    '第一发提示蒸发 1 格、余水已流平', s.toastText);
  await releaseAim();
  s = await b.snapshot();
  check(s.aim.active === false && s.renderer.cursor === '', '松开右键退出瞄准，光标恢复', [s.aim, s.renderer.cursor]);
  await shoot('v09-12-level4-first-shot.png');

  pt = await waterPoint(7, 8); await holdAim(pt); s = await b.snapshot();
  check(s.aim.active && s.aim.dirKey === 'S' && s.aim.range === 2,
    '水量变化后再次瞄准 (7,8) 水面：仍为 S、范围 2', s.aim);
  await fireWhileHeld(900);
  s = await b.snapshot();
  check(s.phase === 'idle' && s.arrowsLeft === 97 && s.steps === 6,
    '第二发：箭袋 97，步数仍为 6', [s.phase, s.arrowsLeft, s.steps]);
  check(s.waters.every((w) => near(w.volume, 0, 1e-6)) && near(s.watersTotal, 0, 1e-6) &&
    s.toastText.includes('水道已清空'),
    '第二发命中 (7,8)：三格水全部归零，提示水道已清空', [s.waters, s.watersTotal, s.toastText]);
  await releaseAim();
  s = await b.snapshot();
  check(s.guideKeys.length === 0, '水道清空后仍不自动显示路线箭头', s.guideKeys);
  await shoot('v09-13-level4-water-cleared.png');

  await move('ss');
  s = await b.snapshot();
  check(s.x === 7 && s.y === 8 && s.steps === 8 && s.stepIndex === 2,
    '踏入干涸水道 (7,8)：8 步，教学进入穿行步骤', [s.x, s.y, s.steps, s.stepIndex]);
  await move('ssaaaa');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.x === 3 && s.y === 10 && s.steps === 14 && s.starsOn === 2 &&
    s.starCollected === false && s.rewinds === 0 && s.drowns === 0 && s.arrowsLeft === 97,
    '水道蒸干后穿行到 (3,10)：2★ 14 步、0 回溯、0 溺水、剩 97 箭',
    [s.modal, s.x, s.y, s.steps, s.starsOn, s.starCollected, s.rewinds, s.drowns, s.arrowsLeft]);
  check(s.finalHazardLabel === '溺水' && s.finalFalls === '0' &&
    s.stored.l4v2 && s.stored.l4v2.steps === 14 && s.stored.l4v2.stars === 2 && s.stored.l4v2.drowns === 0,
    '第四关结算统计显示溺水 0，新键 level4.v2 记录 14 步 2★', [s.finalHazardLabel, s.finalFalls, s.stored.l4v2]);
  await shoot('v09-14-level4-complete-2star.png');

  await restart();
  s = await b.snapshot();
  check(s.x === 1 && s.y === 6 && s.steps === 0 && s.modal === null && s.bowOwned === false &&
    s.arrowsLeft === 0 && s.bowPouchHidden === true && s.aimControlsHidden === true && s.bowPickupVisible === true,
    '重新开始：弓与箭袋回到 (2,6) 拾取位，HUD 隐藏，箭数归零',
    [s.x, s.y, s.steps, s.bowOwned, s.arrowsLeft, s.bowPouchHidden, s.aimControlsHidden, s.bowPickupVisible]);
  check(near(s.waters[0].volume, 0.5) && near(s.waters[1].volume, 1) && near(s.waters[2].volume, 0.5) &&
    s.rewinds === 0 && s.finished === false && s.starCollected === false,
    '重新开始后水量恢复 0.5 / 1 / 0.5，步数、回溯与通关状态复位', [s.waters, s.rewinds, s.finished]);

  log('\n[5b] 第四关：回溯拾弓与箭袋 / 水量；溺水保留弓与箭');
  await b.press('d', 520);
  await b.press('Escape', 400);
  await b.press('d', 300);
  s = await b.snapshot();
  check(s.x === 3 && s.y === 6 && s.steps === 2 && s.bowOwned === true && s.arrowsLeft === 99,
    '拾弓并关闭教学后再走一步：到 (3,6)、2 步，持有弓', [s.x, s.y, s.steps, s.bowOwned, s.arrowsLeft]);
  await b.click('#undoBtn', 420);
  s = await b.snapshot();
  check(s.x === 2 && s.y === 6 && s.steps === 1 && s.bowOwned === true && s.arrowsLeft === 99,
    '撤回一步：回到 (2,6)，仍持有弓与 99 箭', [s.x, s.y, s.steps, s.bowOwned, s.arrowsLeft]);
  await b.click('#undoBtn', 450);
  s = await b.snapshot();
  check(s.x === 1 && s.y === 6 && s.steps === 0 && s.bowOwned === false && s.arrowsLeft === 0 &&
    s.bowPouchHidden === true && s.aimControlsHidden === true && s.bowPickupVisible === true && s.rewinds === 2,
    '再撤回一步：回到拾取前，弓与箭袋回到原位、HUD 隐藏、箭数 0', [s.x, s.y, s.steps, s.bowOwned, s.arrowsLeft, s.bowPickupVisible, s.bowPouchHidden]);
  check(s.toastText.includes('弓与箭袋回到原位') && s.guideKeys.length === 0,
    '回溯提示弓与箭袋回到原位，路线箭头保持关闭', [s.toastText, s.guideKeys]);

  await restart();
  await b.press('d', 520);
  await b.press('Escape', 400);
  await move('ddddd');
  for (let i = 0; i < 2; i++) {
    pt = await waterPoint(7, 8); await holdAim(pt);
    await fireWhileHeld(900); await releaseAim();
  }
  s = await b.snapshot();
  check(s.arrowsLeft === 97 && near(s.watersTotal, 0, 1e-6),
    '为回溯准备：两发清空水道，箭袋 97', [s.arrowsLeft, s.watersTotal]);
  await b.click('#undoBtn', 480);
  s = await b.snapshot();
  check(s.x === 6 && s.y === 6 && s.steps === 5 && s.rewinds === 1 && s.arrowsLeft === 99 &&
    near(s.waters[0].volume, 0.5) && near(s.waters[1].volume, 1) && near(s.waters[2].volume, 0.5),
    '撤回“走到火炬格”的一步：回到 (6,6)，箭袋恢复 99，初始水量恢复',
    [s.x, s.y, s.steps, s.arrowsLeft, s.waters]);
  check(s.toastText.includes('积水已复原') && s.toastText.includes('箭袋已复原'),
    '回溯提示积水与箭袋已复原', s.toastText);

  await restart();
  await b.press('d', 520);
  await b.press('Escape', 400);
  await move('ddddd');
  await b.press('s', 260);
  s = await b.snapshot();
  check(s.phase === 'drowning' || s.drowns === 1, '从火炬格向下踏入湿台阶触发溺水', [s.phase, s.drowns, s.x, s.y]);
  await sleep(1500);
  s = await b.snapshot();
  check(s.x === 1 && s.y === 6 && s.phase === 'idle' && s.drowns === 1 && s.bowOwned === true &&
    s.arrowsLeft === 99 && s.modal === null && s.bowPickupVisible === false && s.bowPouchHidden === false,
    '溺水动画结束回到起点 (1,6)：溺水计 1 次、保留弓与 99 箭、不重复弹教学',
    [s.x, s.y, s.phase, s.drowns, s.bowOwned, s.arrowsLeft, s.modal, s.bowPickupVisible]);
  check(near(s.waters[0].volume, 0.5) && near(s.waters[1].volume, 1) && near(s.waters[2].volume, 0.5),
    '未蒸发的三处积水保持初始状态 0.5 / 1 / 0.5', s.waters);

  log('\n[5c] 第四关 3★ 路线：取星 14 步 → 回到火炬 → 两发蒸水 → 终点 30 步');
  await restart();
  await b.press('d', 520);
  s = await b.snapshot();
  check(s.modal === 'bowTutorial' && s.bowOwned === true && s.arrowsLeft === 99,
    '重新开始后第一次拾弓仍会弹出教学并获得 99 箭', [s.modal, s.bowOwned, s.arrowsLeft]);
  await b.press('Escape', 400);
  await move('ddddd');
  await move('wwww');
  await move('aaaa');
  s = await b.snapshot();
  check(s.x === 3 && s.y === 2 && s.layerKey === 'top' && s.starCollected === true &&
    s.steps === 14 && s.rewinds === 0 && s.arrowsLeft === 99,
    'D×6 到火炬格后 W×4、A×4 上星台取星 (3,2)：14 步、未碰水、未回溯',
    [s.x, s.y, s.layerKey, s.starCollected, s.steps, s.arrowsLeft]);
  await shoot('v09-15-level4-star.png');
  await move('dddd');
  await move('ssss');
  s = await b.snapshot();
  check(s.x === 7 && s.y === 6 && s.steps === 22 && s.stepIndex === 1 &&
    s.watersTotal === 2 && s.guideKeys.length === 0 && s.guideNote.includes('碰到终点就算过关'),
    '取星后回到火炬格 (7,6)：22 步、水仍为 2 格，右侧仍只显示基本规则', [s.x, s.y, s.steps, s.watersTotal, s.guideKeys, s.guideNote]);
  for (let i = 0; i < 2; i++) {
    pt = await waterPoint(7, 8); await holdAim(pt);
    await fireWhileHeld(900); await releaseAim();
  }
  s = await b.snapshot();
  check(s.watersTotal < 1e-6 && s.arrowsLeft === 97 && s.steps === 22 &&
    s.guideKeys.length === 0,
    '路线两发火箭清空水道：箭袋 97、步数仍为 22、路线箭头保持关闭', [s.watersTotal, s.arrowsLeft, s.steps, s.guideKeys]);
  await move('ssss');
  await move('aaaa');
  await sleep(850);
  s = await b.snapshot();
  check(s.modal === 'complete' && s.x === 3 && s.y === 10 && s.steps === 30 && s.starsOn === 3 &&
    s.starCollected === true && s.rewinds === 0 && s.drowns === 0 && s.arrowsLeft === 97 &&
    s.finalSteps === '30' && s.finalHazardLabel === '溺水' && s.finalFalls === '0',
    '第四关正式 3★ 路线：30 步、取星、两发火箭、0 回溯、0 溺水，抵达 (3,10)',
    [s.modal, s.x, s.y, s.steps, s.starsOn, s.starCollected, s.rewinds, s.drowns, s.arrowsLeft, s.finalSteps]);
  check(s.stored.l4v2 && s.stored.l4v2.steps === 30 && s.stored.l4v2.stars === 3 &&
    s.stored.l4v2.starCollected === true && s.stored.l4old && s.stored.l4old.steps === 1,
    '新键 level4.v2 记录 30 步 3★；旧键 level4.v1 保持伪造值', [s.stored.l4v2, s.stored.l4old]);
  await shoot('v09-16-level4-complete-3star.png');

  /* ------------------------------------------------------------------ */
  log('\n[6] 响应式布局：1280×800 / 1024×768 / 430×932');
  await dismissModal();
  await restart();
  await b.setViewport(1280, 800);
  await sleep(350);
  s = await b.snapshot();
  check(s.panels.doc.scrollWidth <= s.panels.doc.innerWidth + 1 && s.panels.viewRect.w > 0 && s.panels.viewRect.h > 0,
    '1280×800：页面无横向溢出，游戏视口可见',
    { scrollWidth: s.panels.doc.scrollWidth, innerWidth: s.panels.doc.innerWidth, view: s.panels.viewRect });
  await shoot('v09-17-layout-1280x800.png');

  await b.setViewport(1024, 768);
  await sleep(350);
  s = await b.snapshot();
  check(s.panels.doc.scrollWidth <= s.panels.doc.innerWidth + 1 && s.panels.viewRect.w > 0 && s.panels.viewRect.h > 0,
    '1024×768：上下布局无横向溢出，游戏视口可见',
    { scrollWidth: s.panels.doc.scrollWidth, innerWidth: s.panels.doc.innerWidth, view: s.panels.viewRect });
  await shoot('v09-18-layout-1024x768.png', true);

  await b.setViewport(430, 932);
  await sleep(400);
  s = await b.snapshot();
  check(s.panels.doc.scrollWidth <= s.panels.doc.innerWidth + 1 && s.panels.doc.scrollWidth <= 431,
    '430 宽：页面无横向溢出（scrollWidth ≤ 431）',
    { scrollWidth: s.panels.doc.scrollWidth, innerWidth: s.panels.doc.innerWidth });
  check(s.levelId === 'level-4' && s.arrowsLeft === 0 && s.bowPickupVisible === true,
    '430 宽下仍是第四关起始状态（未拾弓，拾取物可见）', [s.levelId, s.arrowsLeft, s.bowPickupVisible]);
  await shoot('v09-19-layout-430-wide.png', true);

  await b.press('d', 550);
  s = await b.snapshot();
  const modalRect = await b.evalJs(`(() => {
    const el = document.querySelector('#bowTutorialModal .bow-tutorial-modal');
    const btn = document.getElementById('bowTutorialCloseBtn');
    if (!el) return null;
    const r = el.getBoundingClientRect(); const br = btn ? btn.getBoundingClientRect() : null;
    return { x: r.left, y: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height,
      vw: innerWidth, vh: innerHeight, btn: br ? { x: br.left, y: br.top, right: br.right, bottom: br.bottom } : null,
      docScrollW: document.documentElement.scrollWidth, docInnerW: innerWidth };
  })()`);
  check(s.modal === 'bowTutorial' && s.bowOwned === true && modalRect &&
    modalRect.x >= -1 && modalRect.right <= modalRect.vw + 1 && modalRect.w > 0,
    '430 宽第一次拾弓弹出教学：弹窗左右边界不超出视口', { modal: s.modal, modalRect });
  check(modalRect && modalRect.docScrollW <= modalRect.docInnerW + 1,
    '430 宽教学弹窗打开时仍无横向溢出', modalRect);
  await shoot('v09-20-layout-430-bow-tutorial.png');
  await b.click('#bowTutorialCloseBtn', 420);
  s = await b.snapshot();
  check(s.modal === null && s.bowOwned === true && s.arrowsLeft === 99,
    '430 宽下也能点击关闭拾弓教学并保留弓与 99 箭', [s.modal, s.bowOwned, s.arrowsLeft]);

  await b.setViewport(1440, 900);
  await sleep(500);
  s = await b.snapshot();
  check(s.panels.doc.scrollWidth <= s.panels.doc.innerWidth + 1 && s.levelId === 'level-4' &&
    s.x === 2 && s.y === 6 && s.bowOwned === true && s.arrowsLeft === 99,
    '恢复 1440×900 后布局正常，仍在第四关 (2,6) 且持有弓', [s.panels.doc, s.levelId, s.x, s.y, s.bowOwned, s.arrowsLeft]);

  s = await b.snapshot();
  pageErrors = b.errors.slice();
  check(pageErrors.length === 0, '全程无 pageerror / console.error', pageErrors);
  check(shots.length >= 18, 'v0.9 截图已生成（' + shots.length + ' 张）', shots);
} catch (err) {
  fatal = err;
  failed += 1;
  failures.push('FATAL: ' + (err && err.stack ? err.stack : String(err)));
  log('\nFATAL  ' + (err && err.stack ? err.stack : String(err)));
} finally {
  if (browser) {
    try { pageErrors = browser.errors.slice(); } catch (err) { /* ignore */ }
    try { await browser.close(); } catch (err) { /* ignore */ }
  }
}

/* ---------------------------------------------------------------------- */
const e2e = {
  passed,
  failed,
  total: passed + failed,
  fatal: fatal ? String(fatal && fatal.stack ? fatal.stack : fatal) : null,
  pageErrors
};
const logic = prevReport && prevReport.version === '0.9.0' && prevReport.logic ? prevReport.logic : null;
const totalPassed = passed + (logic ? logic.passed || 0 : 0);
const totalFailed = failed + (logic ? logic.failed || 0 : 0);
const report = {
  version: '0.9.0',
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    browser: 'Microsoft Edge (msedge) · headless · playwright-core 1.66.1',
    viewport: '1440×900；响应式 1280×800 / 1024×768 / 430×932',
    screenshot: 'page.screenshot（页面 CDP）'
  },
  result: totalFailed === 0 ? 'pass' : 'fail',
  summary: {
    totalPassed,
    totalFailed,
    logic: logic ? { passed: logic.passed, failed: logic.failed, total: logic.total } : null,
    e2e: { passed, failed, total: passed + failed }
  },
  logic: logic || null,
  e2e,
  failures: [...(logic && logic.failures ? logic.failures : []), ...failures],
  screenshots: shots,
  notes: [
    '逻辑用例来自 tests/validate.mjs；端到端用例来自 tests/smoke.mjs（无头 Playwright / msedge）。',
    '截图均由无头浏览器生成，最终视觉验收由用户查看截图完成。'
  ]
};

fs.mkdirSync(docsDir, { recursive: true });
let logicLog = '';
try { logicLog = fs.readFileSync(logicLogPath, 'utf8'); } catch (err) { /* no logic log yet */ }
const summaryLines = [
  '',
  '============================================',
  'E2E RESULT: ' + passed + ' passed, ' + failed + ' failed' +
    (logic ? '  |  combined: ' + totalPassed + ' passed, ' + totalFailed + ' failed' : ''),
  ...(failures.length ? ['FAILURES:\n' + failures.map((f) => ' - ' + f).join('\n')] : []),
  'LOG: ' + logPath,
  'REPORT: ' + reportPath,
  '============================================'
];
out.push(...summaryLines);
const header = '==================== E2E · headless Playwright / msedge · 1440×900 ====================';
const e2eText = out.length && out[0].includes('E2E · headless Playwright') ? out.join('\n') : header + '\n' + out.join('\n');
const logText = (logicLog.trim() ? logicLog.trimEnd() + '\n\n' : '') + e2eText + '\n';
fs.writeFileSync(logPath, logText, 'utf8');
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

console.log(summaryLines.join('\n'));
process.exitCode = totalFailed ? 1 : 0;
