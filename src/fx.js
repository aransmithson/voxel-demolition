import * as THREE from 'three';
import { MATERIALS, VOX, SX, SY, SZ } from './world.js';

const GRAVITY = 18;
const MAX_SPEED = 26;

// Loose voxels flying through the air. They settle back into the grid as rubble.
export class Debris {
  constructor(scene, world, max = 6000) {
    this.world = world;
    this.max = max;
    this.n = 0;
    this.settled = 0; // counter read (and reset) by the audio layer
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.rot = new Float32Array(max * 3);
    this.avel = new Float32Array(max * 3);
    this.mat = new Uint8Array(max);
    this.shade = new Uint8Array(max);
    this.rest = new Float32Array(max);
    this.age = new Float32Array(max);

    this.mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(VOX * 0.92, VOX * 0.92, VOX * 0.92),
      new THREE.MeshLambertMaterial(), max);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);

    this._p = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._o = new THREE.Object3D();
  }

  spawn(x, y, z, vx, vy, vz, mat, shade, spin = 1) {
    if (this.n >= this.max) return false;
    const i = this.n++;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.rot[k] = this.rot[k + 1] = this.rot[k + 2] = 0;
    this.avel[k] = (Math.random() - 0.5) * 14 * spin;
    this.avel[k + 1] = (Math.random() - 0.5) * 14 * spin;
    this.avel[k + 2] = (Math.random() - 0.5) * 14 * spin;
    this.mat[i] = mat; this.shade[i] = shade;
    this.rest[i] = 0; this.age[i] = 0;
    return true;
  }

  clear() { this.n = 0; this.mesh.count = 0; }

  _remove(i) {
    const l = --this.n;
    if (i === l) return;
    const a = i * 3, b = l * 3;
    for (let j = 0; j < 3; j++) {
      this.pos[a + j] = this.pos[b + j]; this.vel[a + j] = this.vel[b + j];
      this.rot[a + j] = this.rot[b + j]; this.avel[a + j] = this.avel[b + j];
    }
    this.mat[i] = this.mat[l]; this.shade[i] = this.shade[l];
    this.rest[i] = this.rest[l]; this.age[i] = this.age[l];
  }

  // Shove nearby debris away from a blast.
  blast(cx, cy, cz, radius, power) {
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      const dx = this.pos[k] - cx, dy = this.pos[k + 1] - cy, dz = this.pos[k + 2] - cz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > radius) continue;
      const f = (1 - d / radius) * power / Math.max(d, 0.2);
      this.vel[k] += dx * f; this.vel[k + 1] += dy * f + f * 0.6; this.vel[k + 2] += dz * f;
      this.rest[i] = 0;
    }
  }

  update(dt) {
    const w = this.world;
    // fewer substeps when there is a lot of debris
    const sub = Math.max(1, Math.min(this.n > 3000 ? 2 : 4, Math.ceil(dt / (1 / 90))));
    const h = dt / sub;
    const p = this._p, v = this._v;
    for (let i = 0; i < this.n;) {
      const k = i * 3;
      p.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]);
      v.set(this.vel[k], this.vel[k + 1], this.vel[k + 2]);
      let grounded = false;
      for (let s = 0; s < sub; s++) {
        v.y -= GRAVITY * h;
        const sp = v.length();
        if (sp > MAX_SPEED) v.multiplyScalar(MAX_SPEED / sp);
        const f = w.step(p, v, h, VOX * 0.4, 0.3);
        if (f & 2) {
          grounded = true;
          const fr = Math.max(0, 1 - 7 * h);
          v.x *= fr; v.z *= fr;
        }
      }
      this.pos[k] = p.x; this.pos[k + 1] = p.y; this.pos[k + 2] = p.z;
      this.vel[k] = v.x; this.vel[k + 1] = v.y; this.vel[k + 2] = v.z;
      this.age[i] += dt;

      const damp = grounded ? Math.max(0, 1 - 8 * dt) : 1;
      for (let j = 0; j < 3; j++) {
        this.avel[k + j] *= damp;
        this.rot[k + j] += this.avel[k + j] * dt;
      }

      const slow = v.lengthSq() < 0.6;
      this.rest[i] = grounded && slow ? this.rest[i] + dt : 0;
      if (this.rest[i] > 0.4 || this.age[i] > 12) {
        if (this._settle(i)) continue; // swapped in a new element at i
      }
      i++;
    }
    this._render();
  }

  // Try to turn debris i back into a voxel. Returns true if the debris was removed.
  _settle(i) {
    const w = this.world, k = i * 3;
    const cx = Math.floor(this.pos[k] / VOX + SX / 2);
    let cy = Math.floor(this.pos[k + 1] / VOX);
    const cz = Math.floor(this.pos[k + 2] / VOX + SZ / 2);
    if (!w.inBounds(cx, 0, cz) || this.age[i] > 30) { this._remove(i); return true; }
    let tries = 0;
    while (w.solid(cx, cy, cz) && tries++ < 4) cy++;
    if (cy >= SY || w.solid(cx, cy, cz)) { this._remove(i); return true; }
    if (w.solid(cx, cy - 1, cz)) {
      if (!MATERIALS[this.mat[i]].transparent) {
        w.set(cx, cy, cz, this.mat[i], this.shade[i]);
      }
      this.settled++;
      this._remove(i);
      return true;
    }
    // Balanced on nothing: nudge it so it rolls off.
    this.vel[k] += (Math.random() - 0.5) * 2; this.vel[k + 2] += (Math.random() - 0.5) * 2;
    this.rest[i] = 0;
    return false;
  }

  _render() {
    const m = this.mesh, o = this._o;
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      const matObj = MATERIALS[this.mat[i]];
      o.position.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]);
      o.rotation.set(this.rot[k], this.rot[k + 1], this.rot[k + 2]);
      if (matObj.transparent) o.scale.set(0.45, 0.16, 0.55);
      else o.scale.set(1, 1, 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      const c = matObj.rgb, s = this.shade[i] / 100;
      m.instanceColor.setXYZ(i, c.r * s, c.g * s, c.b * s);
    }
    m.count = this.n;
    m.instanceMatrix.needsUpdate = true;
    m.instanceColor.needsUpdate = true;
  }
}

