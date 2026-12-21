import * as THREE from 'three';
import { World, VOX, SX, SY, SZ, LAYER, MATERIALS, MAT, hash3 } from './world.js';
import { ChunkRenderer } from './mesher.js';
import { RigidBodies } from './rigid.js';
import { Debris, Particles, Shockwaves, Scorch } from './fx.js';
import { Sfx } from './audio.js';
import { Sky } from './sky.js';
import { Player } from './player.js';
import { buildHighStreet, buildWall, buildTower } from './town.js';

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.08, 450);
camera.rotation.order = 'YXZ';

const hemi = new THREE.HemisphereLight('#cfe6ff', '#6b6a55', 1.4);
scene.add(hemi);

const sun = new THREE.DirectionalLight('#fff0d2', 2.5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -46; sc.right = 46; sc.top = 46; sc.bottom = -46; sc.near = 5; sc.far = 160;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.03;
scene.add(sun);

const moon = new THREE.DirectionalLight('#8ab0ff', 0);
scene.add(moon);

const sky = new Sky(scene, sun, moon, hemi);

const flash = new THREE.PointLight('#ffa040', 0, 70, 1.4);
scene.add(flash);

// Ground + build pad
function grassTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#5a883d'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 700; i++) {
    g.fillStyle = Math.random() < 0.5 ? '#679647' : '#4e7935';
    g.fillRect(Math.random() * 128, Math.random() * 128, 4, 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(160, 160);
  t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(800, 800),
  new THREE.MeshLambertMaterial({ map: grassTexture() })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// ---------- core systems ----------
const world = new World();
const chunks = new ChunkRenderer(scene, world);
const debris = new Debris(scene, world, 7000);
const rigid = new RigidBodies(scene, world, debris);
const particles = new Particles(scene, 5000);
const shockwaves = new Shockwaves(scene, 8);
const scorch = new Scorch(scene, 50);
const sfx = new Sfx();
const player = new Player(world, camera);

rigid.onShatter = (b) => {
  sfx.rumble(b.pos, Math.min(0.85, b.n / 180));
  for (let i = 0; i < Math.min(25, Math.ceil(b.n / 6)); i++) {
    particles.emit(
      b.pos.x + (Math.random() - 0.5) * 2, b.pos.y + 0.3, b.pos.z + (Math.random() - 0.5) * 2,
      (Math.random() - 0.5) * 3, 1 + Math.random() * 2, (Math.random() - 0.5) * 3,
      1.2 + Math.random(), 0.4 + Math.random() * 0.5, 3, 0.72, 0.68, 0.62
    );
  }
};

// ---------- HUD + Toast ----------
const overlay = document.getElementById('overlay');
const toolsEl = document.getElementById('tools');
const matsEl = document.getElementById('mats');
const hintEl = document.getElementById('hint');
const statTextEl = document.getElementById('statText');
const progressBarEl = document.getElementById('progressBar');
const toastEl = document.getElementById('toast');
let toastTimer = 0;

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.style.opacity = '0'; }, 2400);
}

const TOOLS = [
  { name: 'Build',   hint: 'LMB place · RMB remove · Q/E material · M box mode · Ctrl+Z undo' },
  { name: 'Shotgun', hint: 'LMB buckshot spread · shatters glass windows & chips walls' },
  { name: 'Rocket',  hint: 'LMB fire RPG · fast direct blast (radius ~3.5 m)' },
  { name: 'Grenade', hint: 'LMB throw frag · bounces through windows · 2.5 s fuse' },
  { name: 'C4',      hint: 'LMB stick charge · RMB or F detonate all in chain' },
  { name: 'Buster',  hint: 'LMB bunker-buster · drills through outer walls before detonating inside' },
  { name: 'Cluster', hint: 'LMB mortar shell · splits into 7 bomblets across the street' },
  { name: 'MOAB',    hint: 'LMB call airstrike bomb on crosshair · massive blast & collapse' },
];

let tool = 2; // Start with Rocket ready for instant fun!
let material = MAT.BRICK;
let buildMode = 0; // 0 = single, 1 = box fill
let boxAnchor = null;
const undoStack = [];
let currentPreset = 'town';
let currentSeed = 1337;

TOOLS.forEach((t, i) => {
  const e = document.createElement('div');
  e.className = 'slot';
  e.innerHTML = `<b>${i + 1}</b>${t.name}`;
  toolsEl.appendChild(e);
});
MATERIALS.forEach((m, i) => {
  if (!m) return;
  const e = document.createElement('div');
  e.className = 'swatch';
  e.style.background = m.transparent ? `linear-gradient(135deg, ${m.color}, #e8f7ff)` : m.color;
  e.title = m.name;
  matsEl.appendChild(e);
});

