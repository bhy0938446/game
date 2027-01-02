/*
 * 层渊回廊 · 三行梯田式 2.5D 方块迷宫渲染器（v0.8.1）
 *
 * 核心模型：
 *   - 每个关卡是一张独立网格地形（第一关 8 × 9，第二～四关 12 × 11），
 *     自上而下分成上/中/下三段梯田，不是三个楼层；场景原点会按当前关卡尺寸重新居中。
 *   - 地板顶面高度：上行 +2 格、中行 +1 格、下行 0 格；每段地板是一层 1 格厚的方块。
 *   - 所有墙体与地板都是平滑石质方块（参考 MC 平滑石头，无砖缝 / 木纹 / 苔藓）；
 *     地面与墙面共用同一纹理生成器与同段色系，仅把地面略压暗以保持地面 / 墙面层次。
 *     楼梯仍是 0.5 格高的木半砖台阶，木箱保留橡木纹理以作机关识别。
 *   - 相邻可站立表面的高差 ≤ 0.5 格才能上下；1 格高的墙和台沿都不可直接翻越/跳下。
 *   - 下行（第三行）地板悬在虚空之上，空格直接透出星海；角色踩空后坠入深渊。
 *   - 当前层没有“幽灵楼层”；所有方块都是实体。投影与角色重叠的前排墙体/台阶会自动变半透明。
 *   - 每关各有一颗可拾取的地图星星；拾取或本局结算后不再绘制。
 *   - 第二关机关：木箱是深度排序的实体方块；压力板画在地板上；关闭的门是实体门，
 *     压力板被玩家或木箱压住时门打开，通行状态与绘制同步。
 *   - 第三关锁钥：多块压力板与闸门按各自状态绘制；彩色钥匙浮在对应格子，彩色锁门
 *     按色板显示挂锁，匙门解锁后绘制同色发光门框，未拾取钥匙与已取走钥匙分开渲染。
 *
 * 投影：v0.9 起保留轴测斜视，但把水平偏转从 45° 降到 16°：X 轴向右略下（约 11°），
 *   Y 轴向下略左（左偏约 23°），Z 仍竖直向上；既保留两个立体侧面，又更接近屏幕上下左右。
 *   按地面屏幕深度 groundDepth(gx,gy) + DEPTH_Z*z 从远到近排序绘制。
 * v0.7 去字幕：场景内不再绘制任何文字胶囊，木箱 / 压力板 / 闸门 / 钥匙 / 锁门 / 星星 /
 *   起点 / 终点 / 台阶只靠造型、材质、颜色、徽记与动效表达；机关与配方说明留在 UI 面板。
 * v0.7 门与交互：压力闸门使用蓝钢底板 + 圆形压力表 + 金色活塞箭头，彩色锁门使用宝石菱形封印
 *   + 挂锁；鼠标左键点击任意闸门 / 锁门时，高亮其压力板或同色钥匙，并以流动虚线连接。
 * v0.8 第四关：地块元素之外增加按体积绘制的水体（1 格与台阶上的 0.5 格）、可站立火炬、
 *   右键瞄准轨迹（最多 3 格）与飞行中的箭；水面随蒸发量下降，全部干涸后不再绘制。
 *   玩家落水时沉入水面并淡出；场景仍然不绘制任何文字标签。
 * v0.8.1：瞄准轨迹按指针选择 1～3 格落点；非瞄准状态左键点击墙 / 门 / 钥匙 / 木箱 /
 *   压力板 / 水 / 火炬显示具体说明。命中检测使用与绘制一致的棱柱 / 水面 / 悬浮图标投影。
 */
