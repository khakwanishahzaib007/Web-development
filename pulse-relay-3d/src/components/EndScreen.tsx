import type { GameController, HudState } from '../game/controller';
import { Kbd, Stat } from './ui';

function fmtTime(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

export function EndScreen({ hud, controller }: { hud: HudState; controller: GameController }) {
  const victory = hud.phase === 'VICTORY';
  const st = hud.stats;
  const best = hud.best;
  const newBest = st.score >= best.bestScore && st.score > 0;
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-void/70 p-4 backdrop-blur-sm" role="dialog" aria-labelledby="end-title">
      <div className="panel notch brackets w-full max-w-2xl p-7 animate-rise">
        <div className="label" style={{ color: victory ? '#7dffb0' : '#ff4d73' }}>
          {victory ? 'All ten sectors held' : `Core breach in sector ${hud.sector}`}
        </div>
        <h2 id="end-title" className="display mt-1 text-5xl font-bold text-white sm:text-6xl">
          {victory ? (
            <>
              ORBIT <span className="text-good">HELD</span>
            </>
          ) : (
            <>
              CORE <span className="text-threat">BREACH</span>
            </>
          )}
        </h2>
        {newBest && <div className="mt-2 inline-block border border-relay/60 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.24em] text-relay animate-flicker">New best score</div>}
        <div className="mt-6 grid grid-cols-2 gap-5 sm:grid-cols-4">
          <Stat label="Score" value={st.score.toLocaleString()} accent="#5cf2ff" />
          <Stat label="Sectors held" value={st.sectorReached} />
          <Stat label="Kills" value={st.kills} />
          <Stat label="Time" value={fmtTime(st.time)} />
          <Stat label="Relays built" value={st.relaysBuilt} />
          <Stat label="Pulses" value={st.pulsesFired} />
          <Stat label="Damage" value={Math.round(st.damageDealt).toLocaleString()} />
          <Stat label="Core dmg taken" value={st.coreDamageTaken} accent="#ff4d73" />
        </div>
        <div className="mt-6 border-t border-white/10 pt-4 text-[11px] uppercase tracking-[0.18em] text-slate-400">
          Best · sector {best.bestSector} · score {best.bestScore.toLocaleString()} · {best.bestKills} kills
          {best.bestEndlessSector > 0 && ` · endless ${best.bestEndlessSector}`}
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <button className="btn btn-primary" onClick={() => controller.restart()} autoFocus>
            Run it back <Kbd>R</Kbd>
          </button>
          {victory && (
            <button className="btn" style={{ borderColor: '#ffb547', color: '#ffb547' }} onClick={() => controller.enterEndless()}>
              Continue into endless
            </button>
          )}
          <button className="btn btn-ghost" onClick={() => controller.quitToTitle()}>
            Title
          </button>
        </div>
      </div>
    </div>
  );
}
