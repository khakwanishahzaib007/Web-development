/**
 * Glue between the headless engine, the Three.js renderer, procedural audio, input and the React
 * HUD. Owns the rAF loop, pointer/keyboard handling, persistence and platform lifecycle
 * (resize/DPR, tab visibility auto-pause, WebGL context loss).
 */
import { AudioEngine } from './audio';
import { towerUpgradeCost } from './combat';
import { MAX_RELAYS } from './config';
import { GameEngine, RELAY_COST, type HudSnapshot } from './engine';
import { dirFromVector, isCoreCell, isDeckCell, rotateDir, worldToCell } from './grid';
import { defaultTier, type QualityTier } from './quality';
import { GameRenderer, type UiState } from './renderer';
import type { RouteResult } from './routing';
import { EMPTY_BEST, loadBest, loadSettings, recordRun, saveSettings, type Settings } from './storage';
import type { BestStats, Cell, Dir, GameEvent, RelayKind } from './types';
import { UPGRADE_BY_ID } from './upgrades';

export type HoverInfo =
  | { type: 'tower'; id: number; active: boolean; level: number; cost: number; power: number; unlockSector: number; affordable: boolean }
  | { type: 'relay'; kind: RelayKind; power: number; refund: number; recycle: boolean }
  | { type: 'place'; kind: RelayKind; cost: number; affordable: boolean; poweredDelta: number; onBeam: boolean }
  | { type: 'blocked'; reason: string };

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'warn' | 'good' | 'threat';
  born: number;
}

export interface HudState extends HudSnapshot {
  cameraPreset: string;
  selectedKind: RelayKind;
  recycleMode: boolean;
  toasts: Toast[];
  hover: HoverInfo | null;
  pointer: { x: number; y: number } | null;
  fps: number;
  best: BestStats;
  settings: Settings;
  quality: QualityTier;
  contextLost: boolean;
  webglError: string | null;
  canvasNonce: number;
  lastVictory: boolean;
}

type Drag =
  | { type: 'place'; cell: Cell; moved: boolean }
  | { type: 'rotate'; cell: Cell; moved: boolean }
  | { type: 'orbit'; x: number; y: number };

const KIND_BY_KEY: Record<string, RelayKind> = { '1': 'deflector', '2': 'splitter', '3': 'arc' };

export class GameController {
  readonly engine = new GameEngine();
  readonly audio = new AudioEngine();
  renderer: GameRenderer | null = null;
  settings: Settings = loadSettings();
  best: BestStats = EMPTY_BEST;
  quality: QualityTier;

  private listeners = new Set<(s: HudState) => void>();
  private raf = 0;
  private last = 0;
  private hudTimer = 0;
  private fps = 60;
  private keys = new Set<string>();
  private toasts: Toast[] = [];
  private toastId = 1;
  private selectedKind: RelayKind = 'deflector';
  private recycleMode = false;
  private lastDir: Dir = 0;
  private dirOverride: { key: string; dir: Dir } | null = null;
  private drag: Drag | null = null;
  private pointer: { x: number; y: number } | null = null;
  private pointerWorld: { x: number; z: number } | null = null;
  private hover: HoverInfo | null = null;
  private previewCache: { key: string; route: RouteResult; base: RouteResult } | null = null;
  private suggestCache = new Map<string, Dir | null>();
  private suggestRoute: RouteResult | null = null;
  private contextLost = false;
  private webglError: string | null = null;
  private canvasNonce = 0;
  private recordState: 'none' | 'victory' | 'over' = 'none';
  private lastVictory = false;
  readonly ui: UiState = {
    hoverCell: null,
    mode: 'none',
    ghostKind: 'deflector',
    ghostDir: 0,
    ghostValid: false,
    preview: null,
    hoverTowerId: -1,
    dragging: false,
  };

  constructor() {
    this.best = loadBest();
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    this.quality =
      this.settings.quality ??
      defaultTier({
        cores: nav?.hardwareConcurrency,
        memory: (nav as unknown as { deviceMemory?: number } | undefined)?.deviceMemory,
        mobile: typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches,
      });
    this.engine.setEndless(this.settings.endless);
    this.audio.setVolume(this.settings.volume);
    this.audio.setMuted(this.settings.muted);
  }

  // ───────────────────────────── subscription ─────────────────────────────

