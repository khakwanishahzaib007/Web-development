// The mirror over the fireplace shows the room as it is now, with the flames and the rain.

import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

export function trueMirror(glass, { width, samples, old }) {
  const box = new THREE.Box3().setFromObject(glass);
  const middle = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());

  // Copied out of the packed form, around its own middle. It faces the room, along +z.
  const from = glass.geometry.toNonIndexed().getAttribute('position');
  const place = new Float32Array(from.count * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < from.count; i++) p.fromBufferAttribute(from, i).applyMatrix4(glass.matrixWorld).sub(middle).toArray(place, i * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(place, 3));

  const mirror = new Reflector(geometry, {
    textureWidth: width, textureHeight: Math.round((width * size.y) / size.x), multisample: samples, clipBias: 0.002,
    shader: {
      name: 'OldMirror',
      uniforms: { tDiffuse: { value: null }, textureMatrix: { value: null }, color: { value: null }, uSize: { value: new THREE.Vector2(size.x, size.y) }, uOld: { value: old ? 1 : 0 } },
      vertexShader: 'uniform mat4 textureMatrix; varying vec4 vT; varying vec2 vP; void main() { vT = textureMatrix * vec4( position, 1.0 ); vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse; uniform vec2 uSize; uniform float uOld; varying vec4 vT; varying vec2 vP;
        float h( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
        float n( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( h( i ), h( i + vec2( 1, 0 ) ), f.x ), mix( h( i + vec2( 0, 1 ) ), h( i + vec2( 1, 1 ) ), f.x ), f.y ); }
        void main() {
          vec3 room = texture2DProj( tDiffuse, vT ).rgb * vec3( 0.86, 0.87, 0.82 );
          float edge = max( abs( vP.x ) / uSize.x, abs( vP.y ) / uSize.y ) * 2.0;       // silver goes dark from the rim inwards
          float rot = 0.6 * n( vP * 22.0 ) + 0.4 * n( vP * 70.0 );
          float worn = smoothstep( 1.12 - 0.34 * uOld, 1.32 - 0.2 * uOld, edge + 0.42 * rot );
          float dust = uOld * ( 0.12 + 0.2 * n( vP * 14.0 + 3.0 * n( vP * 5.0 ) ) + 0.14 * n( vP * 60.0 ) );
          vec3 c = mix( room, vec3( 0.012, 0.010, 0.007 ), worn * 0.9 );
          gl_FragColor = vec4( mix( c, vec3( 0.03, 0.034, 0.035 ), dust ), 1.0 );
        }`,
    },
  });
  mirror.position.copy(middle);
  mirror.position.z += 0.009;                     // clear of the scanned glass, which would block the view

  // An open window shows a picture drawn for the player's eye, which would be wrong in here.
  const reflect = mirror.onBeforeRender;
  mirror.onBeforeRender = (renderer, scene, camera) => {
    const { background } = scene;
    scene.background = null;
    reflect.call(mirror, renderer, scene, camera);
    scene.background = background;
  };

  const { width: fullWidth, height: fullHeight } = mirror.getRenderTarget();
  /** Follows the sharpness of the picture, or a slow machine would gain nothing from lowering it. */
  mirror.sharpen = (share) => mirror.getRenderTarget().setSize(Math.max(64, Math.round(fullWidth * share)), Math.max(64, Math.round(fullHeight * share)));
  return mirror;
}