function refreshHud() {
  [...toolsEl.children].forEach((e, i) => e.classList.toggle('sel', i === tool));
  [...matsEl.children].forEach((e, i) => e.classList.toggle('sel', i + 1 === material));
  matsEl.style.display = tool === 0 ? 'flex' : 'none';
  const modeStr = tool === 0 ? ` · ${MATERIALS[material].name} (${buildMode ? 'Box' : 'Single'})` : '';
  hintEl.textContent = TOOLS[tool].hint + modeStr;
}
function setTool(i) { tool = i; boxAnchor = null; refreshHud(); }
function cycleMat(dir) {
  material = ((material - 1 + dir + MATERIALS.length - 1) % (MATERIALS.length - 1)) + 1;
  refreshHud();
}
refreshHud();

// ---------- scene loading ----------
function clearAll() {
  world.clear();
  debris.clear();
  rigid.clear();
  particles.clear();
  scorch.clear();
  clearProjectiles();
  undoStack.length = 0;
  boxAnchor = null;
}

function loadTown(seed = (Math.random() * 999999) | 0) {
  clearAll();
  currentPreset = 'town';
  currentSeed = buildHighStreet(world, seed);
  // Spawn player on the High Street looking down the avenue
  player.pos.set(0, 0.55, 24);
  player.vel.set(0, 0, 0);
  player.yaw = 0;
  player.pitch = 0.04;
  player.fly = false;
  toast(`High Street #${currentSeed} — ready to demolish!`);
}

function loadPreset(name) {
  clearAll();
  currentPreset = name;
  if (name === 'wall') {
    buildWall(world);
    player.pos.set(0, 0.5, 10); player.yaw = 0; player.pitch = 0.05;
    toast('Brick Wall spawned');
  } else if (name === 'tower') {
    buildTower(world, SX >> 1, (SZ >> 1) - 10);
    player.pos.set(0, 0.5, 14); player.yaw = 0; player.pitch = 0.22;
    toast('Stone Tower spawned');
  } else {
    loadTown(currentSeed);
  }
}

// ---------- input ----------
const keys = {};
let locked = false;
let primary = false, secondary = false, cooldown = 0;

overlay.addEventListener('click', () => { sfx.init(); renderer.domElement.requestPointerLock(); });
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === renderer.domElement;
  overlay.style.display = locked ? 'none' : 'flex';
  if (!locked) { primary = secondary = false; for (const k in keys) keys[k] = false; }
});
document.addEventListener('mousemove', (e) => {
  if (!locked) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch = Math.max(-1.55, Math.min(1.55, player.pitch - e.movementY * 0.0022));
});
document.addEventListener('mousedown', (e) => {
  if (!locked) return;
  if (e.button === 0) { primary = true; cooldown = 0; }
  if (e.button === 2) { secondary = true; cooldown = 0; }
});
document.addEventListener('mouseup', (e) => {
  if (e.button === 0) primary = false;
  if (e.button === 2) secondary = false;
});
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('wheel', (e) => {
  if (!locked) return;
  const dir = e.deltaY > 0 ? 1 : -1;
  if (tool === 0) cycleMat(dir);
  else setTool((tool + dir + TOOLS.length) % TOOLS.length);
});

document.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys[e.code] = true;
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); undoBuild(); return; }
  if (!locked) return;
  if (e.code.startsWith('Digit')) {
    const n = +e.code.slice(5) - 1;
    if (n >= 0 && n < TOOLS.length) setTool(n);
  } else if (e.code === 'KeyQ') cycleMat(-1);
  else if (e.code === 'KeyE') cycleMat(1);
  else if (e.code === 'KeyM') { buildMode = 1 - buildMode; boxAnchor = null; refreshHud(); toast(`Build mode: ${buildMode ? 'Box fill' : 'Single'}`); }
  else if (e.code === 'KeyF') detonateAll();
  else if (e.code === 'KeyV') { player.fly = !player.fly; toast(player.fly ? 'Fly mode' : 'Walk mode'); }
  else if (e.code === 'KeyG') throwCrate();
  else if (e.code === 'KeyH') loadTown();
  else if (e.code === 'KeyB') loadPreset('wall');
  else if (e.code === 'KeyT') loadPreset('tower');
  else if (e.code === 'KeyR') loadPreset(currentPreset);
  else if (e.code === 'KeyN') { clearAll(); toast('Cleared world'); }
  else if (e.code === 'BracketLeft') { sky.advance(-1.5); toast(`Time: ${sky.label}`); }
  else if (e.code === 'BracketRight') { sky.advance(1.5); toast(`Time: ${sky.label}`); }
  else if (e.code === 'KeyP') { sky.paused = !sky.paused; toast(sky.paused ? 'Sun paused' : 'Sun running'); }
  else if (e.code === 'KeyK') { localStorage.setItem('voxel_town_save', world.serialize()); toast('Saved world to browser storage'); }
  else if (e.code === 'KeyL') {
    const s = localStorage.getItem('voxel_town_save');
    if (s) { clearAll(); world.deserialize(s); toast('Loaded saved world'); }
    else toast('No saved world found');
  }
});
document.addEventListener('keyup', (e) => { keys[e.code] = false; });
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- projectiles & weapons ----------
const projectiles = [];
const charges = [];
const tracers = [];
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpDir = new THREE.Vector3();
let shake = 0, flashT = 0, flashBase = 0, pendingSupport = -1, clock = 0;

