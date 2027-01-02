/*
 * 无头 Playwright 测试底座（遵循项目全局规则）：
 * - 只用 playwright-core + 本机 msedge，launchPersistentContext、headless: true；
 * - 启用 GPU / ANGLE 参数；隔离 profile 放仓内 .cache/，关闭后删除；
 * - 截图走页面 CDP（page.screenshot）；交互用 Playwright DOM 事件，不控制系统物理键鼠。
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const SHOTS = path.join(ROOT, 'docs', 'screenshots');
export const PAGE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
export const CACHE_DIR = path.join(ROOT, '.cache');
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const SNAPSHOT_EXPR = `(() => {
  const g = window.__mazeGame; if (!g) return null;
  const s = g.state; const M = MazeLevel; const L = M.LEVEL;
  const cards = [...document.querySelectorAll('.step-card')];
  const storage = (key) => { try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (err) { return 'unavailable'; } };
  const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
  const metrics = (sel) => { const el = document.querySelector(sel); return el ? { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth } : null; };
  const r = g.renderer;
  return {
    levelId: L.id, levelNo: L.levelNo, levelName: L.levelName, pageTitle: document.title,
    cols: L.cols, rows: L.rows, grid: L.grid.map(row => row.join('')), bandOrder: L.bandOrder.slice(), bestKey: L.bestKey,
    bands: L.bandOrder.map(k => ({ key: k, code: L.bands[k].code, name: L.bands[k].name, fromRow: L.bands[k].fromRow, toRow: L.bands[k].toRow, floorZ: L.bands[k].floorZ, void: !!L.bands[k].void })),
    start: L.start, goal: L.goal, star: L.star, bowPickup: L.bowPickup, bowConfig: L.bow, torches: (L.torches || []).map(t => ({ id: t.id, x: t.x, y: t.y, label: t.label })), waters0: (L.waters || []).map(w => ({ x: w.x, y: w.y, volume: w.volume })),
    plates: L.plates.map(p => ({ id: p.id, x: p.x, y: p.y, label: p.label })), doors: L.doors.map(d => ({ id: d.id, x: d.x, y: d.y, label: d.label, plateIds: d.plateIds.slice() })), locks: L.locks.map(l => ({ id: l.id, x: l.x, y: l.y, color: l.color, label: l.label })), keys: L.keys.map(k => ({ id: k.id, x: k.x, y: k.y, color: k.color, label: k.label })), box0: L.box,
    x: s.player.x, y: s.player.y, facing: s.player.facing, layerKey: s.layerKey, topZ: M.getTopZ(s.player.x, s.player.y), phase: s.phase,
    steps: s.steps, stepIndex: s.stepIndex, falls: s.falls, drowns: s.drowns || 0, rewinds: s.rewinds, historyLength: (s.history || []).length,
    finished: s.finished, modal: s.modal, exploreAfterFinish: !!s.exploreAfterFinish, starCollected: !!s.starCollected, starVisible: !!r.starVisible,
    bowOwned: !!s.bowOwned, arrowsLeft: s.arrowsLeft, bowPickupVisible: !!r.bowPickupVisible,
    box: s.box ? { x: s.box.x, y: s.box.y } : null, keysTaken: (s.keysTaken || []).slice(), keysHeld: (s.keysHeld || []).slice(), unlockedLocks: Object.keys(s.unlockedLocks || {}).filter(id => s.unlockedLocks[id]),
    openDoorIds: g.getOpenDoorIds(s), pressedPlates: Object.keys(g.getPlateStates(s)).filter(id => g.getPlateStates(s)[id].pressed), boxPlates: Object.keys(g.getPlateStates(s)).filter(id => g.getPlateStates(s)[id].boxOn),
    waters: (s.waters || []).map(w => ({ x: w.x, y: w.y, volume: w.volume })), watersTotal: (s.waters || []).reduce((a, w) => a + (w.volume > 1e-6 ? w.volume : 0), 0),
    aim: s.aim ? { active: !!s.aim.active, dirKey: s.aim.dirKey, range: s.aim.range } : null, shot: s.shot ? { dirKey: s.shot.dirKey, cells: s.shot.cells.length } : null,
    hintsEnabled: !!s.hintsEnabled, hintsUsed: !!s.hintsUsed,
    guideTitle: document.getElementById('guideTitle').textContent,
    goalDetailGoal: document.getElementById('goalDetailGoal').textContent, goalDetailStar: document.getElementById('goalDetailStar').textContent,
    legendTitle: document.getElementById('legendTitle').textContent, legendStarDetail: document.getElementById('legendStarDetail').textContent,
    legendVisible: [...document.querySelectorAll('.legend-list [data-legend]')].filter(el => el.style.display !== 'none').map(el => el.dataset.legend),
    legendDense: !!document.querySelector('.legend-card.is-dense'), layersTitle: (document.getElementById('layersTitle') || {}).textContent || '',
    layersEyebrow: (document.getElementById('layersEyebrow') || {}).textContent || '',
    miniBoardHint: (document.getElementById('miniBoardHint') || {}).textContent || '',
    gridPillText: (document.getElementById('gridPill') || {}).textContent || '',
    miniMapAria: (document.getElementById('miniMap') || {}).getAttribute ? document.getElementById('miniMap').getAttribute('aria-label') : '',
    heightStackText: (document.getElementById('heightStack') || {}).textContent || '',
    bandRows: [...document.querySelectorAll('.band-row')].map(row => ({ key: row.dataset.band, hidden: row.hidden, display: getComputedStyle(row).display, name: row.querySelector('.band-copy strong').textContent, hint: row.querySelector('.band-copy span').textContent, state: row.querySelector('.band-state').textContent, active: row.classList.contains('is-active'), visited: row.classList.contains('is-visited') })),
    guideNote: document.getElementById('guideNote').textContent, guideWarn: document.getElementById('guideNote').classList.contains('is-warn'), guideProgress: document.getElementById('guideProgress').textContent,
    hintTogglePressed: document.getElementById('hintToggleBtn').getAttribute('aria-pressed'), stepListHidden: document.getElementById('stepList').hidden,
    levelTabs: [...document.querySelectorAll('.level-tab')].map(el => ({ level: el.dataset.level, active: el.classList.contains('is-active'), selected: el.getAttribute('aria-selected'), text: el.textContent.trim() })),
    stepCards: cards.map(el => ({ cls: el.className, keys: [...el.querySelectorAll('.step-keys .keycap')].map(k => k.childNodes[0].textContent.trim()), runs: [...el.querySelectorAll('.step-keys .key-run')].map(run => (run.querySelector('.keycap') ? run.querySelector('.keycap').childNodes[0].textContent.trim() : '') + (run.querySelector('.key-mult') ? run.querySelector('.key-mult').textContent : '')), dataKeys: el.querySelector('.step-keys') ? (el.querySelector('.step-keys').dataset.keys || '') : '', nextCount: el.querySelectorAll('.keycap.is-next').length, label: el.querySelector('.step-keys') ? (el.querySelector('.step-keys').getAttribute('aria-label') || '') : '' })),
    guideKeys: (s.guidePath || []).map(p => p.key), guideCoords: (s.guidePath || []).map(p => p.cell.x + ',' + p.cell.y),
    keyPouchHidden: document.getElementById('keyPouch').hidden, keyChips: [...document.querySelectorAll('#keyInventory .key-chip')].map(el => ({ key: el.dataset.key, state: el.dataset.state, text: el.textContent.trim() })),
    bowPouchHidden: document.getElementById('bowPouch').hidden, arrowHud: document.getElementById('arrowCount').textContent, aimControlsHidden: document.getElementById('aimControls').hidden,
    bowTutorialOpen: document.getElementById('bowTutorialModal').classList.contains('is-open'), bowTutorialHidden: document.getElementById('bowTutorialModal').hidden,
    helpOpen: document.getElementById('helpModal').classList.contains('is-open'), completeOpen: document.getElementById('completeModal').classList.contains('is-open'), completeHidden: document.getElementById('completeModal').hidden,
    completeTitle: document.getElementById('completeTitle').textContent, completeDesc: document.getElementById('completeDesc').textContent, starsOn: document.querySelectorAll('#completeStars .star.is-on').length,
    resultGoals: [...document.querySelectorAll('#completeGoals .result-goal')].map(el => ({ key: el.dataset.goal, done: el.classList.contains('is-done') })),
    finalSteps: document.getElementById('finalSteps').textContent, finalFalls: document.getElementById('finalFalls').textContent, finalRewinds: document.getElementById('finalRewinds').textContent, finalHazardLabel: document.getElementById('finalHazardLabel').textContent,
    bestLine: document.getElementById('bestLine').textContent, toastText: document.getElementById('toastText').textContent, toastVisible: document.getElementById('toast').classList.contains('is-visible'),
    stored: {
      l1v3: storage('layeredMaze.best.v3'), l2v2: storage('layeredMaze.best.level2.v2'),
      l3v2: storage('layeredMaze.best.level3.v2'), l4v2: storage('layeredMaze.best.level4.v2'),
      l1old: storage('layeredMaze.best.v2'), l2old: storage('layeredMaze.best.level2.v1'),
      l3old: storage('layeredMaze.best.level3.v1'), l4old: storage('layeredMaze.best.level4.v1')
    },
    renderer: { constants: window.MazeRendererConst, drawLabels: typeof r.drawLabels, inspect: r.inspect ? { kind: r.inspect.kind, id: r.inspect.id, x: r.inspect.x, y: r.inspect.y, open: !!r.inspect.open, targets: (r.inspect.targets || []).map(t => ({ x: t.x, y: t.y, label: t.label, showIcon: t.showIcon !== false, ghost: !!t.ghost })) } : null, cursor: g.canvas.style.cursor, elementCount: r.elements.length, occlusionFaded: r.occlusionFaded || 0 },
    panels: { doc: { scrollWidth: document.documentElement.scrollWidth, innerWidth, scrollHeight: document.documentElement.scrollHeight, innerHeight }, layers: metrics('.layers-panel'), guide: metrics('.guide-panel'), viewport: metrics('#viewport'), layerRect: rect('.layers-panel'), guideRect: rect('.guide-panel'), viewRect: rect('#viewport'), goalRect: rect('.goal-card'), rewindRect: rect('.rewind-card'), miniRect: rect('#miniMap'), miniShellRect: rect('.mini-map-shell') }
  };
})()`;

export async function launchBrowser(options = {}) {
  const width = options.width || 1440;
  const height = options.height || 900;
  const dpr = options.dpr || 1;
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  const profileDir = path.join(CACHE_DIR, 'pw-profile-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e5));
  fs.mkdirSync(profileDir, { recursive: true });
  const errors = [];
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    channel: 'msedge',
    viewport: { width, height },
    deviceScaleFactor: dpr,
    acceptDownloads: false,
    args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--disable-background-networking', '--no-first-run']
  });
  const page = context.pages()[0] || await context.newPage();
  page.on('pageerror', (err) => errors.push('pageerror: ' + (err && err.message ? err.message : String(err))));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console.error: ' + msg.text()); });
  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.waitForFunction('!!(window.__mazeGame && window.__mazeGame.state && document.readyState === "complete")', null, { timeout: 12000 });
  await page.waitForTimeout(550);

  async function evalJs(expression) { return page.evaluate(expression); }
  async function snapshot() { return page.evaluate(SNAPSHOT_EXPR); }
  async function press(key, waitMs = 280) { await page.keyboard.press(key); if (waitMs) await page.waitForTimeout(waitMs); }
  async function moveSequence(seq, waitMs = 230) { for (const ch of seq) { if (ch !== ' ') { await page.keyboard.press(ch.toLowerCase()); await page.waitForTimeout(waitMs); } } }
  async function click(selector, waitMs = 220) { await page.locator(selector).click(); if (waitMs) await page.waitForTimeout(waitMs); }
  async function clickPoint(x, y, button = 'left', waitMs = 220) { await page.mouse.move(x, y); await page.mouse.click(x, y, { button }); if (waitMs) await page.waitForTimeout(waitMs); }
  async function mouseMove(x, y, waitMs = 160) { await page.mouse.move(x, y); if (waitMs) await page.waitForTimeout(waitMs); }
  async function mouseDown(x, y, button = 'left', waitMs = 160) { await page.mouse.move(x, y); await page.mouse.down({ button }); if (waitMs) await page.waitForTimeout(waitMs); }
  async function mouseUp(button = 'left', waitMs = 160) { await page.mouse.up({ button }); if (waitMs) await page.waitForTimeout(waitMs); }
  async function screenshot(name, fullPage = false) { fs.mkdirSync(SHOTS, { recursive: true }); const file = path.join(SHOTS, name); await page.screenshot({ path: file, fullPage: !!fullPage }); return file; }
  async function setViewport(w, h, scale = 1, mobile = false) { await page.setViewportSize({ width: w, height: h }); if (scale !== 1) await page.evaluate((s) => { /* CSS viewport only; DPR stays fixed in persistent context */ }, scale); await page.waitForTimeout(320); }

  async function close() {
    try { await context.close(); } catch (err) { /* ignore */ }
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (err) { /* ignore */ }
  }

  return { context, page, evalJs, snapshot, press, moveSequence, click, clickPoint, mouseMove, mouseDown, mouseUp, screenshot, setViewport, close, errors, pageUrl: PAGE_URL, profileDir };
}

export function createChecker() {
  let passed = 0; let failed = 0; const failures = [];
  function check(cond, msg, detail) {
    if (cond) { passed += 1; console.log('  PASS  ' + msg); }
    else { failed += 1; failures.push(msg + (detail ? ' | ' + detail : '')); console.log('  FAIL  ' + msg + (detail ? ' | ' + detail : '')); }
  }
  return { check, get passed() { return passed; }, get failed() { return failed; }, failures };
}
