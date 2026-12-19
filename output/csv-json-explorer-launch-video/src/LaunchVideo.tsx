import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import { Backdrop, Grain } from './components/Backdrop';
import { Chart, CHART_DURATION } from './scenes/Chart';
import { DarkMode, DARK_DURATION } from './scenes/DarkMode';
import { Intro, INTRO_DURATION } from './scenes/Intro';
import { EndCard, END_DURATION, Privacy, PRIVACY_DURATION } from './scenes/Outro';
import { Schema, SCHEMA_DURATION } from './scenes/Schema';
import { Summary, SUMMARY_DURATION } from './scenes/Summary';
import { Table, TABLE_DURATION } from './scenes/Table';
import { LIGHT } from './theme';

export const FPS = 60;

/* Scenes overlap slightly: each one starts entering while the previous one is leaving. */
const OVERLAP = 16;
const plan = [
  { id: 'intro', C: Intro, dur: INTRO_DURATION, overlap: 0 },
  { id: 'summary', C: Summary, dur: SUMMARY_DURATION, overlap: OVERLAP },
  { id: 'schema', C: Schema, dur: SCHEMA_DURATION, overlap: OVERLAP },
  { id: 'chart', C: Chart, dur: CHART_DURATION, overlap: OVERLAP },
  { id: 'table', C: Table, dur: TABLE_DURATION, overlap: OVERLAP },
  { id: 'dark', C: DarkMode, dur: DARK_DURATION, overlap: OVERLAP },
  { id: 'privacy', C: Privacy, dur: PRIVACY_DURATION, overlap: 26 },
  { id: 'end', C: EndCard, dur: END_DURATION, overlap: 22 },
];

export const SCENES = plan.reduce<{ id: string; C: React.FC; from: number; dur: number }[]>((acc, s) => {
  const prev = acc[acc.length - 1];
  const from = prev ? prev.from + prev.dur - s.overlap : 0;
  return [...acc, { id: s.id, C: s.C, from, dur: s.dur }];
}, []);

export const TOTAL_FRAMES = SCENES[SCENES.length - 1].from + SCENES[SCENES.length - 1].dur;
const LIGHT_UNTIL = SCENES.find((s) => s.id === 'privacy')!.from + 30;

export const LaunchVideo: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: LIGHT.bg }}>
    <Sequence durationInFrames={LIGHT_UNTIL} name="Aluminium backdrop">
      <Backdrop tone="light" total={TOTAL_FRAMES} />
    </Sequence>
    {SCENES.map(({ id, C, from, dur }) => (
      <Sequence key={id} from={from} durationInFrames={dur} name={id}>
        <C />
      </Sequence>
    ))}
    <Grain opacity={0.055} />
  </AbsoluteFill>
);
