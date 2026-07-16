// 地牢余烬 —— 3D 地牢肉鸽，零外部资产，全程序化生成
import * as THREE from 'three';
import { generateDungeon, tileAt, hasLineOfSight, mulberry32, T } from './dungeon.js';
import { sfx } from './sfx.js';

// ============================== 常量与配置 ==============================
const WALL_H = 1.7;
const PLAYER_RADIUS = 0.3;

const ENEMY_TYPES = {
  chaser:  { hp: 30,  speed: 2.7, dmg: 12, radius: 0.32, color: 0xd94a4a, name: '爬行者' },
  spitter: { hp: 22,  speed: 1.9, dmg: 10, radius: 0.30, color: 0x5fbf4a, name: '喷吐者', shootCd: 1.9, bulletSpeed: 6.5 },
  brute:   { hp: 120, speed: 1.5, dmg: 24, radius: 0.45, color: 0x9b4ad9, name: '重锤兽', drops: 'potion' },
};

const UPGRADES = [
  { id: 'dmg',    icon: '🗡️', name: '锋锐法珠', desc: '伤害 +25%',                apply: s => { s.dmg *= 1.25; } },
  { id: 'rate',   icon: '🔥', name: '狂热咏唱', desc: '射速 +20%',                apply: s => { s.fireRate *= 1.2; } },
  { id: 'multi',  icon: '✨', name: '分裂咒弹', desc: '多重弹体 +1',              apply: s => { s.shots += 1; } },
  { id: 'pierce', icon: '🏹', name: '幽冥贯穿', desc: '弹体穿透 +1 个敌人',       apply: s => { s.pierce += 1; } },
  { id: 'speed',  icon: '💨', name: '疾风之靴', desc: '移动速度 +12%',            apply: s => { s.speed *= 1.12; } },
  { id: 'hp',     icon: '❤️', name: '巨人之血', desc: '生命上限 +25 并回复 25',   apply: s => { s.maxHp += 25; s.hp = Math.min(s.maxHp, s.hp + 25); } },
  { id: 'vamp',   icon: '🩸', name: '嗜血本能', desc: '每次击杀回复 3 生命',      apply: s => { s.lifesteal += 3; } },
  { id: 'crit',   icon: '🎯', name: '弱点洞察', desc: '暴击率 +15%（双倍伤害）',  apply: s => { s.crit += 0.15; } },
  { id: 'bspd',   icon: '⚡', name: '咒弹加速', desc: '弹体速度 +30%',            apply: s => { s.bulletSpeed *= 1.3; } },
];

// ============================== 渲染基础 ==============================
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.getElementById('game').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a12);
scene.fog = new THREE.FogExp2(0x0a0a12, 0.042);

const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 100);
const CAM_OFFSET = new THREE.Vector3(0, 10.5, 6.5);

scene.add(new THREE.AmbientLight(0x9a96b8, 0.75));
const hemi = new THREE.HemisphereLight(0x6a6890, 0x241a28, 0.8);
scene.add(hemi);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// 共享几何体 / 材质
const GEO = {
  bullet: new THREE.SphereGeometry(0.11, 8, 8),
  enemyBullet: new THREE.SphereGeometry(0.14, 8, 8),
  particle: new THREE.BoxGeometry(0.09, 0.09, 0.09),
  coin: new THREE.CylinderGeometry(0.16, 0.16, 0.05, 12),
  potion: new THREE.IcosahedronGeometry(0.2, 0),
};
const MAT = {
  bullet: new THREE.MeshBasicMaterial({ color: 0x8fe8ff }),
  enemyBullet: new THREE.MeshBasicMaterial({ color: 0xffa04a }),
  coin: new THREE.MeshStandardMaterial({ color: 0xf0c05a, emissive: 0x8a6a1a, roughness: 0.3, metalness: 0.8 }),
  potion: new THREE.MeshStandardMaterial({ color: 0xe04a5a, emissive: 0x701020, roughness: 0.4 }),
};

// ============================== 游戏状态 ==============================
let state = 'title'; // title | playing | upgrade | dead
let dungeon = null;
let floorGroup = null;      // 当前层所有网格的容器
let runSeed = 0;
const run = { floor: 1, kills: 0, coins: 0, time: 0 };

