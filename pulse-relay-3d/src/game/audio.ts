/**
 * Fully procedural Web Audio: no samples. A layered ambient drone, a beam hum that tracks routed
 * power, and throttled one-shot SFX synthesised from oscillators, FM and filtered noise.
 */
import type { GameEvent, Phase } from './types';

type Wave = OscillatorType;

export interface AudioParams {
  beamPower: number;
  threat: number;
  phase: Phase;
}

const VOICE_CAP = 36;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private ambience!: GainNode;
  private compressor!: DynamicsCompressorNode;
  private noise!: AudioBuffer;
  private droneFilter!: BiquadFilterNode;
  private fifthGain!: GainNode;
  private humGain!: GainNode;
  private humFilter!: BiquadFilterNode;
  private sources: AudioScheduledSourceNode[] = [];
  private last: Record<string, number> = {};
  private voices = 0;
  private volume = 0.7;
  private muted = false;
  private duck = 1;

  get ready(): boolean {
    return !!this.ctx;
  }

  /** Must be called from a user gesture (autoplay policy). Safe to call repeatedly. */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor: typeof AudioContext | undefined =
      typeof window !== 'undefined' ? window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext : undefined;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -18;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.2;
    this.master = ctx.createGain();
    this.master.gain.value = this.targetGain();
    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.ambience = ctx.createGain();
    this.ambience.gain.value = 0.8;
    this.sfx.connect(this.compressor);
    this.ambience.connect(this.compressor);
    this.compressor.connect(this.master);
    this.master.connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this.buildDrone();
    this.buildHum();
  }

  private targetGain() {
    return this.muted ? 0 : this.volume * this.duck;
  }

  private applyGain() {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(this.targetGain(), this.ctx.currentTime, 0.08);
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    this.applyGain();
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.applyGain();
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private loop(node: AudioScheduledSourceNode) {
    node.start();
    this.sources.push(node);
  }

  private buildDrone() {
    const ctx = this.ctx!;
    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 280;
    this.droneFilter.Q.value = 2.5;
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.06;
    this.droneFilter.connect(droneGain).connect(this.ambience);
    for (const f of [55, 55.37, 110.2]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = f > 100 ? 0.35 : 0.6;
      o.connect(g).connect(this.droneFilter);
      this.loop(o);
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain).connect(this.droneFilter.frequency);
    this.loop(lfo);
    const sub = ctx.createOscillator();
    sub.frequency.value = 27.5;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.05;
    sub.connect(subGain).connect(this.ambience);
    this.loop(sub);
    // Threat fifth fades in during waves.
    const fifth = ctx.createOscillator();
    fifth.type = 'sawtooth';
    fifth.frequency.value = 82.41;
    this.fifthGain = ctx.createGain();
    this.fifthGain.gain.value = 0;
    fifth.connect(this.fifthGain).connect(this.droneFilter);
    this.loop(fifth);
    // Station air: filtered noise bed.
    const air = ctx.createBufferSource();
    air.buffer = this.noise;
    air.loop = true;
    const airF = ctx.createBiquadFilter();
    airF.type = 'bandpass';
    airF.frequency.value = 700;
    airF.Q.value = 0.6;
    const airG = ctx.createGain();
    airG.gain.value = 0.012;
    air.connect(airF).connect(airG).connect(this.ambience);
    this.loop(air);
  }

  private buildHum() {
    const ctx = this.ctx!;
    this.humFilter = ctx.createBiquadFilter();
    this.humFilter.type = 'lowpass';
    this.humFilter.frequency.value = 500;
    this.humFilter.Q.value = 4;
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    this.humFilter.connect(this.humGain).connect(this.ambience);
    for (const [f, t, g] of [[110, 'sawtooth', 0.5], [220.6, 'square', 0.18], [330, 'sine', 0.2]] as Array<[number, Wave, number]>) {
      const o = ctx.createOscillator();
      o.type = t;
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(this.humFilter);
      this.loop(o);
    }
    const trem = ctx.createOscillator();
    trem.frequency.value = 6.5;
    const tremG = ctx.createGain();
    tremG.gain.value = 120;
    trem.connect(tremG).connect(this.humFilter.frequency);
    this.loop(trem);
  }

  /** Continuous parameters, called each frame (cheap: only setTargetAtTime). */
  update(p: AudioParams) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const playing = p.phase === 'PLAYING';
    const hum = playing || p.phase === 'TITLE' ? Math.min(0.06, p.beamPower * 0.0011) : 0.004;
    this.humGain.gain.setTargetAtTime(hum, t, 0.25);
    this.humFilter.frequency.setTargetAtTime(380 + Math.min(1400, p.beamPower * 9), t, 0.3);
    this.fifthGain.gain.setTargetAtTime(playing ? 0.12 * p.threat : 0, t, 0.6);
    this.droneFilter.frequency.setTargetAtTime(240 + p.threat * 420, t, 0.8);
    const duck = p.phase === 'PAUSED' ? 0.35 : 1;
    if (duck !== this.duck) {
      this.duck = duck;
      this.applyGain();
    }
  }

  private throttle(key: string, ms: number): boolean {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime * 1000;
    if (now - (this.last[key] ?? -1e9) < ms) return false;
    this.last[key] = now;
    return true;
  }

  private track(node: AudioScheduledSourceNode, stopAt: number) {
    this.voices++;
    node.onended = () => {
      this.voices--;
      node.disconnect();
    };
    node.stop(stopAt);
  }

  private tone(freq: number, dur: number, opts: { type?: Wave; gain?: number; to?: number; delay?: number; attack?: number; filter?: number } = {}) {
    const ctx = this.ctx;
    if (!ctx || this.voices > VOICE_CAP) return;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const o = ctx.createOscillator();
    o.type = opts.type ?? 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (opts.to) o.frequency.exponentialRampToValueAtTime(Math.max(10, opts.to), t0 + dur);
    const g = ctx.createGain();
    const peak = opts.gain ?? 0.1;
    const atk = opts.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let out: AudioNode = o;
    if (opts.filter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = opts.filter;
      out = o.connect(f);
    }
    out.connect(g).connect(this.sfx);
    o.start(t0);
    this.track(o, t0 + dur + 0.02);
  }

  private noiseHit(dur: number, opts: { type?: BiquadFilterType; freq?: number; to?: number; q?: number; gain?: number; delay?: number } = {}) {
    const ctx = this.ctx;
    if (!ctx || this.voices > VOICE_CAP) return;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = opts.type ?? 'bandpass';
    f.frequency.setValueAtTime(opts.freq ?? 1200, t0);
    if (opts.to) f.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t0 + dur);
    f.Q.value = opts.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(opts.gain ?? 0.1, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t0, Math.random() * 1.5);
    this.track(src, t0 + dur + 0.02);
  }

  /** Metallic FM ping for shields. */
  private ping(freq: number, dur: number, gain: number) {
    const ctx = this.ctx;
    if (!ctx || this.voices > VOICE_CAP) return;
    const t0 = ctx.currentTime;
    const car = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modG = ctx.createGain();
    car.frequency.value = freq;
    mod.frequency.value = freq * 1.414;
    modG.gain.setValueAtTime(freq * 2.5, t0);
    modG.gain.exponentialRampToValueAtTime(1, t0 + dur);
    mod.connect(modG).connect(car.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    car.connect(g).connect(this.sfx);
    car.start(t0);
    mod.start(t0);
    this.track(car, t0 + dur + 0.02);
    mod.stop(t0 + dur + 0.02);
    mod.onended = () => mod.disconnect();
  }

  private arp(notes: number[], step: number, type: Wave, gain: number, dur = 0.35) {
    notes.forEach((f, i) => this.tone(f, dur, { type, gain, delay: i * step, attack: 0.01 }));
  }

  handle(events: GameEvent[]) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    for (const ev of events) {
      switch (ev.type) {
        case 'place':
          this.tone(660, 0.09, { type: 'square', gain: 0.05, to: 990, filter: 3000 });
          this.tone(1320, 0.18, { gain: 0.05, delay: 0.05 });
          break;
        case 'rotate':
          if (this.throttle('rotate', 40)) this.tone(880, 0.05, { type: 'triangle', gain: 0.05 });
          break;
        case 'recycle':
          this.tone(620, 0.16, { type: 'sawtooth', gain: 0.05, to: 180, filter: 2000 });
          this.noiseHit(0.12, { freq: 900, gain: 0.06 });
          break;
        case 'denied':
        case 'pulseDenied':
          if (this.throttle('denied', 150)) {
            this.tone(170, 0.08, { type: 'square', gain: 0.05, filter: 900 });
            this.tone(150, 0.1, { type: 'square', gain: 0.05, filter: 900, delay: 0.09 });
          }
          break;
        case 'towerFire':
          if (this.throttle('fire', 45)) {
            this.tone(1500 + Math.random() * 200, 0.07, { type: 'triangle', gain: 0.045, to: 420 });
            this.noiseHit(0.035, { type: 'highpass', freq: 4000, gain: 0.03 });
          }
          break;
        case 'enemyHit':
          if (this.throttle('hit', 30)) this.noiseHit(0.05, { freq: 1800 + Math.random() * 800, q: 3, gain: 0.05 });
          break;
        case 'shieldHit':
          if (this.throttle('shield', 55)) this.ping(1100 + Math.random() * 150, 0.18, 0.04);
          break;
        case 'shieldBreak':
          this.ping(520, 0.5, 0.08);
          this.noiseHit(0.35, { freq: 5000, to: 400, q: 2, gain: 0.08 });
          break;
        case 'kill':
          if (ev.kind === 'warden') {
            this.tone(90, 1.2, { gain: 0.4, to: 25 });
            this.noiseHit(1.4, { type: 'lowpass', freq: 4000, to: 120, gain: 0.35 });
            this.arp([392, 523.25, 659.25, 783.99], 0.07, 'triangle', 0.06, 0.6);
          } else if (this.throttle('kill', 35)) {
            this.noiseHit(ev.big ? 0.32 : 0.18, { type: 'lowpass', freq: 3200, to: 260, gain: ev.big ? 0.16 : 0.1 });
            this.tone(ev.big ? 160 : 240, ev.big ? 0.25 : 0.12, { gain: 0.1, to: 60 });
          }
          break;
        case 'arc':
          if (this.throttle('arc', 70)) this.noiseHit(0.08, { freq: 2600 + Math.random() * 1500, q: 8, gain: 0.05 });
          break;
        case 'coreHit':
          this.tone(72, 0.55, { gain: 0.5, to: 32 });
          this.noiseHit(0.4, { type: 'lowpass', freq: 1400, to: 120, gain: 0.25 });
          this.tone(311, 0.25, { type: 'square', gain: 0.03, filter: 1200, delay: 0.03 });
          break;
        case 'pulse':
          this.tone(130, 0.8, { gain: 0.45, to: 28 });
          this.noiseHit(0.6, { freq: 300, to: 5000, q: 1.4, gain: 0.18 });
          this.arp([523.25, 783.99, 1046.5], 0.03, 'sine', 0.05, 0.6);
          break;
        case 'spawn':
          if (this.throttle('spawn', 110)) this.noiseHit(0.22, { type: 'highpass', freq: 2500, to: 600, gain: 0.025 });
          break;
        case 'split':
          this.tone(480, 0.08, { type: 'square', gain: 0.03, to: 960, filter: 2500 });
          break;
        case 'waveIncoming':
          for (let i = 0; i < 3; i++) {
            this.tone(880, 0.16, { type: 'square', gain: 0.035, filter: 1800, delay: i * 0.36 });
            this.tone(659.25, 0.16, { type: 'square', gain: 0.035, filter: 1800, delay: i * 0.36 + 0.18 });
          }
          break;
        case 'waveStart':
          for (const f of [110, 164.81, 220]) this.tone(f, 1.1, { type: 'sawtooth', gain: 0.05, filter: 900, attack: 0.25 });
          break;
        case 'waveClear':
          this.arp([523.25, 659.25, 783.99, 1046.5], 0.08, 'triangle', 0.07, 0.5);
          break;
        case 'draft':
          for (const f of [392, 493.88, 587.33]) this.tone(f, 1.4, { gain: 0.035, attack: 0.3 });
          break;
        case 'pick':
          this.tone(987.77, 0.3, { gain: 0.07 });
          this.tone(1318.5, 0.5, { gain: 0.06, delay: 0.08 });
          break;
        case 'towerOnline':
        case 'towerUpgrade':
          this.arp([440, 554.37, 659.25, 880], 0.06, 'square', 0.03, 0.25);
          break;
        case 'victory':
          for (const f of [261.63, 329.63, 392, 523.25, 659.25]) this.tone(f, 2.6, { type: 'triangle', gain: 0.06, attack: 0.4 });
          break;
        case 'gameOver':
          this.arp([392, 349.23, 311.13, 233.08], 0.22, 'sawtooth', 0.05, 0.6);
          this.noiseHit(1.6, { type: 'lowpass', freq: 2000, to: 60, gain: 0.25 });
          break;
        default:
          break;
      }
    }
  }

  dispose() {
    for (const s of this.sources) {
      try {
        s.stop();
        s.disconnect();
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
    void this.ctx?.close();
    this.ctx = null;
  }
}
