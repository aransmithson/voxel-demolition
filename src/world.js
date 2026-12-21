import * as THREE from 'three';

// World is SX x SY x SZ cells, each cell VOX meters. Origin is centered on X/Z, y=0 is the ground.
export const VOX = 0.5;
export const SX = 112, SY = 48, SZ = 128;
export const LAYER = SX * SZ;
export const CH = 16; // chunk size
export const NCX = SX / CH, NCY = SY / CH, NCZ = SZ / CH;

// hard = blast resistance. Effective blast radius for a material is R / hard.
// transparent = rendered in the translucent glass pass; fragile & shatters easily.
export const MATERIALS = [
  null,
  { name: 'Brick',    color: '#b5523b', hard: 1.0 },
  { name: 'Stone',    color: '#8a8d93', hard: 1.25 },
  { name: 'Wood',     color: '#a87b45', hard: 0.85 },
  { name: 'Concrete', color: '#c9c9c4', hard: 1.45 },
  { name: 'Glass',    color: '#8fd4f4', hard: 0.35, transparent: true },
  { name: 'Asphalt',  color: '#3c3f45', hard: 1.6 },
  { name: 'Steel',    color: '#4e5863', hard: 2.0 },
  { name: 'Plaster',  color: '#e5dac3', hard: 0.9 },
  { name: 'Slate',    color: '#48525e', hard: 1.15 },
  { name: 'Blue',     color: '#3a6eb5', hard: 0.95 },
  { name: 'Red',      color: '#c93b3b', hard: 0.9 },
  { name: 'Green',    color: '#3d8254', hard: 0.9 },
  { name: 'Gold',     color: '#e6be3c', hard: 1.1 },
];
for (const m of MATERIALS) if (m) m.rgb = new THREE.Color(m.color);

export const MAT = {
  BRICK: 1, STONE: 2, WOOD: 3, CONCRETE: 4, GLASS: 5, ASPHALT: 6,
  STEEL: 7, PLASTER: 8, SLATE: 9, BLUE: 10, RED: 11, GREEN: 12, GOLD: 13,
};

