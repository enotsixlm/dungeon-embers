// 程序化地牢生成 —— 纯逻辑模块，不依赖 three.js，可在 node 里直接测试

export const T = { WALL: 0, FLOOR: 1, EXIT: 2 };

// 确定性随机数（mulberry32）
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDungeon({ seed = 1, width = 46, height = 46, floor = 1 } = {}) {
  const rand = mulberry32(seed);
  const grid = new Uint8Array(width * height); // 默认全是墙
  const idx = (x, y) => y * width + x;
  const carve = (x, y) => {
    if (x > 0 && y > 0 && x < width - 1 && y < height - 1) grid[idx(x, y)] = T.FLOOR;
  };

  // 1. 随机放置互不重叠的房间
  const rooms = [];
  const targetRooms = 8 + Math.min(4, Math.floor(floor / 2));
  let attempts = 0;
  while (rooms.length < targetRooms && attempts++ < 300) {
    const w = 5 + Math.floor(rand() * 5);
    const h = 5 + Math.floor(rand() * 5);
    const x = 2 + Math.floor(rand() * (width - w - 4));
    const y = 2 + Math.floor(rand() * (height - h - 4));
    const overlaps = rooms.some(r =>
      x < r.x + r.w + 2 && x + w + 2 > r.x && y < r.y + r.h + 2 && y + h + 2 > r.y);
    if (overlaps) continue;
    rooms.push({ x, y, w, h, cx: x + Math.floor(w / 2), cy: y + Math.floor(h / 2) });
  }

  for (const r of rooms)
    for (let ty = r.y; ty < r.y + r.h; ty++)
      for (let tx = r.x; tx < r.x + r.w; tx++) carve(tx, ty);

  // 2. 顺序连接房间，L 形走廊，宽 2 格保证大体型怪物通行
  const corridorH = (x0, x1, y) => {
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) { carve(x, y); carve(x, y + 1); }
  };
  const corridorV = (y0, y1, x) => {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) { carve(x, y); carve(x + 1, y); }
  };
  for (let i = 1; i < rooms.length; i++) {
    const a = rooms[i - 1], b = rooms[i];
    if (rand() < 0.5) { corridorH(a.cx, b.cx, a.cy); corridorV(a.cy, b.cy, b.cx); }
    else { corridorV(a.cy, b.cy, a.cx); corridorH(a.cx, b.cx, b.cy); }
  }

  // 3. 起点 = 第一个房间中心；出口 = 距起点最远的房间中心
  const startRoom = rooms[0];
  const start = { x: startRoom.cx, y: startRoom.cy };
  let exitRoom = rooms[rooms.length - 1];
  let bestDist = -1;
  for (const r of rooms) {
    const d = Math.abs(r.cx - start.x) + Math.abs(r.cy - start.y);
    if (d > bestDist) { bestDist = d; exitRoom = r; }
  }
  const exit = { x: exitRoom.cx, y: exitRoom.cy };
  grid[idx(exit.x, exit.y)] = T.EXIT;

  // 4. 怪物出生点：起点房间以外的每个房间
  const enemySpawns = [];
  const extra = Math.min(3, Math.floor((floor - 1) / 2));
  for (const r of rooms) {
    if (r === startRoom) continue;
    const count = 2 + Math.floor(rand() * 2) + extra;
    for (let i = 0; i < count; i++) {
      const tx = r.x + 1 + Math.floor(rand() * (r.w - 2));
      const ty = r.y + 1 + Math.floor(rand() * (r.h - 2));
      if (Math.abs(tx - start.x) + Math.abs(ty - start.y) < 8) continue;
      const roll = rand();
      let type = 'chaser';
      if (roll > 0.55) type = 'spitter';
      if (roll > 0.88 && floor >= 2) type = 'brute';
      enemySpawns.push({ x: tx, y: ty, type });
    }
  }

  // 5. 拾取物：药水（部分房间）+ 金币（散落）
  const pickups = [];
  for (const r of rooms) {
    if (r === startRoom || rand() > 0.35) continue;
    pickups.push({
      x: r.x + 1 + Math.floor(rand() * (r.w - 2)),
      y: r.y + 1 + Math.floor(rand() * (r.h - 2)),
      type: 'potion',
    });
  }
  let coins = 0, coinTries = 0;
  const coinTarget = 10 + floor * 2;
  while (coins < coinTarget && coinTries++ < 400) {
    const x = 1 + Math.floor(rand() * (width - 2));
    const y = 1 + Math.floor(rand() * (height - 2));
    if (grid[idx(x, y)] !== T.FLOOR) continue;
    if (Math.abs(x - start.x) + Math.abs(y - start.y) < 4) continue;
    pickups.push({ x, y, type: 'coin' });
    coins++;
  }

  return { grid, width, height, rooms, start, exit, enemySpawns, pickups, seed, floor };
}

export function tileAt(d, x, y) {
  if (x < 0 || y < 0 || x >= d.width || y >= d.height) return T.WALL;
  return d.grid[y * d.width + x];
}

export function isWalkable(d, x, y) {
  return tileAt(d, Math.floor(x), Math.floor(y)) !== T.WALL;
}

// 网格视线检测：沿线段每 0.2 格采样一次
export function hasLineOfSight(d, x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(dist / 0.2));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (!isWalkable(d, x0 + dx * t, y0 + dy * t)) return false;
  }
  return true;
}
