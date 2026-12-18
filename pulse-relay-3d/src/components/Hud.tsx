import type { GameController, HoverInfo, HudState } from '../game/controller';
import { RELAY_COST } from '../game/engine';
import type { RelayKind, UpgradeId } from '../game/types';
import { UPGRADE_BY_ID } from '../game/upgrades';
import { Kbd, KIND_META, Meter, Pips, RARITY_STYLE, RelayGlyph, UPGRADE_SHORT } from './ui';

const TONE: Record<string, string> = { info: '#5cf2ff', warn: '#ffb547', good: '#7dffb0', threat: '#ff4d73' };

function Tooltip({ hover, pointer, scrap }: { hover: HoverInfo; pointer: { x: number; y: number }; scrap: number }) {
  let title = '';
  let body: string[] = [];
  let color = '#5cf2ff';
  switch (hover.type) {
    case 'tower':
      title = `Tower T${hover.id + 1} · Mk ${hover.level + 1}`;
      color = '#ffb547';
      if (!hover.active) body = [`Offline: comes online in sector ${hover.unlockSector}`];
      else {
        body = [hover.power > 0 ? `Beam input ${hover.power.toFixed(1)} → charging` : 'No beam input: route a beam here'];
        body.push(Number.isFinite(hover.cost) ? `Click: overclock (${hover.cost} scrap)${hover.affordable ? '' : `, need ${hover.cost - scrap} more`}` : 'Max overclock');
      }
      break;
    case 'relay':
      title = `${KIND_META[hover.kind].name}`;
      color = KIND_META[hover.kind].color;
      body = [hover.power > 0 ? `Carrying ${hover.power.toFixed(1)} power` : 'Unpowered', hover.recycle ? `Click: recycle (+${hover.refund})` : 'Click: rotate · Drag: aim · RMB: recycle'];
      break;
    case 'place':
      title = `Place ${KIND_META[hover.kind].name} · ${hover.cost}`;
      color = hover.affordable ? KIND_META[hover.kind].color : '#ff4d73';
      body = [hover.affordable ? 'Click to build · drag to aim' : 'Insufficient scrap'];
      if (hover.poweredDelta > 0) body.push(`+${hover.poweredDelta} tower${hover.poweredDelta > 1 ? 's' : ''} powered`);
      else if (hover.poweredDelta < 0) body.push(`${hover.poweredDelta} tower powered (breaks a route)`);
      else if (hover.onBeam) body.push('On a live beam: F to rotate');
      break;
    case 'blocked':
      title = hover.reason;
      color = '#ff4d73';
      break;
  }
  const left = Math.min(pointer.x + 18, window.innerWidth - 250);
  const top = Math.min(pointer.y + 18, window.innerHeight - 90);
  return (
    <div className="panel pointer-events-none fixed z-30 w-[230px] px-3 py-2 text-[11px]" style={{ left, top, borderColor: `${color}55` }}>
      <div className="font-bold uppercase tracking-[0.14em]" style={{ color }}>
        {title}
      </div>
      {body.map((b) => (
        <div key={b} className="mt-0.5 text-slate-300">
          {b}
        </div>
      ))}
    </div>
  );
}

function RelayButton({ kind, hud, controller }: { kind: RelayKind; hud: HudState; controller: GameController }) {
  const meta = KIND_META[kind];
  const active = hud.selectedKind === kind && !hud.recycleMode;
  const affordable = hud.scrap >= RELAY_COST[kind];
  return (
    <button
      onClick={() => controller.selectKind(kind)}
      aria-pressed={active}
      aria-label={`${meta.name}, ${RELAY_COST[kind]} scrap, key ${meta.key}`}
      title={meta.name}
      className={`panel notch group flex w-[118px] items-center gap-1.5 px-2 py-2 text-left transition lg:w-[146px] lg:gap-2 lg:px-2.5 ${active ? '' : 'opacity-75 hover:opacity-100'}`}
      style={{ borderColor: active ? meta.color : undefined, boxShadow: active ? `0 0 22px -8px ${meta.color}` : undefined }}
    >
      <RelayGlyph kind={kind} size={30} />
      <span className="flex flex-col">
        <span className="hidden whitespace-nowrap text-[11px] font-bold uppercase tracking-[0.1em] lg:block" style={{ color: meta.color }}>
          {meta.name}
        </span>
        <span className={`whitespace-nowrap text-[11px] tabular-nums ${affordable ? 'text-slate-300' : 'text-threat'}`}>⌬ {RELAY_COST[kind]}</span>
      </span>
      <span className="ml-auto self-start">
        <Kbd>{meta.key}</Kbd>
      </span>
    </button>
  );
}

