import React from 'react';
import { interpolate, useVideoConfig } from 'remotion';
import { CLAMP, EASE_IN, SMOOTH, drift, mix, ramp, sp } from '../motion';
import { LIGHT, MONO, SANS } from '../theme';

/** Clips its child and slides it up into view (p: 0→1), then up and out (out: 0→1). */
export const Reveal: React.FC<{ p: number; out?: number; children: React.ReactNode; style?: React.CSSProperties }> = ({
  p,
  out = 0,
  children,
  style,
}) => (
  <div style={{ overflow: 'hidden', paddingBottom: '0.12em', marginBottom: '-0.12em', ...style }}>
    <div style={{ transform: `translateY(${(1 - p) * 115 - out * 115}%)`, willChange: 'transform' }}>{children}</div>
  </div>
);

/* Scene hand-off (scenes overlap by 16 frames, see LaunchVideo): the outgoing caption is gone
   before the incoming one rises, so text never overlaps; the cards cross-fade for a few frames
   so the screen is never empty. */
export const EXIT_FRAMES = 26;

/* Left column of a feature scene: step number, two-line title, one sentence. */
export const FeatureCaption: React.FC<{ frame: number; dur: number; step: number; title: string[]; body: string }> = ({
  frame,
  dur,
  step,
  title,
  body,
}) => {
  const { fps } = useVideoConfig();
  const exit0 = dur - EXIT_FRAMES - 4;
  const inn = (i: number) => sp(frame, fps, 4 + i * 4, SMOOTH, 36);
  const out = (i: number) => interpolate(frame, [exit0 + i * 2, exit0 + 12 + i * 2], [0, 1], { ...CLAMP, easing: EASE_IN });
  const bodyIn = ramp(frame, 18, 50);
  const bodyOut = out(4);
  return (
    <div
      style={{
        position: 'absolute',
        left: 140,
        top: 0,
        bottom: 0,
        width: 620,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        fontFamily: SANS,
      }}
    >
      <Reveal p={inn(0)} out={out(0)}>
        <div style={{ fontFamily: MONO, fontSize: 24, fontWeight: 500, letterSpacing: '0.06em', color: LIGHT.accent }}>
          {String(step).padStart(2, '0')}
          <span style={{ color: LIGHT.ink2 }}> / 04</span>
        </div>
      </Reveal>
      <div style={{ height: 26 }} />
      {title.map((line, i) => (
        <Reveal key={line} p={inn(i + 1)} out={out(i + 1)}>
          <div style={{ fontSize: 96, fontWeight: 620, lineHeight: 1.0, letterSpacing: '-0.05em', color: LIGHT.ink, whiteSpace: 'nowrap' }}>
            {line}
          </div>
        </Reveal>
      ))}
      <div style={{ height: 30 }} />
      <div
        style={{
          fontSize: 30,
          lineHeight: 1.38,
          color: LIGHT.ink2,
          maxWidth: 540,
          opacity: bodyIn * (1 - bodyOut),
          transform: `translateY(${(1 - bodyIn) * 24 - bodyOut * 30}px)`,
        }}
      >
        {body}
      </div>
    </div>
  );
};

/* Right side of a feature scene: the UI floats in at a slight 3D angle, drifts like a
   hand-held camera while it is on screen, then lifts away. */
export const Stage: React.FC<{ frame: number; dur: number; children: React.ReactNode; left?: number; width?: number }> = ({
  frame,
  dur,
  children,
  left = 760,
  width = 1080,
}) => {
  const { fps } = useVideoConfig();
  const enter = sp(frame, fps, 1, SMOOTH, 46);
  const exit = interpolate(frame, [dur - EXIT_FRAMES, dur - 10], [0, 1], { ...CLAMP, easing: EASE_IN });
  const life = interpolate(frame, [0, dur], [0, 1], CLAMP);
  const ry = mix(-11, -5, life) + drift(frame, 0.8, 1);
  const rx = mix(7, 3.5, life) + (1 - enter) * 12 - exit * 6 + drift(frame, 0.5, 4);
  const y = (1 - enter) * 190 - exit * 170 + drift(frame, 5, 2);
  const x = drift(frame, 6, 7);
  return (
    <div
      style={{
        position: 'absolute',
        left,
        top: 0,
        width,
        height: 1080,
        perspective: 2400,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          transform: `translate3d(${x}px, ${y}px, 0) rotateX(${rx}deg) rotateY(${ry}deg) scale(${0.94 + 0.06 * enter - exit * 0.03})`,
          opacity: Math.min(1, enter * 1.5) * (1 - exit),
          transformStyle: 'preserve-3d',
        }}
      >
        {children}
      </div>
    </div>
  );
};
