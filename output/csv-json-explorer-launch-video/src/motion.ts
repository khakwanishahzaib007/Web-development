import { Easing, interpolate, spring } from 'remotion';

/* Motion vocabulary. Nothing in the video moves linearly: UI and graphics use springs or
   the expo-out curve cubic-bezier(0.16, 1, 0.3, 1); exits accelerate away. */

export const EXPO_OUT = Easing.bezier(0.16, 1, 0.3, 1);
export const IN_OUT = Easing.bezier(0.65, 0, 0.35, 1);
export const SOFT_IN_OUT = Easing.bezier(0.45, 0, 0.55, 1);
export const EASE_IN = Easing.bezier(0.6, 0, 0.84, 0.2);

export const CLAMP = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/** Springs. SMOOTH never overshoots; SNAPPY overshoots a touch; POP is for small elements. */
export const SMOOTH = { damping: 200 };
export const SNAPPY = { damping: 18, stiffness: 170, mass: 0.8 };
export const POP = { damping: 12, stiffness: 190, mass: 0.6 };

type SpringConfig = Partial<{ damping: number; mass: number; stiffness: number; overshootClamping: boolean }>;

/** 0 → 1 spring that starts at `delay` (frames). */
export const sp = (frame: number, fps: number, delay = 0, config: SpringConfig = SNAPPY, durationInFrames?: number) =>
  spring({ frame: frame - delay, fps, config, durationInFrames });

/** 0 → 1 between two frames, eased (expo-out by default). */
export const ramp = (frame: number, from: number, to: number, easing: (t: number) => number = EXPO_OUT) =>
  interpolate(frame, [from, to], [0, 1], { ...CLAMP, easing });

/** Piecewise keyframes [[frame, value], …], each segment eased. */
export function kf(frame: number, stops: [number, number][], easing: (t: number) => number = IN_OUT): number {
  if (frame <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [f0, v0] = stops[i - 1];
    const [f1, v1] = stops[i];
    if (frame <= f1) return interpolate(frame, [f0, f1], [v0, v1], { ...CLAMP, easing });
  }
  return stops[stops.length - 1][1];
}

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Slow, non-repeating "handheld" drift built from detuned sines. */
export const drift = (frame: number, amp: number, seed = 0) =>
  amp * (0.62 * Math.sin(frame / 97 + seed) + 0.38 * Math.sin(frame / 41 + seed * 2.3));
