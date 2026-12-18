import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { QualitySettings } from '../quality';
import { VignetteShader } from '../shaders/post';

/**
 * HDR chain: scene → half-float MSAA target → bloom (threshold 1.0 so only HDR emissives glow) →
 * vignette → OutputPass (ACES Filmic tone mapping + sRGB). Low tier skips the composer entirely.
 */
export class PostStack {
  composer: EffectComposer | null = null;
  bloom: UnrealBloomPass | null = null;
  vignette: ShaderPass | null = null;
  private output: OutputPass | null = null;
  private renderPass: RenderPass | null = null;

  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, private q: QualitySettings) {
    if (!q.bloom && !q.vignette) return;
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: q.msaaSamples });
    this.composer = new EffectComposer(renderer, rt);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    if (q.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.18, 1.0);
      this.composer.addPass(this.bloom);
    }
    if (q.vignette) {
      this.vignette = new ShaderPass(VignetteShader);
      this.composer.addPass(this.vignette);
    }
    this.output = new OutputPass();
    this.composer.addPass(this.output);
  }

  setSize(w: number, h: number, dpr: number) {
    if (!this.composer) return;
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    if (this.bloom) {
      const s = this.q.bloomResolutionScale;
      this.bloom.resolution.set(Math.max(64, w * dpr * s), Math.max(64, h * dpr * s));
      this.bloom.setSize(Math.max(64, Math.round(w * dpr * s)), Math.max(64, Math.round(h * dpr * s)));
    }
  }

  render(scene: THREE.Scene, camera: THREE.Camera, dt: number, time: number, damage: number) {
    if (this.vignette) {
      this.vignette.uniforms.uTime.value = time;
      this.vignette.uniforms.uDamage.value = damage;
    }
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(scene, camera);
  }

  dispose() {
    this.bloom?.dispose();
    this.vignette?.dispose();
    this.output?.dispose();
    this.renderPass?.dispose();
    this.composer?.dispose();
  }
}
