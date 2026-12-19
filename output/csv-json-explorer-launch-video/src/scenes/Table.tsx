import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { Cursor } from '../components/Cursor';
import { FeatureCaption, Stage } from '../components/Feature';
import { I, Icon } from '../components/Icon';
import { Button, Card, Toast } from '../components/ui';
import { FILE_BASE, MATCHES_ASC, MATCHES_DESC, ORDERS, Order, QUERY, fmtNum, matchesFor } from '../data';
import { EXPO_OUT, IN_OUT, SMOOTH, SNAPPY, kf, mix, ramp, sp } from '../motion';
import { LIGHT, UIProvider } from '../theme';

/* 04 · Search, sort, export. "North" is typed and the rows filter (163 of 480 match), the
   revenue header is clicked twice (ascending, then descending, as the app cycles), and
   Export CSV shows the app's own toast. Rows that stay glide to their new slots, lifted
   above the rest; rows that leave or arrive fade sideways. */

export const TABLE_DURATION = 300;
const U = 1.3;
const W = 1020;
const PAD = 20 * U;
const ROWS = 10;
const RH = 36 * U;
const HEAD_H = 40 * U;
const BAR_H = 40 * U; // toolbar control height
const SEARCH_W = 288 * U;
const EXPORT_W = 236;
const COLS: { key: keyof Order; w: number; num?: boolean }[] = [
  { key: 'order_id', w: 150 },
  { key: 'order_date', w: 156 },
  { key: 'region', w: 196 },
  { key: 'product', w: 250 },
  { key: 'units', w: 100, num: true },
  { key: 'revenue', w: W - 2 - 852, num: true },
];

/* Timeline (scene frames) */
const CLICK_SEARCH = 60;
const TYPE_START = 70;
const CHAR_EVERY = 7;
const FILTER = TYPE_START + (QUERY.length - 1) * CHAR_EVERY + 4;
const SORT_1 = 142;
const SORT_2 = 170;
const EXPORT = 218;

const typedAt = (f: number) => QUERY.slice(0, Math.max(0, Math.min(QUERY.length, Math.floor((f - TYPE_START) / CHAR_EVERY) + 1)));

interface State {
  at: number;
  rows: Order[];
  total: number;
}
const STATES: State[] = [
  { at: -1000, rows: ORDERS.slice(0, ROWS), total: ORDERS.length },
  { at: FILTER, rows: matchesFor(QUERY).slice(0, ROWS), total: matchesFor(QUERY).length },
  { at: SORT_1 + 1, rows: MATCHES_ASC.slice(0, ROWS), total: MATCHES_ASC.length },
  { at: SORT_2 + 1, rows: MATCHES_DESC.slice(0, ROWS), total: MATCHES_DESC.length },
];
const ALL_IDS = Array.from(new Set(STATES.flatMap((s) => s.rows.map((r) => r.order_id))));
const BY_ID = new Map(ORDERS.map((o) => [o.order_id, o]));

const rowAnim = (id: string, frame: number, fps: number) => {
  let prevIdx = STATES[0].rows.findIndex((r) => r.order_id === id);
  let y = prevIdx >= 0 ? prevIdx * RH : 0;
  let op = prevIdx >= 0 ? 1 : 0;
  let x = 0;
  let lift = 0;
  for (let k = 1; k < STATES.length; k++) {
    const nextIdx = STATES[k].rows.findIndex((r) => r.order_id === id);
    const p = sp(frame, fps, STATES[k].at + Math.max(0, nextIdx >= 0 ? nextIdx : prevIdx) * 0.8, SMOOTH, 28);
    if (p <= 0) continue; // this transition hasn't reached this row yet
    if (nextIdx >= 0) {
      if (prevIdx >= 0 || op > 0.01) {
        // already on screen (or still fading out): glide to the new slot
        if (prevIdx >= 0 && prevIdx !== nextIdx) lift = Math.max(lift, Math.sin(Math.PI * Math.min(1, p)));
        y = mix(y, nextIdx * RH, p);
        x = mix(x, 0, p);
        op = mix(op, 1, p);
      } else {
        // arriving: wait for the rows gliding out of this slot, then fade in from the right
        const pa = sp(frame, fps, STATES[k].at + nextIdx * 0.8 + 8, SMOOTH, 22);
        y = nextIdx * RH;
        x = (1 - pa) * 46;
        op = pa;
      }
    } else if (prevIdx >= 0) {
      // leaving: fade out quickly where it is, sliding left
      x = mix(x, -46, p);
      op = mix(op, 0, Math.min(1, p * 1.8));
    }
    prevIdx = nextIdx;
  }
  return { y, op, x, lift };
};