const rocketGeo = new THREE.BoxGeometry(0.12, 0.12, 0.55);
const rocketMat = new THREE.MeshBasicMaterial({ color: '#ff9a2a' });
const busterGeo = new THREE.CylinderGeometry(0.08, 0.12, 0.7, 8); busterGeo.rotateX(Math.PI / 2);
const busterMat = new THREE.MeshLambertMaterial({ color: '#3b4a5a' });
const nadeGeo = new THREE.SphereGeometry(0.14, 12, 8);
const nadeMat = new THREE.MeshLambertMaterial({ color: '#3d5a2a' });
const clusterGeo = new THREE.SphereGeometry(0.16, 12, 8);
const clusterMat = new THREE.MeshLambertMaterial({ color: '#d97b1e' });
const bombletGeo = new THREE.SphereGeometry(0.1, 8, 6);
const bombletMat = new THREE.MeshBasicMaterial({ color: '#ff5c1a' });
const moabGeo = new THREE.CylinderGeometry(0.32, 0.28, 1.5, 12);
const moabMat = new THREE.MeshLambertMaterial({ color: '#3a4236' });
const c4Geo = new THREE.BoxGeometry(0.38, 0.14, 0.24);
const c4MatOn = new THREE.MeshBasicMaterial({ color: '#ff2a2a' });
const c4MatOff = new THREE.MeshBasicMaterial({ color: '#6a1010' });

function clearProjectiles() {
  for (const p of projectiles) scene.remove(p.mesh);
  for (const c of charges) scene.remove(c.mesh);
  for (const t of tracers) scene.remove(t.line);
  projectiles.length = 0; charges.length = 0; tracers.length = 0;
}

function lookDir(out) { return out.set(0, 0, -1).applyEuler(camera.rotation).normalize(); }

function spawnTracer(a, b, color = '#ffe599') {
  const geo = new THREE.BufferGeometry().setFromPoints([a.clone(), b.clone()]);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 });
  const line = new THREE.Line(geo, mat);
  scene.add(line);
  tracers.push({ line, life: 0.08 });
}

