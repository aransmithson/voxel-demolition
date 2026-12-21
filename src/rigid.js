import * as THREE from 'three';
import { VOX, SX, SY, SZ, LAYER, MATERIALS } from './world.js';
import { MeshBuf, emitVoxel } from './mesher.js';

const G = 18;
const SHATTER_SPEED = 8.5;   // impact speed (m/s) that breaks a falling chunk apart
const MU = 0.55;

const bodyMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
const _out = { nx: 0, ny: 1, nz: 0, pen: 0 };
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _wq = new THREE.Quaternion();

// Rigid voxel body: a connected chunk of voxels that has lost its support (or a crate).
// Contacts are the surface corner points of the voxel lattice tested against the world grid.
class Body {
  constructor(voxels, { pos = null, persistent = false } = {}) {
    this.persistent = persistent;
    this.n = voxels.length;
    this.age = 0; this.rest = 0;
    let cx = 0, cy = 0, cz = 0;
    for (const v of voxels) { cx += v.x + 0.5; cy += v.y + 0.5; cz += v.z + 0.5; }
    cx /= this.n; cy /= this.n; cz /= this.n;
    this.com = [cx, cy, cz];
    this.voxels = voxels;

    // lattice -> occupancy for meshing
    const keys = new Set();
    for (const v of voxels) keys.add(v.x + SX * v.z + LAYER * v.y);
    const solid = (x, y, z) => x >= 0 && x < SX && y >= 0 && y < SY && z >= 0 && z < SZ && keys.has(x + SX * z + LAYER * y);
    const buf = new MeshBuf();
    for (const v of voxels) {
      const c = MATERIALS[v.mat].rgb, s = v.shade / 100;
      emitVoxel(solid, v.x, v.y, v.z, c.r * s, c.g * s, c.b * s, buf, cx, cy, cz, VOX);
    }
    this.mesh = new THREE.Mesh(buf.toGeometry(), bodyMaterial);
    this.mesh.castShadow = this.mesh.receiveShadow = true;

    // surface corner contact points
    const W = SX + 2, H = SZ + 2;
    const counts = new Map();
    for (const v of voxels) for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const k = (v.x + dx) + W * ((v.z + dz) + H * (v.y + dy));
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const rawPts = [];
    for (const [k, c] of counts) {
      if (c >= 8) continue;
      const ix = k % W, rest = (k - ix) / W, iz = rest % H, iy = (rest - iz) / H;
      rawPts.push((ix - cx) * VOX, (iy - cy) * VOX, (iz - cz) * VOX);
    }
    // Subsample contact corners on huge chunks so physics stays fast
    const maxCorners = 96;
    const totalCorners = rawPts.length / 3;
    if (totalCorners > maxCorners) {
      const step = totalCorners / maxCorners;
      const sub = new Float32Array(maxCorners * 3);
      for (let i = 0; i < maxCorners; i++) {
        const src = Math.floor(i * step) * 3;
        sub[i * 3] = rawPts[src]; sub[i * 3 + 1] = rawPts[src + 1]; sub[i * 3 + 2] = rawPts[src + 2];
      }
      this.pts = sub;
    } else {
      this.pts = new Float32Array(rawPts);
    }

    // inertia tensor (diagonal, body frame), unit mass per voxel
    let Ix = 0, Iy = 0, Iz = 0;
    for (const v of voxels) {
      const x = (v.x + 0.5 - cx) * VOX, y = (v.y + 0.5 - cy) * VOX, z = (v.z + 0.5 - cz) * VOX;
      Ix += y * y + z * z; Iy += x * x + z * z; Iz += x * x + y * y;
    }
    const own = this.n * VOX * VOX / 6;
    this.invI = [1 / (Ix + own), 1 / (Iy + own), 1 / (Iz + own)];
    this.invM = 1 / this.n;

    this.pos = pos ? pos.clone() : new THREE.Vector3((cx - SX / 2) * VOX, cy * VOX, (cz - SZ / 2) * VOX);
    this.q = new THREE.Quaternion();
    this.v = new THREE.Vector3();
    this.w = new THREE.Vector3();
    this.iw = new Float64Array(9);
    this.sync();
  }

