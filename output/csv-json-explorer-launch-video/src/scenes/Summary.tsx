import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { FeatureCaption, Stage } from '../components/Feature';
import { Card, Stat } from '../components/ui';
import { KPI, fmtCompact, fmtInt, fmtNum, numericColumn } from '../data';
import { SNAPPY, mix, ramp, sp } from '../motion';
import { LIGHT, SANS, UIProvider } from '../theme';

/* 01 · Instant summary: the app's KPI cards count up, then the numeric-column cards. */

export const SUMMARY_DURATION = 214;
const U = 1.45;

const rise = (frame: number, fps: number, delay: number): React.CSSProperties => {
  const p = sp(frame, fps, delay, SNAPPY, 40);
  return { opacity: Math.min(1, p * 1.6), transform: `translateY(${(1 - p) * 70}px) scale(${mix(0.95, 1, p)})` };
};

const NumericCard: React.FC<{ name: 'units' | 'revenue' | 'customer_rating'; count: number }> = ({ name, count }) => {
  const c = numericColumn(name);
  const { ink2, panel2 } = LIGHT;
  return (
    <div style={{ borderRadius: 12 * U, background: panel2, padding: 14 * U, minWidth: 0 }}>
      <div style={{ fontSize: 14 * U, fontWeight: 500 }}>{c.name}</div>
      <div style={{ marginTop: 8 * U, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 * U }}>
        <div>
          <div style={{ fontSize: 12 * U, color: ink2 }}>Total</div>
          <div style={{ fontSize: 18 * U, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{fmtCompact(c.sum! * count)}</div>
        </div>
        <div>
          <div style={{ fontSize: 12 * U, color: ink2 }}>Average</div>
          <div style={{ fontSize: 18 * U, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{fmtCompact(Math.round(c.mean! * count * 100) / 100)}</div>
        </div>
      </div>
      <div style={{ marginTop: 6 * U, fontSize: 12 * U, color: ink2, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
        Range {fmtCompact(c.min!)} – {fmtCompact(c.max!)}
        {c.missing > 0 && ` · ${fmtNum(c.missing)} missing`}
      </div>
    </div>
  );
};

export const Summary: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const count = (delay: number) => ramp(frame, delay, delay + 48);
  const sub = (delay: number) => ramp(frame, delay, delay + 20);

  const stats = [
    { label: 'Total rows', value: (k: number) => fmtInt(KPI.rows * k), sub: undefined },
    { label: 'Total columns', value: (k: number) => fmtInt(KPI.columns * k), sub: KPI.typeLine },
    { label: 'Missing values', value: (k: number) => fmtInt(KPI.missing * k), sub: KPI.missingLine },
    { label: 'Numeric columns', value: (k: number) => fmtInt(KPI.numeric * k), sub: 'Totals and averages below' },
  ];

  return (
    <AbsoluteFill>
      <FeatureCaption
        frame={frame}
        dur={SUMMARY_DURATION}
        step={1}
        title={['Instant', 'summary.']}
        body="Rows, column types and missing values the moment your file lands."
      />
      <Stage frame={frame} dur={SUMMARY_DURATION}>
        <UIProvider value={{ t: LIGHT, u: U }}>
          <div style={{ width: 1000, fontFamily: SANS, color: LIGHT.ink }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
              {stats.map((s, i) => (
                <div key={s.label} style={rise(frame, fps, 10 + i * 5)}>
                  <Stat
                    label={s.label}
                    value={s.value(count(16 + i * 5))}
                    sub={s.sub}
                    subOpacity={sub(40 + i * 5)}
                    style={{ boxShadow: LIGHT.shadow, minHeight: 164 }}
                  />
                </div>
              ))}
            </div>
            <div style={{ marginTop: 18, ...rise(frame, fps, 34) }}>
              <Card style={{ padding: 20 * U }}>
                <div style={{ fontSize: 16 * U, fontWeight: 600, marginBottom: 12 * U }}>Numeric columns</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 * U }}>
                  {(['units', 'revenue', 'customer_rating'] as const).map((n, i) => (
                    <div key={n} style={rise(frame, fps, 42 + i * 5)}>
                      <NumericCard name={n} count={count(48 + i * 5)} />
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>
        </UIProvider>
      </Stage>
    </AbsoluteFill>
  );
};
