import * as THREE from 'three';
import { DECK_RADIUS } from '../config';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _fwd = new THREE.Vector3(0, 0, 1);
const _v = new THREE.Vector3();
const _c = new THREE.Color();
const _e = new THREE.Euler();

/**
 * Spark streaks: CPU-simulated ring buffer rendered as one InstancedMesh of stretched boxes
 * oriented along velocity. Instance colours are HDR (Float32) so hot sparks bloom.
 */
export class SparkSystem {
  readonly mesh: THREE.InstancedMesh;
  private px: Float32Array; private py: Float32Array; private pz: Float32Array;
  private vx: Float32Array; private vy: Float32Array; private vz: Float32Array;
  private life: Float32Array; private maxLife: Float32Array; private size: Float32Array;
  private col: Float32Array;
  private cursor = 0;
  private live = 0;
  constructor(readonly capacity: number) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0, -0.5);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    const f = () => new Float32Array(capacity);
    this.px = f(); this.py = f(); this.pz = f(); this.vx = f(); this.vy = f(); this.vz = f();
    this.life = f(); this.maxLife = f(); this.size = f(); this.col = new Float32Array(capacity * 3);
  }

  emit(x: number, y: number, z: number, count: number, color: THREE.Color, speed: number, opts: { up?: number; life?: number; size?: number; intensity?: number; dir?: THREE.Vector3; spread?: number } = {}) {
    const life = opts.life ?? 0.55;
    const k = opts.intensity ?? 3;
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      let dx: number, dy: number, dz: number;
      if (opts.dir) {
        const s = opts.spread ?? 0.5;
        dx = opts.dir.x + (Math.random() - 0.5) * s * 2;
        dy = opts.dir.y + (Math.random() - 0.5) * s * 2;
        dz = opts.dir.z + (Math.random() - 0.5) * s * 2;
      } else {
        const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
        dx = r * Math.cos(th); dy = u; dz = r * Math.sin(th);
      }
      const l = Math.hypot(dx, dy, dz) || 1;
      const sp = speed * (0.35 + Math.random() * 0.9);
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.vx[i] = (dx / l) * sp; this.vy[i] = (dy / l) * sp + (opts.up ?? 1.5); this.vz[i] = (dz / l) * sp;
      this.maxLife[i] = this.life[i] = life * (0.6 + Math.random() * 0.8);
      this.size[i] = (opts.size ?? 0.06) * (0.6 + Math.random() * 0.8);
      this.col[i * 3] = color.r * k; this.col[i * 3 + 1] = color.g * k; this.col[i * 3 + 2] = color.b * k;
    }
    this.live = Math.min(this.capacity, this.live + count);
  }

  update(dt: number) {
    let n = 0;
    const drag = Math.exp(-2.2 * dt);
    const colors = this.mesh.instanceColor!.array as Float32Array;
    if (this.live === 0) {
      this.mesh.count = 0;
      return;
    }
    let alive = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) continue;
      alive++;
      this.vx[i] *= drag; this.vy[i] = this.vy[i] * drag - 9.8 * dt; this.vz[i] *= drag;
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      if (this.py[i] < 0.02 && Math.hypot(this.px[i], this.pz[i]) < DECK_RADIUS) {
        this.py[i] = 0.02;
        this.vy[i] *= -0.35;
        this.vx[i] *= 0.6; this.vz[i] *= 0.6;
      }
      const t = this.life[i] / this.maxLife[i];
      _v.set(this.vx[i], this.vy[i], this.vz[i]);
      const sp = _v.length();
      if (sp > 1e-4) _q.setFromUnitVectors(_fwd, _v.multiplyScalar(1 / sp));
      const len = Math.min(0.9, 0.05 + sp * 0.035) * (0.4 + t * 0.6);
      _s.set(this.size[i] * t + 0.01, this.size[i] * t + 0.01, len);
      _p.set(this.px[i], this.py[i], this.pz[i]);
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(n, _m);
      const f = t * t;
      colors[n * 3] = this.col[i * 3] * f; colors[n * 3 + 1] = this.col[i * 3 + 1] * f; colors[n * 3 + 2] = this.col[i * 3 + 2] * f;
      n++;
    }
    this.live = alive;
    this.mesh.count = n;
    if (n) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.instanceColor!.needsUpdate = true;
    }
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

