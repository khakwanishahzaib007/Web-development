import React from 'react';
import { AbsoluteFill, interpolate, random, useCurrentFrame } from 'remotion';
import { CLAMP, SOFT_IN_OUT } from '../motion';
import { DARK, LIGHT } from '../theme';

/* Aluminium (or graphite) backdrop: soft key light from the upper left, darker corners,
   and a fine dot grid that drifts slowly upward for parallax. */
export const Backdrop: React.FC<{ tone: 'light' | 'dark'; total: number }> = ({ tone, total }) => {
  const frame = useCurrentFrame();
  const light = tone === 'light';
  const t = light ? LIGHT : DARK;
  const y = interpolate(frame, [0, total], [0, -260], { ...CLAMP, easing: SOFT_IN_OUT });
  const x = interpolate(frame, [0, total], [0, 60], { ...CLAMP, easing: SOFT_IN_OUT });
  const dot = light ? 'rgba(11,11,12,0.085)' : 'rgba(238,239,241,0.06)';
  const mask = 'radial-gradient(85% 75% at 50% 45%, #000 35%, transparent 100%)';
  return (
    <AbsoluteFill
      style={{
        background: light
          ? `radial-gradient(120% 100% at 28% 18%, #F4F5F6 0%, ${t.bg} 48%, #D9DADE 100%)`
          : `radial-gradient(120% 100% at 28% 18%, #1E1F23 0%, ${t.bg} 50%, #0B0C0D 100%)`,
      }}
    >
      <AbsoluteFill
        style={{
          backgroundImage: `radial-gradient(circle at center, ${dot} 1.4px, transparent 2px)`,
          backgroundSize: '36px 36px',
          backgroundPosition: `${x}px ${y}px`,
          WebkitMaskImage: mask,
          maskImage: mask,
        }}
      />
    </AbsoluteFill>
  );
};

const NOISE_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>`;
const NOISE = `url("data:image/svg+xml;utf8,${encodeURIComponent(NOISE_SVG)}")`;

/* Fine grain over the whole frame. It also dithers the gradients, which stops banding in 8-bit
   video. The pattern jumps every 3 frames (20 per second) so it reads as grain, not as noise. */
export const Grain: React.FC<{ opacity?: number }> = ({ opacity = 0.05 }) => {
  const frame = useCurrentFrame();
  const step = Math.floor(frame / 3);
  const ox = Math.floor(random(`grain-x-${step}`) * 240);
  const oy = Math.floor(random(`grain-y-${step}`) * 240);
  return (
    <AbsoluteFill
      style={{
        backgroundImage: NOISE,
        backgroundSize: '240px 240px',
        backgroundPosition: `${ox}px ${oy}px`,
        opacity,
        mixBlendMode: 'overlay',
        pointerEvents: 'none',
      }}
    />
  );
};
