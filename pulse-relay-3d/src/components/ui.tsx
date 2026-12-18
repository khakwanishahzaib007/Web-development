import type { ReactNode } from 'react';
import type { RelayKind, UpgradeId } from '../game/types';

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Meter({ value, color, segments = 0, className = '' }: { value: number; color: string; segments?: number; className?: string }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className={`relative h-2 w-full overflow-hidden bg-white/5 ${className}`}>
      <div className="absolute inset-y-0 left-0 transition-[width] duration-150" style={{ width: `${v * 100}%`, background: color, boxShadow: `0 0 12px ${color}` }} />
      {segments > 0 && (
        <div className="absolute inset-0 flex">
          {Array.from({ length: segments }, (_, i) => (
            <div key={i} className="h-full flex-1 border-r border-black/50 last:border-r-0" />
          ))}
        </div>
      )}
    </div>
  );
}

export function Stat({ label, value, accent }: { label: string; value: ReactNode; accent?: string }) {
  return (
    <div className="flex flex-col">
      <span className="label">{label}</span>
      <span className="display text-xl tabular-nums leading-tight" style={{ color: accent }}>
        {value}
      </span>
    </div>
  );
}

export const KIND_META: Record<RelayKind, { name: string; key: string; color: string; blurb: string }> = {
  deflector: { name: 'Deflector', key: '1', color: '#5cf2ff', blurb: 'Redirects the beam to its facing' },
  splitter: { name: 'Splitter', key: '2', color: '#ffb547', blurb: 'Forks the beam ±45° of facing' },
  arc: { name: 'Arc Node', key: '3', color: '#a58bff', blurb: 'Passes 80% and zaps nearby swarm' },
};

/** Minimal vector glyphs, drawn to echo each relay's in-world silhouette. */
export function RelayGlyph({ kind, size = 28 }: { kind: RelayKind; size?: number }) {
  const c = KIND_META[kind].color;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <circle cx="16" cy="16" r="13" stroke={c} strokeOpacity="0.35" />
      {kind === 'deflector' && (
        <>
          <path d="M3 16h11" stroke={c} strokeWidth="2" />
          <path d="M16 14v-11" stroke={c} strokeWidth="2" />
          <path d="M12 20l8-8" stroke="#fff" strokeWidth="2.5" />
        </>
      )}
      {kind === 'splitter' && (
        <>
          <path d="M3 16h10" stroke={c} strokeWidth="2" />
          <path d="M16 16l9-9M16 16l9 9" stroke={c} strokeWidth="2" />
          <path d="M13 12l4 4-4 4z" fill="#fff" />
        </>
      )}
      {kind === 'arc' && (
        <>
          <path d="M3 16h26" stroke={c} strokeWidth="2" strokeOpacity="0.8" />
          <path d="M16 16l-3-6 4 1-2-6M16 16l4 5-4-1 3 6" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
        </>
      )}
    </svg>
  );
}

export const RARITY_STYLE: Record<string, { color: string; label: string }> = {
  common: { color: '#5cf2ff', label: 'Common' },
  rare: { color: '#ffb547', label: 'Rare' },
  epic: { color: '#ff5fb0', label: 'Epic' },
};

export const UPGRADE_SHORT: Record<UpgradeId, string> = {
  chainArcs: 'CHN',
  capacitor: 'CAP',
  ricochet: 'RIC',
  haste: 'HST',
  beamFocus: 'FOC',
  hardenedCore: 'COR',
  salvage: 'SLV',
  pulseAmp: 'PLS',
  prismLattice: 'PRM',
  arcCapacity: 'ARC',
  optics: 'OPT',
  diagonalEmitters: 'OCT',
};

export function Pips({ level, max, color }: { level: number; max: number; color: string }) {
  return (
    <span className="inline-flex gap-[3px]">
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className="h-1.5 w-3" style={{ background: i < level ? color : 'rgba(255,255,255,0.12)' }} />
      ))}
    </span>
  );
}