export function Hud({ hud, controller }: { hud: HudState; controller: GameController }) {
  const core = hud.coreHp / hud.coreMax;
  const coreColor = core > 0.5 ? '#5cf2ff' : core > 0.25 ? '#ffb547' : '#ff4d73';
  const waveProgress = hud.waveTotal ? 1 - hud.remaining / hud.waveTotal : 0;
  const pulseReady = hud.pulse >= 1;
  const upgrades = (Object.entries(hud.levels) as Array<[UpgradeId, number]>).filter(([, l]) => l > 0);
  const showBanner = hud.phase === 'PLAYING' && !hud.waveActive && hud.prep > 0;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 select-none">
      {/* Top-left: sector */}
      <div className="absolute left-3 top-3 w-[210px] sm:left-5 sm:top-5 md:w-[230px] xl:w-[260px]">
        <div className="panel notch brackets px-4 py-3">
          <div className="flex items-baseline justify-between">
            <span className="label">{hud.endless && hud.sector > hud.totalSectors ? 'Endless sector' : 'Sector'}</span>
            <span className="text-[10px] uppercase tracking-[0.2em]" style={{ color: hud.waveActive ? '#ff4d73' : '#ffb547' }}>
              {hud.waveActive ? '● Swarm live' : 'Prep'}
            </span>
          </div>
          <div className="display mt-1 text-3xl tabular-nums text-white">
            {String(hud.sector).padStart(2, '0')}
            <span className="text-base text-slate-500"> / {hud.endless ? '∞' : hud.totalSectors}</span>
          </div>
          <Meter value={waveProgress} color="#ff4d73" className="mt-2" />
          <div className="mt-1.5 flex justify-between gap-2 whitespace-nowrap text-[10px] uppercase tracking-[0.12em] text-slate-400">
            <span>{hud.remaining} hostiles</span>
            <span className={hud.poweredTowers < hud.activeTowers ? 'text-relay' : 'text-good'}>
              Towers {hud.poweredTowers}/{hud.activeTowers} live
            </span>
          </div>
        </div>
      </div>

      {/* Top-center: core integrity + boss */}
      <div className="absolute left-1/2 top-3 w-[min(32vw,440px)] -translate-x-1/2 sm:top-5 lg:w-[min(34vw,440px)] xl:w-[min(40vw,440px)]">
        <div className="panel notch px-4 py-2.5">
          <div className="flex items-baseline justify-between">
            <span className="label">Core integrity</span>
            <span className="display text-lg tabular-nums" style={{ color: coreColor }}>
              {Math.ceil(hud.coreHp)}
              <span className="text-xs text-slate-500"> / {hud.coreMax}</span>
            </span>
          </div>
          <Meter value={core} color={coreColor} segments={10} className="mt-1 !h-2.5" />
          {hud.bossHp !== null && (
            <div className="mt-2">
              <div className="flex justify-between text-[10px] uppercase tracking-[0.2em] text-[#ff5fb0]">
                <span>Warden-class signature</span>
                <span>{Math.round(hud.bossHp * 100)}%</span>
              </div>
              <Meter value={hud.bossHp} color="#ff5fb0" className="mt-1" />
            </div>
          )}
        </div>
        <div className="mt-2 flex flex-col items-center gap-1.5" aria-live="polite">
          {hud.toasts.map((t) => (
            <div key={t.id} className="panel animate-rise px-3 py-1 text-[11px] uppercase tracking-[0.14em]" style={{ color: TONE[t.tone], borderColor: `${TONE[t.tone]}44` }}>
              {t.text}
            </div>
          ))}
        </div>
      </div>

      {/* Top-right: economy. Below lg the panel and chip row keep their own widths (and the camera chip
          drops its preset name) so neither reaches the centred core panel. */}
      <div className="absolute right-3 top-3 flex flex-col items-end sm:right-5 sm:top-5 lg:items-stretch">
        <div className="panel notch flex gap-4 px-4 py-3 xl:gap-5">
          <div>
            <div className="label">Scrap</div>
            <div className="display text-2xl tabular-nums text-relay">⌬ {hud.scrap}</div>
          </div>
          <div>
            <div className="label">Score</div>
            <div className="display text-2xl tabular-nums text-white">{hud.score.toLocaleString()}</div>
          </div>
          <div className="hidden xl:block">
            <div className="label">Kills</div>
            <div className="display text-2xl tabular-nums text-slate-300">{hud.kills}</div>
          </div>
        </div>
        <div className="pointer-events-auto mt-2 flex justify-end gap-2">
          <button className="btn btn-ghost !px-2 !py-1 !text-[10px]" onClick={() => controller.cycleCamera()} title="Cycle camera (C)">
            ◎ <span className="hidden lg:inline">{hud.cameraPreset}</span> <Kbd>C</Kbd>
          </button>
          <button className="btn btn-ghost !px-2 !py-1 !text-[10px]" onClick={() => controller.pause()} title="Pause (P / Esc)">
            ❚❚ <Kbd>P</Kbd>
          </button>
        </div>
      </div>

      {/* Prep banner */}
      {showBanner && (
        <div className="absolute left-1/2 top-[15%] -translate-x-1/2 text-center [text-shadow:0_2px_18px_rgba(0,0,0,0.9)]">
          <div className="label text-threat">Spawn lanes telegraphed</div>
          <div className="display mt-1 whitespace-nowrap text-3xl font-bold text-white sm:text-4xl">
            SECTOR {hud.sector} <span className="text-threat">INCOMING</span>
          </div>
          <div className="display mt-1 text-2xl tabular-nums text-relay">T−{hud.prep.toFixed(1)}s</div>
          {hud.sector === 1 && (
            <div className="mx-auto mt-3 max-w-sm text-[12px] leading-relaxed text-slate-300">
              Place Deflectors on the core's beams and aim them at the amber tower pads. Ghost beams preview the route before you commit.
            </div>
          )}
        </div>
      )}

      {/* Bottom-left: upgrades. Below 1320px the centred build bar could reach this corner, so the
          panel sits above the bar's row instead. */}
      <div className="absolute bottom-[84px] left-5 hidden max-w-[300px] md:block min-[1320px]:bottom-5">
        {upgrades.length > 0 && (
          <div className="panel notch px-3 py-2">
            <div className="label mb-1.5">Installed</div>
            <div className="flex flex-wrap gap-1.5">
              {upgrades.map(([id, l]) => {
                const def = UPGRADE_BY_ID[id];
                const c = RARITY_STYLE[def.rarity].color;
                return (
                  <span key={id} title={`${def.name} (${l}/${def.maxLevel})`} className="flex items-center gap-1.5 border px-1.5 py-0.5 text-[10px] font-bold tracking-[0.1em]" style={{ borderColor: `${c}55`, color: c }}>
                    {UPGRADE_SHORT[id]}
                    <Pips level={l} max={def.maxLevel} color={c} />
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom-center: build bar + pulse. Below 1100px it centres in the space left of the bottom-right
          corner, which hosts may claim for a badge (Netlify's is a 201×64 frame that also takes clicks). */}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center pl-3 pr-[224px] sm:bottom-5 min-[1100px]:px-0">
        <div className="pointer-events-auto flex items-end gap-1.5 lg:gap-2">
          {(['deflector', 'splitter', 'arc'] as RelayKind[]).map((k) => (
            <RelayButton key={k} kind={k} hud={hud} controller={controller} />
          ))}
          <button
            onClick={() => controller.toggleRecycle()}
            aria-pressed={hud.recycleMode}
            className={`panel notch flex h-[52px] w-[56px] flex-col items-center justify-center lg:w-[64px] text-[10px] uppercase tracking-[0.14em] ${hud.recycleMode ? 'text-threat' : 'text-slate-400 hover:text-slate-200'}`}
            style={{ borderColor: hud.recycleMode ? '#ff4d73' : undefined }}
            title="Recycle mode (X)"
          >
            <span className="text-base leading-none">♻</span>
            <span className="mt-1 flex items-center gap-1">
              <Kbd>X</Kbd>
            </span>
          </button>
          <button
            onClick={() => controller.firePulse()}
            className="panel notch relative flex h-[52px] w-[112px] flex-col justify-center px-3 text-left lg:w-[120px]"
            style={{ borderColor: pulseReady ? '#5cf2ff' : undefined, boxShadow: pulseReady ? '0 0 26px -6px #5cf2ff' : undefined }}
            title="Pulse burst at reticle (Space)"
          >
            <span className="flex items-center justify-between">
              <span className={`text-[11px] font-bold uppercase tracking-[0.14em] ${pulseReady ? 'text-signal animate-flicker' : 'text-slate-400'}`}>Pulse</span>
              <Kbd>Space</Kbd>
            </span>
            <Meter value={hud.pulse} color={pulseReady ? '#5cf2ff' : '#3b6f86'} className="mt-1.5" />
          </button>
        </div>
      </div>

      {/* Bottom-right: hint, lifted clear of the corner a host badge may occupy. */}
      <div className="absolute bottom-[88px] right-5 hidden flex-col items-end gap-1 whitespace-nowrap text-[10px] uppercase tracking-[0.14em] text-slate-500 min-[1400px]:flex">
        <span className="flex items-center gap-1"><Kbd>WASD</Kbd> reticle <Kbd>Q</Kbd><Kbd>E</Kbd> orbit <Kbd>F</Kbd> rotate</span>
        <span>RMB recycle · click tower to overclock</span>
      </div>

      {hud.hover && hud.pointer && hud.phase === 'PLAYING' && <Tooltip hover={hud.hover} pointer={hud.pointer} scrap={hud.scrap} />}
    </div>
  );
}