function explode(x, y, z, R, power) {
  const center = tmpV.set(x, y, z);
  const Rw = R * VOX;
  const keep = debris.max - debris.n;
  const res = world.explode(x, y, z, R, (cx, cy, cz, mat, shade, d, dx, dy, dz) => {
    const isGlass = MATERIALS[mat].transparent;
    if (isGlass) {
      // Glass shatters into bright sparkling shards + fast debris
      if (Math.random() < 0.75 && debris.n < debris.max) {
        const sp = power * 0.7 + 3;
        debris.spawn(
          (cx + 0.5 - SX / 2) * VOX, (cy + 0.5) * VOX, (cz + 0.5 - SZ / 2) * VOX,
          dx * sp + (Math.random() - 0.5) * 5, dy * sp + 1 + Math.random() * 4, dz * sp + (Math.random() - 0.5) * 5,
          mat, 118, 2.2
        );
      }
      return;
    }
    if (Math.random() > 0.65 || keep <= 0) return;
    const f = Math.max(0.15, 1 - d / (R * 1.3));
    const sp = power * f * (0.5 + Math.random() * 0.7) + 1.5;
    debris.spawn(
      (cx + 0.5 - SX / 2) * VOX, (cy + 0.5) * VOX, (cz + 0.5 - SZ / 2) * VOX,
      dx * sp + (Math.random() - 0.5) * 3, dy * sp + 2 + Math.random() * 4, dz * sp + (Math.random() - 0.5) * 3,
      mat, shade
    );
  });

  debris.blast(x, y, z, Rw * 2.5, power * 0.35);
  rigid.blast(center, Rw * 2.8, power * 1.2);
  pendingSupport = clock + 0.16;

  particles.explosion(x, y, z, Rw);
  shockwaves.spawn(x, y, z, Rw);
  if (y < Rw * 1.3) scorch.spawn(x, z, Rw);

  // Dust cloud tinted with masonry
  const dustN = Math.min(45, Math.floor(10 + R * 2.2));
  for (let i = 0; i < dustN; i++) {
    const a = Math.random() * Math.PI * 2, sp = 1 + Math.random() * Rw * 1.1;
    particles.emit(
      x + Math.cos(a) * Rw * 0.4, Math.max(0.2, y + (Math.random() - 0.3) * Rw * 0.5), z + Math.sin(a) * Rw * 0.4,
      Math.cos(a) * sp, 0.8 + Math.random() * 2.5, Math.sin(a) * sp,
      2.2 + Math.random() * 2.2, 0.45 + Math.random() * 0.35 * Rw, 3, 0.72, 0.66, 0.60
    );
  }

  flash.position.set(x, y + 0.6, z);
  flashBase = 70 + R * 18; flashT = 1;
  const dist = camera.position.distanceTo(center);
  shake = Math.min(2.2, shake + (R * 0.32) / (1 + dist * 0.1));
  sfx.boom(center, R, camera.position);
  if (res.glassBroken > 0) sfx.glassShatter(center, Math.min(2.0, 0.6 + res.glassBroken * 0.08));

  // Chain-react nearby C4
  for (const c of charges) {
    if (c.pos.distanceTo(center) < Rw * 1.8 && c.fuse === Infinity) c.fuse = 0.05 + Math.random() * 0.12;
  }
}

function fireShotgun() {
  const baseDir = lookDir(tmpDir.clone());
  const origin = camera.position.clone().addScaledVector(baseDir, 0.4);
  let glassHits = 0;
  let lastHitPos = null;
  for (let p = 0; p < 12; p++) {
    const d = baseDir.clone();
    d.x += (Math.random() - 0.5) * 0.13;
    d.y += (Math.random() - 0.5) * 0.13;
    d.z += (Math.random() - 0.5) * 0.13;
    d.normalize();
    const hit = world.raycast(camera.position, d, 48);
    if (!hit) {
      spawnTracer(origin, origin.clone().addScaledVector(d, 30));
      continue;
    }
    const hp = camera.position.clone().addScaledVector(d, hit.t);
    spawnTracer(origin, hp);
    if (hit.y < 0) continue;
    const m = world.get(hit.x, hit.y, hit.z);
    if (!m) continue;
    lastHitPos = hp;
    const mat = MATERIALS[m];
    if (mat.transparent) {
      // Shatter a small cluster of adjacent glass panes!
      glassHits++;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 1 && Math.random() > 0.35) continue;
        const gx = hit.x + dx, gy = hit.y + dy, gz = hit.z + dz;
        if (world.get(gx, gy, gz) === m) {
          world.set(gx, gy, gz, 0);
          world.destroyed++;
          debris.spawn(
            (gx + 0.5 - SX / 2) * VOX, (gy + 0.5) * VOX, (gz + 0.5 - SZ / 2) * VOX,
            d.x * 9 + (Math.random() - 0.5) * 4, d.y * 9 + 1.5 + Math.random() * 2, d.z * 9 + (Math.random() - 0.5) * 4,
            m, 118, 2.5
          );
        }
      }
      pendingSupport = clock + 0.12;
    } else if (mat.hard <= 1.25 && Math.random() < 0.72) {
      const sh = world.shade[world.idx(hit.x, hit.y, hit.z)];
      world.set(hit.x, hit.y, hit.z, 0);
      world.destroyed++;
      debris.spawn(
        (hit.x + 0.5 - SX / 2) * VOX, (hit.y + 0.5) * VOX, (hit.z + 0.5 - SZ / 2) * VOX,
        -d.x * 3 + (Math.random() - 0.5) * 4, 2 + Math.random() * 2, -d.z * 3 + (Math.random() - 0.5) * 4,
        m, sh, 1.4
      );
      pendingSupport = clock + 0.15;
    } else {
      // Spark off hard steel/concrete
      for (let k = 0; k < 3; k++) {
        particles.emit(hp.x, hp.y, hp.z, -d.x * 4 + (Math.random() - 0.5) * 4, 2 + Math.random() * 3, -d.z * 4 + (Math.random() - 0.5) * 4, 0.3, 0.06, 2);
      }
    }
  }
  sfx.shotgun();
  if (glassHits > 0 && lastHitPos) sfx.glassShatter(lastHitPos, Math.min(1.6, 0.6 + glassHits * 0.2));
  shake = Math.min(1.0, shake + 0.22);
}

