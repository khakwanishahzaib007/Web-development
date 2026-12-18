import type { GameController, HudState } from '../game/controller';
import { QUALITY, QUALITY_TIERS } from '../game/quality';
import { Kbd, KIND_META, RelayGlyph } from './ui';

export function ControlsList() {
  const rows: Array<[string[], string]> = [
    [['Click'], 'Place relay · click relay to rotate 45°'],
    [['Drag'], 'Aim a relay while placing / re-orient'],
    [['RMB', 'X'], 'Recycle relay for scrap'],
    [['1', '2', '3'], 'Relay archetype'],
    [['F'], 'Rotate ghost orientation'],
    [['W', 'A', 'S', 'D'], 'Pan overdrive reticle'],
    [['Space'], 'Pulse burst at reticle (Shift+Click: at cursor)'],
    [['Click tower'], 'Overclock tower (scrap)'],
    [['Q', 'E', 'Wheel'], 'Orbit / zoom (or drag empty space)'],
    [['C'], 'Cycle camera preset'],
    [['P', 'Esc'], 'Pause'],
    [['R'], 'Instant restart'],
  ];
  return (
    <ul className="grid gap-1.5 text-[11px] text-slate-300">
      {rows.map(([keys, label]) => (
        <li key={label} className="flex items-center gap-3">
          <span className="flex w-28 shrink-0 flex-wrap gap-1">
            {keys.map((k) => (
              <Kbd key={k}>{k}</Kbd>
            ))}
          </span>
          <span>{label}</span>
        </li>
      ))}
    </ul>
  );
}

export function QualitySelector({ hud, controller }: { hud: HudState; controller: GameController }) {
  return (
    <div role="radiogroup" aria-label="Graphics quality" className="flex gap-1">
      {QUALITY_TIERS.map((t) => (
        <button
          key={t}
          role="radio"
          aria-checked={hud.quality === t}
          onClick={() => controller.setQuality(t)}
          className={`btn !px-2.5 !py-1.5 !tracking-[0.12em] ${hud.quality === t ? 'btn-primary' : 'btn-ghost'}`}
        >
          {QUALITY[t].label}
        </button>
      ))}
    </div>
  );
}

export function TitleScreen({ hud, controller }: { hud: HudState; controller: GameController }) {
  const b = hud.best;
  return (
    <div className="absolute inset-0 z-20 flex items-stretch">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-void via-void/70 to-transparent" />
      <div className="relative flex w-full max-w-[560px] flex-col justify-center gap-7 overflow-y-auto px-8 py-10 sm:px-12">
        <div className="animate-rise">
          <div className="label text-signal/80">Orbital defense · signal routing · roguelike</div>
          <h1 className="display mt-3 text-5xl font-bold leading-[0.95] text-white sm:text-6xl">
            PULSE <span className="text-signal">//</span>
            <br />
            RELAY <span className="text-relay">3D</span>
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-slate-300">
            The core is unstable and the swarm is inbound. Route its beams through relay pylons to charge your towers, carve the deck with
            live energy, and hold the ring for ten sectors.
          </p>
        </div>

        <ol className="grid gap-2 text-[12px] text-slate-300 animate-rise [animation-delay:60ms]">
          {(['deflector', 'splitter', 'arc'] as const).map((k, i) => (
            <li key={k} className="flex items-center gap-3">
              <RelayGlyph kind={k} size={26} />
              <span>
                <span style={{ color: KIND_META[k].color }}>{KIND_META[k].name}</span>: {KIND_META[k].blurb}
                {i === 0 && '. Bend core beams onto tower pads to charge them.'}
              </span>
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap items-center gap-3 animate-rise [animation-delay:120ms]">
          <button className="btn btn-primary !px-8 !py-3 !text-sm" onClick={() => controller.startRun()} autoFocus>
            Launch run <Kbd>Enter</Kbd>
          </button>
          <label className="flex cursor-pointer items-center gap-2 text-xs uppercase tracking-[0.18em] text-slate-300">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#ffb547]"
              checked={hud.settings.endless}
              onChange={(e) => controller.setEndless(e.target.checked)}
            />
            Endless mode
          </label>
        </div>

        <div className="grid gap-5 animate-rise [animation-delay:180ms] sm:grid-cols-2">
          <div className="panel notch brackets p-4">
            <div className="label mb-3">Best run</div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div><div className="label">Sector</div><div className="display text-2xl text-white">{b.bestSector}/10</div></div>
              <div><div className="label">Score</div><div className="display text-2xl text-signal">{b.bestScore.toLocaleString()}</div></div>
              <div><div className="label">Kills</div><div className="display text-lg text-white">{b.bestKills}</div></div>
              <div><div className="label">Endless</div><div className="display text-lg text-relay">{b.bestEndlessSector || '—'}</div></div>
            </div>
            <div className="mt-3 text-[10px] uppercase tracking-[0.2em] text-slate-500">
              {b.runs} runs · {b.victories} victories
            </div>
          </div>
          <div className="panel notch p-4">
            <div className="label mb-3">Graphics</div>
            <QualitySelector hud={hud} controller={controller} />
            <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
              Ultra: 2× DPR, 2K soft shadows, bloom + MSAA. Balanced: 1.5× DPR, lighter post. Low: 1× DPR, no post.
            </p>
          </div>
        </div>
      </div>
      <div className="relative ml-auto hidden max-w-[360px] flex-col justify-end px-8 pb-20 pt-8 lg:flex">
        <div className="panel notch p-4 animate-rise [animation-delay:240ms]">
          <div className="label mb-3">Controls</div>
          <ControlsList />
        </div>
      </div>
    </div>
  );
}
