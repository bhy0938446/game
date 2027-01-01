/*
 * 层渊回廊 · 多关卡梯田方块迷宫（v0.9.0）
 *
 * 核心模型（每一关都遵守）：
 *   - 每关是一张独立的网格地形，行段由 LEVEL.bandOrder 动态决定：
 *     第一关 7×5、两层（上层 y=0..2 为 +1、下层 y=3..4 为 0）；
 *     第二关 9×7（上 0..2 +2 / 中 3..5 +1 / 下 6 +0）；
 *     第三关 10×9（上 0..2 +2 / 中 3..6 +1 / 下 7..8 +0）；
 *     第四关 12×11（上 0..3 +2 / 中 4..7 +1 / 下 8..10 +0）。
 *   - 墙体高 1 格；半格台阶高 0.5 格；相邻可走表面的高差必须 ≤ 0.5 格。
 *   - '#' 墙、'.' 地板、's' 半格台阶、'S' 起点、'G' 终点、'*' 地图星星、空格为虚空。
 *   - 第二关新增机关字符：'b' 木箱起点、'p' 压力板、'd' 闸门（关闭时不可通行）。
 *   - 第三关新增锁钥字符：'k' 彩色钥匙、'L' 同色锁门；压力板与闸门扩展为多组，
 *     一把钥匙只能解锁同色锁门并在解锁时消耗。
 *   - 第四关的弓与箭袋不再开局发放，而是放在起点右侧 (2,6) 的拾取物；
 *     走下一步必然拾取并弹出用法教学。长按右键瞄准、左键沿上下左右直线射箭，
 *     最多 3 格；站在火炬上或箭穿过火炬时箭带火；火箭每次按“命中格 → 上下左右邻格”
 *     的次序最多蒸发 1 格水；任何一格仍有水时踏入会溺水并回到起点。
 *   - v0.8.1：瞄准可指定第 1～3 格落点，箭不必飞满 3 格；箭可飞过中途水格，
 *     落点在水面才触发命中。蒸发后四向连通的水流按地势重新分配，水面保持齐平。
 *
 * 为了让切换关卡时不改变已经加载本文件的游戏 / 渲染模块持有的引用：
 *   - LEVEL 是一个稳定的对象；切关时原地更新它的字段。
 *   - LEVEL.tutorial 和 LEVEL.bands 也保持同一个数组 / 对象引用，只替换内容。
 */
