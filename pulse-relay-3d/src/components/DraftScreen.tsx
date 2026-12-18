import type { GameController, HudState } from '../game/controller';
import { UPGRADE_BY_ID } from '../game/upgrades';
import { Kbd, Pips, RARITY_STYLE } from './ui';

export function DraftScreen({ hud, controller }: { hud: HudState; controller: GameController }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-void/55 px-4 backdrop-blur-[2px]" role="dialog" aria-labelledby="draft-title">
      <div className="label text-good animate-rise">Sector {hud.sector} secured · relay lattice stable</div>
      <h2 id="draft-title" className="display mt-2 text-4xl font-bold text-white animate-rise sm:text-5xl">
        CHOOSE AN UPGRADE
      </h2>
      <p className="mt-2 text-xs uppercase tracking-[0.2em] text-slate-400 animate-rise">
        Next: sector {hud.sector + 1}
        {hud.sector + 1 === 4 && ' · tower T5 comes online'}
        {hud.sector + 1 === 7 && ' · tower T6 comes online'}
        {(hud.sector + 1) % 5 === 0 && ' · warden-class signature detected'}
      </p>
      <div className="mt-8 grid w-full max-w-4xl gap-4 sm:grid-cols-3">
        {hud.draft.map((id, i) => {
          const def = UPGRADE_BY_ID[id];
          const lvl = hud.levels[id] ?? 0;
          const r = RARITY_STYLE[def.rarity];
          return (
            <button
              key={id}
              onClick={() => controller.chooseCard(i)}
              className="panel notch brackets group flex min-h-[220px] flex-col p-5 text-left transition duration-200 hover:-translate-y-1 animate-rise"
              style={{ animationDelay: `${80 + i * 70}ms`, borderColor: `${r.color}55` }}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-[0.24em]" style={{ color: r.color }}>
                  {r.label} · {def.tag}
                </span>
                <Kbd>{i + 1}</Kbd>
              </div>
              <div className="display mt-4 text-2xl font-bold leading-tight text-white">{def.name}</div>
              <div className="mt-2">
                <Pips level={lvl + 1} max={def.maxLevel} color={r.color} />
              </div>
              <p className="mt-4 flex-1 text-[13px] leading-relaxed text-slate-300">{def.describe(lvl + 1)}</p>
              <div className="mt-4 text-[10px] uppercase tracking-[0.2em] text-slate-500 transition group-hover:text-white">
                {lvl > 0 ? `Level ${lvl} → ${lvl + 1}` : 'New system'} · install
              </div>
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0 transition group-hover:opacity-100" style={{ background: r.color, boxShadow: `0 0 18px ${r.color}` }} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