const player = {
  x: 0, z: 0, hp: 100,
  mesh: null, light: null,
  fireCooldown: 0, invuln: 0,
  dashCd: 0, dashTime: 0, dashDir: { x: 0, z: 1 },
  stats: null,
};
function freshStats() {
  return { maxHp: 100, hp: 100, dmg: 12, fireRate: 3.2, shots: 1, pierce: 0,
           speed: 4.2, crit: 0.05, lifesteal: 0, bulletSpeed: 11 };
}

let enemies = [];
let bullets = [];        // 玩家弹体
let enemyBullets = [];
let pickups = [];
let particles = [];
let torchLights = [];
let portal = null;
let portalOpen = false;
let explored = null;     // 小地图探索标记
let shooting = false;
let shakeTime = 0;
const keys = {};
const mouseNDC = new THREE.Vector2();
const aimPoint = new THREE.Vector3();

// ============================== DOM ==============================
const $ = id => document.getElementById(id);
const hud = $('hud'), hpfill = $('hpfill'), hptext = $('hptext'), statsEl = $('stats'),
      dashhint = $('dashhint'), minimap = $('minimap'), mmCtx = minimap.getContext('2d'),
      toastEl = $('toast');
let toastTimer = 0;
function toast(msg, ms = 1800) {
  toastEl.textContent = msg;
  toastEl.style.opacity = 1;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.style.opacity = 0; }, ms);
}

// ============================== 玩家外观 ==============================
function buildPlayerMesh() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.26, 0.4, 4, 10),
    new THREE.MeshStandardMaterial({ color: 0x5a90ff, emissive: 0x2040a0, emissiveIntensity: 0.5, roughness: 0.5 }));
  body.position.y = 0.55;
  g.add(body);
  const hood = new THREE.Mesh(
    new THREE.ConeGeometry(0.3, 0.42, 10),
    new THREE.MeshStandardMaterial({ color: 0x2a4a9a, roughness: 0.6 }));
  hood.position.y = 1.0;
  g.add(hood);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x8fe8ff });
  for (const dx of [-0.09, 0.09]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), eyeMat);
    eye.position.set(dx, 0.72, -0.22);
    g.add(eye);
  }
  const light = new THREE.PointLight(0xffd9a0, 3.6, 13, 1.1);
  light.position.y = 1.6;
  g.add(light);
  player.light = light;
  return g;
}