(function (global) {
  'use strict';

  const MAX_COLS = 12;
  const MAX_ROWS = 11;

  const DIRS = {
    W: { dx: 0, dy: -1, arrow: '↑', word: '向上', angle: -Math.PI / 2 },
    D: { dx: 1, dy: 0, arrow: '→', word: '向右', angle: 0 },
    S: { dx: 0, dy: 1, arrow: '↓', word: '向下', angle: Math.PI / 2 },
    A: { dx: -1, dy: 0, arrow: '←', word: '向左', angle: Math.PI }
  };
  const DIR_KEYS = ['D', 'S', 'A', 'W'];
  const STAR_CHAR = '*';
  const BOX_CHAR = 'b';
  const PLATE_CHAR = 'p';
  const DOOR_CHAR = 'd';
  const KEY_CHAR = 'k';
  const LOCK_CHAR = 'L';
  const ARROW_RANGE = 3;
  const WATER_EPS = 1e-6;
  const MAX_EVAPORATION = 1;
  const BOX_TARGETS = new Set(['.', BOX_CHAR, PLATE_CHAR]);
  const WALKABLE = new Set(['.', 'S', 's', 'G', STAR_CHAR, BOX_CHAR, PLATE_CHAR, KEY_CHAR]);
  const MAX_STEP = 0.5;

  /*
   * 彩色钥匙 / 锁门色板：颜色 ID 是规则层比较依据，RGB 与 CSS 值供渲染和小地图共用。
   * 目前关卡使用 violet；crimson / azure 已备好，可在后续关卡或测试中直接引用。
   */
  const KEY_COLORS = {
    violet: {
      name: '紫', css: '#c7a4ff', glowCss: '#b88cff',
      rgb: [190, 149, 255], base: [103, 77, 146], light: [224, 203, 255],
      dark: [55, 36, 88], mortar: [27, 17, 44]
    },
    crimson: {
      name: '赤', css: '#ff9ca6', glowCss: '#ff8e9a',
      rgb: [255, 142, 155], base: [138, 76, 84], light: [255, 211, 216],
      dark: [76, 34, 43], mortar: [37, 16, 21]
    },
    azure: {
      name: '蓝', css: '#8bcaff', glowCss: '#7bc2ff',
      rgb: [139, 202, 255], base: [73, 111, 150], light: [211, 236, 255],
      dark: [35, 62, 92], mortar: [17, 30, 46]
    }
  };

  /* 默认三段梯田：行号自上而下，地板高度依次为 2 / 1 / 0 格方块；第一关可只使用 top / bottom 两层。 */
  const BAND_ORDER = ['top', 'middle', 'bottom'];

  const L1_BANDS = {
    top: {
      key: 'top', code: '上层', floorNo: '上层', name: '石堡上层', tag: '上层',
      fromRow: 0, toRow: 2, floorZ: 1.0,
      hint: '高度 +1 格 · 起点', sub: '上层 · 起点与两段下行台阶',
      void: false, arriveToast: '到达上层 · 沿半格木台阶下到浮空岛'
    },
    bottom: {
      key: 'bottom', code: '下层', floorNo: '下层', name: '浮空下层', tag: '下层',
      fromRow: 3, toRow: 4, floorZ: 0.0,
      hint: '高度 0 格 · 虚空之上', sub: '下层 · 终点与星台悬在虚空之上',
      void: true
    }
  };

  const L2_BANDS = {
    top: {
      key: 'top', code: '上行', floorNo: '上层', name: '高台库房', tag: '上行',
      fromRow: 0, toRow: 2, floorZ: 2.0,
      hint: '高度 +2 格 · 星星', sub: '上层 · 门后的紧凑星阁',
      void: false, arriveToast: '到达上行高台 · 地图星星就在前方'
    },
    middle: {
      key: 'middle', code: '中行', floorNo: '中层', name: '机关工坊', tag: '中行',
      fromRow: 3, toRow: 5, floorZ: 1.0,
      hint: '高度 +1 格 · 机关', sub: '中层 · 紧凑的机关小厅',
      void: false
    },
    bottom: {
      key: 'bottom', code: '下行', floorNo: '第三行', name: '终点地窖', tag: '下行',
      fromRow: 6, toRow: 6, floorZ: 0.0,
      hint: '高度 0 格 · 终点', sub: '下层 · 与星阁上下呼应',
      void: false
    }
  };

  const L3_BANDS = {
    top: {
      key: 'top', code: '上行', floorNo: '上层', name: '钥匙高阁', tag: '上行',
      fromRow: 0, toRow: 2, floorZ: 2.0,
      hint: '高度 +2 格 · 钥匙', sub: '上层 · 穿过 A 闸门后的紧凑高阁',
      void: false, arriveToast: '到达钥匙高阁 · 紫钥匙就在前方'
    },
    middle: {
      key: 'middle', code: '中行', floorNo: '中层', name: '闸门工坊', tag: '中行',
      fromRow: 3, toRow: 6, floorZ: 1.0,
      hint: '高度 +1 格 · 闸门', sub: '中层 · 紧凑的机关大厅',
      void: false
    },
    bottom: {
      key: 'bottom', code: '下行', floorNo: '第三行', name: '双翼星庭', tag: '下行',
      fromRow: 7, toRow: 8, floorZ: 0.0,
      hint: '高度 0 格 · 双翼星庭', sub: '下层 · 左翼取星，右翼通关',
      void: false
    }
  };

  const L4_BANDS = {
    top: {
      key: 'top', code: '上行', floorNo: '上层', name: '炬火星台', tag: '上行',
      fromRow: 0, toRow: 3, floorZ: 2.0,
      hint: '高度 +2 格 · 星台', sub: '上层 · 火炬长廊与星台',
      void: false, arriveToast: '到达炬火星台 · 第二行火炬可站立'
    },
    middle: {
      key: 'middle', code: '中行', floorNo: '中层', name: '试箭长厅', tag: '中行',
      fromRow: 4, toRow: 7, floorZ: 1.0,
      hint: '高度 +1 格 · 起点', sub: '中层 · 起点、火炬与水道上方',
      void: false
    },
    bottom: {
      key: 'bottom', code: '下行', floorNo: '第三行', name: '渡水低庭', tag: '下行',
      fromRow: 8, toRow: 10, floorZ: 0.0,
      hint: '高度 0 格 · 水道终点', sub: '下层 · 两段半水台阶夹着一格水',
      void: false
    }
  };

  /*
   * 第一关 · 新手教程（7 × 5，两层：上层 +1 / 下层 0）
   *   y=0..2 上层 +1，y=3..4 下层 0；y=2 的两格下行台阶顶面 0.5。
   *   起点 (1,1) → 右转 (3,1) → 台阶 (3,2) → 终点 (3,3)；主线 DDSS 共 4 步。
   *   星星在下层右侧浮岛 (5,4)；3★ 路线 DDDDSSS / AAW 共 10 步。
   *   周围空格是虚空；从下层空地踏入虚空会回到台阶底部的终点 (3,3)。
   */
  const L1_GRID = [
    '#######',
    '#S....#',
    '###s#s#',
    '  .G.. ',
    '   ..* '
  ].map(function (row) { return row.split(''); });

  const L1_STAIRS = {
    '3,2': { x: 3, y: 2, topZ: 0.5, kind: 'down', code: '下层', arrow: '↓', label: '半格台阶' },
    '5,2': { x: 5, y: 2, topZ: 0.5, kind: 'down', code: '下层', arrow: '↓', label: '半格台阶' }
  };

  /*
   * 第二关 · 机关工坊（9 × 7，紧凑房间图）
   *   起点 (1,4) 上 / 下 / 左封墙，第一步唯一方向是 D 踩压力板 (2,4)。
   *   木箱 (4,4)，门 (6,4)，门后单列竖廊 x=7；绕到箱右 (5,4) 后向左推 2 次上板。
   *   上行台阶 (7,2) 通向单行上行星阁 (3,1)；下行台阶 (7,5) 通向单行终点 (3,6)。
   *   门是上下两间大厅的唯一入口；星星与终点仍在同一列 x=3。
   */
  const L2_GRID = [
    '#########',
    '#..*....#',
    '#######s#',
    '##....#.#',
    '#Sp.b.d.#',
    '##....#s#',
    '#..G....#'
  ].map(function (row) { return row.split(''); });

  const L2_STAIRS = {
    '7,2': { x: 7, y: 2, topZ: 1.5, kind: 'up', code: '上行', arrow: '↑', label: '半格台阶' },
    '7,5': { x: 7, y: 5, topZ: 0.5, kind: 'down', code: '下行', arrow: '↓', label: '半格台阶' }
  };

  /*
   * 第三关 · 锁钥回廊（10 × 9，紧凑房间图；保留双翼对景）
   *   起点 (1,5) 上 / 下 / 左封墙 → D 推木箱 (2,5) 上 A 板 (3,5) → A 闸门 (6,4) 开启；
   *   经上行台阶 (6,3) 到高阁取紫钥匙 (5,1)；回木箱左侧 (1,5) → DD 把木箱从 A 板推到 B 板 (4,5)
   *   → 从上方绕过木箱进 B 闸门 (5,5) → 下行台阶 (5,6) → 紫色锁门 (5,7) → 观景点 (5,8)。
   *   双翼：星星 (2,8) 与终点 (8,8) 关于 x=5 镜像，距观景点均为 3 步；星星 → 终点 6 步。
   */
  const L3_GRID = [
    '##########',
    '#....k...#',
    '#......###',
    '######s###',
    '##....d###',
    '#Sbppd####',
    '#####s####',
    '#####L####',
    '##*.....G#'
  ].map(function (row) { return row.split(''); });

  const L3_STAIRS = {
    '6,3': { x: 6, y: 3, topZ: 1.5, kind: 'up', code: '上行', arrow: '↑', label: '半格台阶' },
    '5,6': { x: 5, y: 6, topZ: 0.5, kind: 'down', code: '下行', arrow: '↓', label: '半格台阶' }
  };

  /*
   * 第四关 · 炬水渡（12 × 11）
   *
   * 玩家开局获得弓与 99 支箭，需要从起点 (1,6) 前往下行终点 (3,10)。
   * 主线两段半格台阶夹着一格水：
   *   (7,6) 中行火炬格 → (7,7) 向下的台阶（0.5 格高，积 0.5 格水）
   *   → (7,8) 下行地面格（积 1 格水）→ (7,9) 向上的台阶（0.5 格高，积 0.5 格水）
   *   → (7,10) 下行地面。
   * 三处积水的体积为 2 格；台阶上的半格水使水面与中行地面齐平，形成一条齐平的“水道”。
   * 必须用带火的箭蒸干这三处积水；任何一处尚有水时踏入都会溺水并回到起点。
   *
   * 火炬：字面意义的第二行 y=1（上行星台长廊）有 (2,1)、(9,1) 两座火炬；
   * 中行 (3,6)、(7,6) 也有火炬，其中 (7,6) 正好位于水道上方、是主线射击位。
   * 弓与箭袋放在起点 (1,6) 右侧的 (2,6)：开局不发放，第一步按 D 必然拾取并弹教学。
   * 火炬不是墙也不是障碍：玩家可以和火炬站在同一格；箭的路径穿过火炬也会被点燃。
   *
   * 星星在 (3,2)，从上行的 (7,3) 台阶上去取；取星完全不经过水道，是可选支线。
   * 无星 2★：D×6 到 (7,6)、两发火箭、S×4、A×4，共 14 步。
   * 3★：D×6 → W×4 → A×4 取星 → D×4 → S×4 → 两发火箭 → S×4 → A×4，共 30 步。
   */
  const L4_GRID = [
    '############',
    '#..........#',
    '#..*.......#',
    '#######s####',
    '#######.####',
    '#######.####',
    '#S........##',
    '#######s####',
    '#######.####',
    '#######s####',
    '#..G.......#'
  ].map(function (row) { return row.split(''); });

  const L4_STAIRS = {
    '7,3': { x: 7, y: 3, topZ: 1.5, kind: 'up', code: '上行', arrow: '↑', label: '半格台阶' },
    '7,7': { x: 7, y: 7, topZ: 0.5, kind: 'down', code: '下行', arrow: '↓', label: '半格台阶' },
    '7,9': { x: 7, y: 9, topZ: 0.5, kind: 'up', code: '下行', arrow: '↑', label: '半格台阶' }
  };

  /* 初始水量：中间下行地面 1 格，两侧台阶各 0.5 格；总量 2 格。 */
  const L4_WATERS = [
    { x: 7, y: 7, volume: 0.5 },
    { x: 7, y: 8, volume: 1.0 },
    { x: 7, y: 9, volume: 0.5 }
  ];

  /* 火炬可被玩家站上，也会点燃穿过其格的箭。 */
  const L4_TORCHES = [
    { id: 'torch-a', x: 2, y: 1, label: '星台火炬' },
    { id: 'torch-b', x: 9, y: 1, label: '星台火炬' },
    { id: 'torch-c', x: 3, y: 6, label: '长厅火炬' },
    { id: 'torch-d', x: 7, y: 6, label: '水道火炬' }
  ];

  const LEVEL_DEFS = {
    'level-1': {
      id: 'level-1',
      levelNo: '第一关',
      levelName: '新手教程',
      pageTitle: '层渊回廊 · 第一关新手教程',
      guideTitle: '新手引导',
      completeTitle: '回廊贯通！',
      completeDesc: '你已经从上层走到下层终点，也掌握了半格台阶与两层高度规则。三项三星条件：到达终点、拿到地图星星、全程不使用回溯。',
      startToast: '先向右、再向下：沿着半格木台阶，从上层走到下层终点。',
      resetToast: '已重新开始 · 先向右，再向下走下两层之间的半格台阶',
      enterToast: '已进入第一关 · 新手教程',
      goalDetail: '走下台阶到下层 (3,3) 终点',
      starDetail: '下层东侧浮岛 (5,4)',
      goalLabel: '终点 · 下层',
      legendTitle: '方块与高度',
      legendKeys: ['wall', 'floor', 'stair', 'star', 'void'],
      legendStarDetail: '下层东侧浮岛 (5,4) · 1 星',
      bestKey: 'layeredMaze.best.v3',
      cols: 7,
      rows: 5,
      grid: L1_GRID,
      bands: L1_BANDS,
      bandOrder: ['top', 'bottom'],
      stairs: L1_STAIRS,
      start: { x: 1, y: 1, facing: 'D' },
      goal: { x: 3, y: 3 },
      star: { x: 5, y: 4 },
      respawn: { x: 3, y: 3 },
      box: null,
      plate: null,
      door: null,
      tutorial: [
        {
          id: 'right',
          title: '向右移动',
          desc: '从上层起点向右走两格，来到下行台阶前。',
          keys: ['D', 'D'],
          checkpoint: { x: 3, y: 1 },
          doneText: '向右移动完成'
        },
        {
          id: 'turn',
          title: '转弯向下，踏上台阶',
          desc: '在转角向下走一格，踏上只有半格高的木台阶。',
          keys: ['S'],
          checkpoint: { x: 3, y: 2 },
          doneText: '踏上 0.5 格高的台阶'
        },
        {
          id: 'stairs',
          title: '走下台阶，抵达终点',
          desc: '再向下走一格，从台阶下到下层浮岛的终点。',
          keys: ['S'],
          checkpoint: { x: 3, y: 3 },
          doneText: '抵达下层终点'
        }
      ]
    },

    'level-2': {
      id: 'level-2',
      levelNo: '第二关',
      levelName: '机关工坊',
      pageTitle: '层渊回廊 · 第二关机关工坊',
      guideTitle: '机关引导',
      completeTitle: '机关贯通！',
      completeDesc: '你把木箱推上压力板，让门持续开启，并抵达下行终点。三项三星条件：到达终点、拿到地图星星、全程不使用回溯。',
      startToast: '起点左、上、下都是墙，只能向右踏上压力板；再从下方绕过木箱，把它推上压力板。',
      resetToast: '已重新开始 · 先踏上压力板，再用木箱开门',
      enterToast: '已进入第二关 · 机关工坊：先往右踩压力板，看看门的变化。',
      goalDetail: '穿门到下行 (3,6) 终点',
      starDetail: '门后上行星阁 (3,1)',
      goalLabel: '终点 · 下行',
      legendTitle: '方块与机关',
      legendKeys: ['wall', 'box', 'plate', 'door', 'star'],
      legendStarDetail: '上行星阁 (3,1) · 1 星',
      bestKey: 'layeredMaze.best.level2.v2',
      cols: 9,
      rows: 7,
      grid: L2_GRID,
      bands: L2_BANDS,
      stairs: L2_STAIRS,
      start: { x: 1, y: 4, facing: 'D' },
      goal: { x: 3, y: 6 },
      star: { x: 3, y: 1 },
      respawn: { x: 1, y: 4 },
      box: { x: 4, y: 4 },
      plate: { x: 2, y: 4 },
      door: { x: 6, y: 4 },
      tutorial: [
        {
          id: 'plate',
          title: '向右踏上压力板',
          desc: '起点左、上、下都是墙，只能向右走；踏上压力板，看看大厅另一端那扇门的变化。',
          keys: ['D'],
          checkpoint: { x: 2, y: 4 },
          doneText: '踏上压力板：门暂时打开'
        },
        {
          id: 'around',
          title: '绕过木箱，到它右侧',
          desc: '木箱只能推、不能拉；从木箱下方绕到它右边。',
          keys: ['D', 'S', 'D', 'D', 'W'],
          checkpoint: { x: 5, y: 4 },
          doneText: '已绕到木箱右侧'
        },
        {
          id: 'push',
          title: '推箱压板，开门到终点',
          desc: '按 A 两次把箱子推上压力板，门会保持打开；再穿门到下行终点。',
          keys: ['A', 'A'],
          checkpoint: { x: 3, y: 6 },
          guideRequiresBoxOnPlate: true,
          hint: '按 A 两次推箱上压力板，门会持续打开。',
          doneText: '抵达第二关终点'
        }
      ]
    },

    'level-3': {
      id: 'level-3',
      levelNo: '第三关',
      levelName: '锁钥回廊',
      pageTitle: '层渊回廊 · 第三关锁钥回廊',
      guideTitle: '锁钥引导',
      completeTitle: '锁钥贯通！',
      completeDesc: '你用木箱依次打开 A、B 两道闸门，再用紫钥匙解锁紫色锁门。锁门后是双翼星庭：左翼尽头藏着星星，右翼尽头是终点。三项三星条件：到达终点、拿到地图星星、全程不使用回溯。',
      startToast: '起点左、上、下都是墙，只能向右推箱；先把木箱推上 A 板，打开 A 闸门去取紫钥匙。',
      resetToast: '已重新开始 · 先压 A 板取钥匙，再把木箱推到 B 板',
      enterToast: '已进入第三关 · 锁钥回廊：起点被墙围住，先按 D 把木箱推上 A 板取钥匙。',
      goalDetail: '用紫钥匙过锁门，到右翼 (8,8) 终点',
      starDetail: '锁门后双翼星庭，左翼尽头 (2,8)',
      goalLabel: '终点 · 右翼',
      legendTitle: '方块与锁钥',
      legendKeys: ['wall', 'box', 'plate', 'door', 'key', 'lock', 'star'],
      legendStarDetail: '双翼星庭左翼 (2,8) · 1 星',
      bestKey: 'layeredMaze.best.level3.v2',
      cols: 10,
      rows: 9,
      grid: L3_GRID,
      bands: L3_BANDS,
      stairs: L3_STAIRS,
      start: { x: 1, y: 5, facing: 'D' },
      goal: { x: 8, y: 8 },
      star: { x: 2, y: 8 },
      respawn: { x: 1, y: 5 },
      box: { x: 2, y: 5 },
      plates: [
        { id: 'a', x: 3, y: 5, label: '压力板 A' },
        { id: 'b', x: 4, y: 5, label: '压力板 B' }
      ],
      doors: [
        { id: 'gate-a', x: 6, y: 4, plateIds: ['a'], label: 'A 闸门' },
        { id: 'gate-b', x: 5, y: 5, plateIds: ['b'], label: 'B 闸门' }
      ],
      locks: [
        { id: 'violet-lock', x: 5, y: 7, color: 'violet', colorName: '紫', label: '紫色锁门' }
      ],
      keys: [
        { id: 'violet-key', x: 5, y: 1, color: 'violet', colorName: '紫', label: '紫钥匙' }
      ],
      starDesign: {
        method: '双翼对景',
        vista: { x: 5, y: 8 },
        starWing: { x: 2, y: 8 },
        goalWing: { x: 8, y: 8 },
        mirrorAxis: 5,
        equalWingSteps: 3,
        intent: '锁门后从同一观景点分叉：右翼等距通向终点，左翼镜像位置放星星。两端同层可见，取星必须明确折返，且不阻挡通关。'
      },
      tutorial: [
        {
          id: 'take-key',
          title: '推箱压 A 板，取紫钥匙',
          desc: '起点左、上、下都是墙，唯一能走的方向是推箱。按 D 推 1 次压住 A 板，上方 A 闸门便打开。',
          keys: ['D'],
          checkpoint: { x: 5, y: 1 },
          guideRequiresPlate: 'a',
          hint: '起点只有向右推箱这一条路：按 D 把木箱推上 A 板，打开上方 A 闸门，去高阁取紫钥匙。',
          hintByBoxOnPlate: {
            b: '木箱已压在 B 板上，A 闸门关闭，紫钥匙还在高阁。走到 B 闸门旁把木箱向左推回 A 板；也可以按回溯或 R 重开。'
          },
          doneText: '取得紫钥匙 · 已放入钥匙袋'
        },
        {
          id: 'return-left',
          title: '返回木箱左侧',
          desc: '带钥匙原路穿过 A 闸门下楼，回到起始位置、木箱左边。',
          keys: ['D', 'S', 'S', 'S', 'A', 'A', 'A', 'A', 'S', 'A'],
          checkpoint: { x: 1, y: 5 },
          doneText: '已回到木箱左侧'
        },
        {
          id: 'push-b-unlock',
          title: '推箱到 B 板，用钥匙过锁门',
          desc: '按 D 两次把木箱从 A 板推到 B 板，再从上方绕过木箱进入 B 闸门。下楼用紫钥匙解锁紫色锁门，进入双翼星庭后到右翼终点。',
          keys: ['D', 'D'],
          checkpoint: { x: 8, y: 8 },
          guideRequiresPlate: 'b',
          hint: '按 D 两次把木箱从 A 板推到 B 板；B 闸门打开后，从上方绕过木箱下楼，带钥匙解锁紫色锁门。',
          doneText: '用紫钥匙解锁并抵达终点'
        }
      ]
    },
    'level-4': {
      id: 'level-4',
      levelNo: '第四关',
      levelName: '炬水渡',
      pageTitle: '层渊回廊 · 第四关炬水渡',
      guideTitle: '炬水引导',
      completeTitle: '炬水渡尽！',
      completeDesc: '你用携带火焰的箭蒸干了阶梯水道，走过干涸的台阶抵达终点。三项三星条件：到达终点、拿到地图星星、全程不使用回溯。',
      startToast: '弓与箭袋放在右边的 (2,6)。向右走一步捡起，再沿第二行走到 (7,6) 火炬格。',
      resetToast: '已重新开始 · 先向右一步捡起弓，再用火焰箭蒸干水道',
      enterToast: '已进入第四关 · 炬水渡：第一步向右捡起弓与箭袋，会弹出用法教学。',
      goalDetail: '用火焰箭蒸干水道，到下行 (3,10) 终点',
      starDetail: '上行星台 (3,2)',
      goalLabel: '终点 · 下行',
      legendTitle: '方块与炬水',
      legendKeys: ['wall', 'floor', 'stair', 'water', 'torch', 'star'],
      legendStarDetail: '上行星台 (3,2) · 1 星',
      bestKey: 'layeredMaze.best.level4.v2',
      cols: 12,
      rows: 11,
      grid: L4_GRID,
      bands: L4_BANDS,
      stairs: L4_STAIRS,
      start: { x: 1, y: 6, facing: 'D' },
      goal: { x: 3, y: 10 },
      star: { x: 3, y: 2 },
      respawn: { x: 1, y: 6 },
      box: null,
      plates: [],
      doors: [],
      locks: [],
      keys: [],
      waters: L4_WATERS,
      torches: L4_TORCHES,
      bow: { arrows: 99 },
      bowPickup: { x: 2, y: 6 },
      starDesign: null,
      tutorial: [
        {
          id: 'reach-torch',
          title: '捡起弓箭，走到火炬格',
          desc: '起点右侧 (2,6) 放着弓与 99 支箭；向右一步自动捡起并弹出教学。随后沿第二行走到 (7,6) 火炬格。',
          keys: ['D', 'D', 'D', 'D', 'D', 'D'],
          checkpoint: { x: 7, y: 6 },
          doneText: '到达水道上方火炬格'
        },
        {
          id: 'evaporate-water',
          title: '用携带火焰的箭蒸干水道',
          desc: '长按鼠标右键瞄准，按住时点左键发射。站在火炬上或让箭穿过火炬，箭会带火；每次最多蒸发 1 格水。',
          keys: [],
          checkpoint: { x: 7, y: 8 },
          mouseHint: '按住右键瞄准 · 点击左键发射',
          hint: '长按右键，移到下方第 1～3 格选落点，左键发射。每次最多蒸发 1 格水，余水自动流平。',
          doneText: '踏入已干涸的水道'
        },
        {
          id: 'cross-to-goal',
          title: '穿过水道抵达终点',
          desc: '沿已经干涸的台阶与水道下到下行 (7,10)，再向左走到 (3,10) 终点。',
          keys: ['S', 'S', 'A', 'A', 'A', 'A'],
          checkpoint: { x: 3, y: 10 },
          doneText: '渡过水道，抵达终点'
        }
      ]
    }
  };

  const LEVEL_ORDER = ['level-1', 'level-2', 'level-3', 'level-4'];

  const SURFACE = {
    wallHeight: 1.0,
    stairHeight: 0.5,
    deckThickness: 1.0,
    maxStep: MAX_STEP,
    bandFloorZ: { top: 2.0, middle: 1.0, bottom: 0.0 }
  };

  /*
   * 稳定对象：初始化时只创建一次；每次 useLevel 都原地更新字段，
   * 保留 tutorial 数组与 bands 对象的引用，便于 game.js / renderer.js 长期持有。
   */
  const LEVEL = {
    id: 'level-1',
    levelNo: '第一关',
    levelName: '新手教程',
    title: '层渊回廊',
    pageTitle: '层渊回廊 · 第一关新手教程',
    guideTitle: '新手引导',
    completeTitle: '回廊贯通！',
    completeDesc: '',
    startToast: '',
    resetToast: '',
    enterToast: '',
    goalDetail: '',
    starDetail: '',
    goalLabel: '',
    legendTitle: '',
    legendKeys: [],
    legendStarDetail: '',
    bestKey: '',
    cols: MAX_COLS,
    rows: MAX_ROWS,
    grid: [],
    bands: { top: {}, middle: {}, bottom: {} },
    bandOrder: BAND_ORDER.slice(),
    start: { x: 1, y: 6, facing: 'D' },
    goal: { x: 0, y: 0 },
    star: { x: 0, y: 0 },
    respawn: { x: 0, y: 0 },
    box: null,
    plates: [],
    doors: [],
    locks: [],
    keys: [],
    starDesign: null,
    /* v0.8 第四关：分格水量、火炬格与初始弓弩；其余关卡为空 / null */
    waters: [],
    torches: [],
    bow: null,
    bowPickup: null,
    arrowRange: ARROW_RANGE,
    maxEvaporation: MAX_EVAPORATION,
    /* v0.5 兼容字段：分别指向第一块压力板与第一道闸门的坐标 */
    plate: null,
    door: null,
    surface: SURFACE,
    stairs: {},
    tutorial: []
  };

  let activeId = 'level-1';

  function useLevel(id) {
    const def = LEVEL_DEFS[id] || LEVEL_DEFS[LEVEL_ORDER[0]];
    activeId = def.id;

    const bandsRef = LEVEL.bands;
    for (const key of BAND_ORDER) {
      const dest = bandsRef[key];
      for (const field of Object.keys(dest)) delete dest[field];
      Object.assign(dest, def.bands[key]);
    }

    const tutorialRef = LEVEL.tutorial;
    tutorialRef.length = 0;
    for (const step of def.tutorial) tutorialRef.push(step);

    LEVEL.id = def.id;
    LEVEL.levelNo = def.levelNo;
    LEVEL.levelName = def.levelName;
    LEVEL.title = '层渊回廊';
    LEVEL.pageTitle = def.pageTitle;
    LEVEL.guideTitle = def.guideTitle;
    LEVEL.completeTitle = def.completeTitle;
    LEVEL.completeDesc = def.completeDesc;
    LEVEL.startToast = def.startToast;
    LEVEL.resetToast = def.resetToast;
    LEVEL.enterToast = def.enterToast;
    LEVEL.goalDetail = def.goalDetail;
    LEVEL.starDetail = def.starDetail;
    LEVEL.goalLabel = def.goalLabel;
    LEVEL.legendTitle = def.legendTitle;
    LEVEL.legendKeys = def.legendKeys.slice();
    LEVEL.legendStarDetail = def.legendStarDetail;
    LEVEL.bestKey = def.bestKey;
    LEVEL.cols = def.cols || MAX_COLS;
    LEVEL.rows = def.rows || MAX_ROWS;
    LEVEL.grid = def.grid;
    const orderRef = LEVEL.bandOrder;
    const nextOrder = Array.isArray(def.bandOrder) ? def.bandOrder : BAND_ORDER;
    orderRef.length = 0;
    for (const key of nextOrder) orderRef.push(key);
    LEVEL.bands = bandsRef;
    LEVEL.tutorial = tutorialRef;
    LEVEL.start = def.start;
    LEVEL.goal = def.goal;
    LEVEL.star = def.star;
    LEVEL.respawn = def.respawn;
    LEVEL.box = def.box ? { x: def.box.x, y: def.box.y } : null;

    const plates = Array.isArray(def.plates)
      ? def.plates.map(function (p) {
          return { id: p.id, x: p.x, y: p.y, label: p.label || '压力板' };
        })
      : (def.plate ? [{ id: 'a', x: def.plate.x, y: def.plate.y, label: '压力板' }] : []);
    const doors = Array.isArray(def.doors)
      ? def.doors.map(function (d) {
          return {
            id: d.id, x: d.x, y: d.y,
            plateIds: (d.plateIds || []).slice(),
            label: d.label || '门'
          };
        })
      : (def.door ? [{ id: 'gate', x: def.door.x, y: def.door.y, plateIds: ['a'], label: '门' }] : []);
    const locks = Array.isArray(def.locks)
      ? def.locks.map(function (l) {
          return {
            id: l.id, x: l.x, y: l.y, color: l.color,
            colorName: l.colorName || (KEY_COLORS[l.color] && KEY_COLORS[l.color].name) || l.color,
            label: l.label || ((l.colorName || '') + '色锁门')
          };
        })
      : [];
    const keys = Array.isArray(def.keys)
      ? def.keys.map(function (k) {
          return {
            id: k.id, x: k.x, y: k.y, color: k.color,
            colorName: k.colorName || (KEY_COLORS[k.color] && KEY_COLORS[k.color].name) || k.color,
            label: k.label || ((k.colorName || '') + '钥匙')
          };
        })
      : [];

    LEVEL.plates = plates;
    LEVEL.doors = doors;
    LEVEL.locks = locks;
    LEVEL.keys = keys;
    LEVEL.starDesign = def.starDesign || null;
    LEVEL.waters = Array.isArray(def.waters)
      ? def.waters.map(function (w) { return { x: w.x, y: w.y, volume: Number(w.volume) || 0 }; })
      : [];
    LEVEL.torches = Array.isArray(def.torches)
      ? def.torches.map(function (t) { return { id: t.id, x: t.x, y: t.y, label: t.label || '火炬' }; })
      : [];
    LEVEL.bow = def.bow ? { arrows: Math.max(0, Math.floor(Number(def.bow.arrows) || 0)) } : null;
    LEVEL.bowPickup = def.bowPickup ? { x: def.bowPickup.x, y: def.bowPickup.y } : null;
    LEVEL.arrowRange = ARROW_RANGE;
    LEVEL.maxEvaporation = MAX_EVAPORATION;
    LEVEL.plate = plates.length ? { x: plates[0].x, y: plates[0].y } : null;
    LEVEL.door = doors.length ? { x: doors[0].x, y: doors[0].y } : null;
    LEVEL.surface = def.surface || SURFACE;
    LEVEL.stairs = def.stairs;

    settleWater(LEVEL.waters);
    return LEVEL;
  }

  function getLevelList() {
    return LEVEL_ORDER.map(function (id) {
      const def = LEVEL_DEFS[id];
      return { id: def.id, levelNo: def.levelNo, levelName: def.levelName };
    });
  }

  function getLevelId() {
    return activeId;
  }

  function inBounds(x, y) {
    return x >= 0 && y >= 0 && x < LEVEL.cols && y < LEVEL.rows;
  }

  function getChar(x, y) {
    if (!inBounds(x, y)) return '#';
    return LEVEL.grid[y][x];
  }

  function getBandForRow(y) {
    for (const key of LEVEL.bandOrder) {
      const band = LEVEL.bands[key];
      if (band && y >= band.fromRow && y <= band.toRow) return band;
    }
    return null;
  }

  function getBandKeyForRow(y) {
    const band = getBandForRow(y);
    return band ? band.key : 'middle';
  }

  function getBand(x, y) {
    return getBandForRow(y);
  }

  function getStair(x, y) {
    return LEVEL.stairs[x + ',' + y] || null;
  }

  function findAt(list, x, y) {
    for (const item of list) {
      if (item.x === x && item.y === y) return item;
    }
    return null;
  }

  function findById(list, id) {
    for (const item of list) {
      if (item.id === id) return item;
    }
    return null;
  }

  function getPlateAt(x, y) { return findAt(LEVEL.plates, x, y); }
  function getDoorAt(x, y) { return findAt(LEVEL.doors, x, y); }
  function getLockAt(x, y) { return findAt(LEVEL.locks, x, y); }
  function getKeyAt(x, y) { return findAt(LEVEL.keys, x, y); }
  function getPlateById(id) { return findById(LEVEL.plates, id); }
  function getDoorById(id) { return findById(LEVEL.doors, id); }
  function getLockById(id) { return findById(LEVEL.locks, id); }
  function getKeyById(id) { return findById(LEVEL.keys, id); }

  /*
   * 机关选项容器：同时支持数组（['gate-a']）、Set、对象映射（{ 'gate-a': true }），
   * 让数据层、游戏逻辑和测试都以最自然的方式传入开放的门、已解锁锁门与持有钥匙的颜色。
   */
  function optionHas(container, key) {
    if (!container) return false;
    if (Array.isArray(container)) return container.indexOf(key) >= 0;
    if (typeof container.has === 'function') return container.has(key);
    return !!container[key];
  }

  function isVoidChar(ch) {
    return ch === ' ';
  }

  function isWalkableChar(ch) {
    return WALKABLE.has(ch);
  }

  function isDoorChar(ch) {
    return ch === DOOR_CHAR;
  }

  function isBoxTargetChar(ch) {
    return BOX_TARGETS.has(ch);
  }

  /* 该格可站立表面的高度（方块单位）：楼梯取台阶顶面；墙取墙顶；虚空无高度 */
  function getTopZ(x, y) {
    const stair = getStair(x, y);
    if (stair) return stair.topZ;
    const ch = getChar(x, y);
    if (ch === '#') {
      const band = getBandForRow(y);
      return band ? band.floorZ + LEVEL.surface.wallHeight : null;
    }
    if (ch === ' ' || !inBounds(x, y)) return null;
    const band = getBandForRow(y);
    return band ? band.floorZ : null;
  }

  /* 地板/台阶表面的高度（不含墙顶）；虚空返回 null */
  function getFloorZ(x, y) {
    const stair = getStair(x, y);
    if (stair) return stair.topZ;
    const ch = getChar(x, y);
    if (ch === '#' || ch === ' ' || !inBounds(x, y)) {
      const band = getBandForRow(y);
      return band && ch === '#' ? band.floorZ : null;
    }
    const band = getBandForRow(y);
    return band ? band.floorZ : null;
  }

  /* 核心高度规则：相邻两格的高度差必须在半格（0.5）以内，才允许走上/走下 */
  function canStepHeights(fromZ, toZ) {
    if (fromZ == null || toZ == null) return false;
    return Math.abs(toZ - fromZ) <= MAX_STEP + 1e-6;
  }

  function makeLoc(x, y) {
    return { layer: getBandKeyForRow(y), x: x, y: y };
  }

  /* ---------------- v0.8 第四关：水量、火炬与箭道 ---------------- */

  function getWaterAt(x, y, waters) {
    const list = waters || LEVEL.waters || [];
    for (const item of list) {
      if (item.x === x && item.y === y) return item;
    }
    return null;
  }

  function getWaterVolume(x, y, waters) {
    const item = getWaterAt(x, y, waters);
    return item && item.volume > WATER_EPS ? item.volume : 0;
  }

  function waterTotal(waters) {
    const list = waters || LEVEL.waters || [];
    return list.reduce(function (sum, item) {
      return sum + (item && item.volume > WATER_EPS ? item.volume : 0);
    }, 0);
  }

  function wetWaterCells(waters) {
    const list = waters || LEVEL.waters || [];
    return list.filter(function (item) { return item && item.volume > WATER_EPS; })
      .map(function (item) { return { x: item.x, y: item.y }; });
  }

  function hasTorchAt(x, y, torches) {
    const list = torches || LEVEL.torches || [];
    return list.some(function (t) { return t.x === x && t.y === y; });
  }

  /* 只用箭头 / 引导 BFS 的“绕开湿地”选项；实际移动仍会踏入水格并触发溺水。 */
  function isBlockedWaterOption(options, x, y) {
    const list = options && options.blockedWaterCells;
    if (!list) return false;
    const key = x + ',' + y;
    if (Array.isArray(list)) {
      return list.some(function (item) {
        if (typeof item === 'string') return item === key;
        return item && item.x === x && item.y === y;
      });
    }
    if (typeof list.has === 'function') return list.has(key);
    return !!list[key];
  }

  /*
   * 沿上下左右四个方向发射一支箭，最多飞 arrowRange（3）格。
   * 每经过一格都会检查：门 / 锁 / 木箱 / 墙阻挡；火炬会点燃箭；仅落点命中水面。
   * options：waters、torches、openDoors、unlockedLocks、box、maxRange。
   * 返回结构只描述路径和是否会带火；真正的水量变化由调用方在命中后执行 evaporateWater。
   */
  function traceArrow(origin, dirKey, options) {
    const opts = options || {};
    const dir = DIRS[dirKey];
    if (!dir || !origin) return null;
    const range = opts.maxRange == null ? ARROW_RANGE : Math.min(ARROW_RANGE, Math.max(1, Math.floor(opts.maxRange) || 1));
    const waters = opts.waters || LEVEL.waters || [];
    const torches = opts.torches || LEVEL.torches || [];
    const box = opts.box || null;
    let lit = torches.some(function (t) { return t.x === origin.x && t.y === origin.y; });
    const fireAtLaunch = lit;
    const cells = [];
    let impact = null;

    for (let step = 1; step <= range; step++) {
      const x = origin.x + dir.dx * step;
      const y = origin.y + dir.dy * step;
      if (!inBounds(x, y)) {
        impact = { x: x, y: y, reason: 'wall', lit: lit };
        break;
      }
      const ch = getChar(x, y);
      if (ch === '#' || ch === ' ') {
        impact = { x: x, y: y, reason: ch === '#' ? 'wall' : 'void', lit: lit };
        break;
      }

      const pressureDoor = getDoorAt(x, y);
      const lock = getLockAt(x, y);
      if (pressureDoor) {
        const open = opts.doorOpen === true || optionHas(opts.openDoors, pressureDoor.id);
        if (!open) {
          impact = { x: x, y: y, reason: 'door', lit: lit, door: pressureDoor };
          break;
        }
      } else if (ch === DOOR_CHAR) {
        impact = { x: x, y: y, reason: 'door', lit: lit };
        break;
      }
      if (lock) {
        if (!optionHas(opts.unlockedLocks, lock.id)) {
          impact = { x: x, y: y, reason: 'lock', lit: lit, lock: lock };
          break;
        }
      } else if (ch === LOCK_CHAR) {
        impact = { x: x, y: y, reason: 'lock', lit: lit };
        break;
      }
      if (!pressureDoor && !lock && !WALKABLE.has(ch)) {
        impact = { x: x, y: y, reason: 'wall', lit: lit };
        break;
      }
      if (box && box.x === x && box.y === y) {
        impact = { x: x, y: y, reason: 'box', lit: lit };
        break;
      }

      const torch = torches.some(function (t) { return t.x === x && t.y === y; });
      if (torch) lit = true;
      const waterVolume = getWaterVolume(x, y, waters);
      const wet = waterVolume > WATER_EPS;
      cells.push({
        x: x, y: y, char: ch, torch: torch, litAfter: lit,
        waterVolume: waterVolume, wet: wet
      });
      if (wet && step === range) {
        impact = { x: x, y: y, reason: 'water', lit: lit, waterVolume: waterVolume };
        break;
      }
      if (step === range) {
        impact = { x: x, y: y, reason: 'range', lit: lit };
      }
    }

    return {
      origin: { x: origin.x, y: origin.y },
      dirKey: dirKey,
      maxRange: range,
      fireAtLaunch: fireAtLaunch,
      fire: lit,
      cells: cells,
      impact: impact
    };
  }


  // 仅关卡定义的水道格参与四向连通，包括暂时干涸的浅滩。
  function settleWater(waters, target, budget = 0) {
    const unseen = new Set(waters);
    const result = { target, budget, evaporated: 0, cells: [] };
    for (const first of unseen) {
      const group = [first];
      unseen.delete(first);
      for (const a of group) {
        for (const b of unseen) {
          if (Math.abs(a.x-b.x) + Math.abs(a.y-b.y) === 1) {
            group.push(b);
            unseen.delete(b);
          }
        }
      }
      if (target && !group.includes(target)) continue;
      const total = group.reduce((sum,w) => sum + w.volume, 0);
      result.evaporated = Math.min(total, budget);
      const remaining = total - result.evaporated;
      // 从最低处向上填，水面未达到的台阶保持干燥。
      const bed = w => getTopZ(w.x, w.y) ?? 0;
      group.sort((a,b) => bed(a) - bed(b));
      let sum = 0, surface = 0;
      for (let i = 0; i < group.length; i++) {
        if (i && bed(group[i]) >= surface) break;
        sum += bed(group[i]);
        surface = (remaining + sum) / (i + 1);
      }
      for (const w of group) {
        const from = w.volume;
        w.volume = surface - bed(w) > WATER_EPS ? surface - bed(w) : 0;
        if (Math.abs(from-w.volume) > WATER_EPS)
          result.cells.push({ x:w.x, y:w.y, from, to:w.volume });
      }
    }
    return result;
  }

  function evaporateWater(waters, x, y, budget = MAX_EVAPORATION) {
    const cap = Math.max(0, Math.min(MAX_EVAPORATION, Number(budget) || 0));
    if (!Array.isArray(waters)) return { target: { x, y }, budget: cap, evaporated: 0, cells: [] };
    const hit = waters.find(w => w.x === x && w.y === y && w.volume > WATER_EPS);
    if (!hit) return { target: { x, y }, budget: cap, evaporated: 0, cells: [] };
    const before = waters.map(w => w.volume);
    /*
     * 先按原规则蒸发：从落点格开始，再按上 / 右 / 下 / 左检查上下左右四格，
     * 最多取走 1 格水量。蒸发完再让整条四向连通的水流重新流平。
     */
    let left = cap;
    const order = [[x, y], [x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]];
    for (const [cx, cy] of order) {
      if (left <= WATER_EPS) break;
      const item = waters.find(w => w.x === cx && w.y === cy);
      if (!item || !(item.volume > WATER_EPS)) continue;
      const take = Math.min(item.volume, left);
      item.volume = Math.max(0, item.volume - take);
      if (item.volume <= WATER_EPS) item.volume = 0;
      left -= take;
    }
    let evaporated = cap - left;
    if (Math.abs(evaporated - cap) < WATER_EPS) evaporated = cap;
    if (evaporated > WATER_EPS) settleWater(waters, hit, 0);
    const cells = [];
    for (let i = 0; i < waters.length; i++) {
      const from = before[i], to = waters[i].volume;
      if (Math.abs(from - to) > WATER_EPS) {
        cells.push({ x: waters[i].x, y: waters[i].y, from: from, to: to });
      }
    }
    return { target: { x, y }, budget: cap, evaporated, cells };
  }

  /*
   * 计算从 loc(x,y) 朝 dirKey 移动的地形结果：
   *   kind: 'wall' | 'void' | 'floor'
   *   reason（wall 时）: 'wall' | 'height' | 'door' | 'lock' | 'box'（options.blocked）
   * options:
   *   openDoors: 当前打开的闸门 id（数组 / Set / 对象映射）
   *   unlockedLocks: 已解锁的锁门 id（数组 / Set / 对象映射）
   *   heldKeyColors: 玩家当前持有的钥匙颜色（数组 / Set / 对象映射）
   *   doorOpen: v0.5 兼容布尔值；为 true 时把压力闸门视为打开
   *   blocked:  {x,y} 额外阻挡格（供引导 BFS 把当前木箱格当作障碍）
   * 成功踏入未解锁但持有同色钥匙的锁门时，返回值带 unlock: { lockId, keyColor }，
   * 由游戏状态机消耗对应颜色的一把钥匙并把该锁门标记为永久解锁。
   */
  function evaluateMove(loc, dirKey, options) {
    const opts = options || {};
    const dir = DIRS[dirKey];
    if (!dir) return null;
    const nx = loc.x + dir.dx;
    const ny = loc.y + dir.dy;
    const cell = { layer: getBandKeyForRow(ny), x: nx, y: ny };
    const ch = getChar(nx, ny);

    if (ch === '#') {
      return { kind: 'wall', reason: 'wall', char: ch, cell: cell, to: null, dz: 0 };
    }
    if (ch === ' ') {
      return { kind: 'void', reason: 'void', char: ch, cell: cell, to: null, dz: -1 };
    }

    const pressureDoor = getDoorAt(nx, ny);
    const lock = getLockAt(nx, ny);
    let unlock = null;

    if (pressureDoor) {
      const open = opts.doorOpen === true || optionHas(opts.openDoors, pressureDoor.id);
      if (!open) {
        return {
          kind: 'wall', reason: 'door', char: ch, cell: cell, to: null, dz: 0,
          door: pressureDoor
        };
      }
    } else if (ch === DOOR_CHAR) {
      return { kind: 'wall', reason: 'door', char: ch, cell: cell, to: null, dz: 0 };
    }

    if (lock) {
      if (!optionHas(opts.unlockedLocks, lock.id)) {
        if (!optionHas(opts.heldKeyColors, lock.color)) {
          return {
            kind: 'wall', reason: 'lock', char: ch, cell: cell, to: null, dz: 0,
            lock: lock
          };
        }
        unlock = { lockId: lock.id, keyColor: lock.color };
      }
    } else if (ch === LOCK_CHAR) {
      return { kind: 'wall', reason: 'lock', char: ch, cell: cell, to: null, dz: 0 };
    }

    if (!pressureDoor && !lock && !WALKABLE.has(ch)) {
      return { kind: 'wall', reason: 'wall', char: ch, cell: cell, to: null, dz: 0 };
    }
    if (opts.blocked && opts.blocked.x === nx && opts.blocked.y === ny) {
      return { kind: 'wall', reason: 'box', char: ch, cell: cell, to: null, dz: 0 };
    }

    const fromTop = getTopZ(loc.x, loc.y);
    const toTop = getTopZ(nx, ny);
    if (!canStepHeights(fromTop, toTop)) {
      return {
        kind: 'wall', reason: 'height', char: ch, cell: cell, to: null,
        dz: (toTop == null || fromTop == null) ? 0 : toTop - fromTop,
        fromTopZ: fromTop, toTopZ: toTop
      };
    }
    /* 仅用于引导 BFS / 箭道的可选避水；玩家真实移动时不带这个选项，以确保踏入湿地会触发溺水。 */
    if (isBlockedWaterOption(opts, nx, ny)) {
      return {
        kind: 'wall', reason: 'water', char: ch, cell: cell, to: null,
        fromTopZ: fromTop, toTopZ: toTop
      };
    }

    const stair = getStair(nx, ny);
    return {
      kind: 'floor',
      char: ch,
      cell: cell,
      to: { layer: cell.layer, x: nx, y: ny, topZ: toTop },
      dz: toTop - fromTop,
      fromTopZ: fromTop,
      topZ: toTop,
      stair: stair ? { kind: stair.kind, topZ: stair.topZ, x: nx, y: ny } : null,
      door: pressureDoor || null,
      lock: lock || null,
      unlock: unlock
    };
  }

  function locKey(loc) {
    return loc.x + ',' + loc.y;
  }

  /*
   * 单张地形图上的 BFS：只经过可通行且高度差 ≤ 0.5 的相邻格。
   * options 会原样传给 evaluateMove（用于打开的闸门、已解锁锁门、持有钥匙颜色与 BFS 的箱子阻挡）。
   * 返回 [{ key, from, cell, to, stair, dz, unlock }]，不可达返回 null。
   */
  function findPath(from, target, options) {
    const startX = from.x, startY = from.y;
    const targetX = target.x, targetY = target.y;
    if (startX === targetX && startY === targetY) return [];
    const startKey = startX + ',' + startY;
    const targetKey = targetX + ',' + targetY;
    const queue = [{ x: startX, y: startY }];
    const seen = new Set([startKey]);
    const prev = new Map();
    let head = 0;

    while (head < queue.length) {
      const cur = queue[head++];
      const curKey = cur.x + ',' + cur.y;
      for (const dirKey of DIR_KEYS) {
        const ev = evaluateMove(cur, dirKey, options);
        if (!ev || ev.kind !== 'floor') continue;
        const next = { x: ev.to.x, y: ev.to.y };
        const nextKey = locKey(next);
        if (seen.has(nextKey)) continue;
        seen.add(nextKey);
        const fromLoc = { layer: getBandKeyForRow(cur.y), x: cur.x, y: cur.y };
        prev.set(nextKey, {
          prevKey: curKey,
          step: {
            key: dirKey,
            from: fromLoc,
            cell: { layer: ev.cell.layer, x: ev.cell.x, y: ev.cell.y },
            to: { layer: ev.to.layer, x: ev.to.x, y: ev.to.y, topZ: ev.to.topZ },
            stair: ev.stair ? ev.stair.kind : null,
            dz: ev.dz,
            unlock: ev.unlock || null,
            push: false
          }
        });
        if (nextKey === targetKey) {
          const steps = [];
          let k = targetKey;
          while (k !== startKey) {
            const item = prev.get(k);
            steps.push(item.step);
            k = item.prevKey;
          }
          steps.reverse();
          return steps;
        }
        queue.push(next);
      }
    }
    return null;
  }

  /* 画布 / 界面标签 */
  function getCellLabel(x, y) {
    const ch = getChar(x, y);
    if (ch === 'S') return { text: '起点', tone: 'start' };
    if (ch === 's') {
      const stair = getStair(x, y);
      return {
        text: stair.kind === 'up' ? '半格台阶 ↑' : '半格台阶 ↓',
        tone: 'stair', stair: stair
      };
    }
    if (ch === 'G') return { text: LEVEL.goalLabel || '终点', tone: 'goal' };
    if (ch === STAR_CHAR) return { text: '地图星星 ★', tone: 'star' };
    if (ch === BOX_CHAR) return { text: '木箱', tone: 'box' };
    if (ch === PLATE_CHAR) {
      const plate = getPlateAt(x, y);
      return { text: plate ? plate.label : '压力板', tone: 'plate', plate: plate };
    }
    if (ch === DOOR_CHAR) {
      const door = getDoorAt(x, y);
      return { text: door ? door.label : '门', tone: 'door', door: door };
    }
    if (ch === LOCK_CHAR) {
      const lock = getLockAt(x, y);
      return { text: lock ? lock.label : '锁门', tone: 'lock', lock: lock };
    }
    if (ch === KEY_CHAR) {
      const key = getKeyAt(x, y);
      return { text: key ? key.label : '钥匙', tone: 'key', key: key };
    }
    return null;
  }

  function isGoal(x, y) {
    if (typeof x === 'object' && x !== null) return x.x === LEVEL.goal.x && x.y === LEVEL.goal.y;
    return x === LEVEL.goal.x && y === LEVEL.goal.y;
  }

  function isStar(x, y) {
    if (typeof x === 'object' && x !== null) return x.x === LEVEL.star.x && x.y === LEVEL.star.y;
    return x === LEVEL.star.x && y === LEVEL.star.y;
  }

  function getRespawn() {
    return { x: LEVEL.respawn.x, y: LEVEL.respawn.y, layer: getBandKeyForRow(LEVEL.respawn.y) };
  }

  useLevel('level-1');

  global.MazeLevel = {
    LEVEL: LEVEL,
    LEVEL_DEFS: LEVEL_DEFS,
    /* 兼容旧调用：返回当前关卡尺寸；需要最大场景尺寸时读取 MAX_COLS / MAX_ROWS。 */
    get COLS() { return LEVEL.cols; },
    get ROWS() { return LEVEL.rows; },
    MAX_COLS: MAX_COLS,
    MAX_ROWS: MAX_ROWS,
    DIRS: DIRS,
    DIR_KEYS: DIR_KEYS,
    BAND_ORDER: BAND_ORDER,
    WALKABLE: WALKABLE,
    STAR_CHAR: STAR_CHAR,
    BOX_CHAR: BOX_CHAR,
    PLATE_CHAR: PLATE_CHAR,
    DOOR_CHAR: DOOR_CHAR,
    KEY_CHAR: KEY_CHAR,
    LOCK_CHAR: LOCK_CHAR,
    KEY_COLORS: KEY_COLORS,
    MAX_STEP: MAX_STEP,
    ARROW_RANGE: ARROW_RANGE,
    MAX_EVAPORATION: MAX_EVAPORATION,
    useLevel: useLevel,
    setLevel: useLevel,
    getLevelList: getLevelList,
    getLevelId: getLevelId,
    inBounds: inBounds,
    getChar: getChar,
    getCell: getChar,
    getBandForRow: getBandForRow,
    getBandKeyForRow: getBandKeyForRow,
    getBand: getBand,
    getStair: getStair,
    getPlateAt: getPlateAt,
    getDoorAt: getDoorAt,
    getLockAt: getLockAt,
    getKeyAt: getKeyAt,
    getPlateById: getPlateById,
    getDoorById: getDoorById,
    getLockById: getLockById,
    getKeyById: getKeyById,
    optionHas: optionHas,
    getTopZ: getTopZ,
    getFloorZ: getFloorZ,
    canStepHeights: canStepHeights,
    makeLoc: makeLoc,
    evaluateMove: evaluateMove,
    locKey: locKey,
    findPath: findPath,
    getCellLabel: getCellLabel,
    isGoal: isGoal,
    isStar: isStar,
    getRespawn: getRespawn,
    isVoidChar: isVoidChar,
    isWalkableChar: isWalkableChar,
    isDoorChar: isDoorChar,
    isBoxTargetChar: isBoxTargetChar,
    getWaterAt: getWaterAt,
    getWaterVolume: getWaterVolume,
    wetWaterCells: wetWaterCells,
    waterTotal: waterTotal,
    hasTorchAt: hasTorchAt,
    traceArrow: traceArrow,
    evaporateWater: evaporateWater
  };
})(window);
