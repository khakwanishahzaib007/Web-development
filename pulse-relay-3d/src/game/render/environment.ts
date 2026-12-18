import * as THREE from 'three';
import { createNebulaMaterial } from '../shaders/nebula';

/**
 * Procedural HDR-style environment: the nebula sky plus a few emissive "studio" panels (sun key,
 * cool rim strip, warm floor bounce) prefiltered with PMREMGenerator so metals pick up shaped
 * reflections instead of a flat ambient.
 */
export function createEnvironment(renderer: THREE.WebGLRenderer): { texture: THREE.Texture; dispose: () => void } {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const disposables: Array<{ dispose: () => void }> = [];
  const skyGeo = new THREE.SphereGeometry(50, 48, 24);
  const skyMat = createNebulaMaterial(1.6);
  scene.add(new THREE.Mesh(skyGeo, skyMat));
  disposables.push(skyGeo, skyMat);

  const panel = (w: number, h: number, color: THREE.Color, pos: THREE.Vector3) => {
    const g = new THREE.PlaneGeometry(w, h);
    const m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.copy(pos);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
    disposables.push(g, m);
  };
  panel(14, 9, new THREE.Color(6, 5.2, 4.2), new THREE.Vector3(22, 26, 16));
  panel(30, 2.5, new THREE.Color(0.6, 1.4, 2.6), new THREE.Vector3(-24, 9, -26));
  panel(40, 40, new THREE.Color(0.05, 0.045, 0.06), new THREE.Vector3(0, -30, 0));
  panel(3, 18, new THREE.Color(1.6, 0.5, 1.2), new THREE.Vector3(30, 4, -18));

  const rt = pmrem.fromScene(scene, 0.035);
  for (const d of disposables) d.dispose();
  pmrem.dispose();
  return { texture: rt.texture, dispose: () => rt.dispose() };
}
