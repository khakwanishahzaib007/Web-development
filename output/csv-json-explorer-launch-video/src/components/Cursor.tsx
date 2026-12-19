import React from 'react';

/** A pointer whose tip sits exactly on (x, y). `press` 0→1 squeezes it; `ripple` 0→1 draws the click ring. */
export const Cursor: React.FC<{
  x: number;
  y: number;
  press?: number;
  opacity?: number;
  ripple?: number;
  rippleColor?: string;
  scale?: number;
}> = ({ x, y, press = 0, opacity = 1, ripple = 0, rippleColor = '#FF4F00', scale = 1.5 }) => {
  if (opacity <= 0.001) return null;
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: 0, height: 0, opacity, zIndex: 100, pointerEvents: 'none' }}>
      {ripple > 0 && ripple < 1 && (
        <div
          style={{
            position: 'absolute',
            left: -34,
            top: -34,
            width: 68,
            height: 68,
            borderRadius: '50%',
            border: `3px solid ${rippleColor}`,
            transform: `scale(${0.25 + ripple * 1.15})`,
            opacity: (1 - ripple) * 0.9,
          }}
        />
      )}
      <svg
        width={22 * scale}
        height={32 * scale}
        viewBox="0 0 22 32"
        style={{
          position: 'absolute',
          left: -1.5 * scale,
          top: -1.5 * scale,
          overflow: 'visible',
          transform: `scale(${1 - 0.14 * press})`,
          transformOrigin: `${1.5 * scale}px ${1.5 * scale}px`,
          filter: 'drop-shadow(0 5px 7px rgba(0,0,0,0.28))',
        }}
      >
        <path
          d="M1.5 1.5 L1.5 25.2 L7.3 19.6 L11.5 29.4 L15.7 27.6 L11.6 17.9 L19.8 17.9 Z"
          fill="#0B0B0C"
          stroke="#FFFFFF"
          strokeWidth={1.9}
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};
