/** @type {import('tailwindcss').Config} */
const c = (v) => `rgb(var(--${v}) / <alpha-value>)`;
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: { sans: ['Geist', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'] },
      colors: {
        bg: c('bg'), panel: c('panel'), panel2: c('panel2'), line: c('line'),
        ink: c('ink'), ink2: c('ink2'), accent: c('accent'), danger: c('danger'), warn: c('warn'), good: c('good'),
      },
    },
  },
  plugins: [],
};
