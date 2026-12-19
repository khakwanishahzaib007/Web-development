import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { Reveal } from '../components/Feature';
import { LogoMark } from '../components/ui';
import { CLAMP, EASE_IN, IN_OUT, POP, SMOOTH, SNAPPY, mix, ramp, sp } from '../motion';
import { DARK, MONO, SANS, UIProvider } from '../theme';

/* Scene 8: "Nothing leaves your browser." Scene 9: logo, name, tagline, stack. Both on graphite. */

export const PRIVACY_DURATION = 176;
export const END_DURATION = 222;

const T = DARK;

export const Privacy: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const bg = ramp(frame, 0, 26, IN_OUT);
  const words = [['Nothing', 'leaves'], ['your', 'browser', '.']];
  const out = ramp(frame, PRIVACY_DURATION - 22, PRIVACY_DURATION, EASE_IN);
  const chips = ['No server', 'No uploads', 'One HTML file'];
  let w = 0;
  return (
    <AbsoluteFill style={{ opacity: bg }}>
      <AbsoluteFill style={{ background: `radial-gradient(120% 100% at 50% 40%, #1E1F23 0%, ${T.bg} 55%, #0B0C0D 100%)` }} />
      <AbsoluteFill
        style={{
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: SANS,
          color: T.ink,
          opacity: 1 - out,
          transform: `scale(${1 - out * 0.04}) translateY(${-out * 20}px)`,
        }}
      >
        <div style={{ textAlign: 'center' }}>
          {words.map((line, li) => (
            <div key={li} style={{ display: 'flex', justifyContent: 'center' }}>
              {line.map((word, wi) => {
                const i = w++;
                if (word === '.') {
                  // The full stop drops in from above, so it is not clipped like the words.
                  const d = sp(frame, fps, 52, POP, 40);
                  return (
                    <span
                      key={word}
                      style={{ fontSize: 150, fontWeight: 640, lineHeight: 1.02, color: T.accent, display: 'inline-block', transform: `translateY(${(1 - d) * -170}px)`, opacity: ramp(frame, 52, 57) }}
                    >
                      .
                    </span>
                  );
                }
                const p = sp(frame, fps, 18 + i * 6, SNAPPY, 40);
                return (
                  <Reveal key={word} p={p} style={{ marginRight: line[wi + 1] === '.' || wi === line.length - 1 ? 0 : 36 }}>
                    <span style={{ display: 'inline-block', fontSize: 150, fontWeight: 640, lineHeight: 1.02, letterSpacing: '-0.05em', color: T.ink }}>{word}</span>
                  </Reveal>
                );
              })}
            </div>
          ))}
          <div style={{ marginTop: 52, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 26 }}>
            {chips.map((c, i) => {
              const p = sp(frame, fps, 70 + i * 7, SMOOTH, 30);
              return (
                <React.Fragment key={c}>
                  {i > 0 && <span style={{ width: 8, height: 8, borderRadius: 4, background: T.accent, opacity: p }} />}
                  <span style={{ fontFamily: MONO, fontSize: 30, color: T.ink2, letterSpacing: '0.01em', opacity: p, transform: `translateY(${(1 - p) * 22}px)`, display: 'inline-block' }}>
                    {c}
                  </span>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const EndCard: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const logo = sp(frame, fps, 4, POP, 44);
  const draw = ramp(frame, 12, 50, IN_OUT);
  const word = interpolate(frame, [16, 48], [0, 1], { ...CLAMP, easing: (x) => 1 - Math.pow(1 - x, 4) });
  const tag = sp(frame, fps, 46, SMOOTH, 36);
  const dot = sp(frame, fps, 74, POP, 44);
  const stack = sp(frame, fps, 92, SMOOTH, 36);
  const glow = interpolate(frame, [0, 60, END_DURATION], [0, 0.9, 1], CLAMP);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: `radial-gradient(120% 100% at 50% 40%, #1E1F23 0%, ${T.bg} 55%, #0B0C0D 100%)` }} />
      <AbsoluteFill
        style={{
          background: 'radial-gradient(closest-side, rgba(255,106,38,0.10), rgba(255,106,38,0))',
          width: 1400,
          height: 700,
          left: 260,
          top: 150,
          opacity: glow,
        }}
      />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', fontFamily: SANS, color: T.ink }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 34 }}>
          <div style={{ transform: `scale(${mix(0.4, 1, logo)}) rotate(${(1 - logo) * -14}deg)`, opacity: Math.min(1, logo * 2) }}>
            <UIProvider value={{ t: T, u: 1 }}>
              <LogoMark size={132} draw={draw} />
            </UIProvider>
          </div>
          <div
            style={{
              fontSize: 118,
              fontWeight: 640,
              letterSpacing: '-0.05em',
              lineHeight: 1,
              clipPath: `inset(-10% ${(1 - word) * 100}% -20% 0)`,
              transform: `translateX(${(1 - word) * -30}px)`,
            }}
          >
            Data Explorer
          </div>
        </div>
        <div
          style={{
            marginTop: 40,
            fontSize: 40,
            color: T.ink2,
            letterSpacing: '-0.015em',
            opacity: tag,
            transform: `translateY(${(1 - tag) * 24}px)`,
          }}
        >
          CSV &amp; JSON, explored in your browser
          <span style={{ display: 'inline-block', color: T.accent, transform: `translateY(${(1 - dot) * -120}px)`, opacity: Math.min(1, dot * 3) }}>.</span>
        </div>
        <div
          style={{
            marginTop: 64,
            fontFamily: MONO,
            fontSize: 24,
            color: '#6E7178',
            letterSpacing: '0.02em',
            opacity: stack,
            transform: `translateY(${(1 - stack) * 18}px)`,
          }}
        >
          React · TypeScript · Tailwind CSS · Recharts · PapaParse
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
