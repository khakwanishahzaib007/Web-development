import React from 'react';

/** The app's own icon paths (App.tsx, section 7), 24×24, stroke 1.8. */
export const I = {
  upload: 'M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
  download: 'M12 4v12m0 0-4-4m4 4 4-4M4 18v0a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2',
  sun: 'M12 3v2m0 14v2M5.6 5.6l1.4 1.4m10 10 1.4 1.4M3 12h2m14 0h2M5.6 18.4 7 17m10-10 1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z',
  search: 'm20 20-4.2-4.2M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Z',
  bar: 'M4 20V10m6 10V4m6 16v-7m4 7H3',
  line: 'm3 17 6-6 4 4 8-8M3 21h18',
  area: 'M3 20V14l5-5 4 4 9-8v15H3Z',
  pie: 'M12 3v9h9M21 12a9 9 0 1 1-9-9',
  chevR: 'm9 18 6-6-6-6',
  chevD: 'm6 9 6 6 6-6',
  sortAsc: 'M12 5v14m0-14-4 4m4-4 4 4',
  sortDesc: 'M12 19V5m0 14-4-4m4 4 4-4',
  sortNone: 'M8 9l4-4 4 4M8 15l4 4 4-4',
  table: 'M3 5h18v14H3zM3 10h18M9 10v9',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5',
  check: 'M5 12l5 5L20 7',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z',
};

export const Icon: React.FC<{
  d: string;
  size: number;
  color?: string;
  strokeWidth?: number;
  style?: React.CSSProperties;
}> = ({ d, size, color = 'currentColor', strokeWidth = 1.8, style }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke={color}
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ display: 'block', flexShrink: 0, ...style }}
  >
    <path d={d} />
  </svg>
);
