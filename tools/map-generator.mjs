import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WALKABLE = new Set(['.', 'S', 'G', '*']);

function hashSeed(value) {
  const text = String(value ?? 'layered-maze');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createRng(seed) {
  let state = hashSeed(seed);
  return function random() {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function integerBetween(random, min, max) {
  return min + Math.floor(random() * (max - min + 1));
}

function centerOf(room) {
  return {
    x: Math.floor(room.x + room.width / 2),
    y: Math.floor(room.y + room.height / 2)
  };
}

function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function overlaps(a, b, padding) {
  return a.x - padding < b.x + b.width &&
    a.x + a.width + padding > b.x &&
    a.y - padding < b.y + b.height &&
    a.y + a.height + padding > b.y;
}

function createGrid(cols, rows) {
  return Array.from({ length: rows }, () => Array(cols).fill(' '));
}

function inside(grid, x, y) {
  return y >= 0 && y < grid.length && x >= 0 && x < grid[0].length;
}

function carveRoom(grid, room) {
  for (let y = room.y; y < room.y + room.height; y += 1) {
    for (let x = room.x; x < room.x + room.width; x += 1) {
      const edge = x === room.x || y === room.y ||
        x === room.x + room.width - 1 || y === room.y + room.height - 1;
      grid[y][x] = edge ? '#' : '.';
    }
  }
}

function carveFloor(grid, x, y) {
  if (inside(grid, x, y)) grid[y][x] = '.';
}

function carveCorridor(grid, start, end, horizontalFirst) {
  let x = start.x;
  let y = start.y;
  carveFloor(grid, x, y);
  const horizontal = () => {
    const step = Math.sign(end.x - x);
    while (x !== end.x) {
      x += step;
      carveFloor(grid, x, y);
    }
  };
  const vertical = () => {
    const step = Math.sign(end.y - y);
    while (y !== end.y) {
      y += step;
      carveFloor(grid, x, y);
    }
  };
  if (horizontalFirst) {
    horizontal();
    vertical();
  } else {
    vertical();
    horizontal();
  }
}

function addBoundaryWalls(grid) {
  const floorCells = [];
  for (let y = 0; y < grid.length; y += 1) {
    for (let x = 0; x < grid[0].length; x += 1) {
      if (grid[y][x] === '.') floorCells.push({ x, y });
    }
  }
  for (const cell of floorCells) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = cell.x + dx;
      const y = cell.y + dy;
      if (inside(grid, x, y) && grid[y][x] === ' ') grid[y][x] = '#';
    }
  }
}

function graphDistances(roomCount, edges, startIndex) {
  const adjacency = Array.from({ length: roomCount }, () => []);
  for (const edge of edges) {
    adjacency[edge.from].push({ to: edge.to, weight: edge.distance });
    adjacency[edge.to].push({ to: edge.from, weight: edge.distance });
  }
  const distances = Array(roomCount).fill(Infinity);
  distances[startIndex] = 0;
  const pending = new Set(Array.from({ length: roomCount }, (_, index) => index));
  while (pending.size) {
    let current = null;
    for (const index of pending) {
      if (current === null || distances[index] < distances[current]) current = index;
    }
    pending.delete(current);
    for (const next of adjacency[current]) {
      const candidate = distances[current] + next.weight;
      if (candidate < distances[next.to]) distances[next.to] = candidate;
    }
  }
  return distances;
}

function compactGrid(grid, points, rooms) {
  const used = [];
  for (let y = 0; y < grid.length; y += 1) {
    for (let x = 0; x < grid[0].length; x += 1) {
      if (grid[y][x] !== ' ') used.push({ x, y });
    }
  }
  if (!used.length) throw new Error('地图没有可用格子，无法裁边');
  const minX = Math.min(...used.map((cell) => cell.x));
  const minY = Math.min(...used.map((cell) => cell.y));
  const maxX = Math.max(...used.map((cell) => cell.x));
  const maxY = Math.max(...used.map((cell) => cell.y));
  const result = [];
  for (let y = minY; y <= maxY; y += 1) result.push(grid[y].slice(minX, maxX + 1));
  for (const point of points) {
    point.x -= minX;
    point.y -= minY;
  }
  for (const room of rooms) {
    room.x -= minX;
    room.y -= minY;
  }
  return result;
}

function validateMap(grid, points) {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  if (!rows || !cols || grid.some((row) => row.length !== cols)) {
    throw new Error('地图行列不规则');
  }
  for (const point of Object.values(points)) {
    if (!inside(grid, point.x, point.y)) throw new Error(`点位越界：${JSON.stringify(point)}`);
  }
  const start = points.start;
  const goal = points.goal;
  const queue = [start];
  const visited = new Set([`${start.x},${start.y}`]);
  while (queue.length) {
    const current = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = current.x + dx;
      const y = current.y + dy;
      const key = `${x},${y}`;
      if (!inside(grid, x, y) || visited.has(key) || !WALKABLE.has(grid[y][x])) continue;
      visited.add(key);
      queue.push({ x, y });
    }
  }
  const goalReachable = visited.has(`${goal.x},${goal.y}`);
  if (!goalReachable) throw new Error('起点无法到达终点');
  return {
    rectangular: true,
    goalReachable,
    reachableCells: visited.size,
    walkableCells: grid.flat().filter((cell) => WALKABLE.has(cell)).length
  };
}

