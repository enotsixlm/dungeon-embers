// 地牢生成无头测试：连通性、出生点、拾取物合法性
import { generateDungeon, tileAt, hasLineOfSight, T } from '../src/dungeon.js';

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; }
  else { fail++; console.error('  ✗ FAIL:', msg); }
}

// BFS 检查从 start 出发的可达集合
function reachable(d) {
  const seen = new Set();
  const queue = [[d.start.x, d.start.y]];
  seen.add(d.start.y * d.width + d.start.x);
  while (queue.length) {
    const [x, y] = queue.shift();
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nx = x + dx, ny = y + dy;
      const key = ny * d.width + nx;
      if (seen.has(key)) continue;
      if (tileAt(d, nx, ny) === T.WALL) continue;
      seen.add(key);
      queue.push([nx, ny]);
    }
  }
  return seen;
}

console.log('== 地牢生成测试：60 个种子 × 楼层 1-8 ==');
for (let i = 0; i < 60; i++) {
  const floor = 1 + (i % 8);
  const d = generateDungeon({ seed: 1000 + i * 37, floor });
  const set = reachable(d);

  assert(d.rooms.length >= 6, `seed=${d.seed} 房间数过少: ${d.rooms.length}`);
  assert(tileAt(d, d.start.x, d.start.y) !== T.WALL, `seed=${d.seed} 起点在墙里`);
  assert(tileAt(d, d.exit.x, d.exit.y) === T.EXIT, `seed=${d.seed} 出口 tile 不是 EXIT`);
  assert(set.has(d.exit.y * d.width + d.exit.x), `seed=${d.seed} 出口从起点不可达`);
  assert(d.enemySpawns.length >= 5, `seed=${d.seed} 怪物太少: ${d.enemySpawns.length}`);

  for (const sp of d.enemySpawns) {
    assert(tileAt(d, sp.x, sp.y) !== T.WALL, `seed=${d.seed} 怪物出生在墙里 (${sp.x},${sp.y})`);
    assert(set.has(sp.y * d.width + sp.x), `seed=${d.seed} 怪物出生点不可达 (${sp.x},${sp.y})`);
    assert(Math.abs(sp.x - d.start.x) + Math.abs(sp.y - d.start.y) >= 8,
      `seed=${d.seed} 怪物离起点太近 (${sp.x},${sp.y})`);
    assert(['chaser', 'spitter', 'brute'].includes(sp.type), `seed=${d.seed} 未知怪物类型 ${sp.type}`);
    if (floor === 1) assert(sp.type !== 'brute', `seed=${d.seed} 第 1 层不该出重锤兽`);
  }
  for (const p of d.pickups) {
    assert(tileAt(d, p.x, p.y) !== T.WALL, `seed=${d.seed} 拾取物在墙里 (${p.x},${p.y})`);
    assert(set.has(p.y * d.width + p.x), `seed=${d.seed} 拾取物不可达 (${p.x},${p.y})`);
  }

  // 高层怪应更多（抽查平均值即可，见下方汇总）
}

// 楼层难度递增抽查
const low = generateDungeon({ seed: 42, floor: 1 }).enemySpawns.length;
let highSum = 0;
for (let i = 0; i < 10; i++) highSum += generateDungeon({ seed: 42 + i, floor: 8 }).enemySpawns.length;
assert(highSum / 10 > low, `高层平均怪数(${highSum / 10})应大于第 1 层(${low})`);

// 视线检测基本正确性
{
  const d = generateDungeon({ seed: 7, floor: 1 });
  const s = d.start;
  assert(hasLineOfSight(d, s.x + 0.5, s.y + 0.5, s.x + 1.5, s.y + 0.5), '相邻地板应有视线');
  // 找一个隔墙的点验证视线被挡
  let blocked = false;
  outer:
  for (let y = 1; y < d.height - 1; y++)
    for (let x = 1; x < d.width - 1; x++) {
      if (tileAt(d, x, y) === T.WALL) continue;
      if (tileAt(d, x + 1, y) === T.WALL && tileAt(d, x + 2, y) !== T.WALL) {
        blocked = !hasLineOfSight(d, x + 0.5, y + 0.5, x + 2.5, y + 0.5);
        break outer;
      }
    }
  assert(blocked, '隔一堵墙的两点视线应被阻挡');
}

// 确定性：同种子同结果
{
  const a = generateDungeon({ seed: 99, floor: 3 });
  const b = generateDungeon({ seed: 99, floor: 3 });
  assert(a.grid.every((v, i) => v === b.grid[i]), '同种子生成应完全一致');
  assert(JSON.stringify(a.enemySpawns) === JSON.stringify(b.enemySpawns), '同种子怪物出生点应一致');
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
