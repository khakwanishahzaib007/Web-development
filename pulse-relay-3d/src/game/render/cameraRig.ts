import * as THREE from 'three';

export interface CameraPreset {
  name: string;
  pitch: number;
  distance: number;
  fov: number;
  focusLift: number;
}

export const CAMERA_PRESETS: CameraPreset[] = [
  { name: 'Tactical Orbit', pitch: 0.92, distance: 36, fov: 42, focusLift: 0 },
  { name: 'Low Hero', pitch: 0.3, distance: 25, fov: 52, focusLift: 1.6 },
  { name: 'Overview', pitch: 1.36, distance: 50, fov: 38, focusLift: 0 },
];

/** Critically-damped-ish spring on a scalar. */
class Spring {
  v = 0;
  constructor(public x: number, public k = 60, public c = 14) {}
  step(target: number, dt: number) {
    this.v += ((target - this.x) * this.k - this.v * this.c) * dt;
    this.x += this.v * dt;
    return this.x;
  }
}

/**
 * Damped orbit rig with springy preset transitions, user yaw/pitch/zoom offsets, focus tracking
 * and trauma-based micro shake (offset ∝ trauma²; smooth multi-frequency noise, not white jitter).
 */
export class CameraRig {
  presetIndex = 0;
  yaw = Math.PI * 0.25;
  private yawTarget = Math.PI * 0.25;
  private pitchOffset = 0;
  private zoom = 1;
  trauma = 0;
  private t = 0;
  private pitch = new Spring(CAMERA_PRESETS[0].pitch, 40, 12);
  private dist = new Spring(CAMERA_PRESETS[0].distance, 40, 12);
  private fov = new Spring(CAMERA_PRESETS[0].fov, 40, 12);
  private lift = new Spring(0, 40, 12);
  private fx = new Spring(0, 18, 8);
  private fz = new Spring(0, 18, 8);
  readonly focus = new THREE.Vector3();

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  get preset(): CameraPreset {
    return CAMERA_PRESETS[this.presetIndex];
  }

  cycle(): CameraPreset {
    this.presetIndex = (this.presetIndex + 1) % CAMERA_PRESETS.length;
    this.pitchOffset = 0;
    this.zoom = 1;
    return this.preset;
  }

  setPreset(i: number) {
    this.presetIndex = ((i % CAMERA_PRESETS.length) + CAMERA_PRESETS.length) % CAMERA_PRESETS.length;
  }

  orbit(dYaw: number, dPitch: number) {
    this.yawTarget += dYaw;
    this.pitchOffset = THREE.MathUtils.clamp(this.pitchOffset + dPitch, -0.6, 0.6);
  }

  zoomBy(factor: number) {
    this.zoom = THREE.MathUtils.clamp(this.zoom * factor, 0.6, 1.5);
  }

  addTrauma(a: number) {
    this.trauma = Math.min(1, this.trauma + a);
  }

  update(dt: number, focusX: number, focusZ: number) {
    this.t += dt;
    const p = this.preset;
    this.yaw += (this.yawTarget - this.yaw) * (1 - Math.exp(-8 * dt));
    const pitch = this.pitch.step(THREE.MathUtils.clamp(p.pitch + this.pitchOffset, 0.12, 1.45), dt);
    const dist = this.dist.step(p.distance * this.zoom, dt);
    const fov = this.fov.step(p.fov, dt);
    const lift = this.lift.step(p.focusLift, dt);
    const fx = this.fx.step(focusX, dt);
    const fz = this.fz.step(focusZ, dt);
    this.focus.set(fx, lift, fz);

    const cp = Math.cos(pitch);
    this.camera.position.set(fx + Math.cos(this.yaw) * cp * dist, lift + Math.sin(pitch) * dist, fz + Math.sin(this.yaw) * cp * dist);
    this.camera.lookAt(this.focus);

    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const shake = this.trauma * this.trauma;
    if (shake > 1e-4) {
      const n = (f: number, o: number) => Math.sin(this.t * f + o) * 0.6 + Math.sin(this.t * f * 2.31 + o * 1.7) * 0.4;
      const amp = 0.55 * shake;
      this.camera.position.x += n(23, 0) * amp;
      this.camera.position.y += n(29, 3) * amp;
      this.camera.position.z += n(19, 7) * amp;
      this.camera.rotateZ(n(17, 11) * 0.025 * shake);
    }
    if (Math.abs(this.camera.fov - fov) > 1e-3) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