export function hash3(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export class World {
  constructor() {
    const N = SX * SY * SZ;
    this.data = new Uint8Array(N);
    this.shade = new Uint8Array(N);   // brightness multiplier * 100
    this.target = new Uint8Array(N);  // 1 = building voxel (counts toward destruction %)
    this.visited = new Uint8Array(N);
    this.queue = new Int32Array(N);
    this.dirtyChunks = new Set();
    this.count = 0;
    this.targetCount = 0;
    this.targetTotal = 0;
    this.destroyed = 0;
    this._tmp = new THREE.Vector3();
  }

  idx(x, y, z) { return x + SX * z + LAYER * y; }
  inBounds(x, y, z) { return x >= 0 && x < SX && y >= 0 && y < SY && z >= 0 && z < SZ; }
  get(x, y, z) { return this.inBounds(x, y, z) ? this.data[x + SX * z + LAYER * y] : 0; }

  // Ground (y < 0) counts as solid.
  solid(x, y, z) {
    if (y < 0) return true;
    if (x < 0 || x >= SX || y >= SY || z < 0 || z >= SZ) return false;
    return this.data[x + SX * z + LAYER * y] !== 0;
  }

  // Opaque solid check (used by mesher so faces behind glass still render).
  opaque(x, y, z) {
    if (y < 0) return true;
    if (x < 0 || x >= SX || y >= SY || z < 0 || z >= SZ) return false;
    const m = this.data[x + SX * z + LAYER * y];
    return m !== 0 && !MATERIALS[m].transparent;
  }

  solidWorld(wx, wy, wz) {
    return this.solid(
      Math.floor(wx / VOX + SX / 2),
      Math.floor(wy / VOX),
      Math.floor(wz / VOX + SZ / 2));
  }

  // Mark the chunk of a cell (and neighbours it touches, for AO) as needing a remesh.
  touch(x, y, z) {
    const cx = (x / CH) | 0, cy = (y / CH) | 0, cz = (z / CH) | 0;
    const lx = x - cx * CH, ly = y - cy * CH, lz = z - cz * CH;
    const xs = [cx], ys = [cy], zs = [cz];
    if (lx === 0 && cx > 0) xs.push(cx - 1); else if (lx === CH - 1 && cx < NCX - 1) xs.push(cx + 1);
    if (ly === 0 && cy > 0) ys.push(cy - 1); else if (ly === CH - 1 && cy < NCY - 1) ys.push(cy + 1);
    if (lz === 0 && cz > 0) zs.push(cz - 1); else if (lz === CH - 1 && cz < NCZ - 1) zs.push(cz + 1);
    for (const a of xs) for (const b of ys) for (const c of zs) this.dirtyChunks.add(a + NCX * (c + NCZ * b));
  }

  set(x, y, z, mat, shade = 100, isTarget = false) {
    if (!this.inBounds(x, y, z)) return false;
    const i = x + SX * z + LAYER * y;
    const had = this.data[i] !== 0;
    if (!had && mat) this.count++;
    else if (had && !mat) this.count--;
    if (this.target[i] && !mat) { this.target[i] = 0; this.targetCount--; }
    if (mat && isTarget && !this.target[i]) { this.target[i] = 1; this.targetCount++; this.targetTotal++; }
    this.data[i] = mat;
    this.shade[i] = shade;
    this.touch(x, y, z);
    return true;
  }

  clear() {
    this.data.fill(0); this.target.fill(0);
    this.count = this.targetCount = this.targetTotal = this.destroyed = 0;
    for (let c = 0; c < NCX * NCY * NCZ; c++) this.dirtyChunks.add(c);
  }

  cellCenter(x, y, z, out) {
    return out.set((x + 0.5 - SX / 2) * VOX, (y + 0.5) * VOX, (z + 0.5 - SZ / 2) * VOX);
  }

  // Amanatides & Woo voxel traversal. Origin/direction in world units.
  raycast(o, d, maxDist) {
    const gx = o.x / VOX + SX / 2, gy = o.y / VOX, gz = o.z / VOX + SZ / 2;
    let x = Math.floor(gx), y = Math.floor(gy), z = Math.floor(gz);
    const sx = d.x > 0 ? 1 : -1, sy = d.y > 0 ? 1 : -1, sz = d.z > 0 ? 1 : -1;
    const tdx = d.x !== 0 ? Math.abs(1 / d.x) : Infinity;
    const tdy = d.y !== 0 ? Math.abs(1 / d.y) : Infinity;
    const tdz = d.z !== 0 ? Math.abs(1 / d.z) : Infinity;
    let tmx = d.x === 0 ? Infinity : (d.x > 0 ? x + 1 - gx : gx - x) * tdx;
    let tmy = d.y === 0 ? Infinity : (d.y > 0 ? y + 1 - gy : gy - y) * tdy;
    let tmz = d.z === 0 ? Infinity : (d.z > 0 ? z + 1 - gz : gz - z) * tdz;
    const maxT = maxDist / VOX;
    let px = x, py = y, pz = z, t = 0;
    for (let i = 0; i < 2000 && t <= maxT; i++) {
      if (this.solid(x, y, z)) return { x, y, z, px, py, pz, t: t * VOX };
      px = x; py = y; pz = z;
      if (tmx < tmy && tmx < tmz) { x += sx; t = tmx; tmx += tdx; }
      else if (tmy < tmz) { y += sy; t = tmy; tmy += tdy; }
      else { z += sz; t = tmz; tmz += tdz; }
      if (y >= SY && sy > 0) break;
    }
    return null;
  }

  // Remove voxels in a (noisy) sphere. Center in world units, R in cells.
  // Glass shatters at a wider shockwave radius!
  explode(cx, cy, cz, R, onRemove) {
    const gx = cx / VOX + SX / 2, gy = cy / VOX, gz = cz / VOX + SZ / 2;
    const reach = R * 2.1; // wide reach for glass shattering & scorching
    const x0 = Math.max(0, Math.floor(gx - reach)), x1 = Math.min(SX - 1, Math.ceil(gx + reach));
    const y0 = Math.max(0, Math.floor(gy - reach)), y1 = Math.min(SY - 1, Math.ceil(gy + reach));
    const z0 = Math.max(0, Math.floor(gz - reach)), z1 = Math.min(SZ - 1, Math.ceil(gz + reach));
    let removed = 0, glassBroken = 0;
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const i = x + SX * z + LAYER * y;
      const m = this.data[i];
      if (!m) continue;
      const dx = x + 0.5 - gx, dy = y + 0.5 - gy, dz = z + 0.5 - gz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > reach) continue;
      const mat = MATERIALS[m];
      const eff = (R / mat.hard) * (0.82 + Math.random() * 0.36);
      if (d > eff) {
        if (!mat.transparent && d < R * 1.55) {
          const k = 1 - d / (R * 1.55);
          this.shade[i] = Math.max(28, this.shade[i] * (1 - Math.min(0.6, 0.9 * k * k)));
          this.touch(x, y, z);
        }
        continue;
      }
      this.data[i] = 0;
      this.count--;
      if (this.target[i]) { this.target[i] = 0; this.targetCount--; }
      removed++;
      if (mat.transparent) glassBroken++;
      this.touch(x, y, z);
      const inv = d > 1e-4 ? 1 / d : 0;
      onRemove && onRemove(x, y, z, m, this.shade[i], d, dx * inv, dy * inv, dz * inv);
    }
    this.destroyed += removed;
    return { removed, glassBroken };
  }

  // Groups of cells not connected (6-neighbourhood) to the ground layer.
  // Returns an array of Int32Array cell-index lists, one per connected piece.
  findUnsupported() {
    const { data, visited, queue } = this;
    visited.fill(0);
    let qh = 0, qt = 0;
    const flood = () => {
      while (qh < qt) {
        const i = queue[qh++];
        const y = (i / LAYER) | 0;
        const rem = i - y * LAYER;
        const z = (rem / SX) | 0;
        const x = rem - z * SX;
        let n;
        if (x > 0)      { n = i - 1;     if (data[n] && !visited[n]) { visited[n] = 1; queue[qt++] = n; } }
        if (x < SX - 1) { n = i + 1;     if (data[n] && !visited[n]) { visited[n] = 1; queue[qt++] = n; } }
        if (z > 0)      { n = i - SX;    if (data[n] && !visited[n]) { visited[n] = 1; queue[qt++] = n; } }
        if (z < SZ - 1) { n = i + SX;    if (data[n] && !visited[n]) { visited[n] = 1; queue[qt++] = n; } }
        if (y > 0)      { n = i - LAYER; if (data[n] && !visited[n]) { visited[n] = 1; queue[qt++] = n; } }
        if (y < SY - 1) { n = i + LAYER; if (data[n] && !visited[n]) { visited[n] = 1; queue[qt++] = n; } }
      }
    };
    for (let i = 0; i < LAYER; i++) if (data[i]) { visited[i] = 1; queue[qt++] = i; }
    flood();
    const comps = [];
    for (let i = LAYER; i < data.length; i++) {
      if (!data[i] || visited[i]) continue;
      const start = qt;
      visited[i] = 1; queue[qt++] = i;
      flood();
      comps.push(queue.slice(start, qt));
    }
    return comps;
  }

  // Penetration info for a point inside solid: outward normal + depth (meters).
  pushOut(wx, wy, wz, out) {
    const gx = wx / VOX + SX / 2, gy = wy / VOX, gz = wz / VOX + SZ / 2;
    if (gy < 0) { out.nx = 0; out.ny = 1; out.nz = 0; out.pen = -gy * VOX; return out; }
    const x = Math.floor(gx), y = Math.floor(gy), z = Math.floor(gz);
    const fx = gx - x, fy = gy - y, fz = gz - z;
    let best = Infinity, nx = 0, ny = 1, nz = 0;
    const tryDir = (dist, dx, dy, dz) => {
      if (dist < best && !this.solid(x + dx, y + dy, z + dz)) { best = dist; nx = dx; ny = dy; nz = dz; }
    };
    tryDir(fx, -1, 0, 0); tryDir(1 - fx, 1, 0, 0);
    tryDir(fy, 0, -1, 0); tryDir(1 - fy, 0, 1, 0);
    tryDir(fz, 0, 0, -1); tryDir(1 - fz, 0, 0, 1);
    if (best === Infinity) best = 2;
    out.nx = nx; out.ny = ny; out.nz = nz; out.pen = best * VOX;
    return out;
  }

  // Simple axis-separated point-with-radius physics step against voxels + ground.
  // Returns bit flags: 1 = collided, 2 = landed on something.
  step(p, v, dt, r, bounce) {
    let flags = 0;
    const t = this._tmp;
    if (this.solidWorld(p.x, p.y, p.z)) {
      p.y += VOX * 0.5;
      if (v.y < 2) v.y = 2;
      flags |= 1;
    }
    for (let a = 0; a < 3; a++) {
      const vel = v.getComponent(a);
      if (vel === 0) continue;
      const np = p.getComponent(a) + vel * dt;
      t.copy(p).setComponent(a, np + Math.sign(vel) * r);
      if (this.solidWorld(t.x, t.y, t.z)) {
        v.setComponent(a, Math.abs(vel) < 1.2 ? 0 : -vel * bounce);
        flags |= 1;
        if (a === 1 && vel < 0) flags |= 2;
      } else p.setComponent(a, np);
    }
    return flags;
  }

  // ---- save / load (RLE + base64) ----
  serialize() {
    const d = this.data, s = new Uint8Array(this.shade);
    for (let i = 0; i < d.length; i++) if (!d[i]) s[i] = 0;
    return JSON.stringify({ v: 2, sx: SX, sy: SY, sz: SZ, d: rleEncode(d), s: rleEncode(s) });
  }

  deserialize(str) {
    const o = JSON.parse(str);
    if (o.sx && (o.sx !== SX || o.sy !== SY || o.sz !== SZ)) throw new Error('World size mismatch');
    rleDecode(o.d, this.data);
    rleDecode(o.s, this.shade);
    this.target.fill(0);
    let c = 0;
    for (let i = 0; i < this.data.length; i++) if (this.data[i]) c++;
    this.count = c; this.targetCount = this.targetTotal = 0; this.destroyed = 0;
    for (let k = 0; k < NCX * NCY * NCZ; k++) this.dirtyChunks.add(k);
  }
}

function rleEncode(arr) {
  const out = [];
  let i = 0;
  while (i < arr.length) {
    const v = arr[i]; let n = 1;
    while (i + n < arr.length && arr[i + n] === v && n < 255) n++;
    out.push(n, v); i += n;
  }
  let s = '';
  for (let k = 0; k < out.length; k += 8192) s += String.fromCharCode.apply(null, out.slice(k, k + 8192));
  return btoa(s);
}
function rleDecode(b64, target) {
  const s = atob(b64);
  let p = 0;
  for (let k = 0; k < s.length; k += 2) {
    const n = s.charCodeAt(k), v = s.charCodeAt(k + 1);
    target.fill(v, p, p + n); p += n;
  }
}