  sync() { this.mesh.position.copy(this.pos); this.mesh.quaternion.copy(this.q); }

  // world-space inverse inertia from current orientation: R * D * R^T
  updateInertia(e) {
    const iw = this.iw, d = this.invI;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      iw[i * 3 + j] = e[0 + i] * d[0] * e[0 + j] + e[4 + i] * d[1] * e[4 + j] + e[8 + i] * d[2] * e[8 + j];
    }
  }

  // one physics step; returns the peak impact speed this step
  step(h, world) {
    const v = this.v, w = this.w, pos = this.pos;
    v.y -= G * h;
    pos.addScaledVector(v, h);
    _wq.set(w.x, w.y, w.z, 0).multiply(this.q);
    this.q.set(this.q.x + 0.5 * h * _wq.x, this.q.y + 0.5 * h * _wq.y, this.q.z + 0.5 * h * _wq.z, this.q.w + 0.5 * h * _wq.w).normalize();
    _m4.makeRotationFromQuaternion(this.q);
    const e = _m4.elements;
    this.updateInertia(e);
    const iw = this.iw, invM = this.invM, pts = this.pts;
    let maxVn = 0;
    const pen = [0, 0, 0, 0, 0, 0]; // +x -x +y -y +z -z

    for (let p = 0; p < pts.length; p += 3) {
      const lx = pts[p], ly = pts[p + 1], lz = pts[p + 2];
      const rx = e[0] * lx + e[4] * ly + e[8] * lz;
      const ry = e[1] * lx + e[5] * ly + e[9] * lz;
      const rz = e[2] * lx + e[6] * ly + e[10] * lz;
      const wx = pos.x + rx, wy = pos.y + ry, wz = pos.z + rz;
      if (!world.solidWorld(wx, wy, wz)) continue;
      world.pushOut(wx, wy, wz, _out);
      const nx = _out.nx, ny = _out.ny, nz = _out.nz;
      // record deepest penetration along each axis direction
      const di = nx > 0 ? 0 : nx < 0 ? 1 : ny > 0 ? 2 : ny < 0 ? 3 : nz > 0 ? 4 : 5;
      if (_out.pen > pen[di]) pen[di] = _out.pen;

      // velocity of contact point
      const vx = v.x + (w.y * rz - w.z * ry), vy = v.y + (w.z * rx - w.x * rz), vz = v.z + (w.x * ry - w.y * rx);
      const vn = vx * nx + vy * ny + vz * nz;
      if (vn >= 0) continue;
      // effective mass along normal
      const rnx = ry * nz - rz * ny, rny = rz * nx - rx * nz, rnz = rx * ny - ry * nx;
      const ax = iw[0] * rnx + iw[1] * rny + iw[2] * rnz;
      const ay = iw[3] * rnx + iw[4] * rny + iw[5] * rnz;
      const az = iw[6] * rnx + iw[7] * rny + iw[8] * rnz;
      const denom = invM + nx * (ay * rz - az * ry) + ny * (az * rx - ax * rz) + nz * (ax * ry - ay * rx);
      const rest = -vn > 2.5 ? 0.2 : 0;
      const j = -(1 + rest) * vn / denom;
      if (-vn > maxVn) maxVn = -vn;
      applyImpulse(this, rx, ry, rz, nx * j, ny * j, nz * j);

      // friction
      const vx2 = v.x + (w.y * rz - w.z * ry), vy2 = v.y + (w.z * rx - w.x * rz), vz2 = v.z + (w.x * ry - w.y * rx);
      const vn2 = vx2 * nx + vy2 * ny + vz2 * nz;
      let tx = vx2 - nx * vn2, ty = vy2 - ny * vn2, tz = vz2 - nz * vn2;
      const tl = Math.hypot(tx, ty, tz);
      if (tl > 1e-4) {
        tx /= tl; ty /= tl; tz /= tl;
        const rtx = ry * tz - rz * ty, rty = rz * tx - rx * tz, rtz = rx * ty - ry * tx;
        const bx = iw[0] * rtx + iw[1] * rty + iw[2] * rtz;
        const by = iw[3] * rtx + iw[4] * rty + iw[5] * rtz;
        const bz = iw[6] * rtx + iw[7] * rty + iw[8] * rtz;
        const dt = invM + tx * (by * rz - bz * ry) + ty * (bz * rx - bx * rz) + tz * (bx * ry - by * rx);
        let jt = -tl / dt;
        const lim = MU * j;
        jt = Math.max(-lim, Math.min(lim, jt));
        applyImpulse(this, rx, ry, rz, tx * jt, ty * jt, tz * jt);
      }
    }
    // positional correction
    pos.x += (pen[0] - pen[1]) * 0.7; pos.y += (pen[2] - pen[3]) * 0.7; pos.z += (pen[4] - pen[5]) * 0.7;
    w.multiplyScalar(Math.max(0, 1 - 0.4 * h));
    return maxVn;
  }
}

