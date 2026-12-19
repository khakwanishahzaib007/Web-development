import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { AppPage, PAGE_W, TOGGLE_POS } from '../components/AppPage';
import { Cursor } from '../components/Cursor';
import { I, Icon } from '../components/Icon';
import { CLAMP, EASE_IN, EXPO_OUT, IN_OUT, SMOOTH, drift, kf, ramp, sp } from '../motion';
import { DARK, LIGHT, MONO, UIProvider } from '../theme';

/* The whole page in a browser window. The cursor clicks the theme toggle and dark mode spreads
   out from it in a circle; then the camera pushes into the dark page, into the next scene. */

export const DARK_DURATION = 176;
const WIN_W = PAGE_W;
const CHROME_H = 46;
const PAGE_H = 840;
const WIN_H = CHROME_H + PAGE_H;
const CLICK = 80;

const Chrome: React.FC = () => (
  <div
    style={{
      height: CHROME_H,
      background: '#F1F2F4',
      borderBottom: `1px solid ${LIGHT.line}`,
      display: 'flex',
      alignItems: 'center',
      padding: '0 18px',
      gap: 8,
      position: 'relative',
    }}
  >
    {['#FF5F57', '#FEBC2E', '#28C840'].map((c) => (
      <span key={c} style={{ width: 13, height: 13, borderRadius: 7, background: c, boxShadow: 'inset 0 0 0 0.5px rgba(0,0,0,0.12)' }} />
    ))}
    <div
      style={{
        position: 'absolute',
        left: '50%',
        top: 9,
        transform: 'translateX(-50%)',
        height: 28,
        width: 520,
        borderRadius: 8,
        background: '#FFFFFF',
        border: `1px solid ${LIGHT.line}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        fontFamily: MONO,
        fontSize: 14,
        color: LIGHT.ink2,
      }}
    >
      <Icon d={I.file} size={14} color={LIGHT.ink2} />
      file:///…/data-explorer/dist/index.html
    </div>
  </div>
);

export const DarkMode: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = sp(frame, fps, 0, SMOOTH, 44);
  const push = ramp(frame, 128, DARK_DURATION, EASE_IN);
  const scale = interpolate(enter, [0, 1], [0.86, 1]) * interpolate(push, [0, 1], [1, 2.6]);
  const rx = (1 - enter) * 16;
  const y = (1 - enter) * 140 + drift(frame, 4, 3);

  // Theme reveal: a circle grows from the toggle until it covers the page.
  const reveal = interpolate(frame, [CLICK + 2, CLICK + 48], [0, 1], { ...CLAMP, easing: EXPO_OUT });
  const radius = reveal * Math.hypot(PAGE_W, PAGE_H) * 1.02;

  // Cursor in window coordinates
  const tx = TOGGLE_POS.x;
  const ty = CHROME_H + TOGGLE_POS.y;
  const cx = kf(frame, [[36, 1180], [74, tx + 4], [104, tx + 4], [132, tx - 160]], IN_OUT);
  const cy = kf(frame, [[36, 640], [74, ty + 6], [104, ty + 6], [132, ty + 210]], IN_OUT);
  const press = ramp(frame, CLICK - 6, CLICK, EXPO_OUT) * (1 - ramp(frame, CLICK + 4, CLICK + 12, EXPO_OUT));
  const ripple = ramp(frame, CLICK, CLICK + 26, EXPO_OUT);
  const cursorOpacity = ramp(frame, 36, 48) * (1 - ramp(frame, 118, 134));

  return (
    <AbsoluteFill style={{ perspective: 2600 }}>
      <div
        style={{
          position: 'absolute',
          left: (1920 - WIN_W) / 2,
          top: (1080 - WIN_H) / 2,
          width: WIN_W,
          height: WIN_H,
          transform: `translateY(${y}px) rotateX(${rx}deg) scale(${scale})`,
          transformOrigin: '50% 58%',
          opacity: Math.min(1, enter * 1.4),
          borderRadius: 14,
          overflow: 'hidden',
          boxShadow: '0 2px 6px rgba(16,17,19,0.1), 0 30px 60px -12px rgba(16,17,19,0.3), 0 80px 140px -40px rgba(16,17,19,0.4)',
          border: `1px solid ${LIGHT.lineStrong}`,
        }}
      >
        <Chrome />
        <div style={{ position: 'relative', height: PAGE_H }}>
          <UIProvider value={{ t: LIGHT, u: 1 }}>
            <AppPage height={PAGE_H} />
          </UIProvider>
          {reveal > 0 && (
            <div style={{ position: 'absolute', inset: 0, clipPath: `circle(${radius}px at ${tx}px ${TOGGLE_POS.y}px)` }}>
              <UIProvider value={{ t: DARK, u: 1 }}>
                <AppPage height={PAGE_H} />
              </UIProvider>
            </div>
          )}
        </div>
        <Cursor x={cx} y={cy} press={press} opacity={cursorOpacity} ripple={ripple} scale={1.25} />
      </div>
    </AbsoluteFill>
  );
};