  subscribe(fn: (s: HudState) => void): () => void {
    this.listeners.add(fn);
    fn(this.hudState());
    return () => this.listeners.delete(fn);
  }

  private emit() {
    const s = this.hudState();
    for (const l of this.listeners) l(s);
  }

  hudState(): HudState {
    return {
      ...this.engine.snapshot(),
      cameraPreset: this.renderer?.rig.preset.name ?? 'Tactical Orbit',
      selectedKind: this.selectedKind,
      recycleMode: this.recycleMode,
      toasts: [...this.toasts],
      hover: this.hover,
      pointer: this.pointer,
      fps: Math.round(this.fps),
      best: this.best,
      settings: { ...this.settings },
      quality: this.quality,
      contextLost: this.contextLost,
      webglError: this.webglError,
      canvasNonce: this.canvasNonce,
      lastVictory: this.lastVictory,
    };
  }

  private toast(text: string, tone: Toast['tone'] = 'info') {
    this.toasts = [...this.toasts.filter((t) => t.text !== text), { id: this.toastId++, text, tone, born: performance.now() }].slice(-4);
  }

  // ───────────────────────────── canvas lifecycle ─────────────────────────────

  attachCanvas(canvas: HTMLCanvasElement, container: HTMLElement): () => void {
    let renderer: GameRenderer;
    try {
      renderer = new GameRenderer(canvas, this.quality);
    } catch (err) {
      this.webglError = err instanceof Error ? err.message : String(err);
      this.emit();
      return () => {};
    }
    this.webglError = null;
    this.contextLost = false;
    this.renderer = renderer;
    renderer.onContextLost = () => {
      this.contextLost = true;
      this.engine.pause();
      this.emit();
    };
    renderer.onContextRestored = () => {
      // Rebuild every GPU resource from scratch on a fresh canvas; sim state is untouched.
      this.contextLost = false;
      this.canvasNonce++;
      this.emit();
    };

    const resize = () => {
      const r = container.getBoundingClientRect();
      renderer.resize(r.width, r.height, window.devicePixelRatio || 1);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    // DPR changes (moving between monitors, browser zoom) don't trigger ResizeObserver.
    let mq: MediaQueryList | null = null;
    const watchDpr = () => {
      mq?.removeEventListener('change', onDpr);
      mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      mq.addEventListener('change', onDpr);
    };
    const onDpr = () => {
      resize();
      watchDpr();
    };
    watchDpr();

    const opts: AddEventListenerOptions = { passive: false };
    canvas.addEventListener('pointerdown', this.onPointerDown, opts);
    canvas.addEventListener('pointermove', this.onPointerMove, opts);
    canvas.addEventListener('pointerup', this.onPointerUp, opts);
    canvas.addEventListener('pointercancel', this.onPointerCancel, opts);
    canvas.addEventListener('pointerleave', this.onPointerLeave, opts);
    canvas.addEventListener('wheel', this.onWheel, opts);
    canvas.addEventListener('contextmenu', this.onContextMenu, opts);
    this.emit();

    return () => {
      ro.disconnect();
      mq?.removeEventListener('change', onDpr);
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointerMove);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerCancel);
      canvas.removeEventListener('pointerleave', this.onPointerLeave);
      canvas.removeEventListener('wheel', this.onWheel);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
      if (this.renderer === renderer) this.renderer = null;
      renderer.dispose();
    };
  }

  /** Force a full renderer rebuild (manual recovery from context loss). */
  reinitialize() {
    this.contextLost = false;
    this.canvasNonce++;
    this.emit();
  }

  installGlobalListeners(): () => void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibility);
    return () => {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.onBlur);
      document.removeEventListener('visibilitychange', this.onVisibility);
    };
  }

  start() {
    if (this.raf) return;
    this.last = performance.now();
    const frame = (now: number) => {
      this.raf = requestAnimationFrame(frame);
      const dt = Math.min(Math.max((now - this.last) / 1000, 0), 0.1);
      this.last = now;
      this.tick(dt, now);
    };
    this.raf = requestAnimationFrame(frame);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  dispose() {
    this.stop();
    this.audio.dispose();
    this.listeners.clear();
  }

  // ───────────────────────────── frame ─────────────────────────────

  private tick(dt: number, now: number) {
    this.applyHeldKeys(dt);
    const frame = this.engine.update(dt);
    let urgent = false;
    for (const ev of frame.events) urgent = this.onGameEvent(ev) || urgent;
    this.audio.handle(frame.events);
    this.persistOutcome();
    this.refreshHover();
    if (this.renderer && !this.contextLost) this.renderer.render(this.engine, frame.alpha, frame.events, dt, this.ui);
    const e = this.engine;
    const beamPower = e.route.segments.reduce((s, seg) => s + seg.power, 0);
    const threat = e.enemies.length ? Math.min(1, 0.3 + e.enemies.length / 40) : e.waveActive ? 0.3 : 0;
    this.audio.update({ beamPower, threat, phase: e.phase });
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;
    const before = this.toasts.length;
    this.toasts = this.toasts.filter((t) => now - t.born < 2400);
    if (this.toasts.length !== before) urgent = true;
    this.hudTimer += dt;
    if (urgent || this.hudTimer > 0.1) {
      this.hudTimer = 0;
      this.emit();
    }
  }

  private onGameEvent(ev: GameEvent): boolean {
    switch (ev.type) {
      case 'phase':
        return true;
      case 'denied':
        this.toast(ev.reason, 'warn');
        return true;
      case 'pulseDenied':
        this.toast('Pulse burst still charging', 'warn');
        return true;
      case 'towerOnline':
        this.toast(`Tower T${ev.towerId + 1} online: route a beam to it`, 'good');
        return true;
      case 'towerUpgrade':
        this.toast(`Tower T${ev.towerId + 1} overclocked to Mk ${ev.level + 1}`, 'good');
        return true;
      case 'waveClear':
        this.toast(`Sector ${ev.sector} secured · +${ev.bonus} scrap`, 'good');
        return true;
      case 'pick':
        this.toast(`${UPGRADE_BY_ID[ev.id].name} installed`, 'good');
        return true;
      case 'coreHit':
        return true;
      case 'victory':
      case 'gameOver':
        return true;
      default:
        return false;
    }
  }

  /** Record best stats from the phase itself (not just events) so no end state is ever missed. */
  private persistOutcome() {
    const phase = this.engine.phase;
    if (phase === 'VICTORY' && this.recordState === 'none') {
      this.lastVictory = true;
      this.best = recordRun(this.engine.stats, true, true);
      this.recordState = 'victory';
    } else if (phase === 'GAME_OVER' && this.recordState !== 'over') {
      this.lastVictory = false;
      this.best = recordRun(this.engine.stats, false, this.recordState === 'none');
      this.recordState = 'over';
    }
  }

  // ───────────────────────────── hover / placement preview ─────────────────────────────

  private refreshHover() {
    const e = this.engine;
    const ui = this.ui;
    ui.dragging = !!this.drag && this.drag.type !== 'orbit';
    if (e.phase !== 'PLAYING' || !this.pointerWorld) {
      ui.hoverCell = null;
      ui.mode = 'none';
      ui.preview = null;
      ui.hoverTowerId = -1;
      this.hover = null;
      return;
    }
    const activeDrag = this.drag && this.drag.type !== 'orbit' ? this.drag : null;
    const cell = activeDrag ? activeDrag.cell : worldToCell(this.pointerWorld.x, this.pointerWorld.z);
    ui.hoverCell = cell;
    ui.hoverTowerId = -1;
    ui.preview = null;
    if (this.suggestRoute !== e.route) {
      this.suggestRoute = e.route;
      this.suggestCache.clear();
    }
    const tower = e.towerAt(cell.cx, cell.cz);
    if (tower) {
      ui.mode = 'tower';
      ui.hoverTowerId = tower.id;
      const cost = towerUpgradeCost(tower.level);
      this.hover = {
        type: 'tower', id: tower.id, active: tower.active, level: tower.level, cost, power: tower.power,
        unlockSector: tower.unlockSector, affordable: e.scrap >= cost,
      };
      return;
    }
    const relay = e.relayAt(cell.cx, cell.cz);
    const key = `${cell.cx},${cell.cz}`;
    if (relay) {
      ui.mode = this.recycleMode ? 'recycle' : 'rotate';
      ui.ghostKind = relay.kind;
      const dragging = activeDrag?.type === 'rotate' && activeDrag.moved;
      ui.ghostDir = dragging && this.dirOverride?.key === key ? this.dirOverride.dir : relay.dir;
      ui.ghostValid = true;
      if (dragging) ui.preview = this.preview(cell, relay.kind, ui.ghostDir);
      this.hover = { type: 'relay', kind: relay.kind, power: relay.power, refund: Math.round(relay.cost * e.mods.refundRatio), recycle: this.recycleMode };
      return;
    }
    if (e.canPlace(cell.cx, cell.cz)) {
      if (this.recycleMode) {
        ui.mode = 'none';
        this.hover = null;
        return;
      }
      ui.mode = 'place';
      ui.ghostKind = this.selectedKind;
      const cost = RELAY_COST[this.selectedKind];
      ui.ghostValid = e.scrap >= cost && e.relays.length < MAX_RELAYS;
      const onBeam = e.isCellOnBeam(cell.cx, cell.cz);
      if (this.dirOverride?.key === key) ui.ghostDir = this.dirOverride.dir;
      else {
        const sk = `${key},${this.selectedKind}`;
        if (!this.suggestCache.has(sk)) this.suggestCache.set(sk, onBeam ? e.suggestOrientation(cell.cx, cell.cz, this.selectedKind) : null);
        ui.ghostDir = this.suggestCache.get(sk) ?? this.lastDir;
      }
      ui.preview = this.preview(cell, this.selectedKind, ui.ghostDir);
      this.hover = { type: 'place', kind: this.selectedKind, cost, affordable: ui.ghostValid, poweredDelta: ui.preview.poweredTowers - e.route.poweredTowers, onBeam };
      return;
    }
    if (isDeckCell(cell.cx, cell.cz)) {
      ui.mode = 'blocked';
      this.hover = { type: 'blocked', reason: isCoreCell(cell.cx, cell.cz) ? 'Core exclusion zone' : 'Cell occupied' };
      return;
    }
    ui.mode = 'none';
    ui.hoverCell = null;
    this.hover = null;
  }

  private preview(cell: Cell, kind: RelayKind, dir: Dir): RouteResult {
    const key = `${cell.cx},${cell.cz},${kind},${dir}`;
    if (this.previewCache && this.previewCache.key === key && this.previewCache.base === this.engine.route) return this.previewCache.route;
    const route = this.engine.previewRoute(cell.cx, cell.cz, kind, dir);
    this.previewCache = { key, route, base: this.engine.route };
    return route;
  }

  // ───────────────────────────── pointer ─────────────────────────────

  private updatePointer(ev: PointerEvent) {
    this.pointer = { x: ev.clientX, y: ev.clientY };
    this.pointerWorld = this.renderer?.pickDeck(ev.clientX, ev.clientY) ?? null;
  }

  private onPointerDown = (ev: PointerEvent) => {
    this.audio.init();
    this.updatePointer(ev);
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    const e = this.engine;
    if (ev.button === 1 || (ev.button === 0 && ev.altKey)) {
      ev.preventDefault();
      this.drag = { type: 'orbit', x: ev.clientX, y: ev.clientY };
      return;
    }
    if (ev.button === 2) {
      ev.preventDefault();
      if (e.phase === 'PLAYING' && this.pointerWorld) {
        const c = worldToCell(this.pointerWorld.x, this.pointerWorld.z);
        if (e.relayAt(c.cx, c.cz)) e.recycleRelay(c.cx, c.cz);
        else this.drag = { type: 'orbit', x: ev.clientX, y: ev.clientY };
      } else this.drag = { type: 'orbit', x: ev.clientX, y: ev.clientY };
      return;
    }
    if (ev.button !== 0) return;
    if (e.phase !== 'PLAYING') {
      this.drag = { type: 'orbit', x: ev.clientX, y: ev.clientY };
      return;
    }
    if (ev.shiftKey && this.pointerWorld) {
      e.firePulse(this.pointerWorld);
      return;
    }
    this.refreshHover();
    const cell = this.ui.hoverCell;
    switch (this.ui.mode) {
      case 'tower':
        e.upgradeTower(this.ui.hoverTowerId);
        break;
      case 'recycle':
        if (cell) e.recycleRelay(cell.cx, cell.cz);
        break;
      case 'rotate':
        if (cell) this.drag = { type: 'rotate', cell, moved: false };
        break;
      case 'place':
        if (cell) {
          if (!this.ui.ghostValid) {
            e.placeRelay(cell.cx, cell.cz, this.selectedKind, this.ui.ghostDir); // emits the denial reason
          } else {
            this.drag = { type: 'place', cell, moved: false };
            this.dirOverride = { key: `${cell.cx},${cell.cz}`, dir: this.ui.ghostDir };
          }
        }
        break;
      case 'blocked':
        if (this.hover?.type === 'blocked') this.toast(this.hover.reason, 'warn');
        break;
      default:
        this.drag = { type: 'orbit', x: ev.clientX, y: ev.clientY };
    }
  };

  private onPointerMove = (ev: PointerEvent) => {
    const prev = this.pointer;
    this.updatePointer(ev);
    const d = this.drag;
    if (!d) return;
    if (d.type === 'orbit') {
      this.renderer?.rig.orbit((ev.clientX - d.x) * 0.006, (ev.clientY - d.y) * 0.004);
      d.x = ev.clientX;
      d.y = ev.clientY;
      return;
    }
    if (!this.pointerWorld || !prev) return;
    const cx = d.cell.cx * 2, cz = d.cell.cz * 2;
    const dx = this.pointerWorld.x - cx, dz = this.pointerWorld.z - cz;
    if (Math.hypot(dx, dz) > 0.75) {
      d.moved = true;
      const dir = dirFromVector(dx, dz);
      const key = `${d.cell.cx},${d.cell.cz}`;
      if (this.dirOverride?.key !== key || this.dirOverride.dir !== dir) this.dirOverride = { key, dir };
    }
  };

  private onPointerUp = (ev: PointerEvent) => {
    this.updatePointer(ev);
    const d = this.drag;
    this.drag = null;
    if (!d || d.type === 'orbit') return;
    const e = this.engine;
    const key = `${d.cell.cx},${d.cell.cz}`;
    if (d.type === 'place') {
      const dir = this.dirOverride?.key === key ? this.dirOverride.dir : this.ui.ghostDir;
      const res = e.placeRelay(d.cell.cx, d.cell.cz, this.selectedKind, dir);
      if (res.ok) this.lastDir = dir;
    } else if (d.type === 'rotate') {
      if (d.moved && this.dirOverride?.key === key) e.rotateRelay(d.cell.cx, d.cell.cz, this.dirOverride.dir);
      else e.rotateRelay(d.cell.cx, d.cell.cz);
    }
    this.dirOverride = null;
  };

  private onPointerCancel = () => {
    this.drag = null;
    this.dirOverride = null;
  };

  private onPointerLeave = () => {
    if (this.drag) return;
    this.pointer = null;
    this.pointerWorld = null;
  };

  private onWheel = (ev: WheelEvent) => {
    ev.preventDefault();
    this.renderer?.rig.zoomBy(Math.exp(ev.deltaY * 0.001));
  };

  private onContextMenu = (ev: Event) => ev.preventDefault();

  // ───────────────────────────── keyboard ─────────────────────────────

  private onKeyDown = (ev: KeyboardEvent) => {
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    const e = this.engine;
    if (['w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'q', 'e'].includes(k)) {
      this.keys.add(k);
      if (k.startsWith('Arrow')) ev.preventDefault();
      return;
    }
    if (ev.repeat) return;
    this.audio.init();
    switch (k) {
      case ' ':
        ev.preventDefault();
        if (e.phase === 'PLAYING') e.firePulse();
        break;
      case '1':
      case '2':
      case '3':
        if (e.phase === 'DRAFT') e.chooseCard(Number(k) - 1);
        else this.selectKind(KIND_BY_KEY[k]);
        break;
      case 'c':
        if (this.renderer) this.toast(`Camera: ${this.renderer.cycleCamera().name}`);
        break;
      case 'p':
      case 'Escape':
        e.togglePause();
        break;
      case 'r':
        if (e.phase !== 'TITLE') this.restart();
        break;
      case 'f':
        this.rotateGhost();
        break;
      case 'x':
        this.toggleRecycle();
        break;
      case 'm':
        this.setMuted(!this.settings.muted);
        break;
      case 'Enter':
        if (e.phase === 'TITLE') this.startRun();
        else if (e.phase === 'GAME_OVER' || e.phase === 'VICTORY') this.restart();
        break;
      case '`':
        this.updateSettings({ showFps: !this.settings.showFps });
        break;
      default:
        return;
    }
    this.emit();
  };

  private onKeyUp = (ev: KeyboardEvent) => {
    const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    this.keys.delete(k);
  };

  private onBlur = () => {
    this.keys.clear();
    this.engine.setReticleInput(0, 0);
  };

  private onVisibility = () => {
    if (document.hidden) {
      this.engine.pause();
      this.audio.suspend();
      this.keys.clear();
      this.engine.setReticleInput(0, 0);
      this.emit();
    } else {
      this.audio.resume();
      this.last = performance.now();
    }
  };

  private applyHeldKeys(dt: number) {
    const k = this.keys;
    const ix = (k.has('d') || k.has('ArrowRight') ? 1 : 0) - (k.has('a') || k.has('ArrowLeft') ? 1 : 0);
    const iy = (k.has('w') || k.has('ArrowUp') ? 1 : 0) - (k.has('s') || k.has('ArrowDown') ? 1 : 0);
    // Camera-relative: W pushes the reticle "into" the screen.
    const yaw = this.renderer?.rig.yaw ?? Math.PI / 4;
    const fx = -Math.cos(yaw), fz = -Math.sin(yaw);
    const rx = -fz, rz = fx;
    this.engine.setReticleInput(rx * ix + fx * iy, rz * ix + fz * iy);
    const orbit = (k.has('e') ? 1 : 0) - (k.has('q') ? 1 : 0);
    if (orbit && this.renderer) this.renderer.rig.orbit(orbit * dt * 1.6, 0);
  }

  // ───────────────────────────── public actions (HUD) ─────────────────────────────

  startRun() {
    this.audio.init();
    this.recordState = 'none';
    this.lastVictory = false;
    this.engine.startRun({ endless: this.settings.endless });
    this.emit();
  }

  restart() {
    this.audio.init();
    this.recordState = 'none';
    this.lastVictory = false;
    this.engine.startRun({ endless: this.settings.endless });
    this.emit();
  }

  quitToTitle() {
    this.persistOutcome();
    this.recordState = 'none';
    this.engine.quitToTitle();
    this.engine.setEndless(this.settings.endless);
    this.emit();
  }

  resume() {
    this.engine.resume();
    this.emit();
  }

  pause() {
    this.engine.pause();
    this.emit();
  }

  chooseCard(i: number) {
    this.audio.init();
    this.engine.chooseCard(i);
    this.emit();
  }

  enterEndless() {
    this.engine.enterEndless();
    this.emit();
  }

  firePulse() {
    this.engine.firePulse();
  }

  selectKind(kind: RelayKind) {
    this.selectedKind = kind;
    this.recycleMode = false;
    this.emit();
  }

  toggleRecycle() {
    this.recycleMode = !this.recycleMode;
    this.toast(this.recycleMode ? 'Recycle mode: click relays to salvage' : 'Build mode', this.recycleMode ? 'warn' : 'info');
    this.emit();
  }

  rotateGhost() {
    const c = this.ui.hoverCell;
    if (!c) {
      this.lastDir = rotateDir(this.lastDir, 1);
      return;
    }
    const key = `${c.cx},${c.cz}`;
    const relay = this.engine.relayAt(c.cx, c.cz);
    if (relay && !this.recycleMode) {
      this.engine.rotateRelay(c.cx, c.cz);
      return;
    }
    const next = rotateDir(this.ui.ghostDir, 1);
    this.dirOverride = { key, dir: next };
    this.lastDir = next;
  }

  cycleCamera() {
    if (this.renderer) this.toast(`Camera: ${this.renderer.cycleCamera().name}`);
    this.emit();
  }

  setQuality(q: QualityTier) {
    if (q === this.quality) return;
    this.quality = q;
    this.updateSettings({ quality: q });
    this.canvasNonce++;
    this.emit();
  }

  setEndless(on: boolean) {
    this.updateSettings({ endless: on });
    this.engine.setEndless(on);
    this.emit();
  }

  setVolume(v: number) {
    this.audio.setVolume(v);
    this.updateSettings({ volume: v });
  }

  setMuted(m: boolean) {
    this.audio.setMuted(m);
    this.updateSettings({ muted: m });
  }

  updateSettings(patch: Partial<Settings>) {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    this.emit();
  }
}
