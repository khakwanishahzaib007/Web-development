import { createContext, useContext } from 'react';

/* Colour tokens copied from csv-json-data-explorer/src/index.css (light and dark) and the
   chart palette from App.tsx, so the video shows the product exactly as it looks. */

export interface ChartTokens {
  surface: string;
  ink: string;
  ink2: string;
  grid: string;
  axis: string;
  series: string[];
}

export interface Tokens {
  name: 'light' | 'dark';
  bg: string;
  panel: string;
  panel2: string;
  line: string;
  /** Slightly stronger than `line`, for dashed borders that must read at video size. */
  lineStrong: string;
  ink: string;
  ink2: string;
  accent: string;
  accentSoft: string;
  good: string;
  goodSoft: string;
  chart: ChartTokens;
  shadow: string;
  shadowLift: string;
}

export const LIGHT: Tokens = {
  name: 'light',
  bg: '#E9EAEC',
  panel: '#FFFFFF',
  panel2: '#F4F5F6',
  line: '#D6D8DC',
  lineStrong: '#BFC2C8',
  ink: '#0B0B0C',
  ink2: '#55585E',
  accent: '#FF4F00',
  accentSoft: '#FFEDE5',
  good: '#006C10',
  goodSoft: 'rgba(0,108,16,0.15)',
  chart: {
    surface: '#ffffff', ink: '#0b0b0c', ink2: '#55585e', grid: '#e7e7e7', axis: '#c2c2c2',
    series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  },
  shadow: '0 1px 2px rgba(16,17,19,0.06), 0 10px 28px -8px rgba(16,17,19,0.14), 0 36px 72px -28px rgba(16,17,19,0.26)',
  shadowLift: '0 2px 4px rgba(16,17,19,0.08), 0 22px 44px -10px rgba(16,17,19,0.24), 0 60px 110px -30px rgba(16,17,19,0.34)',
};

export const DARK: Tokens = {
  name: 'dark',
  bg: '#141517',
  panel: '#1C1D20',
  panel2: '#232428',
  line: '#33353A',
  lineStrong: '#44474D',
  ink: '#EEEFF1',
  ink2: '#9A9DA4',
  accent: '#FF6A26',
  accentSoft: 'rgba(255,106,38,0.12)',
  good: '#53C556',
  goodSoft: 'rgba(83,197,86,0.15)',
  chart: {
    surface: '#1c1d20', ink: '#eeeff1', ink2: '#9a9da4', grid: '#303030', axis: '#474747',
    series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
  },
  shadow: '0 1px 2px rgba(0,0,0,0.4), 0 12px 32px -8px rgba(0,0,0,0.55), 0 40px 80px -24px rgba(0,0,0,0.6)',
  shadowLift: '0 2px 4px rgba(0,0,0,0.45), 0 24px 48px -10px rgba(0,0,0,0.6), 0 60px 110px -30px rgba(0,0,0,0.7)',
};

export const SANS = 'Geist, Inter, system-ui, sans-serif';
export const MONO = '"Geist Mono", "JetBrains Mono", ui-monospace, monospace';

/** `u` scales the app's pixel sizes: 1 = the real app, 1.5 = blown up for a feature close-up. */
interface UI {
  t: Tokens;
  u: number;
}

const UIContext = createContext<UI>({ t: LIGHT, u: 1.5 });
export const UIProvider = UIContext.Provider;
export const useUI = () => useContext(UIContext);
