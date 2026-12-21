import * as THREE from 'three';
import { VOX, SX, SZ } from './world.js';

const HALF = 0.28, HEIGHT = 1.75, EYE = 1.6, STEP = VOX + 0.02;
const GRAV = 24, JUMP = 8, WALK = 6, RUN = 11;

// First-person controller: walking (AABB vs voxels, auto-step, jump) or noclip flying.
export class Player {
  constructor(world, camera) {
    this.world = world; this.camera = camera;
    this.pos = new THREE.Vector3(0, 0, 12); // feet position
    this.vel = new THREE.Vector3();
    this.fly = false;
    this.onGround = false;
    this.yaw = 0; this.pitch = -0.12;
  }

  boxFree(x, y, z) {
    const w = this.world;
    const x0 = Math.floor((x - HALF) / VOX + SX / 2), x1 = Math.floor((x + HALF) / VOX + SX / 2);
    const y0 = Math.floor(y / VOX), y1 = Math.floor((y + HEIGHT - 0.01) / VOX);
    const z0 = Math.floor((z - HALF) / VOX + SZ / 2), z1 = Math.floor((z + HALF) / VOX + SZ / 2);
    for (let yy = y0; yy <= y1; yy++) for (let zz = z0; zz <= z1; zz++) for (let xx = x0; xx <= x1; xx++) {
      if (w.solid(xx, yy, zz)) return false;
    }
    return true;
  }

  // keys: object of KeyboardEvent.code -> bool
  update(dt, keys) {
    const p = this.pos, v = this.vel;
    const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), r = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    const fast = keys.ShiftLeft || keys.ShiftRight;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let dx = -sy * f + cy * r, dz = -cy * f - sy * r;
    const len = Math.hypot(dx, dz); if (len > 1) { dx /= len; dz /= len; }

    if (this.fly) {
      const sp = (fast ? 22 : 9) * dt;
      p.x += dx * sp; p.z += dz * sp;
      p.y = Math.max(0, p.y + ((keys.Space ? 1 : 0) - (keys.KeyC ? 1 : 0)) * sp);
      v.set(0, 0, 0);
    } else {
      const sp = fast ? RUN : WALK;
      const accel = this.onGround ? 14 : 4;
      v.x += (dx * sp - v.x) * Math.min(1, accel * dt);
      v.z += (dz * sp - v.z) * Math.min(1, accel * dt);
      v.y -= GRAV * dt;
      if (keys.Space && this.onGround) { v.y = JUMP; this.onGround = false; }
      this.move(v.x * dt, v.y * dt, v.z * dt);
    }
    this.camera.position.set(p.x, p.y + EYE, p.z);
  }

  move(mx, my, mz) {
    const p = this.pos, v = this.vel;
    // horizontal axes with auto step-up
    for (const axis of ['x', 'z']) {
      const d = axis === 'x' ? mx : mz;
      if (d === 0) continue;
      const nx = axis === 'x' ? p.x + d : p.x, nz = axis === 'z' ? p.z + d : p.z;
      if (this.boxFree(nx, p.y, nz)) { p.x = nx; p.z = nz; }
      else if (this.onGround && this.boxFree(nx, p.y + STEP, nz)) { p.x = nx; p.z = nz; p.y += STEP; }
      else v[axis] = 0;
    }
    // vertical
    const ny = p.y + my;
    if (this.boxFree(p.x, ny, p.z) && ny > 0) { p.y = ny; this.onGround = false; }
    else {
      if (my < 0) {
        this.onGround = true;
        // settle precisely on the surface
        p.y = ny <= 0 ? 0 : Math.ceil(p.y / VOX - 1e-6) * VOX;
        if (!this.boxFree(p.x, p.y, p.z)) p.y = Math.floor(p.y / VOX + 1e-6) * VOX + VOX;
      }
      v.y = 0;
    }
    if (!this.boxFree(p.x, p.y, p.z)) p.y += VOX; // pushed into a block (e.g. by a settling voxel): pop up
  }
}