// ============================== 建层 ==============================
function buildFloor(floorNum) {
  // 清理上一层
  if (floorGroup) {
    scene.remove(floorGroup);
    floorGroup.traverse(o => { if (o.geometry && !Object.values(GEO).includes(o.geometry)) o.geometry.dispose(); });
  }
  bullets = []; enemyBullets = []; enemies = []; pickups = []; particles = []; torchLights = [];
  portalOpen = false;

  dungeon = generateDungeon({ seed: runSeed + floorNum * 7919, floor: floorNum });
  explored = new Uint8Array(dungeon.width * dungeon.height);
  floorGroup = new THREE.Group();
  scene.add(floorGroup);

  const rand = mulberry32(runSeed + floorNum * 131);

  // 地板 + 墙（只渲染贴着地板的墙壳）——InstancedMesh
  const floorTiles = [], wallTiles = [];
  for (let y = 0; y < dungeon.height; y++)
    for (let x = 0; x < dungeon.width; x++) {
      const t = tileAt(dungeon, x, y);
      if (t !== T.WALL) { floorTiles.push([x, y]); continue; }
      let nearFloor = false;
      for (let dy = -1; dy <= 1 && !nearFloor; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if (tileAt(dungeon, x + dx, y + dy) !== T.WALL) { nearFloor = true; break; }
      if (nearFloor) wallTiles.push([x, y]);
    }

  const m4 = new THREE.Matrix4();
  const col = new THREE.Color();

  const floorMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 0.12, 1),
    new THREE.MeshStandardMaterial({ roughness: 0.9 }),
    floorTiles.length);
  floorTiles.forEach(([x, y], i) => {
    m4.setPosition(x + 0.5, -0.06, y + 0.5);
    floorMesh.setMatrixAt(i, m4);
    const v = 0.85 + rand() * 0.3;
    floorMesh.setColorAt(i, col.setRGB(0.32 * v, 0.29 * v, 0.38 * v));
  });
  floorMesh.instanceColor.needsUpdate = true;
  floorGroup.add(floorMesh);

  const wallMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, WALL_H, 1),
    new THREE.MeshStandardMaterial({ roughness: 0.95 }),
    wallTiles.length);
  wallTiles.forEach(([x, y], i) => {
    m4.setPosition(x + 0.5, WALL_H / 2, y + 0.5);
    wallMesh.setMatrixAt(i, m4);
    const v = 0.8 + rand() * 0.4;
    wallMesh.setColorAt(i, col.setRGB(0.22 * v, 0.19 * v, 0.28 * v));
  });
  wallMesh.instanceColor.needsUpdate = true;
  floorGroup.add(wallMesh);

  // 火把：随机房间放光源（余烬氛围）
  const torchRooms = [...dungeon.rooms].sort(() => rand() - 0.5).slice(0, 6);
  for (const r of torchRooms) {
    const tx = r.x + 1 + Math.floor(rand() * (r.w - 2)) + 0.5;
    const tz = r.y + 1 + Math.floor(rand() * (r.h - 2)) + 0.5;
    const ember = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.5, 0.18),
      new THREE.MeshStandardMaterial({ color: 0x3a2a1a, emissive: 0xff7a20, emissiveIntensity: 1.6 }));
    ember.position.set(tx, 0.25, tz);
    floorGroup.add(ember);
    const l = new THREE.PointLight(0xff8a30, 1.4, 6, 1.5);
    l.position.set(tx, 1.0, tz);
    floorGroup.add(l);
    torchLights.push({ light: l, base: 1.4, phase: rand() * 10 });
  }

  // 传送门（初始锁定：红色）
  portal = new THREE.Group();
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.5, 0.08, 10, 28),
    new THREE.MeshStandardMaterial({ color: 0x4a4a5a, emissive: 0xd92a2a, emissiveIntensity: 1.2 }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.15;
  portal.add(ring);
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xd92a2a, transparent: true, opacity: 0.7 }));
  core.position.y = 0.5;
  portal.add(core);
  const plight = new THREE.PointLight(0xd92a2a, 1.2, 5);
  plight.position.y = 1;
  portal.add(plight);
  portal.position.set(dungeon.exit.x + 0.5, 0, dungeon.exit.y + 0.5);
  portal.userData = { ring, core, plight };
  floorGroup.add(portal);

  // 怪物
  const hpScale = 1 + 0.24 * (floorNum - 1);
  const dmgScale = 1 + 0.12 * (floorNum - 1);
  for (const sp of dungeon.enemySpawns) {
    const def = ENEMY_TYPES[sp.type];
    let mesh;
    const mat = new THREE.MeshStandardMaterial({ color: def.color, emissive: def.color, emissiveIntensity: 0.45, roughness: 0.6 });
    if (sp.type === 'chaser') mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(def.radius, 0), mat);
    else if (sp.type === 'spitter') mesh = new THREE.Mesh(new THREE.ConeGeometry(def.radius, 0.7, 8), mat);
    else { mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(def.radius, 0), mat); }
    mesh.position.set(sp.x + 0.5, 0.45, sp.y + 0.5);
    floorGroup.add(mesh);
    enemies.push({
      type: sp.type, def, mesh, mat,
      x: sp.x + 0.5, z: sp.y + 0.5,
      hp: def.hp * hpScale, maxHp: def.hp * hpScale,
      dmg: def.dmg * dmgScale,
      aggro: false, shootCd: 1 + rand(), wanderT: 0, wander: { x: 0, z: 0 },
      flash: 0, bob: rand() * 10,
    });
  }

  // 拾取物
  for (const p of dungeon.pickups) {
    const mesh = new THREE.Mesh(
      p.type === 'coin' ? GEO.coin : GEO.potion,
      p.type === 'coin' ? MAT.coin : MAT.potion);
    mesh.position.set(p.x + 0.5, 0.3, p.y + 0.5);
    if (p.type === 'coin') mesh.rotation.x = Math.PI / 2;
    floorGroup.add(mesh);
    pickups.push({ type: p.type, mesh, x: p.x + 0.5, z: p.y + 0.5, spin: rand() * 10 });
  }

  // 玩家落位
  if (!player.mesh) { player.mesh = buildPlayerMesh(); scene.add(player.mesh); }
  player.x = dungeon.start.x + 0.5;
  player.z = dungeon.start.y + 0.5;
  player.invuln = 1.2;

  camera.position.set(player.x + CAM_OFFSET.x, CAM_OFFSET.y, player.z + CAM_OFFSET.z);
  toast(`第 ${floorNum} 层 · 消灭全部 ${enemies.length} 只怪物`, 2200);
}