function fireRocket() {
  const dir = lookDir(tmpDir.clone());
  const mesh = new THREE.Mesh(rocketGeo, rocketMat);
  const pos = camera.position.clone().addScaledVector(dir, 0.8).add(tmpV2.set(0.2, -0.15, 0).applyEuler(camera.rotation));
  mesh.position.copy(pos); mesh.lookAt(pos.clone().add(dir));
  scene.add(mesh);
  projectiles.push({ type: 'rocket', mesh, pos, vel: dir.multiplyScalar(48), life: 8 });
  sfx.whoosh();
}

function fireBuster() {
  const dir = lookDir(tmpDir.clone());
  const mesh = new THREE.Mesh(busterGeo, busterMat);
  const pos = camera.position.clone().addScaledVector(dir, 0.8).add(tmpV2.set(0.2, -0.15, 0).applyEuler(camera.rotation));
  mesh.position.copy(pos); mesh.lookAt(pos.clone().add(dir));
  scene.add(mesh);
  projectiles.push({ type: 'buster', mesh, pos, vel: dir.multiplyScalar(58), life: 8, drill: 5 });
  sfx.thunk(120, 0.25, 'sawtooth');
}

function throwGrenade() {
  const dir = lookDir(tmpDir.clone());
  const mesh = new THREE.Mesh(nadeGeo, nadeMat);
  const pos = camera.position.clone().addScaledVector(dir, 0.8);
  mesh.position.copy(pos); mesh.castShadow = true;
  scene.add(mesh);
  projectiles.push({ type: 'grenade', mesh, pos, vel: dir.multiplyScalar(22).add(tmpV2.set(0, 3.8, 0)), life: 2.5 });
  sfx.thunk(420, 0.12);
}

function fireCluster() {
  const dir = lookDir(tmpDir.clone());
  const mesh = new THREE.Mesh(clusterGeo, clusterMat);
  const pos = camera.position.clone().addScaledVector(dir, 0.9);
  mesh.position.copy(pos); mesh.castShadow = true;
  scene.add(mesh);
  projectiles.push({ type: 'cluster', mesh, pos, vel: dir.multiplyScalar(28).add(tmpV2.set(0, 7.5, 0)), life: 1.4 });
  sfx.thunk(210, 0.22, 'triangle');
}

function callMoab() {
  const dir = lookDir(tmpDir);
  const hit = world.raycast(camera.position, dir, 140);
  const target = hit ? camera.position.clone().addScaledVector(dir, hit.t) : camera.position.clone().addScaledVector(dir, 30);
  const mesh = new THREE.Mesh(moabGeo, moabMat);
  const pos = new THREE.Vector3(target.x, Math.max(38, target.y + 32), target.z);
  mesh.position.copy(pos); mesh.castShadow = true;
  scene.add(mesh);
  projectiles.push({ type: 'moab', mesh, pos, vel: new THREE.Vector3(0, -24, 0), life: 6 });
  sfx.whoosh();
  toast('MOAB inbound!');
}

function placeC4() {
  const dir = lookDir(tmpDir);
  const hit = world.raycast(camera.position, dir, 40);
  if (!hit) return;
  const n = new THREE.Vector3(hit.px - hit.x, hit.py - hit.y, hit.pz - hit.z);
  const pos = camera.position.clone().addScaledVector(dir, hit.t).addScaledVector(n, 0.07);
  const mesh = new THREE.Mesh(c4Geo, c4MatOn);
  mesh.position.copy(pos);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.lengthSq() ? n : new THREE.Vector3(0, 1, 0));
  scene.add(mesh);
  charges.push({ mesh, pos, fuse: Infinity, host: hit.y >= 0 ? [hit.x, hit.y, hit.z] : null, t: Math.random() });
  sfx.thunk(920, 0.12);
}

function detonateAll() {
  let n = 0;
  for (const c of charges) {
    if (c.fuse === Infinity) { c.fuse = 0.05 + n * 0.08; n++; }
  }
  if (n > 0) sfx.thunk(1200, 0.12);
}