function applyImpulse(b, rx, ry, rz, ix, iy, iz) {
  b.v.x += ix * b.invM; b.v.y += iy * b.invM; b.v.z += iz * b.invM;
  const tx = ry * iz - rz * iy, ty = rz * ix - rx * iz, tz = rx * iy - ry * ix;
  const iw = b.iw;
  b.w.x += iw[0] * tx + iw[1] * ty + iw[2] * tz;
  b.w.y += iw[3] * tx + iw[4] * ty + iw[5] * tz;
  b.w.z += iw[6] * tx + iw[7] * ty + iw[8] * tz;
}

export class RigidBodies {
  constructor(scene, world, debris) {
    this.scene = scene; this.world = world; this.debris = debris;
    this.bodies = [];
    this.onShatter = null; // (body) callback for sound/fx
  }

  get count() { return this.bodies.length; }

  clear() {
    for (const b of this.bodies) this.remove(b, false);
    this.bodies.length = 0;
  }

  remove(b) {
    this.scene.remove(b.mesh);
    b.mesh.geometry.dispose();
    const i = this.bodies.indexOf(b);
    if (i >= 0) this.bodies.splice(i, 1);
  }

  // voxels: [{x,y,z,mat,shade}] in absolute grid cell coordinates
  add(voxels, opts) {
    const b = new Body(voxels, opts);
    this.scene.add(b.mesh);
    this.bodies.push(b);
    return b;
  }

  addCrate(pos, vel) {
    const voxels = [];
    for (let z = 0; z < 3; z++) for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
      const edge = (x === 1) + (y === 1) + (z === 1) < 2; // frame vs. panels
      voxels.push({ x: x + 10, y: y + 10, z: z + 10, mat: 3, shade: edge ? 78 + Math.random() * 6 : 100 + Math.random() * 8 });
    }
    const b = this.add(voxels, { pos, persistent: true });
    b.v.copy(vel);
    b.w.set((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4);
    return b;
  }