// ============================== 碰撞 ==============================
function circleHitsWall(px, pz, r) {
  const minX = Math.floor(px - r), maxX = Math.floor(px + r);
  const minZ = Math.floor(pz - r), maxZ = Math.floor(pz + r);
  for (let tz = minZ; tz <= maxZ; tz++)
    for (let tx = minX; tx <= maxX; tx++) {
      if (tileAt(dungeon, tx, tz) !== T.WALL) continue;
      const cx = Math.max(tx, Math.min(px, tx + 1));
      const cz = Math.max(tz, Math.min(pz, tz + 1));
      if ((px - cx) ** 2 + (pz - cz) ** 2 < r * r) return true;
    }
  return false;
}
function moveCircle(ent, dx, dz, r) {
  const nx = ent.x + dx;
  if (!circleHitsWall(nx, ent.z, r)) ent.x = nx;
  const nz = ent.z + dz;
  if (!circleHitsWall(ent.x, nz, r)) ent.z = nz;
}

// ============================== 粒子 ==============================
function burst(x, y, z, color, n = 6, spd = 2.5) {
  for (let i = 0; i < n; i++) {
    const mesh = new THREE.Mesh(GEO.particle, new THREE.MeshBasicMaterial({ color }));
    mesh.position.set(x, y, z);
    floorGroup.add(mesh);
    const a = Math.random() * Math.PI * 2;
    particles.push({
      mesh,
      vx: Math.cos(a) * spd * (0.4 + Math.random()),
      vy: 1.5 + Math.random() * 2,
      vz: Math.sin(a) * spd * (0.4 + Math.random()),
      life: 0.4 + Math.random() * 0.3,
    });
  }
}

// ============================== 射击 ==============================
function playerShoot() {
  const s = player.stats;
  const dx = aimPoint.x - player.x, dz = aimPoint.z - player.z;
  const len = Math.hypot(dx, dz) || 1;
  const baseAngle = Math.atan2(dz / len, dx / len);
  const n = s.shots;
  for (let i = 0; i < n; i++) {
    const spread = n === 1 ? 0 : (i - (n - 1) / 2) * 0.14;
    const a = baseAngle + spread;
    const mesh = new THREE.Mesh(GEO.bullet, MAT.bullet);
    mesh.position.set(player.x, 0.6, player.z);
    floorGroup.add(mesh);
    bullets.push({ mesh, x: player.x, z: player.z,
                   vx: Math.cos(a) * s.bulletSpeed, vz: Math.sin(a) * s.bulletSpeed,
                   life: 1.4, pierce: s.pierce, hit: new Set() });
  }
  sfx.shoot();
}

function enemyShoot(e) {
  const dx = player.x - e.x, dz = player.z - e.z;
  const len = Math.hypot(dx, dz) || 1;
  const spd = e.def.bulletSpeed;
  const mesh = new THREE.Mesh(GEO.enemyBullet, MAT.enemyBullet);
  mesh.position.set(e.x, 0.55, e.z);
  floorGroup.add(mesh);
  enemyBullets.push({ mesh, x: e.x, z: e.z, vx: dx / len * spd, vz: dz / len * spd, life: 3, dmg: e.dmg });
}