function throwCrate() {
  const dir = lookDir(tmpDir.clone());
  const pos = camera.position.clone().addScaledVector(dir, 1.5);
  rigid.addCrate(pos, dir.multiplyScalar(14).add(new THREE.Vector3(0, 3, 0)));
  sfx.thunk(300, 0.12);
}

function updateExplosives(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    const t = tracers[i];
    t.life -= dt;
    t.line.material.opacity = Math.max(0, t.life / 0.08);
    if (t.life <= 0) { scene.remove(t.line); t.line.geometry.dispose(); tracers.splice(i, 1); }
  }

  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    p.life -= dt;
    if (p.type === 'rocket' || p.type === 'buster') {
      const dist = p.vel.length() * dt, steps = Math.max(1, Math.ceil(dist / 0.2));
      const dir = tmpV2.copy(p.vel).normalize();
      let boomed = p.life <= 0;
      for (let s = 0; s < steps && !boomed; s++) {
        p.pos.addScaledVector(dir, dist / steps);
        if (world.solidWorld(p.pos.x, p.pos.y, p.pos.z)) {
          if (p.type === 'buster' && p.drill > 0) {
            const gx = Math.floor(p.pos.x / VOX + SX / 2), gy = Math.floor(p.pos.y / VOX), gz = Math.floor(p.pos.z / VOX + SZ / 2);
            if (gy >= 0 && world.inBounds(gx, gy, gz)) {
              const m = world.get(gx, gy, gz);
              if (m) {
                world.set(gx, gy, gz, 0);
                world.destroyed++;
                particles.emit(p.pos.x, p.pos.y, p.pos.z, -dir.x * 6, 2, -dir.z * 6, 0.35, 0.14, 2);
                p.drill--;
                continue;
              }
            }
          }
          p.pos.addScaledVector(dir, -0.25);
          boomed = true;
        }
      }
      p.mesh.position.copy(p.pos);
      particles.emit(p.pos.x, p.pos.y, p.pos.z, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6, 0.5, 0.14, 1);
      particles.emit(p.pos.x, p.pos.y, p.pos.z, -dir.x * 4, -dir.y * 4, -dir.z * 4, 0.22, 0.1, 0);
      if (boomed) {
        scene.remove(p.mesh); projectiles.splice(i, 1);
        if (p.type === 'buster') explode(p.pos.x, p.pos.y, p.pos.z, 9.5, 24);
        else explode(p.pos.x, p.pos.y, p.pos.z, 7, 20);
      }
    } else if (p.type === 'moab') {
      p.vel.y -= 18 * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      particles.emit(p.pos.x, p.pos.y + 0.8, p.pos.z, (Math.random() - 0.5), 2, (Math.random() - 0.5), 0.7, 0.35, 1);
      if (world.solidWorld(p.pos.x, p.pos.y - 0.7, p.pos.z) || p.life <= 0) {
        scene.remove(p.mesh); projectiles.splice(i, 1);
        explode(p.pos.x, Math.max(0.5, p.pos.y), p.pos.z, 17, 34);
      }
    } else if (p.type === 'cluster') {
      p.vel.y -= 18 * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      particles.emit(p.pos.x, p.pos.y, p.pos.z, 0, 0.5, 0, 0.4, 0.12, 1);
      const hit = world.solidWorld(p.pos.x, p.pos.y, p.pos.z);
      if (p.life <= 0 || p.vel.y < -3 || hit) {
        scene.remove(p.mesh); projectiles.splice(i, 1);
        sfx.thunk(320, 0.22);
        for (let b = 0; b < 7; b++) {
          const ang = (b / 7) * Math.PI * 2 + Math.random() * 0.4;
          const m = new THREE.Mesh(bombletGeo, bombletMat);
          const bp = p.pos.clone();
          m.position.copy(bp); scene.add(m);
          projectiles.push({
            type: 'bomblet', mesh: m, pos: bp,
            vel: new THREE.Vector3(p.vel.x * 0.5 + Math.cos(ang) * 7, Math.max(2, p.vel.y * 0.4 + 4), p.vel.z * 0.5 + Math.sin(ang) * 7),
            life: 4,
          });
        }
      }
    } else if (p.type === 'bomblet') {
      p.vel.y -= 20 * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      if (world.solidWorld(p.pos.x, p.pos.y, p.pos.z) || p.life <= 0) {
        scene.remove(p.mesh); projectiles.splice(i, 1);
        explode(p.pos.x, Math.max(0.2, p.pos.y), p.pos.z, 4.5, 16);
      }
    } else {
      // grenade
      const sub = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / sub;
      let hits = 0;
      for (let s = 0; s < sub; s++) {
        p.vel.y -= 18 * h;
        const f = world.step(p.pos, p.vel, h, 0.14, 0.48);
        if (f & 1) hits++;
        if (f & 2) { const fr = Math.max(0, 1 - 4 * h); p.vel.x *= fr; p.vel.z *= fr; }
      }
      if (hits > 2 && Math.random() < 0.12) sfx.thunk(250, 0.05);
      p.mesh.position.copy(p.pos);
      if (p.life <= 0) {
        scene.remove(p.mesh); projectiles.splice(i, 1);
        explode(p.pos.x, p.pos.y + 0.2, p.pos.z, 6, 18);
      }
    }
  }

  for (let i = charges.length - 1; i >= 0; i--) {
    const c = charges[i];
    c.t += dt;
    c.mesh.material = (c.fuse !== Infinity || Math.sin(c.t * 6) > 0.2) ? c4MatOn : c4MatOff;
    if (c.host && c.fuse === Infinity && !world.solid(c.host[0], c.host[1], c.host[2])) c.fuse = 0.08;
    if (c.fuse !== Infinity) {
      c.fuse -= dt;
      if (c.fuse <= 0) { scene.remove(c.mesh); charges.splice(i, 1); explode(c.pos.x, c.pos.y, c.pos.z, 11, 26); }
    }
  }
}

