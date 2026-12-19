import React from 'react';
import { ColType } from '../data';
import { MONO, SANS, useUI } from '../theme';
import { I, Icon } from './Icon';

/* Video versions of the app's UI primitives (App.tsx, section 7). Every size is the app's
   pixel value times `u`, so the same component works in a close-up (u = 1.3–1.5) and in the
   full-page browser shot (u = 1). */

export const Card: React.FC<{ children: React.ReactNode; style?: React.CSSProperties; float?: boolean }> = ({
  children,
  style,
  float = true,
}) => {
  const { t, u } = useUI();
  return (
    <div
      style={{
        background: t.panel,
        border: `1px solid ${t.line}`,
        borderRadius: 16 * u,
        boxShadow: float ? t.shadow : undefined,
        fontFamily: SANS,
        color: t.ink,
        ...style,
      }}
    >
      {children}
    </div>
  );
};

export const Button: React.FC<{
  variant?: 'primary' | 'outline' | 'ghost';
  children: React.ReactNode;
  press?: number;
  style?: React.CSSProperties;
}> = ({ variant = 'ghost', children, press = 0, style }) => {
  const { t, u } = useUI();
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8 * u,
        minHeight: 40 * u,
        padding: `0 ${14 * u}px`,
        borderRadius: 8 * u,
        fontSize: 14 * u,
        fontWeight: 500,
        whiteSpace: 'nowrap',
        transform: `scale(${1 - 0.05 * press})`,
        ...(variant === 'primary' && { background: t.accent, color: '#000', filter: `brightness(${1 + 0.1 * press})` }),
        ...(variant === 'outline' && { border: `1px solid ${t.line}`, background: t.panel, color: t.ink }),
        ...(variant === 'ghost' && { color: t.ink2 }),
        ...style,
      }}
    >
      {children}
    </div>
  );
};

/** ◷ and ◐ drawn as SVG so they look the same whatever fonts are installed. */
const Glyph: React.FC<{ type: ColType; size: number; color: string }> = ({ type, size, color }) => {
  if (type === 'number') return <span style={{ fontWeight: 600, color }}>#</span>;
  if (type === 'string') return <span style={{ fontWeight: 600, color }}>Aa</span>;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" style={{ display: 'block' }}>
      <circle cx="8" cy="8" r="6.2" fill="none" stroke={color} strokeWidth="1.5" />
      {type === 'date' ? (
        <path d="M8 8V2.6M8 8h5.4" stroke={color} strokeWidth="1.5" />
      ) : (
        <path d="M8 1.8a6.2 6.2 0 0 0 0 12.4Z" fill={color} />
      )}
    </svg>
  );
};

export const TYPE_LABEL: Record<ColType, string> = { number: 'Number', string: 'Text', date: 'Date', boolean: 'Boolean' };

export const TypeBadge: React.FC<{ type: ColType; style?: React.CSSProperties }> = ({ type, style }) => {
  const { t, u } = useUI();
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5 * u,
        borderRadius: 6 * u,
        border: `1px solid ${t.line}`,
        background: t.panel2,
        padding: `${2 * u}px ${6 * u}px`,
        fontSize: 12 * u,
        lineHeight: 1.35,
        color: t.ink2,
        ...style,
      }}
    >
      <Glyph type={type} size={11 * u} color={t.ink} />
      {TYPE_LABEL[type]}
    </span>
  );
};

export const Field: React.FC<{ label: string; value: string; style?: React.CSSProperties }> = ({ label, value, style }) => {
  const { t, u } = useUI();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 * u, minWidth: 0, ...style }}>
      <span style={{ fontSize: 12 * u, fontWeight: 500, color: t.ink2 }}>{label}</span>
      <div
        style={{
          height: 40 * u,
          borderRadius: 8 * u,
          border: `1px solid ${t.line}`,
          background: t.panel,
          padding: `0 ${10 * u}px`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6 * u,
          fontSize: 15 * u,
          color: t.ink,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</span>
        <Icon d={I.chevD} size={14 * u} color={t.ink2} />
      </div>
    </div>
  );
};

export const Stat: React.FC<{ label: string; value: string; sub?: string; style?: React.CSSProperties; subOpacity?: number }> = ({
  label,
  value,
  sub,
  style,
  subOpacity = 1,
}) => {
  const { t, u } = useUI();
  return (
    <div
      style={{
        borderRadius: 16 * u,
        border: `1px solid ${t.line}`,
        background: t.panel,
        padding: 16 * u,
        fontFamily: SANS,
        color: t.ink,
        ...style,
      }}
    >
      <div style={{ fontSize: 13 * u, fontWeight: 500, color: t.ink2 }}>{label}</div>
      <div
        style={{
          marginTop: 4 * u,
          fontSize: 32 * u,
          fontWeight: 600,
          lineHeight: 1.15,
          letterSpacing: '-0.025em',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {value}
      </div>
      {sub && <div style={{ marginTop: 4 * u, fontSize: 13 * u, color: t.ink2, opacity: subOpacity, whiteSpace: 'nowrap' }}>{sub}</div>}
    </div>
  );
};

/** The dark pill toast from the app (bottom of the screen after an export). */
export const Toast: React.FC<{ message: string; style?: React.CSSProperties }> = ({ message, style }) => {
  const { t, u } = useUI();
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8 * u,
        borderRadius: 12 * u,
        background: t.ink,
        color: t.bg,
        padding: `${12 * u}px ${16 * u}px`,
        fontSize: 14 * u,
        fontFamily: SANS,
        boxShadow: '0 10px 30px -6px rgba(0,0,0,0.35)',
        whiteSpace: 'nowrap',
        ...style,
      }}
    >
      <Icon d={I.check} size={16 * u} />
      <span>{message}</span>
    </div>
  );
};

/** The app's logo mark: the bar-chart icon on an ink square. */
export const LogoMark: React.FC<{ size: number; draw?: number }> = ({ size, draw = 1 }) => {
  const { t } = useUI();
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: size / 4,
        background: t.ink,
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
      }}
    >
      <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill="none" stroke={t.bg} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <path d={I.bar} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - draw} />
      </svg>
    </span>
  );
};

export const Mono: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <span style={{ fontFamily: MONO, ...style }}>{children}</span>
);