// ============================== 伤害 ==============================
function damagePlayer(amount, srcX, srcZ) {
  if (player.invuln > 0 || state !== 'playing') return;
  player.stats.hp -= amount;
  player.invuln = 0.8;
  shakeTime = 0.35;
  sfx.hurt();
  burst(player.x, 0.7, player.z, 0xd94a4a, 8);
  // 击退
  const dx = player.x - srcX, dz = player.z - srcZ;
  const len = Math.hypot(dx, dz) || 1;
  moveCircle(player, dx / len * 0.5, dz / len * 0.5, PLAYER_RADIUS);
  if (player.stats.hp <= 0) die();
}

function damageEnemy(e, amount) {
  let dmg = amount;
  if (Math.random() < player.stats.crit) { dmg *= 2; }
  e.hp -= dmg;
  e.flash = 0.12;
  e.aggro = true;
  sfx.hit();
  if (e.hp <= 0) killEnemy(e);
}

function killEnemy(e) {
  run.kills++;
  sfx.kill();
  burst(e.x, 0.5, e.z, e.def.color, 12, 3.5);
  if (player.stats.lifesteal > 0)
    player.stats.hp = Math.min(player.stats.maxHp, player.stats.hp + player.stats.lifesteal);
  if (e.def.drops === 'potion') {
    const mesh = new THREE.Mesh(GEO.potion, MAT.potion);
    mesh.position.set(e.x, 0.3, e.z);
    floorGroup.add(mesh);
    pickups.push({ type: 'potion', mesh, x: e.x, z: e.z, spin: 0 });
  }
  floorGroup.remove(e.mesh);
  e.dead = true;
  enemies = enemies.filter(x => !x.dead);
  if (enemies.length === 0 && !portalOpen) openPortal();
}

function openPortal() {
  portalOpen = true;
  const { ring, core, plight } = portal.userData;
  ring.material.emissive.setHex(0x2ad9c8);
  core.material.color.setHex(0x2ad9c8);
  plight.color.setHex(0x2ad9c8);
  plight.intensity = 2.2;
  sfx.portal();
  toast('✦ 传送门已开启 ✦', 2500);
}

function die() {
  state = 'dead';
  sfx.death();
  shooting = false;
  $('deadstats').innerHTML =
    `你抵达了 <b>第 ${run.floor} 层</b><br>` +
    `击杀 <b>${run.kills}</b> 只怪物 · 拾取 <b>${run.coins}</b> 枚余烬币<br>` +
    `存活 <b>${Math.floor(run.time / 60)}分${Math.floor(run.time % 60)}秒</b>`;
  $('dead').classList.remove('hidden');
}

// ============================== 升级 ==============================
function showUpgradeChoice() {
  state = 'upgrade';
  shooting = false;
  sfx.upgrade();
  const pool = [...UPGRADES];
  const picks = [];
  while (picks.length < 3 && pool.length)
    picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  const cardsEl = $('cards');
  cardsEl.innerHTML = '';
  for (const u of picks) {
    const div = document.createElement('div');
    div.className = 'card';
    div.innerHTML = `<div class="icon">${u.icon}</div><div class="name">${u.name}</div><div class="desc">${u.desc}</div>`;
    div.onclick = () => {
      u.apply(player.stats);
      $('upgrade').classList.add('hidden');
      run.floor++;
      buildFloor(run.floor);
      state = 'playing';
    };
    cardsEl.appendChild(div);
  }
  $('upgrade').classList.remove('hidden');
}

// ============================== 小地图 ==============================
function drawMinimap() {
  const w = dungeon.width, h = dungeon.height, px = 3;
  mmCtx.clearRect(0, 0, minimap.width, minimap.height);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!explored[y * w + x]) continue;
      const t = tileAt(dungeon, x, y);
      if (t === T.WALL) mmCtx.fillStyle = '#2a2536';
      else if (t === T.EXIT) mmCtx.fillStyle = portalOpen ? '#2ad9c8' : '#d92a2a';
      else mmCtx.fillStyle = '#55506a';
      mmCtx.fillRect(x * px, y * px, px, px);
    }
  mmCtx.fillStyle = '#ffffff';
  mmCtx.fillRect(Math.floor(player.x) * px, Math.floor(player.z) * px, px, px);
}