/** Tumbling hull debris with deck collision; shares the titanium material. */
export class DebrisSystem {
  readonly mesh: THREE.InstancedMesh;
  private data: Float32Array; // px py pz vx vy vz ax ay az rx ry rz life scale
  private static STRIDE = 14;
  private cursor = 0;
  constructor(readonly capacity: number, material: THREE.Material) {
    const geo = new THREE.TetrahedronGeometry(0.22, 0);
    this.mesh = new THREE.InstancedMesh(geo, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.data = new Float32Array(capacity * DebrisSystem.STRIDE);
  }

  emit(x: number, y: number, z: number, count: number, speed: number, scale = 1) {
    const S = DebrisSystem.STRIDE;
    for (let n = 0; n < count; n++) {
      const o = this.cursor * S;
      this.cursor = (this.cursor + 1) % this.capacity;
      const th = Math.random() * Math.PI * 2;
      const sp = speed * (0.4 + Math.random());
      this.data.set([x, y, z, Math.cos(th) * sp, 2 + Math.random() * speed, Math.sin(th) * sp,
        (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, 0, 0, 0,
        2.2 + Math.random() * 1.2, scale * (0.5 + Math.random() * 0.9)], o);
    }
  }

  update(dt: number) {
    const S = DebrisSystem.STRIDE;
    const d = this.data;
    let n = 0;
    for (let i = 0; i < this.capacity; i++) {
      const o = i * S;
      if (d[o + 12] <= 0) continue;
      d[o + 12] -= dt;
      if (d[o + 12] <= 0) continue;
      d[o + 4] -= 9.8 * dt;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
      d[o + 9] += d[o + 6] * dt; d[o + 10] += d[o + 7] * dt; d[o + 11] += d[o + 8] * dt;
      const onDeck = Math.hypot(d[o], d[o + 2]) < DECK_RADIUS;
      if (onDeck && d[o + 1] < 0.1) {
        d[o + 1] = 0.1;
        d[o + 4] *= -0.4;
        d[o + 3] *= 0.7; d[o + 5] *= 0.7;
        d[o + 6] *= 0.7; d[o + 7] *= 0.7; d[o + 8] *= 0.7;
      }
      const fade = Math.min(1, d[o + 12] / 0.6);
      _p.set(d[o], d[o + 1], d[o + 2]);
      _q.setFromEuler(_e.set(d[o + 9], d[o + 10], d[o + 11]));
      _s.setScalar(d[o + 13] * fade);
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(n++, _m);
    }
    this.mesh.count = n;
    if (n) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}

/** Short-lived additive flash spheres (muzzle, impact, kill pops). */
export class FlashSystem {
  readonly mesh: THREE.InstancedMesh;
  private items: Array<{ x: number; y: number; z: number; life: number; max: number; size: number; r: number; g: number; b: number }> = [];
  constructor(readonly capacity: number) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3) as THREE.InstancedBufferAttribute;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }
  emit(x: number, y: number, z: number, size: number, color: THREE.Color, intensity = 3, life = 0.18) {
    if (this.items.length >= this.capacity) this.items.shift();
    this.items.push({ x, y, z, life, max: life, size, r: color.r * intensity, g: color.g * intensity, b: color.b * intensity });
  }
  update(dt: number) {
    let n = 0;
    const keep: typeof this.items = [];
    for (const it of this.items) {
      it.life -= dt;
      if (it.life <= 0) continue;
      keep.push(it);
      const t = it.life / it.max;
      _p.set(it.x, it.y, it.z);
      _s.setScalar(it.size * (1.4 - t * 0.6));
      _m.compose(_p, _q.identity(), _s);
      this.mesh.setMatrixAt(n, _m);
      _c.setRGB(it.r * t * t, it.g * t * t, it.b * t * t);
      this.mesh.setColorAt(n, _c);
      n++;
    }
    this.items = keep;
    this.mesh.count = n;
    if (n) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.instanceColor!.needsUpdate = true;
    }
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
