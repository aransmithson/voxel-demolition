import * as THREE from 'three';
import { VOX, SX, SY, SZ, CH, NCX, NCY, NCZ, MATERIALS } from './world.js';

const AO = [0.5, 0.68, 0.84, 1.0];
const E = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const _p = [0, 0, 0];

export class MeshBuf {
  constructor() { this.pos = []; this.col = []; this.nor = []; this.idx = []; this.vc = 0; }
  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

// Emit the visible faces of one voxel with baked ambient occlusion.
// occludes(x,y,z) tells whether a face toward (x,y,z) should be hidden.
// aoSolid(x,y,z) tells whether a neighbour casts AO (defaults to occludes).
export function emitVoxel(occludes, x, y, z, cr, cg, cb, buf, ox, oy, oz, scale, aoSolid = occludes, useAO = true) {
  const ao = [3, 3, 3, 3];
  for (let a = 0; a < 3; a++) {
    const u = (a + 1) % 3, v = (a + 2) % 3;
    const ea = E[a], eu = E[u], ev = E[v];
    for (let s = -1; s <= 1; s += 2) {
      const fx = x + ea[0] * s, fy = y + ea[1] * s, fz = z + ea[2] * s;
      if (occludes(fx, fy, fz)) continue;
      const base = buf.vc;
      for (let k = 0; k < 4; k++) {
        const du = (k === 1 || k === 2) ? 1 : 0, dv = k >= 2 ? 1 : 0;
        let av = 3;
        if (useAO) {
          const su = du ? 1 : -1, sv = dv ? 1 : -1;
          const s1 = aoSolid(fx + eu[0] * su, fy + eu[1] * su, fz + eu[2] * su) ? 1 : 0;
          const s2 = aoSolid(fx + ev[0] * sv, fy + ev[1] * sv, fz + ev[2] * sv) ? 1 : 0;
          const c = aoSolid(fx + eu[0] * su + ev[0] * sv, fy + eu[1] * su + ev[1] * sv, fz + eu[2] * su + ev[2] * sv) ? 1 : 0;
          av = (s1 && s2) ? 0 : 3 - (s1 + s2 + c);
        }
        ao[k] = av;
        _p[0] = x; _p[1] = y; _p[2] = z;
        _p[a] += s > 0 ? 1 : 0; _p[u] += du; _p[v] += dv;
        buf.pos.push((_p[0] - ox) * scale, (_p[1] - oy) * scale, (_p[2] - oz) * scale);
        buf.nor.push(ea[0] * s, ea[1] * s, ea[2] * s);
        const f = AO[av];
        buf.col.push(cr * f, cg * f, cb * f);
      }
      buf.vc += 4;
      const flip = ao[0] + ao[2] < ao[1] + ao[3];
      const t = flip ? [1, 2, 3, 1, 3, 0] : [0, 1, 2, 0, 2, 3];
      if (s > 0) for (let k = 0; k < 6; k++) buf.idx.push(base + t[k]);
      else for (let k = 0; k < 6; k += 3) buf.idx.push(base + t[k], base + t[k + 2], base + t[k + 1]);
    }
  }
}

// One opaque mesh + one translucent glass mesh per 16^3 chunk; only dirty chunks get rebuilt.
export class ChunkRenderer {
  constructor(scene, world) {
    this.world = world;
    this.meshes = new Map();
    this.glassMeshes = new Map();
    this.group = new THREE.Group();
    scene.add(this.group);
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.glassMaterial = new THREE.MeshPhongMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.44,
      shininess: 110,
      specular: new THREE.Color('#ffffff'),
      depthWrite: false,
      side: THREE.FrontSide,
    });
  }

  update() {
    const w = this.world;
    if (!w.dirtyChunks.size) return 0;
    let n = 0;
    for (const id of w.dirtyChunks) { this.rebuild(id); n++; }
    w.dirtyChunks.clear();
    return n;
  }

  rebuild(id) {
    const w = this.world;
    const cx = id % NCX, cz = ((id / NCX) | 0) % NCZ, cy = (id / (NCX * NCZ)) | 0;
    const opBuf = new MeshBuf();
    const glBuf = new MeshBuf();
    const isOpaque = (x, y, z) => w.opaque(x, y, z);
    const isSolid = (x, y, z) => w.solid(x, y, z);
    const x0 = cx * CH, y0 = cy * CH, z0 = cz * CH;
    for (let y = y0; y < y0 + CH; y++) for (let z = z0; z < z0 + CH; z++) for (let x = x0; x < x0 + CH; x++) {
      const i = x + SX * z + SX * SZ * y;
      const m = w.data[i];
      if (!m) continue;
      const mat = MATERIALS[m];
      const c = mat.rgb, s = w.shade[i] / 100;
      if (mat.transparent) {
        emitVoxel(isSolid, x, y, z, c.r * s, c.g * s, c.b * s, glBuf, SX / 2, 0, SZ / 2, VOX, isOpaque, false);
      } else {
        emitVoxel(isOpaque, x, y, z, c.r * s, c.g * s, c.b * s, opBuf, SX / 2, 0, SZ / 2, VOX, isOpaque, true);
      }
    }
    this._syncMesh(this.meshes, id, opBuf, this.material, true);
    this._syncMesh(this.glassMeshes, id, glBuf, this.glassMaterial, false);
  }

  _syncMesh(map, id, buf, material, shadows) {
    let mesh = map.get(id);
    if (!buf.vc) {
      if (mesh) { this.group.remove(mesh); mesh.geometry.dispose(); map.delete(id); }
      return;
    }
    const geo = buf.toGeometry();
    if (mesh) { mesh.geometry.dispose(); mesh.geometry = geo; }
    else {
      mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = mesh.receiveShadow = shadows;
      if (!shadows) mesh.renderOrder = 2;
      this.group.add(mesh);
      map.set(id, mesh);
    }
  }

  triangleCount() {
    let t = 0;
    for (const m of this.meshes.values()) t += m.geometry.index.count / 3;
    for (const m of this.glassMeshes.values()) t += m.geometry.index.count / 3;
    return t;
  }
}