// ---------- building tools + undo ----------
const ghost = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(VOX * 1.02, VOX * 1.02, VOX * 1.02)),
  new THREE.LineBasicMaterial({ color: '#ffffff' })
);
ghost.visible = false;
scene.add(ghost);

function recordSet(batch, x, y, z, mat, shade) {
  if (!world.inBounds(x, y, z)) return;
  const i = world.idx(x, y, z);
  const prevMat = world.data[i], prevShade = world.shade[i];
  if (prevMat === mat) return;
  batch.push([x, y, z, prevMat, prevShade]);
  world.set(x, y, z, mat, shade);
}

function undoBuild() {
  const batch = undoStack.pop();
  if (!batch) { toast('Nothing to undo'); return; }
  for (let i = batch.length - 1; i >= 0; i--) {
    const [x, y, z, m, s] = batch[i];
    world.set(x, y, z, m, s);
  }
  toast(`Undid ${batch.length} block${batch.length === 1 ? '' : 's'}`);
}

function useTool(dt) {
  cooldown -= dt;
  if (!locked) return;
  const dir = lookDir(tmpDir);
  if (tool === 0) {
    const hit = world.raycast(camera.position, dir, 35);
    if (hit && (hit.y >= 0 || hit.py >= 0)) {
      const target = secondary ? [hit.x, hit.y, hit.z] : [hit.px, hit.py, hit.pz];
      world.cellCenter(target[0], target[1], target[2], ghost.position);
      ghost.material.color.set(secondary ? '#ff5050' : (boxAnchor ? '#50ff90' : '#ffffff'));
      ghost.visible = true;
      if ((primary || secondary) && cooldown <= 0) {
        cooldown = buildMode ? 0.25 : 0.07;
        if (buildMode === 1 && !secondary) {
          if (!boxAnchor) {
            boxAnchor = target;
            toast('Box start set — click opposite corner');
          } else {
            const batch = [];
            const x0 = Math.min(boxAnchor[0], target[0]), x1 = Math.max(boxAnchor[0], target[0]);
            const y0 = Math.min(boxAnchor[1], target[1]), y1 = Math.max(boxAnchor[1], target[1]);
            const z0 = Math.min(boxAnchor[2], target[2]), z1 = Math.max(boxAnchor[2], target[2]);
            for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
              if (!world.get(x, y, z)) recordSet(batch, x, y, z, material, 92 + hash3(x, y, z) * 16);
            }
            if (batch.length) undoStack.push(batch);
            boxAnchor = null;
            sfx.thunk(520, 0.12);
          }
        } else if (secondary) {
          if (hit.y >= 0) {
            const batch = [];
            recordSet(batch, hit.x, hit.y, hit.z, 0, 100);
            if (batch.length) undoStack.push(batch);
            pendingSupport = clock + 0.08;
            sfx.thunk(280, 0.08);
          }
        } else if (world.inBounds(hit.px, hit.py, hit.pz) && !world.get(hit.px, hit.py, hit.pz)) {
          const batch = [];
          recordSet(batch, hit.px, hit.py, hit.pz, material, 92 + hash3(hit.px, hit.py, hit.pz) * 16);
          if (batch.length) undoStack.push(batch);
          sfx.thunk(560, 0.08);
        }
      }
    } else ghost.visible = false;
    return;
  }
  ghost.visible = false;
  if (primary && cooldown <= 0) {
    if (tool === 1) { fireShotgun(); cooldown = 0.42; }
    else if (tool === 2) { fireRocket(); cooldown = 0.65; }
    else if (tool === 3) { throwGrenade(); cooldown = 0.55; }
    else if (tool === 4) { placeC4(); cooldown = 0.25; }
    else if (tool === 5) { fireBuster(); cooldown = 0.85; }
    else if (tool === 6) { fireCluster(); cooldown = 1.0; }
    else if (tool === 7) { callMoab(); cooldown = 2.0; }
  }
  if (tool === 4 && secondary && cooldown <= 0) { detonateAll(); cooldown = 0.3; }
}