  blast(center, radius, power) {
    for (const b of this.bodies) {
      const dx = b.pos.x - center.x, dy = b.pos.y - center.y, dz = b.pos.z - center.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > radius) continue;
      const f = (1 - d / radius) * power / Math.max(d, 0.5) / (1 + b.n / 120);
      b.v.x += dx * f; b.v.y += dy * f + f * 0.8; b.v.z += dz * f;
      b.w.x += (Math.random() - 0.5) * f * 2; b.w.y += (Math.random() - 0.5) * f * 2; b.w.z += (Math.random() - 0.5) * f * 2;
      b.rest = 0;
    }
  }

  update(dt) {
    const world = this.world;
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i];
      const sub = Math.min(6, Math.max(1, Math.ceil(dt / (1 / 120))));
      const h = dt / sub;
      let maxVn = 0;
      for (let s = 0; s < sub; s++) maxVn = Math.max(maxVn, b.step(h, world));
      b.age += dt;
      b.sync();
      if (b.persistent) {
        if (b.pos.y < -20) this.remove(b);
        continue;
      }
      if (maxVn > SHATTER_SPEED) { this.shatter(b); continue; }
      const slow = b.v.lengthSq() < 0.3 && b.w.lengthSq() < 0.4;
      b.rest = slow ? b.rest + dt : 0;
      if (b.rest > 0.5 || b.age > 10) {
        if (!this.trySnap(b)) this.shatter(b);
      }
    }
  }

  // Break the body into free voxel debris carrying the body's velocity.
  shatter(b) {
    const e = _m4.makeRotationFromQuaternion(b.q).elements;
    const [cx, cy, cz] = b.com;
    for (const v of b.voxels) {
      const lx = (v.x + 0.5 - cx) * VOX, ly = (v.y + 0.5 - cy) * VOX, lz = (v.z + 0.5 - cz) * VOX;
      const rx = e[0] * lx + e[4] * ly + e[8] * lz, ry = e[1] * lx + e[5] * ly + e[9] * lz, rz = e[2] * lx + e[6] * ly + e[10] * lz;
      let vx = b.v.x + (b.w.y * rz - b.w.z * ry), vy = b.v.y + (b.w.z * rx - b.w.x * rz), vz = b.v.z + (b.w.x * ry - b.w.y * rx);
      vx += (Math.random() - 0.5) * 3; vy += Math.random() * 2; vz += (Math.random() - 0.5) * 3;
      if (!this.debris.spawn(b.pos.x + rx, b.pos.y + ry, b.pos.z + rz, vx, vy, vz, v.mat, v.shade, 0.5)) break;
    }
    this.onShatter && this.onShatter(b);
    this.remove(b);
  }

  // If the body came to rest nearly axis-aligned over empty cells, put it back into the grid.
  trySnap(b) {
    const world = this.world;
    const e = _m4.makeRotationFromQuaternion(b.q).elements;
    // integer rotation matrix M[row][col]: column c = image of local axis c
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const usedRows = [false, false, false];
    for (let c = 0; c < 3; c++) {
      const col = [e[c * 4], e[c * 4 + 1], e[c * 4 + 2]];
      let r = 0;
      for (let k = 1; k < 3; k++) if (Math.abs(col[k]) > Math.abs(col[r])) r = k;
      if (Math.abs(col[r]) < 0.96 || usedRows[r]) return false;
      usedRows[r] = true;
      M[r][c] = Math.sign(col[r]);
    }
    const [cx, cy, cz] = b.com;
    const gp = [b.pos.x / VOX + SX / 2, b.pos.y / VOX, b.pos.z / VOX + SZ / 2];
    const cells = [];
    let shift = null;
    for (const v of b.voxels) {
      const l = [v.x + 0.5 - cx, v.y + 0.5 - cy, v.z + 0.5 - cz];
      const c = [0, 1, 2].map((r) => gp[r] + M[r][0] * l[0] + M[r][1] * l[1] + M[r][2] * l[2] - 0.5);
      if (!shift) {
        shift = c.map((x) => Math.round(x) - x);
        if (shift.some((s) => Math.abs(s) > 0.45)) return false;
      }
      const x = Math.round(c[0] + shift[0]), y = Math.round(c[1] + shift[1]), z = Math.round(c[2] + shift[2]);
      if (!world.inBounds(x, y, z) || world.data[x + SX * z + LAYER * y]) return false;
      cells.push(x, y, z);
    }
    let k = 0;
    for (const v of b.voxels) { world.set(cells[k], cells[k + 1], cells[k + 2], v.mat, v.shade); k += 3; }
    this.remove(b);
    return true;
  }
}