function revealAround() {
  const cx = Math.floor(player.x), cz = Math.floor(player.z), R = 6;
  for (let dz = -R; dz <= R; dz++)
    for (let dx = -R; dx <= R; dx++) {
      if (dx * dx + dz * dz > R * R) continue;
      const x = cx + dx, z = cz + dz;
      if (x >= 0 && z >= 0 && x < dungeon.width && z < dungeon.height)
        explored[z * dungeon.width + x] = 1;
    }
}

// ============================== 输入 ==============================
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'KeyR' && state === 'dead') restart();
  if ((e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') && state === 'playing') {
    e.preventDefault();
    tryDash();
  }
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('mousemove', e => {
  mouseNDC.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
});
addEventListener('mousedown', e => { if (e.button === 0) shooting = true; });
addEventListener('mouseup', e => { if (e.button === 0) shooting = false; });
addEventListener('contextmenu', e => e.preventDefault());

function tryDash() {
  if (player.dashCd > 0 || player.dashTime > 0) return;
  let dx = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  let dz = (keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0);
  if (dx === 0 && dz === 0) {
    dx = aimPoint.x - player.x; dz = aimPoint.z - player.z;
  }
  const len = Math.hypot(dx, dz) || 1;
  player.dashDir = { x: dx / len, z: dz / len };
  player.dashTime = 0.18;
  player.dashCd = 1.6;
  player.invuln = Math.max(player.invuln, 0.3);
  sfx.dash();
}

// ============================== 主循环 ==============================
const raycaster = new THREE.Raycaster();
const aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.6);
const clock = new THREE.Clock();

