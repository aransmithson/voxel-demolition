import * as THREE from 'three';
const _f = new THREE.Vector3(), _u = new THREE.Vector3();

// Procedural WebAudio sound effects with positional panning and speed-of-sound delay.
export class Sfx {
  constructor() { this.ctx = null; this.master = null; this.lastTick = 0; }

  init() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      this.noise = this.makeNoise(2.2);
    } catch { this.ctx = null; }
  }

  makeNoise(sec) {
    const c = this.ctx, len = Math.floor(c.sampleRate * sec);
    const buf = c.createBuffer(1, len, c.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    return buf;
  }

  setListener(camera) {
    if (!this.ctx) return;
    const l = this.ctx.listener, p = camera.position;
    const F = _f.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const U = _u.set(0, 1, 0).applyQuaternion(camera.quaternion);
    if (l.positionX) {
      l.positionX.value = p.x; l.positionY.value = p.y; l.positionZ.value = p.z;
      l.forwardX.value = F.x; l.forwardY.value = F.y; l.forwardZ.value = F.z;
      l.upX.value = U.x; l.upY.value = U.y; l.upZ.value = U.z;
    }
  }

  panner(pos) {
    const p = this.ctx.createPanner();
    p.panningModel = 'equalpower'; p.distanceModel = 'inverse';
    p.refDistance = 6; p.rolloffFactor = 0.9;
    p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    return p;
  }

  boom(pos, size, camPos) {
    if (!this.ctx) return;
    const c = this.ctx;
    const dist = camPos.distanceTo(pos);
    const delay = Math.min(1.2, dist / 160);
    const t0 = c.currentTime + delay;
    const vol = Math.min(1.6, size / 7);
    const out = this.panner(pos); out.connect(this.master);

    const src = c.createBufferSource(); src.buffer = this.noise;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2600, t0);
    lp.frequency.exponentialRampToValueAtTime(60, t0 + 0.6 + size * 0.07);
    const g = c.createGain();
    g.gain.setValueAtTime(vol * 1.3, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.8 + size * 0.09);
    src.connect(lp).connect(g).connect(out);
    src.start(t0); src.stop(t0 + 2.2);

    const osc = c.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(95, t0);
    osc.frequency.exponentialRampToValueAtTime(26, t0 + 0.9);
    const og = c.createGain();
    og.gain.setValueAtTime(vol * 1.2, t0);
    og.gain.exponentialRampToValueAtTime(0.001, t0 + 1.0 + size * 0.05);
    osc.connect(og).connect(out);
    osc.start(t0); osc.stop(t0 + 2);

    // debris rain crackle
    const cs = c.createBufferSource(); cs.buffer = this.noise;
    const hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 3500; hp.Q.value = 0.7;
    const cg = c.createGain();
    cg.gain.setValueAtTime(0.0001, t0 + 0.2);
    cg.gain.linearRampToValueAtTime(0.18 * vol, t0 + 0.35);
    cg.gain.exponentialRampToValueAtTime(0.001, t0 + 1.6);
    cs.connect(hp).connect(cg).connect(out);
    cs.start(t0 + 0.2, Math.random()); cs.stop(t0 + 1.7);
  }

  rumble(pos, amount) {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
    const g = c.createGain();
    const vol = Math.min(0.9, amount);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.15);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 1.3);
    const out = this.panner(pos); out.connect(this.master);
    src.connect(lp).connect(g).connect(out);
    src.start(t0, Math.random()); src.stop(t0 + 1.4);
  }

  // short tonal blip (launch, place, etc.)
  thunk(freq = 600, vol = 0.12, type = 'square') {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * 0.5), t0 + 0.09);
    const g = c.createGain(); g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.1);
    o.connect(g).connect(this.master); o.start(t0); o.stop(t0 + 0.12);
  }

  whoosh() {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(500, t0); bp.frequency.exponentialRampToValueAtTime(1800, t0 + 0.3);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.25, t0 + 0.05); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.4);
    src.connect(bp).connect(g).connect(this.master); src.start(t0, Math.random()); src.stop(t0 + 0.45);
  }

  // tiny rubble click, throttled
  tick(count) {
    if (!this.ctx || count <= 0) return;
    const c = this.ctx, now = c.currentTime;
    if (now - this.lastTick < 0.05) return;
    this.lastTick = now;
    const o = c.createBufferSource(); o.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 800 + Math.random() * 1800; bp.Q.value = 2;
    const g = c.createGain(); g.gain.setValueAtTime(Math.min(0.12, 0.02 + count * 0.01), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    o.connect(bp).connect(g).connect(this.master); o.start(now, Math.random() * 1.5); o.stop(now + 0.06);
  }

  // crisp glass shatter tinkles
  glassShatter(pos, intensity = 1) {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime;
    const out = pos ? this.panner(pos) : this.master;
    if (pos) out.connect(this.master);
    const shards = Math.min(8, 3 + Math.floor(intensity * 3));
    for (let i = 0; i < shards; i++) {
      const dt = i * 0.02 + Math.random() * 0.04;
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(2400 + Math.random() * 3800, t0 + dt);
      o.frequency.exponentialRampToValueAtTime(1200 + Math.random() * 1500, t0 + dt + 0.09);
      const g = c.createGain();
      g.gain.setValueAtTime(0.08 * Math.min(1.5, intensity), t0 + dt);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + dt + 0.09 + Math.random() * 0.08);
      o.connect(g).connect(out);
      o.start(t0 + dt); o.stop(t0 + dt + 0.19);
    }
    const n = c.createBufferSource(); n.buffer = this.noise;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 4500;
    const ng = c.createGain();
    ng.gain.setValueAtTime(0.16 * Math.min(1.4, intensity), t0);
    ng.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
    n.connect(hp).connect(ng).connect(out);
    n.start(t0, Math.random()); n.stop(t0 + 0.24);
  }

  shotgun() {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'lowpass';
    bp.frequency.setValueAtTime(3400, t0); bp.frequency.exponentialRampToValueAtTime(300, t0 + 0.22);
    const g = c.createGain();
    g.gain.setValueAtTime(0.55, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.25);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t0, Math.random()); src.stop(t0 + 0.28);
    const o = c.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(150, t0); o.frequency.exponentialRampToValueAtTime(42, t0 + 0.14);
    const og = c.createGain(); og.gain.setValueAtTime(0.45, t0); og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
    o.connect(og).connect(this.master); o.start(t0); o.stop(t0 + 0.18);
  }
}