export function generateMap(spec) {
  const random = createRng(spec.seed ?? 'layered-maze');
  const cols = Number(spec.cols ?? 32);
  const rows = Number(spec.rows ?? 24);
  const roomCount = Number(spec.roomCount ?? 10);
  const size = spec.roomSize ?? {};
  const minWidth = Number(size.minWidth ?? 3);
  const maxWidth = Number(size.maxWidth ?? 6);
  const minHeight = Number(size.minHeight ?? 3);
  const maxHeight = Number(size.maxHeight ?? 5);
  const padding = Number(spec.roomPadding ?? 1);
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 8 || rows < 8) {
    throw new Error('画布至少需要 8×8，且 cols / rows 必须是整数');
  }
  if (!Number.isInteger(roomCount) || roomCount < 3) {
    throw new Error('roomCount 至少需要 3 个房间');
  }
  if (minWidth < 3 || minHeight < 3 || minWidth > maxWidth || minHeight > maxHeight ||
    maxWidth >= cols - 2 || maxHeight >= rows - 2) {
    throw new Error('房间宽高参数超出画布范围');
  }
  const rooms = [];
  const maxAttempts = roomCount * 500;
  let attempts = 0;
  while (rooms.length < roomCount && attempts < maxAttempts) {
    attempts += 1;
    const room = {
      id: `room-${String(rooms.length + 1).padStart(2, '0')}`,
      x: integerBetween(random, 1, cols - maxWidth - 2),
      y: integerBetween(random, 1, rows - maxHeight - 2),
      width: integerBetween(random, minWidth, maxWidth),
      height: integerBetween(random, minHeight, maxHeight)
    };
    if (!rooms.some((other) => overlaps(room, other, padding))) rooms.push(room);
  }
  if (rooms.length < roomCount) throw new Error(`无法放置 ${roomCount} 个房间，请增大画布或减小房间尺寸`);

  const centers = rooms.map(centerOf);
  const edges = [];
  const connected = new Set([0]);
  while (connected.size < rooms.length) {
    let best = null;
    for (const from of connected) {
      for (let to = 0; to < rooms.length; to += 1) {
        if (connected.has(to)) continue;
        const distance = manhattan(centers[from], centers[to]);
        if (!best || distance < best.distance ||
          (distance === best.distance && random() < 0.5)) best = { from, to, distance };
      }
    }
    edges.push(best);
    connected.add(best.to);
  }

  const loopChance = Number(spec.loopChance ?? 0.18);
  for (let from = 0; from < rooms.length; from += 1) {
    for (let to = from + 1; to < rooms.length; to += 1) {
      if (random() < loopChance && !edges.some((edge) =>
        (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from))) {
        edges.push({ from, to, distance: manhattan(centers[from], centers[to]), loop: true });
      }
    }
  }

  const grid = createGrid(cols, rows);
  for (const room of rooms) carveRoom(grid, room);
  for (const edge of edges) carveCorridor(grid, centers[edge.from], centers[edge.to], random() < 0.5);
  addBoundaryWalls(grid);

  const distances = graphDistances(rooms.length, edges, 0);
  const goalRoom = distances.reduce((best, distance, index) =>
    index !== 0 && distance > distances[best] ? index : best, 1);
  const starRoom = distances.reduce((best, distance, index) =>
    index !== 0 && index !== goalRoom && distance > distances[best] ? index : best, goalRoom === 1 ? 2 : 1);
  const points = {
    start: { ...centers[0] },
    goal: { ...centers[goalRoom] },
    star: { ...centers[starRoom] }
  };
  grid[points.start.y][points.start.x] = 'S';
  grid[points.goal.y][points.goal.x] = 'G';
  grid[points.star.y][points.star.x] = '*';
  const compacted = spec.compact === false ? grid : compactGrid(grid, Object.values(points), rooms);
  const validation = validateMap(compacted, points);
  return {
    id: spec.id ?? `generated-${spec.seed ?? 'map'}`,
    seed: spec.seed ?? 'layered-maze',
    algorithm: 'room-graph-v1',
    cols: compacted[0].length,
    rows: compacted.length,
    grid: compacted.map((row) => row.join('')),
    points,
    rooms,
    corridors: edges.map((edge) => ({
      from: rooms[edge.from].id,
      to: rooms[edge.to].id,
      distance: edge.distance,
      loop: !!edge.loop
    })),
    validation
  };
}

function runCli() {
  const [, , specPath = 'maps/specs/demo-room-graph.json', outputPath = 'maps/generated/demo-room-graph.json'] = process.argv;
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  const result = generateMap(spec);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`已生成 ${result.id}：${result.cols}×${result.rows}，房间 ${result.rooms.length} 个，走廊 ${result.corridors.length} 条`);
  console.log(`验收通过：起点可达终点，可行走格 ${result.validation.reachableCells} 个`);
}

const entry = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === entry || import.meta.url === `${entry}#`) runCli();