function update(dt) {
  run.time += dt;
  const s = player.stats;

  // 瞄准点
  raycaster.setFromCamera(mouseNDC, camera);
  raycaster.ray.intersectPlane(aimPlane, aimPoint);

  // 移动
  let mx = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  let mz = (keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0);
  const mlen = Math.hypot(mx, mz);
  if (mlen > 0) { mx /= mlen; mz /= mlen; }
  let spd = s.speed;
  if (player.dashTime > 0) {
    player.dashTime -= dt;
    mx = player.dashDir.x; mz = player.dashDir.z;
    spd = s.speed * 3.4;
  }
  moveCircle(player, mx * spd * dt, mz * spd * dt, PLAYER_RADIUS);
  player.dashCd = Math.max(0, player.dashCd - dt);
  player.invuln = Math.max(0, player.invuln - dt);

  // 玩家朝向 & 网格
  player.mesh.position.set(player.x, 0, player.z);
  const faceA = Math.atan2(aimPoint.x - player.x, aimPoint.z - player.z);
  player.mesh.rotation.y = faceA + Math.PI;
  player.mesh.visible = !(player.invuln > 0 && Math.floor(player.invuln * 12) % 2 === 0);

  // 射击
  player.fireCooldown -= dt;
  if (shooting && player.fireCooldown <= 0) {
    playerShoot();
    player.fireCooldown = 1 / s.fireRate;
  }

  // 玩家弹体
  for (const b of bullets) {
    b.x += b.vx * dt; b.z += b.vz * dt; b.life -= dt;
    b.mesh.position.set(b.x, 0.6, b.z);
    if (b.life <= 0 || circleHitsWall(b.x, b.z, 0.1)) {
      if (b.life > 0) burst(b.x, 0.6, b.z, 0x8fe8ff, 3, 1.5);
      b.dead = true; floorGroup.remove(b.mesh); continue;
    }
    for (const e of enemies) {
      if (b.hit.has(e)) continue;
      const d2 = (e.x - b.x) ** 2 + (e.z - b.z) ** 2;
      const r = e.def.radius + 0.14;
      if (d2 < r * r) {
        b.hit.add(e);
        damageEnemy(e, s.dmg);
        burst(b.x, 0.6, b.z, 0x8fe8ff, 4, 2);
        if (b.pierce-- <= 0) { b.dead = true; floorGroup.remove(b.mesh); }
        break;
      }
    }
  }
  bullets = bullets.filter(b => !b.dead);

  // 敌方弹体
  for (const b of enemyBullets) {
    b.x += b.vx * dt; b.z += b.vz * dt; b.life -= dt;
    b.mesh.position.set(b.x, 0.55, b.z);
    if (b.life <= 0 || circleHitsWall(b.x, b.z, 0.12)) {
      b.dead = true; floorGroup.remove(b.mesh); continue;
    }
    const d2 = (player.x - b.x) ** 2 + (player.z - b.z) ** 2;
    const r = PLAYER_RADIUS + 0.14;
    if (d2 < r * r) {
      damagePlayer(b.dmg, b.x, b.z);
      b.dead = true; floorGroup.remove(b.mesh);
    }
  }
  enemyBullets = enemyBullets.filter(b => !b.dead);

  // 怪物 AI
  for (const e of enemies) {
    const dx = player.x - e.x, dz = player.z - e.z;
    const dist = Math.hypot(dx, dz);
    if (!e.aggro && dist < 9 && hasLineOfSight(dungeon, e.x, e.z, player.x, player.z))
      e.aggro = true;

    let vx = 0, vz = 0;
    if (e.aggro) {
      if (e.type === 'spitter') {
        const los = hasLineOfSight(dungeon, e.x, e.z, player.x, player.z);
        if (!los || dist > 7) { vx = dx / dist; vz = dz / dist; }
        else if (dist < 3.5)  { vx = -dx / dist; vz = -dz / dist; }
        e.shootCd -= dt;
        if (los && dist < 9 && e.shootCd <= 0) {
          enemyShoot(e);
          e.shootCd = e.def.shootCd;
        }
      } else {
        vx = dx / dist; vz = dz / dist;
      }
    } else {
      // 闲逛
      e.wanderT -= dt;
      if (e.wanderT <= 0) {
        e.wanderT = 1.5 + Math.random() * 2;
        const a = Math.random() * Math.PI * 2;
        e.wander = Math.random() < 0.4 ? { x: 0, z: 0 } : { x: Math.cos(a), z: Math.sin(a) };
      }
      vx = e.wander.x * 0.35; vz = e.wander.z * 0.35;
    }

    // 同伴分离，避免堆叠
    for (const o of enemies) {
      if (o === e) continue;
      const ox = e.x - o.x, oz = e.z - o.z;
      const od = Math.hypot(ox, oz);
      const minD = e.def.radius + o.def.radius + 0.05;
      if (od > 0.001 && od < minD) { vx += ox / od * 0.8; vz += oz / od * 0.8; }
    }

    moveCircle(e, vx * e.def.speed * dt, vz * e.def.speed * dt, e.def.radius);

    // 接触伤害
    const cr = e.def.radius + PLAYER_RADIUS + 0.05;
    if (dist < cr) damagePlayer(e.dmg, e.x, e.z);

    // 外观
    e.bob += dt * 4;
    e.mesh.position.set(e.x, 0.45 + Math.sin(e.bob) * 0.06, e.z);
    e.mesh.rotation.y += dt * (e.type === 'chaser' ? 2 : 0.5);
    if (e.flash > 0) {
      e.flash -= dt;
      e.mat.emissiveIntensity = 1.6;
    } else e.mat.emissiveIntensity = 0.45;
  }

  // 拾取物
  for (const p of pickups) {
    p.spin += dt * 3;
    p.mesh.rotation.y = p.spin;
    p.mesh.position.y = 0.3 + Math.sin(p.spin) * 0.06;
    const d2 = (player.x - p.x) ** 2 + (player.z - p.z) ** 2;
    if (d2 < 0.45 * 0.45) {
      if (p.type === 'coin') { run.coins++; sfx.pickup(); }
      else { s.hp = Math.min(s.maxHp, s.hp + 30); sfx.potion(); toast('生命 +30', 1000); }
      p.dead = true;
      floorGroup.remove(p.mesh);
    }
  }
  pickups = pickups.filter(p => !p.dead);

  // 粒子
  for (const p of particles) {
    p.life -= dt;
    p.vy -= 7 * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y = Math.max(0.04, p.mesh.position.y + p.vy * dt);
    p.mesh.position.z += p.vz * dt;
    p.mesh.scale.setScalar(Math.max(0.05, p.life * 2));
    if (p.life <= 0) { p.dead = true; floorGroup.remove(p.mesh); p.mesh.material.dispose(); }
  }
  particles = particles.filter(p => !p.dead);

  // 火把闪烁
  for (const t of torchLights)
    t.light.intensity = t.base + Math.sin(run.time * 9 + t.phase) * 0.35 + Math.random() * 0.15;

  // 传送门
  portal.userData.ring.rotation.z += dt * (portalOpen ? 2.5 : 0.6);
  portal.userData.core.position.y = 0.5 + Math.sin(run.time * 3) * 0.1;
  if (portalOpen) {
    const d2 = (player.x - portal.position.x) ** 2 + (player.z - portal.position.z) ** 2;
    if (d2 < 0.7 * 0.7) showUpgradeChoice();
  }

  // 相机跟随 + 抖动
  shakeTime = Math.max(0, shakeTime - dt);
  const shake = shakeTime > 0 ? shakeTime * 0.35 : 0;
  const target = new THREE.Vector3(player.x + CAM_OFFSET.x, CAM_OFFSET.y, player.z + CAM_OFFSET.z);
  camera.position.lerp(target, 1 - Math.pow(0.001, dt));
  camera.position.x += (Math.random() - 0.5) * shake;
  camera.position.y += (Math.random() - 0.5) * shake;
  camera.lookAt(player.x, 0.4, player.z);

  revealAround();
}