const FIRE_A = new THREE.Color('#ffe27a'), FIRE_B = new THREE.Color('#ff4b0a'), FIRE_C = new THREE.Color('#2a2220');
const SMOKE_A = new THREE.Color('#5a5552'), SMOKE_B = new THREE.Color('#1c1b1b');
const SPARK_A = new THREE.Color('#fff2a8'), SPARK_B = new THREE.Color('#ff7a1a');

// Cheap instanced cube particles. kinds: 0 fire, 1 smoke, 2 spark, 3 dust (tinted)
export class Particles {
  constructor(scene, max = 4000) {
    this.max = max; this.next = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.tint = new Float32Array(max * 3);
    this.life = new Float32Array(max);   // total life; 0 = dead
    this.age = new Float32Array(max);
    this.size = new Float32Array(max);
    this.kind = new Uint8Array(max);
    this.hidden = new Uint8Array(max).fill(1);
    this.mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ toneMapped: false }), max);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this._o = new THREE.Object3D();
    this._c = new THREE.Color();
    // InstancedMesh starts with identity matrices -> hide everything
    const o = this._o; o.scale.setScalar(0); o.updateMatrix();
    for (let i = 0; i < max; i++) this.mesh.setMatrixAt(i, o.matrix);
  }

  emit(x, y, z, vx, vy, vz, life, size, kind, tr = 1, tg = 1, tb = 1) {
    const i = this.next; this.next = (this.next + 1) % this.max;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.tint[k] = tr; this.tint[k + 1] = tg; this.tint[k + 2] = tb;
    this.life[i] = life; this.age[i] = 0; this.size[i] = size; this.kind[i] = kind; this.hidden[i] = 0;
  }

  clear() { this.life.fill(0); }

  explosion(x, y, z, Rw) {
    const r = Math.random;
    const dir = (out) => {
      let a, b, c, l;
      do { a = r() * 2 - 1; b = r() * 2 - 1; c = r() * 2 - 1; l = a * a + b * b + c * c; } while (l > 1 || l < 0.01);
      l = Math.sqrt(l); out[0] = a / l; out[1] = b / l; out[2] = c / l;
    };
    const d = [0, 0, 0];
    const nf = Math.floor(35 + Rw * 28);
    for (let i = 0; i < nf; i++) {
      dir(d); const s = Rw * (0.8 + r() * 2.0);
      this.emit(x + d[0] * Rw * 0.2, y + d[1] * Rw * 0.2, z + d[2] * Rw * 0.2,
        d[0] * s, d[1] * s + 1, d[2] * s, 0.4 + r() * 0.45, 0.15 + r() * 0.17 * Rw, 0);
    }
    const ns = Math.floor(18 + Rw * 10);
    for (let i = 0; i < ns; i++) {
      dir(d); const s = 0.8 + r() * Rw * 0.9;
      this.emit(x + d[0] * Rw * 0.3, y + d[1] * Rw * 0.3, z + d[2] * Rw * 0.3,
        d[0] * s, d[1] * s + 1.5, d[2] * s, 1.6 + r() * 2.0, 0.3 + r() * 0.28 * Rw, 1);
    }
    const nk = Math.floor(40 + Rw * 25);
    for (let i = 0; i < nk; i++) {
      dir(d); const s = Rw * (3 + r() * 6);
      this.emit(x, y, z, d[0] * s, d[1] * s + 2, d[2] * s, 0.5 + r() * 0.9, 0.05 + r() * 0.06, 2);
    }
  }

  update(dt) {
    const o = this._o, c = this._c, m = this.mesh;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        if (!this.hidden[i]) {
          this.hidden[i] = 1;
          o.position.set(0, -1000, 0); o.scale.setScalar(0); o.updateMatrix();
          m.setMatrixAt(i, o.matrix);
        }
        continue;
      }
      const k = i * 3;
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) { this.life[i] = 0; continue; }
      const kind = this.kind[i];
      if (kind === 2) this.vel[k + 1] -= 14 * dt;
      else {
        const drag = Math.max(0, 1 - (kind === 0 ? 2.5 : kind === 3 ? 2.0 : 1.2) * dt);
        this.vel[k] *= drag; this.vel[k + 1] = this.vel[k + 1] * drag + (kind === 0 ? 1.5 : 2.2) * dt; this.vel[k + 2] *= drag;
      }
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      if (this.pos[k + 1] < 0.05) { this.pos[k + 1] = 0.05; this.vel[k + 1] = 0; }
      const s = this.size[i];
      let sc;
      if (kind === 0) {
        if (t < 0.35) c.lerpColors(FIRE_A, FIRE_B, t / 0.35); else c.lerpColors(FIRE_B, FIRE_C, (t - 0.35) / 0.65);
        sc = s * (1 - t * 0.6);
      } else if (kind === 1) {
        c.lerpColors(SMOKE_A, SMOKE_B, t);
        sc = s * (0.4 + t * 1.4) * (1 - t * t * t);
      } else if (kind === 3) {
        const f = 0.55 + 0.35 * (1 - t);
        c.setRGB(this.tint[k] * f + 0.12, this.tint[k + 1] * f + 0.1, this.tint[k + 2] * f + 0.08);
        sc = s * (0.5 + t * 1.2) * (1 - t * t);
      } else {
        c.lerpColors(SPARK_A, SPARK_B, t);
        sc = s * (1 - t);
      }
      o.position.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]);
      o.rotation.set(0, 0, 0);
      o.scale.setScalar(sc);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.instanceColor.setXYZ(i, c.r, c.g, c.b);
    }
    m.instanceMatrix.needsUpdate = true;
    m.instanceColor.needsUpdate = true;
  }
}

