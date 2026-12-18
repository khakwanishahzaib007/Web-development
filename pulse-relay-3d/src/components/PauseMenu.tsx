import type { GameController, HudState } from '../game/controller';
import { ControlsList, QualitySelector } from './TitleScreen';
import { Kbd } from './ui';

export function PauseMenu({ hud, controller }: { hud: HudState; controller: GameController }) {
  const s = hud.settings;
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-void/70 p-4 backdrop-blur-sm" role="dialog" aria-labelledby="pause-title">
      <div className="panel notch brackets grid w-full max-w-3xl gap-6 p-6 animate-rise md:grid-cols-[1fr_1fr]">
        <div className="flex flex-col gap-4">
          <div>
            <div className="label">Simulation halted · sector {hud.sector}</div>
            <h2 id="pause-title" className="display mt-1 text-4xl font-bold text-white">PAUSED</h2>
          </div>
          <div className="flex flex-col gap-2">
            <button className="btn btn-primary justify-between" onClick={() => controller.resume()} autoFocus>
              Resume <Kbd>P</Kbd>
            </button>
            <button className="btn justify-between" onClick={() => controller.restart()}>
              Restart run <Kbd>R</Kbd>
            </button>
            <button className="btn btn-ghost justify-between" onClick={() => controller.quitToTitle()}>
              Quit to title
            </button>
          </div>
          <div>
            <div className="label mb-2">Graphics quality</div>
            <QualitySelector hud={hud} controller={controller} />
          </div>
          <div>
            <div className="label mb-2">Audio</div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={s.volume}
                onChange={(e) => controller.setVolume(Number(e.target.value))}
                className="w-40 accent-[#5cf2ff]"
                aria-label="Master volume"
              />
              <label className="flex items-center gap-2 text-xs uppercase tracking-[0.16em] text-slate-300">
                <input type="checkbox" checked={s.muted} onChange={(e) => controller.setMuted(e.target.checked)} className="accent-[#ff4d73]" />
                Mute <Kbd>M</Kbd>
              </label>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs uppercase tracking-[0.16em] text-slate-300">
            <input type="checkbox" checked={s.showFps} onChange={(e) => controller.updateSettings({ showFps: e.target.checked })} className="accent-[#5cf2ff]" />
            Show frame rate <Kbd>`</Kbd>
          </label>
        </div>
        <div>
          <div className="label mb-3">Controls</div>
          <ControlsList />
        </div>
      </div>
    </div>
  );
}
