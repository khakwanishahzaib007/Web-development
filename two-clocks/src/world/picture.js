// The last steps before the screen: glow, film-like colour, and the change from one year to the other.

import * as THREE from 'three';
import { BlendFunction, BloomEffect, BrightnessContrastEffect, Effect, EffectComposer, EffectPass, NoiseEffect, RenderPass, SMAAEffect, ToneMappingEffect, ToneMappingMode, VignetteEffect } from 'postprocessing';

class YearChange extends Effect {
  constructor() {
    super('YearChange', /* glsl */`
      uniform sampler2D uOld; uniform float uPart; uniform vec3 uEdge;
      float h( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
      float n2( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( h( i ), h( i + vec2( 1, 0 ) ), f.x ), mix( h( i + vec2( 0, 1 ) ), h( i + vec2( 1, 1 ) ), f.x ), f.y ); }
      void mainImage( const in vec4 now, const in vec2 uv, out vec4 result ) {
        if ( uPart >= 1.0 ) { result = now; return; }
        vec2 p = ( uv - 0.5 ) * vec2( aspect, 1.0 );
        float n = 0.55 * n2( p * 5.0 ) + 0.3 * n2( p * 13.0 ) + 0.15 * n2( p * 34.0 );
        float front = uPart * 1.7 - 0.35;                        // burns outwards from the middle, like paper
        float d = length( p ) * 0.75 + ( n - 0.5 ) * 0.62;
        float gone = smoothstep( front + 0.015, front - 0.015, d );
        float glow = exp( - abs( d - front ) * 26.0 );
        vec4 old = texture2D( uOld, uv );
        old.rgb *= 1.0 - 0.7 * smoothstep( front + 0.22, front, d );
        result = vec4( mix( old.rgb, now.rgb, gone ) + uEdge * glow * 1.6, 1.0 );
      }`, { uniforms: new Map([['uOld', new THREE.Uniform(null)], ['uPart', new THREE.Uniform(1)], ['uEdge', new THREE.Uniform(new THREE.Color(1, 0.42, 0.1))]]) });
  }
}

export function makePicture(renderer, scene, camera, { light }) {
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: light ? 0 : 4 });
  const room = new RenderPass(scene, camera);
  const change = new YearChange();
  const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 0.9, luminanceSmoothing: 0.4, intensity: 0.75, radius: 0.72, levels: light ? 5 : 7 });
  const grain = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY });
  grain.blendMode.opacity.value = 0.09;
  composer.addPass(room);
  composer.addPass(new EffectPass(camera, change, bloom, new ToneMappingEffect({ mode: ToneMappingMode.AGX }), new BrightnessContrastEffect({ brightness: 0.0, contrast: 0.02 }), new VignetteEffect({ offset: 0.28, darkness: 0.55 }), grain));
  if (light) composer.addPass(new EffectPass(camera, new SMAAEffect()));

  const old = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: light ? 0 : 4 });
  change.uniforms.get('uOld').value = old.texture;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let part = 1;
  let current = scene;

  return {
    resize(w, h) { composer.setSize(w, h); },
    /** Keeps the last picture of the old year on screen while the new one burns through. */
    swap(next, warm) {
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      old.setSize(size.x, size.y);
      renderer.setRenderTarget(old);
      renderer.render(current, camera);
      renderer.setRenderTarget(null);
      current = next;
      room.mainScene = next;
      change.uniforms.get('uEdge').value.setRGB(...(warm ? [1, 0.42, 0.1] : [0.35, 0.6, 1]));
      part = calm.matches ? 1 : 0;
    },
    get changing() { return part < 1; },
    render(dt) {
      part = Math.min(1, part + dt / 1.9);
      change.uniforms.get('uPart').value = part;
      composer.render(dt);
    },
  };
}