// Expanding translucent blast sphere.
export class Shockwaves {
  constructor(scene, n = 6) {
    this.items = [];
    const geo = new THREE.SphereGeometry(1, 24, 16);
    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffe2b0', transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false; mesh.renderOrder = 5;
      scene.add(mesh);
      this.items.push({ mesh, t: 1, Rw: 1 });
    }
    this.next = 0;
  }
  spawn(x, y, z, Rw) {
    const it = this.items[this.next]; this.next = (this.next + 1) % this.items.length;
    it.t = 0; it.Rw = Rw; it.mesh.position.set(x, y, z); it.mesh.visible = true;
  }
  update(dt) {
    for (const it of this.items) {
      if (it.t >= 1) continue;
      it.t += dt / 0.45;
      if (it.t >= 1) { it.mesh.visible = false; continue; }
      const e = 1 - Math.pow(1 - it.t, 3);
      it.mesh.scale.setScalar(it.Rw * (0.3 + 2.4 * e));
      it.mesh.material.opacity = 0.32 * (1 - it.t) * (1 - it.t);
    }
  }
}

// Scorch marks painted on the ground.
export class Scorch {
  constructor(scene, max = 40) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(0,0,0,0.85)'); grad.addColorStop(0.55, 'rgba(10,8,6,0.55)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 60; i++) { // streaks
      const a = Math.random() * Math.PI * 2, l = 20 + Math.random() * 40;
      g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1 + Math.random() * 2;
      g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + Math.cos(a) * l, 64 + Math.sin(a) * l); g.stroke();
    }
    this.tex = new THREE.CanvasTexture(c);
    this.geo = new THREE.PlaneGeometry(1, 1);
    this.scene = scene; this.max = max; this.items = []; this.next = 0;
  }
  spawn(x, z, r) {
    let m = this.items[this.next];
    if (!m) {
      m = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({
        map: this.tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      }));
      m.rotation.x = -Math.PI / 2; m.renderOrder = 1;
      this.scene.add(m); this.items[this.next] = m;
    }
    this.next = (this.next + 1) % this.max;
    m.position.set(x, 0.03, z); m.scale.setScalar(r * 2.6); m.rotation.z = Math.random() * 6.28;
  }
  clear() { for (const m of this.items) this.scene.remove(m); this.items.length = 0; this.next = 0; }
}
