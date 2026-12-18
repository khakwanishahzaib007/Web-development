import type { GameController } from '../game/controller';

export function ContextLostOverlay({ controller }: { controller: GameController }) {
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-void/85 backdrop-blur-sm" role="alertdialog" aria-labelledby="ctx-title">
      <div className="panel notch brackets w-[min(92vw,440px)] p-6 animate-rise">
        <div className="label text-threat">Graphics context lost</div>
        <h2 id="ctx-title" className="display mt-2 text-3xl text-white animate-flicker">SIGNAL LOST</h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">
          The browser reset the GPU context (driver hiccup, tab memory pressure or a device switch). The simulation is paused and your
          run is intact. The renderer rebuilds automatically when the context returns.
        </p>
        <div className="mt-5 flex gap-3">
          <button className="btn btn-primary" onClick={() => controller.reinitialize()}>
            Reinitialize renderer
          </button>
        </div>
      </div>
    </div>
  );
}

export function WebglErrorOverlay({ message }: { message: string }) {
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-void" role="alert">
      <div className="panel notch brackets w-[min(92vw,480px)] p-6">
        <div className="label text-threat">WebGL unavailable</div>
        <h2 className="display mt-2 text-3xl text-white">NO RENDER LINK</h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">
          PULSE // RELAY 3D needs WebGL 2. Enable hardware acceleration in your browser settings, or try a different browser.
        </p>
        <pre className="mt-4 max-h-24 overflow-auto whitespace-pre-wrap bg-black/40 p-2 text-[11px] text-slate-400">{message}</pre>
      </div>
    </div>
  );
}
