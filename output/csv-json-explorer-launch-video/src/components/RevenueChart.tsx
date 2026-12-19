import { getLength, getPointAtLength } from '@remotion/paths';
import React from 'react';
import { MONTHLY, fmtCompact, fmtNum } from '../data';
import { mix } from '../motion';
import { SANS, useUI } from '../theme';

/* "Sum of revenue by order_date (by month)" drawn the way Recharts draws it in the app:
   monotone area with a 32% → 3% gradient, horizontal grid, compact y labels, axis line on x.
   Area points span edge to edge (point scale); bars sit in bands with an 18% gap. */

const TICKS = [0, 5000, 10000, 15000, 20000];

/** d3's curveMonotoneX as an SVG path. */
function monotone(pts: { x: number; y: number }[]): string {
  const n = pts.length;
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1].x - pts[i].x;
    m[i] = (pts[i + 1].y - pts[i].y) / dx[i];
  }
  const t: number[] = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const h0 = dx[i - 1];
    const h1 = dx[i];
    const s0 = m[i - 1];
    const s1 = m[i];
    const p = (s0 * h1 + s1 * h0) / (h0 + h1);
    t[i] = (Math.sign(s0) + Math.sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
  }
  t[0] = (3 * m[0] - t[1]) / 2;
  t[n - 1] = (3 * m[n - 2] - t[n - 2]) / 2;
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${pts[i].x + h},${pts[i].y + h * t[i]} ${pts[i + 1].x - h},${pts[i + 1].y - h * t[i + 1]} ${pts[i + 1].x},${pts[i + 1].y}`;
  }
  return d;
}

export const RevenueChart: React.FC<{
  width: number;
  height: number;
  /** 0→1: the area line draws in from the left. */
  draw: number;
  /** 0→1: the area sinks into the baseline. */
  areaOut: number;
  /** Growth of each bar, 0→1 (springs may overshoot). */
  bar: (i: number) => number;
  /** 0→1: x labels move from point positions (area) to band centres (bars). */
  morph: number;
  /** 0→1: tooltip on December. */
  tip: number;
}> = ({ width, height, draw, areaOut, bar, morph, tip }) => {
  const { t, u } = useUI();
  const id = React.useId().replace(/:/g, ''); // unique per instance: the dark-mode shot renders two charts
  const c = t.chart;
  const series = c.series[0];
  const yWidth = Math.min(80, 16 + Math.max(...MONTHLY.map((p) => fmtCompact(p.value).length), 3) * 7.5) * u;
  const left = 4 * u + yWidth;
  const right = width - 16 * u;
  const top = 12 * u;
  const bottom = height - 32 * u;
  const plotW = right - left;
  const y = (v: number) => bottom - (v / 20000) * (bottom - top);
  const n = MONTHLY.length;
  const xPoint = (i: number) => left + (i / (n - 1)) * plotW;
  const band = plotW / n;
  const xBand = (i: number) => left + band * (i + 0.5);
  const barW = Math.min(56 * u, band * (1 - 0.18));
  const pts = MONTHLY.map((p, i) => ({ x: xPoint(i), y: y(p.value) }));
  const linePath = monotone(pts);
  const areaPath = `${linePath} L${right},${bottom} L${left},${bottom} Z`;
  const len = getLength(linePath);
  const head = getPointAtLength(linePath, Math.max(0.001, Math.min(1, draw)) * len) ?? pts[0];
  const fs = 12 * u;
  const dec = pts[n - 1];
  const r = 4 * u;

  return (
    <div style={{ position: 'relative', width, height, fontFamily: SANS }}>
      <svg width={width} height={height} style={{ display: 'block', overflow: 'visible' }}>
        <defs>
          <linearGradient id={`fill-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={series} stopOpacity={0.32} />
            <stop offset="100%" stopColor={series} stopOpacity={0.03} />
          </linearGradient>
          <clipPath id={`reveal-${id}`}>
            <rect x={0} y={0} width={draw >= 1 ? width : head.x} height={height} />
          </clipPath>
        </defs>

        {TICKS.map((v) => (
          <g key={v}>
            <line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke={c.grid} strokeWidth={1} />
            <text x={left - 8 * u} y={y(v)} fill={c.ink2} fontSize={fs} textAnchor="end" dominantBaseline="central">
              {fmtCompact(v)}
            </text>
          </g>
        ))}

        {/* Area */}
        {areaOut < 1 && draw > 0 && (
          <g
            clipPath={`url(#reveal-${id})`}
            style={{ transform: `scaleY(${1 - areaOut})`, transformOrigin: `0px ${bottom}px`, opacity: 1 - areaOut * 0.6 }}
          >
            <path d={areaPath} fill={`url(#fill-${id})`} />
            <path d={linePath} fill="none" stroke={series} strokeWidth={2 * u} strokeLinejoin="round" />
          </g>
        )}
        {draw > 0 && draw < 1 && (
          <g>
            <circle cx={head.x} cy={head.y} r={9 * u} fill={series} opacity={0.18} />
            <circle cx={head.x} cy={head.y} r={4 * u} fill={series} stroke={c.surface} strokeWidth={2 * u} />
          </g>
        )}

        {/* Bars, rounded on top like radius={[4, 4, 0, 0]} */}
        {MONTHLY.map((p, i) => {
          const g = bar(i);
          if (g <= 0.001) return null;
          const h = Math.max(0, (bottom - y(p.value)) * g);
          const x0 = xBand(i) - barW / 2;
          const rr = Math.min(r, h / 2, barW / 2);
          const d = `M${x0},${bottom} V${bottom - h + rr} Q${x0},${bottom - h} ${x0 + rr},${bottom - h} H${x0 + barW - rr} Q${x0 + barW},${bottom - h} ${x0 + barW},${bottom - h + rr} V${bottom} Z`;
          return <path key={p.label} d={d} fill={series} opacity={Math.min(1, g * 3)} />;
        })}

        <line x1={left} x2={right} y1={bottom} y2={bottom} stroke={c.axis} strokeWidth={1} />
        {MONTHLY.map((p, i) =>
          (i % 2 === 0 && i !== n - 2) || i === n - 1 ? (
            <text
              key={p.label}
              x={mix(xPoint(i), xBand(i), morph)}
              y={bottom + 18 * u}
              fill={c.ink2}
              fontSize={fs}
              textAnchor={morph < 0.5 && i === 0 ? 'start' : morph < 0.5 && i === n - 1 ? 'end' : 'middle'}
              dominantBaseline="central"
            >
              {p.label}
            </text>
          ) : null,
        )}

        {/* Tooltip cursor + active dot on December */}
        {tip > 0 && (
          <g opacity={tip}>
            <line x1={dec.x} x2={dec.x} y1={top} y2={bottom} stroke={c.axis} strokeWidth={1} />
            <circle cx={dec.x} cy={dec.y} r={5 * u * (0.6 + 0.4 * tip)} fill={series} stroke={c.surface} strokeWidth={2 * u} />
          </g>
        )}
      </svg>
      {tip > 0 && (
        <div
          style={{
            position: 'absolute',
            right: width - dec.x + 14 * u,
            top: dec.y + 6 * u,
            opacity: Math.min(1, tip * 1.6),
            transform: `translateY(${(1 - tip) * 10 * u}px) scale(${0.94 + 0.06 * tip})`,
            transformOrigin: 'right top',
            borderRadius: 8 * u,
            border: `1px solid ${t.line}`,
            background: t.panel,
            padding: `${8 * u}px ${12 * u}px`,
            fontSize: 14 * u,
            boxShadow: '0 10px 24px -6px rgba(0,0,0,0.18), 0 4px 8px -4px rgba(0,0,0,0.1)',
            whiteSpace: 'nowrap',
          }}
        >
          <div style={{ fontWeight: 500, color: t.ink }}>{MONTHLY[n - 1].label}</div>
          <div style={{ marginTop: 2 * u, color: t.ink2, fontVariantNumeric: 'tabular-nums' }}>
            Sum of revenue: <span style={{ fontWeight: 600, color: t.ink }}>{fmtNum(MONTHLY[n - 1].value)}</span>
          </div>
        </div>
      )}
    </div>
  );
};
