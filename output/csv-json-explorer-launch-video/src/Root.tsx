import React from 'react';
import { Composition } from 'remotion';
import './fonts';
import { FPS, LaunchVideo, TOTAL_FRAMES } from './LaunchVideo';

export const RemotionRoot: React.FC = () => (
  <Composition id="LaunchVideo" component={LaunchVideo} durationInFrames={TOTAL_FRAMES} fps={FPS} width={1920} height={1080} />
);
