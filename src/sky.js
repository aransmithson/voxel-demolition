import * as THREE from 'three';

const C = (h) => new THREE.Color(h);
const TOP = { day: C('#3f86d6'), set: C('#35487f'), night: C('#02040c') };
const HOR = { day: C('#a9d3f4'), set: C('#ff8f55'), night: C('#0a1124') };
const SUN_WARM = C('#ff9a55'), SUN_WHITE = C('#fff0d2');
const HEMI_DAY = C('#cfe6ff'), HEMI_NIGHT = C('#27345e');
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const vert = `
varying vec3 vDir;
void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const frag = `
varying vec3 vDir;
uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunColor; uniform float night;
void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(horizon, top, pow(h, 0.55));
  if (d.y < 0.0) col = mix(horizon, horizon * 0.8, clamp(-d.y*4.0, 0.0, 1.0));
  float s = max(dot(d, sunDir), 0.0);
  col += sunColor * (pow(s, 900.0) * 3.0 + pow(s, 10.0) * 0.28);
  float m = max(dot(d, -sunDir), 0.0);
  col += vec3(0.8,0.88,1.0) * pow(m, 2500.0) * 2.0 * night;
  vec3 sd = floor(d * 220.0);
  float hs = fract(sin(dot(sd, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  col += vec3(step(0.9985, hs)) * night * smoothstep(0.02, 0.25, d.y);
  gl_FragColor = vec4(col, 1.0);
}`;

// Day / night cycle: sky dome, sun + moon lights, fog.
export class Sky {
  constructor(scene, sun, moon, hemi) {
    this.scene = scene; this.sun = sun; this.moon = moon; this.hemi = hemi;
    this.time = 0.38; // 0 midnight, .25 sunrise, .5 noon, .75 sunset
    this.speed = 1 / 300; // day length in seconds ^-1
    this.paused = false;
    this.uniforms = {
      top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() }, night: { value: 0 },
    };
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: vert, fragmentShader: frag,
      side: THREE.BackSide, depthWrite: false, fog: false,
    }));
    this.dome.renderOrder = -10; this.dome.frustumCulled = false;
    scene.add(this.dome);
    scene.fog = new THREE.Fog('#a9d3f4', 70, 240);
    this.sunDir = new THREE.Vector3();
    this.apply();
  }

  advance(hours) { this.time = (this.time + hours / 24 + 1) % 1; this.apply(); }

  update(dt, camera) {
    if (!this.paused) { this.time = (this.time + dt * this.speed) % 1; this.apply(); }
    this.dome.position.copy(camera.position);
    this.dome.scale.setScalar(330);
  }

  get label() {
    const h = this.time * 24, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  apply() {
    const a = (this.time - 0.25) * Math.PI * 2;
    const e = Math.sin(a);
    this.sunDir.set(Math.cos(a) * 0.8, e, 0.35).normalize();
    const u = this.uniforms;
    const toSet = sstep(-0.25, 0.0, e), toDay = sstep(0.0, 0.4, e);
    u.top.value.copy(TOP.night).lerp(TOP.set, toSet).lerp(TOP.day, toDay);
    u.horizon.value.copy(HOR.night).lerp(HOR.set, toSet).lerp(HOR.day, toDay);
    u.sunDir.value.copy(this.sunDir);
    u.night.value = 1 - sstep(-0.2, 0.08, e);
    const warm = 1 - sstep(0.05, 0.45, e);
    u.sunColor.value.copy(SUN_WHITE).lerp(SUN_WARM, warm);

    this.sun.position.copy(this.sunDir).multiplyScalar(70);
    this.sun.color.copy(u.sunColor.value);
    this.sun.intensity = 2.7 * sstep(-0.02, 0.22, e);
    this.moon.position.copy(this.sunDir).multiplyScalar(-70);
    this.moon.intensity = 0.55 * u.night.value;
    this.hemi.intensity = 0.32 + 1.2 * sstep(-0.12, 0.4, e);
    this.hemi.color.copy(HEMI_NIGHT).lerp(HEMI_DAY, sstep(-0.15, 0.3, e));
    this.scene.fog.color.copy(u.horizon.value);
    this.scene.background = null;
    this.night = u.night.value;
  }
}