(function (global) {
  'use strict';

  const LEVEL_MOD = global.MazeLevel;
  const LEVEL = LEVEL_MOD.LEVEL;
  const DIRS = LEVEL_MOD.DIRS;
  const CH = global.MazeCharacter;

  /* ---------------- 场景与投影常量 ---------------- */

  const SCENE_W = 830;
  const SCENE_H = 710;
  const V = 28;              // 一格方块的高度（px）
  const HALF_V = V * 0.5;    // 半格台阶高度
  const SS = 2;              // 方块精灵超采样倍率
  /*
   * v0.9 斜视角度：保留立体侧面，但把 45° 偏转降到 16°。
   * X 轴 = 向右略下（约 11°），Y 轴 = 向下略左（左偏约 23°），比旧版 45° 更接近屏幕上下左右。
   * 两轴张成的平行四边形就是每格顶面；Z 仍竖直向上挤出 V 像素。
   */
  const TILE_SIZE = 52;
  const CAMERA_YAW_DEG = 16;
  const CAMERA_YAW = (CAMERA_YAW_DEG * Math.PI) / 180;
  const CAMERA_TILT = 0.68;
  const AX = { x: TILE_SIZE * Math.cos(CAMERA_YAW), y: TILE_SIZE * CAMERA_TILT * Math.sin(CAMERA_YAW) };
  const AY = { x: -TILE_SIZE * Math.sin(CAMERA_YAW), y: TILE_SIZE * CAMERA_TILT * Math.cos(CAMERA_YAW) };
  const TOP_W = AX.x - AY.x; // 单格顶面屏幕总宽
  const TOP_H = AX.y + AY.y; // 单格顶面屏幕总高
  const W = TOP_W / 2;       // 兼容旧代码的半宽（环形 / 波纹按仿射圆绘制）
  const H = TOP_H / 2;       // 兼容旧代码的半高
  const DEPTH_Z = TOP_H / V; // 视线深度系数
  const TAU = Math.PI * 2;

  function originFor(cols, rows) {
    const maxWallZ = 3;
    const xMin = rows * AY.x;
    const xMax = cols * AX.x;
    const contentH = maxWallZ * V + cols * AX.y + rows * AY.y + V;
    return {
      x: SCENE_W / 2 - (xMin + xMax) / 2,
      y: (SCENE_H - contentH) / 2 + maxWallZ * V
    };
  }
  const BASE_ORIGIN = originFor(12, 11);
  const ORIGIN_X = BASE_ORIGIN.x;
  const ORIGIN_Y = BASE_ORIGIN.y;
  let levelOriginX = ORIGIN_X;
  let levelOriginY = ORIGIN_Y;

  /* 每关按自身行列数与内容包围盒重新居中。 */
  function updateLevelOrigin() {
    const cols = LEVEL.cols || 12;
    const rows = LEVEL.rows || 11;
    const o = originFor(cols, rows);
    levelOriginX = o.x;
    levelOriginY = o.y;
  }

  /* 墙体与地板的平滑石质色板（地面略压暗）、台阶 / 木箱的橡木色板 */
  const SMOOTH_STONE_WALLS = {
    top: {
      base: [124, 138, 149], light: [174, 187, 196], dark: [94, 109, 121], mortar: [77, 92, 105]
    },
    middle: {
      base: [137, 138, 130], light: [181, 182, 172], dark: [106, 108, 102], mortar: [89, 91, 86]
    },
    bottom: {
      base: [121, 135, 133], light: [164, 178, 174], dark: [94, 108, 107], mortar: [78, 92, 92]
    }
  };
  const SMOOTH_STONE_FLOORS = {
    top: {
      base: [111, 126, 140], light: [157, 171, 184], dark: [82, 97, 112], mortar: [64, 79, 94]
    },
    middle: {
      base: [124, 126, 119], light: [168, 170, 162], dark: [95, 98, 92], mortar: [78, 81, 76]
    },
    bottom: {
      base: [109, 124, 122], light: [151, 166, 162], dark: [82, 96, 95], mortar: [65, 79, 79]
    }
  };
  const WOOD_STAIR = {
    base: [201, 162, 103], light: [245, 215, 157], dark: [141, 104, 59],
    mortar: [100, 70, 39], accent: [255, 236, 190], accentChance: 0.28, mossChance: 0
  };
  const CRATE_WOOD = {
    base: [158, 107, 55], light: [225, 177, 105], dark: [97, 61, 28],
    mortar: [66, 41, 20], accent: [255, 220, 146], accentChance: 0.1, mossChance: 0
  };
  const DOOR_STEEL = {
    base: [50, 80, 100], light: [105, 148, 168], dark: [28, 48, 65],
    mortar: [15, 29, 43], accent: [134, 246, 234], accentChance: 0, mossChance: 0
  };

  const THEMES = {
    top: {
      accentRgb: [112, 228, 238], rimRgb: [200, 248, 250],
      floor: SMOOTH_STONE_FLOORS.top,
      wall: SMOOTH_STONE_WALLS.top,
      stair: WOOD_STAIR,
      dust: [177, 226, 236]
    },
    middle: {
      accentRgb: [247, 204, 116], rimRgb: [255, 236, 192],
      floor: SMOOTH_STONE_FLOORS.middle,
      wall: SMOOTH_STONE_WALLS.middle,
      stair: WOOD_STAIR,
      dust: [239, 212, 162]
    },
    bottom: {
      accentRgb: [255, 214, 120], rimRgb: [255, 239, 197],
      floor: SMOOTH_STONE_FLOORS.bottom,
      wall: SMOOTH_STONE_WALLS.bottom,
      stair: WOOD_STAIR,
      dust: [167, 235, 200]
    }
  };

  /* ================================================================== */
  /* 基础工具                                                            */
  /* ================================================================== */

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function clamp01(v) { return clamp(v, 0, 1); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  function smoothstep(a, b, x) {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  }
  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function easeInQuad(t) { return t * t; }
  function easeOutQuad(t) { return 1 - (1 - t) * (1 - t); }

  function rgb(arr, a) {
    if (a == null) return 'rgb(' + Math.round(arr[0]) + ',' + Math.round(arr[1]) + ',' + Math.round(arr[2]) + ')';
    return 'rgba(' + Math.round(arr[0]) + ',' + Math.round(arr[1]) + ',' + Math.round(arr[2]) + ',' + a + ')';
  }
  function mixRgb(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function lighten(arr, amt) { return [clamp(arr[0] + amt, 0, 255), clamp(arr[1] + amt, 0, 255), clamp(arr[2] + amt, 0, 255)]; }
  function darken(arr, amt) { return [clamp(arr[0] - amt, 0, 255), clamp(arr[1] - amt, 0, 255), clamp(arr[2] - amt, 0, 255)]; }

  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h.split('').map(function (c) { return c + c; }).join('') : h;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  }
  function rr(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  /* 把 0.5 / 0.666… / 0.1666… 这类水位写成 1/2、2/3、1/6，便于界面说明。 */
  function niceAmount(value) {
    const v = Number(value) || 0;
    if (v <= 1e-6) return '0';
    if (Math.abs(v - Math.round(v)) < 1e-4) return String(Math.round(v));
    for (let den = 2; den <= 12; den++) {
      const num = Math.round(v * den);
      if (num > 0 && Math.abs(v - num / den) < 1e-4) {
        return num + '/' + den;
      }
    }
    return String(Math.round(v * 1000) / 1000);
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function starPath(ctx, cx, cy, outer, inner, points, rotation) {
    const n = points || 4;
    const rot = rotation == null ? -Math.PI / 2 : rotation;
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = rot + (i * Math.PI) / n;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  /*
   * 等距顶点投影：gx、gy 为网格顶点坐标，gz 为高度（方块单位）。
   * 角色/格子中心的格坐标为 (x+0.5, y+0.5)。
   */
  function iso(gx, gy, gz) {
    return {
      x: levelOriginX + gx * AX.x + gy * AY.x,
      y: levelOriginY + gx * AX.y + gy * AY.y - gz * V
    };
  }

  /* 地面上的远近深度：按屏幕向下的分量排序，保证偏转 16° 后前后遮挡仍然正确。 */
  function groundDepth(gx, gy) {
    return gx * AX.y + gy * AY.y;
  }

  function polyPath(ctx, pts) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(pts[i].x, pts[i].y); else ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
  }

  function rectsIntersect(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function ellipseGlow(ctx, cx, cy, rx, ry, colorArr, alpha) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.03, 0, 0, rx);
    g.addColorStop(0, rgb(colorArr, alpha));
    g.addColorStop(0.5, rgb(colorArr, alpha * 0.4));
    g.addColorStop(1, rgb(colorArr, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /* ================================================================== */
  /* 像素纹理与方块精灵                                                  */
  /* ================================================================== */

  function makeStoneTexture(spec, seed, kind) {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const g = c.getContext('2d');
    const rng = mulberry32(seed);
    const img = g.createImageData(16, 16);
    const data = img.data;

    function put(x, y, arr) {
      const i = (y * 16 + x) * 4;
      data[i] = clamp(Math.round(arr[0]), 0, 255);
      data[i + 1] = clamp(Math.round(arr[1]), 0, 255);
      data[i + 2] = clamp(Math.round(arr[2]), 0, 255);
      data[i + 3] = 255;
    }
    function get(x, y) {
      const i = (y * 16 + x) * 4;
      return [data[i], data[i + 1], data[i + 2]];
    }
    function blend(x, y, colorArr, t) {
      if (x < 0 || y < 0 || x > 15 || y > 15) return;
      put(x, y, mixRgb(get(x, y), colorArr, t));
    }

    const tints = [];
    for (let i = 0; i < 8; i++) tints.push((rng() - 0.5) * 14);
    const base = spec.base;
    const mortar = spec.mortar;
    const brickTint = [];
    for (let i = 0; i < 8; i++) brickTint.push((rng() - 0.5) * 9);

    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const row = y < 8 ? 0 : 1;
        const joint = row === 0 ? (x === 0 || x === 8) : (x === 4 || x === 12);
        const isMortar = y === 0 || y === 8 || joint;
        if (isMortar) {
          const n = (rng() - 0.5) * 7;
          put(x, y, [mortar[0] + n, mortar[1] + n, mortar[2] + n]);
        } else {
          const shifted = row === 0 ? x : (x - 4 + 16) % 16;
          const bid = row * 4 + Math.floor(shifted / 8);
          let v = tints[bid] + brickTint[bid] + (rng() - 0.5) * 11;
          const ly = y % 8;
          if (ly === 1) v += 9;
          if (ly === 7) v -= 8;
          if (kind === 'side') v -= 5 + (y / 15) * 5;
          put(x, y, [base[0] + v, base[1] + v, base[2] + v + 2]);
        }
      }
    }

    for (let row = 0; row < 2; row++) {
      const y0 = row * 8 + 1;
      for (let x = 1; x < 15; x++) {
        if (row === 0 && x === 8) continue;
        if (row === 1 && (x === 4 || x === 12)) continue;
        if (x % 5 === 1) blend(x, y0, spec.light, 0.34);
        if (x % 7 === 3) blend(x, y0 + 6, spec.dark, 0.3);
      }
    }

    const crackCount = rng() < 0.72 ? (rng() < 0.3 ? 2 : 1) : 0;
    for (let ci = 0; ci < crackCount; ci++) {
      let cx = 2 + Math.floor(rng() * 12);
      let cy = 2 + Math.floor(rng() * 12);
      const steps = 3 + Math.floor(rng() * 3);
      for (let si = 0; si < steps; si++) {
        blend(cx, cy, spec.dark, 0.58);
        const dir = Math.floor(rng() * 4);
        if (dir === 0) cx++; else if (dir === 1) cy++; else if (dir === 2) cx--; else cy--;
        cx = clamp(cx, 1, 14);
        cy = clamp(cy, 1, 14);
      }
    }

    if (rng() < (spec.mossChance || 0)) {
      const clusters = 1 + Math.floor(rng() * 2);
      for (let ci = 0; ci < clusters; ci++) {
        const sx = Math.floor(rng() * 11);
        const sy = 3 + Math.floor(rng() * 11);
        const len = 2 + Math.floor(rng() * 4);
        for (let j = 0; j < len; j++) {
          blend(sx + j, sy, spec.moss, 0.86 - j * 0.06);
          if (rng() < 0.42) blend(sx + j, sy - 1, spec.moss, 0.55);
          if (rng() < 0.22) blend(sx + j, sy + 1, spec.moss, 0.46);
        }
      }
    }

    if (rng() < (spec.accentChance || 0)) {
      const count = 1 + Math.floor(rng() * 3);
      for (let i = 0; i < count; i++) {
        const ax = 2 + Math.floor(rng() * 12);
        const ay = 2 + Math.floor(rng() * 12);
        blend(ax, ay, spec.accent, 0.9);
        if (rng() < 0.36) blend(ax + 1, ay, spec.accent, 0.55);
      }
    }

    g.putImageData(img, 0, 0);
    return c;
  }

  /*
   * 平滑石质墙体：参考 MC 平滑石头的“近乎纯色、细分颗粒”观感。
   * 不画砖缝、木板缝、裂纹、苔藓或木节；只用低对比度块状明暗、稀疏颗粒与很轻的倒角，
   * 让墙体安静地退到背景里，把视觉重点留给机关、门和角色。
   */
  function makeSmoothStoneTexture(spec, seed, kind) {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const g = c.getContext('2d');
    const rng = mulberry32(seed);
    const img = g.createImageData(16, 16);
    const data = img.data;
    const base = spec.base;

    function put(x, y, v) {
      const i = (y * 16 + x) * 4;
      data[i] = clamp(Math.round(base[0] + v), 0, 255);
      data[i + 1] = clamp(Math.round(base[1] + v * 0.97), 0, 255);
      data[i + 2] = clamp(Math.round(base[2] + v * 0.95), 0, 255);
      data[i + 3] = 255;
    }

    /* 4×4 的低频明暗块：形成“打磨过的一整块石头”的大面，而不是重复花纹。 */
    const patches = [];
    for (let i = 0; i < 16; i++) patches.push((rng() - 0.5) * 7.5);

    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const patch = patches[(y >> 2) * 4 + (x >> 2)];
        let v = patch + (rng() - 0.5) * 2.8;
        const grain = rng();
        if (grain < 0.045) v -= 5 + rng() * 4;
        else if (grain > 0.96) v += 4.5 + rng() * 3.5;

        if (kind === 'top') {
          v += 2.2;
          if (x === 1 || y === 1) v += 5.2;
          else if (x === 14 || y === 14) v -= 4.4;
        } else {
          v -= 3.4 + (y / 15) * 4.2;
          if (x === 1) v += 3.0;
          else if (x === 14) v -= 3.8;
        }
        put(x, y, v);
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  /* 橡木木板：4 行错缝木板 + 木纹条纹 + 木节（保留给台阶与木箱） */
  function makePlankTexture(spec, seed, kind) {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const g = c.getContext('2d');
    const rng = mulberry32(seed);
    const img = g.createImageData(16, 16);
    const data = img.data;

    function put(x, y, arr) {
      const i = (y * 16 + x) * 4;
      data[i] = clamp(Math.round(arr[0]), 0, 255);
      data[i + 1] = clamp(Math.round(arr[1]), 0, 255);
      data[i + 2] = clamp(Math.round(arr[2]), 0, 255);
      data[i + 3] = 255;
    }
    function get(x, y) {
      const i = (y * 16 + x) * 4;
      return [data[i], data[i + 1], data[i + 2]];
    }
    function blend(x, y, colorArr, t) {
      if (x < 0 || y < 0 || x > 15 || y > 15) return;
      put(x, y, mixRgb(get(x, y), colorArr, t));
    }

    const joints = [[0, 8], [4, 12], [0, 8], [4, 12]];
    const plankTints = [];
    for (let i = 0; i < 16; i++) plankTints.push((rng() - 0.5) * 12);
    const base = spec.base;
    const mortar = spec.mortar;

    for (let y = 0; y < 16; y++) {
      const rowBand = Math.floor(y / 4);
      for (let x = 0; x < 16; x++) {
        const seam = (y % 4 === 0) || x === joints[rowBand][0] || x === joints[rowBand][1];
        if (seam) {
          const n = (rng() - 0.5) * 5;
          put(x, y, [mortar[0] + n, mortar[1] + n, mortar[2] + n]);
        } else {
          const shifted = (x - (rowBand % 2 === 0 ? 0 : 4) + 16) % 16;
          const plankId = rowBand * 4 + Math.floor(shifted / 8);
          let v = plankTints[plankId] + (rng() - 0.5) * 10;
          const ly = y % 4;
          if (ly === 1) v += 8;
          if (ly === 3) v -= 6;
          if (kind === 'side') v -= 3 + (y / 15) * 4;
          else v += 2;
          put(x, y, [base[0] + v, base[1] + v * 0.92, base[2] + v * 0.8]);
        }
      }
    }

    /* 木纹条纹 */
    const grainCount = 5 + Math.floor(rng() * 5);
    for (let i = 0; i < grainCount; i++) {
      const gx = 1 + Math.floor(rng() * 12);
      const gy = 1 + Math.floor(rng() * 14);
      const len = 1 + Math.floor(rng() * 3);
      const light = rng() < 0.55;
      const col = light ? spec.light : spec.dark;
      for (let j = 0; j < len; j++) {
        if (gy % 4 === 0) continue;
        blend(gx + j, gy, col, light ? 0.36 : 0.28);
      }
    }

    /* 木节 */
    if (rng() < 0.38) {
      const kx = 3 + Math.floor(rng() * 9);
      const ky = 2 + Math.floor(rng() * 12);
      if (ky % 4 !== 0) {
        blend(kx, ky, spec.dark, 0.62);
        blend(kx + 1, ky, spec.dark, 0.5);
        blend(kx, ky + 1, spec.dark, 0.46);
        blend(kx + 1, ky + 1, spec.light, 0.34);
      }
    }

    if (rng() < (spec.accentChance || 0)) {
      const count = 1 + Math.floor(rng() * 2);
      for (let i = 0; i < count; i++) {
        const ax = 2 + Math.floor(rng() * 12);
        const ay = 2 + Math.floor(rng() * 12);
        if (ay % 4 === 0) continue;
        blend(ax, ay, spec.accent, 0.82);
      }
    }

    g.putImageData(img, 0, 0);
    return c;
  }

  /* 木箱：在木板纹理上压出深色包边、金属带与铆钉，和平滑石墙区分开 */
  function makeCrateTexture(seed, kind) {
    const c = makePlankTexture(CRATE_WOOD, seed, kind);
    const g = c.getContext('2d');
    g.save();
    if (kind === 'top') {
      g.strokeStyle = 'rgba(45, 27, 12, 0.88)';
      g.lineWidth = 2;
      g.strokeRect(1, 1, 14, 14);
      g.strokeStyle = 'rgba(255, 226, 168, 0.45)';
      g.lineWidth = 1;
      g.strokeRect(3.5, 3.5, 9, 9);
      g.fillStyle = 'rgba(79, 49, 22, 0.92)';
      [[4, 4], [11, 4], [4, 11], [11, 11]].forEach(function (pt) {
        g.beginPath();
        g.arc(pt[0], pt[1], 1.15, 0, Math.PI * 2);
        g.fill();
      });
    } else {
      g.fillStyle = 'rgba(43, 26, 12, 0.78)';
      g.fillRect(0, 0, 16, 1.4);
      g.fillRect(0, 14.6, 16, 1.4);
      g.fillRect(0, 7.1, 16, 1.8);
      g.strokeStyle = 'rgba(46, 27, 12, 0.56)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(1, 1); g.lineTo(15, 15);
      g.moveTo(15, 1); g.lineTo(1, 15);
      g.stroke();
      g.fillStyle = 'rgba(255, 224, 160, 0.6)';
      [[2, 2], [13, 2], [2, 13], [13, 13]].forEach(function (pt) {
        g.fillRect(pt[0] - 1, pt[1] - 1, 2, 2);
      });
    }
    g.restore();
    return c;
  }

  /*
   * 压力板触发的闸门：蓝钢底板 + 黄铜铆钉 + 圆形压力表。
   * 顶面与侧面都以“同心压力表”为核心徽记，侧面左右各有一个向内顶住表盘的金色活塞箭头；
   * 与平滑石墙、木箱和紫色锁门都能一眼区分。
   */
  function makeDoorTexture(seed, kind) {
    const c = makeSmoothStoneTexture(DOOR_STEEL, seed, kind);
    const g = c.getContext('2d');
    g.save();
    g.imageSmoothingEnabled = false;
    const ink = 'rgba(7,21,35,.95)';
    const brass = 'rgba(241,196,98,.98)';
    const brassDark = 'rgba(82,53,17,.9)';
    const studs = [[3.1, 3.1], [12.9, 3.1], [3.1, 12.9], [12.9, 12.9]];

    const drawGauge = function (cx, cy, radius) {
      g.fillStyle = 'rgba(7,22,35,.98)';
      g.beginPath();
      g.arc(cx, cy, radius + 0.8, 0, TAU);
      g.fill();
      g.strokeStyle = 'rgba(126,238,226,.96)';
      g.lineWidth = 1.25;
      g.beginPath();
      g.arc(cx, cy, radius, 0, TAU);
      g.stroke();
      g.strokeStyle = 'rgba(209,252,246,.9)';
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(cx, cy - radius - 0.55); g.lineTo(cx, cy - radius + 1.15);
      g.moveTo(cx, cy + radius + 0.55); g.lineTo(cx, cy + radius - 1.15);
      g.moveTo(cx - radius - 0.55, cy); g.lineTo(cx - radius + 1.15, cy);
      g.moveTo(cx + radius + 0.55, cy); g.lineTo(cx + radius - 1.15, cy);
      g.stroke();
      g.strokeStyle = 'rgba(154,248,235,.98)';
      g.lineWidth = 1.3;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + radius * 0.62, cy - radius * 0.58);
      g.stroke();
      g.fillStyle = 'rgba(246,203,108,.98)';
      g.beginPath();
      g.arc(cx, cy, Math.max(0.9, radius * 0.28), 0, TAU);
      g.fill();
    };

    if (kind === 'top') {
      g.strokeStyle = ink;
      g.lineWidth = 1.4;
      g.strokeRect(0.8, 0.8, 14.4, 14.4);
      g.strokeStyle = 'rgba(148,214,226,.34)';
      g.lineWidth = 0.7;
      g.strokeRect(2, 2, 12, 12);
      for (const pt of studs) {
        g.fillStyle = brassDark;
        g.beginPath(); g.arc(pt[0], pt[1], 1.15, 0, TAU); g.fill();
        g.fillStyle = brass;
        g.beginPath(); g.arc(pt[0], pt[1], 0.72, 0, TAU); g.fill();
      }
      drawGauge(8, 8, 3.75);
    } else {
      g.fillStyle = ink;
      g.fillRect(0, 0, 16, 1.6);
      g.fillRect(0, 14.4, 16, 1.6);
      g.fillRect(0, 1.6, 1.4, 12.8);
      g.fillRect(14.6, 1.6, 1.4, 12.8);
      g.strokeStyle = 'rgba(130,185,198,.42)';
      g.lineWidth = 0.65;
      g.strokeRect(2.3, 2.5, 11.4, 11);
      for (const pt of studs) {
        g.fillStyle = brassDark;
        g.beginPath(); g.arc(pt[0], pt[1], 1.05, 0, TAU); g.fill();
        g.fillStyle = brass;
        g.beginPath(); g.arc(pt[0], pt[1], 0.64, 0, TAU); g.fill();
      }
      /* 左右对向活塞箭头：暗示“踩住压力板，把闸门顶开”。 */
      g.strokeStyle = brass;
      g.lineWidth = 1.55;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(2.5, 6.2); g.lineTo(3.8, 8); g.lineTo(2.5, 9.8);
      g.moveTo(13.5, 6.2); g.lineTo(12.2, 8); g.lineTo(13.5, 9.8);
      g.stroke();
      drawGauge(8, 8.1, 3.5);
    }
    g.restore();
    return c;
  }

  /*
   * 彩色锁门：与同色钥匙共用色板。整体是“宝石菱形封印 + 挂锁”：
   * 顶面为嵌套菱形与锁孔，侧面为深色菱形底板上的拱形锁梁 / 实心锁体 / 钥匙孔。
   */
  function makeLockTexture(palette, seed, kind) {
    const spec = {
      base: palette.base, light: palette.light, dark: palette.dark, mortar: palette.mortar,
      accent: palette.light, accentChance: 0, mossChance: 0
    };
    const c = makeSmoothStoneTexture(spec, seed, kind);
    const g = c.getContext('2d');
    g.save();
    g.imageSmoothingEnabled = false;
    const ink = 'rgba(17,8,30,.95)';
    const shade = 'rgba(20,10,36,.84)';
    const light = rgb(palette.light, 0.98);
    const mid = rgb(palette.rgb, 0.95);
    const diamond = function (cx, cy, radius, fill, stroke, lineWidth) {
      g.beginPath();
      g.moveTo(cx, cy - radius);
      g.lineTo(cx + radius, cy);
      g.lineTo(cx, cy + radius);
      g.lineTo(cx - radius, cy);
      g.closePath();
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = lineWidth; g.stroke(); }
    };

    if (kind === 'top') {
      g.strokeStyle = ink;
      g.lineWidth = 1.4;
      g.strokeRect(0.8, 0.8, 14.4, 14.4);
      for (const pt of [[3, 3], [13, 3], [3, 13], [13, 13]]) {
        diamond(pt[0], pt[1], 0.9, mid, null, 0);
      }
      diamond(8, 8, 6.1, shade, light, 1.2);
      diamond(8, 8, 3.55, rgb(palette.light, 0.93), ink, 0.8);
      g.fillStyle = ink;
      g.beginPath();
      g.arc(8, 7.55, 1.15, 0, TAU);
      g.fill();
      g.fillRect(7.42, 7.75, 1.16, 2.3);
      g.strokeStyle = 'rgba(255,255,255,.55)';
      g.lineWidth = 0.65;
      g.beginPath();
      g.moveTo(6.15, 6.7); g.lineTo(7.35, 5.5);
      g.stroke();
    } else {
      g.fillStyle = ink;
      g.fillRect(0, 0, 16, 1.6);
      g.fillRect(0, 14.4, 16, 1.6);
      g.fillRect(0, 1.6, 1.3, 12.8);
      g.fillRect(14.7, 1.6, 1.3, 12.8);
      diamond(8, 8.1, 6.15, shade, mid, 1.0);
      for (const pt of [[2.95, 8.1], [13.05, 8.1]]) {
        diamond(pt[0], pt[1], 1.05, shade, light, 0.8);
      }
      /* 先描深色外边，再画亮色锁梁，保证在紫色菱形底板上仍然清楚。 */
      const drawShackle = function (width, color) {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(5.7, 7.45);
        g.lineTo(5.7, 6.65);
        g.arc(8, 6.65, 2.3, Math.PI, 0);
        g.lineTo(10.3, 7.45);
        g.stroke();
      };
      drawShackle(2.8, ink);
      drawShackle(1.55, light);
      rr(g, 4.7, 7.0, 6.6, 6.0, 1.3);
      g.fillStyle = light;
      g.fill();
      g.strokeStyle = ink;
      g.lineWidth = 0.9;
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,.36)';
      g.fillRect(5.5, 7.5, 5.0, 0.65);
      g.fillStyle = ink;
      g.beginPath();
      g.arc(8, 9.55, 1.15, 0, TAU);
      g.fill();
      g.fillRect(7.52, 9.7, 0.96, 2.3);
    }
    g.restore();
    return c;
  }

  function drawTextureOnFace(g, pts, tex, a, b, c, d, e, f, shade) {
    g.save();
    polyPath(g, pts);
    g.clip();
    g.transform(a, b, c, d, e, f);
    g.imageSmoothingEnabled = false;
    g.drawImage(tex, 0, 0);
    g.restore();
    if (shade) {
      g.save();
      polyPath(g, pts);
      g.fillStyle = shade;
      g.fill();
      g.restore();
    }
  }

  /* 生成任意高度（整格 V 或半格 HALF_V）的斜视方块精灵；顶面由 AX / AY 两个基向量张成。 */
  function makeBoxSprite(topTex, sideTex, height) {
    const sw = TOP_W;
    const sh = TOP_H + height;
    const c = document.createElement('canvas');
    c.width = Math.round(sw * SS);
    c.height = Math.round(sh * SS);
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.scale(SS, SS);

    const A = { x: -AY.x, y: 0 };
    const B = { x: -AY.x + AX.x, y: AX.y };
    const C = { x: AX.x, y: TOP_H };
    const D = { x: 0, y: AY.y };
    const B0 = { x: B.x, y: B.y + height };
    const C0 = { x: C.x, y: C.y + height };
    const D0 = { x: D.x, y: D.y + height };

    /* 两个可见侧面（y+1 边与 x+1 边）和顶面，全部复用同一套仿射基向量。 */
    drawTextureOnFace(g, [D, C, C0, D0], sideTex, AX.x / 16, AX.y / 16, 0, height / 16, D.x, D.y, 'rgba(0,0,0,.10)');
    drawTextureOnFace(g, [C, B, B0, C0], sideTex, -AY.x / 16, -AY.y / 16, 0, height / 16, C.x, C.y, 'rgba(0,0,0,.24)');
    drawTextureOnFace(g, [A, B, C, D], topTex, AX.x / 16, AX.y / 16, AY.x / 16, AY.y / 16, A.x, A.y, 'rgba(255,255,255,.03)');

    const ao = g.createLinearGradient(0, TOP_H, 0, TOP_H + height);
    ao.addColorStop(0, 'rgba(2,7,15,0)');
    ao.addColorStop(1, 'rgba(2,7,15,.28)');
    g.save();
    g.fillStyle = ao;
    polyPath(g, [D, C, C0, D0]); g.fill();
    polyPath(g, [C, B, B0, C0]); g.fill();
    g.restore();

    g.lineJoin = 'round';
    g.lineWidth = 1.1;
    g.strokeStyle = 'rgba(4,9,17,.66)';
    polyPath(g, [A, B, C, D]); g.stroke();
    g.beginPath();
    g.moveTo(D.x, D.y); g.lineTo(C.x, C.y); g.lineTo(C0.x, C0.y); g.lineTo(D0.x, D0.y); g.closePath(); g.stroke();
    g.beginPath();
    g.moveTo(C.x, C.y); g.lineTo(B.x, B.y); g.lineTo(B0.x, B0.y); g.lineTo(C0.x, C0.y); g.closePath(); g.stroke();
    g.beginPath();
    g.moveTo(C.x, C.y); g.lineTo(C0.x, C0.y); g.stroke();

    g.strokeStyle = 'rgba(255,255,255,.22)';
    g.lineWidth = 1.15;
    g.beginPath();
    g.moveTo(D.x + 1, D.y); g.lineTo(C.x, C.y); g.lineTo(B.x - 1, B.y);
    g.stroke();

    return c;
  }

  /* ================================================================== */
  /* 背景（离屏缓存 + 动态星点/浮石/光尘）                               */
  /* ================================================================== */

  function drawNebula(ctx, cx, cy, rx, ry, colorArr, alpha) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, rgb(colorArr, alpha));
    g.addColorStop(0.55, rgb(colorArr, alpha * 0.32));
    g.addColorStop(1, rgb(colorArr, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawFloatingRock(ctx, rk, w, h, t) {
    const s = Math.min(w, h) * 0.052 * rk.s;
    const x = rk.x * w + Math.sin(t * 0.2 + rk.phase) * 6;
    const y = rk.y * h + Math.sin(t * 0.33 + rk.phase) * 8;
    const pts = [
      [-1.0, 0.12], [-0.62, -0.42], [-0.16, -0.68], [0.38, -0.48],
      [0.95, -0.05], [0.68, 0.46], [0.02, 0.66], [-0.56, 0.46]
    ];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(t * 0.08 + rk.phase) * 0.06);
    ctx.beginPath();
    pts.forEach(function (p, i) {
      if (i === 0) ctx.moveTo(p[0] * s, p[1] * s); else ctx.lineTo(p[0] * s, p[1] * s);
    });
    ctx.closePath();
    const g = ctx.createLinearGradient(0, -s * 0.7, 0, s * 0.7);
    g.addColorStop(0, 'rgba(22,46,71,.96)');
    g.addColorStop(0.55, 'rgba(10,25,43,.94)');
    g.addColorStop(1, 'rgba(5,14,27,.92)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(110,205,214,.16)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-0.62 * s, -0.42 * s);
    ctx.lineTo(-0.16 * s, -0.68 * s);
    ctx.lineTo(0.38 * s, -0.48 * s);
    ctx.strokeStyle = 'rgba(148,231,235,.28)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  function paintBackdropStatic(g, w, h, scene) {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#030915');
    grad.addColorStop(0.48, '#08172a');
    grad.addColorStop(1, '#040c17');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);

    const rg = g.createRadialGradient(w * 0.5, h * 0.52, Math.min(w, h) * 0.025, w * 0.5, h * 0.55, Math.max(w, h) * 0.7);
    rg.addColorStop(0, 'rgba(70,126,148,.24)');
    rg.addColorStop(0.42, 'rgba(36,70,102,.12)');
    rg.addColorStop(1, 'rgba(2,6,14,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);

    drawNebula(g, w * 0.84, h * 0.14, w * 0.28, h * 0.25, [92, 86, 182], 0.25);
    drawNebula(g, w * 0.12, h * 0.23, w * 0.23, h * 0.23, [38, 136, 150], 0.21);
    drawNebula(g, w * 0.16, h * 0.84, w * 0.25, h * 0.22, [162, 118, 66], 0.1);

    g.save();
    g.translate(w * 0.5, h * 0.64);
    g.scale(1, 0.43);
    for (let i = 0; i < 5; i++) {
      const rad = Math.min(w, h) * (0.63 - i * 0.082);
      g.beginPath();
      g.ellipse(0, 0, rad * 1.18, rad, 0, 0, TAU);
      g.strokeStyle = 'rgba(118,220,226,' + (0.028 + i * 0.012) + ')';
      g.lineWidth = 1.3;
      g.stroke();
    }
    g.restore();

    for (const s of scene.stars) {
      const tw = 0.5 + 0.5 * Math.sin(s.phase * 1.7 + s.speed * 2.1);
      const x = s.x * w;
      const y = s.y * h;
      const alpha = 0.14 + 0.3 * tw;
      g.fillStyle = s.warm ? 'rgba(255,234,192,' + alpha + ')' : 'rgba(188,229,255,' + alpha + ')';
      g.beginPath();
      g.arc(x, y, s.r, 0, TAU);
      g.fill();
      if (s.cross) {
        const sz = s.r * 4.2;
        g.strokeStyle = s.warm ? 'rgba(255,236,200,.12)' : 'rgba(188,234,255,.12)';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x - sz, y); g.lineTo(x + sz, y);
        g.moveTo(x, y - sz); g.lineTo(x, y + sz);
        g.stroke();
      }
    }
  }

  function drawBackdrop(ctx, w, h, t, scene, cache) {
    ctx.drawImage(cache, 0, 0, w, h);
    for (const s of scene.dynStars) {
      const tw = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * s.speed * 1.6 + s.phase));
      const x = s.x * w;
      const y = s.y * h;
      const alpha = 0.16 + 0.5 * tw;
      ctx.fillStyle = s.warm ? 'rgba(255,236,200,' + alpha + ')' : 'rgba(194,235,255,' + alpha + ')';
      ctx.beginPath();
      ctx.arc(x, y, s.r * 1.08, 0, TAU);
      ctx.fill();
      if (s.cross) {
        const sz = s.r * 4.4;
        ctx.strokeStyle = s.warm ? 'rgba(255,236,200,' + (0.3 * tw) + ')' : 'rgba(188,234,255,' + (0.3 * tw) + ')';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x - sz, y); ctx.lineTo(x + sz, y);
        ctx.moveTo(x, y - sz); ctx.lineTo(x, y + sz);
        ctx.stroke();
      }
    }
    for (const rk of scene.rocks) drawFloatingRock(ctx, rk, w, h, t);
    for (const m of scene.motes) {
      const x = (m.x + Math.sin(t * 0.22 + m.phase) * 0.018) * w;
      const y = ((((m.y - t * m.speed) % 1) + 1) % 1) * h;
      const a = 0.1 + 0.3 * (0.5 + 0.5 * Math.sin(t * 0.8 + m.phase));
      ctx.fillStyle = m.warm ? 'rgba(255,216,150,' + a + ')' : 'rgba(128,236,232,' + a + ')';
      ctx.beginPath();
      ctx.arc(x, y, m.s, 0, TAU);
      ctx.fill();
    }
    for (const d of scene.dust) {
      const x = ((((d.x + t * d.vx) % 1) + 1) % 1) * w;
      const y = ((((d.y + t * d.vy) % 1) + 1) % 1) * h;
      const tw = 0.5 + 0.5 * Math.sin(t * d.tw + d.phase);
      const a = 0.035 + 0.07 * tw;
      ctx.fillStyle = d.warm ? 'rgba(244,215,165,' + a + ')' : 'rgba(170,203,233,' + a + ')';
      ctx.beginPath();
      ctx.arc(x, y, d.r, 0, TAU);
      ctx.fill();
    }
  }

  function drawVignette(ctx, w, h) {
    ctx.save();
    const vg = ctx.createRadialGradient(w * 0.5, h * 0.48, Math.min(w, h) * 0.3, w * 0.5, h * 0.52, Math.max(w, h) * 0.74);
    vg.addColorStop(0, 'rgba(2,6,14,0)');
    vg.addColorStop(0.72, 'rgba(2,6,14,.2)');
    vg.addColorStop(1, 'rgba(2,6,14,.66)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    const tg = ctx.createLinearGradient(0, 0, 0, h);
    tg.addColorStop(0, 'rgba(2,6,14,.34)');
    tg.addColorStop(0.14, 'rgba(2,6,14,0)');
    tg.addColorStop(0.87, 'rgba(2,6,14,0)');
    tg.addColorStop(1, 'rgba(2,6,14,.36)');
    ctx.fillStyle = tg;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  /* ================================================================== */
  /* 渲染器                                                              */
  /* ================================================================== */

  class MazeRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.w = 0;
      this.h = 0;
      this.dpr = 1;
      this.particles = [];
      this.occlusionFaded = 0;
      this.starVisible = false;
      this.bowPickupVisible = false;
      this.boxVisible = false;
      this.doorOpen = false;
      this.platePressed = false;
      this.lockOpen = false;
      this.keysVisible = [];
      this.pressedPlates = [];
      this.openDoorIds = [];
      this.unlockedLockIds = [];
      this.inspect = null;
      this.bgCache = null;
      this.bgCacheKey = '';
      this.elements = [];
      this.voidCells = [];
      this.sprites = {};
      this.debug = {};

      this.buildAmbient();
      this.buildSprites();
      this.buildSpecialSprites();
      this.buildElements();
      this.buildVoidData();

      this.resize();
      if (typeof global.ResizeObserver === 'function') {
        this.ro = new global.ResizeObserver(this.resize.bind(this));
        this.ro.observe(canvas);
      }
    }

    resize() {
      if (!this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(global.devicePixelRatio || 1, 2);
      if (w === this.w && h === this.h && dpr === this.dpr) return;
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }

    reset() {
      this.particles.length = 0;
      this.inspect = null;
    }

    setLevel() {
      this.particles.length = 0;
      this.starVisible = false;
      this.bowPickupVisible = false;
      this.boxVisible = false;
      this.doorOpen = false;
      this.platePressed = false;
      this.lockOpen = false;
      this.keysVisible = [];
      this.pressedPlates = [];
      this.openDoorIds = [];
      this.unlockedLockIds = [];
      this.inspect = null;
      this.buildElements();
      this.buildVoidData();
    }

    /* ---------------- 初始化数据 ---------------- */

    buildAmbient() {
      const rng = mulberry32(20261227);
      this.dust = Array.from({ length: 32 }, function () {
        return {
          x: rng(), y: rng(), r: 0.6 + Math.pow(rng(), 2) * 2.1,
          phase: rng() * TAU, tw: 0.6 + rng() * 1.6,
          vx: (rng() - 0.5) * 0.012, vy: -0.005 - rng() * 0.014, warm: rng() < 0.5
        };
      });
      this.stars = Array.from({ length: 180 }, function () {
        return {
          x: rng() * 1.1 - 0.05, y: rng() * 0.94,
          r: 0.35 + Math.pow(rng(), 2.6) * 1.8,
          phase: rng() * TAU, speed: 0.5 + rng() * 1.8,
          warm: rng() < 0.22, cross: rng() < 0.085
        };
      });
      this.dynStars = this.stars.filter(function (s, i) { return i % 3 === 0; });
      this.motes = Array.from({ length: 32 }, function () {
        return {
          x: rng(), y: rng(), s: 0.6 + rng() * 1.8, phase: rng() * TAU,
          speed: 0.008 + rng() * 0.025, warm: rng() < 0.3
        };
      });
      this.rocks = [
        { x: 0.045, y: 0.72, s: 0.95, phase: 0.3 },
        { x: 0.955, y: 0.64, s: 0.8, phase: 1.4 },
        { x: 0.13, y: 0.16, s: 0.54, phase: 2.2 },
        { x: 0.89, y: 0.15, s: 0.68, phase: 0.8 },
        { x: 0.84, y: 0.88, s: 0.45, phase: 2.5 },
        { x: 0.15, y: 0.9, s: 0.47, phase: 1.7 },
        { x: 0.51, y: 0.965, s: 0.35, phase: 0.2 },
        { x: 0.022, y: 0.38, s: 0.38, phase: 3.0 },
        { x: 0.978, y: 0.35, s: 0.34, phase: 1.1 }
      ];
    }

    buildSprites() {
      this.sprites = {};
      const layerSeed = { top: 19, middle: 43, bottom: 71 };
      /* 三套纹理精灵始终全部生成，切换两层 / 三层关卡时无需重建。 */
      for (const bandKey of ['top', 'middle', 'bottom']) {
        const theme = THEMES[bandKey];
        this.sprites[bandKey] = { floor: [], wall: [], stair: [] };
        for (let v = 0; v < 3; v++) {
          const fSeedTop = layerSeed[bandKey] * 3001 + v * 97 + 11;
          const fSeedSide = layerSeed[bandKey] * 3001 + v * 97 + 37;
          const wSeedTop = layerSeed[bandKey] * 5003 + v * 83 + 7;
          const wSeedSide = layerSeed[bandKey] * 5003 + v * 83 + 29;
          const sSeedTop = layerSeed[bandKey] * 7001 + v * 71 + 13;
          const sSeedSide = layerSeed[bandKey] * 7001 + v * 71 + 41;
          const floorTop = makeSmoothStoneTexture(theme.floor, fSeedTop, 'top');
          const floorSide = makeSmoothStoneTexture(theme.floor, fSeedSide, 'side');
          const wallTop = makeSmoothStoneTexture(theme.wall, wSeedTop, 'top');
          const wallSide = makeSmoothStoneTexture(theme.wall, wSeedSide, 'side');
          const stairTop = makePlankTexture(theme.stair, sSeedTop, 'top');
          const stairSide = makePlankTexture(theme.stair, sSeedSide, 'side');
          this.sprites[bandKey].floor.push(makeBoxSprite(floorTop, floorSide, V));
          this.sprites[bandKey].wall.push(makeBoxSprite(wallTop, wallSide, V));
          this.sprites[bandKey].stair.push(makeBoxSprite(stairTop, stairSide, HALF_V));
        }
      }
    }

    buildSpecialSprites() {
      this.boxSprite = makeBoxSprite(
        makeCrateTexture(9301, 'top'),
        makeCrateTexture(9302, 'side'),
        V
      );
      this.doorSprite = makeBoxSprite(
        makeDoorTexture(9401, 'top'),
        makeDoorTexture(9402, 'side'),
        V
      );
      this.lockSprites = {};
      let lockSeed = 9501;
      for (const colorId of Object.keys(LEVEL_MOD.KEY_COLORS)) {
        const palette = LEVEL_MOD.KEY_COLORS[colorId];
        this.lockSprites[colorId] = makeBoxSprite(
          makeLockTexture(palette, lockSeed, 'top'),
          makeLockTexture(palette, lockSeed + 1, 'side'),
          V
        );
        lockSeed += 2;
      }
    }

    buildElements() {
      updateLevelOrigin();
      this.elements = [];
      for (let y = 0; y < LEVEL.rows; y++) {
        for (let x = 0; x < LEVEL.cols; x++) {
          const chr = LEVEL_MOD.getChar(x, y);
          if (chr === ' ') continue;
          const bandKey = LEVEL_MOD.getBandKeyForRow(y);
          const band = LEVEL.bands[bandKey];
          const floorZ = band.floorZ;
          const layerIdx = LEVEL.bandOrder.indexOf(bandKey);
          if (chr === 's') {
            const stair = LEVEL_MOD.getStair(x, y);
            const p = iso(x, y, stair.topZ);
            const el = {
              type: 'stair', x: x, y: y, band: bandKey, chr: chr,
              zTop: stair.topZ, h: 0.5, variant: (x + y + layerIdx) % 3, stair: stair,
              depth: groundDepth(x + 0.5, y + 0.5) + DEPTH_Z * (stair.topZ - 0.25),
              bbox: { x: p.x + AY.x, y: p.y, w: TOP_W, h: TOP_H + HALF_V }
            };
            this.elements.push(el);
            continue;
          }
          const fp = iso(x, y, floorZ);
          this.elements.push({
            type: 'floor', x: x, y: y, band: bandKey, chr: chr,
            zTop: floorZ, h: 1, variant: (x * 3 + y * 5 + layerIdx + 3) % 3,
            depth: groundDepth(x + 0.5, y + 0.5) + DEPTH_Z * (floorZ - 0.5),
            bbox: { x: fp.x + AY.x, y: fp.y, w: TOP_W, h: TOP_H + V }
          });
          if (chr === '#') {
            const wp = iso(x, y, floorZ + 1);
            this.elements.push({
              type: 'wall', x: x, y: y, band: bandKey, chr: chr,
              zTop: floorZ + 1, h: 1, variant: (x * 5 + y * 3 + layerIdx + 1) % 3,
              depth: groundDepth(x + 0.5, y + 0.5) + DEPTH_Z * (floorZ + 0.5),
              bbox: { x: wp.x + AY.x, y: wp.y, w: TOP_W, h: TOP_H + V }
            });
          }
        }
      }
      /* 第四关：火炬是可与玩家共格的落地摆设，仍参与深度排序，避免被前排墙 / 台阶错误遮挡。 */
      for (const torch of (LEVEL.torches || [])) {
        const baseZ = LEVEL_MOD.getTopZ(torch.x, torch.y);
        if (baseZ == null) continue;
        const bandKey = LEVEL_MOD.getBandKeyForRow(torch.y);
        const a = iso(torch.x + 0.70, torch.y + 0.30, baseZ);
        this.elements.push({
          type: 'torch', x: torch.x, y: torch.y, band: bandKey, chr: '.',
          zTop: baseZ, h: 0, variant: (torch.x * 3 + torch.y * 5) % 3, torch: torch,
          depth: groundDepth(torch.x + 0.5, torch.y + 0.5) + DEPTH_Z * (baseZ + 0.14),
          bbox: { x: a.x - 18, y: a.y - 46, w: 36, h: 52 }
        });
      }
      const order = { floor: 0, wall: 1, torch: 1, stair: 2 };
      this.elements.sort(function (a, b) {
        if (Math.abs(a.depth - b.depth) > 1e-6) return a.depth - b.depth;
        return order[a.type] - order[b.type];
      });
    }

    buildVoidData() {
      this.voidCells = [];
      for (let y = 0; y < LEVEL.rows; y++) {
        for (let x = 0; x < LEVEL.cols; x++) {
          if (LEVEL_MOD.getChar(x, y) === ' ') this.voidCells.push({ x: x, y: y });
        }
      }
    }

    /* ---------------- 背景缓存 ---------------- */

    ensureBackdropCache(w, h, dpr) {
      const key = w + 'x' + h + '@' + dpr;
      if (this.bgCacheKey === key && this.bgCache) return;
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(h * dpr));
      const g = c.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintBackdropStatic(g, w, h, this);
      this.bgCache = c;
      this.bgCacheKey = key;
    }

    /* ---------------- 粒子 ---------------- */

    topZForCell(layerKey, x, y, explicit) {
      if (explicit != null) return explicit;
      const tz = LEVEL_MOD.getTopZ(x, y);
      return tz == null ? 0 : tz;
    }

    emitFoot(layerKey, x, y, now, topZ) {
      const theme = THEMES[layerKey] || THEMES.middle;
      const z = this.topZForCell(layerKey, x, y, topZ);
      for (let i = 0; i < 5; i++) {
        const ang = Math.random() * TAU;
        const sp = 8 + Math.random() * 18;
        this.particles.push({
          layer: layerKey, x: x, y: y, topZ: z,
          ox: (Math.random() - 0.5) * 14, oy: (Math.random() - 0.5) * 5 + 5,
          vx: Math.cos(ang) * sp * 0.55, vy: Math.sin(ang) * sp * 0.3 - 8,
          ay: 30, born: now, life: 0.4 + Math.random() * 0.26,
          size: 1.1 + Math.random() * 1.7, color: theme.dust, shape: 'dot',
          additive: false, alpha: 0.62
        });
      }
    }

    emitRing(layerKey, x, y, color, now, opts) {
      const o = opts || {};
      const z = this.topZForCell(layerKey, x, y, o.topZ);
      this.particles.push({
        layer: layerKey, x: x, y: y, topZ: z, ox: 0, oy: o.oy == null ? 4 : o.oy,
        vx: 0, vy: 0, ay: 0, born: now, life: o.life || 0.62,
        size: 0, r0: o.r0 || 10, r1: o.r1 || 50,
        color: color || (THEMES[layerKey] ? THEMES[layerKey].accentRgb : [255, 214, 130]),
        shape: 'ring', additive: true, alpha: o.alpha || 0.85
      });
    }

    emitBurst(layerKey, x, y, color, now, opts) {
      const o = opts || {};
      const z = this.topZForCell(layerKey, x, y, o.topZ);
      const count = o.count || 16;
      const main = color || (THEMES[layerKey] ? THEMES[layerKey].accentRgb : [255, 214, 130]);
      const alt = o.altColor || [255, 246, 214];
      for (let i = 0; i < count; i++) {
        const ang = (TAU * i) / count + Math.random() * 0.55;
        const sp = 42 + Math.random() * 82;
        this.particles.push({
          layer: layerKey, x: x, y: y, topZ: z,
          ox: (Math.random() - 0.5) * 8, oy: (Math.random() - 0.5) * 5 - 8,
          vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp * 0.62 - 48,
          ay: 104, born: now + (o.delay || 0) + Math.random() * 0.05,
          life: 0.55 + Math.random() * 0.42,
          size: 2 + Math.random() * 2.5,
          color: Math.random() < 0.32 ? alt : main,
          shape: Math.random() < 0.42 ? 'star' : 'dot',
          spin: (Math.random() - 0.5) * 9, additive: true, alpha: 0.95
        });
      }
      if (this.particles.length > 260) this.particles.splice(0, this.particles.length - 260);
    }

    updateAndDrawParticles(ctx, state, now) {
      const list = this.particles;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        const age = (now - p.born) / 1000;
        if (age > p.life) { list.splice(i, 1); continue; }
        if (age < 0) continue;
        const k = clamp01(age / p.life);
        const anchor = iso(p.x + 0.5, p.y + 0.5, p.topZ == null ? 0 : p.topZ);
        const x = anchor.x + p.ox + p.vx * age;
        const y = anchor.y + p.oy + p.vy * age + 0.5 * p.ay * age * age;
        const fade = 1 - k;
        ctx.save();
        ctx.globalAlpha = (p.alpha == null ? 1 : p.alpha) * fade;
        if (p.additive) ctx.globalCompositeOperation = 'lighter';
        if (p.shape === 'ring') {
          const rad = lerp(p.r0, p.r1, easeOutCubic(k));
          ctx.strokeStyle = rgb(p.color, 1);
          ctx.lineWidth = 2.4 * (1 - k * 0.55);
          ctx.beginPath();
          ctx.ellipse(x, y, rad, rad * 0.5, 0, 0, TAU);
          ctx.stroke();
        } else if (p.shape === 'star') {
          ctx.translate(x, y);
          ctx.rotate(k * p.spin);
          const s = p.size * (1 - k * 0.35);
          starPath(ctx, 0, 0, s * 2, s * 0.75, 4, 0);
          ctx.fillStyle = rgb(p.color, 1);
          ctx.fill();
        } else {
          ctx.fillStyle = rgb(p.color, 1);
          ctx.beginPath();
          ctx.arc(x, y, Math.max(0.3, p.size * (1 - k * 0.55)), 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    /* ---------------- 木箱 / 压力板 / 门 ---------------- */

    isPlatePressed(state, plateId) {
      if (!state) return false;
      const states = {};
      for (const plate of LEVEL.plates) {
        const playerOn = state.player.x === plate.x && state.player.y === plate.y;
        const boxOn = !!(state.box && state.box.x === plate.x && state.box.y === plate.y);
        states[plate.id] = playerOn || boxOn;
      }
      if (plateId != null) return !!states[plateId];
      return Object.keys(states).some(function (id) { return states[id]; });
    }

    isDoorOpen(state, doorId) {
      if (!state) return false;
      const states = {};
      for (const door of LEVEL.doors) {
        states[door.id] = door.plateIds.some((id) => this.isPlatePressed(state, id));
      }
      if (doorId != null) return !!states[doorId];
      return Object.keys(states).some(function (id) { return states[id]; });
    }

    isLockUnlocked(state, lockId) {
      return !!(state && state.unlockedLocks && state.unlockedLocks[lockId]);
    }

    buildDynamicElements(state, now) {
      const list = [];
      /* 第四关：按当前水量绘制水体。水面高度 = 地面 / 台阶顶面 + 水量（1 格水 = 1 格高）。 */
      for (const water of ((state && state.waters) || [])) {
        if (!(water.volume > 1e-6)) continue;
        const baseTop = LEVEL_MOD.getTopZ(water.x, water.y);
        if (baseTop == null) continue;
        const volume = water.volume;
        const surfaceZ = baseTop + volume;
        const band = LEVEL_MOD.getBandKeyForRow(water.y);
        const p = iso(water.x, water.y, surfaceZ);
        list.push({
          type: 'water', x: water.x, y: water.y, band: band, zTop: surfaceZ,
          baseTop: baseTop, volume: volume, variant: 0,
          depth: groundDepth(water.x + 0.5, water.y + 0.5) + DEPTH_Z * (baseTop + volume * 0.5),
          bbox: { x: p.x + AY.x, y: p.y, w: TOP_W, h: TOP_H + volume * V }
        });
      }
      if (LEVEL.box && state.box) {
        const b = state.box;
        let bx = b.x, by = b.y;
        if (b.anim) {
          const t = clamp01((now - b.anim.start) / b.anim.dur);
          const e = easeInOutCubic(t);
          bx = lerp(b.anim.fromX, b.anim.toX, e);
          by = lerp(b.anim.fromY, b.anim.toY, e);
        }
        const band = LEVEL_MOD.getBandKeyForRow(Math.round(by));
        const baseZ = LEVEL_MOD.getTopZ(Math.round(bx), Math.round(by));
        const floorZ = baseZ == null ? 0 : baseZ;
        const topZ = floorZ + 1;
        const p = iso(bx, by, topZ);
        list.push({
          type: 'box', x: bx, y: by, zTop: topZ, band: band, variant: 0,
          depth: groundDepth(bx + 0.5, by + 0.5) + DEPTH_Z * (topZ - 0.5),
          bbox: { x: p.x + AY.x, y: p.y, w: TOP_W, h: TOP_H + V }
        });
      }
      for (const d of LEVEL.doors) {
        if (this.isDoorOpen(state, d.id)) continue;
        const band = LEVEL_MOD.getBandKeyForRow(d.y);
        const baseZ = LEVEL_MOD.getTopZ(d.x, d.y);
        const floorZ = baseZ == null ? 0 : baseZ;
        const topZ = floorZ + 1;
        const p = iso(d.x, d.y, topZ);
        list.push({
          type: 'door', x: d.x, y: d.y, zTop: topZ, band: band, variant: 0, door: d,
          depth: groundDepth(d.x + 0.5, d.y + 0.5) + DEPTH_Z * (topZ - 0.5),
          bbox: { x: p.x + AY.x, y: p.y, w: TOP_W, h: TOP_H + V }
        });
      }
      for (const lock of LEVEL.locks) {
        if (this.isLockUnlocked(state, lock.id)) continue;
        const band = LEVEL_MOD.getBandKeyForRow(lock.y);
        const baseZ = LEVEL_MOD.getTopZ(lock.x, lock.y);
        const floorZ = baseZ == null ? 0 : baseZ;
        const topZ = floorZ + 1;
        const p = iso(lock.x, lock.y, topZ);
        list.push({
          type: 'lock', x: lock.x, y: lock.y, zTop: topZ, band: band, variant: 0,
          lock: lock, color: lock.color,
          depth: groundDepth(lock.x + 0.5, lock.y + 0.5) + DEPTH_Z * (topZ - 0.5),
          bbox: { x: p.x + AY.x, y: p.y, w: TOP_W, h: TOP_H + V }
        });
      }
      return list;
    }

    /* ---------------- 门的点击定位（屏幕 ↔ 场景坐标） ---------------- */

    viewTransform() {
      const w = this.w || (this.canvas ? this.canvas.clientWidth : 0);
      const h = this.h || (this.canvas ? this.canvas.clientHeight : 0);
      const scale = Math.min(w / SCENE_W, h / SCENE_H);
      return { scale: scale, ox: (w - SCENE_W * scale) / 2, oy: (h - SCENE_H * scale) / 2 };
    }

    clientToScene(clientX, clientY) {
      if (!this.canvas) return null;
      this.resize();
      const rect = this.canvas.getBoundingClientRect();
      const vt = this.viewTransform();
      if (!vt.scale) return null;
      return {
        x: (clientX - rect.left - vt.ox) / vt.scale,
        y: (clientY - rect.top - vt.oy) / vt.scale
      };
    }

    sceneToClient(sx, sy) {
      if (!this.canvas) return null;
      this.resize();
      const rect = this.canvas.getBoundingClientRect();
      const vt = this.viewTransform();
      return { x: rect.left + vt.ox + sx * vt.scale, y: rect.top + vt.oy + sy * vt.scale };
    }

    /* 供测试 / 可访问性脚本读取：某格顶面（或指定高度）中心的页面坐标。 */
    clientPointForCell(x, y, extraZ) {
      const base = LEVEL_MOD.getTopZ(x, y);
      const p = iso(x + 0.5, y + 0.5, (base == null ? 0 : base) + (extraZ || 0));
      return this.sceneToClient(p.x, p.y);
    }

    diamondPolygon(x, y, z) {
      return [
        iso(x, y, z), iso(x + 1, y, z),
        iso(x + 1, y + 1, z), iso(x, y + 1, z)
      ];
    }

    blockSilhouette(x, y, zTop) {
      const top = this.diamondPolygon(x, y, zTop);
      return [
        top[0], top[1],
        { x: top[1].x, y: top[1].y + V },
        { x: top[2].x, y: top[2].y + V },
        { x: top[3].x, y: top[3].y + V },
        top[3]
      ];
    }

    pointInPolygon(px, py, pts) {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[i], b = pts[j];
        if (((a.y > py) !== (b.y > py)) &&
            (px < (b.x - a.x) * (py - a.y) / (b.y - a.y) + a.x)) inside = !inside;
      }
      return inside;
    }

    /*
     * 左键命中检测：只检查压力闸门与彩色锁门。
     * 关闭时命中整块门体（顶面 + 两侧面）；已打开 / 已解锁时只命中地面门框那一格，
     * 这样不会把门前一格误判成门。重叠时返回最靠前（深度最大）的一扇。
     */
    pickDoorAt(clientX, clientY, state) {
      const scene = this.clientToScene(clientX, clientY);
      if (!scene) return null;
      const hits = [];
      const consider = (kind, item, open) => {
        const baseZ = LEVEL_MOD.getTopZ(item.x, item.y);
        const floorZ = baseZ == null ? 0 : baseZ;
        const poly = open ? this.diamondPolygon(item.x, item.y, floorZ) : this.blockSilhouette(item.x, item.y, floorZ + 1);
        if (!this.pointInPolygon(scene.x, scene.y, poly)) return;
        hits.push({
          kind: kind, id: item.id, x: item.x, y: item.y, open: !!open,
          label: item.label, color: item.color || null,
          depth: groundDepth(item.x + 0.5, item.y + 0.5) + (open ? 0 : 0.4)
        });
      };
      for (const door of LEVEL.doors) {
        const open = state ? this.isDoorOpen(state, door.id) : this.openDoorIds.indexOf(door.id) >= 0;
        consider('door', door, open);
      }
      for (const lock of LEVEL.locks) {
        const open = state ? this.isLockUnlocked(state, lock.id) : this.unlockedLockIds.indexOf(lock.id) >= 0;
        consider('lock', lock, open);
      }
      if (!hits.length) return null;
      hits.sort(function (a, b) { return a.depth - b.depth; });
      return hits[hits.length - 1];
    }

    /* 用于点击拾取的棱柱投影：与绘制用同一个 iso，heightPx 是实际物体可见高度。 */
    pickPrismSilhouette(x, y, zTop, heightPx) {
      const top = this.diamondPolygon(x, y, zTop);
      const h = Math.max(0, heightPx);
      return [
        top[0], top[1],
        { x: top[1].x, y: top[1].y + h },
        { x: top[2].x, y: top[2].y + h },
        { x: top[3].x, y: top[3].y + h },
        top[3]
      ];
    }

    /* 第四关：求位置所在的那一条四向连通水流（包含暂时干涸、可被重新灌满的浅滩）。 */
    waterGroupFor(state, x, y) {
      const list = (state && state.waters) || [];
      const start = list.find(function (w) { return w.x === x && w.y === y; });
      if (!start) return [];
      const seen = new Set([x + ',' + y]);
      const group = [start];
      for (let i = 0; i < group.length; i++) {
        const cur = group[i];
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
          const nx = cur.x + dx, ny = cur.y + dy;
          const key = nx + ',' + ny;
          if (seen.has(key)) continue;
          const next = list.find(function (w) { return w.x === nx && w.y === ny; });
          if (next) { seen.add(key); group.push(next); }
        }
      }
      return group;
    }

    describePickedObject(hit, state) {
      const x = hit.x, y = hit.y;
      if (hit.kind === 'wall') return '平滑石墙 · 高 1 格，不能翻越或跳下；箭矢会被墙挡下。';
      if (hit.kind === 'box') return '木箱 · 可推一格、不能拉；压住压力板时让闸门保持开启，不能推上台阶、虚空、星星或终点。';
      if (hit.kind === 'plate') {
        const plate = LEVEL_MOD.getPlateById(hit.id) || LEVEL_MOD.getPlateAt(x, y);
        if (!plate) return '压力板 · 玩家或木箱压住时开启对应闸门，离开后关闭。';
        const gates = LEVEL.doors.filter(function (d) { return d.plateIds.indexOf(plate.id) >= 0; }).map(function (d) { return d.label; });
        const pressed = this.isPlatePressed(state, plate.id);
        return plate.label + (pressed ? '（已压下）' : '（未压下）') + ' · 玩家或木箱压住时开启' +
          (gates.length ? gates.join('、') : '对应闸门') + '；离开后关闭，木箱压住时保持开启。';
      }
      if (hit.kind === 'key') {
        const key = LEVEL_MOD.getKeyById(hit.id) || LEVEL_MOD.getKeyAt(x, y);
        const taken = !!(key && (state.keysTaken || []).indexOf(key.id) >= 0);
        return (key ? key.label : '彩色钥匙') + ' · 走上去即拾取并进入钥匙袋；进入同色锁门时消耗 1 把并永久解锁。当前' +
          (taken ? '已取得。' : '尚未取得，仍在原位。');
      }
      if (hit.kind === 'torch') return '火炬 · 玩家可以和它站在同一格；站在火炬上或让箭穿过它，箭都会携带火焰。';
      if (hit.kind === 'water') {
        const waters = state.waters || [];
        const vol = LEVEL_MOD.getWaterVolume(x, y, waters);
        const group = this.waterGroupFor(state, x, y);
        const total = group.reduce(function (sum, w) { return sum + Math.max(0, w.volume || 0); }, 0);
        let surface = 0;
        for (const w of group) {
          if (w.volume > 1e-6) surface = Math.max(surface, (LEVEL_MOD.getTopZ(w.x, w.y) || 0) + w.volume);
        }
        return '积水 · 本格 ' + niceAmount(vol) + ' 格；同水流共 ' + niceAmount(total) + ' 格，水面齐平在 ' +
          niceAmount(surface) + ' 格。踏入会溺水；带火的箭落水最多蒸发 1 格水，余水自动流平。';
      }
      if (hit.kind === 'star') return '地图星星 · 到达终点前拾取可多获得 1 星；星星不阻挡通行。';
      if (hit.kind === 'goal') return '终点 · 走入后立即完成本关并结算；三星 = 到达终点 + 地图星星 + 全程不使用提示。';
      if (hit.kind === 'bowPickup') return '弓与箭袋 · 内含 99 支箭。向右走下一步即可拾取；拾取后按住鼠标右键瞄准第 1～3 格，再点左键发射。';
      if (hit.kind === 'start') return '起点 · 本关出发点；当前重生点是 (' + LEVEL.respawn.x + ',' + LEVEL.respawn.y + ')。';
      if (hit.kind === 'stair') {
        const stair = LEVEL_MOD.getStair(x, y);
        const z = stair ? stair.topZ : 0.5;
        return '半格台阶 · 顶面高 ' + z + ' 格，' + (stair && stair.kind === 'up' ? '向上' : '向下') +
          '台阶；相邻高差不超过 0.5 格时可逐级上下。';
      }
      return '地图上的物体。';
    }

    /*
     * 左键在非瞄准状态下选择物体：
     *   1) 门 / 锁门保持旧行为（先选中门，再由游戏定位控制器或钥匙）；
     *   2) 悬浮绘制的钥匙 / 星星 / 终点图标优先命中（它们永远画在最上层）；
     *   3) 其余物体用与渲染一致的棱柱 / 水面 / 台阶高度做投影命中，并按实际深度取最靠前者；
     *   4) 空白背景返回 null，让左键恢复“点击空地清除”。
     */
    pickObjectAt(clientX, clientY, state) {
      const p = this.clientToScene(clientX, clientY);
      if (!p || !state) return null;
      const doorHit = this.pickDoorAt(clientX, clientY, state);
      if (doorHit) return doorHit;

      const now = global.performance.now();
      const overlays = [];
      const hits = [];
      const addOverlay = (kind, x, y, cx, cy, radius, extra) => {
        if (Math.hypot(p.x - cx, p.y - cy) > radius) return;
        overlays.push(Object.assign({ kind: kind, x: x, y: y, depth: groundDepth(x + 0.5, y + 0.5) + (extra && extra.z ? extra.z : 0) }, extra || {}));
      };
      const addHit = (kind, x, y, topZ, heightPx, extra) => {
        const poly = this.pickPrismSilhouette(x, y, topZ, heightPx);
        if (!this.pointInPolygon(p.x, p.y, poly)) return;
        const ex = extra || {};
        const centerZ = topZ - (heightPx / V) / 2;
        const depth = ex.depth != null ? ex.depth : groundDepth(x + 0.5, y + 0.5) + DEPTH_Z * centerZ;
        hits.push(Object.assign({ kind: kind, x: x, y: y, depth: depth }, ex));
      };

      /* 悬浮的钥匙 / 星星 / 终点徽记：按实际绘制的屏幕位置命中。 */
      for (const key of LEVEL.keys) {
        if ((state.keysTaken || []).indexOf(key.id) >= 0) continue;
        const z = LEVEL_MOD.getTopZ(key.x, key.y);
        if (z == null) continue;
        const c = iso(key.x + 0.5, key.y + 0.5, z);
        const bob = Math.sin(now * 0.004 + 1.3) * 3.2;
        addOverlay('key', key.x, key.y, c.x, c.y - 38 + bob, 22, { id: key.id, z: z + 1.2 });
      }
      if (!state.starCollected && !state.finished) {
        const z = LEVEL_MOD.getTopZ(LEVEL.star.x, LEVEL.star.y);
        if (z != null) {
          const c = iso(LEVEL.star.x + 0.5, LEVEL.star.y + 0.5, z);
          const bob = Math.sin(now * 0.0036) * 3.4;
          addOverlay('star', LEVEL.star.x, LEVEL.star.y, c.x, c.y - 50 + bob, 21, { z: z + 1.4 });
        }
      }
      if (!(state.player.x === LEVEL.goal.x && state.player.y === LEVEL.goal.y)) {
        const z = LEVEL_MOD.getTopZ(LEVEL.goal.x, LEVEL.goal.y);
        if (z != null) {
          const c = iso(LEVEL.goal.x + 0.5, LEVEL.goal.y + 0.5, z);
          addOverlay('goal', LEVEL.goal.x, LEVEL.goal.y, c.x, c.y - 54 + Math.sin(now * 0.003) * 4, 18, { z: z + 1.2 });
        }
      }
      if (LEVEL.bow && LEVEL.bowPickup && !state.bowOwned && !state.finished) {
        const pz = LEVEL_MOD.getTopZ(LEVEL.bowPickup.x, LEVEL.bowPickup.y);
        if (pz != null) {
          const c = iso(LEVEL.bowPickup.x + 0.5, LEVEL.bowPickup.y + 0.5, pz);
          addOverlay('bowPickup', LEVEL.bowPickup.x, LEVEL.bowPickup.y, c.x, c.y - 42 + Math.sin(now * 0.0042 + 0.8) * 3.0, 24, { z: pz + 1.5 });
        }
      }

      /* 火炬顶部的火焰高出格子，单独用圆形命中，再和地形物体按绘制深度竞争。 */
      for (const torch of (LEVEL.torches || [])) {
        const baseZ = LEVEL_MOD.getTopZ(torch.x, torch.y);
        if (baseZ == null) continue;
        const anchor = iso(torch.x + 0.70, torch.y + 0.30, baseZ);
        const topY = anchor.y - V * 0.64;
        const seed = torch.x * 1.37 + torch.y * 2.11;
        const sway = Math.sin(now * 0.007 + seed) * 1.8;
        if (Math.hypot(p.x - (anchor.x + sway * 0.3), p.y - (topY - 9)) <= 22) {
          hits.push({
            kind: 'torch', x: torch.x, y: torch.y, id: torch.id, topZ: baseZ + 0.85,
            depth: groundDepth(torch.x + 0.5, torch.y + 0.5) + DEPTH_Z * (baseZ + 0.14) + 0.06
          });
        }
      }

      for (let y = 0; y < LEVEL.rows; y++) {
        for (let x = 0; x < LEVEL.cols; x++) {
          const chr = LEVEL_MOD.getChar(x, y);
          const band = LEVEL_MOD.getBandForRow(y);
          const floorZ = band ? band.floorZ : 0;
          if (state.box && state.box.x === x && state.box.y === y) {
            const base = LEVEL_MOD.getTopZ(x, y);
            if (base != null) addHit('box', x, y, base + 1, V, {});
            continue;
          }
          if (chr === '#') { addHit('wall', x, y, floorZ + 1, V, {}); continue; }
          if (chr === ' ' || chr === '') continue;
          /* 门锁命中已经由 pickDoorAt 优先处理。 */
          if (LEVEL_MOD.getDoorAt(x, y) || LEVEL_MOD.getLockAt(x, y)) continue;
          const volume = LEVEL_MOD.getWaterVolume(x, y, state.waters || []);
          if (volume > 1e-6) {
            const base = LEVEL_MOD.getTopZ(x, y);
            if (base != null) addHit('water', x, y, base + volume, volume * V, {});
            continue;
          }
          const torch = (LEVEL.torches || []).find(function (t) { return t.x === x && t.y === y; });
          if (torch) {
            const base = LEVEL_MOD.getTopZ(x, y);
            if (base != null) addHit('torch', x, y, base + 0.62, 0.62 * V, {
              id: torch.id, depth: groundDepth(x + 0.5, y + 0.5) + DEPTH_Z * (base + 0.14)
            });
            continue;
          }
          const plate = LEVEL_MOD.getPlateAt(x, y);
          if (plate) { addHit('plate', x, y, floorZ, 0, { id: plate.id }); continue; }
          if (chr === 'k') {
            const key = LEVEL_MOD.getKeyAt(x, y);
            if (key && (state.keysTaken || []).indexOf(key.id) < 0) { addHit('key', x, y, floorZ, 0, { id: key.id }); continue; }
          }
          if (chr === '*' && !state.starCollected && !state.finished) { addHit('star', x, y, floorZ, 0, {}); continue; }
          if (chr === 'S') { addHit('start', x, y, floorZ, 0, {}); continue; }
          if (chr === 'G') { addHit('goal', x, y, floorZ, 0, {}); continue; }
          if (chr === 's') {
            const stairTop = LEVEL_MOD.getTopZ(x, y);
            if (stairTop != null) addHit('stair', x, y, stairTop, HALF_V, {});
            continue;
          }
        }
      }

      let best = null;
      if (overlays.length) {
        overlays.sort(function (a, b) { return a.depth - b.depth; });
        best = overlays[overlays.length - 1];
      } else if (hits.length) {
        hits.sort(function (a, b) { return a.depth - b.depth; });
        best = hits[hits.length - 1];
      }
      if (!best) return null;
      best.text = this.describePickedObject(best, state);
      return best;
    }

    setDoorInspect(spec) {
      if (!spec) { this.inspect = null; return; }
      this.inspect = Object.assign({ duration: 6200 }, spec, { start: global.performance.now() });
    }

    clearDoorInspect() {
      this.inspect = null;
    }

    /*
     * 第四关瞄准：以玩家脚下格中心为原点，把屏幕位移反解成 X/Y 两个网格轴的分量。
     * 偏转 16° 后 D 基本向右、S 基本向下；取分量更大的那个网格轴作为方向，避免屏幕正下方被误判成 D。
     */
    aimDirectionAt(clientX, clientY, state) {
      if (!state || !state.player) return null;
      const scene = this.clientToScene(clientX, clientY);
      if (!scene) return null;
      const z = LEVEL_MOD.getTopZ(state.player.x, state.player.y);
      const p = iso(state.player.x + 0.5, state.player.y + 0.5, z == null ? 0 : z);
      const dx = scene.x - p.x;
      const dy = scene.y - p.y;
      if (Math.abs(dx) + Math.abs(dy) < 10) return null;
      const det = AX.x * AY.y - AX.y * AY.x;
      const u = (dx * AY.y - dy * AY.x) / det;
      const v = (AX.x * dy - AX.y * dx) / det;
      // 优先按实际水面选格，避免水位变化导致落点偏移。
      state.aim.range = Math.min(LEVEL_MOD.ARROW_RANGE, Math.max(1, Math.round(Math.hypot(u, v))));
      for (const water of state.waters || []) {
        const x = water.x - state.player.x, y = water.y - state.player.y;
        const n = Math.abs(x) + Math.abs(y);
        if (water.volume <= 0 || x*y || !n || n > LEVEL_MOD.ARROW_RANGE) continue;
        const zTop = LEVEL_MOD.getTopZ(water.x, water.y) + water.volume;
        if (this.pointInPolygon(scene.x, scene.y, this.diamondPolygon(water.x,water.y,zTop))) {
          state.aim.range = n;
          return x ? (x > 0 ? 'D' : 'A') : (y > 0 ? 'S' : 'W');
        }
      }
      if (Math.abs(u) >= Math.abs(v)) return u >= 0 ? 'D' : 'A';
      return v >= 0 ? 'S' : 'W';
    }

    /* ---------------- 主渲染入口 ---------------- */

    render(state, now) {
      this.resize();
      const ctx = this.ctx;
      const dpr = this.dpr;
      const w = this.w;
      const h = this.h;
      if (!w || !h) return;

      this.ensureBackdropCache(w, h, dpr);
      const t = now / 1000;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      drawBackdrop(ctx, w, h, t, this, this.bgCache);

      const scale = Math.min(w / SCENE_W, h / SCENE_H);
      const ox = (w - SCENE_W * scale) / 2;
      const oy = (h - SCENE_H * scale) / 2;
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
      ctx.imageSmoothingEnabled = false;

      this.drawWorldAtmosphere(ctx, t, now);

      const pv = this.computePlayerView(state, now);
      const playerRect = this.playerRectFor(pv);
      const playerDepth = groundDepth(pv.x, pv.y) + DEPTH_Z * (pv.z + 0.38);
      this.occlusionFaded = 0;
      this.starVisible = false;
      this.keysVisible = [];
      this.bowPickupVisible = !!(LEVEL.bow && LEVEL.bowPickup && !state.bowOwned && !state.finished);
      this.platePressed = this.isPlatePressed(state);
      this.doorOpen = this.isDoorOpen(state);
      this.boxVisible = !!(LEVEL.box && state.box);
      this.pressedPlates = LEVEL.plates.filter((plate) => this.isPlatePressed(state, plate.id)).map(function (plate) { return plate.id; });
      this.openDoorIds = LEVEL.doors.filter((door) => this.isDoorOpen(state, door.id)).map(function (door) { return door.id; });
      this.unlockedLockIds = LEVEL.locks.filter((lock) => this.isLockUnlocked(state, lock.id)).map(function (lock) { return lock.id; });
      this.lockOpen = this.unlockedLockIds.length > 0;

      const dynamicElements = this.buildDynamicElements(state, now);
      const drawElements = dynamicElements.length ? this.elements.concat(dynamicElements) : this.elements;
      if (dynamicElements.length) {
        const tieOrder = { floor: 0, box: 1, wall: 1, door: 1, lock: 1, torch: 1, water: 2, stair: 2 };
        drawElements.sort(function (a, b) {
          if (Math.abs(a.depth - b.depth) > 1e-6) return a.depth - b.depth;
          return (tieOrder[a.type] || 0) - (tieOrder[b.type] || 0);
        });
      }

      /* 从远到近绘制所有实体方块与半格台阶 */
      for (const el of drawElements) {
        let alpha = 1;
        if (el.depth > playerDepth - 0.02 && rectsIntersect(el.bbox, playerRect)) {
          alpha = (el.type === 'wall' || el.type === 'door' || el.type === 'lock') ? 0.32 : (el.type === 'box' ? 0.36 : (el.type === 'stair' ? 0.5 : 0.55));
          this.occlusionFaded += 1;
        }
        this.drawElement(ctx, el, alpha, now);
        if (el.type === 'floor') {
          const chr = LEVEL_MOD.getChar(el.x, el.y);
          if (chr === 'S') this.drawStartRune(ctx, el.x, el.y, el.zTop, now, alpha);
          else if (chr === 'G') this.drawGoalHalo(ctx, el.x, el.y, el.zTop, now, alpha);
          else if (chr === 'p') this.drawPlateDecal(ctx, el, state, now, alpha, LEVEL_MOD.getPlateAt(el.x, el.y));
          else if (chr === 'd') {
            const door = LEVEL_MOD.getDoorAt(el.x, el.y);
            if (door && this.isDoorOpen(state, door.id)) this.drawOpenDoorway(ctx, el, now, alpha);
          } else if (chr === 'L') {
            const lock = LEVEL_MOD.getLockAt(el.x, el.y);
            if (lock && this.isLockUnlocked(state, lock.id)) {
              const palette = LEVEL_MOD.KEY_COLORS[lock.color] || LEVEL_MOD.KEY_COLORS.violet;
              this.drawOpenDoorway(ctx, el, now, alpha, palette);
            }
          }
        } else if (el.type === 'stair') {
          this.drawStairDecal(ctx, el, now, alpha);
        }
      }

      this.drawGuideOverlay(ctx, state, now);
      this.drawPlayer(ctx, state, now, pv);
      this.drawAimOverlay(ctx, state, now);
      this.drawShotOverlay(ctx, state, now);
      this.drawGoalOverlay(ctx, state, now, pv);
      this.drawStarOverlay(ctx, state, now);
      this.drawKeyOverlay(ctx, state, now);
      this.drawBowPickupOverlay(ctx, state, now);
      this.updateAndDrawParticles(ctx, state, now);
      this.drawBeaconOverlay(ctx, state, now);
      this.drawInspectOverlay(ctx, state, now);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawVignette(ctx, w, h);
    }

    drawWorldAtmosphere(ctx, t, now) {
      ellipseGlow(ctx, SCENE_W * 0.5, SCENE_H * 0.48, 420, 280, [32, 64, 100], 0.22);
      /* 下层浮岛下方的深渊阴影与环纹（12 × 11 场景底部） */
      ellipseGlow(ctx, SCENE_W * 0.5, 612, 292, 102, [0, 0, 0], 0.4);
      ellipseGlow(ctx, SCENE_W * 0.5, 598, 262, 84, [104, 208, 220], 0.06);
      ctx.save();
      ctx.translate(SCENE_W * 0.5, 618);
      ctx.scale(1, 0.42);
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.ellipse(0, 0, 214 + i * 28, 172 + i * 23, 0, 0, TAU);
        ctx.strokeStyle = 'rgba(122,220,228,' + (0.06 - i * 0.009) + ')';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
      ctx.restore();

      /* 下行虚空格里的星屑（画在方块之前，被前排方块自然遮挡） */
      for (let i = 0; i < this.voidCells.length; i++) {
        const v = this.voidCells[i];
        for (let k = 0; k < 2; k++) {
          const u = 0.25 + 0.5 * k + Math.sin(i * 2.1 + k) * 0.12;
          const w2 = 0.3 + 0.4 * ((i + k) % 2) + Math.cos(i * 1.7 + k) * 0.1;
          const p = iso(v.x + u, v.y + w2, 0.06);
          const tw = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(now * 0.0022 + i * 1.3 + k * 2.1));
          ctx.fillStyle = 'rgba(146,232,242,' + (0.5 * tw) + ')';
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.2 + (k * 0.6), 0, TAU);
          ctx.fill();
        }
      }

      /* 浮岛周围缓缓上升的微光 */
      for (let i = 0; i < 14; i++) {
        const px = SCENE_W * 0.5 + Math.sin(i * 2.37 + t * 0.18) * (170 + (i % 4) * 26);
        const py = 646 - ((t * (13 + (i % 5) * 4) + i * 37) % 170);
        const a = 0.12 + 0.24 * (0.5 + 0.5 * Math.sin(t * 0.8 + i));
        ctx.fillStyle = 'rgba(132,240,234,' + a + ')';
        ctx.beginPath();
        ctx.arc(px, py, 1 + (i % 3) * 0.5, 0, TAU);
        ctx.fill();
      }
    }

    /* ---------------- 方块与台阶绘制 ---------------- */

    drawElement(ctx, el, alpha, now) {
      if (alpha <= 0.012) return;
      if (el.type === 'water') { this.drawWaterElement(ctx, el, alpha, now || 0); return; }
      if (el.type === 'torch') { this.drawTorchElement(ctx, el, alpha, now || 0); return; }
      const p = iso(el.x, el.y, el.zTop);
      let sprite;
      if (el.type === 'box') sprite = this.boxSprite;
      else if (el.type === 'door') sprite = this.doorSprite;
      else if (el.type === 'lock') sprite = this.lockSprites[el.color] || this.lockSprites.violet || this.doorSprite;
      else sprite = this.sprites[el.band][el.type][el.variant % 3];
      const hgt = el.type === 'stair' ? HALF_V : V;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sprite, p.x + AY.x, p.y, TOP_W, TOP_H + hgt);
      ctx.restore();
    }

    /* 第四关：一格水体。volume=1 时水面高 1 格；在 0.5 高的台阶上 volume=0.5，水面同样齐平。 */
    drawWaterElement(ctx, el, alpha, now) {
      if (alpha <= 0.012) return;
      const x = el.x, y = el.y;
      const baseTop = el.baseTop;
      const surfaceZ = el.zTop;
      const volume = Math.max(0.08, el.volume || 0);
      const A = iso(x, y, surfaceZ);
      const B = iso(x + 1, y, surfaceZ);
      const C = iso(x + 1, y + 1, surfaceZ);
      const D = iso(x, y + 1, surfaceZ);
      const B0 = iso(x + 1, y, baseTop);
      const C0 = iso(x + 1, y + 1, baseTop);
      const D0 = iso(x, y + 1, baseTop);
      const c = iso(x + 0.5, y + 0.5, surfaceZ);
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0024 + x * 0.7 + y * 0.4);

      ctx.save();
      ctx.globalAlpha *= alpha;
      ellipseGlow(ctx, c.x, c.y + 2, 46, 25, [76, 178, 229], 0.14 + 0.04 * pulse);

      /* 两个可见侧面（左前 / 右前），越深越暗 */
      const sideL = ctx.createLinearGradient(0, C.y - 2 * H, 0, C.y + volume * V);
      sideL.addColorStop(0, 'rgba(42, 133, 182, .80)');
      sideL.addColorStop(1, 'rgba(16, 70, 112, .88)');
      polyPath(ctx, [D, C, C0, D0]);
      ctx.fillStyle = sideL;
      ctx.fill();
      const sideR = ctx.createLinearGradient(0, C.y - 2 * H, 0, C.y + volume * V);
      sideR.addColorStop(0, 'rgba(27, 108, 155, .84)');
      sideR.addColorStop(1, 'rgba(10, 55, 93, .9)');
      polyPath(ctx, [C, B, B0, C0]);
      ctx.fillStyle = sideR;
      ctx.fill();

      /* 水面 */
      const topFill = ctx.createLinearGradient(A.x, A.y, C.x, C.y);
      topFill.addColorStop(0, 'rgba(134, 222, 248, .86)');
      topFill.addColorStop(0.45, 'rgba(63, 164, 214, .88)');
      topFill.addColorStop(1, 'rgba(26, 102, 154, .92)');
      polyPath(ctx, [A, B, C, D]);
      ctx.fillStyle = topFill;
      ctx.fill();

      /* 水面反光与扩散波纹；用菱形裁剪，波纹不会溢出格子 */
      ctx.save();
      polyPath(ctx, [A, B, C, D]);
      ctx.clip();
      for (let i = 0; i < 3; i++) {
        const phase = ((now * 0.00012 + i / 3 + x * 0.17 + y * 0.09) % 1 + 1) % 1;
        const rr = 0.18 + phase * 0.76;
        const a = (1 - phase) * (0.22 + 0.16 * volume);
        ctx.strokeStyle = 'rgba(228, 251, 255, ' + a.toFixed(3) + ')';
        ctx.lineWidth = 1.15;
        this.tracePlanarEllipse(ctx, c, rr, rr, 32);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, .36)';
      ctx.lineWidth = 1.4;
      ctx.lineCap = 'round';
      const glint = (now * 0.00008 + x * 0.31 + y * 0.19) % 1;
      const glintStart = { x: c.x + AX.x * (-0.42 + glint * 0.22), y: c.y + AX.y * (-0.42 + glint * 0.22) };
      const glintEnd = { x: glintStart.x + AX.x * 0.28, y: glintStart.y + AX.y * 0.28 };
      ctx.beginPath();
      ctx.moveTo(glintStart.x, glintStart.y);
      ctx.lineTo(glintEnd.x, glintEnd.y);
      ctx.stroke();
      ctx.restore();

      /* 亮边与波纹面轮廓 */
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(190, 243, 255, .78)';
      ctx.lineWidth = 1.25;
      polyPath(ctx, [A, B, C, D]);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(7, 35, 62, .55)';
      ctx.lineWidth = 1.1;
      polyPath(ctx, [D, C, C0, D0]);
      ctx.stroke();
      polyPath(ctx, [C, B, B0, C0]);
      ctx.stroke();
      ctx.restore();
    }

    /* 第四关：可站立火炬。火盆偏在格子的右后侧，玩家站上同一格时仍能看到火焰。 */
    drawTorchElement(ctx, el, alpha, now) {
      if (alpha <= 0.012) return;
      const baseZ = el.zTop;
      const anchor = iso(el.x + 0.70, el.y + 0.30, baseZ);
      const seed = el.x * 1.37 + el.y * 2.11;
      const flick = 0.5 + 0.5 * Math.sin(now * 0.011 + seed);
      const flick2 = 0.5 + 0.5 * Math.sin(now * 0.017 + seed * 1.7 + 1.2);
      const topY = anchor.y - V * 0.64;
      const sway = Math.sin(now * 0.007 + seed) * 1.8;

      ctx.save();
      ctx.globalAlpha *= alpha;
      ellipseGlow(ctx, anchor.x - 2, anchor.y + 1, 33, 19, [255, 168, 82], 0.18 + 0.05 * flick);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ellipseGlow(ctx, anchor.x, topY - 10, 25 + 3 * flick, 31 + 4 * flick, [255, 126, 45], 0.2 + 0.06 * flick);
      ctx.restore();

      /* 三脚架与立柱 */
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(38, 28, 22, .96)';
      ctx.lineWidth = 3.1;
      ctx.beginPath();
      ctx.moveTo(anchor.x - 9, anchor.y + 2);
      ctx.lineTo(anchor.x, anchor.y - 6);
      ctx.lineTo(anchor.x + 9, anchor.y + 2);
      ctx.moveTo(anchor.x, anchor.y + 3);
      ctx.lineTo(anchor.x, topY + 3);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(205, 154, 86, .88)';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(anchor.x - 7.4, anchor.y + 1.2);
      ctx.lineTo(anchor.x - 0.5, anchor.y - 5.2);
      ctx.moveTo(anchor.x + 0.7, anchor.y - 1);
      ctx.lineTo(anchor.x + 0.7, topY + 2);
      ctx.stroke();

      /* 火盆 */
      ctx.fillStyle = '#2f211a';
      ctx.beginPath();
      ctx.ellipse(anchor.x, topY + 2.4, 7.6, 4.0, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#b97835';
      ctx.beginPath();
      ctx.ellipse(anchor.x, topY, 6.5, 2.9, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 214, 146, .86)';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.ellipse(anchor.x, topY, 6.5, 2.9, 0, 0, TAU);
      ctx.stroke();

      /* 外焰 / 内焰 / 焰心 */
      const flameBase = topY - 1.8;
      const drawFlame = function (w, h, dx, dy, fill) {
        const bx = anchor.x + dx;
        const by = flameBase + dy;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.bezierCurveTo(bx - w, by - h * 0.28, bx - w * 0.68 + sway * 0.45, by - h * 0.72, bx + sway, by - h);
        ctx.bezierCurveTo(bx + w * 0.58 + sway * 0.4, by - h * 0.66, bx + w, by - h * 0.26, bx, by);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      };
      ctx.save();
      ctx.shadowColor = 'rgba(255, 136, 48, .96)';
      ctx.shadowBlur = 13 + 6 * flick;
      const outerFill = ctx.createLinearGradient(0, flameBase, 0, flameBase - 20);
      outerFill.addColorStop(0, '#ff9a3d');
      outerFill.addColorStop(0.55, '#ff7525');
      outerFill.addColorStop(1, 'rgba(255, 103, 30, .78)');
      drawFlame(5.8 + flick * 0.7, 16 + flick2 * 4.6, 0, 0, outerFill);
      ctx.shadowBlur = 6;
      drawFlame(3.7, 11.2 + flick * 2.4, 0, 0.6, '#ffd66b');
      ctx.shadowBlur = 0;
      drawFlame(2.0, 6.3 + flick * 1.2, 0, 1.2, '#fff7da');
      ctx.restore();

      /* 向上飘散的小火星 */
      for (let i = 0; i < 2; i++) {
        const ph = ((now * (0.0005 + i * 0.00013) + seed + i * 0.37) % 1 + 1) % 1;
        const ex = anchor.x + (i ? 5 : -4) + Math.sin(now * 0.005 + i * 2.2 + seed) * (3 + ph * 4);
        const ey = flameBase - 12 - ph * 24;
        ctx.fillStyle = 'rgba(255, 190, 96, ' + (0.7 * (1 - ph)).toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(ex, ey, 1.5 - ph * 0.7, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    /* 在顶面坐标系里画仿射圆：u 沿 X 轴、v 沿 Y 轴，自动贴合当前斜视平行四边形。 */
    tracePlanarEllipse(ctx, c, ru, rv, steps) {
      const n = steps || 40;
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * TAU;
        const u = Math.cos(a) * ru;
        const v = Math.sin(a) * rv;
        const x = c.x + AX.x * u + AY.x * v;
        const y = c.y + AX.y * u + AY.y * v;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }

    drawTopRing(ctx, gx, gy, z, radius, colorArr, alpha, lw, dash, dashOffset) {
      if (alpha <= 0.008) return;
      const c = iso(gx, gy, z);
      ctx.save();
      ctx.strokeStyle = rgb(colorArr, 1);
      ctx.globalAlpha *= clamp01(alpha);
      ctx.lineWidth = lw || 1.5;
      if (dash) {
        ctx.setLineDash(dash);
        ctx.lineDashOffset = dashOffset || 0;
      }
      this.tracePlanarEllipse(ctx, c, radius, radius, 40);
      ctx.stroke();
      ctx.restore();
    }

    drawStartRune(ctx, x, y, z, now, alpha) {
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0032);
      ctx.save();
      ctx.globalAlpha *= alpha;
      this.drawTopRing(ctx, x + 0.5, y + 0.5, z, 0.34, [128, 232, 218], 0.58 + 0.15 * pulse, 2.0);
      this.drawTopRing(ctx, x + 0.5, y + 0.5, z, 0.43, [255, 214, 130], 0.3, 1.3, [4, 5], -now * 0.006);
      ctx.restore();
    }

    drawGoalHalo(ctx, x, y, z, now, alpha) {
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0032);
      const c = iso(x + 0.5, y + 0.5, z);
      ctx.save();
      ctx.globalAlpha *= alpha;
      ellipseGlow(ctx, c.x, c.y, 52, 31, [255, 206, 108], 0.26 + 0.06 * pulse);
      this.drawTopRing(ctx, x + 0.5, y + 0.5, z, 0.4, [255, 221, 140], 0.8 + 0.16 * pulse, 2.4);
      this.drawTopRing(ctx, x + 0.5, y + 0.5, z, 0.47, [255, 236, 182], 0.48, 1.4, [4, 5], -now * 0.008);
      const inset = 0.27;
      const pts = [
        iso(x + 0.5, y + inset, z), iso(x + 1 - inset, y + 0.5, z),
        iso(x + 0.5, y + 1 - inset, z), iso(x + inset, y + 0.5, z)
      ];
      polyPath(ctx, pts);
      ctx.fillStyle = 'rgba(255,222,150,' + (0.22 + 0.1 * pulse) + ')';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,241,196,.68)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
    }

    drawStairDecal(ctx, el, now, alpha) {
      if (alpha <= 0.05) return;
      const x = el.x, y = el.y, z = el.zTop;
      const up = el.stair.kind === 'up';
      ctx.save();
      ctx.globalAlpha *= alpha * 0.88;
      ctx.strokeStyle = 'rgba(72,48,20,.72)';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const b = 0.24, t = 0.74, hw = 0.2, m = 0.42;
      const pts = up
        ? [iso(x + 0.5, y + t, z), iso(x + 0.5, y + b, z), iso(x + 0.5 - hw, y + m, z), iso(x + 0.5 + hw, y + m, z)]
        : [iso(x + 0.5, y + b, z), iso(x + 0.5, y + t, z), iso(x + 0.5 - hw, y + 1 - m, z), iso(x + 0.5 + hw, y + 1 - m, z)];
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.moveTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.stroke();
      /* 浅色描边让箭头在木纹上更清晰 */
      ctx.strokeStyle = 'rgba(255,240,205,.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y - 1.2);
      ctx.lineTo(pts[1].x, pts[1].y - 1.2);
      ctx.moveTo(pts[2].x, pts[2].y - 1.2);
      ctx.lineTo(pts[1].x, pts[1].y - 1.2);
      ctx.lineTo(pts[3].x, pts[3].y - 1.2);
      ctx.stroke();
      ctx.restore();
    }

    drawPlateDecal(ctx, el, state, now, alpha, plate) {
      if (!plate || el.x !== plate.x || el.y !== plate.y) return;
      const pressed = this.isPlatePressed(state, plate.id);
      const x = el.x, y = el.y, z = el.zTop;
      const c = iso(x + 0.5, y + 0.5, z);
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0042);
      ctx.save();
      ctx.globalAlpha *= alpha;
      if (pressed) ellipseGlow(ctx, c.x, c.y, 48, 28, [124, 235, 228], 0.24 + 0.07 * pulse);

      const outer = 0.17;
      const pts = [
        iso(x + outer, y + outer, z), iso(x + 1 - outer, y + outer, z),
        iso(x + 1 - outer, y + 1 - outer, z), iso(x + outer, y + 1 - outer, z)
      ];
      polyPath(ctx, pts);
      ctx.fillStyle = pressed ? 'rgba(104, 236, 220, 0.34)' : 'rgba(62, 46, 30, 0.66)';
      ctx.fill();
      ctx.strokeStyle = pressed ? 'rgba(190, 255, 248, 0.95)' : 'rgba(235, 194, 132, 0.78)';
      ctx.lineWidth = 2;
      ctx.stroke();

      const inner = 0.3;
      const innerPts = [
        iso(x + inner, y + inner, z), iso(x + 1 - inner, y + inner, z),
        iso(x + 1 - inner, y + 1 - inner, z), iso(x + inner, y + 1 - inner, z)
      ];
      polyPath(ctx, innerPts);
      ctx.fillStyle = pressed ? 'rgba(197, 255, 247, 0.2)' : 'rgba(27, 22, 17, 0.34)';
      ctx.fill();
      ctx.strokeStyle = pressed ? 'rgba(213, 255, 249, 0.62)' : 'rgba(191, 151, 99, 0.48)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(c.x, c.y, 5.6, 0, TAU);
      ctx.fillStyle = pressed ? 'rgba(25, 92, 87, 0.62)' : 'rgba(23, 18, 13, 0.5)';
      ctx.fill();
      ctx.strokeStyle = pressed ? 'rgba(230, 255, 251, 0.94)' : 'rgba(238, 201, 144, 0.74)';
      ctx.lineWidth = 1.8;
      ctx.stroke();
      if (LEVEL.plates.length > 1) {
        ctx.fillStyle = pressed ? '#f3fffd' : '#ffe4b4';
        ctx.font = '700 9.5px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(plate.id).toUpperCase(), c.x, c.y + 0.8);
      }
      ctx.restore();
    }

    drawOpenDoorway(ctx, el, now, alpha, palette) {
      const x = el.x, y = el.y, z = el.zTop;
      const c = iso(x + 0.5, y + 0.5, z);
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0046);
      const glow = palette && palette.rgb ? palette.rgb : [118, 238, 226];
      const light = palette && palette.light ? palette.light : [166, 249, 236];
      ctx.save();
      ctx.globalAlpha *= alpha;
      ellipseGlow(ctx, c.x, c.y, 48, 27, glow, 0.22 + 0.07 * pulse);
      const inset = 0.15;
      const pts = [
        iso(x + inset, y + inset, z), iso(x + 1 - inset, y + inset, z),
        iso(x + 1 - inset, y + 1 - inset, z), iso(x + inset, y + 1 - inset, z)
      ];
      polyPath(ctx, pts);
      ctx.fillStyle = rgb(glow, 0.16 + 0.06 * pulse);
      ctx.fill();
      ctx.strokeStyle = rgb(light, 0.82);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      this.drawTopRing(ctx, x + 0.5, y + 0.5, z, 0.4, light, 0.52 + 0.16 * pulse, 1.5, [5, 5], -now * 0.006);
      ctx.restore();
    }

    /* ---------------- 引导覆盖层 ---------------- */

    drawGuideOverlay(ctx, state, now) {
      if (!state.hintsEnabled) return;
      if (state.stepIndex >= LEVEL.tutorial.length) return;
      if (state.phase === 'falling' || state.phase === 'drowning') return;
      const path = state.guidePath || [];
      if (!path.length) return;
      const prefix = path.slice(0, 9);
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);

      for (let i = 0; i < prefix.length; i++) {
        const step = prefix[i];
        const x = step.cell.x, y = step.cell.y;
        const z = LEVEL_MOD.getTopZ(x, y);
        if (z == null) continue;
        const p = iso(x + 0.5, y + 0.5, z);
        if (i === 0) {
          const inset = 0.075;
          const pts = [
            iso(x + inset, y + inset, z), iso(x + 1 - inset, y + inset, z),
            iso(x + 1 - inset, y + 1 - inset, z), iso(x + inset, y + 1 - inset, z)
          ];
          ctx.save();
          ctx.shadowColor = 'rgba(255,188,72,.92)';
          ctx.shadowBlur = 13 + 4 * pulse;
          polyPath(ctx, pts);
          ctx.fillStyle = 'rgba(255,203,98,' + (0.16 + 0.08 * pulse) + ')';
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = 'rgba(255,228,162,' + (0.82 + 0.16 * pulse) + ')';
          ctx.stroke();
          ctx.restore();

          const inset2 = 0.16;
          const pts2 = [
            iso(x + inset2, y + inset2, z), iso(x + 1 - inset2, y + inset2, z),
            iso(x + 1 - inset2, y + 1 - inset2, z), iso(x + inset2, y + 1 - inset2, z)
          ];
          polyPath(ctx, pts2);
          ctx.strokeStyle = 'rgba(255,248,226,.28)';
          ctx.lineWidth = 1.1;
          ctx.stroke();

          const inC = 0.22;
          const corners = [
            { a: iso(x + inC, y + inC + 0.1, z), b: iso(x + inC, y + inC, z), c: iso(x + inC + 0.1, y + inC, z) },
            { a: iso(x + 1 - inC - 0.1, y + inC, z), b: iso(x + 1 - inC, y + inC, z), c: iso(x + 1 - inC, y + inC + 0.1, z) },
            { a: iso(x + 1 - inC, y + 1 - inC - 0.1, z), b: iso(x + 1 - inC, y + 1 - inC, z), c: iso(x + 1 - inC - 0.1, y + 1 - inC, z) },
            { a: iso(x + inC + 0.1, y + 1 - inC, z), b: iso(x + inC, y + 1 - inC, z), c: iso(x + inC, y + 1 - inC - 0.1, z) }
          ];
          ctx.strokeStyle = 'rgba(255,244,214,.92)';
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          for (const cor of corners) {
            ctx.beginPath();
            ctx.moveTo(cor.a.x, cor.a.y);
            ctx.lineTo(cor.b.x, cor.b.y);
            ctx.lineTo(cor.c.x, cor.c.y);
            ctx.stroke();
          }

          const dv = step.key === 'D' ? [AX.x, AX.y] : step.key === 'S' ? [AY.x, AY.y] : step.key === 'A' ? [-AX.x, -AX.y] : [-AY.x, -AY.y];
          const angle = Math.atan2(dv[1], dv[0]);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(angle);
          const ph = (now * 0.0017) % 1;
          for (let k = 0; k < 3; k++) {
            const tt = (ph + k / 3) % 1;
            const along = -16 + tt * 32;
            const a = Math.sin(Math.PI * tt);
            ctx.strokeStyle = 'rgba(255,249,230,' + (0.18 + 0.8 * a) + ')';
            ctx.lineWidth = 2.8;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(along - 5, -6.2);
            ctx.lineTo(along + 3, 0);
            ctx.lineTo(along - 5, 6.2);
            ctx.stroke();
          }
          ctx.restore();
        } else {
          const a = Math.max(0.32, 0.72 - (i - 1) * 0.06);
          const pp = 0.5 + 0.5 * Math.sin(now * 0.004 - i * 0.7);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(Math.PI / 4);
          ctx.shadowColor = 'rgba(255,194,84,.85)';
          ctx.shadowBlur = 8;
          rr(ctx, -2.8, -2.8, 5.6, 5.6, 1.2);
          ctx.fillStyle = 'rgba(255,216,130,' + (a * (0.72 + 0.22 * pp)) + ')';
          ctx.fill();
          ctx.restore();
          ctx.save();
          ctx.strokeStyle = 'rgba(255,228,168,' + (a * 0.52) + ')';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 7 + 1.5 * pp, 0, TAU);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    drawBeaconOverlay(ctx, state, now) {
      if (!state.hintsEnabled) return;
      if (state.stepIndex >= LEVEL.tutorial.length || state.phase === 'falling' || state.phase === 'drowning') return;
      const path = state.guidePath || [];
      if (!path.length) return;
      const step = path[0];
      const z = LEVEL_MOD.getTopZ(step.cell.x, step.cell.y);
      if (z == null) return;
      const p = iso(step.cell.x + 0.5, step.cell.y + 0.5, z);
      const bob = Math.sin(now * 0.0034) * 3.2;
      const pinY = p.y - 52 + bob;

      const beam = ctx.createLinearGradient(0, p.y - 14, 0, pinY);
      beam.addColorStop(0, 'rgba(255,214,126,.62)');
      beam.addColorStop(0.55, 'rgba(255,214,126,.22)');
      beam.addColorStop(1, 'rgba(255,214,126,0)');
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = beam;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 14);
      ctx.lineTo(p.x, pinY);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(p.x, pinY);
      ctx.rotate(Math.PI / 4 + Math.sin(now * 0.0018) * 0.14);
      ctx.shadowColor = 'rgba(255,190,76,.95)';
      ctx.shadowBlur = 15;
      const g = ctx.createLinearGradient(-7, -7, 7, 7);
      g.addColorStop(0, '#fff8da');
      g.addColorStop(0.5, '#ffd36e');
      g.addColorStop(1, '#cf8c2c');
      rr(ctx, -6.2, -6.2, 12.4, 12.4, 2.3);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(72,45,14,.82)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }

    drawGoalOverlay(ctx, state, now, pv) {
      const goalZ = LEVEL_MOD.getTopZ(LEVEL.goal.x, LEVEL.goal.y);
      const c = iso(LEVEL.goal.x + 0.5, LEVEL.goal.y + 0.5, goalZ == null ? 0 : goalZ);
      const playerOnGoal = state.player.x === LEVEL.goal.x && state.player.y === LEVEL.goal.y && !pv.falling;
      ctx.save();
      /* 光柱 */
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const bg = ctx.createLinearGradient(0, c.y - 106, 0, c.y + 4);
      bg.addColorStop(0, 'rgba(255,214,120,0)');
      bg.addColorStop(0.55, 'rgba(255,214,120,.11)');
      bg.addColorStop(1, 'rgba(255,224,150,.27)');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.moveTo(c.x - 16, c.y + 2);
      ctx.lineTo(c.x + 16, c.y + 2);
      ctx.lineTo(c.x + 21, c.y - 106);
      ctx.lineTo(c.x - 21, c.y - 106);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      if (!playerOnGoal) {
        const gy = c.y - 54 + Math.sin(now * 0.003) * 4;
        ctx.save();
        ctx.translate(c.x, gy);
        ctx.rotate(Math.PI / 4 + Math.sin(now * 0.0012) * 0.16);
        ctx.shadowColor = 'rgba(255,206,100,.95)';
        ctx.shadowBlur = 16;
        const gg = ctx.createLinearGradient(-8, -8, 8, 8);
        gg.addColorStop(0, '#fff8da');
        gg.addColorStop(0.5, '#ffd36e');
        gg.addColorStop(1, '#d8952f');
        rr(ctx, -6.8, -6.8, 13.6, 13.6, 2.7);
        ctx.fillStyle = gg;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(86,54,18,.82)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }

      for (let i = 0; i < 4; i++) {
        const ang = now * 0.0012 + i * Math.PI / 2;
        const sx = c.x + Math.cos(ang) * (29 + i * 2.6);
        const sy = c.y - 31 + Math.sin(ang) * 13;
        ctx.fillStyle = 'rgba(255,246,214,' + (0.3 + 0.36 * Math.sin(now * 0.004 + i)) + ')';
        ctx.beginPath();
        ctx.arc(sx, sy, 1.5 + (i % 2) * 0.7, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    drawStarOverlay(ctx, state, now) {
      if (state.starCollected || state.finished) return;
      const sx = LEVEL.star.x, sy = LEVEL.star.y;
      const sz = LEVEL_MOD.getTopZ(sx, sy);
      if (sz == null) return;
      this.starVisible = true;

      const c = iso(sx + 0.5, sy + 0.5, sz);
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0034);
      const bob = Math.sin(now * 0.0036) * 3.4;
      const starY = c.y - 50 + bob;

      ctx.save();
      ellipseGlow(ctx, c.x, c.y + 1, 56, 30, [255, 212, 114], 0.17 + 0.05 * pulse);
      this.drawTopRing(ctx, sx + 0.5, sy + 0.5, sz, 0.37, [255, 224, 144], 0.78 + 0.16 * pulse, 2.1);
      this.drawTopRing(ctx, sx + 0.5, sy + 0.5, sz, 0.45, [126, 235, 228], 0.42, 1.3, [4, 5], -now * 0.007);

      /* 从地面升起的柔和光柱 */
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const beam = ctx.createLinearGradient(0, c.y - 4, 0, starY);
      beam.addColorStop(0, 'rgba(126,235,228,.28)');
      beam.addColorStop(0.55, 'rgba(255,215,128,.16)');
      beam.addColorStop(1, 'rgba(255,215,128,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(c.x - 11, c.y + 1);
      ctx.lineTo(c.x + 11, c.y + 1);
      ctx.lineTo(c.x + 5.5, starY + 4);
      ctx.lineTo(c.x - 5.5, starY + 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      /* 环绕星屑 */
      for (let i = 0; i < 4; i++) {
        const ang = now * 0.0017 + i * Math.PI / 2;
        const px = c.x + Math.cos(ang) * (23 + i * 2.2);
        const py = c.y - 42 + Math.sin(ang) * 13 + bob * 0.4;
        const tw = 0.45 + 0.55 * Math.sin(now * 0.004 + i * 1.3);
        ctx.fillStyle = 'rgba(255,240,180,' + (0.32 + 0.48 * tw) + ')';
        starPath(ctx, px, py, 2.7 + (i % 2) * 0.9, 1.0, 4, ang);
        ctx.fill();
      }

      /* 浮空五角星本体 */
      ctx.save();
      ctx.translate(c.x, starY);
      ctx.rotate(Math.sin(now * 0.0015) * 0.15);
      ctx.shadowColor = 'rgba(255,206,96,.98)';
      ctx.shadowBlur = 20;
      const g = ctx.createLinearGradient(-14, -17, 15, 16);
      g.addColorStop(0, '#fffbe8');
      g.addColorStop(0.45, '#ffe27d');
      g.addColorStop(1, '#df9b2e');
      starPath(ctx, 0, 0, 16.5, 7.4, 5, -Math.PI / 2);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(86,55,17,.9)';
      ctx.lineWidth = 1.9;
      ctx.lineJoin = 'round';
      ctx.stroke();
      starPath(ctx, 0, 0, 8.2, 3.6, 5, -Math.PI / 2);
      ctx.fillStyle = 'rgba(255,255,238,.5)';
      ctx.fill();
      ctx.restore();

      ctx.restore();
    }

    drawKeyOverlay(ctx, state, now) {
      const taken = state.keysTaken || [];
      for (const key of LEVEL.keys) {
        if (taken.indexOf(key.id) >= 0) continue;
        const kz = LEVEL_MOD.getTopZ(key.x, key.y);
        if (kz == null) continue;
        this.keysVisible.push(key.id);
        const palette = LEVEL_MOD.KEY_COLORS[key.color] || LEVEL_MOD.KEY_COLORS.violet;
        const c = iso(key.x + 0.5, key.y + 0.5, kz);
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.0038);
        const bob = Math.sin(now * 0.004 + 1.3) * 3.2;
        const keyY = c.y - 38 + bob;

        ctx.save();
        ellipseGlow(ctx, c.x, c.y + 1, 50, 27, palette.rgb, 0.18 + 0.05 * pulse);
        this.drawTopRing(ctx, key.x + 0.5, key.y + 0.5, kz, 0.36, palette.light, 0.66 + 0.16 * pulse, 1.9);
        this.drawTopRing(ctx, key.x + 0.5, key.y + 0.5, kz, 0.44, palette.rgb, 0.4, 1.2, [4, 5], -now * 0.007);

        /* 从地面升起的一束同色微光 */
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const beam = ctx.createLinearGradient(0, c.y - 4, 0, keyY);
        beam.addColorStop(0, rgb(palette.rgb, 0.26));
        beam.addColorStop(0.6, rgb(palette.rgb, 0.12));
        beam.addColorStop(1, rgb(palette.rgb, 0));
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(c.x - 9, c.y + 1);
        ctx.lineTo(c.x + 9, c.y + 1);
        ctx.lineTo(c.x + 5, keyY + 3);
        ctx.lineTo(c.x - 5, keyY + 3);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.translate(c.x, keyY);
        ctx.rotate(-0.55 + Math.sin(now * 0.0016) * 0.1);
        ctx.scale(1.02, 1.02);
        const path = function () {
          ctx.beginPath();
          ctx.arc(-7.2, 0, 5.2, 0, TAU);
          ctx.moveTo(-2.1, 0); ctx.lineTo(11, 0);
          ctx.moveTo(6.4, 0); ctx.lineTo(6.4, 5.2);
          ctx.moveTo(9.8, 0); ctx.lineTo(9.8, 4.2);
        };
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = palette.glowCss;
        ctx.shadowBlur = 14;
        ctx.strokeStyle = 'rgba(17, 9, 30, 0.88)';
        ctx.lineWidth = 7.2;
        path(); ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = rgb(palette.light, 1);
        ctx.lineWidth = 4.2;
        path(); ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(-8.2, -1.3, 3.7, Math.PI * 0.95, Math.PI * 1.55);
        ctx.stroke();
        ctx.restore();

        ctx.restore();
      }
    }

    /* 第四关拾取物：未拾取时在 (2,6) 悬浮显示“弓 + 箭筒”，拾取后不再绘制。 */
    drawBowPickupOverlay(ctx, state, now) {
      if (!LEVEL.bow || !LEVEL.bowPickup || state.bowOwned || state.finished) return;
      const pickup = LEVEL.bowPickup;
      const z = LEVEL_MOD.getTopZ(pickup.x, pickup.y);
      if (z == null) return;
      const c = iso(pickup.x + 0.5, pickup.y + 0.5, z);
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0036);
      const bob = Math.sin(now * 0.0042 + 0.8) * 3.0;
      const iconY = c.y - 42 + bob;

      ctx.save();
      ellipseGlow(ctx, c.x, c.y + 1, 56, 30, [255, 188, 92], 0.22 + 0.06 * pulse);
      this.drawTopRing(ctx, pickup.x + 0.5, pickup.y + 0.5, z, 0.4, [255, 222, 146], 0.86 + 0.12 * pulse, 2.1);
      this.drawTopRing(ctx, pickup.x + 0.5, pickup.y + 0.5, z, 0.48, [126, 235, 228], 0.44, 1.3, [4, 5], -now * 0.007);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const beam = ctx.createLinearGradient(0, c.y - 4, 0, iconY + 4);
      beam.addColorStop(0, 'rgba(255,191,92,.30)');
      beam.addColorStop(0.6, 'rgba(255,210,128,.14)');
      beam.addColorStop(1, 'rgba(255,210,128,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(c.x - 11, c.y + 1);
      ctx.lineTo(c.x + 11, c.y + 1);
      ctx.lineTo(c.x + 5.5, iconY + 5);
      ctx.lineTo(c.x - 5.5, iconY + 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(c.x, iconY);
      ctx.rotate(Math.sin(now * 0.0014) * 0.07);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(255,166,66,.9)';
      ctx.shadowBlur = 12;

      /* 背后的箭筒与三支箭羽 */
      ctx.save();
      ctx.translate(9, -2);
      ctx.rotate(0.28);
      ctx.strokeStyle = 'rgba(52,30,14,.95)';
      ctx.lineWidth = 2.0;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 3.1, -9);
        ctx.lineTo(i * 3.1, -19);
        ctx.stroke();
      }
      ctx.strokeStyle = '#f4d38e';
      ctx.lineWidth = 1.1;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 3.1, -12);
        ctx.lineTo(i * 3.1, -19);
        ctx.stroke();
      }
      rr(ctx, -6, -10, 12, 23, 3.4);
      ctx.fillStyle = '#9d6533';
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffe0a2';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(77,42,18,.8)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-5, -4); ctx.lineTo(5, -4);
      ctx.moveTo(-5, 5); ctx.lineTo(5, 5);
      ctx.stroke();
      ctx.restore();

      /* 弓身、弓弦与搭在弦上的箭 */
      ctx.shadowBlur = 10;
      ctx.strokeStyle = 'rgba(56,32,14,.96)';
      ctx.lineWidth = 5.2;
      ctx.beginPath();
      ctx.moveTo(-9, 15);
      ctx.bezierCurveTo(-21, 4, -19, -11, 1, -19);
      ctx.stroke();
      ctx.strokeStyle = '#ffd27f';
      ctx.lineWidth = 2.7;
      ctx.beginPath();
      ctx.moveTo(-9, 15);
      ctx.bezierCurveTo(-21, 4, -19, -11, 1, -19);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(237,247,255,.86)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-9, 15); ctx.lineTo(1, -19);
      ctx.stroke();
      ctx.strokeStyle = '#fff4d8';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(-15, 13); ctx.lineTo(15, -15);
      ctx.stroke();
      ctx.fillStyle = '#ffe6ae';
      ctx.beginPath();
      ctx.moveTo(20, -20); ctx.lineTo(9.2, -15.2); ctx.lineTo(15.2, -9.2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      /* 指向拾取格的三角标记 */
      ctx.save();
      ctx.fillStyle = 'rgba(255,218,143,.95)';
      ctx.beginPath();
      ctx.moveTo(c.x - 4.2, iconY + 19);
      ctx.lineTo(c.x + 4.2, iconY + 19);
      ctx.lineTo(c.x, iconY + 24.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.restore();
    }

    /* ---------------- 第四关：瞄准预览与飞行箭矢 ---------------- */

    arrowStateOptions(state) {
      return {
        maxRange: state.aim.range,
        waters: state.waters || [],
        openDoors: LEVEL.doors.filter((d) => this.isDoorOpen(state, d.id)).map((d) => d.id),
        unlockedLocks: state.unlockedLocks || {},
        heldKeyColors: [],
        box: state.box ? { x: state.box.x, y: state.box.y } : null
      };
    }

    arrowCellPoint(cell) {
      const base = LEVEL_MOD.getTopZ(cell.x, cell.y);
      const z = (base == null ? 0 : base) + (cell.wet ? cell.waterVolume + 0.16 : 0.38);
      return iso(cell.x + 0.5, cell.y + 0.5, z);
    }

    arrowBlockedPoint(impact) {
      const base = LEVEL_MOD.getTopZ(impact.x, impact.y);
      const z = (base == null ? 0.7 : base) + 0.5;
      return iso(impact.x + 0.5, impact.y + 0.5, z);
    }

    drawAimHead(ctx, x, y, angle, color, size, alpha) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.globalAlpha *= alpha;
      ctx.shadowColor = rgb(color, 0.95);
      ctx.shadowBlur = 11;
      ctx.fillStyle = rgb(color, 1);
      ctx.beginPath();
      ctx.moveTo(1, 0);
      ctx.lineTo(-size, -size * 0.55);
      ctx.lineTo(-size * 0.68, 0);
      ctx.lineTo(-size, size * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    drawAimOverlay(ctx, state, now) {
      if (!LEVEL.bow || !state.aim || !state.aim.active) return;
      if (state.phase !== 'idle' || state.modal || state.finished) return;
      if (state.arrowsLeft <= 0) return;
      const trace = LEVEL_MOD.traceArrow(
        { x: state.player.x, y: state.player.y },
        state.aim.dirKey,
        this.arrowStateOptions(state)
      );
      if (!trace) return;
      const points = [];
      const baseStart = LEVEL_MOD.getTopZ(state.player.x, state.player.y);
      const start = iso(state.player.x + 0.5, state.player.y + 0.5, (baseStart == null ? 0 : baseStart) + 0.5);
      points.push({ x: start.x, y: start.y, lit: trace.fireAtLaunch, kind: 'origin', cell: null });
      for (const cell of trace.cells) {
        const p = this.arrowCellPoint(cell);
        points.push({
          x: p.x, y: p.y, lit: cell.litAfter,
          kind: cell.wet ? 'water' : (cell.torch ? 'torch' : 'path'), cell: cell
        });
      }
      const impact = trace.impact;
      const hasBlockPoint = impact && impact.reason !== 'range' && impact.reason !== 'water';
      if (hasBlockPoint) {
        const p = this.arrowBlockedPoint(impact);
        points.push({ x: p.x, y: p.y, lit: !!impact.lit, kind: 'blocked' });
      }
      if (points.length < 2) return;
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.007);

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        const blocked = b.kind === 'blocked';
        const color = blocked
          ? (b.lit ? [255, 150, 92] : [170, 202, 222])
          : (b.lit ? [255, 175, 80] : [137, 225, 246]);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = rgb(color, 0.12 + 0.05 * pulse);
        ctx.lineWidth = 8.5;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();
        ctx.save();
        ctx.strokeStyle = rgb(color, 0.9);
        ctx.lineWidth = 2.1;
        ctx.setLineDash(blocked ? [2.5, 4] : [7, 5.5]);
        ctx.lineDashOffset = -now * 0.028;
        ctx.shadowColor = rgb(color, 0.7);
        ctx.shadowBlur = 6;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();
      }

      /* 每经过一格画一个小菱形刻度，最多 3 格一眼可数；火炬格额外画一枚小火焰。 */
      for (let i = 1; i < points.length; i++) {
        const p = points[i];
        const color = p.kind === 'blocked'
          ? (p.lit ? [255, 150, 92] : [170, 202, 222])
          : (p.lit ? [255, 181, 88] : [142, 228, 248]);
        if (p.kind === 'path' || p.kind === 'torch') {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(Math.PI / 4);
          ctx.shadowColor = rgb(color, .9);
          ctx.shadowBlur = 8;
          rr(ctx, -2.7, -2.7, 5.4, 5.4, 1.2);
          ctx.fillStyle = rgb(color, .95);
          ctx.fill();
          ctx.restore();
          if (p.kind === 'torch') {
            ctx.save();
            ctx.translate(p.x, p.y - 8);
            ctx.shadowColor = 'rgba(255,132,50,.95)';
            ctx.shadowBlur = 10;
            ctx.fillStyle = '#ffb04a';
            ctx.beginPath();
            ctx.moveTo(0, -6);
            ctx.bezierCurveTo(4, -2, 4, 3, 0, 4);
            ctx.bezierCurveTo(-4, 3, -4, -2, 0, -6);
            ctx.fill();
            ctx.fillStyle = '#fff2c2';
            ctx.beginPath();
            ctx.ellipse(0, 1, 1.5, 2.3, 0, 0, TAU);
            ctx.fill();
            ctx.restore();
          }
        } else if (p.kind === 'water') {
          ctx.save();
          const color2 = p.lit ? [255, 169, 84] : [158, 233, 252];
          ctx.strokeStyle = rgb(color2, 0.9);
          ctx.lineWidth = 2;
          ctx.shadowColor = rgb(color2, .8);
          ctx.shadowBlur = 8;
          this.tracePlanarEllipse(ctx, { x: p.x, y: p.y }, 0.42 + 0.04 * pulse, 0.42 + 0.04 * pulse, 32);
          ctx.stroke();
          ctx.setLineDash([4, 4]);
          ctx.globalAlpha *= 0.65;
          this.tracePlanarEllipse(ctx, { x: p.x, y: p.y }, 0.56 + 0.05 * pulse, 0.56 + 0.05 * pulse, 32);
          ctx.stroke();
          ctx.restore();
        } else if (p.kind === 'blocked') {
          ctx.save();
          ctx.strokeStyle = rgb(color, .9);
          ctx.lineWidth = 2.2;
          ctx.shadowColor = rgb(color, .75);
          ctx.shadowBlur = 7;
          ctx.beginPath();
          ctx.moveTo(p.x - 5, p.y - 5); ctx.lineTo(p.x + 5, p.y + 5);
          ctx.moveTo(p.x + 5, p.y - 5); ctx.lineTo(p.x - 5, p.y + 5);
          ctx.stroke();
          ctx.restore();
        }
      }

      const last = points[points.length - 1];
      const prev = points[points.length - 2];
      const angle = Math.atan2(last.y - prev.y, last.x - prev.x);
      const headColor = last.kind === 'blocked'
        ? (last.lit ? [255, 150, 92] : [170, 202, 222])
        : (last.lit ? [255, 207, 128] : [188, 242, 255]);
      this.drawAimHead(ctx, last.x, last.y, angle, headColor, 9, 0.96);
      ctx.restore();
    }

    drawShotOverlay(ctx, state, now) {
      const shot = state.shot;
      if (!shot) return;
      const t = clamp01((now - shot.start) / Math.max(1, shot.dur));
      const points = [];
      const baseStart = LEVEL_MOD.getTopZ(state.player.x, state.player.y);
      const start = iso(state.player.x + 0.5, state.player.y + 0.5, (baseStart == null ? 0 : baseStart) + 0.5);
      points.push({ x: start.x, y: start.y, lit: !!shot.fireAtLaunch });
      for (const cell of (shot.cells || [])) {
        const p = this.arrowCellPoint(cell);
        points.push({ x: p.x, y: p.y, lit: !!cell.litAfter });
      }
      if (shot.impact && shot.impact.reason !== 'range' && shot.impact.reason !== 'water') {
        const p = this.arrowBlockedPoint(shot.impact);
        points.push({ x: p.x, y: p.y, lit: !!shot.impact.lit });
      }
      if (points.length < 2) return;

      const segs = [];
      let total = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        const len = Math.max(0.001, Math.hypot(b.x - a.x, b.y - a.y));
        segs.push({ a: a, b: b, len: len, start: total, lit: !!b.lit });
        total += len;
      }
      const locate = function (tt) {
        const dist = clamp01(tt) * total;
        for (const seg of segs) {
          if (dist <= seg.start + seg.len + 1e-6) {
            const k = clamp01((dist - seg.start) / seg.len);
            return {
              x: lerp(seg.a.x, seg.b.x, k), y: lerp(seg.a.y, seg.b.y, k),
              angle: Math.atan2(seg.b.y - seg.a.y, seg.b.x - seg.a.x), lit: seg.lit
            };
          }
        }
        const last = segs[segs.length - 1];
        return { x: last.b.x, y: last.b.y, angle: Math.atan2(last.b.y - last.a.y, last.b.x - last.a.x), lit: last.lit };
      };
      const pos = locate(t);

      ctx.save();
      if (pos.lit) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let j = 1; j <= 5; j++) {
          const tail = locate(Math.max(0, t - j * 0.028));
          const a = 0.34 * (1 - j / 6);
          ellipseGlow(ctx, tail.x, tail.y, 10 - j * 0.8, 8 - j * 0.6, [255, 142, 52], a);
        }
        ellipseGlow(ctx, pos.x + 6, pos.y, 17, 13, [255, 124, 38], 0.28);
        ctx.restore();
      }
      ctx.translate(pos.x, pos.y);
      ctx.rotate(pos.angle);
      const edge = pos.lit ? [255, 132, 48] : [72, 111, 144];
      const body = pos.lit ? [255, 225, 156] : [222, 238, 250];
      ctx.shadowColor = pos.lit ? 'rgba(255, 136, 44, .98)' : 'rgba(120, 196, 232, .55)';
      ctx.shadowBlur = pos.lit ? 15 : 7;
      ctx.strokeStyle = rgb(edge, 1);
      ctx.lineWidth = 3.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-15, 0);
      ctx.lineTo(8, 0);
      ctx.stroke();
      ctx.strokeStyle = rgb(body, 1);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(-14, -0.6);
      ctx.lineTo(7, -0.6);
      ctx.stroke();
      ctx.fillStyle = rgb(body, 1);
      ctx.beginPath();
      ctx.moveTo(19, 0);
      ctx.lineTo(7, -4.4);
      ctx.lineTo(10, 0);
      ctx.lineTo(7, 4.4);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = rgb(edge, 1);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-14, -4.2);
      ctx.lineTo(-8.5, 0);
      ctx.lineTo(-14, 4.2);
      ctx.moveTo(-16, -0.4);
      ctx.lineTo(-11, 0);
      ctx.lineTo(-16, 0.4);
      ctx.stroke();
      if (pos.lit) {
        ctx.shadowBlur = 0;
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(255, 170, 72, .82)';
        ctx.beginPath();
        ctx.arc(12, 0, 4.2 + Math.sin(now * 0.024) * 0.7, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 248, 212, .95)';
        ctx.beginPath();
        ctx.arc(14, 0, 2.0, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    /* ---------------- 角色 ---------------- */

    computePlayerView(state, now) {
      const p = state.player;
      const curZ = LEVEL_MOD.getTopZ(p.x, p.y);
      const view = {
        x: p.x + 0.5, y: p.y + 0.5,
        z: curZ == null ? 0 : curZ,
        facing: p.facing, moving: false, stride: 0, hop: 0,
        rot: 0, scale: 0.9, alpha: 1, falling: false, fallT: 0, drowning: false, drownT: 0, spawnE: null
      };

      if (p.anim) {
        const t = clamp01((now - p.anim.start) / p.anim.dur);
        const e = easeInOutCubic(t);
        view.x = lerp(p.anim.fromX + 0.5, p.anim.toX + 0.5, e);
        view.y = lerp(p.anim.fromY + 0.5, p.anim.toY + 0.5, e);
        view.z = lerp(p.anim.fromZ, p.anim.toZ, e);
        view.moving = t < 1;
        view.stride = Math.sin(t * Math.PI * 2);
        view.hop = Math.sin(Math.PI * t) * 2.4;
      } else if (p.bump) {
        const t = clamp01((now - p.bump.start) / p.bump.dur);
        const off = Math.sin(Math.PI * t) * 0.16;
        const d = DIRS[p.bump.dir];
        view.x -= d.dx * off;
        view.y -= d.dy * off;
      }

      if (state.phase === 'falling' && state.fall) {
        const f = state.fall;
        const t = clamp01((now - f.start) / f.dur);
        const mt = clamp01(t / 0.26);
        const em = easeOutQuad(mt);
        view.x = lerp(f.fromX + 0.5, f.toX + 0.5, em);
        view.y = lerp(f.fromY + 0.5, f.toY + 0.5, em);
        const ft = clamp01((t - 0.2) / 0.8);
        view.z = f.fromZ - easeInQuad(ft) * 4.2;
        view.falling = true;
        view.fallT = t;
        view.moving = false;
        view.stride = 0;
        view.hop = 0;
        view.facing = f.dir;
        view.rot = ft * 0.9 * (f.dir === 'A' ? -1 : 1);
        view.alpha = 1 - smoothstep(0.62, 1, t);
        view.scale = 0.9 * (1 - 0.36 * ft);
      }

      if (state.phase === 'drowning' && state.drown) {
        const f = state.drown;
        const t = clamp01((now - f.start) / f.dur);
        const mt = clamp01(t / 0.36);
        const em = easeOutQuad(mt);
        view.x = lerp(f.fromX + 0.5, f.toX + 0.5, em);
        view.y = lerp(f.fromY + 0.5, f.toY + 0.5, em);
        const fromZ = f.fromZ == null ? 0 : f.fromZ;
        const surfaceZ = f.surfaceZ == null ? 0 : f.surfaceZ;
        view.z = lerp(fromZ, surfaceZ, em) - easeInQuad(clamp01((t - 0.18) / 0.82)) * 0.62;
        view.facing = f.dir;
        view.moving = false;
        view.stride = 0;
        view.hop = 0;
        view.drowning = true;
        view.drownT = t;
        view.rot = Math.sin(t * Math.PI * 4) * 0.13 * (1 - t);
        view.alpha = 1 - smoothstep(0.62, 1, t);
        view.scale = 0.9 * (1 - 0.22 * clamp01((t - 0.18) / 0.82));
      }

      if (p.spawn && state.phase === 'idle') {
        const e = clamp01((now - p.spawn.start) / p.spawn.dur);
        if (e < 1) view.spawnE = e;
      }
      return view;
    }

    playerRectFor(pv) {
      const foot = iso(pv.x, pv.y, pv.z);
      return { x: foot.x - 22, y: foot.y - 68 - Math.max(0, pv.hop), w: 44, h: 80 };
    }

    drawPlayer(ctx, state, now, pv) {
      const bandKey = state.layerKey;
      const theme = THEMES[bandKey] || THEMES.middle;
      const foot = iso(pv.x, pv.y, pv.z);
      const falling = pv.falling;
      const drowning = pv.drowning;

      /* 地面暖光、阴影与定位环 */
      const shadow = falling ? iso(pv.x, pv.y, 0) : foot;
      ctx.save();
      ctx.globalAlpha = (falling ? (1 - pv.fallT * 0.55) : (drowning ? (1 - pv.drownT * 0.3) : 1)) * pv.alpha;
      ellipseGlow(ctx, shadow.x, shadow.y + 1, 62, 32, [255, 208, 128], falling ? 0.07 : 0.15);
      ctx.fillStyle = 'rgba(0,0,0,.46)';
      ctx.beginPath();
      const shScale = falling ? 1 - pv.fallT * 0.6 : (drowning ? 1 - pv.drownT * 0.4 : 1);
      ctx.ellipse(shadow.x, shadow.y + 1, 19 * shScale, 9.5 * shScale, 0, 0, TAU);
      ctx.fill();
      ctx.restore();

      if (!falling && !drowning) {
        const ringPulse = 0.5 + 0.5 * Math.sin(now * 0.003);
        this.drawTopRing(ctx, pv.x, pv.y, pv.z, 0.33, theme.rimRgb, 0.38 + 0.16 * ringPulse, 1.7);
        ctx.save();
        ctx.strokeStyle = rgb(theme.accentRgb, 0.5 + 0.2 * ringPulse);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(foot.x, foot.y + 1, 21, 11, 0, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      if (pv.spawnE != null && pv.spawnE < 1) {
        const e = pv.spawnE;
        ctx.save();
        ctx.globalAlpha = (1 - e) * 0.6 * pv.alpha;
        ctx.strokeStyle = rgb(theme.rimRgb, 1);
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.ellipse(foot.x, foot.y + 2, 15 + e * 38, (15 + e * 38) * 0.5, 0, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      const breath = (falling || drowning) ? 0 : Math.sin(now * 0.0025) * 0.7;
      let view = 'side';
      if (pv.facing === 'S') view = 'front';
      else if (pv.facing === 'W') view = 'back';

      ctx.save();
      ctx.translate(foot.x, foot.y - pv.hop - breath);
      ctx.rotate(pv.rot);
      ctx.scale(pv.scale * 1.02, pv.scale * 1.02);
      ctx.globalAlpha *= pv.alpha;
      if (pv.facing === 'A') ctx.scale(-1, 1);
      CH.drawExplorer(ctx, view, { time: now, moving: pv.moving, stride: pv.stride });
      ctx.restore();

      if (falling) {
        for (let i = 0; i < 4; i++) {
          const a = 0.36 * (1 - pv.fallT) * (1 - i * 0.18);
          ctx.fillStyle = 'rgba(134,232,236,' + Math.max(0, a) + ')';
          ctx.beginPath();
          ctx.arc(foot.x + Math.sin(now * 0.02 + i * 2.1) * (8 + i * 4), foot.y - 30 - i * 13, 2.2 - i * 0.3, 0, TAU);
          ctx.fill();
        }
      }
      if (drowning) {
        /* 落水气泡与水面涟漪：角色继续下沉并淡出，随后由状态机送回起点。 */
        const q = pv.drownT;
        const fade = Math.max(0, 1 - q);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 7; i++) {
          const ang = now * 0.0036 + i * 1.7;
          const rr = 12 + i * 3.2;
          const bx = foot.x + Math.cos(ang) * rr;
          const by = foot.y - 16 - i * 4.5 - q * 14 + Math.sin(ang) * 4;
          ctx.fillStyle = 'rgba(186, 236, 255, ' + (0.42 * fade * (1 - i * 0.08)).toFixed(3) + ')';
          ctx.beginPath();
          ctx.arc(bx, by, 2.2 - (i % 3) * 0.55, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    /* ---------------- 点击门后的定位高亮 ---------------- */

    drawInspectPlateIcon(ctx, x, y, main, alt) {
      ctx.save();
      ctx.translate(x, y);
      ctx.shadowColor = rgb(main, 0.92);
      ctx.shadowBlur = 14;
      ctx.fillStyle = 'rgba(6,17,29,.95)';
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, TAU);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = rgb(alt, 0.98);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,229,172,.96)';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(4.2, -4.2);
      ctx.stroke();
      ctx.fillStyle = rgb(alt, 1);
      ctx.beginPath();
      ctx.arc(0, 0, 2.2, 0, TAU);
      ctx.fill();
      ctx.fillStyle = rgb(alt, 0.96);
      ctx.beginPath();
      ctx.moveTo(-4.2, 16); ctx.lineTo(4.2, 16); ctx.lineTo(0, 21.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    drawInspectKeyIcon(ctx, x, y, main, alt, now) {
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = rgb(alt, 0.96);
      ctx.beginPath();
      ctx.moveTo(-4.2, 16); ctx.lineTo(4.2, 16); ctx.lineTo(0, 21.5);
      ctx.closePath();
      ctx.fill();
      ctx.rotate(-0.55 + Math.sin(now * 0.0016) * 0.1);
      ctx.scale(0.86, 0.86);
      const keyPath = function () {
        ctx.beginPath();
        ctx.arc(-7.2, 0, 5.2, 0, TAU);
        ctx.moveTo(-2.1, 0); ctx.lineTo(11, 0);
        ctx.moveTo(6.4, 0); ctx.lineTo(6.4, 5.2);
        ctx.moveTo(9.8, 0); ctx.lineTo(9.8, 4.2);
      };
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = rgb(alt, 0.9);
      ctx.shadowBlur = 14;
      ctx.strokeStyle = 'rgba(17,9,30,.9)';
      ctx.lineWidth = 8;
      keyPath();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = rgb(alt, 1);
      ctx.lineWidth = 4.6;
      keyPath();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.7)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(-8.2, -1.3, 3.5, Math.PI * 0.95, Math.PI * 1.55);
      ctx.stroke();
      ctx.restore();
    }

    drawInspectOverlay(ctx, state, now) {
      const ins = this.inspect;
      if (!ins) return;
      const age = now - ins.start;
      if (age >= ins.duration) {
        this.inspect = null;
        return;
      }
      const fade = Math.min(clamp01(age / 160), clamp01((ins.duration - age) / 600));
      if (fade <= 0.004) return;
      const baseZ = LEVEL_MOD.getTopZ(ins.x, ins.y);
      if (baseZ == null) { this.inspect = null; return; }
      const main = ins.rgb || [255, 210, 118];
      const alt = ins.alt || [126, 241, 228];
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0052);
      const bob = Math.sin(now * 0.0042) * 2.5;
      const doorPoint = iso(ins.x + 0.5, ins.y + 0.5, baseZ + (ins.open ? 0.03 : 1));
      const targets = (ins.targets || []).filter(function (t) {
        return LEVEL_MOD.getTopZ(t.x, t.y) != null;
      });

      /* 从被点击的门到目标的流动虚线引导。 */
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.strokeStyle = rgb(main, 0.52);
      ctx.lineWidth = 1.7;
      ctx.setLineDash([5, 6]);
      ctx.lineDashOffset = -now * 0.022;
      for (const t of targets) {
        const tz = LEVEL_MOD.getTopZ(t.x, t.y);
        const tc = iso(t.x + 0.5, t.y + 0.5, tz + 0.05);
        const lift = Math.min(46, 22 + Math.abs(tc.x - doorPoint.x) * 0.12);
        ctx.beginPath();
        ctx.moveTo(doorPoint.x, doorPoint.y);
        ctx.quadraticCurveTo((doorPoint.x + tc.x) / 2, Math.min(doorPoint.y, tc.y) - lift, tc.x, tc.y);
        ctx.stroke();
      }
      ctx.restore();

      /* 被点击的门本身：关闭时描顶面菱形，打开 / 解锁后描地面门框。 */
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(doorPoint.x, doorPoint.y);
      ctx.shadowColor = rgb(alt, 0.9);
      ctx.shadowBlur = 12;
      ctx.strokeStyle = rgb(alt, 0.94);
      ctx.lineWidth = 2.2;
      if (!ins.open) {
        const s = 1 + 0.035 * Math.sin(now * 0.006);
        const face = this.diamondPolygon(ins.x, ins.y, baseZ + 1);
        ctx.beginPath();
        for (let i = 0; i < face.length; i++) {
          const px = (face[i].x - doorPoint.x) * s;
          const py = (face[i].y - doorPoint.y) * s;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
      ctx.strokeStyle = rgb(main, 0.66 + 0.22 * pulse);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(0, ins.open ? 2 : 7, (ins.open ? 28 : 34) + 2.2 * pulse, (ins.open ? 14 : 17) + pulse, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();

      /* 目标格：扩散光环 + 光柱 + 图形化浮标（压力表徽记 / 同色钥匙），不写文字。 */
      for (const t of targets) {
        const tz = LEVEL_MOD.getTopZ(t.x, t.y);
        const tc = iso(t.x + 0.5, t.y + 0.5, tz);
        const iconY = tc.y - 55 + bob;
        ctx.save();
        ctx.globalAlpha = fade;
        ellipseGlow(ctx, tc.x, tc.y + 1, 58, 31, main, 0.2 + 0.07 * pulse);
        this.drawTopRing(ctx, t.x + 0.5, t.y + 0.5, tz, 0.4 + 0.035 * pulse, alt, 0.95, 2.2);
        this.drawTopRing(ctx, t.x + 0.5, t.y + 0.5, tz, 0.5, main, 0.56, 1.4, [4, 5], -now * 0.008);
        const wave = (now * 0.001) % 1;
        this.drawTopRing(ctx, t.x + 0.5, t.y + 0.5, tz, 0.26 + wave * 0.5, main, 0.62 * (1 - wave), 1.8);

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const beam = ctx.createLinearGradient(0, tc.y - 4, 0, iconY + 5);
        beam.addColorStop(0, rgb(main, 0.3));
        beam.addColorStop(0.55, rgb(main, 0.14));
        beam.addColorStop(1, rgb(main, 0));
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(tc.x - 8, tc.y + 1);
        ctx.lineTo(tc.x + 8, tc.y + 1);
        ctx.lineTo(tc.x + 5, iconY + 5);
        ctx.lineTo(tc.x - 5, iconY + 5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        if (ins.kind === 'lock') {
          if (t.showIcon !== false) {
            if (t.ghost) ctx.globalAlpha = fade * 0.62;
            this.drawInspectKeyIcon(ctx, tc.x, iconY, main, alt, now);
          }
        } else {
          this.drawInspectPlateIcon(ctx, tc.x, iconY, main, alt);
        }
        ctx.restore();
      }
    }

  }

  global.MazeRenderer = MazeRenderer;
  global.MazeRendererConst = {
    SCENE_W: SCENE_W, SCENE_H: SCENE_H, W: W, H: H, V: V, HALF_V: HALF_V,
    ORIGIN_X: ORIGIN_X, ORIGIN_Y: ORIGIN_Y, DEPTH_Z: DEPTH_Z,
    TILE_SIZE: TILE_SIZE, CAMERA_YAW_DEG: CAMERA_YAW_DEG, CAMERA_YAW: CAMERA_YAW, CAMERA_TILT: CAMERA_TILT,
    AX: { x: AX.x, y: AX.y }, AY: { x: AY.x, y: AY.y }, TOP_W: TOP_W, TOP_H: TOP_H,
    WALL_HEIGHT: 1.0, STAIR_HEIGHT: 0.5,
    BAND_FLOOR_Z: { top: 2.0, middle: 1.0, bottom: 0.0 }
  };
})(window);
