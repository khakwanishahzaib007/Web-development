// The camera as a person: looking around, walking, and stepping close to things.

import * as THREE from 'three';
import { makeFloor } from '../core/walk.js';
import { ROOM } from './light.js';
import { YEAR } from './room.js';

const EYE = 1.58;
const SPEED = 1.9;
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const smooth = (t) => t * t * (3 - 2 * t);

export function makePlayer(camera, element, { onTap, onDrag, onDrop }) {
  const floors = Object.fromEntries(Object.entries(YEAR).map(([y, { solid }]) =>
    [y, makeFloor({ minX: ROOM.min.x, maxX: ROOM.max.x, minZ: ROOM.min.z, maxZ: ROOM.max.z }, solid)]));
  let floor = floors[1926];
  const at = new THREE.Vector3(0.95, EYE, 1.75);
  let yaw = 0.32;
  let pitch = -0.06;
  let way = [];
  let stride = 0;
  let near = null;                                // set while standing close to something
  let leaving = false;                            // already on the way back
  let trail = [];                                 // the way back from there
  let glide = null;
  const keys = new Set();
  const wide = () => (camera.aspect < 0.8 ? 74 : camera.aspect < 1.3 ? 64 : 55);

  const facing = new THREE.Euler(0, 0, 0, 'YXZ');
  const turn = new THREE.Quaternion();
  const here = () => turn.setFromEuler(facing.set(pitch, yaw, 0));

  let press = null;
  element.addEventListener('pointerdown', (e) => {
    if (press || e.button > 0) return;
    element.setPointerCapture(e.pointerId);
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, held: Boolean(onDrag(e, true)) };
  });
  element.addEventListener('pointermove', (e) => {
    if (press?.id !== e.pointerId) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    press.x = e.clientX;
    press.y = e.clientY;
    press.moved += Math.abs(dx) + Math.abs(dy);
    if (press.held) onDrag(e, false);
    else if (!near) {
      const k = THREE.MathUtils.degToRad(camera.fov) / element.clientHeight;
      yaw += dx * k * 1.15;
      pitch = THREE.MathUtils.clamp(pitch + dy * k * 1.15, -1.15, 1.05);
    }
  });
  const up = (e) => {
    if (press?.id !== e.pointerId) return;
    const { held, moved } = press;
    press = null;
    if (held) onDrop();
    else if (moved < 9 && e.type === 'pointerup') onTap(e);
  };
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', up);

  const typing = (e) => e.target.closest?.('dialog, input') || e.ctrlKey || e.metaKey || e.altKey;
  window.addEventListener('keydown', (e) => { if (!typing(e)) keys.add(e.code); });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  /** Glides there, through the points in `by` if a straight line would cross a wall. */
  function goTo(position, quaternion, fov, by, done) {
    const from = camera.position.clone();
    const path = by.length ? new THREE.CatmullRomCurve3([from, ...by, position], false, 'centripetal') : new THREE.LineCurve3(from, position);
    const seconds = Math.max(1.1, path.getLength() / 0.9 * (by.length ? 1 : 0));
    glide = { path, seconds, q0: camera.quaternion.clone(), f0: camera.fov, q1: quaternion, f1: fov, t: calm.matches ? 1 : 0, done };
  }

  return {
    get position() { return at; },
    get close() { return near; },
    get gliding() { return Boolean(glide); },
    setYear(year) {
      floor = floors[year];
      way = [];
      if (!floor.free(at.x, at.z)) { const p = floor.path(at, at)[0]; if (p) at.set(p.x, EYE, p.z); }
    },
    walkTo(x, z) { if (!near) way = floor.path(at, { x, z }); },
    lookAt(target) {
      const d = target.clone().sub(at);
      yaw = Math.atan2(-d.x, -d.z);
      pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    },
    stand(x, z) { at.set(x, EYE, z); way = []; },
    stepTo(name, position, target, fov, by = [], back = by) {
      way = [];
      trail = back;
      leaving = false;
      near = name;
      const m = new THREE.Matrix4().lookAt(position, target, new THREE.Vector3(0, 1, 0));
      goTo(position, new THREE.Quaternion().setFromRotationMatrix(m), fov, by);
    },
    stepBack() {
      if (!near || leaving) return;
      leaving = true;
      goTo(at.clone(), here().clone(), wide(), trail.toReversed(), () => { near = null; leaving = false; });
    },
    update(dt) {
      if (glide) {
        glide.t = Math.min(1, glide.t + dt / glide.seconds);
        const k = smooth(glide.t);
        glide.path.getPointAt(k, camera.position);
        camera.quaternion.slerpQuaternions(glide.q0, glide.q1, k);
        camera.fov = THREE.MathUtils.lerp(glide.f0, glide.f1, k);
        camera.updateProjectionMatrix();
        if (glide.t === 1) { const { done } = glide; glide = null; done?.(); }
        return;
      }
      if (near) return;
      const ahead = (keys.has('KeyW') || keys.has('ArrowUp')) - (keys.has('KeyS') || keys.has('ArrowDown'));
      const aside = keys.has('KeyD') - keys.has('KeyA');
      yaw += (keys.has('ArrowLeft') - keys.has('ArrowRight')) * dt * 1.7;
      let moving = false;
      if (ahead || aside) {
        way = [];
        const l = (SPEED * dt) / Math.hypot(ahead, aside);
        const dx = (-Math.sin(yaw) * ahead + Math.cos(yaw) * aside) * l;
        const dz = (-Math.cos(yaw) * ahead - Math.sin(yaw) * aside) * l;
        if (floor.free(at.x + dx, at.z)) { at.x += dx; moving = true; }        // slide along what is in the way
        if (floor.free(at.x, at.z + dz)) { at.z += dz; moving = true; }
      } else if (way.length) {
        const [p] = way;
        const d = Math.hypot(p.x - at.x, p.z - at.z);
        const l = SPEED * dt;
        moving = true;
        if (d <= l) { at.x = p.x; at.z = p.z; way.shift(); } else { at.x += ((p.x - at.x) / d) * l; at.z += ((p.z - at.z) / d) * l; }
      }
      if (moving) stride += dt * 8.5;
      const step = moving && !calm.matches ? Math.sin(stride) * 0.012 : 0;
      camera.position.set(at.x, EYE + step, at.z);
      camera.quaternion.copy(here());
      if (camera.fov !== wide()) { camera.fov = wide(); camera.updateProjectionMatrix(); }
    },
  };
}
