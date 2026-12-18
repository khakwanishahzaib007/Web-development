/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        mono: ['"JetBrains Mono"', '"IBM Plex Mono"', 'ui-monospace', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
        display: ['"Bahnschrift"', '"DIN Alternate"', '"Barlow Condensed"', '"Arial Narrow"', 'system-ui', 'sans-serif'],
      },
      colors: {
        void: '#070a16',
        slate: { 950: '#0b1022' },
        signal: '#5cf2ff',
        relay: '#ffb547',
        threat: '#ff4d73',
        shield: '#a58bff',
        good: '#7dffb0',
      },
      keyframes: {
        flicker: { '0%,100%': { opacity: '1' }, '50%': { opacity: '0.55' } },
        rise: { from: { opacity: '0', transform: 'translateY(12px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        sweep: { from: { transform: 'translateX(-100%)' }, to: { transform: 'translateX(100%)' } },
      },
      animation: {
        flicker: 'flicker 1.2s ease-in-out infinite',
        rise: 'rise 0.35s cubic-bezier(.2,.8,.2,1) both',
        sweep: 'sweep 2.4s linear infinite',
      },
    },
  },
  plugins: [],
};
