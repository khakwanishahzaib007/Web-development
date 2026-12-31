// What stands outside the windows: the lawn, the beds, the elm and the rain. It is drawn first, into a
// picture of its own. The panes then show that picture through their raindrops, and an open window shows it as it is.

import * as THREE from 'three';
import { time } from './effects.js';

export const TRUNK = new THREE.Vector3(4.5, 0, -1.5);
export const SPOTS = { desk: new THREE.Vector3(4.2, -0.31, 1.05), fire: new THREE.Vector3(4.2, -0.35, -1.45), tin: new THREE.Vector3(4.235, 2.554, -1.357) };
const OUTSIDE = 3.02;

// Both years share the picture, because only one of them is on screen.
const view = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
export const outsideView = view.texture;

/** The far garden, painted on a sky that moves along with the eye. */
function sky(painting, bright) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { uGarden: { value: painting }, uBright: { value: bright } },
    vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 ); }',
    fragmentShader: /* glsl */`
      varying vec3 vD; uniform sampler2D uGarden; uniform float uBright;
      void main() {
        vec3 d = normalize( vD );
        float across = atan( d.z, max( d.x, 0.0001 ) ) / 3.14159 + 0.5, up = asin( clamp( d.y, - 1.0, 1.0 ) ) / 3.14159;
        gl_FragColor = vec4( texture2D( uGarden, vec2( across, 0.5 + up * 2.0 ) ).rgb * uBright, 1.0 );
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), material);
  dome.frustumCulled = false;
  dome.renderOrder = -1;
  return dome;
}

/** Falling rain, as thin streaks around the eye. None of it falls inside the house. */
function rain(count, colour) {
  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
  geometry.instanceCount = count;
  geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(count * 4).map(() => Math.random()), 4));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: time, uColour: { value: new THREE.Color(...colour) } },
    vertexShader: /* glsl */`
      attribute vec4 seed; uniform float uTime; varying vec2 vP; varying float vA;
      void main() {
        vec3 box = vec3( 7.0, 6.0, 7.0 );
        vec3 fall = vec3( 0.5, - 7.5 - 2.0 * seed.w, 0.2 );
        vec3 p = mod( seed.xyz * box + fall * uTime - cameraPosition, box ) - box * 0.5 + cameraPosition;
        vec3 along = normalize( fall ), to = normalize( cameraPosition - p ), side = normalize( cross( along, to ) );
        float far = distance( p, cameraPosition );
        vA = smoothstep( 0.35, 1.1, far ) * smoothstep( 3.6, 2.0, far ) * step( ${OUTSIDE.toFixed(2)}, p.x );
        vP = position.xy;
        gl_Position = projectionMatrix * viewMatrix * vec4( p + side * position.x * 0.0035 + along * position.y * 0.17, 1.0 );
      }`,
    fragmentShader: 'uniform vec3 uColour; varying vec2 vP; varying float vA; void main() { vec2 edge = max( 1.0 - 4.0 * vP * vP, 0.0 ); gl_FragColor = vec4( uColour * max( vA, 0.0 ) * edge.x * edge.y, 1.0 ); }',
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** At the rim of a tiny shape the graphics card guesses colours from beyond it, and may guess less than black. */
function neverBelowBlack(material) {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', 'diffuseColor *= clamp( vColor, 0.0, 1.0 );');
  };
  material.customProgramCacheKey = () => `${key}-clamped`;
}

/** Twigs and leaves give a little in the wind, more so further from the trunk. */
function inTheWind(material, flutter) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <project_vertex>', /* glsl */`
        vec4 wp = modelMatrix * vec4( transformed, 1.0 );
        float reach = max( length( wp.xyz - vec3( ${TRUNK.x.toFixed(2)}, 2.3, ${TRUNK.z.toFixed(2)} ) ) - 0.6, 0.0 );
        wp.xyz += reach * 0.007 * vec3( sin( uTime * 0.9 + wp.y * 0.6 ), 0.4 * sin( uTime * 1.3 + wp.z ), cos( uTime * 1.1 + wp.x * 0.7 ) );
        wp.xyz += ${flutter.toFixed(4)} * sin( uTime * vec3( 5.1, 4.3, 6.2 ) + wp.zxy * 23.0 );
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;`);
  };
  material.customProgramCacheKey = () => `wind-${flutter}`;
}

export async function loadGarden(year, { base, loader, painting, renderer, settings, small, onProgress }) {
  const [gltf, { scale }] = await Promise.all([loader.loadAsync(`${base}garden.glb`, onProgress), fetch(`${base}garden.json`).then((r) => r.json())]);
  const scene = new THREE.Scene();
  const dome = sky(painting, settings.pane.bright);
  const { light, colour, wet, rain: drops, mist } = settings.garden;
  scene.fog = new THREE.Fog(new THREE.Color(...mist), 5, 34);

  // The light of the sky is stored in the corners of every model. These two only bring out the grain.
  const above = new THREE.HemisphereLight(new THREE.Color(...colour), new THREE.Color(...colour).multiplyScalar(0.3), light * scale * Math.PI * 1.25);
  scene.add(dome, gltf.scene, above, rain(small ? 420 : 900, drops));

  const parts = {};
  const sharp = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  for (const o of [...gltf.scene.children]) {
    parts[o.name] = o;
    o.traverse((m) => {
      if (!m.isMesh) return;
      const { map, normalMap, name } = m.material;
      for (const t of [map, normalMap]) if (t) t.anisotropy = sharp;
      m.material = new THREE.MeshStandardMaterial({ name, map, normalMap, vertexColors: true, roughness: { bark: 0.62, soil: 0.7, tin: 0.42 }[name] ?? 0.75, envMapIntensity: wet });
      if (name === 'leaves') Object.assign(m.material, { alphaTest: 0.5, side: THREE.DoubleSide });
      if (name === 'lawn' || o.name.startsWith('bed_')) Object.assign(m.material, { transparent: true, envMapIntensity: wet * 0.4 });
      if (o.name.startsWith('bed_')) m.renderOrder = 1;
      if (o.name.startsWith('heap_')) m.renderOrder = 2;
      m.material.color.setRGB(...({ lawn: [0.56, 0.7, 0.55], bark: [0.68, 0.7, 0.7], soil: [0.95, 0.9, 0.88] }[name] ?? [1, 1, 1]));
      // Freshly turned earth is lighter than the wet bed around it.
      if (o.name.startsWith('heap_')) m.material.color.setRGB(1.8, 1.65, 1.5);
      if (o.name === 'stick') m.material.color.setRGB(1.5, 1.45, 1.35);
      if (o.name === 'branches') inTheWind(m.material, 0);
      if (o.name === 'leaves') inTheWind(m.material, 0.004);
      neverBelowBlack(m.material);
    });
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const only = new THREE.Scene();
  only.add(dome);
  scene.environment = pmrem.fromScene(only, 0.03).texture;
  scene.add(dome);
  pmrem.dispose();

  const base0 = above.intensity;
  const bright0 = settings.pane.bright;
  view.samples = small ? 0 : 4;

  /** Shows what the story has made of the garden. */
  function show({ seed }) {
    const grown = seed === 'fire';
    const seen = { stick: seed === 'desk', lawn: year === '1926' || !grown, lawn_shaded: grown, heap_desk: seed === 'desk', heap_fire: grown };
    for (const n of ['trunk', 'branches', 'leaves', 'fallen', 'tin']) seen[n] = grown;
    for (const [n, on] of Object.entries(seen)) if (parts[n]) parts[n].visible = on;
  }

  const size = new THREE.Vector2();
  function render(camera) {
    renderer.getDrawingBufferSize(size);
    const w = Math.max(4, Math.round(size.x));
    const h = Math.max(4, Math.round(size.y));
    if (view.width !== w || view.height !== h) view.setSize(w, h);
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(view);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(before);
  }

  function flash(bolt) {
    above.intensity = base0 * (1 + bolt * 5);
    dome.material.uniforms.uBright.value = bright0 * (1 + bolt * 5);
  }

  return { scene, parts, show, render, flash };
}