// ---------- structural collapse (rigid chunks + debris) ----------
function collapseUnsupported() {
  const comps = world.findUnsupported();
  if (!comps.length) return;
  const cc = new THREE.Vector3();
  let totalLoose = 0;
  for (const comp of comps) {
    totalLoose += comp.length;
    const voxels = [];
    for (let k = 0; k < comp.length; k++) {
      const i = comp[k];
      const y = (i / LAYER) | 0, rem = i - y * LAYER, z = (rem / SX) | 0, x = rem - z * SX;
      const mat = world.data[i], shade = world.shade[i];
      world.set(x, y, z, 0);
      voxels.push({ x, y, z, mat, shade });
    }
    // Medium/large connected pieces become tumbling rigid bodies; tiny fragments become debris
    if (voxels.length >= 6 && rigid.count < 24) {
      const b = rigid.add(voxels);
      b.v.set((Math.random() - 0.5) * 1.2, -0.5, (Math.random() - 0.5) * 1.2);
      b.w.set((Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.9);
      sfx.rumble(b.pos, Math.min(0.8, voxels.length / 200));
    } else {
      for (const v of voxels) {
        if (debris.n >= debris.max) break;
        world.cellCenter(v.x, v.y, v.z, cc);
        debris.spawn(cc.x, cc.y, cc.z, (Math.random() - 0.5) * 1.2, 0, (Math.random() - 0.5) * 1.2, v.mat, v.shade, 0.3);
      }
    }
  }
  if (totalLoose > 0) shake = Math.min(1.4, shake + 0.0005 * totalLoose);
}

// ---------- main loop ----------
let last = performance.now(), fpsAcc = 0, fpsN = 0, fps = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  clock += dt;
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 0.5) { fps = Math.round(fpsN / fpsAcc); fpsAcc = fpsN = 0; }

  if (locked) player.update(dt, keys);
  else camera.position.set(player.pos.x, player.pos.y + 1.6, player.pos.z);

  useTool(dt);
  updateExplosives(dt);
  rigid.update(dt);
  debris.update(dt);
  if (debris.settled > 0) { sfx.tick(debris.settled); debris.settled = 0; }
  particles.update(dt);
  shockwaves.update(dt);
  sky.update(dt, camera);

  if (pendingSupport > 0 && clock >= pendingSupport) { pendingSupport = -1; collapseUnsupported(); }
  chunks.update();

  flashT = Math.max(0, flashT - dt * 4.5);
  flash.intensity = flashT * flashT * flashBase;
  shake *= Math.exp(-5 * dt);
  const sk = shake * 0.025;
  camera.rotation.set(
    player.pitch + (Math.random() - 0.5) * sk,
    player.yaw + (Math.random() - 0.5) * sk,
    (Math.random() - 0.5) * sk
  );
  sfx.setListener(camera);

  renderer.render(scene, camera);

  const pct = world.targetTotal > 0 ? Math.min(100, Math.round(((world.targetTotal - world.targetCount) / world.targetTotal) * 100)) : 0;
  progressBarEl.style.width = pct + '%';
  statTextEl.textContent = `${fps} fps · ${world.count} vox · ${debris.n} deb · ${rigid.count} chunks · ${sky.label} · ${player.fly ? 'Fly' : 'Walk'} · ${pct}% destroyed`;
}

loadTown(1337);
chunks.update();
requestAnimationFrame(frame);

// Test / inspection hook
window.__game = {
  world, chunks, debris, rigid, sky, player, camera,
  explode, fireShotgun, fireRocket, fireBuster, fireCluster, callMoab, throwCrate,
  loadTown, loadPreset, setTool,
  setView(y, p, x, py, z) {
    player.yaw = y; player.pitch = p;
    if (x !== undefined) player.pos.set(x, py, z);
  },
};
