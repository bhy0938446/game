/*
 * 层渊回廊 · 游戏状态机与界面交互（v0.8.1 多关卡三行梯田方块迷宫）
 * 负责：WASD/方向键输入、逐格移动与半格高差规则、下行虚空坠落重生、三步教程航点、
 *       实时 BFS 引导、计时步数、整体小地图、音效、通关弹窗与最佳纪录；
 *       v0.4 新增：地图星星、每步历史快照与单步/多步回溯、三项三星条件；
 *       v0.5 新增：可切换关卡、可推木箱、压力板、单格门与第二关机关工坊；
 *       v0.6 新增：多组压力板 / 闸门、彩色钥匙与同色锁门、钥匙袋与第三关锁钥回廊。
 *       v0.8 新增：第四关弓与 99 支箭、右键按住瞄准 / 左键发射、最多 3 格直线箭道、
 *       火炬点燃、按体积蒸发积水、湿水格溺水回起点、水域 / 火炬渲染与小地图。
 *       v0.8.1 改进：落点可在 1～3 格间选择；连通水道蒸发后自动流平；
 *       非瞄准状态左键点击墙 / 门 / 钥匙 / 木箱 / 压力板 / 水 / 火炬显示具体说明。
 */
(function (global) {
  'use strict';

  const LEVEL_MOD = global.MazeLevel;
  const LEVEL = LEVEL_MOD.LEVEL;
  const DIRS = LEVEL_MOD.DIRS;
  const TUTORIAL = LEVEL.tutorial;
  const BANDS = LEVEL.bands;
  const BAND_ORDER = LEVEL.bandOrder;

  function clamp01(v) { return Math.max(0, Math.min(1, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function easeInQuad(t) { return t * t; }
  function easeOutQuad(t) { return 1 - (1 - t) * (1 - t); }

  function formatTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  /* 1/6、2/3 这类水位 / 蒸发量用分数显示，避免出现 0.667 这样不直观的小数。 */
  function formatAmount(value) {
    const v = Number(value) || 0;
    if (v <= 1e-6) return '0';
    if (Math.abs(v - Math.round(v)) < 1e-4) return String(Math.round(v));
    for (let den = 2; den <= 12; den++) {
      const num = Math.round(v * den);
      if (num > 0 && Math.abs(v - num / den) < 1e-4) return num + '/' + den;
    }
    return String(Math.round(v * 1000) / 1000);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* 小地图用圆角矩形 */
  function miniRR(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function mkState() {
    const startBand = LEVEL_MOD.getBandKeyForRow(LEVEL.start.y);
    const visitedBands = {};
    for (const key of LEVEL.bandOrder) visitedBands[key] = false;
    visitedBands[startBand] = true;
    return {
      player: {
        x: LEVEL.start.x,
        y: LEVEL.start.y,
        facing: LEVEL.start.facing,
        anim: null,
        bump: null,
        spawn: null
      },
      box: LEVEL.box ? { x: LEVEL.box.x, y: LEVEL.box.y, anim: null } : null,
      keysTaken: [],
      keysHeld: [],
      unlockedLocks: {},
      /* v0.9 第四关：弓与箭袋放在 (2,6)，走下一步拾取前不持有弓、箭数为 0。 */
      bowOwned: false,
      arrowsLeft: 0,
      waters: (LEVEL.waters || []).map(function (w) { return { x: w.x, y: w.y, volume: w.volume }; }),
      drowns: 0,
      aim: { active: false, range: 1, dirKey: LEVEL.start.facing || 'D' },
      shot: null,
      drown: null,
      layerKey: startBand,
      phase: 'idle', /* idle | moving | bump | falling | drowning | shooting | finishing */
      stepIndex: 0,
      steps: 0,
      falls: 0,
      starCollected: false,
      rewinds: 0,
      hintsEnabled: false,
      hintsUsed: false,
      history: [],
      startedAt: null,
      elapsedMs: 0,
      finished: false,
      pendingFinish: false,
      completedShown: false,
      exploreAfterFinish: false,
      visitedBands: visitedBands,
      guidePath: [],
      offRoute: false,
      currentMove: null,
      fall: null,
      finishAt: 0,
      modal: null,
      toast: null,
      isNewBest: false,
      best: null
    };
  }

  const Game = {
    init() {
      this.canvas = document.getElementById('gameCanvas');
      this.viewport = document.getElementById('viewport');
      this.dom = {
        levelSwitch: document.getElementById('levelSwitch'),
        stepCount: document.getElementById('stepCount'),
        timer: document.getElementById('timer'),
        soundBtn: document.getElementById('soundBtn'),
        restartBtn: document.getElementById('restartBtn'),
        helpBtn: document.getElementById('helpBtn'),
        hintToggleBtn: document.getElementById('hintToggleBtn'),
        hintToggleLabel: document.getElementById('hintToggleLabel'),
        floorCode: document.getElementById('floorCode'),
        floorName: document.getElementById('floorName'),
        floorSub: document.getElementById('floorSub'),
        voidBadge: document.getElementById('voidBadge'),
        guideProgress: document.getElementById('guideProgress'),
        progressFill: document.getElementById('progressFill'),
        stepList: document.getElementById('stepList'),
        guideNote: document.getElementById('guideNote'),
        toast: document.getElementById('toast'),
        toastText: document.getElementById('toastText'),
        completeModal: document.getElementById('completeModal'),
        completeStars: document.getElementById('completeStars'),
        finalTime: document.getElementById('finalTime'),
        finalSteps: document.getElementById('finalSteps'),
        finalFalls: document.getElementById('finalFalls'),
        bestLine: document.getElementById('bestLine'),
        playAgainBtn: document.getElementById('playAgainBtn'),
        stayBtn: document.getElementById('stayBtn'),
        helpModal: document.getElementById('helpModal'),
        helpCloseBtn: document.getElementById('helpCloseBtn'),
        helpDoneBtn: document.getElementById('helpDoneBtn'),
        bowTutorialModal: document.getElementById('bowTutorialModal'),
        bowTutorialCloseBtn: document.getElementById('bowTutorialCloseBtn'),
        guideTitle: document.getElementById('guideTitle'),
        goalDetailGoal: document.getElementById('goalDetailGoal'),
        goalDetailStar: document.getElementById('goalDetailStar'),
        legendTitle: document.getElementById('legendTitle'),
        legendList: document.querySelector('.legend-list'),
        legendCard: document.querySelector('.legend-card'),
        legendItems: Array.from(document.querySelectorAll('.legend-list [data-legend]')),
        legendStarDetail: document.getElementById('legendStarDetail'),
        keyPouch: document.getElementById('keyPouch'),
        keyInventory: document.getElementById('keyInventory'),
        bowPouch: document.getElementById('bowPouch'),
        arrowCount: document.getElementById('arrowCount'),
        aimControls: document.getElementById('aimControls'),
        completeTitle: document.getElementById('completeTitle'),
        completeDesc: document.getElementById('completeDesc'),
        goalItems: Array.from(document.querySelectorAll('.goal-item')),
        undoBtn: document.getElementById('undoBtn'),
        rewindStepsInput: document.getElementById('rewindStepsInput'),
        rewindJumpBtn: document.getElementById('rewindJumpBtn'),
        rewindSlider: document.getElementById('rewindSlider'),
        rewindSliderLabel: document.getElementById('rewindSliderLabel'),
        rewindMeta: document.getElementById('rewindMeta'),
        rewindCard: document.getElementById('rewindCard'),
        completeGoals: Array.from(document.querySelectorAll('#completeGoals .result-goal')),
        finalRewinds: document.getElementById('finalRewinds'),
        finalHazardLabel: document.getElementById('finalHazardLabel'),
        miniMap: document.getElementById('miniMap'),
        miniShell: document.querySelector('.mini-map-shell'),
        gridPill: document.getElementById('gridPill'),
        layersTitle: document.getElementById('layersTitle'),
        layersEyebrow: document.getElementById('layersEyebrow'),
        miniBoardHint: document.getElementById('miniBoardHint'),
        heightStack: document.getElementById('heightStack'),
        bandRows: Array.from(document.querySelectorAll('.band-row'))
      };
      this.miniCtx = this.dom.miniMap ? this.dom.miniMap.getContext('2d') : null;
      this.levelTabs = [];
      this.buildLevelTabs();

      this.renderer = new global.MazeRenderer(this.canvas);
      this.audio = new global.SoundEngine();
      this.state = mkState();
      this.lastTimerText = '';
      this.lastBumpToastAt = -9999;
      this.lastDeviationToastAt = -9999;
      this.aimClick = false;
      this.lastNow = performance.now();
      this.stepEls = [];

      this.buildStepDom();
      this.bindEvents();
      this.syncSoundButton();
      this.syncLevelChrome();
      this.resetLevel({ silent: true });
      this.showToast(LEVEL.startToast, 'info', 3200);

      this._loop = this.loop.bind(this);
      this._raf = global.requestAnimationFrame(this._loop);
      global.__mazeGame = this;
    },

    /* ------------------------------------------------------------------ */
    /* 初始化与 DOM                                                        */
    /* ------------------------------------------------------------------ */

    buildStepDom() {
      let html = '';
      for (let i = 0; i < TUTORIAL.length; i++) {
        const s = TUTORIAL[i];
        html += '<li class="step-card" data-step="' + i + '">' +
          '<div class="step-main">' +
          '<span class="step-num">' + (i + 1) + '</span>' +
          '<div class="step-copy"><h3>' + escapeHtml(s.title) + '</h3><p>' + escapeHtml(s.desc) + '</p></div>' +
          '<span class="step-check" aria-hidden="true">✓</span>' +
          '</div>' +
          '<div class="step-keys" data-keys></div>' +
          '</li>';
      }
      this.dom.stepList.innerHTML = html;
      this.stepEls = Array.from(this.dom.stepList.querySelectorAll('.step-card'));
    },

    buildLevelTabs() {
      const list = LEVEL_MOD.getLevelList();
      let html = '';
      for (const lv of list) {
        html += '<button class="level-tab" type="button" role="tab" aria-selected="false" data-level="' + escapeHtml(lv.id) + '">' +
          '<span class="level-tab-no">' + escapeHtml(lv.levelNo) + '</span>' +
          '<strong class="level-tab-name">' + escapeHtml(lv.levelName) + '</strong>' +
          '</button>';
      }
      this.dom.levelSwitch.innerHTML = html;
      this.levelTabs = Array.from(this.dom.levelSwitch.querySelectorAll('.level-tab'));
    },

    syncLevelChrome() {
      document.title = LEVEL.pageTitle || ('层渊回廊 · ' + LEVEL.levelNo + LEVEL.levelName);
      this.syncGridChrome();
      if (this.dom.guideTitle) this.dom.guideTitle.textContent = LEVEL.guideTitle;
      if (this.dom.goalDetailGoal) this.dom.goalDetailGoal.textContent = LEVEL.goalDetail;
      if (this.dom.goalDetailStar) this.dom.goalDetailStar.textContent = LEVEL.starDetail;
      if (this.dom.legendTitle) this.dom.legendTitle.textContent = LEVEL.legendTitle;
      if (this.dom.legendStarDetail) this.dom.legendStarDetail.textContent = LEVEL.legendStarDetail;
      if (this.dom.completeTitle) this.dom.completeTitle.textContent = LEVEL.completeTitle;
      if (this.dom.completeDesc) this.dom.completeDesc.textContent = LEVEL.completeDesc;
      const guidePanel = document.querySelector('.guide-panel');
      if (guidePanel) guidePanel.setAttribute('aria-label', LEVEL.guideTitle);

      const legendKeys = LEVEL.legendKeys || [];
      for (const item of this.dom.legendItems) {
        const key = item.getAttribute('data-legend');
        item.style.display = legendKeys.indexOf(key) >= 0 ? '' : 'none';
      }
      const denseLegend = legendKeys.length > 5;
      if (this.dom.legendList) this.dom.legendList.classList.toggle('is-dense', denseLegend);
      if (this.dom.legendCard) this.dom.legendCard.classList.toggle('is-dense', denseLegend);
      if (this.dom.keyPouch) this.dom.keyPouch.hidden = LEVEL.keys.length === 0;
      if (!LEVEL.bow) {
        if (this.dom.bowPouch) this.dom.bowPouch.hidden = true;
        if (this.dom.aimControls) this.dom.aimControls.hidden = true;
      }
      if (this.dom.layersTitle) this.dom.layersTitle.textContent = LEVEL.bandOrder.length === 2 ? '两层地形' : '三行梯田';
      if (this.dom.layersEyebrow) this.dom.layersEyebrow.textContent = LEVEL.bandOrder.length === 2 ? 'TWO TERRACES' : 'THREE TERRACES';
      if (this.dom.miniBoardHint) this.dom.miniBoardHint.textContent = LEVEL.bandOrder.length === 2 ? '整体地图 · 上 / 下两层' : '整体地图 · 上 / 中 / 下三行';
      if (this.dom.heightStack) {
        const parts = [];
        for (const key of LEVEL.bandOrder) {
          const b = LEVEL.bands[key];
          if (!b || b.fromRow == null) continue;
          const z = b.floorZ > 0 ? '+' + b.floorZ : '0';
          parts.push('<span>' + escapeHtml(b.code) + ' ' + z + '</span>');
        }
        this.dom.heightStack.innerHTML = parts.join('<i aria-hidden="true"></i>');
        this.dom.heightStack.setAttribute('aria-label', '高度关系：' + LEVEL.bandOrder.map(function (key) {
          const b = LEVEL.bands[key];
          return (b.code || key) + ' ' + (b.floorZ > 0 ? '+' + b.floorZ : '0') + ' 格';
        }).join('，'));
      }
      for (const row of this.dom.bandRows) {
        const key = row.getAttribute('data-band');
        const band = LEVEL.bands[key];
        const visible = LEVEL.bandOrder.indexOf(key) >= 0 && !!band && band.fromRow != null;
        row.hidden = !visible;
        row.style.display = visible ? '' : 'none';
        if (!visible) continue;
        const code = row.querySelector('.band-code');
        const name = row.querySelector('.band-copy strong');
        const hint = row.querySelector('.band-copy span');
        if (code) code.textContent = band.code || '';
        if (name) name.textContent = band.name || '';
        if (hint) hint.textContent = band.hint || '';
      }
      for (const tab of this.levelTabs) {
        const active = tab.getAttribute('data-level') === LEVEL.id;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
      }
      this.viewport.dataset.level = LEVEL.id;
      document.body.dataset.level = LEVEL.id;
    },

    /* 每关可有不同尺寸：网格徽标、小地图画布、外框比例与无障碍说明都按当前关卡同步。 */
    syncGridChrome() {
      if (this.dom.gridPill) this.dom.gridPill.textContent = LEVEL.cols + ' × ' + LEVEL.rows + ' 网格';
      const canvas = this.dom.miniMap;
      if (canvas) {
        const miniW = 360;
        const miniH = Math.round(miniW * LEVEL.rows / LEVEL.cols);
        if (canvas.width !== miniW) canvas.width = miniW;
        if (canvas.height !== miniH) canvas.height = miniH;
        canvas.setAttribute('aria-label', '整体地形小地图：' + LEVEL.cols + ' 列 ' + LEVEL.rows + ' 行，显示墙体、地板、台阶、地图星星、木箱、压力板、闸门、彩色钥匙、彩色锁门' +
          (LEVEL.waters.length ? '、积水、火炬与火焰箭瞄准' : '') + '与玩家位置');
      }
      if (this.dom.miniShell) {
        this.dom.miniShell.style.setProperty('--mini-aspect', LEVEL.cols + ' / ' + LEVEL.rows);
        /* 让桌面端小地图外框高度约等于 12×11 时的 216px，8×9 时收窄宽度而不是撑高左栏。 */
        const desktopMax = Math.min(236, Math.floor(216 * LEVEL.cols / LEVEL.rows));
        this.dom.miniShell.style.setProperty('--mini-max', desktopMax + 'px');
      }
    },

    switchLevel(id) {
      const list = LEVEL_MOD.getLevelList();
      const exists = list.some(function (lv) { return lv.id === id; });
      if (!exists || id === LEVEL.id) return false;
      LEVEL_MOD.useLevel(id);
      this.renderer.setLevel();
      this.buildStepDom();
      this.closeOverlaysImmediate();
      this.syncLevelChrome();
      this.resetLevel({ toastText: LEVEL.enterToast });
      return true;
    },

    bindEvents() {
      const self = this;
      global.addEventListener('keydown', function (e) { self.onKeyDown(e); });

      this.dom.levelSwitch.addEventListener('click', function (e) {
        const btn = e.target && e.target.closest ? e.target.closest('.level-tab') : null;
        if (!btn) return;
        btn.blur();
        self.switchLevel(btn.getAttribute('data-level'));
      });

      this.dom.restartBtn.addEventListener('click', function () {
        self.dom.restartBtn.blur();
        self.resetLevel();
      });
      this.dom.helpBtn.addEventListener('click', function () {
        self.dom.helpBtn.blur();
        self.openHelp();
      });
      if (this.dom.hintToggleBtn) this.dom.hintToggleBtn.addEventListener('click', function () {
        self.dom.hintToggleBtn.blur();
        self.toggleHints();
      });
      this.dom.soundBtn.addEventListener('click', function () {
        self.dom.soundBtn.blur();
        self.toggleSound();
      });
      this.dom.helpCloseBtn.addEventListener('click', function () { self.closeHelp(); });
      this.dom.helpDoneBtn.addEventListener('click', function () { self.closeHelp(); });
      this.dom.helpModal.addEventListener('click', function (e) {
        if (e.target && e.target.getAttribute && e.target.getAttribute('data-close') === 'help') self.closeHelp();
      });
      if (this.dom.bowTutorialCloseBtn) this.dom.bowTutorialCloseBtn.addEventListener('click', function () { self.closeBowTutorial(); });
      if (this.dom.bowTutorialModal) {
        this.dom.bowTutorialModal.addEventListener('click', function (e) {
          if (e.target && e.target.getAttribute && e.target.getAttribute('data-close') === 'bow') self.closeBowTutorial();
        });
      }
      this.dom.playAgainBtn.addEventListener('click', function () { self.playAgain(); });
      this.dom.stayBtn.addEventListener('click', function () { self.stayAtGoal(); });
      this.dom.completeModal.addEventListener('click', function (e) {
        if (e.target === self.dom.completeModal) e.stopPropagation();
      });
      this.viewport.addEventListener('pointerdown', function () {
        if (self.viewport.focus) {
          try { self.viewport.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        }
      });
      this.canvas.addEventListener('click', function (e) {
        if (typeof e.button === 'number' && e.button !== 0) return;
        /* 瞄准时左键用于发射；紧随发射的 click 事件不再触发门锁定位。 */
        if (self.state.aim.active || self.aimClick) return;
        self.inspectDoorAt(e.clientX, e.clientY);
      });
      this.canvas.addEventListener('mousedown', function (e) {
        if (e.button === 0) self.aimClick = !!self.state.aim.active;
        if (e.button === 2) {
          if (self.startAim(e.clientX, e.clientY)) e.preventDefault();
          return;
        }
        if (e.button === 0 && self.state && self.state.aim && self.state.aim.active) {
          e.preventDefault();
          self.updateAimFromClient(e.clientX, e.clientY);
          self.fireArrow();
        }
      });
      global.addEventListener('mouseup', function (e) {
        if (e.button === 2) self.endAim();
      });
      global.addEventListener('blur', function () { self.endAim(); });
      this.canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      this.canvas.addEventListener('mousemove', function (e) {
        if (self.state && self.state.aim && self.state.aim.active) {
          if (!(e.buttons & 2)) { self.endAim(); return; }
          self.updateAimFromClient(e.clientX, e.clientY);
          self.canvas.style.cursor = 'crosshair';
          return;
        }
        if (e.buttons) { self.canvas.style.cursor = ''; return; }
        const hit = self.renderer.pickObjectAt(e.clientX, e.clientY, self.state);
        self.canvas.style.cursor = hit ? 'pointer' : '';
      });
      this.canvas.addEventListener('mouseleave', function () {
        if (!self.state || !self.state.aim || !self.state.aim.active) self.canvas.style.cursor = '';
      });

      this.dom.undoBtn.addEventListener('click', function () {
        self.dom.undoBtn.blur();
        self.rewindOne();
        self.focusViewport();
      });
      this.dom.rewindJumpBtn.addEventListener('click', function () {
        self.dom.rewindJumpBtn.blur();
        self.applyInputRewind();
        self.focusViewport();
      });
      this.dom.rewindStepsInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          self.applyInputRewind();
          self.focusViewport();
        }
      });
      this.dom.rewindSlider.addEventListener('input', function () {
        self.previewRewindSlider();
      });
      this.dom.rewindSlider.addEventListener('change', function () {
        self.applySliderRewind();
        self.focusViewport();
      });
    },

    /* ------------------------------------------------------------------ */
    /* 左键点击门：定位对应压力板 / 同色钥匙                               */
    /* ------------------------------------------------------------------ */

    describeCellBand(x, y) {
      const band = LEVEL_MOD.getBandForRow(y);
      if (!band) return '';
      return (band.floorNo || band.code || '') + '·' + (band.name || '');
    },

    inspectDoorAt(clientX, clientY) {
      const st = this.state;
      if (!st || st.modal || st.phase === 'falling' || st.phase === 'drowning' || st.phase === 'shooting') return false;
      const hit = this.renderer.pickObjectAt(clientX, clientY, st);
      if (!hit) {
        if (this.renderer.inspect) {
          this.renderer.clearDoorInspect();
          this.drawMiniMap();
        }
        return false;
      }

      if (hit.text) {
        this.renderer.clearDoorInspect();
        this.drawMiniMap();
        this.showToast(hit.text, 'info', 4800);
        return true;
      }
      if (hit.kind === 'lock') {
        const lock = LEVEL_MOD.getLockById(hit.id);
        if (!lock) return false;
        const key = LEVEL.keys.find(function (k) { return k.color === lock.color; }) || null;
        const palette = LEVEL_MOD.KEY_COLORS[lock.color] || LEVEL_MOD.KEY_COLORS.violet;
        const unlocked = this.isLockUnlocked(st, lock.id);
        const status = key ? this.keyStatus(key.id) : 'missing';
        const targets = key ? [{
          x: key.x, y: key.y, label: key.label,
          /* 钥匙还在场上时直接圈住并打光真实钥匙，避免叠出第二把；已拾取 / 已使用时才在原位显示钥匙浮标。 */
          showIcon: status !== 'missing', ghost: status === 'used'
        }] : [];
        const where = key ? this.describeCellBand(key.x, key.y) + ' (' + key.x + ',' + key.y + ')' : '未知位置';
        let msg;
        if (!key) {
          msg = lock.label + (unlocked ? ' 已解锁' : ' 尚未解锁') + ' · 没有与之匹配的同色钥匙';
        } else if (unlocked) {
          msg = lock.label + ' 已解锁 · 对应' + key.label + '原位：' + where + '（已使用）';
        } else if (status === 'held') {
          msg = lock.label + ' 可由当前携带的' + key.label + '解锁 · 钥匙原位：' + where + '（正在钥匙袋中）';
        } else {
          msg = lock.label + ' 尚未解锁 · 需要' + key.label + ' · ' + key.label + '位于' + where;
        }
        this.renderer.setDoorInspect({
          kind: 'lock', id: lock.id, x: lock.x, y: lock.y, open: unlocked,
          targets: targets, rgb: palette.rgb, alt: palette.light, duration: 6200
        });
        this.drawMiniMap();
        this.showToast(msg, 'info', 5200);
        return true;
      }

      const door = LEVEL_MOD.getDoorById(hit.id);
      if (!door) return false;
      const plates = (door.plateIds || []).map(function (id) {
        return LEVEL_MOD.getPlateById(id);
      }).filter(Boolean);
      if (!plates.length) return false;
      const open = this.isDoorOpen(st, door.id);
      const plateNames = plates.map(function (p) { return p.label; }).join(' / ');
      const afterPlate = /[A-Za-z0-9]$/.test(plateNames) ? ' ' : '';
      const where = plates.map((p) => p.label + '：' + this.describeCellBand(p.x, p.y) + ' (' + p.x + ',' + p.y + ')').join('；');
      const msg = door.label + (open ? ' 已打开' : ' 已关闭') + ' · 由' + plateNames + afterPlate + '控制 · ' + where;
      this.renderer.setDoorInspect({
        kind: 'door', id: door.id, x: door.x, y: door.y, open: open,
        targets: plates.map(function (p) { return { x: p.x, y: p.y, label: p.label }; }),
        rgb: [255, 208, 112], alt: [120, 241, 230], duration: 6200
      });
      this.drawMiniMap();
      this.showToast(msg, 'info', 5200);
      return true;
    },

    /* ------------------------------------------------------------------ */
    /* 第四关：弓、右键瞄准、左键发射与水量蒸发                            */
    /* ------------------------------------------------------------------ */

    getWaterVolume(st, x, y) {
      return LEVEL_MOD.getWaterVolume(x, y, (st || this.state).waters || []);
    },

    getArrowOptions(st) {
      return {
        maxRange: st.aim.range,
        waters: st.waters || [],
        openDoors: this.getOpenDoorIds(st),
        unlockedLocks: st.unlockedLocks || {},
        heldKeyColors: this.getHeldKeyColors(st),
        box: st.box ? { x: st.box.x, y: st.box.y } : null
      };
    },

    getArrowTrace(st) {
      const cur = st || this.state;
      if (!cur || !cur.aim) return null;
      return LEVEL_MOD.traceArrow(
        { x: cur.player.x, y: cur.player.y },
        cur.aim.dirKey,
        this.getArrowOptions(cur)
      );
    },

    startAim(clientX, clientY) {
      const st = this.state;
      if (!LEVEL.bow || !st || !st.bowOwned) return false;
      if (st.phase !== 'idle' || st.modal || st.finished) return false;
      st.aim.active = true;
      const dir = this.renderer.aimDirectionAt(clientX, clientY, st);
      if (dir) {
        st.aim.dirKey = dir;
        st.player.facing = dir;
      }
      this.canvas.style.cursor = 'crosshair';
      if (this.renderer.inspect) {
        this.renderer.clearDoorInspect();
        this.drawMiniMap();
      }
      this.syncBowUI();
      return true;
    },

    updateAimFromClient(clientX, clientY) {
      const st = this.state;
      if (!LEVEL.bow || !st || !st.aim.active) return;
      const dir = this.renderer.aimDirectionAt(clientX, clientY, st);
      if (dir && dir !== st.aim.dirKey) {
        st.aim.dirKey = dir;
        st.player.facing = dir;
      }
    },

    endAim() {
      const st = this.state;
      if (!st || !st.aim || !st.aim.active) return;
      st.aim.active = false;
      if (this.canvas) this.canvas.style.cursor = '';
      this.syncBowUI();
    },

    fireArrow() {
      const st = this.state;
      if (!LEVEL.bow || !st || !st.bowOwned || !st.aim || !st.aim.active) return false;
      if (st.phase !== 'idle' || st.modal || st.finished) return false;
      if (st.arrowsLeft <= 0) {
        this.showToast('箭袋空了 · 按 R 重新开始可再次获得 99 支箭', 'info', 2200);
        return false;
      }
      const dirKey = st.aim.dirKey;
      const trace = this.getArrowTrace(st);
      if (!trace) return false;
      const now = performance.now();
      st.arrowsLeft -= 1;
      st.player.facing = dirKey;
      st.currentMove = null;
      st.player.bump = null;
      st.player.spawn = null;
      const extraImpact = trace.impact && trace.impact.reason !== 'range' && trace.impact.reason !== 'water' ? 1 : 0;
      const points = Math.max(1, trace.cells.length + extraImpact);
      st.shot = {
        dirKey: dirKey,
        cells: trace.cells,
        impact: trace.impact,
        fireAtLaunch: trace.fireAtLaunch,
        fire: trace.fire,
        start: now,
        dur: 140 + (points + 1) * 65
      };
      st.phase = 'shooting';
      this.ensureTimer(now);
      this.audio.shoot(trace.fire);
      this.syncAll(now);
      return true;
    },

    resolveShot(now) {
      const st = this.state;
      const shot = st.shot;
      if (!shot) { st.phase = 'idle'; return; }
      st.shot = null;
      st.phase = 'idle';
      const impact = shot.impact || null;
      let toast = '';
      let kind = 'info';
      let evaporated = 0;

      if (impact && impact.reason === 'water') {
        if (impact.lit) {
          const result = LEVEL_MOD.evaporateWater(st.waters, impact.x, impact.y, LEVEL_MOD.MAX_EVAPORATION);
          evaporated = result.evaporated;
          for (const cell of result.cells) {
            const baseZ = LEVEL_MOD.getTopZ(cell.x, cell.y);
            const surface = (baseZ == null ? 0 : baseZ) + Math.max(cell.to, 0.08);
            const band = LEVEL_MOD.getBandKeyForRow(cell.y);
            this.renderer.emitRing(band, cell.x, cell.y, [160, 226, 255], now, { life: 0.72, alpha: 0.86, r1: 56, topZ: surface });
            this.renderer.emitBurst(band, cell.x, cell.y, [196, 238, 255], now, { count: 16, altColor: [255, 236, 196], topZ: surface });
          }
          this.audio.steam();
          const cleared = LEVEL_MOD.waterTotal(st.waters) <= 1e-6;
          const amount = formatAmount(evaporated);
          toast = '携带火焰的箭命中积水：蒸发 ' + amount + ' 格水。' + (cleared ? ' 水道已清空，可以通行。' : ' 余水已流平。');
          kind = 'success';
        } else {
          const baseZ = LEVEL_MOD.getTopZ(impact.x, impact.y);
          const band = LEVEL_MOD.getBandKeyForRow(impact.y);
          this.renderer.emitRing(band, impact.x, impact.y, [150, 205, 236], now, { life: 0.55, alpha: 0.7, r1: 44, topZ: (baseZ == null ? 0 : baseZ) + 0.6 });
          this.audio.splash();
          toast = '箭没有携带火焰，积水没有蒸发。先站到火炬上，或让箭穿过火炬再射向水面。';
        }
      } else if (impact) {
        if (impact.reason === 'range') {
          toast = '箭飞行 ' + shot.cells.length + ' 格，没有命中水面。';
        } else {
          const reasonText = { wall: '墙', void: '深渊', door: '闸门', lock: '锁门', box: '木箱' }[impact.reason] || '障碍';
          toast = '箭被' + reasonText + '挡住了。';
          const baseZ = LEVEL_MOD.getTopZ(impact.x, impact.y);
          this.renderer.emitBurst(LEVEL_MOD.getBandKeyForRow(impact.y), impact.x, impact.y, [214, 206, 186], now, {
            count: 8, altColor: [255, 236, 196], topZ: baseZ == null ? 0 : baseZ + 0.55
          });
        }
      }

      this.updateGuide();
      if (toast) this.showToast(toast, kind, kind === 'success' ? 2600 : 2200);
      this.syncAll(now);
    },

    /* ------------------------------------------------------------------ */
    /* 第四关：落水与回到起点                                              */
    /* ------------------------------------------------------------------ */

    startDrown(ev, dirKey, now) {
      const st = this.state;
      const baseTop = LEVEL_MOD.getTopZ(ev.cell.x, ev.cell.y);
      const volume = this.getWaterVolume(st, ev.cell.x, ev.cell.y);
      const surface = (baseTop == null ? 0 : baseTop) + volume;
      st.phase = 'drowning';
      st.drown = {
        fromX: st.player.x, fromY: st.player.y,
        toX: ev.cell.x, toY: ev.cell.y,
        fromZ: LEVEL_MOD.getTopZ(st.player.x, st.player.y),
        surfaceZ: surface,
        dir: dirKey, start: now, dur: 980
      };
      st.drowns += 1;
      st.currentMove = null;
      st.player.facing = dirKey;
      st.player.anim = null;
      st.player.bump = null;
      st.offRoute = false;
      const band = LEVEL_MOD.getBandKeyForRow(ev.cell.y);
      this.renderer.emitRing(band, ev.cell.x, ev.cell.y, [150, 222, 250], now, { life: 0.72, alpha: 0.9, r1: 58, topZ: surface });
      this.renderer.emitBurst(band, ev.cell.x, ev.cell.y, [190, 234, 250], now, { count: 16, altColor: [255, 255, 255], topZ: surface });
      this.endAim();
      this.audio.drown();
      this.showToast('落水了！正在回到起点……已蒸发的水面和箭袋余量保留。', 'danger', 2300);
      this.syncAll(now);
    },

    respawnAfterDrown(now) {
      const st = this.state;
      const r = LEVEL_MOD.getRespawn();
      st.player.x = r.x;
      st.player.y = r.y;
      st.player.facing = LEVEL.start.facing || 'D';
      st.player.anim = null;
      st.player.bump = null;
      st.player.spawn = { start: now + 20, dur: 460 };
      st.drown = null;
      st.phase = 'idle';
      st.currentMove = null;
      st.offRoute = false;
      st.layerKey = r.layer;
      st.visitedBands[r.layer] = true;
      this.renderer.emitRing(r.layer, r.x, r.y, [124, 235, 229], now, { life: 0.65, alpha: 0.8, r1: 58 });
      this.renderer.emitBurst(r.layer, r.x, r.y, [124, 234, 230], now, { count: 8, altColor: [255, 246, 214] });
      this.audio.respawn();
      this.updateGuide();
      this.showToast('已回到起点 · 蒸发过的水不会回来，箭袋剩余 ' + st.arrowsLeft + ' 支', 'info', 2600);
      this.syncAll(now);
    },

    onKeyDown(e) {
      const code = e.code || '';
      const key = (e.key || '').toLowerCase();
      const targetTag = e.target && e.target.tagName ? String(e.target.tagName).toUpperCase() : '';
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') return;
      const isMoveKey = code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' ||
        code === 'ArrowUp' || code === 'ArrowLeft' || code === 'ArrowDown' || code === 'ArrowRight' ||
        key === 'w' || key === 'a' || key === 's' || key === 'd' ||
        key === 'arrowup' || key === 'arrowleft' || key === 'arrowdown' || key === 'arrowright';
      if (isMoveKey) e.preventDefault();

      if (code === 'Escape' && this.state && this.state.aim && this.state.aim.active) {
        this.endAim();
        return;
      }
      if (code === 'KeyM' || key === 'm') {
        if (!e.repeat) this.toggleSound();
        return;
      }

      const st = this.state;

      if (st.modal === 'complete') {
        if (e.repeat) return;
        if (code === 'Escape') { this.stayAtGoal(); return; }
        if (code === 'KeyR' || key === 'r') { this.playAgain(); return; }
        return;
      }

      if (st.modal === 'help') {
        if (code === 'Escape') { this.closeHelp(); return; }
        if ((code === 'KeyR' || key === 'r') && !e.repeat) {
          this.closeHelpImmediate();
          this.resetLevel();
        }
        return;
      }

      if (st.modal === 'bowTutorial') {
        if (e.repeat) return;
        if (code === 'Escape' || code === 'Enter' || code === 'Space') {
          if (code === 'Space') e.preventDefault();
          this.closeBowTutorial();
        }
        return;
      }

      if ((code === 'KeyR' || key === 'r') && !e.repeat) {
        e.preventDefault();
        this.resetLevel();
        return;
      }

      if (e.repeat) return;

      let dirKey = null;
      if (code === 'KeyW' || code === 'ArrowUp' || key === 'w' || key === 'arrowup') dirKey = 'W';
      else if (code === 'KeyA' || code === 'ArrowLeft' || key === 'a' || key === 'arrowleft') dirKey = 'A';
      else if (code === 'KeyS' || code === 'ArrowDown' || key === 's' || key === 'arrowdown') dirKey = 'S';
      else if (code === 'KeyD' || code === 'ArrowRight' || key === 'd' || key === 'arrowright') dirKey = 'D';
      if (dirKey) this.handleDirection(dirKey);
    },

    /* ------------------------------------------------------------------ */
    /* 状态与 UI 同步                                                      */
    /* ------------------------------------------------------------------ */

    ensureTimer(now) {
      if (!this.state.startedAt) {
        this.state.startedAt = now;
        this.state.elapsedMs = 0;
      }
    },

    syncHudNumbers(now) {
      const st = this.state;
      this.dom.stepCount.textContent = String(st.steps).padStart(2, '0');
      this.updateTimer(now);
    },

    updateTimer(now) {
      const st = this.state;
      let elapsed = 0;
      if (st.finished) elapsed = st.elapsedMs;
      else if (st.startedAt) elapsed = Math.max(0, now - st.startedAt);
      this.liveElapsed = elapsed;
      const text = formatTime(elapsed);
      if (text !== this.lastTimerText) {
        this.lastTimerText = text;
        this.dom.timer.textContent = text;
      }
      this.dom.timer.classList.toggle('is-running', !!st.startedAt && !st.finished);
    },

    syncLayerUI() {
      const st = this.state;
      const info = LEVEL.bands[st.layerKey];
      this.dom.floorCode.textContent = info.code;
      this.dom.floorName.textContent = info.name;
      this.dom.floorSub.textContent = info.sub;
      this.viewport.dataset.floor = st.layerKey;
      this.dom.voidBadge.hidden = !info.void;

      for (const row of this.dom.bandRows) {
        const key = row.getAttribute('data-band');
        if (LEVEL.bandOrder.indexOf(key) < 0) continue;
        const active = key === st.layerKey;
        const visited = !!st.visitedBands[key];
        row.classList.toggle('is-active', active);
        row.classList.toggle('is-visited', visited && !active);
        row.classList.toggle('is-unvisited', !visited);
        const stateEl = row.querySelector('.band-state');
        if (stateEl) {
          stateEl.textContent = active ? '当前位置' : visited ? '已抵达' : '尚未抵达';
        }
        if (active) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
      }
    },

    syncHintsUI() {
      const enabled = !!this.state.hintsEnabled;
      const btn = this.dom.hintToggleBtn;
      if (!btn) return;
      if (this.dom.guideTitle) this.dom.guideTitle.textContent = enabled ? LEVEL.guideTitle : '基本规则';
      btn.setAttribute('aria-pressed', String(enabled));
      btn.disabled = !!this.state.finished;
      btn.title = enabled ? '关闭下一步提示' : '打开下一步提示';
      if (this.dom.hintToggleLabel) this.dom.hintToggleLabel.textContent = enabled ? '关闭提示' : '打开提示';
    },

    syncStepDom() {
      const st = this.state;
      const total = TUTORIAL.length;
      if (!st.hintsEnabled) {
        this.dom.stepList.hidden = true;
        this.dom.guideProgress.textContent = '提示已关闭';
        this.dom.progressFill.style.width = '0%';
        this.dom.guideNote.innerHTML = '<span class="note-badge">i</span><span>基本规则：用 WASD 或方向键移动，碰到终点就算过关。地图星星是额外目标，按 <kbd>R</kbd> 可以重开。需要时点击“打开提示”。</span>';
        this.dom.guideNote.classList.remove('is-warn');
        return;
      }
      this.dom.stepList.hidden = false;
      const doneCount = Math.min(st.stepIndex, total);
      this.dom.guideProgress.textContent = doneCount + ' / ' + total;
      this.dom.progressFill.style.width = ((doneCount / total) * 100) + '%';

      for (let i = 0; i < this.stepEls.length; i++) {
        const el = this.stepEls[i];
        const done = i < st.stepIndex;
        const active = i === st.stepIndex && st.stepIndex < total;
        const todo = i > st.stepIndex;
        el.classList.toggle('is-done', done);
        el.classList.toggle('is-active', active);
        el.classList.toggle('is-todo', todo);
        if (active) el.setAttribute('aria-current', 'step');
        else el.removeAttribute('aria-current');

        let keys;
        let keyState;
        if (done) {
          keys = TUTORIAL[i].keys;
          keyState = 'done';
        } else if (active) {
          if (st.phase === 'falling' || st.phase === 'drowning') {
            keys = TUTORIAL[i].keys;
          } else {
            keys = (st.guidePath || []).map(function (step) { return step.key; });
            if (!keys.length) keys = TUTORIAL[i].keys;
          }
          keyState = 'active';
        } else {
          keys = TUTORIAL[i].keys;
          keyState = 'todo';
        }

        const keysWrap = el.querySelector('[data-keys]');
        const stepDef = TUTORIAL[i];
        /* 第四关“用火焰箭蒸干水道”没有方向键可显示：改为显示鼠标右键 / 左键操作提示，不显示“0 步”。 */
        const mouseHint = active && !keys.length && stepDef && stepDef.mouseHint ? stepDef.mouseHint : '';
        const compact = keys.length > 8;
        keysWrap.classList.toggle('is-long', !mouseHint && keys.length > 5);
        keysWrap.classList.toggle('is-compact', compact);
        keysWrap.classList.toggle('is-mouse', !!mouseHint);
        const signature = keyState + ':' + keys.join('') + ':' + mouseHint;
        if (keysWrap.dataset.sig !== signature) {
          keysWrap.dataset.sig = signature;
          keysWrap.dataset.keys = mouseHint ? '' : keys.join('');
          keysWrap.setAttribute('aria-label', mouseHint ? '操作提示：' + mouseHint : '建议按键：' + keys.join(' '));
          let kHtml = '';
          if (mouseHint) {
            kHtml = '<span class="mouse-hint">' +
              '<kbd class="keycap key-mouse">右键</kbd><span class="mouse-word">按住瞄准</span>' +
              '<kbd class="keycap key-mouse">左键</kbd><span class="mouse-word">点击发射</span>' +
              '</span>';
          } else if (compact) {
            /* 大地图的长路线按连续方向合并为 “D×6 · S×3” 的紧凑键组，避免撑开侧栏。 */
            const runs = [];
            for (let k = 0; k < keys.length; k++) {
              const last = runs[runs.length - 1];
              if (last && last.key === keys[k]) last.count += 1;
              else runs.push({ key: keys[k], count: 1, start: k });
            }
            for (const run of runs) {
              const dir = DIRS[run.key];
              const next = keyState === 'active' && run.start === 0;
              const cls = 'keycap' +
                (next ? ' is-next' : '') +
                (keyState === 'done' ? ' is-done' : '');
              kHtml += '<span class="key-run' + (next ? ' is-next' : '') + '" title="' +
                escapeHtml(run.key + ' ' + dir.word + ' × ' + run.count) + '">' +
                '<kbd class="' + cls + '">' + run.key + '<small>' + dir.arrow + '</small></kbd>' +
                '<b class="key-mult">×' + run.count + '</b></span>';
            }
          } else {
            for (let k = 0; k < keys.length; k++) {
              const dir = DIRS[keys[k]];
              const cls = 'keycap' +
                (keyState === 'active' && k === 0 ? ' is-next' : '') +
                (keyState === 'done' ? ' is-done' : '');
              kHtml += '<kbd class="' + cls + '">' + keys[k] + '<small>' + dir.arrow + '</small></kbd>';
            }
          }
          if (active && !mouseHint) kHtml += '<span class="key-count">' + keys.length + ' 步</span>';
          keysWrap.innerHTML = kHtml;
        }
      }

      let noteHtml;
      let warn = false;
      if (st.stepIndex >= total) {
        noteHtml = '<span class="note-badge done">✓</span><span>本关引导完成！按 <kbd>R</kbd> 可以重新挑战三星。</span>';
      } else if (st.phase === 'drowning') {
        noteHtml = '<span class="note-badge danger">!</span><span>落水了！正在回到起点……</span>';
        warn = true;
      } else if (st.phase === 'shooting') {
        noteHtml = '<span class="note-badge">◆</span><span>箭已离弦，正在飞行……</span>';
      } else if (st.phase === 'falling') {
        noteHtml = '<span class="note-badge danger">!</span><span>踩空了！正在回到台阶底部……</span>';
        warn = true;
      } else if (st.offRoute) {
        noteHtml = '<span class="note-badge warn">!</span><span>已偏离主线，跟着金色光标回到路线。</span>';
        warn = true;
      } else {
        const nextStep = st.guidePath && st.guidePath[0];
        if (nextStep) {
          const d = DIRS[nextStep.key];
          const curStair = LEVEL_MOD.getStair(st.player.x, st.player.y);
          const toStair = LEVEL_MOD.getStair(nextStep.to.x, nextStep.to.y);
          let tail = '';
          if (nextStep.dz < -0.25) tail = curStair ? '，走下台阶' : (toStair ? '，踏上台阶' : '，向下走低处');
          else if (nextStep.dz > 0.25) tail = curStair ? '，走上台阶' : (toStair ? '，踏上台阶' : '，向高处走');
          noteHtml = '<span class="note-badge">' + d.arrow + '</span><span>下一步按 <kbd>' + nextStep.key + '</kbd> ' + d.word + tail + '</span>';
        } else {
          const stepDef = TUTORIAL[st.stepIndex];
          let stepHint = stepDef && stepDef.hint;
          let hintWarn = false;
          if (stepDef && stepDef.hintByBoxOnPlate) {
            for (const plate of LEVEL.plates) {
              if (this.isBoxOnPlate(st, plate.id) && stepDef.hintByBoxOnPlate[plate.id]) {
                stepHint = stepDef.hintByBoxOnPlate[plate.id];
                hintWarn = true;
                break;
              }
            }
          }
          if (stepHint) {
            noteHtml = '<span class="note-badge' + (hintWarn ? ' warn' : '') + '">' + (hintWarn ? '!' : '◆') + '</span><span>' + escapeHtml(stepHint) + '</span>';
            warn = hintWarn;
          } else {
            noteHtml = '<span class="note-badge">·</span><span>跟着金色光标前进。</span>';
          }
        }
      }
      this.dom.guideNote.innerHTML = noteHtml;
      this.dom.guideNote.classList.toggle('is-warn', warn);
    },

    /* ---------------- 三星目标与回溯界面 ---------------- */

    syncStarGoals() {
      const st = this.state;
      const states = {
        goal: {
          text: st.finished ? '已到达' : '未到达',
          cls: st.finished ? 'is-met' : ''
        },
        star: {
          text: st.starCollected ? '已取得' : '未取得',
          cls: st.starCollected ? 'is-met' : ''
        },
        clean: st.hintsUsed
          ? { text: '已使用提示', cls: 'is-lost' }
          : (st.finished ? { text: '未使用', cls: 'is-met' } : { text: '未使用', cls: 'is-clean' })
      };
      for (const item of this.dom.goalItems) {
        const key = item.getAttribute('data-goal');
        const info = states[key];
        if (!info) continue;
        item.classList.remove('is-met', 'is-clean', 'is-lost');
        if (info.cls) item.classList.add(info.cls);
        const stateEl = item.querySelector('.goal-state');
        if (stateEl) stateEl.textContent = info.text;
      }
      const finalDone = {
        goal: st.finished,
        star: st.starCollected,
        clean: st.finished && !st.hintsUsed
      };
      for (const chip of this.dom.completeGoals || []) {
        const key = chip.getAttribute('data-goal');
        chip.classList.toggle('is-done', !!finalDone[key]);
      }
    },

    syncRewindUI() {
      const st = this.state;
      const n = st.history ? st.history.length : 0;
      const can = n > 0 && st.phase === 'idle' && !st.modal && !st.finished;
      const input = this.dom.rewindStepsInput;
      const slider = this.dom.rewindSlider;
      if (this.dom.undoBtn) this.dom.undoBtn.disabled = !can;
      if (this.dom.rewindJumpBtn) this.dom.rewindJumpBtn.disabled = !can;
      if (input) {
        input.disabled = !can;
        input.max = String(Math.max(1, n));
        let value = Math.floor(Number(input.value));
        if (!isFinite(value) || value < 1) value = 1;
        if (value > Math.max(1, n)) value = Math.max(1, n);
        if (input.value !== String(value)) input.value = String(value);
      }
      if (slider) {
        slider.disabled = !can;
        slider.max = String(n);
        slider.value = String(n);
        slider.setAttribute('aria-valuetext', '第 ' + n + ' / ' + n + ' 步');
      }
      if (this.dom.rewindSliderLabel) this.dom.rewindSliderLabel.textContent = '进度 ' + n + ' / ' + n + ' 步';
      if (this.dom.rewindMeta) {
        if (st.finished) this.dom.rewindMeta.textContent = '本局已结算';
        else this.dom.rewindMeta.textContent = '可撤回 ' + n + ' 步';
      }
      if (this.dom.rewindCard) this.dom.rewindCard.classList.toggle('is-locked', !!st.finished);
    },

    previewRewindSlider() {
      const slider = this.dom.rewindSlider;
      if (!slider || slider.disabled) return;
      const max = Number(slider.max) || 0;
      const value = Math.max(0, Math.min(Number(slider.value) || 0, max));
      const text = '进度 ' + value + ' / ' + max + ' 步';
      if (this.dom.rewindSliderLabel) this.dom.rewindSliderLabel.textContent = text;
      slider.setAttribute('aria-valuetext', '第 ' + value + ' / ' + max + ' 步');
    },

    canUseRewind(silent) {
      const st = this.state;
      if (st.finished || st.modal) {
        if (!silent) {
          this.showToast(st.finished ? '本局已结算 · 按 R 重新挑战三星' : '请先关闭当前弹窗', 'info', 1900);
        }
        return false;
      }
      if (st.phase !== 'idle') return false;
      if (!st.history.length) {
        if (!silent) this.showToast('还没有可回溯的步骤。', 'info', 1600);
        return false;
      }
      return true;
    },

    getPlateStates(st) {
      const result = {};
      for (const plate of LEVEL.plates) {
        const playerOn = st.player.x === plate.x && st.player.y === plate.y;
        const boxOn = !!(st.box && st.box.x === plate.x && st.box.y === plate.y);
        result[plate.id] = { pressed: playerOn || boxOn, playerOn: playerOn, boxOn: boxOn };
      }
      return result;
    },

    getDoorStates(st, plateStates) {
      const plates = plateStates || this.getPlateStates(st);
      const result = {};
      for (const door of LEVEL.doors) {
        result[door.id] = door.plateIds.some(function (id) {
          return !!(plates[id] && plates[id].pressed);
        });
      }
      return result;
    },

    getOpenDoorIds(st) {
      const open = this.getDoorStates(st);
      return LEVEL.doors.filter(function (door) { return !!open[door.id]; }).map(function (door) { return door.id; });
    },

    /* 不传 plateId 时表示“任意一块压力板”，用于 v0.5 的单板兼容查询。 */
    isPlatePressed(st, plateId) {
      const states = this.getPlateStates(st);
      if (plateId != null) return !!(states[plateId] && states[plateId].pressed);
      return Object.keys(states).some(function (id) { return states[id].pressed; });
    },

    isBoxOnPlate(st, plateId) {
      const states = this.getPlateStates(st);
      if (plateId != null) return !!(states[plateId] && states[plateId].boxOn);
      return Object.keys(states).some(function (id) { return states[id].boxOn; });
    },

    isDoorOpen(st, doorId) {
      const states = this.getDoorStates(st);
      if (doorId != null) return !!states[doorId];
      return Object.keys(states).some(function (id) { return states[id]; });
    },

    isLockUnlocked(st, lockId) {
      return !!(st.unlockedLocks && st.unlockedLocks[lockId]);
    },

    getHeldKeyColors(st) {
      const colors = [];
      for (const keyId of (st.keysHeld || [])) {
        const key = LEVEL_MOD.getKeyById(keyId);
        if (key && colors.indexOf(key.color) < 0) colors.push(key.color);
      }
      return colors;
    },

    getMoveOptions(st, extra) {
      return Object.assign({
        openDoors: this.getOpenDoorIds(st),
        unlockedLocks: st.unlockedLocks || {},
        heldKeyColors: this.getHeldKeyColors(st)
      }, extra || {});
    },

    /* 把“走这一步之前”的状态压入历史；只有成功落在可走格上才会调用。 */
    pushHistory(previousFacing) {
      const st = this.state;
      st.history.push({
        x: st.player.x,
        y: st.player.y,
        facing: previousFacing,
        layerKey: st.layerKey,
        stepIndex: st.stepIndex,
        steps: st.steps,
        starCollected: st.starCollected,
        box: st.box ? { x: st.box.x, y: st.box.y } : null,
        keysTaken: (st.keysTaken || []).slice(),
        keysHeld: (st.keysHeld || []).slice(),
        unlockedLocks: Object.assign({}, st.unlockedLocks || {}),
        bowOwned: !!st.bowOwned,
        arrowsLeft: st.arrowsLeft,
        waters: (st.waters || []).map(function (w) { return { x: w.x, y: w.y, volume: w.volume }; }),
        offRoute: st.offRoute,
        visitedBands: Object.assign({}, st.visitedBands)
      });
    },

    rewindOne() {
      return this.rewindBySteps(1);
    },

    rewindBySteps(k) {
      if (!this.canUseRewind(false)) return false;
      const n = this.state.history.length;
      const steps = Math.floor(Number(k));
      if (!isFinite(steps) || steps < 1) {
        this.showToast('请输入要回溯的步数。', 'info', 1700);
        return false;
      }
      if (steps > n) {
        this.showToast('最多可回溯 ' + n + ' 步。', 'info', 1900);
        return false;
      }
      return this.applyRewind(steps);
    },

    applyInputRewind() {
      if (!this.canUseRewind(false)) return false;
      const raw = this.dom.rewindStepsInput ? this.dom.rewindStepsInput.value : '';
      return this.rewindBySteps(raw);
    },

    applySliderRewind() {
      if (!this.canUseRewind(false)) return false;
      const n = this.state.history.length;
      const target = Math.floor(Number(this.dom.rewindSlider.value));
      if (!isFinite(target) || target >= n) return false;
      if (target < 0) return false;
      return this.applyRewind(n - target);
    },

    applyRewind(k) {
      const st = this.state;
      const n = st.history.length;
      const steps = Math.floor(Number(k));
      if (!isFinite(steps) || steps < 1 || steps > n) return false;
      const target = n - steps;
      const snap = st.history[target];
      const hadStar = st.starCollected;
      const hadBox = st.box ? { x: st.box.x, y: st.box.y } : null;
      const hadKeysHeld = (st.keysHeld || []).slice();
      const hadUnlockedLocks = Object.assign({}, st.unlockedLocks || {});
      const hadArrows = st.arrowsLeft;
      const hadBow = !!st.bowOwned;
      const hadWaterSig = (st.waters || []).map(function (w) { return w.x + ',' + w.y + ':' + w.volume; }).join('|');

      st.history = st.history.slice(0, target);
      st.player.x = snap.x;
      st.player.y = snap.y;
      st.player.facing = snap.facing;
      st.player.anim = null;
      st.player.bump = null;
      st.layerKey = snap.layerKey || LEVEL_MOD.getBandKeyForRow(snap.y);
      st.stepIndex = snap.stepIndex;
      st.steps = snap.steps;
      st.starCollected = !!snap.starCollected;
      if (st.box) {
        st.box.x = snap.box ? snap.box.x : (hadBox ? hadBox.x : (LEVEL.box ? LEVEL.box.x : st.box.x));
        st.box.y = snap.box ? snap.box.y : (hadBox ? hadBox.y : (LEVEL.box ? LEVEL.box.y : st.box.y));
        st.box.anim = null;
      }
      st.keysTaken = Array.isArray(snap.keysTaken) ? snap.keysTaken.slice() : [];
      st.keysHeld = Array.isArray(snap.keysHeld) ? snap.keysHeld.slice() : [];
      st.unlockedLocks = Object.assign({}, snap.unlockedLocks || {});
      st.bowOwned = !!snap.bowOwned;
      if (typeof snap.arrowsLeft === 'number') st.arrowsLeft = snap.arrowsLeft;
      if (Array.isArray(snap.waters)) {
        st.waters = snap.waters.map(function (w) { return { x: w.x, y: w.y, volume: w.volume }; });
      }
      st.visitedBands = Object.assign({}, snap.visitedBands);
      st.offRoute = !!snap.offRoute;
      st.currentMove = null;
      st.phase = 'idle';
      st.fall = null;
      st.drown = null;
      st.shot = null;
      this.endAim();
      st.pendingFinish = false;
      st.finishAt = 0;
      st.rewinds += steps;

      const now = performance.now();
      st.player.spawn = { start: now + 10, dur: 380 };
      this.renderer.reset();
      this.renderer.emitRing(st.layerKey, st.player.x, st.player.y, [126, 235, 228], now, { life: 0.56, alpha: 0.78, r1: 46 });
      this.updateGuide();
      this.syncAll(now);
      this.audio.rewind();
      let note = '已回溯 ' + steps + ' 步';
      if (hadStar && !st.starCollected) note += ' · 星星已回到原位';
      if (st.box && hadBox && (st.box.x !== hadBox.x || st.box.y !== hadBox.y)) note += ' · 木箱已回到原位';
      const lockRelocked = Object.keys(hadUnlockedLocks).some(function (id) {
        return hadUnlockedLocks[id] && !st.unlockedLocks[id];
      });
      const keyChanged = hadKeysHeld.join('|') !== st.keysHeld.join('|');
      if (lockRelocked) note += ' · 钥匙与锁门已复原';
      else if (keyChanged) note += ' · 钥匙已回到原位';
      const waterSig = (st.waters || []).map(function (w) { return w.x + ',' + w.y + ':' + w.volume; }).join('|');
      if (waterSig !== hadWaterSig) note += ' · 积水已复原';
      if (typeof hadArrows === 'number' && hadArrows !== st.arrowsLeft) note += ' · 箭袋已复原';
      if (hadBow && !st.bowOwned) note += ' · 弓与箭袋回到原位';
      this.showToast(note + ' · 回溯不影响“不使用提示”星', 'info', 2600);
      if (this.dom.rewindStepsInput) this.dom.rewindStepsInput.value = '1';
      return true;
    },

    collectStar(now) {
      const st = this.state;
      if (st.starCollected) return;
      st.starCollected = true;
      /* 取星是主动选择的支线目标：拿到星星后不再显示“偏离主线”，直接引导去通关。 */
      st.offRoute = false;
      const sx = LEVEL.star.x, sy = LEVEL.star.y;
      const band = LEVEL_MOD.getBandKeyForRow(sy);
      const starTop = LEVEL_MOD.getTopZ(sx, sy);
      const topZ = starTop == null ? 0 : starTop;
      this.renderer.emitRing(band, sx, sy, [255, 216, 124], now, { life: 0.72, alpha: 0.9, r1: 64, topZ: topZ });
      this.renderer.emitRing(band, sx, sy, [126, 235, 228], now + 80, { life: 0.6, alpha: 0.7, r1: 46, topZ: topZ });
      this.renderer.emitBurst(band, sx, sy, [255, 212, 114], now, { count: 22, altColor: [255, 248, 222], topZ: topZ });
      this.audio.star();
      let msg = '拿到地图星星 ★';
      msg += st.hintsUsed ? ' · 已使用提示，本局最高 2 星' : ' · 再抵达终点即可三星';
      this.showToast(msg, 'success', 2600);
    },

    /* 第四关：踩到拾取格才获得弓与 99 支箭，并弹出一次用法教学。 */
    collectBowAtPlayer(now) {
      const st = this.state;
      const pickup = LEVEL.bowPickup;
      if (!LEVEL.bow || !pickup || !st || st.bowOwned) return false;
      if (st.player.x !== pickup.x || st.player.y !== pickup.y) return false;
      st.bowOwned = true;
      st.arrowsLeft = LEVEL.bow.arrows;
      const band = LEVEL_MOD.getBandKeyForRow(pickup.y);
      const topZ = LEVEL_MOD.getTopZ(pickup.x, pickup.y);
      const z = topZ == null ? 0 : topZ;
      this.renderer.emitRing(band, pickup.x, pickup.y, [255, 196, 104], now, { life: 0.72, alpha: 0.92, r1: 62, topZ: z });
      this.renderer.emitRing(band, pickup.x, pickup.y, [255, 238, 196], now + 80, { life: 0.58, alpha: 0.68, r1: 44, topZ: z });
      this.renderer.emitBurst(band, pickup.x, pickup.y, [255, 186, 86], now, { count: 20, altColor: [255, 243, 214], topZ: z });
      this.audio.key();
      this.openBowTutorial();
      return true;
    },

    openBowTutorial() {
      const st = this.state;
      if (!this.dom.bowTutorialModal || !st || st.modal === 'complete' || st.modal === 'help') return;
      this.endAim();
      st.modal = 'bowTutorial';
      this.openOverlay(this.dom.bowTutorialModal);
      const self = this;
      global.setTimeout(function () {
        if (self.state.modal === 'bowTutorial' && self.dom.bowTutorialCloseBtn) {
          try { self.dom.bowTutorialCloseBtn.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        }
      }, 60);
    },

    closeBowTutorial() {
      const st = this.state;
      if (st.modal !== 'bowTutorial') return;
      st.modal = null;
      this.closeOverlay(this.dom.bowTutorialModal);
      this.focusViewport();
      this.showToast('已装备弓与 ' + st.arrowsLeft + ' 支箭 · 继续向右走到火炬格，再按住右键瞄准。', 'success', 3000);
    },

    /* 拾取钥匙只改变“持有 / 已取走”状态，提示由完成步骤或移动结算统一给出。 */
    collectKeysAtPlayer(now) {
      const st = this.state;
      const picked = [];
      for (const key of LEVEL.keys) {
        if (key.x !== st.player.x || key.y !== st.player.y) continue;
        if (st.keysTaken.indexOf(key.id) >= 0) continue;
        st.keysTaken.push(key.id);
        st.keysHeld.push(key.id);
        picked.push(key);
        const palette = LEVEL_MOD.KEY_COLORS[key.color] || LEVEL_MOD.KEY_COLORS.violet;
        const band = LEVEL_MOD.getBandKeyForRow(key.y);
        const z = LEVEL_MOD.getTopZ(key.x, key.y);
        this.renderer.emitRing(band, key.x, key.y, palette.rgb, now, {
          life: 0.72, alpha: 0.92, r1: 62, topZ: z == null ? 0 : z
        });
        this.renderer.emitBurst(band, key.x, key.y, palette.rgb, now, {
          count: 18, altColor: palette.light, topZ: z == null ? 0 : z
        });
        this.audio.key();
      }
      return picked;
    },

    consumeHeldKeyForColor(color) {
      const st = this.state;
      for (let i = 0; i < st.keysHeld.length; i++) {
        const key = LEVEL_MOD.getKeyById(st.keysHeld[i]);
        if (key && key.color === color) {
          st.keysHeld.splice(i, 1);
          return key;
        }
      }
      return null;
    },

    keyStatus(keyId) {
      const st = this.state;
      if ((st.keysHeld || []).indexOf(keyId) >= 0) return 'held';
      if ((st.keysTaken || []).indexOf(keyId) >= 0) return 'used';
      return 'missing';
    },

    syncInventoryUI() {
      const pouch = this.dom.keyPouch;
      const host = this.dom.keyInventory;
      if (pouch && host) {
        if (!LEVEL.keys.length) {
          pouch.hidden = true;
          host.innerHTML = '';
          pouch.removeAttribute('aria-label');
        } else {
          const statusNames = { held: '携带中', used: '已使用', missing: '未取得' };
          let html = '';
          const spoken = [];
          for (const key of LEVEL.keys) {
            const status = this.keyStatus(key.id);
            const palette = LEVEL_MOD.KEY_COLORS[key.color] || LEVEL_MOD.KEY_COLORS.violet;
            spoken.push(key.label + '：' + statusNames[status]);
            html += '<span class="key-chip" data-state="' + status + '" data-key="' + escapeHtml(key.id) + '" data-color="' + escapeHtml(key.color) + '"' +
              ' style="--key-color:' + palette.css + ';--key-glow:' + palette.glowCss + '" title="' + escapeHtml(key.label + ' · ' + statusNames[status]) + '">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
              '<circle cx="8" cy="12" r="4.2"/><path d="M12.2 12h8.3M17 12v3.1M20.5 12v2.3"/></svg>' +
              '<span class="key-chip-name">' + escapeHtml(key.label) + '</span>' +
              '<em class="key-chip-state">' + statusNames[status] + '</em>' +
              '</span>';
          }
          pouch.hidden = false;
          pouch.setAttribute('aria-label', '钥匙袋：' + spoken.join('；'));
          host.innerHTML = html;
        }
      }
      this.syncBowUI();
    },

    /* 第四关的弓与箭袋 HUD；其余关卡隐藏。 */
    syncBowUI() {
      const bow = this.dom.bowPouch;
      if (!bow) return;
      const st = this.state;
      const owned = !!(LEVEL.bow && st && st.bowOwned);
      if (this.dom.aimControls) this.dom.aimControls.hidden = !owned;
      if (!LEVEL.bow || !owned) {
        bow.hidden = true;
        bow.classList.remove('is-aiming', 'is-empty');
        return;
      }
      const count = st && typeof st.arrowsLeft === 'number' ? st.arrowsLeft : LEVEL.bow.arrows;
      const aiming = !!(st && st.aim && st.aim.active);
      bow.hidden = false;
      if (this.dom.arrowCount) this.dom.arrowCount.textContent = String(count);
      bow.classList.toggle('is-aiming', aiming);
      bow.classList.toggle('is-empty', count <= 0);
      bow.setAttribute('aria-label', '弓与箭袋：剩余 ' + count + ' 支箭' + (aiming ? '，正在瞄准' : ''));
    },

    /* ---------------- 整体小地图（12 × 11） ---------------- */

    drawMiniMap() {
      const ctx = this.miniCtx;
      if (!ctx) return;
      const canvas = this.dom.miniMap;
      const W = canvas.width, H = canvas.height;
      const cols = LEVEL.cols, rows = LEVEL.rows;
      const cw = W / cols, ch = H / rows;
      const st = this.state;
      const plateStates = this.getPlateStates(st);
      const doorStates = this.getDoorStates(st, plateStates);
      ctx.clearRect(0, 0, W, H);

      /* 三行底色 */
      const bandBg = { top: '#152840', middle: '#172b2c', bottom: '#0b1524' };
      const wallFill = { top: '#aebdca', middle: '#b9baaf', bottom: '#acbbb5' };
      const floorFill = { top: '#748595', middle: '#888a82', bottom: '#788785' };
      const floorEdge = { top: '#a9bccd', middle: '#b3b5ab', bottom: '#a5b7b3' };
      for (const key of LEVEL.bandOrder) {
        const band = BANDS[key];
        if (!band || band.fromRow == null) continue;
        ctx.fillStyle = bandBg[key];
        ctx.fillRect(0, band.fromRow * ch, W, (band.toRow - band.fromRow + 1) * ch);
      }

      for (let y = 0; y < rows; y++) {
        const bandKey = LEVEL_MOD.getBandKeyForRow(y);
        for (let x = 0; x < cols; x++) {
          const chr = LEVEL_MOD.getChar(x, y);
          const px = x * cw + 2.2, py = y * ch + 2.2, pw = cw - 4.4, ph = ch - 4.4;
          if (chr === ' ') {
            /* 虚空：深色底 + 星点 */
            miniRR(ctx, px, py, pw, ph, 5);
            ctx.fillStyle = '#040a15';
            ctx.fill();
            ctx.fillStyle = 'rgba(130,220,232,.5)';
            ctx.beginPath(); ctx.arc(px + pw * 0.36, py + ph * 0.4, 1.5, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(px + pw * 0.68, py + ph * 0.65, 1.0, 0, Math.PI * 2); ctx.fill();
            continue;
          }
          if (chr === '#') {
            /* 一格高的平滑石墙 */
            miniRR(ctx, px, py, pw, ph, 5);
            ctx.fillStyle = wallFill[bandKey];
            ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,.28)';
            miniRR(ctx, px + 2, py + 2, pw - 4, 4.5, 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(52,64,77,.3)';
            miniRR(ctx, px + 2, py + ph - 6.5, pw - 4, 4.5, 2);
            ctx.fill();
            continue;
          }
          if (chr === 's') {
            /* 半格木台阶 */
            miniRR(ctx, px, py, pw, ph, 5);
            ctx.fillStyle = '#e7ba6d';
            ctx.fill();
            ctx.strokeStyle = '#fff0c9';
            ctx.lineWidth = 2.4;
            ctx.stroke();
            const isUp = LEVEL_MOD.getStair(x, y).kind === 'up';
            ctx.strokeStyle = '#5d3f1e';
            ctx.lineWidth = 2.8;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            const cx = px + pw / 2, cy = py + ph / 2;
            ctx.beginPath();
            if (isUp) {
              ctx.moveTo(cx - 7, cy + 4); ctx.lineTo(cx, cy - 4); ctx.lineTo(cx + 7, cy + 4);
            } else {
              ctx.moveTo(cx - 7, cy - 4); ctx.lineTo(cx, cy + 4); ctx.lineTo(cx + 7, cy - 4);
            }
            ctx.stroke();
            continue;
          }
          if (chr === 'G') {
            miniRR(ctx, px, py, pw, ph, 5);
            ctx.fillStyle = '#ffd56f';
            ctx.fill();
            ctx.strokeStyle = '#fff2c7';
            ctx.lineWidth = 2.4;
            ctx.stroke();
            const cx = px + pw / 2, cy = py + ph / 2;
            ctx.fillStyle = '#4a3412';
            ctx.beginPath();
            ctx.moveTo(cx, cy - 9); ctx.lineTo(cx + 9, cy); ctx.lineTo(cx, cy + 9); ctx.lineTo(cx - 9, cy);
            ctx.closePath();
            ctx.fill();
            continue;
          }
          /* 通路地板 */
          miniRR(ctx, px, py, pw, ph, 5);
          ctx.fillStyle = floorFill[bandKey];
          ctx.fill();
          ctx.strokeStyle = floorEdge[bandKey];
          ctx.lineWidth = 1.4;
          ctx.stroke();
          if (chr === 'S') {
            miniRR(ctx, px + 7, py + 7, pw - 14, ph - 14, 5);
            ctx.strokeStyle = '#a4f4e7';
            ctx.lineWidth = 3;
            ctx.stroke();
          }
          if (chr === 'p') {
            /* 压力板：被玩家或木箱压住时发光 */
            const plate = LEVEL_MOD.getPlateAt(x, y);
            const pressed = !!(plate && plateStates[plate.id] && plateStates[plate.id].pressed);
            const cx = px + pw / 2, cy = py + ph / 2;
            if (pressed) {
              ctx.save();
              ctx.shadowColor = 'rgba(124, 235, 228, 0.95)';
              ctx.shadowBlur = 14;
              miniRR(ctx, px + 4, py + 4, pw - 8, ph - 8, 5);
              ctx.fillStyle = 'rgba(107, 226, 210, 0.34)';
              ctx.fill();
              ctx.restore();
            }
            miniRR(ctx, px + 7, py + 7, pw - 14, ph - 14, 4);
            ctx.fillStyle = pressed ? '#7de9db' : '#93704a';
            ctx.fill();
            ctx.strokeStyle = pressed ? '#effffb' : '#ffd89a';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.fillStyle = pressed ? '#1f4f4c' : '#3d2a17';
            ctx.beginPath();
            ctx.arc(cx, cy, 2.4, 0, Math.PI * 2);
            ctx.fill();
            if (plate && LEVEL.plates.length > 1) {
              ctx.fillStyle = pressed ? '#effffb' : '#ffe4b4';
              ctx.font = '700 10px "Microsoft YaHei UI", sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(String(plate.id).toUpperCase(), cx, cy - 0.5);
            }
          }
          if (chr === 'd') {
            /* 门：一格宽；关闭用橙色锁条，打开用青色门框 */
            const door = LEVEL_MOD.getDoorAt(x, y);
            const open = !!(door && doorStates[door.id]);
            const cx = px + pw / 2, cy = py + ph / 2;
            miniRR(ctx, px + 4, py + 3, pw - 8, ph - 6, 4);
            ctx.fillStyle = open ? 'rgba(94, 221, 205, 0.2)' : '#5d6170';
            ctx.fill();
            ctx.strokeStyle = open ? '#9af3e7' : '#ffb18a';
            ctx.lineWidth = 2.2;
            ctx.stroke();
            if (open) {
              ctx.strokeStyle = 'rgba(214, 255, 249, 0.72)';
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.moveTo(cx - 5, cy - 8); ctx.lineTo(cx - 5, cy + 8);
              ctx.moveTo(cx + 5, cy - 8); ctx.lineTo(cx + 5, cy + 8);
              ctx.stroke();
            } else {
              ctx.strokeStyle = 'rgba(30, 38, 55, 0.72)';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(px + 8, cy); ctx.lineTo(px + pw - 8, cy);
              ctx.stroke();
              ctx.fillStyle = '#ffe0b0';
              ctx.beginPath();
              ctx.arc(cx, cy, 2.3, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          if (chr === 'L') {
            /* 彩色锁门：未解锁画实心挂锁，解锁后只留同色发光门框 */
            const lock = LEVEL_MOD.getLockAt(x, y);
            if (lock) {
              const palette = LEVEL_MOD.KEY_COLORS[lock.color] || LEVEL_MOD.KEY_COLORS.violet;
              const unlocked = this.isLockUnlocked(st, lock.id);
              const cx = px + pw / 2, cy = py + ph / 2;
              miniRR(ctx, px + 4, py + 3, pw - 8, ph - 6, 4);
              ctx.fillStyle = unlocked ? 'rgba(94, 221, 205, 0.16)' : palette.css;
              ctx.fill();
              ctx.strokeStyle = unlocked ? palette.light ? 'rgb(' + palette.light.join(',') + ')' : palette.css : palette.css;
              ctx.lineWidth = 2.2;
              ctx.stroke();
              if (unlocked) {
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.moveTo(cx - 5, cy - 8); ctx.lineTo(cx - 5, cy + 8);
                ctx.moveTo(cx + 5, cy - 8); ctx.lineTo(cx + 5, cy + 8);
                ctx.stroke();
              } else {
                ctx.strokeStyle = 'rgba(31, 18, 48, 0.82)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(cx, cy - 2, 3.6, Math.PI, 0);
                ctx.stroke();
                miniRR(ctx, cx - 6, cy - 2, 12, 10, 2);
                ctx.fillStyle = 'rgba(31, 18, 48, 0.82)';
                ctx.fill();
                ctx.fillStyle = palette.light && palette.light.length ? 'rgb(' + palette.light.join(',') + ')' : '#f4e8ff';
                ctx.beginPath();
                ctx.arc(cx, cy + 2, 1.6, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
          if (chr === 'k') {
            /* 未拾取的彩色钥匙 */
            const key = LEVEL_MOD.getKeyAt(x, y);
            if (key && st.keysTaken.indexOf(key.id) < 0) {
              const palette = LEVEL_MOD.KEY_COLORS[key.color] || LEVEL_MOD.KEY_COLORS.violet;
              const cx = px + pw / 2, cy = py + ph / 2;
              ctx.save();
              ctx.strokeStyle = palette.css;
              ctx.lineWidth = 2.8;
              ctx.lineCap = 'round';
              ctx.shadowColor = palette.glowCss;
              ctx.shadowBlur = 8;
              ctx.beginPath();
              ctx.arc(cx - 4, cy, 4, 0, Math.PI * 2);
              ctx.moveTo(cx, cy); ctx.lineTo(cx + 9, cy);
              ctx.moveTo(cx + 5, cy); ctx.lineTo(cx + 5, cy + 4);
              ctx.moveTo(cx + 8, cy); ctx.lineTo(cx + 8, cy + 3);
              ctx.stroke();
              ctx.restore();
            }
          }
          if (chr === '*' && !st.starCollected && !st.finished) {
            const cx = px + pw / 2, cy = py + ph / 2;
            const radius = Math.min(pw, ph) * 0.32;
            ctx.save();
            ctx.shadowColor = 'rgba(255, 208, 100, 0.92)';
            ctx.shadowBlur = 10;
            ctx.beginPath();
            for (let i = 0; i < 10; i++) {
              const ang = -Math.PI / 2 + i * Math.PI / 5;
              const rr = i % 2 === 0 ? radius : radius * 0.45;
              const xx = cx + Math.cos(ang) * rr;
              const yy = cy + Math.sin(ang) * rr;
              if (i === 0) ctx.moveTo(xx, yy);
              else ctx.lineTo(xx, yy);
            }
            ctx.closePath();
            ctx.fillStyle = '#ffe38e';
            ctx.fill();
            ctx.shadowBlur = 0;
            ctx.strokeStyle = '#fff8d8';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      /* 第四关：积水按水量在下半格 / 整格填充；蒸干后自动消失。 */
      if (st.waters && st.waters.length) {
        for (const water of st.waters) {
          if (!(water.volume > 1e-6)) continue;
          const wx = water.x * cw + 1.6, wy = water.y * ch + 1.6, ww = cw - 3.2, wh = ch - 3.2;
          const fillH = Math.max(4, wh * Math.min(1, water.volume));
          const top = wy + wh - fillH;
          ctx.save();
          miniRR(ctx, wx, top, ww, fillH, 4);
          ctx.fillStyle = water.volume >= 0.999 ? 'rgba(48, 143, 198, .94)' : 'rgba(48, 143, 198, .82)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(166, 235, 255, .95)';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.strokeStyle = 'rgba(224, 250, 255, .86)';
          ctx.lineWidth = 1.5;
          ctx.lineCap = 'round';
          const waveY = top + Math.min(4.2, fillH * 0.34);
          ctx.beginPath();
          ctx.moveTo(wx + 4, waveY);
          ctx.quadraticCurveTo(wx + ww * 0.3, waveY - 2.6, wx + ww * 0.5, waveY);
          ctx.quadraticCurveTo(wx + ww * 0.7, waveY + 2.6, wx + ww - 4, waveY);
          ctx.stroke();
          ctx.restore();
        }
      }

      /* 第四关：火炬格标记（火焰中心）；玩家与目标圈仍绘制在最上层。 */
      if (LEVEL.torches && LEVEL.torches.length) {
        for (const torch of LEVEL.torches) {
          const tx = (torch.x + 0.5) * cw, ty = (torch.y + 0.5) * ch;
          ctx.save();
          ctx.shadowColor = 'rgba(255, 172, 78, .96)';
          ctx.shadowBlur = 9;
          ctx.fillStyle = '#ffb34f';
          ctx.beginPath();
          ctx.arc(tx, ty + 0.8, 3.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#fff0c0';
          ctx.beginPath();
          ctx.arc(tx, ty - 0.2, 1.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      /* 第四关未拾取的弓与箭袋：小地图上用金色弓形标记。 */
      if (LEVEL.bow && LEVEL.bowPickup && !st.bowOwned && !st.finished) {
        const bx = (LEVEL.bowPickup.x + 0.5) * cw, by = (LEVEL.bowPickup.y + 0.5) * ch;
        const r = Math.min(cw, ch) * 0.34;
        ctx.save();
        ctx.strokeStyle = '#ffd68d';
        ctx.shadowColor = 'rgba(255,176,80,.95)';
        ctx.shadowBlur = 9;
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(bx - r * 0.15, by, r, -Math.PI * 0.42, Math.PI * 0.42);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255,246,220,.9)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(bx - r * 0.15 + Math.cos(-Math.PI * 0.42) * r, by + Math.sin(-Math.PI * 0.42) * r);
        ctx.lineTo(bx - r * 0.15 + Math.cos(Math.PI * 0.42) * r, by + Math.sin(Math.PI * 0.42) * r);
        ctx.stroke();
        ctx.restore();
      }

      /* 可推动木箱（动态位置） */
      if (st.box) {
        const bx = st.box.x * cw + cw / 2;
        const by = st.box.y * ch + ch / 2;
        const bw = cw - 14, bh = ch - 14;
        ctx.save();
        ctx.shadowColor = 'rgba(255, 196, 110, 0.55)';
        ctx.shadowBlur = 8;
        miniRR(ctx, bx - bw / 2, by - bh / 2, bw, bh, 4);
        ctx.fillStyle = '#d39a57';
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#ffe0a6';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(79, 49, 20, 0.76)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx - bw / 2 + 4, by - bh / 2 + 4);
        ctx.lineTo(bx + bw / 2 - 4, by + bh / 2 - 4);
        ctx.moveTo(bx + bw / 2 - 4, by - bh / 2 + 4);
        ctx.lineTo(bx - bw / 2 + 4, by + bh / 2 - 4);
        ctx.stroke();
        ctx.restore();
      }

      /* 三行分隔线 */
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.2)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 7]);
      for (const key of LEVEL.bandOrder.slice(1)) {
        const band = BANDS[key];
        if (!band || band.fromRow == null) continue;
        const y = band.fromRow * ch;
        ctx.beginPath();
        ctx.moveTo(4, y);
        ctx.lineTo(W - 4, y);
        ctx.stroke();
      }
      ctx.restore();

      /* 玩家位置 */
      const px = st.player.x * cw + cw / 2;
      const py = st.player.y * ch + ch / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(255,205,110,.95)';
      ctx.shadowBlur = 16;
      ctx.fillStyle = '#ffe4a3';
      ctx.beginPath();
      ctx.arc(px, py, cw * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#132238';
      ctx.beginPath();
      ctx.arc(px, py, cw * 0.13, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      /* 左键点门后的定位反馈：在整体地图上同步圈出门与对应压力板 / 钥匙。 */
      const ins = this.renderer && this.renderer.inspect;
      if (ins) {
        const now = performance.now();
        const age = now - ins.start;
        if (age < ins.duration) {
          const fade = Math.min(clamp01(age / 160), clamp01((ins.duration - age) / 600));
          const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);
          const main = ins.rgb || [255, 210, 118];
          const alt = ins.alt || [126, 241, 228];
          const mainCss = 'rgb(' + main.join(',') + ')';
          const altCss = 'rgb(' + alt.join(',') + ')';
          ctx.save();
          ctx.globalAlpha = fade;
          ctx.lineCap = 'round';
          ctx.strokeStyle = altCss;
          ctx.lineWidth = 3;
          ctx.setLineDash([5, 3]);
          ctx.lineDashOffset = -now * 0.012;
          ctx.strokeRect(ins.x * cw + 3, ins.y * ch + 3, cw - 6, ch - 6);
          ctx.strokeStyle = mainCss;
          ctx.lineWidth = 2.6;
          ctx.setLineDash([]);
          for (const t of (ins.targets || [])) {
            const tx = t.x * cw + cw / 2;
            const ty = t.y * ch + ch / 2;
            ctx.beginPath();
            ctx.arc(tx, ty, cw * (0.43 + 0.06 * pulse), 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(tx, ty, cw * (0.56 + 0.09 * pulse), 0, Math.PI * 2);
            ctx.globalAlpha = fade * (0.44 - 0.16 * pulse);
            ctx.stroke();
            ctx.globalAlpha = fade;
          }
          ctx.restore();
        }
      }
    },

    syncAll(now) {
      if (now == null) now = performance.now();
      this.syncHudNumbers(now);
      this.syncLayerUI();
      this.syncHintsUI();
      this.syncStepDom();
      this.syncStarGoals();
      this.syncInventoryUI();
      this.syncRewindUI();
      this.drawMiniMap();
    },

    updateGuide() {
      const st = this.state;
      if (!st.hintsEnabled) {
        st.guidePath = [];
        return;
      }
      if (st.stepIndex >= TUTORIAL.length) {
        st.guidePath = [];
        return;
      }
      const step = TUTORIAL[st.stepIndex];
      const requiredPlate = step.guideRequiresPlate != null
        ? step.guideRequiresPlate
        : (step.guideRequiresBoxOnPlate && LEVEL.plates.length ? LEVEL.plates[0].id : null);
      if (requiredPlate != null && !this.isBoxOnPlate(st, requiredPlate)) {
        st.guidePath = [];
        return;
      }
      const options = this.getMoveOptions(st, {
        blocked: st.box ? { x: st.box.x, y: st.box.y } : null,
        /* 引导只走已干的地面；湿地要么绕开，要么提示玩家先用火炬 / 火焰箭蒸发。 */
        blockedWaterCells: LEVEL_MOD.wetWaterCells(st.waters || [])
      });
      const path = LEVEL_MOD.findPath({ x: st.player.x, y: st.player.y }, step.checkpoint, options);
      st.guidePath = path || [];
    },

    /* ------------------------------------------------------------------ */
    /* Toast                                                              */
    /* ------------------------------------------------------------------ */

    showToast(text, kind, duration) {
      const st = this.state;
      const now = performance.now();
      st.toast = { text: text, kind: kind || 'info', start: now, dur: duration || 1900 };
      const el = this.dom.toast;
      el.dataset.kind = kind || 'info';
      this.dom.toastText.textContent = text;
      el.classList.remove('is-visible');
      void el.offsetWidth;
      el.classList.add('is-visible');
    },

    expireToast(now) {
      const st = this.state;
      if (st.toast && now - st.toast.start > st.toast.dur) {
        st.toast = null;
        this.dom.toast.classList.remove('is-visible');
      }
    },

    toastBump(now) {
      if (now - this.lastBumpToastAt < 900) return;
      this.lastBumpToastAt = now;
      this.showToast('前面是 1 格高的平滑石墙，不能通行。', 'info', 1500);
    },

    toastDeviation(now) {
      if (now - this.lastDeviationToastAt < 1700) return;
      this.lastDeviationToastAt = now;
      this.showToast('偏离了指引路线，跟着金色光标返回。', 'info', 1800);
    },

    /* ------------------------------------------------------------------ */
    /* 输入与移动                                                          */
    /* ------------------------------------------------------------------ */

    handleDirection(dirKey) {
      const st = this.state;
      const now = performance.now();
      const dir = DIRS[dirKey];
      if (!dir) return;
      if (st.modal) return;
      if (st.phase !== 'idle') return;
      if (st.finished && !st.exploreAfterFinish) return;

      this.ensureTimer(now);
      const previousFacing = st.player.facing;
      const plannedKey = (st.guidePath && st.guidePath[0] && st.stepIndex < TUTORIAL.length) ? st.guidePath[0].key : null;
      const followsPlan = plannedKey == null ? true : plannedKey === dirKey;
      st.currentMove = { dirKey: dirKey, plannedKey: plannedKey, followsPlan: followsPlan, pushesBox: false, unlocked: null };

      const nx = st.player.x + dir.dx;
      const ny = st.player.y + dir.dy;
      const moveOptions = this.getMoveOptions(st);

      const bump = (what, toastText, kind, duration) => {
        st.player.facing = dirKey;
        st.phase = 'bump';
        st.player.bump = { dir: dirKey, start: now, dur: 230 };
        this.audio.bump();
        if (toastText) this.showToast(toastText, kind || 'info', duration || 1700);
        this.syncRewindUI();
      };

      /* 目标格有木箱：只有箱子能被推到合法落点时，玩家才向前走一格 */
      if (st.box && st.box.x === nx && st.box.y === ny) {
        const stepOntoBoxCell = LEVEL_MOD.evaluateMove({ x: st.player.x, y: st.player.y }, dirKey, moveOptions);
        if (!stepOntoBoxCell || stepOntoBoxCell.kind !== 'floor') {
          bump('box', '箱子被挡住了，推不动。');
          return;
        }
        const bx = st.box.x, by = st.box.y;
        const tx = bx + dir.dx, ty = by + dir.dy;
        let canPush = false;
        if (LEVEL_MOD.inBounds(tx, ty)) {
          const destChar = LEVEL_MOD.getChar(tx, ty);
          const boxZ = LEVEL_MOD.getTopZ(bx, by);
          const destZ = LEVEL_MOD.getTopZ(tx, ty);
          canPush = LEVEL_MOD.isBoxTargetChar(destChar) && boxZ != null && destZ != null && Math.abs(destZ - boxZ) <= 1e-6;
        }
        if (!canPush) {
          bump('box', '箱子被挡住了，推不动。');
          return;
        }
        if (!st.finished) this.pushHistory(previousFacing);
        st.player.facing = dirKey;
        st.currentMove.pushesBox = true;
        const fromZ = LEVEL_MOD.getTopZ(st.player.x, st.player.y);
        const intoZ = LEVEL_MOD.getTopZ(bx, by);
        st.player.anim = {
          fromX: st.player.x, fromY: st.player.y,
          toX: bx, toY: by,
          fromZ: fromZ, toZ: intoZ,
          start: now, dur: 175
        };
        st.box.anim = { fromX: bx, fromY: by, toX: tx, toY: ty, start: now, dur: 175 };
        st.player.bump = null;
        st.player.spawn = null;
        st.phase = 'moving';
        st.steps += 1;
        this.audio.push();
        this.syncHudNumbers(now);
        this.syncRewindUI();
        return;
      }

      const ev = LEVEL_MOD.evaluateMove({ x: st.player.x, y: st.player.y }, dirKey, moveOptions);
      if (!ev) return;
      st.player.facing = dirKey;

      if (ev.kind === 'wall') {
        if (ev.reason === 'height') {
          if (now - this.lastBumpToastAt > 700) {
            this.lastBumpToastAt = now;
            bump('height', '这里的高度差超过半格，不能直接上下；请走半格高的木台阶。', 'info', 2100);
          } else {
            bump('height');
          }
        } else if (ev.reason === 'door') {
          const doorLabel = ev.door && ev.door.label ? ev.door.label : '门';
          bump('door', doorLabel + '关着 · 用木箱压住压力板就能打开。', 'info', 2100);
        } else if (ev.reason === 'lock') {
          const lock = ev.lock || {};
          const label = lock.label || '锁门';
          const colorName = lock.colorName || '对应颜色';
          const hasSomeKey = (st.keysHeld || []).length > 0;
          const msg = hasSomeKey
            ? '钥匙颜色不匹配 · ' + label + '需要' + colorName + '钥匙。'
            : label + '锁着 · 需要' + colorName + '钥匙。';
          bump('lock', msg, 'info', 2300);
        } else {
          bump('wall');
          this.toastBump(now);
        }
        return;
      }

      if (ev.kind === 'void') {
        this.startFall(ev, dirKey, now);
        return;
      }

      /* 第四关：目标格还有任何水量（含台阶上的半格水）时，踏入即溺水，不进入常规移动结算。 */
      if (this.getWaterVolume(st, ev.to.x, ev.to.y) > 0) {
        this.startDrown(ev, dirKey, now);
        return;
      }

      /* 正常进入一格：沿高度插值，从 1 格落到 0.5 格，或从 0.5 格落到 0 格 */
      if (!st.finished) this.pushHistory(previousFacing);
      /* 踏入同色锁门：先保存“未解锁且钥匙仍在手”的历史快照，再消耗钥匙并永久解锁。 */
      if (ev.unlock) {
        const usedKey = this.consumeHeldKeyForColor(ev.unlock.keyColor);
        st.unlockedLocks[ev.unlock.lockId] = true;
        st.currentMove.unlocked = {
          lockId: ev.unlock.lockId,
          keyColor: ev.unlock.keyColor,
          keyId: usedKey ? usedKey.id : null
        };
      }
      st.player.anim = {
        fromX: st.player.x, fromY: st.player.y,
        toX: ev.to.x, toY: ev.to.y,
        fromZ: ev.fromTopZ, toZ: ev.to.topZ,
        start: now, dur: Math.abs(ev.dz) > 0.01 ? 175 : 150
      };
      st.player.bump = null;
      st.player.spawn = null;
      st.phase = 'moving';
      st.steps += 1;
      this.audio.step(LEVEL_MOD.getBandKeyForRow(ev.to.y));
      this.syncHudNumbers(now);
      this.syncRewindUI();
    },

    finishMove(now) {
      const st = this.state;
      const anim = st.player.anim;
      if (!anim) { st.phase = 'idle'; return; }
      const moveInfo = st.currentMove;
      const plateBefore = this.getPlateStates(st);
      const doorBefore = this.getDoorStates(st, plateBefore);

      st.player.x = anim.toX;
      st.player.y = anim.toY;
      st.player.anim = null;
      if (st.box && st.box.anim) {
        const boxAnim = st.box.anim;
        st.box.x = boxAnim.toX;
        st.box.y = boxAnim.toY;
        st.box.anim = null;
      }
      const plateAfter = this.getPlateStates(st);
      const doorAfter = this.getDoorStates(st, plateAfter);
      const changedPlates = LEVEL.plates.filter(function (plate) {
        return plateBefore[plate.id].pressed !== plateAfter[plate.id].pressed;
      });
      const changedDoors = LEVEL.doors.filter(function (door) {
        return doorBefore[door.id] !== doorAfter[door.id];
      });

      const oldBand = st.layerKey;
      const newBand = LEVEL_MOD.getBandKeyForRow(st.player.y);
      st.layerKey = newBand;
      st.visitedBands[newBand] = true;
      const bandChanged = oldBand !== newBand;
      this.renderer.emitFoot(newBand, st.player.x, st.player.y, now, anim.toZ);

      const follows = st.currentMove ? st.currentMove.followsPlan : true;
      if (st.stepIndex < TUTORIAL.length) st.offRoute = !follows;

      /* 钥匙在移动结算时即进入钥匙袋，确保后续教程航点、引导与界面读取到最新持有状态。 */
      const pickedKeys = this.collectKeysAtPlayer(now);

      st.phase = 'idle';
      const before = st.stepIndex;
      this.advanceTutorial(now);
      const completedStep = st.stepIndex > before;
      if (completedStep) st.offRoute = false;
      this.collectBowAtPlayer(now);

      if (changedPlates.length || changedDoors.length) {
        if (changedDoors.length) {
          this.audio.door(changedDoors.some(function (door) { return doorAfter[door.id]; }));
        }
        for (const plate of changedPlates) {
          const pressedNow = plateAfter[plate.id].pressed;
          const plateBand = LEVEL_MOD.getBandKeyForRow(plate.y);
          this.renderer.emitBurst(plateBand, plate.x, plate.y, pressedNow ? [124, 235, 228] : [255, 170, 140], now, {
            count: 10, altColor: [255, 246, 214], topZ: LEVEL_MOD.getTopZ(plate.x, plate.y)
          });
        }
        for (const door of changedDoors) {
          const openNow = doorAfter[door.id];
          const doorBand = LEVEL_MOD.getBandKeyForRow(door.y);
          this.renderer.emitRing(doorBand, door.x, door.y, openNow ? [124, 235, 228] : [255, 170, 140], now, {
            life: 0.7, alpha: 0.82, r1: 56, topZ: LEVEL_MOD.getTopZ(door.x, door.y)
          });
        }
      }

      const unlockInfo = moveInfo && moveInfo.unlocked ? moveInfo.unlocked : null;
      if (unlockInfo) {
        const lock = LEVEL_MOD.getLockById(unlockInfo.lockId);
        const key = unlockInfo.keyId ? LEVEL_MOD.getKeyById(unlockInfo.keyId) : null;
        const palette = LEVEL_MOD.KEY_COLORS[unlockInfo.keyColor] || LEVEL_MOD.KEY_COLORS.violet;
        if (lock) {
          const lockBand = LEVEL_MOD.getBandKeyForRow(lock.y);
          const lockZ = LEVEL_MOD.getTopZ(lock.x, lock.y);
          this.renderer.emitRing(lockBand, lock.x, lock.y, palette.rgb, now, {
            life: 0.78, alpha: 0.92, r1: 66, topZ: lockZ == null ? 0 : lockZ
          });
          this.renderer.emitRing(lockBand, lock.x, lock.y, palette.light, now + 80, {
            life: 0.62, alpha: 0.68, r1: 46, topZ: lockZ == null ? 0 : lockZ
          });
          this.renderer.emitBurst(lockBand, lock.x, lock.y, palette.rgb, now, {
            count: 22, altColor: palette.light, topZ: lockZ == null ? 0 : lockZ
          });
        }
        this.audio.unlock();
      }

      if (st.phase === 'finishing') {
        st.currentMove = null;
        st.guidePath = [];
        this.syncAll(now);
        return;
      }

      this.updateGuide();
      st.currentMove = null;
      if (st.offRoute && !st.finished) this.toastDeviation(now);
      if (bandChanged && newBand === 'top') {
        const bandInfo = LEVEL.bands[newBand] || {};
        this.showToast(bandInfo.arriveToast || '到达上行高台 · 可沿半格台阶上下', 'info', 2100);
      }
      if (LEVEL_MOD.isStar(st.player.x, st.player.y)) {
        if (!st.finished && !st.starCollected) {
          this.collectStar(now);
        } else if (st.finished && !st.starCollected) {
          this.showToast('本局已结算，地图星星不再计入；按 R 可重新挑战三星', 'info', 2600);
        }
      }
      if (changedPlates.length && !completedStep) {
        this.showPlateStateToast(plateBefore, plateAfter, changedPlates, changedDoors, doorBefore, doorAfter);
      }
      if (pickedKeys.length && !completedStep) {
        this.showToast('拾取 ' + pickedKeys.map(function (key) { return key.label; }).join('、') + ' · 已放入钥匙袋', 'success', 2400);
      }
      if (unlockInfo) {
        const lock = LEVEL_MOD.getLockById(unlockInfo.lockId);
        const key = unlockInfo.keyId ? LEVEL_MOD.getKeyById(unlockInfo.keyId) : null;
        const keyLabel = key ? key.label : '钥匙';
        this.showToast('使用' + keyLabel + '解锁了' + (lock ? lock.label : '锁门') + '。', 'success', 2600);
      }
      this.syncAll(now);
    },

    showPlateStateToast(plateBefore, plateAfter, changedPlates, changedDoors, doorBefore, doorAfter) {
      if (!changedPlates || !changedPlates.length) return;
      const primary = changedPlates.find(function (plate) { return plateAfter[plate.id].boxOn; }) ||
        changedPlates.find(function (plate) { return plateAfter[plate.id].pressed; }) ||
        changedPlates.find(function (plate) { return plateBefore[plate.id].boxOn; }) ||
        changedPlates[0];
      const primaryAfter = plateAfter[primary.id];
      /* 「压力板」后直接接动词，而「压力板 A」这类带编号的标签与动词之间留一格空格。 */
      const primaryActionLabel = primary.label + (/[A-Za-z0-9]$/.test(primary.label) ? ' ' : '');
      const door = changedDoors.find(function (d) { return d.plateIds.indexOf(primary.id) >= 0; }) ||
        LEVEL.doors.find(function (d) { return d.plateIds.indexOf(primary.id) >= 0; }) || null;
      const doorNow = door ? !!doorAfter[door.id] : primaryAfter.pressed;
      let main;
      if (!door) {
        if (primaryAfter.boxOn) main = '木箱压住' + primary.label + '。';
        else if (primaryAfter.pressed) main = '踩住' + primary.label + '。';
        else main = primaryActionLabel + '弹起。';
      } else if (primaryAfter.boxOn && doorNow) {
        main = '木箱压住' + primary.label + '：' + door.label + '已打开并保持开启。';
      } else if (primaryAfter.pressed && doorNow) {
        main = '踩住' + primary.label + '：' + door.label + '暂时打开，离开就会关闭。';
      } else if (!primaryAfter.pressed && !doorNow) {
        main = primaryActionLabel + '弹起：' + door.label + '已关闭。';
      } else {
        main = primaryActionLabel + (primaryAfter.pressed ? '已压下' : '已弹起') + '：' + door.label + (doorNow ? '已打开。' : '已关闭。');
      }
      const extras = changedDoors.filter(function (d) { return !door || d.id !== door.id; }).map(function (d) {
        return d.label + (doorAfter[d.id] ? '已打开' : '已关闭');
      });
      const text = main + (extras.length ? ' ' + extras.join('；') + '。' : '');
      const success = primaryAfter.boxOn && doorNow;
      this.showToast(text, success ? 'success' : 'info', success ? 2500 : 2100);
    },

    startFall(ev, dirKey, now) {
      const st = this.state;
      st.phase = 'falling';
      st.fall = {
        fromX: st.player.x, fromY: st.player.y,
        toX: ev.cell.x, toY: ev.cell.y,
        fromZ: LEVEL_MOD.getTopZ(st.player.x, st.player.y),
        dir: dirKey, start: now, dur: 860
      };
      st.falls += 1;
      if (st.stepIndex < TUTORIAL.length && st.currentMove) {
        st.offRoute = !st.currentMove.followsPlan;
      }
      st.currentMove = null;
      this.audio.fall();
      this.showToast('脚下是虚空！正在回到台阶底部……', 'danger', 2000);
      this.syncAll(now);
    },

    respawnAfterFall(now) {
      const st = this.state;
      const r = LEVEL_MOD.getRespawn();
      st.player.x = r.x;
      st.player.y = r.y;
      st.player.facing = 'S';
      st.player.anim = null;
      st.player.bump = null;
      st.player.spawn = { start: now + 20, dur: 460 };
      st.fall = null;
      st.phase = 'idle';
      st.offRoute = false;
      st.currentMove = null;
      st.layerKey = r.layer;
      st.visitedBands[r.layer] = true;
      this.renderer.emitRing(r.layer, r.x, r.y, [124, 235, 229], now, { life: 0.65, alpha: 0.8, r1: 58 });
      this.renderer.emitBurst(r.layer, r.x, r.y, [124, 234, 230], now, { count: 8, altColor: [255, 246, 214] });
      this.audio.respawn();
      if (!st.finished && LEVEL_MOD.isGoal(r.x, r.y)) {
        this.advanceTutorial(now);
      }
      if (st.phase !== 'finishing') {
        this.updateGuide();
        this.showToast('已回到台阶底部 · 跟着金色箭头继续', 'info', 2200);
      }
      this.syncAll(now);
    },

    startBumpFinish() {
      const st = this.state;
      st.player.bump = null;
      if (st.phase === 'bump') st.phase = 'idle';
      this.syncRewindUI();
    },

    /* ------------------------------------------------------------------ */
    /* 教程航点与通关                                                      */
    /* ------------------------------------------------------------------ */

    completeStep(index, now, silent) {
      const st = this.state;
      if (!silent) {
        const palettes = {
          0: { main: [255, 210, 120], alt: [255, 247, 218] },
          1: { main: [240, 195, 120], alt: [124, 235, 228] },
          2: { main: [255, 214, 132], alt: [124, 235, 228] }
        };
        const col = palettes[index] || palettes[0];
        this.renderer.emitRing(st.layerKey, st.player.x, st.player.y, col.main, now + 20, { life: 0.62, alpha: 0.86, r1: 50, topZ: LEVEL_MOD.getTopZ(st.player.x, st.player.y) });
        this.renderer.emitBurst(st.layerKey, st.player.x, st.player.y, col.main, now + 10, { count: 14, altColor: col.alt, topZ: LEVEL_MOD.getTopZ(st.player.x, st.player.y) });
        this.audio.checkpoint();
        this.showToast('✓ ' + TUTORIAL[index].doneText, 'success', 1900);
      }
      st.offRoute = false;
    },

    advanceTutorial(now) {
      const st = this.state;
      while (st.stepIndex < TUTORIAL.length) {
        const cp = TUTORIAL[st.stepIndex].checkpoint;
        if (st.player.x === cp.x && st.player.y === cp.y) {
          this.completeStep(st.stepIndex, now, false);
          st.stepIndex += 1;
          st.offRoute = false;
        } else {
          break;
        }
      }

      if (LEVEL_MOD.isGoal(st.player.x, st.player.y)) {
        while (st.stepIndex < TUTORIAL.length) {
          this.completeStep(st.stepIndex, now, true);
          st.stepIndex += 1;
        }
        if (!st.finished) {
          st.finished = true;
          st.pendingFinish = true;
          st.exploreAfterFinish = false;
          st.elapsedMs = st.startedAt ? Math.max(0, now - st.startedAt) : 0;
          st.offRoute = false;
          st.phase = 'finishing';
          st.finishAt = now + 420;
          st.visitedBands[LEVEL_MOD.getBandKeyForRow(LEVEL.goal.y)] = true;
        }
      }
    },

    loadBest() {
      try {
        const raw = global.localStorage.getItem(LEVEL.bestKey);
        if (!raw) return null;
        const data = JSON.parse(raw);
        if (!data || typeof data.elapsedMs !== 'number' || !isFinite(data.elapsedMs)) return null;
        if (typeof data.stars !== 'number' || !isFinite(data.stars) || data.stars < 0 || data.stars > 3) return null;
        return {
          elapsedMs: Math.max(0, data.elapsedMs),
          steps: typeof data.steps === 'number' ? data.steps : 0,
          falls: typeof data.falls === 'number' ? data.falls : 0,
          drowns: typeof data.drowns === 'number' ? data.drowns : 0,
          stars: Math.floor(data.stars),
          rewinds: typeof data.rewinds === 'number' ? data.rewinds : 0,
          starCollected: !!data.starCollected
        };
      } catch (err) {
        return null;
      }
    },

    saveBest(record) {
      try {
        global.localStorage.setItem(LEVEL.bestKey, JSON.stringify(record));
      } catch (err) {
        /* file:// 或隐私模式下可能不可用，忽略即可 */
      }
    },

    showCompleteModal(now) {
      const st = this.state;
      if (st.completedShown) return;
      st.completedShown = true;
      st.modal = 'complete';
      st.phase = 'idle';
      st.pendingFinish = false;
      if (this.dom.completeTitle) this.dom.completeTitle.textContent = LEVEL.completeTitle;
      if (this.dom.completeDesc) this.dom.completeDesc.textContent = LEVEL.completeDesc;

      const conditions = {
        goal: st.finished,
        star: st.starCollected,
        clean: !st.hintsUsed
      };
      const stars = (conditions.goal ? 1 : 0) + (conditions.star ? 1 : 0) + (conditions.clean ? 1 : 0);
      const stats = {
        elapsedMs: st.elapsedMs,
        steps: st.steps,
        falls: st.falls,
        drowns: st.drowns || 0,
        stars: stars,
        rewinds: st.rewinds,
        starCollected: st.starCollected,
        hintsUsed: st.hintsUsed
      };
      const prev = this.loadBest();
      const better = !prev ||
        stats.stars > prev.stars ||
        (stats.stars === prev.stars && stats.elapsedMs < prev.elapsedMs) ||
        (stats.stars === prev.stars && stats.elapsedMs === prev.elapsedMs && stats.steps < prev.steps);
      const best = better ? stats : prev;
      st.isNewBest = better;
      st.best = best;
      if (better) this.saveBest(stats);

      let starsHtml = '';
      for (let i = 0; i < 3; i++) {
        starsHtml += '<span class="star' + (i < stars ? ' is-on' : '') + '" style="--star-i:' + i + '">★</span>';
      }
      this.dom.completeStars.innerHTML = starsHtml;
      this.dom.completeStars.setAttribute('aria-label', '通关评价：' + stars + ' 星，共 3 星。到达终点、拿到地图星星、不使用提示三项各 1 星');
      this.dom.finalTime.textContent = formatTime(stats.elapsedMs);
      this.dom.finalSteps.textContent = String(stats.steps);
      const hazardIsDrown = LEVEL.waters.length > 0;
      if (this.dom.finalHazardLabel) this.dom.finalHazardLabel.textContent = hazardIsDrown ? '溺水' : '坠落';
      this.dom.finalFalls.textContent = String(hazardIsDrown ? (st.drowns || 0) : st.falls);
      this.dom.finalRewinds.textContent = String(stats.rewinds);
      const bestStars = '★'.repeat(best.stars) + '☆'.repeat(3 - best.stars);
      const prefix = better ? '<span class="best-new">新纪录！</span>' : '最佳纪录：';
      this.dom.bestLine.innerHTML = prefix + ' <span class="best-stars">' + bestStars + '</span> · 用时 ' +
        formatTime(best.elapsedMs) + ' · 回溯 ' + best.rewinds + ' 步';

      this.syncAll(now);
      this.audio.win();
      const goalBand = LEVEL_MOD.getBandKeyForRow(LEVEL.goal.y);
      this.renderer.emitBurst(goalBand, LEVEL.goal.x, LEVEL.goal.y, [255, 211, 107], now, { count: 30, altColor: [255, 248, 222] });
      this.renderer.emitRing(goalBand, LEVEL.goal.x, LEVEL.goal.y, [255, 224, 150], now, { life: 0.95, alpha: 0.92, r1: 86 });
      this.renderer.emitRing(goalBand, LEVEL.goal.x, LEVEL.goal.y, [125, 234, 226], now + 110, { life: 0.85, alpha: 0.65, r1: 68 });

      this.openOverlay(this.dom.completeModal);
      const self = this;
      global.setTimeout(function () {
        if (self.state.modal === 'complete') {
          try { self.dom.playAgainBtn.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        }
      }, 60);
    },

    playAgain() {
      this.closeOverlaysImmediate();
      this.resetLevel();
    },

    stayAtGoal() {
      if (this.state.modal !== 'complete') return;
      this.closeOverlay(this.dom.completeModal);
      this.state.modal = null;
      this.state.exploreAfterFinish = true;
      this.state.phase = 'idle';
      this.focusViewport();
      this.showToast('已留在本关终点 · 本局已结算，可四处探索，按 R 重新挑战三星', 'info', 2800);
    },

    focusViewport() {
      try { this.viewport.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    },

    resetLevel(opts) {
      const o = opts || {};
      this.state = mkState();
      if (this.canvas) this.canvas.style.cursor = '';
      this.lastTimerText = '';
      this.renderer.reset();
      this.closeOverlaysImmediate();
      this.updateGuide();
      this.syncAll(performance.now());
      if (o.toastText) {
        this.showToast(o.toastText, 'info', 2200);
      } else if (!o.silent) {
        this.showToast(LEVEL.resetToast, 'info', 2200);
      }
      if (!o.silent) this.focusViewport();
    },

    /* ------------------------------------------------------------------ */
    /* 弹窗与音效                                                          */
    /* ------------------------------------------------------------------ */

    openOverlay(el) {
      const seq = (this._overlaySeq = (this._overlaySeq || 0) + 1);
      el.dataset.openSeq = String(seq);
      el.hidden = false;
      global.requestAnimationFrame(function () {
        if (!el.hidden && el.dataset.openSeq === String(seq)) el.classList.add('is-open');
      });
    },

    closeOverlay(el) {
      el.dataset.openSeq = 'closed';
      el.classList.remove('is-open');
      const self = this;
      if (this._closeTimers == null) this._closeTimers = new WeakMap();
      const oldTimer = this._closeTimers.get(el);
      if (oldTimer) global.clearTimeout(oldTimer);
      const timer = global.setTimeout(function () {
        if (!el.classList.contains('is-open')) el.hidden = true;
      }, 200);
      this._closeTimers.set(el, timer);
    },

    closeOverlaysImmediate() {
      for (const el of [this.dom.completeModal, this.dom.helpModal, this.dom.bowTutorialModal]) {
        if (!el) continue;
        if (this._closeTimers && this._closeTimers.has(el)) {
          global.clearTimeout(this._closeTimers.get(el));
          this._closeTimers.delete(el);
        }
        el.dataset.openSeq = 'closed';
        el.classList.remove('is-open');
        el.hidden = true;
      }
    },

    openHelp() {
      if (this.state.modal || this.state.phase !== 'idle') return;
      if (this.state.finished && !this.state.exploreAfterFinish) return;
      this.endAim();
      this.state.modal = 'help';
      this.audio.click();
      this.openOverlay(this.dom.helpModal);
      const self = this;
      global.setTimeout(function () {
        if (self.state.modal === 'help') {
          try { self.dom.helpCloseBtn.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        }
      }, 60);
    },

    closeHelp() {
      if (this.state.modal !== 'help') return;
      this.state.modal = null;
      this.closeOverlay(this.dom.helpModal);
      this.focusViewport();
    },

    closeHelpImmediate() {
      this.state.modal = null;
      if (this.dom.helpModal) {
        if (this._closeTimers && this._closeTimers.has(this.dom.helpModal)) {
          global.clearTimeout(this._closeTimers.get(this.dom.helpModal));
          this._closeTimers.delete(this.dom.helpModal);
        }
        this.dom.helpModal.dataset.openSeq = 'closed';
        this.dom.helpModal.classList.remove('is-open');
        this.dom.helpModal.hidden = true;
      }
    },

    syncSoundButton() {
      const on = this.audio.enabled;
      this.dom.soundBtn.classList.toggle('is-muted', !on);
      this.dom.soundBtn.setAttribute('aria-pressed', String(on));
      this.dom.soundBtn.setAttribute('aria-label', on ? '关闭音效（M）' : '开启音效（M）');
      this.dom.soundBtn.title = on ? '音效开启（M）' : '音效关闭（M）';
    },

    toggleSound() {
      const on = this.audio.toggle();
      this.syncSoundButton();
      this.showToast(on ? '音效已开启' : '音效已关闭', 'info', 1200);
      if (on) this.audio.click();
    },

    toggleHints() {
      const st = this.state;
      if (st.modal || st.phase !== 'idle' || st.finished) return;
      st.hintsEnabled = !st.hintsEnabled;
      if (st.hintsEnabled) st.hintsUsed = true;
      this.updateGuide();
      this.syncAll(performance.now());
      this.showToast(
        st.hintsEnabled ? '提示已打开 · 本局不再获得“不使用提示”星' : '提示已关闭 · 仍可继续探索',
        'info',
        2200
      );
    },

    /* ------------------------------------------------------------------ */
    /* 主循环                                                              */
    /* ------------------------------------------------------------------ */

    updateAnimations(now) {
      const st = this.state;

      if (st.phase === 'bump' && st.player.bump && now >= st.player.bump.start + st.player.bump.dur) {
        this.startBumpFinish();
      }

      if (st.phase === 'moving' && st.player.anim && now >= st.player.anim.start + st.player.anim.dur) {
        this.finishMove(now);
      }

      if (st.phase === 'shooting' && st.shot && now >= st.shot.start + st.shot.dur) {
        this.resolveShot(now);
      }

      if (st.phase === 'falling' && st.fall && now >= st.fall.start + st.fall.dur) {
        this.respawnAfterFall(now);
      }

      if (st.phase === 'drowning' && st.drown && now >= st.drown.start + st.drown.dur) {
        this.respawnAfterDrown(now);
      }

      if (st.phase === 'finishing' && st.finished && st.pendingFinish && now >= st.finishAt) {
        st.pendingFinish = false;
        this.syncAll(now);
        this.showCompleteModal(now);
      }
    },

    loop(now) {
      this.lastNow = now;
      this.updateAnimations(now);
      this.updateTimer(now);
      this.expireToast(now);
      const hadInspect = !!this.renderer.inspect;
      this.renderer.render(this.state, now);
      if (hadInspect) this.drawMiniMap();
      this._raf = global.requestAnimationFrame(this._loop);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { Game.init(); });
  } else {
    Game.init();
  }
})(window);
