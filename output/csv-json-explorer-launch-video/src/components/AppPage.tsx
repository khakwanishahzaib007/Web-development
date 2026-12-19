import React from 'react';
import { FILE_NAME, KPI, SAMPLES, fmtCompact, fmtNum, numericColumn } from '../data';
import { SANS, useUI } from '../theme';
import { I, Icon } from './Icon';
import { Button, Card, Field, LogoMark, Stat } from './ui';

/* The top of the real page at 1:1 scale, after sales_2024.csv has loaded: header, title,
   compact upload panel, KPI cards, the numeric-columns card and the start of the chart
   builder, in the same order as App.tsx. Renders in whatever theme the UIProvider gives. */

export const PAGE_W = 1560;
const MAX_W = 1240;
const NUMERIC = ['units', 'unit_price', 'discount_pct', 'revenue', 'customer_rating'] as const;

export const TOGGLE_POS = { x: (PAGE_W + MAX_W) / 2 - 24 - 20, y: 28 };

export const AppPage: React.FC<{ height: number }> = ({ height }) => {
  const { t } = useUI();
  return (
    <div style={{ width: PAGE_W, height, overflow: 'hidden', background: t.bg, color: t.ink, fontFamily: SANS, fontSize: 16, lineHeight: 1.5 }}>
      <div style={{ height: 56, borderBottom: `1px solid ${t.line}` }}>
        <div style={{ maxWidth: MAX_W, margin: '0 auto', height: 56, padding: '0 24px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <LogoMark size={32} />
            <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.025em' }}>Data Explorer</span>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
            <Button variant="outline">
              <Icon d={I.upload} size={16} /> Upload file
            </Button>
            <Button style={{ width: 40, padding: 0 }}>
              <Icon d={t.name === 'dark' ? I.sun : I.moon} size={20} />
            </Button>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: MAX_W, margin: '0 auto', padding: '24px 24px 0', display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div>
          <div style={{ fontSize: 44, fontWeight: 600, lineHeight: 1.05, letterSpacing: '-0.025em' }}>{FILE_NAME}</div>
          <div style={{ marginTop: 8, fontSize: 15, color: t.ink2 }}>
            {KPI.rows} rows × {KPI.columns} columns
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.25fr)', gap: 16 }}>
          <div
            style={{
              minHeight: 132,
              borderRadius: 16,
              border: `2px dashed ${t.line}`,
              background: t.panel,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              textAlign: 'center',
            }}
          >
            <span style={{ width: 40, height: 40, borderRadius: 20, background: t.panel2, display: 'grid', placeItems: 'center' }}>
              <Icon d={I.upload} size={24} />
            </span>
            <div style={{ fontSize: 15, fontWeight: 500 }}>
              Drop a <b>.csv</b> or <b>.json</b> file, or <span style={{ color: t.accent, textDecoration: 'underline', textUnderlineOffset: 2 }}>browse</span>
            </div>
            <div style={{ fontSize: 13, color: t.ink2 }}>JSON should be an array of objects · up to 50 MB · stays in your browser</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 14, fontWeight: 500, color: t.ink2 }}>Or load a sample dataset</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 8 }}>
              {SAMPLES.map((s) => (
                <div key={s.name} style={{ borderRadius: 12, border: `1px solid ${t.line}`, background: t.panel, padding: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600 }}>
                    <Icon d={I[s.icon]} size={16} /> {s.name}
                  </div>
                  <div style={{ marginTop: 2, fontSize: 13, lineHeight: 1.35, color: t.ink2 }}>{s.blurb}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 12 }}>
            <Stat label="Total rows" value={fmtNum(KPI.rows)} />
            <Stat label="Total columns" value={fmtNum(KPI.columns)} sub={KPI.typeLine} />
            <Stat label="Missing values" value={fmtNum(KPI.missing)} sub={KPI.missingLine} />
            <Stat label="Numeric columns" value={fmtNum(KPI.numeric)} sub="Totals and averages below" />
          </div>
          <Card float={false} style={{ padding: 20 }}>
            <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Numeric columns</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 12 }}>
              {NUMERIC.map((n) => {
                const c = numericColumn(n);
                return (
                  <div key={n} style={{ borderRadius: 12, background: t.panel2, padding: 14 }}>
                    <div style={{ fontSize: 14, fontWeight: 500 }}>{n}</div>
                    <div style={{ marginTop: 8, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <div>
                        <div style={{ fontSize: 12, color: t.ink2 }}>Total</div>
                        <div style={{ fontSize: 18, fontWeight: 600 }}>{fmtCompact(c.sum!)}</div>
                      </div>
                      <div>
                        <div style={{ fontSize: 12, color: t.ink2 }}>Average</div>
                        <div style={{ fontSize: 18, fontWeight: 600 }}>{fmtCompact(c.mean!)}</div>
                      </div>
                    </div>
                    <div style={{ marginTop: 6, fontSize: 12, color: t.ink2 }}>
                      Range {fmtCompact(c.min!)} – {fmtCompact(c.max!)}
                      {c.missing > 0 && ` · ${fmtNum(c.missing)} missing`}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        <Card float={false} style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 600 }}>Chart builder</div>
              <div style={{ marginTop: 2, fontSize: 14, color: t.ink2 }}>Sum of revenue by order_date (by month)</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="outline">
                <Icon d={I.download} size={16} /> PNG
              </Button>
              <Button variant="outline">
                <Icon d={I.download} size={16} /> SVG
              </Button>
            </div>
          </div>
          <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 12 }}>
            <Field label="X axis" value="order_date (date)" />
            <Field label="Y axis (numeric)" value="revenue" />
            <Field label="Aggregation" value="Sum" />
            <Field label="Group dates by" value="Month" />
          </div>
        </Card>
      </div>
    </div>
  );
};
