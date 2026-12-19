import React from 'react';
import { AbsoluteFill, Easing, interpolate, interpolateColors, useCurrentFrame, useVideoConfig } from 'remotion';
import { Cursor } from '../components/Cursor';
import { Reveal } from '../components/Feature';
import { I, Icon } from '../components/Icon';
import { CSV_HEADER, CSV_LINES, FILE_NAME, FILE_SIZE, KPI } from '../data';
import { CLAMP, EASE_IN, EXPO_OUT, IN_OUT, POP, SMOOTH, SNAPPY, kf, mix, ramp, sp } from '../motion';
import { LIGHT, MONO, SANS } from '../theme';

/* Scene 1–2 (6.2 s). A wall of raw CSV scrolls past behind "Rows. Columns. Chaos.", collapses
   into a single file, and a cursor drags that file into the app's drop zone. */

export const INTRO_DURATION = 372;

const T = LIGHT;
const WALL = [CSV_HEADER, ...CSV_LINES.slice(0, 66)];
const HIGHLIGHTS = Array.from({ length: 10 }, (_, k) => ({ line: 4 + k * 5, cell: (k * 4 + 3) % 11, start: 4 + k * 10 }));

const CsvWall: React.FC<{ frame: number }> = ({ frame }) => {
  const scroll = interpolate(frame, [0, 170], [0, -560], { ...CLAMP, easing: Easing.bezier(0.3, 0, 0.55, 1) });
  const collapse = ramp(frame, 110, 158, EASE_IN);
  const fadeIn = ramp(frame, 0, 16);
  return (
    <AbsoluteFill style={{ perspective: 1500, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      <div
        style={{
          transform: `scale(${mix(1.3, 0.05, collapse)}) rotateX(${mix(24, 0, collapse)}deg) rotateZ(${mix(-8, 0, collapse)}deg)`,
          opacity: fadeIn * interpolate(collapse, [0, 0.8, 1], [1, 0.85, 0]),
          filter: collapse > 0.02 ? `blur(${collapse * 6}px)` : undefined,
        }}
      >
        <div
          style={{
            transform: `translateY(${scroll + 520}px)`,
            fontFamily: MONO,
            fontSize: 27,
            lineHeight: '47px',
            whiteSpace: 'pre',
            color: 'rgba(11,11,12,0.26)',
          }}
        >
          {WALL.map((line, li) => {
            const cells = line.split(',');
            const hl = HIGHLIGHTS.find((h) => h.line === li);
            const a = hl ? interpolate(frame, [hl.start, hl.start + 5, hl.start + 22, hl.start + 30], [0, 1, 1, 0], CLAMP) : 0;
            return (
              <div key={li} style={li === 0 ? { color: 'rgba(11,11,12,0.55)', fontWeight: 600 } : undefined}>
                {cells.map((c, ci) => (
                  <React.Fragment key={ci}>
                    {ci > 0 && ','}
                    <span
                      style={
                        hl && hl.cell === ci && a > 0
                          ? { background: `rgba(255,79,0,${0.9 * a})`, color: `rgba(11,11,12,${0.26 + 0.74 * a})`, borderRadius: 4, boxShadow: `0 0 0 4px rgba(255,79,0,${0.9 * a})` }
                          : undefined
                      }
                    >
                      {c}
                    </span>
                  </React.Fragment>
                ))}
                {'   ' + (CSV_LINES[(li + 23) % CSV_LINES.length] ?? '')}
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const WORDS = ['Rows.', 'Columns.', 'Chaos.'];

const Headline: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
    <div
      style={{
        position: 'absolute',
        width: 1500,
        height: 900,
        background: 'radial-gradient(closest-side, rgba(236,237,239,0.97) 0%, rgba(236,237,239,0.9) 45%, rgba(236,237,239,0) 100%)',
        opacity: ramp(frame, 0, 20) * (1 - ramp(frame, 104, 140, IN_OUT)),
      }}
    />
    <div style={{ position: 'relative', fontFamily: SANS, textAlign: 'center' }}>
      {WORDS.map((w, i) => {
        const p = sp(frame, fps, 8 + i * 14, SNAPPY, 40);
        const out = interpolate(frame, [98 + i * 4, 118 + i * 4], [0, 1], { ...CLAMP, easing: EASE_IN });
        return (
          <Reveal key={w} p={p} out={out}>
            <div
              style={{
                fontSize: 176,
                fontWeight: 650,
                lineHeight: 0.98,
                letterSpacing: '-0.055em',
                color: i === 2 ? T.accent : T.ink,
                transform: `rotate(${(1 - p) * 4}deg)`,
                transformOrigin: 'left bottom',
              }}
            >
              {w}
            </div>
          </Reveal>
        );
      })}
    </div>
  </AbsoluteFill>
);

const FileCard: React.FC<{ lift: number }> = ({ lift }) => (
  <div style={{ position: 'relative', width: 300, height: 370, filter: `drop-shadow(0 ${14 + lift * 22}px ${24 + lift * 26}px rgba(16,17,19,${0.22 + lift * 0.1}))` }}>
    <svg viewBox="0 0 300 370" width={300} height={370} style={{ position: 'absolute', inset: 0 }}>
      <path d="M26 1 H218 L299 82 V344 A25 25 0 0 1 274 369 H26 A25 25 0 0 1 1 344 V26 A25 25 0 0 1 26 1 Z" fill="#FFFFFF" stroke={T.line} strokeWidth={2} />
      <path d="M218 1 V58 A24 24 0 0 0 242 82 H299" fill={T.panel2} stroke={T.line} strokeWidth={2} strokeLinejoin="round" />
      {Array.from({ length: 6 }).map((_, i) => (
        <rect key={i} x={34} y={128 + i * 25} width={i === 0 ? 232 : [210, 226, 190, 218, 202][i - 1]} height={9} rx={4.5} fill={i === 0 ? '#CFD1D6' : '#E7E8EB'} />
      ))}
    </svg>
    <div
      style={{
        position: 'absolute',
        left: 34,
        top: 40,
        padding: '6px 12px',
        borderRadius: 8,
        background: T.accent,
        color: '#000',
        fontFamily: MONO,
        fontWeight: 600,
        fontSize: 22,
        letterSpacing: '0.04em',
      }}
    >
      CSV
    </div>
    <div style={{ position: 'absolute', left: 34, right: 20, bottom: 30, fontFamily: SANS }}>
      <div style={{ fontSize: 31, fontWeight: 600, letterSpacing: '-0.02em', color: T.ink }}>{FILE_NAME}</div>
      <div style={{ marginTop: 6, fontFamily: MONO, fontSize: 19, color: T.ink2 }}>
        {FILE_SIZE} · {KPI.rows} rows
      </div>
    </div>
  </div>
);

const Spinner: React.FC<{ frame: number; size: number; color: string }> = ({ frame, size, color }) => {
  // One eased turn every 34 frames: a spinner that breathes instead of rotating at constant speed.
  const turn = Math.floor(frame / 34) + IN_OUT((frame % 34) / 34);
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        border: `${size * 0.12}px solid ${color}`,
        borderTopColor: 'transparent',
        transform: `rotate(${turn * 360}deg)`,
      }}
    />
  );
};

/* drag: 0→1→0 tint while the file hovers; toDrag / toLoading: one-way progress that slides the
   message from "Drop a .csv…" to "Drop to load" to "Reading file…". */
const DropZone: React.FC<{ frame: number; drag: number; toDrag: number; toLoading: number }> = ({ frame, drag, toDrag, toLoading }) => {
  const line = (y: number): React.CSSProperties => ({ position: 'absolute', inset: 0, transform: `translateY(${y * 100}%)`, opacity: 1 - Math.min(1, Math.abs(y) * 1.2) });
  return (
    <div
      style={{
        width: 1120,
        height: 420,
        borderRadius: 34,
        border: `3px dashed ${interpolateColors(drag, [0, 1], [T.lineStrong, T.accent])}`,
        background: interpolateColors(drag, [0, 1], [T.panel, T.accentSoft]),
        boxShadow: T.shadow,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 18,
        fontFamily: SANS,
        color: T.ink,
        transform: `scale(${1 + drag * 0.015})`,
      }}
    >
      <div
        style={{
          width: 96,
          height: 96,
          borderRadius: 48,
          background: interpolateColors(drag, [0, 1], [T.panel2, T.accent]),
          display: 'grid',
          placeItems: 'center',
        }}
      >
        {toLoading > 0.5 ? <Spinner frame={frame} size={40} color={T.ink} /> : <Icon d={I.upload} size={44} color={drag > 0.5 ? '#000' : T.ink} style={{ transform: `translateY(${-drag * 4}px)` }} />}
      </div>
      <div style={{ position: 'relative', height: 46, width: 1000, fontSize: 34, fontWeight: 500, textAlign: 'center', overflow: 'hidden' }}>
        <div style={line(-toDrag)}>
          Drop a <b>.csv</b> or <b>.json</b> file, or{' '}
          <span style={{ color: T.accent, textDecoration: 'underline', textUnderlineOffset: 5 }}>browse</span>
        </div>
        <div style={line(1 - toDrag - toLoading)}>Drop to load</div>
        <div style={line(1 - toLoading)}>Reading file…</div>
      </div>
      <div style={{ fontSize: 22, color: T.ink2 }}>JSON should be an array of objects · up to 50 MB · stays in your browser</div>
    </div>
  );
};

/* Cursor path. Positions are the pointer tip in frame coordinates. */
const CX: [number, number][] = [[196, 1340], [236, 632], [246, 632], [292, 1236], [334, 1480]];
const CY: [number, number][] = [[196, 1030], [236, 288], [246, 288], [292, 650], [334, 930]];
const GRAB = { x: -32, y: -26 }; // card centre relative to the pointer tip while dragging

export const Intro: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Cursor (y eases on its own curve during the drag so the path arcs instead of running straight)
  const cxAt = (f: number) => kf(f, CX, IN_OUT);
  const cyAt = (f: number) => (f > 246 && f <= 292 ? interpolate(f, [246, 292], [288, 650], { ...CLAMP, easing: Easing.bezier(0.33, 0, 0.15, 1) }) : kf(f, CY, IN_OUT));
  const cx = cxAt(frame);
  const cy = cyAt(frame);
  const press = ramp(frame, 238, 246, EXPO_OUT) * (1 - ramp(frame, 292, 300, EXPO_OUT));
  const cursorOpacity = ramp(frame, 196, 214) * (1 - ramp(frame, 318, 336, IN_OUT));

  // File card
  const pop = sp(frame, fps, 138, POP, 40);
  const park = ramp(frame, 166, 206, IN_OUT); // centre → upper left, smaller
  const lift = sp(frame, fps, 240, SNAPPY, 30) * (1 - ramp(frame, 292, 302));
  const absorb = ramp(frame, 294, 314, EASE_IN);
  const dragging = frame >= 246 && frame <= 300;
  const restX = mix(960, 600, park);
  const restY = mix(540, 262, park);
  const cardX = frame >= 246 ? cx + GRAB.x : restX;
  const cardY = frame >= 246 ? cy + GRAB.y : restY;
  const vx = cxAt(frame) - cxAt(frame - 1);
  const tilt = dragging ? Math.max(-12, Math.min(12, vx * 0.55)) : 0;
  const cardScale = mix(0.3, 1, pop) * mix(1, 0.62, park) * (1 + 0.06 * lift) * (1 - 0.78 * absorb);
  const cardRot = mix(-10, -3, pop) * (1 - park) + tilt + lift * 3;

  // Drop zone
  const zoneIn = sp(frame, fps, 160, SMOOTH, 44);
  const zoneOut = ramp(frame, 344, 368, EASE_IN);
  const toDrag = ramp(frame, 262, 272);
  const toLoading = ramp(frame, 296, 306);
  const drag = toDrag * (1 - toLoading);
  const ripple = interpolate(frame, [294, 326], [0, 1], { ...CLAMP, easing: EXPO_OUT });

  return (
    <AbsoluteFill>
      {frame < 165 && <CsvWall frame={frame} />}
      {frame < 140 && <Headline frame={frame} fps={fps} />}

      {frame >= 158 && (
        <div
          style={{
            position: 'absolute',
            left: 960 - 560,
            top: 700 - 210,
            transform: `translateY(${(1 - zoneIn) * 560 - zoneOut * 220}px) scale(${1 - zoneOut * 0.06})`,
            opacity: Math.min(1, zoneIn * 1.4) * (1 - zoneOut),
          }}
        >
          <DropZone frame={frame} drag={drag} toDrag={toDrag} toLoading={toLoading} />
          {ripple > 0 && ripple < 1 && (
            <div
              style={{
                position: 'absolute',
                left: 1236 - 400 - 130,
                top: 650 - 490 - 130,
                width: 260,
                height: 260,
                borderRadius: '50%',
                border: `4px solid ${T.accent}`,
                transform: `scale(${0.2 + ripple * 1.6})`,
                opacity: 1 - ripple,
              }}
            />
          )}
        </div>
      )}

      {frame >= 136 && absorb < 1 && (
        <div
          style={{
            position: 'absolute',
            left: cardX - 150,
            top: cardY - 185 + absorb * 40,
            transform: `scale(${cardScale}) rotate(${cardRot}deg)`,
            opacity: Math.min(1, pop * 2) * (1 - absorb),
          }}
        >
          <FileCard lift={lift} />
        </div>
      )}
      {frame >= 136 && frame < 175 && (
        <AbsoluteFill
          style={{
            background: 'radial-gradient(closest-side, rgba(255,255,255,0.85), rgba(255,255,255,0))',
            width: 900,
            height: 900,
            left: 510,
            top: 90,
            opacity: interpolate(frame, [136, 144, 175], [0, 0.9, 0], CLAMP),
          }}
        />
      )}

      <Cursor x={cx} y={cy} press={press} opacity={cursorOpacity} />
    </AbsoluteFill>
  );
};
