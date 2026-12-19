import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { FeatureCaption, Stage } from '../components/Feature';
import { I, Icon } from '../components/Icon';
import { Card, TypeBadge } from '../components/ui';
import { SCHEMA, fmtNum } from '../data';
import { CLAMP, IN_OUT, POP, SMOOTH, mix, ramp, sp } from '../motion';
import { LIGHT, UIProvider } from '../theme';

/* 02 · Types, detected: an orange scan line runs down the schema table and each column's
   type badge resolves as it passes. */

export const SCHEMA_DURATION = 212;
const U = 1.32;
const ROW_H = 40 * U;
const SCAN_START = 30;
const SCAN_END = 104;

export const Schema: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = LIGHT;
  const n = SCHEMA.length;
  const scan = interpolate(frame, [SCAN_START, SCAN_END], [0, 1], { ...CLAMP, easing: IN_OUT });
  const scanRow = scan * n; // rows 0..n, fractional
  const scanOpacity = ramp(frame, SCAN_START - 6, SCAN_START + 4) * (1 - ramp(frame, SCAN_END - 4, SCAN_END + 10));
  const missingPulse = interpolate(frame, [118, 128, 160, 176], [0, 1, 1, 0], CLAMP);
  const cols = ['Column', 'Type', 'Missing', 'Unique', 'Summary'];
  const widths = ['26%', '19%', '13%', '13%', '29%'];

  return (
    <AbsoluteFill>
      <FeatureCaption
        frame={frame}
        dur={SCHEMA_DURATION}
        step={2}
        title={['Types,', 'detected.']}
        body="Every column is read as number, date, boolean or text, with missing and unique counts."
      />
      <Stage frame={frame} dur={SCHEMA_DURATION}>
        <UIProvider value={{ t, u: U }}>
          <Card style={{ width: 1010, overflow: 'hidden' }}>
            <div style={{ minHeight: 52 * U, padding: `0 ${20 * U}px`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontSize: 16 * U, fontWeight: 600 }}>
                Detected schema <span style={{ fontWeight: 400, color: t.ink2 }}>· {n} columns</span>
              </div>
              <Icon d={I.chevR} size={16 * U} color={t.ink2} style={{ transform: 'rotate(90deg)' }} />
            </div>
            <div style={{ position: 'relative', borderTop: `1px solid ${t.line}` }}>
              <div style={{ display: 'flex', fontSize: 12 * U, color: t.ink2, fontWeight: 500, height: 38 * U, alignItems: 'center' }}>
                {cols.map((c, i) => (
                  <div key={c} style={{ width: widths[i], padding: `0 ${20 * U}px` }}>{c}</div>
                ))}
              </div>
              {SCHEMA.map((c, i) => {
                const appear = sp(frame, fps, 6 + i * 2.5, SMOOTH, 30);
                const resolved = scanRow > i + 0.5;
                const resolveAt = SCAN_START + ((i + 0.5) / n) * (SCAN_END - SCAN_START);
                const badge = resolved ? sp(frame, fps, resolveAt, POP, 30) : 0;
                const flash = interpolate(frame, [resolveAt, resolveAt + 4, resolveAt + 26], [0, 1, 0], CLAMP);
                const isRating = c.name === 'customer_rating';
                return (
                  <div
                    key={c.name}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      height: ROW_H,
                      borderTop: `1px solid ${t.line}`,
                      fontSize: 14 * U,
                      background: `rgba(255,79,0,${0.07 * flash})`,
                      opacity: appear,
                      transform: `translateX(${(1 - appear) * 24}px)`,
                    }}
                  >
                    <div style={{ width: widths[0], padding: `0 ${20 * U}px`, fontWeight: 500, whiteSpace: 'nowrap' }}>{c.name}</div>
                    <div style={{ width: widths[1], padding: `0 ${20 * U}px`, position: 'relative', height: '100%', display: 'flex', alignItems: 'center' }}>
                      <div
                        style={{
                          position: 'absolute',
                          left: 20 * U,
                          width: 74 * U,
                          height: 18 * U,
                          borderRadius: 6 * U,
                          background: t.panel2,
                          opacity: 1 - Math.min(1, badge * 2),
                        }}
                      />
                      {badge > 0 && (
                        <TypeBadge type={c.type} style={{ transform: `scale(${mix(0.6, 1, badge)})`, opacity: Math.min(1, badge * 2), transformOrigin: 'left center' }} />
                      )}
                    </div>
                    <div style={{ width: widths[2], padding: `0 ${20 * U}px`, fontVariantNumeric: 'tabular-nums', color: c.missing ? t.ink : t.ink2 }}>
                      <span
                        style={
                          isRating
                            ? {
                                padding: `${2 * U}px ${7 * U}px`,
                                margin: `0 ${-7 * U}px`,
                                borderRadius: 6 * U,
                                background: `rgba(255,79,0,${0.16 * missingPulse})`,
                                boxShadow: `inset 0 0 0 ${1.5 * U}px rgba(255,79,0,${0.7 * missingPulse})`,
                              }
                            : undefined
                        }
                      >
                        {fmtNum(c.missing)}
                      </span>
                    </div>
                    <div style={{ width: widths[3], padding: `0 ${20 * U}px`, fontVariantNumeric: 'tabular-nums', color: t.ink2 }}>{fmtNum(c.unique)}</div>
                    <div style={{ width: widths[4], padding: `0 ${20 * U}px`, fontVariantNumeric: 'tabular-nums', color: t.ink2, whiteSpace: 'nowrap', overflow: 'hidden' }}>
                      {c.summary}
                    </div>
                  </div>
                );
              })}
              {/* Scan line */}
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: 38 * U + scanRow * ROW_H - 2,
                  height: 4,
                  background: t.accent,
                  boxShadow: `0 0 18px 4px rgba(255,79,0,0.45)`,
                  opacity: scanOpacity,
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: 38 * U + scanRow * ROW_H - 70,
                  height: 70,
                  background: 'linear-gradient(to bottom, rgba(255,79,0,0), rgba(255,79,0,0.08))',
                  opacity: scanOpacity,
                }}
              />
            </div>
          </Card>
        </UIProvider>
      </Stage>
    </AbsoluteFill>
  );
};