const current = (frame: number) => {
  let s = STATES[0];
  for (const st of STATES) if (frame >= st.at) s = st;
  return s;
};

export const Table: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = LIGHT;
  const typed = typedAt(frame);
  const st = current(frame);
  const filtering = frame >= STATES[1].at;
  const sortDir = frame >= SORT_2 + 1 ? 'desc' : frame >= SORT_1 + 1 ? 'asc' : null;
  const focus = ramp(frame, CLICK_SEARCH, CLICK_SEARCH + 8);
  const caretOn = frame >= CLICK_SEARCH && Math.floor((frame - CLICK_SEARCH) / 16) % 2 === 0;

  // Layout anchors (card coordinates)
  const toolY = PAD + BAR_H / 2;
  const exportX = W - PAD - EXPORT_W / 2;
  const searchX0 = W - PAD - EXPORT_W - 12 * U - SEARCH_W;
  const headY = PAD * 2 + BAR_H + HEAD_H / 2;
  const revenueX = W - 1 - 12 * U - 14 * U - 6 * U - 34;

  // Cursor path
  const cx = kf(frame, [[34, 300], [58, searchX0 + 44], [108, searchX0 + 44], [136, revenueX], [186, revenueX], [212, exportX - 30], [246, exportX - 140]], IN_OUT);
  const cy = kf(frame, [[34, 720], [58, toolY + 8], [108, toolY + 8], [136, headY + 6], [186, headY + 6], [212, toolY + 10], [246, toolY + 160]], IN_OUT);
  const click = (f: number) => ramp(frame, f - 5, f, EXPO_OUT) * (1 - ramp(frame, f + 4, f + 12, EXPO_OUT));
  const press = Math.max(click(CLICK_SEARCH), click(SORT_1), click(SORT_2), click(EXPORT));
  const ripple = [CLICK_SEARCH, SORT_1, SORT_2, EXPORT].map((f) => ramp(frame, f, f + 24, EXPO_OUT)).find((r) => r > 0 && r < 1) ?? 0;
  const cursorOpacity = ramp(frame, 34, 46) * (1 - ramp(frame, 236, 254));
  const toast = sp(frame, fps, EXPORT + 4, SNAPPY, 36);

  const bodyH = ROWS * RH;
  const cardH = PAD * 2 + BAR_H + HEAD_H + bodyH + 2 + 12 * U * 2 + BAR_H;

  return (
    <AbsoluteFill>
      <FeatureCaption
        frame={frame}
        dur={TABLE_DURATION}
        step={4}
        title={['Search, sort,', 'export.']}
        body="Filter every column at once, click a header to sort, and export exactly what you see."
      />
      <Stage frame={frame} dur={TABLE_DURATION}>
        <UIProvider value={{ t, u: U }}>
          <div style={{ position: 'relative', width: W, height: cardH }}>
            <Card style={{ width: W, height: cardH, overflow: 'hidden', fontSize: 14 * U }}>
              {/* Toolbar */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 * U, padding: PAD, height: BAR_H, boxSizing: 'content-box' }}>
                <div style={{ marginRight: 'auto', fontSize: 16 * U, fontWeight: 600, whiteSpace: 'nowrap' }}>
                  Data{' '}
                  <span style={{ fontWeight: 400, color: t.ink2, fontVariantNumeric: 'tabular-nums' }}>
                    · {filtering ? `${fmtNum(st.total)} of ${fmtNum(ORDERS.length)} rows match` : `${fmtNum(ORDERS.length)} rows`}
                  </span>
                </div>
                <div
                  style={{
                    position: 'relative',
                    width: SEARCH_W,
                    height: BAR_H,
                    borderRadius: 8 * U,
                    border: `1px solid ${focus > 0.5 ? t.accent : t.line}`,
                    boxShadow: `0 0 0 ${3 * focus}px rgba(255,79,0,${0.18 * focus})`,
                    background: t.panel,
                    display: 'flex',
                    alignItems: 'center',
                    paddingLeft: 36 * U,
                    boxSizing: 'border-box',
                    fontSize: 16 * U,
                  }}
                >
                  <Icon d={I.search} size={16 * U} color={t.ink2} style={{ position: 'absolute', left: 12 * U }} />
                  {typed && <span style={{ color: t.ink }}>{typed}</span>}
                  {frame >= CLICK_SEARCH && <span style={{ width: 2, height: 20 * U, background: t.ink, marginLeft: 1, opacity: caretOn ? 1 : 0 }} />}
                  {!typed && <span style={{ color: t.ink2, marginLeft: frame >= CLICK_SEARCH ? 2 : 0 }}>Search all columns…</span>}
                </div>
                <Button variant="primary" press={click(EXPORT)} style={{ width: EXPORT_W, boxSizing: 'border-box', fontVariantNumeric: 'tabular-nums' }}>
                  <Icon d={I.download} size={16 * U} /> Export CSV ({fmtNum(st.total)})
                </Button>
              </div>

              {/* Header */}
              <div style={{ display: 'flex', height: HEAD_H, background: t.panel2, borderTop: `1px solid ${t.line}`, borderBottom: `1px solid ${t.line}`, fontSize: 12 * U, fontWeight: 500, color: t.ink2 }}>
                {COLS.map((c) => {
                  const s = c.key === 'revenue' ? sortDir : null;
                  return (
                    <div key={c.key} style={{ width: c.w, display: 'flex', alignItems: 'center', justifyContent: c.num ? 'flex-end' : 'flex-start', gap: 6 * U, padding: `0 ${12 * U}px`, color: s ? t.ink : t.ink2, boxSizing: 'border-box' }}>
                      <span>{c.key}</span>
                      <Icon d={s === 'asc' ? I.sortAsc : s === 'desc' ? I.sortDesc : I.sortNone} size={14 * U} style={{ opacity: s ? 1 : 0.4 }} />
                    </div>
                  );
                })}
              </div>

              {/* Rows */}
              <div style={{ position: 'relative', height: bodyH, overflow: 'hidden' }}>
                {ALL_IDS.map((id) => {
                  const a = rowAnim(id, frame, fps);
                  if (a.op <= 0.01) return null;
                  const o = BY_ID.get(id)!;
                  return (
                    <div
                      key={id}
                      style={{
                        position: 'absolute',
                        left: 0,
                        top: 0,
                        width: '100%',
                        height: RH,
                        display: 'flex',
                        alignItems: 'center',
                        borderTop: `1px solid ${t.line}`,
                        background: t.panel,
                        transform: `translate(${a.x}px, ${a.y}px) scale(${1 + 0.012 * a.lift})`,
                        boxShadow: a.lift > 0.01 ? `0 ${10 * a.lift}px ${24 * a.lift}px -6px rgba(16,17,19,${0.22 * a.lift})` : undefined,
                        zIndex: a.lift > 0.01 ? 2 : 1,
                        opacity: a.op,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {COLS.map((c) => (
                        <div
                          key={c.key}
                          style={{
                            width: c.w,
                            padding: `0 ${12 * U}px`,
                            textAlign: c.num ? 'right' : 'left',
                            fontVariantNumeric: c.num ? 'tabular-nums' : undefined,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            boxSizing: 'border-box',
                          }}
                        >
                          {c.num ? fmtNum(o[c.key] as number) : String(o[c.key])}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>

              {/* Footer */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: `${12 * U}px ${PAD}px`, borderTop: `1px solid ${t.line}`, fontSize: 14 * U, color: t.ink2 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 * U }}>
                  Rows per page
                  <div style={{ width: 76 * U, height: BAR_H, borderRadius: 8 * U, border: `1px solid ${t.line}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: `0 ${10 * U}px`, color: t.ink, boxSizing: 'border-box', fontSize: 15 * U }}>
                    10 <Icon d={I.chevD} size={14 * U} color={t.ink2} />
                  </div>
                </div>
                <div style={{ fontVariantNumeric: 'tabular-nums' }}>1–10 of {fmtNum(st.total)}</div>
                <div style={{ display: 'flex', gap: 4 * U, alignItems: 'center', color: t.ink }}>
                  <Icon d="m11 17-5-5 5-5m7 10-5-5 5-5" size={16 * U} color={t.ink2} style={{ opacity: 0.45 }} />
                  <Icon d="m15 18-6-6 6-6" size={16 * U} color={t.ink2} style={{ opacity: 0.45 }} />
                  <span style={{ padding: `0 ${8 * U}px`, fontVariantNumeric: 'tabular-nums' }}>Page 1 of {Math.ceil(st.total / 10)}</span>
                  <Icon d="m9 18 6-6-6-6" size={16 * U} color={t.ink} />
                  <Icon d="m13 17 5-5-5-5M6 17l5-5-5-5" size={16 * U} color={t.ink} />
                </div>
              </div>
            </Card>

            {toast > 0.001 && (
              <div style={{ position: 'absolute', left: 0, right: 0, top: cardH - 30, display: 'flex', justifyContent: 'center', opacity: Math.min(1, toast * 1.5), transform: `translateY(${(1 - toast) * 40}px) scale(${mix(0.92, 1, toast)})` }}>
                <Toast message={`Downloaded ${FILE_BASE}-filtered.csv`} />
              </div>
            )}
            <Cursor x={cx} y={cy} press={press} opacity={cursorOpacity} ripple={ripple} />
          </div>
        </UIProvider>
      </Stage>
    </AbsoluteFill>
  );
};