function updateHUD() {
  const s = player.stats;
  hpfill.style.width = Math.max(0, s.hp / s.maxHp * 100) + '%';
  hptext.textContent = `${Math.ceil(Math.max(0, s.hp))} / ${s.maxHp}`;
  statsEl.innerHTML =
    `第 <b>${run.floor}</b> 层 &nbsp; 余烬币 <b>${run.coins}</b><br>` +
    `击杀 <b>${run.kills}</b> &nbsp; 剩余怪物 <b>${enemies.length}</b>${portalOpen ? ' · <span style="color:#2ad9c8">传送门已开启</span>' : ''}`;
  if (player.dashCd > 0) {
    dashhint.className = '';
    dashhint.textContent = `冲刺冷却 ${player.dashCd.toFixed(1)}s`;
  } else {
    dashhint.className = 'ready';
    dashhint.textContent = '冲刺就绪 (Shift/空格)';
  }
}

function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (state === 'playing') {
    update(dt);
    updateHUD();
    drawMinimap();
  }
  renderer.render(scene, camera);
}

// ============================== 开局 / 重开 ==============================
function newRun() {
  runSeed = (Math.random() * 2 ** 31) | 0;
  run.floor = 1; run.kills = 0; run.coins = 0; run.time = 0;
  player.stats = freshStats();
  player.dashCd = 0; player.dashTime = 0; player.fireCooldown = 0;
  buildFloor(1);
  hud.style.display = '';
  minimap.style.display = '';
  state = 'playing';
}

function restart() {
  $('dead').classList.add('hidden');
  newRun();
}

$('startbtn').onclick = () => {
  sfx.init();
  $('title').classList.add('hidden');
  newRun();
};
$('retrybtn').onclick = restart;

// 无头测试钩子（不影响正常游玩）
window.__DE = {
  get state() { return state; },
  get run() { return { ...run }; },
  get enemyCount() { return enemies.length; },
  get portalOpen() { return portalOpen; },
  get player() { return { x: player.x, z: player.z, hp: player.stats?.hp, maxHp: player.stats?.maxHp }; },
  exitPos() { return { x: dungeon.exit.x + 0.5, z: dungeon.exit.y + 0.5 }; },
  teleport(x, z) { player.x = x; player.z = z; },
  killAll() { [...enemies].forEach(e => damageEnemy(e, 1e9)); },
  hurt(n) { player.invuln = 0; damagePlayer(n, player.x + 1, player.z); },
};

loop();
