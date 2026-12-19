import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { Cursor } from '../components/Cursor';
import { FeatureCaption, Stage } from '../components/Feature';
import { I, Icon } from '../components/Icon';
import { RevenueChart } from '../components/RevenueChart';
import { Button, Card, Field } from '../components/ui';
import { EXPO_OUT, IN_OUT, POP, SNAPPY, kf, mix, ramp, sp } from '../motion';
import { LIGHT, UIProvider } from '../theme';

/* 03 · Charts in a click: monthly revenue draws in as an area chart, the tooltip lands on the
   December peak, then the cursor switches the chart type to Bar and the bars spring up. */

export const CHART_DURATION = 284;
const U = 1.3;
const W = 1020;
const PAD = 20 * U;
const TYPES = [
  { id: 'bar', label: 'Bar', icon: I.bar },
  { id: 'line', label: 'Line', icon: I.line },
  { id: 'area', label: 'Area', icon: I.area },
  { id: 'pie', label: 'Pie', icon: I.pie },
];
const SEG_W = 92 * U; // one segment of the chart-type control
const CLICK = 168; // frame the cursor clicks "Bar"

export const Chart: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = LIGHT;

  const draw = ramp(frame, 26, 96, IN_OUT);
  const tip = sp(frame, fps, 100, SNAPPY, 30) * (1 - ramp(frame, CLICK - 2, CLICK + 8));
  const sel = sp(frame, fps, CLICK + 1, SNAPPY, 36); // 0 = Area, 1 = Bar
  const areaOut = ramp(frame, CLICK + 2, CLICK + 24, IN_OUT);
  const bar = (i: number) => sp(frame, fps, CLICK + 8 + i * 2.2, POP, 40);
  const morph = ramp(frame, CLICK + 2, CLICK + 30, EXPO_OUT);

  // Cursor (card coordinates): enters from below right, travels to the "Bar" segment, clicks, drifts off.
  const segY = PAD + 95 * U; // vertical centre of the segmented control
  const barX = PAD + SEG_W / 2;
  const cx = kf(frame, [[118, 900], [160, barX + 12], [196, barX + 12], [236, 560]], IN_OUT);
  const cy = kf(frame, [[118, 760], [160, segY + 6], [196, segY + 6], [236, 820]], IN_OUT);
  const press = ramp(frame, CLICK - 6, CLICK, EXPO_OUT) * (1 - ramp(frame, CLICK + 4, CLICK + 12, EXPO_OUT));
  const ripple = ramp(frame, CLICK, CLICK + 26, EXPO_OUT);
  const cursorOpacity = ramp(frame, 118, 132) * (1 - ramp(frame, 214, 236));

  const pillX = mix(2 * SEG_W, 0, sel);

  return (
    <AbsoluteFill>
      <FeatureCaption
        frame={frame}
        dur={CHART_DURATION}
        step={3}
        title={['Charts in', 'a click.']}
        body="Bar, line, area or pie. Any column on X, sum or average on Y, dates grouped by month."
      />
      <Stage frame={frame} dur={CHART_DURATION}>
        <UIProvider value={{ t, u: U }}>
          <div style={{ position: 'relative' }}>
            <Card style={{ width: W, padding: PAD }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 * U }}>
                <div>
                  <div style={{ fontSize: 16 * U, fontWeight: 600 }}>Chart builder</div>
                  <div style={{ marginTop: 2 * U, fontSize: 14 * U, color: t.ink2 }}>Sum of revenue by order_date (by month)</div>
                </div>
                <div style={{ display: 'flex', gap: 8 * U }}>
                  <Button variant="outline">
                    <Icon d={I.download} size={16 * U} /> PNG
                  </Button>
                  <Button variant="outline">
                    <Icon d={I.download} size={16 * U} /> SVG
                  </Button>
                </div>
              </div>

              <div style={{ marginTop: 16 * U, display: 'flex', flexDirection: 'column', gap: 4 * U }}>
                <span style={{ fontSize: 12 * U, fontWeight: 500, color: t.ink2 }}>Chart type</span>
                <div
                  style={{
                    position: 'relative',
                    display: 'flex',
                    width: SEG_W * 4 + 4 * U,
                    height: 40 * U,
                    borderRadius: 8 * U,
                    border: `1px solid ${t.line}`,
                    background: t.panel2,
                    padding: 2 * U,
                    boxSizing: 'border-box',
                  }}
                >
                  <div
                    style={{
                      position: 'absolute',
                      top: 2 * U,
                      left: 2 * U + pillX,
                      width: SEG_W - 2,
                      height: 40 * U - 4 * U - 2,
                      borderRadius: 6 * U,
                      background: t.panel,
                      boxShadow: '0 1px 2px rgba(0,0,0,0.08), 0 1px 1px rgba(0,0,0,0.04)',
                    }}
                  />
                  {TYPES.map((ty, i) => {
                    const on = i === 2 ? 1 - sel : i === 0 ? sel : 0;
                    return (
                      <div
                        key={ty.id}
                        style={{
                          position: 'relative',
                          width: SEG_W,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 6 * U,
                          fontSize: 14 * U,
                          fontWeight: 500,
                          color: on > 0.5 ? t.ink : t.ink2,
                        }}
                      >
                        <Icon d={ty.icon} size={16 * U} />
                        <span>{ty.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div style={{ marginTop: 14 * U, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 * U }}>
                <Field label="X axis" value="order_date (date)" />
                <Field label="Y axis (numeric)" value="revenue" />
                <Field label="Aggregation" value="Sum" />
                <Field label="Group dates by" value="Month" />
              </div>

              <div style={{ marginTop: 18 * U }}>
                <RevenueChart width={W - 2 * PAD - 2} height={300 * U} draw={draw} areaOut={areaOut} bar={bar} morph={morph} tip={tip} />
              </div>
            </Card>
            <Cursor x={cx} y={cy} press={press} opacity={cursorOpacity} ripple={ripple} />
          </div>
        </UIProvider>
      </Stage>
    </AbsoluteFill>
  );
};

